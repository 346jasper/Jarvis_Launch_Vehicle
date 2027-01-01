/* chartroom-wish.js: the Chartroom's Wish list tab (Jensen, Dec 31 2026): things we'd like to buy, worked like Bounty.
   On top, what's left this month of the Amazon, Other Stores and Entertainment budgets, from the Habits tab's own read
   (ChartroomHabits.data), so the two can't disagree. Reads and writes only the Wish List tab, through the page's one save
   queue; a card's row is read again and compared before it changes. The rules are in wish-core.js. */
(function (root) {
  "use strict";
  var W = root.WishCore, K = root.ChartroomCore, P = root.PurserPlan, Habits = root.ChartroomHabits;
  var ctx = null, cards = null, at = 0, loading = false, err = "", editing = null, form = blank(), showGot = false;
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function blank() { return { title: "", vendor: "", price: "", need: W.DEFAULT_NEED, open: false }; }
  function money(c) { return (c < 0 ? "−" : "") + P.money(Math.abs(c)); }
  function cls(n) { return n ? "u" + (6 - n) : "ux"; }   // Bounty's five colors, strongest for a 5

  /* ---------- reading ---------- */
  function read() {
    return ctx.sheets.batchGet([W.RANGE]).then(function (v) { cards = W.parse(v[0]); at = Date.now(); err = ""; paint(); });
  }
  function load(force) {
    if (!ctx) return Promise.resolve();
    Habits.load().then(paintLeft);
    if (loading || ctx.busy() || (!force && cards && Date.now() - at < 59000)) return Promise.resolve();
    loading = true;
    return read().catch(function (e) {
      if (e && (e.code === 401 || /signed out/.test(e.message))) ctx.fail(e);
      err = "Couldn't read the Wish List tab: " + ((e && e.message) || e) + ". Try again in a minute."; paint();
    }).then(function () { loading = false; });
  }

  /* ---------- painting ---------- */
  function paintLeft() {
    var d = Habits.data(), box = $("w-left"); box.innerHTML = "";
    if (!d) { $("w-lefth").textContent = "Left this month"; box.appendChild(el("p", "c-mut", "Reading the budgets…")); return; }
    $("w-lefth").textContent = "Left in " + new Date(+d.curYm.slice(0, 4), +d.curYm.slice(5, 7) - 1, 1).toLocaleString("en-US", { month: "long" });
    W.budgetsLeft(K.tiles(d.now, d.sums, d.curYm)).forEach(function (b) {
      var t = el("div", "w-bud"); t.appendChild(el("span", "w-bn", b.name));
      t.appendChild(el("b", "num" + (b.left != null && b.left < 0 ? " c-bad" : ""), b.left == null ? "–" : money(Math.round(b.left / 100) * 100).replace(/\.00$/, "")));
      t.appendChild(el("span", "c-mut", b.left == null ? "no budget" : b.left < 0 ? "over" : "of " + money(Math.round(b.of / 100) * 100).replace(/\.00$/, "")));
      box.appendChild(t);
    });
  }
  function paintForm() {
    var isOpen = !!(editing || form.open);
    $("w-form").hidden = !isOpen; $("w-new").hidden = isOpen;
    $("w-formh").textContent = editing ? "Edit wish" : "New wish"; $("w-save").textContent = editing ? "Save changes" : "Add to the list";
    var box = $("w-need"); box.innerHTML = "";
    [1, 2, 3, 4, 5].forEach(function (n) {
      var b = el("button", "c-u " + cls(n), n + " · " + W.NEED[n - 1]); b.type = "button"; b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", form.need === n ? "true" : "false");
      b.addEventListener("click", function () { form.need = n; paintForm(); }); box.appendChild(b);
    });
  }
  function act(text, kind, label, fn, extra) {
    var b = el("button", "c-btn c-small" + (extra ? " " + extra : ""), text); b.type = "button"; b.setAttribute("data-act", kind);
    b.setAttribute("aria-label", label); b.addEventListener("click", fn); return b;
  }
  function cardEl(c, isGot) {
    var a = el("article", "c-bounty " + cls(c.need) + (isGot ? " c-gone" : "")), top = el("div", "c-btop"), name = c.title || "this wish";
    top.appendChild(el("span", "c-chip " + cls(c.need), (c.need ? c.need + " · " : "") + W.needName(c.need)));
    top.appendChild(el("span", "c-meta", isGot ? "Got" + (c.gotBy ? " by " + c.gotBy : "") + (typeof c.got === "number" ? " · " + K.shortDate(c.got, Date.now()) : "")
      : [c.by ? "Wished by " + c.by : "", c.posted != null ? K.ageText(c.posted, Date.now()) : ""].filter(Boolean).join(" · ")));
    a.appendChild(top); a.appendChild(el("h3", "c-title", c.title || "(no title)"));
    var line = el("div", "w-line"); line.appendChild(el("span", null, c.vendor || "No vendor yet")); line.appendChild(el("b", "num", c.cents == null ? "No price yet" : P.money(c.cents))); a.appendChild(line);
    var row = el("div", "c-row");
    if (isGot) row.appendChild(act("Put back", "back", "Put " + name + " back on the list", function () { putBack(c); }));
    else {
      row.appendChild(act("Edit", "edit", "Edit " + name, function () { startEdit(c); }));
      row.appendChild(act("Got it", "got", "Got " + name + ": take it off the list", function () { got(c); }, "c-collect"));
    }
    a.appendChild(row); return a;
  }
  function paint() {
    var e = $("w-err"); e.textContent = err; e.hidden = !err;
    paintLeft(); paintForm();
    var board = $("w-board"), list = cards || [], n = W.open(list).length, t = W.total(list); board.innerHTML = "";
    $("w-count").textContent = n ? n + " wish" + (n === 1 ? "" : "es") + (t.priced ? " · " + P.money(t.cents) + " in all" + (t.unpriced ? " (" + t.unpriced + " without a price)" : "") : "") : "";
    if (!cards) { if (!err) board.appendChild(el("p", "c-empty", "Loading the wish list…")); }
    else if (!n) board.appendChild(el("p", "c-empty", "Nothing on the wish list. Add the first thing you'd like one day."));
    W.groups(list).forEach(function (g) {
      var s = el("section", "c-level"); s.appendChild(el("h2", "c-levelh " + cls(g.need), W.needName(g.need) + " · " + g.cards.length));
      g.cards.forEach(function (c) { s.appendChild(cardEl(c, false)); }); board.appendChild(s);
    });
    var done = W.gotten(list), btn = $("w-showgot"), box = $("w-got");
    btn.hidden = !done.length; btn.textContent = (showGot ? "Hide what we got" : "Got") + " (" + done.length + ")"; btn.setAttribute("aria-expanded", showGot ? "true" : "false");
    box.innerHTML = ""; box.hidden = !showGot || !done.length;
    if (!box.hidden) done.forEach(function (c) { box.appendChild(cardEl(c, true)); });
    ctx.paintBusy();
  }

  /* ---------- the form and the saves ---------- */
  function fill() { $("w-title").value = form.title; $("w-vendor").value = form.vendor; $("w-price").value = form.price; }
  function showErr(why) { var e = $("w-formerr"); e.textContent = why.join(" "); e.hidden = !why.length; }
  function openForm() { editing = null; form = blank(); form.open = true; fill(); showErr([]); paintForm(); $("w-title").focus(); }
  function closeForm() { editing = null; form = blank(); fill(); showErr([]); paintForm(); }
  function startEdit(c) {
    editing = c; form = { title: c.title, vendor: c.vendor, price: c.cents == null ? "" : (c.cents / 100).toFixed(2), need: c.need || W.DEFAULT_NEED, open: true };
    fill(); showErr([]); paintForm(); $("w-form").scrollIntoView({ block: "start", behavior: "smooth" }); $("w-title").focus();
  }
  // the card's row, read fresh, must still match what we drew (the other phone, or a hand edit, may have changed it)
  function onFresh(c, job) {
    ctx.run(function () {
      return ctx.sheets.batchGet([W.rowRange(c.row)]).then(function (v) {
        if (W.same(c, v[0])) return job();
        return read().then(function () { ctx.say("That wish changed on the other phone (or in the sheet). This is the latest; try again if it still needs it.", "bad"); });
      });
    }).catch(ctx.fail);
  }
  function save() {
    if (ctx.busy()) return;
    form.title = $("w-title").value; form.vendor = $("w-vendor").value; form.price = $("w-price").value;
    var v = W.validate(form); showErr(v.why); if (v.why.length) return;
    var f = { title: form.title, vendor: form.vendor, need: form.need }, c = editing;
    if (!c) {
      ctx.run(function () {
        return ctx.sheets.appendRow(W.TAB, W.LAST, W.newRow(f, v.cents, ctx.person(), Date.now())).then(function () { closeForm(); return read(); })
          .then(function () { ctx.say("Added “" + f.title.trim() + "” to the wish list.", "ok"); });
      }).catch(ctx.fail); return;
    }
    var data = W.editCells(c, f, v.cents);
    if (!data.length) { closeForm(); ctx.say("Nothing changed.", "ok"); return; }
    onFresh(c, function () { return ctx.sheets.batchUpdate(data).then(function () { closeForm(); return read(); }).then(function () { ctx.say("Saved.", "ok"); }); });
  }
  function got(c) {
    if (ctx.busy()) return;
    onFresh(c, function () {
      if (editing && editing.row === c.row) closeForm();
      return ctx.sheets.batchUpdate(W.gotCells(c, ctx.person(), Date.now())).then(read).then(function () {
        var now = cards.filter(function (x) { return x.row === c.row; })[0];
        ctx.say("Got “" + (c.title || "the wish") + "”. Enter the purchase on Scribe too.", "ok", now ? function () { putBack(now); } : null);
      });
    });
  }
  function putBack(c) {
    if (ctx.busy()) return;
    onFresh(c, function () { return ctx.sheets.batchUpdate(W.ungotCells(c)).then(read).then(function () { ctx.say("“" + (c.title || "The wish") + "” is back on the list.", "ok"); }); });
  }

  function init(c) {
    ctx = c;
    $("w-new").addEventListener("click", openForm); $("w-cancel").addEventListener("click", closeForm);
    $("w-form").addEventListener("submit", function (e) { e.preventDefault(); save(); });
    $("w-showgot").addEventListener("click", function () { showGot = !showGot; paint(); });
  }
  root.ChartroomWish = { init: init, load: load, cards: function () { return cards; } };
})(this);
