// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// chats the owner switched off (BLOCK_CHAT, RG): nothing after this runs for them
const { derived } = require("../../config/derived");

const blockedChatList = derived("BLOCK_CHAT", (raw) => (raw || "")?.split(","));
const blockedJidList = derived("RG", (raw) => (raw || "")?.split(","));

module.exports = async function blocklist(env, next) {
  if (blockedChatList().includes(env.jid) || blockedJidList().includes(env.jid)) return;
  await next();
};
