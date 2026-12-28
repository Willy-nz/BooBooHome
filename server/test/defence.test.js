"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { start, totpCode, nowStep } = require("./helpers");
const { addressKey } = require("../src/util");

const from = (s, ip) => {
  const b = s.browser("main", "pc.tail1.ts.net:8443");
  return { ...b, post: (w, body = {}) => b.call("POST", w, body, { "x-forwarded-for": ip }), get: (w) => b.call("GET", w, null, { "x-forwarded-for": ip }) };
};

test("one home counts as one address", () => {
  assert.equal(addressKey("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(addressKey("2001:db8:1:2:aaaa::1"), addressKey("2001:0db8:0001:0002:bbbb:cccc:dddd:eeee"));
  assert.notEqual(addressKey("2001:db8:1:2::1"), addressKey("2001:db8:1:3::1"));
  assert.equal(addressKey("::1"), "0:0:0:0::/64");
});

test("a flood of strangers can't keep a phone that has signed in before, or the server itself, out", async (t) => {
  const s = await start(t);
  const { b: admin, secret, password } = await s.parent();
  const phone = from(s, "203.0.113.9");
  assert.equal((await phone.post("/api/sign-in", { username: "alex", password, code: totpCode(secret, nowStep() + 1) })).status, 200);
  await phone.post("/api/sign-out");
  assert.ok(phone.jar["__Host-booboo-known"]);
  assert.equal((await phone.get("/api/photos")).status, 401, "being known gives no access by itself");
  const flood = Array.from({ length: 60 }, (_, i) => from(s, `198.51.100.${i}`).post("/api/sign-in", { username: "alex", password: "not the password", code: "123456" }));
  const codes = (await admin.post("/api/logins/1/reset")).data; // still signed in and working
  assert.ok(codes.link);
  // 401 is the server checking it, not turning it away; 429 would be locked out.
  assert.equal((await phone.post("/api/sign-in", { username: "alex", password, code: "000000" })).status, 401);
  assert.equal((await s.browser().post("/api/sign-in", { username: "alex", password, code: "000000" })).status, 401);
  const answers = (await Promise.all(flood)).map((r) => r.status);
  assert.ok(answers.includes(429));
  const forged = from(s, "198.51.100.200");
  forged.jar["__Host-booboo-known"] = `${"a".repeat(43)}.${"b".repeat(43)}`;
  let last;
  for (let i = 0; i < 21; i += 1) last = await forged.post("/api/join/look", { token: "x" });
  assert.equal(last.status, 429);
});

test("strangers can't use up the kitchen screen's linking codes", async (t) => {
  const s = await start(t);
  let last;
  for (let i = 0; i < 80; i += 1) last = await from(s, `198.51.100.${i}`).post("/api/pair/start");
  assert.equal(last.status, 429);
  assert.equal((await s.browser("home").post("/api/pair/start")).status, 200);
});

test("links made by a login stop working when it's removed", async (t) => {
  const s = await start(t);
  const { b: admin } = await s.parent();
  const sam = s.browser();
  await s.join(sam, (await admin.post("/api/logins/invite", { name: "Sam", role: "admin" })).data.link.split("#join=")[1], "sam");
  const token = (await sam.post("/api/logins/invite", { name: "Ghost", role: "admin" })).data.link.split("#join=")[1];
  assert.equal((await s.browser().post("/api/join/look", { token })).status, 200);
  await admin.del("/api/logins/2");
  assert.equal((await s.browser().post("/api/join/look", { token })).status, 404);
});

test("browsers are told to keep to https on the public address, and only there", async (t) => {
  const s = await start(t);
  assert.match((await from(s, "203.0.113.9").get("/")).headers["strict-transport-security"], /max-age=31536000/);
  assert.equal((await s.browser().get("/")).headers["strict-transport-security"], undefined);
  assert.equal((await s.browser("home").get("/")).headers["strict-transport-security"], undefined);
});
