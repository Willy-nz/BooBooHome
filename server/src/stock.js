"use strict";
const { Problem, addDays, daysBetween, date, oneOf, text, today } = require("./util");
const { readItem, aisleOf } = require("./lists");

/*
 * What's in the fridge, freezer and pantry, and how long each thing has left. A date from the pack is used when there is one.
 * Otherwise it's a guess from the sort of food, on the careful side, and the page says it's a guess. Raw meat, fish and
 * leftovers follow New Zealand Food Safety and US FoodSafety.gov storage times; the rest are ordinary keeping times.
 * How it looked in a photo can only bring its time forward, never put it back: food can look fine and still make someone sick.
 */
const PLACES = ["fridge", "freezer", "bar", "pantry"];
const BINS = [1, 2, 3, 4]; // the bar freezer's, from the top
const frozen = (place) => place === "freezer" || place === "bar";
const LOOKS = ["good", "ageing", "off"];
// [name of its picture (public/kitchen/food/<name>.webp), words, a plain icon until there is one, where it goes, days in the fridge (or pantry), days once opened, risky when old]
const FOODS = [
  ["leftovers", /\b(leftovers?|cooked rice|fried rice|takeaways?|stew|casserole|lasagne|curry(?! (paste|powder))|soup(?! mix)|bolognese|pasta bake|roast veg\w*)\b/i, "🍲", "fridge", 2, 2, true],
  ["peanut-butter", /\b(peanut butter)\b/i, "🥜", "pantry", null, 90],
  ["tin", /\b(coconut (milk|cream)|tinned|canned|tins?|cans?)\b/i, "🥫", "pantry", null, 2, true],
  ["ice-cream", /\b(ice ?cream|ice blocks?)\b/i, "🍨", "freezer", null, null],
  ["ham", /\b(ham|salami|luncheon|pastrami|deli|sliced (chicken|turkey))\b/i, "🥓", "fridge", 5, 3, true],
  ["bacon", /\b(bacon)\b/i, "🥓", "fridge", 7, 5, true],
  ["chicken", /\b(chicken|turkey|duck)\b/i, "🍗", "fridge", 2, 1, true],
  ["mince", /\b(mince|sausages?|patties|burgers?)\b/i, "🍔", "fridge", 2, 1, true],
  ["fish", /\b(fish|salmon|tuna|prawns?|mussels|snapper|hoki|cod)\b/i, "🐟", "fridge", 2, 1, true],
  ["meat", /\b(beef|steaks?|lamb|pork|venison|chops?|roast)\b/i, "🥩", "fridge", 3, 2, true],
  ["milk", /\b(milk)\b/i, "🥛", "fridge", 7, 4],
  ["soft-cheese", /\b(feta|halloumi|mozzarella|ricotta|cottage cheese|cream cheese|brie|camembert)\b/i, "🧀", "fridge", 14, 5],
  ["cream", /\b(cream|custard|sour cream)\b/i, "🥛", "fridge", 7, 2, true],
  ["yoghurt", /\b(yogh?urt)\b/i, "🥣", "fridge", 14, 5],
  ["butter", /\b(butter|margarine)\b/i, "🧈", "fridge", 60, 30],
  ["cheese", /\b(cheese|parmesan|cheddar|edam|colby|tasty)\b/i, "🧀", "fridge", 42, 21],
  ["eggs", /\b(eggs?)\b/i, "🥚", "fridge", 21, null],
  ["dip", /\b(hummus|dips?|guacamole|pesto)\b/i, "🥣", "fridge", 10, 3, true],
  ["tofu", /\b(tofu)\b/i, "🧊", "fridge", 21, 3],
  ["salad", /\b(salad|lettuce|spinach|rocket|mesclun)\b/i, "🥬", "fridge", 5, 2],
  ["greens", /\b(coriander|parsley|basil|mint|herbs?|silverbeet|kale|celery|leeks?|spring onions?|cabbage|bok choy)\b/i, "🥬", "fridge", 7, null],
  ["broccoli", /\b(broccoli|cauliflower|brocollini|asparagus)\b/i, "🥦", "fridge", 6, null],
  ["mushrooms", /\b(mushrooms?)\b/i, "🍄", "fridge", 5, null],
  ["carrots", /\b(carrots?|beetroot|parsnips?)\b/i, "🥕", "fridge", 21, null],
  ["cucumber", /\b(cucumbers?|courgettes?|zucchini)\b/i, "🥒", "fridge", 7, null],
  ["capsicum", /\b(capsicums?|chill?i(es)?)\b/i, "🫑", "fridge", 9, null],
  ["corn", /\b(corn)\b/i, "🌽", "fridge", 4, null],
  ["peas", /\b(peas|beans(?! tin))\b/i, "🫛", "fridge", 5, null],
  ["tomatoes", /\b(tomato(es)?(?! (sauce|paste)))\b/i, "🍅", "pantry", 6, null],
  ["avocado", /\b(avocados?)\b/i, "🥑", "pantry", 4, 1],
  ["strawberries", /\b(strawberr(y|ies)|raspberr(y|ies)|berr(y|ies))\b/i, "🍓", "fridge", 3, null],
  ["blueberries", /\b(blueberr(y|ies))\b/i, "🫐", "fridge", 7, null],
  ["grapes", /\b(grapes?)\b/i, "🍇", "fridge", 7, null],
  ["bananas", /\b(bananas?)\b/i, "🍌", "pantry", 5, null],
  ["apples", /\b(apples?|pears?)\b/i, "🍎", "fridge", 21, null],
  ["citrus", /\b(oranges?|mandarins?|lemons?|limes?)\b/i, "🍊", "fridge", 21, null],
  ["stone-fruit", /\b(peach(es)?|plums?|nectarines?|apricots?|mango(es)?|kiwi ?fruit)\b/i, "🍑", "fridge", 5, null],
  ["melon", /\b(melon|watermelon|pineapple)\b/i, "🍉", "fridge", 6, 3],
  ["potatoes", /\b(potato(es)?|kumara|pumpkin)\b/i, "🥔", "pantry", 21, null],
  ["onions", /\b(onions?|garlic|ginger)\b/i, "🧅", "pantry", 30, null],
  ["bread", /\b(bread|buns?|rolls|bagels?|pita|naan|wraps?|tortillas?|crumpets?|loaf|croissants?|muffins?)\b/i, "🍞", "pantry", 5, null],
  ["juice", /\b(juice)\b/i, "🧃", "fridge", 14, 5],
  ["jam", /\b(jam|marmalade|honey|marmite|vegemite)\b/i, "🍯", "pantry", null, 180],
  ["sauce", /\b(sauce|mayo\w*|mustard|relish|chutney|pickles?|gherkins?|olives|dressing)\b/i, "🫙", "pantry", null, 45],
  ["paste", /\b(paste|stock)\b/i, "🫙", "pantry", null, 7],
  ["grains", /\b(rice|pasta|spaghetti|noodles?|couscous|quinoa|flour|sugar|oats|cereal|weet-?bix|muesli)\b/i, "🌾", "pantry", null, null],
  ["snacks", /\b(crackers|chips|biscuits|chocolate|popcorn|nuts|almonds)\b/i, "🍪", "pantry", null, 21],
  ["hot-drinks", /\b(coffee|tea|milo|cocoa)\b/i, "☕", "pantry", null, null],
  ["drinks", /\b(beer|wine|coke|soda|lemonade|kombucha|cordial)\b/i, "🥤", "fridge", null, 4],
];
const FREEZER_DAYS = 90; // food frozen for longer is safe but not as nice
const FOOD_AISLES = ["Fruit and veg", "Bakery", "Meat and fish", "Dairy and eggs", "Frozen", "Pantry", "Drinks", "Other"];

function foodOf(name) {
  const [art, , icon, place, days, opened, risky] = FOODS.find(([, words]) => words.test(name)) || ["other", null, "🍽️", "fridge", 7, 3, false];
  return { art, icon, place: /\bfrozen\b/i.test(name) ? "freezer" : place, days, opened, risky: Boolean(risky) };
}
/** Which shelf of the fridge, from the top: ready to eat, dairy, raw meat and fish (low down, so nothing drips on the rest), then the drawer. */
function shelfOf(name) {
  const { art } = foodOf(name);
  if (/^(chicken|mince|fish|meat|bacon)$/.test(art)) return 3;
  if (/^(milk|cream|yoghurt|butter|soft-cheese|cheese|eggs)$/.test(art)) return 2;
  return aisleOf(name) === "Fruit and veg" ? 4 : 1;
}
/** How long something has left: { left, of, guess, state }. left is null when it keeps. */
function howLong(s, now = today()) {
  const f = foodOf(s.name);
  const off = s.looks === "off";
  if (frozen(s.place)) {
    const left = daysBetween(now, addDays(s.since, FREEZER_DAYS));
    return { left, of: FREEZER_DAYS, guess: true, state: off ? "bin" : left < 0 || s.looks === "ageing" ? "old" : "fresh" };
  }
  const ends = [];
  if (s.pack_date) ends.push([s.pack_date, false]);
  else if (f.days !== null) ends.push([addDays(s.since, f.days), true]);
  if (s.opened_on && f.opened !== null) ends.push([addDays(s.opened_on, f.opened), true]);
  if (s.looks === "ageing") ends.push([addDays(s.looked_on, 1), true]);
  if (off) ends.push([addDays(s.looked_on, -1), true]);
  if (!ends.length) return { left: null, of: null, guess: false, state: "keeps" };
  const [end, guess] = ends.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]))[0];
  const left = daysBetween(now, end);
  const past = !guess && s.pack_kind === "use" ? "bin" : f.risky ? "bin" : "check";
  return { left, of: Math.max(1, daysBetween(s.since, end)), guess, state: off ? "bin" : left < 0 ? past : left === 0 ? "today" : left <= 2 ? "soon" : "fresh" };
}

function makeStock(store) {
  const row = (id) => {
    const s = store.get("select * from stock where id = ?", Number(id) || 0);
    if (!s) throw new Problem(404, "That has already gone.");
    return s;
  };
  const show = (s) => ({ id: s.id, name: s.name, amount: s.amount, place: s.place, bin: s.bin, since: s.since, sinceGuess: Boolean(s.since_guess), looks: s.looks, looksNote: s.looks_note, lookedOn: s.looked_on, opened: s.opened_on, packDate: s.pack_date, packKind: s.pack_kind, art: foodOf(s.name).art, icon: foodOf(s.name).icon, shelf: shelfOf(s.name), ...howLong(s) });
  const near = (v, label) => {
    const d = date(v, label);
    if (d > addDays(today(), 3650) || d < addDays(today(), -3650)) throw new Problem(400, `${label} looks wrong.`);
    return d;
  };

  function read(b, was = {}) {
    const has = (k) => Object.hasOwn(b, k) && b[k] !== undefined;
    const name = has("name") || !was.id ? text(b.name, "What it is", { max: 120 }) : was.name;
    const place = has("place") && b.place ? oneOf(b.place, "Where it is", PLACES) : was.place || foodOf(name).place;
    // From one freezer to the other, it has still been frozen as long.
    const moved = was.id && place !== was.place && !(frozen(place) && frozen(was.place));
    const looked = has("looks");
    const looks = looked ? (b.looks ? oneOf(b.looks, "How it looks", LOOKS) : null) : moved ? null : was.looks ?? null;
    const since = has("since") && b.since;
    const s = {
      name, place,
      bin: place === "bar" ? Number(oneOf(String((has("bin") && b.bin) || was.bin || 1), "Which bin", BINS.map(String))) : null,
      sinceGuess: since ? (b.sinceGuess === true ? 1 : 0) : moved ? 0 : was.since_guess || 0,
      looks, looksNote: looks ? (looked ? text(b.looksNote, "What it looked like", { max: 200, optional: true }) : was.looks_note ?? null) : null, lookedOn: looks ? (looked ? today() : was.looked_on) : null,
      amount: has("amount") ? text(b.amount, "How much", { max: 60, optional: true }) : was.amount ?? null,
      since: since ? near(b.since, "The day it went in") : moved || !was.id ? today() : was.since,
      opened: has("opened") ? (b.opened === true ? today() : b.opened ? near(b.opened, "The day it was opened") : null) : was.opened_on ?? null,
      packDate: has("packDate") ? (b.packDate ? near(b.packDate, "The date on the pack") : null) : was.pack_date ?? null,
      packKind: has("packKind") && b.packKind ? oneOf(b.packKind, "The sort of date", ["use", "best"]) : was.pack_kind || "use",
    };
    for (const k of ["since", "opened"]) if (s[k] && s[k] > today()) throw new Problem(400, "That day hasn't come yet.");
    // The date on a pack is for the fridge. Once it's been frozen it doesn't mean anything.
    if (moved && (frozen(place) || frozen(was.place)) && !has("packDate")) s.packDate = null;
    return s;
  }
  const all = () => store.all("select * from stock where gone_at is null").map(show).sort((a, b) => (a.left ?? 9999) - (b.left ?? 9999) || a.name.localeCompare(b.name));

  const api = {
    all,
    /** One thing with its details, or a list as someone would type it ("2L milk", one on each line). */
    add(b, by) {
      const typed = typeof b.items === "string" ? b.items.split(/[\n,]/).map(readItem).filter(Boolean) : null;
      const list = typed || (Array.isArray(b.items) ? b.items : [b]);
      if (!list.length || list.length > 100) throw new Problem(400, "Type what went in, up to 100 things at once.");
      const ids = store.tx(() => list.map((i) => {
        if (!i || typeof i !== "object") throw new Problem(400, "Type what went in.");
        const s = read(typed && b.place ? { ...i, place: b.place, bin: b.bin } : i);
        return Number(store.run("insert into stock (name, amount, place, bin, since, since_guess, opened_on, pack_date, pack_kind, looks, looks_note, looked_on, added_by, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", s.name, s.amount, s.place, s.bin, s.since, s.sinceGuess, s.opened, s.packDate, s.packKind, s.looks, s.looksNote, s.lookedOn, by, Date.now()).lastInsertRowid);
      }));
      store.run("delete from stock where gone_at < ?", Date.now() - 90 * 86400000);
      return { ids };
    },
    change(id, b) {
      const was = row(id);
      const s = read(b, was);
      store.run("update stock set name = ?, amount = ?, place = ?, bin = ?, since = ?, since_guess = ?, opened_on = ?, pack_date = ?, pack_kind = ?, looks = ?, looks_note = ?, looked_on = ? where id = ?", s.name, s.amount, s.place, s.bin, s.since, s.sinceGuess, s.opened, s.packDate, s.packKind, s.looks, s.looksNote, s.lookedOn, was.id);
      return show(row(id));
    },
    /** Eaten or thrown out. "back" undoes it. */
    gone(id, b) {
      const s = row(id);
      const how = oneOf(b.how, "What happened to it", ["used", "binned", "back"]);
      store.run("update stock set gone_at = ?, gone_how = ? where id = ?", how === "back" ? null : Date.now(), how === "back" ? null : how, s.id);
      return { ok: true };
    },
    /** The food that's been ticked off the groceries goes in, and comes off the list. */
    putAway(by) {
      return store.tx(() => {
        const got = store.all("select * from groceries where done_at is not null").filter((g) => FOOD_AISLES.includes(aisleOf(g.name)) );
        for (const g of got) {
          const s = read({ name: g.name });
          store.run("insert into stock (name, amount, place, since, pack_kind, added_by, created_at) values (?,?,?,?,?,?,?)", s.name, g.amount, s.place, s.since, s.packKind, by, Date.now());
          store.run("delete from groceries where id = ?", g.id);
        }
        return { added: got.length };
      });
    },
  };
  return api;
}
module.exports = { makeStock, howLong, foodOf, FOODS, PLACES, BINS };
