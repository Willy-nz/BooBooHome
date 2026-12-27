"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { start, totpCode, nowStep } = require("./helpers");

test("authenticator codes match the RFC 6238 examples", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890"
  assert.equal(totpCode(secret, Math.floor(59 / 30)), "287082");
  assert.equal(totpCode(secret, Math.floor(1111111109 / 30)), "081804");
  assert.equal(totpCode(secret, Math.floor(20000000000 / 30)), "353130");
});

test("the first login needs the setup link, works once, and gives ten backup codes", async (t) => {
  const s = await start(t);
  const b = s.browser();
  assert.equal((await b.get("/api/state")).data.setupNeeded, true);
  assert.equal((await b.post("/api/join/look", { token: "x".repeat(43) })).status, 404);
  const token = s.app.auth.makeInvite({ kind: "setup", role: "admin", name: "", hours: 1 });
  const look = await b.post("/api/join/look", { token });
  const base = { token, name: "Jess", username: "jess" };
  assert.equal((await b.post("/api/join", { ...base, password: "a long enough password", code: "000000" })).data.code, "wrong_code");
  assert.equal((await b.post("/api/join", { ...base, password: "short", code: totpCode(look.data.secret, nowStep()) })).status, 400);
  const made = await b.post("/api/join", { ...base, password: "a long enough password", code: totpCode(look.data.secret, nowStep()) });
  assert.equal(made.data.backupCodes.length, 10);
  assert.equal((await b.get("/api/state")).data.me.role, "admin");
  assert.equal((await s.browser().post("/api/join/look", { token })).status, 404);
});

test("signing in needs the password and a code that hasn't been used; a backup code works once", async (t) => {
  const s = await start(t);
  const { secret, made, password } = await s.parent();
  const b = s.browser();
  const used = totpCode(secret, nowStep());
  assert.equal((await b.post("/api/sign-in", { username: "jess", password, code: used })).status, 401, "the code used to join can't be used again");
  assert.equal((await b.post("/api/sign-in", { username: "jess", password: "wrong password!", code: totpCode(secret, nowStep() + 1) })).status, 401);
  assert.equal((await b.post("/api/sign-in", { username: "nobody", password, code: "123456" })).status, 401);
  assert.equal((await b.post("/api/sign-in", { username: "JESS", password, code: totpCode(secret, nowStep() + 1) })).status, 200);
  assert.ok((await b.get("/api/state")).data.me);
  const c = s.browser();
  const backup = made.data.backupCodes[0].toUpperCase();
  assert.equal((await c.post("/api/sign-in", { username: "jess", password, code: backup })).status, 200);
  assert.equal((await s.browser().post("/api/sign-in", { username: "jess", password, code: backup })).status, 401);
});

test("tries are limited by address", async (t) => {
  const s = await start(t);
  const b = s.browser();
  let last;
  for (let i = 0; i < 21; i += 1) last = await b.post("/api/join/look", { token: "nope" });
  assert.equal(last.status, 429);
});

test("nobody can sign in, join or use a person's session through the home network door", async (t) => {
  const s = await start(t);
  const { b: parent, secret, password } = await s.parent();
  const home = s.browser("home");
  assert.equal((await home.post("/api/sign-in", { username: "jess", password, code: totpCode(secret, nowStep() + 1) })).status, 403);
  assert.equal((await home.post("/api/join/look", { token: "x" })).status, 403);
  home.jar["booboo-screen"] = parent.jar.booboo;
  home.jar.booboo = parent.jar.booboo;
  const state = (await home.get("/api/state")).data;
  assert.equal(state.me, undefined);
  assert.equal(state.screen, undefined);
  assert.equal(state.people, undefined);
});

test("over the internet the cookie is secure, and other sites' names and requests are refused", async (t) => {
  const s = await start(t);
  const b = s.browser("main", "home-pc.tail1234.ts.net:8443");
  const token = s.app.auth.makeInvite({ kind: "setup", role: "admin", name: "", hours: 1 });
  const { made } = await s.join(b, token, "jess");
  assert.match(made.headers["set-cookie"][0], /^__Host-booboo=.*HttpOnly; SameSite=Lax;.*Secure$/);
  assert.equal((await b.call("POST", "/api/me", { theme: "sage" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await b.call("POST", "/api/me", { theme: "sage" }, { origin: undefined })).status, 403);
  assert.equal((await b.call("GET", "/api/state", null, { host: "evil.example" })).status, 421);
  assert.equal((await s.browser("home").call("GET", "/api/state", null, { host: "evil.example" })).status, 421);
  assert.match(made.headers["content-security-policy"], /default-src 'none'/);
});

test("signed-out browsers get nothing about the family", async (t) => {
  const s = await start(t);
  await s.parent();
  const b = s.browser();
  for (const w of ["/api/events?from=2027-01-01&to=2027-01-07", "/api/photos", "/api/weather", "/api/logins", "/api/screens", "/api/server", "/api/live"]) assert.equal((await b.get(w)).status, 401, w);
  assert.deepEqual(Object.keys((await b.get("/api/state")).data).sort(), ["clock", "door", "setupNeeded", "version"]);
});

test("a member can use the calendar but not the settings; removing a login ends it", async (t) => {
  const s = await start(t);
  const { b: admin } = await s.parent();
  const link = (await admin.post("/api/logins/invite", { name: "Will", role: "member" })).data.link;
  const b = s.browser();
  await s.join(b, link.split("#join=")[1], "will");
  assert.equal((await b.get("/api/events?from=2027-01-01&to=2027-01-07")).status, 200);
  for (const [m, w, body] of [["GET", "/api/logins"], ["POST", "/api/people", { name: "x", kind: "pet", colour: 1 }], ["POST", "/api/tohyee", {}], ["POST", "/api/screens", {}], ["POST", "/api/place", {}]]) assert.equal((await b.call(m, w, body)).status, 403, w);
  const id = (await admin.get("/api/logins")).data.users.find((u) => u.username === "will").id;
  assert.equal((await admin.del("/api/logins/1")).status, 400);
  assert.equal((await admin.del(`/api/logins/${id}`)).status, 200);
  assert.equal((await b.get("/api/photos")).status, 401);
});

test("a reset link signs the person's other devices out and replaces their codes", async (t) => {
  const s = await start(t);
  const { b: admin, made } = await s.parent();
  const token = (await admin.post("/api/logins/1/reset")).data.link.split("#join=")[1];
  const b = s.browser();
  const look = await b.post("/api/join/look", { token });
  assert.equal(look.data.username, "jess");
  assert.equal((await b.post("/api/join", { token, password: "another long password", code: totpCode(look.data.secret, nowStep()) })).status, 200);
  assert.equal((await admin.get("/api/photos")).status, 401);
  assert.equal((await s.browser().post("/api/sign-in", { username: "jess", password: "another long password", code: made.data.backupCodes[1] })).status, 401);
});

test("changing a password signs other devices out but not this one", async (t) => {
  const s = await start(t);
  const { b, secret, password } = await s.parent();
  const other = s.browser();
  await other.post("/api/sign-in", { username: "jess", password, code: totpCode(secret, nowStep() + 1) });
  assert.equal((await b.post("/api/me/password", { password: "nope nope nope", newPassword: "a brand new password" })).status, 400);
  assert.equal((await b.post("/api/me/password", { password, newPassword: "a brand new password" })).status, 200);
  assert.equal((await b.get("/api/photos")).status, 200);
  assert.equal((await other.get("/api/photos")).status, 401);
});

test("a screen is linked by a parent typing its code, can use the calendar only, and can be unlinked", async (t) => {
  const s = await start(t);
  const { b: admin } = await s.parent();
  const screen = s.browser("home");
  const p = (await screen.post("/api/pair/start")).data;
  assert.deepEqual((await screen.post("/api/pair/check", { secret: p.secret })).data, { waiting: true });
  assert.equal((await admin.post("/api/screens", { code: "WRONG1", name: "Kitchen" })).status, 400);
  assert.equal((await s.browser().post("/api/screens", { code: p.code, name: "Kitchen" })).status, 401);
  assert.equal((await admin.post("/api/screens", { code: p.code.toLowerCase(), name: "Kitchen" })).status, 200);
  assert.equal((await screen.post("/api/pair/check", { secret: p.secret })).data.linked, true);
  assert.equal((await screen.get("/api/state")).data.screen.name, "Kitchen");
  assert.equal((await screen.post("/api/events", { title: "Swimming", date: "2027-02-10", requestKey: "k".repeat(20) })).status, 200);
  assert.equal((await screen.post("/api/screen/theme", { theme: "night" })).status, 200);
  for (const [m, w, body] of [["GET", "/api/logins"], ["GET", "/api/screens"], ["POST", "/api/me", { theme: "sage" }], ["POST", "/api/people", {}], ["DELETE", "/api/photos/x"]]) assert.ok([401, 403].includes((await screen.call(m, w, body)).status), w);
  const id = (await admin.get("/api/screens")).data.screens[0].id;
  await admin.del(`/api/screens/${id}`);
  assert.equal((await screen.get("/api/weather")).status, 401);
});
