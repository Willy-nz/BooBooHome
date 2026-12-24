"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

/*
 * The photos people picked. Each is kept as it came, with a smaller copy the
 * phone made for the screen. Removing one moves it to photos/removed: nothing
 * is deleted from the disk here.
 */
const TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

function kindOf(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.length > 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function openPhotos(folder) {
  const index = path.join(folder, "photos.json");
  let queue = Promise.resolve();
  /** One change at a time, so two phones adding at once both count. */
  const inTurn = (work) => {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  };
  async function read() {
    try {
      return JSON.parse(await fs.readFile(index, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error; // A damaged list stops here rather than being replaced by an empty one.
    }
  }
  async function write(list) {
    await fs.writeFile(`${index}.new`, JSON.stringify(list, null, 1));
    await fs.rename(`${index}.new`, index);
  }
  const find = (list, id) => {
    const photo = list.find((entry) => entry.id === id);
    if (!photo) throw new Problem(404, "That photo isn't there any more.");
    return photo;
  };
  const albumName = (input) => {
    const album = String(input === undefined || input === null ? "" : input).trim();
    if (album.length > 60) throw new Problem(400, "An album's name can be up to 60 characters.");
    return album;
  };
  return {
    list: read,
    add: (bytes, album) =>
      inTurn(async () => {
        const kind = kindOf(bytes);
        if (!kind) throw new Problem(400, "Only JPEG, PNG and WebP photos can be added.");
        const name = albumName(album);
        const list = await read();
        const print = crypto.createHash("sha256").update(bytes).digest("hex");
        const same = list.find((entry) => entry.print === print);
        if (same) return same; // The same photo picked twice is kept once.
        const photo = { id: crypto.randomBytes(12).toString("hex"), kind, print, album: name, onScreen: true, screenKind: null, addedAt: new Date().toISOString() };
        await fs.mkdir(folder, { recursive: true });
        await fs.writeFile(path.join(folder, `${photo.id}.${kind}`), bytes);
        await write([photo, ...list]);
        return photo;
      }),
    addScreenCopy: (id, bytes) =>
      inTurn(async () => {
        const kind = kindOf(bytes);
        if (!kind) throw new Problem(400, "The screen copy isn't a photo.");
        const list = await read();
        const photo = find(list, id);
        await fs.writeFile(path.join(folder, `${photo.id}-screen.${kind}`), bytes);
        photo.screenKind = kind;
        await write(list);
        return photo;
      }),
    change: (id, input) =>
      inTurn(async () => {
        const list = await read();
        const photo = find(list, id);
        if (input.album !== undefined) photo.album = albumName(input.album);
        if (typeof input.onScreen === "boolean") photo.onScreen = input.onScreen;
        await write(list);
        return photo;
      }),
    remove: (id) =>
      inTurn(async () => {
        const list = await read();
        const photo = find(list, id);
        const removed = path.join(folder, "removed");
        await fs.mkdir(removed, { recursive: true });
        for (const name of [`${photo.id}.${photo.kind}`, ...(photo.screenKind ? [`${photo.id}-screen.${photo.screenKind}`] : [])]) await fs.rename(path.join(folder, name), path.join(removed, name));
        await write(list.filter((entry) => entry !== photo));
      }),
    async file(id, size) {
      const photo = find(await read(), id);
      const small = size === "screen" && photo.screenKind;
      return { type: TYPES[small ? photo.screenKind : photo.kind], bytes: await fs.readFile(path.join(folder, small ? `${photo.id}-screen.${photo.screenKind}` : `${photo.id}.${photo.kind}`)) };
    },
  };
}

module.exports = { openPhotos, Problem };
