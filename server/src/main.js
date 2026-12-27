"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { openStore } = require("./db");
const { makeApp } = require("./app");
const { today } = require("./util");
const { version } = require("../package.json");

const dataDir = path.resolve(process.env.BOOBOOHOME_DATA || path.join(__dirname, "..", "data"));
const port = Number(process.env.BOOBOOHOME_PORT || 8099);
const screenPort = Number(process.env.BOOBOOHOME_SCREEN_PORT || 8098);

const store = openStore(dataDir);
const app = makeApp({ store, version, screenPort, requestDir: process.env.BOOBOOHOME_UPDATE_REQUEST, statusDir: process.env.BOOBOOHOME_UPDATE_STATUS });

/* `node src/main.js back-up`: a copy of the database the updater can go back to. */
if (process.argv[2] === "back-up") {
  console.log(store.backUp("before-update"));
  app.close();
  store.close();
  process.exit(0);
}

/* `node src/main.js reset-login <username>`: a way back in for someone at the server itself. */
if (process.argv[2] === "reset-login") {
  const users = store.all("select id, username, name, role from users order by id");
  const user = users.find((u) => u.username.toLowerCase() === String(process.argv[3] || "").toLowerCase());
  if (!user) console.log(users.length ? `Usernames here: ${users.map((u) => u.username).join(", ")}` : "There are no logins yet.");
  else console.log(`http://localhost:${port}/#join=${app.auth.makeInvite({ kind: "reset", role: user.role, name: user.name, userId: user.id, hours: 1 })}`);
  app.close();
  store.close();
  process.exit(user ? 0 : 1);
}

const linkFile = path.join(dataDir, "setup-link.txt");
if (!app.auth.hasUsers()) {
  // A new link each start until the first login is made. The installer opens it.
  store.run("delete from invites where kind = 'setup'");
  const token = app.auth.makeInvite({ kind: "setup", role: "admin", name: "", hours: 24 * 30 });
  fs.writeFileSync(linkFile, `http://localhost:${port}/#join=${token}\n`, { mode: 0o600 });
} else fs.rmSync(linkFile, { force: true });

function backUp() {
  try {
    if (store.lastBackup() !== today()) store.backUp();
  } catch (error) {
    console.error("Backup failed:", error.message);
  }
}
const failed = (error) => {
  console.error(`BooBooHome couldn't start: ${error.message}`);
  process.exit(1);
};
app.main.on("error", failed);
app.home.on("error", failed);
app.main.listen(port, "127.0.0.1", () => {
  console.log(`BooBooHome ${version} is running at http://localhost:${port}`);
  app.home.listen(screenPort, "0.0.0.0", () => console.log(`The kitchen screen's address uses port ${screenPort}`));
});
backUp();
setInterval(backUp, 3600000).unref();
app.weather.poll();
app.updates.poll();
app.music.warm();
app.calendar.tohyee.poll();

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  app.close();
  app.main.close();
  app.home.close();
  app.main.closeAllConnections();
  app.home.closeAllConnections();
  store.close();
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(signal, stop);
