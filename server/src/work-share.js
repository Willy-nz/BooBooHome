"use strict";
const crypto = require("node:crypto");
const { Problem, sha256, Limiter } = require("./util");

/*
 * The Work folder for Tohyee (docs/PHOTOS.md). Tohyee's server asks with a key an admin made here, and can only look: at what's in
 * Work, never Personal or the kitchen screen's. Each request looks up the photo's folder again, so one moved out of Work stops
 * showing at once. Only the key's SHA-256 is kept, and there is one key at a time. The same key opens the fridge and groceries for
 * the family's AI (kitchen-ai.js), but only while an admin has that turned on.
 */
const KEY = /^Bearer (booboo_work_[A-Za-z0-9_-]{43})$/;

function makeWorkShare(store, { library }) {
  const wrong = new Limiter(30, 60000);
  const busy = new Limiter(1200, 60000); // a page of pictures, and a video read in many pieces
  const kept = () => store.setting("work_share"); // { hash, by, at, used, kitchen }

  function check(header, address) {
    if (wrong.spent(address)) throw new Problem(429, "Too many tries. Wait a minute.");
    const key = (KEY.exec(header || "") || [])[1];
    const share = kept();
    if (!key || !share || !crypto.timingSafeEqual(Buffer.from(sha256(key)), Buffer.from(share.hash))) {
      wrong.take(address);
      throw new Problem(401, "BooBooHome didn't accept that key.", "wrong_key");
    }
    if (!busy.take(share.hash)) throw new Problem(429, "Too many at once. Wait a minute.");
    if (Date.now() - (share.used || 0) > 60000) store.setSetting("work_share", { ...share, used: Date.now() });
  }

  return {
    status() {
      const s = kept();
      return s ? { on: true, by: s.by, at: s.at, used: s.used || null, kitchen: Boolean(s.kitchen) } : { on: false, kitchen: false };
    },
    /** Makes a key, shown once. Any key from before stops. */
    start(by, { kitchen = Boolean((kept() || {}).kitchen) } = {}) {
      if (!kitchen && !library.summary().chosen) throw new Problem(409, "First, choose where photos go: on the server, open BooBooHome's window, then Photos.", "no_place");
      const key = `booboo_work_${crypto.randomBytes(32).toString("base64url")}`;
      store.setSetting("work_share", { hash: sha256(key), by, at: Date.now(), used: null, kitchen });
      return { key };
    },
    /** Turns the fridge on or off for the key there is. */
    setKitchen(on) {
      const s = kept();
      if (!s) throw new Problem(409, "Make a key first.");
      store.setSetting("work_share", { ...s, kitchen: on === true });
    },
    kitchenOnly() {
      if (!kept().kitchen) throw new Problem(403, "The fridge isn't shared. In BooBooHome, open More, then Your AI and the fridge.", "kitchen_off");
    },
    stop: () => store.setSetting("work_share", null),
    check,
    list(before) {
      if (!library.summary().chosen) return { items: [], more: null, problem: "BooBooHome doesn't keep photos yet." };
      const { items, more } = library.list("work", before);
      return { items: items.map((x) => ({ id: x.id, kind: x.kind, name: x.name, taken: x.taken, bytes: x.bytes, picture: x.kind === "photo" || Boolean(x.poster) })), more, problem: library.summary().problem || null };
    },
    /** Throws unless it's in Work now. The same words either way, so nothing is said about what else is here. */
    only(id) {
      const row = store.get("select folder from library where id = ?", String(id));
      if (!row || row.folder !== "work") throw new Problem(404, "That isn't in the Work folder any more.");
    },
  };
}
module.exports = { makeWorkShare };
