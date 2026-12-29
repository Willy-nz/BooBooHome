"use strict";
const dns = require("node:dns");
const fs = require("node:fs");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const { Problem, addDays, date, oneOf, text, today } = require("./util");

/* Meals, a week at a time: favourites with a photo, what's planned on which day, and what can be made ahead on a Monday. */
const SLOTS = ["breakfast", "lunch", "snack", "dinner"];
const MOST = 4 * 1024 * 1024;
const lines = (value) => String(value || "").split("\n").map((x) => x.trim()).filter(Boolean);

/** Addresses on the home network, this computer or anywhere else that isn't the public internet. */
function isPrivate(address) {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (v4) {
    const [a, b] = v4[1].split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
  }
  return !/^2[0-9a-f]{3}:/i.test(address) || /^2002:|^2001:0?:/i.test(address);
}
/** Fetches a public https page or picture. The name is looked up once and that very address is used, so it can't be pointed inside the house. */
function fetchPublic(address, want, hops = 0) {
  return new Promise((done, fail) => {
    let url;
    try { url = new URL(address); } catch { return fail(new Problem(400, "That isn't a web address.")); }
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username || net.isIP(url.hostname.replace(/[[\]]/g, ""))) return fail(new Problem(400, "That isn't a web page BooBooHome can read."));
    const away = () => new Problem(502, "Couldn't open that page. You can type the recipe in instead.");
    const lookup = (host, options, back) => dns.lookup(host, { all: true, family: options.family || 0 }, (error, list) => {
      if (error || !list.length || list.some((x) => isPrivate(x.address))) return back(error || new Error("not public"));
      return options.all ? back(null, list) : back(null, list[0].address, list[0].family);
    });
    const request = https.get(url, { lookup, timeout: 12000, headers: { "user-agent": "Mozilla/5.0 (compatible; BooBooHome recipe reader)", accept: want === "picture" ? "image/*" : "text/html", "accept-encoding": "identity" } }, (response) => {
      const { statusCode, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location && hops < 4) {
        response.destroy();
        let next;
        try { next = new URL(headers.location, url).href; } catch { return fail(away()); }
        return fetchPublic(next, want, hops + 1).then(done, fail);
      }
      if (statusCode !== 200 || !String(headers["content-type"] || "").startsWith(want === "picture" ? "image/" : "text/html")) { response.destroy(); return fail(away()); }
      const parts = [];
      let size = 0;
      response.on("data", (p) => { size += p.length; if (size > MOST) { response.destroy(); fail(away()); } else parts.push(p); });
      response.on("end", () => done({ url: url.href, body: Buffer.concat(parts) }));
      response.on("error", () => fail(away()));
      return undefined;
    });
    const late = setTimeout(() => request.destroy(new Error("slow")), 25000);
    request.on("close", () => clearTimeout(late));
    request.on("timeout", () => request.destroy(new Error("slow")));
    request.on("error", () => fail(away()));
    return undefined;
  });
}
const plain = (value) => String(value || "").replace(/<[^>]*>/g, " ").replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos|nbsp|frac12|frac14|frac34|deg));/gi, (_, d, x, n) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, d ? +d : parseInt(x, 16))) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", frac12: "½", frac14: "¼", frac34: "¾", deg: "°" }[n.toLowerCase()])).replace(/\s+/g, " ").replace(/ ([.,;:!?)])/g, "$1").trim();
/** The recipe a web page describes about itself (schema.org/Recipe), which most recipe sites do. */
function readRecipe(html) {
  const all = [];
  const collect = (x, deep = 0) => {
    if (!x || typeof x !== "object" || deep > 6) return;
    if (Array.isArray(x)) return void x.forEach((y) => collect(y, deep + 1));
    if ([].concat(x["@type"] || []).includes("Recipe")) all.push(x);
    if (x["@graph"]) collect(x["@graph"], deep + 1);
    if (x.mainEntity) collect(x.mainEntity, deep + 1);
  };
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) try { collect(JSON.parse(m[1].trim())); } catch { /* not readable; try the next */ }
  const meta = (name) => { const tag = (html.match(/<meta\s[^>]*>/gi) || []).find((t) => new RegExp(`(property|name)=["']${name}["']`, "i").test(t)); const c = tag && /content=("([^"]*)"|'([^']*)')/i.exec(tag); return c ? plain(c[2] || c[3]) : ""; };
  const r = all[0];
  const picture = (x) => (typeof x === "string" ? x : Array.isArray(x) ? picture(x[0]) : x && typeof x === "object" ? picture(x.url || x.contentUrl) : "");
  const steps = (x) => (typeof x === "string" ? x.split(/\n|<\/?(?:p|li|br)[^>]*>/i).map(plain) : Array.isArray(x) ? x.flatMap(steps) : x && typeof x === "object" ? (x.itemListElement ? steps(x.itemListElement) : [plain(x.text || x.name)]) : []).filter(Boolean);
  const time = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec((r && (r.totalTime || r.cookTime)) || "");
  return {
    full: Boolean(r), name: plain((r && r.name) || meta("og:title")).slice(0, 120), picture: (r && picture(r.image)) || meta("og:image"),
    ingredients: r ? [].concat(r.recipeIngredient || r.ingredients || []).map(plain).filter(Boolean).slice(0, 80) : [],
    steps: r ? steps(r.recipeInstructions).slice(0, 60) : [], minutes: time ? (+time[1] || 0) * 1440 + (+time[2] || 0) * 60 + (+time[3] || 0) || null : null,
  };
}

function makeMeals(store, { lists, fetchPage = fetchPublic }) {
  const dir = path.join(store.dataDir, "meals");
  fs.mkdirSync(dir, { recursive: true });
  const file = (id) => path.join(dir, `${Number(id)}.jpg`);
  const get = (id) => {
    const m = store.get("select * from meals where id = ?", Number(id) || 0);
    if (!m) throw new Problem(404, "That meal has already gone.");
    return m;
  };
  const show = (m) => ({ id: m.id, name: m.name, ingredients: lines(m.ingredients), steps: lines(m.steps), ahead: lines(m.ahead), link: m.link, minutes: m.minutes, loved: Boolean(m.loved), picture: m.picture });
  function read(b, was = {}) {
    const has = (k) => Object.hasOwn(b, k);
    const long = (k, word) => (has(k) ? lines(text(Array.isArray(b[k]) ? b[k].join("\n") : b[k], word, { max: 12000, optional: true })).join("\n") : was[k] || "");
    let link = has("link") ? text(b.link, "The link", { max: 1000, optional: true }) : was.link ?? null;
    if (link && !/^https?:\/\/[^\s]+$/i.test(link)) throw new Problem(400, "The link should start with https://");
    const minutes = has("minutes") ? (b.minutes ? Number(b.minutes) : null) : was.minutes ?? null;
    if (minutes !== null && !(Number.isInteger(minutes) && minutes > 0 && minutes < 5000)) throw new Problem(400, "How long should be in minutes.");
    return { name: has("name") || !was.id ? text(b.name, "The meal's name", { max: 120 }) : was.name, ingredients: long("ingredients", "Ingredients"), steps: long("steps", "Steps"), ahead: long("ahead", "What to do ahead"), link, minutes, loved: has("loved") ? (b.loved === true ? 1 : 0) : was.loved || 0 };
  }
  async function setPicture(id, data) {
    const m = get(id);
    const out = await require("sharp")(data, { failOn: "error", limitInputPixels: 80e6 }).rotate().flatten({ background: "#ffffff" }).resize(900, 900, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer().catch(() => null);
    if (!out) throw new Problem(415, "That photo couldn't be read. Try another.");
    await fs.promises.writeFile(file(m.id), out);
    store.run("update meals set picture = picture + 1 where id = ?", m.id);
  }
  const cell = (b) => [date(b.date, "The day"), oneOf(b.slot || "dinner", "Which meal", SLOTS)];
  const plan = (from, to) => store.all("select date, slot, meal_id as meal, words, shopped from meal_plan where date >= ? and date <= ? order by date", from, to).map((p) => ({ ...p, shopped: Boolean(p.shopped) }));
  function put(d, slot, meal, words, shopped = 0) {
    store.run("insert into meal_plan (date, slot, meal_id, words, shopped) values (?,?,?,?,?) on conflict (date, slot) do update set meal_id = excluded.meal_id, words = excluded.words, shopped = excluded.shopped", d, slot, meal, words, shopped);
  }

  return {
    all: () => ({ meals: store.all("select * from meals order by loved desc, name collate nocase").map(show), plan: plan(addDays(today(), -7), addDays(today(), 35)) }),
    add(b) {
      const m = read(b);
      const id = Number(store.run("insert into meals (name, ingredients, steps, ahead, link, minutes, loved, created_at) values (?,?,?,?,?,?,?,?)", m.name, m.ingredients, m.steps, m.ahead, m.link, m.minutes, m.loved, Date.now()).lastInsertRowid);
      return { id };
    },
    change(id, b) {
      const m = read(b, get(id));
      store.run("update meals set name = ?, ingredients = ?, steps = ?, ahead = ?, link = ?, minutes = ?, loved = ? where id = ?", m.name, m.ingredients, m.steps, m.ahead, m.link, m.minutes, m.loved, Number(id));
      return { ok: true };
    },
    remove(id) {
      store.run("delete from meals where id = ?", get(id).id);
      fs.rmSync(file(id), { force: true });
      return { ok: true };
    },
    setPicture,
    picture: (id) => fs.promises.readFile(file(id)).catch(() => { throw new Problem(404, "There's no photo of that one."); }),
    /** Reads a recipe from a link. A page without one (such as a social post) still gives its name and picture. */
    async fromLink(b) {
      const link = text(b.link, "The link", { max: 1000 });
      const page = await fetchPage(link, "page");
      const r = readRecipe(page.body.toString("utf8"));
      if (!r.name) throw new Problem(422, "That page doesn't say what it is. You can type the meal in and keep the link.");
      const { id } = this.add({ name: r.name, ingredients: r.ingredients, steps: r.steps, link: page.url, minutes: r.minutes && r.minutes < 5000 ? r.minutes : null });
      if (r.picture) try { await setPicture(id, (await fetchPage(new URL(r.picture, page.url).href, "picture")).body); } catch { /* it just goes without */ }
      return { id, full: r.full && r.ingredients.length > 0 };
    },
    /** Puts a meal, or just some words ("Leftovers"), on a day. Neither clears it. */
    plan(b) {
      const [d, slot] = cell(b);
      const words = b.meal ? null : text(b.words, "What's planned", { max: 80, optional: true });
      const now = store.get("select * from meal_plan where date = ? and slot = ?", d, slot);
      if (!b.meal && !words) store.run("delete from meal_plan where date = ? and slot = ?", d, slot);
      else put(d, slot, b.meal ? get(b.meal).id : null, words, now && b.meal && now.meal_id === Number(b.meal) ? now.shopped : 0);
      return { ok: true };
    },
    /** Moves what's planned to another day; two planned days swap. */
    move(b) {
      const [d1, s1] = cell({ date: b.from, slot: b.fromSlot });
      const [d2, s2] = cell({ date: b.to, slot: b.toSlot || b.fromSlot });
      if (d1 === d2 && s1 === s2) return { ok: true };
      store.tx(() => {
        const a = store.get("select * from meal_plan where date = ? and slot = ?", d1, s1);
        const z = store.get("select * from meal_plan where date = ? and slot = ?", d2, s2);
        if (!a) throw new Problem(404, "That's already been moved.");
        put(d2, s2, a.meal_id, a.words, a.shopped);
        if (z) put(d1, s1, z.meal_id, z.words, z.shopped);
        else store.run("delete from meal_plan where date = ? and slot = ?", d1, s1);
      });
      return { ok: true };
    },
    /** Puts what the planned meals need on the groceries, once for each. */
    shop(b, c) {
      const from = date(b.from, "The first day");
      const to = date(b.to, "The last day");
      let added = 0;
      let meals = 0;
      for (const p of plan(from, to)) {
        if (!p.meal || p.shopped) continue;
        const m = show(get(p.meal));
        if (!m.ingredients.length) continue;
        added += lists.addGroceries({ items: m.ingredients, forMeal: m.name }, c).added;
        meals += 1;
        store.run("update meal_plan set shopped = 1 where date = ? and slot = ?", p.date, p.slot);
      }
      return { added, meals };
    },
  };
}
module.exports = { makeMeals, readRecipe, isPrivate };
