"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { start } = require("./helpers");
const { addDays, today } = require("../src/util");

const picture = () => sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#cde" } }).withExif({ IFD0: { Make: "SecretCamera" } }).jpeg().toBuffer();

test("the bar freezer has four bins, and food stays frozen as long when it goes between freezers", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { ids } = (await b.post("/api/stock", { items: "peas\nmince", place: "bar", bin: 3 })).data;
  const one = async (id) => (await b.get("/api/home")).data.stock.find((x) => x.id === id);
  assert.deepEqual([(await one(ids[0])).place, (await one(ids[0])).bin], ["bar", 3]);
  const old = addDays(today(), -30);
  await b.patch(`/api/stock/${ids[0]}`, { since: old, bin: 4 });
  await b.patch(`/api/stock/${ids[0]}`, { place: "freezer" });
  let peas = await one(ids[0]);
  assert.deepEqual([peas.place, peas.bin, peas.since], ["freezer", null, old]);
  await b.patch(`/api/stock/${ids[0]}`, { place: "fridge" });
  peas = await one(ids[0]);
  assert.deepEqual([peas.since, peas.left], [today(), 5]);
  assert.equal((await b.patch(`/api/stock/${ids[1]}`, { bin: 5 })).status, 400);
});

test("fridge photos: only the family and its AI, only while it's on, and gone a day after it has looked", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const tohyee = s.browser();
  const { key } = (await b.post("/api/work-share", { kitchen: true })).data;
  const ask = (method, where, body, k = key) => tohyee.call(method, where, body, { authorization: `Bearer ${k}`, origin: undefined });
  const send = async (who, where = "?place=bar&bin=2") => who.call("POST", `/api/kitchen-photos${where}`, await picture());
  const first = await send(b);
  assert.equal(first.status, 201);
  assert.equal((await send(b, "")).status, 201);
  const { id } = first.data;
  assert.equal((await send(s.browser())).status, 401);
  assert.equal((await send(b, "?place=shed")).status, 400);
  assert.equal((await b.call("POST", "/api/kitchen-photos", Buffer.from("not a picture"))).status, 415);
  const kept = path.join(s.dir || s.app.dataDir || "", "kitchen-photos", `${id}.jpg`);

  const seen = (await ask("GET", "/api/kitchen/v1")).data.photos;
  assert.deepEqual(seen.map((p) => [p.place, p.bin]), [["bar", 2], [null, null]]);
  assert.deepEqual(Object.keys(seen[0]).sort(), ["bin", "id", "place", "taken"]);
  assert.equal((await ask("GET", `/api/kitchen/v1/photo/${id}`)).status, 200);
  assert.equal((await ask("GET", `/api/kitchen/v1/photo/${id}`, null, `booboo_work_${"x".repeat(43)}`)).status, 401);
  assert.equal((await ask("GET", `/api/kitchen/v1/photo/${"0".repeat(24)}`)).status, 404);
  assert.notEqual((await tohyee.call("GET", `/api/kitchen-photos/${id}.jpg`, null, { authorization: `Bearer ${key}` })).status, 200, "the key only works on its own address");
  assert.equal((await screen.get(`/api/kitchen-photos/${id}.jpg`)).status, 200);
  if (fs.existsSync(kept)) {
    const made = fs.readFileSync(kept);
    assert.equal((await sharp(made).metadata()).width, 2400);
    assert.ok(!made.includes("SecretCamera"), "nothing about the camera or place is kept");
  } else assert.fail(`no ${kept}`);
  await b.call("PUT", "/api/work-share", { kitchen: false });
  assert.equal((await ask("GET", `/api/kitchen/v1/photo/${id}`)).status, 403);
  await b.call("PUT", "/api/work-share", { kitchen: true });

  // A change that fails keeps the photo to look at again.
  assert.equal((await ask("POST", "/api/kitchen/v1", { gone: [{ id: 999 }], photosDone: [id] })).status, 404);
  assert.equal((await b.get("/api/home")).data.kitchenPhotos.length, 2);
  const since = addDays(today(), -4);
  const done = await ask("POST", "/api/kitchen/v1", { add: [{ name: "Carrots", since, sinceGuess: true, looks: "ageing", looksNote: "A bit bendy" }, { name: "Peas", place: "bar", bin: 2 }], photosDone: [id, "nope"], say: "Couldn't read the date on the ham." });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const home = (await b.get("/api/home")).data;
  assert.deepEqual(home.kitchenPhotos.map((p) => p.looked), [true, false]);
  assert.equal((await ask("GET", "/api/kitchen/v1")).data.photos.length, 1, "it isn't asked to look twice");
  assert.ok(fs.existsSync(kept), "the AI can't delete one");
  s.store.run("update kitchen_photos set looked_at = ? where id = ?", Date.now() - 86400001, id);
  assert.equal((await b.get("/api/home")).data.kitchenPhotos.length, 1);
  assert.ok(!fs.existsSync(kept));
  const { at, ...look } = home.kitchenLook;
  assert.ok(at);
  assert.deepEqual(look, { photos: 1, added: 2, changed: 0, gone: 0, say: "Couldn't read the date on the ham." });
  const carrots = home.stock.find((x) => x.name === "Carrots");
  assert.deepEqual([carrots.since, carrots.sinceGuess, carrots.looks, carrots.looksNote, carrots.lookedOn, carrots.left], [since, true, "ageing", "A bit bendy", today(), 1]);
  await b.patch(`/api/stock/${carrots.id}`, { looks: null });
  const fine = (await b.get("/api/home")).data.stock.find((x) => x.id === carrots.id);
  assert.deepEqual([fine.looks, fine.looksNote, fine.left], [null, null, 17]);
  await b.post("/api/kitchen-look/read", {});
  assert.equal((await b.get("/api/home")).data.kitchenLook, null);
  assert.equal((await b.del(`/api/kitchen-photos/${home.kitchenPhotos[1].id}`)).status, 200);
  assert.equal((await b.get("/api/home")).data.kitchenPhotos.length, 0);
});
