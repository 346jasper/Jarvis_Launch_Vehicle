/* purser-tally-view.js: draws The Tally (Round 6, Dec 2026) into #t-tally and its switch into #t-switch.
   A switch remembered per device (localStorage "lv-tally"), shown only on wide screens (900 px and up) and only on
   Scribe: Off (phones), Beside (Scribe on the left, The Tally on the right, scrolling sideways, headers pinned) or Full
   (The Tally alone, every column on one screen, re-reads every Settings B24 seconds). It reads nothing itself: it draws
   from what the Cover has just read (PurserCover.view(): the model and Reconcile's cards) and the rings' read
   (PurserCoverRings: Groups, Settings B37, Monthly, Budgets). Its only write is a budget change, through the Purser's
   save queue: a fresh read of Budgets, one all-or-nothing request, then a read-back. Rules: purser-tally.js and
   purser-budgets.js. */
(function (root) {
  "use strict";
  var P = root.PurserPlan, T = root.PurserTally, B = root.PurserBudgets, R = root.PurserReconcile;
  var KEY = "lv-tally", WIDE = "(min-width: 900px)";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MODES = [["off", "Off"], ["beside", "Beside"], ["full", "Full"]];
  var ctx = null, ui = { ym: null, pop: null, msg: "", bad: false, updated: null, saving: false };
  var lastKeys = null, newKeys = {}, timer = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }
  function today() { return P.dateKey(new Date()); }
  function ymName(ym) { return MON[+ym.slice(5, 7) - 1] + " " + ym.slice(0, 4); }
  function dayName(k) { return k ? MON[+k.slice(5, 7) - 1] + " " + (+k.slice(8, 10)) : "–"; }
  function num(c) { if (c == null) return "–"; var s = P.money(Math.abs(c)).slice(1); return (c < 0 ? "−" : "") + s; }
  function usd(c) { if (c == null) return "–"; return (c < 0 ? "−" : "") + P.money(Math.abs(c)); }
  function dollars(c) { return (c < 0 ? "−" : "") + P.money(Math.round(Math.abs(c) / 100) * 100).replace(/\.00$/, ""); }
  function pctText(p) { return p == null ? "–" : Math.round(p) + "%"; }
  function mode() { var v = null; try { v = localStorage.getItem(KEY); } catch (e) {} return T.readMode(v); }
  function setMode(v) { try { localStorage.setItem(KEY, v); } catch (e) {} ui.pop = null; layout(); }
  function wide() { return root.matchMedia ? root.matchMedia(WIDE).matches : true; }
  function onScribe() { return !root.__purser || root.__purser.tab() === "scribe"; }
  // drawn only once the Cover has read the sheet (so a signed-out page still shows Scribe and its sign-in button)
  function shown() { return wide() && onScribe() && mode() !== "off" && !!ctx && !!(root.PurserCover && root.PurserCover.view()); }
  function isDark() {
    var s = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
    return s ? (+s[0] + +s[1] + +s[2]) / 3 < 100 : false;
  }
  function tint(hex, dark) {
    if (!/^#[0-9a-f]{6}$/i.test(hex || "")) hex = "#868E96";
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); });
    return "rgba(" + c.join(",") + "," + (dark ? 0.3 : 0.17) + ")";
  }
  function data() {
    var v = root.PurserCover && root.PurserCover.view(), cr = root.PurserCoverRings;
    if (!v || !cr) return null;
    var m = v.m; m.groups = cr.groups();
    return { v: v, m: m, cr: cr };
  }

  /* ---------- layout: the switch, the body classes ---------- */
  function switchEl(cls) {
    var box = el("div", "t-sw " + (cls || "")); box.setAttribute("role", "group"); box.setAttribute("aria-label", "The Tally");
    var cur = mode();
    MODES.forEach(function (x) {
      var b = btn(x[1], cur === x[0] ? "on" : "", function () { setMode(x[0]); });
      b.setAttribute("aria-pressed", cur === x[0] ? "true" : "false"); b.setAttribute("data-mode", x[0]); box.appendChild(b);
    });
    return box;
  }
  function layout() {
    var s = $("t-switch"), show = shown(), md = mode();
    if (s) {
      s.innerHTML = ""; s.hidden = !(wide() && onScribe() && ctx);
      if (!s.hidden) { s.appendChild(el("span", "t-swlab", "The Tally")); s.appendChild(switchEl()); }
    }
    document.body.classList.toggle("t-beside", show && md === "beside");
    document.body.classList.toggle("t-full", show && md === "full");
    var t = $("t-tally"); if (t) t.hidden = !show;
    if (show) paint();
    schedule();
  }

  /* ---------- reading: after every Cover read ---------- */
  function onData() {
    var d = data();
    if (d) {
      // new since the last read: kept until a later read brings something new again (Spec, The Tally)
      var now = T.keys(d.m), nw = T.fresh(lastKeys, now);
      if (Object.keys(nw).length) newKeys = nw;
      lastKeys = now; ui.updated = new Date();
    }
    layout();
  }
  // Full re-reads every Settings B24 seconds (30 to 60), unless a save is running, a budget is being typed or the page is hidden
  function schedule() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!shown() || mode() !== "full") return;
    var d = data(), ms = T.refreshMs(d ? d.m.refreshSec : null);
    timer = setTimeout(function () {
      timer = null;
      if (!shown() || mode() !== "full") return;
      if (document.hidden || ctx.busy() || ui.saving || (ui.pop && ui.pop.kind === "edit")) { schedule(); return; }
      ctx.reload();
    }, ms);
  }

  /* ---------- drawing ---------- */
  function paint() {
    var box = $("t-tally"); if (!box || box.hidden) return;
    var keepX = box.querySelector(".t-scroll") ? box.querySelector(".t-scroll").scrollLeft : 0, keepY = box.querySelector(".t-scroll") ? box.querySelector(".t-scroll").scrollTop : 0;
    box.innerHTML = "";
    var d = data(), todayK = today(), months = T.months(todayK, d ? d.m : null);
    if (!ui.ym || months.indexOf(ui.ym) < 0) ui.ym = months[months.length - 1];
    box.appendChild(topBar(months));
    if (!d) { box.appendChild(el("p", "p-hint t-wait", "Reading the sheet…")); return; }
    // Full hides Scribe, so the page's sign-in button and error line are repeated here
    var si = $("p-signin"), pm = $("p-msg");
    if (si && !si.hidden || pm && !pm.hidden && /bad/.test(pm.className)) {
      var au = el("div", "t-auth p-msg bad"); au.appendChild(el("span", null, pm && !pm.hidden ? pm.textContent : "Google sign-in has run out."));
      if (si && !si.hidden) au.appendChild(btn(si.textContent, "t-btn t-save", function () { si.click(); }));
      box.appendChild(au);
    }
    var bud = d.cr.monthBudgets(d.m, ui.ym), dark = isDark();
    var t = T.month(d.m, ui.ym, { bud: bud, disagree: T.disagreements(d.v), newKeys: newKeys });
    box.appendChild(summary(d, t));
    var checks = [], bd = d.cr.budgetData(d.m);
    if (bd && bd.problems.length) checks = checks.concat(bd.problems);
    if (ui.ym < todayK.slice(0, 7)) {
      var diff = T.check(t, d.cr.monthlyRow(ui.ym));
      if (diff && diff.length) checks.push("These don't match the Monthly tab for " + ymName(ui.ym) + ": " + diff.join("; ") + ". Tell Claude before trusting them.");
    }
    if (checks.length) box.appendChild(el("p", "p-check t-check", "Sheet check: " + checks.join(" ")));
    if (ui.msg) box.appendChild(el("p", "p-msg t-msg " + (ui.bad ? "bad" : "ok"), ui.msg));
    var sc = el("div", "t-scroll"); sc.appendChild(grid(d, t, dark)); box.appendChild(sc);
    fit(box, sc);
    sc.scrollLeft = keepX; sc.scrollTop = keepY;
    if (ui.pop) popover(box, d, t);
  }
  // Full keeps every column on one screen: if the month's numbers are too wide at 10 px, the text steps down to 8.5 px;
  // only past that does it scroll sideways (nothing is ever cut off)
  function fit(box, sc) {
    box.style.removeProperty("--t-fs"); sc.classList.remove("t-wide");
    if (mode() !== "full") return;
    var sizes = [9.5, 9, 8.5];
    for (var i = 0; i < sizes.length && sc.scrollWidth > sc.clientWidth + 1; i++) box.style.setProperty("--t-fs", sizes[i] + "px");
    if (sc.scrollWidth > sc.clientWidth + 1) sc.classList.add("t-wide");
  }
  function topBar(months) {
    var bar = el("div", "t-top"), i = months.indexOf(ui.ym);
    bar.appendChild(el("h2", "t-title", "The Tally"));
    var prev = btn("‹", "t-arrow", function () { ui.ym = months[i - 1]; ui.pop = null; paint(); }); prev.disabled = i <= 0; prev.setAttribute("aria-label", "Month before");
    var sel = el("select", "t-month"); sel.setAttribute("aria-label", "Month");
    months.forEach(function (ym) { var o = el("option", null, ymName(ym)); o.value = ym; if (ym === ui.ym) o.selected = true; sel.appendChild(o); });
    sel.addEventListener("change", function () { ui.ym = sel.value; ui.pop = null; paint(); });
    var next = btn("›", "t-arrow", function () { ui.ym = months[i + 1]; ui.pop = null; paint(); }); next.disabled = i >= months.length - 1; next.setAttribute("aria-label", "Month after");
    bar.appendChild(prev); bar.appendChild(sel); bar.appendChild(next);
    bar.appendChild(el("span", "t-upd", ui.updated ? "Updated " + ui.updated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""));
    var rf = btn("⟳ Refresh", "t-btn t-refresh", function () { if (ctx && !ctx.busy()) { ui.msg = ""; ctx.reload(); } }); bar.appendChild(rf);
    bar.appendChild(switchEl("t-swtop"));
    return bar;
  }
  function summary(d, t) {
    var wrap = el("div", "t-sum"), tb = el("table", "t-stab"), G = {};
    t.groups.forEach(function (g) { G[g.group] = g; });
    var heads = T.GROUPS.filter(function (n) { return G[n]; });   // Groups C order, Attention needed included (Dec 20)
    heads.sort(function (a, b) { return t.groups.indexOf(G[a]) - t.groups.indexOf(G[b]); });
    var tr = el("tr"); tr.appendChild(el("th"));
    heads.forEach(function (n) { var th = el("th", "t-sh", n); th.style.setProperty("--g", G[n].color || "#868E96"); th.style.setProperty("--gi", P.inkOn(G[n].color || "#868E96")); tr.appendChild(th); });
    var nth = el("th", "t-sh t-net", "NET"); tr.appendChild(nth); tb.appendChild(tr);
    function row(label, cells, cls) { var r = el("tr", cls); r.appendChild(el("td", "t-sl", label)); cells.forEach(function (c) { var td = el("td", c[1] || "", c[0]); r.appendChild(td); }); tb.appendChild(r); }
    row("Total", heads.map(function (n) { return [usd(G[n].total)]; }).concat([[usd(t.net.total)]]), "t-stot");
    row("Budget", heads.map(function (n) { return [usd(G[n].budget)]; }).concat([[usd(t.net.budget)]]));
    row("Remaining", heads.map(function (n) { var l = G[n].left; return [usd(l), n !== "Income" && l < 0 ? "t-over" : ""]; })
      .concat([[t.net.ahead >= 0 ? "ahead " + usd(t.net.ahead) : "behind " + usd(-t.net.ahead), "t-mut"]]));
    row("%", heads.map(function (n) { var p = G[n].pct; return [pctText(p) + (n === "Income" ? " checks" : ""), n !== "Income" && p > 100 ? "t-over" : ""]; }).concat([["–", "t-mut"]]));
    wrap.appendChild(tb);
    var ent = el("div", "t-ent"); ent.appendChild(el("div", "t-enth", "Entered (last date typed)"));
    var cards = el("div", "t-cards");
    T.entered(d.m).forEach(function (e) {
      var s = el("span", "t-card"), c = el("span", "l-chip", e.short); c.title = e.account;
      if (e.color) { c.style.setProperty("--c", e.color); c.style.setProperty("--ci", P.inkOn(e.color)); }
      s.appendChild(c); s.appendChild(el("span", "num", dayName(e.last))); cards.appendChild(s);
    });
    ent.appendChild(cards); wrap.appendChild(ent);
    var leg = el("div", "t-legend");
    [["t-wait", "bold", "waiting for the statement"], ["t-agree", "shaded", "bank agrees"], ["t-dis", "outlined", "bank disagrees"], ["t-fad", "faded", "on the statement, not typed"],
     ["t-new", "dashed", "new since the last read"]].forEach(function (x) { var s = el("span", "t-lg"); s.appendChild(el("span", "t-lgk " + x[0], x[1])); s.appendChild(document.createTextNode(" " + x[2])); leg.appendChild(s); });
    var info = el("div", "t-info");
    info.appendChild(el("div", "t-hint", ui.ym === today().slice(0, 7) ? "Tap a blue budget to change it from this month on. Italic budgets are worked out. Tap a number for its details."
      : ymName(ui.ym) + " is finished, so its budgets are read only. Tap a number for its details."));
    info.appendChild(leg); wrap.appendChild(info);
    return wrap;
  }
  function grid(d, t, dark) {
    var g = el("div", "t-grid"), ncol = 0, curMonth = ui.ym === today().slice(0, 7);
    t.groups.forEach(function (x) { ncol += x.cols.length; });
    g.style.gridTemplateColumns = "auto repeat(" + ncol + ", auto)";
    function add(e) { g.appendChild(e); return e; }
    // group banners
    add(el("div", "t-c t-ban t-lab"));
    t.groups.forEach(function (x) {
      var b = add(el("div", "t-c t-ban")); b.style.gridColumn = "span " + x.cols.length;
      b.style.setProperty("--g", x.color || "#868E96"); b.style.setProperty("--gi", P.inkOn(x.color || "#868E96"));
      b.textContent = x.group + " · " + dollars(x.total) + " of " + dollars(x.budget) + " · " + (x.group === "Income" ? "checks " : "") + pctText(x.pct);
    });
    // names, then count / budget / total / left / %
    add(el("div", "t-c t-cn t-lab"));
    // long one-word names get a soft hyphen in the middle, so Full can fit every column (Restau-rants)
    each(function (x, c, first) { var n = add(el("div", "t-c t-cn" + (first ? " t-gs" : ""))); n.textContent = shy(c.name); n.title = c.name; n.setAttribute("data-name", c.name); });
    [["t-h1", "#"], ["t-h2", "Budget"], ["t-h3", "Total"], ["t-h4", "Left"], ["t-h5", "%"]].forEach(function (h, hi) {
      add(el("div", "t-c t-hr t-lab " + h[0], h[1]));
      each(function (x, c, first) {
        var cls = "t-c t-hr " + h[0] + (first ? " t-gs" : ""), cell;
        if (hi === 0) cell = add(el("div", cls, String(c.count)));
        else if (hi === 1) {
          var label = c.how === "none" || c.budget == null ? "–" : num(c.budget);
          if (curMonth && (c.how === "typed" || c.how === "start")) {
            cell = add(el("button", cls + " t-bud t-ed", label)); cell.type = "button";
            cell.setAttribute("aria-label", c.name + " budget " + label + ", tap to change");
            cell.addEventListener("click", function () { ui.pop = { kind: "edit", cat: c.name, ym: ui.ym }; ui.msg = ""; paint(); });
          } else {
            cell = add(el(c.how === "none" ? "div" : "button", cls + " t-bud" + (c.how === "average" || c.how === "tithe" ? " t-calc" : ""), label));
            if (c.how !== "none") { cell.type = "button"; cell.addEventListener("click", function () { ui.pop = { kind: "budget", cat: c.name }; paint(); }); }
          }
          cell.setAttribute("data-cat", c.name);
        }
        else if (hi === 2) cell = add(el("div", cls + " t-tot", num(c.total)));
        else if (hi === 3) cell = add(el("div", cls, c.left == null ? "–" : num(c.left)));
        else cell = add(el("div", cls + (c.over ? " t-over" : ""), pctText(c.pct)));
      });
    });
    // the numbers
    for (var i = 0; i < Math.max(1, t.rows); i++) {
      add(el("div", "t-c t-e t-lab"));
      each(function (x, c, first) {
        var e = c.entries[i], cls = "t-c t-e" + (first ? " t-gs" : "");
        if (!e) { add(el("div", cls)); return; }
        cls += " " + ({ agree: "t-agree", waiting: "t-wait", disagree: "t-dis", faded: "t-fad" })[e.mark] + (e.isNew ? " t-new" : "");
        var b = add(el("button", cls, num(e.cents))); b.type = "button";
        b.style.setProperty("--tint", tint(x.color, dark));
        b.setAttribute("data-row", e.row);
        b.addEventListener("click", function () { ui.pop = { kind: "num", row: e.row }; paint(); });
      });
    }
    return g;
    function each(fn) { t.groups.forEach(function (x) { x.cols.forEach(function (c, j) { fn(x, c, j === 0); }); }); }
  }
  function findCol(t, name) { var hit = null; t.groups.forEach(function (g) { g.cols.forEach(function (c) { if (c.name === name) hit = c; }); }); return hit; }
  function findEntry(t, row) { var hit = null; t.groups.forEach(function (g) { g.cols.forEach(function (c) { c.entries.forEach(function (e) { if (e.row === row) hit = e; }); }); }); return hit; }
  function popover(box, d, t) {
    var p = ui.pop, anchor = null, pop = el("div", "t-pop"); pop.setAttribute("role", "dialog");
    var close = btn("×", "t-x", function () { ui.pop = null; paint(); }); close.setAttribute("aria-label", "Close"); pop.appendChild(close);
    if (p.kind === "num") {
      var e = findEntry(t, p.row); if (!e) { ui.pop = null; return; }
      anchor = box.querySelector('.t-e[data-row="' + p.row + '"]');
      pop.appendChild(el("h4", null, usd(e.cents) + " · " + e.cat));
      var l1 = el("div"); l1.appendChild(document.createTextNode(e.vendor + " · " + dayName(e.k) + " · ")); l1.appendChild(root.PurserCover.chip(d.m, e.account)); pop.appendChild(l1);
      var why = { agree: "the bank agrees", waiting: "waiting for the statement", faded: "from a statement; nobody typed it",
        disagree: e.bank && e.bank.never ? "not on the statement: a card is waiting on the Cover" : "the statement says " + (e.bank && e.bank.bankCents != null ? usd(e.bank.bankCents) : "something else") + ": a card is waiting on the Cover" }[e.mark];
      pop.appendChild(el("div", "t-mut" + (e.mark === "disagree" ? " t-amber" : ""), (e.who ? "Typed by " + e.who + " · " : "") + why));
      if (e.note) pop.appendChild(el("div", "t-mut", "Note: " + e.note));
      pop.appendChild(el("div", "t-mut t-small", "Ledger row " + e.row));
    } else if (p.kind === "budget") {
      var c = findCol(t, p.cat); if (!c) { ui.pop = null; return; }
      anchor = box.querySelector('.t-bud[data-cat="' + cssEsc(p.cat) + '"]');
      pop.appendChild(el("h4", null, c.name + " budget · " + ymName(ui.ym)));
      var bb = d.cr.monthBudgets(d.m, ui.ym).cat[c.name.toLowerCase()] || {};
      var txt = bb.checks ? "The last " + bb.checks + " checks, averaged over a year's pay days, worked out, not typed."
        : bb.starts != null ? (bb.months ? bb.months + " real month" + (bb.months > 1 ? "s" : "") + " and " + bb.starts + " at the starting amount of " : "The starting amount of ") + P.money(bb.startCents) + (bb.months ? "" : ", until real months are complete on statements") + " (Categories H), worked out, not typed."
        : c.how === "average" ? (c.months ? "The average of " + ymName(c.from) + (c.months > 1 ? " to " + ymName(c.to) : "") + " (" + c.months + " finished month" + (c.months > 1 ? "s" : "") + "), worked out, not typed." : "The starting budget from Categories (no finished month before it yet).")
        : c.how === "tithe" ? "10% (Settings B37) of this month's checks received so far, worked out, not typed."
        : (c.since ? "Set from " + ymName(c.since) + " on." : "The starting budget from Categories.") + " Budgets can be changed in the current month only.";
      if (c.carry != null) txt += " " + B.carryText(c.base, c.carry);
      pop.appendChild(el("div", "t-mut", txt));
    } else if (p.kind === "edit") {
      var ce = findCol(t, p.cat); if (!ce) { ui.pop = null; return; }
      anchor = box.querySelector('.t-bud[data-cat="' + cssEsc(p.cat) + '"]');
      if (anchor) anchor.classList.add("t-editing");
      pop.classList.add("t-popedit");
      pop.appendChild(el("h4", null, ce.name + " budget"));
      pop.appendChild(el("div", "t-mut", "From " + ymName(p.ym) + " on (earlier months keep theirs)"));
      var inp = el("input", "p-in num t-in"); inp.id = "t-budin"; inp.inputMode = "decimal"; inp.autocomplete = "off"; inp.setAttribute("aria-label", "New budget");
      inp.value = p.typed != null ? p.typed : (ce.budget != null ? (Math.abs(ce.carry != null ? ce.base : ce.budget) / 100).toFixed(2) : "");
      inp.addEventListener("input", function () { p.typed = inp.value; });
      var note = el("input", "p-in t-in"); note.id = "t-budnote"; note.placeholder = "Note (optional)"; note.autocomplete = "off"; note.value = p.note || ""; note.setAttribute("aria-label", "Note");
      note.addEventListener("input", function () { p.note = note.value; });
      pop.appendChild(inp); pop.appendChild(note);
      pop.appendChild(el("div", "t-mut", "Now " + usd(ce.carry != null ? ce.base : ce.budget) + (ce.since ? " (since " + ymName(ce.since) + ")" : " (Categories)")));
      if (ce.carry != null) pop.appendChild(el("div", "t-mut", B.carryText(ce.base, ce.carry)));
      if (p.err) pop.appendChild(el("div", "p-err", p.err));
      var row = el("div", "t-poprow");
      row.appendChild(btn("Cancel", "t-btn", function () { ui.pop = null; paint(); }));
      var sv = btn(ui.saving ? "Saving…" : "Save", "t-btn t-save", function () { saveBudget(p); }); sv.disabled = ui.saving; row.appendChild(sv);
      pop.appendChild(row);
      pop.appendChild(el("div", "t-mut t-small", (p.ym >= B.RULES_FROM ? "To keep the total on our savings rate, use the Chartroom's shares instead. " : "") + "Writes one row on the Budgets tab. The Cover's rings and Scribe's \"of $…\" line follow it."));
      inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") saveBudget(p); });
      setTimeout(function () { if (document.activeElement !== note) { inp.focus(); inp.select(); } }, 0);
    }
    box.appendChild(pop);
    // place it under the tapped cell, inside the Tally
    var br = box.getBoundingClientRect(), w = Math.min(280, br.width - 16);
    pop.style.width = w + "px";
    if (anchor) {
      var r = anchor.getBoundingClientRect();
      pop.style.top = Math.max(4, r.bottom - br.top + 4) + "px";
      pop.style.left = Math.max(8, Math.min(r.left - br.left - 20, br.width - w - 8)) + "px";
    } else { pop.style.top = "60px"; pop.style.right = "8px"; }
  }
  function shy(t) { return String(t).split(" ").map(function (w) { var h = Math.ceil(w.length / 2); return w.length > 8 ? w.slice(0, h) + "\u00AD" + w.slice(h) : w; }).join(" "); }
  function cssEsc(s) { return String(s).replace(/["\\]/g, "\\$&"); }

  /* ---------- the one write: a budget change ---------- */
  function saveBudget(p) {
    if (ui.saving || !ctx || ctx.busy()) return;
    var a = P.parseAmount(p.typed != null ? p.typed : ($("t-budin") || {}).value);
    if (!a.ok) { p.err = a.why; paint(); return; }
    var cents = a.cents, todayK = today();
    p.err = null; ui.saving = true; paint();
    var label = p.cat + " budget from " + ymName(p.ym) + " on";
    ctx.run(function () {
      return ctx.sheets.batchGet(["Budgets!A2:D", "Categories!A2:I"]).then(function (v) {
        var m = P.buildModel({ categories: v[1] });
        var res = B.changeOps(m, v[0] || [], p.cat, p.ym, cents, p.note, ctx.person(), todayK);
        if (res.why) throw new Error(res.why);
        return ctx.sheets.sheetGrid().then(function (g) { return ctx.sheets.structural(R.toRequests(res.ops, g.ids, g.rows)); })
          .then(function () { return ctx.sheets.batchGet(["Budgets!A2:D"]); })
          .then(function (w) {
            var bad = R.verify(res.ops, { Budgets: w[0] || [] });
            if (bad.length) { ui.msg = label + " was written, but these cells don't read back as written: " + bad.join(", ") + ". Tell Claude before going on."; ui.bad = true; }
            else { ui.msg = label + ": " + P.money(cents) + ". Saved and read back."; ui.bad = false; }
          });
      });
    }).then(function () { ui.saving = false; ui.pop = null; return ctx.reload(); }, function (e) {
      ui.saving = false; p.err = "Not saved: " + ((e && e.message) || e) + ". Nothing was half-written; try again."; paint();
    });
  }

  root.PurserTallyView = {
    init: function (c) {
      ctx = c;
      if (root.matchMedia) { var mq = root.matchMedia(WIDE); (mq.addEventListener ? mq.addEventListener("change", layout) : mq.addListener(layout)); }
      document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && ui.pop) { ui.pop = null; paint(); } });
      // the page's sign-in button or error line changing (an expired sign-in) redraws, so Full can show it
      if (root.MutationObserver) ["p-signin", "p-msg"].forEach(function (id) { var e = $(id); if (e) new MutationObserver(function () { if (shown()) paint(); }).observe(e, { attributes: true, childList: true }); });
      layout();
    },
    onData: onData, layout: layout, paint: paint, ui: function () { return ui; }, mode: mode
  };
})(this);
