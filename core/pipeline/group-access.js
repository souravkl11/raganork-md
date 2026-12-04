// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

// group ids are numeric (old ones creator-timestamp); a typo would otherwise become the only allowed group
const isGroupJid = (jid) => /^\d+(-\d+)?@g\.us$/.test(jid);

// a typo in a hand-set value drops that jid only; resetting to all-on would open an allowlist
function parse(raw) {
  const [mode, ...jids] = typeof raw === "string" ? raw.split(",").map((s) => s.trim()) : [];
  const all = mode?.toLowerCase();
  if (all !== "all" && all !== "none") return { all: true, except: new Set() };
  return { all: all === "all", except: new Set(jids.filter(isGroupJid)) };
}

const setAll = (on) => on ? "all" : "none";
const format = ({ all, except }) => [setAll(all), ...except].join(",");

function groupOn({ all, except }, jid) {
  return all !== except.has(jid);
}

const isGroupOn = (raw, jid) => groupOn(parse(raw), jid);

// only a plain "all on" switches to an allowlist; with groups blocked, enabling just unblocks,
// so repeating a command never turns other groups off
const switchesToAllowlist = (raw, jids, on) => {
  const { all, except } = parse(raw);
  return on && all && except.size === 0 && jids.length > 0;
};

function setGroups(raw, jids, on) {
  let state = parse(raw);
  if (switchesToAllowlist(raw, jids, on)) state = { all: false, except: new Set() };
  for (const jid of jids) {
    if (on === state.all) state.except.delete(jid);
    else if (isGroupJid(jid)) state.except.add(jid);
  }
  return format(state);
}

module.exports = { parse, format, groupOn, isGroupOn, setGroups, setAll, isGroupJid, switchesToAllowlist };
