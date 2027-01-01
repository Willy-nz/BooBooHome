"use strict";
const crypto = require("node:crypto");
const { Problem, text } = require("./util");

/*
 * The family's own Plex: signing in, looking through the music, and reading songs. Signing in follows python-plexapi's way
 * (BSD, see THIRD-PARTY.md): the person signs in on Plex's own page, and only the key Plex then gives is kept, encrypted.
 */
const PLAYS = { mp3: "audio/mpeg", flac: "audio/flac", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", aiff: "audio/aiff", wma: "audio/x-ms-wma" };
const PAGE = 60;

/** Whether Sonos can play the file as it is (support.sonos.com/article/79), or Plex has to turn it into an MP3 first. */
function suits(media, part) {
  const kind = String(part.container || media.container || "").toLowerCase();
  const codec = String(media.audioCodec || "").toLowerCase();
  const sound = (part.Stream || []).find((s) => s.streamType === 2) || {};
  if (!PLAYS[kind] || ["opus", "ac3", "eac3", "dca", "truehd", "wmapro", "wmalossless"].includes(codec)) return false;
  if (Number(sound.samplingRate) > 48000 || Number(media.audioChannels) > 2) return false;
  return !(Number(sound.bitDepth) > (["flac", "m4a", "mp4"].includes(kind) ? 24 : 16) && ["flac", "m4a", "mp4", "wav", "aiff"].includes(kind));
}

function playback(e) {
  const change = e.TranscodeSession || {};
  const selected = (items) => {
    if (!Array.isArray(items)) return null;
    return items.length === 1 ? items[0] : items.find((item) => item && ["1", "true"].includes(String(item.selected)));
  };
  const media = selected(e.Media);
  const part = selected(media && media.Part);
  const decision = (type) => {
    const stream = part && Array.isArray(part.Stream) && selected(part.Stream.filter((s) => s && Number(s.streamType) === type));
    return stream && stream.decision;
  };
  const video = change.videoDecision || decision(1);
  const audio = change.audioDecision || decision(2);
  const bandwidth = Number(e.Session && e.Session.bandwidth);
  // A missing transcode session alone does not prove Direct Play.
  let method = "";
  if (video === "transcode") method = "Video transcode";
  else if (audio === "transcode") method = "Audio transcode";
  else if (video === "copy" || audio === "copy" || (part && part.decision === "copy")) method = "Direct Stream";
  else if (part && part.decision === "directplay") method = "Direct Play";
  return { method, converting: video === "transcode", kbps: Number.isFinite(bandwidth) && bandwidth > 0 ? bandwidth : null };
}

function makePlex(store, { fetch, version }) {
  const link = () => store.setting("plex"); // { token (sealed), url, name, id }
  let pending = null; // { id, until }
  let problem = null;
  let hasMusic = null; // not known until looked
  const art = new Map(); // item id -> picture address in Plex

  function headers(token) {
    let client = store.setting("plex_client");
    if (!client) store.setSetting("plex_client", (client = crypto.randomUUID()));
    return { accept: "application/json", "x-plex-client-identifier": client, "x-plex-product": "BooBooHome", "x-plex-version": version, "x-plex-device-name": "BooBooHome", ...(token ? { "x-plex-token": token } : {}) };
  }
  async function site(method, address, token) {
    let r;
    try {
      r = await fetch(`https://plex.tv/api/v2/${address}`, { method, headers: headers(token), signal: AbortSignal.timeout(12000) });
    } catch {
      throw new Problem(502, "Can't reach Plex's website just now. Try again in a minute.");
    }
    if (!r.ok) throw new Problem(502, "Plex's website couldn't do that. Try again in a minute.");
    return r.json();
  }

  /** The address that reaches this Plex server: this computer first, then the home network, then Plex's own secure name for it. */
  async function reach(server) {
    const local = server.connections.filter((c) => c.local && !c.relay);
    const tries = [...new Set(["http://127.0.0.1:32400", ...local.map((c) => `http://${c.address.includes(":") ? `[${c.address}]` : c.address}:${c.port}`), ...local.map((c) => c.uri), ...server.connections.filter((c) => !c.local && !c.relay).map((c) => c.uri)])];
    for (const url of tries) {
      try {
        const who = await fetch(`${url}/identity`, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(3000) });
        if (!who.ok || (await who.json()).MediaContainer.machineIdentifier !== server.clientIdentifier) continue;
        // Some set-ups answer that but want a secure address for the rest.
        const real = await fetch(`${url}/library/sections`, { headers: headers(server.accessToken), redirect: "error", signal: AbortSignal.timeout(5000) });
        if (real.ok) return url;
      } catch {
        /* try the next */
      }
    }
    return null;
  }

  async function get(address, more = {}) {
    const l = link();
    if (!l) throw new Problem(409, "Plex isn't linked yet.", "plex_unlinked");
    let r;
    try {
      r = await fetch(l.url + address, { headers: { ...headers(store.unseal(l.token)), ...more.headers }, redirect: "error", signal: more.stream ? undefined : AbortSignal.timeout(12000) });
    } catch {
      problem = "Can't reach Plex just now. Check it's running.";
      throw new Problem(502, problem);
    }
    if (r.status === 401) {
      problem = "Plex didn't accept the link any more. Link it again, under More.";
      throw new Problem(502, problem);
    }
    problem = null;
    return r;
  }
  async function ask(address) {
    const r = await get(address);
    if (r.status === 404) throw new Problem(404, "That music isn't in Plex any more.");
    if (!r.ok) throw new Problem(502, "Plex couldn't do that.");
    return (await r.json()).MediaContainer || {};
  }
  const id = (input) => {
    if (!/^\d{1,12}$/.test(String(input))) throw new Problem(400, "That isn't something in Plex.");
    return String(input);
  };
  function keepArt(key, thumb) {
    if (art.size > 5000) art.delete(art.keys().next().value);
    art.set(key, thumb);
  }
  function item(entry) {
    const thumb = entry.thumb || entry.composite || entry.parentThumb || entry.grandparentThumb;
    const key = String(entry.ratingKey);
    if (thumb) keepArt(key, thumb);
    return { id: key, kind: entry.type, title: entry.title || "", artist: entry.type === "artist" ? "" : entry.originalTitle || entry.grandparentTitle || entry.parentTitle || "", album: entry.type === "track" ? entry.parentTitle || "" : "", seconds: Math.round((entry.duration || 0) / 1000), art: Boolean(thumb), songs: entry.leafCount || 0 };
  }
  const items = (c) => (c.Metadata || []).map(item);

  async function sectionsOfMusic() {
    const found = ((await ask("/library/sections")).Directory || []).filter((s) => s.type === "artist" && /^\d+$/.test(s.key));
    hasMusic = found.length > 0;
    return found;
  }

  return {
    PLAYS,
    /** Whether there's a music library at all, so the page needn't offer an empty one. */
    lookForMusic: () => (link() ? sectionsOfMusic().then(() => {}, () => {}) : Promise.resolve()),
    status: () => (link() ? { linked: true, name: link().name, problem, music: hasMusic } : { linked: false }),
    async startLink() {
      const pin = await site("POST", "pins?strong=true");
      if (!/^[\w-]{4,80}$/.test(String(pin.code)) || !/^\d+$/.test(String(pin.id))) throw new Problem(502, "Plex's website couldn't do that. Try again in a minute.");
      pending = { id: pin.id, until: Date.now() + 15 * 60000 };
      const q = new URLSearchParams({ clientID: headers()["x-plex-client-identifier"], code: pin.code, "context[device][product]": "BooBooHome", "context[device][deviceName]": "BooBooHome" });
      return { url: `https://app.plex.tv/auth#?${q}` };
    },
    /** Looks whether they've signed in yet, and if so finds their Plex server. */
    async checkLink() {
      if (!pending || pending.until < Date.now()) return { gone: true };
      const pin = await site("GET", `pins/${pending.id}`);
      if (!pin.authToken) return { waiting: true };
      const servers = (await site("GET", "resources?includeHttps=1", pin.authToken)).filter((r) => String(r.provides).split(",").includes("server") && r.accessToken);
      if (!servers.length) {
        pending = null;
        throw new Problem(404, "That Plex account doesn't have a Plex server.");
      }
      // Their own first, then one shared with them.
      for (const server of servers.sort((a, b) => Number(b.owned) - Number(a.owned))) {
        const url = await reach(server);
        if (!url) continue;
        store.setSetting("plex", { token: store.seal(server.accessToken), url, name: server.name, id: server.clientIdentifier });
        pending = null;
        problem = null;
        art.clear();
        hasMusic = null;
        await this.lookForMusic();
        return { linked: true, name: server.name };
      }
      pending = null;
      throw new Problem(502, `Signed in, but this computer can't reach your Plex server (${servers.map((s) => s.name).join(", ")}). Check it's running.`);
    },
    unlink() {
      store.setSetting("plex", null);
      problem = null;
      art.clear();
    },

    async browse(what, words, fromInput) {
      const from = Math.max(0, Math.min(100000, Number(fromInput) || 0));
      const page = (size) => `X-Plex-Container-Start=${from}&X-Plex-Container-Size=${size}`;
      if (what === "playlists") return { items: items(await ask("/playlists?playlistType=audio")), more: false };
      const sections = await sectionsOfMusic();
      if (!sections.length) throw new Problem(404, "There's no music library in your Plex.");
      const each = async (query) => (await Promise.all(sections.map(async (s) => items(await ask(`/library/sections/${s.key}/all?${query}`))))).flat();
      if (what === "albums" || what === "artists") {
        const found = await each(`type=${what === "albums" ? "9&sort=addedAt:desc" : "8&sort=titleSort"}&${page(PAGE)}`);
        return { items: found, more: found.length >= PAGE };
      }
      if (what === "search") {
        const q = encodeURIComponent(text(words, "What to look for", { max: 100 }));
        return { items: (await Promise.all([8, 9, 10].map((type) => each(`type=${type}&title=${q}&${page(24)}`)))).flat(), more: false };
      }
      throw new Problem(404, "BooBooHome doesn't have that.");
    },
    async inside(kind, key) {
      if (kind === "playlist") return items(await ask(`/playlists/${id(key)}/items`));
      if (kind === "album" || kind === "artist") return items(await ask(`/library/metadata/${id(key)}/children`));
      if (kind === "track") return items(await ask(`/library/metadata/${id(key)}`));
      throw new Problem(404, "BooBooHome doesn't have that.");
    },
    /** For these songs, how each can be sent to a speaker: { ending, type, convert }. */
    async ways(ids) {
      const found = new Map();
      for (let i = 0; i < ids.length; i += 40) {
        for (const track of (await ask(`/library/metadata/${ids.slice(i, i + 40).map(id).join(",")}`)).Metadata || []) {
          const media = track.Media && track.Media[0];
          const part = media && media.Part && media.Part[0];
          if (!part) continue;
          const asIs = suits(media, part);
          const ending = asIs ? String(part.container || media.container).toLowerCase() : "mp3";
          found.set(String(track.ratingKey), { ending, type: PLAYS[ending], convert: !asIs });
        }
      }
      return found;
    },
    /** Opens one song. A converted one comes from Plex as an MP3 made on the way. */
    async open(key, convert, range) {
      if (convert) {
        const q = new URLSearchParams({ path: `/library/metadata/${id(key)}`, mediaIndex: "0", partIndex: "0", protocol: "http", directPlay: "0", directStream: "0", musicBitrate: "320", session: crypto.randomUUID(), "X-Plex-Client-Profile-Extra": "add-transcode-target(type=musicProfile&context=streaming&protocol=http&container=mp3&audioCodec=mp3)" });
        return { type: "audio/mpeg", reply: await get(`/music/:/transcode/universal/start.mp3?${q}`, { stream: true, headers: { accept: "*/*" } }) };
      }
      const track = ((await ask(`/library/metadata/${id(key)}`)).Metadata || [])[0];
      const media = track && track.Media && track.Media[0];
      const part = media && media.Part && media.Part[0];
      if (!part || !/^\/library\/parts\/\d+\/\d+\/[^?#]+$/.test(part.key) || part.key.includes("..")) throw new Problem(404, "That song isn't in Plex any more.");
      return { type: PLAYS[String(part.container || media.container).toLowerCase()] || "application/octet-stream", reply: await get(part.key, { stream: true, headers: { accept: "*/*", ...(range ? { range } : {}) } }) };
    },
    /** Whether Plex is answering, linked or not. */
    async running() {
      try {
        const r = await fetch(`${link() ? link().url : "http://127.0.0.1:32400"}/identity`, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(6000) });
        const machine = r.ok && (await r.json()).MediaContainer.machineIdentifier;
        return Boolean(machine && (!link() || machine === link().id));
      } catch {
        return false;
      }
    },
    /** What everyone is watching or playing now, or null if this link isn't allowed to know. */
    async streams() {
      const l = link();
      let list;
      try {
        const r = await fetch(`${l.url}/status/sessions`, { headers: headers(store.unseal(l.token)), redirect: "error", signal: AbortSignal.timeout(8000) });
        if (!r.ok) return null;
        list = ((await r.json()).MediaContainer || {}).Metadata || [];
      } catch {
        return null;
      }
      return list.slice(0, 30).map((e) => {
        const player = e.Player || {};
        const live = String(e.live) === "1" || e.live === true;
        const track = e.type === "track";
        const picture = /^\d{1,12}$/.test(String(e.ratingKey)) && (track ? [e.thumb, e.parentThumb] : [e.grandparentThumb, e.thumb]).find((t) => /^\/[A-Za-z0-9/_:.-]+$/.test(t || ""));
        if (picture) keepArt(String(e.ratingKey), picture);
        const episode = e.type === "episode" && !live && e.parentIndex !== undefined && e.index !== undefined ? `Season ${e.parentIndex}, episode ${e.index}` : "";
        return {
          title: String((!track && e.grandparentTitle) || e.title || "Something"), about: [episode, track ? e.grandparentTitle : e.grandparentTitle ? e.title : e.year].filter(Boolean).join(", "),
          kind: live ? "Live TV" : { movie: "Movie", episode: "TV show", track: "Music", photo: "Photo" }[e.type] || "Video",
          who: String((e.User && e.User.title) || ""), where: String(player.title || player.product || ""), away: ["0", "false"].includes(String(player.local)),
          status: ["playing", "paused", "buffering"].includes(player.state) ? player.state : "", paused: player.state === "paused", at: Math.round((e.viewOffset || 0) / 1000), seconds: live ? 0 : Math.round((e.duration || 0) / 1000),
          // Changing the picture is the heavy work; changing only the sound is light.
          ...playback(e), art: picture ? `/api/music/art/${e.ratingKey}` : null,
        };
      });
    },
    async picture(key) {
      if (!art.has(id(key))) items(await ask(`/library/metadata/${key}`));
      const thumb = art.get(String(key));
      if (!thumb || !/^\/[A-Za-z0-9/_:.-]+$/.test(thumb) || thumb.includes("..")) throw new Problem(404, "No picture.");
      const r = await get(`/photo/:/transcode?width=360&height=360&minSize=1&upscale=1&url=${encodeURIComponent(thumb)}`, { headers: { accept: "image/*" } });
      const type = (r.headers.get("content-type") || "").split(";")[0];
      if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Problem(404, "No picture.");
      return { type, body: Buffer.from(await r.arrayBuffer()) };
    },
  };
}
module.exports = { makePlex, suits };
