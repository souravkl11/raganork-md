// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const CAPABILITY_OFFER = Buffer.from([0x01, 0x05, 0xf7, 0x09, 0xe0, 0xbb, 0x13]);
const CAPABILITY_VIDEO_OFFER = Buffer.from([0x01, 0x05, 0xf7, 0x09, 0xe0, 0xfa, 0x13]);
const CAPABILITY_PREACCEPT = Buffer.from([0x01, 0x05, 0xf7, 0x09, 0xe0, 0xbb, 0x07]);

const children = (node) => (Array.isArray(node?.content) ? node.content : []);
const child = (node, tag) => children(node).find((c) => c.tag === tag);
const bytes = (node) => {
  const c = node?.content;
  if (c instanceof Uint8Array) return Buffer.from(c);
  if (typeof c === "string") return Buffer.from(c);
  return null;
};

function findDeep(node, tag) {
  if (!node) return null;
  if (node.tag === tag) return node;
  for (const c of children(node)) {
    const found = findDeep(c, tag);
    if (found) return found;
  }
  return null;
}

const audio = (rate) => ({ tag: "audio", attrs: { enc: "opus", rate } });

const videoOffer = () => ({
  tag: "video",
  attrs: { enc: "h.264", dec: "H264", screen_width: "1920", screen_height: "1080", device_orientation: "0" },
});

function action(tag, callId, creator, content) {
  return { tag, attrs: { "call-id": callId, "call-creator": creator }, content };
}

function wrap(to, id, act) {
  const attrs = { to };
  if (id) attrs.id = id;
  return { tag: "call", attrs, content: [act] };
}

function buildOffer({ callId, to, creator, encs, privacyToken, deviceIdentity, video, id }) {
  const content = [];
  if (privacyToken?.length) content.push({ tag: "privacy", attrs: {}, content: privacyToken });
  content.push(audio("8000"), audio("16000"));
  // the server refuses the offer if the children are out of order
  if (video) content.push(videoOffer());
  content.push({ tag: "net", attrs: { medium: "3" } });
  content.push({ tag: "capability", attrs: { ver: "1" }, content: video ? CAPABILITY_VIDEO_OFFER : CAPABILITY_OFFER });
  if (encs.length > 1) {
    content.push({ tag: "destination", attrs: {}, content: encs });
  } else if (encs.length === 1) {
    content.push(child(encs[0], "enc"));
  }
  content.push({ tag: "encopt", attrs: { keygen: "2" } });
  if (deviceIdentity) content.push({ tag: "device-identity", attrs: {}, content: deviceIdentity });
  return wrap(to, id, action("offer", callId, creator, content));
}

function buildPreaccept({ callId, to, creator, id }) {
  return wrap(
    to,
    id,
    action("preaccept", callId, creator, [
      audio("16000"),
      { tag: "encopt", attrs: { keygen: "2" } },
      { tag: "capability", attrs: { ver: "1" }, content: CAPABILITY_PREACCEPT },
    ]),
  );
}

function buildAccept({ callId, to, creator, id }) {
  return wrap(
    to,
    id,
    action("accept", callId, creator, [
      audio("16000"),
      { tag: "net", attrs: { medium: "2" } },
      { tag: "encopt", attrs: { keygen: "2" } },
      { tag: "metadata", attrs: { peer_abtest_bucket_id_list: "125208,94276" } },
    ]),
  );
}

function buildRelayLatency({ callId, to, creator, latencyMs, relayName, address, id }) {
  return wrap(
    to,
    id,
    action("relaylatency", callId, creator, [
      {
        tag: "te",
        attrs: { latency: String(0x02000000 + latencyMs), relay_name: relayName },
        content: address,
      },
    ]),
  );
}

function buildTerminate({ callId, to, creator, reason, id }) {
  const attrs = { "call-id": callId, "call-creator": creator };
  if (reason) attrs.reason = reason;
  return wrap(to, id, { tag: "terminate", attrs });
}

function buildReject({ callId, to, creator, id }) {
  return wrap(to, id, { tag: "reject", attrs: { "call-id": callId, "call-creator": creator } });
}

function decodeLatency(value) {
  const v = Number.parseInt(value, 10);
  return Number.isFinite(v) && v >= 0x02000000 ? v - 0x02000000 : 0;
}

function parseRelay(node) {
  const relay = findDeep(node, "relay");
  if (!relay) return null;
  const key = bytes(child(relay, "key"));
  const tokens = [];
  for (const c of children(relay)) {
    if (c.tag !== "token") continue;
    const b = bytes(c);
    if (!b) continue;
    const id = c.attrs?.id !== undefined ? Number.parseInt(c.attrs.id, 10) : tokens.length;
    if (!Number.isInteger(id) || id < 0 || id >= 64) continue;
    while (tokens.length <= id) tokens.push(null);
    tokens[id] = b;
  }
  const endpoints = [];
  let peerJid = null;
  const peerPid = relay.attrs?.peer_pid;
  for (const c of children(relay)) {
    if (c.tag === "participant" && peerPid && c.attrs?.pid === peerPid) {
      peerJid = c.attrs.jid || null;
      continue;
    }
    if (c.tag !== "te2") continue;
    const b = bytes(c);
    if (!b || b.length !== 6) continue;
    endpoints.push({
      name: c.attrs?.relay_name || "",
      ip: `${b[0]}.${b[1]}.${b[2]}.${b[3]}`,
      port: b.readUInt16BE(4),
      tokenId: Number.parseInt(c.attrs?.token_id || "0", 10) || 0,
      authTokenId: Number.parseInt(c.attrs?.auth_token_id || "0", 10) || 0,
      fna: c.attrs?.is_fna === "1",
    });
  }
  return { callId: relay.attrs?.["call-id"] || "", key, tokens, endpoints, peerJid };
}

function relayForMedia(relay) {
  return {
    key: relay.key ? relay.key.toString("base64") : "",
    tokens: relay.tokens.map((t) => (t ? t.toString("base64") : null)),
    endpoints: relay.endpoints,
  };
}

module.exports = {
  children,
  child,
  bytes,
  findDeep,
  buildOffer,
  buildPreaccept,
  buildAccept,
  buildRelayLatency,
  buildTerminate,
  buildReject,
  decodeLatency,
  parseRelay,
  relayForMedia,
};
