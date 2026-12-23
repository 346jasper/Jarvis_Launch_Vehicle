/* purser-reconcile.js: Reconcile (Round 3, Dec 2026) as pure functions: no network, no page, testable in node.
   A statement PDF is read by the import chat on Jensen's computer, checked to the cent, and written to the
   'Statement Inbox' tab: A Account, B From, C To, D Date, E Bank text, F Vendor, G Amount (money out +, in −),
   H Kind (Row / Total out / Total in), I Notes. This file works out what an import writes (Spec, Reconcile and
   Sorting queue) and the cards that need an answer. Nothing is stored about a card except two inbox notes
   ("Possible double charge", "Two purchases"); every card is worked out again from the sheet on each read.
   Writes are returned as ops ({tab,row,col,v,fmt} cells and {del:tab,row} row deletes) and turned into ONE
   spreadsheets.batchUpdate (all or nothing) by toRequests. Never writes Ledger E or G to J. */
(function (root) {
  "use strict";
  var P = root.PurserPlan || (typeof require === "function" ? require("./purser-plan.js") : null);
  var C = P.COL;
  var INBOX = "Statement Inbox";
  var BEFORE = 3, AFTER = 7;      // our entry may be dated 3 days before to 7 days after the bank date (Spec, Reconcile)
  var NEVER_DAYS = 14;            // our entry not on a statement that closed 14+ days after its date → card
  var DBL_NOTE = "Possible double charge", TWO_NOTE = "Two purchases";
  var FORMULA_COLS = [C.defCat, C.cat, C.group, C.kind, C.month];   // E, G, H, I, J

  function clean(s) { return P.clean(s); }
  function lc(s) { return clean(s).toLowerCase(); }
  function toKey(v) {
    if (typeof v === "number" && isFinite(v)) return P.serialToKey(v);
    var t = clean(v); return P.validKey(t) ? t : "";
  }
  function toCentsAny(v) {
    if (typeof v === "number" && isFinite(v)) return Math.round(v * 100);
    var t = clean(v).replace(/[$,\s]/g, ""), neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
    var c = Math.round(parseFloat(t) * 100); return neg ? -c : c;
  }
  function ser(k) { return P.keyToSerial(k); }
  function money(c) { return P.money(c); }

  /* ---------- reading the two tabs ---------- */
  // Statements A2:D → [{account, fromK, toK, note, _row}]
  function readStatements(raw) {
    var out = [];
    (raw || []).forEach(function (r, i) {
      if (!r || !clean(r[0])) return;
      out.push({ account: clean(r[0]), fromK: toKey(r[1]), toK: toKey(r[2]), note: clean(r[3]), _row: i + 2 });
    });
    return out;
  }
  // Statement Inbox A2:I → [{key, account, fromK, toK, rows:[bank], totalOut, totalIn, totals:{out:n,in:n}, problems}]
  function readInbox(raw) {
    var map = {}, list = [];
    (raw || []).forEach(function (r, i) {
      if (!r || !r.some(function (v) { return v !== "" && v != null; })) return;
      var acct = clean(r[0]), fromK = toKey(r[1]), toK = toKey(r[2]), kind = clean(r[7]);
      var key = acct + "|" + fromK + "|" + toK;
      var s = map[key];
      if (!s) { s = map[key] = { key: key, account: acct, fromK: fromK, toK: toK, rows: [], totalOut: null, totalIn: null, nOut: 0, nIn: 0, totalRows: [], problems: [], file: "" }; list.push(s); }
      var cents = toCentsAny(r[6]), note = clean(r[8]);
      if (!s.file && /\.pdf\b/i.test(note)) s.file = note.replace(/^.*?([^/\\]*\.pdf).*$/i, "$1");
      if (!acct || !fromK || !toK) s.problems.push("Inbox row " + (i + 2) + " needs an account and the statement's From and To dates.");
      if (cents === null) s.problems.push("Inbox row " + (i + 2) + " has no amount.");
      if (kind === "Total out") { s.nOut++; s.totalRows.push(i + 2); s.totalOut = cents; return; }
      if (kind === "Total in") { s.nIn++; s.totalRows.push(i + 2); s.totalIn = cents; return; }
      if (kind !== "Row") { s.problems.push("Inbox row " + (i + 2) + " has Kind '" + kind + "' (should be Row, Total out or Total in)."); return; }
      var dk = toKey(r[3]);
      if (!dk) s.problems.push("Inbox row " + (i + 2) + " has no date.");
      s.rows.push({ _row: i + 2, account: acct, dateK: dk, text: clean(r[4]), vendor: clean(r[5]) || clean(r[4]), cents: cents, note: note });
    });
    return list;
  }

  function isImported(stmt, st) {
    return st.some(function (s) { return s.account === stmt.account && s.fromK === stmt.fromK && s.toK === stmt.toK; });
  }

  // blocking problems for a statement that is waiting to be imported
  function check(m, stmt, st) {
    var p = stmt.problems.slice();
    if (!m.accounts.some(function (a) { return a.name === stmt.account; })) p.push("'" + stmt.account + "' isn't on the Accounts tab.");
    if (stmt.fromK && stmt.toK && stmt.fromK > stmt.toK) p.push("The statement's From date is after its To date.");
    if (stmt.nOut !== 1 || stmt.nIn !== 1) p.push("The inbox needs exactly one 'Total out' and one 'Total in' row for this statement (has " + stmt.nOut + " and " + stmt.nIn + ").");
    else {
      var out = 0, inn = 0;
      stmt.rows.forEach(function (b) { if (b.cents > 0) out += b.cents; else if (b.cents < 0) inn += b.cents; });
      if (out !== stmt.totalOut) p.push("Money out adds up to " + money(out) + " but the statement says " + money(stmt.totalOut) + ".");
      if (inn !== -Math.abs(stmt.totalIn)) p.push("Money in adds up to " + money(-inn) + " but the statement says " + money(Math.abs(stmt.totalIn)) + ".");
    }
    st.forEach(function (s) {
      if (s.account === stmt.account && s.fromK && s.toK && !(s.toK < stmt.fromK || s.fromK > stmt.toK) && !isImported(stmt, [s]))
        p.push("This period overlaps the " + s.account + " statement " + s.fromK + " to " + s.toK + " already on the Ledger (Statements row " + s._row + "), so its rows would be counted twice.");
    });
    if (!stmt.rows.length) p.push("The statement has no rows.");
    return p;
  }

  /* ---------- the matching ---------- */
  function kindOfCat(m, cat) { return P.kindOf(m, cat); }
  // a Ledger row's amount as money out (+) / in (−), like the inbox: Income rows are positive for money in
  function outCents(m, row) { var c = P.toCents(row[C.amount]); if (c === null) return null; return kindOfCat(m, P.rowCat(m, row)) === "Income" ? -c : c; }
  function dayDiff(row, bank) { return typeof row[C.date] === "number" ? Math.floor(row[C.date]) - ser(bank.dateK) : null; }
  function inWindow(d) { return d !== null && d >= -BEFORE && d <= AFTER; }
  function openRows(m, account) { return m.rows.filter(function (r) { return P.editable(r) && clean(r[C.account]) === account; }); }
  function autoKind(m, bank) { var k = kindOfCat(m, P.defaultCat(m, bank.vendor)); return k === "Transfer" || k === "Income"; }

  // closest date wins; equally close → the entry typed first (lower row); then the earlier bank row
  function pairUp(cands) {
    cands.sort(function (a, b) { return Math.abs(a.d) - Math.abs(b.d) || a.row._row - b.row._row || a.bank._row - b.bank._row; });
    var usedB = {}, usedL = {}, out = [];
    cands.forEach(function (c) {
      if (usedB[c.bank._row] || usedL[c.row._row]) return;
      usedB[c.bank._row] = usedL[c.row._row] = 1; out.push({ bank: c.bank, row: c.row, d: c.d });
    });
    return out;
  }
  function matchSame(m, banks, rows) {
    var cands = [];
    banks.forEach(function (b) { rows.forEach(function (r) {
      var d = dayDiff(r, b); if (inWindow(d) && outCents(m, r) === b.cents) cands.push({ bank: b, row: r, d: d });
    }); });
    return pairUp(cands);
  }
  function matchVendor(m, banks, rows) {
    var cands = [];
    banks.forEach(function (b) { rows.forEach(function (r) {
      var d = dayDiff(r, b); if (inWindow(d) && lc(r[C.vendor]) === lc(b.vendor) && outCents(m, r) !== b.cents) cands.push({ bank: b, row: r, d: d });
    }); });
    return pairUp(cands);
  }

  // the cards for bank rows that are still in the inbox (no match, not automatic, not a double): different amount or not entered.
  // taken = Ledger rows already used (by this import's matches).
  function leftoverCards(m, account, banks, taken) {
    var rows = openRows(m, account).filter(function (r) { return !taken[r._row]; });
    var two = banks.filter(function (b) { return b.note.indexOf(TWO_NOTE) === 0; });
    var rest = banks.filter(function (b) { return b.note.indexOf(TWO_NOTE) !== 0; });
    var amt = matchVendor(m, rest, rows), inAmt = {};
    amt.forEach(function (a) { inAmt[a.bank._row] = 1; });
    var fresh = two.concat(rest.filter(function (b) { return !inAmt[b._row]; }));
    return { amt: amt, fresh: fresh };
  }

  // a possible double charge = the same day, amount and vendor
  function dblKey(b) { return b.dateK + "|" + b.cents + "|" + lc(b.vendor); }

  // what importing a waiting statement does
  function plan(m, stmt) {
    var banks = stmt.rows.slice();
    var matches = matchSame(m, banks, openRows(m, stmt.account));
    var matched = {}, taken = {};
    matches.forEach(function (x) { matched[x.bank._row] = 1; taken[x.row._row] = 1; });
    var auto = banks.filter(function (b) { return !matched[b._row] && autoKind(m, b); });
    var isAuto = {}; auto.forEach(function (b) { isAuto[b._row] = 1; });
    // the same amount twice on one day (transfers and paychecks left out); only rows not matched to an entry become the card
    var groups = {}, dbl = [], inDbl = {};
    // grouped by vendor too (Dec 9: coffee and two parking charges of $18.00 on one day are not one double charge)
    banks.forEach(function (b) { if (!isAuto[b._row]) { var k = dblKey(b); (groups[k] = groups[k] || []).push(b); } });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k], open = g.filter(function (b) { return !matched[b._row]; });
      if (g.length >= 2 && open.length) { dbl.push({ rows: open, matchedToo: g.length - open.length }); open.forEach(function (b) { inDbl[b._row] = 1; }); }
    });
    var left = banks.filter(function (b) { return !matched[b._row] && !isAuto[b._row] && !inDbl[b._row]; });
    var lc2 = leftoverCards(m, stmt.account, left, taken);
    function sum(list, f) { return list.reduce(function (s, x) { return s + f(x); }, 0); }
    var cardRows = left.length + sum(dbl, function (g) { return g.rows.length; });
    return {
      matches: matches, auto: auto, dbl: dbl, amt: lc2.amt, fresh: lc2.fresh,
      counts: { bank: banks.length, matched: matches.length, auto: auto.length, cards: cardRows },
      totals: { bank: sum(banks, function (b) { return b.cents; }), matched: sum(matches, function (x) { return x.bank.cents; }),
        auto: sum(auto, function (b) { return b.cents; }), cards: sum(left, function (b) { return b.cents; }) + sum(dbl, function (g) { return sum(g.rows, function (b) { return b.cents; }); }) }
    };
  }

  // cards for statements already imported (their leftover inbox rows)
  function cardsFor(m, stmt) {
    var dblRows = stmt.rows.filter(function (b) { return b.note.indexOf(DBL_NOTE) === 0; });
    var groups = {}, dbl = [];
    dblRows.forEach(function (b) { var k = dblKey(b); (groups[k] = groups[k] || []).push(b); });
    Object.keys(groups).forEach(function (k) { dbl.push({ rows: groups[k], matchedToo: 0 }); });
    var left = stmt.rows.filter(function (b) { return b.note.indexOf(DBL_NOTE) !== 0; });
    var lc2 = leftoverCards(m, stmt.account, left, {});
    return { dbl: dbl, amt: lc2.amt, fresh: lc2.fresh };
  }

  // our own entries on an account with statements, dated more than 14 days before its newest statement closed, still unmatched.
  // skip = Ledger rows already on a different-amount card; waitingAccounts = accounts with a statement still to import (asked after it).
  function neverPosted(m, st, skip, waitingAccounts) {
    var span = {};
    st.forEach(function (s) {
      if (!s.fromK || !s.toK) return;
      var x = span[s.account] || (span[s.account] = { from: s.fromK, to: s.toK });
      if (s.fromK < x.from) x.from = s.fromK; if (s.toK > x.to) x.to = s.toK;
    });
    return m.rows.filter(function (r) {
      var a = clean(r[C.account]), x = span[a];
      if (!x || !P.editable(r) || (skip && skip[r._row]) || (waitingAccounts && waitingAccounts[a]) || typeof r[C.date] !== "number") return false;
      var k = P.serialToKey(r[C.date]);
      return k >= x.from && k <= P.addDays(x.to, -NEVER_DAYS);
    }).map(function (r) { return { row: r, closedK: span[clean(r[C.account])].to }; });
  }

  /* ---------- what gets written: ops ---------- */
  function cell(tab, row, col, v, fmt) { return { tab: tab, row: row, col: col, v: v, fmt: fmt || null }; }
  // the Ledger amount for a bank row filed under a category: Income is positive for money in
  function ledgerAmount(m, bank, cat) { return (kindOfCat(m, cat) === "Income" ? -bank.cents : bank.cents) / 100; }
  // a new Source Statement row at sheet row r (A to D, F, K, L, M; never E or G to J)
  function statementRowOps(m, bank, account, cat, override, note, todayK, r) {
    var ops = [cell("Ledger", r, C.date, ser(bank.dateK), "date"), cell("Ledger", r, C.vendor, bank.vendor),
      cell("Ledger", r, C.amount, ledgerAmount(m, bank, cat), "money"), cell("Ledger", r, C.account, account)];
    if (override) ops.push(cell("Ledger", r, C.override, override));
    if (note) ops.push(cell("Ledger", r, C.note, note));
    ops.push(cell("Ledger", r, C.source, "Statement"), cell("Ledger", r, C.recon, ser(todayK), "date"));
    return ops;
  }
  // Confirm: Reconciled dates on the matches, the automatic rows, the Statements row, the double-charge notes,
  // and the handled inbox rows deleted. next = {ledger, statements}: the first empty sheet row of each tab (fresh read).
  function confirmOps(m, stmt, pl, todayK, next) {
    var ops = [], r = next.ledger;
    pl.matches.forEach(function (x) { ops.push(cell("Ledger", x.row._row, C.recon, ser(todayK), "date")); });
    pl.auto.forEach(function (b) { ops = ops.concat(statementRowOps(m, b, stmt.account, P.defaultCat(m, b.vendor), "", "", todayK, r++)); });
    var file = stmt.file ? stmt.file + ". " : "";
    ops.push(cell("Statements", next.statements, 0, stmt.account), cell("Statements", next.statements, 1, ser(stmt.fromK), "date"),
      cell("Statements", next.statements, 2, ser(stmt.toK), "date"), cell("Statements", next.statements, 3, file + "Imported " + todayK + " in the Purser."));
    pl.dbl.forEach(function (g) { g.rows.forEach(function (b) { ops.push(cell(INBOX, b._row, 8, DBL_NOTE + (b.note ? ". " + b.note : ""))); }); });
    var gone = stmt.totalRows || [];
    pl.matches.forEach(function (x) { ops.push({ del: INBOX, row: x.bank._row }); });
    pl.auto.forEach(function (b) { ops.push({ del: INBOX, row: b._row }); });
    gone.forEach(function (row) { ops.push({ del: INBOX, row: row }); });   // the two totals rows
    return ops;
  }
  // "On the statement, not entered" (and each row of a double charge): add it as a Statement row.
  // choice: {category, vendorChoice: "always"|"once"|null, notSure, note}; next = {ledger, vendors}
  function addBankOps(m, bank, account, choice, todayK, next, person) {
    var ops = [], known = P.knownVendor(m, bank.vendor), cat, override = "", note = choice.note || "";
    if (choice.notSure) { cat = "Unassigned"; if (!note && bank.text && bank.text !== bank.vendor) note = "Bank: " + bank.text; }
    else {
      cat = choice.category;
      if (known) { if (lc(m.vmap[lc(known)].cat) !== lc(cat)) override = cat; }
      else if (choice.vendorChoice === "always") ops.push(cell("Vendors", next.vendors, 0, bank.vendor), cell("Vendors", next.vendors, 1, cat),
        cell("Vendors", next.vendors, 2, "Added from the Purser's Reconcile by " + person + ", " + todayK + "."));
      else override = cat;
    }
    ops = ops.concat(statementRowOps(m, bank, account, cat, override, note, todayK, next.ledger));
    ops.push({ del: INBOX, row: bank._row });
    return ops;
  }
  // "Keep bank's": our row takes the bank's amount and is marked reconciled
  function keepBankOps(m, bank, row, todayK) {
    return [cell("Ledger", row._row, C.amount, ledgerAmount(m, bank, P.rowCat(m, row)), "money"), cell("Ledger", row._row, C.recon, ser(todayK), "date"),
      { del: INBOX, row: bank._row }];
  }
  // "Two purchases": the bank row becomes an ordinary "not entered" card
  function twoOps(bank) { return [cell(INBOX, bank._row, 8, TWO_NOTE + (bank.note ? ". " + bank.note : ""))]; }
  // never-posted "Other card": our entry moves to that account
  function moveOps(row, account) { return [cell("Ledger", row._row, C.account, account)]; }

  // ops → one spreadsheets.batchUpdate: every cell first, then the row deletes, bottom first within each tab
  // rows (optional): each tab's current height (gridProperties.rowCount). A write below the bottom first grows that tab, in the
  // same all-or-nothing request: appendDimension adds empty rows at the end, so no row number above it moves (Dec 22: the
  // Ledger was 451 rows tall and full, and every card that added a row was refused by Google).
  var GROW = 500;   // spare rows added with each growth, so it happens rarely
  function growRequests(ops, ids, rows) {
    var need = {}, out = [];
    ops.forEach(function (o) { if (!o.del && o.row > (need[o.tab] || 0)) need[o.tab] = o.row; });
    Object.keys(need).forEach(function (tab) {
      var have = rows[tab];
      if (have == null || ids[tab] == null || need[tab] <= have) return;
      out.push({ appendDimension: { sheetId: ids[tab], dimension: "ROWS", length: need[tab] - have + GROW } });
    });
    return out;
  }
  function toRequests(ops, ids, rows) {
    var reqs = rows ? growRequests(ops, ids, rows) : [], dels = {};
    ops.forEach(function (o) {
      if (o.del) { if (!(o.row >= 2)) throw new Error("refusing to delete row " + o.row + " of " + o.del); (dels[o.del] = dels[o.del] || {})[o.row] = 1; return; }
      if (ids[o.tab] == null) throw new Error("no tab named " + o.tab);
      if (!(o.row >= 2)) throw new Error("refusing to write row " + o.row + " of " + o.tab);
      if (o.tab === "Ledger" && (FORMULA_COLS.indexOf(o.col) >= 0 || o.col > C.recon)) throw new Error("refusing to write Ledger column " + "ABCDEFGHIJKLMN".charAt(o.col));
      var val = typeof o.v === "number" ? { numberValue: o.v } : { stringValue: String(o.v) };
      var c = { userEnteredValue: val }, fields = "userEnteredValue";
      if (o.fmt === "date") { c.userEnteredFormat = { numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" } }; fields += ",userEnteredFormat.numberFormat"; }
      if (o.fmt === "money") { c.userEnteredFormat = { numberFormat: { type: "CURRENCY", pattern: "\"$\"#,##0.00" } }; fields += ",userEnteredFormat.numberFormat"; }
      reqs.push({ updateCells: { start: { sheetId: ids[o.tab], rowIndex: o.row - 1, columnIndex: o.col }, rows: [{ values: [c] }], fields: fields } });
    });
    Object.keys(dels).forEach(function (tab) {
      if (ids[tab] == null) throw new Error("no tab named " + tab);
      Object.keys(dels[tab]).map(Number).sort(function (a, b) { return b - a; }).forEach(function (r) {
        reqs.push({ deleteDimension: { range: { sheetId: ids[tab], dimension: "ROWS", startIndex: r - 1, endIndex: r } } });
      });
    });
    return reqs;
  }
  // after a write: does a fresh read hold every cell we wrote? (tables = {Ledger: rows A2:.., Statements: …}; deleted inbox rows aren't checked here)
  function verify(ops, tables) {
    var bad = [];
    ops.forEach(function (o) {
      if (o.del || o.tab === INBOX) return;
      var t = tables[o.tab]; if (!t) return;
      var row = t[o.row - 2] || [], got = row[o.col];
      var ok = typeof o.v === "number" ? typeof got === "number" && Math.abs(got - o.v) < 1e-9 : clean(got) === clean(o.v);
      if (!ok) bad.push(o.tab + " " + "ABCDEFGHIJKLMN".charAt(o.col) + o.row);
    });
    return bad;
  }
  // first empty sheet row after a tab's rows (rows as read from A2)
  function nextRow(rows) {
    var last = 1;
    (rows || []).forEach(function (r, i) { if (r && r.some(function (v) { return v !== "" && v != null; })) last = i + 2; });
    return last + 1;
  }

  /* ---------- the next statement (Dec 6 2026, Jensen) ----------
     From one card's statement To dates ("yyyy-mm-dd"): the last one, and once there are 3, the next closing date:
     the average day of the month of the last 3 closings, rounded. A closing near the turn of the month counts its
     month's length on top (the 1st after a 30th and 31st counts as the 32nd) when that brings it closer to the others.
     The next date is that day in the first month that lands more than 14 days after the last closing; a day the month
     doesn't have (the 31st in November) is the month's last day, and a card whose last 3 closings were all on the month's
     last day closes on the next month's last day; a day past 31 (from the turn of the month) is that
     many days into the month after. ready = the next date has passed (today is later), so its PDF can be imported. */
  var NEXT_MIN = 3, NEXT_GAP = 14;
  function monthLen(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }   // m: 1 to 12
  function keyOf(y, m, d) { while (m > 12) { m -= 12; y++; } return y + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d; }
  function addDays(k, n) { var t = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10) + n)); return t.toISOString().slice(0, 10); }
  function closingDay(keys) {
    var raw = keys.map(function (k) { return { d: +k.slice(8, 10), len: monthLen(+k.slice(0, 4), +k.slice(5, 7)) }; }), best = null;
    for (var mask = 0; mask < (1 << raw.length); mask++) {   // which closings count their month's length on top
      var v = raw.map(function (r, i) { return mask & (1 << i) ? r.d + r.len : r.d; });
      var spread = Math.max.apply(null, v) - Math.min.apply(null, v), adds = raw.filter(function (r, i) { return mask & (1 << i); }).length;
      if (!best || spread < best.spread || (spread === best.spread && adds < best.adds)) best = { spread: spread, adds: adds, v: v };
    }
    return Math.round(best.v.reduce(function (a, b) { return a + b; }, 0) / best.v.length);
  }
  function nextStatement(toKeys, todayK) {
    var ks = (toKeys || []).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k || ""); }).sort();
    if (!ks.length) return null;
    var last = ks[ks.length - 1], out = { lastK: last, nextK: null, ready: false, count: ks.length };
    if (ks.length < NEXT_MIN) return out;
    // a card that always closes on the month's last day (WF) keeps doing so (Dec 30 would be wrong after Sep 30, Oct 31, Nov 30)
    var monthEnd = ks.slice(-NEXT_MIN).every(function (k) { return +k.slice(8, 10) === monthLen(+k.slice(0, 4), +k.slice(5, 7)); });
    var day = monthEnd ? 31 : closingDay(ks.slice(-NEXT_MIN)), y = +last.slice(0, 4), m = +last.slice(5, 7), after = addDays(last, NEXT_GAP);
    for (var k = 0; k < 3 && !out.nextK; k++) {
      var mm = m + k, yy = y; while (mm > 12) { mm -= 12; yy++; }
      var cand = day <= 31 ? keyOf(yy, mm, Math.min(day, monthLen(yy, mm))) : keyOf(yy, mm + 1, day - 31);
      if (cand > after) out.nextK = cand;
    }
    out.ready = !!(out.nextK && todayK && todayK > out.nextK);
    return out;
  }

  var api = { INBOX: INBOX, NEXT_MIN: NEXT_MIN, nextStatement: nextStatement, closingDay: closingDay, BEFORE: BEFORE, AFTER: AFTER, NEVER_DAYS: NEVER_DAYS, DBL_NOTE: DBL_NOTE, TWO_NOTE: TWO_NOTE,
    toKey: toKey, toCentsAny: toCentsAny, readStatements: readStatements, readInbox: readInbox, isImported: isImported, check: check,
    outCents: outCents, plan: plan, cardsFor: cardsFor, neverPosted: neverPosted, ledgerAmount: ledgerAmount,
    confirmOps: confirmOps, addBankOps: addBankOps, keepBankOps: keepBankOps, twoOps: twoOps, moveOps: moveOps,
    toRequests: toRequests, growRequests: growRequests, GROW: GROW, verify: verify, nextRow: nextRow };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserReconcile = api;
})(this);
