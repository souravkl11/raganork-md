// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Worker } = require("worker_threads");
const path = require("path");
const { EventEmitter } = require("events");
const { detect } = require("../platform");

const requiresMlow = ["render", "koyeb", "railway"].includes(detect({ dir: "" }));

class MediaEngine extends EventEmitter {
  constructor() {
    super();
    this.worker = null;
    this.ready = null;
    this.unavailable = false;
  }

  async available() {
    if (!requiresMlow) return true;
    try {
      await this.ensure();
      return true;
    } catch (err) {
      if (this.unavailable) return false;
      throw err;
    }
  }

  ensure() {
    if (this.worker || this.unavailable) return this.ready;
    const worker = new Worker(path.join(__dirname, "media-worker.js"), { workerData: { requiresMlow } });
    this.worker = worker;
    this.ready = new Promise((resolve, reject) => {
      worker.on("message", (msg) => {
        switch (msg.type) {
          case "ready":
            resolve();
            break;
          case "fatal":
            reject(new Error(msg.msg));
            break;
          case "unavailable":
            this.unavailable = true;
            this.emit("log", "warn", `Calls unavailable: libmlow initialization failed (${msg.msg})`);
            reject(new Error(msg.msg));
            break;
          case "event":
            this.emit("event", msg.callId, msg.event, msg.detail);
            break;
          case "pcm":
            this.emit("pcm", msg.callId, Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength));
            break;
          case "video":
            this.emit("video", msg.callId, {
              data: Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength),
              timestamp: msg.timestamp,
              orientation: msg.orientation,
            });
            break;
          case "log":
            this.emit("log", msg.level, msg.msg);
            break;
        }
      });
      worker.on("error", (err) => {
        reject(err);
        this.emit("log", "error", `media worker: ${err.message}`);
      });
      worker.on("exit", (code) => {
        reject(new Error(`media worker exited (${code})`));
        if (this.worker === worker) this.worker = null;
        this.emit("exit", code);
      });
    });
    worker.unref();
    return this.ready;
  }

  post(msg, transfer) {
    if (this.worker) this.worker.postMessage(msg, transfer);
  }

  async start(cfg) {
    await this.ensure();
    this.post({ type: "start", cfg });
  }

  stop(callId) {
    this.post({ type: "stop", callId });
  }

  rekey(callId, peerLid) {
    this.post({ type: "rekey", callId, peerLid });
  }

  play(callId, pcm) {
    const data = new Uint8Array(pcm);
    this.post({ type: "play", callId, data }, [data.buffer]);
  }

  playVideo(callId, h264) {
    const data = new Uint8Array(h264);
    this.post({ type: "playVideo", callId, data }, [data.buffer]);
  }

  clear(callId) {
    this.post({ type: "clear", callId });
  }
}

module.exports = new MediaEngine();
