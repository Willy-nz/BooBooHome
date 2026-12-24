"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const settings = require("./config");
const { createMusic } = require("./music");
const { openPhotos, Problem } = require("./photos");

/*
 * BooBooHome's web server. The calendar lives in Tohyee: every look and every
 * change goes straight there, using a key only this server knows. It keeps
 * the last copy it saw, to show if Tohyee can't be reached. Photos are kept
 * here. Every page but the house code one needs the house code.
 */
const PUBLIC = path.join(__dirname, "public");
const PAGES = { "/": "index.html", "/photos": "photos.html", "/app.css": "app.css", "/common.js": "common.js", "/kitchen.js": "kitchen.js", "/photos.js": "photos.js", "/music": "music.html", "/music.js": "music.js", "/enter": "enter.html", "/enter.js": "enter.js" };
const OPEN = new Set(["/enter", "/enter.js", "/app.css", "/common.js"]);
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
const MAX_PHOTO = 40 * 1024 * 1024;
const YEAR = 365 * 24 * 60 * 60;

function createServer(config, dataFolder, options = {}) {
  const photos = openPhotos(path.join(dataFolder, "photos"));
  const music = createMusic(config, options.music);
  const copyFile = path.join(dataFolder, "last-calendar.json");
  const wrong = new Map();
  const sign = (until) => crypto.createHmac("sha256", config.cookieSecret).update(`house:${until}`).digest("hex");
  const equal = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

  function isIn(request) {
    const found = /(?:^|;\s*)booboo=(\d{1,12})\.([0-9a-f]{64})(?:;|$)/.exec(request.headers.cookie || "");
    return Boolean(found) && Number(found[1]) > Date.now() / 1000 && equal(found[2], sign(found[1]));
  }

  function read(request, max) {
    return new Promise((resolve, reject) => {
      const parts = [];
      let size = 0;
      request.on("data", (part) => {
        size += part.length;
        if (size > max) reject(new Problem(413, "That's too big."));
        else parts.push(part);
      });
      request.on("end", () => resolve(Buffer.concat(parts)));
      request.on("error", reject);
    });
  }
  async function readJson(request) {
    try {
      const body = JSON.parse((await read(request, 100_000)).toString("utf8"));
      if (body && typeof body === "object" && !Array.isArray(body)) return body;
    } catch (error) {
      if (error instanceof Problem) throw error;
    }
    throw new Problem(400, "That request couldn't be read.");
  }

  /** Asks Tohyee. Its own words come back for a refusal; anything else is "can't reach". */
  async function tohyee(method, address, body) {
    let response;
    let answer;
    try {
      response = await fetch(`${config.tohyeeUrl}/api/screens/v1${address}`, {
        method,
        headers: { authorization: `Bearer ${config.tohyeeKey}`, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(options.timeout || 10_000),
        redirect: "error",
      });
      answer = await response.json();
    } catch {
      throw new Problem(502, "Tohyee can't be reached right now.");
    }
    if (response.ok) return answer;
    if (response.status === 401) throw new Problem(502, "Tohyee didn't accept this screen's key. Make a new one in Tohyee, then run set-up again.");
    throw new Problem(response.status >= 500 ? 502 : response.status, answer.error || "Tohyee couldn't do that.");
  }

  async function calendar(from, to) {
    try {
      const [days, summary] = await Promise.all([tohyee("GET", `/calendar?${new URLSearchParams({ from, to })}`), tohyee("GET", "/summary")]);
      const copy = { from, to, savedAt: new Date().toISOString(), ...days, summary };
      fs.writeFile(copyFile, JSON.stringify(copy), () => {});
      return { ...copy, old: false };
    } catch (error) {
      if (error.status !== 502) throw error;
      let copy;
      try {
        copy = JSON.parse(fs.readFileSync(copyFile, "utf8"));
      } catch {
        throw error;
      }
      return { ...copy, old: true, canChange: false, problem: error.message };
    }
  }

  async function answer(request, url) {
    const { method } = request;
    const [, area, id, extra] = url.pathname.split("/").slice(1);
    if (area === "calendar" && !id && method === "GET") return calendar(url.searchParams.get("from") || "", url.searchParams.get("to") || "");
    if (area === "calendar" && !id && method === "POST") return tohyee("POST", "/calendar", await readJson(request));
    if (area === "calendar" && /^\d{1,18}$/.test(id || "") && !extra) {
      if (method === "PATCH") return tohyee("PATCH", `/calendar/${id}`, await readJson(request));
      if (method === "DELETE") {
        const query = new URLSearchParams({ version: url.searchParams.get("version") || "" });
        if (url.searchParams.get("onDate")) query.set("onDate", url.searchParams.get("onDate"));
        return tohyee("DELETE", `/calendar/${id}?${query}`);
      }
    }
    if (area === "photos" && !id && method === "GET") return { photos: (await photos.list()).map(({ print, ...photo }) => photo) };
    if (area === "photos" && !id && method === "POST") return { photo: await photos.add(await read(request, MAX_PHOTO), url.searchParams.get("album")) };
    if (area === "photos" && /^[0-9a-f]{24}$/.test(id || "")) {
      if (extra === "screen" && method === "PUT") return { photo: await photos.addScreenCopy(id, await read(request, MAX_PHOTO)) };
      if (!extra && method === "PATCH") return { photo: await photos.change(id, await readJson(request)) };
      if (!extra && method === "DELETE") {
        await photos.remove(id);
        return { removed: true };
      }
    }
    if (area === "music") {
      if (!id && method === "GET") return music.state();
      if (id === "browse" && method === "GET") return { items: await music.browse(url.searchParams.get("what"), url.searchParams.get("words")) };
      if (id === "items" && method === "GET") return { items: await music.inside(url.searchParams.get("kind"), url.searchParams.get("id")) };
      if (method === "POST") {
        const body = await readJson(request);
        if (id === "play") return music.play(body, request.socket.localPort);
        if (id === "control") return (await music.control(body.group, body.action), { ok: true });
        if (id === "volume") return (await music.volume(body.room, body.volume), { ok: true });
      }
    }
    throw new Problem(404, "Not found.");
  }

  async function enter(request, response) {
    const address = request.socket.remoteAddress || "";
    const now = Date.now();
    const tries = (wrong.get(address) || []).filter((at) => now - at < 10 * 60_000);
    if (tries.length >= 10) throw new Problem(429, "Too many tries. Wait 10 minutes.");
    const { code } = await readJson(request);
    if (typeof code !== "string" || code.length > 100 || !equal(settings.hashCode(code.trim(), config.codeSalt), config.codeHash)) {
      wrong.set(address, [...tries, now]);
      throw new Problem(403, "That isn't the house code.");
    }
    wrong.delete(address);
    const until = String(Math.floor(now / 1000) + YEAR);
    const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    response.setHeader("set-cookie", `booboo=${until}.${sign(until)}; Path=/; Max-Age=${YEAR}; HttpOnly; SameSite=Lax${secure}`);
    return { ok: true };
  }

  const send = (response, status, type, body, more = {}) => response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...more }).end(body);
  const sendJson = (response, status, body) => send(response, status, "application/json; charset=utf-8", JSON.stringify(body));

  return http.createServer(async (request, response) => {
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("x-frame-options", "SAMEORIGIN");
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("content-security-policy", "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(request.url, "http://booboohome");
      const isApi = url.pathname.startsWith("/api/");
      // Another website can't send this header, so it can't change anything here through someone's browser.
      if (request.method !== "GET" && request.method !== "HEAD" && request.headers["x-booboohome"] !== "1") throw new Problem(403, "That has to come from BooBooHome's own page.");
      if (url.pathname === "/api/enter" && request.method === "POST") return sendJson(response, 200, await enter(request, response));
      // A speaker can't type the house code; the signature in the song's address is what lets it in.
      const wanted = /^\/song\/(\d{1,12})-([0-9a-f]{32})\.[a-z0-9]{2,5}$/.exec(url.pathname);
      if (wanted && (request.method === "GET" || request.method === "HEAD")) return await music.song(request, response, wanted[1], wanted[2]);
      if (!isIn(request) && !OPEN.has(url.pathname)) {
        if (isApi || /^\/(photo|art)\//.test(url.pathname)) throw new Problem(401, "Enter the house code first.");
        return response.writeHead(302, { location: "/enter" }).end();
      }
      if (isApi) return sendJson(response, 200, await answer(request, url));
      const photo = /^\/photo\/([0-9a-f]{24})\/(screen|full)$/.exec(url.pathname);
      if (photo && request.method === "GET") {
        const file = await photos.file(photo[1], photo[2]);
        return send(response, 200, file.type, file.bytes, { "cache-control": "private, max-age=86400" });
      }
      const cover = /^\/art\/(\d{1,12})$/.exec(url.pathname);
      if (cover && request.method === "GET") {
        const file = await music.picture(cover[1]);
        return send(response, 200, file.type, file.bytes, { "cache-control": "private, max-age=86400" });
      }
      const page = PAGES[url.pathname];
      if (!page || request.method !== "GET") throw new Problem(404, "Not found.");
      return send(response, 200, TYPES[path.extname(page)], fs.readFileSync(path.join(PUBLIC, page)));
    } catch (error) {
      if (!(error instanceof Problem)) console.error("[booboohome]", error);
      if (!response.headersSent) sendJson(response, error instanceof Problem ? error.status : 500, { error: error instanceof Problem ? error.message : "Something went wrong on the home server." });
      if (error.status === 413) request.destroy();
    }
  });
}

if (require.main === module) {
  const config = settings.load();
  if (!config) {
    console.error("Run set-up first: npm run setup");
    process.exit(1);
  }
  createServer(config, settings.DATA).listen(config.port, () => console.log(`BooBooHome is on http://localhost:${config.port}`));
}

module.exports = { createServer };
