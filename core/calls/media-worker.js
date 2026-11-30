// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { parentPort, workerData } = require("worker_threads");
const dgram = require("dgram");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

require("./raganork-runtime.js");

const sockets = new Map();
const pending = [];
let media = null;

globalThis.mcHost = {
  ready() {
    media = globalThis.mcMedia;
    for (const msg of pending.splice(0)) handle(msg);
    parentPort.postMessage({ type: "ready" });
  },
  udpOpen(id, ip, port) {
    const socket = dgram.createSocket("udp4");
    const entry = { socket, ip, port, tx: 0, rx: 0 };
    socket.on("message", (data) => {
      entry.rx++;
      if (media) media.udpIn(id, data);
    });
    socket.on("error", (err) =>
      parentPort.postMessage({ type: "log", level: "warn", msg: `relay udp: ${err.message}` }),
    );
    sockets.set(id, entry);
  },
  udpSend(id, data) {
    const entry = sockets.get(id);
    if (!entry) return;
    entry.tx++;
    entry.socket.send(data, entry.port, entry.ip);
  },
  udpClose(id) {
    const entry = sockets.get(id);
    if (!entry) return;
    sockets.delete(id);
    parentPort.postMessage({
      type: "log",
      level: "debug",
      msg: `relay udp ${entry.ip}:${entry.port} closed, ${entry.tx} sent / ${entry.rx} received`,
    });
    try {
      entry.socket.close();
    } catch {}
  },
  emit(callId, event, detail) {
    parentPort.postMessage({ type: "event", callId, event, detail });
  },
  pcm(callId, data) {
    parentPort.postMessage({ type: "pcm", callId, data }, [data.buffer]);
  },
  video(callId, data, timestamp, orientation) {
    parentPort.postMessage({ type: "video", callId, data, timestamp, orientation }, [data.buffer]);
  },
};

function handle(msg) {
  if (!media) return pending.push(msg);
  switch (msg.type) {
    case "start": {
      const err = media.start(JSON.stringify(msg.cfg));
      if (err) parentPort.postMessage({ type: "event", callId: msg.cfg.key, event: "ended", detail: err });
      break;
    }
    case "stop":
      media.stop(msg.callId);
      break;
    case "rekey":
      media.rekey(msg.callId, msg.peerLid);
      break;
    case "play":
      media.play(msg.callId, msg.data);
      break;
    case "playVideo":
      media.playVideo(msg.callId, msg.data);
      break;
    case "clear":
      media.clear(msg.callId);
      break;
  }
}

parentPort.on("message", handle);

let encoderLogged = false;
function log(level, msg) {
  parentPort.postMessage({ type: "log", level, msg });
}

function logEncoder(name) {
  if (encoderLogged) return;
  encoderLogged = true;
  log("debug", `Outbound MLow encoder: ${name}`);
}

const frameSamples = 960;
const packetCapacity = 1275;
const controls = {
  bitrate: [4002, 20000],
  complexity: [4010, 8],
  dtx: [4016, 0],
  fec: [4012, 0],
  voiceSignal: [4024, 3001],
  inputDepth: [4036, 16],
  smpl: [4050, 1],
};

async function loadMlowEncoder() {
  const { default: load } = await import("./libmlow.generated.mjs");
  const wasm = await load();
  wasm._oc_global_create();

  return function createEncoder() {
    let state = 0;
    let pcmPtr = 0;
    let packetPtr = 0;
    function close() {
      const encoder = state;
      const pcm = pcmPtr;
      const packet = packetPtr;
      state = pcmPtr = packetPtr = 0;
      try {
        if (encoder) wasm._oc_destroy_encoder(encoder);
      } finally {
        try {
          if (pcm) wasm._free(pcm);
        } finally {
          if (packet) wasm._free(packet);
        }
      }
    }
    function reset() {
      if (state) {
        const previous = state;
        state = 0;
        wasm._oc_destroy_encoder(previous);
      }
      // reuse the packet buffer for the encoder status code
      state = wasm._oc_create_encoder(16000, 1, 2048, packetPtr);
      if (!state || wasm.HEAP32[packetPtr >> 2] !== 0) throw new Error("create encoder");
      for (const [name, [request, value]] of Object.entries(controls)) {
        if (wasm._oc_encoder_ctl(state, request, value) !== 0) throw new Error(`encoder CTL ${name}`);
      }
    }
    function attempt(operation) {
      try {
        return operation();
      } catch (error) {
        log("warn", `libmlow encoder: ${error?.message ?? error}; using Go encoder`);
        logEncoder("Go");
        try { close(); } catch {}
        return null;
      }
    }
    try {
      const pcm = new Uint8Array(frameSamples * 4);
      pcmPtr = wasm._malloc(pcm.length);
      packetPtr = wasm._malloc(packetCapacity);
      if (!pcmPtr || !packetPtr) throw new Error("allocate encoder buffers");
      reset();
      return {
        pcm,
        encode: () => attempt(() => {
          wasm.HEAPU8.set(pcm, pcmPtr);
          const length = wasm._oc_encode_float(state, pcmPtr, frameSamples, packetPtr, packetCapacity);
          const toc = wasm.HEAPU8[packetPtr];
          if (length < 2 || length > packetCapacity || (toc & 0xb8) !== 0x10) {
            throw new Error(`unexpected packet (${length} bytes, TOC ${toc.toString(16)})`);
          }
          logEncoder("libmlow");
          return wasm.HEAPU8.subarray(packetPtr, packetPtr + length);
        }),
        reset: () => attempt(() => { reset(); return true; }),
        close: () => {
          try { close(); } catch (error) {
            log("warn", `libmlow cleanup: ${error?.message ?? error}`);
          }
        },
      };
    } catch (error) {
      try { close(); } catch {}
      throw error;
    }
  };
}

async function start() {
  if (workerData.requiresMlow) {
    try {
      const createEncoder = await loadMlowEncoder();
      createEncoder().close();
      globalThis.mcHost.newMlowEncoder = () => {
        try {
          return createEncoder();
        } catch {
          return null;
        }
      };
    } catch (error) {
      parentPort.postMessage({ type: "unavailable", msg: error?.message ?? String(error) });
      parentPort.close();
      return;
    }
  } else {
    logEncoder("Go");
  }

  const wasm = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "voicecall.rgnk")));
  const go = new globalThis.Go();
  const { instance } = await WebAssembly.instantiate(wasm, go.importObject);
  return go.run(instance);
}

start().catch((err) => parentPort.postMessage({ type: "fatal", msg: err.message }));
