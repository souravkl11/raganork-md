// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "deviceSentMessage", "documentWithCaptionMessage"];

function unwrap(message) {
  let content = message;
  for (let i = 0; i < 4 && content; i++) {
    const key = WRAPPERS.find((k) => content[k]?.message);
    if (!key) break;
    content = content[key].message;
  }
  return content;
}

const isSecretEnvelope = (msg) => Boolean(unwrap(msg?.message)?.secretEncryptedMessage);

// an edit can name any message id, so the original must be from the same person
function sameSender(a, b) {
  if (Boolean(a?.fromMe) !== Boolean(b?.fromMe)) return false;
  const ids = [b?.participant, b?.participantAlt].filter(Boolean);
  if (!a?.participant || !ids.length) return true;
  return ids.includes(a.participant) || ids.includes(a.participantAlt);
}

// a caption edit can arrive without the media fields
function mergeEdit(original, edited) {
  const before = unwrap(original) || {};
  const merged = { ...edited };
  for (const type of Object.keys(merged)) {
    if (!before[type]?.mediaKey || !merged[type] || merged[type].mediaKey?.length) continue;
    const { contextInfo, ...media } = before[type];
    merged[type] = { ...media, ...merged[type] };
  }
  return merged;
}

const plainText = (message) => {
  const content = unwrap(message);
  return content?.conversation || content?.extendedTextMessage?.text;
};

// phones add a link's preview by editing the sent message
function isPreviewEdit(original, edited) {
  const text = plainText(edited);
  return Boolean(text) && text === plainText(original);
}

const MAX_OWN_EDITS = 500;
const ownEditsByBot = new WeakMap();
const trackedSocks = new WeakSet();

function ownEditSet(bot) {
  let set = ownEditsByBot.get(bot);
  if (!set) {
    set = new Set();
    ownEditsByBot.set(bot, set);
  }
  return set;
}

function recordOwnEdit(bot, id) {
  if (!bot || !id) return;
  const set = ownEditSet(bot);
  if (set.has(id)) return;
  set.add(id);
  if (set.size > MAX_OWN_EDITS) set.delete(set.values().next().value);
}

const isOwnEdit = (bot, id) => Boolean(bot && id && ownEditsByBot.get(bot)?.has(id));

// record target ids of edits this socket sends so emitOwnEvents doesn't re-dispatch them as owner commands
function trackOwnEdits(bot) {
  const sock = bot?.sock;
  const send = sock?.sendMessage;
  if (!send || trackedSocks.has(sock)) return;
  trackedSocks.add(sock);
  sock.sendMessage = async (jid, content, options) => {
    const editId = content?.edit?.id;
    const wasTracked = editId && ownEditSet(bot).has(editId);
    if (editId) recordOwnEdit(bot, editId);
    try {
      return await send.call(sock, jid, content, options);
    } catch (err) {
      if (editId && !wasTracked) ownEditsByBot.get(bot)?.delete(editId);
      throw err;
    }
  };
}

module.exports = { isSecretEnvelope, trackOwnEdits, isOwnEdit, sameSender, mergeEdit, isPreviewEdit };
