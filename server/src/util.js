"use strict";
const crypto = require("node:crypto");

/** A problem to tell the person about, in plain words. */
class Problem extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");

/* Dates are "YYYY-MM-DD" strings; the arithmetic is done in UTC so daylight saving can't shift a day. */
const DAY = 86400000;
const toMs = (date) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date, n) => fromMs(toMs(date) + n * DAY);
const daysBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY);
const pad = (n) => String(n).padStart(2, "0");
/** This computer's own wall clock, "YYYY-MM-DDTHH:MM:SS". */
function wallClock(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}
const today = () => wallClock().slice(0, 10);

function text(value, label, { max = 200, optional = false } = {}) {
  if ((value === undefined || value === null || value === "") && optional) return null;
  if (typeof value !== "string" || !value.trim()) throw new Problem(400, `${label} is needed.`);
  const clean = value.trim();
  if (clean.length > max) throw new Problem(400, `${label} is too long (up to ${max} characters).`);
  return clean;
}
function date(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value < "1900" || value > "2200" || fromMs(toMs(value)) !== value) throw new Problem(400, `${label} must be a date.`);
  return value;
}
function time(value, label) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Problem(400, `${label} must be a time like 09:30.`);
  return value;
}
function oneOf(value, label, options) {
  if (!options.includes(value)) throw new Problem(400, `${label} isn't one of the choices.`);
  return value;
}

/** So many tries per window for each key, held in memory and bounded. */
class Limiter {
  constructor(max, windowMs) {
    this.max = max;
    this.windowMs = windowMs;
    this.seen = new Map();
  }
  entry(key) {
    const now = Date.now();
    let e = this.seen.get(key);
    if (!e || e.until <= now) {
      if (this.seen.size > 5000) for (const [k, v] of this.seen) if (v.until <= now || this.seen.size > 5000) this.seen.delete(k);
      e = { n: 0, until: now + this.windowMs };
      this.seen.set(key, e);
    }
    return e;
  }
  spent(key) {
    return this.entry(key).n >= this.max;
  }
  take(key) {
    const e = this.entry(key);
    e.n += 1;
    return e.n <= this.max;
  }
  clear(key) {
    this.seen.delete(key);
  }
}

/** What counts as one address for limits. A home on IPv6 has a whole /64 of them, so those count as one. */
function addressKey(address) {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (v4) return v4[1];
  if (!address.includes(":")) return address;
  const [head, tail] = address.toLowerCase().split("%")[0].split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const all = tail === undefined ? front : [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back];
  return `${all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

module.exports = { addressKey, Problem, sha256, newToken, addDays, daysBetween, wallClock, today, text, date, time, oneOf, Limiter, toMs };
