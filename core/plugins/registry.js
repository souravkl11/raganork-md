// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const path = require("path");
const config = require("../../config");

const commands = [];
let currentSource = null;

const VALID_EVENTS = ["photo", "image", "text", "button", "group-update", "message", "start"];

function escapeRegex(str) {
  return String(str).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function buildHandlerPrefix(rawHandlers, allowNoPrefix) {
  if (rawHandlers === "^" || rawHandlers === "" || rawHandlers == null) {
    return "^";
  }

  const handlersStr = String(rawHandlers);

  if (handlersStr.length > 1 && handlersStr[0] === handlersStr[1]) {
    const literal = `^${escapeRegex(handlersStr)}`;
    return allowNoPrefix ? `${literal}?` : literal;
  }

  const parts = Array.from(handlersStr)
    .map((h) => escapeRegex(h))
    .filter(Boolean);

  if (parts.length === 0) {
    return "^";
  }

  const group = `^(?:${parts.join("|")})`;
  return allowNoPrefix ? `${group}?` : group;
}

// read at call time so plugins see db-loaded HANDLERS
function currentHandlerPrefix() {
  const raw = config.HANDLERS === "false" ? "^" : config.HANDLERS;
  return buildHandlerPrefix(raw, Boolean(config.MULTI_HANDLERS));
}

function helpPrefix() {
  return config.HANDLERS !== "false" ? config.HANDLERS.split("")[0] : "";
}

function compilePattern(info) {
  const prefix = (info.handler ?? true) ? currentHandlerPrefix() : "";
  return new RegExp(`${prefix}${info.pattern}`, "s");
}

// cached per (prefix, pattern); no g flag so sharing across sessions is safe
const MAX_CACHED_PREFIXES = 16;
const patternCache = new Map();

function patternFor(cmd) {
  if (cmd.rawPattern === undefined || cmd.useHandler === false) return cmd.pattern;
  const prefix = currentHandlerPrefix();
  let byPattern = patternCache.get(prefix);
  if (!byPattern) {
    if (patternCache.size >= MAX_CACHED_PREFIXES) {
      patternCache.delete(patternCache.keys().next().value);
    }
    byPattern = new Map();
    patternCache.set(prefix, byPattern);
  }
  let pattern = byPattern.get(cmd.rawPattern);
  if (!pattern) {
    pattern = new RegExp(`${prefix}${cmd.rawPattern}`, "s");
    byPattern.set(cmd.rawPattern, pattern);
  }
  return pattern;
}

const RESERVED_PATHS = ["/health", "/status"];

function httpRoute(info, func) {
  const on = info.on;
  if (typeof on !== "string" || !/^\/([\w.~-]+\/)*([\w.~-]+|\*)?$/.test(on)) {
    throw new Error(`An http module needs a path such as on: "/notify" or "/notify/*", got ${JSON.stringify(on)}`);
  }
  if (info.pattern !== undefined) throw new Error(`The http module ${on} cannot also have a pattern`);
  if (typeof func !== "function") throw new Error(`The http module ${on} has no handler`);
  const prefix = on.endsWith("*");
  const route = on.replace(/\*$/, "").replace(/\/$/, "") || "/";
  if (RESERVED_PATHS.includes(route)) throw new Error(`${route} belongs to the bot`);
  const methods = [info.method ?? []].flat().map((m) => String(m).toUpperCase());
  const maxBody = info.maxBody ?? 1;
  if (!(maxBody > 0 && maxBody <= 32)) throw new Error(`The http module ${on} needs a maxBody from 1 to 32 (MB)`);
  const same = commands.find(({ http }) => http && http.path === route && http.prefix === prefix &&
    (!methods.length || !http.methods.length || methods.some((m) => http.methods.includes(m))));
  if (same) console.warn(`[http] ${on} is already taken${same.source ? ` by ${path.basename(same.source)}` : ""}, the first one answers`);
  return { path: route, prefix, methods, maxBody, public: info.public === true, allAccounts: info.allAccounts === true };
}

function commandName(cmd) {
  let source = cmd.rawPattern;
  if (source === undefined) {
    if (cmd.pattern === undefined) return "";
    source = cmd.pattern instanceof RegExp ? cmd.pattern.source : String(cmd.pattern);
    const prefix = currentHandlerPrefix();
    if (cmd.useHandler !== false && source.startsWith(prefix)) source = source.slice(prefix.length);
  }
  return String(source).match(/[a-z0-9]+/i)?.[0].toLowerCase() ?? "";
}

function Module(info, func) {
  const route = info.http ? httpRoute(info, func) : null;
  // without an explicit fromMe, follow MODE at dispatch time (enumerable getter so plugins
  // listing commands still see it)
  let explicitFromMe = info.fromMe;
  const commandInfo = {
    get fromMe() {
      return explicitFromMe ?? config.isPrivate;
    },
    set fromMe(value) {
      explicitFromMe = value;
    },
    desc: info.desc ?? "",
    usage: info.usage ?? "",
    excludeFromCommands: info.excludeFromCommands ?? false,
    warn: info.warn ?? "",
    use: info.use ?? "",
    function: func,
  };

  if (info.on === undefined && info.pattern === undefined) {
    commandInfo.on = "message";
    commandInfo.fromMe = false;
  } else if (info.on !== undefined && VALID_EVENTS.includes(info.on)) {
    commandInfo.on = info.on;
    if (info.pattern !== undefined) commandInfo.pattern = compilePattern(info);
  } else if (info.pattern !== undefined) {
    commandInfo.pattern = compilePattern(info);
  }

  const hidden = (name, value) =>
    Object.defineProperty(commandInfo, name, { value, enumerable: false, writable: true });
  hidden("source", currentSource);
  if (typeof info.name === "string" && info.name.trim()) hidden("name", info.name.trim());
  if (info.bypassQueue) hidden("bypassQueue", true);
  if (info.status) hidden("status", true);
  if (info.offline) hidden("offline", true);
  if (info.adminOnly) hidden("adminOnly", true);
  if (info.followUp) hidden("followUp", true);
  if (route) hidden("http", route);
  if (commandInfo.pattern !== undefined) {
    hidden("rawPattern", info.pattern);
    hidden("useHandler", info.handler ?? true);
  }

  commands.push(commandInfo);
  return commandInfo;
}

function setCurrentSource(file) {
  currentSource = file;
}

function withSource(file, fn) {
  const previous = currentSource;
  currentSource = file;
  try {
    return fn();
  } finally {
    currentSource = previous;
  }
}

function unload(file) {
  const abs = path.resolve(file);
  let removed = 0;
  for (let i = commands.length - 1; i >= 0; i--) {
    if (commands[i].source === abs) {
      commands.splice(i, 1);
      removed++;
    }
  }
  try {
    delete require.cache[require.resolve(abs)];
  } catch (_) {
    delete require.cache[abs];
  }
  return removed;
}

module.exports = {
  Module,
  commands,
  buildHandlerPrefix,
  currentHandlerPrefix,
  helpPrefix,
  patternFor,
  commandName,
  setCurrentSource,
  withSource,
  unload,
};
