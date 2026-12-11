// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../config");
const { derived } = require("./config/derived");

const ALLOWED_HOURS = [24, 24 * 7, 24 * 90];

function parseHours(input) {
  const text = String(input ?? "").trim().toLowerCase();
  if (text === "off" || text === "0") return 0;
  const [, amount, unit] = text.match(/^(\d+(?:\.\d+)?)\s*([hd])?$/) || [];
  const hours = Number(amount) * (unit === "d" ? 24 : 1);
  return ALLOWED_HOURS.includes(hours) ? hours : null;
}

function parseChats(raw) {
  const chats = new Map();
  for (const entry of typeof raw === "string" ? raw.split(",") : []) {
    const [jid, value] = entry.split("=").map((s) => s.trim());
    const hours = parseHours(value);
    if (jid && hours !== null) chats.set(jid, hours);
  }
  return chats;
}

const formatChats = (chats) => [...chats].map(([jid, hours]) => `${jid}=${hours}`).join(",");

const chatList = derived("EPHEMERAL_CHATS", parseChats);

const globalHours = () => parseHours(config.EPHEMERAL_HOURS) || 0;
const chatHours = (jid) => chatList().get(jid);

const hoursFor = (jid) => chatHours(jid) ?? globalHours();
const secondsFor = (jid) => Math.round(hoursFor(jid) * 3600);

const NO_EXPIRY_JID = /@(newsletter|broadcast)$/;
const NO_EXPIRY_CONTENT = ["react", "delete", "edit", "disappearingMessagesInMessage", "groupStatusMessage"];

function expirationFor(jid, content, options) {
  if (!jid || NO_EXPIRY_JID.test(jid)) return 0;
  if (options?.ephemeralExpiration !== undefined || options?.groupStatus) return 0;
  if (NO_EXPIRY_CONTENT.some((key) => content?.[key])) return 0;
  return secondsFor(jid);
}

function patchDisappearing(bot) {
  const send = bot.sock?.sendMessage;
  if (!send) return;
  bot.sock.sendMessage = (jid, content, options) => {
    const expiration = bot.inSession(() => expirationFor(jid, content, options));
    return send(jid, content, expiration ? { ...options, ephemeralExpiration: expiration } : options);
  };
}

module.exports = {
  parseHours,
  parseChats,
  formatChats,
  globalHours,
  chatHours,
  hoursFor,
  expirationFor,
  patchDisappearing,
  ALLOWED_HOURS,
};
