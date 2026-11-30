// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// kept for plugins that require("../core/sudo"); the code lives in core/identity.js
const { getSudoMap, getSudoList, isSudo } = require("./identity");

module.exports = { getSudoMap, getSudoList, isSudo };
