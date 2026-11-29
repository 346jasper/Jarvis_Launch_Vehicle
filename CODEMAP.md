# CODEMAP: The Helm on Launch Vehicle

Which file does what, and where the key parts are. Later chats read this and only the parts they change; they don't need the Jarvis artifact any more. The sheet's **Spec** tab is the authority on tab names, columns and rules.

Status: **milestone 3 (shared napkin)**. Each person saves their own wheel: Time Log rows, water and PTO on Daily, the hour bank's daily ending value (Daily F), the settings editors, and napkin ticks (Napkin Log, one cell per tick, shared by both). "Level" is the ticked tier-2 items, 0 to 15. Not saved yet: Haley's shifts and shift types (milestone 4); a tap on those shows a one-time note and reverts at the next refresh.

## How it fits together

```
Google Sheet "2027 and Beyond"
   │  js/sync.js        reads Settings, Activities, Shift Types and the last 8 days of the 4 log tabs
   ▼  js/translate.js   sheet rows → day records (fromSheet); day records → rows (toSheet side, for saving)
js/sheetdb.js           in-memory version of the small db the engines were written for
   │  every engine write → js/writer.js → js/plan.js (which cells/rows change) → js/sheetapi.js (Sheets API)
   ▼
js/engine-j.js, js/engine-h.js   the wheels, copied unchanged from the Jarvis artifact
   ▲
js/shell.js             tabs, Me/Us, light/dark, sign-in, who may edit, starts everything
js/google.js            Google sign-in (token flow) and authorized fetch
```

## Files

| File | What it is |
|---|---|
| `index.html` | The page: header, sign-in strip (`#lv-bar`), tabs, both wheels' markup (from the artifact), script tags. Script order: translate, plan, sheetapi, sheetdb, engines, google, sync, writer, shell. The two hour-bank fields (`set-bbase`, `set-bstart`) are `hidden`: the bank lives in Daily F (B19 and B20 are retired). |
| `css/base.css` | Page basics the artifact's host supplied (safe areas, `[hidden]`). |
| `css/helm.css` | The artifact's styles, unchanged in look. Every color is a CSS variable (`:root` near the top; dark mode and the per-wheel `.app-j` / `.app-h` palettes follow). Added variables: `--tab-j`, `--tab-h`, `--on-fill`, `--scrim`. |
| `css/site.css` | Sign-in strip and the locked state (`#shell.lv-locked` hides tabs and wheels until the sheet is read). |
| `js/engine-j.js` | `createJ(root)`, Jensen's wheel, from the artifact. Changes (Jensen's OK, milestone 3): `napStatus().count` = ticked tier-2 items and `NAP_TOT` = 15 (Level, the Napkin tile, the 7-day napkin row); 7-day chart session bars at least 4 points tall (was 1.5), kept inside the chart (`renderWeek`). |
| `js/engine-h.js` | `createH(root)`, Haley's wheel, from the artifact. Same changes as J (`count`, new `NAP_TOT` = 15, 4-point bars). |
| `js/sheetdb.js` | `SheetDb.createDb(opts)`: `doc(path)` → `collection / get / set / delete / onSnapshot`, `collection.orderBy / limit / doc / get / onSnapshot`. The sync fills it with `put(path, data)` and `putCollection(path, map)`; listeners hear only real changes. Every engine write goes to `opts.onWrite(path, data)`; returning `SheetDb.IGNORE` drops it and sends the stored version straight back (no error toast). A doc's first snapshot is delivered before any collection's (see quirk 2). |
| `js/translate.js` | `HelmTranslate`: pure functions, no network. `fromSheet(...)` builds day records; `daysToTimeRows`, `rowToCells`, `daysToDailyRows`, `daysToNapkinRow`, `daysToShiftRows` go the other way. `driveWindows` (Haley's 15-minute shift drives). Serial date helpers. |
| `js/plan.js` | `HelmPlan`: pure, no network. `planTime` (Time Log cells/rows a change needs, only for the dates it touches, only rows the wheel was showing; `missing` > 0 means the sheet changed since the read), `planDaily` (water C, PTO D), `bankEnds` + `workedMs` (hour bank, the engine's own math), `planConfig` (Settings cells), `napkinChanges` (which Napkin Log items a day-record change ticks or unticks) and `planNapkin` (which cells, against the rows just read: a tick already on the sheet keeps its first time, unticking clears the item in every row of that day, a day with no row gets one). Never writes formula columns. |
| `js/sheetapi.js` | `HelmSheets.make(api)`: `batchGet`, `batchUpdate` (RAW cell writes), `appendRow` (one row per call, `insertDataOption=OVERWRITE`: fills the first empty row after the table, keeps its date formats), `deleteRows` (bottom first, one request), `sheetIds`. |
| `js/writer.js` | `HelmWriter.create(...)`: the db's `onWrite`. Taps within 40 ms are saved together; one save at a time; before changing or deleting a row it re-reads it and stops with "the sheet changed…" if it differs. Keeps a copy of every row read (with `_row`) and updates it after each write (deletes renumber the rows below). `ingest(raw)` is called by sync with each read and returns the hour bank for the J engine. Hour bank upkeep (Jensen's own signed-in phone only): fills in/corrects Daily F for every finished day from B27 to yesterday; reads the whole Daily tab once a day, and older Time Log rows only if a day before the 8-day window has no end. Napkin (`writeNapkin`): the ticks come from the signed-in person's own day record (it holds all 15, Create and Future too); each save re-reads the whole Napkin Log A2:P (one row per day, small) and writes only the cells that change, so the other phone's ticks are never overwritten and rows are found by date, not by an old row number. The engines' writes to `household/main/napkin/...` are kept on the page only (so a tick doesn't flicker) and replaced by the next read. Shift changes are not saved yet (toast). `window.__lv = {db, writer}` for tests/console. |
| `js/sync.js` | `HelmSync.create({api, db, onData, onError, writer})`. Reads on open, every Settings B24 seconds (30 to 60), when the page comes back into view, and right after each save. Finds where the last 8 days start in each log tab from column A (on open and every 10 minutes), then reads from that row down (Daily A to F). A read that overlaps a save is thrown away and done again (`writer.gen()` / `idle()`). Checks Settings B7 and that Activities has every name each wheel writes. |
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
| H `shift` | Shifts row (Date, Person, Shift type name, Start, End). Back: name → index in Haley's Shift Types rows (sheet order). Haley's Time Log **Work** rows, and Drive commutes exactly 15 min before/after a shift, are skipped when reading (her engine draws both from the shift). |
| config | J: B12 goal, B13 cap, B14/B15 sleep lines, B18 weekly line, B21/B22 bank colors (B19 and B20 are retired; bank as above). H: B16/B17 sleep lines, slots from Shift Types. The settings editors write only these cells. |
| not stored | `nap` (old napkin sessions; none in recent days, see milestone 5), `napItem` (never set by the engines), commute `dest` (never set). |

Times: the sheet holds serial numbers in its own time zone (America/Los_Angeles); `msToSerial` / `serialToMs` convert through wall-clock time, so the phones must be on Pacific time. The one-hour overlap when clocks fall back in November can't be told apart.

## Engine quirks the port works around (engines unchanged)

1. **`ensureBank()`** (engine-j.js line 108, called every second from `renderTop`, line 946): with no `bankStart`, it invents one (tomorrow, plus the old weekly balance) and saves it. The writer owns the bank (Daily F, B27), so the translator never hands over an empty `bankStart`.
5. **Short sessions are dropped:** stopping a timer, break or punch under 5 minutes (`MIN_KEEP`, j 301) removes it, so its row is deleted again.
6. **Empty day records:** a tap can leave an empty record for a day it only looked at in the engine's own state (not saved); it can tint the 7-day momentum colour slightly until the next reload.
2. **Dial cache** (`dialSig`, j 675 / h 730): the dial only redraws when its signature changes, and settings such as Haley's shift times aren't in it. If days arrive before settings, the dial keeps placeholder shift times. `sheetdb.js` delivers doc snapshots (settings) before collection snapshots (days). A settings change in the middle of a session shows on the dial only at its next redraw.
3. **Writes the engines make on their own:** `ensureBank` (above), `enforceCap` (j 860 / h 895: ends a napkin task at its time limit), `seedShared` / `napSync` (j 1294–1302 / h 1378–1386), `migrateOld` (j 1339: the sync puts `meta/migrated` so it returns at once). On a wheel the phone can't edit, these are dropped silently.
4. `mergeDays` (j 1283 / h 1367) shares only plants, sched, budget, meals, logistics and rooms from the napkin collection. Create and Future still reach both wheels because the translator puts every Napkin Log tick into each person's own day record too.

7. **Napkin read order:** sync puts the napkin collection before each wheel's days, so if a wheel saves in the instant between the two, its day already has the other phone's new ticks (saving a tick that is already on the sheet changes nothing). Create and Future come only from the day record, so a save landing in that same instant could still undo the other phone's brand-new Create/Future tick; the window is one browser task and hasn't been seen.
8. **"Delete day" in the day editor has never worked** (artifact bug, still there): `writeDay(key, null)` calls `napSync(key, null)`, which reads `null.chk` and throws, so the wheel says "Could not save" and nothing is deleted. One-line fix in both engines (`data = data || {}` at the top of `napSync`), but the button has no confirm step and would also clear that day's shared napkin ticks for both people; Jensen chose to leave it for now (Nov 28).

## Engine places later milestones will touch

| | engine-j.js | engine-h.js |
|---|---|---|
| `writeDay` (every save goes through here) | 230 | 263 |
| `tx` (one action = one transaction, undo stack) | 249 | 282 |
| `doAction` (every tap on the wheel) | 327 | 360 |
| `saveConfig` (settings editors) | 845 | 884 |
| `saveSheet` / `deleteDay` (day editor) | 1171 / 1205 | 1268 / 1296 |
| `openPlanner` / `savePlanner` (shifts, shift types) | | 1114 / 1160 |
| `napStatus` (napkin unlock and level) | 575 | 620 |
| `renderDial` ("Level N" in the center) | 680 | 735 |
| `overtimeInfo` (hour bank) | 94 | |
| `startSync` (subscriptions) | 1312 | 1396 |

## Notes for the next milestones

- **Milestone 2 (done Nov 28):** saving is on. Sheet changes made for it: the formula columns live in the header cells (Time Log F1, G1, I1; Daily E1; Napkin Log Q1, R1) as whole-column `ARRAYFORMULA(IF(ROW(..)=1, "Header", ...))`, so any data row can be added or deleted; Monthly K uses whole columns. Never write a formula into row 2 again, and never use ranges starting at row 2 for log tabs (adding a row at the top of an empty tab shifts them).
  - **Row numbers can move:** deletes (undo, the day editor, and the monthly retention job in milestone 5) renumber every row below. The writer renumbers its copy after its own deletes and re-checks each row before changing it.
  - **Google sign-in lasts about an hour.** A save after that fails with a "Tap Reconnect" message and the tap is undone; the next read shows Reconnect.
- **Milestone 3 (done Nov 28):** napkin ticks save to Napkin Log (see writer.js above); Level is 0 to 15 on both wheels and matches Napkin Log Q. Monthly J (rewritten Nov 28) = Napkin Log Q summed over the month's finished days from Settings B27 on / the number of those days, so a day with no row counts as 0 (a day split over two rows still sums right, since a tick only ever sits in one row).
- **Milestone 4 (shifts):** the planner shows 30 days back, but only 8 days are read. Past-shift editing needs a longer read of the Shifts tab (small: one row per day). H day `shift` changes and config `slots` changes are skipped today (toast). `plan.hOwnedByShifts` already keeps Haley's Work/Break rows and shift drives out of her wheel's saves.
- **Milestone 5 (history):** `nap` entries (old napkin sessions) have no Activities name yet. The test fixture of real days lives outside the repo (see Tests).

## Tests

All in `tests/`. Run everything with `sh tests/run-all.sh` (needs node, python3 + playwright, Google Chrome).

- `drive_engines.py` taps through a scripted few days on the real engines (fake clock, `harness.html` + `harness.js`) and saves what they store to `engine-days.json` (made each run, not committed).
- `test-translate.js` turns those records, and real artifact days, into sheet cells and back, and compares. Also hand-typed rows, Haley's shift rows, and serial-date edge cases.
- `render_check.py` feeds the engines the original and the round-tripped records at the same moment and compares the HTML they draw.
- `test-plan.js` applies every plan to a stand-in sheet: the engines' scripted days step by step (sheet matches the wheel, reads back the same, saving twice changes nothing), single taps (only the End cell on a stop, a break splits work, undo), hand-typed rows left alone, Haley's shift rows left alone, Daily water/PTO, the hour bank math, settings cells.
- `save_check.py` opens the real site with a stand-in sheet that takes writes like the Sheets API: start/stop, water, a fresh open reads back the same records, a row edited by hand stops the save, quick taps on a slow connection, settings B13, Haley's wheel blocked on Jensen's phone, undo deletes, Haley saving her own wheel, the hour bank filled from B27 (checked against the sheet's own Work rows), a PTO edit and a hand edit to a past day moving the later ends, and Haley's phone never writing the bank. No write ever touches a formula column.
- `napkin_check.py` (milestone 3) taps napkin items on the real site with the stand-in sheet: today's row added on the first tick with the tick time, then one cell per tap, the other phone's tick kept, unticking clears only that cell, undo, Haley's wheel blocked on Jensen's phone, Create and Future from Haley showing on both wheels, two rows for one day, a past day from the day editor, Haley's phone writing the same row, Level = the sheet's ticked items, no formula column written.
- `page_check.py` opens the real `index.html` with Google faked (sign-in, and a stand-in sheet from `make-fake-sheet.js` that answers the same range requests) and checks sign-in, who sees which wheel, view only, the 8-day read, refresh, an expired sign-in, and that the site draws exactly what the engines draw. Screenshots go to `/tmp/lv-shots`.
- **Private fixture:** `tests/fixtures/artifact-days.json` holds real days from the Jarvis artifact, so it is kept out of this public repo (`.gitignore`). Copy it from Jensen's Jarvis folder, `Launch Vehicle/The Helm/test-data/artifact-days.json`, before running the tests.
