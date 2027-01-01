"use strict";
const fs = require("node:fs");
const path = require("node:path");
const qrcode = require("qrcode-generator");
const { Problem, text, oneOf } = require("./util");

/** A QR code as rows of 1s and 0s, for the server's window to draw. */
function qrRows(value) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (__, x) => (qr.isDark(y, x) ? "1" : "0")).join(""));
}
/** The https address phones use, or null when phone access is off. */
function publicAddress(dataDir) {
  try {
    const url = new URL(fs.readFileSync(path.join(dataDir, "public-url.txt"), "utf8").trim());
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The Logins page in the server's own window. It's never on the web: the window runs this as a command (main.js), after Windows has
 * asked for an administrator's permission. Nobody's password or codes are shown; a new login or a reset is a link that works once.
 */
function manageLogins(store, auth, port, job) {
  const find = () => {
    const user = store.get("select id, username, name, role from users where id = ?", Number(job.id) || 0);
    if (!user) throw new Problem(404, "That login has already been removed.");
    return user;
  };
  const withLink = (name, hours, token) => {
    const address = publicAddress(store.dataDir);
    const link = `${address || `http://localhost:${port}`}/#join=${token}`;
    return { for: name, hours, link, qr: address ? qrRows(link) : null };
  };
  const work = {
    list: () => null,
    add() {
      if (!auth.hasUsers()) throw new Problem(400, "Make the first login first: choose Set up BooBooHome.");
      const name = text(job.name, "Their name", { max: 40 });
      const role = oneOf(job.role, "What they can use", ["admin", "member"]);
      return withLink(name, 72, auth.makeInvite({ kind: "invite", role, name, hours: 72 }));
    },
    reset() {
      const user = find();
      return withLink(user.name, 24, auth.makeInvite({ kind: "reset", role: user.role, name: user.name, userId: user.id, hours: 24 }));
    },
    remove() {
      const user = find();
      store.tx(() => {
        // Without an admin nobody could change the settings again.
        if (user.role === "admin" && store.get("select count(*) as n from users where role = 'admin'").n < 2) throw new Problem(400, `${user.name} is the only admin, so that login has to stay. Add another admin first.`);
        store.run("delete from users where id = ?", user.id);
      });
      store.setSetting(`home_layout_user_${user.id}`, null);
      return null;
    },
  };
  let link = null;
  let error = null;
  try {
    if (!job || !Object.hasOwn(work, job.do)) throw new Problem(400, "BooBooHome doesn't know that job.");
    link = work[job.do]();
  } catch (problem) {
    if (!(problem instanceof Problem)) throw problem;
    error = problem.message;
  }
  const users = store.all("select u.id, u.username, u.name, u.role, coalesce((select max(last_seen) from sessions s where s.user_id = u.id), 0) as seenAt from users u order by u.id");
  return { error, users, link };
}

module.exports = { qrRows, publicAddress, manageLogins };
