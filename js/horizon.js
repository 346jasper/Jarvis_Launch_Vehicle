/* horizon.js: the Crow's Nest's two horizons for any monthly overhead (P6, Dec 27), pure and node-testable, no network.
   The same rules as the Crow's Nest tab (Spec: Savings pace, Targets, Years to target):
     net    = income after tithe - overhead (a month)
     target = 12 x overhead / rate; top rate = Settings B2, bottom rate = Settings B3 (the 4% rule)
     years  = NPER(Settings B4, 12 x net, invested, target); date = start of this month + years, rounded to whole months.
   The Crow's Nest page itself shows the sheet's own numbers. A page that asks "what if overhead were X" (the Chartroom's
   mini porthole, P7) reads READS unformatted (sheetapi's batchGet) and calls:
     var inp = LVHorizon.inputs(nestRows, rateRows);      // throws with a plain message when something is missing
     var why = LVHorizon.check(inp);                      // null, or how this math and the sheet disagree (show it)
     var h = LVHorizon.horizons(inp, overheadPerMonth);   // dollars a month
   h = {overhead, net, need, top, bottom}; top and bottom = {rate, target, state, years, key, label}; state is "years",
   "covered" (already there) or "never" ("Not reached at this pace"); key "2065-05" and label "May 2065" only with "years".
   Saved money is assumed to be invested, as on the sheet. */
(function (root) {
  "use strict";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var READS = { nest: "'Crow''s Nest'!A1:B60", rates: "Settings!B2:B4" };
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  // the Crow's Nest tab's rows (label, value) and Settings B2:B4, both unformatted
  function inputs(nest, rates) {
    var by = {}; (nest || []).forEach(function (r) { if (r && r[0]) by[String(r[0]).trim()] = r[1]; });
    function get(label) { if (!isNum(by[label])) throw new Error("Crow's Nest tab: \"" + label + "\" isn't a number."); return by[label]; }
    function rate(i, cell) { var v = rates && rates[i] && rates[i][0]; if (!isNum(v) || v <= 0) throw new Error("Settings " + cell + " isn't a rate above 0."); return v; }
    var overhead = get("Average monthly expenses"), d = new Date(Date.UTC(1899, 11, 30) + get("This month") * 864e5);
    return { overhead: overhead, income: get("Average monthly net") + overhead, invested: get("Invested value"),
      top: rate(0, "B2"), bottom: rate(1, "B3"), growth: rate(2, "B4"), month: d.getUTCFullYear() * 12 + d.getUTCMonth(),
      sheet: { top: by["Years to aggressive target"], bottom: by["Years to conservative target"] } };
  }
  // years until pv, growing g a year with pmt added at each year's end, reaches fv; null when it never does
  function nper(g, pmt, pv, fv) {
    var r = (fv * g + pmt) / (pv * g + pmt); if (!(r > 0) || !isFinite(r)) return null;
    var n = Math.log(r) / Math.log(1 + g); return n >= 0 ? n : null;
  }
  function half(inp, overhead, net, rate) {
    var target = 12 * overhead / rate, out = { rate: rate, target: target, state: "covered", years: 0, key: null, label: "" };
    if (inp.invested >= target) return out;
    var n = nper(inp.growth, 12 * net, inp.invested, target);
    if (n === null) { out.state = "never"; out.years = null; return out; }
    var m = inp.month + Math.round(n * 12), y = Math.floor(m / 12);
    out.state = "years"; out.years = n; out.key = y + "-" + pad(m % 12 + 1); out.label = MON[m % 12] + " " + y;
    return out;
  }
  function horizons(inp, overhead) {
    if (!isNum(overhead) || overhead <= 0) throw new Error("The overhead must be more than $0 a month.");
    var net = inp.income - overhead;
    return { overhead: overhead, net: net, need: inp.invested > 0 ? 12 * overhead / inp.invested : null,
      top: half(inp, overhead, net, inp.top), bottom: half(inp, overhead, net, inp.bottom) };
  }
  // at the sheet's own overhead, the years here must equal the sheet's
  function check(inp) {
    var h = horizons(inp, inp.overhead), bad = [];
    ["top", "bottom"].forEach(function (k) {
      var s = inp.sheet[k], y = h[k].years, same = isNum(s) ? y !== null && Math.abs(s - y) < 0.01 : h[k].state === "never";
      if (!same) bad.push(k + " " + (y === null ? "never" : y.toFixed(1)) + " here, " + (isNum(s) ? s.toFixed(1) : s || "blank") + " on the sheet");
    });
    return bad.length ? "Horizon check: " + bad.join("; ") + "." : null;
  }
  var api = { READS: READS, inputs: inputs, horizons: horizons, check: check };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.LVHorizon = api;
})(this);
