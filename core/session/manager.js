// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { WhatsAppBot } = require("./bot");
const { logger, SESSION } = require('../../config');
const { sequelize } = require("../database");
const { CustomAuthState } = require("../auth");
const configStore = require("../config/store");
const { flushQueueOnShutdown, stopFlushTimer } = require("../store");
const { ownerTarget } = require("../identity");
const { createAnnouncementFeed } = require("../private");
const hatchery = require("./hatchery");
const { version } = require("../../package.json");

const RECENT_ANNOUNCEMENTS = 50;
const SHUTDOWN_SETTLE_MS = 500;
const BOOT_RETRY_BASE_MS = 30 * 1000;
const BOOT_RETRY_MAX_MS = 30 * 60 * 1000;

class BotManager {
    constructor() {
        this.bots = new Map();
        this.feed = null;
        this.recentAnnouncements = [];
        this.bootRetries = new Map();
        this.stopping = false;
    }

    connectedBots() {
        return [...this.bots.values()].filter((bot) => bot.isConnected && bot.sock);
    }

    onSessionStateChange() {
        if (!this.feed) {
            if (this.connectedBots().length === 0) return;
            this.feed = createAnnouncementFeed({
                version,
                getSessionCount: () => this.connectedBots().length,
                onAnnouncement: (text, id) => this.broadcastAnnouncement(text, id),
                onError: (err) => logger.debug({ err: err?.message || err }, 'announcement feed error'),
            });
            return;
        }
        this.feed.refresh();
    }

    async broadcastAnnouncement(text, id) {
        const dedupeKey = id || text;
        if (this.recentAnnouncements.includes(dedupeKey)) return;
        this.recentAnnouncements.push(dedupeKey);
        if (this.recentAnnouncements.length > RECENT_ANNOUNCEMENTS) this.recentAnnouncements.shift();

        const sentTo = new Set();
        for (const bot of this.connectedBots()) {
            const target = () => ownerTarget(bot.sock);
            const owner = bot.inSession ? bot.inSession(target) : target();
            if (sentTo.has(owner)) continue;
            sentTo.add(owner);
            try {
                await bot.sock.sendMessage(owner, { text });
            } catch (err) {
                logger.error({ session: bot.sessionId, err }, 'Failed to send announcement message');
            }
        }
    }

    async sessionIds() {
        try {
            const hatched = await hatchery.loadRegistry();
            return { ids: [...SESSION, ...hatched.filter((id) => !SESSION.includes(id))], hatched, complete: true };
        } catch (error) {
            logger.error({ err: error }, `Could not read hatched bots, starting SESSION bots only`);
            return { ids: [...SESSION], hatched: [], complete: false };
        }
    }

    async initializeBots() {
        const { ids, hatched, complete } = await this.sessionIds();
        logger.info({ sessions: SESSION, hatched: hatched.length }, `Initializing all configured bots.`);
        // an unreadable registry must not get hatched bots wiped as garbage
        if (complete) await CustomAuthState.deleteGarbageSessions(ids);
        if (hatched.length) console.log(`- Hatched bots: ${hatched.length}`);
        const logoutHatched = /^(true|1|yes|on)$/i.test(String(process.env.LOGOUT_HATCHED || "").trim());
        if (logoutHatched && hatched.length) {
            console.warn(`⚠️ LOGOUT_HATCHED is on: logging out ${hatched.length} hatched bot(s) as they connect. Remove it afterwards.`);
        }
        const loaded = [];
        for (const sessionId of ids) {
            const bot = new WhatsAppBot(sessionId);
            try {
                logger.info({ session: sessionId }, `Attempting to initialize bot for session.`);
                bot.manager = this;
                // boot only, so bots hatched while the flag is set survive
                if (logoutHatched && hatchery.isHatchedId(sessionId)) bot.forceLogout = true;
                await bot.loadAuth();
                loaded.push(bot);
            } catch (error) {
                logger.error({ session: sessionId, err: error }, `Overall failure to initialize bot in BotManager`);
                if (hatchery.isHatchedId(sessionId) && (await this.pruneHatched(sessionId))) continue;
                this.retryBoot(bot);
            }
        }

        await configStore.reloadSessions();

        for (const bot of loaded) {
            const sessionId = bot.sessionId;
            try {
                await bot.connect();
                if (bot.sock) { 
                    this.bots.set(sessionId, bot);
                    logger.info({ session: sessionId }, `Bot initialization scheduled. Connection status will follow.`);
                } else {
                    logger.error({ session: sessionId }, `Bot object for session could not be initialized (sock is null).`);
                    this.retryBoot(bot);
                }
            } catch (error) {

                logger.error({ session: sessionId, err: error }, `Overall failure to initialize bot in BotManager`);
                this.retryBoot(bot);
            }
        }
    }

    // the database or session backend can be down at boot; once connected, the bot reconnects by itself
    retryBoot(bot, attempt = 0) {
        if (this.stopping) return;
        const { sessionId } = bot;
        const delay = Math.min(BOOT_RETRY_MAX_MS, BOOT_RETRY_BASE_MS * 2 ** attempt);
        console.warn(`[${sessionId}] Could not start this bot, trying again in ${Math.round(delay / 1000)}s.`);
        const timer = setTimeout(async () => {
            this.bootRetries.delete(sessionId);
            try {
                await bot.loadAuth();
                await configStore.reloadSessions();
                if (this.stopping) return;
                await bot.connect();
                if (!bot.sock) throw new Error("no socket");
                this.bots.set(sessionId, bot);
            } catch (error) {
                logger.error({ session: sessionId, err: error }, `Retry to start bot failed`);
                this.retryBoot(bot, attempt + 1);
            }
        }, delay);
        timer.unref?.();
        this.bootRetries.set(sessionId, timer);
    }

    // only once its creds row is really gone: a db hiccup at boot must not drop a working bot
    async pruneHatched(sessionId) {
        try {
            const { WhatsappSession } = require("../database");
            if (await WhatsappSession.count({ where: { sessionId } })) return false;
            await hatchery.unregister(sessionId);
            console.warn(`⚠️ [${sessionId}] A hatched bot lost its login and was removed. Link it again with the hatch command.`);
            return true;
        } catch (error) {
            logger.error({ session: sessionId, err: error }, `Failed to prune hatched session`);
            return false;
        }
    }

    getBot(sessionId) {
        return this.bots.get(sessionId);
    }

    async sendMessage(sessionId, jid, message) {
        const bot = this.getBot(sessionId);
        if (!bot) {
            throw new Error(`No bot found or initialized for session: ${sessionId}`);
        }
        return await bot.sendMessage(jid, message);
    }

    async shutdown() {
        logger.info('Shutting down all bots...');
        this.stopping = true;
        for (const timer of this.bootRetries.values()) clearTimeout(timer);
        this.bootRetries.clear();
        if (this.feed) {
            this.feed.close();
            this.feed = null;
        }

        for (const [sessionId, bot] of this.bots.entries()) {
            try {
                await bot.disconnect(false); 
                logger.info({ session: sessionId }, `Bot disconnected successfully.`);
            } catch (error) {
                logger.error({ session: sessionId, err: error }, `Error during bot disconnection.`);
            }
        }
        this.bots.clear(); 
        await new Promise((resolve) => setTimeout(resolve, SHUTDOWN_SETTLE_MS));

        try {
            stopFlushTimer();
            await flushQueueOnShutdown();
        } catch (err) {
            logger.error({ err }, "Failed to flush message queue during shutdown");
        }

        try {
            logger.info("Saving all session data before shutdown...");
            await CustomAuthState.saveAllSessions();
            logger.info("All session data saved successfully");
        } catch (error) {
            logger.error({ err: error }, "Error saving sessions during shutdown");
        }

        try {
            CustomAuthState.stopPeriodicSave();
            logger.info('Auth periodic save timer stopped');
        } catch (error) {
            logger.error({ err: error }, 'Error stopping periodic save timer');
        }

        try {
            const Schedule = require('../schedulers');
            await Schedule.cleanup();
            logger.info('Scheduled tasks cleaned up');
        } catch (error) {
            logger.error({ err: error }, 'Error cleaning up scheduled tasks');
        }

        if (sequelize) {
            try {
                await sequelize.close();
                logger.info('Database connection closed.');
            } catch (error) {
                logger.error({ err: error }, 'Error closing database connection.');
            }
        }
    }
}

module.exports = { BotManager };
