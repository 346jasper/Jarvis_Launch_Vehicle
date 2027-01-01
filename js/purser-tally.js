/* purser-tally.js: The Tally's rules (Round 6, Dec 2026), as pure functions, node-testable. The Tally is the old
   "H & J Savings" sheet on Scribe: one column per category, every number of the month in its column.
   Columns (Spec, The Tally): Categories order inside each group, groups in Groups C order (Income, Reoccurring, Habits,
   Surprises); Income holds the Income-kind categories with Tithe inside it as negative income, right after Passive;
   Transfer and Savings (To Webull) are left out. A number shows as the Ledger has it, except Tithe, which shows turned
   round (money put into savings is minus income, a payback from savings plus). So for a month:
     Income total = Monthly B - Q, Reoccurring / Habits / Surprises = Monthly N / O / P, NET = Monthly D.
   Marks: shaded = typed by one of us and matched by the bank (M Reconciled); outlined = typed, and a Reconcile card says the
   bank disagrees (a different amount, or not on the statement); bold = typed, waiting for the statement; faded = from a
   statement, nobody typed it (at the bottom of its column). Budgets come from PurserBudgets.monthBudgets. Amounts in cents. */
(function (root) {
  "use strict";
  var P = root.PurserPlan || (typeof require !== "undefined" ? require("./purser-plan.js") : null);
  var B = root.PurserBudgets || (typeof require !== "undefined" ? require("./purser-budgets.js") : null);
  var C = P.COL;
  var GROUPS = ["Income", "Reoccurring", "Habits", "Surprises", "Attention needed"];   // Attention needed: Unassigned + Work expense (Dec 20)
  var SPEND = ["Reoccurring", "Habits", "Surprises", "Attention needed"];               // every Expense group but Tithe: = Monthly's Expenses
  var JOBS = B.JOBS, PASSIVE = "Passive", SURPRISE_INCOME = "Surprise income";

  function lc(s) { return String(s == null ? "" : s).toLowerCase(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function pct(a, b) { return b > 0 ? a / b * 100 : null; }

  // the months the picker offers, oldest first: at least this month and the 2 before, and back to the oldest month on the
  // Ledger (Jensen, Dec 9: re-importing from July, he wants to watch July fill in). m is optional.
  function months(todayK, m) {
    var ym = todayK.slice(0, 7), first = B.addMonths(ym, -2);
    if (m) m.rows.forEach(function (r) { if (typeof r[P.COL.date] === "number") { var k = P.serialToKey(r[P.COL.date]).slice(0, 7); if (k < first) first = k; } });
    var out = []; for (var y = first; y <= ym; y = B.addMonths(y, 1)) out.push(y);
    return out;
  }

  // the columns: [{group, color, cats: [category objects]}]
  function columns(m) {
    var order = (m.groups || []).map(function (g) { return P.normGroup(g.name); });
    var gs = GROUPS.slice().sort(function (a, b) { var ia = order.indexOf(a), ib = order.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    return gs.map(function (g) {
      var cats;
      if (g === "Income") {
        var inc = m.cats.filter(function (c) { return c.kind === "Income"; }), tithe = m.cats.filter(function (c) { return P.normGroup(c.group) === "Tithe"; });
        var at = inc.map(function (c) { return lc(c.name); }).indexOf(lc(PASSIVE));
        cats = at >= 0 ? inc.slice(0, at + 1).concat(tithe, inc.slice(at + 1)) : inc.concat(tithe);
      } else cats = m.cats.filter(function (c) { return c.kind === "Expense" && P.normGroup(c.group) === g; });
      return { group: g, color: P.groupColor(m, g), cats: cats };
    }).filter(function (x) { return x.cats.length || x.group !== "Attention needed"; });   // a sheet without the group: no empty block
  }
  function isTithe(c) { return P.normGroup(c.group) === "Tithe"; }

  // a row's content key, so the same row is recognised in the next read even if rows above it moved
  // (a Reimbursements check-off line in Notes is left out, so checking one off doesn't mark the number as new)
  function rowKey(r) { return [r[C.date], P.clean(r[C.vendor]), r[C.amount], P.clean(r[C.account]), P.clean(r[C.override]), P.clean(r[C.source]), P.clean(r[C.note]).replace(/(?:\s*\|)?\s*Paid back \d{4}-\d{2}-\d{2} \([^)]*\)\.?/, "")].join("|"); }
  // every row's key in a read (duplicates numbered), for "new since the last read"
  function keys(m) {
    var seen = {}, out = {};
    m.rows.forEach(function (r) { var k = rowKey(r); seen[k] = (seen[k] || 0) + 1; out[k + "#" + seen[k]] = r._row; });
    return out;
  }
  // rows in `now` that weren't in `before` → {key: true} (content keys, so a row moved by a delete above keeps its mark);
  // nothing is new on the first read
  function fresh(before, now) {
    var out = {}; if (!before) return out;
    Object.keys(now).forEach(function (k) { if (!(k in before)) out[k] = true; });
    return out;
  }

  // each card's last typed date (any month): {account: "yyyy-mm-dd" | null}, in Accounts order
  function entered(m) {
    return m.accounts.map(function (a) {
      var last = null;
      m.rows.forEach(function (r) {
        if (P.clean(r[C.account]) !== a.name || !P.whoOf(r) || typeof r[C.date] !== "number") return;
        var k = P.serialToKey(r[C.date]); if (!last || k > last) last = k;
      });
      return { account: a.name, short: P.shortOf(m, a.name), color: a.color, last: last };
    });
  }

  // how the bank sees a row. disagree = {sheetRow: {bank cents} | {never: true}} from the Cover's Reconcile cards
  function markOf(r, disagree) {
    if (!P.whoOf(r)) return "faded";
    if (P.clean(r[C.recon])) return "agree";
    if (disagree && disagree[r._row]) return "disagree";
    return "waiting";
  }
  // the Cover's view → {sheetRow: {bankCents} or {never: true}}
  function disagreements(view) {
    var out = {}; if (!view) return out;
    (view.amt || []).forEach(function (x) { if (x.row) out[x.row._row] = { bankCents: x.bank ? x.bank.cents : null, bankDate: x.bank ? x.bank.dateK : null }; });
    (view.never || []).forEach(function (x) { if (x.row) out[x.row._row] = { never: true }; });
    return out;
  }

  // one month of The Tally. o = {bud: PurserBudgets.monthBudgets(...), disagree, newKeys: fresh(...)}
  function month(m, ym, o) {
    o = o || {};
    var isNew = {};
    if (o.newKeys) { var ks = keys(m); Object.keys(ks).forEach(function (k) { if (o.newKeys[k]) isNew[ks[k]] = true; }); }
    var bud = o.bud || null, cols = columns(m), byCat = {};
    cols.forEach(function (g) { g.cats.forEach(function (c) { byCat[lc(c.name)] = []; }); });
    m.rows.forEach(function (r) {
      if (typeof r[C.date] !== "number") return;
      var k = P.serialToKey(r[C.date]); if (k.slice(0, 7) !== ym) return;
      var cents = P.toCents(r[C.amount]); if (cents == null) return;
      var c = m.cmap[lc(P.rowCat(m, r))]; if (!c || !byCat[lc(c.name)]) return;
      var who = P.whoOf(r), mark = markOf(r, o.disagree);
      byCat[lc(c.name)].push({ cents: isTithe(c) ? -cents : cents, mark: mark, isNew: !!isNew[r._row], row: r._row, k: k,
        vendor: P.clean(r[C.vendor]), account: P.clean(r[C.account]), who: who, note: P.clean(r[C.note]), cat: c.name,
        bank: o.disagree && o.disagree[r._row] ? o.disagree[r._row] : null });
    });
    var groups = cols.map(function (g) {
      // an ended category (Categories F) has no column from that month on, unless something is filed there
      var cs = g.cats.filter(function (c) { return !P.ended(c, ym) || byCat[lc(c.name)].length; }).map(function (c) {
        var list = byCat[lc(c.name)].slice().sort(function (a, b) {
          var fa = a.mark === "faded", fb = b.mark === "faded";
          return (fa - fb) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) || (a.row - b.row);
        });
        var total = list.reduce(function (t, e) { return t + e.cents; }, 0);
        var bb = bud ? bud.cat[lc(c.name)] : null, how = bb ? bb.how : B.howOf(c, ym);
        var budget = bb ? bb.cents : (c.budget > 0 ? c.budget : null);
        if (budget != null && isTithe(c)) budget = -budget;   // shown as income: minus
        var left = budget != null ? budget - total : null;
        return { name: c.name, how: how, kind: c.kind, tithe: isTithe(c), entries: list, count: list.length, total: total, budget: budget, left: left,
          pct: budget && !(budget < 0 && !isTithe(c)) ? total / budget * 100 : null, over: c.kind === "Expense" && !isTithe(c) && (budget > 0 || (bb && bb.carry != null)) && total > budget,
          base: bb && bb.carry != null ? bb.base : null, carry: bb && bb.carry != null ? bb.carry : null, since: bb ? bb.since : null,
          months: bb ? bb.months : null, from: bb ? bb.from : null, to: bb ? bb.to : null };
      });
      var total = cs.reduce(function (t, x) { return t + x.total; }, 0), budget;
      if (g.group === "Income") budget = bud ? bud.income : cs.reduce(function (t, x) { return t + (x.budget || 0); }, 0);
      else budget = cs.reduce(function (t, x) { return t + (x.budget > 0 ? x.budget : 0); }, 0);
      return { group: g.group, color: g.color, cols: cs, total: total, budget: budget };
    });
    var G = {}; groups.forEach(function (g) { G[g.group] = g; });
    var jobs = 0, jobsBudget = 0;
    if (G.Income) G.Income.cols.forEach(function (x) { if (JOBS.map(lc).indexOf(lc(x.name)) >= 0) { jobs += x.total; jobsBudget += x.budget || 0; } });
    groups.forEach(function (g) {
      g.pct = g.group === "Income" ? pct(jobs, jobsBudget) : pct(g.total, g.budget);
      g.left = g.budget - g.total;
    });
    var inc = G.Income || { total: 0, budget: 0 }, spend = 0, spendBudget = 0;
    SPEND.forEach(function (n) { if (G[n]) { spend += G[n].total; spendBudget += G[n].budget; } });
    var net = { total: inc.total - spend, budget: inc.budget - spendBudget };
    net.ahead = net.total - net.budget;
    return { ym: ym, groups: groups, jobs: jobs, jobsBudget: jobsBudget, net: net, rows: Math.max.apply(null, [0].concat(groups.map(function (g) { return Math.max.apply(null, [0].concat(g.cols.map(function (x) { return x.count; }))); }))) };
  }
  // a column's total by name (for the Monthly check and tests)
  function colTotal(t, name) {
    var hit = 0; t.groups.forEach(function (g) { g.cols.forEach(function (x) { if (lc(x.name) === lc(name)) hit = x.total; }); });
    return hit;
  }
  // differences against the Monthly row ({L, N, O, P, Q, R, S} in cents, PurserCoverRings.monthlyRow): [text]
  function check(t, row) {
    if (!row) return null;
    var G = {}; t.groups.forEach(function (g) { G[g.group] = g; });
    var tithe = 0; if (G.Income) G.Income.cols.forEach(function (x) { if (x.tithe) tithe += x.total; });
    var out = [];
    [["J's + H's checks (L)", t.jobs, row.L], ["Passive (R)", colTotal(t, PASSIVE), row.R], ["Surprise income (S)", colTotal(t, SURPRISE_INCOME), row.S],
     ["Tithe (Q)", -tithe, row.Q], ["Reoccurring (N)", G.Reoccurring ? G.Reoccurring.total : 0, row.N], ["Habits (O)", G.Habits ? G.Habits.total : 0, row.O],
     ["Surprises (P)", G.Surprises ? G.Surprises.total : 0, row.P]
    ].forEach(function (x) { if (x[1] !== x[2]) out.push(x[0] + ": " + P.money(x[1]) + " here, " + P.money(x[2]) + " on Monthly"); });
    return out;
  }
  // the switch: "off" | "beside" | "full" (localStorage "lv-tally"); anything else reads as off
  function readMode(v) { return v === "beside" || v === "full" ? v : "off"; }
  // how often Full re-reads: Settings B24 seconds, kept between 30 and 60 (45 when blank)
  function refreshMs(sec) { var s = typeof sec === "number" && isFinite(sec) ? sec : 45; return Math.max(30, Math.min(60, s)) * 1000; }

  var api = { GROUPS: GROUPS, months: months, columns: columns, rowKey: rowKey, keys: keys, fresh: fresh, entered: entered, markOf: markOf,
    disagreements: disagreements, month: month, colTotal: colTotal, check: check, readMode: readMode, refreshMs: refreshMs };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserTally = api;
})(this);
