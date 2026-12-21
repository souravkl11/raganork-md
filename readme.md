# X4-MD — X4 GAMING TECHNOLOGY

> **X4-MD is a modified WhatsApp bot based on [Raganork-MD by Sourav K](https://github.com/souravkl11/raganork-md).** This fork is independently branded and configured for X4 Gaming Technology. It is not the official Raganork-MD.

- Bot identity: **X4-MD**
- Owner label: **X4 NANBAN**
- Default mode: **private**
- Default prefix: **.**
- Automatic upstream updates: **disabled by default**; manual updates use this X4 repository.
- For Render/cloud hosting, configure a private PostgreSQL database with `DATABASE_URL` and keep `SESSION` and database credentials in the hosting provider's secret environment settings.

---

# Raganork-MD
<p align="center">
  <a href="https://raganork.site">
    <img src="https://i.ibb.co/QL4BQQ6/Untitled-1.png" alt="Get Session" width="300"/>
  </a>
</p>

A lightweight WhatsApp bot framework with multi-session support and extensive configuration options. Complete rewrite of the original Raganork project for better stability and performance.

## Get Started

#### 1. Get Your Session String

<p align="center">
  <a href="https://raganork.site">
    <img src="https://i.ibb.co/fVWcycPc/get-session.png" alt="Get Session" width="200"/>
  </a>
</p>

**Important for Cloud Deployments:** If you're deploying on platforms like Render, Koyeb, Railway, or similar cloud services, you'll need a `DATABASE_URL` (PostgreSQL) for persistent storage. VPS deployments can use local file storage.

#### 2. Deploy and setup your bot

<p align="center">
  <a href="https://raganork.site">
    <img src="https://i.ibb.co/fVsfPsjk/deploy-bot.png" alt="Get Session" width="200"/>
  </a>
</p>

## Features

- Voice and video calls from the bot, AI phone calls (Gemini), and voicemail with an AI receptionist
- Plugins can add web pages and APIs, protected by a key
- Several numbers in one process; `.hatch` adds a bot from chat
- Group management, anti-delete, auto view-once, scheduled messages
- Media downloads, stickers and editing
- Plugins installable from a URL

## Prerequisites

- Node.js 22.22, 24.15 or newer
- Git
- FFmpeg
- Yarn package manager
- PM2 (for process management)
- Database URL (postgreSQL - for cloud deployments)

## Installation

### Clone Repository

```bash
npm install -g yarn pm2
git clone --depth 1 https://github.com/souravkl11/raganork-md.git
cd raganork-md
```

### Install Dependencies

```bash
yarn install
```

### Configuration

Create a `config.env` file in the root directory (on hosting platforms, set the same names as environment variables):

#### Session Configuration

Single session:

```
SESSION=RGNK~d7a5s66
```

Multi-session:

```
SESSION=RGNK~d7a5s66,RGNK~7ad8cW
```

#### Logging in from the terminal (no session generator)

Instead of a session string, set `SESSION` to `qr` or `pair`:

```
SESSION=qr      # prints a QR code to scan (also used when SESSION is empty)
```

```
SESSION=pair
PAIRING_NUMBER=919876543210   # your number with country code; optional if the console takes input
# PAIRING_CODE=MYCODE12       # your own 8 character code; the default is RAGANORK with one digit, e.g. R4GANORK
```

Start the bot with `npm start` and watch the console or logs. For `qr`, scan the code from WhatsApp → Settings → Linked Devices → Link a Device. For `pair`, enter the code there under "Link with phone number instead". Without `PAIRING_NUMBER`, a console you can type into (e.g. `node index.js` over SSH) asks for the number. On panels whose console takes no input (and under pm2), set `PAIRING_NUMBER`, or a QR code is shown instead.

The login is saved in the database, so later starts reconnect without a new code. Switching between `qr` and `pair` keeps an account that is already linked.

To run several sessions, separate them with commas, e.g. `SESSION=qr,pair` or `SESSION=RGNK~d7a5s66,qr`. With more than one `pair` session, list the numbers in `PAIRING_NUMBER` in the same order, comma-separated.

To be able to change a terminal login later, give it a name: `qr:main` or `pair:work` (a-z, 0-9, `_`, `-`). The login is saved under that name:

- **Log in with another number:** change the name (e.g. `qr:main` → `qr:main2`) and restart. The old login is deleted and a new code is shown.
- **Remove one account:** delete its entry and restart. The other entries keep their logins. (Unnamed `qr`/`pair` entries go by position, so removing one in the middle moves the others' logins along.)
- Switching `qr:work` ↔ `pair:work` keeps the account, like the unnamed ones.

Unlinking the device from your phone (Linked Devices → log out) also clears a terminal login; the next restart shows a new code.

#### Adding bots from chat

`.hatch` links another number as a new bot from chat, by QR or pairing code, with no restart. Hatched bots are kept in the database and start with the `SESSION` bots. Only `SESSION` bots can use it. See `.hatch list`, `.hatch remove <n>`.

To unlink every hatched bot without using chat, set `LOGOUT_HATCHED=true` in `config.env` or your platform's environment settings and restart. Each hatched bot is logged out (removed from the phone's Linked Devices) once it connects. Remove the variable afterwards. Bots hatched while it is still set are not affected.

#### Required Variables

```
# Bot Configuration
BOT_NAME=Your Bot Name
HANDLERS=.,!
SUDO=919876543210

# Database (Required for cloud platforms)
DATABASE_URL=your_database_url

# Localization
LANGUAGE=english
TZ=Asia/Kolkata
```

#### All Variables

Set these in `config.env`, or from WhatsApp with `.setvar KEY=VALUE` (no restart needed except for `LANGUAGE`). `.settings` shows most of them as a menu. Booleans take `true` or `false`.

**General**

| Variable | Default | What it does |
| --- | --- | --- |
| `MODE` | `private` | `public` lets everyone use commands; `private` limits them to you and sudo users |
| `HANDLERS` | `.,` | characters that start a command |
| `MULTI_HANDLERS` | `false` | commands work with or without a prefix |
| `SUDO` | | numbers allowed to use the bot like the owner (manage with `.setsudo`) |
| `LANGUAGE` | `english` | `english`, `manglish`, `turkish`, `indonesian`, `brazilian`, `hinglish`, `chinese`, `spanish`, or `french` (restart needed) |
| `BOT_NAME` | `Raganork` | bot name |
| `BOT_INFO` | `Raganork;Ryzen;default` | `name;owner;image url`, also set with `.setinfo` |
| `ALIVE` | | reply for `.alive` (see `.setalive help`) |
| `BUTTONS` | `false` | interactive buttons, experimental |
| `DISABLED_COMMANDS` | | comma-separated commands to turn off |
| `ALIASES` | | extra command names, like `steal=take` (manage with `.alias`) |
| `BLOCK_CHAT` | | comma-separated chat ids the bot ignores |

**Presence and reading**

| Variable | Default | What it does |
| --- | --- | --- |
| `ALWAYS_ONLINE` | `false` | always show online |
| `READ_MESSAGES` | `false` | mark every message as read |
| `READ_COMMAND` | `true` | mark commands as read |
| `CMD_REACTION` | `false` | react to commands while they run |
| `AUTO_READ_STATUS` | `false` | view statuses automatically |
| `AUTO_LIKE_STATUS` | `false` | like statuses automatically |
| `STATUS_LIKE_EMOJI` | `❤️` | emoji used to like statuses |

**Private chats and calls**

| Variable | Default | What it does |
| --- | --- | --- |
| `DIS_PM` | `false` | ignore private messages from people who aren't you or sudo |
| `PMB_VAR` | `false` | block people (except sudo) who message you privately |
| `PMB` | `_Personal messages not allowed, BLOCKED!_` | message sent before blocking |
| `PM_ANTISPAM` | `false` | block people who spam you privately |
| `ANTISPAM_COUNT` | `6/10` | spam limit as messages/seconds |
| `REJECT_CALLS` | `false` | reject incoming calls |
| `CALL_REJECT_MESSAGE` | | message sent after rejecting a call |
| `ALLOWED_CALLS` | | comma-separated numbers whose calls are never rejected |
| `CALL_VOICEMAIL` | `false` | answer missed calls and record a message (manage with `.voicemail`) |
| `CALL_VOICEMAIL_AI` | `false` | an AI assistant talks to the caller instead of the greeting (needs `GEMINI_API_KEY`) |
| `CALL_AI_VOICE` | | voice for AI calls and screening (`.call voice` lists them), or `random` for a different one each call |
| `GEMINI_API_KEY` | | Gemini key for AI calls and AI screening |

**Groups**

| Variable | Default | What it does |
| --- | --- | --- |
| `ADMIN_ACCESS` | `false` | group admins can use group commands |
| `ANTI_DELETE` | `off` | resend deleted messages: `chat` (same chat) or `sudo` (to you); `.antidelete <jid>` for another chat |
| `WARN` | `4` | warnings before a user is removed |
| `ALLOWED` | `91,94,2` | country codes antifake lets in |
| `AUTOMUTE_MSG` | `_Group automuted!_` | message when a group is auto muted |
| `AUTOUNMUTE_MSG` | `_Group auto unmuted!_` | message when a group is auto unmuted |

**Media**

| Variable | Default | What it does |
| --- | --- | --- |
| `STICKER_DATA` | `Raganork` | `packname;author;emoji` for stickers (`.sticker` uses the sender's name as pack name) |
| `AUDIO_DATA` | `default` | `title;artist;image url` for `.take` on audio |

**System**

| Variable | Default | What it does |
| --- | --- | --- |
| `AUTO_UPDATE` | `true` | update automatically |
| `DISABLE_START_MESSAGE` | `false` | don't send the message on start |
| `NOLOG` | `false` | don't log command errors or reply with them |
| `SUPPORT_GROUP` | `https://t.me/raganork_in` | link shown in update notices |

Some variables are changed through their commands rather than by hand: `CHATBOT` (`.chatbot`) and `ANTI_DELETE_JID` (`.antidelete`). Performance and hosting variables are listed below; they only work in `config.env` or your platform's environment settings, as do `SESSION`, `PAIRING_NUMBER` and `DATABASE_URL`.

## Running the Bot

```bash
npm start
```

## Process Management

```bash
# Stop bot
pm2 stop raganork-md

# Restart bot
pm2 restart raganork-md
```

## Performance Tuning (optional)

```
MAX_HEAP=512              # V8 heap cap in MB used by npm start (lower = earlier GC, less RAM)
FFMPEG_CONCURRENCY=2      # max ffmpeg jobs at once
FFMPEG_TIMEOUT=600        # seconds before a stuck ffmpeg job is killed
MAX_RECONNECT_ATTEMPTS=10 # fast reconnects (with backoff) before switching to one retry every ~10 min
CMD_CONCURRENCY=8         # chats that may run a command at the same time (commands of one chat run in order)
CMD_TIMEOUT=300           # seconds before a running command stops holding its queue slot (it is not killed)
LOG_LEVEL=warn            # bot log level (silent|error|warn|info|debug), default warn
BAILEYS_LOG_LEVEL=silent  # WhatsApp library log level, separate from LOG_LEVEL, default silent
SELF_RESTART=false        # without pm2 or a hosting platform, true makes .restart/.update start a new copy itself
WA_VERSION=2.3000.x       # pin a WhatsApp web version (default: latest published)
WA_BROWSER=android        # linked device type; chrome uses the old identity (android is needed for view-once media)
```

#### Other optional settings

```
DATABASE_SSL=true         # set false for a PostgreSQL server without SSL (default true)
SQLITE_PATH=./bot.db      # where the SQLite file lives when DATABASE_URL is not set
PLUGIN_FETCH_TIMEOUT=15000 # milliseconds to wait for each `.install`ed plugin download at start
TEMP_DIR=temp             # folder for temporary files (default: a raganork folder in the system temp dir)
USE_SERVER=true           # set false to skip the built-in web server (health, status and plugin pages)
PORT=3000                 # port of that web server
HTTP_KEY=                 # key for plugin pages and endpoints, at least 16 characters
RENDER_API_KEY=           # Render only: lets `.update` redeploy the service
```

Use `.mem` to see the bot's memory usage. On container platforms where every MB counts, running `node --max-old-space-size=384 index.js` directly instead of `npm start` skips the PM2 daemon (~50-70 MB).

## Calls

- `.call <number>` calls someone and records their side; reply to an audio or video to play it to them.
- `.call <number> ai <what to say or ask>` lets an AI make the call and report back. `.call voice` picks its voice.
- `.voicemail on` answers missed calls and records a message. `.voicemail ai on` has an AI take the message and send you a summary.
- `.callreject on` declines calls, with a whitelist.

AI features need `GEMINI_API_KEY`. Send `.call` or `.voicemail` for all options.

## Web server

The built-in web server answers on `PORT`:

- `/health` always returns `OK` (liveness probe for hosting platforms).
- `/status` returns JSON with each session's state, uptime, memory and the message queue length. It shows no phone numbers and no session ids.

Plugins can add their own pages and endpoints with `Module({ on: "/path", http: true }, handler)`. These need `HTTP_KEY` (`Authorization: Bearer <key>` or `?key=<key>`) unless the plugin marks them public. With several bots, put the phone number first: `/919876543210/path`. The key can be any random mix of letters and numbers, at least 16 characters. Only open `PORT` to the internet over HTTPS.

## Commands

Default prefix: `.`

- `.list` – Show available commands
- `.menu` – Commands by category
- `.settings` – Change settings from a menu
- `.ping` – Check response time
- `.call` / `.voicemail` – Calls, AI calls and voicemail
- `.hatch` – Link another number as a new bot
- `.install <url>` – Install a plugin
- `.restart` – Restart bot (sudo only)
- `.shutdown` – Stop bot (sudo only)
- `.mem` – Show memory usage (sudo only)

## File Structure

```
raganork-md/
├── plugins/          # Bot commands, one file each (also where `.install` puts plugins)
│   ├── utils/        # Helpers plugins share (media, downloads, language files)
│   └── sql/          # Plugin installer table
├── core/             # Everything the plugins run on
│   ├── app.js        # Boot sequence and the /health and /status server
│   ├── http-routes.js # Pages and endpoints added by plugins
│   ├── handler.js    # Entry point for incoming messages
│   ├── pipeline/     # Message pipeline: middleware (antibot, antispam, filters, ...) and the command dispatcher
│   ├── session/      # One WhatsApp session: socket, reconnects, manager, features (albums, anti-delete, voicemail)
│   ├── calls/        # Call signaling, audio and video media
│   ├── plugins/      # Command registry and plugin loader
│   ├── db/           # Sequelize setup, models and per-session scoping
│   ├── config/       # Typed settings: schema, store, derived values
│   ├── services/     # Updater and the Render API client
│   ├── constructors/ # Message objects handed to plugins
│   └── private.js    # Private service layer (obfuscated on deploy)
├── external-plugins/ # Optional plugins to `.install`
├── config.js         # Settings object plugins read (config.X)
├── main.js           # Module() and commands, for plugins
├── index.js          # Main entry point
├── temp/             # Temporary files (when TEMP_DIR=temp)
└── package.json      # Dependencies
```

## Support

- [Telegram Group](https://t.me/raganork_in)
- [Official Website](https://raganork.site)

## Legal Notice

⚠️ **Use at your own risk.** This bot uses unofficial WhatsApp Web API methods and may result in temporary or permanent account bans.

- This code is in no way affiliated, authorized, maintained, sponsored or endorsed by WhatsApp or any of its affiliates.
- WhatsApp is a trademark of WhatsApp Inc., registered in the U.S. and other countries.
- This software is provided for educational and research purposes only
- Powered by [Baileys](https://github.com/WhiskeySockets/Baileys)

## License

Copyright (C) 2021-2026 Sourav K. Licensed under the GNU GPL v3 (see [LICENSE](LICENSE)) with the additional terms in [NOTICE](NOTICE).

Forks are welcome. If you publish one, keep the [NOTICE](NOTICE) file, credit Raganork-MD with a link to this repo in your README, and use your own name and logo. Nothing has to be shown inside the bot: what your bot says stays fully yours.

### Official sources

- Code: [github.com/souravkl11/raganork-md](https://github.com/souravkl11/raganork-md)
- Sessions: [raganork.site](https://raganork.site)

Any other repository or session site is unofficial. A session site can read everything your linked WhatsApp account can, so only use one you trust.

---

**Note:** `core/private.js` is obfuscated because it contains the maintainer's private backend endpoints and keys. Everything else is regular source.
