/* purser-queue.js: the Purser's sorting queue (Round 5, Dec 2026). Pure rules, no page, node-testable.
   Which Ledger rows need a person's answer, and exactly which cells each answer writes. The Cover draws the cards
   (purser-cover-queue.js) and saves through PurserCover.act (fresh read, one all-or-nothing request, read-back).

   A row counts as answered once its F Override is filled (Jensen, Dec 2), even when the Override equals the default
   category (Tithe for a confirmed deposit, Restaurants for "together"); that changes no Monthly total.
   Cards, in this order (Jensen, Dec 2), newest first within each:
   - Unassigned: every row whose category is Unassigned. Pick a category: Just this row (Override) or Always (Vendors:
     a new row, or the vendor's existing row changed, so every row of that vendor sorts itself). Always is never offered
     for Venmo, Zelle or Apple Cash (one vendor name, many different things; Jensen, Dec 2). Money in (a minus) can also
     take an income category, this row only: Override + the amount turned positive (income is positive in its own way).
   - Tithe review: every "Chase Savings (tithe)" row with no Override. Out of savings (a minus on the Chs Chk side): what it
     covered (Override = that category, the amount stays negative) or Short-term loan (Override Transfer). Into savings
     (a plus): Tithe (Override Tithe) or Loan payback (Override Transfer). Each leg on its own card; no matching.
   - Whose eating out: every Restaurants row (by its vendor, no Override) that nobody typed (a person who typed it already
     chose): J's Food Out, H's Food Out or Restaurants (together); or Not eating out (any other category, this row or Always).
     Asked only while J's or H's Food Out is in use: with an Ends date on both (Categories F, Jensen, Dec 31) every one stays Restaurants.
   Reimbursements (Jensen, Dec 20): every Work expense row (its category, money out), waiting on a WET reimbursement until a
   person checks it off. Checking off adds "Paid back yyyy-mm-dd (Who)." to the row's K Notes, nothing else: the expense
   always counts, the reimbursement comes in as ordinary income, and no month's totals move. Unchecking takes that line out.
   These are not inbox cards (not in count): they're a standing list of what WET owes.
   Owed to savings: every loan leg (Chase Savings rows with Override Transfer) added up: out minus paid back. A loan counts
   as owed the moment it is marked, until its payback is marked (Jensen, Dec 2: loans must not slide under the radar). */
(function (root) {
  "use strict";
  var P = root.PurserPlan || (typeof require === "function" ? require("./purser-plan.js") : null);
  var C = P.COL;
  var TITHE_VENDOR = "Chase Savings (tithe)";
  var EATING = ["J's Food Out", "H's Food Out", "Restaurants"];   // Categories names (Spec, Categories: eating out)
  var TOGETHER = "Restaurants";
  var NO_ALWAYS = /^(venmo|zelle|apple cash)\b/i;                 // payment apps: never one category for every row
  var HINT_DAYS = 3;
  var WORK = "Work expense";                                       // Categories name (Attention needed group, Dec 20)
  var PAID_RE = /(?:\s*\|)?\s*Paid back (\d{4}-\d{2}-\d{2}) \(([^)]*)\)\.?/;   // " | " joins it to a note already there   // the check-off line in K Notes                                              // a purchase this close to a payback is offered as its category

  function clean(s) { return P.clean(s); }
  function lc(s) { return clean(s).toLowerCase(); }
  function keyOf(row) { return typeof row[C.date] === "number" ? P.serialToKey(row[C.date]) : ""; }
  function catOf(m, name) { return m.cmap[lc(name)] || null; }
  function kindOf(m, name) { var c = catOf(m, name); return c ? c.kind : ""; }
  function groupOf(m, name) { var c = catOf(m, name); return c ? P.normGroup(c.group) : ""; }
  function noAlways(vendor) { return NO_ALWAYS.test(clean(vendor)); }
  function dayDiff(a, b) { return Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10))) / 864e5); }
  function newestFirst(a, b) { return a.k !== b.k ? (a.k < b.k ? 1 : -1) : b.row._row - a.row._row; }
  function item(m, row) {
    return { row: row, k: keyOf(row), vendor: clean(row[C.vendor]), cents: P.toCents(row[C.amount]), account: clean(row[C.account]),
      category: P.rowCat(m, row), note: clean(row[C.note]) };
  }

  // every card waiting, from one read: { unassigned, titheOut, titheIn, eating, count }
  function cards(m) {
    var out = { unassigned: [], titheOut: [], titheIn: [], eating: [], reimb: [], paid: [] }, byVendor = {};
    var split = EATING.some(function (n) { var c = catOf(m, n); return n !== TOGETHER && c && !P.ended(c); });
    m.rows.forEach(function (row) {
      var x = item(m, row), over = clean(row[C.override]);
      if (x.cents == null || !x.vendor) return;
      if (lc(x.category) === lc(WORK)) {
        if (x.cents <= 0) return;
        var pm = PAID_RE.exec(x.note);
        if (pm) { x.paidOn = pm[1]; x.paidBy = pm[2]; out.paid.push(x); } else out.reimb.push(x);
        return;
      }
      if (x.category === "Unassigned") {
        x.moneyIn = x.cents < 0; out.unassigned.push(x);
        var v = byVendor[lc(x.vendor)] || (byVendor[lc(x.vendor)] = { n: 0, cents: 0 }); v.n++; v.cents += x.cents;
      } else if (lc(x.vendor) === lc(TITHE_VENDOR) && over === "" && x.cents !== 0) {
        (x.cents < 0 ? out.titheOut : out.titheIn).push(x);
      } else if (split && x.category === TOGETHER && over === "" && !P.whoOf(row)) {
        out.eating.push(x);
      }
    });
    out.unassigned.forEach(function (x) { var v = byVendor[lc(x.vendor)]; x.sameVendor = v.n; x.sameVendorCents = v.cents; });
    out.titheOut.forEach(function (x) { x.hint = paybackHint(m, x); });
    ["unassigned", "titheOut", "titheIn", "eating"].forEach(function (k) { out[k].sort(newestFirst); });
    out.reimb.sort(function (a, b) { return a.k !== b.k ? (a.k < b.k ? -1 : 1) : a.row._row - b.row._row; });   // oldest first
    out.paid.sort(function (a, b) { return a.paidOn !== b.paidOn ? (a.paidOn < b.paidOn ? 1 : -1) : newestFirst(a, b); });
    out.owedWork = out.reimb.reduce(function (t, x) { return t + x.cents; }, 0);
    out.count = out.unassigned.length + out.titheOut.length + out.titheIn.length + out.eating.length;
    return out;
  }
  // a payback out of savings: a purchase of the same amount, 3 days either side, on a spending row (not tithe or transfers)
  function paybackHint(m, x) {
    var best = null;
    m.rows.forEach(function (row) {
      if (row === x.row || lc(row[C.vendor]) === lc(TITHE_VENDOR)) return;
      var c = P.toCents(row[C.amount]), k = keyOf(row), cat = P.rowCat(m, row);
      if (c !== -x.cents || !k || !x.k || kindOf(m, cat) !== "Expense" || groupOf(m, cat) === "Tithe" || cat === "Unassigned") return;
      var d = Math.abs(dayDiff(k, x.k)); if (d > HINT_DAYS) return;
      if (!best || d < best.days || (d === best.days && row._row < best.row._row)) best = { row: row, days: d, vendor: clean(row[C.vendor]), account: clean(row[C.account]), category: cat, k: k };
    });
    return best;
  }
  // money borrowed from savings and not paid back yet (cents): every Chase Savings row with Override Transfer, out minus in
  function owed(m) {
    var s = 0;
    m.rows.forEach(function (row) {
      if (lc(row[C.vendor]) !== lc(TITHE_VENDOR) || lc(row[C.override]) !== "transfer") return;
      var c = P.toCents(row[C.amount]); if (c != null) s -= c;
    });
    return s;
  }
  // what each kind of card may pick (category objects)
  function choices(m, kind, x) {
    return m.cats.filter(function (c) {
      if (c.name === "Unassigned" || P.ended(c)) return false;
      if (kind === "unassigned") return c.kind !== "Income";                        // income money in has its own buttons
      if (kind === "income") return c.kind === "Income";
      if (kind === "tithe") return c.kind === "Expense" && P.normGroup(c.group) !== "Tithe";   // what the tithe money covered
      if (kind === "noteating") return EATING.indexOf(c.name) < 0;
      return true;
    });
  }
  // the income categories for money in, Surprise income first (Spec, Sorting queue)
  function incomeChoices(m) {
    var c = choices(m, "income");
    return c.filter(function (x) { return x.name === "Surprise income"; }).concat(c.filter(function (x) { return x.name !== "Surprise income"; }));
  }
  function eatingChoices(m) { return EATING.filter(function (n) { var c = catOf(m, n); return !!c && !P.ended(c); }); }

  /* ---------- the cells each answer writes (ops for PurserReconcile.toRequests / verify) ---------- */
  function cell(tab, row, col, v, fmt) { return { tab: tab, row: row, col: col, v: v, fmt: fmt || null }; }
  function check(m, cat) { if (!catOf(m, cat)) throw new Error("'" + cat + "' isn't on the Categories tab"); }
  // Just this row: F Override only
  function overrideOps(m, row, cat) { check(m, cat); return [cell("Ledger", row._row, C.override, cat)]; }
  // an income category for money in: F Override, and C turned positive
  function incomeOps(m, row, cat) {
    check(m, cat); if (kindOf(m, cat) !== "Income") throw new Error(cat + " isn't an income category");
    var c = P.toCents(row[C.amount]); if (c == null || c >= 0) throw new Error("only money in (a minus) can become income");
    return [cell("Ledger", row._row, C.override, cat), cell("Ledger", row._row, C.amount, -c / 100, "money")];
  }
  // Reimbursements: check a Work expense row off (K Notes gets the paid-back line), or take that line back out
  function paidNote(note, today, who) {
    var n = clean(note).replace(PAID_RE, "").replace(/\s+$/, "");
    return (n ? n + " | " : "") + "Paid back " + today + " (" + (clean(who) || "Someone") + ").";
  }
  function unpaidNote(note) { return clean(note).replace(PAID_RE, "").replace(/\s+$/, ""); }
  function paidOps(m, row, today, who) {
    if (lc(P.rowCat(m, row)) !== lc(WORK)) throw new Error("only a Work expense row can be checked off");
    return [cell("Ledger", row._row, C.note, paidNote(row[C.note], today, who))];
  }
  function unpaidOps(m, row) {
    if (!PAID_RE.test(clean(row[C.note]))) throw new Error("this row isn't checked off");
    return [cell("Ledger", row._row, C.note, unpaidNote(row[C.note]))];
  }
  // the vendor's row on Vendors (sheet row), from the Vendors A2:C rows as read; VLOOKUP takes the first match
  function vendorSheetRow(vendorRows, vendor) {
    for (var i = 0; i < (vendorRows || []).length; i++) if (vendorRows[i] && lc(vendorRows[i][0]) === lc(vendor) && clean(vendorRows[i][0])) return i + 2;
    return null;
  }
  // Always: the vendor's category on Vendors (its row changed, or a new row), so every row of that vendor follows.
  // The card's own row gets the Override too only if it already had one (an Override would hide the Vendors answer).
  function alwaysOps(m, row, cat, vendorRows, nextVendor, person, todayK) {
    check(m, cat);
    var vendor = clean(row[C.vendor]);
    if (noAlways(vendor)) throw new Error("Always isn't offered for " + vendor + ": answer it one row at a time");
    if (kindOf(m, cat) === "Income" && P.toCents(row[C.amount]) < 0) throw new Error("money in becomes income one row at a time");
    var at = vendorSheetRow(vendorRows, vendor), ops = [];
    if (at) ops.push(cell("Vendors", at, 1, cat));
    else ops.push(cell("Vendors", nextVendor, 0, vendor), cell("Vendors", nextVendor, 1, cat),
      cell("Vendors", nextVendor, 2, "Added from the Purser's sorting queue by " + person + ", " + todayK + "."));
    if (clean(row[C.override]) !== "") ops.push(cell("Ledger", row._row, C.override, cat));
    return ops;
  }
  // how many Ledger rows an Always answer changes (rows of that vendor with no Override)
  function alwaysReach(m, vendor) {
    return m.rows.filter(function (r) { return lc(r[C.vendor]) === lc(vendor) && clean(r[C.override]) === ""; }).length;
  }

  /* ---------- the Ledger tab's subtotals (Round 5): over exactly the rows the list shows ---------- */
  // items: PurserPlan.ledgerItem objects. out / in in cents (positive), net = out − in.
  function totals(items) {
    var t = { out: 0, in: 0, n: 0 };
    items.forEach(function (it) { if (it.cents == null) return; t.n++; if (it.dir === "in") t.in += Math.abs(it.cents); else t.out += Math.abs(it.cents); });
    t.net = t.out - t.in; return t;
  }
  // by category: out minus in per category, biggest first; { name, group, cents }
  function byCategory(items) {
    var map = {}, list = [];
    items.forEach(function (it) {
      if (it.cents == null) return;
      var e = map[it.category] || (map[it.category] = { name: it.category, group: it.group, cents: 0 });
      e.cents += it.dir === "in" ? -Math.abs(it.cents) : Math.abs(it.cents);
    });
    Object.keys(map).forEach(function (k) { list.push(map[k]); });
    return list.sort(function (a, b) { return Math.abs(b.cents) - Math.abs(a.cents) || (a.name < b.name ? -1 : 1); });
  }
  // per month ("yyyy-mm") and per day ("yyyy-mm-dd"): { out, in }
  function byPeriod(items) {
    var month = {}, day = {};
    items.forEach(function (it) {
      if (it.cents == null || !it.dateKey) return;
      [[month, it.dateKey.slice(0, 7)], [day, it.dateKey]].forEach(function (p) {
        var e = p[0][p[1]] || (p[0][p[1]] = { out: 0, in: 0 });
        if (it.dir === "in") e.in += Math.abs(it.cents); else e.out += Math.abs(it.cents);
      });
    });
    return { month: month, day: day };
  }

  var api = { TITHE_VENDOR: TITHE_VENDOR, WORK: WORK, PAID_RE: PAID_RE, paidNote: paidNote, unpaidNote: unpaidNote, paidOps: paidOps, unpaidOps: unpaidOps, EATING: EATING, TOGETHER: TOGETHER, HINT_DAYS: HINT_DAYS,
    noAlways: noAlways, cards: cards, paybackHint: paybackHint, owed: owed, choices: choices, incomeChoices: incomeChoices, eatingChoices: eatingChoices,
    overrideOps: overrideOps, incomeOps: incomeOps, alwaysOps: alwaysOps, alwaysReach: alwaysReach, vendorSheetRow: vendorSheetRow,
    totals: totals, byCategory: byCategory, byPeriod: byPeriod };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserQueue = api;
})(this);
