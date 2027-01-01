/* wish-core.js: the Chartroom's Wish list rules, with no page and no network (tests/test-wish.js runs them in Node).
   Things we'd like to buy one day (Jensen, Dec 31 2026), worked like Bounty: post, edit, Got it with Undo, Put back.
   The Wish List tab (Spec, Wish List): A Title, B Vendor, C Price (dollars, blank = not known yet), D Need (1 to 5),
   E Posted by, F Posted, G Got, H Got by. Nothing here deletes a row, and nothing here touches the Ledger: a purchase is
   still typed on Scribe. Dates are sheet serial numbers, as in chartroom-core.js. */
(function (root) {
  "use strict";
  var K = root.ChartroomCore || (typeof require !== "undefined" ? require("./chartroom-core.js") : null);
  var P = root.PurserPlan || (typeof require !== "undefined" ? require("./purser-plan.js") : null);
  var TAB = "Wish List", LAST = "H", N = 8, FIRST_ROW = 2, MAX_TITLE = 80, MAX_VENDOR = 60;
  var NEED = ["Wish upon a star", "Can I?", "Please", "I'm begging", "Need"];   // rating 1 to 5 (Jensen's words)
  var DEFAULT_NEED = 3;
  var BUDGETS = ["Amazon", "Other Stores", "Entertainment"];                    // whose money left this month shows on top
  var COL = { title: 0, vendor: 1, price: 2, need: 3, by: 4, posted: 5, got: 6, gotBy: 7 }, LETTER = "ABCDEFGH";

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function blank(v) { return v === "" || v == null; }
  function str(v) { return blank(v) ? "" : String(v).replace(/\s+/g, " ").trim(); }
  function cells(r) { var c = (r || []).slice(0, N); while (c.length < N) c.push(""); return c; }
  function needOf(v) { var n = isNum(v) ? v : /^[1-5]$/.test(str(v)) ? +str(v) : 0; return n >= 1 && n <= 5 && Math.round(n) === n ? n : 0; }
  function needName(n) { return n ? NEED[n - 1] : "No rating"; }

  function parse(values) {
    var out = [];
    (values || []).forEach(function (r, i) {
      var c = cells(r); if (c.every(blank)) return;
      out.push({ row: FIRST_ROW + i, raw: c, title: str(c[COL.title]), vendor: str(c[COL.vendor]), cents: isNum(c[COL.price]) ? Math.round(c[COL.price] * 100) : null,
        need: needOf(c[COL.need]), by: str(c[COL.by]), posted: isNum(c[COL.posted]) ? c[COL.posted] : null,
        got: blank(c[COL.got]) ? null : c[COL.got], gotBy: str(c[COL.gotBy]) });
    });
    return out;
  }
  // most needed first, then the one waiting longest, then sheet order; a hand-typed row without a rating goes last
  function open(list) {
    return list.filter(function (c) { return c.got == null; }).sort(function (a, b) {
      return b.need - a.need || (a.posted == null ? 1e9 : a.posted) - (b.posted == null ? 1e9 : b.posted) || a.row - b.row;
    });
  }
  function gotten(list) {
    return list.filter(function (c) { return c.got != null; }).sort(function (a, b) { return (isNum(b.got) ? b.got : 0) - (isNum(a.got) ? a.got : 0) || b.row - a.row; });
  }
  function groups(list) {
    var o = open(list);
    return [5, 4, 3, 2, 1, 0].map(function (n) { return { need: n, cards: o.filter(function (c) { return c.need === n; }) }; }).filter(function (g) { return g.cards.length; });
  }
  // all the open wishes' prices: { cents, priced, unpriced }
  function total(list) {
    var t = { cents: 0, priced: 0, unpriced: 0 };
    open(list).forEach(function (c) { if (c.cents == null) t.unpriced++; else { t.cents += c.cents; t.priced++; } });
    return t;
  }
  // form = {title, vendor, price (as typed), need} → {why: [...], cents (null when blank)}
  function validate(form) {
    var why = [], t = str(form.title), v = str(form.vendor), p = str(form.price), cents = null;
    if (!t) why.push("Give the wish a title.");
    if (t.length > MAX_TITLE) why.push("Keep the title to " + MAX_TITLE + " characters (it has " + t.length + ").");
    if (v.length > MAX_VENDOR) why.push("Keep the vendor to " + MAX_VENDOR + " characters (it has " + v.length + ").");
    if (p) { var a = P.parseAmount(p); if (a.ok) cents = a.cents; else why.push("The price should look like 12.34, or leave it blank."); }
    if (!needOf(form.need)) why.push("Pick how much you need it.");
    return { why: why, cents: cents };
  }
  function values(form, cents) { return [str(form.title), str(form.vendor), cents == null ? "" : cents / 100, needOf(form.need)]; }
  function newRow(form, cents, person, nowMs) { return values(form, cents).concat([person, K.msToSerial(nowMs), "", ""]); }
  function eq(a, b) { return isNum(a) || isNum(b) ? isNum(a) && isNum(b) && Math.abs(a - b) < 1e-6 : str(a) === str(b); }
  // an edit writes only the cells that changed
  function editCells(card, form, cents) {
    return values(form, cents).map(function (v, i) { return eq(card.raw[i], v) ? null : { range: "'" + TAB + "'!" + LETTER[i] + card.row, values: [[v]] }; }).filter(Boolean);
  }
  function gotCells(card, person, nowMs) { return [{ range: "'" + TAB + "'!G" + card.row + ":H" + card.row, values: [[K.msToSerial(nowMs), person]] }]; }
  function ungotCells(card) { return [{ range: "'" + TAB + "'!G" + card.row + ":H" + card.row, values: [["", ""]] }]; }
  function rowRange(row) { return "'" + TAB + "'!A" + row + ":" + LAST + row; }
  function same(card, fresh) { var f = cells(fresh && fresh[0]); return card.raw.every(function (v, i) { return eq(v, f[i]); }); }

  // money left this month in BUDGETS, from the Habits tab's own numbers (ChartroomCore.tiles): what can be spent
  // (with what rolled over) minus what's spent. → [{name, left, of}] in cents; left null = no budget, or no such category
  function budgetsLeft(tiles) {
    return BUDGETS.map(function (name) {
      var t = (tiles || []).filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
      if (!t) return { name: name, left: null, of: null };
      var of = t.carry != null ? t.avail : t.budget > 0 ? t.budget : null;
      return { name: name, left: of == null ? null : of - t.spent, of: of };
    });
  }

  var api = { TAB: TAB, LAST: LAST, RANGE: "'" + TAB + "'!A2:" + LAST, NEED: NEED, DEFAULT_NEED: DEFAULT_NEED, BUDGETS: BUDGETS, MAX_TITLE: MAX_TITLE, MAX_VENDOR: MAX_VENDOR,
    needName: needName, parse: parse, open: open, gotten: gotten, groups: groups, total: total, validate: validate, newRow: newRow, editCells: editCells,
    gotCells: gotCells, ungotCells: ungotCells, rowRange: rowRange, same: same, budgetsLeft: budgetsLeft };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.WishCore = api;
})(this);
