/* test-horizon.js: js/horizon.js, the two horizons for any overhead (P6). Made-up money. The expected years come from
   compounding month by month in plain steps, not from the formula. Run: node tests/test-horizon.js */
"use strict";
const H = require("../js/horizon.js");
let pass = 0, fail = 0; const check = (ok, what) => { ok ? pass++ : fail++; console.log((ok ? "ok   " : "FAIL ") + what); };
const near = (a, b, t) => Math.abs(a - b) <= t;
const nest = o => Object.entries(Object.assign({ "This month": 46357, "Average monthly expenses": 5000, "Average monthly net": 1000, "Invested value": 100000,
  "Years to aggressive target": 0, "Years to conservative target": 0 }, o || {}));
const rates = [[0.11], [0.04], [0.07]];
// grow the balance a year at a time (savings added at year end), then find the fraction inside the last year the way NPER does
function slow(pv, yearly, g, target) { let b = pv, n = 0; while (n < 500) { const next = b * (1 + g) + yearly; if (next >= target) return [n, n + 1]; if (next <= b) return null; b = next; n++; } return null; }

const inp = H.inputs(nest(), rates);
check(inp.income === 6000 && inp.overhead === 5000 && inp.month === 2026 * 12 + 11, "inputs: income = net + overhead, month = Dec 2026");
for (const o of [5000, 3000, 2000, 5900]) {
  const h = H.horizons(inp, o);
  for (const [k, r] of [["top", 0.11], ["bottom", 0.04]]) {
    const s = slow(100000, 12 * (6000 - o), 0.07, 12 * o / r), x = h[k];
    check(near(x.target, 12 * o / r, 1e-6) && s && x.years > s[0] && x.years <= s[1], `$${o} a month, ${k}: ${x.years.toFixed(2)} years is between ${s} by hand (${x.label})`);
    const m = 2026 * 12 + 11 + Math.round(x.years * 12); check(x.key === Math.floor(m / 12) + "-" + String(m % 12 + 1).padStart(2, "0"), "  its date is this month + the years: " + x.key);
  }
}
check(H.horizons(inp, 3000).bottom.years < H.horizons(inp, 5000).bottom.years, "less overhead comes sooner");
check(H.horizons(inp, 9000).bottom.state === "never" && H.horizons(inp, 9000).bottom.years === null, "spending more than we earn: never at this pace");
check(H.horizons(inp, 300).top.state === "covered", "investments already past the target: covered");
check(near(H.horizons(inp, 5000).need, 0.6, 1e-9), "rate needed now = a year of overhead / invested");
const h = H.horizons(inp, 5000), good = nest({ "Years to aggressive target": h.top.years, "Years to conservative target": h.bottom.years });
check(H.check(H.inputs(good, rates)) === null, "check: agrees with a sheet that says the same");
check(/^Horizon check: bottom .* on the sheet\.$/.test(H.check(H.inputs(nest({ "Years to aggressive target": h.top.years, "Years to conservative target": 99 }), rates))), "check: says so when the sheet differs");
check(H.check(H.inputs(nest({ "Average monthly net": -4000, "Years to aggressive target": "Not reached at this pace", "Years to conservative target": "Not reached at this pace" }), rates)) === null, "check: 'Not reached at this pace' agrees with never");
const throws = f => { try { f(); return false; } catch (e) { return true; } };
check(throws(() => H.inputs(nest({ "Invested value": "" }), rates)) && throws(() => H.inputs(nest(), [[0.11], [""], [0.07]])) && throws(() => H.horizons(inp, 0)), "a missing number, rate or overhead is refused, never guessed");
console.log("\n" + pass + " checks, " + fail + " failed"); process.exit(fail ? 1 : 0);
