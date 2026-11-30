// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { parentPort } = require("worker_threads");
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

const wasm = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "voicecall.rgnk")));
const go = new globalThis.Go();
WebAssembly.instantiate(wasm, go.importObject).then(
  ({ instance }) => go.run(instance),
  (err) => parentPort.postMessage({ type: "fatal", msg: err.message }),
);
