"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Problem } = require("./util");

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_PHOTOS = 3000;

/** A JPEG without its hidden details (where and when it was taken, the camera). Throws if it isn't a JPEG. */
function cleanJpeg(data) {
  const bad = new Problem(400, "That file isn't a photo BooBooHome can read.");
  if (data.length < 100 || data[0] !== 0xff || data[1] !== 0xd8) throw bad;
  const keep = [data.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) throw bad;
    const marker = data[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) {
      keep.push(data.subarray(at));
      return Buffer.concat(keep);
    }
    const size = data.readUInt16BE(at + 2) + 2;
    if (size < 4 || at + size > data.length) throw bad;
    // APP1 to APP15 and comments hold the hidden details; APP2 (colour) and APP14 (Adobe) are needed to draw it.
    const hidden = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee);
    if (!hidden) keep.push(data.subarray(at, at + size));
    at += size;
  }
  throw bad;
}

function makePhotos(store) {
  const dir = path.join(store.dataDir, "photos");
  const file = (id) => path.join(dir, `${id}.jpg`);
  return {
    MAX_BYTES,
    list: () => store.all("select id, added_at as addedAt, added_by as addedBy from photos order by added_at desc, id"),
    add(data, name) {
      if (store.get("select count(*) as n from photos").n >= MAX_PHOTOS) throw new Problem(400, `There's room for ${MAX_PHOTOS} photos. Take some out first.`);
      const clean = cleanJpeg(data);
      const id = crypto.randomUUID();
      fs.writeFileSync(`${file(id)}.part`, clean);
      fs.renameSync(`${file(id)}.part`, file(id));
      store.run("insert into photos (id, added_at, added_by, bytes) values (?,?,?,?)", id, Date.now(), name, clean.length);
      return id;
    },
    path(id) {
      if (!store.get("select 1 as x from photos where id = ?", id)) throw new Problem(404, "That photo has been taken out.");
      return file(id);
    },
    remove(id) {
      const target = this.path(id);
      store.run("delete from photos where id = ?", id);
      fs.rmSync(target, { force: true });
    },
  };
}
module.exports = { makePhotos, cleanJpeg };
