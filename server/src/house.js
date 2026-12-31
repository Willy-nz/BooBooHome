"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { cleanJpeg } = require("./photos");
const { Problem } = require("./util");

const SCENES = ["sunny", "sunset", "night", "cloudy", "rainy", "stormy"];
const WET_NIGHT = "rainynight"; // the only one a set can go without: until there is one, a wet night shows the ordinary night
const ICONS = ["180", "192", "512"];
const MAX_FILE = 8 * 1024 * 1024;
const MAX_ONE = 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The family's own house on Home, one picture for each sort of weather, and optionally the app's icon.
 * They're kept with the family's data on this server and never in this repository, which is public: an admin adds them
 * as one file (JSON, each picture in base64), and can swap any one of them for another picture. Without them Home shows a plain sky.
 */
function makeHouse(store) {
  const dir = path.join(store.dataDir, "house");
  const fresh = path.join(store.dataDir, "house-new");
  const bad = () => new Problem(400, "That isn't a BooBooHome house pictures file.");
  const has = () => Number(store.setting("house_at")) || null;

  function picture(input) {
    if (typeof input !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) throw bad();
    const body = Buffer.from(input, "base64");
    if (body.length > MAX_ONE) throw new Problem(413, "One of those pictures is too big.");
    return body;
  }
  return {
    MAX_FILE,
    at: has,
    /** Swaps in a whole new set, or changes nothing. */
    save(data) {
      let given;
      try {
        given = JSON.parse(data.toString("utf8"));
      } catch {
        throw bad();
      }
      if (!given || given.booboohome !== "house-pictures" || !given.scenes) throw bad();
      const files = SCENES.map((name) => [`${name}.jpg`, cleanJpeg(picture(given.scenes[name]))]);
      if (given.scenes[WET_NIGHT]) files.push([`${WET_NIGHT}.jpg`, cleanJpeg(picture(given.scenes[WET_NIGHT]))]);
      else if (has() && fs.existsSync(path.join(dir, `${WET_NIGHT}.jpg`))) files.push([`${WET_NIGHT}.jpg`, fs.readFileSync(path.join(dir, `${WET_NIGHT}.jpg`))]);
      if (given.icons) {
        for (const size of ICONS) {
          const body = picture(given.icons[size]);
          if (!body.subarray(0, 8).equals(PNG)) throw bad();
          files.push([`icon-${size}.png`, body]);
        }
      }
      fs.rmSync(fresh, { recursive: true, force: true });
      fs.mkdirSync(fresh);
      for (const [name, body] of files) fs.writeFileSync(path.join(fresh, name), body);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(fresh, dir);
      store.setSetting("house_at", Date.now());
    },
    /** Swaps one picture, from any ordinary photo or drawing. */
    async swap(name, data) {
      if (!SCENES.includes(name) && name !== WET_NIGHT) throw new Problem(400, "Which picture is it?");
      if (!has()) throw new Problem(409, "Add the whole set of house pictures first.");
      const out = await require("sharp")(data, { failOn: "error", limitInputPixels: 80e6 }).rotate().flatten({ background: "#ffffff" }).resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer().catch(() => null);
      if (!out) throw new Problem(415, "That picture couldn't be read. Try another.");
      if (!has()) throw new Problem(409, "Add the whole set of house pictures first.");
      fs.writeFileSync(path.join(dir, `${name}.new`), out);
      fs.renameSync(path.join(dir, `${name}.new`), path.join(dir, `${name}.jpg`));
      store.setSetting("house_at", Math.max(Date.now(), has() + 1));
    },
    remove() {
      store.setSetting("house_at", null);
      fs.rmSync(dir, { recursive: true, force: true });
    },
    /** One file's contents, or null. The name comes from a fixed list, never straight from an address. */
    read(name) {
      if (!has()) return null;
      try {
        return fs.readFileSync(path.join(dir, name));
      } catch {
        return name === `${WET_NIGHT}.jpg` ? this.read("night.jpg") : null;
      }
    },
  };
}

module.exports = { makeHouse, SCENES };
