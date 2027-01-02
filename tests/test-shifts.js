/* test-shifts.js: milestone 4, Haley's shifts, on the pure functions (js/shifts.js and the translator).
   Run: TZ=America/Los_Angeles node tests/test-shifts.js */
var T = require("../js/translate.js"), S = require("../js/shifts.js"), P = require("../js/plan.js");
var fails = 0, n = 0;
function check(ok, what, got) { n++; if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + what + (ok || got === undefined ? "" : "  got " + JSON.stringify(got))); }
function ms(s) { return Date.parse(s); }
function ser(s) { return T.msToSerial(ms(s)); }
function near(a, b) { return Math.abs(a - b) < 1e-6; }
function rows(list, from) { return list.map(function (r, i) { var c = r.slice(); c._row = (from || 2) + i; return c; }); }
var H = "Haley";
var slots = [{ n: "Open Mach", s: "06:00", e: "12:00" }, { n: "Mid 1", s: "08:00", e: "16:00" }, { n: "Mid 2", s: "21:00", e: "05:00" }];
var typeRowsSheet = rows(slots.map(function (s) { return [H, s.n, T.hmToSerial(s.s), T.hmToSerial(s.e)]; }));

/* ---------- Shifts rows from day records ---------- */
var shiftSheet = rows([[T.keyToSerial("2026-11-27"), H, "Mid 1", ser("2026-11-27T08:00:00-08:00"), ser("2026-11-27T16:00:00-08:00")]]);
var days = { "2026-11-27": { shift: 0 }, "2026-11-30": { shift: 2 }, "2026-12-01": { shift: null } };
var sp = S.planShifts(H, ["2026-11-27", "2026-11-30"], days, slots, shiftSheet);
check(sp.updates.length === 1 && sp.updates[0].row === 2 && Object.keys(sp.updates[0].cols).join() === "2,3,4" && sp.updates[0].cols[2] === "Open Mach", "a changed shift updates only C, D and E of its row", sp.updates);
check(near(sp.updates[0].cols[3], ser("2026-11-27T06:00:00-08:00")) && near(sp.updates[0].cols[4], ser("2026-11-27T12:00:00-08:00")), "with the new start and end");
check(sp.appends.length === 1 && sp.appends[0][2] === "Mid 2" && near(sp.appends[0][0], T.keyToSerial("2026-11-30")), "a new shift adds a row", sp.appends);
check(near(sp.appends[0][4] - sp.appends[0][3], 8 / 24) && T.serialToKey(sp.appends[0][4]) === "2026-12-01", "an overnight shift ends the next morning");
check(sp.appends[0].length === 5, "Shifts rows are A to E only");
var off = S.planShifts(H, ["2026-11-27"], { "2026-11-27": { shift: null } }, slots, shiftSheet);
check(off.deletes.length === 1 && off.deletes[0].row === 2 && !off.appends.length && !off.updates.length, "Off deletes the day's row");
var same = S.planShifts(H, ["2026-11-27"], { "2026-11-27": { shift: 1 } }, slots, shiftSheet);
check(!same.updates.length && !same.appends.length && !same.deletes.length, "the same shift changes nothing");
var two = S.planShifts(H, ["2026-11-27"], { "2026-11-27": { shift: 1 } }, slots, shiftSheet.concat(rows([[T.keyToSerial("2026-11-27"), H, "Mid 1", 1, 2]], 3)));
check(two.deletes.length === 1 && two.deletes[0].row === 3, "a second row for one day is deleted");
check(!!S.planShifts(H, ["2026-11-30"], { "2026-11-30": { shift: 5 } }, slots, shiftSheet).error, "a shift type the sheet doesn't have yet stops the save");
var jRow = rows([[T.keyToSerial("2026-11-27"), "Jensen", "Mid 1", 1, 2]]);
check(S.planShifts(H, ["2026-11-27"], { "2026-11-27": { shift: 1 } }, slots, jRow).appends.length === 1, "someone else's row is never touched");

/* ---------- Special: a shift with its own hours (Jan 1 2027) ---------- */
var spD = { "2026-11-27": { shift: "special", spec: { s: "07:30", e: "13:30" } } };
var spU = S.planShifts(H, ["2026-11-27"], spD, slots, shiftSheet);
check(!spU.error && spU.updates.length === 1 && spU.updates[0].cols[2] === "Special" && near(spU.updates[0].cols[3], ser("2026-11-27T07:30:00-08:00")) && near(spU.updates[0].cols[4], ser("2026-11-27T13:30:00-08:00")), "Special writes its own hours on the Shifts row", spU);
check(!!S.planShifts(H, ["2026-11-27"], { "2026-11-27": { shift: "special" } }, slots, shiftSheet).error, "Special with no hours is refused");
check(!!S.planShifts(H, ["2026-11-27"], { "2026-11-27": { shift: "special", spec: { s: "09:00", e: "09:00" } } }, slots, shiftSheet).error, "Special that starts and ends together is refused");
var spRow = rows(T.daysToShiftRows(H, spD, slots));
var spBack = T.fromSheet({ person: H, wheel: "h", timeRows: [], dailyRows: [], napkinRows: [], shiftRows: spRow, shiftTypes: typeRowsSheet, settings: [] });
check(JSON.stringify(spBack.days["2026-11-27"].spec) === '{"s":"07:30","e":"13:30"}' && spBack.days["2026-11-27"].shift === "special" && !spBack.problems.length, "and reads back the same", spBack.days["2026-11-27"]);
spRow[0][4] = "";
check(/needs a start and an end/.test(T.fromSheet({ person: H, wheel: "h", timeRows: [], dailyRows: [], napkinRows: [], shiftRows: spRow, shiftTypes: typeRowsSheet, settings: [] }).problems.join()), "a Special row with no end is reported, not guessed");
check(/already in the picker/.test(S.planTypes(H, slots, slots.concat([{ n: "special", s: "08:00", e: "09:00" }]), typeRowsSheet).error || ""), "no shift type can be called Special");

/* ---------- Shift Types ---------- */
var ns = JSON.parse(JSON.stringify(slots)); ns[1] = { n: "Mid A", s: "08:30", e: "16:30" }; ns.push({ n: "Late", s: "14:00", e: "22:00" });
var tp = S.planTypes(H, slots, ns, typeRowsSheet);
check(!tp.error && tp.updates.length === 1 && tp.updates[0].row === 3 && tp.updates[0].cols[1] === "Mid A" && near(tp.updates[0].cols[2], 8.5 / 24), "an edited type rewrites its own row (B to D)", tp);
check(tp.appends.length === 1 && tp.appends[0][0] === H && tp.appends[0][1] === "Late" && near(tp.appends[0][3], 22 / 24), "a new type adds a row");
var rm = S.planTypes(H, slots, slots.slice(0, 2), typeRowsSheet);
check(rm.deletes.length === 1 && rm.deletes[0].row === 4 && !rm.updates.length, "removing the last type deletes its row");
var dup = JSON.parse(JSON.stringify(slots)); dup[2].n = "mid 1";
check(/both called/.test(S.planTypes(H, slots, dup, typeRowsSheet).error || ""), "two types with the same name are refused");
check(S.planTypes(H, slots.slice(0, 2), slots, typeRowsSheet).error === "conflict", "the sheet having a different number of types is a conflict");
check(/same time/.test(S.planTypes(H, slots, [{ n: "X", s: "08:00", e: "08:00" }], typeRowsSheet).error || ""), "a type that starts and ends together is refused");

/* ---------- planned shifts follow a changed type ---------- */
var now = ms("2026-11-28T12:00:00-08:00");
var allShifts = rows([
  [T.keyToSerial("2026-11-27"), H, "Mid 1", ser("2026-11-27T08:00:00-08:00"), ser("2026-11-27T16:00:00-08:00")],
  [T.keyToSerial("2026-11-28"), H, "Mid 1", ser("2026-11-28T08:00:00-08:00"), ser("2026-11-28T16:00:00-08:00")],
  [T.keyToSerial("2026-11-29"), H, "Mid 1", ser("2026-11-29T08:00:00-08:00"), ser("2026-11-29T16:00:00-08:00")],
  [T.keyToSerial("2026-11-30"), H, "Open Mach", ser("2026-11-30T06:00:00-08:00"), ser("2026-11-30T12:00:00-08:00")]]);
var fol = S.planTypeFollow(H, slots, ns, allShifts, now);
check(fol.length === 3 && fol.every(function (f) { return f.cols[2] === "Mid A"; }), "a renamed type renames every Shifts row of it, past ones too", fol);
check(!fol[0].cols[3] && !fol[1].cols[3], "past and started shifts keep their times (Jensen, Nov 28)");
check(near(fol[2].cols[3], ser("2026-11-29T08:30:00-08:00")) && near(fol[2].cols[4], ser("2026-11-29T16:30:00-08:00")), "a shift that hasn't started moves to the new times");
check(!fol.some(function (f) { return f.row === 5; }), "other types' shifts are left alone");

/* ---------- Work and drive rows from past shifts ---------- */
var sh = rows([[T.keyToSerial("2026-11-27"), H, "Mid 1", ser("2026-11-27T08:00:00-08:00"), ser("2026-11-27T16:00:00-08:00")],
  [T.keyToSerial("2026-11-28"), H, "Mid 2", ser("2026-11-28T21:00:00-08:00"), ser("2026-11-29T05:00:00-08:00")]]);
var jWork = [T.keyToSerial("2026-11-27"), "Jensen", "Work", ser("2026-11-27T08:00:00-08:00"), ser("2026-11-27T16:00:00-08:00")];
var hSleep = [T.keyToSerial("2026-11-27"), H, "Sleep", ser("2026-11-26T23:00:00-08:00"), ser("2026-11-27T07:00:00-08:00")];
var tl = rows([jWork, hSleep]);
var pw = S.planWork(H, ["2026-11-27", "2026-11-28"], sh, typeRowsSheet, tl, ms("2026-11-29T05:10:00-08:00"));
check(pw.appends.length === 3 && !pw.deletes.length, "a passed shift gets drive in, Work, drive home; the overnight shift isn't over yet (drive home until 05:15)", pw);
var dIn = pw.appends[0], wk = pw.appends[1], dOut = pw.appends[2];
check(dIn[2] === "Commute" && dIn[7] === "Drive" && near(dIn[3], ser("2026-11-27T07:45:00-08:00")) && near(dIn[4], ser("2026-11-27T08:00:00-08:00")), "drive in: Commute, Drive, 07:45 to 08:00");
check(wk[2] === "Work" && near(wk[3], ser("2026-11-27T08:00:00-08:00")) && near(wk[4], ser("2026-11-27T16:00:00-08:00")) && wk.length === 5, "Work 08:00 to 16:00");
check(dOut[7] === "Drive" && near(dOut[3], ser("2026-11-27T16:00:00-08:00")) && near(dOut[4], ser("2026-11-27T16:15:00-08:00")), "drive home 16:00 to 16:15");
check(pw.appends.every(function (c) { return c[5] == null && c[6] == null && c[8] == null; }), "formula columns F, G, I are never written (null, not \"\")");
check(pw.appends.every(function (c) { return near(c[0], T.keyToSerial("2026-11-27")); }), "all three dated the shift's day");
var tl2 = rows([jWork, hSleep].concat(pw.appends));
var pw2 = S.planWork(H, ["2026-11-27", "2026-11-28"], sh, typeRowsSheet, tl2, ms("2026-11-29T06:00:00-08:00"));
check(pw2.appends.length === 3 && pw2.appends.every(function (c) { return T.serialToKey(c[0]) === "2026-11-28"; }) && !pw2.deletes.length, "once over, the overnight shift gets its rows (dated the day it started); Nov 27 changes nothing");
check(near(pw2.appends[2][4], ser("2026-11-29T05:15:00-08:00")), "its drive home ends 05:15 the next morning");
check(S.workNeeds(H, sh, typeRowsSheet, tl2.concat(rows(pw2.appends, 20)), ms("2026-11-29T06:00:00-08:00"), "2026-11-22").length === 0, "nothing left to do once both are written");
check(S.workNeeds(H, sh, typeRowsSheet, tl2, ms("2026-11-29T06:00:00-08:00"), "2026-11-22").length === 2, "the quick look sees the missing rows");
// she changes Nov 27 to Open Mach afterwards (Edit past shifts)
var sh3 = rows([[T.keyToSerial("2026-11-27"), H, "Open Mach", ser("2026-11-27T06:00:00-08:00"), ser("2026-11-27T12:00:00-08:00")]]);
var pw3 = S.planWork(H, ["2026-11-27"], sh3, typeRowsSheet, tl2, now);
check(pw3.deletes.length === 3 && pw3.deletes.map(function (d) { return d.row; }).sort().join() === "4,5,6", "a past shift changed: its old Work and drive rows go", pw3.deletes);
check(pw3.appends.length === 3 && near(pw3.appends[1][3], ser("2026-11-27T06:00:00-08:00")), "and the new ones come in");
check(!pw3.deletes.some(function (d) { return d.row === 2 || d.row === 3; }), "Jensen's Work and Haley's sleep untouched");
var pw4 = S.planWork(H, ["2026-11-27"], [], typeRowsSheet, tl2, now);
check(pw4.deletes.length === 3 && !pw4.appends.length, "set to Off: the rows go");
// a Drive commute she logged herself (not 15 minutes, or not touching a shift) is hers
var own = rows([jWork, hSleep].concat(pw.appends, [[T.keyToSerial("2026-11-27"), H, "Commute", ser("2026-11-27T18:00:00-08:00"), ser("2026-11-27T18:15:00-08:00"), null, null, "Drive"]]));
check(S.planWork(H, ["2026-11-27"], [], typeRowsSheet, own, now).deletes.length === 3, "a 15-minute drive of her own, not touching a shift, is kept");
// a shift moved later in the day (today), not over yet: the old rows go, nothing new yet
var later = rows([[T.keyToSerial("2026-11-27"), H, "Mid 2", ser("2026-11-27T21:00:00-08:00"), ser("2026-11-28T05:00:00-08:00")]]);
var pw5 = S.planWork(H, ["2026-11-27"], later, typeRowsSheet, tl2, ms("2026-11-27T20:00:00-08:00"));
check(pw5.deletes.length === 3 && !pw5.appends.length, "a shift moved to later and not over: old rows go, new ones wait");

/* ---------- reading them back: the wheel draws work and drives from the shift, so the rows are skipped ---------- */
var tlAll = rows([jWork, hSleep].concat(pw.appends));
var fh = T.fromSheet({ person: H, wheel: "h", timeRows: tlAll, dailyRows: [], napkinRows: [], shiftRows: sh, shiftTypes: typeRowsSheet, settings: [] });
var d27 = fh.days["2026-11-27"];
check(d27 && d27.shift === 1 && !d27.acts.length && !d27.punches.length && !fh.problems.length, "Haley's Nov 27 reads back as the Mid 1 shift with no extra commutes", d27);
// the type's times changed later (only future shifts moved): the rows still match the Shifts row's own times
var retimed = typeRowsSheet.map(function (c) { var x = c.slice(); x._row = c._row; if (x[1] === "Mid 1") { x[2] = 8.5 / 24; x[3] = 16.5 / 24; } return x; });
var fh2 = T.fromSheet({ person: H, wheel: "h", timeRows: tlAll, dailyRows: [], napkinRows: [], shiftRows: sh, shiftTypes: retimed, settings: [] });
check(!fh2.days["2026-11-27"].acts.length, "after the type's times change, the old drive rows are still recognized (Shifts D and E are the record)");
check(S.planWork(H, ["2026-11-27"], sh, retimed, tlAll, now).appends.length === 0, "and the past shift's rows stay as they are");
// a wheel save leaves them alone
var drives = T.driveWindows(H, sh, typeRowsSheet, tlAll);
var after = JSON.parse(JSON.stringify(fh.days)); after["2026-11-27"].acts.push({ k: "lord", "in": ms("2026-11-27T19:00:00-08:00"), out: ms("2026-11-27T19:30:00-08:00") });
var tp2 = P.planTime(H, true, fh.days, after, tlAll, drives);
check(!tp2.deletes.length && !tp2.updates.length && tp2.appends.length === 1 && tp2.appends[0][2] === "Lord Time", "saving her wheel (a Lord Time) adds only that row; the shift rows stay", tp2);

/* ---------- the calendar ---------- */
check(S.eventId("h", "2026-11-27") === "jvshifth20261127" && /^[a-v0-9]{5,1024}$/.test(S.eventId("h", "2026-11-27")), "event ID jvshifth20261127 (only a-v, 0-9)");
var want = S.wantEvents(H, "h", sh, typeRowsSheet, "2026-10-29");
check(Object.keys(want).join() === "jvshifth20261127,jvshifth20261128" && want.jvshifth20261127.summary === "Haley: Mid 1", "one event per shift, called \"Haley: Mid 1\"", want);
var body = S.eventBody(want.jvshifth20261128);
check(Date.parse(body.start.dateTime) === ms("2026-11-28T21:00:00-08:00") && Date.parse(body.end.dateTime) === ms("2026-11-29T05:00:00-08:00") && body.start.timeZone === "America/Los_Angeles", "the event covers the shift only (no drives)");
check(body.reminders.useDefault === false && body.reminders.overrides.length === 0 && body.extendedProperties["private"].lvShift === "1", "no alerts; marked as written by the app");
function ev(id, sum, a, b, st) { return { id: id, summary: sum, start: { dateTime: new Date(ms(a)).toISOString() }, end: { dateTime: new Date(ms(b)).toISOString() }, status: st || "confirmed" }; }
var have = [ev("jvshifth20261127", "Haley: Mid 1", "2026-11-27T08:00:00-08:00", "2026-11-27T16:00:00-08:00"),
  ev("jvshifth20261126", "Haley: Mid 1", "2026-11-26T08:00:00-08:00", "2026-11-26T16:00:00-08:00"),
  ev("jvshifth20261028", "Haley: Mid 2", "2026-10-28T21:00:00-07:00", "2026-10-29T05:00:00-07:00"),
  ev("somethingelse1", "Dentist", "2026-11-27T08:00:00-08:00", "2026-11-27T09:00:00-08:00"),
  ev("jvshifth20261125", "Haley: Mid 1", "2026-11-25T08:00:00-08:00", "2026-11-25T16:00:00-08:00", "cancelled")];
var pc = S.planCalendar(want, have, "2026-10-29", "h");
check(pc.put.length === 1 && pc.put[0].id === "jvshifth20261128", "a new shift is added; an unchanged one is left alone", pc.put.map(function (b) { return b.id; }));
check(pc.del.join() === "jvshifth20261126", "a day set to Off loses its event; older shifts, cancelled events and other events are never touched", pc.del);
have[0].summary = "Haley: Open Mach";
check(S.planCalendar(want, have, "2026-10-29", "h").put.some(function (b) { return b.id === "jvshifth20261127"; }), "a changed shift updates its event");
have[0].summary = "Haley: Mid 1"; have[0].end.dateTime = new Date(ms("2026-11-27T17:00:00-08:00")).toISOString();
check(S.planCalendar(want, have, "2026-10-29", "h").put.some(function (b) { return b.id === "jvshifth20261127"; }), "a moved end updates its event too");

console.log("\n" + n + " checks, " + fails + " failed");
process.exit(fails ? 1 : 0);
