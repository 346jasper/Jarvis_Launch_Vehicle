# CODEMAP: The Helm on Launch Vehicle

Which file does what, and where the key parts are. Later chats read this and only the parts they change; they don't need the Jarvis artifact any more. The sheet's **Spec** tab is the authority on tab names, columns and rules.

Status: **milestone 4 (Haley's shifts)**. Each person saves their own wheel: Time Log rows, water and PTO on Daily, the hour bank's daily ending value (Daily F), the settings editors, napkin ticks (Napkin Log, one cell per tick, shared by both), and Haley's shifts: Shifts rows, Shift Types, her Work and 15-minute drive rows once each shift has passed, and one Google Calendar event per shift. "Level" is the ticked tier-2 items, 0 to 15. Next: milestone 5, the monthly retention job.

## How it fits together

```
Google Sheet "2027 and Beyond"
   │  js/sync.js        reads Settings, Activities, Shift Types, the last 8 days of 3 log tabs, Shifts from 30 days back
   ▼  js/translate.js   sheet rows → day records (fromSheet); day records → rows (toSheet side, for saving)
js/sheetdb.js           in-memory version of the small db the engines were written for
   │  every engine write → js/writer.js → js/plan.js + js/shifts.js (which cells/rows change) → js/sheetapi.js (Sheets API)
   │                      js/writer.js → Google Calendar API (Haley's shifts, one way from the Shifts tab)
   ▼
js/engine-j.js, js/engine-h.js   the wheels, copied unchanged from the Jarvis artifact
   ▲
js/shell.js             tabs, Me/Us, light/dark, sign-in, who may edit, starts everything
js/google.js            Google sign-in (token flow) and authorized fetch
```

## Files

| File | What it is |
|---|---|
| `index.html` | The page: header, sign-in strip (`#lv-bar`), tabs, both wheels' markup (from the artifact), script tags. Script order: translate, plan, shifts, sheetapi, sheetdb, engines, google, sync, writer, shell. The two hour-bank fields (`set-bbase`, `set-bstart`) are `hidden`: the bank lives in Daily F (B19 and B20 are retired). |
| `css/base.css` | Page basics the artifact's host supplied (safe areas, `[hidden]`). |
| `css/helm.css` | The artifact's styles, unchanged in look. Every color is a CSS variable (`:root` near the top; dark mode and the per-wheel `.app-j` / `.app-h` palettes follow). Added variables: `--tab-j`, `--tab-h`, `--on-fill`, `--scrim`. |
| `css/site.css` | Sign-in strip and the locked state (`#shell.lv-locked` hides tabs and wheels until the sheet is read). |
| `js/engine-j.js` | `createJ(root)`, Jensen's wheel, from the artifact. Changes (Jensen's OK, milestone 3): `napStatus().count` = ticked tier-2 items and `NAP_TOT` = 15 (Level, the Napkin tile, the 7-day napkin row); 7-day chart session bars at least 4 points tall (was 1.5), kept inside the chart (`renderWeek`). Milestone 4 fix: `undoLast` writes a day that had no record before as `{date}` (so it is deleted) instead of `null`, which threw in `napSync` and said "Could not save". |
| `js/engine-h.js` | `createH(root)`, Haley's wheel, from the artifact. Same changes as J (`count`, new `NAP_TOT` = 15, 4-point bars, the undo fix). |
| `js/sheetdb.js` | `SheetDb.createDb(opts)`: `doc(path)` → `collection / get / set / delete / onSnapshot`, `collection.orderBy / limit / doc / get / onSnapshot`. The sync fills it with `put(path, data)` and `putCollection(path, map)`; listeners hear only real changes. Every engine write goes to `opts.onWrite(path, data)`; returning `SheetDb.IGNORE` drops it and sends the stored version straight back (no error toast). A doc's first snapshot is delivered before any collection's (see quirk 2). |
| `js/translate.js` | `HelmTranslate`: pure functions, no network. `fromSheet(...)` builds day records; `daysToTimeRows`, `rowToCells`, `daysToDailyRows`, `daysToNapkinRow`, `daysToShiftRows` go the other way. `driveWindows` (Haley's 15-minute shift drives). Serial date helpers. |
| `js/plan.js` | `HelmPlan`: pure, no network. `planTime` (Time Log cells/rows a change needs, only for the dates it touches, only rows the wheel was showing; `missing` > 0 means the sheet changed since the read), `planDaily` (water C, PTO D), `bankEnds` + `workedMs` (hour bank, the engine's own math), `planConfig` (Settings cells), `napkinChanges` (which Napkin Log items a day-record change ticks or unticks) and `planNapkin` (which cells, against the rows just read: a tick already on the sheet keeps its first time, unticking clears the item in every row of that day, a day with no row gets one). Never writes formula columns. |
| `js/shifts.js` | `HelmShifts` (milestone 4): pure, no network. `planShifts` (Shifts rows for days whose shift changed: update C to E in place, append, Off deletes, a second row for one day is deleted), `planTypes` (Shift Types rows: slot i = Haley's i-th valid row; refuses duplicate names, a type that starts and ends together, and a type count that differs from the sheet = conflict), `planTypeFollow` (a renamed type renames every Shifts row of it; new times move only shifts that haven't started), `planWork` + `workNeeds` (her Work row and 15-minute Drive rows, dated the shift's day, once the drive home has ended; rows no shift stands for any more are deleted), `wantEvents` / `eventBody` / `planCalendar` (one event per shift, ID `jvshifth` + yyyymmdd, "Haley: <type>", shift only, no reminders, private property `lvShift=1`). |
| `js/sheetapi.js` | `HelmSheets.make(api)`: `batchGet`, `batchUpdate` (RAW cell writes), `appendRow` (one row per call, `insertDataOption=OVERWRITE`: fills the first empty row after the table, keeps its date formats), `deleteRows` (bottom first, one request), `sheetIds`. |
| `js/writer.js` | `HelmWriter.create(...)`: the db's `onWrite`. Taps within 40 ms are saved together; one save at a time; before changing or deleting a row it re-reads it and stops with "the sheet changed…" if it differs. Keeps a copy of every row read (with `_row`) and updates it after each write (deletes renumber the rows below). `ingest(raw)` is called by sync with each read and returns the hour bank for the J engine. Hour bank upkeep (Jensen's own signed-in phone only): fills in/corrects Daily F for every finished day from B27 to yesterday; reads the whole Daily tab once a day, and older Time Log rows only if a day before the 8-day window has no end. Napkin (`writeNapkin`): the ticks come from the signed-in person's own day record (it holds all 15, Create and Future too); each save re-reads the whole Napkin Log A2:P (one row per day, small) and writes only the cells that change, so the other phone's ticks are never overwritten and rows are found by date, not by an old row number. The engines' writes to `household/main/napkin/...` are kept on the page only (so a tick doesn't flicker) and replaced by the next read. Haley's shifts (her own signed-in phone only): a planner save arrives as day records whose `shift` changed → Shifts rows (`planShifts`, slots from the H config doc, checked like Time Log rows), then `workUpkeep` for those days, then the calendar. A shift-type change arrives as the H config (`saveConfig`) → Shift Types rows, then the whole Shifts tab is read and `planTypeFollow` applied, then the calendar; the reason for a refused type save is shown just after the wheel's own "Could not save shift options". On every read (`ingest`): `workCheck` (once a day all shifts of the last 30 days with Time Log read from the oldest of them, otherwise a quick look at the 8-day rows) and `calSoon` (lists the app's events from 30 days back and adds/changes/deletes to match Shifts, when Shifts changed or every 10 minutes; PUT first, POST if 404, so a deleted event's ID is reused; a calendar failure never undoes the sheet save and shows one toast). `window.__lv = {db, writer}` for tests/console. |
| `js/sync.js` | `HelmSync.create({api, db, onData, onError, writer})`. Reads on open, every Settings B24 seconds (30 to 60), when the page comes back into view, and right after each save. Finds where the last 8 days (Shifts: 30 days, `SHIFT_DAYS_BACK`) start in each log tab from column A (on open and every 10 minutes), then reads from that row down (Daily A to F). A read that overlaps a save is thrown away and done again (`writer.gen()` / `idle()`). Checks Settings B7 and that Activities has every name each wheel writes. |
| `js/google.js` | `Google.init / signIn / api / valid / email / signOut`. Token kept in localStorage (`lv-google`) until it expires (about an hour); then a "Reconnect to Google" tap. Scopes: openid, email, spreadsheets, calendar.events. |
| `js/shell.js` | `SAVING = true`. Matches the signed-in email to Settings B25 (Jensen, J wheel) / B26 (Haley, H wheel), opens that wheel, starts both engines once the first read is in, wires the writer. On the other person's wheel a capture-phase click guard (`BLOCK` selector) stops taps that would change it ("This is …'s wheel…"), and its settings inputs are disabled. |
| `tests/` | See Tests below. |

## Day record ↔ sheet (the translator's rules)

Engine day record fields (one doc per person per day key `YYYY-MM-DD`): `punches[{in,out}]`, `breaks[{start,end}]`, `acts[{k,in,out,…}]`, `bed`, `wake`, `sleeps[{bed,wake}]`, `leftHome`, `backHome`, `cpause{m,dest,since}`, `water` (24 oz bottles), `bankSpent` (PTO h), `chk{}`, `rooms{r0..r7}`, `nap[]` (old), `napItem` (unused), H only: `shift` (index into Shift Types).

| Record | Sheet |
|---|---|
| `punches` + `breaks` | Time Log **Work** rows split by **Break** rows. Back: Work → Break → Work rows that touch end to start (same Date) join into one punch; a chain ending in a Break means clocked out during the break (punch ends with the break). End blank = running. |
| `bed/wake`, `sleeps` | **Sleep** rows, Date = the day you woke (the engine already files them that way). Back: earliest is `bed/wake`, the rest `sleeps`. |
| `acts` k → C Activity | exercise **Exercise**, lord **Lord Time**, peace **Peace Time**, house **House check**, uplan **Schedule** (the napkin task), budget **Budget**, meals **Meal prep**, logistics **Logistics**, create **Create**, future **Future**, sched **Plan Time** (Haley; not the napkin Schedule), commute **Commute**. |
| exercise `x`, `v` | H Type: bike Bike, climb Climb, yoga Yoga, run Run, swim Swim, basic3 Basic 3, other Other (blank when none, as on Haley's wheel). `v.mi` K Miles, `v.routes` L, `v.yd` M Yards, `v.lvl` N Level (Genesis/Nexus/Apex), `v.pu/pl/sq` O/P/Q. |
| commute `m` | H Type: bike Bike, train Bike + train, drive Drive. |
| Lord Time with `side:true` | Lord Time row, H Type **While riding**; the commute row is cut around it. Back: Commute → While riding → Commute rows that touch join into one leg (across midnight too). A leg can end on the Lord Time row (stopped or paused while riding). |
| commute `cont`, paused | J Leg: **Continued** (resumed after a pause), **Paused** (ended with Pause and later resumed, or still paused), **Continued and paused**. Back: a Paused leg with no Continued leg after it is the current pause (`cpause`). |
| `leftHome` / `backHome` | Not stored; worked out: earliest non-Continued leg's start / latest end of a leg not ended by Pause. |
| `water`, `bankSpent` | Daily C (oz = bottles × 24, both people) and D (Jensen). A Daily row is deleted when C and D go blank and it has no F. |
| hour bank | Daily F on Jensen's rows: each finished day's ending balance (previous end + worked + PTO − B18/7; 0 before B27). The J engine gets `bankStart` = later of B27 and the first day read, `bankBase` = the stored end of the day before (`writer.ingest`). No B27 yet = bank shows not started (`9999-12-31`). |
| `chk`, `rooms` | Napkin Log B Plants, C–J rooms r0–r7, K Schedule (`chk.sched`), L Budget, M Meal prep, N Logistics, O Create, P Future. Cells hold the tick time. One shared row per day: both wheels get every tick, Create and Future included. Two rows for one day (both phones added it at the same moment) are read as one. Unticking keeps the row (Q then shows 0). |
| H `shift` | Shifts row (Date, Person, Shift type name, Start, End). Back: name → index in Haley's Shift Types rows (sheet order). Her days from 30 days back carry the shift (for the past-shift editor); her other data only from the 8-day read. Haley's Time Log **Work** rows, and 15-minute Drive commutes that end at a shift's start / a Work row's start or start at its end, are skipped when reading (her engine draws both from the shift). Drive windows use Shifts D and E (the record), so they still match after a type's times change (`T.driveWindows(person, shiftRows, shiftTypes, timeRows)`). |
| config | J: B12 goal, B13 cap, B14/B15 sleep lines, B18 weekly line, B21/B22 bank colors (B19 and B20 are retired; bank as above). H: B16/B17 sleep lines, slots from Shift Types (her rows, sheet order, times hh:mm as day fractions). The settings editors write only these cells and Haley's Shift Types rows. |
| not stored | `nap` (old napkin sessions; none in recent days, see milestone 5), `napItem` (never set by the engines), commute `dest` (never set). |

Times: the sheet holds serial numbers in its own time zone (America/Los_Angeles); `msToSerial` / `serialToMs` convert through wall-clock time, so the phones must be on Pacific time. The one-hour overlap when clocks fall back in November can't be told apart.

## Engine quirks the port works around (engines unchanged)

1. **`ensureBank()`** (engine-j.js line 108, called every second from `renderTop`, line 946): with no `bankStart`, it invents one (tomorrow, plus the old weekly balance) and saves it. The writer owns the bank (Daily F, B27), so the translator never hands over an empty `bankStart`.
5. **Short sessions are dropped:** stopping a timer, break or punch under 5 minutes (`MIN_KEEP`, j 301) removes it, so its row is deleted again.
6. **Empty day records:** a tap can leave an empty record for a day it only looked at in the engine's own state (not saved); it can tint the 7-day momentum colour slightly until the next reload.
2. **Dial cache** (`dialSig`, j 677 / h 732): the dial only redraws when its signature changes, and settings such as Haley's shift times aren't in it. If days arrive before settings, the dial keeps placeholder shift times. `sheetdb.js` delivers doc snapshots (settings) before collection snapshots (days). A settings change in the middle of a session shows on the dial only at its next redraw.
3. **Writes the engines make on their own:** `ensureBank` (above), `enforceCap` (j 862 / h 897: ends a napkin task at its time limit), `seedShared` / `napSync` (j 1297–1305 / h 1381–1389), `migrateOld` (j 1342: the sync puts `meta/migrated` so it returns at once). On a wheel the phone can't edit, these are dropped silently.
4. `mergeDays` (j 1286 / h 1370) shares only plants, sched, budget, meals, logistics and rooms from the napkin collection. Create and Future still reach both wheels because the translator puts every Napkin Log tick into each person's own day record too.

7. **Napkin read order:** sync puts the napkin collection before each wheel's days, so if a wheel saves in the instant between the two, its day already has the other phone's new ticks (saving a tick that is already on the sheet changes nothing). Create and Future come only from the day record, so a save landing in that same instant could still undo the other phone's brand-new Create/Future tick; the window is one browser task and hasn't been seen.
8. **"Delete day" in the day editor has never worked** (artifact bug, still there): `writeDay(key, null)` calls `napSync(key, null)`, which reads `null.chk` and throws, so the wheel says "Could not save" and nothing is deleted. One-line fix in both engines (`data = data || {}` at the top of `napSync`), but the button has no confirm step and would also clear that day's shared napkin ticks for both people; Jensen chose to leave it for now (Nov 28).

## Engine places later milestones will touch

| | engine-j.js | engine-h.js |
|---|---|---|
| `writeDay` (every save goes through here) | 230 | 263 |
| `tx` (one action = one transaction, undo stack) | 249 | 282 |
| `doAction` (every tap on the wheel) | 327 | 360 |
| `saveConfig` (settings editors) | 847 | 886 |
| `saveSheet` / `deleteDay` (day editor) | 1174 / 1208 | 1271 / 1299 |
| `openPlanner` / `savePlanner` (shifts, shift types) | | 1117 / 1163 |
| `napStatus` (napkin unlock and level) | 577 | 622 |
| `renderDial` ("Level N" in the center) | 682 | 737 |
| `overtimeInfo` (hour bank) | 94 | |
| `undoLast` (undo; milestone 4 fix) | 498 | 532 |
| `startSync` (subscriptions) | 1315 | 1399 |

## Notes for the next milestones

- **Milestone 2 (done Nov 28):** saving is on. Sheet changes made for it: the formula columns live in the header cells (Time Log F1, G1, I1; Daily E1; Napkin Log Q1, R1) as whole-column `ARRAYFORMULA(IF(ROW(..)=1, "Header", ...))`, so any data row can be added or deleted; Monthly K uses whole columns. Never write a formula into row 2 again, and never use ranges starting at row 2 for log tabs (adding a row at the top of an empty tab shifts them).
  - **Row numbers can move:** deletes (undo, the day editor, and the monthly retention job in milestone 5) renumber every row below. The writer renumbers its copy after its own deletes and re-checks each row before changing it.
  - **Google sign-in lasts about an hour.** A save after that fails with a "Tap Reconnect" message and the tap is undone; the next read shows Reconnect.
- **Milestone 3 (done Nov 28):** napkin ticks save to Napkin Log (see writer.js above); Level is 0 to 15 on both wheels and matches Napkin Log Q. Monthly J (rewritten Nov 28) = Napkin Log Q summed over the month's finished days from Settings B27 on / the number of those days, so a day with no row counts as 0 (a day split over two rows still sums right, since a tick only ever sits in one row).
- **Milestone 4 (done Nov 28):** see shifts.js and writer.js above. Decided: new shift-type times move only shifts that haven't started; calendar events "Haley: <type>", shift only, no alerts. Known engine limits: the wheel draws a shift with its type's current times (the engine stores only the type index), so after a type's times change, past days in view show the new times while the sheet keeps the recorded ones; Recent days lists the 14 latest day records, so many planned future shifts push past days off it.
- **Milestone 5 (history):** `nap` entries (old napkin sessions) have no Activities name yet. The test fixture of real days lives outside the repo (see Tests).

## Tests

All in `tests/`. Run everything with `sh tests/run-all.sh` (needs node, python3 + playwright, Google Chrome).

- `drive_engines.py` taps through a scripted few days on the real engines (fake clock, `harness.html` + `harness.js`) and saves what they store to `engine-days.json` (made each run, not committed).
- `test-translate.js` turns those records, and real artifact days, into sheet cells and back, and compares. Also hand-typed rows, Haley's shift rows, and serial-date edge cases.
- `render_check.py` feeds the engines the original and the round-tripped records at the same moment and compares the HTML they draw.
- `test-plan.js` applies every plan to a stand-in sheet: the engines' scripted days step by step (sheet matches the wheel, reads back the same, saving twice changes nothing), single taps (only the End cell on a stop, a break splits work, undo), hand-typed rows left alone, Haley's shift rows left alone, Daily water/PTO, the hour bank math, settings cells.
- `test-shifts.js` (milestone 4, 48 checks): Shifts rows from day records, Shift Types edits and their checks, renames and new times following into Shifts rows, Work and drive rows from passed shifts (overnight, changed and removed past shifts, rows kept that aren't hers), reading them back without double counting, the calendar plan.
- `shifts_check.py` (milestone 4) uses the real site with the stand-in sheet and a stand-in Google Calendar: Jensen's phone writes no shift data; Haley's open catches up an older shift's Work rows and the calendar; planning ahead, Off, editing a past shift (rows and event rewritten), a shift today getting its rows only after the drive home, renaming and retiming a type and adding one, duplicate names refused with the reason, the calendar being down, a hand-deleted Shifts row, a reused event ID, undo.
- `save_check.py` opens the real site with a stand-in sheet that takes writes like the Sheets API: start/stop, water, a fresh open reads back the same records, a row edited by hand stops the save, quick taps on a slow connection, settings B13, Haley's wheel blocked on Jensen's phone, undo deletes, Haley saving her own wheel, the hour bank filled from B27 (checked against the sheet's own Work rows), a PTO edit and a hand edit to a past day moving the later ends, and Haley's phone never writing the bank. No write ever touches a formula column.
- `napkin_check.py` (milestone 3) taps napkin items on the real site with the stand-in sheet: today's row added on the first tick with the tick time, then one cell per tap, the other phone's tick kept, unticking clears only that cell, undo, Haley's wheel blocked on Jensen's phone, Create and Future from Haley showing on both wheels, two rows for one day, a past day from the day editor, Haley's phone writing the same row, Level = the sheet's ticked items, no formula column written.
- `page_check.py` opens the real `index.html` with Google faked (sign-in, and a stand-in sheet from `make-fake-sheet.js` that answers the same range requests) and checks sign-in, who sees which wheel, view only, the 8-day read, refresh, an expired sign-in, and that the site draws exactly what the engines draw. Screenshots go to `/tmp/lv-shots`.
- **Private fixture:** `tests/fixtures/artifact-days.json` holds real days from the Jarvis artifact, so it is kept out of this public repo (`.gitignore`). Copy it from Jensen's Jarvis folder, `Launch Vehicle/The Helm/test-data/artifact-days.json`, before running the tests.
