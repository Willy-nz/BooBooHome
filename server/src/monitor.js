"use strict";
const os = require("node:os");

/*
 * How the server computer is doing: Plex and what it's streaming, Tohyee, Tohyee TV, and how busy the computer is.
 * It only looks. Each program is asked at the address it answers on, the way any browser on this computer could.
 */
const TOHYEE = "http://localhost:3000";
const TOHYEE_TV = "http://127.0.0.1:34500"; // the port Tohyee TV uses unless it's been changed
const EVERY = 60000;

const totals = () => os.cpus().reduce((t, c) => ({ idle: t.idle + c.times.idle, all: t.all + Object.values(c.times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });

function makeMonitor({ fetch, plex, tohyeeUrl, onChange }) {
  const seen = new Map(); // id -> { state, since, misses, told }
  // Keep five minutes in memory, including when nobody has the page open.
  const history = [];
  let cpu = null;
  let before = totals();
  let last = null; // { at, value }
  let asking = null;

  function sample() {
    const now = totals();
    if (now.all > before.all) cpu = Math.round(Math.max(0, Math.min(1, 1 - (now.idle - before.idle) / (now.all - before.all))) * 100);
    before = now;
    const at = Date.now();
    if (cpu !== null) history.push({ at, cpu, ram: Math.round(100 * (1 - os.freemem() / os.totalmem())) });
    while (history.length && history[0].at < at - 300000) history.shift();
  }
  async function ask(url) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(6000) });
      return { status: r.status, body: await r.json().catch(() => null) };
    } catch {
      return null;
    }
  }
  const DOWN = { state: "down", about: "Not answering" };
  async function lookAtPlex() {
    if (!(await plex.running())) return { ...DOWN, streams: [] };
    if (!plex.status().linked) return { state: "up", about: "Running. Link Plex music to see what's streaming.", streams: [] };
    const streams = await plex.streams();
    if (!streams) return { state: "up", about: "Running, but it won't say what's streaming. That needs the login that owns the Plex server.", streams: [] };
    return { state: "up", about: streams.length ? `${streams.length} streaming` : "Running. Nothing streaming.", streams };
  }
  async function lookAtTohyee() {
    const r = await ask(`${tohyeeUrl() || TOHYEE}/api/health`);
    if (!r || !r.body || !["ok", "degraded"].includes(r.body.status)) return DOWN;
    if (r.body.status === "degraded") return { state: "trouble", about: "Running, but it can't reach its database" };
    return { state: "up", about: r.body.version ? `Online, version ${String(r.body.version).slice(0, 20)}` : "Online" };
  }
  async function lookAtTv() {
    // This address, because Tohyee TV writes the others in its log each time they're read.
    const r = await ask(`${TOHYEE_TV}/channels.json`);
    if (!r || r.status !== 200 || !Array.isArray(r.body)) return DOWN;
    return { state: "up", about: `Online, ${r.body.length} ${r.body.length === 1 ? "channel" : "channels"}` };
  }

  async function look() {
    const [a, b, c] = await Promise.all([lookAtPlex(), lookAtTohyee(), lookAtTv()]);
    const services = [{ id: "plex", name: "Plex", ...a }, { id: "tohyee", name: "Tohyee ERP", ...b }, { id: "tohyee-tv", name: "Tohyee TV", ...c }];
    let news = false;
    for (const s of services) {
      const was = seen.get(s.id) || { state: null, since: 0, misses: 0, told: false, everUp: false };
      if (was.state !== s.state) Object.assign(was, { since: was.state === null ? 0 : Date.now(), state: s.state });
      was.misses = s.state === "up" ? 0 : was.misses + 1;
      was.everUp = was.everUp || s.state === "up";
      // Two misses in a row before it counts, so a restart doesn't set it off. Something never seen running may not be installed.
      const told = was.everUp && was.misses >= 2;
      news = news || told !== was.told;
      was.told = told;
      s.since = was.since;
      seen.set(s.id, was);
    }
    last = { at: Date.now(), value: { services } };
    if (news) onChange();
    return last.value;
  }
  const lookOnce = () => (asking = asking || look().finally(() => (asking = null)));

  const timers = [setInterval(sample, 5000), setInterval(() => lookOnce().catch(() => {}), EVERY)];
  timers.push(setTimeout(sample, 1000));
  for (const t of timers) t.unref();
  return {
    /** The names of programs that were running and have stopped. */
    stopped: () => [["plex", "Plex"], ["tohyee", "Tohyee ERP"], ["tohyee-tv", "Tohyee TV"]].filter(([id]) => seen.get(id) && seen.get(id).told).map(([, name]) => name),
    async view() {
      if (!last || Date.now() - last.at > 3000) await lookOnce();
      const total = os.totalmem();
      return { ...last.value, checkedAt: last.at, computer: { cpu, history: history.slice(), memory: { total, used: total - os.freemem() }, upMinutes: Math.round(os.uptime() / 60) } };
    },
    poll: () => lookOnce().catch(() => {}),
    look: lookOnce,
    close: () => timers.forEach(clearInterval),
  };
}
module.exports = { makeMonitor };
