"use strict";
const { Problem, addDays, daysBetween, text, date, time, oneOf, today, toMs } = require("./util");

const LABELS = ["family", "business"];
const REPEATS = ["weekly", "fortnightly", "four_weekly", "monthly", "yearly"];
const EVERY = { weekly: 7, fortnightly: 14, four_weekly: 28 };

/** The nth date of a repeat. Months without that day use their last one. */
function nth(start, repeat, n) {
  if (EVERY[repeat]) return addDays(start, EVERY[repeat] * n);
  const y = +start.slice(0, 4);
  const m = +start.slice(5, 7) - 1 + (repeat === "monthly" ? n : 12 * n);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(+start.slice(8, 10), last))).toISOString().slice(0, 10);
}
/** The start dates of an event that touch the range. */
function startsInRange(row, from, to) {
  const length = daysBetween(row.start_date, row.end_date);
  const touches = (d) => d <= to && addDays(d, length) >= from;
  if (!row.repeat) return touches(row.start_date) ? [row.start_date] : [];
  const skips = JSON.parse(row.skips);
  const found = [];
  const gapDays = EVERY[row.repeat] || (row.repeat === "monthly" ? 31 : 366);
  let n = Math.max(0, Math.floor((daysBetween(row.start_date, from) - length) / gapDays) - 1);
  for (; ; n += 1) {
    const d = nth(row.start_date, row.repeat, n);
    if (d > to || (row.repeat_until && d > row.repeat_until)) return found;
    if (touches(d) && !skips.includes(d)) found.push(d);
  }
}

const toEvent = (row, on = row.start_date) => ({
  id: `l:${row.id}`, key: `l:${row.id}:${on}`, source: "home", title: row.title, label: row.label, date: on,
  endDate: addDays(on, daysBetween(row.start_date, row.end_date)), seriesStart: row.start_date, startTime: row.start_time, endTime: row.end_time,
  notes: row.notes, repeat: row.repeat, repeatUntil: row.repeat_until, version: row.version,
});
const FIELDS = ["title", "label", "date", "endDate", "startTime", "endTime", "notes", "repeat", "repeatUntil"];

/** The event's fields as given, or as they were; a new start keeps the length. The same rules as Tohyee's calendar. */
function values(input, was) {
  const pick = (name, old) => (input[name] === undefined ? old : input[name]);
  const title = text(pick("title", was && was.title), "What's on", { max: 200 });
  const label = oneOf(pick("label", was ? was.label : "family"), "Type", LABELS);
  const start = date(pick("date", was && was.start_date), "The date");
  const end = input.endDate ? date(input.endDate, "The last day") : input.endDate === undefined && was ? addDays(start, daysBetween(was.start_date, was.end_date)) : start;
  const startTime = time(pick("startTime", was && was.start_time), "Start");
  const endTime = time(pick("endTime", was && was.end_time), "Finish");
  const notes = text(pick("notes", was && was.notes), "Notes", { max: 2000, optional: true });
  const rawRepeat = pick("repeat", was && was.repeat);
  const repeat = rawRepeat ? oneOf(rawRepeat, "Repeat", REPEATS) : null;
  const rawUntil = pick("repeatUntil", was && was.repeat_until);
  const until = repeat && rawUntil ? date(rawUntil, "Repeat until") : null;
  if (end < start) throw new Problem(400, "The last day can't be before the first.");
  if (daysBetween(start, end) > 60) throw new Problem(400, "An event can run for at most 60 days.");
  if (endTime && !startTime) throw new Problem(400, "Add a start time as well as a finish time.");
  if (startTime && endTime && end === start && endTime <= startTime) throw new Problem(400, "The finish has to be after the start.");
  if (until && until < start) throw new Problem(400, "The repeat can't end before it starts.");
  return [title, label, start, end, startTime, endTime, notes, repeat, until];
}

/** Events kept here, used until Tohyee is linked. */
function localCalendar(store) {
  function find(id, version) {
    const row = store.get("select * from events where id = ?", id);
    if (!row) throw new Problem(404, "That event has been removed.");
    if (version !== undefined && row.version !== Number(version)) throw new Problem(409, "Someone else just changed this. Have another look, then try again.");
    return row;
  }
  return {
    list: (from, to) =>
      store.all("select * from events where start_date <= ? and (repeat is not null or end_date >= ?)", to, from).flatMap((row) => startsInRange(row, from, to).map((d) => toEvent(row, d))),
    add(input, key) {
      const v = values(input);
      const done = store.get("select * from events where request_key = ?", key);
      if (done) return toEvent(done);
      const id = store.run("insert into events (title,label,start_date,end_date,start_time,end_time,notes,repeat,repeat_until,request_key) values (?,?,?,?,?,?,?,?,?,?)", ...v, key).lastInsertRowid;
      return toEvent(find(id));
    },
    change(id, input) {
      const was = find(id, input.version);
      const v = values(input, was);
      const skips = v[2] === was.start_date && v[7] === was.repeat ? was.skips : "[]";
      store.run("update events set title=?,label=?,start_date=?,end_date=?,start_time=?,end_time=?,notes=?,repeat=?,repeat_until=?,skips=?,version=version+1 where id=?", ...v, skips, id);
      return toEvent(find(id));
    },
    remove(id, version, onDate) {
      const was = find(id, version);
      if (!onDate) return void store.run("delete from events where id = ?", id);
      if (!was.repeat || !startsInRange({ ...was, end_date: was.start_date }, onDate, onDate).length) throw new Problem(400, "That isn't one of this event's dates.");
      store.run("update events set skips = ?, version = version + 1 where id = ?", JSON.stringify([...JSON.parse(was.skips), onDate]), id);
    },
  };
}

const KEY = /^tohyee_screen_[A-Za-z0-9_-]{43}$/;
/** Only an address that's safe to send the key to: HTTPS, or this computer or home network. */
function tohyeeUrl(input) {
  let url;
  try {
    url = new URL(String(input || "").trim());
  } catch {
    throw new Problem(400, "Tohyee's address should look like http://localhost:3000.");
  }
  const host = url.hostname;
  const home = host === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  if (url.username || url.password || !(url.protocol === "https:" || (url.protocol === "http:" && home))) throw new Problem(400, "Use Tohyee's https address, or http://localhost:3000 when it's on this computer.");
  return url.origin;
}

/** Tohyee's shared calendar and counts, over its screen link (/api/screens/v1). */
function tohyeeCalendar(store, { fetch, onChange }) {
  let cache = store.setting("tohyee_cache"); // { at, from, to, events, jobsDue, canChange, organisation, summary }
  let problem = null;
  let tried = 0;
  let running = null;
  const link = () => store.setting("tohyee");

  async function ask(target, method, where, body) {
    let response;
    try {
      response = await fetch(`${target.url}/api/screens/v1${where}`, {
        method, redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { authorization: `Bearer ${target.key}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body),
      });
    } catch {
      throw new Problem(502, "Can't reach Tohyee just now, so nothing was changed. Try again in a minute.", "tohyee_away");
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data) return data;
    if (response.status === 401) throw new Problem(502, "Tohyee didn't accept the screen key. Make a new one in Tohyee, then link it again.", "tohyee_key");
    if (response.status === 404 && !(data && data.error)) throw new Problem(502, "That address answered, but it isn't a Tohyee with a shared calendar. Tohyee may need updating first.", "tohyee_old");
    const said = data && typeof data.error === "string" ? data.error.slice(0, 300) : "Tohyee had a problem. Try again in a minute.";
    throw new Problem([400, 403, 404, 409, 422, 429].includes(response.status) ? response.status : 502, said);
  }
  const target = () => {
    const l = link();
    return l && { url: l.url, key: store.unseal(l.key) };
  };
  const clean = (e) => ({ ...Object.fromEntries(FIELDS.map((f) => [f, e[f] === undefined ? null : e[f]])), id: `t:${e.id}`, key: `t:${e.key}`, source: "tohyee", seriesStart: e.seriesStart, version: e.version });

  async function refresh() {
    const t = target();
    if (!t) return;
    tried = Date.now();
    try {
      const from = addDays(today(), -60);
      const to = addDays(today(), 330);
      const [cal, summary] = await Promise.all([ask(t, "GET", `/calendar?from=${from}&to=${to}`), ask(t, "GET", "/summary")]);
      if (!link()) return; // unlinked while it was asking
      const next = { from, to, events: cal.events.map(clean), jobsDue: cal.jobsDue || {}, canChange: Boolean(cal.canChange), organisation: cal.organisation, summary };
      const same = cache && JSON.stringify({ ...cache, at: 0 }) === JSON.stringify({ ...next, at: 0 });
      const was = problem;
      cache = { ...next, at: Date.now() };
      problem = null;
      store.setSetting("tohyee_cache", cache);
      if (!same || was) onChange();
    } catch (error) {
      const said = error instanceof Problem ? error.message.replace(", so nothing was changed", "") : "Tohyee sent something BooBooHome didn't understand.";
      if (problem !== said) {
        problem = said;
        onChange();
      }
    }
  }
  const refreshOnce = () => (running = running || refresh().finally(() => (running = null)));

  return {
    linked: () => Boolean(link()),
    async connect(url, key) {
      const t = { url: tohyeeUrl(url), key: String(key || "").trim() };
      if (!KEY.test(t.key)) throw new Problem(400, "That doesn't look like a screen key. It starts with tohyee_screen_.");
      const summary = await ask(t, "GET", "/summary");
      store.setSetting("tohyee", { url: t.url, key: store.seal(t.key) });
      cache = null;
      store.setSetting("tohyee_cache", null);
      await refreshOnce();
      return summary.organisation;
    },
    disconnect() {
      cache = null;
      problem = null;
      store.setSetting("tohyee", null);
      store.setSetting("tohyee_cache", null);
    },
    /** Asks again if it has been a while. The first look waits for the answer; later ones show what's known at once. */
    async list(from, to) {
      if (!link()) return { events: [], jobsDue: {} };
      if (Date.now() - tried > 15000) {
        const going = refreshOnce();
        if (!cache) await going;
      } else if (!cache && running) await running;
      if (!cache) return { events: [], jobsDue: {} };
      let { events, jobsDue } = cache;
      if (from < cache.from || to > cache.to) {
        try {
          const wide = await ask(target(), "GET", `/calendar?from=${from}&to=${to}`);
          events = wide.events.map(clean);
          jobsDue = wide.jobsDue || {};
        } catch {
          /* show what's known */
        }
      }
      return { events: events.filter((e) => e.date <= to && e.endDate >= from), jobsDue: Object.fromEntries(Object.entries(jobsDue).filter(([d]) => d >= from && d <= to)) };
    },
    status() {
      const l = link();
      if (!l) return { linked: false };
      return { linked: true, url: l.url, organisation: cache ? cache.organisation : null, canChange: cache ? cache.canChange : true, asOf: cache ? cache.at : null, problem, summary: cache ? cache.summary : null };
    },
    poll: () => (link() ? refreshOnce() : null),
    async write(method, where, body) {
      const result = await ask(target(), method, where, body);
      if (running) await running; // a look that started before this change would miss it
      await refreshOnce();
      return result.event ? clean(result.event) : result;
    },
  };
}

function makeCalendar(store, options) {
  const home = localCalendar(store);
  const tohyee = tohyeeCalendar(store, options);

  function peopleIds(input) {
    if (!Array.isArray(input) || input.length > 20) throw new Problem(400, "Choose who it's for again.");
    return [...new Set(input.map(Number))].filter((id) => store.get("select 1 as x from people where id = ?", id));
  }
  const setPeople = (eventId, ids) =>
    store.tx(() => {
      store.run("delete from event_people where event_id = ?", eventId);
      for (const id of ids) store.run("insert into event_people (event_id, person_id) values (?, ?)", eventId, id);
    });
  const parse = (id) => {
    const m = /^([lt]):(\d{1,18})$/.exec(id);
    if (!m) throw new Problem(404, "That event has been removed.");
    if (m[1] === "t" && !tohyee.linked()) throw new Problem(404, "Tohyee isn't linked any more.");
    return { tohyee: m[1] === "t", id: m[2] };
  };
  const onlyFields = (input) => Object.fromEntries(FIELDS.filter((f) => input[f] !== undefined).map((f) => [f, input[f]]));
  const requestKey = (input) => {
    if (typeof input !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(input)) throw new Problem(400, "Try that again.");
    return input;
  };

  async function add(input) {
    const key = requestKey(input.requestKey);
    const people = peopleIds(input.people || []);
    const fields = onlyFields(input);
    values(fields); // the same plain-word checks wherever it's kept
    if (fields.label === undefined) fields.label = "family";
    const event = tohyee.linked() ? await tohyee.write("POST", "/calendar", { ...fields, idempotencyKey: key }) : home.add(fields, key);
    setPeople(event.id, people);
    return event;
  }
  async function change(eventId, input) {
    const at = parse(eventId);
    const people = input.people === undefined ? null : peopleIds(input.people);
    const fields = onlyFields(input);
    let event = null;
    if (Object.keys(fields).length) event = at.tohyee ? await tohyee.write("PATCH", `/calendar/${at.id}`, { ...fields, version: Number(input.version) }) : home.change(at.id, { ...fields, version: Number(input.version) });
    if (people) setPeople(eventId, people);
    return event;
  }
  async function remove(eventId, version, onDate) {
    const at = parse(eventId);
    if (!/^\d{1,9}$/.test(String(version))) throw new Problem(400, "Try that again.");
    if (onDate) date(onDate, "The date");
    if (at.tohyee) await tohyee.write("DELETE", `/calendar/${at.id}?version=${version}${onDate ? `&onDate=${onDate}` : ""}`);
    else home.remove(at.id, version, onDate);
    if (!onDate) store.run("delete from event_people where event_id = ?", eventId);
  }

  return {
    tohyee,
    add,
    change,
    remove,
    async list(fromInput, toInput) {
      const from = date(fromInput, "From");
      const to = date(toInput, "To");
      if (to < from || (toMs(to) - toMs(from)) / 86400000 > 100) throw new Problem(400, "Show up to three months at a time.");
      const theirs = await tohyee.list(from, to);
      const events = [...home.list(from, to), ...theirs.events];
      const people = new Map();
      for (const row of store.all("select event_id, person_id from event_people")) {
        if (!people.has(row.event_id)) people.set(row.event_id, []);
        people.get(row.event_id).push(row.person_id);
      }
      for (const [i, e] of events.entries()) events[i] = { ...e, people: people.get(e.id) || [] };
      events.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || "").localeCompare(b.startTime || "") || a.title.localeCompare(b.title));
      const { summary, url, ...status } = tohyee.status();
      return { events, jobsDue: theirs.jobsDue, tohyee: status };
    },
    /** Moves one date of a repeat on its own: a one-off event on the new day, and the old date taken out. */
    async moveOne(eventId, input) {
      const onDate = date(input.onDate, "The date");
      const to = date(input.to, "The new date");
      const list = parse(eventId).tohyee ? (await tohyee.list(onDate, onDate)).events : home.list(onDate, onDate);
      const was = list.find((e) => e.id === eventId && e.date === onDate);
      if (!was || !was.repeat) throw new Problem(404, "That date has already changed. Have another look.");
      if (was.version !== Number(input.version)) throw new Problem(409, "Someone else just changed this. Have another look, then try again.");
      const people = input.people || store.all("select person_id from event_people where event_id = ?", eventId).map((r) => r.person_id);
      const made = await add({ ...onlyFields(was), date: to, endDate: addDays(to, daysBetween(was.date, was.endDate)), repeat: null, repeatUntil: null, people, requestKey: input.requestKey });
      try {
        await remove(eventId, was.version, onDate);
      } catch (error) {
        await remove(made.id, made.version).catch(() => {});
        throw error;
      }
      return made;
    },
  };
}

module.exports = { makeCalendar, startsInRange, tohyeeUrl };
