// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { loadBaileys } = require("./helpers");

const BOT_JID = "0@bot";
const PREVIEW_WIDTH = 600;
const FULL_MAX = 2048;

const section = (primitive) => ({ view_model: { primitive, __typename: "GenAISingleLayoutViewModel" } });
const md = (text) => section({ text, __typename: "GenAIMarkdownTextUXPrimitive" });

function tableRows(headers, rows) {
  return [{ is_header: true, cells: headers.map(String) }, ...rows.map((r) => ({ is_header: false, cells: r.map(String) }))];
}

function markdownTable(headers, rows) {
  const line = (cells) => `| ${cells.map(String).join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

function quoteContext(client, quoted) {
  if (!quoted?.key) return {};
  const { key } = quoted;
  const participant = key.fromMe ? client.user.id.replace(/:\d+@/, "@") : key.participant || key.remoteJid;
  return { stanzaId: key.id, participant, quotedMessage: quoted.message };
}

function contextInfo(client, quoted) {
  return {
    forwardingScore: 2,
    isForwarded: true,
    forwardedAiBotMessageInfo: { botJid: BOT_JID },
    forwardOrigin: 4,
    botMessageSharingInfo: { botEntryPointOrigin: 1, forwardScore: 2 },
    ...quoteContext(client, quoted),
  };
}

async function relayRich(client, jid, richResponseMessage, { minimal = false } = {}) {
  const { proto, generateWAMessageFromContent } = await loadBaileys();
  const content = {
    messageContextInfo: minimal
      ? { messageSecret: randomBytes(32), deviceListMetadataVersion: 2 }
      : {
          threadId: [],
          deviceListMetadata: { senderKeyIndexes: [], recipientKeyIndexes: [], recipientKeyHash: "", recipientTimestamp: Math.floor(Date.now() / 1000) },
          deviceListMetadataVersion: 2,
          messageSecret: randomBytes(32),
        },
    richResponseMessage,
  };
  const message = generateWAMessageFromContent(jid, content, { userJid: client.user?.id });
  const { messageContextInfo, ...inner } = message.message;
  message.message = proto.Message.fromObject({ messageContextInfo, botForwardedMessage: { message: inner } });
  await client.relayMessage(jid, message.message, { messageId: message.key.id });
  return message;
}

function unified(client, quoted, sections, fallback) {
  const data = Buffer.from(JSON.stringify({ response_id: randomUUID(), sections }), "utf8");
  return {
    messageType: 1,
    submessages: [{ messageType: 2, messageText: fallback }],
    unifiedResponse: { data },
    contextInfo: contextInfo(client, quoted),
  };
}

function heading(text) {
  if (/^#/.test(text)) return text;
  const [first, ...rest] = text.split("\n");
  const title = first.replace(/^[*_]+\s*(.*?)\s*[*_]+$/, "$1");
  return [`## ${title}`, ...rest].join("\n");
}

const FALLBACK_MAX = 4000;
const clipped = (text) => (text.length > FALLBACK_MAX ? text.slice(0, FALLBACK_MAX) + "…" : text);

async function sendRichTable(client, jid, { title, headers, rows, tables, footer, quoted }) {
  const list = tables || [{ headers, rows }];
  const sections = [
    title && md(heading(title)),
    ...list.flatMap((t) => [tables && t.title && md(t.title), section({ rows: tableRows(t.headers, t.rows), __typename: "GenATableUXPrimitive" })]),
    footer && md("---"),
    footer && md(footer),
  ].filter(Boolean);
  const fallback = clipped([title, ...list.flatMap((t) => [tables && t.title, markdownTable(t.headers, t.rows)]), footer].filter(Boolean).join("\n\n"));
  return relayRich(client, jid, unified(client, quoted, sections, fallback));
}

async function sendRichMarkdown(client, jid, { blocks, quoted }) {
  const sections = blocks.map((b) =>
    typeof b === "string"
      ? md(b)
      : section({ language: b.language || "text", code_blocks: [{ content: b.code, type: "DEFAULT" }], __typename: "GenAICodeUXPrimitive" }),
  );
  const fallback = blocks.map((b) => (typeof b === "string" ? b : "```\n" + b.code + "\n```")).join("\n\n");
  return relayRich(client, jid, unified(client, quoted, sections, clipped(fallback)));
}

async function uploadPlain(sock, body) {
  const conn = await sock.refreshMediaConn(false);
  const token = createHash("sha256").update(body).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  let lastErr;
  for (const { hostname } of conn.hosts) {
    try {
      const url = `https://${hostname}/newsletter/newsletter-image/${token}?auth=${encodeURIComponent(conn.auth)}&token=${token}`;
      const res = await fetch(url, { method: "POST", body, headers: { "Content-Type": "application/octet-stream", Origin: "https://web.whatsapp.com" } });
      const json = await res.json();
      if (!json.direct_path) throw new Error(`rich image upload failed: ${JSON.stringify(json)}`);
      return json.url || `https://mmg.whatsapp.net${json.direct_path}`;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function resized(buffer, maxWidth, quality) {
  const img = await require("jimp").read(buffer);
  if (img.bitmap.width > maxWidth) img.resize(maxWidth, require("jimp").AUTO);
  return img.quality(quality).getBufferAsync("image/jpeg");
}

async function sendRichImage(client, jid, { image, title, headers, rows, tables, footer, tableTitle = "Table", quoted }) {
  const [preview, full] = await Promise.all([resized(image, PREVIEW_WIDTH, 85), resized(image, FULL_MAX, 92)]);
  const previewUrl = await uploadPlain(client, preview);
  const fullUrl = await uploadPlain(client, full);
  const submessages = [
    { messageType: 3, imageMetadata: { imageUrl: { imagePreviewUrl: previewUrl, imageHighResUrl: fullUrl }, imageText: "photo", alignment: 2 } },
    title && { messageType: 2, messageText: title },
    ...(tables || (headers ? [{ title: tableTitle, headers, rows }] : [])).map((t) => ({
      messageType: 4,
      tableMetadata: { title: t.title, rows: tableRows(t.headers, t.rows || []).map((r) => ({ items: r.cells, ...(r.is_header ? { isHeading: true } : {}) })) },
    })),
    footer && { messageType: 2, messageText: footer },
  ].filter(Boolean);
  return relayRich(client, jid, { messageType: 1, submessages, contextInfo: contextInfo(client, quoted) }, { minimal: true });
}

module.exports = { sendRichTable, sendRichImage, sendRichMarkdown };
