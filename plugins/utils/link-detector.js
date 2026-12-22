// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const words = (text) => text.trim().split(/\s+/);

// a bare name.tld with one of these is a link
const DOMAIN_TLDS = words(`
  com org net edu gov mil int info biz xyz online site website store shop tech app dev club vip casino
  icu cyou cfd sbs buzz blog agency digital network solutions cloud host page asia mobi aero coop museum
  ai io co cc tk ga cf gq fm ly ws ac au ch dk gr ru ua cz sk hu ro bg ba al mt lu li mc sm ee lv lt jp
  kr cn hk tw sg th ph vn bd pk lk bt mm kh bn mv af ir iq sy ae qa bh kw eg tn dz sd tz ug rw bi mw zm
  zw za bw sz ls mg sc dj td cg cd ao gw sl lr ci gh tg bj sn br ar cl ec uy bo mx gt bz sv hn cr pa jm
  ht vi ag bb kn lc tt cw sx bq gl ge kz uz tj tm nz fj nr ax
`);

// also ordinary words, chat shorthand or file types ("ok.so", "thanks.np", "main.py"):
// only a link with a path, or on top of another domain ending ("site.co.in")
const WORD_TLDS = words(`
  in so it is me no at be do my to us am as by la de es se si ne et eu il ma sa na ca ad id ke ki ni ve
  im om mu re mo st tr ms mr dm pm kg km cm hr nu uk ps sh py md rs pl fr tf gg np gn gm gf bf tc vc
  ye aw cv cu sr jo ml er pr pt fi ie nl cy va kp lb mk pe gd gy ng cat post name pro
  jobs travel tel xxx arpa business news media social email money finance health fitness sports games game
  music video photo photos art design fashion food hotel book community forum wiki live stream chat link
  click today now top win bet zone space fun life world work best cool one run fan fans guru expert group
  team center style tips tools support help plus red blue pink black gold city land house home love
  zip mov lol wtf men women kim bar beer pizza cafe party dance movie show tv
`);

const wordTLDs = new Set(WORD_TLDS);
const validTLDs = [...DOMAIN_TLDS, ...WORD_TLDS];
const validSet = new Set(validTLDs);

const LINK = new RegExp(
  "https?:\\/\\/\\S+" +
    "|\\bwww\\.[^\\s.]+\\.\\S+" +
    "|(?<![a-z0-9-]|[a-z0-9-]\\.)(?:[a-z0-9][a-z0-9-]*\\.)+" +
    `(?:${validTLDs.join("|")})(?![a-z0-9])(?::\\d+)?(?:\\/\\S*)?`,
  "gi"
);

// a regex for this would be slow on a long run of dots
const TRAILING = new Set(")]}>.,!?;:'\"*_~`");

function isValidTLD(tld) {
  return validSet.has(tld.toLowerCase());
}

function getValidTLDs() {
  return [...validTLDs];
}

function isBareLink(link, before) {
  if (link.includes("/")) return true;
  if (before === "@") return false;
  const labels = link.toLowerCase().replace(/:\d+$/, "").split(".");
  const tld = labels.pop();
  if (!wordTLDs.has(tld)) return true;
  const second = labels.pop();
  return labels.length > 0 && validSet.has(second) && !wordTLDs.has(second);
}

function detectLinks(text) {
  if (!text || typeof text !== "string") return [];
  const links = new Set();
  for (const { 0: match, index } of text.matchAll(LINK)) {
    let end = match.length;
    while (end && TRAILING.has(match[end - 1])) end--;
    const link = match.slice(0, end);
    if (/^https?:?\/*$/i.test(link)) continue;
    if (/^(?:https?:\/\/|www\.)/i.test(link) || isBareLink(link, text[index - 1])) links.add(link);
  }
  return [...links];
}

function hasLinks(text) {
  return detectLinks(text).length > 0;
}

function extractDomain(link) {
  try {
    if (!link.startsWith("http://") && !link.startsWith("https://")) {
      let domain = link.replace(/^www\./, "");

      domain = domain.split("/")[0];
      return domain.toLowerCase();
    }

    const url = new URL(link);
    return url.hostname.replace(/^www\./, "").toLowerCase();
  } catch (error) {
    let domain = link.replace(/^(https?:\/\/)?(www\.)?/, "");
    domain = domain.split("/")[0];
    return domain.toLowerCase();
  }
}

module.exports = {
  validTLDs,
  isValidTLD,
  getValidTLDs,
  detectLinks,
  hasLinks,
  extractDomain,
};
