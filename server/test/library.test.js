"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { start } = require("./helpers");
const { safeName, takenFrom } = require("../src/library");

const beach = fs.readFileSync(path.join(__dirname, "pictures", "beach.jpg"));
const heic = fs.readFileSync(path.join(__dirname, "pictures", "beach.heic"));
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

test("a photo goes into its folder exactly as it was, under the month it was taken", async (t) => {
  const { b, send, main, files } = await house(t);
  const r = await send(beach, { name: "IMG_1.jpg" });
  assert.equal(r.status, 200);
  assert.deepEqual(files(), ["Personal/2024-03/IMG_1.jpg"]);
  assert.deepEqual(fs.readFileSync(path.join(main, "Personal/2024-03/IMG_1.jpg")), beach);
  const { items } = (await b.get("/api/library?folder=personal")).data;
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].name, items[0].kind, items[0].onFrame, new Date(items[0].taken).getFullYear()], ["IMG_1.jpg", "photo", false, 2024]);
  assert.equal((await b.get("/api/library?folder=work")).data.items.length, 0);
  // To look at it's smaller, the right way up, and doesn't say where it was taken.
  const big = await b.get(`/library/${items[0].id}/l.jpg`);
  const about = await sharp(big.buffer).metadata();
  assert.deepEqual([about.width, about.height, about.exif], [900, 1200, undefined]);
  assert.ok((await b.get(`/library/${items[0].id}/s.jpg`)).buffer.length < 40000);
  const original = await b.get(`/library/${items[0].id}/original?save`);
  assert.deepEqual(original.buffer, beach);
  assert.match(original.headers["content-disposition"], /^attachment; filename\*=UTF-8''IMG_1\.jpg$/);
  const part = await b.call("GET", `/library/${items[0].id}/original`, undefined, { range: "bytes=2-5" });
  assert.deepEqual([part.status, part.buffer, part.headers["content-range"]], [206, beach.subarray(2, 6), `bytes 2-5/${beach.length}`]);
});

test("an iPhone photo (HEIC) is kept as it is and can still be looked at", async (t) => {
  const { b, send, files } = await house(t);
  const { data } = await send(heic, { name: "IMG_2.HEIC", folder: "work" });
  assert.deepEqual(files(), ["Work/2024-03/IMG_2.heic"]);
  const seen = await b.get(`/library/${data.id}/l.jpg`);
  assert.equal(seen.status, 200, JSON.stringify(seen.data));
  const { data: px, info } = await sharp(seen.buffer).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [1200, 900]);
  assert.ok(px[(100 * 1200 + 100) * 3] > 150 && px[(100 * 1200 + 100) * 3 + 2] < 90, "the red corner is red");
});

test("a send that's cut off carries on where it was, and nothing is kept twice", async (t) => {
  const { send, files, main, b } = await house(t);
  const data = crypto.randomBytes(130000);
  const cut = await send(data, { name: "clip.mov", stopAfter: 3 });
  assert.equal(cut.at, 60000);
  assert.deepEqual(files().filter((f) => !f.startsWith(".")), []);
  assert.equal((await b.post("/api/library/finish", { key: cut.key })).data.code, "start_again");
  const again = await b.post("/api/library/start", { folder: "personal", name: "clip.mov", size: data.length, taken: Date.UTC(2025, 5, 1) });
  assert.equal(again.data.at, 60000);
  // A piece that arrives twice, or out of turn, is left out.
  assert.equal((await b.call("POST", `/api/library/send/${again.data.key}?at=0`, data.subarray(0, 20000))).data.at, 60000);
  assert.equal((await send(data, { name: "clip.mov" })).status, 200);
  assert.deepEqual(fs.readFileSync(path.join(main, "Personal/2025-06/clip.mov")), data);
  assert.equal((await send(data, { name: "clip.mov" })).data.have, true);
  assert.equal((await send(data, { name: "another name.mov" })).data.have, true);
  // A different photo with the same name sits beside it.
  await send(crypto.randomBytes(500), { name: "clip.mov" });
  assert.deepEqual(files(), ["Personal/2025-06/clip (2).mov", "Personal/2025-06/clip.mov"]);
});

test("the heart puts a copy in Frame, and taking it off never loses the photo", async (t) => {
  const { b, send, files, linkScreen, main } = await house(t);
  const { b: screen } = await linkScreen(b);
  const { id } = (await send(beach, { frame: true })).data;
  assert.deepEqual(files(), ["Frame/IMG_1.jpg", "Personal/2024-03/IMG_1.jpg"]);
  const [shown] = (await screen.get("/api/photos")).data.photos;
  assert.equal((await screen.get(`/photos/${shown.id}.jpg`)).status, 200);
  // The screen can't see anything that isn't on the frame.
  for (const where of ["/api/library?folder=personal", `/library/${id}/s.jpg`, `/library/${id}/original`]) assert.ok([401, 403].includes((await screen.get(where)).status), where);
  assert.equal((await screen.get(`/photos/${id}.jpg`)).status, 404);
  assert.equal((await b.get("/api/library?folder=personal")).data.items[0].onFrame, true);
  await b.post(`/api/library/${id}/frame`, { on: true });
  assert.equal((await screen.get("/api/photos")).data.photos.length, 1);
  await b.post(`/api/library/${id}/frame`, { on: false });
  assert.deepEqual(files(), ["Personal/2024-03/IMG_1.jpg"]);
  // Taken off when its Personal file has gone missing: the frame's copy goes back to Personal.
  await b.post(`/api/library/${id}/frame`, { on: true });
  fs.rmSync(path.join(main, "Personal/2024-03/IMG_1.jpg"));
  const f = (await b.get("/api/photos")).data.photos[0];
  await b.del(`/api/photos/${f.id}`);
  assert.deepEqual(files(), ["Personal/2024-03/IMG_1.jpg"]);
  fs.rmSync(path.join(main, "Personal/2024-03/IMG_1.jpg"));
  assert.equal((await send(beach, { name: "other.jpg" })).status, 200);
  assert.deepEqual(files(), ["Personal/2024-03/other.jpg"]);
  assert.equal((await b.post(`/api/library/${(await send(crypto.randomBytes(900), { name: "v.mp4" })).data.id}/frame`, { on: true })).status, 400);
});

test("photos put in the folders with Windows show up, and moving or deleting them there is noticed", async (t) => {
  const { app, b, main, files } = await house(t);
  fs.mkdirSync(path.join(main, "Work", "Rings", "Old ones"), { recursive: true });
  fs.writeFileSync(path.join(main, "Work", "Rings", "Old ones", "nose print.jpg"), beach);
  fs.writeFileSync(path.join(main, "Work", "prices.xlsx"), "not a photo");
  fs.writeFileSync(path.join(main, "Frame", "gran.jpg"), heic);
  await app.library.look();
  const [work] = (await b.get("/api/library?folder=work")).data.items;
  assert.equal(work.name, "nose print.jpg");
  assert.equal(new Date(work.taken).getMonth(), 2);
  // What's on the frame is in Personal too.
  assert.ok(files().includes("Personal/2024-03/gran.jpg"));
  await app.library.look();
  assert.equal((await b.get("/api/library?folder=personal")).data.items.length, 1);
  fs.renameSync(path.join(main, "Work", "Rings", "Old ones", "nose print.jpg"), path.join(main, "Personal", "nose print.jpg"));
  await app.library.look();
  const now = (await b.get("/api/library?folder=personal")).data.items;
  assert.equal(now.find((x) => x.name === "nose print.jpg").id, work.id);
  fs.rmSync(path.join(main, "Personal", "nose print.jpg"));
  await app.library.look();
  assert.equal((await b.get("/api/library?folder=personal")).data.items.length, 1);
});

test("a drive that's unplugged isn't taken for photos being deleted", async (t) => {
  const { app, b, send, main } = await house(t);
  await send(beach);
  fs.renameSync(main, `${main}-away`);
  await app.library.look();
  assert.equal((await b.get("/api/library?folder=personal")).data.items.length, 1);
  assert.match((await b.get("/api/state")).data.library.problem, /plugged in/);
  assert.equal((await send(heic, { name: "x.heic" })).data.code, "no_drive");
  // An empty folder in its place doesn't fool it either.
  fs.mkdirSync(main);
  await app.library.look();
  assert.equal((await b.get("/api/library?folder=personal")).data.items.length, 1);
  fs.rmSync(main, { recursive: true });
  fs.renameSync(`${main}-away`, main);
  await app.library.look();
  assert.equal((await b.get("/api/state")).data.library.problem, null);
});

test("before a place is chosen only the frame works; choosing one brings its photos along", async (t) => {
  const { b, send, pick, main, files, linkScreen } = await house(t, { choose: false });
  assert.equal((await send(beach)).data.code, "no_place");
  const { id } = (await b.call("POST", "/api/photos", beach)).data;
  const { b: screen } = await linkScreen(b);
  assert.equal((await screen.get(`/photos/${id}.jpg`)).status, 200);
  await pick({ main });
  assert.equal((await b.get("/api/state")).data.library.chosen, true);
  assert.equal((await screen.get(`/photos/${id}.jpg`)).status, 200);
  const all = files();
  assert.equal(all.length, 2);
  assert.ok(all[0].startsWith("Frame/") && all[1].startsWith("Personal/"), all.join());
  assert.equal((await send(beach)).status, 200);
});

test("moving to a new place takes everything, and leaves the old folder alone", async (t) => {
  const { app, b, send, pick, drive, files, main } = await house(t);
  const { id } = (await send(beach, { frame: true })).data;
  await send(heic, { folder: "work", name: "a.heic" });
  const next = drive("next");
  await pick({ main: next });
  assert.deepEqual(files(next), ["Frame/IMG_1.jpg", "Personal/2024-03/IMG_1.jpg", "Work/2024-03/a.heic"]);
  assert.deepEqual(files(main), files(next));
  assert.equal((await b.get(`/library/${id}/s.jpg`)).status, 200);
  assert.equal(app.library.status().root, next);
  assert.equal(app.library.status().before, main);
  assert.equal((await b.get("/api/library?folder=personal")).data.items[0].id, id);
  // Somewhere that isn't there: stays put and says so.
  await pick({ main: path.join(next, "nowhere") });
  assert.equal(app.library.status().root, next);
  assert.match(app.library.status().problem, /isn't there/);
});

test("the second copy has everything, keeps what's deleted, and never writes over an older version", async (t) => {
  const { app, send, pick, drive, files, main } = await house(t);
  await send(beach);
  const copy = drive("copy");
  await pick({ main, copy });
  assert.deepEqual(files(copy), files(main));
  assert.ok(app.library.status().copy.at > 0);
  fs.rmSync(path.join(main, "Personal/2024-03/IMG_1.jpg"));
  fs.writeFileSync(path.join(main, "Personal/b.jpg"), beach);
  await app.library.copyNow();
  fs.writeFileSync(path.join(main, "Personal/b.jpg"), Buffer.concat([beach, Buffer.from("edited")]));
  await app.library.copyNow();
  await app.library.copyNow();
  const all = files(copy);
  assert.equal(all.length, 3, all.join());
  assert.ok(all.includes("Personal/2024-03/IMG_1.jpg"));
  assert.deepEqual(fs.readFileSync(path.join(copy, "Personal/b.jpg")), beach);
  fs.renameSync(copy, `${copy}-away`);
  await app.library.copyNow();
  assert.match(app.library.status().copy.problem, /Plug it in/);
  assert.equal(app.library.summary().hasCopy, true);
});

test("only people with a login can send or see, and one person's half-sent photo isn't another's", async (t) => {
  const s = await house(t);
  const stranger = s.browser();
  assert.equal((await stranger.get("/api/library?folder=personal")).status, 401);
  assert.equal((await stranger.post("/api/library/start", { folder: "work", name: "a.jpg", size: 5 })).status, 401);
  const cut = await s.send(beach, { stopAfter: 1, chunk: 100 });
  const other = s.browser();
  await s.join(other, (await s.b.post("/api/logins/invite", { name: "Sam", role: "member" })).data.link.split("#join=")[1], "sam");
  assert.equal((await other.call("POST", `/api/library/send/${cut.key}?at=100`, beach.subarray(100))).status, 410);
  assert.equal((await other.post("/api/library/finish", { key: cut.key })).status, 410);
  for (const name of ["virus.exe", "page.svg", "a.jpg.html", ""]) assert.ok((await s.send(beach, { name })).status >= 400, name);
  for (const folder of ["frame", "../x", undefined]) assert.equal((await s.b.post("/api/library/start", { folder: folder || "", name: "a.jpg", size: 5 })).status, 400);
  const odd = await s.send(beach, { name: "..\\..\\Windows\\con.jpg", who: other });
  assert.equal(odd.status, 200);
  assert.deepEqual(s.files().filter((f) => !f.startsWith(".")), ["Personal/2024-03/photo con.jpg"]);
});

test("names Windows can keep, and when a photo was taken", () => {
  assert.equal(safeName('a<b>:"c|?*.JPG'), "abc.jpg");
  assert.equal(safeName("Kid’s 1st day é.jpeg"), "Kid’s 1st day é.jpeg");
  assert.equal(safeName("trailing. .png"), "trailing.png");
  assert.equal(safeName("COM1.png"), "photo COM1.png");
  assert.equal(safeName("x".repeat(300) + ".jpg").length, 84);
  const d = new Date(takenFrom(beach));
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2024, 2, 5, 14]);
  assert.equal(takenFrom(heic), takenFrom(beach));
  assert.equal(takenFrom(Buffer.from("Exif\0\0II*\0\xff\xff\xff\xff", "latin1")), null);
});

test("a long list comes a page at a time without missing any", async (t) => {
  const { app, b, main } = await house(t);
  for (let i = 0; i < 200; i += 1) {
    const f = path.join(main, "Personal", `${i}.jpg`);
    fs.writeFileSync(f, `photo ${i}`);
    fs.utimesSync(f, new Date(), new Date(Date.UTC(2020, 0, 1 + Math.floor(i / 7))));
  }
  await app.library.look();
  const seen = new Set();
  let before = "";
  let pages = 0;
  do {
    const r = (await b.get(`/api/library?folder=personal&before=${before}`)).data;
    r.items.forEach((x) => seen.add(x.id));
    before = r.more;
    pages += 1;
  } while (before);
  assert.deepEqual([seen.size, pages], [200, 3]);
});

/* Sorting: many at once, albums, tidying up, and how they sit on the frame. */
const other = (n) => sharp({ create: { width: 60 + n, height: 40, channels: 3, background: { r: n * 9, g: 90, b: 40 } } }).jpeg().toBuffer();
async function some(house_, n = 4) {
  const ids = [];
  for (let i = 0; i < n; i += 1) ids.push((await house_.send(await other(i), { name: `P${i}.jpg`, taken: Date.UTC(2025, 5, 10 + i) })).data.id);
  return ids;
}

test("many photos can be put on the frame, moved and put in an album at once, and stay ordinary files", async (t) => {
  const x = await house(t);
  const { b, app, files } = x;
  const ids = await some(x);
  const all = (body) => b.post("/api/library/many", body);
  assert.deepEqual((await all({ do: "frame", ids })).data.done, ids);
  assert.equal(app.library.frame().length, 4);
  assert.deepEqual((await all({ do: "move", ids: ids.slice(0, 2), folder: "work", album: " Rings / new " })).data.done, ids.slice(0, 2));
  assert.deepEqual(files().filter((f) => f.startsWith("Work")), ["Work/Rings new/P0.jpg", "Work/Rings new/P1.jpg"]);
  assert.equal((await b.get("/api/library?folder=work")).data.items.every((i) => i.onFrame && i.album === "Rings new"), true, "still on the frame after moving");
  assert.deepEqual((await b.get("/api/library/shape?folder=work")).data.albums, [{ name: "Rings new", n: 2 }]);
  assert.equal((await b.get("/api/library?folder=work&album=rings%20new")).data.items.length, 2);
  assert.equal((await b.get("/api/library?folder=work&album=Ring")).data.items.length, 0);
  // The next look at the folders mustn't take a moved photo for a new one, or for one that's gone.
  await app.library.look();
  assert.deepEqual((await b.get("/api/library?folder=work")).data.items.map((i) => i.id).sort(), ids.slice(0, 2).sort());
  await all({ do: "move", ids: [ids[0]], folder: "work" });
  assert.ok(files().includes("Work/2025-06/P0.jpg"));
  await all({ do: "unframe", ids });
  assert.equal(app.library.frame().length, 0);
  for (const album of ["2025-06", "..", "con", "/"]) assert.equal((await all({ do: "move", ids: [ids[0]], folder: "work", album })).status, 400, album);
  for (const bad of [{ do: "burn", ids }, { do: "keep", ids: [] }, { do: "keep", ids: ["../x"] }, { do: "move", ids, folder: "frame" }]) assert.equal((await all(bad)).status, 400);
});

test("moving photos while the folders are being looked through loses nothing", async (t) => {
  const x = await house(t);
  const ids = await some(x, 12);
  await x.b.post("/api/library/many", { do: "frame", ids });
  const looking = x.app.library.look();
  await x.b.post("/api/library/many", { do: "move", ids, folder: "work", album: "Moved" });
  await looking;
  await x.app.library.look();
  const { items } = (await x.b.get("/api/library?folder=work")).data;
  assert.deepEqual(items.map((i) => i.id).sort(), [...ids].sort());
  assert.ok(items.every((i) => i.onFrame));
});

test("deleting is for admins, is for good, and takes it off the frame; the second copy keeps its own", async (t) => {
  const x = await house(t);
  const { b, app, files, drive, pick, main } = x;
  const ids = await some(x, 3);
  await b.post("/api/library/many", { do: "frame", ids });
  const copy = drive("copy");
  await pick({ main, copy });
  const member = x.browser();
  await x.join(member, app.auth.makeInvite({ kind: "invite", role: "member", name: "Sam", hours: 1 }), "sam");
  assert.equal((await member.post("/api/library/many", { do: "delete", ids: [ids[0]] })).status, 403);
  assert.equal((await member.post("/api/library/many", { do: "keep", ids: [ids[0]] })).status, 200);
  const r = (await b.post("/api/library/many", { do: "delete", ids: [ids[0], crypto.randomUUID()] })).data;
  assert.deepEqual([r.done, r.missed.length], [[ids[0]], 1]);
  assert.equal(app.library.frame().length, 2);
  assert.ok(!files().some((f) => /P0/.test(f)));
  assert.ok(files(copy).some((f) => /Personal.*P0/.test(f)));
  await app.library.look();
  assert.equal((await b.get("/api/library?folder=personal")).data.items.length, 2);
});

test("tidying up goes 20 at a time and remembers what's been done", async (t) => {
  const x = await house(t);
  const ids = await some(x, 5);
  await x.send(await sharp(await other(20)).png().toBuffer(), { name: "IMG_9.PNG", taken: Date.UTC(2025, 6, 1) });
  const next = async (what) => (await x.b.get(`/api/library/next?folder=personal&what=${what}`)).data.items;
  assert.equal((await next("any")).length, 6);
  assert.deepEqual((await next("screens")).map((i) => i.name), ["IMG_9.png"]);
  assert.deepEqual((await next("2025-06")).map((i) => i.id), ids, "a month goes oldest first");
  await x.b.post("/api/library/many", { do: "keep", ids: ids.slice(0, 2) });
  assert.equal((await next("2025-06")).length, 3);
  assert.deepEqual((await x.b.get("/api/library/shape?folder=personal")).data.months, [{ month: "2025-07", n: 1, left: 1 }, { month: "2025-06", n: 5, left: 3 }]);
  await x.b.post("/api/library/many", { do: "pass", ids: ids.slice(0, 1) });
  await x.b.post("/api/library/many", { do: "frame", ids: ids.slice(1, 2) });
  assert.deepEqual((await next("frame")).map((i) => i.id), ids.slice(2).reverse(), "not the one passed by, the one on it, or screenshots");
  assert.equal((await x.b.get("/api/library/next?folder=personal&what=nope")).status, 400);
  assert.deepEqual((await x.b.get("/api/library?folder=personal&month=2025-06")).data.items.length, 5);
  assert.deepEqual((await x.b.get("/api/library?folder=personal&month=2025-07")).data.items.map((i) => i.name), ["IMG_9.png"], "a month shows only that month");
  assert.deepEqual((await x.b.get("/api/library?folder=personal&month=2025-08")).data.items, []);
  assert.deepEqual((await x.b.get("/api/library?folder=personal&only=frame")).data.items.map((i) => i.id), ids.slice(1, 2));
});

test("the server finds photos that look alike by itself, and stops asking once they're kept", async (t) => {
  const x = await house(t);
  const scene = (shift) => sharp({ create: { width: 320, height: 240, channels: 3, background: "#d8d2c4" } })
    .composite([{ input: { create: { width: 90, height: 150, channels: 3, background: "#30506a" } }, left: 40 + shift, top: 50 }, { input: { create: { width: 60, height: 60, channels: 3, background: "#c0483a" } }, left: 210, top: 30 }]).jpeg().toBuffer();
  const far = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#203020" } }).composite([{ input: { create: { width: 300, height: 40, channels: 3, background: "#f0e060" } }, left: 10, top: 180 }]).jpeg().toBuffer();
  const first = (await x.send(await scene(0), { name: "IMG_1.jpg", taken: Date.UTC(2025, 5, 1, 10, 0, 0) })).data.id;
  const second = (await x.send(await sharp(await scene(3)).jpeg({ quality: 55 }).toBuffer(), { name: "IMG_2.jpg", taken: Date.UTC(2025, 5, 1, 10, 0, 20) })).data.id;
  await x.send(far, { name: "IMG_3.jpg", taken: Date.UTC(2025, 5, 1, 10, 0, 40) });
  const again = (await x.send(await sharp(await scene(0)).jpeg({ quality: 70 }).toBuffer(), { name: "saved again.jpg", taken: Date.UTC(2025, 8, 9) })).data.id;
  assert.equal((await x.b.get("/api/library/shape?folder=personal")).status, 200);
  await x.app.library.settled();
  const shape = (await x.b.get("/api/library/shape?folder=personal")).data;
  assert.deepEqual([shape.alike, shape.looking], [1, 0]);
  const found = (await x.b.get("/api/library/alike?folder=personal")).data;
  assert.deepEqual(found.sets.map((set) => set.items.map((i) => i.id)), [[first, second, again]], "the different one isn't in it");
  assert.equal(found.sets[0].best, first);
  assert.deepEqual(found.sets[0].same, [again], "the one where something moved is for a person to choose");
  assert.equal((await x.b.get("/api/library/alike?folder=work")).data.sets.length, 0);
  await x.b.post("/api/library/many", { do: "delete", ids: [second] });
  await x.b.post("/api/library/many", { do: "keep", ids: [first, again] });
  assert.equal((await x.b.get("/api/library/shape?folder=personal")).data.alike, 0);
});

test("a Live Photo's moving part can be deleted, and only that", async (t) => {
  const x = await house(t);
  const dir = path.join(x.main, "Personal", "2025-06");
  fs.mkdirSync(dir, { recursive: true });
  const moving = Buffer.concat([crypto.randomBytes(3000), Buffer.from("com.apple.quicktime.content.identifier"), crypto.randomBytes(500)]);
  fs.writeFileSync(path.join(dir, "IMG_5.HEIC"), heic);
  fs.writeFileSync(path.join(dir, "IMG_5.MOV"), moving);
  fs.writeFileSync(path.join(dir, "IMG_6.MOV"), moving); // no photo beside it
  fs.writeFileSync(path.join(dir, "IMG_7.jpg"), beach);
  fs.writeFileSync(path.join(dir, "IMG_7.MOV"), crypto.randomBytes(4000)); // an ordinary video that happens to share a name
  await x.app.library.look();
  await x.app.library.settled();
  assert.deepEqual((await x.b.get("/api/library/shape?folder=personal")).data.live, { n: 1, bytes: moving.length });
  const member = x.browser();
  await x.join(member, x.app.auth.makeInvite({ kind: "invite", role: "member", name: "Sam", hours: 1 }), "sam");
  assert.equal((await member.post("/api/library/live", { folder: "personal" })).status, 403);
  assert.deepEqual((await x.b.post("/api/library/live", { folder: "personal" })).data, { done: 1, bytes: moving.length, missed: 0 });
  assert.deepEqual(x.files().filter((f) => f.startsWith("Personal/")), ["Personal/2025-06/IMG_5.HEIC", "Personal/2025-06/IMG_6.MOV", "Personal/2025-06/IMG_7.MOV", "Personal/2025-06/IMG_7.jpg"]);
  assert.deepEqual((await x.b.post("/api/library/live", { folder: "personal" })).data, { done: 0, bytes: 0, missed: 0 });
  assert.equal((await x.b.get("/api/library/shape?folder=personal")).data.live.n, 0);
});

test("order cards that differ by one name are never crossed out for deleting, and nor is one on the frame", async (t) => {
  const x = await house(t);
  const card = (name, quality) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#f6f1e6"/><rect x="80" y="80" width="1040" height="180" fill="#24385c"/><g fill="#222"><rect x="100" y="420" width="700" height="24"/><rect x="100" y="520" width="860" height="24"/><rect x="100" y="620" width="560" height="24"/></g>${[...name].map((c, i) => `<rect x="${100 + i * 46}" y="${800 + (c.charCodeAt(0) % 7) * 6}" width="${14 + (c.charCodeAt(0) % 5) * 5}" height="${30 + (c.charCodeAt(0) % 4) * 12}" fill="#111"/>`).join("")}</svg>`)).jpeg({ quality }).toBuffer();
  const at = (n) => Date.UTC(2025, 5, n, 10);
  const biscuit = (await x.send(await card("BISCUIT", 92), { name: "a.jpg", taken: at(1) })).data.id;
  const waffles = (await x.send(await card("WAFFLES", 92), { name: "b.jpg", taken: at(2) })).data.id;
  const copy = (await x.send(await card("BISCUIT", 70), { name: "c.jpg", taken: at(3) })).data.id;
  await x.app.library.look();
  await x.app.library.settled();
  const only = async () => (await x.b.get("/api/library/alike?folder=personal")).data.sets;
  const [set] = await only();
  assert.ok(set, "they do look alike");
  assert.equal(set.best, biscuit);
  assert.ok(!set.same.includes(waffles), "another customer's card is never taken for the same one");
  assert.ok(set.same.includes(copy));
  // Skipping one goes on to the next, and there isn't one.
  assert.deepEqual((await x.b.get("/api/library/alike?folder=personal&skip=1")).data.sets, []);
  // On the frame: it's the one to keep, whichever is bigger.
  await x.b.post(`/api/library/${copy}/frame`, { on: true });
  const [now] = await only();
  assert.equal(now.best, copy);
  assert.deepEqual(now.same, [biscuit]);
  await x.b.post("/api/library/many", { do: "keep", ids: [biscuit] });
  assert.deepEqual((await only())[0].same, [], "nor one someone has said to keep");
});

test("deleted photos can be put back for 30 days, or be got rid of sooner", async (t) => {
  const x = await house(t);
  const { id } = (await x.send(beach, { name: "IMG_1.jpg", frame: true })).data;
  const other_ = (await x.send(await other(8), { name: "IMG_2.jpg" })).data.id;
  const before = x.files().filter((f) => f.startsWith("Personal/"));
  const gone = async (ids) => assert.deepEqual((await x.b.post("/api/library/many", { do: "delete", ids })).data.done, ids);
  const bin = async () => (await x.b.get("/api/library/bin")).data;
  await gone([id, other_]);
  assert.deepEqual(x.files().filter((f) => !f.startsWith(".")), []);
  assert.equal((await bin()).n, 2);
  // Out of sight everywhere else, and only an admin can see or touch it.
  const member = x.browser();
  await x.join(member, x.app.auth.makeInvite({ kind: "invite", role: "member", name: "Sam", hours: 1 }), "sam");
  for (const [how, where] of [["get", "/api/library/bin"], ["post", "/api/library/restore"], ["post", "/api/library/empty"]]) assert.equal((await member[how](where, { ids: [id] })).status, 403, where);
  assert.equal((await x.b.get(`/library/${id}/s.jpg`)).status, 200);
  assert.equal((await member.get(`/library/${id}/s.jpg`)).status, 404);
  assert.equal((await x.b.get(`/library/${id}/original`)).status, 404);
  // The look around the folders doesn't bring it back or lose it.
  await x.app.library.look();
  await x.app.library.settled();
  assert.equal((await x.b.get("/api/library?folder=personal")).data.items.length, 0);
  assert.deepEqual((await x.b.post("/api/library/restore", { ids: [id, other_] })).data, { done: [id, other_], why: null });
  assert.deepEqual(x.files().filter((f) => f.startsWith("Personal/")), before);
  assert.deepEqual(fs.readFileSync(path.join(x.main, "Personal/2024-03/IMG_1.jpg")), beach);
  const back = (await x.b.get("/api/library?folder=personal")).data.items.find((i) => i.id === id);
  assert.deepEqual([back.name, back.onFrame], ["IMG_1.jpg", false]);
  // Something else has its name now: it goes in beside it.
  await gone([id]);
  fs.writeFileSync(path.join(x.main, "Personal/2024-03/IMG_1.jpg"), await other(9));
  await x.b.post("/api/library/restore", { ids: [id] });
  assert.deepEqual(fs.readFileSync(path.join(x.main, "Personal/2024-03/IMG_1 (2).jpg")), beach);
  // It moves with everything else to a new drive, and isn't in the second copy.
  await gone([id]);
  await x.pick({ main: x.drive("new"), copy: x.drive("second") });
  await x.app.library.copyNow();
  await x.app.library.settled();
  assert.ok(x.files(path.join(x.top, "new")).includes(`.deleted/${id}.jpg`));
  assert.ok(!x.files(path.join(x.top, "second")).some((f) => f.startsWith(".deleted")));
  // After 30 days it's gone for good; one from yesterday isn't.
  await gone([other_]);
  x.store.run("update library_bin set binned_at = ? where id = ?", Date.now() - 31 * 86400000, id);
  await x.app.library.look();
  await x.app.library.settled();
  assert.deepEqual((await bin()).items.map((i) => i.id), [other_]);
  assert.equal((await x.b.post("/api/library/restore", { ids: [id] })).data.done.length, 0);
  assert.equal((await x.b.post("/api/library/empty", {})).data.done, 1);
  assert.deepEqual(x.files(path.join(x.top, "new")).filter((f) => f.startsWith(".deleted")), []);
});

/** A photo in four coloured quarters, as an iPhone saves its colours (Display P3). */
async function quarters({ width = 1200, height = 1600, orientation = 1 } = {}) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.set(y < height / 2 ? (x < width / 2 ? [250, 20, 20] : [20, 250, 20]) : x < width / 2 ? [20, 20, 250] : [200, 190, 120], (y * width + x) * 3);
  const p3 = (await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).withIccProfile("p3").jpeg().toBuffer());
  const { icc } = await sharp(p3).metadata();
  const plain = await sharp(raw, { raw: { width, height, channels: 3 } }).withMetadata({ orientation }).jpeg({ quality: 98, chromaSubsampling: "4:4:4" }).toBuffer();
  // The profile goes in by hand, so the numbers are exactly these.
  const head = Buffer.alloc(18);
  head.writeUInt16BE(0xffe2, 0);
  head.writeUInt16BE(icc.length + 16, 2);
  head.write("ICC_PROFILE\0", 4, "latin1");
  head[16] = head[17] = 1;
  let rest = plain.subarray(2);
  while (rest[0] === 0xff && rest[1] >= 0xe0 && rest[1] <= 0xef && rest[1] !== 0xe1) rest = rest.subarray(2 + rest.readUInt16BE(2));
  if (rest[1] === 0xe1) { const n = 2 + rest.readUInt16BE(2); const exif = rest.subarray(0, n); rest = rest.subarray(n); while (rest[0] === 0xff && rest[1] === 0xe2) rest = rest.subarray(2 + rest.readUInt16BE(2)); rest = Buffer.concat([exif, rest]); }
  return { data: Buffer.concat([plain.subarray(0, 2), head, icc, rest]), icc };
}
/** The colour at a spot (parts of the width and height), as the numbers in the file. */
async function spot(data, x, y) {
  const { data: px, info } = await sharp(data, { ignoreIcc: true }).raw().toBuffer({ resolveWithObject: true });
  return [...px.subarray((Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels).subarray(0, 3)];
}
const near = (a, b, words) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 6), `${words || ""} ${a} isn't ${b}`);

test("cropping makes a new photo at full size, with the same colours, and leaves the original alone", async (t) => {
  const x = await house(t);
  const { data, icc } = await quarters();
  const taken = new Date(2025, 5, 1, 9, 30, 0).getTime();
  const { id } = (await x.send(data, { name: "IMG_9.jpg", folder: "work", taken })).data;
  const [s] = (await x.b.post("/api/library/crops", { shape: "9x16", ids: [id] })).data.items;
  assert.deepEqual([s.id, s.shape, s.zoom, s.cut], [id, 0.75, 1, 25]);
  assert.ok(s.x >= 0 && s.x <= 100 && s.y === 50);
  const made = await x.b.post("/api/library/crop", { id, shape: "9x16", x: 0, y: 50, zoom: 1 });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.deepEqual([made.data.album, made.data.name, made.data.taken], ["Stories 9x16", "IMG_9 9x16.jpg", taken]);
  assert.deepEqual(x.files(), ["Work/2025-06/IMG_9.jpg", "Work/Stories 9x16/IMG_9 9x16.jpg"]);
  assert.deepEqual(fs.readFileSync(path.join(x.main, "Work/2025-06/IMG_9.jpg")), data);
  const out = fs.readFileSync(path.join(x.main, "Work/Stories 9x16/IMG_9 9x16.jpg"));
  const about = await sharp(out).metadata();
  assert.deepEqual([about.width, about.height], [900, 1600]);
  assert.deepEqual(about.icc, icc, "the same colour profile");
  near(await spot(out, 0.3, 0.2), [250, 20, 20], "red");
  near(await spot(out, 0.95, 0.2), [20, 250, 20], "the left part was kept, so green is only at its edge");
  assert.equal(takenFrom(out), taken, "it still knows when it was taken");
  // Moved and closer: the bottom right quarter only.
  const close = (await x.b.post("/api/library/crop", { id, shape: "4x5", x: 100, y: 100, zoom: 2 })).data;
  const closer = fs.readFileSync(path.join(x.main, "Work/Instagram 4x5", close.name));
  assert.deepEqual([(await sharp(closer).metadata()).width, (await sharp(closer).metadata()).height], [600, 750]);
  for (const at of [0.05, 0.95]) near(await spot(closer, at, at), [200, 190, 120], "gold");
  // Crops aren't asked about when tidying up, picking for the frame, or as look-alikes.
  await x.app.library.look();
  await x.app.library.settled();
  const shape = (await x.b.get("/api/library/shape?folder=work")).data;
  assert.deepEqual([shape.alike, shape.looking, shape.unpicked], [0, 0, 1]);
  assert.deepEqual((await x.b.get("/api/library/next?folder=work&what=any")).data.items.map((i) => i.id), [id]);
  // Again in the same shape: the last try goes to Recently deleted, and a crop put back is still a crop.
  const again = (await x.b.post("/api/library/crop", { id, shape: "4x5", x: 50, y: 50, zoom: 1 })).data;
  assert.equal(again.name, "IMG_9 4x5.jpg");
  const bin = (await x.b.get("/api/library/bin")).data.items;
  assert.deepEqual(bin.map((i) => i.id), [close.id]);
  await x.b.post("/api/library/restore", { ids: [close.id] });
  assert.equal(x.store.get("select crop_of from library where id = ?", close.id).crop_of, id);
});

test("a photo taken sideways, and an iPhone's HEIC, crop the right way up", async (t) => {
  const x = await house(t);
  const { data } = await quarters({ width: 1600, height: 1200, orientation: 6 }); // shown turned: 1200 wide, 1600 high, its bottom left at the top left
  const { id } = (await x.send(data, { name: "side.jpg" })).data;
  const made = (await x.b.post("/api/library/crop", { id, shape: "1x1", x: 50, y: 0, zoom: 1 })).data;
  const out = fs.readFileSync(path.join(x.main, "Personal/Square 1x1", made.name));
  const about = await sharp(out).metadata();
  assert.deepEqual([about.width, about.height, about.orientation || 1], [1200, 1200, 1]);
  near(await spot(out, 0.1, 0.1), [20, 20, 250], "blue is at the top left");
  near(await spot(out, 0.9, 0.1), [250, 20, 20], "red is at the top right");
  const phone = (await x.send(heic, { name: "IMG_2.HEIC" })).data.id;
  const cut = await x.b.post("/api/library/crop", { id: phone, shape: "4x5", x: 0, y: 0, zoom: 1 });
  assert.equal(cut.status, 200, JSON.stringify(cut.data));
  const from = fs.readFileSync(path.join(x.main, "Personal/Instagram 4x5/IMG_2 4x5.jpg"));
  assert.deepEqual([(await sharp(from).metadata()).width, (await sharp(from).metadata()).height], [720, 900]);
});

test("an iPhone photo's own colours go with its crop", () => {
  const { heicColours, withColours } = require("../src/previews");
  const icc = Buffer.alloc(548, 7);
  icc.writeUInt32BE(548, 0);
  icc.write("acsp", 36, "latin1");
  const file = Buffer.concat([Buffer.from("....ftypheic...."), Buffer.from("colrprof"), icc, crypto.randomBytes(900)]);
  assert.deepEqual(heicColours(file), icc);
  assert.equal(heicColours(heic.subarray(0, 40)), null);
  assert.equal(heicColours(Buffer.concat([Buffer.from("colrprof"), crypto.randomBytes(60)])), null);
  assert.equal(withColours(beach, null), beach);
});

test("cropping says no to what it can't or shouldn't do", async (t) => {
  const x = await house(t);
  const { id } = (await x.send(beach, { frame: true })).data;
  const clip = (await x.send(crypto.randomBytes(900), { name: "v.mp4" })).data.id;
  const broken = (await x.send(crypto.randomBytes(900), { name: "broken.jpg" })).data.id;
  const ask = async (more) => (await x.b.post("/api/library/crop", { id, shape: "4x5", x: 50, y: 50, zoom: 1, ...more })).status;
  for (const bad of [{ shape: "3x2" }, { shape: "toString" }, { x: -1 }, { y: 101 }, { y: "50" }, { zoom: 0.5 }, { zoom: 9 }, { x: null }, { id: clip }]) assert.equal(await ask(bad), 400, JSON.stringify(bad));
  assert.equal(await ask({ id: broken }), 415);
  assert.equal(await ask({ id: crypto.randomUUID() }), 404);
  const frames = (await x.b.get("/api/photos")).data.photos[0].id;
  assert.equal(await ask({ id: frames }), 400);
  assert.equal((await x.browser().post("/api/library/crop", { id, shape: "4x5", x: 50, y: 50 })).status, 401);
  const { items } = (await x.b.post("/api/library/crops", { shape: "4x5", ids: [id, clip, broken] })).data;
  assert.deepEqual(items.map((i) => Boolean(i.why)), [false, true, true], "one that can't be done doesn't stop the rest");
  assert.deepEqual(x.files().filter((f) => f.startsWith(".")), []);
});

test("a phone can ask what's already here, and send into an album", async (t) => {
  const x = await house(t);
  const data = await other(3);
  await x.send(data, { name: "A.jpg" });
  const have = await x.b.post("/api/library/have", { folder: "personal", files: [{ name: "a.JPG", size: data.length }, { name: "A.jpg", size: 5 }, { name: "B.jpg", size: data.length }, null] });
  assert.deepEqual(have.data.have, [true, false, false, false]);
  const s = (await x.b.post("/api/library/start", { folder: "work", name: "R.jpg", size: data.length, taken: Date.now(), album: "Rings" })).data;
  await x.b.call("POST", `/api/library/send/${s.key}?at=0`, data);
  await x.b.post("/api/library/finish", { key: s.key });
  assert.ok(x.files().includes("Work/Rings/R.jpg"));
});

test("how a photo sits on the frame is remembered, and the frame says what shape it is", async (t) => {
  const x = await house(t);
  const [id] = await some(x, 1);
  await x.b.post("/api/library/many", { do: "frame", ids: [id] });
  const { b: screen } = await x.linkScreen(x.b);
  const seen = async () => (await screen.get("/api/photos?w=1080&h=1920")).data;
  assert.equal((await seen()).photos[0].focus, null);
  assert.equal((await x.b.post(`/api/library/${id}/focus`, { fill: true, x: 20, y: 101 })).status, 400);
  await x.b.post(`/api/library/${id}/focus`, { fill: true, x: 20, y: 80 });
  assert.deepEqual((await seen()).photos[0].focus, { fill: true, x: 20, y: 80 });
  const frameId = (await seen()).photos[0].id;
  await x.b.post(`/api/library/${frameId}/focus`, { fill: false });
  assert.deepEqual((await x.b.get("/api/library?folder=personal")).data.items[0].focus, { fill: false });
  assert.equal((await x.b.get("/api/photos")).data.shape, 0.563);
  assert.ok((await screen.get(`/photos/${frameId}-b.jpg`)).buffer.length < 5000);
  assert.equal((await screen.post(`/api/library/${id}/focus`, {})).status, 401);
  assert.equal((await screen.post("/api/library/many", { do: "delete", ids: [id] })).status, 401);
});

test("a video gets the picture a phone makes for it, once", async (t) => {
  const x = await house(t);
  const { id } = (await x.send(Buffer.from("not really a video"), { name: "V.mp4" })).data;
  assert.equal((await x.b.get(`/library/${id}/s.jpg`)).status, 404);
  assert.equal((await x.b.call("POST", `/api/library/${id}/poster`, Buffer.from("junk"))).status, 415);
  assert.equal((await x.b.call("POST", `/api/library/${id}/poster`, beach)).status, 200);
  const p = await x.b.get(`/library/${id}/s.jpg`);
  const about = await sharp(p.buffer).metadata();
  assert.deepEqual([Math.min(about.width, about.height), about.exif], [720, undefined]);
  assert.equal((await x.b.get("/api/library?folder=personal&only=video")).data.items[0].poster, true);
});
