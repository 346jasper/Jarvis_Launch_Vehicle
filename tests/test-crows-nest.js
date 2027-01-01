/* test-crows-nest.js: the Crow's Nest Refresh (js/crows-nest-core.js) against a stand-in sheet that answers like the
   Sheets API (FORMATTED_VALUE strings, USER_ENTERED writes). VTI closes are the real public prices (crows-vti.js);
   every money figure is made up (this repo is public).

   Checks: exactly which cells a Refresh writes, and the values (anchor, growth, Monthly G for Aug to Oct, today's close);
   a second Refresh writes only B5, B6 and B31; two phones refreshing at once (a date already appended, a G already
   filled); a quote before 16:00 is not saved; a typed G is kept; today's own close never moves today's anchor;
   the Crow's Nest tab is read only after every write; the exercise minimums come from Settings B38:B39; the Orbit
   weeks start at Settings B27; commutes never count. Run: TZ=America/Los_Angeles node tests/test-crows-nest.js */
"use strict";
const C = require("../js/crows-nest-core.js");
const { baseTabs } = require("./crows-sheet.js");

let pass = 0, fail = 0;
function check(ok, what) { if (ok) pass++; else fail++; console.log((ok ? "ok   " : "FAIL ") + what); }
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ---------- stand-in sheet ----------
const colN = s => s.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function parse(a1) {
  const m = a1.match(/^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/); if (!m) throw new Error("bad range " + a1);
  return { tab: m[1].replace(/''/g, "'"), c0: colN(m[2]) - 1, r0: (+m[3] || 1) - 1, c1: colN(m[4] || m[2]) - 1, r1: m[5] ? +m[5] - 1 : (m[4] ? Infinity : (+m[3] || 1) - 1) };
}
const fmtNum = v => (typeof v === "number" ? String(+v.toFixed(6)) : v);
function makeSheet(opts) {
  opts = opts || {};
  const tabs = baseTabs();
  const log = [];
  const sheet = {
    tabs, log, hooks: {},
    async getRange(a1) {
      const p = parse(a1), g = tabs[p.tab]; if (!g) throw new Error("no tab " + p.tab);
      log.push(["read", a1]);
      if (sheet.hooks.beforeRead) await sheet.hooks.beforeRead(a1);
      const out = [];
      for (let r = p.r0; r <= Math.min(p.r1, g.length - 1); r++) { const row = []; for (let c = p.c0; c <= p.c1; c++) row.push(g[r] && g[r][c] !== undefined ? fmtNum(g[r][c]) : ""); while (row.length && row[row.length - 1] === "") row.pop(); out.push(row); }
      while (out.length && !out[out.length - 1].length) out.pop();
      return out;
    },
    async writeRange(a1, values) {
      const p = parse(a1), g = tabs[p.tab]; log.push(["write", a1, values]);
      values.forEach((row, i) => row.forEach((v, j) => { while (g.length <= p.r0 + i) g.push([]); g[p.r0 + i][p.c0 + j] = v; }));
    },
    async appendRows(tab, rows) {
      const g = tabs[tab], at = g.length + 1; log.push(["append", tab, rows, at]); rows.forEach(r => g.push(r.slice())); return at;
    }
  };
  return sheet;
}
const NOW = new Date(2026, 10, 30, 20, 15);
const writesOf = sh => sh.log.filter(e => e[0] !== "read");
const cellsWritten = sh => writesOf(sh).map(e => e[0] === "append" ? e[1] + " row " + e[3] : e[1]);

(async () => {
  // ---------- 1. the first real Refresh (live sheet as of Nov 30 evening) ----------
  const sh = makeSheet();
  const res = await C.refresh(sh, NOW);
  check(JSON.stringify(cellsWritten(sh)) === JSON.stringify(["VTI History row 3523", "Settings!B5", "Settings!B6", "Settings!B31", "Monthly!G2", "Monthly!G3", "Monthly!G4"]),
    "first Refresh writes exactly: VTI History row 3523, Settings B5, B6, B31, Monthly G2 to G4 (" + cellsWritten(sh).join(", ") + ")");
  const ap = writesOf(sh)[0];
  check(JSON.stringify(ap[2]) === JSON.stringify([["2026-11-30", 361.08]]), "the new VTI History row is today's date and the quote: " + JSON.stringify(ap[2]));
  const w = a1 => writesOf(sh).find(e => e[1] === a1)[2][0][0];
  check(w("Settings!B5") === 355.1369, "Settings B5 = 355.1369 (expected 355.14): " + w("Settings!B5"));
  check(w("Settings!B6") === "2026-11-30 20:15", "Settings B6 = the tap's time as text, 2026-11-30 20:15 (USER_ENTERED makes it a date-time)");
  check(near(w("Settings!B31"), 0.1103, 0.00005) && String(w("Settings!B31")).split(".")[1].length <= 6, "Settings B31 about 0.1103, 6 decimals: " + w("Settings!B31"));
  check(w("Monthly!G2") === 340.9777 && w("Monthly!G3") === 345.8245 && w("Monthly!G4") === 351.0642,
    "Monthly G: Aug 340.9777, Sep 345.8245, Oct 351.0642 (expected 340.98 / 345.82 / 351.06)");
  check(!writesOf(sh).some(e => e[1] === "Monthly!G5"), "November's G waits (the month isn't finished)");
  const lastWrite = Math.max(...sh.log.map((e, i) => e[0] !== "read" ? i : -1)), cnRead = sh.log.findIndex(e => e[1] === "Crow's Nest!A1:B60");
  check(cnRead > lastWrite, "the Crow's Nest tab is read only after every write");
  check(!sh.log.some(e => e[0] !== "read" && /Crow's Nest/.test(e[1])), "the Crow's Nest tab is never written");
  check(res.cn["Years to aggressive target"] === "8.0" && res.rates[0] === "11.1%", "the page gets the Crow's Nest outputs by label and the rates from Settings B2:B3");
  check(JSON.stringify(res.rates) === JSON.stringify(["11.1%", "4.0%", "6.7%"]), "rates: B2 top, B3 the 4% rule, B4 growth, each its own cell");
  check(res.through === "2026-11-27", "today's anchor is fitted on closes through Nov 27 (before today), even with today's close saved");

  // ---------- 2. a second Refresh the same evening ----------
  sh.log.length = 0;
  await C.refresh(sh, new Date(2026, 10, 30, 20, 40));
  check(JSON.stringify(cellsWritten(sh)) === JSON.stringify(["Settings!B5", "Settings!B6", "Settings!B31"]), "a second Refresh writes only B5, B6 and B31 (" + cellsWritten(sh).join(", ") + ")");
  check(sh.tabs["VTI History"].filter(r => r[0] === "2026-11-30").length === 1, "no second Nov 30 row");

  // ---------- 3. two phones at once: the other phone appends today's close between our read and our append ----------
  const sh3 = makeSheet();
  let done3 = false;
  sh3.hooks.beforeRead = async a1 => { if (a1 === "VTI History!A2:B" && !done3 && sh3.log.filter(e => e[1] === "VTI History!A2:B").length === 2) { done3 = true; sh3.tabs["VTI History"].push(["2026-11-30", 361.08]); } };
  const r3 = await C.refresh(sh3, NOW);
  check(!writesOf(sh3).some(e => e[0] === "append"), "the other phone saved Nov 30 first: we append nothing");
  check(sh3.tabs["VTI History"].filter(r => r[0] === "2026-11-30").length === 1, "still one Nov 30 row");
  check(r3.notes.some(n => /already in VTI History/.test(n)), "and say so: " + r3.notes.join(" "));
  check(r3.close.date === "2026-11-30", "the other phone's close still counts for the chart's last point");

  // ---------- 4. two phones at once: the other phone fills Sep's G between our read and our write ----------
  const sh4 = makeSheet();
  sh4.hooks.beforeRead = async a1 => { if (a1 === "Monthly!A3:G3") sh4.tabs.Monthly[2][6] = 345.8245; };
  await C.refresh(sh4, NOW);
  check(!writesOf(sh4).some(e => e[1] === "Monthly!G3") && writesOf(sh4).some(e => e[1] === "Monthly!G2") && writesOf(sh4).some(e => e[1] === "Monthly!G4"),
    "a G the other phone just filled is not written again; the others still are");

  // ---------- 5. a typed G is kept ----------
  const sh5 = makeSheet(); sh5.tabs.Monthly[1][6] = "$341.00";
  await C.refresh(sh5, NOW);
  check(!writesOf(sh5).some(e => e[1] === "Monthly!G2") && sh5.tabs.Monthly[1][6] === "$341.00", "a G already typed (Aug) is never overwritten");

  // ---------- 6. a quote before 16:00 is not a close ----------
  const sh6 = makeSheet(); sh6.tabs["VTI Feed"][2][1] = "2026-11-30 13:05";
  const r6 = await C.refresh(sh6, new Date(2026, 10, 30, 13, 10));
  check(!writesOf(sh6).some(e => e[0] === "append"), "a 13:05 quote is not saved");
  check(r6.notes.some(n => /not a final close/.test(n)), "and the status says why");
  check(writesOf(sh6).find(e => e[1] === "Settings!B5")[2][0][0] === 355.1369, "B5 is the same either way (today's close never moves today's anchor)");

  // ---------- 7. gap fill from VTI Feed's history block ----------
  const sh7 = makeSheet(); sh7.tabs["VTI History"] = sh7.tabs["VTI History"].filter(r => r[0] !== "2026-11-25");
  sh7.tabs["VTI Feed"].push(["11/25/2026 16:00:00", "353.2"]);
  await C.refresh(sh7, NOW);
  const ap7 = writesOf(sh7).find(e => e[0] === "append");
  check(ap7 && JSON.stringify(ap7[2]) === JSON.stringify([["2026-11-25", 353.2], ["2026-11-30", 361.08]]), "a missing day in VTI Feed's history is added, oldest first, with today's close");

  // ---------- 8. every write is in the allowed set ----------
  const allowed = /^(VTI History|Settings!B5|Settings!B6|Settings!B31|Monthly!G\d+)$/;
  const all = [sh, sh3, sh4, sh5, sh6, sh7].flatMap(s => writesOf(s).map(e => e[0] === "append" ? e[1] : e[1]));
  check(all.every(a => allowed.test(a)), "no Refresh ever writes outside VTI History, Settings B5/B6/B31 and Monthly G");

  // ---------- 9. Orbit weeks: start at B27, minimums from B38:B39; bike commutes count (Dec 31) ----------
  const sh9 = makeSheet(), TL = sh9.tabs["Time Log"];
  TL.push(["2026-11-28", "Jensen", "Exercise", "2026-11-28 07:00", "2026-11-28 07:25", "0.42"], ["2026-11-28", "Jensen", "Exercise", "2026-11-28 18:00", "2026-11-28 18:20", "0.33"],
          ["2026-11-28", "Haley", "Exercise", "2026-11-28 08:00", "2026-11-28 08:04", "0.07"],
          ["2026-11-29", "Jensen", "Commute", "2026-11-29 07:00", "2026-11-29 08:00", "1", "", "Drive"], ["2026-11-29", "Haley", "Exercise", "2026-11-29 08:00", "2026-11-29 08:06", "0.1"],
          ["2026-11-29", "Jensen", "Work", "2026-11-29 09:00", "2026-11-29 15:00", "6"],
          ["2026-11-30", "Jensen", "Exercise", "2026-11-30 07:00", "2026-11-30 08:00", "1"],
          ["2026-11-20", "Jensen", "Exercise", "2026-11-20 07:00", "2026-11-20 08:00", "1"]);
  sh9.tabs["Napkin Log"].push(["2026-11-28", ...Array(15).fill(""), "6"], ["2026-11-30", ...Array(15).fill(""), "9"]);
  const o9 = await C.readOrbit(sh9, NOW);
  const wk = o9.weeks;
  check(wk.length === 1 && wk[0].start === "2026-11-23" && wk[0].days === 2 && wk[0].partial, "one short week (Mon Nov 23) with 2 finished days: Nov 28 and 29 (today waits; Nov 20 is before B27)");
  check(near(wk[0].ex, 2 / 4, 1e-9), "exercise: Jensen Nov 28 (25 + 20 min ≥ 40, split adds up), Haley Nov 29 (6 ≥ 5); Haley 4 min and Jensen's hour of driving don't count → 2 of 4 = 50%");
  check(near(wk[0].nap, 6 / 30, 1e-9), "napkin: 6 on Nov 28, no row on Nov 29 counts 0 → 6 / (15 × 2)");
  check(near(wk[0].work, 6 / ((42 + 35) * 2 / 7), 1e-9), "work: 6 h over (B28 + B29) × 2/7");
  // bike commutes, as on the wheel: Bike in full, a finished Bike + train leg 20 min once
  const ride = async (...rows) => { const s = makeSheet(); s.tabs["Time Log"].push(...rows.map(r => ["2026-11-29", "Jensen", ...r])); return (await C.readOrbit(s, NOW)).weeks[0].ex * 4; };
  const c = (a, b, type, leg) => ["Commute", "2026-11-29 " + a, b, "1", "", type, "", leg || ""], D = "2026-11-29 ";
  check(await ride(c("07:00", D + "07:45", "Bike")) === 1, "a 45 min Bike commute counts in full");
  check(await ride(c("07:00", D + "07:30", "Bike")) === 0, "30 min of Bike alone is under 40");
  check(await ride(c("07:00", D + "08:00", "Bike + train")) === 0, "one Bike + train leg is 20 min: not enough alone");
  check(await ride(c("07:00", D + "08:00", "Bike + train"), c("17:00", D + "18:00", "Bike + train")) === 1, "two Bike + train legs make 40");
  const lord = ["Lord Time", D + "07:10", String(46355 + (7 * 60 + 15.4) / 1440), "0.1", "", "While riding"];
  check(await ride(c("07:00", D + "07:10", "Bike + train"), lord, c("07:15", D + "08:00", "Bike + train")) === 0, "a leg cut by Lord Time (end shown as a bare number) is still one leg");
  check(await ride(c("07:00", D + "07:10", "Bike + train", "Paused"), c("07:30", D + "08:00", "Bike + train", "Continued")) === 0, "a paused and continued leg is still one leg");
  check(await ride(c("07:00", D + "08:00", "Bike + train"), c("17:00", "", "Bike + train")) === 0, "a leg still running doesn't count yet");
  check(await ride(c("07:00", D + "08:30", "Drive")) === 0, "driving never counts");
  sh9.tabs.Settings[37][1] = "50";
  check(near((await C.readOrbit(sh9, NOW)).weeks[0].ex, 1 / 4, 1e-9), "B38 raised to 50: Jensen's 45-min day no longer counts (1 of 4), so the line reads B38, not a constant");
  sh9.tabs.Settings[38][1] = "";
  check(near((await C.readOrbit(sh9, NOW)).weeks[0].ex, 0, 1e-9), "B39 blank: Haley's days never count (no made-up default)");
  check(o9.months.length === 4 && o9.months[3].inProgress && o9.months[2].R === 500, "monthly mountains: Aug to Nov, Nov in progress, Oct's Passive as it happened");

  check(o9.months[1].W === 90 && near(o9.months[1].overhead, 1000 + 800 + 300 + 90, 1e-9) && o9.months[0].overhead === 2100, "Orbit overhead = Reoccurring + Habits + Surprises + Unassigned (Monthly W, Sep's $90)");

  console.log("\n" + pass + " checks, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
