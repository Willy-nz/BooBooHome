"use strict";
const dgram = require("node:dgram");
const net = require("node:net");
const os = require("node:os");
const { Problem } = require("./util");

/*
 * The Sonos speakers on the home network, spoken to directly. How to find, group, queue and read them follows Home Assistant's
 * Sonos integration (Apache-2.0) and SoCo (MIT), the library it uses. See THIRD-PARTY.md.
 */
const escape = (value) => String(value === undefined || value === null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
const unescape = (value) => value.replace(/&(?:(lt|gt|quot|apos|amp)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (_, name, dec, hex) => (name ? { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[name.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex, 16)))));
const tag = (xml, name) => {
  const found = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return found ? unescape(found[1]) : "";
};
const attribute = (words, name) => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(words);
  return found ? unescape(found[1]) : "";
};
const SERVICES = {
  AVTransport: ["/MediaRenderer/AVTransport/Control", "urn:schemas-upnp-org:service:AVTransport:1"],
  RenderingControl: ["/MediaRenderer/RenderingControl/Control", "urn:schemas-upnp-org:service:RenderingControl:1"],
  ContentDirectory: ["/MediaServer/ContentDirectory/Control", "urn:schemas-upnp-org:service:ContentDirectory:1"],
  ZoneGroupTopology: ["/ZoneGroupTopology/Control", "urn:schemas-upnp-org:service:ZoneGroupTopology:1"],
};
const isHome = (address) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address);
const homeCards = () => Object.entries(os.networkInterfaces()).filter(([name]) => !/vethernet|virtual|docker|wsl|tailscale|loopback/i.test(name)).flatMap(([, list]) => list).filter((c) => c.family === "IPv4" && !c.internal && isHome(c.address));

/** Asks the network which speakers are there, from each home network card. */
function callOut() {
  return new Promise((done) => {
    const found = new Set();
    const sockets = [];
    const question = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n');
    for (const card of homeCards()) {
      const socket = dgram.createSocket("udp4");
      sockets.push(socket);
      socket.on("error", () => {});
      socket.on("message", (message, from) => {
        if (/Sonos/i.test(message.toString()) && isHome(from.address)) found.add(`http://${from.address}:1400`);
      });
      socket.bind(0, card.address, () => {
        try {
          socket.setMulticastInterface(card.address);
        } catch {
          /* the bound card is used anyway */
        }
        for (const wait of [0, 300, 900]) setTimeout(() => { try { socket.send(question, 1900, "239.255.255.250", () => {}); } catch { /* closed */ } }, wait);
      });
    }
    setTimeout(() => {
      for (const s of sockets) try { s.close(); } catch { /* closed */ }
      done([...found]);
    }, 2200);
  });
}
/** When nobody answers the call (some routers drop it), knocks on each address of the home network, as SoCo does. */
async function knock() {
  const found = [];
  const addresses = [...new Set(homeCards().flatMap((c) => Array.from({ length: 254 }, (_, i) => `${c.address.split(".").slice(0, 3).join(".")}.${i + 1}`)))];
  const one = (host) =>
    new Promise((done) => {
      const s = net.connect({ host, port: 1400 }, () => {
        found.push(`http://${host}:1400`);
        s.destroy();
      });
      s.setTimeout(700, () => s.destroy());
      s.on("error", () => {});
      s.on("close", done);
    });
  for (let i = 0; i < addresses.length; i += 64) await Promise.all(addresses.slice(i, i + 64).map(one));
  return found;
}

/** What's behind an address the speaker is playing, in words. */
function sourceOf(uri) {
  if (!uri) return null;
  if (/^x-sonos-htastream:/.test(uri)) return "TV";
  if (/^x-rincon-stream:/.test(uri)) return "Line-in";
  if (/^x-sonos-vli:.*,airplay:/.test(uri)) return "AirPlay";
  if (/^x-sonos-vli:.*,spotify:|spotify/i.test(uri)) return "Spotify";
  if (/^(x-rincon-mp3radio|x-sonosapi-stream|x-sonosapi-radio|x-sonosapi-hls|aac|hls-radio):/.test(uri)) return "Radio";
  return null;
}
/** Plays straight away, as radio does, and never goes in the queue (SoCo's list). */
const isLive = (uri, about) => /^(hls-aac|hls-radio|x-rincon-mp3radio|x-sonosapi-hls|x-sonosapi-stream|x-sonosapi-radio[\w-]*):/.test(uri) || /<upnp:class>object\.item\.audioItem\.(audioBroadcast|audioBook)/.test(about);
/** What a station says is on, which comes in a few shapes (SoCo). */
function onAir(words) {
  if (/TYPE=SNG\|/.test(words)) {
    const part = (name) => ((new RegExp(`(?:^|\\|)${name} ([^|]*)`).exec(words) || [])[1] || "").trim();
    return { title: part("TITLE"), artist: part("ARTIST") };
  }
  if (/TYPE=|^ZPSTR_/.test(words)) return { title: "", artist: "" };
  const at = words.indexOf(" - ");
  return at > 0 ? { title: words.slice(at + 3).trim(), artist: words.slice(0, at).trim() } : { title: words.trim(), artist: "" };
}
/** A picture on the web that a speaker told us about: a plain secure address with a real name, never one on the home network. */
function webPicture(address) {
  try {
    const u = new URL(address);
    return u.protocol === "https:" && !u.port && !u.username && /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) && !/\.(local|lan|home|internal|localhost|arpa)$/i.test(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}
const SPOTIFY = { // how Sonos names each kind of Spotify link (SoCo's share links)
  album: ["x-rincon-cpcontainer:1004206c", "00040000", "object.container.album.musicAlbum"],
  playlist: ["x-rincon-cpcontainer:1006206c", "1006206c", "object.container.playlistContainer"],
  show: ["x-rincon-cpcontainer:1006206c", "1006206c", "object.container.playlistContainer"],
  track: ["", "00032020", "object.item.audioItem.musicTrack"],
  episode: ["", "00032020", "object.item.audioItem.musicTrack"],
};
const seconds = (t) => {
  const m = /^(\d+):(\d\d):(\d\d)/.exec(t);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0;
};

function makeSonos({ fetch, look = null, port = 1400 }) {
  let known = [];
  let lastLook = 0;
  let lastKnock = 0;
  let looking = null;

  async function ask(base, service, action, values = {}, wait = 8000) {
    const [where, type] = SERVICES[service];
    const inner = Object.entries(values).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join("");
    const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
    let r;
    let xml;
    try {
      r = await fetch(base + where, { method: "POST", headers: { "content-type": 'text/xml; charset="utf-8"', soapaction: `"${type}#${action}"` }, body, signal: AbortSignal.timeout(wait), redirect: "error" });
      xml = await r.text();
    } catch {
      throw new Problem(502, "A speaker isn't answering just now.");
    }
    if (!r.ok) throw Object.assign(new Problem(409, "The speaker couldn't do that."), { sonos: tag(xml, "errorCode") });
    return xml;
  }
  const transport = (base, action, values, wait) => ask(base, "AVTransport", action, { InstanceID: 0, ...values }, wait);

  function readGroups(xml) {
    return [...xml.matchAll(/<ZoneGroup\s[^>]*>[\s\S]*?<\/ZoneGroup>/g)]
      .map(([group]) => ({
        id: attribute(/<ZoneGroup\s[^>]*>/.exec(group)[0], "Coordinator"),
        rooms: [...group.matchAll(/<ZoneGroupMember\s[^>]*>/g)]
          .map(([m]) => ({ id: attribute(m, "UUID"), name: attribute(m, "ZoneName"), base: attribute(m, "Location").replace(/^(http:\/\/[^/]+).*$/, "$1"), hidden: attribute(m, "Invisible") === "1" || attribute(m, "IsZoneBridge") === "1" }))
          .filter((r) => !r.hidden && /^[\w-]{4,60}$/.test(r.id))
          .filter((r) => (look ? true : isHome(r.base.slice(7).split(":")[0]) && r.base.endsWith(`:${port}`)))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .filter((g) => g.rooms.some((r) => r.id === g.id));
  }
  async function find() {
    if (look) return look();
    const found = await callOut();
    if (found.length || Date.now() - lastKnock < 10 * 60000) return found;
    lastKnock = Date.now();
    return knock();
  }
  /** The rooms and how they're grouped now, from the first speaker that answers. */
  async function groups() {
    for (let round = 0; round < 2; round += 1) {
      for (const base of known) {
        let list;
        try {
          const xml = await ask(base, "ZoneGroupTopology", "GetZoneGroupState");
          list = readGroups(tag(xml, "ZoneGroupState"));
        } catch {
          continue;
        }
        if (list.length) {
          known = list.flatMap((g) => g.rooms.map((r) => r.base));
          return list.sort((a, b) => a.rooms[0].name.localeCompare(b.rooms[0].name));
        }
      }
      if (round === 0) {
        if (Date.now() - lastLook < 20000 && !looking) break;
        lastLook = Date.now();
        looking = looking || find().finally(() => (looking = null));
        const found = await looking;
        known = [...new Set([...known, ...found])];
      }
    }
    throw new Problem(404, "No Sonos speakers found on your home network.", "no_speakers");
  }
  const lead = (g) => g.rooms.find((r) => r.id === g.id);
  async function group(id) {
    const g = (await groups()).find((x) => x.id === id);
    if (!g) throw new Problem(409, "The speakers have changed. Have another look, then try again.");
    return g;
  }
  const leave = (room) => transport(room.base, "BecomeCoordinatorOfStandaloneGroup");
  const join = (room, leader) => transport(room.base, "SetAVTransportURI", { CurrentURI: `x-rincon:${leader}`, CurrentURIMetaData: "" });
  /** Grouping takes the speakers a moment; each step waits for the last, as Home Assistant does. */
  async function until(test) {
    for (let i = 0; i < 20; i += 1) {
      const list = await groups();
      if (test(list)) return list;
      await new Promise((r) => setTimeout(r, look ? 5 : 250));
    }
    throw new Problem(502, "The speakers are taking a while to group. Try again in a moment.");
  }

  return {
    groups,
    known: () => known.length > 0,
    async now() {
      const list = await groups();
      return Promise.all(
        list.map(async (g) => {
          const { base } = lead(g);
          const [info, position, volumes] = await Promise.all([
            transport(base, "GetTransportInfo"), transport(base, "GetPositionInfo"),
            Promise.all(g.rooms.map((r) => ask(r.base, "RenderingControl", "GetVolume", { InstanceID: 0, Channel: "Master" }).then((x) => Number(tag(x, "CurrentVolume")), () => null))),
          ]);
          const about = tag(position, "TrackMetaData");
          const uri = tag(position, "TrackURI");
          const source = sourceOf(uri);
          const fixed = source === "TV" || source === "Line-in";
          let title = tag(about, "dc:title");
          let artist = tag(about, "dc:creator");
          if (source === "Radio") {
            // The title a station gives is often just its address, so its name comes from what was set to play.
            const station = tag(tag(await transport(base, "GetMediaInfo").catch(() => ""), "CurrentURIMetaData"), "dc:title");
            const air = onAir(tag(about, "r:streamContent"));
            const given = artist ? title : "";
            title = air.title || given || station || "Radio";
            artist = air.title ? air.artist || (station === title ? "" : station) : artist;
          }
          return {
            id: g.id, playing: ["PLAYING", "TRANSITIONING"].includes(tag(info, "CurrentTransportState")), source, uri,
            title: fixed ? source : title, artist: fixed ? "" : artist, album: fixed ? "" : tag(about, "upnp:album"),
            cover: fixed ? "" : tag(about, "upnp:albumArtURI"), seconds: seconds(tag(position, "TrackDuration")), at: seconds(tag(position, "RelTime")),
            rooms: g.rooms.map((r, i) => ({ id: r.id, name: r.name, volume: volumes[i] })),
          };
        }),
      );
    },
    async control(id, action) {
      const { base } = lead(await group(id));
      const last = { next: "That was the last song.", previous: "That was the first song.", play: "There's nothing lined up. Pick something to play.", pause: "That can't be paused from here." }[action];
      if (!last) throw new Problem(400, "The speakers don't do that.");
      try {
        if (action === "play") await transport(base, "Play", { Speed: 1 });
        else await transport(base, { next: "Next", previous: "Previous", pause: "Pause" }[action]);
      } catch (error) {
        throw error.sonos ? new Problem(409, last) : error;
      }
    },
    /** Turns a whole group, or one room, up or down by a few. */
    async volume({ group: id, room, by }) {
      if (!Number.isInteger(by) || Math.abs(by) > 20 || !by) throw new Problem(400, "Turn it up or down a little at a time.");
      const list = await groups();
      const rooms = room ? list.flatMap((g) => g.rooms).filter((r) => r.id === room) : (list.find((g) => g.id === id) || { rooms: [] }).rooms;
      if (!rooms.length) throw new Problem(409, "The speakers have changed. Have another look, then try again.");
      await Promise.all(rooms.map((r) => ask(r.base, "RenderingControl", "SetRelativeVolume", { InstanceID: 0, Channel: "Master", Adjustment: by })));
    },
    /** Adds a room to what a group is playing, or takes it out. The music carries on in the rest. */
    async setRoom({ group: id, room, on }) {
      const g = await group(id);
      const inIt = g.rooms.find((r) => r.id === room);
      if (on) {
        if (inIt) return;
        const r = (await groups()).flatMap((x) => x.rooms).find((x) => x.id === room);
        if (!r) throw new Problem(404, "That speaker isn't there.");
        await join(r, id);
        await until((list) => list.some((x) => x.id === id && x.rooms.some((y) => y.id === room)));
      } else {
        if (!inIt) return;
        if (g.rooms.length === 1) throw new Problem(400, "That's the only speaker playing. Pause it instead.");
        if (room === id) await transport(inIt.base, "DelegateGroupCoordinationTo", { NewCoordinator: g.rooms.find((r) => r.id !== room).id, RejoinGroup: 0 });
        else await leave(inIt);
        await until((list) => !list.some((x) => x.rooms.length > 1 && x.rooms.some((y) => y.id === room)));
      }
    },
    /** Makes exactly these rooms play together and returns the one that leads. */
    async gather(ids) {
      let list = await groups();
      const rooms = ids.map((id) => list.flatMap((g) => g.rooms).find((r) => r.id === id));
      if (!rooms.length || rooms.some((r) => !r)) throw new Problem(409, "Pick a speaker first.");
      const same = list.find((g) => g.rooms.length === ids.length && g.rooms.every((r) => ids.includes(r.id)));
      if (same) return lead(same);
      const [first, ...others] = rooms;
      if (!list.some((g) => g.id === first.id)) {
        await leave(first);
        list = await until((l) => l.some((g) => g.id === first.id));
      }
      for (const r of list.find((g) => g.id === first.id).rooms) if (!ids.includes(r.id)) await leave(r);
      for (const r of others) {
        await join(r, first.id);
        await until((l) => l.some((g) => g.id === first.id && g.rooms.some((x) => x.id === r.id)));
      }
      return first;
    },
    clear: (leader) => transport(leader.base, "RemoveAllTracksFromQueue"),
    add(leader, song) {
      const about = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="${escape(song.id)}" parentID="-1" restricted="true"><dc:title>${escape(song.title)}</dc:title><dc:creator>${escape(song.artist)}</dc:creator><upnp:album>${escape(song.album)}</upnp:album><upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:${song.type}:*">${escape(song.address)}</res></item></DIDL-Lite>`;
      return transport(leader.base, "AddURIToQueue", { EnqueuedURI: song.address, EnqueuedURIMetaData: about, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 });
    },
    /** What's saved as favourites in the Sonos app: stations, playlists, albums. Shortcuts that only open a page there are left out. */
    async favourites() {
      const [g] = await groups();
      const { base } = lead(g);
      const xml = tag(await ask(base, "ContentDirectory", "Browse", { ObjectID: "FV:2", BrowseFlag: "BrowseDirectChildren", Filter: "*", StartingIndex: 0, RequestedCount: 200, SortCriteria: "" }), "Result");
      return [...xml.matchAll(/<item\s[^>]*>[\s\S]*?<\/item>/g)]
        .map(([entry]) => {
          const uri = tag(entry, "res").trim();
          const about = tag(entry, "r:resMD");
          return { uri, about, base, type: tag(entry, "r:type"), title: tag(entry, "dc:title"), from: tag(entry, "r:description"), cover: tag(entry, "upnp:albumArtURI"), live: isLive(uri, about) };
        })
        .filter((f) => f.uri && f.about && f.type !== "shortcut" && f.title);
    },
    /** A station: played as it is, not queued. */
    async live(leader, { uri, about }) {
      await transport(leader.base, "SetAVTransportURI", { CurrentURI: uri, CurrentURIMetaData: about }, 20000);
      await transport(leader.base, "Play", { Speed: 1 }, 20000);
    },
    /** Lines up a whole playlist or album that the speaker's own music services know. */
    line: (leader, { uri, about }) => transport(leader.base, "AddURIToQueue", { EnqueuedURI: uri, EnqueuedURIMetaData: about, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 }, 30000),
    /** The same, from a Spotify link. Sonos knows Spotify by one of two numbers, depending on where the account is from. */
    async spotify(leader, { kind, key, title }) {
      const [before, id, type] = SPOTIFY[kind];
      const link = `spotify%3a${kind}%3a${key}`;
      let fault;
      for (const service of [2311, 3079]) {
        const about = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="${id}${link}" parentID="-1" restricted="true"><dc:title>${escape(title)}</dc:title><upnp:class>${type}</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON${service}_X_#Svc${service}-0-Token</desc></item></DIDL-Lite>`;
        try {
          return await this.line(leader, { uri: before + link, about });
        } catch (error) {
          if (!error.sonos) throw error;
          fault = error;
        }
      }
      throw fault;
    },
    async start(leader, shuffle = false) {
      await transport(leader.base, "SetAVTransportURI", { CurrentURI: `x-rincon-queue:${leader.id}#0`, CurrentURIMetaData: "" });
      await transport(leader.base, "SetPlayMode", { NewPlayMode: shuffle ? "SHUFFLE_NOREPEAT" : "NORMAL" }).catch(() => {}); // or a shuffle left on would jumble it
      await transport(leader.base, "Seek", { Unit: "TRACK_NR", Target: 1 });
      await transport(leader.base, "Play", { Speed: 1 });
    },
    /** This computer's own address as a speaker sees it. */
    myAddress: (base) =>
      new Promise((done, fail) => {
        const { hostname, port: p } = new URL(base);
        const s = net.connect(Number(p), hostname, () => {
          done(s.localAddress);
          s.destroy();
        });
        s.setTimeout(4000, () => s.destroy(new Error("slow")));
        s.on("error", () => fail(new Problem(502, "A speaker isn't answering just now.")));
      }),
    /** The cover for something that isn't from Plex: from the speaker itself, or from the music service's own website. */
    async cover(id) {
      const { base } = lead(await group(id));
      return this.picture(base, tag(tag(await transport(base, "GetPositionInfo"), "TrackMetaData"), "upnp:albumArtURI"));
    },
    async picture(base, address) {
      const where = coverAt(base, address);
      if (!where) throw new Problem(404, "No picture.");
      try {
        const r = await fetch(where, { redirect: "error", signal: AbortSignal.timeout(8000) });
        const type = (r.headers.get("content-type") || "").split(";")[0];
        if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type) || Number(r.headers.get("content-length")) > MOST_PICTURE) throw new Error("not a picture");
        const parts = [];
        let size = 0;
        for await (const part of r.body) {
          if ((size += part.length) > MOST_PICTURE) throw new Error("too big");
          parts.push(part);
        }
        return { type, body: Buffer.concat(parts) };
      } catch {
        throw new Problem(404, "No picture.");
      }
    },
  };
}
const MOST_PICTURE = 5e6;
/** Where to fetch a cover from, or null if it isn't somewhere we'd go. */
function coverAt(base, address) {
  if (/^\/getaa\?/.test(address)) return base ? base + address : null;
  if (base && String(address).startsWith(`${base}/getaa?`)) return address;
  return webPicture(address);
}
module.exports = { makeSonos, sourceOf, onAir, webPicture, coverAt, SPOTIFY, isHome, homeCards };
