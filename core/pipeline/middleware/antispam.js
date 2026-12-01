// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { antispam } = require("../../db/functions");
const {
  trackSpamMessage,
  getRecentMessageCount,
  getRecentSpamIds,
  clearSpamTracker,
} = require("../../store");
const { derived } = require("../../config/derived");
const { ownerTarget, isOwner, isSudo } = require("../../identity");
const config = require("../../../config");
const { inSpamScope } = require("./scope");

function messageTimestampMs(raw) {
  if (raw === undefined || raw === null) return null;
  const n = typeof raw?.toNumber === "function" ? raw.toNumber() : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? n : n * 1000;
}

const antispamLimits = derived("ANTISPAM_COUNT", (raw) => {
  const [count, seconds] = String(raw || "5/60").split("/");
  return { msgCount: parseInt(count), msgTime: parseInt(seconds + "000") };
});

const COUNTED_TYPES = [
  "videoMessage",
  "imageMessage",
  "conversation",
  "buttonsResponseMessage",
  "locationMessage",
  "templateButtonReplyMessage",
  "listResponseMessage",
  "extendedTextMessage",
  "stickerMessage",
  "contactMessage",
  "productMessage",
  "audioMessage",
];

const punished = new Map();

async function deleteMessages(sock, jid, participant, ids) {
  await Promise.all(
    ids.map((id) =>
      sock
        .sendMessage(jid, { delete: { remoteJid: jid, fromMe: false, id, participant } })
        .catch(() => {}),
    ),
  );
}

async function check(env) {
  const { msg, sock, jid, isPM, isGroup, type } = env;
  if (
    env.fromMe ||
    isOwner(env.sender, sock) ||
    [jid, msg.key.remoteJidAlt, msg.key.participant, msg.key.participantAlt].some((j) => isSudo(j))
  ) {
    return false;
  }
  const { msgCount, msgTime } = antispamLimits();
  // offline backlog replays old messages at once; skip anything older than the window
  const msgTsMs = messageTimestampMs(msg.messageTimestamp);
  if (msgTsMs !== null && Date.now() - msgTsMs > msgTime) return false;
  try {
    const antispamDb = await antispam.get();
    const antispamJids = antispamDb.map((data) => data.jid);
    if (!(antispamJids.includes(jid) || (isPM && config.PM_ANTISPAM))) return false;
    if (!COUNTED_TYPES.includes(type)) return false;

    const userJid = isGroup ? msg.key.participant || msg.key.participantAlt : jid;

    const punishKey = `${jid}|${userJid}`;
    if (isGroup && punished.has(punishKey)) {
      if (punished.get(punishKey) > Date.now()) {
        await deleteMessages(sock, jid, userJid, [msg.key.id]);
        return false;
      }
      punished.delete(punishKey);
    }

    await trackSpamMessage(userJid, jid, msg.key.id, msgTsMs ?? Date.now());
    const recentCount = await getRecentMessageCount(userJid, jid, msgTime);
    if (recentCount < msgCount) return false;

    if (isPM) {
      await sock.sendMessage(
        jid,
        { text: `_Spam detected, you have been blocked!_` },
        { quoted: msg },
      );
      await sock.updateBlockStatus(jid, "block");
      await sock.sendMessage(
        ownerTarget(sock),
        {
          text: `_*=== Spam block report ===*_\n\n_User:_ @${
            userJid?.split("@")[0]
          }\n_MessageType: ${type}_\n_Time: ${new Date().toLocaleTimeString()}_`,
          mentions: [userJid],
        },
        { quoted: msg },
      );
      return true;
    }
    const metadata = await sock.groupMetadata(jid);
    const admins = metadata.participants.filter((v) => v.admin).map((x) => x.id);
    if (!admins.includes(userJid)) {
      punished.set(punishKey, Date.now() + msgTime);
      const ids = await getRecentSpamIds(userJid, jid, msgTime);
      clearSpamTracker(userJid, jid);
      await deleteMessages(sock, jid, userJid, ids);
      const result = await sock.groupParticipantsUpdate(jid, [userJid], "remove");
      const removed = result?.[0]?.status === "200";
      await sock.sendMessage(
        jid,
        {
          text: removed
            ? `_Spam detected! @${userJid?.split("@")[0]} kicked!_`
            : `_Spam detected! Could not remove @${userJid?.split("@")[0]}._`,
          mentions: [userJid],
        },
      );
    } else {
      await sock.sendMessage(
        jid,
        { text: `_Spam detected! @${userJid?.split("@")[0]} is an admin!_`, mentions: [userJid] },
        { quoted: msg },
      );
    }
  } catch (error) {
    console.error(error);
  }
  return false;
}

module.exports = async function antispamGuard(env, next) {
  if (inSpamScope(env) && (await check(env))) return;
  await next();
};
