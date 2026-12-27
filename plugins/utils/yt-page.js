// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const vm = require("vm");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const ORIGIN = "https://www.youtube.com";
const FETCH_TIMEOUT_MS = 25000;
const PAGE_TTL_MS = 20 * 60 * 1000;
const MAX_PAGES = 5;
const PLAYER_IDLE_MS = 5 * 60 * 1000;
const PLAYER_RUN_MS = 20000;
const delays = { gap: 3000, retries: [5000, 15000] };

const URL_FUNCTION =
  /([A-Za-z$_][\w$]*)=function\((\w+),(\w+)=g\.([\w$]+)\[(\d+)\],(\w+)=g\.\4\[\5\]\)\{var (\w+)=g\.([\w$]+)\[(\d+)\]%(\d+);[^{}]{0,120}?\2=new g\.[\w$]+\(\2,!0\);\2\[g\.\4\[\7\^(\d+)\]\]\(g\.\4\[\7\^(\d+)\],g\.\4\[\7\^(\d+)\]\)/;
const PLAYER_GLOBALS = `
var globalThis = this, window = this, self = this, top = this, parent = this;
var setTimeout = () => 0, setInterval = setTimeout, clearTimeout = () => {}, clearInterval = clearTimeout;
var console = { log() {}, warn() {}, error() {} };
var XMLHttpRequest = function () {};
var location = { href: "${ORIGIN}/watch?v=x", hostname: "www.youtube.com", host: "www.youtube.com", protocol: "https:", origin: "${ORIGIN}", pathname: "/watch", search: "?v=x", hash: "" };
var navigator = { userAgent: "${USER_AGENT}", language: "en" };
var document = { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), getElementsByTagName: () => [], querySelector: () => null, addEventListener() {}, documentElement: { style: {} }, head: {}, body: null, cookie: "", location };
var performance = { now: () => 1, timing: {} };`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createUnlocker(source) {
  const found = URL_FUNCTION.exec(source);
  if (!found) throw new Error("the player changed, no url function found");
  const [text, name, , , strings, , , , state] = found;
  const [slot, modulus, set, alr, yes] = found.slice(9).map(Number);

  const context = vm.createContext(Object.create(null));
  vm.runInContext(PLAYER_GLOBALS, context);
  const exported = `${name}=g.__url=${text.slice(name.length + 1)}`;
  const code = source.slice(0, found.index) + exported + source.slice(found.index + text.length);
  let startupError;
  try {
    vm.runInContext(code, context, { timeout: PLAYER_RUN_MS });
  } catch (err) {
    startupError = err;
  }
  const g = vm.runInContext("typeof _yt_player === 'undefined' ? null : _yt_player", context);
  if (!g?.__url) throw new Error(`the player did not start: ${startupError?.message}`);

  const table = g[strings];
  const states = [];
  for (let i = 0; i < modulus; i++) {
    if (table[i ^ set] === "set" && table[i ^ alr] === "alr" && table[i ^ yes] === "yes") states.push(i);
  }

  return (n) => {
    for (const value of states) {
      g[state][slot] = value;
      const url = g.__url(`https://x.googlevideo.com/videoplayback?expire=1&n=${encodeURIComponent(n)}`, "", "");
      const methods = Object.getPrototypeOf(url);
      for (const key of Object.getOwnPropertyNames(methods)) {
        if (["constructor", "clone", "set", "get"].includes(key) || typeof url[key] !== "function") continue;
        g[state][slot] = value;
        try {
          url[key]();
        } catch (_) {}
      }
      const unlocked = url.get("n");
      if (unlocked && unlocked !== n) return String(unlocked);
    }
    throw new Error("the player did not unlock the link");
  };
}

function objectAfter(html, marker) {
  const at = html.search(marker);
  const start = at < 0 ? -1 : html.indexOf("{", at);
  if (start < 0) return null;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  return null;
}

function parsePage(html) {
  return {
    response: objectAfter(html, /ytInitialPlayerResponse\s*=\s*\{/),
    playerPath: /"(?:PLAYER_JS_URL|jsUrl)":\s*"(\/s\/player\/[\w./-]+\.js)"/.exec(html)?.[1],
    signedIn: /"LOGGED_IN":\s*true/.test(html),
    clientVersion: /"INNERTUBE_CLIENT_VERSION":\s*"([\d.]+)"/.exec(html)?.[1],
  };
}

function refused(message, code = "YT_IP_BLOCKED") {
  const error = new Error(message);
  error.code = code;
  return error;
}

const get = (url, headers = {}) =>
  fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9", ...headers },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

let queue = Promise.resolve();
let lastPageAt = 0;

function fetchPage(videoId, cookie) {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      await sleep(Math.max(0, lastPageAt + delays.gap - Date.now()));
      const res = await get(`${ORIGIN}/watch?v=${videoId}&hl=en`, { Cookie: cookie });
      lastPageAt = Date.now();
      if (res.ok) return parsePage(await res.text());
      await res.body?.cancel();
      if (res.status !== 429) throw refused(`HTTP ${res.status}`);
      if (attempt >= delays.retries.length) throw refused("HTTP 429", "YT_RATE_LIMITED");
      await sleep(delays.retries[attempt]);
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

let player = null;

function unlockerFor(playerPath) {
  if (player?.path !== playerPath) {
    clearTimeout(player?.timer);
    const entry = { path: playerPath };
    entry.unlocker = (async () => {
      const res = await get(ORIGIN + playerPath);
      if (!res.ok) throw new Error(`player HTTP ${res.status}`);
      return createUnlocker(await res.text());
    })();
    entry.unlocker.catch(() => {
      if (player === entry) player = null;
    });
    player = entry;
  }
  const current = player;
  clearTimeout(current.timer);
  current.timer = setTimeout(() => {
    if (player === current) player = null;
  }, PLAYER_IDLE_MS);
  current.timer.unref();
  return current.unlocker;
}

async function unlock(url, playerPath, decipher) {
  if (!playerPath) throw new Error("no player in the watch page");
  const playerId = playerPath.split("/")[3];
  const link = new URL(url);
  const n = link.searchParams.get("n");
  if (!n) return url;
  if (!/tcl/.test(playerPath)) return decipher(url, playerId);
  const unlocker = await unlockerFor(`/s/player/${playerId}/player_es6_tcl.vflset/en_US/base.js`);
  link.searchParams.set("n", unlocker(n));
  return link.toString();
}

const pages = new Map();

async function loadPage(videoId, cookie, decipher) {
  const { response, playerPath, clientVersion, signedIn } = await fetchPage(videoId, cookie);
  const status = response?.playabilityStatus;
  if (!status) throw new Error("no video data in the watch page");
  const problem = `${status.status}${status.reason ? ` (${status.reason})` : ""}`;
  if (status.status === "LOGIN_REQUIRED" && !signedIn) throw refused("YT_COOKIE is signed out or expired", "YT_COOKIE_EXPIRED");
  if (status.status === "LOGIN_REQUIRED" && /not a bot/i.test(status.reason)) throw refused(problem);
  if (status.status !== "OK") {
    const error = new Error(problem);
    error.playability = status.status;
    throw error;
  }
  const url = response.streamingData?.serverAbrStreamingUrl;
  if (!url) throw new Error("no SABR stream in the watch page");
  return { response, clientVersion, streamingUrl: await unlock(url, playerPath, decipher) };
}

function getPage(videoId, cookie, decipher) {
  const hit = pages.get(videoId);
  if (hit && hit.cookie === cookie && Date.now() - hit.at < PAGE_TTL_MS) return hit.promise;
  const entry = { cookie, at: Date.now(), promise: loadPage(videoId, cookie, decipher) };
  entry.promise.catch(() => {
    if (pages.get(videoId) === entry) pages.delete(videoId);
  });
  pages.delete(videoId);
  pages.set(videoId, entry);
  if (pages.size > MAX_PAGES) pages.delete(pages.keys().next().value);
  return entry.promise;
}

const mediaFetch = (url, init = {}) => {
  const headers = new Headers(init.headers);
  headers.set("User-Agent", USER_AGENT);
  headers.set("Origin", ORIGIN);
  headers.set("Referer", `${ORIGIN}/`);
  return fetch(url, { ...init, headers });
};

module.exports = {
  getPage,
  forgetPage: (videoId) => pages.delete(videoId),
  mediaFetch,
  _internals: { createUnlocker, parsePage, delays },
};
