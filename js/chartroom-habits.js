/* chartroom-habits.js: the Chartroom's Habits tab (P7, Dec 27 2026). Read when the tab opens (and each minute while
   it's open); writes only through the page's one save queue.
   - The month planned: this month, or January 2027 until then (ChartroomCore.planMonth). The rings always show the
     current month, and budgets change only for the current month (PurserBudgets.editable). Before Jan 1 that is
     December: a budget saved there applies from December on, so January starts with it (Jensen, Dec 27), unless
     January already has its own Budgets row for that category, which then wins for January.
   - Spending goal: Settings B40, 5% a tap, stepped from a fresh read of the cell and read back after.
   - Room for Habits: PurserBudgets.habitsPlan (goal % x the paychecks' budget - Reoccurring - Surprises vs the Habits budgets),
     in each group's Groups color; Simple / Detailed (each phone remembers it, "lv-chart-room-mode"). Detailed (Jensen, Dec 28) swaps
     the bar for a block chart (ChartroomCore.groupedTreemap): a block per category sized by its monthly budget, each group's
     blocks together in shades of its color, no headers (the legend carries the group totals), and a striped "Room left" strip
     down the right for the paychecks not budgeted, so the chart adds up to the paychecks; the dashed goal line crosses it at
     goal / paychecks. Tap a block for its name and amount. The rows stay.
   - Habits: a ring per Habits category, drawn like the Cover's (the group's Groups color; a darker inner lap past 100%);
     tap one to change its budget: PurserBudgets.changeOps → PurserReconcile.toRequests → read back (as The Tally does).
   - Our VTI shares (Dec 27, Jensen): whole shares on Webull (Settings B41) and Schwab (B42). Saving writes the cells that
     changed and this month's Monthly F = B41 + B42, so the Crow's Nest's invested value (its B7 = the latest Monthly F)
     and the porthole follow; past months' F stay as typed.
   - The porthole: LVHorizon with overhead = Reoccurring + Surprises + the Habits budgets, next to today's two horizons. */
(function (root) {
  "use strict";
  var K = root.ChartroomCore, P = root.PurserPlan, B = root.PurserBudgets, R = root.PurserReconcile, H = root.LVHorizon;
  var RANGES = ["Settings!B1:B42", "Vendors!A2:C", "Categories!A2:G", "Accounts!A2:F", "Ledger!A2:N", "Groups!A2:C",
    "Monthly!A2:V", "Budgets!A2:D", H.READS.nest];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var ctx = null, data = null, at = 0, loading = false, err = "", edit = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svgEl(tag, attrs) { var e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function num(text) { return el("span", "num", text); }
  function today() { return P.dateKey(new Date()); }
  function dollars(c) { var s = P.money(Math.round(Math.abs(c) / 100) * 100).replace(/\.00$/, ""); return (c < 0 ? "−" : "") + s; }
  function ymName(ym) { return MONTHS[+ym.slice(5, 7) - 1] + " " + ym.slice(0, 4); }
  function pct(x) { return Math.round(x * 100) + "%"; }
  function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function mix(hex, toward, a) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); }), t = [1, 3, 5].map(function (i) { return parseInt(toward.substr(i, 2), 16); });
    return "#" + c.map(function (v, i) { var x = Math.round(v + (t[i] - v) * a).toString(16); return x.length < 2 ? "0" + x : x; }).join("");
  }
  function dark() { var h = cssVar("--c-surface"); return /^#[0-9a-f]{6}$/i.test(h) && parseInt(h.substr(1, 2), 16) + parseInt(h.substr(3, 2), 16) + parseInt(h.substr(5, 2), 16) < 384; }

  /* ---------- reading ---------- */
  function load(force) {
    if (!ctx || loading || (!force && (ctx.busy() || (data && Date.now() - at < 59000)))) return Promise.resolve();
    loading = true;
    var hist = ctx.sheets.batchGet([B.HISTORY_RANGE]).then(function (h) { return h[0] || []; }, function () { return null; });   // Dec 27; missing = no history
    return Promise.all([ctx.sheets.batchGet(RANGES), hist]).then(function (both) {
      var v = both[0], hv = both[1];
      var st = v[0] || [];
      var m = P.buildModel({ settings: st.slice(0, 26), vendors: v[1], categories: v[2], accounts: v[3], ledger: v[4], groups: v[5] });
      var todayK = today(), ym = K.planMonth(todayK, B.RULES_FROM);
      var reads = { goal: st[39], rate: st[36], monthly: v[6], budgets: v[7], history: hv };
      var plan = B.habitsPlan(m, reads, ym, todayK);
      var curYm = todayK.slice(0, 7), now = ym === curYm ? plan : B.habitsPlan(m, reads, curYm, todayK);
      var d = { m: m, todayK: todayK, ym: ym, curYm: curYm, plan: plan, now: now, goal: B.readGoal(st[39]), sums: B.monthSums(m), budgets: v[7] || [], port: null, portErr: "" };
      try {
        var inp = H.inputs(v[8], st.slice(1, 4));
        d.port = { inp: inp, check: H.check(inp), now: H.horizons(inp, inp.overhead), plan: null };
        var over = (plan.reoccurring + plan.surprises + plan.habits) / 100;
        if (over > 0) d.port.plan = H.horizons(inp, over);
      } catch (e) { d.portErr = (e && e.message) || String(e); }
      var whole = function (x) { return typeof x === "number" && isFinite(x) && x >= 0 && Math.round(x) === x ? x : null; };
      d.shares = { webull: whole(st[40] && st[40][0]), schwab: whole(st[41] && st[41][0]), row: null, f: null };
      (v[6] || []).forEach(function (r, i) { if (r && typeof r[0] === "number" && P.serialToKey(r[0]).slice(0, 7) === curYm) { d.shares.row = i + 2; d.shares.f = r[5]; } });
      data = d; at = Date.now(); err = "";
    }, function (e) {
      if (e && (e.code === 401 || /signed out/.test(e.message))) ctx.fail(e);
      err = "Couldn't read the budgets: " + ((e && e.message) || e) + ". Try again in a minute.";
    }).then(function () { loading = false; paint(); });
  }

  /* ---------- painting ---------- */
  function paint() {
    var e = $("h-err"); e.textContent = err; e.hidden = !err;
    $("h-body").hidden = !data;
    if (!data) { $("h-month").textContent = "Habits"; $("h-monthnote").textContent = err ? "" : "Loading…"; return; }
    var d = data, plan = d.plan, preview = d.ym > d.todayK.slice(0, 7);
    $("h-month").textContent = ymName(d.ym);
    $("h-monthnote").textContent = preview ? "The plan for next month" : "This month";
    paintGoal(d, plan); paintRoom(d, plan); paintTiles(d, preview); paintShares(d); paintPort(d);
    ctx.paintBusy();
  }
  function paintGoal(d, plan) {
    $("h-goal").textContent = d.goal == null ? "–" : pct(d.goal);
    var n = $("h-goalnote"); n.innerHTML = "";
    if (d.goal == null) { n.appendChild(document.createTextNode("Settings B40 isn't a percent between 0 and 100, so there's no goal. Type one there, then come back.")); return; }
    if (plan.income > 0) {
      n.appendChild(document.createTextNode("Paychecks " + (plan.incomeMonths ? "average " : "budgeted at ")));
      n.appendChild(num(dollars(plan.income))); n.appendChild(document.createTextNode(" a month" + (plan.incomeMonths ? " (last " + plan.incomeMonths + ")" : "") + ", so the goal is "));
      n.appendChild(num(dollars(plan.aim))); n.appendChild(document.createTextNode(". The Orbit's high-water mark follows it."));
    } else n.appendChild(document.createTextNode("No paycheck budget for " + ymName(d.ym) + ", so the goal can't be worked out."));
  }
  function row(box, label, value, color, cls) {
    var l = el("span", cls || ""); if (color) { var i = el("i", "h-key"); i.style.background = color; l.appendChild(i); }
    l.appendChild(document.createTextNode(label)); box.appendChild(l); box.appendChild(el("span", "num h-r" + (cls ? " " + cls : ""), value));
  }
  // each group's own color from the Groups tab, as the Cover uses (Dec 27: the Orbit's colors were tried and held off,
  // since many categories may need a wider set of colors)
  var FALLBACK = { Reoccurring: "#e6a700", Habits: "#ef7a12", Surprises: "#dd2b22" };
  function groupColor(m, g) { return (m && P.groupColor(m, g)) || FALLBACK[g] || "#868e96"; }
  var MODE_KEY = "lv-chart-room-mode", mode = (function () { try { return localStorage.getItem(MODE_KEY) === "detailed" ? "detailed" : "simple"; } catch (e) { return "simple"; } })();
  function paintRoom(d, plan) {
    var detailed = mode === "detailed";
    document.querySelectorAll(".h-mode [data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-mode") === mode ? "true" : "false"); });
    var groups = [
      { g: "Reoccurring", total: plan.reoccurring, cats: (plan.groupCats && plan.groupCats.Reoccurring) || [] },
      { g: "Surprises", total: plan.surprises, cats: (plan.groupCats && plan.groupCats.Surprises) || [] },
      { g: "Habits", total: plan.habits, cats: (plan.cats || []).map(function (c) { return { name: c.name, cents: c.cents > 0 ? c.cents : 0 }; }) }
    ];
    groups.forEach(function (x) {
      x.color = groupColor(d.m, x.g);
      x.shown = x.cats.filter(function (c) { return c.cents > 0; });
    });
    paintBlocks(d, plan, groups, detailed);
    var bar = $("h-bar"); bar.innerHTML = ""; bar.hidden = detailed && plan.income > 0;
    if (plan.income > 0) {
      var total = Math.max(plan.income, plan.reoccurring + plan.surprises + plan.habits);
      groups.forEach(function (x) {
        var s = el("div", "h-seg"); s.style.width = (x.total / total * 100) + "%"; s.style.background = x.color; bar.appendChild(s);
      });
      if (total > plan.income) { var cap = el("div", "h-cap"); cap.style.left = (plan.income / total * 100) + "%"; cap.appendChild(el("span", null, "Paychecks")); bar.appendChild(cap); }
      if (d.goal != null) { var mk = el("div", "h-mark"); mk.style.left = (plan.aim / total * 100) + "%"; mk.appendChild(el("span", null, "Goal " + pct(d.goal))); bar.appendChild(mk); }
    }
    var avg = function (n) { return n ? " · avg " + n + " mo" : ""; };
    var rows = $("h-rows"); rows.innerHTML = "";
    if (plan.aim != null) row(rows, "Goal", dollars(plan.aim));
    row(rows, "Reoccurring" + avg(plan.months), "−" + dollars(plan.reoccurring).replace("−", ""), groups[0].color);
    row(rows, "Surprises" + avg(plan.surpriseMonths) + (plan.historyMonths ? " (" + plan.historyMonths + " from history)" : ""), "−" + dollars(plan.surprises).replace("−", ""), groups[1].color);
    if (plan.allowed != null) row(rows, "Most Habits allowed", dollars(plan.allowed), null, "h-tot");
    row(rows, "Habits budgets", dollars(plan.habits), groups[2].color);
    var g = K.gap(plan), box = $("h-gap"); box.innerHTML = ""; box.className = "h-gap " + g.state;
    if (g.state === "none") { box.appendChild(el("p", "c-mut", "Set a goal on Settings B40 to see the room for Habits.")); return; }
    var b = el("b"); b.appendChild(document.createTextNode(g.state === "over" ? "Over the goal by " : "Under the goal by ")); b.appendChild(num(dollars(g.cents))); b.appendChild(document.createTextNode(" a month"));
    box.appendChild(b);
    box.appendChild(el("p", "c-mut", g.state === "over"
      ? (plan.allowed < 0 ? "Reoccurring and Surprises alone use " + g.floorPct + "% of the paychecks. " : "") + "With these budgets we'd meet a " + g.meetPct + "% goal."
      : "These budgets fit the " + pct(d.goal) + " goal, with room to spare."));
  }
  // the block chart: laid out in a 100 x 115 box (the chart's shape, CSS aspect-ratio) and placed in %, so it scales with the
  // phone; labels are picked from the drawn size: name and amount, a short name, or none (tap shows it under the chart)
  var picked = null;
  function paintBlocks(d, plan, groups, detailed) {
    var box = $("h-blocks"), legend = $("h-legend"), note = $("h-blocksnote");
    var show = detailed && plan.income > 0;
    box.hidden = legend.hidden = note.hidden = !show; box.innerHTML = ""; legend.innerHTML = "";
    if (!show) return;
    var budgets = plan.reoccurring + plan.surprises + plan.habits, room = plan.income - budgets;
    var items = groups.map(function (x) {
      var n = x.shown.length;
      return { v: x.total, g: x.g, color: x.color, cats: x.shown.map(function (c, i) {
        // darker steps, never lighter, so white labels stay readable on every shade
        return { v: c.cents, name: c.name, color: n <= 1 ? x.color : mix(x.color, "#000000", i * 0.34 / (n - 1)) };
      }) };
    });
    // Room left is a full-height strip on the right (Jensen, Dec 28), so the dashed goal line can run across the chart at
    // goal / paychecks: on the strip's edge when the budgets meet the goal exactly, inside the budgets when we're over it
    var W = 100, Hh = 115, px = box.clientWidth || 360, s = px / W, span = Math.max(plan.income, budgets), wb = budgets / span * W;
    var laid = K.groupedTreemap(items, wb, Hh);
    if (room > 0) laid.push({ item: { v: room, room: true }, group: { room: true }, x: wb, y: 0, w: W - wb, h: Hh });
    laid.forEach(function (r) {
      var g = r.group, c = r.item, isRoom = !!g.room;
      var name = isRoom ? "Room left" : c === g ? g.g : c.rest ? g.g + ", other" : c.name, v = c.v;
      var b = el("button", "h-blk" + (isRoom ? " room" : "")); b.type = "button";
      b.style.left = r.x + "%"; b.style.top = (r.y / Hh * 100) + "%"; b.style.width = r.w + "%"; b.style.height = (r.h / Hh * 100) + "%";
      if (!isRoom) b.style.background = c === g || c.rest ? g.color : c.color;
      var wpx = r.w * s, hpx = r.h * s, label = name + " " + dollars(v) + (isRoom ? "" : " · " + g.g);
      b.setAttribute("aria-label", label); b.title = label;
      if (wpx > 130 && hpx > 64) b.classList.add("big");
      if (wpx >= 50 && hpx >= 36) { b.appendChild(el("b", null, name)); b.appendChild(num(dollars(v))); }
      else if (wpx >= 30 && hpx >= 20) b.appendChild(el("b", null, name.slice(0, 3)));
      else b.classList.add("tiny"); // no label: no padding, so a thin block keeps its true size
      if (picked === name) b.classList.add("on");
      b.addEventListener("click", function () {
        picked = picked === name ? null : name;
        box.querySelectorAll(".h-blk.on").forEach(function (o) { o.classList.remove("on"); });
        if (picked) b.classList.add("on");
        note.textContent = picked ? label : "";
      });
      box.appendChild(b);
    });
    if (d.goal != null && plan.aim != null) {
      var gx = Math.min(100, plan.aim / span * 100), gl = el("div", "h-goalline" + (gx > 72 ? " flip" : "")); gl.style.left = gx + "%";
      gl.appendChild(el("span", null, "Goal " + pct(d.goal))); box.appendChild(gl);
    }
    if (!box.querySelector(".h-blk.on")) picked = null;
    note.textContent = picked ? (box.querySelector(".h-blk.on") || {}).title || "" : "Tap a block for its name and amount.";
    groups.forEach(function (x) { var sp = el("span"), k = el("i", "h-key"); k.style.background = x.color; sp.appendChild(k); sp.appendChild(document.createTextNode(x.g + " ")); sp.appendChild(num(dollars(x.total))); legend.appendChild(sp); });
    var sp = el("span"), k = el("i", "h-key room"); sp.appendChild(k);
    if (room > 0) { sp.appendChild(document.createTextNode("Room left ")); sp.appendChild(num(dollars(room))); }
    else { sp.appendChild(document.createTextNode("No room left: budgets are ")); sp.appendChild(num(dollars(-room))); sp.appendChild(document.createTextNode(" over the paychecks")); }
    legend.appendChild(sp);
  }
  function ringSvg(t, color, isDark) {
    var S = 84, cx = 42, Rr = 32, W = 10, Ci = 2 * Math.PI * Rr, p = t.pct;
    var s = svgEl("svg", { width: S, height: S, viewBox: "0 0 84 84", "aria-hidden": "true" });
    s.appendChild(svgEl("circle", { cx: cx, cy: cx, r: Rr, fill: "none", stroke: cssVar("--c-track") || "#e2e5ea", "stroke-width": W }));
    if (p != null && p > 0) {
      s.appendChild(svgEl("circle", { cx: cx, cy: cx, r: Rr, fill: "none", stroke: color, "stroke-width": W, "stroke-linecap": p >= 100 ? "butt" : "round",
        "stroke-dasharray": (Ci * Math.min(p, 100) / 100) + " " + Ci, transform: "rotate(-90 42 42)" }));
      if (p > 100) {
        var r2 = 24, C2 = 2 * Math.PI * r2;
        s.appendChild(svgEl("circle", { cx: cx, cy: cx, r: r2, fill: "none", stroke: mix(color, isDark ? "#ffffff" : "#000000", 0.35), "stroke-width": 3,
          "stroke-linecap": "round", "stroke-dasharray": (C2 * Math.min(p - 100, 100) / 100) + " " + C2, transform: "rotate(-90 42 42)" }));
      }
    }
    var txt = p == null ? "–" : Math.round(p) + "%", tx = svgEl("text", { x: cx, y: 47, "text-anchor": "middle", class: "h-rpct" + (txt.length > 4 ? " long" : "") });
    tx.textContent = txt; s.appendChild(tx);
    return s;
  }
  function mon(ym) { return MONTHS[+ym.slice(5, 7) - 1]; }
  // a category whose planned month (January) has its own Budgets row: changing this month's budget won't reach it
  function ownRow(d, name) { var c = (d.plan.cats || []).filter(function (x) { return x.name === name; })[0]; return d.ym !== d.curYm && c && c.since === d.ym ? c : null; }
  function carryOf(d, name) { var c = (d.now.cats || []).filter(function (x) { return x.name === name; })[0]; return c && c.carry != null ? B.carryText(c.cents || 0, c.carry) : ""; }
  function paintTiles(d, preview) {
    var color = groupColor(d.m, "Habits"), isDark = dark(), box = $("h-tiles"), list = K.tiles(d.now, d.sums, d.curYm);
    $("h-catsh").textContent = "Habits · " + mon(d.curYm) + " so far";
    $("h-catsnote").textContent = preview ? mon(d.curYm) + "'s spending of each budget. Tap a ring to change its budget from " + mon(d.curYm) + " on; " + mon(d.ym) + " starts with it."
      : "Spent so far of each budget. Tap a ring to change its budget.";
    box.innerHTML = "";
    list.forEach(function (t) {
      var b = el("button", "h-tile" + (edit && edit.cat === t.name ? " on" : "")); b.type = "button"; b.setAttribute("data-act", "tile");
      b.setAttribute("aria-label", t.name + ": " + dollars(Math.max(0, t.spent)) + " spent of " + (t.carry != null ? dollars(t.avail) : t.budget ? dollars(t.budget) : "no budget"));
      b.appendChild(ringSvg(t, color, isDark)); b.appendChild(el("span", "h-tn", t.name));
      b.appendChild(el("span", "num h-tm", dollars(Math.max(0, t.spent)) + " of " + (t.carry != null ? dollars(t.avail) : t.budget ? dollars(t.budget) : "—")));
      if (t.carry) b.appendChild(el("span", "h-tm", dollars(Math.abs(t.carry)) + (t.carry > 0 ? " saved up" : " behind")));
      b.addEventListener("click", function () { openEdit(t); });
      box.appendChild(b);
    });
    var f = $("h-edit"); f.hidden = !edit;
    if (edit) {
      var own = ownRow(d, edit.cat);
      $("h-editlab").textContent = edit.cat + " budget from " + ymName(d.curYm) + (d.ym === d.curYm ? "" : own ? " (" + mon(d.ym) + " has its own budget of " + dollars(own.cents) + " and keeps it)" : " (" + mon(d.ym) + " starts with it)") + (carryOf(d, edit.cat) ? ". " + carryOf(d, edit.cat) : ""); var er = $("h-editerr"); er.textContent = edit.err || ""; er.hidden = !edit.err; }
  }
  function halfText(box, h, kind, up) {
    var wrap = el("div", "h-half " + (up ? "up" : "down"));
    if (!up) wrap.appendChild(el("div", "h-k", kind));
    if (h.state === "years") { var y = el("div", "h-y num", h.years.toFixed(1)); y.appendChild(el("small", null, " years")); wrap.appendChild(y); wrap.appendChild(el("div", "h-w", h.label)); }
    else wrap.appendChild(el("div", "h-y", h.state === "covered" ? "Covered now" : "Not reached at this pace"));
    if (up) wrap.appendChild(el("div", "h-k", kind));
    box.appendChild(wrap);
  }
  function paintPort(d) {
    var box = $("h-port"), note = $("h-portnote"); box.innerHTML = ""; note.innerHTML = "";
    if (!d.port || !d.port.plan) { note.textContent = d.portErr ? "Can't draw the porthole: " + d.portErr : "No overhead to work from yet."; return; }
    var pl = d.port.plan, now = d.port.now;
    var svg = svgEl("svg", { viewBox: "0 0 240 240", "aria-hidden": "true" });
    svg.appendChild(svgEl("path", { d: "M6 116 A114 114 0 0 1 234 116 Z", fill: "var(--c-port-top)" }));
    svg.appendChild(svgEl("path", { d: "M6 124 A114 114 0 0 0 234 124 Z", fill: "var(--c-port-bottom)" }));
    box.appendChild(svg);
    var glass = el("div", "h-glass");
    halfText(glass, pl.top, Math.round(pl.top.rate * 1000) / 10 + "% growth covers overhead", true);
    halfText(glass, pl.bottom, Math.round(pl.bottom.rate * 1000) / 10 + "% rule covers overhead", false);
    box.appendChild(glass);
    var nowText = function (h) { return h.state === "years" ? h.label : h.state === "covered" ? "covered" : "not reached"; };
    note.appendChild(document.createTextNode("Overhead ")); note.appendChild(num(dollars(Math.round(pl.overhead * 100))));
    note.appendChild(document.createTextNode(" a month (Reoccurring + Surprises + these Habits budgets), against ")); note.appendChild(num(dollars(Math.round(now.overhead * 100))));
    note.appendChild(document.createTextNode(" now. Today: " + nowText(now.top) + " and " + nowText(now.bottom) + "."));
    if (d.port.check) { note.appendChild(el("br")); note.appendChild(el("span", "c-bad", d.port.check)); }
  }

  /* ---------- our VTI shares (Settings B41, B42; this month's Monthly F) ---------- */
  var sharesDirty = false;
  function paintShares(d) {
    var s = d.shares, wb = $("h-webull"), sc = $("h-schwab");
    if (!sharesDirty && document.activeElement !== wb && document.activeElement !== sc) {
      wb.value = s.webull == null ? "" : String(s.webull); sc.value = s.schwab == null ? "" : String(s.schwab);
    }
    var n = $("h-sharesnote"); n.innerHTML = "";
    var inv = d.port && d.port.inp ? d.port.inp.invested : null, total = (s.webull || 0) + (s.schwab || 0);
    n.appendChild(document.createTextNode(total + " shares in all"));
    if (inv != null) { n.appendChild(document.createTextNode(", invested ")); n.appendChild(num(dollars(Math.round(inv * 100)))); n.appendChild(document.createTextNode(" at the anchor price")); }
    n.appendChild(document.createTextNode(". Saving writes Settings B41 and B42 and " + mon(d.curYm) + "'s Monthly F (the total), which the Crow's Nest and the porthole use."));
    if (s.webull == null && s.schwab == null) n.appendChild(document.createTextNode(" Settings B41 and B42 are blank or not whole numbers yet."));
  }
  function readWhole(t, name) {
    var x = String(t == null ? "" : t).replace(/[,\s]/g, "");
    if (x === "") return { ok: true, n: 0 };
    if (!/^\d+$/.test(x)) return { ok: false, why: name + ": whole shares only (like 231)." };
    var n = +x; return n < 1000000 ? { ok: true, n: n } : { ok: false, why: name + " is too big." };
  }
  function saveShares() {
    if (!data || ctx.busy()) return;
    var e = $("h-shareserr"), a = readWhole($("h-webull").value, "Webull"), b = readWhole($("h-schwab").value, "Schwab");
    var why = [a, b].filter(function (x) { return !x.ok; }).map(function (x) { return x.why; });
    e.textContent = why.join(" "); e.hidden = !why.length; if (why.length) return;
    run2(a.n, b.n);
  }
  function run2(wb, sc) {
    ctx.run(function () {
      return ctx.sheets.batchGet(["Settings!B41:B42", "Monthly!A2:F"]).then(function (v) {
        var cur = v[0] || [], m = v[1] || [], ym = today().slice(0, 7), row = null, f = null, out = [];
        m.forEach(function (r, i) { if (r && typeof r[0] === "number" && P.serialToKey(r[0]).slice(0, 7) === ym) { row = i + 2; f = r[5]; } });
        if (!row) throw Object.assign(new Error("The Monthly tab has no row for " + ymName(ym) + ", so nothing was saved"), { mine: true });
        if ((cur[0] || [])[0] !== wb) out.push({ range: "Settings!B41", values: [[wb]] });
        if ((cur[1] || [])[0] !== sc) out.push({ range: "Settings!B42", values: [[sc]] });
        if (f !== wb + sc) out.push({ range: "Monthly!F" + row, values: [[wb + sc]] });
        if (!out.length) { sharesDirty = false; ctx.say("The shares were already " + wb + " and " + sc + ".", "ok"); return null; }
        return ctx.sheets.batchUpdate(out).then(function () { return ctx.sheets.batchGet(["Settings!B41:B42", "Monthly!F" + row]); }).then(function (w) {
          var ok = (w[0] && w[0][0] && w[0][0][0]) === wb && (w[0] && w[0][1] && w[0][1][0]) === sc && (w[1] && w[1][0] && w[1][0][0]) === wb + sc;
          sharesDirty = false;
          ctx.say(ok ? "Shares saved and read back: Webull " + wb + ", Schwab " + sc + ", " + (wb + sc) + " in all (" + ymName(ym) + "'s Monthly F)." : "The shares were written but don't read back as written. Tell Claude before going on.", ok ? "ok" : "bad");
        });
      }).then(function () { return load(true); });
    }).catch(function (e) { if (e && e.mine) { var x = $("h-shareserr"); x.textContent = e.message + "."; x.hidden = false; } else ctx.fail(e); });
  }

  /* ---------- the goal (Settings B40) ---------- */
  function step(dir) {
    if (!data || ctx.busy()) return;
    ctx.run(function () {
      return ctx.sheets.batchGet(["Settings!B40"]).then(function (v) {
        var now = B.readGoal(v[0]);
        if (now == null) throw new Error("Settings B40 isn't a percent, so it wasn't changed. Fix it on the sheet first");
        var next = K.goalStep(now, dir);
        if (next === now) return ctx.say("The goal stays at " + pct(now) + " (5% to 100%).", "ok");
        return ctx.sheets.batchUpdate([{ range: "Settings!B40", values: [[next]] }]).then(function () { return ctx.sheets.batchGet(["Settings!B40"]); }).then(function (w) {
          var got = B.readGoal(w[0]);
          if (got == null || Math.abs(got - next) > 1e-9) ctx.say("Settings B40 was written but reads back as " + JSON.stringify(w[0]) + ". Tell Claude before going on.", "bad");
          else ctx.say("Goal set to " + pct(next) + ". The Orbit's high-water mark follows it.", "ok");
        });
      }).then(function () { return load(true); });
    }).catch(function (e) { ctx.fail(e); });
  }

  /* ---------- a budget (the Budgets tab, as The Tally writes it) ---------- */
  function openEdit(t) {
    if (!data || ctx.busy()) return;
    if (!B.editable(data.m, t.name, data.curYm, data.todayK)) { ctx.say(t.name + "'s budget is worked out, not typed, so it can't be changed here.", "ok"); return; }
    edit = { cat: t.name, err: "" }; paint();
    var inp = $("h-amt"); inp.value = t.budget ? (t.budget / 100).toFixed(2) : ""; inp.focus(); inp.select();
    $("h-edit").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function closeEdit() { edit = null; paint(); }
  function save() {
    if (!edit || !data || ctx.busy()) return;
    var a = P.parseAmount($("h-amt").value);
    if (!a.ok) { edit.err = a.why; paint(); return; }
    var cat = edit.cat, ym = data.curYm, todayK = today(), cents = a.cents;
    if (todayK.slice(0, 7) !== ym) { edit.err = "The month has changed since this page was read; it's reading again."; load(true); return; }
    ctx.run(function () {
      return ctx.sheets.batchGet(["Budgets!A2:D", "Categories!A2:G"]).then(function (v) {
        var m = P.buildModel({ categories: v[1] });
        var res = B.changeOps(m, v[0] || [], cat, ym, cents, "", ctx.person(), todayK, "The Chartroom");
        if (res.why) throw Object.assign(new Error(res.why), { mine: true });
        return ctx.sheets.sheetGrid().then(function (g) { return ctx.sheets.structural(R.toRequests(res.ops, g.ids, g.rows)); })
          .then(function () { return ctx.sheets.batchGet(["Budgets!A2:D"]); })
          .then(function (w) {
            var bad = R.verify(res.ops, { Budgets: w[0] || [] });
            if (bad.length) ctx.say(cat + "'s budget was written, but these cells don't read back as written: " + bad.join(", ") + ". Tell Claude before going on.", "bad");
            else ctx.say(cat + " budget from " + ymName(ym) + " on: " + P.money(cents) + ". Saved and read back.", "ok");
            edit = null;
          });
      }).then(function () { return load(true); });
    }).catch(function (e) {
      if (e && e.mine && edit) { edit.err = e.message; paint(); } else { if (edit) edit.err = "Not saved. Nothing was half-written; try again."; ctx.fail(e); paint(); }
    });
  }

  root.ChartroomHabits = {
    init: function (c) {
      ctx = c;
      $("h-minus").addEventListener("click", function () { step(-1); });
      $("h-plus").addEventListener("click", function () { step(1); });
      $("h-cancel").addEventListener("click", closeEdit);
      $("h-edit").addEventListener("submit", function (e) { e.preventDefault(); save(); });
      $("h-shares").addEventListener("submit", function (e) { e.preventDefault(); saveShares(); });
      ["h-webull", "h-schwab"].forEach(function (id) { $(id).addEventListener("input", function () { sharesDirty = true; }); });
      var rz = 0; window.addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(function () { if (data && mode === "detailed") paintRoom(data, data.plan); }, 150); });
      document.querySelectorAll(".h-mode [data-mode]").forEach(function (b) {
        b.addEventListener("click", function () { mode = b.getAttribute("data-mode"); try { localStorage.setItem(MODE_KEY, mode); } catch (e) {} if (data) paintRoom(data, data.plan); });
      });
    },
    load: load, paint: paint, data: function () { return data; }
  };
})(this);
