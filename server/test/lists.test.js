"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { start } = require("./helpers");
const { addDays, today } = require("../src/util");
const { readItem, nextDue, aisleOf } = require("../src/lists");
const { readRecipe, isPrivate } = require("../src/meals");
const { addServerOnce, FRAME_LAYOUT, PHONE_LAYOUT } = require("../src/layout");

const beach = fs.readFileSync(path.join(__dirname, "pictures", "beach.jpg"));
const PAGE = `<html><head><meta property="og:title" content="Not this one"><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":["Recipe"],"name":"Mum&#39;s mince &amp; cheese pie","image":[{"url":"/pie.jpg"}],"totalTime":"PT1H15M","recipeIngredient":["500g mince","1 onion, chopped"],"recipeInstructions":[{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Brown the <b>mince</b>."},{"@type":"HowToStep","text":"Bake."}]}]}]}</script></head></html>`;
const home = async (b) => (await b.get("/api/home")).data;

test("groceries are read, sorted by aisle and never doubled up", async (t) => {
  assert.deepEqual(readItem("- 500g beef mince"), { name: "beef mince", amount: "500g" });
  assert.deepEqual(readItem("2 x milk"), { name: "milk", amount: "2" });
  assert.deepEqual(readItem("bananas"), { name: "bananas", amount: null });
  assert.equal(readItem("  - "), null);
  assert.equal(aisleOf("frozen peas"), "Frozen");
  assert.equal(aisleOf("nappies"), "Baby");
  assert.equal(aisleOf("mystery"), "Other");
  const s = await start(t);
  const { b } = await s.parent();
  assert.deepEqual((await b.post("/api/groceries", { items: "milk, bananas\n500g mince" })).data, { added: 3 });
  assert.deepEqual((await b.post("/api/groceries", { items: ["Milk", "bread"] })).data, { added: 1 });
  let g = (await home(b)).groceries;
  assert.deepEqual(g.map((x) => x.name), ["bananas", "bread", "mince", "milk"]);
  await b.patch(`/api/groceries/${g[0].id}`, { done: true });
  g = (await home(b)).groceries;
  assert.equal(g[3].name, "bananas");
  assert.equal(g[3].done, true);
  await b.post("/api/groceries/clear");
  assert.equal((await home(b)).groceries.length, 3);
  assert.equal((await b.post("/api/groceries", { items: " , " })).status, 400);
});

test("a thing that repeats moves on when it's ticked, and can be undone", async (t) => {
  assert.equal(nextDue("2026-01-31", "monthly", "2026-02-01"), "2026-02-28");
  assert.equal(nextDue("2026-01-31", "monthly", "2026-02-28"), "2026-03-31");
  assert.equal(nextDue("2024-02-29", "yearly", "2026-01-01"), "2026-02-28");
  assert.equal(nextDue("2026-01-01", "fortnightly", "2026-01-20"), "2026-01-29");
  const s = await start(t);
  const { b } = await s.parent();
  const due = today();
  const bin = (await b.post("/api/todos", { kind: "house", title: "Recycling bin", due, repeat: "fortnightly" })).data;
  const id = (await home(b)).todos[0].id;
  assert.ok(bin);
  const r = (await b.post(`/api/todos/${id}/tick`, { done: true })).data;
  assert.equal(r.todo.due, addDays(due, 14));
  assert.equal(r.todo.done, false);
  await b.patch(`/api/todos/${id}`, r.undo);
  assert.equal((await home(b)).todos[0].due, due);
  assert.equal((await b.post("/api/todos", { kind: "house", title: "No day" })).status, 400);
  assert.equal((await b.post("/api/todos", { kind: "todo", title: "Who", person: 999 })).status, 400);
  await b.post("/api/todos", { kind: "todo", title: "Ring Nana" });
  const once = (await home(b)).todos.find((x) => x.title === "Ring Nana");
  await b.post(`/api/todos/${once.id}/tick`, { done: true });
  assert.equal((await home(b)).todos.find((x) => x.id === once.id).done, true);
  assert.equal((await b.del(`/api/todos/${once.id}`)).status, 200);
  assert.equal((await b.del(`/api/todos/${once.id}`)).status, 404);
});

test("habits keep the past week and nothing else is asked of them", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  await b.post("/api/habits", { name: "10 minutes outside" });
  const { id } = (await home(b)).habits[0];
  await b.post(`/api/habits/${id}/tick`, { date: today(), done: true });
  await b.post(`/api/habits/${id}/tick`, { date: today(), done: true });
  assert.deepEqual((await home(b)).habits[0].days, [today()]);
  assert.equal((await b.post(`/api/habits/${id}/tick`, { date: addDays(today(), 1), done: true })).status, 400);
  await b.post(`/api/habits/${id}/tick`, { date: today(), done: false });
  assert.deepEqual((await home(b)).habits[0].days, []);
  await b.del(`/api/habits/${id}`);
  assert.equal((await home(b)).habits.length, 0);
});

test("meals go on days, swap, and fill the groceries once", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const pie = (await b.post("/api/meals", { name: "Pie", ingredients: "500g mince\npastry", ahead: "Make the filling" })).data.id;
  const soup = (await b.post("/api/meals", { name: "Soup", loved: true })).data.id;
  const [d1, d2] = [today(), addDays(today(), 1)];
  await b.post("/api/plan", { date: d1, slot: "dinner", meal: pie });
  await b.post("/api/plan", { date: d2, slot: "dinner", words: "Leftovers" });
  await b.post("/api/plan/move", { from: d1, fromSlot: "dinner", to: d2 });
  let h = await home(b);
  assert.deepEqual(h.plan.map((p) => [p.date, p.meal, p.words]), [[d1, null, "Leftovers"], [d2, pie, null]]);
  assert.deepEqual(h.meals.map((m) => m.name), ["Soup", "Pie"]);
  assert.deepEqual((await b.post("/api/plan/shop", { from: d1, to: d2 })).data, { added: 2, meals: 1 });
  assert.deepEqual((await b.post("/api/plan/shop", { from: d1, to: d2 })).data, { added: 0, meals: 0 });
  assert.equal((await home(b)).groceries[0].forMeal, "Pie");
  assert.equal((await b.call("POST", `/api/meals/${soup}/picture`, beach)).status, 200);
  assert.equal((await b.call("POST", `/api/meals/${soup}/picture`, Buffer.from("not a photo"))).status, 415);
  assert.equal((await b.get(`/api/meals/${soup}/picture`)).status, 200);
  await b.del(`/api/meals/${pie}`);
  h = await home(b);
  assert.equal(h.plan.some((p) => p.meal === pie), false);
  await b.post("/api/plan", { date: d1, slot: "dinner" });
  assert.equal((await home(b)).plan.some((p) => p.date === d1), false);
});

test("a recipe is read from its page, and only from the public internet", async (t) => {
  const r = readRecipe(PAGE);
  assert.equal(r.name, "Mum's mince & cheese pie");
  assert.deepEqual(r.steps, ["Brown the mince.", "Bake."]);
  assert.equal(r.minutes, 75);
  assert.equal(readRecipe('<meta content="A post" property="og:title">').name, "A post");
  for (const a of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.20.0.1", "169.254.169.254", "100.100.1.1", "0.0.0.0", "::1", "::ffff:192.168.1.1", "fe80::1", "fd00::1"]) assert.equal(isPrivate(a), true, a);
  for (const a of ["1.1.1.1", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPrivate(a), false, a);
  const asked = [];
  const s = await start(t, { fetchPage: async (url, want) => { asked.push([url, want]); return { url, body: want === "picture" ? beach : Buffer.from(PAGE) }; } });
  const { b } = await s.parent();
  const got = (await b.post("/api/meals/link", { link: "https://example.com/pie" })).data;
  assert.equal(got.full, true);
  assert.deepEqual(asked, [["https://example.com/pie", "page"], ["https://example.com/pie.jpg", "picture"]]);
  const m = (await home(b)).meals[0];
  assert.deepEqual(m.ingredients, ["500g mince", "1 onion, chopped"]);
  assert.equal(m.picture, 1);
  // With the real reader, an address inside the house is turned away.
  const real = await start(t);
  const { b: c } = await real.parent();
  for (const link of ["https://localhost/x", "https://192.168.1.1/", "https://[::1]/", "file:///etc/passwd", "https://example.com:8099/"]) assert.ok((await c.post("/api/meals/link", { link })).status >= 400, link);
  assert.equal((await home(c)).meals.length, 0);
});

test("a kitchen screen that was already arranged gets the server line once", () => {
  const all = { home_layout_screen_1: [{ w: "week", size: 6 }], home_layout_user_1: [{ w: "todo", size: 6 }] };
  const store = { all: () => [{ key: "home_layout_screen_1" }], setting: (k) => all[k] || null, setSetting: (k, v) => (all[k] = v) };
  addServerOnce(store);
  assert.deepEqual(all.home_layout_screen_1.map((x) => x.w), ["week", "server"]);
  all.home_layout_screen_1 = [{ w: "week", size: 6 }];
  addServerOnce(store);
  assert.equal(all.home_layout_screen_1.length, 1, "taken off, it stays off");
});

test("Home's arrangement is kept, checked, and the kitchen screen can use it all", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  assert.deepEqual((await home(b)).layout, PHONE_LAYOUT);
  const mine = [{ w: "todo", size: 6 }, { w: "photo", size: 3 }];
  assert.equal((await b.call("PUT", "/api/home/layout", { layout: mine })).status, 200);
  for (const bad of [[{ w: "nope", size: 3 }], [{ w: "todo", size: 4 }], [mine[0], mine[0]], "x"]) assert.equal((await b.call("PUT", "/api/home/layout", { layout: bad })).status, 400);
  const { b: screen } = await s.linkScreen(b);
  // The kitchen screen and each phone keep their own.
  assert.deepEqual((await home(screen)).layout, FRAME_LAYOUT);
  await screen.call("PUT", "/api/home/layout", { layout: [{ w: "week", size: 6 }, { w: "server", size: 2 }] });
  assert.deepEqual((await home(b)).layout, mine);
  assert.deepEqual((await home(screen)).layout, [{ w: "week", size: 6 }, { w: "server", size: 2 }]);
  assert.equal((await screen.post("/api/groceries", { items: "eggs" })).status, 200);
  assert.equal((await screen.call("PUT", "/api/home/rest", { rest: "photos" })).status, 200);
  assert.equal((await home(b)).rest, "photos");
  const stranger = s.browser();
  for (const [how, where] of [["GET", "/api/home"], ["POST", "/api/todos"], ["POST", "/api/groceries"], ["POST", "/api/plan"], ["POST", "/api/meals/link"], ["PUT", "/api/home/layout"], ["GET", "/api/meals/1/picture"]]) assert.ok([401, 403].includes((await stranger.call(how, where, how === "GET" ? undefined : {})).status), where);
});

test("what's just for me stays on my phone", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const will = s.browser();
  await s.join(will, (await b.post("/api/logins/invite", { name: "Sam", role: "admin" })).data.link.split("#join=")[1], "sam");
  await b.post("/api/todos", { kind: "todo", title: "Mine", mine: true });
  await b.post("/api/todos", { kind: "todo", title: "Everyone's" });
  await b.post("/api/habits", { name: "My habit", mine: true });
  const h = await home(b);
  assert.deepEqual(h.todos.map((x) => [x.title, x.mine]), [["Mine", true], ["Everyone's", false]]);
  for (const other of [screen, will]) {
    const o = await home(other);
    assert.deepEqual(o.todos.map((x) => x.title), ["Everyone's"]);
    assert.deepEqual(o.habits, []);
    assert.equal((await other.post(`/api/todos/${h.todos[0].id}/tick`, { done: true })).status, 404);
    assert.equal((await other.patch(`/api/todos/${h.todos[0].id}`, { title: "x" })).status, 404);
    assert.equal((await other.del(`/api/todos/${h.todos[0].id}`)).status, 404);
    assert.equal((await other.patch(`/api/habits/${h.habits[0].id}`, { name: "x" })).status, 404);
    assert.equal((await other.del(`/api/habits/${h.habits[0].id}`)).status, 404);
  }
  assert.equal((await screen.post("/api/todos", { kind: "todo", title: "x", mine: true })).status, 400);
  await b.patch(`/api/todos/${h.todos[0].id}`, { mine: false });
  assert.equal((await home(screen)).todos.length, 2);
});
