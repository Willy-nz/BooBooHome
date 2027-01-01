"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Problem, oneOf, text, today } = require("./util");
const { makePreviews, samePicture } = require("./previews");

/*
 * The family's photos, as ordinary files in ordinary folders: Work, Personal and Frame (docs/PHOTOS.md).
 * The folders are what's true. The database only remembers what's in them, and looks again every few minutes, so photos put
 * there with Windows show up too. Nothing here ever writes over a photo. One that someone deletes waits in .deleted for 30 days.
 */
const FOLDERS = { work: "Work", personal: "Personal", frame: "Frame" };
const PHOTOS = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".avif", ".gif", ".tif", ".tiff", ".dng"]);
const VIDEOS = new Set([".mp4", ".mov", ".m4v"]);
const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".heif": "image/heif", ".avif": "image/avif", ".gif": "image/gif", ".tif": "image/tiff", ".tiff": "image/tiff", ".dng": "image/x-adobe-dng", ".mp4": "video/mp4", ".mov": "video/quicktime", ".m4v": "video/mp4" };
const MARK = ".booboohome-photos"; // shows a drive is the right one, and not an empty stand-in for one that's unplugged
const CHUNK = 4 * 1024 * 1024;
const BIGGEST = 8 * 1024 ** 3;
const SPARE = 2 * 1024 ** 3;
const PAGE = 90;
const LOOK_EVERY = 5 * 60000;
const LIVE_MARK = "com.apple.quicktime.content.identifier"; // an iPhone writes this in the moving part of a Live Photo
const LIVE_BIGGEST = 40 * 1024 * 1024;
const ALIKE_WITHIN = 2 * 60000;
const ALIKE_BITS = 10; // of 64
const CLOSE_BITS = 24; // of 256, for photos from different days
const SET = 12;
const BIN_DAYS = 30;
const BIN = ".deleted";
const CROPS = { "4x5": { ratio: 4 / 5, album: "Instagram 4x5" }, "9x16": { ratio: 9 / 16, album: "Stories 9x16" }, "1x1": { ratio: 1, album: "Square 1x1" } };
/** A fingerprint as numbers, which are quick to compare. */
const numbers = (look) => look.match(/.{8}/g).map((x) => parseInt(x, 16));
const bits = (n) => { n -= (n >>> 1) & 0x55555555; n = (n & 0x33333333) + ((n >>> 2) & 0x33333333); return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24; };
/** How many parts of two fingerprints differ: the rough one is numbers 0 and 1, the closer one the rest. */
const apart = (a, b, from, to) => { let n = 0; for (let i = from; i < to; i += 1) n += bits(a[i] ^ b[i]); return n; };
/** A fingerprint of a picture that's nearly all one colour says nothing. */
const plain = (look) => { const n = bits(look[0]) + bits(look[1]); return n < 6 || n > 58; };

const kindOf = (name) => (PHOTOS.has(path.extname(name).toLowerCase()) ? "photo" : VIDEOS.has(path.extname(name).toLowerCase()) ? "video" : null);
const samePlace = (a, b) => Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** A file name Windows accepts, close to the one it came with. */
function safeName(input) {
  const base = String(input || "").split(/[\\/]/).pop().normalize("NFC");
  const end = path.extname(base).toLowerCase();
  let stem = base.slice(0, base.length - end.length).replace(/[\u0000-\u001f<>:"|?*\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80).trim();
  if (!stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem.split(".")[0])) stem = `photo ${stem}`.trim();
  return stem + end;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/; // these folders are made by date; any other folder in Work or Personal is an album
/** An album is a folder, so its name has to be one Windows accepts. */
function albumName(input) {
  const name = text(input, "The album's name", { max: 60 }).normalize("NFC").replace(/[\u0000-\u001f<>:"/\\|?*\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
  if (!name || MONTH.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name.split(".")[0])) throw new Problem(400, "Pick a different name for the album.");
  return name;
}

/** When a photo was taken, from the details cameras put near the start of the file. Null when it doesn't say. */
function takenFrom(head) {
  for (let from = 0; ; ) {
    const at = head.indexOf("Exif\0\0", from, "latin1");
    if (at < 0) return null;
    from = at + 6;
    try {
      const t = head.subarray(at + 6);
      const little = t.toString("latin1", 0, 2) === "II";
      if (!little && t.toString("latin1", 0, 2) !== "MM") continue;
      const n16 = (o) => (little ? t.readUInt16LE(o) : t.readUInt16BE(o));
      const n32 = (o) => (little ? t.readUInt32LE(o) : t.readUInt32BE(o));
      const find = (dir, tag) => {
        const count = Math.min(n16(dir), 200);
        for (let i = 0; i < count; i += 1) if (n16(dir + 2 + i * 12) === tag) return n32(dir + 2 + i * 12 + 8);
        return 0;
      };
      const more = find(n32(4), 0x8769);
      const where = more && find(more, 0x9003);
      const m = where && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(t.toString("latin1", where, where + 19));
      const when = m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
      if (when > 0 && +m[1] > 1980) return when;
    } catch {
      /* damaged; look for another */
    }
  }
}
async function readHead(file) {
  const handle = await fs.promises.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(262144), 0, 262144, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
async function hashFile(file) {
  const hash = crypto.createHash("sha256");
  for await (const part of fs.createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}
/** Every photo and video under a folder, as paths from the place's own top. Doesn't follow links. */
async function* walk(root, inside) {
  let dir;
  try {
    dir = await fs.promises.opendir(path.join(root, inside));
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for await (const entry of dir) {
    if (entry.name.startsWith(".")) continue;
    const at = `${inside}/${entry.name}`;
    if (entry.isDirectory()) yield* walk(root, at);
    else if (entry.isFile() && kindOf(entry.name)) yield at;
  }
}
async function roomAt(root) {
  const s = await fs.promises.statfs(root);
  return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
}
const exists = (file) => fs.existsSync(file);
/** A name that isn't taken: "beach.jpg", "beach (2).jpg"... */
function freeName(dir, name) {
  const end = path.extname(name);
  const stem = name.slice(0, name.length - end.length);
  for (let n = 1; ; n += 1) {
    const tried = n === 1 ? name : `${stem} (${n})${end}`;
    if (!exists(path.join(dir, tried))) return path.join(dir, tried);
  }
}

function makeLibrary(store, { choicesDir = null, onFrame = () => {}, onState = () => {} } = {}) {
  const starting = path.join(store.dataDir, "library"); // only the frame's photos live here, until a place is chosen
  const previews = makePreviews(path.join(store.dataDir, "previews"));
  const choicesFile = choicesDir && path.join(choicesDir, "photos.json");
  const place = () => store.setting("photo_place");
  const root = () => (place() ? place().root : starting);
  let choices = { main: null, copy: null };
  let problem = null;
  let moving = null; // { to, done, total }
  let copying = null; // { done, total }
  let room = null;
  let looking = null;
  let passing = null;
  let closed = false;

  const full = (at) => path.join(root(), ...at.split("/"));
  const thereAt = (dir) => exists(path.join(dir, MARK));
  function setUp(dir) {
    for (const name of [...Object.values(FOLDERS), ".incoming", BIN]) fs.mkdirSync(path.join(dir, name), { recursive: true });
  }
  function needPlace() {
    if (!place()) throw new Problem(409, "First, choose where photos go: on the server, open BooBooHome's window, then Photos.", "no_place");
    if (!thereAt(root())) throw new Problem(503, "The drive your photos are on isn't there just now. Check it's plugged in to the server.", "no_drive");
  }
  const get = (id) => {
    const row = store.get("select * from library where id = ?", String(id));
    if (!row) throw new Problem(404, "That photo isn't there any more.");
    return row;
  };
  function remember(row) {
    // Each new file goes to a name nothing has, so a note already there is about one that's gone.
    const old = store.get("select id from library where path = ?", row.path);
    if (old) {
      store.run("delete from library where id = ?", old.id);
      previews.forget(old.id);
    }
    store.run(
      "insert into library (id, folder, path, name, kind, bytes, modified, taken, added_at, added_by, source) values (?,?,?,?,?,?,?,?,?,?,?)",
      row.id, row.folder, row.path, row.name, row.kind, row.bytes, row.modified, row.taken, row.addedAt || Date.now(), row.addedBy || "", row.source || null,
    );
    return row.id;
  }
  const relative = (file) => path.relative(root(), file).split(path.sep).join("/");

  /* ---- Looking at what's in the folders ---- */
  async function look() {
    const here = root();
    if (!thereAt(here)) {
      problem = "The drive your photos are on isn't there. Check it's plugged in.";
      return;
    }
    problem = null;
    room = await roomAt(here).catch(() => null);
    const known = new Map(store.all("select id, path, bytes, modified from library").map((r) => [r.path.toLowerCase(), r]));
    const fresh = [];
    for (const [folder, name] of Object.entries(FOLDERS)) {
      for await (const at of walk(here, name)) {
        if (closed || root() !== here) return;
        const row = known.get(at.toLowerCase());
        known.delete(at.toLowerCase());
        const stat = await fs.promises.stat(path.join(here, ...at.split("/"))).catch(() => null);
        if (!stat || !stat.size) continue;
        const modified = Math.round(stat.mtimeMs);
        if (!row) fresh.push({ folder, path: at, bytes: stat.size, modified });
        else if (row.bytes !== stat.size || Math.abs(row.modified - modified) > 2100) {
          store.run("update library set bytes = ?, modified = ?, poster = 0, look = null, live = null where id = ?", stat.size, modified, row.id);
          previews.forget(row.id);
        }
      }
    }
    // The drive went away part way: what looked missing isn't.
    if (!thereAt(here)) return;
    // Only those still noted where they were: some may have been moved or deleted from a phone while this was looking.
    const still = (g) => { const r = store.get("select path from library where id = ?", g.id); return Boolean(r) && r.path === g.path; };
    const gone = [...known.values()].filter(still);
    let frameChanged = false;
    for (const f of fresh) {
      if (closed || root() !== here) return;
      if (store.get("select 1 as x from library where path = ?", f.path)) continue; // came in while this was looking
      // Moved or renamed with Windows: still the same photo.
      const same = gone.findIndex((g) => still(g) && g.bytes === f.bytes && Math.abs(g.modified - f.modified) <= 2100 && !exists(full(g.path)));
      frameChanged = frameChanged || f.folder === "frame";
      if (same >= 0) {
        const [was] = gone.splice(same, 1);
        store.run("update library set path = ?, folder = ?, name = ? where id = ?", f.path, f.folder, path.basename(f.path), was.id);
        continue;
      }
      const taken = (await readHead(full(f.path)).then(takenFrom).catch(() => null)) || f.modified;
      if (store.get("select 1 as x from library where path = ?", f.path)) continue;
      remember({ ...f, id: crypto.randomUUID(), name: path.basename(f.path), kind: kindOf(f.path), taken });
    }
    for (const g of gone) {
      if (!still(g) || exists(full(g.path))) continue;
      frameChanged = frameChanged || g.path.startsWith("Frame/");
      store.run("delete from library where id = ?", g.id);
      previews.forget(g.id);
    }
    if (place()) for (const f of store.all("select * from library where folder = 'frame' and source is null")) await keepInPersonal(f).catch((e) => console.error("Couldn't copy a frame photo to Personal:", e.message));
    if (frameChanged) onFrame();
    if (place() && !moving) await emptyBin(Date.now() - BIN_DAYS * 86400000);
  }
  const lookOnce = () => (looking = looking || look().catch((e) => console.error("Looking through the photos failed:", e.message)).finally(() => { looking = null; passOnce(); }));

  /* ---- The first look through: Live Photos' moving parts, and photos that look alike ----
   * All of it happens here on the server. No photo, and nothing about one, is sent anywhere (docs/PHOTOS.md). */
  /** Videos with a photo of the same name beside them, as an iPhone's Live Photos are when copied with a computer. */
  function livePairs(folder) {
    const rows = store.all("select id, path, kind, bytes, live from library where folder in ('work','personal') and (? is null or folder = ?)", folder, folder);
    const stem = (at) => at.slice(0, at.length - path.extname(at).length).toLowerCase();
    const stills = new Map(rows.filter((r) => r.kind === "photo" && /\.(heic|heif|jpe?g)$/i.test(r.path)).map((r) => [stem(r.path), r]));
    return rows.filter((r) => r.kind === "video" && /\.mov$/i.test(r.path) && r.bytes <= LIVE_BIGGEST && stills.has(stem(r.path))).map((video) => ({ video, still: stills.get(stem(video.path)) }));
  }
  const toLook = () => store.get("select count(*) as n from library where kind = 'photo' and folder <> 'frame' and crop_of is null and look is null").n;
  async function pass() {
    const here = root();
    const stop = () => closed || moving || root() !== here || !thereAt(here);
    if (!place() || stop()) return;
    for (const { video } of livePairs(null)) {
      if (video.live !== null) continue;
      const data = await fs.promises.readFile(full(video.path)).catch(() => null);
      if (stop()) return;
      if (data) store.run("update library set live = ? where id = ?", data.includes(LIVE_MARK) ? 1 : 0, video.id);
    }
    for (const row of store.all("select * from library where kind = 'photo' and folder <> 'frame' and crop_of is null and look is null order by taken desc")) {
      if (stop()) return;
      // One that was only busy, or not there, is tried again next time. One that can't be read never will be.
      const look = await previews.look(row, full(row.path)).catch((e) => (e.status === 415 && exists(full(row.path)) ? "" : null));
      if (stop()) return;
      if (look !== null) store.run("update library set look = ? where id = ? and modified = ?", look, row.id, row.modified);
      await new Promise((r) => setTimeout(r, 20)); // everything else on the server comes first
    }
  }
  function passOnce() {
    if (closed || passing) return;
    passing = pass().catch((e) => { if (!closed) console.error("The first look through the photos failed:", e.message); }).finally(() => (passing = null));
  }
  /** Sets of photos in a folder that look alike: taken within two minutes of each other, or looking much the same whenever they were taken. */
  function alikeSets(folder) {
    const rows = store.all("select id, taken, look, kept_at from library where folder = ? and kind = 'photo' and crop_of is null and look is not null and look <> '' order by taken, id", folder);
    for (const r of rows) r.n = numbers(r.look);
    const top = rows.map((_, i) => i);
    const find = (i) => { while (top[i] !== i) i = top[i] = top[top[i]]; return i; };
    const join = (a, b) => { top[find(b)] = find(a); };
    const first = new Map(); // the rough fingerprint -> one of each closer one
    rows.forEach((r, i) => {
      if (plain(r.n)) return;
      for (let j = i + 1; j < rows.length && j - i <= 40 && rows[j].taken - r.taken <= ALIKE_WITHIN; j += 1) if (apart(r.n, rows[j].n, 0, 2) <= ALIKE_BITS && !plain(rows[j].n)) join(i, j);
      const key = r.look.slice(0, 16);
      const others = first.get(key) || [];
      const same = others.find((o) => apart(rows[o].n, r.n, 2, 10) <= CLOSE_BITS);
      if (same !== undefined) join(same, i);
      else first.set(key, others.concat(i));
    });
    const sets = new Map();
    rows.forEach((r, i) => { const t = find(i); if (!sets.has(t)) sets.set(t, []); sets.get(t).push(r); });
    // A long run is shown a dozen at a time. One where every photo has already been kept isn't asked about again.
    const few = (set) => Array.from({ length: Math.ceil(set.length / SET) }, (_, i) => set.slice(i * SET, (i + 1) * SET));
    return [...sets.values()].flatMap(few).filter((set) => set.length > 1 && set.some((r) => !r.kept_at)).sort((a, b) => b[b.length - 1].taken - a[a.length - 1].taken);
  }
  /** Which of a set to keep: one that's on the frame, then one already kept or in an album, then the camera's own file, then the biggest. */
  const worth = (r) => [r.onFrame ? 1 : 0, r.kept_at ? 1 : 0, albumOf(r.path) ? 1 : 0, /\.(heic|heif|dng)$/i.test(r.path) ? 1 : 0, r.bytes];
  const better = (a, b) => { const x = worth(a), y = worth(b); const i = x.findIndex((v, n) => v !== y[n]); return i >= 0 && x[i] > y[i]; };
  async function asSet(rows) {
    const full_ = rows.map((r) => store.get(`select ${FROM} where l.id = ?`, r.id)).filter(Boolean).map((r) => ({ ...r, ...store.get("select kept_at, modified from library where id = ?", r.id) }));
    if (full_.length < 2) return null;
    const best = full_.reduce((a, b) => (better(b, a) ? b : a));
    const look = (r) => previews.tiny(r, full(r.path)).catch(() => null);
    const model = await look(best);
    const same = [];
    for (const r of full_) {
      if (r === best || r.onFrame || r.kept_at || !model) continue;
      const it = await look(r);
      if (it && samePicture(model, it)) same.push(r.id);
    }
    return { items: full_.map(({ kept_at, modified, ...r }) => show(r)), best: best.id, same };
  }

  /** Copies a file inside the place, to a name that isn't taken, and remembers it. */
  async function copyInside(row, folder, extra) {
    const part = path.join(root(), ".incoming", `${crypto.randomUUID()}.part`);
    await fs.promises.copyFile(full(row.path), part);
    const dir = path.join(root(), FOLDERS[folder], ...(folder === "frame" ? [] : [month(row.taken)]));
    fs.mkdirSync(dir, { recursive: true });
    const to = freeName(dir, path.basename(row.path));
    fs.utimesSync(part, new Date(), new Date(row.modified));
    fs.renameSync(part, to);
    return remember({ ...extra, id: crypto.randomUUID(), folder, path: relative(to), name: row.name, kind: row.kind, bytes: row.bytes, modified: row.modified, taken: row.taken });
  }
  /** The one of these that is the very same photo. Its file is read there and then: a note about a file that's gone, or damaged, is no copy. */
  async function twinOf(sha, others) {
    for (const other of others) if ((await hashFile(full(other.path)).catch(() => null)) === sha) return other.id;
    return null;
  }
  /** Everything on the frame is in Personal too (or Work, if that's where it came from). */
  async function keepInPersonal(f) {
    const twin = await twinOf(await hashFile(full(f.path)), store.all("select * from library where folder <> 'frame' and bytes = ?", f.bytes));
    const source = twin || (await copyInside(f, "personal", { addedBy: f.added_by }));
    store.run("update library set source = ? where id = ?", source, f.id);
  }
  const month = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };

  /* ---- The frame ---- */
  async function setFrame(id, on, by, quiet = false) {
    const row = get(id);
    if (row.folder === "frame") throw new Problem(400, "That one is the frame's own copy.");
    if (row.kind !== "photo") throw new Problem(400, "The frame only shows photos, not videos.");
    const now = store.all("select * from library where folder = 'frame' and source = ?", row.id);
    if (on && !now.length) {
      needPlace();
      await copyInside(row, "frame", { source: row.id, addedBy: by });
    }
    if (!on) for (const f of now) await takeOff(f);
    if (!quiet) onFrame();
  }
  /* ---- Sorting ---- */
  function needStill() {
    needPlace();
    if (moving) throw new Problem(503, "The photos are moving to their new place just now. Try again when that's done.", "moving");
  }
  /** The folder a photo goes in: an album (spelled the way it already is, if there is one) or the month it was taken. */
  function dirFor(folder, album, taken) {
    const top = path.join(root(), FOLDERS[folder]);
    if (!album) return path.join(top, month(taken));
    const there = fs.readdirSync(top, { withFileTypes: true }).find((e) => e.isDirectory() && e.name.toLowerCase() === album.toLowerCase());
    return path.join(top, there ? there.name : album);
  }
  function moveOne(row, folder, album) {
    const dir = dirFor(folder, album, row.taken);
    const from = full(row.path);
    if (samePlace(path.dirname(from), dir)) return;
    if (!exists(from)) throw new Problem(404, "That photo isn't there any more.");
    fs.mkdirSync(dir, { recursive: true });
    const to = freeName(dir, path.basename(row.path));
    fs.renameSync(from, to);
    store.run("update library set path = ?, folder = ?, name = ? where id = ?", relative(to), folder, path.basename(to), row.id);
  }
  /** Puts a photo or video in Recently deleted, and takes it off the frame. The second copy keeps its own. */
  function deleteOne(row, by) {
    const from = full(row.path);
    if (exists(from)) {
      const file = `${BIN}/${row.id}${path.extname(row.path).toLowerCase()}`;
      fs.mkdirSync(path.join(root(), BIN), { recursive: true });
      fs.renameSync(from, full(file));
      store.run("insert or replace into library_bin (id, folder, path, name, kind, bytes, modified, taken, added_at, added_by, focus, file, binned_at, binned_by, crop_of, crop) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        row.id, row.folder, row.path, row.name, row.kind, row.bytes, row.modified, row.taken, row.added_at, row.added_by, row.focus, file, Date.now(), by, row.crop_of, row.crop);
    }
    for (const f of store.all("select * from library where folder = 'frame' and source = ?", row.id)) {
      fs.rmSync(full(f.path), { force: true });
      store.run("delete from library where id = ?", f.id);
      previews.forget(f.id);
    }
    store.run("delete from library where id = ?", row.id);
  }
  /** Puts one back where it was, as kept, so it isn't asked about again. */
  function restoreOne(id) {
    const b = store.get("select * from library_bin where id = ?", String(id));
    if (!b || !exists(full(b.file))) throw new Problem(404, "That one has already gone for good.");
    const dir = path.dirname(full(b.path));
    fs.mkdirSync(dir, { recursive: true });
    const to = freeName(dir, path.basename(b.path));
    fs.renameSync(full(b.file), to);
    remember({ id: b.id, folder: b.folder, path: relative(to), name: b.name, kind: b.kind, bytes: b.bytes, modified: b.modified, taken: b.taken, addedAt: b.added_at, addedBy: b.added_by });
    store.run("update library set kept_at = ?, focus = ?, poster = 0, crop_of = ?, crop = ? where id = ?", Date.now(), b.focus, b.crop_of, b.crop, b.id);
    store.run("delete from library_bin where id = ?", b.id);
  }
  /** Deletes what's in Recently deleted for good: all of it, or what has had its 30 days. */
  async function emptyBin(before = Infinity) {
    let n = 0;
    let bytes = 0;
    for (const b of store.all("select id, file, bytes from library_bin where binned_at < ?", before === Infinity ? Number.MAX_SAFE_INTEGER : before)) {
      const ok = await fs.promises.rm(full(b.file), { force: true }).then(() => true, () => false);
      if (!ok) continue;
      store.run("delete from library_bin where id = ?", b.id);
      previews.forget(b.id);
      n += 1;
      bytes += b.bytes;
    }
    return { done: n, bytes };
  }
  /** The same thing to many photos. Says how many it did, and which it couldn't. */
  async function many(input, user) {
    needStill();
    const what = oneOf(input.do, "What to do", ["frame", "unframe", "move", "keep", "pass", "unsort", "delete"]);
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 || !input.ids.every((x) => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x))) throw new Problem(400, "Choose some photos first (up to 500 at a time).");
    const folder = what === "move" ? oneOf(input.folder, "Where it goes", ["work", "personal"]) : null;
    const album = what === "move" && input.album ? albumName(input.album) : null;
    const done = [];
    const missed = [];
    for (const id of new Set(input.ids)) {
      try {
        const row = get(id);
        if (row.folder === "frame") throw new Problem(400, "That one is the frame's own copy.");
        if (what === "frame") {
          if (row.kind === "video") throw new Problem(400, "The frame only shows photos, not videos.");
          await setFrame(id, true, user.name, true);
        } else if (what === "unframe") await setFrame(id, false, user.name, true);
        else if (what === "move") moveOne(row, folder, album);
        else if (what === "delete") deleteOne(row, user.name);
        else if (what === "unsort") store.run("update library set kept_at = null, passed_at = null where id = ?", id);
        else store.run(`update library set ${what === "keep" ? "kept_at" : "passed_at"} = ? where id = ?`, Date.now(), id);
        done.push(id);
      } catch (error) {
        if (!(error instanceof Problem)) console.error(`Photos (${what}):`, error.message);
        missed.push({ id, why: error instanceof Problem ? error.message : "That one is being used by something else. Try again in a minute." });
      }
    }
    if (["frame", "unframe", "delete"].includes(what)) onFrame();
    return { done, missed };
  }
  /** How a photo sits on the frame: which part to keep in view, and whether it fills the screen. Null puts it back to automatic. */
  function setFocus(id, input) {
    let row = get(id);
    if (row.folder === "frame" && row.source) row = store.get("select * from library where id = ?", row.source) || row;
    const part = (n) => { if (typeof n !== "number" || !(n >= 0 && n <= 100)) throw new Problem(400, "Pick a spot on the photo."); return Math.round(n); };
    store.run("update library set focus = ? where id = ?", input.fill === undefined ? null : JSON.stringify(input.fill ? { fill: true, x: part(input.x), y: part(input.y) } : { fill: false }), row.id);
    onFrame();
  }
  /* ---- Cropping for posts: always a new file, in an album for its shape. The photo it came from is never touched. ---- */
  const shapeOf = (input) => CROPS[oneOf(input.shape, "Which shape", Object.keys(CROPS))];
  const toCrop = (id) => {
    const row = get(id);
    if (row.folder === "frame") throw new Problem(400, "That one is the frame's own copy.");
    if (row.kind !== "photo") throw new Problem(400, "Only photos can be cropped for now, not videos.");
    return row;
  };
  /** A place to start from for each, and how much of it would be cut off. */
  async function suggestCrops(input) {
    needPlace();
    const { ratio } = shapeOf(input);
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 20) throw new Problem(400, "Choose some photos first (up to 20 at a time).");
    const items = [];
    for (const id of new Set(input.ids)) {
      try {
        const row = toCrop(id);
        const s = await previews.suggest(row, full(row.path), ratio);
        const f = row.focus ? JSON.parse(row.focus) : null;
        items.push({ id: row.id, shape: s.shape, x: f && f.fill ? f.x : s.x, y: f && f.fill ? f.y : s.y, zoom: 1, cut: Math.round((1 - Math.min(s.shape, ratio) / Math.max(s.shape, ratio)) * 100) });
      } catch (error) {
        if (!(error instanceof Problem)) throw error;
        items.push({ id: String(id), why: error.message });
      }
    }
    return { items };
  }
  async function cropOne(input, user) {
    needStill();
    const { ratio, album } = shapeOf(input);
    const n = (v, lo, hi) => { if (typeof v !== "number" || !(v >= lo && v <= hi)) throw new Problem(400, "Pick which part of the photo to keep."); return v; };
    const where = { x: n(input.x, 0, 100), y: n(input.y, 0, 100), zoom: n(input.zoom === undefined ? 1 : input.zoom, 1, 5) };
    const row = toCrop(input.id);
    if (!exists(full(row.path))) throw new Problem(404, "That photo isn't there any more.");
    if ((await roomAt(root())).free < SPARE) throw new Problem(507, "The drive your photos are on is nearly full.", "full");
    const data = await previews.crop(full(row.path), ratio, where, row.taken);
    needStill();
    // Cropping the same one again in the same shape takes the place of the last try, which goes to Recently deleted.
    const before = store.get(`select * from library where crop_of = ? and crop = ? and folder = ? and not ${"exists (select 1 from library f where f.folder = 'frame' and f.source = library.id)"} order by added_at desc`, row.id, input.shape, row.folder);
    const dir = before && exists(full(before.path)) ? path.dirname(full(before.path)) : dirFor(row.folder, album, row.taken);
    fs.mkdirSync(dir, { recursive: true });
    const part = path.join(root(), ".incoming", `${crypto.randomUUID()}.part`);
    await fs.promises.writeFile(part, data);
    fs.utimesSync(part, new Date(), new Date(row.taken));
    if (before && user.role === "admin") deleteOne(before, user.name);
    const to = freeName(dir, `${path.basename(row.name, path.extname(row.name))} ${input.shape}.jpg`);
    fs.renameSync(part, to);
    const id = remember({ id: crypto.randomUUID(), folder: row.folder, path: relative(to), name: path.basename(to), kind: "photo", bytes: data.length, modified: Math.round(fs.statSync(to).mtimeMs), taken: row.taken, addedBy: user.name });
    // It's been chosen already, so it isn't asked about when tidying up or picking for the frame.
    store.run("update library set crop_of = ?, crop = ?, kept_at = ?, passed_at = ? where id = ?", row.id, input.shape, Date.now(), Date.now(), id);
    return show(store.get(`select ${FROM} where l.id = ?`, id));
  }
  const FROM = `l.id, l.kind, l.taken, l.name, l.path, l.bytes, l.poster, l.focus, l.added_by as addedBy, exists (select 1 from library f where f.folder = 'frame' and f.source = l.id) as onFrame from library l`;
  const ON = "exists (select 1 from library f where f.folder = 'frame' and f.source = l.id)";
  const albumOf = (at) => { const p = at.split("/"); return p.length > 2 && !MONTH.test(p[1]) ? p[1] : null; };
  const show = ({ path: at, focus, ...r }) => ({ ...r, onFrame: Boolean(r.onFrame), poster: Boolean(r.poster), album: albumOf(at), focus: focus ? JSON.parse(focus) : null });
  const isScreen = "lower(l.name) like '%.png'";

  /** Takes a photo off the frame. If the frame's copy is the only one, it goes to Personal instead of being lost. */
  async function takeOff(f) {
    if (place() && thereAt(root())) {
      const source = f.source && store.get("select * from library where id = ?", f.source);
      // No source and never had one, or its file is missing. (One that was deleted with Windows on purpose stays deleted.)
      if (!f.source || (source && !exists(full(source.path)))) await keepInPersonal(f);
    }
    fs.rmSync(full(f.path), { force: true });
    store.run("delete from library where id = ?", f.id);
    previews.forget(f.id);
  }

  /* ---- Coming from a phone, a piece at a time ---- */
  const sending = new Map(); // key -> { part, folder, name, size, taken, frame, by, at }
  async function startSending(input, user) {
    needPlace();
    if (moving) throw new Problem(503, "The photos are moving to their new place just now. Try again when that's done.", "moving");
    const folder = oneOf(input.folder, "Where it goes", ["work", "personal"]);
    const name = safeName(text(input.name, "The photo's name", { max: 250 }));
    const kind = kindOf(name);
    if (!kind) throw new Problem(415, "That isn't a photo or video BooBooHome can keep.");
    const size = Number(input.size);
    if (!Number.isSafeInteger(size) || size < 1) throw new Problem(400, "That file is empty.");
    if (size > BIGGEST) throw new Problem(413, "That video is too big to send from here. Copy it to the server's folder with a computer.");
    const album = input.album ? albumName(input.album) : null;
    const taken = Number(input.taken) > 0 && Number(input.taken) < Date.now() + 86400000 ? Math.round(Number(input.taken)) : Date.now();
    const frame = input.frame === true && kind === "photo";
    const have = store.get("select id, path from library where folder = ? and bytes = ? and name = ? collate nocase", folder, size, name);
    if (have && exists(full(have.path)) && fs.statSync(full(have.path)).size === size) {
      if (frame) await setFrame(have.id, true, user.name);
      return { have: true, id: have.id };
    }
    room = await roomAt(root());
    if (room.free < size + SPARE) throw new Problem(507, "The drive your photos are on is nearly full.", "full");
    const key = crypto.createHash("sha256").update(JSON.stringify([user.id, folder, name, size, taken])).digest("hex").slice(0, 40);
    const part = path.join(root(), ".incoming", `${key}.part`);
    fs.mkdirSync(path.dirname(part), { recursive: true });
    let at = exists(part) ? fs.statSync(part).size : 0;
    if (at > size) {
      fs.rmSync(part);
      at = 0;
    }
    if (sending.size > 200) sending.delete(sending.keys().next().value);
    sending.set(key, { part, folder, album, name, size, taken, frame, by: user.name, user: user.id, finishing: null });
    return { key, at };
  }
  const sent = (key, user) => {
    const s = sending.get(String(key));
    if (!s || s.user !== user.id) throw new Problem(410, "Start that one again.", "start_again");
    return s;
  };
  function takePiece(key, at, data, user) {
    const s = sent(key, user);
    const now = exists(s.part) ? fs.statSync(s.part).size : 0;
    if (s.finishing || at !== now || at + data.length > s.size) return { at: now }; // the phone carries on from here
    fs.appendFileSync(s.part, data);
    return { at: now + data.length };
  }
  function finishSending(key, user) {
    const s = sent(key, user);
    s.finishing = s.finishing || finish(key, s).finally(() => sending.delete(String(key)));
    return s.finishing;
  }
  async function finish(key, s) {
    if (!exists(s.part) || fs.statSync(s.part).size !== s.size) throw new Problem(409, "Some of that one is missing. It will start again.", "start_again");
    const sha = await hashFile(s.part);
    // The same photo under another name is only kept once.
    const twin = await twinOf(sha, store.all("select * from library where folder = ? and bytes = ?", s.folder, s.size));
    if (twin) {
      fs.rmSync(s.part, { force: true });
      if (s.frame) await setFrame(twin, true, s.by);
      return { id: twin, have: true };
    }
    const taken = (await readHead(s.part).then(takenFrom).catch(() => null)) || s.taken;
    const dir = dirFor(s.folder, s.album, taken);
    fs.mkdirSync(dir, { recursive: true });
    fs.utimesSync(s.part, new Date(), new Date(taken));
    const to = freeName(dir, s.name);
    fs.renameSync(s.part, to);
    const id = remember({ id: crypto.randomUUID(), folder: s.folder, path: relative(to), name: s.name, kind: kindOf(s.name), bytes: s.size, modified: Math.round(fs.statSync(to).mtimeMs), taken, addedBy: s.by });
    if (s.frame) await setFrame(id, true, s.by);
    return { id };
  }

  /* ---- A new place, and the second copy ---- */
  /** Copies what isn't at `to` yet, checking each one. Never writes over anything: a changed file goes in beside the old one. */
  async function copyAll(from, to, progress, bin = false) {
    const list = [];
    for (const name of [...Object.values(FOLDERS), ...(bin ? [BIN] : [])]) for await (const at of walk(from, name)) list.push(at);
    progress.total = list.length;
    progress.done = 0;
    let copied = 0;
    for (const at of list) {
      if (closed) throw new Error("stopping");
      const source = path.join(from, ...at.split("/"));
      const stat = await fs.promises.stat(source).catch(() => null);
      progress.done += 1;
      if (!stat) continue;
      let target = path.join(to, ...at.split("/"));
      const same = (s) => s && s.size === stat.size && Math.abs(s.mtimeMs - stat.mtimeMs) <= 2100;
      const there = await fs.promises.stat(target).catch(() => null);
      if (same(there)) continue;
      if (there) {
        const end = path.extname(target);
        target = `${target.slice(0, -end.length)} (changed ${new Date(stat.mtimeMs).toISOString().slice(0, 16).replace(/[T:]/g, "-")})${end}`;
        if (same(await fs.promises.stat(target).catch(() => null))) continue;
      }
      if ((await roomAt(to)).free < stat.size + SPARE / 2) throw new Problem(507, "There isn't enough room on that drive.");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const part = path.join(to, ".incoming", `${crypto.randomUUID()}.part`);
      try {
        await fs.promises.copyFile(source, part);
        if ((await hashFile(part)) !== (await hashFile(source))) throw new Problem(500, `${path.basename(source)} didn't copy properly.`);
        await fs.promises.utimes(part, new Date(), stat.mtime);
        await fs.promises.rename(part, target);
      } finally {
        await fs.promises.rm(part, { force: true });
      }
      copied += 1;
    }
    return copied;
  }
  async function moveTo(to) {
    const from = root();
    moving = { to, done: 0, total: 0 };
    onState();
    try {
      if (!thereAt(to)) throw new Problem(503, "The new place isn't there. Check the drive is plugged in.");
      setUp(to);
      if (looking) await looking;
      if (thereAt(from)) while (await copyAll(from, to, moving, true)); // again until nothing new came in meanwhile
      else if (place()) throw new Problem(503, "The drive your photos are on now isn't there, so they can't be moved. Plug it in and BooBooHome will carry on.");
      store.setSetting("photo_place", { root: to, before: place() ? from : null });
      store.setSetting("photo_move_problem", null);
      if (!place().before) fs.rmSync(starting, { recursive: true, force: true });
    } catch (error) {
      if (!closed) store.setSetting("photo_move_problem", error instanceof Problem ? error.message : "The photos couldn't be moved. They're safe where they were.");
      if (!closed && !(error instanceof Problem)) console.error("Moving the photos failed:", error);
    }
    moving = null;
    if (closed) return;
    onState();
    await lookOnce();
  }
  async function copyNow() {
    const to = choices.copy;
    if (!to || copying || moving || !place()) return;
    copying = { done: 0, total: 0 };
    const last = store.setting("photo_copy") || {};
    try {
      if (!thereAt(root())) throw new Problem(503, "The drive your photos are on isn't there.");
      if (!thereAt(to)) throw new Problem(503, "The second copy's drive isn't there. Plug it in and it'll catch up.");
      setUp(to);
      const copied = await copyAll(root(), to, copying);
      store.setSetting("photo_copy", { root: to, at: Date.now(), day: today(), copied, photos: copying.total, problem: null });
    } catch (error) {
      if (!closed) store.setSetting("photo_copy", { ...(samePlace(last.root, to) ? last : { at: 0 }), root: to, day: today(), problem: error instanceof Problem ? error.message : "The second copy didn't finish. It will try again tonight." });
      if (!closed && !(error instanceof Problem)) console.error("The second copy failed:", error);
    }
    copying = null;
    if (!closed) onState();
  }
  /** What was chosen in the server's window. Only an administrator can write that file (installer/windows/tools.ps1). */
  let choseAt = 0;
  let triedMove = 0;
  async function readChoices() {
    if (!choicesFile || moving) return;
    const at = await fs.promises.stat(choicesFile).then((s) => s.mtimeMs, () => 0);
    if (at && at !== choseAt) {
      try {
        const c = JSON.parse((await fs.promises.readFile(choicesFile, "utf8")).replace(/^\uFEFF/, ""));
        choices = { main: typeof c.main === "string" && path.isAbsolute(c.main) ? c.main : null, copy: typeof c.copy === "string" && path.isAbsolute(c.copy) ? c.copy : null };
        choseAt = at;
        triedMove = 0;
      } catch {
        return; // half written; it will be read again
      }
    }
    if (choices.main && !(place() && samePlace(place().root, choices.main)) && Date.now() - triedMove > 10 * 60000) {
      triedMove = Date.now();
      await moveTo(choices.main);
    }
    const copy = store.setting("photo_copy") || {};
    if (choices.copy && (!samePlace(copy.root, choices.copy) || (copy.day !== today() && new Date().getHours() >= 2))) copyNow();
  }

  /* ---- Starting up ---- */
  setUp(starting);
  if (!thereAt(starting)) fs.writeFileSync(path.join(starting, MARK), "BooBooHome keeps photos here.\n");
  // Photos added before there were folders. The old files stay where they are, in case an update has to be undone.
  for (const p of store.all("select * from photos")) {
    const old = path.join(store.dataDir, "photos", `${p.id}.jpg`);
    if (exists(old)) {
      const to = freeName(path.join(root(), "Frame"), `Frame photo ${p.id.slice(0, 8)}.jpg`);
      fs.copyFileSync(old, to);
      const stat = fs.statSync(to);
      remember({ id: p.id, folder: "frame", path: relative(to), name: path.basename(to), kind: "photo", bytes: stat.size, modified: Math.round(stat.mtimeMs), taken: p.added_at, addedAt: p.added_at, addedBy: p.added_by });
    }
    store.run("delete from photos where id = ?", p.id);
  }
  const timers = [setInterval(lookOnce, LOOK_EVERY), setInterval(() => readChoices().catch((e) => console.error("Photo choices:", e.message)), 5000)];
  timers.forEach((t) => t.unref());

  return {
    CHUNK, look: lookOnce, readChoices, copyNow, startSending, takePiece, finishSending, setFrame, many, setFocus, suggestCrops, cropOne,
    frame: () => store.all(`select f.id, f.source, f.name, f.taken, f.added_at as addedAt, f.added_by as addedBy, coalesce(o.focus, f.focus) as focus
      from library f left join library o on o.id = f.source where f.folder = 'frame' and f.kind = 'photo' order by f.added_at desc, f.id`).map((f) => ({ ...f, focus: f.focus ? JSON.parse(f.focus) : null })),
    /** A photo straight to the frame, before a place has been chosen. */
    addToFrame(data, by) {
      const to = freeName(path.join(root(), "Frame"), `Frame photo ${today()}.jpg`);
      fs.writeFileSync(`${to}.part`, data);
      fs.renameSync(`${to}.part`, to);
      const stat = fs.statSync(to);
      const id = remember({ id: crypto.randomUUID(), folder: "frame", path: relative(to), name: path.basename(to), kind: "photo", bytes: stat.size, modified: Math.round(stat.mtimeMs), taken: Date.now(), addedBy: by });
      onFrame();
      return id;
    },
    async takeOff(id) {
      const f = get(id);
      if (f.folder !== "frame") throw new Problem(400, "That one isn't on the frame.");
      await takeOff(f);
      onFrame();
    },
    /** only: "photo", "video", "frame", "screens"; album: a folder's name; month: "2026-12", for only that month. */
    list(folder, before, { only = null, album = null, month: from = null } = {}) {
      oneOf(folder, "Which photos", ["work", "personal"]);
      const where = { photo: "l.kind = 'photo'", video: "l.kind = 'video'", frame: ON, screens: isScreen };
      if (only) oneOf(only, "Which ones", Object.keys(where));
      const inside = album ? `${FOLDERS[folder]}/${albumName(album)}/` : "";
      if (from && !MONTH.test(from)) throw new Problem(400, "Pick a month.");
      if (from && !before) before = `${new Date(+from.slice(0, 4), +from.slice(5, 7), 1).getTime()}_00000000-0000-0000-0000-000000000000`;
      const [taken, id] = /^\d+_[0-9a-f-]{36}$/.test(before || "") ? before.split("_") : [String(Number.MAX_SAFE_INTEGER), "~"];
      const since = from ? new Date(+from.slice(0, 4), +from.slice(5, 7) - 1, 1).getTime() : 0;
      const rows = store.all(
        `select ${FROM} where l.folder = ? and (l.taken < ? or (l.taken = ? and l.id < ?)) and (? = 0 or l.taken >= ?) and (? = '' or substr(l.path, 1, ?) = ? collate nocase) ${only ? `and ${where[only]}` : ""} order by l.taken desc, l.id desc limit ?`,
        folder, Number(taken), Number(taken), id, since, since, inside, inside.length, inside, PAGE + 1,
      );
      const items = rows.slice(0, PAGE).map(show);
      return { items, more: rows.length > PAGE ? `${items[PAGE - 1].taken}_${items[PAGE - 1].id}` : null };
    },
    /** The months and albums in a folder, with how many are in each, and how many haven't been sorted yet. */
    shape(folder) {
      oneOf(folder, "Which photos", ["work", "personal"]);
      passOnce();
      const live = livePairs(folder).filter((p) => p.video.live === 1);
      const months = new Map();
      const albums = new Map();
      let screens = 0;
      let unpicked = 0;
      for (const r of store.all(`select l.path, l.taken, l.kept_at, l.name, l.kind, l.passed_at, ${ON} as f from library l where l.folder = ? order by l.taken desc`, folder)) {
        const m = month(r.taken);
        const now = months.get(m) || { month: m, n: 0, left: 0 };
        now.n += 1;
        if (!r.kept_at) now.left += 1;
        months.set(m, now);
        const a = albumOf(r.path);
        if (a) albums.set(a, (albums.get(a) || 0) + 1);
        if (!r.kept_at && /\.png$/i.test(r.name)) screens += 1;
        if (r.kind === "photo" && !r.f && !r.passed_at && !/\.png$/i.test(r.name)) unpicked += 1;
      }
      return {
        months: [...months.values()], albums: [...albums].map(([name, n]) => ({ name, n })).sort((a, b) => a.name.localeCompare(b.name)), screens, unpicked,
        alike: alikeSets(folder).length, live: { n: live.length, bytes: live.reduce((n, p) => n + p.video.bytes, 0) }, looking: toLook(),
      };
    },
    /** The next few to go through. what: a month, "screens", "any", or "frame" (choosing for the kitchen screen). */
    next(folder, what) {
      oneOf(folder, "Which photos", ["work", "personal"]);
      const rows = what === "frame"
        ? store.all(`select ${FROM} where l.folder = ? and l.kind = 'photo' and l.passed_at is null and not ${isScreen} and not ${ON} order by l.taken desc, l.id desc limit 20`, folder)
        : MONTH.test(what || "")
          ? store.all(`select ${FROM} where l.folder = ? and l.kept_at is null and l.taken >= ? and l.taken < ? order by l.taken, l.id limit 20`, folder, new Date(+what.slice(0, 4), +what.slice(5, 7) - 1, 1).getTime(), new Date(+what.slice(0, 4), +what.slice(5, 7), 1).getTime())
          : store.all(`select ${FROM} where l.folder = ? and l.kept_at is null ${oneOf(what, "What to sort", ["any", "screens"]) === "screens" ? `and ${isScreen}` : ""} order by l.taken desc, l.id desc limit 20`, folder);
      return rows.map(show);
    },
    /** The first few sets of look-alikes, newest first, each oldest first. */
    async alike(folder, skip) {
      oneOf(folder, "Which photos", ["work", "personal"]);
      needPlace();
      const from = Math.max(0, Math.floor(Number(skip)) || 0);
      const all = alikeSets(folder);
      const sets = [];
      for (const set of all.slice(from, from + 10)) sets.push(await asSet(set));
      return { sets: sets.filter(Boolean), more: Math.max(0, all.length - from - 10), looking: toLook() };
    },
    /** Recently deleted, newest first. */
    bin: () => ({
      days: BIN_DAYS, ...store.get("select count(*) as n, coalesce(sum(bytes), 0) as bytes from library_bin"),
      items: store.all("select id, kind, name, bytes, taken, folder, binned_at as at from library_bin order by binned_at desc, id limit 300"),
    }),
    restore(ids) {
      needStill();
      if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new Problem(400, "Choose some first (up to 500 at a time).");
      const done = [];
      let why = null;
      for (const id of new Set(ids)) {
        try {
          restoreOne(id);
          done.push(id);
        } catch (error) {
          why = why || (error instanceof Problem ? error.message : "That one is being used by something else. Try again in a minute.");
        }
      }
      return { done, why };
    },
    emptyBin() {
      needStill();
      return emptyBin();
    },
    /** Puts the moving part of every Live Photo in a folder in Recently deleted. The photo itself is never touched, and has to be there. */
    async dropLive(folder, by) {
      oneOf(folder, "Which photos", ["work", "personal"]);
      needStill();
      let done = 0;
      let bytes = 0;
      let missed = 0;
      for (const { video, still } of livePairs(folder)) {
        if (video.live !== 1) continue;
        try {
          // The photo has to really be there, whole, before its video goes.
          const photo = await fs.promises.stat(full(still.path)).catch(() => null);
          if (!photo || photo.size !== still.bytes || !exists(full(video.path))) continue;
          needStill();
          const row = store.get("select * from library where id = ?", video.id);
          if (!row || row.path !== video.path) continue;
          deleteOne(row, by);
          done += 1;
          bytes += video.bytes;
        } catch (error) {
          if (error instanceof Problem) throw error;
          missed += 1; // busy just now; the rest still go
        }
      }
      return { done, bytes, missed };
    },
    /** Which of these a phone has picked are already here, by name and size. */
    have(input) {
      const folder = oneOf(input.folder, "Where it goes", ["work", "personal"]);
      if (!Array.isArray(input.files) || input.files.length > 5000) throw new Problem(400, "Pick fewer at a time.");
      return input.files.map((f) => Boolean(f && typeof f.name === "string" && Number.isSafeInteger(f.size) && store.get("select 1 as x from library where folder = ? and bytes = ? and name = ? collate nocase", folder, f.size, safeName(f.name))));
    },
    async setPoster(id, data) {
      const row = get(id);
      if (row.kind !== "video") throw new Problem(400, "Only videos need a picture.");
      if (row.poster) return;
      await previews.setPoster(id, data);
      store.run("update library set poster = 1 where id = ?", id);
    },
    /** A picture of it to show: "s" for the grid, "l" for a whole screen. Never holds where it was taken. */
    async preview(id, size, { frameOnly = false, bin = false } = {}) {
      const old = bin && store.get("select * from library_bin where id = ?", String(id));
      if (old && old.kind === "photo") return previews.get(old, full(old.file), size);
      const row = get(id);
      if (frameOnly && row.folder !== "frame") throw new Problem(404, "That photo isn't there any more.");
      if (row.kind !== "photo") {
        const poster = row.poster && (await previews.poster(id));
        if (poster) return poster;
        if (row.poster) store.run("update library set poster = 0 where id = ?", id);
        throw new Problem(404, "There's no picture of that video yet.");
      }
      return previews.get(row, full(row.path), size);
    },
    original(id) {
      const row = get(id);
      const file = full(row.path);
      if (row.folder === "frame" || !exists(file)) throw new Problem(404, "That photo isn't there just now.");
      return { file, name: path.basename(row.path), type: TYPES[path.extname(row.path).toLowerCase()], bytes: fs.statSync(file).size };
    },
    status() {
      const p = place();
      const n = Object.fromEntries(store.all("select folder, count(*) as n from library group by folder").map((r) => [r.folder, r.n]));
      const copy = store.setting("photo_copy");
      return {
        chosen: Boolean(p), root: p ? p.root : null, before: p ? p.before : null, problem: problem || store.setting("photo_move_problem"),
        room, low: Boolean(p && room && room.free < Math.max(20 * 1024 ** 3, room.total * 0.05)), counts: { work: n.work || 0, personal: n.personal || 0, frame: n.frame || 0 },
        moving: moving && { done: moving.done, total: moving.total },
        copy: choices.copy ? { root: choices.copy, at: (samePlace(copy && copy.root, choices.copy) && copy.at) || 0, problem: (samePlace(copy && copy.root, choices.copy) && copy.problem) || null, running: copying && { done: copying.done, total: copying.total } } : null,
      };
    },
    /** For phones: how it's going, without where things are on the server. */
    summary() {
      const s = this.status();
      return { chosen: s.chosen, counts: s.counts, problem: s.problem, low: s.low, moving: s.moving, copyProblem: s.copy ? s.copy.problem : null, hasCopy: Boolean(s.copy) };
    },
    settled: async () => { while (looking || copying || moving || passing) await new Promise((r) => setTimeout(r, 10)); },
    close() {
      closed = true;
      timers.forEach(clearInterval);
      previews.close();
    },
  };
}
module.exports = { makeLibrary, safeName, takenFrom, kindOf };
