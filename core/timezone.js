// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const store = require("./config/store");
const events = require("./events");

const hostZone = process.env.TZ;

function zoneName(value) {
  const name = String(value ?? "").trim();
  if (!/^[a-z]/i.test(name)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone;
  } catch (_) {
    return null;
  }
}

function applyTimezone() {
  const wanted = store.isOverridden("TZ") ? store.get("TZ") : "";
  const zone = zoneName(wanted);
  if (wanted && !zone) console.warn(`⚠️ Unknown timezone "${wanted}" in TZ. Using the server's timezone.`);
  const next = zone || hostZone;
  if (process.env.TZ === next) return;
  if (next === undefined) delete process.env.TZ;
  else process.env.TZ = next;
  events.emit("timezone:changed");
}

events.on("config:changed", ({ key }) => {
  if (key === "TZ") applyTimezone();
});

module.exports = { applyTimezone, zoneName };
