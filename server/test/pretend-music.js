"use strict";
const http = require("node:http");

/** A pretend Sonos home and a pretend Plex, with made-up music, that follow the real ones' rules (see THIRD-PARTY.md). */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const un = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const WANTS = {
  GetZoneGroupState: [], GetTransportInfo: ["InstanceID"], GetPositionInfo: ["InstanceID"], GetMediaInfo: ["InstanceID"], Browse: ["ObjectID", "BrowseFlag", "Filter", "StartingIndex", "RequestedCount", "SortCriteria"], GetVolume: ["InstanceID", "Channel"], SetRelativeVolume: ["InstanceID", "Channel", "Adjustment"],
  Play: ["InstanceID", "Speed"], Pause: ["InstanceID"], Next: ["InstanceID"], Previous: ["InstanceID"], Seek: ["InstanceID", "Unit", "Target"], SetPlayMode: ["InstanceID", "NewPlayMode"],
  SetAVTransportURI: ["InstanceID", "CurrentURI", "CurrentURIMetaData"], RemoveAllTracksFromQueue: ["InstanceID"], BecomeCoordinatorOfStandaloneGroup: ["InstanceID"],
  DelegateGroupCoordinationTo: ["InstanceID", "NewCoordinator", "RejoinGroup"], AddURIToQueue: ["InstanceID", "EnqueuedURI", "EnqueuedURIMetaData", "DesiredFirstTrackNumberEnqueued", "EnqueueAsNext"],
};
async function sonos(names) {
  const home = { rooms: [], calls: [], bad: [], favourites: [], noSpotify: false, spotifyNumber: 3079 };
  const group = (r) => home.rooms.filter((x) => x.leader === r.leader);
  const alone = (r) => Object.assign(r, { leader: r.id, queue: [], at: 0, playing: false, uri: "", about: "" });
  const state = () => {
    const leaders = home.rooms.filter((r) => r.leader === r.id);
    const member = (r) => `<ZoneGroupMember UUID="${r.id}" Location="${r.base}/xml/device_description.xml" ZoneName="${esc(r.name)}" Icon="" Configuration="1"/>`;
    return `<ZoneGroupState><ZoneGroups>${leaders.map((l) => `<ZoneGroup Coordinator="${l.id}" ID="${l.id}:1">${group(l).map(member).join("")}</ZoneGroup>`).join("")}<ZoneGroup Coordinator="RINCON_BRIDGE" ID="b:1"><ZoneGroupMember UUID="RINCON_BRIDGE" Location="http://127.0.0.1:1/x.xml" ZoneName="BRIDGE" Invisible="1" IsZoneBridge="1"/></ZoneGroup></ZoneGroups><VanishedDevices></VanishedDevices></ZoneGroupState>`;
  };
  const now = (r) => (r.uri.startsWith("x-rincon-queue:") ? r.queue[r.at] || { uri: "", about: "" } : { uri: r.uri, about: r.about });
  function act(r, name, v) {
    const lead = home.rooms.find((x) => x.id === r.leader);
    const needsLead = ["Play", "Pause", "Next", "Previous", "Seek", "SetPlayMode", "RemoveAllTracksFromQueue", "AddURIToQueue"];
    if (needsLead.includes(name) && r !== lead) return 800;
    if (name === "GetZoneGroupState") return `<ZoneGroupState>${esc(state())}</ZoneGroupState>`;
    if (name === "GetTransportInfo") return `<CurrentTransportState>${lead.playing ? "PLAYING" : "PAUSED_PLAYBACK"}</CurrentTransportState>`;
    if (name === "GetPositionInfo") return `<Track>${r.at + 1}</Track><TrackDuration>0:03:20</TrackDuration><TrackMetaData>${esc(now(r).about)}</TrackMetaData><TrackURI>${esc(now(r).uri)}</TrackURI><RelTime>0:00:12</RelTime>`;
    if (name === "GetMediaInfo") return `<CurrentURI>${esc(lead.uri)}</CurrentURI><CurrentURIMetaData>${esc(lead.about)}</CurrentURIMetaData>`;
    if (name === "Browse") {
      if (v.ObjectID !== "FV:2") return 701;
      const list = home.favourites.map((f, i) => `<item id="FV:2/${i}" parentID="FV:2" restricted="false"><dc:title>${esc(f.title)}</dc:title><upnp:class>object.itemobject.item.sonos-favorite</upnp:class><r:ordinal>${i}</r:ordinal><res protocolInfo="x">${esc(f.uri || "")}</res><upnp:albumArtURI>${esc(f.cover || "")}</upnp:albumArtURI><r:type>${f.type || "instantPlay"}</r:type><r:description>${esc(f.from)}</r:description><r:resMD>${esc(f.about)}</r:resMD></item>`);
      return `<Result>${esc(`<DIDL-Lite>${list.join("")}</DIDL-Lite>`)}</Result><NumberReturned>${list.length}</NumberReturned>`;
    }
    if (name === "AddURIToQueue" && /spotify/.test(v.EnqueuedURI) && (home.noSpotify || !v.EnqueuedURIMetaData.includes(`#Svc${home.spotifyNumber}-`))) return 800;
    if (name === "GetVolume") return `<CurrentVolume>${r.volume}</CurrentVolume>`;
    if (name === "SetRelativeVolume") r.volume = Math.max(0, Math.min(100, r.volume + Number(v.Adjustment)));
    if (name === "Play") { if (!now(r).uri) return 701; r.playing = true; }
    if (name === "Pause") { if (!r.playing) return 701; r.playing = false; }
    if (name === "Next") { if (r.at + 1 >= r.queue.length) return 711; r.at += 1; }
    if (name === "Previous") { if (!r.at) return 711; r.at -= 1; }
    if (name === "Seek") { if (v.Unit !== "TRACK_NR" || !r.queue[v.Target - 1]) return 711; r.at = v.Target - 1; }
    if (name === "SetPlayMode") r.mode = v.NewPlayMode;
    if (name === "RemoveAllTracksFromQueue") { r.queue = []; r.at = 0; if (r.uri.startsWith("x-rincon-queue:")) r.playing = false; }
    if (name === "AddURIToQueue") { if (!/<DIDL-Lite[\s\S]*<dc:title>/.test(v.EnqueuedURIMetaData)) return 402; r.queue.push({ uri: v.EnqueuedURI, about: v.EnqueuedURIMetaData }); }
    if (name === "BecomeCoordinatorOfStandaloneGroup") { const rest = group(r).filter((x) => x !== r); if (r === lead && rest.length) return 402; alone(r); }
    if (name === "DelegateGroupCoordinationTo") {
      const next = home.rooms.find((x) => x.id === v.NewCoordinator);
      if (r !== lead || !next || next.leader !== r.id) return 402;
      Object.assign(next, { queue: r.queue, at: r.at, playing: r.playing, uri: r.uri.replace(r.id, next.id), about: r.about });
      for (const x of group(r)) x.leader = next.id;
      alone(r);
    }
    if (name === "SetAVTransportURI") {
      const to = /^x-rincon:(.+)$/.exec(v.CurrentURI);
      if (to) { if (group(r).length > 1 && r === lead) return 402; r.queue = []; setTimeout(() => (r.leader = to[1]), 12); } // real ones take a moment
      else { r.uri = v.CurrentURI; r.about = v.CurrentURIMetaData; }
    }
    return "";
  }
  for (const [i, name] of names.entries()) {
    const r = { id: `RINCON_00000000000${i}01400`, name, volume: 20 };
    r.leader = r.id;
    alone(r);
    r.server = http.createServer(async (q, a) => {
      if (q.method === "GET" && q.url.startsWith("/getaa?")) { a.writeHead(200, { "content-type": "image/png" }); return a.end(Buffer.from("89504e470d0a1a0a", "hex")); }
      let body = "";
      for await (const c of q) body += c;
      const [, type, action] = /^"(.+)#(\w+)"$/.exec(q.headers.soapaction) || [];
      const inner = new RegExp(`<u:${action} xmlns:u="${type}">([\\s\\S]*)</u:${action}>`).exec(body);
      const values = Object.fromEntries([...(inner ? inner[1] : "").matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((m) => [m[1], un(m[2])]));
      const want = WANTS[action];
      if (!inner || !want || want.join() !== Object.keys(values).join()) home.bad.push(`${action}: ${Object.keys(values)}`);
      home.calls.push(`${name} ${action}`);
      const out = act(r, action, values);
      const fault = typeof out === "number";
      a.writeHead(fault ? 500 : 200, { "content-type": "text/xml" });
      a.end(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${fault ? `<s:Fault><detail><UPnPError><errorCode>${out}</errorCode></UPnPError></detail></s:Fault>` : `<u:${action}Response xmlns:u="${type}">${out}</u:${action}Response>`}</s:Body></s:Envelope>`);
    });
    await new Promise((go) => r.server.listen(0, "127.0.0.1", go));
    r.base = `http://127.0.0.1:${r.server.address().port}`;
    home.rooms.push(r);
  }
  home.room = (name) => home.rooms.find((r) => r.name === name);
  home.close = () => home.rooms.forEach((r) => { r.server.close(); r.server.closeAllConnections(); });
  return home;
}

/** The Plex website and a Plex server, as a fetch. Songs 101 to 103 play as they are; 104 needs converting. */
function plex({ pictures = null } = {}) {
  const TOKEN = "plex-secret-token";
  const p = { streams: [], calls: [], signedIn: false, refuse: false, TOKEN, SONG: Buffer.from("0123456789".repeat(400)) };
  const album = (id, title, artist) => ({ ratingKey: String(id), type: "album", title, parentTitle: artist, thumb: `/library/metadata/${id}/thumb/1`, leafCount: 4 });
  const albums = [album(10, "Paper Boats & Rain", "The Made Ups"), album(11, "Kitchen Dancing", "Nobody Real"), album(12, "Slow Sunday", "Pretend Trio"), album(13, "Blue Wheelbarrow", "The Made Ups"), album(14, "Tide Songs", "Imaginary Coast"), album(15, "Little Lanterns", "Nobody Real"), album(16, "Paddock Radio", "Pretend Trio"), album(17, "Goodnight, Gumboots", "Imaginary Coast")];
  const track = (id, title, container, codec, rate = 44100, bits) => ({ ratingKey: String(id), type: "track", title, parentTitle: "Paper Boats & Rain", grandparentTitle: "The Made Ups", duration: 200000, parentThumb: "/library/metadata/10/thumb/1", Media: [{ container, audioCodec: codec, audioChannels: 2, Part: [{ key: `/library/parts/${id}/1/file.${container}`, container, Stream: [{ streamType: 2, samplingRate: rate, bitDepth: bits }] }] }] });
  const tracks = [track(101, "First <Song>", "mp3", "mp3"), track(102, "Puddles", "flac", "flac", 44100, 16), track(103, "Umbrella", "m4a", "aac"), track(104, "Very Fancy File", "flac", "flac", 96000, 24)];
  const short = (t) => ({ ...t, Media: t.Media.map((m) => ({ ...m, Part: m.Part.map(({ Stream, ...x }) => x) })) }); // lists leave the details out
  p.fetch = async (address, options = {}) => {
    const u = new URL(address);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const token = options.headers["x-plex-token"];
    p.calls.push(`${u.host}${u.pathname}${u.search}`);
    if (u.host === "plex.tv") {
      if (!options.headers["x-plex-client-identifier"]) return json({}, 400);
      if (u.pathname === "/api/v2/pins" && options.method === "POST") return json({ id: 77, code: "abcd1234" }, 201);
      if (u.pathname === "/api/v2/pins/77") return json({ id: 77, authToken: p.signedIn ? "account-token" : null });
      if (u.pathname === "/api/v2/resources" && token === "account-token") return json([{ name: "A phone", provides: "client", clientIdentifier: "x", connections: [] }, { name: "Home Plex", provides: "server", owned: true, clientIdentifier: "machine1", accessToken: TOKEN, connections: [{ local: true, address: "192.168.1.9", port: 32400, uri: "https://x.plex.direct:32400" }] }]);
      return json({}, 401);
    }
    if (u.host !== "192.168.1.9:32400") throw new TypeError("nobody there");
    if (u.pathname === "/identity") return json({ MediaContainer: { machineIdentifier: "machine1" } });
    if (token !== TOKEN || p.refuse) return json({}, 401);
    const list = (Metadata) => json({ MediaContainer: { size: Metadata.length, Metadata } });
    if (u.pathname === "/status/sessions") return p.noSessions ? json({}, 403) : list(p.streams);
    if (u.pathname === "/library/sections") return json({ MediaContainer: { Directory: [{ key: "1", type: "movie" }, { key: "5", type: "artist" }] } });
    if (u.pathname === "/library/sections/5/all") {
      const q = (u.searchParams.get("title") || "").toLowerCase();
      const type = u.searchParams.get("type");
      const from = Number(u.searchParams.get("X-Plex-Container-Start"));
      return list((type === "9" ? albums : type === "10" ? tracks.map(short) : [{ ratingKey: "5", type: "artist", title: "The Made Ups" }]).filter((x) => x.title.toLowerCase().includes(q)).slice(from));
    }
    if (u.pathname === "/playlists") return list([{ ratingKey: "50", type: "playlist", title: "Dinner time", leafCount: 4, composite: "/playlists/50/composite/1" }]);
    if (u.pathname === "/playlists/50/items" || /^\/library\/metadata\/1\d\/children$/.test(u.pathname)) return list(tracks.map(short));
    if (u.pathname === "/library/metadata/5/children") return list([albums[0]]);
    const ids = /^\/library\/metadata\/([\d,]+)$/.exec(u.pathname);
    if (ids) { const found = tracks.concat(albums).filter((x) => ids[1].split(",").includes(x.ratingKey)); return found.length ? list(found) : json({}, 404); }
    if (u.pathname.startsWith("/photo/")) return new Response(pictures ? pictures(u.searchParams.get("url")) : Buffer.from([255, 216, 255]), { headers: { "content-type": pictures ? "image/png" : "image/jpeg" } });
    if (/^\/library\/parts\//.test(u.pathname)) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(options.headers.range || "");
      if (!m) return new Response(p.SONG, { headers: { "content-length": String(p.SONG.length) } });
      const end = m[2] ? Number(m[2]) : p.SONG.length - 1;
      const part = p.SONG.subarray(Number(m[1]), end + 1);
      return new Response(part, { status: 206, headers: { "content-length": String(part.length), "content-range": `bytes ${m[1]}-${end}/${p.SONG.length}` } });
    }
    if (u.pathname === "/music/:/transcode/universal/start.mp3" && u.searchParams.get("path") === "/library/metadata/104") return new Response("made into mp3");
    return json({}, 404);
  };
  return p;
}
module.exports = { sonos, plex };
