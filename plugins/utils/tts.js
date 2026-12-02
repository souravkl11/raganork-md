// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const LOCALES = { spanish: "es", brazilian: "pt-BR", chinese: "zh-CN", turkish: "tr", indonesian: "id", french: "fr" };

const TAG = /\{\s*([\p{L}\p{M}\p{N}.\- ]{1,40}?)\s*\}/gu;

const normal = (s) => String(s).toLowerCase().replace(/[\s-]/g, "");
const languageOf = (voice) => voice.locale.split("-")[0].toLowerCase();

const shortName = (voice) =>
  voice.voice
    .slice(voice.locale.length + 1)
    .replace(/Neural$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2");

const displayLocale = (language) => LOCALES[String(language || "").toLowerCase()] || "en";

function namer(type, locale) {
  const display = new Intl.DisplayNames([locale], { type, style: type === "region" ? "short" : "long" });
  return (code) => {
    try {
      return display.of(code) || code;
    } catch {
      return code;
    }
  };
}

function findLanguage(voices, word, locale) {
  const wanted = normal(word);
  const exact = voices.find((v) => normal(v.locale) === wanted);
  if (exact && word.includes("-")) return exact.locale;
  const codes = [...new Set(voices.map(languageOf))];
  const english = namer("language", "en");
  const local = namer("language", locale);
  return codes.find((c) => c === wanted || normal(english(c)) === wanted || normal(local(c)) === wanted) || null;
}

function findVoice(voices, word) {
  const wanted = normal(word);
  return voices.find((v) => normal(v.voice) === wanted || normal(shortName(v)) === wanted) || null;
}

function parseTags(input, voices, locale) {
  const options = { speed: 1, gender: null, lang: null, voice: null, unknown: null };
  const text = input.replace(TAG, (whole, tag) => {
    const lower = tag.toLowerCase();
    const speed = /^\d+(\.\d+)?x?$/.test(lower) ? parseFloat(lower) : NaN;
    if (lower === "male" || lower === "female") options.gender = lower;
    else if (speed >= 0.5 && speed <= 2) options.speed = speed;
    else if (!Number.isNaN(speed)) return whole;
    else if (!voices.length && /^[a-z]{2,3}$/.test(lower)) options.lang = lower;
    else {
      const lang = findLanguage(voices, tag, locale);
      const voice = lang ? null : findVoice(voices, tag);
      if (lang) options.lang = lang;
      else if (voice) options.voice = voice.voice;
      else if (voices.length) options.unknown = tag;
      else return whole;
    }
    return "";
  });
  if (options.voice) options.lang = options.voice.split("-")[0];
  return { ...options, text: text.trim() };
}

function languageList(voices, locale) {
  const name = namer("language", locale);
  return [...new Set(voices.map(languageOf))]
    .map((code) => ({ code, label: name(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale))
    .map(({ code, label }) => `• ${label} — ${code}`)
    .join("\n");
}

function regionLabel(code, locale) {
  const [, ...parts] = code.split("-");
  const region = parts.find((p) => /^([A-Z]{2}|\d{3})$/.test(p));
  if (!region) return code;
  const extra = parts.filter((p) => p !== region).map((p) => p[0].toUpperCase() + p.slice(1));
  return namer("region", locale)(region) + (extra.length ? ` (${extra.join(" ")})` : "");
}

function voiceList(voices, code, locale) {
  const wanted = normal(code);
  const found = voices.filter((v) => languageOf(v) === wanted || normal(v.locale) === wanted);
  if (!found.length) return null;
  const byRegion = new Map();
  for (const v of found) byRegion.set(v.locale, [...(byRegion.get(v.locale) || []), v]);
  const body = [...byRegion]
    .map(([region, list]) => [regionLabel(region, locale), list])
    .sort(([a], [b]) => a.localeCompare(b, locale))
    .map(([label, list]) => {
      const lines = [
        ["♀️", list.filter((v) => v.gender !== "Male")],
        ["♂️", list.filter((v) => v.gender === "Male")],
      ]
        .filter(([, group]) => group.length)
        .map(([icon, group]) => `${icon} ${group.map(shortName).join(", ")}`);
      if (byRegion.size > 1) lines.unshift(`*${label}*`);
      return lines.join("\n");
    })
    .join("\n\n");
  const example = found.find((v) => v.gender !== "Male") || found[0];
  return {
    title: namer("language", locale)(languageOf(found[0])),
    body,
    example: shortName(example).toLowerCase(),
  };
}

module.exports = { displayLocale, findLanguage, parseTags, languageList, voiceList };
