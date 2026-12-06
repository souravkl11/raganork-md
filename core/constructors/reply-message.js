// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

let downloadMediaMessage;

const { loadBaileys } = require("../helpers");

const baileysPromise = loadBaileys()
  .then((baileys) => {
    ({ downloadMediaMessage } = baileys);
  })
  .catch((err) => {
    console.error("Failed to load baileys:", err.message);
  });
const fs = require("fs");
const Base = require("./base");
const { uniqueTempPath } = require("../helpers");
const { isSpoiler, isZap, isStickerAudio } = require("../session/features/new-media");

const DOC_KINDS = [
  ["image", /^image\/(jpeg|png|webp|bmp)$/, /\.(jpe?g|png|webp|bmp)$/i],
  ["video", /^video\//, /\.(mp4|mov|mkv|webm|avi|3gp|m4v)$/i],
  ["audio", /^audio\//, /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|amr)$/i],
];

function documentKind(mimetype, fileName) {
  const hit = DOC_KINDS.find(([, mime, ext]) => mime.test(mimetype || "") || ext.test(fileName || ""));
  return hit?.[0] || null;
}

class ReplyMessage extends Base {
  constructor(client, data) {
    super(client);
    if (data) this._patch(data);
  }

  _patch(data) {
    this.id = data.stanzaId;
    this.jid = data.participant;
    this.remoteJid = data.remoteJid;

    this.message = "";
    this.caption = "";
    this.url = null;
    this.mimetype = null;
    this.height = null;
    this.width = null;
    this.mediaKey = null;
    this.animated = null;
    this.duration = null;
    this.ptt = null;
    this.fromMe = null;
    this.sticker = false;
    this.audio = false;
    this.image = false;
    this.video = false;
    this.text = null;
    this.album = false;
    this.spoiler = false;
    this.zap = false;
    this.stickerAudio = false;

    if (data.quotedMessage) {
      if (data.quotedMessage.documentWithCaptionMessage)
        data.quotedMessage.documentMessage =
          data.quotedMessage.documentWithCaptionMessage.message.documentMessage;
      const quotedMsg = data.quotedMessage;
      this.spoiler = isSpoiler(quotedMsg);
      this.zap = isZap(quotedMsg);
      this.stickerAudio = isStickerAudio(quotedMsg);
      this.fromMe =
        (data.participant?.includes("lid") &&
          data.participant?.startsWith(this.client.user.lid.split(":")[0])) ||
        (data.participant?.includes("s.whatsapp.net") &&
          data.participant?.startsWith(this.client.user.id.split(":")[0]));
      if (quotedMsg.imageMessage) {
        this.message = quotedMsg.imageMessage.caption || "";
        this.caption = quotedMsg.imageMessage.caption || "";
        this.url = quotedMsg.imageMessage.url;
        this.mimetype = quotedMsg.imageMessage.mimetype;
        this.height = quotedMsg.imageMessage.height;
        this.width = quotedMsg.imageMessage.width;
        this.mediaKey = quotedMsg.imageMessage.mediaKey;
        this.image = true;
      } else if (quotedMsg.stickerMessage) {
        this.animated = quotedMsg.stickerMessage.isAnimated;
        this.sticker = true;
      } else if (quotedMsg.audioMessage) {
        this.duration = quotedMsg.audioMessage.duration;
        this.ptt = quotedMsg.audioMessage.ptt;
        this.mimetype = quotedMsg.audioMessage.mimetype;
        this.mediaKey = quotedMsg.audioMessage.mediaKey;
        this.url = quotedMsg.audioMessage.url;
        this.audio = true;
      } else if (quotedMsg.documentMessage) {
        this.message = quotedMsg.documentMessage.caption || "";
        this.caption = quotedMsg.documentMessage.caption || "";
        this.url = quotedMsg.documentMessage.url;
        this.mimetype = quotedMsg.documentMessage.mimetype || "";
        this.fileName = quotedMsg.documentMessage.fileName || "";
        this.height = quotedMsg.documentMessage.height;
        this.width = quotedMsg.documentMessage.width;
        this.mediaKey = quotedMsg.documentMessage.mediaKey;
        this.document = true;
        const kind = documentKind(this.mimetype, this.fileName);
        if (kind) this[kind] = true;
      } else if (quotedMsg.videoMessage || quotedMsg.ptvMessage) {
        const vid = quotedMsg.videoMessage || quotedMsg.ptvMessage;
        this.message = vid.caption || "";
        this.caption = vid.caption || "";
        this.url = vid.url;
        this.mimetype = vid.mimetype;
        this.height = vid.height;
        this.width = vid.width;
        this.mediaKey = vid.mediaKey;
        this.video = true;
      } else if (quotedMsg.albumMessage) {
        this.album = true;
      } else if (quotedMsg.conversation) {
        this.message = quotedMsg.conversation;
        this.text = quotedMsg.conversation || "";
      } else if (quotedMsg.extendedTextMessage) {
        this.message = quotedMsg.extendedTextMessage.text;
        this.text = quotedMsg.extendedTextMessage.text || "";
      }
    }
    this.data = {
      key: {
        remoteJid: data.remoteJid,
        fromMe: this.fromMe,
        id: data.stanzaId,
        participant: this.jid,
      },
      message: data.quotedMessage,
    };
    return super._patch(data);
  }

  async download(returnType = "file") {
    if (this.album) {
      const albumData = await this.client.getAlbumMessages(this.id);
      const result = {
        images: [],
        videos: [],
        complete: albumData.complete,
      };

      for (const imgMsg of albumData.images) {
        const msgData = {
          key: imgMsg.key,
          message: imgMsg.message,
        };
        try {
          if (returnType === "stream") {
            const stream = await downloadMediaMessage(msgData, "stream");
            result.images.push(stream);
          } else {
            const ext =
              imgMsg.message.imageMessage?.mimetype?.split("/")[1] || "jpg";
            const filename = uniqueTempPath(`album_img_${imgMsg.key.id}.${ext}`);
            const stream = await downloadMediaMessage(msgData, "stream");
            const writeStream = fs.createWriteStream(filename);
            stream.pipe(writeStream);
            await new Promise((resolve, reject) => {
              writeStream.on("finish", resolve);
              writeStream.on("error", reject);
            });
            result.images.push(filename);
          }
        } catch (err) {
          console.error("Failed to download album image:", err);
        }
      }

      for (const vidMsg of albumData.videos) {
        const msgData = {
          key: vidMsg.key,
          message: vidMsg.message,
        };
        try {
          if (returnType === "stream") {
            const stream = await downloadMediaMessage(msgData, "stream");
            result.videos.push(stream);
          } else {
            const ext =
              vidMsg.message.videoMessage?.mimetype?.split("/")[1] || "mp4";
            const filename = uniqueTempPath(`album_vid_${vidMsg.key.id}.${ext}`);
            const stream = await downloadMediaMessage(msgData, "stream");
            const writeStream = fs.createWriteStream(filename);
            stream.pipe(writeStream);
            await new Promise((resolve, reject) => {
              writeStream.on("finish", resolve);
              writeStream.on("error", reject);
            });
            result.videos.push(filename);
          }
        } catch (err) {
          console.error("Failed to download album video:", err);
        }
      }

      return result;
    }

    if (this.data.message.ptvMessage) {
      this.data.message = JSON.parse(
        JSON.stringify(this.data.message).replace("ptvMessage", "videoMessage")
      );
    }

    let ext = "bin";
    const mediaMessageType = Object.keys(this.data.message)[0];
    if (this.data.message[mediaMessageType]?.mimetype) {
      ext = this.data.message[mediaMessageType].mimetype.split("/")[1];
    } else if (this.mimetype) {
      ext = this.mimetype.split("/")[1];
    }

    const docExt = this.document && /\.([a-z0-9]{1,5})$/i.exec(this.fileName || "")?.[1];
    if (docExt) ext = docExt.toLowerCase();
    const filename = uniqueTempPath(`temp.${ext}`);

    if (returnType === "buffer") {
      const buffer = await downloadMediaMessage(this.data, "buffer");
      return buffer;
    } else {
      const stream = await downloadMediaMessage(this.data, "stream");
      const writeStream = fs.createWriteStream(filename);
      stream.pipe(writeStream);
      await new Promise((resolve, reject) => {
        writeStream.on("finish", resolve);
        writeStream.on("error", reject);
      });
      return filename;
    }
  }
}

module.exports = ReplyMessage;
