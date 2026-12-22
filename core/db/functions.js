// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { cachedList } = require("./cache");
const {
  warnDB,
  FakeDB,
  AntilinkConfigDB,
  AntiStatusMentionDB,
  AntiwordConfigDB,
  antiSpamDB,
  PDMDB,
  antiDemote,
  antiPromote,
  antiBotDB,
  antiWordDB,
  WelcomeDB,
  GoodbyeDB,
  FilterDB,
} = require("./models/group");

async function getWarn(jid = null, user = null, cnt) {
  if (!jid || !user) return null;

  const warnings = await warnDB.findAll({
    where: { chat: jid, user: user },
    order: [["timestamp", "DESC"]],
  });

  if (!cnt) {
    return warnings;
  }

  const count = parseInt(cnt);
  const currentWarns = warnings.length;
  const remaining = count - currentWarns;

  return {
    current: currentWarns,
    limit: count,
    remaining: remaining > 0 ? remaining : 0,
    exceeded: remaining <= 0,
    warnings: warnings,
  };
}

async function setWarn(
  jid = null,
  user = null,
  reason = "No reason provided",
  warnedBy = null
) {
  if (!jid || !user || !warnedBy) return false;

  const warnData = {
    chat: jid,
    user: user,
    reason: reason,
    warnedBy: warnedBy,
    timestamp: new Date(),
  };

  await warnDB.create(warnData);

  return await getWarn(jid, user);
}

async function resetWarn(jid = null, user) {
  if (!jid || !user) return false;

  const deleted = await warnDB.destroy({
    where: { chat: jid, user: user },
  });

  return deleted > 0;
}

async function getWarnCount(jid = null, user = null) {
  if (!jid || !user) return 0;

  return await warnDB.count({
    where: { chat: jid, user: user },
  });
}

async function decrementWarn(jid = null, user = null) {
  if (!jid || !user) return false;

  const warnings = await warnDB.findAll({
    where: { chat: jid, user: user },
    order: [["timestamp", "DESC"]],
    limit: 1,
  });

  if (warnings.length === 0) return false;

  const deleted = await warnDB.destroy({
    where: { id: warnings[0].id },
  });

  return deleted > 0;
}

async function getAllWarns(jid = null) {
  if (!jid) return [];

  const { Op } = require("sequelize");
  const warnings = await warnDB.findAll({
    where: { chat: jid },
    order: [["timestamp", "DESC"]],
  });

  const groupedWarnings = {};
  warnings.forEach((warn) => {
    if (!groupedWarnings[warn.user]) {
      groupedWarnings[warn.user] = [];
    }
    groupedWarnings[warn.user].push(warn);
  });

  return groupedWarnings;
}

async function getAntifake() {
  return await FakeDB.findAll();
}

async function setAntifake(jid) {
  return await FakeDB.create({ jid });
}

async function delAntifake(jid = null) {
  return await FakeDB.destroy({ where: { jid } });
}

async function resetAntifake() {
  return await FakeDB.destroy({ where: {}, truncate: true });
}

async function getAntilinkConfig(jid = null) {
  if (!jid) {
    return await AntilinkConfigDB.findAll();
  }
  return await AntilinkConfigDB.findOne({ where: { jid } });
}

async function setAntilinkConfig(jid, config = {}) {
  if (!jid) return false;

  const defaultConfig = {
    mode: "delete",
    allowedLinks: "gist,instagram,youtu",
    blockedLinks: null,
    isWhitelist: true,
    enabled: true,
    customMessage: null,
    updatedBy: null,
    updatedAt: new Date(),
  };

  const finalConfig = { ...defaultConfig, ...config, jid };

  const [antilinkConfig, created] = await AntilinkConfigDB.upsert(finalConfig);
  return antilinkConfig;
}

async function updateAntilinkConfig(jid, updates = {}) {
  if (!jid) return false;

  updates.updatedAt = new Date();

  const [updateCount] = await AntilinkConfigDB.update(updates, {
    where: { jid },
  });

  if (updateCount > 0) {
    return await getAntilinkConfig(jid);
  }

  return false;
}

async function deleteAntilinkConfig(jid = null) {
  if (!jid) return false;
  return await AntilinkConfigDB.destroy({ where: { jid } });
}

async function resetAntilinkConfig() {
  return await AntilinkConfigDB.destroy({ where: {}, truncate: true });
}

function parseAntilinkPattern(pattern) {
  if (!pattern || typeof pattern !== "string") return null;

  const negationMatch = pattern.match(/^!\(([^)]+)\)$/);
  if (negationMatch) {
    return {
      isWhitelist: false,
      domains: negationMatch[1]
        .split(",")
        .map((d) => d.trim())
        .filter((d) => d),
    };
  }

  return {
    isWhitelist: true,
    domains: pattern
      .split(",")
      .map((d) => d.trim())
      .filter((d) => d),
  };
}

const LEGACY_ALLOW_KEYWORDS = {
  youtu: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
  instagram: ["instagram.com", "instagr.am"],
  gist: ["gist.github.com", "gist.githubusercontent.com"],
};

function linkHost(url) {
  let rest = String(url).trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  rest = rest.split(/[/?#]/)[0].replace(/^[^@]*@/, "").replace(/:\d*$/, "");
  return rest.replace(/^www\./, "").replace(/\.+$/, "");
}

function hostMatchesEntry(host, entry) {
  const clean = linkHost(entry);
  if (!clean) return false;
  if (clean.includes(".")) return host === clean || host.endsWith("." + clean);
  const mapped = LEGACY_ALLOW_KEYWORDS[clean];
  if (mapped) return mapped.some((d) => host === d || host.endsWith("." + d));
  const labels = host.split(".");
  return labels.length >= 2 && labels[labels.length - 2] === clean;
}

function splitList(list) {
  return list
    ? list.split(",").map((d) => d.trim().toLowerCase()).filter((d) => d)
    : [];
}

function linkPath(url) {
  const rest = String(url).trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const start = rest.search(/[/?#]/);
  return start === -1 ? "" : rest.slice(start);
}

// "x.com" is that site, "x.com/page" that part of it, ".ru" an ending, "casino" any link with the word
function matchesBlockEntry(url, entry) {
  const clean = entry.replace(/^\*(?=\.)/, "");
  const host = linkHost(url);
  if (clean.startsWith(".")) return host.endsWith(clean);
  const entryHost = linkHost(clean);
  if (!entryHost) return false;
  if (!entryHost.includes(".")) return String(url).toLowerCase().includes(clean);
  return (
    (host === entryHost || host.endsWith("." + entryHost)) &&
    linkPath(url).startsWith(linkPath(clean).replace(/\/+$/, ""))
  );
}

function checkLinkAllowed(url, config) {
  if (!config || !config.enabled) return true;

  if (config.isWhitelist) {
    const allowed = splitList(config.allowedLinks);
    if (allowed.length === 0) return true;
    const host = linkHost(url);
    return allowed.some((entry) => hostMatchesEntry(host, entry));
  }

  return !splitList(config.blockedLinks).some((entry) => matchesBlockEntry(url, entry));
}

const antiSpamList = cachedList(() => antiSpamDB.findAll());

async function getAntiSpam() {
  return await antiSpamList();
}

async function setAntiSpam(jid) {
  try {
    return await antiSpamDB.create({ jid });
  } finally {
    antiSpamList.invalidate();
  }
}

async function delAntiSpam(jid = null) {
  try {
    return await antiSpamDB.destroy({ where: { jid } });
  } finally {
    antiSpamList.invalidate();
  }
}

async function resetAntiSpam() {
  try {
    return await antiSpamDB.destroy({ where: {}, truncate: true });
  } finally {
    antiSpamList.invalidate();
  }
}

async function getPdm() {
  return await PDMDB.findAll();
}

async function setPdm(jid) {
  return await PDMDB.create({ jid });
}

async function delPdm(jid = null) {
  return await PDMDB.destroy({ where: { jid } });
}

async function resetPdm() {
  return await PDMDB.destroy({ where: {}, truncate: true });
}

async function getAntiDemote() {
  return await antiDemote.findAll();
}

async function setAntiDemote(jid) {
  return await antiDemote.create({ jid });
}

async function delAntiDemote(jid = null) {
  return await antiDemote.destroy({ where: { jid } });
}

async function resetAntiDemote() {
  return await antiDemote.destroy({ where: {}, truncate: true });
}

async function getAntiPromote() {
  return await antiPromote.findAll();
}

async function setAntiPromote(jid) {
  return await antiPromote.create({ jid });
}

async function delAntiPromote(jid = null) {
  return await antiPromote.destroy({ where: { jid } });
}

async function resetAntiPromote() {
  return await antiPromote.destroy({ where: {}, truncate: true });
}

const antiBotList = cachedList(() => antiBotDB.findAll());

async function getAntiBot() {
  return await antiBotList();
}

async function setAntiBot(jid) {
  try {
    return await antiBotDB.create({ jid });
  } finally {
    antiBotList.invalidate();
  }
}

async function delAntiBot(jid = null) {
  try {
    return await antiBotDB.destroy({ where: { jid } });
  } finally {
    antiBotList.invalidate();
  }
}

async function resetAntiBot() {
  try {
    return await antiBotDB.destroy({ where: {}, truncate: true });
  } finally {
    antiBotList.invalidate();
  }
}

function groupSettingStore(Model) {
  const list = cachedList(() => Model.findAll());
  return {
    async get(jid = null) {
      const rows = await list();
      if (!jid) return rows;
      return rows.find((row) => row.jid === jid) || null;
    },
    async set(jid, fields = {}) {
      if (!jid) return false;
      try {
        // upsert, not create: scoping stamps accountId on upsert before validation
        await Model.upsert({ ...fields, jid });
        return await Model.findOne({ where: { jid } });
      } finally {
        list.invalidate();
      }
    },
    async delete(jid = null) {
      if (!jid) return false;
      try {
        return await Model.destroy({ where: { jid } });
      } finally {
        list.invalidate();
      }
    },
  };
}

const antiWordList = cachedList(() => antiWordDB.findAll());

async function getAntiWord() {
  return await antiWordList();
}

async function delAntiWord(jid = null) {
  try {
    return await antiWordDB.destroy({ where: { jid } });
  } finally {
    antiWordList.invalidate();
  }
}

async function getWelcome(jid = null) {
  if (jid) {
    return await WelcomeDB.findOne({ where: { jid } });
  }
  return await WelcomeDB.findAll();
}

async function setWelcome(jid, message) {
  const existing = await WelcomeDB.findOne({ where: { jid } });
  if (existing) {
    await existing.update({ message, enabled: true });
    return existing;
  }
  return await WelcomeDB.create({ jid, message, enabled: true });
}

async function delWelcome(jid = null) {
  return await WelcomeDB.destroy({ where: { jid } });
}

async function toggleWelcome(jid, enabled) {
  const existing = await WelcomeDB.findOne({ where: { jid } });
  if (existing) {
    await existing.update({ enabled });
    return existing;
  }
  return false;
}

async function getGoodbye(jid = null) {
  if (jid) {
    return await GoodbyeDB.findOne({ where: { jid } });
  }
  return await GoodbyeDB.findAll();
}

async function setGoodbye(jid, message) {
  const existing = await GoodbyeDB.findOne({ where: { jid } });
  if (existing) {
    await existing.update({ message, enabled: true });
    return existing;
  }
  return await GoodbyeDB.create({ jid, message, enabled: true });
}

async function delGoodbye(jid = null) {
  return await GoodbyeDB.destroy({ where: { jid } });
}

async function toggleGoodbye(jid, enabled) {
  const existing = await GoodbyeDB.findOne({ where: { jid } });
  if (existing) {
    await existing.update({ enabled });
    return existing;
  }
  return false;
}

async function getFilter(jid = null, trigger = null) {
  const { Op } = require("sequelize");

  if (trigger && jid) {
    return await FilterDB.findOne({
      where: {
        trigger: trigger,
        [Op.or]: [
          { jid: jid, scope: "chat" },
          { jid: null, scope: "global" },
          { jid: null, scope: jid.includes("@g.us") ? "group" : "dm" },
        ],
        enabled: true,
      },
    });
  } else if (jid) {
    return await FilterDB.findAll({
      where: {
        [Op.or]: [
          { jid: jid, scope: "chat" },
          { jid: null, scope: "global" },
          { jid: null, scope: jid.includes("@g.us") ? "group" : "dm" },
        ],
        enabled: true,
      },
    });
  } else {
    return await FilterDB.findAll();
  }
}

const enabledFilters = cachedList(() =>
  FilterDB.findAll({ where: { enabled: true } }),
);

async function setFilter(
  trigger,
  response,
  jid = null,
  scope = "chat",
  createdBy,
  options = {}
) {
  const filterData = {
    trigger,
    response,
    jid: scope === "chat" ? jid : null,
    scope,
    enabled: true,
    caseSensitive: options.caseSensitive || false,
    exactMatch: options.exactMatch || false,
    createdBy,
  };

  const existing = await FilterDB.findOne({
    where: {
      trigger,
      jid: filterData.jid,
      scope,
    },
  });

  try {
    if (existing) {
      await existing.update(filterData);
      return existing;
    }
    return await FilterDB.create(filterData);
  } finally {
    enabledFilters.invalidate();
  }
}

async function delFilter(trigger, jid = null, scope = "chat") {
  try {
    return await FilterDB.destroy({
      where: {
        trigger,
        jid: scope === "chat" ? jid : null,
        scope,
      },
    });
  } finally {
    enabledFilters.invalidate();
  }
}

async function toggleFilter(trigger, jid = null, scope = "chat", enabled) {
  const filter = await FilterDB.findOne({
    where: {
      trigger,
      jid: scope === "chat" ? jid : null,
      scope,
    },
  });

  if (filter) {
    await filter.update({ enabled: enabled === undefined ? !filter.enabled : enabled });
    enabledFilters.invalidate();
    return filter;
  }
  return false;
}

async function getFiltersByScope(scope, jid = null) {
  const whereCondition = { scope, enabled: true };
  if (scope === "chat" && jid) {
    whereCondition.jid = jid;
  } else if (scope !== "chat") {
    whereCondition.jid = null;
  }

  return await FilterDB.findAll({ where: whereCondition });
}

async function checkFilterMatch(text, jid) {
  if (!text || !jid || jid === "status@broadcast" || jid.endsWith("@newsletter")) return null;

  const dmOrGroup = jid.endsWith("@g.us") ? "group" : "dm";
  const filters = (await enabledFilters()).filter(
    (f) =>
      (f.scope === "chat" && f.jid === jid) ||
      (f.jid === null && (f.scope === "global" || f.scope === dmOrGroup)),
  );

  for (const filter of filters) {
    const trigger = filter.caseSensitive
      ? filter.trigger
      : filter.trigger.toLowerCase();
    const textToCheck = filter.caseSensitive ? text : text.toLowerCase();

    let isMatch = false;

    if (filter.exactMatch) {
      isMatch = textToCheck === trigger;
    } else {
      isMatch = textToCheck.includes(trigger);
    }

    if (isMatch) {
      return filter;
    }
  }

  return null;
}

const antilinkConfig = {
  get: getAntilinkConfig,
  set: setAntilinkConfig,
  update: updateAntilinkConfig,
  delete: deleteAntilinkConfig,
  reset: resetAntilinkConfig,
  parsePattern: parseAntilinkPattern,
  checkAllowed: checkLinkAllowed,
};
const antiStatusMention = groupSettingStore(AntiStatusMentionDB);
const antiword = groupSettingStore(AntiwordConfigDB);
const oldAntiword = {
  get: getAntiWord,
  delete: delAntiWord,
};
const antifake = {
  set: setAntifake,
  get: getAntifake,
  delete: delAntifake,
  reset: resetAntifake,
};
const antipromote = {
  set: setAntiPromote,
  get: getAntiPromote,
  delete: delAntiPromote,
  reset: resetAntiPromote,
};
const antidemote = {
  set: setAntiDemote,
  get: getAntiDemote,
  delete: delAntiDemote,
  reset: resetAntiDemote,
};
const antispam = {
  set: setAntiSpam,
  get: getAntiSpam,
  delete: delAntiSpam,
  reset: resetAntiSpam,
};
const antibot = {
  set: setAntiBot,
  get: getAntiBot,
  delete: delAntiBot,
  reset: resetAntiBot,
};
const pdm = { set: setPdm, get: getPdm, delete: delPdm, reset: resetPdm };
const welcome = {
  set: setWelcome,
  get: getWelcome,
  delete: delWelcome,
  toggle: toggleWelcome,
};
const goodbye = {
  set: setGoodbye,
  get: getGoodbye,
  delete: delGoodbye,
  toggle: toggleGoodbye,
};
const filter = {
  set: setFilter,
  get: getFilter,
  delete: delFilter,
  toggle: toggleFilter,
  getByScope: getFiltersByScope,
  checkMatch: checkFilterMatch,
};

module.exports = {
  getWarn,
  setWarn,
  resetWarn,
  getWarnCount,
  decrementWarn,
  getAllWarns,
  antilinkConfig,
  antiStatusMention,
  antiword,
  oldAntiword,
  antifake,
  antipromote,
  antidemote,
  antispam,
  antibot,
  pdm,
  welcome,
  goodbye,
  filter,
};
