/* Run with: TZ=America/Los_Angeles node tests/test-translate.js
   1) real artifact days -> sheet rows -> back
   2) every day record the real engines produced in tests/engine-days.json (made by tests/drive_engines.py) -> back
   3) small checks: times, a sheet typed by hand, Haley's shift rows and drives */
"use strict";
var fs = require("fs"), path = require("path"), assert = require("assert");
var T = require("../js/translate.js"), RT = require("./roundtrip.js");
var fails = 0;
function report(name, diffs) {
  if (diffs.length) { fails++; console.log("FAIL " + name + " (" + diffs.length + ")"); diffs.slice(0, 30).forEach(function (d) { console.log("   " + d); }); }
  else console.log("ok   " + name);
}
if (new Date(2026, 10, 28).getTimezoneOffset() !== 480) { console.log("Run with TZ=America/Los_Angeles"); process.exit(2); }

// 1) the real days
var fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/artifact-days.json"), "utf8"));
var r1 = RT.roundTrip({ j: fx.j, h: fx.h }, fx.hSlots);
report("real artifact days (" + Object.keys(fx.j).length + " J, " + Object.keys(fx.h).length + " H) survive the trip", r1.diffs);
console.log("     " + r1.sheet.timeRows.length + " Time Log rows, " + r1.sheet.napkinRows.length + " Napkin Log rows, " + r1.sheet.dailyRows.length + " Daily rows, " + r1.sheet.shiftRows.length + " Shifts rows");

// 2) engine-made days
var ef = path.join(__dirname, "engine-days.json");
if (fs.existsSync(ef)) {
  var ed = JSON.parse(fs.readFileSync(ef, "utf8"));
  ed.snapshots.forEach(function (s) { report("engine snapshot: " + s.label, RT.roundTrip({ j: s.j, h: s.h }, ed.hSlots).diffs); });
} else console.log("skip engine snapshots (run tests/drive_engines.py first)");

// 3) small checks
var d3 = [];
function eq(a, b, what) { try { assert.deepStrictEqual(a, b); } catch (e) { d3.push(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); } }
var t = new Date(2026, 10, 28, 8, 37, 12, 345).getTime();
eq(T.serialToMs(T.msToSerial(t)), t, "ms survives serial");
eq(T.msToSerial(new Date(2026, 10, 28, 6, 0).getTime()), 46354.25, "6:00 am Nov 28 2026 is serial 46354.25");
eq(T.serialToKey(46354.25), "2026-11-28", "serial to day");
eq(T.keyToSerial("2026-11-28"), 46354, "day to serial");
// across the March DST change: wall-clock times stay wall-clock times
var dst = new Date(2027, 2, 14, 3, 30).getTime();
eq(T.serialToMs(T.msToSerial(dst)), dst, "time just after spring forward");
eq(T.serialToHM(0.875), "21:00", "21:00 from a time-of-day cell");
eq(T.serialToHM(0.27083333333333331), "06:30", "06:30 from the sheet's Shift Types");
// a sheet typed by hand: whole minutes, a running row, one exercise with results
var hand = [
  [46354, "Jensen", "Sleep", 46353.9375, 46354.27083333333],
  [46354, "Jensen", "Work", 46354.33333333333, 46354.5],
  [46354, "Jensen", "Break", 46354.5, 46354.520833333336],
  [46354, "Jensen", "Work", 46354.520833333336, ""],
  [46354, "Jensen", "Exercise", 46354.25, 46354.29166666667, "", "", "Basic 3", "", "", "", "", "", "", 20, 5, 30],
  [46354, "Haley", "Work", 46354.33333333333, 46354.5]
];
var rh = T.fromSheet({ person: "Jensen", wheel: "j", timeRows: hand, settings: [] }).days["2026-11-28"];
eq(rh.punches.length, 1, "work, break, work is one punch");
eq(rh.punches[0].out, null, "the punch is still running");
eq(rh.breaks.length, 1, "with one break");
eq(rh.acts[0].x, "basic3", "Basic 3 exercise");
eq(rh.acts[0].v, { pu: 20, pl: 5, sq: 30 }, "Basic 3 counts");
eq(new Date(rh.bed).getHours(), 22, "bed at 10:30 pm the night before");
// Haley: her shift sets the day's shift; Work and her 15-minute drives written from it are not read back
var slots = fx.hSlots, types = slots.map(function (s) { return ["Haley", s.n, T.hmToSerial(s.s), T.hmToSerial(s.e)]; });
var k = "2026-11-25", sa = new Date(2026, 10, 25, 6, 30).getTime(), sb = new Date(2026, 10, 25, 12, 30).getTime(), Mn = 60000;
var hRows = [
  [46351, "Haley", "Commute", T.msToSerial(sa - 15 * Mn), T.msToSerial(sa), "", "", "Drive"],
  [46351, "Haley", "Work", T.msToSerial(sa), T.msToSerial(sb)],
  [46351, "Haley", "Commute", T.msToSerial(sb), T.msToSerial(sb + 15 * Mn), "", "", "Drive"],
  [46351, "Haley", "Commute", T.msToSerial(sb + 60 * Mn), T.msToSerial(sb + 90 * Mn), "", "", "Drive"],
  [46351, "Haley", "Plan Time", T.msToSerial(sb + 120 * Mn), T.msToSerial(sb + 180 * Mn)]
];
var hres = T.fromSheet({ person: "Haley", wheel: "h", timeRows: hRows, shiftRows: [[46351, "Haley", "Open Reg", T.msToSerial(sa), T.msToSerial(sb)]], shiftTypes: types, settings: [] });
var hd = hres.days[k];
eq(hd.shift, 1, "Open Reg is shift type 2 (index 1)");
eq(hd.punches.length, 0, "her Work rows are not read back");
eq(hd.acts.map(function (x) { return x.k; }), ["commute", "sched"], "only her own drive and her Plan Time");
eq(hres.config.slots.length, 9, "nine shift types");
eq(hres.config.slots[3], { n: "Mid 2", s: "21:00", e: "05:00" }, "overnight shift type");
// rows for the other person, and a row with a name nobody knows, are left out (the second one is reported)
var odd = T.fromSheet({ person: "Jensen", wheel: "j", timeRows: [[46354, "Jensen", "Napping", 46354.5, 46354.6]], settings: [] });
eq(Object.keys(odd.days).length, 0, "unknown activity is not shown");
eq(odd.problems.length, 1, "and is reported");
// the formula columns are never part of what gets written
var cells = T.rowToCells({ date: "2026-11-28", person: "Jensen", act: "Work", start: t, end: null, type: "", leg: "" });
eq([cells[5], cells[6], cells[8]], [null, null, null], "F Hours, G Tier, I Month left alone");
eq(cells[4], "", "End is blank while running");
report("small checks", d3);

console.log(fails ? "\n" + fails + " test group(s) failed" : "\nall passed");
process.exit(fails ? 1 : 0);
