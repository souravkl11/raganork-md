// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const crypto = require("node:crypto");
const config = require("../config");
const { commands } = require("./plugins/registry");
const { isHatchedId } = require("./session/hatchery");

const MB = 1024 * 1024;
const MAX_PUBLIC_BYTES = 32 * MB;
const MIN_KEY_LENGTH = 16;

class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

// a regex backtracks for seconds on many slashes
function trimSlash(path) {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end--;
  return path.slice(0, end);
}

function fits(route, path) {
  if (!route.prefix) return path === route.path;
  return route.path === "/" || path === route.path || path.startsWith(`${route.path}/`);
}

function findRoutes(path) {
  const wanted = trimSlash(path);
  const rank = ({ http }) => (http.prefix ? http.path.length : Number.MAX_SAFE_INTEGER);
  return commands.filter((cmd) => cmd.http && fits(cmd.http, wanted)).sort((a, b) => rank(b) - rank(a));
}

function listBots(manager) {
  return [...(manager?.bots?.values() || [])]
    .filter((bot) => !bot.hatch)
    .map((bot) => ({
      // without a login this would be the secret session id
      number: bot.authState?.hasAccountId?.() ? bot.authState.getAccountId() : "",
      connected: Boolean(bot.isConnected && bot.sock),
      client: bot.isConnected && bot.sock ? bot.sock : null,
      hatched: isHatchedId(bot.sessionId),
      run: (fn) => bot.inSession(fn),
    }));
}

function resolve(pathname, bots) {
  const [, number, rest] = pathname.match(/^\/(\d{5,20})(\/.*)$/) || [];
  // on a public homepage this would tell strangers which numbers run here
  const scoped = number && trimSlash(rest) !== "/" ? findRoutes(rest) : [];
  const bot = bots.find((b) => number && b.number === number);
  const direct = scoped.length && bot ? [] : findRoutes(pathname);
  if (direct.length || !scoped.length) return { routes: direct, path: pathname };
  return { routes: scoped, path: rest, number, bot };
}

function pickBot(bots, { number, bot }, allAccounts) {
  if (number) {
    if (!bot) throw new HttpError(404, "That number is not on this bot");
    return bot;
  }
  if (allAccounts) return null;
  // the only bot left may be someone else's
  if (bots.length === 1 && !bots[0].hatched && config.SESSION.length <= 1) return bots[0];
  throw new HttpError(400, "Several numbers can run here, put one first in the address: /<phone number>/...");
}

const digest = (value) => crypto.createHash("sha256").update(value).digest();

// null when HTTP_KEY can protect routes; otherwise why not
function keyProblem(key = config.HTTP_KEY) {
  const length = String(key || "").length;
  if (length >= MIN_KEY_LENGTH) return null;
  return length ? "short" : "missing";
}

function checkKey(req, query) {
  const key = String(config.HTTP_KEY || "");
  if (keyProblem(key)) {
    throw new HttpError(403, `Set HTTP_KEY (at least ${MIN_KEY_LENGTH} characters) to use this page`);
  }
  const given = /^Bearer (.+)$/i.exec(req.headers.authorization || "")?.[1] ?? query.key ?? "";
  if (!crypto.timingSafeEqual(digest(given), digest(key))) {
    throw new HttpError(401, "Wrong or missing key", { "WWW-Authenticate": "Bearer" });
  }
}

let publicBytes = 0;

async function readBody(req, { public: open, maxBody }) {
  const limit = maxBody * MB;
  const refuse = (status, text) => new HttpError(status, text, { Connection: "close" });
  if (Number(req.headers["content-length"]) > limit) throw refuse(413, "Body is too large");
  const chunks = [];
  let size = 0;
  try {
    // destroying the request would drop the answer
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (open) publicBytes += chunk.length;
      if (size > limit) throw refuse(413, "Body is too large");
      if (open && publicBytes > MAX_PUBLIC_BYTES) throw refuse(503, "Busy, try again later");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    if (open) publicBytes -= size;
  }
}

function parseBody(raw, type = "") {
  const mime = type.split(";")[0].trim().toLowerCase();
  if (mime === "application/json" || mime.endsWith("+json")) {
    if (!raw.length) return {};
    try {
      return JSON.parse(raw.toString("utf8"));
    } catch {
      throw new HttpError(400, "Body is not valid JSON");
    }
  }
  if (mime === "application/x-www-form-urlencoded") return Object.fromEntries(new URLSearchParams(raw.toString("utf8")));
  if (mime.startsWith("text/")) return raw.toString("utf8");
  return raw;
}

function answer(res, status, text, headers = {}) {
  if (res.writableEnded) return;
  if (res.headersSent) return res.destroy();
  for (const name of res.getHeaderNames()) res.removeHeader(name);
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
  res.end(text);
}

function takes({ http }, method) {
  return !http.methods.length || http.methods.includes(method) || (method === "HEAD" && http.methods.includes("GET"));
}

async function run(req, res, url, bots, target) {
  const { routes } = target;
  const cmd = routes.find((route) => takes(route, req.method));
  if (!cmd) {
    const allowed = [...new Set(routes.flatMap(({ http }) => http.methods))];
    throw new HttpError(405, "Method not allowed", { Allow: allowed.join(", ") });
  }
  const query = Object.fromEntries(url.searchParams);
  if (!cmd.http.public) checkKey(req, query);
  const bot = pickBot(bots, target, cmd.http.allAccounts);

  req.path = target.path;
  req.query = query;
  req.rawBody = await readBody(req, cmd.http);
  req.body = parseBody(req.rawBody, req.headers["content-type"]);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  res.setTimeout(config.CMD_TIMEOUT * 1000, () => res.headersSent || answer(res, 504, "The page took too long"));
  const handler = async () => cmd.function(req, res, { client: bot?.client ?? null, bot, bots });
  await (bot ? bot.run(handler) : handler());
}

const CLIENT_GONE = new Set(["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET", "EPIPE"]);

function handleRoute(req, res, manager) {
  if (!commands.some((cmd) => cmd.http)) return false;
  let url, bots, target;
  try {
    // new URL(req.url, base) reads //x/y as host x
    url = new URL(`http://localhost${req.url}`);
    bots = listBots(manager);
    target = resolve(url.pathname, bots);
  } catch {
    return false;
  }
  if (!target.routes.length) return false;
  // a 404 here would let strangers test which numbers run on this bot
  if (target.number && !target.bot && target.routes.some(({ http }) => http.public)) return false;

  // without this a late write shuts the whole bot down
  res.on("error", (error) => console.error(`[http] ${target.routes[0].http.path}:`, error.message));
  run(req, res, url, bots, target).catch((error) => {
    if (error instanceof HttpError) return answer(res, error.status, error.message, error.headers);
    if (error?.userFacing) return answer(res, 400, error.message);
    if (CLIENT_GONE.has(error?.code) && (req.destroyed || res.destroyed)) return;
    console.error(`[http] ${req.method} ${target.routes[0].http.path} failed:`, error?.stack || error);
    answer(res, 500, "Internal error");
  });
  return true;
}

// a protected route with a bad key only fails when called, so tell the owner at start
function keyWarning() {
  const problem = keyProblem();
  if (!problem || !commands.some((cmd) => cmd.http && !cmd.http.public)) return null;
  return problem === "short"
    ? `HTTP_KEY is shorter than ${MIN_KEY_LENGTH} characters, so plugin pages refuse every request. Any random mix of letters and numbers works.`
    : "Plugins added web pages, but HTTP_KEY is not set, so they refuse every request. Set it to any random mix of letters and numbers.";
}

module.exports = { handleRoute, keyProblem, keyWarning, MIN_KEY_LENGTH };
