// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Module } = require("../main");
const config = require("../config");
const { isSudo } = require("../core/sudo");
const { botIds } = require("../core/identity");
const { saveMedia, loadMedia, deleteMedia, MAX_MEDIA_BYTES } = require("../core/db/models/media");
const { cooldown, accountKey } = require("./utils");
const { findStickerAudio } = require("../core/session/features/new-media");
const { loadBaileys } = require("../core/helpers");

const fs = require("fs");
const path = require("path");

const { helpPrefix } = require("../core/plugins/registry");

const { setVar } = require("./manage");
const { getString } = require("./utils/lang");
const Lang = getString("mention");

let lastMentionRaw;
let lastMentionParsed = null;
function getMentionReply() {
  const raw = config.MENTION_REPLY;
  if (raw === lastMentionRaw) return lastMentionParsed;
  lastMentionRaw = raw;
  try {
    lastMentionParsed = raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error("Error parsing mention reply:", error);
    lastMentionParsed = null;
  }
  return lastMentionParsed;
}

async function setMentionReply(data) {
  try {
    if (!data.media) await deleteMedia("mention");
    if (!data.audio) await deleteMedia("mention-audio");
    return await setVar("MENTION_REPLY", JSON.stringify(data));
  } catch (error) {
    console.error("Error setting mention reply:", error);
    return false;
  }
}

async function deleteMentionReply() {
  try {
    await deleteMedia("mention");
    await deleteMedia("mention-audio");
    return await setVar("MENTION_REPLY", "");
  } catch (error) {
    console.error("Error deleting mention reply:", error);
    return false;
  }
}

const typeLabel = (data) => (data.audio ? Lang.STICKER_AUDIO : data.type.toUpperCase());

function mentionedJids(content) {
  const inner = content?.documentWithCaptionMessage?.message || content;
  return Object.values(inner || {}).flatMap((part) => part?.contextInfo?.mentionedJid || []);
}

async function stickerAudioBytes(reply) {
  const found = await findStickerAudio(reply);
  if (!found) return null;
  const { downloadMediaMessage } = await loadBaileys();
  const { key, audioMessage } = found;
  try {
    return await downloadMediaMessage({ key, message: { audioMessage } }, "buffer", {});
  } catch (error) {
    console.error("Error downloading sticker audio:", error);
    return null;
  }
}

async function sendSavedReply(message, data) {
  let source = data.url ? { url: data.url } : null;
  let mimetype;
  if (data.media) {
    const stored = await loadMedia(data.media);
    if (stored) {
      source = stored.data;
      mimetype = stored.mimetype || undefined;
    }
  }
  const content = data.type === "text" ? data.content : source;
  if (!content) return;

  const options = {};
  switch (data.type) {
    case "image":
      options.caption = data.caption || "";
      break;
    case "video":
      options.caption = data.caption || "";
      if (data.gif) options.gifPlayback = true;
      break;
    case "audio":
      options.ptt = true;
      break;
    case "sticker": {
      const audio = data.audio && (await loadMedia(data.audio));
      if (audio) Object.assign(options, { audio: audio.data, emojis: data.emojis });
      break;
    }
    case "document":
      Object.assign(options, { caption: data.caption || "", fileName: data.fileName, mimetype });
      break;
  }
  await message.sendReply(content, data.type, options);
}

Module(
  {
    pattern: "mention ?(.*)",
    fromMe: true,
    desc: Lang.DESC,
    usage: Lang.USAGE,
  },
  async (message, match) => {
    const [, word, input] = (match[1] || "").trim().match(/^(\S*)\s*([\s\S]*)$/);
    const subcommand = word.toLowerCase();
    const p = helpPrefix();

    if (!subcommand) {
      return await message.sendReply(
        Lang.NEED_SUB.replaceAll("{p}", p)
      );
    }

    switch (subcommand) {
      case "del":
      case "delete":
        const success = await deleteMentionReply();
        if (success) {
          return await message.sendReply(Lang.DELETED);
        } else {
          return await message.sendReply(Lang.DELETE_FAILED);
        }

      case "get":
      case "show":
        const mentionData = getMentionReply();
        if (!mentionData) {
          return await message.sendReply(
            Lang.NOT_SET.replaceAll("{p}", p)
          );
        }

        let responseText = Lang.CURRENT;
        responseText += Lang.TYPE.format(typeLabel(mentionData));
        if (mentionData.caption) {
          responseText += Lang.CAPTION.format(mentionData.caption);
        }
        if (mentionData.url) {
          responseText += Lang.MEDIA_URL.format(mentionData.url);
        }
        responseText += Lang.SET_ON.format(new Date(mentionData.timestamp).toLocaleString());

        await message.sendReply(responseText);
        return await sendSavedReply(message, mentionData);

      case "set":
        if (message.reply_message) {
          try {
            const replyMsg = message.reply_message;
            let mentionData = {
              type: "text",
              content: "",
              caption: "",
              url: "",
              timestamp: new Date().toISOString(),
            };

            if (
              replyMsg.image ||
              replyMsg.video ||
              replyMsg.audio ||
              replyMsg.document ||
              replyMsg.sticker
            ) {
              let mediaType = "document";
              if (replyMsg.image) mediaType = "image";
              else if (replyMsg.video) mediaType = "video";
              else if (replyMsg.audio) mediaType = "audio";
              else if (replyMsg.sticker) mediaType = "sticker";

              const downloadedFilePath = await replyMsg.download();
              let data;
              try {
                data = fs.readFileSync(downloadedFilePath);
              } finally {
                fs.rmSync(downloadedFilePath, { force: true });
              }
              const audio = mediaType === "sticker" && (await stickerAudioBytes(replyMsg));
              if (data.length > MAX_MEDIA_BYTES || audio?.length > MAX_MEDIA_BYTES) {
                return await message.sendReply(
                  Lang.TOO_LARGE.format(Math.round(MAX_MEDIA_BYTES / 1024 / 1024))
                );
              }
              await saveMedia("mention", data, replyMsg.mimetype || null);
              if (audio) {
                await saveMedia("mention-audio", audio, "audio/ogg");
                mentionData.audio = "mention-audio";
                mentionData.emojis = replyMsg.data.message?.stickerMessage?.emojis;
              }
              if (mediaType === "document") mentionData.fileName = replyMsg.fileName;
              if (replyMsg.data.message?.videoMessage?.gifPlayback) mentionData.gif = true;
              mentionData.type = mediaType;
              mentionData.media = "mention";
              mentionData.caption = replyMsg.caption || "";
            } else if (replyMsg.text) {
              mentionData.type = "text";
              mentionData.content = replyMsg.text;
            } else {
              return await message.sendReply(
                Lang.UNSUPPORTED
              );
            }

            const success = await setMentionReply(mentionData);
            if (success) {
              return await message.sendReply(
                Lang.SET_MEDIA.format(
                  typeLabel(mentionData),
                  mentionData.content || mentionData.caption || Lang.MEDIA_FILE
                )
              );
            } else {
              return await message.sendReply(Lang.SET_FAILED);
            }
          } catch (error) {
            console.error("Error setting mention reply:", error);
            return await message.sendReply(
              Lang.SET_ERROR
            );
          }
        }

        if (input && input.trim()) {
          const mentionData = {
            type: "text",
            content: input.trim(),
            caption: "",
            url: "",
            timestamp: new Date().toISOString(),
          };

          const success = await setMentionReply(mentionData);
          if (success) {
            return await message.sendReply(
              Lang.SET_TEXT.format(mentionData.content)
            );
          } else {
            return await message.sendReply(Lang.SET_FAILED);
          }
        }

        return await message.sendReply(
          Lang.NEED_INPUT.replaceAll("{p}", p)
        );

      case "help":
        const helpText = Lang.HELP.replaceAll("{p}", p);

        return await message.sendReply(helpText);

      default:
        return await message.sendReply(
          Lang.UNKNOWN.format(subcommand).replaceAll("{p}", p)
        );
    }
  }
);

Module(
  {
    on: "text",
    fromMe: false,
  },
  async (message) => {
    try {
      if (message.fromMe || message.fromBot) return;
      const mentions = mentionedJids(message.data.message);
      if (!mentions.length) return;

      const { lidNumber, pnNumber } = botIds(message.client);
      const botNumbers = [lidNumber, pnNumber].filter(Boolean);

      let isMentioned = false;

      for (const mentionedJid of mentions) {
        const mentionedNumericId = mentionedJid?.split("@")[0]?.split(":")[0];

        if (mentionedNumericId && botNumbers.includes(mentionedNumericId)) {
          isMentioned = true;
          break;
        }

        if (isSudo(mentionedJid)) {
          isMentioned = true;
          break;
        }
      }

      if (!isMentioned) {
        return;
      }

      const mentionData = getMentionReply();
      if (!mentionData) {
        return;
      }

      if (!cooldown(accountKey("mention", message.jid), 30 * 1000)) return;

      await sendSavedReply(message, mentionData);
    } catch (error) {
      console.error("Error in auto mention reply:", error);
    }
  }
);
