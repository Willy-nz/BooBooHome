"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const qrcode = require("qrcode-generator");
const { Problem, sha256, newToken, text, oneOf, wallClock, Limiter, addressKey } = require("./util");
const { makeAuth } = require("./auth");
const { makeCalendar } = require("./calendar");
const { makeWorkShare } = require("./work-share");
const { makeStock } = require("./stock");
const { makeKitchenAi } = require("./kitchen-ai");
const { makeKitchenPhotos } = require("./kitchen-photos");
const { makeReports } = require("./reports");
const { makeWeather } = require("./weather");
const { makeHouse } = require("./house");
const { cleanJpeg } = require("./photos");
const { makeLibrary } = require("./library");
const { makeUpdates } = require("./updates");
const { makeMusic } = require("./music");
const { makeMonitor } = require("./monitor");
const { makeCameras } = require("./cameras");
const { makeHeat } = require("./heat");
const { makeLists } = require("./lists");
const { makeMeals } = require("./meals");
const { readLayout, FRAME_LAYOUT, PHONE_LAYOUT } = require("./layout");

const THEMES = ["lilac", "mist", "sage", "plum", "oat", "night"];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".mp4": "video/mp4" };
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

function qrPicture(value) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  return `data:image/svg+xml;base64,${Buffer.from(qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true })).toString("base64")}`;
}
/** The same picture as rows of 1s and 0s, for the server's window to draw. */
function qrRows(value) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (__, x) => (qr.isDark(y, x) ? "1" : "0")).join(""));
}
/** This computer's addresses on the home network. */
function homeAddresses() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vethernet|virtual|docker|wsl|tailscale|loopback/i.test(name)) continue;
    for (const a of list) if (a.family === "IPv4" && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) found.push(a.address);
  }
  return found;
}

/**
 * BooBooHome's two doors:
 *   main   127.0.0.1 only. People sign in here: at the server itself, or over https through Tailscale.
 *   home   the home network, plain http. Only a kitchen screen that a parent has linked; nobody can sign in here.
 */
function makeApp({ store, version, fetch = globalThis.fetch, screenPort = 8098, requestDir = null, statusDir = null, choicesDir = null, sonosOptions, findHubs, fetchPage, cameraOptions }) {
  const auth = makeAuth(store);
  const startedAt = Date.now();
  const live = new Set();
  const tell = (what) => {
    for (const client of live) client.response.write(`event: changed\ndata: ${what}\n\n`);
  };
  const dropClients = (test) => {
    for (const client of live) if (test(client)) client.response.end();
  };
  const calendar = makeCalendar(store, { fetch, onChange: () => tell("events") });
  const reports = makeReports(store, { fetch, linkedUrl: () => calendar.tohyee.status().url || null, onChange: () => tell("reports") });
  const weather = makeWeather(store, { fetch, onChange: () => tell("weather") });
  const house = makeHouse(store);
  const library = makeLibrary(store, { choicesDir, onFrame: () => tell("photos"), onState: () => tell("state") });
  const workShare = makeWorkShare(store, { library });
  const music = makeMusic(store, { fetch, version, screenPort, sonosOptions, onChange: () => tell("music") });
  const monitor = makeMonitor({ fetch, plex: music.plex, tohyeeUrl: () => calendar.tohyee.status().url, onChange: () => tell("state") });
  const lists = makeLists(store);
  const meals = makeMeals(store, { lists, fetchPage });
  const stock = makeStock(store);
  const kitchenPhotos = makeKitchenPhotos(store);
  const kitchenAi = makeKitchenAi(store, { stock, lists, meals, photos: kitchenPhotos });
  const heat = makeHeat(store, { fetch, find: findHubs, onChange: () => tell("heat") });
  const cameras = makeCameras(store, { ...cameraOptions, onChange: () => tell("cameras"), onBell: (id) => tell(`bell ${id}`) });
  const updates = makeUpdates({ version, fetch, requestDir, statusDir, onChange: () => tell("state") });

  const pairing = new Map(); // secret hash -> { code, until, token }
  const pairLimit = new Limiter(20, 10 * 60000);
  const codeLimit = new Limiter(20, 10 * 60000);

  const publicDir = path.join(__dirname, "..", "public");
  const files = new Map();
  (function load(dir, base) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) load(path.join(dir, entry.name), `${base}${entry.name}/`);
      else {
        const body = fs.readFileSync(path.join(dir, entry.name));
        files.set(`${base}${entry.name}`, { body, type: TYPES[path.extname(entry.name)] || "application/octet-stream", etag: `"${sha256(body).slice(0, 20)}"` });
      }
    }
  })(publicDir, "/");

  /** The drawings there are for the fridge: "fridge", "freezer", "pantry" and "food/<name>". Anything without one gets a plain icon. */
  const kitchenArt = [...files.keys()].map((f) => /^\/kitchen\/([a-z/-]+)\.webp$/.exec(f)).filter(Boolean).map((m) => m[1]);

  const people = () => store.all("select id, name, kind, colour from people order by sort, id");
  const household = () => ({ colourBy: store.setting("colour_by", "person"), place: (store.setting("place") || {}).name || null });
  const readPublicAddress = () => {
    try {
      const url = new URL(fs.readFileSync(path.join(store.dataDir, "public-url.txt"), "utf8").trim());
      return url.protocol === "https:" ? url.origin : null;
    } catch {
      return null;
    }
  };

  const linkLimit = new Limiter(40, 10 * 60000);
  const layoutOf = (c) => (c.user ? `home_layout_user_${c.user.id}` : `home_layout_screen_${c.screen.id}`);
  const homeChanged = (answer) => { tell("home"); return answer || { ok: true }; };
  /* ---- Routes: "METHOD /path" -> [who may, work]. "anyone", "signed" (a person), "admin", "family" (a person or a linked screen), "house" (an admin or a linked screen). ---- */
  const routes = {
    "GET /api/health": ["anyone", () => ({ ok: true, version })],
    "GET /api/state": ["anyone", (c) => {
      const base = { version, clock: wallClock(), setupNeeded: !auth.hasUsers(), door: c.door };
      if (c.user) return { ...base, me: auth.publicUser(c.user), people: people(), household: household(), house: house.at(), tohyee: calendar.tohyee.status(), reports: reports.status(), music: music.status(), heat: heat.status(), cameras: cameras.status(), updateReady: c.user.role === "admin" && updates.ready(), stopped: c.user.role === "admin" ? monitor.stopped() : [], screens: c.user.role === "admin" ? store.get("select count(*) as n from screens").n : 0, library: library.summary() };
      if (c.screen) return { ...base, screen: { id: c.screen.id, name: c.screen.name, theme: c.screen.theme }, people: people(), household: household(), house: house.at(), tohyee: calendar.tohyee.status(), reports: reports.status(), music: music.status(), heat: heat.status(), cameras: cameras.status(), updateReady: updates.ready(), stopped: monitor.stopped() };
      return base;
    }],

    /* Logins */
    "POST /api/join/look": ["anyone", (c) => {
      needMain(c);
      auth.limitAddress(c.address);
      const invite = auth.lookAtInvite(c.body.token);
      return { ...invite, qr: qrPicture(invite.uri) };
    }],
    "POST /api/join": ["anyone", async (c) => {
      needMain(c);
      auth.limitAddress(c.address);
      const made = await auth.useInvite(c.body, c.device);
      fs.rmSync(path.join(store.dataDir, "setup-link.txt"), { force: true });
      dropClients((client) => client.userId === made.userId);
      c.setCookie(made.session);
      c.setKnown(auth.knownDevice());
      return { backupCodes: made.backupCodes };
    }],
    "POST /api/sign-in": ["anyone", async (c) => {
      needMain(c);
      auth.limitAddress(c.address, c.known);
      c.setCookie(await auth.signIn(c.body, c.device, c.known));
      if (!c.remembered) c.setKnown(auth.knownDevice());
      return { ok: true };
    }],
    "POST /api/sign-in/start": ["anyone", async (c) => {
      needMain(c);
      auth.limitAddress(c.address, c.known);
      return { ticket: await auth.startSignIn(c.body, c.known) };
    }],
    "POST /api/sign-in/finish": ["anyone", async (c) => {
      needMain(c);
      auth.limitAddress(c.address, c.known);
      c.setCookie(await auth.finishSignIn(c.body, c.device));
      if (!c.remembered) c.setKnown(auth.knownDevice());
      return { ok: true };
    }],
    "POST /api/sign-out": ["signed", (c) => {
      auth.signOut(c.token);
      dropClients((client) => client.key === c.key);
      c.clearCookie();
      return { ok: true };
    }],
    "POST /api/me": ["signed", (c) => {
      if (c.body.theme !== undefined) store.run("update users set theme = ? where id = ?", oneOf(c.body.theme, "Colour", THEMES), c.user.id);
      return { ok: true };
    }],
    "POST /api/me/password": ["signed", async (c) => {
      auth.limitAddress(c.address);
      await auth.changePassword(c.user, c.body);
      dropClients((client) => client.userId === c.user.id && client.key !== c.key);
      return { ok: true };
    }],
    "GET /api/logins": ["admin", () => ({ users: store.all("select id, username, name, role from users order by id"), publicAddress: readPublicAddress() })],
    "POST /api/logins/invite": ["admin", (c) => {
      const name = text(c.body.name, "Their name", { max: 40 });
      const token = auth.makeInvite({ kind: "invite", role: oneOf(c.body.role, "What they can do", ["admin", "member"]), name, hours: 72, by: c.user.id });
      return inviteAnswer(c, token);
    }],
    "POST /api/logins/:id/reset": ["admin", (c) => {
      const user = store.get("select * from users where id = ?", c.params.id);
      if (!user) throw new Problem(404, "That login has been removed.");
      return inviteAnswer(c, auth.makeInvite({ kind: "reset", role: user.role, name: user.name, userId: user.id, hours: 24, by: c.user.id }));
    }],
    "DELETE /api/logins/:id": ["admin", (c) => {
      if (Number(c.params.id) === c.user.id) throw new Problem(400, "You can't remove your own login.");
      if (!store.run("delete from users where id = ?", c.params.id).changes) throw new Problem(404, "That login has already been removed.");
      store.setSetting(`home_layout_user_${Number(c.params.id)}`, null);
      dropClients((client) => client.userId === Number(c.params.id));
      return { ok: true };
    }],

    /* The kitchen screen */
    "POST /api/pair/start": ["anyone", (c) => {
      for (const [k, p] of pairing) if (p.until < Date.now()) pairing.delete(k);
      // Each door has its own share, so nobody on the internet can use up the codes the kitchen screen needs.
      const waiting = [...pairing.values()].filter((p) => p.door === c.door).length;
      if (!pairLimit.take(`${c.door} ${c.address}`) || waiting >= 30) throw new Problem(429, "Too many tries. Wait ten minutes, then try again.");
      const secret = newToken();
      const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      const code = Array.from({ length: 6 }, () => chars[crypto.randomInt(chars.length)]).join("");
      pairing.set(sha256(secret), { code, door: c.door, until: Date.now() + 10 * 60000 });
      return { secret, code };
    }],
    "POST /api/pair/check": ["anyone", (c) => {
      const key = sha256(String(c.body.secret || ""));
      const p = pairing.get(key);
      if (!p || p.until < Date.now()) return { gone: true };
      if (!p.token) return { waiting: true };
      pairing.delete(key);
      c.setCookie(p.token);
      return { linked: true };
    }],
    "GET /api/screens": ["admin", () => ({ screens: store.all("select id, name, theme, last_seen as lastSeen from screens order by id"), addresses: homeAddresses().map((a) => `http://${a}:${screenPort}`) })],
    "POST /api/screens": ["admin", (c) => {
      if (!codeLimit.take(`user-${c.user.id}`)) throw new Problem(429, "Too many tries. Wait ten minutes, then try again.");
      const name = text(c.body.name, "The screen's name", { max: 40 });
      const code = String(c.body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const p = [...pairing.values()].find((x) => x.code === code && !x.token && x.until > Date.now());
      if (!p) throw new Problem(400, "That code didn't match. Check the letters on the screen and try again.");
      p.token = newToken();
      store.run("insert into screens (name, token_hash, created_at, last_seen) values (?,?,?,?)", name, sha256(p.token), wallClock(), Date.now());
      return { ok: true };
    }],
    "DELETE /api/screens/:id": ["admin", (c) => {
      store.run("delete from screens where id = ?", c.params.id);
      dropClients((client) => client.screenId === Number(c.params.id));
      return { ok: true };
    }],
    "POST /api/screen/theme": ["family", (c) => {
      if (!c.screen) throw new Problem(400, "Change your own colours under More.");
      store.run("update screens set theme = ? where id = ?", oneOf(c.body.theme, "Colour", THEMES), c.screen.id);
      return { ok: true };
    }],

    /* The family */
    "POST /api/people": ["admin", (c) => {
      if (people().length >= 12) throw new Problem(400, "There's room for 12 people and pets.");
      const p = personFields(c.body);
      const id = store.run("insert into people (name, kind, colour, sort) values (?,?,?,(select coalesce(max(sort),0)+1 from people))", p.name, p.kind, p.colour).lastInsertRowid;
      tell("state");
      return { id: Number(id) };
    }],
    "PATCH /api/people/:id": ["admin", (c) => {
      const p = personFields(c.body);
      if (!store.run("update people set name = ?, kind = ?, colour = ? where id = ?", p.name, p.kind, p.colour, c.params.id).changes) throw new Problem(404, "They've been taken out already.");
      tell("state");
      return { ok: true };
    }],
    "POST /api/people/order": ["admin", (c) => {
      if (!Array.isArray(c.body.ids) || c.body.ids.length > 12) throw new Problem(400, "Try that again.");
      store.tx(() => c.body.ids.forEach((id, i) => store.run("update people set sort = ? where id = ?", i + 1, Number(id) || 0)));
      tell("state");
      return { ok: true };
    }],
    "DELETE /api/people/:id": ["admin", (c) => {
      store.run("delete from people where id = ?", c.params.id);
      tell("state");
      return { ok: true };
    }],
    "POST /api/household": ["admin", (c) => {
      store.setSetting("colour_by", oneOf(c.body.colourBy, "Colour by", ["person", "type"]));
      tell("state");
      return { ok: true };
    }],

    /* Calendar */
    "GET /api/events": ["family", (c) => calendar.list(c.query.get("from"), c.query.get("to"))],
    "POST /api/events": ["family", async (c) => changed("events", { event: await calendar.add(c.body) })],
    "PATCH /api/events/:id": ["family", async (c) => changed("events", { event: await calendar.change(c.params.id, c.body) })],
    "POST /api/events/:id/move-one": ["family", async (c) => changed("events", { event: await calendar.moveOne(c.params.id, c.body) })],
    "DELETE /api/events/:id": ["family", async (c) => {
      await calendar.remove(c.params.id, c.query.get("version"), c.query.get("onDate"));
      return changed("events", { ok: true });
    }],
    "GET /api/work-share": ["admin", () => workShare.status()],
    "POST /api/work-share": ["admin", (c) => workShare.start(c.user.name, c.body.kitchen === true ? { kitchen: true } : {})],
    "PUT /api/work-share": ["admin", (c) => {
      workShare.setKitchen(c.body.kitchen);
      return workShare.status();
    }],
    "DELETE /api/work-share": ["admin", () => {
      workShare.stop();
      return workShare.status();
    }],
    "POST /api/tohyee": ["admin", async (c) => {
      const organisation = await calendar.tohyee.connect(c.body.url, c.body.key);
      tell("state");
      return changed("events", { organisation });
    }],
    "DELETE /api/tohyee": ["admin", () => {
      calendar.tohyee.disconnect();
      tell("state");
      return changed("events", { ok: true });
    }],

    /* Reports from Tohyee. Amounts of money are only for admins, unless one of them has turned them on for everyone at home. */
    "GET /api/reports": ["family", (c) => reports.view(Boolean(c.user && c.user.role === "admin"))],
    "GET /api/reports/choices": ["admin", () => reports.choices()],
    "POST /api/reports/start": ["admin", async (c) => ({ go: await reports.start(c.origin, c.body.address) })],
    "PUT /api/reports": ["admin", async (c) => {
      await reports.choose(c.body);
      tell("state");
      return { ok: true };
    }],
    "DELETE /api/reports": ["admin", async () => {
      await reports.unlink();
      tell("state");
      return { ok: true };
    }],

    /* Home: its widgets, to-dos, things due, groceries, habits and meals. All of it is for the whole family, from phones and the kitchen screen. */
    /* The Eufy cameras */
    "GET /api/cameras": ["family", () => cameras.all()],
    "POST /api/cameras/link": ["admin", async (c) => {
      if (!linkLimit.take(`eufy ${c.user.id}`)) throw new Problem(429, "Too many tries. Wait ten minutes, then try again.");
      const answer = await cameras.link(c.body);
      if (answer.linked) tell("state");
      return answer;
    }],
    "POST /api/cameras/answer": ["admin", async (c) => {
      const answer = await cameras.answer(c.body);
      if (answer.linked) tell("state");
      return answer;
    }],
    "DELETE /api/cameras/link": ["admin", async () => { const answer = await cameras.unlink(); tell("state"); return answer; }],

    "GET /api/home": ["family", (c) => ({ ...lists.all(c), ...meals.all(), stock: stock.all(), kitchenPhotos: kitchenPhotos.all(), kitchenLook: store.setting("kitchen_look"), aiFridge: workShare.status().kitchen, art: kitchenArt, layout: store.setting(layoutOf(c), c.user ? PHONE_LAYOUT : FRAME_LAYOUT), rest: store.setting("home_rest", "home") })],
    "PUT /api/home/layout": ["family", (c) => { store.setSetting(layoutOf(c), readLayout(c.body.layout)); return homeChanged(); }],
    "PUT /api/home/rest": ["house", (c) => { store.setSetting("home_rest", oneOf(c.body.rest, "What it shows", ["home", "photos"])); return homeChanged(); }],
    "POST /api/todos": ["family", (c) => homeChanged(lists.addTodo(c.body, c))],
    "PATCH /api/todos/:id": ["family", (c) => homeChanged(lists.changeTodo(c.params.id, c.body, c))],
    "POST /api/todos/:id/tick": ["family", (c) => homeChanged(lists.tickTodo(c.params.id, c.body, c))],
    "DELETE /api/todos/:id": ["family", (c) => homeChanged(lists.removeTodo(c.params.id, c))],
    "POST /api/groceries": ["family", (c) => homeChanged(lists.addGroceries(c.body, c))],
    "POST /api/groceries/clear": ["family", () => homeChanged(lists.clearGot())],
    "PATCH /api/groceries/:id": ["family", (c) => homeChanged(lists.changeGrocery(c.params.id, c.body))],
    "DELETE /api/groceries/:id": ["family", (c) => homeChanged(lists.removeGrocery(c.params.id))],
    "POST /api/stock": ["family", (c) => homeChanged(stock.add(c.body, c.user ? c.user.name : "the kitchen"))],
    "POST /api/stock/put-away": ["family", (c) => homeChanged(stock.putAway(c.user ? c.user.name : "the kitchen"))],
    "DELETE /api/kitchen-photos/:id": ["family", (c) => homeChanged(kitchenPhotos.remove(c.params.id))],
    "POST /api/kitchen-look/read": ["family", () => {
      store.setSetting("kitchen_look", null);
      return homeChanged();
    }],
    "PATCH /api/stock/:id": ["family", (c) => homeChanged(stock.change(c.params.id, c.body))],
    "POST /api/stock/:id/gone": ["family", (c) => homeChanged(stock.gone(c.params.id, c.body))],
    "POST /api/habits": ["family", (c) => homeChanged(lists.addHabit(c.body, c))],
    "PATCH /api/habits/:id": ["family", (c) => homeChanged(lists.changeHabit(c.params.id, c.body, c))],
    "POST /api/habits/:id/tick": ["family", (c) => homeChanged(lists.tickHabit(c.params.id, c.body, c))],
    "DELETE /api/habits/:id": ["family", (c) => homeChanged(lists.removeHabit(c.params.id, c))],
    "POST /api/meals": ["family", (c) => homeChanged(meals.add(c.body))],
    "POST /api/meals/link": ["signed", async (c) => {
      if (!linkLimit.take(String(c.user.id))) throw new Problem(429, "That's a lot of links at once. Try again in ten minutes.");
      return homeChanged(await meals.fromLink(c.body));
    }],
    "PATCH /api/meals/:id": ["family", (c) => homeChanged(meals.change(c.params.id, c.body))],
    "DELETE /api/meals/:id": ["family", (c) => homeChanged(meals.remove(c.params.id))],
    "POST /api/plan": ["family", (c) => homeChanged(meals.plan(c.body))],
    "POST /api/plan/move": ["family", (c) => homeChanged(meals.move(c.body))],
    "POST /api/plan/shop": ["family", (c) => homeChanged(meals.shop(c.body, c))],

    /* Heat pumps. Anyone in the family can press the buttons; the rules for following the weather are for admins. */
    "GET /api/heat": ["family", () => heat.view()],
    "POST /api/heat": ["family", async (c) => {
      await heat.set(c.body);
      return heat.view();
    }],
    "POST /api/heat/auto": ["family", async (c) => {
      await heat.auto({ id: c.body.id, on: c.body.on });
      return heat.view();
    }],
    "PUT /api/heat/rule": ["admin", async (c) => {
      await heat.auto({ id: c.body.id, on: true, rule: c.body.rule || {} });
      return heat.view();
    }],
    "POST /api/heat/find": ["admin", async () => ({ hubs: (await heat.find()).map((x) => ({ address: x.address, model: x.model, ready: x.ready })) })],
    "POST /api/heat/link": ["admin", async (c) => {
      const r = await heat.link(c.body);
      tell("state");
      return r;
    }],
    "DELETE /api/heat": ["admin", () => {
      heat.unlink();
      tell("state");
      return { ok: true };
    }],

    /* Weather */
    "GET /api/weather": ["family", () => {
      weather.poll();
      return { weather: weather.view(), place: household().place };
    }],
    "GET /api/places": ["admin", async (c) => ({ places: await weather.search(c.query.get("name")) })],
    "POST /api/place": ["admin", async (c) => {
      await weather.setPlace(c.body);
      tell("state");
      return { weather: weather.view() };
    }],

    "DELETE /api/house": ["admin", () => {
      house.remove();
      tell("state");
      return { ok: true };
    }],

    /* Photos */
    "GET /api/photos": ["family", (c) => {
      // The kitchen screen says what shape it is, so phones can show how a photo will sit on it.
      const [w, h] = [Number(c.query.get("w")), Number(c.query.get("h"))];
      if (c.screen && w > 200 && h > 200 && w < 10000 && h < 10000) {
        const shape = Math.round((w / h) * 1000) / 1000;
        if (store.setting("frame_shape") !== shape) store.setSetting("frame_shape", shape);
      }
      return { photos: library.frame(), shape: store.setting("frame_shape", 0.563) };
    }],
    "DELETE /api/photos/:id": ["signed", async (c) => {
      await library.takeOff(c.params.id);
      return { ok: true };
    }],
    "GET /api/library": ["signed", (c) => ({ ...library.list(c.query.get("folder"), c.query.get("before"), { only: c.query.get("only"), album: c.query.get("album"), month: c.query.get("month") }), about: library.summary() })],
    "GET /api/library/shape": ["signed", (c) => library.shape(c.query.get("folder"))],
    "GET /api/library/next": ["signed", (c) => ({ items: library.next(c.query.get("folder"), c.query.get("what")) })],
    "POST /api/library/have": ["signed", (c) => ({ have: library.have(c.body) })],
    "GET /api/library/alike": ["signed", (c) => library.alike(c.query.get("folder"), c.query.get("skip"))],
    "POST /api/library/live": ["admin", (c) => library.dropLive(c.body.folder, c.user.name)],
    "POST /api/library/crops": ["signed", (c) => library.suggestCrops(c.body)],
    "POST /api/library/crop": ["signed", (c) => library.cropOne(c.body, c.user)],
    "GET /api/library/bin": ["admin", () => library.bin()],
    "POST /api/library/restore": ["admin", (c) => library.restore(c.body.ids)],
    "POST /api/library/empty": ["admin", () => library.emptyBin()],
    // Deleting is only for admins.
    "POST /api/library/many": ["signed", (c) => {
      if (c.body.do === "delete" && c.user.role !== "admin") throw new Problem(403, "Only an admin login can delete photos.");
      return library.many(c.body, c.user);
    }],
    "POST /api/library/:id/focus": ["signed", (c) => {
      library.setFocus(c.params.id, c.body);
      return { ok: true };
    }],
    "POST /api/library/start": ["signed", (c) => library.startSending(c.body, c.user)],
    "POST /api/library/finish": ["signed", (c) => library.finishSending(c.body.key, c.user)],
    "POST /api/library/:id/frame": ["signed", async (c) => {
      await library.setFrame(c.params.id, c.body.on === true, c.user.name);
      return { ok: true };
    }],

    /* Music */
    "GET /api/music/now": ["family", () => music.now()],
    "GET /api/music/browse": ["family", (c) => music.plex.browse(c.query.get("what"), c.query.get("q"), c.query.get("from"))],
    "GET /api/music/inside": ["family", async (c) => ({ items: await music.plex.inside(c.query.get("kind"), c.query.get("id")) })],
    "POST /api/music/play": ["family", (c) => music.play(c.body)],
    "GET /api/music/picks": ["family", () => music.picks()],
    "POST /api/music/picks/play": ["family", (c) => music.playPick(c.body)],
    "POST /api/music/links": ["signed", async (c) => {
      await music.addLink(c.body);
      return music.picks();
    }],
    "DELETE /api/music/links/:id": ["signed", (c) => {
      music.removeLink(c.params.id);
      return music.picks();
    }],
    "POST /api/music/control": ["family", (c) => music.control(c.body)],
    "POST /api/music/volume": ["family", (c) => music.volume(c.body)],
    "POST /api/music/room": ["family", (c) => music.room(c.body)],
    "POST /api/music/plex/start": ["admin", () => music.plex.startLink()],
    "POST /api/music/plex/check": ["admin", async () => {
      const r = await music.plex.checkLink();
      if (r.linked) tell("state");
      return r;
    }],
    "DELETE /api/music/plex": ["admin", () => {
      music.plex.unlink();
      tell("state");
      return { ok: true };
    }],

    /* Updates */
    "GET /api/monitor": ["house", () => monitor.view()],
    "GET /api/update": ["house", (c) => updates.view({ again: c.query.get("again") === "1" })],
    "POST /api/update": ["house", async () => {
      await updates.start();
      return updates.view();
    }],

    /* The window on the server itself (installer/windows/tray). No sign-in, so only what's fine for anyone sitting there to see. */
    "GET /api/window": ["window", async () => {
      const address = readPublicAddress();
      const seen = store.get("select count(*) as n, max(last_seen) as at from screens");
      const t = calendar.tohyee.status();
      return {
        version, startedAt, setupNeeded: !auth.hasUsers(), publicAddress: address, qr: address ? qrRows(address) : null,
        screenAddresses: homeAddresses().map((a) => `http://${a}:${screenPort}`), screens: seen.n, screenSeenAt: seen.at || 0,
        lastBackup: store.lastBackup(), tohyeeLinked: t.linked, tohyeeProblem: t.problem || null, update: await updates.view(), photos: library.status(),
      };
    }],
    "POST /api/window/update": ["window", async () => {
      await updates.start();
      return updates.view();
    }],
    "POST /api/window/check": ["window", () => updates.view({ again: true })],
    "POST /api/window/photos-copy": ["window", () => {
      library.copyNow();
      return { ok: true };
    }],
    "POST /api/window/photos-look": ["window", async () => {
      await library.look();
      return { ok: true };
    }],
    "POST /api/window/backup": ["window", () => ({ file: store.backUp() })],

    "GET /api/server": ["admin", () => ({ version, publicAddress: readPublicAddress(), lastBackup: store.lastBackup(), dataDir: store.dataDir })],
  };
  function inviteAnswer(c, token) {
    const link = `${readPublicAddress() || c.origin}/#join=${token}`;
    return { link, qr: qrPicture(link), atServerOnly: link.startsWith("http://") };
  }
  function changed(what, answer) {
    tell(what);
    return answer;
  }
  function personFields(body) {
    const colour = Number(body.colour);
    if (!Number.isInteger(colour) || colour < 0 || colour > 7) throw new Problem(400, "Pick a colour.");
    return { name: text(body.name, "Name", { max: 30 }), kind: oneOf(body.kind, "Who they are", ["adult", "child", "pet"]), colour };
  }
  function needMain(c) {
    if (c.door !== "main") throw new Problem(403, "Sign in at BooBooHome's https address, not this one. This address is only for the kitchen screen.");
  }

  const table = Object.entries(routes).map(([name, [who, work]]) => {
    const [method, where] = name.split(" ");
    const keys = [];
    const pattern = new RegExp(`^${where.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([A-Za-z0-9:-]{1,64})"))}$`);
    return { method, pattern, keys, who, work };
  });

  function readBody(request, max) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      request.on("data", (chunk) => {
        size += chunk.length;
        if (size > max) {
          reject(new Problem(413, "That's too big."));
          request.pause();
        } else chunks.push(chunk);
      });
      request.on("end", () => resolve(Buffer.concat(chunks)));
      request.on("error", reject);
    });
  }

  /** Sends a photo or video as it is, or the part of it a player asks for. */
  function sendFile(request, response, { file, name, type, bytes }, save) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || "");
    let from = 0;
    let to = bytes - 1;
    if (m && (m[1] || m[2])) {
      from = m[1] ? Number(m[1]) : Math.max(0, bytes - Number(m[2]));
      if (m[1] && m[2]) to = Math.min(to, Number(m[2]));
      if (from > to) {
        response.writeHead(416, { "content-range": `bytes */${bytes}` });
        return response.end();
      }
    }
    const part = Boolean(m && (m[1] || m[2]));
    response.writeHead(part ? 206 : 200, {
      "content-type": type, "content-length": to - from + 1, "accept-ranges": "bytes", "cache-control": "private, no-store", ...(part ? { "content-range": `bytes ${from}-${to}/${bytes}` } : {}),
      "content-disposition": `${save ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    });
    if (request.method === "HEAD") return response.end();
    const stream = fs.createReadStream(file, { start: from, end: to });
    stream.on("error", () => response.destroy());
    response.on("close", () => stream.destroy());
    return stream.pipe(response);
  }

  function handler(door) {
    return async (request, response) => {
      for (const [k, v] of Object.entries(HEADERS)) response.setHeader(k, v);
      const json = (status, body) => {
        response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...(status === 413 ? { connection: "close" } : {}) });
        response.end(JSON.stringify(body));
      };
      try {
        const host = String(request.headers.host || "").toLowerCase();
        const name = host.replace(/:\d+$/, "");
        const atServer = name === "localhost" || name === "127.0.0.1";
        // Only names that are really this server's, so another website can't point its own name here.
        const okHost = door === "main" ? atServer || /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(name) : net.isIPv4(name) || /^[a-z0-9-]+(\.local|\.lan|\.home)?$/.test(name);
        if (!okHost) return json(421, { error: "That isn't one of BooBooHome's addresses." });
        const secure = door === "main" && !atServer;
        const origin = `${secure ? "https" : "http"}://${host}`;
        const url = new URL(request.url, "http://x");
        const reading = request.method === "GET" || request.method === "HEAD";
        // Tohyee's server has a key instead of a cookie, so there's no page to check it came from.
        const aiPhoto = door === "main" && reading && /^\/api\/kitchen\/v1\/photo\/([0-9a-f]{24})$/.exec(url.pathname);
        const forAi = Boolean(aiPhoto) || (door === "main" && url.pathname === "/api/kitchen/v1" && (request.method === "GET" || request.method === "POST"));
        if (!reading && !forAi && request.headers.origin !== origin) return json(403, { error: "That didn't come from BooBooHome." });

        const cookieName = `${secure ? "__Host-" : ""}booboo${door === "home" ? "-screen" : ""}`;
        const cookies = Object.fromEntries(String(request.headers.cookie || "").split(";").map((p) => p.trim().split(/=(.*)/s).slice(0, 2)));
        const token = cookies[cookieName] || null;
        const user = door === "main" && token ? auth.user(token) : null;
        let screen = null;
        if (token && !user) {
          screen = store.get("select id, name, theme, last_seen from screens where token_hash = ?", sha256(token)) || null;
          if (screen && screen.last_seen < Date.now() - 60000) store.run("update screens set last_seen = ? where id = ?", Date.now(), screen.id);
        }
        const cookie = (value, age, called = cookieName) => response.appendHeader("set-cookie", `${called}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`);
        const knownName = `${secure ? "__Host-" : ""}booboo-known`;
        const remembered = door === "main" && auth.isKnown(cookies[knownName]);
        const passedOn = Object.keys(request.headers).some((k) => k.startsWith("x-forwarded-") || k.startsWith("tailscale-"));
        // Browsers keep to https for this name from now on.
        if (secure) response.setHeader("strict-transport-security", "max-age=31536000");
        const forwarded = String(request.headers["x-forwarded-for"] || "").split(",").pop().trim();
        const c = {
          door, user, screen, token, key: token && sha256(token), origin, query: url.searchParams, params: {}, body: {},
          address: addressKey(door === "main" && net.isIP(forwarded) ? forwarded : request.socket.remoteAddress || "?"),
          remembered, known: remembered || (atServer && door === "main" && !passedOn), setKnown: (value) => cookie(value, 60 * 60 * 24 * 365, knownName),
          device: String(request.headers["user-agent"] || "").slice(0, 200),
          setCookie: (value) => cookie(value, 60 * 60 * 24 * 365), clearCookie: () => cookie("", 0),
        };
        const allow = (who) => {
          if (who === "anyone") return;
          if (who === "window") {
            // Tailscale always says who it's passing on, so anything it brings in is refused here, whatever name it asks for.
            if (door !== "main" || !atServer || passedOn || request.headers["x-booboohome-window"] !== "1") throw new Problem(404, "BooBooHome doesn't have that.");
            return;
          }
          if (!user && !((who === "family" || who === "house") && screen)) throw new Problem(401, "Sign in to BooBooHome first.", "signed_out");
          if ((who === "admin" || who === "house") && user && user.role !== "admin") throw new Problem(403, "Only a parent login set as admin can change this.");
        };

        if (url.pathname === "/api/live" && request.method === "GET") {
          allow("family");
          if ([...live].filter((x) => x.key === c.key).length >= 12 || live.size >= 200) throw new Problem(429, "Too many windows are open.");
          response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
          response.write("retry: 4000\n\n");
          const client = { response, key: c.key, userId: user ? user.id : null, screenId: screen ? screen.id : null };
          live.add(client);
          response.on("close", () => live.delete(client));
          return undefined;
        }
        if (url.pathname === "/api/photos" && request.method === "POST") {
          allow("signed");
          if (request.headers["content-type"] !== "image/jpeg") throw new Problem(415, "Photos come as JPEGs.");
          return json(201, { id: library.addToFrame(cleanJpeg(await readBody(request, 6 * 1024 * 1024)), user.name) });
        }
        if (url.pathname === "/api/house" && request.method === "POST") {
          allow("admin");
          house.save(await readBody(request, house.MAX_FILE));
          tell("state");
          return json(200, { house: house.at() });
        }
        const swap = request.method === "POST" && /^\/api\/house\/([a-z]{1,20})$/.exec(url.pathname);
        if (swap) {
          allow("admin");
          await house.swap(swap[1], await readBody(request, 12 * 1024 * 1024));
          tell("state");
          return json(200, { house: house.at() });
        }
        // The family's own house: only for people signed in here and the linked screen.
        const home = reading && /^\/house\/(sunny|sunset|night|rainynight|stormynight|snowynight|cloudy|rainy|stormy|snowy)\.jpg$/.exec(url.pathname);
        if (home) {
          allow("family");
          const body = house.read(`${home[1]}.jpg`);
          if (!body) throw new Problem(404, "There's no picture of the house yet.");
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, max-age=604800" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        // This address can be reached from the internet, so a phone that isn't signed in gets BooBooHome's ordinary icon.
        const icon = reading && (user || screen) && /^\/(icon-(?:180|192|512)\.png)$/.exec(url.pathname);
        const ownIcon = icon && house.read(icon[1]);
        if (ownIcon) {
          response.writeHead(200, { "content-type": "image/png", "content-length": ownIcon.length, "cache-control": "private, no-store" });
          return response.end(request.method === "HEAD" ? undefined : ownIcon);
        }
        // The family's AI, through Tohyee: the fridge and groceries, and only while that's turned on.
        if (forAi) {
          workShare.check(request.headers.authorization, c.address);
          workShare.kitchenOnly();
          if (aiPhoto) {
            const body = await kitchenAi.photo(aiPhoto[1]);
            response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, no-store" });
            return response.end(request.method === "HEAD" ? undefined : body);
          }
          if (reading) return json(200, kitchenAi.view());
          let asked;
          try {
            asked = JSON.parse((await readBody(request, 64 * 1024)).toString("utf8"));
          } catch (error) {
            throw error instanceof Problem ? error : new Problem(400, "That didn't come through properly.");
          }
          if (!asked || typeof asked !== "object" || Array.isArray(asked)) throw new Problem(400, "That didn't come through properly.");
          return json(200, homeChanged(kitchenAi.change(asked)));
        }
        // Tohyee's server, looking in the Work folder with its own key (work-share.js). Cookies don't count here.
        const work = door === "main" && reading && /^\/api\/work\/v1\/(?:list|([0-9a-f-]{36})\/(s\.jpg|l\.jpg|original))$/.exec(url.pathname);
        if (work) {
          workShare.check(request.headers.authorization, c.address);
          if (!work[1]) return json(200, workShare.list(url.searchParams.get("before")));
          workShare.only(work[1]);
          if (work[2] === "original") return sendFile(request, response, library.original(work[1]), url.searchParams.has("save"));
          const body = await library.preview(work[1], work[2][0]);
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, max-age=3600" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        // Back from Tohyee's sign-in. The browser may have opened Tohyee in a window that isn't signed in here, so the one-time word it brings is the proof.
        if (url.pathname === "/api/reports/signed-in" && request.method === "GET" && door === "main") {
          let said = "Tohyee is linked. Go back to BooBooHome to pick your reports.";
          let status = 200;
          try {
            if (!codeLimit.take(`reports ${c.address}`)) throw new Problem(429, "Too many tries. Wait ten minutes, then try again.");
            await reports.finish(url.searchParams);
            tell("state");
          } catch (error) {
            if (!(error instanceof Problem)) throw error;
            said = error.message;
            status = error.status;
          }
          if (user && status === 200) {
            response.writeHead(303, { location: "/#reports", "cache-control": "no-store" });
            return response.end();
          }
          response.writeHead(status, { "content-type": TYPES[".html"], "cache-control": "no-store" });
          return response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BooBooHome</title><link rel="stylesheet" href="/app.css"><body class="lilac"><main class="gate col"><h1 class="t">BooBooHome</h1><p>${said}</p><a class="btn" href="/">Open BooBooHome</a></main></body></html>`);
        }
        const piece = request.method === "POST" && /^\/api\/library\/send\/([0-9a-f]{40})$/.exec(url.pathname);
        if (piece) {
          allow("signed");
          return json(200, library.takePiece(piece[1], Number(url.searchParams.get("at")), await readBody(request, library.CHUNK), user));
        }
        const poster = request.method === "POST" && /^\/api\/library\/([0-9a-f-]{36})\/poster$/.exec(url.pathname);
        if (poster) {
          allow("signed");
          await library.setPoster(poster[1], await readBody(request, 2 * 1024 * 1024));
          return json(200, { ok: true });
        }
        // Photos taken on the Fridge page for the family's AI to look at.
        if (url.pathname === "/api/kitchen-photos" && request.method === "POST") {
          allow("family");
          const more = { place: url.searchParams.get("place"), bin: url.searchParams.get("bin"), by: user ? user.name : "the kitchen" };
          return json(201, homeChanged(await kitchenPhotos.add(await readBody(request, 12 * 1024 * 1024), more)));
        }
        const kitchenPhoto = reading && /^\/api\/kitchen-photos\/([0-9a-f]{24})\.jpg$/.exec(url.pathname);
        if (kitchenPhoto) {
          allow("family");
          const body = await kitchenPhotos.read(kitchenPhoto[1]);
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, no-store" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        const mealPicture = /^\/api\/meals\/(\d{1,9})\/picture$/.exec(url.pathname);
        if (mealPicture && request.method === "POST") {
          allow("family");
          await meals.setPicture(mealPicture[1], await readBody(request, 12 * 1024 * 1024));
          return json(200, homeChanged());
        }
        if (mealPicture && reading) {
          allow("family");
          const body = await meals.picture(mealPicture[1]);
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, max-age=604800" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        const camera = reading && /^\/api\/cameras\/([0-9a-f]{12})\/(picture|live)$/.exec(url.pathname);
        if (camera) {
          allow("family");
          if (camera[2] === "live") return request.method === "HEAD" ? json(405, { error: "BooBooHome doesn't have that." }) : await cameras.live(camera[1], response);
          const body = await cameras.picture(camera[1]);
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, max-age=86400" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        const kept = reading && /^\/library\/([0-9a-f-]{36})\/(s\.jpg|l\.jpg|original)$/.exec(url.pathname);
        if (kept) {
          allow("signed");
          if (kept[2] === "original") return sendFile(request, response, library.original(kept[1]), url.searchParams.has("save"));
          const body = await library.preview(kept[1], kept[2][0], { bin: Boolean(user && user.role === "admin") });
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, max-age=86400" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        const picture = /^\/photos\/([0-9a-f-]{36})(-b)?\.jpg$/.exec(url.pathname);
        if (picture && reading) {
          allow("family");
          const body = await library.preview(picture[1], picture[2] ? "b" : "l", { frameOnly: true });
          response.writeHead(200, { "content-type": "image/jpeg", "content-length": body.length, "cache-control": "private, max-age=604800, immutable" });
          return response.end(request.method === "HEAD" ? undefined : body);
        }
        // A speaker fetching a song. Speakers can't sign in; the address itself is the proof (music.js).
        const song = door === "home" && reading && /^\/music\/song\/(\d{1,12})-([ac])-([\w-]{32})\.(\w{2,4})$/.exec(url.pathname);
        if (song) return await music.song(request, response, song[1], song[2], song[3], song[4]);
        const cover = reading && (/^\/api\/music\/art\/(\d{1,12})$/.exec(url.pathname) || (url.pathname === "/api/music/cover" && [null, null]));
        const pickArt = reading && /^\/api\/music\/pick-art\/([sl][0-9a-f]{16})$/.exec(url.pathname);
        if (cover || pickArt) {
          allow("family");
          const picture = pickArt ? await music.pickArt(pickArt[1]) : cover[1] ? await music.plex.picture(cover[1]) : await music.cover(url.searchParams.get("group"));
          response.writeHead(200, { "content-type": picture.type, "content-length": picture.body.length, "cache-control": "private, max-age=86400" });
          return response.end(request.method === "HEAD" ? undefined : picture.body);
        }
        if (url.pathname.startsWith("/api/")) {
          let known = false;
          for (const route of table) {
            const m = route.pattern.exec(url.pathname);
            if (!m) continue;
            known = true;
            if (route.method !== request.method) continue;
            allow(route.who);
            route.keys.forEach((k, i) => (c.params[k] = m[i + 1]));
            if (!reading && request.method !== "DELETE") {
              if (!/^application\/json\b/.test(request.headers["content-type"] || "")) throw new Problem(415, "Send that as JSON.");
              try {
                c.body = JSON.parse((await readBody(request, 64 * 1024)).toString("utf8"));
              } catch (error) {
                throw error instanceof Problem ? error : new Problem(400, "That didn't come through properly. Try again.");
              }
              if (!c.body || typeof c.body !== "object" || Array.isArray(c.body)) throw new Problem(400, "That didn't come through properly. Try again.");
            }
            return json(200, await route.work(c));
          }
          throw new Problem(known ? 405 : 404, "BooBooHome doesn't have that.");
        }
        if (!reading) throw new Problem(405, "BooBooHome doesn't have that.");
        const file = files.get(url.pathname === "/" || url.pathname === "/screen" ? "/index.html" : url.pathname);
        if (!file) throw new Problem(404, "There's nothing at that address.");
        response.setHeader("etag", file.etag);
        response.setHeader("cache-control", file.type === "font/woff2" ? "public, max-age=2592000" : "no-cache");
        if (request.headers["if-none-match"] === file.etag) {
          response.writeHead(304);
          return response.end();
        }
        response.writeHead(200, { "content-type": file.type, "content-length": file.body.length });
        return response.end(request.method === "HEAD" ? undefined : file.body);
      } catch (error) {
        if (response.headersSent) return response.destroy();
        if (error instanceof Problem) return json(error.status, { error: error.message, code: error.code });
        console.error(`${wallClock()} ${request.method} ${String(request.url).split("?")[0]}:`, error);
        return json(500, { error: "Something went wrong on the server. Try again." });
      }
    };
  }

  const timers = [
    setInterval(() => {
      for (const client of live) client.response.write(": still here\n\n");
      if (live.size) calendar.tohyee.poll();
      if (live.size) reports.poll();
    }, 25000),
    setInterval(() => weather.poll(), 5 * 60000),
    setInterval(() => heat.tick().catch((error) => console.log(`Heat pumps: ${error.message}`)), 60000),
    setInterval(() => updates.poll(), 30 * 60000),
  ];
  for (const t of timers) t.unref();
  const limits = { headersTimeout: 15000, requestTimeout: 60000 };
  return {
    auth,
    calendar,
    reports,
    weather,
    heat,
    cameras,
    updates,
    monitor,
    library,
    music,
    main: http.createServer(limits, handler("main")),
    home: http.createServer(limits, handler("home")),
    close() {
      timers.forEach(clearInterval);
      monitor.close();
      library.close();
      cameras.close();
      dropClients(() => true);
    },
  };
}
module.exports = { makeApp };
