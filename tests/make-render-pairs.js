/* For render_check.py: for each engine snapshot, the days as the wheels should see them (with the
   shared napkin applied) and the same days after a trip through sheet rows.
   Run: TZ=America/Los_Angeles node tests/make-render-pairs.js > /tmp/pairs.json */
var RT = require("./roundtrip.js"), e = require("./engine-days.json"), fx = require("./fixtures/artifact-days.json");
var T = require("../js/translate.js");
function shared(daysBy) {
  var s = {};
  ["j", "h"].forEach(function (w) { Object.keys(daysBy[w]).forEach(function (k) { var d = daysBy[w][k], x = s[k] || { date: k, chk: {}, rooms: {} };
    Object.keys(d.chk || {}).forEach(function (c) { if (d.chk[c]) x.chk[c] = true; }); Object.keys(d.rooms || {}).forEach(function (c) { if (d.rooms[c]) x.rooms[c] = true; }); s[k] = x; }); });
  Object.keys(s).forEach(function (k) { if (!Object.keys(s[k].chk).length && !Object.keys(s[k].rooms).length) delete s[k]; });
  return s;
}
function want(daysBy) {
  var nap = shared(daysBy), out = {};
  ["j", "h"].forEach(function (w) { out[w] = JSON.parse(JSON.stringify(daysBy[w]));
    Object.keys(nap).forEach(function (k) { if (!out[w][k]) { out[w][k] = { date: k, punches: [], breaks: [], nap: [], acts: [], chk: {}, rooms: {} }; if (w === "h") out[w][k].shift = null; } out[w][k].chk = nap[k].chk; out[w][k].rooms = nap[k].rooms; }); });
  return { days: out, napkin: nap };
}
var cases = e.snapshots.map(function (s) { return { label: s.label, at: s.at, j: s.j, h: s.h, slots: e.hSlots }; });
cases.push({ label: "real artifact days", at: Date.parse("2026-11-28T08:30:00-08:00"), j: fx.j, h: fx.h, slots: fx.hSlots });
console.log(JSON.stringify(cases.map(function (c) {
  var daysBy = { j: c.j, h: c.h }, w = want(daysBy), rt = RT.roundTrip(daysBy, c.slots);
  return { label: c.label, at: c.at, slots: c.slots, orig: w, trip: { days: { j: rt.back.j.days, h: rt.back.h.days }, napkin: rt.back.j.napkin } };
})));
