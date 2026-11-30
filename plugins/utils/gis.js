// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const REGEX = /\["(\bhttps?:\/\/[^"]+)",(\d+),(\d+)\],null/g;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const ENTITIES = { quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'" };

async function request(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`image search: HTTP ${res.status}`);
  return res.text();
}

async function bingImages(q, query, headers) {
  const params = new URLSearchParams({ mmasync: "1", count: "35", ...query, q });
  const html = await request(`https://www.bing.com/images/async?${params}`, headers);
  const urls = [];
  for (const [, attr] of html.matchAll(/\sm="(\{[^"]*\})"/g)) {
    try {
      const json = attr.replace(/&(quot|amp|lt|gt|#39);/g, (_, e) => ENTITIES[e]);
      const { murl } = JSON.parse(json);
      if (/^https?:\/\//.test(murl)) urls.push(murl);
    } catch {}
  }
  return urls;
}

async function duckImages(q, headers) {
  const page = await request(
    `https://duckduckgo.com/?${new URLSearchParams({ q, iax: "images", ia: "images" })}`,
    headers
  );
  const vqd = page.match(/vqd=["']?([\d-]+)/)?.[1];
  if (!vqd) throw new Error("image search: no vqd token");
  const params = new URLSearchParams({ l: "us-en", o: "json", q, vqd, p: "1" });
  const body = await request(`https://duckduckgo.com/i.js?${params}`, {
    ...headers,
    Referer: "https://duckduckgo.com/",
  });
  return JSON.parse(body).results.map((r) => r.image);
}

// name kept for gist plugins; google blocks scripted searches, so bing with a duckduckgo fallback
async function gis(searchTerm, limit, options = {}) {
  if (!searchTerm || typeof searchTerm !== "string") return [];
  if (typeof options !== "object") return [];

  const { query = {}, userAgent = USER_AGENT } = options;
  const headers = { "User-Agent": userAgent, "Accept-Language": "en-US,en;q=0.9" };
  let urls = [];
  try {
    urls = await bingImages(searchTerm, query, headers);
  } catch (e) {
    console.log("Bing image search failed:", e.message);
  }
  if (!urls.length) {
    try {
      urls = await duckImages(searchTerm, headers);
    } catch (e) {
      console.log("DuckDuckGo image search failed:", e.message);
    }
  }
  return [...new Set(urls)].slice(0, limit);
}

/**
 * @deprecated since 6.2.11
 */
async function pinterestSearch(searchTerm, limit, options = {}) {
  searchTerm = "pinterest " + searchTerm;
  if (!searchTerm || typeof searchTerm !== "string") return [];
  if (typeof options !== "object") return [];

  const {
      query = {},
      userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    } = options,
    body = await fetch(
      `http://www.google.com/search?${new URLSearchParams({
        ...query,
        udm: "2",
        tbm: "isch",
        q: searchTerm,
      })}`,
      { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(30000) }
    ).then((res) => res.text()),
    content = body.slice(
      body.lastIndexOf("ds:1"),
      body.lastIndexOf("sideChannel")
    );

  REGEX.lastIndex = 0;
  let result;
  let urls = [];
  let i = 0;
  while ((result = REGEX.exec(content))) {
    if (result[1].includes("pinimg.com")) {
      if (i == limit) break;
      urls.push(result[1]);
      i++;
    }
  }
  return urls;
}
module.exports = { gis, pinterestSearch };
