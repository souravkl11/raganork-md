// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Module } = require("../main");
const crypto = require("crypto");
const { scheduledMessages } = require("./utils/db/schedulers");
const { saveMedia, deleteMedia, MAX_MEDIA_BYTES } = require("../core/db/models/media");
const { helpPrefix } = require("../core/plugins/registry");
const { getString } = require("./utils/lang");
const Lang = getString("schedule");

function isValidJID(text) {
  return (
    text.endsWith("@g.us") ||
    text.endsWith("@s.whatsapp.net") ||
    text.endsWith("@lid")
  );
}
const pad = (n) => String(n).padStart(2, "0");

function localDate(year, month, day, hours, minutes) {
  const date = new Date(year, month - 1, day, hours, minutes, 0, 0);
  const valid =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    hours < 24 &&
    minutes < 60;
  return valid ? date : null;
}

// relative forms are stored a minute early, clock and date forms exactly
function parseTime(timeStr, now = new Date()) {
  const text = String(timeStr).trim();
  const MINUTE = 60 * 1000;
  const unitMs = { d: 86400000, h: 3600000, m: MINUTE, s: 1000 };

  const single = text.match(/^(\d+)([dhms])$/i);
  const compound = text.match(/^(\d+)h(\d+)m$/i) || text.match(/^(\d+)m(\d+)s$/i);
  if (single || compound) {
    let ms;
    if (single) {
      ms = parseInt(single[1]) * unitMs[single[2].toLowerCase()];
    } else {
      const [first, second] = /h/i.test(text) ? [unitMs.h, unitMs.m] : [unitMs.m, unitMs.s];
      ms = parseInt(compound[1]) * first + parseInt(compound[2]) * second;
    }
    return Number.isSafeInteger(ms) ? new Date(now.getTime() + ms - MINUTE) : null;
  }

  const clock = text.match(/^(\d{1,2}):(\d{2})(\s*[ap]m)?$/i);
  if (clock) {
    let hours = parseInt(clock[1]);
    const minutes = parseInt(clock[2]);
    if (clock[3]) {
      const period = clock[3].trim().toLowerCase();
      if (hours < 1 || hours > 12) return null;
      if (period === "pm" && hours !== 12) hours += 12;
      if (period === "am" && hours === 12) hours = 0;
    }
    if (hours > 23 || minutes > 59) return null;
    const target = new Date(now);
    target.setHours(hours, minutes, 0, 0);
    if (target < now) target.setDate(target.getDate() + 1);
    return target;
  }

  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T]\s*(\d{1,2}):(\d{2})$/);
  if (iso) {
    const [year, month, day, hours, minutes] = iso.slice(1).map(Number);
    const date = localDate(year, month, day, hours, minutes);
    return date;
  }

  const slashed = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (slashed) {
    const [a, b, year, hours, minutes] = slashed.slice(1).map(Number);
    const date = localDate(year, b, a, hours, minutes) || localDate(year, a, b, hours, minutes);
    return date;
  }
  return null;
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY_RE =
  /\b(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)\b/i;

// "daily 9am", "weekly mon 9:30pm", "weekly 18:00" (today's weekday)
function parseRepeat(input, now = new Date()) {
  const [, word, rest] = String(input).trim().match(/^(daily|weekly)\b\s*(.*)$/i) || [];
  if (!word) return null;
  const repeat = word.toLowerCase();
  const day = repeat === "weekly" ? rest.match(WEEKDAY_RE)?.[0] : null;
  const clock = (day ? rest.replace(day, "") : rest).trim().replace(/^(\d{1,2})(\s*[ap]m)$/i, "$1:00$2");
  // only a clock time repeats, not "2h" or a date
  const time = /^\d{1,2}:\d{2}/.test(clock) ? parseTime(clock, now) : null;
  if (!time) return { repeat, time: null };
  if (repeat === "weekly") {
    const target = day ? WEEKDAYS.indexOf(day.slice(0, 3).toLowerCase()) : now.getDay();
    time.setDate(time.getDate() + ((target - time.getDay() + 7) % 7));
  }
  return { repeat, time };
}

const repeatLabel = (repeat) => ({ daily: Lang.EVERY_DAY, weekly: Lang.EVERY_WEEK })[repeat];

// the minute poll sends a row at the first tick after its stored time
const dueOf = (stored) => new Date(Math.ceil(stored.getTime() / 60000) * 60000);

function formatTime(date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromNow(date, now = new Date()) {
  const minutes = Math.round((date.getTime() - now.getTime()) / 60000);
  const abs = Math.abs(minutes);
  let text;
  if (abs < 1) text = Lang.FEW_SECONDS;
  else if (abs < 60) text = (abs === 1 ? Lang.MINUTE : Lang.MINUTES).format(abs);
  else if (abs < 1440) {
    const h = Math.round(abs / 60);
    text = (h === 1 ? Lang.HOUR : Lang.HOURS).format(h);
  } else {
    const d = Math.round(abs / 1440);
    text = (d === 1 ? Lang.DAY : Lang.DAYS).format(d);
  }
  return (minutes < 0 ? Lang.AGO : Lang.IN).format(text);
}

async function createMessageObject(replyMessage) {
  let messageObj = {};
  let media = null;
  // the bytes go to stored_media once the whole message checks out; the row keeps only the name
  const encode = async () => {
    const buffer = await replyMessage.download("buffer");
    if (buffer.length > MAX_MEDIA_BYTES) throw new Error("MEDIA_TOO_LARGE");
    media = buffer;
    return true;
  };
  if (replyMessage.text) {
    messageObj.text = replyMessage.text;
  }
  if (replyMessage.image && !replyMessage.document) {
    messageObj.image = await encode();
    if (replyMessage.caption) messageObj.caption = replyMessage.caption;
    messageObj._mediaType = "image";
  }
  if (replyMessage.video && !replyMessage.document) {
    messageObj.video = await encode();
    if (replyMessage.caption) messageObj.caption = replyMessage.caption;
    messageObj._mediaType = "video";
    if (replyMessage.gifPlayback) messageObj.gifPlayback = true;
  }
  if (replyMessage.audio && !replyMessage.document) {
    messageObj.audio = await encode();
    messageObj.mimetype = replyMessage.mimetype || "audio/mp4";
    messageObj._mediaType = "audio";
    if (replyMessage.ptt) messageObj.ptt = true;
  }
  if (replyMessage.document) {
    messageObj.document = await encode();
    if (replyMessage.caption) messageObj.caption = replyMessage.caption;
    messageObj.fileName = replyMessage.fileName || "document";
    messageObj.mimetype = replyMessage.mimetype;
    messageObj._mediaType = "document";
  }
  if (replyMessage.sticker) {
    messageObj.sticker = await encode();
    messageObj._mediaType = "sticker";
  }
  const { _mediaType, ...rest } = messageObj;
  if (!Object.keys(rest).length) throw new Error("UNSUPPORTED");
  if (media) {
    messageObj._media = `schedule-${crypto.randomBytes(6).toString("hex")}`;
    await saveMedia(messageObj._media, media, replyMessage.mimetype || null);
  }
  return { json: JSON.stringify(messageObj), media: messageObj._media };
}

// a row that isn't JSON is sent as plain text, so it is listed as that too
function previewOf(message) {
  try {
    return JSON.parse(message) || {};
  } catch {
    return { text: message };
  }
}

async function listScheduled(m) {
  try {
    const pending = await scheduledMessages.getAllPending();
    if (pending.length === 0) {
      return await m.sendReply(Lang.NONE_PENDING);
    }
    let response = Lang.LIST_HEADER;
    const rows = [];
    pending.sort((a, b) => a.scheduleTime.getTime() - b.scheduleTime.getTime());
    pending.forEach((msg, index) => {
      const due = dueOf(msg.scheduleTime);
      const label = repeatLabel(msg.repeat);
      const time = formatTime(due) + (label ? ` 🔁 ${label}` : "");
      const preview = previewOf(msg.message);
      let content = preview.text || preview.caption || Lang.MEDIA_MESSAGE;
      if (content.length > 30) content = content.substring(0, 30) + "...";
      response += Lang.LIST_ITEM.format(index + 1, msg.id, msg.jid, time, fromNow(due), content);
      rows.push([msg.id, msg.jid, time, fromNow(due), content]);
    });
    const footer = Lang.LIST_FOOTER.format(helpPrefix());
    response += footer;
    await m.sendTable({
      title: Lang.LIST_HEADER.trim(),
      headers: ["ID", Lang.TABLE_TO, Lang.TABLE_TIME, Lang.TABLE_IN, Lang.TABLE_CONTENT],
      rows,
      footer,
      text: response,
    });
  } catch (error) {
    console.error("List scheduled error:", error);
    await m.sendReply(Lang.LIST_FAILED);
  }
}

// .scheduled (the old spelling) reaches this pattern as "schedule" + "d"
Module(
  {
    pattern: "schedule ?(.*)",
    fromMe: true,
    use: "utility",
    desc: Lang.DESC,
  },
  async (m, match) => {
    const prefix = helpPrefix();
    const input = (match[1] || "").trim();
    if (/^(?:list|d)(?:\s|$)/i.test(input)) return await listScheduled(m);
    if (!m.reply_message) {
      return await m.sendReply(
        Lang.NEED_REPLY.replaceAll("{p}", prefix)
      );
    }
    if (!input) {
      return await m.sendReply(
        Lang.NEED_INPUT.replaceAll("{p}", prefix)
      );
    }
    const args = input.split(/\s+/);
    if (args.length < 2) {
      return await m.sendReply(Lang.NEED_BOTH);
    }
    let jid, timeStr;
    if (isValidJID(args[0])) {
      jid = args[0];
      timeStr = args.slice(1).join(" ");
    } else if (isValidJID(args[args.length - 1])) {
      jid = args[args.length - 1];
      timeStr = args.slice(0, -1).join(" ");
    } else {
      const jidArg = args.find((arg) => isValidJID(arg));
      if (jidArg) {
        jid = jidArg;
        timeStr = args.filter((arg) => arg !== jidArg).join(" ");
      } else {
        return await m.sendReply(
          Lang.BAD_JID
        );
      }
    }
    const repeating = parseRepeat(timeStr);
    const scheduleTime = repeating ? repeating.time : parseTime(timeStr);
    if (!scheduleTime) {
      return await m.sendReply(
        Lang.BAD_TIME
      );
    }
    const originalTime = dueOf(scheduleTime);
    if (originalTime <= new Date()) {
      return await m.sendReply(Lang.PAST);
    }
    if (!repeating && originalTime < new Date(Date.now() + 2 * 60000)) {
      return await m.sendReply(
        Lang.TOO_SOON
      );
    }
    try {
      const { json, media } = await createMessageObject(m.reply_message);
      try {
        await scheduledMessages.add(jid, json, scheduleTime, repeating?.repeat);
      } catch (error) {
        if (media) await deleteMedia(media).catch(() => {});
        throw error;
      }
      await m.sendReply(
        Lang.SCHEDULED.format(formatTime(originalTime), fromNow(originalTime), jid) +
          (repeating ? Lang.REPEATS.format(repeatLabel(repeating.repeat)).replaceAll("{p}", prefix) : "")
      );
    } catch (error) {
      if (error.message === "MEDIA_TOO_LARGE") {
        return await m.sendReply(
          Lang.TOO_LARGE.format(MAX_MEDIA_BYTES / 1024 / 1024)
        );
      }
      if (error.message === "UNSUPPORTED") return await m.sendReply(Lang.UNSUPPORTED);
      console.error("Schedule error:", error);
      await m.sendReply(Lang.FAILED);
    }
  }
);
Module(
  {
    pattern: "cancel ?(.*)",
    fromMe: true,
    use: "utility",
    desc: Lang.CANCEL_DESC,
  },
  async (m, match) => {
    if (!match[1]) {
      return await m.sendReply(
        Lang.CANCEL_NEED_ID.format(helpPrefix())
      );
    }
    const messageId = parseInt(match[1].trim());
    if (isNaN(messageId)) {
      return await m.sendReply(Lang.CANCEL_BAD_ID);
    }
    try {
      const success = await scheduledMessages.delete(messageId);
      if (success) {
        await m.sendReply(
          Lang.CANCELLED.format(messageId)
        );
      } else {
        await m.sendReply(Lang.NOT_FOUND);
      }
    } catch (error) {
      console.error("Cancel scheduled error:", error);
      await m.sendReply(Lang.CANCEL_FAILED);
    }
  }
);

module.exports = { parseTime, parseRepeat };
