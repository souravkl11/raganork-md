// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../../config");
const { logger } = config;
const { storeMessage } = require("../../store");
const { handleOffline } = require("../../handler");
const { isBlocked } = require("../../pipeline/middleware/blocklist");
const { isSecretEnvelope } = require("./message-edit");
const { forgetRevoked, revokedKey } = require("./revoke-guard");
const { ANTI_DELETE_MODES } = require("./antidelete");

const STUB_REVOKE = 1;
const tracked = new WeakSet();
const waiting = new WeakMap();

// catch-up can arrive before "open", when anti-delete would drop it; one wait per bot, shared by the whole batch
function whenOpen(bot) {
  if (bot.isConnected) return Promise.resolve();
  if (!waiting.has(bot)) {
    const wait = (async () => {
      for (let i = 0; i < 120 && !bot.isConnected; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    })().finally(() => waiting.delete(bot));
    waiting.set(bot, wait);
  }
  return waiting.get(bot);
}

function receive(bot, message) {
  const key = message.key;
  // fromMe is skipped: Baileys also emits our own sends as append
  if (!key?.id || !key.remoteJid || key.fromMe || !message.message) return;
  if (key.remoteJid.endsWith("@newsletter") || isBlocked(key.remoteJid) || isSecretEnvelope(message)) return;

  const revoked = revokedKey(message);
  if (revoked) {
    forgetRevoked(bot, message);
    if (!ANTI_DELETE_MODES.includes(config.ANTI_DELETE)) return;
    // what Baileys sends as messages.update, which it drops when the original is still buffered
    whenOpen(bot)
      .then(() => {
        if (!bot.isConnected) return;
        return bot._handleAntiDelete({
          key: { ...key, id: revoked.id },
          update: { message: null, messageStubType: STUB_REVOKE, key },
        });
      })
      .catch((err) => logger.error({ session: bot.sessionId, key, err }, `Offline anti-delete failed`));
    return;
  }

  // a copy, because Baileys empties the buffered object when its delete is in the same batch
  const copy = { ...message, key: { ...key } };
  bot.messageCache.set(`${key.remoteJid}_${key.id}`, copy);
  storeMessage(copy).catch((err) =>
    logger.warn({ session: bot.sessionId, err }, `Failed to store offline message`),
  );
  whenOpen(bot)
    .then(() => {
      if (bot.isConnected) return handleOffline({ ...copy }, bot.sock);
      logger.debug({ session: bot.sessionId, key }, `Still offline, skipped an offline message`);
    })
    .catch((err) => logger.warn({ session: bot.sessionId, err }, `Offline message handler failed`));
}

// offline catch-up (append) is read as Baileys emits it, before its event buffer merges deletes
// into the originals. Only plugins marked `offline` see it, so commands never run
function trackOffline(bot) {
  const ev = bot.sock?.ev;
  const emit = ev?.emit;
  if (!emit || tracked.has(ev)) return;
  tracked.add(ev);
  ev.emit = (event, data) => {
    if (event === "messages.upsert" && data?.type === "append") {
      bot.inSession(() => {
        for (const message of data.messages) {
          try {
            receive(bot, message);
          } catch (err) {
            logger.warn({ session: bot.sessionId, err }, `Failed to read offline message`);
          }
        }
      });
    }
    return emit.call(ev, event, data);
  };
}

module.exports = { trackOffline };
