"use strict";
/* BooBooHome's pages: the kitchen screen and the phone app. Written for older browsers too (a photo frame's), so no newer syntax. */
(function () {
  const app = document.getElementById("app");
  const over = document.getElementById("over");
  const toastBox = document.getElementById("toast");
  const THEMES = [["lilac", "Lilac"], ["mist", "Mist"], ["sage", "Sage"], ["plum", "Plum"], ["oat", "Oat"], ["night", "Night"]];
  const COLOURS = ["Purple", "Teal", "Orange", "Green", "Pink", "Gold", "Blue", "Grey"];
  const REPEATS = [["", "Doesn't repeat"], ["weekly", "Every week"], ["fortnightly", "Every fortnight"], ["four_weekly", "Every four weeks"], ["monthly", "Every month"], ["yearly", "Every year"]];
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const LONG_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const S = { state: null, page: "", start: "", month: "", calView: "month", calOnly: "", events: {}, near: null, week: null, monthData: null, weather: null, photos: [], skew: 0, offline: false, sub: null, dim: false };
  const DIM_AFTER = 30000;
  const NIGHT = [23, 6]; // the kitchen screen dims from 11 pm to 6 am
  const DEEP = [0, 6]; // and from midnight it's nearly black, in the night colours, which it keeps when it's touched

  /* ---- Small helpers ---- */
  function h(tag, props) {
    const node = document.createElement(tag);
    const p = props || {};
    Object.keys(p).forEach(function (k) {
      const v = p[k];
      if (v === undefined || v === null || v === false) return;
      if (k === "class") node.className = v;
      else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), v);
      else if (k === "value") node.value = v;
      else node.setAttribute(k, v === true ? "" : v);
    });
    for (let i = 2; i < arguments.length; i += 1) put(node, arguments[i]);
    return node;
  }
  function put(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) child.forEach(function (c) { put(node, c); });
    else node.appendChild(typeof child === "object" ? child : document.createTextNode(String(child)));
  }
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  }
  function button(cls, label, go, extra) {
    return h("button", Object.assign({ type: "button", class: cls, onclick: go }, extra || {}), label);
  }
  function field(label, input) {
    input.setAttribute("aria-label", label);
    return h("label", { class: "f" }, h("span", {}, label), input);
  }
  function toast(message) {
    toastBox.textContent = message;
    toastBox.className = "on";
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { toastBox.className = ""; }, Math.max(3500, message.length * 70));
  }
  async function api(method, where, body) {
    let response;
    try {
      response = await fetch(where, { method: method, credentials: "same-origin", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw Object.assign(new Error("Can't reach BooBooHome. Check the Wi-Fi, then try again."), { offline: true });
    }
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      const error = new Error(data.error || "Something went wrong. Try again.");
      error.code = data.code;
      error.offline = !data.error && response.status >= 502 && response.status <= 504; // the server's between two versions, or the way in is down
      throw error;
    }
    return data;
  }
  /** Runs a tap's work once at a time and says what went wrong in plain words. */
  function doing(work) {
    return async function (e) {
      if (e && e.preventDefault) e.preventDefault();
      const target = e && e.currentTarget;
      const btn = target && (target.tagName === "FORM" ? target.querySelector("button[type=submit]") : target.tagName === "BUTTON" ? target : null);
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      try {
        await work(e);
      } catch (error) {
        toast(error.message);
        if (error.code === "signed_out") load();
      }
      if (btn) btn.disabled = false;
    };
  }
  function newKey() {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  /* ---- Dates (the server's clock, so a frame set to the wrong time still shows the right one) ---- */
  function pad(n) { return ("0" + n).slice(-2); }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parse(date) { return new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), 12); }
  function addDays(date, n) { const d = parse(date); d.setDate(d.getDate() + n); return iso(d); }
  function between(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
  function mondayOf(date) { const d = parse(date); return addDays(date, -((d.getDay() + 6) % 7)); }
  function moveMonth(monthStart, delta) { const d = new Date(+monthStart.slice(0, 4), +monthStart.slice(5, 7) - 1 + delta, 1, 12); return iso(d); }
  function monthRange(monthStart) {
    const first = mondayOf(monthStart);
    const last = addDays(mondayOf(addDays(moveMonth(monthStart, 1), -1)), 6);
    return { first: first, last: last };
  }
  function now() { return new Date(Date.now() + S.skew); }
  function today() { return iso(now()); }
  function clockTime(d) { return ((d.getHours() + 11) % 12) + 1 + ":" + pad(d.getMinutes()); }
  function andList(a) { return a.length < 3 ? a.join(" and ") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; }
  function sayTime(t) { const hour = +t.slice(0, 2); return ((hour + 11) % 12) + 1 + (t.slice(3) === "00" ? "" : ":" + t.slice(3)) + (hour < 12 ? " am" : " pm"); }
  function sayDate(date) { const d = parse(date); return LONG_DAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()]; }
  function sayDay(date) { const n = between(today(), date); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : sayDate(date); }

  /* ---- Pictures ---- */
  function svg(size, parts) {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 72 72");
    s.setAttribute("aria-hidden", "true");
    s.style.width = s.style.height = size + "rem";
    parts.forEach(function (p) {
      const e = document.createElementNS(ns, p[0]);
      Object.keys(p[1]).forEach(function (k) { e.setAttribute(k, p[1][k]); });
      s.appendChild(e);
    });
    return s;
  }
  function skyPicture(kind, size) {
    const cloud = ["path", { d: "M20 50a12 12 0 0 1 3-23a16 16 0 0 1 30 4a10 10 0 0 1 2 19Z", fill: "#A9BECD" }];
    const drops = ["path", { d: "M26 55l-3 9M38 55l-3 9M50 55l-3 9", stroke: "#4E8FB5", "stroke-width": 4, "stroke-linecap": "round" }];
    return svg(size, {
      sun: [["circle", { cx: 36, cy: 36, r: 17, fill: "#E9B44C" }], ["path", { d: "M36 6v8M36 58v8M6 36h8M58 36h8M15 15l6 6M51 51l6 6M57 15l-6 6M21 51l-6 6", stroke: "#E9B44C", "stroke-width": 4, "stroke-linecap": "round" }]],
      part: [["circle", { cx: 27, cy: 25, r: 13, fill: "#E9B44C" }], cloud],
      cloud: [cloud],
      rain: [cloud, drops],
      storm: [cloud, ["path", { d: "M38 48l-9 13h8l-4 10 12-15h-8l5-8Z", fill: "#E9B44C" }]],
      snow: [cloud, ["path", { d: "M26 60h.1M38 64h.1M50 60h.1", stroke: "#7FA8C2", "stroke-width": 7, "stroke-linecap": "round" }]],
    }[kind] || [cloud]);
  }
  function navIcon(kind, size) {
    const a = { fill: "none", stroke: "currentColor", "stroke-width": 1.85, "stroke-linecap": "round", "stroke-linejoin": "round" };
    const p = function (d) { return ["path", Object.assign({ d: d }, a)]; };
    const r = function (x, y, w, h_, rx) { return ["rect", Object.assign({ x: x, y: y, width: w, height: h_, rx: rx }, a)]; };
    const c = function (cx, cy, rad) { return ["circle", Object.assign({ cx: cx, cy: cy, r: rad }, a)]; };
    const shapes = {
      home: [p("M3 10.5L12 3l9 7.5"), p("M5.5 9.5V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.5"), p("M9.5 21v-6h5v6")],
      week: [r(3, 4.5, 18, 16.5, 2.5), p("M8 2.5v4M16 2.5v4M3 9.5h18")],
      meals: [p("M7 3v7a2.5 2.5 0 0 0 5 0V3M9.5 3v18"), p("M16.5 3c2 1.5 2.5 4.5 2.5 8h-2.5V21")],
      fridge: [r(5.5, 2.5, 13, 19, 2.2), p("M5.5 9.5h13M8.5 6v1.5M8.5 12.5v3")],
      lists: [p("M9 6h11M9 12h11M9 18h11"), p("M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2")],
      photo: [r(3, 4, 18, 16, 2.5), c(8.5, 9, 1.5), p("M21 16l-5-5-6 6-2.5-2.5L3 19")],
      photos: [r(3, 4, 18, 16, 2.5), c(8.5, 9, 1.5), p("M21 16l-5-5-6 6-2.5-2.5L3 19")],
      more: [r(3.5, 3.5, 7, 7, 1.8), r(13.5, 3.5, 7, 7, 1.8), r(3.5, 13.5, 7, 7, 1.8), r(13.5, 13.5, 7, 7, 1.8)],
      cameras: [r(3, 6.5, 18, 12.5, 2.5), c(12, 12.75, 3.2), p("M8 6.5l1.3-2h5.4l1.3 2")],
      music: [p("M9 18V6l11-2v12"), c(6.5, 18, 2.5), c(17.5, 16, 2.5)],
      heat: [p("M14 14.8V5a2 2 0 0 0-4 0v9.8a3.5 3.5 0 1 0 4 0Z"), p("M12 12v4")],
      business: [p("M4 20h16M7 20v-7M12 20V9M17 20v-11")],
      server: [r(3.5, 4, 17, 6.5, 1.8), r(3.5, 13.5, 17, 6.5, 1.8), p("M7 7.25h.01M7 16.75h.01M11 7.25h6M11 16.75h6")],
      colours: [c(12, 12, 9), c(9.5, 9.5, 1), c(14.5, 9.5, 1), c(8.5, 14, 1), c(14.5, 14.5, 1.4)],
      layout: [r(3.5, 3.5, 17, 17, 2.2), p("M3.5 10h17M11.5 10v10.5")],
      rest: [p("M20 14.5A8 8 0 0 1 9.5 4 7.5 7.5 0 1 0 20 14.5Z")],
    };
    const s = svg(size || 1.2, shapes[kind] || shapes.more);
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("class", "nico");
    return s;
  }

  /* ---- Getting what's needed ---- */
  const atScreen = function () { return location.pathname === "/screen" || (S.state && S.state.door === "home"); };
  async function load() {
    let state;
    try {
      state = await api("GET", "/api/state");
    } catch (e) {
      S.offline = true;
      if (!S.state) {
        clear(app).appendChild(h("main", { class: "gate col" }, h("h1", { class: "t" }, "BooBooHome"), h("p", {}, "Can't reach the server yet. It will keep trying by itself.")));
      } else draw();
      return void setTimeout(load, 8000);
    }
    const d = state.clock;
    S.skew = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), +d.slice(11, 13), +d.slice(14, 16), +d.slice(17, 19)) - Date.now();
    if (S.state && S.state.version !== state.version) return void location.reload();
    S.state = state;
    S.offline = false;
    const inside = atScreen() ? state.screen : state.me;
    paint((state.screen || state.me || { theme: "lilac" }).theme);
    if (!inside) {
      stopLive();
      if (atScreen()) return pairPage();
      const join = /^#join=([\w-]{20,80})$/.exec(location.hash);
      return join ? joinPage(join[1]) : signInPage();
    }
    if (!S.start) S.start = today();
    if (!S.month) S.month = today().slice(0, 8) + "01";
    if (S.page === "business" && !hasBusiness()) S.page = "";
    if (S.page === "heat" && !state.heat.linked) S.page = "";
    if (!S.page) S.page = "home";
    await Promise.all([loadEvents(), loadWeather(), loadPhotos(), loadHome()]);
    startLive();
    draw();
    if (state.me && location.hash === "#reports") {
      history.replaceState(null, "", "/");
      doing(reportsSheet)();
    }
  }
  async function loadEvents() {
    const start = S.start;
    const month = S.month || today().slice(0, 8) + "01";
    const t = today();
    const mr = monthRange(month);
    try {
      const reqs = [
        api("GET", "/api/events?from=" + t + "&to=" + addDays(t, 13)),
        api("GET", "/api/events?from=" + mr.first + "&to=" + mr.last),
      ];
      const needWeek = !(start >= t && start <= addDays(t, 7));
      if (needWeek) reqs.push(api("GET", "/api/events?from=" + start + "&to=" + addDays(start, 6)));
      const res = await Promise.all(reqs);
      S.near = res[0];
      if (month === S.month) S.monthData = res[1];
      if (start === S.start) S.week = needWeek ? res[2] : res[0];
    } catch (e) { note(e); }
  }
  async function loadWeather() { try { S.weather = (await api("GET", "/api/weather")).weather; } catch (e) { note(e); } }
  async function loadPhotos() { try { const r = await api("GET", "/api/photos" + (atScreen() ? "?w=" + window.innerWidth + "&h=" + window.innerHeight : "")); S.photos = r.photos; S.shape = r.shape; } catch (e) { note(e); } }
  async function loadReports() { try { S.reports = await api("GET", "/api/reports"); } catch (e) { note(e); } }
  function note(e) { if (e.code === "signed_out") setTimeout(load, 0); }

  let live = null;
  let wasLost = false;
  function stopLive() { if (live) live.close(); live = null; }
  function startLive() {
    if (live) return;
    live = new EventSource("/api/live");
    live.addEventListener("open", function () { if (wasLost) { wasLost = false; load(); } });
    live.addEventListener("error", function () {
      wasLost = true;
      if (live && live.readyState === 2) { stopLive(); setTimeout(load, 5000); }
    });
    live.addEventListener("changed", async function (e) {
      if (e.data === "home") {
        await loadHome();
        if (!over.firstChild) drawHome();
        return;
      }
      if (e.data === "events") await loadEvents();
      else if (e.data === "weather") await loadWeather();
      else if (e.data === "photos") {
        await loadPhotos();
        if (S.page === "photos" && S.state.library && S.state.library.chosen) return; // the grid looks after itself
      }
      else if (e.data === "reports") {
        if (!S.reports) return;
        S.reportsAt = Date.now();
        await loadReports();
        if (S.page !== "business") return;
      }
      else if (e.data === "cameras") {
        await loadCameras();
        drawCameras();
        return;
      } else if (e.data.slice(0, 5) === "bell ") {
        // The doorbell: the kitchen screen shows who it is.
        if (atScreen() && !C.player) { await loadCameras(); const at = C.now && C.now.cameras.filter(function (c) { return c.id === e.data.slice(5); })[0]; if (at) { wakeScreen(); watchCamera(at, true); } }
        return;
      } else if (e.data === "heat") {
        if ((S.page !== "heat" && S.page !== "home") || over.firstChild) { T.at = 0; return; }
        await loadHeat();
        return;
      }
      else if (e.data === "music") {
        if (!S.state.music.speakers) return load();
        await loadNow();
        if (!over.firstChild) drawMusic();
        return;
      }
      else return load();
      draw();
    });
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden && S.state) load(); });
  window.addEventListener("hashchange", function () { if (/^#join=/.test(location.hash)) location.reload(); });

  function deepNight() { const hour = now().getHours(); return hour >= DEEP[0] && hour < DEEP[1]; }
  function paint(theme) {
    const late = atScreen() && deepNight();
    if (late) theme = "night";
    document.body.className = theme + (late ? " deep" : "");
    const meta = document.querySelector("meta[name=theme-color]");
    meta.setAttribute("content", getComputedStyle(document.body).getPropertyValue("--bg").trim());
  }
  function fit() {
    if (!atScreen()) return void (document.documentElement.style.fontSize = "");
    const wide = window.innerWidth > window.innerHeight;
    // Typing brings up a keyboard, which makes the window shorter; only the width sets the size.
    document.documentElement.style.fontSize = (wide ? Math.min(window.innerWidth / 1280, window.innerHeight / 720) : window.innerWidth / 900) * 16 + "px";
  }
  let shape = window.innerWidth > window.innerHeight;
  window.addEventListener("resize", function () {
    fit();
    const next = window.innerWidth > window.innerHeight;
    const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (next !== shape && !typing) { shape = next; if (atScreen()) draw(); }
  });

  /* ---- Drawing the right page ---- */
  let dragging = null;
  function draw() {
    if (dragging || !S.state) return;
    if (atScreen() ? !S.state.screen : !S.state.me) return;
    fit();
    const pages = atScreen() ? kitchen : phone;
    const scroll = window.pageYOffset;
    // Places that scroll on their own keep their spot.
    const scrollers = ".reports,.hrows,.mealpage,.lscroll";
    const was = draw.page === S.page ? [].map.call(app.querySelectorAll(scrollers), function (n) { return n.scrollTop; }) : [];
    draw.page = S.page;
    clear(app).appendChild((pages[S.page] || pages.home)());
    fitHome();
    window.scrollTo(0, scroll);
    [].forEach.call(app.querySelectorAll(scrollers), function (n, i) { if (was[i]) n.scrollTop = was[i]; });
  }
  function go(page) {
    S.page = page;
    S.sub = null;
    window.scrollTo(0, 0);
    draw();
    if (page === "server") loadMonitor();
    if (page === "heat") loadHeat();
    if (page === "cameras") loadCameras().then(drawCameras);
    if (page === "music") { loadNow().then(function () { drawMusic(); }); loadPicks(); loadList(); }
  }

  /* ---- Sheets ---- */
  let sheetFrom = null;
  function closeSheet() {
    clear(over);
    if (sheetFrom && document.contains(sheetFrom)) sheetFrom.focus();
    sheetFrom = null;
  }
  function sheet(title) {
    if (!over.firstChild) sheetFrom = document.activeElement;
    const box = h("div", { class: "sheet col", role: "dialog", "aria-modal": "true", "aria-label": title }, h("div", { class: "row" }, h("h2", { class: "t grow", tabindex: "-1" }, title), button("btn2", "Close", closeSheet)));
    box.querySelector("h2").style.fontSize = "1.7rem";
    for (let i = 1; i < arguments.length; i += 1) put(box, arguments[i]);
    const veil = h("div", { class: "veil", onclick: function (e) { if (e.target === veil) closeSheet(); } }, box);
    clear(over).appendChild(veil);
    box.querySelector("h2").focus();
    return box;
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && over.firstChild) closeSheet(); });

  /* ---- Events ---- */
  function colourOf(e, personId, tohyeeTone) {
    if (tohyeeTone || S.state.household.colourBy === "type") return e.label === "business" ? "tbusiness" : "tfamily";
    const p = person(personId || e.people[0]);
    return p ? "c" + p.colour : (e.label === "business" ? "tbusiness" : "tfamily");
  }
  function person(id) { return S.state.people.filter(function (p) { return p.id === id; })[0]; }
  function eventsOn(set, date, only) {
    if (!set) return [];
    return set.events.filter(function (e) { return e.date <= date && e.endDate >= date && (!only || e.label === only); });
  }
  function jobsOn(set, date, only) { return only === "family" ? 0 : (set && set.jobsDue[date]) || 0; }
  function whenText(e, date) {
    if (e.startTime && e.date === date) return sayTime(e.startTime) + (e.endTime && e.endDate === e.date ? " to " + sayTime(e.endTime) : "");
    return e.date !== e.endDate ? "Until " + DAYS[parse(e.endDate).getDay()] : "";
  }
  function eventButton(e, date, options) {
    const o = options || {};
    const who = e.people.map(person).filter(Boolean);
    const many = !o.person && who.length > 1 && S.state.household.colourBy === "person";
    const names = andList(who.map(function (p) { return p.name; }));
    const when = whenText(e, date);
    const node = h("button", { type: "button", class: "ev " + colourOf(e, o.person, o.tohyeeTone) + (o.drag ? " drag" : "") + (/\S{10}/.test(e.title) ? " long" : "") },
      when || (o.names && names) ? h("small", {}, [when, o.names && names].filter(Boolean).join(" · ")) : null, e.title,
      many && !o.names ? h("span", { class: "dots" }, who.map(function (p) { return h("i", { class: "dot c" + p.colour }); })) : null);
    node.setAttribute("aria-label", [e.title, sayDay(date), when, names].filter(Boolean).join(", "));
    node.addEventListener("click", function () { if (!node.dragged) eventSheet(e); });
    if (o.drag) node.addEventListener("pointerdown", function (down) { startDrag(down, node, { event: e, date: date, person: o.person || null }); });
    return node;
  }
  function jobsLine(n) {
    if (!n) return null;
    const label = S.state.tohyee.organisation ? shortName(S.state.tohyee.organisation) : "business";
    return h("div", { class: "ev tdue" }, "Due: " + n + " " + label + (n === 1 ? " job" : " jobs"));
  }
  function shortName(name) { return name.replace(/\s+(by|limited|ltd)\b.*$/i, ""); }
  function readOnly(e) { return e.source === "tohyee" && S.near && S.near.tohyee.canChange === false; }

  function eventSheet(e, defaults) {
    const d = defaults || {};
    const was = e || { title: "", label: "family", date: d.date || today(), endDate: d.date || today(), startTime: null, endTime: null, notes: null, repeat: null, repeatUntil: null, people: d.people || [] };
    const series = Boolean(e && e.repeat);
    let who = was.people.slice();
    let label = was.label;
    const key = newKey();
    const title = h("input", { type: "text", maxlength: 200, value: was.title, required: true, autocomplete: "off" });
    const date = h("input", { type: "date", value: series ? e.seriesStart : was.date, required: true });
    const last = h("input", { type: "date", value: series ? addDays(e.seriesStart, between(e.date, e.endDate)) : was.endDate });
    const from = h("input", { type: "time", value: was.startTime || "" });
    const to = h("input", { type: "time", value: was.endTime || "" });
    const notes = h("textarea", { maxlength: 2000 });
    notes.value = was.notes || "";
    const repeat = h("select", {}, REPEATS.map(function (r) { return h("option", { value: r[0] }, r[1]); }));
    repeat.value = was.repeat || "";
    const until = h("input", { type: "date", value: was.repeatUntil || "" });
    const untilField = field("Repeat until (leave empty for always)", until);
    untilField.hidden = !was.repeat;
    repeat.addEventListener("change", function () { untilField.hidden = !repeat.value; });
    let lastDate = date.value;
    date.addEventListener("change", function () {
      if (date.value && lastDate && last.value) last.value = addDays(date.value, Math.max(0, between(lastDate, last.value)));
      if (date.value) lastDate = date.value;
    });
    const more = h("div", { class: "col" }, field("Last day", last), field("Repeat", repeat), untilField, field("Notes", notes));
    more.hidden = !(was.repeat || was.notes || was.date !== was.endDate);
    const moreButton = button("btn2", "Repeat, notes and more", function () { more.hidden = false; moreButton.hidden = true; });
    moreButton.hidden = !more.hidden;
    const chips = h("div", { class: "chips", role: "group", "aria-label": "Who it's for" });
    function drawChips() {
      clear(chips);
      chips.appendChild(button("chip", "Everyone", function () { who = []; drawChips(); }, { "aria-pressed": String(!who.length) }));
      S.state.people.forEach(function (p) {
        const on = who.indexOf(p.id) >= 0;
        chips.appendChild(button("chip c" + p.colour, [h("i", { class: "dot" }), p.name], function () { who = on ? who.filter(function (x) { return x !== p.id; }) : who.concat(p.id); drawChips(); }, { "aria-pressed": String(on) }));
      });
    }
    drawChips();
    const types = h("div", { class: "chips", role: "group", "aria-label": "Type" });
    function drawTypes() {
      clear(types);
      [["family", "Family"], ["business", "Business"]].forEach(function (x) {
        types.appendChild(button("chip", x[1], function () { label = x[0]; drawTypes(); }, { "aria-pressed": String(label === x[0]) }));
      });
    }
    drawTypes();
    const save = doing(async function () {
      const body = { title: title.value, label: label, date: date.value, endDate: last.value || date.value, startTime: from.value || null, endTime: to.value || null, notes: notes.value || null, repeat: repeat.value || null, repeatUntil: repeat.value ? until.value || null : null, people: who };
      if (e) await api("PATCH", "/api/events/" + e.id, Object.assign(body, { version: e.version }));
      else await api("POST", "/api/events", Object.assign(body, { requestKey: key }));
      closeSheet();
      await loadEvents();
      draw();
    });
    async function removeIt(onDate) {
      await api("DELETE", "/api/events/" + e.id + "?version=" + e.version + (onDate ? "&onDate=" + onDate : ""));
      closeSheet();
      await loadEvents();
      draw();
    }
    const removeButtons = !e ? null : series
      ? h("div", { class: "pair" }, button("btn2", "Remove just " + DAYS[parse(e.date).getDay()] + " " + parse(e.date).getDate(), doing(function () { return removeIt(e.date); })), button("btn2", "Remove every one", confirming("Tap again to remove all", function () { return removeIt(); })))
      : button("btn2 wide", "Remove", confirming("Tap again to remove", function () { return removeIt(); }));
    if (e && readOnly(e)) {
      return void sheet(e.title, h("p", {}, sayDate(e.date) + (whenText(e, e.date) ? ", " + whenText(e, e.date) : "")), e.notes ? h("p", {}, e.notes) : null, h("p", { class: "q" }, "Tohyee's screen key only allows looking. Make a “Look and change” key in Tohyee to edit it here."));
    }
    sheet(e ? "Change it" : "Add to the calendar",
      h("form", { class: "col", onsubmit: save },
        field("What's on?", title), chips,
        series ? h("p", { class: "small q" }, "This repeats. Changes here change every one.") : null,
        field(series ? "First date" : "Date", date), h("div", { class: "pair" }, field("Starts", from), field("Finishes", to)), types, moreButton, more,
        h("button", { type: "submit", class: "btn wide" }, "Save")),
      removeButtons);
    if (!e && !atScreen()) title.focus();
  }
  /** A first tap asks, a second does it. */
  function confirming(ask, work) {
    let sure = false;
    return function (e) {
      const btn = e.currentTarget;
      if (!sure) {
        const label = btn.textContent;
        sure = true;
        btn.textContent = ask;
        return void setTimeout(function () { sure = false; btn.textContent = label; }, 4000);
      }
      return doing(work)(e);
    };
  }

  /* ---- Drag and drop on the kitchen screen ---- */
  function startDrag(down, node, item) {
    if (down.button || dragging || readOnly(item.event)) return;
    node.dragged = false;
    const x0 = down.clientX;
    const y0 = down.clientY;
    const box = node.getBoundingClientRect();
    let ghost = null;
    let zone = null;
    function mark(next) {
      if (zone === next) return;
      if (zone) zone.classList.remove("over");
      zone = next;
      if (zone) zone.classList.add("over");
    }
    function move(e) {
      if (e.pointerId !== down.pointerId) return;
      if (!ghost) {
        if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 12) return;
        dragging = item;
        node.dragged = true;
        ghost = node.cloneNode(true);
        ghost.className += " ghost";
        ghost.style.width = box.width + "px";
        document.body.appendChild(ghost);
        node.classList.add("lifted");
      }
      ghost.style.left = box.left + e.clientX - x0 + "px";
      ghost.style.top = box.top + e.clientY - y0 + "px";
      const under = document.elementFromPoint(e.clientX, e.clientY);
      mark(under && under.closest ? under.closest("[data-drop]") : null);
    }
    function end(e) {
      if (e.pointerId !== down.pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!ghost) return;
      const target = e.type === "pointerup" && zone ? zone.getAttribute("data-drop").split("|") : null;
      mark(null);
      document.body.removeChild(ghost);
      node.classList.remove("lifted");
      dragging = null;
      setTimeout(function () { node.dragged = false; }, 50);
      if (target) drop(item, target[0], target[1]);
      else draw();
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
  /** column: undefined on the home week, "" for Everyone, or a person's id. */
  function drop(item, date, column) {
    const e = item.event;
    const shift = between(item.date, date);
    let people = null;
    if (column === "" && item.person) people = [];
    else if (column && Number(column) !== item.person) people = e.people.filter(function (id) { return id !== item.person && id !== Number(column); }).concat(Number(column));
    if (!shift && !people) return draw();
    async function send(work) {
      try { await work(); } catch (error) { toast(error.message); }
      closeSheet();
      await loadEvents();
      draw();
    }
    const every = function () {
      return api("PATCH", "/api/events/" + e.id, Object.assign({ version: e.version }, shift ? { date: addDays(e.seriesStart, shift) } : {}, people ? { people: people } : {}));
    };
    if (!e.repeat || !shift) return send(every);
    const key = newKey();
    sheet("Move “" + e.title + "”", h("p", {}, "This one repeats."),
      button("btn wide", "Just this one, to " + sayDay(date), doing(function () { return send(function () { return api("POST", "/api/events/" + e.id + "/move-one", Object.assign({ version: e.version, onDate: e.date, to: addDays(e.date, shift), requestKey: key }, people ? { people: people } : {})); }); })),
      button("btn2 wide", "Every one", doing(function () { return send(every); })));
    draw();
  }

  /* ---- Pieces both use ---- */
  /** Minutes into the day for the forecast's "2026-12-31T21:29", or a usual time when it isn't known. */
  function minuteOf(text, usual) { return text ? +text.slice(11, 13) * 60 + +text.slice(14, 16) : usual * 60; }
  /** Which picture of the house goes with the weather and the sun. */
  function houseScene() {
    const w = S.weather;
    const day = (w && w.days[0]) || {};
    const sky = w ? w.now.sky : "";
    const d = now();
    const at = d.getHours() * 60 + d.getMinutes();
    const up = minuteOf(day.sunrise, 7);
    const down = minuteOf(day.sunset, 19);
    // Once it's dark it's the night picture, with its own rain, storm or snow.
    if (at < up - 30 || at > down + 30) return { rain: "rainynight", storm: "stormynight", snow: "snowynight" }[sky] || "night";
    if (sky === "storm") return "stormy";
    if (sky === "rain") return "rainy";
    if (sky === "snow") return "snowy";
    if (at < up + 30 || at > down - 60) return "sunset";
    return sky === "cloud" ? "cloudy" : "sunny";
  }
  /** The house with the weather that's on it: the clock, the forecast and what to wear, all over its picture. */
  function houseWeatherTile() {
    const w = S.weather;
    const t = today();
    const scene = houseScene();
    const later = now().getHours() >= 14;
    const p = w ? (later ? w.packTomorrow : w.packToday) : null;
    const picture = S.state.house ? h("img", { src: "/house/" + scene + ".jpg?" + S.state.house, alt: "", id: "house", "data-scene": scene }) : h("div", { class: "hplain " + scene, id: "house", "data-scene": scene });
    const top = h("div", { class: "htop" },
      h("div", { class: "grow" }, h("p", { class: "t hclock", id: "clock" }, clockTime(now())), h("p", { class: "hdate" }, sayDate(t))),
      w ? h("div", { class: "hright_" }, h("p", { class: "t htemp" }, w.now.temp + "°"), h("p", { class: "hdate" }, w.now.words + (w.days[0] ? " · " + w.days[0].min + "° to " + w.days[0].max + "°" : ""))) : null);
    const low = h("div", { class: "hlow" },
      h("div", { class: "hpack" }, p ? [h("p", { class: "hsmall" }, (later ? "Pack for tomorrow" : "Clothes for today") + " · " + p.min + "° to " + p.max + "°"), h("p", { class: "hwear" }, p.wear), p.extra || p.note ? h("p", { class: "hnote" }, [p.extra ? "Plus " + p.extra + "." : "", p.note || ""].filter(Boolean).join(" ")) : null]
        : w ? null : h("p", { class: "hnote" }, S.state.household.place ? "Can't get the forecast just now. It will keep trying." : "Pick your town on your phone, under More, to see the weather and what to pack.")),
      w && w.days.length > 1 ? h("div", { class: "hdays" }, w.days.slice(1, 6).map(function (d) { return h("div", {}, h("p", {}, DAYS[parse(d.date).getDay()]), skyPicture(d.sky, 2.1), h("p", {}, h("b", {}, d.max + "°"), " " + d.min + "°")); })) : null);
    const inside = [picture, h("i", { class: "hshade" }), top, low];
    // On the kitchen screen these show on their own widgets, when those are on Home.
    const on = function (k) { return atScreen() && homeWidgets().some(function (x) { return x.w === k; }); };
    const due = on("todo") || on("house") ? [] : dueSoon();
    const eat = on("fridge") ? null : useFirst().sort(function (a, b) { return (a.left < 0) - (b.left < 0); })[0];
    return h("div", { class: "hwrap" }, h("section", { class: "house-hero" }, w ? button("house-open", inside, weatherSheet, { "aria-label": "Weather, see more" }) : h("div", { class: "house-open" }, inside),
      heroButtons() ? h("div", { class: "hbtns" }, editButton(), button("btn", "+ Add", addSheet)) : null),
      due.length || eat ? h("div", { class: "card house-due" + (due.length && eat && atScreen() ? " two" : "") }, due.slice(0, eat ? 1 : 2).map(function (x) { return tickRow(x, { when: true }); }), !eat ? null : button("trow row", [foodPicture(eat, "tiny"), h("span", { class: "grow" }, eat.name, h("span", { class: "small q" }, " " + leftWords(eat).toLowerCase()))], function () { go("fridge"); })) : null);
  }
  /** On the kitchen screen, the house takes the place of the page's heading, buttons and all. */
  function heroButtons() { return atScreen() && S.page === "home" && !H.edit && homeWidgets().some(function (x) { return x.w === "weather"; }); }
  function bigger(words, size) {
    const p = h("p", { class: "t" }, words);
    p.style.fontSize = size + "rem";
    return p;
  }
  function tohyeeWarning() {
    const t = S.near && S.near.tohyee;
    if (S.offline) return h("p", { class: "warn small" }, "Can't reach the server. This may be out of date.");
    if (!t || !t.linked || !t.problem) return null;
    const at = t.asOf ? new Date(t.asOf + S.skew) : null;
    return h("p", { class: "warn small" }, t.problem + (at ? " Showing Tohyee's calendar from " + (iso(at) === today() ? "" : sayDay(iso(at)) + " ") + clockTime(at) + "." : ""));
  }
  function nextEvent() {
    if (!S.near) return null;
    const t = today();
    const hm = pad(now().getHours()) + ":" + pad(now().getMinutes());
    return S.near.events.filter(function (e) { return e.date > t || (e.date === t && e.startTime && e.startTime >= hm); })[0] || null;
  }
  function themeSheet() {
    const current = (S.state.screen || S.state.me).theme;
    sheet("Colours", h("div", { class: "pair" }, THEMES.map(function (t) {
      const b = button("card " + t[0], [h("span", { class: "t" }, t[1]), current === t[0] ? " (now)" : ""], doing(async function () {
        await api("POST", S.state.screen && atScreen() ? "/api/screen/theme" : "/api/me", { theme: t[0] });
        (S.state.screen || S.state.me).theme = t[0];
        paint(t[0]);
        closeSheet();
        draw();
      }));
      b.style.color = "var(--ink)";
      b.style.fontSize = "1.3rem";
      b.style.borderColor = "var(--dark)";
      return b;
    })));
  }

  /* ---- Music on the Sonos speakers: favourites (Spotify, radio), and Plex when it has music ---- */
  const M = { now: null, problem: "", none: false, at: 0, src: "", tab: "albums", picks: null, shuffle: false, lists: {}, open: null, inside: null, words: "", found: null, group: "", rooms: [], busy: false };
  function musicOn() { const m = S.state && S.state.music; return Boolean(m && (m.plex.linked || m.speakers)); }
  function takeNow(value) { M.now = value.groups; M.problem = ""; M.none = false; M.at = Date.now(); }
  async function loadNow() {
    try { takeNow(await api("GET", "/api/music/now")); } catch (e) { note(e); M.none = e.code === "no_speakers"; M.problem = e.message; if (M.none) M.now = null; }
  }
  /** The group being looked after: the one picked, or what's playing, or the first. */
  function musicGroup() {
    const all = M.now || [];
    const has = function (id) { return all.filter(function (g) { return g.rooms.some(function (r) { return r.id === id; }); })[0]; };
    return has(M.group) || all.filter(function (g) { return g.playing; })[0] || all[0] || null;
  }
  function roomNames(g) { return g.rooms.map(function (r) { return r.name; }).join(" + "); }
  async function musicTap(where, body) { takeNow(await api("POST", "/api/music/" + where, body)); drawMusic(); }
  function musicIcon(kind) {
    const s = svg(1.6, [["path", { fill: "currentColor", d: { play: "M20 12v48l40-24Z", pause: "M18 12h13v48H18ZM41 12h13v48H41Z", next: "M12 14v44l32-22ZM48 14h10v44H48Z", previous: "M60 14v44L28 36ZM14 14h10v44H14Z" }[kind] }]]);
    return s;
  }
  function cover(src, cls) {
    const box = h("div", { class: "cover " + (cls || "") });
    // Music with no picture of its own gets the speaker. Films and shows (posters) don't: they get their icon.
    const spare = /poster/.test(cls || "") && !/album/.test(cls) ? null : "/art/music.webp";
    if (src || spare) box.appendChild(h("img", { src: src || spare, alt: "", loading: "lazy", onerror: function (e) { if (spare && e.target.getAttribute("src") !== spare) e.target.src = spare; else e.target.style.display = "none"; } }));
    return box;
  }
  function playKeys(g, small) {
    const key = function (kind, label, cls) { return button("mkey " + (cls || ""), musicIcon(kind), doing(function () { return musicTap("control", { group: g.id, action: kind }); }), { "aria-label": label }); };
    const main = key(g.playing ? "pause" : "play", g.playing ? "Pause" : "Play", "main");
    return h("div", { class: "row mkeys" }, small || g.source === "Radio" ? null : key("previous", "Song before"), main, g.source === "Radio" ? null : key("next", "Next song"));
  }
  function volumeKeys(what, label) {
    const step = function (by, sign, word) { return button("mkey", sign, doing(function () { return musicTap("volume", Object.assign({ by: by }, what)); }), { "aria-label": label + " " + word }); };
    return h("div", { class: "row mkeys" }, step(-4, "−", "quieter"), step(4, "+", "louder"));
  }
  /** What's on, for the home page. Only there while something plays. */
  /** One tap for where it plays: a room by itself, or everywhere. */
  function roomPicker(g) {
    const rooms = allRooms();
    if (rooms.length < 2) return null;
    const every = g.rooms.length === rooms.length;
    const chip = function (label, on, playing, work) { return button("chip", [playing ? h("i", { class: "mlive", "aria-hidden": "true" }) : null, label], doing(work), { "aria-pressed": String(on), "aria-label": label + (playing ? ", playing" : "") }); };
    return h("div", { class: "chips mrooms", role: "group", "aria-label": "Where it plays" }, rooms.map(function (x) {
      return chip(x.r.name, !every && x.group === g, x.group.playing, async function () {
        M.group = x.r.id;
        // In with others: take them out, so it's just this one.
        const others = x.group.rooms.filter(function (r) { return r.id !== x.r.id; });
        let leader = x.group.id;
        for (let i = 0; i < others.length; i += 1) {
          takeNow(await api("POST", "/api/music/room", { group: leader, room: others[i].id, on: false }));
          leader = musicGroup().id;
        }
        drawMusic();
      });
    }), chip("Everywhere", every, false, async function () {
      const missing = rooms.filter(function (x) { return x.group !== g; });
      M.group = g.id;
      for (let i = 0; i < missing.length; i += 1) takeNow(await api("POST", "/api/music/room", { group: g.id, room: missing[i].r.id, on: true }));
      drawMusic();
    }), button("chip tint", "Volume for each speaker", speakersSheet));
  }
  function allRooms() {
    return (M.now || []).reduce(function (list, x) { return list.concat(x.rooms.map(function (r) { return { r: r, group: x }; })); }, []).sort(function (a, b) { return a.r.name.localeCompare(b.r.name); });
  }
  function nowCard() {
    const g = musicGroup();
    if (!g) return h("section", { class: "card col mnow" }, h("p", {}, M.problem || "Looking for your speakers…"), M.problem ? button("btn2", "Look again", doing(async function () { await loadNow(); drawMusic(); })) : null);
    return h("section", { class: "card col mnow" },
      M.problem ? h("p", { class: "warn small" }, M.problem) : null,
      h("div", { class: "row" }, cover(g.art, g.title ? "mid" : "w5"), h("div", { class: "grow" }, bigger(g.title || "Nothing playing", 1.5), g.artist ? h("p", {}, g.artist) : null, h("p", { class: "q small" }, [roomNames(g), g.source && g.source !== "Plex" && g.source !== g.title ? "from " + g.source : ""].filter(Boolean).join(", ")))),
      h("div", { class: "row mbar" }, playKeys(g), h("div", { class: "grow" }), volumeKeys({ group: g.id }, "Everything")),
      roomPicker(g));
  }
  function speakersSheet() {
    const g = musicGroup();
    if (!g) return;
    const after = function (work) { return doing(async function () { await work(); speakersSheet(); }); };
    const rooms = allRooms();
    sheet("Speakers", h("p", {}, "Tap a speaker to add it or take it out."), h("section", { class: "card" }, rooms.map(function (x) {
      const on = x.group === g;
      return h("div", { class: "link row" }, button("chip grow", (on ? "✓ " : "") + x.r.name + (!on && x.group.playing ? " (playing something else)" : ""), after(async function () {
        const leaving = on && x.r.id === g.id;
        const stays = leaving ? (g.rooms.filter(function (r) { return r.id !== x.r.id; })[0] || x.r).id : g.id;
        await musicTap("room", { group: g.id, room: x.r.id, on: !on });
        M.group = stays;
        drawMusic();
      }), { "aria-pressed": String(on) }), h("p", { class: "q mvol" }, x.r.volume === null ? "" : String(x.r.volume)), volumeKeys({ room: x.r.id }, x.r.name));
    })), M.now.length > 1 ? h("div", { class: "col" }, h("p", {}, "Or look after a different one:"), h("div", { class: "chips" }, M.now.map(function (x) { return button("chip", roomNames(x), function () { M.group = x.id; speakersSheet(); drawMusic(); }, { "aria-pressed": String(x === g) }); }))) : null);
    const box = over.querySelector(".sheet");
    // The volume buttons change the numbers shown here too.
    Array.prototype.forEach.call(box.querySelectorAll(".link .mkey"), function (b) { b.addEventListener("click", function () { setTimeout(function again() { if (!document.contains(b)) return; if (b.disabled) return void setTimeout(again, 100); speakersSheet(); }, 100); }); });
  }
  function playIt(item, more) { return startOn("play", Object.assign({ kind: item.kind, id: item.id }, more || {})); }
  async function startOn(where, what) {
    const g = musicGroup();
    if (!g) throw new Error(M.problem || "No speakers found yet.");
    const rooms = [g.id].concat(g.rooms.map(function (r) { return r.id; }).filter(function (id) { return id !== g.id; }));
    toast("Starting…");
    const r = await api("POST", "/api/music/" + where, Object.assign({ rooms: rooms }, what));
    M.group = g.id;
    takeNow(r);
    toast("Playing on " + roomNames(g) + ".");
    drawMusic();
  }
  async function loadList(more) {
    const tab = M.tab;
    if (tab === "search" || sourceNow() !== "plex" || !plexMusic()) return;
    const have = M.lists[tab];
    if (have && !more) return;
    const from = more && have ? have.items.length : 0;
    try {
      const r = await api("GET", "/api/music/browse?what=" + tab + "&from=" + from);
      M.lists[tab] = { items: from ? have.items.concat(r.items) : r.items, more: r.more };
    } catch (e) { note(e); if (more) throw e; M.lists[tab] = { items: [], more: false, problem: e.message }; }
    drawMusic();
  }
  async function openItem(item) {
    M.open = { item: item, back: M.open };
    M.inside = null;
    drawMusic(true);
    try { const r = await api("GET", "/api/music/inside?kind=" + item.kind + "&id=" + item.id); if (M.open && M.open.item === item) M.inside = r.items; } catch (e) { M.open = M.open && M.open.back; toast(e.message); }
    drawMusic();
  }
  function tiles(list) {
    return h("div", { class: "tiles" }, list.map(function (x) {
      return button("tile", [cover(x.art ? "/api/music/art/" + x.id : null), h("b", { class: "one" }, x.title), h("span", { class: "q small one" }, x.kind === "playlist" ? x.songs + (x.songs === 1 ? " song" : " songs") : x.kind === "artist" ? "Artist" : x.artist)], function () { openItem(x); });
    }));
  }
  function songRow(x, go) { return button("link", [h("span", { class: "grow" }, x.title, x.artist ? h("span", { class: "q small" }, h("br"), x.artist) : null), x.seconds ? h("span", { class: "q small" }, Math.floor(x.seconds / 60) + ":" + pad(x.seconds % 60)) : null], doing(go)); }
  /** Plex is only offered once it's linked and has a music library. */
  function plexMusic() { const p = S.state.music.plex; return p.linked && p.music !== false; }
  async function loadPicks() {
    try { M.picks = await api("GET", "/api/music/picks"); } catch (e) { note(e); M.picks = M.picks || { items: [], problem: e.message }; }
    if (sourceNow() === "plex") loadList();
    drawMusic();
  }
  /* Where music comes from, all in one card: Spotify, iHeartRadio and Plex, and anything else saved in the Sonos app. */
  function savedIn(src) {
    return ((M.picks && M.picks.items) || []).filter(function (x) { return src === (/spotify/i.test(x.from) ? "spotify" : x.live || /iheart/i.test(x.from) ? "radio" : "other"); });
  }
  function sourceNow() {
    if (M.src && (M.src !== "other" || savedIn("other").length)) return M.src;
    return ["spotify", "radio", "other"].filter(function (x) { return savedIn(x).length; })[0] || (plexMusic() ? "plex" : "spotify");
  }
  function sourceKeys(pick) {
    const p = S.state.music.plex;
    const radio = savedIn("radio");
    const count = function (list) { return !M.picks ? "" : list.length ? list.length + " saved" : "None saved"; };
    return h("div", { class: "msrc", role: "group", "aria-label": "Play from" }, [["spotify", "Spotify", count(savedIn("spotify"))],
      ["radio", radio.some(function (x) { return !/iheart/i.test(x.from); }) ? "Radio" : "iHeartRadio", count(radio)],
      ["plex", "Plex", !p.linked ? "Not linked" : p.music === false ? "No music" : "Your music"]].concat(savedIn("other").length ? [["other", "Others", count(savedIn("other"))]] : []).map(function (x) {
      return button("m-" + x[0], [h("b", { class: "one" }, x[1]), h("span", { class: "small one" }, x[2])], function () { pick(x[0]); }, { "aria-pressed": pick === openSource ? "false" : String(sourceNow() === x[0]) });
    }));
  }
  function pickSource(src) { M.src = src; M.open = null; drawMusic(true); loadList(); }
  /** From the Home page: opens Music on that one. */
  function openSource(src) { M.src = src; M.open = null; go("music"); }
  function pickRows(list) {
    return h("div", { class: "mrows" }, list.map(function (x) {
      return button("row", [cover(x.art, "tiny"), h("span", { class: "grow" }, h("b", { class: "one" }, x.title), h("span", { class: "q small one" }, x.from))], doing(function () { return startOn("picks/play", { id: x.id, shuffle: M.shuffle && !x.live }); }), { "aria-label": "Play " + x.title });
    }));
  }
  function savedPage(src) {
    const p = M.picks;
    if (!p) return h("p", { class: "q" }, "Loading…");
    const list = savedIn(src);
    const phone = Boolean(S.state.me);
    const empty = src === "spotify" ? (phone ? "In Spotify, tap Share on a playlist or album, copy the link, then add it here." : "Open Music in BooBooHome on your phone to add a playlist or album. It shows up here.")
      : "In the Sonos app, save an iHeartRadio station to your Sonos Favourites. It shows up here.";
    return [p.problem ? h("p", { class: "warn small" }, p.problem) : null, list.length ? pickRows(list) : p.problem ? null : h("p", { class: "q" }, empty),
      src === "radio" || (!list.length && !(phone && src === "spotify")) ? null : h("div", { class: "chips" }, list.length ? button("chip", "Shuffle", function () { M.shuffle = !M.shuffle; drawMusic(); }, { "aria-pressed": String(M.shuffle) }) : null, phone && src === "spotify" ? button("chip tint", "+ Add from Spotify", spotifySheet) : null)];
  }
  function plexMissing() {
    const p = S.state.music.plex;
    if (p.linked) return h("p", { class: "q" }, "Your Plex is linked, but it has no music in it.");
    const mine = S.state.me && S.state.me.role === "admin";
    return [h("p", { class: "q" }, mine ? "Link it to play your Plex music here." : "To link it, open BooBooHome on an admin's phone: Music, then Plex."), mine ? h("div", { class: "chips" }, button("chip tint", "Link Plex", plexSheet)) : null];
  }
  function spotifySheet() {
    const link = h("input", { type: "text", inputmode: "url", required: true, autocomplete: "off", maxlength: "500", placeholder: "https://open.spotify.com/…" });
    const name = h("input", { type: "text", autocomplete: "off", maxlength: "80" });
    const naming = field("Name", name);
    naming.hidden = true;
    const mine = ((M.picks && M.picks.items) || []).filter(function (x) { return x.mine; });
    sheet("Add from Spotify", h("p", {}, "In Spotify, open a playlist or album, tap Share, then Copy link. Paste it here."),
      h("form", { class: "col", onsubmit: doing(async function () {
        try { M.picks = await api("POST", "/api/music/links", { link: link.value, name: name.value }); } catch (e) { if (e.code === "name_needed") { naming.hidden = false; name.focus(); } throw e; }
        closeSheet();
        drawMusic();
        toast("Added.");
      }) }, field("Spotify link", link), naming, h("button", { type: "submit", class: "btn wide" }, "Add")),
      mine.length ? h("section", { class: "card" }, mine.map(function (x) {
        return h("div", { class: "link row" }, h("span", { class: "grow one" }, x.title), button("btn2", "Remove", confirming("Tap again", async function () { M.picks = await api("DELETE", "/api/music/links/" + x.id); drawMusic(); spotifySheet(); })));
      })) : null);
  }
  function library() {
    const src = sourceNow();
    if (M.open && src === "plex" && plexMusic()) {
      const x = M.open.item;
      const songs = (M.inside || []).filter(function (s) { return s.kind === "track"; });
      const deeper = (M.inside || []).filter(function (s) { return s.kind !== "track"; });
      return h("div", { class: "col" }, h("div", { class: "row" }, button("btn2", "‹ Back", function () { M.open = M.open.back; M.inside = null; if (M.open) { const i = M.open.item; M.open = M.open.back; openItem(i); } else drawMusic(true); }), h("div", { class: "grow" }, bigger(x.title, 1.4), x.artist ? h("p", { class: "q" }, x.artist) : null)),
        h("div", { class: "row" }, button("btn", "Play", doing(function () { return playIt(x); })), button("btn2", "Shuffle", doing(function () { return playIt(x, { shuffle: true }); }))),
        !M.inside ? h("p", { class: "q" }, "Loading…") : !M.inside.length ? h("p", { class: "q" }, "Nothing in here.") : [deeper.length ? tiles(deeper) : null, songs.length ? h("section", { class: "card" }, songs.map(function (s) { return songRow(s, function () { return playIt(x, { from: s.id }); }); })) : null]);
    }
    const keys = h("section", { class: "card mfrom" }, sourceKeys(pickSource), src === "plex" ? (plexMusic() ? null : plexMissing()) : savedPage(src));
    if (src !== "plex" || !plexMusic()) return keys;
    const tabs = h("div", { class: "col" }, keys, h("div", { class: "chips mtabs" }, [["albums", "Albums"], ["playlists", "Playlists"], ["artists", "Artists"], ["search", "Search"]].map(function (t) { return button("chip", t[1], function () { M.tab = t[0]; drawMusic(true); loadList(); }, { "aria-pressed": String(M.tab === t[0]) }); })));
    if (M.tab === "search") {
      const words = h("input", { type: "search", required: true, autocomplete: "off", value: M.words, id: "music-words" });
      words.addEventListener("input", function () { M.words = words.value; });
      const f = M.found;
      const songs = f ? f.filter(function (s) { return s.kind === "track"; }) : [];
      const rest = f ? f.filter(function (s) { return s.kind !== "track"; }) : [];
      return h("div", { class: "col" }, tabs, h("form", { class: "col", onsubmit: doing(async function () { M.found = (await api("GET", "/api/music/browse?what=search&q=" + encodeURIComponent(words.value))).items; words.blur(); drawMusic(); }) }, field("Song, album or artist", words), h("button", { type: "submit", class: "btn" }, "Search")),
        f && !f.length ? h("p", {}, "Nothing in your Plex by that name.") : null, rest.length ? tiles(rest) : null, songs.length ? h("section", { class: "card" }, songs.map(function (s) { return songRow(s, function () { return playIt(s); }); })) : null);
    }
    const list = M.lists[M.tab];
    return h("div", { class: "col" }, tabs, !list ? h("p", { class: "q" }, "Loading…") : list.problem ? h("div", { class: "col" }, h("p", { class: "warn" }, list.problem), button("btn2", "Try again", doing(function () { delete M.lists[M.tab]; return loadList(); }))) : list.items.length ? tiles(list.items) : h("p", {}, M.tab === "playlists" ? "No music playlists in your Plex yet." : "Nothing here yet."),
      list && list.more ? button("btn2 wide", "Show more", doing(function () { return loadList(true); })) : null);
  }
  function musicBody() { return h("div", { class: "music" }, nowCard(), h("div", { class: "mlib", id: "mlib" }, library())); }
  /** Redraws, keeping the place in the list, and never while someone's typing. */
  function drawMusic(top) {
    if (S.page !== "music" && S.page !== "home") return;
    if (document.activeElement && document.activeElement.id === "music-words") {
      const card = document.querySelector(".mnow");
      if (card) card.parentNode.replaceChild(nowCard(), card);
      return;
    }
    const old = document.getElementById("mlib");
    const at = old && !top ? old.scrollTop : 0;
    draw();
    const lib = document.getElementById("mlib");
    if (lib) lib.scrollTop = at;
    if (top) window.scrollTo(0, 0);
  }
  function plexSheet() {
    const p = S.state.music.plex;
    if (p.linked) {
      return void sheet("Plex music", h("p", {}, "Linked to " + p.name + "."), p.problem ? h("p", { class: "warn" }, p.problem) : null, button("btn2 wide", "Unlink", confirming("Tap again to unlink", async function () { await api("DELETE", "/api/music/plex"); M.lists = {}; M.open = null; M.found = null; closeSheet(); await load(); })), h("p", { class: "small q" }, "Unlinking doesn't change anything in Plex."));
    }
    const place = h("div", { class: "col" }, button("btn wide", "Start", doing(async function () {
      const r = await api("POST", "/api/music/plex/start", {});
      clear(place);
      put(place, [h("a", { class: "btn wide", href: r.url, target: "_blank", rel: "noopener" }, "Sign in on Plex's page"), h("p", { class: "q", "aria-live": "polite" }, "Come back here after. It links by itself.")]);
      (async function wait() {
        while (document.contains(place)) {
          await new Promise(function (go) { setTimeout(go, 2500); });
          if (!document.contains(place)) return;
          try {
            const c = await api("POST", "/api/music/plex/check", {});
            if (c.linked) { closeSheet(); M.lists = {}; await load(); return void toast("Linked to " + c.name + "."); }
            if (c.gone) { closeSheet(); return void toast("That ran out of time. Start again when you're ready."); }
          } catch (e) {
            if (e.message.indexOf("minute") < 0 && e.message.indexOf("Wi-Fi") < 0) { clear(place); put(place, h("p", { class: "warn" }, e.message)); return; }
          }
        }
      })();
    })));
    sheet("Plex music", h("p", {}, "This lets the kitchen screen play your Plex music on your Sonos speakers. You sign in on Plex's own page, so BooBooHome never sees your Plex password."), place, h("p", { class: "small q" }, "Use the Plex account that has your music."));
  }
  // While music is on show, look every few seconds, so songs change by themselves.
  setInterval(function () {
    if (!musicOn() || document.hidden || M.busy || dragging) return;
    const near = S.page === "music" || S.page === "home";
    if (!near || Date.now() - M.at < (M.problem ? 20000 : S.page === "music" ? 4000 : 9000)) return;
    M.busy = true;
    const was = JSON.stringify([M.now, M.problem]);
    const strip = function (text) { return text.replace(/"at":\d+/g, ""); };
    loadNow().then(function () { M.busy = false; M.at = Date.now(); if (strip(was) !== strip(JSON.stringify([M.now, M.problem])) && !over.firstChild) drawMusic(); });
  }, 1000);

  /* ---- The server: Plex, Tohyee, Tohyee TV, and how busy the computer is ---- */
  const V = { now: null, problem: "", at: 0, busy: false };
  function mayMonitor() { return Boolean(S.state && (S.state.screen || (S.state.me && S.state.me.role === "admin"))); }
  async function loadMonitor() {
    if (V.busy) return;
    V.busy = true;
    try { V.now = await api("GET", "/api/monitor"); V.problem = ""; } catch (e) { note(e); V.problem = e.message; }
    V.busy = false;
    V.at = Date.now();
    if (S.page === "server" && !over.firstChild && !dragging) {
      const box = document.getElementById("smon");
      const at = box ? box.scrollTop : 0;
      draw();
      const next = document.getElementById("smon");
      if (next) next.scrollTop = at;
    }
  }
  function bar(part, label) {
    const fill = h("i", {});
    fill.style.width = Math.max(0, Math.min(100, part)) + "%";
    return h("div", { class: "bar", role: "img", "aria-label": label + " " + Math.round(part) + "%" }, fill);
  }
  function uptime(mins) {
    const hours = Math.floor(mins / 60);
    return (hours >= 24 ? Math.floor(hours / 24) + "d " : "") + (hours ? hours % 24 + "h " : "") + mins % 60 + "m";
  }
  function stamp(ms) { const d = new Date(ms + S.skew); return (iso(d) === today() ? "" : sayDate(iso(d)) + ", ") + clockTime(d) + (d.getHours() < 12 ? " am" : " pm"); }
  function streamRow(x) {
    const elapsed = Math.max(0, Math.min(x.seconds, x.at));
    const time = function (n) { return (n >= 3600 ? Math.floor(n / 3600) + ":" : "") + pad(Math.floor(n / 60) % 60) + ":" + pad(n % 60); };
    const state = { paused: "Paused", playing: "Playing", buffering: "Buffering" }[x.status] || (x.paused ? "Paused" : "");
    const art = cover(x.art, "poster" + (x.kind === "Music" ? " album" : ""));
    art.insertBefore(musicIcon(x.paused ? "pause" : "play"), art.firstChild);
    const speed = x.kbps ? (x.kbps >= 1000 ? (x.kbps / 1000).toFixed(1) + " Mbps" : x.kbps + " kbps") : "";
    return h("article", { class: "stream" },
      h("div", { class: "mon-media" }, art, h("div", { class: "grow" },
        h("p", { class: "mon-label" }, [state, x.kind].filter(Boolean).join(" · ")),
        h("strong", { class: "mon-title" }, x.title),
        x.about ? h("p", { class: "small q" }, x.about) : null,
        h("p", { class: "mon-viewer small" }, [x.who, x.where, x.away ? "Remote" : ""].filter(Boolean).join(" · ")))),
      x.seconds > 0 ? h("div", { class: "timeline" }, bar(elapsed / x.seconds * 100, "Played"),
        h("div", { class: "row small q" }, h("span", { class: "grow" }, time(elapsed) + " / " + time(x.seconds)), Math.ceil((x.seconds - elapsed) / 60) + " min left")) : null,
      x.method || speed ? h("div", { class: "row small playback" }, h("b", { class: "grow" + (x.converting ? " mon-hot" : "") }, x.method), speed) : null);
  }
  function serviceInfo(s) {
    return h("p", { class: "small " + (s.state === "up" ? "q" : "mon-hot") }, s.about + (s.state !== "up" && s.since ? ", since " + stamp(s.since) : ""));
  }
  function plexPanel(s) {
    const streams = s.streams || [];
    const heavy = streams.filter(function (x) { return x.converting; }).length;
    return h("section", { class: "card plex-panel" },
      h("div", { class: "row" }, h("b", { class: "grow mon-title" }, "Plex", h("i", { class: "plex-mark" })),
        h("span", { class: "spill " + s.state }, h("i", { class: "light " + s.state }), h("span", { class: "small" }, s.state === "up" ? "Online" : "Offline"))),
      streams.length ? h("p", { class: "small q" }, streams.length + (streams.length === 1 ? " session" : " sessions") + (heavy ? " · " + heavy + " converting video" : "")) : serviceInfo(s),
      streams.map(streamRow));
  }
  function usageChart(history, key) {
    if (history.length < 2) return null;
    const end = history[history.length - 1].at;
    const points = history.map(function (sample) {
      return (300 - (end - sample.at) / 1000) + "," + (100 - sample[key]);
    });
    const start = 300 - (end - history[0].at) / 1000;
    const line = points.join(" ");
    const chart = svg(3, [
      ["path", { d: "M0 50H300 M0 100H300", stroke: "var(--line)", "stroke-dasharray": "4 3" }],
      ["polygon", { points: start + ",100 " + line + " 300,100", fill: "currentColor", opacity: ".13" }],
      ["polyline", { points: line, stroke: "currentColor", "stroke-width": 2, "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke", fill: "none" }],
    ]);
    chart.setAttribute("viewBox", "0 -3 300 106");
    chart.setAttribute("preserveAspectRatio", "none");
    chart.style.width = "100%";
    return chart;
  }
  function computerPanel(c, services) {
    const gb = function (n) { return (n / 1073741824).toFixed(1); };
    const history = c.history || [];
    function metric(name, key, value, about) {
      return h("div", { class: "mon-metric" },
        h("b", { class: "mon-label" }, name),
        h("strong", { class: "mon-value" + (value >= 90 ? " mon-hot" : "") }, value === null ? "…" : Math.round(value) + "%"),
        usageChart(history, key) || (value !== null ? bar(value, name) : null),
        h("p", { class: "small q" }, about));
    }
    return h("section", { class: "card" },
      h("div", { class: "row" }, h("b", { class: "grow mon-title" }, "Computer"), h("span", { class: "small q" }, "Up " + uptime(c.upMinutes))),
      h("div", { class: "mon-stats" },
        metric("CPU", "cpu", c.cpu, history.length > 1 ? "Peak " + Math.max.apply(null, history.map(function (s) { return s.cpu; })) + "%" : "Measuring…"),
        metric("RAM", "ram", c.memory.used / c.memory.total * 100, gb(c.memory.used) + " / " + gb(c.memory.total) + " GB")),
      history.length > 1 ? h("p", { class: "small q mon-scale" }, "Last 5 minutes · 0–100%") : null,
      services.map(function (s) {
        return h("div", { class: "row mon-service" }, h("i", { class: "light " + s.state }), h("div", { class: "grow" }, h("b", {}, s.name), serviceInfo(s)));
      }));
  }
  function serverBody() {
    const m = V.now;
    if (!m) return h("div", { class: "smon", id: "smon" }, h("section", { class: "card full" }, h("p", {}, V.problem || "Having a look…")));
    const plex = m.services.find(function (s) { return s.id === "plex"; });
    return h("div", { class: "smon", id: "smon" },
      h("p", { class: "small full " + (V.problem ? "warn" : "q") },
        V.problem ? V.problem + " Showing earlier readings. " : "", m.checkedAt ? "Checked " + stamp(m.checkedAt) : "", V.problem ? "" : " · Updates automatically"),
      plex ? plexPanel(plex) : null, h("div", { class: "mon-system" }, computerPanel(m.computer, m.services.filter(function (s) { return s !== plex; }))));
  }
  setInterval(function () { if (S.page === "server" && mayMonitor() && !document.hidden && Date.now() - V.at > 4500) loadMonitor(); }, 1000);

  /** What's wrong on the server, in words. Nothing when all's well. */
  function serverWrong() {
    if (!V.now) return [];
    const c = V.now.computer;
    const stopped = S.state.stopped || [];
    // Something that has never run here may not be installed, so only one that was running and stopped counts.
    return V.now.services.filter(function (s) { return s.state === "trouble" || (s.state === "down" && stopped.indexOf(s.name) >= 0); }).map(function (s) { return s.name + ": " + s.about.toLowerCase(); })
      .concat(V.hot > 1 ? "The computer is flat out" : [], c.memory.used / c.memory.total >= 0.95 ? "Nearly out of memory" : []);
  }
  function notRunning() { return V.now ? V.now.services.filter(function (s) { return s.state === "down"; }).map(function (s) { return s.name; }) : []; }
  function serverLight() { return V.problem || !V.now || notRunning().length ? "unsure" : "up"; }
  /** When nothing has gone wrong. One that was already off when BooBooHome started is still named, so "all good" always means all of it. */
  function serverWord() { const off = notRunning(); return V.problem ? "can't check" : !V.now ? "checking" : off.length ? andList(off) + " not running" : "all good"; }
  function serverWidget() {
    const wrong = serverWrong();
    const c = V.now && V.now.computer;
    return wcard("Server", h("i", { class: "light " + (wrong.length ? "down" : serverLight()) }), [
      wrong.length ? wrong.map(function (w) { return h("p", {}, h("b", {}, w)); }) : h("p", {}, serverWord().replace(/^./, function (x) { return x.toUpperCase(); })),
      c ? h("p", { class: "small q" }, (c.cpu === null ? "" : "CPU " + c.cpu + "%, ") + "RAM " + Math.round(c.memory.used / c.memory.total * 100) + "%") : null, more("See the server", function () { go("server"); })]);
  }
  /** The server in one line, for the kitchen screen's Home: what's running, what's streaming, and how busy the computer is. */
  function serverLine() {
    const m = V.now;
    const wrong = serverWrong();
    const meter = function (name, value) { return value === null ? null : h("span", { class: "smeter" }, h("span", { class: "small" }, name + " ", h("b", {}, Math.round(value) + "%")), bar(value, name)); };
    const plex = m && m.services.filter(function (s) { return s.id === "plex"; })[0];
    const streams = plex && plex.streams ? plex.streams.length : 0;
    return h("section", { class: "card slim row own sline" + (wrong.length ? " alert" : ""), id: "sline" }, button("grow", !m || wrong.length || V.problem
      ? [h("i", { class: "light " + (wrong.length ? "down" : serverLight()) }), h("span", { class: "t" }, "Server"), wrong.length ? h("b", {}, " " + wrong.join(". ")) : h("span", { class: "q" }, " " + serverWord())]
      : [m.services.map(function (s) { return h("span", { class: "sname" }, h("i", { class: "light " + (s.state === "up" ? "up" : "unsure") }), s.name.replace("Tohyee ERP", "Tohyee"), s.id === "plex" && streams ? h("span", { class: "q small" }, " " + streams + " streaming") : s.state !== "up" ? h("span", { class: "q small" }, " off") : null); }),
        meter("CPU", m.computer.cpu), meter("RAM", m.computer.memory.used / m.computer.memory.total * 100)], function () { go("server"); }, { "aria-label": "Server, " + (wrong.join(". ") || serverWord()) }));
  }
  /** When it's on Home, a look every minute, and Home is only drawn again when something has changed for better or worse. */
  async function watchServer() {
    if (V.busy) return;
    const was = JSON.stringify([Boolean(V.now), V.problem, serverWrong()]);
    await loadMonitor();
    V.hot = V.now && V.now.computer.cpu >= 90 ? (V.hot || 0) + 1 : 0;
    if (S.page === "home" && !over.firstChild && !dragging && JSON.stringify([Boolean(V.now), V.problem, serverWrong()]) !== was) return draw();
    const line = document.getElementById("sline");
    if (line) line.parentNode.replaceChild(serverLine(), line);
  }
  setInterval(function () { if (S.page === "home" && S.home && !H.edit && !document.hidden && Date.now() - V.at > 60000 && homeWidgets().some(function (x) { return x.w === "server"; })) watchServer(); }, 1000);

  /* ---- Heat pumps ---- */
  const T = { now: null, at: 0, problem: "" };
  async function loadHeat() {
    const was = JSON.stringify([T.now, T.problem]);
    T.at = Date.now();
    try { T.now = await api("GET", "/api/heat"); T.problem = ""; } catch (e) { note(e); T.problem = e.message; }
    if ((S.page === "heat" || S.page === "home") && !over.firstChild && !T.wait && JSON.stringify([T.now, T.problem]) !== was) draw();
  }
  setInterval(function () { if (S.page === "heat" && !document.hidden && Date.now() - T.at > 30000) loadHeat(); }, 1000);
  function sendHeat(where, body) {
    return doing(async function () { T.now = await api("POST", where, body); T.at = Date.now(); draw(); });
  }
  function heatBody() {
    const now = T.now;
    if (!now) return h("p", { class: "q" }, T.problem || "Asking the hub…");
    const hero = h("div", { class: "art-banner" + (atScreen() ? " slim-art" : "") },
      h("img", { src: "/art/heatpump.webp", alt: "", loading: "lazy" }),
      h("div", { class: "art-cap" }, h("span", { class: "t" }, "Comfort & climate"), now.outside !== null ? h("span", { class: "small" }, now.outside + "° outside" + (S.state.household.place ? " in " + S.state.household.place : "")) : null));
    return h("div", { class: "heat" },
      hero,
      T.problem || now.problem ? h("p", { class: "warn" }, T.problem || now.problem) : null,
      now.pumps.length ? h("div", { class: "pumps" }, now.pumps.map(function (p) { return pumpCard(p, now); })) : h("section", { class: "card" }, h("p", {}, now.problem ? "Nothing to show yet." : "Add your heat pump to the hub in the Tapo app, as an air conditioner. Then it shows here.")),
      h("p", { class: "small q" }, "The hub can't hear back from a heat pump, so this shows what it was last told. The heat pump's own remote still works."));
  }
  function pumpCard(p, now) {
    const s = p.state;
    if (!s) return h("section", { class: "card col" }, bigger(p.name, 1.5), h("p", {}, "Turn it on and off once in the Tapo app, so the hub knows how it works. Then come back."));
    // Several taps on warmer or cooler send once, when the tapping stops.
    const nudge = function (by) {
      return function () {
        const to = Math.min(30, Math.max(16, (T.wait && T.wait.id === p.id ? T.wait.temp : s.temp) + by));
        if (T.wait) clearTimeout(T.wait.timer);
        shown.textContent = to + "°";
        T.wait = { id: p.id, temp: to, timer: setTimeout(async function () {
          T.wait = null;
          try { T.now = await api("POST", "/api/heat", { id: p.id, temp: to }); } catch (e) { note(e); toast(e.message); }
          if (S.page === "heat" && !over.firstChild) draw();
        }, 900) };
      };
    };
    const shown = h("span", { class: "t hot", "aria-live": "polite" }, s.temp + "°");
    const pick = function (label, on, change) { return button("chip", label, sendHeat("/api/heat", Object.assign({ id: p.id }, change)), { "aria-pressed": on ? "true" : "false" }); };
    return h("section", { class: "card col pump" + (s.on ? " is-" + (s.mode || "on") : " is-off") },
      h("div", { class: "row" }, h("div", { class: "grow" }, bigger(p.name, 1.5), h("p", { class: "pstate small" }, h("i", { class: "pdot", "aria-hidden": "true" }), s.on ? "On, " + (s.mode === "cool" ? "cooling" : s.mode === "heat" ? "heating" : "running") : "Off")),
        button(s.on ? "btn2 power" : "btn power", s.on ? "Turn off" : "Turn on", sendHeat("/api/heat", { id: p.id, on: !s.on }))),
      s.on ? h("div", { class: "row temps" }, button("btn2 round", "−", nudge(-1), { "aria-label": "Cooler" }), shown, button("btn2 round", "+", nudge(1), { "aria-label": "Warmer" })) : null,
      s.on ? h("div", { class: "chips" }, pick("Heat", s.mode === "heat", { mode: "heat" }), pick("Cool", s.mode === "cool", { mode: "cool" }), pick("Fan auto", s.fan === "auto", { fan: "auto" }), pick("Fan low", s.fan === "low", { fan: "low" }), pick("Fan high", s.fan === "high", { fan: "high" })) : null,
      h("div", { class: "auto col" },
        h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, "Follow the weather"), h("p", { class: "small q" }, now.outside === null ? (now.town ? "Waiting for the weather" : "Pick your town first, under More") : now.outside + "° outside now")),
          button(p.auto.on ? "btn2" : "btn", p.auto.on ? "Stop" : "Start", sendHeat("/api/heat/auto", { id: p.id, on: !p.auto.on }))),
        h("p", { class: "small" }, ruleWords(p.auto)),
        p.held ? h("p", { class: "small" }, "Changed by hand, so the weather is leaving it alone until " + sayTime(p.auto.from) + ".") : null,
        S.state.me && S.state.me.role === "admin" ? h("div", {}, button("btn2", "Change this", function () { ruleSheet(p); })) : null),
      p.log.length ? h("details", {}, h("summary", {}, "What it's done"), p.log.map(function (x) { return h("p", { class: "small q" }, agoWords(x.at) + ": " + x.words); })) : null);
  }
  function ruleWords(a) {
    const parts = [];
    if (a.heat.on) parts.push("heats to " + a.heat.to + "° when it's " + a.heat.below + "° or colder outside, and goes off at " + (a.heat.below + 2) + "°");
    if (a.cool.on) parts.push("cools to " + a.cool.to + "° when it's " + a.cool.above + "° or hotter, and goes off at " + (a.cool.above - 2) + "°");
    const words = parts.join(". It ");
    return "Between " + sayTime(a.from) + " and " + sayTime(a.until) + " it " + words + ".";
  }
  function ruleSheet(p) {
    const a = p.auto;
    const number = function (value, from, to) { return h("select", {}, Array.from({ length: to - from + 1 }, function (_, i) { return h("option", { value: from + i, selected: from + i === value }, from + i + "°"); })); };
    const heatOn = h("input", { type: "checkbox", checked: a.heat.on });
    const coolOn = h("input", { type: "checkbox", checked: a.cool.on });
    const below = number(a.heat.below, -10, 25), warm = number(a.heat.to, 16, 30), above = number(a.cool.above, 15, 40), cold = number(a.cool.to, 16, 30);
    const from = h("input", { type: "time", value: a.from, required: true }), until = h("input", { type: "time", value: a.until, required: true });
    sheet("Follow the weather", h("p", { class: "q" }, p.name),
      h("section", { class: "card col" }, h("label", { class: "tick link row" }, heatOn, h("span", { class: "grow" }, "Heat when it's cold")), h("div", { class: "pair" }, field("This cold outside", below), field("Heat to", warm))),
      h("section", { class: "card col" }, h("label", { class: "tick link row" }, coolOn, h("span", { class: "grow" }, "Cool when it's hot")), h("div", { class: "pair" }, field("This hot outside", above), field("Cool to", cold))),
      h("div", { class: "pair" }, field("Only from", from), field("Until", until)),
      button("btn wide", "Save and start", doing(async function () {
        T.now = await api("PUT", "/api/heat/rule", { id: p.id, rule: { heat: { on: heatOn.checked, below: +below.value, to: +warm.value }, cool: { on: coolOn.checked, above: +above.value, to: +cold.value }, from: from.value, until: until.value } });
        closeSheet();
        draw();
        toast("Saved.");
      })),
      h("p", { class: "small q" }, "It goes off again 2 degrees the other side, so it doesn't flick on and off. If you change the heat pump yourself, it's left alone until the next day's start."));
  }
  function hubSheet() {
    if (S.state.heat.linked) {
      return void sheet("Tapo hub", h("p", {}, "Linked. Your heat pumps are under Heat pumps."), button("btn wide", "Heat pumps", function () { closeSheet(); go("heat"); }),
        button("btn2 wide", "Unlink", confirming("Tap again to unlink", async function () { await api("DELETE", "/api/heat"); closeSheet(); T.now = null; await load(); })));
    }
    const address = h("input", { type: "text", inputmode: "decimal", required: true, autocomplete: "off", placeholder: "192.168.1.50" });
    const email = h("input", { type: "email", required: true, autocomplete: "off" });
    const password = h("input", { type: "password", required: true, autocomplete: "off" });
    const found = h("p", { class: "small q", "aria-live": "polite" }, "Looking for the hub…");
    sheet("Tapo hub", h("p", {}, "First, in the Tapo app: add the hub, add your heat pump to it as an air conditioner, and turn it on and off once. Then, under Me, Third-Party Services, turn on Third-Party Compatibility."),
      h("form", { class: "col", onsubmit: doing(async function () {
        const r = await api("POST", "/api/heat/link", { address: address.value, email: email.value, password: password.value });
        closeSheet();
        T.now = null;
        await load();
        go("heat");
        toast(r.pumps ? "Linked." : "Linked. No heat pumps on it yet.");
      }) }, found, field("The hub's address", address), field("Tapo email", email), field("Tapo password", password), h("button", { type: "submit", class: "btn wide" }, "Link")),
      h("p", { class: "small q" }, "BooBooHome talks to the hub over your own Wi-Fi. It doesn't keep your password, only a scrambled form of it, locked away."));
    api("POST", "/api/heat/find", {}).then(function (r) {
      const x = r.hubs[0];
      found.textContent = !x ? "Couldn't find it by itself. The address is in the Tapo app, in the hub's settings, under Device Info." : x.ready ? "Found it." : "Found it, but it's only listening to the Tapo app. Turn on Third-Party Compatibility, wait a minute, then link.";
      if (x && !address.value) address.value = x.address;
    }).catch(function (e) { found.textContent = e.message; });
  }

  /* ---- The Eufy cameras ---- */
  const C = { now: null, at: 0, player: null };
  async function loadCameras() { C.at = Date.now(); try { C.now = await api("GET", "/api/cameras"); } catch (e) { note(e); } }
  function camerasOn() { return S.state.cameras.linked; }
  function drawCameras() { if ((S.page === "cameras" || S.page === "home") && !over.firstChild) draw(); }
  function seenWords(at) {
    const d = now();
    const then = new Date(d.getTime() - (Date.now() - at));
    const days = between(then.getFullYear() + "-" + pad(then.getMonth() + 1) + "-" + pad(then.getDate()), today());
    return (days === 0 ? "" : days === 1 ? "yesterday " : DAYS[then.getDay()] + " ") + clockTime(then) + (then.getHours() < 12 ? " am" : " pm");
  }
  function cameraTile(c, small) {
    return button("cam", [h("span", { class: "campic" }, c.picture ? h("img", { src: "/api/cameras/" + c.id + "/picture?v=" + c.picture, alt: "" }) : h("span", { class: "q small" }, small ? "" : "A picture comes when it next sees something"), h("i", { class: "camplay", "aria-hidden": "true" }, "▶")),
      h("span", { class: "row" }, h("b", { class: "grow one" }, c.name), c.battery !== null && !small ? h("span", { class: "q small" }, c.battery + "%") : null), h("span", { class: "q small one" }, c.seen ? c.seen.what + ", " + seenWords(c.seen.at) : "Nothing seen yet")], function () { watchCamera(c); }, { "aria-label": "Watch " + c.name });
  }
  function camerasBody() {
    if (!C.now) { if (Date.now() - C.at > 5000) loadCameras().then(drawCameras); return h("p", { class: "q" }, "Loading…"); }
    return h("div", { class: "col fills" }, C.now.problem ? h("p", { class: "warn" }, C.now.problem) : null, h("div", { class: "cams n" + Math.min(C.now.cameras.length, 3) }, C.now.cameras.map(function (c) { return cameraTile(c); })),
      C.now.cameras.length ? h("p", { class: "small q" }, "Tap one to watch live. The pictures are from the last time each one saw something, so the batteries aren't used up.") : null);
  }
  function camerasWidget(size) {
    if (!C.now) { if (Date.now() - C.at > 5000) loadCameras().then(drawCameras); return wcard("Cameras", null, h("p", { class: "q" }, "Loading…")); }
    const n = size === 6 ? 4 : size === 3 ? 2 : 1;
    // The ones that saw something last come first.
    const list = C.now.cameras.slice().sort(function (a, b) { return (b.seen ? b.seen.at : 0) - (a.seen ? a.seen.at : 0); }).slice(0, n);
    return wcard("Cameras", C.now.cameras.length > n ? more("All " + C.now.cameras.length, function () { go("cameras"); }) : null, list.length ? h("div", { class: "cams small n" + (atScreen() ? list.length : Math.min(2, list.length)) }, list.map(function (c) { return cameraTile(c, true); })) : h("p", { class: "q" }, C.now.problem || "No cameras yet."));
  }
  /** One camera, live, over everything else. It stops the moment it's closed. */
  function watchCamera(c, ring) {
    if (C.player) C.player.stop();
    closeSheet();
    const video = h("video", { muted: true, autoplay: true, playsinline: true, "aria-label": c.name + ", live" });
    video.muted = true;
    const said = h("p", { class: "camsaid", role: "status" }, "Waking the camera…");
    const sound = button("btn2", "Sound on", function () { video.muted = !video.muted; sound.textContent = video.muted ? "Sound on" : "Sound off"; });
    const retry = button("btn", "Try again", function () { begin(); });
    const close = function () { if (C.player) C.player.stop(); C.player = null; document.removeEventListener("keydown", esc); if (box.parentNode) box.parentNode.removeChild(box); };
    const esc = function (e) { if (e.key === "Escape") close(); };
    const box = h("div", { class: "camwatch", role: "dialog", "aria-label": c.name }, c.picture ? h("img", { class: "camwas", src: "/api/cameras/" + c.id + "/picture?v=" + c.picture, alt: "" }) : null, video, said,
      h("div", { class: "camtop row" }, h("div", { class: "grow" }, ring ? h("p", {}, "Someone's at the door") : null, bigger(c.name, 1.6)), sound, button("btn", "Close", close)), h("div", { class: "camtry" }, retry));
    const begin = function () {
      if (C.player) C.player.stop();
      retry.hidden = true;
      said.textContent = "Waking the camera…";
      said.hidden = false;
      C.player = playCamera(video, "/api/cameras/" + c.id + "/live", function () { said.hidden = true; box.classList.add("going"); }, function (words) { said.textContent = words; said.hidden = false; retry.hidden = false; });
    };
    document.body.appendChild(box);
    document.addEventListener("keydown", esc);
    begin();
  }
  /** Plays video as it arrives, staying close to now. going: once it's showing; done: with words, when it ends. */
  function playCamera(video, address, going, done) {
    const Source = window.ManagedMediaSource || window.MediaSource;
    let stopped = false;
    let url = "";
    const cancel = window.AbortController ? new AbortController() : null;
    const stop = function () { stopped = true; if (cancel) cancel.abort(); try { video.removeAttribute("src"); video.load(); } catch (e) { /* already gone */ } if (url) URL.revokeObjectURL(url); };
    const end = function (words) { if (!stopped) { stop(); done(words); } };
    if (!Source || !cancel) { setTimeout(function () { end("Live video needs a newer phone or browser. The last picture still shows."); }, 0); return { stop: stop }; }
    fetch(address, { credentials: "same-origin", signal: cancel.signal }).then(async function (r) {
      if (!r.ok) return end((await r.json().catch(function () { return {}; })).error || "That camera didn't answer.");
      const type = r.headers.get("content-type");
      if (!Source.isTypeSupported(type)) return end(/hvc1/.test(type) ? "This screen can't play this camera's kind of video (H.265). Try it on a phone." : "This screen can't play this camera's kind of video.");
      const source = new Source();
      if (window.ManagedMediaSource) video.disableRemotePlayback = true;
      url = URL.createObjectURL(source);
      video.src = url;
      await new Promise(function (ok) { source.addEventListener("sourceopen", ok, { once: true }); });
      if (stopped) return;
      const buffer = source.addSourceBuffer(type);
      const settle = function () { return new Promise(function (ok, no) { const yes = function () { buffer.removeEventListener("updateend", yes); buffer.removeEventListener("error", bad); ok(); }; const bad = function () { buffer.removeEventListener("updateend", yes); buffer.removeEventListener("error", bad); no(new Error("video")); }; buffer.addEventListener("updateend", yes); buffer.addEventListener("error", bad); }); };
      const reader = r.body.getReader();
      let shown = false;
      for (;;) {
        const part = await reader.read();
        if (stopped) return;
        if (part.done) break;
        buffer.appendBuffer(part.value);
        await settle();
        if (stopped) return;
        if (buffer.buffered.length) {
          const last = buffer.buffered.length - 1;
          const newest = buffer.buffered.end(last);
          if (video.currentTime < buffer.buffered.start(last) || newest - video.currentTime > 8) video.currentTime = Math.max(buffer.buffered.start(last), newest - 1);
          if (!shown) { shown = true; const p = video.play(); if (p) p.catch(function () { /* it's muted, so this is only while it's being closed */ }); going(); }
          if (newest - buffer.buffered.start(0) > 60) { buffer.remove(0, newest - 30); await settle(); }
        }
      }
      end("It's stopped, to save the camera's battery.");
    }).catch(function () { end("The video stopped. Try again."); });
    return { stop: stop };
  }
  function eufySheet() {
    if (camerasOn()) {
      const box = h("div", { class: "col" }, h("p", { class: "q" }, "Loading…"));
      sheet("Eufy cameras", box);
      loadCameras().then(function () { clear(box); put(box, [C.now.problem ? h("p", { class: "warn" }, C.now.problem) : h("p", {}, plural(C.now.cameras.length, "camera") + " linked: " + andList(C.now.cameras.map(function (c) { return c.name; })) + "."), button("btn2 wide", "Sign in again", form), button("btn2 wide", "Unlink", confirming("Tap again to unlink", async function () { await api("DELETE", "/api/cameras/link"); C.now = null; closeSheet(); }))]); });
      return;
    }
    form();
    function form() {
      const email = h("input", { type: "email", maxlength: 200, required: true, autocomplete: "off" });
      const password = h("input", { type: "password", maxlength: 200, required: true, autocomplete: "off" });
      sheet("Eufy cameras", h("p", {}, "Best with a second Eufy account just for this:"), h("ol", { class: "steps" }, h("li", {}, "In the Eufy app, share your home with another email of yours, and accept it there."), h("li", {}, "Sign in here with that one.")), h("form", { class: "col", onsubmit: doing(async function () { next(await api("POST", "/api/cameras/link", { email: email.value, password: password.value, country: "NZ" })); }) }, field("Eufy email", email), field("Eufy password", password), h("button", { type: "submit", class: "btn wide" }, "Link the cameras")), h("p", { class: "small q" }, "It's kept locked on your server and only sent to Eufy. This isn't an official Eufy feature, so Eufy can change things and break it."));
    }
    function next(r) {
      if (r.linked) { C.now = null; loadCameras(); closeSheet(); toast(r.problem || plural(r.cameras, "camera") + " linked. To see them on Home, tap Change there."); return; }
      const answer = h("input", { type: "text", maxlength: 20, required: true, autocomplete: "one-time-code", inputmode: r.captcha ? "text" : "numeric" });
      sheet("Eufy cameras", h("form", { class: "col", onsubmit: doing(async function () { next(await api("POST", "/api/cameras/answer", { kind: r.captcha ? "captcha" : "code", answer: answer.value })); }) }, r.captcha ? [r.wrong ? h("p", { class: "warn" }, "Not quite. Here's a new one.") : null, h("img", { src: r.captcha, alt: "Letters to copy", class: "captcha" }), field("Type the letters you see", answer)] : field("Eufy sent a code by " + r.how, answer), h("button", { type: "submit", class: "btn wide" }, "Carry on")));
      answer.focus();
    }
  }

  /* ---- Home: everything at a glance. The same widgets on the kitchen screen and on phones, in the order the family put them. ---- */
  const H = { trim: 0, edit: false, tab: "todo", week: "", saving: false };
  async function loadHome() { try { S.home = await api("GET", "/api/home"); } catch (e) { note(e); } }
  /** Sends a change, then shows how things are now. */
  async function change(method, where, body) {
    const r = await api(method, where, body);
    await loadHome();
    drawHome();
    return r;
  }
  function drawHome() {
    if (S.page === "lists") return drawLists();
    if (["home", "meals", "week", "fridge"].indexOf(S.page) >= 0) draw();
  }
  const WIDGETS = {
    weather: ["House and weather", function () { return houseWeatherTile(); }], week: ["The week", weekWidget], dinner: ["Dinner", dinnerWidget], fridge: ["Use soon", fridgeWidget], todo: ["To do", todoWidget],
    groceries: ["Groceries", groceryWidget], house: ["Due around the house", houseWidget], habits: ["Habits", habitWidget], photo: ["Photos", photoWidget], music: ["Music", musicWidget],
    heat: ["Heat pumps", heatWidget], business: ["Glimmers", businessWidget], ahead: ["Coming up", aheadWidget], cameras: ["Cameras", camerasWidget], server: ["Server", serverWidget],
  };
  const widgetName = function (w) { return w === "business" ? shortName(businessName()) : WIDGETS[w][0]; };
  function widgetReady(w) {
    if (!WIDGETS[w] || !WIDGETS[w][1]) return false;
    if (w === "music") return musicOn();
    if (w === "heat") return S.state.heat.linked;
    if (w === "business") return hasBusiness();
    if (w === "cameras") return camerasOn();
    if (w === "server") return mayMonitor();
    return true;
  }
  /** Music is on Home only while something plays (on the kitchen screen it's one line otherwise), and for two minutes after, so a pause can be undone. */
  function musicShows() {
    if ((M.now || []).some(function (g) { return g.playing; })) { M.heard = Date.now(); return true; }
    const left = 120000 - (Date.now() - (M.heard || 0));
    if (left <= 0 || left > 120000) return false;
    clearTimeout(M.gone);
    M.gone = setTimeout(function () { if (S.page === "home" && !over.firstChild) draw(); }, left + 50);
    return true;
  }
  function homeWidgets() { return (S.home ? S.home.layout : []).filter(function (x) { return widgetReady(x.w) && (x.w !== "music" || H.edit || atScreen() || musicShows()); }); }
  /** Puts widgets in rows that always fill the width, so there's never a gap. */
  function homeRows(list, all, across, sizeOf, cls) {
    const rows = [];
    let row = null;
    let used = 0;
    list.forEach(function (x) {
      const size = sizeOf(x);
      if (!row || used + size > across) { row = []; rows.push(row); used = 0; }
      row.push(h("div", { class: "w w" + size + " w-" + x.w, "data-w": x.w }, H.edit ? editBar(x, all.indexOf(x), all) : null, WIDGETS[x.w][1](size)));
      used += size;
    });
    const has = function (r, w) { return r.some(function (n) { return n.getAttribute("data-w") === w; }); };
    return h("div", { class: "hrows " + (cls || "") }, rows.map(function (r) { return h("div", { class: "hrow" + (has(r, "weather") ? " house" : has(r, "week") ? " week" : has(r, "photo") ? " photo" : "") }, r); }));
  }
  /** On the kitchen screen, one with nothing in it is a single line, so what has something gets the room. */
  function quiet(w) {
    if (!atScreen() || H.edit) return null;
    const line = function (title, page, tab, right) { return h("section", { class: "card slim row" }, button("grow", [h("span", { class: "t" }, title), h("span", { class: "q" }, " none")], function () { if (tab) H.tab = tab; go(page); }), right); };
    const plus = function (label, open) { return button("plus", "+", open, { "aria-label": label }); };
    if (w === "todo" && !openTodos("todo").length && !dueSoon().length) return line("To do", "lists", "todo", plus("Add a to-do", function () { todoSheet(null, { kind: "todo" }); }));
    if (w === "groceries" && !S.home.groceries.some(function (g) { return !g.done; })) return line("Groceries", "lists", "groceries", plus("Add groceries", function () { grocerySheet(); }));
    if (w === "fridge" && !useFirst().length) return line("Use soon", "fridge", null, plus("Put something in the fridge", function () { stockAddSheet(); }));
    if (w === "house" && !openTodos("house").length) return line("Around the house", "lists", "house", plus("Add something that's due", function () { todoSheet(null, { kind: "house" }); }));
    if (w === "habits" && !S.home.habits.length) return line("Habits", "lists", "habits", plus("Add a habit", function () { habitSheet(null); }));
    if (w === "server") return serverLine();
    if (w === "music" && !musicShows()) return h("section", { class: "card slim row own" }, h("span", { class: "t" }, "Music"), sourceKeys(openSource));
    const d = dinnerDay();
    if (w === "dinner" && !planned(d, "dinner")) return h("section", { class: "card slim row" }, h("span", { class: "t grow" }, "Dinner"), button("btn2", "Pick", function () { pickMeal(d, "dinner"); }));
    return null;
  }
  /** What's on Home, in rows: the week, then a line for each empty one, then the rest. */
  function homeStack(list, all, sizeOf) {
    const slim = [];
    const first = [];
    const rest = [];
    list.forEach(function (x) { const q = quiet(x.w); if (q) slim.push(q); else (x.w === "weather" || x.w === "week" ? first : rest).push(x); });
    // Nothing is empty: just the family's own order.
    if (!slim.length) {
      const box = homeRows(list, all, 6, sizeOf);
      // A photo left on a row of its own would be a thin strip, so it goes in beside the ones above it.
      const last = box.lastChild;
      const above = last && last.previousSibling;
      if (atScreen() && window.innerHeight >= window.innerWidth && !H.edit && last.className === "hrow photo" && last.childNodes.length === 1 && above && above.className === "hrow" && above.childNodes.length < 4) { above.appendChild(last.firstChild); above.className = "hrow four"; box.removeChild(last); }
      return [box];
    }
    // Something wrong gets a line to itself, first.
    const lines = slim.filter(function (n) { return n.classList.contains("alert"); }).map(function (n) { slim.splice(slim.indexOf(n), 1); return h("div", { class: "hrow slims" }, n); });
    const own = slim.filter(function (n) { return n.classList.contains("own"); });
    own.forEach(function (n) { slim.splice(slim.indexOf(n), 1); });
    const most = slim.length === 4 ? (window.innerWidth > window.innerHeight ? 2 : 4) : 3;
    while (slim.length) lines.push(h("div", { class: "hrow slims" }, slim.splice(0, most)));
    own.forEach(function (n) { lines.push(h("div", { class: "hrow slims" }, n)); });
    const box = homeRows(first, all, 6, sizeOf);
    lines.forEach(function (l) { box.appendChild(l); });
    [].slice.call(homeRows(rest, all, 6, sizeOf).childNodes).forEach(function (n) { box.appendChild(n); });
    return [box];
  }
  const UNDER_HOUSE = ["music", "heat", "cameras", "photo"];
  /** On a wide screen the house is always on the left, with up to two of what's playing, switched on or watched under it; everything else is beside it, in the family's order. */
  function homeBody() {
    if (!S.home) return h("p", { class: "q" }, "Loading…");
    const all = homeWidgets();
    const wide = atScreen() && window.innerWidth > window.innerHeight;
    const own = function (x) { return x.w === "weather" ? 6 : x.size; };
    const house = all.filter(function (x) { return x.w === "weather"; });
    const under = wide && house.length ? all.filter(function (x) { return UNDER_HOUSE.indexOf(x.w) >= 0 && (x.w !== "music" || H.edit || musicShows()); }).sort(function (a, b) { return UNDER_HOUSE.indexOf(a.w) - UNDER_HOUSE.indexOf(b.w); }).slice(0, 2) : [];
    // A crowded screen goes without a photo first (and, on a wide one, dinner, which is in the week as well), then whichever of these didn't fit under the house.
    const list = all.filter(function (x) { return under.indexOf(x) >= 0 || H.edit || !atScreen() || ((H.trim < 3 || (x.w !== "photo" && !(under.length && UNDER_HOUSE.indexOf(x.w) >= 0))) && !(wide && H.trim > 0 && (x.w === "dinner" || (x.w === "photo" && under.length)))); });
    if (!wide || !house.length) return h("div", { class: "hhome" + (H.edit ? " editing" : "") }, homeStack(list, all, own), H.edit ? homeTray() : null);
    const left = house.concat(under);
    const right = list.filter(function (x) { return left.indexOf(x) < 0; });
    return h("div", { class: "hhome beside" + (H.edit ? " editing" : "") },
      homeRows(left, all, 6, function (x) { return x.w === "weather" || under.length === 1 ? 6 : 3; }, "hleft"),
      h("div", { class: "hright" }, homeStack(right, all, own), H.edit ? homeTray() : null));
  }
  /* Changing what's on Home: move, resize, take off, put back. */
  async function saveLayout(list) {
    // Ones that aren't showing (nothing linked yet) keep their place at the end.
    const hidden = S.home.layout.filter(function (x) { return !widgetReady(x.w); });
    S.home.layout = list.concat(hidden);
    draw();
    try { await api("PUT", "/api/home/layout", { layout: S.home.layout }); } catch (e) { toast(e.message); await loadHome(); draw(); }
  }
  function editBar(x, i, list) {
    const move = function (n) { return function () { const l = list.slice(); l.splice(i + n, 0, l.splice(i, 1)[0]); saveLayout(l); }; };
    const size = function () { const l = list.slice(); l[i] = { w: x.w, size: { 2: 3, 3: 6, 6: 2 }[x.size] }; saveLayout(l); };
    const grip = h("div", { class: "ebar row" }, h("b", { class: "grow one small" }, "⠿ " + widgetName(x.w)), i ? button("ebtn", atScreen() ? "‹" : "↑", move(-1), { "aria-label": "Move " + widgetName(x.w) + " earlier" }) : null, i < list.length - 1 ? button("ebtn", atScreen() ? "›" : "↓", move(1), { "aria-label": "Move " + widgetName(x.w) + " later" }) : null,
      atScreen() && x.w !== "weather" ? button("ebtn", "⤢", size, { "aria-label": "Change the size" }) : null, button("ebtn", "✕", function () { saveLayout(list.filter(function (y) { return y !== x; })); }, { "aria-label": "Take " + widgetName(x.w) + " off" }));
    dragTo(grip, { label: widgetName(x.w), zones: "[data-w]", drop: function (zone) {
      const l = list.filter(function (y) { return y !== x; });
      const at = list.findIndex(function (y) { return y.w === zone.getAttribute("data-w"); });
      l.splice(at, 0, x);
      saveLayout(l);
    } });
    return grip;
  }
  function homeTray() {
    const on = homeWidgets().map(function (x) { return x.w; });
    const off = Object.keys(WIDGETS).filter(function (w) { return widgetReady(w) && on.indexOf(w) < 0; });
    return h("section", { class: "card col" }, h("p", {}, h("b", {}, off.length ? "Tap to put on Home" : "Everything's on Home")), off.length ? h("div", { class: "chips" }, off.map(function (w) { return button("chip", "+ " + widgetName(w), function () { saveLayout(homeWidgets().concat({ w: w, size: w === "week" ? 6 : 3 })); }); })) : null);
  }
  /** Starts with long lists and shortens them a little at a time until everything on Home fits on the screen at once. */
  function fitHome() {
    if (!atScreen() || S.page !== "home" || H.edit) return;
    const swap = function () { const old = document.querySelector(".hhome"); if (old) old.parentNode.replaceChild(homeBody(), old); return Boolean(old); };
    const over_ = function () { return [].some.call(document.querySelectorAll(".hhome,.hleft,.hright"), function (n) { return n.scrollHeight > n.clientHeight + 3; }); };
    for (H.trim = -2; H.trim <= 3; H.trim += 1) if (!swap() || !over_()) return;
    // Too much to fit even then: it scrolls, with the lists at a useful length.
    H.trim = window.innerWidth > window.innerHeight ? 3 : 2;
    swap();
  }
  function editButton() { return button(H.edit ? "btn" : "btn2", H.edit ? "Done" : "Change", function () { H.edit = !H.edit; draw(); }); }

  /**
   * Press, then drag. With a finger there's a short hold first, so lists still scroll.
   * zones: what it can be dropped on; drop: what to do with the one it landed on.
   */
  function dragTo(node, o) {
    node.addEventListener("pointerdown", function (down) {
      if (down.button || dragging || (down.target.closest && down.target.closest(".tickbox,.ebtn,.plus"))) return;
      const touch = down.pointerType !== "mouse";
      let ghost = null, zone = null, ready = !touch;
      const lift = function (e) {
        dragging = { any: true };
        node.dragged = true;
        ghost = h("div", { class: "ghost card" }, o.label);
        document.body.appendChild(ghost);
        node.classList.add("lifted");
        place(e);
      };
      const place = function (e) { ghost.style.left = e.clientX - ghost.offsetWidth / 2 + "px"; ghost.style.top = e.clientY - ghost.offsetHeight - 6 + "px"; };
      const wait = touch ? setTimeout(function () { ready = true; if (navigator.vibrate) try { navigator.vibrate(10); } catch (n) { /* no buzz */ } lift(down); }, 260) : null;
      const still = function (e) { if (ghost && e.cancelable) e.preventDefault(); };
      const move = function (e) {
        if (e.pointerId !== down.pointerId) return;
        const far = Math.abs(e.clientX - down.clientX) + Math.abs(e.clientY - down.clientY);
        if (!ready) { if (far > 10) end(e); return; }
        if (!ghost) { if (far < 8) return; lift(e); }
        place(e);
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const next = under && under.closest ? under.closest(o.zones) : null;
        if (next !== zone) { if (zone) zone.classList.remove("over"); zone = next; if (zone) zone.classList.add("over"); }
      };
      const end = function (e) {
        clearTimeout(wait);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        document.removeEventListener("touchmove", still);
        if (!ghost) return;
        document.body.removeChild(ghost);
        node.classList.remove("lifted");
        if (zone) zone.classList.remove("over");
        dragging = null;
        setTimeout(function () { node.dragged = false; }, 60);
        if (e.type === "pointerup" && zone) o.drop(zone); else draw();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      document.addEventListener("touchmove", still, { passive: false });
    });
    // A drag that ends on itself isn't a tap.
    node.addEventListener("click", function (e) { if (node.dragged) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    return node;
  }

  /* The widgets */
  function wcard(title, right, body, cls) { return h("section", { class: "card wcard " + (cls || "") }, title ? h("div", { class: "row whead" }, typeof title === "string" ? h("h2", { class: "t grow" }, title) : title, right) : null, body); }
  function more(label, go_) { return button("wmore", label || "Open", go_); }
  function weatherSheet() {
    const w = S.weather;
    sheet("Weather", h("p", {}, w.now.words + ", " + w.now.temp + "° in " + w.place),
      w.ahead.length ? h("section", { class: "card" }, h("div", { class: "hours" }, w.ahead.map(function (x) { return h("div", {}, h("p", { class: "q" }, ((x.hour + 11) % 12) + 1 + (x.hour < 12 ? " am" : " pm")), h("p", {}, h("b", {}, x.temp + "°")), h("p", { class: "q" }, x.chance >= 30 ? x.chance + "%" : " ")); }))) : null,
      h("section", { class: "card" }, w.days.map(function (d) { return h("div", { class: "trow row" }, h("b", { class: "grow" }, daysWords(d.date).replace(/^./, function (c) { return c.toUpperCase(); })), d.chance >= 30 ? h("span", { class: "q small" }, d.chance + "% rain") : null, skyPicture(d.sky, 1.8), h("span", { class: "wtemps" }, h("b", {}, d.max + "°"), h("span", { class: "q" }, " " + d.min + "°"))); })));
  }
  /** What to put out or do tonight for tomorrow, from the things due around the house. */
  function dueSoon() { const t = today(); const late = now().getHours() >= 14; return (S.home ? S.home.todos : []).filter(function (x) { return x.kind === "house" && !x.done && x.due && (x.due <= t || (late && x.due === addDays(t, 1))); }); }
  function weekWidget() {
    const t = today();
    const wide = atScreen();
    if (!wide) return h("div", { class: "col" }, dayList(S.near, [t, addDays(t, 1)], { words: true }));
    const days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(t, i); });
    return wcard("The next 7 days", button("btn2", "Full calendar", function () { go("week"); }), h("div", { class: "days" }, days.map(function (d, i) {
      const day = parse(d);
      return h("div", { class: "kday" + (i ? "" : " on"), "data-drop": d }, button("n", [day.getDate(), h("span", {}, DAYS[day.getDay()])], function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }),
        h("div", { class: "kevents" }, eventsOn(S.near, d).map(function (e) { return eventButton(e, d, { drag: true, tohyeeTone: true }); }), dueOn(d).map(dueLine), jobsLine(jobsOn(S.near, d))), dinnerCell(d));
    })));
  }
  function dueOn(d) { return (S.home ? S.home.todos : []).filter(function (x) { return !x.done && x.due === d; }); }
  function dueLine(x) {
    const p = person(x.person);
    return dragTo(button("dueline small" + (p ? " c" + p.colour : ""), [h("i", { class: x.kind === "house" ? "hmark" : "tmark" }), x.title], function () { todoSheet(x); }), { label: x.title, zones: "[data-drop]", drop: function (z) { change("PATCH", "/api/todos/" + x.id, { due: z.getAttribute("data-drop").split("|")[0] }).catch(function (e) { toast(e.message); }); } });
  }
  function dinnerCell(d) {
    const p = planned(d, "dinner");
    const c = button("dinner" + (p ? "" : " none"), [h("span", { class: "small q" }, "Dinner"), h("span", {}, p ? mealName(p) : "+")], function () { if (p) dinnerSheet(d, "dinner"); else pickMeal(d, "dinner"); }, { "data-plan": d + "|dinner", "aria-label": "Dinner " + sayDay(d) + (p ? ", " + mealName(p) : "") });
    return p ? dragTo(c, { label: mealName(p), zones: "[data-plan]", drop: function (z) { moveMeal(d, "dinner", z); } }) : c;
  }
  function planned(d, slot) { return (S.home ? S.home.plan : []).filter(function (p) { return p.date === d && p.slot === slot; })[0] || null; }
  function mealOf(id) { return (S.home ? S.home.meals : []).filter(function (m) { return m.id === id; })[0] || null; }
  function mealName(p) { const m = p.meal && mealOf(p.meal); return m ? m.name : p.words || ""; }
  function mealPhoto(m, cls) { return m && m.picture ? h("img", { src: "/api/meals/" + m.id + "/picture?v=" + m.picture, alt: "", loading: "lazy", class: cls || "", draggable: "false" }) : null; }
  function dinnerDay() { return addDays(today(), now().getHours() >= 20 ? 1 : 0); }
  function dinnerWidget(size) {
    const d = dinnerDay();
    const tomorrow = d !== today();
    const p = planned(d, "dinner");
    const m = p && p.meal ? mealOf(p.meal) : null;
    const head = h("p", { class: "q grow" }, tomorrow ? "Dinner tomorrow" : "Dinner tonight");
    if (!p) {
      const ideas = S.home.meals.slice(0, size === 2 ? 2 : 3);
      return wcard(head, null, [bigger("What's for dinner?", 1.5), h("div", { class: "chips" }, ideas.map(function (x) { return button("chip", x.name, doing(function () { return change("POST", "/api/plan", { date: d, slot: "dinner", meal: x.id }); })); }), button("chip tint", ideas.length ? "Something else" : "Pick a meal", function () { pickMeal(d, "dinner"); }))]);
    }
    const ahead = m && m.ahead.length ? "Can be made ahead: " + m.ahead[0] : "";
    const pic = mealPhoto(m);
    return h("section", { class: "card wcard dinnercard" + (pic ? " haspic" : "") }, pic, h("div", { class: "col" }, h("div", { class: "row" }, head), bigger(mealName(p), 1.7), m && m.minutes ? h("p", { class: "q mins" }, minutesWords(m.minutes)) : null, ahead && size !== 2 ? h("p", { class: "small q one" }, ahead) : null,
      h("div", { class: "row" }, m ? button("btn2", "Recipe", function () { mealSheet(m); }) : null, button("btn2", "Too tired?", function () { tiredSheet(d); }))));
  }
  function minutesWords(n) { return n < 60 ? n + " minutes" : Math.floor(n / 60) + (n < 120 ? " hour" : " hours") + (n % 60 ? " " + n % 60 + " min" : ""); }
  function daysWords(d) {
    const n = between(today(), d);
    return n < -1 ? "from " + DAYS[parse(d).getDay()] + " " + parse(d).getDate() : n === -1 ? "from yesterday" : n === 0 ? "today" : n === 1 ? "tomorrow" : n < 7 ? DAYS[parse(d).getDay()] : parse(d).getDate() + " " + MONTHS[parse(d).getMonth()].slice(0, 3);
  }
  function tickRow(x, o) {
    const p = person(x.person);
    const tick = button("tickbox" + (x.done ? " on" : ""), x.done ? "✓" : "", doing(function () { return tickTodo(x); }), { "aria-label": (x.done ? "Not done: " : "Done: ") + x.title, "aria-pressed": String(x.done) });
    const line = h("div", { class: "trow row" + (x.done ? " done" : "") }, tick, button("grow tname", [x.title, x.mine ? h("span", { class: "small q" }, x.due && o && o.when ? " just me," : " just me") : null, x.due && o && o.when ? h("span", { class: "small q" }, " " + daysWords(x.due)) : null], function () { todoSheet(x); }), p ? h("span", { class: "c" + p.colour, title: p.name }, h("i", { class: "dot" })) : null);
    if (!x.done && atScreen()) dragTo(line, { label: x.title, zones: "[data-drop]", drop: function (z) { change("PATCH", "/api/todos/" + x.id, { due: z.getAttribute("data-drop").split("|")[0] }).catch(function (e) { toast(e.message); }); } });
    return line;
  }
  async function tickTodo(x) {
    const r = await change("POST", "/api/todos/" + x.id + "/tick", { done: !x.done });
    if (r.undo) toastUndo(x.title + " is back on " + daysWords(r.todo.due) + ".", function () { return change("PATCH", "/api/todos/" + x.id, r.undo); });
  }
  function toastUndo(words, undo) {
    toast(words);
    toastBox.appendChild(button("undo", "Undo", doing(async function () { toastBox.className = ""; await undo(); })));
    toastBox.className = "on tap";
  }
  function openTodos(kind) { return S.home.todos.filter(function (x) { return x.kind === kind && !x.done; }); }
  function todoWidget(size) {
    const all = S.home.todos.filter(function (x) { return x.kind === "todo"; });
    const list = all.slice(0, atScreen() ? (size === 6 ? 8 : size === 3 ? 6 : 5) - H.trim : 5);
    const left = openTodos("todo").length;
    const due = atScreen() && !homeWidgets().some(function (x) { return x.w === "house"; }) ? dueSoon().slice(0, H.trim > 2 ? 0 : H.trim > 1 ? 1 : 2) : [];
    return wcard("To do", button("plus", "+", function () { todoSheet(null, { kind: "todo" }); }, { "aria-label": "Add a to-do" }), [
      list.length ? list.map(function (x) { return tickRow(x, { when: true }); }) : due.length ? null : h("p", { class: "q" }, "Nothing on the list. Enjoy it."),
      due.length ? [h("p", { class: "small q hsub" }, "Around the house"), due.map(function (x) { return tickRow(x, { when: true }); })] : null,
      left > list.length ? more((left - list.length) + " more", function () { H.tab = "todo"; go("lists"); }) : null], size === 6 ? "cols" : "");
  }
  function groceryWidget(size) {
    const left = S.home.groceries.filter(function (g) { return !g.done; });
    const n = atScreen() ? 5 - H.trim : 5;
    return wcard("Groceries", button("plus", "+", function () { grocerySheet(); }, { "aria-label": "Add groceries" }), [
      left.length ? h("div", {}, left.slice(0, n).map(groceryRow)) : h("p", { class: "q" }, "Nothing to get."),
      left.length ? more(left.length > n ? "All " + left.length : "Open the list", function () { H.tab = "groceries"; go("lists"); }) : null]);
  }
  function groceryRow(g) {
    return h("div", { class: "trow row" + (g.done ? " done" : "") }, button("tickbox" + (g.done ? " on" : ""), g.done ? "✓" : "", doing(function () { return change("PATCH", "/api/groceries/" + g.id, { done: !g.done }); }), { "aria-label": (g.done ? "Still to get: " : "Got: ") + g.name, "aria-pressed": String(g.done) }),
      button("grow tname", [g.name, g.amount ? h("span", { class: "small q" }, " " + g.amount) : null], function () { oneGrocery(g); }));
  }
  function houseWidget(size) {
    const list = openTodos("house").slice(0, size === 6 ? 6 : atScreen() ? 4 - Math.min(H.trim, 2) : 4);
    return wcard("Around the house", button("plus", "+", function () { todoSheet(null, { kind: "house" }); }, { "aria-label": "Add something that's due" }), list.length ? h("div", { class: size === 6 ? "duegrid" : "" }, list.map(dueRow)) : [h("p", { class: "q" }, "Bins, bills, the car rego, gardening. Add one and it shows here before it's due.")]);
  }
  function dueRow(x) {
    const n = between(today(), x.due);
    return h("div", { class: "due row" }, button("row grow", [h("span", { class: "duebig" + (n <= 1 ? " now" : "") }, n <= 0 ? "Now" : String(n), n > 0 ? h("span", { class: "small" }, n === 1 ? "day" : "days") : null), h("span", { class: "grow" }, x.title, h("span", { class: "small q" }, h("br"), sayDay(x.due).replace(/^Today$/, "Due today")))], function () { todoSheet(x); }), button("tickbox", "", doing(function () { return tickTodo(x); }), { "aria-label": "Done: " + x.title }));
  }
  function habitWidget(size) {
    const list = S.home.habits.slice(0, size === 6 ? 8 : 5 - H.trim);
    return wcard("Today's habits", button("plus", "+", function () { habitSheet(null); }, { "aria-label": "Add a habit" }), [list.length ? list.map(habitRow) : h("p", { class: "q" }, "Something small to do most days. Blank days are fine."),
      S.home.habits.length > list.length ? more("All of them", function () { H.tab = "habits"; go("lists"); }) : null], size === 6 ? "cols" : "");
  }
  function habitRow(x) {
    const t = today();
    const on = x.days.indexOf(t) >= 0;
    const p = person(x.person);
    return h("div", { class: "trow row " + (p ? "c" + p.colour : "") }, button("tickbox" + (on ? " on" : ""), on ? "✓" : "", doing(function () { return change("POST", "/api/habits/" + x.id + "/tick", { date: t, done: !on }); }), { "aria-label": x.name + (on ? ", done today" : ", not yet"), "aria-pressed": String(on) }), button("grow tname", x.name, function () { habitSheet(x); }),
      h("span", { class: "hdots", "aria-hidden": "true" }, [6, 5, 4, 3, 2, 1, 0].map(function (n) { return h("i", { class: x.days.indexOf(addDays(t, -n)) >= 0 ? "on" : "" }); })));
  }
  function photoWidget() {
    const first = currentPhoto();
    if (!first) return h("section", { class: "card kphoto wcard" }, h("p", { class: "q" }, "Photos you pick for the frame show here."), coverButton("Photos"));
    const box = h("section", { class: "card kphoto wcard", id: "hphoto" }, smallPhoto(first));
    box.appendChild(atScreen() ? coverButton("Show photos full screen") : null || h("span"));
    return box;
  }
  function musicWidget() {
    const g = (M.now || []).filter(function (x) { return x.playing; })[0] || (M.now || []).filter(function (x) { return x.title; })[0];
    return h("section", { class: "card wcard col musicw" }, g && g.title ? [button("row grow", [cover(g.art, "w5"), h("div", { class: "grow" }, h("p", { class: "q small" }, g.playing ? "Playing" : "Paused"), h("p", { class: "one" }, h("b", {}, g.title)), h("p", { class: "q small one" }, [g.artist, roomNames(g)].filter(Boolean).join(" · ")))], function () { go("music"); }, { "aria-label": "Open music" }), h("div", { class: "row mid" }, playKeys(g))]
      : [h("h2", { class: "t" }, "Music"), M.problem ? h("p", { class: "q" }, M.problem) : null, sourceKeys(openSource)]);
  }
  function heatWidget() {
    if (!T.now && Date.now() - T.at > 5000) loadHeat();
    const now_ = T.now;
    return wcard("Heat pumps", now_ && now_.outside !== null && now_.outside !== undefined ? h("span", { class: "q" }, now_.outside + "° outside") : null, !now_ ? h("p", { class: "q" }, T.problem || "Asking the hub…") : now_.pumps.length ? now_.pumps.map(function (p) {
      const s = p.state;
      return h("div", { class: "trow row" }, button("grow tname", [p.name, h("span", { class: "small q" }, h("br"), !s ? "Not ready yet" : (s.on ? (s.mode === "cool" ? "Cooling" : "Heating") + " to " + s.temp + "°" : "Off") + (p.auto.on ? ", following the weather" : ""))], function () { go("heat"); }), s ? button(s.on ? "btn" : "btn2", s.on ? "On" : "Off", sendHeat("/api/heat", { id: p.id, on: !s.on }), { "aria-label": p.name + (s.on ? ", turn off" : ", turn on") }) : null);
    }) : h("p", { class: "q" }, now_.problem || "Add a heat pump to the hub in the Tapo app."));
  }
  function businessWidget() {
    if (S.state.reports.picked && !S.reports && !S.reportsAt) { S.reportsAt = Date.now(); loadReports().then(function () { if (S.page === "home") draw(); }); }
    const s = S.state.tohyee.linked ? S.state.tohyee.summary : null;
    const items = [];
    if (S.reports) S.reports.reports.forEach(function (r) { r.tiles.forEach(function (x) { if (x.kind === "numbers") items.push([x.items[0].value, x.title]); }); });
    else if (s) items.push([s.ordersToSend, "Orders to send"]);
    if (s && s.workshop) items.push([s.workshop.late, "Jobs running late"], [s.workshop.open, "Jobs open"]);
    return wcard(shortName(businessName()), more("Open", function () { go("business"); }), h("div", { class: "nums" }, items.slice(0, 4).map(function (x) { return h("div", {}, bigger(String(x[0]), 1.9), h("p", { class: "small q" }, x[1])); })));
  }
  function aheadWidget() {
    const t = today();
    const list = S.near ? S.near.events.filter(function (e) { return e.date > addDays(t, 6); }).slice(0, 4) : [];
    return wcard("Coming up", null, list.length ? list.map(function (e) { return button("trow", [h("b", {}, DAYS[parse(e.date).getDay()] + " " + parse(e.date).getDate() + "  "), e.title], function () { eventSheet(e); }); }) : h("p", { class: "q" }, "Nothing else in the next fortnight."));
  }

  /* Adding and changing */
  function addSheet() {
    const t = today();
    sheet("Add", h("div", { class: "pair" }, [["To-do", function () { todoSheet(null, { kind: "todo" }); }], ["Groceries", grocerySheet], ["Fridge", function () { stockAddSheet(); }], ["Calendar", function () { eventSheet(null, { date: S.page === "week" && S.start > t ? S.start : t }); }], ["Dinner", function () { pickMeal(planned(t, "dinner") ? addDays(t, 1) : t, "dinner"); }], ["Due around the house", function () { todoSheet(null, { kind: "house" }); }], ["Habit", function () { habitSheet(null); }]].map(function (x) { return button("card addtile", h("b", {}, x[0]), x[1]); })));
  }
  /** On a phone: is it for everyone, or only here? The kitchen screen only has what's for everyone. */
  function mineChips(get, set) {
    if (atScreen()) return null;
    const box = h("div", { class: "chips", role: "group", "aria-label": "Who sees it" });
    const paintIt = function () { clear(box); put(box, [["Family", false], ["Just me", true]].map(function (x) { return button("chip", x[0], function () { set(x[1]); paintIt(); }, { "aria-pressed": String(get() === x[1]) }); })); };
    paintIt();
    return box;
  }
  function lastMine(v) { try { if (v !== undefined) localStorage.setItem("booboo-mine", v ? "1" : ""); return localStorage.getItem("booboo-mine") === "1"; } catch (e) { return Boolean(v); } }
  function whoChips(get, set) {
    const box = h("div", { class: "chips", role: "group", "aria-label": "Who" });
    const paintIt = function () {
      clear(box);
      put(box, [button("chip", "Anyone", function () { set(null); paintIt(); }, { "aria-pressed": String(!get()) }), S.state.people.filter(function (p) { return p.kind !== "pet"; }).map(function (p) { return button("chip c" + p.colour, [h("i", { class: "dot" }), p.name], function () { set(p.id); paintIt(); }, { "aria-pressed": String(get() === p.id) }); })]);
    };
    paintIt();
    return box;
  }
  function todoSheet(x, d) {
    const kind = x ? x.kind : d.kind;
    const house = kind === "house";
    let who = x ? x.person : null;
    let mine = x ? x.mine : !atScreen() && !house && lastMine();
    let due = x ? x.due : null;
    const title = h("input", { type: "text", maxlength: 200, required: true, value: x ? x.title : "", autocomplete: "off", placeholder: house ? "Such as recycling bin, car rego" : "" });
    const day = h("input", { type: "date", value: due || "", required: house });
    const often = h("select", {}, [["", "Just once"], ["weekly", "Every week"], ["fortnightly", "Every fortnight"], ["monthly", "Every month"], ["yearly", "Every year"]].map(function (r) { return h("option", { value: r[0], selected: ((x && x.repeat) || "") === r[0] }, r[1]); }));
    const quick = h("div", { class: "chips" });
    const drawQuick = function () {
      clear(quick);
      const t = today();
      const sat = addDays(t, (6 - parse(t).getDay() + 7) % 7 || 7);
      put(quick, [["", "No day"], [t, "Today"], [addDays(t, 1), "Tomorrow"], [sat, "Saturday"]].map(function (q) { return button("chip", q[1], function () { day.value = q[0]; drawQuick(); }, { "aria-pressed": String(day.value === q[0]) }); }));
    };
    drawQuick();
    day.addEventListener("change", drawQuick);
    const people = whoChips(function () { return who; }, function (v) { who = v; });
    people.hidden = mine;
    const opts = h("div", { class: "col" }, h("div", { class: "pair" }, field(house ? "Next due" : "Day", day), field("How often", often)));
    sheet(x ? "Change it" : house ? "Due around the house" : "Add a to-do", h("form", { class: "col", onsubmit: doing(async function () {
      const body = { kind: kind, title: title.value, person: who, due: day.value || null, repeat: often.value || null };
      if (!atScreen()) { body.mine = mine; if (mine) body.person = null; if (!house) lastMine(mine); }
      closeSheet();
      if (x) await change("PATCH", "/api/todos/" + x.id, body); else await change("POST", "/api/todos", body);
    }) }, field(house ? "What's due?" : "What needs doing?", title), house ? null : quick, mineChips(function () { return mine; }, function (v) { mine = v; people.hidden = v; }), people, opts, h("button", { type: "submit", class: "btn wide" }, x ? "Save" : "Add")),
    x ? h("div", { class: "row" }, button("btn2 grow", house ? "Move to to-dos" : "Move to the house list", doing(async function () { if (!house && !day.value) throw new Error("Pick the day it's due first."); await change("PATCH", "/api/todos/" + x.id, { kind: house ? "todo" : "house", due: day.value || null }); closeSheet(); })), button("btn2 grow", "Remove", doing(async function () { await change("DELETE", "/api/todos/" + x.id); closeSheet(); }))) : null);
    if (!x) title.focus();
  }
  function habitSheet(x) {
    let who = x ? x.person : null;
    let mine = x ? x.mine : !atScreen(); // a habit added on a phone is its owner's, unless they say otherwise
    const people = whoChips(function () { return who; }, function (v) { who = v; });
    people.hidden = mine;
    const name = h("input", { type: "text", maxlength: 60, required: true, value: x ? x.name : "", autocomplete: "off", placeholder: "Such as 10 minutes outside" });
    const habitBody = function () { const b = { name: name.value, person: mine ? null : who }; if (!atScreen()) b.mine = mine; return b; };
    const t = today();
    sheet(x ? x.name : "A habit", x ? h("div", { class: "row hweek" }, [6, 5, 4, 3, 2, 1, 0].map(function (n) {
      const d = addDays(t, -n);
      const on = x.days.indexOf(d) >= 0;
      return button("hday" + (on ? " on" : ""), [h("span", { class: "small" }, DAYS[parse(d).getDay()]), h("b", {}, on ? "✓" : "·")], doing(async function () { await change("POST", "/api/habits/" + x.id + "/tick", { date: d, done: !on }); habitSheet(S.home.habits.filter(function (y) { return y.id === x.id; })[0]); }), { "aria-pressed": String(on), "aria-label": sayDay(d) });
    })) : null, h("form", { class: "col", onsubmit: doing(async function () {
      closeSheet();
      if (x) await change("PATCH", "/api/habits/" + x.id, habitBody()); else await change("POST", "/api/habits", habitBody());
    }) }, field("What is it?", name), mineChips(function () { return mine; }, function (v) { mine = v; people.hidden = v; }), people, h("button", { type: "submit", class: "btn wide" }, x ? "Save" : "Add")), x ? button("btn2 wide", "Retire it", confirming("Tap again to retire it", async function () { await change("DELETE", "/api/habits/" + x.id); closeSheet(); })) : h("p", { class: "small q" }, "Blank days are fine. Nothing counts what you missed."));
    if (!x) name.focus();
  }
  function grocerySheet() {
    const box = h("textarea", { maxlength: 4000, placeholder: "Milk\n500g mince\nBananas" });
    sheet("Groceries", h("form", { class: "col", onsubmit: doing(async function () { const r = await change("POST", "/api/groceries", { items: box.value }); closeSheet(); toast(r.added ? plural(r.added, "thing") + " added." : "Already on the list."); }) }, field("One on each line, or with commas", box), h("button", { type: "submit", class: "btn wide" }, "Add")));
    box.focus();
  }
  function oneGrocery(g) {
    const name = h("input", { type: "text", maxlength: 120, required: true, value: g.name, autocomplete: "off" });
    const amount = h("input", { type: "text", maxlength: 60, value: g.amount || "", autocomplete: "off" });
    sheet("Change it", h("form", { class: "col", onsubmit: doing(async function () { await change("PATCH", "/api/groceries/" + g.id, { name: name.value, amount: amount.value }); closeSheet(); }) }, field("What", name), field("How much", amount), h("button", { type: "submit", class: "btn wide" }, "Save")), g.forMeal ? h("p", { class: "small q" }, "For " + g.forMeal) : null, button("btn2 wide", "Take it off", doing(async function () { await change("DELETE", "/api/groceries/" + g.id); closeSheet(); })));
  }

  /* ---- Lists ---- */
  function drawLists() { const old = document.getElementById("lists"); if (old && old.parentNode) {
      const was = [].map.call(old.querySelectorAll(".lscroll"), function (n) { return n.scrollTop; });
      const next = listsBody();
      old.parentNode.replaceChild(next, old);
      [].forEach.call(next.querySelectorAll(".lscroll"), function (n, i) { n.scrollTop = was[i] || 0; });
    } }
  const LISTS = [["todo", "To do"], ["groceries", "Groceries"], ["house", "Around the house"], ["habits", "Habits"]];
  function listsPage() {
    if (atScreen()) return kpage("Lists", listsBody(), null);
    const tabs = h("div", { class: "chips slide" }, LISTS.map(function (t) { return button("chip", t[1], function () { H.tab = t[0]; draw(); }, { "aria-pressed": String(H.tab === t[0]) }); }));
    return ppage("Lists", null, tabs, quickAdd(H.tab), listsBody());
  }
  /** Type, press enter, type the next. The box stays put while the list below changes. */
  function quickAdd(kind) {
    if (kind === "house" || kind === "habits") return button("btn2 wide", "+ Add", function () { if (kind === "house") todoSheet(null, { kind: "house" }); else habitSheet(null); });
    const box = h("input", { type: "text", maxlength: 200, autocomplete: "off", enterkeyhint: "done", placeholder: kind === "groceries" ? "Add to groceries" : "Add a to-do", "aria-label": kind === "groceries" ? "Add to groceries" : "Add a to-do" });
    return h("form", { class: "f row quick", onsubmit: function (e) {
      e.preventDefault();
      const words = box.value.trim();
      if (!words) return;
      box.value = "";
      (kind === "groceries" ? change("POST", "/api/groceries", { items: words }) : change("POST", "/api/todos", { kind: "todo", title: words, mine: lastMine() })).catch(function (x) { box.value = words; toast(x.message); });
    } }, h("div", { class: "grow" }, box), h("button", { type: "submit", class: "btn" }, "Add"), kind === "todo" ? h("div", { class: "qmine" }, mineChips(function () { return lastMine(); }, function (v) { lastMine(v); })) : null);
  }
  function listsBody() {
    const one = { todo: todoList, groceries: groceryList, house: houseList, habits: habitList };
    if (!S.home) return h("div", { id: "lists" }, "Loading…");
    if (!atScreen()) return h("div", { id: "lists", class: "col" }, one[H.tab]());
    return h("div", { id: "lists", class: "lgrid" }, LISTS.filter(function (t) { return t[0] !== "habits" || S.home.habits.length; }).map(function (t) { return h("section", { class: "card wcard" }, h("div", { class: "row whead" }, h("h2", { class: "t grow" }, t[1]), button("plus", "+", function () { if (t[0] === "groceries") grocerySheet(); else if (t[0] === "habits") habitSheet(null); else todoSheet(null, { kind: t[0] }); }, { "aria-label": "Add to " + t[1] })), h("div", { class: "lscroll" }, one[t[0]]())); }));
  }
  function boxed(list) { return atScreen() ? h("div", {}, list) : h("section", { class: "card" }, list); }
  function todoList() {
    const all = S.home.todos.filter(function (x) { return x.kind === "todo"; });
    const t = today();
    const soon = all.filter(function (x) { return x.due && x.due <= addDays(t, 7); });
    const rest = all.filter(function (x) { return soon.indexOf(x) < 0; });
    if (!all.length) return h("p", { class: "q" }, "Nothing on the list. Enjoy it.");
    return [soon.length ? [h("h3", { class: "small q lhead" }, "This week"), boxed(soon.map(function (x) { return tickRow(x, { when: true }); }))] : null, rest.length ? [h("h3", { class: "small q lhead" }, soon.length ? "Whenever" : "To do"), boxed(rest.map(function (x) { return tickRow(x, { when: true }); }))] : null];
  }
  function groceryList() {
    const left = S.home.groceries.filter(function (g) { return !g.done; });
    const got = S.home.groceries.filter(function (g) { return g.done; });
    const aisles = [];
    left.forEach(function (g) { if (!aisles.length || aisles[aisles.length - 1].name !== g.aisle) aisles.push({ name: g.aisle, items: [] }); aisles[aisles.length - 1].items.push(g); });
    // On the kitchen screen the list needs the room, so the picture is only there when the list is empty.
    const banner = atScreen() && S.home.groceries.length ? null : h("div", { class: "art-banner slim-art" }, h("img", { src: "/art/groceries.webp", alt: "", loading: "lazy" }));
    return [banner, left.length ? null : h("p", { class: "q" }, "Nothing to get."), left.length ? boxed(aisles.map(function (a) { return [h("h3", { class: "small q lhead" }, a.name), a.items.map(groceryRow)]; })) : null,
      got.length ? [h("h3", { class: "small q lhead" }, "Got"), boxed(got.map(groceryRow)), h("div", { class: "chips" }, button("chip tint", "Put it in the fridge", doing(async function () { const r = await change("POST", "/api/stock/put-away", {}); toast(r.added ? plural(r.added, "thing") + " put away." : "None of that is food."); })), button("chip tint", "Clear what's got", doing(function () { return change("POST", "/api/groceries/clear", {}); })))] : null];
  }
  function houseList() { const l = openTodos("house"); return l.length ? boxed(l.map(dueRow)) : h("p", { class: "q" }, "Bins, bills, the car rego, gardening. Each one shows here, soonest first."); }
  function habitList() { return S.home.habits.length ? boxed(S.home.habits.map(habitRow)) : h("p", { class: "q" }, "Something small to do most days. Blank days are fine."); }

  /* ---- The fridge, freezer and pantry ---- */
  const PLACES = [["fridge", "Fridge"], ["freezer", "Freezer"], ["bar", "Bar freezer"], ["pantry", "Pantry"]];
  const BINS = [1, 2, 3, 4];
  function placeName(p, bin) { return PLACES.filter(function (x) { return x[0] === p; })[0][1].toLowerCase() + (p === "bar" && bin ? ", bin " + bin : ""); }
  function frozen(p) { return p === "freezer" || p === "bar"; }
  function foodTabs() { return h("div", { class: "chips" }, [["meals", "Meals"], ["fridge", "Fridge"]].map(function (x) { return button("chip", x[1], function () { go(x[0]); }, { "aria-pressed": String(S.page === x[0]) }); })); }
  function hasArt(name) { return (S.home.art || []).indexOf(name) >= 0; }
  /** Its drawing, or a plain icon until there is one. Pictures, not letters: the frame's Android is too old to have most food emoji. */
  function foodPicture(x, cls) { return h("img", { src: "/kitchen/" + (hasArt("food/" + x.art) ? "food/" + x.art + ".webp" : "plain/" + x.art + ".svg"), alt: "", class: "food " + (cls || ""), draggable: "false" }); }
  /** What it says about how off something is. A guess always says so. */
  function leftWords(x) {
    if (x.state === "keeps") return "Keeps";
    if (x.looks === "off") return "Looks off";
    if (x.state === "bin") return "Throw it out";
    if (x.state === "check") return "Check it first";
    if (x.state === "old") return "In a while";
    const about = x.guess ? "About " : "";
    if (x.left === 0) return x.guess ? "Best today" : "Last day today";
    if (x.left < 14) return about + x.left + (x.left === 1 ? " day" : " days") + (x.guess ? "" : " left");
    if (x.left < 60) return about + Math.round(x.left / 7) + " weeks" + (x.guess ? "" : " left");
    return about + Math.round(x.left / 30) + " months" + (x.guess ? "" : " left");
  }
  function freshBar(x) {
    const fill = h("i", {});
    fill.style.width = (x.left === null ? 100 : Math.max(x.left < 0 ? 100 : 8, Math.min(100, (100 * x.left) / x.of))) + "%";
    return h("span", { class: "fresh f-" + x.state, "aria-hidden": "true" }, fill);
  }
  /** What needs eating in the next couple of days, or has gone past it. */
  function useFirst() { return (S.home && S.home.stock ? S.home.stock : []).filter(function (x) { return (!frozen(x.place) || x.state === "bin") && ["bin", "check", "today", "soon"].indexOf(x.state) >= 0; }); }
  function foodTile(x) {
    return dragTo(button("ftile s-" + x.state, [foodPicture(x), h("b", { class: "one fname" }, x.name), freshBar(x), h("span", { class: "fleft one" }, leftWords(x).replace("About ", "~"))], function () { stockSheet(x); }, { "aria-label": x.name + (x.amount ? ", " + x.amount : "") + ", " + leftWords(x) }),
      { label: x.name, zones: "[data-place]", drop: function (z) { const to = z.getAttribute("data-place"); const bin = +z.getAttribute("data-bin") || null; if (to !== x.place || bin !== x.bin) movePlace(x, to, bin).catch(function (e) { toast(e.message); }); else draw(); } });
  }
  async function movePlace(x, to, bin) { await change("PATCH", "/api/stock/" + x.id, { place: to, bin: bin || undefined }); toast(x.name + (frozen(to) && !frozen(x.place) ? " is in the freezer. Its date starts again." : " moved.")); }
  /** Behind one door: the freezer has two rows, the others four. The bar freezer's are its bins. The drawings (public/kitchen) are split into the same rows. */
  function foodDoor(place, name) {
    const all = S.home.stock.filter(function (x) { return x.place === place; });
    const shelves = place === "freezer" ? [[], []] : [[], [], [], []];
    const rows = shelves.length;
    all.forEach(function (x, i) { shelves[place === "fridge" ? x.shelf - 1 : place === "bar" ? x.bin - 1 : Math.floor((i * rows) / Math.max(rows, all.length))].push(x); });
    const door = h("section", { class: "door door-" + place + (hasArt(place) ? " drawn" : ""), "data-place": place === "bar" ? null : place }, shelves.map(function (s, i) { return place === "bar" ? h("div", { class: "shelf" + (s.length > 4 ? " many" : ""), "data-place": "bar", "data-bin": i + 1 }, h("span", { class: "binno", "aria-label": "Bin " + (i + 1) }, i + 1), s.map(foodTile)) : h("div", { class: "shelf" + (s.length > (place === "pantry" ? 4 : 6) ? " many" : "") }, s.map(foodTile)); }), all.length ? null : h("p", { class: "dempty q" }, place === "fridge" ? "Nothing in here yet. Add what's in, or ask your AI to." : "Nothing in here yet."));
    if (hasArt(place)) door.style.backgroundImage = "url(/kitchen/" + place + ".webp)";
    return h("div", { class: "doorbox d-" + place }, h("div", { class: "row whead" }, h("h2", { class: "t grow" }, name, all.length ? h("span", { class: "q small" }, "  " + all.length) : null), button("plus", "+", function () { stockAddSheet(place); }, { "aria-label": "Put something in the " + placeName(place) })), door);
  }
  /** The fridge itself: one steel cabinet, the freezer on top. */
  function fridgeFreezer() { return h("div", { class: "steel" }, foodDoor("freezer", "Freezer"), foodDoor("fridge", "Fridge")); }
  function fridgePage() {
    if (!S.home) return atScreen() ? kpage("Fridge", h("p", { class: "q" }, "Loading…"), null) : ppage("Fridge", null, h("p", { class: "q" }, "Loading…"));
    const first = useFirst();
    const strip = first.length ? h("section", { class: "card usefirst" }, h("b", {}, "Use first"), h("div", { class: "chips slide" }, first.slice(0, atScreen() ? 6 : 8).map(function (x) { return button("chip u-" + x.state, [foodPicture(x, "tiny"), x.name, h("span", { class: "small q" }, leftWords(x))], function () { stockSheet(x); }); }))) : null;
    if (atScreen()) return kpage("Fridge", h("div", { class: "fpage" }, strip, h("div", { class: "doors" }, fridgeFreezer(), h("div", { class: "tower" }, foodDoor("pantry", "Pantry"), foodDoor("bar", "Bar freezer"))), lookStrip()), null);
    const place = H.place === "pantry" || H.place === "bar" ? H.place : "fridge";
    const waiting = S.home.kitchenPhotos.filter(function (p) { return !p.looked; }).length;
    return ppage("Fridge", button("btn", "+ Add", function () { stockAddSheet(place === "fridge" ? undefined : place); }), foodTabs(), lookStrip(),
      button("btn2 wide", waiting ? plural(waiting, "photo") + " waiting for your AI" : "Take photos for your AI", function () { fridgePhotos(place); }), strip,
      h("div", { class: "chips" }, [["fridge", "Fridge and freezer"], ["bar", "Bar freezer"], ["pantry", "Pantry"]].map(function (p) { return button("chip", p[1], function () { H.place = p[0]; draw(); }, { "aria-pressed": String(place === p[0]) }); })), place === "fridge" ? fridgeFreezer() : foodDoor(place, place === "bar" ? "Bar freezer" : "Pantry"));
  }
  /** What the AI did the last time it went through some photos, until someone's read it. */
  function lookStrip() {
    const k = S.home.kitchenLook;
    if (!k) return null;
    const did = [k.added ? k.added + " added" : null, k.changed ? k.changed + " updated" : null, k.gone ? k.gone + " taken out" : null].filter(Boolean).join(", ");
    return h("section", { class: "card look row" }, h("div", { class: "grow" }, h("p", {}, h("b", {}, "Your AI looked at " + plural(k.photos, "photo") + "."), " " + (did ? did + "." : "Nothing to change.")), k.say ? h("p", { class: "small q" }, k.say) : null), button("btn2", "OK", doing(function () { return change("POST", "/api/kitchen-look/read", {}); })));
  }
  /** Photos of what's in, for the family's AI to go through. They're kept apart from the family's photos, and go once it's done. */
  function fridgePhotos(from) {
    let where = from || "";
    let bin = null;
    const pick = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
    const chips = h("div", {});
    const paintIt = function () {
      clear(chips);
      put(chips, [h("div", { class: "chips" }, PLACES.concat([["", "Shopping, or a mix"]]).map(function (p) { return button("chip", p[1], function () { where = p[0]; bin = null; paintIt(); }, { "aria-pressed": String(where === p[0]) }); })),
        where === "bar" ? h("div", { class: "chips" }, BINS.map(function (n) { return button("chip", "Bin " + n, function () { bin = bin === n ? null : n; paintIt(); }, { "aria-pressed": String(bin === n) }); })) : null]);
    };
    pick.addEventListener("change", doing(async function () {
      const files = [].slice.call(pick.files);
      let sent = 0;
      let why = "";
      for (let i = 0; i < files.length; i += 1) {
        toast("Sending " + (i + 1) + " of " + files.length + "…");
        const blob = await shrink(files[i], 2400).catch(function () { return files[i]; });
        try {
          const r = await fetch("/api/kitchen-photos?place=" + where + "&bin=" + (bin || ""), { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: blob });
          if (r.ok) sent += 1; else why = (await r.json().catch(function () { return {}; })).error || "That didn't go.";
        } catch (e) { why = "No connection."; }
      }
      await loadHome();
      drawHome();
      fridgePhotos(where);
      toast(why ? (sent ? sent + " sent. " : "") + why : plural(sent, "photo") + " sent.");
    }));
    paintIt();
    const waiting = S.home.kitchenPhotos.filter(function (p) { return !p.looked; });
    const looked = S.home.kitchenPhotos.filter(function (p) { return p.looked; });
    const small = function (list) { return h("div", { class: "kphotos" }, list.map(function (p) { return h("div", {}, h("img", { src: "/api/kitchen-photos/" + p.id + ".jpg", alt: p.place ? "The " + placeName(p.place, p.bin) : "Shopping, or a mix" }), h("span", { class: "small one" }, p.place ? placeName(p.place, p.bin) : "a mix"), button("plus", "✕", doing(async function () { await change("DELETE", "/api/kitchen-photos/" + p.id); fridgePhotos(where); }), { "aria-label": "Delete this photo" })); })); };
    const admin = S.state.me && S.state.me.role === "admin";
    sheet("Photos for your AI", h("p", {}, "Open the door and take a few, close enough to read the labels. Dates on packs help most."), h("p", {}, h("b", {}, "What are they of?")), chips, pick, button("btn wide", "Take or choose photos", function () { pick.value = ""; pick.click(); }),
      waiting.length ? [h("p", {}, h("b", {}, plural(waiting.length, "photo") + " waiting")), small(waiting),
        S.home.aiFridge ? h("p", {}, "Now tell your AI: “Look at my fridge photos.”") : h("div", {}, h("p", {}, "Your AI can't see these until it's allowed to use the fridge."), admin ? button("btn2 wide", "Let it", doing(aiFridgeSheet)) : h("p", { class: "small q" }, "Someone with an admin login can turn that on under More."))] : null,
      looked.length ? [h("p", {}, h("b", {}, "Already looked at")), small(looked)] : null,
      h("p", { class: "small q" }, "Only for this. They go a day after your AI has looked, or after two weeks."));
  }
  function fridgeWidget(size) {
    const list = useFirst();
    const n = atScreen() ? 5 - H.trim : 5;
    return wcard("Use soon", button("plus", "+", function () { stockAddSheet(); }, { "aria-label": "Put something in the fridge" }), [
      list.length ? list.slice(0, n).map(function (x) { return button("trow row", [foodPicture(x, "tiny"), h("span", { class: "grow tname" }, x.name), h("span", { class: "small ftag u-" + x.state }, leftWords(x))], function () { stockSheet(x); }); }) : h("p", { class: "q" }, S.home.stock.length ? "Nothing about to go off." : "Add what's in the fridge and it shows what to use first."),
      more("Open the fridge", function () { go("fridge"); })]);
  }
  async function stockGone(x, how) {
    await change("POST", "/api/stock/" + x.id + "/gone", { how: how });
    closeSheet();
    toastUndo(x.name + (how === "used" ? " used up." : " thrown out."), function () { return change("POST", "/api/stock/" + x.id + "/gone", { how: "back" }); });
  }
  function stockSheet(x) {
    const set = function (body) { return doing(async function () { await change("PATCH", "/api/stock/" + x.id, body); closeSheet(); }); };
    const why = x.looks === "off" ? "It looked off in a photo. Check it, and when in doubt, chuck it out." : x.state === "bin" ? "It's past when it's safe to keep. When in doubt, chuck it out." : x.state === "check" ? "It's past its usual time. Look and smell before you use it." : x.state === "old" ? "Still safe if it's stayed frozen, but it won't be as nice." : frozen(x.place) ? "Frozen food is nicest within about 3 months." : x.guess ? "This is a guess from the sort of food. Add the date on the pack to be sure." : "";
    const facts = [x.amount, x.place === "bar" ? "Bin " + x.bin : null, x.since === today() ? "In today" : (x.sinceGuess ? "Probably in since about " : "In since ") + sayDate(x.since), x.opened ? "Opened " + (x.opened === today() ? "today" : sayDate(x.opened)) : null, x.packDate ? (x.packKind === "use" ? "Use by " : "Best before ") + sayDate(x.packDate) : null].filter(Boolean);
    sheet(x.name, h("div", { class: "row" }, foodPicture(x, "large"), h("div", { class: "grow" }, bigger(leftWords(x), 1.5), freshBar(x), why ? h("p", { class: "small q" }, why) : null)),
      h("p", { class: "small q" }, facts.join(" · ")),
      x.looks ? h("section", { class: "card" }, h("p", {}, h("b", {}, x.looks === "good" ? "Looked fresh" : x.looks === "ageing" ? "Looked a bit past its best" : "Looked off"), " in a photo on " + sayDate(x.lookedOn) + "."), x.looksNote ? h("p", { class: "small q" }, x.looksNote) : null, x.looks === "good" ? h("p", { class: "small q" }, "Food can look fine and still be too old, so go by the time left.") : button("btn2", "It looks fine to me", set({ looks: null }))) : null,
      h("div", { class: "pair" }, button("btn wide", "Used it up", doing(function () { return stockGone(x, "used"); })), button("btn2 wide", "Threw it out", doing(function () { return stockGone(x, "binned"); }))),
      h("div", { class: "chips" }, x.opened || frozen(x.place) ? null : button("chip tint", "Opened it today", set({ opened: true })), PLACES.filter(function (p) { return p[0] !== x.place; }).map(function (p) { return button("chip tint", "Move to the " + placeName(p[0]), doing(async function () { await movePlace(x, p[0]); closeSheet(); })); }),
        button("chip tint", "Add to groceries", doing(async function () { const r = await change("POST", "/api/groceries", { items: x.name }); closeSheet(); toast(r.added ? x.name + " is on the groceries." : "It's already on the list."); })), button("chip tint", "Change it", function () { stockForm(x); })));
  }
  function stockForm(x) {
    const name = h("input", { type: "text", maxlength: 120, required: true, value: x.name, autocomplete: "off" });
    const amount = h("input", { type: "text", maxlength: 60, value: x.amount || "", autocomplete: "off" });
    const day_ = h("input", { type: "date", value: x.packDate || "" });
    const kind = h("select", {}, [["use", "Use by"], ["best", "Best before"]].map(function (k) { return h("option", { value: k[0], selected: k[0] === x.packKind }, k[1]); }));
    const since = h("input", { type: "date", value: x.since, max: today(), required: true });
    const opened = h("input", { type: "date", value: x.opened || "", max: today() });
    const bin = h("select", {}, BINS.map(function (n) { return h("option", { value: n, selected: n === x.bin }, "Bin " + n); }));
    sheet("Change it", h("form", { class: "col", onsubmit: doing(async function () {
      await change("PATCH", "/api/stock/" + x.id, { name: name.value, amount: amount.value, packDate: day_.value || null, packKind: kind.value, bin: x.place === "bar" ? +bin.value : undefined, since: since.value === x.since ? undefined : since.value, opened: opened.value || null });
      closeSheet();
    }) }, field("What", name), field("How much", amount), x.place === "bar" ? field("Which bin", bin) : null, h("div", { class: "pair" }, field("Date on the pack", day_), field("It says", kind)), h("div", { class: "pair" }, field("Went in", since), field("Opened", opened)), h("button", { type: "submit", class: "btn wide" }, "Save")));
  }
  function stockAddSheet(place) {
    let where = place || "";
    let bin = 1;
    const box = h("textarea", { maxlength: 4000, placeholder: "2L milk\nChicken\nSpinach" });
    const chips = h("div", {});
    const paintIt = function () {
      clear(chips);
      put(chips, [h("div", { class: "chips" }, [["", "Usual place"]].concat(PLACES).map(function (p) { return button("chip", p[1], function () { where = p[0]; paintIt(); }, { "aria-pressed": String(where === p[0]) }); })),
        where === "bar" ? h("div", { class: "chips" }, BINS.map(function (n) { return button("chip", "Bin " + n, function () { bin = n; paintIt(); }, { "aria-pressed": String(bin === n) }); })) : null]);
    };
    paintIt();
    sheet("Put in", h("form", { class: "col", onsubmit: doing(async function () { const r = await change("POST", "/api/stock", { items: box.value, place: where || undefined, bin: where === "bar" ? bin : undefined }); closeSheet(); toast(plural(r.ids.length, "thing") + " put in."); }) }, field("One on each line, or with commas", box), chips, h("button", { type: "submit", class: "btn wide" }, "Put in")));
    box.focus();
  }
  /** The family's AI reaches the fridge through Tohyee, which it's already connected to. */
  async function aiFridgeSheet() {
    const s = await api("GET", "/api/work-share");
    const flick = function (on) { return doing(async function () { await api("PUT", "/api/work-share", { kitchen: on }); toast(on ? "Your AI can use the fridge." : "Your AI can't see the fridge now."); aiFridgeSheet(); }); };
    const what = h("p", {}, "It can see and change the fridge and groceries, see your meals, and look at the photos you take for it on the Fridge page. Nothing else here.");
    if (s.on) return void sheet("Your AI and the fridge", what, h("p", { class: "small q" }, "It works through Tohyee, for owners and admins there."), button(s.kitchen ? "btn2 wide" : "btn wide", s.kitchen ? "Turn it off" : "Turn it on", flick(!s.kitchen)), s.kitchen ? h("p", { class: "small q" }, "Try asking it: look at my fridge photos. Or: what should we use up tonight?") : null);
    sheet("Your AI and the fridge", what, h("p", {}, "It works through Tohyee. Make a key, then in Tohyee open Work photos and paste it there."), button("btn wide", "Make a key", doing(async function () {
      const key = (await api("POST", "/api/work-share", { kitchen: true })).key;
      showKey("Your AI and the fridge", key);
    })));
  }

  /* ---- Meals ---- */
  const SLOTS = [["dinner", "Dinner"], ["lunch", "Lunch"], ["snack", "Snacks"], ["breakfast", "Breakfast"]];
  function weekStart() { if (!H.week || H.week < addDays(today(), -7)) { const t = today(); const d = parse(t).getDay(); H.week = d === 0 || d === 6 ? t : addDays(t, -((d + 6) % 7)); if (H.week < t) H.week = t; } return H.week; }
  function moveMeal(from, slot, zone) { const z = zone.getAttribute("data-plan").split("|"); change("POST", "/api/plan/move", { from: from, fromSlot: slot, to: z[0], toSlot: z[1] }).catch(function (e) { toast(e.message); }); }
  function mealsPage() {
    if (!S.home) return atScreen() ? kpage("Meals", h("p", { class: "q" }, "Loading…"), null) : ppage("Meals", null, h("p", { class: "q" }, "Loading…"));
    const start = weekStart();
    const days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(start, i); });
    const slots = H.slots ? SLOTS : SLOTS.slice(0, 1);
    const turnWeek = function (n) { return function () { H.week = n ? addDays(start, n) : ""; draw(); }; };
    const toShop = days.map(function (d) { return SLOTS.map(function (s) { return planned(d, s[0]); }); }).reduce(function (a, b) { return a.concat(b); }, []).filter(function (p) { const m = p && p.meal && !p.shopped && mealOf(p.meal); return m && m.ingredients.length; }).length;
    const bar = h("div", { class: "row mealbar" }, h("p", { class: "grow q" }, start === today() ? "The next 7 days" : "From " + sayDate(start)), start === today() ? null : button("btn2", "Today", turnWeek(0)), button("btn2", "‹", turnWeek(-7), { "aria-label": "Earlier" }), button("btn2", "›", turnWeek(7), { "aria-label": "Later" }));
    const week = h("section", { class: "card mweek" + (H.slots ? " more" : "") }, days.map(function (d) {
      const day = parse(d);
      return h("div", { class: "mday" + (d === today() ? " on" : "") }, h("p", { class: "t mdate" }, h("b", {}, DAYS[day.getDay()]), h("br"), h("span", { class: "q small" }, day.getDate() + " " + MONTHS[day.getMonth()].slice(0, 3))), h("div", { class: "mslots" }, slots.map(function (s) {
        const p = planned(d, s[0]);
        const m = p && p.meal ? mealOf(p.meal) : null;
        const cell = button("mcell" + (p ? "" : " none"), p ? [mealPhoto(m), h("span", { class: "grow" }, H.slots ? h("span", { class: "small q" }, s[1], h("br")) : null, mealName(p)), m && m.minutes && !H.slots ? h("span", { class: "small q" }, m.minutes + " min") : null] : [h("span", { class: "q" }, H.slots ? "+ " + s[1] : "+ Pick dinner")], function () { if (p) dinnerSheet(d, s[0]); else pickMeal(d, s[0]); }, { "data-plan": d + "|" + s[0], "aria-label": s[1] + " " + sayDay(d) + (p ? ", " + mealName(p) : "") });
        return p ? dragTo(cell, { label: mealName(p), zones: "[data-plan]", drop: function (z) { moveMeal(d, s[0], z); } }) : cell;
      })));
    }));
    const tray = h("div", { class: "mtray" }, S.home.meals.map(function (m) {
      const c = button("mcard", [h("span", { class: "mpic" }, mealPhoto(m) || h("span", { class: "t" }, m.name.slice(0, 1).toUpperCase()), m.loved ? h("i", { class: "heart" }, "♥") : null), h("b", { class: "clip2" }, m.name)], function () { mealSheet(m); });
      return dragTo(c, { label: m.name, zones: "[data-plan]", drop: function (z) { const p = z.getAttribute("data-plan").split("|"); change("POST", "/api/plan", { date: p[0], slot: p[1], meal: m.id }).catch(function (e) { toast(e.message); }); } });
    }));
    const chips = h("div", { class: "chips" }, toShop ? button("chip tint", "Put this week on the groceries", doing(async function () { const r = await change("POST", "/api/plan/shop", { from: days[0], to: days[6] }); toast(r.added ? plural(r.added, "thing") + " added from " + plural(r.meals, "meal") + "." : "They were all on the list already."); })) : null, button("chip tint", "Make ahead", function () { aheadSheet(days); }), button("chip tint", H.slots ? "Just dinners" : "Lunch and snacks too", function () { H.slots = !H.slots; draw(); }));
    const ours = [h("div", { class: "row" }, h("h2", { class: "t grow" }, "Our meals"), button("btn2", "+ New meal", function () { newMeal(); })),
      S.home.meals.length ? [h("p", { class: "small q" }, "Hold one and drag it onto a day. Tap to see it."), tray] : h("p", { class: "q" }, "Add the ones you make most, or paste a recipe link. Then drag them onto days.")];
    const wide = window.innerWidth > window.innerHeight;
    if (atScreen() && wide) return kpage("Meals", h("div", { class: "mealside" }, h("div", { class: "col" }, bar, week), h("div", { class: "col" }, chips, ours)), null);
    return atScreen() ? kpage("Meals", h("div", { class: "mealpage col" }, bar, week, chips, ours), null) : ppage("Meals", null, foodTabs(), bar, week, chips, ours);
  }
  /** Something for one meal on one day: a favourite, or just some words. */
  function pickMeal(d, slot) {
    const words = h("input", { type: "text", maxlength: 80, autocomplete: "off", placeholder: "Search, or type anything" });
    const list = h("div", { class: "mtray wrap" });
    const set = function (body) { return doing(async function () { await change("POST", "/api/plan", Object.assign({ date: d, slot: slot }, body)); closeSheet(); }); };
    const paintIt = function () {
      const w = words.value.trim().toLowerCase();
      clear(list);
      put(list, S.home.meals.filter(function (m) { return !w || m.name.toLowerCase().indexOf(w) >= 0; }).slice(0, 24).map(function (m) { return button("mcard", [h("span", { class: "mpic" }, mealPhoto(m) || h("span", { class: "t" }, m.name.slice(0, 1).toUpperCase()), m.loved ? h("i", { class: "heart" }, "♥") : null), h("b", { class: "clip2" }, m.name)], set({ meal: m.id })); }));
    };
    words.addEventListener("input", paintIt);
    sheet(SLOTS.filter(function (s) { return s[0] === slot; })[0][1] + ", " + sayDay(d).toLowerCase().replace(/^./, function (c) { return c.toUpperCase(); }), h("form", { class: "row f", onsubmit: function (e) { if (!words.value.trim()) return e.preventDefault(); return set({ words: words.value.trim() })(e); } }, h("div", { class: "grow" }, words), h("button", { type: "submit", class: "btn2" }, "Use that")),
      h("div", { class: "chips" }, ["Leftovers", "Takeaways", "Eating out", "Freezer"].map(function (x) { return button("chip", x, set({ words: x })); })), list, button("btn2 wide", "+ New meal", function () { newMeal(function (id) { change("POST", "/api/plan", { date: d, slot: slot, meal: id }); }); }));
    paintIt();
  }
  function dinnerSheet(d, slot) {
    const p = planned(d, slot);
    const m = p && p.meal ? mealOf(p.meal) : null;
    if (m) return mealSheet(m, { date: d, slot: slot });
    sheet(p ? mealName(p) : "Dinner", h("p", { class: "q" }, sayDay(d)), button("btn wide", "Swap it", function () { pickMeal(d, slot); }), button("btn2 wide", "Take it off", doing(async function () { await change("POST", "/api/plan", { date: d, slot: slot }); closeSheet(); })));
  }
  function tiredSheet(d) {
    const quick = S.home.meals.filter(function (m) { return m.minutes && m.minutes <= 25; }).slice(0, 6);
    const p = planned(d, "dinner");
    const set = function (body, words) { return doing(async function () {
      // What was planned moves to the next free night, so nothing's lost.
      let to = null;
      if (p && p.meal) for (let i = 1; i < 10 && !to; i += 1) if (!planned(addDays(d, i), "dinner")) to = addDays(d, i);
      if (to) await api("POST", "/api/plan/move", { from: d, fromSlot: "dinner", to: to });
      await change("POST", "/api/plan", Object.assign({ date: d, slot: "dinner" }, body));
      closeSheet();
      toast(words + (to ? " " + mealName(p) + " moves to " + daysWords(to) + "." : ""));
    }); };
    sheet("Too tired? That's fine", h("p", {}, "Pick something easy. What was planned moves to the next free night."), h("div", { class: "chips" }, ["Leftovers", "Toast and eggs", "Freezer", "Takeaways"].map(function (x) { return button("chip", x, set({ words: x }, x + " it is.")); })), quick.length ? h("h2", { class: "t" }, "Quick ones") : null, quick.length ? h("div", { class: "chips" }, quick.map(function (m) { return button("chip", m.name + ", " + m.minutes + " min", set({ meal: m.id }, m.name + " it is.")); })) : null);
  }
  function mealSheet(m, on) {
    const t = today();
    const love = button("btn2", m.loved ? "♥ Favourite" : "♡ Favourite", doing(async function () { await change("PATCH", "/api/meals/" + m.id, { loved: !m.loved }); mealSheet(mealOf(m.id), on); }), { "aria-pressed": String(m.loved) });
    sheet(m.name, m.picture ? h("div", { class: "mhero" }, mealPhoto(m)) : null, h("div", { class: "row" }, love, m.minutes ? h("p", { class: "q" }, minutesWords(m.minutes)) : null, h("span", { class: "grow" }), m.link && !atScreen() ? h("a", { class: "btn2", href: m.link, target: "_blank", rel: "noopener noreferrer" }, "Open link") : null),
      on ? h("div", { class: "row" }, button("btn2 grow", "Swap " + daysWords(on.date), function () { pickMeal(on.date, on.slot); }), button("btn2 grow", "Take it off", doing(async function () { await change("POST", "/api/plan", { date: on.date, slot: on.slot }); closeSheet(); }))) : null,
      m.ahead.length ? h("section", { class: "card" }, h("p", {}, h("b", {}, "Do this ahead")), m.ahead.map(function (x) { return h("p", { class: "mline" }, x); })) : null,
      m.ingredients.length ? h("section", { class: "card" }, h("div", { class: "row" }, h("b", { class: "grow" }, "Ingredients"), button("btn2 mini", "Add to groceries", doing(async function () { const r = await change("POST", "/api/groceries", { items: m.ingredients, forMeal: m.name }); toast(r.added ? plural(r.added, "thing") + " added." : "Already on the list."); }))), m.ingredients.map(function (x) { return h("p", { class: "mline" }, x); })) : null,
      m.steps.length ? h("section", { class: "card" }, h("p", {}, h("b", {}, "Steps")), m.steps.map(function (x, i) { return h("p", { class: "mline" }, h("b", {}, i + 1 + ". "), x); })) : null,
      on ? null : [h("p", {}, h("b", {}, "Put it on a day")), h("div", { class: "chips" }, [0, 1, 2, 3, 4, 5, 6].map(function (i) { const d = addDays(t, i); const p = planned(d, "dinner"); return button("chip" + (p ? " taken" : ""), i === 0 ? "Today" : DAYS[parse(d).getDay()], doing(async function () { await change("POST", "/api/plan", { date: d, slot: "dinner", meal: m.id }); closeSheet(); toast(m.name + ", " + daysWords(d) + "."); }), { "aria-label": sayDay(d) + (p ? ", swaps " + mealName(p) : "") }); }))],
      button("btn2 wide", "Change the recipe", function () { mealForm(m); }));
  }
  function newMeal(then) {
    const link = h("input", { type: "url", maxlength: 1000, autocomplete: "off", placeholder: "https://" });
    if (atScreen()) return mealForm(null, then);
    return void sheet("New meal", h("form", { class: "col", onsubmit: doing(async function () {
      const r = await change("POST", "/api/meals/link", { link: link.value });
      if (then) then(r.id);
      const m = mealOf(r.id);
      if (r.full && !then) mealSheet(m); else if (r.full) closeSheet(); else { mealForm(m); toast("Saved the link. That page doesn't share its recipe, so add what you need."); }
    }) }, field("Paste a recipe link", link), h("button", { type: "submit", class: "btn wide" }, "Get the recipe")), h("p", { class: "small q" }, "Works with most recipe websites. Instagram and Facebook posts keep the link, and you type the rest."), button("btn2 wide", "Type it in", function () { mealForm(null, then); }));
  }
  function mealForm(m, then) {
    const was = m || { name: "", ingredients: [], steps: [], ahead: [], minutes: null, link: "" };
    const area = function (list, rows) { const a = h("textarea", { maxlength: 12000 }); a.value = list.join("\n"); a.rows = rows; return a; };
    const name = h("input", { type: "text", maxlength: 120, required: true, value: was.name, autocomplete: "off" });
    const minutes = h("input", { type: "number", min: 1, max: 4999, inputmode: "numeric", value: was.minutes || "" });
    const ingredients = area(was.ingredients, 5), ahead = area(was.ahead, 2), steps = area(was.steps, 4);
    const link = h("input", { type: "url", maxlength: 1000, value: was.link || "", autocomplete: "off" });
    const photo = h("input", { type: "file", accept: "image/*", hidden: true });
    const pic = button("btn2 wide", was.picture ? "Change the photo" : "Add a photo", function () { photo.click(); });
    photo.addEventListener("change", function () { if (photo.files.length) pic.textContent = "Photo picked ✓"; });
    sheet(m ? "Change " + m.name : "New meal", h("form", { class: "col", onsubmit: doing(async function () {
      const body = { name: name.value, minutes: +minutes.value || null, ingredients: ingredients.value, ahead: ahead.value, steps: steps.value, link: link.value || null };
      const id = m ? m.id : (await api("POST", "/api/meals", body)).id;
      if (m) await api("PATCH", "/api/meals/" + id, body);
      if (photo.files.length) {
        const blob = await shrink(photo.files[0]).catch(function () { return photo.files[0]; });
        const r = await fetch("/api/meals/" + id + "/picture", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: blob });
        if (!r.ok) toast((await r.json().catch(function () { return {}; })).error || "The photo didn't go.");
      }
      closeSheet();
      await loadHome();
      drawHome();
      if (then) then(id);
    }) }, field("What is it?", name), atScreen() ? null : pic, photo, field("Ingredients, one on each line", ingredients), field("What can be done ahead, for Monday prep", ahead), field("Minutes to make", minutes), field("Steps", steps), field("Link", link), h("button", { type: "submit", class: "btn wide" }, "Save")),
    m ? button("btn2 wide", "Remove this meal", confirming("Tap again to remove it", async function () { await change("DELETE", "/api/meals/" + m.id); closeSheet(); })) : null);
    if (!m) name.focus();
  }
  /** Everything this week's meals say can be made ahead, in one list to work through. Ticks stay on this screen. */
  function aheadSheet(days) {
    const key = "booboo-ahead-" + days[0];
    let done = [];
    try { done = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { done = []; }
    const meals = [];
    days.forEach(function (d) { SLOTS.forEach(function (s) { const p = planned(d, s[0]); const m = p && p.meal ? mealOf(p.meal) : null; if (m && m.ahead.length && !meals.some(function (x) { return x.m === m; })) meals.push({ m: m, d: d }); }); });
    const box = h("div", { class: "col" });
    const paintIt = function () {
      clear(box);
      put(box, meals.length ? meals.map(function (x) { return h("section", { class: "card" }, h("p", {}, h("b", {}, x.m.name), h("span", { class: "small q" }, " " + daysWords(x.d))), x.m.ahead.map(function (line) {
        const k = x.m.id + line;
        const on = done.indexOf(k) >= 0;
        return h("div", { class: "trow row" + (on ? " done" : "") }, button("tickbox" + (on ? " on" : ""), on ? "✓" : "", function () { done = on ? done.filter(function (y) { return y !== k; }) : done.concat(k); try { localStorage.setItem(key, JSON.stringify(done)); } catch (e) { /* just for now */ } paintIt(); }, { "aria-label": line, "aria-pressed": String(on) }), h("span", { class: "grow tname" }, line));
      })); }) : h("p", {}, "Nothing to make ahead yet. In a meal, under Change the recipe, add what can be done ahead and it shows here for the week."));
    };
    paintIt();
    sheet("Make ahead", h("p", { class: "q" }, "One at a time. Whatever gets done is a win."), box);
  }

  /** The kitchen screen's page for everything that isn't used every day. */
  function kitchenMore() {
    const tile = function (icon, name, about, act, badge) { return button("card addtile", [h("span", { class: "row tilehead" }, h("span", { class: "tileico" }, navIcon(icon, 1.35)), badge || null), h("b", {}, name), h("span", { class: "small q" }, about)], act); };
    const stopped = S.state.stopped && S.state.stopped.length;
    return kpage("More", h("div", { class: "lgrid tiles3" }, camerasOn() ? tile("cameras", "Cameras", "See who's about", function () { go("cameras"); }) : null, musicOn() ? tile("music", "Music", "Play it on the Sonos", function () { go("music"); }) : null, S.state.heat.linked ? tile("heat", "Heat pumps", "On, off, and the weather", function () { go("heat"); }) : null, hasBusiness() ? tile("business", shortName(businessName()), "Reports and jobs", function () { go("business"); }) : null,
      tile("server", "Server", stopped ? S.state.stopped.join(" and ") + " stopped" : "Plex, Tohyee, CPU and RAM", function () { go("server"); }, stopped ? h("i", { class: "light down" }) : null), tile("colours", "Colours", "Pick how it looks", themeSheet), tile("layout", "Change Home", "Add, move and take off", function () { H.edit = true; go("home"); }),
      tile("rest", "When nobody's here", S.home && S.home.rest === "photos" ? "Shows photos full screen" : "Stays on Home", restSheet)), null);
  }
  function restSheet() {
    const set = function (v) { return doing(async function () { await change("PUT", "/api/home/rest", { rest: v }); closeSheet(); draw(); }); };
    sheet("When nobody's using it", h("p", {}, "After three minutes the kitchen screen:"), button(S.home.rest === "home" ? "btn wide" : "btn2 wide", "Goes back to Home", set("home")), button(S.home.rest === "photos" ? "btn wide" : "btn2 wide", "Shows photos full screen", set("photos")));
  }

  /* ---- The kitchen screen ---- */
  function knav() {
    const alert = S.state.stopped && S.state.stopped.length;
    const items = [["home", "Home"], ["week", "Calendar"], ["meals", "Meals"], ["fridge", "Fridge"], ["lists", "Lists"], ["photo", "Photos"], ["more", "More"]];
    const inMore = ["cameras", "music", "heat", "business", "server"].indexOf(S.page) >= 0;
    return h("nav", { class: "knav" }, items.map(function (x) {
      return button("", [navIcon(x[0], 1.15), h("span", {}, x[1]), x[0] === "more" && alert ? h("i", { class: "light down kbadge" }) : null], function () { go(x[0]); }, { "aria-current": S.page === x[0] || (inMore && x[0] === "more") ? "page" : null });
    }));
  }
  function kpage(title, body, actions, strip) {
    const wide = window.innerWidth > window.innerHeight;
    return h("div", { class: "kitchen" + (wide ? " wide-screen" : "") + (S.dim ? " is-dim" : "") }, h("div", { class: "kin" + (title === null && !wide ? " bleed" : "") },
      title === null ? null : h("header", { class: "khead row" }, h("h1", { class: "t grow" }, title), actions, S.page === "home" ? editButton() : null, button("btn", "+ Add", addSheet)),
      tohyeeWarning(), body, strip, knav()));
  }
  /** On the home page only when there's a new version. It only ever installs the latest release. */
  function updateStrip() {
    if (!S.state.updateReady) return null;
    return h("section", { class: "card row mstrip" }, h("div", { class: "grow" }, h("p", {}, h("b", {}, "New version ready")), h("p", { class: "q small" }, "Takes a couple of minutes, and keeps everything.")), button("btn", "See the update", function () { sheet("Update BooBooHome", updateCard()); }));
  }
  function weekWord(start) { return start === today() ? "The next 7 days" : "From " + sayDate(start); }
  function monthTitle(monthStart) { const d = parse(monthStart); return MONTHS[d.getMonth()] + " " + d.getFullYear(); }
  async function turn(days) {
    S.start = days ? addDays(S.start, days) : today();
    S.week = null;
    draw();
    await loadEvents();
    draw();
  }
  async function turnMonth(delta) {
    S.month = delta ? moveMonth(S.month || today().slice(0, 8) + "01", delta) : today().slice(0, 8) + "01";
    S.monthData = null;
    draw();
    await loadEvents();
    draw();
  }
  /** Tohyee ERP-matching calendar toolbar: prev/next month, Today, Everything/Family/Business filter. */
  function calendarToolbar(withViewToggle) {
    const biz = S.state.tohyee.organisation ? shortName(S.state.tohyee.organisation) : "Business";
    const filter = h("select", { class: "tcal-select", "aria-label": "Show" },
      h("option", { value: "" }, "Everything"),
      h("option", { value: "family" }, "Family"),
      h("option", { value: "business" }, biz));
    filter.value = S.calOnly;
    filter.addEventListener("change", function () { S.calOnly = filter.value; draw(); });
    if (S.calView === "week" && withViewToggle) {
      return h("div", { class: "tcal-bar" },
        button("btn2", "‹", function () { turn(-7); }, { "aria-label": "Earlier week" }),
        h("h2", { class: "t tcal-month" }, weekWord(S.start)),
        button("btn2", "›", function () { turn(7); }, { "aria-label": "Later week" }),
        S.start === today() ? null : button("btn2", "Today", function () { turn(0); }),
        filter,
        button("btn2", atScreen() ? "Month view" : "Month", function () { S.calView = "month"; draw(); }));
    }
    return h("div", { class: "tcal-bar" },
      button("btn2", "‹", function () { turnMonth(-1); }, { "aria-label": "Previous month" }),
      h("h2", { class: "t tcal-month" }, monthTitle(S.month || today().slice(0, 8) + "01")),
      button("btn2", "›", function () { turnMonth(1); }, { "aria-label": "Next month" }),
      button("btn2", "Today", function () { turnMonth(0); }),
      filter,
      withViewToggle ? button("btn2", atScreen() ? "By person" : "Week", function () { S.calView = "week"; draw(); }) : null);
  }
  /** Tohyee ERP-matching Monday-to-Sunday month calendar grid. */
  function tohyeeMonthGrid() {
    const month = S.month || today().slice(0, 8) + "01";
    const t = today();
    const mr = monthRange(month);
    const set = S.monthData;
    const days = [];
    for (let d = mr.first; d <= mr.last; d = addDays(d, 1)) days.push(d);
    const weeks = [];
    for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
    const heads = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    return h("div", { class: "tcal-wrap" }, h("table", { class: "tcal-grid" },
      h("thead", {}, h("tr", {}, heads.map(function (wd) { return h("th", { scope: "col" }, wd); }))),
      h("tbody", {}, weeks.map(function (wk) {
        return h("tr", {}, wk.map(function (d) {
          const other = d.slice(0, 7) !== month.slice(0, 7);
          const isToday = d === t;
          const evs = eventsOn(set, d, S.calOnly);
          const due = jobsOn(set, d, S.calOnly);
          const td = h("td", { class: "tcal-cell" + (other ? " tcal-other" : "") + (isToday ? " tcal-today" : ""), "data-drop": d },
            button("tcal-day", String(Number(d.slice(8))), function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }),
            evs.map(function (e) { return eventButton(e, d, { drag: true, tohyeeTone: true }); }),
            S.calOnly === "business" ? null : dueOn(d).map(dueLine), jobsLine(due));
          return td;
        }));
      }))));
  }
  /** Tohyee ERP-matching mobile agenda for the selected month. */
  function tohyeeMonthAgenda() {
    const month = S.month || today().slice(0, 8) + "01";
    const t = today();
    const mr = monthRange(month);
    const set = S.monthData;
    const busy = [];
    for (let d = mr.first; d <= mr.last; d = addDays(d, 1)) {
      if (d.slice(0, 7) !== month.slice(0, 7)) continue;
      if (eventsOn(set, d, S.calOnly).length || jobsOn(set, d, S.calOnly) || (S.calOnly !== "business" && dueOn(d).length)) busy.push(d);
    }
    if (!set) return h("p", { class: "q" }, "Loading…");
    if (!busy.length) return h("section", { class: "card" }, h("p", { class: "q" }, "Nothing this month."));
    return h("section", { class: "card" }, h("ul", { class: "tcal-agenda" }, busy.map(function (d) {
      const evs = eventsOn(set, d, S.calOnly);
      const due = jobsOn(set, d, S.calOnly);
      return h("li", {},
        h("div", { class: "row" }, h("strong", { class: "grow" }, d === t ? "Today · " + sayDate(d) : sayDate(d)), button("plus", "+", function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) })),
        h("div", { class: "col" }, evs.map(function (e) { return eventButton(e, d, { names: true, tohyeeTone: true }); }), S.calOnly === "business" ? null : dueOn(d).map(dueLine), jobsLine(due)));
    })));
  }
  let slide = 0;
  let order = [];
  function pictures() {
    const ids = S.photos.map(function (p) { return p.id; });
    order = order.filter(function (id) { return ids.indexOf(id) >= 0; });
    const extra = ids.filter(function (id) { return order.indexOf(id) < 0; });
    // New photos turn up next; the rest are shuffled.
    if (!order.length) for (let i = extra.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); const x = extra[i]; extra[i] = extra[j]; extra[j] = x; }
    order.splice.apply(order, [slide + 1, 0].concat(extra));
    return order;
  }
  function currentPhoto() { const p = pictures(); const id = p.length ? p[slide % p.length] : null; return id ? S.photos.filter(function (x) { return x.id === id; })[0] || null : null; }

  /* Can this screen play video? Three made-up clips, each played twice, counting the pictures that were really drawn. */
  function tryClip(video, src) {
    return new Promise(function (resolve) {
      let started = 0;
      let slow = null;
      const finish = function (result) { clearTimeout(slow); video.onplaying = null; video.onerror = null; resolve(result); };
      const counts = function () { const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null; return q ? q.totalVideoFrames - q.droppedVideoFrames : null; };
      slow = setTimeout(function () { finish({ words: "didn't start" }); }, 15000);
      video.onerror = function () { finish({ words: "can't be played" }); };
      video.onplaying = function () {
        if (started) return;
        started = Date.now();
        const before = counts();
        clearTimeout(slow);
        slow = setTimeout(function () {
          const after = counts();
          // Sound could play with no picture, so a clip with no size didn't work.
          if (!video.videoWidth) return finish({ words: "can't be played" });
          if (before === null) return finish({ words: "played, but this screen can't say how smoothly" });
          const rate = Math.round((after - before) / ((Date.now() - started) / 1000));
          finish({ words: (rate >= 27 ? "smooth" : rate >= 20 ? "a little jerky" : "jerky") + " (" + rate + " of 30 pictures a second)" });
        }, 8000);
      };
      video.src = src;
      const playing = video.play();
      if (playing) playing.catch(function () { /* onerror or the time limit says so */ });
    });
  }
  async function tryVideos() {
    const clips = [["small", "Smaller copy"], ["full", "Full-size copy"], ["phone", "iPhone format, not converted"]];
    const video = h("video", { playsinline: true });
    video.muted = true;
    video.loop = true;
    const says = h("p", {});
    const page = h("div", { class: "trying" }, video, says);
    closeSheet();
    over.appendChild(page);
    const results = [];
    for (let i = 0; i < clips.length; i += 1) {
      says.textContent = i + 1 + " of " + clips.length + ": " + clips[i][1];
      const r = await tryClip(video, "/try/" + clips[i][0] + ".mp4");
      results.push(h("p", {}, h("b", {}, clips[i][1] + ": "), r.words));
    }
    video.removeAttribute("src");
    video.load();
    if (page.parentNode !== over) return; // something else came up over it
    sheet("Videos on this screen", results, h("p", { class: "q" }, "Did they look smooth to you? Take a photo of this page to keep it."), button("btn wide", "Done", closeSheet));
  }

  const kitchen = {
    photo: function () {
      const wide = window.innerWidth > window.innerHeight;
      const first = currentPhoto();
      const e = nextEvent();
      const w = S.weather;
      const later = now().getHours() >= 14;
      const pack = w && (later ? w.packTomorrow : w.packToday);
      const open = button("show", first ? "" : null, null, { "aria-label": "Open home", id: "show" });
      let y0 = null;
      open.addEventListener("click", function () { go("home"); });
      open.addEventListener("touchstart", function (t) { y0 = t.touches[0]; }, { passive: true });
      open.addEventListener("touchend", function (t) { const y = t.changedTouches[0]; if (y0 && Math.abs(y.clientX - y0.clientX) + Math.abs(y.clientY - y0.clientY) > 60) go("home"); });
      if (first) showPhoto(open, first);
      return h("div", { class: "kitchen" + (wide ? " wide-screen" : "") + (S.dim ? " is-dim" : "") }, open,
        h("div", { class: "showcards" },
          h("div", { class: "card" }, h("p", { class: "t big", id: "clock" }, clockTime(now())), h("p", {}, sayDate(today()) + (w ? ", " + w.now.temp + "°" : ""))),
          pack ? h("div", { class: "card col" }, h("p", { class: "q" }, later ? "Pack for tomorrow" : "Clothes for today"), bigger(pack.wear, 1.4), pack.extra ? h("p", {}, "Plus " + pack.extra) : null) : null,
          e ? h("div", { class: "card" + (pack ? " full" : "") }, h("p", { class: "q" }, "Next: " + sayDay(e.date) + (e.startTime ? ", " + sayTime(e.startTime) : "")), bigger(e.title, 1.4)) : null,
          first ? null : h("div", { class: "card full" }, bigger("Your photos will show here", 1.4), h("p", {}, "Add some from your phone, under Photos. Tap anywhere to open the calendar."))));
    },
    home: function () { return kpage(heroButtons() ? null : greeting(), homeBody(), null, [updateStrip()]); },
    meals: mealsPage,
    fridge: fridgePage,
    lists: listsPage,
    more: kitchenMore,
    week: function () {
      if (S.calView !== "week") {
        return kpage("Shared calendar", h("div", { class: "col grow fits" }, calendarToolbar(true), tohyeeMonthGrid()), null);
      }
      const people = S.state.people;
      const set = S.week;
      const days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(S.start, i); });
      const cols = [{ id: "", name: "Everyone", colour: null }].concat(people);
      const table = h("table", {}, h("thead", {}, h("tr", {}, sized(h("th", {}), "4.4rem"), cols.map(function (p) { return h("th", { class: "t " + (p.id ? "c" + p.colour : ""), scope: "col" }, p.id ? [h("i", { class: "dot" }), " "] : null, p.name); }), h("th", { class: "t", scope: "col" }, "Dinner"))),
        h("tbody", {}, days.map(function (d) {
          const day = parse(d);
          return h("tr", {}, h("th", { class: "t" + (d === today() ? " on" : ""), scope: "row" }, DAYS[day.getDay()], h("br"), day.getDate()),
            cols.map(function (p) {
              const mine = eventsOn(set, d, S.calOnly).filter(function (e) { const who = e.people.filter(person); return p.id ? who.indexOf(p.id) >= 0 : !who.length; });
              const cell = h("div", { class: "cell", "data-drop": d + "|" + p.id }, mine.map(function (e) { return eventButton(e, d, { drag: true, person: p.id || null }); }), dueOn(d).filter(function (x) { return (person(x.person) ? x.person : "") === p.id; }).map(dueLine), p.id ? null : jobsLine(jobsOn(set, d, S.calOnly)));
              cell.addEventListener("click", function (c) { if (c.target === cell) eventSheet(null, { date: d, people: p.id ? [p.id] : [] }); });
              return h("td", {}, cell);
            }), h("td", {}, dinnerCell(d)));
        })));
      if (cols.length > 6) table.style.minWidth = 5 + (cols.length + 1) * 8 + "rem";
      return kpage("Shared calendar", h("div", { class: "col grow fits" }, calendarToolbar(true), h("div", { class: "wk" }, table)), null);
    },
    server: function () {
      const body = serverBody();
      if (S.state.screen && V.now) body.querySelector(".mon-system").appendChild(h("section", { class: "card row full" }, h("div", { class: "grow" }, bigger("Can this screen play videos?", 1.4), h("p", { class: "q" }, "Plays three short, grainy test clips with no sound. Takes half a minute.")), button("btn", "Try it", doing(tryVideos))));
      return kpage("Server", body, null);
    },
    music: function () { return kpage("Music", musicBody(), null); },
    cameras: function () { return kpage("Cameras", camerasBody(), null); },
    heat: function () { return kpage("Heat pumps", heatBody(), null); },
    business: function () { return kpage(businessName(), businessCards(), null); },
  };
  function sized(node, width) { node.style.width = width; return node; }
  function greeting() { const x = now().getHours(); return x < 12 ? "Good morning" : x < 17 ? "Good afternoon" : "Good evening"; }
  function coverButton(label) {
    const b = button("", "", function () { go("photo"); }, { "aria-label": label });
    b.style.cssText = "position:absolute;top:0;left:0;width:100%;height:100%";
    return b;
  }
  function photoImage(src, focus) { const i = h("img", { src: src, alt: "" }); if (focus && focus.fill) i.style.objectPosition = focus.x + "% " + focus.y + "%"; return i; }
  /** A photo in Home's small tile. When filling the tile would cut most of it off, all of it shows, on a soft copy of itself. */
  function smallPhoto(p, then) {
    const pic = h("div", { class: "spic" });
    const img = photoImage("/photos/" + p.id + ".jpg", p.focus);
    img.onload = function () {
      if (then) then(pic);
      const box = pic.parentNode;
      if (!box || !box.clientHeight) return;
      const r = (img.naturalWidth / img.naturalHeight) / (box.clientWidth / box.clientHeight);
      if (Math.min(r, 1 / r) > 0.6) return;
      img.className = "whole";
      pic.insertBefore(h("img", { src: "/photos/" + p.id + "-b.jpg", alt: "" }), img);
    };
    pic.appendChild(img);
    return pic;
  }
  function hasBusiness() { return Boolean(S.state.reports.picked || (S.state.tohyee.linked && S.state.tohyee.summary)); }
  function businessName() { return S.state.tohyee.organisation || S.state.reports.organisation || "Business"; }
  function count(value, label) { return h("section", { class: "card" }, bigger(String(value), 2.6), h("p", {}, label)); }
  /** Workshop at a glance: how many jobs are at each stage, and the most pressing ones. Jobs are moved in Tohyee. */
  function workshopSummary(w, week, orders) {
    const mark = { overdue: ["c4", "Overdue"], rush: ["c2", "Rush"], soon: ["c5", "Due soon"], slow: ["c1", "Sitting a while"] };
    return h("section", {}, h("h2", { class: "t rhead" }, "Workshop"),
      h("p", { class: "q rwhen" }, [w.open + " open", w.late ? w.late + " late" : null, w.dueToday ? w.dueToday + " due today" : null, week + " due in the next 7 days", w.finishedThisWeek + " finished this week"].filter(Boolean).join(" · ")),
      !w.open ? h("p", { class: "card" }, "No jobs open.") : null,
      h("div", { class: "rgrid" }, w.stages.map(function (x) { return count(x.jobs, x.waiting); }), orders === null ? null : count(orders, "Orders to send")),
      w.next.length ? h("h3", { class: "t wnext" }, "Most pressing") : null,
      h("div", { class: "rgrid wjobs" }, w.next.map(function (x) {
        const m = mark[x.level];
        return h("section", { class: "card" + (m ? " wmark " + m[0] : "") }, h("p", {}, h("b", {}, x.what)), h("p", {}, x.waiting), h("p", { class: "small q" }, (x.level === "soon" && x.dueOn ? "Due soon: " + sayDate(x.dueOn) : [m ? m[1] : null, x.dueOn ? (m ? "due " : "Due ") + sayDate(x.dueOn) : null].filter(Boolean).join(", ")) || "No due day"));
      })));
  }
  function businessCards() {
    const picked = S.state.reports.picked;
    if (picked && Date.now() - (S.reportsAt || 0) > 60000) {
      const was = JSON.stringify(S.reports);
      S.reportsAt = Date.now();
      loadReports().then(function () { if (S.page === "business" && JSON.stringify(S.reports) !== was) draw(); });
    }
    const s = S.state.tohyee.linked ? S.state.tohyee.summary : null;
    const w = s && s.workshop;
    let week = 0;
    if (S.near && S.near.jobsDue) for (let i = 0; i < 7; i += 1) week += jobsOn(S.near, addDays(today(), i));
    const jobs = w ? [[week, "Jobs due in the next 7 days"], [w.dueToday, "Jobs due today"], [w.late, "Jobs running late"], [w.open, "Jobs open"], [w.kitsOut, "Kits out with customers"], [w.awayAtSuppliers, "Away at suppliers"], [w.finishedThisWeek, "Finished this week"]] : [];
    // With a report on the page, only the jobs it can't show, so nothing is counted twice.
    const list = !s ? [] : picked ? jobs.slice(0, 1).concat(jobs.slice(2, 5)) : [[s.ordersToSend, "Orders to send"]].concat(jobs);
    const r = S.reports;
    // A Tohyee that sends the stages gets the Workshop summary, and its counts aren't said twice.
    const shop = w && w.stages ? workshopSummary(w, week, picked ? null : s.ordersToSend) : null;
    const counts = shop ? [] : list;
    return h("div", { class: "reports" },
      shop,
      r && r.problem ? h("p", { class: "warn small" }, r.problem) : null,
      picked && !r ? h("p", { class: "q" }, "Getting your reports…") : null,
      r ? r.reports.map(report) : null,
      counts.length ? h("section", {}, picked ? h("h2", { class: "t rhead" }, "Jobs") : null, h("div", { class: "rgrid" }, counts.map(function (x) { return count(x[0], x[1]); }))) : null,
      !picked && !s ? h("p", {}, "Nothing to show yet.") : null,
      h("p", { class: "small q" }, "From Tohyee." + (r && r.hidden ? " Dollar amounts are left out here." : !picked ? " Never customers or money." : "")));
  }
  function report(r) {
    const some = r.tiles.length;
    return h("section", {}, h("h2", { class: "t rhead" }, r.name + (r.page ? ": " + r.page : "")), h("p", { class: "small q rwhen" }, "Checked " + agoWords(r.at)),
      r.gone ? h("p", { class: "card" }, "This report isn't shared with BooBooHome any more. Pick again under Tohyee reports.") : null,
      some ? reportRows(r.tiles) : r.gone ? null : h("p", { class: "card" }, "Nothing on this page can show here."),
      r.elsewhere ? h("p", { class: "small q" }, r.elsewhere + (r.elsewhere === 1 ? " more part of it only shows" : " more parts of it only show") + " in Tohyee.") : null);
  }
  /** Numbers that sit together share a row evenly, however many are left once money is out. */
  function reportRows(tiles) {
    const rows = [];
    tiles.forEach(function (x) {
      const small = x.kind === "numbers";
      const last = rows[rows.length - 1];
      if (last && last.small === small) last.tiles.push(x);
      else rows.push({ small: small, tiles: [x] });
    });
    return h("div", { class: "rrows" }, rows.map(function (row) { return h("div", { class: "rgrid" + (row.small && row.tiles.length % 4 === 3 ? " three" : row.small && row.tiles.length === 2 ? " pairs" : "") }, row.tiles.map(reportTile)); }));
  }
  function agoWords(at) {
    const d = new Date(at + S.skew);
    return iso(d) === today() ? "at " + clockTime(d) + (d.getHours() < 12 ? " am" : " pm") : sayDate(iso(d));
  }
  function reportTile(x) {
    const head = [h("p", {}, h("b", {}, x.title)), x.about ? h("p", { class: "small q" }, x.about) : null];
    if (x.kind === "numbers") {
      return h("section", { class: "card" }, x.items.map(function (i, n) { return [bigger(i.value, 2.6), x.items.length > 1 ? h("p", {}, i.label) : n === 0 ? head[0] : null, i.before ? h("p", { class: "small q" }, i.before) : null]; }), x.items.length > 1 ? head : head[1]);
    }
    if (x.kind === "trouble") return h("section", { class: "card" }, head, h("p", { class: "q" }, "Tohyee couldn't work this one out."));
    const more = x.more ? h("p", { class: "small q" }, "and " + x.more + " more in Tohyee") : null;
    if (x.kind === "table") {
      return h("section", { class: "card full" }, head, h("table", { class: "rtable" }, h("thead", {}, h("tr", {}, x.heads.map(function (c) { return h("th", { class: c.figure ? "fig" : "" }, c.words); }))),
        h("tbody", {}, x.rows.map(function (row) { return h("tr", {}, row.map(function (cell, i) { return h("td", { class: x.heads[i].figure ? "fig" : "" }, cell); })); }))), more);
    }
    if (!x.series[0].points.length) return h("section", { class: "card two" }, head, h("p", { class: "q" }, "Nothing yet."));
    return h("section", { class: "card two" }, head, x.series.map(function (s) {
      return [x.series.length > 1 ? h("p", { class: "small rname" }, s.label) : null, x.kind === "columns"
        ? h("div", { class: "rcols" }, s.points.map(function (p) { return h("div", {}, h("span", { class: "small" }, p.value), sizedBar(p.share, "height"), h("span", { class: "small q" }, p.name)); }))
        : h("div", { class: "rbars" }, s.points.map(function (p) { return h("div", {}, h("div", { class: "row" }, h("span", { class: "grow" }, p.name), h("b", {}, p.value)), h("div", { class: "bar" }, sizedBar(p.share, "width"))); }))];
    }), x.kind === "columns" ? null : more);
  }
  function sizedBar(share, way) { const i = h("i", {}); i.style[way] = way === "height" ? share * 7 + "rem" : share * 100 + "%"; return i; }
  function showPhoto(holder, photo) {
    if (!photo) return;
    const img = new Image();
    img.alt = "";
    img.onload = function () {
      const same = (img.naturalHeight > img.naturalWidth) === (window.innerHeight > window.innerWidth);
      const f = photo.focus;
      const fill = f ? f.fill : same;
      const back = h("img", { src: "/photos/" + photo.id + "-b.jpg", alt: "", class: "soft" });
      const next = h("div", { class: "pic" }, fill ? null : back, img);
      img.style.objectFit = fill ? "cover" : "contain";
      if (f && f.fill) img.style.objectPosition = f.x + "% " + f.y + "%";
      const old = Array.prototype.slice.call(holder.querySelectorAll(".pic"));
      holder.appendChild(next);
      setTimeout(function () { next.className = "pic in"; }, 30);
      setTimeout(function () { old.forEach(function (o) { if (o.parentNode) o.parentNode.removeChild(o); }); }, 1400);
    };
    img.src = "/photos/" + photo.id + ".jpg";
  }

  /* ---- Phones ---- */
  function ptabs() {
    return h("nav", { class: "tabs" }, [["home", "Home"], ["week", "Calendar"], ["meals", "Meals"], ["lists", "Lists"], ["photos", "Photos"], ["more", "More"]].map(function (x) {
      return button("", [navIcon(x[0], 1.2), h("span", {}, x[1])], function () { go(x[0]); }, { "aria-current": S.page === x[0] || (S.page === "fridge" && x[0] === "meals") ? "page" : null });
    }));
  }
  function ppage(title, action) {
    const main = h("main", { class: "phone col" }, h("div", { class: "row" }, h("h1", { class: "t grow" }, title), action), tohyeeWarning());
    for (let i = 2; i < arguments.length; i += 1) put(main, arguments[i]);
    return h("div", {}, main, ptabs());
  }
  function dayList(set, dates, options) {
    return h("section", { class: "card" }, dates.map(function (d) {
      const day = parse(d);
      const list = eventsOn(set, d);
      return h("div", { class: "day" }, h("p", { class: "t" }, h("b", {}, options && options.words ? d === today() ? "Today" : DAYS[day.getDay()] : DAYS[day.getDay()]), h("br"), h("span", { class: "q small" }, day.getDate() + " " + MONTHS[day.getMonth()].slice(0, 3))),
        h("div", { class: "col" }, list.length ? list.map(function (e) { return eventButton(e, d, { names: true, tohyeeTone: true }); }) : dueOn(d).length ? null : h("p", { class: "q" }, set ? "Nothing on" : "Loading…"), dueOn(d).map(dueLine), jobsLine(jobsOn(set, d)), options && options.dinner ? button("pdinner small", [h("span", { class: "q" }, "Dinner  "), planned(d, "dinner") ? mealName(planned(d, "dinner")) : "+"], function () { if (planned(d, "dinner")) dinnerSheet(d, "dinner"); else pickMeal(d, "dinner"); }) : null),
        button("plus", "+", function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }));
    }));
  }
  const phone = {
    home: function () {
      if (!S.home) return ppage(greeting(), null, h("p", { class: "q" }, "Loading…"));
      return ppage(h("span", { class: "greet" }, greeting()), [editButton(), button("btn", "+", addSheet, { "aria-label": "Add" })], H.edit ? null : nextStep(), homeBody());
    },
    meals: mealsPage,
    fridge: fridgePage,
    lists: listsPage,
    week: function () {
      return ppage("Shared calendar", button("btn", "+ Add", function () { eventSheet(null, { date: today() }); }), calendarToolbar(true),
        S.calView === "week" ? dayList(S.week, [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(S.start, i); }), { dinner: true }) : tohyeeMonthAgenda());
    },
    photos: photosPage,
    server: function () { return ppage("Server", button("btn2", "Back", function () { go("more"); }), serverBody()); },
    music: function () { return ppage("Music", null, musicBody()); },
    cameras: function () { return ppage("Cameras", button("btn2", "Back", function () { go("more"); }), camerasBody()); },
    heat: function () { return ppage("Heat pumps", button("btn2", "Back", function () { go("more"); }), heatBody()); },
    more: function () {
      const admin = S.state.me.role === "admin";
      const item = function (name, about, act) { return button("link", [h("span", { class: "grow" }, name, about ? h("span", { class: "q small" }, h("br"), about) : null), h("span", { class: "chev", "aria-hidden": "true" }, "›")], act); };
      const s = S.state;
      const shortcuts = [
        s.cameras.linked ? item("Cameras", "See who's about", function () { go("cameras"); }) : null,
        s.heat.linked ? item("Heat pumps", "On, off, and following the weather", function () { go("heat"); }) : null,
        musicOn() ? item("Music", "Play it on your speakers", function () { go("music"); }) : null,
        hasBusiness() ? item(shortName(businessName()), s.reports.picked ? "Reports, orders and jobs" : "Orders and jobs", function () { go("business"); }) : null,
      ].filter(Boolean);
      return ppage("More", null,
        shortcuts.length ? [h("h2", { class: "msect" }, "Around the house"), h("section", { class: "card" }, shortcuts)] : null,
        admin ? [h("h2", { class: "msect" }, "Set up"), h("section", { class: "card" },
          item("Family", s.people.length ? s.people.map(function (p) { return p.name; }).join(", ") : "Add who's at home, and pets", peopleSheet),
          item("Kitchen screen", s.screens ? (s.screens === 1 ? "Linked" : s.screens + " linked") : "Link the screen on the wall", doing(screensSheet)),
          item("Logins", "Add someone's phone", doing(loginsSheet)),
          item("Weather", s.household.place || "Pick your town", placeSheet),
          item("House pictures", s.house ? "Added" : "Your own house on Home", houseSheet),
          item("Work photos in Tohyee", "Let Tohyee show the Work folder", doing(workShareSheet)),
          item("Your AI and the fridge", "Let it see and update what's in", doing(aiFridgeSheet)),
          item("Tohyee calendar", s.tohyee.linked ? "Linked to " + (s.tohyee.organisation || "Tohyee") : "Not linked", tohyeeSheet),
          item("Tohyee reports", s.reports.linked ? s.reports.picked + " picked" : "Show a report from Analytics", doing(reportsSheet)),
          item("Plex music", s.music.plex.linked ? "Linked to " + s.music.plex.name : "Play it on your Sonos speakers", plexSheet),
          item("Tapo hub", s.heat.linked ? "Linked, for the heat pumps" : "Turn heat pumps on and off", hubSheet),
          item("Eufy cameras", s.cameras.linked ? s.cameras.count === 1 ? "1 camera" : s.cameras.count + " cameras" : "See them here", eufySheet))] : null,
        h("h2", { class: "msect" }, "Account and server"),
        h("section", { class: "card" }, item("Colours", null, themeSheet), item("Change my password", null, passwordSheet), admin ? item("Server", s.stopped && s.stopped.length ? s.stopped.join(" and ") + (s.stopped.length > 1 ? " have" : " has") + " stopped" : "Plex, Tohyee, CPU and RAM", function () { go("server"); }) : null, admin ? item("About the server", s.updateReady ? "A new version is ready" : "Updates and backups", doing(serverSheet)) : null),
        button("btn2 wide", "Sign out", doing(async function () { await api("POST", "/api/sign-out", {}); stopLive(); S.page = ""; await load(); })),
        s.weather || s.household.place ? h("p", { class: "small q" }, "Weather from Open-Meteo.com (CC BY 4.0)") : null);
    },
    business: function () { return ppage(businessName(), null, businessCards()); },
  };

  /** One thing at a time to finish setting up, for the person who set it up. */
  function nextStep() {
    const s = S.state;
    if (s.me.role !== "admin") return null;
    let later = [];
    try { later = JSON.parse(localStorage.getItem("booboo-later") || "[]"); } catch (e) { later = []; }
    const steps = [
      ["update-" + s.version, s.updateReady, "There's a new BooBooHome", "It takes a couple of minutes, and keeps everything you have.", "See the update", doing(serverSheet)],
      ["people", !s.people.length, "Who's at home?", "Add your family and pets, so each gets a column.", "Add them", peopleSheet],
      ["place", !s.household.place, "Where's home?", "Pick your town for the weather and what to pack.", "Pick your town", placeSheet],
      ["photos", !S.photos.length, "Add a few photos", "They show full screen in the kitchen.", "Go to photos", function () { go("photos"); }],
      ["screen", !s.screens, "Link the kitchen screen", "Takes a minute, standing in front of it.", "Show me how", doing(screensSheet)],
      ["tohyee", !s.tohyee.linked, "Use Tohyee's calendar", "Then both always show the same thing.", "Link it", tohyeeSheet],
    ].filter(function (x) { return x[1] && later.indexOf(x[0]) < 0; });
    const x = steps[0];
    if (!x) return null;
    return h("section", { class: "card col" }, h("p", { class: "q" }, "Next step"), bigger(x[2], 1.5), h("p", {}, x[3]), h("div", { class: "row" }, button("btn", x[4], x[5]), button("btn2", "Not now", function () {
      try { localStorage.setItem("booboo-later", JSON.stringify(later.concat(x[0]))); } catch (e) { /* it will ask again next time */ }
      draw();
    })));
  }

  /* ---- Photos: Personal, Work and the frame's ---- */
  const L = { tab: "personal", only: "", album: "", month: "", shapes: {}, grid: null, pick: null, send: null, menu: false };
  const gridKey = function () { return [L.tab, L.only, L.album, L.month].join("|"); };
  const pictureOf = function (x, size) { return "/library/" + x.id + "/" + size + ".jpg"; };
  const plural = function (n, one, many) { return n.toLocaleString() + " " + (n === 1 ? one : many || one + "s"); };
  function drawPhotos() { if (S.page === "photos" && !over.firstChild) draw(); }
  /** Forgets what's shown, so the next draw asks again. */
  function freshPhotos() { L.grid = null; L.shapes = {}; }
  async function loadShape(folder) {
    try { L.shapes[folder] = await api("GET", "/api/library/shape?folder=" + folder); } catch (e) { note(e); }
  }
  function photosPage() {
    const about = S.state.library;
    if (!about.chosen) return framePage();
    const folder = L.tab === "frame" ? null : L.tab;
    if (folder && !L.shapes[folder]) { L.shapes[folder] = { months: [], albums: [], screens: 0, unpicked: 0 }; loadShape(folder).then(drawPhotos); }
    if (!L.grid || L.grid.key !== gridKey()) L.grid = makeGrid();
    const shape = folder ? L.shapes[folder] : null;
    const show = function (change) { return function () { Object.assign(L, change); L.grid = null; stopPicking(); draw(); window.scrollTo(0, 0); }; };
    const tabs = h("div", { class: "chips" }, [["personal", "Personal"], ["work", "Work"], ["frame", "Frame"]].map(function (t) { return button("chip", t[1] + (about.counts[t[0]] ? " " + about.counts[t[0]].toLocaleString() : ""), show({ tab: t[0], album: "", month: "", only: "" }), { "aria-pressed": String(L.tab === t[0]) }); }));
    const trouble = [about.problem, about.moving ? "Your photos are moving to their new place: " + about.moving.done + " of " + about.moving.total + "." : "", about.low ? "The drive your photos are on is getting full." : "", about.hasCopy ? about.copyProblem : "There's no second copy of these yet, so keep your originals."].filter(Boolean);
    const input = h("input", { type: "file", accept: "image/*,video/*", multiple: true, hidden: true });
    input.addEventListener("change", function () { const files = Array.prototype.slice.call(input.files); input.value = ""; if (files.length) sendSheet(files); });
    const admin = S.state.me.role === "admin";
    const finding = L.find || L.month || L.only;
    const page = ppage("Photos", L.pick ? button("btn2", "Done", function () { stopPicking(); }) : [L.grid.items.length ? button("btn2", "Select", function () { startPicking(); }) : null, L.send ? null : button("btn", "+ Add", function () { input.click(); }, { id: "add-photos", "aria-label": "Add photos from this phone" })],
      trouble.map(function (x) { return quietly(x); }), input,
      L.send ? sendCard() : null, tabs,
      h("div", { class: "chips slide" }, button("chip tint", "♥ Pick for the frame", function () { swipeFrame(folder || "personal"); }), admin && folder ? button("chip tint", "Tidy up", tidySheet) : null, folder ? button("chip tint", "Find", function () { if (finding) { L.find = false; show({ month: "", only: "" })(); } else { L.find = true; draw(); } }, { "aria-expanded": String(Boolean(finding)) }) : null),
      shape && (shape.albums.length || L.album) ? h("div", { class: "chips slide" }, button("chip", "All", show({ album: "" }), { "aria-pressed": String(!L.album) }), shape.albums.map(function (a) { return button("chip", a.name + " " + a.n, show({ album: a.name, month: "" }), { "aria-pressed": String(L.album === a.name) }); })) : null,
      shape && finding ? h("div", { class: "pair" }, chooser("Month", [["", "All months"]].concat(shape.months.map(function (m) { return [m.month, monthName(m.month) + " (" + m.n + ")"]; })), L.month, function (v) { show({ month: v })(); }),
        chooser("Show", [["", "Everything"], ["photo", "Photos"], ["video", "Videos"], ["frame", "On the frame"], ["screens", "Screenshots"]], L.only, function (v) { show({ only: v })(); })) : null,
      L.grid.el);
    if (L.pick) page.appendChild(pickBar());
    dropHere(page);
    return page;
  }
  /** Something worth knowing once. Closing it hides it for a fortnight. */
  function quietly(words) {
    const key = "booboo-heard-" + words.replace(/\d+/g, "").slice(0, 60);
    try { if (Date.now() - (+localStorage.getItem(key) || 0) < 14 * 86400000) return null; } catch (e) { /* show it */ }
    const box = h("div", { class: "small warn row" }, h("p", { class: "grow" }, words), button("vbtn", "×", function () { try { localStorage.setItem(key, String(Date.now())); } catch (e) { /* it comes back */ } box.parentNode.removeChild(box); }, { "aria-label": "Close" }));
    return box;
  }
  function chooser(label, options, value, act) {
    const s = h("select", { "aria-label": label, class: "mini" }, options.map(function (o) { return h("option", { value: o[0], selected: o[0] === value }, o[1]); }));
    s.addEventListener("change", function () { act(s.value); });
    return s;
  }
  function monthName(m) { return MONTHS[+m.slice(5, 7) - 1] + " " + m.slice(0, 4); }
  /** On a computer, photos can be dragged onto the page. */
  function dropHere(page) {
    page.addEventListener("dragover", function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0) e.preventDefault(); });
    page.addEventListener("drop", function (e) {
      const files = Array.prototype.filter.call(e.dataTransfer ? e.dataTransfer.files : [], function (f) { return /^(image|video)\//.test(f.type) || /\.(heic|heif|dng|mov)$/i.test(f.name); });
      if (e.dataTransfer && e.dataTransfer.files.length) e.preventDefault();
      if (files.length && !L.send) sendSheet(files);
    });
  }

  /* The grid keeps its own place on the page: choosing, scrolling and loading more never draw it again from the start. */
  function makeGrid() {
    const g = { key: gridKey(), tab: L.tab, el: h("div", { class: "col lib" }), items: [], cells: {}, months: {}, more: null, busy: false, begun: false };
    const end = h("p", { class: "q", "aria-live": "polite" }, "Loading…");
    g.el.appendChild(end);
    const load = async function () {
      if (g.busy || (g.begun && !g.more)) return;
      g.busy = true;
      try {
        let r;
        if (g.tab === "frame") {
          await loadPhotos();
          r = { items: S.photos.map(function (p) { return { id: p.id, kind: "photo", taken: p.taken, name: p.name, addedBy: p.addedBy, focus: p.focus, onFrame: true, copy: true }; }), more: null };
        } else {
          const q = "folder=" + g.tab + (L.only ? "&only=" + L.only : "") + (L.album ? "&album=" + encodeURIComponent(L.album) : "") + (g.more ? "&before=" + g.more : "") + (L.month ? "&month=" + L.month : "");
          r = await api("GET", "/api/library?" + q);
          S.state.library = r.about;
        }
        const first = !g.begun;
        g.begun = true;
        g.more = r.more;
        r.items.forEach(function (x) { if (!g.cells[x.id]) { g.items.push(x); addCell(g, x, end); } });
        end.textContent = g.more ? "Loading…" : g.items.length ? "" : g.tab === "frame" ? "None yet. Tap Pick for the frame, and swipe the ones you love." : "None here yet.";
        end.hidden = !end.textContent;
        g.busy = false;
        if (first) drawPhotos();
        if (g.more && document.contains(end) && end.getBoundingClientRect().top < window.innerHeight + 1200) load();
      } catch (e) {
        g.busy = false;
        note(e);
        end.textContent = "";
        end.hidden = false;
        put(end, [e.message + " ", button("btn2", "Try again", function () { end.textContent = "Loading…"; load(); })]);
      }
    };
    g.load = load;
    if (window.IntersectionObserver) new IntersectionObserver(function (seen) { if (seen.some(function (s) { return s.isIntersecting; })) load(); }, { rootMargin: "1200px" }).observe(end);
    load();
    dragPick(g);
    return g;
  }
  function addCell(g, x, end) {
    const d = new Date(x.taken);
    const key = d.getFullYear() + "-" + pad(d.getMonth() + 1);
    let m = g.months[key];
    if (!m) {
      const box = h("div", { class: "photos" });
      const all = button("btn2 mini all", "All", function () { pickMonth(g, key); }, { "aria-label": "Choose all of " + monthName(key) });
      m = g.months[key] = { box: box, el: h("section", {}, h("div", { class: "row mhead" }, h("h2", { class: "month grow" }, monthName(key)), all), box) };
      g.el.insertBefore(m.el, end);
    }
    const cell = button("", null, null, { "data-id": x.id, "aria-label": (x.kind === "video" ? "Video, " : "Photo, ") + d.getDate() + " " + monthName(key) });
    cell.appendChild(cellPicture(x));
    if (x.kind === "video") cell.appendChild(h("span", { class: "play", "aria-hidden": "true" }, "▶"));
    g.cells[x.id] = cell;
    m.box.appendChild(cell);
    markCell(g, x);
    cell.addEventListener("click", function (e) {
      if (g.quiet) return;
      if (L.pick) return pickTo(g, x, e.shiftKey);
      openViewer(g, g.items.indexOf(x));
    });
    let held = null;
    let at = null;
    const let_go = function () { clearTimeout(held); held = null; };
    cell.addEventListener("pointerdown", function (e) {
      if (L.pick || e.button) return;
      at = [e.clientX, e.clientY];
      held = setTimeout(function () { held = null; g.quiet = true; setTimeout(function () { g.quiet = false; }, 700); startPicking(x); if (navigator.vibrate) try { navigator.vibrate(12); } catch (n) { /* no buzz */ } }, 430);
    });
    cell.addEventListener("pointermove", function (e) { if (held && Math.abs(e.clientX - at[0]) + Math.abs(e.clientY - at[1]) > 12) let_go(); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (n) { cell.addEventListener(n, let_go); });
    cell.addEventListener("contextmenu", function (e) { if (matchMedia("(pointer: coarse)").matches) e.preventDefault(); });
  }
  function cellPicture(x) {
    const name = function () { return h("span", { class: "vid small" }, h("span", { class: "one" }, x.name)); };
    if (x.kind === "video" && !x.poster) return name();
    return h("img", { src: pictureOf(x, "s"), alt: "", loading: "lazy", draggable: "false", onerror: function (e) { if (e.target.parentNode) e.target.parentNode.replaceChild(name(), e.target); } });
  }
  function markCell(g, x) {
    const c = g.cells[x.id];
    if (!c) return;
    c.className = (x.onFrame && !x.copy ? "loved " : "") + (L.pick && L.pick[x.id] ? "picked" : "");
    if (L.pick) c.setAttribute("aria-pressed", String(Boolean(L.pick[x.id]))); else c.removeAttribute("aria-pressed");
  }
  function removeCells(g, ids) {
    ids.forEach(function (id) {
      const c = g.cells[id];
      if (c && c.parentNode) c.parentNode.removeChild(c);
      delete g.cells[id];
    });
    g.items = g.items.filter(function (x) { return g.cells[x.id]; });
    Object.keys(g.months).forEach(function (k) { const m = g.months[k]; if (!m.box.firstChild) { if (m.el.parentNode) m.el.parentNode.removeChild(m.el); delete g.months[k]; } });
  }

  /* Choosing many: hold one, tap more, slide across a row and keep going, a whole month, or shift-click on a computer. */
  function picked() { return L.grid ? L.grid.items.filter(function (x) { return L.pick && L.pick[x.id]; }) : []; }
  function startPicking(x) {
    L.pick = {};
    if (x) { L.pick[x.id] = true; L.grid.last = x; }
    L.grid.items.forEach(function (y) { markCell(L.grid, y); });
    L.grid.el.className = "col lib picking";
    draw();
  }
  function stopPicking() {
    if (!L.pick) return;
    L.pick = null;
    if (L.grid) { L.grid.el.className = "col lib"; L.grid.items.forEach(function (y) { markCell(L.grid, y); }); }
    draw();
  }
  function setPick(g, x, on) { if (on) L.pick[x.id] = true; else delete L.pick[x.id]; markCell(g, x); }
  function pickTo(g, x, many) {
    const on = !L.pick[x.id];
    if (many && g.last && g.items.indexOf(g.last) >= 0) {
      const a = g.items.indexOf(g.last);
      const b = g.items.indexOf(x);
      g.items.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(function (y) { setPick(g, y, true); });
    } else setPick(g, x, on);
    g.last = x;
    drawBar();
  }
  function pickMonth(g, key) {
    const all = g.items.filter(function (x) { const d = new Date(x.taken); return d.getFullYear() + "-" + pad(d.getMonth() + 1) === key; });
    const on = all.some(function (x) { return !L.pick[x.id]; });
    all.forEach(function (x) { setPick(g, x, on); });
    drawBar();
    if (g.more && on && all[all.length - 1] === g.items[g.items.length - 1]) toast("That's the ones loaded so far. Scroll down for more of that month.");
  }
  function dragPick(g) {
    let d = null;
    let roll = null;
    const under = function (x, y) { const el = document.elementFromPoint(x, y); const c = el && el.closest ? el.closest("[data-id]") : null; return c ? g.items.findIndex(function (i) { return i.id === c.getAttribute("data-id"); }) : -1; };
    const paint = function () {
      const i = under(d.x, d.y);
      if (i < 0 || i === d.to) return;
      d.to = i;
      const lo = Math.min(d.from, i);
      const hi = Math.max(d.from, i);
      g.items.forEach(function (x, n) {
        const inside = n >= lo && n <= hi;
        if (inside !== Boolean(d.touched[x.id])) {
          if (inside) { d.touched[x.id] = { was: Boolean(L.pick[x.id]) }; setPick(g, x, d.on); } else { setPick(g, x, d.touched[x.id].was); delete d.touched[x.id]; }
        }
      });
      drawBar();
    };
    g.el.addEventListener("pointerdown", function (e) { if (L.pick && !e.button) d = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, from: under(e.clientX, e.clientY), to: -1, touched: {}, live: false }; });
    g.el.addEventListener("pointermove", function (e) {
      if (!d || e.pointerId !== d.id || !L.pick) return;
      d.x = e.clientX;
      d.y = e.clientY;
      if (!d.live) {
        if (d.from < 0 || Math.abs(d.x - d.x0) < 14 || Math.abs(d.x - d.x0) < Math.abs(d.y - d.y0)) return;
        d.live = true;
        d.on = !L.pick[g.items[d.from].id];
        try { g.el.setPointerCapture(d.id); } catch (n) { /* it still works inside the grid */ }
        roll = setInterval(function () {
          const edge = d.y < 110 ? -1 : d.y > window.innerHeight - 170 ? 1 : 0;
          if (edge) { window.scrollBy(0, edge * 14); paint(); }
        }, 24);
      }
      paint();
    });
    const stop = function () {
      if (d && d.live) { g.quiet = true; setTimeout(function () { g.quiet = false; }, 60); }
      clearInterval(roll);
      d = null;
    };
    g.el.addEventListener("pointerup", stop);
    g.el.addEventListener("pointercancel", stop);
  }
  function drawBar() { const old = document.getElementById("pickbar"); if (old && old.parentNode) old.parentNode.replaceChild(pickBar(), old); }
  function pickBar() {
    const list = picked();
    const n = list.length;
    const photos = list.filter(function (x) { return x.kind === "photo"; });
    const onFrame = photos.length && photos.every(function (x) { return x.onFrame; });
    const act = function (label, work, cls) { return button(cls || "btn2", label, work, { disabled: !n }); };
    return h("div", { class: "pickbar", id: "pickbar" }, h("div", { class: "phone-wide" }, h("p", { class: "small", "aria-live": "polite" }, n ? h("b", {}, n + " chosen") : "Tap photos, or slide across them"),
      h("div", { class: "row" }, L.tab === "frame" ? act("Take off the frame", doing(function () { return takeOffFrame(list); }), "btn grow") : [
        act(onFrame ? "Off frame" : "Frame", doing(function () { return heart(photos, !onFrame); }), "btn grow"),
        act("Move", function () { moveSheet(list); }, "btn2 grow"), act("Save", doing(function () { return saveOut(list); }), "btn2 grow"),
        button("btn2 grow", "Crop", function () { cropPage(photos); }, { disabled: !photos.length }),
        S.state.me.role === "admin" ? act("Delete", function () { deleteSheet(list); }, "btn2 grow") : null])));
  }

  /* Things done to photos, one or many. */
  async function many(what, list, more) {
    const done = {};
    let missed = null;
    for (let i = 0; i < list.length; i += 100) {
      const r = await api("POST", "/api/library/many", Object.assign({ do: what, ids: list.slice(i, i + 100).map(function (x) { return x.id; }) }, more || {}));
      r.done.forEach(function (id) { done[id] = true; });
      missed = missed || (r.missed.length ? r.missed[0].why : null);
      if (list.length > 100) toast(Math.min(i + 100, list.length) + " of " + list.length + "…");
    }
    const did = list.filter(function (x) { return done[x.id]; });
    if (missed) toast((list.length - did.length) + " couldn't be done. " + missed);
    return did;
  }
  async function heart(list, on) {
    if (!list.length) throw new Error("The frame only shows photos, not videos.");
    const did = await many(on ? "frame" : "unframe", list);
    did.forEach(function (x) { x.onFrame = on; });
    if (L.grid) did.forEach(function (x) { markCell(L.grid, x); });
    S.state.library.counts.frame = Math.max(0, S.state.library.counts.frame + (on ? did.length : -did.length));
    if (did.length === list.length) toast(did.length + (on ? (did.length === 1 ? " is" : " are") + " on the frame." : " taken off the frame."));
    stopPicking();
    return did;
  }
  async function takeOffFrame(list) {
    for (let i = 0; i < list.length; i += 1) await api("DELETE", "/api/photos/" + list[i].id);
    removeCells(L.grid, list.map(function (x) { return x.id; }));
    S.state.library.counts.frame = Math.max(0, S.state.library.counts.frame - list.length);
    toast(list.length + " taken off the frame. Still in your other photos.");
    stopPicking();
    draw();
  }
  function moveSheet(list, after) {
    const other = L.tab === "work" ? "personal" : "work";
    const word = { work: "Work", personal: "Personal" };
    const go = function (folder, album) {
      return doing(async function () {
        const did = await many("move", list, { folder: folder, album: album || undefined });
        closeSheet();
        if (folder !== L.tab || (L.album && album !== L.album)) removeCells(L.grid, did.map(function (x) { return x.id; }));
        did.forEach(function (x) { x.album = album || null; });
        L.shapes = {};
        S.state.library.counts[folder] += folder === L.tab ? 0 : did.length;
        S.state.library.counts[L.tab] -= folder === L.tab ? 0 : did.length;
        toast(plural(did.length, "moved", "moved") + " to " + (album || word[folder]) + ".");
        L.pick = null;
        if (L.grid) { L.grid.el.className = "col lib"; L.grid.items.forEach(function (y) { markCell(L.grid, y); }); }
        draw();
        if (after) after(did);
      });
    };
    const name = h("input", { type: "text", maxlength: 60, required: true, autocomplete: "off", placeholder: "Such as Rings" });
    const albums = (L.shapes[L.tab] || { albums: [] }).albums;
    sheet("Move " + (list.length === 1 ? "this one" : list.length + " of them"),
      button("btn wide", "To " + word[other], go(other)),
      h("p", { class: "small q" }, other === "work" ? "Work is for the business. It's the only folder Tohyee will ever be able to see." : "Personal is just for the family."),
      h("h2", { class: "t" }, "Or an album in " + word[L.tab]),
      albums.length ? h("div", { class: "chips" }, albums.map(function (a) { return button("chip", a.name, go(L.tab, a.name)); })) : null,
      h("form", { class: "row", onsubmit: function (e) { return go(L.tab, name.value.trim())(e); } }, h("div", { class: "grow" }, field("A new album", name)), h("button", { type: "submit", class: "btn2 low" }, "Make it")),
      list.some(function (x) { return x.album; }) ? button("btn2 wide", "Take out of its album", go(L.tab, "")) : null);
  }
  function deleteSheet(list, after) {
    const hearts = list.filter(function (x) { return x.onFrame; }).length;
    sheet("Delete " + plural(list.length, "photo") + "?", h("p", {}, "This deletes " + (list.length === 1 ? "it" : "them") + " from the server" + (hearts ? ", and takes " + hearts + " off the frame" : "") + ". You can put " + (list.length === 1 ? "it" : "them") + " back for 30 days, from Recently deleted under Tidy up."),
      h("p", { class: "small q" }, "Anything still on your phone stays there." + (S.state.library.hasCopy ? " The second copy keeps what it already has." : "")),
      button("btn wide", "Delete " + list.length, doing(async function () {
        const did = await many("delete", list);
        closeSheet();
        const ids = did.map(function (x) { return x.id; });
        if (L.grid) removeCells(L.grid, ids);
        L.shapes = {};
        if (L.tab !== "frame") S.state.library.counts[L.tab] = Math.max(0, S.state.library.counts[L.tab] - ids.length);
        if (did.length === list.length) toast(plural(ids.length, "deleted", "deleted") + ".");
        stopPicking();
        draw();
        if (after) after(did);
      })), button("btn2 wide", "Keep " + (list.length === 1 ? "it" : "them"), closeSheet));
  }
  /** On a phone this opens its own Share sheet, where "Save Image" puts them in the camera roll. Elsewhere they download. */
  async function saveOut(list) {
    const total = list.reduce(function (n, x) { return n + (x.bytes || 0); }, 0);
    const share = navigator.canShare && matchMedia("(pointer: coarse)").matches && list.length <= 30 && total < 300e6;
    if (!share) {
      list.slice(0, 50).forEach(function (x, i) { setTimeout(function () { const a = h("a", { href: "/library/" + x.id + "/original?save", download: x.name, hidden: true }); document.body.appendChild(a); a.click(); document.body.removeChild(a); }, i * 700); });
      if (list.length > 50) toast("Saving the first 50. Choose the rest after.");
      return;
    }
    toast("Getting " + (list.length === 1 ? "it" : "them") + " ready…");
    const files = [];
    for (let i = 0; i < list.length; i += 1) {
      const r = await fetch("/library/" + list[i].id + "/original", { credentials: "same-origin" });
      if (!r.ok) throw new Error("One of those couldn't be fetched. Try again.");
      const b = await r.blob();
      files.push(new File([b], list[i].name, { type: b.type }));
    }
    if (!navigator.canShare({ files: files })) return void saveLinks(list);
    const send = function () { return navigator.share({ files: files }); };
    try { await send(); } catch (e) {
      if (e.name === "AbortError") return;
      // Getting them took a while, so the phone wants another tap first.
      sheet("Ready to save", h("p", {}, "Tap below, then pick Save Image."), button("btn wide", "Save " + plural(files.length, "photo"), function () { send().then(closeSheet, function (n) { if (n.name !== "AbortError") saveLinks(list); }); }));
    }
  }
  function saveLinks(list) { sheet("Save", list.map(function (x) { return h("a", { class: "btn2 wide", href: "/library/" + x.id + "/original?save", download: x.name }, x.name); })); }

  /* A full-screen layer over the page, for looking and for swiping. Sheets open on top of it. */
  let layer = null;
  function openLayer(node, keys) {
    closeLayer();
    layer = { node: node, keys: keys };
    document.body.appendChild(node);
    document.documentElement.style.overflow = "hidden";
    node.focus();
  }
  function closeLayer() {
    if (!layer) return;
    const was = layer;
    layer = null;
    document.body.removeChild(was.node);
    document.documentElement.style.overflow = "";
  }
  document.addEventListener("keydown", function (e) { if (layer && !over.firstChild && layer.keys) layer.keys(e); });

  /** Looking at one: swipe for the next, pinch or double-tap to look closer, swipe down to close. */
  function openViewer(g, start) {
    let i = start;
    let zoom = 1, px = 0, py = 0;
    const slides = {};
    const stage = h("div", { class: "vstage" });
    const top = h("div", { class: "vtop row" });
    const foot = h("div", { class: "vfoot" });
    const view = h("div", { class: "viewer", role: "dialog", "aria-modal": "true", "aria-label": "Photo", tabindex: "-1" }, stage, top, foot);
    const close = function () {
      const c = g.cells[(g.items[i] || {}).id];
      closeLayer();
      if (c) { const r = c.getBoundingClientRect(); if (r.top < 60 || r.bottom > window.innerHeight - 80) c.scrollIntoView({ block: "center" }); }
    };
    const place = function (dx, slide) {
      Object.keys(slides).forEach(function (n) { const s = slides[n]; s.style.transition = slide ? "transform .22s ease-out" : "none"; s.style.transform = "translate3d(calc(" + (n - i) * 100 + "% + " + (dx || 0) + "px),0,0)"; });
    };
    const look = function () { const p = slides[i] && slides[i].firstChild; if (p) p.style.transform = zoom === 1 ? "" : "translate3d(" + px + "px," + py + "px,0) scale(" + zoom + ")"; };
    const slide = function (n) {
      const x = g.items[n];
      const s = h("div", { class: "vslide" });
      if (x.kind === "video") {
        if (n === i) {
          const v = h("video", { src: "/library/" + x.id + "/original", controls: true, playsinline: true, preload: "metadata", poster: x.poster ? pictureOf(x, "l") : null });
          if (!x.poster) v.addEventListener("loadeddata", function () { keepPoster(x, v, g); }, { once: true });
          s.appendChild(v);
        } else s.appendChild(cellPicture(x));
      } else {
        const img = h("img", { alt: x.name, draggable: "false" });
        img.style.backgroundImage = "url(" + pictureOf(x, "s") + ")";
        img.onload = function () { img.style.backgroundImage = ""; };
        img.onerror = function () { if (img.parentNode) img.parentNode.replaceChild(h("p", { class: "q" }, "This one can't be shown here. Save still gives you the original."), img); };
        img.src = pictureOf(x, "l");
        s.appendChild(img);
      }
      return s;
    };
    const show = function () {
      if (!g.items.length) return close();
      i = Math.min(Math.max(i, 0), g.items.length - 1);
      zoom = 1; px = py = 0;
      Object.keys(slides).forEach(function (n) {
        const keep = Math.abs(n - i) <= 1 && g.items[n] && slides[n].id_ === g.items[n].id && g.items[n].kind === "photo";
        if (!keep) { stage.removeChild(slides[n]); delete slides[n]; }
      });
      [i, i + 1, i - 1].forEach(function (n) { if (g.items[n] && !slides[n]) { slides[n] = slide(n); slides[n].id_ = g.items[n].id; stage.appendChild(slides[n]); } });
      place(0);
      look();
      if (i > g.items.length - 8 && g.more) g.load();
      const x = g.items[i];
      const d = new Date(x.taken);
      clear(top);
      put(top, [button("vbtn", "‹", close, { "aria-label": "Close" }), h("div", { class: "grow" }, h("b", {}, d.getDate() + " " + monthName(iso(d).slice(0, 7))), h("p", { class: "small one" }, [x.album, x.addedBy ? "from " + x.addedBy : ""].filter(Boolean).join(", ") || x.name))]);
      clear(foot);
      const gone = function (did) { if (did.length) show(); };
      const act = function (sign, word, work, on) { return button(on ? "vact on" : "vact", [h("span", { "aria-hidden": "true" }, sign), h("span", { class: "small" }, word)], work, { "aria-pressed": on === undefined ? null : String(on) }); };
      put(foot, x.copy ? [act("⤢", "Fit", function () { fitSheet(x); }), act("✕", "Take off", doing(async function () { await takeOffFrame([x]); show(); }))] : [
        x.kind === "photo" ? act(x.onFrame ? "♥" : "♡", "Frame", doing(async function () { await heart([x], !x.onFrame); show(); }), x.onFrame) : null,
        x.kind === "photo" && x.onFrame ? act("⤢", "Fit", function () { fitSheet(x); }) : null,
        x.kind === "photo" ? act("▣", "Crop", function () { cropPage([x]); }) : null,
        act("→", "Move", function () { moveSheet([x], gone); }), act("↓", "Save", doing(function () { return saveOut([x]); })),
        S.state.me.role === "admin" ? act("✕", "Delete", function () { deleteSheet([x], gone); }) : null]);
    };
    const step = function (n) { if (!g.items[i + n]) { place(0, true); return; } i += n; place(0, true); setTimeout(show, 230); };
    const fingers = {};
    let g0 = null;
    let lastTap = 0;
    const span = function () { const p = Object.keys(fingers).map(function (k) { return fingers[k]; }); return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); };
    const hold = function () { const w = (zoom - 1) * window.innerWidth / 2, t = (zoom - 1) * window.innerHeight / 2; px = Math.max(-w, Math.min(w, px)); py = Math.max(-t, Math.min(t, py)); };
    stage.addEventListener("pointerdown", function (e) {
      if (e.target.tagName === "VIDEO") return;
      fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { stage.setPointerCapture(e.pointerId); } catch (n) { /* fine */ }
      g0 = { x: e.clientX, y: e.clientY, px: px, py: py, zoom: zoom, span: span(), at: Date.now(), two: Object.keys(fingers).length > 1 };
    });
    stage.addEventListener("pointermove", function (e) {
      if (!fingers[e.pointerId] || !g0) return;
      fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
      const dx = e.clientX - g0.x, dy = e.clientY - g0.y;
      if (g0.two) {
        if (g.items[i].kind !== "photo" || !g0.span || Object.keys(fingers).length < 2) return;
        zoom = Math.max(1, Math.min(5, g0.zoom * span() / g0.span));
        hold();
        look();
      } else if (zoom > 1) { px = g0.px + dx; py = g0.py + dy; hold(); look(); } else {
        if (!g0.way && Math.abs(dx) + Math.abs(dy) > 10) g0.way = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (g0.way === "x") place(g.items[i + (dx < 0 ? 1 : -1)] ? dx : dx / 4);
        else if (g0.way === "y" && dy > 0) stage.style.transform = "translate3d(0," + dy + "px,0)";
      }
    });
    const up = function (e) {
      if (!fingers[e.pointerId]) return;
      delete fingers[e.pointerId];
      if (!g0) return;
      const dx = e.clientX - g0.x, dy = e.clientY - g0.y, was = g0;
      stage.style.transform = "";
      if (was.two) { if (!Object.keys(fingers).length) g0 = null; if (zoom < 1.05) { zoom = 1; px = py = 0; look(); } return; }
      g0 = null;
      if (e.type === "pointercancel") return place(0, true);
      if (was.way === "x" && zoom === 1) return Math.abs(dx) > 60 || Math.abs(dx) / (Date.now() - was.at) > 0.5 ? step(dx < 0 ? 1 : -1) : place(0, true);
      if (was.way === "y" && dy > 110 && zoom === 1) return close();
      if (Math.abs(dx) + Math.abs(dy) < 10) {
        if (Date.now() - lastTap < 320 && g.items[i].kind === "photo") {
          zoom = zoom > 1 ? 1 : 2.5;
          px = zoom === 1 ? 0 : (window.innerWidth / 2 - e.clientX) * 1.5;
          py = zoom === 1 ? 0 : (window.innerHeight / 2 - e.clientY) * 1.5;
          hold();
          look();
          lastTap = 0;
        } else { lastTap = Date.now(); view.classList.toggle("bare"); }
      }
    };
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", up);
    put(view, [button("vside left", "‹", function () { step(-1); }, { "aria-label": "Newer" }), button("vside right", "›", function () { step(1); }, { "aria-label": "Older" })]);
    openLayer(view, function (e) { if (e.key === "Escape") close(); else if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1); });
    show();
  }
  /** Videos get their picture from the first phone or computer that can open them. */
  function posterFrom(video) {
    return new Promise(function (done) {
      const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight, 1));
      if (!video.videoWidth) return done(null);
      const c = document.createElement("canvas");
      c.width = Math.round(video.videoWidth * scale);
      c.height = Math.round(video.videoHeight * scale);
      try { c.getContext("2d").drawImage(video, 0, 0, c.width, c.height); c.toBlob(done, "image/jpeg", 0.8); } catch (e) { done(null); }
    });
  }
  async function sendPoster(id, blob) {
    if (!blob) return false;
    try { return (await fetch("/api/library/" + id + "/poster", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: blob })).ok; } catch (e) { return false; }
  }
  async function keepPoster(x, video, g) {
    if (await sendPoster(x.id, await posterFrom(video))) {
      x.poster = true;
      const c = g.cells[x.id];
      if (c && c.firstChild) c.replaceChild(cellPicture(x), c.firstChild);
    }
  }
  function posterOfFile(file) {
    return new Promise(function (done) {
      const url = URL.createObjectURL(file);
      const v = document.createElement("video");
      const end = function (b) { clearTimeout(late); v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); done(b); };
      const late = setTimeout(function () { end(null); }, 8000);
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.onerror = function () { end(null); };
      v.onloadeddata = function () { v.onseeked = function () { posterFrom(v).then(end); }; v.currentTime = Math.min(0.5, (v.duration || 1) / 3); };
      v.src = url;
    });
  }

  /* ---- Cropping for posts: the server suggests where, a person checks, and each one becomes a new photo ---- */
  const SHAPES = [["4x5", "4:5 post", 4 / 5, "Instagram 4x5"], ["9x16", "9:16 story", 9 / 16, "Stories 9x16"], ["1x1", "Square", 1, "Square 1x1"]];
  /** Puts a photo in its box so what shows is just what will be saved. */
  function placeCrop(img, c, ratio) {
    const w = Math.min(c.shape, ratio) / c.zoom / c.shape; // how much of the photo's width and height is kept
    const t = Math.min(1, c.shape / ratio) / c.zoom;
    img.style.width = 100 / w + "%";
    img.style.height = 100 / t + "%";
    img.style.left = -(1 - w) * c.x / w + "%";
    img.style.top = -(1 - t) * c.y / t + "%";
    return { w: w, t: t };
  }
  function cropPage(chosen) {
    const list = chosen.slice(0, 100);
    let shape = SHAPES[0];
    try { shape = SHAPES.filter(function (s) { return s[0] === localStorage.getItem("booboo-crop"); })[0] || shape; } catch (e) { /* the first */ }
    let at = {}; // id -> where its crop is
    let turn = 0;
    const body = h("div", { class: "cbody" });
    const foot = h("div", { class: "cfoot" });
    const close = function () { turn += 1; closeLayer(); };
    const view = h("div", { class: "cropper", role: "dialog", "aria-modal": "true", "aria-label": "Crop", tabindex: "-1" },
      h("div", { class: "row ctop" }, bigger("Crop " + plural(list.length, "photo"), 1.5), h("span", { class: "grow" }), button("btn2", "Close", close)), body, foot);
    const ready = function () { return list.filter(function (x) { return at[x.id] && !at[x.id].why; }); };
    const box = function (x, size, cls) {
      const b = h("div", { class: "cbox " + (cls || "") });
      b.style.paddingTop = 100 / shape[2] + "%";
      const img = h("img", { src: pictureOf(x, size), alt: "", draggable: "false" });
      b.appendChild(img);
      return { el: b, img: img };
    };
    const grid = function () {
      clear(body);
      clear(foot);
      put(body, [h("div", { class: "chips" }, SHAPES.map(function (s) { return button("chip", s[1], function () { if (s === shape) return; shape = s; try { localStorage.setItem("booboo-crop", s[0]); } catch (e) { /* this time only */ } at = {}; grid(); ask(); }, { "aria-pressed": String(s === shape) }); })),
        h("p", { class: "small q" }, "This is what gets kept. " + (list.length > 1 ? "Tap one to change it. “Cuts” is how much of the photo is left out." : "Tap it to change it.")), chosen.length > list.length ? h("p", { class: "small" }, "The first 100. Do the rest after.") : null,
        h("div", { class: "cgrid" + (list.length === 1 ? " one" : "") }, list.map(function (x) {
          const c = at[x.id];
          if (!c) return h("div", { class: "cbox wait" });
          if (c.why) return h("div", { class: "ccell" }, h("p", { class: "small q" }, x.name + ": " + c.why));
          const b = box(x, "s");
          placeCrop(b.img, c, shape[2]);
          return button("ccell", [b.el, c.cut >= 20 && !c.seen ? h("span", { class: "ccut small" }, "Cuts " + c.cut + "%") : null], function () { adjust(x); }, { "aria-label": "Change how " + x.name + " is cropped" });
        }))]);
      [].forEach.call(body.querySelectorAll(".wait"), function (n) { n.style.paddingTop = 100 / shape[2] + "%"; });
      const n = ready().length;
      const waiting = list.some(function (x) { return !at[x.id]; });
      put(foot, [button("btn wide", waiting ? "Getting them ready…" : n ? "Save " + plural(n, "crop") : "Nothing to save", doing(save), { disabled: waiting || !n }), h("p", { class: "small q" }, "Saved as new photos. Your originals stay just as they are.")]);
    };
    /** Asks for a few at a time, so the first ones show quickly. */
    const ask = async function () {
      const mine = (turn += 1);
      for (let i = 0; i < list.length; i += 6) {
        const part = list.slice(i, i + 6);
        let got;
        try { got = (await api("POST", "/api/library/crops", { shape: shape[0], ids: part.map(function (x) { return x.id; }) })).items; } catch (e) { note(e); got = part.map(function (x) { return { id: x.id, why: e.message }; }); }
        if (mine !== turn) return;
        got.forEach(function (c) { at[c.id] = c; });
        if (!body.querySelector(".cadjust")) { const y = body.scrollTop; grid(); body.scrollTop = y; }
      }
    };
    /** One, big: drag to move it, pinch or slide to go closer. */
    const adjust = function (x) {
      const c = Object.assign({}, at[x.id]);
      const y = body.scrollTop;
      const back = function () { grid(); body.scrollTop = y; };
      const b = box(x, "l", "cbig");
      b.img.style.backgroundImage = "url(" + pictureOf(x, "s") + ")";
      const size = h("input", { type: "range", min: "1", max: "4", step: "0.01", value: c.zoom, "aria-label": "Closer" });
      const paint = function () { b.kept = placeCrop(b.img, c, shape[2]); };
      /** Goes closer around the middle of what's showing, so it doesn't slide away. */
      const closer = function (z) {
        const was = b.kept;
        const middle = [(1 - was.w) * c.x / 100 + was.w / 2, (1 - was.t) * c.y / 100 + was.t / 2];
        c.zoom = Math.max(1, Math.min(4, z));
        size.value = c.zoom;
        paint();
        const along = function (m, kept, from) { return 1 - kept < 0.001 ? from : Math.max(0, Math.min(100, (m - kept / 2) / (1 - kept) * 100)); };
        c.x = along(middle[0], b.kept.w, c.x);
        c.y = along(middle[1], b.kept.t, c.y);
        paint();
      };
      size.addEventListener("input", function () { closer(+size.value); });
      const fingers = {};
      let g = null;
      const span = function () { const p = Object.keys(fingers).map(function (k) { return fingers[k]; }); return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); };
      const begin = function (e) { g = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, zoom: c.zoom, span: span() }; };
      b.el.addEventListener("pointerdown", function (e) { fingers[e.pointerId] = { x: e.clientX, y: e.clientY }; try { b.el.setPointerCapture(e.pointerId); } catch (n) { /* fine */ } begin(e); });
      b.el.addEventListener("pointermove", function (e) {
        if (!fingers[e.pointerId] || !g) return;
        fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
        if (g.span) return closer(g.zoom * span() / g.span);
        const r = b.el.getBoundingClientRect();
        const move = function (from, moved, across, kept) { const room = (1 / kept - 1) * across; return room < 1 ? from : Math.max(0, Math.min(100, from - moved / room * 100)); };
        c.x = move(g.cx, e.clientX - g.x, r.width, b.kept.w);
        c.y = move(g.cy, e.clientY - g.y, r.height, b.kept.t);
        paint();
      });
      const up = function (e) { delete fingers[e.pointerId]; g = null; const left = Object.keys(fingers)[0]; if (left) begin({ clientX: fingers[left].x, clientY: fingers[left].y }); };
      b.el.addEventListener("pointerup", up);
      b.el.addEventListener("pointercancel", up);
      clear(body);
      clear(foot);
      const wide = h("div", { class: "cadjust" }, b.el);
      wide.style.maxWidth = "min(100%, " + 56 * shape[2] + "vh)";
      put(body, [wide, h("label", { class: "row csize" }, h("span", { class: "small" }, "Closer"), size), h("p", { class: "small q" }, "Drag the photo to move it.")]);
      put(foot, [h("div", { class: "row" }, button("btn2 grow", "Leave it out", function () { list.splice(list.indexOf(x), 1); if (!list.length) return close(); back(); }), button("btn grow", "Done", function () { c.seen = true; at[x.id] = c; back(); }))]);
      paint();
    };
    const save = async function () {
      const todo = ready();
      const made = [];
      let why = "";
      const mine = (turn += 1);
      for (let i = 0; i < todo.length; i += 1) {
        foot.firstChild.textContent = "Saving " + (i + 1) + " of " + todo.length + "…";
        const c = at[todo[i].id];
        try { made.push(await api("POST", "/api/library/crop", { id: c.id, shape: shape[0], x: c.x, y: c.y, zoom: c.zoom })); at[c.id] = { id: c.id, why: "Saved." }; } catch (e) { if (e.code === "signed_out") throw e; why = e.message; }
        if (mine !== turn) break;
      }
      freshPhotos();
      drawPhotos();
      if (mine !== turn) return void (made.length && toast(plural(made.length, "crop") + " saved."));
      clear(body);
      clear(foot);
      const failed = todo.length - made.length;
      const album = made.length ? made[0].album : "";
      put(body, [bigger(made.length ? plural(made.length, "crop") + " saved." : "None saved.", 1.6), made.length ? h("p", {}, "They're in the album “" + album + "”.") : null, failed ? h("p", { class: "warn" }, failed + " couldn't be done. " + why) : null,
        h("div", { class: "cgrid" + (made.length === 1 ? " one" : "") }, made.map(function (x) { const b = box(x, "s", "whole"); return b.el; }))]);
      put(foot, [made.length ? button("btn wide", "Save to this phone", doing(function () { return saveOut(made); })) : null, failed ? button("btn2 wide", "Try the others again", function () { ask(); }) : null,
        made.length ? button("btn2 wide", "See the album", function () { close(); stopPicking(); Object.assign(L, { album: album, month: "", only: "" }); freshPhotos(); draw(); window.scrollTo(0, 0); }) : null]);
    };
    openLayer(view, function (e) { if (e.key === "Escape") close(); });
    grid();
    ask();
  }

  /** How a photo sits on the kitchen screen, shown in the screen's own shape. */
  function fitSheet(x) {
    let f = x.focus || null;
    const src = x.copy ? "/photos/" + x.id + ".jpg" : pictureOf(x, "l");
    const img = h("img", { src: src, alt: "", draggable: "false" });
    const back = h("img", { src: pictureOf(x, "s"), alt: "", class: "fback" });
    const box = h("div", { class: "fbox" }, back, img);
    const shape = S.shape || 0.563;
    box.style.width = Math.min(17, 22 * shape) + "rem";
    box.style.height = Math.min(17, 22 * shape) / shape + "rem";
    const words = h("p", { class: "small q" });
    const paint = function () {
      const same = (img.naturalHeight > img.naturalWidth) === (shape < 1);
      const fill = f ? f.fill : same;
      img.style.objectFit = fill ? "cover" : "contain";
      img.style.objectPosition = f && f.fill ? f.x + "% " + f.y + "%" : "50% 50%";
      words.textContent = fill ? "Drag the photo to choose what stays in view." : "The whole photo shows, with a soft backdrop.";
    };
    img.onload = paint;
    let d = null;
    box.addEventListener("pointerdown", function (e) { d = { x: e.clientX, y: e.clientY, fx: f && f.fill ? f.x : 50, fy: f && f.fill ? f.y : 50 }; try { box.setPointerCapture(e.pointerId); } catch (n) { /* fine */ } });
    box.addEventListener("pointermove", function (e) {
      if (!d || img.style.objectFit !== "cover") return;
      const r = box.getBoundingClientRect();
      const scale = Math.max(r.width / img.naturalWidth, r.height / img.naturalHeight);
      const over_ = [img.naturalWidth * scale - r.width, img.naturalHeight * scale - r.height];
      const at = function (from, moved, room) { return room < 2 ? 50 : Math.round(Math.max(0, Math.min(100, from - moved / room * 100))); };
      f = { fill: true, x: at(d.fx, e.clientX - d.x, over_[0]), y: at(d.fy, e.clientY - d.y, over_[1]) };
      paint();
    });
    const stop = function () { d = null; };
    box.addEventListener("pointerup", stop);
    box.addEventListener("pointercancel", stop);
    sheet("On the frame", box, words, h("div", { class: "row" }, button("btn2 grow", "Fill the screen", function () { f = { fill: true, x: 50, y: 50 }; paint(); }), button("btn2 grow", "Show all of it", function () { f = { fill: false }; paint(); })),
      button("btn wide", "Save", doing(async function () { await api("POST", "/api/library/" + x.id + "/focus", f || {}); x.focus = f; closeSheet(); toast("The frame will show it like that."); })));
  }

  /* ---- Swiping: 20 at a time, for tidying up or for choosing what's on the frame ---- */
  function tidySheet() {
    const folder = L.tab;
    const shape = L.shapes[folder] || { months: [], screens: 0 };
    const left = shape.months.filter(function (m) { return m.left; });
    const total = shape.months.reduce(function (n, m) { return n + m.n; }, 0);
    const togo = left.reduce(function (n, m) { return n + m.left; }, 0);
    const begin = function (what, name) { return function () { closeSheet(); swipe({ folder: folder, what: what, name: name, tidy: true }); }; };
    sheet("Tidy up", total ? h("div", { class: "col" }, bar((total - togo) / total * 100, "Sorted"), h("p", {}, togo ? plural(total - togo, "photo") + " sorted, " + togo.toLocaleString() + " to go. Do as few as you like." : "All sorted. Nice.")) : h("p", {}, "Nothing here yet."),
      togo ? button("btn wide", "Do 20", begin("any", "Newest")) : null,
      shape.screens ? button("btn2 wide", "Screenshots first (" + shape.screens + ")", begin("screens", "Screenshots")) : null,
      shape.alike ? button("btn2 wide", "Look-alikes (" + plural(shape.alike, "set") + ")", function () { alike(folder); }) : null,
      shape.live && shape.live.n ? button("btn2 wide", "Live Photos' short videos (" + fileSize(shape.live.bytes) + ")", function () { liveSheet(folder, shape.live); }) : null,
      shape.looking ? h("p", { class: "small q" }, "Your server is still looking through " + plural(shape.looking, "photo") + " for look-alikes. It does this itself; no photo leaves it.") : null,
      button("btn2 wide", "Recently deleted", doing(binSheet)),
      left.length ? h("h2", { class: "t" }, "Or pick a month") : null,
      left.length ? h("section", { class: "card" }, left.slice(0, 60).map(function (m) { return button("link", [h("span", { class: "grow" }, monthName(m.month)), h("span", { class: "q small" }, m.left + " to go")], begin(m.month, monthName(m.month))); })) : null,
      h("p", { class: "small q" }, "This tidies the copies on your server. It can't delete from the phone itself."));
  }
  /** The moving parts of Live Photos, which take most of the room. The photos themselves stay. */
  function liveSheet(folder, live) {
    sheet("Live Photos", h("p", {}, plural(live.n, "Live Photo has", "Live Photos have") + " a short video saved beside the photo, " + fileSize(live.bytes) + " in all. This deletes the videos. The photos stay just as they are."),
      h("p", { class: "small q" }, "They wait in Recently deleted for 30 days. Empty that to get the room back sooner."),
      button("btn wide", "Delete " + plural(live.n, "short video"), doing(async function () {
        const r = await api("POST", "/api/library/live", { folder: folder });
        freshPhotos();
        closeSheet();
        toast((r.done ? plural(r.done, "short video") + " deleted." : "Nothing to delete.") + (r.missed ? " " + r.missed + " were busy. Try again in a minute." : ""));
        load();
      })),
      button("btn2 wide", "Not now", closeSheet));
  }
  /** Photos that look alike, a set at a time. Only the very same picture saved twice starts crossed out; the rest is for a person to choose. */
  async function alike(folder, from) {
    let skipped = from || 0;
    let found;
    sheet("Look-alikes", h("p", { class: "q" }, "Comparing them…"));
    try { found = await api("GET", "/api/library/alike?folder=" + folder + "&skip=" + skipped); } catch (e) { note(e); closeSheet(); return void toast(e.message); }
    const sets = found.sets;
    let at = 0, gone = 0;
    const done = function () {
      const more = found.more && sets.length;
      sheet("Look-alikes", h("p", {}, gone ? "Nice. " + plural(gone, "photo") + " deleted. They're in Recently deleted for 30 days." : sets.length ? "All looked at." : "No look-alikes just now."),
        more ? button("btn wide", "Do more", function () { alike(folder, skipped); }) : null,
        button(more ? "btn2 wide" : "btn wide", "That's enough", function () { closeSheet(); load(); }));
    };
    const one = function () {
      if (at >= sets.length) return done();
      const set = sets[at];
      const items = set.items;
      let drop = items.filter(function (x) { return set.same.indexOf(x.id) >= 0; });
      const cells = {};
      const go = button("btn wide", "", doing(async function () {
        const did = drop.length ? await many("delete", drop) : [];
        const keep = items.filter(function (x) { return did.indexOf(x) < 0 && drop.indexOf(x) < 0; });
        if (keep.length) await many("keep", keep);
        gone += did.length;
        freshPhotos();
        if (did.length < drop.length) { set.items = items.filter(function (x) { return did.indexOf(x) < 0; }); if (set.items.length > 1) return one(); }
        at += 1;
        one();
      }));
      const mark = function () {
        items.forEach(function (x) { const out = drop.indexOf(x) >= 0; cells[x.id].className = out ? "going" : ""; cells[x.id].setAttribute("aria-pressed", String(out)); });
        go.textContent = drop.length === items.length ? "Delete all " + drop.length : drop.length ? "Delete " + drop.length + ", keep " + (items.length - drop.length) : "Keep them all";
        rest.hidden = drop.length === items.length - 1 && !drop.some(function (x) { return x.id === set.best; });
      };
      const rest = button("btn2 wide", "Keep only the ★", function () { drop = items.filter(function (x) { return x.id !== set.best; }); mark(); });
      items.forEach(function (x) {
        cells[x.id] = button("", [cellPicture(x), x.id === set.best ? h("b", { class: "best", "aria-hidden": "true" }, "★") : null, x.onFrame ? h("span", { class: "onit small" }, "On the frame") : null],
          function () { const i = drop.indexOf(x); if (i >= 0) drop.splice(i, 1); else drop.push(x); mark(); }, { "aria-label": "Delete " + x.name + (x.id === set.best ? ", the best one" : "") });
      });
      sheet("Look-alikes", h("p", { class: "small q" }, "Set " + (at + 1) + " of " + sets.length),
        h("p", {}, drop.length ? "The ones with a ✕ are the same picture saved again. Tap to change." : "These look alike. Tap any you don't want."),
        h("div", { class: "alike" }, h("div", { class: "photos" }, items.map(function (x) { return cells[x.id]; }))),
        go, rest, button("btn2 wide", "Skip this set", function () { at += 1; skipped += 1; one(); }));
      mark();
    };
    one();
  }
  /** What's been deleted in the last 30 days, to put back or to be rid of. */
  async function binSheet() {
    let bin;
    try { bin = await api("GET", "/api/library/bin"); } catch (e) { note(e); return void toast(e.message); }
    const picked = {};
    const back = button("btn wide", "", doing(async function () {
      const ids = Object.keys(picked);
      const r = await api("POST", "/api/library/restore", { ids: ids });
      freshPhotos();
      await load();
      await binSheet();
      toast(r.done.length === ids.length ? plural(ids.length, "put back", "put back") + "." : (ids.length - r.done.length) + " couldn't be put back. " + r.why);
    }));
    const mark = function () { const n = Object.keys(picked).length; back.disabled = !n; back.textContent = n ? "Put back " + n : "Tap the ones to put back"; };
    mark();
    sheet("Recently deleted", bin.n ? h("p", {}, plural(bin.n, "photo or video", "photos and videos") + ", " + fileSize(bin.bytes) + ". Each one goes for good after " + bin.days + " days.") : h("p", {}, "Nothing here."),
      bin.n ? [back, h("div", { class: "photos binned" }, bin.items.map(function (x) {
        const c = button("", x.kind === "video" ? h("span", { class: "vid small" }, h("span", { class: "one" }, x.name)) : cellPicture(x), function () { if (picked[x.id]) delete picked[x.id]; else picked[x.id] = true; c.className = picked[x.id] ? "picked" : ""; c.setAttribute("aria-pressed", String(Boolean(picked[x.id]))); mark(); }, { "aria-label": x.name, "aria-pressed": "false" });
        return c;
      })), bin.n > bin.items.length ? h("p", { class: "small q" }, "The newest " + bin.items.length + " are shown.") : null,
      button("btn2 wide", "Delete all for good", confirming("Tap again: frees " + fileSize(bin.bytes) + ", can't be undone", async function () {
        const r = await api("POST", "/api/library/empty", {});
        closeSheet();
        toast(fileSize(r.bytes) + " freed.");
        load();
      }))] : null);
  }
  function swipeFrame(folder) { swipe({ folder: folder, what: "frame", name: "For the frame", tidy: false }); }
  async function swipe(job) {
    let list;
    try { list = (await api("GET", "/api/library/next?folder=" + job.folder + "&what=" + job.what)).items; } catch (e) { note(e); return void toast(e.message); }
    if (!list.length) return void sheet(job.name, h("p", {}, job.tidy ? "All sorted here." : "You've been through them all. New ones will show up here."), button("btn wide", "OK", closeSheet));
    const said = []; // { x, way } in order
    const stage = h("div", { class: "sstage" });
    const count = h("p", { class: "grow", "aria-live": "polite" });
    const dots = h("div", { class: "sdots", "aria-hidden": "true" });
    const foot = h("div", { class: "sfoot" });
    const view = h("div", { class: "viewer swiper", role: "dialog", "aria-modal": "true", "aria-label": job.name, tabindex: "-1" }, h("div", { class: "vtop row" }, button("vbtn", "‹", function () { finish(); }, { "aria-label": "Finish" }), count), dots, stage, foot);
    let busy = false;
    const card = function (x) {
      const c = h("div", { class: "scard" }, x.kind === "video" ? h("video", { src: "/library/" + x.id + "/original", playsinline: true, controls: true, preload: "metadata", poster: x.poster ? pictureOf(x, "l") : null }) : h("img", { src: pictureOf(x, "l"), alt: x.name, draggable: "false" }), h("b", { class: "stamp yes" }, job.tidy ? "Keep" : "♥"), h("b", { class: "stamp no" }, job.tidy ? "Delete" : "Not this one"));
      let d = null;
      c.addEventListener("pointerdown", function (e) { if (e.target.tagName === "VIDEO" && e.offsetY > e.target.clientHeight - 60) return; d = { x: e.clientX, y: e.clientY, at: Date.now() }; try { c.setPointerCapture(e.pointerId); } catch (n) { /* fine */ } });
      c.addEventListener("pointermove", function (e) {
        if (!d) return;
        const dx = e.clientX - d.x;
        c.style.transition = "none";
        c.style.transform = "translate3d(" + dx + "px," + (e.clientY - d.y) / 4 + "px,0) rotate(" + dx / 28 + "deg)";
        c.querySelector(".yes").style.opacity = Math.max(0, Math.min(1, dx / 90));
        c.querySelector(".no").style.opacity = Math.max(0, Math.min(1, -dx / 90));
      });
      const end = function (e) {
        if (!d) return;
        const dx = e.clientX - d.x;
        const quick = Math.abs(dx) > 35 && Math.abs(dx) / (Date.now() - d.at) > 0.6;
        d = null;
        if (e.type === "pointerup" && (Math.abs(dx) > 95 || quick)) return answer(dx > 0 ? "yes" : "no");
        c.style.transition = "transform .2s";
        c.style.transform = "";
        c.querySelector(".yes").style.opacity = c.querySelector(".no").style.opacity = 0;
      };
      c.addEventListener("pointerup", end);
      c.addEventListener("pointercancel", end);
      return c;
    };
    const show = function () {
      const n = said.length;
      if (n >= list.length) return finish();
      clear(stage).appendChild(card(list[n]));
      if (list[n + 1] && list[n + 1].kind === "photo") new Image().src = pictureOf(list[n + 1], "l");
      count.textContent = job.name + ", " + (n + 1) + " of " + list.length;
      clear(dots);
      list.forEach(function (x, i) { dots.appendChild(h("i", { class: i < n ? said[i].way : i === n ? "at" : "" })); });
      clear(foot);
      const act = function (cls, word, work) { return button(cls, word, work); };
      put(foot, [act("btn2 grow", job.tidy ? "✕ Delete" : "Not this one", function () { answer("no"); }), act("btn2", "Undo", undo), job.tidy ? act("btn2", job.folder === "work" ? "To Personal" : "To Work", function () { answer("move"); }) : null, act("btn grow", job.tidy ? "Keep" : "♥ Yes", function () { answer("yes"); })]);
      foot.children[1].disabled = !n;
    };
    const answer = function (way) {
      if (busy || said.length >= list.length) return;
      busy = true;
      const c = stage.firstChild;
      said.push({ x: list[said.length], way: way });
      c.style.transition = "transform .2s ease-in,opacity .2s";
      c.style.transform = way === "move" ? "translate3d(0,-120%,0)" : "translate3d(" + (way === "yes" ? 130 : -130) + "%,0,0) rotate(" + (way === "yes" ? 14 : -14) + "deg)";
      c.style.opacity = 0;
      setTimeout(function () { busy = false; if (layer && layer.node === view) show(); }, 190);
    };
    const undo = function () { if (!busy && said.length) { said.pop(); show(); } };
    // Nothing happens to any photo until here, so Undo works all the way through.
    const finish = doing(async function () {
      const of = function (way) { return said.filter(function (s) { return s.way === way; }).map(function (s) { return s.x; }); };
      const yes = of("yes"), no = of("no"), moved = of("move");
      if (!said.length) return closeLayer();
      clear(foot);
      clear(dots);
      count.textContent = "Saving…";
      try {
        if (yes.length) await many(job.tidy ? "keep" : "frame", yes);
        if (moved.length) { const m = await many("move", moved, { folder: job.folder === "work" ? "personal" : "work" }); if (m.length) await many("keep", m); }
        if (!job.tidy && no.length) await many("pass", no);
      } catch (e) {
        show_again();
        throw e;
      }
      said.splice(0, said.length);
      freshPhotos();
      count.textContent = "Done";
      const again = button("btn wide", "Do 20 more", function () { closeLayer(); swipe(job); });
      const out = button("btn2 wide", "That's enough", function () { closeLayer(); load(); });
      const words = [yes.length ? yes.length + (job.tidy ? " kept" : " on the frame") : "", moved.length ? moved.length + " moved" : ""].filter(Boolean).join(", ");
      const summary = h("div", { class: "sdone col" }, bigger(job.tidy ? "Nice. " + (yes.length + no.length + moved.length) + " sorted." : "Nice.", 2), words ? h("p", {}, words + ".") : null);
      clear(stage).appendChild(summary);
      if (job.tidy && no.length) {
        let drop = no.slice();
        const go = button("btn wide", "", doing(async function () {
          const did = drop.length ? await many("delete", drop) : [];
          const keep = no.filter(function (x) { return drop.indexOf(x) < 0; });
          if (keep.length) await many("keep", keep);
          clear(ask);
          put(ask, [h("p", {}, plural(did.length, "deleted", "deleted") + "."), again, out]);
        }));
        const label = function () { go.textContent = drop.length ? "Delete " + drop.length : "Keep them all"; };
        const ask = h("div", { class: "col" }, h("p", {}, "Last look. These get deleted. Tap one to keep it. They wait in Recently deleted for 30 days."), h("div", { class: "photos" }, no.map(function (x) {
          const c = button("going", cellPicture(x), function () { const at = drop.indexOf(x); if (at >= 0) drop.splice(at, 1); else drop.push(x); c.className = at >= 0 ? "" : "going"; label(); }, { "aria-label": x.name });
          return c;
        })), go, button("btn2 wide", "Not now", function () { closeLayer(); load(); }));
        label();
        summary.appendChild(ask);
      } else put(summary, [again, out]);
    });
    const show_again = function () { show(); };
    openLayer(view, function (e) {
      if (e.key === "Escape") finish();
      else if (!foot.firstChild) return;
      else if (e.key === "ArrowRight") answer("yes");
      else if (e.key === "ArrowLeft") answer("no");
      else if (e.key === "z" || e.key === "Backspace") undo();
    });
    show();
  }

  /** Before a place for photos is chosen: only the frame's, made smaller. */
  function framePage() {
    const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
    input.addEventListener("change", doing(function () { return sendPhotos(Array.prototype.slice.call(input.files)); }));
    const shown = S.photos.slice(0, S.more || 60);
    return ppage("Photos", null, h("p", {}, "The ones you add here show on the kitchen screen."), input, button("btn wide", "Add photos", function () { input.click(); }, { id: "add-photos" }),
      shown.length ? h("div", { class: "photos" }, shown.map(function (p) { return button("", h("img", { src: "/photos/" + p.id + ".jpg", alt: "Photo added by " + p.addedBy, loading: "lazy" }), function () { photoSheet(p); }); })) : h("p", { class: "q" }, "None yet."),
      S.photos.length > shown.length ? button("btn2 wide", "Show more", function () { S.more = (S.more || 60) + 60; draw(); }) : null,
      S.state.me.role === "admin" ? h("section", { class: "card" }, h("p", {}, h("b", {}, "Want to keep all your photos here?")), h("p", { class: "q" }, "On the server, open BooBooHome's window, then Photos, and choose a place.")) : null);
  }
  function photoSheet(p) {
    sheet("On the frame", h("img", { src: "/photos/" + p.id + ".jpg", alt: "", class: "bigpic" }), button("btn2 wide", "Take it out", confirming("Tap again to take it out", async function () { await api("DELETE", "/api/photos/" + p.id); closeSheet(); await loadPhotos(); draw(); })));
  }
  function fileSize(n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : n >= 1e6 ? Math.round(n / 1e6) + " MB" : Math.ceil(n / 1e3) + " KB"; }
  /** A small picture of a file on this phone. One at a time, so a big pick doesn't fill its memory. */
  function thumb(file) {
    return new Promise(function (done) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      const end = function (c) { URL.revokeObjectURL(url); img.src = ""; done(c); };
      img.onload = function () {
        const side = 200;
        const s = Math.min(img.naturalWidth, img.naturalHeight);
        const c = document.createElement("canvas");
        c.width = c.height = side;
        try { c.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, side, side); } catch (e) { return end(null); }
        end(c);
      };
      img.onerror = function () { end(null); };
      img.src = url;
    });
  }
  /** What's about to go: a look at each one, tap to leave it out, and where it's going. */
  function sendSheet(files) {
    let folder = "personal";
    try { if (localStorage.getItem("booboo-send") === "work") folder = "work"; } catch (e) { /* fine */ }
    if (L.tab === "work") folder = "work";
    let album = L.album && L.tab === folder ? L.album : "";
    const out = {};
    let have = [];
    const cells = files.map(function (f, i) {
      const c = button("", h("span", { class: "vid small" }, h("span", { class: "one" }, f.type.indexOf("video/") === 0 ? "▶ " + f.name : f.name)), function () { out[i] = !out[i]; paint(); }, { "aria-label": f.name });
      return c;
    });
    const words = h("p", { "aria-live": "polite" });
    const go = button("btn wide", "", function () {
      const list = chosen();
      if (!list.length) return;
      try { localStorage.setItem("booboo-send", folder); } catch (e) { /* fine */ }
      const to = album === "\n" ? name.value.trim() : album;
      if (album === "\n" && !to) return void name.focus();
      closeSheet();
      Object.assign(L, { tab: folder, only: "", month: "", album: "" });
      sendAll(list, folder, tick.checked, to);
    });
    const tick = h("input", { type: "checkbox" });
    const name = h("input", { type: "text", maxlength: 60, autocomplete: "off", placeholder: "Such as Rings" });
    const nameField = field("New album's name", name);
    const chosen = function () { return files.filter(function (f, i) { return !out[i] && !have[i]; }); };
    const where = h("div", { class: "col" });
    const paint = function () {
      const list = chosen();
      const known = have.filter(Boolean).length;
      cells.forEach(function (c, i) { c.className = have[i] ? "there" : out[i] ? "left" : "picked"; c.disabled = Boolean(have[i]); });
      words.textContent = (known ? plural(known, "is", "are") + " already saved. " : "") + (list.length ? "Tap any to leave out." : known ? "Nothing new to send." : "None chosen.");
      go.textContent = list.length ? "Send " + list.length + " (" + fileSize(list.reduce(function (n, f) { return n + f.size; }, 0)) + ")" : "Nothing to send";
      go.disabled = !list.length;
    };
    const check = async function () {
      const at = folder;
      try { const r = await api("POST", "/api/library/have", { folder: folder, files: files.map(function (f) { return { name: f.name, size: f.size }; }) }); if (at === folder) have = r.have; } catch (e) { have = []; }
      paint();
    };
    const drawWhere = function () {
      const albums = (L.shapes[folder] || { albums: [] }).albums;
      clear(where);
      put(where, [h("div", { class: "chips" }, [["personal", "Personal"], ["work", "Work"]].map(function (x) { return button("chip", x[1], function () { folder = x[0]; album = ""; have = []; drawWhere(); check(); if (!L.shapes[folder]) loadShape(folder).then(drawWhere); }, { "aria-pressed": String(folder === x[0]) }); })),
        field("Album", chooser("Album", [["", "None, just by date"]].concat(albums.map(function (a) { return [a.name, a.name]; }), [["\n", "A new album…"]]), album, function (v) { album = v; drawWhere(); })), album === "\n" ? nameField : null]);
    };
    const grid = h("div", { class: "photos sendgrid" }, cells);
    const box = sheet("Send these?", words, grid, where, h("label", { class: "tick row" }, tick, h("span", { class: "grow" }, "Also show the photos on the frame")), go, h("p", { class: "small q" }, "They go at full size, and stay on your phone too."));
    drawWhere();
    if (!L.shapes[folder]) loadShape(folder).then(drawWhere);
    paint();
    check();
    (async function () {
      for (let i = 0; i < files.length && i < 200 && document.contains(box); i += 1) {
        if (files[i].type.indexOf("video/") === 0) continue;
        const c = await thumb(files[i]);
        if (c) cells[i].replaceChild(c, cells[i].firstChild);
      }
    })();
  }
  function sendCard() {
    const j = L.send;
    const pct = j.total ? j.sent / j.total * 100 : 0;
    return h("section", { class: "card col", id: "sending", "aria-live": "off" }, h("p", {}, h("b", {}, j.waiting ? "Waiting for the connection…" : "Sending " + Math.min(j.i + 1, j.n) + " of " + j.n)), bar(pct, "Sent"),
      h("p", { class: "small q" }, fileSize(j.sent) + " of " + fileSize(j.total) + ". Keep BooBooHome open until it's done."), button("btn2 wide", "Stop", function () { j.stop = true; }));
  }
  function drawSend() { const c = document.getElementById("sending"); if (c && L.send) c.parentNode.replaceChild(sendCard(), c); }
  function rest(ms) { return new Promise(function (go) { setTimeout(go, ms); }); }
  /** Sends photos one after another, in pieces. A lost connection waits and carries on from where it was. */
  async function sendAll(files, folder, frame, album) {
    const j = L.send = { n: files.length, i: 0, sent: 0, total: files.reduce(function (n, f) { return n + f.size; }, 0), waiting: false, stop: false };
    let fresh = 0;
    let had = 0;
    const missed = [];
    let awake = null;
    const stayOn = async function () { try { if (navigator.wakeLock && !document.hidden) awake = await navigator.wakeLock.request("screen"); } catch (e) { /* the screen may turn off; it carries on when it's back */ } };
    const again = function () { stayOn(); };
    document.addEventListener("visibilitychange", again);
    stayOn();
    draw();
    /** Keeps trying while there's no connection. Other problems go to whoever asked. */
    const keepTrying = async function (work) {
      for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
        try { const r = await work(); if (j.waiting) { j.waiting = false; drawSend(); } return r; } catch (e) {
          if (!e.offline) throw e;
          if (j.stop) throw new Error("stopped");
          j.waiting = true;
          drawSend();
          await rest(wait);
          if (j.stop) throw new Error("stopped");
        }
      }
    };
    let base = 0;
    let halt = "";
    for (; j.i < files.length && !j.stop && !halt; j.i += 1) {
      const f = files[j.i];
      drawSend();
      for (let go = 0; go < 3; go += 1) {
        try {
          const s = await keepTrying(function () { return api("POST", "/api/library/start", { folder: folder, name: f.name, size: f.size, taken: f.lastModified, frame: frame, album: album || undefined }); });
          if (s.have) { had += 1; break; }
          let at = s.at;
          while (at < f.size) {
            if (j.stop) throw new Error("stopped");
            j.sent = base + at;
            drawSend();
            const piece = f.slice(at, at + 2097152);
            at = (await keepTrying(function () { return sendPiece(s.key, at, piece); })).at;
          }
          const done = await keepTrying(function () { return api("POST", "/api/library/finish", { key: s.key }); });
          if (done.have) had += 1; else fresh += 1;
          if (!done.have && f.type.indexOf("video/") === 0) await sendPoster(done.id, await posterOfFile(f));
          break;
        } catch (e) {
          if (j.stop) break;
          if (e.code === "start_again" && go < 2) continue;
          if (["full", "no_drive", "no_place", "moving", "signed_out"].indexOf(e.code) >= 0) halt = e.message;
          else missed.push(e.message);
          break;
        }
      }
      base += f.size;
      j.sent = base;
    }
    document.removeEventListener("visibilitychange", again);
    if (awake) try { awake.release(); } catch (e) { /* already off */ }
    L.send = null;
    freshPhotos();
    await loadPhotos();
    drawPhotos();
    const words = [fresh ? fresh + " saved." : "", had ? had + (had === 1 ? " was" : " were") + " already there." : "", missed.length ? missed.length + " didn't go: " + missed[0] : "", halt, j.stop ? "Stopped. Pick them again to carry on." : ""].filter(Boolean).join(" ");
    if (missed.length || halt || j.stop) sheet("Photos", h("p", {}, words)); else toast(words);
  }
  async function sendPiece(key, at, piece) {
    let r;
    try { r = await fetch("/api/library/send/" + key + "?at=" + at, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: piece }); } catch (e) { throw Object.assign(new Error("No connection"), { offline: true }); }
    const body = await r.json().catch(function () { return {}; });
    if (!body.error && r.status >= 502 && r.status <= 504) throw Object.assign(new Error("No connection"), { offline: true });
    if (!r.ok) throw Object.assign(new Error(body.error || "That didn't go."), { code: body.code });
    return body;
  }
  /** Makes a photo the size of the screen, which also leaves out where it was taken. */
  function shrink(file, most) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        const scale = Math.min(1, (most || 1920) / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error("no picture")); }, "image/jpeg", 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("no picture")); };
      img.src = url;
    });
  }
  async function sendPhotos(files) {
    let done = 0;
    let missed = 0;
    let why = "";
    for (let i = 0; i < files.length; i += 1) {
      toast("Adding " + (i + 1) + " of " + files.length + "…");
      try {
        const blob = await shrink(files[i]);
        const r = await fetch("/api/photos", { method: "POST", credentials: "same-origin", headers: { "content-type": "image/jpeg" }, body: blob });
        if (!r.ok) throw new Error((await r.json()).error);
        done += 1;
      } catch (e) {
        missed += 1;
        why = e.message === "no picture" ? "This phone couldn't open " + (missed > 1 ? "some of them." : "it.") : e.message;
      }
    }
    await loadPhotos();
    draw();
    if (files.length) toast((done ? "Added " + done + ". " : "") + (missed ? missed + " didn't work. " + why : ""));
  }

  function peopleSheet() {
    const list = h("section", { class: "card" }, S.state.people.map(function (p, i) {
      return h("div", { class: "link row c" + p.colour }, h("i", { class: "dot" }), button("grow", p.name, function () { personSheet(p); }), i ? button("btn2", "↑", doing(async function () {
        const ids = S.state.people.map(function (x) { return x.id; });
        ids.splice(i - 1, 0, ids.splice(i, 1)[0]);
        await api("POST", "/api/people/order", { ids: ids });
        await load();
        peopleSheet();
      }), { "aria-label": "Move " + p.name + " up" }) : null, button("btn2", "Change", function () { personSheet(p); }));
    }));
    const by = S.state.household.colourBy;
    const pick = function (value, name) { return button("chip", name, doing(async function () { await api("POST", "/api/household", { colourBy: value }); await load(); peopleSheet(); }), { "aria-pressed": String(by === value) }); };
    sheet("Family", S.state.people.length ? list : h("p", {}, "Everyone you add gets a column on the week. You can add “Kids” as one if you like."), button("btn wide", "+ Add someone", function () { personSheet(null); }),
      h("p", {}, "Colour the calendar by"), h("div", { class: "chips" }, pick("person", "Person"), pick("type", "Family or business")));
  }
  function personSheet(p) {
    let kind = p ? p.kind : "adult";
    let colour = p ? p.colour : S.state.people.length % 8;
    const name = h("input", { type: "text", maxlength: 30, required: true, value: p ? p.name : "", autocomplete: "off" });
    const kinds = h("div", { class: "chips" });
    const colours = h("div", { class: "chips", role: "group", "aria-label": "Colour" });
    function drawBoth() {
      clear(kinds);
      [["adult", "Grown-up"], ["child", "Child"], ["pet", "Pet"]].forEach(function (k) { kinds.appendChild(button("chip", k[1], function () { kind = k[0]; drawBoth(); }, { "aria-pressed": String(kind === k[0]) })); });
      clear(colours);
      COLOURS.forEach(function (c, i) { colours.appendChild(button("swatch c" + i, "", function () { colour = i; drawBoth(); }, { "aria-label": c, "aria-pressed": String(colour === i) })); });
    }
    drawBoth();
    const back = async function () { await load(); peopleSheet(); };
    sheet(p ? p.name : "Add someone", h("form", { class: "col", onsubmit: doing(async function () {
      await api(p ? "PATCH" : "POST", "/api/people" + (p ? "/" + p.id : ""), { name: name.value, kind: kind, colour: colour });
      await back();
    }) }, field("Name", name), kinds, colours, h("button", { type: "submit", class: "btn wide" }, "Save")),
    p ? button("btn2 wide", "Take out", confirming("Tap again. Their events stay, for everyone", async function () { await api("DELETE", "/api/people/" + p.id); await back(); })) : null);
  }
  function houseSheet() {
    const input = h("input", { type: "file", accept: ".json,application/json", hidden: true });
    const add = button("btn wide", S.state.house ? "Choose a whole new set" : "Choose the file", function () { input.click(); });
    input.addEventListener("change", async function () {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      add.disabled = true;
      add.textContent = "Adding…";
      try {
        const r = await fetch("/api/house", { method: "POST", credentials: "same-origin", body: file });
        const answer = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(answer.error || "Something went wrong. Try again.");
        closeSheet();
        await load();
        toast("Your house is on Home.");
      } catch (e) {
        add.disabled = false;
        add.textContent = "Choose the file";
        toast(e.message);
      }
    });
    const one = h("input", { type: "file", accept: "image/*", hidden: true });
    let which = "";
    one.addEventListener("change", doing(async function () {
      const file = one.files[0];
      one.value = "";
      if (!file) return;
      toast("Adding…");
      const blob = await shrink(file).catch(function () { return file; });
      const r = await fetch("/api/house/" + which, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: blob });
      const answer = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(answer.error || "That didn't go.");
      await load();
      houseSheet();
      toast("That one's swapped.");
    }));
    const scenes = [["sunny", "Sunny"], ["cloudy", "Cloudy"], ["rainy", "Rainy"], ["stormy", "Stormy"], ["snowy", "Snowy"], ["sunset", "Sunrise and sunset"], ["night", "Night"], ["rainynight", "Rainy night"], ["stormynight", "Stormy night"], ["snowynight", "Snowy night"]];
    sheet("House pictures", S.state.house ? [h("p", {}, "Tap one to swap it for a picture on this device."), one, h("div", { class: "hset" }, scenes.map(function (x) { return button("", [h("img", { src: "/house/" + x[0] + ".jpg?" + S.state.house, alt: "" }), h("span", { class: "small" }, x[1])], function () { which = x[0]; one.click(); }); }))] : null,
      h("p", { class: "small q" }, "They stay on your home server. Only your logins and the kitchen screen can see them."), input, add,
      S.state.house ? button("btn2 wide", "Take them out", confirming("Tap again to take them out", async function () { await api("DELETE", "/api/house"); closeSheet(); await load(); })) : null);
  }
  function placeSheet() {
    const name = h("input", { type: "search", required: true, autocomplete: "off", value: S.state.household.place || "" });
    const results = h("div", {});
    sheet("Where's home?", h("form", { class: "col", onsubmit: doing(async function () {
      const r = await api("GET", "/api/places?name=" + encodeURIComponent(name.value));
      clear(results);
      if (!r.places.length) results.appendChild(h("p", {}, "No town by that name. Check the spelling."));
      else results.appendChild(h("section", { class: "card" }, r.places.map(function (p) {
        return button("link", h("span", {}, p.name, h("span", { class: "q small" }, h("br"), p.area)), doing(async function () { const a = await api("POST", "/api/place", p); S.weather = a.weather; closeSheet(); await load(); if (!a.weather) toast("Saved. The weather will show once the server can reach it."); }));
      })));
    }) }, field("Town or city", name), h("button", { type: "submit", class: "btn wide" }, "Find it")), results, h("p", { class: "small q" }, "Only the town goes to the weather service, Open-Meteo."));
  }
  function tohyeeSheet() {
    const s = S.state.tohyee;
    if (s.linked) {
      return void sheet("Tohyee calendar", h("p", {}, "Linked to " + (s.organisation || s.url) + ". Both show the same calendar."), s.problem ? h("p", { class: "warn" }, s.problem) : null,
        button("btn2 wide", "Unlink", confirming("Tap again to unlink", async function () { await api("DELETE", "/api/tohyee"); closeSheet(); await load(); })), h("p", { class: "small q" }, "Unlinking doesn't remove anything from Tohyee."));
    }
    const url = h("input", { type: "url", required: true, value: "http://localhost:3000", autocomplete: "off" });
    const key = h("input", { type: "password", required: true, autocomplete: "off" });
    sheet("Tohyee calendar", h("p", {}, "In Tohyee, open Shared calendar, then Screens. Choose “Look and change” and make a key called Kitchen."),
      h("form", { class: "col", onsubmit: doing(async function () { const r = await api("POST", "/api/tohyee", { url: url.value, key: key.value }); closeSheet(); await load(); toast("Linked to " + r.organisation + "."); }) }, field("Tohyee's address", url), field("Screen key", key), h("button", { type: "submit", class: "btn wide" }, "Link it")),
      h("p", { class: "small q" }, "Leave the address as it is if Tohyee is on the same server. Everyone in that organisation sees family events you add. Events already in BooBooHome stay here."));
  }
  /** A key for Tohyee that only opens the Work folder. It's shown once. */
  function showKey(title, key) {
    const box = h("input", { type: "text", readonly: true, value: key });
    sheet(title, h("p", {}, "In Tohyee, open Work photos and paste this key. Copy it now: it isn't shown again."), field("Key", box),
      button("btn wide", "Copy", doing(async function () {
        try { await navigator.clipboard.writeText(key); toast("Copied."); } catch (e) { box.focus(); box.select(); toast("Press and hold the key to copy it."); }
      })));
  }
  async function workShareSheet() {
    const s = await api("GET", "/api/work-share");
    const make = async function () {
      showKey("Work photos in Tohyee", (await api("POST", "/api/work-share", {})).key);
    };
    sheet("Work photos in Tohyee", h("p", {}, s.on ? "Tohyee can see the Work folder." + (s.used ? " It last looked " + new Date(s.used).toLocaleString("en-NZ", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + "." : " It hasn't looked yet.") : "Tohyee can show the photos and videos in Work. It never sees Personal, and can't change anything."),
      h("p", { class: "small q" }, "Everyone in that Tohyee organisation, and any AI they connect, can see them. Farm staff and people who only view reports can't."),
      s.on ? button("btn2 wide", "Make a new key", confirming("Tap again: the old key stops", make)) : button("btn wide", "Make a key", doing(make)),
      s.on ? button("btn2 wide", "Stop sharing", confirming("Tap again to stop", async function () { await api("DELETE", "/api/work-share"); closeSheet(); toast("Tohyee can't see them now."); })) : null);
  }
  /** Sign in to Tohyee once, then tick what to show. */
  async function reportsSheet() {
    const r = await api("GET", "/api/reports/choices");
    if (!r.linked || r.signedOut) {
      const address = h("input", { type: "url", value: "http://localhost:3000", autocomplete: "off" });
      return void sheet("Tohyee reports", h("p", {}, r.signedOut ? "Tohyee has signed BooBooHome out. Sign in again and your picks come back." : "Sign in to Tohyee once, then pick the reports to show."),
        r.linked || r.tohyee ? null : field("Tohyee's address", address),
        button("btn wide", "Link Tohyee reports", doing(async function () { location.href = (await api("POST", "/api/reports/start", r.linked || r.tohyee ? {} : { address: address.value })).go; })),
        r.linked ? unlinkReports() : null,
        h("p", { class: "small q" }, "BooBooHome can only read reports that login can open. It can't change anything."));
    }
    const picked = {};
    r.picks.forEach(function (k) { picked[k] = true; });
    const tick = function (label, on, act) { return h("label", { class: "tick link row" }, h("input", { type: "checkbox", checked: on, onchange: function (e) { act(e.target.checked); } }), h("span", { class: "grow" }, label)); };
    let money = r.money;
    sheet("Tohyee reports", r.organisations.length ? null : h("p", {}, "That login can't open any reports yet. Make or share one in Tohyee, then come back."),
      r.organisations.map(function (o) {
        return h("section", { class: "card" }, h("p", { class: "q small" }, o.name), o.reports.map(function (x) {
          return x.pages.length === 1 ? tick(x.name, picked[x.pages[0].key], function (on) { picked[x.pages[0].key] = on; })
            : h("details", { open: x.pages.some(function (p) { return picked[p.key]; }) }, h("summary", {}, x.name, h("span", { class: "q small" }, " · " + x.pages.length + " pages")), x.pages.map(function (p) { return tick(p.name, picked[p.key], function (on) { picked[p.key] = on; }); }));
        }));
      }),
      h("section", { class: "card" }, tick("Show dollar amounts on the kitchen screen", money, function (on) { money = on; }), h("p", { class: "small q" }, "Off: the kitchen screen leaves them out. Admin logins always see them.")),
      button("btn wide", "Save", doing(async function () {
        await api("PUT", "/api/reports", { picks: Object.keys(picked).filter(function (k) { return picked[k]; }), money: money });
        closeSheet();
        S.reports = null; S.reportsAt = 0;
        await load();
        toast("Saved.");
      })), unlinkReports());
  }
  function unlinkReports() { return button("btn2 wide", "Unlink", confirming("Tap again to unlink", async function () { await api("DELETE", "/api/reports"); closeSheet(); S.reports = null; S.reportsAt = 0; await load(); })); }
  async function screensSheet() {
    const r = await api("GET", "/api/screens");
    const code = h("input", { type: "text", required: true, maxlength: 8, autocomplete: "off", autocapitalize: "characters" });
    const name = h("input", { type: "text", required: true, maxlength: 40, value: "Kitchen", autocomplete: "off" });
    sheet("Kitchen screen",
      h("p", {}, "1. On the screen's web browser, open:"), r.addresses.length ? r.addresses.map(function (a) { return h("p", { class: "pick" }, a); }) : h("p", { class: "warn" }, "Can't find the server's home network address. Check it's on the home Wi-Fi or plugged in to the router."),
      h("p", {}, "2. It shows a code. Type it here:"),
      h("form", { class: "col", onsubmit: doing(async function () { await api("POST", "/api/screens", { code: code.value, name: name.value }); toast("Linked. The screen will open by itself."); await screensSheet(); }) }, field("Code", code), field("Call it", name), h("button", { type: "submit", class: "btn wide" }, "Link it")),
      r.screens.length ? h("section", { class: "card" }, r.screens.map(function (s) {
        return h("div", { class: "link row" }, h("span", { class: "grow" }, s.name, h("span", { class: "q small" }, h("br"), "Last seen " + sayDay(iso(new Date(s.lastSeen + S.skew))) + " " + clockTime(new Date(s.lastSeen + S.skew)))), button("btn2", "Unlink", confirming("Tap again", async function () { await api("DELETE", "/api/screens/" + s.id); await screensSheet(); })));
      })) : null, h("p", { class: "small q" }, "Works on your home Wi-Fi only. Anyone at the screen can see and change the calendar, but not logins or settings."));
  }
  async function loginsSheet() {
    const r = await api("GET", "/api/logins");
    const name = h("input", { type: "text", required: true, maxlength: 40, autocomplete: "off" });
    const role = h("select", {}, h("option", { value: "admin" }, "Everything, including settings"), h("option", { value: "member" }, "Calendar and photos"));
    sheet("Logins", r.publicAddress ? h("p", {}, "Phones use ", h("b", {}, r.publicAddress.replace("https://", ""))) : h("p", { class: "warn" }, "Phones can't connect yet. On the server, double-click the BooBooHome icon by the clock, open Phones, and turn it on."),
      h("section", { class: "card" }, r.users.map(function (u) {
        return h("div", { class: "link row" }, h("span", { class: "grow" }, u.name, h("span", { class: "q small" }, h("br"), u.username)), button("btn2", "Reset", confirming("Tap again", async function () { linkSheet(u.name, await api("POST", "/api/logins/" + u.id + "/reset", {})); })), u.id === S.state.me.id ? null : button("btn2", "Remove", confirming("Tap again", async function () { await api("DELETE", "/api/logins/" + u.id); await loginsSheet(); })));
      })),
      h("form", { class: "col", onsubmit: doing(async function () { linkSheet(name.value, await api("POST", "/api/logins/invite", { name: name.value, role: role.value })); }) }, bigger("Add someone", 1.3), field("Their name", name), field("They can use", role), h("button", { type: "submit", class: "btn wide" }, "Make their link")));
  }
  function linkSheet(name, r) {
    sheet(name + "'s link", h("p", {}, "Scan this with their phone's camera, or send them the link. It works once, so only give it to them."), h("img", { class: "qr", src: r.qr, alt: "QR code for the link" }), h("p", { class: "pick" }, r.link),
      button("btn wide", "Copy the link", doing(async function () { await copy(r.link); })), r.atServerOnly ? h("p", { class: "warn" }, "This link only opens on the server itself until phone access is turned on. Turn it on first, then make a new link.") : null);
  }
  async function copy(words) {
    try { await navigator.clipboard.writeText(words); toast("Copied."); } catch (e) { toast("Couldn't copy it. Press and hold the text to copy it yourself."); }
  }
  function passwordSheet() {
    const old = h("input", { type: "password", required: true, autocomplete: "current-password" });
    const next = h("input", { type: "password", required: true, minlength: 10, autocomplete: "new-password" });
    sheet("Change my password", h("form", { class: "col", onsubmit: doing(async function () { await api("POST", "/api/me/password", { password: old.value, newPassword: next.value }); closeSheet(); toast("Changed. Your other devices have been signed out."); }) }, field("Current password", old), field("New password, 10 characters or more", next), h("button", { type: "submit", class: "btn wide" }, "Change it")));
  }
  /** The update button, and how an update is going. It stays current until the sheet closes; the page reloads itself on the new version. */
  function updateCard() {
    const card = h("section", { class: "card col", "aria-live": "polite" }, h("p", { class: "q" }, "Looking for a new version…"));
    let last = "";
    function show(u) {
      const p = u.progress;
      const busy = p && (p.state === "waiting" || p.state === "working");
      const now = JSON.stringify([u, busy]);
      if (now === last) return busy;
      last = now;
      clear(card);
      if (busy) {
        put(card, [bigger("Updating", 1.4), h("p", {}, p.message), h("p", { class: "q" }, "It goes off for a minute or two, then this page comes back by itself. You don't need to stay here.")]);
        return true;
      }
      put(card, [bigger(u.ready ? "Version " + u.latest + " is ready" : u.latest && !u.trouble ? "You're up to date" : "Updates", 1.4), h("p", { class: "q" }, "This is version " + u.version + ".")]);
      if (p && p.state === "failed") put(card, h("p", { class: "warn" }, p.message));
      if (u.trouble) put(card, h("p", { class: "warn" }, u.trouble));
      if (u.ready && u.canUpdate) put(card, [button("btn wide", "Update now", doing(async function () { show(await api("POST", "/api/update", {})); watch(); })), h("p", { class: "small q" }, "Everything you have is kept, and backed up first.")]);
      else if (u.ready) put(card, h("p", {}, "Run the new installer on the server to update."));
      else put(card, button("btn2 wide", "Check again", doing(async function () { last = ""; show(await api("GET", "/api/update?again=1")); })));
      return false;
    }
    let watching = false;
    async function watch() {
      if (watching) return;
      watching = true;
      let gone = false;
      while (document.contains(card)) {
        await new Promise(function (r) { setTimeout(r, 3000); });
        try {
          const u = await api("GET", "/api/update");
          if (u.version !== S.state.version) return void location.reload();
          if (!show(u)) break;
          if (gone) { gone = false; load(); }
        } catch (e) { gone = true; }
      }
      watching = false;
    }
    api("GET", "/api/update").then(function (u) { if (show(u)) watch(); }).catch(function (e) { clear(card).appendChild(h("p", {}, e.message)); });
    return card;
  }
  async function serverSheet() {
    const r = await api("GET", "/api/server");
    sheet("About the server", updateCard(), h("p", {}, "Phone address: " + (r.publicAddress || "not turned on")), h("p", {}, "Last backup: " + (r.lastBackup ? sayDay(r.lastBackup) : "none yet")), h("p", { class: "small q" }, "Backed up every day, on the server, for two weeks. Photos aren't in that backup, so keep your originals. For a spare copy of everything, copy this folder somewhere else:"), h("p", { class: "pick" }, r.dataDir));
  }

  /* ---- Signing in ---- */
  function gate() {
    stopLive();
    clear(over);
    document.documentElement.style.fontSize = "";
    const main = h("main", { class: "gate col" });
    for (let i = 0; i < arguments.length; i += 1) put(main, arguments[i]);
    clear(app).appendChild(main);
  }
  function signInPage() {
    if (S.state.setupNeeded) return gate(h("h1", { class: "t" }, "BooBooHome"), h("p", {}, "It isn't set up yet. On the server, open “Set up BooBooHome” from the Start menu."));
    const half = halfSignedIn();
    if (half) return codePage(half);
    const username = h("input", { type: "text", required: true, autocomplete: "username", autocapitalize: "none", spellcheck: "false" });
    const password = h("input", { type: "password", required: true, autocomplete: "current-password" });
    gate(h("h1", { class: "t" }, "BooBooHome"), h("form", { class: "col", onsubmit: doing(async function () { const r = await api("POST", "/api/sign-in/start", { username: username.value, password: password.value }); halfSignedIn(r.ticket); codePage(r.ticket); }) },
      field("Username", username), field("Password", password), h("button", { type: "submit", class: "btn wide" }, "Next")));
  }
  /** Keeps the place between the two pages, as phones often reload a page after a trip to the authenticator app. Never the password. */
  let halfTicket = null;
  function halfSignedIn(ticket) {
    try {
      if (ticket === undefined) { const t = JSON.parse(sessionStorage.getItem("booboo-half")); return t && t.until > Date.now() ? t.ticket : null; }
      if (ticket) sessionStorage.setItem("booboo-half", JSON.stringify({ ticket: ticket, until: Date.now() + 9 * 60000 })); else sessionStorage.removeItem("booboo-half");
    } catch (e) { if (ticket === undefined) return halfTicket; }
    halfTicket = ticket || null;
    return halfTicket;
  }
  function codePage(ticket, backup) {
    toastBox.className = ""; // an earlier "isn't right" is about the page before
    const code = backup ? h("input", { type: "text", required: true, autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: 14 }) : h("input", { type: "text", required: true, class: "digits", autocomplete: "one-time-code", inputmode: "numeric", maxlength: 9 });
    const restart = function () { halfSignedIn(null); signInPage(); };
    const send = doing(async function () {
      try { await api("POST", "/api/sign-in/finish", { ticket: ticket, code: code.value }); } catch (e) {
        code.value = "";
        if (e.code === "start_again") restart(); else code.focus();
        throw e;
      }
      halfSignedIn(null);
      await load();
    });
    const form = h("form", { class: "col", onsubmit: send }, field(backup ? "Backup code" : "6-digit number", code), h("button", { type: "submit", class: "btn wide" }, "Sign in"));
    // The sixth digit sends it, typed or pasted.
    if (!backup) code.addEventListener("input", function () { if (code.value.replace(/\D/g, "").length === 6) send({ currentTarget: form }); });
    gate(h("h1", { class: "t" }, backup ? "Use a backup code" : "Now the number"), h("p", {}, backup ? "One of the ten you saved when you made your login. Each works once." : "Open your authenticator app and type the number for BooBooHome. No rush: this page waits."), form,
      button("btn2 wide", backup ? "Use the number instead" : "Lost your phone? Use a backup code", function () { codePage(ticket, !backup); }), button("btn2 wide", "Start again", restart));
    code.focus();
  }
  async function joinPage(token) {
    let invite;
    try {
      invite = await api("POST", "/api/join/look", { token: token });
    } catch (e) {
      history.replaceState(null, "", "/");
      return gate(h("h1", { class: "t" }, "BooBooHome"), h("p", {}, e.message), button("btn wide", "Go to sign in", load));
    }
    const reset = invite.kind === "reset";
    const name = h("input", { type: "text", required: true, maxlength: 40, autocomplete: "name", value: invite.name });
    const username = h("input", { type: "text", required: true, maxlength: 60, autocomplete: "username", autocapitalize: "none", spellcheck: "false", value: invite.username });
    username.readOnly = reset;
    const password = h("input", { type: "password", required: true, minlength: 10, autocomplete: "new-password" });
    const code = h("input", { type: "text", required: true, inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7 });
    function first() {
      gate(h("h1", { class: "t" }, reset ? "Back in, " + invite.name : invite.kind === "setup" ? "Welcome to BooBooHome" : "Hi " + invite.name), h("p", {}, "Step 1 of 2. " + (reset ? "Pick a new password." : "Make your login.")),
        h("form", { class: "col", onsubmit: function (e) { e.preventDefault(); second(); } }, reset ? null : field("Your name", name), field("Username", username), field("Password, 10 characters or more", password), h("button", { type: "submit", class: "btn wide" }, "Next")));
    }
    function second() {
      gate(h("h1", { class: "t" }, "One more step"), h("p", {}, "Step 2 of 2. This keeps strangers out, even if they learn your password. Use the same authenticator app you use for Tohyee."),
        h("p", {}, "On another device? Scan this with the app:"), h("img", { class: "qr", src: invite.qr, alt: "QR code for the authenticator app" }),
        h("p", {}, "On this phone? ", h("a", { href: invite.uri }, "Open it in the app"), ", or copy this key into it:"), h("p", { class: "pick" }, invite.secret), button("btn2", "Copy the key", doing(function () { return copy(invite.secret); })),
        h("form", { class: "col", onsubmit: doing(async function () {
          const made = await api("POST", "/api/join", { token: token, name: name.value, username: username.value, password: password.value, code: code.value });
          history.replaceState(null, "", "/");
          third(made.backupCodes);
        }) }, field("Then type the 6-digit code it shows", code), h("button", { type: "submit", class: "btn wide" }, "Finish")), button("btn2 wide", "Back", first));
    }
    function third(codes) {
      gate(h("h1", { class: "t" }, "You're in"), h("p", {}, "Save these backup codes somewhere safe, like your password manager. Each one gets you in once if you lose your phone. They won't show again."), h("div", { class: "card codes" }, codes.map(function (c) { return h("span", {}, c); })), button("btn2 wide", "Copy them", doing(function () { return copy(codes.join("\n")); })), button("btn wide", "I've saved them", load));
    }
    first();
  }
  async function pairPage() {
    let p;
    try {
      p = await api("POST", "/api/pair/start", {});
    } catch (e) {
      gate(h("h1", { class: "t" }, "BooBooHome"), h("p", {}, e.message));
      return void setTimeout(load, 60000);
    }
    gate(h("h1", { class: "t" }, "Link this screen"), h("p", {}, S.state.setupNeeded ? "First set up BooBooHome on the server. Then:" : "On your phone, open BooBooHome, then More, then Kitchen screen. Type this code:"), h("div", { class: "card" }, h("p", { class: "code" }, p.code)), h("p", { class: "q" }, "This page opens by itself once it's linked."));
    fit();
    app.querySelector(".gate").className += " pairing";
    (async function wait() {
      try {
        const r = await api("POST", "/api/pair/check", { secret: p.secret });
        if (r.linked) return void load();
        if (r.gone) return void load();
      } catch (e) { /* try again */ }
      setTimeout(wait, 3000);
    })();
  }

  /* ---- The clock, ambient dim-to-bright touch wake, and always-on Home screen ---- */
  let lastTouch = Date.now();
  let day = "";
  function setDim(on) {
    if (S.dim === on) return;
    S.dim = on;
    const k = app.querySelector(".kitchen");
    if (k) {
      if (on) k.classList.add("is-dim");
      else k.classList.remove("is-dim");
    }
  }
  function wakeScreen() {
    lastTouch = Date.now();
    setDim(false);
  }
  ["pointerdown", "keydown", "touchstart"].forEach(function (name) { window.addEventListener(name, wakeScreen, true); });
  setInterval(function () {
    if (!S.state) return;
    const clock = document.getElementById("clock");
    if (clock) clock.textContent = clockTime(now());
    const shown = document.getElementById("house");
    if (shown && shown.getAttribute("data-scene") !== houseScene() && !over.firstChild) draw();
    if (day && day !== today()) {
      if (S.start < today()) S.start = today();
      S.month = today().slice(0, 8) + "01";
      load();
    }
    day = today();
    if (atScreen() && S.state.screen && !dragging) {
      const quiet = Date.now() - lastTouch;
      const hour = now().getHours();
      if (document.body.classList.contains("deep") !== deepNight()) paint(S.state.screen.theme);
      const night = hour >= NIGHT[0] || hour < NIGHT[1];
      if (!night) setDim(false);
      else if (!over.firstChild && quiet > DIM_AFTER) setDim(true);
      const rest = S.home && S.home.rest === "photos" ? "photo" : "home";
      if (S.page !== rest && quiet > (over.firstChild ? 10 : 3) * 60000) {
        closeSheet();
        S.start = today();
        S.month = today().slice(0, 8) + "01";
        H.edit = false;
        go(rest);
        loadEvents();
      }
    }
  }, 1000);
  setInterval(function () {
    const holder = document.getElementById("show");
    const small = document.getElementById("hphoto");
    if ((!holder && !small) || dragging || pictures().length < 2) return;
    slide = (slide + 1) % order.length;
    const p = currentPhoto();
    if (holder) return void showPhoto(holder, p);
    smallPhoto(p, function (next) { const old = small.querySelector(".spic"); if (old) small.replaceChild(next, old); });
  }, 25000);
  setInterval(function () { if (S.state && (S.state.me || S.state.screen)) load(); }, 10 * 60000);
  load();
})();
