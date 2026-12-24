/* sheetapi.js: the few Google Sheets API calls the site makes, on the sheet "2027 and Beyond".
   Every call goes through Google.api (google.js), which adds the sign-in token.
   Values are read as serial numbers (UNFORMATTED_VALUE, SERIAL_NUMBER) and written RAW, so dates and
   times stay plain serial numbers in the sheet's time zone. */
(function (root) {
  "use strict";
  var SHEET_ID = "1j2c9xh1gc3GYHBzaz-3km4DFmtxlvEnE0hdeNQev70s";
  var BASE = "https://sheets.googleapis.com/v4/spreadsheets/" + SHEET_ID;

  function q(tab, range) { return "'" + tab.replace(/'/g, "''") + "'!" + range; }
  function json(body) { return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }; }

  // Google allows about 60 reads a minute per person (Dec 24: answering cards quickly hit it). A "too many" (429) is
  // waited out and tried again, up to about a minute in all; nothing was done by the refused call, so a retry can't double a write.
  var WAITS = [5, 10, 15, 30];   // seconds before each new try
  var CACHE_MS = 5000, GRID_MS = 600000;

  function make(api0) {
    var ids = null, grid = null, cache = {}, onWait = null, writes = 0;   // writes: counts writes begun, so a read that overlapped one isn't kept
    function wait(sec) {
      return new Promise(function (res) {
        var left = sec;
        (function tick() { if (onWait) try { onWait(left); } catch (e) {} if (left <= 0) return res(); left--; setTimeout(tick, 1000); })();
      });
    }
    function api(url, init) {
      if (init && init.method === "POST") { cache = {}; writes++; }   // a write: nothing read before it may stand in for a read after it
      function attempt(n) {
        return api0(url, init).catch(function (e) {
          if (!(e && e.code === 429)) throw e;
          if (n >= WAITS.length) {
            var e2 = new Error("Google's limit of about 60 reads a minute was still full after a minute of waiting. Wait a minute and tap again"); e2.code = 429; throw e2;
          }
          return wait(WAITS[n]).then(function () { return attempt(n + 1); });
        });
      }
      return attempt(0);
    }
    return {
      q: q,
      // the page's waiting line: fn(seconds left) while a "too many" is waited out, 0 when it tries again
      onWait: function (fn) { onWait = fn; },
      // several ranges in one request; each comes back as a list of rows. Every read is kept for a few seconds:
      // opts.cached lets a caller use it instead of reading again (the reload's one combined read feeds the Cover and the rings).
      // A save's fresh read never passes cached.
      batchGet: function (ranges, opts) {
        var now = Date.now();
        if (opts && opts.cached && ranges.every(function (r) { return cache[r] && now - cache[r].at < CACHE_MS; }))
          return Promise.resolve(ranges.map(function (r) { return cache[r].v; }));
        var url = BASE + "/values:batchGet?" + ranges.map(function (r) { return "ranges=" + encodeURIComponent(r); }).join("&") +
          "&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS";
        var w0 = writes;
        return api(url).then(function (j) {
          var out = (j.valueRanges || []).map(function (vr) { return vr.values || []; }), at = Date.now();
          if (writes === w0) ranges.forEach(function (r, i) { cache[r] = { v: out[i] || [], at: at }; });
          return out;
        });
      },
      // a range from a read in the last few seconds, or null
      cached: function (range) { var c = cache[range]; return c && Date.now() - c.at < CACHE_MS ? c.v : null; },
      // data: [{range, values}] written in one request (all or nothing)
      batchUpdate: function (data) {
        if (!data.length) return Promise.resolve(null);
        return api(BASE + "/values:batchUpdate", json({ valueInputOption: "RAW", data: data }));
      },
      // adds one row after the last row of the tab's table and says which row it went to.
      // OVERWRITE fills the first empty row (keeping that row's date formats) instead of inserting one;
      // one row per call means it can never run into a row below a gap.
      appendRow: function (tab, lastCol, cells) {
        var url = BASE + "/values/" + encodeURIComponent(q(tab, "A1:" + lastCol)) + ":append?valueInputOption=RAW&insertDataOption=OVERWRITE&includeValuesInResponse=false";
        return api(url, json({ values: [cells] })).then(function (j) {
          var m = /![A-Z]+(\d+)/.exec((j.updates && j.updates.updatedRange) || "");
          if (!m) throw new Error("the sheet didn't say where the new row went");
          return +m[1];
        });
      },
      // ---- for the Crow's Nest (its data module contract): formatted reads, USER_ENTERED writes ----
      // one range as the sheet shows it ("$6,210", "Aug 2026", "2026-11-27"); trailing empty rows left off by the API
      getFormatted: function (range) {
        var url = BASE + "/values:batchGet?ranges=" + encodeURIComponent(range) + "&valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS";
        return api(url).then(function (j) { var vr = (j.valueRanges || [])[0]; return (vr && vr.values) || []; });
      },
      // writes typed text the way a person typing would (so "2026-11-30 20:15" becomes a date-time)
      writeEntered: function (range, values) {
        return api(BASE + "/values:batchUpdate", json({ valueInputOption: "USER_ENTERED", data: [{ range: range, values: values }] }));
      },
      // appendRow, but USER_ENTERED (a "2026-11-30" date string becomes a date). One row per call, OVERWRITE, like appendRow.
      appendEntered: function (tab, lastCol, cells) {
        var url = BASE + "/values/" + encodeURIComponent(q(tab, "A1:" + lastCol)) + ":append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE&includeValuesInResponse=false";
        return api(url, json({ values: [cells] })).then(function (j) {
          var m = /![A-Z]+(\d+)/.exec((j.updates && j.updates.updatedRange) || "");
          if (!m) throw new Error("the sheet didn't say where the new row went");
          return +m[1];
        });
      },
      // the numeric id of each tab (needed to delete rows)
      sheetIds: function () {
        if (ids) return Promise.resolve(ids);
        return api(BASE + "?fields=" + encodeURIComponent("sheets.properties(sheetId,title)")).then(function (j) {
          ids = {}; (j.sheets || []).forEach(function (s) { ids[s.properties.title] = s.properties.sheetId; }); return ids;
        });
      },
      // each tab's id and current height, read fresh every time (tabs grow; the Purser's save adds rows when a write needs them)
      sheetGrid: function () {
        if (grid && Date.now() - grid.at < GRID_MS) return Promise.resolve(grid);   // tabs only grow, and a growth forgets it
        return api(BASE + "?fields=" + encodeURIComponent("sheets.properties(sheetId,title,gridProperties.rowCount)")).then(function (j) {
          var g = { ids: {}, rows: {} };
          (j.sheets || []).forEach(function (s) { var p = s.properties; g.ids[p.title] = p.sheetId; g.rows[p.title] = (p.gridProperties || {}).rowCount; });
          ids = g.ids; g.at = Date.now(); grid = g; return g;
        });
      },
      // several structural changes in one request, all or nothing (the Purser's Reconcile, Round 3: cells by row + row deletes)
      structural: function (requests) {
        if (!requests.length) return Promise.resolve(null);
        var grows = requests.some(function (r) { return r.appendDimension; });
        return api(BASE + ":batchUpdate", json({ requests: requests })).then(function (j) { if (grows) grid = null; return j; }, function (e) {
          if (/grid limits/i.test((e && e.message) || "")) grid = null;   // someone shrank a tab by hand: look again next time
          throw e;
        });
      },
      // deletes whole rows (sheet row numbers, 1 = header). Bottom first, in one request, so the numbers stay right.
      deleteRows: function (tab, rows) {
        if (!rows.length) return Promise.resolve(null);
        return this.sheetIds().then(function (map) {
          if (map[tab] == null) throw new Error("no tab named " + tab);
          var reqs = rows.slice().sort(function (a, b) { return b - a; }).map(function (r) {
            if (!(r >= 2)) throw new Error("refusing to delete row " + r);
            return { deleteDimension: { range: { sheetId: map[tab], dimension: "ROWS", startIndex: r - 1, endIndex: r } } };
          });
          return api(BASE + ":batchUpdate", json({ requests: reqs }));
        });
      }
    };
  }
  root.HelmSheets = { make: make, q: q, SHEET_ID: SHEET_ID };
})(this);
