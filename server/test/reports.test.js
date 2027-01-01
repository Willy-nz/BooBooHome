"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const { start } = require("./helpers");
const { viewTile, withoutMoney, sayNumber } = require("../src/report-view");

const SITE = "https://books.example.ts.net";
const kpi = (id, title, format, rows, more = {}) => ({ tile: { id, title, visual: "kpi", query: { table: "t" }, ...more }, answer: { columns: [{ key: "m0", label: title, format, role: "measure" }, { key: "m0_pp", label: `${title} previous period`, format, role: "measure" }], rows } });
const DATA = [
  kpi("sales", "Sales", "money", [{ m0: "4321.60", m0_pp: "9876.20" }], { format: { series: [{ number: { style: "currency", decimals: 0 } }], card: { subtitle: "So far" } } }),
  kpi("orders", "Orders", "integer", [{ m0: "24", m0_pp: "58" }]),
  { tile: { id: "best", title: "Best sellers", visual: "bar", query: {} }, answer: { columns: [{ key: "category", label: "product", format: "text", role: "category" }, { key: "m0", label: "Net sales", format: "money", role: "measure" }, { key: "m1", label: "Orders", format: "integer", role: "measure" }], rows: [{ category: "Blue widget", m0: "777.50", m1: "8" }, { category: null, m0: "10", m1: "2" }] } },
  { tile: { id: "pivot", title: "Pivot", visual: "pivot", query: {} }, answer: { columns: [], rows: [], pivot: {} } },
];

/** A Tohyee stand-in for its app sign-in and read-only reports (/api/office). */
function pretendTohyee() {
  const t = { calls: [], down: false, https: true, access: null, refresh: null, n: 0, code: null, sent: [], renewals: 0, shared: true };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const tokens = () => {
    t.n += 1;
    t.access = `access-secret-${t.n}`;
    t.refresh = `refresh-secret-${t.n}`;
    return reply(200, { access_token: t.access, refresh_token: t.refresh, expires_in: 3600, token_type: "Bearer" });
  };
  t.fetch = async (address, options = {}) => {
    const u = new URL(address);
    t.calls.push(`${options.method || "GET"} ${u.origin}${u.pathname}`);
    if (t.down || u.hostname !== "localhost") throw new TypeError("fetch failed");
    if (u.pathname === "/.well-known/oauth-protected-resource/api/office") return t.https ? reply(200, { resource: `${t.site || SITE}/api/office`, authorization_servers: [t.site || SITE] }) : reply(404, {});
    if (u.pathname === "/api/oauth/register") {
      t.registered = JSON.parse(options.body);
      return reply(201, { client_id: "app-1" });
    }
    if (u.pathname === "/api/oauth/revoke") return void (t.revoked = new URLSearchParams(options.body).get("token")) || reply(200, {});
    if (u.pathname === "/api/oauth/token") {
      const f = new URLSearchParams(options.body);
      if (f.get("client_id") !== "app-1" || f.get("resource") !== `${SITE}/api/office`) return reply(400, { error: "invalid_client" });
      if (f.get("grant_type") === "refresh_token") {
        t.renewals += 1;
        return f.get("refresh_token") === t.refresh ? tokens() : reply(400, { error: "invalid_grant" });
      }
      const challenge = crypto.createHash("sha256").update(f.get("code_verifier")).digest("base64url");
      return f.get("code") === "the-code" && challenge === t.challenge ? tokens() : reply(400, { error: "invalid_grant" });
    }
    if (options.headers.authorization !== `Bearer ${t.access}`) return reply(401, {});
    if (u.pathname === "/api/office/me") return reply(200, { organisations: [{ id: "shop", displayName: "Test Shop", role: "owner" }] });
    if (u.pathname === "/api/office/reports") return reply(200, { reports: [{ id: "11", name: "At a glance", pages: [{ id: "p1", name: "Page 1" }], tiles: [] }] });
    if (u.pathname === "/api/office/reports/11") return t.shared ? reply(200, { dashboard: { id: "11", name: "At a glance", settings: { preset: "this_month", from: "2026-12-01", to: "2026-12-31" }, tiles: DATA.map((x) => x.tile) } }) : reply(404, {});
    if (u.pathname === "/api/office/query") {
      const body = JSON.parse(options.body);
      t.sent.push(body);
      const found = DATA.find((x) => x.tile.id === body.tileId);
      if (t.broken === body.tileId) return reply(400, { error: "no" });
      return reply(200, found.answer);
    }
    return reply(404, {});
  };
  return t;
}
async function parent(s) {
  return (await s.parent()).b;
}
async function link(t, b) {
  const { data } = await b.post("/api/reports/start", {});
  const go = new URL(data.go);
  t.challenge = go.searchParams.get("code_challenge");
  return { go, back: `/api/reports/signed-in?code=the-code&state=${go.searchParams.get("state")}&iss=${encodeURIComponent(SITE)}` };
}
const PICK = { picks: ["shop/11/p1"], money: false };

test("a parent signs in to Tohyee once, picks a report, and it shows; its keys stay on the server", async (t) => {
  const tohyee = pretendTohyee();
  const s = await start(t, { fetch: tohyee.fetch });
  const b = await parent(s);
  assert.equal((await b.get("/api/state")).data.reports.linked, false);
  const { go, back } = await link(tohyee, b);
  assert.equal(go.origin + go.pathname, `${SITE}/oauth/authorize`);
  assert.equal(go.searchParams.get("resource"), `${SITE}/api/office`);
  assert.deepEqual(tohyee.registered.redirect_uris, [go.searchParams.get("redirect_uri")]);
  const home = await b.get(back);
  assert.deepEqual([home.status, home.headers.location], [303, "/#reports"]);
  assert.equal((await b.get(back)).status, 400, "the same way back only works once");
  const choices = await b.get("/api/reports/choices");
  assert.deepEqual(choices.data.organisations, [{ name: "Test Shop", reports: [{ name: "At a glance", pages: [{ key: "shop/11/p1", name: "Page 1" }] }] }]);
  assert.equal((await b.call("PUT", "/api/reports", { picks: ["shop/99/p1"], money: false })).status, 404);
  assert.equal((await b.call("PUT", "/api/reports", PICK)).status, 200);
  const { data } = await b.get("/api/reports");
  const [r] = data.reports;
  assert.equal(r.name, "At a glance");
  assert.deepEqual(r.tiles.map((x) => x.id), ["sales", "orders", "best"]);
  assert.equal(r.elsewhere, 1);
  assert.deepEqual(r.tiles[0].items, [{ label: "Sales", value: "$4,322", before: "$9,876 the month before", money: true }]);
  assert.deepEqual(tohyee.sent[0].filters, { from: "2026-12-01", to: "2026-12-31", values: {} });
  for (const x of [choices, await b.get("/api/state"), await b.get("/api/reports")]) assert.ok(!/secret/.test(x.buffer.toString()));
  assert.ok(!/(access|refresh)-secret/.test(JSON.stringify(s.store.all("select value from settings"))), "stored encrypted");
});

test("the kitchen screen and logins that aren't admins get no money until an admin turns it on", async (t) => {
  const tohyee = pretendTohyee();
  const s = await start(t, { fetch: tohyee.fetch });
  const b = await parent(s);
  await b.get((await link(tohyee, b)).back);
  await b.call("PUT", "/api/reports", PICK);
  const screen = s.browser("home");
  const { code, secret } = (await screen.post("/api/pair/start", {})).data;
  await b.post("/api/screens", { code, name: "Kitchen" });
  await screen.post("/api/pair/check", { secret });
  const seen = await screen.get("/api/reports");
  assert.deepEqual(seen.data.reports[0].tiles.map((x) => x.id), ["orders", "best"]);
  assert.deepEqual(seen.data.reports[0].tiles[1].series.map((x) => x.label), ["Orders"]);
  assert.equal(seen.data.hidden, true);
  assert.ok(!/4,?32[12]|9,?876|777|\$/.test(seen.buffer.toString().replace(/"at":\d+/g, "")), "nothing money anywhere in the answer");
  await b.call("PUT", "/api/reports", { ...PICK, money: true });
  assert.equal((await screen.get("/api/reports")).data.reports[0].tiles[0].items[0].value, "$4,322");
  for (const [m, w] of [["GET", "/api/reports/choices"], ["POST", "/api/reports/start"], ["PUT", "/api/reports"], ["DELETE", "/api/reports"]]) assert.ok([401, 403].includes((await screen.call(m, w, m === "GET" ? undefined : {})).status), `${m} ${w}`);
  assert.equal((await s.browser().get("/api/reports")).status, 401);
});

test("it renews its key by itself, one at a time, and says so when Tohyee signs it out", async (t) => {
  const tohyee = pretendTohyee();
  const s = await start(t, { fetch: tohyee.fetch });
  const b = await parent(s);
  await b.get((await link(tohyee, b)).back);
  await b.call("PUT", "/api/reports", PICK);
  tohyee.access = "ended early";
  const both = await Promise.all([b.get("/api/reports/choices"), b.get("/api/reports/choices")]);
  assert.deepEqual(both.map((x) => x.data.organisations.length), [1, 1]);
  assert.equal(tohyee.renewals, 1);
  tohyee.access = tohyee.refresh = "gone";
  assert.equal((await b.get("/api/reports/choices")).status, 502);
  assert.equal((await b.get("/api/reports/choices")).data.signedOut, true);
  // Signing in again brings the picks back.
  await b.get((await link(tohyee, b)).back);
  assert.deepEqual((await b.get("/api/reports/choices")).data.picks, PICK.picks);
  const last = tohyee.refresh;
  await b.call("DELETE", "/api/reports");
  assert.equal(tohyee.revoked, last, "Tohyee is told to end it too");
  assert.deepEqual((await b.get("/api/reports")).data.reports, []);
  assert.ok(!s.store.setting("reports") && !s.store.setting("reports_cache"));
});

test("when Tohyee's away the last figures stay, and one part that fails doesn't take the rest", async (t) => {
  const tohyee = pretendTohyee();
  const s = await start(t, { fetch: tohyee.fetch });
  const b = await parent(s);
  await b.get((await link(tohyee, b)).back);
  tohyee.broken = "orders";
  await b.call("PUT", "/api/reports", PICK);
  assert.deepEqual((await b.get("/api/reports")).data.reports[0].tiles.map((x) => x.kind), ["numbers", "trouble", "bars"]);
  tohyee.broken = null;
  tohyee.down = true;
  const later = Date.now() + 120000;
  t.mock.method(Date, "now", () => later);
  await b.get("/api/reports");
  await new Promise((r) => setTimeout(r, 50));
  const away = (await b.get("/api/reports")).data;
  assert.match(away.problem, /Can't reach Tohyee/);
  assert.equal(away.reports[0].tiles.length, 3);
});

test("a report that's no longer shared stops showing its figures", async (t) => {
  const tohyee = pretendTohyee();
  const s = await start(t, { fetch: tohyee.fetch });
  const b = await parent(s);
  await b.get((await link(tohyee, b)).back);
  await b.call("PUT", "/api/reports", PICK);
  tohyee.shared = false;
  const later = Date.now() + 120000;
  t.mock.method(Date, "now", () => later);
  await b.get("/api/reports");
  await new Promise((r) => setTimeout(r, 50));
  const r = (await b.get("/api/reports")).data.reports[0];
  assert.deepEqual([r.gone, r.tiles], [true, []]);
});

test("it only signs in at a real https Tohyee, and only for whoever started it", async (t) => {
  const tohyee = pretendTohyee();
  const s = await start(t, { fetch: tohyee.fetch });
  const b = await parent(s);
  assert.equal((await b.get("/api/reports/signed-in?code=the-code&state=made-up")).status, 400);
  const no = await link(tohyee, b);
  assert.equal((await b.get(no.back.replace("code=the-code", "error=access_denied"))).status, 400);
  const other = await link(tohyee, b);
  assert.equal((await b.get(other.back.replace(encodeURIComponent(SITE), "https%3A%2F%2Felsewhere.example"))).status, 400);
  // Tohyee may open in a window that isn't signed in to BooBooHome: it's told to go back, and the link is made.
  const away = await s.browser().get((await link(tohyee, b)).back);
  assert.equal(away.status, 200);
  assert.match(away.buffer.toString(), /Go back to BooBooHome/);
  assert.equal((await b.get("/api/state")).data.reports.linked, true);
  for (const site of ["http://books.example.ts.net", "https://books.example.ts.net/x", "javascript:alert(1)"]) {
    tohyee.site = site;
    assert.equal((await b.post("/api/reports/start", {})).status, 502, site);
  }
  tohyee.https = false;
  assert.match((await b.post("/api/reports/start", {})).data.error, /https/);
  assert.equal((await b.post("/api/reports/start", { address: "http://example.com" })).status, 400);
});

test("figures read the way people say them, and money is spotted however it's shown", () => {
  const say = (raw, format, number) => sayNumber(raw, { format }, number);
  assert.equal(say("1234.5", "money"), "$1,234.50");
  assert.equal(say("-0.4", "money", { decimals: 0 }), "$0");
  assert.equal(say("-1234.5", "money", { decimals: 0 }), "-$1,235");
  assert.equal(say("0.019857", "percent"), "2%");
  assert.equal(say("0.3512", "number", { style: "percent", decimals: 1 }), "35.1%");
  assert.equal(say("12345", "integer", { compact: true }), "12.3K");
  assert.equal(say(null, "integer"), "–");
  const months = viewTile({ id: "m", title: "By month", visual: "column" }, { columns: [{ key: "category", format: "date", grain: "month", role: "category", label: "d" }, { key: "m0", format: "integer", role: "measure", label: "Orders" }], rows: Array.from({ length: 20 }, (_, i) => ({ category: `2026-${String((i % 12) + 1).padStart(2, "0")}-01`, m0: String(i) })) });
  assert.equal(months.kind, "columns");
  assert.deepEqual([months.series[0].points.length, months.series[0].points.at(-1)], [14, { name: "Aug", value: "19", share: 1 }]);
  const styled = viewTile({ id: "a", title: "A", visual: "kpi", format: { series: [{ number: { prefix: "NZD " } }] } }, { columns: [{ key: "m0", format: "number", role: "measure", label: "A" }], rows: [{ m0: "5" }] });
  assert.equal(withoutMoney(styled), null);
  const table = viewTile({ id: "t", title: "T", visual: "table" }, { columns: [{ key: "category", format: "text", role: "category", label: "channel_name" }, { key: "m0", format: "integer", role: "measure", label: "Visits" }, { key: "m1", format: "money", role: "measure", label: "Revenue" }], rows: [{ category: "Search", m0: "9", m1: "5" }] });
  assert.deepEqual(withoutMoney(table).rows, [["Search", "9"]]);
  assert.deepEqual(table.heads.map((x) => x.words), ["channel name", "Visits", "Revenue"]);
});
