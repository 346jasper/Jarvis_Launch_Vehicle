/* test-reconcile.js: Reconcile's rules (js/purser-reconcile.js) on a made-up stand-in sheet and made-up statements
   (this repo is public: no real figures). Run: node tests/test-reconcile.js */
var P = require("../js/purser-plan.js"), R = require("../js/purser-reconcile.js"), C = P.COL;
var pass = 0, fail = 0;
function ok(c, what) { if (c) pass++; else { fail++; console.log("FAIL " + what); } }
function eq(a, b, what) { ok(JSON.stringify(a) === JSON.stringify(b), what + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); }
var S = P.keyToSerial, TODAY = "2026-12-12";

// ---- parsing ----
eq(R.toCentsAny(48.12), 4812, "cents from a number"); eq(R.toCentsAny("-$1,905.12"), -190512, "cents from text"); eq(R.toCentsAny("(12.50)"), -1250, "cents in brackets");
eq(R.toCentsAny("abc"), null, "no cents from words"); eq(R.toKey(S("2026-12-03")), "2026-12-03", "date from a serial"); eq(R.toKey("2026-12-03"), "2026-12-03", "date from text"); eq(R.toKey("12/3/26"), "", "other date text refused");

// ---- stand-in sheet ----
var who = 0;
function L(key, vendor, amt, acct, src, recon, over) {   // a Ledger row A to M
  return [S(key), vendor, amt, acct, "", over || "", "", "", "", "", "", src || "Jensen", recon || ""];
}
function model(ledger) {
  return P.buildModel({
    settings: [[""], [""], [""], [""], [""], [""], ["Work"], ["Jensen"], ["Haley"]],
    vendors: [["Trader Joes", "Groceries"], ["Spotify", "Subscriptions"], ["Card payment", "Transfer"], ["Payroll", "WET Design"], ["Blue Bottle", "Coffee"], ["Corner Cafe", "Coffee"]],
    categories: [["WET Design", "Income", "Income", 1], ["Groceries", "Habits", "Expense", 1], ["Coffee", "Habits", "Expense", 1], ["Subscriptions", "Reoccurring", "Expense", 1],
      ["Transfer", "Transfer", "Transfer", "-"], ["Unassigned", "Surprises", "Expense", 0], ["Restaurants", "Habits", "Expense", 1]],
    accounts: [["WF Chk"], ["Chs Chk"], ["Amzn"], ["REI"]],
    ledger: ledger
  });
}
var ledger = [
  L("2026-11-01", "Old statement row", 5, "REI", "Statement", S("2026-11-29")),    // row 2: locked, never a candidate
  L("2026-12-03", "Trader Joes", 41.82, "REI"),            // row 3: different amount from the bank's 48.12
  L("2026-11-20", "Corner Cafe", 6.5, "REI"),              // row 4: never on the statement
  L("2026-12-01", "Spotify", 18.99, "REI"),                // row 5: one of a double charge
  L("2026-12-02", "Cafe A", 10, "REI"),                    // row 6: $10 two days... see below
  L("2026-12-05", "Cafe B", 10, "REI"),                    // row 7
  L("2026-12-07", "Book", 20, "REI"),                      // row 8: equally close (−1)
  L("2026-12-09", "Book", 20, "REI"),                      // row 9: equally close (+1) → row 8 wins (typed first)
  L("2026-11-27", "Shoes", 30, "REI"),                     // row 10: 4 days before the bank's Dec 1 → outside
  L("2026-12-08", "Lamp", 40, "REI"),                      // row 11: 7 days after Dec 1 → inside
  L("2026-12-01", "Payroll", 3000, "Chs Chk"),             // row 12: Income typed positive, bank shows −3000
  L("2026-12-04", "Gift", 25, "Amzn", "Haley"),            // row 13: other account: never a REI candidate
  L("2026-11-28", "Ham", 7, "REI", "Haley")                // row 14: within 14 days of Dec 10: not yet a never-posted card
];
var m = model(ledger);
eq(m.rows.map(function (r) { return r._row; }).slice(0, 3), [2, 3, 4], "rows keep their sheet numbers");

// inbox: one waiting REI statement, Nov 11 – Dec 10 (+ one Chs Chk statement with the paycheck)
function I(acct, fromK, toK, dateK, text, vendor, amt, kind, note) { return [acct, S(fromK), S(toK), dateK ? S(dateK) : "", text, vendor, amt, kind || "Row", note || ""]; }
var F = "2026-11-11", T = "2026-12-10";
var inbox = [
  I("REI", F, T, "", "", "", 0, "Total out", "REI Mastercard 2026-11-11 to 2026-12-10.pdf"),   // fixed below
  I("REI", F, T, "2026-12-03", "TRADER JOE'S #123", "Trader Joes", 48.12),      // row 3: different amount
  I("REI", F, T, "2026-12-01", "SPOTIFY USA", "Spotify", 18.99),               // row 4: double charge (one matched)
  I("REI", F, T, "2026-12-01", "SPOTIFY USA", "Spotify", 18.99),               // row 5
  I("REI", F, T, "2026-12-04", "CAFE", "Cafe", 10),                            // row 6: $10: rows 6 (−2) and 7 (+1) → row 7 (closest)
  I("REI", F, T, "2026-12-08", "BOOKS", "Book", 20),                           // row 7: rows 8 and 9 equally close → row 8
  I("REI", F, T, "2026-12-01", "SHOE STORE", "Shoes", 30),                     // row 8: our Nov 27 is 4 days before → not matched
  I("REI", F, T, "2026-12-01", "LAMPS", "Lamp", 40),                           // row 9: our Dec 8 is 7 after → matched
  I("REI", F, T, "2026-12-06", "PAYMENT THANK YOU", "Card payment", -500),     // row 10: automatic (Transfer)
  I("REI", F, T, "2026-12-06", "MYSTERY LLC", "Mystery LLC", 77.77),          // row 11: not entered, new vendor
  I("REI", F, T, "2026-11-30", "PARKING", "Parking", 9),                       // row 12: double, neither entered
  I("REI", F, T, "2026-11-30", "PARKING", "Parking", 9),                       // row 13
  I("REI", F, T, "2026-11-25", "PAYMENT THANK YOU", "Card payment", -100),     // row 14: two transfers on one day:
  I("REI", F, T, "2026-11-25", "PAYMENT THANK YOU", "Card payment", -100),     // row 15: never a double charge
  I("REI", F, T, "", "", "", 0, "Total in"),                                    // row 16
  I("Chs Chk", "2026-11-25", "2026-12-24", "2026-12-02", "PAYROLL", "Payroll", -3000),   // row 17: matches our +3000
  I("Chs Chk", "2026-11-25", "2026-12-24", "", "", "", 0, "Total out"),
  I("Chs Chk", "2026-11-25", "2026-12-24", "", "", "", -3000, "Total in")
];
var outSum = 48.12 + 18.99 * 2 + 10 + 20 + 30 + 40 + 77.77 + 9 * 2, inSum = -700;
inbox[0][6] = Math.round(outSum * 100) / 100; inbox[14][6] = inSum;
var st = R.readStatements([["REI", S("2026-10-12"), S("2026-11-10"), "older"], ["Chs Chk", S("2026-10-24"), S("2026-11-24"), ""], ["WF Chk", "2026-08-01", "2026-08-31", "text dates"]]);
eq(st[2].fromK, "2026-08-01", "Statements dates as text are read too");
var stmts = R.readInbox(inbox);
eq(stmts.length, 2, "two statements in the inbox");
var rei = stmts[0], chs = stmts[1];
eq([rei.rows.length, rei.nOut, rei.nIn, rei.totalRows], [13, 1, 1, [2, 16]], "REI rows and totals rows");
eq(rei.file, "REI Mastercard 2026-11-11 to 2026-12-10.pdf", "file name from Notes");
ok(!R.isImported(rei, st), "REI not imported yet");
eq(R.check(m, rei, st), [], "REI passes every check");

// checks that block
function variant(fn) { var c = JSON.parse(JSON.stringify(inbox)); fn(c); return R.readInbox(c)[0]; }
ok(R.check(m, variant(function (c) { c[0][6] = Math.round(outSum * 100 + 1) / 100; }), st).some(function (p) { return /Money out adds up/.test(p); }), "a cent off on money out blocks");
ok(R.check(m, variant(function (c) { c[14][6] = -699.99; }), st).some(function (p) { return /Money in adds up/.test(p); }), "a cent off on money in blocks");
ok(R.check(m, variant(function (c) { c[14][6] = 700; }), st).length === 0, "Total in may be written positive");
ok(R.check(m, variant(function (c) { c.splice(14, 1); }), st).some(function (p) { return /exactly one/.test(p); }), "a missing totals row blocks");
ok(R.check(m, variant(function (c) { c.forEach(function (r) { if (r[0] === "REI") r[1] = S("2026-11-05"); }); }), st).some(function (p) { return /overlaps/.test(p); }), "a period overlapping a statement on the Ledger blocks");
ok(R.check(m, variant(function (c) { c.forEach(function (r) { if (r[0] === "REI") r[0] = "Disco"; }); }), st).some(function (p) { return /isn't on the Accounts tab/.test(p); }), "an account not on Accounts blocks");
ok(R.check(m, variant(function (c) { c[3][7] = "Fee"; }), st).some(function (p) { return /Kind 'Fee'/.test(p); }), "an unknown Kind blocks");

// ---- the plan ----
var pl = R.plan(m, rei);
function pairs(list) { return list.map(function (x) { return [x.bank._row, x.row._row]; }).sort(function (a, b) { return a[0] - b[0]; }); }
eq(pairs(pl.matches), [[4, 5], [6, 7], [7, 8], [9, 11]], "matches: Spotify, closest $10, first-typed Book, Lamp at +7");
eq(pl.auto.map(function (b) { return b._row; }), [10, 14, 15], "card payments are automatic");
eq(pl.dbl.map(function (g) { return [g.rows.map(function (b) { return b._row; }), g.matchedToo]; }), [[[5], 1], [[12, 13], 0]], "double charges: the unmatched Spotify, both Parking rows");
eq(pairs(pl.amt), [[3, 3]], "Trader Joes: different amount");
eq(pl.fresh.map(function (b) { return b._row; }), [8, 11], "not entered: Shoes (4 days out) and Mystery LLC");
eq(pl.counts, { bank: 13, matched: 4, auto: 3, cards: 6 }, "counts add up to the bank rows");
eq(pl.counts.matched + pl.counts.auto + pl.counts.cards, pl.counts.bank, "every bank row is counted once");
eq(pl.totals.matched + pl.totals.auto + pl.totals.cards, pl.totals.bank, "totals add up to the bank total");
eq(pl.totals.bank, Math.round(outSum * 100) - 70000, "bank total = money out − money in");

var plc = R.plan(m, chs);
eq(pairs(plc.matches), [[17, 12]], "a paycheck typed positive matches the bank's money in");

// ---- confirm ----
var ops = R.confirmOps(m, rei, pl, TODAY, { ledger: 15, statements: 4 });
var mCells = ops.filter(function (o) { return o.tab === "Ledger" && o.col === C.recon && o.row < 15; }).map(function (o) { return o.row; }).sort(function (a, b) { return a - b; });
eq(mCells, [5, 7, 8, 11], "Reconciled date on exactly the matched rows");
ok(ops.filter(function (o) { return o.tab === "Ledger" && o.col === C.recon; }).every(function (o) { return o.v === S(TODAY) && o.fmt === "date"; }), "Reconciled = today as a date");
var added = ops.filter(function (o) { return o.tab === "Ledger" && o.row >= 15; });
eq(added.map(function (o) { return o.row; }).filter(function (v, i, a) { return a.indexOf(v) === i; }), [15, 16, 17], "the 3 automatic rows go to the next empty rows");
eq(added.filter(function (o) { return o.row === 15; }).map(function (o) { return [o.col, o.v]; }),
  [[0, S("2026-12-06")], [1, "Card payment"], [2, -500], [3, "REI"], [11, "Statement"], [12, S(TODAY)]], "an automatic row: A to D, L Statement, M today; never E or G to J");
eq(ops.filter(function (o) { return o.tab === "Statements"; }).map(function (o) { return o.v; }),
  ["REI", S(F), S(T), "REI Mastercard 2026-11-11 to 2026-12-10.pdf. Imported 2026-12-12 in the Purser."], "the Statements row");
eq(ops.filter(function (o) { return o.tab === R.INBOX && !o.del; }).map(function (o) { return [o.row, o.v]; }),
  [[5, "Possible double charge"], [12, "Possible double charge"], [13, "Possible double charge"]], "double-charge notes on the inbox");
eq(ops.filter(function (o) { return o.del; }).map(function (o) { return o.row; }).sort(function (a, b) { return a - b; }), [2, 4, 6, 7, 9, 10, 14, 15, 16], "handled inbox rows and the totals rows are deleted");
var ids = { Ledger: 1, Statements: 2, "Statement Inbox": 3, Vendors: 4 };
var reqs = R.toRequests(ops, ids);
var firstDel = reqs.findIndex(function (r) { return r.deleteDimension; });
ok(firstDel > 0 && reqs.slice(firstDel).every(function (r) { return r.deleteDimension; }), "every cell is written before any row is deleted");
eq(reqs.slice(firstDel).map(function (r) { return r.deleteDimension.range.startIndex + 1; }), [16, 15, 14, 10, 9, 7, 6, 4, 2], "deletes go bottom first");
ok(reqs.slice(0, firstDel).every(function (r) { var u = r.updateCells; return u && /^userEnteredValue(,userEnteredFormat\.numberFormat)?$/.test(u.fields); }), "cells write only the value (and dates' format)");
var bad = 0; [4, 6, 7, 8, 9].forEach(function (col) { try { R.toRequests([{ tab: "Ledger", row: 5, col: col, v: 1 }], ids); } catch (e) { bad++; } });
eq(bad, 5, "never writes Ledger E or G to J");
var refused = 0; try { R.toRequests([{ tab: "Ledger", row: 1, col: 0, v: 1 }], ids); } catch (e) { refused++; } try { R.toRequests([{ del: "Ledger", row: 1 }], ids); } catch (e) { refused++; }
eq(refused, 2, "never writes or deletes the header row");

// ---- after the import: the inbox keeps the card rows, with the notes ----
var left = inbox.filter(function (r, i) { return [3, 5, 8, 11, 12, 13].indexOf(i + 2) >= 0; }).map(function (r) { return r.slice(); });
left[1][8] = R.DBL_NOTE; left[4][8] = R.DBL_NOTE; left[5][8] = R.DBL_NOTE;    // rows 3,5,8,11,12,13 → now 2..7
var m2 = model(ledger.map(function (r, i) { var c = r.slice(); if ([5, 7, 8, 11].indexOf(i + 2) >= 0) c[12] = S(TODAY); return c; }));
var st2 = st.concat([{ account: "REI", fromK: F, toK: T, note: "", _row: 5 }]);
var after = R.readInbox(left)[0];
ok(R.isImported(after, st2), "the statement now counts as imported");
var cards = R.cardsFor(m2, after);
eq(cards.dbl.map(function (g) { return g.rows.map(function (b) { return b._row; }); }), [[3], [6, 7]], "double charges come back from their notes");
eq(pairs(cards.amt), [[2, 3]], "the different-amount card comes back");
eq(cards.fresh.map(function (b) { return b._row; }), [4, 5], "not-entered cards come back");
// never posted: our Corner Cafe (Nov 20) ≤ Dec 10 − 14; Ham (Nov 28) is within 14 days; Trader Joes is on an amount card
var skip = {}; cards.amt.forEach(function (a) { skip[a.row._row] = 1; });
eq(R.neverPosted(m2, st2, skip).map(function (x) { return x.row._row; }), [4], "never posted: only Corner Cafe (Nov 20); Cafe A Dec 2, Book Dec 9, Shoes Nov 27, Ham Nov 28 are within 14 days of Dec 10");
eq(R.neverPosted(m2, st2, skip, { REI: 1 }).length, 0, "nothing is asked for an account with a statement still waiting");
eq(R.neverPosted(m2, st, skip).length, 0, "before the import nothing on REI is old enough (newest To Nov 10)");

// ---- card answers ----
var tj = after.rows[0], trow = m2.rows.filter(function (r) { return r._row === 3; })[0];
eq(R.keepBankOps(m2, tj, trow, TODAY), [{ tab: "Ledger", row: 3, col: 2, v: 48.12, fmt: "money" }, { tab: "Ledger", row: 3, col: 12, v: S(TODAY), fmt: "date" }, { del: R.INBOX, row: 2 }], "Keep bank's: our amount, Reconciled, inbox row gone");
eq(R.twoOps(tj), [{ tab: R.INBOX, row: 2, col: 8, v: "Two purchases", fmt: null }], "Two purchases: a note on the inbox row");
var tjTwo = R.readInbox([left[0].slice(0, 8).concat(["Two purchases"])])[0];
eq(R.cardsFor(m2, tjTwo).fresh.length, 1, "after Two purchases it is a not-entered card");
var myst = after.rows.filter(function (b) { return b.vendor === "Mystery LLC"; })[0];
var a1 = R.addBankOps(m2, myst, "REI", { category: "Restaurants", vendorChoice: "always" }, TODAY, { ledger: 30, vendors: 8 }, "Jensen");
eq(a1.filter(function (o) { return o.tab === "Vendors"; }).map(function (o) { return o.v; }), ["Mystery LLC", "Restaurants", "Added from the Purser's Reconcile by Jensen, 2026-12-12."], "Always adds the vendor");
ok(!a1.some(function (o) { return o.tab === "Ledger" && o.col === C.override; }), "Always: no Override");
eq(a1[a1.length - 1], { del: R.INBOX, row: myst._row }, "the inbox row is deleted with it");
var a2 = R.addBankOps(m2, myst, "REI", { category: "Restaurants", vendorChoice: "once" }, TODAY, { ledger: 30, vendors: 8 }, "Jensen");
eq(a2.filter(function (o) { return o.col === C.override; }).map(function (o) { return o.v; }), ["Restaurants"], "Just this once: Override");
ok(!a2.some(function (o) { return o.tab === "Vendors"; }), "Just this once: no Vendors row");
var a3 = R.addBankOps(m2, myst, "REI", { notSure: true }, TODAY, { ledger: 30, vendors: 8 }, "Jensen");
ok(!a3.some(function (o) { return o.col === C.override || o.tab === "Vendors"; }), "Not sure yet: no Override, no Vendors row (Unassigned)");
eq(a3.filter(function (o) { return o.col === C.note; }).map(function (o) { return o.v; }), ["Bank: MYSTERY LLC"], "Not sure yet keeps the bank text in the note");
var spot = after.rows.filter(function (b) { return b.vendor === "Spotify"; })[0];
var a4 = R.addBankOps(m2, spot, "REI", { category: "Subscriptions", note: "Charged twice on 2026-12-01; dispute with the bank." }, TODAY, { ledger: 30, vendors: 8 }, "Jensen");
ok(!a4.some(function (o) { return o.col === C.override; }), "a known vendor in its own category: no Override");
eq(a4.filter(function (o) { return o.col === C.note; }).map(function (o) { return o.v; }), ["Charged twice on 2026-12-01; dispute with the bank."], "Charged twice: the note");
var a5 = R.addBankOps(m2, spot, "REI", { category: "Coffee" }, TODAY, { ledger: 30, vendors: 8 }, "Jensen");
eq(a5.filter(function (o) { return o.col === C.override; }).map(function (o) { return o.v; }), ["Coffee"], "a known vendor in another category: Override");
var pay = { _row: 9, dateK: "2026-12-02", vendor: "Side job", text: "ZELLE", cents: -40000, note: "" };
eq(R.addBankOps(m2, pay, "Chs Chk", { category: "WET Design", vendorChoice: "once" }, TODAY, { ledger: 30, vendors: 8 }, "Jensen").filter(function (o) { return o.col === C.amount; })[0].v, 400, "money in filed as Income is positive");
eq(R.moveOps(trow, "Amzn"), [{ tab: "Ledger", row: 3, col: 3, v: "Amzn", fmt: null }], "Other card changes only D");

// ---- verify and next row ----
var table = []; for (var i = 0; i < 20; i++) table.push(new Array(13).fill(""));
var vops = [{ tab: "Ledger", row: 3, col: 2, v: 48.12 }, { tab: "Ledger", row: 3, col: 12, v: S(TODAY) }, { tab: "Ledger", row: 4, col: 1, v: "X" }];
table[1][2] = 48.12; table[1][12] = S(TODAY); table[2][1] = "Y";
eq(R.verify(vops, { Ledger: table }), ["Ledger B4"], "verify names the cell that didn't read back");
eq(R.nextRow([["a"], ["b"], [], [""]]), 4, "next empty row after the last filled one");
eq(R.nextRow([]), 2, "next row of an empty tab is 2");

// ---- the next statement (Dec 6): average closing day of the last 3, the turn of the month, month-end cards, ready ----
function nx(ks, today) { var r = R.nextStatement(ks, today); return r && [r.lastK, r.nextK, r.ready]; }
eq(nx(["2026-09-17", "2026-10-18", "2026-11-19"], "2026-12-06"), ["2026-11-19", "2026-12-18", false], "17th, 18th, 19th: next on the 18th (Jensen's example)");
eq(nx(["2026-08-11", "2026-09-10", "2026-10-11", "2026-11-10"], "2026-12-06"), ["2026-11-10", "2026-12-10", false], "only the last 3 count: 10.3 rounds to the 10th");
eq(nx(["2026-08-11", "2026-09-10", "2026-10-11", "2026-11-10"], "2026-12-11"), ["2026-11-10", "2026-12-10", true], "the day after the next closing: ready");
eq(nx(["2026-08-11", "2026-09-10", "2026-10-11", "2026-11-10"], "2026-12-10"), ["2026-11-10", "2026-12-10", false], "on the closing day itself: not ready yet");
eq(nx(["2026-08-31", "2026-09-30", "2026-10-31"], "2026-12-06"), ["2026-10-31", "2026-11-30", true], "always the month's last day: November's last day");
eq(nx(["2026-09-30", "2026-10-31", "2026-11-30"], "2026-12-06"), ["2026-11-30", "2026-12-31", false], "month-end card: Dec 31, not the average Dec 30");
eq(nx(["2026-12-31", "2027-01-31", "2027-02-28"], "2027-03-01"), ["2027-02-28", "2027-03-31", false], "month-end through February");
eq(nx(["2026-09-30", "2026-10-31", "2026-12-01"], "2026-12-06"), ["2026-12-01", "2026-12-31", false], "turn of the month: the 1st counts as the 32nd (30, 31, 32 → 31)");
eq(R.closingDay(["2026-10-30", "2026-12-01", "2026-12-02"]), 32, "1st and 2nd with a 30th: counted on top of their month (31, 32 → average 32)");
eq(nx(["2026-10-30", "2026-12-01", "2026-12-02"], "2026-12-06"), ["2026-12-02", "2027-01-01", false], "a day past 31 lands in the month after");
eq(nx(["2026-10-18", "2026-11-18"], "2026-12-06"), ["2026-11-18", null, false], "2 statements: last only, no next");
eq(nx(["2026-11-18", "2026-09-18", "2026-10-18"], "2026-12-06"), ["2026-11-18", "2026-12-18", false], "order doesn't matter");
eq(R.nextStatement([], "2026-12-06"), null, "no statements: nothing");
eq(nx(["2026-11-03", "2026-12-02", "2027-01-03"], "2027-01-20"), ["2027-01-03", "2027-02-03", false], "the next month, never the same one (more than 14 days later)");

// Dec 9: the same day and amount at two different vendors is not a double charge (coffee $18 and two parking $18 on one day)
var three = variant(function (c) { c[9][5] = "Coffee shop"; c[9][4] = "COFFEE"; c[9][6] = 9; c[9][3] = "2026-11-30"; });   // row 11 → $9 coffee on Nov 30, beside the two $9 parking rows
var pl3 = R.plan(m, three);
var parkDbl = pl3.dbl.filter(function (g) { return g.rows[0].vendor === "Parking"; });
eq(parkDbl.map(function (g) { return g.rows.map(function (b) { return b._row; }); }), [[12, 13]], "the two Parking rows are still one double");
ok(!pl3.dbl.some(function (g) { return g.rows.some(function (b) { return b.vendor === "Coffee shop"; }); }), "the coffee at the same amount on the same day stays out of it");
ok(pl3.fresh.some(function (b) { return b.vendor === "Coffee shop"; }), "the coffee is an ordinary not-entered card");

// a full tab grows first (Dec 22: the Ledger was 451 rows tall and full; Google refused every write to row 452)
var gops = [{ tab: "Ledger", row: 452, col: 0, v: 1 }, { tab: "Ledger", row: 453, col: 1, v: "x" }, { tab: "Vendors", row: 30, col: 0, v: "y" }, { del: "Statement Inbox", row: 5 }];
var gids = { Ledger: 11, Vendors: 22, "Statement Inbox": 33 };
eq(R.growRequests(gops, gids, { Ledger: 451, Vendors: 881, "Statement Inbox": 888 }), [{ appendDimension: { sheetId: 11, dimension: "ROWS", length: 2 + R.GROW } }], "Ledger full: grow it by what's needed plus the spare rows; Vendors has room");
var greq = R.toRequests(gops, gids, { Ledger: 451, Vendors: 881, "Statement Inbox": 888 });
ok(greq[0].appendDimension && greq[1].updateCells && greq[greq.length - 1].deleteDimension, "the growth comes first, in the same request as the writes and deletes");
eq(R.growRequests(gops, gids, { Ledger: 1000, Vendors: 881 }), [], "room everywhere: nothing added");
eq(R.toRequests(gops, gids).length, 4, "no heights given: same requests as before");
eq(R.growRequests([{ tab: "Ledger", row: 452, col: 0, v: 1 }], gids, { Ledger: 452 }), [], "exactly at the last row: fits");
console.log("test-reconcile: " + pass + " passed, " + fail + " failed");
if (fail) process.exit(1);
