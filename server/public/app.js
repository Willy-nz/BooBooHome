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
    if (!S.page) S.page = atScreen() ? "home" : "today";
    await Promise.all([loadEvents(), loadWeather(), loadPhotos()]);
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
  async function loadPhotos() { try { S.photos = (await api("GET", "/api/photos")).photos; } catch (e) { note(e); } }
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
      if (e.data === "events") await loadEvents();
      else if (e.data === "weather") await loadWeather();
      else if (e.data === "photos") await loadPhotos();
      else if (e.data === "reports") {
        if (!S.reports) return;
        S.reportsAt = Date.now();
        await loadReports();
        if (S.page !== "business") return;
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

  function paint(theme) {
    document.body.className = theme;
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
    const list = app.querySelector(".kitchen .reports");
    const down = list ? list.scrollTop : 0;
    clear(app).appendChild((pages[S.page] || pages.home || pages.today)());
    window.scrollTo(0, scroll);
    if (down && app.querySelector(".kitchen .reports")) app.querySelector(".kitchen .reports").scrollTop = down;
  }
  function go(page) {
    S.page = page;
    S.sub = null;
    window.scrollTo(0, 0);
    draw();
    if (page === "server") loadMonitor();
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
    const names = who.map(function (p) { return p.name; }).join(" and ");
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
    if (sky === "storm") return "stormy";
    if (sky === "rain") return "rainy";
    if (at < up - 30 || at > down + 30) return "night";
    if (at < up + 30 || at > down - 60) return "sunset";
    return sky === "cloud" || sky === "snow" ? "cloudy" : "sunny";
  }
  /** Unified House + Weather + Forecast + Clothes tile. */
  function houseWeatherTile(compact) {
    const w = S.weather;
    const t = today();
    const scene = houseScene();
    const later = now().getHours() >= 14;
    const p = w ? (later ? w.packTomorrow : w.packToday) : null;
    const stage = S.state.house
      ? h("div", { class: "house-stage" }, h("img", { src: "/house/" + scene + ".jpg?" + S.state.house, alt: "", id: "house", "data-scene": scene }))
      : h("div", { class: "house-stage plain " + scene, id: "house", "data-scene": scene }, w ? skyPicture(w.now.sky, 5) : null);
    const head = h("div", { class: "house-head" },
      h("div", {}, h("p", { class: "t house-clock", id: "clock" }, clockTime(now())), h("p", { class: "house-date" }, sayDate(t))),
      w ? h("div", { class: "house-temp-box" }, h("p", { class: "t house-temp" }, w.now.temp + "°"), h("p", { class: "house-words" }, w.now.words + (w.days && w.days[0] ? " · " + w.days[0].min + "°/" + w.days[0].max + "°" : "")))
        : h("div", { class: "house-temp-box" }, h("p", { class: "q small" }, S.state.household.place ? "Updating…" : "No town set")));
    const hours = w && w.ahead && w.ahead.length
      ? h("div", { class: "house-hours" }, w.ahead.slice(0, 5).map(function (x) {
          return h("div", {}, h("p", { class: "q" }, ((x.hour + 11) % 12) + 1 + (x.hour < 12 ? " am" : " pm")), h("p", { class: "htemp" }, x.temp + "°"), x.chance >= 30 ? h("p", { class: "hrain" }, x.chance + "%") : null);
        }))
      : null;
    const forecastDays = w && w.days && w.days.length
      ? h("div", { class: "house-days" }, w.days.slice(0, 5).map(function (d, i) {
          const dt = parse(d.date);
          return h("div", {}, h("span", { class: "q" }, i === 0 ? "Today" : DAYS[dt.getDay()]), skyPicture(d.sky, compact ? 1.55 : 1.75), h("p", {}, h("span", { class: "dhi" }, d.max + "°"), h("span", { class: "dlo" }, d.min + "°")));
        }))
      : null;
    const wear = p
      ? h("div", { class: "house-wear" },
          h("p", { class: "house-wear-title" }, (later ? "Pack for tomorrow" : "Clothes for today") + " · " + p.min + "° to " + p.max + "°"),
          h("p", { class: "house-wear-main" }, p.wear),
          p.extra || p.note ? h("p", { class: "house-wear-sub" }, [p.extra ? "Plus " + p.extra + "." : "", p.note || ""].filter(Boolean).join(" ")) : null)
      : (!w ? h("div", { class: "house-wear" }, h("p", { class: "q small" }, S.state.household.place ? "Can't get the forecast just now. It will keep trying." : "Pick your town on your phone, under More, to see the weather and what to pack.")) : null);
    return h("section", { class: "card house-hero" }, stage, head, h("div", { class: "house-body" }, hours, forecastDays, wear));
  }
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
  const M = { now: null, problem: "", none: false, at: 0, tab: "picks", picks: null, shuffle: false, lists: {}, open: null, inside: null, words: "", found: null, group: "", rooms: [], busy: false };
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
    if (src) box.appendChild(h("img", { src: src, alt: "", loading: "lazy", onerror: function (e) { e.target.style.display = "none"; } }));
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
  function musicStrip() {
    if (!musicOn() || !M.now) return null;
    const g = M.now.filter(function (x) { return x.playing; })[0];
    if (!g) return null;
    return h("section", { class: "card row mstrip" }, button("row grow", [cover(g.art, "tiny"), h("div", { class: "grow" }, h("p", { class: "one" }, h("b", {}, g.title || "Playing")), h("p", { class: "q small one" }, [g.artist, roomNames(g)].filter(Boolean).join(" · ")))], function () { go("music"); }, { "aria-label": "Open music" }), playKeys(g, true));
  }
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
    }));
  }
  function allRooms() {
    return (M.now || []).reduce(function (list, x) { return list.concat(x.rooms.map(function (r) { return { r: r, group: x }; })); }, []).sort(function (a, b) { return a.r.name.localeCompare(b.r.name); });
  }
  function nowCard() {
    const g = musicGroup();
    if (!g) return h("section", { class: "card col mnow" }, h("p", {}, M.problem || "Looking for your speakers…"), M.problem ? button("btn2", "Look again", doing(async function () { await loadNow(); drawMusic(); })) : null);
    return h("section", { class: "card col mnow" },
      M.problem ? h("p", { class: "warn small" }, M.problem) : null,
      h("div", { class: "row" }, cover(g.art, "mid"), h("div", { class: "grow" }, bigger(g.title || "Nothing playing", 1.5), g.artist ? h("p", {}, g.artist) : null, h("p", { class: "q small" }, [roomNames(g), g.source && g.source !== "Plex" && g.source !== g.title ? "from " + g.source : ""].filter(Boolean).join(", ")))),
      h("div", { class: "row mbar" }, playKeys(g), h("div", { class: "grow" }), volumeKeys({ group: g.id }, "Everything")),
      roomPicker(g), allRooms().length > 1 ? button("btn2 mspeak", "Volume for each speaker", speakersSheet) : null);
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
    if (tab === "search" || tab === "picks" || !plexMusic()) return;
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
    drawMusic();
  }
  function pickTiles(list) {
    return h("div", { class: "tiles" }, list.map(function (x) {
      return button("tile", [cover(x.art), h("b", { class: "one" }, x.title), h("span", { class: "q small one" }, x.from)], doing(function () { return startOn("picks/play", { id: x.id, shuffle: M.shuffle && !x.live }); }));
    }));
  }
  function picksPage() {
    const p = M.picks;
    if (!p) return h("p", { class: "q" }, "Loading…");
    const music = p.items.filter(function (x) { return !x.live; });
    const radio = p.items.filter(function (x) { return x.live; });
    const add = S.state.me ? button("btn2", "+ Add from Spotify", spotifySheet) : null;
    return h("div", { class: "col" },
      p.problem ? h("p", { class: "warn small" }, p.problem) : null,
      music.length ? h("div", { class: "row" }, h("h2", { class: "t grow mhead" }, "Playlists and albums"), button("chip", "Shuffle", function () { M.shuffle = !M.shuffle; drawMusic(); }, { "aria-pressed": String(M.shuffle) })) : null, music.length ? pickTiles(music) : null,
      radio.length ? h("h2", { class: "t mhead" }, "Radio") : null, radio.length ? pickTiles(radio) : null,
      !p.items.length && !p.problem ? h("section", { class: "card col" }, bigger("Nothing saved yet", 1.4), h("p", {}, "In the Sonos app, save a playlist or a radio station to your Sonos Favourites. It shows up here."), S.state.me ? null : h("p", {}, "You can also add Spotify links from your phone.")) : null,
      add);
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
    if (!plexMusic() && (M.tab !== "picks" || M.open)) { M.tab = "picks"; M.open = null; }
    if (M.open) {
      const x = M.open.item;
      const songs = (M.inside || []).filter(function (s) { return s.kind === "track"; });
      const deeper = (M.inside || []).filter(function (s) { return s.kind !== "track"; });
      return h("div", { class: "col" }, h("div", { class: "row" }, button("btn2", "‹ Back", function () { M.open = M.open.back; M.inside = null; if (M.open) { const i = M.open.item; M.open = M.open.back; openItem(i); } else drawMusic(true); }), h("div", { class: "grow" }, bigger(x.title, 1.4), x.artist ? h("p", { class: "q" }, x.artist) : null)),
        h("div", { class: "row" }, button("btn", "Play", doing(function () { return playIt(x); })), button("btn2", "Shuffle", doing(function () { return playIt(x, { shuffle: true }); }))),
        !M.inside ? h("p", { class: "q" }, "Loading…") : !M.inside.length ? h("p", { class: "q" }, "Nothing in here.") : [deeper.length ? tiles(deeper) : null, songs.length ? h("section", { class: "card" }, songs.map(function (s) { return songRow(s, function () { return playIt(x, { from: s.id }); }); })) : null]);
    }
    const tabs = !plexMusic() ? null : h("div", { class: "chips mtabs" }, [["picks", "Favourites"], ["albums", "Albums"], ["playlists", "Playlists"], ["artists", "Artists"], ["search", "Search"]].map(function (t) { return button("chip", t[1], function () { M.tab = t[0]; drawMusic(true); loadList(); }, { "aria-pressed": String(M.tab === t[0]) }); }));
    if (M.tab === "picks") return h("div", { class: "col" }, tabs, picksPage());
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
    if (S.page !== "music" && S.page !== "home" && S.page !== "today") return;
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
    const near = S.page === "music" || S.page === "home" || S.page === "today";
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
  function howLong(mins) {
    const n = mins < 60 ? Math.max(1, Math.round(mins)) : mins < 2880 ? Math.round(mins / 60) : Math.round(mins / 1440);
    return n + (mins < 60 ? " minute" : mins < 2880 ? " hour" : " day") + (n === 1 ? "" : "s");
  }
  function stamp(ms) { const d = new Date(ms + S.skew); return (iso(d) === today() ? "" : sayDate(iso(d)) + ", ") + clockTime(d) + (d.getHours() < 12 ? " am" : " pm"); }
  function streamRow(x) {
    const left = x.seconds ? Math.max(0, Math.round((x.seconds - x.at) / 60)) : 0;
    return h("div", { class: "row stream" }, cover(x.art, "tiny"), h("div", { class: "grow" }, h("p", { class: "one" }, h("b", {}, x.title)), x.about ? h("p", { class: "small one" }, x.about) : null,
      h("p", { class: "small q" }, [x.kind, x.who, x.where ? "on " + x.where : "", x.away ? "away from home" : "", x.paused ? "paused" : left ? left + " min left" : ""].filter(Boolean).join(" · ")),
      x.converting ? h("p", { class: "small q" }, "Converting the picture, which works the computer harder") : null,
      x.seconds ? bar(x.at / x.seconds * 100, "How far through") : null));
  }
  function serverBody() {
    const m = V.now;
    if (!m) return h("div", { class: "smon", id: "smon" }, h("section", { class: "card full" }, h("p", {}, V.problem || "Having a look…")));
    const c = m.computer;
    const gb = function (n) { return (n / 1073741824).toFixed(1); };
    const mem = c.memory.used / c.memory.total * 100;
    const meter = function (name, part, about) { return h("section", { class: "card col" }, h("div", { class: "row" }, h("div", { class: "grow" }, bigger(name, 1.4)), bigger(part === null ? "…" : Math.round(part) + "%", 1.4)), bar(part || 0, name), h("p", { class: "q" }, about)); };
    return h("div", { class: "smon", id: "smon" }, V.problem ? h("p", { class: "warn small full" }, V.problem + " This may be out of date.") : null,
      m.services.map(function (s) {
        const up = s.state === "up";
        return h("section", { class: "card col" + (s.id === "plex" ? " full" : "") }, h("div", { class: "row" }, h("i", { class: "light " + s.state }), h("div", { class: "grow" }, bigger(s.name, 1.4), h("p", { class: up ? "q" : "" }, s.about + (!up && s.since ? ", since " + stamp(s.since) : "")))), s.streams && s.streams.length ? s.streams.map(streamRow) : null);
      }),
      meter("CPU", c.cpu, c.cpu === null ? "Measuring" : c.cpu >= 90 ? "Flat out" : c.cpu >= 65 ? "Busy" : "Fine"),
      meter("RAM", mem, gb(c.memory.used) + " of " + gb(c.memory.total) + " GB in use"),
      h("p", { class: "small q full" }, "The computer has been on for " + howLong(c.upMinutes) + ". This page keeps itself up to date."));
  }
  setInterval(function () { if (S.page === "server" && mayMonitor() && !document.hidden && Date.now() - V.at > 4500) loadMonitor(); }, 1000);

  /* ---- The kitchen screen ---- */
  function knav() {
    const items = [["home", "Home"], ["week", "Calendar"], ["photo", "Photos"]];
    if (musicOn()) items.push(["music", "Music"]);
    if (hasBusiness()) items.push(["business", shortName(businessName())]);
    items.push(["server", S.state.stopped && S.state.stopped.length ? [h("i", { class: "light down" }), " Server"] : "Server"]);
    return h("nav", { class: "knav" }, items.map(function (x) { return button("", x[1], function () { go(x[0]); }, { "aria-current": S.page === x[0] ? "page" : null }); }));
  }
  function kpage(title, body, actions, strip) {
    const wide = window.innerWidth > window.innerHeight;
    return h("div", { class: "kitchen" + (wide ? " wide-screen" : "") + (S.dim ? " is-dim" : "") }, h("div", { class: "kin" },
      h("header", { class: "khead row" }, h("h1", { class: "t grow" }, title), actions, button("btn2", "Colours", themeSheet), button("btn", "+ Add", function () { eventSheet(null, { date: S.page === "week" && S.start > today() ? S.start : today() }); })),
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
        button("btn2", "Month view", function () { S.calView = "month"; draw(); }));
    }
    return h("div", { class: "tcal-bar" },
      button("btn2", "‹", function () { turnMonth(-1); }, { "aria-label": "Previous month" }),
      h("h2", { class: "t tcal-month" }, monthTitle(S.month || today().slice(0, 8) + "01")),
      button("btn2", "›", function () { turnMonth(1); }, { "aria-label": "Next month" }),
      button("btn2", "Today", function () { turnMonth(0); }),
      filter,
      withViewToggle ? button("btn2", "By person", function () { S.calView = "week"; draw(); }) : null);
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
            jobsLine(due));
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
      if (eventsOn(set, d, S.calOnly).length || jobsOn(set, d, S.calOnly)) busy.push(d);
    }
    if (!set) return h("p", { class: "q" }, "Loading…");
    if (!busy.length) return h("section", { class: "card" }, h("p", { class: "q" }, "Nothing this month."));
    return h("section", { class: "card" }, h("ul", { class: "tcal-agenda" }, busy.map(function (d) {
      const evs = eventsOn(set, d, S.calOnly);
      const due = jobsOn(set, d, S.calOnly);
      return h("li", {},
        h("div", { class: "row" }, h("strong", { class: "grow" }, d === t ? "Today · " + sayDate(d) : sayDate(d)), button("plus", "+", function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) })),
        h("div", { class: "col" }, evs.map(function (e) { return eventButton(e, d, { names: true, tohyeeTone: true }); }), jobsLine(due)));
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
  function currentPhoto() { const p = pictures(); return p.length ? "/photos/" + p[slide % p.length] + ".jpg" : null; }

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
      return h("div", { class: "kitchen" + (wide ? " wide-screen" : "") }, open,
        h("div", { class: "showcards" },
          h("div", { class: "card" }, h("p", { class: "t big", id: "clock" }, clockTime(now())), h("p", {}, sayDate(today()) + (w ? ", " + w.now.temp + "°" : ""))),
          pack ? h("div", { class: "card col" }, h("p", { class: "q" }, later ? "Pack for tomorrow" : "Clothes for today"), bigger(pack.wear, 1.4), pack.extra ? h("p", {}, "Plus " + pack.extra) : null) : null,
          e ? h("div", { class: "card" + (pack ? " full" : "") }, h("p", { class: "q" }, "Next: " + sayDay(e.date) + (e.startTime ? ", " + sayTime(e.startTime) : "")), bigger(e.title, 1.4)) : null,
          first ? null : h("div", { class: "card full" }, bigger("Your photos will show here", 1.4), h("p", {}, "Add some from your phone, under Photos. Tap anywhere to open the calendar."))));
    },
    home: function () {
      const t = today();
      const first = currentPhoto();
      return kpage(greeting(), h("div", { class: "khome" },
        h("div", { class: "khome-left" }, houseWeatherTile(false)),
        h("div", { class: "khome-right" },
          h("section", { class: "card strip" }, h("div", { class: "row" }, h("h2", { class: "t grow" }, "The next 7 days"), button("btn2", "Full calendar", function () { go("week"); })),
            h("div", { class: "days" }, [0, 1, 2, 3, 4, 5, 6].map(function (i) {
              const d = addDays(t, i);
              const day = parse(d);
              return h("div", { class: "kday" + (i ? "" : " on"), "data-drop": d }, button("n", [day.getDate(), h("span", {}, DAYS[day.getDay()])], function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }),
                eventsOn(S.near, d).map(function (e) { return eventButton(e, d, { drag: true, tohyeeTone: true }); }), jobsLine(jobsOn(S.near, d)));
            }))),
          h("div", { class: "khome-bottom" },
            h("section", { class: "card kphoto" }, first ? photoImage(first) : h("p", { class: "q kempty" }, "Photos you add from your phone show here"), coverButton(first ? "Show photos full screen" : "Photos")),
            comingCard()))), null, [updateStrip(), musicStrip()]);
    },
    week: function () {
      if (S.calView !== "week") {
        return kpage("Shared calendar", h("div", { class: "col grow fits" }, calendarToolbar(true), tohyeeMonthGrid()), null);
      }
      const people = S.state.people;
      const set = S.week;
      const days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(S.start, i); });
      const cols = [{ id: "", name: "Everyone", colour: null }].concat(people);
      const table = h("table", {}, h("thead", {}, h("tr", {}, sized(h("th", {}), "4.4rem"), cols.map(function (p) { return h("th", { class: "t " + (p.id ? "c" + p.colour : ""), scope: "col" }, p.id ? [h("i", { class: "dot" }), " "] : null, p.name); }))),
        h("tbody", {}, days.map(function (d) {
          const day = parse(d);
          return h("tr", {}, h("th", { class: "t" + (d === today() ? " on" : ""), scope: "row" }, DAYS[day.getDay()], h("br"), day.getDate()),
            cols.map(function (p) {
              const mine = eventsOn(set, d, S.calOnly).filter(function (e) { const who = e.people.filter(person); return p.id ? who.indexOf(p.id) >= 0 : !who.length; });
              const cell = h("div", { class: "cell", "data-drop": d + "|" + p.id }, mine.map(function (e) { return eventButton(e, d, { drag: true, person: p.id || null }); }), p.id ? null : jobsLine(jobsOn(set, d, S.calOnly)));
              cell.addEventListener("click", function (c) { if (c.target === cell) eventSheet(null, { date: d, people: p.id ? [p.id] : [] }); });
              return h("td", {}, cell);
            }));
        })));
      if (cols.length > 6) table.style.minWidth = 5 + cols.length * 8.5 + "rem";
      return kpage("Shared calendar", h("div", { class: "col grow fits" }, calendarToolbar(true), h("div", { class: "wk" }, table)), null);
    },
    server: function () {
      const body = serverBody();
      if (S.state.screen && V.now) body.appendChild(h("section", { class: "card row full" }, h("div", { class: "grow" }, bigger("Can this screen play videos?", 1.4), h("p", { class: "q" }, "Plays three short, grainy test clips with no sound. Takes half a minute.")), button("btn", "Try it", doing(tryVideos))));
      return kpage("Server", body, null);
    },
    music: function () { return kpage("Music", musicBody(), null); },
    business: function () { return kpage(businessName(), businessCards(), null); },
  };
  function sized(node, width) { node.style.width = width; return node; }
  function greeting() { const x = now().getHours(); return x < 12 ? "Good morning" : x < 17 ? "Good afternoon" : "Good evening"; }
  function coverButton(label) {
    const b = button("", "", function () { go("photo"); }, { "aria-label": label });
    b.style.cssText = "position:absolute;top:0;left:0;width:100%;height:100%";
    return b;
  }
  function photoImage(src) { return h("img", { src: src, alt: "" }); }
  function comingCard() {
    const t = today();
    const later = S.near ? S.near.events.filter(function (e) { return e.date > addDays(t, 6); }).slice(0, 3) : [];
    return h("section", { class: "card col" }, h("p", { class: "q" }, "After that"), later.length ? later.map(function (e) { return h("p", {}, h("b", {}, DAYS[parse(e.date).getDay()] + " " + parse(e.date).getDate() + " "), e.title); }) : h("p", {}, "Nothing else in the next fortnight."));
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
  function showPhoto(holder, src) {
    const img = new Image();
    img.alt = "";
    img.onload = function () {
      const tall = img.naturalHeight > img.naturalWidth;
      const tallScreen = window.innerHeight > window.innerWidth;
      img.style.objectFit = tall === tallScreen ? "cover" : "contain";
      const old = Array.prototype.slice.call(holder.querySelectorAll("img"));
      holder.appendChild(img);
      setTimeout(function () { img.className = "in"; }, 30);
      setTimeout(function () { old.forEach(function (o) { if (o.parentNode) o.parentNode.removeChild(o); }); }, 1400);
    };
    img.src = src;
  }

  /* ---- Phones ---- */
  function ptabs() {
    return h("nav", { class: "tabs" }, [["today", "Home"], ["week", "Calendar"], ["photos", "Photos"]].concat(musicOn() ? [["music", "Music"]] : [], [["more", "More"]]).map(function (x) { return button("", x[1], function () { go(x[0]); }, { "aria-current": S.page === x[0] ? "page" : null }); }));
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
        h("div", { class: "col" }, list.length ? list.map(function (e) { return eventButton(e, d, { names: true, tohyeeTone: true }); }) : h("p", { class: "q" }, set ? "Nothing on" : "Loading…"), jobsLine(jobsOn(set, d))),
        button("plus", "+", function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }));
    }));
  }
  const phone = {
    today: function () {
      const t = today();
      return ppage(S.state.me.name ? greeting() + ", " + S.state.me.name : greeting(), null, nextStep(),
        houseWeatherTile(true), musicStrip(), dayList(S.near, [t, addDays(t, 1)], { words: true }), button("btn wide", "+ Add to the calendar", function () { eventSheet(null, { date: t }); }));
    },
    week: function () {
      return ppage("Shared calendar", button("btn", "+ Add", function () { eventSheet(null, { date: today() }); }), calendarToolbar(false), tohyeeMonthAgenda());
    },
    photos: photosPage,
    server: function () { return ppage("Server", button("btn2", "Back", function () { go("more"); }), serverBody()); },
    music: function () { return ppage("Music", null, musicBody()); },
    more: function () {
      const admin = S.state.me.role === "admin";
      const item = function (name, about, act) { return button("link", [h("span", { class: "grow" }, name, about ? h("span", { class: "q small" }, h("br"), about) : null), h("span", { "aria-hidden": "true" }, "›")], act); };
      const s = S.state;
      return ppage("More", null,
        admin ? h("section", { class: "card" },
          item("Family", s.people.length ? s.people.map(function (p) { return p.name; }).join(", ") : "Add who's at home, and pets", peopleSheet),
          item("Kitchen screen", "Link the screen on the wall", doing(screensSheet)),
          item("Logins", "Add someone's phone", doing(loginsSheet)),
          item("Weather", s.household.place || "Pick your town", placeSheet),
          item("House pictures", s.house ? "Added" : "Your own house on Home", houseSheet),
          item("Work photos in Tohyee", "Let Tohyee show the Work folder", doing(workShareSheet)),
          item("Tohyee calendar", s.tohyee.linked ? "Linked to " + (s.tohyee.organisation || "Tohyee") : "Not linked", tohyeeSheet),
          item("Tohyee reports", s.reports.linked ? s.reports.picked + " picked" : "Show a report from Analytics", doing(reportsSheet)),
          item("Plex music", s.music.plex.linked ? "Linked to " + s.music.plex.name : "Play it on your Sonos speakers", plexSheet)) : null,
        hasBusiness() ? h("section", { class: "card" }, item(shortName(businessName()), s.reports.picked ? "Reports, orders and jobs" : "Orders and jobs", function () { go("business"); })) : null,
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
      ["screen", true, "Link the kitchen screen", "Takes a minute, standing in front of it.", "Show me how", doing(screensSheet)],
      ["tohyee", !s.tohyee.linked, "Use Tohyee's calendar", "Then both always show the same thing.", "Link it", tohyeeSheet],
    ].filter(function (x) { return x[1] && later.indexOf(x[0]) < 0; });
    const x = steps[0];
    if (!x) return null;
    return h("section", { class: "card col" }, h("p", { class: "q" }, "Next step"), bigger(x[2], 1.5), h("p", {}, x[3]), h("div", { class: "row" }, button("btn", x[4], x[5]), button("btn2", x[0] === "screen" ? "Done" : "Not now", function () {
      try { localStorage.setItem("booboo-later", JSON.stringify(later.concat(x[0]))); } catch (e) { /* it will ask again next time */ }
      draw();
    })));
  }

  /* ---- Photos: Personal, Work and the frame's ---- */
  const L = { tab: "personal", lists: {}, send: null };
  async function loadLibrary(more) {
    const tab = L.tab;
    if (tab === "frame") return loadPhotos();
    const have = L.lists[tab];
    if (more && !(have && have.more)) return;
    try {
      const r = await api("GET", "/api/library?folder=" + tab + (more ? "&before=" + have.more : ""));
      L.lists[tab] = { items: more ? have.items.concat(r.items) : r.items, more: r.more };
      S.state.library = r.about;
    } catch (e) { note(e); if (more) throw e; L.lists[tab] = { items: have ? have.items : [], more: null, problem: e.message }; }
  }
  function drawPhotos() { if (S.page === "photos" && !over.firstChild) draw(); }
  function photosPage() {
    const about = S.state.library;
    if (!about.chosen) return framePage(true);
    if (L.tab !== "frame" && !L.lists[L.tab]) loadLibrary().then(drawPhotos);
    const tabs = h("div", { class: "chips" }, [["personal", "Personal"], ["work", "Work"], ["frame", "Frame"]].map(function (t) { return button("chip", t[1] + (about.counts[t[0]] ? " " + about.counts[t[0]].toLocaleString() : ""), function () { L.tab = t[0]; draw(); loadLibrary().then(drawPhotos); }, { "aria-pressed": String(L.tab === t[0]) }); }));
    const trouble = [about.problem, about.moving ? "Your photos are moving to their new place: " + about.moving.done + " of " + about.moving.total + "." : "", about.low ? "The drive your photos are on is getting full." : "", about.hasCopy ? about.copyProblem : "There's no second copy of these yet, so keep your originals."].filter(Boolean);
    const input = h("input", { type: "file", accept: "image/*,video/*", multiple: true, hidden: true });
    input.addEventListener("change", function () { const files = Array.prototype.slice.call(input.files); input.value = ""; if (files.length) whereSheet(files); });
    const list = L.lists[L.tab];
    return ppage("Photos", null, trouble.map(function (x) { return h("p", { class: "small warn" }, x); }), input,
      L.send ? sendCard() : button("btn wide", "Add photos", function () { input.click(); }, { id: "add-photos" }), tabs,
      L.tab === "frame" ? frameGrid() : !list ? h("p", { class: "q" }, "Loading…") : h("div", { class: "col" }, list.problem ? h("p", { class: "warn" }, list.problem) : null, list.items.length ? byMonth(list.items) : h("p", { class: "q" }, "None yet."), list.more ? button("btn2 wide", "Show more", doing(async function () { await loadLibrary(true); draw(); })) : null));
  }
  function byMonth(items) {
    const months = [];
    items.forEach(function (x) {
      const d = new Date(x.taken);
      const name = d.toLocaleDateString("en-NZ", { month: "long", year: "numeric" });
      if (!months.length || months[months.length - 1].name !== name) months.push({ name: name, items: [] });
      months[months.length - 1].items.push(x);
    });
    return months.map(function (m) {
      return h("section", {}, h("h2", { class: "month" }, m.name), h("div", { class: "photos" }, m.items.map(function (x) {
        return button(x.onFrame ? "loved" : "", x.kind === "video" ? h("span", { class: "vid" }, h("span", { "aria-hidden": "true" }, "▶"), h("span", { class: "small one" }, x.name)) : h("img", { src: "/library/" + x.id + "/s.jpg", alt: x.name, loading: "lazy", onerror: function (e) { const n = h("span", { class: "vid small" }, x.name); if (e.target.parentNode) e.target.parentNode.replaceChild(n, e.target); } }), function () { lookSheet(items, items.indexOf(x)); });
      })));
    });
  }
  function lookSheet(items, i) {
    const x = items[i];
    const big = x.kind === "video" ? h("video", { src: "/library/" + x.id + "/original", controls: true, playsinline: true, preload: "metadata" }) : h("img", { src: "/library/" + x.id + "/l.jpg", alt: x.name });
    big.className = "big";
    const step = function (n, sign, word) { return items[i + n] ? button("btn2", sign, function () { lookSheet(items, i + n); }, { "aria-label": word }) : null; };
    sheet(new Date(x.taken).toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric" }), big,
      x.kind === "photo" ? button(x.onFrame ? "btn wide" : "btn2 wide", x.onFrame ? "♥ On the frame" : "♡ Show on the frame", doing(async function () {
        await api("POST", "/api/library/" + x.id + "/frame", { on: !x.onFrame });
        x.onFrame = !x.onFrame;
        lookSheet(items, i);
      }), { "aria-pressed": String(x.onFrame) }) : h("p", { class: "small q" }, "If it doesn't play here, save it and open it on your phone."),
      h("div", { class: "row" }, step(-1, "‹ Newer", "Newer"), h("a", { class: "btn2 grow", href: "/library/" + x.id + "/original?save", download: x.name }, "Save"), step(1, "Older ›", "Older")),
      h("p", { class: "small q" }, x.name + (x.addedBy ? ", from " + x.addedBy : "")));
  }
  function frameGrid() {
    const shown = S.photos.slice(0, S.more || 60);
    return h("div", { class: "col" }, shown.length ? h("div", { class: "photos" }, shown.map(function (p) { return button("", h("img", { src: "/photos/" + p.id + ".jpg", alt: "Photo added by " + p.addedBy, loading: "lazy" }), function () { photoSheet(p); }); })) : h("p", { class: "q" }, S.state.library.chosen ? "None yet. Open one in Personal or Work and tap the heart." : "None yet."),
      S.photos.length > shown.length ? button("btn2 wide", "Show more", function () { S.more = (S.more || 60) + 60; draw(); }) : null);
  }
  /** Before a place for photos is chosen: only the frame's, made smaller. */
  function framePage() {
    const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
    input.addEventListener("change", doing(function () { return sendPhotos(Array.prototype.slice.call(input.files)); }));
    return ppage("Photos", null, h("p", {}, "The ones you add here show on the kitchen screen."), input, button("btn wide", "Add photos", function () { input.click(); }, { id: "add-photos" }), frameGrid(),
      S.state.me.role === "admin" ? h("section", { class: "card" }, h("p", {}, h("b", {}, "Want to keep all your photos here?")), h("p", { class: "q" }, "On the server, open BooBooHome's window, then Photos, and choose a place.")) : null);
  }
  function photoSheet(p) {
    const img = h("img", { src: "/photos/" + p.id + ".jpg", alt: "", class: "big" });
    const kept = S.state.library.chosen;
    sheet("On the frame", img, button("btn2 wide", kept ? "Take it off the frame" : "Take it out", confirming(kept ? "Tap again to take it off" : "Tap again to take it out", async function () { await api("DELETE", "/api/photos/" + p.id); L.lists = {}; closeSheet(); await loadPhotos(); draw(); })), kept ? h("p", { class: "small q" }, "It stays in your other photos.") : null);
  }
  function sized(n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : n >= 1e6 ? Math.round(n / 1e6) + " MB" : Math.ceil(n / 1e3) + " KB"; }
  function whereSheet(files) {
    const total = files.reduce(function (n, f) { return n + f.size; }, 0);
    const videos = files.filter(function (f) { return f.type.indexOf("video/") === 0; }).length;
    const photos = files.length - videos;
    let frame = false;
    const tick = h("input", { type: "checkbox" });
    tick.addEventListener("change", function () { frame = tick.checked; });
    const to = function (folder, name, about) { return button("btn wide", name, function () { closeSheet(); L.tab = folder; sendAll(files, folder, frame); }, { "aria-label": name + ". " + about }); };
    sheet("Where do they go?", h("p", {}, [photos ? photos + (photos === 1 ? " photo" : " photos") : "", videos ? videos + (videos === 1 ? " video" : " videos") : ""].filter(Boolean).join(" and ") + ", " + sized(total) + "."),
      photos ? h("label", { class: "tick row" }, tick, h("span", { class: "grow" }, "Also show on the frame")) : null,
      to("personal", "Personal", "Family photos"), to("work", "Work", "Business photos"), h("p", { class: "small q" }, "They go at full size, and stay on your phone too."));
  }
  function sendCard() {
    const j = L.send;
    const pct = j.total ? j.sent / j.total * 100 : 0;
    return h("section", { class: "card col", id: "sending", "aria-live": "off" }, h("p", {}, h("b", {}, j.waiting ? "Waiting for the connection…" : "Sending " + Math.min(j.i + 1, j.n) + " of " + j.n)), bar(pct, "Sent"),
      h("p", { class: "small q" }, sized(j.sent) + " of " + sized(j.total) + ". Keep BooBooHome open until it's done."), button("btn2 wide", "Stop", function () { j.stop = true; }));
  }
  function drawSend() { const c = document.getElementById("sending"); if (c && L.send) c.parentNode.replaceChild(sendCard(), c); }
  function rest(ms) { return new Promise(function (go) { setTimeout(go, ms); }); }
  /** Sends photos one after another, in pieces. A lost connection waits and carries on from where it was. */
  async function sendAll(files, folder, frame) {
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
          const s = await keepTrying(function () { return api("POST", "/api/library/start", { folder: folder, name: f.name, size: f.size, taken: f.lastModified, frame: frame }); });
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
    L.lists = {};
    await loadLibrary();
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
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        const scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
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
    const add = button("btn wide", S.state.house ? "Choose a new file" : "Choose the file", function () { input.click(); });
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
    sheet("House pictures", S.state.house ? h("img", { src: "/house/sunny.jpg?" + S.state.house, alt: "", class: "big" }) : null,
      h("p", {}, "They stay on your home server. Only your logins and the kitchen screen can see them."), input, add,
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
  async function workShareSheet() {
    const s = await api("GET", "/api/work-share");
    const make = async function () {
      const key = (await api("POST", "/api/work-share", {})).key;
      const box = h("input", { type: "text", readonly: true, value: key });
      sheet("Work photos in Tohyee", h("p", {}, "In Tohyee, open Work photos and paste this key. Copy it now: it isn't shown again."), field("Key", box),
        button("btn wide", "Copy", doing(async function () {
          try { await navigator.clipboard.writeText(key); toast("Copied."); } catch (e) { box.focus(); box.select(); toast("Press and hold the key to copy it."); }
        })));
    };
    sheet("Work photos in Tohyee", h("p", {}, s.on ? "Tohyee can see the Work folder." + (s.used ? " It last looked " + new Date(s.used).toLocaleString("en-NZ", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + "." : " It hasn't looked yet.") : "Tohyee can show the photos and videos in Work. It never sees Personal, and can't change anything."),
      h("p", { class: "small q" }, "Everyone in that Tohyee organisation, apart from farm staff and people who only view reports, can see them."),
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
      if (!over.firstChild && quiet > DIM_AFTER) setDim(true);
      if (S.page !== "home" && quiet > (over.firstChild ? 10 : 3) * 60000) {
        closeSheet();
        S.start = today();
        S.month = today().slice(0, 8) + "01";
        go("home");
        loadEvents();
      }
    }
  }, 1000);
  setInterval(function () {
    const holder = document.getElementById("show");
    if (!atScreen() || !holder || pictures().length < 2) return;
    slide = (slide + 1) % order.length;
    showPhoto(holder, currentPhoto());
  }, 25000);
  setInterval(function () { if (S.state && (S.state.me || S.state.screen)) load(); }, 10 * 60000);
  load();
})();
