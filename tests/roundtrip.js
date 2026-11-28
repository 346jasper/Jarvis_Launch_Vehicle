/* roundtrip.js: shared test helpers. Writes day records out as sheet cells the way the Sheets API
   hands them back (numbers stay numbers, trailing blanks dropped), reads them back with fromSheet(),
   and compares the result with the original after tidying fields that mean the same thing. */
"use strict";
var T = require("../js/translate.js");

function trimCells(c) { c = c.map(function (v) { return v == null ? "" : v; }); while (c.length && c[c.length - 1] === "") c.pop(); return c; }
function toSheet(people, daysBy, slots) {
  var out = { timeRows: [], dailyRows: [], napkinRows: [], shiftRows: [], shiftTypes: [], skipped: [] };
  Object.keys(daysBy).forEach(function (w) {
    var tr = T.daysToTimeRows(people[w], daysBy[w]);
    out.skipped = out.skipped.concat(tr.skipped);
    tr.rows.forEach(function (r) { out.timeRows.push(trimCells(T.rowToCells(r))); });
    T.daysToDailyRows(people[w], daysBy[w]).forEach(function (c) { out.dailyRows.push(trimCells(c)); });
    if (w === "h") T.daysToShiftRows(people.h, daysBy.h, slots).forEach(function (c) { out.shiftRows.push(c); });
  });
  // the napkin is one shared row per day: a tick on either wheel counts for both
  var shared = sharedNapkin(daysBy);
  Object.keys(shared).sort().forEach(function (k) { var r = T.daysToNapkinRow(k, shared[k], Date.parse(k + "T12:00:00")); if (r) out.napkinRows.push(trimCells(r)); });
  slots.forEach(function (s) { out.shiftTypes.push([people.h, s.n, T.hmToSerial(s.s), T.hmToSerial(s.e)]); });
  return out;
}
function sharedNapkin(daysBy) {
  var shared = {};
  Object.keys(daysBy).forEach(function (w) {
    Object.keys(daysBy[w]).forEach(function (k) {
      var d = daysBy[w][k], s = shared[k] || { chk: {}, rooms: {} };
      Object.keys(d.chk || {}).forEach(function (c) { if (d.chk[c]) s.chk[c] = true; });
      Object.keys(d.rooms || {}).forEach(function (c) { if (d.rooms[c]) s.rooms[c] = true; });
      shared[k] = s;
    });
  });
  return shared;
}
// what each wheel should see after the trip: its own days, with the shared napkin on every day
function expected(daysBy, w, isH) {
  var shared = sharedNapkin(daysBy), out = JSON.parse(JSON.stringify(daysBy[w]));
  Object.keys(shared).forEach(function (k) {
    var s = shared[k]; if (!Object.keys(s.chk).length && !Object.keys(s.rooms).length) return;
    if (!out[k]) out[k] = { date: k };
    out[k].chk = s.chk; out[k].rooms = s.rooms;
  });
  return out;
}
function norm(d, isH) {
  var o = {};
  o.punches = (d.punches || []).map(function (p) { return [p["in"], p.out == null ? null : p.out]; }).sort(cmp);
  o.breaks = (d.breaks || []).map(function (b) { return [b.start, b.end == null ? null : b.end]; }).sort(cmp);
  o.nap = (d.nap || []).length;
  o.acts = (d.acts || []).map(function (x) {
    var y = {}; Object.keys(x).sort().forEach(function (k) { if (k === "v" && (!x.v || !Object.keys(x.v).length)) return; if (k === "cont" && !x.cont) return; if (k === "side" && !x.side) return; y[k] = x[k] == null ? null : x[k]; });
    return y;
  }).sort(function (a, b) { return a["in"] - b["in"] || (a.k < b.k ? -1 : 1); });
  var sl = []; if (d.bed != null) sl.push([d.bed, d.wake == null ? null : d.wake]);
  (d.sleeps || []).forEach(function (s) { sl.push([s.bed, s.wake == null ? null : s.wake]); });
  o.sleep = sl.sort(cmp);
  o.leftHome = d.leftHome == null ? null : d.leftHome; o.backHome = d.backHome == null ? null : d.backHome;
  o.water = d.water || 0; o.bankSpent = isH ? 0 : (d.bankSpent || 0);
  o.chk = Object.keys(d.chk || {}).filter(function (k) { return d.chk[k]; }).sort();
  o.rooms = Object.keys(d.rooms || {}).filter(function (k) { return d.rooms[k]; }).sort();
  o.cpause = d.cpause ? { m: d.cpause.m, since: d.cpause.since } : null;
  if (isH) o.shift = d.shift == null ? null : d.shift;
  return o;
}
function cmp(a, b) { return a[0] - b[0]; }
function emptyNorm(o) { return !o.punches.length && !o.breaks.length && !o.nap && !o.acts.length && !o.sleep.length && o.leftHome == null && o.backHome == null && !o.water && !o.bankSpent && !o.chk.length && !o.rooms.length && !o.cpause && (o.shift == null); }
function compare(a, b, isH, label) {
  var keys = {}, diffs = [];
  Object.keys(a).forEach(function (k) { keys[k] = 1; }); Object.keys(b).forEach(function (k) { keys[k] = 1; });
  Object.keys(keys).sort().forEach(function (k) {
    var na = a[k] ? norm(a[k], isH) : null, nb = b[k] ? norm(b[k], isH) : null;
    if (na && emptyNorm(na)) na = null; if (nb && emptyNorm(nb)) nb = null;
    if (JSON.stringify(na) !== JSON.stringify(nb)) {
      var f = []; if (na && nb) Object.keys(na).forEach(function (n) { if (JSON.stringify(na[n]) !== JSON.stringify(nb[n])) f.push(n + ": " + JSON.stringify(na[n]) + " -> " + JSON.stringify(nb[n])); });
      else f.push(na ? "day disappeared" : "day appeared: " + JSON.stringify(nb));
      diffs.push(label + " " + k + ": " + f.join("; "));
    }
  });
  return diffs;
}
function settingsFor(people) { var s = []; s[6] = "Work"; s[7] = people.j; s[8] = people.h; s[11] = 8; s[12] = 9; s[13] = 7; s[14] = 6; s[15] = 7; s[16] = 6; s[17] = 42; s[19] = 0; s[20] = 30; s[21] = 40; s[22] = 96; s[23] = 45; return s; }
function roundTrip(daysBy, slots) {
  var people = { j: "Jensen", h: "Haley" }, sheet = toSheet(people, daysBy, slots), diffs = [], back = {};
  ["j", "h"].forEach(function (w) {
    if (!daysBy[w]) return;
    var res = T.fromSheet({ person: people[w], wheel: w, timeRows: sheet.timeRows, dailyRows: sheet.dailyRows, napkinRows: sheet.napkinRows, shiftRows: sheet.shiftRows, shiftTypes: sheet.shiftTypes, settings: settingsFor(people) });
    back[w] = res;
    diffs = diffs.concat(res.problems.map(function (p) { return w + " problem: " + p; }));
    diffs = diffs.concat(compare(expected(daysBy, w), res.days, w === "h", w));
  });
  return { diffs: diffs, sheet: sheet, back: back };
}
module.exports = { roundTrip: roundTrip, toSheet: toSheet, compare: compare, norm: norm };
