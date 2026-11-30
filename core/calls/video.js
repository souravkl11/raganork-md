// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const fs = require("fs");
const ffmpeg = require("fluent-ffmpeg");
const { uniqueTempPath } = require("../helpers");
const { SAMPLE_RATE, pcmToWav } = require("./audio");

// FPS must match videoFPS in the media engine
const FPS = 15;
const MAX_SECONDS = 120;

const run = (command, output) =>
  new Promise((resolve, reject) => command.on("end", resolve).on("error", reject).save(output));

function countFrames(h264) {
  const delimiter = Buffer.from([0, 0, 1, 9]);
  let count = 0;
  for (let i = h264.indexOf(delimiter); i !== -1; i = h264.indexOf(delimiter, i + 4)) count++;
  return count;
}

async function checkVideo(buffer) {
  const input = uniqueTempPath("call-video-check");
  try {
    await fs.promises.writeFile(input, buffer);
    await run(ffmpeg(input).noAudio().outputOptions(["-frames:v 1"]).format("null"), "-");
  } finally {
    fs.promises.unlink(input).catch(() => {});
  }
}

async function toCallVideo(buffer) {
  const input = uniqueTempPath("call-video-in");
  const output = uniqueTempPath("call-video.h264");
  try {
    await fs.promises.writeFile(input, buffer);
    const encode = ffmpeg(input)
      .noAudio()
      .videoCodec("libx264")
      .videoFilters([
        // first, so dropped frames are never scaled
        `fps=${FPS}`,
        "scale=640:640:force_original_aspect_ratio=decrease",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      ])
      .outputOptions([
        `-t ${MAX_SECONDS}`,
        "-profile:v baseline",
        "-pix_fmt yuv420p",
        "-preset veryfast",
        "-bf 0",
        `-g ${FPS}`,
        `-keyint_min ${FPS}`,
        "-sc_threshold 0",
        "-b:v 400k",
        "-maxrate 500k",
        "-bufsize 500k",
        "-x264-params repeat-headers=1:aud=1",
      ])
      .format("h264");
    await run(encode, output);
    const h264 = await fs.promises.readFile(output);
    const frames = countFrames(h264);
    if (!frames) throw new Error("no video frames");
    return { h264, seconds: frames / FPS };
  } finally {
    for (const file of [input, output]) fs.promises.unlink(file).catch(() => {});
  }
}

async function recordingToMp4(frames, audio) {
  const video = uniqueTempPath("call-rec.h264");
  const sound = uniqueTempPath("call-rec-audio.wav");
  const output = uniqueTempPath("call-rec.mp4");
  try {
    await fs.promises.writeFile(video, Buffer.concat(frames.map((f) => f.data)));
    const span = ((frames.at(-1).timestamp - frames[0].timestamp) >>> 0) / 90000;
    // raw h264 has no timestamps, so the frame rate carries the duration
    const fps = span > 0 ? Math.min(60, Math.max(1, (frames.length - 1) / span)) : FPS;

    const turns = [0, 0, 0, 0];
    for (const f of frames) turns[f.orientation & 3]++;
    const orientation = turns.indexOf(Math.max(...turns));
    const filters = [[], ["transpose=1"], ["hflip", "vflip"], ["transpose=2"]][orientation];
    filters.push("scale=640:640:force_original_aspect_ratio=decrease", "pad=ceil(iw/2)*2:ceil(ih/2)*2");
    const hasSound = audio?.pcm.length >= SAMPLE_RATE;
    const late = hasSound ? (frames[0].at - audio.at) / 1000 : 0;
    if (late > 0.1) filters.push(`tpad=start_duration=${late.toFixed(2)}:start_mode=clone`);

    const mux = ffmpeg(video)
      .inputFormat("h264")
      .inputOptions([`-framerate ${fps.toFixed(3)}`]);
    if (hasSound) {
      await fs.promises.writeFile(sound, pcmToWav(audio.pcm));
      mux.input(sound).audioCodec("aac").audioBitrate("64k");
      if (late < -0.1) mux.audioFilters(`adelay=${Math.round(-late * 1000)}`);
    }
    mux
      .videoCodec("libx264")
      .videoFilters(filters)
      .outputOptions(["-preset veryfast", "-pix_fmt yuv420p", "-movflags +faststart", "-map_metadata -1"])
      .format("mp4");
    await run(mux, output);
    return await fs.promises.readFile(output);
  } finally {
    for (const file of [video, sound, output]) fs.promises.unlink(file).catch(() => {});
  }
}

module.exports = { FPS, MAX_SECONDS, checkVideo, toCallVideo, recordingToMp4 };
