/* shifts.js: Haley's shifts (milestone 4). Pure functions, no network, like plan.js.
   - planShifts:      the Shifts rows a change of day records needs (one row per planned shift; Off = no row)
   - planTypes:       the Shift Types rows a change of her shift types needs
   - planTypeFollow:  renamed types rename every Shifts row; changed times move only shifts that haven't started
   - planWork:        the Time Log Work and 15-minute Drive rows written from shifts once each has passed
   - planCalendar:    the calendar events (one per shift, ID from person and date) to add, change or delete
   Sheet rows are cell arrays as the Sheets API returns them, with their sheet row number in ._row. */
(function (root) {
  "use strict";
  var T = (typeof module !== "undefined" && module.exports) ? require("./translate.js") : root.HelmTranslate;
  var M = 60000, DRIVE = T.H_DRIVE_MIN * M;

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function str(v) { return v == null ? "" : String(v).trim(); }
  function near(a, b) { return isNum(a) && isNum(b) && Math.abs(a - b) < 1e-6; }
  function sameRow(a, b, n) {
    for (var i = 0; i < n; i++) {
      var x = a[i], y = b[i];
      if (isNum(x) || isNum(y)) { if (!near(x, y)) return false; }
      else if (str(x) !== str(y)) return false;
    }
    return true;
  }
  function onDate(c, key) { return isNum(c[0]) && T.serialToKey(c[0]) === key; }

  /* ---------- Shifts ---------- */
  function shiftRow(person, key, slot) {
    var t = T.shiftTimes(key, slot);
    return [T.keyToSerial(key), person, slot.n, T.msToSerial(t.a), T.msToSerial(t.b)];
  }
  // keys: the days whose shift changed. days: the day records after the change. slots: her shift types now.
  // -> { updates: [{row, cols, expect}], appends: [cells], deletes: [{row, expect}], error }
  function planShifts(person, keys, days, slots, rows) {
    var out = { updates: [], appends: [], deletes: [], error: null };
    keys.forEach(function (k) {
      var d = days[k], idx = d && d.shift != null ? d.shift : null;
      var sl = T.slotOf(d, slots);
      if (idx != null && !sl) { out.error = idx === "special" ? "a Special shift needs a start and an end that differ" : "that shift type isn't saved on the sheet yet"; return; }
      var want = sl ? shiftRow(person, k, sl) : null;
      var have = rows.filter(function (c) { return onDate(c, k) && str(c[1]) === person; });
      if (want && have.length) {
        var first = have[0];
        if (!sameRow(first, want, 5)) {
          var cols = {}; for (var i = 2; i < 5; i++) if (!(isNum(want[i]) ? near(first[i], want[i]) : str(first[i]) === str(want[i]))) cols[i] = want[i];
          out.updates.push({ row: first._row, cols: cols, expect: first });
        }
        have.slice(1).forEach(function (c) { out.deletes.push({ row: c._row, expect: c }); });   // a second row for one day
      } else if (want) out.appends.push(want);
      else have.forEach(function (c) { out.deletes.push({ row: c._row, expect: c }); });
    });
    return out;
  }

  /* ---------- Shift Types ---------- */
  // her rows on Shift Types, in sheet order: the same rows (and order) the translator turns into slots
  function typeRows(person, rows) {
    return rows.filter(function (c) { return str(c[0]) === person && str(c[1]) !== "" && isNum(c[2]) && isNum(c[3]); });
  }
  function slotCells(person, s) { return [person, s.n, T.hmToSerial(s.s), T.hmToSerial(s.e)]; }
  function checkSlots(slots) {
    if (!slots.length || slots.length > 12) return "there must be 1 to 12 shift types";
    var seen = {};
    for (var i = 0; i < slots.length; i++) {
      var n = str(slots[i].n).toLowerCase();
      if (!n) return "every shift type needs a name";
      if (T.isSpecial(n)) return "Special is already in the picker, with its own hours; give this type another name";
      if (seen[n]) return "two shift types are both called \"" + slots[i].n + "\"; give one a different name";
      seen[n] = true;
      if (!/^\d\d:\d\d$/.test(slots[i].s) || !/^\d\d:\d\d$/.test(slots[i].e)) return "a shift type has no start or end";
      if (slots[i].s === slots[i].e) return "\"" + slots[i].n + "\" starts and ends at the same time";
    }
    return null;
  }
  // -> { updates, appends, deletes, error }
  function planTypes(person, oldSlots, newSlots, rows) {
    var out = { updates: [], appends: [], deletes: [], error: checkSlots(newSlots) };
    if (out.error) return out;
    var mine = typeRows(person, rows);
    if (mine.length !== oldSlots.length) { out.error = "conflict"; return out; }
    newSlots.forEach(function (s, i) {
      var want = slotCells(person, s);
      if (i < mine.length) { if (!sameRow(mine[i], want, 4)) out.updates.push({ row: mine[i]._row, cols: { 1: want[1], 2: want[2], 3: want[3] }, expect: mine[i] }); }
      else out.appends.push(want);
    });
    for (var j = newSlots.length; j < mine.length; j++) out.deletes.push({ row: mine[j]._row, expect: mine[j] });
    return out;
  }
  // shifts already planned follow a changed type: a new name renames every Shifts row of that type;
  // new times move only the shifts that haven't started yet (Jensen, Nov 28), past ones keep their record.
  // rows: the whole Shifts tab, just read. -> [{row, cols, expect}]
  function planTypeFollow(person, oldSlots, newSlots, rows, nowMs) {
    var byOld = {}; oldSlots.forEach(function (s, i) { byOld[str(s.n)] = i; });
    var out = [];
    rows.forEach(function (c) {
      if (!isNum(c[0]) || str(c[1]) !== person) return;
      var i = byOld[str(c[2])]; if (i == null || !newSlots[i]) return;
      var o = oldSlots[i], n = newSlots[i], cols = {};
      if (str(o.n) !== str(n.n)) cols[2] = n.n;
      if (o.s !== n.s || o.e !== n.e) {
        var startMs = isNum(c[3]) ? T.serialToMs(c[3]) : T.shiftTimes(T.serialToKey(c[0]), o).a;
        if (startMs > nowMs) { var w = shiftRow(person, T.serialToKey(c[0]), n); cols[3] = w[3]; cols[4] = w[4]; }
      }
      if (Object.keys(cols).length) out.push({ row: c._row, cols: cols, expect: c });
    });
    return out;
  }

  /* ---------- Work and drive rows from past shifts ---------- */
  function isDrive(c) { return str(c[2]) === "Commute" && str(c[7]) === "Drive" && isNum(c[3]) && isNum(c[4]) && Math.abs(T.serialToMs(c[4]) - T.serialToMs(c[3]) - DRIVE) < 1000; }
  // the three rows one passed shift stands for: drive in, Work, drive home (all dated the shift's day)
  function workRows(person, c, types) {
    var t = T.shiftRowTimes(c, types); if (!t) return null;
    var k = T.keyToSerial(T.serialToKey(c[0])), S = T.msToSerial;
    // F Hours and G Tier are formula columns: null leaves them alone (an empty string would block the formula)
    return [[k, person, "Commute", S(t.a - DRIVE), S(t.a), null, null, "Drive"], [k, person, "Work", S(t.a), S(t.b)], [k, person, "Commute", S(t.b), S(t.b + DRIVE), null, null, "Drive"]];
  }
  // the rows on Time Log that came from her shifts on one day: her Work (and Break) rows, and 15-minute
  // Drive rows that touch one of them or one of that day's shifts
  function ownedOn(person, key, timeRows, wins) {
    return timeRows.filter(function (c) {
      if (!onDate(c, key) || str(c[1]) !== person) return false;
      var a = str(c[2]);
      if (a === "Work" || a === "Break") return true;
      return isDrive(c) && !!wins[T.serialToMs(c[3]) + "-" + T.serialToMs(c[4])];
    });
  }
  // dates: the days to bring in line. A shift gets its rows once it has fully passed (drive home included);
  // rows on that day that no shift stands for any more (set to Off, or moved to a later time) are deleted.
  // -> { appends: [cells], deletes: [{row, expect}] }
  function planWork(person, dates, shiftRows, shiftTypes, timeRows, nowMs) {
    var types = T.typesByName(person, shiftTypes), out = { appends: [], deletes: [] };
    var wins = T.driveWindows(person, shiftRows, shiftTypes, timeRows);
    dates.forEach(function (k) {
      var mine = shiftRows.filter(function (c) { return onDate(c, k) && str(c[1]) === person; });
      var want = [];
      for (var i = 0; i < mine.length; i++) {
        var t = T.shiftRowTimes(mine[i], types);
        if (!t) return;                               // a shift we can't read: leave the day alone
        if (t.b + DRIVE > nowMs) continue;            // not over yet: nothing is written for it until it is
        want = want.concat(workRows(person, mine[i], types));
      }
      var have = ownedOn(person, k, timeRows, wins), used = [];
      want.forEach(function (w) {
        var j = -1;
        for (var x = 0; x < have.length; x++) if (!used[x] && sameRow(have[x], w, 5) && str(have[x][7]) === str(w[7])) { j = x; break; }
        if (j >= 0) used[j] = true; else out.appends.push(w);
      });
      have.forEach(function (c, x) { if (!used[x]) out.deletes.push({ row: c._row, expect: c }); });
    });
    return out;
  }
  // the days, among those the Shifts rows cover, whose Work rows aren't right yet (a quick look, no reading)
  function workNeeds(person, shiftRows, shiftTypes, timeRows, nowMs, fromKey) {
    var keys = {};
    shiftRows.forEach(function (c) { if (isNum(c[0]) && str(c[1]) === person && T.serialToKey(c[0]) >= fromKey) keys[T.serialToKey(c[0])] = true; });
    var ks = Object.keys(keys).sort();
    var p = planWork(person, ks, shiftRows, shiftTypes, timeRows, nowMs);
    return p.appends.length || p.deletes.length ? ks : [];
  }

  /* ---------- the calendar ---------- */
  // event ID from person and date, e.g. jvshifth20261127 (Calendar IDs allow only a-v and 0-9)
  function eventId(code, key) { return "jvshift" + code + key.replace(/-/g, ""); }
  function wantEvents(person, code, shiftRows, shiftTypes, fromKey) {
    var types = T.typesByName(person, shiftTypes), out = {};
    shiftRows.forEach(function (c) {
      if (!isNum(c[0]) || str(c[1]) !== person) return;
      var k = T.serialToKey(c[0]); if (k < fromKey) return;
      var t = T.shiftRowTimes(c, types); if (!t) return;
      out[eventId(code, k)] = { id: eventId(code, k), summary: person + ": " + str(c[2]), a: t.a, b: t.b };
    });
    return out;
  }
  function eventBody(e) {
    return { id: e.id, summary: e.summary, status: "confirmed",
      start: { dateTime: new Date(e.a).toISOString(), timeZone: "America/Los_Angeles" },
      end: { dateTime: new Date(e.b).toISOString(), timeZone: "America/Los_Angeles" },
      description: "Written by Launch Vehicle from the Shifts tab of \"2027 and Beyond\". Change it in the Helm (My shifts), not here.",
      reminders: { useDefault: false, overrides: [] },
      extendedProperties: { "private": { lvShift: "1" } } };
  }
  function evMs(t) { return t && t.dateTime ? Date.parse(t.dateTime) : null; }
  // have: the calendar's events written by the app (extendedProperty lvShift=1) from fromKey on.
  // -> { put: [body] (add or change), del: [id] }
  // Only events whose ID says they are this person's shift on fromKey or later are touched (an overnight shift
  // from the day before can show up in the list, since the calendar lists by end time).
  function planCalendar(want, have, fromKey, code) {
    var out = { put: [], del: [] }, seen = {}, re = new RegExp("^jvshift" + code + "(\\d{4})(\\d{2})(\\d{2})$");
    have.forEach(function (ev) {
      if (!ev || ev.status === "cancelled") return;
      var m = re.exec(ev.id || ""); if (!m || m[1] + "-" + m[2] + "-" + m[3] < fromKey) return;
      seen[ev.id] = true;
      var w = want[ev.id];
      if (!w) { out.del.push(ev.id); return; }
      if (ev.summary !== w.summary || evMs(ev.start) !== w.a || evMs(ev.end) !== w.b) out.put.push(eventBody(w));
    });
    Object.keys(want).sort().forEach(function (id) { if (!seen[id]) out.put.push(eventBody(want[id])); });
    return out;
  }

  var api = { planShifts: planShifts, planTypes: planTypes, planTypeFollow: planTypeFollow, planWork: planWork, workNeeds: workNeeds,
    typeRows: typeRows, checkSlots: checkSlots, shiftRow: shiftRow, workRows: workRows, eventId: eventId, wantEvents: wantEvents,
    eventBody: eventBody, planCalendar: planCalendar, DRIVE_MS: DRIVE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HelmShifts = api;
})(this);
