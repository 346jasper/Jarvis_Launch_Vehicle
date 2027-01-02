function createH(root) {
  "use strict";
  var $ = function (id) { return root.querySelector("#" + id); };
  var H = 3600000, M = 60000;

  var state = { db: null, uid: null, days: {}, config: { goal: 8, cap: 9, sleepGood: 7, sleepOk: 6, slots: defaultSlots() }, ready: false, cfgLoaded: false };
  var daysRef = null, configRef = null, runNo = 0;   // runNo: goes up each time the wheel switches between the real data and practice
  function defaultSlots() { return [{ n: "Shift 1", s: "06:00", e: "14:00" }, { n: "Shift 2", s: "09:00", e: "17:00" }, { n: "Shift 3", s: "14:00", e: "22:00" }, { n: "Shift 4", s: "22:00", e: "06:00" }]; }
  var COMMUTE_MIN = 15;   // she always drives: 15 minutes before and after every shift
  var queue = {};

  /* ---------- time helpers ---------- */
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function keyToDate(k) { var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fmtTime(ms) { return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
  function fmtClock(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 3600) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60);
  }
  function fmtHM(ms) {
    var m = Math.max(0, Math.round(ms / M));
    return Math.floor(m / 60) + "h " + pad(m % 60) + "m";
  }
  function fmtHrs(ms) { return (ms / H).toFixed(1); }
  function dayLabel(k) { return keyToDate(k).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }); }
  function toLocalInput(ms) { var d = new Date(ms - new Date(ms).getTimezoneOffset() * M); return d.toISOString().slice(0, 16); }
  function fromLocalInput(v) { return v ? new Date(v).getTime() : NaN; }
  function weekStart(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); var dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return d; }

  /* ---------- calculations ---------- */
  function overlap(a1, a2, b1, b2) { return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1)); }
  // a day's shift: one of the four shift options, picked ahead of time; it runs on its own, with no punching
  // "special" (Jan 1 2027) is a shift with its own hours, kept on the day as spec {s, e}
  function slotTimes(i, spec) { var sl = i === "special" ? spec : state.config.slots[i]; if (!sl) return null; var a = sl.s.split(":"), b = sl.e.split(":"); return [(+a[0]) * 60 + (+a[1]), (+b[0]) * 60 + (+b[1])]; }
  function shiftIv(key, idx, spec) {
    var t = slotTimes(idx, spec); if (!t) return null;
    var d = keyToDate(key), a = new Date(d); a.setHours(Math.floor(t[0] / 60), t[0] % 60, 0, 0);
    var b = new Date(d); b.setHours(Math.floor(t[1] / 60), t[1] % 60, 0, 0);
    if (b <= a) b.setDate(b.getDate() + 1);   // an overnight shift ends the next morning
    return { a: a.getTime(), b: b.getTime() };
  }
  function shiftOf(day) { return day && day.shift != null && day.date ? shiftIv(day.date, day.shift, day.spec) : null; }
  function dayTotals(day, now) {
    var iv = shiftOf(day), w = iv ? Math.max(0, Math.min(now, iv.b) - iv.a) : 0;
    return { worked: w, breaks: 0, gross: w };
  }
  // hours worked over the last 7 days (today and the 6 days before)
  var WK_LO = 30, WK_HI = 40, WK_MAX = 50;
  function weekWorked(now) {
    var tot = 0, base = keyToDate(dayKey(now));
    for (var i = 0; i < 7; i++) { var x = new Date(base); x.setDate(base.getDate() - i); tot += dayTotals(state.days[dayKey(x.getTime())], now).worked; }
    return tot;
  }
  function weekColor(w) { var h = w / H; return h >= WK_LO && h <= WK_HI ? "var(--in)" : "var(--wine)"; }
  function dayTotalsOld(day, now) {
    var punches = (day && day.punches) || [], breaks = (day && day.breaks) || [];
    var gross = 0, brk = 0;
    punches.forEach(function (p) {
      var pi = p["in"], po = p.out == null ? now : p.out;
      gross += Math.max(0, po - pi);
      breaks.forEach(function (b) { brk += overlap(pi, po, b.start, b.end == null ? now : b.end); });
    });
    return { worked: Math.max(0, gross - brk), breaks: brk, gross: gross };
  }
  // running overtime: for every Monday-to-Sunday week, the hours worked past the weekly line, added up
  // productive time: how long any timer ran today, sleep and breaks included (overlaps are only counted once)
  function productiveMs(day, now) {
    if (!day) return 0;
    var iv = [];
    (day.punches || []).forEach(function (p) {
      var a = p["in"], b = p.out == null ? now : p.out;
      if (b > a) iv.push([a, b]);
    });
    (day.acts || []).forEach(function (x) { iv.push([x["in"], x.out == null ? now : x.out]); });
    (day.nap || []).forEach(function (x) { iv.push([x["in"], x.out == null ? now : x.out]); });
    function slp(b, w) { if (b != null && (w != null || now - b < 20 * H)) iv.push([b, w == null ? now : w]); }   // sleep counts too
    slp(day.bed, day.wake); (day.sleeps || []).forEach(function (x) { slp(x.bed, x.wake); });
    iv.sort(function (x, y) { return x[0] - y[0]; });
    var tot = 0, cs = null, ce = null;
    iv.forEach(function (x) { if (x[1] <= x[0]) return; if (cs == null) { cs = x[0]; ce = x[1]; } else if (x[0] <= ce) ce = Math.max(ce, x[1]); else { tot += ce - cs; cs = x[0]; ce = x[1]; } });
    if (cs != null) tot += ce - cs;
    return tot;
  }
  // productive time in one 9pm-to-9pm window (sleep and breaks count)
  function prodMs(iv, ws) {
    var we = ws + 24 * H, pv = iv.filter(function (x) { return x.b > ws && x.a < we; }).map(function (x) { return [Math.max(x.a, ws), Math.min(x.b, we)]; }).sort(function (a, b) { return a[0] - b[0]; });
    var tot = 0, cs = null, ce = null;
    pv.forEach(function (x) { if (cs == null) { cs = x[0]; ce = x[1]; } else if (x[0] <= ce) ce = Math.max(ce, x[1]); else { tot += ce - cs; cs = x[0]; ce = x[1]; } });
    if (cs != null) tot += ce - cs;
    return tot;
  }
  // Haley's momentum is her waking day only, 6am to 9pm (Jensen, Dec 31 2026: her sleep is on her Garmin, not here): time logged
  // in those hours over the part of them that has passed, so idle hours pull it down as the day goes on. Before 6am: null.
  // Since Jan 2 2027 (Jensen): when his sleep that night is logged, hers is taken to be the same and the whole 9pm-to-9pm window
  // counts, like on his wheel. Only this percentage uses it: no sleep is drawn or saved for her. Sleep of her own on the
  // Time Log (from her Garmin one day) is used instead of his. With neither, the 6am to 9pm rule below still holds.
  var DAY_FROM = 6, DAY_TO = 21, mateSleep = [];
  function sleepFor(iv, ws, now) {
    var we = ws + 24 * H;
    if (iv.some(function (x) { return x.k === "sleep" && x.b > ws && x.a < we; })) return [];
    return mateSleep.map(function (x) { return { k: "sleep", a: x[0], b: x[1] != null ? x[1] : now - x[0] < 20 * H ? now : x[0] }; })
      .filter(function (x) { var h = new Date(x.a).getHours(); return (h >= 18 || h < 6) && x.b > ws && x.a < we && x.b > x.a; });   // nights only, not his daytime naps
  }
  function prodFrac(iv, ws, now) {
    var extra = sleepFor(iv, ws, now), own = !extra.length && iv.some(function (x) { return x.k === "sleep" && x.b > ws && x.a < ws + 24 * H; });
    if (extra.length || own) { var len = Math.min(now, ws + 24 * H) - ws; return len < M ? null : Math.min(1, prodMs(iv.concat(extra), ws) / len); }
    var a = new Date(ws + 15 * H), b = new Date(ws + 15 * H); a.setHours(DAY_FROM, 0, 0, 0); b.setHours(DAY_TO, 0, 0, 0);
    var s = a.getTime(), e = Math.min(now, b.getTime()); if (e - s < M) return null;
    var cut = iv.filter(function (x) { return x.b > s && x.a < e; }).map(function (x) { return { a: Math.max(x.a, s), b: Math.min(x.b, e) }; });
    return Math.min(1, prodMs(cut, s) / (e - s));
  }
  function prodWindowStart(now, back) { var d = new Date(now); d.setHours(21, 0, 0, 0); d.setDate(d.getDate() - 1 - back); return d.getTime(); }
  function productiveAvg(now) {
    var tot = 0, n = 0;
    for (var i = 0; i < 7; i++) {
      var ws = prodWindowStart(now, i), key = dayKey(ws + 12 * H), we = ws + 24 * H;
      var iv = ivalsForKeys(keysAround(ws + 12 * H, 1, 1), now).filter(function (x) { return x.b > ws && x.a < we; });
      if (!state.days[key] && !iv.length) continue;
      var pf = prodFrac(iv, ws, now); if (pf == null) continue;
      tot += pf; n++;
    }
    return n ? tot / n : null;
  }
  // the first bank balance, worked out the old way (weekly overtime over the line, minus hours spent)
  function legacyBank(now) {
    var weeks = {};
    Object.keys(state.days).forEach(function (k) {
      var wk = dayKey(weekStart(keyToDate(k).getTime()).getTime());
      weeks[wk] = (weeks[wk] || 0) + dayTotals(state.days[k], now).worked;
    });
    var line = state.config.otWeek * H, total = 0;
    Object.keys(weeks).forEach(function (w) { total += Math.max(0, weeks[w] - line); });
    Object.keys(state.days).forEach(function (k) { total -= (state.days[k].bankSpent || 0) * H; });
    return total;
  }
  // hour bank: every day adds the hours worked and takes off the daily share of the weekly line (42h a week = 6h a day)
  function overtimeInfo(now, endKey) {
    var cf = state.config, allow = cf.otWeek / 7 * H, total = (cf.bankBase || 0) * H, spent = 0, today = 0;
    if (cf.bankStart) {
      var tk = endKey || dayKey(now), d = keyToDate(cf.bankStart), guard = 0;
      while (dayKey(d.getTime()) <= tk && guard++ < 4000) {
        var k = dayKey(d.getTime()), dd = state.days[k], w = dayTotals(dd, now).worked;
        total += w - allow; spent += ((dd && dd.bankSpent) || 0) * H;
        if (k === tk) today = w - allow;
        d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      }
    }
    return { total: total + spent, spent: spent, today: today, started: !!cf.bankStart && cf.bankStart <= (endKey || dayKey(now)) };
  }
  // first time only: start the new daily bank from the balance the old weekly method showed, beginning tomorrow
  function ensureBank() { return; }
  function ensureBankOld() {
    if (!state.ready || !state.cfgLoaded || state.config.bankStart) return;
    var now = Date.now();
    state.config = Object.assign({}, state.config, { bankStart: dayKey(now + 24 * H), bankBase: Math.round(legacyBank(now) / H * 100) / 100 });
    if (configRef) configRef.set(state.config)["catch"](function () {});
    syncSettingsInputs();
  }
  // colour fades: red to purple in one step, a rainbow from red to purple, and the hour bank's red-purple-red
  function mix(c1, c2, f) { f = Math.max(0, Math.min(1, f)); return "rgb(" + [0, 1, 2].map(function (i) { return Math.round(c1[i] + (c2[i] - c1[i]) * f); }).join(",") + ")"; }
  var FADE_RED = [226, 66, 58], FADE_PURPLE = [124, 77, 224];
  function redPurple(v, lo, hi) { return rainbow(v, lo, hi); }   // every fade runs through the whole rainbow, red to purple
  function rainbow(v, lo, hi) { var f = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); return "hsl(" + Math.round(270 * f) + ",78%,50%)"; }
  function bankColor(hrs) { return rainbow(hrs <= 24 ? hrs : 48 - hrs, 6, 24); }   // red at 6, purple at 24, back to red at 42
  function otColor(ms) { return bankColor(ms / H); }
  function nextShift(now) {
    var best = null;
    Object.keys(state.days).forEach(function (k) { var iv = shiftOf(state.days[k]); if (iv && iv.a > now && (!best || iv.a < best.a)) best = iv; });
    return best;
  }
  function shortTime(ms) { var d = new Date(ms), h = d.getHours(), m = d.getMinutes(); return ((h % 12) || 12) + (m ? ":" + pad(m) : "") + (h >= 12 ? "p" : "a"); }
  function nextShiftText(now) { var n = nextShift(now); return n ? new Date(n.a).toLocaleDateString([], { weekday: "short" }).slice(0, 3) + " " + shortTime(n.a) : null; }
  function commuteOf(day) {
    if (!day || day.leftHome == null) return null;
    var ps = day.punches || []; if (!ps.length) return null;
    var firstIn = Math.min.apply(null, ps.map(function (p) { return p["in"]; }));
    var r = { to: Math.max(0, firstIn - day.leftHome), from: null };
    if (ps.every(function (p) { return p.out != null; }) && day.backHome != null) {
      var lastOut = Math.max.apply(null, ps.map(function (p) { return p.out; }));
      if (day.backHome > lastOut) r.from = day.backHome - lastOut;
    }
    r.total = r.to + (r.from || 0);
    return r;
  }
  var COMMUTE_BONUS = { bike: { min: 40, mi: 13, label: "Bike" }, train: { min: 20, mi: 5, label: "Bike + train" } };
  // time away from home: each commute says where it is going, so leaving home and coming back can happen several times a day
  function awayOf(day, now, isToday) {
    if (!day) return 0;
    var cs = (day.acts || []).filter(function (x) { return x.k === "commute"; }).sort(function (a, b) { return a["in"] - b["in"]; });
    if (!cs.length || !cs.some(function (x) { return x.dest; })) {
      if (day.leftHome == null) return 0;
      return Math.max(0, (day.backHome != null ? day.backHome : now) - day.leftHome);
    }
    var tot = 0, st0 = null;
    cs.forEach(function (x, i) {
      var end = x.out == null ? now : x.out, nextCont = cs[i + 1] && cs[i + 1].cont;
      if (st0 == null) st0 = x["in"];
      if (x.dest === "home" && !nextCont) { tot += Math.max(0, end - st0); st0 = null; }
    });
    if (st0 != null) { var le = cs[cs.length - 1]; tot += Math.max(0, (isToday ? now : (le.out == null ? now : le.out)) - st0); }
    return tot;
  }
  // are you out right now? true when the latest commute set off somewhere other than home
  function awayNow(now) {
    var best = null;
    Object.keys(state.days).forEach(function (k) { (state.days[k].acts || []).forEach(function (x) { if (x.k === "commute" && x["in"] <= now && (!best || x["in"] > best["in"])) best = x; }); });
    return !!(best && best.dest && best.dest !== "home" && now - best["in"] < 20 * H);
  }
  // commute minutes, not counting time that Lord Time ran on top of it
  function commuteMs(day, now) {
    var acts = (day && day.acts) || [], tot = 0;
    acts.forEach(function (x) {
      if (x.k !== "commute") return;
      var a = x["in"], b = x.out == null ? now : x.out, ov = 0;
      acts.forEach(function (y) { if (y.k === "lord" && y.side) ov += overlap(a, b, y["in"], y.out == null ? now : y.out); });
      tot += Math.max(0, b - a - ov);
    });
    return tot;
  }
  function actTotals(day, now) {
    var r = { exercise: 0, lord: 0, peace: 0, house: 0, commute: 0, logistics: 0, future: 0, uplan: 0, budget: 0, meals: 0, create: 0 };
    r.miles = 0;
    ((day && day.acts) || []).forEach(function (p) {
      r[p.k] = (r[p.k] || 0) + Math.max(0, (p.out == null ? now : p.out) - p["in"]);
      // a bike-only commute is exercise the whole way; a bike + train commute adds an implied 20 minutes of exercise
      if (p.k === "exercise" && p.v && p.v.mi && (p.x === "bike" || p.x === "run")) r.miles += p.v.mi;
      if (p.k === "commute" && p.m === "bike") r.exercise += Math.max(0, (p.out == null ? now : p.out) - p["in"]);
      if (p.k === "commute" && p.out != null && !p.cont && COMMUTE_BONUS[p.m]) { if (p.m === "train") r.exercise += COMMUTE_BONUS.train.min * M; r.miles += COMMUTE_BONUS[p.m].mi; }
    });
    return r;
  }
  function isEmptyDay(d) {
    return !d || (!(d.punches || []).length && !(d.breaks || []).length && !(d.nap || []).length && !(d.acts || []).length &&
      d.shift == null && d.leftHome == null && d.backHome == null && d.bed == null && d.wake == null && !(d.sleeps || []).length && !(d.water > 0) && !(d.bankSpent > 0) && !d.med && !d.vit && !(d.wo > 0) && d.napItem == null && !Object.keys(d.chk || {}).length && !Object.keys(d.rooms || {}).length);
  }
  function napTotal(day, now) {
    return ((day && day.nap) || []).reduce(function (a, p) { return a + Math.max(0, (p.out == null ? now : p.out) - p["in"]); }, 0);
  }
  function findOpenNap() {
    var keys = Object.keys(state.days).sort().reverse();
    for (var i = 0; i < keys.length; i++) {
      var ns = state.days[keys[i]].nap || [];
      var j = ns.findIndex(function (p) { return p.out == null; });
      if (j >= 0) return { key: keys[i], j: j };
    }
    return null;
  }
  function sleepOf(day) {
    // all finished sleep sessions on this day: the main one (bed/wake) plus extra ones (naps)
    if (!day) return null;
    var tot = 0, any = false;
    if (day.bed != null && day.wake != null && day.wake > day.bed) { tot += day.wake - day.bed; any = true; }
    (day.sleeps || []).forEach(function (x) { if (x.bed != null && x.wake != null && x.wake > x.bed) { tot += x.wake - x.bed; any = true; } });
    return any ? tot : null;
  }
  // average sleep over the last n days up to and including a day (days with no sleep logged are skipped)
  function sleepAvg(key, n) {
    var base = keyToDate(key), tot = 0, c = 0;
    for (var i = 0; i < n; i++) { var x = new Date(base); x.setDate(base.getDate() - i); var sl = sleepOf(state.days[dayKey(x.getTime())]); if (sl != null) { tot += sl; c++; } }
    return c ? tot / c : null;
  }
  function sleepRate(ms) {
    var h = ms / H;
    return h >= state.config.sleepGood ? "good" : h >= state.config.sleepOk ? "ok" : "bad";
  }
  function findOpen() { return null; }   // there are no work punches any more
  function findOpenOld() {
    var keys = Object.keys(state.days).sort().reverse();
    for (var i = 0; i < keys.length; i++) {
      var d = state.days[keys[i]];
      var pi = (d.punches || []).findIndex(function (p) { return p.out == null; });
      if (pi >= 0) {
        var bi = (d.breaks || []).findIndex(function (b) { return b.end == null; });
        return { key: keys[i], pi: pi, bi: bi };
      }
    }
    return null;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- persistence ---------- */
  function writeDay(key, data) {
    var prev = queue[key] || Promise.resolve(), run = runNo, practice = state.practice, days = daysRef;
    var next = prev.then(function () {
      // saves wait in line, so each remembers which copy of the data it belongs to: a tap in practice mode never reaches the
      // real one, and a real tap still saves if the Both tab is opened before its turn comes
      if (run !== runNo && practice) return;
      var ref = days.doc(key);
      if (run === runNo) napSync(key, data);
      if (isEmptyDay(data)) return ref["delete"]();
      var rec = { date: key, punches: data.punches || [], breaks: data.breaks || [], nap: data.nap || [], acts: data.acts || [], leftHome: data.leftHome == null ? null : data.leftHome, backHome: data.backHome == null ? null : data.backHome, bed: data.bed == null ? null : data.bed, sleeps: data.sleeps || [], wake: data.wake == null ? null : data.wake, water: data.water || 0, chk: data.chk || {}, napItem: data.napItem == null ? null : data.napItem, rooms: data.rooms || {}, cpause: data.cpause || null, bankSpent: data.bankSpent || 0, shift: data.shift == null ? null : data.shift, updatedAt: Date.now() };
      if (data.shift === "special" && data.spec) rec.spec = data.spec;   // a Special shift's own hours
      if (data.med) rec.med = true;   // meds (Daily G); left off when not taken, like the artifact's records
      if (data.wo > 0) rec.wo = data.wo;   // workouts that day (Daily I), 30 minutes each on the Orbit
      if (data.vit) rec.vit = true;   // vitamins (Daily H); a yes/no for her, not a tier-1 box
      return ref.set(rec);
    })["catch"](function (e) { toast("Could not save: " + ((e && e.message) || "sync problem")); });
    queue[key] = next;
    return next;
  }
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 3500);
  }

  /* ---------- actions (one state at a time) ---------- */
  var ui = { sub: null, sig: "", undo: [] };
  function norm(d) { d.punches = d.punches || []; d.breaks = d.breaks || []; d.nap = d.nap || []; d.acts = d.acts || []; return d; }
  function tx(fn, label) {
    if (!state.ready) return;
    var now = Date.now(), touched = {};
    function get(k) { if (!touched[k]) { touched[k] = norm(clone(state.days[k] || {})); touched[k].date = k; } return touched[k]; }
    fn(get, now);
    if (label) {
      var prev = {};
      Object.keys(touched).forEach(function (k) { prev[k] = state.days[k] ? clone(state.days[k]) : null; });
      ui.undo.push({ label: label, prev: prev });
      if (ui.undo.length > 20) ui.undo.shift();
    }
    Object.keys(touched).forEach(function (k) { state.days[k] = touched[k]; });
    ui.sig = "";
    renderAll();
    Object.keys(touched).forEach(function (k) { writeDay(k, touched[k]); });
    if (ui.dropped) { ui.dropped = false; toast("Under 5 min, removed"); }
  }
  function findOpenAct() {
    var keys = Object.keys(state.days).sort().reverse();
    for (var i = 0; i < keys.length; i++) {
      var as = state.days[keys[i]].acts || [];
      var j = as.findIndex(function (p) { return p.out == null && !p.side; });
      if (j >= 0) return { key: keys[i], j: j, k: as[j].k };
    }
    return null;
  }
  // Lord Time running alongside a bike + train commute
  function findOpenSide() {
    var keys = Object.keys(state.days).sort().reverse();
    for (var i = 0; i < keys.length; i++) {
      var as = state.days[keys[i]].acts || [], j = as.findIndex(function (p) { return p.out == null && p.side; });
      if (j >= 0) return { key: keys[i], j: j, in: as[j]["in"] };
    }
    return null;
  }
  function closeSide(get, now) {
    var sd = findOpenSide(); if (!sd) return;
    var d = get(sd.key), j = d.acts.findIndex(function (p) { return p.out == null && p.side; });
    if (j < 0) return;
    if (now - d.acts[j]["in"] < MIN_KEEP) { d.acts.splice(j, 1); ui.dropped = true; } else d.acts[j].out = now;
  }
  function findSleeping(now) {
    var best = null;
    Object.keys(state.days).forEach(function (k) {
      var d = state.days[k];
      function cons(bed, idx) { if (bed != null && bed <= now && now - bed < 20 * H && (!best || bed > best.bed)) best = { key: k, bed: bed, idx: idx }; }
      if (d.bed != null && d.wake == null) cons(d.bed, -1);
      (d.sleeps || []).forEach(function (x, i) { if (x.bed != null && x.wake == null) cons(x.bed, i); });
    });
    return best;
  }
  // anything stopped after less than 5 minutes was an accidental tap: it is removed instead of saved
  var MIN_KEEP = 5 * M;
  function stopAll(get, now) {
    var o = findOpen();
    if (o) {
      var d = get(o.key), pu = d.punches[o.pi];
      if (now - pu["in"] < MIN_KEEP) {
        d.punches.splice(o.pi, 1);
        d.breaks = d.breaks.filter(function (b) { return b.start < pu["in"]; });
        ui.dropped = true;
      } else {
        pu.out = now;
        if (o.bi >= 0) { if (now - d.breaks[o.bi].start < MIN_KEEP) { d.breaks.splice(o.bi, 1); ui.dropped = true; } else d.breaks[o.bi].end = now; }
      }
    }
    var n = findOpenNap();
    if (n) { var dn = get(n.key); if (now - dn.nap[n.j]["in"] < MIN_KEEP) { dn.nap.splice(n.j, 1); ui.dropped = true; } else dn.nap[n.j].out = now; }
    var a = findOpenAct();
    if (a) {
      var da = get(a.key), ac = da.acts[a.j];
      if (now - ac["in"] < MIN_KEEP && !ac.cont) {
        da.acts.splice(a.j, 1); ui.dropped = true;
        if (a.k === "commute" && da.leftHome === ac["in"]) da.leftHome = null;
      } else { ac.out = now; if (a.k === "commute") da.backHome = now; }
    }
    closeSide(get, now);
  }
  function doAction(name) {
    if (!state.ready) return;
    if (name === "napprev" || name === "napnext") { napNav(name === "napnext" ? 1 : -1); return; }
    if (name === "napend") { doAction("stop"); return; }
    if (name === "napnone") { toast("No other task is available"); return; }
    if (name === "napkin") {
      var ns1 = napStatus(dayKey(Date.now()), Date.now()), ns0 = nextStep(ns1);
      if (!ns1.unlocked) toast(state.practice ? "Practice: normally locked until meds are taken" : "Take your meds to unlock the napkin");
      if (!ns0) return; name = ns0;
    }
    if (name.indexOf("room:") === 0) {
      var ri = parseInt(name.slice(5), 10), adv = null;
      tx(function (get, now) {
        var dr = get(dayKey(now)); dr.rooms = dr.rooms || {};
        if (dr.rooms["r" + ri]) delete dr.rooms["r" + ri]; else dr.rooms["r" + ri] = true;
        var all = !!(dr.chk || {}).plants && ROOMS.every(function (x, q) { return dr.rooms["r" + q]; }), oa = findOpenAct();
        if (all && oa && oa.k === "house") { get(oa.key).acts[oa.j].out = now; adv = "house"; }
      }, "Room checked");
      if (adv) napAdvance(adv, "done");
      return;
    }
    if (name === "work") { openPlanner(); return; }
    if (name === "cafe") {
      var nc0 = napStatus(dayKey(Date.now()), Date.now());
      if (!nc0.cafeOpen && state.practice) toast("Practice: normally locked until " + CAFE_AT + " napkin boxes are ticked");
      else if (!nc0.cafeOpen) { var need = CAFE_AT - nc0.count; toast(need + " more napkin " + (need === 1 ? "box opens" : "boxes open") + " Cafecito"); return; }
      ui.sub = "cafe"; ui.sig = ""; renderTop(); return;
    }
    if (name === "meals" && (actTotals(state.days[dayKey(Date.now())], Date.now()).meals || 0) >= MEAL_LIM) { toast("Meal prep's " + fmtHM(MEAL_LIM) + " are used up today"); return; }
    var extype = null;
    if (name === "commute") { ui.sub = "commute"; ui.sig = ""; renderTop(); return; }
    var cmode = null;
    if (name.indexOf("commute:") === 0) { cmode = name.split(":")[1]; name = "commute"; ui.sub = null; }
    if (name === "cpause") {
      tx(function (get, now) { var oa = findOpenAct(); if (oa && oa.k === "commute") { var dp = get(oa.key); dp.acts[oa.j].out = now; dp.cpause = { m: dp.acts[oa.j].m || "drive", dest: dp.acts[oa.j].dest || null, since: now }; closeSide(get, now); } }, "Commute paused");
      return;
    }
    if (name === "lordside") {
      tx(function (get, now) {
        if (findOpenSide()) { closeSide(get, now); return; }
        var oa = findOpenAct(); if (!oa || oa.k !== "commute" || state.days[oa.key].acts[oa.j].m !== "train") return;
        get(dayKey(now)).acts.push({ k: "lord", side: true, "in": now, out: null });
      }, "Lord Time toggled");
      return;
    }
    if (name === "cresume") {
      tx(function (get, now) { var cp = findPausedCommute(now); if (!cp) return; delete get(cp.key).cpause; var nc = { k: "commute", m: cp.m, cont: true, "in": now, out: null }; if (cp.dest) nc.dest = cp.dest; get(dayKey(now)).acts.push(nc); }, "Commute resumed");
      return;
    }
    if (name === "cend") {
      tx(function (get, now) { var cp = findPausedCommute(now); if (!cp) return; var dc = get(cp.key); delete dc.cpause; dc.backHome = cp.since; }, "Commute ended");
      return;
    }
    if (name === "back") { ui.sub = null; ui.sig = ""; renderTop(); return; }
    if (name === "startedit") { openStartSheet(); return; }
    if (name.indexOf("chk-") === 0) {
      var ck = name.slice(4), adv2 = null, dcur = state.days[dayKey(Date.now())] || {};
      if ((ck === "create" || ck === "future") && !(dcur.chk || {})[ck] && (actTotals(dcur, Date.now())[ck] || 0) < 30 * M) { toast("Needs 30 minutes first"); return; }
      tx(function (get, now) {
        var dc = get(dayKey(now)); dc.chk = dc.chk || {};
        if (dc.chk[ck]) delete dc.chk[ck];
        else { dc.chk[ck] = true; var oa = findOpenAct(); if (oa && NAPBOXK[ck] && oa.k === NAPBOXK[ck]) { get(oa.key).acts[oa.j].out = now; adv2 = oa.k; }
          else if (oa && ck === "plants" && oa.k === "house" && ROOMS.every(function (x, q) { return (dc.rooms || {})["r" + q]; })) { get(oa.key).acts[oa.j].out = now; adv2 = "house"; } }
      }, "Check toggled");
      if (adv2 === "meals") toast("Meal prep done"); else if (adv2) napAdvance(adv2, "done");
      return;
    }
    if (name === "wo:more" || name === "wo:lit") {   // a grey weight adds a workout today; a lit one does too, or takes today's back if there is one
      var took = name === "wo:lit" && ((state.days[dayKey(Date.now())] || {}).wo || 0) > 0;
      tx(function (get, now) { var dw = get(dayKey(now)); if (!took) dw.wo = Math.min(5, (dw.wo || 0) + 1); else if (dw.wo > 1) dw.wo--; else delete dw.wo; }, took ? "Workout removed" : "Workout logged");
      toast(took ? "Today's workout removed" : "Workout logged for today");   // with all three lit already, nothing else would show it
      return;
    }
    if (name === "vit") {   // vitamins (the orange slice): yes/no only, not tier 1
      tx(function (get, now) { var dv = get(dayKey(now)); if (dv.vit) delete dv.vit; else dv.vit = true; }, "Vitamins toggled");
      return;
    }
    if (name === "med") {   // meds: one tap marks today taken, another undoes it
      tx(function (get, now) { var dv = get(dayKey(now)); if (dv.med) delete dv.med; else dv.med = true; }, "Meds toggled");
      return;
    }
    if (name.indexOf("water:") === 0) {
      var wn = parseInt(name.slice(6), 10);
      tx(function (get, now) { var dw = get(dayKey(now)); var cur = dw.water || 0; dw.water = cur === wn ? wn - 2 : wn; }, "Water changed");
      return;
    }
        var runBefore = getRun(Date.now()).mode, exOpen = name === "stop" && runBefore === "exercise" ? findOpenAct() : null;
    var label = { work: "Clock in", "break": "Break started", endbreak: "Break ended", clockout: "Clock out", stop: "Stopped " + (RUNNAME[runBefore] || "activity"), sleep: "Went to bed", awake: "Woke up" }[name] || ("Started " + (NAME[name] || name));
    tx(function (get, now) {
      var tk = dayKey(now);
      if (name === "work") { stopAll(get, now); get(tk).punches.push({ "in": now, out: null }); }
      else if (name === "break") { var o = findOpen(); if (o && o.bi < 0) get(o.key).breaks.push({ start: now, end: null }); }
      else if (name === "endbreak") { var o2 = findOpen(); if (o2 && o2.bi >= 0) { var d2 = get(o2.key); if (now - d2.breaks[o2.bi].start < MIN_KEEP) { d2.breaks.splice(o2.bi, 1); ui.dropped = true; } else d2.breaks[o2.bi].end = now; } }
      else if (name === "clockout" || name === "stop") stopAll(get, now);
      else if (name === "exercise" || name === "lord" || name === "peace" || name === "house" || name === "logistics" || name === "future" || name === "uplan" || name === "budget" || name === "meals" || name === "create" || name === "sched" || name === "commute") {
        stopAll(get, now);
        var d = get(tk), na = { k: name, "in": now, out: null }; if (name === "commute") { na.m = cmode || "drive"; } d.acts.push(na);
        if (name === "commute" && d.leftHome == null) d.leftHome = now;
      }
      else if (name === "sleep") {
        stopAll(get, now);
        var key = tk;
        if (new Date(now).getHours() >= 18) key = dayKey(now + 24 * H);   // a night's sleep counts on the day you wake; a daytime nap counts today
        var ds = get(key);
        if (ds.bed == null) { ds.bed = now; ds.wake = null; }
        else { ds.sleeps = ds.sleeps || []; ds.sleeps.push({ bed: now, wake: null }); }
      }
      else if (name === "awake") { var s = findSleeping(now); if (s) {
        var dw = get(s.key), tiny = now - s.bed < MIN_KEEP;
        if (tiny) ui.dropped = true;
        if (s.idx < 0) { if (tiny) { dw.bed = null; dw.wake = null; } else dw.wake = now; }
        else if (tiny) dw.sleeps.splice(s.idx, 1); else dw.sleeps[s.idx].wake = now;
      } }
    }, label);
    if (exOpen) {   // after Stop, ask for the measurement (skipped when the entry was under 5 minutes and removed)
      var ea = state.days[exOpen.key] && state.days[exOpen.key].acts[exOpen.j];
      if (ea && ea.k === "exercise" && ea.out != null && ea.x && ea.x !== "other") openMeasure(exOpen.key, exOpen.j);
    }
  }
  function openMeasure(key, j, err) {
    var a = state.days[key] && state.days[key].acts[j]; if (!a) return;
    ui.measure = { key: key, j: j };
    var v = a.v || {}, f = "";
    function num(id, label, val, step) { return '<div class="field"><label class="label" for="' + id + '">' + label + '</label><input type="number" inputmode="decimal" id="' + id + '" min="0" step="' + (step || 1) + '" value="' + (val == null ? "" : val) + '"></div>'; }
    if (a.x === "bike" || a.x === "run") f = num("mv-mi", "Miles", v.mi, 0.1);
    else if (a.x === "climb") f = num("mv-routes", "Routes", v.routes);
    else if (a.x === "swim") f = num("mv-yd", "Yards", v.yd, 25);
    else if (a.x === "yoga") f = '<div class="field"><label class="label" for="mv-lvl">Level</label><select id="mv-lvl" class="sel">' + YOGA.map(function (l) { return '<option value="' + l + '"' + (v.lvl === l ? " selected" : "") + '>' + l[0].toUpperCase() + l.slice(1) + '</option>'; }).join("") + '</select></div>';
    else if (a.x === "basic3") f = '<div class="pair" style="grid-template-columns:1fr 1fr 1fr">' + num("mv-pu", "Pushups", v.pu) + num("mv-pl", "Pullups", v.pl) + num("mv-sq", "Squats", v.sq) + '</div>';
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="' + EXNAME[a.x] + ' result"><h2>' + EXNAME[a.x] + ' · ' + fmtHM(a.out - a["in"]) + '</h2>' + f +
      '<div class="err" id="sheet-err">' + (err || "") + '</div>' +
      '<div class="sheet-actions"><button class="btn primary grow" data-act="ex-save">Save</button><button class="btn" data-act="ex-skip">Skip</button></div></div></div>';
    var first = $("sheet-root").querySelector("input,select"); if (first && first.tagName === "INPUT") first.focus();
  }
  function saveMeasure() {
    var m = ui.measure; if (!m) return;
    function n(id) { var el = $(id); if (!el || el.value === "") return null; var x = parseFloat(el.value); return isNaN(x) || x < 0 ? null : x; }
    var a = state.days[m.key] && state.days[m.key].acts[m.j], v = {};
    if (!a) { $("sheet-root").innerHTML = ""; return; }
    if (a.x === "bike" || a.x === "run") v.mi = n("mv-mi");
    else if (a.x === "climb") v.routes = n("mv-routes");
    else if (a.x === "swim") v.yd = n("mv-yd");
    else if (a.x === "yoga") v.lvl = $("mv-lvl").value;
    else if (a.x === "basic3") { v.pu = n("mv-pu"); v.pl = n("mv-pl"); v.sq = n("mv-sq"); }
    Object.keys(v).forEach(function (k) { if (v[k] == null) delete v[k]; });
    $("sheet-root").innerHTML = ""; ui.measure = null;
    tx(function (get) { get(m.key).acts[m.j].v = v; }, "Logged " + EXNAME[a.x]);
  }
  /* ---------- change the clock-in time of the shift in progress ---------- */
  function startTarget() {
    var run = getRun(Date.now());
    if (run.mode === "commute") {
      var a = findOpenAct();
      if (a && a.k === "commute") return { kind: "commute", key: a.key, j: a.j, cur: state.days[a.key].acts[a.j]["in"] };
      return null;
    }
    if (napIndex(run.mode) >= 0 || run.mode === "meals") { var an = findOpenAct(); if (an && an.k === run.mode) return { kind: "act", key: an.key, j: an.j, cur: state.days[an.key].acts[an.j]["in"] }; return null; }
    var o = findOpen();
    return o ? { kind: "work", key: o.key, pi: o.pi, cur: state.days[o.key].punches[o.pi]["in"] } : null;
  }
  function openStartSheet(err) {
    var tg = startTarget(); if (!tg) return;
    var isC = tg.kind === "commute", isA = tg.kind === "act", keepVal = $("cs-in") ? $("cs-in").value : "";
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="' + (isC ? "Change commute start time" : isA ? "Change start time" : "Change clock-in time") + '"><h2>' + (isC ? "Change commute start" : isA ? "Change start time" : "Change clock-in time") + '</h2>' +
      '<div class="note">' + (isC ? "Commute started at " : isA ? "Started at " : "Currently clocked in at ") + fmtTime(tg.cur) + '. Pick the time you really ' + (isC ? "left" : "started") + '.</div>' +
      '<div class="field"><label class="label" for="cs-in">' + (isC ? "Left at" : isA ? "Started at" : "Clocked in at") + '</label><input type="datetime-local" id="cs-in" value="' + (keepVal || toLocalInput(tg.cur)) + '"></div>' +
      '<div class="sheet-actions"><button class="btn" data-cs-adj="-5">−5 min</button><button class="btn" data-cs-adj="-15">−15 min</button><button class="btn" data-cs-adj="-30">−30 min</button><button class="btn" data-cs-adj="-60">−1 hr</button></div>' +
      '<div class="err" id="sheet-err">' + (err || "") + '</div>' +
      '<div class="sheet-actions"><button class="btn primary grow" data-act="cs-save">Save new start</button><button class="btn" data-act="cancel">Cancel</button></div></div></div>';
  }
  function saveStart() {
    var tg = startTarget(), v = fromLocalInput($("cs-in").value), now = Date.now();
    if (!tg) { $("sheet-root").innerHTML = ""; return; }
    var day = state.days[tg.key], oldIn = tg.cur, err = "";
    if (Math.floor(v / M) === Math.floor(oldIn / M)) v = oldIn;   // the box shows whole minutes: the same minute means it wasn't changed
    if (isNaN(v)) err = "Pick a date and time.";
    else if (v > now) err = "The start can't be in the future.";
    else if (now - v > 20 * H) err = "That's more than 20 hours ago. Use Add or fix a day for older entries.";
    else {
      (day.punches || []).forEach(function (p, i) { if (!(tg.kind === "work" && i === tg.pi) && p.out != null && p.out > v && p["in"] < now) err = "That overlaps an earlier work punch (" + fmtTime(p["in"]) + " to " + fmtTime(p.out) + ")."; });
      (day.acts || []).forEach(function (p, i) { if (!((tg.kind === "commute" || tg.kind === "act") && i === tg.j) && p.out != null && p.out > v && p["in"] < now) err = "That overlaps an earlier activity (" + fmtTime(p["in"]) + " to " + fmtTime(p.out) + ")."; });
      if (tg.kind === "work") (day.breaks || []).forEach(function (b) { if (b.start >= oldIn && b.start < v) err = "A break started at " + fmtTime(b.start) + ", before that time."; });
    }
    if (err) { openStartSheet(err); return; }
    $("sheet-root").innerHTML = "";
    if (v === oldIn) return;
    if (tg.kind === "commute") {
      tx(function (get) { var d = get(tg.key); d.acts[tg.j]["in"] = v; if (d.leftHome === oldIn) d.leftHome = v; }, "Changed commute start");
      toast("Commute start moved to " + fmtTime(v) + ".");
    } else if (tg.kind === "act") {
      tx(function (get) { get(tg.key).acts[tg.j]["in"] = v; }, "Changed start time");
      toast("Start moved to " + fmtTime(v) + ".");
    } else {
      tx(function (get) { var d = get(tg.key); d.punches[tg.pi]["in"] = v; }, "Changed start time");
      toast("Clock-in moved to " + fmtTime(v) + ".");
    }
  }
  function undoLast() {
    var u = ui.undo.pop(); if (!u) return;
    Object.keys(u.prev).forEach(function (k) { if (u.prev[k]) state.days[k] = u.prev[k]; else delete state.days[k]; });
    ui.sig = "";
    renderAll();
    // LV fix (milestone 4): a day that had no record before is written as an empty one (deleted), since
    // writeDay(key, null) throws in napSync (CODEMAP quirk 8) and the undo said "Could not save"
    Object.keys(u.prev).forEach(function (k) { writeDay(k, u.prev[k] || { date: k }); });
    toast("Undid: " + u.label);
  }
  function renderUndo() {
    var u = ui.undo[ui.undo.length - 1], row = $("undo-row");
    if (!u) { row.hidden = true; return; }
    row.hidden = false; $("undo-label").textContent = u.label;
  }
  /* ---------- dial ---------- */
  var C = 170, R_IN0 = 58, R_IN1 = 114, R_OUT0 = 122, R_OUT1 = 150;
  var COL = { work: "var(--in)", "break": "var(--brk)", nap: "var(--nap)", napkin: "var(--nap)", commute: "var(--com)", sleep: "var(--slp)", exercise: "var(--move)", lord: "var(--lord)", cafe: "var(--lord)", peace: "var(--peace)", house: "var(--hse)", logistics: "var(--nap)", future: "var(--nap)", uplan: "var(--nap)", budget: "var(--nap)", meals: "var(--nap)", create: "var(--peace)", sched: "var(--nap)", out: "var(--outbg)" };
  var ROOMS = ["Bedroom Check", "Kitchen Check", "Bathroom / Hall Check", "Living Room Check", "Boystown Check", "Car Check", "Balcony Check", "Garage Check"];
  var LOGI = [["sched", "Schedule"], ["budget", "Budget"], ["meals", "Meal prep"], ["logistics", "Logistics"]];
  var NAPBOX = LOGI.concat([["create", "Create"], ["future", "Future"]]);
  // Meal prep is still a napkin box (one of the 15) but not in this list: both wheels time it with their own button (Dec 31 2026)
  var MEAL_LIM = 3 * 3600000;   // at most 3 h a day (Jensen, Dec 31 2026)
  // the napkin task list, in order. lim = most time per day (null = no limit); min = time needed before it can be ticked off
  var NAPT = [
    { k: "house", n: "House check", s: "House", lim: 3 * 3600000 },   // 3 h since Dec 12 2026 (was 1 h; Jensen, both wheels)
    { k: "uplan", n: "Schedule", s: "Schedule", lim: 0.5 * 3600000, box: "sched", hint: "plan the week" },
    { k: "budget", n: "Budget", s: "Budget", lim: 0.5 * 3600000, box: "budget" },
    { k: "logistics", n: "Logistics", s: "Logistics", lim: 2 * 3600000, box: "logistics" },
    { k: "create", n: "Create", s: "Create", lim: null, min: 30 * 60000 },
    { k: "future", n: "Future", s: "Future", lim: 2 * 3600000, min: 30 * 60000 }
  ];
  var NAPBOXK = { sched: "uplan", budget: "budget", meals: "meals", logistics: "logistics", create: "create", future: "future" };
  // Haley's three tiers (Dec 31 2026): meds unlock the napkin; any CAFE_AT napkin boxes unlock Cafecito (Plan Time, Lord Time), which unlocks nothing
  var CAFE_AT = 5;
  var NAP_ITEMS = ["Meds"].concat(["Water plants"], ROOMS, LOGI.map(function (x) { return x[1]; }), ["Create (ticked after 30 min)", "Future (ticked after 30 min)"]);
  var NAP_T1 = 1, NAP_N = NAP_ITEMS.length, NAP_TOT = NAP_N - NAP_T1, CAP2H = 2 * H;   // Level counts the 15 tier-2 boxes, as Napkin Log Q does
  // exercise types: what is asked after you stop (miles, routes, a level, a distance, or three counts)
  var EXTYPES = [["bike", "Bike"], ["climb", "Climb"], ["yoga", "Yoga"], ["run", "Run"], ["swim", "Swim"], ["basic3", "Basic 3"], ["other", "Other"]];
  var EXNAME = {}; EXTYPES.forEach(function (x) { EXNAME[x[0]] = x[1]; });
  var YOGA = ["genesis", "nexus", "apex"];
  function exLabel(a) {   // one short phrase for what an exercise entry measured
    var v = a.v || {}, n = EXNAME[a.x] || "Exercise";
    if (a.x === "bike" || a.x === "run") return n + (v.mi ? " " + v.mi + " mi" : "");
    if (a.x === "climb") return n + (v.routes ? " " + v.routes + " routes" : "");
    if (a.x === "yoga") return n + (v.lvl ? " " + v.lvl : "");
    if (a.x === "swim") return n + (v.yd ? " " + v.yd + " yd" : "");
    if (a.x === "basic3") return n + (v.pu != null || v.pl != null || v.sq != null ? " " + (v.pu || 0) + "/" + (v.pl || 0) + "/" + (v.sq || 0) : "");
    return n;
  }
  var NAME = { work: "Work", "break": "Break", nap: "Napkin", commute: "Commute", sleep: "Sleep", exercise: "Exercise", lord: "Lord Time", peace: "Peace Time", house: "House Check", logistics: "Logistics", future: "Future", uplan: "Schedule", budget: "Budget", meals: "Meal prep", create: "Create", sched: "Plan Time" };
  var RUNNAME = { work: "Working", "break": "On break", nap: "Napkin time", commute: "Commuting", cpause: "Commute paused", sleep: "Asleep", exercise: "Exercising", lord: "Lord Time", peace: "Peace Time", house: "House check", logistics: "Logistics", future: "Future", uplan: "Schedule", budget: "Budget", meals: "Meal prep", create: "Create", sched: "Plan Time" };
  var CHECKS = [["logistics", "Logistics"], ["meal", "Meal\nprep"], ["life", "Life\nimprove"]];
  function pt(r, deg) { var a = (deg - 90) * Math.PI / 180; return (C + r * Math.cos(a)).toFixed(2) + "," + (C + r * Math.sin(a)).toFixed(2); }
  function arc(r0, r1, a0, a1) {
    if (a1 - a0 >= 360) a1 = a0 + 359.9;
    var lg = (a1 - a0) > 180 ? 1 : 0;
    return "M" + pt(r1, a0) + " A" + r1 + " " + r1 + " 0 " + lg + " 1 " + pt(r1, a1) + " L" + pt(r0, a1) + " A" + r0 + " " + r0 + " 0 " + lg + " 0 " + pt(r0, a0) + " Z";
  }
  function seg(doName, label, color, a0, a1, aria, ink, small) {
    var g = 0.9, mid = (a0 + a1) / 2, p = pt((R_IN0 + R_IN1) / 2, mid).split(",");
    var big = a1 - a0 > 100 && !small;
    return '<g class="seg" data-do="' + doName + '" tabindex="0" role="button" aria-label="' + (aria || label.replace("\n", " ")) + '"><path d="' + arc(R_IN0, R_IN1, a0 + g, a1 - g) + '" style="fill:' + color + '"/>' +
      '<text text-anchor="middle" dominant-baseline="central" class="seg-t' + (big ? " big" : "") + (ink === "out" ? " ink-out" : ink ? " ink" : "") + '">' + label.split("\n").map(function (ln, i, arr) { return '<tspan x="' + p[0] + '" y="' + (+p[1] + (i - (arr.length - 1) / 2) * 12) + '">' + ln + '</tspan>'; }).join("") + '</text></g>';
  }
  function exList(d) { var l = ((d && d.acts) || []).filter(function (x) { return x.k === "exercise" && x.out != null && x.x; }).map(exLabel); return l.length ? " (" + l.join(", ") + ")" : ""; }
  function exNow() { var a = findOpenAct(); return a && a.k === "exercise" && state.days[a.key].acts[a.j].x ? EXNAME[state.days[a.key].acts[a.j].x] : "Exercise"; }
  function findPausedCommute(now) {
    var best = null;
    Object.keys(state.days).forEach(function (k) { var c = state.days[k].cpause; if (c && c.since <= now && now - c.since < 20 * H && (!best || c.since > best.since)) best = { key: k, m: c.m, dest: c.dest, since: c.since }; });
    return best;
  }
  function getRun(now) {
    var sl = findSleeping(now); if (sl) return { mode: "sleep", start: sl.bed };
    var o = findOpen();
    if (o) { var d = state.days[o.key]; return o.bi >= 0 ? { mode: "break", start: d.breaks[o.bi].start } : { mode: "work", start: d.punches[o.pi]["in"] }; }
    var n = findOpenNap(); if (n) return { mode: "nap", start: state.days[n.key].nap[n.j]["in"] };
    var a = findOpenAct(); if (a) return { mode: a.k, start: state.days[a.key].acts[a.j]["in"] };
    var ks = [dayKey(now - 24 * H), dayKey(now)];
    for (var q = 0; q < ks.length; q++) {
      var iv = shiftOf(state.days[ks[q]]); if (!iv) continue;
      if (now >= iv.a && now < iv.b) return { mode: "work", start: iv.a, end: iv.b };
      if ((now >= iv.a - COMMUTE_MIN * M && now < iv.a) || (now >= iv.b && now < iv.b + COMMUTE_MIN * M)) return { mode: "commute", start: now >= iv.b ? iv.b : iv.a - COMMUTE_MIN * M };
    }
    return { mode: "idle", start: 0 };
  }
  // napkin: which of the 9 items are done for a given day
  function napStatus(key, now) {
    var d = state.days[key] || {}, chk = d.chk || {}, ex = actTotals(d, now);
    // Cafecito lights: any Plan Time / any Lord Time in the last 7 days
    var base = keyToDate(key), plan7 = false, lord7 = false;
    for (var i = 0; i < 7; i++) {
      var x = new Date(base); x.setDate(base.getDate() - i);
      ((state.days[dayKey(x.getTime())] || {}).acts || []).forEach(function (a) { if (a.k === "sched") plan7 = true; else if (a.k === "lord") lord7 = true; });
    }
    var rm = d.rooms || {}, done = [
      !!d.med   // meds taken today (the pill in the top-left corner; Daily G)
    ];
    done.push(!!chk.plants);   // watering the plants is the first box after tier 1 (shared with the other wheel)
    for (var ri = 0; ri < ROOMS.length; ri++) done.push(!!rm["r" + ri]);
    LOGI.forEach(function (x) { done.push(!!chk[x[0]]); });
    done.push(!!chk.create);
    done.push(!!chk.future);
    var tasks = NAPT.map(function (t) {
      var dn = t.k === "house" ? (!!chk.plants && ROOMS.every(function (x, q) { return rm["r" + q]; })) : !!chk[t.box || t.k], used = ex[t.k] || 0;
      return { k: t.k, n: t.n, lim: t.lim, used: used, left: t.lim == null ? null : Math.max(0, t.lim - used), done: dn, avail: !dn && (t.lim == null || used < t.lim) };
    });
    // Create and Future open once 10 of the 13 earlier tier-2 boxes are ticked, or once every earlier task that is still unfinished has run out of time
    var t2done = 0; for (var q2 = NAP_T1; q2 < NAP_N - 2; q2++) if (done[q2]) t2done++;
    var finalOpen = t2done >= 10 || tasks.slice(0, 4).every(function (t) { return !t.avail; });
    tasks.forEach(function (t) { if (t.k === "create" || t.k === "future") { t.locked = !finalOpen; if (!finalOpen) t.avail = false; } });
    var t1left = []; for (var q = 0; q < NAP_T1; q++) if (!done[q]) t1left.push(NAP_ITEMS[q]);
    var count = done.slice(NAP_T1).filter(Boolean).length;
    return { finalOpen: finalOpen, t2done: t2done, done: done, count: count, cafeOpen: count >= CAFE_AT, plan7: plan7, lord7: lord7, mealsLit: !!chk.meals || ex.meals >= 5 * M, unlocked: t1left.length === 0, houseMs: ex.house, logMs: ex.logistics, tasks: tasks };
  }
  // the napkin list runs in order; ticked tasks and tasks that used up their time are skipped
  function nextStep(st) {
    if (!st.unlocked && !state.practice) return null;
    for (var i = 0; i < st.tasks.length; i++) if (st.tasks[i].avail) return st.tasks[i].k;
    return null;
  }
  function napIndex(k) { for (var i = 0; i < NAPT.length; i++) if (NAPT[i].k === k) return i; return -1; }
  function napNav(dir) {
    var now = Date.now(), run = getRun(now), idx = napIndex(run.mode); if (idx < 0) return;
    var st = napStatus(dayKey(now), now), j = idx + dir;
    while (j >= 0 && j < NAPT.length && !st.tasks[j].avail) j += dir;
    if (j < 0 || j >= NAPT.length) { toast(dir > 0 ? "No later task available" : "No earlier task available"); return; }
    doAction(NAPT[j].k);
  }
  function napAdvance(fromK, why) {
    var now = Date.now(), st = napStatus(dayKey(now), now), idx = napIndex(fromK), j = -1, i;
    for (i = idx + 1; i < NAPT.length && j < 0; i++) if (st.tasks[i].avail) j = i;
    for (i = 0; i < idx && j < 0; i++) if (st.tasks[i].avail) j = i;
    if (j >= 0) { doAction(NAPT[j].k); toast(NAPT[idx].n + " " + why + ". Next: " + NAPT[j].n); }
    else toast(NAPT[idx].n + " " + why + ". Nothing left on the list.");
  }
  function napSubText(i, now) {
    var t = napStatus(dayKey(now), now).tasks[i], d = NAPT[i], txt = t.lim == null ? "no limit" : fmtHM(t.left) + " left";
    if (d.min && !t.done) txt += t.used < d.min ? " · tick after 30 min" : " · ready to tick";
    return txt;
  }
  function napWedges(mode, st) {
    var i = napIndex(mode), T = st.tasks, pj = -1, nj = -1, q, col = COL[mode], off = "var(--surface-2)";
    for (q = i - 1; q >= 0 && pj < 0; q--) if (T[q].avail) pj = q;
    for (q = i + 1; q < T.length && nj < 0; q++) if (T[q].avail) nj = q;
    return seg("napend", "End\nnapkin", off, -45, 45, "End napkin", true, true) +
      (nj >= 0 ? seg("napnext", "Next \u203A\n" + NAPT[nj].s, col, 45, 135, "Next task: " + NAPT[nj].n, false, true) : seg("napnone", "Next\n\u2013", off, 45, 135, "No later task", true, true)) +
      seg("startedit", "Start\ntime", off, 135, 225, "Change start time", true, true) +
      (pj >= 0 ? seg("napprev", "\u2039 Prev\n" + NAPT[pj].s, col, 225, 315, "Previous task: " + NAPT[pj].n, false, true) : seg("napnone", "Prev\n\u2013", off, 225, 315, "No earlier task", true, true));
  }
  function nextNapItem(st) {
    for (var i = 0; i < NAP_N; i++) if (!st.done[i]) return NAP_ITEMS[i];
    return null;
  }
  function ico(kind, cx, cy, fg, bg, scale, rot) {
    var g = '<g transform="translate(' + cx.toFixed(1) + ' ' + cy.toFixed(1) + ') scale(' + (scale || .74) + ')" style="pointer-events:none">';
    if (kind === "spid") g += '<g fill="none" stroke="' + fg + '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3,-1 Q8,-8 12,-5 M3.6,1 Q10,-1 13,3 M3.4,3.4 Q9,4 12,10 M2.4,5.4 Q6,8 6.5,13 M-3,-1 Q-8,-8 -12,-5 M-3.6,1 Q-10,-1 -13,3 M-3.4,3.4 Q-9,4 -12,10 M-2.4,5.4 Q-6,8 -6.5,13"/></g><g fill="' + fg + '"><ellipse cx="0" cy="3" rx="4.3" ry="5.4"/><circle cx="0" cy="-3.6" r="3"/></g><g fill="' + bg + '"><circle cx="-1.2" cy="-4.2" r=".7"/><circle cx="1.2" cy="-4.2" r=".7"/></g>';
    else if (kind === "weight") g += '<g transform="rotate(-20)"><g fill="' + fg + '"><rect x="-5" y="-1.7" width="10" height="3.4"/><path d="M-10.2,-6.4 H-5.8 Q-3.6,-6.4 -3.6,-4.2 L-3.8,4.3 Q-3.9,6.4 -6,6.4 H-10.2 Q-12.3,6.4 -12.4,4.3 L-12.4,-4.2 Q-12.4,-6.4 -10.2,-6.4 Z"/><path d="M10.2,-6.4 H5.8 Q3.6,-6.4 3.6,-4.2 L3.8,4.3 Q3.9,6.4 6,6.4 H10.2 Q12.3,6.4 12.4,4.3 L12.4,-4.2 Q12.4,-6.4 10.2,-6.4 Z"/></g><path d="M-3.1,-1.7 V1.7 M3.1,-1.7 V1.7" stroke="' + bg + '" stroke-width=".9"/></g>';
    else if (kind === "dump") g += '<g fill="' + fg + '"><rect x="-5.8" y="6.5" width="3.4" height="7.6" rx="1.7"/><rect x="2.4" y="6.5" width="3.4" height="7.6" rx="1.7"/><ellipse cx="-12" cy="0.5" rx="1.8" ry="3.8" transform="rotate(20 -12 0.5)"/><ellipse cx="12" cy="0.5" rx="1.8" ry="3.8" transform="rotate(-20 12 0.5)"/><ellipse cx="0" cy="0" rx="11.2" ry="9.6"/><circle cx="-5" cy="-9" r="3.6"/><circle cx="0" cy="-10.6" r="3.9"/><circle cx="5" cy="-9" r="3.6"/></g><g fill="' + bg + '"><circle cx="-2.7" cy="-1.2" r="0.95"/><circle cx="2.7" cy="-1.2" r="0.95"/></g><path d="M-2.3,1.8 Q0,4 2.3,1.8" fill="none" stroke="' + bg + '" stroke-width="1" stroke-linecap="round"/>';
    else if (kind === "sheep") g += '<g fill="' + fg + '"><circle cx="-6" cy="3" r="5"/><circle cx="-1" cy="-2" r="6.5"/><circle cx="6" cy="1" r="5.5"/><rect x="-6" y="3" width="12" height="5.5"/><circle cx="-6" cy="3.5" r="5"/><circle cx="6.5" cy="3.5" r="5"/></g>';
    else if (kind === "sprout") g += '<g transform="translate(-1.5,1) scale(.8)"><g fill="none" stroke="' + fg + '" stroke-width="3" stroke-linecap="round"><path d="M-2,12 C-2,6 0,1 4,-3"/><path d="M-9,12.5 L5,12.5"/></g><path fill="' + fg + '" d="M4,-3 C0,-10 7,-14 12,-12 C12,-6 9,-2 4,-3 Z"/></g>';
    else if (kind === "star") g += '<path fill="' + fg + '" d="M0,-13 L2.8,-2.8 L13,0 L2.8,2.8 L0,13 L-2.8,2.8 L-13,0 L-2.8,-2.8 Z"/>';
    else if (kind === "wrench") g += '<g transform="rotate(' + (rot == null ? 45 : rot) + ')"><g fill="' + fg + '"><circle cx="0" cy="10" r="5.6"/><path d="M-2.4,8 L-2.5,-4 L2.5,-4 L2.4,8 Z"/><path transform="rotate(-10 0 -1)" d="M-2.5,1 L-2.5,-2 C-2.5,-3.6 -5.6,-4 -5.6,-7.4 C-5.6,-11.4 -4.2,-14.2 -3.2,-15 L-2.1,-15 L-2.1,-9.8 L2.1,-9.8 L2.1,-15 L3.2,-15 C4.2,-14.2 5.6,-11.4 5.6,-7.4 C5.6,-4 2.5,-3.6 2.5,-2 L2.5,1 Z"/></g>' +
      '<path fill="' + bg + '" d="M0,7.2 L2.4,8.6 L2.4,11.4 L0,12.8 L-2.4,11.4 L-2.4,8.6 Z"/>' +
      '<path d="M0,-2.5 L0,1.5" stroke="' + bg + '" stroke-width="1.2" stroke-linecap="round" fill="none"/></g>';
    else if (kind === "cal") g += '<g fill="' + fg + '"><rect x="-12" y="-4" width="9.4" height="17" rx="3.6"/><rect x="2.6" y="-4" width="9.4" height="17" rx="3.6"/><rect x="-10.6" y="-11.5" width="6.6" height="8" rx="2"/><rect x="4" y="-11.5" width="6.6" height="8" rx="2"/><rect x="-4.5" y="-1.5" width="9" height="5.5" rx="1.5"/></g><g fill="' + bg + '"><circle cx="-7.3" cy="8.4" r="2.9"/><circle cx="7.3" cy="8.4" r="2.9"/></g>';
    else if (kind === "bean") g += '<g transform="rotate(35)"><ellipse cx="0" cy="0" rx="8.6" ry="12.4" fill="' + fg + '"/><path d="M0,-12.4 C-5,-5 5,5 0,12.4" fill="none" stroke="' + bg + '" stroke-width="2.4" stroke-linecap="round"/></g>';
    else if (kind === "orange") g += '<g transform="rotate(' + (rot || 0) + ')"><path d="M-12,-3 A12,12 0 0 0 12,-3 Z" fill="' + fg + '"/><path d="M-8.6,-3 A8.6,8.6 0 0 0 8.6,-3 Z" fill="' + bg + '" opacity=".45"/><path d="M0,-3 L0,5.6 M0,-3 L-6.1,3.1 M0,-3 L6.1,3.1" stroke="' + fg + '" stroke-width="1.5" stroke-linecap="round" fill="none"/></g>';
    else if (kind === "pill") g += '<g transform="rotate(' + (rot == null ? -45 : rot) + ')"><rect x="-6.2" y="-13" width="12.4" height="26" rx="6.2" fill="' + fg + '"/><path d="M-6.2,0 L6.2,0" stroke="' + bg + '" stroke-width="2" fill="none"/><path d="M-2.6,-9.6 L-2.6,-4" stroke="' + bg + '" stroke-width="1.6" stroke-linecap="round" fill="none" opacity=".7"/></g>';
    else if (kind === "bolt") g += '<path fill="' + fg + '" d="M4,-12 L-7,2 L-1,2 L-4,12 L8,-3 L2,-3 Z"/>';
    else if (kind === "book") g += '<path fill="' + fg + '" d="M-12,-7 L-1.5,-5 L-1.5,9 L-12,7 Z M12,-7 L1.5,-5 L1.5,9 L12,7 Z"/>';
    else g += '<path fill="' + fg + '" d="M0,-12 C8,-10 13,-3 12,3 C11,9 5,12 0,8 C-5,12 -11,9 -12,3 C-13,-3 -8,-10 0,-12 Z"/><path d="M0,-8 L0,12 M14,-4 L5,-2 M14,2 L5,3.5 M12,10 L5,6.5 M-14,-4 L-5,-2 M-14,2 L-5,3.5 M-12,10 L-5,6.5" fill="none" stroke="' + bg + '" stroke-width="1.8" stroke-linecap="round"/>';
    return g + '</g>';
  }
  var NAP_ICON = ["pill"];   // tier 1 shows as the pill in the corner, not on the ring
  function napW(j) { return j < NAP_T1 + 1 + ROOMS.length ? 1 : j >= NAP_N - 2 ? 2.2 : 1.3; }
  // tier 1 (items 0-3) is mustard with an icon; tier 2 is blue, ending in the north star
  function napPips(a0, span, st, gapDeg, which) {
    var idx = [], out = "", wt = 0;
    for (var k = 0; k < NAP_N; k++) if ((which === "t1") === (k < NAP_T1)) { idx.push(k); wt += napW(k); }
    var x0 = a0;
    idx.forEach(function (j) {
      var t1 = j < NAP_T1, on = st.done[j], w = span * napW(j) / wt, x1 = x0 + w - gapDeg;
      out += '<path d="' + arc(R_OUT0, R_OUT1, x0, x1) + '" style="fill:' + (on ? (t1 ? "var(--tier1)" : "var(--nap)") : "var(--surface-2)") + '"/>';
      var kind = t1 ? NAP_ICON[j] : j === NAP_N - 1 ? "star" : j === NAP_N - 2 ? "sprout" : null;
      if (kind) { var c = pt((R_OUT0 + R_OUT1) / 2, (x0 + x1) / 2).split(","); out += ico(kind, +c[0], +c[1], on ? "var(--seg-ink)" : "var(--ink-2)", on ? (t1 ? "var(--tier1)" : "var(--nap)") : "var(--surface-2)"); }
      x0 += w;
    });
    return out;
  }
  function ratingColor(r) { return r === "good" ? "var(--slp)" : "var(--wine)"; }   // deep purple in range, red wine below it
  // her workouts in the last 7 days, today included (Jensen, Jan 2 2027): the goal is 3 a week, about every other day, no clock
  // times. Kept up, all 3 weights stay lit; on the morning of a workout day the one from a week ago drops off (2 lit), and each
  // one missed takes another (1 lit on Wednesday after a missed Monday).
  var WO_GOAL = 3;
  function recentWorkouts(now) {
    var n = 0, d = keyToDate(dayKey(now));
    for (var i = 0; i < 7; i++) { n += (state.days[dayKey(d.getTime())] || {}).wo || 0; d.setDate(d.getDate() - 1); }
    return n;
  }
  function dialSig(now, t) {
    var run = getRun(now), tk = dayKey(now), td = state.days[tk] || {}, st = napStatus(tk, now), ex = actTotals(td, now);
    return [run.mode, run.start, ui.sub || "", td.water || 0, st.done.map(function (x) { return x ? 1 : 0; }).join("") + (st.unlocked ? "u" : "l") + (st.houseMs >= CAP2H ? "c" : "") + (st.logMs >= CAP2H ? "g" : "") + (st.plan7 ? "p" : "") + (st.lord7 ? "r" : "") + (st.mealsLit ? "m" : ""), recentWorkouts(now), Math.floor(weekWorked(now) / M), Math.floor(t.worked / M), Math.floor(ex.house / M), Math.floor((ex[run.mode] || 0) / 30000), Math.round(overtimeInfo(now).total / (6 * M)), Math.round((productiveAvg(now) || 0) * 100), findOpenSide() ? 1 : 0, state.config.otWeek, state.config.otYellow, state.config.otRed, state.config.sleepGood, state.config.goal, state.config.cap, state.ready].join("|");
  }
  function renderDial(now, t) {
    var run = getRun(now), s = "", mode = run.mode, tk = dayKey(now), td = state.days[tk] || {};
    var goal = state.config.goal * H, cap = state.config.cap * H, st = napStatus(tk, now), sub = mode === "idle" && !!ui.sub;
    if (mode !== "idle") ui.sub = null;
    // inner ring: buttons for this state
    if (!state.ready) { s += '<path d="' + arc(R_IN0, R_IN1, 0, 360) + '" style="fill:var(--surface-2)"/>'; }
    else if (sub) {
      if (ui.sub === "cafe") {
        s += seg("sched", "Plan Time", COL.sched, -90, 90, "Start Plan Time", false, true) + seg("lord", "Lord Time", COL.lord, 90, 270, "Start Lord Time", false, true);
      } else
      s += seg("commute:bike", "Bike\n13 mi", COL.exercise, 0, 90, "Start commute by bike, 13 miles", false, true) + seg("commute:train", "Bike +\ntrain\n5 mi", COL.commute, 90, 180, "Start commute by bike and train, 5 miles", false, true) +
        seg("commute:drive", "Drive", COL.commute, 180, 270, "Start commute by driving", false, true) +
        seg("back", "Back", "var(--surface-2)", 270, 360, "Back to main menu", true, true);
    } else if (mode === "idle") {
      var items = [["work", "Work"], ["napkin", "Napkin"], ["meals", "Meal prep"], ["cafe", "Cafecito"]];   // each lines up with its part of the outer ring
      var stp = 360 / items.length;
      var nstep = nextStep(st);
      items.forEach(function (it, i) {
        var lbl = it[1], aria = "Start " + it[1].replace("\n", " ");
        if (it[0] === "napkin") { aria = nstep ? "Napkin: next is " + NAME[nstep] : st.unlocked ? "Napkin complete" : "Napkin locked until meds are taken"; if (st.unlocked && !nstep) lbl = st.count === NAP_TOT ? "Napkin\n✓ done" : st.tasks.every(function (t) { return t.done; }) ? "Napkin\nmeals left" : "Napkin\nno time left"; }
        if (it[0] === "cafe") { aria = st.cafeOpen ? "Open Cafecito: Plan Time and Lord Time" : "Cafecito locked until " + CAFE_AT + " napkin boxes are ticked, " + st.count + " so far"; if (!st.cafeOpen) lbl = "Cafecito\n" + st.count + " of " + CAFE_AT; }
        var sg = seg(it[0], lbl, COL[it[0]], i * stp, i * stp + stp, aria);
        s += (it[0] === "napkin" && !st.unlocked) || (it[0] === "cafe" && !st.cafeOpen) ? sg.replace('<g class="seg"', '<g class="seg locked"') : sg;
      });
    } else if (mode === "work" || mode === "commute") {
      s += seg("work", "Shifts", "var(--surface-2)", 0, 360, "Open my shifts", true);
    } else if (mode === "sleep") {
      // the whole circle is the Awake button (drawn with the center, below)
    } else if (napIndex(mode) >= 0) {
      s += napWedges(mode, st);
    } else if (mode === "meals") {
      s += seg("stop", "Stop\nMeal prep", COL.meals, 270, 450, "Stop Meal prep", false, true) + seg("startedit", "Change\nstart", "var(--surface-2)", 90, 270, "Change start time", true, true);
    } else {
      s += seg("stop", "Stop\n" + (mode === "exercise" ? exNow() : NAME[mode]), COL[mode], 0, 360, "Stop " + (mode === "exercise" ? exNow() : NAME[mode]));
    }
    // outer ring: status
    var trk = "var(--surface-2)";
    if (!state.ready) { s += '<path d="' + arc(R_OUT0, R_OUT1, 0, 360) + '" style="fill:' + trk + '"/>'; }
    else if (mode === "idle") {
      var ww = weekWorked(now), f = Math.min(1, ww / (WK_MAX * H));   // the work bar is the last 7 days on a 0 to 50 hour scale, with lines at 30 and 40 hours
      s += '<path d="' + arc(R_OUT0, R_OUT1, 3, 87) + '" style="fill:' + trk + '"/>';
      if (f > 0) s += '<path d="' + arc(R_OUT0, R_OUT1, 3, 3 + 84 * f) + '" style="fill:' + weekColor(ww) + '"/>';
      [WK_LO, WK_HI].forEach(function (hh) { var wa = 3 + 84 * hh / WK_MAX, w1 = pt(R_OUT0 - 2, wa).split(","), w2 = pt(R_OUT1 + 2, wa).split(","); s += '<line x1="' + w1[0] + '" y1="' + w1[1] + '" x2="' + w2[0] + '" y2="' + w2[1] + '" stroke="var(--ink)" stroke-width="2"/>'; });
      s += napPips(93, 174, st, 1.2, "t2");   // all 15 napkin boxes, across Napkin and Meal prep
      // Cafecito's two lights, right outside its button: lit by any amount in the last 7 days
      [["cal", st.plan7, "Plan Time"], ["book", st.lord7, "Lord Time"]].forEach(function (c, q) {
        var a0 = 273 + q * 42.8, a1 = a0 + 41.2, m = pt((R_OUT0 + R_OUT1) / 2, (a0 + a1) / 2).split(","), bg = c[1] ? "var(--lord)" : trk;
        s += '<g role="img" aria-label="' + c[2] + (c[1] ? ": done in the last 7 days" : ": not in the last 7 days") + '"><path d="' + arc(R_OUT0, R_OUT1, a0, a1) + '" style="fill:' + bg + '"/>' + ico(c[0], +m[0], +m[1], c[1] ? "var(--seg-ink)" : "var(--ink-2)", bg) + '</g>';
      });
      var ic2 = pt((R_OUT0 + R_OUT1) / 2, 45).split(","), wkOk = (function () { var iv = shiftOf(td); return !!iv && now >= iv.b; })();
      s += ico("bean", +ic2[0], +ic2[1], wkOk ? "var(--surface)" : "var(--icon-off)", trk, .74 * 1.1);
    } else {
      var col = COL[mode];
      if (mode === "work" || mode === "break") {
        var f2 = run.end ? Math.min(1, (now - run.start) / (run.end - run.start)) : 1;
        s += '<path d="' + arc(R_OUT0, R_OUT1, 0, 360) + '" style="fill:' + col + ';opacity:.28"/>';
        if (f2 > 0) s += '<path d="' + arc(R_OUT0, R_OUT1, 0, 360 * f2) + '" style="fill:' + col + '"/>';
      } else if (napIndex(mode) >= 0) {
        var tkx = st.tasks[napIndex(mode)], fl = tkx.lim == null ? 1 : Math.min(1, tkx.left / tkx.lim);
        s += '<path d="' + arc(R_OUT0, R_OUT1, 0, 360) + '" style="fill:' + col + ';opacity:.28"/>';
        if (fl > 0) s += '<path d="' + arc(R_OUT0, R_OUT1, 0, Math.min(359.9, 360 * fl)) + '" style="fill:' + col + '"/>';
      } else s += '<path d="' + arc(R_OUT0, R_OUT1, 0, 360) + '" style="fill:' + col + '"/>';
      var pillText = (mode === "work" ? "In " : mode === "break" ? "Break " : mode === "sleep" ? "Bed " : "Since ") + fmtTime(run.start);
      s += '<rect x="' + (C - 56) + '" y="' + (C - R_OUT1 + 2) + '" width="112" height="' + (R_OUT1 - R_OUT0 - 4) + '" rx="12" style="fill:var(--surface);stroke:' + col + ';stroke-width:2"/>' +
        '<text x="' + C + '" y="' + (C - (R_OUT0 + R_OUT1) / 2) + '" text-anchor="middle" dominant-baseline="central" class="pill-t">' + pillText + '</text>';
    }
    // water HUD: two slots along the ring, upper right, one per bottle (on the ring since Jan 2 2027, mirroring the pill and the
    // orange slice). Each is a slim bar bent to the ring's curve, 11 clear of it; their tap areas leave a gap. Tap one to set the count.
    if (state.ready) {
      var wl = td.water || 0;
      // a bar bent along the ring: mid and half are degrees up from the right, r0 to r1 its thickness, cap the radius of its round ends
      var bar = function (mid, half, r0, r1, cap) {
        function at(r, deg) { var x = deg * Math.PI / 180; return (C + r * Math.cos(x)).toFixed(1) + " " + (C - r * Math.sin(x)).toFixed(1); }
        function end(to) { return cap ? " A" + cap + " " + cap + " 0 0 1 " + to : " L" + to; }
        return "M" + at(r1, mid + half) + " A" + r1 + " " + r1 + " 0 0 1 " + at(r1, mid - half) + end(at(r0, mid - half)) + " A" + r0 + " " + r0 + " 0 0 0 " + at(r0, mid + half) + end(at(r1, mid + half)) + " Z";
      };
      s += '<g class="hud">';
      for (var q = 0; q < 2; q++) {   // her bottle is double size: each slot is two of the usual four
        var wm = 56.5 - 23 * q, on = wl > 2 * q, full = wl >= 2 * (q + 1);
        s += '<g class="seg" data-do="water:' + (2 * (q + 1)) + '" tabindex="0" role="button" aria-label="' + (on && full && wl === 2 * (q + 1) ? "Remove" : "Set water to") + ' bottle ' + (q + 1) + '">' +
          '<path d="' + bar(wm, 10.9, 152, 187, 0) + '" fill="transparent"/><path d="' + bar(wm, 7.5, 161.5, 174.5, 6.5) + '" class="hud-dot' + (on ? " on" : "") + '"/></g>';
      }
      s += '</g>';
    }
    // next shift, bottom-left (display only)
    if (state.ready) {
      var nx = nextShiftText(now);
      s += '<g class="hud" role="img" aria-label="' + (nx ? "Next shift " + nx : "No shifts planned") + '">' +
        '<text x="10" y="317" class="ot-n" style="font-size:14px;fill:' + (nx ? "var(--in)" : "var(--ink-2)") + '">' + (nx || "\u2013") + '</text>' +
        '<text x="22" y="328" class="ot-l" style="font-size:7px">NEXT SHIFT</text></g>';
    }
    // Meal prep light, bottom left just above NEXT SHIFT: lit once today's Meal prep box is ticked (by either of us) or she has timed 5 minutes of it
    if (state.ready) {
      s += '<g class="hud" role="img" aria-label="' + (st.mealsLit ? "Meal prep done today" : "No meal prep yet today") + '">' + ico("dump", 27, 281, st.mealsLit ? "var(--tier1)" : "var(--icon-off)", "var(--surface)", 1.1) + '</g>';
    }
    // meds, upper left: a pill, tap to mark today taken (a tier-1 box; Daily G)
    if (state.ready) {
      // both sit along the ring like the weights (Jensen, Jan 2 2027): the pill follows its curve, the slice stays upright
      var edge = function (deg) { var r = deg * Math.PI / 180; return [C - 168 * Math.cos(r), C - 168 * Math.sin(r)]; }, pp = edge(37.5), vp = edge(52.5);   // 7.5 either side of 45, the gap between the Plan Time and Lord Time lights
      var vd = !!td.med;
      s += '<g class="hud"><g class="seg" data-do="med" tabindex="0" role="button" aria-label="' + (vd ? "Meds taken, tap to undo" : "Mark meds taken") + '"><circle cx="' + pp[0].toFixed(1) + '" cy="' + pp[1].toFixed(1) + '" r="20" fill="transparent"/>' +
        '<g class="hud-med' + (vd ? " on" : "") + '">' + ico("pill", pp[0], pp[1], vd ? "var(--med)" : "var(--icon-off)", "var(--surface)", 1.4, 37.5) + '</g></g></g>';
      // vitamins, next to the pill (44 apart, so a tap can't hit the wrong one): an orange slice, yes/no only (Daily H; not tier 1)
      var vt = !!td.vit;
      s += '<g class="hud"><g class="seg" data-do="vit" tabindex="0" role="button" aria-label="' + (vt ? "Vitamins taken, tap to undo" : "Mark vitamins taken") + '"><circle cx="' + vp[0].toFixed(1) + '" cy="' + vp[1].toFixed(1) + '" r="18" fill="transparent"/>' +
        '<g class="hud-vit' + (vt ? " on" : "") + '">' + ico("orange", vp[0], vp[1] - 3, vt ? "var(--vit)" : "var(--icon-off)", "var(--surface)", 1) + '</g></g></g>';
    }
    // workouts, lower right along the ring: three little weights (like the pill and the slice), lit for the workouts of the last 7 days
    if (state.ready) {
      var wos = recentWorkouts(now);
      for (var wi = 0; wi < WO_GOAL; wi++) {
        var wa = (43 - 10 * wi) * Math.PI / 180, wx = C + 168 * Math.cos(wa), wy = C + 168 * Math.sin(wa), won = wi < wos;
        s += '<g class="hud"><g class="seg" data-do="' + (won ? "wo:lit" : "wo:more") + '" tabindex="0" role="button" aria-label="Workout ' + (wi + 1) + " of " + WO_GOAL + " in the last 7 days, " + (won ? "done" : "not yet, tap to log one today") + '"><circle cx="' + wx.toFixed(1) + '" cy="' + wy.toFixed(1) + '" r="14.5" fill="transparent"/>' +
          '<g class="hud-wo' + (won ? " on" : "") + '">' + ico("weight", wx, wy, won ? "var(--move)" : "var(--icon-off)", "var(--surface)", 1) + '</g></g></g>';
      }
    }
    // work hours of the last 7 days, top right corner: the same shape as the percentage in the bottom right one (Jan 2 2027)
    if (state.ready) {
      var wwk = weekWorked(now), wclr = weekColor(wwk);
      s += '<g class="hud" role="img" aria-label="Worked in the last 7 days ' + (wwk / H).toFixed(1) + ' hours.">' +
        '<text x="330" y="20" text-anchor="end" class="ot-n" style="fill:' + wclr + '">' + (wwk / H).toFixed(1) + '<tspan class="ot-u">h</tspan></text>' +
        '<text x="330" y="32" text-anchor="end" class="ot-l">WORK</text></g>';
    }
    // productive time HUD: 7-day average share of the day, bottom-right (mirrors the overtime HUD)
    if (state.ready) {
      var pa = productiveAvg(now), pt2 = pa == null ? "–" : Math.round(pa * 100);
      s += '<g class="hud" role="img" aria-label="Productive time: ' + (pa == null ? "not logged" : Math.round(pa * 100) + " percent of the day, 7 day average") + '">' +
        '<text x="330" y="322" text-anchor="end" class="ot-n" style="fill:' + (pa == null ? "var(--ink)" : rainbow(pa * 100, 50, 90)) + '">' + pt2 + (pa == null ? "" : '<tspan class="ot-u">%</tspan>') + '</text>' +
        '<text x="330" y="334" text-anchor="end" class="ot-l">WEEK</text></g>';
    }
    // center (a Back button while the napkin ring is open)
    var centerInner = '<circle cx="' + C + '" cy="' + C + '" r="' + (R_IN0 - 4) + '" style="fill:var(--surface)"/>' +
      '<text id="dial-state" x="' + C + '" y="' + (C - 20) + '" text-anchor="middle" class="c-label"></text>' +
      '<text id="dial-timer" x="' + C + '" y="' + (C + 6) + '" text-anchor="middle" class="c-timer"></text>' +
      '<text id="dial-sub" x="' + C + '" y="' + (C + 26) + '" text-anchor="middle" class="c-sub"></text>';
    if (mode === "sleep") {
      s += '<g class="seg" data-do="awake" tabindex="0" role="button" aria-label="I\'m awake"><circle cx="' + C + '" cy="' + C + '" r="' + (R_OUT1 + 4) + '" fill="transparent"/>' +
        '<circle cx="' + C + '" cy="' + C + '" r="' + R_IN1 + '" style="fill:var(--slp)"/>' +
        '<text id="dial-state" x="' + C + '" y="' + (C - 62) + '" text-anchor="middle" class="sl-lab"></text>' +
        '<text x="' + C + '" y="' + (C - 18) + '" text-anchor="middle" class="sl-big">Awake</text>' +
        '<text id="dial-timer" x="' + C + '" y="' + (C + 24) + '" text-anchor="middle" class="sl-t"></text>' +
        '<text id="dial-sub" x="' + C + '" y="' + (C + 52) + '" text-anchor="middle" class="sl-sub"></text></g>';
    } else s += sub ? '<g class="seg" data-do="back" tabindex="0" role="button" aria-label="Back">' + centerInner + '</g>' : centerInner;
    $("dial").innerHTML = s;
    ui.sig = dialSig(now, t);
    renderStepPanel(run, td);

  }
  function stat(label, value, color) {
    return '<div class="stat"><span class="sw" style="background:' + color + '"></span><div><div class="label">' + label + '</div><div class="num sv">' + value + '</div></div></div>';
  }
  function commuteLabel(a) {
    var m = a && state.days[a.key] ? state.days[a.key].acts[a.j].m : null, b = COMMUTE_BONUS[m];
    var dn = a && state.days[a.key] ? state.days[a.key].acts[a.j].dest : null;
    return (b ? b.label + " · " + b.mi + " mi" : "Driving") + (dn ? " → " + dn : "");
  }
  function updateCenter(now, t) {
    var el = $("dial-timer"); if (!el) return;
    var run = getRun(now), st = $("dial-state"), sub = $("dial-sub");
    if (!state.ready) { st.textContent = "Loading"; el.textContent = "…"; sub.textContent = ""; return; }
    if (run.mode === "idle" && ui.sub) {
      st.textContent = "Back"; el.textContent = "…"; sub.textContent = "tap here to go back";
    } else if (run.mode === "idle") {
      st.textContent = "Momentum"; el.textContent = ui.prod == null ? "–" : Math.round(ui.prod * 100) + "%"; sub.textContent = "Level " + napStatus(dayKey(now), now).count;
    } else {
      st.textContent = run.mode === "exercise" ? exNow() : RUNNAME[run.mode]; el.textContent = fmtClock(now - run.start);
      var nti0 = napIndex(run.mode);
      sub.textContent = nti0 >= 0 ? napSubText(nti0, now) : run.mode === "work" ? "until " + fmtTime(run.end) : run.mode === "sleep" ? "tap anywhere to wake up" : run.mode === "commute" ? "driving" : run.mode === "house" || run.mode === "logistics" ? "max 2h" : run.mode === "future" ? "30 min minimum · max 2h" : run.mode === "peace" ? "30 min minimum" : run.mode === "meals" ? fmtHM(Math.max(0, MEAL_LIM - (actTotals(state.days[dayKey(now)], now).meals || 0))) + " left" : run.mode === "sched" ? "review the year" : "";
    }
  }

  /* ---------- rendering ---------- */
  // every napkin task has its own daily limit; hitting it ends the task and moves on, but does not tick it off
  function enforceCap(now) {
    var a = findOpenAct(); if (!a) return;
    var ti = napIndex(a.k), lim = a.k === "meals" ? MEAL_LIM : ti < 0 ? null : NAPT[ti].lim; if (lim == null) return;
    var d = state.days[a.key], act = d.acts[a.j], prior = 0;
    d.acts.forEach(function (x, i) { if (i !== a.j && x.k === a.k && x.out != null) prior += x.out - x["in"]; });
    if (prior + (now - act["in"]) < lim) return;
    tx(function (get) {
      var da = get(a.key), end = da.acts[a.j]["in"] + Math.max(0, lim - prior);
      if (end <= da.acts[a.j]["in"]) da.acts.splice(a.j, 1); else da.acts[a.j].out = end;
    });
    if (a.k === "meals") toast("Meal prep time limit reached"); else napAdvance(a.k, "time limit reached");
  }
  function renderStepPanel(run, td) {
    var el = $("step-panel"), h = "", i = napIndex(run.mode);
    if (i >= 0) {
      var t = NAPT[i], used = actTotals(td, Date.now())[t.k] || 0, lc = td.chk || {}, cap = t.lim == null ? "no limit" : "max " + fmtHM(t.lim);
      if (t.k === "house") {
        var rm = td.rooms || {}, n = 0, pOn = !!lc.plants;
        ROOMS.forEach(function (x, q) { if (rm["r" + q]) n++; });
        h = '<div class="sp-h"><span class="label">House check</span><span class="num note">' + (n + (pOn ? 1 : 0)) + ' of ' + (ROOMS.length + 1) + ' · ' + cap + '</span></div>' +
          '<button type="button" class="room' + (pOn ? " on" : "") + '" data-do="chk-plants" aria-pressed="' + pOn + '"><span class="bx">' + (pOn ? "✓" : "") + '</span>Water plants</button>' +
          ROOMS.map(function (x, q) { var on = !!rm["r" + q]; return '<button type="button" class="room' + (on ? " on" : "") + '" data-do="room:' + q + '" aria-pressed="' + on + '"><span class="bx">' + (on ? "✓" : "") + '</span>' + (q + 1) + '. ' + x + '</button>'; }).join("");
      } else {
        var key = t.box || t.k, on2 = !!lc[key], locked = !!t.min && !on2 && used < t.min;
        h = '<div class="sp-h"><span class="label">' + t.n + '</span><span class="num note">' + cap + '</span></div>' +
          '<button type="button" class="room' + (on2 ? " on" : "") + '"' + (locked ? " disabled" : "") + ' data-do="chk-' + key + '" aria-pressed="' + on2 + '"><span class="bx">' + (on2 ? "✓" : "") + '</span>' + (locked ? "Tick off after 30 min" : "Done: " + t.n + (t.hint ? " (" + t.hint + ")" : "")) + '</button>';
      }
    } else if (run.mode === "meals") {   // Meal prep has its own button; its napkin box is ticked here
      var mOn = !!(td.chk || {}).meals;
      h = '<div class="sp-h"><span class="label">Meal prep</span><span class="num note">max ' + fmtHM(MEAL_LIM) + '</span></div>' +
        '<button type="button" class="room' + (mOn ? " on" : "") + '" data-do="chk-meals" aria-pressed="' + mOn + '"><span class="bx">' + (mOn ? "✓" : "") + '</span>Done: Meal prep</button>';
    }
    el.hidden = !h; el.innerHTML = h;
  }
  /* ---------- everything that ran, as colored intervals ---------- */
  var KIND_COL = { sleep: "var(--slp)", work: "var(--in)", "break": "var(--brk)", commute: "var(--com)", exercise: "var(--accent)", nap: "var(--nap)", lord: "var(--lord)" };
  var KIND_ORDER = { sleep: 0, work: 1, "break": 2, commute: 3, exercise: 4, nap: 5, lord: 6 };   // lord paints last, so Lord Time wins over commute
  function ivalsForKeys(keys, now) {
    var out = [];
    keys.forEach(function (k) {
      var d = state.days[k]; if (!d) return;
      var siv = shiftOf(d);
      if (siv && siv.a <= now) {
        out.push({ k: "work", a: siv.a, b: Math.min(siv.b, now) });
        out.push({ k: "commute", a: siv.a - COMMUTE_MIN * M, b: siv.a });
        if (siv.b < now) out.push({ k: "commute", a: siv.b, b: Math.min(siv.b + COMMUTE_MIN * M, now) });
      } else if (siv && siv.a - COMMUTE_MIN * M < now) out.push({ k: "commute", a: siv.a - COMMUTE_MIN * M, b: now });
      var brks = (d.breaks || []).map(function (b) { return [b.start, b.end == null ? now : b.end]; }).sort(function (a, b) { return a[0] - b[0]; });
      (d.punches || []).forEach(function (p) {
        var parts = [[p["in"], p.out == null ? now : p.out]];
        brks.forEach(function (b) {
          var nx = [];
          parts.forEach(function (q) {
            if (b[1] <= q[0] || b[0] >= q[1]) nx.push(q);
            else { if (b[0] > q[0]) nx.push([q[0], b[0]]); if (b[1] < q[1]) nx.push([b[1], q[1]]); }
          });
          parts = nx;
        });
        parts.forEach(function (q) { out.push({ k: "work", a: q[0], b: q[1] }); });
      });
      brks.forEach(function (b) { out.push({ k: "break", a: b[0], b: b[1] }); });
      (d.acts || []).forEach(function (x) { out.push({ k: x.k === "commute" && x.m === "bike" ? "exercise" : x.k === "exercise" || x.k === "lord" || x.k === "commute" ? x.k : "nap", a: x["in"], b: x.out == null ? now : x.out }); });
      // bike + train: the 10-minute rides to and from the train are exercise, shown orange at both ends of the trip
      (d.acts || []).forEach(function (x) {
        if (x.k !== "commute" || x.m !== "train") return;
        var e = x.out == null ? now : x.out, h = Math.min(10 * M, (e - x["in"]) / 2);
        if (!x.cont) out.push({ k: "exercise", a: x["in"], b: x["in"] + h });
        var more = (d.acts || []).some(function (y) { return y.k === "commute" && y.cont && y["in"] >= e && y["in"] - e < 3 * H; });
        if (x.out != null && !more) out.push({ k: "exercise", a: e - h, b: e });
      });
      (d.nap || []).forEach(function (x) { out.push({ k: "nap", a: x["in"], b: x.out == null ? now : x.out }); });
      function slp(b, w) { if (b != null && (w != null || now - b < 20 * H)) out.push({ k: "sleep", a: b, b: w == null ? now : w }); }
      slp(d.bed, d.wake); (d.sleeps || []).forEach(function (x) { slp(x.bed, x.wake); });
    });
    return out.filter(function (x) { return x.b > x.a; });
  }
  function keysAround(ms, before, after) {
    var ks = [], d0 = new Date(ms); d0.setHours(12, 0, 0, 0);
    for (var i = -before; i <= after; i++) { var d = new Date(d0); d.setDate(d0.getDate() + i); ks.push(dayKey(d.getTime())); }
    return ks;
  }
  // today as one horizontal bar, 9pm yesterday to 9pm today; the share of those 24 hours that was productive (sleep and breaks count)
  function renderDayBar(now) {
    var el = $("day-bar"); if (!el) return;
    var d = new Date(now); d.setHours(21, 0, 0, 0); d.setDate(d.getDate() - 1);
    var ws = d.getTime(), we = ws + 24 * H, W = 340, X = function (t) { return Math.max(0, Math.min(W, (t - ws) / (24 * H) * W)); };
    var iv = ivalsForKeys(keysAround(now, 1, 1), now).filter(function (x) { return x.b > ws && x.a < we; });
    iv.sort(function (p, q) { return KIND_ORDER[p.k] - KIND_ORDER[q.k]; });
    var s = '<rect x="0" y="4" width="' + W + '" height="22" rx="4" style="fill:var(--surface-2)"/>';
    iv.forEach(function (x) { var x1 = X(x.a), x2 = X(x.b); if (x2 > x1) s += '<rect x="' + x1.toFixed(1) + '" y="4" width="' + Math.max(1, x2 - x1).toFixed(1) + '" height="22" style="fill:' + KIND_COL[x.k] + '"/>'; });
    [[0, "9p"], [3, "12a"], [9, "6a"], [15, "12p"], [21, "6p"], [24, "9p"]].forEach(function (l) { s += '<text x="' + (l[0] / 24 * W) + '" y="38" text-anchor="' + (l[0] === 0 ? "start" : l[0] === 24 ? "end" : "middle") + '">' + l[1] + '</text>'; });
    if (now >= ws && now <= we) s += '<line x1="' + X(now).toFixed(1) + '" x2="' + X(now).toFixed(1) + '" y1="1" y2="29" stroke="var(--ink)" stroke-width="2"/>';
    el.innerHTML = s;
    ui.prod = prodFrac(iv, ws, now);
    $("today-prod").textContent = ui.prod == null ? "–" : Math.round(ui.prod * 100) + "%";
    $("today-worked").textContent = fmtHM(prodMs(iv, ws));
  }
  function renderTop() {
    ensureBank();
    var now = Date.now(), o = findOpen(), tk = dayKey(now);
    if (state.ready) enforceCap(now);
    $("today-label").textContent = new Date(now).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
    var t = dayTotals(state.days[tk], now);
    var goal = state.config.goal * H, cap = state.config.cap * H;
    // include an open punch that started on an earlier day
    if (o && o.key !== tk) { var t2 = dayTotals(state.days[o.key], now); t = { worked: t.worked + t2.worked, breaks: t.breaks + t2.breaks }; }
    renderDayBar(now);
    var td = state.days[tk] || {}, tl = [], nst = napStatus(tk, now), ex = actTotals(td, now), sl = sleepOf(td);
    function tile(l, v, c) { tl.push('<div class="tile"><div class="label">' + l + '</div><div class="num tv"' + (c ? ' style="color:' + c + '"' : "") + '>' + v + '</div></div>'); }
    tile("Worked", fmtHM(t.worked), "var(--in)");
    if (t.breaks > 0) tile("Break", fmtHM(t.breaks), "var(--brk)");
    tile("Napkin", nst.count + "/" + NAP_TOT, "var(--nap)");
    if (ex.lord) tile("Lord Time", fmtHM(ex.lord));
    if (ex.house) tile("House", fmtHM(ex.house));
    if (ex.peace) tile("Peace", fmtHM(ex.peace));
    if (ex.logistics) tile("Logistics", fmtHM(ex.logistics));
    if (ex.uplan) tile("Schedule", fmtHM(ex.uplan));
    if (ex.budget) tile("Budget", fmtHM(ex.budget));
    if (ex.meals) tile("Meal prep", fmtHM(ex.meals));
    if (ex.create) tile("Create", fmtHM(ex.create));
    if (ex.future) tile("Future", fmtHM(ex.future));
    if (ex.sched) tile("Plan Time", fmtHM(ex.sched));
    var cmm = commuteMs(td, now);
    if (cmm > 0) tile("Commute", fmtHM(cmm));
    $("tiles").innerHTML = tl.join("");
    if (dialSig(now, t) !== ui.sig) renderDial(now, t);
    updateCenter(now, t);
  }

  function renderWeek() {
    var now = Date.now(), ws = new Date(now), svg = $("week-chart");
    ws.setHours(0, 0, 0, 0); ws.setDate(ws.getDate() - 6);   // the last 7 days, ending today
    var cols = [], total = 0, workedDays = 0, i, keys = [];
    for (i = -1; i < 8; i++) { var dk = new Date(ws); dk.setDate(ws.getDate() + i); keys.push(dayKey(dk.getTime())); }
    for (i = 0; i < 7; i++) {
      var d0 = new Date(ws); d0.setDate(ws.getDate() + i);
      var d1 = new Date(d0); d1.setDate(d0.getDate() + 1);
      var k = dayKey(d0.getTime());
      cols.push({ k: k, d: d0, s: d0.getTime(), e: d1.getTime(), segs: [], v: dayTotals(state.days[k], now).worked });
    }
    // each column shows 4am to 1am the next morning, so a night's sleep appears as two bars: late evening and early morning
    ivalsForKeys(keys, now).forEach(function (x) {
      if (x.k === "break") return;
      cols.forEach(function (c) {
        var lo = Math.max(x.a, c.s + 4 * H), hi = Math.min(x.b, c.s + 25 * H);
        if (hi > lo) c.segs.push({ k: x.k, a: (lo - c.s) / H, b: (hi - c.s) / H });
      });
    });
    cols.forEach(function (c) {
      c.segs.sort(function (p, q) { return KIND_ORDER[p.k] - KIND_ORDER[q.k]; });
      total += c.v; if (c.v > 0) workedDays++;
    });
    var lo = 4, hi = 25;
    var L = 34, R = 8, T = 8, B = 98, W = 340, Ht = 252, Hb = 252, pw = W - L - R, ph = Ht - T - B;
    function y(h) { return T + (h - lo) / (hi - lo) * ph; }
    function hl(h) { var hh = h % 24, ap = hh >= 12 ? "p" : "a", h12 = hh % 12 === 0 ? 12 : hh % 12; return h12 + ap; }
    var step = 3, s = "";
    for (var g = lo; g <= hi; g += step) s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(g) + '" y2="' + y(g) + '"/><text x="' + (L - 5) + '" y="' + (y(g) + 3) + '" text-anchor="end">' + hl(g) + '</text>';
    var bw = pw / 7 * 0.62, tk = dayKey(now), cap = state.config.cap;
    cols.forEach(function (c, i) {
      var cx = L + pw / 7 * (i + .5), over = c.v / H > cap;
      c.segs.forEach(function (sg) {
        var y1 = y(Math.max(sg.a, lo)), y2 = y(Math.min(sg.b, hi));
        // short sessions get at least 4 points so they stay visible (Jensen, Nov 28); kept inside the chart
        if (y2 > y1) { var bh = Math.max(4, y2 - y1), by = Math.min(y1, y(hi) - bh); s += '<rect class="s-' + sg.k + "" + '" x="' + (cx - bw / 2) + '" y="' + by + '" width="' + bw + '" height="' + bh + '" rx="2"/>'; }
      });
      var today = c.k === tk;
      s += '<text x="' + cx + '" y="' + (Hb - 82) + '" text-anchor="middle"' + (today ? ' style="fill:var(--ink);font-weight:600"' : "") + '>' + c.d.toLocaleDateString([], { weekday: "short" }).slice(0, 3) + '</text>';
    });
    s += ico("bean", L - 14, Hb - 70, "var(--ink-2)", "var(--surface)") + ico("star", L - 14, Hb - 50, "var(--ink-2)", "var(--surface)") + ico("dump", L - 14, Hb - 10, "var(--ink-2)", "var(--surface)");
    s += '<text x="' + (L - 5) + '" y="' + (Hb - 26.5) + '" text-anchor="end">%</text>';
    // one coloured box per day for each row: filled with a value, dashed when there is nothing to show
    function cell(cx, row, val, fill) {
      var bx = cx - bw / 2 - 4, y0 = Hb - 78 + row * 20;
      if (val == null) return '<rect x="' + bx + '" y="' + y0 + '" width="' + (bw + 8) + '" height="16" rx="3" fill="none" stroke="var(--line)" stroke-dasharray="2 2"/>';
      return '<rect x="' + bx + '" y="' + y0 + '" width="' + (bw + 8) + '" height="16" rx="3" fill="' + fill + '"/><text x="' + cx + '" y="' + (y0 + 11.5) + '" text-anchor="middle" style="fill:' + (/^hsl\((\d+)/.test(fill) && +RegExp.$1 > 35 && +RegExp.$1 < 195 ? "#10141a" : "#fff") + ';font-weight:600">' + val + '</text>';
    }
    cols.forEach(function (c, i) {
      var cx = L + pw / 7 * (i + .5), day = state.days[c.k];
      // hours worked that day
      s += cell(cx, 0, c.v > 0 ? (c.v / H).toFixed(1) : null, "var(--in)");
      // napkin level: boxes reached that day, red at 1, purple at the last box
      var ns = day ? napStatus(c.k, now) : null, nc = ns ? ns.count : 0;
      s += cell(cx, 1, nc ? nc : null, nc ? redPurple(nc, 1, NAP_TOT) : "");
      // progress %: that day's 6am to 9pm, red at 50%, purple at 90%
      var pws = c.s + 21 * H - 24 * H, piv = ivalsForKeys(keysAround(c.s + 12 * H, 1, 1), now).filter(function (x) { return x.b > pws && x.a < pws + 24 * H; });
      var pvf = day || piv.length ? prodFrac(piv, pws, now) : null, pv = pvf == null ? null : pvf * 100;
      s += cell(cx, 2, pv == null || pws > now ? null : Math.round(pv), pv == null ? "" : rainbow(pv, 50, 90));
      // meal prep: a dumpling when that day's box is ticked or she timed 5 minutes of it
      var mOn = ns && ns.mealsLit, ey = Hb - 78 + 3 * 20;
      s += mOn ? '<rect x="' + (cx - bw / 2 - 4) + '" y="' + ey + '" width="' + (bw + 8) + '" height="16" rx="3" fill="var(--tier1)"/>' + ico("dump", cx, ey + 8, "var(--seg-ink)", "var(--tier1)", .5)
        : '<rect x="' + (cx - bw / 2 - 4) + '" y="' + ey + '" width="' + (bw + 8) + '" height="16" rx="3" fill="none" stroke="var(--line)" stroke-dasharray="2 2"/>';
    });
    // current time marker on today's column
    var ti = cols.findIndex(function (c) { var h = (now - c.s) / H; return h >= lo && h <= hi; });
    if (ti >= 0) { var nh = (now - cols[ti].s) / H; if (nh >= lo && nh <= hi) { var tcx = L + pw / 7 * (ti + .5); s += '<line x1="' + (tcx - bw / 2 - 3) + '" x2="' + (tcx + bw / 2 + 3) + '" y1="' + y(nh) + '" y2="' + y(nh) + '" stroke="var(--ink)" stroke-width="1.5"/>'; } }
    svg.innerHTML = s;
    $("week-total").textContent = fmtHM(total) + (workedDays ? " · " + fmtHrs(total / workedDays) + "h/day" : "");
  }

  function renderRecent() {
    // today and earlier only: shifts picked ahead are days too, and would push the past ones off the list (Jan 1 2027)
    var now = Date.now(), tk = dayKey(now), keys = Object.keys(state.days).filter(function (k) { return k <= tk; }).sort().reverse().slice(0, 14), el = $("recent");
    if (!keys.length) { el.innerHTML = '<div class="empty">Nothing logged yet. Tap Work on the wheel to plan your shifts.</div>'; return; }
    var cap = state.config.cap * H;
    el.innerHTML = keys.map(function (k) {
      var d = state.days[k], t = dayTotals(d, now), ps = d.punches || [];
      var siv = shiftOf(d), span = siv ? fmtTime(siv.a) + " → " + fmtTime(siv.b) : "no shift";
      var cm = commuteMs(d, now) ? { total: commuteMs(d, now) } : null, sl = sleepOf(d), at = actTotals(d, now), nst = napStatus(k, now);
      var extra = (at.exercise ? " · exercise " + fmtHM(at.exercise) + exList(d) : "") + (at.lord ? " · Lord Time " + fmtHM(at.lord) : "") + (at.peace ? " · Peace Time " + fmtHM(at.peace) : "") + (at.house ? " · House " + fmtHM(at.house) : "") + (nst.count > 0 ? " · napkin " + nst.count + "/" + NAP_TOT : "") + (d.water ? " · water " + d.water : "") + (sl != null ? " · slept " + fmtHM(sl) : "") + (cm ? " · commute " + fmtHM(cm.total) + "" : "") + (t.breaks ? " · breaks " + fmtHM(t.breaks) : "") + (ps.length > 1 ? " · " + ps.length + " punches" : "");
      return '<div class="row"><div class="d">' + dayLabel(k) + '</div><div class="w num' + "" + '">' + fmtHM(t.worked) + '</div>' +
        '<div class="t num">' + span + extra + '</div><button class="e" data-edit="' + k + '">Edit</button></div>';
    }).join("");
  }

  function renderAll() { renderTop(); renderWeek(); renderRecent(); renderUndo(); }

  /* ---------- shift planner: four shift options, then pick one for each day up to a month ahead ---------- */
  var planning = null;
  function openPlanner() {
    var now = Date.now(), days = {}, keys = [], spec = {};
    for (var i = -30; i <= 14; i++) { var d = new Date(now); d.setDate(d.getDate() + i); var k = dayKey(d.getTime()); keys.push(k); var dd = state.days[k]; days[k] = dd && dd.shift != null ? dd.shift : null; if (dd && dd.shift === "special" && dd.spec) spec[k] = clone(dd.spec); }
    planning = { slots: clone(state.config.slots), days: days, keys: keys, orig: clone(days), spec: spec, origSpec: clone(spec) };
    renderPlanner();
  }
  function readPlanSlots() {
    if (planning) planning.keys.forEach(function (k) { var a = $("sp-s" + k), b = $("sp-e" + k); if (a && b) planning.spec[k] = { s: a.value, e: b.value }; });
    if (!planning || !$("sl-n0")) return;
    for (var i = 0; i < planning.slots.length; i++) {
      var n = $("sl-n" + i).value.trim(), a = $("sl-s" + i).value, b = $("sl-e" + i).value;
      planning.slots[i] = { n: n || "Shift " + (i + 1), s: a || planning.slots[i].s, e: b || planning.slots[i].e };
    }
  }
  // shift times come in 15 minute steps
  function quarterOpts(val) {
    var p = (val || "09:00").split(":"), cur = Math.round(((+p[0]) * 60 + (+p[1])) / 15) % 96, o = "";
    for (var q = 0; q < 96; q++) {
      var hh = Math.floor(q / 4), mm = (q % 4) * 15, h12 = hh % 12 === 0 ? 12 : hh % 12;
      o += '<option value="' + (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + '"' + (q === cur ? " selected" : "") + '>' + h12 + ":" + (mm < 10 ? "0" : "") + mm + " " + (hh < 12 ? "AM" : "PM") + '</option>';
    }
    return o;
  }
  // how long a Special shift is, so a wrong AM or PM shows before it's saved
  function specLen(sp) {
    if (sp.s === sp.e) return "Pick a start and an end that differ";
    var a = sp.s.split(":"), b = sp.e.split(":"), m = ((+b[0]) * 60 + (+b[1])) - ((+a[0]) * 60 + (+a[1])), over = m < 0;
    if (over) m += 1440;
    return (m >= 60 ? Math.floor(m / 60) + " h" : "") + (m % 60 ? (m >= 60 ? " " : "") + (m % 60) + " min" : "") + (over ? ", ends the next morning" : "");
  }
  // a time typed into the sheet may fall between the 15 minute steps: offer it as it is, so opening and saving never moves it
  function specOpts(val) { return (+val.split(":")[1]) % 15 ? '<option value="' + val + '" selected>' + val + '</option>' + quarterOpts(val).replace(" selected", "") : quarterOpts(val); }
  function slotChipName(i) { return planning.slots[i].n.slice(0, 7); }
  function renderPlanner(err) {
    var pl = planning; if (!pl) { $("sheet-root").innerHTML = ""; return; }
    var slotRows = pl.slots.map(function (x, i) {
      var last = i === pl.slots.length - 1 && pl.slots.length > 1 && !pl.keys.some(function (k) { return pl.days[k] === i; });
      return '<div class="slotrow' + (last ? " rm" : "") + '"><input type="text" id="sl-n' + i + '" value="' + x.n.replace(/"/g, "&quot;") + '" maxlength="14" aria-label="Shift ' + (i + 1) + ' name"><select id="sl-s' + i + '" aria-label="Start">' + quarterOpts(x.s) + '</select><select id="sl-e' + i + '" aria-label="End">' + quarterOpts(x.e) + '</select>' + (last ? '<button type="button" class="xbtn" data-act="plan-rmslot" aria-label="Remove this shift type">\u00d7</button>' : '') + '</div>';
    }).join("");
    function dayRow(k) {
      var cur = pl.days[k], d = keyToDate(k);
      var chips = '<button class="chip off' + (cur == null ? " on" : "") + '" data-pk="' + k + '|-1">Off</button>' + pl.slots.map(function (x, i) {
        return '<button class="chip' + (cur === i ? " on" : "") + '" data-pk="' + k + '|' + i + '">' + slotChipName(i) + '<small>' + shortTime(new Date(d.getFullYear(), d.getMonth(), d.getDate(), +x.s.split(":")[0], +x.s.split(":")[1]).getTime()) + '–' + shortTime(new Date(d.getFullYear(), d.getMonth(), d.getDate(), +x.e.split(":")[0], +x.e.split(":")[1]).getTime()) + '</small></button>';
      }).join("") + '<button class="chip' + (cur === "special" ? " on" : "") + '" data-pk="' + k + '|special">Special<small>own hours</small></button>';
      var sp = pl.spec[k], own = cur === "special" && sp ? '<div class="spec"><select id="sp-s' + k + '" data-sp="' + k + '" aria-label="Special shift start, ' + dayLabel(k) + '">' + specOpts(sp.s) + '</select><span>to</span><select id="sp-e' + k + '" data-sp="' + k + '" aria-label="Special shift end, ' + dayLabel(k) + '">' + specOpts(sp.e) + '</select><div class="spec-len" id="sp-l' + k + '">' + specLen(sp) + '</div></div>' : "";
      return '<div class="pday"><div class="pd">' + (k === dayKey(Date.now()) ? "Today · " : "") + dayLabel(k) + '</div><div class="chips" style="grid-template-columns:repeat(' + Math.min(5, pl.slots.length + 2) + ',minmax(0,1fr))">' + chips + '</div>' + own + '</div>';
    }
    var todayK = dayKey(Date.now()), futKeys = pl.keys.filter(function (k) { return k >= todayK; }), pastKeys = pl.keys.filter(function (k) { return k < todayK; }).reverse();
    var days = futKeys.map(dayRow).join(""), pastDays = pastKeys.map(dayRow).join("");
    var actions = '<div class="sheet-actions"><button class="btn primary grow" data-act="plan-save">Save</button><button class="btn" data-act="plan-cancel">Cancel</button></div>';
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="My shifts"><h2>My shifts</h2>' + actions +
      '<div class="pbtns"><button type="button" class="btn' + (pl.showOpts ? " on" : "") + '" data-act="plan-opts">' + (pl.showOpts ? "Done with types" : "Edit shift types") + '</button><button type="button" class="btn' + (pl.showPast ? " on" : "") + '" data-act="plan-past">' + (pl.showPast ? "Done with past" : "Edit past shifts") + '</button></div>' +
      (pl.showOpts ? '<div class="group"><div class="label">Shift types · name, start, end</div>' + slotRows + (pl.slots.length < 12 ? '<button type="button" class="btn" data-act="plan-addslot" style="margin-top:8px">+ Add shift type</button>' : '') + '</div>' : '') +
      (pl.showPast ? '<div class="group"><div class="label">Past shifts · last 30 days, newest first</div>' + pastDays + '</div>' : '') +
      '<div class="group"><div class="label">Pick a shift for each day · next 2 weeks</div>' + days + '</div>' +
      '<div class="err" id="sheet-err">' + (err || "") + '</div>' + actions + '</div></div>';
  }
  function savePlanner() {
    readPlanSlots();
    var badK = planning.keys.filter(function (k) { var x = planning.spec[k]; return planning.days[k] === "special" && (!x || x.s === x.e); })[0];
    if (badK) {   // stay open and show which day
      toast(dayLabel(badK) + ": the Special shift starts and ends at the same time"); if (badK < dayKey(Date.now())) planning.showPast = true;
      renderPlanner(); var be = $("sp-s" + badK); if (be) be.scrollIntoView({ block: "center" });
      return;
    }
    var pl = planning, slotsChanged = JSON.stringify(pl.slots) !== JSON.stringify(state.config.slots);
    var changed = pl.keys.filter(function (k) { return pl.days[k] !== pl.orig[k] || (pl.days[k] === "special" && JSON.stringify(pl.spec[k]) !== JSON.stringify(pl.origSpec[k])); });
    planning = null; $("sheet-root").innerHTML = "";
    if (slotsChanged) { state.config = Object.assign({}, state.config, { slots: pl.slots }); if (configRef) configRef.set(state.config)["catch"](function () { toast("Could not save shift options"); }); }
    if (changed.length) tx(function (get) { changed.forEach(function (k) { var d = get(k); d.shift = pl.days[k] == null ? null : pl.days[k]; if (d.shift === "special") d.spec = pl.spec[k]; else delete d.spec; }); }, "Shifts updated");
    else renderAll();
  }

  /* ---------- edit sheet ---------- */
  var editing = null;
  // every kind of entry one drop-down can hold
  // napkin tasks go by name (Jan 2 2027); the old plain "Napkin" had no Activity to be saved as, so its entries vanished
  var TYPE_OPTS = [["", [["nap:meals", "Meal prep"], ["lord", "Lord Time"], ["nap:sched", "Plan Time"]]], ["Napkin", [["nap:house", "House check"], ["nap:uplan", "Schedule"], ["nap:budget", "Budget"], ["nap:logistics", "Logistics"], ["nap:create", "Create"], ["nap:future", "Future"]]]];
  var OLD_TYPE = { "break": "Break", sleep: "Sleep", exercise: "Exercise", "nap:peace": "Peace Time" };   // no longer offered (Dec 31 2026), but an old entry keeps its type
  var TYPE_NAME = Object.assign({}, OLD_TYPE); TYPE_OPTS.forEach(function (g) { g[1].forEach(function (o) { TYPE_NAME[o[0]] = o[1]; }); });
  function openSheet(key) {
    var src = state.days[key], rows = [];
    editing = { key: key, isNew: !src, rows: rows, leftHome: null, backHome: null, water: 0, napItem: null, chk: {}, rooms: {}, picker: null };
    if (src) {
      (src.nap || []).forEach(function (x) { rows.push({ t: "", a: x["in"], b: x.out, run: x.out == null }); });
      (src.acts || []).forEach(function (x) {
        var r = { a: x["in"], b: x.out, run: x.out == null, src: clone(x) };
        if (x.k === "commute") return;
        else if (x.k === "exercise") r.t = "exercise";
        else if (x.k === "lord") r.t = "lord";
        else r.t = "nap:" + x.k;
        rows.push(r);
      });
      if (src.bed != null) rows.push({ t: "sleep", a: src.bed, b: src.wake == null ? null : src.wake, run: src.wake == null });
      (src.sleeps || []).forEach(function (x) { rows.push({ t: "sleep", a: x.bed, b: x.wake == null ? null : x.wake, run: x.wake == null }); });
      editing.cpause = src.cpause || null; editing.water = src.water || 0; editing.shift = src.shift == null ? null : src.shift; editing.spec = src.spec ? clone(src.spec) : null; editing.chk = clone(src.chk || {}); editing.med = !!src.med; editing.vit = !!src.vit; editing.wo = src.wo || 0; editing.napItem = src.napItem == null ? null : src.napItem; editing.rooms = clone(src.rooms || {});
      editing.leftHome = src.leftHome == null ? null : src.leftHome; editing.backHome = src.backHome == null ? null : src.backHome;
    }
    renderSheet();
  }
  function rowDone(x) { return !!x.t && x.a != null && (x.b != null || x.run); }
  function rangeText(x) { return x.a == null ? "Set time" : fmtTime(x.a) + " – " + (x.b == null ? (x.run ? "now" : "…") : fmtTime(x.b)); }
  function renderSheet(err) {
    var e = editing; if (!e) { $("sheet-root").innerHTML = ""; return; }
    if (e.picker != null) { renderPicker(); return; }
    // rows with anything missing come first, then the rest in time order
    var order = e.rows.map(function (x, i) { return i; });
    order.sort(function (p, q) { var dp = rowDone(e.rows[p]), dq = rowDone(e.rows[q]); if (dp !== dq) return dp ? 1 : -1; return dp ? e.rows[p].a - e.rows[q].a : p - q; });
    var rows = order.map(function (i) {
      var x = e.rows[i];
      var opts = TYPE_OPTS.map(function (g) {
        var os = g[1].concat(g[0] === "" && OLD_TYPE[x.t] ? [[x.t, OLD_TYPE[x.t]]] : []).map(function (o) { return '<option value="' + o[0] + '"' + (x.t === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("");
        return g[0] ? '<optgroup label="' + g[0] + '">' + os + '</optgroup>' : os;
      }).join("");
      return '<div class="erow' + (rowDone(x) ? "" : " missing") + '"><select class="sel etype" data-rt="' + i + '" aria-label="Entry type"><option value=""' + (x.t ? "" : " selected") + '>Type</option>' + opts + '</select>' +
        '<button class="etime num' + (x.a == null ? " blank" : "") + '" data-pick="' + i + '" aria-label="Change times">' + rangeText(x) + '</button>' +
        '<button class="x" data-rm-r="' + i + '" aria-label="Remove entry">×</button></div>';
    }).join("");
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="Edit day">' +
      '<h2>' + dayLabel(e.key) + '</h2>' +
      '<div class="group"><div><button class="btn primary" data-add="r" style="width:100%">+ Add entry</button></div>' + (rows || '<div class="note">Nothing logged.</div>') + '</div>' +
      '<div class="group"><div class="label">Counts</div><div class="pair" style="grid-template-columns:1fr 1fr"><div class="field"><label class="label" for="sh-w">Water bottles</label><input type="number" id="sh-w" min="0" max="12" value="' + (e.water || 0) + '"></div>' +
      '<div class="field"><span class="label">Meds</span><label class="ckrow"><input type="checkbox" id="sh-med"' + (e.med ? " checked" : "") + '> Taken</label></div>' +
      '<div class="field"><label class="label" for="sh-wo">Workouts</label><input type="number" id="sh-wo" min="0" max="5" value="' + (e.wo || 0) + '"></div>' +
      '<div class="field"><span class="label">Vitamins</span><label class="ckrow"><input type="checkbox" id="sh-vit"' + (e.vit ? " checked" : "") + '> Taken</label></div>' +
      '</div>' +
      '<div class="pair" style="grid-template-columns:1fr"><div class="field"><span class="label">Napkin checks</span>' + [].concat(NAPBOX).map(function (c) { return '<label class="ckrow"><input type="checkbox" id="ck-' + c[0] + '"' + ((e.chk || {})[c[0]] ? " checked" : "") + '> ' + c[1] + '</label>'; }).join("") + '</div></div>' +
      '<div class="label" style="margin-top:10px">House check rooms</div>' + ROOMS.map(function (nm, i) { return '<label class="ckrow"><input type="checkbox" id="rm-' + i + '"' + ((e.rooms || {})["r" + i] ? " checked" : "") + '> ' + nm + '</label>'; }).join("") + '</div>' +
      '<div class="err" id="sheet-err">' + (err || "") + '</div>' +
      '<div class="sheet-actions"><button class="btn primary grow" data-act="save">Save</button><button class="btn" data-act="cancel">Cancel</button>' +
      (e.isNew ? "" : '<button class="btn danger" data-act="del">Delete day</button>') + '</div></div></div>';
  }
  // six scroll wheels: start hour, minute (5 min steps), AM/PM, then the same for the end
  function tod(ms) { var d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); }
  // the picker works in 5 minute steps: a start goes up to the next step and an end back to the last one (Jensen, Jan 1 2027),
  // so an entry never grows into the one before or after it. (Half a second of slack for times read back from the sheet.)
  var FIVE = 5 * M;
  function upFive(ms) { return Math.ceil((ms - 500) / FIVE) * FIVE; }
  function downFive(ms) { return Math.floor((ms + 500) / FIVE) * FIVE; }
  function renderPicker() {
    var e = editing, x = e.rows[e.picker], defS = x.t === "sleep" ? 22 * 60 : 8 * 60, defE = x.t === "sleep" ? 6 * 60 : 9 * 60;
    var ra = x.a == null ? null : upFive(x.a), rb = x.b == null ? null : downFive(x.b);
    if (ra != null && rb != null && rb <= ra) rb = ra + FIVE;   // too short to round inward: show one step
    var s = ra == null ? defS : tod(ra), en = rb == null ? (ra == null ? defE : (s + 60) % 1440) : tod(rb);
    e.shown = { a: ra, s: s, en: en };   // what the wheels started on, so a time nobody moved can keep its exact value
    function wheel(id, items, idx) { return '<div class="wheel" id="' + id + '" data-idx="' + idx + '" role="listbox" aria-label="' + id + '">' + items.map(function (t) { return '<div>' + t + '</div>'; }).join("") + '</div>'; }
    var hrs = [], mins = [];
    for (var h = 1; h <= 12; h++) hrs.push(h);
    for (var m = 0; m < 60; m += 5) mins.push(pad(m));
    function trio(p, t) { var h24 = Math.floor(t / 60), h12 = h24 % 12 === 0 ? 12 : h24 % 12; return wheel(p + "h", hrs, h12 - 1) + wheel(p + "m", mins, (t % 60) / 5) + wheel(p + "a", ["AM", "PM"], h24 >= 12 ? 1 : 0); }
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="Set times">' +
      '<h2>' + (x.t ? TYPE_NAME[x.t] : "Entry") + '</h2>' +
      '<div class="wheel-cap"><span class="label">Start</span><span class="label">End</span></div>' +
      '<div class="wheels"><div class="wtrio">' + trio("ps", s) + '</div><div class="wdash">–</div><div class="wtrio">' + trio("pe", en) + '</div></div>' +
      '<div class="err" id="sheet-err"></div>' +
      '<div class="sheet-actions"><button class="btn primary grow" data-act="pk-save">Save</button><button class="btn" data-act="pk-cancel">Cancel</button></div>' +
      '<div><button class="link-btn" data-act="pk-open">No end, still running</button></div>' +
      '</div></div>';
    root.querySelectorAll(".wheel").forEach(function (w) { w.scrollTop = (+w.getAttribute("data-idx")) * 40; });
  }
  function wheelVal(id) { var w = $(id); return Math.max(0, Math.round(w.scrollTop / 40)); }
  // Save on the times saves the whole day (Jan 2 2027; it used to need a second Save on the day). If the day can't be
  // saved yet (a type is missing, two entries overlap), saveSheet shows the day with the reason.
  function savePicker(running) {
    var e = editing, x = e.rows[e.picker];
    function t(p) { var h = (wheelVal(p + "h") + 1) % 12 + (wheelVal(p + "a") ? 12 : 0); return h * 60 + wheelVal(p + "m") * 5; }
    var ts = t("ps"), te = t("pe"), base = keyToDate(e.key), sh = e.shown;
    if (!running && x.a != null && x.b != null && ts === sh.s && te === sh.en) { e.picker = null; saveSheet(); return; }   // nothing moved: leave it exactly as it was
    if (running && x.a != null && ts === sh.s) { x.b = null; x.run = true; e.picker = null; saveSheet(); return; }
    // a night's sleep starts the evening before the day it is filed under
    if (x.t === "sleep") { if (ts >= 12 * 60) base.setDate(base.getDate() - 1); }
    else if (x.a != null) base = keyToDate(dayKey(x.a));
    var a = new Date(base); a.setHours(Math.floor(ts / 60), ts % 60, 0, 0);
    if (x.t !== "sleep" && x.a != null && dayKey(sh.a) !== dayKey(x.a)) {   // 11:58 PM was shown as 12:00 AM: that is the next day
      var nx = new Date(a); nx.setDate(nx.getDate() + 1); if (Math.abs(nx - x.a) < Math.abs(a - x.a)) a = nx;
    }
    if (running) { x.a = a.getTime(); x.b = null; x.run = true; e.picker = null; saveSheet(); return; }
    if (te === ts) { $("sheet-err").textContent = "End must be different from start."; return; }
    x.a = a.getTime(); x.b = x.a + (((te - ts) + 1440) % 1440) * M; x.run = false;
    e.picker = null; saveSheet();
  }
  function readSheet() {   // counts only: the entries live in editing.rows
    var e = editing; if (!e || !$("sh-w")) return;
    var wv = parseInt($("sh-w").value, 10);
    e.water = isNaN(wv) ? 0 : Math.max(0, Math.min(12, wv));
    e.med = !!($("sh-med") && $("sh-med").checked);
    e.vit = !!($("sh-vit") && $("sh-vit").checked);
    var wn = parseInt($("sh-wo").value, 10); e.wo = isNaN(wn) ? 0 : Math.max(0, Math.min(5, wn));
    e.chk = {}; NAPBOX.map(function (x) { return x[0]; }).forEach(function (k) { if ($("ck-" + k).checked) e.chk[k] = true; });
    if (((state.days[e.key] || {}).chk || {}).plants) e.chk.plants = true;   // not hers to edit, but it is shared with the other wheel
    e.rooms = {}; ROOMS.forEach(function (nm, i) { if ($("rm-" + i).checked) e.rooms["r" + i] = true; });
  }
  function saveSheet() {
    readSheet();
    var e = editing, err = "", now = Date.now();
    var bad = e.rows.filter(function (x) { return !rowDone(x); });
    if (bad.length) { renderSheet("Finish or remove the entries at the top (they are missing a type or a time)."); return; }
    // no two entries may overlap (a break sits inside work, and Lord Time can ride along on a train commute)
    var chk = e.rows.filter(function (x) { return !(x.src && x.src.side); });
    for (var i = 0; i < chk.length && !err; i++) for (var j = i + 1; j < chk.length && !err; j++) {
      var p = chk[i], q = chk[j], pb = p.b == null ? now : p.b, qb = q.b == null ? now : q.b;
      if (p.a < qb && q.a < pb) err = TYPE_NAME[p.t] + " (" + rangeText(p) + ") overlaps " + TYPE_NAME[q.t] + " (" + rangeText(q) + ").";
    }
    if (err) { renderSheet(err); return; }
    ui.undo = [];
    var rows = e.rows.slice().sort(function (x, y) { return x.a - y.a; });
    var data = { date: e.key, punches: [], breaks: [], nap: [], acts: [], leftHome: e.leftHome, backHome: e.backHome, bed: null, wake: null, sleeps: [], water: e.water, cpause: e.cpause || null, shift: e.shift == null ? null : e.shift, spec: e.spec || null, napItem: e.napItem, chk: e.chk, rooms: e.rooms || {}, med: !!e.med, vit: !!e.vit, wo: e.wo || 0 };
    function act(x, k, extra) { var o = x.src && x.src.k === k ? clone(x.src) : {}; o.k = k; o["in"] = x.a; o.out = x.b; Object.keys(extra || {}).forEach(function (n) { o[n] = extra[n]; }); data.acts.push(o); }
    rows.forEach(function (x) {
      if (x.t === "sleep") { if (data.bed == null) { data.bed = x.a; data.wake = x.b; } else data.sleeps.push({ bed: x.a, wake: x.b }); }
      else if (x.t.indexOf("nap:") === 0) act(x, x.t.slice(4));
      else if (x.t === "lord") act(x, "lord");
      else if (x.t === "exercise") act(x, "exercise");
    });
    // left home / got home follow the commute entries, like the wheel does
    state.days[e.key] = data;
    if (isEmptyDay(data)) delete state.days[e.key];
    var key = e.key; editing = null; renderSheet(); renderAll();
    writeDay(key, data);
  }
  // Delete day (working since Jan 2 2027): asks first, and takes only what this person logged. The napkin ticks are shared, so
  // they stay, and so does her shift. Undo brings it all back.
  function askDelete() {
    readSheet();
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="Delete this day?"><h2>Delete ' + dayLabel(editing.key) + '?</h2>' +
      '<div class="note">Your entries, water, meds, vitamins and workouts for this day will be deleted. The napkin ticks (you both share them) and your shift stay.</div>' +
      '<div class="sheet-actions"><button class="btn danger grow" data-act="del-yes">Delete</button><button class="btn grow" data-act="del-no">Keep</button></div></div></div>';
  }
  function deleteDay() {
    var key = editing.key; editing = null; renderSheet();
    tx(function (get) {
      var d = get(key), kept = { date: key, chk: d.chk || {}, rooms: d.rooms || {}, shift: d.shift == null ? null : d.shift, spec: d.spec || null };
      Object.keys(d).forEach(function (n) { delete d[n]; });
      Object.assign(d, norm(kept));
    }, "Deleted " + dayLabel(key));
  }

  /* ---------- events ---------- */
  $("undo-btn").addEventListener("click", undoLast);
  $("step-panel").addEventListener("click", function (ev) { var g = ev.target.closest("[data-do]"); if (g) doAction(g.getAttribute("data-do")); });
  $("dial").addEventListener("click", function (ev) { var g = ev.target.closest("[data-do]"); if (g) doAction(g.getAttribute("data-do")); });
  $("dial").addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { var g = ev.target.closest("[data-do]"); if (g) { ev.preventDefault(); doAction(g.getAttribute("data-do")); } } });
  $("add-day").addEventListener("click", function () {
    var now = Date.now();
    editing = { key: dayKey(now), isNew: true, picking: true, punches: [], breaks: [] };
    // date picker first
    $("sheet-root").innerHTML = '<div class="sheet-back" id="sheet-back"><div class="sheet" role="dialog" aria-label="Pick a day"><h2>Add or fix a day</h2>' +
      '<div class="field"><label class="label" for="pick-date">Date</label><input type="date" id="pick-date" value="' + dayKey(now) + '"></div>' +
      '<div class="sheet-actions"><button class="btn primary grow" data-act="pick">Continue</button><button class="btn" data-act="cancel">Cancel</button></div></div></div>';
  });
  $("recent").addEventListener("click", function (ev) { var k = ev.target.getAttribute("data-edit"); if (k) openSheet(k); });
  $("sheet-root").addEventListener("change", function (ev) {
    var sk = ev.target.getAttribute("data-sp"); if (sk && planning) { readPlanSlots(); $("sp-l" + sk).textContent = specLen(planning.spec[sk]); return; }
    var t = ev.target;
    if (editing && t.getAttribute("data-rt") != null) {
      readSheet();
      var r = editing.rows[+t.getAttribute("data-rt")]; r.t = t.value;
      renderSheet();
    }
  });
  $("sheet-root").addEventListener("click", function (ev) {
    var t = ev.target;
    if (t.id === "sheet-back") { editing = null; planning = null; renderSheet(); return; }
    var act = t.getAttribute("data-act");
    if (act === "cancel") { editing = null; renderSheet(); }
    else if (act === "cs-save") saveStart();
    else if (act === "plan-past") { readPlanSlots(); if (planning) { planning.showPast = !planning.showPast; renderPlanner(); } }
    else if (act === "plan-opts") { readPlanSlots(); if (planning) { planning.showOpts = !planning.showOpts; renderPlanner(); } }
    else if (act === "plan-addslot") { readPlanSlots(); if (planning && planning.slots.length < 12) { planning.slots.push({ n: "Shift " + (planning.slots.length + 1), s: "09:00", e: "17:00" }); renderPlanner(); } }
    else if (act === "plan-rmslot") { readPlanSlots(); if (planning && planning.slots.length > 1) { planning.slots.pop(); renderPlanner(); } }
    else if (act === "plan-save") savePlanner();
    else if (act === "plan-cancel") { planning = null; $("sheet-root").innerHTML = ""; }
    else if (t.closest && t.closest("[data-pk]")) { var pk = t.closest("[data-pk]").getAttribute("data-pk").split("|"); readPlanSlots(); var was = planning.days[pk[0]];
      if (pk[1] === "special") { var ws = planning.slots[was]; if (!planning.spec[pk[0]]) planning.spec[pk[0]] = ws ? { s: ws.s, e: ws.e } : { s: "09:00", e: "17:00" }; }   // starts from the shift it replaces
      planning.days[pk[0]] = pk[1] === "special" ? "special" : +pk[1] < 0 ? null : +pk[1]; var sc = ev.target.closest(".sheet"), st0 = sc ? sc.scrollTop : 0; renderPlanner(); var sc2 = root.querySelector(".sheet"); if (sc2) sc2.scrollTop = st0; }
    else if (act === "ex-save") saveMeasure();
    else if (act === "ex-skip") { ui.measure = null; $("sheet-root").innerHTML = ""; }
    else if (t.getAttribute("data-cs-adj")) {
      var inp = $("cs-in"), base = fromLocalInput(inp.value);
      if (!isNaN(base)) inp.value = toLocalInput(base + parseInt(t.getAttribute("data-cs-adj"), 10) * M);
    }
    else if (act === "pick") { var v = $("pick-date").value; if (v) openSheet(v); }
    else if (act === "save") saveSheet();
    else if (act === "del") askDelete();
    else if (act === "del-yes") deleteDay();
    else if (act === "del-no") renderSheet();
    else if (act === "pk-save") savePicker(false);
    else if (act === "pk-open") savePicker(true);
    else if (act === "pk-cancel") { editing.picker = null; renderSheet(); }
    else if (t.getAttribute("data-add") === "r") { readSheet(); editing.rows.push({ t: "", a: null, b: null }); renderSheet(); }
    else if (t.getAttribute("data-pick") != null) { readSheet(); editing.picker = +t.getAttribute("data-pick"); renderSheet(); }
    else if (t.getAttribute("data-rm-r") != null) { readSheet(); editing.rows.splice(+t.getAttribute("data-rm-r"), 1); renderSheet(); }
  });

  /* ---------- boot ---------- */
  function showBanner(msg) { var b = $("banner"); b.textContent = msg; b.hidden = false; }
  function syncSettingsInputs() {
  }

  var napRef = null, shared = {}, sharedReady = false, rawDays = {}, rawReady = false, seeded = false;
  var SHK = ["plants", "sched", "budget", "meals", "logistics"];
  function pickShared(c) { var o = {}; SHK.forEach(function (k) { if (c && c[k]) o[k] = c[k]; }); return o; }
  function mergeDays() {
    if (!rawReady) return;
    var next = {};
    Object.keys(rawDays).forEach(function (k) { next[k] = rawDays[k]; });
    Object.keys(shared).forEach(function (k) {
      var sh = shared[k], b = next[k] ? Object.assign({}, next[k]) : { date: k, punches: [], breaks: [], nap: [], acts: [] };
      var own = Object.assign({}, b.chk || {}); SHK.forEach(function (k) { delete own[k]; }); b.chk = Object.assign(own, pickShared(sh.chk)); b.rooms = sh.rooms || {}; next[k] = b;
    });
    state.days = next; state.ready = true; renderAll();
  }
  function napSame(a, b) { return JSON.stringify(a || {}) === JSON.stringify(b || {}); }
  function napSync(key, data) {
    var sh = shared[key], chk = pickShared(data.chk), rooms = data.rooms || {};
    if (!sh && !Object.keys(chk).length && !Object.keys(rooms).length) return Promise.resolve();
    if (sh && napSame(sh.chk, chk) && napSame(sh.rooms, rooms)) return Promise.resolve();
    shared[key] = { chk: chk, rooms: rooms };
    return napRef.doc(key).set({ date: key, chk: chk, rooms: rooms, updatedAt: Date.now() })["catch"](function (e) { toast("Could not share napkin checks: " + ((e && e.message) || "error")); });
  }
  // one time per load: publish recent napkin checks that existed before sharing started
  function seedShared() {
    if (seeded || !rawReady || !sharedReady) return;
    seeded = true;
    var keys = Object.keys(rawDays).sort().slice(-14);
    keys.forEach(function (k) {
      var d = rawDays[k];
      if (shared[k] || !(Object.keys(pickShared(d.chk)).length || Object.keys(d.rooms || {}).length)) return;
      napSync(k, d)["catch"](function () {});
    });
  }
  function startSync() {
    var run = runNo;
    daysRef = state.db.doc(state.base).collection("days");
    configRef = state.db.doc(state.base + "/config/main");
    napRef = state.db.doc(state.napBase).collection("napkin");
    napRef.limit(1000).onSnapshot(function (snap) {
      if (run !== runNo) return;
      var nx = {};
      snap.docs.forEach(function (d) { var v = d.data(); if (v) nx[d.id] = v; });
      shared = nx; sharedReady = true; mergeDays(); seedShared();
    }, function () { sharedReady = true; mergeDays(); });
    daysRef.orderBy("date", "desc").limit(1000).onSnapshot(function (snap) {
      if (run !== runNo) return;
      var next = {};
      snap.docs.forEach(function (d) { var v = d.data(); if (v) next[d.id] = v; });
      rawDays = next; rawReady = true; mergeDays(); seedShared();
    }, function (e) { showBanner("Sync stopped (" + (e && e.code) + "). Reload the page to reconnect."); });
    state.db.doc(state.base + "/meta/mate").onSnapshot(function (snap) {   // Jensen's sleep, from sync.js
      if (run !== runNo) return;
      var v = snap.exists && snap.data(); mateSleep = (v && v.sleep) || []; renderAll();
    }, function () {});
    configRef.onSnapshot(function (snap) {
      if (run !== runNo) return;
      var v = snap.exists && snap.data();
      if (v) state.config = { goal: 8, cap: 9, sleepGood: v.sleepGood > 0 ? v.sleepGood : 7, sleepOk: v.sleepOk > 0 ? v.sleepOk : 6, slots: Array.isArray(v.slots) && v.slots.length >= 1 && v.slots.length <= 12 ? v.slots : defaultSlots() };
      if (false) state.config = { goal: v.goal, cap: v.cap, sleepGood: v.sleepGood > 0 ? v.sleepGood : 7, sleepOk: v.sleepOk > 0 ? v.sleepOk : 6, otWeek: v.otWeek > 0 ? v.otWeek : 42, otYellow: v.otYellow > 0 ? v.otYellow : 30, otRed: v.otRed > 0 ? v.otRed : 40, bankStart: v.bankStart || null, bankBase: typeof v.bankBase === "number" ? v.bankBase : 0 };
      state.cfgLoaded = true; syncSettingsInputs(); renderAll();
    }, function () { state.cfgLoaded = true; });
  }

  // practice mode (the Both tab, Jensen, Dec 31 2026): the wheel runs on db, a throwaway copy, with its locks open.
  // Nothing of it is kept: on the way out the real data is read again and the undo list and any open sheet are dropped.
  function setPractice(on, db) {
    runNo++; state.practice = !!on; state.db = db;
    state.ready = false; state.cfgLoaded = false; rawReady = false; sharedReady = false; shared = {}; rawDays = {};   // nothing can be tapped or saved until the other copy is in
    ui.undo = []; ui.sub = null; ui.sig = ""; ui.measure = null; editing = null; planning = null; $("sheet-root").innerHTML = ""; $("toast").hidden = true;
    startSync();
  }

  syncSettingsInputs(); renderAll();
  setInterval(renderTop, 1000);
  setInterval(function () { renderWeek(); renderRecent(); }, 60000);


  return { start: function (env) { state.db = env.db; state.uid = env.uid; state.base = env.base; state.napBase = env.napBase; startSync();  }, banner: showBanner, setPractice: setPractice };

}
