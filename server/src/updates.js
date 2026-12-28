"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { Problem } = require("./util");

const LATEST = "https://github.com/Willy-nz/BooBooHome/releases/latest";
const parts = (v) => v.split(".").map(Number);
/** Whether version a is newer than b. */
function newer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/**
 * Looks for a newer BooBooHome on GitHub, and asks this computer's updater to install it.
 * The server itself can't change its own program: it only leaves a note in requestDir. The updater (a Windows scheduled
 * task, installer/windows/updater.ps1) never touches that folder, which this server could tamper with if it were broken into. It works out for itself what to download, checks it, and says how it's going in statusDir.
 */
function makeUpdates({ version, fetch, requestDir, statusDir, onChange }) {
  let latest = null;
  let tried = 0;
  let trouble = null;
  let running = null;
  const requestFile = requestDir && path.join(requestDir, "request.txt");

  async function look() {
    tried = Date.now();
    const before = latest;
    try {
      const r = await fetch(LATEST, { redirect: "manual", signal: AbortSignal.timeout(10000) });
      const m = /\/releases\/tag\/v(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(r.headers.get("location") || "");
      if (!m) throw new Error(`GitHub answered ${r.status}`);
      latest = m[1];
      trouble = null;
    } catch (error) {
      console.log(`Looking for an update: ${error.message}`);
      trouble = "Couldn't reach GitHub to look for a new version. Try again in a minute.";
    }
    if (latest !== before) onChange();
  }
  const lookOnce = () => (running = running || look().finally(() => (running = null)));
  const ready = () => Boolean(latest && /^\d+\.\d+\.\d+$/.test(version) && newer(latest, version));

  const askedAt = () => {
    try {
      return fs.statSync(requestFile).mtimeMs;
    } catch {
      return 0;
    }
  };
  const status = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(statusDir, "status.json"), "utf8").replace(/^\ufeff/, ""));
    } catch {
      return null;
    }
  };
  /** Takes the note away once the updater has started on it. (It can't: see above.) */
  function tidy() {
    if (!requestDir || !statusDir) return;
    const asked = askedAt();
    const s = asked && status();
    if (s && Date.parse(s.at) >= asked - 1000) fs.rmSync(requestFile, { force: true });
  }
  // A note from before this start has been dealt with, one way or the other.
  if (requestDir) fs.rmSync(requestFile, { force: true });

  function progress() {
    if (!statusDir) return null;
    tidy();
    const asked = askedAt();
    if (asked) {
      if (Date.now() - asked < 5 * 60000) return { state: "waiting", message: "Starting the update…" };
      return { state: "failed", message: "The server's updater didn't start. Restart the server, then try again." };
    }
    const s = status();
    if (!s) return null;
    const at = Date.parse(s.at);
    if (s.state === "working" && !(Date.now() - at < 30 * 60000)) return { state: "failed", message: "The last update stopped part way. Try again." };
    return { state: s.state, message: String(s.message), at };
  }
  return {
    ready,
    tidy,
    poll: () => (Date.now() - tried > 6 * 3600000 ? lookOnce() : null),
    async view({ again = false } = {}) {
      if (again ? Date.now() - tried > 20000 : Date.now() - tried > 3600000) await lookOnce();
      return { version, latest, ready: ready(), canUpdate: Boolean(requestDir), trouble, progress: progress() };
    },
    async start() {
      if (!requestDir) throw new Problem(400, "Updating from here works on the installed Windows server only.");
      await this.view({ again: true });
      if (!ready()) throw new Problem(409, trouble || "You already have the newest version.");
      const now = progress();
      if (now && (now.state === "working" || now.state === "waiting")) return;
      fs.writeFileSync(requestFile, "update please\n");
      onChange();
    },
  };
}
module.exports = { makeUpdates, newer };
