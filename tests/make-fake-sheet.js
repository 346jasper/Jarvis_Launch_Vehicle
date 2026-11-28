/* make-fake-sheet.js: a stand-in for "2027 and Beyond" for tests/page_check.py, built from the real
   artifact days (as sheet rows), the real Settings values, Activities and Shift Types, plus:
   an old row from Nov 1 (must not be read), and a past shift of Haley's with the Work and
   drive rows that milestone 4 will write from it (must not be counted twice).
   Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json */
var T = require("../js/translate.js"), RT = require("./roundtrip.js"), fx = require("./fixtures/artifact-days.json");
var people = { j: "Jensen", h: "Haley" };
var sheet = RT.toSheet(people, { j: fx.j, h: fx.h }, fx.hSlots);
function ser(s) { return T.msToSerial(Date.parse(s)); }
// Nov 1: older than 8 days, so the page must skip it even though it is above the recent rows
sheet.timeRows.unshift([T.keyToSerial("2026-11-01"), "Jensen", "Work", ser("2026-11-01T09:00:00-07:00"), ser("2026-11-01T17:00:00-07:00")]);
// Haley worked Mid 1 (08:00 to 16:00) on Nov 26: her shift row plus the rows written from it
var k = T.keyToSerial("2026-11-26");
sheet.shiftRows.unshift([k, "Haley", "Mid 1", ser("2026-11-26T08:00:00-08:00"), ser("2026-11-26T16:00:00-08:00")]);
sheet.timeRows.push([k, "Haley", "Commute", ser("2026-11-26T07:45:00-08:00"), ser("2026-11-26T08:00:00-08:00"), "", "", "Drive"]);
sheet.timeRows.push([k, "Haley", "Work", ser("2026-11-26T08:00:00-08:00"), ser("2026-11-26T16:00:00-08:00")]);
sheet.timeRows.push([k, "Haley", "Commute", ser("2026-11-26T16:00:00-08:00"), ser("2026-11-26T16:15:00-08:00"), "", "", "Drive"]);
var settings = ["Value", 0.12, 0.04, 0.07, "", "", "Work", "Jensen", "Haley", "12PxBxongBwjNDK8U2X-A8SaOyGVpr4FSzfVO8kvtr04", "jensen.test@example.com",
  8, 9, 7, 6, 7, 6, 42, "", 0, 30, 40, 96, 45, "jensen.test@example.com", "haley.test@example.com", ""];
var acts = [["Activity", "Person", "Tier", "Order", "Notes"]];
[["Sleep", "Momentum maintainer"], ["Exercise", "Momentum maintainer"], ["Lord Time", "Momentum maintainer"], ["Work", "Other"], ["Break", "Other"], ["Commute", "Other"], ["House check", "Order creator"], ["Schedule", "Order creator"], ["Budget", "Order creator"], ["Meal prep", "Order creator"], ["Logistics", "Order creator"], ["Create", "Order creator"], ["Future", "Order creator"], ["Peace Time", "Other"]].forEach(function (a, i) { acts.push([a[0], "Jensen", a[1], i + 1]); });
[["Sleep", "Momentum maintainer"], ["Plan Time", "Momentum maintainer"], ["Lord Time", "Momentum maintainer"], ["Exercise", "Other"], ["Work", "Other"], ["Commute", "Other"], ["House check", "Order creator"], ["Schedule", "Order creator"], ["Budget", "Order creator"], ["Meal prep", "Order creator"], ["Logistics", "Order creator"], ["Create", "Order creator"], ["Future", "Order creator"]].forEach(function (a, i) { acts.push([a[0], "Haley", a[1], i + 1]); });
var tabs = {
  "Settings": settings.map(function (v, i) { return ["Setting " + (i + 1), v]; }),
  "Activities": acts,
  "Shift Types": [["Person", "Name", "Start", "End"]].concat(sheet.shiftTypes),
  "Time Log": [["Date", "Person", "Activity", "Start", "End", "Hours", "Tier", "Type", "Month", "Leg", "Miles", "Routes", "Yards", "Level", "Pushups", "Pullups", "Squats"]].concat(sheet.timeRows),
  "Napkin Log": [["Date"].concat(T.NAP_COLS, ["Level", "Month"])].concat(sheet.napkinRows),
  "Daily": [["Date", "Person", "Water (oz)", "PTO used (h)", "Month"]].concat(sheet.dailyRows),
  "Shifts": [["Date", "Person", "Shift type", "Start", "End"]].concat(sheet.shiftRows)
};
console.log(JSON.stringify({ tabs: tabs, skipped: sheet.skipped }));
