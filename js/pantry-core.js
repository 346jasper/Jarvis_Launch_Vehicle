/* pantry-core.js: the rules of The Pantry (Galley, P8): when each thing we buy runs out. Pure, Node-loadable.
   Sheet: Supplies (A Item, B Unit, C Stopped) and Supply Log (A Date, B Item, C Left, D Bought, E Price, F Vendor, G Entered by).
   Jensen, Dec 29 2026: the use rate comes only from purchases, averaged over the last 10; anything opened or cooked counts as used.
   Rate = everything bought from the oldest of the last 10 purchases up to, not including, the newest / the days between them.
   "Left" never feeds the rate: it is pre-filled with our own estimate, so it would only teach the rate itself. */
(function (root) {
  "use strict";
  var ITEMS = "Supplies", LOG = "Supply Log", LAST_N = 10, SHOP_DAYS = 3, DAY = 86400000, EPOCH = Date.UTC(1899, 11, 30);
  var RANGES = ["'" + ITEMS + "'!A2:C", "'" + LOG + "'!A2:G"];
  function str(v) { return v == null ? "" : String(v).trim(); }
  function key(v) { return str(v).toLowerCase(); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function r2(x) { return Math.round((x + 1e-9) * 100) / 100; }
  function today(ms) { var d = new Date(ms); return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / DAY); }
  function dateText(serial, nowSerial) {
    var d = new Date(EPOCH + Math.floor(serial) * DAY), n = new Date(EPOCH + nowSerial * DAY);
    return d.toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric", timeZone: "UTC" }, d.getUTCFullYear() !== n.getUTCFullYear() ? { year: "numeric" } : {}));
  }

  function parseItems(rows) {
    return (rows || []).map(function (r, i) { return { row: i + 2, name: str(r[0]), unit: str(r[1]), stopped: !!str(r[2]) }; }).filter(function (x) { return x.name; });
  }
  function cells(r) { var c = (r || []).slice(0, 7); while (c.length < 7) c.push(""); return c; }
  // a row with no real date, no item, or no numbers can't be used; bad rows are counted so the page can say so
  function parseLog(rows) {
    var out = [], bad = [];
    (rows || []).forEach(function (r, i) {
      var c = cells(r); if (c.every(function (v) { return str(v) === ""; })) return;
      var num = function (v) { return str(v) === "" ? 0 : v; }, left = num(c[2]), bought = num(c[3]), price = str(c[4]) === "" ? null : c[4];
      if (!isNum(c[0]) || !str(c[1]) || !isNum(left) || !isNum(bought) || left < 0 || bought < 0 || (price !== null && (!isNum(price) || price < 0))) { bad.push(i + 2); return; }
      out.push({ row: i + 2, date: Math.floor(c[0]), item: str(c[1]), left: left, bought: bought, price: price, vendor: str(c[5]), by: str(c[6]), raw: c });
    });
    return { entries: out, bad: bad };
  }
  function byDate(a, b) { return a.date - b.date || a.row - b.row; }

  function stats(item, entries, now) {
    var mine = entries.filter(function (e) { return key(e.item) === key(item.name); }).sort(byDate);
    var s = { item: item, entries: mine, last: mine[mine.length - 1] || null, rate: null, purchases: 0, onHand: null, days: null, outOn: null, best: null, vendor: "", usual: null };
    var buys = [];   // two purchases on one day are one data point
    mine.forEach(function (e) {
      if (!(e.bought > 0)) return;
      var b = buys[buys.length - 1];
      if (b && b.date === e.date) b.qty += e.bought; else buys.push({ date: e.date, qty: e.bought });
    });
    buys = buys.slice(-LAST_N); s.purchases = buys.length;
    if (buys.length >= 2) {
      var used = 0; for (var i = 0; i < buys.length - 1; i++) used += buys[i].qty;
      s.rate = used / (buys[buys.length - 1].date - buys[0].date);
    }
    mine.filter(function (e) { return e.bought > 0; }).slice(-LAST_N).forEach(function (e) {
      if (!(e.price > 0)) return;
      var each = e.price / e.bought; if (!s.best || each < s.best.each) s.best = { each: each, vendor: e.vendor, date: e.date };
    });
    // the vendor to buy from: the most recent one (Jensen, Dec 30); nothing to assign by hand
    s.vendor = (mine.filter(function (e) { return e.bought > 0 && e.vendor; }).slice(-1)[0] || {}).vendor || "";
    var paid = mine.filter(function (e) { return e.bought > 0 && e.price > 0; }).slice(-1)[0]; s.lastEach = paid ? paid.price / paid.bought : null;
    if (buys.length) s.usual = buys.reduce(function (t, b) { return t + b.qty; }, 0) / buys.length;
    if (s.last) {
      var had = s.last.left + s.last.bought;
      s.onHand = s.rate ? Math.max(0, had - s.rate * Math.max(0, now - s.last.date)) : had;
      if (s.rate) { s.days = Math.floor(s.onHand / s.rate + 1e-6); s.outOn = s.last.date + Math.floor(had / s.rate + 1e-6); }
    }
    s.level = s.days == null ? (s.last && s.onHand === 0 ? "0" : "new") : String(Math.min(4, s.days));
    return s;
  }
  // soonest out first; items still learning come after, in name order
  function board(items, entries, now) {
    return items.filter(function (x) { return !x.stopped; }).map(function (x) { return stats(x, entries, now); }).sort(function (a, b) {
      var da = a.level === "0" ? 0 : a.days == null ? Infinity : a.days, db = b.level === "0" ? 0 : b.days == null ? Infinity : b.days;
      return da === db ? a.item.name.localeCompare(b.item.name) : da - db;
    });
  }
  // Shopping (Jensen, Dec 29 and 30): items with 3 days or less left, grouped by vendor, the most urgent vendor first; then low items
  // with no vendor yet; then items with fewer than 2 purchases, which have no estimate.
  function shopping(list) {
    var groups = [], none = [], unknown = [];
    list.forEach(function (s) {
      if (s.days == null) { unknown.push(s); return; }
      if (s.days > SHOP_DAYS) return;
      if (!s.vendor) { none.push(s); return; }
      var g = groups.filter(function (x) { return key(x.vendor) === key(s.vendor); })[0];
      if (!g) groups.push(g = { vendor: s.vendor, items: [] });
      g.items.push(s);
    });
    return { groups: groups, none: none, unknown: unknown };
  }
  function vendors(entries) {
    var seen = {}, out = [];
    entries.slice().sort(byDate).reverse().forEach(function (e) { if (e.vendor && !seen[key(e.vendor)]) { seen[key(e.vendor)] = 1; out.push(e.vendor); } });
    return out;
  }

  function toNum(v) { var t = str(v).replace(/[$,\s]/g, ""); return t === "" ? null : /^(\d+\.?\d*|\.\d+)$/.test(t) ? +t : NaN; }
  function checkEntry(f) {
    var left = toNum(f.left), bought = toNum(f.bought), price = toNum(f.price), err = [];
    if (left === null || isNaN(left)) err.push("Enter how much is left (0 is fine).");
    if (isNaN(bought)) err.push("Bought must be a number.");
    if (isNaN(price)) err.push("Price must be a number.");
    if (!err.length && price !== null && !(bought > 0)) err.push("A price needs an amount bought.");
    return { err: err, left: left, bought: bought || 0, price: price, vendor: str(f.vendor).slice(0, 60) };
  }
  function checkItem(name, unit, items) {
    var err = [];
    if (!str(name)) err.push("Name the item.");
    if (!str(unit)) err.push("Enter the unit you buy it in.");
    if (items.some(function (x) { return key(x.name) === key(name); })) err.push("That item is already in the Pantry" + (items.some(function (x) { return key(x.name) === key(name) && x.stopped; }) ? ", under Not tracking." : "."));
    return err;
  }
  function logRow(item, v, person, now) { return [now, item.name, v.left, v.bought, v.price === null ? "" : v.price, v.vendor, person]; }
  function editCells(e, v) {
    var next = [v.left, v.bought, v.price === null ? "" : v.price, v.vendor], L = "CDEF", out = [];
    next.forEach(function (n, i) { var old = e.raw[i + 2]; if ((old === "" || old == null ? (i < 2 ? 0 : "") : old) !== n) out.push({ range: "'" + LOG + "'!" + L[i] + e.row, values: [[n]] }); });
    return out;
  }
  function rowRange(e) { return "'" + LOG + "'!A" + e.row + ":G" + e.row; }
  function same(e, fresh) { var c = cells(fresh && fresh[0]); return c.every(function (v, i) { return str(v) === str(e.raw[i]); }); }
  function stopCell(item, on) { return [{ range: "'" + ITEMS + "'!C" + item.row, values: [[on ? "Yes" : ""]] }]; }

  var api = { ITEMS: ITEMS, LOG: LOG, RANGES: RANGES, LAST_N: LAST_N, today: today, dateText: dateText, r2: r2, key: key, parseItems: parseItems, parseLog: parseLog, stats: stats,
    board: board, shopping: shopping, vendors: vendors, checkEntry: checkEntry, checkItem: checkItem, logRow: logRow, editCells: editCells, rowRange: rowRange, same: same, stopCell: stopCell, byDate: byDate };
  root.PantryCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(this);
