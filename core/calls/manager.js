// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const crypto = require("crypto");
const { EventEmitter } = require("events");
const config = require("../../config");
const media = require("./media");
const S = require("./stanza");
const { loadBaileys } = require("../helpers");

const { logger } = config;

const RING_TIMEOUT_MS = 60_000;

const live = new Map();
media.on("event", (key, event, detail) => live.get(key)?._media(event, detail));
media.on("pcm", (key, pcm) => live.get(key)?._audio(pcm));
media.on("video", (key, frame) => live.get(key)?._video(frame));
media.on("log", (level, msg) => logger[level]?.(msg));
media.on("exit", () => {
  for (const call of live.values()) if (call.mediaStarted) call._media("ended", "media engine exited");
});

const codeError = (code, message) => Object.assign(new Error(message), { code });

class Call extends EventEmitter {
  constructor(manager, { id, peer, direction }) {
    super();
    this.manager = manager;
    this.id = id;
    this.key = `${manager.bot.sessionId || ""}|${id}`;
    this.peer = peer;
    this.direction = direction;
    this.state = direction === "out" ? "calling" : "ringing";
    this.startedAt = Date.now();
    this.activeAt = null;
    this.endReason = null;
    this.callKey = null;
    this.relay = null;
    this.selfLid = null;
    this.peerLid = null;
    this.creator = null;
    this.from = null;
    this.acceptPending = false;
    this.answered = false;
    this.isVideo = false;
    this.pendingActive = false;
    this.mediaStarted = false;
    this.timer = null;
  }

  get ended() {
    return this.state === "ended";
  }

  answer() {
    return this.manager._answer(this);
  }

  reject() {
    return this.manager._reject(this);
  }

  hangup() {
    return this.manager._hangup(this);
  }

  play(pcm) {
    if (!this.ended) media.play(this.key, pcm);
  }

  playVideo(h264) {
    if (!this.ended) media.playVideo(this.key, h264);
  }

  stopPlayback() {
    if (!this.ended) media.clear(this.key);
  }

  _emit(event, ...args) {
    this.manager.bot.inSession(() => {
      try {
        this.emit(event, ...args);
      } catch (err) {
        logger.warn({ callId: this.id, err }, `call ${event} listener failed`);
      }
    });
  }

  _setState(state) {
    if (this.state === state || this.ended) return;
    this.state = state;
    if (state === "active") this.activeAt = Date.now();
    this._emit("state", state);
  }

  _media(event, detail) {
    switch (event) {
      case "relay":
        logger.debug({ callId: this.id, relay: detail }, "call relay connected");
        if (this.answered && this.state !== "active") this._setState("connecting");
        break;
      case "active":
        if (!this.answered) {
          this.pendingActive = true;
          break;
        }
        this._setState("active");
        this._emit("ready");
        break;
      case "played":
        this._emit("played");
        break;
      case "stats":
        logger.debug({ callId: this.id, stats: detail }, "call media stats");
        break;
      case "error":
        logger.warn({ callId: this.id, detail }, "call media error");
        break;
      case "ended":
        this.mediaStarted = false;
        if (!this.ended) {
          logger.warn({ callId: this.id, detail }, "call media stopped, hanging up");
          this.manager._hangup(this, detail ? `media: ${detail}` : "media");
        }
        break;
    }
  }

  // media can be flowing before the call is picked up
  _answered() {
    this.answered = true;
    if (!this.pendingActive || this.ended) return;
    this.pendingActive = false;
    this._setState("active");
    this._emit("ready");
  }

  _audio(pcm) {
    if (!this.ended) this._emit("audio", pcm);
  }

  _video(frame) {
    if (!this.ended) this._emit("video", frame);
  }
}

const isLid = (jid) => typeof jid === "string" && jid.endsWith("@lid");
const userOf = (jid) => (jid || "").split("@")[0].split(":")[0];
const serverOf = (jid) => (jid || "").split("@")[1] || "";
const deviceOf = (jid) => (jid || "").split("@")[0].split(":")[1] || "";

const sameDevice = (a, b) => userOf(a) === userOf(b) && (deviceOf(a) || "0") === (deviceOf(b) || "0");

const isSibling = (call, from) =>
  call.direction === "out" &&
  call.answered &&
  !sameDevice(from, call.from) &&
  Boolean(call.candidates?.some((device) => sameDevice(device, from)));

function preferQualifiedPeer(current, signaled) {
  if (!signaled) return current;
  if (
    current &&
    userOf(current) === userOf(signaled) &&
    serverOf(current) === serverOf(signaled) &&
    deviceOf(current) &&
    !deviceOf(signaled)
  ) {
    return current;
  }
  return signaled;
}

class CallManager {
  constructor(bot) {
    this.bot = bot;
    this.calls = new Map();
    this.incomingHandlers = new Set();
  }

  get sock() {
    return this.bot.sock;
  }

  attach(sock) {
    if (!sock?.ws?.on) return;
    sock.ws.on("CB:call", (node) =>
      this.bot.inSession(() =>
        this._onCallNode(node).catch((err) => logger.warn({ err }, "call signaling failed")),
      ),
    );
  }

  onIncoming(fn, enabled = () => true) {
    const handler = { fn, enabled };
    this.incomingHandlers.add(handler);
    return () => this.incomingHandlers.delete(handler);
  }

  active() {
    return [...this.calls.values()].filter((c) => !c.ended);
  }

  available() {
    return media.available();
  }

  _selfLid() {
    const me = this.sock?.authState?.creds?.me;
    const lid = me?.lid;
    if (!lid) throw codeError("NO_LID", "this session has no lid yet");
    if (!deviceOf(lid) && deviceOf(me.id)) return `${userOf(lid)}:${deviceOf(me.id)}@lid`;
    return lid;
  }

  _id() {
    return this.sock.generateMessageTag();
  }

  _send(node, what) {
    if (!node.attrs.id) node.attrs.id = this._id();
    return this.sock.query(node).catch((err) => {
      logger.warn({ err: err?.message, what }, "call stanza rejected");
      return null;
    });
  }

  async resolvePeer(target) {
    const { jidNormalizedUser } = await loadBaileys();
    let jid = String(target || "").trim();
    if (!jid.includes("@")) {
      const digits = jid.replace(/[^0-9]/g, "");
      if (!digits) throw codeError("BAD_TARGET", "no number");
      jid = `${digits}@s.whatsapp.net`;
    }
    jid = jidNormalizedUser(jid.replace("@c.us", "@s.whatsapp.net"));
    if (isLid(jid)) return jid;
    let lid = await this.sock.signalRepository.lidMapping.getLIDForPN(jid).catch(() => null);
    if (!lid) {
      const [info] = (await this.sock.onWhatsApp(jid).catch(() => [])) || [];
      if (!info?.exists) throw codeError("NOT_ON_WA", `${userOf(jid)} is not on WhatsApp`);
      lid = info.lid || (await this.sock.signalRepository.lidMapping.getLIDForPN(jid).catch(() => null));
    }
    if (!lid) throw codeError("NOT_ON_WA", `no lid for ${userOf(jid)}`);
    return jidNormalizedUser(lid);
  }

  async call(target, { video = false } = {}) {
    if (!(await this.available())) throw codeError("UNAVAILABLE", "insufficient call resources");
    const { encodeSignedDeviceIdentity, generateMessageIDV2 } = await loadBaileys();
    const sock = this.sock;
    const self = this._selfLid();
    const peer = await this.resolvePeer(target);
    if (userOf(peer) === userOf(self)) throw codeError("SELF", "can't call yourself");

    const devices = (await sock.getUSyncDevices([peer], false, false))
      .map((d) => d.jid)
      .filter((j) => j && !j.includes("@hosted") && deviceOf(j) !== "99");
    if (!devices.length) throw codeError("NO_DEVICES", `${userOf(peer)} has no devices`);
    await sock.assertSessions(devices, false);

    const callKey = crypto.randomBytes(32);
    const { nodes, shouldIncludeDeviceIdentity } = await sock.createParticipantNodes(
      devices,
      { call: { callKey } },
      { count: "0" },
    );
    const tc = (await sock.authState.keys.get("tctoken", [peer]).catch(() => ({})))?.[peer];

    const id = crypto.randomBytes(16).toString("hex").toUpperCase();
    const call = new Call(this, { id, peer, direction: "out" });
    Object.assign(call, { callKey, selfLid: self, peerLid: peer, creator: self, from: peer, candidates: devices });
    call.isVideo = video;
    this._track(call);

    const offer = S.buildOffer({
      callId: id,
      to: peer,
      creator: self,
      encs: nodes,
      video,
      privacyToken: tc?.token?.length ? Buffer.from(tc.token) : null,
      deviceIdentity: shouldIncludeDeviceIdentity ? encodeSignedDeviceIdentity(sock.authState.creds.account, true) : null,
      id: generateMessageIDV2(sock.user?.id),
    });
    let ack;
    try {
      ack = await sock.query(offer);
    } catch (err) {
      if (err?.output?.statusCode === 408) this._hangup(call, "server");
      else this._finish(call, "server");
      throw codeError("OFFER_FAILED", err?.message || "offer failed");
    }
    if (ack?.attrs?.error) {
      this._finish(call, `server:${ack.attrs.error}`);
      throw codeError("OFFER_FAILED", `server refused the call (${ack.attrs.error})`);
    }
    const settings = S.findDeep(ack, "voip_settings");
    call.voipSettings = settings ? S.bytes(settings)?.toString() || null : null;
    this._onRelay(call, ack);
    call.timer = setTimeout(() => {
      if (!call.ended && call.state !== "active") this._hangup(call, "timeout");
    }, RING_TIMEOUT_MS);
    call.timer.unref?.();
    return call;
  }

  _track(call) {
    this.calls.set(call.id, call);
    live.set(call.key, call);
  }

  async _onCallNode(node) {
    if (node.attrs?.offline) return;
    const [act] = S.children(node);
    if (!act) return;
    const callId = act.attrs?.["call-id"];
    if (act.tag === "offer") return this._onOffer(node, act);
    const call = callId && this.calls.get(callId);
    if (!call || call.ended) return;
    // a sibling must not end or redirect a call it didn't answer
    if (act.tag !== "accept" && isSibling(call, node.attrs.from)) return;
    switch (act.tag) {
      case "preaccept":
        if (call.direction === "out" && call.state === "calling") call._setState("ringing");
        break;
      case "accept":
        this._onAccept(call, node, act);
        break;
      case "relaylatency":
        this._onRelay(call, act);
        this._answerRelayLatency(call, node, act);
        break;
      case "transport":
        this._onRelay(call, act);
        break;
      case "mute_v2":
        if (call.acceptPending) {
          call.acceptPending = false;
          this._send(
            S.buildAccept({ callId, to: node.attrs.from, creator: act.attrs["call-creator"] || call.creator }),
            "accept",
          );
        }
        break;
      case "video":
        if (call.isVideo) this._ackVideo(node);
        break;
      case "terminate":
        this._finish(call, act.attrs?.reason || "ended");
        break;
      case "reject":
        // busy is that device only, the rest keep ringing
        if (call.direction === "out" && /^(busy|enc)$/.test(act.attrs?.reason || "")) break;
        this._finish(call, "rejected");
        break;
    }
  }

  // baileys' own ack has no type, which the peer reads as refusing the video
  _ackVideo(node) {
    const { id, from, participant, recipient } = node.attrs;
    const attrs = { class: "call", type: "video", id, to: from };
    if (participant) attrs.participant = participant;
    if (recipient) attrs.recipient = recipient;
    this.sock.sendNode({ tag: "ack", attrs }).catch((err) => logger.debug({ err }, "video ack failed"));
  }

  async _onOffer(node, act) {
    const from = node.attrs.from;
    const callId = act.attrs["call-id"];
    if (!callId || this.calls.has(callId)) return;
    if (act.attrs.type === "group" || act.attrs["group-jid"]) return;
    if (Number.parseInt(node.attrs.e || act.attrs.e || "0", 10) > 90) return;
    const callerPn = act.attrs.caller_pn || null;
    const handlers = [...this.incomingHandlers].filter((h) => h.enabled(from, callerPn));
    if (!handlers.length) return;
    if (act.attrs.is_call_ended === "1" || act.attrs.terminate_reason) return;
    const enc = S.child(act, "enc");
    if (!enc) return;
    if (!(await this.available())) return;

    const callKey = await this._decryptCallKey(from, enc, callerPn);
    const creator = act.attrs["call-creator"] || from;
    const call = new Call(this, { id: callId, peer: creator, direction: "in" });
    Object.assign(call, {
      callKey,
      selfLid: this._selfLid(),
      peerLid: creator,
      creator,
      from,
      callerPn,
      isVideo: !!S.child(act, "video"),
      voipSettings: S.bytes(S.findDeep(act, "voip_settings"))?.toString() || null,
    });
    const relay = S.parseRelay(act);
    if (relay) {
      call.relay = relay;
      if (relay.peerJid) call.peerLid = relay.peerJid;
    }
    this._track(call);
    this._send(S.buildPreaccept({ callId, to: from, creator }), "preaccept");

    for (const { fn } of handlers) {
      try {
        await fn(call);
      } catch (err) {
        logger.warn({ err, callId }, "incoming call handler failed");
      }
    }
  }

  async _decryptCallKey(from, enc, callerPn) {
    const { proto, unpadRandomMax16 } = await loadBaileys();
    const repo = this.sock.signalRepository;
    // the caller can forge caller_pn (GHSA-gr39-hf76-ppfv): only move a session WhatsApp maps to this lid
    if (isLid(from) && callerPn) {
      const lid = await repo.lidMapping.getLIDForPN(callerPn).catch(() => null);
      if (lid && userOf(lid) === userOf(from)) await repo.migrateSession(callerPn, from).catch(() => {});
    }
    const jid = isLid(from) ? from : (await repo.lidMapping.getLIDForPN(from).catch(() => null)) || from;
    const plain = await repo.decryptMessage({ jid, type: enc.attrs.type, ciphertext: enc.content });
    const key = proto.Message.decode(unpadRandomMax16(plain)).call?.callKey;
    if (!key?.length) throw new Error("offer carried no call key");
    return Buffer.from(key);
  }

  _onAccept(call, node, act) {
    if (call.direction !== "out") return;
    const from = node.attrs.from;
    if (call.answered) {
      if (from && isSibling(call, from)) this._dismiss(call, from);
      return;
    }
    if (from) {
      call.from = from;
      const answering = preferQualifiedPeer(call.peerLid, from);
      if (answering && answering !== call.peerLid) {
        call.peerLid = answering;
        if (call.mediaStarted) media.rekey(call.key, answering);
      }
    }
    if (call.state === "calling" || call.state === "ringing") call._setState("connecting");
    call._emit("accepted");
    call._answered();
    this._maybeStartMedia(call);
    // without this the callee's other devices keep ringing
    for (const device of call.candidates || []) {
      if (from && !sameDevice(device, from)) this._dismiss(call, device);
    }
  }

  _dismiss(call, device) {
    const node = S.buildTerminate({ callId: call.id, to: device, creator: call.creator, reason: "accepted_elsewhere" });
    this._send(node, "dismiss");
  }

  _onRelay(call, node) {
    const relay = S.parseRelay(node);
    if (!relay) return;
    call.relay = relay;
    if (relay.peerJid && relay.peerJid !== call.peerLid) {
      call.peerLid = relay.peerJid;
      if (call.mediaStarted) media.rekey(call.key, relay.peerJid);
    }
    this._maybeStartMedia(call);
  }

  _answerRelayLatency(call, node, act) {
    if (call.direction !== "in") return;
    const offered = new Set((call.relay?.endpoints || []).map((e) => e.name).filter(Boolean));
    for (const te of S.children(act)) {
      if (te.tag !== "te") continue;
      if (offered.size && !offered.has(te.attrs?.relay_name)) continue;
      this._send(
        S.buildRelayLatency({
          callId: call.id,
          to: node.attrs.from,
          creator: act.attrs["call-creator"] || call.creator,
          latencyMs: S.decodeLatency(te.attrs?.latency),
          relayName: te.attrs?.relay_name || "",
          address: S.bytes(te) || Buffer.alloc(0),
        }),
        "relaylatency",
      );
    }
  }

  _maybeStartMedia(call) {
    if (call.ended || call.mediaStarted || !call.relay || !call.callKey) return;
    if (!call.relay.endpoints.length) return;
    call.mediaStarted = true;
    logger.debug({ callId: call.id, endpoints: call.relay.endpoints, peer: call.peerLid }, "starting call media");
    media
      .start({
        key: call.key,
        callId: call.id,
        callKey: call.callKey.toString("base64"),
        selfLid: call.selfLid,
        peerLid: call.peerLid,
        inbound: call.direction === "in",
        peerCandidates: [...new Set([...(call.candidates || []), call.creator, call.from, call.relay.peerJid].filter((j) => isLid(j)))],
        relay: S.relayForMedia(call.relay),
      })
      .catch((err) => {
        call.mediaStarted = false;
        logger.warn({ err, callId: call.id }, "call media failed to start");
        this._hangup(call, "media");
      });
  }

  async _answer(call) {
    if (call.ended || call.direction !== "in" || call.answered) return;
    call.acceptPending = true;
    call._setState("connecting");
    call._answered();
    this._maybeStartMedia(call);
  }

  async _reject(call) {
    if (call.ended) return;
    const node = S.buildReject({ callId: call.id, to: call.from, creator: call.creator });
    this._finish(call, "rejected");
    await this._send(node, "reject");
  }

  async _hangup(call, reason = "hangup") {
    if (call.ended) return;
    const node = S.buildTerminate({ callId: call.id, to: call.from, creator: call.creator });
    this._finish(call, reason);
    await this._send(node, "terminate");
  }

  _finish(call, reason) {
    if (call.ended) return;
    clearTimeout(call.timer);
    if (call.mediaStarted) media.stop(call.key);
    call.mediaStarted = false;
    call.endReason = reason;
    call.state = "ended";
    call.callKey = null;
    this.calls.delete(call.id);
    setTimeout(() => live.get(call.key) === call && live.delete(call.key), 2000).unref?.();
    call._emit("state", "ended");
    call._emit("end", reason);
  }
}

function callsFor(bot) {
  if (!bot.calls) bot.calls = new CallManager(bot);
  return bot.calls;
}

module.exports = { callsFor, CallManager, Call };
