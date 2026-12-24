"use strict";
const crypto = require("node:crypto");
const dgram = require("node:dgram");
const net = require("node:net");
const os = require("node:os");
const { Readable } = require("node:stream");
const { Problem } = require("./photos");

/*
 * Plex music on Sonos speakers, all over the home network. Tohyee isn't
 * involved. This server tells the speakers what to play, and passes them each
 * song from Plex by a signed address, so the Plex sign-in never leaves here.
 */
const PLAYS = { mp3: "audio/mpeg", flac: "audio/flac", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", aiff: "audio/aiff", wma: "audio/x-ms-wma" };
const MOST = 200;
const escape = (text) => String(text === undefined || text === null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
const unescape = (text) => text.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", amp: "&" })[name]);
const tag = (xml, name) => {
  const found = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return found ? unescape(found[1]) : "";
};
const attribute = (text, name) => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(text);
  return found ? unescape(found[1]) : "";
};
const SERVICES = {
  AVTransport: ["/MediaRenderer/AVTransport/Control", "urn:schemas-upnp-org:service:AVTransport:1"],
  RenderingControl: ["/MediaRenderer/RenderingControl/Control", "urn:schemas-upnp-org:service:RenderingControl:1"],
  ZoneGroupTopology: ["/ZoneGroupTopology/Control", "urn:schemas-upnp-org:service:ZoneGroupTopology:1"],
};
const isHome = (address) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address);

/** Asks the network which speakers are there, from every home network card (a VPN's card would miss them). */
function findSpeakers() {
  return new Promise((done) => {
    const found = new Set();
    const sockets = [];
    const cards = Object.values(os.networkInterfaces()).flat().filter((card) => card.family === "IPv4" && !card.internal && isHome(card.address));
    const question = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n');
    for (const card of cards) {
      const socket = dgram.createSocket("udp4");
      sockets.push(socket);
      socket.on("error", () => {});
      socket.on("message", (message, from) => {
        if (/Sonos/i.test(message.toString()) && isHome(from.address)) found.add(`http://${from.address}:1400`);
      });
      socket.bind(0, card.address, () => {
        try {
          socket.setMulticastInterface(card.address);
        } catch { /* The bound card is used anyway. */ }
        for (const wait of [0, 300]) setTimeout(() => socket.send(question, 1900, "239.255.255.250", () => {}), wait);
      });
    }
    setTimeout(() => {
      for (const socket of sockets) try { socket.close(); } catch { /* Already closed. */ }
      done([...found]);
    }, 1800);
  });
}

function createMusic(config, options = {}) {
  const plexOn = Boolean(config.plexUrl && config.plexToken);
  const speakerPort = options.speakerPort || 1400;
  let known = (config.sonos || []).map((address) => (address.includes(":") ? `http://${address}` : `http://${address}:1400`));
  let lastLook = 0;
  let playing = 0;
  const art = new Map();

  // Plex -------------------------------------------------------------------------------------
  async function plexFetch(address, headers = {}) {
    if (!plexOn) throw new Problem(409, "Plex isn't connected yet. Run set-up on the home server.");
    try {
      return await fetch(`${config.plexUrl}${address}`, { headers: { "x-plex-token": config.plexToken, ...headers }, redirect: "error", signal: headers.range !== undefined || headers.stream ? undefined : AbortSignal.timeout(10_000) });
    } catch {
      throw new Problem(502, "Plex can't be reached right now.");
    }
  }
  async function plex(address) {
    const response = await plexFetch(address, { accept: "application/json" });
    if (response.status === 401) throw new Problem(502, "Plex didn't accept the sign-in. Run set-up again.");
    if (response.status === 404) throw new Problem(404, "That music isn't in Plex any more.");
    if (!response.ok) throw new Problem(502, "Plex couldn't do that.");
    return (await response.json()).MediaContainer || {};
  }
  const id = (input) => {
    if (!/^\d{1,12}$/.test(String(input))) throw new Problem(400, "That isn't something in Plex.");
    return String(input);
  };
  function item(entry) {
    const thumb = entry.thumb || entry.composite || entry.parentThumb || entry.grandparentThumb;
    if (thumb) art.set(String(entry.ratingKey), thumb);
    if (art.size > 5000) art.delete(art.keys().next().value);
    const part = entry.Media && entry.Media[0] && entry.Media[0].Part && entry.Media[0].Part[0];
    const ending = part ? String(part.container || (entry.Media[0].container || "")).toLowerCase() : null;
    return { id: String(entry.ratingKey), kind: entry.type, title: entry.title, artist: entry.originalTitle || entry.grandparentTitle || entry.parentTitle || "", album: entry.type === "track" ? entry.parentTitle || "" : "", seconds: Math.round((entry.duration || 0) / 1000), hasArt: Boolean(thumb), ...(entry.type === "track" ? { ending, plays: Boolean(part && PLAYS[ending]) } : {}) };
  }
  const items = (container) => (container.Metadata || []).map(item);
  async function browse(what, words) {
    if (what === "playlists") return items(await plex("/playlists?playlistType=audio"));
    const sections = ((await plex("/library/sections")).Directory || []).filter((section) => section.type === "artist");
    const each = (work) => Promise.all(sections.map((section) => work(`/library/sections/${section.key}/all`))).then((lists) => lists.flat());
    if (what === "albums") return each(async (all) => items(await plex(`${all}?type=9&sort=addedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=60`)));
    if (what === "search") {
      const text = String(words || "").trim().slice(0, 100);
      if (!text) return [];
      const kinds = await Promise.all([8, 9, 10].map((type) => each(async (all) => items(await plex(`${all}?type=${type}&title=${encodeURIComponent(text)}&X-Plex-Container-Start=0&X-Plex-Container-Size=30`)))));
      return kinds.flat();
    }
    throw new Problem(404, "Not found.");
  }
  async function inside(kind, key) {
    if (kind === "playlist") return items(await plex(`/playlists/${id(key)}/items`));
    if (kind === "album" || kind === "artist") return items(await plex(`/library/metadata/${id(key)}/children`));
    if (kind === "track") return items(await plex(`/library/metadata/${id(key)}`));
    throw new Problem(404, "Not found.");
  }
  async function picture(key) {
    if (!art.has(id(key))) items(await plex(`/library/metadata/${key}`));
    const thumb = art.get(String(key));
    if (!thumb || !/^\/[A-Za-z0-9/_:.-]+$/.test(thumb) || thumb.includes("..")) throw new Problem(404, "No picture.");
    const response = await plexFetch(`/photo/:/transcode?width=320&height=320&minSize=1&url=${encodeURIComponent(thumb)}`);
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Problem(404, "No picture.");
    return { type, bytes: Buffer.from(await response.arrayBuffer()) };
  }

  // Songs, for the speakers --------------------------------------------------------------------
  const sign = (key) => crypto.createHmac("sha256", config.cookieSecret).update(`song:${key}`).digest("hex").slice(0, 32);
  const songAddress = (track) => `/song/${track.id}-${sign(track.id)}.${track.ending}`;
  /** Passes one song from Plex to a speaker. The signature lets in only addresses made here. */
  async function song(request, response, key, signature) {
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(sign(key)))) throw new Problem(404, "Not found.");
    const track = ((await plex(`/library/metadata/${id(key)}`)).Metadata || [])[0];
    const media = track && track.Media && track.Media[0];
    const part = media && media.Part && media.Part[0];
    if (!part || !/^\/library\/parts\/[\w./ %()-]+$/.test(part.key)) throw new Problem(404, "Not found.");
    const from = await plexFetch(part.key, request.headers.range ? { range: request.headers.range } : { stream: "1" });
    if (!from.ok) throw new Problem(502, "Plex couldn't give that song.");
    const headers = { "content-type": PLAYS[String(part.container || media.container).toLowerCase()] || "application/octet-stream", "accept-ranges": "bytes" };
    for (const name of ["content-length", "content-range"]) if (from.headers.get(name)) headers[name] = from.headers.get(name);
    response.writeHead(from.status, headers);
    if (request.method === "HEAD") {
      await from.body.cancel();
      return response.end();
    }
    const body = Readable.fromWeb(from.body);
    body.on("error", () => response.destroy());
    response.on("close", () => body.destroy());
    body.pipe(response);
  }

  // Sonos ------------------------------------------------------------------------------------
  async function ask(base, service, action, values = {}) {
    const [where, type] = SERVICES[service];
    const inner = Object.entries(values).map(([name, value]) => `<${name}>${escape(value)}</${name}>`).join("");
    const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
    let response;
    try {
      response = await fetch(base + where, { method: "POST", headers: { "content-type": 'text/xml; charset="utf-8"', soapaction: `"${type}#${action}"` }, body, signal: AbortSignal.timeout(5000), redirect: "error" });
    } catch {
      throw new Problem(502, "A speaker can't be reached right now.");
    }
    const xml = await response.text();
    if (!response.ok) throw Object.assign(new Problem(502, "The speaker couldn't do that."), { sonos: tag(xml, "errorCode") });
    return xml;
  }
  const transport = (base, action, values) => ask(base, "AVTransport", action, { InstanceID: 0, ...values });

  /** The rooms and how they're grouped now, from the first speaker that answers. */
  async function topology() {
    for (let round = 0; round < 2; round += 1) {
      for (const base of known) {
        let xml;
        try {
          xml = tag(await ask(base, "ZoneGroupTopology", "GetZoneGroupState"), "ZoneGroupState");
        } catch {
          continue;
        }
        const groups = [...xml.matchAll(/<ZoneGroup\s[^>]*>[\s\S]*?<\/ZoneGroup>/g)].map(([group]) => ({
          coordinator: attribute(/<ZoneGroup\s[^>]*>/.exec(group)[0], "Coordinator"),
          rooms: [...group.matchAll(/<ZoneGroupMember\s[^>]*>/g)]
            .map(([member]) => ({ id: attribute(member, "UUID"), name: attribute(member, "ZoneName"), base: attribute(member, "Location").replace(/^(http:\/\/[^/]+).*$/, "$1"), hidden: attribute(member, "Invisible") === "1" }))
            .filter((room) => !room.hidden && new RegExp(`^http://[\\d.]+:${options.speakerPort ? "\\d+" : speakerPort}$`).test(room.base)),
        })).filter((group) => group.rooms.some((room) => room.id === group.coordinator));
        if (groups.length) {
          known = groups.flatMap((group) => group.rooms.map((room) => room.base));
          return groups;
        }
      }
      if (round === 0) {
        if (Date.now() - lastLook < 30_000 || options.speakerPort) break;
        lastLook = Date.now();
        known = [...new Set([...known, ...(await findSpeakers())])];
      }
    }
    throw new Problem(502, "No Sonos speakers found on the home network.");
  }
  const lead = (group) => group.rooms.find((room) => room.id === group.coordinator);
  const volumeOf = async (room) => Number(tag(await ask(room.base, "RenderingControl", "GetVolume", { InstanceID: 0, Channel: "Master" }), "CurrentVolume"));

  async function state() {
    const groups = await topology();
    return {
      plex: plexOn,
      groups: await Promise.all(
        groups.map(async (group) => {
          const [info, position, volumes] = await Promise.all([transport(lead(group).base, "GetTransportInfo"), transport(lead(group).base, "GetPositionInfo"), Promise.all(group.rooms.map(volumeOf))]);
          const about = tag(position, "TrackMetaData");
          const song = /\/song\/(\d+)-/.exec(tag(position, "TrackURI"));
          return {
            id: group.coordinator,
            playing: ["PLAYING", "TRANSITIONING"].includes(tag(info, "CurrentTransportState")),
            title: tag(about, "dc:title"),
            artist: tag(about, "dc:creator"),
            trackId: song ? song[1] : null,
            rooms: group.rooms.map((room, index) => ({ id: room.id, name: room.name, volume: volumes[index] })),
          };
        }),
      ),
    };
  }
  async function control(groupId, action) {
    const group = (await topology()).find((entry) => entry.coordinator === groupId);
    if (!group) throw new Problem(409, "The rooms have changed. Try again.");
    const { base } = lead(group);
    if (action === "play") await transport(base, "Play", { Speed: 1 });
    else if (action === "pause") await transport(base, "Pause");
    else if (action === "next" || action === "previous") {
      try {
        await transport(base, action === "next" ? "Next" : "Previous");
      } catch (error) {
        if (error.sonos) throw new Problem(409, action === "next" ? "That was the last song." : "That was the first song.");
        throw error;
      }
    } else throw new Problem(400, "Not something the speakers do.");
  }
  async function volume(roomId, to) {
    if (!Number.isInteger(to) || to < 0 || to > 100) throw new Problem(400, "Volume goes from 0 to 100.");
    const room = (await topology()).flatMap((group) => group.rooms).find((entry) => entry.id === roomId);
    if (!room) throw new Problem(404, "That speaker isn't there.");
    await ask(room.base, "RenderingControl", "SetVolume", { InstanceID: 0, Channel: "Master", DesiredVolume: to });
  }

  /** This computer's own address as a speaker sees it. */
  const myAddress = (base) =>
    new Promise((done, fail) => {
      const { hostname, port } = new URL(base);
      const socket = net.connect(Number(port), hostname, () => {
        done(socket.localAddress);
        socket.destroy();
      });
      socket.setTimeout(4000, () => socket.destroy(new Error("slow")));
      socket.on("error", () => fail(new Problem(502, "A speaker can't be reached right now.")));
    });
  /** Makes exactly these rooms play together, led by the first. */
  async function gather(wanted) {
    let groups = await topology();
    const rooms = wanted.map((roomId) => groups.flatMap((group) => group.rooms).find((room) => room.id === roomId));
    if (!rooms.length || rooms.some((room) => !room)) throw new Problem(409, "Choose a speaker first.");
    const [first, ...others] = rooms;
    if (!groups.some((group) => group.coordinator === first.id)) await transport(first.base, "BecomeCoordinatorOfStandaloneGroup");
    groups = await topology();
    const now = groups.find((group) => group.coordinator === first.id);
    for (const room of now ? now.rooms : []) if (!wanted.includes(room.id)) await transport(room.base, "BecomeCoordinatorOfStandaloneGroup");
    for (const room of others) if (!now || !now.rooms.some((entry) => entry.id === room.id)) await transport(room.base, "SetAVTransportURI", { CurrentURI: `x-rincon:${first.id}`, CurrentURIMetaData: "" });
    return first;
  }
  async function play(input, port) {
    if (!Array.isArray(input.rooms) || input.rooms.length > 32) throw new Problem(400, "Choose a speaker first.");
    let found = await inside(input.kind, input.id);
    if (input.kind === "artist") found = (await Promise.all(found.slice(0, 40).map((album) => inside("album", album.id)))).flat();
    let tracks = found.filter((track) => track.kind === "track" && track.plays);
    const left = found.filter((track) => track.kind === "track").length - tracks.length;
    if (!tracks.length) throw new Problem(409, left ? "Sonos can't play this kind of music file." : "There are no songs in that.");
    if (input.from !== undefined) {
      const at = tracks.findIndex((track) => track.id === String(input.from));
      if (at < 0) throw new Problem(409, "Sonos can't play that song's kind of file.");
      tracks = tracks.slice(at);
    }
    if (input.shuffle === true) for (let i = tracks.length - 1; i > 0; i -= 1) {
      const j = crypto.randomInt(i + 1);
      [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    }
    tracks = tracks.slice(0, MOST);
    const mine = (playing += 1);
    const first = await gather([...new Set(input.rooms.map(String))]);
    const here = `http://${await myAddress(first.base)}:${port}`;
    const add = (track) => {
      const address = here + songAddress(track);
      const about = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="${track.id}" parentID="-1" restricted="true"><dc:title>${escape(track.title)}</dc:title><dc:creator>${escape(track.artist)}</dc:creator><upnp:album>${escape(track.album)}</upnp:album><upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:${PLAYS[track.ending]}:*">${escape(address)}</res></item></DIDL-Lite>`;
      return transport(first.base, "AddURIToQueue", { EnqueuedURI: address, EnqueuedURIMetaData: about, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 });
    };
    await transport(first.base, "RemoveAllTracksFromQueue");
    await add(tracks[0]);
    await transport(first.base, "SetAVTransportURI", { CurrentURI: `x-rincon-queue:${first.id}#0`, CurrentURIMetaData: "" });
    await transport(first.base, "Play", { Speed: 1 });
    // The rest go in while the first song plays, unless something else is started meanwhile.
    const rest = (async () => {
      for (const track of tracks.slice(1)) {
        if (mine !== playing) return;
        await add(track);
      }
    })().catch((error) => console.error("[booboohome] couldn't line up the rest of the music:", error.message));
    if (options.waitForRest) await rest;
    return { songs: tracks.length, left };
  }
  return { state, browse, inside, picture, song, control, volume, play };
}

module.exports = { createMusic };
