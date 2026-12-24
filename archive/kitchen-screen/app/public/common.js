/* Written for old browsers too: photo frames often run an old Android. */
var Boo = (function () {
  "use strict";
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function iso(d) { return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function at(date) { var p = date.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  return {
    DAYS: DAYS, MONTHS: MONTHS, pad: pad, at: at,
    today: function () { var n = new Date(); return n.getFullYear() + "-" + pad(n.getMonth() + 1) + "-" + pad(n.getDate()); },
    addDays: function (date, days) { var d = at(date); d.setUTCDate(d.getUTCDate() + days); return iso(d); },
    between: function (a, b) { return Math.round((at(b) - at(a)) / 86400000); },
    dayName: function (date) { var d = at(date); return DAYS[d.getUTCDay()] + " " + d.getUTCDate() + " " + MONTHS[d.getUTCMonth()]; },
    time: function (t) { var p = t.split(":"), h = +p[0]; return (h % 12 || 12) + (p[1] === "00" ? "" : ":" + p[1]) + (h < 12 ? "am" : "pm"); },
    /** Makes an element. Words always go in as text, never as HTML. */
    el: function (tag, className, text) { var e = document.createElement(tag); if (className) e.className = className; if (text !== undefined && text !== null) e.textContent = text; return e; },
    empty: function (e) { while (e.firstChild) e.removeChild(e.firstChild); return e; },
    call: function (method, path, body, done, onProgress) {
      var x = new XMLHttpRequest();
      x.open(method, path);
      x.timeout = body && body.size ? 300000 : 25000;
      x.setRequestHeader("X-BooBooHome", "1");
      if (body && !body.size) x.setRequestHeader("Content-Type", "application/json");
      x.onload = function () {
        var answer = {};
        try { answer = JSON.parse(x.responseText); } catch (e) { answer = { error: "The home server gave an answer that couldn't be read." }; }
        if (x.status === 401) { window.location.href = "/enter"; return; }
        if (x.status >= 200 && x.status < 300 && !answer.error) done(null, answer); else done(answer.error || "That didn't work.", null, x.status);
      };
      x.onerror = x.ontimeout = function () { done("The home server can't be reached."); };
      if (onProgress && x.upload) x.upload.onprogress = onProgress;
      x.send(body ? (body.size ? body : JSON.stringify(body)) : null);
    }
  };
})();
