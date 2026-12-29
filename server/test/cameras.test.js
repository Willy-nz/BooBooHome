"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { start } = require("./helpers");
const { pretendEufy } = require("./pretend-eufy");
const { mp4Type } = require("../src/cameras");

const until = async (ok) => { for (let i = 0; i < 100; i += 1) { if (await ok()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail("it never happened"); };
async function house(t, options) {
  const eufy = pretendEufy(options);
  const s = await start(t, { cameraOptions: { loadSdk: async () => eufy.sdk, enough: () => true } });
  const { b } = await s.parent();
  return { ...s, b, eufy };
}
const LOGIN = { email: "home@example.com", password: "right", country: "NZ" };

test("signing in to Eufy goes through its letters and its code", async (t) => {
  const { b, eufy, store } = await house(t, { captcha: "ab12", code: "123456" });
  assert.equal((await b.post("/api/cameras/link", { ...LOGIN, password: "wrong" })).data.error, "Eufy didn't accept that email and password.");
  assert.equal((await b.get("/api/state")).data.cameras.linked, false);
  let r = (await b.post("/api/cameras/link", LOGIN)).data;
  assert.match(r.captcha, /^data:image\/png/);
  r = (await b.post("/api/cameras/answer", { kind: "captcha", answer: "nope" })).data;
  assert.equal(r.wrong, true);
  r = (await b.post("/api/cameras/answer", { kind: "captcha", answer: "ab12" })).data;
  assert.deepEqual(r, { code: true, how: "email" });
  assert.equal((await b.post("/api/cameras/answer", { kind: "code", answer: "000000" })).status, 400);
  r = (await b.post("/api/cameras/answer", { kind: "code", answer: "123456" })).data;
  assert.equal(r.linked, true);
  assert.equal(r.cameras, 2);
  const all = (await b.get("/api/cameras")).data;
  assert.deepEqual(all.cameras.map((c) => [c.name, c.battery, c.seen, c.picture]), [["Back yard", 81, null, null], ["Front door", null, null, null]]);
  // Nothing readable is kept, and the cameras' serial numbers never leave the server.
  assert.doesNotMatch(JSON.stringify(store.all("select value from settings")), /home@example|right|a-token/);
  assert.doesNotMatch(JSON.stringify(all), /T8/);
  await b.del("/api/cameras/link");
  assert.equal(eufy.client.out, true);
  assert.ok(!store.setting("eufy"));
  assert.equal((await b.get("/api/cameras")).data.linked, false);
});

test("what a camera sees brings its picture, and the doorbell calls the kitchen", async (t) => {
  const { b, eufy, linkScreen } = await house(t);
  await b.post("/api/cameras/link", LOGIN);
  const { b: screen } = await linkScreen(b);
  const door = (await screen.get("/api/cameras")).data.cameras[1];
  assert.equal((await screen.get(`/api/cameras/${door.id}/picture`)).status, 404);
  const heard = [];
  const port = Number(new URL(screen.origin).port);
  const live = http.get({ port, path: "/api/live", headers: { host: new URL(screen.origin).host, cookie: Object.entries(screen.jar).map((x) => x.join("=")).join("; ") } }, (r) => r.on("data", (d) => heard.push(String(d))));
  t.after(() => live.destroy());
  await until(() => heard.length);
  eufy.see("T8DOOR", "personDetected", fs.readFileSync(path.join(__dirname, "pictures", "beach.jpg")));
  await until(async () => (await screen.get("/api/cameras")).data.cameras[1].picture);
  assert.equal((await screen.get("/api/cameras")).data.cameras[1].seen.what, "Someone seen");
  eufy.see("T8DOOR", "motion");
  assert.equal((await screen.get("/api/cameras")).data.cameras[1].seen.what, "Someone seen");
  assert.equal((await screen.get(`/api/cameras/${door.id}/picture`)).status, 200);
  eufy.see("T8DOOR", "doorbellPress");
  await until(() => heard.join("").includes(`data: bell ${door.id}`));
  assert.equal(heard.join("").includes("T8DOOR"), false);
});

test("live video is passed on while someone watches, and stops when they leave", async (t) => {
  const { b, eufy, browser, app } = await house(t);
  await b.post("/api/cameras/link", LOGIN);
  const [yard, door] = (await b.get("/api/cameras")).data.cameras;
  const watch = (id) => new Promise((done, fail) => {
    const r = http.get({ port: app.main.address().port, path: `/api/cameras/${id}/live`, headers: { host: `localhost:${app.main.address().port}`, cookie: Object.entries(b.jar).map((x) => x.join("=")).join("; ") } }, (answer) => { const parts = []; answer.on("data", (d) => parts.push(d)); answer.on("error", () => {}); done({ answer, parts, leave: () => r.destroy() }); });
    r.on("error", fail);
  });
  const v = await watch(door.id);
  assert.equal(v.answer.statusCode, 200);
  assert.equal(v.answer.headers["content-type"], 'video/mp4; codecs="avc1.4d400c,mp4a.40.2"');
  await until(() => Buffer.concat(v.parts).length > 20000);
  assert.equal(eufy.watching, 1);
  v.leave();
  await until(() => eufy.watching === 0);
  eufy.asleep.add("T8YARD");
  const none = await watch(yard.id);
  assert.equal(none.answer.statusCode, 504);
  assert.equal((await browser().get(`/api/cameras/${door.id}/live`)).status, 401);
  assert.equal((await browser().get("/api/cameras")).status, 401);
  assert.equal((await b.get("/api/cameras/000000000000/live")).status, 404);
});

test("it signs in by itself after a restart, and says so when Eufy wants a person", async (t) => {
  const eufy = pretendEufy();
  const options = { cameraOptions: { loadSdk: async () => eufy.sdk, enough: () => true } };
  const s = await start(t, options);
  const { b } = await s.parent();
  await b.post("/api/cameras/link", LOGIN);
  const { makeCameras } = require("../src/cameras");
  const again = makeCameras(s.store, { ...options.cameraOptions, onChange() {}, onBell() {} });
  await again.start();
  assert.equal(again.all().cameras.length, 2);
  await again.close();
  eufy.rules.code = "9";
  const third = makeCameras(s.store, { ...options.cameraOptions, onChange() {}, onBell() {} });
  await third.start();
  assert.match(third.all().problem, /sign in again/);
  await third.close();
  const old = makeCameras(s.store, { ...options.cameraOptions, enough: () => false, onChange() {}, onBell() {} });
  await old.start();
  assert.match(old.all().problem, /newest BooBooHome installer/);
  await old.close();
});

test("the video's kind is read from its start", () => {
  const clip = fs.readFileSync(path.join(__dirname, "pictures", "camera.mp4"));
  assert.equal(mp4Type(clip), 'video/mp4; codecs="avc1.4d400c,mp4a.40.2"');
  assert.equal(mp4Type(Buffer.from("nothing")), "video/mp4");
});
