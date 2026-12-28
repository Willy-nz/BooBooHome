"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { start } = require("./helpers");
const { sonos, plex } = require("./pretend-music");
const { suits } = require("../src/plex");
const { sourceOf, onAir, webPicture } = require("../src/sonos");
const { readSpotify } = require("../src/music");

async function house(t, { link = true, names = ["Kitchen", "Lounge", "Bedroom"] } = {}) {
  const speakers = await sonos(names);
  t.after(speakers.close);
  const px = plex();
  const fetchBoth = (address, options) => (String(address).startsWith("http://127.0.0.1") && !String(address).includes(":32400") ? fetch(address, options) : px.fetch(address, options));
  const h = await start(t, { fetch: fetchBoth, sonosOptions: { look: async () => speakers.rooms.slice(0, 1).map((r) => r.base) } });
  const port = h.app.home.address().port;
  h.app.music.setPort(port);
  const { b } = await h.parent();
  if (link) {
    await b.post("/api/music/plex/start");
    px.signedIn = true;
    assert.equal((await b.post("/api/music/plex/check")).data.linked, true);
  }
  const screen = (await h.linkScreen(b)).b;
  const id = (name) => speakers.room(name).id;
  /** Fetches a song the way a speaker does: no cookies, just the address. */
  const speakerGets = (address, headers = {}, method = "GET") =>
    new Promise((done, fail) => {
      http.request(address, { method, headers }, (r) => {
        const all = [];
        r.on("data", (c) => all.push(c));
        r.on("end", () => done({ status: r.statusCode, headers: r.headers, body: Buffer.concat(all) }));
      }).on("error", fail).end();
    });
  return { ...h, speakers, px, b, screen, id, speakerGets, port };
}

test("linking Plex: signed in on Plex's page, the key kept sealed, never shown", async (t) => {
  const { b, px, store, screen } = await house(t, { link: false });
  assert.equal((await b.get("/api/music/browse?what=albums")).status, 409);
  const started = await b.post("/api/music/plex/start");
  assert.match(started.data.url, /^https:\/\/app\.plex\.tv\/auth#\?clientID=[\w-]+&code=abcd1234/);
  assert.deepEqual((await b.post("/api/music/plex/check")).data, { waiting: true });
  px.signedIn = true;
  assert.deepEqual((await b.post("/api/music/plex/check")).data, { linked: true, name: "Home Plex" });
  assert.ok(!JSON.stringify(store.setting("plex")).includes(px.TOKEN));
  for (const who of [b, screen]) {
    const s = await who.get("/api/state");
    assert.equal(s.data.music.plex.name, "Home Plex");
    assert.ok(!s.buffer.toString().includes(px.TOKEN));
  }
  // The kitchen screen can play music, not change the link.
  assert.ok([401, 403].includes((await screen.post("/api/music/plex/start")).status));
  assert.ok([401, 403].includes((await screen.del("/api/music/plex")).status));
  assert.equal((await b.del("/api/music/plex")).status, 200);
  assert.equal((await b.get("/api/state")).data.music.plex.linked, false);
});

test("choosing music: albums, playlists, artists and search, with covers", async (t) => {
  const { screen, browser, px } = await house(t);
  assert.equal((await screen.get("/api/music/browse?what=albums")).data.items.length, 8);
  assert.equal((await screen.get("/api/music/browse?what=playlists")).data.items[0].title, "Dinner time");
  assert.equal((await screen.get("/api/music/browse?what=artists")).data.items[0].kind, "artist");
  assert.deepEqual((await screen.get("/api/music/browse?what=search&q=pudd")).data.items.map((x) => x.title), ["Puddles"]);
  assert.equal((await screen.get("/api/music/inside?kind=album&id=10")).data.items.length, 4);
  const art = await screen.get("/api/music/art/10");
  assert.equal(art.headers["content-type"], "image/jpeg");
  assert.equal((await screen.get("/api/music/inside?kind=album&id=../../x")).status, 400);
  const stranger = browser("home");
  for (const where of ["/api/music/now", "/api/music/browse?what=albums", "/api/music/art/10", "/api/music/cover?group=x"]) assert.equal((await stranger.get(where)).status, 401, where);
  px.refuse = true;
  const refused = await screen.get("/api/music/browse?what=albums");
  assert.match(refused.data.error, /Link it again/);
  assert.ok((await screen.get("/api/state")).data.music.plex.problem);
});

test("playing an album: queued in order, and the speaker can fetch every song", async (t) => {
  const { app, screen, speakers, id, px, speakerGets } = await house(t);
  const r = await screen.post("/api/music/play", { kind: "album", id: "10", rooms: [id("Kitchen")] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.songs, 4);
  await app.music.settled();
  const kitchen = speakers.room("Kitchen");
  assert.equal(kitchen.queue.length, 4);
  assert.equal(kitchen.playing, true);
  assert.equal(kitchen.mode, "NORMAL");
  assert.deepEqual(speakers.bad, []);
  const g = (await screen.get("/api/music/now")).data.groups.find((x) => x.id === kitchen.id);
  assert.equal(g.title, "First <Song>");
  assert.equal(g.source, "Plex");
  assert.equal(g.art, "/api/music/art/101");
  assert.equal(g.seconds, 200);
  assert.deepEqual(kitchen.queue.map((s) => s.uri.split(".").pop()), ["mp3", "flac", "m4a", "mp3"]);
  const whole = await speakerGets(kitchen.queue[0].uri);
  assert.equal(whole.status, 200);
  assert.deepEqual(whole.body, px.SONG);
  assert.equal(whole.headers["content-type"], "audio/mpeg");
  const part = await speakerGets(kitchen.queue[1].uri, { range: "bytes=10-19" });
  assert.equal(part.status, 206);
  assert.equal(part.body.toString(), "0123456789");
  assert.equal(part.headers["content-range"], "bytes 10-19/4000");
  const asked = await speakerGets(kitchen.queue[1].uri, {}, "HEAD");
  assert.equal(asked.headers["content-length"], "4000");
  // One Sonos can't play as it is comes as an MP3.
  assert.equal((await speakerGets(kitchen.queue[3].uri)).body.toString(), "made into mp3");
  // The Plex sign-in never goes to a speaker, and an address can't be changed to reach another song.
  assert.ok(!JSON.stringify(kitchen.queue).includes(px.TOKEN));
  assert.equal((await speakerGets(kitchen.queue[0].uri.replace("/101-", "/102-"))).status, 404);
  assert.equal((await speakerGets(kitchen.queue[0].uri.replace("-a-", "-c-"))).status, 404);
});

test("songs are only handed out on the home network, not on the phone address", async (t) => {
  const { app, screen, speakers, id, browser } = await house(t);
  await screen.post("/api/music/play", { kind: "track", id: "101", rooms: [id("Kitchen")] });
  await app.music.settled();
  const where = new URL(speakers.room("Kitchen").queue[0].uri).pathname;
  assert.equal((await browser("main").get(where)).status, 404);
  assert.equal((await browser("home").get(where)).status, 200);
});

test("starting from a song, shuffling, and changing your mind", async (t) => {
  const { app, screen, speakers, id } = await house(t);
  const rooms = [id("Kitchen")];
  const kitchen = speakers.room("Kitchen");
  await screen.post("/api/music/play", { kind: "album", id: "10", rooms, from: "103" });
  await app.music.settled();
  assert.equal(kitchen.queue.length, 2);
  await screen.post("/api/music/play", { kind: "playlist", id: "50", rooms, shuffle: true });
  await app.music.settled();
  assert.equal(kitchen.queue.length, 4);
  // Two choices one after the other: only the second one's songs are left.
  await Promise.all([screen.post("/api/music/play", { kind: "album", id: "10", rooms }), new Promise((r) => setTimeout(r, 25)).then(() => screen.post("/api/music/play", { kind: "track", id: "102", rooms }))]);
  await app.music.settled();
  assert.deepEqual(kitchen.queue.map((s) => /song\/(\d+)/.exec(s.uri)[1]), ["102"]);
  await screen.post("/api/music/play", { kind: "artist", id: "5", rooms });
  await app.music.settled();
  assert.equal(kitchen.queue.length, 4);
});

test("pause, skip and volume, with plain words at the ends", async (t) => {
  const { app, screen, speakers, id } = await house(t);
  const kitchen = speakers.room("Kitchen");
  const group = kitchen.id;
  assert.match((await screen.post("/api/music/control", { group, action: "play" })).data.error, /nothing lined up/i);
  await screen.post("/api/music/play", { kind: "album", id: "10", rooms: [id("Kitchen")] });
  await app.music.settled();
  const paused = await screen.post("/api/music/control", { group, action: "pause" });
  assert.equal(paused.data.groups.find((g) => g.id === group).playing, false);
  await screen.post("/api/music/control", { group, action: "play" });
  const next = await screen.post("/api/music/control", { group, action: "next" });
  assert.equal(next.data.groups.find((g) => g.id === group).title, "Puddles");
  for (let i = 0; i < 2; i += 1) await screen.post("/api/music/control", { group, action: "next" });
  assert.equal((await screen.post("/api/music/control", { group, action: "next" })).data.error, "That was the last song.");
  await screen.post("/api/music/volume", { group, by: 4 });
  assert.equal(kitchen.volume, 24);
  assert.equal((await screen.post("/api/music/volume", { group, by: 80 })).status, 400);
  assert.equal((await screen.post("/api/music/control", { group, action: "explode" })).status, 400);
  assert.deepEqual(speakers.bad, []);
});

test("adding and taking out speakers keeps the music going", async (t) => {
  const { app, screen, speakers, id } = await house(t);
  await screen.post("/api/music/play", { kind: "album", id: "10", rooms: [id("Kitchen")] });
  await app.music.settled();
  let r = await screen.post("/api/music/room", { group: id("Kitchen"), room: id("Lounge"), on: true });
  assert.deepEqual(r.data.groups.find((g) => g.id === id("Kitchen")).rooms.map((x) => x.name), ["Kitchen", "Lounge"]);
  await screen.post("/api/music/volume", { room: id("Lounge"), by: -4 });
  assert.deepEqual([speakers.room("Kitchen").volume, speakers.room("Lounge").volume], [20, 16]);
  // The one leading leaves, and the other plays on.
  r = await screen.post("/api/music/room", { group: id("Kitchen"), room: id("Kitchen"), on: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const lounge = r.data.groups.find((g) => g.id === id("Lounge"));
  assert.equal(lounge.playing, true);
  assert.equal(lounge.title, "First <Song>");
  assert.match((await screen.post("/api/music/room", { group: id("Lounge"), room: id("Lounge"), on: false })).data.error, /only speaker/);
  // Playing on two that are apart brings them together first.
  await screen.post("/api/music/play", { kind: "album", id: "10", rooms: [id("Bedroom"), id("Kitchen")] });
  await app.music.settled();
  assert.equal(speakers.room("Kitchen").leader, id("Bedroom"));
  assert.deepEqual(speakers.bad, []);
});

test("Spotify and the TV show as what they are, with a cover only from the speaker", async (t) => {
  const { app, screen, speakers } = await house(t);
  const lounge = speakers.room("Lounge");
  Object.assign(lounge, { playing: true, uri: "x-sonos-vli:RINCON_1:2,spotify:abc", about: '<DIDL-Lite><item><dc:title>A Song</dc:title><dc:creator>A Band</dc:creator><upnp:albumArtURI>/getaa?s=1&amp;u=x</upnp:albumArtURI></item></DIDL-Lite>' });
  Object.assign(speakers.room("Bedroom"), { playing: true, uri: "x-sonos-htastream:RINCON_1:spdif", about: "" });
  const { groups } = (await screen.get("/api/music/now")).data;
  const l = groups.find((g) => g.id === lounge.id);
  assert.deepEqual([l.source, l.title, l.artist], ["Spotify", "A Song", "A Band"]);
  assert.equal((await screen.get(l.art)).headers["content-type"], "image/png");
  assert.equal(groups.find((g) => g.rooms[0].name === "Bedroom").title, "TV");
  lounge.about = "<DIDL-Lite><item><upnp:albumArtURI>http://10.0.0.1/secret</upnp:albumArtURI></item></DIDL-Lite>";
  assert.equal((await screen.get(`/api/music/cover?group=${lounge.id}`)).status, 404);
  assert.equal((await app.music.now(true)).groups.find((g) => g.id === lounge.id).art, null);
});

test("no speakers, or one that's gone quiet, says so", async (t) => {
  const { screen, speakers } = await house(t);
  assert.equal((await screen.get("/api/music/now")).data.groups.length, 3);
  speakers.close();
  await new Promise((r) => setTimeout(r, 1600));
  const r = await screen.get("/api/music/now");
  assert.equal(r.data.code, "no_speakers");
  assert.match(r.data.error, /No Sonos speakers found/);
});

test("which files Sonos plays as they are", () => {
  const m = (container, audioCodec, s = {}, more = {}) => suits({ container, audioCodec, audioChannels: 2, ...more }, { container, Stream: [{ streamType: 2, samplingRate: 44100, ...s }] });
  assert.equal(m("mp3", "mp3"), true);
  assert.equal(m("flac", "flac", { bitDepth: 24, samplingRate: 48000 }), true);
  assert.equal(m("flac", "flac", { samplingRate: 96000 }), false);
  assert.equal(m("wav", "pcm", { bitDepth: 24 }), false);
  assert.equal(m("ogg", "opus"), false);
  assert.equal(m("flac", "flac", {}, { audioChannels: 6 }), false);
  assert.equal(m("dsf", "dsd"), false);
  assert.equal(sourceOf("x-rincon-mp3radio://a.example/x"), "Radio");
});

const about = (title, kind) => `<DIDL-Lite><item id="1"><dc:title>${title}</dc:title><upnp:class>${kind}</upnp:class><desc>SA_RINCON1</desc></item></DIDL-Lite>`;
const FAVOURITES = [
  { title: "Made Up FM", from: "iHeartRadio Station", uri: "x-sonosapi-stream:live%3a1?sid=6&flags=32", about: about("Made Up FM", "object.item.audioItem.audioBroadcast"), cover: "https://i.example.com/fm.png" },
  { title: "Rainy & Slow", from: "Spotify Playlist", uri: "x-rincon-cpcontainer:1006206cspotify%3aplaylist%3aAAAAAAAAAAAAAAAAAAAAAA?sid=12", about: about("Rainy", "object.container.playlistContainer"), cover: "http://192.168.1.1/admin.png" },
  { title: "Just a page", from: "A shortcut", uri: "", type: "shortcut", about: about("x", "object.container") },
];
async function withSpotify(t, options) {
  const x = await house(t, options);
  const real = x.px.fetch;
  x.spotify = { up: true, asked: [] };
  x.px.fetch = async (address, o) => {
    const u = new URL(address);
    if (u.host === "open.spotify.com") { x.spotify.asked.push(u.searchParams.get("url")); return x.spotify.up ? Response.json({ title: "Kitchen Disco", thumbnail_url: "https://i.example.com/disco.jpg" }) : new Response("no", { status: 500 }); }
    if (u.host === "i.example.com") return new Response(Buffer.from("89504e47", "hex"), { headers: { "content-type": "image/png" } });
    return real(address, o);
  };
  x.speakers.favourites = FAVOURITES;
  return x;
}

test("favourites from the Sonos app: radio plays live, a playlist is queued", async (t) => {
  const { screen, speakers, id, browser } = await withSpotify(t);
  const { data } = await screen.get("/api/music/picks");
  assert.deepEqual(data.items.map((x) => [x.title, x.from, x.live, x.mine]), [["Made Up FM", "iHeartRadio Station", true, false], ["Rainy & Slow", "Spotify Playlist", false, false]]);
  assert.equal((await screen.get(data.items[0].art)).headers["content-type"], "image/png");
  assert.equal(data.items[1].art, null); // never a picture from an address on the home network
  assert.equal((await browser("home").get("/api/music/picks")).status, 401);
  assert.equal((await browser("home").get(data.items[0].art)).status, 401);
  const kitchen = speakers.room("Kitchen");
  const rooms = [id("Kitchen")];
  const played = await screen.post("/api/music/picks/play", { id: data.items[0].id, rooms });
  assert.equal(played.status, 200, JSON.stringify(played.data));
  assert.equal(kitchen.uri, FAVOURITES[0].uri);
  assert.equal(kitchen.queue.length, 0);
  const g = played.data.groups.find((x) => x.id === kitchen.id);
  assert.deepEqual([g.playing, g.source, g.title, g.art], [true, "Radio", "Made Up FM", data.items[0].art]);
  speakers.spotifyNumber = ""; // a saved playlist carries its own sign-in words
  speakers.favourites = [{ ...FAVOURITES[1], about: `${FAVOURITES[1].about}#Svc-` }];
  const next = (await screen.get("/api/music/picks")).data.items[0];
  assert.equal((await screen.post("/api/music/picks/play", { id: next.id, rooms, shuffle: true })).status, 200);
  assert.deepEqual([kitchen.queue.length, kitchen.playing, kitchen.mode, kitchen.uri], [1, true, "SHUFFLE_NOREPEAT", `x-rincon-queue:${kitchen.id}#0`]);
  assert.equal((await screen.post("/api/music/picks/play", { id: "sffffffffffffffff", rooms })).status, 404);
  assert.deepEqual(speakers.bad, []);
});

test("Spotify links: added on a phone, named by Spotify, and played", async (t) => {
  const { b, screen, speakers, id, spotify } = await withSpotify(t);
  speakers.favourites = [];
  const link = "https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123";
  assert.ok([401, 403].includes((await screen.post("/api/music/links", { link })).status)); // the kitchen screen only plays
  const added = await b.post("/api/music/links", { link });
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.deepEqual(spotify.asked, ["https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"]);
  const [x] = added.data.items;
  assert.deepEqual([x.title, x.from, x.mine], ["Kitchen Disco", "Spotify playlist", true]);
  assert.equal((await screen.get(x.art)).headers["content-type"], "image/png");
  assert.equal((await b.post("/api/music/links", { link })).status, 409);
  // The first of Spotify's two numbers is refused here, so the second is used.
  const kitchen = speakers.room("Kitchen");
  const rooms = [id("Kitchen")];
  assert.equal((await screen.post("/api/music/picks/play", { id: x.id, rooms })).status, 200);
  assert.equal(kitchen.queue[0].uri, "x-rincon-cpcontainer:1006206cspotify%3aplaylist%3a37i9dQZF1DXcBWIGoYBM5M");
  assert.match(kitchen.queue[0].about, /SA_RINCON3079_X_#Svc3079-0-Token/);
  assert.equal(kitchen.playing, true);
  speakers.noSpotify = true;
  const refused = await screen.post("/api/music/picks/play", { id: x.id, rooms });
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /Spotify is added in the Sonos app/);
  // Spotify's page away: a name can be typed.
  spotify.up = false;
  const album = "spotify:album:6wiUBliPe76YAVpNEdidpY";
  assert.equal((await b.post("/api/music/links", { link: album })).data.code, "name_needed");
  assert.equal((await b.post("/api/music/links", { link: album, name: "Sunday" })).data.items[1].title, "Sunday");
  assert.deepEqual((await b.del(`/api/music/links/${x.id}`)).data.items.map((i) => i.title), ["Sunday"]);
  assert.deepEqual(speakers.bad, []);
});

test("reading Spotify links, station details and covers", () => {
  const key = "37i9dQZF1DXcBWIGoYBM5M";
  assert.deepEqual(readSpotify(`open.spotify.com/album/${key}`), { kind: "album", key });
  for (const bad of ["hello", `https://evil.example/open.spotify.com/album/${key}`, `https://open.spotify.com.evil.example/album/${key}`, `https://open.spotify.com/user/${key}`, `https://open.spotify.com/album/${key}/../x`]) assert.throws(() => readSpotify(bad), /isn't a Spotify link/, bad);
  assert.throws(() => readSpotify(`https://open.spotify.com/artist/${key}`), /whole artist/);
  assert.deepEqual(onAir("A Band - A Song"), { title: "A Song", artist: "A Band" });
  assert.deepEqual(onAir("BR P|TYPE=SNG|TITLE A Song|ARTIST A Band|ALBUM "), { title: "A Song", artist: "A Band" });
  assert.deepEqual(onAir("ZPSTR_CONNECTING"), { title: "", artist: "" });
  assert.equal(webPicture("https://i.scdn.co/image/abc"), "https://i.scdn.co/image/abc");
  for (const bad of ["http://i.scdn.co/x", "https://192.168.1.1/x", "https://2130706433/x", "https://localhost/x", "https://nas.local/x", "https://a.example:8443/x", "https://[::1]/x", "file:///etc/passwd", "", undefined]) assert.equal(webPicture(bad), null, String(bad));
});

test("a Plex with no music library says so, so the page can leave it out", async (t) => {
  const { b, px } = await house(t, { link: false });
  const real = px.fetch;
  px.fetch = (address, o) => (new URL(address).pathname === "/library/sections" && o.headers["x-plex-token"] === px.TOKEN ? Promise.resolve(Response.json({ MediaContainer: { Directory: [{ key: "1", type: "movie" }] } })) : real(address, o));
  await b.post("/api/music/plex/start");
  px.signedIn = true;
  await b.post("/api/music/plex/check");
  assert.equal((await b.get("/api/state")).data.music.plex.music, false);
});
