/* translate.js: turns sheet rows into the wheels' day records, and day records back into sheet rows.
   Pure functions only (no network, no page). The page uses fromSheet(); toSheet() is used by the
   tests now and by saving from milestone 2 on. All names and columns follow the Spec tab.
   Times inside the wheels are milliseconds; times on the sheet are serial numbers in the sheet's
   wall-clock time (America/Los_Angeles, the same zone as both phones). */
(function (root) {
  "use strict";
  var H = 3600000, M = 60000, DAY = 86400000;
  var EPOCH = Date.UTC(1899, 11, 30);   // day 0 of Google Sheets serial dates

  /* ---------- names, exactly as the Spec and the Activities tab spell them ---------- */
  var ACT_NAME = { exercise: "Exercise", lord: "Lord Time", peace: "Peace Time", house: "House check", uplan: "Schedule",
    budget: "Budget", meals: "Meal prep", logistics: "Logistics", create: "Create", future: "Future", commute: "Commute", sched: "Plan Time" };
  var WORK = "Work", BREAK = "Break", SLEEP = "Sleep";
  var EX_TYPE = { bike: "Bike", climb: "Climb", yoga: "Yoga", run: "Run", swim: "Swim", basic3: "Basic 3", other: "Other" };
  var COMMUTE_TYPE = { bike: "Bike", train: "Bike + train", drive: "Drive" };
  var RIDING = "While riding";
  var LEG = { c: "Continued", p: "Paused", cp: "Continued and paused" };
  var YOGA_LEVEL = { genesis: "Genesis", nexus: "Nexus", apex: "Apex" };
  // Napkin Log B to P, in column order
  var NAP_COLS = ["plants", "r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "sched", "budget", "meals", "logistics", "create", "future"];
  var CHK_KEYS = ["plants", "sched", "budget", "meals", "logistics", "create", "future"];
  var H_DRIVE_MIN = 15;   // Haley's drive before and after each shift (the H engine adds these itself)
  // Time Log columns A to Q (F Hours, G Tier and I Month are formulas: never written)
  var TL = { date: 0, person: 1, act: 2, start: 3, end: 4, hours: 5, tier: 6, type: 7, month: 8, leg: 9, miles: 10, routes: 11, yards: 12, level: 13, pu: 14, pl: 15, sq: 16 };

  function invert(o) { var r = {}; Object.keys(o).forEach(function (k) { r[o[k]] = k; }); return r; }
  var ACT_KEY = invert(ACT_NAME), EX_KEY = invert(EX_TYPE), COMMUTE_KEY = invert(COMMUTE_TYPE), YOGA_KEY = invert(YOGA_LEVEL);

  /* ---------- dates and times ---------- */
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function msToSerial(ms) {
    var d = new Date(ms);
    return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()) - EPOCH) / DAY;
  }
  function serialToMs(s) {
    var w = new Date(EPOCH + Math.round(s * DAY));   // the wall-clock time, read back with UTC getters
    return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds()).getTime();
  }
  function keyToSerial(k) { var p = k.split("-"); return (Date.UTC(+p[0], +p[1] - 1, +p[2]) - EPOCH) / DAY; }
  function serialToKey(s) { var w = new Date(EPOCH + Math.round(Math.floor(s + 1e-9) * DAY)); return w.getUTCFullYear() + "-" + pad(w.getUTCMonth() + 1) + "-" + pad(w.getUTCDate()); }
  function serialToHM(s) { var m = Math.round((s - Math.floor(s)) * 1440) % 1440; return pad(Math.floor(m / 60)) + ":" + pad(m % 60); }
  function hmToSerial(hm) { var p = hm.split(":"); return ((+p[0]) * 60 + (+p[1])) / 1440; }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function blank(v) { return v === "" || v == null; }
  function cellMs(v) { return isNum(v) ? serialToMs(v) : null; }

  function emptyDay(key) {
    return { date: key, punches: [], breaks: [], nap: [], acts: [], leftHome: null, backHome: null, bed: null, wake: null, sleeps: [],
      water: 0, chk: {}, napItem: null, rooms: {}, cpause: null, bankSpent: 0 };
  }

  /* =====================================================================
     Day records -> sheet rows (used by the tests now, by saving later)
     ===================================================================== */
  // rows are plain objects; rowToCells() turns one into the A to Q cells
  function row(key, person, act, a, b, extra) {
    var r = { date: key, person: person, act: act, start: a, end: b == null ? null : b, type: "", leg: "" };
    Object.keys(extra || {}).forEach(function (n) { r[n] = extra[n]; });
    return r;
  }
  // cut [a, b) around the pieces that sit on top of it (breaks inside work, Lord Time on a train commute)
  function splitAround(a, b, tops) {
    var out = [], cur = a, i;
    tops = tops.slice().sort(function (x, y) { return x.a - y.a; });
    for (i = 0; i < tops.length; i++) {
      var t = tops[i];
      if (cur == null) break;
      if (t.a > cur) out.push({ a: cur, b: t.a });
      cur = t.b;   // null when the top piece is still running
    }
    if (cur != null && (b == null || b > cur)) out.push({ a: cur, b: b });
    return out;
  }
  function inside(t, a, b) { return t.a >= a && (b == null || t.a < b); }

  function daysToTimeRows(person, days, opts) {
    opts = opts || {};
    var rows = [], skip = [];
    var keys = Object.keys(days).sort();
    // every commute leg and every Lord Time while riding, across all days (a ride can cross midnight)
    var legs = [], sides = [];
    keys.forEach(function (k) {
      (days[k].acts || []).forEach(function (x) {
        if (x.k === "commute") legs.push({ key: k, x: x, a: x["in"], b: x.out, day: days[k] });
        else if (x.k === "lord" && x.side) sides.push({ key: k, x: x, a: x["in"], b: x.out });
      });
    });
    legs.sort(function (p, q) { return p.a - q.a; });
    var usedSide = [];
    keys.forEach(function (k) {
      var d = days[k];
      // work, split by its breaks
      var usedBreak = [];
      (d.punches || []).forEach(function (p) {
        var brs = (d.breaks || []).map(function (b, i) { return { a: b.start, b: b.end, i: i }; }).filter(function (t) { return inside(t, p["in"], p.out); });
        brs.forEach(function (t) { usedBreak[t.i] = true; rows.push(row(k, person, BREAK, t.a, t.b)); });
        splitAround(p["in"], p.out, brs).forEach(function (s) { rows.push(row(k, person, WORK, s.a, s.b)); });
      });
      (d.breaks || []).forEach(function (b, i) { if (!usedBreak[i]) rows.push(row(k, person, BREAK, b.start, b.end)); });
      // sleep: a night's sleep is already filed on the day you woke up
      if (d.bed != null) rows.push(row(k, person, SLEEP, d.bed, d.wake));
      (d.sleeps || []).forEach(function (s) { if (s.bed != null) rows.push(row(k, person, SLEEP, s.bed, s.wake)); });
      (d.nap || []).forEach(function (x) { skip.push({ key: k, what: "old napkin session", a: x["in"], b: x.out }); });
      // the other timers
      (d.acts || []).forEach(function (x) {
        if (x.k === "commute" || (x.k === "lord" && x.side)) return;
        var name = ACT_NAME[x.k];
        if (!name) { skip.push({ key: k, what: "unknown activity " + x.k, a: x["in"], b: x.out }); return; }
        var ex = {};
        if (x.k === "exercise") {
          if (x.x) ex.type = EX_TYPE[x.x] || "Other";
          var v = x.v || {};
          if (v.mi != null) ex.miles = v.mi;
          if (v.routes != null) ex.routes = v.routes;
          if (v.yd != null) ex.yards = v.yd;
          if (v.lvl != null) ex.level = YOGA_LEVEL[v.lvl] || "";
          if (v.pu != null) ex.pu = v.pu;
          if (v.pl != null) ex.pl = v.pl;
          if (v.sq != null) ex.sq = v.sq;
        }
        rows.push(row(k, person, name, x["in"], x.out, ex));
      });
    });
    // commutes, split by Lord Time while riding, with the pause and continue marks
    legs.forEach(function (L, i) {
      var next = legs[i + 1];
      var paused = (L.day.cpause && L.day.cpause.since === L.b && L.b != null) || !!(next && next.x.cont);
      var tops = [];
      sides.forEach(function (s, j) { if (!usedSide[j] && inside(s, L.a, L.b)) { usedSide[j] = true; tops.push(s); } });
      var pieces = splitAround(L.a, L.b, tops), type = COMMUTE_TYPE[L.x.m] || "Drive";
      pieces.forEach(function (s, j) {
        var c = j === 0 && !!L.x.cont, p = j === pieces.length - 1 && paused;
        rows.push(row(L.key, person, ACT_NAME.commute, s.a, s.b, { type: type, leg: c && p ? LEG.cp : c ? LEG.c : p ? LEG.p : "" }));
      });
      if (!pieces.length) skip.push({ key: L.key, what: "commute fully covered by Lord Time", a: L.a, b: L.b });
      tops.forEach(function (s) { rows.push(row(s.key, person, ACT_NAME.lord, s.a, s.b, { type: RIDING })); });
    });
    sides.forEach(function (s, j) { if (!usedSide[j]) rows.push(row(s.key, person, ACT_NAME.lord, s.a, s.b, { type: RIDING })); });
    // a zero-length piece is nothing; anything else keeps its place
    rows = rows.filter(function (r) { return r.end == null || r.end > r.start; });
    rows.sort(function (p, q) { return p.start - q.start || (p.act < q.act ? -1 : 1); });
    return { rows: rows, skipped: skip };
  }
  function rowToCells(r) {
    var c = new Array(17).fill("");
    c[TL.date] = keyToSerial(r.date); c[TL.person] = r.person; c[TL.act] = r.act;
    c[TL.start] = msToSerial(r.start); c[TL.end] = r.end == null ? "" : msToSerial(r.end);
    c[TL.type] = r.type || ""; c[TL.leg] = r.leg || "";
    ["miles", "routes", "yards", "level", "pu", "pl", "sq"].forEach(function (n) { if (r[n] != null && r[n] !== "") c[TL[n]] = r[n]; });
    c[TL.hours] = null; c[TL.tier] = null; c[TL.month] = null;   // formulas: never written
    return c;
  }
  function daysToDailyRows(person, days) {
    return Object.keys(days).sort().map(function (k) {
      var d = days[k], oz = (d.water || 0) * 24, pto = d.bankSpent || 0;
      if (d.wo > 0) return [keyToSerial(k), person, oz > 0 ? oz : "", pto > 0 ? pto : "", null, "", d.med ? "Yes" : "", d.vit ? "Yes" : "", d.wo];   // I Workouts
      if (d.med || d.vit) return [keyToSerial(k), person, oz > 0 ? oz : "", pto > 0 ? pto : "", null, "", d.med ? "Yes" : "", d.vit ? "Yes" : ""];   // G Meds, H Vitamins
      return oz > 0 || pto > 0 ? [keyToSerial(k), person, oz > 0 ? oz : "", pto > 0 ? pto : ""] : null;
    }).filter(Boolean);
  }
  // one shared row per day; tickMs says what time to write in a ticked cell
  function daysToNapkinRow(key, day, tickMs) {
    var chk = day.chk || {}, rooms = day.rooms || {};
    var cells = NAP_COLS.map(function (n) { var on = n.charAt(0) === "r" && n.length === 2 ? rooms[n] : chk[n]; return on ? msToSerial(tickMs) : ""; });
    return cells.some(function (v) { return v !== ""; }) ? [keyToSerial(key)].concat(cells) : null;
  }
  function shiftTimes(key, slot) {
    var p = key.split("-"), s = slot.s.split(":"), e = slot.e.split(":");
    var a = new Date(+p[0], +p[1] - 1, +p[2], +s[0], +s[1]), b = new Date(+p[0], +p[1] - 1, +p[2], +e[0], +e[1]);
    if (b <= a) b.setDate(b.getDate() + 1);   // an end before the start means the next morning
    return { a: a.getTime(), b: b.getTime() };
  }
  // "Special": a shift with its own hours (Jan 1 2027). It isn't on Shift Types; the day keeps shift "special" and its
  // hours in spec {s, e}, and its Shifts row carries them (D, E), so nothing can rename, retime or remove it.
  var SPECIAL = "Special";
  function isSpecial(n) { return String(n == null ? "" : n).trim().toLowerCase() === "special"; }
  function slotOf(d, slots) {
    if (!d || d.shift == null) return null;
    if (d.shift === "special") return d.spec && d.spec.s && d.spec.e && d.spec.s !== d.spec.e ? { n: SPECIAL, s: d.spec.s, e: d.spec.e } : null;
    return slots[d.shift] || null;
  }
  function daysToShiftRows(person, days, slots) {
    return Object.keys(days).sort().map(function (k) {
      var sl = slotOf(days[k], slots); if (!sl) return null;
      var t = shiftTimes(k, sl);
      return [keyToSerial(k), person, sl.n, msToSerial(t.a), msToSerial(t.b)];
    }).filter(Boolean);
  }

  /* =====================================================================
     Sheet rows -> day records (what the page uses)
     ===================================================================== */
  function readTimeRow(c, idx) {
    var a = cellMs(c[TL.start]);
    if (!isNum(c[TL.date]) || blank(c[TL.person]) || blank(c[TL.act]) || a == null) return null;
    function n(i) { return isNum(c[i]) ? c[i] : null; }
    return { idx: idx, date: serialToKey(c[TL.date]), person: String(c[TL.person]).trim(), act: String(c[TL.act]).trim(), start: a,
      end: cellMs(c[TL.end]), type: blank(c[TL.type]) ? "" : String(c[TL.type]).trim(), leg: blank(c[TL.leg]) ? "" : String(c[TL.leg]).trim(),
      miles: n(TL.miles), routes: n(TL.routes), yards: n(TL.yards), level: blank(c[TL.level]) ? "" : String(c[TL.level]).trim(), pu: n(TL.pu), pl: n(TL.pl), sq: n(TL.sq) };
  }

  /* fromSheet(input) -> { days, config, napkin, problems }
     input: { person, wheel ("j" or "h"), timeRows, dailyRows, napkinRows, shiftRows, shiftTypes, settings }
     every *Rows is an array of cell arrays as the Sheets API returns them (UNFORMATTED_VALUE, SERIAL_NUMBER),
     each with its sheet row number in ._row when known. */
  function fromSheet(inp) {
    var person = inp.person, isH = inp.wheel === "h", days = {}, problems = [];
    function day(k) { if (!days[k]) { days[k] = emptyDay(k); if (isH) days[k].shift = null; } return days[k]; }
    function prob(r, msg) { problems.push((r && r._row ? "Time Log row " + r._row + ": " : "") + msg); }

    // Haley: shift types and shifts first, because her work and drives come from them
    var slots = [], slotIdx = {};
    (inp.shiftTypes || []).forEach(function (c) {
      if (String(c[0] || "").trim() !== person || blank(c[1]) || !isNum(c[2]) || !isNum(c[3])) return;
      slotIdx[String(c[1]).trim()] = slots.length;
      slots.push({ n: String(c[1]).trim(), s: serialToHM(c[2]), e: serialToHM(c[3]) });
    });
    if (isH) (inp.shiftRows || []).forEach(function (c) {
      if (!isNum(c[0]) || String(c[1] || "").trim() !== person) return;
      var k = serialToKey(c[0]), nm = String(c[2] || "").trim(), i = slotIdx[nm];
      if (isSpecial(nm)) {
        if (!isNum(c[3]) || !isNum(c[4])) { problems.push("Shifts row " + (c._row || "?") + ": a Special shift needs a start and an end"); return; }
        day(k).shift = "special"; days[k].spec = { s: serialToHM(c[3]), e: serialToHM(c[4]) };
        return;
      }
      if (i == null) { problems.push("Shifts row " + (c._row || "?") + ": no shift type named \"" + nm + "\""); return; }
      day(k).shift = i;
    });
    var driveWins = isH ? driveWindows(person, inp.shiftRows, inp.shiftTypes, inp.timeRows) : {};

    var rs = [];
    (inp.timeRows || []).forEach(function (c, i) {
      var r = readTimeRow(c, i); if (!r) return;
      r._row = c._row;
      if (r.person === person) rs.push(r);
    });
    rs.sort(function (p, q) { return p.start - q.start; });
    var used = [];
    function findAt(pred) { for (var i = 0; i < rs.length; i++) if (!used[i] && pred(rs[i])) return i; return -1; }

    // work: Work rows joined through the breaks between them
    rs.forEach(function (r, i) {
      if (used[i] || r.act !== WORK) return;
      used[i] = true;
      if (isH) return;   // Haley's work is her shifts; the rows written from them are not read back
      var punch = { "in": r.start, out: r.end }, cur = r, d = day(r.date);
      while (cur.end != null) {
        var bi = findAt(function (x) { return x.act === BREAK && x.date === r.date && x.start === cur.end; });
        if (bi < 0) break;
        used[bi] = true; var b = rs[bi];
        d.breaks.push({ start: b.start, end: b.end });
        if (b.end == null) { punch.out = null; break; }
        var wi = findAt(function (x) { return x.act === WORK && x.date === r.date && x.start === b.end; });
        if (wi < 0) { punch.out = b.end; break; }   // clocked out during the break
        used[wi] = true; cur = rs[wi]; punch.out = cur.end;
      }
      d.punches.push(punch);
    });
    rs.forEach(function (r, i) { if (!used[i] && r.act === BREAK) { used[i] = true; day(r.date).breaks.push({ start: r.start, end: r.end }); } });

    // commutes: pieces joined through Lord Time while riding
    var legs = [];
    rs.forEach(function (r, i) {
      if (used[i] || r.act !== ACT_NAME.commute) return;
      if (isH && r.type === COMMUTE_TYPE.drive && r.end != null && driveWins[r.start + "-" + r.end]) { used[i] = true; return; }   // written from her shifts
      used[i] = true;
      var m = COMMUTE_KEY[r.type];
      if (!m) { m = "drive"; if (r.type) prob(r, "unknown commute type \"" + r.type + "\", read as Drive"); }
      var leg = { key: r.date, x: { k: "commute", m: m, "in": r.start, out: r.end }, cont: r.leg === LEG.c || r.leg === LEG.cp, paused: r.leg === LEG.p || r.leg === LEG.cp, sides: [] };
      var cur = r;
      while (cur.end != null) {
        var si = findAt(function (x) { return x.act === ACT_NAME.lord && x.type === RIDING && x.start === cur.end; });
        if (si < 0) break;
        used[si] = true; var s = rs[si]; leg.sides.push(s); leg.x.out = s.end;
        if (s.end == null) break;
        var ci = findAt(function (x) { return x.act === ACT_NAME.commute && x.type === r.type && x.start === s.end && x.leg !== LEG.c && x.leg !== LEG.cp; });
        if (ci < 0) break;
        used[ci] = true; cur = rs[ci]; leg.x.out = cur.end; leg.paused = cur.leg === LEG.p;
      }
      if (leg.cont) leg.x.cont = true;
      legs.push(leg);
    });
    legs.sort(function (p, q) { return p.x["in"] - q.x["in"]; });
    legs.forEach(function (L, i) {
      var d = day(L.key);
      d.acts.push(L.x);
      L.sides.forEach(function (s) { day(s.date).acts.push({ k: "lord", side: true, "in": s.start, out: s.end }); });
      var next = legs[i + 1];
      if (L.paused && L.x.out != null && !(next && next.cont)) d.cpause = { m: L.x.m, dest: null, since: L.x.out };
    });
    // left home and got home follow the commutes, like the wheel does
    Object.keys(days).forEach(function (k) {
      var mine = legs.filter(function (L) { return L.key === k; });
      var starts = mine.filter(function (L) { return !L.cont; }).map(function (L) { return L.x["in"]; });
      var ends = mine.filter(function (L) { return !L.paused && L.x.out != null; }).map(function (L) { return L.x.out; });
      days[k].leftHome = starts.length ? Math.min.apply(null, starts) : null;
      days[k].backHome = ends.length ? Math.max.apply(null, ends) : null;
    });

    // sleep, then everything else
    rs.forEach(function (r, i) {
      if (used[i]) return;
      used[i] = true;
      var d = day(r.date);
      if (r.act === SLEEP) {
        if (d.bed == null) { d.bed = r.start; d.wake = r.end; } else d.sleeps.push({ bed: r.start, wake: r.end });
        return;
      }
      if (r.act === ACT_NAME.lord && r.type === RIDING) { d.acts.push({ k: "lord", side: true, "in": r.start, out: r.end }); return; }
      var k = ACT_KEY[r.act];
      if (!k || k === "commute") { prob(r, "unknown activity \"" + r.act + "\", not shown"); return; }
      var x = { k: k, "in": r.start, out: r.end };
      if (k === "exercise") {
        if (r.type) { x.x = EX_KEY[r.type]; if (!x.x) { x.x = "other"; prob(r, "unknown exercise type \"" + r.type + "\", read as Other"); } }
        var v = {};
        if (r.miles != null) v.mi = r.miles;
        if (r.routes != null) v.routes = r.routes;
        if (r.yards != null) v.yd = r.yards;
        if (r.level) v.lvl = YOGA_KEY[r.level] || r.level.toLowerCase();
        if (r.pu != null) v.pu = r.pu;
        if (r.pl != null) v.pl = r.pl;
        if (r.sq != null) v.sq = r.sq;
        if (Object.keys(v).length) x.v = v;
      }
      d.acts.push(x);
    });
    Object.keys(days).forEach(function (k) {
      var d = days[k];
      d.acts.sort(function (p, q) { return p["in"] - q["in"]; });
      d.punches.sort(function (p, q) { return p["in"] - q["in"]; });
      d.breaks.sort(function (p, q) { return p.start - q.start; });
    });

    // Daily: water (oz -> 24 oz bottles), PTO, G Meds and H Vitamins (any text = taken; Haley's wheel)
    (inp.dailyRows || []).forEach(function (c) {
      if (!isNum(c[0]) || String(c[1] || "").trim() !== person) return;
      var d = day(serialToKey(c[0]));
      if (isNum(c[2])) d.water = Math.round(c[2] / 24);
      if (isNum(c[3]) && !isH) d.bankSpent = c[3];
      if (isH && !blank(c[6]) && c[6] !== false && String(c[6]).trim() !== "") d.med = true;
      if (isH && !blank(c[7]) && c[7] !== false && String(c[7]).trim() !== "") d.vit = true;
      if (isH && isNum(c[8]) && c[8] > 0) d.wo = Math.min(5, Math.round(c[8]));   // I Workouts that day
    });
    // Napkin Log: one shared row per day; every tick counts for both people
    var napkin = {};
    (inp.napkinRows || []).forEach(function (c) {
      if (!isNum(c[0])) return;
      // two rows for one day (both phones added it at once) count together
      var k = serialToKey(c[0]), had = napkin[k], chk = had ? had.chk : {}, rooms = had ? had.rooms : {};
      NAP_COLS.forEach(function (n, i) { if (!blank(c[i + 1])) { if (n.charAt(0) === "r" && n.length === 2) rooms[n] = true; else chk[n] = true; } });
      if (!Object.keys(chk).length && !Object.keys(rooms).length) return;
      napkin[k] = { date: k, chk: chk, rooms: rooms };
      var d = day(k); d.chk = Object.assign({}, chk); d.rooms = Object.assign({}, rooms);
    });

    // drop days that ended up with nothing in them
    Object.keys(days).forEach(function (k) { if (isEmpty(days[k], isH)) delete days[k]; });
    return { days: days, napkin: napkin, config: configFrom(inp.settings || [], isH, slots, inp.bank), problems: problems };
  }
  function isEmpty(d, isH) {
    return !d.punches.length && !d.breaks.length && !d.nap.length && !d.acts.length && d.leftHome == null && d.backHome == null &&
      d.bed == null && d.wake == null && !d.sleeps.length && !(d.water > 0) && !(d.bankSpent > 0) && !d.med && !d.vit && !(d.wo > 0) && !Object.keys(d.chk).length &&
      !Object.keys(d.rooms).length && d.cpause == null && !(isH && d.shift != null);
  }
  // settings: the Settings column B values, B1 first (so B12 is s[11])
  function configFrom(s, isH, slots, bank) {
    function b(n) { var v = s[n - 1]; return isNum(v) ? v : null; }
    if (isH) return { goal: 8, cap: 9, sleepGood: b(16), sleepOk: b(17), slots: slots };
    // the hour bank (Spec, Helm math): B19 and B20 are retired. The writer works out where the bank stands from
    // Daily F and hands it over as bank {start, base}; without it the bank shows "not started" (the engine never
    // gets an empty start, or it would invent one: see CODEMAP quirk 1)
    return { goal: b(12), cap: b(13), sleepGood: b(14), sleepOk: b(15), otWeek: b(18), bankStart: bank && bank.start ? bank.start : "9999-12-31",
      bankBase: bank && isNum(bank.base) ? bank.base : 0, otYellow: b(21), otRed: b(22), exMin: b(38) };
  }

  // Haley's drive windows ("startMs-endMs" -> true): the 15 minutes before and after each shift, and around
  // each of her Work rows. Time Log Drive rows that match one are written from her shifts, not from her wheel.
  // A shift's times come from its Shifts row (D, E: the record), or from its shift type if those are blank.
  function shiftRowTimes(c, typesByName) {
    if (isNum(c[3]) && isNum(c[4])) return { a: serialToMs(c[3]), b: serialToMs(c[4]) };
    var sl = typesByName[String(c[2] || "").trim()]; if (!sl || !isNum(c[0])) return null;
    return shiftTimes(serialToKey(c[0]), sl);
  }
  function typesByName(person, shiftTypes) {
    var out = {};
    (shiftTypes || []).forEach(function (c) {
      if (String(c[0] || "").trim() !== person || blank(c[1]) || !isNum(c[2]) || !isNum(c[3])) return;
      out[String(c[1]).trim()] = { n: String(c[1]).trim(), s: serialToHM(c[2]), e: serialToHM(c[3]) };
    });
    return out;
  }
  function driveWindows(person, shiftRows, shiftTypes, timeRows) {
    var types = typesByName(person, shiftTypes), out = {};
    function add(a, b) { out[(a - H_DRIVE_MIN * M) + "-" + a] = true; out[b + "-" + (b + H_DRIVE_MIN * M)] = true; }
    (shiftRows || []).forEach(function (c) {
      if (!isNum(c[0]) || String(c[1] || "").trim() !== person) return;
      var t = shiftRowTimes(c, types); if (t) add(t.a, t.b);
    });
    (timeRows || []).forEach(function (c) {
      if (String(c[TL.person] || "").trim() !== person || String(c[TL.act] || "").trim() !== WORK || !isNum(c[TL.start]) || !isNum(c[TL.end])) return;
      add(serialToMs(c[TL.start]), serialToMs(c[TL.end]));
    });
    return out;
  }

  var api = { fromSheet: fromSheet, driveWindows: driveWindows, shiftTimes: shiftTimes, shiftRowTimes: shiftRowTimes, typesByName: typesByName, H_DRIVE_MIN: H_DRIVE_MIN, daysToTimeRows: daysToTimeRows, rowToCells: rowToCells, daysToDailyRows: daysToDailyRows,
    daysToNapkinRow: daysToNapkinRow, daysToShiftRows: daysToShiftRows, slotOf: slotOf, isSpecial: isSpecial, configFrom: configFrom,
    msToSerial: msToSerial, serialToMs: serialToMs, keyToSerial: keyToSerial, serialToKey: serialToKey, serialToHM: serialToHM, hmToSerial: hmToSerial,
    dayKey: dayKey, ACT_NAME: ACT_NAME, EX_TYPE: EX_TYPE, COMMUTE_TYPE: COMMUTE_TYPE, NAP_COLS: NAP_COLS, CHK_KEYS: CHK_KEYS, LEG: LEG, RIDING: RIDING, TL: TL };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HelmTranslate = api;
})(this);
