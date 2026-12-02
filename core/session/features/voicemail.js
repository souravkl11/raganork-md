// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../../config");
const { callsFor } = require("../../calls/manager");
const { willReject } = require("./calls");
const audio = require("../../calls/audio");
const { ownerTarget } = require("../../identity");
const { loadMedia, mediaRef } = require("../../db/models/media");
const { screeningOn, createScreen, liveMessage } = require("./call-screen");

const { logger } = config;

const TTS_LANGS = { spanish: "es", turkish: "tr", indonesian: "id", brazilian: "pt", chinese: "zh-CN", french: "fr" };
const MAX_RECORD_SECONDS = 300;
const SCREEN_RECORD_SECONDS = 185;

const seconds = (raw, fallback, max) => {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
};

async function speak(text) {
  const language = String(config.LANGUAGE || "").toLowerCase();
  const malayalam = /[ഀ-ൿ]/.test(text);
  const indian = !malayalam && (language === "manglish" || language === "hinglish");
  try {
    return await audio.toCallPcm(await require("../../private").tts(text, { lang: indian ? "en-IN" : null }));
  } catch (err) {
    logger.warn({ err: err?.message }, "tts failed, using google tts");
  }
  return audio.ttsPcm(text, malayalam ? "ml" : TTS_LANGS[language] || "en");
}

const greetings = new Map();

async function greetingPcm(Lang) {
  const source = (config.CALL_VOICEMAIL_GREETING || "").trim() || Lang.VOICEMAIL_GREETING;
  if (greetings.has(source)) return greetings.get(source);
  let pcm;
  const stored = mediaRef(source);
  if (stored) {
    const media = await loadMedia(stored);
    if (!media) throw new Error("stored greeting is missing");
    pcm = await audio.toCallPcm(media.data);
  } else if (/^https?:\/\//i.test(source)) {
    pcm = await audio.toCallPcm(await require("../../net").getBuffer(source));
  } else {
    pcm = await speak(source);
  }
  if (greetings.size > 20) greetings.clear();
  greetings.set(source, pcm);
  return pcm;
}

async function callerNumber(bot, call) {
  if (call.callerPn) return call.callerPn.split("@")[0].split(":")[0];
  const jid = call.peer || "";
  if (jid.endsWith("@lid")) {
    const pn = await bot.sock.signalRepository.lidMapping.getPNForLID(jid).catch(() => null);
    if (pn) return pn.split("@")[0].split(":")[0];
  }
  return jid.split("@")[0].split(":")[0];
}

function screenReport(Lang, number, duration, screen) {
  const { report, transcript } = screen;
  const parts = [Lang.SCREEN_REPORT.format(number, duration)];
  if (report) {
    parts.push(Lang.SCREEN_DETAILS.format(report.caller || "-", report.reason || "-"));
    if (report.urgent === true) parts.push(Lang.SCREEN_URGENT);
  } else parts.push(Lang.SCREEN_NO_REPORT);
  if (transcript) parts.push(Lang.SCREEN_TRANSCRIPT.format(transcript));
  return parts.join("\n\n");
}

function handleVoicemail(bot, call) {
  const Lang = require("../../../plugins/utils/lang").getString("call");
  const delay = seconds(config.CALL_VOICEMAIL_DELAY, 15, 50);
  const limit = seconds(config.CALL_VOICEMAIL_SECONDS, 60, MAX_RECORD_SECONDS) || 60;
  const recording = [];
  let recordingOn = false;
  let recorded = 0;
  let limitTimer = null;

  const greeting = greetingPcm(Lang).catch((err) => {
    logger.warn({ err: err?.message }, "voicemail greeting unavailable, using the beep only");
    return null;
  });

  let progress = null;
  const progressText = (number) =>
    [Lang.SCREEN_LIVE.format(number), screen.transcript && Lang.SCREEN_TRANSCRIPT.format(screen.transcript)]
      .filter(Boolean)
      .join("\n\n");
  const startProgress = () => {
    progress = callerNumber(bot, call)
      .then((number) => ({ number, message: liveMessage(bot.sock, ownerTarget(bot.sock), progressText(number)) }))
      .catch((err) => {
        logger.warn({ err: err?.message }, "could not send the screening message");
        return null;
      });
  };
  const showProgress = () => progress?.then((live) => live?.message.update(progressText(live.number)));

  const screen = screeningOn() ? createScreen(bot, call, { onTurn: showProgress }) : null;
  let screened = false;

  let played = false;
  const playGreeting = async () => {
    if (played || call.ended) return;
    played = true;
    if (screen) {
      recordingOn = true;
      if (await screen.start()) {
        screened = true;
        startProgress();
        return;
      }
      recordingOn = false;
      recording.length = 0;
      recorded = 0;
    }
    const pcm = await greeting;
    if (call.ended) return;
    if (pcm) call.play(pcm);
    call.play(audio.beep());
    call.once("played", () => {
      recordingOn = true;
      limitTimer = setTimeout(() => call.hangup(), limit * 1000);
      limitTimer.unref?.();
    });
  };
  call.once("ready", playGreeting);
  const answerTimer = setTimeout(() => {
    if (!bot.sock) return;
    if (call.ended || !(config.CALL_VOICEMAIL === true && !willReject(call.from, call.callerPn))) return;
    screen?.connect();
    call.answer();
    setTimeout(playGreeting, 3000).unref?.();
  }, delay * 1000);
  answerTimer.unref?.();

  call.on("audio", (pcm) => {
    if (!recordingOn || recorded > (screen ? SCREEN_RECORD_SECONDS : limit + 5) * audio.SAMPLE_RATE * 2) return;
    audio.pushTimed(recording, pcm);
    recorded += pcm.length;
  });

  call.once("end", async () => {
    clearTimeout(answerTimer);
    clearTimeout(limitTimer);
    if (!call.answered) return;
    const pcm = Buffer.concat(recording.map((chunk) => chunk.pcm));
    const hasAudio = audio.pcmSeconds(pcm) >= 1;
    const failure = screened ? "" : screen?.error;
    if (!screened && !hasAudio && !failure) return;
    try {
      const owner = ownerTarget(bot.sock);
      const live = await progress;
      const number = live?.number || (await callerNumber(bot, call));
      const duration = Math.round(screened ? (Date.now() - call.activeAt) / 1000 || 0 : audio.pcmSeconds(pcm));
      const parts = [];
      if (screened) parts.push(screenReport(Lang, number, duration, screen));
      else if (hasAudio) parts.push(Lang.VOICEMAIL_FROM.format(number, duration));
      if (failure) parts.push(Lang.SCREEN_FAILED.format(number, failure));
      if (live) await live.message.finish(parts.join("\n\n"));
      else await bot.sock.sendMessage(owner, { text: parts.join("\n\n") });
      if (!hasAudio) return;
      const voice = await audio.pcmToVoiceNote(screened ? audio.mixTimeline([...recording, ...screen.spoken]) : pcm);
      await bot.sock.sendMessage(owner, { audio: voice, mimetype: "audio/ogg; codecs=opus", ptt: true });
    } catch (err) {
      logger.warn({ err }, "failed to deliver voicemail");
    }
  });
}

function wireVoicemail(bot) {
  if (bot._voicemailWired) return;
  bot._voicemailWired = true;
  callsFor(bot).onIncoming(
    (call) => handleVoicemail(bot, call),
    (from, callerPn) => config.CALL_VOICEMAIL === true && !willReject(from, callerPn),
  );
}

module.exports = { wireVoicemail, handleVoicemail };
