/* purser-budgets.js: every month's budget per category (Round 6, Dec 2026), as pure functions, node-testable.
   Spec rows Categories and Budgets:
     - Categories D is each category's starting budget.
     - The Budgets tab (A Month = first of the month, B Category, C Budget, D Notes) holds one row per change, written by
       The Tally; a month's budget = the latest Budgets row for that category dated on or before that month, else D.
       (Two rows for the same month and category: the lower one on the sheet wins; The Tally updates in place instead.)
     - Worked out, never stored: the Surprises categories except Unassigned (Auto, Medical, Travel, Misc) = their
       average over the finished months before that month, up to 12, from the first Monthly month on (August 2026; that
       first month uses D); the Tithe budget = Settings B37 x that month's checks received (WET Design + Haley's Job).
     - From January 2027 on (RULES_FROM; Jensen, Dec 27) every Reoccurring category is an average too, over 6 months
       (so the six-month insurance bill is always in it); Surprises keep 12, steady against what's random (Jensen, Dec 31).
       Earlier months keep their typed budgets. Habits stay typed.
     - Reoccurring starts from Categories H (Jensen, Jan 2): six months at that amount, each replaced in turn by a real month
       from January 2027 on. A real month counts only once every account's statements cover all of it (fullMonths, from the
       Statements tab, set as m.full). Categories I = the real months needed before any count (Insurance 6: its bill comes
       twice a year, so fewer would read too low). A category with no H averages its finished months, as before.
     - The two checks (Jensen, Jan 2): the average of the last 6 WET checks x 26 / 12 and the last 12 of Haley's x 52 / 12, so a
       month with an extra check or a late deposit doesn't move them. Two checks on one day at the cut: the smaller counts.
     - Rolls over (Categories G, the first month; Jensen, Dec 31: every Habits category from January 2027): a typed budget whose month starts
       with what the months before left: the sum of (that month's budget - its spending) since G, below 0 when overspent.
       cents = base + carry is what can be spent that month (rings, The Tally, Scribe); base alone is the month's own budget,
       used by habitsPlan, since saved money isn't new spending to plan for. Editing changes base.
     - Ends (Categories F): no budget from that month on.
     - Unassigned, Passive and Surprise income have no budget; Income's budget = the two checks' budgets minus Tithe's.
   Only the current month's budgets can be changed, and only the typed ones (Jensen, Dec 9). Amounts in cents.
   Surprises History (Dec 27, Jensen): typed monthly totals for months before the Monthly tab starts (Dec 2025 to Mar 2026
     so far). A month there counts in the Surprises averages like a Ledger month, inside the same 12-month window, so it
     drops out as the window moves (all gone by April 2027); months with neither (Apr to Jul 2026) are skipped, not 0.
     Budgets from December 2026 on use it (HISTORY_FROM); earlier months keep the budgets they had. Read it with
     readHistory and set m.history before monthBudgets; a month the Monthly tab also has uses the Ledger.
   habitsPlan: the most Habits allowed = goal % (Settings B40) x the checks' budget (before tithe) - Reoccurring - Surprises,
   against the Habits budgets; for the Chartroom's Habits tab, which can call it with what READS lists. */
(function (root) {
  "use strict";
  var P = root.PurserPlan || (typeof require !== "undefined" ? require("./purser-plan.js") : null);
  var C = P.COL;
  var JOBS = ["WET Design", "Haley's Job"];   // as PurserRings.JOBS (Monthly L)
  var UNASSIGNED = "Unassigned";
  var ATTENTION = "Attention needed";   // Groups name (Dec 20): Unassigned and Work expense, kept out of Surprises
  var WINDOW = 12;                             // months in the Surprises average: big, random costs need a long one (Jensen)
  var CHECKS = { "wet design": { n: 6, perYear: 26 }, "haley's job": { n: 12, perYear: 52 } };   // checks averaged, and paid a year (Jensen, Jan 2)
  var REOCCURRING_WINDOW = 6;                  // and in each Reoccurring one: a cut shows fairly soon, and the six-month insurance bill is always in it once (Jensen, Dec 31)
  var RULES_FROM = "2027-01";                  // the first month whose Reoccurring and check budgets are averages (Jensen, Dec 27)
  var TAB = "Budgets";
  var HISTORY_RANGE = "'Surprises History'!A1:F";
  var HISTORY_FROM = "2026-12";   // the first month whose budgets use it (added Dec 27): earlier months keep the budgets they had   // A Month, B to E one column per Surprises category (header = its name), F Notes

  function lc(s) { return String(s == null ? "" : s).toLowerCase(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function addMonths(ym, n) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + "-" + pad(m + 1); }
  function isJob(name) { return JOBS.map(lc).indexOf(lc(name)) >= 0; }

  // what kind of budget a category has in a month (ym; left out = the rule from January 2027 on): "average" (Surprises, and from
  // RULES_FROM Reoccurring and the two checks), "tithe", "typed" (Habits, and the others before RULES_FROM), or "none"
  function howOf(c, ym) {
    if (!c) return "none";
    var g = P.normGroup(c.group);
    if (lc(c.name) === lc(UNASSIGNED)) return "none";
    if (P.ended(c, ym || "9999-12")) return "none";   // Categories F
    if (g === ATTENTION) return "none";   // Unassigned and Work expense: not spending to plan for (Jensen, Dec 20)
    if (g === "Tithe") return "tithe";
    if (c.kind === "Expense" && g === "Surprises") return "average";
    var ruled = !ym || ym >= RULES_FROM;
    if (ruled && ((c.kind === "Expense" && g === "Reoccurring") || (c.kind === "Income" && isJob(c.name)))) return "average";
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
      if (m && howOf(c, ym) !== "typed") { problems.push("Budgets row " + row + ": " + c.name + (P.ended(c, ym) ? " has ended (Categories F)" : "'s budget is worked out") + (!P.ended(c, ym) && howOf(c, "2026-12") === "typed" ? " from January 2027 on" : "") + ", so the row is ignored."); return; }
      out.push({ ym: ym, cat: c ? c.name : P.clean(r[1]), cents: cents, note: P.clean(r[3]), row: row });
    });
    return { rows: out, problems: problems };
  }

  // per category per month: the sums the averages need (same rules as Monthly's SUMIFS: by category)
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

  // the Budgets row in force for a typed category in a month: the latest on or before it (same month twice: the lower row)
  function typedRow(rows, c, ym) {
    var hit = null;
    (rows || []).forEach(function (x) { if (lc(x.cat) === lc(c.name) && x.ym <= ym && (!hit || x.ym > hit.ym || (x.ym === hit.ym && x.row > hit.row))) hit = x; });
    return hit;
  }
  function planCents(b) { return b.base != null ? b.base : b.cents; }   // the month's own budget, without what rolled over
  function carryText(base, carry) {
    return P.money(base) + " a month" + (carry > 0 ? ", plus " + P.money(carry) + " saved from earlier months." : carry < 0 ? ", minus " + P.money(-carry) + " overspent in earlier months." : "; what's left each month rolls into the next.");
  }
  function carryShort(carry) { return P.money(Math.abs(carry)) + (carry > 0 ? " saved up" : " behind"); }   // for lists
  // months ("yyyy-mm") every account's statements cover from the first day to the last. values = Statements A2:D as read.
  // An account counts once it has a statement; one we stop using would hold every later month back.
  function fullMonths(values) {
    var by = {}, out = {}, last = null, key = function (v) { return typeof v === "number" ? P.serialToKey(v) : /^\d{4}-\d{2}-\d{2}/.test(P.clean(v)) ? P.clean(v).slice(0, 10) : null; };
    (values || []).forEach(function (r) {
      var a = lc(P.clean(r && r[0])), f = a && key(r[1]), t = a && key(r[2]); if (!a || !f || !t) return;
      (by[a] = by[a] || []).push([P.keyToSerial(f), P.keyToSerial(t)]); if (!last || t > last) last = t;
    });
    var accts = Object.keys(by); if (!accts.length) return out;
    accts.forEach(function (a) { by[a].sort(function (x, y) { return x[0] - y[0]; }); });
    for (var ym = RULES_FROM; ym <= last.slice(0, 7); ym = addMonths(ym, 1)) {
      var a0 = P.keyToSerial(ym + "-01"), a1 = P.keyToSerial(addMonths(ym, 1) + "-01");
      if (accts.every(function (a) { var at = a0; by[a].forEach(function (s) { if (s[0] <= at && s[1] >= at) at = s[1] + 1; }); return at >= a1; })) out[ym] = true;
    }
    return out;
  }
  // a job's monthly pay from its last checks dated in month ym or earlier → {cents, checks} or null
  function checkPay(m, name, ym) {
    var k = CHECKS[lc(name)], list = [];
    m.rows.forEach(function (r) {
      if (typeof r[C.date] !== "number" || lc(P.rowCat(m, r)) !== lc(name) || P.serialToKey(r[C.date]).slice(0, 7) > ym) return;
      var cents = P.toCents(r[C.amount]); if (cents > 0) list.push([r[C.date], cents]);
    });
    if (!k || !list.length) return null;
    list.sort(function (a, b) { return b[0] - a[0] || a[1] - b[1]; });
    list = list.slice(0, k.n);
    return { cents: Math.round(list.reduce(function (t, x) { return t + x[1]; }, 0) / list.length * k.perYear / 12), checks: list.length };
  }
  // every budget for one month. rows = readRows(...).rows; rate = Settings B37 (0.1) or null; firstYm = first Monthly month ("2026-08")
  // nowYm (optional, "yyyy-mm") = the month in progress: an average never counts it or a later one, so a budget for a month
  // further ahead uses finished months only.
  // → { ym, cat: {lcName: {cents|null, how, since, months}}, jobs, tithe, income }
  function monthBudgets(m, rows, ym, rate, firstYm, sums, nowYm) {
    sums = sums || monthSums(m);
    var out = { ym: ym, cat: {} };
    m.cats.forEach(function (c) {
      var how = howOf(c, ym), b = { cents: null, how: how };
      if (how === "typed") {
        var hit = typedRow(rows, c, ym);
        if (hit) { b.cents = hit.cents; b.since = hit.ym; b.note = hit.note; b.row = hit.row; } else { b.cents = startBudget(c); b.how = "start"; }
        if (c.rolls && ym >= c.rolls) {
          var last = nowYm && nowYm < ym ? nowYm : ym; b.base = b.cents || 0; b.carry = 0;
          for (var q = c.rolls; q < last; q = addMonths(q, 1)) {
            var h = typedRow(rows, c, q); b.carry += (h ? h.cents : startBudget(c) || 0) - (sums[lc(c.name) + "|" + q] || 0);
          }
          b.cents = b.base + b.carry;
        }
      } else if (how === "average" && isJob(c.name)) {
        var pay = checkPay(m, c.name, ym);
        if (pay) { b.cents = pay.cents; b.checks = pay.checks; } else { b.cents = startBudget(c); b.how = "start"; }
      } else if (how === "average" && c.starts != null && P.normGroup(c.group) === "Reoccurring") {
        var upTo = nowYm && nowYm < ym ? nowYm : ym, real = [];
        for (var z = addMonths(upTo, -1); z >= RULES_FROM && real.length < REOCCURRING_WINDOW; z = addMonths(z, -1)) if (m.full && m.full[z]) real.push(z);
        if (real.length < (c.needs || 0)) real = [];
        b.months = real.length; b.starts = REOCCURRING_WINDOW - real.length; b.startCents = c.starts;
        b.cents = Math.round((real.reduce(function (t, y) { return t + (sums[lc(c.name) + "|" + y] || 0); }, 0) + b.starts * c.starts) / REOCCURRING_WINDOW);
        if (real.length) { b.to = real[0]; b.from = real[real.length - 1]; }
      } else if (how === "average") {
        var months = [], hist = P.normGroup(c.group) === "Surprises" && m.history && ym >= HISTORY_FROM ? m.history.months : null, used = 0;
        var end = nowYm && nowYm < ym ? nowYm : ym, span = P.normGroup(c.group) === "Reoccurring" ? REOCCURRING_WINDOW : WINDOW;
        for (var k = 1; k <= span; k++) {
          var y = addMonths(end, -k);
          if (firstYm && y < firstYm) { if (hist && hist[y]) { months.push(y); used++; } continue; }
          months.push(y);
        }
        if (months.length) {
          var tot = months.reduce(function (t, y) {
            return t + (firstYm && y < firstYm ? (hist[y][lc(c.name)] || 0) : (sums[lc(c.name) + "|" + y] || 0));
          }, 0);
          b.cents = Math.round(tot / months.length); b.months = months.length; b.from = months[months.length - 1]; b.to = months[0];
          if (used) b.history = used;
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
  function editable(m, cat, ym, todayK) { return ym === todayK.slice(0, 7) && howOf(m.cmap[lc(cat)], ym) === "typed"; }

  /* ---------- Surprises History (Dec 27) ---------- */
  // 'Surprises History'!A1:F as read (header row included) → { months: {"2025-12": {auto: cents, …}}, problems }.
  // m (optional) checks each header names a Surprises category that is averaged. Blank cells are $0; a row needs a month.
  function readHistory(values, m) {
    var out = { months: {}, problems: [] };
    if (!values || !values.length) return out;
    var head = values[0] || [], cols = [];
    for (var j = 1; j < 5; j++) {
      var name = P.clean(head[j]); if (!name) continue;
      var c = m ? m.cmap[lc(name)] : { name: name };
      var used = values.slice(1).some(function (r) { return r && r[j] !== "" && r[j] != null && r[j] !== 0; });   // an empty column can't change anything
      if (m && c && c.kind === "Expense" && P.normGroup(c.group) === "Habits") continue;   // moved out of Surprises (Travel, Dec 31): its old totals no longer count
      if (m && (!c || P.normGroup(c.group) !== "Surprises" || howOf(c) !== "average")) { if (used) out.problems.push("Surprises History column " + "ABCDEF".charAt(j) + " (" + name + ") isn't an averaged Surprises category, so it's left out."); continue; }
      cols.push({ j: j, key: lc(c.name) });
    }
    values.slice(1).forEach(function (r, i) {
      if (!r || !r.some(function (v) { return v !== "" && v != null; })) return;
      var ym = typeof r[0] === "number" ? P.serialToKey(r[0]).slice(0, 7) : (/^\d{4}-\d{2}/.test(P.clean(r[0])) ? P.clean(r[0]).slice(0, 7) : null);
      if (!ym) { out.problems.push("Surprises History row " + (i + 2) + " has no month, so it's left out."); return; }
      if (out.months[ym]) { out.problems.push("Surprises History has two rows for " + ym + "; only the first counts."); return; }
      var row = {}, bad = false;
      cols.forEach(function (c) {
        var v = r[c.j];
        if (v === "" || v == null) row[c.key] = 0;
        else if (typeof v === "number" && isFinite(v)) row[c.key] = Math.round(v * 100);
        else bad = true;
      });
      if (bad) { out.problems.push("Surprises History row " + (i + 2) + " has an amount that isn't a number, so the month is left out."); return; }
      out.months[ym] = row;
    });
    return out;
  }

  /* ---------- the Habits plan (Dec 27, for the Chartroom's Habits tab) ---------- */
  // what a page reads for it, next to what PurserPlan.buildModel needs
  var READS = { goal: "Settings!B40", rate: "Settings!B37", monthly: "Monthly!A2:V", budgets: "Budgets!A2:D", history: HISTORY_RANGE };
  // the first month on the Monthly tab ("yyyy-mm"), or null
  function firstMonth(monthly) {
    var f = null;
    (monthly || []).forEach(function (r) { if (r && typeof r[0] === "number") { var y = P.serialToKey(r[0]).slice(0, 7); if (!f || y < f) f = y; } });
    return f;
  }
  // Settings B40 as read (a cell's values, or the number itself) → 0.5, or null when it isn't a share between 0 and 1
  function readGoal(v) { while (Array.isArray(v)) v = v[0]; return typeof v === "number" && v > 0 && v <= 1 ? v : null; }
  // m = PurserPlan.buildModel(...); reads = {goal, rate, monthly, budgets} as read from READS; ym = the month planned; todayK = "yyyy-mm-dd".
  // → { ym, goal, income (the checks' budget, before tithe), aim = goal x income, reoccurring, surprises,
  //     allowed = aim - reoccurring - surprises (below 0 when they already pass the aim), habits = the Habits budgets' sum,
  //     left = allowed - habits, meets, share = (reoccurring + surprises + habits) / income,
  //     months = real months behind the Reoccurring averages, starts = starting months still in them (Categories H), checks = {job: checks averaged}, cats: [{name, cents|null, how, since}], problems }
  // allowed, left and meets are null without a goal or a check budget. Amounts in cents; a budget at or below 0 counts as 0, as in the rings.
  function habitsPlan(m, reads, ym, todayK) {
    var read = readRows(reads.budgets, m), rate = reads.rate; while (Array.isArray(rate)) rate = rate[0];
    if (reads.history !== undefined) { var hr = readHistory(reads.history, m); m.history = hr; read.problems = read.problems.concat(hr.problems); }
    var goal = readGoal(reads.goal), bud = monthBudgets(m, read.rows, ym, typeof rate === "number" ? rate : null, firstMonth(reads.monthly), null, todayK ? todayK.slice(0, 7) : null);
    var inGroup = function (g) { return m.cats.filter(function (c) { return c.kind === "Expense" && P.normGroup(c.group) === g && !P.ended(c, ym); }); };
    var sum = function (g) { return inGroup(g).reduce(function (t, c) { var x = planCents(bud.cat[lc(c.name)]); return t + (x > 0 ? x : 0); }, 0); };
    var out = { ym: ym, goal: goal, income: bud.jobs, aim: null, reoccurring: sum("Reoccurring"), surprises: sum("Surprises"), allowed: null,
      habits: sum("Habits"), left: null, meets: null, share: null, months: 0, starts: 0, surpriseMonths: 0, historyMonths: 0, checks: {}, problems: read.problems,
      cats: inGroup("Habits").map(function (c) { var b = bud.cat[lc(c.name)]; var o = { name: c.name, cents: planCents(b), how: b.how, since: b.since || null }; if (b.carry != null) { o.carry = b.carry; o.avail = b.cents; } return o; }) };
    JOBS.forEach(function (j) { var b = bud.cat[lc(j)]; if (b && b.checks) out.checks[j] = b.checks; });
    // each Reoccurring and Surprises category's budget too (Dec 27: the Chartroom's detailed bar)
    out.groupCats = {};
    ["Reoccurring", "Surprises"].forEach(function (g) { out.groupCats[g] = inGroup(g).map(function (c) { var x = bud.cat[lc(c.name)].cents; return { name: c.name, cents: x > 0 ? x : 0 }; }); });
    inGroup("Reoccurring").forEach(function (c) { var b = bud.cat[lc(c.name)]; if (b.months > out.months) out.months = b.months; if (b.starts != null) out.starts = Math.max(out.starts, REOCCURRING_WINDOW - out.months); });
    inGroup("Surprises").forEach(function (c) { var b = bud.cat[lc(c.name)]; if (b.months > out.surpriseMonths) out.surpriseMonths = b.months; if (b.history > out.historyMonths) out.historyMonths = b.history; });
    if (out.income > 0) {
      out.share = (out.reoccurring + out.surprises + out.habits) / out.income;
      if (goal != null) {
        out.aim = Math.round(goal * out.income); out.allowed = out.aim - out.reoccurring - out.surprises;
        out.left = out.allowed - out.habits; out.meets = out.left >= 0;
      }
    }
    return out;
  }

  // several budgets at once, for the Chartroom's shares (Jan 2): list = [{cat, cents}] ($0 allowed), one Budgets row each, in
  // place where this month already has one, the rest on new rows one after another → {ops} or {why}
  function shareOps(m, values, list, ym, who, todayK, where) {
    var vals = (values || []).slice(), ops = [], why = null;
    list.forEach(function (x) {
      if (why) return;
      var r = changeOps(m, vals, x.cat, ym, x.cents > 0 ? x.cents : 1, "", who, todayK, where);
      if (r.why) { why = r.why; return; }
      r.ops[2].v = Math.max(0, x.cents) / 100; ops = ops.concat(r.ops);
      while (vals.length < r.row - 1) vals.push([]);
      vals[r.row - 2] = r.ops.map(function (o) { return o.v; });
    });
    return why ? { why: why } : { ops: ops };
  }

  // the cells a change writes: the existing row for this month and category is updated in place, else a new row at the end.
  // values = Budgets A2:D as freshly read; returns {ops} for PurserReconcile.toRequests / verify, or {why}
  // where = the page that asks ("The Tally" unless said otherwise)
  function changeOps(m, values, cat, ym, cents, note, who, todayK, where) {
    var c = m.cmap[lc(cat)];
    if (!c) return { why: cat + " isn't on Categories." };
    if (!editable(m, c.name, ym, todayK)) return { why: c.name + "'s budget can't be changed for that month (only the current month, and only typed budgets)." };
    if (!(cents > 0) || cents >= 100000000) return { why: "The budget must be more than $0.00." };
    var read = readRows(values, m), same = null, last = 1;
    (values || []).forEach(function (r, i) { if (r && r.some(function (v) { return v !== "" && v != null; })) last = i + 2; });
    read.rows.forEach(function (x) { if (x.ym === ym && lc(x.cat) === lc(c.name)) same = x; });
    var row = same ? same.row : last + 1;
    var text = (P.clean(note) ? P.clean(note) + " · " : "") + "Changed on " + (where || "The Tally") + " by " + who + ", " + todayK + ".";
    return { row: row, update: !!same, ops: [
      { tab: TAB, row: row, col: 0, v: P.keyToSerial(ym + "-01"), fmt: "date" },
      { tab: TAB, row: row, col: 1, v: c.name },
      { tab: TAB, row: row, col: 2, v: cents / 100, fmt: "money" },
      { tab: TAB, row: row, col: 3, v: text }
    ] };
  }

  var api = { HISTORY_RANGE: HISTORY_RANGE, HISTORY_FROM: HISTORY_FROM, readHistory: readHistory, JOBS: JOBS, UNASSIGNED: UNASSIGNED, WINDOW: WINDOW, CHECKS: CHECKS, fullMonths: fullMonths, checkPay: checkPay, shareOps: shareOps, REOCCURRING_WINDOW: REOCCURRING_WINDOW, RULES_FROM: RULES_FROM, TAB: TAB, READS: READS, carryText: carryText, carryShort: carryShort, addMonths: addMonths, howOf: howOf, readRows: readRows,
    monthSums: monthSums, monthBudgets: monthBudgets, budgetFor: budgetFor, editable: editable, changeOps: changeOps,
    firstMonth: firstMonth, readGoal: readGoal, habitsPlan: habitsPlan };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserBudgets = api;
})(this);
