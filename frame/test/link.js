"use strict";
/* Test only: makes a login and a few things to show, and links the screen showing <code>. */
const fs = require("node:fs");
const path = require("node:path");
const { totpCode, nowStep } = require("../../server/src/auth");
const { today, addDays } = require("../../server/src/util");
const [, , dataDir, code] = process.argv;
const base = "http://localhost:8099";
let cookie = "";
async function call(where, body) {
  const r = await fetch(base + where, { method: "POST", headers: { cookie, origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
  const data = await r.json();
  if (!r.ok) throw new Error(`${where}: ${data.error}`);
  return data;
}
(async () => {
  const token = fs.readFileSync(path.join(dataDir, "setup-link.txt"), "utf8").trim().split("#join=")[1];
  const { secret } = await call("/api/join/look", { token });
  await call("/api/join", { token, name: "Tester", username: "tester", password: "a long enough password", code: totpCode(secret, nowStep()) });
  const mum = await call("/api/people", { name: "Mum", kind: "adult", colour: 0 });
  const rex = await call("/api/people", { name: "Rex", kind: "pet", colour: 3 });
  await call("/api/events", { title: "Vet", date: addDays(today(), 1), startTime: "11:00", people: [rex.id], requestKey: "frame-test-000000001" });
  await call("/api/events", { title: "Gym", date: today(), startTime: "18:00", people: [mum.id], requestKey: "frame-test-000000002" });
  await call("/api/screens", { code, name: "Frame" });
})().catch((e) => { console.error(e); process.exit(1); });
