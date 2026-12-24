/* purser-cover-queue.js: the Cover's sorting queue (Round 5, Dec 2026), drawn inside the inbox (#c-recon) below
   Reconcile's cards: Unassigned, then Tithe review, then Whose eating out (Jensen, Dec 2), every card open, newest first
   in each part. The rules (which rows, which cells) are in purser-queue.js; every answer saves through PurserCover.act:
   inside the one save queue, a fresh read, the card found again on it by its row's typed columns (refused if it was
   answered on the other phone), ONE all-or-nothing request, then a read-back of every cell written. */
(function (root) {
  "use strict";
  var P = root.PurserPlan, Q = root.PurserQueue, C = P.COL;
  var ui = { st: {}, open: {}, paidOpen: false, undo: null };   // undo: the item just checked off (Reimbursements)   // per card: picker state {group, category}, and which extra part is open
  var SHORT = { "J's Food Out": "J's", "H's Food Out": "H's", "Restaurants": "Together" };

  function Cv() { return root.PurserCover; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", function () { fn(); }); return b; }   // taps line up (Dec 24)
  function today() { return P.dateKey(new Date()); }
  function key(kind, x) { return kind + "|" + x.row._row + "|" + x.vendor + "|" + x.cents + "|" + x.k; }
  function groupsNow() { var r = root.PurserCoverRings; return r && r.groups ? r.groups() : []; }
  function colorOf(group) {
    var hit = groupsNow().filter(function (g) { return P.normGroup(g.name) === group; })[0];
    return hit && hit.color ? hit.color : "";
  }
  function groupOfCat(m, name) { var c = m.cmap[String(name).toLowerCase()]; return c ? P.normGroup(c.group) : ""; }
  function repaint() { Cv().paint(); }

  /* ---------- saving ---------- */
  // finds the card again on the fresh read (same row, typed columns unchanged, still waiting)
  function again(fresh, list, x) {
    return fresh.queue ? fresh.queue[list].filter(function (r) { return P.sameRow(r.row, x.row); })[0] : null;
  }
  function save(label, list, x, k, where, makeOps, done) {
    Cv().act(label, function (d, fresh) {
      var c = again(fresh, list, x); if (!c) return Cv().gone;
      var ops = makeOps(d, c);
      delete ui.st[k]; delete ui.open[k];
      return { ops: ops, done: done };
    }, where);
  }
  function setOverride(list, x, k, where, cat, done) {
    save(done, list, x, k, where, function (d, c) { return Q.overrideOps(d.m, c.row, cat); }, done);
  }
  function setIncome(x, k, cat) {
    save(cat, "unassigned", x, k, "unassigned", function (d, c) { return Q.incomeOps(d.m, c.row, cat); },
      x.vendor + " " + Cv().shortDate(x.k) + ": " + cat + ", amount now positive.");
  }
  function setAlways(list, x, k, where, cat) {
    save("Always", list, x, k, where, function (d, c) {
      return Q.alwaysOps(d.m, c.row, cat, d.raw.vendors, d.next.vendors, Cv().person(), today());
    }, "Every " + x.vendor + " row is now " + cat + " (Vendors).");
  }

  /* ---------- drawing ---------- */
  function shell(tag, color, account) {
    var c = el("section", "p-card c-card q-card"), top = el("div", "c-line");
    if (color) c.style.setProperty("--g", color);
    if (tag) top.appendChild(el("span", "c-tag", tag)); else top.appendChild(el("span"));
    top.appendChild(Cv().chip(view().m, account)); c.appendChild(top); return c;
  }
  function headline(x, inMark) {
    var h = el("div", "c-line"), l = el("span");
    l.appendChild(el("b", null, x.vendor)); l.appendChild(document.createTextNode(" · " + Cv().shortDate(x.k)));
    var a = el("b", "num c-big", P.money(Math.abs(x.cents)));
    if (inMark) a.appendChild(el("span", "q-in", "IN"));
    h.appendChild(l); h.appendChild(a); return h;
  }
  function view() { return Cv().view(); }
  function seg(buttons) { var s = el("div", "p-seg"); buttons.forEach(function (b) { s.appendChild(b); }); return s; }
  // the two-step picker, then "Just this row" and (unless it's a payment app) "Always"
  function pickPart(c, list, x, k, where, allowKind, alwaysOk, saveLabel) {
    var m = view().m, st = ui.st[k] || (ui.st[k] = { group: null, category: "" });
    var allowed = Q.choices(m, allowKind).map(function (z) { return z.name; });
    c.appendChild(Cv().categoryPicker(m, st, repaint, function (z) { return allowed.indexOf(z.name) >= 0; }));
    if (!st.category) return;
    c.appendChild(el("div", "c-picked", "Category: " + st.category));
    var once = btn(saveLabel ? saveLabel(st.category) : "Just this row", "c-primary", function () {
      setOverride(list, x, k, where, st.category, x.vendor + " " + Cv().shortDate(x.k) + ": " + st.category + ".");
    });
    var bs = [once];
    if (alwaysOk && !Q.noAlways(x.vendor)) bs.push(btn("Always: every " + x.vendor + " row (" + Q.alwaysReach(m, x.vendor) + ")", null, function () { setAlways(list, x, k, where, st.category); }));
    c.appendChild(seg(bs));
    if (alwaysOk && Q.noAlways(x.vendor)) c.appendChild(el("p", "q-hint", x.vendor + " is answered one row at a time (no Always)."));
  }
  function unassignedCard(x, color) {
    var k = key("u", x), c = shell(x.moneyIn ? "Unassigned · money in" : "Unassigned", color, x.account);
    c.appendChild(headline(x, x.moneyIn));
    if (x.sameVendor > 1) {
      var mine = view().queue.unassigned.filter(function (y) { return y.vendor.toLowerCase() === x.vendor.toLowerCase(); }), sv = sum(mine);
      c.appendChild(el("p", "q-hint", x.vendor + " has " + x.sameVendor + " Unassigned rows (" + [sv.out ? P.money(sv.out) + " out" : "", sv.in ? P.money(sv.in) + " in" : ""].filter(Boolean).join(" · ") + ")."));
    }
    if (x.note) c.appendChild(el("p", "q-hint", x.note));
    if (x.moneyIn) {
      c.appendChild(el("p", "q-hint", "Income turns the amount positive (this row only)."));
      var inc = Q.incomeChoices(view().m), row = null;
      inc.forEach(function (z, i) {
        if (i % 2 === 0) { row = el("div", "p-seg"); c.appendChild(row); }
        row.appendChild(btn(z.name, i === 0 ? "c-primary" : null, function () { setIncome(x, k, z.name); }));
      });
      if (ui.open[k] !== "refund") { c.appendChild(btn("A refund of… (pick a category)", "c-btn2", function () { ui.open[k] = "refund"; repaint(); })); return c; }
      c.appendChild(el("p", "q-hint", "A refund keeps its minus and takes money off that category."));
    }
    pickPart(c, "unassigned", x, k, "unassigned", "unassigned", true);
    return c;
  }
  function hintText(h, x) {
    var when = h.days === 0 ? "same day" : h.days + (h.days === 1 ? " day " : " days ") + (h.k < x.k ? "before" : "after");
    return "Same amount, " + when + ": ";
  }
  function titheOutCard(x, color) {
    var k = key("to", x), m = view().m, c = shell("Out of savings", color, x.account);
    c.appendChild(headline(x, false));
    c.appendChild(el("p", "q-hint", "Money back from Chase Savings. What did the tithe money cover?"));
    var bs = [];
    if (x.hint) {
      var s = el("div", "q-sug"); s.appendChild(document.createTextNode(hintText(x.hint, x)));
      s.appendChild(el("b", null, x.hint.vendor + " " + P.money(-x.cents))); s.appendChild(document.createTextNode(" (" + P.shortOf(m, x.hint.account) + ") · " + x.hint.category));
      c.appendChild(s);
      bs.push(btn("Covered " + x.hint.category, "c-primary", function () { setOverride("titheOut", x, k, "tithe", x.hint.category, "Savings payback " + Cv().shortDate(x.k) + ": covered " + x.hint.category + "."); }));
    }
    var open = ui.open[k] === "pick";
    bs.push(btn(open ? "Close" : "Other category…", null, function () { ui.open[k] = open ? null : "pick"; repaint(); }));
    c.appendChild(seg(bs));
    if (open) pickPart(c, "titheOut", x, k, "tithe", "tithe", false, function (cat) { return "Save: covered " + cat; });
    c.appendChild(seg([btn("Short-term loan", null, function () {
      setOverride("titheOut", x, k, "tithe", "Transfer", "Marked a short-term loan: " + P.money(-x.cents) + " now counts as owed to savings until its payback is marked.");
    })]));
    return c;
  }
  function titheInCard(x, color) {
    var k = key("ti", x), c = shell("Into savings", color, x.account);
    c.appendChild(headline(x, false));
    c.appendChild(seg([
      btn("Tithe", "c-primary", function () { setOverride("titheIn", x, k, "tithe", "Tithe", "Deposit " + Cv().shortDate(x.k) + " confirmed as tithe."); }),
      btn("Loan payback", null, function () { setOverride("titheIn", x, k, "tithe", "Transfer", "Marked a loan payback: " + P.money(x.cents) + " off what's owed to savings."); })]));
    return c;
  }
  function eatingCard(x, color) {
    var k = key("e", x), m = view().m, c = shell("Whose was it?", color, x.account);
    c.appendChild(headline(x, false));
    c.appendChild(seg(Q.eatingChoices(m).map(function (name) {
      return btn(SHORT[name] || name, null, function () { setOverride("eating", x, k, "eating", name, x.vendor + " " + Cv().shortDate(x.k) + ": " + name + "."); });
    })));
    var open = ui.open[k] === "pick";
    c.appendChild(btn(open ? "Close" : "Not eating out…", "c-btn2 q-small", function () { ui.open[k] = open ? null : "pick"; repaint(); }));
    if (open) pickPart(c, "eating", x, k, "eating", "noteating", true);
    return c;
  }
  /* ---------- Reimbursements (Jensen, Dec 20): Work expense rows WET still owes; a check-off is a line in K Notes ---------- */
  function ago(k) {
    var d = Math.round((Date.parse(today()) - Date.parse(k)) / 864e5);
    if (!(d >= 0)) return "";
    if (d < 14) return d === 1 ? "1 day" : d + " days";
    if (d < 60) return Math.round(d / 7) + " weeks";
    return Math.round(d / 30.4) + " months";
  }
  function reimbItem(x, paid) {
    var it = el("div", "r-item" + (paid ? " r-done" : ""));
    var box = btn(paid ? "✓" : "", "r-box" + (paid ? " on" : ""), function () { paid ? uncheck(x) : check(x); });
    box.setAttribute("aria-label", (paid ? "Not paid back yet: " : "Paid back: ") + x.vendor + " " + P.money(x.cents));
    it.appendChild(box);
    var t = el("div", "r-it"); t.appendChild(el("div", "r-v", x.vendor));
    t.appendChild(el("small", null, shortDay(x.k) + " · " + (paid ? "paid back " + shortDay(x.paidOn) + " · " + x.paidBy : x.account + " · " + ago(x.k))));
    it.appendChild(t); it.appendChild(el("b", "num", P.money(x.cents)));
    return it;
  }
  function shortDay(k) { var m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]; return k ? m[+k.slice(5, 7) - 1] + " " + (+k.slice(8, 10)) : ""; }
  function check(x) {
    var who = Cv().person ? Cv().person() : "";
    ui.undo = { row: x.row, vendor: x.vendor, cents: x.cents };
    save("Paid back", "reimb", x, "r" + x.row._row, "reimb", function (d, c) { return Q.paidOps(d.m, c.row, today(), who); },
      x.vendor + " " + P.money(x.cents) + " marked paid back.");
  }
  function uncheck(x) {
    ui.undo = null;
    save("Not paid back", "paid", x, "r" + x.row._row, "reimb", function (d, c) { return Q.unpaidOps(d.m, c.row); },
      x.vendor + " " + P.money(x.cents) + " is back on the list.");
  }
  function reimbSection(box, q, shown) {
    var color = colorOf(groupOfCat(view().m, Q.WORK));
    var sec = el("div", "r-sec"); if (color) sec.style.setProperty("--g", color);
    var h = el("h3"); h.appendChild(document.createTextNode("Reimbursements")); h.appendChild(el("span", "num", P.money(q.owedWork))); sec.appendChild(h);
    sec.appendChild(el("small", "r-sub", q.reimb.length ? q.reimb.length + " waiting on WET" : "Nothing waiting on WET"));
    var u = Cv().ui();
    if (u.where === "reimb" && u.msg) {
      var msg = el("div", "p-msg " + (u.bad ? "bad" : "ok"), u.msg); shown.done = true;
      if (!u.bad && ui.undo) {
        var und = ui.undo, hit = q.paid.filter(function (p) { return p.row._row === und.row._row && p.vendor === und.vendor && p.cents === und.cents; })[0];
        if (hit) msg.appendChild(btn("Undo", "r-undo", function () { uncheck(hit); }));
      }
      sec.appendChild(msg);
    }
    q.reimb.forEach(function (x) { sec.appendChild(reimbItem(x, false)); });
    if (q.paid.length) {
      var f = btn((ui.paidOpen ? "▾" : "▸") + " Paid back (" + q.paid.length + ")", "r-fold", function () { ui.paidOpen = !ui.paidOpen; repaint(); });
      sec.appendChild(f);
      if (ui.paidOpen) q.paid.forEach(function (x) { sec.appendChild(reimbItem(x, true)); });
    }
    box.appendChild(sec);
  }
  function sum(list) { var o = 0, i = 0; list.forEach(function (x) { if (x.cents < 0) i -= x.cents; else o += x.cents; }); return { out: o, in: i }; }
  function section(box, title, n, sub, color, where, msgShown) {
    var h = el("div", "q-sec"); if (color) h.style.setProperty("--g", color);
    h.appendChild(el("h3", null, title + " · " + n)); h.appendChild(el("small", null, sub)); box.appendChild(h);
    var u = Cv().ui();
    if (u.where === where && u.msg) { box.appendChild(el("div", "p-msg " + (u.bad ? "bad" : "ok"), u.msg)); msgShown.done = true; }
  }
  function paint(box) {
    var v = view(); if (!v || !v.queue) return;
    var q = v.queue, m = v.m, shown = { done: false }, u = Cv().ui(), start = box.childNodes.length;
    if (q.reimb.length || q.paid.length) reimbSection(box, q, shown);
    var cu = colorOf(groupOfCat(m, "Unassigned")), ct = colorOf("Tithe"), ce = colorOf(groupOfCat(m, Q.TOGETHER));
    if (q.unassigned.length) {
      var s = sum(q.unassigned);
      section(box, "Unassigned", q.unassigned.length, P.money(s.out) + " out" + (s.in ? " · " + P.money(s.in) + " in" : ""), cu, "unassigned", shown);
      q.unassigned.forEach(function (x) { box.appendChild(unassignedCard(x, cu)); });
    }
    var nt = q.titheOut.length + q.titheIn.length;
    if (nt) {
      section(box, "Tithe review", nt, q.titheOut.length + " out · " + q.titheIn.length + " in", ct, "tithe", shown);
      q.titheOut.concat(q.titheIn).sort(function (a, b) { return a.k !== b.k ? (a.k < b.k ? 1 : -1) : b.row._row - a.row._row; }).forEach(function (x) {
        box.appendChild(x.cents < 0 ? titheOutCard(x, ct) : titheInCard(x, ct));
      });
    }
    if (q.eating.length) {
      section(box, "Whose eating out", q.eating.length, P.money(sum(q.eating).out), ce, "eating", shown);
      q.eating.forEach(function (x) { box.appendChild(eatingCard(x, ce)); });
    }
    // the answer emptied its section (or came from elsewhere): show its message where the queue starts
    if (u.where && u.msg && !shown.done) box.insertBefore(el("div", "p-msg " + (u.bad ? "bad" : "ok"), u.msg), box.childNodes[start] || null);
  }

  root.PurserCoverQueue = { paint: paint, ui: function () { return ui; } };
})(this);
