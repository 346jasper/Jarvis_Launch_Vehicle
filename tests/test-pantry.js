/* test-pantry.js: the Pantry's rules (js/pantry-core.js) on made-up restocks. Run: node tests/test-pantry.js */
const K = require("../js/pantry-core.js"); let bad = 0, n = 0;
function eq(a, b, what) { n++; const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) bad++; console.log((ok ? "ok   " : "FAIL ") + what + (ok ? "" : " got " + JSON.stringify(a) + " want " + JSON.stringify(b))); }
const D = K.today(new Date(2026, 11, 29, 23, 59).getTime()), it = { name: "Beef", unit: "lb", row: 2, stopped: false };
eq(D, 46385, "Dec 29 2026 is sheet date 46385, late in the evening too");
const log = rows => K.parseLog(rows).entries;
let s = K.stats(it, log([]), D); eq([s.level, s.days], ["new", null], "no entries: New");
s = K.stats(it, log([[D - 2, "beef", 0, 4]]), D); eq([s.level, s.rate, s.onHand], ["new", null, 4], "one purchase: no rate yet, stock shown (name match ignores case)");
s = K.stats(it, log([[D - 20, "Beef", 0, 6], [D - 10, "Beef", 1, 4], [D, "Beef", 0, 5]]), D);
eq([s.rate, s.days, s.outOn - D, s.level], [0.5, 10, 10, "4"], "by hand: (6 + 4) / 20 days = 0.5 a day; 5 on hand = 10 days");
eq(K.stats(it, log([[D - 20, "Beef", 0, 6], [D - 10, "Beef", 9, 4], [D, "Beef", 3, 5]]), D).rate, 0.5, "what's left never changes the rate");
for (const [ago, lvl, days] of [[6, "4", 4], [7, "3", 3], [8, "2", 2], [9, "1", 1], [10, "0", 0], [30, "0", 0]]) {
  s = K.stats(it, log([[D - ago - 10, "Beef", 0, 5], [D - ago, "Beef", 0, 5]]), D); eq([s.level, s.days], [lvl, days], ago + " days after a 10-day restock: " + (days ? days + " left" : "out"));
}
let many = []; for (let i = 0; i < 12; i++) many.push([D - (11 - i) * 5, "Beef", 0, i < 2 ? 100 : 5]);
s = K.stats(it, log(many), D); eq([s.rate, s.purchases], [1, 10], "only the last 10 purchases count (two old huge ones ignored)");
s = K.stats(it, log([[D - 10, "Beef", 0, 2], [D - 10, "Beef", 2, 3], [D, "Beef", 0, 5]]), D); eq([s.rate, s.purchases], [0.5, 2], "two purchases on one day are one data point");
s = K.stats(it, log([[D - 10, "Beef", 0, 5], [D, "Beef", 0, 5], [D, "Beef", 2, 0]]), D); eq([s.rate, s.onHand, s.days], [0.5, 2, 4], "a count with nothing bought sets the stock, not the rate");
s = K.stats(it, log([[D - 9, "Beef", 0, 4, 32, "Store A"], [D - 3, "Beef", 0, 2, 14, "Store B"], [D, "Beef", 0, 2]]), D); eq(s.best, { each: 7, vendor: "Store B", date: D - 3 }, "best price is per unit; purchases with no price skipped");
let p = K.parseLog([[D, "Beef", 0, 1], [], ["Dec 1", "Beef", 0, 1], [D, "", 0, 1], [D, "Beef", "x", 1], [D, "Beef", 0, -1]]); eq([p.entries.length, p.bad], [1, [4, 5, 6, 7]], "unusable rows are reported, blank ones skipped");
eq(K.checkEntry({ left: ".5", bought: "$2", price: "1,200", vendor: " A " }), { err: [], left: 0.5, bought: 2, price: 1200, vendor: "A" }, "typed numbers read");
eq([["", "1", ""], ["-1", "1", ""], ["0", "1e3", ""], ["0", "", "5"]].map(x => K.checkEntry({ left: x[0], bought: x[1], price: x[2] }).err.length), [1, 1, 1, 1], "blank, negative, odd numbers and a price with nothing bought refused");
eq([K.checkItem("", "", [it]).length, K.checkItem("beef ", "lb", [it]).length, K.checkItem("Rice", "lb", [it]).length], [2, 1, 0], "an item needs a name and unit, once each");
const e = log([[D, "Beef", 1, 4, 30, "Store A", "Jensen"]])[0]; eq(K.editCells(e, { left: 1, bought: 5, price: 30, vendor: "Store A" }), [{ range: "'Supply Log'!D2", values: [[5]] }], "an edit writes only the changed cell");
const items = K.parseItems([["Zed", "x"], ["Old", "x", "Yes"], ["Beef", "lb"], ["Eggs", "eggs"]]);
eq(K.board(items, log([[D - 10, "Zed", 0, 5], [D, "Zed", 0, 1], [D - 10, "Eggs", 0, 5], [D, "Eggs", 0, 9]]), D).map(x => x.item.name), ["Zed", "Eggs", "Beef"], "soonest out first, learning last, stopped left out");
const names = S => [S.groups.map(g => [g.vendor, g.items.map(x => x.item.name)]), S.none.map(x => x.item.name), S.unknown.map(x => x.item.name)];
const its = ["A", "B", "C", "D", "E", "F"].map((x, i) => ({ name: x, unit: "u", row: i + 2 })), two = (x, days, v1, p1, v2, p2) => [[D - 10, x, 0, 10, p1, v1], [D, x, 0, days, p2, v2]];
const L2 = log([].concat(two("A", 3, "Near", "", "Near", ""), two("B", 1, "Far", 10, "Near", 9), two("C", 4, "Near", 5, "Near", 5), two("D", 2, "", "", "", ""), [[D, "E", 0, 0.1, 1, "Near"]], two("F", 0.5, "near", 5, "", "")));
eq(names(K.shopping(K.board(its, L2, D))), [[["near", ["F", "B", "A"]]], ["D"], ["E"]], "shopping: 3 days or less, by the most recent vendor (not the cheapest, B); 4 days left out; no vendor, then no estimate, shown apart");
eq(K.stats(its[1], L2, D).usual, 5.5, "usual buy = the average of the last purchases");
console.log("\n" + n + " checks, " + bad + " failed"); process.exit(bad ? 1 : 0);
