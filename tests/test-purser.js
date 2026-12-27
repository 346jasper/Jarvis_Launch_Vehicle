/* test-purser.js: The Purser's rules (js/purser-plan.js) against a small stand-in sheet (made-up vendors, budgets and amounts:
   this repo is public, so no real figures go in tests).
   Run: node tests/test-purser.js */
var P = require("../js/purser-plan.js"), C = P.COL;
var pass = 0, fail = 0;
function ok(c, what) { if (c) pass++; else { fail++; console.log("FAIL " + what); } }
function eq(a, b, what) { ok(JSON.stringify(a) === JSON.stringify(b), what + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); }
var S = P.keyToSerial;

// ---- dates and money ----
eq(S("2026-08-01"), 46235, "serial of 2026-08-01 matches the sheet");
eq(S("2026-11-29"), 46355, "serial of 2026-11-29 matches the sheet (Reconciled)");
eq(P.serialToKey(46355), "2026-11-29", "serial back to key");
eq(P.serialToKey(46355.75), "2026-11-29", "a serial with a time keeps its day");
eq(P.addDays("2026-03-01", -1), "2026-02-28", "addDays over a month end");
ok(!P.validKey("2026-02-30") && P.validKey("2028-02-29"), "validKey checks real dates");
eq(P.money(18200), "$182.00", "money"); eq(P.money(-500), "-$5.00", "money negative"); eq(P.money(123456789), "$1,234,567.89", "money commas"); eq(P.money(7), "$0.07", "money cents");
eq(P.toCents(19.21), 1921, "toCents 19.21"); eq(P.toCents(0.1 + 0.2), 30, "toCents float noise"); eq(P.toCents("x"), null, "toCents text");
[["12.34", 1234], ["$1,234.5", 123450], ["7", 700], [".99", 99], ["0.01", 1], [" 40 ", 4000]].forEach(function (c) { eq(P.parseAmount(c[0]).cents, c[1], "parseAmount " + c[0]); });
["", "0", "0.00", "12.345", "1.2.3", "abc", "-5", ".", "100000000"].forEach(function (s) { ok(!P.parseAmount(s).ok, "parseAmount refuses '" + s + "'"); });

// ---- a stand-in sheet ----
function ledgerRow(key, vendor, amt, acct, over, src, recon, who, note) {
  var r = [S(key), vendor, amt, acct, "", over || "", "", "", "", "", note || "", src || "Statement", recon == null ? S("2026-11-29") : recon, who || ""];
  return r;
}
var raw = {
  settings: [["Value"], [0.12], [0.04], [0.07], [""], [""], ["Work"], ["Jensen"], ["Haley"], [""], ["cal"], [8], [9], [7], [6], [7], [6], [42], [""], [""], [30], [40], [96], [45], ["jensen.test@example.com"], ["haley.test@example.com"]],
  vendors: [["Vallarta", "Groceries", ""], ["Als Asian", "Restaurants", ""], ["Amazon", "Amazon", ""], ["Chase Savings (tithe)", "Tithe", ""], ["WET Design payroll", "WET Design", ""], ["Chase Freedom card payment", "Transfer", ""], ["vallarta", "Misc", "a later duplicate: VLOOKUP takes the first"]],
  categories: [["WET Design", "Income", "Income", 5000], ["Tithe", "Tithe", "Expense", 500], ["Restaurants", "Habits", "Expense", 200], ["J's Food Out", "Habits", "Expense", 100],
    ["Groceries", "Habits", "Expense", 900], ["Amazon", "Habits", "Expense", 100], ["Misc", "Surprises", "Expense", 300], ["Transfer", "Transfer", "Transfer", "-"], ["Unassigned", "Surprises", "Expense", 0], ["Gifts", "Habits", "Expense", 50]],
  accounts: [["WF Chk", "J"], ["Chs Chk", "J&H"], ["Disco", "J"], ["Free", "H"], ["Amzn", "J"], ["REI", "J"]],
  ledger: [
    ledgerRow("2026-11-02", "Vallarta", 45.10, "Disco"),
    ledgerRow("2026-11-03", "VALLARTA", 20, "Disco"),                  // case differs: still Groceries
    ledgerRow("2026-11-05", "Als Asian", 60, "Disco"),
    ledgerRow("2026-11-06", "Als Asian", 30, "Disco", "J's Food Out"),  // Override
    ledgerRow("2026-11-08", "Venmo", 12, "Chs Chk"),                   // not on Vendors: Unassigned
    ledgerRow("2026-11-09", "Chase Savings (tithe)", -22.5, "Chs Chk", "Groceries"),  // tithe payback covering groceries
    ledgerRow("2026-10-30", "Vallarta", 99, "Disco"),                  // October: not in November's total
    ledgerRow("2026-11-10", "Amazon", -15, "Amzn"),                    // a refund
    ledgerRow("2026-11-12", "Taqueria Pico", 18, "Free", "Restaurants", "Haley", ""),         // merged Source: L = the name
    ledgerRow("2026-11-20", "Vallarta", 33.33, "REI", "", "Jensen", ""),
    ledgerRow("2026-11-21", "Als Asian", 41, "Disco", "", "Manual", S("2026-11-25"), "Jensen")   // reconciled; old style: L Manual, N name
  ]
};
// fill G the way the sheet does, so selfCheck has something to compare
var m = P.buildModel(raw);
eq(m.problems, [], "no model problems");
eq(m.people, { j: "Jensen", h: "Haley" }, "names from Settings B8/B9");
eq(m.emails.h, "haley.test@example.com", "emails from B25/B26");
eq(m.rows.length, 11, "11 ledger rows"); eq(m.rows[0]._row, 2, "first row is sheet row 2");
eq(m.rows.map(function (r) { return P.rowCat(m, r); }), ["Groceries", "Groceries", "Restaurants", "J's Food Out", "Unassigned", "Groceries", "Groceries", "Amazon", "Restaurants", "Groceries", "Restaurants"], "category per row (formula E then G)");
eq(P.defaultCat(m, "vallarta"), "Groceries", "first Vendors match wins, case-insensitive");
m.rows.forEach(function (r) { r[C.cat] = P.rowCat(m, r); });
eq(P.selfCheck(m), [], "self check passes when G matches");
m.rows[2][C.cat] = "Groceries"; eq(P.selfCheck(m), [4], "self check names the row whose G differs"); m.rows[2][C.cat] = "Restaurants";

// ---- month totals (the after-save line) ----
var g = P.monthSpend(m, "Groceries", "2026-11-29");
eq(g.cents, 4510 + 2000 - 2250 + 3333, "Groceries in Nov: 45.10 + 20 - 22.50 payback + 33.33, not October's 99");
eq(g.budget, 90000, "Groceries budget");
eq(P.spendLine(g), "Groceries: $75.93 of $900.00 this month", "spend line");
eq(P.monthSpend(m, "Restaurants", "2026-11-01").cents, 6000 + 1800 + 4100, "Restaurants: overrides counted where they point");
eq(P.monthSpend(m, "J's Food Out", "2026-11-15").cents, 3000, "J's Food Out from an override");
eq(P.monthSpend(m, "Amazon", "2026-11-15").cents, -1500, "a refund lowers the total");
eq(P.monthSpend(m, "Groceries", "2026-10-02").cents, 9900, "October on its own");
eq(P.spendLine(P.monthSpend(m, "Transfer", "2026-11-15")), "Transfer: not counted in spending (moves between our own accounts).", "Transfer line");
eq(P.spendLine(P.monthSpend(m, "Unassigned", "2026-11-15")), "Unassigned: $12.00 this month (no monthly budget)", "no budget line");
eq(P.spendLine(P.monthSpend(m, "Groceries", "2026-10-02"), "October 2026"), "Groceries: $99.00 of $900.00 in October 2026", "other month line");
var sum = 0; m.cats.forEach(function (c) { sum += P.monthSpend(m, c.name, "2026-11-01").cents; });
eq(sum, 4510 + 2000 + 6000 + 3000 + 1200 - 2250 - 1500 + 1800 + 3333 + 4100, "every November row counted exactly once across categories");

// ---- defaults ----
eq(P.defaultAccount(m, "Jensen"), "Disco", "Jensen: his latest Manual row (Disco, row 12, reconciled or not)");
m.rows[10][C.source] = "Statement"; eq(P.defaultAccount(m, "Jensen"), "REI", "Statement rows don't count: then REI from row 11"); m.rows[10][C.source] = "Manual";
eq(P.defaultAccount(m, "Haley"), "Free", "Haley: her last Manual account");
var empty = P.buildModel({ settings: raw.settings, vendors: raw.vendors, categories: raw.categories, accounts: raw.accounts, ledger: [] });
eq(P.defaultAccount(empty, "Jensen"), "REI", "Jensen before any entry: REI");
eq(P.defaultAccount(empty, "Haley"), "Free", "Haley before any entry: Free");
eq(P.categoryFor(m, "als asian"), "Restaurants", "vendor's own category");
eq(P.categoryFor(m, "Taqueria Pico"), "Restaurants", "not on Vendors: the override last used for it");
eq(P.categoryFor(m, "Venmo"), null, "not on Vendors, never sorted: nothing pre-picked");

// ---- suggestions ----
var s = P.suggest(m, "va", 5);
eq(s[0].name, "Vallarta", "'va' suggests Vallarta first"); eq(s[0].cat, "Groceries", "with its category"); ok(s[0].known, "and knows it's on Vendors");
eq(P.suggest(m, "asian").map(function (x) { return x.name; }), ["Als Asian"], "word-start match");
eq(P.suggest(m, "pico")[0].name, "Taqueria Pico", "past Ledger vendors are suggested too"); ok(!P.suggest(m, "pico")[0].known, "but marked not on Vendors");
eq(P.suggest(m, "").length, 0, "nothing typed, nothing suggested");
ok(P.suggest(m, "a", 3).length === 3, "limit");

// ---- validation and warnings ----
var T = "2026-11-29";
function E(o) { return Object.assign({ dateKey: T, vendor: "Vallarta", cents: 1250, refund: false, account: "REI", category: "Groceries", note: "", vendorChoice: null }, o || {}); }
eq(P.validate(m, E(), T), [], "a normal entry is fine");
eq(P.validate(m, E({ dateKey: "2026-11-30" }), T), ["The date is in the future."], "future date refused");
eq(P.validate(m, E({ category: "Unassigned" }), T).length, 1, "Unassigned can't be picked");
eq(P.validate(m, E({ category: "groceries" }), T), ["Pick a category."], "category must be the exact dropdown word");
eq(P.validate(m, E({ account: "Chase Savings" }), T), ["Pick an account."], "account must be on Accounts");
eq(P.validate(m, E({ vendor: "Trader Joes" }), T), ["New vendor: pick Always or Just this once."], "new vendor needs a choice");
eq(P.validate(m, E({ vendor: "Trader Joes", vendorChoice: "once" }), T), [], "new vendor with a choice is fine");
eq(P.validate(m, E({ cents: 0, vendor: " " }), T), ["Type the amount.", "Type the vendor."], "empty form");
eq(P.warnings(m, E(), T), [], "no warnings for a normal entry");
eq(P.warnings(m, E({ dateKey: "2026-11-20", cents: 3333 }), T), ["Jensen already entered $33.33 at Vallarta on 2026-11-20. Save another one?"], "same day, vendor and amount: double entry");
eq(P.warnings(m, E({ dateKey: "2026-11-20", cents: 3333 }), T, 11), [], "editing that row itself is not a double");
eq(P.warnings(m, E({ dateKey: "2026-11-02", cents: 4510, vendor: "vallarta" }), T)[0], "The bank statement already has $45.10 at Vallarta on 2026-11-02. Save another one?", "matches a statement row too (case-insensitive)");
eq(P.warnings(m, E({ dateKey: "2026-11-10", vendor: "Amazon", cents: 1500, refund: true }), T).length, 1, "refunds compared with their sign");
eq(P.warnings(m, E({ dateKey: "2026-11-10", vendor: "Amazon", cents: 1500 }), T).length, 0, "a purchase isn't a double of a refund");
eq(P.warnings(m, E({ cents: 100000 }), T), ["That's $1,000.00. Is the amount right?"], "big amount asks");
eq(P.warnings(m, E({ dateKey: "2026-10-28" }), T), ["The date is more than a month ago (2026-10-28)."], "old date asks");

// ---- rows written ----
var r1 = P.newRow(m, E({ vendor: "vallarta", note: "  milk  " }), "Jensen");
eq(r1, [S(T), "Vallarta", 12.5, "REI", null, null, null, null, null, null, "milk", "Jensen", null], "known vendor, own category: Vendors spelling, no Override, formula columns and M left alone, L = the name, A to M only");
var r2 = P.newRow(m, E({ category: "Gifts", refund: true }), "Haley");
eq([r2[C.amount], r2[C.override], r2[C.source], r2.length], [-12.5, "Gifts", "Haley", 13], "changed category = Override; refund negative");
eq(P.newRow(m, E({ vendor: "Trader  Joes ", vendorChoice: "always" }), "Jensen")[C.override], null, "Always: no Override (the new Vendors row sorts it)");
eq(P.newRow(m, E({ vendor: "Trader Joes", vendorChoice: "always" }), "Jensen")[C.vendor], "Trader Joes", "vendor name tidied");
eq(P.vendorRow(m, E({ vendor: "Trader Joes", vendorChoice: "always" }), "Jensen", T), ["Trader Joes", "Groceries", "Added from the Purser by Jensen, 2026-11-29."], "Always adds a Vendors row");
eq(P.vendorRow(m, E({ vendor: "Trader Joes", vendorChoice: "once" }), "Jensen", T), null, "Just this once adds none");
eq(P.newRow(m, E({ vendor: "Trader Joes", vendorChoice: "once" }), "Jensen")[C.override], "Groceries", "Just this once = Override");
eq(P.vendorRow(m, E({ vendorChoice: "always" }), "Jensen", T), null, "a known vendor is never added again");
[r1, r2].forEach(function (r, i) { [C.defCat, C.cat, C.group, C.kind, C.month, C.recon].forEach(function (c) { ok(r[c] === null, "row " + i + " never writes column " + "ABCDEFGHIJKLMN"[c]); }); });
var ec = P.editCells(m, E({ category: "Gifts", note: "" }), 12);
eq(ec, [{ range: "Ledger!A12:D12", values: [[S(T), "Vallarta", 12.5, "REI"]] }, { range: "Ledger!F12", values: [["Gifts"]] }, { range: "Ledger!K12", values: [[""]] }], "edit writes A to D, F and K only");
eq(P.editCells(m, E(), 12)[1].values, [[""]], "edit back to the vendor's own category clears F");

// ---- edit / delete safety ----
ok(P.editable(m.rows[8]) && P.editable(m.rows[9]), "unreconciled Manual rows are editable");
ok(!P.editable(m.rows[10]), "a reconciled Manual row is not");
ok(!P.editable(m.rows[0]), "a Statement row is not");
eq(P.recent(m, 8).map(function (r) { return r._row; }), [12, 11, 10], "recent: Manual rows only, newest first");
// ---- merged Source (Dec 2026): who typed a row ----
eq(m.rows.map(P.whoOf).slice(7), ["", "Haley", "Jensen", "Jensen"], "whoOf: Statement = nobody; L name; old L Manual reads N");
var odd = ledgerRow("2026-11-22", "X", 1, "REI", "", "Manual", "", "");
eq([P.whoOf(odd), P.isManual(odd)], ["Someone", true], "old Manual row with no N still counts as typed");
var blankL = ledgerRow("2026-11-22", "X", 1, "REI", "", " ", ""); blankL[C.source] = "";
eq([P.whoOf(blankL), P.isManual(blankL), P.editable(blankL)], ["", false, false], "blank L: not a typed row, not editable");
eq(P.warnings(m, E({ dateKey: "2026-11-12", vendor: "Taqueria Pico", cents: 1800 }), T)[0].slice(0, 23), "Haley already entered $", "double-entry warning names the person from L");
var e9 = P.toEntry(m, m.rows[8]);
eq(e9, { dateKey: "2026-11-12", vendor: "Taqueria Pico", cents: 1800, refund: false, account: "Free", category: "Restaurants", note: "", vendorChoice: null }, "row back to the form");
eq(P.toEntry(m, m.rows[7]).refund, true, "a negative row opens as a refund");
var cached = m.rows[9];
var fresh = P.buildModel({ ledger: raw.ledger.slice(1) }).rows;          // a row above was deleted on the other phone
eq(P.locate(fresh, cached), { row: 10 }, "found again one row up after a delete above");
var changed = P.buildModel({ ledger: raw.ledger.map(function (r, i) { return i === 9 ? r.slice(0, 2).concat([99]).concat(r.slice(3)) : r; }) }).rows;
ok(!!P.locate(changed, cached).why, "changed on the other phone: refused");
var twice = P.buildModel({ ledger: raw.ledger.concat([raw.ledger[9]]) }).rows;
eq(P.locate(twice, cached), { row: 11 }, "two identical rows: the one where it was");
var twice2 = P.buildModel({ ledger: [raw.ledger[0]].concat(raw.ledger.slice(9, 10), raw.ledger.slice(9, 10)) }).rows;
ok(!!P.locate(twice2, cached).why, "two identical rows, neither where it was: refused");

// ---- the Ledger tab (Round 2): rows as the list shows them, sorting, filters, the time window ----
var L = P.buildModel({
  settings: raw.settings,
  vendors: [["Vallarta", "Groceries"], ["Als Asian", "Restaurants"], ["Chase Savings (tithe)", "Tithe"], ["WET Design payroll", "WET Design"],
    ["Chase Freedom card payment", "Transfer"], ["Webull", "To Webull"], ["Corner Store", "Gifts"]],
  categories: [["WET Design", "Income", "Income", 5000], ["Spectrum", "Reoccurring", "Expense", 100], ["Laundry", "Reoccuring", "Expense", 10],
    ["Gifts", "Habits", "Expense", 50], ["Groceries", "Habits", "Expense", 900], ["Restaurants", "Habits", "Expense", 200], ["Misc", "Surprises", "Expense", 300],
    ["Unassigned", "Surprises", "Expense", 0], ["Tithe", "Tithe", "Expense", 500], ["Church gift", "Giving", "Expense", 0], ["Transfer", "Transfer", "Transfer", "-"],
    ["To Webull", "Savings", "Savings", "-"]],
  accounts: [["WF Chk", "J", "Checking", "", "#aa2233", "WF"], ["Chs Chk", "J&H", "Checking", "", "#113377", "Chs"], ["Disco", "J", "Credit card", "", "nope", "Disc"],
    ["Free", "H", "Credit card", "", "#66BBEE", ""], ["REI", "J", "Credit card", "", "#335533", "REI"]],
  groups: [["Savings", "#444444", 7], ["Income", "#229944", 1], ["Reoccurring", "#EEAA00", "2"], ["Habits", "#EE7711", 3], ["Surprises", "#DD2222", 4],
    ["Tithe", "#6644DD", 5], ["Transfer", "#888888", 6]],
  ledger: [
    ledgerRow("2026-11-30", "Vallarta", 40, "REI"),                                      // 2 statement, out
    ledgerRow("2026-11-30", "Als Asian", 25, "Disco", "", "Jensen", ""),                // 3 Jensen, editable
    ledgerRow("2026-11-30", "Corner Store", -8, "Free", "", "Haley", ""),               // 4 Haley refund: in, hollow
    ledgerRow("2026-11-30", "Vallarta", 10, "Chs Chk"),                                 // 5 same day, Chs before REI and Disco
    ledgerRow("2026-11-29", "WET Design payroll", 2000, "WF Chk"),                      // 6 income: in, not hollow
    ledgerRow("2026-11-29", "Chase Freedom card payment", 300, "Chs Chk"),              // 7 transfer out
    ledgerRow("2026-11-29", "Chase Freedom card payment", -300, "Free"),                // 8 transfer into the card: in, not hollow
    ledgerRow("2026-11-28", "Chase Savings (tithe)", -15, "Chs Chk"),                   // 9 tithe payback: refund
    ledgerRow("2026-11-28", "Zelle side work", -70, "Chs Chk"),                         // 10 Unassigned money in: refund
    ledgerRow("2026-11-28", "Webull", 500, "WF Chk"),                                   // 11 savings out
    ledgerRow("2026-11-27", "Als Asian", 12, "Disco", "", "Jensen", S("2026-11-29")),   // 12 Jensen, reconciled: locked
    ledgerRow("2026-11-27", "Laundromat", 4, "Chs Chk", "Laundry", "Manual", "", "Haley"), // 13 old Manual + N row, old group word
    ledgerRow("2026-10-01", "Vallarta", 5, "REI"),                                      // 14 first day of the 3-month window
    ledgerRow("2026-09-30", "Vallarta", 6, "REI"),                                      // 15 one day before it
    ledgerRow("2023-01-05", "Vallarta", 7, "REI"),                                      // 16 within 4 years of 2026-12-01
    ledgerRow("2022-11-30", "Vallarta", 8, "REI"),                                      // 17 just older than 4 years
    ["", "No date shop", 3, "REI", "", "", "", "", "", "", "", "Jensen", ""],           // 18 no date
    ledgerRow("2026-11-29", "Church", 20, "Chs Chk", "Church gift")                     // 19 old group word Giving
  ]
});
var byRow = {}; L.rows.forEach(function (r) { byRow[r._row] = P.ledgerItem(L, r); });
eq(L.groups.map(function (g) { return g.name; }), ["Income", "Reoccurring", "Habits", "Surprises", "Tithe", "Transfer", "Savings"], "Groups sorted by C Order (a text \"2\" counts)");
eq(P.filterGroups(L), ["Income", "Reoccurring", "Habits", "Surprises", "Tithe", "Other"], "filter chips: the main groups (Tithe its own since Dec 10) then Other, in Groups order");
eq([P.groupColor(L, "Habits"), P.groupColor(L, "Tithe"), P.groupColor(L, "Other"), P.groupColor(L, "Nope")], ["#EE7711", "#6644DD", "#888888", ""], "chip colors from Groups B; Tithe its own, Other takes Transfer's (Dec 10)");
// Dec 27: the live Groups order puts Attention needed (5) before Transfer (7); Other still takes Transfer's grey, and with no
// Transfer group its first member's
(function () {
  var G = { groups: [{ name: "Income", color: "#229944" }, { name: "Attention needed", color: "#0C8599" }, { name: "Tithe", color: "#6644DD" }, { name: "Transfer", color: "#888888" }] };
  eq([P.groupColor(G, "Other"), P.groupColor({ groups: [{ name: "Attention needed", color: "#0C8599" }] }, "Other")], ["#888888", "#0C8599"], "Other = Transfer's color even when Attention needed comes first; else its first member's");
  eq(P.filterGroups(G), ["Income", "Tithe", "Reoccurring", "Habits", "Surprises", "Other"], "Attention needed is under Other, and Other comes last");
})();
eq([P.pickerColor(L, "Other"), P.pickerColor(L, "Habits"), P.pickerColor({ groups: [] }, "Habits", L.groups)], ["#888888", "#EE7711", "#EE7711"], "picker colors: Other = Transfer, groups from another read when the model has none");
eq(L.accounts.map(function (a) { return a.color; }), ["#AA2233", "#113377", "", "#66BBEE", "#335533"], "card colors from Accounts E; a non-hex value is ignored");
eq(["WF Chk", "Free", "Nowhere Card"].map(function (a) { return P.shortOf(L, a); }), ["WF", "Free", "Nowh"], "short names from Accounts F, else the first 4 letters");
eq([P.inkOn("#66BBEE"), P.inkOn("#222833"), P.inkOn("#EEAA00"), P.inkOn("#DD6611"), P.inkOn("bad")], ["#111111", "#ffffff", "#111111", "#ffffff", "#ffffff"], "chip text: white at 3:1 contrast, else dark");
function sig(it) { return [it.dir, it.refund, it.badge, it.category, it.group]; }
eq(sig(byRow[2]), ["out", false, "lock", "Groceries", "Habits"], "statement purchase: out, lock");
eq(sig(byRow[3]), ["out", false, "J", "Restaurants", "Habits"], "Jensen's entry: J");
eq(sig(byRow[4]), ["in", true, "H", "Gifts", "Habits"], "Haley's refund: in, hollow, H");
eq(sig(byRow[6]), ["in", false, "lock", "WET Design", "Income"], "paycheck: in, not a refund");
eq(sig(byRow[7]), ["out", false, "lock", "Transfer", "Transfer"], "transfer out of checking: out");
eq(sig(byRow[8]), ["in", false, "lock", "Transfer", "Transfer"], "card payment landing on the card: in, never hollow");
eq(sig(byRow[9]), ["in", true, "lock", "Tithe", "Tithe"], "tithe payback: a refund");
eq(sig(byRow[10]), ["in", true, "lock", "Unassigned", "Surprises"], "Unassigned money in: a refund until sorted");
eq(sig(byRow[11]), ["out", false, "lock", "To Webull", "Savings"], "to Webull: out");
eq(sig(byRow[12]), ["out", false, "lock", "Restaurants", "Habits"], "Jensen's reconciled entry: lock");
eq(sig(byRow[13]), ["out", false, "H", "Laundry", "Reoccurring"], "old Manual + N row: H; old Reoccuring word lands in Reoccurring");
eq([byRow[19].group, byRow[19].fgroup], ["Tithe", "Tithe"], "old Giving word lands in Tithe, under its own Tithe chip");
eq([byRow[12].reconciled, byRow[3].reconciled, byRow[18].dateKey], ["2026-11-29", "", ""], "reconciled date read back; a row with no date has no key");
eq([P.windowStart("2026-12-01", 0), P.windowStart("2026-01-20", 0), P.windowStart("2026-12-01", 1), P.windowStart("2026-12-01", 2), P.windowStart("2028-02-29", 1)],
  ["2026-10-01", "2025-11-01", "2022-12-01", "2018-12-01", "2024-02-28"], "windows: this month + 2 before; then 4 years, then 4 more");
function rowsOf(f) { return P.ledgerList(L, f, "2026-12-01").items.map(function (it) { return it.sheetRow; }); }
var first = P.ledgerList(L, {}, "2026-12-01");
eq(first.items.map(function (it) { return it.sheetRow; }), [5, 3, 4, 2, 6, 19, 11, 10, 9, 13, 12, 14, 18],
  "first open: newest first, then card (Accounts order), category (Categories order), vendor; Oct 1 on; transfers hidden; no-date row last");
eq([first.start, first.older, first.hiddenTransfers, first.total], ["2026-10-01", 3, 2, 16], "window start, older rows waiting, transfers hidden, total");
eq(rowsOf({ level: 1 }).slice(-3), [15, 16, 18], "Show all: back to 2022-12-01 (2023 row in, 2022-11-30 out)");
eq(P.ledgerList(L, { level: 1 }, "2026-12-01").older, 1, "one row older than 4 years waits for Show more");
eq(rowsOf({ level: 2 }).length, 16, "Show more: 4 more years, everything but transfers");
eq(rowsOf({ group: "Other" }), [7, 8, 11], "Other: Transfer and Savings together, transfers included (Dec 10)");
eq(rowsOf({ group: "Tithe" }), [19, 9], "Tithe: its own chip, deposits and paybacks");
eq(rowsOf({ group: "Habits" }), [5, 3, 4, 2, 12, 14], "Habits only");
eq(rowsOf({ group: "Reoccurring" }), [13], "Reoccurring (old spelling included)");
eq(rowsOf({ group: "Surprises", cat: "Unassigned" }), [10, 18], "a category inside a group (the no-date shop is Unassigned too)");
eq(rowsOf({ cat: "Transfer" }), [7, 8], "the Transfer category shows transfers");
eq(rowsOf({ account: "Chs Chk" }), [5, 19, 10, 9, 13], "card filter (transfers still hidden)");
eq(rowsOf({ source: "Jensen" }), [3, 12, 18], "source Jensen: his rows, reconciled ones too");
eq(rowsOf({ source: "Haley" }), [4, 13], "source Haley, old Manual + N row included");
eq(rowsOf({ source: "Statement" }).indexOf(3), -1, "source Statement leaves our own rows out");
eq(rowsOf({ q: "vall" }), [5, 2, 14], "vendor search, any case");
eq(rowsOf({ month: "2026-09" }), [15], "a picked month shows that month whatever the window");
eq(rowsOf({ month: "2022-11" }), [17], "even an old one");
eq(P.ledgerMonths(L).slice(0, 3), ["2026-11", "2026-10", "2026-09"], "month list newest first");
eq(P.ledgerList(P.buildModel({ ledger: [] }), {}, "2026-12-01").items, [], "an empty Ledger lists nothing");

// ---- this month's net (Dec 10): income minus expenses by Kind, tithe included, transfers and To Webull nowhere ----
(function () {
  var N = P.buildModel({ settings: [[""], [""], [""], [""], [""], [""], ["Work"], ["Jensen"], ["Haley"]],
    vendors: [["Pay Co", "WET Design"], ["Shop", "Groceries"], ["Card pay", "Transfer"], ["Broker", "To Webull"], ["Savings", "Tithe"]],
    categories: [["WET Design", "Income", "Income", 1], ["Groceries", "Habits", "Expense", 1], ["Transfer", "Transfer", "Transfer", "-"], ["To Webull", "Savings", "Savings", "-"], ["Tithe", "Tithe", "Expense", 1], ["Unassigned", "Surprises", "Expense", 0]],
    accounts: [["Chs Chk"]],
    ledger: [[P.keyToSerial("2026-12-02"), "Pay Co", 1000, "Chs Chk", "", "", "", "", "", "", "", "Statement", ""],
             [P.keyToSerial("2026-12-03"), "Shop", 120.5, "Chs Chk", "", "", "", "", "", "", "", "Jensen", ""],
             [P.keyToSerial("2026-12-04"), "Shop", -20.5, "Chs Chk", "", "", "", "", "", "", "", "Jensen", ""],
             [P.keyToSerial("2026-12-04"), "Card pay", 500, "Chs Chk", "", "", "", "", "", "", "", "Statement", ""],
             [P.keyToSerial("2026-12-05"), "Broker", 300, "Chs Chk", "", "", "", "", "", "", "", "Statement", ""],
             [P.keyToSerial("2026-12-05"), "Savings", 100, "Chs Chk", "", "", "", "", "", "", "", "Statement", ""],
             [P.keyToSerial("2026-12-06"), "Mystery", 50, "Chs Chk", "", "", "", "", "", "", "", "Statement", ""],
             [P.keyToSerial("2026-11-30"), "Shop", 999, "Chs Chk", "", "", "", "", "", "", "", "Statement", ""]] });
  eq(P.monthNet(N, "2026-12"), 100000 - 12050 + 2050 - 10000 - 5000, "net: income − expenses (a refund adds back, tithe and Unassigned count, transfers and To Webull don't)");
  eq(P.monthNet(N, "2027-01"), null, "a month with no rows: null");
})();

console.log("test-purser: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
