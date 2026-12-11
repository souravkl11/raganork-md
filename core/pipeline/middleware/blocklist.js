// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { derived } = require("../../config/derived");

const blockedChatList = derived("BLOCK_CHAT", (raw) => (raw || "")?.split(","));
const blockedJidList = derived("RG", (raw) => (raw || "")?.split(","));

const isBlocked = (jid) => blockedChatList().includes(jid) || blockedJidList().includes(jid);

module.exports = async function blocklist(env, next) {
  if (isBlocked(env.jid)) return;
  await next();
};
module.exports.isBlocked = isBlocked;
