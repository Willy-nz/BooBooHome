"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { start } = require("./helpers");
const { totpCode, nowStep } = require("../src/auth");

test("signing in over two pages: password, then the number", async (t) => {
  const s = await start(t);
  const { password, secret, made } = await s.parent();
  const { backupCodes } = made.data;
  const phone = s.browser();
  assert.equal((await phone.post("/api/sign-in/start", { username: "alex", password: "not the password" })).status, 401);
  assert.equal((await phone.post("/api/sign-in/start", { username: "nobody", password })).status, 401);
  const { ticket } = (await phone.post("/api/sign-in/start", { username: "alex", password })).data;
  // The first page alone lets nobody in.
  assert.equal((await phone.get("/api/monitor")).status, 401);
  assert.equal((await phone.get("/api/state")).data.me || null, null);
  const wrong = await phone.post("/api/sign-in/finish", { ticket, code: "000000" });
  assert.deepEqual([wrong.status, wrong.data.code], [401, "wrong_code"]);
  // A wrong number doesn't send them back to the start.
  const code = totpCode(secret, nowStep() + 1);
  assert.equal((await phone.post("/api/sign-in/finish", { ticket, code })).status, 200);
  assert.equal((await phone.get("/api/state")).data.me.username, "alex");
  // The ticket and the number are each good once.
  assert.equal((await s.browser().post("/api/sign-in/finish", { ticket, code: backupCodes[0] })).data.code, "start_again");
  const again = (await s.browser().post("/api/sign-in/start", { username: "alex", password })).data.ticket;
  assert.equal((await s.browser().post("/api/sign-in/finish", { ticket: again, code })).status, 401);
  assert.equal((await s.browser().post("/api/sign-in/finish", { ticket: again, code: backupCodes[0] })).status, 200);
  for (const bad of [undefined, "", "nope", { a: 1 }, 7]) assert.equal((await s.browser().post("/api/sign-in/finish", { ticket: bad, code: backupCodes[1] })).data.code, "start_again");
});

test("ten wrong numbers and it has a rest, however many times the password is given", async (t) => {
  const s = await start(t);
  const { password, secret } = await s.parent();
  const phone = s.browser();
  let last;
  for (let i = 0; i < 11; i += 1) {
    const { ticket } = i % 5 ? { ticket: last } : (await phone.post("/api/sign-in/start", { username: "alex", password })).data;
    last = ticket;
    const r = await phone.post("/api/sign-in/finish", { ticket, code: "000000" });
    assert.equal(r.status, i < 10 ? 401 : 429, `try ${i + 1}`);
  }
  assert.equal((await phone.post("/api/sign-in/finish", { ticket: last, code: totpCode(secret, nowStep() + 1) })).status, 429);
});

test("a ticket from before a password change is no use, and nobody signs in on the home network's address", async (t) => {
  const s = await start(t);
  const { b, password, secret } = await s.parent();
  const { ticket } = (await s.browser().post("/api/sign-in/start", { username: "alex", password })).data;
  s.store.run("update users set password_hash = 'something else'");
  assert.equal((await s.browser().post("/api/sign-in/finish", { ticket, code: totpCode(secret, nowStep() + 1) })).data.code, "start_again");
  assert.equal((await s.browser("home").post("/api/sign-in/start", { username: "alex", password })).status, 403);
  assert.equal((await s.browser("home").post("/api/sign-in/finish", { ticket, code: "123456" })).status, 403);
  assert.equal((await b.get("/api/state")).status, 200);
});
