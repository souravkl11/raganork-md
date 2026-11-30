// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const fs = require("fs");
const { Module } = require("../main");
const config = require("../config");
const context = require("../core/context");
const { botIds, ownerTarget } = require("../core/identity");
const { callsFor } = require("../core/calls/manager");
const audio = require("../core/calls/audio");
const video = require("../core/calls/video");
const { helpPrefix } = require("../core/plugins/registry");
const { setVar } = require("./manage");
const { getString } = require("./utils/lang");
const { saveMedia, deleteMedia, mediaRef } = require("../core/db/models/media");
const Lang = getString("call");

const MAX_RECORD_BYTES = 10 * 60 * audio.SAMPLE_RATE * 2;
const MAX_VIDEO_BYTES = 32 * 1024 * 1024;

const p = (text) => text.replaceAll("{p}", helpPrefix());

function pickTarget(message, arg) {
  const digits = arg.replace(/[^0-9]/g, "");
  if (digits.length >= 7) return digits;
  if (!message.jid.endsWith("@g.us")) return message.jid;
  return message.reply_message?.jid || null;
}

const display = (target) => target.split("@")[0].split(":")[0];

function recordingTarget(message, summary) {
  const to = ownerTarget(message.client);
  const { pn, lid } = botIds(message.client);
  const sameChat = to === pn || to === lid ? [pn, lid] : [to];
  return { to, label: sameChat.includes(message.jid) ? undefined : summary };
}

function endSummary(call) {
  if (call.activeAt) return Lang.DURATION.format(Math.round((Date.now() - call.activeAt) / 1000));
  if (call.endReason === "rejected") return Lang.DECLINED;
  return Lang.NO_ANSWER;
}

Module(
  {
    pattern: "call(?:\\s+(.*))?$",
    fromMe: true,
    desc: Lang.DESC,
    usage: Lang.USAGE,
    use: "owner",
  },
  async (message, match) => {
    const bot = context.current()?.bot;
    if (!bot) return;
    const manager = callsFor(bot);
    const arg = (match[1] || "").trim();

    if (/^(end|stop|hangup)$/i.test(arg)) {
      const calls = manager.active();
      if (!calls.length) return await message.sendReply(Lang.NONE_ACTIVE);
      await Promise.all(calls.map((c) => c.hangup()));
      return await message.sendReply(Lang.HUNG_UP.format(calls.length));
    }

    const target = pickTarget(message, arg);
    if (!target) return await message.sendReply(p(Lang.NO_TARGET));

    let playback = null;
    let clip = null;
    const reply = message.reply_message;
    const isVideo = Boolean(reply?.video || (reply?.document && /^video\//.test(reply.mimetype)));
    if (isVideo) {
      let buffer;
      try {
        buffer = await reply.download("buffer");
        clip = await video.toCallVideo(buffer);
      } catch (err) {
        config.logger.warn({ err }, "call video could not be encoded");
        return await message.sendReply(Lang.BAD_VIDEO);
      }
      const sound = await audio.toCallPcm(buffer).catch(() => Buffer.alloc(0));
      // silence out to the video's length, so "played" means both are done
      playback = Buffer.alloc(Math.ceil(clip.seconds * audio.SAMPLE_RATE) * 2);
      sound.copy(playback);
    } else if (reply && (reply.audio || (reply.document && /^audio\//.test(reply.mimetype)))) {
      try {
        playback = await audio.toCallPcm(await reply.download("buffer"));
      } catch {
        return await message.sendReply(Lang.BAD_AUDIO);
      }
    }

    let call;
    try {
      call = await manager.call(target, { video: Boolean(clip) });
    } catch (err) {
      const reasons = {
        NOT_ON_WA: Lang.NOT_ON_WA.format(display(target)),
        BAD_TARGET: p(Lang.NO_TARGET),
        NO_LID: Lang.NO_LID,
        SELF: Lang.SELF,
        NO_DEVICES: Lang.NOT_ON_WA.format(display(target)),
      };
      return await message.sendReply(reasons[err.code] || Lang.FAILED.format(err.message));
    }
    await message.sendReply((clip ? Lang.CALLING_VIDEO : Lang.CALLING).format(display(target)));

    const recording = [];
    let recorded = 0;
    let recordingAt = 0;
    call.on("audio", (pcm) => {
      if (recorded >= MAX_RECORD_BYTES) return;
      recordingAt ||= Date.now();
      recording.push(pcm);
      recorded += pcm.length;
    });
    const frames = [];
    let frameBytes = 0;
    call.on("video", (frame) => {
      if (frameBytes >= MAX_VIDEO_BYTES) return;
      frames.push({ ...frame, at: Date.now() });
      frameBytes += frame.data.length;
    });
    let started = false;
    const startPlayback = () => {
      if (!playback || started || call.ended) return;
      started = true;
      if (clip) call.playVideo(clip.h264);
      call.play(playback);
      call.once("played", () => setTimeout(() => call.hangup(), 1500));
    };
    call.once("accepted", () => setTimeout(startPlayback, 1000));
    call.once("end", async () => {
      const summary = Lang.ENDED.format(display(target), endSummary(call));
      await message.sendReply(summary);
      const { to, label } = recordingTarget(message, summary);
      const pcm = Buffer.concat(recording);
      if (frames.length >= video.FPS) {
        try {
          const mp4 = await video.recordingToMp4(frames, { pcm, at: recordingAt });
          return await message.client.sendMessage(to, { video: mp4, mimetype: "video/mp4", caption: label });
        } catch (err) {
          config.logger.warn({ err }, "call video recording could not be saved");
        }
      }
      if (audio.pcmSeconds(pcm) < 1) return;
      const voice = await audio.pcmToVoiceNote(pcm);
      if (label) await message.client.sendMessage(to, { text: label });
      await message.client.sendMessage(to, { audio: voice, mimetype: "audio/ogg; codecs=opus", ptt: true });
    });
  },
);

const MAX_GREETING_SECONDS = 30;

async function saveGreetingAudio(message, reply) {
  const file = await reply.download();
  let pcm;
  try {
    pcm = await audio.toCallPcm(fs.readFileSync(file));
  } catch {
    return await message.sendReply(Lang.BAD_AUDIO);
  } finally {
    fs.rmSync(file, { force: true });
  }
  pcm = pcm.subarray(0, MAX_GREETING_SECONDS * audio.SAMPLE_RATE * 2);
  const ref = await saveMedia("voicemail-greeting", await audio.pcmToCompactOgg(pcm), "audio/ogg");
  await setVar("CALL_VOICEMAIL_GREETING", ref, false);
  return await message.sendReply(Lang.VOICEMAIL_GREETING_SET);
}

const status = (on) => (on ? Lang.ENABLED : Lang.DISABLED);

Module(
  {
    pattern: "voicemail ?(.*)",
    fromMe: true,
    desc: Lang.VOICEMAIL_DESC,
    usage: Lang.VOICEMAIL_USAGE,
    use: "owner",
  },
  async (message, match) => {
    const [action = "", ...rest] = (match[1] || "").trim().split(/\s+/);
    const value = rest.join(" ").trim();
    const say = (text, ...args) => message.sendReply(p(text.format(...args)));

    switch (action.toLowerCase()) {
      case "":
        return await say(
          Lang.VOICEMAIL_HELP,
          status(config.CALL_VOICEMAIL === true),
          config.CALL_VOICEMAIL_DELAY || "15",
          config.CALL_VOICEMAIL_SECONDS || "60",
          /^(https?:|media:)/i.test(config.CALL_VOICEMAIL_GREETING || "")
            ? Lang.VOICEMAIL_GREETING_AUDIO
            : config.CALL_VOICEMAIL_GREETING || Lang.VOICEMAIL_GREETING,
          status(config.CALL_VOICEMAIL_AI === true),
        );
      case "ai": {
        const state = value.toLowerCase();
        if (state === "off") {
          await setVar("CALL_VOICEMAIL_AI", "false", false);
          return await say(Lang.VOICEMAIL_AI_OFF);
        }
        if (state !== "on") return await say(Lang.VOICEMAIL_USAGE);
        if (!config.GEMINI_API_KEY) return await say(p(Lang.VOICEMAIL_AI_NO_KEY));
        await setVar("CALL_VOICEMAIL_AI", "true", false);
        await setVar("CALL_VOICEMAIL", "true", false);
        return await say(config.REJECT_CALLS === true ? Lang.VOICEMAIL_ON_REJECT : Lang.VOICEMAIL_AI_ON);
      }
      case "note": {
        // not `value`: instructions keep their line breaks
        const note = (match[1] || "").trim().replace(/^\S+\s*/, "") || message.reply_message?.text?.trim();
        if (!note) {
          const current = String(config.CALL_VOICEMAIL_NOTE || "").trim();
          return await message.sendReply(
            current ? p(Lang.VOICEMAIL_NOTE_CURRENT).format(current) : p(Lang.VOICEMAIL_NOTE_EMPTY),
          );
        }
        const clear = /^(off|reset|clear)$/i.test(note);
        await setVar("CALL_VOICEMAIL_NOTE", clear ? "" : note, false);
        return await say(clear ? Lang.VOICEMAIL_NOTE_CLEARED : Lang.VOICEMAIL_NOTE_SET);
      }
      case "on":
        await setVar("CALL_VOICEMAIL", "true", false);
        return await say(config.REJECT_CALLS === true ? Lang.VOICEMAIL_ON_REJECT : Lang.VOICEMAIL_ON);
      case "off":
        await setVar("CALL_VOICEMAIL", "false", false);
        return await say(Lang.VOICEMAIL_OFF);
      case "delay":
      case "time": {
        const max = action.toLowerCase() === "delay" ? 50 : 300;
        const n = Number.parseInt(value, 10);
        if (!Number.isFinite(n) || n < (action === "delay" ? 0 : 5) || n > max) {
          return await say(Lang.VOICEMAIL_BAD_NUMBER, max);
        }
        if (action.toLowerCase() === "delay") {
          await setVar("CALL_VOICEMAIL_DELAY", String(n), false);
          return await say(Lang.VOICEMAIL_DELAY_SET, n);
        }
        await setVar("CALL_VOICEMAIL_SECONDS", String(n), false);
        return await say(Lang.VOICEMAIL_TIME_SET, n);
      }
      case "greeting": {
        const reply = message.reply_message;
        if (!value && (reply?.audio || reply?.video)) return await saveGreetingAudio(message, reply);
        if (!value) return await say(Lang.VOICEMAIL_USAGE);
        if (/^(off|reset|default)$/i.test(value)) {
          if (mediaRef(config.CALL_VOICEMAIL_GREETING)) await deleteMedia("voicemail-greeting");
          await setVar("CALL_VOICEMAIL_GREETING", "", false);
          return await say(Lang.VOICEMAIL_GREETING_RESET);
        }
        await setVar("CALL_VOICEMAIL_GREETING", value, false);
        return await say(Lang.VOICEMAIL_GREETING_SET);
      }
      default:
        return await say(Lang.VOICEMAIL_USAGE);
    }
  },
);
