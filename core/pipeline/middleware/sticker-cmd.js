// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// a sticker bound to a command (.setcmd) stands in for that command's text
const { stickcmd } = require("../../db/models/schedules");

module.exports = async function stickerCmd(env, next) {
  if (env.stickerPending) {
    const stickers = await stickcmd.get();
    const inside = env.msg.message.stickerMessage.fileSha256.toString();
    const found = stickers.find((e) => e.dataValues.file === inside);
    if (found) env.text = found.command;
  }
  await next();
};
