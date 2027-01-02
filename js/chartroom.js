/* chartroom.js: the Chartroom page (P4, P5 and P7, Dec 27 2026): tabs Calendar / Bounty / Wish list (js/chartroom-wish.js, Dec 31) / Habits (js/chartroom-habits.js). The page opens on the tab
   this phone used last (localStorage "lv-chart-tab"), Calendar the first time. The Calendar tab lists our Google Calendar
   (Settings B11) for the next 12 months (2 until Jan 1 2027; a run of empty weeks is one line). Since Jan 1 2027 + Add and a tap on one of our events open the event card
   (chartroom-events.js), which writes to that calendar; invites and Haley's shifts still open in Google Calendar. Also since then
   who and beans come from hidden tags on the event (lvWho, lvBeans; the card writes them), or from an old title code
   WHO-Name-BEANS ("HJ-Swim-2", ChartroomCore.parseTitle) when there are no tags: the tab hides any code and shows J / H
   badges and the beans, each week's heading the week's beans (each person's, days already past included), the event's
   Google color as its category (Calendar Categories tab), reminders (hidden tag lvKind=reminder) as notes at the top of the
   day, and invites from other calendars marked and never scored.
   Signs in with the site's Google sign-in (google.js; the token is shared with the other pages), reads Settings and the
   Bounty tab (sheetapi.js), and saves through one queue: one save at a time, a card's row is read again and compared
   before it is changed, and every save writes only the cells that change. The rules are in chartroom-core.js. */
(function () {
  "use strict";
  var K = window.ChartroomCore, Habits = window.ChartroomHabits, Wish = window.ChartroomWish, Events = window.ChartroomEvents;
  var sheets = HelmSheets.make(Google.api);
  var $ = function (id) { return document.getElementById(id); };
  var RANGES = ["Settings!B1:B26", K.RANGE];
  var REREAD_MS = 60000;   // the other phone's posts show within a minute while the page is open

  var cards = [], who = null, person = "", readAt = 0, loaded = false, calId = "";
  var cal = { events: null, at: 0, err: "", busy: false, cats: K.readCats([]) };
  var TABS = ["calendar", "bounty", "wish", "habits"], TAB_KEY = "lv-chart-tab";
  var tab = (function () { try { var t = localStorage.getItem(TAB_KEY); return TABS.indexOf(t) >= 0 ? t : "calendar"; } catch (e) { return "calendar"; } })(), editing = null, form = blank(), showDone = false, busy = false, undo = null;
  var chain = Promise.resolve();

  function blank() { return { title: "", desc: "", urgency: K.DEFAULT_URGENCY }; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function num(text) { return el("span", "num", text); }

  /* ---------- messages ---------- */
  function say(text, kind, undoFn) {
    var m = $("c-msg"); $("c-msgtext").textContent = text || "";
    m.className = "c-msg" + (kind ? " " + kind : ""); m.hidden = !text;
    undo = undoFn || null; $("c-undo").hidden = !undo;
    clearTimeout(say._t);
    if (text && kind === "ok") say._t = setTimeout(function () { if ($("c-msgtext").textContent === text) say(""); }, undo ? 8000 : 4000);
  }

  /* ---------- the one save queue ---------- */
  function run(job) {
    var p = chain.then(function () { busy = true; paintBusy(); return job(); });
    chain = p.then(done, done);
    function done() { busy = false; paintBusy(); }
    return p;
  }
  var waitLeft = 0;
  function paintBusy() {
    var b = $("c-save");
    b.disabled = busy;
    b.textContent = busy ? (waitLeft > 0 ? "Google asked us to slow down · " + waitLeft + " s" : "Saving…") : editing ? "Save changes" : "Post";
    document.querySelectorAll("[data-act]").forEach(function (x) { x.disabled = busy; });
    document.body.classList.toggle("c-busy", busy);
  }

  /* ---------- reading ---------- */
  function read() {
    return sheets.batchGet(RANGES).then(function (v) {
      var pp = K.people(v[0]), email = (Google.email() || "").toLowerCase();
      who = email && email === pp.emails.j ? "j" : email && email === pp.emails.h ? "h" : null;
      if (!who) {
        loaded = false; $("c-main").hidden = true;
        $("c-signin").hidden = false; $("c-signin").textContent = "Sign in with another Google account";
        say("Signed in as " + (email || "an unknown account") + ", which isn't on Settings B25 or B26, so the Chartroom stays closed.", "bad");
        throw Object.assign(new Error("not ours"), { quiet: true });
      }
      person = pp[who]; cards = K.parse(v[1]); readAt = Date.now(); loaded = true; calId = pp.calendar;
      $("c-main").hidden = false; $("c-signin").hidden = true;
      paintAll();
      if (tab === "calendar") loadCal();
      if (tab === "habits") Habits.load();
      if (tab === "wish") Wish.load();
      return cards;
    });
  }
  function fail(e) {
    if (e && e.quiet) return;
    if (e && e.code === 401 || /signed out/.test(e && e.message)) {
      $("c-signin").hidden = false; $("c-signin").textContent = "Reconnect to Google";
      say("Google sign-in has run out (it lasts about an hour). Tap Reconnect, then try again: what you typed is still here.", "bad");
    } else say("Couldn't reach the sheet: " + ((e && e.message) || e) + ". Nothing was lost; try again.", "bad");
  }
  function load() { return read().catch(fail); }

  /* ---------- painting ---------- */
  function paintAll() { paintStatus(); paintTabs(); paintForm(); paintBoard(); paintDone(); paintBusy(); paintCal(); }
  function paintStatus() {
    $("c-status").textContent = loaded ? person + " · updated " + new Date(readAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  }
  function paintTabs() {
    document.querySelectorAll(".c-tabs [data-tab]").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-tab") === tab ? "true" : "false"); });
    TABS.forEach(function (t) { $("c-tab-" + t).hidden = t !== tab; });
    var n = K.openCards(cards).length, badge = $("c-tabn");
    badge.textContent = n ? String(n) : ""; badge.hidden = !n;
  }
  function urgClass(u) { var i = K.URGENCY.indexOf(u); return "u" + (i < 0 ? "x" : i + 1); }
  function paintForm() {
    var f = $("c-form"), open = !!(editing || form.open);
    f.hidden = !open; $("c-new").hidden = open;
    $("c-formh").textContent = editing ? "Edit bounty" : "New bounty";
    var box = $("c-urg"); box.innerHTML = "";
    K.URGENCY.forEach(function (u) {
      var b = el("button", "c-u " + urgClass(u), u); b.type = "button"; b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", form.urgency === u ? "true" : "false");
      b.addEventListener("click", function () { form.urgency = u; paintForm(); });
      box.appendChild(b);
    });
  }
  function meta(c) {
    var bits = [];
    if (c.by) bits.push("Posted by " + c.by);
    if (c.posted != null) bits.push(K.ageText(c.posted, Date.now()));
    return bits.join(" · ");
  }
  function cardEl(c) {
    var a = el("article", "c-bounty " + urgClass(c.urgency));
    var top = el("div", "c-btop");
    top.appendChild(el("span", "c-chip " + urgClass(c.urgency), c.known ? c.urgency : (c.urgency ? c.urgency + " (not one of the five)" : "No urgency")));
    top.appendChild(el("span", "c-meta", meta(c)));
    a.appendChild(top);
    a.appendChild(el("h3", "c-title", c.title || "(no title)"));
    if (c.desc) a.appendChild(el("p", "c-desc", c.desc));
    var row = el("div", "c-row");
    var ed = el("button", "c-btn c-small", "Edit"); ed.type = "button"; ed.setAttribute("data-act", "edit");
    ed.setAttribute("aria-label", "Edit " + (c.title || "this bounty"));
    ed.addEventListener("click", function () { startEdit(c); });
    var co = el("button", "c-btn c-small c-collect", "Collect"); co.type = "button"; co.setAttribute("data-act", "collect");
    co.setAttribute("aria-label", "Collect " + (c.title || "this bounty") + ": mark it done");
    co.addEventListener("click", function () { collect(c); });
    row.appendChild(ed); row.appendChild(co); a.appendChild(row);
    return a;
  }
  function paintBoard() {
    var board = $("c-board"), g = K.groups(cards), n = K.openCards(cards).length;
    board.innerHTML = "";
    $("c-count").textContent = n ? n + " open bount" + (n === 1 ? "y" : "ies") : "";
    if (!n) { board.appendChild(el("p", "c-empty", "No open bounties. Post the first one when something needs doing.")); return; }
    g.forEach(function (grp) {
      var s = el("section", "c-level");
      s.appendChild(el("h2", "c-levelh " + urgClass(grp.urgency), (grp.urgency || "Other") + " · " + grp.cards.length));
      grp.cards.forEach(function (c) { s.appendChild(cardEl(c)); });
      board.appendChild(s);
    });
  }
  function paintDone() {
    var done = K.collectedCards(cards), btn = $("c-showdone"), box = $("c-done");
    btn.hidden = !done.length; btn.textContent = (showDone ? "Hide collected" : "Collected") + " (" + done.length + ")";
    btn.setAttribute("aria-expanded", showDone ? "true" : "false");
    box.hidden = !showDone || !done.length; box.innerHTML = "";
    if (box.hidden) return;
    done.forEach(function (c) {
      var a = el("article", "c-bounty c-gone " + urgClass(c.urgency));
      var top = el("div", "c-btop");
      top.appendChild(el("span", "c-chip " + urgClass(c.urgency), c.urgency || "No urgency"));
      top.appendChild(el("span", "c-meta", "Collected" + (c.collectedBy ? " by " + c.collectedBy : "") + (typeof c.collected === "number" ? " · " + K.shortDate(c.collected, Date.now()) : "")));
      a.appendChild(top);
      a.appendChild(el("h3", "c-title", c.title || "(no title)"));
      if (c.desc) a.appendChild(el("p", "c-desc", c.desc));
      var back = el("button", "c-btn c-small", "Put back"); back.type = "button"; back.setAttribute("data-act", "back");
      back.setAttribute("aria-label", "Put " + (c.title || "this bounty") + " back on the board");
      back.addEventListener("click", function () { putBack(c); });
      var row = el("div", "c-row"); row.appendChild(back); a.appendChild(row);
      box.appendChild(a);
    });
  }

  /* ---------- the Calendar tab (P5) ---------- */
  // reads the events of the next 12 months (all pages) with the same sign-in; at most once a minute unless forced
  function loadCal(force) {
    if (!loaded || cal.busy || (!force && cal.events && Date.now() - cal.at < REREAD_MS - 1000)) return Promise.resolve();
    if (!calId) { cal.err = "Settings B11 has no calendar ID, so there's nothing to show. Open Google Calendar instead."; paintCal(); return Promise.resolve(); }
    var win = K.calWindow(Date.now()), got = [];
    cal.busy = true;
    function page(token, n) {
      return Google.api(K.eventsUrl(calId, win, token)).then(function (j) {
        (j.items || []).forEach(function (e) { var x = K.calEvent(e); if (x) got.push(x); });
        return j.nextPageToken && n < 10 ? page(j.nextPageToken, n + 1) : null;
      });
    }
    // category names (Jan 1 2027): the Calendar Categories tab, read with the events; missing tab = colors without names
    var cats = sheets.batchGet([K.CATS_RANGE]).then(function (v) { return K.readCats(v[0]); }, function () { return K.readCats([]); });
    return Promise.all([page(null, 0), cats]).then(function (both) {
      cal.events = got; cal.win = win; cal.at = Date.now(); cal.err = ""; cal.cats = both[1];
    }, function (e) {
      if (e && (e.code === 401 || /signed out/.test(e.message))) { fail(e); cal.err = "Sign-in ran out: tap Reconnect to see the calendar."; }
      else if (e && (e.code === 403 || e.code === 404)) cal.err = "This Google account can't read the calendar in Settings B11. It needs to be shared with you (\"Make changes to events\"); see LV Foundations.";
      else cal.err = "Couldn't read the calendar: " + ((e && e.message) || e) + ". Try again in a minute.";
    }).then(function () { cal.busy = false; paintCal(); });
  }
  function paintCal() {
    var box = $("c-agenda"), err = $("c-calerr");
    err.textContent = cal.err; err.hidden = !cal.err;
    if (!cal.events) { box.innerHTML = ""; if (!cal.err) box.appendChild(el("p", "c-empty", "Loading the calendar…")); return; }
    box.innerHTML = "";
    var now = Date.now(), today = K.dayKey(now), weeks = K.agenda(cal.events, cal.win);
    if (cal.cats.problems.length) box.appendChild(el("p", "c-catnote", "Calendar Categories tab: " + cal.cats.problems.map(function (x) { return x.replace(/^Calendar Categories /, ""); }).join("; ") + "."));
    K.runs(weeks).forEach(function (r) {
      if (r.gap) { box.appendChild(el("p", "c-gap", K.gapLabel(r.gap))); return; }
      var w = r.week, s = el("section", "c-week");
      var h = el("h2", "c-weekh"); h.appendChild(el("span", null, K.weekLabel(w.monday)));
      h.appendChild(el("span", "c-beans", w.beans.total + (w.beans.total === 1 ? " bean" : " beans"))); s.appendChild(h);
      if (!w.days.length) s.appendChild(el("p", "c-free", "Nothing on the calendar."));
      w.days.forEach(function (d) {
        var day = el("div", "c-day" + (d.key === today ? " today" : ""));
        day.appendChild(el("h3", "c-dayh", K.dayLabel(d.key, now)));
        d.items.forEach(function (it) { day.appendChild(evRow(it)); });
        s.appendChild(day);
      });
      box.appendChild(s);
    });
  }

  // one event on a day: a reminder is a shaded note at the top; an event has its time, name, a line with its category, who
  // (J / H badges) and where, and its beans on the right ("not scored" when coded with no number). The code itself is hidden.
  function badges(who) {
    var b = el("span", "c-who");
    if (who.indexOf("J") >= 0) b.appendChild(el("i", "c-j", "J"));
    if (who.indexOf("H") >= 0) b.appendChild(el("i", "c-h", "H"));
    return b;
  }
  function evRow(it) {
    var ev = it.ev, cat = ev.colorId ? cal.cats.byId[ev.colorId] || null : null, g = ev.colorId ? K.gcolor(ev.colorId) : null;
    // ours: tap opens the card (Jan 1 2027); invites and Haley's shifts: open in Google Calendar
    var mine = Events.editable(ev), a = el(mine ? "button" : ev.link ? "a" : "div", (ev.reminder ? "c-rem" : "c-ev") + (ev.shift ? " shift" : "") + (it.first ? "" : " cont"));
    if (mine) { a.type = "button"; a.addEventListener("click", function () { Events.openEdit(ev); }); }
    else if (ev.link) { a.href = ev.link; a.target = "_blank"; a.rel = "noopener"; }
    if (g && !ev.shift) a.style.borderLeftColor = g.hex;
    a.setAttribute("aria-label", evLabel(it, cat));
    if (ev.reminder) {
      a.appendChild(el("span", "c-remi", "Reminder")); a.appendChild(el("span", "c-evn", ev.title));
      if (ev.who) a.appendChild(badges(ev.who));
      return a;
    }
    a.appendChild(el("span", "c-evt", K.timeLabel(it)));
    var n = el("span", "c-evn", ev.title), meta = el("span", "c-evl");
    if (cat || g) { var dot = el("i", "c-dot"); dot.style.background = g.hex; meta.appendChild(dot); if (cat) meta.appendChild(document.createTextNode(cat.name)); }
    if (ev.who) meta.appendChild(badges(ev.who));
    if (ev.invite) meta.appendChild(el("span", "c-tag", "invite"));
    if (ev.location && it.first) meta.appendChild(el("span", "c-loc", ev.location));
    if (meta.childNodes.length) n.appendChild(meta);
    a.appendChild(n);
    var b = el("span", "c-bn");
    if (it.first && ev.coded && ev.beans != null && !ev.shift && !ev.invite) b.appendChild(num(String(ev.beans)));
    else if (it.first && K.unscored(ev)) { b.textContent = "not scored"; b.classList.add("ns"); }
    a.appendChild(b);
    return a;
  }
  function evLabel(it, cat) {
    var ev = it.ev, who = ev.who === "HJ" ? "both of us" : ev.who === "J" ? "Jensen" : ev.who === "H" ? "Haley" : "";
    return [ev.reminder ? "Reminder" : K.timeLabel(it), ev.title, cat ? cat.name : "", who,
      ev.invite ? "invite" : "", ev.coded && ev.beans != null && !ev.invite ? ev.beans + (ev.beans === 1 ? " bean" : " beans") + (ev.who === "HJ" ? " each" : "") : K.unscored(ev) ? "not scored" : "",
      ev.location && it.first ? ev.location : ""].filter(Boolean).join(", ");
  }

  /* ---------- the form ---------- */
  function openForm() { editing = null; form = blank(); form.open = true; fillInputs(); paintForm(); paintBusy(); $("c-err").hidden = true; $("c-title").focus(); }
  function startEdit(c) {
    editing = c; form = { title: c.title, desc: c.desc, urgency: c.known ? c.urgency : K.DEFAULT_URGENCY, open: true };
    fillInputs(); paintForm(); paintBusy(); $("c-err").hidden = true;
    $("c-form").scrollIntoView({ block: "start", behavior: "smooth" }); $("c-title").focus();
  }
  function closeForm() { editing = null; form = blank(); fillInputs(); paintForm(); paintBusy(); $("c-err").hidden = true; }
  function fillInputs() { $("c-title").value = form.title; $("c-desc").value = form.desc; }
  function showErr(list) { var e = $("c-err"); e.textContent = list.join(" "); e.hidden = !list.length; }

  // the card's row, read fresh, must still match what we drew; otherwise the other phone (or a hand edit) changed it
  function checkRow(c) {
    return sheets.batchGet([K.rowRange(c.row)]).then(function (v) {
      if (K.same(c, v[0])) return true;
      return read().then(function () { say("That card changed on the other phone (or in the sheet). This is the latest; try again if it still needs it.", "bad"); return false; });
    });
  }
  function save() {
    if (busy) return;
    form.title = $("c-title").value; form.desc = $("c-desc").value;
    var why = K.validate(form); showErr(why); if (why.length) return;
    var c = editing, f = { title: form.title, desc: form.desc, urgency: form.urgency };
    run(function () {
      if (!c) return sheets.appendRow(K.TAB, K.LAST, K.newRow(f, person, Date.now())).then(function () {
        closeForm(); return read();
      }).then(function () { say("Posted “" + f.title.trim() + "”.", "ok"); });
      var data = K.editCells(c, f);
      if (!data.length) { closeForm(); say("Nothing changed.", "ok"); return null; }
      return checkRow(c).then(function (ok) {
        if (!ok) return null;
        return sheets.batchUpdate(data).then(function () { closeForm(); return read(); }).then(function () { say("Saved.", "ok"); });
      });
    }).catch(fail);
  }
  function collect(c) {
    if (busy) return;
    run(function () {
      return checkRow(c).then(function (ok) {
        if (!ok) return null;
        if (editing && editing.row === c.row) closeForm();
        return sheets.batchUpdate(K.collectCells(c, person, Date.now())).then(read).then(function () {
          var fresh = cards.filter(function (x) { return x.row === c.row; })[0];
          say("Collected “" + (c.title || "the bounty") + "”.", "ok", fresh ? function () { putBack(fresh); } : null);
        });
      });
    }).catch(fail);
  }
  function putBack(c) {
    if (busy) return;
    run(function () {
      return checkRow(c).then(function (ok) {
        if (!ok) return null;
        return sheets.batchUpdate(K.uncollectCells(c)).then(read).then(function () { say("“" + (c.title || "The bounty") + "” is back on the board.", "ok"); });
      });
    }).catch(fail);
  }

  /* ---------- wiring ---------- */
  document.querySelectorAll(".c-tabs [data-tab]").forEach(function (b) {
    b.addEventListener("click", function () {
      tab = b.getAttribute("data-tab"); try { localStorage.setItem(TAB_KEY, tab); } catch (e) {}
      paintTabs(); if (tab === "calendar") loadCal(); if (tab === "habits") Habits.load(); if (tab === "wish") Wish.load();
    });
  });
  $("c-new").addEventListener("click", openForm);
  $("c-cancel").addEventListener("click", closeForm);
  $("c-form").addEventListener("submit", function (e) { e.preventDefault(); save(); });
  $("c-title").addEventListener("input", function () { form.title = this.value; });
  $("c-desc").addEventListener("input", function () { form.desc = this.value; });
  $("c-showdone").addEventListener("click", function () { showDone = !showDone; paintDone(); paintBusy(); });
  $("c-undo").addEventListener("click", function () { var u = undo; say(""); if (u) u(); });
  $("c-status").addEventListener("click", function () { if (loaded && !busy) load(); });
  $("c-signin").addEventListener("click", function () {
    Google.signIn().then(load).catch(function (e) { say("Sign-in didn't finish: " + ((e && e.message) || e), "bad"); });
  });
  function stale() { return loaded && !busy && Date.now() - readAt > REREAD_MS - 1000 && Google.valid(); }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && loaded && !busy && Date.now() - readAt > 30000 && Google.valid()) load(); });
  setInterval(function () { if (document.visibilityState === "visible" && stale()) load(); }, 15000);
  sheets.onWait(function (left) { waitLeft = left; paintBusy(); });
  var ctx = { sheets: sheets, run: run, say: say, fail: fail, person: function () { return person; }, busy: function () { return busy; }, paintBusy: paintBusy };
  Habits.init(ctx); Wish.init(ctx);
  Events.init(Object.assign({}, ctx, { who: function () { return who; }, calId: function () { return calId; }, cats: function () { return cal.cats; },
    reload: function () { return loadCal(true); } }));

  window.__chartroom = { cards: function () { return cards; }, person: function () { return person; }, tab: function () { return tab; }, cal: function () { return cal; }, habits: function () { return Habits.data(); }, wishes: function () { return Wish.cards(); } };   // tests and console

  Google.init(function () {
    if (Google.valid()) load();
    else { $("c-signin").hidden = false; $("c-signin").textContent = Google.email() ? "Reconnect to Google" : "Sign in with Google"; }
  });
})();
