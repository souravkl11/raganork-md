// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Module } = require("../main");
const config = require("../config");
const { setVar } = require("./manage");
const context = require("../core/context");
const { getGroupName } = require("../core/store");
const { isAndroidBrowser } = require("../core/session/socket-options");
const { extractViewOnce } = require("./utils/viewonce");
const { paced } = require("../core/send-pacer");
const { getString } = require("./utils/lang");
const Lang = getString("autovv");

const isAndroid = isAndroidBrowser;
const ANDROID_PROMPT_MARK = Lang.ANDROID_PROMPT_MARK;
const ANDROID_NOTICE = Lang.ANDROID_NOTICE.format(ANDROID_PROMPT_MARK);
const SAME_CHAT = "chat";

// dedupes retries/reconnect redeliveries
const recent = new Set();
const RECENT_MAX = 2000;
function firstTime(key) {
  if (recent.has(key)) return false;
  recent.add(key);
  if (recent.size > RECENT_MAX) recent.delete(recent.values().next().value);
  return true;
}

function normalizeJid(input, current) {
  const value = (input || "").trim().toLowerCase();
  if (!value) return null;
  if (value === "here") return current;
  if (value.includes("@")) {
    return /^[\w.-]+@(s\.whatsapp\.net|g\.us|lid)$/.test(value) ? value : null;
  }
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? `${digits}@s.whatsapp.net` : null;
}

Module(
  {
    pattern: "autovv ?(.*)",
    fromMe: true,
    desc: Lang.DESC,
    usage: Lang.USAGE,
    use: "utility",
  },
  async (m, match) => {
    const arg = (match[1] || "").trim();
    const current = config.VV_AUTO_JID || "";

    if (!arg || arg.toLowerCase() === "status") {
      return await m.sendReply(
        Lang.STATUS.format(
          current === SAME_CHAT
            ? Lang.STATUS_CHAT
            : current
              ? Lang.STATUS_ON.format(current)
              : Lang.STATUS_OFF,
          isAndroid() ? Lang.BROWSER_ANDROID : Lang.BROWSER_OTHER
        )
      );
    }

    if (arg.toLowerCase() === "off") {
      await setVar("VV_AUTO_JID", "");
      return await m.sendReply(Lang.OFF);
    }

    const sameChat = arg.toLowerCase() === SAME_CHAT;
    const target = sameChat ? SAME_CHAT : normalizeJid(arg, m.jid);
    if (!target) {
      return await m.sendReply(
        Lang.INVALID_CHAT
      );
    }
    await setVar("VV_AUTO_JID", target);
    return await m.sendReply(
      (sameChat ? Lang.CHAT_ON : Lang.ON.format(target)) + (isAndroid() ? "" : `\n\n⚠️ ${ANDROID_NOTICE}`)
    );
  }
);

Module({ on: "text", fromMe: true }, async (m) => {
  if (!m.fromOwner || !/^(yes|y)$/i.test((m.text || "").trim())) return;
  if (!m.quoted?.key?.fromMe) return;
  if (!String(m.reply_message?.text || "").toLowerCase().includes(ANDROID_PROMPT_MARK)) return;
  if (isAndroid()) return await m.sendReply(Lang.ALREADY_ANDROID);
  await setVar("WA_BROWSER", "android");
  return await m.sendReply(
    Lang.SET_ANDROID
  );
});

async function forward(m, target, vv, msgId, origSender) {
  const sourceChat = m.jid;
  const isGroup = sourceChat.endsWith("@g.us");
  const info = Lang.INFO.format(
    origSender.split("@")[0],
    isGroup ? Lang.GROUP : "",
    (isGroup && (await getGroupName(m.client, sourceChat))) || sourceChat.split("@")[0]
  );

  const quote = { stanzaId: msgId, participant: origSender, remoteJid: sourceChat, quotedMessage: m.data.message };
  if (vv.isText) {
    return await m.client.sendMessage(target, {
      text: `${vv.text}\n\n${info}`,
      mentions: [origSender],
      contextInfo: quote,
    });
  }

  const options = {
    contextInfo: { ...quote, isForwarded: false, mentionedJid: [origSender] },
  };
  const fake = { key: { remoteJid: sourceChat, id: msgId }, message: vv.message };

  if (vv.type === "audioMessage") {
    await m.client.sendMessage(target, { text: info, mentions: [origSender], contextInfo: quote });
  } else {
    const original = vv.message[vv.type].caption;
    options.caption = original ? `${original}\n\n${info}` : info;
  }
  await m.forwardMessage(target, fake, options);
}

async function resend(m, vv, msgId, origSender) {
  const quote = { stanzaId: msgId, participant: origSender, quotedMessage: m.data.message };
  if (vv.isText) {
    return await m.client.sendMessage(m.jid, { text: vv.text, contextInfo: quote });
  }
  const fake = { key: { remoteJid: m.jid, id: msgId }, message: vv.message };
  const options = { contextInfo: quote };
  const caption = vv.message[vv.type].caption;
  if (caption) options.caption = caption;
  await m.forwardMessage(m.jid, fake, options);
}

Module({ on: "message", fromMe: false, offline: true }, async (m) => {
  const target = config.VV_AUTO_JID;
  if (!target || typeof target !== "string") return;
  const sameChat = target === SAME_CHAT;
  // statuses and channels have no chat to send it back to
  if (sameChat && !/@(g\.us|s\.whatsapp\.net|lid)$/.test(m.jid || "")) return;

  const key = m.data?.key;
  if (!key?.id || key.fromMe) return;
  const vv = extractViewOnce(m.data.message);
  if (!vv || (vv.isText && !vv.text)) return;

  const sentKey = `${context.accountId() || "_"}:${key.id}`;
  if (!firstTime(sentKey)) return;
  try {
    const origSender = key.participant || m.sender || m.jid;
    await paced(() =>
      sameChat ? resend(m, vv, key.id, origSender) : forward(m, target, vv, key.id, origSender),
    );
  } catch (e) {
    recent.delete(sentKey);
    console.warn(`autovv: could not forward ${key.id} to ${target}: ${e?.message || e}`);
    if (config.DEBUG) console.error(e);
  }
});
