"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { start } = require("./helpers");
const { howLong, foodOf, FOODS } = require("../src/stock");
const { addDays, today } = require("../src/util");

const thing = (name, more = {}) => ({ name, place: foodOf(name).place, since: "2027-03-01", opened_on: null, pack_date: null, pack_kind: "use", ...more });
const said = (name, more, now) => { const x = howLong(thing(name, more), now); return [x.left, x.guess, x.state]; };

test("how long things last: the pack's date first, then a careful guess that says it's one", () => {
  assert.deepEqual(said("Chicken thighs", {}, "2027-03-01"), [2, true, "soon"]);
  assert.deepEqual(said("Chicken thighs", {}, "2027-03-03"), [0, true, "today"]);
  assert.deepEqual(said("Chicken thighs", {}, "2027-03-04"), [-1, true, "bin"]);
  assert.deepEqual(said("Leftovers", {}, "2027-03-04"), [-1, true, "bin"]);
  assert.deepEqual(said("Spinach", {}, "2027-03-08"), [-2, true, "check"]);
  assert.deepEqual(said("2L milk", { pack_date: "2027-03-12" }, "2027-03-01"), [11, false, "fresh"]);
  // Opened: whichever comes first.
  assert.deepEqual(said("Milk", { pack_date: "2027-03-12", opened_on: "2027-03-02" }, "2027-03-02"), [4, true, "fresh"]);
  assert.deepEqual(said("Milk", { pack_date: "2027-03-03", opened_on: "2027-03-02" }, "2027-03-02"), [1, false, "soon"]);
  // Past a use-by is out. Past a best before is worth a look, unless it's risky food.
  assert.deepEqual(said("Yoghurt", { pack_date: "2027-03-03" }, "2027-03-04"), [-1, false, "bin"]);
  assert.deepEqual(said("Yoghurt", { pack_date: "2027-03-03", pack_kind: "best" }, "2027-03-04"), [-1, false, "check"]);
  assert.deepEqual(said("Ham", { pack_date: "2027-03-03", pack_kind: "best" }, "2027-03-04"), [-1, false, "bin"]);
  assert.deepEqual(said("Rice", {}, "2029-03-04"), [null, false, "keeps"]);
  assert.deepEqual(said("Mince", { place: "freezer" }, "2027-03-31"), [60, true, "fresh"]);
  assert.equal(said("Mince", { place: "freezer" }, "2027-07-01")[2], "old");
});

test("how it looked in a photo brings its time forward and never puts it back", () => {
  const looked = (name, looks, more, now) => said(name, { looks, looked_on: "2027-03-02", ...more }, now);
  assert.deepEqual(looked("Spinach", "good", {}, "2027-03-08"), [-2, true, "check"], "looking fresh gives no more time");
  assert.deepEqual(looked("Chicken", "good", {}, "2027-03-05"), [-2, true, "bin"]);
  assert.deepEqual(looked("Carrots", "ageing", {}, "2027-03-02"), [1, true, "soon"]);
  assert.deepEqual(looked("Carrots", "ageing", {}, "2027-03-04"), [-1, true, "check"]);
  assert.deepEqual(looked("Chicken", "ageing", {}, "2027-03-04"), [-1, true, "bin"]);
  assert.deepEqual(looked("Milk", "off", { pack_date: "2027-04-01" }, "2027-03-02"), [-1, true, "bin"]);
  assert.equal(looked("Rice", "off", {}, "2027-03-02")[2], "bin");
  assert.deepEqual(looked("Mince", "ageing", { place: "bar" }, "2027-03-02"), [89, true, "old"]);
  assert.equal(looked("Mince", "off", { place: "bar" }, "2027-03-02")[2], "bin");
});

test("food words find the right sort, and every sort has its own picture name", () => {
  for (const [name, art, place] of [["Coconut milk", "tin", "pantry"], ["peanut butter", "peanut-butter", "pantry"], ["Butter", "butter", "fridge"], ["cream cheese", "soft-cheese", "fridge"], ["ice cream", "ice-cream", "freezer"], ["Frozen peas", "peas", "freezer"], ["tomato sauce", "sauce", "pantry"], ["sliced ham", "ham", "fridge"], ["leftover curry", "leftovers", "fridge"], ["bananas", "bananas", "pantry"], ["Mystery jar", "other", "fridge"]]) {
    assert.deepEqual([foodOf(name).art, foodOf(name).place], [art, place], name);
  }
  assert.equal(new Set(FOODS.map((f) => f[0])).size, FOODS.length);
  for (const art of [...FOODS.map((f) => f[0]), "other"]) assert.ok(fs.existsSync(path.join(__dirname, "..", "public", "kitchen", "plain", `${art}.svg`)), `${art} has no icon`);
  const have = path.join(__dirname, "..", "public", "kitchen", "food");
  if (fs.existsSync(have)) for (const f of fs.readdirSync(have)) assert.ok(f === "other.webp" || FOODS.some((x) => `${x[0]}.webp` === f), `${f} isn't a food's picture`);
});

test("putting in, opening, freezing, using up and undoing", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const stock = async (who = b) => (await who.get("/api/home")).data.stock;
  assert.equal((await screen.post("/api/stock", { items: "2L milk\nChicken, spinach" })).data.ids.length, 3);
  let all = await stock(screen);
  assert.deepEqual(all.map((x) => [x.name, x.amount, x.place]), [["Chicken", null, "fridge"], ["spinach", null, "fridge"], ["milk", "2L", "fridge"]]);
  assert.deepEqual(all.map((x) => x.shelf), [3, 4, 2]);
  const chicken = all[0];
  await b.patch(`/api/stock/${chicken.id}`, { packDate: addDays(today(), 1) });
  assert.equal((await stock())[0].left, 1);
  // Freezing it starts again, and the pack's date goes.
  const frozen = (await b.patch(`/api/stock/${chicken.id}`, { place: "freezer" })).data;
  assert.deepEqual([frozen.place, frozen.left, frozen.packDate, frozen.since], ["freezer", 90, null, today()]);
  await b.post(`/api/stock/${chicken.id}/gone`, { how: "used" });
  assert.equal((await stock()).length, 2);
  await b.post(`/api/stock/${chicken.id}/gone`, { how: "back" });
  assert.equal((await stock()).length, 3);
  for (const bad of [{ items: "" }, { name: "x", place: "shed" }, { name: "x", opened: addDays(today(), 2) }, { name: "x", packDate: "soon" }, { items: [null] }]) assert.equal((await b.post("/api/stock", bad)).status, 400, JSON.stringify(bad));
  assert.equal((await b.patch("/api/stock/999", { name: "x" })).status, 404);
  assert.equal((await s.browser().post("/api/stock", { items: "milk" })).status, 401);
  // The shopping: food goes in, the rest stays ticked.
  await b.post("/api/groceries", { items: "cheese\ntoilet paper\nbread" });
  for (const g of (await b.get("/api/home")).data.groceries) if (g.name !== "bread") await b.patch(`/api/groceries/${g.id}`, { done: true });
  assert.equal((await b.post("/api/stock/put-away", {})).data.added, 1);
  const home = (await b.get("/api/home")).data;
  assert.ok(home.stock.some((x) => x.name === "cheese"));
  assert.deepEqual(home.groceries.map((g) => [g.name, g.done]), [["bread", false], ["toilet paper", true]]);
});

test("the family's AI gets the fridge and groceries with Tohyee's key, only while it's on, and nothing else", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const tohyee = s.browser();
  const call = (method, body, key, where = "/api/kitchen/v1") => tohyee.call(method, where, body, { authorization: `Bearer ${key}`, origin: undefined });
  assert.equal((await b.post("/api/work-share")).status, 409, "a photos key needs somewhere for photos");
  const { key } = (await b.post("/api/work-share", { kitchen: true })).data;
  await b.post("/api/todos", { kind: "todo", title: "A private thing" });
  await b.post("/api/stock", { items: "milk" });
  const seen = await call("GET", null, key);
  assert.equal(seen.status, 200);
  assert.deepEqual(Object.keys(seen.data).sort(), ["dinners", "groceries", "meals", "photos", "stock", "today"]);
  assert.ok(!JSON.stringify(seen.data).includes("private"));
  assert.deepEqual((await call("GET", null, key, "/api/work/v1/list")).data.items, []);

  const milk = seen.data.stock[0].id;
  const ask = { add: [{ name: "Chicken", amount: "1kg", packDate: addDays(today(), 2) }, { name: "Peas", place: "freezer" }], change: [{ id: milk, opened: true }], groceries: ["eggs"], requestKey: "fridge-photo-1" };
  const done = await call("POST", ask, key);
  assert.equal(done.status, 200);
  assert.equal(done.data.added.length, 2);
  assert.equal(done.data.groceriesAdded, 1);
  assert.equal((await call("POST", ask, key)).data.again, true);
  assert.equal((await b.get("/api/home")).data.stock.length, 3);
  // All or nothing.
  const half = await call("POST", { add: [{ name: "Beans" }], gone: [{ id: 999 }] }, key);
  assert.equal(half.status, 404);
  assert.equal((await b.get("/api/home")).data.stock.length, 3);
  assert.equal((await call("POST", { gone: [{ id: milk, how: "binned" }] }, key)).status, 200);
  assert.equal((await b.get("/api/home")).data.stock.length, 2);
  for (const bad of [{}, { add: "milk" }, { add: Array(101).fill({ name: "x" }) }]) assert.equal((await call("POST", bad, key)).status, 400);

  // Wrong key, no key, the screen's address, a screen or a member turning it on: no.
  assert.equal((await call("GET", null, `booboo_work_${"x".repeat(43)}`)).status, 401);
  assert.equal((await b.get("/api/kitchen/v1")).status, 401);
  assert.notEqual((await s.browser("home").call("GET", "/api/kitchen/v1", null, { authorization: `Bearer ${key}` })).status, 200);
  assert.ok([401, 403].includes((await screen.call("PUT", "/api/work-share", { kitchen: true })).status));
  // The key still opens nothing by POST anywhere else, and other pages still can't send without coming from here.
  assert.equal((await call("POST", { items: "x" }, key, "/api/stock")).status, 403);
  await b.call("PUT", "/api/work-share", { kitchen: false });
  assert.equal((await call("GET", null, key)).status, 403);
  assert.equal((await call("POST", { groceries: ["x"] }, key)).status, 403);
  await b.del("/api/work-share");
  assert.equal((await call("GET", null, key)).status, 401);
});
