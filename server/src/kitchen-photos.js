"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Problem, oneOf } = require("./util");
const { PLACES, BINS } = require("./stock");

/*
 * Photos of the fridge, freezers and pantry, waiting for the family's AI to look at (kitchen-ai.js). Someone takes them on the Fridge
 * page for just this, so they're kept apart from the photo library: the AI can see these and never those. Each is made smaller, which
 * also leaves out where it was taken, and goes a day
 * after the AI has finished with it, or after two weeks. The AI can only say it has finished: it can't delete one.
 */
const MOST = 30;
const KEEP = 14 * 86400000;
const KEEP_LOOKED = 86400000;
const ID = /^[0-9a-f]{24}$/;

function makeKitchenPhotos(store) {
  const dir = path.join(store.dataDir, "kitchen-photos");
  fs.mkdirSync(dir, { recursive: true });
  const file = (id) => path.join(dir, `${id}.jpg`);
  const drop = (ids) => {
    for (const id of ids) {
      store.run("delete from kitchen_photos where id = ?", id);
      fs.rmSync(file(id), { force: true });
    }
  };
  const get = (id) => {
    const p = ID.test(String(id)) && store.get("select * from kitchen_photos where id = ?", String(id));
    if (!p) throw new Problem(404, "That photo has already gone.");
    return p;
  };
  return {
    all() {
      drop(store.all("select id from kitchen_photos where created_at < ? or looked_at < ?", Date.now() - KEEP, Date.now() - KEEP_LOOKED).map((p) => p.id));
      return store.all("select * from kitchen_photos order by created_at, rowid").map((p) => ({ id: p.id, place: p.place, bin: p.bin, at: p.created_at, by: p.added_by, looked: Boolean(p.looked_at) }));
    },
    async add(data, { place, bin, by }) {
      const where = place ? oneOf(place, "Where it is", PLACES) : null;
      const which = where === "bar" && bin ? Number(oneOf(String(bin), "Which bin", BINS.map(String))) : null;
      const full = () => { if (store.get("select count(*) as n from kitchen_photos where looked_at is null").n >= MOST) throw new Problem(409, "There are plenty waiting already. Ask your AI to look at those first."); };
      full();
      const out = await require("sharp")(data, { failOn: "error", limitInputPixels: 80e6 }).rotate().flatten({ background: "#ffffff" }).resize(2400, 2400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer().catch(() => null);
      if (!out) throw new Problem(415, "That photo couldn't be read. Try another.");
      full();
      const id = crypto.randomBytes(12).toString("hex");
      fs.writeFileSync(file(id), out);
      store.run("insert into kitchen_photos (id, place, bin, added_by, created_at) values (?,?,?,?,?)", id, where, which, by, Date.now());
      return { id };
    },
    read: (id) => fs.promises.readFile(file(get(id).id)).catch(() => { throw new Problem(404, "That photo has already gone."); }),
    remove(id) {
      drop([get(id).id]);
      return { ok: true };
    },
    /** The AI has finished with these. How many it was. */
    looked: (ids) => ids.reduce((n, id) => n + Number(store.run("update kitchen_photos set looked_at = ? where id = ? and looked_at is null", Date.now(), String(id)).changes), 0),
  };
}
module.exports = { makeKitchenPhotos };
