/* test-plan.js: checks plan.js, the part of saving that decides which cells and rows change.
   A small stand-in sheet takes each plan the way writer.js would apply it (cell updates, one row
   added after the last row, rows deleted bottom first), then the sheet is read back with fromSheet().
   Run: TZ=America/Los_Angeles node tests/test-plan.js */
"use strict";
var T = require("../js/translate.js"), P = require("../js/plan.js");
var eng = require("./engine-days.json");
var fx = null; try { fx = require("./fixtures/artifact-days.json"); } catch (e) {}
var fails = 0, n = 0;
function check(ok, what) { n++; if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + what); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
var H = 3600000, M = 60000;
function at(s) { return Date.parse(s); }

/* ---------- a stand-in sheet ---------- */
function Sheet(rows) { this.rows = (rows || []).map(function (c, i) { c = c.slice(); c._row = i + 2; return c; }); this.writes = 0; this.cellsWritten = 0; this.formula = 0; }
Sheet.prototype.apply = function (plan) {
  var me = this;
  plan.updates.forEach(function (u) {
    var r = me.rows.filter(function (c) { return c._row === u.row; })[0];
    Object.keys(u.cols).forEach(function (ci) { if (P.FORMULA_COLS[ci]) me.formula++; r[ci] = u.cols[ci]; me.cellsWritten++; });
    me.writes++;
  });
  plan.appends.forEach(function (c) {
    var last = me.rows.reduce(function (m, x) { return Math.max(m, x._row); }, 1);
    var x = c.slice(); x._row = last + 1;
    [5, 6, 8].forEach(function (i) { if (x[i] != null && x[i] !== "") me.formula++; });
    me.rows.push(x); me.writes++;
  });
  plan.deletes.map(function (d) { return d.row; }).sort(function (a, b) { return b - a; }).forEach(function (r) {
    me.rows = me.rows.filter(function (c) { return c._row !== r; });
    me.rows.forEach(function (c) { if (c._row > r) c._row--; });
    me.writes++;
  });
};
function bagOf(rows, person) { return rows.filter(function (c) { return c[1] === person; }).map(P.timeSig).sort().join("\n"); }
function wantBag(person, days, isH) {
  return T.daysToTimeRows(person, days).rows.map(T.rowToCells).filter(function (c) { return !(isH && P.hOwnedByShifts(c, {})); }).map(P.timeSig).sort().join("\n");
}

/* ---------- 1. the engines' own scripted days, one step after another ---------- */
["j", "h"].forEach(function (w) {
  var person = w === "j" ? "Jensen" : "Haley", isH = w === "h";
  var sheet = new Sheet([]), prev = {};
  eng.snapshots.forEach(function (snap, i) {
    var next = snap[w];
    var plan = P.planTime(person, isH, prev, next, sheet.rows, {});
    check(plan.missing === 0, w + " step " + i + " (" + snap.label + "): the sheet held everything the wheel showed");
    var before = sheet.writes; sheet.apply(plan);
    check(bagOf(sheet.rows, person) === wantBag(person, next, isH), w + " step " + i + ": the sheet now matches the wheel (" + (sheet.writes - before) + " writes)");
    // and reading it back gives the same rows again
    var back = T.fromSheet({ person: person, wheel: w, timeRows: sheet.rows, dailyRows: [], napkinRows: [], shiftRows: [], shiftTypes: [], settings: [] }).days;
    check(wantBag(person, back, isH) === wantBag(person, next, isH), w + " step " + i + ": read back from the sheet it is the same");
    // nothing to do the second time
    var again = P.planTime(person, isH, next, next, sheet.rows, {});
    check(!again.updates.length && !again.appends.length && !again.deletes.length, w + " step " + i + ": saving again changes nothing");
    prev = next;
  });
  check(sheet.formula === 0, w + ": Hours, Tier and Month (F, G, I) were never written");
});

/* ---------- 2. one tap writes only what it changes ---------- */
var D = "2026-11-28";
function day(extra) { return Object.assign({ date: D, punches: [], breaks: [], nap: [], acts: [], leftHome: null, backHome: null, bed: null, wake: null, sleeps: [], water: 0, chk: {}, rooms: {}, cpause: null, bankSpent: 0 }, extra || {}); }
var t9 = at("2026-11-28T09:00:00-08:00"), t12 = at("2026-11-28T12:00:00-08:00"), t1230 = at("2026-11-28T12:30:00-08:00"), t17 = at("2026-11-28T17:00:00-08:00");
var s = new Sheet([]);
// a morning: sleep ended, work starts
var d0 = { "2026-11-28": day({ bed: at("2026-11-27T23:00:00-08:00"), wake: at("2026-11-28T07:00:00-08:00") }) };
s.apply(P.planTime("Jensen", false, {}, d0, s.rows, {}));
var d1 = clone(d0); d1[D].punches.push({ "in": t9, out: null });
var p1 = P.planTime("Jensen", false, d0, d1, s.rows, {});
check(p1.appends.length === 1 && !p1.updates.length && !p1.deletes.length && p1.appends[0][4] === "", "clocking in adds one Work row with End blank (it's running)");
s.apply(p1);
var d2 = clone(d1); d2[D].breaks.push({ start: t12, end: null });
var p2 = P.planTime("Jensen", false, d1, d2, s.rows, {});
check(p2.updates.length === 1 && Object.keys(p2.updates[0].cols).join() === "4" && p2.appends.length === 1 && p2.appends[0][2] === "Break",
  "a break ends the Work row (only its End cell changes) and adds a running Break row");
s.apply(p2);
var d3 = clone(d2); d3[D].breaks[0].end = t1230;
var p3 = P.planTime("Jensen", false, d2, d3, s.rows, {});
check(p3.updates.length === 1 && Object.keys(p3.updates[0].cols).join() === "4" && p3.appends.length === 1 && p3.appends[0][2] === "Work" && p3.appends[0][4] === "",
  "back from the break: the Break row gets its End, a new running Work row starts");
s.apply(p3);
var d4 = clone(d3); d4[D].punches[0].out = t17;
var p4 = P.planTime("Jensen", false, d3, d4, s.rows, {});
check(p4.updates.length === 1 && !p4.appends.length && !p4.deletes.length, "clocking out writes one cell");
s.apply(p4);
check(s.rows.length === 4, "the day is 4 rows: Sleep, Work, Break, Work (" + s.rows.map(function (c) { return c[2]; }).join(", ") + ")");
// undo the clock-out (the wheel's undo puts the old record back)
var p5 = P.planTime("Jensen", false, d4, d3, s.rows, {});
check(p5.updates.length === 1 && p5.updates[0].cols[4] === "", "undo of the clock-out blanks that End cell again");
// a hand-typed row with a typo stays untouched when the day changes
var typo = [T.keyToSerial(D), "Jensen", "Lord time", T.msToSerial(at("2026-11-28T20:00:00-08:00")), T.msToSerial(at("2026-11-28T20:10:00-08:00"))];
var s2 = new Sheet(s.rows.map(function (c) { return c.slice(); }).concat([typo]));
var p6 = P.planTime("Jensen", false, d4, d3, s2.rows, {});
check(!p6.deletes.length && !p6.appends.length && p6.updates.length === 1, "a hand-typed row the wheel can't read is left alone");
// a row changed on the sheet since it was read: the plan says so
var s3 = new Sheet(s.rows.map(function (c) { return c.slice(); }));
s3.rows[1][3] += 1 / 1440;
check(P.planTime("Jensen", false, d4, d3, s3.rows, {}).missing > 0, "a row changed on the sheet since the last read is noticed (nothing gets written)");
// deleting a session in the day editor deletes its row
var d7 = clone(d4); d7[D].bed = null; d7[D].wake = null;
var p7 = P.planTime("Jensen", false, d4, d7, s.rows, {});
check(p7.deletes.length === 1 && !p7.updates.length && !p7.appends.length, "removing the night's sleep deletes just that row");
// exercise details go in their own cells
var d8 = clone(d4); d8[D].acts.push({ k: "exercise", x: "run", v: { mi: 3.1 }, "in": at("2026-11-28T18:00:00-08:00"), out: at("2026-11-28T18:30:00-08:00") });
var p8 = P.planTime("Jensen", false, d4, d8, s.rows, {});
check(p8.appends.length === 1 && p8.appends[0][2] === "Exercise" && p8.appends[0][7] === "Run" && p8.appends[0][10] === 3.1, "a run is saved with H Type Run and K Miles 3.1");
// other people's rows on the same day are never touched
var hrow = [T.keyToSerial(D), "Haley", "Sleep", T.msToSerial(at("2026-11-27T22:00:00-08:00")), T.msToSerial(at("2026-11-28T06:00:00-08:00"))];
var s4 = new Sheet(s.rows.map(function (c) { return c.slice(); }).concat([hrow]));
var p9 = P.planTime("Jensen", false, d4, d7, s4.rows, {});
check(p9.deletes.length === 1 && s4.rows.filter(function (c) { return c._row === p9.deletes[0].row; })[0][1] === "Jensen", "Haley's rows on the same day stay put");

/* ---------- 3. Haley: her shift rows are never touched by her wheel ---------- */
var hs = T.msToSerial, k26 = "2026-11-26", ks = T.keyToSerial(k26);
var types = [["Haley", "Mid 1", T.hmToSerial("08:00"), T.hmToSerial("16:00")]];
var shiftRows = [[ks, "Haley", "Mid 1", hs(at("2026-11-26T08:00:00-08:00")), hs(at("2026-11-26T16:00:00-08:00"))]];
var drives = T.driveWindows("Haley", shiftRows, types);
var hsheet = new Sheet([
  [ks, "Haley", "Commute", hs(at("2026-11-26T07:45:00-08:00")), hs(at("2026-11-26T08:00:00-08:00")), "", "", "Drive"],
  [ks, "Haley", "Work", hs(at("2026-11-26T08:00:00-08:00")), hs(at("2026-11-26T16:00:00-08:00"))],
  [ks, "Haley", "Commute", hs(at("2026-11-26T16:00:00-08:00")), hs(at("2026-11-26T16:15:00-08:00")), "", "", "Drive"]
]);
var hOld = T.fromSheet({ person: "Haley", wheel: "h", timeRows: hsheet.rows, dailyRows: [], napkinRows: [], shiftRows: shiftRows, shiftTypes: types, settings: [] }).days;
var hNew = clone(hOld); hNew[k26] = hNew[k26] || day({ date: k26, shift: 0 });
hNew[k26].acts.push({ k: "lord", "in": at("2026-11-26T20:00:00-08:00"), out: at("2026-11-26T20:30:00-08:00") });
var hp = P.planTime("Haley", true, hOld, hNew, hsheet.rows, drives);
check(hp.appends.length === 1 && hp.appends[0][2] === "Lord Time" && !hp.deletes.length && !hp.updates.length, "Haley's Lord Time is added; her Work and drive rows from the shift are left alone");

/* ---------- 4. Daily: water and PTO ---------- */
var dd = [];
function dplan(person, isJ, o, n2) { return P.planDaily(person, isJ, [D], o, n2, dd); }
var w0 = { }; w0[D] = day();
var w1 = clone(w0); w1[D].water = 1;
var dp1 = dplan("Jensen", true, w0, w1);
check(dp1.appends.length === 1 && dp1.appends[0][2] === 24 && dp1.appends[0][3] === "" && dp1.appends[0][4] === null, "first bottle adds a Daily row: 24 oz, E (Month formula) not written");
dd = [dp1.appends[0].slice()]; dd[0]._row = 2;
var w2 = clone(w1); w2[D].water = 2; w2[D].bankSpent = 1.5;
var dp2 = dplan("Jensen", true, w1, w2);
check(dp2.updates.length === 1 && dp2.updates[0].cols[2] === 48 && dp2.updates[0].cols[3] === 1.5 && !dp2.appends.length, "a second bottle and 1.5 h PTO change C and D of the same row");
var w3 = clone(w0);
var dp3 = dplan("Jensen", true, w2, w3);
check(dp3.deletes.length === 1, "back to nothing (and no bank value yet): the row is deleted");
dd[0][5] = 2.25;
var dp4 = dplan("Jensen", true, w2, w3);
check(dp4.updates.length === 1 && dp4.updates[0].cols[2] === "" && !dp4.deletes.length, "back to nothing on a day with a bank value: the row stays, C and D are blanked");
dd = [];
var hw = clone(w0); hw[D].water = 2;
var dp5 = dplan("Haley", false, w0, hw);
check(dp5.appends.length === 1 && dp5.appends[0][2] === 48 && dp5.appends[0][3] === "", "Haley: one 48 oz bottle (two 24 oz units) = 48 oz, no PTO");
// Haley's meds (Daily G, decided Dec 1: "Yes" or blank; a tier-1 box on her wheel)
dd = [];
var hv = clone(w0); hv[D].med = true;
var dv1 = dplan("Haley", false, w0, hv);
check(dv1.appends.length === 1 && dv1.appends[0][2] === "" && dv1.appends[0][3] === "" && dv1.appends[0][4] === null && dv1.appends[0][5] === "" && dv1.appends[0][6] === "Yes", "meds with no water: a Daily row with only G = Yes (E not written)");
dd = [dv1.appends[0].slice()]; dd[0]._row = 2;
var hvw = clone(hv); hvw[D].water = 2;
var dv2 = dplan("Haley", false, hv, hvw);
check(dv2.updates.length === 1 && JSON.stringify(dv2.updates[0].cols) === JSON.stringify({ 2: 48 }) && !dv2.appends.length && !dv2.deletes.length, "water on a meds day changes only C of the same row");
dd[0][2] = 48;
var hw2 = clone(hvw); delete hw2[D].med;
var dv3 = dplan("Haley", false, hvw, hw2);
check(dv3.updates.length === 1 && JSON.stringify(dv3.updates[0].cols) === JSON.stringify({ 6: "" }) && !dv3.deletes.length, "untick meds with water still logged: G is blanked, the row stays");
dd[0][6] = "";
var dv4 = dplan("Haley", false, hw2, w0);
check(dv4.deletes.length === 1, "no water and no meds: the row is deleted");
dd[0][2] = ""; dd[0][6] = "Yes";
var dv5 = dplan("Haley", false, hv, w0);
check(dv5.deletes.length === 1, "untick meds on a day with nothing else: the row is deleted");
var dv6 = dplan("Haley", false, w0, hv);
check(!dv6.updates.length && !dv6.appends.length && !dv6.deletes.length, "meds already Yes on the sheet: nothing written");
var vrows = [[T.keyToSerial(D), "Haley", "", "", "Dec 2026", "", "Yes"], [T.keyToSerial(D), "Jensen", 24, "", "Dec 2026", 1, "Yes"]];
var vread = T.fromSheet({ person: "Haley", wheel: "h", timeRows: [], dailyRows: vrows, napkinRows: [], shiftRows: [], shiftTypes: [], settings: [] }).days;
check(vread[D] && vread[D].med === true, "reading: Haley's G = Yes makes a day with med, even with no water");
var jread = T.fromSheet({ person: "Jensen", wheel: "j", timeRows: [], dailyRows: vrows, napkinRows: [], shiftRows: [], shiftTypes: [], settings: [] }).days;
check(jread[D] && !jread[D].med, "reading: Jensen's wheel never gets med");
var vread2 = T.fromSheet({ person: "Haley", wheel: "h", timeRows: [], dailyRows: [[T.keyToSerial(D), "Haley", 48, "", "Dec 2026", ""]], napkinRows: [], shiftRows: [], shiftTypes: [], settings: [] }).days;
check(vread2[D] && !vread2[D].med, "reading: a row with no G is not taken");
// Haley's vitamins (Daily H, decided Dec 1: "Yes" or blank; not a tier-1 box)
dd = [];
var hvt = clone(w0); hvt[D].vit = true;
var dt1 = dplan("Haley", false, w0, hvt);
check(dt1.appends.length === 1 && dt1.appends[0][6] === "" && dt1.appends[0][7] === "Yes" && dt1.appends[0][4] === null, "vitamins alone: a Daily row with only H = Yes");
dd = [dt1.appends[0].slice()]; dd[0]._row = 2;
var hboth = clone(hvt); hboth[D].med = true;
var dt2 = dplan("Haley", false, hvt, hboth);
check(dt2.updates.length === 1 && JSON.stringify(dt2.updates[0].cols) === JSON.stringify({ 6: "Yes" }) && !dt2.appends.length, "meds on a vitamins day changes only G of the same row");
dd[0][6] = "Yes";
var dt3 = dplan("Haley", false, hboth, hv);
check(dt3.updates.length === 1 && JSON.stringify(dt3.updates[0].cols) === JSON.stringify({ 7: "" }) && !dt3.deletes.length, "untick vitamins with meds still on: H is blanked, the row stays");
dd[0][7] = "";
var dt4 = dplan("Haley", false, hv, w0);
check(dt4.deletes.length === 1, "then untick meds: nothing left, the row is deleted");
check(dv1.appends[0].length === 9 && dv1.appends[0][7] === "" && dv1.appends[0][8] === "", "a meds-only row leaves H and I blank");
var trows = [[T.keyToSerial(D), "Haley", "", "", "Dec 2026", "", "", "Yes"]];
var tread = T.fromSheet({ person: "Haley", wheel: "h", timeRows: [], dailyRows: trows, napkinRows: [], shiftRows: [], shiftTypes: [], settings: [] }).days;
check(tread[D] && tread[D].vit === true && !tread[D].med, "reading: H = Yes gives vitamins, not meds");
var jtread = T.fromSheet({ person: "Jensen", wheel: "j", timeRows: [], dailyRows: [[T.keyToSerial(D), "Jensen", 24, "", "Dec 2026", 1, "Yes", "Yes"]], napkinRows: [], shiftRows: [], shiftTypes: [], settings: [] }).days;
check(jtread[D] && !jtread[D].vit && !jtread[D].med, "reading: Jensen's wheel never gets meds or vitamins");

/* ---------- 5. the hour bank ---------- */
function wday(k, hours, pto) {
  var p = k.split("-"), a = new Date(+p[0], +p[1] - 1, +p[2], 9).getTime();
  return day({ date: k, punches: hours ? [{ "in": a, out: a + hours * H }] : [], bankSpent: pto || 0 });
}
var bd = { "2026-11-20": wday("2026-11-20", 8), "2026-11-21": wday("2026-11-21", 0), "2026-11-22": wday("2026-11-22", 10), "2026-11-23": wday("2026-11-23", 4, 2) };
var be = P.bankEnds({ start: "2026-11-20", from: "2026-11-20", base: null, today: "2026-11-24", days: bd, otWeek: 42, now: at("2026-11-24T10:00:00-08:00") });
check(JSON.stringify(be) === JSON.stringify([{ key: "2026-11-20", end: 2 }, { key: "2026-11-21", end: -4 }, { key: "2026-11-22", end: 0 }, { key: "2026-11-23", end: 0 }]),
  "bank: 8 h, a day off, 10 h, 4 h + 2 h PTO from a fresh start ends at 2, -4, 0, 0 (" + JSON.stringify(be.map(function (x) { return x.end; })) + ")");
var be2 = P.bankEnds({ start: "2026-11-20", from: "2026-11-22", base: -4, today: "2026-11-24", days: bd, otWeek: 42, now: at("2026-11-24T10:00:00-08:00") });
check(JSON.stringify(be2.map(function (x) { return x.end; })) === "[0,0]", "bank: starting from a stored end (-4 on Nov 21) gives the same later ends");
var withBreak = clone(bd); withBreak["2026-11-22"].breaks = [{ start: withBreak["2026-11-22"].punches[0]["in"] + 3 * H, end: withBreak["2026-11-22"].punches[0]["in"] + 4 * H }];
check(P.bankEnds({ start: "2026-11-20", from: "2026-11-22", base: -4, today: "2026-11-23", days: withBreak, otWeek: 42, now: 0 })[0].end === -1, "bank: a 1 h break inside 10 h counts 9 h worked");
var run = clone(bd); run["2026-11-22"].punches[0].out = null;
check(P.bankEnds({ start: "2026-11-20", from: "2026-11-20", base: null, today: "2026-11-24", days: run, otWeek: 42, now: at("2026-11-24T10:00:00-08:00") }).length === 2, "bank: stops before a day whose work is still running");
check(P.bankEnds({ start: "2026-11-20", from: "2026-11-20", base: null, today: "2026-11-20", days: bd, otWeek: 42, now: 0 }).length === 0, "bank: today isn't finished, so it isn't stored");
// the same numbers as the J engine's own hour bank (overtimeInfo), worked out the engine's way
(function () {
  var allow = 42 / 7 * H, total = 0;
  ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"].forEach(function (k) { var d = bd[k]; total += P.workedMs(d, 0) - allow + (d.bankSpent || 0) * H; });
  check(Math.abs(total / H - be[3].end) < 1e-9, "bank: matches the engine's sum over the same days");
})();
// real artifact days: worked hours agree with the engine's own day totals (if the private fixture is here)
if (fx) {
  var tot = 0; Object.keys(fx.j).forEach(function (k) { tot += P.workedMs(fx.j[k], at("2026-11-28T23:59:00-08:00")); });
  check(tot > 0, "bank: real artifact days have work hours (" + (tot / H).toFixed(2) + " h over " + Object.keys(fx.j).length + " days)");
}

// from Monday Jan 4, 2027: 8 h a weekday, 1 h a weekend day (Jensen, Jan 1 2027)
(function () {
  function ends(from, base, to) { return P.bankEnds({ start: "2026-12-01", from: from, base: base, today: to, days: {}, otWeek: 42, now: at("2027-02-01T10:00:00-08:00") }).map(function (x) { return x.end; }); }
  check(JSON.stringify(ends("2026-12-28", 0, "2027-01-04")) === "[-6,-12,-18,-24,-30,-36,-42]", "bank: the week before keeps 6 h a day, so stored days don't change");
  check(JSON.stringify(ends("2027-01-04", 0, "2027-01-11")) === "[-8,-16,-24,-32,-40,-41,-42]", "bank: from Jan 4, 8 h Monday to Friday and 1 h Saturday and Sunday: still 42 a week");
  check(P.bankShare("2027-01-04", 47) === 9 && P.bankShare("2027-01-09", 47) === 1, "bank: another weekly line moves only the weekdays");
  var src = require("fs").readFileSync(__dirname + "/../js/engine-j.js", "utf8"), pl = require("fs").readFileSync(__dirname + "/../js/plan.js", "utf8"), cut = function (t) { var i = t.indexOf("  var WEEKDAY_BANK_FROM"); return t.slice(i, t.indexOf("\n  }\n", i)); };
  check(cut(src).length > 100 && cut(src) === cut(pl), "bank: the wheel and the saver use the same rule, word for word");
})();

/* ---------- 6. settings editors ---------- */
var cfg = { goal: 8, cap: 9, sleepGood: 7, sleepOk: 6, otWeek: 42, otYellow: 30, otRed: 40, bankStart: "2026-11-21", bankBase: 3 };
var pc = P.planConfig("j", cfg, Object.assign({}, cfg, { cap: 10, bankStart: "2026-01-01", bankBase: 99 }));
check(pc.length === 1 && pc[0].cell === "B13" && pc[0].value === 10, "changing the work cap writes B13 only (never B19 or B20)");
check(P.planConfig("h", { sleepGood: 7, sleepOk: 6 }, { goal: 8, cap: 9, sleepGood: 7.5, sleepOk: 6, slots: [] }).map(function (p) { return p.cell; }).join() === "B16", "Haley's good-sleep line writes B16");

/* ---------- 7. the shared napkin (milestone 3) ---------- */
var K28 = "2026-11-28", S28 = T.keyToSerial(K28), TICK = T.msToSerial(at("2026-11-28T08:40:00-08:00"));
var d0 = { chk: {}, rooms: {} }, d1 = { chk: { plants: true, create: true }, rooms: { r0: true } };
var ch = P.napkinChanges(d0, d1);
check(JSON.stringify(ch) === JSON.stringify([{ col: 1, on: true }, { col: 2, on: true }, { col: 14, on: true }]), "napkin changes: Plants B, Bedroom C, Create O (" + JSON.stringify(ch) + ")");
check(P.napkinChanges(d1, clone(d1)).length === 0, "the same ticks: no change");
check(P.napkinChanges(null, { chk: { future: true } })[0].col === 15 && P.napkinChanges({ chk: { future: true } }, null)[0].on === false, "a day record that appears or goes away counts as ticked / unticked");
check(P.napkinChanges({ chk: { sched: true }, rooms: {} }, { chk: { sched: true }, rooms: {}, acts: [1], water: 3 }).length === 0, "other changes to the day (timers, water) touch no napkin cell");
var pn = P.planNapkin({ "2026-11-28": ch }, [], TICK);
check(pn.updates.length === 0 && pn.appends.length === 1 && pn.appends[0].length === 16 && pn.appends[0][0] === S28 && pn.appends[0][1] === TICK && pn.appends[0][2] === TICK && pn.appends[0][14] === TICK && pn.appends[0][3] === "" && pn.appends[0][15] === "",
  "no row for the day yet: one new row A to P, the tick time in B, C, O only");
var rows = [[S28 - 1, 1], [S28, "", 5, "", "", "", "", "", "", "", 7]].map(function (c, i) { c._row = i + 2; return c; });
pn = P.planNapkin({ "2026-11-28": [{ col: 1, on: true }, { col: 2, on: true }, { col: 10, on: false }, { col: 3, on: false }] }, rows, TICK);
check(!pn.appends.length && JSON.stringify(pn.updates) === JSON.stringify([{ row: 3, col: 1, value: TICK }, { row: 3, col: 10, value: "" }]),
  "a row exists: Plants written, Bedroom (already ticked by the other phone) kept with its time, Schedule cleared, Kitchen (already blank) not written (" + JSON.stringify(pn.updates) + ")");
var dup = [[S28, "", 5], [S28, 9, "", "", "", "", "", "", "", 4]].map(function (c, i) { c._row = i + 10; return c; });
pn = P.planNapkin({ "2026-11-28": [{ col: 1, on: false }, { col: 9, on: false }, { col: 2, on: true }, { col: 4, on: true }] }, dup, TICK);
check(JSON.stringify(pn.updates) === JSON.stringify([{ row: 11, col: 1, value: "" }, { row: 11, col: 9, value: "" }, { row: 10, col: 4, value: TICK }]) && !pn.appends.length,
  "two rows for one day: unticking clears whichever row has it, a new tick goes in the first row, a tick already in either row is kept");
pn = P.planNapkin({ "2026-11-28": [{ col: 5, on: false }] }, [], TICK);
check(!pn.updates.length && !pn.appends.length, "unticking on a day with no row writes nothing");
var threw = false; try { P.planNapkin({ "2026-11-28": [{ col: 16, on: true }] }, [], TICK); } catch (e) { threw = true; }
check(threw, "a column past P (Q Level, R Month) is refused");

console.log("\n" + n + " checks, " + fails + " failed");
process.exit(fails ? 1 : 0);
