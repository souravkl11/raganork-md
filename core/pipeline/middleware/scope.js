// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../../config");

module.exports = { inSpamScope: (env) => env.jid.endsWith("us") || Boolean(config.PM_ANTISPAM) };
