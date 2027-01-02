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

  /* ---------- Calendar tab (P5): our Google Calendar (Settings B11), the next 12 months (2 until Jan 1 2027; Jensen) ---------- */
  var MONTHS_AHEAD = 12;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function keyMs(k) { var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); }
  function addDays(k, n) { var p = k.split("-"); return dayKey(new Date(+p[0], +p[1] - 1, +p[2] + n).getTime()); }
  // the window: today 00:00 to the same date 12 months on (that day included), in the phone's time (Pacific)
  function calWindow(nowMs) {
    var n = new Date(nowMs), a = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    var b = new Date(n.getFullYear(), n.getMonth() + MONTHS_AHEAD, n.getDate() + 1);   // Feb 29 + 12 months rolls over to Mar 1: fine
    var monday = new Date(a.getFullYear(), a.getMonth(), a.getDate() - ((a.getDay() + 6) % 7));
    return { from: a.getTime(), to: b.getTime(), fetchFrom: monday.getTime() };   // fetchFrom: this week's beans count its past days
  }
  function eventsUrl(calId, win, pageToken) {
    return "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(calId) + "/events?singleEvents=true&orderBy=startTime&maxResults=250" +
      "&timeMin=" + encodeURIComponent(new Date(win.fetchFrom || win.from).toISOString()) + "&timeMax=" + encodeURIComponent(new Date(win.to).toISOString()) +
      "&fields=" + encodeURIComponent("nextPageToken,items(id,status,summary,location,start,end,htmlLink,extendedProperties,colorId,organizer,recurringEventId,originalStartTime)") +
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
    var priv = e.extendedProperties && e.extendedProperties["private"], code = readCode(e.summary, priv);
    var shift = !!(priv && priv.lvShift === "1"), invite = !!(e.organizer && e.organizer.self === false);
    var reminder = !!(priv && priv.lvKind === "reminder");
    return { id: e.id, title: code.name || "(no title)", raw: str(e.summary), location: str(e.location), allDay: allDay, start: s, end: t,
      firstKey: sk, lastKey: lk, link: e.htmlLink || "", shift: shift, invite: invite, reminder: reminder,
      who: code.who, beans: code.beans, coded: code.coded, colorId: str(e.colorId), series: str(e.recurringEventId),
      orig: e.originalStartTime || null, startRaw: e.start, endRaw: e.end || null, tagged: !!code.tagged };
  }

  /* ---------- event codes (Jensen, Jan 1 2027): WHO-Name-BEANS in the title ---------- */
  // WHO is J, H or HJ (JH read as HJ), capitals only, before the first hyphen; BEANS is a whole number 0 to 99 after the last
  // hyphen, and only when WHO is there (spaces around either hyphen are fine: "HJ - Trip - 3"). Everything between is the name, hyphens and all ("HJ-Follow-up-1"). No WHO = nobody's:
  // the whole title is the name and it costs nothing. WHO with no number = not scored (0 until someone scores it).
  function parseTitle(summary) {
    var t = str(summary), m = /^(HJ|JH|H|J)\s*-\s*(\S.*)$/.exec(t);
    if (!m) return { who: "", name: t, beans: null, coded: false };
    var rest = m[2], b = /^(.*\S)\s*-\s*(\d{1,2})$/.exec(rest);
    return { who: m[1] === "JH" ? "HJ" : m[1], name: (b ? b[1] : rest).trim(), beans: b ? +b[2] : null, coded: true };
  }
  // who and beans as hidden tags (Jensen, Jan 1 2027, evening): private extended properties lvWho ("J", "H", "HJ" or "none")
  // and lvBeans ("0".."99", or "" for not scored). When an event has lvWho, the tags win and the title is just the name;
  // without it, the title's code is read as before (events made before the tags, or typed in Google's app with a code).
  function readCode(summary, priv) {
    var w = priv && priv.lvWho;
    if (w == null) return parseTitle(summary);
    w = String(w).toUpperCase(); if (w === "JH") w = "HJ";
    var who = w === "J" || w === "H" || w === "HJ" ? w : "", b = priv.lvBeans == null ? "" : String(priv.lvBeans).trim();
    var beans = who && /^\d{1,2}$/.test(b) ? +b : null;
    return { who: who, name: str(summary), beans: beans, coded: !!who, tagged: true };
  }
  function tagsFor(who, beans) {
    var w = who === "J" || who === "H" || who === "HJ" ? who : "none";
    return { lvWho: w, lvBeans: w !== "none" && typeof beans === "number" && beans >= 0 && beans <= 99 && beans === Math.floor(beans) ? String(beans) : "" };
  }
  // the title code, still read from old titles ("HJ-Swim-2", "J-Dentist", "Car service"); the card now writes plain names
  function makeTitle(who, name, beans) {
    var n = str(name).replace(/\s+/g, " ");
    if (who !== "J" && who !== "H" && who !== "HJ") return n;
    return who + "-" + n + (typeof beans === "number" && beans >= 0 && beans <= 99 && beans === Math.floor(beans) ? "-" + beans : "");
  }
  // what an event costs the week: beans for each person on it. Shifts (work), invites (we can't score them), reminders and
  // events nobody is on cost nothing; a coded event with no number is "not scored" and counts 0.
  function beansOf(ev) {
    if (!ev || ev.shift || ev.invite || ev.reminder || !ev.coded || ev.beans == null) return 0;
    return ev.beans * ev.who.length;
  }
  function unscored(ev) { return !!(ev && ev.coded && ev.beans == null && !ev.shift && !ev.invite && !ev.reminder); }
  // a week's beans: each event once, in the week its first day falls (Monday to Sunday), days before today included
  function weekBeans(events, monday) {
    var sunday = addDays(monday, 6), out = { total: 0, unscored: 0 };
    (events || []).forEach(function (ev) {
      if (ev.firstKey < monday || ev.firstKey > sunday) return;
      out.total += beansOf(ev); if (unscored(ev)) out.unscored++;
    });
    return out;
  }
  // Google Calendar's 11 event colors (colorId), as its apps show them; a category is a name for one of them
  var GCOLORS = [["1", "Lavender", "#7986cb"], ["2", "Sage", "#33b679"], ["3", "Grape", "#8e24aa"], ["4", "Flamingo", "#e67c73"],
    ["5", "Banana", "#f6bf26"], ["6", "Tangerine", "#f4511e"], ["7", "Peacock", "#039be5"], ["8", "Graphite", "#616161"],
    ["9", "Blueberry", "#3f51b5"], ["10", "Basil", "#0b8043"], ["11", "Tomato", "#d50000"]].map(function (c) { return { id: c[0], name: c[1], hex: c[2] }; });
  var CATS_RANGE = "'Calendar Categories'!A2:C";
  // the Calendar Categories tab (A category, B Google color name, C notes) → { list: [{name, id, color, hex}], byId, problems }.
  // A color named twice keeps its first row; an unknown color name is a problem and that row is skipped.
  function readCats(values) {
    var out = { list: [], byId: {}, problems: [] };
    (values || []).forEach(function (r, i) {
      var name = str(r && r[0]), cn = str(r && r[1]).toLowerCase();
      if (!name && !cn) return;
      var g = GCOLORS.filter(function (c) { return c.name.toLowerCase() === cn; })[0];
      if (!name || !g) { out.problems.push("Calendar Categories row " + (i + 2) + ": " + (!name ? "no category name" : "\"" + str(r[1]) + "\" isn't one of Google's 11 event colors")); return; }
      if (out.byId[g.id]) { out.problems.push("Calendar Categories row " + (i + 2) + ": " + g.name + " is already " + out.byId[g.id].name); return; }
      var c = { name: name, id: g.id, color: g.name, hex: g.hex }; out.list.push(c); out.byId[g.id] = c;
    });
    return out;
  }
  /* ---------- the event card (Jan 1 2027): what LV writes to Google Calendar ---------- */
  var TZ = "America/Los_Angeles";
  var REPEATS = [{ key: "", label: "Doesn't repeat", rule: "" }, { key: "weekly", label: "Weekly", rule: "RRULE:FREQ=WEEKLY" },
    { key: "2weeks", label: "Every 2 weeks", rule: "RRULE:FREQ=WEEKLY;INTERVAL=2" }, { key: "monthly", label: "Monthly, same date", rule: "RRULE:FREQ=MONTHLY" },
    { key: "yearly", label: "Yearly", rule: "RRULE:FREQ=YEARLY" }];
  // a series' recurrence (Google's list of lines) → one of our repeat keys, or "custom" (anything else: kept untouched)
  function repeatOf(recurrence) {
    var lines = (recurrence || []).filter(function (l) { return /^RRULE:/i.test(l); }), other = (recurrence || []).length - lines.length;
    if (!lines.length) return "";
    if (lines.length > 1 || other) return "custom";
    var r = REPEATS.filter(function (x) { return x.rule && x.rule === lines[0].toUpperCase(); })[0];
    return r ? r.key : "custom";
  }
  function ruleFor(key) { var r = REPEATS.filter(function (x) { return x.key === key; })[0]; return r ? r.rule : null; }
  function hhmm(ms) { var d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  // a form: { kind: "event"|"reminder", name, who: "J"|"H"|"HJ"|"", allDay, startDate, startTime, endDate, endTime, beans: n|null,
  // colorId: "1".."11"|"", repeat: key|"custom" }. Problems in plain words, or "" when it can be saved.
  function checkForm(f) {
    if (!str(f.name)) return "Say what it is.";
    if (/^(HJ|JH|H|J)\s*-/.test(str(f.name))) return "Leave the J / H code off the name: pick who below.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startDate || "")) return "Pick the day it starts.";
    if (f.kind === "reminder") return "";
    if (f.beans != null && !(f.beans >= 0 && f.beans <= 99 && f.beans === Math.floor(f.beans))) return "Beans are a whole number, 0 to 99.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.endDate || "")) return "Pick the day it ends.";
    if (f.allDay) return f.endDate < f.startDate ? "It can't end before it starts." : "";
    if (!/^\d{2}:\d{2}$/.test(f.startTime || "") || !/^\d{2}:\d{2}$/.test(f.endTime || "")) return "Pick the start and end times, or turn on All day.";
    return f.endDate + "T" + f.endTime <= f.startDate + "T" + f.startTime ? "It has to end after it starts." : "";
  }
  // the form → a Google Calendar event body: the title is the plain name; who, beans and the type are hidden tags (lvWho,
  // lvBeans, lvKind). Reminders: one all-day day, no beans, lvKind=reminder (events get lvKind=event, so switching needs no deletes). recurrence only when withRepeat (a series' single day can't have one).
  function eventBody(f, withRepeat) {
    var rem = f.kind === "reminder", priv = tagsFor(f.who, rem ? null : f.beans); priv.lvKind = rem ? "reminder" : "event";
    var b = { summary: str(f.name).replace(/\s+/g, " "), colorId: f.colorId ? String(f.colorId) : null, extendedProperties: { "private": priv } };
    if (rem || f.allDay) {
      var last = rem ? f.startDate : f.endDate;
      b.start = { date: f.startDate, dateTime: null, timeZone: null }; b.end = { date: addDays(last, 1), dateTime: null, timeZone: null };
    } else {
      b.start = { dateTime: f.startDate + "T" + f.startTime + ":00", timeZone: TZ, date: null };
      b.end = { dateTime: f.endDate + "T" + f.endTime + ":00", timeZone: TZ, date: null };
    }
    if (withRepeat && f.repeat !== "custom") b.recurrence = f.repeat ? [ruleFor(f.repeat)] : [];
    return b;
  }
  // a shown event (+ its series' recurrence) → the form, for editing
  function formOf(ev, recurrence) {
    var f = { kind: ev.reminder ? "reminder" : "event", name: ev.coded || ev.tagged ? ev.title : ev.raw || ev.title, who: ev.who, allDay: ev.allDay,
      startDate: ev.firstKey, endDate: ev.lastKey, startTime: ev.allDay ? "" : hhmm(ev.start), endTime: ev.allDay ? "" : hhmm(ev.end),
      beans: ev.beans, colorId: ev.colorId || "", repeat: ev.series ? repeatOf(recurrence) : "" };
    if (!ev.allDay && ev.end > ev.start && dayKey(ev.end) !== dayKey(ev.end - 1)) f.endDate = dayKey(ev.end);   // ends at midnight: the next day 00:00
    return f;
  }
  // a new card: today (or the day given), the next whole hour for an hour, the person signed in, not scored
  function blankForm(nowMs, who, dayK) {
    var n = new Date(nowMs), h = Math.min(22, n.getHours() + 1), k = dayK || dayKey(nowMs);
    return { kind: "event", name: "", who: who || "", allDay: false, startDate: k, endDate: k, startTime: pad(h) + ":00", endTime: pad(h + 1) + ":00",
      beans: null, colorId: "", repeat: "" };
  }
  // "This and following": the series' rule cut to end just before this day. Timed: UNTIL one second before it (UTC);
  // all-day: UNTIL the day before. A rule with COUNT can't be cut safely here (null: do it in Google's app).
  function cutRule(recurrence, instStart) {
    var out = [], bad = false;
    (recurrence || []).forEach(function (l) {
      if (!/^RRULE:/i.test(l)) { out.push(l); return; }
      if (/(^|;)COUNT=/i.test(l.slice(6))) { bad = true; return; }
      var parts = l.slice(6).split(";").filter(function (p) { return p && !/^UNTIL=/i.test(p); }), until;
      if (instStart.date) until = addDays(instStart.date, -1).replace(/-/g, "");
      else { var d = new Date(Date.parse(instStart.dateTime) - 1000); until = d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); }
      out.push("RRULE:" + parts.concat(["UNTIL=" + until]).join(";"));
    });
    return bad ? null : out;
  }
  // "All of them": move the series' first event by as much as this day moved, keeping its own length from the form
  function shiftSeries(masterStart, instOrig, body) {
    if (body.start.date) {
      var dd = Math.round((keyMs(body.start.date) - keyMs(instOrig.date || dayKey(Date.parse(instOrig.dateTime)))) / 864e5);
      var ms = masterStart.date || dayKey(Date.parse(masterStart.dateTime)), len = Math.round((keyMs(body.end.date) - keyMs(body.start.date)) / 864e5);
      return { start: { date: addDays(ms, dd), dateTime: null, timeZone: null }, end: { date: addDays(addDays(ms, dd), len), dateTime: null, timeZone: null } };
    }
    var localMs = function (s) { var p = s.split(/[-T:]/); return new Date(+p[0], +p[1] - 1, +p[2], +p[3], +p[4], +(p[5] || 0)).getTime(); };
    var origMs = instOrig.dateTime ? Date.parse(instOrig.dateTime) : keyMs(instOrig.date), delta = localMs(body.start.dateTime) - origMs;
    var mStart = masterStart.dateTime ? Date.parse(masterStart.dateTime) : keyMs(masterStart.date), dur = localMs(body.end.dateTime) - localMs(body.start.dateTime);
    var iso = function (ms) { var d = new Date(ms); return dayKey(ms) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":00"; };
    return { start: { dateTime: iso(mStart + delta), timeZone: TZ, date: null }, end: { dateTime: iso(mStart + delta + dur), timeZone: TZ, date: null } };
  }
  // the fields of a Google event worth copying back after a delete (Undo)
  function copyBack(e) {
    var out = {};
    ["summary", "description", "location", "start", "end", "recurrence", "colorId", "extendedProperties", "reminders", "transparency", "visibility"].forEach(function (k) { if (e && e[k] != null) out[k] = e[k]; });
    return out;
  }
  function gcolor(id) { return GCOLORS.filter(function (c) { return c.id === String(id); })[0] || null; }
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
          return (b.ev.reminder - a.ev.reminder) || (b.ev.allDay - a.ev.allDay) || a.ev.start - b.ev.start || (a.ev.title < b.ev.title ? -1 : 1);
        }) });
      }
      weeks.push({ monday: w, days: days, beans: weekBeans(events, w) });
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
  // the page draws a run of empty weeks as one line (Jan 1 2027, with the 12-month window): weeks → items, each either
  // { week } or { gap: [first monday, last sunday] }. The first week (this one) always shows on its own.
  function runs(weeks) {
    var out = [];
    (weeks || []).forEach(function (w, i) {
      var last = out[out.length - 1];
      if (i === 0 || w.days.length) { out.push({ week: w }); return; }
      if (last && last.gap) last.gap[1] = addDays(w.monday, 6); else out.push({ gap: [w.monday, addDays(w.monday, 6)] });
    });
    return out;
  }
  function gapLabel(g) { return g[0] === addDays(g[1], -6) ? "Week of " + shortKey(g[0]) + ": nothing on the calendar" : shortKey(g[0]) + " to " + shortKey(g[1]) + ": nothing on the calendar"; }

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

  /* ---------- shares of the Habits pot (Jensen, Jan 2): whole percents that always add up to 100 ---------- */
  // whole numbers adding up to total, in proportion to x (largest remainders first, then the bigger one)
  function whole(x, total) {
    var sum = x.reduce(function (t, v) { return t + v; }, 0), ex = x.map(function (v) { return sum > 0 ? v / sum * total : total / x.length; });
    var out = ex.map(function (v) { return Math.floor(v + 1e-9); }), left = Math.round(total - out.reduce(function (t, v) { return t + v; }, 0));
    ex.map(function (v, i) { return [v - out[i], v, i]; }).sort(function (a, b) { return Math.abs(b[0] - a[0]) > 1e-9 ? b[0] - a[0] : b[1] - a[1] || a[2] - b[2]; })
      .slice(0, left).forEach(function (r) { out[r[2]]++; });
    return out;
  }
  // budgets (cents) → shares; and shares of a pot (cents) → budgets adding up to it exactly (a pot at or below 0 gives $0 each)
  function shares(cents) { return whole(cents.map(function (c) { return Math.max(0, c || 0); }), 100); }
  function split(pot, sh) { return pot > 0 ? whole(sh, pot) : sh.map(function () { return 0; }); }
  // the smallest share that covers what's already spent of each category this month, after what earlier months left or overspent
  function floors(list, pot) { return list.map(function (t) { var need = Math.max(0, t.spent) - (t.carry || 0); return need > 0 && pot > 0 ? Math.min(100, Math.ceil(need / pot * 100 - 1e-9)) : 0; }); }
  // base with category i set to target: the others give (or take back) in proportion, but never give money already spent.
  // i stops at what the others can give, and isn't lowered below its own floor.
  function rebalance(base, i, target, floor) {
    var free = base.map(function (b, j) { return j === i ? 0 : Math.max(0, b - floor[j]); }), F = free.reduce(function (t, v) { return t + v; }, 0);
    var to = Math.max(Math.min(base[i], floor[i]), Math.min(target, base[i] + F)), take = to - base[i];
    if (!take) return base.slice();
    var moved = whole(take > 0 ? free : base.map(function (b, j) { return j === i ? 0 : b; }), Math.abs(take));
    if (take < 0 && !base.some(function (b, j) { return j !== i && b > 0; })) { moved = whole(base.map(function (b, j) { return j === i ? 0 : 1; }), -take); }
    return base.map(function (b, j) { return j === i ? to : take > 0 ? b - moved[j] : b + moved[j]; });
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
    GOAL_STEP: GOAL_STEP, HABITS_FROM: HABITS_FROM, planMonth: planMonth, goalStep: goalStep, gap: gap, tiles: tiles, whole: whole, shares: shares, split: split, floors: floors, rebalance: rebalance, treemap: treemap, groupedTreemap: groupedTreemap,
    MONTHS_AHEAD: MONTHS_AHEAD, calWindow: calWindow, eventsUrl: eventsUrl, calEvent: calEvent, agenda: agenda,
    parseTitle: parseTitle, makeTitle: makeTitle, readCode: readCode, tagsFor: tagsFor, beansOf: beansOf, unscored: unscored, weekBeans: weekBeans, GCOLORS: GCOLORS,
    CATS_RANGE: CATS_RANGE, readCats: readCats, gcolor: gcolor, TZ: TZ, REPEATS: REPEATS, repeatOf: repeatOf, ruleFor: ruleFor,
    checkForm: checkForm, eventBody: eventBody, formOf: formOf, blankForm: blankForm, cutRule: cutRule, shiftSeries: shiftSeries, copyBack: copyBack,
    dayLabel: dayLabel, timeLabel: timeLabel, runs: runs, gapLabel: gapLabel, weekLabel: weekLabel, dayKey: dayKey,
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
