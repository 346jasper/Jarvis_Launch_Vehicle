/* test-tally.js: Round 6 rules, js/purser-budgets.js (every month's budget) and js/purser-tally.js (The Tally), on a
   made-up stand-in sheet (this repo is public: no real figures). Every Tally total is checked against an independent copy
   of the Monthly tab's SUMIFS formulas, so a finished month on the page must equal Monthly. Run: node tests/test-tally.js */
var P = require("../js/purser-plan.js"), B = require("../js/purser-budgets.js"), T = require("../js/purser-tally.js"), G = require("../js/purser-rings.js");
var pass = 0, fail = 0;
function ok(c, what) { if (c) pass++; else { fail++; console.log("FAIL " + what); } }
function eq(a, b, what) { ok(JSON.stringify(a) === JSON.stringify(b), what + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); }
var S = P.keyToSerial, TODAY = "2026-12-05";

var CATS = [["WET Design", "Income", "Income", 5000], ["Haley's Job", "Income", "Income", 3000], ["Passive", "Income", "Income", "-"],
  ["Tithe", "Tithe", "Expense", 800], ["Rent", "Reoccurring", "Expense", 1500], ["Subscriptions", "Reoccurring", "Expense", 50],
  ["Groceries", "Habits", "Expense", 600], ["Restaurants", "Habits", "Expense", 200], ["Auto", "Surprises", "Expense", 300],
  ["Medical", "Surprises", "Expense", 120], ["Transfer", "Transfer", "Transfer", "-"], ["To Webull", "Savings", "Savings", "-"],
  ["Unassigned", "Surprises", "Expense", 0], ["Laundry", "Reoccurring", "Expense", 10], ["Surprise income", "Income", "Income", "-"]];
var VENDORS = [["Payroll A", "WET Design"], ["Payroll B", "Haley's Job"], ["Landlord", "Rent"], ["Streamer", "Subscriptions"], ["Market", "Groceries"],
  ["Diner", "Restaurants"], ["Garage", "Auto"], ["Clinic", "Medical"], ["Card payment", "Transfer"], ["Broker", "To Webull"], ["Chase Savings (tithe)", "Tithe"],
  ["Rent Co", "Passive"], ["Washer", "Laundry"]];
var GROUPS = [["Income", "#2F9E44", 1], ["Reoccurring", "#FAB005", 2], ["Habits", "#FD7E14", 3], ["Surprises", "#E03131", 4], ["Tithe", "#7048E8", 5], ["Transfer", "#868E96", 6], ["Savings", "#495057", 7]];
function L(k, vendor, amt, acct, over, src, recon) { return [S(k), vendor, amt, acct, "", over || "", "", "", "", "", "", src || "Statement", recon ? S(recon) : ""]; }
var ledger = [
  L("2026-07-20", "Garage", 999, "WF Chk"),                                   // July: before the first Monthly month, never averaged
  L("2026-08-01", "Landlord", 1500, "WF Chk"), L("2026-08-05", "Garage", 600, "WF Chk"), L("2026-08-06", "Clinic", 40, "REI"),
  L("2026-08-15", "Payroll A", 2400, "WF Chk"), L("2026-08-16", "Chase Savings (tithe)", 240, "Chs Chk"),
  L("2026-09-01", "Landlord", 1500, "WF Chk"), L("2026-09-03", "Market", 82.15, "Amzn"), L("2026-09-08", "Market", -8.25, "Amzn"),
  L("2026-09-09", "Garage", 0.03, "WF Chk"), L("2026-09-15", "Payroll A", 2500, "WF Chk"), L("2026-09-30", "Payroll B", 1400, "Chs Chk"),
  L("2026-09-12", "Chase Savings (tithe)", 390, "Chs Chk"), L("2026-09-20", "Chase Savings (tithe)", -25.5, "Chs Chk"),
  L("2026-09-21", "Chase Savings (tithe)", 300, "Chs Chk", "Transfer"), L("2026-09-22", "Chase Savings (tithe)", -300, "Chs Chk", "Transfer"),
  L("2026-09-05", "Card payment", 800, "WF Chk"), L("2026-09-06", "Broker", 1000, "WF Chk"), L("2026-09-07", "Mystery shop", 19.99, "REI"),
  L("2026-10-01", "Landlord", 1500, "WF Chk"), L("2026-10-02", "Market", 70, "Amzn"), L("2026-10-15", "Payroll A", 2600, "WF Chk"),
  L("2026-10-20", "Rent Co", 1000, "Chs Chk"), L("2026-10-21", "Refund check", 300, "Chs Chk", "Surprise income"), L("2026-10-22", "Clinic", 60, "REI"),
  L("2026-11-01", "Landlord", 1500, "WF Chk"), L("2026-11-30", "Market", 50, "Amzn"), L("2026-11-02", "Washer", 4, "Chs Chk"),
  L("2026-12-01", "Payroll A", 2000, "WF Chk", "", "Jensen", "2026-12-04"),           // typed and matched → agree
  L("2026-12-02", "Market", 20, "Amzn", "", "Jensen"),                                 // typed, waiting
  L("2026-12-03", "Market", 31.5, "Amzn", "", "Haley"),                               // typed, the bank says otherwise (a card)
  L("2026-12-02", "Diner", 12, "REI"),                                                 // statement only → faded
  L("2026-12-01", "Diner", 40, "REI", "", "Haley"),                                    // typed, waiting
  L("2026-12-03", "Chase Savings (tithe)", 150, "Chs Chk", "", "Jensen"),
  L("2026-12-04", "Card payment", 500, "WF Chk", "", "Jensen"), L("2026-12-04", "Broker", 300, "WF Chk", "", "Jensen"),
  ["", "No date", 5, "REI", "", "", "", "", "", "", "", "Jensen", ""], [S("2026-12-04"), "Text amount", "abc", "REI", "", "", "", "", "", "", "", "Jensen", ""]
];
var SET = [[""], [""], [""], [""], [""], [""], ["Work"], ["Jensen"], ["Haley"]]; for (var i = 9; i < 23; i++) SET.push([""]); SET.push([40]);
var CATS0 = CATS, LEDGER0 = ledger;
var m = P.buildModel({ settings: SET, vendors: VENDORS, categories: CATS,
  accounts: [["WF Chk", "J", "", "", "#C8102E", "WF"], ["Chs Chk", "J&H", "", "", "#0B3D91", "Chs"], ["Amzn", "J", "", "", "#232F3E", "Amzn"], ["REI", "J", "", "", "#3B5B3A", "REI"], ["Free", "H", "", "", "#4DABF7", "Free"]],
  ledger: ledger, groups: GROUPS });
eq(m.refreshSec, 40, "Settings B24 read as the refresh seconds");

/* ---------- budgets ---------- */
eq(B.howOf(m.cmap["auto"]), "average", "Auto is averaged"); eq(B.howOf(m.cmap["unassigned"]), "none", "Unassigned has no budget");
eq(B.howOf(m.cmap["tithe"]), "tithe", "Tithe worked out"); eq(B.howOf(m.cmap["rent"], "2026-12"), "typed", "Rent typed through December 2026"); eq(B.howOf(m.cmap["laundry"], "2026-12"), "typed", "Laundry (Reoccurring) typed through December");
eq(B.howOf(m.cmap["rent"], "2027-01"), "average", "Rent averaged from January 2027"); eq(B.howOf(m.cmap["wet design"], "2027-01"), "average", "checks averaged from January 2027");
eq(B.howOf(m.cmap["groceries"], "2027-01"), "typed", "Habits stay typed"); eq(B.howOf(m.cmap["passive"], "2027-01"), "none", "Passive still has none");
eq(B.howOf(m.cmap["wet design"], "2026-12"), "typed", "checks typed through December"); eq(B.howOf(m.cmap["passive"]), "none", "Passive none"); eq(B.howOf(m.cmap["surprise income"]), "none", "Surprise income none");
eq(B.howOf(m.cmap["transfer"]), "none", "Transfer none");
var BUD = [["Month", "x"].slice(0, 0)].slice(1);   // Budgets A2:D as read
BUD = [[S("2026-10-01"), "Groceries", 650, "first"], [S("2026-12-01"), "groceries", 700, "later"], [S("2026-12-01"), "Groceries", 720, "same month, lower row wins"],
  [S("2026-11-01"), "Auto", 50, "ignored: worked out"], ["", "", "", ""], ["junk", "Rent", 5, ""], [S("2026-11-01"), "Nope", 5, ""], [S("2026-11-01"), "WET Design", 5500, ""]];
var rd = B.readRows(BUD, m);
eq(rd.rows.length, 4, "4 usable Budgets rows"); eq(rd.problems.length, 3, "3 rows explained (worked out, junk month, unknown category)");
eq(rd.rows[1].cat, "Groceries", "category spelled as on Categories");
var b9 = B.monthBudgets(m, rd.rows, "2026-09", 0.1, "2026-08");
eq(b9.cat.groceries.cents, 60000, "Sep groceries = Categories D (the Oct change isn't back-dated)"); eq(b9.cat.groceries.how, "start", "how = start");
eq(b9.cat.auto.cents, 60000, "Sep Auto = Aug's 600 (one finished month; July left out)"); eq(b9.cat.auto.months, 1, "averaged over 1 month");
eq(b9.cat.medical.cents, 4000, "Sep Medical = Aug 40");
eq(b9.cat.tithe.cents, 39000, "Sep Tithe = 10% of Sep's checks (3,900)");
eq(b9.jobs, 800000, "checks budget 8,000"); eq(b9.income, 800000 - 39000, "Income budget = checks - tithe");
eq(b9.cat.unassigned.cents, null, "Unassigned: none"); eq(b9.cat.passive.cents, null, "Passive: none");
var b8 = B.monthBudgets(m, rd.rows, "2026-08", 0.1, "2026-08");
eq(b8.cat.auto.cents, 30000, "August (no month before) = Categories D"); eq(b8.cat.auto.how, "start", "August how = start");
var b10 = B.monthBudgets(m, rd.rows, "2026-10", 0.1, "2026-08");
eq(b10.cat.groceries.cents, 65000, "Oct groceries = the Oct change"); eq(b10.cat.groceries.since, "2026-10", "since Oct");
eq(b10.cat.auto.cents, Math.round((60000 + 3) / 2), "Oct Auto = average of Aug and Sep (rounded)");
var b11 = B.monthBudgets(m, rd.rows, "2026-11", 0.1, "2026-08");
eq(b11.cat["wet design"].cents, 550000, "WET Design from Nov = 5,500"); eq(b11.cat.groceries.cents, 65000, "Nov groceries keeps Oct's");
eq(b11.cat.medical.cents, Math.round((4000 + 0 + 6000) / 3), "Nov Medical = average of Aug, Sep, Oct (a month with none counts as 0)");
var b12 = B.monthBudgets(m, rd.rows, "2026-12", 0.1, "2026-08");
eq(b12.cat.groceries.cents, 72000, "Dec groceries: two rows for Dec, the lower one wins");
eq(b12.cat.tithe.cents, 20000, "Dec tithe = 10% of the checks so far (2,000)");
eq(b12.income, 550000 + 300000 - 20000, "Dec Income budget");
eq(B.monthBudgets(m, [], "2026-12", null, "2026-08").cat.tithe.cents, 80000, "no tithe rate → Categories D");
var many = B.monthBudgets(m, [], "2028-06", 0.1, "2026-08"); eq(many.cat.auto.months, 12, "the average stops at 12 months");
eq(many.cat.auto.from, "2027-06", "12 months back from Jun 2028"); eq(B.budgetFor(m, rd.rows, "Rent", "2026-12", 0.1, "2026-08"), 150000, "budgetFor");
eq(B.monthBudgets(m, [], "2026-12", 0.1, null).cat.auto.months, 12, "no first month: 12 months back");

// changing a budget
ok(B.editable(m, "Groceries", "2026-12", TODAY), "Groceries editable this month"); ok(!B.editable(m, "Groceries", "2026-11", TODAY), "not last month");
ok(!B.editable(m, "Auto", "2026-12", TODAY), "Auto never (worked out)"); ok(!B.editable(m, "Tithe", "2026-12", TODAY), "Tithe never");
ok(!B.editable(m, "Unassigned", "2026-12", TODAY), "Unassigned never"); ok(B.editable(m, "Haley's Job", "2026-12", TODAY), "a check editable");
var ch = B.changeOps(m, BUD, "restaurants", "2026-12", 26000, " Holiday dinners ", "Jensen", TODAY);
eq(ch.row, 10, "a new change goes after the last used row (9)"); eq(ch.update, false, "new row");
eq(ch.ops.map(function (o) { return [o.tab, o.row, o.col, o.v, o.fmt || ""]; }), [["Budgets", 10, 0, S("2026-12-01"), "date"], ["Budgets", 10, 1, "Restaurants", ""], ["Budgets", 10, 2, 260, "money"],
  ["Budgets", 10, 3, "Holiday dinners · Changed on The Tally by Jensen, 2026-12-05.", ""]], "the four cells");
var up = B.changeOps(m, BUD, "Groceries", "2026-12", 70001, "", "Haley", TODAY);
eq(up.row, 4, "same month and category: updates the row that counts (the lower one)"); eq(up.update, true, "update");
eq(up.ops[3].v, "Changed on The Tally by Haley, 2026-12-05.", "note without a reason");
ok(B.changeOps(m, BUD, "Auto", "2026-12", 100, "", "J", TODAY).why, "refused: worked out"); ok(B.changeOps(m, BUD, "Rent", "2026-11", 100, "", "J", TODAY).why, "refused: last month");
ok(B.changeOps(m, BUD, "Rent", "2026-12", 0, "", "J", TODAY).why, "refused: $0"); ok(B.changeOps(m, BUD, "Ghost", "2026-12", 5, "", "J", TODAY).why, "refused: unknown");
eq(B.changeOps(m, [], "Rent", "2026-12", 100, "", "J", TODAY).row, 2, "an empty tab starts at row 2");
// the requests it makes: Budgets is not a protected tab, and the money / date formats are set
var R = require("../js/purser-reconcile.js");
var req = R.toRequests(ch.ops, { Budgets: 880014 });
eq(req.length, 4, "4 cell writes"); eq(req[0].updateCells.start, { sheetId: 880014, rowIndex: 9, columnIndex: 0 }, "row 10, column A");
ok(/yyyy-mm-dd/.test(JSON.stringify(req[0])), "A as a date"); ok(/#,##0.00/.test(JSON.stringify(req[2])), "C as money");
var back = BUD.slice(); back[8] = [S("2026-12-01"), "Restaurants", 260, "Holiday dinners · Changed on The Tally by Jensen, 2026-12-05."];
eq(R.verify(ch.ops, { Budgets: back }), [], "read back: matches"); eq(R.verify(ch.ops, { Budgets: BUD }).length, 4, "read back: a missing row is 4 bad cells");

// the rings read the new budgets
var mr = G.monthRings(m, "2026-12", 0.1, b12), hab = mr.rings.filter(function (r) { return r.group === "Habits"; })[0];
eq(hab.budget, 72000 + 20000, "Habits ring budget = Dec groceries 720 + restaurants 200");
var sur = mr.rings.filter(function (r) { return r.group === "Surprises"; })[0];
eq(sur.budget, b12.cat.auto.cents + b12.cat.medical.cents, "Surprises ring = the worked-out averages (Unassigned none)");
eq(G.monthRings(m, "2026-12", 0.1).rings.filter(function (r) { return r.group === "Habits"; })[0].budget, 80000, "without budgets: Categories D as before");

/* ---------- The Tally ---------- */
var cols = T.columns(m);
eq(cols.map(function (g) { return g.group; }), ["Income", "Reoccurring", "Habits", "Surprises"], "groups in Groups order");
eq(cols[0].cats.map(function (c) { return c.name; }), ["WET Design", "Haley's Job", "Passive", "Tithe", "Surprise income"], "Tithe inside Income after Passive");
eq(cols[1].cats.map(function (c) { return c.name; }), ["Rent", "Subscriptions", "Laundry"], "Reoccurring in Categories order (Laundry stays here)");
eq(cols[3].cats.map(function (c) { return c.name; }), ["Auto", "Medical", "Unassigned"], "Surprises with Unassigned");
ok(!cols.some(function (g) { return g.cats.some(function (c) { return c.kind === "Transfer" || c.kind === "Savings"; }); }), "no Transfer or To Webull column");
eq(cols[0].color, "#2F9E44", "Income color from Groups B");
var m2 = P.buildModel({ settings: SET, vendors: VENDORS, categories: CATS, accounts: [], ledger: [], groups: GROUPS.slice().reverse().map(function (g, i) { return [g[0], g[1], i + 1]; }) });
eq(T.columns(m2).map(function (g) { return g.group; }), ["Surprises", "Habits", "Reoccurring", "Income"], "order follows Groups C");

function monthly(ym, cats, led) {   // an independent copy of the Monthly formulas
  function lc(s) { return String(s).toLowerCase(); }
  var CATS = cats || CATS0, ledger = led || LEDGER0;
  var rows = ledger.map(function (r) {
    if (typeof r[0] !== "number" || typeof r[2] !== "number") return null;
    var v = VENDORS.filter(function (x) { return lc(x[0]) === lc(r[1]); })[0], g = r[5] !== "" ? r[5] : (v ? v[1] : "Unassigned");
    var c = CATS.filter(function (x) { return lc(x[0]) === lc(g); })[0];
    return { j: P.serialToKey(r[0]).slice(0, 7), c: Math.round(r[2] * 100), g: g, h: c ? c[1] : "", i: c ? c[2] : "" };
  }).filter(function (x) { return x && x.j === ym; });
  function s(t) { return rows.filter(t).reduce(function (a, x) { return a + x.c; }, 0); }
  var o = { L: s(function (x) { return x.g === "WET Design" || x.g === "Haley's Job"; }), R: s(function (x) { return x.g === "Passive"; }), S: s(function (x) { return lc(x.g) === "surprise income"; }),
    N: s(function (x) { return x.h === "Reoccurring" && x.i === "Expense"; }), O: s(function (x) { return x.h === "Habits" && x.i === "Expense"; }),
    P: s(function (x) { return x.h === "Surprises" && x.i === "Expense"; }), Q: s(function (x) { return x.h === "Tithe" && x.i === "Expense"; }) };
  o.B = o.L + o.R + o.S; o.C = s(function (x) { return x.i === "Expense"; }); o.D = o.B - o.C; return o;   // C: every Expense row (SUMIFS on kind)
}
["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].forEach(function (ym) {
  var t = T.month(m, ym, { bud: B.monthBudgets(m, rd.rows, ym, 0.1, "2026-08") }), w = monthly(ym), g = {};
  t.groups.forEach(function (x) { g[x.group] = x; });
  eq(g.Income.total, w.B - w.Q, ym + " Income total = Monthly B - Q"); eq(g.Reoccurring.total, w.N, ym + " Reoccurring = N");
  eq(g.Habits.total, w.O, ym + " Habits = O"); eq(g.Surprises.total, w.P, ym + " Surprises = P"); eq(t.net.total, w.D, ym + " NET = Monthly D");
  eq(T.check(t, w), [], ym + " the Monthly check finds no difference");
});
var t9 = T.month(m, "2026-09", { bud: b9 });
var tc = t9.groups[0].cols.filter(function (x) { return x.tithe; })[0];
eq(tc.entries.map(function (e) { return e.cents; }), [-39000, 2550], "Tithe shown turned round (deposit minus, payback plus); loan legs are Transfer, left out");
eq(tc.budget, -39000, "Tithe budget shown as minus"); eq(tc.total, -36450, "Tithe total"); eq(tc.left, -39000 + 36450, "Tithe left"); eq(Math.round(tc.pct), 93, "Tithe %");
var gro = t9.groups[2].cols.filter(function (x) { return x.name === "Groceries"; })[0];
eq(gro.entries.map(function (e) { return e.cents; }), [8215, -825], "a refund shows as minus in its column"); eq(gro.count, 2, "count");
eq(gro.left, 60000 - 7390, "left = budget - total"); ok(!gro.over, "not over");
var una = t9.groups[3].cols.filter(function (x) { return x.name === "Unassigned"; })[0];
eq([una.total, una.budget, una.left, una.pct], [1999, null, null, null], "Unassigned: no budget, no left, no %");
eq(t9.groups[3].budget, b9.cat.auto.cents + b9.cat.medical.cents, "Surprises banner budget leaves Unassigned out");
eq(t9.jobs, 390000, "checks"); eq(Math.round(t9.groups[0].pct), Math.round(390000 / 800000 * 100), "Income % = checks vs checks budget");
eq(t9.groups[0].budget, 800000 - 39000, "Income banner budget = checks - tithe");
eq(t9.net.budget, t9.groups[0].budget - t9.groups[1].budget - t9.groups[2].budget - t9.groups[3].budget, "NET budget");
eq(t9.net.ahead, t9.net.total - t9.net.budget, "ahead / behind");
var t11 = T.month(m, "2026-11", { bud: b11 }), rent = t11.groups[1].cols[0];
ok(!rent.over, "Rent at exactly its budget is not over"); eq(Math.round(rent.pct), 100, "100%");
var t10 = T.month(m, "2026-10", { bud: b10 }), med = t10.groups[3].cols.filter(function (x) { return x.name === "Medical"; })[0];
ok(med.over, "Medical over its average budget is marked over"); eq(med.how, "average", "how = average");

// December: marks, new rows, the order inside a column
var dis = T.disagreements({ amt: [{ row: m.rows.filter(function (r) { return r[2] === 31.5; })[0], bank: { cents: 3510, dateK: "2026-12-03" } }],
  never: [{ row: m.rows.filter(function (r) { return r[1] === "Diner" && r[2] === 40; })[0] }] });
var before = T.keys(P.buildModel({ settings: SET, vendors: VENDORS, categories: CATS, accounts: [], ledger: ledger.slice(0, -6), groups: GROUPS }));
var nowK = T.keys(m), nw = T.fresh(before, nowK);
eq(Object.keys(T.fresh(null, nowK)).length, 0, "nothing is new on the first read");
var t12 = T.month(m, "2026-12", { bud: b12, disagree: dis, newKeys: nw });
var g12 = t12.groups[2].cols.filter(function (x) { return x.name === "Groceries"; })[0];
eq(g12.entries.map(function (e) { return [e.cents, e.mark]; }), [[2000, "waiting"], [3150, "disagree"]], "typed rows: waiting (bold) and the bank disagrees (outline)");
eq(g12.entries[1].bank.bankCents, 3510, "the statement's amount travels with the outlined number");
var r12 = t12.groups[2].cols.filter(function (x) { return x.name === "Restaurants"; })[0];
eq(r12.entries.map(function (e) { return [e.cents, e.mark]; }), [[4000, "disagree"], [1200, "faded"]], "statement-only row faded, at the bottom; never-posted entry outlined");
var w12 = t12.groups[0].cols[0];
eq(w12.entries.map(function (e) { return e.mark; }), ["agree"], "typed and reconciled = agree (shaded)");
eq(w12.entries[0].who, "Jensen", "who typed it");
var newOnes = []; t12.groups.forEach(function (g) { g.cols.forEach(function (c) { c.entries.forEach(function (e) { if (e.isNew) newOnes.push(c.name + " " + e.cents); }); }); });
eq(newOnes.sort(), ["Restaurants 4000", "Tithe -15000"], "new since the last read (the transfer and To Webull rows are new too, but have no column)");
eq(t12.rows, 2, "the tallest column has 2 numbers");
eq(T.markOf(["", "", 1, "", "", "", "", "", "", "", "", "Manual", "", "Haley"], {}), "waiting", "an old Manual + N row counts as typed");

// Entered: each card's last typed date
eq(T.entered(m).map(function (e) { return [e.short, e.last]; }), [["WF", "2026-12-04"], ["Chs", "2026-12-03"], ["Amzn", "2026-12-03"], ["REI", "2026-12-04"], ["Free", null]],
  "Entered per card (any month, any typed row; statement rows don't count; a card with nothing typed: none)");

// a Monthly difference is reported
var bad = monthly("2026-10"); bad.O += 1;
eq(T.check(T.month(m, "2026-10", { bud: b10 }), bad), ["Habits (O): $70.00 here, $70.01 on Monthly"], "a difference is named");
eq(T.check(t10, null), null, "no Monthly row: no check");

// Attention needed (Dec 20): Unassigned and Work expense in their own group, after Surprises; Net still = Monthly D, Surprises = P
var CATS_A = CATS.map(function (c) { return c[0] === "Unassigned" ? ["Unassigned", "Attention needed", "Expense", 0] : c; }).concat([["Work expense", "Attention needed", "Expense", "-"]]);
var GROUPS_A = [["Income", "#2F9E44", 1], ["Reoccurring", "#FAB005", 2], ["Habits", "#FD7E14", 3], ["Surprises", "#E03131", 4], ["Attention needed", "#0C8599", 5],
  ["Tithe", "#7048E8", 6], ["Transfer", "#868E96", 7], ["Savings", "#495057", 8]];
var LED_A = ledger.concat([L("2026-09-25", "Car Rental Co", 84.1, "Amzn", "Work expense"), L("2026-10-05", "Car Rental Co", 27.5, "Amzn", "Work expense")]);
var mA = P.buildModel({ settings: SET, vendors: VENDORS, categories: CATS_A, accounts: [], ledger: LED_A, groups: GROUPS_A });
eq(T.columns(mA).map(function (g) { return g.group; }), ["Income", "Reoccurring", "Habits", "Surprises", "Attention needed"], "Attention needed: its own block after Surprises");
eq(T.columns(mA)[4].cats.map(function (c) { return c.name; }), ["Unassigned", "Work expense"], "holding Unassigned and Work expense");
["2026-09", "2026-10"].forEach(function (ym) {
  var t = T.month(mA, ym, { bud: B.monthBudgets(mA, [], ym, 0.1, "2026-08") }), w = monthly(ym, CATS_A, LED_A), g = {};
  t.groups.forEach(function (x) { g[x.group] = x; });
  eq([g.Surprises.total, t.net.total], [w.P, w.D], ym + " with Attention needed: Surprises = P (without it), NET = Monthly D (with it)");
  eq(g["Attention needed"].budget, 0, ym + " Attention needed has no budget");
});
eq(T.check(T.month(mA, "2026-09", { bud: B.monthBudgets(mA, [], "2026-09", 0.1, "2026-08") }), monthly("2026-09", CATS_A, LED_A)), [], "Sheet check: no difference");
var g9 = T.month(mA, "2026-09", { bud: B.monthBudgets(mA, [], "2026-09", 0.1, "2026-08") }).groups[4];
eq([g9.cols[0].total, g9.cols[1].total], [1999, 8410], "Sep: the Unassigned shop and the work expense, in their own columns");
eq(T.rowKey(L("2026-09-25", "Car Rental Co", 84.1, "Amzn", "Work expense").map(function (v, i) { return i === 10 ? "Trip | Paid back 2026-12-20 (Jensen)." : v; })),
   T.rowKey(L("2026-09-25", "Car Rental Co", 84.1, "Amzn", "Work expense").map(function (v, i) { return i === 10 ? "Trip" : v; })), "a check-off doesn't make the number look new");

// small things
eq(T.months("2026-12-05"), ["2026-10", "2026-11", "2026-12"], "this month and the 2 before");
eq(T.months("2026-12-05", m), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"], "back to the oldest Ledger month (July)");
eq(T.months("2026-12-05", P.buildModel({ categories: CATS, ledger: [] })), ["2026-10", "2026-11", "2026-12"], "an empty Ledger: the last 3"); eq(T.months("2027-01-31"), ["2026-11", "2026-12", "2027-01"], "across the year");
eq([T.readMode("full"), T.readMode("beside"), T.readMode("nope"), T.readMode(null)], ["full", "beside", "off", "off"], "switch values");
eq([T.refreshMs(45), T.refreshMs(10), T.refreshMs(600), T.refreshMs(null)], [45000, 30000, 60000, 45000], "refresh 30 to 60 s");

/* ---------- starting amounts, full statement months, the last checks, and shares (Jensen, Jan 2) ---------- */
(function () {
  var st = function (a, f, t) { return [a, S(f), S(t), ""]; };
  var all = [st("Chk", "2026-12-20", "2027-01-19"), st("Chk", "2027-01-20", "2027-02-18"), st("Card", "2027-01-01", "2027-01-31"), st("Card", "2027-02-01", "2027-02-28")];
  eq(B.fullMonths(all), { "2027-01": true }, "a month counts once every account covers it to its last day (Chk stops Feb 18)");
  eq(B.fullMonths(all.slice(0, 1).concat(all.slice(2))), {}, "one account still waiting for its next statement: January doesn't count");
  eq(B.fullMonths([st("Chk", "2027-01-01", "2027-01-10"), st("Chk", "2027-01-12", "2027-02-28")]), { "2027-02": true }, "a gap in the middle: not full"); eq(B.fullMonths([]), {}, "no statements");
  var CAT = [["Power", "Reoccurring", "Expense", 1, "", "", "", 60], ["Cover", "Reoccurring", "Expense", 1, "", "", "", 300, 6], ["WET Design", "Income", "Income", 1], ["Haley's Job", "Income", "Income", 1], ["Cafe", "Habits", "Expense", 50], ["Shop", "Habits", "Expense", 100]];
  var led = [], V = [["Grid", "Power"], ["Shield", "Cover"], ["A", "WET Design"], ["B", "Haley's Job"]];
  ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"].forEach(function (y, i) { led.push(L(y + "-05", "Grid", i < 2 ? 900 : 120, "Chk"), L(y + "-06", "Shield", 42, "Chk")); });
  var m = P.buildModel({ vendors: V, categories: CAT, ledger: led }), at = function (ym, full) { m.full = {}; (full || []).forEach(function (y) { m.full[y] = true; }); return B.monthBudgets(m, [], ym, 0.1, "2026-11").cat; };
  var c = at("2027-02"); eq([c.power.cents, c.power.months, c.power.starts], [6000, 0, 6], "no full month yet: the starting amount; November's and December's 900 never count");
  c = at("2027-03", ["2027-01"]); eq([c.power.cents, c.power.months, c.power.starts], [7000, 1, 5], "January in: (5 x 60 + 120) / 6"); eq([c.cover.cents, c.cover.months], [30000, 0], "a category that needs 6 real months keeps its starting amount");
  eq(at("2027-01", ["2027-01"]).power.cents, 6000, "a month never counts in its own budget");
  c = at("2027-07", ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]); eq([c.power.cents, c.power.starts, c.cover.cents, c.cover.months], [12000, 0, 4200, 6], "six real months: all real, both categories");
  // checks: a late deposit or a third check in a month doesn't move the pay
  var pay = [L("2026-12-31", "A", 3000, "Chk"), L("2026-12-14", "A", 3000, "Chk"), L("2026-12-10", "A", 3000, "Chk"), L("2026-11-16", "A", 3000, "Chk"), L("2026-11-16", "A", 3000, "Chk"), L("2026-10-19", "A", 3500, "Chk"), L("2026-10-19", "A", 3000, "Chk"), L("2026-09-01", "A", 100, "Chk")];
  for (var w = 0; w < 14; w++) pay.push(L(P.serialToKey(S("2026-12-25") - 7 * w), "B", w < 12 ? 600 : 9999, "Chk"));
  m = P.buildModel({ vendors: V, categories: CAT, ledger: pay });
  eq(B.checkPay(m, "WET Design", "2027-01"), { cents: 650000, checks: 6 }, "the last 6 x 26 / 12; two on one day at the cut: the smaller");
  eq(B.checkPay(m, "Haley's Job", "2027-01"), { cents: 260000, checks: 12 }, "the last 12 x 52 / 12"); eq(B.checkPay(m, "WET Design", "2026-10").checks, 3, "only checks up to that month"); eq(B.checkPay(m, "WET Design", "2026-08"), null, "none yet");
  // one save for every share
  var vals = [[S("2026-12-01"), "Cafe", 40, ""], [S("2027-01-01"), "Shop", 90, "x"]], o = B.shareOps(m, vals, [{ cat: "Cafe", cents: 1234 }, { cat: "Shop", cents: 0 }], "2027-01", "Haley", "2027-01-05", "The Chartroom");
  eq(o.ops.filter(function (x) { return x.col === 2; }).map(function (x) { return [x.row, x.v]; }), [[4, 12.34], [3, 0]], "Cafe gets a new January row, Shop's is updated in place, $0 allowed");
  o = B.shareOps(m, vals, [{ cat: "Cafe", cents: 100 }, { cat: "Power", cents: 100 }], "2027-01", "Haley", "2027-01-05"); ok(/can't be changed/.test(o.why) && !o.ops, "one that can't be set: nothing is written");
  o = B.shareOps(m, [], [{ cat: "Cafe", cents: 100 }, { cat: "Shop", cents: 200 }], "2027-01", "Haley", "2027-01-05"); eq(o.ops.map(function (x) { return x.row; }), [2, 2, 2, 2, 3, 3, 3, 3], "two new rows, one after the other");
})();

/* ---------- January 2027's rules (Jensen, Dec 27): Reoccurring over 6 months, the checks from the last 6 and 12 (Jan 2), Surprises over 12, and the Habits plan ---------- */
(function () {
  var MON = [[S("2026-08-01")], [S("2026-09-01")], [S("2026-10-01")]];
  var led = LEDGER0.concat([L("2026-12-20", "Washer", 21, "Chs Chk"), L("2027-01-02", "Landlord", 9000, "WF Chk"), L("2027-01-03", "Payroll A", 9000, "WF Chk")]);
  var mj = P.buildModel({ settings: SET, vendors: VENDORS, categories: CATS0, accounts: [["WF Chk", "J", "", "", "#C8102E", "WF"]], ledger: led, groups: GROUPS });
  var vals = [[S("2026-12-01"), "Rent", 1400, "typed for December"], [S("2027-01-01"), "Rent", 1300, "ignored"], [S("2026-12-01"), "Groceries", 700, ""]], r = B.readRows(vals, mj);
  eq(r.rows.length, 2, "a January Rent row is ignored, December's is kept"); ok(/worked out from January 2027 on/.test(r.problems[0]), "and the sheet check says why");
  var dec = B.monthBudgets(mj, r.rows, "2026-12", 0.1, "2026-08"), jan = B.monthBudgets(mj, r.rows, "2027-01", 0.1, "2026-08");
  eq(dec.cat.rent.cents, 140000, "December keeps the typed Rent"); eq(dec.jobs, 800000, "December keeps the typed check budgets");
  eq(jan.cat.rent.cents, Math.round(600000 / 5), "Rent = Aug to Dec over 5 months (December had none here)"); eq([jan.cat.rent.how, jan.cat.rent.months, jan.cat.rent.from, jan.cat.rent.to], ["average", 5, "2026-08", "2026-12"], "how and which months");
  eq(jan.cat.laundry.cents, Math.round((400 + 2100) / 5), "Laundry = (4 + 21) / 5");
  eq(jan.cat["wet design"].cents, Math.round((900000 + 200000 + 260000 + 250000 + 240000) / 5 * 26 / 12), "WET Design = the last checks (5 so far) x 26 / 12"); eq(jan.cat["wet design"].checks, 5, "how many checks");
  eq(jan.cat["haley's job"].cents, Math.round(140000 * 52 / 12), "Haley's Job: her one check x 52 / 12"); eq(jan.cat.auto.months, 5, "Surprises still up to 12");
  eq(jan.cat.groceries.cents, 70000, "Habits carry December's typed budget on");
  eq(B.monthBudgets(mj, r.rows, "2027-12", 0.1, "2026-08").cat.auto.months, 12, "Surprises: never more than 12 months"); eq([B.monthBudgets(mj, r.rows, "2027-12", 0.1, "2026-08").cat.rent.months, B.monthBudgets(mj, r.rows, "2027-12", 0.1, "2026-08").cat.rent.from], [6, "2027-06"], "Reoccurring: the last 6");
  var mar = B.monthBudgets(mj, r.rows, "2027-03", 0.1, "2026-08", null, "2027-01");
  eq([mar.cat.rent.cents, mar.cat.rent.to], [jan.cat.rent.cents, "2026-12"], "planning March in January: finished months only");
  ok(!B.editable(mj, "Rent", "2027-01", "2027-01-05") && B.editable(mj, "Groceries", "2027-01", "2027-01-05"), "in January Rent can't be typed, Groceries can");
  ok(/can't be changed/.test(B.changeOps(mj, vals, "Rent", "2027-01", 100, "", "Jensen", "2027-01-05").why), "changeOps refuses it too");
  eq(B.changeOps(mj, vals, "Groceries", "2027-01", 100, "", "Jensen", "2027-01-05", "the Habits tab").ops[3].v, "Changed on the Habits tab by Jensen, 2027-01-05.", "the note names the page that asked");

  var reads = { goal: [[0.5]], rate: [[0.1]], monthly: MON, budgets: vals }, h = B.habitsPlan(mj, reads, "2027-01", "2027-01-05");
  var reo = jan.cat.rent.cents + jan.cat.laundry.cents, sur = jan.cat.auto.cents + jan.cat.medical.cents;   // Subscriptions averages 0
  eq([h.income, h.aim], [jan.jobs, Math.round(jan.jobs / 2)], "income = the checks before tithe; aim = half");
  eq([h.reoccurring, h.surprises], [reo, sur], "Reoccurring and Surprises = their budgets"); eq(h.allowed, h.aim - reo - sur, "allowed = goal x income - Reoccurring - Surprises");
  var low = B.habitsPlan(mj, { goal: 0.01, rate: 0.1, monthly: MON, budgets: vals }, "2027-01", "2027-01-05"); ok(low.allowed < 0 && low.meets === false, "below zero when the bills alone pass the goal, not hidden"); eq(h.habits, 70000 + 20000, "Habits budgets = Groceries 700 + Restaurants 200"); eq(h.left, h.allowed - h.habits, "left = allowed - Habits");
  eq([h.months, h.surpriseMonths, h.starts, h.checks], [5, 5, 0, { "WET Design": 5, "Haley's Job": 1 }], "months and checks behind each average"); eq(h.cats.map(function (c) { return c.name; }), ["Groceries", "Restaurants"], "the Habits categories");
  var rich = B.habitsPlan(mj, { goal: 1, rate: 0.1, monthly: MON, budgets: [[S("2026-12-01"), "Groceries", 1, ""], [S("2026-12-01"), "Restaurants", 1, ""]] }, "2027-01", "2027-01-05");
  eq(rich.meets, rich.left >= 0, "meets follows left"); ok(Math.abs(rich.share - (reo + sur + 200) / jan.jobs) < 1e-9, "share of income");
  var none = B.habitsPlan(mj, { goal: "", rate: 0.1, monthly: MON, budgets: vals }, "2027-01", "2027-01-05"); eq([none.allowed, none.meets], [null, null], "no goal: no allowance, never a guess");
  eq([B.readGoal([[0.5]]), B.readGoal(50), B.readGoal(0), B.readGoal("50%")], [0.5, null, null, null], "the goal must be a share between 0 and 1");

  // moving Subscriptions from Reoccurring to Habits shifts both totals, never their sum; Productivity is one more Habits column
  var led2 = led.concat([L("2026-10-05", "Streamer", 19, "REI")]);
  var cats2 = CATS0.map(function (c) { return c[0] === "Subscriptions" ? ["Subscriptions", "Habits", "Expense", 50] : c; }).concat([["Productivity", "Habits", "Expense", "-"]]);
  var mk = function (cats) { return P.buildModel({ settings: SET, vendors: VENDORS, categories: cats, accounts: [["REI", "J", "", "", "#3B5B3A", "REI"]], ledger: led2, groups: GROUPS }); };
  var gt = function (mm) { var o = {}; T.month(mm, "2026-10", {}).groups.forEach(function (g) { o[g.group] = g.total; }); return o; }, a = gt(mk(CATS0)), b = gt(mk(cats2));
  eq([a.Reoccurring - b.Reoccurring, b.Habits - a.Habits], [1900, 1900], "October: Subscriptions' $19 leaves Reoccurring and joins Habits");
  var h2 = B.habitsPlan(mk(cats2), reads, "2027-01", "2027-01-05");
  eq(h2.cats.map(function (c) { return [c.name, c.cents]; }), [["Subscriptions", 5000], ["Groceries", 70000], ["Restaurants", 20000], ["Productivity", null]], "Subscriptions is a typed Habits budget; Productivity has none until it's set");
  ok(!B.changeOps(mk(cats2), vals, "Productivity", "2027-01", 5000, "", "Haley", "2027-01-05").why, "Productivity's first budget can be typed");
})();

// ---------- Surprises History (Dec 27): typed totals for months before the Monthly tab, inside the same 12-month window ----------
(function () {
  var hv = [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"],
    [S("2025-12-01"), 100, 50, "", "", "old sheet"], [S("2026-01-01"), 400, "", "", ""], ["2026-02-01", 0, 10, 5], [S("2026-03-01"), 0, 800]];
  var h = B.readHistory(hv, m);
  eq(Object.keys(h.months), ["2025-12", "2026-01", "2026-02", "2026-03"], "history: one month per row (a date or yyyy-mm text)");
  eq(h.months["2025-12"], { auto: 10000, medical: 5000 }, "history: Travel and Misc aren't Surprises categories on this sheet's Categories, so only Auto and Medical are read");
  ok(h.problems.length === 1 && /Travel/.test(h.problems[0]), "history: a column with amounts that isn't an averaged Surprises category is named as a problem; an empty one (Misc) isn't (" + JSON.stringify(h.problems) + ")");
  var bad = B.readHistory([["Month", "Auto"], ["", 5], [S("2026-01-01"), "x"], [S("2026-02-01"), 1], [S("2026-02-01"), 2]], m);
  eq(Object.keys(bad.months), ["2026-02"], "history: rows without a month, with a word for an amount, or a second row for a month are left out");
  eq(bad.problems.length, 3, "history: each is named");
  var sums = B.monthSums(m), led = function (ym) { return sums["auto|" + ym] || 0; };
  var ledAugNov = led("2026-08") + led("2026-09") + led("2026-10") + led("2026-11");
  var before = B.monthBudgets(m, rd.rows, "2026-12", 0.1, "2026-08");
  m.history = h;
  var dec = B.monthBudgets(m, rd.rows, "2026-12", 0.1, "2026-08");
  eq(dec.cat.auto.months, 8, "Dec 2026 Auto: Aug to Nov on the Ledger + Dec 2025 to Mar 2026 from history = 8 months (Apr to Jul skipped, not 0)");
  eq(dec.cat.auto.history, 4, "4 of them from history");
  eq(dec.cat.auto.cents, Math.round((ledAugNov + 10000 + 40000 + 0 + 0) / 8), "Dec 2026 Auto = (Ledger + history) / 8");
  var medLed = ["2026-08", "2026-09", "2026-10", "2026-11"].reduce(function (t, y) { return t + (sums["medical|" + y] || 0); }, 0);
  eq(dec.cat.medical.cents, Math.round((medLed + 5000 + 0 + 1000 + 80000) / 8), "Medical the same way (a blank cell is $0)");
  eq(dec.cat.rent.cents, before.cat.rent.cents, "Reoccurring isn't touched by the history");
  eq(B.monthBudgets(m, rd.rows, "2026-11", 0.1, "2026-08").cat.auto.cents, b11.cat.auto.cents, "Nov 2026 and earlier keep the budgets they had (history counts from Dec 2026)");
  var janPlan = B.monthBudgets(m, rd.rows, "2027-01", 0.1, "2026-08", null, "2026-12");
  eq(janPlan.cat.auto.history, 4, "January planned in December uses December's window (Dec 2025 still in)");
  var jan = B.monthBudgets(m, rd.rows, "2027-01", 0.1, "2026-08", null, "2027-01");
  eq([jan.cat.auto.months, jan.cat.auto.history], [8, 3], "on Jan 1: Jan to Dec 2026, so Dec 2025 drops out (5 Ledger months + 3 from history)");
  var apr = B.monthBudgets(m, rd.rows, "2027-04", 0.1, "2026-08", null, "2027-04");
  eq([apr.cat.auto.months, apr.cat.auto.history || 0], [8, 0], "April 2027: Apr 2026 to Mar 2027, the history is all out (Aug 2026 to Mar 2027 on the Ledger)");
  delete m.history;
  eq(B.monthBudgets(m, rd.rows, "2026-12", 0.1, "2026-08").cat.auto.cents, before.cat.auto.cents, "without the history tab, nothing changes");
})();

/* ---------- Dec 31 (Jensen): Ends and Rolls over from on Categories; Travel in Habits rolls over, Transit is Reoccurring ---------- */
(function () {
  var C2 = [["WET Design", "Income", "Income", 5000], ["Haley's Job", "Income", "Income", 3000], ["Tithe", "Tithe", "Expense", 1], ["Rent", "Reoccurring", "Expense", 1500], ["Transit", "Reoccurring", "Expense", 200],
    ["J's Food Out", "Habits", "Expense", 100, "", S("2027-01-01")], ["Restaurants", "Habits", "Expense", 230], ["Travel", "Habits", "Expense", 193.23, "", "", S("2027-01-01")], ["Auto", "Surprises", "Expense", 1]];
  var V2 = [["Landlord", "Rent", ""], ["Train", "Transit", ""], ["Hotel", "Travel", ""], ["Burger", "J's Food Out", ""], ["Diner", "Restaurants", ""], ["Payroll A", "WET Design", ""]];
  var led = [L("2026-11-03", "Train", 300, "REI"), L("2026-12-03", "Train", 500, "REI"), L("2026-11-20", "Hotel", 1000, "REI"), L("2026-12-05", "Burger", 20, "REI"),
    L("2027-01-10", "Hotel", 120, "REI"), L("2027-03-10", "Hotel", 2000, "REI"), L("2027-03-12", "Hotel", -50, "REI"), L("2027-01-04", "Payroll A", 6000, "WF Chk")];
  var mk = function (cats) { return P.buildModel({ settings: SET, vendors: V2, categories: cats, accounts: [["REI", "J", "", "", "#3B5B3A", "REI"]], ledger: led, groups: GROUPS }); }, mm = mk(C2);
  var vals = [[S("2026-12-01"), "J's Food Out", 80, ""], [S("2027-01-01"), "Travel", 500, ""], [S("2027-03-01"), "Travel", 600, ""]], rr = B.readRows(vals, mm);
  eq([rr.rows.length, rr.problems.length], [3, 0], "December's Food Out row still reads");
  var bud = function (ym, now) { return B.monthBudgets(mm, rr.rows, ym, 0.1, "2026-11", null, now); }, tr = function (ym, now) { var b = bud(ym, now).cat.travel; return [b.base, b.carry, b.cents]; };
  eq(bud("2026-12").cat.travel.cents, 19323, "December's Travel: the plain typed budget"); ok(bud("2026-12").cat.travel.carry === undefined, "and no rollover before January");
  eq(tr("2027-01"), [50000, 0, 50000], "January starts at $500: November's trip doesn't count");
  eq(tr("2027-02"), [50000, 38000, 88000], "February = 500 + (500 - 120)"); eq(tr("2027-03"), [60000, 88000, 148000], "March = 600 + 880 saved");
  eq(tr("2027-04"), [60000, -47000, 13000], "April: March spent 1,950 of 1,480, so 470 behind (a refund counts)");
  eq(tr("2027-06"), [60000, 73000, 133000], "and quiet months pay it back");
  eq(tr("2027-06", "2027-02"), [60000, 38000, 98000], "a later month counts finished months only");
  eq(bud("2027-01").cat.transit.cents, 40000, "Transit averages (300 + 500) / 2"); eq(bud("2026-12").cat.transit.cents, 20000, "typed through December");
  eq([bud("2026-12").cat["j's food out"].cents, bud("2027-01").cat["j's food out"].cents, bud("2027-01").cat["j's food out"].how], [8000, null, "none"], "Food Out ends after December");
  eq(bud("2027-01").cat.restaurants.cents, 23000, "Restaurants carries on alone");
  var bad = B.readRows([[S("2027-01-01"), "J's Food Out", 5, ""]], mm); ok(/has ended \(Categories F\)/.test(bad.problems[0]), "a budget for an ended category is called out");
  var reads = { goal: 0.5, rate: 0.1, monthly: [[S("2026-11-01")]], budgets: vals }, h = B.habitsPlan(mm, reads, "2027-03", "2027-03-05");
  eq(h.cats.map(function (c) { return [c.name, c.cents, c.avail]; }), [["Restaurants", 23000, undefined], ["Travel", 60000, 148000]], "the plan: no ended category; Travel's own month and what can be spent");
  eq(h.habits, 83000, "the plan counts $600 a month for Travel, not the savings");
  eq(B.carryText(50000, 38000), "$500.00 a month, plus $380.00 saved from earlier months.", "saved"); ok(/minus \$470\.00 overspent/.test(B.carryText(60000, -47000)), "behind");
  var names = function (ym) { var o = []; T.month(mm, ym, { bud: bud(ym) }).groups.forEach(function (g) { g.cols.forEach(function (c) { o.push(c.name); }); }); return o; };
  ok(names("2026-12").indexOf("J's Food Out") >= 0 && names("2027-01").indexOf("J's Food Out") < 0, "The Tally: the column is there in December, gone in January");
  var col = function (ym) { var x; T.month(mm, ym, { bud: bud(ym) }).groups.forEach(function (g) { g.cols.forEach(function (c) { if (c.name === "Travel") x = c; }); }); return x; };
  eq([col("2027-03").budget, col("2027-03").left, col("2027-03").over], [148000, -47000, true], "March's Left is what rolls into April");
  // a second category rolls over by its own date, on its own (Beauty, Jensen, Dec 31)
  var two = mk(C2.concat([["Beauty", "Habits", "Expense", 100, "", "", S("2027-01-01")]])), tb = B.monthBudgets(two, rr.rows, "2027-03", 0.1, "2026-11");
  eq([tb.cat.beauty.cents, tb.cat.beauty.carry, tb.cat.travel.cents], [30000, 20000, 148000], "Beauty: 100 + two unspent months; Travel unchanged beside it");
  led.push(L("2027-04-02", "Hotel", 900, "REI")); mm = mk(C2);
  eq(tr("2027-05"), [60000, -77000, -17000], "behind by more than a month"); eq([col("2027-05").pct, col("2027-05").over], [null, true], "nothing to spend: no % and already over");
  var back = mk(C2.map(function (c) { return c[0] === "J's Food Out" ? c.slice(0, 5) : c; })); eq(B.monthBudgets(back, rr.rows, "2027-01", 0.1, "2026-11").cat["j's food out"].cents, 8000, "clearing Ends brings it back with its budget");
  eq([P.categoryFor(mm, "Burger"), P.categoryFor(back, "Burger")], [null, "J's Food Out"], "a vendor's ended category isn't pre-picked");
  var hist = B.readHistory([["Month", "Auto", "Travel"], [S("2026-02-01"), 10, 10]], mm); eq([hist.problems, hist.months["2026-02"]], [[], { auto: 1000 }], "Surprises History: Travel's old totals are skipped without a warning");
})();

console.log((fail ? "FAILED " : "ok ") + pass + " passed, " + fail + " failed (test-tally)");
if (fail) process.exit(1);
