"use strict";
const { Problem, addDays, date, oneOf, text, today } = require("./util");

/*
 * To-dos, things due around the house (bins, bills, the rego), groceries and habits. Kept gentle on purpose: nothing counts what
 * was missed, and a habit has no streak to break.
 */
const REPEATS = ["weekly", "fortnightly", "monthly", "yearly"];
const AISLES = [
  ["Frozen", /\b(frozen|ice ?cream|ice blocks?|hash browns?)\b/i],
  ["Baby", /\b(napp(y|ies)|wipes|formula|pouch(es)?|baby|farex|rusks?)\b/i],
  ["Meat and fish", /\b(chicken|beef|mince|pork|lamb|bacon|ham|sausages?|steaks?|fish|salmon|tuna steaks?|prawns?|salami|chorizo|turkey|venison)\b/i],
  ["Dairy and eggs", /\b(milk|cheese|butter|yogh?urt|cream|eggs?|feta|halloumi|parmesan|mozzarella|sour cream|custard|hummus|tofu)\b/i],
  ["Bakery", /\b(bread|buns?|rolls|wraps?|tortillas?|bagels?|pita|naan|crumpets?|muffins?|croissants?|loaf)\b/i],
  ["Cleaning and home", /\b(toilet paper|paper towels?|tissues|dish(washing|washer)?|laundry|detergent|bleach|cleaner|bin (bags|liners)|sponges?|foil|glad ?wrap|baking paper|batteries|light ?bulbs?|soap|shampoo|conditioner|toothpaste|toothbrush(es)?|deodorant|sunscreen|pads|tampons)\b/i],
  ["Pet", /\b(dog|cat|pet|kibble|litter)\b/i],
  ["Pantry", /\b(tinned|canned|tins?|cans?|stock|sauce|paste|oil|vinegar|flour|sugar|salt|pepper|spices?|cumin|paprika|cinnamon|oregano|curry|rice|pasta|spaghetti|noodles?|oats|cereal|weet-?bix|beans|lentils|chickpeas|coconut (milk|cream)|honey|jam|peanut butter|marmite|vegemite|crackers|chips|biscuits|chocolate|nuts|almonds|raisins|coffee|tea|milo|baking|yeast|cocoa|vanilla|soy|mayo|mustard|couscous|quinoa|breadcrumbs|popcorn|muesli)\b/i],
  ["Fruit and veg", /\b(apples?|bananas?|oranges?|mandarins?|lemons?|limes?|grapes|berr(y|ies)|strawberr(y|ies)|blueberr(y|ies)|kiwi ?fruit|pears?|peach(es)?|plums?|melon|mango(es)?|avocados?|tomato(es)?|cucumbers?|lettuce|spinach|kale|broccoli|cauliflower|carrots?|potato(es)?|kumara|pumpkin|onions?|garlic|ginger|capsicums?|courgettes?|zucchini|mushrooms?|corn|peas|celery|cabbage|leeks?|silverbeet|herbs?|coriander|parsley|basil|mint|thyme|rosemary|spring onions?|beetroot|salad|chilli(es)?|fruit|veg(etables|gies|ies)?)\b/i],
  ["Drinks", /\b(juice|water|soda|coke|beer|wine|cordial|kombucha|lemonade)\b/i],
];
const ORDER = ["Fruit and veg", "Bakery", "Meat and fish", "Dairy and eggs", "Frozen", "Pantry", "Drinks", "Baby", "Cleaning and home", "Pet", "Other"];
const aisleOf = (name) => (AISLES.find(([, words]) => words.test(name)) || ["Other"])[0];

/** "2 x milk", "500g mince", "milk 2L" -> the amount and the thing. */
function readItem(line) {
  const clean = line.replace(/^[\s\-•*·]+/, "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!clean) return null;
  const m = /^((?:\d+[\d./ ]*|[½¼¾⅓⅔]|a|an)\s*(?:x\b|kgs?\b|g\b|grams?\b|mls?\b|l\b|litres?\b|cups?\b|tbsps?\b|tsps?\b|tablespoons?\b|teaspoons?\b|cans?\b|tins?\b|packs?\b|packets?\b|bags?\b|bunch(?:es)?\b|cloves?\b|bottles?\b|jars?\b)?\.?)\s+(?:of\s+)?(.{2,})$/i.exec(clean);
  if (!m || /^(a|an)$/i.test(m[1].trim())) return { name: clean, amount: null };
  return { name: m[2].trim(), amount: m[1].replace(/\s*x$/i, "").trim() };
}
/** The next time something that repeats comes round, always after today. The 31st goes to the end of a short month. */
function nextDue(due, repeat, now = today()) {
  if (repeat === "weekly" || repeat === "fortnightly") {
    const step = repeat === "weekly" ? 7 : 14;
    let d = addDays(due, step);
    while (d <= now) d = addDays(d, step);
    return d;
  }
  const [y, m, day] = due.split("-").map(Number);
  for (let n = 1; ; n += 1) {
    const months = m - 1 + (repeat === "monthly" ? n : n * 12);
    const year = y + Math.floor(months / 12);
    const month = months % 12;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const d = `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
    if (d > now) return d;
  }
}

function makeLists(store) {
  const who = (c) => (c.user ? c.user.name : "the kitchen");
  const personOf = (id) => {
    if (id === null || id === undefined || id === "") return null;
    if (!store.get("select 1 as x from people where id = ?", Number(id) || 0)) throw new Problem(400, "Pick someone from the family.");
    return Number(id);
  };
  /** Someone's own to-dos and habits are theirs: not on the kitchen screen, and not on anyone else's phone. */
  const me = (c) => (c && c.user ? c.user.id : 0);
  const ownerOf = (b, c, was) => {
    if (b.mine === undefined) return was;
    if (!oneOf(b.mine, "Who it's for", [true, false])) return null;
    if (!me(c)) throw new Problem(400, "Add your own things on your phone.");
    return me(c);
  };
  const row = (table, id, word, c) => {
    const r = store.get(`select * from ${table} where id = ?`, Number(id) || 0);
    if (!r || (r.owner_id && r.owner_id !== me(c))) throw new Problem(404, `That ${word} has already gone.`);
    return r;
  };
  const showTodo = (t) => ({ id: t.id, kind: t.kind, title: t.title, person: t.person_id, due: t.due, repeat: t.repeat, mine: Boolean(t.owner_id), done: Boolean(t.done_at) });
  const dayAgo = () => Date.now() - 18 * 3600000; // ticked things stay in sight for the rest of the day, in case it was a slip

  function readTodo(b, was = {}) {
    const has = (k) => Object.hasOwn(b, k);
    const t = {
      kind: has("kind") ? oneOf(b.kind, "The list", ["todo", "house"]) : was.kind || "todo",
      title: has("title") || !was.id ? text(b.title, "What needs doing", { max: 200 }) : was.title,
      person: has("person") ? personOf(b.person) : was.person_id ?? null,
      due: has("due") ? (b.due ? date(b.due, "The day") : null) : was.due ?? null,
      repeat: has("repeat") ? (b.repeat ? oneOf(b.repeat, "How often", REPEATS) : null) : was.repeat ?? null,
    };
    if (t.repeat && !t.due) throw new Problem(400, "Pick the next day it's due, then it can repeat.");
    if (t.kind === "house" && !t.due) throw new Problem(400, "Pick the day it's due.");
    return t;
  }

  return {
    all(c) {
      const t = today();
      const habits = store.all("select h.id, h.name, h.person_id as person, h.owner_id is not null as mine from habits h left join people p on p.id = h.person_id where h.owner_id is null or h.owner_id = ? order by p.sort, h.sort, h.id", me(c));
      const ticks = store.all("select habit_id, date from habit_days where date >= ?", addDays(t, -6));
      return {
        todos: store.all("select * from todos where (done_at is null or done_at > ?) and (owner_id is null or owner_id = ?) order by done_at is not null, due is null, due, sort, id", dayAgo(), me(c)).map(showTodo),
        groceries: store.all("select id, name, amount, aisle, for_meal as forMeal, done_at is not null as done from groceries where done_at is null or done_at > ? order by id", dayAgo()).map((g) => ({ ...g, done: Boolean(g.done) })).sort((a, b) => a.done - b.done || ORDER.indexOf(a.aisle) - ORDER.indexOf(b.aisle)),
        habits: habits.map((h) => ({ ...h, mine: Boolean(h.mine), days: ticks.filter((x) => x.habit_id === h.id).map((x) => x.date) })),
      };
    },
    addTodo(b, c) {
      const t = readTodo(b);
      const id = store.run("insert into todos (kind, title, person_id, due, repeat, sort, added_by, created_at, owner_id) values (?,?,?,?,?,(select coalesce(max(sort), 0) + 1 from todos),?,?,?)", t.kind, t.title, t.person, t.due, t.repeat, who(c), Date.now(), ownerOf(b, c, null)).lastInsertRowid;
      return showTodo(row("todos", id, "one", c));
    },
    changeTodo(id, b, c) {
      const was = row("todos", id, "one", c);
      const t = readTodo(b, was);
      store.run("update todos set kind = ?, title = ?, person_id = ?, due = ?, repeat = ?, owner_id = ? where id = ?", t.kind, t.title, t.person, t.due, t.repeat, ownerOf(b, c, was.owner_id), was.id);
      return showTodo(row("todos", id, "one", c));
    },
    /** Ticks it. One that repeats moves on to its next day instead of being finished. "undo" is what to send back to undo it. */
    tickTodo(id, b, c) {
      const was = row("todos", id, "one", c);
      const on = oneOf(b.done, "Done", [true, false]);
      if (on && was.repeat && was.due) {
        store.run("update todos set due = ? where id = ?", nextDue(was.due, was.repeat), was.id);
        return { todo: showTodo(row("todos", id, "one", c)), undo: { due: was.due } };
      }
      store.run("update todos set done_at = ? where id = ?", on ? Date.now() : null, was.id);
      return { todo: showTodo(row("todos", id, "one", c)), undo: null };
    },
    removeTodo: (id, c) => void store.run("delete from todos where id = ?", row("todos", id, "one", c).id),

    /** One thing, or a whole pasted list. Something already on the list isn't added twice. */
    addGroceries(b, c) {
      const lines = (typeof b.items === "string" ? b.items.split(/[\n,]/) : Array.isArray(b.items) ? b.items : []).slice(0, 200);
      const items = lines.filter((x) => typeof x === "string").map(readItem).filter(Boolean);
      if (!items.length) throw new Problem(400, "Type something to get.");
      const forMeal = b.forMeal ? text(b.forMeal, "The meal", { max: 120 }) : null;
      let added = 0;
      store.tx(() => {
        for (const i of items) {
          const there = store.get("select * from groceries where done_at is null and name = ? collate nocase", i.name);
          if (there) {
            if (i.amount && i.amount !== there.amount) store.run("update groceries set amount = ? where id = ?", [there.amount, i.amount].filter(Boolean).join(" + ").slice(0, 60), there.id);
            continue;
          }
          store.run("insert into groceries (name, amount, aisle, for_meal, added_by, created_at) values (?,?,?,?,?,?)", i.name, i.amount, aisleOf(i.name), forMeal, who(c), Date.now());
          added += 1;
        }
      });
      return { added };
    },
    changeGrocery(id, b) {
      const g = row("groceries", id, "one");
      if (b.done !== undefined) store.run("update groceries set done_at = ? where id = ?", oneOf(b.done, "Got it", [true, false]) ? Date.now() : null, g.id);
      if (b.name !== undefined) {
        const name = text(b.name, "What to get", { max: 120 });
        store.run("update groceries set name = ?, amount = ?, aisle = ? where id = ?", name, text(b.amount, "How much", { max: 60, optional: true }), aisleOf(name), g.id);
      }
      return { ok: true };
    },
    removeGrocery: (id) => void store.run("delete from groceries where id = ?", row("groceries", id, "one").id),
    clearGot: () => void store.run("delete from groceries where done_at is not null"),

    addHabit(b, c) {
      store.run("insert into habits (name, person_id, sort, created_at, owner_id) values (?,?,(select coalesce(max(sort), 0) + 1 from habits),?,?)", text(b.name, "The habit", { max: 60 }), personOf(b.person), Date.now(), ownerOf(b, c, null));
      return { ok: true };
    },
    changeHabit(id, b, c) {
      const was = row("habits", id, "habit", c);
      store.run("update habits set name = ?, person_id = ?, owner_id = ? where id = ?", text(b.name, "The habit", { max: 60 }), personOf(b.person), ownerOf(b, c, was.owner_id), was.id);
      return { ok: true };
    },
    tickHabit(id, b, c) {
      const h = row("habits", id, "habit", c);
      const d = date(b.date, "The day");
      if (d > today() || d < addDays(today(), -6)) throw new Problem(400, "Only this past week can be ticked.");
      if (oneOf(b.done, "Done", [true, false])) store.run("insert or ignore into habit_days (habit_id, date) values (?,?)", h.id, d);
      else store.run("delete from habit_days where habit_id = ? and date = ?", h.id, d);
      return { ok: true };
    },
    removeHabit: (id, c) => void store.run("delete from habits where id = ?", row("habits", id, "habit", c).id),
  };
}
module.exports = { makeLists, readItem, nextDue, aisleOf };
