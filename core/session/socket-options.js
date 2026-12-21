// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../config");
const { isRevoked } = require("./features/revoke-guard");

const { logger, baileysLogger } = config;

// Android companion by default: the only identity that receives view-once media.
// WA_BROWSER=chrome uses the X4-MD branded desktop identity.
const CHROME_VALUES = new Set(["chrome", "web", "browser"]);
const isAndroidBrowser = () => !CHROME_VALUES.has(String(config.WA_BROWSER || "").trim().toLowerCase());
const CHROME_BROWSER = ["X4-MD", "Chrome", "1.0.0"];
const browserFor = () => (isAndroidBrowser() ? ["13", "Android", ""] : CHROME_BROWSER);

// whatsapp refuses a code link from an unknown os
const PAIRING_BROWSER = ["Windows", "Chrome", "Chrome 114.0.5735.198"];
const linkingBrowser = (bot) => {
  if (bot.authState.isLinked?.() !== false) return null;
  return bot.loginMethod?.type === "pairing" ? PAIRING_BROWSER : CHROME_BROWSER;
};

function buildSocketOptions(bot, version) {
  return {
    auth: {
      creds: bot.authState.creds,
      keys: bot.authState.getBaileysKeysInterface(),
    },
    ...(version ? { version } : {}),
    logger: baileysLogger.child({ session: bot.sessionId }),
    // read inside the session: a .setvar value is only visible there
    browser: linkingBrowser(bot) || bot.inSession(browserFor),
    cachedGroupMetadata: (jid) => {
      const cached = bot.groupCache.get(jid);
      if (cached) {
        logger.debug(
          { session: bot.sessionId, jid },
          `Group metadata served from cache`,
        );
      }
      return cached;
    },
    recentMessageCache: { maxMessages: 512, ttlMs: 300_000 },
    getMessage: async (key) => {
      if (!key || !key.remoteJid || !key.id || isRevoked(bot, key.id)) {
        return undefined;
      }
      const cacheKey = `${key.remoteJid}_${key.id}`;
      const entry = bot.messageCache.get(cacheKey);
      const message = !!entry?.key?.fromMe === !!key.fromMe ? entry?.message : undefined;
      if (!message) {
        logger.debug(
          { session: bot.sessionId, key },
          `Message not in cache, will fetch from server`,
        );
        return undefined;
      }
      logger.debug(
        { session: bot.sessionId, key },
        `Message served from cache`,
      );
      return message;
    },
    syncFullHistory: false,
    // skip decoding history blobs on connect, big memory/cpu saver
    shouldSyncHistoryMessage: () => false,
    markOnlineOnConnect: true,
    retryRequestDelayMs: 250,
    maxMsgRetryCount: 5,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    patchMessageBeforeSending: (msg) => {
      const timestamp = Date.now();
      return {
        ...msg,
        messageTimestamp: timestamp,
      };
    },
  
  };
}

module.exports = { buildSocketOptions, browserFor, isAndroidBrowser };
