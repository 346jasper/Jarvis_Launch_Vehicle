/* chartroom-core.js: the Chartroom's Bounty rules, with no page and no network (tests/test-chartroom.js runs them in Node).
   The Bounty tab (Spec, Bounty): A Title, B Description, C Urgency, D Posted by, E Posted, F Collected, G Collected by.
   Dates are serial numbers in the sheet's time zone (America/Los_Angeles), like every other LV tab, so the phones must be on
   Pacific time. Nothing here deletes a row: collecting fills F and G, putting a card back clears them. */
(function (root) {
  "use strict";
  var TAB = "Bounty", LAST = "G", FIRST_ROW = 2;
  // most urgent first; the order is the sort order (Jensen, Dec 27)
  var URGENCY = ["High Noon", "Infamous", "Wanted", "Drifter", "Tumbleweed"];
  var DEFAULT_URGENCY = "Wanted";   // the middle level, pre-picked on a new card
  var MAX_TITLE = 80, MAX_DESC = 300;
  var COL = { title: 0, desc: 1, urgency: 2, by: 3, posted: 4, collected: 5, collectedBy: 6 };
  var LETTER = ["A", "B", "C", "D", "E", "F", "G"];
  var EPOCH = Date.UTC(1899, 11, 30), DAY = 86400000;

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function blank(v) { return v === "" || v == null; }
  function str(v) { return blank(v) ? "" : String(v).trim(); }
  // wall-clock time <-> sheet serial (the same rule as HelmTranslate)
  function msToSerial(ms) {
    var d = new Date(ms);
    return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - EPOCH) / DAY;
  }
  function serialToMs(s) {
    var w = new Date(EPOCH + Math.round(s * DAY));
    return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds()).getTime();
  }
  function rank(u) { var i = URGENCY.indexOf(str(u)); return i < 0 ? URGENCY.length : i; }

  // the seven cells of a row, padded (the API leaves off trailing blanks)
  function cells(r) { var c = (r || []).slice(0, 7); while (c.length < 7) c.push(""); return c; }
  function rowEmpty(r) { return cells(r).every(blank); }

  // Bounty!A2:G as read → cards. A card is open while F (Collected) is blank.
  function parse(values) {
    var out = [];
    (values || []).forEach(function (r, i) {
      if (rowEmpty(r)) return;
      var c = cells(r);
      out.push({
        row: FIRST_ROW + i, raw: c,
        title: str(c[COL.title]), desc: str(c[COL.desc]), urgency: str(c[COL.urgency]),
        by: str(c[COL.by]), posted: isNum(c[COL.posted]) ? c[COL.posted] : null,
        collected: isNum(c[COL.collected]) ? c[COL.collected] : (blank(c[COL.collected]) ? null : c[COL.collected]),
        collectedBy: str(c[COL.collectedBy]),
        known: URGENCY.indexOf(str(c[COL.urgency])) >= 0
      });
    });
    return out;
  }
  function isOpen(card) { return card.collected == null; }
  // open cards: most urgent first, then the one waiting longest, then sheet order. A row typed by hand with an urgency
  // that isn't one of the five (or none) goes last, so it can't hide above a real High Noon.
  function openCards(list) {
    return list.filter(isOpen).sort(function (a, b) {
      return rank(a.urgency) - rank(b.urgency) || (a.posted == null ? 1e9 : a.posted) - (b.posted == null ? 1e9 : b.posted) || a.row - b.row;
    });
  }
  // collected cards, newest first
  function collectedCards(list) {
    return list.filter(function (c) { return !isOpen(c); }).sort(function (a, b) {
      var x = isNum(a.collected) ? a.collected : 0, y = isNum(b.collected) ? b.collected : 0;
      return y - x || b.row - a.row;
    });
  }
  // open cards in one list per level, in order; the "other" group holds unknown urgencies
  function groups(list) {
    var open = openCards(list), g = URGENCY.map(function (u) { return { urgency: u, cards: [] }; }), other = { urgency: "", cards: [] };
    open.forEach(function (c) { var i = rank(c.urgency); (i < URGENCY.length ? g[i] : other).cards.push(c); });
    return g.concat(other.cards.length ? [other] : []).filter(function (x) { return x.cards.length; });
  }

  // what the form holds → a list of problems (empty = fine)
  function validate(form) {
    var why = [], t = str(form.title), d = str(form.desc);
    if (!t) why.push("Give the bounty a title.");
    if (t.length > MAX_TITLE) why.push("Keep the title to " + MAX_TITLE + " characters (it has " + t.length + ").");
    if (d.length > MAX_DESC) why.push("Keep the description to " + MAX_DESC + " characters (it has " + d.length + ").");
    if (URGENCY.indexOf(form.urgency) < 0) why.push("Pick how urgent it is.");
    return why;
  }
  // a new row A to G
  function newRow(form, person, nowMs) {
    return [str(form.title), str(form.desc), form.urgency, person, msToSerial(nowMs), "", ""];
  }
  function a1(col, row) { return "'" + TAB + "'!" + LETTER[col] + row; }
  // an edit writes only the cells that changed (title, description, urgency), one range per cell
  function editCells(card, form) {
    var out = [], next = [str(form.title), str(form.desc), form.urgency];
    [COL.title, COL.desc, COL.urgency].forEach(function (col, i) {
      if (str(card.raw[col]) !== next[i]) out.push({ range: a1(col, card.row), values: [[next[i]]] });
    });
    return out;
  }
  function collectCells(card, person, nowMs) {
    return [{ range: "'" + TAB + "'!F" + card.row + ":G" + card.row, values: [[msToSerial(nowMs), person]] }];
  }
  function uncollectCells(card) {
    return [{ range: "'" + TAB + "'!F" + card.row + ":G" + card.row, values: [["", ""]] }];
  }
  function rowRange(row) { return "'" + TAB + "'!A" + row + ":" + LAST + row; }
  // the row as it is on the sheet now (a fresh read of rowRange) still matches the card we drew?
  function same(card, fresh) {
    var f = cells(fresh && fresh[0]);
    return card.raw.every(function (v, i) {
      var x = f[i];
      if (isNum(v) || isNum(x)) return isNum(v) && isNum(x) && Math.abs(v - x) < 1e-6;
      return str(v) === str(x);
    });
  }

  // "Dec 27" (this year) or "Dec 27, 2025"
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function shortDate(serial, nowMs) {
    if (!isNum(serial)) return "";
    var d = new Date(serialToMs(serial)), n = new Date(nowMs);
    return MON[d.getMonth()] + " " + d.getDate() + (d.getFullYear() !== n.getFullYear() ? ", " + d.getFullYear() : "");
  }
  // whole days since a serial date (0 = today), by calendar day
  function daysAgo(serial, nowMs) {
    if (!isNum(serial)) return null;
    var a = new Date(serialToMs(serial)), b = new Date(nowMs);
    return Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / DAY);
  }
  function ageText(serial, nowMs) {
    var n = daysAgo(serial, nowMs);
    if (n == null) return "";
    return n <= 0 ? "today" : n === 1 ? "yesterday" : n + " days ago";
  }

  // Settings!B1:B26 → names and sign-in emails (B8, B9, B25, B26) and the calendar (B11)
  function people(settings) {
    var v = function (i) { var r = (settings || [])[i]; return r && !blank(r[0]) ? String(r[0]).trim() : ""; };
    return { j: v(7), h: v(8), emails: { j: v(24).toLowerCase(), h: v(25).toLowerCase() }, calendar: v(10) };
  }

  /* ---------- Calendar tab (P5): our Google Calendar (Settings B11), read only, the next 2 months ---------- */
  var MONTHS_AHEAD = 2;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function keyMs(k) { var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); }
  function addDays(k, n) { var p = k.split("-"); return dayKey(new Date(+p[0], +p[1] - 1, +p[2] + n).getTime()); }
  // the window: today 00:00 to the same date 2 months on (that day included), in the phone's time (Pacific)
  function calWindow(nowMs) {
    var n = new Date(nowMs), a = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    var b = new Date(n.getFullYear(), n.getMonth() + MONTHS_AHEAD, n.getDate() + 1);   // Dec 31 runs to Mar 3 (Feb 31 rolls over): fine
    return { from: a.getTime(), to: b.getTime() };
  }
  function eventsUrl(calId, win, pageToken) {
    return "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(calId) + "/events?singleEvents=true&orderBy=startTime&maxResults=250" +
      "&timeMin=" + encodeURIComponent(new Date(win.from).toISOString()) + "&timeMax=" + encodeURIComponent(new Date(win.to).toISOString()) +
      "&fields=" + encodeURIComponent("nextPageToken,items(id,status,summary,location,start,end,htmlLink,extendedProperties)") +
      (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : "");
  }
  // one API event → what the tab draws. All-day events: start.date and an end.date the day after the last day.
  function calEvent(e) {
    if (!e || e.status === "cancelled" || !e.start) return null;
    var allDay = !!e.start.date, s, t, sk, lk;
    if (allDay) {
      sk = e.start.date; lk = e.end && e.end.date ? addDays(e.end.date, -1) : sk; if (lk < sk) lk = sk;
      s = keyMs(sk); t = keyMs(addDays(lk, 1));
    } else {
      s = Date.parse(e.start.dateTime); t = e.end && e.end.dateTime ? Date.parse(e.end.dateTime) : s;
      if (!isFinite(s)) return null; if (!(t >= s)) t = s;
      sk = dayKey(s); lk = dayKey(t > s ? t - 1 : s);   // ending at midnight doesn't spill into the next day
    }
    var priv = e.extendedProperties && e.extendedProperties["private"];
    return { id: e.id, title: str(e.summary) || "(no title)", location: str(e.location), allDay: allDay, start: s, end: t,
      firstKey: sk, lastKey: lk, link: e.htmlLink || "", shift: !!(priv && priv.lvShift === "1") };
  }
  // weeks (Monday to Sunday, as the Spec's weeks run) from the window's first day to its last, each with its days that
  // have events; a week with none is kept (empty) so a free week shows. An event spanning days shows on each day it covers.
  function agenda(events, win) {
    var firstKey = dayKey(win.from), lastKey = dayKey(win.to - 1), weeks = [], byDay = {};
    events.forEach(function (ev) {
      for (var k = ev.firstKey < firstKey ? firstKey : ev.firstKey, n = 0; k <= ev.lastKey && k <= lastKey && n < 400; k = addDays(k, 1), n++) {
        (byDay[k] = byDay[k] || []).push({ ev: ev, first: k === ev.firstKey, last: k === ev.lastKey });
      }
    });
    var d0 = new Date(keyMs(firstKey)), monday = addDays(firstKey, -((d0.getDay() + 6) % 7));
    for (var w = monday; w <= lastKey; w = addDays(w, 7)) {
      var days = [];
      for (var i = 0; i < 7; i++) {
        var k = addDays(w, i);
        if (k < firstKey || k > lastKey || !byDay[k]) continue;
        days.push({ key: k, items: byDay[k].sort(function (a, b) {
          return (b.ev.allDay - a.ev.allDay) || a.ev.start - b.ev.start || (a.ev.title < b.ev.title ? -1 : 1);
        }) });
      }
      weeks.push({ monday: w, days: days });
    }
    return weeks;
  }
  var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function dayLabel(k, nowMs) {
    var t = dayKey(nowMs), d = new Date(keyMs(k));
    var base = DOW[d.getDay()] + ", " + MON[d.getMonth()] + " " + d.getDate();
    return k === t ? "Today · " + base : k === addDays(t, 1) ? "Tomorrow · " + base : base;
  }
  function clock(ms) {
    var d = new Date(ms), h = d.getHours(), m = d.getMinutes();
    return (h % 12 || 12) + (m ? ":" + pad(m) : "") + (h < 12 ? " am" : " pm");
  }
  // "9 am – 10:30 am", "All day", "from 8 pm" (first day of an overnight), "until 7 am", "all day" in the middle
  function timeLabel(item) {
    var e = item.ev;
    if (e.allDay) return item.first && item.last ? "All day" : "All day · " + (item.first ? "until " + shortKey(e.lastKey) : item.last ? "last day" : "continues");
    if (item.first && item.last) return e.end > e.start ? clock(e.start) + " – " + clock(e.end) : clock(e.start);
    if (item.first) return "from " + clock(e.start);
    if (item.last) return "until " + clock(e.end);
    return "all day (continues)";
  }
  function shortKey(k) { var d = new Date(keyMs(k)); return MON[d.getMonth()] + " " + d.getDate(); }
  function weekLabel(monday) { return "Week of " + shortKey(monday); }

  /* ---------- Habits tab (P7): the money math is PurserBudgets.habitsPlan and LVHorizon; these are the tab's own rules ---------- */
  var GOAL_STEP = 0.05, GOAL_MIN = 0.05, GOAL_MAX = 1;   // 5% a tap (Jensen, Dec 27), Settings B40
  var HABITS_FROM = "2027-01";                            // the first month the new averages run (PurserBudgets.RULES_FROM)
  // the month the tab plans: this month, or January 2027 until then (Jensen, Dec 27: open on January now)
  function planMonth(todayK, from) { var ym = String(todayK).slice(0, 7), f = from || HABITS_FROM; return ym < f ? f : ym; }
  // one tap of − (dir -1) or + (dir +1) from the goal as read now: to the next 5% step, kept between 5% and 100%
  function goalStep(goal, dir) {
    var g = typeof goal === "number" && isFinite(goal) ? goal : 0.5;
    var steps = g / GOAL_STEP, next = dir > 0 ? Math.floor(steps + 1e-9) + 1 : Math.ceil(steps - 1e-9) - 1;
    return Math.round(Math.min(GOAL_MAX, Math.max(GOAL_MIN, next * GOAL_STEP)) * 100) / 100;
  }
  // habitsPlan → what the gap line says. state "over" / "under" / "none" (no goal or no paycheck budget);
  // floor = the share Reoccurring + Surprises alone take; meetPct = the smallest whole goal % these budgets meet
  function gap(plan) {
    if (!plan || plan.allowed == null || !(plan.income > 0)) return { state: "none" };
    return { state: plan.meets ? "under" : "over", cents: Math.abs(plan.left),
      floorPct: Math.round((plan.reoccurring + plan.surprises) / plan.income * 100),
      meetPct: Math.ceil(plan.share * 100 - 1e-9) };
  }
  // each Habits category's tile: budget and spent this month (cents; refunds can make spent < 0, the ring starts at 0)
  function tiles(plan, sums, ym) {
    return (plan && plan.cats || []).map(function (c) {
      var spent = (sums && sums[String(c.name).toLowerCase() + "|" + ym]) || 0, b = c.cents > 0 ? c.cents : 0;
      var t = { name: c.name, budget: b, spent: spent, pct: b > 0 ? Math.max(0, spent) / b * 100 : null, how: c.how, since: c.since };
      // a budget that rolls over (Dec 31): the ring fills against what can be spent this month; budget stays the month's own
      if (c.carry != null) { t.carry = c.carry; t.avail = c.avail; t.pct = c.avail > 0 ? Math.max(0, spent) / c.avail * 100 : spent > 0 ? 200 : null; }
      return t;
    });
  }

  // The block chart (Detailed view on the Habits tab, Jensen Dec 28): a squarified treemap. items: [{v: number > 0, ...}],
  // laid out biggest first in the rectangle x, y, w, h; returns [{item, x, y, w, h}] covering it exactly (items with v <= 0 are left out).
  function treemap(items, x, y, w, h) {
    var list = (items || []).filter(function (i) { return i && i.v > 0; }).slice().sort(function (a, b) { return b.v - a.v; });
    var tot = list.reduce(function (s, i) { return s + i.v; }, 0), out = [];
    if (!tot || !(w > 0) || !(h > 0)) return out;
    var sc = w * h / tot, it = list.map(function (i) { return { item: i, a: i.v * sc }; });
    function worst(row, side) {
      var s = 0, mx = 0, mn = Infinity; row.forEach(function (b) { s += b.a; mx = Math.max(mx, b.a); mn = Math.min(mn, b.a); });
      return Math.max(side * side * mx / (s * s), s * s / (side * side * mn));
    }
    while (it.length) {
      var side = Math.min(w, h), row = [it[0]], k = 1;
      while (k < it.length && worst(row.concat([it[k]]), side) <= worst(row, side)) { row.push(it[k]); k++; }
      var rs = row.reduce(function (s, b) { return s + b.a; }, 0), last = k === it.length;
      if (w >= h) { var rw = last ? w : rs / h, yy = y; row.forEach(function (b, i) { var bh = i === row.length - 1 ? y + h - yy : b.a / rw; out.push({ item: b.item, x: x, y: yy, w: rw, h: bh }); yy += bh; }); x += rw; w -= rw; }
      else { var rh = last ? h : rs / w, xx = x; row.forEach(function (b, i) { var bw = i === row.length - 1 ? x + w - xx : b.a / rh; out.push({ item: b.item, x: xx, y: y, w: bw, h: rh }); xx += bw; }); y += rh; h -= rh; }
      it = it.slice(k);
    }
    return out;
  }
  // Groups as blocks, each filled with its own categories: groups [{v, cats: [{v}]}] (a group with no cats stays one block).
  function groupedTreemap(groups, w, h) {
    var out = [];
    treemap(groups, 0, 0, w, h).forEach(function (g) {
      var cats = (g.item.cats || []).filter(function (c) { return c.v > 0; });
      if (!cats.length) { out.push({ item: g.item, group: g.item, x: g.x, y: g.y, w: g.w, h: g.h }); return; }
      var sum = cats.reduce(function (s, c) { return s + c.v; }, 0);
      // categories that add up to less than the group's total leave the rest as an unnamed block of the group
      if (g.item.v - sum > 0.5) cats = cats.concat([{ v: g.item.v - sum, rest: true }]);
      treemap(cats, g.x, g.y, g.w, g.h).forEach(function (r) { r.group = g.item; out.push(r); });
    });
    return out;
  }

  var api = {
    GOAL_STEP: GOAL_STEP, HABITS_FROM: HABITS_FROM, planMonth: planMonth, goalStep: goalStep, gap: gap, tiles: tiles, treemap: treemap, groupedTreemap: groupedTreemap,
    MONTHS_AHEAD: MONTHS_AHEAD, calWindow: calWindow, eventsUrl: eventsUrl, calEvent: calEvent, agenda: agenda,
    dayLabel: dayLabel, timeLabel: timeLabel, weekLabel: weekLabel, dayKey: dayKey,
    TAB: TAB, LAST: LAST, URGENCY: URGENCY, DEFAULT_URGENCY: DEFAULT_URGENCY, MAX_TITLE: MAX_TITLE, MAX_DESC: MAX_DESC, COL: COL,
    RANGE: "'" + TAB + "'!A2:" + LAST,
    msToSerial: msToSerial, serialToMs: serialToMs, rank: rank, parse: parse, isOpen: isOpen, openCards: openCards,
    collectedCards: collectedCards, groups: groups, validate: validate, newRow: newRow, editCells: editCells,
    collectCells: collectCells, uncollectCells: uncollectCells, rowRange: rowRange, same: same,
    shortDate: shortDate, daysAgo: daysAgo, ageText: ageText, people: people
  };
  root.ChartroomCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(this);
