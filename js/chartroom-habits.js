/* chartroom-habits.js: the Chartroom's Habits tab (P7, Dec 27 2026). Read when the tab opens (and each minute while
   it's open); writes only through the page's one save queue.
   - The month planned: this month, or January 2027 until then (ChartroomCore.planMonth). The rings always show the
     current month, and budgets change only for the current month (PurserBudgets.editable). Before Jan 1 that is
     December: a budget saved there applies from December on, so January starts with it (Jensen, Dec 27), unless
     January already has its own Budgets row for that category, which then wins for January.
   - Savings rate (Jensen, Jan 2): shown as 100% - Settings B40, which stays the share we spend (the sheet's formulas and the
     Orbit's high-water mark use it); + saves more, so it lowers B40. 5% a tap, stepped from a fresh read of the cell and read back after.
   - Room for Habits: PurserBudgets.habitsPlan (goal % x the paychecks' budget - Reoccurring - Surprises vs the Habits budgets),
     in each group's Groups color; Simple / Detailed (each phone remembers it, "lv-chart-room-mode"). Detailed (Jensen, Dec 28) swaps
     the bar for a block chart (ChartroomCore.groupedTreemap): a block per category sized by its monthly budget, each group's
     blocks together in shades of its color, no headers (the legend carries the group totals), and a striped "Room left" strip
     down the right for the paychecks not budgeted, so the chart adds up to the paychecks; the dashed goal line crosses it at
     goal / paychecks. Tap a block for its name and amount. The rows stay.
   - Habits: each category is a ring and a whole-percent share of the pot (Jensen, Jan 2; replaced typed amounts): tap a ring and a slim panel opens under its row
     (the ring stays in the grid, marked): − / + by 1%, held down to keep going, the others shrink or grow to keep 100%; Save writes PurserBudgets.shareOps → PurserReconcile.toRequests → read back.
     The sheet keeps dollars only, so every other page reads the same Budgets rows; when the pot moves, this tab offers to refit.
   - Our VTI shares (Dec 27, Jensen): whole shares on Webull (Settings B41) and Schwab (B42). Saving writes the cells that
     changed and this month's Monthly F = B41 + B42, so the Crow's Nest's invested value (its B7 = the latest Monthly F)
     and the porthole follow; past months' F stay as typed.
   - The porthole: LVHorizon with overhead = Reoccurring + Surprises + the Habits budgets, next to today's two horizons. */
(function (root) {
  "use strict";
  var K = root.ChartroomCore, P = root.PurserPlan, B = root.PurserBudgets, R = root.PurserReconcile, H = root.LVHorizon;
  var RANGES = ["Settings!B1:B42", "Vendors!A2:C", "Categories!A2:I", "Accounts!A2:F", "Ledger!A2:N", "Groups!A2:C",
    "Monthly!A2:V", "Budgets!A2:D", H.READS.nest, "Statements!A2:D"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var ctx = null, data = null, at = 0, loading = false, err = "";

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
      var m = P.buildModel({ settings: st.slice(0, 26), vendors: v[1], categories: v[2], accounts: v[3], ledger: v[4], groups: v[5] }); m.full = B.fullMonths(v[9]);
      var todayK = today(), ym = K.planMonth(todayK, B.RULES_FROM);
      var reads = { goal: st[39], rate: st[36], monthly: v[6], budgets: v[7], history: hv };
      var plan = B.habitsPlan(m, reads, ym, todayK);
      var curYm = todayK.slice(0, 7), now = ym === curYm ? plan : B.habitsPlan(m, reads, curYm, todayK);
      var d = { m: m, todayK: todayK, ym: ym, curYm: curYm, plan: plan, now: now, goal: B.readGoal(st[39]), tithe: st[36] && typeof st[36][0] === "number" ? st[36][0] : 0, sums: B.monthSums(m), budgets: v[7] || [], port: null, portErr: "" };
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
      if (draft && view(d).saved.join() !== draft.base.join()) { draft = null; ctx.say("The budgets changed on the sheet, so the shares you were setting were put back.", "ok"); }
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
    paintGoal(d, plan); paintRoom(d, plan); paintTiles(d); paintShares(d); paintPort(d);
    ctx.paintBusy();
  }
  // "(Jensen's last 6 checks, Haley's last 12)"
  function checksText(d, plan) {
    var who = [d.m.people.j, d.m.people.h], t = B.JOBS.map(function (j, i) { return plan.checks[j] ? (who[i] || j) + "'s last " + plan.checks[j] + " checks" : ""; }).filter(Boolean);
    return t.length ? " (" + t.join(", ") + ")" : "";
  }
  function paintGoal(d, plan) {
    $("h-goal").textContent = d.goal == null ? "–" : pct(1 - d.goal);
    var n = $("h-goalnote"); n.innerHTML = "";
    if (d.goal == null) { n.appendChild(document.createTextNode("Settings B40 isn't a percent between 0 and 100, so there's no goal. Type one there, then come back.")); return; }
    if (plan.income > 0) {
      n.appendChild(document.createTextNode("Paychecks " + (B.JOBS.some(function (j) { return plan.checks[j]; }) ? "average " : "budgeted at ")));
      n.appendChild(num(dollars(plan.income))); n.appendChild(document.createTextNode(" a month" + checksText(d, plan) + ", so the most we can spend is "));
      n.appendChild(num(dollars(plan.aim))); n.appendChild(document.createTextNode(". The Orbit's high-water mark follows it."));
      if (d.tithe > 0 && 1 - d.goal > d.tithe) n.appendChild(document.createTextNode(" The " + pct(1 - d.goal) + " includes our " + pct(d.tithe) + " tithe, so " + pct(1 - d.goal - d.tithe) + " is left to invest."));
    } else n.appendChild(document.createTextNode("No paycheck budget for " + ymName(d.ym) + ", so the limit can't be worked out."));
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
      if (d.goal != null) { var mk = el("div", "h-mark"); mk.style.left = (plan.aim / total * 100) + "%"; mk.appendChild(el("span", null, "Save " + pct(1 - d.goal))); bar.appendChild(mk); }
    }
    var avg = function (n) { return n ? " · avg " + n + " mo" : ""; };
    var rows = $("h-rows"); rows.innerHTML = "";
    if (plan.aim != null) row(rows, "Spending limit", dollars(plan.aim));
    row(rows, "Reoccurring" + (plan.starts ? (plan.months ? " · " + plan.months + " real mo, " + plan.starts + " starting" : " · starting numbers") : avg(plan.months)), "−" + dollars(plan.reoccurring).replace("−", ""), groups[0].color);
    row(rows, "Surprises" + avg(plan.surpriseMonths) + (plan.historyMonths ? " (" + plan.historyMonths + " from history)" : ""), "−" + dollars(plan.surprises).replace("−", ""), groups[1].color);
    if (plan.allowed != null) row(rows, "Most Habits allowed", dollars(plan.allowed), null, "h-tot");
    row(rows, "Habits budgets", dollars(plan.habits), groups[2].color);
    var g = K.gap(plan), box = $("h-gap"); box.innerHTML = ""; box.className = "h-gap " + g.state;
    if (g.state === "none") { box.appendChild(el("p", "c-mut", "Set a goal on Settings B40 to see the room for Habits.")); return; }
    var b = el("b"); b.appendChild(document.createTextNode(g.state === "over" ? "Over the limit by " : "Under the limit by ")); b.appendChild(num(dollars(g.cents))); b.appendChild(document.createTextNode(" a month"));
    box.appendChild(b);
    box.appendChild(el("p", "c-mut", g.state === "over"
      ? (plan.allowed < 0 ? "Reoccurring and Surprises alone use " + g.floorPct + "% of the paychecks. " : "") + "With these budgets we'd save " + Math.max(0, 100 - g.meetPct) + "%."
      : "These budgets keep us at a " + pct(1 - d.goal) + " savings rate."));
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
      gl.appendChild(el("span", null, "Save " + pct(1 - d.goal))); box.appendChild(gl);
    }
    if (!box.querySelector(".h-blk.on")) picked = null;
    note.textContent = picked ? (box.querySelector(".h-blk.on") || {}).title || "" : "Tap a block for its name and amount.";
    groups.forEach(function (x) { var sp = el("span"), k = el("i", "h-key"); k.style.background = x.color; sp.appendChild(k); sp.appendChild(document.createTextNode(x.g + " ")); sp.appendChild(num(dollars(x.total))); legend.appendChild(sp); });
    var sp = el("span"), k = el("i", "h-key room"); sp.appendChild(k);
    if (room > 0) { sp.appendChild(document.createTextNode("Room left ")); sp.appendChild(num(dollars(room))); }
    else { sp.appendChild(document.createTextNode("No room left: budgets are ")); sp.appendChild(num(dollars(-room))); sp.appendChild(document.createTextNode(" over the paychecks")); }
    legend.appendChild(sp);
  }
  function mon(ym) { return MONTHS[+ym.slice(5, 7) - 1]; }
  /* ---------- the categories as shares of the pot (Jensen, Jan 2) ----------
     The pot = habitsPlan's allowed. Saved budgets give the shares (ChartroomCore.shares); a tap changes a draft on this phone
     only, and Save writes every category's budget for the month in one request. draft = { base: the shares saved on the sheet,
     from: the shares when this category was first tapped, cat: its index, now }, so + then − on one category comes back exactly. */
  var draft = null, open = null;
  function view(d) {
    var list = K.tiles(d.now, d.sums, d.curYm), pot = d.now.allowed, can = d.ym === d.curYm && pot != null && pot > 0 && list.length > 1;
    var saved = K.shares(list.map(function (t) { return t.budget; })), sum = list.reduce(function (t, x) { return t + x.budget; }, 0);
    var sh = can && draft ? draft.now : saved, budgets = can ? K.split(pot, sh) : list.map(function (t) { return t.budget; });
    return { list: list, pot: pot, can: can, saved: saved, sum: sum, shares: sh, budgets: budgets, floor: K.floors(list, pot),
      changed: !!draft && draft.now.join() !== saved.join(), unfit: can && Math.abs(sum - pot) >= 100 };
  }
  function setShare(i, target, fresh) {
    if (!data || ctx.busy()) return;
    var v = view(data); if (!v.can) return;
    if (!draft || draft.cat !== i || fresh) draft = { base: v.saved, from: v.shares.slice(), cat: i, now: v.shares };
    var was = draft.now, next = K.rebalance(draft.from, i, target, v.floor);
    draft.now = next;
    if (next.join() === was.join()) ctx.say(target > was[i] ? "The other categories have no unspent money left to give." : v.list[i].name + " can't go lower: that money is already spent, or it's at 0%.", "ok");
    paint();
  }
  // a small ring: how much of the budget is spent (a darker inner lap past 100%, as on the Cover), with text in the middle
  function ringSvg(p, text, color) {
    var s = svgEl("svg", { width: 76, height: 76, viewBox: "0 0 84 84", "aria-hidden": "true" }); arcs(s, 42, 32, 10, p, color);
    var tx = svgEl("text", { x: 42, y: 47, "text-anchor": "middle", class: "h-rpct" + (text.length > 4 ? " long" : "") }); tx.textContent = text; s.appendChild(tx);
    return s;
  }
  function arcs(s, c, r, w, p, color, lap) {
    lap = lap || 3;
    var C1 = 2 * Math.PI * r, turn = "rotate(-90 " + c + " " + c + ")";
    s.appendChild(svgEl("circle", { cx: c, cy: c, r: r, fill: "none", stroke: cssVar("--c-track") || "#e2e5ea", "stroke-width": w }));
    if (p > 0) s.appendChild(svgEl("circle", { cx: c, cy: c, r: r, fill: "none", stroke: color, "stroke-width": w, "stroke-linecap": p >= 100 ? "butt" : "round", "stroke-dasharray": (C1 * Math.min(p, 100) / 100) + " " + C1, transform: turn }));
    if (p > 100) { var r2 = r - w / 2 - 1.5 - lap / 2, C2 = 2 * Math.PI * r2; s.appendChild(svgEl("circle", { cx: c, cy: c, r: r2, fill: "none", stroke: mix(color, dark() ? "#ffffff" : "#000000", 0.35), "stroke-width": lap, "stroke-linecap": "round", "stroke-dasharray": (C2 * Math.min(p - 100, 100) / 100) + " " + C2, transform: turn })); }
  }
  var COLS = 3, panel = null, hold = null;   // COLS as in .h-tiles
  function amounts(t, i, v) { var spent = Math.max(0, t.spent), avail = v.budgets[i] + (t.carry || 0); return { spent: spent, avail: avail, left: avail - spent, over: spent - avail >= 50 }; }
  function tile(t, i, v, color) {
    var a = amounts(t, i, v), on = open === t.name, used = a.avail > 0 ? a.spent / a.avail * 100 : a.spent > 0 ? 200 : 0;
    var r = el(v.can ? "button" : "div", "h-tile" + (on ? " on" : "")); r.setAttribute("data-cat", t.name);
    r.appendChild(ringSvg(used, v.can ? v.shares[i] + "%" : t.budget > 0 ? Math.round(used) + "%" : "–", color));
    r.appendChild(el("span", "h-tn", t.name)); r.appendChild(el("span", "num h-tm", dollars(a.spent) + " of " + dollars(a.avail)));
    if (v.can) {
      r.type = "button"; r.setAttribute("data-k", "r" + i); r.setAttribute("aria-expanded", on ? "true" : "false");
      r.setAttribute("aria-label", t.name + ": " + v.shares[i] + "% of the Habits money, " + dollars(a.spent) + " spent of " + dollars(a.avail) + (on ? ". Close" : ". Change its share"));
      // scroll to the whole grid, so all nine rings stay in sight with the panel open
      r.addEventListener("click", function () { open = open === t.name ? null : t.name; paint(); if (panel) $("h-tiles").scrollIntoView({ block: "nearest", behavior: "smooth" }); });
    }
    return r;
  }
  // the slim panel under a row (Jensen, Jan 2), in four corners: what's left or over, × / − and +, Cover. The ring above it
  // shows the name and share, so the panel doesn't repeat them
  function makePanel(name) {
    var p = { name: name, el: el("div", "h-panel") }, row = el("div", "h-prow"), txt = el("div", "h-ptxt");
    p.el.setAttribute("role", "group"); p.el.setAttribute("aria-label", name + "'s share");
    p.left = el("span", "num h-pleft"); p.left.setAttribute("aria-live", "polite"); p.note = el("span", "h-tm"); txt.appendChild(p.left); txt.appendChild(p.note);
    var x = el("button", "c-btn h-close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", function () { open = null; paint(); });
    p.minus = stepBtn(name, "−", -1); p.plus = stepBtn(name, "+", 1);
    p.cover = el("button", "c-btn h-cover", "Cover"); p.cover.type = "button"; p.cover.addEventListener("click", function () { var v = view(data), i = indexOf(v, name); setShare(i, v.floor[i], true); });
    row.appendChild(p.minus); row.appendChild(p.plus); [txt, x, row, p.cover].forEach(function (e) { p.el.appendChild(e); });
    return p;
  }
  function indexOf(v, name) { return v.list.map(function (t) { return t.name; }).indexOf(name); }
  function fillPanel(v, i) {
    var t = v.list[i], a = amounts(t, i, v), p = panel, give = v.shares.reduce(function (s, x, j) { return s + (j === i ? 0 : Math.max(0, x - v.floor[j])); }, 0);
    p.left.textContent = a.over ? dollars(-a.left) + " over" : dollars(Math.max(0, a.left)) + " left"; p.left.classList.toggle("over", a.over);
    p.note.textContent = t.carry ? "includes " + dollars(Math.abs(t.carry)) + (t.carry > 0 ? " saved up" : " behind") : ""; p.note.hidden = !t.carry;
    p.cover.hidden = !(a.over && give > 0 && v.floor[i] > v.shares[i]);
    p.cover.setAttribute("aria-label", "Cover " + t.name + " from what the others haven't spent");
    p.el.style.setProperty("--at", ((i % COLS) + 0.5) / COLS * 100 + "%");   // the notch points at its ring
  }
  // one tap = 1%; held down, it keeps going until let go or nothing more can move
  function stepBtn(name, sign, dir) {
    var b = el("button", "c-btn h-sbtn " + (dir > 0 ? "plus" : "minus"), sign), held = false; b.type = "button"; b.setAttribute("aria-label", (dir > 0 ? "Raise " : "Lower ") + name + " by 1%");
    var go = function () { var v = view(data), i = indexOf(v, name), was = v.shares[i]; if (i < 0 || ctx.busy()) return false; setShare(i, was + dir); return view(data).shares[i] !== was; };
    b.addEventListener("pointerdown", function (e) { if (e.button) return; held = false; stopHold(); hold = setTimeout(function rep() { held = true; if (go()) hold = setTimeout(rep, 110); else stopHold(); }, 450); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (x) { b.addEventListener(x, stopHold); });
    b.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    b.addEventListener("click", function () { if (held) { held = false; return; } go(); });
    return b;
  }
  function stopHold() { clearTimeout(hold); hold = null; }
  function paintTiles(d) {
    var v = view(d), color = groupColor(d.m, "Habits"), box = $("h-tiles"), focus = document.activeElement && document.activeElement.getAttribute("data-k");
    $("h-catsh").textContent = "Habits · " + mon(d.curYm) + " so far";
    $("h-catsnote").textContent = v.can ? "Each category is a share of the " + dollars(v.pot) + " our savings rate leaves. The ring fills as you spend it. Tap a ring to change its share: the others make room, out of what they haven't spent."
      : d.ym !== d.curYm ? mon(d.curYm) + "'s spending of each budget. The shares start in " + mon(d.ym) + "."
      : v.pot == null ? "Set a savings rate to split it into shares." : "Reoccurring and Surprises already use the whole spending limit, so there's nothing to share out.";
    if (!v.can || !v.list.some(function (t) { return t.name === open; })) open = null;
    // the rings are redrawn; the panel under the opened ring's row stays the same element while it's open, so holding a button works
    var at = open == null ? -1 : v.list.map(function (t) { return t.name; }).indexOf(open), keep = at >= 0 && panel && panel.name === open && panel.el.parentNode === box ? panel : null;
    [].slice.call(box.children).forEach(function (x) { if (!keep || x !== keep.el) box.removeChild(x); });
    if (at < 0) { panel = null; stopHold(); } else if (!keep) { stopHold(); panel = makePanel(open); box.appendChild(panel.el); }
    var after = at < 0 ? -1 : Math.min(v.list.length, (Math.floor(at / COLS) + 1) * COLS) - 1;   // the last ring of its row
    v.list.forEach(function (t, i) { var r = tile(t, i, v, color); if (at >= 0 && i <= after) box.insertBefore(r, panel.el); else box.appendChild(r); });
    if (at >= 0) fillPanel(v, at);
    var bar = $("h-savebar"), note = $("h-savenote"); bar.hidden = !(v.can && (v.changed || v.unfit));
    note.textContent = (v.unfit ? "Saved budgets add up to " + dollars(v.sum) + "; our savings rate leaves " + dollars(v.pot) + ". " : "") + (v.changed ? "These shares aren't saved yet." : v.unfit ? "Save to fit them." : "");
    $("h-undo").hidden = !v.changed;
    if (focus) { var fb = box.querySelector('[data-k="' + focus + '"]'); if (fb) fb.focus({ preventScroll: true }); }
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
        if (next === now) return ctx.say("The savings rate stays at " + pct(1 - now) + " (0% to 95%).", "ok");
        return ctx.sheets.batchUpdate([{ range: "Settings!B40", values: [[next]] }]).then(function () { return ctx.sheets.batchGet(["Settings!B40"]); }).then(function (w) {
          var got = B.readGoal(w[0]);
          if (got == null || Math.abs(got - next) > 1e-9) ctx.say("Settings B40 was written but reads back as " + JSON.stringify(w[0]) + ". Tell Claude before going on.", "bad");
          else ctx.say("Savings rate set to " + pct(1 - next) + ". The Orbit's high-water mark follows it.", "ok");
        });
      }).then(function () { return load(true); });
    }).catch(function (e) { ctx.fail(e); });
  }

  /* ---------- saving the shares (the Budgets tab, one row per category for the month) ---------- */
  function save() {
    if (!data || ctx.busy()) return;
    var d = data, v = view(d), ym = d.curYm, todayK = today(); if (!v.can) return;
    if (todayK.slice(0, 7) !== ym) { ctx.say("The month has changed since this page was read; it's reading again.", "ok"); draft = null; load(true); return; }
    var list = v.list.map(function (t, i) { return { cat: t.name, cents: v.budgets[i], was: t.budget }; });
    ctx.run(function () {
      return ctx.sheets.batchGet(["Budgets!A2:D", "Categories!A2:I"]).then(function (x) {
        var m = P.buildModel({ categories: x[1] }), now = B.habitsPlan(m, { goal: 1, rate: 0, monthly: [], budgets: x[0] || [] }, ym, todayK).cats;
        var same = now.length === list.length && list.every(function (c, i) { return now[i].name === c.cat && Math.max(0, now[i].cents || 0) === c.was; });
        if (!same) { draft = null; ctx.say("The budgets were changed on the other phone, so nothing was saved. Here are the latest.", "bad"); return null; }
        var res = B.shareOps(m, x[0] || [], list, ym, ctx.person(), todayK, "The Chartroom");
        if (res.why) { ctx.say("Not saved: " + res.why, "bad"); return null; }
        return ctx.sheets.sheetGrid().then(function (g) { return ctx.sheets.structural(R.toRequests(res.ops, g.ids, g.rows)); })
          .then(function () { return ctx.sheets.batchGet(["Budgets!A2:D"]); })
          .then(function (w) {
            var bad = R.verify(res.ops, { Budgets: w[0] || [] }); draft = null;
            if (bad.length) ctx.say("The budgets were written, but these cells don't read back as written: " + bad.join(", ") + ". Tell Claude before going on.", "bad");
            else ctx.say(mon(ym) + "'s Habits budgets now add up to " + dollars(v.pot) + ". Saved and read back.", "ok");
          });
      }).then(function () { return load(true); });
    }).catch(function (e) { ctx.fail(e); });
  }

  root.ChartroomHabits = {
    init: function (c) {
      ctx = c;
      $("h-minus").addEventListener("click", function () { step(1); });   // save less = spend more
      $("h-plus").addEventListener("click", function () { step(-1); });
      $("h-save").addEventListener("click", save);
      $("h-undo").addEventListener("click", function () { draft = null; paint(); });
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
