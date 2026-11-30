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

const fs = require("fs");
const path = require("path");

const { helpPrefix } = require("../core/plugins/registry");

const { setVar, delVar } = require("./manage");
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
    return await setVar("MENTION_REPLY", JSON.stringify(data));
  } catch (error) {
    console.error("Error setting mention reply:", error);
    return false;
  }
}

async function deleteMentionReply() {
  try {
    await deleteMedia("mention");
    return await delVar("MENTION_REPLY");
  } catch (error) {
    console.error("Error deleting mention reply:", error);
    return false;
  }
}

function isSudoUser(jid) {
  return isSudo(jid);
}

Module(
  {
    pattern: "mention ?(.*)",
    fromMe: true,
    desc: Lang.DESC,
    usage: Lang.USAGE,
  },
  async (message, match) => {
    const args = match[1]?.trim().split(" ");
    const subcommand = args?.[0]?.toLowerCase();
    const input = args?.slice(1).join(" ");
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
        responseText += Lang.TYPE.format(mentionData.type.toUpperCase());
        if (mentionData.caption) {
          responseText += Lang.CAPTION.format(mentionData.caption);
        }
        if (mentionData.url) {
          responseText += Lang.MEDIA_URL.format(mentionData.url);
        }
        responseText += Lang.SET_ON.format(new Date(mentionData.timestamp).toLocaleString());

        return await message.sendReply(responseText);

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
              if (data.length > MAX_MEDIA_BYTES) {
                return await message.sendReply(
                  Lang.TOO_LARGE.format(Math.round(MAX_MEDIA_BYTES / 1024 / 1024))
                );
              }
              await saveMedia("mention", data, replyMsg.mimetype || null);
              mentionData.type = mediaType;
              mentionData.media = "mention";
              mentionData.caption = replyMsg.text || "";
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
                  mentionData.type.toUpperCase(),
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
      if (
        !message.mention ||
        !Array.isArray(message.mention) ||
        message.mention.length === 0
      ) {
        return;
      }

      const { lidNumber, pnNumber } = botIds(message.client);
      const botNumbers = [lidNumber, pnNumber].filter(Boolean);

      let isMentioned = false;

      for (const mentionedJid of message.mention) {
        const mentionedNumericId = mentionedJid?.split("@")[0]?.split(":")[0];

        if (mentionedNumericId && botNumbers.includes(mentionedNumericId)) {
          isMentioned = true;
          break;
        }

        if (isSudoUser(mentionedJid)) {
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

      let source = mentionData.url ? { url: mentionData.url } : null;
      if (mentionData.media) {
        const stored = await loadMedia(mentionData.media);
        if (stored) source = stored.data;
      }

      switch (mentionData.type) {
        case "text":
          if (mentionData.content) {
            await message.sendReply(mentionData.content);
          }
          break;

        case "image":
          if (source) {
            await message.sendReply(source, "image", {
              caption: mentionData.caption || "",
            });
          }
          break;

        case "video":
          if (source) {
            await message.sendReply(source, "video", {
              caption: mentionData.caption || "",
            });
          }
          break;

        case "audio":
          if (source) {
            await message.sendReply(source, "audio", {
              ptt: true,
              mimetype: "audio/mpeg",
            });
          }
          break;

        case "sticker":
          if (source) {
            await message.sendReply(source, "sticker");
          }
          break;

        case "document":
          if (source) {
            await message.sendReply(source, "document", {
              caption: mentionData.caption || "",
            });
          }
          break;
      }
    } catch (error) {
      console.error("Error in auto mention reply:", error);
    }
  }
);
