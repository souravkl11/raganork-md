// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// re-parses a config value only when the raw value changes; nothing to invalidate
const config = require("../../config");

function derived(key, parse) {
  let primed = false;
  let lastRaw;
  let value;
  return () => {
    const raw = config[key];
    if (!primed || raw !== lastRaw) {
      value = parse(raw);
      lastRaw = raw;
      primed = true;
    }
    return value;
  };
}

module.exports = { derived };
