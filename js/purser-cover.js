/* purser-cover.js: the Purser's Cover tab, Round 3 part (Dec 2026): statements waiting in the Statement Inbox, the import
   review and Confirm, the last statement per card, and the inbox cards (different amount, not entered, double charge,
   entered but never posted). The rules are in purser-reconcile.js; this file only draws and saves. Every save goes
   through purser.js's save queue (ctx.run): a fresh read of every tab it touches, the card or import worked out again
   on that read (so the other phone's changes are seen), ONE all-or-nothing spreadsheets.batchUpdate, then a read-back
   of every cell written. Round 4's rings, seismograph and tithe bar are in purser-cover-rings.js (#c-rings); Round 5's sorting queue
   (Unassigned, tithe review, whose eating out) is drawn by purser-cover-queue.js into the same inbox, below these
   cards, and saves through act() here; its rules are in purser-queue.js.
   Dec 10 (Jensen): the inbox (#c-recon: the waiting statement, these cards and the sorting queue) moved from the Cover
   to Scribe → Statement (purser.html #p-statement); the Cover keeps #c-rings. Its count shows on that half and on the
   Scribe tab (badge()). */
(function (root) {
  "use strict";
  var P = root.PurserPlan, R = root.PurserReconcile, C = P.COL;
  var ctx = null, view = null, ui = { review: null, pick: {}, confirm: null, moving: null, msg: "", bad: false };
  var GROUPS = ["Habits", "Reoccurring", "Surprises", "Tithe", "Income", "Other"];
  var OLD_GROUP = { "Reoccuring": "Reoccurring", "Giving": "Tithe" };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var RANGES = ["Settings!B1:B26", "Vendors!A2:C", "Categories!A2:I", "Accounts!A2:F", "Ledger!A2:N", "Statements!A2:D", "'Statement Inbox'!A2:I"];

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", function () { fn(); }); return b; }   // taps line up (Dec 24)
  function today() { return P.dateKey(new Date()); }
  function shortDate(k) { if (!k) return "?"; var p = k.split("-"); return MONTHS[+p[1] - 1] + " " + (+p[2]) + (p[0] !== today().slice(0, 4) ? ", " + p[0] : ""); }
  function groupOf(c) { var g = OLD_GROUP[c.group] || c.group; return GROUPS.indexOf(g) >= 0 && g !== "Other" ? g : "Other"; }
  function chip(m, account) {
    var a = m.accounts.filter(function (x) { return x.name === account; })[0] || {};
    var c = el("span", "l-chip", P.shortOf(m, account)); c.title = account;
    if (a.color) { c.style.setProperty("--c", a.color); c.style.setProperty("--ci", P.inkOn(a.color)); }
    return c;
  }
  function bankKey(b) { return [b.account, b.dateK, b.text, b.vendor, b.cents].join("|"); }

  /* ---------- reading ---------- */
  // everything Reconcile needs, read fresh in one request
  function fetchAll(cached) {   // cached: a refresh right after the reload's combined read; a save always reads fresh
    return ctx.sheets.batchGet(RANGES, { cached: !!cached }).then(function (v) {
      var m = P.buildModel({ settings: v[0], vendors: v[1], categories: v[2], accounts: v[3], ledger: v[4], groups: [] });
      return { m: m, st: R.readStatements(v[5]), inbox: R.readInbox(v[6]), raw: { ledger: v[4], statements: v[5], vendors: v[1], inbox: v[6] },
        next: { ledger: R.nextRow(v[4]), statements: R.nextRow(v[5]), vendors: R.nextRow(v[1]) } };
    });
  }
  // what the Cover shows, worked out from one read
  function compute(d) {
    var m = d.m, out = { m: m, st: d.st, waiting: [], amt: [], fresh: [], dbl: [], never: [], last: [] };
    var waitingAcct = {};
    d.inbox.forEach(function (s) {
      if (R.isImported(s, d.st)) {
        var c = R.cardsFor(m, s);
        c.amt.forEach(function (x) { out.amt.push({ stmt: s, bank: x.bank, row: x.row }); });
        c.fresh.forEach(function (b) { out.fresh.push({ stmt: s, bank: b }); });
        c.dbl.forEach(function (g) { out.dbl.push({ stmt: s, rows: g.rows }); });
      } else {
        waitingAcct[s.account] = 1;
        var probs = R.check(m, s, d.st);
        out.waiting.push({ stmt: s, problems: probs, plan: probs.length ? null : R.plan(m, s) });
      }
    });
    var skip = {}; out.amt.forEach(function (x) { skip[x.row._row] = 1; });
    out.never = R.neverPosted(m, d.st, skip, waitingAcct);
    m.accounts.forEach(function (a) {
      var mine = d.st.filter(function (s) { return s.account === a.name && s.toK; });
      // Dec 6: the last closing, and from 3 statements on the next one (R.nextStatement) and whether it's ready to import
      if (mine.length) {
        var nx = R.nextStatement(mine.map(function (s) { return s.toK; }), P.dateKey(new Date()));
        out.last.push({ account: a.name, toK: nx.lastK, nextK: nx.nextK, ready: nx.ready });
      }
    });
    out.noStatements = m.accounts.filter(function (a) { return !out.last.some(function (l) { return l.account === a.name; }); }).map(function (a) { return a.name; });
    out.unassigned = m.rows.filter(function (r) { return P.rowCat(m, r) === "Unassigned"; }).length;
    out.paybacks = root.PurserRings ? root.PurserRings.queueCounts(m).paybacks : 0;   // Round 4: tithe paybacks (the hint before Round 5)
    out.queue = root.PurserQueue ? root.PurserQueue.cards(m) : null;                 // Round 5: the sorting queue's cards
    out.count = out.amt.length + out.fresh.length + out.dbl.length + out.never.length + (out.queue ? out.queue.count : 0);
    return out;
  }
  function refresh() {
    return fetchAll(true).then(function (d) {
      view = compute(d);
      // Round 4: the rings' own small read (Groups, Settings B37, Monthly); a failure there only greys the rings
      return root.PurserCoverRings ? root.PurserCoverRings.onRead(ctx.sheets) : null;
    }).then(function () { paint(); paintTray(); tally(); }, function (e) {
      view = null; say("The Cover couldn't read the Statements or Statement Inbox tab: " + ((e && e.message) || e) + ". Scribe and the Ledger still work.", true); paint(); tally();
    });
  }

  function tally() { if (root.PurserTallyView) root.PurserTallyView.onData(); }   // Round 6: The Tally draws from this read

  /* ---------- saving: fresh read → work it out again → one batchUpdate → read back ---------- */
  // where: the inbox section the answer came from (Round 5), so its message shows there and not only at the top
  /* ---------- the line-up (Dec 24): tap card after card, no waiting and no scrolling ----------
     A tapped card leaves the stack at once (the next slides into its place) and its save joins a line-up that runs one at
     a time, in tap order, each from its own fresh read (ctx.run chains them). A bar fixed at the bottom of the screen says
     what's happening: "Saving 3…", Google's wait, "Saved", or in red "1 not saved". A save that fails puts its card back
     at the top of the stack with the reason. Leaving the page while saves are still in line asks first. */
  var tapped = null, tray = [], seq = 0, flash = null, trayOpen = false;
  // a card's key: its first two lines (tag and account; vendor, date and amount), which don't change while it's being answered
  function sigOf(card) {
    var lines = card.querySelectorAll(":scope > .c-line");
    var t = [].slice.call(lines, 0, 2).map(function (n) { return n.textContent; }).join(" | ");
    return (t || card.textContent || "").replace(/\s+/g, " ").trim();
  }
  function titleOf(card, label) {
    var t = card ? (card.innerText || "").split("\n").map(function (l) { return l.trim(); }).filter(Boolean) : [];
    var who = t.filter(function (l) { return / · /.test(l); })[0], amt = t.filter(function (l) { return /^[−-]?\$[\d,]+\.\d\d/.test(l); })[0];
    return who ? who + (amt ? "  " + amt : "") : label;
  }
  function inLine() { return tray.filter(function (t) { return t.state === "next" || t.state === "saving"; }); }
  function act(label, build, where) {
    var card = tapped && tapped.at > Date.now() - 2000 && tapped.el && tapped.el.isConnected ? tapped.el : null;
    tapped = null;
    var sig = card && !card.classList.contains("c-wait") ? sigOf(card) : null;
    tray = tray.filter(function (t) { return !(t.state === "failed" && sig && t.sig === sig); });   // tapped again: its old failure goes
    var item = { id: ++seq, label: label, title: titleOf(card, label), sig: sig, state: "next", msg: "", wait: 0 };
    tray.push(item);
    ui.where = where || null;
    paintNow(); paintTray();
    var reloaded = false;
    return ctx.run(function () {
      item.state = "saving"; paintTray();
      return fetchAll(false).then(function (d) {
        var fresh = compute(d), res = build(d, fresh);
        if (res.why) { item.state = "failed"; item.msg = res.why; view = fresh; return; }
        return ctx.sheets.sheetGrid().then(function (g) {
          return ctx.sheets.structural(R.toRequests(res.ops, g.ids, g.rows));   // grows a full tab first (Dec 22)
        }).then(function () {
          reloaded = true;
          return ctx.reload();
        }).then(function () {
          var v = ["Ledger!A2:N", "Statements!A2:D", "Vendors!A2:C"].map(function (r) { return ctx.sheets.cached(r); });
          return v.every(Boolean) ? v : ctx.sheets.batchGet(["Ledger!A2:N", "Statements!A2:D", "Vendors!A2:C"]);
        }).then(function (v) {
          var bad = R.verify(res.ops, { Ledger: v[0], Statements: v[1], Vendors: v[2] });
          if (bad.length) { item.state = "failed"; item.sig = null; item.msg = label + " was written, but these cells don't read back as written: " + bad.join(", ") + ". Tell Claude before going on."; }
          else { item.state = "saved"; item.msg = res.done || label + ": saved and read back."; }
          if (where) say(item.state === "saved" ? item.msg : item.msg, item.state !== "saved");   // a sorting section shows its own line
        });
      });
    }).then(function () { return reloaded ? null : ctx.reload(); }, function (e) {
      item.state = "failed"; item.msg = "Not saved: " + ((e && e.message) || e) + ". Nothing was half-written (each save is all or nothing); try again.";
      if (e && e.code === 429) return null;   // nothing changed, and a reload would only wait out the limit again
      return reloaded ? null : ctx.reload();
    }).then(function () {
      if (item.state === "saved") { tray = tray.filter(function (t) { return t !== item; }); flash = { text: "Saved: " + item.msg, at: Date.now() }; setTimeout(paintTray, 2600); }
      paint(); paintTray();
    });
  }
  function onWait(left) { tray.forEach(function (t) { if (t.state === "saving") t.wait = left; }); paintTray(); }
  // the bottom bar: fixed to the screen, inside Scribe → Statement (so it only shows there; saves go on in the background on Manual or another tab)
  function paintTray() {
    var box = $("c-recon"); if (!box) return;
    var bar = $("c-tray");
    if (!bar) { bar = el("div", "c-tray"); bar.id = "c-tray"; bar.setAttribute("role", "status"); box.parentNode.insertBefore(bar, box.nextSibling); }
    var line = inLine(), failed = tray.filter(function (t) { return t.state === "failed"; }), now = Date.now();
    var showFlash = flash && now - flash.at < 2500 && !line.length && !failed.length;
    bar.innerHTML = ""; bar.className = "c-tray" + (failed.length ? " bad" : "") + (showFlash ? " ok" : "");
    if (!line.length && !failed.length && !showFlash) { bar.hidden = true; return; }
    bar.hidden = false;
    var saving = line.filter(function (t) { return t.state === "saving"; })[0];
    var text = failed.length ? (failed.length === 1 ? failed[0].msg : failed.length + " not saved · tap to see") + (line.length ? " · saving " + line.length + "…" : "")
      : line.length ? "Saving " + line.length + "…" + (saving && saving.wait > 0 ? " · Google asked us to slow down, trying again in " + saving.wait + " s" : "")
      : flash.text;
    var head = el("button", "c-tray-head", text); head.type = "button";
    head.addEventListener("click", function () {
      if (failed.length) {
        var c = document.querySelector("#c-recon .c-failed");
        if (c) c.scrollIntoView({ block: "start", behavior: "smooth" });
        // a failure whose card is gone (answered on the other phone) has nothing to retry: tapping the bar clears it
        tray = tray.filter(function (t) { return !(t.state === "failed" && !t.shown); });
        paint();
      }
      trayOpen = !trayOpen && tray.length > 0; paintTray();
    });
    bar.appendChild(head);
    if (trayOpen && tray.length) {
      var ul = el("div", "c-tray-list");
      tray.forEach(function (t) {
        var r = el("div", "c-tray-row " + t.state);
        r.appendChild(el("span", null, t.title));
        r.appendChild(el("small", null, t.state === "next" ? "next" : t.state === "saving" ? (t.wait > 0 ? "waiting " + t.wait + " s" : "saving…") : "not saved"));
        ul.appendChild(r);
      });
      bar.appendChild(ul);
    }
  }
  window.addEventListener("beforeunload", function (e) { if (inLine().length) { e.preventDefault(); e.returnValue = ""; return ""; } });
  function say(text, bad) { ui.msg = text || ""; ui.bad = !!bad; }
  function sameBank(a, b) { return bankKey(a) === bankKey(b); }
  function sameLedger(a, b) { return a && b && P.sameRow(a, b); }

  // Confirm an import: the plan worked out again on the fresh read must be the one that was reviewed
  function confirmImport(w) {
    var shown = w.plan, key = w.stmt.key;
    act("Import", function (d, fresh) {
      var fw = fresh.waiting.filter(function (x) { return x.stmt.key === key; })[0];
      if (!fw) return { why: "This statement is no longer waiting (imported on the other phone, or removed from the inbox). The page has been refreshed." };
      if (fw.problems.length) return { why: "The statement doesn't pass its checks any more: " + fw.problems.join(" ") };
      var pl = fw.plan;
      if (JSON.stringify(pl.counts) !== JSON.stringify(shown.counts) || JSON.stringify(pl.totals) !== JSON.stringify(shown.totals) ||
          pl.matches.some(function (x, i) { var y = shown.matches[i]; return !y || !sameBank(x.bank, y.bank) || !sameLedger(x.row, y.row); }))
        return { why: "The Ledger changed since you reviewed this import (an entry was added, edited or deleted). Review it again." };
      ui.review = null;
      return { ops: R.confirmOps(d.m, fw.stmt, pl, today(), d.next),
        done: fw.stmt.account + " " + shortDate(fw.stmt.fromK) + " – " + shortDate(fw.stmt.toK) + " imported: " + pl.counts.matched + " marked, " + pl.counts.auto + " added, Statements row added. Read back: matches." };
    });
  }
  // the card answers: each finds its card again on the fresh read
  function onFresh(fresh, kind, card) {
    if (kind === "amt") return fresh.amt.filter(function (x) { return sameBank(x.bank, card.bank) && sameLedger(x.row, card.row); })[0];
    if (kind === "fresh") return fresh.fresh.filter(function (x) { return sameBank(x.bank, card.bank); })[0];
    if (kind === "dbl") return fresh.dbl.filter(function (x) { return x.rows.length === card.rows.length && x.rows.every(function (b, i) { return sameBank(b, card.rows[i]); }); })[0];
    if (kind === "never") return fresh.never.filter(function (x) { return sameLedger(x.row, card.row); })[0];
  }
  var GONE = { why: "This card was answered on the other phone, or the sheet changed. The page has been refreshed." };
  function keepBank(card) {
    act("Keep bank's amount", function (d, fresh) {
      var c = onFresh(fresh, "amt", card); if (!c) return GONE;
      return { ops: R.keepBankOps(d.m, c.bank, c.row, today()), done: c.bank.vendor + ": the bank's " + P.money(Math.abs(c.bank.cents)) + " kept, entry matched." };
    });
  }
  function twoPurchases(card) {
    act("Two purchases", function (d, fresh) { var c = onFresh(fresh, "amt", card); if (!c) return GONE; return { ops: R.twoOps(c.bank), done: "Two purchases: the bank's row now asks for its category." }; });
  }
  function addFresh(card, choice) {
    act("Add from the statement", function (d, fresh) {
      var c = onFresh(fresh, "fresh", card); if (!c) return GONE;
      return { ops: R.addBankOps(d.m, c.bank, c.stmt.account, choice, today(), d.next, ctx.person()),
        done: c.bank.vendor + " added from the statement" + (choice.notSure ? " as Unassigned." : " as " + choice.category + ".") };
    });
  }
  function addDouble(card, choice, twice) {
    act(twice ? "Charged twice" : "Both are real", function (d, fresh) {
      var c = onFresh(fresh, "dbl", card); if (!c) return GONE;
      var ops = [], next = { ledger: d.next.ledger, vendors: d.next.vendors };
      c.rows.forEach(function (b, i) {
        var ch = { category: choice.category, vendorChoice: choice.vendorChoice, notSure: choice.notSure,
          note: twice ? "Charged twice on " + b.dateK + "; dispute with the bank." : "" };
        var o = R.addBankOps(d.m, b, c.stmt.account, ch, today(), next, ctx.person());
        if (i > 0) o = o.filter(function (x) { return x.tab !== "Vendors"; });   // the vendor is added once
        ops = ops.concat(o); next.ledger++;
      });
      return { ops: ops, done: c.rows.length + " row" + (c.rows.length > 1 ? "s" : "") + " added from the statement" + (twice ? ", noted as charged twice." : ".") };
    });
  }
  function deleteEntry(card) {
    act("Delete", function (d, fresh) {
      var c = onFresh(fresh, "never", card); if (!c) return GONE;
      return { ops: [{ del: "Ledger", row: c.row._row }], done: (P.clean(c.row[C.vendor]) || "The entry") + " deleted: it never showed on a statement." };
    });
  }
  function moveEntry(card, account) {
    act("Move", function (d, fresh) {
      var c = onFresh(fresh, "never", card); if (!c) return GONE;
      return { ops: R.moveOps(c.row, account), done: (P.clean(c.row[C.vendor]) || "The entry") + " moved to " + account + "." };
    });
  }

  /* ---------- the category picker (two steps, like Scribe's; Round 5 reuses it) ---------- */
  // st = {group, category}; onChange() repaints. Unassigned is never offered.
  // allow (Round 5, optional): which categories may be picked (a function of the category); groups with none are left out
  function categoryPicker(m, st, onChange, allow) {
    var box = el("div", "c-pick"), gbox = el("div", "p-groups");
    function ok(c) { return c.name !== "Unassigned" && !P.ended(c) && (!allow || allow(c)); }
    GROUPS.forEach(function (grp) {
      var cats = m.cats.filter(function (c) { return groupOf(c) === grp && ok(c); });
      if (!cats.length) return;
      var b = el("button", null, grp); b.type = "button";
      // Dec 10: the group's color, styled like the Ledger's group buttons (Groups tab; this model may not carry it)
      var col = P.pickerColor(m, grp, root.PurserCoverRings && root.PurserCoverRings.groups ? root.PurserCoverRings.groups() : null);
      if (col) { b.style.setProperty("--g", col); b.style.setProperty("--gi", P.inkOn(col)); }
      var has = st.category && cats.some(function (c) { return c.name === st.category; });
      b.setAttribute("aria-expanded", st.group === grp ? "true" : "false"); if (has) b.className = "has";
      b.addEventListener("click", function () { st.group = st.group === grp ? null : grp; onChange(); });
      gbox.appendChild(b);
    });
    box.appendChild(gbox);
    if (st.group) {
      var list = el("div", "p-catlist");
      var lc = P.pickerColor(m, st.group, root.PurserCoverRings && root.PurserCoverRings.groups ? root.PurserCoverRings.groups() : null);
      if (lc) list.style.setProperty("--g", lc);
      m.cats.filter(function (c) { return groupOf(c) === st.group && ok(c); }).forEach(function (c) {
        var b = el("button", null, c.name); b.type = "button"; b.setAttribute("aria-pressed", st.category === c.name ? "true" : "false");
        b.addEventListener("click", function () { st.category = c.name; st.group = null; st.touched = true; onChange(); });
        list.appendChild(b);
      });
      box.appendChild(list);
    }
    return box;
  }

  /* ---------- drawing ---------- */
  function line(label, n, cents, hint) {
    var r = el("div", "c-krow");
    var l = el("span", null, label); if (hint) l.appendChild(el("small", null, " " + hint));
    r.appendChild(l); r.appendChild(el("span", "num", String(n))); r.appendChild(el("span", "num", P.money(cents)));
    return r;
  }
  function waitingCard(w) {
    var s = w.stmt, m = view.m, card = el("section", "p-card c-wait");
    card.appendChild(el("h2", null, w.problems.length ? "Statement in the inbox: can't import yet" : "Statement ready to import"));
    var top = el("div", "c-line"), a = el("span"); a.appendChild(chip(m, s.account)); a.appendChild(document.createTextNode("  " + shortDate(s.fromK) + " – " + shortDate(s.toK)));
    top.appendChild(a); top.appendChild(el("span", "num", s.rows.length + " bank rows")); card.appendChild(top);
    if (w.problems.length) {
      var bad = el("div", "c-bad"); w.problems.forEach(function (p) { bad.appendChild(el("div", null, p)); }); card.appendChild(bad);
      card.appendChild(el("p", "p-hint", "Nothing is written while a check fails. Ask the import chat to read the statement again."));
      return card;
    }
    var okb = el("div", "c-ok"); okb.appendChild(el("b", null, "✓ Checked to the cent ")); okb.appendChild(document.createTextNode("against the statement: money out " + P.money(s.totalOut) + ", money in " + P.money(Math.abs(s.totalIn))));
    card.appendChild(okb);
    if (s.file) card.appendChild(el("p", "p-hint", "Read from “" + s.file + "” by the import chat. Nothing is on the Ledger yet."));
    var pl = w.plan;
    if (ui.review !== s.key) { card.appendChild(btn("Review import", "p-save", function () { ui.review = s.key; paint(); })); return card; }
    var k = el("div", "c-kind");
    k.appendChild(el("span", "h", "Kind")); k.appendChild(el("span", "h", "Rows")); k.appendChild(el("span", "h", "Total"));
    [line("Match our entries", pl.counts.matched, pl.totals.matched, "(mark Reconciled)"), line("Add automatically", pl.counts.auto, pl.totals.auto, "(transfers, paychecks)"),
      line("Need your answer", pl.counts.cards, pl.totals.cards, "(cards)")].forEach(function (r) { while (r.firstChild) k.appendChild(r.firstChild); });
    var t = line("Bank rows", pl.counts.bank, pl.totals.bank); t.childNodes.forEach(function (n) { n.classList.add("t"); }); while (t.firstChild) k.appendChild(t.firstChild);
    card.appendChild(k);
    var sum = pl.counts.matched + pl.counts.auto + pl.counts.cards === pl.counts.bank && pl.totals.matched + pl.totals.auto + pl.totals.cards === pl.totals.bank;
    var chk = el("div", sum ? "c-ok" : "c-bad", (sum ? "✓ " : "✗ ") + pl.counts.bank + " rows, net " + P.money(pl.totals.bank) + " = money out " + P.money(s.totalOut) + " − money in " + P.money(Math.abs(s.totalIn)) + ".");
    card.appendChild(chk);
    var dblRows = pl.dbl.reduce(function (n, g) { return n + g.rows.length; }, 0);
    card.appendChild(el("p", "p-hint", "The " + pl.counts.cards + " that need an answer: " + pl.amt.length + " different amount, " + pl.fresh.length + " not entered, " +
      pl.dbl.length + " possible double charge" + (pl.dbl.length === 1 ? "" : "s") + " (" + dblRows + " row" + (dblRows === 1 ? "" : "s") + ")."));
    var n = pl.counts.matched + pl.counts.auto + 1;
    card.appendChild(el("p", "p-hint", "Writes now: Reconciled date on " + pl.counts.matched + " row" + (pl.counts.matched === 1 ? "" : "s") + " (M only), " + pl.counts.auto + " new Ledger row" + (pl.counts.auto === 1 ? "" : "s") +
      ", 1 Statements row. The card rows stay in the Statement Inbox until you answer them."));
    var go = btn("Confirm: write " + n + " changes", "p-save", function () { confirmImport(w); });
    go.disabled = !sum; card.appendChild(go);
    card.appendChild(btn("Cancel", "c-btn2", function () { ui.review = null; paint(); }));
    return card;
  }
  function lastCard() {
    var card = el("section", "p-card"); card.appendChild(el("h2", null, "Last statement on the Ledger"));
    // one line per card: "Last Oct 31 · next Nov 30" and a badge (Jensen, Dec 6): amber = needs attention (the next
    // statement has closed and isn't on the Ledger, or one is waiting above), teal = caught up; no badge before 3 statements
    var g = el("div", "c-stmts");
    view.last.forEach(function (l) {
      var line = el("div", "c-stl"), w = el("div", "c-stw");
      line.appendChild(chip(view.m, l.account));
      var waiting = view.waiting.some(function (x) { return x.stmt.account === l.account; });
      w.appendChild(el("span", "c-stt", "Last " + shortDate(l.toK) + (l.nextK ? " · next " + shortDate(l.nextK) : "")));
      if (waiting) w.appendChild(el("span", "c-bd need", "Waiting above"));
      else if (l.nextK) w.appendChild(el("span", "c-bd " + (l.ready ? "need" : "ok"), l.ready ? "Ready to import" : "Caught up"));
      line.appendChild(w); g.appendChild(line);
    });
    card.appendChild(g);
    if (view.noStatements.length) card.appendChild(el("p", "p-hint", "No statements yet: " + view.noStatements.join(", ") + "."));
    return card;
  }
  function cardShell(tag, kind, account) {
    var c = el("section", "p-card c-card c-" + kind), top = el("div", "c-line");
    top.appendChild(el("span", "c-tag", tag)); top.appendChild(chip(view.m, account)); c.appendChild(top); return c;
  }
  function headline(vendor, dateK, cents, badge) {
    var h = el("div", "c-line"), l = el("span");
    if (badge) l.appendChild(el("span", "c-badge " + badge.toLowerCase(), badge)), l.appendChild(document.createTextNode(" "));
    l.appendChild(el("b", null, vendor)); l.appendChild(document.createTextNode(" · " + shortDate(dateK)));
    h.appendChild(l); if (cents != null) h.appendChild(el("b", "num c-big", P.money(Math.abs(cents)))); return h;
  }
  function amtCard(x) {
    var c = cardShell("Different amount", "amt", x.stmt.account), r = x.row, who = P.whoOf(r);
    var head = el("div"); head.appendChild(el("b", null, x.bank.vendor)); head.appendChild(document.createTextNode(" · " + shortDate(x.bank.dateK)));
    head.appendChild(el("span", "p-hint", " · " + P.rowCat(view.m, r))); c.appendChild(head);
    var vs = el("div", "c-vs"), a = el("div"), b = el("div");
    a.appendChild(el("small", null, "Bank")); a.appendChild(el("b", "num", P.money(Math.abs(x.bank.cents))));
    b.appendChild(el("small", null, (who || "Someone") + " typed, " + shortDate(P.serialToKey(r[C.date])))); b.appendChild(el("b", "num", P.money(Math.abs(P.toCents(r[C.amount])))));
    vs.appendChild(a); vs.appendChild(b); c.appendChild(vs);
    var seg = el("div", "p-seg");
    seg.appendChild(btn("Keep bank's", "c-primary", function () { keepBank(x); }));
    seg.appendChild(btn("Two purchases", null, function () { twoPurchases(x); }));
    c.appendChild(seg);
    return c;
  }
  function choiceUI(c, key, vendor, onAdd, labels) {
    var m = view.m, known = P.knownVendor(m, vendor), def = known ? m.vmap[known.toLowerCase()].cat : "";
    if (def === "Unassigned") def = "";
    var st = ui.pick[key] || (ui.pick[key] = { group: null, category: def, vc: null, touched: false });
    // until a person picks on this card, it follows the vendor's current category (a vendor saved as Always
    // on an earlier card pre-picks every later card of that vendor; Jensen, Dec 19)
    if (!st.touched) st.category = def;
    c.appendChild(el("p", "p-hint", known ? "Usually " + m.vmap[known.toLowerCase()].cat + ". Change it below if this one was different." : "New vendor. Pick its category:"));
    // eating out shows only Restaurants here; whose it was (J's / H's / together) is the sorting queue's
    // "Whose eating out" card afterwards (Jensen, Dec 19). A vendor saved as J's or H's Food Out still pre-picks it.
    c.appendChild(categoryPicker(m, st, paint, function (cat) { return !personalEating(cat.name) || cat.name === st.category; }));
    if (st.category) c.appendChild(el("div", "c-picked", "Category: " + st.category));
    if (!known) {
      var vc = el("div", "p-seg");
      [["always", "Always"], ["once", "Just this once"]].forEach(function (o) {
        var b = btn(o[1], null, function () { st.vc = o[0]; paint(); }); b.setAttribute("aria-pressed", st.vc === o[0] ? "true" : "false"); vc.appendChild(b);
      });
      c.appendChild(vc);
    }
    var ready = !!st.category && (known || st.vc);
    var row = el("div", "p-seg");
    labels.forEach(function (lb) {
      // a single Add button names the category it will use ("Add as Groceries"), so a one-tap default is plain to see (Jensen, Dec 19)
      var text = labels.length === 1 && st.category ? lb[0] + " as " + st.category : lb[0];
      var b = btn(text, lb[2] || null, function () { onAdd({ category: st.category, vendorChoice: known ? null : st.vc, notSure: false }, lb[1]); });
      b.disabled = !ready; row.appendChild(b);
    });
    c.appendChild(row);
    if (!known || m.vmap[known.toLowerCase()].cat === "Unassigned")
      c.appendChild(btn("Not sure yet (add it as Unassigned)", "c-btn2", function () { onAdd({ notSure: true }, labels[0][1]); }));
  }
  function personalEating(name) { var Q = root.PurserQueue; return !!Q && Q.EATING.indexOf(name) >= 0 && name !== Q.TOGETHER; }
  function freshCard(x) {
    var c = cardShell("On the statement, not entered", "fresh", x.stmt.account);
    c.appendChild(headline(x.bank.vendor, x.bank.dateK, x.bank.cents));
    if (x.bank.cents < 0) c.appendChild(el("p", "p-hint", "Money in (a refund, a payment or income)."));
    if (x.bank.text && x.bank.text !== x.bank.vendor) c.appendChild(el("p", "p-hint", "Bank: " + x.bank.text));
    choiceUI(c, "f" + bankKey(x.bank), x.bank.vendor, function (ch) { addFresh(x, ch); }, [["Add", null, "c-primary"]]);
    return c;
  }
  function dblCard(x) {
    var b0 = x.rows[0], c = cardShell("Possible double charge", "dbl", x.stmt.account);
    c.appendChild(headline(b0.vendor, b0.dateK, null));
    c.appendChild(el("p", "p-hint", "The statement shows " + P.money(Math.abs(b0.cents)) + " more than once on " + shortDate(b0.dateK) + "; " +
      (x.rows.length === 1 ? "one of them matched an entry, this one didn't." : "neither was entered.") + " Both stay on the Ledger either way (the statement is the record)."));
    choiceUI(c, "d" + bankKey(b0), b0.vendor, function (ch, twice) { addDouble(x, ch, twice); }, [["Both are real", false], ["Charged twice", true]]);
    return c;
  }
  function neverCard(x) {
    var r = x.row, acct = P.clean(r[C.account]), key = "n" + r._row + "|" + r[C.vendor], c = cardShell("Entered, not on a statement", "never", acct);
    c.appendChild(headline(P.clean(r[C.vendor]) || "(no vendor)", P.serialToKey(r[C.date]), P.toCents(r[C.amount]), (P.whoOf(r) || "?").charAt(0)));
    c.appendChild(el("p", "p-hint", "Not on the " + acct + " statements through " + shortDate(x.closedK) + ", and dated more than 14 days before that one closed."));
    if (ui.confirm === key) {
      var w = el("div", "p-warn p-confirm"); w.appendChild(el("div", null, "Delete this entry from the Ledger?"));
      var s = el("div", "p-seg"); s.appendChild(btn("Delete it", "p-danger", function () { ui.confirm = null; deleteEntry(x); }));
      s.appendChild(btn("Keep it", null, function () { ui.confirm = null; paint(); })); w.appendChild(s); c.appendChild(w); return c;
    }
    if (ui.moving === key) {
      c.appendChild(el("p", "p-hint", "Which card was it on?"));
      var chips = el("div", "p-chips");
      view.m.accounts.filter(function (a) { return a.name !== acct; }).forEach(function (a) { chips.appendChild(btn(a.name, null, function () { ui.moving = null; moveEntry(x, a.name); })); });
      c.appendChild(chips); c.appendChild(btn("Cancel", "c-btn2", function () { ui.moving = null; paint(); })); return c;
    }
    var seg = el("div", "p-seg");
    seg.appendChild(btn("Delete it", null, function () { ui.confirm = key; paint(); }));
    seg.appendChild(btn("Other card", null, function () { ui.moving = key; paint(); }));
    c.appendChild(seg);
    return c;
  }
  // Dec 24: a redraw keeps the card you're looking at where it is on screen (a card that went away above it, or the message
  // line at the top, would otherwise pull it up out of view). The card is found again by its text.
  var ANCHORS = ".c-card, .r-sec, .c-wait";
  function scroller(node) {
    for (var n = node.parentElement; n && n !== document.body; n = n.parentElement) {
      var oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) return n;
    }
    return document.scrollingElement || document.documentElement;
  }
  function anchorOf(box) {
    var sc = scroller(box), top = sc === document.scrollingElement || sc === document.documentElement ? 0 : sc.getBoundingClientRect().top;
    var list = [].slice.call(box.querySelectorAll(ANCHORS)), i;
    if (!list.length || list[0].getBoundingClientRect().top >= top) return null;   // nothing scrolled past: nothing to keep
    for (i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.bottom > top + 8 && !list[i].classList.contains("c-pending")) return { sc: sc, text: list[i].innerText, top: r.top, idx: i };
    }
    return null;
  }
  function keep(box, a) {
    if (!a) return;
    var list = [].slice.call(box.querySelectorAll(ANCHORS)), best = null;
    list.forEach(function (n, i) { if (n.innerText === a.text && (!best || Math.abs(i - a.idx) < Math.abs(best.i - a.idx))) best = { n: n, i: i }; });
    if (!best) return;
    var dy = best.n.getBoundingClientRect().top - a.top;
    if (dy) a.sc.scrollTop += dy;
  }
  // Dec 10: the inbox lives on Scribe → Statement; its count shows there and on the Scribe tab
  function badge() {
    var n = view ? view.count : 0, t = $("p-tabn"), s = $("p-subn");
    if (t) { t.textContent = n ? String(n) : ""; t.hidden = !n; }
    if (s) s.textContent = n ? " · " + n : "";
  }
  function paint() {
    badge();
    var box = $("c-recon"); if (!box) return;
    var anchor = anchorOf(box);
    paintInto(box); lineUp(box);
    keep(box, anchor);
  }
  function paintNow() { var box = $("c-recon"); if (!box) return; paintInto(box); lineUp(box); }   // a tap: the next card slides up
  // cards whose save is in line are left out; a card whose save failed goes to the top, with the reason on it
  function lineUp(box) {
    if (!tray.length) return;
    var cards = [].slice.call(box.querySelectorAll(".c-card")), used = {};
    function find(sig) { for (var i = 0; i < cards.length; i++) if (!used[i] && sigOf(cards[i]) === sig) { used[i] = true; return cards[i]; } return null; }
    var first = box.querySelector(".c-card, .c-head");
    tray.forEach(function (t) { if (t.state === "failed") t.shown = false; });
    tray.forEach(function (t) {
      if (!t.sig) return;
      var c = find(t.sig); if (!c) return;
      if (t.state === "failed") t.shown = true;
      if (t.state === "next" || t.state === "saving" || t.state === "saved") { c.remove(); return; }
      if (t.state === "failed") {
        c.classList.add("c-failed");
        c.insertBefore(el("div", "p-msg bad c-why", t.msg), c.firstChild);
        var head = box.querySelector(".c-head"); box.insertBefore(c, head ? head.nextSibling : box.firstChild);
      }
    });
    // (a failure without its card says so in the bar)
  }
  function paintInto(box) {
    box.innerHTML = "";
    var Qc = root.PurserCoverQueue;
    // (save results are in the bottom bar now; a sorting section still shows its own line)
    if (!view) return;
    view.waiting.forEach(function (w) { box.appendChild(waitingCard(w)); });
    var head = el("div", "c-head"); head.appendChild(el("h2", null, "Inbox · " + view.count));
    if (!Qc) head.appendChild(el("span", "p-hint", "+ " + view.unassigned + " Unassigned · " + view.paybacks + " tithe payback" + (view.paybacks === 1 ? "" : "s"))); box.appendChild(head);
    if (!view.count) box.appendChild(el("p", "p-hint c-empty", "Nothing needs an answer."));
    view.amt.forEach(function (x) { box.appendChild(amtCard(x)); });
    view.fresh.forEach(function (x) { box.appendChild(freshCard(x)); });
    view.dbl.forEach(function (x) { box.appendChild(dblCard(x)); });
    view.never.forEach(function (x) { box.appendChild(neverCard(x)); });
    if (Qc) Qc.paint(box);   // Round 5: Unassigned, tithe review, whose eating out
    // Round 4: rings, seismograph, then this "Last statement" card, then the tithe bar, in #c-rings (Jensen, Dec 1)
    if (root.PurserCoverRings) root.PurserCoverRings.paint(); else box.appendChild(lastCard());
  }

  // the tapped card: a click anywhere in a card (capture, before the card's own handler starts a save)
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("#c-recon button") : null;
    var c = b && b.closest(".c-card, .c-wait");   // (the Reimbursements box stays put: its line ticks in place)
    if (c) tapped = { el: c, at: Date.now() };
  }, true);
  root.PurserCover = {
    RANGES: RANGES, onWait: onWait,
    init: function (c) { ctx = c; },
    onRead: function () { return refresh(); },
    paint: paint,
    categoryPicker: categoryPicker,
    act: function (label, build, where) { return act(label, build, where); },   // Round 5: the sorting queue saves through it
    gone: GONE, chip: function (m, account) { return chip(m, account); }, shortDate: shortDate, busy: function () { return ctx.busy(); },
    person: function () { return ctx.person(); },
    lastCard: function () { return view ? lastCard() : null; },   // drawn by purser-cover-rings.js below the seismograph
    view: function () { return view; }, ui: function () { return ui; }
  };
})(this);
