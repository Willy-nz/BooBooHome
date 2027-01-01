"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { Problem } = require("./util");
const { cleanJpeg } = require("./photos");

/* Smaller pictures for screens, made once and kept. iPhone's HEIC photos go through heic-worker.js first. */
const SIZES = { s: [480, 74], l: [1920, 84], b: [48, 60] }; // b: a soft backdrop, for behind a photo that doesn't fill the screen
const BIGGEST = 250 * 1024 * 1024;
const TINY = 240;
/** The colour profile inside an iPhone's HEIC photo, which says how strong its colours are. Null when there isn't one. */
function heicColours(data) {
  const at = data.subarray(0, 1024 * 1024).indexOf("colrprof", 0, "latin1");
  if (at < 0 || at + 48 > data.length) return null;
  const size = data.readUInt32BE(at + 8);
  const icc = data.subarray(at + 8, at + 8 + size);
  return size > 128 && icc.length === size && icc.toString("latin1", 36, 40) === "acsp" ? Buffer.from(icc) : null;
}
/** Puts a colour profile in a JPEG as it is, without changing a single colour. */
function withColours(jpeg, icc) {
  if (!icc || icc.length > 65000) return jpeg;
  const head = Buffer.alloc(18);
  head.writeUInt16BE(0xffe2, 0);
  head.writeUInt16BE(icc.length + 16, 2);
  head.write("ICC_PROFILE\0", 4, "latin1");
  head[16] = head[17] = 1;
  return Buffer.concat([jpeg.subarray(0, 2), head, icc, jpeg.subarray(2)]);
}
/** Where a crop sits. x and y are how far along the spare room it is (0 to 100), and zoom how much closer than the biggest that fits. */
function cropBox(width, height, ratio, { x, y, zoom }) {
  const w = Math.max(1, Math.min(width, Math.round(Math.min(width, height * ratio) / zoom)));
  const h = Math.max(1, Math.min(height, Math.round(w / ratio)));
  return { left: Math.round((width - w) * x / 100), top: Math.round((height - h) * y / 100), width: w, height: h };
}
/** Whether two are the same picture, saved twice. No small part of one may differ: another name on the same order card is another picture. */
function samePicture(a, b) {
  if (Math.abs(a.shape / b.shape - 1) > 0.02) return false;
  const part = 8;
  for (let y = 0; y < TINY; y += part) for (let x = 0; x < TINY; x += part) {
    let off = 0;
    for (let j = y; j < y + part; j += 1) for (let i = (j * TINY + x) * 3, end = i + part * 3; i < end; i += 1) off += Math.abs(a.px[i] - b.px[i]);
    if (off / (part * part * 3) > 9) return false;
  }
  return true;
}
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
      const out = await picture.flatten({ background: "#ffffff" }).resize(side, side, { fit: "inside", withoutEnlargement: true }).blur(size === "b" ? 3 : false).toColourspace("srgb").jpeg({ quality, mozjpeg: false }).toBuffer();
      await fs.promises.writeFile(`${to}.part`, out);
      await fs.promises.rename(`${to}.part`, to);
      return out;
    } catch (error) {
      if (data.length < 6 * 1024 * 1024 && size !== "b") try { return cleanJpeg(data); } catch { /* not a JPEG either */ }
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
    /** A fingerprint of how a photo looks: 16 letters for its rough shape, then 64 for a closer one. Nearly the same for photos that look nearly the same. */
    async look(row, file) {
      const small = await this.get(row, file, "s");
      let out = "";
      for (const side of [8, 16]) {
        const grey = await tool()(small, { failOn: "none" }).greyscale().resize(side + 1, side, { fit: "fill" }).raw().toBuffer();
        for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 8) {
          let byte = 0;
          for (let i = x; i < x + 8; i += 1) byte = (byte << 1) | (grey[y * (side + 1) + i] > grey[y * (side + 1) + i + 1] ? 1 : 0);
          out += byte.toString(16).padStart(2, "0");
        }
      }
      return out;
    },
    /** The photo small and in full colour, cut up to compare bit by bit with another (samePicture). */
    async tiny(row, file) {
      const small = await this.get(row, file, "s");
      const { width, height } = await tool()(small, { failOn: "none" }).metadata();
      return { shape: width / height, px: await tool()(small, { failOn: "none" }).toColourspace("srgb").removeAlpha().resize(TINY, TINY, { fit: "fill" }).raw().toBuffer() };
    },
    /** How wide a photo is for its height, and a good place for a crop of this shape: what stands out most stays in. */
    async suggest(row, file, ratio) {
      const small = await this.get(row, file, "s");
      const { width, height } = await tool()(small, { failOn: "none" }).metadata();
      const box = cropBox(width, height, ratio, { x: 50, y: 50, zoom: 1 });
      const { info } = await tool()(small, { failOn: "none" }).resize(box.width, box.height, { fit: "cover", position: tool().strategy.attention }).raw().toBuffer({ resolveWithObject: true });
      const part = (off, room) => (room < 2 ? 50 : Math.max(0, Math.min(100, Math.round(Math.abs(off || 0) / room * 100))));
      return { shape: width / height, x: part(info.cropOffsetLeft, width - box.width), y: part(info.cropOffsetTop, height - box.height) };
    },
    /** Cuts a photo at full size into a new JPEG. The colours stay exactly as they were; where it was taken is left out. */
    crop: (file, ratio, where, taken) => later(async () => {
      if ((await fs.promises.stat(file)).size > BIGGEST) throw new Problem(413, "That photo is too big to crop here.");
      const data = await fs.promises.readFile(file);
      try {
        const heic = data.toString("latin1", 4, 8) === "ftyp" && !/avi[fs]/.test(data.toString("latin1", 8, 12));
        let picture, width, height, icc;
        if (heic) {
          const raw = await openHeic(data);
          ({ width, height } = raw);
          icc = heicColours(data);
          picture = tool()(Buffer.from(raw.data), { raw: { width, height, channels: 4 } });
        } else {
          const about = await tool()(data, { failOn: "none" }).metadata();
          const turned = about.orientation >= 5;
          width = turned ? about.height : about.width;
          height = turned ? about.width : about.height;
          icc = about.space === "srgb" && about.channels >= 3 ? about.icc || null : null;
          picture = tool()(data, { failOn: "none", ignoreIcc: Boolean(icc) }).rotate();
        }
        const d = new Date(taken);
        const two = (n) => String(n).padStart(2, "0");
        const when = `${d.getFullYear()}:${two(d.getMonth() + 1)}:${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
        const out = await picture.extract(cropBox(width, height, ratio, where)).flatten({ background: "#ffffff" }).toColourspace("srgb").withExif({ IFD2: { DateTimeOriginal: when } }).jpeg({ quality: 93, chromaSubsampling: "4:4:4" }).toBuffer();
        return withColours(out, icc);
      } catch (error) {
        if (error instanceof Problem) throw error;
        throw new Problem(415, "That one can't be cropped here. It's safe just as it was.");
      }
    }),
    /** A video's picture, made by a phone from the video itself. */
    async setPoster(id, data) {
      const out = await tool()(data, { failOn: "error", limitInputPixels: 20e6 }).flatten({ background: "#000000" }).resize(960, 960, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer().catch(() => null);
      if (!out) throw new Problem(415, "That picture couldn't be read.");
      await fs.promises.writeFile(path.join(dir, `${id}-poster.jpg`), out);
    },
    poster: (id) => fs.promises.readFile(path.join(dir, `${id}-poster.jpg`)).catch(() => null),
    forget(id) {
      fs.promises.readdir(dir).then((all) => Promise.all(all.filter((f) => f.startsWith(id)).map((f) => fs.promises.rm(path.join(dir, f), { force: true })))).catch(() => {});
    },
    close: () => worker && worker.terminate(),
  };
}
module.exports = { makePreviews, samePicture, heicColours, withColours };
