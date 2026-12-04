// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { commands, Module } = require("../main");
const { VERSION } = require("../config");
const config = require("../config");
const { helpPrefix, commandName } = require("../core/plugins/registry");
const os = require("os");
const path = require("path");
const fs = require("fs");
const { saveMedia, loadMedia, mediaRef, MAX_MEDIA_BYTES } = require("../core/db/models/media");
const { bytesToSize } = require("./utils/misc");
const { setVar } = require("./manage");
const { getTotalUserCount } = require("../core/store");
const { parseAliveMessage, sendAliveMessage } = require("./utils/alive-parser");
const { getString } = require("./utils/lang");
const Lang = getString("commands");
const category = (use) => Lang[`CAT_${use.toUpperCase()}`] || use;


const formatUsage = (name, usage) => {
  const p = helpPrefix();
  const text = usage.replaceAll("{p}", p).replace(/^\./gm, p);
  if (/^[.{]/.test(usage.trim())) return text;
  return text.toLowerCase().startsWith(`${name} `) ? `${p}${text}` : `${p}${name} ${text}`;
};

const retrieveCommandDetails = (name) => {
  const foundCommand = commands.find(
    (cmd) => cmd.pattern && commandName(cmd) === name.toLowerCase()
  );
  if (!foundCommand) return null;
  return {
    name: name.toLowerCase(),
    ...foundCommand,
    adminOnly: foundCommand.adminOnly,
  };
};

Module(
  {
    pattern: "info ?(.*)",
    desc: Lang.INFO_DESC,
  },
  async (message, args) => {
    const requested = args[1]?.trim();
    if (!requested) {
      return await message.sendReply(
        Lang.INFO_NEED.format(helpPrefix())
      );
    }

    const commandDetails = retrieveCommandDetails(requested);
    if (!commandDetails) {
      return await message.sendReply(
        Lang.INFO_NOT_FOUND.format(requested)
      );
    }

    let infoMessage = Lang.INFO_HEADER;
    infoMessage += Lang.INFO_COMMAND.format(commandDetails.name);
    infoMessage += Lang.INFO_DESCRIPTION.format(commandDetails.desc || Lang.NA);
    infoMessage += Lang.INFO_OWNER.format(
      commandDetails.fromMe
        ? Lang.YES
        : commandDetails.adminOnly
          ? Lang.INFO_OWNER_OR_ADMINS.replaceAll("{p}", helpPrefix())
          : Lang.NO
    );
    if (commandDetails.use) infoMessage += Lang.INFO_TYPE.format(category(commandDetails.use));
    if (commandDetails.usage)
      infoMessage += Lang.INFO_USAGE.format(formatUsage(commandDetails.name, commandDetails.usage));
    if (commandDetails.warn)
      infoMessage += Lang.INFO_WARNING.format(commandDetails.warn);

    await message.sendReply(infoMessage);
  }
);

Module(
  {
    pattern: "list ?(.*)",
    excludeFromCommands: true,
  },
  async (message, args) => {
    const availableCommands = commands.filter(
      (cmd) => !cmd.excludeFromCommands && cmd.pattern
    );
    const totalCommandCount = availableCommands.length;

    const categorizedCommands = {};
    availableCommands.forEach((cmd) => {
      const category = cmd.use || "general";
      if (!categorizedCommands[category]) {
        categorizedCommands[category] = [];
      }
      const name = commandName(cmd);
      if (name) {
        categorizedCommands[category].push({
          name,
          desc: cmd.desc,
          usage: cmd.usage,
          warn: cmd.warn,
        });
      }
    });

    let responseMessage = Lang.LIST_TOTAL.format(totalCommandCount);
    const handlerPrefix = helpPrefix();

    for (const use in categorizedCommands) {
      responseMessage += Lang.LIST_CATEGORY.format(category(use).toUpperCase());
      categorizedCommands[use].forEach((cmd) => {
        responseMessage += `• \`${handlerPrefix}${cmd.name}\`\n`;
        if (cmd.desc) responseMessage += Lang.LIST_DESC.format(cmd.desc);
        if (cmd.usage) responseMessage += Lang.LIST_USAGE.format(formatUsage(cmd.name, cmd.usage));
        if (cmd.warn) responseMessage += Lang.LIST_WARNING.format(cmd.warn);
        responseMessage += "\n";
      });
    }
    await message.sendReply(responseMessage);
  }
);

async function parseAlive(message, aliveMessage) {
  if (!aliveMessage) {
    const defaultAliveMessage = Lang.DEFAULT_ALIVE;
    return await message.sendReply(defaultAliveMessage);
  }

  if (aliveMessage.includes("$")) {
    const parsedMessage = await parseAliveMessage(aliveMessage, message);
    if (parsedMessage) {
      await sendAliveMessage(message, parsedMessage);
    } else {
      await message.sendReply(aliveMessage);
    }
  } else {
    await message.sendReply(aliveMessage);
  }
}

Module(
  {
    pattern: "alive",
    desc: Lang.ALIVE_DESC,
  },
  async (message, match) => {
    await parseAlive(message, config.ALIVE);
  }
);

Module(
  {
    pattern: "setalive ?(.*)",
    fromMe: true,
    desc: Lang.SETALIVE_DESC,
    usage: Lang.SETALIVE_USAGE,
    excludeFromCommands: true,
  },
  async (message, match) => {
    if (!match[1]) {
      return await message.sendReply(Lang.SETALIVE_SETUP.replaceAll("{p}", helpPrefix()));
    }

    const input = match[1].toLowerCase();

    if (input === "help") {
      const helpText = Lang.SETALIVE_HELP;

      return await message.sendReply(helpText);
    }

    if (input === "get") {
      const current = config.ALIVE;
      if (!current) {
        return await message.sendReply(
          Lang.ALIVE_NONE
        );
      }
      return await message.sendReply(
        Lang.ALIVE_CURRENT.format(current).replaceAll("{p}", helpPrefix())
      );
    }

    if (input === "del" || input === "delete") {
      await setVar("ALIVE", "");
      return await message.sendReply(
        Lang.ALIVE_DELETED
      );
    }

    const aliveMessage = match[1];
    if (aliveMessage.length > 2000) {
      return await message.sendReply(
        Lang.ALIVE_TOO_LONG
      );
    }

    await setVar("ALIVE", aliveMessage);
    return await message.sendReply(
      Lang.ALIVE_SET.format(aliveMessage).replaceAll("{p}", helpPrefix())
    );
  }
);

Module(
  {
    pattern: "menu",
    use: "utility",
    desc: Lang.MENU_DESC,
  },
  async (message, match) => {
    const stars = ["✦", "✯", "✯", "✰", "◬"];
    const star = stars[Math.floor(Math.random() * stars.length)];

    let types = [
      ...new Set(
        commands.filter((e) => e.pattern).map((e) => e.use || "general")
      ),
    ];

    let cmd_obj = {};
    for (const command of commands) {
      let type_det = command.use || "general";
      if (!cmd_obj[type_det]?.length) cmd_obj[type_det] = [];
      let cmd_name = commandName(command);
      if (cmd_name) cmd_obj[type_det].push(cmd_name);
    }

    let final = "";
    let i = 0;
    const handlerPrefix = helpPrefix();
    for (const n of types) {
      for (const x of cmd_obj[n]) {
        i = i + 1;
        const label = category(n);
        const newn = label.charAt(0).toUpperCase() + label.slice(1);
        final += `${
          final.includes(newn) ? "" : "\n\n╭════〘 *_`" + newn + "`_* 〙════⊷❍"
        }\n┃${star}│ _\`${i}.\` ${handlerPrefix}${x.trim()}_${
          cmd_obj[n]?.indexOf(x) === cmd_obj[n]?.length - 1
            ? `\n┃${star}╰─────────────────❍\n╰══════════════════⊷❍`
            : ""
        }`;
      }
    }

    let cmdmenu = final.trim();
    const used = bytesToSize(os.freemem());
    const total = bytesToSize(os.totalmem());
    const totalUsers = await getTotalUserCount();
    const infoParts = config.BOT_INFO.split(";");
    const botName = infoParts[0] || Lang.MY_BOT;
    const botOwner = infoParts[1] || Lang.NA;
    const botVersion = VERSION;
    const imageSetting = infoParts[2] || "default";

    const fill = {
      name: botName,
      star,
      owner: botOwner,
      user: (message.senderName || "").replace(/[\r\n]+/gm, ""),
      mode: config.MODE,
      server: os.platform() === "linux" ? "Linux" : Lang.UNKNOWN_OS,
      used,
      total,
      users: totalUsers,
      version: botVersion,
      commands: cmdmenu,
    };
    const menu = Lang.MENU.replace(/\{(\w+)\}/g, (all, key) => (key in fill ? fill[key] : all));
    try {
      let image;
      const stored = mediaRef(imageSetting);
      if (imageSetting === "default" || stored) {
        if (stored) image = (await loadMedia(stored))?.data;
        image ??= await fs.promises.readFile(path.join(__dirname, "utils", "images", "default.png"));
      } else {
        image = { url: imageSetting };
      }
      await message.client.sendMessage(message.jid, { image, caption: menu });
    } catch (error) {
      console.error("Error sending menu:", error);
      await message.client.sendMessage(message.jid, {
        text: menu,
      });
    }
  }
);
Module(
  {
    pattern: "games ?(.*)",
    desc: Lang.GAMES_DESC,
  },
  async (message, args) => {
    const gameCommands = commands.filter(
      (cmd) => cmd.use === "game" && cmd.pattern
    );
    if (!gameCommands.length) {
      return await message.sendReply(Lang.NO_GAMES);
    }
    const handlerPrefix = helpPrefix();
    let response = Lang.GAMES_HEADER;
    gameCommands.forEach((cmd) => {
      const name = commandName(cmd);
      if (name) {
        response += Lang.INFO_COMMAND.format(handlerPrefix + name);
        response += Lang.INFO_DESCRIPTION.format(cmd.desc || Lang.NA);
        if (cmd.use) response += Lang.INFO_TYPE.format(category(cmd.use));
        if (cmd.usage) response += Lang.INFO_USAGE.format(formatUsage(name, cmd.usage));
        if (cmd.warn) response += Lang.INFO_WARNING.format(cmd.warn);
        response += "\n";
      }
    });
    await message.sendReply(response);
  }
);

Module(
  {
    pattern: "setinfo ?(.*)",
    fromMe: true,
    desc: Lang.SETINFO_DESC,
    use: "settings",
  },
  async (message, match) => {
    const infoText = Lang.SETINFO.replaceAll("{p}", helpPrefix());

    return await message.sendReply(infoText);
  }
);

Module(
  {
    pattern: "setname ?(.*)",
    fromMe: true,
    desc: Lang.SETNAME_DESC,
    use: "settings",
  },
  async (message, match) => {
    const name = match[1]?.trim();
    if (!name)
      return await message.sendReply(Lang.SETNAME_NEED.format(helpPrefix()));
    const parts = config.BOT_INFO.split(";");
    parts[0] = name;
    await setVar("BOT_INFO", parts.join(";"));
    return await message.sendReply(
      Lang.SETNAME_DONE.format(name)
    );
  }
);

Module(
  {
    pattern: "setowner ?(.*)",
    fromMe: true,
    desc: Lang.SETOWNER_DESC,
    use: "settings",
  },
  async (message, match) => {
    const owner = match[1]?.trim();
    if (!owner)
      return await message.sendReply(Lang.SETOWNER_NEED.format(helpPrefix()));
    const parts = config.BOT_INFO.split(";");
    parts[1] = owner;
    await setVar("BOT_INFO", parts.join(";"));
    return await message.sendReply(
      Lang.SETOWNER_DONE.format(owner)
    );
  }
);

Module(
  {
    pattern: "setimage",
    fromMe: true,
    desc: Lang.SETIMAGE_DESC,
    use: "settings",
  },
  async (message) => {
    const reply = message.reply_message;
    if (!reply?.image) return await message.sendReply(Lang.SETIMAGE_NEED.format(helpPrefix()));

    const file = await reply.download();
    try {
      if ((await fs.promises.stat(file)).size > MAX_MEDIA_BYTES) {
        return await message.sendReply(Lang.SETIMAGE_TOO_LARGE);
      }
      const ref = await saveMedia("bot-image", await fs.promises.readFile(file), reply.mimetype || "image/jpeg");
      const parts = config.BOT_INFO.split(";");
      parts[2] = ref;
      await setVar("BOT_INFO", parts.join(";"));
      return await message.sendReply(Lang.SETIMAGE_DONE);
    } finally {
      await fs.promises.unlink(file).catch((error) => console.error("Failed to delete bot image download:", error.message));
    }
  }
);
Module(
  {
    pattern: "testalive",
    fromMe: true,
    desc: Lang.TESTALIVE_DESC,
    usage: ".testalive",
    use: "utility",
  },
  async (message, match) => {
    const aliveMessage = config.ALIVE;

    if (!aliveMessage) {
      return await message.sendReply(
        Lang.TEST_DEFAULT
      );
    }

    await message.sendReply(Lang.TESTING);
    await parseAlive(message, aliveMessage);
  }
);

Module(
  {
    pattern: "mem",
    fromMe: true,
    desc: Lang.MEM_DESC,
    use: "system",
  },
  async (message) => {
    const mb = (n) => (n / 1024 / 1024).toFixed(1) + " MB";
    const m = process.memoryUsage();
    const { CustomAuthState } = require("../core/auth");
    const sessions = Object.entries(CustomAuthState.getStats())
      .map(([, s], i) => `  session ${i + 1}: ${s.keys} keys, ${s.pendingWrites} pending`)
      .join("\n");
    const handles =
      typeof process._getActiveHandles === "function"
        ? process._getActiveHandles().length
        : "n/a";
    await message.sendReply(
      "```" +
        `rss        : ${mb(m.rss)}\n` +
        `heap used  : ${mb(m.heapUsed)} / ${mb(m.heapTotal)}\n` +
        `external   : ${mb(m.external)}\n` +
        `buffers    : ${mb(m.arrayBuffers)}\n` +
        `uptime     : ${Math.round(process.uptime() / 60)} min\n` +
        `handles    : ${handles}\n` +
        `sessions   :\n${sessions || "  none"}` +
        "```",
    );
  },
);
