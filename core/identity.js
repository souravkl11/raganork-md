// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../config");
const { derived } = require("./config/derived");
const { parseBool } = require("./config/store");

let lastSudoMapValue;
let sudoMap = [];
let lastSudoValue;
let sudoList = [];

function getSudoMap() {
  const raw = config.SUDO_MAP;
  if (raw !== lastSudoMapValue) {
    lastSudoMapValue = raw;
    try {
      const parsed = raw ? JSON.parse(raw) : [];
      sudoMap = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      sudoMap = [];
    }
  }
  return sudoMap;
}

function getSudoList() {
  const raw = config.SUDO;
  if (raw !== lastSudoValue) {
    lastSudoValue = raw;
    sudoList = raw ? raw.split(",").map((s) => s.trim()) : [];
  }
  return sudoList;
}

function isSudo(jid) {
  return Boolean(jid) && getSudoMap().includes(jid);
}

const isGroup = (jid) => Boolean(jid) && jid.endsWith("@g.us");
const isStatus = (jid) => jid === "status@broadcast";

function botIds(sock) {
  const user = sock?.user;
  const lidNumber = user?.lid?.split(":")[0];
  const pnNumber = user?.id?.split(":")[0];
  return {
    lidNumber,
    pnNumber,
    lid: `${lidNumber}@lid`,
    pn: `${pnNumber}@s.whatsapp.net`,
    rawLid: user?.lid,
  };
}

function isBot(jid, sock) {
  const { lidNumber } = botIds(sock);
  return Boolean(jid) && jid.includes(lidNumber);
}

function isOwner(jid, sock) {
  return isBot(jid, sock) || isSudo(jid);
}

const parseAdminOverrides = (raw) => {
  const map = new Map();
  for (const pair of typeof raw === "string" ? raw.split(",") : []) {
    const [jid, state] = pair.split("=").map((s) => s?.trim());
    if (jid && (state === "on" || state === "off")) map.set(jid, state === "on");
  }
  return map;
};

const adminOverrides = derived("ADMIN_ACCESS_GROUPS", parseAdminOverrides);

const adminAccessGlobal = () => parseBool(config.ADMIN_ACCESS) ?? Boolean(config.ADMIN_ACCESS);

function adminAccessFor(jid) {
  const own = jid ? adminOverrides().get(jid) : undefined;
  return own ?? adminAccessGlobal();
}

const jidUser = (jid) => jid?.split("@")[0].split(":")[0];

async function isGroupAdmin(sock, jid, user) {
  const wanted = jidUser(user);
  if (!wanted) return false;
  const metadata = await sock.groupMetadata(jid);
  return metadata.participants.some(
    (p) => p.admin !== null && [p.id, p.lid, p.phoneNumber].some((j) => jidUser(j) === wanted)
  );
}

const adminAccessOverride = (jid) => adminOverrides().get(jid);

function withAdminAccess(jid, state) {
  const map = new Map(adminOverrides());
  if (state === undefined) map.delete(jid);
  else map.set(jid, state);
  return [...map].map(([j, on]) => `${j}=${on ? "on" : "off"}`).join(",");
}

function senderOf(msg, sock) {
  const key = msg.key;
  if (isGroup(key.remoteJid)) return key.participant || key.participantAlt;
  if (key.fromMe) return botIds(sock).lid;
  return key.addressingMode === "pn" ? key.remoteJidAlt : key.remoteJid;
}

// unlike senderOf, a fromMe PM gives the other party, not the bot
function messageSender(key) {
  if (isGroup(key.remoteJid)) return key.participant || key.participantAlt;
  return key.remoteJid.endsWith("lid") ? key.remoteJid : key.remoteJidAlt;
}

// legacy SUDO numbers are migrated into SUDO_MAP on connect, so they are never read here.
function ownerTarget(sock) {
  const first = getSudoMap()[0];
  if (first) return first;
  // sock.user.lid carries a device suffix ("123:7@lid"); messages must go to the bare account lid.
  // phone jid only when the socket has no lid at all (never on a live connection)
  const ids = botIds(sock);
  return ids.rawLid ? ids.lid : ids.pn;
}

async function phoneLabel(sock, jid) {
  const user = (j) => String(j).split("@")[0].split(":")[0];
  const raw = String(jid || "");
  if (!raw.includes("@")) return /^\d{7,15}$/.test(raw) ? `+${raw}` : null;
  if (!raw.endsWith("@lid")) return `+${user(raw)}`;
  const pn = await sock.signalRepository?.lidMapping?.getPNForLID(raw).catch(() => null);
  return pn ? `+${user(pn)}` : null;
}

module.exports = {
  phoneLabel,
  getSudoMap,
  getSudoList,
  isSudo,
  isGroup,
  isStatus,
  botIds,
  isBot,
  isOwner,
  adminAccessFor,
  isGroupAdmin,
  adminAccessOverride,
  adminAccessGlobal,
  withAdminAccess,
  senderOf,
  messageSender,
  ownerTarget,
};
