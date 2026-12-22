// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { loadBaileys } = require("../helpers");

// filled in once baileys loads: read at call time, never at require time
const bindings = {};

const ready = loadBaileys()
  .then((baileys) => {
    bindings.makeWASocket = baileys.default;
    bindings.DisconnectReason = baileys.DisconnectReason;
    bindings.fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion;
  })
  .catch((err) => {
    console.error("Failed to load baileys:", err.message);
  });

async function liveWebVersion() {
  const res = await fetch("https://web.whatsapp.com/sw.js", { signal: AbortSignal.timeout(5000) });
  const revision = (await res.text()).match(/client_revision\\?":(\d+)/)?.[1];
  return revision ? [2, 3000, Number(revision)] : null;
}

let waVersionPromise = null;
let versionRefused = false;

function retireWaVersion() {
  waVersionPromise = null;
  versionRefused = true;
}

function resolveWaVersion() {
  if (!waVersionPromise) {
    const lookup = (async () => {
      if (process.env.WA_VERSION) {
        const parts = process.env.WA_VERSION.split(/[.,]/).map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) return parts;
      }
      if (versionRefused) {
        const live = await liveWebVersion().catch(() => null);
        if (live) return live;
      }
      try {
        const latest = await Promise.race([
          bindings.fetchLatestBaileysVersion(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), 5000).unref?.(),
          ),
        ]);
        if (latest?.isLatest !== false && Array.isArray(latest?.version)) return latest.version;
      } catch (_) {}
      try {
        const live = await liveWebVersion();
        if (live) return live;
      } catch (_) {}
      return undefined;
    })();
    waVersionPromise = lookup;
    lookup.then((version) => {
      if (!version && waVersionPromise === lookup) waVersionPromise = null;
    });
  }
  return waVersionPromise;
}

module.exports = { bindings, ready, resolveWaVersion, retireWaVersion };
