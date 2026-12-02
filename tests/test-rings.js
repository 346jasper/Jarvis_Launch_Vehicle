/* test-rings.js: the Cover's Round 4 rules (js/purser-rings.js) on a made-up stand-in sheet (this repo is public: no
   real figures). The rings are checked against an independent copy of the Monthly tab's SUMIFS formulas (Spec, Monthly),
   so a finished month on the page must equal Monthly. Run: node tests/test-rings.js */
var P = require("../js/purser-plan.js"), G = require("../js/purser-rings.js");
var pass = 0, fail = 0;
function ok(c, what) { if (c) pass++; else { fail++; console.log("FAIL " + what); } }
function eq(a, b, what) { ok(JSON.stringify(a) === JSON.stringify(b), what + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); }
var S = P.keyToSerial, TODAY = "2026-12-05";

var CATS = [["WET Design", "Income", "Income", 5000], ["Haley's Job", "Income", "Income", 3000], ["Passive", "Income", "Income", "-"],
  ["Tithe", "Tithe", "Expense", 800], ["Rent", "Reoccurring", "Expense", 1500], ["Subscriptions", "Reoccurring", "Expense", 50],
  ["Groceries", "Habits", "Expense", 600], ["Restaurants", "Habits", "Expense", 200], ["Auto", "Surprises", "Expense", 300],
  ["Transfer", "Transfer", "Transfer", "-"], ["To Webull", "Savings", "Savings", "-"], ["Unassigned", "Surprises", "Expense", 0],
  ["Surprise income", "Income", "Income", "-"]];
var VENDORS = [["Payroll A", "WET Design"], ["Payroll B", "Haley's Job"], ["Landlord", "Rent"], ["Streamer", "Subscriptions"], ["Market", "Groceries"],
  ["Diner", "Restaurants"], ["Garage", "Auto"], ["Card payment", "Transfer"], ["Broker", "To Webull"], ["Chase Savings (tithe)", "Tithe"], ["Rent Co", "Passive"]];
var GROUPS = [["Income", "#2F9E44", 1], ["Reoccurring", "#FAB005", 2], ["Habits", "#FD7E14", 3], ["Surprises", "#E03131", 4], ["Tithe", "#7048E8", 5], ["Transfer", "#868E96", 6], ["Savings", "#495057", 7]];
function L(k, vendor, amt, acct, over, src) { return [S(k), vendor, amt, acct, "", over || "", "", "", "", "", "", src || "Statement", ""]; }
var ledger = [
  L("2026-09-01", "Landlord", 1500, "WF Chk"), L("2026-09-03", "Market", 82.15, "Amzn"), L("2026-09-03", "Market", 12.4, "Amzn"),
  L("2026-09-10", "Diner", 45.5, "REI"), L("2026-09-15", "Payroll A", 2500, "WF Chk"), L("2026-09-30", "Payroll B", 1400, "Chs Chk"),
  L("2026-09-12", "Chase Savings (tithe)", 390, "Chs Chk"), L("2026-09-20", "Chase Savings (tithe)", -25.5, "Chs Chk"),
  L("2026-09-21", "Chase Savings (tithe)", 300, "Chs Chk", "Transfer"),      // loan payback: Transfer, not deposited
  L("2026-09-22", "Chase Savings (tithe)", -300, "Chs Chk", "Transfer"),
  L("2026-09-05", "Card payment", 800, "WF Chk"), L("2026-09-06", "Broker", 1000, "WF Chk"),
  L("2026-09-07", "Mystery shop", 19.99, "REI"),                             // Unassigned → Surprises
  L("2026-09-08", "Market", -8.25, "Amzn"),                                  // a refund
  L("2026-09-09", "Garage", 640, "WF Chk"), L("2026-09-11", "Gift shop", 30, "REI", "restaurants"),   // Override in lower case
  L("2026-10-01", "Landlord", 1500, "WF Chk"), L("2026-10-02", "Market", 70, "Amzn"), L("2026-10-15", "Payroll A", 2600, "WF Chk"),
  L("2026-10-20", "Rent Co", 1000, "Chs Chk"), L("2026-10-21", "Refund check", 300, "Chs Chk", "Surprise income"),
  L("2026-11-01", "Landlord", 1500, "WF Chk"), L("2026-11-30", "Market", 50, "Amzn"),
  L("2026-12-02", "Market", 20, "Amzn", "", "Jensen"), L("2026-12-09", "Market", 99, "Amzn", "", "Haley"),   // a future-dated typed row
  ["", "No date", 5, "REI", "", "", "", "", "", "", "", "Jensen", ""], [S("2026-09-04"), "Text amount", "abc", "REI", "", "", "", "", "", "", "", "Jensen", ""]
];
var m = P.buildModel({ settings: [[""], [""], [""], [""], [""], [""], ["Work"], ["Jensen"], ["Haley"]], vendors: VENDORS, categories: CATS,
  accounts: [["WF Chk", "J", "", "", "#C8102E", "WF"], ["Chs Chk", "J&H", "", "", "#0B3D91", "Chs"], ["Amzn", "J", "", "", "#232F3E", "Amzn"], ["REI", "J", "", "", "#3B5B3A", "REI"]],
  ledger: ledger, groups: GROUPS });

// ---- an independent copy of the Monthly formulas (Spec, Monthly): G = F or VLOOKUP(B, Vendors), H/I = VLOOKUP(G, Categories) ----
function lc(s) { return String(s).toLowerCase(); }
function sheetRow(r) {
  if (typeof r[0] !== "number" || typeof r[2] !== "number") return null;
  var v = VENDORS.filter(function (x) { return lc(x[0]) === lc(r[1]); })[0], g = r[5] !== "" ? r[5] : (v ? v[1] : "Unassigned");
  var c = CATS.filter(function (x) { return lc(x[0]) === lc(g); })[0];
  return { j: P.serialToKey(r[0]).slice(0, 7), b: r[1], c: Math.round(r[2] * 100), f: r[5], g: g, h: c ? c[1] : "", i: c ? c[2] : "" };
}
function sumifs(ym, test) { return ledger.map(sheetRow).filter(function (x) { return x && x.j === ym && test(x); }).reduce(function (s, x) { return s + x.c; }, 0); }
function monthly(ym) {
  return { L: sumifs(ym, function (x) { return lc(x.g) === "wet design" || lc(x.g) === "haley's job"; }), R: sumifs(ym, function (x) { return lc(x.g) === "passive"; }),
    N: sumifs(ym, function (x) { return x.h === "Reoccurring" && x.i === "Expense"; }), O: sumifs(ym, function (x) { return x.h === "Habits" && x.i === "Expense"; }),
    P: sumifs(ym, function (x) { return x.h === "Surprises" && x.i === "Expense"; }), Q: sumifs(ym, function (x) { return x.h === "Tithe" && x.i === "Expense"; }),
    S: sumifs(ym, function (x) { return lc(x.g) === "surprise income"; }), E: sumifs(ym, function (x) { return x.i === "Savings"; }),
    V: sumifs(ym, function (x) { return lc(x.b) === "chase savings (tithe)" && x.c > 0 && lc(x.f) !== "transfer"; }) };
}
["2026-09", "2026-10", "2026-11", "2026-12"].forEach(function (ym) {
  var r = G.monthRings(m, ym, 0.1), w = monthly(ym), by = {};
  r.rings.forEach(function (x) { by[x.group] = x.cents; });
  eq(by.Income, w.L + w.R, ym + " Income ring = Monthly L + R");
  eq(by.Reoccurring, w.N, ym + " Reoccurring = N"); eq(by.Habits, w.O, ym + " Habits = O"); eq(by.Surprises, w.P, ym + " Surprises = P");
  eq(r.tithe.net, w.Q, ym + " tithe net = Q"); eq(r.tithe.deposited, w.V, ym + " deposited = V"); eq(r.tithe.jobs, w.L, ym + " checks = L");
  eq(r.extra.surpriseIncome, w.S, ym + " surprise income = S"); eq(r.extra.savings, w.E, ym + " to Webull = E");
});
var sep = G.monthRings(m, "2026-09", 0.1);
eq(sep.rings.map(function (r) { return r.group; }), ["Income", "Reoccurring", "Habits", "Surprises"], "four rings in Groups C order");
eq(sep.rings.map(function (r) { return r.color; }), ["#2F9E44", "#FAB005", "#FD7E14", "#E03131"], "ring colors from Groups B");
eq(sep.rings[0].budget, 800000, "Income budget = WET Design + Haley's Job (Passive has none)");
eq(sep.rings[1].budget, 155000, "Reoccurring budget = its Expense categories");
eq(sep.rings[3].budget, 30000, "Surprises budget: Unassigned adds $0");
eq(sep.rings[3].cents, 64000 + 1999, "Surprises includes Unassigned");
eq(sep.rings[2].cents, 8215 + 1240 + 4550 - 825 + 3000, "Habits: refund subtracts, lower-case Override counts");
eq(sep.tithe.deposited, 39000, "deposited leaves out the paybacks and the Transfer round trip");
eq(sep.tithe.net, 39000 - 2550, "net tithe = deposits minus paybacks");
eq(sep.tithe.quota, 39000, "quota = 10% of J's and H's checks");
eq(Math.round(sep.tithe.pct), 100, "tithe at 100%");
eq(G.monthRings(m, "2026-09", null).tithe.quota, null, "no tithe rate → no target");
eq(sep.rings[2].cats.filter(function (c) { return c.name === "Restaurants"; })[0], { name: "Restaurants", cents: 7550, budget: 20000 }, "category list for a ring");
eq(sep.rings[0].cats.map(function (c) { return [c.name, c.cents]; }), [["WET Design", 250000], ["Haley's Job", 140000], ["Passive", 0]], "Income ring's categories");
var oct = G.monthRings(m, "2026-10", 0.1);
eq(oct.rings[0].cents, 260000 + 100000, "October Income includes Passive");
eq(oct.extra.surpriseIncome, 30000, "Surprise income on its own line, not the ring");
eq(G.ringMonths(m, TODAY), ["2026-09", "2026-10", "2026-11", "2026-12"], "arrows from the first Ledger month to this month");
eq(G.ringMonths(m, TODAY, "2026-10"), ["2026-10", "2026-11", "2026-12"], "never before the first Monthly row");
eq(G.ringMonths(m, TODAY, "2026-08"), ["2026-09", "2026-10", "2026-11", "2026-12"], "a Monthly row before the Ledger's first month changes nothing");
eq(G.ringMonths(m, TODAY, "2027-03"), ["2026-12"], "a Monthly tab that starts later still shows this month");
eq(G.queueCounts(m), { unassigned: 3, paybacks: 1 }, "queue counts: Unassigned rows; Tithe rows with a minus (an Override Transfer payback is not Tithe)");

// ---- seismograph ----
var ST = [{ account: "WF Chk", fromK: "2026-08-01", toK: "2026-08-31" }, { account: "WF Chk", fromK: "2026-09-01", toK: "2026-09-30" },
  { account: "WF Chk", fromK: "2026-10-01", toK: "2026-10-31" }, { account: "Amzn", fromK: "2026-08-19", toK: "2026-09-18" },
  { account: "Amzn", fromK: "2026-09-19", toK: "2026-10-18" }, { account: "Amzn", fromK: "2026-10-19", toK: "2026-11-18" }];
var z1 = G.seismo(m, ST, TODAY, 1), z3 = G.seismo(m, ST, TODAY, 3), z9 = G.seismo(m, ST, TODAY, 9);
eq([z1.days.length, z1.days[0], z1.days[30]], [31, "2026-12-01", "2026-12-31"], "1 month = this calendar month");
eq([z3.days.length, z3.days[0]], [30 + 31 + 31, "2026-10-01"], "3 months = this month and the 2 before");
eq([z9.days.length, z9.days[0]], [275, "2026-04-01"], "9 months = this month and the 8 before");
eq(z3.cards.map(function (c) { return c.short; }), ["WF", "Chs", "Amzn", "REI"], "one line per account, Accounts order");
var wf9 = z9.cards[0];
function day(card, k) { return card.days.filter(function (d) { return d.k === k; })[0]; }
eq([day(wf9, "2026-09-01").cents, day(wf9, "2026-09-01").n], [150000, 1], "rent day");
eq(day(wf9, "2026-09-05").n, 0, "card payment (Transfer) not counted");
eq(day(wf9, "2026-09-06").n, 0, "to Webull (Savings) not counted");
eq(day(wf9, "2026-09-15").n, 0, "paycheck not counted");
eq(day(z9.cards[1], "2026-09-12").n, 0, "tithe deposit not counted");
eq([day(z9.cards[2], "2026-09-03").cents, day(z9.cards[2], "2026-09-03").n], [9455, 2], "two entries on one day add up");
eq(day(z9.cards[2], "2026-09-08").n, 0, "a refund is not a stripe");
eq([day(z9.cards[3], "2026-09-07").n, day(z9.cards[3], "2026-09-11").n], [1, 1], "Unassigned and an Override count as spending");
eq([day(wf9, "2026-09-10").statement, day(wf9, "2026-11-10").statement, day(z9.cards[1], "2026-09-10").statement], [true, false, false], "statement-backed days");
eq([day(z1.cards[2], "2026-12-05").future, day(z1.cards[2], "2026-12-06").future], [false, true], "days after today are future");
eq(day(z1.cards[2], "2026-12-09").n, 1, "a future-dated row still sits on its day (drawn only once the day comes)");
eq(wf9.ghostMonths, ["2026-08", "2026-09", "2026-10"], "WF: 3 months fully on statements");
eq(z9.cards[2].ghostMonths, ["2026-09", "2026-10"], "Amzn: Aug and Nov only partly covered → 2 months");
eq(day(wf9, "2026-11-01").ghost, Math.round(300000 / 3), "WF ghost on the 1st = average of Aug 0, Sep 1500, Oct 1500");
eq(day(z9.cards[2], "2026-11-03").ghost, null, "no ghost with fewer than 3 months");
eq(day(wf9, "2026-11-30").ghost, 0, "ghost of a quiet day is 0");
var wfDec = day(z1.cards[0], "2026-12-31").ghost; eq(wfDec, 0, "day 31 averages only months that have it");
eq(G.height(0), 0, "no height for $0"); eq(G.height(200000), 1, "full height at $2,000"); eq(G.height(900000), 1, "capped above");
ok(Math.abs(G.height(10000) - Math.log(101) / Math.log(2001)) < 1e-12, "log(1 + $) height");
eq([G.shade(0), G.shade(1), G.shade(4), G.shade(5), G.shade(9)], [0, 1, 4, 5, 5], "5 shade steps, 5+ = last");
eq([G.addMonths("2026-01", -1), G.addMonths("2026-12", 1), G.daysIn("2028-02")], ["2025-12", "2027-01", 29], "month math");
// a 12-month limit: a fully covered month 13 months back does not count
var old = [{ account: "REI", fromK: "2025-10-01", toK: "2025-11-30" }, { account: "REI", fromK: "2026-06-01", toK: "2026-07-31" }];
eq(G.seismo(m, old, TODAY, 1).cards[3].ghostMonths, ["2026-06", "2026-07"], "only the last 12 finished months count toward the ghost");

console.log("test-rings: " + pass + " passed, " + fail + " failed");
if (fail) process.exit(1);
