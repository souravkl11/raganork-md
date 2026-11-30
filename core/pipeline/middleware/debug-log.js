// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// DEBUG: one console line per message, then the whole payload
const { debugOn } = require("../../helpers");

module.exports = async function debugLog(env, next) {
  if (debugOn()) {
    const { msg } = env;
    console.log(
      `[msg] ${env.isGroup ? "group" : env.isPM ? "pm" : env.jid.endsWith("@newsletter") ? "channel" : "status"} ${env.jid} from ${env.sender}${
        env.fromMe ? " (me)" : ""
      } | ${env.type}: ${env.text || "<no text>"}
       ${JSON.stringify(msg.message, null, 2)}`,
    );
  }
  await next();
};
