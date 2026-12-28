"use strict";
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { Problem, sha256, text } = require("./util");
const { makePlex } = require("./plex");
const { makeSonos, coverAt, webPicture, SPOTIFY } = require("./sonos");

const MOST = 300;
const MOST_LINKS = 60;

/** What a Spotify link points at. Links come from Spotify's Share button, sometimes with a country in the middle. */
function readSpotify(words) {
  const found = /(?:^spotify:|^(?:https:\/\/)?open\.spotify\.com\/(?:intl-[\w-]+\/)?)(\w+)[:/]([A-Za-z0-9]{10,40})(?:[?#]\S*)?$/.exec(words);
  if (found && SPOTIFY[found[1]]) return { kind: found[1], key: found[2] };
  if (found && found[1] === "artist") throw new Problem(400, "Sonos can't play a whole artist from a link. Use one of their albums, or a \"This Is\" playlist.");
  throw new Problem(400, "That isn't a Spotify link. In Spotify, tap Share on a playlist or album, then Copy link.");
}

/**
 * Music on the Sonos speakers. Favourites (Spotify, iHeartRadio and others) are played by the speakers through the services set up
 * in the Sonos app; BooBooHome never has those sign-ins. For Plex, the server tells a speaker what to play and hands it each song from Plex, at an address only
 * this server can make, on the home network's port. The speakers never see the Plex sign-in, and Plex needn't be linked in Sonos.
 */
function makeMusic(store, { fetch, version, screenPort, onChange, sonosOptions = {} }) {
  let songPort = screenPort;
  const plex = makePlex(store, { fetch, version });
  const sonos = makeSonos({ fetch, ...sonosOptions });
  let turn = 0;
  let last = null; // { at, value }
  let asking = null;
  let lining = Promise.resolve();
  let starting = Promise.resolve();

  const signature = (id, ending, convert) => store.sign(`song:${id}:${ending}:${convert ? 1 : 0}`).slice(0, 32);
  const songPath = (id, way) => `/music/song/${id}-${way.convert ? "c" : "a"}-${signature(id, way.ending, way.convert)}.${way.ending}`;
  const OURS = /\/music\/song\/(\d{1,12})-[ac]-[\w-]{32}\.\w+$/;

  const pickArtAt = (id, cover) => `/api/music/pick-art/${id}?v=${sha256(cover).slice(0, 10)}`;
  async function look() {
    const groups = (await sonos.now()).map(({ uri, cover, ...g }) => {
      const ours = OURS.exec(uri || "");
      const art = ours ? `/api/music/art/${ours[1]}` : coverAt("", cover) || /\/getaa\?/.test(cover) ? `/api/music/cover?group=${g.id}&v=${sha256(uri + cover).slice(0, 10)}` : null;
      // A station often sends no picture of its own; its favourite has one.
      const station = !art && g.source === "Radio" && saved.find((f) => f.live && [g.title, g.artist].includes(f.title) && coverAt(f.base, f.cover));
      if (station) return { ...g, art: pickArtAt(station.id, station.cover) };
      return { ...g, source: ours ? "Plex" : g.source, art };
    });
    last = { at: Date.now(), value: { groups } };
    return last.value;
  }
  /** What's on now. Several screens asking at once share one look. */
  function now(fresh = false) {
    if (!fresh && last && Date.now() - last.at < 1500) return last.value;
    asking = asking || look().finally(() => (asking = null));
    return asking;
  }
  async function after(work) {
    await work;
    if (asking) await asking.catch(() => {}); // a look from before this would be out of date
    const value = await now(true);
    onChange();
    return value;
  }

  async function play(input) {
    if (!Array.isArray(input.rooms) || !input.rooms.length || input.rooms.length > 32) throw new Problem(400, "Pick a speaker first.");
    let found = await plex.inside(input.kind, input.id);
    if (input.kind === "artist") found = (await Promise.all(found.slice(0, 40).map((a) => plex.inside("album", a.id)))).flat();
    let songs = found.filter((s) => s.kind === "track");
    if (!songs.length) throw new Problem(409, "There are no songs in that.");
    if (input.from !== undefined) {
      const at = songs.findIndex((s) => s.id === String(input.from));
      if (at < 0) throw new Problem(404, "That song isn't in there any more.");
      songs = songs.slice(at);
    }
    if (input.shuffle === true) {
      for (let i = songs.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [songs[i], songs[j]] = [songs[j], songs[i]];
      }
    }
    songs = songs.slice(0, MOST);
    const ways = await plex.ways(songs.map((s) => s.id));
    songs = songs.filter((s) => ways.has(s.id));
    if (!songs.length) throw new Problem(409, "Those songs' files are missing from Plex.");

    await begin(input.rooms, async (leader, stale) => {
      const here = `http://${await sonos.myAddress(leader.base)}:${songPort}`;
      const add = (s) => sonos.add(leader, { ...s, type: ways.get(s.id).type, address: here + songPath(s.id, ways.get(s.id)) });
      await sonos.clear(leader);
      await add(songs[0]);
      await sonos.start(leader);
      // The rest go in while the first one plays, unless something else is started meanwhile.
      lining = (async () => {
        for (const s of songs.slice(1)) {
          if (stale()) return;
          await add(s);
        }
      })().catch((error) => console.error("Couldn't line up the rest of the music:", error.message));
    });
    return { songs: songs.length };
  }
  /** One at a time: whatever was being lined up stops at its next song, and only the latest choice plays. */
  async function begin(rooms, work) {
    const mine = (turn += 1);
    const stale = () => mine !== turn;
    const run = starting.then(async () => {
      await lining;
      if (!stale()) await work(await sonos.gather([...new Set(rooms.map(String))]), stale);
    });
    starting = run.catch(() => {});
    await run;
  }

  /* ---- Favourites: what's saved in the Sonos app (Spotify, iHeartRadio and the rest), and Spotify links added here ---- */
  const links = () => store.setting("music_links", []); // [{ id, kind, key, title, art }]
  let saved = []; // the Sonos app's, as last read
  async function readSaved() {
    saved = (await sonos.favourites()).map((f) => ({ ...f, id: `s${sha256(f.uri + f.title).slice(0, 16)}` }));
    return saved;
  }
  const KINDS = { album: "Album", playlist: "Playlist", track: "Song", show: "Podcast", episode: "Podcast episode" };
  async function picks() {
    let problem = null;
    await readSaved().catch((error) => (problem = error.message));
    const mine = links();
    return {
      problem,
      items: [
        ...mine.map((l) => ({ id: l.id, title: l.title, from: `Spotify ${KINDS[l.kind].toLowerCase()}`, live: false, mine: true, art: l.art ? pickArtAt(l.id, l.art) : null })),
        ...(problem ? [] : saved).filter((f) => !mine.some((l) => f.uri.includes(`spotify%3a${l.kind}%3a${l.key}`))).map((f) => ({ id: f.id, title: f.title, from: f.from, live: f.live, mine: false, art: coverAt(f.base, f.cover) ? pickArtAt(f.id, f.cover) : null })),
      ],
    };
  }
  async function pick(id) {
    const link = links().find((l) => l.id === id);
    if (link) return { link };
    const find = () => saved.find((f) => f.id === id);
    const f = find() || (await readSaved(), find());
    if (!f) throw new Problem(404, "That favourite isn't there any more.");
    return { f };
  }
  async function playPick(input) {
    if (!Array.isArray(input.rooms) || !input.rooms.length || input.rooms.length > 32) throw new Problem(400, "Pick a speaker first.");
    const { link, f } = await pick(String(input.id));
    await begin(input.rooms, async (leader) => {
      try {
        if (f && f.live) return await sonos.live(leader, f);
        await sonos.clear(leader);
        await (link ? sonos.spotify(leader, link) : sonos.line(leader, f));
        return await sonos.start(leader, input.shuffle === true);
      } catch (error) {
        if (!error.sonos) throw error;
        throw new Problem(409, link || /spotify/i.test(f.uri) ? "Sonos couldn't play that from Spotify. Check Spotify is added in the Sonos app, and that it's a Premium account." : "Sonos couldn't play that. Check it still plays in the Sonos app.");
      }
    });
  }
  /** Saves a Spotify link. Spotify's public "embed" page gives its name and cover, with no sign-in. */
  async function addLink(input) {
    const { kind, key } = readSpotify(text(input.link, "The Spotify link", { max: 500 }));
    const list = links();
    if (list.some((l) => l.kind === kind && l.key === key)) throw new Problem(409, "That one's already here.");
    if (list.length >= MOST_LINKS) throw new Problem(409, "That's as many as fit. Take one out first.");
    let title = text(input.name, "The name", { max: 80, optional: true });
    let art = null;
    try {
      const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${kind}/${key}`)}`, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(8000) });
      const about = r.ok ? await r.json() : {};
      if (!title && typeof about.title === "string") title = about.title.trim().slice(0, 80);
      art = webPicture(about.thumbnail_url);
    } catch {
      /* the name can be typed instead */
    }
    if (!title) throw new Problem(422, "Couldn't get its name from Spotify. Type a name for it.", "name_needed");
    // Looked up again, as another phone may have added one meanwhile.
    store.setSetting("music_links", [...links().filter((l) => l.kind !== kind || l.key !== key), { id: `l${crypto.randomBytes(8).toString("hex")}`, kind, key, title, art }]);
    onChange();
  }

  /** Hands one song to a speaker. The signature lets in only addresses made here. */
  async function song(request, response, id, mode, given, ending) {
    const convert = mode === "c";
    const want = signature(id, ending, convert);
    if (given.length !== want.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want))) throw new Problem(404, "There's nothing at that address.");
    if (convert && request.method === "HEAD") {
      response.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store" });
      return response.end();
    }
    const range = /^bytes=\d*-\d*$/.test(request.headers.range || "") ? request.headers.range : null;
    const { type, reply } = await plex.open(id, convert, range);
    if (!reply.ok || !reply.body) throw new Problem(502, "Plex couldn't give that song.");
    const headers = { "content-type": type, "cache-control": "no-store", ...(convert ? {} : { "accept-ranges": "bytes" }) };
    for (const name of convert ? [] : ["content-length", "content-range"]) if (reply.headers.get(name)) headers[name] = reply.headers.get(name);
    response.writeHead(convert ? 200 : reply.status, headers);
    if (request.method === "HEAD") {
      await reply.body.cancel();
      return response.end();
    }
    const body = Readable.fromWeb(reply.body);
    body.on("error", () => response.destroy());
    response.on("close", () => body.destroy());
    body.pipe(response);
    return undefined;
  }

  return {
    plex,
    song,
    now,
    status: () => ({ plex: plex.status(), speakers: sonos.known() }),
    /** Finds the speakers when the server starts, so the Music page is there without waiting. */
    warm: () => Promise.all([sonos.groups().catch(() => {}), plex.lookForMusic()]).then(onChange),
    play: async (input) => ({ ...(await play(input)), ...(await after(null)) }),
    control: (b) => after(sonos.control(String(b.group), b.action)),
    volume: (b) => after(sonos.volume(b)),
    picks,
    playPick: async (input) => {
      await playPick(input);
      return after(null);
    },
    addLink,
    removeLink(id) {
      store.setSetting("music_links", links().filter((l) => l.id !== id));
      onChange();
    },
    async pickArt(id) {
      const { link, f } = await pick(id);
      return link ? sonos.picture("", link.art) : sonos.picture(f.base, f.cover);
    },
    room: (b) => after(sonos.setRoom({ group: String(b.group), room: String(b.room), on: b.on === true })),
    cover: (id) => sonos.cover(id),
    settled: () => lining,
    setPort: (port) => (songPort = port), // tests use any free one
  };
}
module.exports = { makeMusic, readSpotify };
