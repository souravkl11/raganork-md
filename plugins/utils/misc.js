// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const fs = require("fs");
const config = require("../../config");
const { getTempPath, getTempSubdir } = require("../../core/helpers");
const googleTTS = require("google-tts-api");
const priv = require("../../core/private");
const apiCall = priv.apiCall;
const { getString } = require("./lang");
const Lang = getString("utils");

function parseUptime(seconds) {
  function pad(s) {
    return (s < 10 ? "0" : "") + s;
  }

  const hours = Math.floor(seconds / (60 * 60));
  const minutes = Math.floor((seconds % (60 * 60)) / 60);
  const secs = Math.floor(seconds % 60);

  return Lang.HMS.format(pad(hours), pad(minutes), pad(secs));
}

function isNumeric(n) {
  return !isNaN(parseFloat(n)) && isFinite(n);
}

const userOf = (jid) => jid?.split("@")[0].split(":")[0];

async function isAdmin(message, user = null) {
  const own = message.client.user;
  const wanted = (user ? [user] : [own?.lid, own?.id]).map(userOf).filter(Boolean);
  const metadata = await message.client.groupMetadata(message.jid);
  return metadata.participants.some(
    (p) => p.admin !== null && [p.id, p.lid, p.phoneNumber].some((jid) => wanted.includes(userOf(jid)))
  );
}

async function kickMember(client, jid, user) {
  try {
    const result = await client.groupParticipantsUpdate(jid, [user], "remove");
    return result?.[0]?.status === "200";
  } catch (error) {
    console.error("Kick error:", error);
    return false;
  }
}

function mentionjid(jid) {
  return "@" + jid.split("@")[0].split(":")[0] + " ";
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
}

function bytesToSize(bytes) {
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  if (bytes == 0) return "0 Byte";
  const i = parseInt(Math.floor(Math.log(bytes) / Math.log(1024)));
  return Math.round(bytes / Math.pow(1024, i), 2) + " " + sizes[i];
}

function isFake(participant, allowed) {
  return !allowed.some((prefix) => participant.startsWith(prefix));
}
async function processOnwa(message, match) {
  try {
    const readMore = String.fromCharCode(8206).repeat(4001);

    const createPossibleNumbersArray = (match) => {
      let ph = match.replace(/\+/g, "");
      const total = ph.length;
      const xn = ph.split("").filter((x) => x === "x").length;
      let lst = 0;

      if (xn === 1) lst = 10;
      if (xn === 2) lst = 100;
      if (xn === 3) lst = 1000;
      if (xn > 3) throw new Error(Lang.TOO_MANY_WILDCARDS);

      const possibleNumbers = [];
      for (let i = 0; i < lst; i++) {
        let rs = "";
        if ((ph.replace(/x/g, "") + i).length === total - 2)
          rs = ph.replace("x", "00" + i);
        if ((ph.replace(/x/g, "") + i).length === total - 1)
          rs = ph.replace("x", "0" + i);
        if ((ph.replace(/x/g, "") + i).length === total)
          rs = ph.replace("x", i);
        rs = rs.replace(/x/g, "");
        possibleNumbers.push(rs);
      }
      return possibleNumbers;
    };

    const getOnwaResult = async (message, match) => {
      const possibleNumbers = createPossibleNumbersArray(match);
      if (!possibleNumbers.length) return Lang.NO_POSSIBLE_NUMBERS;

      const result = { datewise: {}, notonwa: [] };
      const numbersOnWa = (
        await message.client.onWhatsApp(...possibleNumbers)
      ).map((x) => x.jid);
      const numbersNotOnWa = possibleNumbers
        .filter((x) => !numbersOnWa.some((jid) => jid.startsWith(x)))
        .map((e) => "+" + e);

      for (const jid of numbersOnWa) {
        try {
          const { status, setAt } = await message.client.fetchStatus(jid);
          if (status) {
            const date = setAt.toLocaleDateString("en-US", {
              weekday: "long",
              year: "numeric",
              month: "long",
              day: "numeric",
            });

            const year = date.split(",")[2]?.trim() || Lang.NO_DATE;
            if (!result.datewise[year]) result.datewise[year] = [];

            result.datewise[year].push({
              status,
              date,
              number: "+" + jid.split("@")[0],
            });
          }
        } catch (error) {
          console.error("Error fetching status:", error);
        }
      }

      result.notonwa = numbersNotOnWa;
      result.onwa = numbersOnWa.map((x) => "+" + x.split("@")[0]);
      return result;
    };

    const result = await getOnwaResult(message, match);
    const notonmsg = Lang.ONWA_NOT_REGISTERED.format(readMore, result.notonwa.join("\n"));

    let msg = "";
    for (const i in result.datewise) {
      msg +=
        `*⭕=== ${i} ===⭕*\n` +
        result.datewise[i]
          .map(
            (e) =>
              Lang.ONWA_ITEM.format(e.number, e.status, e.date),
          )
          .join("\n\n") +
        "\n\n";
    }

    const datewisemsg = Lang.ONWA_DATEWISE.format(readMore, msg);
    const totalnumbersonwa = Lang.ONWA_TOTAL.format(readMore, result.onwa.join("\n"));

    await message.sendReply(datewisemsg);
    await message.sendReply(notonmsg);
    await message.sendReply(totalnumbersonwa);
  } catch (e) {
    await message.sendReply(e.message);
  }
}

const findMusic = (file) => priv.identifyMusic(file);
const downloadGram = (url) => priv.instagram(url);
const igAudio = (url) => priv.instagramAudio(url);
async function pinterestDl(url) {
  const res = await priv.pinterestDl(url);
  const guess = String(res?.result).match(/^(.+\/videos\/\w+\/)720p\/(.+)\.mp4$/);
  if (!guess) return res;
  for (const candidate of [res.result, `${guess[1]}expMp4/${guess[2]}_720w.mp4`]) {
    try {
      const probe = await fetch(candidate, {
        headers: { Range: "bytes=0-0" },
        signal: AbortSignal.timeout(15000),
      });
      await probe.body?.cancel();
      if (probe.ok) return { ...res, result: candidate };
    } catch {}
  }
  return res;
}
const pinterestSearch = (query, limit) => priv.pinterestSearch(query, limit);
const fb = (url) => priv.facebook(url);
const igStalk = (username) => priv.igStalk(username);
const tiktok = (url) => priv.tiktok(url);
const spotifyTrack = (url) => priv.spotifyTrack(url);
const story = (user) => priv.instagramStory(user);

const { getBuffer } = require("../../core/net");

async function gtts(text, lang) {
  const results = googleTTS
    .getAllAudioUrls(text, {
      lang: lang.toLowerCase(),
      slow: false,
      host: "https://translate.google.com",
      splitPunct: "\n",
    })
    .map((e) => e.url);

  if (results.length === 1) return await getBuffer(results[0]);

  const jobDir = getTempSubdir(
    `tts/${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  );
  const parts = [];
  for (let i = 0; i < results.length; i++) {
    const part = `${jobDir}/${i}.mp3`;
    fs.writeFileSync(part, await getBuffer(results[i]));
    parts.push(part);
  }
  const out = `${jobDir}/result.mp3`;
  const inputs = parts.flatMap((p) => ["-i", p]);
  const labels = parts.map((_, i) => `[${i}:a]`).join("");

  try {
    await new Promise((resolve, reject) => {
      require("child_process").execFile(
        "ffmpeg",
        [
          "-y",
          ...inputs,
          "-filter_complex",
          `${labels}concat=n=${parts.length}:v=0:a=1`,
          out,
        ],
        { timeout: 120000 },
        (err) => (err ? reject(err) : resolve()),
      );
    });
    return fs.readFileSync(out);
  } finally {
    fs.rm(jobDir, { recursive: true, force: true }, () => {});
  }
}

module.exports = {
  parseUptime,
  isNumeric,
  isAdmin,
  kickMember,
  mentionjid,
  getJson,
  bytesToSize,
  isFake,
  processOnwa,
  findMusic,
  downloadGram,
  igAudio,
  pinterestDl,
  pinterestSearch,
  fb,
  igStalk,
  tiktok,
  story,
  gtts,
  getBuffer,
  apiCall,
  spotifyTrack,
};
