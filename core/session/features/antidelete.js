// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../../config");
const { flushPendingWrites, getFullMessage, getGroupName, getNearestMessage } = require("../../store");
const { ownerTarget, senderOf } = require("../../identity");
const { forwardMessage } = require("./forward");
const { paced } = require("../../send-pacer");
const { isOwnStatus } = require("../../pipeline/middleware/receipts");

const STATUS_JID = "status@broadcast";

const ANTI_DELETE_MODES = ["chat", "sudo", "custom"];
const ANTI_DELETE_DEDUPE_MS = 10 * 60 * 1000;
const recentlyRecovered = new Map();

function seenRecently(cacheKey) {
  const now = Date.now();
  for (const [key, at] of recentlyRecovered) {
    if (now - at > ANTI_DELETE_DEDUPE_MS) recentlyRecovered.delete(key);
    else break;
  }
  if (recentlyRecovered.has(cacheKey)) return true;
  recentlyRecovered.set(cacheKey, now);
  return false;
}

// a deleted status can't go back to the feed, so "chat" mode sends it to the owner
function resolveAntiDeleteTarget(originalChat, botUser) {
  if (config.ANTI_DELETE === "custom" && config.ANTI_DELETE_JID) {
    return config.ANTI_DELETE_JID;
  }
  if (config.ANTI_DELETE === "chat" && originalChat !== STATUS_JID) return originalChat;
  return ownerTarget({ user: botUser });
}

async function handleAntiDelete(bot, update) {
  const { remoteJid, id } = update.key;
  if (remoteJid.endsWith("@newsletter")) return;
  const isStatus = remoteJid === STATUS_JID;

  const cacheKey = `${remoteJid}_${id}`;
  const dedupeKey = `${bot.accountId}:${cacheKey}`;
  if (seenRecently(dedupeKey)) return;

  try {
    let recovered = bot.messageCache.get(cacheKey);
    if (!recovered) {
      await flushPendingWrites();
      const full = await getFullMessage(id);
      if (full?.found) recovered = full.messageData;
    }
    if (!recovered || !bot.isConnected) {
      recentlyRecovered.delete(dedupeKey);
      return;
    }

    // a status posted from the bot's phone carries our lid without fromMe
    const own = recovered.key?.fromMe || (isStatus && isOwnStatus(recovered.key, bot.sock));
    // we deleted someone else's message (antispam, antilink, .del): don't put it back
    if (update.update?.key?.fromMe && !own) {
      recentlyRecovered.delete(dedupeKey);
      return;
    }
    if (own && String(config.ANTI_DELETE_OWN) !== "true") {
      recentlyRecovered.delete(dedupeKey);
      return;
    }

    const targetJid = resolveAntiDeleteTarget(remoteJid, bot.sock.user);
    const isGroup = remoteJid.endsWith("@g.us");
    const participantJid =
      recovered.key.participant ||
      recovered.key.participantAlt ||
      recovered.key.remoteJid;
    const sameChat = targetJid === remoteJid;

    let chatLabel = remoteJid.split("@")[0];
    if (isStatus) {
      chatLabel = "Status";
    } else if (!sameChat && isGroup) {
      chatLabel = (await getGroupName(bot.sock, remoteJid)) || chatLabel;
    } else if (!sameChat && recovered.pushName) {
      chatLabel = recovered.pushName;
    }

    const senderLabel = recovered.pushName || participantJid.split("@")[0];
    const header = [
      "Anti-delete 🛡️",
      ...(sameChat ? [] : [`Chat: ${chatLabel}`]),
      `Sender: ${senderLabel}`,
      ...(recovered.messageTimestamp
        ? [
            `Sent: ${new Date(
              Number(recovered.messageTimestamp) * 1000,
            ).toLocaleString()}`,
          ]
        : []),
    ].join("\n");
    // the anchor is looked up when its turn comes, so the rest of a bulk delete is known and skipped
    await paced(async () => {
      let anchor = { id: recovered.key.id, participant: participantJid };
      // the stored copy's chat is in the same jid form (lid/pn) as its neighbours; the revoke's can differ in DMs
      const chatKey = recovered.key.remoteJid || remoteJid;
      const nearest = isStatus
        ? null
        : await getNearestMessage(chatKey, Number(recovered.messageTimestamp) * 1000, [
            id,
            ...(bot.revokedIds?.keys() || []),
          ]);
      if (!nearest && !isStatus && config.DEBUG) {
        console.log(`anti-delete: no stored neighbour in ${chatKey} (revoke chat ${remoteJid}), quoting the deleted message`);
      }
      if (nearest?.key?.id) {
        anchor = {
          id: nearest.key.id,
          participant: senderOf(nearest, bot.sock) || nearest.key.participant || nearest.key.remoteJid,
        };
      }

      try {
        await forwardMessage(bot.sock, targetJid, recovered, {
          contextInfo: {
            quotedMessage: { conversation: header },
            stanzaId: anchor.id,
            participant: anchor.participant,
            remoteJid: recovered.key.remoteJid,
          },
        });
      } catch (error) {
        await bot.sock.sendMessage(targetJid, {
          text: `_Anti-delete 🛡️: a message was deleted but could not be recovered_\n\n${header}\n_Reason: ${error.message}_`,
        });
        throw error;
      }
    });
  } catch (error) {
    recentlyRecovered.delete(dedupeKey);
    throw error;
  }
}

module.exports = { ANTI_DELETE_MODES, handleAntiDelete, resolveAntiDeleteTarget };
