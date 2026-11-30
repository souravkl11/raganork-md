// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const fs = require("fs");
const ffmpeg = require("fluent-ffmpeg");
const { uniqueTempPath } = require("../helpers");

const SAMPLE_RATE = 16000;

async function toCallPcm(buffer) {
  const input = uniqueTempPath("call-in");
  await fs.promises.writeFile(input, buffer);
  try {
    return await new Promise((resolve, reject) => {
      const chunks = [];
      const out = ffmpeg(input)
        .noVideo()
        .audioChannels(1)
        .audioFrequency(SAMPLE_RATE)
        .format("s16le")
        .on("error", reject)
        .pipe();
      out.on("data", (c) => chunks.push(c));
      out.on("end", () => resolve(Buffer.concat(chunks)));
      out.on("error", reject);
    });
  } finally {
    fs.promises.unlink(input).catch(() => {});
  }
}

function pcmToWav(pcm, sampleRate = SAMPLE_RATE) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function pcmToOgg(pcm, { filters = [], rate, bitrate }) {
  const input = uniqueTempPath("call-rec.wav");
  await fs.promises.writeFile(input, pcmToWav(pcm));
  try {
    return await new Promise((resolve, reject) => {
      const chunks = [];
      const out = ffmpeg(input)
        .audioFilters(filters)
        .audioCodec("libopus")
        .audioChannels(1)
        .audioFrequency(rate)
        .audioBitrate(bitrate)
        .outputOptions(["-application", "voip", "-map_metadata", "-1"])
        .format("ogg")
        .on("error", reject)
        .pipe();
      out.on("data", (c) => chunks.push(c));
      out.on("end", () => resolve(Buffer.concat(chunks)));
      out.on("error", reject);
    });
  } finally {
    fs.promises.unlink(input).catch(() => {});
  }
}

const pcmToVoiceNote = (pcm) =>
  pcmToOgg(pcm, {
    filters: ["highpass=f=80", "loudnorm=I=-16:TP=-1.5:LRA=11"],
    rate: 48000,
    bitrate: "48k",
  });

const pcmToCompactOgg = (pcm) => pcmToOgg(pcm, { filters: ["loudnorm=I=-16:TP=-1.5"], rate: 16000, bitrate: "24k" });

function beep(ms = 400, hz = 880) {
  const n = Math.round((SAMPLE_RATE * ms) / 1000);
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const fade = Math.min(1, i / 160, (n - i) / 160);
    out.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE) * 9000 * fade), i * 2);
  }
  return out;
}

const pcmSeconds = (pcm) => pcm.length / 2 / SAMPLE_RATE;

function pushTimed(timeline, pcm) {
  const ms = (buffer) => (buffer.length / 2 / SAMPLE_RATE) * 1000;
  const last = timeline[timeline.length - 1];
  const at = Math.max(last ? last.at + ms(last.pcm) : 0, Date.now() - ms(pcm));
  timeline.push({ at, pcm });
}

function mixTimeline(segments) {
  if (!segments.length) return Buffer.alloc(0);
  const origin = segments.reduce((min, s) => Math.min(min, s.at), Infinity);
  const offset = (s) => Math.round(((s.at - origin) * SAMPLE_RATE) / 1000) * 2;
  const out = Buffer.alloc(segments.reduce((max, s) => Math.max(max, offset(s) + s.pcm.length), 0));
  for (const segment of segments) {
    const start = offset(segment);
    for (let i = 0; i + 1 < segment.pcm.length; i += 2) {
      const sum = out.readInt16LE(start + i) + segment.pcm.readInt16LE(i);
      out.writeInt16LE(Math.max(-32768, Math.min(32767, sum)), start + i);
    }
  }
  return out;
}

function createDownsampler() {
  const size = 31;
  const cutoff = 7400 / 24000;
  const taps = Array.from({ length: size }, (_, i) => {
    const x = i - (size - 1) / 2;
    const sinc = x ? Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x) : 2 * cutoff;
    return sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (size - 1)));
  });
  const gain = taps.reduce((a, b) => a + b, 0);
  let samples = new Array(size - 1).fill(0);
  let position = size - 1;
  let odd = Buffer.alloc(0);
  const filtered = (i) => taps.reduce((sum, tap, k) => sum + tap * samples[i - k], 0) / gain;

  return (chunk) => {
    const bytes = Buffer.concat([odd, chunk]);
    const count = bytes.length >> 1;
    odd = bytes.subarray(count * 2);
    for (let i = 0; i < count; i++) samples.push(bytes.readInt16LE(i * 2));
    const out = [];
    for (; position + 1 < samples.length; position += 1.5) {
      const i = Math.floor(position);
      const f = position - i;
      out.push(filtered(i) * (1 - f) + filtered(i + 1) * f);
    }
    const drop = Math.floor(position) - (size - 1);
    if (drop > 0) {
      samples = samples.slice(drop);
      position -= drop;
    }
    const pcm = Buffer.alloc(out.length * 2);
    out.forEach((v, i) => pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2));
    return pcm;
  };
}

async function ttsPcm(text, lang = "en") {
  const googleTTS = require("google-tts-api");
  const { getBuffer } = require("../net");
  const urls = googleTTS
    .getAllAudioUrls(text, { lang, slow: false, host: "https://translate.google.com", splitPunct: "\n" })
    .map((e) => e.url);
  const parts = [];
  for (const url of urls) parts.push(await toCallPcm(await getBuffer(url)));
  return Buffer.concat(parts);
}

module.exports = { SAMPLE_RATE, toCallPcm, pcmToWav, pcmToVoiceNote, pcmToCompactOgg, beep, pcmSeconds, ttsPcm, createDownsampler, pushTimed, mixTimeline };
