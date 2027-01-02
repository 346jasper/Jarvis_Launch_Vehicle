/* purser-cover-rings.js: the Cover's Round 4 part (Dec 2026), drawn into #c-rings below Reconcile's #c-recon:
   the budget rings for one month (‹ › arrows), the small line (Surprise income, To Webull), the seismograph
   (1 / 3 / 9 months) and the tithe bar. Read only: it never writes the sheet. The rules are in purser-rings.js.
   It uses the model the Cover already read (PurserCover.view().m and .st) plus one extra read of Groups A2:C,
   Settings B37 (tithe rate) and Monthly A2:V; if that read fails, the rings show grey and say so, and nothing else
   stops. For every finished month, the rings are compared with the Monthly tab and any difference is shown. */
(function (root) {
  "use strict";
  var P = root.PurserPlan, G = root.PurserRings;
  var EXTRA = ["Groups!A2:C", "Settings!B37", "Monthly!A2:V", "Statements!A2:D"];
  var BUDGETS_RANGE = "Budgets!A2:D";
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var ui = { ym: null, ring: null, months: 1, day: null };
  var extra = null, extraErr = "";

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svgEl(tag, attrs) { var e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function btn(text, cls, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }
  function today() { return P.dateKey(new Date()); }
  function dollars(c) { return P.money(Math.round(c / 100) * 100).replace(/\.00$/, ""); }   // to the nearest dollar
  function ymName(ym) { return MONTHS[+ym.slice(5, 7) - 1] + " " + ym.slice(0, 4); }
  function dayName(k) { var d = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10))); return WEEK[d.getUTCDay()] + " " + MON[+k.slice(5, 7) - 1] + " " + (+k.slice(8, 10)); }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function isDark() {   // the page's surface color decides: the theme can come from the phone or the Helm's switch
    var h = cssVar("--p-surface"); if (!/^#[0-9a-f]{6}$/i.test(h)) return false;
    return parseInt(h.substr(1, 2), 16) + parseInt(h.substr(3, 2), 16) + parseInt(h.substr(5, 2), 16) < 384;
  }
  function mix(hex, toward, a) {
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); }), t = [1, 3, 5].map(function (i) { return parseInt(toward.substr(i, 2), 16); });
    return "#" + c.map(function (v, i) { var x = Math.round(v + (t[i] - v) * a).toString(16); return x.length < 2 ? "0" + x : x; }).join("");   // hex, so it can be mixed again
  }
  // a stripe's color for its shade step 1 to 5: always toward more contrast (darker on light, lighter on dark)
  function stripeColor(hex, step, dark) {
    if (!/^#[0-9a-f]{6}$/i.test(hex || "")) hex = "#868E96";
    return dark ? mix(hex, "#ffffff", 0.12 + (step - 1) * 0.17) : mix(mix(hex, "#ffffff", 0.55), "#000000", (step - 1) * 0.2);
  }

  /* ---------- reading ---------- */
  function onRead(sheets) {
    // Round 6: the Budgets tab on its own (a missing tab means the Categories budgets, with a Sheet check line)
    var bud = sheets.batchGet([BUDGETS_RANGE], { cached: true }).then(function (b) { return b[0] || []; }, function () { return null; });
    // Dec 27: Surprises History on its own too (a missing tab only means no history in the Surprises averages)
    var hist = root.PurserBudgets ? sheets.batchGet([root.PurserBudgets.HISTORY_RANGE], { cached: true }).then(function (b) { return b[0] || []; }, function () { return null; }) : Promise.resolve(null);
    return Promise.all([sheets.batchGet(EXTRA, { cached: true }), bud, hist]).then(function (both) {
      var v = both[0];
      var groups = P.buildModel({ groups: v[0] }).groups;
      var rate = v[1] && v[1][0] && typeof v[1][0][0] === "number" ? v[1][0][0] : null;
      extra = { groups: groups, rate: rate, monthly: v[2] || [], statements: v[3] || [], budgets: both[1], history: both[2] }; extraErr = "";
    }, function (e) { extra = null; extraErr = (e && e.message) || String(e); });
  }
  // Round 6: everything a month's budgets need (PurserBudgets.monthBudgets), for the rings, The Tally and Scribe's line
  function budgetData(m) {
    var B = root.PurserBudgets; if (!B || !m) return null;
    var read = extra && extra.budgets ? B.readRows(extra.budgets, m) : { rows: [], problems: [] };
    if (extra && !extra.budgets) read.problems.push("The Budgets tab couldn't be read, so the Categories budgets are used.");
    if (B.readHistory) { var h = B.readHistory(extra && extra.history, m); m.history = h; m.full = B.fullMonths(extra && extra.statements); read.problems = read.problems.concat(h.problems); }
    return { rows: read.rows, problems: read.problems, rate: extra ? extra.rate : null, firstYm: firstMonthly(), raw: extra ? extra.budgets : null };
  }
  function monthBudgets(m, ym) {
    var d = budgetData(m); if (!d) return null;
    return root.PurserBudgets.monthBudgets(m, d.rows, ym, d.rate, d.firstYm);
  }
  // the Monthly row for a month: { ym: {L, N, O, P, Q, R, S, E, V} in cents }
  function monthlyRow(ym) {
    if (!extra) return null;
    var hit = null;
    extra.monthly.forEach(function (r) {
      if (!r || typeof r[0] !== "number" || P.serialToKey(r[0]).slice(0, 7) !== ym) return;
      var c = function (i) { return typeof r[i] === "number" ? Math.round(r[i] * 100) : 0; };
      hit = { E: c(4), L: c(11), N: c(13), O: c(14), P: c(15), Q: c(16), R: c(17), S: c(18), V: c(21) };
    });
    return hit;
  }
  // the first month on the Monthly tab ("yyyy-mm"), or null
  function firstMonthly() {
    return root.PurserBudgets.firstMonth(extra ? extra.monthly : []);
  }
  // differences between the rings and Monthly for a finished month: ["Habits: $1.00 here, $2.00 on Monthly", ...]
  function compare(mr, row) {
    if (!row) return null;
    var out = [], ring = {}; mr.rings.forEach(function (r) { ring[r.group] = r.cents; });
    [["Income (L + R)", ring.Income, row.L + row.R], ["Reoccurring (N)", ring.Reoccurring, row.N], ["Habits (O)", ring.Habits, row.O],
     ["Surprises (P)", ring.Surprises, row.P], ["Tithe net (Q)", mr.tithe.net, row.Q], ["Tithe deposited (V)", mr.tithe.deposited, row.V],
     ["J's + H's checks (L)", mr.tithe.jobs, row.L], ["Surprise income (S)", mr.extra.surpriseIncome, row.S], ["To Webull (E)", mr.extra.savings, row.E]
    ].forEach(function (x) { if (x[1] !== x[2]) out.push(x[0] + ": " + P.money(x[1] || 0) + " here, " + P.money(x[2]) + " on Monthly"); });
    return out;
  }

  /* ---------- drawing ---------- */
  function ringSvg(r, dark) {
    var S = 120, cx = 60, R = 47, W = 12, Ci = 2 * Math.PI * R, pct = r.pct;
    var s = svgEl("svg", { width: S, height: S, viewBox: "0 0 " + S + " " + S, "aria-hidden": "true" });
    s.appendChild(svgEl("circle", { cx: cx, cy: cx, r: R, fill: "none", stroke: cssVar("--p-bar-track") || "#e2e5ea", "stroke-width": W }));
    var col = r.color || "#868E96";
    if (pct != null && pct > 0) {
      var p1 = Math.min(pct, 100);
      s.appendChild(svgEl("circle", { cx: cx, cy: cx, r: R, fill: "none", stroke: col, "stroke-width": W, "stroke-linecap": pct >= 100 ? "butt" : "round",
        "stroke-dasharray": (Ci * p1 / 100) + " " + Ci, transform: "rotate(-90 " + cx + " " + cx + ")" }));
      if (pct > 100) {   // a second, darker lap inside for the part over 100% (a full lap again past 200%)
        var r2 = 37, C2 = 2 * Math.PI * r2, over = Math.min(pct - 100, 100);
        s.appendChild(svgEl("circle", { cx: cx, cy: cx, r: r2, fill: "none", stroke: mix(col, dark ? "#ffffff" : "#000000", 0.35), "stroke-width": 4,
          "stroke-linecap": "round", "stroke-dasharray": (C2 * over / 100) + " " + C2, transform: "rotate(-90 " + cx + " " + cx + ")" }));
      }
    }
    var t1 = svgEl("text", { x: cx, y: 56, "text-anchor": "middle", class: "g-rlab" }); t1.textContent = r.group; s.appendChild(t1);
    var t2 = svgEl("text", { x: cx, y: 77, "text-anchor": "middle", class: "g-rpct" }); t2.textContent = pct == null ? "–" : Math.round(pct) + "%"; s.appendChild(t2);
    return s;
  }
  function ringsCard(m, todayK, dark) {
    var card = el("section", "p-card g-card"), months = G.ringMonths(m, todayK, firstMonthly());
    if (!ui.ym || months.indexOf(ui.ym) < 0) ui.ym = months[months.length - 1];
    var i = months.indexOf(ui.ym), cur = ui.ym === todayK.slice(0, 7);
    var nav = el("div", "g-mon");
    var prev = btn("‹", "g-arrow", function () { ui.ym = months[i - 1]; ui.ring = null; paint(); }); prev.disabled = i <= 0; prev.setAttribute("aria-label", "Month before");
    var next = btn("›", "g-arrow", function () { ui.ym = months[i + 1]; ui.ring = null; paint(); }); next.disabled = i >= months.length - 1; next.setAttribute("aria-label", "Month after");
    var mid = el("div", "g-mtitle"); mid.appendChild(el("b", null, ymName(ui.ym)));
    mid.appendChild(el("span", "p-hint", cur ? "This month so far" : "Finished month"));
    nav.appendChild(prev); nav.appendChild(mid); nav.appendChild(next); card.appendChild(nav);
    var mr = G.monthRings(m, ui.ym, extra ? extra.rate : null, monthBudgets(m, ui.ym));
    if (!extra) card.appendChild(el("p", "p-check", "Couldn't read the Groups, Settings B37 or Monthly tab (" + extraErr + "), so the rings are grey and the tithe bar has no target."));
    var bd = extra ? budgetData(m) : null;
    if (bd && bd.problems.length) card.appendChild(el("p", "p-check", "Sheet check: " + bd.problems.join(" ")));
    var grid = el("div", "g-rings");
    mr.rings.forEach(function (r) {
      var b = el("button", "g-ring" + (ui.ring === r.group ? " on" : "")); b.type = "button";
      b.setAttribute("aria-expanded", ui.ring === r.group ? "true" : "false");
      b.appendChild(ringSvg(r, dark));
      b.appendChild(el("span", "g-ramt num", dollars(r.cents) + (r.budget > 0 ? " of " + dollars(r.budget) : "")));
      b.addEventListener("click", function () { ui.ring = ui.ring === r.group ? null : r.group; paint(); });
      grid.appendChild(b);
    });
    card.appendChild(grid);
    var open = mr.rings.filter(function (r) { return r.group === ui.ring; })[0];
    if (open) {
      var list = el("div", "g-cats");
      list.appendChild(el("p", "p-hint", open.group + " in " + MONTHS[+ui.ym.slice(5, 7) - 1] + " · tap the ring again to close"));
      open.cats.forEach(function (c) {
        if (!c.cents && !c.budget && !c.carry) return;
        var row = el("div", "g-cat"), pct = c.budget ? c.cents / c.budget * 100 : null;
        row.appendChild(el("span", null, c.name));
        row.appendChild(el("span", "num", P.money(c.cents) + (c.budget ? " of " + P.money(c.budget) : c.carry != null ? " of " + P.money(c.avail) : "")));
        if (c.carry != null && c.avail <= 0) pct = c.cents > 0 ? 101 : null;   // nothing left to spend: past it at once
        var bar = el("div", "g-bar"), fill = el("i");
        fill.style.width = (pct == null ? 0 : Math.max(0, Math.min(pct, 100))) + "%";
        fill.style.background = pct != null && pct > 100 && open.group !== "Income" ? "var(--p-bar-over)" : (open.color || "var(--p-bar-fill)");
        bar.appendChild(fill); row.appendChild(bar); list.appendChild(row);
        if (c.carry) list.appendChild(el("p", "p-hint", "Includes " + P.money(c.base) + " for this month; " + root.PurserBudgets.carryShort(c.carry)));
      });
      card.appendChild(list);
    }
    var bits = [];
    if (mr.extra.surpriseIncome) bits.push(["Surprise income", mr.extra.surpriseIncome]);
    if (mr.extra.savings) bits.push(["To Webull", mr.extra.savings]);
    if (bits.length) {
      var line = el("div", "g-small");
      bits.forEach(function (b, k) { if (k) line.appendChild(document.createTextNode(" · ")); line.appendChild(document.createTextNode(b[0] + " ")); line.appendChild(el("span", "num", P.money(b[1]))); });
      card.appendChild(line);
    }
    if (!cur) {
      var diff = compare(mr, monthlyRow(ui.ym));
      if (diff && diff.length) card.appendChild(el("p", "p-check", "Sheet check: these don't match the Monthly tab for " + ymName(ui.ym) + ": " + diff.join("; ") + ". Tell Claude."));
    }
    return { card: card, mr: mr };
  }
  function seismoCard(m, st, todayK, dark) {
    var card = el("section", "p-card g-card"), head = el("div", "g-shead");
    head.appendChild(el("h2", null, "Seismograph"));
    var seg = el("div", "g-seg");
    [1, 3, 9].forEach(function (n) {
      var b = btn(n + " mo", ui.months === n ? "on" : "", function () { ui.months = n; ui.day = null; paint(); });
      b.setAttribute("aria-pressed", ui.months === n ? "true" : "false"); seg.appendChild(b);
    });
    head.appendChild(seg); card.appendChild(head);
    var sz = G.seismo(m, st, todayK, ui.months), N = sz.days.length, LH = 40;
    var box = el("div", "g-seis"), labels = el("div", "g-slabs"), plot = el("div", "g-splot");
    var svg = svgEl("svg", { viewBox: "0 0 " + N + " " + (LH * sz.cards.length), preserveAspectRatio: "none", height: LH * sz.cards.length, width: "100%", role: "img",
      "aria-label": "Seismograph, " + ui.months + " month" + (ui.months > 1 ? "s" : "") + ", one line per card" });
    var ghostCol = cssVar("--p-seis-ghost"), halo = cssVar("--p-seis-halo");
    // Dec 6: the statement / typed-only backgrounds are an HTML layer under the SVG (runs of days, in % of the width), so the
    // typed-only stripes keep their 45 degrees however the SVG is stretched (teal = on a statement, amber stripes = typed only)
    var bg = el("div", "g-sbg"); bg.style.height = (LH * sz.cards.length) + "px";
    sz.cards.forEach(function (c, i) {
      var y = i * LH + LH / 2, half = (LH - 6) / 2;
      var chip = el("span", "l-chip", c.short); chip.title = c.account;
      if (c.color) { chip.style.setProperty("--c", c.color); chip.style.setProperty("--ci", P.inkOn(c.color)); }
      var lab = el("div", "g-slab"); lab.style.height = LH + "px"; lab.appendChild(chip); labels.appendChild(lab);
      var run = null;
      c.days.concat([{ future: true }]).forEach(function (d, j) {
        var kind = d.future ? null : d.statement ? "stmt" : "man";
        if (run && run.kind === kind) { run.n++; return; }
        if (run) {
          var r = el("div", "g-run " + run.kind); r.setAttribute("data-days", run.n);
          r.style.left = (run.j / N * 100) + "%"; r.style.width = (run.n / N * 100) + "%"; r.style.top = (i * LH + 2) + "px"; r.style.height = (LH - 4) + "px";
          bg.appendChild(r);
        }
        run = kind ? { kind: kind, j: j, n: 1 } : null;
      });
      c.days.forEach(function (d, j) {
        if (d.ghost == null || !d.ghost) return;
        var h = G.height(d.ghost) * half;
        svg.appendChild(svgEl("rect", { x: j + 0.08, y: y - h, width: 0.84, height: 2 * h, fill: ghostCol }));
      });
      // the line in the card's color; on the dark theme a very dark card (Amzn) is lifted a little so its line shows
      var lineCol = c.color || "#868E96"; if (dark && P.inkOn(lineCol) === "#ffffff" && parseInt(lineCol.substr(1, 2), 16) + parseInt(lineCol.substr(3, 2), 16) + parseInt(lineCol.substr(5, 2), 16) < 200) lineCol = mix(lineCol, "#ffffff", 0.3);
      // Dec 6 (Jensen): a dark card line also gets a light edge on the dark theme (--p-seis-halo; transparent on light)
      if (dark && lineCol !== (c.color || "#868E96")) svg.appendChild(svgEl("line", { x1: 0, x2: N, y1: y, y2: y, stroke: halo, "stroke-width": 3.5, "vector-effect": "non-scaling-stroke" }));
      svg.appendChild(svgEl("line", { x1: 0, x2: N, y1: y, y2: y, stroke: lineCol, "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }));
      c.days.forEach(function (d, j) {
        if (!d.n || d.future) return;
        var h = Math.max(G.height(d.cents) * half, 1.5), sel = ui.day && ui.day.account === c.account && ui.day.k === d.k;
        var a = { x: j + 0.1, y: y - h, width: 0.8, height: 2 * h, fill: stripeColor(c.color, G.shade(d.n), dark) };
        if (sel) { a.stroke = cssVar("--p-pick"); a["stroke-width"] = 2; a["vector-effect"] = "non-scaling-stroke"; }
        svg.appendChild(svgEl("rect", a));
      });
    });
    // month starts as dashed lines
    sz.days.forEach(function (k, j) { if (j && k.slice(8) === "01") svg.appendChild(svgEl("line", { x1: j, x2: j, y1: 0, y2: LH * sz.cards.length, stroke: cssVar("--p-line"), "stroke-dasharray": "2 3", "vector-effect": "non-scaling-stroke" })); });
    svg.addEventListener("click", function (ev) {
      var r = svg.getBoundingClientRect(), j = Math.floor((ev.clientX - r.left) / r.width * N), i = Math.floor((ev.clientY - r.top) / LH);
      var c = sz.cards[i], d = c && c.days[j];
      if (!d || d.future) return;
      ui.day = ui.day && ui.day.account === c.account && ui.day.k === d.k ? null : { account: c.account, k: d.k }; paint();
    });
    plot.appendChild(bg); plot.appendChild(svg);
    var ticks = el("div", "g-ticks");
    sz.days.forEach(function (k, j) {
      var d = +k.slice(8), show = ui.months === 1 ? (d === 1 || d === 15 || d === sz.days.length) : d === 1;
      if (!show) return;
      var t = el("span", null, ui.months === 1 ? (d === 1 ? MON[+k.slice(5, 7) - 1] + " 1" : String(d)) : MON[+k.slice(5, 7) - 1]);
      t.style.left = (j / N * 100) + "%"; ticks.appendChild(t);
    });
    plot.appendChild(ticks);
    box.appendChild(labels); box.appendChild(plot); card.appendChild(box);
    if (ui.day) {
      var c = sz.cards.filter(function (x) { return x.account === ui.day.account; })[0], d = c && c.days.filter(function (x) { return x.k === ui.day.k; })[0];
      if (d) {
        // the stripes are thin, so ‹ › step the picked day one day at a time on the same card (never past today)
        var j = sz.days.indexOf(d.k), row = el("div", "g-tiprow");
        var back = btn("‹", "g-arrow", function () { ui.day = { account: c.account, k: sz.days[j - 1] }; paint(); });
        back.disabled = j <= 0; back.setAttribute("aria-label", "Day before");
        var fwd = btn("›", "g-arrow", function () { ui.day = { account: c.account, k: sz.days[j + 1] }; paint(); });
        fwd.disabled = j >= sz.days.length - 1 || sz.days[j + 1] > todayK; fwd.setAttribute("aria-label", "Day after");
        var tip = el("div", "g-tip"); tip.appendChild(el("b", null, dayName(d.k) + " · " + c.short));
        tip.appendChild(document.createTextNode(" · " + (d.n ? P.money(d.cents) + " · " + d.n + " entr" + (d.n === 1 ? "y" : "ies") : "no spending") +
          " · " + (d.statement ? "on a statement" : "typed only") + (d.ghost != null ? " · average month " + P.money(d.ghost) : "")));
        row.appendChild(back); row.appendChild(tip); row.appendChild(fwd);
        card.appendChild(row);
      }
    }
    if (!ui.day) card.appendChild(el("p", "p-hint", "Tap a day for its details; ‹ › then step day by day."));
    var leg = el("div", "g-legend");
    [["stmt", "on a statement"], ["man", "typed only (waiting for a statement)"], ["--p-seis-ghost", "ghost (average month)"]].forEach(function (x) {
      var s = el("span"), sw = el("i", "g-sw" + (x[0].charAt(0) === "-" ? "" : " " + x[0]));
      if (x[0].charAt(0) === "-") sw.style.background = "var(" + x[0] + ")";
      s.appendChild(sw); s.appendChild(document.createTextNode(x[1])); leg.appendChild(s);
    });
    leg.appendChild(el("span", null, "darker = more entries"));
    card.appendChild(leg);
    var noGhost = sz.cards.filter(function (c) { return c.ghostMonths.length < G.GHOST_MIN; }).map(function (c) { return c.short; });
    if (noGhost.length) card.appendChild(el("p", "p-hint", "No ghost yet: " + noGhost.join(", ") + " (needs " + G.GHOST_MIN + " months fully on statements)."));
    return card;
  }
  function titheCard(mr) {
    var t = mr.tithe, card = el("section", "p-card g-card g-tithe");
    var h = el("div", "g-shead"); h.appendChild(el("h2", null, "Tithe · " + MONTHS[+mr.ym.slice(5, 7) - 1]));
    h.appendChild(el("span", "g-tpct num", t.pct == null ? "–" : Math.round(t.pct) + "%")); card.appendChild(h);
    var bar = el("div", "g-tbar"), fill = el("i");
    fill.style.width = (t.pct == null ? 0 : Math.min(t.pct, 100)) + "%"; fill.style.background = t.color || "var(--p-bar-fill)";
    bar.appendChild(fill);
    if (t.pct != null && t.pct > 100) { var o = el("b"); o.style.width = Math.min(t.pct - 100, 100) + "%"; o.style.background = mix(t.color || "#7048E8", isDark() ? "#ffffff" : "#000000", 0.35); bar.appendChild(o); }
    card.appendChild(bar);
    var line = el("div", "g-cat");
    line.appendChild(el("span", null, "Deposited"));
    line.appendChild(el("span", "num", P.money(t.deposited) + (t.quota != null ? " of " + P.money(t.quota) : "")));
    card.appendChild(line);
    card.appendChild(el("p", "p-hint", t.quota != null ? Math.round(t.rate * 100) + "% of J's and H's checks (" + P.money(t.jobs) + "). Net after paybacks: " + P.money(t.net) + "."
      : "No tithe rate in Settings B37, so there's no target."));
    // Round 5: loans from savings (Chase Savings rows marked Transfer), all time: owed from the moment a loan is marked
    // until its payback is marked; the Crow's Nest adds the same figure to "Tithe still to deposit" (Jensen, Dec 2)
    var v = root.PurserCover && root.PurserCover.view();
    if (root.PurserQueue && v) {
      var owed = root.PurserQueue.owed(v.m), ol = el("div", "g-cat q-owed" + (owed > 0 ? " bad" : ""));
      ol.appendChild(el("span", null, owed >= 0 ? "Borrowed from savings, not paid back" : "Loan paybacks over loans out"));
      ol.appendChild(el("span", "num", P.money(Math.abs(owed)))); card.appendChild(ol);
    }
    return card;
  }
  function paint() {
    var box = $("c-rings"); if (!box) return;
    var v = root.PurserCover && root.PurserCover.view();
    box.innerHTML = "";
    if (!v) return;
    var m = v.m; m.groups = extra ? extra.groups : [];
    var dark = isDark(), todayK = today(), r = ringsCard(m, todayK, dark);
    box.appendChild(r.card);
    box.appendChild(seismoCard(m, v.st, todayK, dark));
    var last = root.PurserCover.lastCard(); if (last) box.appendChild(last);   // Reconcile's "Last statement" card (moved here, Dec 1)
    box.appendChild(titheCard(r.mr));
  }

  root.PurserCoverRings = { RANGES: EXTRA.concat([BUDGETS_RANGE]).concat(root.PurserBudgets ? [root.PurserBudgets.HISTORY_RANGE] : []), onRead: onRead, paint: paint, groups: function () { return extra ? extra.groups : []; }, ui: function () { return ui; }, compare: compare, monthlyRow: monthlyRow,
    budgetData: budgetData, monthBudgets: monthBudgets, firstMonthly: firstMonthly,
    // Scribe's "of $…" line (Round 6): a category's budget for a month, or undefined when nothing has been read yet
    budgetFor: function (m, cat, ym) { var b = extra ? monthBudgets(m, ym) : null; if (!b) return undefined; var x = b.cat[String(cat).toLowerCase()]; return x ? x.cents : null; } };
})(this);
