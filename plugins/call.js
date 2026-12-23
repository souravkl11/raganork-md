// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const fs = require("fs");
const { Module } = require("../main");
const config = require("../config");
const context = require("../core/context");
const { botIds, ownerTarget, phoneLabel } = require("../core/identity");
const { callsFor } = require("../core/calls/manager");
const { maleVoices, femaleVoices, RANDOM_VOICE, resolveVoice } = require("../core/calls/voices");
const audio = require("../core/calls/audio");
const video = require("../core/calls/video");
const { createScreen, liveMessage, outgoingInstruction, END_OUTGOING } = require("../core/session/features/call-screen");
const { voicemailExcluded } = require("../core/session/features/calls");
const { helpPrefix } = require("../core/plugins/registry");
const { setVar, delVar } = require("./manage");
const { getString } = require("./utils/lang");
const { saveMedia, deleteMedia, mediaRef } = require("../core/db/models/media");
const Lang = getString("call");

const MAX_RECORD_BYTES = 10 * 60 * audio.SAMPLE_RATE * 2;
const MAX_VIDEO_BYTES = 32 * 1024 * 1024;
const EDIT_WINDOW_MS = 14 * 60 * 1000;

const p = (text) => text.replaceAll("{p}", helpPrefix());
const voiceHelp = (text, ...args) => p(`${text.format(...args).trimEnd()}\n\n${Lang.AI_VOICE_HELP}`);

const voiceSet = (voice) =>
  voice === RANDOM_VOICE ? Lang.AI_VOICE_RANDOM_SET : Lang.AI_VOICE_SET.format(voice);

async function changeVoice(message, value) {
  const name = value.toLowerCase();
  if (!name || name === "list") {
    const saved = resolveVoice(config.CALL_AI_VOICE);
    const current = saved === RANDOM_VOICE ? Lang.AI_VOICE_RANDOM : saved || Lang.AI_VOICE_DEFAULT;
    return await message.sendReply(p(Lang.AI_VOICE_LIST).format(
      current,
      maleVoices.join(", "),
      femaleVoices.join(", "),
    ));
  }
  if (name === "default") {
    await delVar("CALL_AI_VOICE", false, { global: false });
    const inherited = resolveVoice(config.CALL_AI_VOICE);
    return await message.sendReply(inherited ? voiceSet(inherited) : Lang.AI_VOICE_RESET);
  }
  const voice = resolveVoice(value);
  if (!voice) return await message.sendReply(p(Lang.AI_VOICE_INVALID));
  await setVar("CALL_AI_VOICE", voice, false);
  return await message.sendReply(voiceSet(voice));
}

function pickTarget(message, arg) {
  const digits = arg.replace(/[^0-9]/g, "");
  if (digits.length >= 7) return digits;
  if (!message.jid.endsWith("@g.us")) return message.jid;
  return message.reply_message?.jid || null;
}

const display = async (message, target) => (await phoneLabel(message.client, target)) || Lang.UNKNOWN_NUMBER;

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

async function prepareVideo(buffer) {
  const [clip, sound] = await Promise.all([
    video.toCallVideo(buffer),
    audio.toCallPcm(buffer).catch(() => Buffer.alloc(0)),
  ]);
  // silence out to the video's length, so "played" means both are done
  const pcm = Buffer.alloc(Math.ceil(clip.seconds * audio.SAMPLE_RATE) * 2);
  sound.copy(pcm);
  return { h264: clip.h264, pcm };
}

function aiCall({ message, bot, call, number, task, calling, sentKey }) {
  const sock = message.client;
  // the transcript never goes to others in the chat
  const { to, label } = recordingTarget(message, true);
  const here = !label;
  const chat = liveMessage(sock, message.jid, calling, sentKey);
  let report = here ? chat : null;
  let head = calling;
  const withTranscript = (...top) =>
    [...top, screen.transcript && Lang.SCREEN_TRANSCRIPT.format(screen.transcript)].filter(Boolean).join("\n\n");
  const screen = createScreen(bot, call, {
    instruction: outgoingInstruction(sock.user?.name, task),
    tool: END_OUTGOING,
    opening: "The call was just answered. Open it the way your instructions say.",
    onTurn: () => report?.update(withTranscript(here ? head : Lang.AI_REPORT.format(number))),
  });

  const recording = [];
  let recorded = 0;
  call.once("accepted", () => {
    screen.connect();
    head = Lang.PICKED_UP.format(number);
    chat.update(head);
    report ||= liveMessage(sock, to, Lang.AI_REPORT.format(number));
    call.on("audio", (pcm) => {
      if (recorded >= MAX_RECORD_BYTES) return;
      audio.pushTimed(recording, pcm);
      recorded += pcm.length;
    });
    setTimeout(async () => {
      try {
        if (call.ended || (await screen.start()) || !screen.error) return;
        await call.hangup();
        await message.sendReply(Lang.AI_FAILED.format(screen.error));
      } catch (err) {
        config.logger.warn({ err }, "ai call could not be started");
      }
    }, 1000);
  });

  call.once("end", async () => {
    try {
      const ended = `${head}\n${Lang.CALL_ENDED.format(endSummary(call))}`;
      const outcome = screen.report?.outcome && Lang.AI_OUTCOME.format(screen.report.outcome);
      if (here) await chat.finish(withTranscript(ended, outcome));
      else {
        await chat.finish(ended);
        await report?.finish(withTranscript(Lang.AI_REPORT.format(number), outcome));
      }
      if (!recording.length) return;
      const voice = await audio.pcmToVoiceNote(audio.mixTimeline([...recording, ...screen.spoken]));
      await sock.sendMessage(to, { audio: voice, mimetype: "audio/ogg; codecs=opus", ptt: true });
    } catch (err) {
      config.logger.warn({ err }, "failed to deliver the ai call report");
    }
  });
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
    const arg = (match[1] || "").trim();
    const voice = arg.match(/^voice(?:\s+(.*))?$/is);
    if (voice) return await changeVoice(message, voice[1]?.trim() || "");

    const bot = context.current()?.bot;
    if (!bot) return;
    const manager = callsFor(bot);

    if (/^help$/i.test(arg)) return await message.sendReply(voiceHelp(Lang.HELP));

    if (/^(end|stop|hangup)$/i.test(arg)) {
      const calls = manager.active();
      if (!calls.length) return await message.sendReply(Lang.NONE_ACTIVE);
      await Promise.all(calls.map((c) => c.hangup()));
      return await message.sendReply(Lang.HUNG_UP.format(calls.length));
    }

    if (!(await manager.available())) return await message.sendReply(Lang.UNAVAILABLE);
    if (!arg && !message.reply_message) return await message.sendReply(voiceHelp(Lang.HELP));

    const ai = arg.match(/^(.*?)(?:^|\s)ai(?:\s+(.*))?$/is);
    const target = pickTarget(message, ai ? ai[1] : arg);
    if (!target) return await message.sendReply(p(Lang.NO_TARGET));
    const task = ai?.[2]?.trim();
    if (ai && !task) return await message.sendReply(p(Lang.AI_NO_TASK));
    if (ai && !config.GEMINI_API_KEY) return await message.sendReply(p(Lang.VOICEMAIL_AI_NO_KEY));

    let playback = null;
    const reply = ai ? null : message.reply_message;
    const isVideo = Boolean(reply?.video || (reply?.document && /^video\//.test(reply.mimetype)));
    let source = null;
    if (isVideo) {
      try {
        source = await reply.download("buffer");
        await video.checkVideo(source);
      } catch (err) {
        config.logger.warn({ err }, "call video could not be read");
        return await message.sendReply(Lang.BAD_VIDEO);
      }
    } else if (reply && (reply.audio || (reply.document && /^audio\//.test(reply.mimetype)))) {
      try {
        playback = await audio.toCallPcm(await reply.download("buffer"));
      } catch {
        return await message.sendReply(Lang.BAD_AUDIO);
      }
    }

    const shown = await display(message, target);
    let call;
    try {
      call = await manager.call(target, { video: isVideo });
    } catch (err) {
      const reasons = {
        UNAVAILABLE: Lang.UNAVAILABLE,
        NOT_ON_WA: Lang.NOT_ON_WA.format(shown),
        BAD_TARGET: p(Lang.NO_TARGET),
        NO_LID: Lang.NO_LID,
        SELF: Lang.SELF,
        NO_DEVICES: Lang.NOT_ON_WA.format(shown),
      };
      return await message.sendReply(reasons[err.code] || Lang.FAILED.format(err.message));
    }
    let status = (isVideo ? Lang.CALLING_VIDEO : Lang.CALLING).format(shown);
    const sending = message.sendReply(status);
    const sentKey = sending.then((sent) => sent.key);
    if (task) {
      aiCall({ message, bot, call, number: shown, task, calling: status, sentKey });
      return await sentKey;
    }
    const sentAt = Date.now();
    let edits = Promise.resolve();
    const show = (text) => {
      edits = edits
        .then(async () => message.edit(text, message.jid, await sentKey))
        .then(
          () => true,
          (err) => (config.logger.warn({ err }, "call status could not be edited"), false),
        );
      return edits;
    };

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
    let prepared = null;
    let started = false;
    const startPlayback = async () => {
      if (!(playback || prepared) || started || call.ended) return;
      started = true;
      if (prepared) {
        const clip = await prepared;
        if (!clip || call.ended) return;
        call.playVideo(clip.h264);
        playback = clip.pcm;
      }
      call.play(playback);
      call.once("played", () => setTimeout(() => call.hangup(), 1500));
    };
    call.once("accepted", () => {
      status = Lang.PICKED_UP.format(shown);
      show(status);
      setTimeout(startPlayback, 1000);
    });
    call.once("end", async () => {
      const summary = Lang.ENDED.format(shown, endSummary(call));
      const ended = `${status}\n${Lang.CALL_ENDED.format(endSummary(call))}`;
      if (Date.now() - sentAt > EDIT_WINDOW_MS || !(await show(ended))) await message.sendReply(ended);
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

    // the phone rings while the video is encoded
    if (isVideo) {
      prepared = prepareVideo(source).catch(async (err) => {
        config.logger.warn({ err }, "call video could not be encoded");
        await call.hangup();
        await message.sendReply(Lang.BAD_VIDEO);
        return null;
      });
    }
    await sentKey;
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

const bareId = (jid) => String(jid).split("@")[0].split(":")[0];

function excludeTarget(message, value) {
  // a typed mention has the lid's digits, not a number
  const mentioned = value && message.mention?.[0];
  if (mentioned) return mentioned;
  if (value) {
    const digits = value.replace(/[^0-9]/g, "");
    return digits.length >= 7 ? `${digits}@s.whatsapp.net` : null;
  }
  const target = message.reply_message?.jid || (message.jid.endsWith("@g.us") ? null : message.jid);
  const { lidNumber, pnNumber } = botIds(message.client);
  return target && ![lidNumber, pnNumber].includes(bareId(target)) ? target : null;
}

async function callerIds(sock, jid) {
  const mapping = sock.signalRepository?.lidMapping;
  const isLid = jid.endsWith("@lid");
  const other = await (isLid ? mapping?.getPNForLID(jid) : mapping?.getLIDForPN(jid))?.catch(() => null);
  const pn = isLid ? other : jid;
  const lid = isLid ? jid : other;
  return [pn && bareId(pn), lid && `${bareId(lid)}@lid`].filter(Boolean);
}

const labelFor = async (message, ids) => (await phoneLabel(message.client, ids[0])) || Lang.UNKNOWN_NUMBER;

async function changeExcluded(message, action, value) {
  const say = (text, ...args) => message.sendReply(p(text).format(...args));
  const list = voicemailExcluded();
  const save = (entries) =>
    setVar("CALL_VOICEMAIL_EXCLUDED", entries.map((ids) => ids.join("/")).join(","), false);

  if (action === "exclude" && /^list$/i.test(value)) {
    if (!list.length) return await say(Lang.VOICEMAIL_EXCLUDE_EMPTY);
    const labels = await Promise.all(list.map((ids) => labelFor(message, ids)));
    return await say(Lang.VOICEMAIL_EXCLUDE_LIST, labels.map((label, i) => `${i + 1}. ${label}`).join("\n"));
  }
  if (action === "include" && /^all$/i.test(value)) {
    await save([]);
    return await say(Lang.VOICEMAIL_INCLUDED_ALL);
  }

  const target = excludeTarget(message, value);
  if (!target) return await say(Lang.VOICEMAIL_EXCLUDE_WHO);
  const ids = await callerIds(message.client, target);
  const label = await labelFor(message, ids);
  const same = (entry) => entry.some((id) => ids.includes(id));
  const listed = list.some(same);
  const others = list.filter((entry) => !same(entry));
  if (action === "include") {
    if (!listed) return await say(Lang.VOICEMAIL_NOT_EXCLUDED, label);
    await save(others);
    return await say(Lang.VOICEMAIL_INCLUDED, label);
  }
  await save([...others, ids]);
  return await say(listed ? Lang.VOICEMAIL_ALREADY_EXCLUDED : Lang.VOICEMAIL_EXCLUDED, label);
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
        return await message.sendReply(voiceHelp(
          Lang.VOICEMAIL_HELP,
          status(config.CALL_VOICEMAIL === true),
          config.CALL_VOICEMAIL_DELAY || "15",
          config.CALL_VOICEMAIL_SECONDS || "60",
          /^(https?:|media:)/i.test(config.CALL_VOICEMAIL_GREETING || "")
            ? Lang.VOICEMAIL_GREETING_AUDIO
            : config.CALL_VOICEMAIL_GREETING || Lang.VOICEMAIL_GREETING,
          status(config.CALL_VOICEMAIL_AI === true),
          voicemailExcluded().length,
        ));
      case "voice":
        return await changeVoice(message, value);
      case "exclude":
      case "include":
        return await changeExcluded(message, action.toLowerCase(), value);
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
