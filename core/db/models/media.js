// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { DataTypes } = require("sequelize");
const { sequelize } = require("../index");
const context = require("../../context");

const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const REF = "media:";

const StoredMedia = sequelize.define(
  "StoredMedia",
  {
    accountId: { type: DataTypes.STRING, primaryKey: true, allowNull: false },
    name: { type: DataTypes.STRING, primaryKey: true, allowNull: false },
    mimetype: { type: DataTypes.STRING, allowNull: true },
    data: { type: DataTypes.BLOB("long"), allowNull: false },
  },
  { tableName: "stored_media", timestamps: true },
);

let synced = null;
const ready = () => (synced ??= StoredMedia.sync().catch((err) => ((synced = null), Promise.reject(err))));

const owner = () => context.accountId() || "global";

const cache = new Map();
const MAX_CACHED_BYTES = 16 * 1024 * 1024;
let cachedBytes = 0;

function uncache(key) {
  cachedBytes -= cache.get(key)?.data.length || 0;
  cache.delete(key);
}

function remember(key, media) {
  uncache(key);
  if (!media) return;
  while (cache.size && cachedBytes + media.data.length > MAX_CACHED_BYTES) uncache(cache.keys().next().value);
  cache.set(key, media);
  cachedBytes += media.data.length;
}

class MediaTooLarge extends Error {}

async function saveMedia(name, data, mimetype = null) {
  if (data.length > MAX_MEDIA_BYTES) throw new MediaTooLarge(`media is over ${MAX_MEDIA_BYTES} bytes`);
  await ready();
  const accountId = owner();
  await StoredMedia.upsert({ accountId, name, mimetype, data });
  uncache(`${accountId}:${name}`);
  return `${REF}${name}?${Date.now()}`;
}

async function loadMedia(name) {
  const key = `${owner()}:${name}`;
  if (cache.has(key)) return cache.get(key);
  await ready();
  const row = await StoredMedia.findOne({ where: { accountId: owner(), name }, raw: true });
  const media = row ? { data: Buffer.from(row.data), mimetype: row.mimetype } : null;
  remember(key, media);
  return media;
}

async function deleteMedia(name) {
  await ready();
  const accountId = owner();
  uncache(`${accountId}:${name}`);
  await StoredMedia.destroy({ where: { accountId, name } });
}

const mediaRef = (value) =>
  typeof value === "string" && value.startsWith(REF) ? value.slice(REF.length).split("?")[0] : null;

module.exports = { StoredMedia, MAX_MEDIA_BYTES, MediaTooLarge, saveMedia, loadMedia, deleteMedia, mediaRef };
