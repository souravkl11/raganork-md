// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// queues the message for the batched message store
const { storeMessage } = require("../../store");

module.exports = async function store(env, next) {
  await storeMessage(env.msg);
  await next();
};
