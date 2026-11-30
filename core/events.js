// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// in-process event bus. writers emit, consumers subscribe instead of needing a restart.
//   config:changed    { key, value, sessionId }
//   schedule:changed  { kind, accountId }  (automute, autounmute or scheduled messages were written)
const { EventEmitter } = require("events");

const events = new EventEmitter();
events.setMaxListeners(50);

module.exports = events;
