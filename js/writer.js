/* writer.js: saving (milestone 2). Every change a wheel makes arrives here through sheetdb's onWrite,
   is turned into the few sheet cells and rows it really changes (plan.js), checked against the sheet,
   and written. Also keeps Jensen's hour bank (Daily F) up to date.

   What is saved: Time Log rows, water and PTO on Daily, the hour bank's daily ending value
   (Daily F), the settings editors (Settings B12 to B18, B21, B22), napkin ticks (Napkin Log, one
   cell per tick, milestone 3), and Haley's shifts (milestone 4): Shifts rows, Shift Types, her Work and
   15-minute drive rows once each shift has passed, and one calendar event per shift (Settings B11).
   Only Haley's own signed-in phone writes her shifts, their Time Log rows and the calendar.

   Safety rules:
   - one save at a time (a queue); taps that land together are saved together
   - before changing or deleting a row, re-read it and check it still holds what the wheel thinks;
     if not, nothing is written, the sheet is re-read and the person is asked to try again
   - new rows are added one per call, after the last row of the tab (never over a row)
   - a read of the sheet that overlaps a save is thrown away and done again (sync.js asks gen() / idle())
   - only rows the wheel itself was showing are ever changed or deleted */
(function (root) {
  "use strict";
  var T = root.HelmTranslate, P = root.HelmPlan, S = root.HelmShifts;
  var CAL_EVERY_MS = 10 * 60000;
  var DEBOUNCE_MS = 40;

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function err(msg, extra) { var e = new Error(msg); Object.keys(extra || {}).forEach(function (k) { e[k] = extra[k]; }); return e; }
  // what the wheel's "Could not save: ..." message says
  function plain(e) {
    if (e && e.code === 401) return err("Google sign-in ran out (it lasts about an hour). Tap Reconnect at the top, then do it again", { code: 401 });
    if (e && e.code === 403) return err("this Google account can't change the sheet", { code: 403 });
    if (e && !e.conflict && !e.code && /fetch|network/i.test(e.message || "")) return err("no connection to Google. Nothing was saved; try again when you're online");
    return e;
  }
  var CONFLICT = "the sheet changed on another device or by hand. It has been read again; please try that once more";

  function create(o) {
    // o: { api, db, base: {j, h} (db paths of each wheel), canEdit(w), people() -> {j, h}, refresh(forceStarts), toast(w, msg) }
    var sheets = root.HelmSheets.make(o.api);
    var snap = null;                 // the rows from the last read (sync.js), with their sheet row numbers
    var older = { loaded: false, loading: null, daily: [], cut: null };   // Daily rows older than the 8-day read (for the hour bank)
    var gen = 0, running = false, chain = Promise.resolve();
    var batch = null, batchTimer = null;
    var told = {};

    /* ---------- the copy of the sheet's rows ---------- */
    function tabRows(tab) { return tab === "Time Log" ? snap.logs.timeRows : tab === "Daily" ? snap.logs.dailyRows : tab === "Shifts" ? snap.logs.shiftRows : tab === "Shift Types" ? snap.types : null; }
    // older Daily rows that the regular read doesn't already cover (it reads from its first row down)
    function olderOnly() {
      var first = snap.logs.dailyRows.reduce(function (m, c) { return Math.min(m, c._row); }, Infinity);
      return older.daily.filter(function (c) { return c._row < first; });
    }
    function allDaily() { return snap.logs.dailyRows.concat(olderOnly()); }
    function afterDelete(tab, r) {
      var lists = tab === "Daily" ? [snap.logs.dailyRows, older.daily] : [tabRows(tab)];
      lists.forEach(function (list) {
        for (var i = list.length - 1; i >= 0; i--) { if (list[i]._row === r) list.splice(i, 1); else if (list[i]._row > r) list[i]._row--; }
      });
    }
    function rowsAt(tab, r) {
      var lists = tab === "Daily" ? [snap.logs.dailyRows, older.daily] : [tabRows(tab)], out = [];
      lists.forEach(function (list) { list.forEach(function (c) { if (c._row === r) out.push(c); }); });
      return out;
    }

    /* ---------- the hour bank ---------- */
    function b27Key() { var v = snap && snap.settings[26]; return typeof v === "number" ? T.serialToKey(v) : null; }
    function storedEnds() {
      var out = {}, jn = (o.people().j || "").trim();
      // older rows first, so the rows of the regular read win
      olderOnly().concat(snap.logs.dailyRows).forEach(function (c) {
        if (typeof c[0] === "number" && String(c[1] || "").trim() === jn && typeof c[5] === "number") out[T.serialToKey(c[0])] = c[5];
      });
      return out;
    }
    // what the J engine gets: bank start = the first day of the 8-day read (or B27 if later), base = the stored end of the day before
    function bankForEngine() {
      var b27 = b27Key(); if (!b27) return null;
      var first = T.serialToKey(snap.cut), start = b27 > first ? b27 : first;
      if (start === b27) return { start: start, base: 0 };
      var e = storedEnds()[P.prevKey(start)];
      return typeof e === "number" ? { start: start, base: e } : null;   // not known yet: the full Daily read is still on its way
    }
    function loadOlder() {
      if (older.loaded) return Promise.resolve();
      if (older.loading) return older.loading;
      var cut = snap.cut;
      older.loading = sheets.batchGet([sheets.q("Daily", "A2:I")]).then(function (v) {
        older.daily = v[0].map(function (r, i) { var c = r.slice(); c._row = i + 2; return c; }).filter(function (c) { return typeof c[0] === "number" && c[0] < cut; });
        older.loaded = true; older.loading = null; older.cut = cut;
      }, function (e) { older.loading = null; throw e; });
      return older.loading;
    }
    function jDays() {
      var pre = o.base.j + "/days/", out = {};
      Object.keys(o.db._docs).forEach(function (p) { if (p.indexOf(pre) === 0) out[p.slice(pre.length)] = clone(o.db._docs[p]); });
      return out;
    }
    // Time Log rows from a day older than the regular read, for days the bank never got an end for
    function olderDays(fromKey) {
      return sheets.batchGet([sheets.q("Time Log", "A2:A")]).then(function (v) {
        var s = T.keyToSerial(fromKey), first = -1;
        for (var i = 0; i < v[0].length; i++) { var x = v[0][i] && v[0][i][0]; if (typeof x === "number" && x >= s) { first = i + 2; break; } }
        if (first < 0) return {};
        return sheets.batchGet([sheets.q("Time Log", "A" + first + ":Q")]).then(function (w) {
          var rows = w[0].map(function (r) { return r.slice(); });
          return T.fromSheet({ person: o.people().j, wheel: "j", timeRows: rows, dailyRows: allDaily(), napkinRows: [], shiftRows: [], shiftTypes: [], settings: snap.settings }).days;
        });
      });
    }
    // writes every finished day's ending balance that is missing or no longer adds up
    // a quick look, with no reading or writing: is any finished day's end missing or wrong?
    function bankNeedsWork() {
      var b27 = b27Key(), otWeek = snap.settings[17], now = Date.now(), today = T.dayKey(now);
      if (!b27 || typeof otWeek !== "number" || b27 >= today || !older.loaded) return false;
      var ends = storedEnds(), first = T.serialToKey(snap.cut);
      // the first day with no end is the one on hold (open work): nothing to do until it gets an end
      for (var k = b27, g = 0; k < today && g < 4000; k = P.nextKey(k), g++) if (typeof ends[k] !== "number") return k !== bankHold(now);
      var from = first < b27 ? b27 : first, base = from === b27 ? 0 : ends[P.prevKey(from)];
      return P.bankEnds({ start: b27, from: from, base: base, today: today, days: jDays(), otWeek: otWeek, now: now })
        .some(function (x) { return !(Math.abs(ends[x.key] - x.end) < 5e-5); });
    }
    // open work (Spec, Hour bank): the first finished day from B27 on with a Work punch or Break that started
    // more than 16 hours ago and has no end, or null. Looks at the days on the page and any older days
    // the bank had to read (kept until midnight).
    function bankHold(now) {
      var b27 = b27Key(); if (!snap || !b27) return null;
      now = now || Date.now();
      return P.firstOpenWork(Object.assign({}, older.days || {}, jDays()), b27, T.dayKey(now), now);
    }
    // daysNow: Jensen's day records as they are about to be saved (by default, what the wheel holds)
    function bankUpkeep(daysNow) {
      if (!snap || !o.canEdit("j")) return Promise.resolve();
      var b27 = b27Key(), otWeek = snap.settings[17];
      if (!b27 || typeof otWeek !== "number") return Promise.resolve();
      var now = Date.now(), today = T.dayKey(now);
      if (b27 >= today) return Promise.resolve();
      return loadOlder().then(function () {
        var ends = storedEnds(), first = T.serialToKey(snap.cut);
        var missing = null;
        for (var k = b27, g = 0; k < today && g < 4000; k = P.nextKey(k), g++) if (typeof ends[k] !== "number") { missing = k; break; }
        var from = first < b27 ? b27 : first;
        if (missing && missing < from) from = missing;
        var base = from === b27 ? 0 : ends[P.prevKey(from)];
        if (from !== b27 && typeof base !== "number") return;   // can't happen: `from` is the first day without an end
        var need = from < first ? olderDays(from) : Promise.resolve({});
        return need.then(function (old) {
          if (from < first) older.days = old;
          var days = Object.assign({}, old, daysNow || jDays());
          var list = P.bankEnds({ start: b27, from: from, base: base, today: today, days: days, otWeek: otWeek, now: now });
          var todo = list.filter(function (x) { return !(typeof ends[x.key] === "number" && Math.abs(ends[x.key] - x.end) < 5e-5); });
          if (!todo.length) return;
          return writeBank(todo);
        });
      });
    }
    function writeBank(todo) {
      var jn = o.people().j, rows = allDaily(), checks = [], updates = [], appends = [];
      todo.forEach(function (x) {
        var s = T.keyToSerial(x.key);
        var r = rows.filter(function (c) { return typeof c[0] === "number" && Math.abs(c[0] - s) < 1e-6 && String(c[1] || "").trim() === jn; })[0];
        if (r) { checks.push({ tab: "Daily", row: r._row, expect: r }); updates.push({ tab: "Daily", row: r._row, cols: { 5: x.end } }); }
        else appends.push({ tab: "Daily", cells: [s, jn, "", "", null, x.end] });
      });
      return verify(checks).then(function () { return apply(updates, appends, []); });
    }

    /* ---------- the shared napkin (Napkin Log) ---------- */
    // changes: { dayKey: [{col, on}] } from one wheel's day records. The whole tab (one row per day, at most
    // about 366 rows) is read again first, so another phone's ticks since the last refresh are seen and kept,
    // and rows that moved (deleted by hand, retention) are found by their date, never by an old row number.
    function writeNapkin(changes) {
      if (!Object.keys(changes).length) return Promise.resolve(0);
      var tick = T.msToSerial(Date.now());
      return sheets.batchGet([sheets.q("Napkin Log", "A2:P")]).then(function (v) {
        var rows = (v[0] || []).map(function (r, i) { var c = r.slice(); c._row = i + 2; return c; });
        var plan = P.planNapkin(changes, rows, tick);
        var data = plan.updates.map(function (u) {
          if (!(u.col >= 1 && u.col <= P.NAP_LAST_COL)) throw err("refusing to write outside Napkin Log B to P");
          return { range: sheets.q("Napkin Log", P.colLetter(u.col) + u.row), values: [[u.value]] };
        });
        return (data.length ? sheets.batchUpdate(data) : Promise.resolve()).then(function () {
          return plan.appends.reduce(function (p, cells) {
            return p.then(function () { return sheets.appendRow("Napkin Log", "P", skipBlanks(cells)); });
          }, Promise.resolve());
        }).then(function () { return data.length + plan.appends.length; });
      });
    }

    /* ---------- checking and writing ---------- */
    var LAST = { "Time Log": "Q", "Daily": "I", "Shifts": "E", "Shift Types": "D" };
    var WIDTH = { "Time Log": 17, "Daily": 9, "Shifts": 5, "Shift Types": 4 };
    // re-read each row about to change and make sure it still holds what we think (every column the app writes)
    function verify(checks) {
      if (!checks.length) return Promise.resolve();
      return sheets.batchGet(checks.map(function (c) { return sheets.q(c.tab, "A" + c.row + ":" + LAST[c.tab] + c.row); })).then(function (v) {
        checks.forEach(function (c, i) {
          var got = v[i][0] || [], n = WIDTH[c.tab];
          for (var j = 0; j < n; j++) {
            if (c.tab === "Time Log" && P.FORMULA_COLS[j]) continue;
            if (c.tab === "Daily" && j === 4) continue;
            if (!P.sameCell(got[j], c.expect[j])) throw err(CONFLICT, { conflict: true });
          }
        });
      });
    }
    // a new row's blank cells go as null, which the Sheets API skips: an empty string wipes the cell's date format, so an End
    // filled in later showed as a bare number (Jan 1 2027)
    function skipBlanks(cells) { return cells.map(function (c) { return c === "" ? null : c; }); }
    function apply(updates, appends, deletes) {
      var data = [];
      updates.forEach(function (u) {
        Object.keys(u.cols).forEach(function (ci) {
          if (u.tab === "Time Log" && P.FORMULA_COLS[ci]) throw err("refusing to write a formula column");
          if (u.tab === "Daily" && +ci === 4) throw err("refusing to write a formula column");
          data.push({ range: sheets.q(u.tab, P.colLetter(+ci) + u.row), values: [[u.cols[ci]]] });
        });
      });
      return sheets.batchUpdate(data).then(function () {
        updates.forEach(function (u) { rowsAt(u.tab, u.row).forEach(function (r) { Object.keys(u.cols).forEach(function (ci) { r[ci] = u.cols[ci]; }); }); });
        // new rows, one at a time, each straight after the last row
        return appends.reduce(function (p, a) {
          return p.then(function () {
            return sheets.appendRow(a.tab, LAST[a.tab], skipBlanks(a.cells)).then(function (r) { var c = a.cells.slice(); c._row = r; tabRows(a.tab).push(c); });
          });
        }, Promise.resolve());
      }).then(function () {
        var byTab = {};
        deletes.forEach(function (d) { (byTab[d.tab] = byTab[d.tab] || []).push(d.row); });
        return Object.keys(byTab).reduce(function (p, tab) {
          return p.then(function () {
            return sheets.deleteRows(tab, byTab[tab]).then(function () { byTab[tab].slice().sort(function (a, b) { return b - a; }).forEach(function (r) { afterDelete(tab, r); }); });
          });
        }, Promise.resolve());
      });
    }
    // runs one save at a time; a read of the sheet that overlaps it is thrown away (see gen / idle)
    // the next save starts only after the page has taken in the last one (sheetdb stores a saved record a
    // moment after its save is confirmed), so it always works from what was really saved
    function settled() { return new Promise(function (r) { setTimeout(r, 0); }); }
    function run(job) {
      var p = chain.then(function () { running = true; gen++; return job(); });
      chain = p.then(settled, settled).then(function () { running = false; gen++; });
      return p;
    }

    /* ---------- day records ---------- */
    function sameExcept(a, b, skip) {
      function strip(d) { var c = clone(d || {}); ["updatedAt", "date"].concat(skip).forEach(function (k) { delete c[k]; }); return JSON.stringify(c); }
      return strip(a) === strip(b);
    }
    // a day's shift as one comparable text; a Special shift counts its hours too
    function shiftSig(d) { return !d || d.shift == null ? "" : d.shift + (d.shift === "special" && d.spec ? "|" + d.spec.s + "|" + d.spec.e : ""); }
    function flushDays(w, items) {
      var person = o.people()[w], isH = w === "h", isJ = w === "j", pre = o.base[w] + "/days/";
      var oldDays = {};
      Object.keys(o.db._docs).forEach(function (p) { if (p.indexOf(pre) === 0) oldDays[p.slice(pre.length)] = clone(o.db._docs[p]); });
      var newDays = clone(oldDays), keys = [], napCh = {}, shiftKeys = [];
      items.forEach(function (it) {
        var k = it.path.slice(pre.length);
        if (keys.indexOf(k) < 0) keys.push(k);
        if (it.data == null) delete newDays[k]; else newDays[k] = clone(it.data);
      });
      keys.forEach(function (k) {
        var a = oldDays[k], b = newDays[k];
        var nc = P.napkinChanges(a, b);
        if (nc.length) napCh[k] = nc;
        if (isH && shiftSig(a) !== shiftSig(b)) shiftKeys.push(k);
      });
      var drives = isH ? T.driveWindows(person, snap.logs.shiftRows, snap.types, snap.logs.timeRows) : {};
      var tp = P.planTime(person, isH, oldDays, newDays, snap.logs.timeRows, drives);
      if (tp.missing) return Promise.reject(err(CONFLICT, { conflict: true }));
      var dp = P.planDaily(person, isJ, keys, oldDays, newDays, snap.logs.dailyRows);
      var checks = [], updates = [], appends = [], deletes = [];
      tp.updates.forEach(function (u) { checks.push({ tab: "Time Log", row: u.row, expect: u.expect }); updates.push({ tab: "Time Log", row: u.row, cols: u.cols }); });
      tp.deletes.forEach(function (d) { checks.push({ tab: "Time Log", row: d.row, expect: d.expect }); deletes.push({ tab: "Time Log", row: d.row }); });
      tp.appends.forEach(function (c) { appends.push({ tab: "Time Log", cells: c }); });
      dp.updates.forEach(function (u) { checks.push({ tab: "Daily", row: u.row, expect: u.expect }); updates.push({ tab: "Daily", row: u.row, cols: u.cols }); });
      dp.deletes.forEach(function (d) { checks.push({ tab: "Daily", row: d.row, expect: d.expect }); deletes.push({ tab: "Daily", row: d.row }); });
      dp.appends.forEach(function (c) { appends.push({ tab: "Daily", cells: c }); });
      if (shiftKeys.length) {
        // Haley's shifts: one Shifts row per planned day, in the shift types the sheet has now
        var sp = S.planShifts(person, shiftKeys, newDays, hSlots(), snap.logs.shiftRows);
        if (sp.error) return Promise.reject(err(sp.error));
        sp.updates.forEach(function (u) { checks.push({ tab: "Shifts", row: u.row, expect: u.expect }); updates.push({ tab: "Shifts", row: u.row, cols: u.cols }); });
        sp.deletes.forEach(function (d) { checks.push({ tab: "Shifts", row: d.row, expect: d.expect }); deletes.push({ tab: "Shifts", row: d.row }); });
        sp.appends.forEach(function (c) { appends.push({ tab: "Shifts", cells: c }); });
      }
      var wrote = updates.length + appends.length + deletes.length;
      return verify(checks).then(function () { return apply(updates, appends, deletes); }).then(function () {
        return writeNapkin(napCh);
      }).then(function (n) {
        // the days whose shift changed get their Work and drive rows put right (once each shift has passed)
        return (shiftKeys.length ? workUpkeep(shiftKeys) : Promise.resolve()).then(function () { return n; });
      }).then(function (n) {
        if (shiftKeys.length) calSoon(true);
        return { wrote: wrote + n, days: newDays };
      });
    }
    function flush() {
      var b = batch; batch = null; batchTimer = null;
      run(function () {
        if (!snap) throw err("the sheet hasn't been read yet");
        var res = { j: null, h: null };
        return ["j", "h"].reduce(function (p, w) {
          return p.then(function () { if (b[w].length) return flushDays(w, b[w]).then(function (r) { res[w] = r; }); });
        }, Promise.resolve()).then(function () {
          // the hour bank follows every change to Jensen's days
          if (res.j) return bankUpkeep(res.j.days).then(function () { return res; }, function () { return res; });
          return res;
        }).then(function (res) {
          b.j.concat(b.h).forEach(function (it) { it.ok(); });
          return res;
        });
      }).then(function () {
        o.refresh(false);
      }, function (e) {
        e = plain(e);
        b.j.concat(b.h).forEach(function (it) { it.fail(e); });
        if (e && e.conflict) older.loaded = false;
        o.refresh(true);
      });
    }
    function queueDay(w, path, data) {
      return new Promise(function (ok, fail) {
        if (!batch) batch = { j: [], h: [] };
        batch[w].push({ path: path, data: data, ok: ok, fail: fail });
        clearTimeout(batchTimer); batchTimer = setTimeout(flush, DEBOUNCE_MS);
      });
    }

    /* ---------- settings ---------- */
    function saveConfig(w, path, data) {
      return run(function () {
        if (!snap) throw err("the sheet hasn't been read yet");
        var old = o.db._docs[path] || null;
        var plan = P.planConfig(w, old, data);
        var slotsCh = w === "h" && old && JSON.stringify(old.slots || []) !== JSON.stringify(data.slots || []);
        var types = slotsCh ? S.planTypes(o.people().h, old.slots || [], data.slots || [], snap.types) : null;
        if (types && types.error) {
          var msg = types.error === "conflict" ? CONFLICT : "Shift types not saved: " + types.error + ".";
          throw err(msg, { conflict: types.error === "conflict", say: msg });
        }
        if (!plan.length) return types ? saveTypes(old.slots, data.slots, types) : undefined;
        // the cells must still hold what the wheel showed
        return sheets.batchGet(plan.map(function (p) { return sheets.q("Settings", p.cell); })).then(function (v) {
          plan.forEach(function (p, i) { var got = v[i][0] && v[i][0][0]; if (!P.sameCell(got, snap.settings[p.row - 1])) throw err(CONFLICT, { conflict: true }); });
          return sheets.batchUpdate(plan.map(function (p) { return { range: sheets.q("Settings", p.cell), values: [[p.value]] }; }));
        }).then(function () { plan.forEach(function (p) { snap.settings[p.row - 1] = p.value; }); })
          .then(function () { if (types) return saveTypes(old.slots, data.slots, types); });
      }).then(function () { o.refresh(false); }, function (e) {
        o.refresh(true);
        e = plain(e);
        // the wheel's own message for a failed shift-type save gives no reason; this one does (shown just after it)
        if (w === "h" && e.say) setTimeout(function () { o.toast(w, e.say); }, 80);
        throw e;
      });
    }

    /* ---------- Haley's shifts ---------- */
    function hSlots() {
      var c = o.db._docs[o.base.h + "/config/main"];
      return (c && c.slots) || [];
    }
    // Shift Types rows, then the Shifts rows that follow a changed type (renames: every row; new times: only
    // shifts that haven't started, Jensen Nov 28). The whole Shifts tab is read for that (one row per shift day).
    function saveTypes(oldSlots, newSlots, tp) {
      return saveTypes0(oldSlots, newSlots, tp)["catch"](function (e) { e = plain(e); if (!e.say) e.say = "Shift types not saved: " + e.message + "."; throw e; });
    }
    function saveTypes0(oldSlots, newSlots, tp) {
      var hn = o.people().h, checks = [], updates = [], deletes = [];
      tp.updates.forEach(function (u) { checks.push({ tab: "Shift Types", row: u.row, expect: u.expect }); updates.push({ tab: "Shift Types", row: u.row, cols: u.cols }); });
      tp.deletes.forEach(function (d) { checks.push({ tab: "Shift Types", row: d.row, expect: d.expect }); deletes.push({ tab: "Shift Types", row: d.row }); });
      var appends = tp.appends.map(function (c) { return { tab: "Shift Types", cells: c }; });
      return verify(checks).then(function () { return apply(updates, appends, deletes); }).then(function () {
        return sheets.batchGet([sheets.q("Shifts", "A2:E")]);
      }).then(function (v) {
        var rows = (v[0] || []).map(function (r, i) { var c = r.slice(); c._row = i + 2; return c; });
        var fol = S.planTypeFollow(hn, oldSlots, newSlots, rows, Date.now());
        if (!fol.length) return;
        return apply(fol.map(function (f) { return { tab: "Shifts", row: f.row, cols: f.cols }; }), [], []);
      }).then(function () { calSoon(true); });
    }
    // reads Time Log from the first row dated fromKey or later (for days before the regular 8-day read)
    function timeRowsFrom(fromKey) {
      return sheets.batchGet([sheets.q("Time Log", "A2:A")]).then(function (v) {
        var s = T.keyToSerial(fromKey), first = -1;
        for (var i = 0; i < v[0].length; i++) { var x = v[0][i] && v[0][i][0]; if (typeof x === "number" && x >= s) { first = i + 2; break; } }
        if (first < 0) return [];
        return sheets.batchGet([sheets.q("Time Log", "A" + first + ":Q")]).then(function (w) {
          return w[0].map(function (r, j) { var c = r.slice(); c._row = first + j; return c; });
        });
      });
    }
    // Haley's Work and 15-minute drive rows for these days, written from her Shifts rows once each shift has passed
    function workUpkeep(dates) {
      if (!dates.length || !o.canEdit("h")) return Promise.resolve();
      var hn = o.people().h, sorted = dates.slice().sort(), cutKey = T.serialToKey(snap.cut);
      var get = sorted[0] < cutKey ? timeRowsFrom(sorted[0]) : Promise.resolve(snap.logs.timeRows);
      return get.then(function (rows) {
        var p = S.planWork(hn, sorted, snap.logs.shiftRows, snap.types, rows, Date.now());
        if (!p.appends.length && !p.deletes.length) return;
        p.appends.forEach(function (c) { Object.keys(P.FORMULA_COLS).forEach(function (i) { if (c[i] != null) throw err("refusing to write a formula column"); }); });
        return verify(p.deletes.map(function (d) { return { tab: "Time Log", row: d.row, expect: d.expect }; })).then(function () {
          return apply([], p.appends.map(function (c) { return { tab: "Time Log", cells: c }; }), p.deletes.map(function (d) { return { tab: "Time Log", row: d.row }; }));
        });
      });
    }
    var work = { fullCut: null };
    function workCheck() {
      if (!o.canEdit("h") || !snap) return;
      var hn = o.people().h, now = Date.now(), dates;
      if (work.fullCut !== snap.cut) {
        // once a day: every shift in the last 30 days (Time Log read from the oldest of them)
        dates = {}; snap.logs.shiftRows.forEach(function (c) { if (typeof c[0] === "number" && c[0] >= snap.shiftCut && String(c[1] || "").trim() === hn) dates[T.serialToKey(c[0])] = true; });
        dates = Object.keys(dates);
        var cut = snap.cut;
        run(function () { return workUpkeep(dates); }).then(function () { work.fullCut = cut; o.refresh(false); }, workFailed);
        return;
      }
      dates = S.workNeeds(hn, snap.logs.shiftRows, snap.types, snap.logs.timeRows, now, T.serialToKey(snap.cut));
      if (dates.length) run(function () { return workUpkeep(dates); }).then(function () { o.refresh(false); }, workFailed);
    }
    function workFailed(e) {
      if (e && e.conflict) { o.refresh(true); return; }
      if (!told.work) { told.work = true; o.toast("h", "Couldn't write your shift hours to the Time Log (" + plain(e).message + "). It will try again."); }
    }

    /* ---------- the calendar (one way, from the Shifts tab) ----------
       Either phone does this (Jensen, Jan 1 2027): each shift has one fixed event ID, so two phones can't make two events,
       and a phone with an older read puts things right at its next one. Her Work and drive rows on the Time Log stay with
       her phone only: those rows have no ID, so two phones could add them twice or delete the wrong one. */
    var cal = { sig: null, at: 0, busy: false, again: false };
    function calBase() { var id = String((snap && snap.settings[10]) || "").trim(); return id ? "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(id) + "/events" : null; }
    function calSoon(force) {
      var mine = o.canEdit("h"); if (!snap || !(mine || o.canEdit("j")) || !calBase()) return;
      var from = T.serialToKey(snap.shiftCut), want = S.wantEvents(o.people().h, "h", snap.logs.shiftRows, snap.types, from), sig = JSON.stringify(want);
      if (!force && sig === cal.sig && Date.now() - cal.at < CAL_EVERY_MS) return;
      if (cal.busy) { cal.again = true; return; }
      cal.busy = true;
      calSync(want, from).then(function () { cal.sig = sig; cal.at = Date.now(); told.cal = false; }, function (e) {
        cal.sig = null;
        if (!told.cal) { told.cal = true; o.toast(mine ? "h" : "j", (mine ? "Your shifts are saved, but the calendar wasn't updated (" : "Haley's shifts didn't reach the calendar (") + plain(e).message + "). It will try again."); }
      }).then(function () { cal.busy = false; if (cal.again) { cal.again = false; calSoon(true); } });
    }
    function calList(base, from) {
      var tmin = new Date(T.serialToMs(T.keyToSerial(from))).toISOString(), out = [];
      function page(tok) {
        return o.api(base + "?privateExtendedProperty=" + encodeURIComponent("lvShift=1") + "&timeMin=" + encodeURIComponent(tmin) +
          "&singleEvents=true&showDeleted=false&maxResults=250" + (tok ? "&pageToken=" + encodeURIComponent(tok) : "")).then(function (j) {
          out = out.concat(j.items || []);
          return j.nextPageToken ? page(j.nextPageToken) : out;
        });
      }
      return page(null);
    }
    function calSync(want, from) {
      var base = calBase();
      return calList(base, from).then(function (have) {
        var plan = S.planCalendar(want, have, from, "h");
        function body(b) { return { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }; }
        function put(b) {
          // the event may not exist yet (add it) or may have been deleted before (then PUT brings it back)
          return o.api(base + "/" + b.id, body(b))["catch"](function (e) {
            if (e && e.code === 404) return o.api(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })["catch"](function (e2) {
              if (e2 && e2.code === 409) return o.api(base + "/" + b.id, body(b));   // the other phone added it a moment ago
              throw e2;
            });
            throw e;
          });
        }
        function del(id) { return o.api(base + "/" + id, { method: "DELETE" })["catch"](function (e) { if (!(e && (e.code === 404 || e.code === 410))) throw e; }); }
        return plan.put.reduce(function (p, b) { return p.then(function () { return put(b); }); }, Promise.resolve()).then(function () {
          return plan.del.reduce(function (p, id) { return p.then(function () { return del(id); }); }, Promise.resolve());
        });
      });
    }

    /* ---------- the way in, from sheetdb ---------- */
    function onWrite(path, data) {
      var w = path.indexOf(o.base.j + "/") === 0 ? "j" : path.indexOf(o.base.h + "/") === 0 ? "h" : null;
      // the shared napkin collection: the engines write it alongside the day record (napSync). The day record is
      // what gets saved (it holds every tick, Create and Future too), so this copy is only kept on the page, so the
      // tick doesn't flicker off before the save finishes. The next read of the sheet replaces it either way.
      if (/^household\/main\/napkin\/\d{4}-\d{2}-\d{2}$/.test(path)) return o.canEdit("j") || o.canEdit("h") ? Promise.resolve() : root.SheetDb.IGNORE;
      if (!w || !o.canEdit(w)) return root.SheetDb.IGNORE;                  // meta, the other person's wheel
      var rest = path.slice(o.base[w].length + 1);
      if (/^days\/\d{4}-\d{2}-\d{2}$/.test(rest)) return queueDay(w, path, data);
      if (rest === "config/main" && data) return saveConfig(w, path, data);
      return root.SheetDb.IGNORE;
    }

    return {
      onWrite: onWrite,
      // called by sync.js with every fresh read; returns where Jensen's hour bank stands for the engine
      ingest: function (raw) {
        snap = raw;
        // after midnight the 8 days move on: the day that drops out of them must come from the full Daily read
        if (older.loaded && older.cut !== raw.cut) { older.loaded = false; older.days = null; }
        var b = bankForEngine();
        setTimeout(function () { workCheck(); calSoon(false); }, 0);
        setTimeout(function () {
          if (!b27Key()) return;
          // the bank needs the day before the 8 days, which only the full Daily read has (once per day)
          if (!older.loaded) { loadOlder().then(function () { o.refresh(false); }, function () {}); return; }
          if (o.canEdit("j") && bankNeedsWork()) run(function () { return bankUpkeep(); }).then(function () { o.refresh(false); }, function (e) {
            if (e && e.conflict) older.loaded = false;
            if (!told.bank) { told.bank = true; o.toast("j", "Couldn't update the hour bank (" + e.message + "). It will try again."); }
          });
        }, 0);
        return b;
      },
      bankHold: function () { return o.canEdit("j") ? bankHold() : null; },
      gen: function () { return gen; },
      idle: function () { return !running && !batch; },
      _snap: function () { return snap; },
      _cal: function () { return cal; }
    };
  }
  root.HelmWriter = { create: create };
})(this);
