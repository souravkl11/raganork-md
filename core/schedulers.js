// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../config");
const context = require("./context");
const events = require("./events");
const lifecycle = require("./lifecycle");
const platform = require("./platform");
const { ownerTarget } = require("./identity");
const cron = require("node-cron");

const {
  automute,
  autounmute,
  timedMutes,
  scheduledMessages,
} = require("./db/models/schedules");
const localPackageJson = require("../package.json");
const { updater } = require("./services/updater");
const { loadMedia } = require("./db/models/media");

const PRESENCE_INTERVAL = 10000;
const UPDATE_INTERVAL = 120000;

const activeTasks = new Map();

const sessions = new Map();

// unbackfilled rows are visible to every session, so only the first one acts on them
function mayHandle(sessionId, row) {
  if (row.accountId != null) return true;
  return sessions.keys().next().value === sessionId;
}

let updateTimer = null;
let updaterNotified = false;
let updateRun = null;
let replacingFiles = false;
let hostDeployStarted = false;
let redeployNotified = false;

const { isNewerVersion } = require("./services/updater");

function destroyTasks(sessionId) {
  const mine = activeTasks.get(sessionId);
  if (!mine) return;
  for (const task of mine) {
    try {
      task.destroy();
    } catch (_) {}
  }
  activeTasks.delete(sessionId);
}

function destroyAllTasks() {
  for (const sessionId of [...activeTasks.keys()]) destroyTasks(sessionId);
}

function trackTask(sessionId, task) {
  if (!activeTasks.has(sessionId)) activeTasks.set(sessionId, []);
  activeTasks.get(sessionId).push(task);
}

async function notifyOwners(text) {
  const sent = new Set();
  for (const { client, session } of sessions.values()) {
    const target = () => ownerTarget(client);
    const owner = session ? context.run(session, target) : target();
    if (sent.has(owner)) continue;
    sent.add(owner);
    try {
      await client.sendMessage(owner, { text });
    } catch (_) {
      sent.delete(owner);
    }
  }
  return sent.size;
}

function startTask(sessionId, expression, run) {
  const task = cron.schedule(expression, run, { scheduled: false });
  trackTask(sessionId, task);
  return new Promise((resolve) => {
    setImmediate(() => {
      // start() would revive a task destroyed in the meantime
      if (activeTasks.get(sessionId)?.includes(task)) task.start();
      resolve();
    });
  });
}

function muteTask(client, jid, row, sessionId, inSession, setting, text) {
  return () =>
    inSession(async () => {
      if (!mayHandle(sessionId, row)) return;
      try {
        await client.groupSettingUpdate(jid, setting);
        await client.sendMessage(jid, { text: text() });
      } catch (error) {
        console.error(`Error in ${setting === "announcement" ? "automute" : "autounmute"} task for ${jid}:`, error);
      }
    });
}

const UNMUTE_RETRY_MS = 60 * 1000;
const CONNECTION_LOST = [408, 428];

function scheduleUnmute(client, row, sessionId, inSession) {
  if (!mayHandle(sessionId, row)) return;
  const jid = row.chat;
  const unmute = async () => {
    try {
      if (!(await timedMutes.claim(row.id))) return;
      try {
        await client.groupSettingUpdate(jid, "not_announcement");
      } catch (error) {
        if (CONNECTION_LOST.includes(error?.output?.statusCode)) {
          await timedMutes.set(jid, new Date(Date.now() + UNMUTE_RETRY_MS));
        }
        throw error;
      }
      await client.sendMessage(jid, { text: require("../plugins/utils/lang").getString("group").UNMUTED });
    } catch (error) {
      console.error(`Scheduled unmute failed for ${jid}:`, error.message);
    }
  };
  const timer = setTimeout(() => inSession(unmute), Math.max(0, new Date(row.until) - Date.now()));
  timer.unref?.();
  trackTask(sessionId, { destroy: () => clearTimeout(timer) });
}

// sent messages whose row could not be deleted yet
const delivered = new Set();

const REPEAT_DAYS = { daily: 1, weekly: 7 };
const REPEAT_LATE_MS = 60 * 60 * 1000;

function nextRun({ repeat, scheduleTime }, now = Date.now()) {
  const days = REPEAT_DAYS[repeat];
  if (!days) return null;
  const next = new Date(scheduleTime);
  do next.setDate(next.getDate() + days);
  while (next <= now);
  return next;
}

async function finish(id, next = null) {
  delivered.add(id);
  if (next) await scheduledMessages.reschedule(id, next);
  else await scheduledMessages.markAsSent(id);
  delivered.delete(id);
}

async function sendDueMessages(client, sessionId) {
  try {
    const messagesToSend = await scheduledMessages.getDueForSending();
    for (const msg of messagesToSend) {
      if (!mayHandle(sessionId, msg.dataValues)) continue;
      const { id } = msg.dataValues;
      const next = nextRun(msg.dataValues);
      let claimed = false;
      try {
        if (delivered.has(id)) {
          await finish(id, next);
          continue;
        }
        claimed = await scheduledMessages.claim(id);
        if (!claimed) continue;
        // the bot was off or sending kept failing: a morning message shouldn't arrive at night
        if (next && Date.now() - new Date(msg.dataValues.scheduleTime) > REPEAT_LATE_MS) {
          await scheduledMessages.reschedule(id, next);
          continue;
        }
        const jid = msg.dataValues.jid;
        let messageData;

        try {
          messageData = JSON.parse(msg.dataValues.message);
          if (messageData._media) {
            const stored = await loadMedia(messageData._media);
            if (stored) messageData[messageData._mediaType] = stored.data;
            else delete messageData[messageData._mediaType];
            delete messageData._media;
            delete messageData._mediaType;
          } else if (messageData._mediaType) {
            const mediaType = messageData._mediaType;
            const base64Data = messageData[mediaType];

            if (base64Data) {
              const buffer = Buffer.from(base64Data, "base64");
              messageData[mediaType] = buffer;
              delete messageData._mediaType;
            }
          }
        } catch (parseError) {
          messageData = { text: msg.dataValues.message };
        }

        const sendable = ["text", "image", "video", "audio", "document", "sticker"].some((k) => messageData?.[k]);
        if (!sendable) {
          console.error(`Dropping unsendable scheduled message ${id}`);
          await finish(id);
          continue;
        }

        await client.sendMessage(jid, messageData);
        await finish(id, next);
        console.log(`✅ Sent scheduled message to ${jid}`);
      } catch (error) {
        console.error(
          `❌ Failed to send scheduled message to ${msg.dataValues.jid}:`,
          error
        );
        if (claimed && !delivered.has(id)) {
          await scheduledMessages.release(id).catch((err) => console.error("Could not release a scheduled message:", err.message));
        }
      }
    }
  } catch (error) {
    console.error("Error in scheduled messages task:", error);
  }
}

const signatures = new Map();

function signatureOf(mutes, unmutes, pending, timed) {
  const rows = (list) => list.map((r) => [r.dataValues.id, r.dataValues.chat, r.dataValues.time]);
  return JSON.stringify([
    rows(mutes),
    rows(unmutes),
    pending.length > 0,
    timed.map((r) => [r.dataValues.id, r.dataValues.until]),
  ]);
}

async function buildTasks(client, session, sessionId, { force = false } = {}) {
  const inSession = (fn) => (session ? context.run(session, fn) : fn());
  if (force) {
    destroyTasks(sessionId);
    signatures.delete(sessionId);
  }

  const [mutes, unmutes, pending, timed] = await inSession(() =>
    Promise.all([automute.get(), autounmute.get(), scheduledMessages.getAllPending(), timedMutes.get()])
  );
  if (sessions.get(sessionId)?.client !== client) return false;

  const signature = signatureOf(mutes || [], unmutes || [], pending || [], timed || []);
  if (!force && signatures.get(sessionId) === signature) return false;

  destroyTasks(sessionId);
  signatures.set(sessionId, signature);

  const started = [];
  const add = (expression, run, label) => {
    try {
      started.push(startTask(sessionId, expression, run));
    } catch (error) {
      console.error(`Could not schedule ${label}:`, error.message);
    }
  };

  for (const [list, setting, text] of [
    [mutes || [], "announcement", () => config.AUTOMUTE_MSG],
    [unmutes || [], "not_announcement", () => config.AUTOUNMUTE_MSG],
  ]) {
    for (const record of list) {
      const row = record.dataValues;
      const [hours, mins] = row.time.split(" ");
      add(`${mins} ${hours} * * *`, muteTask(client, row.chat, row, sessionId, inSession, setting, text), `${setting} for ${row.chat}`);
    }
  }

  for (const record of timed || []) scheduleUnmute(client, record.dataValues, sessionId, inSession);

  if (pending && pending.length > 0) {
    add("* * * * *", () => inSession(() => sendDueMessages(client, sessionId)), "scheduled messages");
  }

  await Promise.all(started);
  return true;
}

// one build at a time per session so reconnects and edits cannot interleave
const builds = new Map();

function enqueue(sessionId, fn) {
  const next = (builds.get(sessionId) || Promise.resolve()).catch(() => {}).then(fn);
  builds.set(sessionId, next);
  const clear = () => {
    if (builds.get(sessionId) === next) builds.delete(sessionId);
  };
  next.then(clear, clear);
  return next;
}

function rebuild(sessionId, options) {
  return enqueue(sessionId, async () => {
    const entry = sessions.get(sessionId);
    if (entry) await buildTasks(entry.client, entry.session, sessionId, options);
  });
}

events.on("schedule:changed", ({ accountId } = {}) => {
  const first = sessions.keys().next().value;
  for (const [sessionId, entry] of sessions) {
    const concerned = accountId == null || entry.session?.accountId === accountId || sessionId === first;
    if (!concerned) continue;
    rebuild(sessionId).catch((error) => console.error("Could not rebuild schedules:", error.message));
  }
});

events.on("timezone:changed", () => {
  for (const sessionId of sessions.keys()) {
    rebuild(sessionId, { force: true }).catch((error) => console.error("Could not rebuild schedules:", error.message));
  }
});

const detectPlatform = () => platform.detect();

function supportsAutoUpdate() {
  return !!config.AUTO_UPDATE;
}

// container files reset on restart, and yarn can't run there
const inContainer = () => {
  const where = platform.current();
  return where.name !== "local" || where.inKoyebImage;
};

// callers that overlap share one run
function performAutoUpdate(run = {}) {
  if (!config.AUTO_UPDATE || hostDeployStarted) return Promise.resolve(false);
  updateRun ??= runAutoUpdate(run).finally(() => {
    updateRun = null;
    replacingFiles = false;
  });
  return updateRun;
}

async function deployNewVersion(host, run) {
  const { localVersion } = updater.deps;
  const remoteVersion = await updater.getRemoteVersion();
  if (run.cancelled || !isNewerVersion(remoteVersion, localVersion)) return false;
  console.log(`🔄 Auto-update started: ${localVersion} → ${remoteVersion} (platform: ${host})`);
  try {
    await updater.deployOnHost();
    hostDeployStarted = true;
    console.log(`✅ Auto-update: ${host} deploy initiated`);
    return true;
  } catch (err) {
    console.error(`❌ Auto-update failed on ${host}:`, err.message);
    return false;
  }
}

async function runAutoUpdate(run) {
  try {
    const host = updater.deployHost();
    if (host) return await deployNewVersion(host, run);
    if (!(await updater.adoptZip())) return false;

    const info = await updater.check();
    const { localVersion, remoteVersion } = info;
    if (!info.isStable || !isNewerVersion(remoteVersion, localVersion)) return false;

    if (run.cancelled) return false;
    replacingFiles = true;
    const platform = detectPlatform();

    console.log(
      `🔄 Auto-update started: ${localVersion} → ${remoteVersion} (platform: ${platform})`
    );

    try {
      const result = await updater.applyLocal({ install: !inContainer() });
      if (result.needsInstall) {
        console.error("❌ Auto-update skipped: new modules can't be installed in this container");
        if (!redeployNotified) {
          redeployNotified = (await notifyOwners(require("../plugins/utils/lang").getString("update").NEEDS_REDEPLOY)) > 0;
        }
        return true;
      }
      if (!result.updated) {
        console.error("❌ Auto-update skipped: local changes outside plugins/", result.dirty);
        await notifyOwners(
          `*_AUTO-UPDATE SKIPPED_*\n\nThese files were changed here and an update would overwrite them:\n${updater.describeDirty(result.dirty)}\n\n_Revert them, or send "${(config.HANDLERS || ".").split("")[0]}update start force" to update anyway._`
        );
        return true;
      }

      console.log(
        `✅ Auto-update completed: ${localVersion} → ${remoteVersion}`
      );
      if (result.installError) {
        await notifyOwners(
          `*_AUTO-UPDATE_*\n\nUpdated to ${remoteVersion}, but installing modules failed: ${result.installError}\n\n_Run "yarn install" in the bot folder, then restart the bot. It was not restarted._`
        );
        return true;
      }
      if (result.moved?.length) {
        await notifyOwners(
          `*_AUTO-UPDATE_*\n\nThe bot now ships these files, so your copies were renamed to <name>.bak:\n${result.moved.map((f) => `• ${f}`).join("\n")}`
        );
      }
      try {
        require("./services/updater").writeUpdateNote(remoteVersion, info.commits?.all);
      } catch (_) {}
      await lifecycle.restart("auto-update");
      return true;
    } catch (updateErr) {
      console.error("❌ Auto-update failed:", updateErr.message);
      return false;
    }
  } catch (error) {
    console.error("Auto-update check error:", error.message);
    return false;
  }
}

const BOOT_UPDATE_TIMEOUT = 30000;

// before any socket opens, so a behind build never connects or sends a start message
async function updateBeforeConnect() {
  if (!supportsAutoUpdate()) return;
  const run = {};
  const running = performAutoUpdate(run);
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, BOOT_UPDATE_TIMEOUT);
  });
  await Promise.race([running, timeout]);
  clearTimeout(timer);
  // the timeout is for a slow check; never connect while files or modules are being replaced
  if (replacingFiles) await running;
  // a late check must not replace files mid-boot
  else run.cancelled = true;
}

async function checkUpdates() {
  if (updaterNotified) return;

  try {
    const localVersion = localPackageJson.version;
    const remoteVersion = await updater.getRemoteVersion();
    if (updaterNotified || updateRun) return;

    if (isNewerVersion(remoteVersion, localVersion)) {
      const platform = detectPlatform();
      // mark first so a failing socket cannot loop git fetch forever
      updaterNotified = true;
      if (supportsAutoUpdate() && !updater.deployHost() && (await performAutoUpdate())) return;
      const autoUpdateSupported = supportsAutoUpdate() && !!updater.deployHost();

      let changelog = `*_UPDATE AVAILABLE_*\n\nYour current version: *${localVersion}*\nNew version: *${remoteVersion}*\n\n`;

      let fetchedGitChangelog = false;
      try {
        if (await updater.isGitRepo()) {
          const commits = await updater.fetchCommits();

          if (commits.total > 0) {
            changelog += `*_CHANGELOG:_*\n\n`;
            for (let i in commits.all) {
              changelog += `${parseInt(i) + 1}• *${
                commits.all[i].message
              }*\n`;
            }
            fetchedGitChangelog = true;
          } else {
            fetchedGitChangelog = true;
          }
        }
      } catch (gitError) {
        console.error("Git error during changelog fetch:", gitError.message);
      }

      if (!fetchedGitChangelog) {
        changelog += `_Unable to fetch changelog (Not a Git repo or error occurred)._ \n`;
      }

      changelog += `\n_Please update your bot to get the latest features and fixes._`;

      if (autoUpdateSupported) {
        changelog += `\n\n_⚡ Auto-updating..._`;
      } else if (platform === "local") {
        const handlerPrefix = (config.HANDLERS || ".").split("")[0];
        changelog += `\n\n_Use the "${handlerPrefix}update start" command to apply the update._`;
      } else {
        const platformName =
          platform.charAt(0).toUpperCase() + platform.slice(1);
        changelog += `\n\n_⚠️ Auto-update not supported on ${platformName}. Please update manually._\n_For help, join: ${config.SUPPORT_GROUP}_`;
      }

      await notifyOwners(changelog.trim());

      if (autoUpdateSupported) {
        await performAutoUpdate();
      }
    }
  } catch (error) {}
}

async function sendOfflinePresence(sessionId) {
  if (config.ALWAYS_ONLINE) return;
  const entry = sessions.get(sessionId);
  if (!entry) return;
  try {
    await entry.client.sendPresenceUpdate("unavailable");
  } catch (_) {}
}

function startUpdateChecker() {
  if (updateTimer) return;
  updateTimer = setInterval(() => context.runUnscoped(checkUpdates), UPDATE_INTERVAL);
  updateTimer.unref?.();
}

const Schedule = async (client, sessionId = client?.user?.id || "default") => {
  const existing = sessions.get(sessionId);
  if (existing?.presenceTimer) clearInterval(existing.presenceTimer);

  const session = context.current();
  const presenceTimer = setInterval(
    () => (session ? context.run(session, () => sendOfflinePresence(sessionId)) : sendOfflinePresence(sessionId)),
    PRESENCE_INTERVAL,
  );
  presenceTimer.unref?.();
  sessions.set(sessionId, { client, presenceTimer, session });

  await rebuild(sessionId, { force: true });

  startUpdateChecker();
};

Schedule.cleanup = async (sessionId) => {
  if (sessionId !== undefined) {
    const entry = sessions.get(sessionId);
    if (entry?.presenceTimer) clearInterval(entry.presenceTimer);
    sessions.delete(sessionId);
    signatures.delete(sessionId);
    destroyTasks(sessionId);
    return;
  }
  for (const entry of sessions.values()) {
    if (entry.presenceTimer) clearInterval(entry.presenceTimer);
  }
  sessions.clear();
  signatures.clear();
  destroyAllTasks();
  if (updateTimer) clearInterval(updateTimer);
  updateTimer = null;
};

Schedule.settled = () => Promise.all([...builds.values()].map((p) => p.catch(() => {})));
Schedule.isNewerVersion = isNewerVersion;
Schedule.performAutoUpdate = performAutoUpdate;
Schedule.updateBeforeConnect = updateBeforeConnect;
Schedule.checkUpdates = checkUpdates;

module.exports = Schedule;
