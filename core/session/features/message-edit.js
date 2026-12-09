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

module.exports = { isSecretEnvelope, trackOwnEdits, isOwnEdit };
