// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Reader } = require("protobufjs/minimal");

let installed = false;
const UNWRAPPED = Symbol("unwrapped");

function decodeTracked(original, r, l, e, n) {
  if (r && typeof r.pos === "number" && r.buf) {
    const start = r.pos;
    const msg = original(r, l, e, n);
    return [msg, r.buf.subarray(start, r.pos)];
  }
  return [original(r, l, e, n), r];
}

function eachVarint(bytes, wanted, onField) {
  if (!bytes?.length) return;
  const reader = Reader.create(bytes);
  try {
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      const no = tag >>> 3;
      const wireType = tag & 7;
      if (wanted.has(no) && wireType === 0) onField(no, reader.uint32());
      else reader.skipType(wireType);
    }
  } catch {}
}

function cloneWithout(m, keys) {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(m)), m);
  for (const key of keys) delete copy[key];
  return copy;
}

function moveToEnd(obj, key) {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return;
  const value = obj[key];
  delete obj[key];
  obj[key] = value;
}

function extendType(Type, fields, flags = []) {
  if (fields.length) {
    const byNo = new Map(fields.map((f) => [f.no, f]));

    const decode = Type.decode;
    Type.decode = function (r, l, e, n) {
      const [m, bytes] = decodeTracked(decode, r, l, e, n);
      eachVarint(bytes, new Set(byNo.keys()), (no, value) => {
        m[byNo.get(no).name] = value;
      });
      return m;
    };

    const encode = Type.encode;
    Type.encode = function (m, w, q) {
      w = encode(m, w, q);
      for (const f of fields) if (m[f.name] != null) w.uint32(f.no << 3).uint32(m[f.name]);
      return w;
    };
  }

  const names = [...fields.map((f) => f.name), ...flags];
  const toObject = Type.toObject;
  Type.toObject = function (m, o, q) {
    const obj = toObject(m, o, q);
    for (const name of names) if (m?.[name] != null && m[name] !== false) obj[name] = m[name];
    return obj;
  };

  const fromObject = Type.fromObject;
  Type.fromObject = function (d, n) {
    const m = fromObject(d, n);
    if (m === d || !d) return m;
    for (const f of fields) if (d[f.name] != null) m[f.name] = d[f.name];
    for (const flag of flags) if (d[flag]) m[flag] = true;
    return m;
  };
}

function install(proto) {
  if (installed || !proto?.Message?.FutureProofMessage) return;
  installed = true;
  const { Message, ContextInfo } = proto;
  const { StickerMessage, ImageMessage, VideoMessage } = Message;

  extendType(ImageMessage, [], ["instant"]);
  extendType(VideoMessage, [], ["instant"]);
  extendType(proto.MessageContextInfo, [{ no: 29, name: "afterReadDuration" }]);

  const OUTER_KEYS = ["messageContextInfo", "senderKeyDistributionMessage"];
  const wrappers = [
    { name: "audioStickerMessage", key: "stickerMessage", futureProof: true, when: (v) => v.audioMessage },
    { name: "instantImageMessage", key: "imageMessage", when: (v) => v.instant },
    { name: "instantVideoMessage", key: "videoMessage", when: (v) => v.instant },
  ];
  const wrapperNames = ["spoilerMessage", ...wrappers.map((x) => x.name)];

  const takeInner = (msg, wrapper) => {
    const inner = wrapper?.message;
    for (const key of Object.keys(inner || {})) if (msg[key] == null) msg[key] = inner[key];
  };

  const messageDecode = Message.decode;
  Message.decode = function (r, l, e, n) {
    const msg = messageDecode(r, l, e, n);
    let found = false;
    if (msg.spoilerMessage != null) {
      takeInner(msg, msg.spoilerMessage);
      msg.spoiler = true;
      found = true;
    }
    for (const x of wrappers) {
      const value = msg[x.name];
      if (value == null) continue;
      found = true;
      if (x.futureProof) takeInner(msg, value);
      else if (msg[x.key] == null) {
        msg[x.key] = value;
        value.instant = true;
      }
    }
    if (found) {
      for (const name of wrapperNames) delete msg[name];
      for (const key of OUTER_KEYS) moveToEnd(msg, key);
    }
    return msg;
  };

  const messageEncode = Message.encode;
  Message.encode = function (m, w, q) {
    if (!m || m[UNWRAPPED]) return messageEncode(m, w, q);
    if (m.spoiler) {
      const out = {};
      for (const key of OUTER_KEYS) if (m[key] != null) out[key] = m[key];
      out.spoilerMessage = { message: cloneWithout(m, ["spoiler", ...OUTER_KEYS]) };
      return messageEncode(out, w, q);
    }
    const active = wrappers.filter((x) => m[x.key] && x.when(m[x.key]));
    if (!active.length) return messageEncode(m, w, q);
    const out = cloneWithout(m, active.map((x) => x.key));
    for (const x of active) {
      if (x.futureProof) out[x.name] = { message: { [x.key]: m[x.key], [UNWRAPPED]: true } };
      else out[x.name] = m[x.key];
    }
    return messageEncode(out, w, q);
  };

  const messageToObject = Message.toObject;
  Message.toObject = function (m, o, q) {
    const obj = messageToObject(m, o, q);
    if (m?.spoiler) obj.spoiler = true;
    return obj;
  };

  const messageFromObject = Message.fromObject;
  Message.fromObject = function (d, n) {
    const m = messageFromObject(d, n);
    if (m === d || !d) return m;
    if (d.spoiler) m.spoiler = true;
    return m;
  };

  const contextEncode = ContextInfo.encode;
  ContextInfo.encode = function (m, w, q) {
    const quoted = m?.quotedMessage;
    const active = quoted ? wrappers.filter((x) => quoted[x.key] && x.when(quoted[x.key])) : [];
    if (!active.length) return contextEncode(m, w, q);
    const plainQuoted = { ...quoted };
    for (const x of active) {
      const strip = x.key === "stickerMessage" ? ["emojis", "audioMessage"] : ["instant"];
      plainQuoted[x.key] = cloneWithout(quoted[x.key], strip);
    }
    return contextEncode({ ...m, quotedMessage: plainQuoted }, w, q);
  };
}

module.exports = { install };
