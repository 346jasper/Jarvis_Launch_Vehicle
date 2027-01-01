/* purser-rings.js: the Cover's Round 4 rules (Dec 2026), as pure functions (no network, no page), node-testable.
   Rings: one month's spending by group against the Categories budgets, worked out from the Ledger with the same rules
   as the Monthly tab's SUMIFS (so every finished month agrees with Monthly to the cent):
     Expense ring for a group = Monthly N / O / P: rows whose category's Kind is Expense and Group is that group.
     Income ring = Monthly L + R: categories WET Design, Haley's Job and Passive.
     Tithe bar = Monthly V (Chase Savings (tithe) rows with a positive amount, Override not Transfer) against
       Settings B37 x Monthly L (the tithe rate times J's and H's checks); Monthly Q (net tithe) is shown with it.
     Small line = Monthly S (Surprise income) and E (Savings: to Webull).
   Seismograph: per card, per day, the money out on spending rows (Reoccurring, Habits, Surprises; Tithe, transfers,
   paychecks and refunds left out), the background from the Statements tab, and the ghost (the card's average month). */
(function (root) {
  "use strict";
  var P = root.PurserPlan || (typeof require !== "undefined" ? require("./purser-plan.js") : null);
  var C = P.COL;
  // category and vendor names the Monthly formulas use (Spec: Monthly L, R, S, V); kept in one place
  var JOBS = ["WET Design", "Haley's Job"], PASSIVE = "Passive", SURPRISE_INCOME = "Surprise income";
  var TITHE_VENDOR = "Chase Savings (tithe)";
  var RING_GROUPS = ["Income", "Reoccurring", "Habits", "Surprises"];      // shown as rings, in Groups C order
  var SPEND_GROUPS = ["Reoccurring", "Habits", "Surprises"];               // the seismograph's spending
  var FULL_CENTS = 200000;    // a stripe is full height at about $2,000
  var GHOST_MIN = 3;          // fully covered months needed in the last 12 for a ghost

  function lc(s) { return String(s == null ? "" : s).toLowerCase(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymOf(k) { return k.slice(0, 7); }
  function addMonths(ym, n) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + "-" + pad(m + 1); }
  function daysIn(ym) { return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); }
  function dayKeys(fromYm, toYm) {
    var out = [];
    for (var ym = fromYm; ym <= toYm; ym = addMonths(ym, 1)) for (var d = 1; d <= daysIn(ym); d++) out.push(ym + "-" + pad(d));
    return out;
  }
  // one Ledger row as these rules see it (category as the sheet's G, then H and I from Categories, both case-insensitive)
  function rowInfo(m, r) {
    if (typeof r[C.date] !== "number") return null;
    var cents = P.toCents(r[C.amount]); if (cents == null) return null;
    var cat = P.rowCat(m, r), c = m.cmap[lc(cat)];
    return { k: P.serialToKey(r[C.date]), cents: cents, cat: c ? c.name : cat, kind: c ? c.kind : "", group: c ? P.normGroup(c.group) : "",
      account: P.clean(r[C.account]), vendor: P.clean(r[C.vendor]), override: P.clean(r[C.override]) };
  }

  /* ---------- rings ---------- */
  // the months the arrows step through: the first month with a Ledger row up to this month, but never before
  // firstYm (the first Monthly row, Aug 2026: the Ledger holds only part of July; Jensen, Dec 1)
  function ringMonths(m, todayK, firstYm) {
    var first = ymOf(todayK);
    m.rows.forEach(function (r) { if (typeof r[C.date] === "number") { var y = P.serialToKey(r[C.date]).slice(0, 7); if (y < first) first = y; } });
    if (firstYm && first < firstYm) first = firstYm < ymOf(todayK) ? firstYm : ymOf(todayK);
    var out = []; for (var ym = first; ym <= ymOf(todayK); ym = addMonths(ym, 1)) out.push(ym);
    return out;
  }
  function catBudget(c, bud) { if (!bud) return c.budget; var b = bud.cat[lc(c.name)]; return b ? b.cents : null; }
  function budgetOf(m, cats, bud) { return cats.reduce(function (s, c) { var b = catBudget(c, bud); return s + (b > 0 ? b : 0); }, 0); }
  // everything the rings card shows for one month (ym = "yyyy-mm"); titheRate = Settings B37 (a number such as 0.1, or null);
  // bud = PurserBudgets.monthBudgets(...) for that month (Round 6: that month's budgets); without it, the Categories budgets
  function monthRings(m, ym, titheRate, bud) {
    var byGroup = {}, byCat = {}, income = 0, jobs = 0, surprise = 0, savings = 0, deposited = 0, titheNet = 0;
    var jobsL = JOBS.map(lc), incomeL = jobsL.concat([lc(PASSIVE)]);
    m.rows.forEach(function (r) {
      var x = rowInfo(m, r); if (!x || ymOf(x.k) !== ym) return;
      var cl = lc(x.cat);
      if (x.kind === "Expense") {
        byGroup[x.group] = (byGroup[x.group] || 0) + x.cents;
        byCat[cl] = (byCat[cl] || 0) + x.cents;
        if (x.group === "Tithe") titheNet += x.cents;
      }
      if (incomeL.indexOf(cl) >= 0) income += x.cents;
      if (jobsL.indexOf(cl) >= 0) jobs += x.cents;
      if (cl === lc(SURPRISE_INCOME)) surprise += x.cents;
      if (x.kind === "Savings") savings += x.cents;
      if (lc(x.vendor) === lc(TITHE_VENDOR) && x.cents > 0 && lc(x.override) !== "transfer") deposited += x.cents;
    });
    var order = (m.groups || []).map(function (g) { return P.normGroup(g.name); });
    var rings = RING_GROUPS.slice().sort(function (a, b) {
      var ia = order.indexOf(a), ib = order.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    }).map(function (g) {
      var cats, spent;
      if (g === "Income") {
        cats = m.cats.filter(function (c) { return incomeL.indexOf(lc(c.name)) >= 0; });
        spent = income;
      } else {
        cats = m.cats.filter(function (c) { return c.kind === "Expense" && P.normGroup(c.group) === g; });
        spent = byGroup[g] || 0;
      }
      var budget = budgetOf(m, cats, bud);
      return { group: g, color: P.groupColor(m, g), cents: spent, budget: budget, pct: budget > 0 ? spent / budget * 100 : null,
        cats: cats.map(function (c) {
          var s = g === "Income" ? catSum(m, ym, c.name) : (byCat[lc(c.name)] || 0);
          var cb = catBudget(c, bud);
          var bb = bud ? bud.cat[lc(c.name)] : null, out = { name: c.name, cents: s, budget: cb > 0 ? cb : null };
          if (bb && bb.carry != null) { out.base = bb.base; out.carry = bb.carry; out.avail = cb; }   // rolls over (Dec 31)
          return out;
        }) };
    });
    var quota = typeof titheRate === "number" && isFinite(titheRate) ? Math.round(jobs * titheRate) : null;
    return { ym: ym, rings: rings,
      tithe: { deposited: deposited, quota: quota, rate: titheRate, net: titheNet, jobs: jobs, color: P.groupColor(m, "Tithe"),
        pct: quota > 0 ? deposited / quota * 100 : null },
      extra: { surpriseIncome: surprise, savings: savings } };
  }
  function catSum(m, ym, name) {
    var s = 0; m.rows.forEach(function (r) { var x = rowInfo(m, r); if (x && ymOf(x.k) === ym && lc(x.cat) === lc(name)) s += x.cents; });
    return s;
  }
  // the sorting-queue counts for the Inbox heading: Unassigned rows, and tithe paybacks (Tithe rows with a minus) not yet reviewed
  function queueCounts(m) {
    var unassigned = 0, paybacks = 0;
    m.rows.forEach(function (r) {
      var cat = P.rowCat(m, r);
      if (cat === "Unassigned") unassigned++;
      var c = m.cmap[lc(cat)], cents = P.toCents(r[C.amount]);
      if (c && P.normGroup(c.group) === "Tithe" && cents != null && cents < 0) paybacks++;
    });
    return { unassigned: unassigned, paybacks: paybacks };
  }

  /* ---------- seismograph ---------- */
  // statements: [{account, fromK, toK}] (PurserReconcile.readStatements)
  function covered(statements, account, k) {
    return statements.some(function (s) { return s.account === account && s.fromK && s.toK && k >= s.fromK && k <= s.toK; });
  }
  // months: 1, 3 or 9 (this month and the months before it). Every day of those months, future days marked.
  function seismo(m, statements, todayK, months) {
    var toYm = ymOf(todayK), fromYm = addMonths(toYm, -(months - 1)), days = dayKeys(fromYm, toYm);
    var ghostFrom = addMonths(toYm, -12), spend = {};   // spend[account][dateKey] = {cents, n}
    m.rows.forEach(function (r) {
      var x = rowInfo(m, r);
      if (!x || x.kind !== "Expense" || SPEND_GROUPS.indexOf(x.group) < 0 || x.cents <= 0) return;
      if (x.k < ghostFrom + "-01" && x.k < fromYm + "-01") return;
      var a = spend[x.account] || (spend[x.account] = {}), d = a[x.k] || (a[x.k] = { cents: 0, n: 0 });
      d.cents += x.cents; d.n++;
    });
    var cards = m.accounts.map(function (acct) {
      var mine = spend[acct.name] || {};
      // the ghost: the last 12 finished months that the Statements tab covers every day of
      var full = [];
      for (var ym = ghostFrom; ym < toYm; ym = addMonths(ym, 1)) {
        var all = true; for (var d = 1; d <= daysIn(ym) && all; d++) all = covered(statements, acct.name, ym + "-" + pad(d));
        if (all) full.push(ym);
      }
      var ghost = null;
      if (full.length >= GHOST_MIN) {
        ghost = [];
        for (var dm = 1; dm <= 31; dm++) {
          var have = full.filter(function (y) { return daysIn(y) >= dm; });
          ghost[dm] = have.length ? Math.round(have.reduce(function (s, y) { var v = mine[y + "-" + pad(dm)]; return s + (v ? v.cents : 0); }, 0) / have.length) : 0;
        }
      }
      return { account: acct.name, short: P.shortOf(m, acct.name), color: acct.color, ghostMonths: full,
        days: days.map(function (k) {
          var v = mine[k];
          return { k: k, cents: v ? v.cents : 0, n: v ? v.n : 0, statement: covered(statements, acct.name, k), future: k > todayK,
            ghost: ghost ? ghost[+k.slice(8)] : null };
        }) };
    });
    return { months: months, fromYm: fromYm, toYm: toYm, days: days, cards: cards };
  }
  // stripe height 0 to 1: log(1 + $), full at about $2,000
  function height(cents) { return cents > 0 ? Math.min(1, Math.log(1 + cents / 100) / Math.log(1 + FULL_CENTS / 100)) : 0; }
  // the shade step 1 to 5 for an entry count (5 and more = 5); 0 for no entries
  function shade(n) { return n > 0 ? Math.min(n, 5) : 0; }

  var api = { JOBS: JOBS, PASSIVE: PASSIVE, SURPRISE_INCOME: SURPRISE_INCOME, TITHE_VENDOR: TITHE_VENDOR, RING_GROUPS: RING_GROUPS,
    SPEND_GROUPS: SPEND_GROUPS, FULL_CENTS: FULL_CENTS, GHOST_MIN: GHOST_MIN,
    addMonths: addMonths, daysIn: daysIn, dayKeys: dayKeys, ringMonths: ringMonths, monthRings: monthRings, queueCounts: queueCounts,
    covered: covered, seismo: seismo, height: height, shade: shade };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserRings = api;
})(this);
