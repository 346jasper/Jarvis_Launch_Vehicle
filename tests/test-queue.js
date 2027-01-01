/* test-queue.js: the sorting queue's rules (js/purser-queue.js, Round 5) on a made-up stand-in sheet
   (this repo is public: no real figures, made-up vendors). Run: node tests/test-queue.js */
var P = require("../js/purser-plan.js"), Q = require("../js/purser-queue.js"), R = require("../js/purser-reconcile.js"), C = P.COL;
var pass = 0, fail = 0;
function ok(c, what) { if (c) pass++; else { fail++; console.log("FAIL " + what); } }
function eq(a, b, what) { ok(JSON.stringify(a) === JSON.stringify(b), what + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); }
function throws(f, what) { try { f(); fail++; console.log("FAIL (no error) " + what); } catch (e) { pass++; } }
var S = P.keyToSerial;
function L(key, vendor, amt, acct, src, over, note) { return [S(key), vendor, amt, acct, "", over || "", "", "", "", "", note || "", src || "Statement", ""]; }
var VENDORS = [["Chase Savings (tithe)", "Tithe"], ["Noodle Barn", "Restaurants"], ["Corner Shop", "Restaurants"], ["Green Grocer", "Groceries"],
  ["Mystery Co", "Unassigned"], ["Card payment", "Transfer"]];
function model(ledger) {
  return P.buildModel({
    settings: [[""], [""], [""], [""], [""], [""], ["Work"], ["Jensen"], ["Haley"]],
    vendors: VENDORS,
    categories: [["WET Design", "Income", "Income", 1], ["Passive", "Income", "Income", "-"], ["Tithe", "Tithe", "Expense", 1], ["Groceries", "Habits", "Expense", 1],
      ["J's Food Out", "Habits", "Expense", 1], ["H's Food Out", "Habits", "Expense", 1], ["Restaurants", "Habits", "Expense", 1], ["Other Stores", "Habits", "Expense", 1],
      ["Gifts", "Habits", "Expense", 1], ["Transfer", "Transfer", "Transfer", "-"], ["To Webull", "Savings", "Savings", "-"], ["Unassigned", "Surprises", "Expense", 0],
      ["Surprise income", "Income", "Income", "-"]],
    accounts: [["WF Chk"], ["Chs Chk"], ["Amzn"], ["REI"]],
    ledger: ledger
  });
}
var ledger = [
  L("2026-09-01", "Venmo", 8, "Chs Chk"),                                    // 2 Unassigned, out
  L("2026-09-20", "Venmo", 12.5, "Chs Chk"),                                 // 3 Unassigned, out (newer)
  L("2026-08-15", "Zelle: Sam Example", -300, "Chs Chk"),                    // 4 Unassigned, money in
  L("2026-08-20", "Bead Maker", -10.5, "REI"),                               // 5 Unassigned, money in (a refund)
  L("2026-08-02", "Green Grocer", 6.25, "REI"),                              // 6 a purchase: hint for row 7
  L("2026-08-03", "Chase Savings (tithe)", -6.25, "Chs Chk"),                // 7 payback out, not reviewed
  L("2026-08-05", "Chase Savings (tithe)", 50, "Chs Chk"),                   // 8 deposit, not reviewed
  L("2026-08-06", "Chase Savings (tithe)", -900, "Chs Chk", "", "Transfer"), // 9 loan out, marked
  L("2026-08-09", "Chase Savings (tithe)", 900, "Chs Chk", "", "Transfer"),  // 10 loan payback, marked
  L("2026-08-10", "Chase Savings (tithe)", -400, "Chs Chk", "", "Transfer"), // 11 loan out, not paid back
  L("2026-08-11", "Chase Savings (tithe)", 60, "Chs Chk", "", "Tithe"),      // 12 deposit, confirmed
  L("2026-08-12", "Noodle Barn", 22, "Amzn"),                                // 13 eating out card
  L("2026-08-13", "Noodle Barn", 18, "Amzn", "Jensen"),                      // 14 typed by Jensen: no card
  L("2026-08-14", "Corner Shop", 5, "Amzn"),                                 // 15 eating out card (not really a restaurant)
  L("2026-08-15", "Noodle Barn", 30, "Amzn", "", "J's Food Out"),            // 16 answered
  L("2026-08-16", "Mystery Co", 44, "REI"),                                  // 17 Unassigned via Vendors (category Unassigned)
  L("2026-08-17", "Card payment", 100, "Chs Chk"),                           // 18 transfer: nothing
  L("2026-08-18", "Chase Savings (tithe)", -3, "Chs Chk", "", "Gifts")       // 19 payback, answered
];
var m = model(ledger), q = Q.cards(m);
function rows(list) { return list.map(function (x) { return x.row._row; }); }

// ---- which rows get cards ----
eq(rows(q.unassigned), [3, 2, 5, 17, 4], "Unassigned: every Unassigned row (Vendors' Unassigned too), newest first");
eq(q.unassigned.map(function (x) { return x.moneyIn; }), [false, false, true, false, true], "money in = a minus");
eq([q.unassigned[0].sameVendor, q.unassigned[0].sameVendorCents], [2, 2050], "Venmo: 2 rows, $20.50");
eq(rows(q.titheOut), [7], "tithe out: only the unreviewed payback");
eq(rows(q.titheIn), [8], "tithe in: only the unreviewed deposit");
eq(rows(q.eating), [15, 13], "eating out: Restaurants rows by vendor, no Override, not typed by one of us");
eq(q.count, 9, "count");
eq(q.titheOut[0].hint && [q.titheOut[0].hint.vendor, q.titheOut[0].hint.category, q.titheOut[0].hint.days], ["Green Grocer", "Groceries", 1], "payback hint: same amount the day before");
eq(Q.owed(m), 40000, "owed: the $400 loan not paid back (the $900 one was)");
eq(Q.owed(model(ledger.slice(0, 9))), 0, "owed: 0 when every loan is paid back");

// hint window: 4 days away is no hint; a transfer of the same amount is no hint
var far = model([L("2026-08-01", "Green Grocer", 7, "REI"), L("2026-08-05", "Chase Savings (tithe)", -7, "Chs Chk"), L("2026-08-05", "Card payment", 7, "Chs Chk")]);
eq(Q.cards(far).titheOut[0].hint, null, "no hint 4 days away, none from a transfer");

// ---- Always: never for payment apps ----
ok(Q.noAlways("Venmo") && Q.noAlways("Zelle: Sam Example") && Q.noAlways("apple cash") && Q.noAlways(" Venmo "), "Venmo, Zelle, Apple Cash: no Always");
ok(!Q.noAlways("Venmore Bakery") && !Q.noAlways("Noodle Barn"), "other vendors: Always offered");
throws(function () { Q.alwaysOps(m, m.rows[0], "Gifts", VENDORS, 8, "Jensen", "2026-12-02"); }, "Always refused for Venmo");

// ---- choices ----
eq(Q.incomeChoices(m).map(function (c) { return c.name; }), ["Surprise income", "WET Design", "Passive"], "income: Surprise income first");
ok(Q.choices(m, "unassigned").every(function (c) { return c.kind !== "Income" && c.name !== "Unassigned"; }), "Unassigned picker: no income, no Unassigned");
ok(Q.choices(m, "tithe").every(function (c) { return c.kind === "Expense" && c.group !== "Tithe"; }), "tithe picker: spending categories only");
ok(Q.choices(m, "noteating").every(function (c) { return Q.EATING.indexOf(c.name) < 0; }), "not eating out: no eating-out category");
eq(Q.eatingChoices(m), ["J's Food Out", "H's Food Out", "Restaurants"], "eating-out buttons from Categories");

// ---- the cells each answer writes ----
eq(Q.overrideOps(m, m.rows[0], "Gifts"), [{ tab: "Ledger", row: 2, col: C.override, v: "Gifts", fmt: null }], "Just this row: F only");
throws(function () { Q.overrideOps(m, m.rows[0], "Nope"); }, "unknown category refused");
eq(Q.incomeOps(m, m.rows[2], "Surprise income"), [{ tab: "Ledger", row: 4, col: C.override, v: "Surprise income", fmt: null }, { tab: "Ledger", row: 4, col: C.amount, v: 300, fmt: "money" }],
  "income: F + C turned positive");
throws(function () { Q.incomeOps(m, m.rows[0], "Surprise income"); }, "money out can't become income");
throws(function () { Q.incomeOps(m, m.rows[2], "Gifts"); }, "incomeOps only takes income categories");
eq(Q.alwaysOps(m, m.rows[3], "Other Stores", VENDORS, 8, "Jensen", "2026-12-02"), [
  { tab: "Vendors", row: 8, col: 0, v: "Bead Maker", fmt: null }, { tab: "Vendors", row: 8, col: 1, v: "Other Stores", fmt: null },
  { tab: "Vendors", row: 8, col: 2, v: "Added from the Purser's sorting queue by Jensen, 2026-12-02.", fmt: null }], "Always, new vendor: a new Vendors row (A to C)");
throws(function () { Q.alwaysOps(m, m.rows[3], "Surprise income", VENDORS, 8, "Jensen", "2026-12-02"); }, "Always never makes money in income");
eq(Q.alwaysOps(m, m.rows[13], "Other Stores", VENDORS, 8, "Jensen", "2026-12-02"), [{ tab: "Vendors", row: 4, col: 1, v: "Other Stores", fmt: null }],
  "Always, known vendor (Corner Shop is Restaurants): only its Vendors B changes");
eq(Q.alwaysOps(m, m.rows[15], "Groceries", VENDORS, 8, "Jensen", "2026-12-02"), [{ tab: "Vendors", row: 6, col: 1, v: "Groceries", fmt: null }],
  "Always, vendor listed as Unassigned: its row changes");
eq(Q.vendorSheetRow([["A", "x"], [""], ["corner shop", "y"], ["Corner Shop", "z"]], "Corner Shop"), 4, "vendor row: first match, case-insensitive, like VLOOKUP");
eq(Q.alwaysReach(m, "Noodle Barn"), 2, "Always reaches the rows with no Override");

// every op goes through Reconcile's request builder and never touches a formula column
var ids = { Ledger: 1, Vendors: 2, Statements: 3, "Statement Inbox": 4 };
var all = Q.overrideOps(m, m.rows[0], "Gifts").concat(Q.incomeOps(m, m.rows[2], "Passive"), Q.alwaysOps(m, m.rows[13], "Gifts", VENDORS, 8, "Jensen", "2026-12-02"));
var reqs = R.toRequests(all, ids);
eq(reqs.length, 4, "one updateCells per cell");
ok(reqs.every(function (r) { return r.updateCells && (r.updateCells.start.sheetId !== 1 || [C.override, C.amount].indexOf(r.updateCells.start.columnIndex) >= 0); }), "Ledger: only F and C");
eq(reqs[2].updateCells.rows[0].values[0].userEnteredFormat.numberFormat.type, "CURRENCY", "the turned amount keeps the money format");

// verify reads back
var after = ledger.map(function (r) { return r.slice(); }); after[0][C.override] = "Gifts"; after[2][C.override] = "Passive"; after[2][C.amount] = 300;
var vend = VENDORS.map(function (r) { return r.slice(); }); vend[2][1] = "Gifts";
eq(R.verify(all, { Ledger: after, Vendors: vend }), [], "read-back matches");
after[2][C.amount] = -300; eq(R.verify(all, { Ledger: after, Vendors: vend }), ["Ledger C4"], "a cell that didn't take is named");

// answered rows leave the queue; owed follows a loan the moment it's marked
var led2 = ledger.map(function (r) { return r.slice(); });
led2[1][C.override] = "Gifts"; led2[6][C.override] = "Transfer"; led2[5][C.override] = "Transfer"; led2[11][C.override] = "Restaurants";
var q2 = Q.cards(model(led2));
eq([q2.unassigned.length, q2.titheOut.length, q2.titheIn.length, q2.eating.length], [4, 0, 0, 1], "answered rows are gone");
eq(Q.owed(model(led2)), 40000 + 625 - 5000, "owed: a loan out adds, a loan payback subtracts");

// ---- Ledger subtotals ----
var items = P.ledgerList(m, { group: "Habits", level: 5 }, "2026-12-02").items;
var t = Q.totals(items);
eq([t.out, t.in, t.net], [2200 + 1800 + 500 + 3000 + 625, 300, 7825], "totals over the shown rows (the payback answered Gifts counts as in)");
var refund = model([L("2026-08-01", "Green Grocer", 10, "REI"), L("2026-08-02", "Green Grocer", -4, "REI"), L("2026-09-01", "Noodle Barn", 3, "REI")]);
var it2 = P.ledgerList(refund, { level: 5 }, "2026-12-02").items, t2 = Q.totals(it2);
eq([t2.out, t2.in, t2.net, t2.n], [1300, 400, 900, 3], "a refund counts as money in");
eq(Q.byCategory(it2).map(function (c) { return [c.name, c.cents]; }), [["Groceries", 600], ["Restaurants", 300]], "by category: out minus in, biggest first");
var bp = Q.byPeriod(it2);
eq([bp.month["2026-08"], bp.month["2026-09"], bp.day["2026-08-02"]], [{ out: 1000, in: 400 }, { out: 300, in: 0 }, { out: 0, in: 400 }], "per month and per day");

// ---- Reimbursements (Dec 20): Work expense rows, checked off by a line in K Notes ----
function wmodel(led) {
  var mm = model(led);
  return P.buildModel({ settings: [[""], [""], [""], [""], [""], [""], ["Work"], ["Jensen"], ["Haley"]], vendors: VENDORS.concat([["Car Rental Co", "Work expense"]]),
    categories: [["WET Design", "Income", "Income", 1], ["Groceries", "Habits", "Expense", 1], ["Transfer", "Transfer", "Transfer", "-"],
      ["Unassigned", "Attention needed", "Expense", 0], ["Work expense", "Attention needed", "Expense", "-"]],
    accounts: [["WF Chk"], ["Chs Chk"], ["Amzn"], ["REI"]], ledger: led });
}
var wl = [L("2026-08-03", "Car Rental Co", 27.5, "Amzn", "", "", "Bank: CAR RENTAL CO DUBAI"),        // 2 waiting (vendor's category)
  L("2026-08-07", "Hotel Example", 84.1, "Amzn", "", "Work expense"),                                  // 3 waiting (Override), newer
  L("2026-07-20", "Car Rental Co", 12, "Free", "", "", "Paid back 2026-12-01 (Haley)."),              // 4 paid back
  L("2026-08-04", "Car Rental Co", -5, "Amzn"),                                                        // 5 a refund: not on the list
  L("2026-08-05", "Green Grocer", 9, "REI", "", "", "Paid back 2026-12-01 (Jensen).")];               // 6 not a work expense: ignored
var wm = wmodel(wl), wq = Q.cards(wm);
eq(wq.reimb.map(function (x) { return x.row._row; }), [2, 3], "waiting: Work expense rows, money out, oldest first");
eq([wq.owedWork, wq.paid.length, wq.paid[0].paidOn, wq.paid[0].paidBy], [11160, 1, "2026-12-01", "Haley"], "owed total, and the paid-back row with its date and who");
eq(wq.count, 0, "reimbursements aren't inbox cards (Unassigned none here)");
eq(Q.paidOps(wm, wm.rows[0], "2026-12-20", "Jensen"), [{ tab: "Ledger", row: 2, col: C.note, v: "Bank: CAR RENTAL CO DUBAI | Paid back 2026-12-20 (Jensen).", fmt: null }],
  "check off: K Notes keeps the note and adds the paid-back line, nothing else");
eq(Q.paidOps(wm, wm.rows[1], "2026-12-20", "Haley")[0].v, "Paid back 2026-12-20 (Haley).", "check off with no note");
eq(Q.unpaidOps(wm, wm.rows[2]), [{ tab: "Ledger", row: 4, col: C.note, v: "", fmt: null }], "uncheck: the paid-back line comes out");
eq(Q.unpaidNote(Q.paidNote("Trip to Dubai", "2026-12-20", "Jensen")), "Trip to Dubai", "check then uncheck gives the note back exactly");
throws(function () { Q.paidOps(wm, wm.rows[4], "2026-12-20", "Jensen"); }, "only a Work expense row can be checked off");
throws(function () { Q.unpaidOps(wm, wm.rows[0]); }, "a row that isn't checked off can't be unchecked");
var wops = Q.paidOps(wm, wm.rows[0], "2026-12-20", "Jensen"), wreq = R.toRequests(wops, ids);
eq([wreq.length, wreq[0].updateCells.start.columnIndex], [1, C.note], "one cell, column K");
var wl2 = wl.map(function (r) { return r.slice(); }); wl2[0][C.note] = wops[0].v;
var wq2 = Q.cards(wmodel(wl2));
eq([wq2.reimb.length, wq2.paid.length, wq2.paid[0].row._row, wq2.owedWork], [1, 2, 2, 8410], "after the check-off it moves to Paid back (newest paid first)");
var B = require("../js/purser-budgets.js");
eq([B.howOf(wm.cmap["work expense"]), B.howOf(wm.cmap["unassigned"])], ["none", "none"], "Attention needed has no budget");

// Dec 31 (Jensen): J's and H's Food Out with an Ends date (Categories F): eating out is just Restaurants, nothing is asked
(function () {
  var end = S("2027-01-01"), cats = ["J's Food Out", "H's Food Out"];
  var mk = function (which) { var x = model(ledger); x.cats.forEach(function (c) { if (which.indexOf(c.name) >= 0) c.ends = P.serialToKey(end).slice(0, 7); }); return x; };
  var both = mk(cats), one = mk([cats[0]]);
  eq(Q.cards(both).eating.length, 0, "both ended: no Whose eating out cards"); ok(Q.cards(model(ledger)).eating.length > 0, "(there are cards while they're in use)");
  eq(Q.cards(both).count, Q.cards(model(ledger)).count - Q.cards(model(ledger)).eating.length, "the rest of the inbox is unchanged");
  ok(Q.choices(both, "unassigned").every(function (c) { return cats.indexOf(c.name) < 0; }), "an ended category is never offered");
  ok(Q.cards(one).eating.length > 0, "one still in use: asked again"); eq(Q.eatingChoices(one), ["H's Food Out", "Restaurants"], "without the ended one");
})();

console.log("test-queue: " + pass + " passed, " + fail + " failed");
if (fail) process.exit(1);
