// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// command registry lives in core/plugins/registry.js. this file is kept because
// every plugin (including third-party ones) does require("../main").
const { Module, commands } = require("./core/plugins/registry");
const { UserError } = require("./core/pipeline/errors");

module.exports = {
  Module,
  commands,
  UserError,
};
