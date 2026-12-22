// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Module } = require("../main");
const {
  isAdmin,
  kickMember,
  antilinkConfig,
  antiStatusMention,
  antiword,
  oldAntiword,
  antibot,
  antispam,
  antipromote,
  antidemote,
  pdm,
  setWarn,
  getWarn,
  resetWarn,
  linkDetector,
  groupAdminGuard,
} = require("./utils");
const config = require("../config");
const context = require("../core/context");
const { botIds } = require("../core/identity");
const { helpPrefix } = require("../core/plugins/registry");
const badWords = require("./utils/badwords");
const { containsDisallowedWords, listOf } = require("./manage");
const { debugOn } = require("../core/helpers");
const { getGroupName } = require("../core/store");
const { getString } = require("./utils/lang");
const Lang = getString("group_protect");

const groupName = async (m) => (await getGroupName(m.client, m.jid)) || m.jid.split("@")[0];

Module(
  {
    pattern: "antibot ?(.*)",
    adminOnly: true,
    fromMe: false,
    desc: Lang.DETECTS_OTHER_BOTS_MESSAGES_AND,
    use: "group",
  },
  async (message, match) => {
    if (await groupAdminGuard(message)) {
      match[1] = match[1] ? match[1].toLowerCase() : "";
      var db = await antibot.get();
      const jids = [];
      db.map((data) => {
        jids.push(data.jid);
      });
      if (match[1] === "on") {
        if (!(await isAdmin(message)))
          return await message.sendReply(Lang.IM_NOT_AN_ADMIN);
        await antibot.set(message.jid);
      }
      if (match[1] === "off") {
        await antibot.delete(message.jid);
      }
      if (match[1] !== "on" && match[1] !== "off") {
        var status = jids.includes(message.jid) ? "on" : "off";
        const subject = await groupName(message);
        return await message.sendReply(
          Lang.ANTIBOT_MENU_OF_ANTIBOT_IS.format(subject, status).replaceAll("{p}", helpPrefix())
        );
      }
      await message.sendReply(
        match[1] === "on" ? Lang.ANTIBOT_ACTIVATED : Lang.ANTIBOT_TURNED_OFF
      );
    }
  }
);

Module(
  {
    pattern: "antispam ?(.*)",
    adminOnly: true,
    fromMe: false,
    desc: Lang.DETECTS_SPAM_MESSAGES_AND_KICKS,
    use: "group",
  },
  async (message, match) => {
    if (await groupAdminGuard(message)) {
      match[1] = match[1] ? match[1].toLowerCase() : "";
      var db = await antispam.get();
      const jids = [];
      db.map((data) => {
        jids.push(data.jid);
      });
      if (match[1] === "on") {
        if (!(await isAdmin(message)))
          return await message.sendReply(Lang.IM_NOT_AN_ADMIN);
        await antispam.set(message.jid);
      }
      if (match[1] === "off") {
        await antispam.delete(message.jid);
      }
      if (match[1] !== "on" && match[1] !== "off") {
        var status = jids.includes(message.jid) ? "on" : "off";
        const subject = await groupName(message);
        return await message.sendReply(
          Lang.ANTI_SPAM_MENU_OF_ANTISPAM.format(subject, status).replaceAll("{p}", helpPrefix())
        );
      }
      await message.sendReply(
        match[1] === "on" ? Lang.ANTISPAM_ACTIVATED : Lang.ANTISPAM_TURNED_OFF
      );
    }
  }
);

Module(
  {
    pattern: "pdm ?(.*)",
    adminOnly: true,
    fromMe: false,
    desc: Lang.DETECTS_PROMOTE_DEMOTE_AND_SENDS,
    use: "group",
  },
  async (message, match) => {
    if (await groupAdminGuard(message)) {
      match[1] = match[1] ? match[1].toLowerCase() : "";
      var db = await pdm.get();
      const jids = [];
      db.map((data) => {
        jids.push(data.jid);
      });
      if (match[1] === "on") {
        await pdm.set(message.jid);
      }
      if (match[1] === "off") {
        await pdm.delete(message.jid);
      }
      if (match[1] !== "on" && match[1] !== "off") {
        var status = jids.includes(message.jid) ? "on" : "off";
        const subject = await groupName(message);
        return await message.sendReply(
          Lang.PROMOTE_DEMOTE_ALERT_MESSAGE_MENU.format(subject, status).replaceAll("{p}", helpPrefix())
        );
      }
      await message.sendReply(
        match[1] === "on" ? Lang.PDM_ACTIVATED : Lang.PDM_TURNED_OFF
      );
    }
  }
);

Module(
  {
    pattern: "antidemote ?(.*)",
    fromMe: true,
    desc: Lang.DETECTS_DEMOTE_AND_AUTOMATICALLY_PROMOTES,
    use: "group",
  },
  async (message, match) => {
    if (!(await groupAdminGuard(message, { ownerOnly: true }))) return;
    match[1] = match[1] ? match[1].toLowerCase() : "";
    var db = await antidemote.get();
    const jids = [];
    db.map((data) => {
      jids.push(data.jid);
    });
    if (match[1] === "on") {
      await antidemote.set(message.jid);
    }
    if (match[1] === "off") {
      await antidemote.delete(message.jid);
    }
    if (match[1] !== "on" && match[1] !== "off") {
      var status = jids.includes(message.jid) ? "on" : "off";
      const subject = await groupName(message);
      return await message.sendReply(
        Lang.ANTI_DEMOTE_MENU_OF_THIS.format(subject, status).replaceAll("{p}", helpPrefix())
      );
    }
    await message.sendReply(
      match[1] === "on" ? Lang.ANTIDEMOTE_ACTIVATED : Lang.ANTIDEMOTE_TURNED_OFF
    );
  }
);

Module(
  {
    pattern: "antipromote ?(.*)",
    fromMe: true,
    desc: Lang.DETECTS_PROMOTE_AND_AUTOMATICALLY_DEMOTES,
    use: "group",
  },
  async (message, match) => {
    if (!(await groupAdminGuard(message, { ownerOnly: true }))) return;
    match[1] = match[1] ? match[1].toLowerCase() : "";
    var db = await antipromote.get();
    const jids = [];
    db.map((data) => {
      jids.push(data.jid);
    });
    if (match[1] === "on") {
      await antipromote.set(message.jid);
    }
    if (match[1] === "off") {
      await antipromote.delete(message.jid);
    }
    if (match[1] !== "on" && match[1] !== "off") {
      var status = jids.includes(message.jid) ? "on" : "off";
      const subject = await groupName(message);
      return await message.sendReply(
        Lang.ANTI_PROMOTE_MENU_OF_THIS.format(subject, status).replaceAll("{p}", helpPrefix())
      );
    }
    await message.sendReply(
      match[1] === "on"
        ? Lang.ANTIPROMOTE_ACTIVATED
        : Lang.ANTIPROMOTE_TURNED_OFF
    );
  }
);

Module(
  {
    pattern: "antilink ?(.*)",
    adminOnly: true,
    fromMe: false,
    desc: Lang.ADVANCED_ANTILINK_SYSTEM_WITH_WARN,
    use: "group",
  },
  async (message, match) => {
    if (!(await groupAdminGuard(message))) return;

    const [, word, text] = (match[1] || "").trim().match(/^(\S*)\s*([\s\S]*)$/);
    const command = word.toLowerCase();
    const value = text.toLowerCase();

    let settings = await antilinkConfig.get(message.jid);

    try {
      switch (command) {
        case "on":
        case "enable":
          if (!(await isAdmin(message))) {
            return await message.sendReply(Lang.IM_NOT_AN_ADMIN);
          }

          if (!settings) {
            settings = await antilinkConfig.set(message.jid, {
              mode: "delete",
              enabled: true,
              updatedBy: message.sender,
            });
          } else {
            settings = await antilinkConfig.update(message.jid, {
              enabled: true,
              updatedBy: message.sender,
            });
          }

          return await message.sendReply(
            Lang.ANTILINK_ENABLED_MODE_TYPE_USE.format(settings.mode.toUpperCase(), settings.isWhitelist ? Lang.WHITELIST_UPPER : Lang.BLACKLIST_UPPER).replaceAll("{p}", helpPrefix())
          );

        case "off":
        case "disable":
          if (settings) {
            await antilinkConfig.update(message.jid, {
              enabled: false,
              updatedBy: message.sender,
            });
          }

          return await message.sendReply(Lang.ANTILINK_DISABLED);

        case "mode":
          if (!value || !["warn", "kick", "delete"].includes(value)) {
            return await message.sendReply(
              Lang.INVALID_MODE_AVAILABLE_MODES_WARN.replaceAll("{p}", helpPrefix())
            );
          }

          if (!(await isAdmin(message))) {
            return await message.sendReply(Lang.IM_NOT_AN_ADMIN);
          }

          if (!settings) {
            settings = await antilinkConfig.set(message.jid, {
              mode: value,
              enabled: true,
              updatedBy: message.sender,
            });
          } else {
            settings = await antilinkConfig.update(message.jid, {
              mode: value,
              updatedBy: message.sender,
            });
          }

          return await message.sendReply(
            Lang.ANTILINK_MODE_SET_TO.format(value.toUpperCase(), value === "warn"
                  ? Lang.USERS_WILL_BE_WARNED_FOR
                  : value === "kick"
                  ? Lang.USERS_WILL_BE_KICKED_FOR
                  : Lang.LINKS_WILL_BE_DELETED_WITHOUT)
          );

        case "allow":
        case "whitelist":
          if (!value) {
            return await message.sendReply(
              Lang.ADD_DOMAINS_TO_WHITELIST_USAGE.format(settings?.allowedLinks || "gist,instagram,youtu").replaceAll("{p}", helpPrefix())
            );
          }

          const allowedDomains = value
            .split(",")
            .map((d) => d.trim())
            .filter((d) => d);

          if (!settings) {
            settings = await antilinkConfig.set(message.jid, {
              allowedLinks: allowedDomains.join(","),
              isWhitelist: true,
              enabled: true,
              updatedBy: message.sender,
            });
          } else {
            settings = await antilinkConfig.update(message.jid, {
              allowedLinks: allowedDomains.join(","),
              isWhitelist: true,
              updatedBy: message.sender,
            });
          }

          return await message.sendReply(
            Lang.ALLOWED_LINKS_UPDATED_WHITELIST_MODE.format(allowedDomains.join(", "))
          );

        case "block":
        case "blacklist":
          if (!value) {
            return await message.sendReply(
              Lang.ADD_DOMAINS_TO_BLACKLIST_USAGE.format(settings?.blockedLinks || Lang.NONE).replaceAll("{p}", helpPrefix())
            );
          }

          const blockedDomains = value
            .split(",")
            .map((d) => d.trim())
            .filter((d) => d);

          if (!settings) {
            settings = await antilinkConfig.set(message.jid, {
              blockedLinks: blockedDomains.join(","),
              isWhitelist: false,
              enabled: true,
              updatedBy: message.sender,
            });
          } else {
            settings = await antilinkConfig.update(message.jid, {
              blockedLinks: blockedDomains.join(","),
              isWhitelist: false,
              updatedBy: message.sender,
            });
          }

          return await message.sendReply(
            Lang.BLOCKED_LINKS_UPDATED_BLACKLIST_MODE.format(blockedDomains.join(", "))
          );

        case "message":
        case "msg":
          if (!value) {
            return await message.sendReply(
              Lang.SET_CUSTOM_WARNING_MESSAGE_USAGE.format(settings?.customMessage || Lang.DEFAULT_MESSAGE).replaceAll("{p}", helpPrefix())
            );
          }

          if (!settings) {
            settings = await antilinkConfig.set(message.jid, {
              customMessage: text,
              enabled: true,
              updatedBy: message.sender,
            });
          } else {
            settings = await antilinkConfig.update(message.jid, {
              customMessage: text,
              updatedBy: message.sender,
            });
          }

          return await message.sendReply(
            Lang.CUSTOM_MESSAGE_SET_MESSAGE.format(text)
          );

        case "reset":
          if (settings) {
            await antilinkConfig.delete(message.jid);
          }
          return await message.sendReply(
            Lang.ANTILINK_SETTINGS_RESET_TO_DEFAULT
          );

        case "help":
          return await message.sendReply(
            Lang.ANTILINK_SYSTEM_HELP_BASIC_COMMANDS.replaceAll("{p}", helpPrefix())
          );

        case "status":
        default:
          if (!settings) {
            settings = {
              enabled: false,
              mode: "delete",
              allowedLinks: "gist,instagram,youtu",
              blockedLinks: null,
              isWhitelist: true,
              customMessage: null,
            };
          }

          const subject = await groupName(message);

          return await message.sendReply(
            Lang.ANTILINK_STATUS_STATUS_MODE_TYPE.format(subject, settings.enabled ? Lang.ENABLED : Lang.DISABLED, settings.mode?.toUpperCase() || Lang.MODE_DELETE, settings.isWhitelist ? Lang.WHITELIST : Lang.BLACKLIST, settings.isWhitelist ? Lang.ALLOWED_WORD : Lang.BLOCKED_WORD, settings.isWhitelist
                  ? settings.allowedLinks || "gist,instagram,youtu"
                  : settings.blockedLinks || Lang.NONE, settings.customMessage || Lang.DEFAULT).replaceAll("{p}", helpPrefix())
          );
      }
    } catch (error) {
      console.error("Antilink error:", error);
      return await message.sendReply(
        Lang.AN_ERROR_OCCURRED_WHILE_UPDATING
      );
    }
  }
);

const STATUS_ACTIONS = {
  delete: Lang.ACTION_DELETE,
  warn: Lang.DELETE_THE_STATUS_AND_WARN,
  kick: Lang.ACTION_KICK,
};
// "both": rows saved before warn existed
const statusAction = (action) => (action === "both" ? "kick" : STATUS_ACTIONS[action] ? action : "delete");

const STATUS_KINDS = {
  mention: {
    field: "enabled",
    label: Lang.STATUS_MENTIONS,
    defaultReply: Lang.USER_MENTIONING_THIS_GROUP_IN,
    warnReason: Lang.MENTIONING_THE_GROUP_IN_A,
    detect: (message) => Boolean(message.data?.message?.groupStatusMentionMessage),
    // a mention is an ordinary group message
    remove: (message) => message.client.sendMessage(message.jid, { delete: message.data.key }),
  },
  post: {
    field: "postEnabled",
    label: Lang.GROUP_STATUS_POSTS,
    defaultReply: Lang.USER_POSTING_STATUSES_IN_THIS,
    warnReason: Lang.POSTING_A_STATUS_IN_THE,
    detect: (message) => {
      const { message: m, isGroupStatus, statusKind } = message.data || {};
      return Boolean(isGroupStatus || statusKind === "group" || m?.groupStatusMessageV2 || m?.groupStatusMessage);
    },
    remove: (message) => message.revokeGroupStatus(message.data.key),
  },
};

const onOff = (value) => (value ? Lang.ON : Lang.OFF);
const statusSummary = (conf) =>
  Lang.STATUS_SUMMARY.format(
    onOff(conf.enabled),
    onOff(conf.postEnabled),
    STATUS_ACTIONS[statusAction(conf.action)],
    onOff(conf.replyEnabled),
    conf.customMessage || Lang.DEFAULT
  );

Module(
  {
    pattern: "antistatus(?: |$)(.*)",
    adminOnly: true,
    fromMe: false,
    desc: Lang.DELETES_STATUSES_THAT_MENTION_THIS,
    use: "group",
  },
  async (message, match) => {
    if (!(await groupAdminGuard(message))) return;

    const input = (match[1] || "").trim();
    let [command = "", ...rest] = input.split(/\s+/);
    command = command.toLowerCase();
    const value = rest.join(" ").trim();
    const name = `${helpPrefix()}antistatus`;
    const by = { updatedBy: message.sender };
    const needBotAdmin = async () => {
      if (await isAdmin(message)) return false;
      await message.sendReply(Lang.IM_NOT_AN_ADMIN);
      return true;
    };

    let conf = await antiStatusMention.get(message.jid);
    // the model defaults mention on, so a first write must say off
    const base = () => (conf ? {} : { enabled: false, postEnabled: false });

    try {
      switch (command) {
        case "on":
        case "off": {
          const on = command === "on";
          if (on && (await needBotAdmin())) return;
          conf = await antiStatusMention.set(message.jid, { enabled: on, postEnabled: on, ...by });
          return await message.sendReply(
            Lang.ANTI_STATUS_TURNED.format(on ? "✅" : "❌", command.toUpperCase(), statusSummary(conf), (on ? Lang.USE_HELP_FOR_MORE_OPTIONS.format(name) : ""))
          );
        }

        case "mention":
        case "post": {
          const kind = STATUS_KINDS[command];
          const toggle = value.toLowerCase();
          if (toggle !== "on" && toggle !== "off") {
            return await message.sendReply(
              Lang.USAGE_ON_OFF_CURRENTLY.format(name, command, conf?.[kind.field] ? Lang.ON_LOWER : Lang.OFF_LOWER)
            );
          }
          if (toggle === "on" && (await needBotAdmin())) return;
          conf = await antiStatusMention.set(message.jid, { ...base(), [kind.field]: toggle === "on", ...by });
          return await message.sendReply(
            Lang.TURNED.format(kind.label, toggle === "on" ? Lang.ON_UPPER : Lang.OFF_UPPER, statusSummary(conf))
          );
        }

        case "action":
        case "mode": {
          const action = value.toLowerCase();
          if (!STATUS_ACTIONS[action]) {
            return await message.sendReply(
              Lang.CHOOSE_WHAT_HAPPENS_TO_THE.format(name)
            );
          }
          if (await needBotAdmin()) return;
          conf = await antiStatusMention.set(message.jid, { ...base(), action, ...by });
          return await message.sendReply(
            Lang.ACTION_SET_TO_WILL.format(action.toUpperCase(), STATUS_ACTIONS[action], (!conf.enabled && !conf.postEnabled ? Lang.ANTI_STATUS_IS_STILL_OFF.format(name) : ""))
          );
        }

        case "reply": {
          const toggle = value.toLowerCase();
          if (toggle !== "on" && toggle !== "off") {
            return await message.sendReply(
              Lang.SEND_A_MESSAGE_IN_THE.format(name, conf?.replyEnabled ? Lang.ON_LOWER : Lang.OFF_LOWER)
            );
          }
          conf = await antiStatusMention.set(message.jid, { ...base(), replyEnabled: toggle === "on", ...by });
          return await message.sendReply(Lang.REPLY_TURNED.format(toggle === "on" ? Lang.ON_UPPER : Lang.OFF_UPPER));
        }

        case "message":
        case "msg": {
          if (!value) {
            return await message.sendReply(
              Lang.SET_THE_REPLY_SENT_AFTER.format(name, name, conf?.customMessage || Lang.DEFAULT)
            );
          }
          if (["reset", "default"].includes(value.toLowerCase())) {
            await antiStatusMention.set(message.jid, { ...base(), customMessage: null, ...by });
            return await message.sendReply(Lang.REPLY_TEXT_RESET_TO_THE);
          }
          conf = await antiStatusMention.set(message.jid, {
            ...base(),
            customMessage: value,
            replyEnabled: true,
            ...by,
          });
          return await message.sendReply(
            Lang.REPLY_TEXT_SET_AND_REPLY.format(value)
          );
        }

        case "reset":
          if (conf) await antiStatusMention.delete(message.jid);
          return await message.sendReply(Lang.ANTI_STATUS_SETTINGS_RESET);

        case "help":
          return await message.sendReply(
            Lang.ANTI_STATUS_HELP_ACTS_ON.format(name, name, name, name, name, name, name, name, name)
          );

        case "status":
        default: {
          const subject = await groupName(message);
          const shown = conf || { enabled: false, postEnabled: false, action: "delete", replyEnabled: false };
          return await message.sendReply(
            Lang.ANTI_STATUS_USE_HELP_FOR.format(subject, statusSummary(shown), name)
          );
        }
      }
    } catch (error) {
      console.error("Anti status error:", error);
      return await message.sendReply(Lang.AN_ERROR_OCCURRED_WHILE_UPDATING_2);
    }
  }
);

const handledStatuses = new Set();

Module(
  {
    on: "message",
    fromMe: false,
  },
  async (message) => {
    if (!message.isGroup || message.fromMe) return;
    const kind = Object.values(STATUS_KINDS).find((k) => k.detect(message));
    if (!kind) return;

    const conf = await antiStatusMention.get(message.jid);
    if (!conf || !conf[kind.field]) return;

    const poster = message.sender;
    if (!poster) return;
    // exempt on purpose; said out loud under DEBUG since a silent skip looks like a bug
    const exempt = message.fromOwner ? Lang.OWNER_SUDO : (await isAdmin(message, poster)) ? Lang.GROUP_ADMIN : null;
    if (exempt) {
      if (debugOn()) console.log(`[antistatus] skipped ${poster} in ${message.jid}: ${exempt} is exempt`);
      return;
    }
    if (!(await isAdmin(message))) {
      console.warn(`[antistatus] not an admin in ${message.jid}, cannot act`);
      return;
    }

    const handledKey = `${message.jid}:${message.id}`;
    if (handledStatuses.has(handledKey)) return;
    handledStatuses.add(handledKey);
    if (handledStatuses.size > 500) handledStatuses.delete(handledStatuses.values().next().value);

    try {
      await kind.remove(message);
    } catch (error) {
      console.error("Anti status delete error:", error);
    }

    const number = poster.split("@")[0].split(":")[0];
    const notice = (conf.customMessage || kind.defaultReply).replace(/@user/gi, `@${number}`);
    const action = statusAction(conf.action);
    if (action === "warn") {
      return await warnMember(message, poster, kind.warnReason, notice);
    }
    if (action === "kick" && !(await kickMember(message.client, message.jid, poster))) {
      console.error("Anti status kick failed", message.jid, poster);
    }
    if (conf.replyEnabled) {
      await message.sendMessage(notice, "text", { mentions: [poster] });
    }
  }
);

const antiwordMigrations = new Map();

async function migrateAntiword(jid) {
  const setting = await antiword.get(jid);
  if (setting) return setting;

  const warn = listOf(config.ANTIWORD_WARN).includes(jid);
  if (!warn && !(await oldAntiword.get()).some((row) => row.jid === jid)) return null;
  return antiword.set(jid, { enabled: true, mode: warn ? "warn" : "kick" });
}

function getAntiword(jid) {
  const key = `${context.accountId()}:${jid}`;
  if (!antiwordMigrations.has(key)) {
    const pending = migrateAntiword(jid).finally(() => antiwordMigrations.delete(key));
    antiwordMigrations.set(key, pending);
  }
  return antiwordMigrations.get(key);
}

Module(
  {
    pattern: "antiword ?(.*)",
    adminOnly: true,
    fromMe: false,
    desc: Lang.ANTIWORD_DESC,
    use: "group",
  },
  async (message, match) => {
    if (!(await groupAdminGuard(message))) return;
    const setting = await getAntiword(message.jid);
    const input = (match[1] || "").trim().toLowerCase().replace(/\s+/g, " ");
    const mode = input === "warn on" ? "warn" : input.match(/^mode (kick|warn|delete)$/)?.[1];
    if (input === "off" || input === "warn off") {
      await antiword.set(message.jid, { enabled: false });
      return await message.sendReply(Lang.ANTIWORD_TURNED_OFF);
    }
    if (input === "on" || mode) {
      if (!(await isAdmin(message))) return await message.sendReply(Lang.IM_NOT_AN_ADMIN);
      const updated = await antiword.set(message.jid, mode ? { enabled: true, mode } : { enabled: true });
      return await message.sendReply(Lang.ANTIWORD_ACTIVATED.format(updated.mode));
    }
    const status = setting?.enabled ? setting.mode : Lang.OFF_LOWER;
    const subject = await groupName(message);
    return await message.sendReply(
      Lang.ANTIWORD_MENU_OF_ANTIWORD_IS.format(subject, status).replaceAll("{p}", helpPrefix())
    );
  }
);

async function warnMember(message, usr, reason, notice) {
  const warnLimit = parseInt(config.WARN || 4);
  try {
    await setWarn(message.jid, usr, reason, botIds(message.client).lid);
    const { current, remaining, exceeded } = await getWarn(
      message.jid,
      usr,
      warnLimit
    );
    if (exceeded) {
      const kicked = await kickMember(message.client, message.jid, usr);
      if (kicked) await resetWarn(message.jid, usr).catch((error) => console.error("Could not reset warnings:", error.message));
      const reply = kicked ? Lang.ACTION_USER_KICKED_FOR_EXCEEDING : Lang.WARNINGS_ERROR_FAILED_TO_KICK;
      await message.sendMessage(reply.format(notice, current, warnLimit), "text", { mentions: [usr] });
    } else {
      await message.sendMessage(
        Lang.WARNINGS_REMAINING.format(notice, current, warnLimit, remaining, remaining === 1
              ? Lang.NEXT_VIOLATION_WILL_RESULT_IN
              : Lang.MORE_WARNINGS_BEFORE_KICK.format(remaining)),
        "text",
        { mentions: [usr] }
      );
    }
  } catch (error) {
    console.error("Warn error:", error);
    await message.sendMessage(notice, "text", { mentions: [usr] });
  }
}

function protectionText(message) {
  const content = message.data?.message;
  return message.message ||
    content?.imageMessage?.caption ||
    content?.videoMessage?.caption ||
    content?.documentMessage?.caption ||
    content?.documentWithCaptionMessage?.message?.documentMessage?.caption;
}

async function checkAntiword(message) {
  const text = protectionText(message);
  if (!message.isGroup || !text) return false;
  const conf = await getAntiword(message.jid);
  if (!conf?.enabled) return false;

  const setting = (config.ANTI_WORDS || "auto").trim();
  const auto = setting.toLowerCase() === "auto";
  const blocked = containsDisallowedWords(
    text,
    auto ? badWords : setting.split(","),
    { wholeWord: auto }
  );
  if (!blocked) return false;
  if (message.fromOwner || (await isAdmin(message, message.sender))) return false;
  // without admin nothing is enforced, so notices would only spam
  if (!(await isAdmin(message))) return false;

  const notice = Lang.WORD_NOT_ALLOWED;
  if (conf.mode === "warn") {
    await warnMember(message, message.sender, Lang.REASON_WORD, notice);
  } else {
    await message.sendMessage(notice);
    if (conf.mode === "kick" && !(await kickMember(message.client, message.jid, message.sender))) {
      console.error("Antiword kick failed", message.jid, message.sender);
    }
  }
  try {
    await message.client.sendMessage(message.jid, { delete: message.data.key });
  } catch (error) {
    console.error("Antiword delete error:", error);
  }
  return true;
}

async function checkAntilink(message) {
  const foundLinks = linkDetector.detectLinks(protectionText(message));
  if (foundLinks.length === 0) return;

  const antilinkConf = await antilinkConfig.get(message.jid);
  if (!antilinkConf || !antilinkConf.enabled) return;

  const linkBlocked = foundLinks.some(
    (link) => !antilinkConfig.checkAllowed(link, antilinkConf)
  );
  if (!linkBlocked || message.fromOwner || (await isAdmin(message, message.sender))) return;
  if (!(await isAdmin(message))) return;

  const usr = message.sender;
  await message.client.sendMessage(message.jid, {
    delete: message.data.key,
  });
  const customMessage =
    antilinkConf.customMessage ||
    Lang.LINK_DETECTED;

  if (antilinkConf.mode === "delete") {
    await message.sendMessage(customMessage, "text", {
      mentions: [usr],
    });
  } else if (antilinkConf.mode === "warn") {
    await warnMember(message, usr, Lang.REASON_LINK, customMessage);
  } else if (antilinkConf.mode === "kick") {
    const kicked = await kickMember(message.client, message.jid, usr);
    const reply = kicked ? Lang.ACTION_USER_KICKED_FOR_SENDING : Lang.ERROR_FAILED_TO_KICK_USER;
    await message.sendMessage(reply.format(customMessage), "text", { mentions: [usr] });
  }
}

Module(
  {
    on: "text",
    fromMe: false,
  },
  async (message, match) => {
    if (await checkAntiword(message)) return;
    await checkAntilink(message);
  }
);
