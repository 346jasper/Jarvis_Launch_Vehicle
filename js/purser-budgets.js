/* purser-budgets.js: every month's budget per category (Round 6, Dec 2026), as pure functions, node-testable.
   Spec rows Categories and Budgets:
     - Categories D is each category's starting budget.
     - The Budgets tab (A Month = first of the month, B Category, C Budget, D Notes) holds one row per change, written by
       The Tally; a month's budget = the latest Budgets row for that category dated on or before that month, else D.
       (Two rows for the same month and category: the lower one on the sheet wins; The Tally updates in place instead.)
     - Worked out, never stored: the Surprises categories except Unassigned (Auto, Medical, Travel, Misc) = their
       average over the finished months before that month, up to 12, from the first Monthly month on (August 2026; that
       first month uses D); the Tithe budget = Settings B37 x that month's checks received (WET Design + Haley's Job).
     - Unassigned, Passive and Surprise income have no budget; Income's budget = the two checks' budgets minus Tithe's.
   Only the current month's budgets can be changed, and only the typed ones (Jensen, Dec 9). Amounts in cents. */
(function (root) {
  "use strict";
  var P = root.PurserPlan || (typeof require !== "undefined" ? require("./purser-plan.js") : null);
  var C = P.COL;
  var JOBS = ["WET Design", "Haley's Job"];   // as PurserRings.JOBS (Monthly L)
  var UNASSIGNED = "Unassigned";
  var ATTENTION = "Attention needed";   // Groups name (Dec 20): Unassigned and Work expense, kept out of Surprises
  var WINDOW = 12;                             // months in the Surprises average (as the Crow's Nest's overhead)
  var TAB = "Budgets";

  function lc(s) { return String(s == null ? "" : s).toLowerCase(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function addMonths(ym, n) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + "-" + pad(m + 1); }
  function isJob(name) { return JOBS.map(lc).indexOf(lc(name)) >= 0; }

  // what kind of budget a category has: "average" (Surprises but Unassigned), "tithe", "typed" (jobs and every other Expense), or "none"
  function howOf(c) {
    if (!c) return "none";
    var g = P.normGroup(c.group);
    if (lc(c.name) === lc(UNASSIGNED)) return "none";
    if (g === ATTENTION) return "none";   // Unassigned and Work expense: not spending to plan for (Jensen, Dec 20)
    if (g === "Tithe") return "tithe";
    if (c.kind === "Expense" && g === "Surprises") return "average";
    if (c.kind === "Expense") return "typed";
    if (c.kind === "Income" && isJob(c.name)) return "typed";
    return "none";
  }
  function startBudget(c) { return c && typeof c.budget === "number" && c.budget > 0 ? c.budget : null; }

  // Budgets A2:D as read → [{ym, cat, cents, note, row}]; rows that can't be used go to problems
  function readRows(values, m) {
    var out = [], problems = [];
    (values || []).forEach(function (r, i) {
      if (!r || !r.some(function (v) { return v !== "" && v != null; })) return;
      var row = i + 2, ym = typeof r[0] === "number" ? P.serialToKey(r[0]).slice(0, 7) : (/^\d{4}-\d{2}/.test(P.clean(r[0])) ? P.clean(r[0]).slice(0, 7) : null);
      var c = m ? m.cmap[lc(P.clean(r[1]))] : null, cents = typeof r[2] === "number" ? Math.round(r[2] * 100) : null;
      if (!ym || cents == null || (m && !c)) { problems.push("Budgets row " + row + " can't be read (month, category and amount needed)."); return; }
      if (m && howOf(c) !== "typed") { problems.push("Budgets row " + row + ": " + c.name + "'s budget is worked out, so the row is ignored."); return; }
      out.push({ ym: ym, cat: c ? c.name : P.clean(r[1]), cents: cents, note: P.clean(r[3]), row: row });
    });
    return { rows: out, problems: problems };
  }

  // per category per month: the Expense sums the averages need (same rules as Monthly's SUMIFS: category, Kind Expense)
  function monthSums(m) {
    var s = {};
    m.rows.forEach(function (r) {
      if (typeof r[C.date] !== "number") return;
      var cents = P.toCents(r[C.amount]); if (cents == null) return;
      var c = m.cmap[lc(P.rowCat(m, r))]; if (!c) return;
      var k = lc(c.name) + "|" + P.serialToKey(r[C.date]).slice(0, 7);
      s[k] = (s[k] || 0) + cents;
    });
    return s;
  }
  function jobsIn(sums, ym) { return JOBS.reduce(function (t, j) { return t + (sums[lc(j) + "|" + ym] || 0); }, 0); }

  // every budget for one month. rows = readRows(...).rows; rate = Settings B37 (0.1) or null; firstYm = first Monthly month ("2026-08")
  // → { ym, cat: {lcName: {cents|null, how, since, months}}, jobs, tithe, income }
  function monthBudgets(m, rows, ym, rate, firstYm, sums) {
    sums = sums || monthSums(m);
    var out = { ym: ym, cat: {} };
    m.cats.forEach(function (c) {
      var how = howOf(c), b = { cents: null, how: how };
      if (how === "typed") {
        var hit = null;
        (rows || []).forEach(function (x) { if (lc(x.cat) === lc(c.name) && x.ym <= ym && (!hit || x.ym > hit.ym || (x.ym === hit.ym && x.row > hit.row))) hit = x; });
        if (hit) { b.cents = hit.cents; b.since = hit.ym; b.note = hit.note; b.row = hit.row; } else { b.cents = startBudget(c); b.how = "start"; }
      } else if (how === "average") {
        var months = [];
        for (var k = 1; k <= WINDOW; k++) { var y = addMonths(ym, -k); if (firstYm && y < firstYm) break; months.push(y); }
        if (months.length) {
          var tot = months.reduce(function (t, y) { return t + (sums[lc(c.name) + "|" + y] || 0); }, 0);
          b.cents = Math.round(tot / months.length); b.months = months.length; b.from = months[months.length - 1]; b.to = months[0];
        } else { b.cents = startBudget(c); b.how = "start"; }
      } else if (how === "tithe") {
        if (typeof rate === "number" && isFinite(rate)) b.cents = Math.round(jobsIn(sums, ym) * rate);
        else { b.cents = startBudget(c); b.how = "start"; }
      }
      out.cat[lc(c.name)] = b;
    });
    out.jobs = JOBS.reduce(function (t, j) { var x = out.cat[lc(j)]; return t + (x && x.cents ? x.cents : 0); }, 0);
    out.tithe = m.cats.filter(function (c) { return howOf(c) === "tithe"; }).reduce(function (t, c) { return t + (out.cat[lc(c.name)].cents || 0); }, 0);
    out.income = out.jobs - out.tithe;
    return out;
  }
  // one category's budget for a month (cents or null)
  function budgetFor(m, rows, cat, ym, rate, firstYm) {
    var b = monthBudgets(m, rows, ym, rate, firstYm).cat[lc(cat)];
    return b ? b.cents : null;
  }
  // can this category's budget be changed for this month? (current month, typed budgets only)
  function editable(m, cat, ym, todayK) { return ym === todayK.slice(0, 7) && howOf(m.cmap[lc(cat)]) === "typed"; }

  // the cells a change writes: the existing row for this month and category is updated in place, else a new row at the end.
  // values = Budgets A2:D as freshly read; returns {ops} for PurserReconcile.toRequests / verify, or {why}
  function changeOps(m, values, cat, ym, cents, note, who, todayK) {
    var c = m.cmap[lc(cat)];
    if (!c) return { why: cat + " isn't on Categories." };
    if (!editable(m, c.name, ym, todayK)) return { why: c.name + "'s budget can't be changed for that month (only the current month, and only typed budgets)." };
    if (!(cents > 0) || cents >= 100000000) return { why: "The budget must be more than $0.00." };
    var read = readRows(values, m), same = null, last = 1;
    (values || []).forEach(function (r, i) { if (r && r.some(function (v) { return v !== "" && v != null; })) last = i + 2; });
    read.rows.forEach(function (x) { if (x.ym === ym && lc(x.cat) === lc(c.name)) same = x; });
    var row = same ? same.row : last + 1;
    var text = (P.clean(note) ? P.clean(note) + " · " : "") + "Changed on The Tally by " + who + ", " + todayK + ".";
    return { row: row, update: !!same, ops: [
      { tab: TAB, row: row, col: 0, v: P.keyToSerial(ym + "-01"), fmt: "date" },
      { tab: TAB, row: row, col: 1, v: c.name },
      { tab: TAB, row: row, col: 2, v: cents / 100, fmt: "money" },
      { tab: TAB, row: row, col: 3, v: text }
    ] };
  }

  var api = { JOBS: JOBS, UNASSIGNED: UNASSIGNED, WINDOW: WINDOW, TAB: TAB, addMonths: addMonths, howOf: howOf, readRows: readRows,
    monthSums: monthSums, monthBudgets: monthBudgets, budgetFor: budgetFor, editable: editable, changeOps: changeOps };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserBudgets = api;
})(this);
