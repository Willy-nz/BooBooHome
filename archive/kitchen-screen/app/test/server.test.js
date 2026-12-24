"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");

process.env.BOOBOOHOME_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "booboo-"));
const settings = require("../config");
const { createServer } = require("../server");
const DATA = process.env.BOOBOOHOME_DATA;
const KEY = `tohyee_screen_${"k".repeat(43)}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
let fake, home, base, cookie, down = false;
const seen = [];
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));

before(async () => {
  fake = http.createServer((request, response) => {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, key: request.headers.authorization, body });
      if (down) return request.socket.destroy();
      const reply = (status, answer) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
      if (request.method === "PATCH") return reply(409, { error: "Someone changed this event since you opened it." });
      if (request.url.includes("/summary")) return reply(200, { organisation: "Test", ordersToSend: 2, workshop: null });
      return reply(request.method === "POST" ? 201 : 200, { organisation: "Test", canChange: true, events: [], jobsDue: {}, event: { id: "1" } });
    });
  });
  const port = await listen(fake);
  const config = settings.save({ tohyeeUrl: `http://127.0.0.1:${port}`, tohyeeKey: KEY, houseCode: "white dog" });
  home = createServer(config, DATA, { timeout: 2000 });
  base = `http://127.0.0.1:${await listen(home)}`;
});
after(() => { home.close(); fake.close(); home.closeAllConnections(); fake.closeAllConnections(); });

const call = (address, options = {}) => fetch(base + address, { redirect: "manual", ...options, headers: { "x-booboohome": "1", ...(cookie ? { cookie } : {}), ...options.headers } });

test("nothing opens without the house code, and the settings hold no plain code", async () => {
  assert.equal((await call("/")).status, 302);
  assert.equal((await call("/api/calendar?from=2027-01-01&to=2027-01-02")).status, 401);
  assert.equal((await call("/api/photos")).status, 401);
  assert.equal((await call("/api/enter", { method: "POST", body: JSON.stringify({ code: "nope" }) })).status, 403);
  assert.equal((await call("/", { headers: { cookie: `booboo=9999999999.${"0".repeat(64)}` } })).status, 302);
  const entered = await call("/api/enter", { method: "POST", body: JSON.stringify({ code: "white dog" }) });
  assert.equal(entered.status, 200);
  cookie = entered.headers.get("set-cookie").split(";")[0];
  assert.match(entered.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  assert.equal((await call("/")).status, 200);
  assert.ok(!fs.readFileSync(settings.FILE, "utf8").includes("white dog"));
});

test("the calendar comes from Tohyee with the key, which no page is given", async () => {
  const answer = await (await call("/api/calendar?from=2027-01-01&to=2027-01-28")).text();
  assert.equal(JSON.parse(answer).old, false);
  assert.equal(JSON.parse(answer).summary.ordersToSend, 2);
  assert.ok(!answer.includes(KEY));
  assert.ok(seen.every((entry) => entry.key === `Bearer ${KEY}`));
});

test("changes go straight to Tohyee, and its refusals come back in its words", async () => {
  assert.equal((await call("/api/calendar", { method: "POST", body: JSON.stringify({ title: "Swimming" }) })).status, 200);
  assert.deepEqual(JSON.parse(seen.at(-1).body), { title: "Swimming" });
  const stale = await call("/api/calendar/7", { method: "PATCH", body: JSON.stringify({ version: 1 }) });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /Someone changed/);
  assert.equal((await call("/api/calendar/7?version=2&onDate=2027-01-05", { method: "DELETE" })).status, 200);
  assert.equal(seen.at(-1).url, "/api/screens/v1/calendar/7?version=2&onDate=2027-01-05");
});

test("another website can't make changes", async () => {
  assert.equal((await call("/api/calendar", { method: "POST", body: "{}", headers: { "x-booboohome": "" } })).status, 403);
});

test("with Tohyee down, the last copy shows, marked old, and nothing can be changed", async () => {
  down = true;
  const answer = await (await call("/api/calendar?from=2027-01-01&to=2027-01-28")).json();
  assert.deepEqual([answer.old, answer.canChange, answer.problem], [true, false, "Tohyee can't be reached right now."]);
  assert.equal((await call("/api/calendar", { method: "POST", body: "{}" })).status, 502);
  down = false;
});

test("photos are kept as they came, once, and removing keeps the file", async () => {
  const add = (body, album = "Beach") => call(`/api/photos?album=${album}`, { method: "POST", body });
  const [one, two] = await Promise.all([add(JPEG), add(Buffer.concat([JPEG, Buffer.from([9])]))]);
  const photo = (await one.json()).photo;
  assert.equal(two.status, 200);
  assert.equal((await (await add(JPEG)).json()).photo.id, photo.id);
  assert.equal((await add(Buffer.from("<svg onload=alert(1)>"))).status, 400);
  const list = async () => (await (await call("/api/photos")).json()).photos;
  assert.equal((await list()).length, 2);
  const full = await call(`/photo/${photo.id}/full`);
  assert.equal(full.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), JPEG);
  await call(`/api/photos/${photo.id}`, { method: "PATCH", body: JSON.stringify({ onScreen: false, album: "Home" }) });
  assert.deepEqual((await list()).find((entry) => entry.id === photo.id).album, "Home");
  assert.equal((await call(`/api/photos/${photo.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await list()).length, 1);
  assert.ok(fs.existsSync(path.join(DATA, "photos", "removed", `${photo.id}.jpg`)));
  assert.equal((await call("/photo/..%2f..%2fconfig.json/full")).status, 404);
});

test("wrong codes are slowed down", async () => {
  let last;
  for (let i = 0; i < 11; i += 1) last = await call("/api/enter", { method: "POST", body: JSON.stringify({ code: "guess" }) });
  assert.equal(last.status, 429);
});

test("set-up refuses an address or key that isn't right", () => {
  const good = { tohyeeUrl: "https://t.example", tohyeeKey: KEY, houseCode: "white dog" };
  for (const bad of [{ tohyeeUrl: "http://192.168.1.9:3000" }, { tohyeeKey: "x" }, { houseCode: "123" }]) assert.throws(() => settings.save({ ...good, ...bad }));
});
