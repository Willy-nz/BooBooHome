"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { start } = require("./helpers");
const { plex } = require("./pretend-music");

/** A pretend server computer: Plex, Tohyee and Tohyee TV, each of which can be stopped. */
async function computer(t) {
  const px = plex();
  const up = { plex: true, tohyee: true, tv: true };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const h = await start(t, {
    fetch: async (address, options) => {
      const u = new URL(address);
      if (u.host === "localhost:3000" && up.tohyee) return up.tohyee === "degraded" ? json({ status: "degraded", database: "unreachable" }, 503) : json({ status: "ok", database: "ok", version: "1.2.3" });
      if (u.host === "127.0.0.1:34500" && up.tv) return u.pathname === "/channels.json" ? json([{ channelNumber: "1", channelName: "One" }, { channelNumber: "2", channelName: "Two" }]) : json({}, 404);
      if (["localhost:3000", "127.0.0.1:34500"].includes(u.host) || !up.plex) throw new TypeError("nobody there");
      if (u.host === "127.0.0.1:32400") return px.fetch(`http://192.168.1.9:32400${u.pathname}${u.search}`, options);
      return px.fetch(address, options);
    },
  });
  const { b } = await h.parent();
  const link = async () => {
    await b.post("/api/music/plex/start");
    px.signedIn = true;
    assert.equal((await b.post("/api/music/plex/check")).data.linked, true);
  };
  const look = async () => {
    await h.app.monitor.look();
    return Object.fromEntries((await b.get("/api/monitor")).data.services.map((s) => [s.id, s]));
  };
  return { ...h, px, up, b, link, look };
}

test("says what's running, and how busy the computer is", async (t) => {
  const { b, look, up, app } = await computer(t);
  let s = await look();
  assert.deepEqual([s.plex.state, s.tohyee.state, s["tohyee-tv"].state], ["up", "up", "up"]);
  assert.match(s.plex.about, /Link Plex/);
  assert.equal(s.tohyee.about, "Online, version 1.2.3");
  assert.equal(s["tohyee-tv"].about, "Online, 2 channels");
  await new Promise((r) => setTimeout(r, 1100));
  const { computer: c } = (await b.get("/api/monitor")).data;
  assert.ok(c.cpu >= 0 && c.cpu <= 100);
  assert.ok(c.memory.used > 0 && c.memory.used < c.memory.total);
  assert.ok(c.upMinutes >= 0);
  assert.ok(c.history.length > 0);
  assert.equal(c.history.at(-1).cpu, c.cpu);
  assert.ok(c.history.every((s) => s.at > 0 && s.ram >= 0 && s.ram <= 100));
  up.tohyee = "degraded";
  s = await look();
  assert.equal(s.tohyee.state, "trouble");
  assert.match(s.tohyee.about, /database/);
  assert.deepEqual(app.monitor.stopped(), []);
});

test("something that stops shows after two misses, and clears when it's back", async (t) => {
  const { b, look, up, linkScreen } = await computer(t);
  const { b: screen } = await linkScreen(b);
  await look();
  up.tv = false;
  const s = await look();
  assert.equal(s["tohyee-tv"].state, "down");
  assert.ok(s["tohyee-tv"].since > 0);
  assert.deepEqual((await b.get("/api/state")).data.stopped, []);
  await look();
  assert.deepEqual((await b.get("/api/state")).data.stopped, ["Tohyee TV"]);
  assert.deepEqual((await screen.get("/api/state")).data.stopped, ["Tohyee TV"]);
  up.tv = true;
  await look();
  assert.deepEqual((await b.get("/api/state")).data.stopped, []);
});

test("something that was never running isn't called stopped", async (t) => {
  const { app, look, up } = await computer(t);
  up.tv = false;
  await look();
  assert.equal((await look())["tohyee-tv"].state, "down");
  assert.deepEqual(app.monitor.stopped(), []);
});

test("what Plex is streaming: shows, live TV and music", async (t) => {
  const { b, link, look, px, up } = await computer(t);
  await link();
  assert.equal((await look()).plex.about, "Running. Nothing streaming.");
  px.streams = [
    { type: "episode", ratingKey: "900", title: "The One Made Up", grandparentTitle: "Pretend Show", parentIndex: 2, index: 5, grandparentThumb: "/library/metadata/899/thumb/1", duration: 1800000, viewOffset: 600000, User: { title: "Sam" }, Player: { title: "Lounge TV", state: "playing", local: true }, TranscodeSession: { videoDecision: "transcode" } },
    { type: "clip", ratingKey: "live-thing", live: "1", title: "Pretend News", User: { title: "Alex" }, Player: { product: "Plex Web", state: "paused", local: false }, TranscodeSession: { videoDecision: "copy", audioDecision: "transcode" } },
    { type: "track", ratingKey: "101", title: "Puddles", grandparentTitle: "The Made Ups", User: {}, Player: {} },
  ];
  const { plex: p } = await look();
  assert.equal(p.about, "3 streaming");
  const [show, live, song] = p.streams;
  assert.deepEqual([show.title, show.about, show.who, show.where, show.converting, show.at, show.seconds], ["Pretend Show", "Season 2, episode 5, The One Made Up", "Sam", "Lounge TV", true, 600, 1800]);
  assert.equal((await b.get(show.art)).status, 200);
  assert.deepEqual([show.method, live.method, song.method], ["Video transcode", "Audio transcode", ""]);
  assert.deepEqual([show.status, live.status, song.status], ["playing", "paused", ""]);
  assert.deepEqual([live.kind, live.away, live.paused, live.converting, live.art, live.where], ["Live TV", true, true, false, null, "Plex Web"]);
  assert.deepEqual([song.title, song.about, song.kind], ["Puddles", "The Made Ups", "Music"]);
  assert.ok(!JSON.stringify(p).includes(px.TOKEN));
  px.noSessions = true;
  assert.match((await look()).plex.about, /owns the Plex server/);
  assert.equal((await b.get("/api/state")).data.music.plex.problem, null);
  up.plex = false;
  assert.equal((await look()).plex.state, "down");
});

test("only admins and the linked kitchen screen can see it", async (t) => {
  const s = await computer(t);
  const { b: screen } = await s.linkScreen(s.b);
  assert.equal((await screen.get("/api/monitor")).status, 200);
  const member = s.browser();
  await s.join(member, (await s.b.post("/api/logins/invite", { name: "Sam", role: "member" })).data.link.split("#join=")[1], "sam");
  assert.equal((await member.get("/api/monitor")).status, 403);
  for (const door of ["main", "home"]) assert.equal((await s.browser(door).get("/api/monitor")).status, 401);
});

test("Plex uses the selected file and only reports known playback details", async (t) => {
  const { link, look, px } = await computer(t);
  await link();
  px.streams = [
    { Media: [{}, { selected: 1, Part: [{ decision: "directplay" }] }], Session: { bandwidth: "8200" } },
    { Media: [{ Part: [{ Stream: [{ streamType: 1, decision: "copy" }] }] }], Player: { state: "buffering" } },
    { Media: [{ Part: [{ Stream: [{ streamType: 1, decision: "transcode" }] }] }], Session: { bandwidth: "unknown" } },
  ];
  const [direct, copy, video] = (await look()).plex.streams;
  assert.deepEqual([direct.method, direct.kbps], ["Direct Play", 8200]);
  assert.deepEqual([copy.method, copy.status], ["Direct Stream", "buffering"]);
  assert.deepEqual([video.method, video.converting, video.kbps], ["Video transcode", true, null]);
});
