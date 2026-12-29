"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Problem, text } = require("./util");

/*
 * The Eufy cameras, through @mega-yfue/eufy-sdk (Apache-2.0), an unofficial library that signs in the way the Eufy app does.
 *
 * Pictures are the ones the cameras send when they see something, so showing them never wakes a camera. Live video only runs
 * while someone is watching. It comes from the camera ready for a web page (fragmented MP4) and is passed straight through:
 * nothing is recorded, and nothing goes anywhere but the phone or kitchen screen that asked.
 */
const NEEDS = [24, 5];
const LONGEST = 15 * 60000; // one viewing
const MOST = 6; // viewings at once
const newEnough = () => { const [a, b] = process.versions.node.split(".").map(Number); return a > NEEDS[0] || (a === NEEDS[0] && b >= NEEDS[1]); };
const idOf = (sn) => crypto.createHash("sha256").update(String(sn)).digest("hex").slice(0, 12);
const SAW = { doorbellPress: "Doorbell", personDetected: "Someone seen", strangerDetected: "Someone new seen", petDetected: "Pet seen", dogDetected: "Dog seen", vehicleDetected: "Vehicle seen", soundDetected: "Heard something", cryingDetected: "Crying heard", packageDelivered: "Parcel left", motion: "Movement" };

/** The video/mp4 type a browser needs to know, read from the start of the video. */
function mp4Type(init) {
  const codecs = [];
  const at = (name) => init.indexOf(name, 0, "latin1");
  const hex = (n) => n.toString(16).padStart(2, "0");
  const avc = at("avcC");
  const hvc = at("hvcC");
  if (avc > 0) codecs.push(`avc1.${hex(init[avc + 5])}${hex(init[avc + 6])}${hex(init[avc + 7])}`);
  else if (hvc > 0) {
    const b = init.subarray(hvc + 4);
    let flags = 0;
    for (let i = 0, all = b.readUInt32BE(2); i < 32; i += 1) if (all & (1 << i)) flags |= 1 << (31 - i);
    const limits = [...b.subarray(6, 12)];
    while (limits.length && !limits[limits.length - 1]) limits.pop();
    codecs.push(["hvc1", ["", "A", "B", "C"][b[1] >> 6] + (b[1] & 31), (flags >>> 0).toString(16), (b[1] & 32 ? "H" : "L") + b[12], ...limits.map((x) => x.toString(16))].join("."));
  }
  // The sound's kind is in its decoder settings: the first five bits, or 31 and then six more.
  const esds = at("esds");
  if (esds > 0) {
    let i = init.indexOf(5, esds + 20);
    while (i > 0 && init[i + 1] === 0x80) i += 1;
    const [x, y] = [init[i + 2], init[i + 3]];
    const kind = x >> 3 === 31 ? 32 + (((x & 7) << 3) | (y >> 5)) : x >> 3;
    if (kind > 0) codecs.push(`mp4a.40.${kind}`);
  }
  return codecs.length ? `video/mp4; codecs="${codecs.join(",")}"` : "video/mp4";
}

function makeCameras(store, { onChange, onBell, loadSdk = () => import("@mega-yfue/eufy-sdk"), enough = newEnough }) {
  const dir = path.join(store.dataDir, "cameras");
  let client = null;
  let pending = null; // { client, email, password, country } while Eufy asks for a code
  let list = []; // [{ id, sn, dev, name }]
  let problem = null;
  let again = null;
  let closed = false;
  let watching = 0;
  let turn = Promise.resolve();
  const link = () => store.setting("eufy");
  const seen = () => store.setting("eufy_seen") || {};
  const file = (id) => path.join(dir, `${id}.jpg`);
  /** One sign-in step at a time: Eufy locks an account that's tried too often. */
  const inTurn = (work) => { const now = turn.then(work); turn = now.catch(() => {}); return now; };

  // The library's own notes of being signed in, sealed like every other key here.
  const sealed = (key) => ({
    load() { try { const s = store.setting(key); return s ? JSON.parse(store.unseal(s)) : null; } catch { return null; } },
    save(s) { if (client || pending) store.setSetting(key, store.seal(JSON.stringify(s))); },
    clear() { store.setSetting(key, null); },
  });
  const words = (error) => {
    if (error instanceof Problem) return error;
    const said = String((error && error.message) || error);
    console.log(`Cameras: ${said.replace(/[\w.+-]+@[\w.-]+/g, "(email)").slice(0, 300)}`);
    if (/fetch failed|ENOTFOUND|ETIMEDOUT|ECONN|EAI_AGAIN|network|timed? ?out/i.test(said)) return new Problem(502, "Couldn't reach Eufy. Check the server's internet and try again.");
    if (/password|email|account|user|credential|26006|26050/i.test(said)) return new Problem(400, "Eufy didn't accept that email and password.");
    return new Problem(502, "Eufy turned that away. Wait a few minutes before trying again, as too many tries can lock the account for a while.");
  };
  async function build({ email, password, country }) {
    if (!enough()) throw new Problem(500, "Cameras need the newest BooBooHome installer. Download it from GitHub and run it once.");
    const { EufyMega } = await loadSdk();
    let who = store.setting("eufy_device");
    if (!who) store.setSetting("eufy_device", (who = crypto.randomBytes(16).toString("hex"))); // its own identity, so it doesn't sign the family's phones out
    const made = new EufyMega({ email, password, countryCode: country, openudid: who, store: sealed("eufy_session"), pushStore: sealed("eufy_push") });
    made.on("error", (error) => console.log(`Cameras: ${String(error && error.message).slice(0, 200)}`));
    made.on("sessionExpired", (error) => { if (made === client) { problem = "Signing in to Eufy again…"; onChange(); later(Math.max((error && error.retryAfterMs) || 0, 60000)); } });
    made.on("event", (e) => { if (made === client) saw(e); });
    return made;
  }
  function later(ms) {
    clearTimeout(again);
    if (closed) return;
    again = setTimeout(() => start(), Math.min(ms, 60 * 60000));
    again.unref();
  }
  function saw(e) {
    const what = SAW[e.eventName];
    const cam = what && list.find((c) => c.sn === e.deviceSn);
    if (!cam) return;
    const was = seen()[cam.id];
    // A person or the doorbell says more than "movement" in the same half minute.
    if (!(e.eventName === "motion" && was && Date.now() - was.at < 30000)) store.setSetting("eufy_seen", { ...seen(), [cam.id]: { at: Date.now(), what } });
    onChange();
    if (e.eventName === "doorbellPress") onBell(cam.id);
    fresh(cam, 0);
  }
  /** Keeps the picture that came with what it saw. It can take a few seconds to arrive. */
  async function fresh(cam, tries) {
    try {
      const media = cam.dev.camera && cam.dev.camera();
      if (!media || !media.snapshotStored) return;
      const jpeg = await media.snapshotStored();
      if (!Buffer.isBuffer(jpeg) || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || !list.includes(cam)) return;
      const have = await fs.promises.readFile(file(cam.id)).catch(() => null);
      if (!have || !have.equals(jpeg)) {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(file(cam.id), jpeg);
        store.setSetting("eufy_pictures", { ...(store.setting("eufy_pictures") || {}), [cam.id]: Date.now() });
        onChange();
      }
      if (have && have.equals(jpeg) && tries < 3) wait(cam, tries);
    } catch (error) {
      if (tries < 5 && /pending|not-observed/.test(String(error && error.reason))) wait(cam, tries);
    }
  }
  function wait(cam, tries) { setTimeout(() => { if (!closed && list.includes(cam)) fresh(cam, tries + 1); }, 2500).unref(); }

  async function findCameras() {
    const found = [];
    for (const d of await client.getDevices()) {
      const dev = await client.getDevice(d.sn).catch(() => null);
      const media = dev && dev.camera && dev.camera();
      if (media && media.recordFragments) found.push({ id: idOf(d.sn), sn: d.sn, dev, name: String(dev.name || d.name || "Camera").slice(0, 60) });
    }
    list = found.sort((a, b) => a.name.localeCompare(b.name));
    problem = list.length ? null : "Eufy signed in, but that account has no cameras. If it's a second account, share the cameras with it in the Eufy app.";
  }
  /** What Eufy wants next: nothing, the letters in a picture, or the code it sent. */
  async function step(answer, who) {
    if (answer.status === "ok") {
      const old = client;
      client = who.client;
      pending = null;
      store.setSetting("eufy", { email: store.seal(who.email), password: store.seal(who.password), country: who.country });
      if (old && old !== client) old.disconnect().catch(() => {});
      // The library may have saved its sign-in before this was the one in use.
      await findCameras();
      onChange();
      return { linked: true, cameras: list.length, problem };
    }
    pending = who;
    if (answer.status === "captcha") {
      if (!/^data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+$/.test(answer.image || "")) throw new Problem(502, "Eufy asked for something BooBooHome can't show. Try again later.");
      return { captcha: answer.image, wrong: Boolean(answer.retry) };
    }
    return { code: true, how: /phone|sms/i.test(answer.method || "") ? "text message" : "email" };
  }
  async function start() {
    const l = link();
    if (!l || closed) return;
    await inTurn(async () => {
      try {
        const who = { email: store.unseal(l.email), password: store.unseal(l.password), country: l.country };
        if (client) await client.disconnect().catch(() => {});
        client = await build(who);
        const answer = await client.login();
        if (answer.status !== "ok") { problem = "Eufy wants you to sign in again. On your phone, go to More, then Eufy cameras."; onChange(); return; }
        await findCameras();
      } catch (error) {
        problem = words(error).message;
        if (enough()) later(10 * 60000);
      }
      onChange();
    });
  }
  const find = (id) => {
    if (!link()) throw new Problem(400, "Link the Eufy cameras first.");
    const cam = list.find((c) => c.id === id);
    if (!cam) throw new Problem(404, problem || "That camera isn't in the Eufy account any more.");
    return cam;
  };
  const battery = (dev) => { try { const n = dev.has("battery") ? Number(dev.getProperty("battery")) : NaN; return n >= 0 && n <= 100 ? Math.round(n) : null; } catch { return null; } };

  return {
    start,
    status: () => ({ linked: Boolean(link()), count: list.length }),
    all: () => ({ linked: Boolean(link()), problem: link() ? problem : null, cameras: list.map((c) => ({ id: c.id, name: c.name, battery: battery(c.dev), seen: seen()[c.id] || null, picture: (store.setting("eufy_pictures") || {})[c.id] || null })) }),
    link: (b) => inTurn(async () => {
      const who = { email: text(b.email, "The Eufy email", { max: 200 }), password: text(b.password, "The Eufy password", { max: 200 }) && b.password, country: /^[A-Z]{2}$/.test(b.country || "") ? b.country : "NZ" };
      if (!/^\S+@\S+$/.test(who.email)) throw new Problem(400, "That doesn't look like an email address.");
      if (pending) pending.client.disconnect().catch(() => {});
      pending = null;
      store.setSetting("eufy_session", null);
      try {
        pending = who;
        who.client = await build(who);
        return await step(await who.client.login(), who);
      } catch (error) { pending = null; throw words(error); }
    }),
    answer: (b) => inTurn(async () => {
      if (!pending) throw new Problem(400, "That took too long. Start again.");
      const said = text(b.answer, "The code", { max: 20 });
      const who = pending;
      try { return await step(b.kind === "captcha" ? await who.client.solveCaptcha(said) : await who.client.submitVerifyCode(said), who); }
      catch (error) { console.log(`Cameras: ${String(error && error.message).slice(0, 200)}`); throw new Problem(400, b.kind === "captcha" ? "That wasn't right. Try again." : "Eufy didn't accept that code. Check it and try again."); }
    }),
    unlink: () => inTurn(async () => {
      clearTimeout(again);
      for (const c of [client, pending && pending.client]) if (c) await Promise.resolve(c.logout()).catch(() => {});
      client = pending = problem = null;
      list = [];
      for (const k of ["eufy", "eufy_session", "eufy_push", "eufy_seen", "eufy_pictures"]) store.setSetting(k, null);
      await fs.promises.rm(dir, { recursive: true, force: true });
      onChange();
      return { ok: true };
    }),
    async picture(id) {
      if (!/^[0-9a-f]{12}$/.test(id)) throw new Problem(404, "There's no picture yet.");
      find(id);
      return fs.promises.readFile(file(id)).catch(() => { throw new Problem(404, "There's no picture yet."); });
    },
    /** Live video, for as long as the page stays open. Answers once the camera has actually started. */
    async live(id, response) {
      const cam = find(id);
      if (watching >= MOST) throw new Problem(429, "Too many cameras are being watched at once. Close one first.");
      watching += 1;
      let video = null;
      let ended = false;
      const stop = () => { if (ended) return; ended = true; watching -= 1; clearTimeout(longest); if (video) video.stop(); };
      const longest = setTimeout(() => { stop(); response.end(); }, LONGEST);
      response.on("close", stop);
      try {
        video = cam.dev.camera().recordFragments({ fragmentSeconds: 1 });
        // A battery camera's own limit stands: it stops by itself and the page offers to carry on.
        video.on("budget", () => {});
        let first = setTimeout(() => video.stop(), 40000);
        for await (const part of video) {
          if (ended) break;
          if (part.init && !response.headersSent) {
            clearTimeout(first);
            first = null;
            response.writeHead(200, { "content-type": mp4Type(part.init), "cache-control": "no-store", "x-accel-buffering": "no" });
            response.write(part.init);
          }
          if (part.data && part.data.length && response.headersSent && !response.write(part.data)) await new Promise((go) => { const done = () => { response.off("drain", done); response.off("close", done); go(); }; response.on("drain", done); response.on("close", done); });
        }
        clearTimeout(first);
        if (!response.headersSent && !ended) throw new Error("no video came");
      } catch (error) {
        if (!response.headersSent && !response.destroyed) {
          console.log(`Cameras: ${cam.name}: ${String(error && error.message).slice(0, 200)}`);
          stop();
          throw new Problem(504, "That camera didn't answer. Try again in a moment. If it keeps happening, check it works in the Eufy app.");
        }
      }
      stop();
      response.end();
    },
    async close() { closed = true; clearTimeout(again); for (const c of [client, pending && pending.client]) if (c) await Promise.resolve(c.disconnect()).catch(() => {}); },
  };
}
module.exports = { makeCameras, mp4Type };
