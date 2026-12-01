// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { AsyncLocalStorage } = require("node:async_hooks");

const als = new AsyncLocalStorage();

module.exports = {
  run: (session, fn) => als.run(session, fn),
  runUnscoped: (fn) => als.run({ unscoped: true }, fn),
  exit: (fn) => als.exit(fn),
  current: () => als.getStore() || null,
  accountId: () => als.getStore()?.accountId || null,
  isUnscoped: () => als.getStore()?.unscoped === true,
};
