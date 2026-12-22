// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../config");
const context = require("./context");
const { isGroup: isGroupJid } = require("./identity");
const { DataTypes, Op } = require("sequelize");
const { scoped, accountColumn } = require("./db/scoped");
const logger = config.logger;

const Chat = config.sequelize.define(
  "Chat",
  {
    jid: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      primaryKey: true,
    },
    type: {
      type: DataTypes.ENUM("private", "group"),
      allowNull: false,
    },
    name: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  },
  {
    timestamps: true,
    indexes: [
      { fields: ["jid"] },
      { fields: ["type"] },
      { fields: ["isActive"] },
    ],
  },
);

const User = config.sequelize.define(
  "User",
  {
    jid: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    lastSeen: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    timestamps: true,
    indexes: [{ fields: ["jid"] }, { fields: ["lastSeen"] }],
  },
);

const AntiDeleteCache = config.sequelize.define(
  "AntiDeleteCache",
  {
    accountId: accountColumn,
    messageId: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
      primaryKey: true,
    },
    chatJid: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    senderJid: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    fullContent: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    msgId: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    timestamp: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    timestamps: false,
    indexes: [
      { fields: ["messageId"] },
      { fields: ["timestamp"] },
      { fields: ["chatJid"] },
      { fields: ["msgId"] },
      { name: "anti_delete_caches_account_id", fields: ["accountId"] },
    ],
  },
);

const UserStats = config.sequelize.define(
  "UserStats",
  {
    accountId: accountColumn,
    userJid: {
      type: DataTypes.STRING,
      allowNull: false,
      references: {
        model: User,
        key: "jid",
      },
    },
    chatJid: {
      type: DataTypes.STRING,
      allowNull: false,
      references: {
        model: Chat,
        key: "jid",
      },
    },
    totalMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    textMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    imageMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    videoMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    audioMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    stickerMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    otherMessages: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    lastMessageAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    timestamps: true,
    indexes: [
      // the name is the one the two-column index always had
      { name: "user_stats_user_jid_chat_jid", fields: ["accountId", "userJid", "chatJid"], unique: true },
      { fields: ["chatJid"] },
      { fields: ["totalMessages"] },
      { fields: ["lastMessageAt"] },
    ],
  },
);

scoped(UserStats);
scoped(AntiDeleteCache);

const SpamTracker = null;

Chat.hasMany(AntiDeleteCache, { foreignKey: "chatJid" });
User.hasMany(AntiDeleteCache, { foreignKey: "senderJid" });
AntiDeleteCache.belongsTo(Chat, { foreignKey: "chatJid" });
AntiDeleteCache.belongsTo(User, { foreignKey: "senderJid" });

User.hasMany(UserStats, { foreignKey: "userJid" });
Chat.hasMany(UserStats, { foreignKey: "chatJid" });
UserStats.belongsTo(User, { foreignKey: "userJid" });
UserStats.belongsTo(Chat, { foreignKey: "chatJid" });

const messageTypeMap = {
  videoMessage: "video",
  imageMessage: "image",
  conversation: "text",
  buttonsResponseMessage: "text",
  locationMessage: "location",
  templateButtonReplyMessage: "text",
  listResponseMessage: "text",
  extendedTextMessage: "text",
  stickerMessage: "sticker",
  contactMessage: "contact",
  audioMessage: "audio",
  documentMessage: "document",
  documentWithCaptionMessage: "document",
  albumMessage: "album",
};

const messageQueue = [];
const FLUSH_INTERVAL = 5000;
let flushTimer = null;

const spamTracker = new Map();

const STAT_FIELDS = [
  "textMessages",
  "imageMessages",
  "videoMessages",
  "audioMessages",
  "stickerMessages",
];
let activeFlush = null;
let statsUpsertSupported = true;

// fullContent is JSON, so Buffers come back as { type, data } which protobuf encodes as
// 0 bytes (undownloadable media). revive them before forwarding
function reviveBuffers(value) {
  if (Array.isArray(value)) return value.map(reviveBuffers);
  if (!value || typeof value !== "object" || Buffer.isBuffer(value)) return value;
  if (value.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data);
  const out = {};
  for (const k of Object.keys(value)) out[k] = reviveBuffers(value[k]);
  return out;
}

function stripForStorage(key, value) {
  if (key === "jpegThumbnail" || key === "_mappedType" || key === "_accountId") return undefined;
  return value;
}

const sentAt = (msgData) => new Date(msgData.messageTimestamp * 1000);

function rowIdOf(msgData) {
  const account = msgData._accountId ? msgData._accountId + ":" : "";
  return account + msgData.key.id + "_" + sentAt(msgData).getTime();
}

// offline catch-up replays messages the stats already count
async function onlyNew(batch) {
  const byId = new Map();
  for (const msgData of batch) {
    const rowId = rowIdOf(msgData);
    if (!byId.has(rowId)) byId.set(rowId, msgData);
  }
  const saved = await AntiDeleteCache.findAll({
    where: { messageId: { [Op.in]: [...byId.keys()] } },
    attributes: ["messageId"],
    raw: true,
  });
  for (const { messageId } of saved) byId.delete(messageId);
  return [...byId.values()];
}

function aggregateBatch(batch) {
  const chats = new Map();
  const users = new Map();
  const cacheRows = new Map();
  const stats = new Map();

  for (const msgData of batch) {
    const { id, participant, remoteJid } = msgData.key;
    const isGroup = isGroupJid(remoteJid);
    const sender = isGroup ? participant || remoteJid : remoteJid;
    const ts = sentAt(msgData);

    if (!chats.has(remoteJid)) {
      chats.set(remoteJid, {
        jid: remoteJid,
        type: isGroup ? "group" : "private",
        name: null,
      });
    }
    // the message's own time (never in the future), so offline catch-up doesn't look like activity now
    const at = ts.getTime() > Date.now() ? new Date() : ts;
    if (!users.has(sender)) users.set(sender, { jid: sender, name: null, lastSeen: null });
    // our own message in a DM is filed under the other person, but the name on it is ours
    if (isGroup || !msgData.key.fromMe) {
      const user = users.get(sender);
      if (msgData.pushName) user.name = msgData.pushName;
      if (!user.lastSeen || at > user.lastSeen) user.lastSeen = at;
    }

    const accountId = msgData._accountId || null;
    const messageId = rowIdOf(msgData);
    if (!cacheRows.has(messageId)) {
      cacheRows.set(messageId, {
        messageId,
        accountId,
        msgId: id,
        chatJid: remoteJid,
        senderJid: sender,
        fullContent: JSON.parse(JSON.stringify(msgData, stripForStorage)),
        timestamp: ts,
      });
    }

    const statKey = (accountId || "") + "\u0000" + sender + "\u0000" + remoteJid;
    let stat = stats.get(statKey);
    if (!stat) {
      stat = { accountId, userJid: sender, chatJid: remoteJid, totalMessages: 0, otherMessages: 0, lastMessageAt: null };
      for (const f of STAT_FIELDS) stat[f] = 0;
      stats.set(statKey, stat);
    }
    stat.totalMessages++;
    const typeField = msgData._mappedType + "Messages";
    if (STAT_FIELDS.includes(typeField)) stat[typeField]++;
    else stat.otherMessages++;
    if (!stat.lastMessageAt || at > stat.lastMessageAt) stat.lastMessageAt = at;
  }

  return {
    chats: [...chats.values()],
    users: [...users.values()],
    cacheRows: [...cacheRows.values()],
    stats: [...stats.values()],
  };
}

async function upsertUsers(users, transaction) {
  const qg = config.sequelize.getQueryInterface().queryGenerator;
  const q = (name) => qg.quoteIdentifier(name);
  const table = qg.quoteTable(User.getTableName());
  const cols = ["jid", "name", "lastSeen", "createdAt", "updatedAt"];
  const now = new Date();
  const replacements = users.flatMap((u) => [u.jid, u.name, u.lastSeen, now, now]);
  const saved = `${table}.${q("lastSeen")}`;
  const seen = `excluded.${q("lastSeen")}`;
  const latest = config.sequelize.getDialect() === "postgres" ? "GREATEST" : "max";
  await config.sequelize.query(
    `INSERT INTO ${table} (${cols.map(q).join(",")}) VALUES ${users.map(() => "(?,?,?,?,?)").join(",")} ` +
      `ON CONFLICT (${q("jid")}) DO UPDATE SET ` +
      `${q("name")} = COALESCE(excluded.${q("name")}, ${table}.${q("name")}), ` +
      `${q("lastSeen")} = ${latest}(COALESCE(${saved}, ${seen}), COALESCE(${seen}, ${saved})), ` +
      `${q("updatedAt")} = excluded.${q("updatedAt")}`,
    { replacements, transaction },
  );
}

// needs accountId on every row: NULL never conflicts, so it would re-insert each flush
async function upsertStats(stats, transaction) {
  const qg = config.sequelize.getQueryInterface().queryGenerator;
  const q = (name) => qg.quoteIdentifier(name);
  const table = qg.quoteTable(UserStats.getTableName());
  const counters = ["totalMessages", ...STAT_FIELDS, "otherMessages"];
  const cols = ["accountId", "userJid", "chatJid", ...counters, "lastMessageAt", "createdAt", "updatedAt"];
  const replacements = [];
  const now = new Date();
  const values = stats.map((s) => {
    replacements.push(s.accountId, s.userJid, s.chatJid, ...counters.map((c) => s[c]), s.lastMessageAt, now, now);
    return `(${cols.map(() => "?").join(",")})`;
  });
  const updates = [
    ...counters.map((c) => `${q(c)} = ${table}.${q(c)} + excluded.${q(c)}`),
    // catch-up can be older than what a live message already recorded
    `${q("lastMessageAt")} = ${
      config.sequelize.getDialect() === "postgres" ? "GREATEST" : "max"
    }(COALESCE(${table}.${q("lastMessageAt")}, excluded.${q("lastMessageAt")}), excluded.${q("lastMessageAt")})`,
    `${q("updatedAt")} = excluded.${q("updatedAt")}`,
  ];
  await config.sequelize.query(
    `INSERT INTO ${table} (${cols.map(q).join(",")}) VALUES ${values.join(",")} ` +
      `ON CONFLICT (${q("accountId")}, ${q("userJid")}, ${q("chatJid")}) DO UPDATE SET ${updates.join(", ")}`,
    { replacements, transaction },
  );
}

// fallback without the unique index, and for legacy rows with no account
async function upsertStatsSlow(stats, transaction) {
  for (const s of stats) {
    const [row] = await UserStats.findOrCreate({
      where: { accountId: s.accountId, userJid: s.userJid, chatJid: s.chatJid },
      defaults: { accountId: s.accountId, userJid: s.userJid, chatJid: s.chatJid },
      transaction,
    });
    const by = { totalMessages: s.totalMessages, otherMessages: s.otherMessages };
    for (const f of STAT_FIELDS) by[f] = s[f];
    await row.increment(by, { transaction });
    if (!row.lastMessageAt || s.lastMessageAt > row.lastMessageAt) {
      await row.update({ lastMessageAt: s.lastMessageAt }, { transaction });
    }
  }
}

async function persistBatch(batch) {
  const fresh = await onlyNew(batch);
  if (!fresh.length) return;
  const { chats, users, cacheRows, stats } = aggregateBatch(fresh);
  await config.sequelize.transaction(async (transaction) => {
    await Chat.bulkCreate(chats, { ignoreDuplicates: true, transaction });
    await upsertUsers(users, transaction);
    await AntiDeleteCache.bulkCreate(cacheRows, { ignoreDuplicates: true, transaction });
    const withAccount = stats.filter((s) => s.accountId);
    const withoutAccount = stats.filter((s) => !s.accountId);
    if (withAccount.length) {
      if (statsUpsertSupported) {
        try {
          await upsertStats(withAccount, transaction);
        } catch (err) {
          if (!/ON CONFLICT|conflict|unique|constraint/i.test(err.message || "")) throw err;
          statsUpsertSupported = false;
          logger.warn({ err: err.message }, "UserStats upsert unsupported, using slow path");
          throw err;
        }
      } else {
        await upsertStatsSlow(withAccount, transaction);
      }
    }
    if (withoutAccount.length) await upsertStatsSlow(withoutAccount, transaction);
  });
}

// parallel flushes would fight over the sqlite lock
function flushMessageQueue() {
  if (!activeFlush && messageQueue.length > 0) activeFlush = context.runUnscoped(flushQueued);
  return activeFlush || Promise.resolve();
}

const isLocked = (error) => /BUSY|locked/.test(error.message || "");
const isDbUnavailable = (error) =>
  isLocked(error) ||
  /^Sequelize(Connection|HostNot|AccessDenied|InvalidConnection|Timeout)/.test(error.name || "") ||
  /ECONN|EPIPE|ETIMEDOUT|Connection terminated/i.test(error.message || "");

async function persistWithRetry(batch) {
  for (let attempt = 1; ; attempt++) {
    const upsertWasSupported = statsUpsertSupported;
    try {
      return await persistBatch(batch);
    } catch (error) {
      const fellBack = upsertWasSupported && !statsUpsertSupported;
      if (attempt >= 3 || !(isLocked(error) || fellBack)) throw error;
      await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
    }
  }
}

async function flushQueued() {
  try {
    while (messageQueue.length > 0) {
      const batch = messageQueue.splice(0, 200);
      try {
        await persistWithRetry(batch);
      } catch (error) {
        if (!(await salvage(batch, error))) break;
      }
    }
  } finally {
    activeFlush = null;
  }
}

// returns false when the db is down and the rest was requeued
async function salvage(batch, batchError) {
  const requeue = (messages, err) => {
    messageQueue.unshift(...messages);
    logger.warn({ err, pending: messageQueue.length }, "Database unavailable, keeping messages queued");
    return false;
  };
  if (isDbUnavailable(batchError)) return requeue(batch, batchError);
  let lost = 0;
  let lastError = batchError;
  for (let i = 0; i < batch.length; i++) {
    try {
      await persistWithRetry([batch[i]]);
    } catch (error) {
      if (isDbUnavailable(error)) return requeue(batch.slice(i), error);
      lost++;
      lastError = error;
    }
  }
  if (lost) logger.error({ err: lastError, lost, of: batch.length }, "Dropped messages the database refused");
  return true;
}

if (!flushTimer) {
  flushTimer = setInterval(flushMessageQueue, FLUSH_INTERVAL);
  flushTimer.unref?.();
}

async function storeMessage(msgData) {
  if (!msgData || !msgData.key || !msgData.message) return;
  const { id, remoteJid, messageTimestamp } = msgData.key;
  if (
    !msgData.key.id ||
    !msgData.key.remoteJid ||
    msgData.messageTimestamp === undefined
  )
    return;
  if (msgData.key.remoteJid === "status@broadcast") return;

  const knownMessageTypes = Object.keys(messageTypeMap);
  let content = msgData.message;
  for (let i = 0; i < 3; i++) {
    const inner =
      content.ephemeralMessage?.message ||
      content.viewOnceMessage?.message ||
      content.viewOnceMessageV2?.message ||
      content.viewOnceMessageV2Extension?.message;
    if (!inner) break;
    content = inner;
  }
  const messageType = Object.keys(content).find((key) =>
    knownMessageTypes.includes(key),
  );
  const mappedType = messageType ? messageTypeMap[messageType] : "unknown";
  if (mappedType === "unknown") return;

  msgData._mappedType = mappedType;
  msgData._accountId = context.accountId();

  if (messageQueue.length > 5000) {
    messageQueue.splice(0, messageQueue.length - 5000);
  }

  messageQueue.push(msgData);
}

const spamKey = (userJid, chatJid) => `${context.accountId() || "_"}:${userJid}_${chatJid}`;

async function trackSpamMessage(userJid, chatJid, messageId, timestampMs = Date.now()) {
  if (!userJid || !chatJid || !messageId) return;
  const ts = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const key = spamKey(userJid, chatJid);
  if (!spamTracker.has(key)) spamTracker.set(key, []);
  const entries = spamTracker.get(key);
  if (entries.some((e) => e.id === messageId)) return;
  entries.push({ ts, id: messageId });
  if (entries.length > 100) entries.shift();
}

function recentSpamEntries(userJid, chatJid, timeWindowMs) {
  const cutoff = Date.now() - timeWindowMs;
  return (spamTracker.get(spamKey(userJid, chatJid)) || []).filter((e) => e.ts >= cutoff);
}

async function getRecentMessageCount(userJid, chatJid, timeWindowMs) {
  return recentSpamEntries(userJid, chatJid, timeWindowMs).length;
}

async function getRecentSpamIds(userJid, chatJid, timeWindowMs) {
  return recentSpamEntries(userJid, chatJid, timeWindowMs).map((e) => e.id);
}

function clearSpamTracker(userJid, chatJid) {
  spamTracker.delete(spamKey(userJid, chatJid));
}

async function cleanupSpamTracker(olderThanMs = 5 * 60 * 1000) {
  const cutoff = Date.now() - olderThanMs;
  for (const [key, entries] of spamTracker.entries()) {
    const filtered = entries.filter((e) => e.ts >= cutoff);
    if (filtered.length === 0) spamTracker.delete(key);
    else spamTracker.set(key, filtered);
  }
}

async function cleanupAntiDeleteCache(olderThanMs = 48 * 60 * 60 * 1000) {
  try {
    const cutoffTime = new Date(Date.now() - olderThanMs);
    const deleted = await AntiDeleteCache.destroy({
      where: {
        timestamp: {
          [Op.lt]: cutoffTime,
        },
      },
    });
    return deleted;
  } catch (error) {
    console.error("Error cleaning up anti-delete cache:", error);
    return 0;
  }
}

async function getChatStats(chatJid) {
  try {
    const userStats = await UserStats.findAll({
      where: { chatJid },
    });

    if (!userStats.length) {
      return [];
    }

    const stats = {};
    userStats.forEach((stat) => {
      if (stat.textMessages > 0) {
        stats.text = (stats.text || 0) + stat.textMessages;
      }
      if (stat.imageMessages > 0) {
        stats.image = (stats.image || 0) + stat.imageMessages;
      }
      if (stat.videoMessages > 0) {
        stats.video = (stats.video || 0) + stat.videoMessages;
      }
      if (stat.audioMessages > 0) {
        stats.audio = (stats.audio || 0) + stat.audioMessages;
      }
      if (stat.stickerMessages > 0) {
        stats.sticker = (stats.sticker || 0) + stat.stickerMessages;
      }
      if (stat.otherMessages > 0) {
        stats.other = (stats.other || 0) + stat.otherMessages;
      }
    });

    return Object.entries(stats).map(([type, count]) => ({
      type,
      count,
    }));
  } catch (error) {
    console.error("Error getting chat stats:", error);
    return [];
  }
}

async function getTopUsers(chatJid, limit = 10) {
  try {
    const topUsers = await UserStats.findAll({
      where: { chatJid },
      include: [
        {
          model: User,
          attributes: ["name"],
        },
      ],
      order: [["totalMessages", "DESC"]],
      limit,
    });
    return topUsers.map((stat) => ({
      jid: stat.userJid,
      name: stat.User?.name,
      totalMessages: stat.totalMessages,
      lastMessageAt: stat.lastMessageAt,
    }));
  } catch (error) {
    console.error("Error getting top users:", error);
    return [];
  }
}

async function getTotalUserCount() {
  try {
    const count = await UserStats.count({ distinct: true, col: "userJid" });
    return count;
  } catch (error) {
    console.error("Error getting total user count:", error);
    return 0;
  }
}

async function getGlobalTopUsers(limit = 10) {
  try {
    const topUsers = await UserStats.findAll({
      attributes: [
        "userJid",
        [
          config.sequelize.fn("SUM", config.sequelize.col("totalMessages")),
          "totalMessages",
        ],
        [
          config.sequelize.fn("MAX", config.sequelize.col("lastMessageAt")),
          "lastMessageAt",
        ],
      ],
      include: [
        {
          model: User,
          attributes: ["name"],
        },
      ],
      group: ["userJid", "User.jid"],
      order: [
        [
          config.sequelize.fn("SUM", config.sequelize.col("totalMessages")),
          "DESC",
        ],
      ],
      limit,
    });
    return topUsers.map((stat) => ({
      jid: stat.userJid,
      name: stat.User?.name,
      totalMessages: parseInt(stat.getDataValue("totalMessages")),
      lastMessageAt: stat.getDataValue("lastMessageAt"),
    }));
  } catch (error) {
    console.error("Error getting global top users:", error);
    return [];
  }
}

async function getFullMessage(messageKeyIdOnly) {
  try {
    if (activeFlush) await activeFlush;
    const attributes = ["fullContent", "timestamp", "senderJid", "chatJid"];
    let message = await AntiDeleteCache.findOne({
      where: { msgId: messageKeyIdOnly },
      attributes,
    });
    // rows written before the msgId column existed (gone after the 48h cleanup)
    if (!message) {
      message = await AntiDeleteCache.findOne({
        where: {
          msgId: null,
          messageId: { [Op.startsWith]: messageKeyIdOnly + "_" },
        },
        attributes,
      });
    }
    if (message) {
      return {
        found: true,
        messageData: reviveBuffers(message.fullContent),
        storedAt: message.timestamp,
        sender: message.senderJid,
        chat: message.chatJid,
      };
    } else {
      return { found: false, messageData: null };
    }
  } catch (error) {
    console.error("Error fetching full message:", error);
    return { found: false, messageData: null, error: error.message };
  }
}

async function updateStoredMessage(msgData) {
  await flushMessageQueue();
  await AntiDeleteCache.update(
    { fullContent: JSON.parse(JSON.stringify(msgData, stripForStorage)) },
    { where: { msgId: msgData.key.id, chatJid: msgData.key.remoteJid } },
  );
}

async function getNearestMessage(chatJid, at, excludeIds) {
  try {
    await flushMessageQueue();
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) return null;
    const base = { chatJid, msgId: { [Op.and]: [{ [Op.notIn]: excludeIds }, { [Op.ne]: null }] } };
    const attributes = ["fullContent", "timestamp"];
    const [before, after] = await Promise.all([
      AntiDeleteCache.findOne({ where: { ...base, timestamp: { [Op.lte]: when } }, order: [["timestamp", "DESC"]], attributes }),
      AntiDeleteCache.findOne({ where: { ...base, timestamp: { [Op.gt]: when } }, order: [["timestamp", "ASC"]], attributes }),
    ]);
    const gap = (row) => Math.abs(new Date(row.timestamp) - when);
    const nearest = before && after ? (gap(before) <= gap(after) ? before : after) : before || after;
    return nearest ? reviveBuffers(nearest.fullContent) : null;
  } catch (error) {
    console.error("Error fetching nearest message:", error);
    return null;
  }
}

async function saveGroupNames(groups) {
  const names = new Map(groups.filter((g) => g.id && g.subject).map((g) => [g.id, g.subject]));
  const rows = [...names].map(([jid, name]) => ({ jid, type: "group", name }));
  if (!rows.length) return;
  try {
    await Chat.bulkCreate(rows, { updateOnDuplicate: ["name", "updatedAt"] });
  } catch (error) {
    logger.warn({ err: error }, "Failed to save group names");
  }
}

async function getGroupName(sock, jid) {
  const saved = await Chat.findByPk(jid).catch(() => null);
  if (saved?.name) return saved.name;
  try {
    const { subject } = await sock.groupMetadata(jid);
    await saveGroupNames([{ id: jid, subject }]);
    return subject || null;
  } catch {
    return null;
  }
}

async function fetchRecentChats(limit = 10) {
  try {
    const recentChats = await UserStats.findAll({
      attributes: [
        "chatJid",
        [
          config.sequelize.fn("MAX", config.sequelize.col("lastMessageAt")),
          "lastMessageTime",
        ],
      ],
      include: [
        {
          model: Chat,
          attributes: ["type", "name", "isActive"],
        },
      ],
      where: {
        "$Chat.isActive$": true,
        lastMessageAt: {
          [Op.ne]: null,
        },
      },
      group: ["chatJid", "Chat.jid", "Chat.type", "Chat.name", "Chat.isActive"],
      order: [
        [
          config.sequelize.fn("MAX", config.sequelize.col("lastMessageAt")),
          "DESC",
        ],
      ],
      limit: limit,
    });

    if (!recentChats.length) {
      return [];
    }

    const privateChatJids = recentChats
      .filter((chat) => chat.Chat?.type === "private" && !chat.Chat?.name)
      .map((chat) => chat.chatJid);

    let usersMap = new Map();
    if (privateChatJids.length > 0) {
      try {
        const users = await User.findAll({
          where: {
            jid: {
              [Op.in]: privateChatJids,
            },
          },
          attributes: ["jid", "name"],
        });

        users.forEach((user) => {
          usersMap.set(user.jid, user.name);
        });
      } catch (error) {
        console.error("Error fetching user names for private chats:", error);
      }
    }

    const processedChats = [];
    for (const chat of recentChats) {
      let chatName = chat.Chat?.name;

      if (chat.Chat?.type === "private" && !chatName) {
        chatName = usersMap.get(chat.chatJid) || null;
      }

      processedChats.push({
        jid: chat.chatJid,
        type: chat.Chat?.type,
        name: chatName,
        lastMessageTime: chat.dataValues.lastMessageTime,
        isActive: chat.Chat?.isActive,
      });
    }

    return processedChats;
  } catch (error) {
    console.error("Error fetching recent chats:", error);
    return [];
  }
}

async function ensureFullContentColumnExists() {
  try {
    const queryInterface = config.sequelize.getQueryInterface();
    const tableName = "AntiDeleteCaches";

    let tableDescription;
    try {
      tableDescription = await queryInterface.describeTable(tableName);
    } catch (_) {
      return;
    }

    if (!tableDescription.fullContent) {
      logger.info(
        `Column 'fullContent' not found in table '${tableName}'. Adding it now.`,
      );
      await queryInterface.addColumn(tableName, "fullContent", {
        type: DataTypes.JSON,
        allowNull: true,
      });
    }
    if (!tableDescription.msgId) {
      logger.info(`Adding indexed column 'msgId' to '${tableName}'.`);
      await queryInterface.addColumn(tableName, "msgId", {
        type: DataTypes.STRING,
        allowNull: true,
      });
    }
    const indexes = await queryInterface.showIndex(tableName);
    if (!indexes.some((i) => (i.fields || []).some((f) => f.attribute === "msgId"))) {
      await queryInterface.addIndex(tableName, ["msgId"]);
    }
  } catch (error) {
    console.error("Error ensuring fullContent column exists:", error);
  }
}

let cleanupIntervals = {
  spamTracker: null,
  antiDeleteCache: null,
};

async function flushQueueOnShutdown() {
  if (!activeFlush && messageQueue.length === 0) {
    logger.debug("Queue is empty during shutdown flush; nothing to persist.");
    return;
  }

  logger.info(
    `Flushing ${messageQueue.length} pending messages before shutdown.`,
  );

  let timer;
  const flushTimeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Queue flush timeout (5s)")), 5000);
  });

  try {
    await Promise.race([flushMessageQueue(), flushTimeout]);
    if (messageQueue.length > 0) throw new Error("Database unavailable");
    logger.info("Queue flushed successfully during shutdown.");
  } catch (err) {
    logger.error(
      { err, pending: messageQueue.length },
      "Queue flush failed during shutdown; pending messages may be lost.",
    );
  } finally {
    clearTimeout(timer);
  }
}

function stopFlushTimer() {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
    logger.debug("Periodic flush timer stopped.");
  }
}

function initializeCleanupIntervals() {
  if (cleanupIntervals.spamTracker) clearInterval(cleanupIntervals.spamTracker);
  if (cleanupIntervals.antiDeleteCache)
    clearInterval(cleanupIntervals.antiDeleteCache);

  cleanupIntervals.spamTracker = setInterval(
    async () => {
      try {
        await cleanupSpamTracker();
      } catch (error) {
        console.error("Error in spam tracker cleanup interval:", error);
      }
    },
    5 * 60 * 1000,
  );
  cleanupIntervals.spamTracker.unref?.();

  cleanupIntervals.antiDeleteCache = setInterval(
    async () => {
      try {
        await context.runUnscoped(() => cleanupAntiDeleteCache());
      } catch (error) {
        console.error("Error in anti-delete cache cleanup interval:", error);
      }
    },
    6 * 60 * 60 * 1000,
  );
}

if (!global.storeIntervalsInitialized) {
  initializeCleanupIntervals();
  global.storeIntervalsInitialized = true;
}

module.exports = {
  Chat,
  User,
  AntiDeleteCache,
  UserStats,
  SpamTracker,
  storeMessage,
  trackSpamMessage,
  getRecentMessageCount,
  getRecentSpamIds,
  clearSpamTracker,
  cleanupSpamTracker,
  cleanupAntiDeleteCache,
  getChatStats,
  getTopUsers,
  getTotalUserCount,
  getGlobalTopUsers,
  ensureFullContentColumnExists,
  getFullMessage,
  updateStoredMessage,
  getNearestMessage,
  reviveBuffers,
  fetchRecentChats,
  saveGroupNames,
  getGroupName,
  flushQueueOnShutdown,
  stopFlushTimer,
  getQueueLength: () => messageQueue.length,
  hasPendingWrites: () => Boolean(activeFlush) || messageQueue.length > 0,
  flushPendingWrites: () => flushMessageQueue(),
  fetchFromStore: async (chat) => {
    const stats = await UserStats.findAll({
      where: { chatJid: chat },
      include: [{ model: User, attributes: ["name"] }],
    });
    return stats;
  },
  storeToDB: storeMessage,
  cleanup: () => {
    if (cleanupIntervals.spamTracker) {
      clearInterval(cleanupIntervals.spamTracker);
      cleanupIntervals.spamTracker = null;
    }
    if (cleanupIntervals.antiDeleteCache) {
      clearInterval(cleanupIntervals.antiDeleteCache);
      cleanupIntervals.antiDeleteCache = null;
    }
    global.storeIntervalsInitialized = false;
  },
};
