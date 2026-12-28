"use strict";
const crypto = require("node:crypto");
const dgram = require("node:dgram");
const { Problem } = require("./util");
const { isHome, homeCards } = require("./sonos");

/*
 * TP-Link Tapo's infrared hub (H110), spoken to directly on the home network. No Tapo cloud, and nothing to install on it.
 * The login (KLAP) is described by python-kasa's authors, and what to ask the hub for comes from Loadst0ne's Tapo IR Hub (MIT).
 * See THIRD-PARTY.md. The hub proves it knows the login before BooBooHome answers, and the password itself is never kept.
 */
const FIND_PORT = 20002;
const QUESTION = Buffer.from("020000010000000000000000463cb5d3", "hex");
const hash = (name, ...parts) => crypto.createHash(name).update(Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))))).digest();
const macOf = (value) => String(value || "").replace(/[^0-9a-f]/gi, "").toUpperCase();
const AWAY = "Can't reach the Tapo hub. Check it's plugged in and on the same Wi-Fi.";

/** What stands in for the login from here on, so the password needn't be kept. */
const loginHash = (email, password) => hash("sha256", hash("sha1", email), hash("sha1", password));

/** Reads a device's answer to "who's there?", or null if it isn't an infrared hub. */
function readAnswer(message, address) {
  let r;
  try {
    r = JSON.parse(message.subarray(16).toString()).result;
  } catch {
    return null;
  }
  const model = String((r && r.device_model) || "").split("(")[0].slice(0, 20);
  if (model !== "H110") return null;
  const way = r.mgt_encrypt_schm || {};
  return { address, model, mac: macOf(r.mac), port: Number(way.http_port) || 80, ready: String(way.encrypt_type || "KLAP").toUpperCase() === "KLAP" };
}
/** Asks the home network which infrared hubs are there. */
function findHubs() {
  return new Promise((done) => {
    const found = new Map();
    const sockets = homeCards().map((card) => {
      const socket = dgram.createSocket("udp4");
      socket.on("error", () => {});
      socket.on("message", (message, from) => {
        const hub = isHome(from.address) && readAnswer(message, from.address);
        if (hub) found.set(hub.address, hub);
      });
      socket.bind(0, card.address, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          /* closed */
        }
        for (const wait of [0, 400, 1200]) setTimeout(() => { try { socket.send(QUESTION, FIND_PORT, "255.255.255.255", () => {}); } catch { /* closed */ } }, wait);
      });
      return socket;
    });
    setTimeout(() => {
      for (const s of sockets) try { s.close(); } catch { /* closed */ }
      done([...found.values()]);
    }, 3000);
  });
}

/** One hub, with one conversation at a time. login: loginHash's answer. */
function makeHub({ fetch, address, login }) {
  let session = null;
  let queue = Promise.resolve();

  async function post(where, body, cookie) {
    let response;
    try {
      response = await fetch(`http://${address}/app/${where}`, { method: "POST", redirect: "error", headers: { "content-type": "application/octet-stream", ...(cookie ? { cookie } : {}) }, body, signal: AbortSignal.timeout(8000) });
      return { status: response.status, cookies: response.headers.getSetCookie(), body: Buffer.from(await response.arrayBuffer()) };
    } catch {
      throw new Problem(502, AWAY, "tapo_away");
    }
  }
  async function open() {
    const mine = crypto.randomBytes(16);
    const first = await post("handshake1", mine);
    if (first.status === 403 || first.status === 404) throw new Problem(502, "The hub is only listening to the Tapo app. In the Tapo app, open Me, then Third-Party Services, turn on Third-Party Compatibility, and wait a minute.", "tapo_closed");
    if (first.status !== 200 || first.body.length !== 48) throw new Problem(502, "That address answered, but it isn't a Tapo hub BooBooHome can use.", "tapo_other");
    const theirs = first.body.subarray(0, 16);
    if (!crypto.timingSafeEqual(first.body.subarray(16), hash("sha256", mine, theirs, login))) throw new Problem(400, "The hub didn't accept that Tapo email and password. Capital letters matter.", "tapo_login");
    const cookie = first.cookies.map((c) => c.split(";")[0]).find((c) => c.startsWith("TP_SESSIONID=")) || "";
    const second = await post("handshake2", hash("sha256", theirs, mine, login), cookie);
    if (second.status !== 200) throw new Problem(502, "The hub wouldn't finish signing in. Try again in a minute.", "tapo_away");
    const iv = hash("sha256", "iv", mine, theirs, login);
    session = { cookie, key: hash("sha256", "lsk", mine, theirs, login).subarray(0, 16), iv: iv.subarray(0, 12), seq: iv.readInt32BE(28), sign: hash("sha256", "ldk", mine, theirs, login).subarray(0, 28), until: Date.now() + 12 * 3600000 };
  }
  async function talk(method, params) {
    if (!session || session.until < Date.now()) await open();
    const s = session;
    s.seq = (s.seq + 1) | 0;
    const seq = Buffer.alloc(4);
    seq.writeInt32BE(s.seq);
    const cipher = crypto.createCipheriv("aes-128-cbc", s.key, Buffer.concat([s.iv, seq]));
    const hidden = Buffer.concat([cipher.update(JSON.stringify({ method, request_time_milis: Date.now(), ...(params ? { params } : {}) })), cipher.final()]);
    const r = await post(`request?seq=${s.seq}`, Buffer.concat([hash("sha256", s.sign, seq, hidden), hidden]), s.cookie);
    if (r.status !== 200) return null;
    try {
      const open = crypto.createDecipheriv("aes-128-cbc", s.key, Buffer.concat([s.iv, seq]));
      return JSON.parse(Buffer.concat([open.update(r.body.subarray(32)), open.final()]).toString());
    } catch {
      return null;
    }
  }
  const fine = (r) => {
    if (r && r.error_code) throw new Problem(502, `The hub couldn't do that (${Number(r.error_code) || "no reason given"}). Try it in the Tapo app.`, "tapo_no");
    return r;
  };
  /** Asks, and once more with a new sign-in if the hub had forgotten the last. Everything asked here is safe to ask twice. */
  function ask(method, params) {
    const turn = queue.then(async () => {
      for (let again = false; ; again = true) {
        let r = null;
        try {
          r = await talk(method, params);
        } catch (error) {
          session = null;
          if (again || error.code !== "tapo_away") throw error;
          continue;
        }
        if (r) return fine(r).result || {};
        session = null;
        if (again) throw new Problem(502, AWAY, "tapo_away");
      }
    });
    queue = turn.catch(() => {});
    return turn;
  }
  return {
    about: () => ask("get_device_info"),
    /** Every remote and sensor the hub knows. */
    async children() {
      const all = [];
      for (let page = 0; page < 20; page += 1) {
        const r = await ask("get_child_device_list", { start_index: all.length });
        const list = Array.isArray(r.child_device_list) ? r.child_device_list : [];
        all.push(...list);
        if (!list.length || all.length >= (Number(r.sum) || 0)) break;
      }
      return all;
    },
    /** Sends a whole state (on, heat or cool, temperature, fan) to a heat pump, as its own remote does. */
    async send(id, s) {
      const params = { power: s.on, on: s.on, mode: s.mode, temp: s.temp, wind_speed: s.fan, wind_direct: s.swing };
      const r = await ask("control_child", { device_id: id, requestData: { method: "multipleRequest", params: { requests: [{ method: "sendIrCmdByStatus", params }] } } });
      fine(r.responseData);
      const inner = r.responseData && r.responseData.result && r.responseData.result.responses;
      if (Array.isArray(inner)) inner.forEach(fine);
    },
  };
}

module.exports = { makeHub, findHubs, readAnswer, loginHash, macOf };
