"use strict";
const { Problem, addDays, text, today } = require("./util");

/*
 * The fridge and groceries for the family's own AI, which reaches here through the Tohyee it's already connected to (an AI app
 * can't connect to this program itself: they only use port 443, which is Tohyee's). Tohyee's server uses its key from
 * work-share.js, and only when an admin here has turned this on. It can see the fridge, groceries, meals and dinners, and change the first
 * two. It can look at the photos someone took for it on the Fridge page (kitchen-photos.js). It can't see the calendar, to-dos, the
 * family's other photos or anything else.
 */
const MOST = 100;
const list = (value, word) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MOST) throw new Problem(400, `${word} should be a list of up to ${MOST}.`);
  return value;
};

function makeKitchenAi(store, { stock, lists, meals, photos }) {
  const done = new Map(); // a request's own name -> its answer, so one sent twice only happens once
  const BY = { user: { id: 0, name: "Your AI" } };

  function view() {
    const plan = meals.all();
    const name = (p) => (p.meal ? (plan.meals.find((m) => m.id === p.meal) || {}).name : p.words);
    return {
      today: today(),
      stock: stock.all(),
      photos: photos.all().map(({ id, place, bin, at }) => ({ id, place, bin, taken: new Date(at).toISOString() })),
      groceries: lists.all(null).groceries.map(({ id, name: what, amount, done: got }) => ({ id, name: what, amount, got })),
      dinners: plan.plan.filter((p) => p.slot === "dinner" && p.date >= today() && p.date <= addDays(today(), 13)).map((p) => ({ date: p.date, name: name(p) })),
      meals: plan.meals.map((m) => ({ name: m.name, ingredients: m.ingredients, minutes: m.minutes })),
    };
  }
  /** Everything asked for, or nothing. */
  function change(b) {
    const key = typeof b.requestKey === "string" && /^[\w:.-]{8,120}$/.test(b.requestKey) ? b.requestKey : null;
    if (key && done.has(key)) return { ...done.get(key), again: true };
    const add = list(b.add, "add");
    const alter = list(b.change, "change");
    const gone = list(b.gone, "gone");
    const shop = list(b.groceries, "groceries");
    const looked = list(b.photosDone, "photosDone");
    const say = text(b.say, "What to say", { max: 500, optional: true });
    if (!add.length && !alter.length && !gone.length && !shop.length && !looked.length) throw new Problem(400, "Say what to add, change or take out.");
    const answer = store.tx(() => ({
      added: add.length ? stock.add({ items: add }, BY.user.name).ids : [],
      changed: alter.map((x) => stock.change(x && x.id, x || {}).id),
      gone: gone.map((x) => { stock.gone(x && x.id, { how: x && x.how === "binned" ? "binned" : "used" }); return Number(x.id); }),
      groceriesAdded: shop.length ? lists.addGroceries({ items: shop.map(String) }, BY).added : 0,
    }));
    const seen = photos.known(looked);
    if (looked.length) store.setSetting("kitchen_look", { at: Date.now(), photos: seen.length, added: add.length, changed: alter.length, gone: gone.length, say });
    photos.drop(seen);
    if (key) {
      done.set(key, answer);
      if (done.size > 200) done.delete(done.keys().next().value);
    }
    return { ...answer, stock: stock.all() };
  }
  return { view, change, photo: photos.read };
}
module.exports = { makeKitchenAi };
