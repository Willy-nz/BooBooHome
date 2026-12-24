"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

/** Settings live in data/config.json, which is never put on GitHub. */
const DATA = process.env.BOOBOOHOME_DATA || path.join(__dirname, "..", "data");
const FILE = path.join(DATA, "config.json");

const hashCode = (code, salt) => crypto.scryptSync(code, salt, 32).toString("hex");

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Checks and saves the settings; what isn't given stays as it was. The house code is kept only as a hash. */
function save(input, was = {}) {
  const tohyeeUrl = new URL(input.tohyeeUrl || was.tohyeeUrl);
  const plexUrl = new URL(input.plexUrl || was.plexUrl || "http://localhost:32400");
  const local = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (tohyeeUrl.protocol !== "https:" && !(tohyeeUrl.protocol === "http:" && local(tohyeeUrl))) throw new Error("Tohyee's address must start with https://, or be http://localhost on the same computer.");
  if (plexUrl.protocol !== "https:" && !(plexUrl.protocol === "http:" && local(plexUrl))) throw new Error("Plex's address must start with https://, or be http://localhost on the same computer.");
  const tohyeeKey = input.tohyeeKey || was.tohyeeKey;
  if (!/^tohyee_screen_[A-Za-z0-9_-]{43}$/.test(tohyeeKey)) throw new Error("That isn't a Tohyee screen key. It starts with tohyee_screen_");
  if (input.houseCode ? !/^.{6,100}$/.test(input.houseCode) : !was.codeHash) throw new Error("The house code needs at least 6 characters.");
  const sonos = input.sonos || was.sonos || [];
  if (sonos.some((address) => !/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(address))) throw new Error("A speaker's address looks like 192.168.1.20");
  const codeSalt = input.houseCode ? crypto.randomBytes(16).toString("hex") : was.codeSalt;
  const config = {
    tohyeeUrl: tohyeeUrl.origin, tohyeeKey, port: input.port || was.port || 8099,
    codeSalt, codeHash: input.houseCode ? hashCode(input.houseCode, codeSalt) : was.codeHash,
    // A new house code signs every phone and screen out.
    cookieSecret: input.houseCode || !was.cookieSecret ? crypto.randomBytes(32).toString("hex") : was.cookieSecret,
    plexUrl: plexUrl.origin, plexToken: input.plexToken || was.plexToken || null, sonos,
  };
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
  return config;
}

module.exports = { DATA, FILE, hashCode, load, save };
