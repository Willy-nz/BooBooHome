(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); }, state = null, chosen = null, back = [], open = null, asked = 0, moving = 0;
  function problem(text) { $("problem").textContent = text || ""; }
  try { chosen = JSON.parse(localStorage.getItem("rooms")); } catch (e) { chosen = null; }
  function allRooms() { var found = [], i, j; for (i = 0; state && i < state.groups.length; i++) for (j = 0; j < state.groups[i].rooms.length; j++) found.push(state.groups[i].rooms[j]); return found.sort(function (a, b) { return a.name < b.name ? -1 : 1; }); }
  function post(path, body, done) { problem(); Boo.call("POST", "/api/music/" + path, body, function (error, answer) { if (error) problem(error); else if (done) done(answer); setTimeout(refresh, 700); }); }

  function drawSpeakers() {
    var box = Boo.empty($("groups"));
    state.groups.forEach(function (g) {
      var card = Boo.el("div", "player"), names = g.rooms.map(function (r) { return r.name; }).join(" + ");
      if (g.trackId) { var img = Boo.el("img"); img.alt = ""; img.src = "/art/" + g.trackId; card.appendChild(img); }
      var words = Boo.el("div", "words");
      words.appendChild(Boo.el("b", "", names));
      words.appendChild(Boo.el("div", "", g.title ? g.title + (g.artist ? " – " + g.artist : "") : g.playing ? "Playing" : "Nothing playing"));
      card.appendChild(words);
      [["previous", "◀◀", "Previous song"], [g.playing ? "pause" : "play", g.playing ? "Pause" : "Play", g.playing ? "Pause" : "Play"], ["next", "▶▶", "Next song"]].forEach(function (b) {
        var button = Boo.el("button", "", b[1]); button.setAttribute("aria-label", b[2] + " in " + names);
        button.onclick = function () { post("control", { group: g.id, action: b[0] }); };
        card.appendChild(button);
      });
      g.rooms.forEach(function (r) {
        var label = Boo.el("label", "volume", r.name + " volume"), slide = Boo.el("input");
        slide.type = "range"; slide.min = 0; slide.max = 100; slide.value = r.volume;
        slide.oninput = function () { moving = Date.now(); };
        slide.onchange = function () { moving = 0; post("volume", { room: r.id, volume: +slide.value }); };
        label.appendChild(slide); card.appendChild(label);
      });
      box.appendChild(card);
    });
    var rooms = allRooms(), pick = Boo.empty($("rooms"));
    chosen = (chosen || []).filter(function (id) { return rooms.some(function (r) { return r.id === id; }); });
    if (!chosen.length && rooms.length) chosen = [rooms[0].id];
    rooms.forEach(function (r) {
      var on = chosen.indexOf(r.id) >= 0, b = Boo.el("button", on ? "main" : "", (on ? "✓ " : "") + r.name);
      b.setAttribute("aria-pressed", on);
      b.onclick = function () {
        if (on && chosen.length > 1) chosen.splice(chosen.indexOf(r.id), 1); else if (!on) chosen.push(r.id);
        try { localStorage.setItem("rooms", JSON.stringify(chosen)); } catch (e) { /* Just for next time. */ }
        drawSpeakers();
      };
      pick.appendChild(b);
    });
  }
  function refresh() {
    if (Date.now() - moving < 5000) return; // Don't move a slider someone's holding.
    Boo.call("GET", "/api/music", null, function (error, answer) {
      if (error) { if (!state) $("groups").textContent = error; return; }
      if (Date.now() - moving < 5000) return;
      state = answer; drawSpeakers();
    });
  }
  function play(what, from, shuffle) {
    if (!chosen || !chosen.length) return problem("No speaker to play on yet.");
    $("status").textContent = "Starting…";
    problem();
    Boo.call("POST", "/api/music/play", { rooms: chosen, kind: what.kind, id: what.id, from: from, shuffle: !!shuffle }, function (error, answer) {
      $("status").textContent = "";
      if (error) problem(error);
      else if (answer.left) $("status").textContent = answer.left + (answer.left === 1 ? " song was" : " songs were") + " left out: Sonos can't play that kind of file.";
      setTimeout(refresh, 700);
    });
  }
  function length(s) { return Math.floor(s / 60) + ":" + Boo.pad(s % 60); }
  function draw(items) {
    var list = Boo.empty($("list"));
    if (!items.length) list.appendChild(Boo.el("p", "quiet", "Nothing here."));
    items.forEach(function (it) {
      var track = it.kind === "track", b = Boo.el("button", track ? "track" : "tile");
      if (!track) { var img = Boo.el("img"); img.alt = ""; img.setAttribute("loading", "lazy"); if (it.hasArt) img.src = "/art/" + it.id; b.appendChild(img); }
      b.appendChild(Boo.el("b", "", it.title));
      b.appendChild(Boo.el("span", "", track ? it.artist + (it.plays ? "  " + length(it.seconds) : "  Can't play on Sonos") : it.kind === "artist" ? "Artist" : it.artist));
      if (track) { b.disabled = !it.plays; b.onclick = function () { if (open && open.what) play(open.what, it.id); else play({ kind: "track", id: it.id }); }; }
      else b.onclick = function () { back.push(open); show({ path: "items?kind=" + it.kind + "&id=" + it.id, title: it.title, what: { kind: it.kind, id: it.id } }); };
      list.appendChild(b);
    });
  }
  function show(view) {
    var mine = ++asked;
    open = view; problem(); $("heading").hidden = !view.what; $("name").textContent = view.title || "";
    Boo.empty($("list")).appendChild(Boo.el("p", "quiet", "Loading…"));
    Boo.call("GET", "/api/music/" + view.path, null, function (error, answer) { if (mine !== asked) return; if (error) { problem(error); Boo.empty($("list")); } else draw(answer.items); });
  }
  function top(path) { back = []; show({ path: path }); }
  $("playlists").onclick = function () { top("browse?what=playlists"); };
  $("albums").onclick = function () { top("browse?what=albums"); };
  $("search").onsubmit = function (e) { e.preventDefault(); if ($("words").value.trim()) { $("words").blur(); top("browse?what=search&words=" + encodeURIComponent($("words").value)); } };
  $("up").onclick = function () { var v = back.pop(); if (v) show(v); };
  $("playall").onclick = function () { play(open.what); };
  $("shuffle").onclick = function () { play(open.what, undefined, true); };
  refresh(); top("browse?what=playlists");
  setInterval(refresh, 5000);
})();
