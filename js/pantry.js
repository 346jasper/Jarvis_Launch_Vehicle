/* pantry.js: the Galley's tabs (Meals / The Pantry / Shopping / Restocks) and the Pantry itself. The meal plan needs no sign-in; the other three
   use the site's Google sign-in. Rules in pantry-core.js. One save at a time; a restock adds one Supply Log row; an edit reads its row
   again first and writes only the cells that changed. Nothing is deleted. */
(function () {
  "use strict";
  var K = window.PantryCore, sheets = HelmSheets.make(Google.api), $ = function (id) { return document.getElementById(id); };
  var TABS = ["plan", "pantry", "shop", "log"], TAB_KEY = "lv-galley-tab", REREAD_MS = 60000;
  var tab = (function () { try { var t = localStorage.getItem(TAB_KEY); return TABS.indexOf(t) >= 0 ? t : "plan"; } catch (e) { return "plan"; } })();
  var items = [], entries = [], bad = [], person = "", loaded = false, readAt = 0, busy = false, open = null, editing = null, ready = false;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }
  function say(text, kind) {
    var m = $("h-msg"); m.textContent = text || ""; m.className = "h-msg" + (kind ? " " + kind : ""); m.hidden = !text; clearTimeout(say.t);
    if (kind === "ok") say.t = setTimeout(function () { if (m.textContent === text) say(""); }, 4000);
  }
  function money(x) { return "$" + x.toFixed(2); }
  function qty(x, unit) { return K.r2(x).toLocaleString("en-US") + (unit ? " " + unit : ""); }

  /* ---------- reading ---------- */
  function read() {
    return sheets.batchGet(["Settings!B1:B26"].concat(K.RANGES)).then(function (v) {
      var at = function (i) { var r = v[0][i]; return r && r[0] != null ? String(r[0]).trim() : ""; }, email = (Google.email() || "").toLowerCase();
      person = email && email === at(24).toLowerCase() ? at(7) : email && email === at(25).toLowerCase() ? at(8) : "";
      if (!person) { loaded = false; signin("Sign in with another Google account"); say("Signed in as " + (email || "an unknown account") + ", which isn't on Settings B25 or B26, so the Pantry stays closed.", "bad"); paint(); return; }
      items = K.parseItems(v[1]); var L = K.parseLog(v[2]); entries = L.entries; bad = L.bad; loaded = true; readAt = Date.now();
      $("h-signin").hidden = true; paint();
    });
  }
  function signin(text) { $("h-signin").hidden = false; $("h-signin").textContent = text; }
  function fail(e) {
    if (e && (e.code === 401 || /signed out/.test(e.message))) { signin("Reconnect to Google"); say("Google sign-in has run out (it lasts about an hour). Tap Reconnect, then save again: what you typed is still here.", "bad"); }
    else if (/Unable to parse range/.test(e && e.message)) say("The sheet has no Supplies or Supply Log tab yet.", "bad");
    else say("Couldn't reach the sheet: " + ((e && e.message) || e) + ". Check the Restocks tab before trying again, in case it was saved.", "bad");
  }
  function load() { if (busy || typing()) return Promise.resolve(); return read().catch(fail); }
  function run(job) {
    if (busy) return; busy = true; lock();
    job().catch(fail).then(function () { busy = false; lock(); });
  }
  function lock() { document.querySelectorAll("[data-act]").forEach(function (b) { b.disabled = busy; }); }
  // a background read redraws the cards, so it waits while something typed isn't saved
  function typing() { return !!document.querySelector(".h-dirty") || !$("h-add").hidden; }

  /* ---------- painting ---------- */
  function paint() {
    document.querySelectorAll(".g-tabs [data-tab]").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-tab") === tab ? "true" : "false"); });
    $("g-plan").hidden = tab !== "plan"; $("g-sheet").hidden = tab === "plan";
    $("g-pantry").hidden = tab !== "pantry" || !loaded; $("g-shop").hidden = tab !== "shop" || !loaded; $("g-log").hidden = tab !== "log" || !loaded;
    $("h-status").textContent = loaded ? person + " · updated " + new Date(readAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
    if (loaded) { paintPantry(); paintShop(); paintLog(); } lock();
  }
  function pillText(s) { return s.level === "new" ? "New" : s.level === "0" ? "Out" : s.days + (s.days === 1 ? " day" : " days"); }
  function headText(s, now) {
    if (!s.last) return "Add what's on hand";
    if (s.level === "0") return "Out";
    return qty(s.onHand, s.item.unit) + " left" + (s.outOn != null ? " · out " + K.dateText(s.outOn, now) : "");
  }
  function rateText(s) {
    return s.rate ? qty(s.rate, s.item.unit) + " a day, from the last " + s.purchases + " purchases" : "Known after " + (s.purchases ? "one more purchase" : "two purchases");
  }
  function field(id, label, value, opt) {
    var d = el("div"), l = el("label", null, label), i = el("input"); l.htmlFor = id; i.id = id; i.value = value == null ? "" : value; i.autocomplete = "off";
    if (opt && opt.text) { i.setAttribute("list", "h-vendors"); i.maxLength = 60; } else i.inputMode = "decimal";
    if (opt && opt.ph) i.placeholder = opt.ph;
    d.appendChild(l); d.appendChild(i); return d;
  }
  // the four boxes used by a restock and by an edit
  function form(id, unit, v, label, onSave) {
    var f = el("form", "h-form"), grid = el("div", "h-grid"), err = el("p", "h-err"); f.noValidate = true; err.id = id + "-err"; err.setAttribute("role", "alert");
    [field(id + "-left", v.leftLabel, v.left), field(id + "-bought", "Bought (" + unit + ")", v.bought), field(id + "-price", "Total price", v.price, { ph: "Optional" }), field(id + "-vendor", "Vendor", v.vendor, { text: 1, ph: "Optional" })]
      .forEach(function (x) { grid.appendChild(x); });
    var save = el("button", "h-btn h-primary", label); save.type = "submit"; save.setAttribute("data-act", "save");
    f.appendChild(grid); f.appendChild(err); f.appendChild(save);
    f.addEventListener("input", function () { f.classList.add("h-dirty"); err.textContent = ""; });
    f.addEventListener("submit", function (e) {
      e.preventDefault(); if (busy) return;
      var g = function (k) { return $(id + "-" + k).value; }, c = K.checkEntry({ left: g("left"), bought: g("bought"), price: g("price"), vendor: g("vendor") });
      err.textContent = c.err.join(" "); if (!c.err.length) onSave(c, f);
    });
    return f;
  }
  function line(a, b) { var r = el("div", "h-line"); r.appendChild(el("span", null, a)); r.appendChild(el("span", null, b)); return r; }

  function paintPantry() {
    var box = $("h-cards"), now = K.today(Date.now()), list = K.board(items, entries, now); box.innerHTML = "";
    var dl = $("h-vendors"); dl.innerHTML = ""; K.vendors(entries).forEach(function (v) { var o = el("option"); o.value = v; dl.appendChild(o); });
    if (!list.length) box.appendChild(el("p", "empty", "Nothing in the Pantry yet. Add the first item."));
    list.forEach(function (s) {
      var x = s.item, id = "i" + x.row, d = el("details", "h-card"), sum = el("summary"), nm = el("span", "h-name");
      d.setAttribute("data-item", x.name); d.open = open === K.key(x.name);
      sum.appendChild(el("span", "h-pill l" + s.level, pillText(s))); nm.appendChild(el("b", null, x.name)); nm.appendChild(el("span", null, headText(s, now))); sum.appendChild(nm); sum.appendChild(el("span", "h-chev"));
      d.appendChild(sum);
      var b = el("div", "h-body");
      b.appendChild(line("Used", rateText(s)));
      b.appendChild(line("Best price", s.best ? money(s.best.each) + " per " + x.unit + (s.best.vendor ? ", " + s.best.vendor : "") : "None entered yet"));
      if (s.last) b.appendChild(line("Last restock", K.dateText(s.last.date, now) + (s.last.by ? ", " + s.last.by : "")));
      b.appendChild(form(id, x.unit, { leftLabel: s.rate ? "Left, unopened (estimate)" : "Left, unopened", left: s.last && s.rate ? K.r2(s.onHand) : s.last ? "" : 0 }, "Save restock", function (v, f) {
        run(function () {
          return sheets.appendRow(K.LOG, "G", K.logRow(x, v, person, K.today(Date.now()))).then(function () { f.classList.remove("h-dirty"); open = K.key(x.name); return read(); })
            .then(function () { say("Saved: " + qty(v.left + v.bought, x.unit) + " of " + x.name + " on hand.", "ok"); });
        });
      }));
      var stop = btn("h-link", "Stop tracking", function () { track(x, false); }); stop.setAttribute("data-act", "stop"); b.appendChild(stop);
      d.appendChild(b);
      d.addEventListener("toggle", function () { if (d.open) open = K.key(x.name); else if (open === K.key(x.name)) open = null; });
      box.appendChild(d);
    });
    var off = items.filter(function (x) { return x.stopped; }), o = $("h-off"); o.innerHTML = ""; o.hidden = !off.length;
    if (off.length) {
      o.appendChild(el("summary", null, "Not tracking (" + off.length + ")"));
      off.forEach(function (x) { var r = el("div", "h-line"); r.appendChild(el("span", null, x.name)); var t = btn("h-link", "Track again", function () { track(x, true); }); t.setAttribute("data-act", "track"); r.appendChild(t); o.appendChild(r); });
    }
    var w = $("h-bad"); w.hidden = !bad.length; w.textContent = bad.length ? "Not counted: Supply Log row" + (bad.length > 1 ? "s " : " ") + bad.join(", ") + ". Check the date, item and amounts on the sheet." : "";
  }
  // the item's row is read again first: a hand-sorted Supplies tab must not stop the wrong item
  function track(x, on) {
    run(function () {
      return sheets.batchGet([K.RANGES[0]]).then(function (v) {
        var now = K.parseItems(v[0]).filter(function (y) { return K.key(y.name) === K.key(x.name); })[0];
        if (!now) return read().then(function () { say(x.name + " isn't on the Supplies tab any more.", "bad"); });
        return sheets.batchUpdate(K.stopCell(now, !on)).then(read).then(function () { say(on ? x.name + " is back in the Pantry." : "Stopped tracking " + x.name + ". Its history is kept.", "ok"); });
      });
    });
  }

  function paintShop() {
    var box = $("h-shop"), now = K.today(Date.now()), S = K.shopping(K.board(items, entries, now)); box.innerHTML = "";
    if (!S.groups.length && !S.none.length) box.appendChild(el("p", "empty", S.unknown.length ? "Nothing is known to run out in the next 3 days." : "Nothing to buy: nothing runs out in the next 3 days."));
    function rows(list, into) {
      list.forEach(function (s) {
        var r = el("button", "h-shoprow"), nm = el("span", "h-name"); r.type = "button"; r.setAttribute("aria-label", "Restock " + s.item.name);
        nm.appendChild(el("b", null, s.item.name));
        nm.appendChild(el("span", null, s.usual ? (s.purchases > 1 ? "Usually " : "Last time ") + qty(s.usual, s.item.unit) + (s.lastEach ? ", about " + money(s.usual * s.lastEach) : "") + (s.days == null && s.vendor ? ", " + s.vendor : "") : "Not bought yet"));
        r.appendChild(el("span", "h-pill l" + s.level, pillText(s))); r.appendChild(nm); r.appendChild(el("span", "h-go", "Restock"));
        r.addEventListener("click", function () {
          open = K.key(s.item.name); document.querySelector('.g-tabs [data-tab="pantry"]').click();
          document.querySelectorAll("#h-cards .h-card").forEach(function (d) { if (K.key(d.getAttribute("data-item")) === open) { d.open = true; d.scrollIntoView({ block: "start" }); } });
        });
        into.appendChild(r);
      });
    }
    S.groups.forEach(function (g) { box.appendChild(el("h2", "h-vendor", g.vendor)); var c = el("div", "h-card"); rows(g.items, c); box.appendChild(c); });
    [["Running low, no vendor yet", S.none], ["No estimate yet", S.unknown]].forEach(function (x) {
      if (!x[1].length) return; box.appendChild(el("h2", "h-vendor", x[0])); var c = el("div", "h-card"); rows(x[1], c); box.appendChild(c);
    });
  }

  function paintLog() {
    var box = $("h-log"), now = K.today(Date.now()); box.innerHTML = "";
    var unit = {}; items.forEach(function (x) { unit[K.key(x.name)] = x.unit; });
    if (!entries.length) { box.appendChild(el("p", "empty", "No restocks yet.")); return; }
    entries.slice().sort(K.byDate).reverse().slice(0, 100).forEach(function (e) {
      var u = unit[K.key(e.item)] || "units", c = el("article", "h-row"), top = el("div", "h-rowtop"), t = el("div");
      t.appendChild(el("b", null, e.item));
      t.appendChild(el("span", null, [K.dateText(e.date, now), e.bought > 0 ? "bought " + qty(e.bought, u) : "count only", qty(e.left, u) + " left before", e.price ? money(e.price) : "", e.vendor, e.by].filter(Boolean).join(" · ")));
      top.appendChild(t);
      var ed = btn("h-link", editing === e.row ? "Cancel" : "Edit", function () { editing = editing === e.row ? null : e.row; paintLog(); lock(); }); ed.setAttribute("data-act", "edit"); ed.setAttribute("aria-label", ed.textContent + " " + e.item + ", " + K.dateText(e.date, now));
      top.appendChild(ed); c.appendChild(top);
      if (editing === e.row) c.appendChild(form("e" + e.row, u, { leftLabel: "Left, unopened", left: e.left, bought: e.bought, price: e.price, vendor: e.vendor }, "Save changes", function (v, f) {
        var data = K.editCells(e, v); if (!data.length) { editing = null; paintLog(); say("Nothing changed.", "ok"); return; }
        run(function () {
          return sheets.batchGet([K.rowRange(e)]).then(function (fresh) {
            if (!K.same(e, fresh[0])) { editing = null; return read().then(function () { say("That row changed on the other phone (or in the sheet). This is the latest; try again if it still needs it.", "bad"); }); }
            return sheets.batchUpdate(data).then(function () { f.classList.remove("h-dirty"); editing = null; return read(); }).then(function () { say("Saved.", "ok"); });
          });
        });
      }));
      box.appendChild(c);
    });
  }

  /* ---------- adding an item ---------- */
  function showAdd(on) { $("h-add").hidden = !on; $("h-new").hidden = on; $("h-adderr").textContent = ""; $("h-item").value = ""; $("h-unit").value = ""; if (on) $("h-item").focus(); }
  $("h-new").addEventListener("click", function () { showAdd(true); });
  $("h-cancel").addEventListener("click", function () { showAdd(false); });
  $("h-add").addEventListener("submit", function (e) {
    e.preventDefault(); if (busy) return;
    var name = $("h-item").value.trim(), unit = $("h-unit").value.trim(), err = K.checkItem(name, unit, items);
    $("h-adderr").textContent = err.join(" "); if (err.length) return;
    run(function () {
      return sheets.batchGet([K.RANGES[0]]).then(function (v) {   // the other phone may have just added it
        var err2 = K.checkItem(name, unit, K.parseItems(v[0])); if (err2.length) { $("h-adderr").textContent = err2.join(" "); return null; }
        return sheets.appendRow(K.ITEMS, "C", [name, unit, ""]).then(function () { showAdd(false); open = K.key(name); return read(); }).then(function () { say("Added " + name + ". Enter what's on hand.", "ok"); });
      });
    });
  });

  /* ---------- wiring ---------- */
  function go() { if (tab !== "plan" && ready) { if (Google.valid()) load(); else if (!loaded) signin(Google.email() ? "Reconnect to Google" : "Sign in with Google"); } }
  document.querySelectorAll(".g-tabs [data-tab]").forEach(function (b) {
    b.addEventListener("click", function () { tab = b.getAttribute("data-tab"); try { localStorage.setItem(TAB_KEY, tab); } catch (e) {} if (typing()) { document.querySelectorAll(".g-tabs [data-tab]").forEach(function (x) { x.setAttribute("aria-selected", x === b ? "true" : "false"); }); $("g-plan").hidden = tab !== "plan"; $("g-sheet").hidden = tab === "plan"; $("g-pantry").hidden = tab !== "pantry"; $("g-shop").hidden = tab !== "shop"; $("g-log").hidden = tab !== "log"; } else { paint(); go(); } });
  });
  $("h-signin").addEventListener("click", function () { Google.signIn().then(function () { say(""); if (typing()) { $("h-signin").hidden = true; return; } return load(); }).catch(function (e) { say("Sign-in didn't finish: " + ((e && e.message) || e), "bad"); }); });
  function again(ms) { if (document.visibilityState === "visible" && tab !== "plan" && loaded && !busy && editing === null && Date.now() - readAt > ms && Google.valid()) load(); }
  document.addEventListener("visibilitychange", function () { again(30000); });
  setInterval(function () { again(REREAD_MS); }, 15000);
  sheets.onWait(function (left) { if (left > 0) say("Google asked us to slow down: " + left + " s"); else say(""); });
  paint();
  Google.init(function () { ready = true; go(); });
})();
