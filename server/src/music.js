"use strict";
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { Problem, sha256 } = require("./util");
const { makePlex } = require("./plex");
const { makeSonos } = require("./sonos");

const MOST = 300;

/**
 * Plex music on the Sonos speakers. The server tells a speaker what to play and hands it each song from Plex, at an address only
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

  async function look() {
    const groups = (await sonos.now()).map(({ uri, cover, ...g }) => {
      const ours = OURS.exec(uri || "");
      const art = ours ? `/api/music/art/${ours[1]}` : /^\/getaa\?/.test(cover) ? `/api/music/cover?group=${g.id}&v=${sha256(uri + cover).slice(0, 10)}` : null;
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

    const mine = (turn += 1);
    // One at a time: whatever was being lined up stops at its next song, and only the latest choice plays.
    const mineToStart = starting.then(async () => {
      await lining;
      if (mine !== turn) return;
      const leader = await sonos.gather([...new Set(input.rooms.map(String))]);
      const here = `http://${await sonos.myAddress(leader.base)}:${songPort}`;
      const add = (s) => sonos.add(leader, { ...s, type: ways.get(s.id).type, address: here + songPath(s.id, ways.get(s.id)) });
      await sonos.clear(leader);
      await add(songs[0]);
      await sonos.start(leader);
      // The rest go in while the first one plays, unless something else is started meanwhile.
      lining = (async () => {
        for (const s of songs.slice(1)) {
          if (mine !== turn) return;
          await add(s);
        }
      })().catch((error) => console.error("Couldn't line up the rest of the music:", error.message));
    });
    starting = mineToStart.catch(() => {});
    await mineToStart;
    return { songs: songs.length };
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
    warm: () => sonos.groups().then(onChange, () => {}),
    play: async (input) => ({ ...(await play(input)), ...(await after(null)) }),
    control: (b) => after(sonos.control(String(b.group), b.action)),
    volume: (b) => after(sonos.volume(b)),
    room: (b) => after(sonos.setRoom({ group: String(b.group), room: String(b.room), on: b.on === true })),
    cover: (id) => sonos.cover(id),
    settled: () => lining,
    setPort: (port) => (songPort = port), // tests use any free one
  };
}
module.exports = { makeMusic };
