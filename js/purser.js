/* purser.js: The Purser page: the Cover / Scribe / Ledger tabs (Round 2, Dec 2026; this order since Dec 27); Scribe is step 1 (quick entry). Signs in with the site's Google sign-in (google.js),
   reads Settings, Vendors, Categories, Accounts and the Ledger (sheetapi.js), and saves one entry at a time
   through its own save queue (same pattern as the Helm's writer: one save at a time, and a row is found again
   in a fresh read before it is changed or deleted). The rules are in purser-plan.js. */
(function () {
  "use strict";
  var P = window.PurserPlan, C = P.COL;
  var sheets = HelmSheets.make(Google.api);
  var $ = function (id) { return document.getElementById(id); };
  var RANGES = ["Settings!B1:B26", "Vendors!A2:C", "Categories!A2:I", "Accounts!A2:F", "Ledger!A2:N"];
  var GROUPS_RANGE = "Groups!A2:C";   // read on its own: if the tab ever goes missing, Scribe keeps working
  // the macro groups shown first (the sheet's Group words); everything else (Transfer, Savings) is under Other
  var GROUPS = ["Habits", "Reoccurring", "Surprises", "Tithe", "Income", "Other"];
  var OLD_GROUP = { "Reoccuring": "Reoccurring", "Giving": "Tithe" };   // the group words before the Dec 2026 renames
  function groupOf(c) { var g = OLD_GROUP[c.group] || c.group;
    return GROUPS.indexOf(g) >= 0 && g !== "Other" ? g : "Other"; }

  var model = null, me = null, person = "", readAt = 0;
  var f = blankForm(), editing = null, pendingWarn = null, busy = false, openG = null;
  var chain = Promise.resolve();

  function today() { return P.dateKey(new Date()); }
  function blankForm(keep) {
    return { amount: "", refund: false, vendor: "", category: "", catTouched: false, account: keep ? keep.account : "", dateKey: today(), note: "", vendorChoice: null };
  }

  /* ---------- messages ---------- */
  function say(text, kind) { var m = $("p-msg"); m.textContent = text || ""; m.className = "p-msg" + (kind ? " " + kind : ""); m.hidden = !text; }
  function showErr(list) { var e = $("p-err"); e.textContent = (list || []).join(" "); e.hidden = !(list && list.length); }
  function hideWarns() { $("p-warn").hidden = true; $("p-confirm").hidden = true; pendingWarn = null; }

  /* ---------- the one save queue ---------- */
  function run(job) {
    var p = chain.then(function () { busy = true; paintBusy(); return job(); });
    chain = p.then(done, done);
    function done() { busy = false; paintBusy(); }
    return p;
  }
  var waitLeft = 0;   // seconds left while Google's "too many reads" is waited out (Dec 24)
  function paintBusy() {
    $("p-save").disabled = busy; $("p-del").disabled = busy;
    $("p-save").textContent = busy ? (waitLeft > 0 ? "Google asked us to slow down · trying again in " + waitLeft + " s" : "Saving…") : editing ? "Save changes" : "Save";
    document.body.classList.toggle("p-busy", busy);
  }

  /* ---------- reading the sheet ---------- */
  // one combined read for everything a reload needs (Dec 24: Google counts a batch as one read, and the limit is about 60 a
  // minute): Scribe's tabs, Groups, and what the Cover and its rings read, which then take theirs from this read.
  // If that fails (a tab gone missing), Scribe's own tabs on their own, as before.
  function read() {
    var extra = (window.PurserCover && PurserCover.RANGES ? PurserCover.RANGES : []).concat(window.PurserCoverRings && PurserCoverRings.RANGES ? PurserCoverRings.RANGES : []);
    var all = RANGES.concat([GROUPS_RANGE]).concat(extra).filter(function (r, i, a) { return a.indexOf(r) === i; });
    var got = sheets.batchGet(all).then(function (v) { return [v.slice(0, RANGES.length), v[RANGES.length]]; }, function (e) {
      if (e && (e.code === 401 || e.code === 429)) throw e;
      var groups = sheets.batchGet([GROUPS_RANGE]).then(function (g) { return g[0]; }, function () { return null; });
      return Promise.all([sheets.batchGet(RANGES), groups]);
    });
    return got.then(function (both) {
      var v = both[0];
      var m = P.buildModel({ settings: v[0], vendors: v[1], categories: v[2], accounts: v[3], ledger: v[4], groups: both[1] || [] });
      if (!both[1]) m.problems.push("The Groups tab couldn't be read, so the Ledger's group colors are grey.");
      var email = (Google.email() || "").toLowerCase();
      var who = email && email === m.emails.j ? "j" : email && email === m.emails.h ? "h" : null;
      if (!who) {
        model = null; $("p-main").hidden = true;
        $("p-signin").hidden = false; $("p-signin").textContent = "Sign in with another Google account";
        say("Signed in as " + (email || "an unknown account") + ", which isn't on Settings B25 or B26, so the Purser stays closed.", "bad");
        throw Object.assign(new Error("not ours"), { quiet: true });
      }
      model = m; me = who; person = m.people[who]; readAt = Date.now();
      var bad = P.selfCheck(m), probs = m.problems.slice();
      if (bad.length) probs.push("Ledger column G on row" + (bad.length > 1 ? "s " : " ") + bad.slice(0, 6).join(", ") + (bad.length > 6 ? " (+" + (bad.length - 6) + " more)" : "") +
        " doesn't match the Purser's category math (Override, else the vendor's Vendors category, else Unassigned). Tell Claude before trusting the totals.");
      var ck = $("p-check"); ck.textContent = probs.length ? "Sheet check: " + probs.join(" ") : ""; ck.hidden = !probs.length;
      if (!f.account) f.account = P.defaultAccount(m, person);
      $("p-main").hidden = false; $("p-signin").hidden = true;
      paintStatus();
      paintAll();
      if (window.PurserCover) PurserCover.onRead();   // Reconcile (Round 3): reads Statements and the Statement Inbox on its own
      return m;
    });
  }
  /* Dec 10 (Jensen): the name line carries this month's net so far, so it shows on every tab: "Jensen · Dec so far +$1,240"
     (green ahead, red behind; whole dollars; P.monthNet = Monthly D's rule). Tapping it shows when the sheet was last
     read ("updated 7:20 AM"), tapping again goes back. */
  var statusTime = false;
  function paintStatus() {
    var box = $("p-status"); if (!box || !model) return;
    box.innerHTML = ""; box.appendChild(document.createTextNode(person + " · "));
    if (statusTime) { box.appendChild(document.createTextNode("updated " + new Date(readAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))); return; }
    var k = P.dateKey(new Date()), net = P.monthNet(model, k.slice(0, 7)) || 0;
    box.appendChild(document.createTextNode(MONTHS[+k.slice(5, 7) - 1] + " so far "));
    var d = Math.round(Math.abs(net) / 100), n = el("b", "p-net " + (net > 0 ? "ahead" : net < 0 ? "behind" : ""), (net > 0 ? "+" : net < 0 ? "−" : "") + "$" + d.toLocaleString("en-US"));
    box.appendChild(n);
  }
  $("p-status").addEventListener("click", function () { statusTime = !statusTime; paintStatus(); });
  function fail(e) {
    if (e && e.quiet) return;
    if (e && e.code === 401 || /signed out/.test(e && e.message)) {
      $("p-signin").hidden = false; $("p-signin").textContent = "Reconnect to Google";
      say("Google sign-in has run out (it lasts about an hour). Tap Reconnect, then Save again: what you typed is still here.", "bad");
    } else say("Couldn't reach the sheet: " + ((e && e.message) || e) + ". Nothing was lost on this page; try again.", "bad");
  }
  function load() { say(""); return read().catch(fail); }

  /* ---------- the form ---------- */
  function entry() {
    var a = P.parseAmount(f.amount);
    return { dateKey: f.dateKey, vendor: f.vendor, cents: a.ok ? a.cents : 0, refund: f.refund, account: f.account,
      category: f.category, note: f.note, vendorChoice: f.vendorChoice, _amountWhy: a.ok ? null : a.why };
  }
  function setVendor(name, fromChip) {
    f.vendor = name; f.vendorChoice = null;
    if (!f.catTouched || fromChip) { f.category = P.categoryFor(model, name) || ""; f.catTouched = false; }
    if (fromChip) $("p-vendor").value = name;
    paintVendor(); paintCategory();
  }
  function openGrid(on) { if (!on) openG = null; }

  function paintAll() { paintForm(); paintVendor(); paintCategory(); paintAccounts(); paintRecent(); paintBusy(); paintLedger(); }
  function paintForm() {
    $("p-amount").value = f.amount; $("p-vendor").value = f.vendor; $("p-date").value = f.dateKey; $("p-note").value = f.note;
    $("p-date").max = today(); paintDate();
    $("p-refund").setAttribute("aria-checked", f.refund ? "true" : "false");
    $("p-form").classList.toggle("p-form-refund", f.refund);
    $("p-cur").textContent = f.refund ? "\u2212$" : "$";
    $("p-signhint").textContent = f.refund ? "Minus: money back (a refund). It lowers the category's total." : "";
    $("p-edithead").hidden = !editing; $("p-del").hidden = !editing;
    if (editing) $("p-edittext").textContent = "Editing " + (P.whoOf(editing) || "an") + "'s entry from " + P.serialToKey(editing[C.date]);
  }
  function paintVendor() {
    var box = $("p-sugg"); box.innerHTML = "";
    var typed = P.clean(f.vendor), known = typed && P.knownVendor(model, typed);
    var list = typed ? P.suggest(model, typed, 5) : [];
    if (!(list.length === 1 && list[0].name.toLowerCase() === typed.toLowerCase() && known))
      list.forEach(function (s) {
        var b = document.createElement("button"); b.type = "button"; b.textContent = s.name;
        if (s.cat) { var sm = document.createElement("small"); sm.textContent = s.cat; b.appendChild(sm); }
        b.addEventListener("click", function () { setVendor(s.name, true); });
        box.appendChild(b);
      });
    var nv = $("p-newv"), isNew = !!typed && !known;
    nv.hidden = !isNew;
    if (isNew) {
      $("p-newvtext").textContent = "“" + typed + "” isn't on the Vendors list yet.";
      nv.querySelectorAll("[data-vc]").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-vc") === f.vendorChoice ? "true" : "false"); });
      $("p-newvhint").textContent = f.vendorChoice === "always" ? "Adds it to Vendors with the category below, so every future entry sorts itself."
        : f.vendorChoice === "once" ? "Only this entry gets the category below (Override); the vendor stays off the list."
        : "Always = add it to Vendors with this category. Just this once = only this entry.";
    }
  }
  function paintCategory() {
    var pick = $("p-cat"), note = $("p-catnote");
    var cur = f.category ? model.cmap[f.category.toLowerCase()] : null;
    pick.textContent = cur ? cur.name : "pick a group, then the category";
    pick.classList.toggle("empty", !cur);
    var known = P.knownVendor(model, f.vendor), def = known ? model.vmap[known.toLowerCase()].cat : null;
    var over = !!(f.category && def && def.toLowerCase() !== f.category.toLowerCase());
    pick.classList.toggle("override", over);
    note.textContent = over ? "Override: " + known + " is usually " + def + "." : "";
    var gbox = $("p-groups"), list = $("p-catlist"); gbox.innerHTML = ""; list.innerHTML = "";
    GROUPS.forEach(function (grp) {
      var cats = model.cats.filter(function (c) { return groupOf(c) === grp && c.name !== "Unassigned" && !P.ended(c); });
      if (!cats.length) return;
      var b = document.createElement("button"); b.type = "button"; b.textContent = grp;
      var col = P.pickerColor(model, grp);   // Dec 10: the group's color, styled like the Ledger's group buttons
      if (col) { b.style.setProperty("--g", col); b.style.setProperty("--gi", P.inkOn(col)); }
      b.setAttribute("aria-expanded", openG === grp ? "true" : "false");
      if (cur && groupOf(cur) === grp) b.classList.add("has");
      b.addEventListener("click", function () { openG = openG === grp ? null : grp; paintCategory(); });
      gbox.appendChild(b);
      if (openG !== grp) return;
      list.setAttribute("aria-label", grp + " categories");
      cats.forEach(function (c) {
        var cb = document.createElement("button"); cb.type = "button"; cb.textContent = c.name;
        cb.setAttribute("aria-pressed", cur && c.name === cur.name ? "true" : "false");
        cb.addEventListener("click", function () { f.category = c.name; f.catTouched = true; openG = null; paintCategory(); paintVendor(); });
        list.appendChild(cb);
      });
    });
    list.hidden = !openG;
    var lc = openG ? P.pickerColor(model, openG) : "";   // Dec 10: the open group's list framed in its color, like the Ledger's
    if (lc) list.style.setProperty("--g", lc); else list.style.removeProperty("--g");
  }
  function paintAccounts() {
    var box = $("p-acct"); box.innerHTML = "";
    model.accounts.forEach(function (a) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = a.name;
      b.setAttribute("aria-pressed", a.name === f.account ? "true" : "false");
      b.addEventListener("click", function () { f.account = a.name; paintAccounts(); });
      box.appendChild(b);
    });
  }
  function paintRecent() {
    var ul = $("p-recent"); ul.innerHTML = "";
    var list = P.recent(model, 8);
    if (!list.length) { var li0 = document.createElement("li"); li0.className = "p-empty"; li0.textContent = "No entries typed in yet. The first one you save shows up here."; ul.appendChild(li0); return; }
    list.forEach(function (r) {
      var li = document.createElement("li"); if (editing && editing._row === r._row) li.className = "editing";
      var b = document.createElement("button"); b.type = "button";
      var amt = P.toCents(r[C.amount]);
      var v = document.createElement("span"); v.className = "v"; v.textContent = P.clean(r[C.vendor]);
      var a = document.createElement("span"); a.className = "a" + (amt < 0 ? " neg" : ""); a.textContent = amt == null ? "?" : P.money(amt);
      var d = document.createElement("span"); d.className = "d";
      d.textContent = P.serialToKey(r[C.date]) + " · " + P.rowCat(model, r) + " · " + r[C.account] + " · " + (P.whoOf(r) || "?");
      if (!P.editable(r)) { var t = document.createElement("span"); t.className = "tag"; t.textContent = "matched"; d.appendChild(t); b.disabled = true; }
      b.appendChild(v); b.appendChild(a); b.appendChild(d);
      if (P.editable(r)) b.addEventListener("click", function () { startEdit(r); });
      li.appendChild(b); ul.appendChild(li);
    });
  }

  /* ---------- edit mode ---------- */
  function startEdit(r) {
    var e = P.toEntry(model, r);
    editing = r; hideWarns(); showErr(null); $("p-done").hidden = true;
    f = { amount: (e.cents / 100).toFixed(2), refund: e.refund, vendor: e.vendor, category: e.category, catTouched: true,
      account: e.account, dateKey: e.dateKey, note: e.note, vendorChoice: null };
    openGrid(false); paintAll();
    $("p-form").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function stopEdit() { editing = null; f = blankForm(f); f.account = P.defaultAccount(model, person); hideWarns(); showErr(null); openGrid(false); paintAll(); backToLedger(); }

  /* ---------- saving ---------- */
  function trySave(force) {
    if (busy || !model) return;
    var e = entry(), errs = P.validate(model, e, today());
    if (e._amountWhy) errs = [e._amountWhy].concat(errs.filter(function (x) { return x !== "Type the amount."; }));
    showErr(errs); if (errs.length) return;
    if (!force) {
      var w = P.warnings(model, e, today(), editing ? editing._row : null);
      if (w.length) { pendingWarn = e; $("p-warntext").textContent = w.join(" "); $("p-warn").hidden = false; return; }
    }
    hideWarns(); say("");
    var wasEdit = editing;
    run(function () { return wasEdit ? saveEdit(e, wasEdit) : saveNew(e); }).catch(function (err) {
      if (err && err.located) { say(err.message, "bad"); editing = null; f = blankForm(f); read().catch(fail); backToLedger(); return; }
      fail(err);
    });
  }
  function addVendor(e) {
    var vr = P.vendorRow(model, e, person, today());
    return vr ? sheets.appendRow("Vendors", "C", vr) : Promise.resolve(null);
  }
  function saveNew(e) {
    var cells = P.newRow(model, e, person);
    return addVendor(e).then(function () { return sheets.appendRow("Ledger", "M", cells); }).then(function (row) {
      return read().then(function (m) {
        var got = m.rows.filter(function (r) { return r._row === row; })[0];
        var okRow = got && P.sameRow(got, cells);
        finish(e, "Saved", okRow ? null : "Saved, but row " + row + " of the Ledger doesn't read back as expected. Please look at it on the sheet.");
      });
    });
  }
  function saveEdit(e, cached) {
    return sheets.batchGet(["Ledger!A2:N"]).then(function (v) {
      var fresh = P.buildModel({ ledger: v[0] }).rows, at = P.locate(fresh, cached);
      if (at.why) throw Object.assign(new Error(at.why), { located: true });
      var now = fresh.filter(function (r) { return r._row === at.row; })[0];
      if (!P.editable(now)) throw Object.assign(new Error("This entry has been matched to the bank since, so it can't be changed here."), { located: true });
      return addVendor(e).then(function () { return sheets.batchUpdate(P.editCells(model, e, at.row)); });
    }).then(function () { return read(); }).then(function () { editing = null; finish(e, "Changed");
      backToLedger("Changed: " + P.money(e.refund ? -e.cents : e.cents) + " at " + (P.knownVendor(model, e.vendor) || P.clean(e.vendor)) + " on " + e.dateKey + "."); });
  }
  function finish(e, verb, problem) {
    var s = P.monthSpend(model, e.category, e.dateKey), thisMonth = e.dateKey.slice(0, 7) === today().slice(0, 7);
    // Round 6: that month's budget (Budgets tab, worked-out Surprises and Tithe), read by the Cover; Categories D until then
    var mb = window.PurserCoverRings && PurserCoverRings.budgetFor ? PurserCoverRings.budgetFor(model, s.cat, e.dateKey.slice(0, 7)) : undefined;
    if (mb !== undefined) s.budget = mb;
    var mName = thisMonth ? null : new Date(+e.dateKey.slice(0, 4), +e.dateKey.slice(5, 7) - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
    var box = $("p-done"); box.innerHTML = "";
    var t = document.createElement("div"); t.className = "p-big";
    t.textContent = verb + ": " + P.money(e.refund ? -e.cents : e.cents) + " at " + (P.knownVendor(model, e.vendor) || P.clean(e.vendor)) + " (" + e.category + ", " + e.account + ")";
    var l = document.createElement("div"); l.className = "num p-spend"; l.textContent = P.spendLine(s, mName);
    box.appendChild(t); box.appendChild(l);
    if (s.budget && s.budget > 0 && s.kind === "Expense") {
      var mt = document.createElement("div"); mt.className = "p-meter" + (s.cents > s.budget ? " over" : "");
      var i = document.createElement("i"); i.style.width = Math.max(0, Math.min(100, s.cents / s.budget * 100)).toFixed(1) + "%"; mt.appendChild(i);
      mt.setAttribute("role", "img"); mt.setAttribute("aria-label", Math.round(s.cents / s.budget * 100) + "% of the monthly budget");
      box.appendChild(mt);
    }
    if (problem) { var pr = document.createElement("div"); pr.className = "p-err"; pr.textContent = problem; box.appendChild(pr); }
    box.hidden = false;
    var keepAcct = f.account; f = blankForm(); f.account = keepAcct; openGrid(false); paintAll();
  }
  function tryDelete() {
    if (!editing || busy) return;
    $("p-confirmtext").textContent = "Delete " + P.money(P.toCents(editing[C.amount])) + " at " + P.clean(editing[C.vendor]) + " on " + P.serialToKey(editing[C.date]) +
      "? This removes the row from the Ledger.";
    $("p-confirm").hidden = false; $("p-warn").hidden = true;
  }
  // target: a row from the Ledger tab's own Delete (the Scribe form is left as it is); none = the entry being edited
  function doDelete(target) {
    var fromList = !!(target && target.length), cached = fromList ? target : editing; if (!cached) return;
    if (!fromList) $("p-confirm").hidden = true;
    var what = P.money(P.toCents(cached[C.amount])) + " at " + P.clean(cached[C.vendor]) + " on " + P.serialToKey(cached[C.date]) + ".";
    run(function () {
      return sheets.batchGet(["Ledger!A2:N"]).then(function (v) {
        var fresh = P.buildModel({ ledger: v[0] }).rows, at = P.locate(fresh, cached);
        if (at.why) throw Object.assign(new Error(at.why), { located: true });
        var now = fresh.filter(function (r) { return r._row === at.row; })[0];
        if (!P.editable(now)) throw Object.assign(new Error("This entry has been matched to the bank since, so it can't be deleted here."), { located: true });
        if (at.row < 2) throw Object.assign(new Error("Refusing to delete the Ledger's header row (its formulas live there)."), { located: true });
        return sheets.deleteRows("Ledger", [at.row]);
      }).then(function () { return read(); }).then(function () {
        if (fromList) {
          ledger.open = null; ledger.confirm = null;
          if (editing && P.sameRow(editing, cached)) { editing = null; f = blankForm(f); f.account = P.defaultAccount(model, person); }
          paintAll(); ledgerNote("Deleted: " + what); return;
        }
        var box = $("p-done"); box.innerHTML = ""; var t = document.createElement("div"); t.className = "p-big";
        t.textContent = "Deleted: " + what;
        if (returnTo) { editing = null; backToLedger("Deleted: " + what); return; }
        box.appendChild(t); box.hidden = false; stopEdit();
      });
    }).catch(function (err) {
      if (err && err.located) {
        if (fromList) { ledger.open = null; ledger.confirm = null; ledgerNote(err.message, true); read().catch(fail); return; }
        say(err.message, "bad"); editing = null; f = blankForm(f); read().catch(fail); backToLedger(); return;
      }
      fail(err);
    });
  }


  /* ---------- the tabs: Cover (opens first: Jensen, Dec 27), Scribe (quick entry), Ledger ---------- */
  var tab = "cover";
  function setTab(t) {
    tab = t;
    document.querySelectorAll(".p-tabs button").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-tab") === t ? "true" : "false"); });
    ["scribe", "ledger", "cover"].forEach(function (k) { $("p-tab-" + k).hidden = k !== t; });
    if (t === "ledger") paintLedger();
    if (t === "cover" && window.PurserCover) PurserCover.paint();
    if (window.PurserTallyView) PurserTallyView.layout();   // Round 6: The Tally shows on Scribe only
  }
  /* ---------- Scribe's two halves (Dec 10, Jensen): Manual (quick entry) and Statement (the inbox: Reconcile's
     statement and cards, then the sorting queue; moved here from the Cover). The choice is kept while the page is open. */
  var sub = "manual";
  function setSub(s) {
    sub = s;
    document.querySelectorAll("#p-sub button").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-sub") === s ? "true" : "false"); });
    $("p-manual").hidden = s !== "manual"; $("p-statement").hidden = s !== "statement";
    if (s === "statement" && window.PurserCover) PurserCover.paint();
  }
  $("p-sub").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-sub]"); if (!b) return;
    var s = b.getAttribute("data-sub"); if (s === sub) return;
    if (s !== "manual") $("p-done").hidden = true;
    setSub(s); window.scrollTo(0, 0);
  });
  window.PurserScribe = { sub: function () { return sub; }, setSub: setSub };

  document.querySelector(".p-tabs").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-tab]"); if (!b) return;
    var t = b.getAttribute("data-tab"); if (t === tab) return;
    if (t !== "scribe") $("p-done").hidden = true;
    setTab(t); window.scrollTo(0, 0);
  });

  /* ---------- the Ledger tab: list, filters, details, edit / delete ---------- */
  var ledger = { f: { group: null, cat: null, account: "", month: "", source: "", q: "", level: 0 }, open: null, confirm: null };
  var returnTo = null;   // set when Edit on the Ledger opens the Scribe card: where to come back to
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dayLabel(k) {
    if (!k) return "No date";
    var d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
    return DAYS[d.getDay()] + ", " + MONTHS[d.getMonth()] + " " + d.getDate() + (k.slice(0, 4) !== today().slice(0, 4) ? ", " + k.slice(0, 4) : "");
  }
  function monthLabel(ym) { return MONTHS[+ym.slice(5, 7) - 1] + " " + ym.slice(0, 4); }
  function shortDate(k) { var p = k.split("-"); return MONTHS[+p[1] - 1] + " " + (+p[2]) + (p[0] !== today().slice(0, 4) ? ", " + p[0] : ""); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function ledgerNote(text, bad) { var n = $("l-note"); n.textContent = text || ""; n.className = "l-note" + (bad ? " bad" : ""); n.hidden = !text; }
  function acctOf(name) { return model.accounts.filter(function (a) { return a.name === name; })[0] || {}; }
  var LOCK = '<svg width="13" height="14" viewBox="0 0 13 14" aria-hidden="true"><rect x="1.5" y="6" width="10" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4 6V4.2a2.5 2.5 0 0 1 5 0V6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

  function fillSelect(sel, opts, value) {
    sel.innerHTML = "";
    opts.forEach(function (o) { var op = el("option", null, o[1]); op.value = o[0]; sel.appendChild(op); });
    sel.value = value; if (sel.value !== value) { sel.value = ""; return ""; }
    return value;
  }
  function paintFilters() {
    var F = ledger.f;
    var gbox = $("l-groups"); gbox.innerHTML = "";
    P.filterGroups(model).forEach(function (g) {
      var b = el("button", null, g); b.type = "button";
      var col = P.groupColor(model, g);
      if (col) { b.style.setProperty("--g", col); b.style.setProperty("--gi", P.inkOn(col)); }
      b.setAttribute("aria-pressed", F.group === g ? "true" : "false");
      b.addEventListener("click", function () { F.group = F.group === g ? null : g; F.cat = null; ledger.open = null; paintLedger(); });
      gbox.appendChild(b);
    });
    var cbox = $("l-cats"); cbox.innerHTML = ""; cbox.hidden = !F.group;
    if (F.group) {
      var gc = P.groupColor(model, F.group); if (gc) cbox.style.setProperty("--g", gc); else cbox.style.removeProperty("--g");
      cbox.setAttribute("aria-label", F.group + " categories");
      var cats = model.cats.filter(function (c) { return P.filterGroupOf(c.group) === F.group; });
      [{ name: null, label: "All " + F.group }].concat(cats.map(function (c) { return { name: c.name, label: c.name }; })).forEach(function (c) {
        var b = el("button", null, c.label); b.type = "button";
        b.setAttribute("aria-pressed", (F.cat || null) === c.name ? "true" : "false");
        b.addEventListener("click", function () { F.cat = c.name; ledger.open = null; paintLedger(); });
        cbox.appendChild(b);
      });
    }
    F.account = fillSelect($("l-acct"), [["", "All cards"]].concat(model.accounts.map(function (a) { return [a.name, a.name]; })), F.account);
    F.month = fillSelect($("l-month"), [["", "All months"]].concat(P.ledgerMonths(model).map(function (k) { return [k, monthLabel(k)]; })), F.month);
    F.source = fillSelect($("l-src"), [["", "All sources"], ["Statement", "Statement"], [model.people.j, model.people.j], [model.people.h, model.people.h]], F.source);
    ["l-acct", "l-month", "l-src"].forEach(function (id) { $(id).classList.toggle("on", !!$(id).value); });
    if ($("l-q").value !== F.q && document.activeElement !== $("l-q")) $("l-q").value = F.q;
  }
  function paintLedger() {
    if (!model || tab !== "ledger") return;
    paintFilters();
    var F = ledger.f, res = P.ledgerList(model, F, today()), list = $("l-list");
    var count = res.items.length + (res.items.length === 1 ? " entry" : " entries");
    if (F.month) count += " in " + monthLabel(F.month);
    else count += " · " + shortDate(res.start) + " to today";
    count += " · newest first";
    if (res.hiddenTransfers) count += " · transfers hidden (pick Other to see them)";
    $("l-count").textContent = count;
    list.innerHTML = "";
    if (!res.items.length) list.appendChild(el("div", "l-empty", res.older ? "Nothing here in this time window." : "Nothing matches these filters."));
    paintTotals(res.items);   // Round 5: Out / In / Net and By category, over exactly the rows shown
    var day = null, mon = null, per = window.PurserQueue ? window.PurserQueue.byPeriod(res.items) : null;
    res.items.forEach(function (it) {
      var ym = (it.dateKey || "").slice(0, 7);
      if (per && ym && ym !== mon) { mon = ym; list.appendChild(periodEl("l-mon", monthLabel(ym), per.month[ym])); }
      if (it.dateKey !== day) { day = it.dateKey; list.appendChild(per && per.day[day] ? periodEl("l-day", dayLabel(day), per.day[day]) : el("div", "l-day", dayLabel(day))); }
      list.appendChild(itemEl(it));
    });
    var more = $("l-more");
    more.hidden = !!F.month || !res.older;
    more.textContent = !F.level ? "Show all (last 4 years)" : "Show more (4 more years)";
  }
  // a month or day header with its money out (and in, when any): Round 5 subtotals
  function periodEl(cls, label, t) {
    var h = el("div", cls); h.appendChild(el("span", "l-plab", label));
    var parts = []; if (t.out || !t.in) parts.push("out " + P.money(t.out)); if (t.in) parts.push("in " + P.money(t.in));
    h.appendChild(el("span", "num l-psum", parts.join(" · "))); return h;
  }
  function paintTotals(items) {
    var box = $("l-tot"); if (!box) return;
    var Qr = window.PurserQueue; box.innerHTML = ""; box.hidden = !Qr || !items.length; if (box.hidden) return;
    var t = Qr.totals(items), g = el("div", "l-tgrid");
    [["Out", P.money(t.out)], ["In", P.money(t.in)], [t.net < 0 ? "Net in" : "Net out", P.money(Math.abs(t.net))]].forEach(function (x) {
      var d = el("div"); d.appendChild(el("small", null, x[0])); d.appendChild(el("b", "num", x[1])); g.appendChild(d);
    });
    box.appendChild(g);
    var open = !!ledger.cats, tg = el("button", "l-catbtn", (open ? "▴ " : "▾ ") + "By category"); tg.type = "button"; tg.setAttribute("aria-expanded", open ? "true" : "false");
    tg.addEventListener("click", function () { ledger.cats = !ledger.cats; paintLedger(); });
    box.appendChild(tg);
    if (!open) return;
    var list = el("div", "l-catsum");
    Qr.byCategory(items).forEach(function (c) {
      var col = (model.groups.filter(function (x) { return P.normGroup(x.name) === c.group; })[0] || {}).color;
      var i = el("i"); if (col) i.style.setProperty("--g", col);
      list.appendChild(i); list.appendChild(el("span", null, c.name));
      list.appendChild(el("span", "num", (c.cents < 0 ? "in " : "") + P.money(Math.abs(c.cents))));
    });
    box.appendChild(list);
  }
  function isOpen(it) { return ledger.open && ledger.open._row === it.sheetRow && P.sameRow(ledger.open, it.row); }
  function itemEl(it) {
    var acct = acctOf(it.account), gcol = (model.groups.filter(function (g) { return P.normGroup(g.name) === it.group; })[0] || {}).color;
    var box = el("div", "l-item " + it.dir); box.setAttribute("data-row", it.sheetRow);
    var b = el("button", "l-row"); b.type = "button"; b.setAttribute("aria-expanded", isOpen(it) ? "true" : "false");
    if (gcol) b.style.setProperty("--g", gcol);
    var bar = el("span", "gb"); b.appendChild(bar);
    var badge = el("span", "l-badge " + (it.badge === "lock" ? "lock" : it.badge === "J" ? "j" : it.badge === "H" ? "h" : "x"));
    if (it.badge === "lock") { badge.innerHTML = LOCK; badge.setAttribute("aria-label", "Locked"); } else { badge.textContent = it.badge; badge.setAttribute("aria-label", "Entered by " + it.who); }
    b.appendChild(badge);
    var mid = el("span", "l-mid");
    mid.appendChild(el("span", "l-v", it.vendor || "(no vendor)"));
    mid.appendChild(el("span", "l-sub", (it.refund ? "Refund · " : "") + it.category + (it.group ? " · " + it.group : "")));
    b.appendChild(mid);
    var rt = el("span", "l-rt");
    var amt = el("span", "l-amt" + (it.refund ? " hollow" : ""), it.cents == null ? "?" : P.money(Math.abs(it.cents)));
    amt.setAttribute("aria-label", (it.cents == null ? "unknown amount" : P.money(Math.abs(it.cents))) + (it.dir === "in" ? ", money in" : ", money out") + (it.refund ? ", refund" : ""));
    rt.appendChild(amt);
    var chip = el("span", "l-chip", P.shortOf(model, it.account));
    if (acct.color) { chip.style.setProperty("--c", acct.color); chip.style.setProperty("--ci", P.inkOn(acct.color)); }
    chip.title = it.account; rt.appendChild(chip);
    b.appendChild(rt);
    b.addEventListener("click", function () { ledger.open = isOpen(it) ? null : it.row; ledger.confirm = null; paintLedger(); });
    box.appendChild(b);
    if (isOpen(it)) box.appendChild(detailEl(it));
    return box;
  }
  function detailEl(it) {
    var d = el("div", "l-det");
    var lines = [];
    if (it.who) lines.push("Entered by " + it.who);
    else lines.push(it.source && it.source !== "Statement" ? "Source: " + it.source : "From " + (/^[AEIOU]/.test(it.account) ? "an " : "a ") + it.account + " statement");
    if (it.reconciled) lines.push("matched to the bank " + it.reconciled + " · read only");
    else if (it.locked) lines.push("read only");
    else lines.push("not matched to a statement yet");
    d.appendChild(el("div", null, lines.join(" · ")));
    if (it.note) d.appendChild(el("div", null, "Note: " + it.note));
    d.appendChild(el("div", null, it.account + " · Ledger row " + it.sheetRow + (P.clean(it.row[C.override]) ? " · category picked by hand" : "")));
    if (!it.locked) {
      if (ledger.confirm && P.sameRow(ledger.confirm, it.row)) {
        var w = el("div", "p-warn p-confirm");
        w.appendChild(el("div", null, "Delete " + P.money(it.cents) + " at " + it.vendor + " on " + it.dateKey + "? This removes the row from the Ledger."));
        var seg = el("div", "p-seg"), yes = el("button", "p-danger", "Delete it"), no = el("button", null, "Keep it");
        yes.type = no.type = "button";
        yes.addEventListener("click", function () { if (busy) return; ledger.confirm = null; doDelete(it.row); });
        no.addEventListener("click", function () { ledger.confirm = null; paintLedger(); });
        seg.appendChild(yes); seg.appendChild(no); w.appendChild(seg); d.appendChild(w);
      } else {
        var seg2 = el("div", "p-seg"), ed = el("button", "l-edit", "Edit"), del = el("button", "l-delbtn", "Delete");
        ed.type = del.type = "button";
        ed.addEventListener("click", function () { if (busy) return; editFromLedger(it); });
        del.addEventListener("click", function () { ledger.confirm = it.row; paintLedger(); });
        seg2.appendChild(ed); seg2.appendChild(del); d.appendChild(seg2);
      }
    }
    return d;
  }
  // Edit opens the same Scribe card; Save, Cancel or Delete there comes back here, to the same spot
  function editFromLedger(it) {
    returnTo = { y: window.scrollY, row: it.row, form: f, editing: editing };   // the Scribe form as it was, put back afterwards
    ledgerNote("");
    setTab("scribe"); startEdit(it.row);
  }
  function backToLedger(text) {
    if (!returnTo) return;
    var r = returnTo; returnTo = null;
    $("p-done").hidden = true;
    f = r.form; editing = r.editing && model && model.rows.some(function (x) { return P.sameRow(x, r.editing); }) ? r.editing : null;
    hideWarns(); showErr(null); openGrid(false); paintAll();
    ledger.open = null; ledger.confirm = null;
    setTab("ledger"); ledgerNote(text || "");
    window.scrollTo(0, r.y);
  }
  ["l-acct", "l-month", "l-src"].forEach(function (id) {
    $(id).addEventListener("change", function () {
      var k = { "l-acct": "account", "l-month": "month", "l-src": "source" }[id];
      ledger.f[k] = this.value; ledger.open = null; paintLedger();
    });
  });
  $("l-q").addEventListener("input", function () { ledger.f.q = this.value; ledger.open = null; paintLedger(); });
  $("l-more").addEventListener("click", function () { ledger.f.level++; paintLedger(); });
  setTab("cover");

  /* ---------- wiring ---------- */
  $("p-amount").addEventListener("input", function () { f.amount = this.value; });
  $("p-refund").addEventListener("click", function () { f.refund = !f.refund; paintForm(); });
  $("p-vendor").addEventListener("input", function () { setVendor(this.value, false); });
  $("p-newv").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-vc]"); if (!b) return;
    f.vendorChoice = b.getAttribute("data-vc"); paintVendor();
  });
  $("p-date").addEventListener("change", function () { f.dateKey = this.value; paintDate(); });
  // − / + step the date a day; + stops at today (a future date can't be saved)
  function stepDate(n) {
    var k = P.validKey(f.dateKey) ? f.dateKey : today(), next = P.addDays(k, n);
    if (next > today()) return;
    f.dateKey = next; $("p-date").value = next; paintDate(); if (pendingWarn) hideWarns();
  }
  function paintDate() { $("p-dnext").disabled = !P.validKey(f.dateKey) || f.dateKey >= today(); }
  $("p-dprev").addEventListener("click", function () { stepDate(-1); });
  $("p-dnext").addEventListener("click", function () { stepDate(1); });
  $("p-note").addEventListener("input", function () { f.note = this.value; });
  $("p-save").addEventListener("click", function () { trySave(false); });
  $("p-warnok").addEventListener("click", function () { trySave(true); });
  $("p-warnback").addEventListener("click", hideWarns);
  $("p-cancel").addEventListener("click", stopEdit);
  $("p-del").addEventListener("click", tryDelete);
  $("p-confirmok").addEventListener("click", function () { doDelete(null); });
  $("p-confirmback").addEventListener("click", function () { $("p-confirm").hidden = true; });
  $("p-signin").addEventListener("click", function () {
    Google.signIn().then(load).catch(function (e) { say("Sign-in didn't finish: " + ((e && e.message) || e), "bad"); });
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && model && !busy && Date.now() - readAt > 30000 && Google.valid()) load();
  });
  // whatever is typed changes what Save would warn about, so an old warning is dropped
  ["p-amount", "p-vendor", "p-date", "p-note"].forEach(function (id) { $(id).addEventListener("input", function () { if (pendingWarn) hideWarns(); }); });

  // set before the parts start: The Tally asks which tab is open
  window.__purser = { model: function () { return model; }, form: function () { return f; }, ledger: function () { return ledger; }, tab: function () { return tab; } };   // for the tests and the browser console

  sheets.onWait(function (left) { waitLeft = left; paintBusy(); if (window.PurserCover && PurserCover.onWait) PurserCover.onWait(left); });
  if (window.PurserCover) PurserCover.init({ run: run, sheets: sheets, reload: load, person: function () { return person; }, busy: function () { return busy; } });
  if (window.PurserTallyView) PurserTallyView.init({ run: run, sheets: sheets, reload: load, person: function () { return person; }, busy: function () { return busy; } });

  Google.init(function () {
    if (Google.valid()) load();
    else { $("p-signin").hidden = false; $("p-signin").textContent = Google.email() ? "Reconnect to Google" : "Sign in with Google"; }
  });
})();
