"use strict";
const net = require("node:net");
const { Problem, addDays, oneOf, text, time, wallClock } = require("./util");
const { isHome } = require("./sonos");
const tapo = require("./tapo");

/*
 * Heat pumps, through a Tapo infrared hub, and turning them on and off by the weather.
 *
 * Infrared only goes one way: the hub can tell a heat pump what to do, but nobody can hear whether it did. So everything here
 * is "last told". Each message holds the whole state, so sending one twice does no harm.
 *
 * Following the weather, for each heat pump: only between its two times, it heats when it's cold enough outside, cools when
 * it's hot enough, and goes off again 2 degrees the other side, so it can't flick on and off. When anyone changes it by hand,
 * the weather leaves it alone until the next day's start. At the end time it turns off only what it turned on.
 */
const MODES = ["cool", "heat"]; // the hub's 0 and 1
const FANS = { auto: 0, low: 1, high: 3 };
const GAP = 2;
const REST = 20 * 60000; // at least this long between switching by itself
const RETRY = 5 * 60000;
const LOOK = 30000;
const FIRST = { on: false, heat: { on: true, below: 8, to: 20 }, cool: { on: false, above: 26, to: 22 }, from: "06:30", until: "21:00" };

/** Which day's stretch between the two times it is now, or null outside them. The end can be after midnight. */
function stretch(auto, now) {
  const [day, clock] = [now.slice(0, 10), now.slice(11, 16)];
  if (auto.from < auto.until) return clock >= auto.from && clock < auto.until ? day : null;
  return clock >= auto.from ? day : clock < auto.until ? addDays(day, -1) : null;
}
/**
 * What to do now: null for nothing, or { on, kind, why }. run is what this has done: { ours: "heat" | "cool" | null, held: a
 * day's stretch that's been left alone, at: when it last switched }.
 */
function decide(auto, run, temp, now, ms) {
  const here = stretch(auto, now);
  if (!here) return run.ours ? { on: false, why: "time" } : null;
  if (!auto.on || run.held === here || temp === null) return null;
  if (ms - (run.at || 0) < REST && ms >= (run.at || 0)) return null;
  if (run.ours === "heat") return !auto.heat.on || temp >= auto.heat.below + GAP ? { on: false, why: "warm" } : null;
  if (run.ours === "cool") return !auto.cool.on || temp <= auto.cool.above - GAP ? { on: false, why: "cooler" } : null;
  if (auto.heat.on && temp <= auto.heat.below) return { on: true, kind: "heat", why: "cold" };
  if (auto.cool.on && temp >= auto.cool.above) return { on: true, kind: "cool", why: "hot" };
  return null;
}
const nameOf = (raw) => {
  const said = Buffer.from(String(raw || ""), "base64");
  const words = said.toString("utf8");
  return (said.toString("base64").replace(/=+$/, "") === String(raw || "").replace(/=+$/, "") && !/[\u0000-\u001f\ufffd]/.test(words) ? words : String(raw || "")).trim().slice(0, 60);
};
/** The hub's own note of what it last sent, such as "P1_M1_T21_S0_D0". */
function lastSent(child) {
  const s = {};
  for (const part of String(child.ac_status || "").split("_")) {
    const m = /^([PMTSD])(\d{1,3})$/.exec(part);
    if (m) s[m[1]] = +m[2];
  }
  if (Object.keys(s).length !== 5 || s.P > 1) return null;
  return { on: s.P === 1, mode: s.M, temp: s.T, fan: s.S, swing: s.D };
}

function makeHeat(store, { fetch, onChange, find = tapo.findHubs }) {
  let hub = null;
  let seen = null; // { at, pumps: [{ id, name, raw, state }] }
  let looking = null;
  let problem = null;
  let sought = 0;
  let ticking = null;
  let turn = Promise.resolve();
  const failed = new Map(); // id -> when it last couldn't be told
  const link = () => store.setting("heat_hub");
  const kept = () => store.setting("heat_pumps") || {};
  const pumpOf = (id) => {
    const p = kept()[id] || {};
    return { auto: { ...FIRST, ...p.auto }, run: p.run || {}, log: p.log || [], sent: p.sent || null }; // sent: { state, was }, what BooBooHome sent and the hub's own note before it, as not every hub keeps its note up to date
  };
  const keep = (id, change) => store.setSetting("heat_pumps", { ...kept(), [id]: { ...pumpOf(id), ...change } });
  const note = (id, words) => [{ at: Date.now(), words }, ...pumpOf(id).log].slice(0, 6);
  const talker = () => {
    const l = link();
    if (!l) throw new Problem(400, "Link the Tapo hub first.");
    return (hub = hub || tapo.makeHub({ fetch, address: l.address, login: Buffer.from(store.unseal(l.login), "hex") }));
  };
  /** One change at a time, so a press and the weather can't cross over. */
  function inTurn(work) {
    const now = turn.then(work);
    turn = now.catch(() => {});
    return now;
  }
  /** The hub's address can change when the router restarts. Looks for the same hub at a new one, now and then. */
  async function seek() {
    if (Date.now() - sought < 10 * 60000) return false;
    sought = Date.now();
    const l = link();
    const now = l && (await find()).find((h) => h.mac && h.mac === l.mac);
    if (!now || now.address === l.address || !link()) return false;
    store.setSetting("heat_hub", { ...l, address: now.address });
    hub = null;
    return true;
  }
  async function withHub(work) {
    try {
      const answer = await work(talker());
      problem = null;
      return answer;
    } catch (error) {
      if (error.code === "tapo_away" && (await seek())) return withHub(work);
      if (error instanceof Problem) problem = error.message;
      throw error;
    }
  }
  function read(children) {
    const pumps = children.filter((c) => c && c.model === "AC" && typeof c.device_id === "string" && /^[\w-]{1,100}$/.test(c.device_id)).map((c) => {
      const raw = String(c.ac_status || "");
      let state = lastSent(c);
      const { sent } = pumpOf(c.device_id);
      if (sent) {
        const same = state && ["on", "mode", "temp"].every((k) => state[k] === sent.state[k]);
        if (same || raw === sent.was) state = sent.state;
        else {
          // The hub has sent something since that wasn't from here: someone used the Tapo app.
          keep(c.device_id, { sent: null });
          byHand(c.device_id, "Changed in the Tapo app");
        }
      }
      return { id: c.device_id, name: nameOf(c.nickname) || "Heat pump", raw, state };
    });
    seen = { at: Date.now(), pumps };
  }
  const look = () => (looking = looking || withHub((h) => h.children()).then(read).finally(() => (looking = null)));
  function byHand(id, words) {
    const { auto, run } = pumpOf(id);
    keep(id, { run: { ...run, ours: null, held: auto.on ? stretch(auto, wallClock()) : null }, log: note(id, words) });
  }
  async function tell(id, change) {
    if (!seen || Date.now() - seen.at > LOOK) await look();
    const pump = seen.pumps.find((p) => p.id === id);
    if (!pump) throw new Problem(404, "That heat pump isn't on the Tapo hub any more.");
    if (!pump.state) throw new Problem(400, `Turn "${pump.name}" on and off once in the Tapo app first, so the hub knows how it works.`);
    const state = { ...pump.state, ...change };
    if (!MODES[state.mode]) state.mode = 1;
    state.temp = Math.min(30, Math.max(16, state.temp));
    await withHub((h) => h.send(id, state));
    pump.state = state;
    keep(id, { sent: { state, was: pump.raw } });
    failed.delete(id);
    return state;
  }
  const said = (s) => (s.on ? `On, ${s.mode === 1 ? "heating" : "cooling"} to ${s.temp}°` : "Off");
  /** How warm it is outside: now, or the forecast for this hour when the weather can't be reached. */
  function outside() {
    const w = store.setting("weather_cache");
    if (!w) return null;
    if (Date.now() - w.at < 90 * 60000) return w.now.temp;
    const [day, hour] = [wallClock().slice(0, 10), +wallClock().slice(11, 13)];
    const h = Date.now() - w.at < 12 * 3600000 && w.hours.find((x) => x.date === day && x.hour === hour);
    return h ? h.temp : null;
  }
  async function tick() {
    if (!link()) return;
    let news = false;
    for (const id of Object.keys(kept())) await inTurn(async () => {
      const { auto, run } = pumpOf(id);
      const temp = outside();
      const what = decide(auto, run, temp, wallClock(), Date.now());
      if (!what || Date.now() - (failed.get(id) || 0) < RETRY) return;
      const change = what.on ? { on: true, mode: MODES.indexOf(what.kind), temp: auto[what.kind].to } : { on: false };
      news = true;
      try {
        if (!seen || Date.now() - seen.at > LOOK) await look();
        if (JSON.stringify(pumpOf(id).run) !== JSON.stringify(run)) return; // it was changed in the Tapo app: think again next time
        const state = await tell(id, change);
        const why = what.why === "time" ? "it's the end time" : `${temp}° outside`;
        keep(id, { run: { ...pumpOf(id).run, ours: what.on ? what.kind : null, at: Date.now() }, log: note(id, `${said(state)}: ${why}`) });
      } catch (error) {
        if (!(error instanceof Problem)) console.log(`Heat pumps: ${error.message}`);
        if (error.status === 404 && !what.on) keep(id, { run: {} });
        failed.set(id, Date.now());
      }
    });
    if (news) onChange();
  }
  const tickOnce = () => (ticking = ticking || tick().finally(() => (ticking = null)));
  const whole = (value, label, least, most) => {
    if (!Number.isInteger(value) || value < least || value > most) throw new Problem(400, `${label} must be ${least} to ${most} degrees.`);
    return value;
  };
  const known = (id) => {
    if (typeof id !== "string" || !seen || !seen.pumps.some((p) => p.id === id)) throw new Problem(404, "That heat pump isn't on the Tapo hub any more.");
    return id;
  };

  return {
    status: () => ({ linked: Boolean(link()) }),
    async view() {
      if (!link()) return { linked: false, pumps: [] };
      if (!seen || Date.now() - seen.at > LOOK) await look().catch((error) => { if (!(error instanceof Problem)) throw error; });
      const now = wallClock();
      return {
        linked: true, problem, outside: outside(), town: Boolean(store.setting("place")),
        pumps: (seen ? seen.pumps : []).map((p) => {
          const { auto, run, log } = pumpOf(p.id);
          const here = stretch(auto, now);
          return { id: p.id, name: p.name, state: p.state && { on: p.state.on, mode: MODES[p.state.mode] || "other", temp: p.state.temp, fan: Object.keys(FANS).find((f) => FANS[f] === p.state.fan) || "other" }, auto, held: Boolean(auto.on && here && run.held === here), log };
        }),
      };
    },
    find,
    async link(input) {
      const address = text(input.address, "The hub's address", { max: 40 });
      if (!net.isIPv4(address) || !isHome(address)) throw new Problem(400, "The hub's address looks like 192.168.1.50. It's in the Tapo app, in the hub's settings under Device Info.");
      const email = text(input.email, "Your Tapo email", { max: 200 });
      if (typeof input.password !== "string" || !input.password || input.password.length > 200) throw new Problem(400, "Your Tapo password is needed.");
      let login;
      let about;
      for (const name of new Set([email, email.toLowerCase()])) {
        login = tapo.loginHash(name, input.password);
        const trying = tapo.makeHub({ fetch, address, login });
        try {
          about = await trying.about();
          break;
        } catch (error) {
          if (error.code !== "tapo_login" || name === email.toLowerCase()) throw error;
        }
      }
      if (!/^H110/.test(String(about.model))) throw new Problem(400, `That's a Tapo ${String(about.model || "device").slice(0, 20)}, not the H110 infrared hub.`);
      hub = null;
      seen = null;
      problem = null;
      failed.clear();
      store.setSetting("heat_hub", { address, mac: tapo.macOf(about.mac), login: store.seal(login.toString("hex")) });
      onChange();
      await look();
      return { pumps: seen.pumps.length };
    },
    unlink() {
      store.setSetting("heat_hub", null);
      store.setSetting("heat_pumps", null);
      hub = null;
      seen = null;
      problem = null;
      onChange();
    },
    /** Someone pressing a button: on, off, warmer, cooler. */
    set: (input) => inTurn(async () => {
      if (!link()) throw new Problem(400, "Link the Tapo hub first.");
      if (!seen) await look();
      const id = known(input.id);
      const change = {};
      if (input.on !== undefined) change.on = oneOf(input.on, "On", [true, false]);
      if (input.mode !== undefined) change.mode = MODES.indexOf(oneOf(input.mode, "Heat or cool", MODES));
      if (input.temp !== undefined) change.temp = whole(input.temp, "The temperature", 16, 30);
      if (input.fan !== undefined) change.fan = FANS[oneOf(input.fan, "The fan", Object.keys(FANS))];
      if (!Object.keys(change).length) throw new Problem(400, "Nothing to change.");
      const state = await tell(id, change);
      byHand(id, `${said(state)}: by hand`);
      onChange();
    }),
    /** Following the weather. Turning it off leaves the heat pump as it is. */
    auto: (input) => inTurn(async () => {
      if (!seen) await look();
      const id = known(input.id);
      const { auto, run } = pumpOf(id);
      const next = { ...auto };
      if (input.on !== undefined) next.on = oneOf(input.on, "On", [true, false]);
      if (input.rule) {
        const r = input.rule;
        const side = (x, line, least, most) => ({ on: oneOf((x || {}).on, "On", [true, false]), [line]: whole((x || {})[line], "The temperature outside", least, most), to: whole((x || {}).to, "The temperature inside", 16, 30) });
        next.heat = side(r.heat, "below", -10, 25);
        next.cool = side(r.cool, "above", 15, 40);
        if (!next.heat.on && !next.cool.on) throw new Problem(400, "Pick heating, cooling or both.");
        if (next.heat.on && next.cool.on && next.cool.above - next.heat.below < 2 * GAP + 1) throw new Problem(400, "Leave at least 5 degrees between cold enough to heat and hot enough to cool.");
        next.from = time(r.from, "The start") || next.from;
        next.until = time(r.until, "The end") || next.until;
        if (next.from === next.until) throw new Problem(400, "The start and end need to be different times.");
      }
      if (next.on && !store.setting("place")) throw new Problem(400, "Pick your town for the weather first, under More.");
      // A new rule, or turning it on, starts afresh. Only what it turned on itself is still its own to turn off.
      keep(id, { auto: next, run: next.on ? { ours: run.ours || null, held: null, at: input.rule ? 0 : run.at } : {} });
      failed.delete(id);
      if (next.on && run.ours && next[run.ours].to !== auto[run.ours].to) await tell(id, { temp: next[run.ours].to });
      onChange();
      setTimeout(() => tickOnce().catch(() => {}), 0);
    }),
    tick: tickOnce,
  };
}

module.exports = { makeHeat, decide, stretch, lastSent };
