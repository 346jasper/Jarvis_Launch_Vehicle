/* crows-sheet.js: the Crow's Nest's stand-in sheet for the tests (test-crows-nest.js, crows_check.py), as the Sheets
   API would show it (FORMATTED_VALUE strings). VTI closes are the real public prices; every money figure is made up.
   Laid out like the live sheet on Nov 30, 2026: VTI History ends at row 3522 (Nov 27), Monthly G blank, B27 2026-11-28.
   Run directly to print the tabs as JSON. */
"use strict";
const { vtiCloses } = require("./crows-vti.js");
function baseTabs() {
  const vti = vtiCloses(); vti.push(["2026-11-27", 359.4]);
  const tabs = {
    "VTI History": [["Date", "Close"], ...vti.map(r => [r[0], r[1]])],
    "VTI Feed": [["field", "value"], ["price", "361.08"], ["tradetime", "2026-11-30 20:00"], ["history", "…"], ["Date", "Close"], ["11/29/2012 16:00:00", "#N/A"]],
    "Settings": Array.from({ length: 40 }, (_, i) => ["Setting " + (i + 1), ""]),
    // made-up money; A Month … V Tithe deposited, W Unassigned. G blank for every month (the live sheet on Nov 30).
    "Monthly": [["Month"], ...["Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026", "Dec 2026"].map((m, i) => {
      const r = Array(23).fill(""); r[0] = m;
      if (i < 4) { r[13] = "$1,000.00"; r[14] = "$800.00"; r[15] = "$300.00"; r[16] = "$150.00"; r[17] = i === 2 ? "$500.00" : "-"; r[18] = i === 2 ? "$2,000.00" : "-"; r[19] = "$4,000.00"; r[20] = "$1,500.00"; r[21] = "$150.00"; r[22] = i === 1 ? "$90.00" : "-"; if (i === 3) r[5] = "100.000"; }
      else for (let c = 1; c < 23; c++) if (c !== 5 && c !== 6 && c !== 7) r[c] = "-";
      return r;
    })],
    "Crow's Nest": [["Output", "Value"], ["Years to aggressive target", "8.0"], ["Date, aggressive", "Oct 2034"], ["Years to conservative target", "12.0"], ["Date, conservative", "Oct 2038"], ["Rate needed now", "90.8%"], ["Napkin today", "9"], ["Napkin, 7-day average", "4.5"],
      ["Average monthly paychecks", "$5,500"], ["High-water mark", "$2,750"]],
    "Time Log": [["Date", "Person", "Activity", "Start", "End", "Hours"]],
    "Napkin Log": [["Date"]]
  };
  const S = tabs.Settings;
  S[1][1] = "11.1%"; S[2][1] = "4.0%"; S[3][1] = "6.7%"; S[39][1] = "50.0%"; S[4][1] = "$355.14"; S[5][1] = "2026-11-29 16:20"; S[6][1] = "Work"; S[7][1] = "Jensen"; S[8][1] = "Haley";
  S[26][1] = "2026-11-28"; S[27][1] = "42"; S[28][1] = "35"; S[30][1] = "11.1%"; S[37][1] = "40"; S[38][1] = "5";
  return tabs;
}
module.exports = { baseTabs };
if (require.main === module) process.stdout.write(JSON.stringify(baseTabs()));
