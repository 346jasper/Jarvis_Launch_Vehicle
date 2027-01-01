/* shell.js: the page around the two wheels: J / H / Both tabs, the Me / Us switch, light and dark,
   Google sign-in, and starting the wheels once the sheet has been read.
   Taken from the Jarvis artifact's start-up code; its storage (window.claude db) is replaced by
   sheetdb.js + sync.js. */
(function () {
  "use strict";
  // From milestone 2 each person saves their own wheel (writer.js); the other wheel is view only.
  var SAVING = true;

  var shell = document.getElementById("shell"), T = window.HelmTranslate;
  function $(id) { return document.getElementById(id); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }
  function setView(v, d) {
    if (v) shell.setAttribute("data-view", v);
    if (d) shell.setAttribute("data-dash", d);
    var cv = shell.getAttribute("data-view"), cd = shell.getAttribute("data-dash");
    shell.querySelectorAll(".tabs button").forEach(function (b) { var on = b.getAttribute("data-view") === cv; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); });
    shell.querySelector(".dashtoggle .sw").setAttribute("aria-checked", cd === "both" ? "true" : "false");
    store("jv-view", cv); store("jv-dash", cd);
    paintPractice();
  }
  /* ---------- practice mode: the Both tab (Jensen, Dec 31 2026) ---------- */
  // Both wheels can be tapped there by either of us, and nothing is saved: each wheel runs on practiceDb, a copy made when
  // the tab opens that has no way to the writer. Leaving the tab throws the copy away and the wheels read the real data again.
  var started = false, practicing = false;
  function paintPractice() {
    var on = started && shell.getAttribute("data-view") === "both";
    if (on === practicing) return;
    practicing = on; $("lv-practice").hidden = !on;
    var use = db;
    if (on) {
      use = SheetDb.createDb({ onWrite: function () { return Promise.resolve(); } });
      Object.keys(db._docs).forEach(function (p) { use.put(p, db._docs[p]); });
    }
    jApp.setPractice(on, use); hApp.setPractice(on, use);
  }
  var v0 = store("jv-view"), d0 = store("jv-dash");
  setView(v0 === "h" || v0 === "both" ? v0 : "j", d0 === "both" ? "both" : "me");
  shell.querySelector(".tabs").addEventListener("click", function (ev) { var b = ev.target.closest("button[data-view]"); if (b) setView(b.getAttribute("data-view"), null); });
  shell.querySelector(".dashtoggle .sw").addEventListener("click", function () { setView(null, shell.getAttribute("data-dash") === "both" ? "me" : "both"); });
  var root = document.documentElement, tbtn = $("theme-btn");
  function isDark() { var t = root.getAttribute("data-theme"); return t ? t === "dark" : !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); }
  function paintTheme() { tbtn.setAttribute("aria-checked", isDark() ? "true" : "false"); }
  var th0 = store("jv-theme"); if (th0 === "light" || th0 === "dark") root.setAttribute("data-theme", th0);
  paintTheme();
  tbtn.addEventListener("click", function () { var n = isDark() ? "light" : "dark"; root.setAttribute("data-theme", n); store("jv-theme", n); paintTheme(); if (window.__rerenderAll) window.__rerenderAll(); });
  function tick() { $("shell-date").textContent = new Date().toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }); }
  tick(); setInterval(function () { tick(); if (started) paintHold(); }, 60000);   // open work turns into a hold as time passes, not only on a read

  /* ---------- who can edit what ---------- */
  var me = null, editable = { j: false, h: false };
  var appEl = { j: $("app-j"), h: $("app-h") };
  function canEdit(w) { return SAVING && editable[w]; }
  // a wheel you can only view: taps that would change it are stopped here, before the engine sees them
  var BLOCK = "[data-do], #undo-btn, [data-act='save'], [data-act='del'], [data-act='plan-save'], [data-act='cs-save'], [data-act='ex-save'], [data-add], [data-rm-r], [data-pick]";
  function viewOnlyNote(w) {
    if (!SAVING) return "View only for now: nothing is saved yet.";
    return "This is " + (w === "j" ? people.j : people.h) + "'s wheel: you can view it, not change it.";
  }
  ["j", "h"].forEach(function (w) {
    appEl[w].addEventListener("click", function (ev) {
      if (practicing || canEdit(w)) return;
      var t = ev.target.closest(BLOCK);
      if (!t || !appEl[w].contains(t)) return;
      ev.preventDefault(); ev.stopPropagation();
      showToast(w, viewOnlyNote(w));
    }, true);
    appEl[w].addEventListener("keydown", function (ev) {
      if (practicing || canEdit(w) || (ev.key !== "Enter" && ev.key !== " ")) return;
      if (ev.target.closest && ev.target.closest(BLOCK)) { ev.preventDefault(); ev.stopPropagation(); showToast(w, viewOnlyNote(w)); }
    }, true);
  });
  function lockInputs() {
    ["j", "h"].forEach(function (w) { appEl[w].querySelectorAll(".settings input").forEach(function (i) { i.disabled = !canEdit(w); }); });
  }
  function showToast(w, msg) {
    var t = appEl[w].querySelector("#toast"); if (!t) return;
    t.textContent = msg; t.hidden = false; clearTimeout(t._lv); t._lv = setTimeout(function () { t.hidden = true; }, 3000);
  }

  /* ---------- sign-in and the sheet ---------- */
  var jApp = createJ(appEl.j), hApp = createH(appEl.h);
  var people = { j: "Jensen", h: "Haley" }, sync = null;
  var writer = null;
  var db = SheetDb.createDb({
    waitForSheet: true,
    // every change a wheel makes goes to the writer; what may not be saved (the other person's wheel,
    // the napkin until milestone 3) is ignored and the wheel gets the sheet's version back at once
    onWrite: function (path, data) { return writer ? writer.onWrite(path, data) : SheetDb.IGNORE; }
  });
  writer = HelmWriter.create({
    api: Google.api, db: db, base: { j: "household/main/profiles/j", h: "household/main/profiles/h" },
    canEdit: canEdit, people: function () { return people; },
    refresh: function (forceStarts) { if (sync) setTimeout(function () { sync.now(forceStarts); }, 250); },
    toast: function (w, m) { showToast(w, m); }
  });
  window.__lv = { db: db, writer: writer };   // for the tests (tests/save_check.py) and for looking around in the browser console
  var status = $("lv-status"), signBtn = $("lv-signin"), msg = $("lv-msg");
  function say(text, kind) { msg.textContent = text || ""; msg.className = "lv-msg" + (kind ? " " + kind : ""); msg.hidden = !text; }
  function setLocked(on) { shell.classList.toggle("lv-locked", on); }

  function onData(info) {
    people = info.people;
    var email = (Google.email() || "").toLowerCase();
    var who = email && email === info.accounts.j ? "j" : email && email === info.accounts.h ? "h" : null;
    if (!who) {
      setLocked(true); signBtn.hidden = false; signBtn.textContent = "Sign in with another Google account";
      say("Signed in as " + (email || "an unknown account") + ", which isn't on Settings B25 or B26, so no wheel opens.", "bad");
      if (sync) sync.stop();
      return;
    }
    if (me !== who) { me = who; editable = { j: who === "j", h: who === "h" }; setView(who, null); }
    lockInputs();
    if (!started) {
      started = true;
      var env = { db: db, uid: email, napBase: "household/main" };
      jApp.start(Object.assign({ base: "household/main/profiles/j" }, env));
      hApp.start(Object.assign({ base: "household/main/profiles/h" }, env));
      paintPractice();
    }
    ["j", "h"].forEach(function (w) {
      var p = info.wheels[w].problems.concat(w === "j" ? info.problems : []);
      var b = appEl[w].querySelector("#banner");
      if (p.length) { b.textContent = "Sheet check: " + p.slice(0, 4).join(" ") + (p.length > 4 ? " (+" + (p.length - 4) + " more)" : ""); b.hidden = false; }
      else b.hidden = true;
    });
    setLocked(false); signBtn.hidden = true;
    status.textContent = (people[me] || "") + " · " + (SAVING ? "" : "view only · ") + "updated " + new Date(info.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    say("");
    paintStorage(info.settings);
    paintHold();
  }
  /* ---------- storage (milestone 5; Spec, Retention): nothing is deleted, the sheet watches its own size ---------- */
  // Settings B32 review date, B33 review row line, B34 largest data tab, B35 its rows, B36 storage used (B35 / B33)
  function paintStorage(st) {
    var chip = $("lv-store"), rev = $("lv-review");
    var date = st[31], line = st[32], tab = String(st[33] || "").trim(), rows = st[34], used = st[35];
    var ok = typeof used === "number" && isFinite(used);
    // the chip: Jensen's own phone only (and only while his wheel shows, see site.css)
    if (me === "j" && ok) {
      var pct = used * 100, txt = pct < 10 ? pct.toFixed(1) + "%" : Math.round(pct) + "%";
      chip.textContent = txt;
      chip.className = "lv-store num" + (used >= 1 ? " full" : used >= 0.8 ? " near" : "");
      var label = "Sheet storage " + txt + " of the review line: " + (typeof rows === "number" ? rows.toLocaleString() : "?") + " rows on " + (tab || "the largest tab") + " of " + (typeof line === "number" ? line.toLocaleString() : "?") + ".";
      chip.setAttribute("aria-label", label); chip.title = label;
      chip.hidden = false;
    } else chip.hidden = true;
    // the review banner: both phones, once the line is reached or the review date has come
    var today = T.keyToSerial(T.dayKey(Date.now()));
    var why = ok && used >= 1 ? (tab || "A tab") + " has " + (typeof rows === "number" ? rows.toLocaleString() : "") + " rows, past the review line (Settings B33)."
      : typeof date === "number" && today >= date ? "The data review date (Settings B32, " + T.serialToKey(date) + ") has come." : "";
    if (why) { rev.textContent = "Time to review the sheet's data. " + why + " Nothing has been deleted; ask Claude in the Jarvis project to plan what to keep."; rev.hidden = false; }
    else rev.hidden = true;
  }
  // open work (Spec, Hour bank): on Jensen's phone, name the day that holds the hour bank
  function paintHold() {
    var el = $("lv-hold"), k = writer && writer.bankHold ? writer.bankHold() : null;
    if (!k) { el.hidden = true; return; }
    var p = k.split("-"), when = new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
    el.textContent = "Hour bank on hold: work on " + when + " has a start but no end. Set its end in Recent days (edit that day), and the bank catches up.";
    el.hidden = false;
  }
  function onError(e) {
    if (e && e.code === 401) { signBtn.hidden = false; signBtn.textContent = started ? "Reconnect to Google" : "Sign in with Google"; say(started ? "Google sign-in ran out (it lasts about an hour). Tap Reconnect; the wheels show what was last read." : "", started ? "warn" : ""); if (sync) sync.stop(); return; }
    if (e && e.code === 403) { setLocked(true); say("This Google account can't open the sheet \"2027 and Beyond\".", "bad"); signBtn.hidden = false; signBtn.textContent = "Sign in with another Google account"; if (sync) sync.stop(); return; }
    say("Couldn't read the sheet (" + ((e && e.message) || "network") + "). Trying again shortly" + (started ? "; the wheels show what was last read." : "."), "warn");
  }
  function go() {
    if (!sync) sync = HelmSync.create({ api: Google.api, db: db, onData: onData, onError: onError, writer: writer });
    else sync.restart();
  }
  signBtn.addEventListener("click", function () {
    say("Opening Google…");
    Google.signIn().then(function () { signBtn.hidden = true; say("Reading the sheet…"); go(); }, function (e) { say("Sign-in didn't finish (" + e.message + "). Tap the button to try again.", "warn"); });
  });
  setLocked(true);
  Google.init(function () {
    if (Google.valid() && Google.email()) { say("Reading the sheet…"); go(); }
    else { signBtn.hidden = false; say(""); }
  });
})();
