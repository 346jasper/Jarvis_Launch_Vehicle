/* sync.js: reads the sheet "2027 and Beyond" and fills the wheels' in-memory database (sheetdb.js).
   Reads on open and every Settings B24 seconds. Each log tab is read only from the first row dated in
   the last 8 days (today and the 7 days before), plus anything dated later (Haley's planned shifts,
   tonight's sleep). Which row that is gets worked out from column A on open and every 10 minutes.
   Shifts is read from 30 days back (milestone 4): Haley's planner edits past shifts that far back. */
(function (root) {
  "use strict";
  var T = root.HelmTranslate;
  var DAYS_BACK = 7;                // today and the 7 days before = the last 8 days
  var SHIFT_DAYS_BACK = 30;         // Haley's past-shift editor goes back 30 days
  var START_ROWS_EVERY = 10 * 60000;
  var LOGS = [                      // tab, last column, what the translator calls it
    { tab: "Time Log", last: "Q", name: "timeRows" },
    { tab: "Napkin Log", last: "P", name: "napkinRows" },
    { tab: "Daily", last: "I", name: "dailyRows" },
    { tab: "Shifts", last: "E", name: "shiftRows", back: SHIFT_DAYS_BACK }
  ];
  // the names each wheel writes to Time Log C; checked against the Activities tab on every read
  var NEEDS = {
    j: ["Sleep", "Exercise", "Lord Time", "Work", "Break", "Commute", "House check", "Schedule", "Budget", "Meal prep", "Logistics", "Create", "Future", "Peace Time"],
    h: ["Sleep", "Plan Time", "Lord Time", "Exercise", "Work", "Commute", "House check", "Schedule", "Budget", "Meal prep", "Logistics", "Create", "Future"]
  };

  var q = root.HelmSheets.q;
  function cutoffSerial(now, back) { var d = new Date(now); d.setDate(d.getDate() - (back == null ? DAYS_BACK : back)); return T.keyToSerial(T.dayKey(d.getTime())); }

  function create(opts) {
    // opts: api, db, onData(info), onError(err), writer (optional, from milestone 2: see writer.js)
    var sheets = root.HelmSheets.make(opts.api);
    function batchGet(api, ranges) { return sheets.batchGet(ranges); }
    var W = opts.writer || null;
    var starts = null, startsAt = 0, busy = false, timer = null, everyMs = 45000, stopped = false;

    function findStarts(now) {
      return batchGet(opts.api, LOGS.map(function (L) { return q(L.tab, "A2:A"); })).then(function (cols) {
        starts = cols.map(function (col, li) {
          var cut = cutoffSerial(now, LOGS[li].back);
          for (var i = 0; i < col.length; i++) { var v = col[i] && col[i][0]; if (typeof v === "number" && v >= cut) return i + 2; }
          return col.length + 2;   // nothing recent yet: start where the next row will go
        });
        startsAt = now;
      });
    }
    function read(forceStarts) {
      var now = Date.now(), gen0 = W ? W.gen() : 0;
      var pre = forceStarts || !starts || now - startsAt > START_ROWS_EVERY ? findStarts(now) : Promise.resolve();
      return pre.then(function () {
        var ranges = ["Settings!B1:B38", "Activities!A2:B", q("Shift Types", "A2:D")].concat(LOGS.map(function (L, i) { return q(L.tab, "A" + starts[i] + ":" + L.last); }));
        return batchGet(opts.api, ranges);
      }).then(function (v) {
        // a save ran while this was being read: what came back may be from before it, so read again
        if (W && (W.gen() !== gen0 || !W.idle())) { var e = new Error("stale"); e.stale = true; throw e; }
        var settings = v[0].map(function (r) { return r[0]; }), acts = v[1], cut = cutoffSerial(now), shiftCut = cutoffSerial(now, SHIFT_DAYS_BACK), logs = {};
        var types = v[2].map(function (r, j) { var c = r.slice(); c._row = j + 2; return c; });
        var all = {};
        LOGS.forEach(function (L, i) {
          all[L.name] = v[3 + i].map(function (r, j) { var c = r.slice(); c._row = starts[i] + j; return c; });
          var lc = L.back ? shiftCut : cut;
          logs[L.name] = all[L.name].filter(function (c) { return typeof c[0] === "number" && c[0] >= lc; });
        });
        // the writer keeps its own copy of every row read (with its row number, older dates included:
        // the hour bank adds rows for past days at the bottom) and works out the hour bank
        var bank = W ? W.ingest({ settings: settings, logs: all, types: types, cut: cut, shiftCut: shiftCut, at: now }) : null;
        var people = { j: String(settings[7] || "").trim(), h: String(settings[8] || "").trim() };
        var accounts = { j: String(settings[24] || "").trim().toLowerCase(), h: String(settings[25] || "").trim().toLowerCase() };
        var out = { settings: settings, people: people, accounts: accounts, wheels: {}, problems: [], at: now,
          refreshSec: Math.max(30, Math.min(60, typeof settings[23] === "number" ? settings[23] : 45)) };
        if (String(settings[6] || "").trim() !== "Work") out.problems.push("Settings B7 says \"" + settings[6] + "\" but the wheels log work as \"Work\".");
        ["j", "h"].forEach(function (w) {
          var have = {}; acts.forEach(function (r) { if (String(r[1] || "").trim() === people[w]) have[String(r[0] || "").trim()] = true; });
          var missing = NEEDS[w].filter(function (n) { return !have[n]; });
          var res = T.fromSheet({ person: people[w], wheel: w, timeRows: logs.timeRows, dailyRows: logs.dailyRows, napkinRows: logs.napkinRows,
            shiftRows: logs.shiftRows, shiftTypes: types, settings: settings, bank: w === "j" && bank ? bank : null });
          if (missing.length) res.problems.unshift("Activities has no row for " + people[w] + ": " + missing.join(", ") + ".");
          out.wheels[w] = res;
          var base = "household/main/profiles/" + w;
          opts.db.put(base + "/meta/migrated", { at: 0, note: "history moves from the artifact in milestone 5" });
          opts.db.put(base + "/config/main", res.config);
          // Haley's percentage takes her sleep to be the same as Jensen's (Jan 2 2027): his sessions, for her wheel to read only
          if (w === "h") {
            var jd = out.wheels.j.days, sl = [];
            Object.keys(jd).sort().forEach(function (k) { [{ bed: jd[k].bed, wake: jd[k].wake }].concat(jd[k].sleeps || []).forEach(function (x) { if (x.bed != null) sl.push([x.bed, x.wake == null ? null : x.wake]); }); });
            opts.db.put(base + "/meta/mate", { sleep: sl });
          }
          // the shared napkin goes in before the days: if a wheel saves in between, its day then already has the
          // other phone's new ticks (re-saving a tick that is on the sheet changes nothing), never the old ones
          opts.db.putCollection("household/main/napkin", res.napkin);   // the same shared rows for both wheels
          opts.db.putCollection(base + "/days", res.days);
        });
        return out;
      });
    }
    var again = false, againStarts = false;
    function tick(forceStarts) {
      if (stopped) return;
      if (busy) { again = true; againStarts = againStarts || !!forceStarts; return; }   // asked for while reading: read once more right after
      busy = true;
      read(forceStarts).then(function (info) { busy = false; everyMs = info.refreshSec * 1000; opts.onData(info); after(); },
        function (e) {
          busy = false;
          if (e && e.stale) { clearTimeout(timer); timer = setTimeout(function () { tick(); }, 1500); return; }
          opts.onError(e); after();
        });
    }
    function after() {
      if (again) { var f = againStarts; again = false; againStarts = false; clearTimeout(timer); tick(f); return; }
      schedule();
    }
    function schedule() { clearTimeout(timer); if (!stopped) timer = setTimeout(function () { tick(); }, everyMs); }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { clearTimeout(timer); tick(); } });
    tick();   // the first read, right away
    return { now: function (forceStarts) { clearTimeout(timer); tick(forceStarts); }, stop: function () { stopped = true; clearTimeout(timer); }, restart: function () { stopped = false; clearTimeout(timer); tick(); } };
  }
  root.HelmSync = { create: create, _cutoffSerial: cutoffSerial };
})(this);
