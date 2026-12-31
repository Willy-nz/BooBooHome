"use strict";
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

const clip = fs.readFileSync(path.join(__dirname, "pictures", "camera.mp4"));
/** The start of the video, then each second of it. */
function parts() {
  const out = [];
  let at = 0;
  let kept = 0;
  while (at + 8 <= clip.length) {
    const size = clip.readUInt32BE(at);
    const kind = clip.toString("latin1", at + 4, at + 8);
    if (kind === "moof") { if (!out.length) out.push({ init: clip.subarray(0, at), data: Buffer.alloc(0), keyframe: true }); kept = at; }
    if (kind === "mdat") out.push({ data: clip.subarray(kept, at + size), keyframe: true });
    at += size;
  }
  return out;
}
/** A made-up Eufy account with two cameras and a light, shaped like @mega-yfue/eufy-sdk. captcha/code: what it asks for. */
function pretendEufy(rules = {}) {
  const eufy = { rules, client: null, watching: 0, asleep: new Set(), pictures: {}, every: 30 };
  const camera = (sn, name, battery) => ({
    sn, name,
    has: (x) => x === "battery" && battery !== undefined,
    getProperty: () => battery,
    camera: () => ({
      async snapshotStored() { if (!eufy.pictures[sn]) throw Object.assign(new Error("no picture"), { reason: "not-observed" }); return eufy.pictures[sn]; },
      recordFragments() {
        let going = true;
        let wake = () => {};
        eufy.watching += 1;
        return {
          on() {}, stop() { if (going) eufy.watching -= 1; going = false; wake(); },
          async *[Symbol.asyncIterator]() {
            if (eufy.asleep.has(sn)) throw new Error("live stream failed to start (no frames within warm-up window)");
            for (const p of parts()) { if (!going) return; yield p; await new Promise((r) => { wake = r; setTimeout(r, eufy.every); }); }
            if (going) await new Promise((r) => { wake = r; });
          },
        };
      },
    }),
  });
  const devices = [camera("T8DOOR", "Front door"), camera("T8YARD", "Back yard", 81), { sn: "T8LAMP", name: "Lamp", has: () => false }];
  class EufyMega extends EventEmitter {
    constructor(options) { super(); this.options = options; eufy.client = this; }
    async login() {
      if (this.options.password !== "right") throw new Error("login failed: incorrect password for home@example.com");
      if (rules.captcha && !this.solved) return { status: "captcha", image: "data:image/png;base64,iVBORw0KGgo=" };
      if (rules.code) return { status: "2fa", method: "email" };
      this.options.store.save({ token: "a-token" });
      return { status: "ok" };
    }
    async solveCaptcha(answer) { if (answer !== rules.captcha) return { status: "captcha", image: "data:image/png;base64,iVBORw0KGgo=", retry: true }; this.solved = true; return this.login(); }
    async submitVerifyCode(code) { if (code !== rules.code) throw new Error("bad code"); this.options.store.save({ token: "a-token" }); return { status: "ok" }; }
    async getDevices() { return devices.map((d) => ({ sn: d.sn, name: d.name })); }
    async getDevice(sn) { return devices.find((d) => d.sn === sn); }
    async disconnect() {}
    async logout() { this.out = true; this.options.store.clear(); }
  }
  eufy.see = (sn, eventName, jpeg) => { if (jpeg) eufy.pictures[sn] = jpeg; eufy.client.emit("event", { eventName, deviceSn: sn }); };
  eufy.sdk = { EufyMega };
  return eufy;
}
module.exports = { pretendEufy };
