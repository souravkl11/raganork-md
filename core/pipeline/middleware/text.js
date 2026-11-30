// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// fills env.text from the message (see normalize.extractText)
const { extractText } = require("../normalize");

module.exports = async function text(env, next) {
  const { text, sticker } = extractText(env);
  env.text = text;
  env.stickerPending = Boolean(sticker);
  await next();
};
