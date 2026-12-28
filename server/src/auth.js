"use strict";
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { Problem, sha256, newToken, text, Limiter, wallClock } = require("./util");

const scrypt = promisify(crypto.scrypt);
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 2 ** 20 };
const MIN_PASSWORD = 10;
const SESSION_DAYS = 60;
const HALFWAY_MINUTES = 10;
const DAY = 86400000;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * Each password check takes 32 MB and a moment of work, so only a few run at once and a few more wait. Devices that have signed in
 * before, and the server itself, have a lane of their own: a flood of strangers can't keep the family out.
 */
const lanes = { known: { running: 0, most: 2, waiting: [] }, stranger: { running: 0, most: 2, waiting: [] } };
async function derive(password, salt, known = true) {
  const lane = known ? lanes.known : lanes.stranger;
  if (lane.running >= lane.most) {
    if (lane.waiting.length >= 12) throw new Problem(429, "BooBooHome is busy. Try again in a few seconds.");
    await new Promise((go) => lane.waiting.push(go));
  } else lane.running += 1;
  try {
    return await scrypt(password.normalize("NFKC"), salt, 64, COST);
  } finally {
    const next = lane.waiting.shift();
    if (next) next();
    else lane.running -= 1;
  }
}
async function hashPassword(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) throw new Problem(400, `Use a password of at least ${MIN_PASSWORD} characters. A few words together works well.`);
  if (password.length > 200) throw new Problem(400, "That password is too long.");
  const salt = crypto.randomBytes(16);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString("base64")}$${(await derive(password, salt)).toString("base64")}`;
}
const DUMMY = `scrypt$32768$8$1$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(64).toString("base64")}`;
async function passwordMatches(password, stored, known = true) {
  if (typeof password !== "string" || password.length > 200) return false;
  const parts = stored.split("$");
  const want = Buffer.from(parts[5], "base64");
  return crypto.timingSafeEqual(await derive(password, Buffer.from(parts[4], "base64"), known), want);
}

/* Authenticator codes (RFC 6238: SHA-1, 6 digits, 30 seconds). */
function newTotpSecret() {
  return Array.from(crypto.randomBytes(32), (b) => B32[b & 31]).join("");
}
function totpCode(secret, step) {
  let bits = "";
  for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac("sha1", key).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const nowStep = () => Math.floor(Date.now() / 30000);
/** The step a code is right for (one either side allowed), or 0. Never one already used. */
function totpStep(secret, input, lastStep = 0) {
  const code = String(input || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return 0;
  for (const step of [nowStep(), nowStep() - 1, nowStep() + 1]) {
    if (step > lastStep && crypto.timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return 0;
}
const CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
const newBackupCode = () => {
  const c = Array.from({ length: 10 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join("");
  return `${c.slice(0, 5)}-${c.slice(5)}`;
};
const tidyBackupCode = (input) => String(input || "").toLowerCase().replace(/[^a-z0-9]/g, "");

function makeAuth(store) {
  const perAddress = new Limiter(20, 60000);
  const wrongCodes = new Limiter(10, 15 * 60000);
  const halfway = new Map(); // ticket hash -> { userId, passwordHash, until }: password right, code still to come

  const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, theme: u.theme });
  const hasUsers = () => Boolean(store.get("select 1 as x from users limit 1"));

  function makeInvite({ kind, role, name, userId = null, hours, by = null }) {
    const token = newToken();
    store.run("delete from invites where expires_at < ?", Date.now());
    if (userId) store.run("delete from invites where user_id = ?", userId);
    store.run(
      "insert into invites (token_hash, kind, role, name, user_id, totp_secret, expires_at, created_by) values (?,?,?,?,?,?,?,?)",
      sha256(token), kind, role, name, userId, store.seal(newTotpSecret()), Date.now() + hours * 3600000, by,
    );
    return token;
  }
  function findInvite(token) {
    const row = typeof token === "string" && token.length < 100 ? store.get("select * from invites where token_hash = ? and expires_at > ?", sha256(token), Date.now()) : null;
    if (!row || (row.kind === "setup" && hasUsers())) throw new Problem(404, "This link has been used or has run out. Ask for a new one.");
    return row;
  }

  function startSession(userId, device) {
    const token = newToken();
    const now = Date.now();
    store.run("delete from sessions where last_seen < ?", now - SESSION_DAYS * DAY);
    store.run("insert into sessions (token_hash, user_id, device, created_at, last_seen) values (?,?,?,?,?)", sha256(token), userId, device, now, now);
    return token;
  }

  function limitAddress(address, known = false) {
    // A known device is counted apart, so a stranger behind the same address can't use up its tries.
    if (!perAddress.take(`${known ? "known " : ""}${address}`)) throw new Problem(429, "Too many tries. Wait a minute, then try again.");
  }

  async function checkPassword(username, password, known) {
    const user = typeof username === "string" && username.length <= 60 ? store.get("select * from users where username = ?", username.trim()) : null;
    const right = await passwordMatches(password, user ? user.password_hash : DUMMY, known);
    return user && right ? user : null;
  }
  /** Checks a 6-digit code or a backup code, each good once, and signs in. */
  function checkCode(user, code, device, wrong) {
    const key = `user-${user.id}`;
    if (wrongCodes.spent(key)) throw new Problem(429, "Too many wrong codes. Wait 15 minutes, then try again.");
    const fresh = store.get("select totp_secret, totp_last_step from users where id = ?", user.id);
    const step = totpStep(store.unseal(fresh.totp_secret), code, fresh.totp_last_step);
    if (step) {
      store.run("update users set totp_last_step = ? where id = ?", step, user.id);
    } else {
      const backup = tidyBackupCode(code);
      const used = backup.length === 10 && store.run("update backup_codes set used_at = ? where user_id = ? and code_hash = ? and used_at is null", wallClock(), user.id, sha256(backup)).changes;
      if (!used) {
        wrongCodes.take(key);
        throw wrong;
      }
    }
    wrongCodes.clear(key);
    return startSession(user.id, device);
  }

  return {
    hasUsers,
    publicUser,
    makeInvite,
    limitAddress,

    /** What an invite is for, and the authenticator secret to scan. */
    lookAtInvite(token) {
      const row = findInvite(token);
      const user = row.user_id ? store.get("select username from users where id = ?", row.user_id) : null;
      const secret = store.unseal(row.totp_secret);
      const label = encodeURIComponent(`BooBooHome:${user ? user.username : row.name || "me"}`);
      return { kind: row.kind, name: row.name, username: user ? user.username : "", secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=BooBooHome` };
    },

    /** Makes the login (or resets it), signs it in and returns its backup codes, shown once. */
    async useInvite(input, device) {
      const invite = findInvite(input.token);
      const reset = invite.kind === "reset";
      const name = reset ? invite.name : text(input.name, "Your name", { max: 40 });
      const username = reset ? null : text(input.username, "Username", { max: 60 }).toLowerCase();
      if (username && !/^[a-z0-9._@+-]{2,60}$/.test(username)) throw new Problem(400, "Usernames can have letters, numbers, dots and dashes, with no spaces.");
      const secret = store.unseal(invite.totp_secret);
      const step = totpStep(secret, input.code);
      if (!step) throw new Problem(400, "That code didn't match. Use the newest 6-digit code from your authenticator app.", "wrong_code");
      const hash = await hashPassword(input.password);
      const codes = Array.from({ length: 10 }, newBackupCode);
      const userId = store.tx(() => {
        findInvite(input.token); // still unused, now that nothing else can change it
        store.run("delete from invites where token_hash = ?", invite.token_hash);
        let id = invite.user_id;
        if (reset) {
          store.run("update users set password_hash = ?, totp_secret = ?, totp_last_step = ? where id = ?", hash, invite.totp_secret, step, id);
          store.run("delete from sessions where user_id = ?", id);
          store.run("delete from backup_codes where user_id = ?", id);
        } else {
          if (store.get("select 1 as x from users where username = ?", username)) throw new Problem(409, "That username is taken. Try another.");
          id = Number(store.run(
            "insert into users (username, name, role, password_hash, totp_secret, totp_last_step, created_at) values (?,?,?,?,?,?,?)",
            username, name, invite.role, hash, invite.totp_secret, step, wallClock(),
          ).lastInsertRowid);
        }
        for (const code of codes) store.run("insert into backup_codes (user_id, code_hash) values (?, ?)", id, sha256(tidyBackupCode(code)));
        return id;
      });
      return { userId, session: startSession(userId, device), backupCodes: codes };
    },

    /** A note for this device, so a flood of strangers can't keep it from signing in. It gives no access by itself. */
    knownDevice() {
      const id = newToken();
      return `${id}.${store.mark(id)}`;
    },
    isKnown(note) {
      const [id, mark] = String(note || "").split(".");
      if (!id || !mark || id.length > 60) return false;
      const want = Buffer.from(store.mark(id));
      const got = Buffer.from(mark);
      return want.length === got.length && crypto.timingSafeEqual(want, got);
    },

    /** The first page: username and password. The ticket it gives is only good for the second page, and signs nobody in by itself. */
    async startSignIn({ username, password }, known = false) {
      const user = await checkPassword(username, password, known);
      if (!user) throw new Problem(401, "That username or password isn't right.");
      for (const [k, t] of halfway) if (t.until < Date.now()) halfway.delete(k);
      if (halfway.size >= 500) halfway.delete(halfway.keys().next().value);
      const ticket = newToken();
      halfway.set(sha256(ticket), { userId: user.id, passwordHash: user.password_hash, until: Date.now() + HALFWAY_MINUTES * 60000 });
      return ticket;
    },
    /** The second page: the code, with the ticket from the first. */
    async finishSignIn({ ticket, code }, device) {
      const at = typeof ticket === "string" && ticket.length < 100 ? sha256(ticket) : "";
      const t = halfway.get(at);
      const user = t && t.until > Date.now() ? store.get("select * from users where id = ?", t.userId) : null;
      if (!user || user.password_hash !== t.passwordHash) {
        halfway.delete(at);
        throw new Problem(401, "That took a while, so start again with your username and password.", "start_again");
      }
      const session = checkCode(user, code, device, new Problem(401, "That number isn't right. Try the newest one in your authenticator app.", "wrong_code"));
      halfway.delete(at);
      return session;
    },
    /** Both at once. */
    async signIn({ username, password, code }, device, known = false) {
      const wrong = new Problem(401, "That username, password or code isn't right.");
      const user = await checkPassword(username, password, known);
      if (!user) throw wrong;
      return checkCode(user, code, device, wrong);
    },

    /** The person a session cookie belongs to, or null. */
    user(token) {
      if (!token) return null;
      const hash = sha256(token);
      const row = store.get("select u.*, s.last_seen as seen from sessions s join users u on u.id = s.user_id where s.token_hash = ?", hash);
      if (!row || row.seen < Date.now() - SESSION_DAYS * DAY) return null;
      if (row.seen < Date.now() - 3600000) store.run("update sessions set last_seen = ? where token_hash = ?", Date.now(), hash);
      return { ...publicUser(row), sessionHash: hash };
    },
    signOut: (token) => token && store.run("delete from sessions where token_hash = ?", sha256(token)),

    async changePassword(user, { password, newPassword }) {
      const row = store.get("select password_hash from users where id = ?", user.id);
      if (!(await passwordMatches(password, row.password_hash))) throw new Problem(400, "Your current password isn't right.");
      const hash = await hashPassword(newPassword);
      store.tx(() => {
        store.run("update users set password_hash = ? where id = ?", hash, user.id);
        store.run("delete from sessions where user_id = ? and token_hash <> ?", user.id, user.sessionHash);
      });
    },
  };
}

module.exports = { makeAuth, totpCode, nowStep, hashPassword, passwordMatches };
