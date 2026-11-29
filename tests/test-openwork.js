/* test-openwork.js: milestone 5, the hour bank's open-work rule (plan.js openWork / firstOpenWork):
   Work or a Break with no end that started more than 16 hours ago puts the bank on hold.
   Run: TZ=America/Los_Angeles node tests/test-openwork.js */
"use strict";
var P = require("../js/plan.js");
var fails = 0, n = 0;
function check(ok, what) { n++; if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + what); }
var H = 3600000, M = 60000;
var now = new Date(2026, 10, 28, 11, 0).getTime();
var t9 = new Date(2026, 10, 26, 9, 0).getTime();
check(P.OPEN_MAX === 16 * H, "the line is 16 hours");
check(!P.openWork(null, now) && !P.openWork({}, now), "no day / empty day: no open work");
check(!P.openWork({ punches: [{ in: t9, out: t9 + 8 * H }] }, now), "a punch with an end is fine");
check(P.openWork({ punches: [{ in: t9, out: null }] }, now), "a punch from 2 days ago with no end is open work");
check(!P.openWork({ punches: [{ in: now - 16 * H, out: null }] }, now), "exactly 16 h: still just running");
check(P.openWork({ punches: [{ in: now - 16 * H - M, out: null }] }, now), "16 h 1 min: open work");
check(P.openWork({ punches: [{ in: t9, out: t9 + 8 * H }], breaks: [{ start: t9 + 2 * H, end: null }] }, now), "a Break with no end counts too");
check(!P.openWork({ punches: [{ in: now - 2 * H, out: null }] }, now), "this morning's punch, still running: fine");
var days = {
  "2026-11-14": { punches: [{ in: t9 - 12 * 24 * H, out: null }] },   // before the fresh start: not the bank's business
  "2026-11-20": { punches: [{ in: t9 - 6 * 24 * H, out: t9 - 6 * 24 * H + H }] },
  "2026-11-24": { punches: [{ in: t9 - 2 * 24 * H, out: null }] },
  "2026-11-26": { punches: [{ in: t9, out: null }] },
  "2026-11-28": { punches: [{ in: now - 30 * H, out: null }] }        // today is never "finished"
};
check(P.firstOpenWork(days, "2026-11-15", "2026-11-28", now) === "2026-11-24", "the first finished day from the fresh start with open work: Nov 24");
check(P.firstOpenWork(days, "2026-11-25", "2026-11-28", now) === "2026-11-26", "from Nov 25: Nov 26");
check(P.firstOpenWork(days, "2026-11-27", "2026-11-28", now) === null, "today is left out");
// bankEnds already stops at a running day, so no end is written for it or after it
var ends = P.bankEnds({ start: "2026-11-25", from: "2026-11-25", base: 0, today: "2026-11-28", days: days, otWeek: 42, now: now });
check(ends.length === 1 && ends[0].key === "2026-11-25", "bankEnds writes Nov 25 and stops at Nov 26 (" + JSON.stringify(ends) + ")");
console.log("\n" + n + " checks, " + fails + " failed");
process.exit(fails ? 1 : 0);
