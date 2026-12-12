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

const NO_EXPIRY_TYPES = new Set([
  "protocolMessage",
  "reactionMessage",
  "encReactionMessage",
  "pinInChatMessage",
  "keepInChatMessage",
  "pollUpdateMessage",
  "secretEncryptedMessage",
  "editedMessage",
  "ephemeralMessage",
  "groupStatusMessage",
  "groupStatusMessageV2",
  // rich cards are untested with an expiration on a phone
  "botForwardedMessage",
]);

const contentType = (message) =>
  Object.keys(message || {}).find((k) => k.includes("Message") && k !== "senderKeyDistributionMessage" && message[k]);

// a timer already on the message wins
function stampExpiration(message, expiration) {
  let holder = message;
  let type = contentType(holder);
  while (type && !NO_EXPIRY_TYPES.has(type) && contentType(holder[type].message)) {
    holder = holder[type].message;
    type = contentType(holder);
  }
  if (!type || NO_EXPIRY_TYPES.has(type) || holder[type].contextInfo?.expiration) return;
  holder[type].contextInfo = { ...holder[type].contextInfo, expiration };
}

function patchDisappearing(bot) {
  const { sendMessage, relayMessage } = bot.sock || {};
  if (sendMessage) {
    bot.sock.sendMessage = (jid, content, options) => {
      const expiration = bot.inSession(() => expirationFor(jid, content, options));
      return sendMessage(jid, content, expiration ? { ...options, ephemeralExpiration: expiration } : options);
    };
  }
  // Baileys' own sendMessage never goes through this one
  if (relayMessage) {
    bot.sock.relayMessage = (jid, message, options) => {
      const expiration = options?.additionalAttributes?.edit ? 0 : bot.inSession(() => expirationFor(jid));
      if (expiration) stampExpiration(message, expiration);
      return relayMessage(jid, message, options);
    };
  }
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
