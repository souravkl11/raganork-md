// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { sequelize } = require("../index");
const { scoped, accountColumn: accountId, accountOptions } = require("../scoped");
const { cachedList } = require("../cache");
const events = require("../../events");
const context = require("../../context");
const { DataTypes, Op } = require("sequelize");
const { deleteMedia } = require("./media");

function changed(kind) {
  events.emit("schedule:changed", { kind, accountId: context.accountId() });
}

async function updateOrCreate(model, findCriteria, createData) {
  const existingRecord = await model.findOne({ where: findCriteria });
  if (existingRecord) {
    await existingRecord.destroy();
  }
  await model.create(createData);
  return true;
}

const AutoMuteDB = sequelize.define("automute", {
  accountId,
  chat: { type: DataTypes.STRING, allowNull: false },
  time: { type: DataTypes.STRING, allowNull: false },
}, accountOptions("automutes"));

const automute = {
  async get() {
    return await AutoMuteDB.findAll();
  },
  async set(jid, time) {
    const done = await updateOrCreate(AutoMuteDB, { chat: jid }, { chat: jid, time });
    changed("automute");
    return done;
  },
  async delete(jid) {
    const result = await AutoMuteDB.destroy({ where: { chat: jid } });
    changed("automute");
    return result > 0;
  },
};

const AutoUnMuteDB = sequelize.define("autounmute", {
  accountId,
  chat: { type: DataTypes.STRING, allowNull: false },
  time: { type: DataTypes.STRING, allowNull: false },
}, accountOptions("autounmutes"));

const autounmute = {
  async get() {
    return await AutoUnMuteDB.findAll();
  },
  async set(jid, time) {
    const done = await updateOrCreate(
      AutoUnMuteDB,
      { chat: jid },
      { chat: jid, time }
    );
    changed("autounmute");
    return done;
  },
  async delete(jid) {
    const result = await AutoUnMuteDB.destroy({ where: { chat: jid } });
    changed("autounmute");
    return result > 0;
  },
};

const TimedMuteDB = sequelize.define("timed_mute", {
  accountId,
  chat: { type: DataTypes.STRING, allowNull: false },
  until: { type: DataTypes.DATE, allowNull: false },
}, accountOptions("timed_mutes"));

const timedMutes = {
  async get() {
    return await TimedMuteDB.findAll();
  },
  async set(jid, until) {
    const done = await updateOrCreate(TimedMuteDB, { chat: jid }, { chat: jid, until });
    changed("timedMute");
    return done;
  },
  async delete(jid) {
    const result = await TimedMuteDB.destroy({ where: { chat: jid } });
    if (result) changed("timedMute");
    return result > 0;
  },
  // true for one caller only, so a rebuild can't unmute twice
  async claim(id) {
    return (await TimedMuteDB.destroy({ where: { id } })) === 1;
  },
};

const StickyCmdDB = sequelize.define("stickcmd", {
  accountId,
  command: { type: DataTypes.STRING(1000), allowNull: false },
  file: { type: DataTypes.STRING(1000), allowNull: false },
}, accountOptions("stickcmds"));

const stickcmdList = cachedList(() => StickyCmdDB.findAll());

const stickcmd = {
  async get() {
    return await stickcmdList();
  },
  async set(commandName, fileContent) {
    const existingRecord = await StickyCmdDB.findOne({
      where: { file: fileContent },
    });
    if (existingRecord) {
      await existingRecord.destroy();
    }
    await StickyCmdDB.create({ command: commandName, file: fileContent });
    stickcmdList.invalidate();
    return true;
  },
  async delete(identifier, type = "file") {
    const whereClause =
      type === "file"
        ? { file: identifier }
        : type === "command"
        ? { command: identifier }
        : null;
    if (!whereClause) return false;

    const result = await StickyCmdDB.destroy({ where: whereClause });
    stickcmdList.invalidate();
    return result > 0;
  },
};

const ScheduledMessageDB = sequelize.define("scheduled_messages", {
  accountId,
  jid: { type: DataTypes.STRING, allowNull: false },
  message: { type: DataTypes.TEXT, allowNull: false },
  scheduleTime: { type: DataTypes.DATE, allowNull: false },
  isSent: { type: DataTypes.BOOLEAN, defaultValue: false },
  repeat: { type: DataTypes.STRING, allowNull: true },
}, accountOptions("scheduled_messages"));

async function dropMedia(id) {
  const row = await ScheduledMessageDB.findOne({ where: { id }, attributes: ["message"], raw: true });
  let name;
  try {
    name = JSON.parse(row?.message || "{}")._media;
  } catch {}
  if (name) await deleteMedia(name).catch((error) => console.error("Failed to delete scheduled media:", error.message));
}

// a claim left by a crash is free again after this long
const CLAIM_TTL_MS = 10 * 60 * 1000;
const unclaimed = () => ({
  [Op.or]: [{ isSent: { [Op.not]: true } }, { updatedAt: { [Op.lt]: new Date(Date.now() - CLAIM_TTL_MS) } }],
});

const scheduledMessages = {
  async getDueForSending() {
    return await ScheduledMessageDB.findAll({
      where: {
        scheduleTime: { [Op.lte]: new Date() },
        ...unclaimed(),
      },
    });
  },
  async claim(messageId) {
    const [count] = await ScheduledMessageDB.update({ isSent: true }, { where: { id: messageId, ...unclaimed() } });
    return count === 1;
  },
  async release(messageId) {
    await ScheduledMessageDB.update({ isSent: false }, { where: { id: messageId } });
  },
  async reschedule(messageId, scheduleTime) {
    await ScheduledMessageDB.update({ scheduleTime, isSent: false }, { where: { id: messageId } });
  },
  async getAllPending() {
    return await ScheduledMessageDB.findAll();
  },
  async add(jid, message, scheduleTime, repeat = null) {
    await ScheduledMessageDB.create({
      jid,
      message,
      scheduleTime,
      isSent: false,
      repeat,
    });
    changed("scheduledMessages");
    return true;
  },
  async markAsSent(messageId) {
    await dropMedia(messageId);
    const result = await ScheduledMessageDB.destroy({
      where: { id: messageId },
    });
    return result > 0;
  },
  async delete(messageId) {
    await dropMedia(messageId);
    const result = await ScheduledMessageDB.destroy({
      where: { id: messageId },
    });
    changed("scheduledMessages");
    return result > 0;
  },
};

[AutoMuteDB, AutoUnMuteDB, TimedMuteDB, StickyCmdDB, ScheduledMessageDB].forEach(scoped);

module.exports = {
  automute,
  autounmute,
  timedMutes,
  stickcmd,
  scheduledMessages,
  AutoMuteDB,
  AutoUnMuteDB,
  TimedMuteDB,
  StickyCmdDB,
  ScheduledMessageDB,
};
