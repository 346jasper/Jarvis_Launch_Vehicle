// test-chartroom.js: the Chartroom's Bounty rules (js/chartroom-core.js), in Node. Made-up cards only (this repo is public).
// Run: TZ=America/Los_Angeles node tests/test-chartroom.js
"use strict";
var K = require("../js/chartroom-core.js");
var fails = 0;
function check(ok, what) { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) fails++; }
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

var NOW = new Date(2026, 11, 27, 16, 30).getTime();
var s = function (y, m, d, h, mi) { return K.msToSerial(new Date(y, m - 1, d, h || 0, mi || 0).getTime()); };

check(K.TAB === "Bounty" && K.RANGE === "'Bounty'!A2:G", "reads Bounty!A2:G");
check(eq(K.URGENCY, ["High Noon", "Infamous", "Wanted", "Drifter", "Tumbleweed"]), "five urgency levels, most urgent first");
check(K.DEFAULT_URGENCY === "Wanted", "a new card starts at Wanted, the middle level");

// serials round-trip in the sheet's time zone, and match the Helm's rule
var T = require("../js/translate.js");
var ms = new Date(2026, 11, 27, 16, 30).getTime();
check(Math.abs(K.msToSerial(ms) - T.msToSerial(ms)) < 1e-9 && K.serialToMs(K.msToSerial(ms)) === ms, "date-time serials match the Helm's and round-trip");
check(Math.abs(s(2026, 12, 27) - 46383) < 1e-9, "2026-12-27 is serial 46383 (as Google Sheets counts)");

var values = [
  ["Wash the car", "", "Drifter", "Jensen", s(2026, 12, 20, 9)],
  [],                                                                         // a blank row is skipped
  ["Call the landlord", "About the heater", "High Noon", "Haley", s(2026, 12, 26, 8)],
  ["Return the box", "Whole Foods counter", "Wanted", "Jensen", s(2026, 12, 22, 12), s(2026, 12, 27, 10), "Haley"],
  ["Book the dentist", "", "High Noon", "Jensen", s(2026, 12, 24, 18)],
  ["Hand-typed one", "", "ASAP", "Jensen", s(2026, 12, 1)],
  ["Sort the mail", "", "Wanted", "Haley", s(2026, 12, 25, 7)],
  ["Old win", "", "Tumbleweed", "Haley", s(2026, 12, 2), s(2026, 12, 3), "Jensen"]
];
var cards = K.parse(values);
check(cards.length === 7 && cards[0].row === 2 && cards[1].row === 4 && cards[6].row === 9, "parse: blank rows skipped, sheet row numbers kept (header is row 1)");
check(cards[2].collected != null && cards[2].collectedBy === "Haley" && !K.isOpen(cards[2]), "a card with Collected filled is collected");
check(cards[4].known === false && cards[0].known === true, "an urgency that isn't one of the five is marked");

var open = K.openCards(cards).map(function (c) { return c.title; });
check(eq(open, ["Book the dentist", "Call the landlord", "Sort the mail", "Wash the car", "Hand-typed one"]),
  "open cards: High Noon first, oldest posted first within a level, an unknown urgency last (" + open.join(", ") + ")");
check(eq(K.collectedCards(cards).map(function (c) { return c.title; }), ["Return the box", "Old win"]), "collected cards: newest collected first");
var g = K.groups(cards);
check(eq(g.map(function (x) { return [x.urgency, x.cards.length]; }), [["High Noon", 2], ["Wanted", 1], ["Drifter", 1], ["", 1]]),
  "groups: one per level that has cards, empty levels left out, unknown last");

// the form
check(eq(K.validate({ title: "  ", desc: "", urgency: "Wanted" }), ["Give the bounty a title."]), "a title is required");
check(K.validate({ title: "x", desc: "", urgency: "Soon" }).length === 1, "the urgency must be one of the five");
check(K.validate({ title: new Array(82).join("a"), desc: "", urgency: "Wanted" }).length === 1, "titles over 80 characters are refused");
check(K.validate({ title: "ok", desc: new Array(302).join("b"), urgency: "Wanted" }).length === 1, "descriptions over 300 characters are refused");
check(eq(K.validate({ title: "Buy stamps", desc: "", urgency: "Tumbleweed" }), []), "a good card passes");

var row = K.newRow({ title: " Buy stamps ", desc: " at the post office ", urgency: "Tumbleweed" }, "Haley", NOW);
check(eq(row.slice(0, 4), ["Buy stamps", "at the post office", "Tumbleweed", "Haley"]) && Math.abs(row[4] - s(2026, 12, 27, 16, 30)) < 1e-9 && row[5] === "" && row[6] === "",
  "a new row: A to D trimmed, E now, F and G blank");

var c = cards[1];   // Call the landlord, row 4
check(eq(K.editCells(c, { title: "Call the landlord", desc: "About the heater", urgency: "High Noon" }), []), "an edit that changes nothing writes nothing");
check(eq(K.editCells(c, { title: "Call the landlord", desc: "About the heater", urgency: "Infamous" }), [{ range: "'Bounty'!C4", values: [["Infamous"]] }]),
  "an edit writes only the cell that changed");
check(eq(K.editCells(c, { title: "Call Sam", desc: "", urgency: "High Noon" }).map(function (d) { return d.range; }), ["'Bounty'!A4", "'Bounty'!B4"]),
  "title and description changes are one cell each; D to G are never touched by an edit");
var col = K.collectCells(c, "Jensen", NOW);
check(col.length === 1 && col[0].range === "'Bounty'!F4:G4" && Math.abs(col[0].values[0][0] - s(2026, 12, 27, 16, 30)) < 1e-9 && col[0].values[0][1] === "Jensen",
  "collecting writes F (now) and G (who) on the card's row only");
check(eq(K.uncollectCells(cards[2]), [{ range: "'Bounty'!F5:G5", values: [["", ""]] }]), "putting a card back clears F and G");
check(K.rowRange(7) === "'Bounty'!A7:G7", "a card's row range");

// the check before a write
check(K.same(c, [values[2].slice()]), "the same row read again matches");
check(K.same(cards[0], [["Wash the car", "", "Drifter", "Jensen", values[0][4]]]), "trailing blanks left off by the API still match");
check(!K.same(c, [["Call the landlord", "About the heater", "Infamous", "Haley", values[2][4]]]), "a changed urgency is caught");
check(!K.same(c, [[]]), "a row emptied by hand is caught");
check(!K.same(c, [values[2].concat([s(2026, 12, 27), "Haley"])]), "a card collected on the other phone is caught");

// dates
check(K.ageText(s(2026, 12, 27, 1), NOW) === "today" && K.ageText(s(2026, 12, 26, 23), NOW) === "yesterday" && K.ageText(s(2026, 12, 20, 9), NOW) === "7 days ago",
  "age by calendar day: today, yesterday, n days ago");
check(K.shortDate(s(2026, 12, 3), NOW) === "Dec 3" && K.shortDate(s(2025, 11, 2), NOW) === "Nov 2, 2025", "short dates carry the year only when it isn't this year");

// Settings
var st = []; for (var i = 0; i < 26; i++) st.push([""]);
st[7] = ["Jensen"]; st[8] = ["Haley"]; st[10] = ["cal@example.com"]; st[24] = ["Jensen.Test@Example.com"]; st[25] = ["haley.test@example.com"];
var pp = K.people(st);
check(pp.j === "Jensen" && pp.h === "Haley" && pp.emails.j === "jensen.test@example.com" && pp.calendar === "cal@example.com", "names B8/B9, emails B25/B26 (any case), calendar B11");

// ---------- Calendar tab (P5) ----------
var win = K.calWindow(NOW);
check(K.dayKey(win.from) === "2026-12-27" && K.dayKey(win.to) === "2027-12-28" && new Date(win.from).getHours() === 0,
  "window: today 00:00 through Dec 27 2027 (12 months on), the end exclusive at Dec 28 00:00");
var w31 = K.calWindow(new Date(2026, 11, 31, 9).getTime());
check(K.dayKey(w31.to) === "2028-01-01" && K.MONTHS_AHEAD === 12, "Dec 31 + 12 months: through Dec 31 2027 (window ends Jan 1 2028 00:00)");
var w29 = K.calWindow(new Date(2028, 1, 29, 9).getTime());
check(K.dayKey(w29.to) === "2029-03-02", "Feb 29 + 12 months rolls over to Mar 1 (window ends Mar 2 00:00)");
var url = K.eventsUrl("cal@example.com", win, "tok2");
check(url.indexOf("https://www.googleapis.com/calendar/v3/calendars/cal%40example.com/events?") === 0 && /singleEvents=true/.test(url) && /orderBy=startTime/.test(url) &&
  url.indexOf("timeMin=" + encodeURIComponent(new Date(win.fetchFrom).toISOString())) > 0 && /pageToken=tok2/.test(url), "events URL: the B11 calendar, single events by start time, the window, the page token");
var iso = function (y, m, d, h, mi) { return new Date(y, m - 1, d, h, mi || 0).toISOString(); };
var raw = [
  { id: "a", summary: "Dentist", start: { dateTime: iso(2026, 12, 28, 9) }, end: { dateTime: iso(2026, 12, 28, 10, 30) }, htmlLink: "https://www.google.com/calendar/event?eid=a" },
  { id: "b", summary: "Trip to Tahoe", start: { date: "2026-12-30" }, end: { date: "2027-01-02" }, location: "Tahoe" },
  { id: "c", summary: "Haley: Night", start: { dateTime: iso(2026, 12, 29, 19) }, end: { dateTime: iso(2026, 12, 30, 7, 30) }, extendedProperties: { "private": { lvShift: "1" } } },
  { id: "d", summary: "Gone", status: "cancelled", start: { dateTime: iso(2026, 12, 28, 12) } },
  { id: "e", start: { date: "2026-12-28" }, end: { date: "2026-12-29" } },
  { id: "f", summary: "Late dinner", start: { dateTime: iso(2026, 12, 28, 19) }, end: { dateTime: iso(2026, 12, 29, 0) } },
  { id: "g", summary: "Old trip", start: { date: "2026-12-20" }, end: { date: "2026-12-28" } }
];
var evs = raw.map(K.calEvent).filter(Boolean);
check(evs.length === 6, "a cancelled event is dropped");
var tahoe = evs.filter(function (e) { return e.id === "b"; })[0], shift = evs.filter(function (e) { return e.id === "c"; })[0];
check(tahoe.allDay && tahoe.firstKey === "2026-12-30" && tahoe.lastKey === "2027-01-01" && tahoe.location === "Tahoe", "all-day: the end date is the day after the last day");
check(shift.shift && shift.firstKey === "2026-12-29" && shift.lastKey === "2026-12-30", "a Helm shift event is marked and spans the night");
check(evs.filter(function (e) { return e.id === "e"; })[0].title === "(no title)", "an event with no title says so");
check(evs.filter(function (e) { return e.id === "f"; })[0].lastKey === "2026-12-28", "ending at midnight stays on its day");
check(win.fetchFrom === new Date(2026, 11, 21).getTime() && K.eventsUrl("c@x", win).indexOf(encodeURIComponent(new Date(2026, 11, 21).toISOString())) > 0, "events are read from this week's Monday, so its beans count days already past");
// event codes (Jan 1 2027)
var pt = function (t) { var x = K.parseTitle(t); return [x.who, x.name, x.beans, x.coded]; };
check(eq(pt("HJ-Swim-2"), ["HJ", "Swim", 2, true]) && eq(pt("JH-Swim"), ["HJ", "Swim", null, true]) && eq(pt("J-Follow-up-1"), ["J", "Follow-up", 1, true]),
  "codes: HJ-Swim-2; JH reads as HJ; no number = not scored; hyphens inside the name stay");
check(eq(pt("HJ - Trip - 3"), ["HJ", "Trip", 3, true]) && eq(pt("H-Dentist"), ["H", "Dentist", null, true]) && eq(pt("J-Plan 2027"), ["J", "Plan 2027", null, true]), "spaces around hyphens are fine; a number not after a hyphen is part of the name");
check(eq(pt("Swim-2"), ["", "Swim-2", null, false]) && eq(pt("H: Rescan"), ["", "H: Rescan", null, false]) && eq(pt("hj-swim-2"), ["", "hj-swim-2", null, false]) && eq(pt("HJ-"), ["", "HJ-", null, false]) && eq(pt(""), ["", "", null, false]),
  "no code (or lower case, or old 'H:'): nobody's, the whole title is the name");
check(K.makeTitle("HJ", " Swim  laps ", 2) === "HJ-Swim laps-2" && K.makeTitle("J", "Dentist", null) === "J-Dentist" && K.makeTitle("", "Car service", 3) === "Car service" && K.makeTitle("H", "X", 1.5) === "H-X",
  "titles LV writes: HJ-Swim laps-2, J-Dentist, Car service (nobody's: no code, no beans)");
["HJ-Swim-2", "J-Follow-up-1", "H-Dentist"].forEach(function (t) { var x = K.parseTitle(t); check(K.makeTitle(x.who, x.name, x.beans) === t, "write and read back: " + t); });
var ce = function (o) { return K.calEvent(Object.assign({ id: "z", start: { dateTime: iso(2027, 1, 4, 9) }, end: { dateTime: iso(2027, 1, 4, 10) } }, o)); };
check(K.beansOf(ce({ summary: "HJ-Swim-2" })) === 4 && K.beansOf(ce({ summary: "J-Run-3" })) === 3 && K.beansOf(ce({ summary: "J-Run" })) === 0 && K.unscored(ce({ summary: "J-Run" })),
  "beans: each person on it (HJ-2 = 4); coded with no number counts 0 and is 'not scored'");
check(K.beansOf(ce({ summary: "HJ-Poker-3", organizer: { self: false } })) === 0 && K.beansOf(ce({ summary: "H-Vet-2", extendedProperties: { "private": { lvKind: "reminder" } } })) === 0 &&
  K.beansOf(ce({ summary: "H-Night-5", extendedProperties: { "private": { lvShift: "1" } } })) === 0 && K.beansOf(ce({ summary: "Car-2" })) === 0 && !K.unscored(ce({ summary: "HJ-Poker", organizer: { self: false } })),
  "invites, reminders, shifts and nobody's events cost nothing (and aren't 'not scored')");
var c0 = ce({ summary: "HJ-Swim-2", colorId: 2, recurringEventId: "s1", organizer: { self: true } });
check(c0.colorId === "2" && c0.series === "s1" && !c0.invite && c0.title === "Swim" && c0.raw === "HJ-Swim-2", "an event keeps its color, its series and its title code");
var wkE = [ce({ summary: "HJ-Swim-2" }), ce({ summary: "J-Dinner" }), K.calEvent({ id: "y", summary: "H-Trip-3", start: { date: "2027-01-10" }, end: { date: "2027-01-13" } })];
var wb = K.weekBeans(wkE, "2027-01-04"), wb2 = K.weekBeans(wkE, "2027-01-11");
check(wb.total === 7 && wb.unscored === 1 && wb2.total === 0, "a week's beans: each event once, in the week it starts (a trip Sun to Tue counts in the first week) (" + wb.total + ", " + wb2.total + ")");
var rt = function (t, p) { var x = K.readCode(t, p); return [x.who, x.name, x.beans, x.coded]; };
check(eq(rt("Swim", { lvWho: "HJ", lvBeans: "2" }), ["HJ", "Swim", 2, true]) && eq(rt("Swim", { lvWho: "jh", lvBeans: "" }), ["HJ", "Swim", null, true]) && eq(rt("Car", { lvWho: "none", lvBeans: "3" }), ["", "Car", null, false]),
  "hidden tags: lvWho and lvBeans (jh reads as HJ; not scored = empty; nobody's has no beans)");
check(eq(rt("HJ-Swim-2", { lvWho: "J", lvBeans: "" }), ["J", "HJ-Swim-2", null, true]) && eq(rt("HJ-Swim-2", { lvKind: "event" }), ["HJ", "Swim", 2, true]) && eq(rt("HJ-Swim-2", null), ["HJ", "Swim", 2, true]),
  "tags win over a title code; without lvWho the old title code is read");
check(eq(K.tagsFor("HJ", 2), { lvWho: "HJ", lvBeans: "2" }) && eq(K.tagsFor("", 2), { lvWho: "none", lvBeans: "" }) && eq(K.tagsFor("J", null), { lvWho: "J", lvBeans: "" }), "tags written: who, beans (none for nobody, empty when not scored)");
var fb = { kind: "event", name: " Swim  laps ", who: "HJ", allDay: false, startDate: "2027-01-04", endDate: "2027-01-04", startTime: "07:00", endTime: "08:00", beans: 2, colorId: "2", repeat: "weekly" };
var bb = K.eventBody(fb, true);
check(bb.summary === "Swim laps" && eq(bb.extendedProperties["private"], { lvWho: "HJ", lvBeans: "2", lvKind: "event" }) && eq(bb.recurrence, ["RRULE:FREQ=WEEKLY"]) && bb.start.dateTime === "2027-01-04T07:00:00",
  "the card writes a plain title and the tags");
var br = K.eventBody(Object.assign({}, fb, { kind: "reminder", who: "H" }), true);
check(br.start.date === "2027-01-04" && br.end.date === "2027-01-05" && eq(br.extendedProperties["private"], { lvWho: "H", lvBeans: "", lvKind: "reminder" }) && br.summary === "Swim laps", "a reminder: one all-day day, no beans");
var back = K.calEvent(Object.assign({ id: "q", htmlLink: "" }, bb)); var ff = K.formOf(back, bb.recurrence);
check(ff.who === "HJ" && ff.beans === 2 && ff.name === "Swim laps" && ff.startTime === "07:00" && ff.endTime === "08:00", "written and read back into the card: same who, beans, name, times");
var rc = K.readCats([["Fitness", "Sage"], ["Fun", " lavender "], [], ["Teal thing", "Teal"], ["Again", "Sage"], ["", "Banana"]]);
check(rc.list.length === 2 && rc.byId["2"].name === "Fitness" && rc.byId["1"].hex === "#7986cb" && rc.problems.length === 3, "Calendar Categories: a name per Google color; unknown colors, doubles and nameless rows pointed out (" + rc.problems.join(" | ") + ")");
check(K.GCOLORS.length === 11 && K.gcolor(11).name === "Tomato" && K.gcolor("12") === null, "Google's 11 event colors");
var rw = K.agenda([K.calEvent({ id: "r1", summary: "H-Vet", start: { date: "2027-01-05" }, end: { date: "2027-01-06" }, extendedProperties: { "private": { lvKind: "reminder" } } }),
  K.calEvent({ id: "r2", summary: "Trip", start: { date: "2027-01-05" }, end: { date: "2027-01-06" } })], win);
var d5 = [].concat.apply([], rw.map(function (w) { return w.days; })).filter(function (d) { return d.key === "2027-01-05"; })[0];
check(d5.items[0].ev.id === "r1", "reminders come first in their day");
var weeks = K.agenda(evs, win);
check(weeks[0].monday === "2026-12-21" && weeks.length === 54, "weeks run Monday to Sunday, from the week holding today (" + weeks.length + " weeks)");
var w0 = weeks[0].days.map(function (d) { return d.key; }), w1 = weeks[1].days.map(function (d) { return d.key; });
check(eq(w0, ["2026-12-27"]) && eq(w1, ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]),
  "days before today are left out; an event spanning days shows on each (" + w0 + " / " + w1 + ")");
check(weeks[0].days[0].items[0].ev.id === "g" && weeks[0].days[0].items[0].last, "an all-day event that began before today shows on today as its last day");
var d28 = weeks[1].days[0].items.map(function (i) { return i.ev.id; });
check(eq(d28, ["e", "a", "f"]), "within a day: all-day first, then by start time (" + d28 + ")");
check(weeks[3].days.length === 0, "an empty week is kept, with no days");
var rn = K.runs(weeks);
check(rn[0].week === weeks[0] && rn[1].week === weeks[1] && rn[2].gap && rn[2].gap[0] === "2027-01-04" && rn[2].gap[1] === "2028-01-02" && rn.length === 3,
  "runs: this week and weeks with events alone, a run of empty weeks as one gap (" + rn.length + ")");
check(K.gapLabel(["2027-01-04", "2028-01-02"]) === "Jan 4 to Jan 2: nothing on the calendar" && K.gapLabel(["2027-01-11", "2027-01-17"]) === "Week of Jan 11: nothing on the calendar", "gap labels: a run, or one week");
var rn0 = K.runs([{ monday: "2026-12-21", days: [] }, { monday: "2026-12-28", days: [] }]);
check(rn0.length === 2 && rn0[0].week && rn0[1].gap, "this week shows on its own even when empty");
var lab = function (id, key) { var day = [].concat.apply([], weeks.map(function (w) { return w.days; })).filter(function (d) { return d.key === key; })[0];
  return K.timeLabel(day.items.filter(function (i) { return i.ev.id === id; })[0]); };
check(lab("a", "2026-12-28") === "9 am – 10:30 am" && lab("e", "2026-12-28") === "All day", "times: 9 am – 10:30 am, All day");
check(lab("c", "2026-12-29") === "from 7 pm" && lab("c", "2026-12-30") === "until 7:30 am", "overnight: from 7 pm, then until 7:30 am");
check(lab("b", "2026-12-30") === "All day · until Jan 1" && lab("b", "2026-12-31") === "All day · continues" && lab("b", "2027-01-01") === "All day · last day",
  "multi-day all-day: until Jan 1, continues, last day");
check(K.dayLabel("2026-12-27", NOW) === "Today · Sun, Dec 27" && K.dayLabel("2026-12-28", NOW) === "Tomorrow · Mon, Dec 28" && K.dayLabel("2027-01-01", NOW) === "Fri, Jan 1",
  "day labels: Today, Tomorrow, then the date");
check(K.weekLabel("2026-12-28") === "Week of Dec 28", "week label");

// ---------- Habits tab (P7) ----------
check(K.planMonth("2026-12-27") === "2027-01" && K.planMonth("2027-01-01") === "2027-01" && K.planMonth("2027-03-09") === "2027-03", "Habits plans January until it's January, then the current month");
check(K.goalStep(0.5, 1) === 0.55 && K.goalStep(0.5, -1) === 0.45 && K.goalStep(0.53, 1) === 0.55 && K.goalStep(0.53, -1) === 0.5, "goal: 5% a tap, a typed 53% snaps to the next step");
var tmA = K.treemap([{ v: 6 }, { v: 0 }, { v: 3 }, { v: 1 }, { v: -2 }], 0, 0, 10, 10);
check(tmA.length === 3 && Math.abs(tmA.reduce(function (s, r) { return s + r.w * r.h; }, 0) - 100) < 1e-9 && tmA[0].item.v === 6 && Math.abs(tmA[0].w * tmA[0].h - 60) < 1e-9,
  "treemap: biggest first, area by value, empty and negative items left out, fills the box");
check(tmA.every(function (r) { return r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 10 + 1e-9 && r.y + r.h <= 10 + 1e-9; }), "treemap: every block inside the box");
check(K.treemap([], 0, 0, 10, 10).length === 0 && K.treemap([{ v: 1 }], 0, 0, 0, 10).length === 0, "treemap: nothing to draw, nothing drawn");
var tmG = K.groupedTreemap([{ v: 10, cats: [{ v: 6 }, { v: 3 }] }, { v: 5, cats: [] }, { v: 5, room: true }], 20, 10);
check(tmG.length === 5 && tmG.filter(function (r) { return r.item.rest; }).length === 1 && Math.abs(tmG.reduce(function (s, r) { return s + r.w * r.h; }, 0) - 200) < 1e-9,
  "groupedTreemap: categories inside their group, the group's unnamed rest its own block, groups with no categories one block");
check(K.goalStep(1, 1) === 1 && K.goalStep(0.05, -1) === 0.05 && K.goalStep(0.15, -1) === 0.1, "goal stays between 5% and 100%");
var gp = K.gap({ allowed: -40000, income: 800000, left: -120000, meets: false, reoccurring: 210000, surprises: 30000, share: 0.4 });
check(gp.state === "over" && gp.cents === 120000 && gp.floorPct === 30 && gp.meetPct === 40, "gap: over by $1,200; Reoccurring + Surprises take 30%; these budgets meet 40%");
check(K.gap({ allowed: 160000, income: 800000, left: 80000, meets: true, reoccurring: 210000, surprises: 30000, share: 0.4 }).state === "under", "gap: under");
check(K.gap({ allowed: null, income: 800000 }).state === "none" && K.gap(null).state === "none", "gap: none without a goal");
check(K.gap({ allowed: 0, income: 1000, left: -1, meets: false, reoccurring: 0, surprises: 0, share: 0.7201 }).meetPct === 73, "the goal met rounds up to a whole %");
var tl = K.tiles({ cats: [{ name: "Groceries", cents: 60000, how: "typed" }, { name: "Productivity", cents: null, how: "start" }, { name: "Cafe", cents: 10000 }] }, { "groceries|2027-01": 15000, "cafe|2027-01": -500 }, "2027-01");
check(tl[0].pct === 25 && tl[1].pct === null && tl[1].budget === 0 && tl[2].pct === 0, "tiles: spent of budget; no budget has no %; a refund-only month rings at 0");

// shares (Jan 2): whole percents, always 100 in all
var b0 = K.shares([10000, 12000, 20000, 10000, 5000, 4000, 10000, 10000, 50000]), sum = function (x) { return x.reduce(function (t, v) { return t + v; }, 0); };
check(sum(b0) === 100 && b0[8] === 38 && b0[2] === 15, "budgets become whole percents adding up to 100"); check(sum(K.split(53977, b0)) === 53977 && eq(K.split(-5, [50, 50]), [0, 0]), "a pot splits to the cent; no pot, no money");
check(eq(K.rebalance([40, 40, 20], 2, 30, [0, 0, 0]), [35, 35, 30]) && eq(K.rebalance([60, 20, 20], 2, 12, [0, 0, 0]), [66, 22, 12]), "the others move in proportion, up and down");
check(eq(K.rebalance([40, 40, 20], 2, 60, [40, 30, 0]), [40, 30, 30]), "money already spent is never taken"); check(eq(K.floors([{ spent: 101 }, { spent: 300, carry: 400 }, { spent: 50, carry: -50 }], 1000), [11, 0, 10]), "floors: spent, less savings, plus what's behind, rounded up");
console.log(fails ? fails + " FAILED" : "all Chartroom rule checks passed");
process.exit(fails ? 1 : 0);
