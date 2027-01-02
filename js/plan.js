/* plan.js: works out which sheet cells and rows a change needs. Pure functions, no network:
   writer.js calls them with what the sheet held at the last read and what the wheel wants now,
   then does the writes. Kept separate so the tests can check every plan without a browser.

   A plan never touches the formula columns (Time Log F, G, I; Daily E) and only looks at the
   dates a change actually affects, so a tap never rewrites rows it didn't change. */
(function (root) {
  "use strict";
  var T = root.HelmTranslate || (typeof require !== "undefined" ? require("./translate.js") : null);
  var H = 3600000, M = 60000;
  var FORMULA_COLS = { 5: true, 6: true, 8: true };          // Time Log F Hours, G Tier, I Month
  var TL_COLS = 17;                                           // A to Q

  /* ---------- cell comparison ---------- */
  function norm(v) {
    if (v == null || v === "") return "";
    if (typeof v === "number") return isFinite(v) ? Number(v.toFixed(8)).toString() : "";
    return String(v).trim();
  }
  function sameCell(a, b) { return norm(a) === norm(b); }
  // a Time Log row as one string: every column the app writes (A to E, H, J to Q)
  function timeSig(cells) {
    var out = [];
    for (var i = 0; i < TL_COLS; i++) if (!FORMULA_COLS[i]) out.push(norm(cells[i]));
    return out.join("|");
  }
  function colLetter(i) { return String.fromCharCode(65 + i); }

  /* ---------- Time Log ---------- */
  // rows the app must leave alone: Haley's Work and Break rows and her 15-minute drives are
  // written from her shifts (milestone 4), so saving her wheel never adds or removes them
  function hOwnedByShifts(cells, drives) {
    var act = String(cells[2] || "").trim();
    if (act === "Work" || act === "Break") return true;
    if (act === "Commute" && String(cells[7] || "").trim() === "Drive" && typeof cells[3] === "number" && typeof cells[4] === "number") {
      return !!drives[T.serialToMs(cells[3]) + "-" + T.serialToMs(cells[4])];
    }
    return false;
  }
  // which rows the wheel's day records stand for, grouped by date (each a list of cell arrays)
  function rowsByDate(person, isH, days, drives) {
    var by = {};
    T.daysToTimeRows(person, days).rows.forEach(function (r) {
      var c = T.rowToCells(r);
      if (isH && hOwnedByShifts(c, drives)) return;
      (by[r.date] = by[r.date] || []).push(c);
    });
    return by;
  }
  function bag(list) { return (list || []).map(timeSig).sort().join("\n"); }

  /* planTime: what to write to Time Log for one person when their day records go from oldDays to newDays.
     sheetRows: the Time Log rows as last read (cell arrays with ._row), every person.
     drives: Haley's shift drive windows ("startMs-endMs" -> true), from driveWindows().
     Returns { updates: [{row, cols: {index: value}, expect}], appends: [cells], deletes: [{row, expect}], dates: [...] } */
  function planTime(person, isH, oldDays, newDays, sheetRows, drives) {
    drives = drives || {};
    var oldBy = rowsByDate(person, isH, oldDays, drives), newBy = rowsByDate(person, isH, newDays, drives);
    var dates = {};
    Object.keys(oldBy).concat(Object.keys(newBy)).forEach(function (k) { if (bag(oldBy[k]) !== bag(newBy[k])) dates[k] = true; });
    var plan = { updates: [], appends: [], deletes: [], dates: Object.keys(dates).sort(), missing: 0 };
    plan.dates.forEach(function (k) {
      var serial = T.keyToSerial(k);
      // only the rows the wheel was showing for this date are its to change: a hand-typed row the wheel
      // couldn't read (a typo in an activity name, say) is left alone
      var left = {};
      (oldBy[k] || []).forEach(function (c) { var s = timeSig(c); left[s] = (left[s] || 0) + 1; });
      var have = sheetRows.filter(function (c) {
        return typeof c[0] === "number" && Math.abs(c[0] - serial) < 1e-6 && String(c[1] || "").trim() === person && !(isH && hOwnedByShifts(c, drives));
      }).map(function (c) { return { c: c, sig: timeSig(c), used: false }; }).filter(function (h) {
        if (!left[h.sig]) return false;
        left[h.sig]--; return true;
      });
      // what the wheel showed but the sheet no longer holds: the sheet changed since the last read
      Object.keys(left).forEach(function (s) { plan.missing += left[s]; });
      var want = (newBy[k] || []).map(function (c) { return { c: c, sig: timeSig(c), used: false }; });
      // 1. rows that are already right stay as they are
      want.forEach(function (w) { var h = have.filter(function (x) { return !x.used && x.sig === w.sig; })[0]; if (h) { h.used = true; w.used = true; } });
      // 2. the same session changed (same activity and start, or the same activity in the same order): change only its cells
      function pair(match) {
        want.forEach(function (w) {
          if (w.used) return;
          var h = have.filter(function (x) { return !x.used && match(x.c, w.c); })[0];
          if (!h) return;
          h.used = true; w.used = true;
          var cols = {};
          for (var i = 0; i < TL_COLS; i++) if (!FORMULA_COLS[i] && !sameCell(h.c[i], w.c[i])) cols[i] = w.c[i] == null ? "" : w.c[i];
          plan.updates.push({ row: h.c._row, cols: cols, expect: h.c });
        });
      }
      pair(function (a, b) { return sameCell(a[2], b[2]) && sameCell(a[3], b[3]); });
      pair(function (a, b) { return sameCell(a[2], b[2]); });
      // 3. what is left over is added or deleted
      want.forEach(function (w) { if (!w.used) plan.appends.push(w.c); });
      have.forEach(function (h) { if (!h.used) plan.deletes.push({ row: h.c._row, expect: h.c }); });
    });
    plan.appends.sort(function (a, b) { return a[3] - b[3]; });
    return plan;
  }

  /* ---------- Daily (water and PTO) ---------- */
  // Daily columns: A Date, B Person, C Water (oz), D PTO used (h), E Month (formula), F Hour bank end (h), G Meds and H Vitamins ("Yes" or blank; Haley), I Workouts (a count or blank; Haley)
  var YES = "Yes";
  function dailyWant(day, isJ) {
    var oz = ((day && day.water) || 0) * 24, pto = isJ ? ((day && day.bankSpent) || 0) : 0, med = !!(day && day.med), vit = !!(day && day.vit), wo = isJ ? 0 : ((day && day.wo) || 0);
    return { c: oz > 0 ? oz : "", d: pto > 0 ? pto : "", g: med ? YES : "", h: vit ? YES : "", i: wo > 0 ? wo : "" };
  }
  function findDaily(rows, key, person) {
    var s = T.keyToSerial(key);
    return rows.filter(function (c) { return typeof c[0] === "number" && Math.abs(c[0] - s) < 1e-6 && String(c[1] || "").trim() === person; });
  }
  /* planDaily: for each day key that changed, the Daily cells to write.
     Returns { updates: [{row, cols, expect}], appends: [cells A to I], deletes: [{row, expect}] } */
  function planDaily(person, isJ, keys, oldDays, newDays, dailyRows) {
    var plan = { updates: [], appends: [], deletes: [] };
    keys.forEach(function (k) {
      var was = dailyWant(oldDays[k], isJ), now = dailyWant(newDays[k], isJ);
      var rows = findDaily(dailyRows, k, person), r = rows[0];
      if (r) {
        var cols = {};
        if (!sameCell(r[2], now.c)) cols[2] = now.c;
        if (isJ && !sameCell(r[3], now.d)) cols[3] = now.d;
        if (!isJ && !sameCell(r[3], "")) cols[3] = "";   // Haley's rows never carry PTO
        if (!sameCell(r[6], now.g)) cols[6] = now.g;
        if (!sameCell(r[7], now.h)) cols[7] = now.h;
        if (!isJ && !sameCell(r[8], now.i)) cols[8] = now.i;
        if (!Object.keys(cols).length) return;
        var empty = now.c === "" && now.d === "" && now.g === "" && now.h === "" && (isJ ? norm(r[8]) === "" : now.i === "") && norm(r[5]) === "";
        if (empty) plan.deletes.push({ row: r._row, expect: r });
        else plan.updates.push({ row: r._row, cols: cols, expect: r });
      } else if (now.c !== "" || now.d !== "" || now.g !== "" || now.h !== "" || now.i !== "") {
        if (was.c === now.c && was.d === now.d && was.g === now.g && was.h === now.h && was.i === now.i) return;
        plan.appends.push([T.keyToSerial(k), person, now.c, now.d, null, "", now.g, now.h, now.i]);
      }
    });
    return plan;
  }

  /* ---------- the hour bank (Jensen) ---------- */
  // hours worked in a day record, exactly as the J engine counts them (dayTotals: punches minus breaks)
  function overlap(a1, b1, a2, b2) { return Math.max(0, Math.min(b1, b2) - Math.max(a1, a2)); }
  function workedMs(day, now) {
    var punches = (day && day.punches) || [], breaks = (day && day.breaks) || [];
    var gross = 0, brk = 0;
    punches.forEach(function (p) {
      var pi = p["in"], po = p.out == null ? now : p.out;
      gross += Math.max(0, po - pi);
      breaks.forEach(function (b) { brk += overlap(pi, po, b.start, b.end == null ? now : b.end); });
    });
    return Math.max(0, gross - brk);
  }
  function running(day) {
    return ((day && day.punches) || []).some(function (p) { return p.out == null; }) || ((day && day.breaks) || []).some(function (b) { return b.end == null; });
  }
  // open work (decided Nov 29): a Work punch or Break with no end that started more than 16 hours ago.
  // Younger than that it is just still running (a session across midnight). Puts the hour bank on hold.
  var OPEN_MAX = 16 * H;
  function openWork(day, now) {
    return ((day && day.punches) || []).some(function (p) { return p.out == null && now - p["in"] > OPEN_MAX; }) ||
      ((day && day.breaks) || []).some(function (b) { return b.end == null && now - b.start > OPEN_MAX; });
  }
  // the first day from `start` to the day before `today` with open work, or null
  function firstOpenWork(days, start, today, now) {
    var ks = Object.keys(days || {}).filter(function (k) { return k >= start && k < today; }).sort();
    for (var i = 0; i < ks.length; i++) if (openWork(days[ks[i]], now)) return ks[i];
    return null;
  }
  function nextKey(k) { var p = k.split("-"); return T.dayKey(new Date(+p[0], +p[1] - 1, +p[2] + 1).getTime()); }
  function prevKey(k) { var p = k.split("-"); return T.dayKey(new Date(+p[0], +p[1] - 1, +p[2] - 1).getTime()); }
  function round4(x) { return Math.round(x * 10000) / 10000; }

  // what the hour bank takes off a day, in hours (Jensen, Jan 1 2027; he works weekdays almost only): from Monday Jan 4 2027,
  // 1 h on Saturday and Sunday and the rest of the weekly line split over the weekdays (42 h = 8 h a weekday). Days before
  // that keep the old even split (6 h), so no stored balance changes. bankShare is in plan.js and engine-j.js: change both together.
  var WEEKDAY_BANK_FROM = "2027-01-04";
  function bankShare(key, week) {
    if (key < WEEKDAY_BANK_FROM) return week / 7;
    var p = key.split("-"), dow = new Date(+p[0], +p[1] - 1, +p[2]).getDay(), off = Math.min(1, week / 7);
    return dow === 0 || dow === 6 ? off : (week - 2 * off) / 5;
  }

  /* bankEnds: each finished day's ending balance from `from` up to the day before `today`.
     A day's end = the previous day's end + hours worked + PTO - that day's share of the weekly line (bankShare). The day before the
     fresh start (Settings B27) ends at 0. base: the stored end of the day before `from` (ignored when from is the fresh start).
     Stops before a day whose work is still running (that day isn't finished yet).
     Returns [{key, end}] in order. */
  function bankEnds(opts) {
    var out = [], k = opts.from < opts.start ? opts.start : opts.from;
    var end = k === opts.start ? 0 : opts.base;
    if (end == null || !isFinite(end)) return out;
    var guard = 0;
    while (k < opts.today && guard++ < 4000) {
      var d = opts.days[k];
      if (running(d)) break;
      end = round4(end + workedMs(d, opts.now) / H + ((d && d.bankSpent) || 0) - bankShare(k, opts.otWeek));
      out.push({ key: k, end: end });
      k = nextKey(k);
    }
    return out;
  }

  /* ---------- Settings (the wheel's settings editors) ---------- */
  // which Settings cell each config field lives in (B12 to B18, B21, B22; never B19 or B20)
  var CFG_CELL = { j: { goal: 12, cap: 13, sleepGood: 14, sleepOk: 15, otWeek: 18, otYellow: 21, otRed: 22 }, h: { sleepGood: 16, sleepOk: 17 } };
  function planConfig(w, oldCfg, newCfg) {
    var out = [], map = CFG_CELL[w];
    Object.keys(map).forEach(function (f) {
      var v = newCfg[f];
      if (typeof v !== "number" || !isFinite(v)) return;
      if (oldCfg && sameCell(oldCfg[f], v)) return;
      out.push({ cell: "B" + map[f], row: map[f], value: v, was: oldCfg ? oldCfg[f] : null });
    });
    return out;
  }

  /* ---------- Napkin Log (milestone 3) ----------
     One shared row per day: A Date, B to P the 15 tier-2 items (T.NAP_COLS order), each the tick time or blank.
     Q Level and R Month are formulas in the header row and are never written. */
  var NAP_LAST_COL = 15;                                      // P
  function napOn(d, n) { var room = n.charAt(0) === "r" && n.length === 2; return !!(((d && (room ? d.rooms : d.chk)) || {})[n]); }
  // the items whose tick changed between two versions of a day record: [{ col (1 = B .. 15 = P), on }]
  function napkinChanges(a, b) {
    var out = [];
    T.NAP_COLS.forEach(function (n, i) { var x = napOn(a, n), y = napOn(b, n); if (x !== y) out.push({ col: i + 1, on: y }); });
    return out;
  }
  function blankCell(v) { return v === "" || v == null; }
  // changes: { dayKey: [{col, on}] }; rows: the Napkin Log rows as just read (each with _row); tick: serial time to write
  // A tick that is already on the sheet (the other phone ticked it too) keeps its first time. Unticking clears the item in
  // every row of that day. A day with no row gets one. Only the cells that change are written; other ticks are left alone.
  function planNapkin(changes, rows, tick) {
    var updates = [], appends = [];
    Object.keys(changes).sort().forEach(function (k) {
      var s = T.keyToSerial(k);
      var mine = rows.filter(function (r) { return typeof r[0] === "number" && Math.abs(r[0] - s) < 1e-6; });
      var fresh = null;
      changes[k].forEach(function (ch) {
        if (!(ch.col >= 1 && ch.col <= NAP_LAST_COL)) throw new Error("napkin column out of range");
        if (ch.on) {
          if (mine.some(function (r) { return !blankCell(r[ch.col]); })) return;
          if (mine.length) updates.push({ row: mine[0]._row, col: ch.col, value: tick });
          else { if (!fresh) { fresh = [s]; for (var i = 1; i <= NAP_LAST_COL; i++) fresh.push(""); } fresh[ch.col] = tick; }
        } else {
          mine.forEach(function (r) { if (!blankCell(r[ch.col])) updates.push({ row: r._row, col: ch.col, value: "" }); });
          if (fresh) fresh[ch.col] = "";
        }
      });
      if (fresh && fresh.slice(1).some(function (v) { return v !== ""; })) appends.push(fresh);
    });
    return { updates: updates, appends: appends };
  }

  var api = { planTime: planTime, planDaily: planDaily, planConfig: planConfig, bankShare: bankShare, bankEnds: bankEnds, workedMs: workedMs, running: running, openWork: openWork, firstOpenWork: firstOpenWork, OPEN_MAX: OPEN_MAX,
    napkinChanges: napkinChanges, planNapkin: planNapkin, NAP_LAST_COL: NAP_LAST_COL,
    timeSig: timeSig, sameCell: sameCell, norm: norm, colLetter: colLetter, nextKey: nextKey, prevKey: prevKey, round4: round4,
    hOwnedByShifts: hOwnedByShifts, CFG_CELL: CFG_CELL, FORMULA_COLS: FORMULA_COLS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HelmPlan = api;
})(this);
