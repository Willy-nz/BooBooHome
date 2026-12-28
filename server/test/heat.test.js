"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { start } = require("./helpers");
const { pretendHub } = require("./pretend-hub");
const { decide, stretch, lastSent } = require("../src/heat");
const { readAnswer } = require("../src/tapo");
const { wallClock } = require("../src/util");

const LOGIN = { address: "192.168.1.50", email: "me@example.com", password: "Tapo-pass-1" };
const RULE = { heat: { on: true, below: 8, to: 20 }, cool: { on: true, above: 26, to: 22 }, from: "06:30", until: "21:00" };
const last = (hub) => { const t = hub.told[hub.told.length - 1]; return t && [t.power, t.mode, t.temp]; };

async function home(t, { hub = pretendHub(), found = [] } = {}) {
  const s = await start(t, { fetch: hub.fetch, findHubs: async () => found });
  const { b } = await s.parent();
  const weather = (temp, at = Date.now()) => {
    const day = wallClock(new Date(at)).slice(0, 10);
    s.store.setSetting("weather_cache", { at, place: "Here", now: { temp }, days: [], hours: Array.from({ length: 24 }, (_, hour) => ({ date: day, hour, temp: temp + 1 })) });
  };
  s.store.setSetting("place", { name: "Here", lat: 1, lon: 1 });
  return { hub, s, b, weather };
}
/** Stops the clock at a time today, and moves it on when asked. */
function clock(t, hhmm) {
  let now = new Date();
  now.setHours(+hhmm.slice(0, 2), +hhmm.slice(3), 0, 0);
  t.mock.timers.enable({ apis: ["Date"], now });
  return (minutes) => t.mock.timers.tick(minutes * 60000);
}
const tick = (s) => s.app.heat.tick();

test("a parent links the hub, and the buttons do what they say", async (t) => {
  const { hub, s, b } = await home(t, { found: [{ address: "192.168.1.50", model: "H110", mac: "AABBCC001122", port: 80, ready: true }] });
  assert.deepEqual((await b.post("/api/heat/find")).data.hubs, [{ address: "192.168.1.50", model: "H110", ready: true }]);
  assert.equal((await b.post("/api/heat/link", { ...LOGIN, password: "wrong" })).status, 400);
  assert.deepEqual((await b.post("/api/heat/link", { ...LOGIN, email: "Me@Example.com" })).data, { pumps: 2 });
  assert.equal((await b.get("/api/state")).data.heat.linked, true);
  const { pumps } = (await b.get("/api/heat")).data;
  assert.deepEqual(pumps.map((p) => [p.name, p.state]), [["Lounge", { on: false, mode: "heat", temp: 21, fan: "auto" }], ["Bedroom", null]]);
  let r = await b.post("/api/heat", { id: "pump1", on: true });
  assert.deepEqual(last(hub), [true, 1, 21]);
  assert.equal(r.data.pumps[0].state.on, true);
  assert.match(r.data.pumps[0].log[0].words, /On, heating to 21°: by hand/);
  r = await b.post("/api/heat", { id: "pump1", mode: "cool", temp: 19, fan: "high" });
  assert.deepEqual(hub.told.at(-1), { id: "pump1", power: true, on: true, mode: 0, temp: 19, wind_speed: 3, wind_direct: 0 });
  for (const bad of [{ temp: 31 }, { temp: 20.5 }, { mode: "dry" }, { on: "yes" }, {}]) assert.equal((await b.post("/api/heat", { id: "pump1", ...bad })).status, 400);
  assert.equal((await b.post("/api/heat", { id: "nope", on: true })).status, 404);
  assert.match((await b.post("/api/heat", { id: "pump2", on: true })).data.error, /once in the Tapo app/);
  const kept = JSON.stringify(s.store.all("select value from settings"));
  assert.ok(!kept.includes("Tapo-pass-1") && !kept.includes("me@example.com"), "the password isn't kept");
  assert.equal((await b.del("/api/heat")).status, 200);
  assert.deepEqual((await b.get("/api/heat")).data, { linked: false, pumps: [] });
});

test("the kitchen screen can press the buttons but not link hubs or change rules, and strangers can do nothing", async (t) => {
  const { s, b } = await home(t);
  await b.post("/api/heat/link", LOGIN);
  const { b: screen } = await s.linkScreen(b);
  assert.equal((await screen.get("/api/heat")).data.pumps.length, 2);
  assert.equal((await screen.post("/api/heat", { id: "pump1", on: true })).status, 200);
  for (const [m, w] of [["PUT", "/api/heat/rule"], ["POST", "/api/heat/link"], ["POST", "/api/heat/find"], ["DELETE", "/api/heat"]]) assert.ok([401, 403].includes((await screen.call(m, w, {})).status), w);
  for (const [m, w] of [["GET", "/api/heat"], ["POST", "/api/heat"], ["POST", "/api/heat/auto"]]) assert.equal((await s.browser().call(m, w, m === "GET" ? undefined : {})).status, 401);
  for (const address of ["8.8.8.8", "127.0.0.1", "tapo.example", "192.168.1.50:80"]) assert.equal((await b.post("/api/heat/link", { ...LOGIN, address })).status, 400);
});

test("a cold day and a hot one: on when it's cold, off when it warms, never flicking, off at the end", async (t) => {
  const { hub, s, b, weather } = await home(t);
  const later = clock(t, "06:00");
  await b.post("/api/heat/link", LOGIN);
  weather(3);
  assert.equal((await b.call("PUT", "/api/heat/rule", { id: "pump1", rule: RULE })).status, 200);
  await tick(s);
  assert.equal(hub.told.length, 0, "too early");
  later(31);
  await tick(s);
  assert.deepEqual(last(hub), [true, 1, 20]);
  later(30);
  weather(9);
  await tick(s);
  assert.equal(hub.told.length, 1, "9 isn't warm enough to go off when it came on at 8");
  weather(10);
  await tick(s);
  assert.deepEqual(last(hub), [false, 1, 20]);
  weather(7);
  later(10);
  await tick(s);
  assert.equal(hub.told.length, 2, "it rests 20 minutes first");
  later(11);
  weather(27);
  await tick(s);
  assert.deepEqual(last(hub), [true, 0, 22]);
  later(14 * 60);
  weather(30);
  await tick(s);
  assert.deepEqual(last(hub), [false, 0, 22], "off at the end, however hot");
  const seen = (await b.get("/api/heat")).data.pumps[0];
  assert.match(seen.log[0].words, /^Off: it's the end time/);
  await tick(s);
  assert.equal(hub.told.length, 4);
});

test("changing it by hand, or in the Tapo app, makes the weather leave it alone until the next day", async (t) => {
  const { hub, s, b, weather } = await home(t);
  const later = clock(t, "07:00");
  await b.post("/api/heat/link", LOGIN);
  weather(2);
  await b.call("PUT", "/api/heat/rule", { id: "pump1", rule: RULE });
  await tick(s);
  assert.equal(last(hub)[0], true);
  await b.post("/api/heat", { id: "pump1", on: false });
  const n = hub.told.length;
  for (let i = 0; i < 20; i += 1) { later(60); weather(2); await tick(s); if (i === 3) assert.equal((await b.get("/api/heat")).data.pumps[0].held, true); }
  assert.equal(hub.told.length, n, "left alone, and nothing to turn off at the end");
  later(4 * 60);
  weather(2);
  await tick(s);
  assert.deepEqual([hub.told.length, last(hub)[0]], [n + 1, true], "the next morning it's back");
  await b.get("/api/heat");
  hub.pumps[0].ac_status = "P1_M1_T27_S0_D0";
  later(2);
  assert.equal((await b.get("/api/heat")).data.pumps[0].held, true);
  weather(20);
  later(30);
  await tick(s);
  assert.equal(hub.told.length, n + 1);
});

test("a hub that never updates its own note doesn't look like someone changed it", async (t) => {
  const hub = pretendHub();
  hub.updates = false;
  const { s, b, weather } = await home(t, { hub });
  const later = clock(t, "12:00");
  await b.post("/api/heat/link", LOGIN);
  weather(2);
  await b.call("PUT", "/api/heat/rule", { id: "pump1", rule: RULE });
  await tick(s);
  for (let i = 0; i < 3; i += 1) { later(1); const p = (await b.get("/api/heat")).data.pumps[0]; assert.deepEqual([p.state.on, p.held], [true, false]); }
});

test("with no weather it starts nothing, uses the forecast for a while, and still turns off at the end", async (t) => {
  const { hub, s, b, weather } = await home(t);
  const later = clock(t, "10:00");
  await b.post("/api/heat/link", LOGIN);
  weather(1, Date.now() - 13 * 3600000);
  await b.call("PUT", "/api/heat/rule", { id: "pump1", rule: RULE });
  await tick(s);
  assert.equal(hub.told.length, 0);
  weather(1, Date.now() - 3 * 3600000);
  await tick(s);
  assert.equal(hub.told.length, 1);
  assert.match((await b.get("/api/heat")).data.pumps[0].log[0].words, /2° outside/);
  later(12 * 60);
  await tick(s);
  assert.equal(last(hub)[0], false);
});

test("when the hub's away it says so, keeps trying to turn off, and finds the hub at a new address", async (t) => {
  const found = [];
  const { hub, s, b, weather } = await home(t, { found });
  const later = clock(t, "20:00");
  await b.post("/api/heat/link", LOGIN);
  weather(1);
  await b.call("PUT", "/api/heat/rule", { id: "pump1", rule: RULE });
  await tick(s);
  hub.down = true;
  later(61);
  await tick(s);
  assert.match((await b.get("/api/heat")).data.problem, /Can't reach the Tapo hub/);
  hub.down = false;
  hub.address = "192.168.1.77";
  found.push({ address: "192.168.1.77", model: "H110", mac: "AABBCC001122", port: 80, ready: true });
  later(11);
  await tick(s);
  assert.equal(last(hub)[0], false);
  assert.equal((await b.get("/api/heat")).data.problem, null);
});

test("it signs in again when the hub forgets it, and says what to do when the hub is closed to other apps", async (t) => {
  const { hub, b } = await home(t);
  hub.closed = true;
  assert.match((await b.post("/api/heat/link", LOGIN)).data.error, /Third-Party Compatibility/);
  hub.closed = false;
  await b.post("/api/heat/link", LOGIN);
  hub.forget();
  const n = hub.signIns;
  assert.equal((await b.post("/api/heat", { id: "pump1", on: true })).status, 200);
  assert.equal(hub.signIns, n + 1);
  hub.refuse = true;
  const r = await b.post("/api/heat", { id: "pump1", on: false });
  assert.equal(r.status, 502);
  assert.equal((await b.get("/api/heat")).data.pumps[0].state.on, true, "it doesn't claim what didn't happen");
  hub.refuse = false;
  hub.model = "P110";
  assert.match((await b.post("/api/heat/link", LOGIN)).data.error, /not the H110/);
});

test("rules have to make sense, and changing the warmth tells a running heat pump", async (t) => {
  const { hub, s, b, weather } = await home(t);
  clock(t, "12:00");
  await b.post("/api/heat/link", LOGIN);
  const rule = (change) => b.call("PUT", "/api/heat/rule", { id: "pump1", rule: { ...RULE, ...change } });
  for (const bad of [{ heat: { on: false, below: 8, to: 20 }, cool: { on: false, above: 26, to: 22 } }, { cool: { on: true, above: 15, to: 22 }, heat: { on: true, below: 14, to: 20 } }, { from: "09:00", until: "09:00" }, { from: "9am" }, { heat: { on: true, below: 8, to: 40 } }]) assert.equal((await rule(bad)).status, 400);
  weather(1);
  await rule({});
  await tick(s);
  await rule({ heat: { on: true, below: 8, to: 23 } });
  assert.deepEqual(last(hub), [true, 1, 23]);
  s.store.setSetting("place", null);
  assert.equal((await b.post("/api/heat/auto", { id: "pump1", on: true })).status, 400);
  assert.equal((await b.post("/api/heat/auto", { id: "pump1", on: false })).status, 200);
  const n = hub.told.length;
  await tick(s);
  assert.equal(hub.told.length, n, "stopping leaves it as it is");
});

test("times can run past midnight, and the hub's answers are read carefully", () => {
  const night = { ...RULE, on: true, from: "20:00", until: "07:00" };
  assert.equal(stretch(night, "2026-07-02T03:00:00"), "2026-07-01");
  assert.equal(stretch(night, "2026-07-01T23:00:00"), "2026-07-01");
  assert.equal(stretch(night, "2026-07-02T07:00:00"), null);
  assert.deepEqual(decide(night, { ours: "heat" }, 1, "2026-07-02T07:00:00", 9e9), { on: false, why: "time" });
  assert.equal(lastSent({ ac_status: "P1_M1_T21" }), null);
  assert.equal(lastSent({}), null);
  const answer = (r) => Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({ result: r }))]);
  assert.deepEqual(readAnswer(answer({ device_model: "H110(EU)", mac: "aa-bb-cc-00-11-22", mgt_encrypt_schm: { encrypt_type: "TPAP", http_port: 4433 } }), "192.168.1.9"), { address: "192.168.1.9", model: "H110", mac: "AABBCC001122", port: 4433, ready: false });
  assert.equal(readAnswer(answer({ device_model: "P110" }), "192.168.1.9"), null);
  assert.equal(readAnswer(Buffer.from("junk"), "192.168.1.9"), null);
});
