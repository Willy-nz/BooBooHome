"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const acorn = require("acorn");
const { DatabaseSync } = require("node:sqlite");
const { start, fakeTohyee } = require("./helpers");
const { packFor } = require("../src/weather");
const { cleanJpeg } = require("../src/photos");
const { openStore, MIGRATIONS } = require("../src/db");
const { today, addDays } = require("../src/util");

const segment = (marker, body) => Buffer.concat([Buffer.from([0xff, marker]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 255]), body]);
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from("JFIF\0")), segment(0xe1, Buffer.from("Exif\0\0 GPS 45.87S 170.50E")), segment(0xdb, Buffer.alloc(65)), Buffer.from([0xff, 0xda]), Buffer.alloc(100, 7), Buffer.from([0xff, 0xd9])]);

test("photos lose where they were taken, and only signed-in people and screens can see them", async (t) => {
  assert.ok(!cleanJpeg(jpeg()).includes("GPS"));
  assert.throws(() => cleanJpeg(Buffer.from("<html>".repeat(40))));
  const s = await start(t);
  const { b } = await s.parent();
  const id = (await b.call("POST", "/api/photos", jpeg())).data.id;
  const { b: screen } = await s.linkScreen(b);
  const seen = await screen.get(`/photos/${id}.jpg`);
  assert.equal(seen.headers["content-type"], "image/jpeg");
  assert.ok(!seen.buffer.includes("GPS"));
  assert.equal((await s.browser().get(`/photos/${id}.jpg`)).status, 401);
  assert.equal((await screen.call("POST", "/api/photos", jpeg())).status, 401);
  assert.equal((await b.get("/photos/..%2f..%2fsecret.key")).status, 404);
  assert.equal((await b.get("/../secret.key")).status, 404);
  await b.del(`/api/photos/${id}`);
  assert.equal((await b.get(`/photos/${id}.jpg`)).status, 404);
});

test("packing follows the forecast", () => {
  const wet = Array.from({ length: 24 }, (_, hour) => ({ hour, chance: hour >= 15 ? 80 : 10 }));
  const p = packFor({ max: 14, min: 8, rain: 4, chance: 80, gust: 20, uv: 2, sky: "rain" }, wet);
  assert.equal(p.wear, "Long pants, T-shirt, jumper");
  assert.equal(p.extra, "raincoat, gumboots");
  assert.equal(p.note, "Rain likely from 3 pm.");
  const hot = packFor({ max: 26, min: 14, rain: 0, chance: 0, gust: 70, uv: 9, sky: "sun" }, []);
  assert.equal(hot.extra, "sunhat, sunscreen");
  assert.equal(hot.note, "Very windy.");
});

test("the weather shows once there's a town, and nothing old is passed off as today's", async (t) => {
  const fake = fakeTohyee("x");
  const days = Array.from({ length: 7 }, (_, i) => addDays(today(), i));
  const seven = (v) => days.map(() => v);
  fake.weather = (u) => Response.json(u.hostname.startsWith("geocoding") ? { results: [{ name: "Dunedin", admin1: "Otago", country: "New Zealand", latitude: -45.87416, longitude: 170.50361 }] } : {
    current: { temperature_2m: 15.4, weather_code: 3 },
    daily: { time: days, weather_code: seven(61), temperature_2m_max: seven(16.2), temperature_2m_min: seven(9), precipitation_sum: seven(3), precipitation_probability_max: seven(70), wind_gusts_10m_max: seven(30), uv_index_max: seven(4) },
    hourly: { time: days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`)), temperature_2m: Array(168).fill(12), precipitation_probability: Array(168).fill(60), weather_code: Array(168).fill(61) },
  });
  const s = await start(t, { fetch: fake.fetch });
  const { b } = await s.parent();
  assert.equal((await b.get("/api/weather")).data.weather, null);
  const [place] = (await b.get("/api/places?name=dunedin")).data.places;
  await b.post("/api/place", place);
  const { weather } = (await b.get("/api/weather")).data;
  assert.equal(weather.now.temp, 15);
  assert.equal(weather.packTomorrow.extra, "raincoat, gumboots, sunhat, sunscreen");
  const old = s.store.setting("weather_cache");
  s.store.setSetting("weather_cache", { ...old, at: old.at - 13 * 3600000 });
  assert.equal((await b.get("/api/weather")).data.weather, null);
});

test("backups open, keep a fortnight, and lost keys are caught", async (t) => {
  const s = await start(t);
  await s.parent();
  for (let i = 0; i < 16; i += 1) s.store.backUp(addDays("2027-01-01", i));
  const kept = fs.readdirSync(path.join(s.dir, "backups")).sort();
  assert.equal(kept.length, 14);
  const copy = new DatabaseSync(path.join(s.dir, "backups", kept[0]), { readOnly: true });
  assert.equal(copy.prepare("select username from users").get().username, "alex");
  copy.close();
  fs.renameSync(path.join(s.dir, "secret.key"), path.join(s.dir, "gone.key"));
  assert.throws(() => openStore(s.dir), /secret.key is missing/);
});

test("the pages keep to what an older photo frame's browser understands", () => {
  const dir = path.join(__dirname, "..", "public");
  acorn.parse(fs.readFileSync(path.join(dir, "app.js"), "utf8"), { ecmaVersion: 2017 });
  const js = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  assert.doesNotMatch(js, /replaceChildren|\.flat\(|\.at\(|innerHTML|structuredClone|replaceAll/);
  const names = [...js.matchAll(/^  (?:async )?function (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], "two functions share a name, so the second would quietly win");
  const css = fs.readFileSync(path.join(dir, "app.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /[;{]gap:|[;{]inset:|:has\(|@container|aspect-ratio/);
  // Seen on the real frame: its browser squeezed what's in a flex button, and a filter dimmed the cards but not the page behind them.
  assert.match(css, /\nbutton\{[^}]*align-items:stretch/);
  assert.doesNotMatch(css, /\.kitchen(\.is-dim)?\{[^}]*filter/);
  // Every kitchen page keeps its dimming when it's drawn again in the night; the photos page once didn't.
  assert.equal((js.match(/class: "kitchen"/g) || []).length, (js.match(/class: "kitchen" \+.*S\.dim \? " is-dim"/g) || []).length);
});

test("data from the first release opens, with a copy kept from before the change", (t) => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "booboo-old-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  openStore(dir).close(); // makes the folders and key
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith("booboohome.db"))) fs.rmSync(path.join(dir, f));
  const old = new DatabaseSync(path.join(dir, "booboohome.db"));
  old.exec(MIGRATIONS[0]);
  old.exec("pragma user_version = 1; insert into people (name, kind, colour, sort) values ('Rex', 'pet', 3, 1)");
  old.close();
  const store = openStore(dir);
  assert.equal(store.get("select name from people").name, "Rex");
  assert.equal(store.get("pragma user_version").user_version, MIGRATIONS.length);
  assert.ok(fs.existsSync(path.join(dir, "backups", "booboohome-before-update-from-1.db")));
  store.close();
});

test("the clips for trying video on the kitchen screen are sent as video, and are all there", async (t) => {
  const s = await start(t);
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  for (const name of ["small", "full", "phone"]) {
    assert.ok(js.includes(`["${name}", "`));
    const r = await s.browser("home").call("GET", `/try/${name}.mp4`);
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "video/mp4");
  }
});
