"use strict";
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { openStore } = require("../src/db");
const { makeApp } = require("../src/app");
const { totpCode, nowStep } = require("../src/auth");

/** A Tohyee stand-in that follows its screen link's rules (/api/screens/v1). */
function fakeTohyee(key) {
  const t = { events: [], nextId: 1, down: false, calls: [], canChange: true };
  t.fetch = async (url, options = {}) => {
    const u = new URL(url);
    t.calls.push(`${options.method} ${u.pathname}${u.search}`);
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (u.hostname.endsWith("open-meteo.com")) return t.weather ? t.weather(u) : reply(503, {});
    if (t.down) throw new TypeError("fetch failed");
    if (options.headers.authorization !== `Bearer ${key}`) return reply(401, { error: "no", code: "unauthorized" });
    const where = u.pathname.replace("/api/screens/v1", "");
    const view = (e) => ({ ...e, key: `${e.id}:${e.date}`, seriesStart: e.date });
    if (where === "/summary") return reply(200, { organisation: "Test Shop", ordersToSend: 3, workshop: null });
    if (where === "/calendar" && options.method === "GET") return reply(200, { organisation: "Test Shop", canChange: t.canChange, events: t.events.map(view), jobsDue: {} });
    const body = options.body ? JSON.parse(options.body) : {};
    if (where === "/calendar") {
      const old = t.events.find((e) => e.idem === body.idempotencyKey);
      if (old) return reply(201, { event: view(old) });
      const { idempotencyKey, ...rest } = body;
      const e = { id: String(t.nextId++), endDate: rest.date, startTime: null, endTime: null, notes: null, repeat: null, repeatUntil: null, version: 1, idem: idempotencyKey, ...rest };
      t.events.push(e);
      return reply(201, { event: view(e) });
    }
    const e = t.events.find((x) => x.id === where.split("/")[2]);
    if (!e) return reply(404, { error: "That event has been removed." });
    if (e.version !== Number(options.method === "DELETE" ? u.searchParams.get("version") : body.version)) return reply(409, { error: "Someone changed this event since you opened it." });
    if (options.method === "DELETE") t.events.splice(t.events.indexOf(e), 1);
    else Object.assign(e, body, { version: e.version + 1 });
    return reply(200, options.method === "DELETE" ? { removed: true } : { event: view(e) });
  };
  return t;
}

async function start(t, { fetch, sonosOptions, choicesDir, findHubs = async () => [], fetchPage, cameraOptions } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booboo-"));
  const store = openStore(dir);
  const app = makeApp({ store, version: "test", sonosOptions, choicesDir, findHubs, fetchPage, cameraOptions, fetch: fetch || (async () => { throw new TypeError("no network in tests"); }) });
  await new Promise((r) => app.main.listen(0, "127.0.0.1", r));
  await new Promise((r) => app.home.listen(0, "127.0.0.1", r));
  t.after(() => {
    app.close();
    for (const s of [app.main, app.home]) { s.close(); s.closeAllConnections(); }
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  /** A browser with its own cookies. door: "main" or "home"; host: what it thinks the address is. */
  const browser = (door = "main", host = null) => {
    const { port } = app[door].address();
    const name = host || (door === "main" ? `localhost:${port}` : `192.168.1.20:${port}`);
    const origin = `${host && door === "main" && !/^localhost|^127/.test(host) ? "https" : "http"}://${name}`;
    const jar = {};
    const call = (method, where, body, extra = {}) =>
      new Promise((resolve, reject) => {
        const raw = Buffer.isBuffer(body);
        const headers = { host: name, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(method === "GET" ? {} : { origin }), ...(body ? { "content-type": raw ? "image/jpeg" : "application/json" } : {}), ...extra };
        for (const k of Object.keys(headers)) if (headers[k] === undefined) delete headers[k];
        const request = http.request({ port, host: "127.0.0.1", method, path: where, headers }, (response) => {
          const chunks = [];
          response.on("data", (c) => chunks.push(c));
          response.on("end", () => {
            for (const c of response.headers["set-cookie"] || []) {
              const [k, v] = c.split(";")[0].split("=");
              if (v) jar[k] = v;
              else delete jar[k];
            }
            const buffer = Buffer.concat(chunks);
            let data = null;
            try { data = JSON.parse(buffer); } catch { /* not JSON */ }
            resolve({ status: response.statusCode, data, headers: response.headers, buffer });
          });
        });
        request.on("error", reject);
        request.end(raw ? body : body ? JSON.stringify(body) : undefined);
      });
    return { call, jar, origin, get: (w) => call("GET", w), post: (w, b = {}) => call("POST", w, b), patch: (w, b) => call("PATCH", w, b), del: (w) => call("DELETE", w) };
  };
  /** Uses an invite, as a person would. */
  const join = async (b, token, username, password = "a long enough password") => {
    const look = await b.post("/api/join/look", { token });
    const made = await b.post("/api/join", { token, name: username, username, password, code: totpCode(look.data.secret, nowStep()) });
    return { secret: look.data.secret, look, made, password };
  };
  const parent = async () => {
    const b = browser();
    const token = app.auth.makeInvite({ kind: "setup", role: "admin", name: "", hours: 1 });
    return { b, ...(await join(b, token, "alex")) };
  };
  const linkScreen = async (admin, b = browser("home")) => {
    const p = (await b.post("/api/pair/start")).data;
    await admin.post("/api/screens", { code: p.code, name: "Kitchen" });
    const linked = await b.post("/api/pair/check", { secret: p.secret });
    return { b, linked };
  };
  return { app, store, dir, browser, join, parent, linkScreen };
}
module.exports = { start, fakeTohyee, totpCode, nowStep };
