"use strict";
const { Problem } = require("./util");

/* What's on Home, in order, and how wide each one is: 2, 3 or 6 of the page's 6 columns. The page keeps out any with nothing behind them yet. */
const WIDGETS = ["weather", "week", "dinner", "fridge", "todo", "groceries", "house", "habits", "photo", "music", "heat", "business", "ahead", "countdown", "cameras", "server"];
const sized = (list) => list.map(([w, size]) => ({ w, size }));
/* The weather is the house: its picture, the clock, the forecast and what to wear, always together. */
/* The kitchen screen starts with what's for everyone, and each phone with what's useful to one person. Each keeps its own. */
const FRAME_LAYOUT = sized([["weather", 6], ["week", 6], ["todo", 2], ["groceries", 2], ["fridge", 2], ["dinner", 2], ["heat", 2], ["cameras", 2], ["music", 2], ["photo", 2]]);
const PHONE_LAYOUT = sized([["weather", 6], ["todo", 3], ["week", 6], ["dinner", 3], ["fridge", 3], ["habits", 3], ["groceries", 3], ["house", 3], ["music", 3], ["heat", 3], ["cameras", 3]]);
function readLayout(input) {
  if (!Array.isArray(input) || input.length > WIDGETS.length) throw new Problem(400, "That arrangement didn't come through. Try again.");
  const seen = new Set();
  return input.map((x) => {
    if (!x || !WIDGETS.includes(x.w) || seen.has(x.w) || ![2, 3, 6].includes(x.size)) throw new Problem(400, "That arrangement didn't come through. Try again.");
    seen.add(x.w);
    return { w: x.w, size: x.size };
  });
}
module.exports = { readLayout, FRAME_LAYOUT, PHONE_LAYOUT, WIDGETS };
