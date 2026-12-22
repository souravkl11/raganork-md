// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../config");
const { GroupUpdate } = require("./constructors");
require("./string-format");
const { commands } = require("./plugins/registry");
const { loadAll } = require("./plugins/loader");
const { handle } = require("./pipeline");
const { normalize } = require("./pipeline/normalize");
const { dispatch } = require("./pipeline/dispatcher");
const { ownerTarget } = require("./identity");

const ready = loadAll();
ready.catch((error) => {
  console.error("Failed to load plugins:", error);
});

const handler = async (message, client) => {
  await ready;
  await handle(message, client);
};

// offline catch-up skips the middleware and only reaches plugins marked `offline`
const handleOffline = async (message, client) => {
  await ready;
  const env = normalize({ messages: [message] }, client);
  if (env) dispatch({ ...env, offline: true });
};

const groupUpdate = async (client, update) => {
  await ready;
  for (const cmd of commands.filter((cmd) => cmd.on === "group-update")) {
    if (config.BLOCK_CHAT.includes(update.id) || !update.action) return;
    const processor = new GroupUpdate(client, update);
    try {
      await cmd.function(processor);
    } catch (error) {
      const reason = String(error?.message || error);
      if (
        ["connect", "rate", "Connect", "Timed", "auth", "forb", "busy"].some(
          (e) => reason.includes(e),
        )
      )
        continue;
      if (config.NOLOG === "true") continue;
      console.error(
        `[GroupUpdate] Error in handler for ${update.id}:`,
        reason,
      );
    }
  }
};

const startEvent = async (client) => {
  await ready;
  const startCommands = commands.filter((cmd) => cmd.on === "start");
  if (startCommands.length === 0) return;
  const executeStartCommand = async (cmd, index) => {
    const timeout = new Promise((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(`Start event #${index + 1} timed out after 30 seconds`),
          ),
        30000,
      ),
    );

    try {
      await Promise.race([cmd.function(client), timeout]);
    } catch (error) {
      if (
        ["connect", "rate", "Connect", "Timed", "auth", "forb", "busy"].some(
          (e) => error.message.includes(e),
        )
      )
        return;
      if (config.NOLOG === "true") return;
      console.error(
        `[StartEvent] Error in handler #${index + 1}:`,
        error.message,
      );
      try {
        await client.sendMessage(
          ownerTarget(client),
          {
            text: `\`\`\`START EVENT ERROR (Handler #${index + 1}):\n\n${
              error.message
            }\`\`\``,
          },
        );
      } catch {}
    }
  };

  Promise.allSettled(
    startCommands.map((cmd, index) => executeStartCommand(cmd, index)),
  );
};

module.exports = { handleOffline, handler, groupUpdate, startEvent, ready };
