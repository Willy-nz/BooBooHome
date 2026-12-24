"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, test } = require("node:test");
const { createMusic } = require("../music");

/* A pretend Plex and two pretend speakers that keep a real group and queue. */
const servers = [];
const listen = (handler) => new Promise((done) => { const server = http.createServer(handler); servers.push(server); server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${server.address().port}`)); });
const speakers = [{ id: "RINCON_A", name: "Kitchen & Dining", lead: "RINCON_A", queue: [], volume: 20 }, { id: "RINCON_B", name: "Lounge", lead: "RINCON_B", queue: [], volume: 30 }];
const log = [];
const xmlEscape = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const back = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const read = (request) => new Promise((done) => { let body = ""; request.on("data", (d) => (body += d)); request.on("end", () => done(body)); });
let music, home;
const plexKeys = [];

before(async () => {
  for (const speaker of speakers) speaker.base = await listen(async (request, response) => {
    const body = await read(request);
    const action = /#(\w+)"/.exec(request.headers.soapaction)[1];
    const value = (name) => { const found = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body); return found ? back(found[1]) : ""; };
    log.push(`${speaker.id} ${action}`);
    let answer = "";
    if (action === "GetZoneGroupState") {
      const state = speakers.filter((s) => s.lead === s.id).map((lead) => `<ZoneGroup Coordinator="${lead.id}" ID="x">${speakers.filter((s) => s.lead === lead.id).map((s) => `<ZoneGroupMember UUID="${s.id}" Location="${s.base}/xml/device_description.xml" ZoneName="${xmlEscape(s.name)}"/>`).join("")}<ZoneGroupMember UUID="HIDDEN" Location="${lead.base}/x" ZoneName="Sub" Invisible="1"/></ZoneGroup>`).join("");
      answer = `<ZoneGroupState>${xmlEscape(`<ZoneGroupState><ZoneGroups>${state}</ZoneGroups></ZoneGroupState>`)}</ZoneGroupState>`;
    } else if (action === "GetVolume") answer = `<CurrentVolume>${speaker.volume}</CurrentVolume>`;
    else if (action === "SetVolume") speaker.volume = Number(value("DesiredVolume"));
    else if (action === "BecomeCoordinatorOfStandaloneGroup") speaker.lead = speaker.id;
    else if (action === "SetAVTransportURI") { const uri = value("CurrentURI"); if (uri.startsWith("x-rincon:")) speaker.lead = uri.slice(9); else assert.equal(uri, `x-rincon-queue:${speaker.id}#0`); }
    else if (action === "RemoveAllTracksFromQueue") speaker.queue = [];
    else if (action === "AddURIToQueue") speaker.queue.push({ uri: value("EnqueuedURI"), about: value("EnqueuedURIMetaData") });
    else if (action === "Play") speaker.playing = true;
    else if (action === "Pause") speaker.playing = false;
    else if (action === "Next") return response.writeHead(500).end("<s:Fault><errorCode>711</errorCode></s:Fault>");
    else if (action === "GetTransportInfo") answer = `<CurrentTransportState>${speaker.playing ? "PLAYING" : "STOPPED"}</CurrentTransportState>`;
    else if (action === "GetPositionInfo") { const now = speaker.queue[0]; answer = now ? `<TrackMetaData>${xmlEscape(now.about)}</TrackMetaData><TrackURI>${xmlEscape(now.uri)}</TrackURI>` : ""; }
    response.end(`<s:Envelope><s:Body><u:R>${answer}</u:R></s:Body></s:Envelope>`);
  });
  const track = (n, container, title) => ({ ratingKey: String(n), type: "track", title: title || `Song ${n}`, grandparentTitle: "Tom & Co", parentTitle: "First", duration: 61000, thumb: "/library/metadata/9/thumb/1", Media: [{ container, Part: [{ key: `/library/parts/${n}/1/file.${container}`, container }] }] });
  const tracks = [track(1, "mp3", 'Fish & "Chips" <live>'), track(2, "flac"), track(3, "ape"), track(4, "mp3")];
  const plex = await listen((request, response) => {
    plexKeys.push(request.headers["x-plex-token"]);
    const reply = (container) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ MediaContainer: container }));
    const { pathname } = new URL(request.url, "http://x");
    if (pathname === "/playlists/50/items" || pathname === "/library/metadata/9/children") return reply({ Metadata: tracks });
    if (pathname === "/playlists") return reply({ Metadata: [{ ratingKey: "50", type: "playlist", title: "Dinner", composite: "/playlists/50/composite/1" }] });
    const one = /^\/library\/metadata\/(\d+)$/.exec(pathname);
    if (one) return reply({ Metadata: tracks.filter((t) => t.ratingKey === one[1]) });
    if (pathname.startsWith("/library/parts/")) return request.headers.range ? response.writeHead(206, { "content-range": "bytes 2-4/5", "content-length": 3 }).end("cde") : response.writeHead(200, { "content-length": 5 }).end("abcde");
    return response.writeHead(404).end();
  });
  music = createMusic({ plexUrl: plex, plexToken: "secret-token", cookieSecret: "s", sonos: [speakers[0].base.slice(7)] }, { speakerPort: true, waitForRest: true });
  home = await listen(async (request, response) => {
    const [, key, signature] = /^\/song\/(\d+)-([0-9a-f]{32})\./.exec(request.url);
    await music.song(request, response, key, signature).catch((error) => response.writeHead(error.status).end());
  });
});
after(() => servers.forEach((server) => { server.close(); server.closeAllConnections(); }));

const port = () => Number(new URL(home).port);

test("finds both rooms from one speaker, and leaves out hidden ones", async () => {
  const state = await music.state();
  assert.deepEqual(state.groups.map((g) => [g.id, g.playing, g.rooms.map((r) => `${r.name} ${r.volume}`)]), [["RINCON_A", false, ["Kitchen & Dining 20"]], ["RINCON_B", false, ["Lounge 30"]]]);
});

test("plays a playlist in both rooms, in order, leaving out what Sonos can't play", async () => {
  assert.deepEqual(await music.play({ rooms: ["RINCON_B", "RINCON_A"], kind: "playlist", id: "50" }, port()), { songs: 3, left: 1 });
  assert.equal(speakers[0].lead, "RINCON_B");
  assert.deepEqual(speakers[1].queue.map((song) => /\/song\/(\d+)-/.exec(song.uri)[1]), ["1", "2", "4"]);
  const { groups } = await music.state();
  assert.equal(groups.length, 1);
  assert.deepEqual([groups[0].playing, groups[0].title, groups[0].artist, groups[0].trackId], [true, 'Fish & "Chips" <live>', "Tom & Co", "1"]);
});

test("the speaker is given a song by an address with no Plex sign-in in it", async () => {
  const { uri, about } = speakers[1].queue[0];
  assert.ok(!(uri + about).includes("secret-token"));
  assert.equal(await (await fetch(uri)).text(), "abcde");
  const part = await fetch(uri, { headers: { range: "bytes=2-" } });
  assert.deepEqual([part.status, part.headers.get("content-range"), await part.text()], [206, "bytes 2-4/5", "cde"]);
  assert.equal((await fetch(uri, { method: "HEAD" })).headers.get("content-type"), "audio/mpeg");
  assert.equal((await fetch(uri.replace("/song/1-", "/song/2-"))).status, 404);
  assert.ok(plexKeys.every((key) => key === "secret-token"));
});

test("playing in one room splits the pair, and can start partway", async () => {
  await music.play({ rooms: ["RINCON_A"], kind: "album", id: "9", from: "2" }, port());
  assert.deepEqual([speakers[0].lead, speakers[1].lead], ["RINCON_A", "RINCON_B"]);
  assert.deepEqual(speakers[0].queue.length, 2);
  await music.play({ rooms: ["RINCON_B", "RINCON_A"], kind: "track", id: "4" }, port());
  await music.play({ rooms: ["RINCON_B"], kind: "track", id: "4" }, port());
  assert.deepEqual([speakers[0].lead, speakers[1].lead], ["RINCON_A", "RINCON_B"]);
});

test("pauses, changes one room's volume, and explains the last song", async () => {
  await music.control("RINCON_B", "pause");
  assert.equal(speakers[1].playing, false);
  await music.volume("RINCON_A", 12);
  assert.deepEqual(speakers.map((s) => s.volume), [12, 30]);
  await assert.rejects(music.volume("RINCON_A", 101), /0 to 100/);
  await assert.rejects(music.control("RINCON_B", "next"), /last song/);
  await assert.rejects(music.play({ rooms: ["RINCON_B"], kind: "track", id: "3" }, port()), /can't play this kind/);
  await assert.rejects(music.play({ rooms: [], kind: "track", id: "1" }, port()), /Choose a speaker/);
  await assert.rejects(music.inside("album", "9/../../x"), /isn't something in Plex/);
});
