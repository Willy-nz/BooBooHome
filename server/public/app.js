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
  const S = { state: null, page: "", start: "", events: {}, near: null, week: null, weather: null, photos: [], skew: 0, offline: false, sub: null };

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
      throw new Error("Can't reach BooBooHome. Check the Wi-Fi, then try again.");
    }
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      const error = new Error(data.error || "Something went wrong. Try again.");
      error.code = data.code;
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
    if (!S.page) S.page = atScreen() ? "photo" : "today";
    await Promise.all([loadEvents(), loadWeather(), loadPhotos()]);
    startLive();
    draw();
  }
  async function loadEvents() {
    const start = S.start;
    const t = today();
    try {
      const near = await api("GET", "/api/events?from=" + t + "&to=" + addDays(t, 13));
      const week = start >= t && start <= addDays(t, 7) ? near : await api("GET", "/api/events?from=" + start + "&to=" + addDays(start, 6));
      S.near = near;
      if (start === S.start) S.week = week;
    } catch (e) { note(e); }
  }
  async function loadWeather() { try { S.weather = (await api("GET", "/api/weather")).weather; } catch (e) { note(e); } }
  async function loadPhotos() { try { S.photos = (await api("GET", "/api/photos")).photos; } catch (e) { note(e); } }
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
    clear(app).appendChild((pages[S.page] || pages.home || pages.today)());
    window.scrollTo(0, scroll);
  }
  function go(page) {
    S.page = page;
    S.sub = null;
    window.scrollTo(0, 0);
    draw();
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
  function colourOf(e, personId) {
    if (S.state.household.colourBy === "type") return e.label === "business" ? "c2" : "c0";
    const p = person(personId || e.people[0]);
    return p ? "c" + p.colour : "none";
  }
  function person(id) { return S.state.people.filter(function (p) { return p.id === id; })[0]; }
  function eventsOn(set, date) { return set ? set.events.filter(function (e) { return e.date <= date && e.endDate >= date; }) : []; }
  function jobsOn(set, date) { return (set && set.jobsDue[date]) || 0; }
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
    const node = h("button", { type: "button", class: "ev " + colourOf(e, o.person) + (o.drag ? " drag" : "") },
      when || (o.names && names) ? h("small", {}, [when, o.names && names].filter(Boolean).join(" · ")) : null, e.title,
      many && !o.names ? h("span", { class: "dots" }, who.map(function (p) { return h("i", { class: "dot c" + p.colour }); })) : null);
    node.setAttribute("aria-label", [e.title, sayDay(date), when, names].filter(Boolean).join(", "));
    node.addEventListener("click", function () { if (!node.dragged) eventSheet(e); });
    if (o.drag) node.addEventListener("pointerdown", function (down) { startDrag(down, node, { event: e, date: date, person: o.person || null }); });
    return node;
  }
  function jobsLine(n) {
    return n ? h("p", { class: "small q" }, n + (n === 1 ? " Glimmers job due" : " Glimmers jobs due").replace("Glimmers", S.state.tohyee.organisation ? shortName(S.state.tohyee.organisation) : "business")) : null;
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
  function weatherLine() {
    const w = S.weather;
    return w ? w.now.words + ", " + w.now.temp + "°" : "";
  }
  /** From 2 pm the bags are for tomorrow; before that, for today. */
  function packCard(cls) {
    const w = S.weather;
    if (!w) return null;
    const later = now().getHours() >= 14;
    const p = later ? w.packTomorrow : w.packToday;
    if (!p) return null;
    return h("section", { class: "card col " + (cls || "") }, h("p", { class: "q" }, (later ? "Pack for tomorrow" : "Clothes for today") + ", " + p.min + "° to " + p.max + "°"), bigger(p.wear, 1.5), p.extra ? h("p", {}, "Plus " + p.extra + ".") : null, p.note ? h("p", { class: "q" }, p.note) : null);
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

  /* ---- The kitchen screen ---- */
  function knav() {
    const items = [["photo", "Photos"], ["home", "Home"], ["week", "Week"]];
    if (S.state.tohyee.linked && S.state.tohyee.summary) items.push(["business", shortName(S.state.tohyee.organisation || "Business")]);
    return h("nav", { class: "knav" }, items.map(function (x) { return button("", x[1], function () { go(x[0]); }, { "aria-current": S.page === x[0] ? "page" : null }); }));
  }
  function kpage(title, body, actions) {
    const wide = window.innerWidth > window.innerHeight;
    return h("div", { class: "kitchen" + (wide ? " wide-screen" : "") }, h("div", { class: "kin" },
      h("header", { class: "khead row" }, h("h1", { class: "t grow" }, title), actions, button("btn2", "Colours", themeSheet), button("btn", "+ Add", function () { eventSheet(null, { date: S.page === "week" && S.start > today() ? S.start : today() }); })),
      tohyeeWarning(), body, knav()));
  }
  function weekWord(start) { return start === today() ? "The next 7 days" : "From " + sayDate(start); }
  async function turn(days) {
    S.start = days ? addDays(S.start, days) : today();
    S.week = null;
    draw();
    await loadEvents();
    draw();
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
      const w = S.weather;
      const t = today();
      const first = currentPhoto();
      return kpage(greeting(), h("div", { class: "kgrid" },
        h("section", { class: "card col" }, h("div", { class: "row" }, w ? skyPicture(w.now.sky, 4.6) : null, h("div", { class: "grow" }, h("p", { class: "t big", id: "clock" }, clockTime(now())), h("p", {}, sayDate(t)), w ? h("p", { class: "q" }, weatherLine()) : null)),
          w && w.ahead.length ? h("div", { class: "hours" }, w.ahead.map(function (x) { return h("div", {}, h("p", { class: "q" }, ((x.hour + 11) % 12) + 1 + (x.hour < 12 ? " am" : " pm")), h("p", {}, x.temp + "°"), x.chance >= 30 ? h("p", { class: "q" }, x.chance + "% rain") : null); })) : null),
        packCard() || h("section", { class: "card col" }, h("p", { class: "q" }, "Weather"), h("p", {}, S.state.household.place ? "Can't get the forecast just now. It will keep trying." : "Pick your town on your phone, under More, to see the weather and what to pack.")),
        h("section", { class: "card strip" }, h("div", { class: "row" }, h("h2", { class: "t grow" }, "The next 7 days"), h("p", { class: "small q" }, "Drag to move, tap to change")),
          h("div", { class: "days" }, [0, 1, 2, 3, 4, 5, 6].map(function (i) {
            const d = addDays(t, i);
            const day = parse(d);
            return h("div", { class: "kday" + (i ? "" : " on"), "data-drop": d }, button("n", [day.getDate(), h("span", {}, DAYS[day.getDay()])], function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }),
              eventsOn(S.near, d).map(function (e) { return eventButton(e, d, { drag: true }); }), jobsLine(jobsOn(S.near, d)));
          }))),
        h("section", { class: "card kphoto" }, first ? photoImage(first) : h("p", { class: "q kempty" }, "Photos you add from your phone show here"), coverButton(first ? "Show photos full screen" : "Photos")), comingCard()), null);
    },
    week: function () {
      const people = S.state.people;
      const set = S.week;
      const days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(S.start, i); });
      const cols = [{ id: "", name: "Everyone", colour: null }].concat(people);
      const table = h("table", {}, h("thead", {}, h("tr", {}, sized(h("th", {}), "4.4rem"), cols.map(function (p) { return h("th", { class: "t " + (p.id ? "c" + p.colour : ""), scope: "col" }, p.id ? [h("i", { class: "dot" }), " "] : null, p.name); }))),
        h("tbody", {}, days.map(function (d) {
          const day = parse(d);
          return h("tr", {}, h("th", { class: "t" + (d === today() ? " on" : ""), scope: "row" }, DAYS[day.getDay()], h("br"), day.getDate()),
            cols.map(function (p) {
              const mine = eventsOn(set, d).filter(function (e) { const who = e.people.filter(person); return p.id ? who.indexOf(p.id) >= 0 : !who.length; });
              const cell = h("div", { class: "cell", "data-drop": d + "|" + p.id }, mine.map(function (e) { return eventButton(e, d, { drag: true, person: p.id || null }); }), p.id ? null : jobsLine(jobsOn(set, d)));
              cell.addEventListener("click", function (c) { if (c.target === cell) eventSheet(null, { date: d, people: p.id ? [p.id] : [] }); });
              return h("td", {}, cell);
            }));
        })));
      if (cols.length > 6) table.style.minWidth = 5 + cols.length * 8.5 + "rem";
      return kpage(weekWord(S.start), h("div", { class: "wk" }, table), [button("btn2", "‹", function () { turn(-7); }, { "aria-label": "Earlier week" }), S.start === today() ? null : button("btn2", "Today", function () { turn(0); }), button("btn2", "›", function () { turn(7); }, { "aria-label": "Later week" })]);
    },
    business: function () { return kpage(S.state.tohyee.organisation || "Business", businessCards(), null); },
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
  function businessCards() {
    const s = S.state.tohyee.summary;
    if (!s) return h("div", { class: "col grow" }, h("p", {}, "Nothing to show yet."));
    const w = s.workshop;
    const list = [["Orders to send", s.ordersToSend]].concat(w ? [["Jobs due today", w.dueToday], ["Jobs running late", w.late], ["Jobs open", w.open], ["Kits out with customers", w.kitsOut], ["Away at suppliers", w.awayAtSuppliers], ["Finished this week", w.finishedThisWeek]] : []);
    return h("div", { class: "col grow" }, h("div", { class: "pair" }, list.map(function (x) { return h("section", { class: "card" }, bigger(String(x[1]), 2.6), h("p", {}, x[0])); })), h("p", { class: "small q" }, "From Tohyee. Counts only, never customers or money."));
  }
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
    return h("nav", { class: "tabs" }, [["today", "Today"], ["week", "Week"], ["photos", "Photos"], ["more", "More"]].map(function (x) { return button("", x[1], function () { go(x[0]); }, { "aria-current": S.page === x[0] ? "page" : null }); }));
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
        h("div", { class: "col" }, list.length ? list.map(function (e) { return eventButton(e, d, { names: true }); }) : h("p", { class: "q" }, set ? "Nothing on" : "Loading…"), jobsLine(jobsOn(set, d))),
        button("plus", "+", function () { eventSheet(null, { date: d }); }, { "aria-label": "Add on " + sayDate(d) }));
    }));
  }
  const phone = {
    today: function () {
      const t = today();
      const w = S.weather;
      return ppage(S.state.me.name ? greeting() + ", " + S.state.me.name : greeting(), null, nextStep(),
        h("section", { class: "card row" }, w ? skyPicture(w.now.sky, 3.6) : null, h("div", { class: "grow" }, bigger(sayDate(t), 1.35), w ? h("p", { class: "q" }, weatherLine() + ". " + w.days[0].min + "° to " + w.days[0].max + "° in " + w.place) : null)),
        packCard(), dayList(S.near, [t, addDays(t, 1)], { words: true }), button("btn wide", "+ Add to the calendar", function () { eventSheet(null, { date: t }); }));
    },
    week: function () {
      return ppage("Week", null, h("div", { class: "row" }, h("p", { class: "grow" }, weekWord(S.start)), S.start === today() ? null : button("btn2", "Today", function () { turn(0); }), button("btn2", "‹", function () { turn(-7); }, { "aria-label": "Earlier week" }), button("btn2", "›", function () { turn(7); }, { "aria-label": "Later week" })),
        dayList(S.week, [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(S.start, i); })));
    },
    photos: function () {
      const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
      input.addEventListener("change", doing(function () { return sendPhotos(Array.prototype.slice.call(input.files)); }));
      const shown = S.photos.slice(0, S.more || 60);
      return ppage("Photos", null, h("p", {}, "The ones you add here show on the kitchen screen. Only photos you pick, and only on your own server."), input,
        button("btn wide", "Add photos", function () { input.click(); }, { id: "add-photos" }),
        shown.length ? h("div", { class: "photos" }, shown.map(function (p) { return button("", h("img", { src: "/photos/" + p.id + ".jpg", alt: "Photo added by " + p.addedBy, loading: "lazy" }), function () { photoSheet(p); }); })) : h("p", { class: "q" }, "None yet."),
        S.photos.length > shown.length ? button("btn2 wide", "Show more", function () { S.more = (S.more || 60) + 60; draw(); }) : null);
    },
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
          item("Tohyee calendar", s.tohyee.linked ? "Linked to " + (s.tohyee.organisation || "Tohyee") : "Not linked", tohyeeSheet)) : null,
        s.tohyee.linked && s.tohyee.summary ? h("section", { class: "card" }, item(shortName(s.tohyee.organisation || "Business"), "Orders and jobs", function () { sheet(s.tohyee.organisation, businessCards()); })) : null,
        h("section", { class: "card" }, item("Colours", null, themeSheet), item("Change my password", null, passwordSheet), admin ? item("About the server", s.updateReady ? "A new version is ready" : "Updates and backups", doing(serverSheet)) : null),
        button("btn2 wide", "Sign out", doing(async function () { await api("POST", "/api/sign-out", {}); stopLive(); S.page = ""; await load(); })),
        s.weather || s.household.place ? h("p", { class: "small q" }, "Weather from Open-Meteo.com (CC BY 4.0)") : null);
    },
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

  function photoSheet(p) {
    const img = h("img", { src: "/photos/" + p.id + ".jpg", alt: "" });
    img.style.cssText = "width:100%;border-radius:1rem";
    sheet("Photo", img, button("btn2 wide", "Take it out", confirming("Tap again to take it out", async function () { await api("DELETE", "/api/photos/" + p.id); closeSheet(); await loadPhotos(); draw(); })));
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
    sheet("Logins", r.publicAddress ? h("p", {}, "Phones use ", h("b", {}, r.publicAddress.replace("https://", ""))) : h("p", { class: "warn" }, "Phones can't connect yet. On the server, right-click the BooBooHome icon by the clock and choose “Turn on phone access”."),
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
    const username = h("input", { type: "text", required: true, autocomplete: "username", autocapitalize: "none", spellcheck: "false" });
    const password = h("input", { type: "password", required: true, autocomplete: "current-password" });
    const code = h("input", { type: "text", required: true, autocomplete: "one-time-code", inputmode: "text", maxlength: 14, autocapitalize: "none" });
    gate(h("h1", { class: "t" }, "BooBooHome"), h("form", { class: "col", onsubmit: doing(async function () { await api("POST", "/api/sign-in", { username: username.value, password: password.value, code: code.value }); await load(); }) },
      field("Username", username), field("Password", password), field("6-digit code from your authenticator app", code), h("button", { type: "submit", class: "btn wide" }, "Sign in")),
    h("p", { class: "small q" }, "Lost your phone? Type one of your backup codes in the code box instead."));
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

  /* ---- The clock, the slideshow, and going back to photos when nobody's there ---- */
  let lastTouch = Date.now();
  let day = "";
  ["pointerdown", "keydown", "touchstart"].forEach(function (name) { window.addEventListener(name, function () { lastTouch = Date.now(); }, true); });
  setInterval(function () {
    if (!S.state) return;
    const clock = document.getElementById("clock");
    if (clock) clock.textContent = clockTime(now());
    if (day && day !== today()) {
      if (S.start < today()) S.start = today();
      load();
    }
    day = today();
    if (atScreen() && S.state.screen && S.page !== "photo" && !dragging) {
      const quiet = Date.now() - lastTouch;
      if (quiet > (over.firstChild ? 10 : 3) * 60000) {
        closeSheet();
        S.start = today();
        go("photo");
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
