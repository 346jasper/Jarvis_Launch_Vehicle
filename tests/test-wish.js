// test-wish.js: the Wish list's rules (js/wish-core.js), made-up data
var P = require("../js/purser-plan.js"), K = require("../js/chartroom-core.js"), W = require("../js/wish-core.js");
var pass = 0, fail = 0;
function eq(a, b, n) { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.log("FAIL " + n + " (got " + JSON.stringify(a) + ", want " + JSON.stringify(b) + ")"); } }
function ok(c, n) { eq(!!c, true, n); }
var NOW = new Date(2026, 11, 31, 19, 0).getTime(), S = K.msToSerial;
var rows = [["Pan", "Shop A", 120, 3, "Jensen", S(NOW - 3 * 864e5)], ["Tent", "", "", 5, "Haley", S(NOW)], [], ["Lamp", "Shop B", 40.5, 3, "Haley", S(NOW - 5 * 864e5)],
  ["Old thing", "", 10, 2, "Jensen", S(NOW), S(NOW), "Haley"], ["By hand", "", 5, "lots"]];
var c = W.parse(rows);
eq(c.map(function (x) { return [x.row, x.title, x.cents, x.need]; }), [[2, "Pan", 12000, 3], [3, "Tent", null, 5], [5, "Lamp", 4050, 3], [6, "Old thing", 1000, 2], [7, "By hand", 500, 0]], "rows read, blanks skipped");
eq(W.open(c).map(function (x) { return x.title; }), ["Tent", "Lamp", "Pan", "By hand"], "most needed first, then the longest waiting; no rating last");
eq(W.gotten(c).map(function (x) { return x.title; }), ["Old thing"], "what we got is apart");
eq(W.groups(c).map(function (g) { return [W.needName(g.need), g.cards.length]; }), [["Need", 1], ["Please", 2], ["No rating", 1]], "grouped by rating");
eq(W.total(c), { cents: 16550, priced: 3, unpriced: 1 }, "total of the open wishes");
eq(W.NEED, ["Wish upon a star", "Can I?", "Please", "I'm begging", "Need"], "the five ratings, 1 to 5");
eq(W.validate({ title: " ", vendor: "", price: "", need: 3 }).why, ["Give the wish a title."], "a title is required");
eq(W.validate({ title: "A", vendor: "", price: "", need: 3 }), { why: [], cents: null }, "vendor and price are optional");
eq(W.validate({ title: "A", vendor: "", price: "$1,250.50", need: 1 }).cents, 125050, "a price with $ and a comma");
ok(W.validate({ title: "A", vendor: "", price: "about 20", need: 1 }).why.length === 1 && W.validate({ title: "A", price: "", need: 6 }).why.length === 1, "a bad price or rating is refused");
eq(W.newRow({ title: " Big  pan ", vendor: "Shop", need: 4 }, 9999, "Haley", NOW), ["Big pan", "Shop", 99.99, 4, "Haley", S(NOW), "", ""], "a new row, A to H");
eq(W.newRow({ title: "A", vendor: "", need: 1 }, null, "Haley", NOW)[2], "", "no price: a blank cell, not 0");
eq(W.editCells(c[0], { title: "Pan", vendor: "Shop A", need: 4 }, 11000), [{ range: "'Wish List'!C2", values: [[110]] }, { range: "'Wish List'!D2", values: [[4]] }], "an edit writes only what changed");
eq(W.editCells(c[0], { title: "Pan", vendor: "Shop A", need: 3 }, 12000), [], "nothing changed, nothing written");
eq(W.gotCells(c[0], "Haley", NOW), [{ range: "'Wish List'!G2:H2", values: [[S(NOW), "Haley"]] }], "Got it"); eq(W.ungotCells(c[0])[0].values, [["", ""]], "Put back");
ok(W.same(c[0], [rows[0]]) && !W.same(c[0], [["Pan", "Shop A", 121, 3, "Jensen", rows[0][5]]]), "a price changed elsewhere is noticed");
var tiles = [{ name: "Amazon", budget: 20000, spent: 5000, carry: 10000, avail: 30000 }, { name: "Other Stores", budget: 10000, spent: 11750 }, { name: "Entertainment", budget: 0, spent: 500 }];
eq(W.budgetsLeft(tiles), [{ name: "Amazon", left: 25000, of: 30000 }, { name: "Other Stores", left: -1750, of: 10000 }, { name: "Entertainment", left: null, of: null }], "money left: with what rolled over, over, and no budget");
eq(W.budgetsLeft([]).map(function (b) { return b.left; }), [null, null, null], "missing categories don't break it");
console.log("test-wish: " + pass + " passed, " + fail + " failed");
if (fail) process.exit(1);
