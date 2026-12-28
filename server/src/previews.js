"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { Problem } = require("./util");
const { cleanJpeg } = require("./photos");

/* Smaller pictures for screens, made once and kept. iPhone's HEIC photos go through heic-worker.js first. */
const SIZES = { s: [480, 74], l: [1920, 84] };
const BIGGEST = 250 * 1024 * 1024;
let sharp = null;
function tool() {
  if (!sharp) {
    sharp = require("sharp");
    sharp.cache(false);
    sharp.concurrency(2);
  }
  return sharp;
}

function makePreviews(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const making = new Map();
  const queue = [];
  let busy = 0;
  let worker = null;
  let idle = null;
  let turn = 0;

  function next() {
    while (busy < 2 && queue.length) {
      const job = queue.pop(); // the newest first: that's the part of the page someone is looking at
      busy += 1;
      job().finally(() => {
        busy -= 1;
        next();
      });
    }
  }
  const later = (work) => new Promise((done, fail) => { queue.push(() => work().then(done, fail)); next(); });

  function openHeic(data) {
    return new Promise((done, fail) => {
      clearTimeout(idle);
      if (!worker) {
        worker = new Worker(path.join(__dirname, "heic-worker.js"), { resourceLimits: { maxOldGenerationSizeMb: 1024 } });
        worker.unref();
        const w = worker;
        w.on("exit", () => { if (worker === w) worker = null; });
        w.on("error", () => {});
        w.setMaxListeners(20);
      }
      const w = worker;
      const id = (turn += 1);
      const finish = (work) => {
        w.off("message", heard);
        w.off("exit", died);
        idle = setTimeout(() => worker && worker.terminate(), 60000);
        idle.unref();
        work();
      };
      const heard = (m) => { if (m.id === id) finish(() => (m.error ? fail(new Error(m.error)) : done(m))); };
      const died = () => finish(() => fail(new Error("the HEIC reader stopped")));
      w.on("message", heard);
      w.on("exit", died);
      w.postMessage({ id, data });
    });
  }

  async function make(file, to, size) {
    const [side, quality] = SIZES[size];
    if ((await fs.promises.stat(file)).size > BIGGEST) throw new Error("too big");
    const data = await fs.promises.readFile(file);
    let picture;
    try {
      const heic = data.toString("latin1", 4, 8) === "ftyp" && !/avi[fs]/.test(data.toString("latin1", 8, 12));
      if (heic) {
        const raw = await openHeic(data);
        picture = tool()(Buffer.from(raw.data), { raw: { width: raw.width, height: raw.height, channels: 4 } });
      } else picture = tool()(data, { failOn: "none" }).rotate();
      const out = await picture.flatten({ background: "#ffffff" }).resize(side, side, { fit: "inside", withoutEnlargement: true }).toColourspace("srgb").jpeg({ quality, mozjpeg: false }).toBuffer();
      await fs.promises.writeFile(`${to}.part`, out);
      await fs.promises.rename(`${to}.part`, to);
      return out;
    } catch (error) {
      if (data.length < 6 * 1024 * 1024) try { return cleanJpeg(data); } catch { /* not a JPEG either */ }
      throw error;
    }
  }
  return {
    async get(row, file, size) {
      const to = path.join(dir, `${row.id}-${row.modified.toString(36)}-${size}.jpg`);
      try {
        return await fs.promises.readFile(to);
      } catch {
        /* not made yet */
      }
      if (!making.has(to)) making.set(to, later(() => make(file, to, size)).finally(() => making.delete(to)));
      try {
        return await making.get(to);
      } catch (error) {
        throw new Problem(error.code === "ENOENT" ? 404 : 415, "BooBooHome can't show that one here, but it's safe in its folder.");
      }
    },
    forget(id) {
      fs.promises.readdir(dir).then((all) => Promise.all(all.filter((f) => f.startsWith(id)).map((f) => fs.promises.rm(path.join(dir, f), { force: true })))).catch(() => {});
    },
    close: () => worker && worker.terminate(),
  };
}
module.exports = { makePreviews };
