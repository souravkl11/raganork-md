// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../config");
const { logger } = config;
const { groupUpdate, handler } = require("../handler");
const { handleCall } = require("./features/calls");
const { wireVoicemail } = require("./features/voicemail");
const { callsFor } = require("../calls/manager");
const { ANTI_DELETE_MODES } = require("./features/antidelete");
const { getFullMessage, updateStoredMessage } = require("../store");
const { isSecretEnvelope, trackOwnEdits, isOwnEdit, sameSender, mergeEdit, isPreviewEdit } = require("./features/message-edit");
const { logGroupFrames } = require("./features/status-stanza");
const { debugOn } = require("../helpers");
const { trackOwnChannelPosts, markOwnChannelPost, patchChannelSend } = require("./features/channels");
const { forgetRevoked } = require("./features/revoke-guard");
const { trackOffline } = require("./features/offline");
const { patchDisappearing } = require("../disappearing");

const STALE_EDIT_SECONDS = 5 * 60;

async function findOriginal(bot, key) {
  const original =
    bot.messageCache.get(`${key.remoteJid}_${key.id}`) || (await getFullMessage(key.id)).messageData;
  return original?.message && sameSender(original.key, key) ? original : null;
}

function wireEvents(bot) {
  logGroupFrames(bot.sock);
  trackOwnChannelPosts(bot.sock);
  patchChannelSend(bot.sock);
  patchDisappearing(bot);
  trackOwnEdits(bot);
  trackOffline(bot);
  bot._on("creds.update", async (newCreds) => {
    try {
      logger.info(
        { session: bot.sessionId },
        `Credentials updated by Baileys.`,
      );
      await bot.authState.saveCredentials(newCreds);
    } catch (error) {
      logger.error(
        { session: bot.sessionId, err: error },
        `Failed to save credentials`,
      );
    }
  });

  logger.info(
    { session: bot.sessionId },
    `Using database auth credentials handler`,
  );

  bot._on("call", (callUpdate) => handleCall(bot, callUpdate));
  callsFor(bot).attach(bot.sock);
  wireVoicemail(bot);

  bot._on("group-participants.update", async (update) => {
    // before the handlers: a welcome sent with the old list can't be read by the new member
    bot.groupCache.del(update.id);
    try {
      const metadata = await bot.sock.groupMetadata(update.id);
      bot.groupCache.set(update.id, metadata);
      logger.debug(
        { session: bot.sessionId, jid: update.id, action: update.action },
        `Group participants updated in cache`,
      );
    } catch (err) {
      logger.warn(
        { session: bot.sessionId, jid: update.id, err },
        `Failed to update group participants`,
      );
    }
    try {
      await groupUpdate(bot.sock, update);
    } catch (err) {
      logger.warn(
        { session: bot.sessionId, jid: update.id, err },
        `Group update handler failed`,
      );
    }
  });

  bot._on("messages.upsert", async (upsert) => {
    for (const message of upsert.messages) {
      markOwnChannelPost(message, bot.sock);
      forgetRevoked(bot, message);
      if (message.key && message.key.id && message.key.remoteJid) {
        const cacheKey = `${message.key.remoteJid}_${message.key.id}`;
        bot.messageCache.set(cacheKey, message);
      }
    }
    if (debugOn()) {
      for (const m of upsert.messages) {
        if (m.key?.remoteJid?.endsWith("@newsletter")) {
          console.log(`[channel] ${upsert.type} ${JSON.stringify({ key: m.key, message: m.message })}`.slice(0, 1500));
          continue;
        }
        if (m.key?.remoteJid !== "status@broadcast") continue;
        const content = m.message ? Object.keys(m.message).join(",") : "no content";
        const stub = m.messageStubType ? ` stub ${m.messageStubType}: ${(m.messageStubParameters || []).join(", ")}` : "";
        console.log(`[status] ${upsert.type} ${m.key.participant || "?"} ${m.key.id} | ${content}${stub}`);
      }
    }
    if (upsert.type === "notify") {
      // the handler only reads messages[0]
      for (const m of upsert.messages) {
        try {
          if (isSecretEnvelope(m)) continue;
          await handler({ messages: [m], type: upsert.type }, bot.sock, this);
        } catch (e) {
          logger.error(
            { session: bot.sessionId, err: e },
            `Message handler error`,
          );
          console.error(
            `[${bot.sessionId}] ERROR: Message handler failed. Details:`,
            e.message,
          );
        }
      }
    }
  });

  bot._on("messages.update", async (updates) => {
    for (const update of updates) {
      if (!update.key || !update.key.remoteJid || !update.key.id) {
        continue;
      }

      try {
        if (update.update?.message?.editedMessage) {
          if (isOwnEdit(bot, update.key.id)) continue;
          const editedAt = Number(update.update.messageTimestamp);
          if (Number.isFinite(editedAt) && editedAt > 0 && Date.now() / 1000 - editedAt > STALE_EDIT_SECONDS) continue;
          const edited = update.update.message.editedMessage.message;
          const original = await findOriginal(bot, update.key);
          if (original && isPreviewEdit(original.message, edited)) continue;
          const newMessageObject = {
            key: update.key,
            message: original ? mergeEdit(original.message, edited) : edited,
            messageTimestamp: original?.messageTimestamp ?? update.update.messageTimestamp,
            pushName: original?.pushName,
          };
          if (original) {
            updateStoredMessage({ ...original, message: newMessageObject.message }).catch((err) =>
              logger.warn({ session: bot.sessionId, key: update.key, err }, `Failed to store an edit`),
            );
          }
          bot.sock?.ev.emit("messages.upsert", {
            messages: [newMessageObject],
            type: "notify",
          });
          continue;
        }

        if (
          ANTI_DELETE_MODES.includes(config.ANTI_DELETE) &&
          !update.update.message &&
          update.update?.messageStubType === 1
        ) {
          await bot._handleAntiDelete(update);
        }
      } catch (error) {
        logger.error(
          { session: bot.sessionId, key: update.key, err: error },
          `Error processing message update`,
        );
      }
    }
  });
}

module.exports = { wireEvents };
