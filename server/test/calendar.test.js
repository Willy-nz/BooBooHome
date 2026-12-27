"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { start, fakeTohyee } = require("./helpers");
const { startsInRange, tohyeeUrl } = require("../src/calendar");
const { today, addDays } = require("../src/util");

let n = 0;
const key = () => `test-key-${String((n += 1)).padStart(12, "0")}`;
const KEY = `tohyee_screen_${"a".repeat(43)}`;
const week = async (b, from, days = 6) => (await b.get(`/api/events?from=${from}&to=${addDays(from, days)}`)).data;

test("repeats land on the right days", () => {
  const row = (start_date, repeat, more) => ({ start_date, end_date: start_date, repeat, repeat_until: null, skips: "[]", ...more });
  assert.deepEqual(startsInRange(row("2027-01-04", "weekly"), "2027-02-01", "2027-02-14"), ["2027-02-01", "2027-02-08"]);
  assert.deepEqual(startsInRange(row("2027-01-04", "fortnightly"), "2027-01-10", "2027-02-02"), ["2027-01-18", "2027-02-01"]);
  assert.deepEqual(startsInRange(row("2027-01-31", "monthly"), "2027-02-01", "2027-04-30"), ["2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(startsInRange(row("2024-02-29", "yearly"), "2027-02-01", "2028-03-01"), ["2027-02-28", "2028-02-29"]);
  assert.deepEqual(startsInRange(row("2027-01-04", "weekly", { repeat_until: "2027-01-12", skips: '["2027-01-04"]' }), "2027-01-01", "2027-03-01"), ["2027-01-11"]);
  assert.deepEqual(startsInRange({ ...row("2027-01-04", "weekly"), end_date: "2027-01-06" }, "2027-01-13", "2027-01-13"), ["2027-01-11"]);
  // Far ahead, checked against counting one by one.
  assert.equal(startsInRange(row("2000-01-31", "monthly"), "2027-01-01", "2027-12-31").length, 12);
});

test("events can be added, moved, given to people and removed, and two people can't overwrite each other", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const mum = (await b.post("/api/people", { name: "Mum", kind: "adult", colour: 0 })).data.id;
  const dad = (await b.post("/api/people", { name: "Dad", kind: "adult", colour: 1 })).data.id;
  const k = key();
  const add = { title: "Dentist", date: "2027-02-10", startTime: "09:30", endTime: "10:00", people: [mum], requestKey: k };
  const made = (await b.post("/api/events", add)).data.event;
  assert.equal((await b.post("/api/events", add)).data.event.id, made.id, "sending it twice adds it once");
  assert.equal((await b.patch(`/api/events/${made.id}`, { version: 1, date: "2027-02-12", people: [dad] })).status, 200);
  assert.equal((await b.patch(`/api/events/${made.id}`, { version: 1, date: "2027-02-13" })).status, 409);
  const [e] = (await week(b, "2027-02-08")).events;
  assert.deepEqual([e.date, e.endDate, e.startTime, e.people], ["2027-02-12", "2027-02-12", "09:30", [dad]]);
  await b.del(`/api/people/${dad}`);
  assert.deepEqual((await week(b, "2027-02-08")).events[0].people, []);
  await b.del(`/api/events/${made.id}?version=2`);
  assert.equal((await week(b, "2027-02-08")).events.length, 0);
  for (const bad of [{ title: "" }, { date: "2027-02-30" }, { startTime: "25:00" }, { endTime: "10:00" }, { startTime: "10:00", endTime: "09:00" }, { endDate: "2027-01-01" }, { repeat: "daily" }]) {
    assert.equal((await b.post("/api/events", { title: "x", date: "2027-02-10", requestKey: key(), ...bad })).status, 400, JSON.stringify(bad));
  }
});

test("one date of a repeat can be moved or removed on its own", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const e = (await b.post("/api/events", { title: "Daycare", date: "2027-02-01", repeat: "weekly", requestKey: key() })).data.event;
  assert.equal((await b.post(`/api/events/${e.id}/move-one`, { version: 1, onDate: "2027-02-08", to: "2027-02-09", requestKey: key() })).status, 200);
  assert.deepEqual((await week(b, "2027-02-01", 14)).events.map((x) => x.date), ["2027-02-01", "2027-02-09", "2027-02-15"]);
  assert.equal((await b.del(`/api/events/${e.id}?version=2&onDate=2027-02-15`)).status, 200);
  assert.equal((await b.del(`/api/events/${e.id}?version=3&onDate=2027-02-16`)).status, 400);
  assert.deepEqual((await week(b, "2027-02-15", 7)).events.map((x) => x.date), ["2027-02-22"]);
});

test("Tohyee's calendar is the calendar once it's linked, and its key never leaves the server", async (t) => {
  const tohyee = fakeTohyee(KEY);
  const s = await start(t, { fetch: tohyee.fetch });
  const { b } = await s.parent();
  const mum = (await b.post("/api/people", { name: "Mum", kind: "adult", colour: 0 })).data.id;
  const soon = addDays(today(), 2);
  await b.post("/api/events", { title: "Kept here", date: soon, requestKey: key() });
  tohyee.events.push({ id: "77", title: "Market day", label: "business", date: soon, endDate: soon, startTime: null, endTime: null, notes: null, repeat: null, repeatUntil: null, version: 4 });
  assert.equal((await b.post("/api/tohyee", { url: "http://localhost:3000", key: "nope" })).status, 400);
  assert.equal((await b.post("/api/tohyee", { url: "http://localhost:3000", key: KEY.replace("aaa", "bbb") })).status, 502);
  assert.equal((await b.post("/api/tohyee", { url: "http://localhost:3000/", key: KEY })).data.organisation, "Test Shop");

  let seen = await week(b, soon);
  assert.deepEqual(seen.events.map((e) => [e.title, e.source]), [["Kept here", "home"], ["Market day", "tohyee"]]);
  const made = (await b.post("/api/events", { title: "Swimming", date: soon, people: [mum], requestKey: key() })).data.event;
  assert.equal(tohyee.events[1].title, "Swimming");
  assert.equal(tohyee.events[1].label, "family");
  assert.equal(tohyee.events[1].people, undefined, "who it's for stays in BooBooHome");
  assert.equal((await b.patch(`/api/events/${made.id}`, { version: made.version, date: addDays(soon, 1) })).status, 200);
  seen = await week(b, soon);
  assert.deepEqual(seen.events.filter((e) => e.title === "Swimming").map((e) => [e.date, e.people]), [[addDays(soon, 1), [mum]]]);

  const state = await b.get("/api/state");
  assert.equal(state.data.tohyee.summary.ordersToSend, 3);
  for (const r of [state, await b.get("/api/server")]) assert.ok(!r.buffer.includes("tohyee_screen_"));
  assert.ok(!s.store.get("select value from settings where key = 'tohyee'").value.includes(KEY), "stored encrypted");

  tohyee.down = true;
  await s.app.calendar.tohyee.poll();
  seen = await week(b, soon);
  assert.equal(seen.events.length, 3, "still shows what it last knew");
  assert.match(seen.tohyee.problem, /Can't reach Tohyee/);
  const fail = await b.post("/api/events", { title: "Lost?", date: soon, requestKey: key() });
  assert.equal(fail.status, 502);
  assert.match(fail.data.error, /nothing was changed/);
  await b.del("/api/tohyee");
  assert.deepEqual((await week(b, soon)).events.map((e) => e.title), ["Kept here"]);
});

test("the key only goes to https or home addresses", () => {
  for (const ok of ["http://localhost:3000", "http://192.168.1.5:3000", "https://pc.tail.ts.net"]) assert.ok(tohyeeUrl(ok));
  for (const bad of ["http://example.com", "ftp://localhost", "https://a:b@example.com", "nonsense", "http://192.168.1.5.evil.com@x"]) assert.throws(() => tohyeeUrl(bad), undefined, bad);
});
