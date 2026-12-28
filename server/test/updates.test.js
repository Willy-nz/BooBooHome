"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { makeUpdates, newer } = require("../src/updates");
const { start } = require("./helpers");

test("newer versions are told from older ones by number, not by letter", () => {
  assert.ok(newer("0.10.0", "0.9.9") && newer("1.0.0", "0.99.0") && newer("0.3.1", "0.3.0"));
  assert.ok(!newer("0.3.0", "0.3.0") && !newer("0.2.9", "0.3.0"));
});

test("the button only leaves a note for the updater, and only when there is something newer", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booboo-update-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let location = "https://github.com/Willy-nz/BooBooHome/releases/tag/v0.3.0";
  const updates = makeUpdates({ version: "0.3.0", requestDir: dir, statusDir: dir, onChange() {}, fetch: async () => new Response(null, { status: 302, headers: { location } }) });
  assert.equal((await updates.view()).ready, false);
  await assert.rejects(updates.start(), /already have the newest/);
  location = "https://evil.example/?v9.9.9";
  const other = makeUpdates({ version: "0.3.0", requestDir: dir, statusDir: dir, onChange() {}, fetch: async () => new Response(null, { status: 302, headers: { location } }) });
  assert.match((await other.view()).trouble, /Couldn't reach GitHub/);
  location = "https://github.com/Willy-nz/BooBooHome/releases/tag/v0.4.0";
  const next = makeUpdates({ version: "0.3.0", requestDir: dir, statusDir: dir, onChange() {}, fetch: async () => new Response(null, { status: 302, headers: { location } }) });
  await next.start();
  const note = path.join(dir, "request.txt");
  // The updater can't touch the note; the server takes it away once the updater has started.
  fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: "working", message: "Looking", at: new Date(Date.now() + 2000).toISOString() }));
  assert.equal((await next.view()).progress.state, "working");
  assert.ok(!fs.existsSync(note));
  fs.rmSync(path.join(dir, "status.json"));
  await next.start();
  assert.equal(fs.readFileSync(note, "utf8"), "update please\n");
  assert.equal((await next.view()).progress.state, "waiting");
  fs.utimesSync(note, new Date(Date.now() - 600000), new Date(Date.now() - 600000));
  assert.equal((await next.view()).progress.state, "failed");
  fs.rmSync(note);
  const status = (s, age) => fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: s, message: "m", at: new Date(Date.now() - age).toISOString() }));
  status("working", 1000);
  assert.equal((await next.view()).progress.state, "working");
  status("working", 3600000);
  assert.equal((await next.view()).progress.state, "failed");
});

test("admins and the linked kitchen screen can update, never a member or an unlinked screen", async (t) => {
  const s = await start(t);
  const { b } = await s.parent();
  const { b: screen } = await s.linkScreen(b);
  const member = s.browser();
  await s.join(member, (await b.post("/api/logins/invite", { name: "Sam", role: "member" })).data.link.split("#join=")[1], "sam");
  assert.equal((await b.get("/api/update")).status, 200);
  assert.equal((await screen.get("/api/update")).status, 200);
  assert.equal((await screen.get("/api/state")).data.updateReady, false);
  assert.equal((await screen.post("/api/update")).status, 400); // allowed to ask; this one isn't an installed server
  assert.equal((await screen.get("/api/server")).status, 401);
  for (const who of [member, s.browser(), s.browser("home")]) for (const m of ["GET", "POST"]) assert.ok([401, 403].includes((await who.call(m, "/api/update", m === "POST" ? {} : null)).status));
});

test("the server's own window needs no sign-in, but nothing from outside can use it", async (t) => {
  const s = await start(t);
  const mine = { "x-booboohome-window": "1" };
  const b = s.browser();
  const seen = await b.call("GET", "/api/window", null, mine);
  assert.equal(seen.data.setupNeeded, true);
  assert.equal(seen.data.publicAddress, null);
  fs.writeFileSync(path.join(s.dir, "public-url.txt"), "https://pc.tail1.ts.net:8443\r\n");
  const rows = (await b.call("GET", "/api/window", null, mine)).data.qr;
  assert.ok(rows.length >= 21 && rows.every((r) => r.length === rows.length && /^[01]+$/.test(r)));
  assert.equal((await b.call("POST", "/api/window/backup", {}, mine)).status, 200);
  const outside = [
    [b, {}], [b, { ...mine, "x-forwarded-for": "203.0.113.5" }], [b, { ...mine, "tailscale-funnel-request": "?1" }],
    [s.browser("main", "pc.tail1.ts.net:8443"), mine], [s.browser("home"), mine],
  ];
  for (const [who, headers] of outside) for (const [m, w] of [["GET", "/api/window"], ["POST", "/api/window/update"], ["POST", "/api/window/backup"]]) assert.equal((await who.call(m, w, m === "POST" ? {} : null, headers)).status, 404);
  assert.equal((await b.call("POST", "/api/window/update", {}, { ...mine, origin: "https://evil.example" })).status, 403);
});
