"use strict";
/* Used by installer/windows/test-install.ps1 against the installed BooBooHome: first <link> <state>, again <state>, reset <link> <state>. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { totpCode, nowStep } = require("../src/auth");
const { today, addDays } = require("../src/util");
const MAIN = "http://localhost:8099";
const HOME = "http://127.0.0.1:8098";
function browser(base) {
  let cookie = "";
  const ask = async (method, where, body) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(base + where, { method, headers: { cookie, ...(method === "GET" ? {} : { origin: base }), ...(body ? { "content-type": raw ? "application/octet-stream" : "application/json" } : {}) }, body: raw ? body : body && JSON.stringify(body) });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const data = await r.json();
    if (!r.ok) throw new Error(`${method} ${where}: ${r.status} ${data.error}`);
    return data;
  };
  ask.picture = async (where) => {
    const r = await fetch(base + where, { headers: { cookie } });
    if (!r.ok) throw new Error(`${where}: ${r.status} ${await r.text()}`);
    return Buffer.from(await r.arrayBuffer());
  };
  return ask;
}
async function join(link, password) {
  const b = browser(MAIN);
  const token = link.split("#join=")[1];
  const look = await b("POST", "/api/join/look", { token });
  const { backupCodes } = await b("POST", "/api/join", { token, name: "Tester", username: "tester", password, code: totpCode(look.secret, nowStep()) });
  return { b, backupCodes };
}
(async () => {
  const [, , what, a, z] = process.argv;
  if (what === "first") {
    const password = "a long enough password";
    const { b, backupCodes } = await join(a, password);
    await b("POST", "/api/people", { name: "Rex", kind: "pet", colour: 3 });
    const screen = browser(HOME);
    const p = await screen("POST", "/api/pair/start", {});
    await b("POST", "/api/screens", { code: p.code, name: "Kitchen" });
    assert.ok((await screen("POST", "/api/pair/check", { secret: p.secret })).linked);
    await screen("POST", "/api/events", { title: "Vet", date: addDays(today(), 1), requestKey: "live-check-000000001" });
    try {
      const { places } = await b("GET", "/api/places?name=Dunedin");
      const nz = places.find((x) => /New Zealand/.test(x.area));
      const { weather } = await b("POST", "/api/place", nz);
      console.log(`Real weather for ${nz.name}, ${nz.area}: ${JSON.stringify(weather && { now: weather.now, tomorrow: weather.packTomorrow })}`);
      if (!weather) console.log("::warning::The real weather service gave nothing this time.");
    } catch (error) {
      console.log(`::warning::The real weather service couldn't be checked: ${error.message}`);
    }
    fs.writeFileSync(z, JSON.stringify({ password, backupCodes }));
  } else if (what === "again") {
    const saved = JSON.parse(fs.readFileSync(a, "utf8"));
    const b = browser(MAIN);
    await b("POST", "/api/sign-in", { username: "tester", password: saved.password, code: saved.backupCodes.pop() });
    assert.equal((await b("GET", "/api/state")).people[0].name, "Rex");
    assert.equal((await b("GET", `/api/events?from=${today()}&to=${addDays(today(), 3)}`)).events[0].title, "Vet");
    // A released version from before the monitor can be the one running here.
    const m = await b("GET", "/api/monitor").catch((e) => { if (!/ 404 /.test(e.message)) throw e; return null; });
    console.log(`Monitor: ${JSON.stringify(m)}`);
    if (m) {
      assert.ok(m.computer.memory.total > 1e9 && m.computer.memory.used > 0 && m.computer.memory.used < m.computer.memory.total);
      assert.ok(m.computer.cpu === null || (m.computer.cpu >= 0 && m.computer.cpu <= 100));
      assert.deepEqual(m.services.map((s) => s.state), ["down", "down", "down"]); // none of them is on the test computer
    }
    fs.writeFileSync(a, JSON.stringify(saved));
  } else if (what === "reset") {
    const password = "a different long password";
    const { backupCodes } = await join(a, password);
    fs.writeFileSync(z, JSON.stringify({ password, backupCodes }));
  } else if (what === "nothing-new" || what === "update" || what === "update-or-back") {
    const saved = JSON.parse(fs.readFileSync(a, "utf8"));
    const b = browser(MAIN);
    await b("POST", "/api/sign-in", { username: "tester", password: saved.password, code: saved.backupCodes.pop() });
    fs.writeFileSync(a, JSON.stringify(saved));
    const before = await b("GET", "/api/update?again=1");
    console.log(JSON.stringify(before));
    assert.equal(before.trouble, null);
    if (what === "nothing-new") {
      if (!before.ready) await assert.rejects(b("POST", "/api/update", {}), /already have the newest/);
    } else {
      assert.ok(before.ready && before.latest === z);
      await b("POST", "/api/update", {});
      let said = "";
      for (let i = 0; ; i += 1) {
        assert.ok(i < 200, "the update took more than ten minutes");
        await new Promise((r) => setTimeout(r, 3000));
        // It goes away while it's being replaced.
        const health = await browser(MAIN)("GET", "/api/health").catch(() => null);
        if (health && health.version === z) {
          // 0.2.0 is running before its installer has closed, and only 0.3.0 and later can say when the updater has finished.
          const end = await b("GET", "/api/update").catch(() => null);
          if (end === null || (end.progress && end.progress.state === "done")) {
            console.log(end ? `  ${end.progress.message}` : "  (this version can't say when it's finished)");
            break;
          }
        }
        const now = await b("GET", "/api/update").catch(() => null);
        if (now && now.progress && now.progress.message !== said) console.log(`  ${(said = now.progress.message)}`);
        const failed = now && now.progress && now.progress.state === "failed";
        if (failed && what === "update-or-back" && /was put back/.test(said)) return console.log("Went back, as it should when the release can't open newer data.");
        assert.ok(!failed, said);
      }
      console.log(`Updated to ${z} with the button.`);
    }
  } else if (what === "photos") {
    // photos <state> <place>: sends an ordinary photo and an iPhone one, and looks at both.
    const saved = JSON.parse(fs.readFileSync(a, "utf8"));
    const b = browser(MAIN);
    await b("POST", "/api/sign-in", { username: "tester", password: saved.password, code: saved.backupCodes.pop() });
    fs.writeFileSync(a, JSON.stringify(saved));
    for (let i = 0; !(await b("GET", "/api/state")).library.chosen; i += 1) {
      assert.ok(i < 60, "the chosen place is taken up");
      await new Promise((r) => setTimeout(r, 1000));
    }
    const { counts: before } = (await b("GET", "/api/state")).library;
    for (const name of ["beach.jpg", "beach.heic"]) {
      const data = fs.readFileSync(`${__dirname}/pictures/${name}`);
      const s = await b("POST", "/api/library/start", { folder: name.endsWith("heic") ? "work" : "personal", name, size: data.length, taken: Date.now(), frame: true });
      await b("POST", `/api/library/send/${s.key}?at=0`, data);
      const { id } = await b("POST", "/api/library/finish", { key: s.key });
      for (const size of ["s.jpg", "l.jpg"]) assert.ok((await b.picture(`/library/${id}/${size}`)).length > 1000, `${name} ${size}`);
    }
    const { counts, problem } = (await b("GET", "/api/state")).library;
    assert.deepEqual([counts.personal - before.personal, counts.work - before.work, counts.frame - before.frame, problem], [1, 1, 2, null]);
  } else throw new Error("first, again, reset, nothing-new, photos or update");
  console.log(`${what}: ok`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
