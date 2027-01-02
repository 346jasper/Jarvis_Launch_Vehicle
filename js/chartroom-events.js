/* chartroom-events.js: the Calendar tab's event card (Jensen, Jan 1 2027). + Add makes an event; tapping one of ours opens it
   to change or delete. Everything is written to the Settings B11 calendar through the page's one save queue, then the tab
   reads the calendar again.
   - The title is the plain name; who and beans are hidden tags on the event (lvWho, lvBeans; Jensen, Jan 1 2027), read only
     by LV. An old title with a code ("HJ-Swim-2") becomes the plain name plus tags when it's saved here. Neither = lvWho none.
   - Type: an Event has times (or All day) and beans; a Reminder is one all-day day with no beans. Both carry the hidden tag
     lvKind (event / reminder), so switching needs no delete.
   - Category = one of Google's 11 event colors (colorId), named on the Calendar Categories tab.
   - Repeat: Doesn't repeat, Weekly, Every 2 weeks, Monthly (same date), Yearly. A series with any other rule shows
     "Custom repeat" and its rule is never touched.
   - A day of a repeating event asks: Just this one (that day only), This and following (the series is cut to end the day
     before, and a new series starts here), All of them (the whole series; times move by as much as this day moved).
     A rule with COUNT can't be cut here: "This and following" says to use Google's app.
   - Delete asks first, then offers Undo for a few seconds: the event (or series) is written back from the copy read just
     before deleting; a day of a series is restored in place; a cut series gets its old rule back. Google also keeps
     deleted events in its trash for 30 days.
   - Invites (someone else's event) and Haley's shifts (the Helm writes those) aren't opened here: they link to Google Calendar. */
(function (root) {
  "use strict";
  var K = root.ChartroomCore;
  var BASE = "https://www.googleapis.com/calendar/v3/calendars/";
  var ctx = null, f = null, ev = null, master = null, pending = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function url(path, q) { return BASE + encodeURIComponent(ctx.calId()) + "/events" + (path ? "/" + encodeURIComponent(path) : "") + (q || ""); }
  function call(method, path, body, q) {
    var init = { method: method };
    if (body) { init.body = JSON.stringify(body); init.headers = { "Content-Type": "application/json" }; }
    return Google.api(url(path, q), init);
  }

  /* ---------- opening and closing ---------- */
  function editable(e) { return !!e && !e.invite && !e.shift; }
  function openNew(dayK) {
    var me = ctx.who(), who = me === "j" ? "J" : me === "h" ? "H" : "";
    ev = null; master = null; f = K.blankForm(Date.now(), who, dayK); show("New event");
  }
  function openEdit(e) {
    if (!editable(e)) return;
    ev = e; master = null; f = K.formOf(e, null); show("Edit event");
    if (e.series) {   // the series' rule decides the Repeat field; read it fresh
      $("e-repeat").disabled = true;
      call("GET", e.series).then(function (m) {
        if (ev !== e) return;
        master = m; f.repeat = K.repeatOf(m.recurrence); paint(); $("e-repeat").disabled = false;
      }, function (err) { if (ev === e) { f.repeat = "custom"; paint(); error("Couldn't read the series: " + err.message); } });
    }
  }
  function show(h) {
    pending = null; $("e-formh").textContent = h; $("e-form").hidden = false; $("e-err").hidden = true; $("e-scope").hidden = true;
    $("e-btns").hidden = false; $("e-repeat").disabled = false; fill(); paint();
    $("e-form").scrollIntoView({ block: "start", behavior: "smooth" }); $("e-name").focus();
  }
  function close() { ev = null; master = null; f = null; pending = null; $("e-form").hidden = true; }
  function error(t) { $("e-err").textContent = t; $("e-err").hidden = !t; }

  /* ---------- the form ---------- */
  function fill() {
    $("e-name").value = f.name; $("e-allday").checked = f.allDay;
    $("e-sdate").value = f.startDate; $("e-edate").value = f.endDate; $("e-stime").value = f.startTime; $("e-etime").value = f.endTime;
  }
  function read() {
    f.name = $("e-name").value.trim(); f.allDay = $("e-allday").checked;
    f.startDate = $("e-sdate").value; f.endDate = $("e-edate").value; f.startTime = $("e-stime").value; f.endTime = $("e-etime").value;
  }
  function seg(box, v) { box.querySelectorAll("[data-v]").forEach(function (b) { b.setAttribute("aria-checked", b.getAttribute("data-v") === v ? "true" : "false"); }); }
  function paint() {
    if (!f) return;
    var rem = f.kind === "reminder";
    seg($("e-kind"), f.kind); seg($("e-who"), f.who);
    $("e-when").classList.toggle("rem", rem); $("e-allday").parentNode.hidden = rem; $("e-endrow").hidden = rem;
    $("e-stime").hidden = rem || f.allDay; $("e-etime").hidden = rem || f.allDay;
    $("e-beansrow").hidden = rem || !f.who;
    $("e-beans").textContent = f.beans == null ? "–" : String(f.beans);
    $("e-bnone").setAttribute("aria-pressed", f.beans == null ? "true" : "false");
    $("e-bminus").disabled = f.beans == null || f.beans <= 0; $("e-bplus").disabled = f.beans != null && f.beans >= 99;
    var cats = ctx.cats(), box = $("e-cats"); box.innerHTML = "";
    var opts = cats.list.length ? cats.list.map(function (c) { return { id: c.id, name: c.name, hex: c.hex }; }) : K.GCOLORS.map(function (c) { return { id: c.id, name: c.name, hex: c.hex }; });
    if (f.colorId && !opts.some(function (o) { return o.id === f.colorId; })) { var g = K.gcolor(f.colorId); if (g) opts.push({ id: g.id, name: g.name, hex: g.hex }); }
    opts.concat([{ id: "", name: "None", hex: "" }]).forEach(function (o) {
      var b = el("button", "e-cat" + (o.id ? "" : " none"), o.name); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("data-c", o.id);
      if (o.hex) b.style.background = o.hex;
      b.setAttribute("aria-checked", f.colorId === o.id ? "true" : "false");
      box.appendChild(b);
    });
    var sel = $("e-repeat"); sel.innerHTML = "";
    var reps = K.REPEATS.slice(); if (f.repeat === "custom") reps.push({ key: "custom", label: "Custom repeat (set in Google; kept as is)" });
    reps.forEach(function (r) { var o = el("option", null, r.label); o.value = r.key; sel.appendChild(o); });
    sel.value = f.repeat; $("e-reprow").hidden = rem;
    var g2 = f.colorId ? K.gcolor(f.colorId) : null, whoT = f.who === "HJ" ? "both" : f.who === "J" ? "Jensen" : f.who === "H" ? "Haley" : "nobody";
    var hid = whoT + (rem || !f.who ? "" : f.beans == null ? ", not scored" : ", " + f.beans + (f.beans === 1 ? " bean" : " beans"));
    $("e-prev").textContent = "On Google Calendar: " + (f.name || "…") + (g2 ? " · " + g2.name : "") + (rem ? " · reminder" : "") + " (LV only: " + hid + ")";
    $("e-del").hidden = !ev; $("e-open").hidden = !ev; if (ev) $("e-open").href = ev.link;
    $("e-save").textContent = ev ? "Save changes" : "Add to the calendar";
  }

  /* ---------- writing ---------- */
  function submit() {
    read();
    var problem = K.checkForm(f); if (problem) { error(problem); return; }
    if (f.kind === "event" && !f.who) f.beans = null;
    error("");
    if (ev && ev.series) { ask("save"); return; }
    go(ev ? "plain" : "new");
  }
  function ask(what) {
    pending = what;
    var repeatChanged = master && f.repeat !== K.repeatOf(master.recurrence);
    $("e-scopeq").textContent = "This event repeats. " + (what === "del" ? "Delete…" : "Change…");
    $("e-scope").querySelector('[data-scope="this"]').hidden = what === "save" && repeatChanged;   // a single day can't repeat on its own
    $("e-scope").hidden = false; $("e-btns").hidden = true;
  }
  function done(text, undoFn) { close(); ctx.reload(); ctx.say(text, "ok", undoFn); }
  function fails(e) { error("Couldn't save: " + ((e && e.message) || e) + ". Nothing else was changed; try again."); }
  function go(scope) {
    var body, name = f.name;
    return ctx.run(function () {
      if (scope === "new") return call("POST", "", K.eventBody(f, true)).then(function () { done("Added " + name + "."); });
      if (scope === "plain") return call("PATCH", ev.id, K.eventBody(f, true)).then(function () { done("Saved " + name + "."); });
      if (scope === "this") return call("PATCH", ev.id, K.eventBody(f, false)).then(function () { done("Saved " + name + " for that day."); });
      return (master ? Promise.resolve(master) : call("GET", ev.series)).then(function (m) {
        master = m; body = K.eventBody(f, true);
        var first = (m.start.dateTime || m.start.date) === ((ev.orig || ev.startRaw).dateTime || (ev.orig || ev.startRaw).date);
        if (scope === "all" || first) {
          var moved = K.shiftSeries(m.start, ev.orig || ev.startRaw, body); body.start = moved.start; body.end = moved.end;
          if (f.repeat === "custom") delete body.recurrence;
          return call("PATCH", m.id, body).then(function () { done("Saved every " + name + "."); });
        }
        var cut = K.cutRule(m.recurrence, ev.orig || ev.startRaw);
        if (!cut) throw new Error("this series ends after a set number of times, so split it in Google Calendar's app");
        if (f.repeat === "custom") body.recurrence = (m.recurrence || []).map(function (l) { return l.replace(/;UNTIL=[^;]*/i, ""); });
        var old = m.recurrence;
        return call("PATCH", m.id, { recurrence: cut }).then(function () {
          return call("POST", "", body).then(function () { done("Saved " + name + " from that day on."); }, function (e) {
            return call("PATCH", m.id, { recurrence: old }).then(function () { throw e; }, function () { throw new Error(e.message + "; the old series now stops the day before, so check it in Google Calendar"); });
          });
        });
      });
    }).catch(fails);
  }
  function del(scope) {
    var name = ev.title, e0 = ev;
    return ctx.run(function () {
      if (scope === "plain") return call("GET", e0.id).then(function (full) {
        return call("DELETE", e0.id).then(function () { done("Deleted " + name + ".", function () { undo(function () { return call("POST", "", K.copyBack(full)); }, name); }); });
      });
      if (scope === "this") return call("DELETE", e0.id).then(function () {
        done("Deleted " + name + " for that day.", function () { undo(function () { return call("PATCH", e0.id, { status: "confirmed" }); }, name); });
      });
      return call("GET", e0.series).then(function (m) {
        var first = (m.start.dateTime || m.start.date) === ((e0.orig || e0.startRaw).dateTime || (e0.orig || e0.startRaw).date);
        if (scope === "all" || first) return call("DELETE", m.id).then(function () {
          done("Deleted every " + name + ".", function () { undo(function () { return call("POST", "", K.copyBack(m)); }, name, " (days changed on their own come back as the series has them)"); });
        });
        var cut = K.cutRule(m.recurrence, e0.orig || e0.startRaw);
        if (!cut) throw new Error("this series ends after a set number of times, so delete from here in Google Calendar's app");
        return call("PATCH", m.id, { recurrence: cut }).then(function () {
          done("Deleted " + name + " from that day on.", function () { undo(function () { return call("PATCH", m.id, { recurrence: m.recurrence }); }, name); });
        });
      });
    }).catch(function (e) { error("Couldn't delete: " + ((e && e.message) || e) + ". Nothing was changed."); });
  }
  function undo(job, name, note) {
    ctx.run(function () {
      return job().then(function () { ctx.reload(); ctx.say("Brought back " + name + (note || "") + ".", "ok"); },
        function (e) { ctx.say("Couldn't bring back " + name + ": " + e.message + ". It's in Google Calendar's trash for 30 days.", "bad"); });
    });
  }
  function confirmDel() {
    if (ev.series) { ask("del"); return; }
    $("e-scopeq").textContent = "Delete " + ev.title + "? You can undo it for a few seconds.";
    pending = "delone";
    var b = $("e-scope").querySelectorAll("[data-scope]");
    b[0].hidden = true; b[1].hidden = true; b[2].hidden = false; b[2].textContent = "Delete";
    $("e-scope").hidden = false; $("e-btns").hidden = true;
  }
  function resetScope() {
    var b = $("e-scope").querySelectorAll("[data-scope]");
    b[0].hidden = false; b[1].hidden = false; b[2].hidden = false; b[2].textContent = "All of them";
    $("e-scope").hidden = true; $("e-btns").hidden = false; pending = null;
  }

  function init(c) {
    ctx = c;
    $("e-new").addEventListener("click", function () { openNew(); });
    $("e-kind").addEventListener("click", function (e) { var b = e.target.closest("[data-v]"); if (!b) return; read(); f.kind = b.getAttribute("data-v"); paint(); });
    $("e-who").addEventListener("click", function (e) { var b = e.target.closest("[data-v]"); if (!b) return; read(); f.who = b.getAttribute("data-v"); paint(); });
    $("e-cats").addEventListener("click", function (e) { var b = e.target.closest("[data-c]"); if (!b) return; read(); f.colorId = b.getAttribute("data-c"); paint(); });
    $("e-allday").addEventListener("change", function () { read(); paint(); });
    $("e-sdate").addEventListener("change", function () { var was = f.startDate; read(); if (f.endDate === was || f.endDate < f.startDate) { f.endDate = f.startDate; $("e-edate").value = f.endDate; } paint(); });
    $("e-name").addEventListener("input", function () { read(); paint(); });
    $("e-repeat").addEventListener("change", function () { f.repeat = $("e-repeat").value; paint(); });
    $("e-bminus").addEventListener("click", function () { if (f.beans > 0) f.beans--; paint(); });
    $("e-bplus").addEventListener("click", function () { f.beans = f.beans == null ? 1 : Math.min(99, f.beans + 1); paint(); });
    $("e-bnone").addEventListener("click", function () { f.beans = null; paint(); });
    $("e-cancel").addEventListener("click", close);
    $("e-del").addEventListener("click", function () { read(); confirmDel(); });
    $("e-scopeback").addEventListener("click", resetScope);
    $("e-scope").addEventListener("click", function (e) {
      var b = e.target.closest("[data-scope]"); if (!b) return;
      var s = b.getAttribute("data-scope"), what = pending; resetScope();
      if (what === "delone") del("plain"); else if (what === "del") del(s); else go(s);
    });
    $("e-form").addEventListener("submit", function (e) { e.preventDefault(); submit(); });
  }
  root.ChartroomEvents = { init: init, openNew: openNew, openEdit: openEdit, editable: editable, close: close };
})(this);
