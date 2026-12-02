/* purser-plan.js: The Purser's rules, as pure functions (no network, no page), so they can be tested in node.
   Ledger columns (Spec, Ledger row): A Date, B Vendor, C Amount, D Account, E Default category (formula),
   F Override, G Category (formula), H Group (formula), I Kind (formula), J Month (formula), K Notes,
   L Source, M Reconciled, N Entered by. The Purser writes only A to D, F, K, L, N (M is for reconcile, step 3)
   and never E or G to J. Amounts are kept in cents inside the app so the math has no rounding drift. */
(function (root) {
  "use strict";
  var COL = { date: 0, vendor: 1, amount: 2, account: 3, defCat: 4, override: 5, cat: 6, group: 7, kind: 8, month: 9, note: 10, source: 11, recon: 12, who: 13 };
  // L Source = Statement, Jensen or Haley (merged Dec 2026). Rows from before the merge say Manual in L and the name in N (who); both are read.
  var FIRST_ACCOUNT = { Jensen: "REI", Haley: "Free" };   // before a person has any Manual row (Jensen, Nov 29)
  var BIG_CENTS = 100000;      // $1,000 and up asks "are you sure?"
  var OLD_DAYS = 31;           // a date more than a month back asks too

  /* ---------- dates: the sheet keeps serial days (1899-12-30 = 0) in its own time zone ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dateKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function keyToSerial(k) { var p = k.split("-"); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000) + 25569; }
  function serialToKey(s) { var d = new Date((Math.floor(s) - 25569) * 86400000); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function validKey(k) { return /^\d{4}-\d{2}-\d{2}$/.test(k || "") && serialToKey(keyToSerial(k)) === k; }
  function addDays(k, n) { return serialToKey(keyToSerial(k) + n); }

  /* ---------- money ---------- */
  function toCents(v) { return typeof v === "number" && isFinite(v) ? Math.round(v * 100) : null; }
  function money(cents) {
    var neg = cents < 0, a = Math.abs(cents), d = Math.floor(a / 100), c = a % 100;
    return (neg ? "-" : "") + "$" + String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + pad(c);
  }
  // what was typed in the amount box -> cents (always positive; the Refund switch makes it negative)
  function parseAmount(s) {
    var t = String(s == null ? "" : s).replace(/[$,\s]/g, "");
    if (!t) return { ok: false, why: "Type the amount." };
    if (!/^\d*(\.\d{0,2})?$/.test(t) || t === ".") return { ok: false, why: "The amount should look like 12.34." };
    var parts = t.split("."), cents = (+(parts[0] || 0)) * 100 + (parts[1] ? +(parts[1] + "0").slice(0, 2) : 0);
    if (!(cents > 0)) return { ok: false, why: "The amount must be more than $0.00." };
    if (cents >= 100000000) return { ok: false, why: "That amount is too big." };
    return { ok: true, cents: cents };
  }

  /* ---------- names: Google's VLOOKUP(…, FALSE) matches case-insensitively, so we do too ---------- */
  function lc(s) { return String(s == null ? "" : s).toLowerCase(); }
  function clean(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function str(v) { return v == null ? "" : String(v); }

  /* ---------- the model: what one read of the sheet gives ---------- */
  // raw = { settings: Settings B1:B26 rows, vendors: Vendors A2:C, categories: Categories A2:D, accounts: Accounts A2:B, ledger: Ledger A2:N }
  function buildModel(raw) {
    var m = { vendors: [], vmap: {}, cats: [], cmap: {}, accounts: [], rows: [], people: {}, emails: {}, problems: [] };
    var st = (raw.settings || []).map(function (r) { return r && r.length ? r[0] : ""; });
    m.people = { j: clean(st[7]), h: clean(st[8]) };
    m.emails = { j: lc(clean(st[24])), h: lc(clean(st[25])) };
    (raw.vendors || []).forEach(function (r) {
      var name = str(r[0]); if (!clean(name)) return;
      var v = { name: name, cat: clean(r[1]) };
      m.vendors.push(v);
      if (!m.vmap[lc(name)]) m.vmap[lc(name)] = v;       // VLOOKUP takes the first match
    });
    (raw.categories || []).forEach(function (r) {
      var name = clean(r[0]); if (!name) return;
      var b = r[3], budget = typeof b === "number" ? Math.round(b * 100) : null;
      var c = { name: name, group: clean(r[1]), kind: clean(r[2]), budget: budget };
      m.cats.push(c); m.cmap[lc(name)] = c;
    });
    (raw.accounts || []).forEach(function (r) { var a = clean(r[0]); if (a) m.accounts.push({ name: a, usedBy: clean(r[1]) }); });
    (raw.ledger || []).forEach(function (r, i) {
      if (!r || !r.some(function (v) { return v !== "" && v != null; })) return;
      var row = r.slice(); while (row.length < 14) row.push("");
      row._row = i + 2;
      m.rows.push(row);
    });
    m.vendors.forEach(function (v) { if (v.cat && !m.cmap[lc(v.cat)]) m.problems.push("Vendors: " + v.name + " has category '" + v.cat + "', which isn't on Categories."); });
    if (!m.people.j || !m.people.h) m.problems.push("Settings B8 and B9 should hold both names.");
    if (!m.accounts.length) m.problems.push("The Accounts tab has no accounts.");
    return m;
  }

  // the Ledger's own formulas, in JS: E = vendor's Vendors category or Unassigned; G = F if set, else E
  function defaultCat(m, vendor) { var v = m.vmap[lc(vendor)]; return v ? v.cat : "Unassigned"; }
  // who typed a row: L when it holds a name, N for an old "Manual" row; "" for Statement rows (and blank L)
  function whoOf(row) {
    var s = clean(row[COL.source]);
    if (s === "" || s === "Statement") return "";
    if (s === "Manual") return clean(row[COL.who]) || "Someone";
    return s;
  }
  function isManual(row) { return whoOf(row) !== ""; }
  function rowCat(m, row) { var o = str(row[COL.override]); return o !== "" ? o : defaultCat(m, row[COL.vendor]); }
  // rows where the sheet's G disagrees with ours (shown as a sheet check, so a rule change on the sheet can't go unnoticed)
  function selfCheck(m) {
    var bad = [];
    m.rows.forEach(function (r) { var g = str(r[COL.cat]); if (g !== "" && lc(g) !== lc(rowCat(m, r))) bad.push(r._row); });
    return bad;
  }
  function kindOf(m, cat) { var c = m.cmap[lc(cat)]; return c ? c.kind : ""; }

  /* ---------- quick entry helpers ---------- */
  // vendors to suggest for what has been typed: from Vendors and past Ledger rows; starts-with first, then
  // contains; ties go to the vendor used most. Each comes with the category it would get.
  function suggest(m, typed, limit) {
    var t = lc(clean(typed)); limit = limit || 5;
    var seen = {}, list = [];
    function add(name, known) {
      var k = lc(clean(name)); if (!k) return;
      if (!seen[k]) { seen[k] = { name: clean(name), known: false, uses: 0 }; list.push(seen[k]); }
      if (known) { if (!seen[k].known) seen[k].name = clean(name); seen[k].known = true; }   // the first Vendors spelling, as VLOOKUP
      else seen[k].uses++;
    }
    m.vendors.forEach(function (v) { add(v.name, true); });
    m.rows.forEach(function (r) { add(r[COL.vendor], false); });
    if (!t) return [];
    var out = list.filter(function (v) { return lc(v.name).indexOf(t) >= 0; }).map(function (v) {
      var nm = lc(v.name), starts = nm.indexOf(t) === 0 || nm.indexOf(" " + t) >= 0;
      return { name: v.name, known: v.known, uses: v.uses, starts: starts, exact: nm === t };
    });
    out.sort(function (a, b) { return (b.exact - a.exact) || (b.starts - a.starts) || (b.uses - a.uses) || (a.name < b.name ? -1 : 1); });
    return out.slice(0, limit).map(function (v) { return { name: v.name, known: v.known, cat: categoryFor(m, v.name) }; });
  }
  // the category a vendor pre-picks: its Vendors default; for a vendor not on Vendors, the Override last used for it
  function categoryFor(m, vendor) {
    var v = m.vmap[lc(clean(vendor))]; if (v) return v.cat;
    for (var i = m.rows.length - 1; i >= 0; i--) {
      var r = m.rows[i];
      if (lc(clean(r[COL.vendor])) === lc(clean(vendor)) && str(r[COL.override]) !== "") return str(r[COL.override]);
    }
    return null;
  }
  function knownVendor(m, vendor) { var v = m.vmap[lc(clean(vendor))]; return v ? v.name : null; }
  // the account a person used last on a Manual row; before that, their first card (Jensen REI, Haley Free)
  function defaultAccount(m, person) {
    var names = m.accounts.map(function (a) { return a.name; });
    for (var i = m.rows.length - 1; i >= 0; i--) {
      var r = m.rows[i];
      if (whoOf(r) === person && names.indexOf(r[COL.account]) >= 0) return r[COL.account];
    }
    var f = FIRST_ACCOUNT[person]; if (f && names.indexOf(f) >= 0) return f;
    return names[0] || "";
  }
  // a category's total for the month of `key` (YYYY-MM-DD), the same sum as Month View: Amount by Category.
  function monthSpend(m, cat, key) {
    var ym = key.slice(0, 7), cents = 0, n = 0;
    m.rows.forEach(function (r) {
      if (typeof r[COL.date] !== "number" || serialToKey(r[COL.date]).slice(0, 7) !== ym) return;
      var c = str(r[COL.cat]) !== "" ? str(r[COL.cat]) : rowCat(m, r);
      if (lc(c) !== lc(cat)) return;
      var a = toCents(r[COL.amount]); if (a == null) return;
      cents += a; n++;
    });
    var cc = m.cmap[lc(cat)];
    return { cat: cc ? cc.name : cat, cents: cents, rows: n, budget: cc ? cc.budget : null, kind: cc ? cc.kind : "" };
  }
  // the one-line answer after a save, e.g. "Restaurants: $182.00 of $230.00 this month"
  function spendLine(s, monthName) {
    if (s.kind === "Transfer") return s.cat + ": not counted in spending (moves between our own accounts).";
    var when = monthName ? " in " + monthName : " this month";
    if (s.budget && s.budget > 0) return s.cat + ": " + money(s.cents) + " of " + money(s.budget) + when;
    return s.cat + ": " + money(s.cents) + when + " (no monthly budget)";
  }
  // Ledger rows that look like this entry: same day, same vendor, same amount (any source, either person)
  function duplicates(m, e, skipRow) {
    var d = keyToSerial(e.dateKey), amt = e.refund ? -e.cents : e.cents;
    return m.rows.filter(function (r) {
      return r._row !== skipRow && typeof r[COL.date] === "number" && Math.floor(r[COL.date]) === d &&
        lc(clean(r[COL.vendor])) === lc(clean(e.vendor)) && toCents(r[COL.amount]) === amt;
    });
  }

  /* ---------- checks before saving ---------- */
  // e = { dateKey, vendor, cents, refund, account, category, note, vendorChoice: "always" | "once" | null }
  function validate(m, e, todayK) {
    var errs = [];
    if (!(e.cents > 0)) errs.push("Type the amount.");
    if (!clean(e.vendor)) errs.push("Type the vendor.");
    if (!validKey(e.dateKey)) errs.push("Pick a date.");
    else if (e.dateKey > todayK) errs.push("The date is in the future.");
    if (!m.accounts.some(function (a) { return a.name === e.account; })) errs.push("Pick an account.");
    var c = m.cmap[lc(e.category)];
    if (!c || c.name !== e.category) errs.push("Pick a category.");
    else if (c.name === "Unassigned") errs.push("Pick a real category (Unassigned is only for rows nobody sorted yet).");
    if (clean(e.vendor) && !knownVendor(m, e.vendor) && e.vendorChoice !== "always" && e.vendorChoice !== "once")
      errs.push("New vendor: pick Always or Just this once.");
    return errs;
  }
  // things that are allowed but worth a second look
  function warnings(m, e, todayK, skipRow) {
    var w = [];
    if (e.cents >= BIG_CENTS) w.push("That's " + money(e.refund ? -e.cents : e.cents) + ". Is the amount right?");
    if (validKey(e.dateKey) && keyToSerial(todayK) - keyToSerial(e.dateKey) > OLD_DAYS) w.push("The date is more than a month ago (" + e.dateKey + ").");
    var d = duplicates(m, e, skipRow);
    if (d.length) {
      var r = d[d.length - 1], who = isManual(r) ? whoOf(r) + " already entered" : "The bank statement already has";
      w.push(who + " " + money(toCents(r[COL.amount])) + " at " + clean(r[COL.vendor]) + " on " + e.dateKey + ". Save another one?");
    }
    return w;
  }

  /* ---------- what gets written ---------- */
  // the Vendors row a new vendor gets with "Always" (A Vendor, B Default category, C Notes), or null
  function vendorRow(m, e, person, todayK) {
    if (knownVendor(m, e.vendor) || e.vendorChoice !== "always") return null;
    return [clean(e.vendor), e.category, "Added from the Purser by " + person + ", " + todayK + "."];
  }
  // F Override for this entry: blank when the category is the vendor's own default (or the vendor is being added with it)
  function overrideFor(m, e) {
    var known = knownVendor(m, e.vendor);
    if (known) return lc(m.vmap[lc(known)].cat) === lc(e.category) ? "" : e.category;
    return e.vendorChoice === "always" ? "" : e.category;
  }
  function vendorName(m, e) { return knownVendor(m, e.vendor) || clean(e.vendor); }
  // a new Ledger row, A to M. null = not written (the formula columns E, G to J, and M Reconciled). L Source = the person's name.
  function newRow(m, e, person) {
    var c = new Array(13).fill(null);
    c[COL.date] = keyToSerial(e.dateKey);
    c[COL.vendor] = vendorName(m, e);
    c[COL.amount] = (e.refund ? -e.cents : e.cents) / 100;
    c[COL.account] = e.account;
    var o = overrideFor(m, e); if (o) c[COL.override] = o;
    if (clean(e.note)) c[COL.note] = clean(e.note);
    c[COL.source] = person;
    return c;
  }
  // an edit: the cells of row r that change (A to D, F, K only), as [{range, values}]
  function editCells(m, e, r) {
    var c = newRow(m, e, "");
    return [
      { range: "Ledger!A" + r + ":D" + r, values: [[c[0], c[1], c[2], c[3]]] },
      { range: "Ledger!F" + r, values: [[c[COL.override] || ""]] },
      { range: "Ledger!K" + r, values: [[c[COL.note] || ""]] }
    ];
  }
  // an entry that can be edited or deleted: typed by one of us and not yet matched to the bank
  function editable(row) { return isManual(row) && str(row[COL.recon]) === ""; }
  // the entry as the form shows it
  function toEntry(m, row) {
    var a = toCents(row[COL.amount]) || 0;
    return { dateKey: serialToKey(row[COL.date]), vendor: clean(row[COL.vendor]), cents: Math.abs(a), refund: a < 0,
      account: str(row[COL.account]), category: rowCat(m, row), note: str(row[COL.note]), vendorChoice: null };
  }
  // the newest Manual rows, either person, newest (lowest on the sheet) first
  function recent(m, n) { return m.rows.filter(isManual).slice(-(n || 8)).reverse(); }

  // the typed columns that say "this is the same entry" (A to D, F, K to N)
  var KEY_COLS = [0, 1, 2, 3, 5, 10, 11, 12, 13];
  function sameRow(a, b) {
    return KEY_COLS.every(function (i) {
      var x = a[i], y = b[i];
      if (typeof x === "number" || typeof y === "number") return typeof x === "number" && typeof y === "number" && Math.abs(x - y) < 1e-9;
      return str(x) === str(y);
    });
  }
  // finds the row a cached entry is on now, in a fresh read of the Ledger (rows move when one above is deleted).
  // { row } when exactly one row matches (or several do and one is where it was); { why } otherwise.
  function locate(freshRows, cached) {
    var hits = freshRows.filter(function (r) { return sameRow(r, cached); });
    if (hits.length === 1) return { row: hits[0]._row };
    if (hits.length > 1) {
      var here = hits.filter(function (r) { return r._row === cached._row; });
      if (here.length === 1) return { row: here[0]._row };
      return { why: "There are " + hits.length + " identical rows for this entry, so the Purser won't guess which one. Change it on the sheet." };
    }
    return { why: "This entry was changed or deleted on the other phone (or on the sheet). The list has been refreshed." };
  }

  var api = { COL: COL, whoOf: whoOf, isManual: isManual, FIRST_ACCOUNT: FIRST_ACCOUNT, BIG_CENTS: BIG_CENTS, dateKey: dateKey, keyToSerial: keyToSerial, serialToKey: serialToKey,
    validKey: validKey, addDays: addDays, toCents: toCents, money: money, parseAmount: parseAmount, clean: clean, buildModel: buildModel,
    defaultCat: defaultCat, rowCat: rowCat, selfCheck: selfCheck, kindOf: kindOf, suggest: suggest, categoryFor: categoryFor,
    knownVendor: knownVendor, defaultAccount: defaultAccount, monthSpend: monthSpend, spendLine: spendLine, duplicates: duplicates,
    validate: validate, warnings: warnings, vendorRow: vendorRow, overrideFor: overrideFor, newRow: newRow, editCells: editCells,
    editable: editable, toEntry: toEntry, recent: recent, sameRow: sameRow, locate: locate };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PurserPlan = api;
})(this);
