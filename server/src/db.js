"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { today } = require("./util");

/* Each entry takes the database from the version before it to the next. Never edit one that has been released: add another. */
const MIGRATIONS = [
  `
  create table settings (key text primary key, value text not null) strict;
  create table people (
    id integer primary key autoincrement, name text not null, kind text not null check (kind in ('adult','child','pet')),
    colour integer not null, sort integer not null
  ) strict;
  create table users (
    id integer primary key autoincrement, username text not null unique collate nocase, name text not null,
    role text not null check (role in ('admin','member')), password_hash text not null, totp_secret text not null,
    totp_last_step integer not null default 0, theme text not null default 'lilac', created_at text not null
  ) strict;
  create table backup_codes (
    user_id integer not null references users(id) on delete cascade, code_hash text not null, used_at text, primary key (user_id, code_hash)
  ) strict;
  create table sessions (
    token_hash text primary key, user_id integer not null references users(id) on delete cascade, device text not null,
    created_at integer not null, last_seen integer not null
  ) strict;
  create table invites (
    token_hash text primary key, kind text not null check (kind in ('setup','invite','reset')), role text not null,
    name text not null, user_id integer references users(id) on delete cascade, totp_secret text not null, expires_at integer not null
  ) strict;
  create table screens (
    id integer primary key autoincrement, name text not null, token_hash text not null unique, theme text not null default 'lilac',
    created_at text not null, last_seen integer not null
  ) strict;
  create table events (
    id integer primary key autoincrement, title text not null, label text not null, start_date text not null, end_date text not null,
    start_time text, end_time text, notes text, repeat text, repeat_until text, skips text not null default '[]',
    version integer not null default 1, request_key text not null unique
  ) strict;
  create table event_people (
    event_id text not null, person_id integer not null references people(id) on delete cascade, primary key (event_id, person_id)
  ) strict;
  create table photos (id text primary key, added_at integer not null, added_by text not null, bytes integer not null) strict;
  `,
  // Links go when the login that made them does.
  "alter table invites add column created_by integer references users(id) on delete cascade;",
  // What's in the photo folders (library.js). "source" is the photo in Personal or Work that a frame photo is a copy of.
  `
  create table library (
    id text primary key, folder text not null check (folder in ('work','personal','frame')), path text not null collate nocase unique, name text not null,
    kind text not null check (kind in ('photo','video')), bytes integer not null, modified integer not null, taken integer not null,
    added_at integer not null, added_by text not null, source text
  ) strict;
  create index library_order on library (folder, taken desc, id desc);
  create index library_bytes on library (bytes);
  create index library_source on library (source);
  `,
  // Sorting: when someone said to keep it, or passed it by for the frame. "focus" is how it sits on the frame; "poster" is 1 when a video has a picture.
  `
  alter table library add column kept_at integer;
  alter table library add column passed_at integer;
  alter table library add column focus text;
  alter table library add column poster integer not null default 0;
  `,
  // Home: to-dos and things due around the house, groceries, meals, what's planned, and habits (lists.js, meals.js).
  `
  create table todos (
    id integer primary key autoincrement, kind text not null check (kind in ('todo','house')), title text not null, person_id integer references people(id) on delete set null,
    due text, repeat text, done_at integer, sort integer not null, added_by text not null, created_at integer not null, owner_id integer references users(id) on delete cascade
  ) strict;
  create table groceries (
    id integer primary key autoincrement, name text not null, amount text, aisle text not null, for_meal text, done_at integer, added_by text not null, created_at integer not null
  ) strict;
  create table meals (
    id integer primary key autoincrement, name text not null, ingredients text not null default '', steps text not null default '', ahead text not null default '',
    link text, minutes integer, loved integer not null default 0, picture integer not null default 0, created_at integer not null
  ) strict;
  create table meal_plan (
    date text not null, slot text not null check (slot in ('breakfast','lunch','snack','dinner')), meal_id integer references meals(id) on delete cascade, words text,
    shopped integer not null default 0, primary key (date, slot)
  ) strict;
  create table habits (id integer primary key autoincrement, name text not null, person_id integer references people(id) on delete set null, sort integer not null, created_at integer not null, owner_id integer references users(id) on delete cascade) strict;
  create table habit_days (habit_id integer not null references habits(id) on delete cascade, date text not null, primary key (habit_id, date)) strict;
  `,
  // The fridge, freezer and pantry (stock.js). "since" is the day it went where it is; "pack_kind" is what the date on the pack says.
  // "bar" is the bar freezer, with four bins. "looks" is how fresh the family's AI thought it looked in a photo, on looked_on.
  // kitchen_photos are waiting for it to look at (kitchen-photos.js).
  `
  create table stock (
    id integer primary key autoincrement, name text not null, amount text, place text not null check (place in ('fridge','freezer','bar','pantry')), bin integer check (bin between 1 and 4),
    since text not null, since_guess integer not null default 0, looks text check (looks in ('good','ageing','off')), looks_note text, looked_on text, opened_on text, pack_date text, pack_kind text not null default 'use' check (pack_kind in ('use','best')),
    gone_at integer, gone_how text, added_by text not null, created_at integer not null
  ) strict;
  create table kitchen_photos (id text primary key, place text, bin integer, added_by text not null, created_at integer not null) strict;
  `,
  // When the AI said it had finished with a photo. It goes a day later.
  `alter table kitchen_photos add column looked_at integer;`,
  // The first look through, done by this server and nothing else (library.js). "look" is a fingerprint of how a photo looks (previews.js), for
  // finding look-alikes ("" when it couldn't be read). "live" is 1 when a video is the moving part of a Live Photo whose still is beside it.
  `
  alter table library add column look text;
  alter table library add column live integer;
  `,
  // Recently deleted: still in the place's .deleted folder, for 30 days (library.js).
  `
  create table library_bin (
    id text primary key, folder text not null, path text not null, name text not null, kind text not null, bytes integer not null, modified integer not null,
    taken integer not null, added_at integer not null, added_by text not null, focus text, file text not null, binned_at integer not null, binned_by text not null
  ) strict;
  `,
  // A photo cropped for posting is a new file. "crop_of" is the one it was cut from, and "crop" the shape (library.js).
  `
  alter table library add column crop_of text;
  alter table library add column crop text;
  alter table library_bin add column crop_of text;
  alter table library_bin add column crop text;
  `,
];

/** Opens (or makes) the family's database in dataDir. */
function openStore(dataDir) {
  fs.mkdirSync(path.join(dataDir, "photos"), { recursive: true });
  fs.mkdirSync(path.join(dataDir, "backups"), { recursive: true });
  const file = path.join(dataDir, "booboohome.db");
  const keyFile = path.join(dataDir, "secret.key");
  const fresh = !fs.existsSync(file);
  if (!fs.existsSync(keyFile)) {
    if (!fresh) throw new Error("secret.key is missing from the data folder. Put it back from a backup: saved keys and sign-in codes can't be read without it.");
    fs.writeFileSync(keyFile, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
  }
  const key = Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "base64");
  if (key.length !== 32) throw new Error("secret.key is damaged.");

  const db = new DatabaseSync(file);
  db.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;");

  const store = {
    db,
    dataDir,
    all: (sql, ...args) => db.prepare(sql).all(...args),
    get: (sql, ...args) => db.prepare(sql).get(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    /** All of it or none of it. One inside another joins in with the outer one. */
    tx(work) {
      if (db.isTransaction) return work();
      db.exec("begin immediate");
      try {
        const result = work();
        db.exec("commit");
        return result;
      } catch (error) {
        db.exec("rollback");
        throw error;
      }
    },
    setting(name, fallback = null) {
      const row = store.get("select value from settings where key = ?", name);
      return row ? JSON.parse(row.value) : fallback;
    },
    setSetting(name, value) {
      if (value === null) store.run("delete from settings where key = ?", name);
      else store.run("insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value", name, JSON.stringify(value));
    },
    seal(plain) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    },
    unseal(sealed) {
      const raw = Buffer.from(sealed, "base64");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    },
    /** A mark only this server can make. */
    sign: (text) => crypto.createHmac("sha256", key).update(`sign:${text}`).digest("base64url"),
    /** A mark only this server can make, for remembering a device without keeping a list. */
    mark: (text) => crypto.createHmac("sha256", key).update(`known-device:${text}`).digest("base64url"),
    /** A dated copy of the database; keeps the newest 14. Returns its file name. */
    backUp(label = today()) {
      const dir = path.join(dataDir, "backups");
      const target = path.join(dir, `booboohome-${label}.db`);
      const part = `${target}.part`;
      fs.rmSync(part, { force: true });
      db.prepare("vacuum into ?").run(part);
      fs.renameSync(part, target);
      const daily = fs.readdirSync(dir).filter((f) => /^booboohome-\d{4}-\d\d-\d\d\.db$/.test(f)).sort();
      for (const old of daily.slice(0, -14)) fs.rmSync(path.join(dir, old), { force: true });
      return path.basename(target);
    },
    lastBackup() {
      const files = fs.readdirSync(path.join(dataDir, "backups")).filter((f) => /^booboohome-\d{4}-\d\d-\d\d\.db$/.test(f)).sort();
      return files.length ? files[files.length - 1].slice(11, 21) : null;
    },
    close: () => db.close(),
  };

  const version = db.prepare("pragma user_version").get().user_version;
  if (version > MIGRATIONS.length) {
    db.close();
    throw new Error("This data was made by a newer BooBooHome. Install the newest version again.");
  }
  if (version > 0 && version < MIGRATIONS.length) store.backUp(`before-update-from-${version}`);
  for (let v = version; v < MIGRATIONS.length; v += 1) {
    store.tx(() => {
      db.exec(MIGRATIONS[v]);
      db.exec(`pragma user_version = ${v + 1}`);
    });
  }
  return store;
}

module.exports = { openStore, MIGRATIONS };
