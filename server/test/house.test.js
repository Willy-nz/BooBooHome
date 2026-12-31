"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { start } = require("./helpers");
const { SCENES, EXTRA } = require("../src/house");

const segment = (marker, body) => Buffer.concat([Buffer.from([0xff, marker]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 255]), body]);
const jpeg = (fill) => Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, Buffer.from("Exif\0\0 GPS here")), segment(0xdb, Buffer.alloc(65)), Buffer.from([0xff, 0xda]), Buffer.alloc(100, fill), Buffer.from([0xff, 0xd9])]);
const png = (fill) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50, fill)]);
const set = (fill, change = {}) => ({
  booboohome: "house-pictures", scenes: Object.fromEntries(SCENES.map((n) => [n, jpeg(fill).toString("base64")])),
  icons: Object.fromEntries(["180", "192", "512"].map((n) => [n, png(fill).toString("base64")])), ...change,
});

test("the family's house shows to people signed in and the kitchen screen, and nobody else", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const ordinary = (await b.get("/icon-192.png")).buffer;
  assert.equal((await b.get("/api/state")).data.house, null);
  assert.equal((await b.get("/house/sunny.jpg")).status, 404);
  for (const other of [s.browser(), screen]) assert.ok([401, 403].includes((await other.post("/api/house", set(1))).status));

  assert.equal((await b.post("/api/house", set(1))).status, 200);
  const at = (await screen.get("/api/state")).data.house;
  assert.ok(at > 0);
  for (const who of [b, screen]) {
    const seen = await who.get(`/house/night.jpg?${at}`);
    assert.equal(seen.headers["content-type"], "image/jpeg");
    assert.match(seen.headers["cache-control"], /private/);
    assert.ok(!seen.buffer.includes("GPS"));
    assert.deepEqual((await who.get("/icon-192.png")).buffer, png(1));
  }
  assert.equal((await s.browser().get("/house/night.jpg")).status, 401);
  assert.equal((await s.browser().get("/api/state")).data.house, undefined);
  assert.deepEqual((await s.browser().get("/icon-192.png")).buffer, ordinary);
  assert.equal((await b.get("/house/..%2f..%2fsecret.key")).status, 404);

  assert.equal((await b.del("/api/house")).status, 200);
  assert.equal((await b.get("/house/night.jpg")).status, 404);
  assert.deepEqual((await b.get("/icon-192.png")).buffer, ordinary);
});

test("one picture can be swapped, and a wet night has its own when there is one", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const drawn = await require("sharp")({ create: { width: 2400, height: 1000, channels: 3, background: "#123" } }).png().toBuffer();
  assert.equal((await b.call("POST", "/api/house/rainynight", drawn)).status, 409);
  await b.post("/api/house", set(1));
  const get = async (name) => (await screen.get(`/house/${name}.jpg`)).buffer;
  assert.deepEqual(await get("rainynight"), await get("night"));
  const at = (await b.get("/api/state")).data.house;
  assert.equal((await b.call("POST", "/api/house/rainynight", drawn)).status, 200);
  assert.ok((await b.get("/api/state")).data.house > at);
  assert.notDeepEqual(await get("rainynight"), await get("night"));
  assert.equal((await require("sharp")(await get("rainynight")).metadata()).width, 1600);
  assert.equal((await b.call("POST", "/api/house/secret", drawn)).status, 400);
  assert.equal((await b.call("POST", "/api/house/night", Buffer.from("no"))).status, 415);
  assert.ok([401, 403].includes((await screen.call("POST", "/api/house/night", drawn)).status));
  // The others borrow the nearest one until they have their own.
  assert.deepEqual(await get("stormynight"), await get("rainynight"));
  assert.deepEqual(await get("snowynight"), await get("night"));
  assert.deepEqual(await get("snowy"), await get("cloudy"));
  // A whole new set without one keeps it.
  const kept = await get("rainynight");
  await b.post("/api/house", set(2));
  assert.deepEqual(await get("rainynight"), kept);
  // And one set can bring all ten.
  const all = set(4);
  Object.keys(EXTRA).forEach((n, i) => { all.scenes[n] = jpeg(10 + i).toString("base64"); });
  assert.equal((await b.post("/api/house", all)).status, 200);
  assert.equal(new Set(await Promise.all(Object.keys(EXTRA).map(async (n) => (await get(n)).toString("hex")))).size, 4);
});

test("a wrong or half-finished file changes nothing", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  await b.post("/api/house", set(1));
  const before = (await b.get("/house/rainy.jpg")).buffer;
  const missing = set(2);
  delete missing.scenes.stormy;
  for (const bad of [{ hello: 1 }, missing, set(2, { icons: { 180: "AAAA" } }), set(2, { scenes: { ...set(2).scenes, sunny: Buffer.from("<html>".repeat(40)).toString("base64") } })]) {
    assert.equal((await b.post("/api/house", bad)).status, 400);
  }
  assert.equal((await b.post("/api/house", set(2, { icons: { ...set(2).icons, 512: Buffer.alloc(1024 * 1024 + 1).toString("base64") } }))).status, 413);
  assert.deepEqual((await b.get("/house/rainy.jpg")).buffer, before);
  await b.post("/api/house", set(3, { icons: undefined }));
  assert.notDeepEqual((await b.get("/house/rainy.jpg")).buffer, before);
});

test("no picture of anyone's house is in this public project", () => {
  const dir = path.join(__dirname, "..", "public");
  assert.ok(!fs.existsSync(path.join(dir, "house")));
  const tracked = execFileSync("git", ["ls-files", "."], { cwd: path.join(__dirname, ".."), encoding: "utf8" });
  assert.doesNotMatch(tracked, /house-pictures|our-house|\/house\//);
});
