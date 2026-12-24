(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); }, photos = [], open = null, sure = false;
  function problem(text) { $("problem").textContent = text || ""; }
  function draw() {
    var chosen = $("album").value, names = {}, i, grid = Boo.empty($("grid")), shown = 0;
    for (i = 0; i < photos.length; i++) if (photos[i].album) names[photos[i].album] = true;
    var pick = Boo.empty($("album")), all = Boo.el("option", "", "All photos");
    all.value = ""; pick.appendChild(all);
    Object.keys(names).sort().forEach(function (name) { var o = Boo.el("option", "", name); o.value = name; pick.appendChild(o); });
    pick.value = names[chosen] ? chosen : "";
    photos.forEach(function (photo) {
      if (pick.value && photo.album !== pick.value) return;
      shown++;
      var b = Boo.el("button", "thumb" + (photo.onScreen ? "" : " off")), img = Boo.el("img");
      img.alt = photo.album ? "Photo in " + photo.album : "Photo"; img.src = "/photo/" + photo.id + "/screen"; img.setAttribute("loading", "lazy");
      b.appendChild(img);
      if (!photo.onScreen) b.appendChild(Boo.el("span", "", "Not on screen"));
      b.onclick = function () { view(photo); };
      grid.appendChild(b);
    });
    if (!shown) grid.appendChild(Boo.el("p", "quiet", "No photos yet. Tap Add photos to pick some."));
  }
  function load() { Boo.call("GET", "/api/photos", null, function (error, answer) { if (error) return problem(error); photos = answer.photos; draw(); }); }
  function view(photo) {
    open = photo; sure = false;
    $("big").src = "/photo/" + photo.id + "/screen"; $("full").href = "/photo/" + photo.id + "/full";
    $("albumname").value = photo.album; $("onscreen").textContent = photo.onScreen ? "Take off the screen" : "Show on the screen"; $("remove").textContent = "Remove";
    $("cover").hidden = false;
  }
  function close() { $("cover").hidden = true; open = null; }
  function change(method, body) { Boo.call(method, "/api/photos/" + open.id, body, function (error) { problem(error); close(); load(); }); }
  $("save").onclick = function () { change("PATCH", { album: $("albumname").value }); };
  $("onscreen").onclick = function () { change("PATCH", { onScreen: !open.onScreen }); };
  $("remove").onclick = function () { if (sure) change("DELETE"); else { sure = true; $("remove").textContent = "Yes, remove it"; } };
  $("close").onclick = close;
  $("album").onchange = draw;

  /** A copy no bigger than the kitchen screen, made on the phone, so the frame isn't slowed by huge photos. */
  function screenCopy(file, done) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      if (c.toBlob) c.toBlob(done, "image/jpeg", 0.85); else done(null);
    };
    img.onerror = function () { URL.revokeObjectURL(url); done(null); };
    img.src = url;
  }
  $("files").onchange = function () {
    var files = [].slice.call($("files").files), total = files.length, album = $("album").value, failed = [];
    $("files").value = ""; problem();
    (function next(n) {
      if (n === total) {
        $("status").textContent = (total - failed.length) + (total - failed.length === 1 ? " photo added." : " photos added.");
        if (failed.length) problem(failed.join(" "));
        load(); return;
      }
      $("status").textContent = "Adding " + (n + 1) + " of " + total + "…";
      Boo.call("POST", "/api/photos?album=" + encodeURIComponent(album), files[n], function (error, answer) {
        if (error) { failed.push(files[n].name + ": " + error); next(n + 1); return; }
        if (answer.photo.screenKind) { next(n + 1); return; }
        screenCopy(files[n], function (copy) {
          if (!copy) { next(n + 1); return; }
          Boo.call("PUT", "/api/photos/" + answer.photo.id + "/screen", copy, function () { next(n + 1); });
        });
      });
    })(0);
  };
  load();
})();
