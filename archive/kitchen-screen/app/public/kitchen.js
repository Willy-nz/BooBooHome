(function () {
  "use strict";
  var WEEKS = 4, IDLE = 3 * 60 * 1000, NEXT_PHOTO = 20 * 1000;
  var $ = function (id) { return document.getElementById(id); };
  var offset = 0, data = null, dataFor = "", photos = [], editing = null, label = "family", drawnDay = "", touched = Date.now(), showing = false, photoAt = 0, asked = 0;

  function firstDay() { var t = Boo.today(); return Boo.addDays(t, -((Boo.at(t).getUTCDay() + 6) % 7) + offset * 7); }
  function eventsOn(date) {
    var found = [], i, list = data ? data.events : [];
    for (i = 0; i < list.length; i++) if (list[i].date <= date && list[i].endDate >= date) found.push(list[i]);
    return found;
  }
  function dueOn(date) { return (data && data.jobsDue && data.jobsDue[date]) || 0; }
  function dueWords(n) { return n + (n === 1 ? " job due" : " jobs due"); }
  function entry(event, date) {
    var b = Boo.el("button", "event " + event.label);
    b.type = "button";
    if (event.startTime && event.date === date) { b.appendChild(Boo.el("span", "at", Boo.time(event.startTime))); b.appendChild(document.createTextNode(" ")); }
    b.appendChild(Boo.el("span", "", event.title));
    b.onclick = function (e) { e.stopPropagation(); openForm(event, date); };
    return b;
  }
  function fill(box, date) {
    var list = eventsOn(date), i;
    for (i = 0; i < list.length; i++) box.appendChild(entry(list[i], date));
    if (dueOn(date)) box.appendChild(Boo.el("div", "event due", dueWords(dueOn(date))));
    return list.length + dueOn(date);
  }

  function draw() {
    var first = firstDay(), today = Boo.today(), weeks = Boo.empty($("weeks")), last = Boo.addDays(first, WEEKS * 7 - 1), w, d;
    var a = Boo.at(first), z = Boo.at(last);
    drawnDay = today;
    $("range").textContent = a.getUTCDate() + " " + Boo.MONTHS[a.getUTCMonth()].slice(0, 3) + " – " + z.getUTCDate() + " " + Boo.MONTHS[z.getUTCMonth()].slice(0, 3);
    var names = Boo.el("div", "week names");
    for (d = 1; d <= 7; d++) names.appendChild(Boo.el("div", "name", Boo.DAYS[d % 7].slice(0, 3)));
    weeks.appendChild(names);
    for (w = 0; w < WEEKS; w++) {
      var row = Boo.el("div", "week");
      for (d = 0; d < 7; d++) (function (date) {
        var cell = Boo.el("div", "cell" + (date === today ? " istoday" : "") + (date < today ? " past" : ""));
        var n = Boo.at(date).getUTCDate();
        cell.appendChild(Boo.el("div", "num", n === 1 ? "1 " + Boo.MONTHS[Boo.at(date).getUTCMonth()].slice(0, 3) : n));
        cell.appendChild(Boo.el("div", "longday", date === today ? "Today" : Boo.dayName(date)));
        var list = Boo.el("div", "list");
        if (!fill(list, date)) cell.className += " none";
        cell.appendChild(list);
        cell.onclick = function () { openForm(null, date); };
        row.appendChild(cell);
      })(Boo.addDays(first, w * 7 + d));
      weeks.appendChild(row);
    }
    var side = Boo.empty($("today"));
    var inView = today >= first && today <= last;
    if (!inView) side.appendChild(Boo.el("p", "quiet", "Tap Today to see."));
    else if (!fill(side, today)) side.appendChild(Boo.el("p", "quiet", data ? "Nothing on." : "Loading…"));
    drawCounts();
    var old = $("old");
    old.hidden = !(data && data.old);
    if (data && data.old) old.textContent = data.problem + " This is how the calendar looked at " + new Date(data.savedAt).toLocaleString() + ".";
    $("add").disabled = !(data && data.canChange);
  }
  function drawCounts() {
    var box = Boo.empty($("counts")), s = data && data.summary;
    if (!s) return;
    box.appendChild(Boo.el("h2", "", s.organisation));
    var rows = [[s.ordersToSend, "to send"]];
    if (s.workshop) rows.push([s.workshop.dueToday, "due today"], [s.workshop.late, "late"], [s.workshop.open, "open jobs"], [s.workshop.kitsOut, "kits out"], [s.workshop.finishedThisWeek, "done this week"]);
    for (var i = 0; i < rows.length; i++) {
      var c = Boo.el("div", "count" + (rows[i][1] === "late" && rows[i][0] ? " warn" : ""));
      c.appendChild(Boo.el("b", "", rows[i][0]));
      c.appendChild(Boo.el("span", "", rows[i][1]));
      box.appendChild(c);
    }
  }
  function load() {
    var first = firstDay(), wanted = first, mine = ++asked;
    Boo.call("GET", "/api/calendar?from=" + first + "&to=" + Boo.addDays(first, WEEKS * 7 - 1), null, function (error, answer) {
      if (mine !== asked) return; // A later look has been asked for since.
      if (error) {
        $("old").hidden = false;
        $("old").textContent = error + (data ? " What's below may be out of date." : "");
        $("add").disabled = true;
        return;
      }
      data = answer; dataFor = wanted;
      draw();
    });
  }
  function loadPhotos() {
    Boo.call("GET", "/api/photos", null, function (error, answer) {
      if (error) return;
      photos = [];
      for (var i = 0; i < answer.photos.length; i++) if (answer.photos[i].onScreen) photos.push(answer.photos[i]);
    });
  }
  function go(to) { offset = to; if (dataFor !== firstDay()) data = data ? { events: [], jobsDue: {}, canChange: data.canChange, summary: data.summary } : null; draw(); load(); }

  // Adding and changing -------------------------------------------------------------------
  function choose(to) { label = to; $("family").className = "family" + (to === "family" ? " on" : ""); $("business").className = "business" + (to === "business" ? " on" : ""); }
  function untilShown() { $("untilbox").style.visibility = $("repeat").value ? "visible" : "hidden"; }
  function newKey() { var s = "screen-" + Date.now() + "-"; while (s.length < 50) s += Math.random().toString(36).slice(2); return s.slice(0, 50); }
  function openForm(event, date) {
    if (!data || !data.canChange) return;
    editing = { event: event, date: event ? event.date : date, key: newKey(), busy: false };
    var length = event ? Boo.between(event.date, event.endDate) : 0;
    $("formtitle").textContent = event ? "Change" : Boo.dayName(date);
    $("repeats").hidden = !(event && event.repeat);
    $("title").value = event ? event.title : "";
    $("business").textContent = data.organisation || (data.summary && data.summary.organisation) || "Business";
    choose(event ? event.label : "family");
    $("day").value = event ? event.seriesStart : date;
    $("last").value = length ? Boo.addDays(event.seriesStart, length) : "";
    $("start").value = (event && event.startTime) || "";
    $("end").value = (event && event.endTime) || "";
    $("repeat").value = (event && event.repeat) || "";
    $("until").value = (event && event.repeatUntil) || "";
    $("problem").textContent = "";
    $("remove").hidden = !event; $("removeone").hidden = true; $("removeall").hidden = true;
    untilShown();
    $("cover").hidden = false;
    if (!event) $("title").focus();
  }
  function closeForm() { $("cover").hidden = true; editing = null; }
  function send(method, path, body) {
    if (editing.busy) return;
    editing.busy = true; $("problem").textContent = "";
    var form = editing;
    Boo.call(method, path, body, function (error) {
      if (editing !== form) return;
      form.busy = false;
      if (error) { $("problem").textContent = error; load(); return; }
      closeForm(); load();
    });
  }
  $("form").onsubmit = function (e) {
    e.preventDefault();
    var event = editing.event, body = { title: $("title").value, label: label, date: $("day").value, endDate: $("last").value, startTime: $("start").value.slice(0, 5), endTime: $("end").value.slice(0, 5), repeat: $("repeat").value, repeatUntil: $("repeat").value ? $("until").value : "" };
    if (event) { body.version = event.version; send("PATCH", "/api/calendar/" + event.id, body); }
    else { body.idempotencyKey = editing.key; send("POST", "/api/calendar", body); }
  };
  function remove(onDate) { send("DELETE", "/api/calendar/" + editing.event.id + "?version=" + editing.event.version + (onDate ? "&onDate=" + onDate : "")); }
  $("remove").onclick = function () {
    var event = editing.event;
    $("remove").hidden = true;
    $("removeone").hidden = !event.repeat; $("removeall").hidden = false;
    $("removeone").textContent = "Just " + Boo.dayName(event.date);
    $("removeall").textContent = event.repeat ? "Every date" : "Yes, remove it";
  };
  $("removeone").onclick = function () { remove(editing.event.date); };
  $("removeall").onclick = function () { remove(); };
  $("cancel").onclick = closeForm;
  $("family").onclick = function () { choose("family"); };
  $("business").onclick = function () { choose("business"); };
  $("repeat").onchange = untilShown;
  $("add").onclick = function () { openForm(null, Boo.today()); };
  $("back").onclick = function () { go(offset - 1); };
  $("next").onclick = function () { go(offset + 1); };
  $("now").onclick = function () { go(0); };

  // Photos while nobody's using it: on a wide screen only, not phones ----------------------
  function nextPhoto() {
    if (!photos.length) { wake(); return; }
    var img = $("photo"), p = photos[photoAt++ % photos.length], early = new Image();
    early.onload = function () { img.src = early.src; };
    early.src = "/photo/" + p.id + "/screen";
  }
  function wake() { showing = false; $("show").hidden = true; }
  function sleep() {
    showing = true; closeForm(); $("show").hidden = false;
    if (offset) go(0);
    nextPhoto();
  }
  function showNext() {
    var now = new Date(), clock = Boo.pad(now.getHours()) + ":" + Boo.pad(now.getMinutes()), today = Boo.today(), list = eventsOn(today), text = "", i;
    for (i = 0; i < list.length && !text; i++) if (list[i].startTime && list[i].date === today && list[i].startTime >= clock) text = Boo.time(list[i].startTime) + "  " + list[i].title;
    for (i = 0; i < list.length && !text; i++) if (!list[i].startTime) text = "Today: " + list[i].title;
    $("shownext").textContent = text;
  }
  function touch(e) {
    touched = Date.now();
    if (showing) { wake(); if (e.cancelable) e.preventDefault(); e.stopPropagation(); }
  }
  // The finishing click of the tap that woke the screen mustn't also press what's under it.
  var woke = 0;
  document.addEventListener("click", function (e) { if (showing) woke = Date.now(); else if (Date.now() - woke < 400) { e.preventDefault(); e.stopPropagation(); } touch(e); }, true);
  document.addEventListener("keydown", function () { touched = Date.now(); if (showing) wake(); }, true);
  document.addEventListener("touchstart", function () { if (!showing) touched = Date.now(); }, true);

  function tick() {
    var now = new Date(), time = (now.getHours() % 12 || 12) + ":" + Boo.pad(now.getMinutes());
    $("clock").textContent = $("showclock").textContent = time;
    $("date").textContent = Boo.dayName(Boo.today());
    if (drawnDay !== Boo.today()) { draw(); load(); }
    if (showing) showNext();
    else if (Date.now() - touched > IDLE && photos.length && window.innerWidth > 700) sleep();
  }
  draw(); tick(); load(); loadPhotos();
  setInterval(tick, 1000);
  setInterval(function () { if (!editing) load(); }, 60 * 1000);
  setInterval(loadPhotos, 5 * 60 * 1000);
  setInterval(function () { if (showing) nextPhoto(); }, NEXT_PHOTO);
})();
