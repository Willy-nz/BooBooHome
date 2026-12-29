"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { start } = require("./helpers");

const beach = fs.readFileSync(path.join(__dirname, "pictures", "beach.jpg"));
const MARK = ".booboohome-photos";

/** A server with two pretend drives, as tools.ps1 leaves them. */
async function house(t, { choose = true } = {}) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "boo-photos-"));
  const choicesDir = path.join(top, "choices");
  fs.mkdirSync(choicesDir);
  const drive = (name) => {
    const dir = path.join(top, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, MARK), "x");
    return dir;
  };
  const s = await start(t, { choicesDir });
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const { b } = await s.parent();
  let tick = 0;
  const pick = async (choice) => {
    const file = path.join(choicesDir, "photos.json");
    fs.writeFileSync(file, `\uFEFF${JSON.stringify(choice)}`);
    fs.utimesSync(file, new Date(), new Date(Date.now() + (tick += 5000)));
    await s.app.library.readChoices();
    await s.app.library.settled();
  };
  const main = drive("main");
  if (choose) await pick({ main });
  /** Sends a file the way the phone does. */
  const send = async (data, { folder = "personal", name = "IMG_1.jpg", taken = Date.UTC(2025, 5, 1), frame = false, who = b, stopAfter = Infinity, chunk = 20000 } = {}) => {
    const begun = await who.post("/api/library/start", { folder, name, size: data.length, taken, frame });
    if (begun.status !== 200 || begun.data.have) return begun;
    let { at } = begun.data;
    let pieces = 0;
    while (at < data.length) {
      if ((pieces += 1) > stopAfter) return { at, key: begun.data.key };
      const r = await who.call("POST", `/api/library/send/${begun.data.key}?at=${at}`, data.subarray(at, at + chunk));
      assert.equal(r.status, 200, JSON.stringify(r.data));
      at = r.data.at;
    }
    return who.post("/api/library/finish", { key: begun.data.key });
  };
  const files = (dir = main) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== MARK).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/")).sort();
  return { ...s, b, top, main, drive, pick, send, files };
}

test("Tohyee's key opens the Work folder, and nothing else here", async (t) => {
  const { app, b, browser, store, send, linkScreen, main, files } = await house(t);
  const film = crypto.randomBytes(50000);
  const work = (await send(beach, { folder: "work", name: "ring.jpg" })).data.id;
  const video = (await send(film, { folder: "work", name: "polishing.mp4", taken: Date.UTC(2025, 6, 1) })).data.id;
  const family = (await send(crypto.randomBytes(3000), { name: "family.mp4" })).data.id;
  const familyPhoto = (await send(await sharp(beach).resize(60).jpeg().toBuffer(), { name: "family.jpg", frame: true })).data.id;
  const onFrame = store.get("select id from library where folder = 'frame'").id;
  const { key } = (await b.post("/api/work-share")).data;
  assert.match(key, /^booboo_work_[\w-]{43}$/);
  assert.ok(!JSON.stringify(store.setting("work_share")).includes(key));
  const tohyee = browser();
  const ask = (where, extra = {}, k = key) => tohyee.call("GET", `/api/work/v1/${where}`, null, { authorization: `Bearer ${k}`, ...extra });
  const list = await ask("list");
  assert.deepEqual(list.data.items.map((x) => [x.id, x.kind, x.name, x.picture]), [[video, "video", "polishing.mp4", false], [work, "photo", "ring.jpg", true]]);
  assert.deepEqual(Object.keys(list.data.items[0]).sort(), ["bytes", "id", "kind", "name", "picture", "taken"]);
  assert.equal((await ask(`${work}/s.jpg`)).headers["content-type"], "image/jpeg");
  const part = await ask(`${video}/original`, { range: "bytes=100-199" });
  assert.equal(part.status, 206);
  assert.deepEqual(part.buffer, film.subarray(100, 200));
  // Personal and the frame: the same answer as something that was never there.
  for (const id of [family, familyPhoto, onFrame, crypto.randomUUID()]) for (const what of ["original", "s.jpg", "l.jpg"]) {
    const r = await ask(`${id}/${what}`);
    assert.deepEqual([r.status, r.data.error], [404, "That isn't in the Work folder any more."]);
  }
  // Moved to Personal with Windows: it stops at once.
  fs.renameSync(path.join(main, files().find((f) => f.endsWith("ring.jpg"))), path.join(main, "Personal/ring.jpg"));
  assert.equal((await ask(`${work}/original`)).status, 404);
  await app.library.look();
  assert.equal((await ask(`${work}/s.jpg`)).status, 404);
  assert.equal((await ask("list")).data.items.length, 1);
  // The key opens nothing but this, only by looking, and only on the people's address.
  for (const where of ["/api/photos", "/api/library?folder=work", `/library/${video}/original`, "/api/work-share"]) assert.equal((await tohyee.call("GET", where, null, { authorization: `Bearer ${key}` })).status, 401, where);
  assert.equal((await tohyee.call("POST", "/api/work/v1/list", {}, { authorization: `Bearer ${key}` })).status, 404);
  assert.notEqual((await browser("home").call("GET", "/api/work/v1/list", null, { authorization: `Bearer ${key}` })).status, 200);
  // A signed-in person's cookie isn't a key, and a screen can't make one.
  assert.equal((await b.get("/api/work/v1/list")).status, 401);
  const screen = (await linkScreen(b)).b;
  assert.ok([401, 403].includes((await screen.post("/api/work-share")).status));
  // A new key stops the old one; stopping stops them all.
  const next = (await b.post("/api/work-share")).data.key;
  assert.equal((await ask("list")).status, 401);
  assert.equal((await ask("list", {}, next)).status, 200);
  assert.ok((await b.get("/api/work-share")).data.used);
  await b.del("/api/work-share");
  assert.equal((await ask("list", {}, next)).status, 401);
  for (let i = 0; i < 40; i += 1) await ask("list", {}, "booboo_work_wrong");
  assert.equal((await ask("list")).status, 429);
});
