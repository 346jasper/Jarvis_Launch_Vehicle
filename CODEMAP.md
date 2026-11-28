# CODEMAP: The Helm on Launch Vehicle

Which file does what, and where the key parts are. Later chats read this and only the parts they change; they don't need the Jarvis artifact any more. The sheet's **Spec** tab is the authority on tab names, columns and rules.

Status: **milestone 1 (view only)**. Sign-in opens the right wheel, both wheels read the sheet, and nothing is saved (`SAVING = false` in `js/shell.js`).

## How it fits together

```
Google Sheet "2027 and Beyond"
   │  js/sync.js        reads Settings, Activities, Shift Types and the last 8 days of the 4 log tabs
   ▼  js/translate.js   sheet rows → day records (fromSheet); day records → rows (toSheet side, for saving)
js/sheetdb.js           in-memory version of the small db the engines were written for
   ▼
js/engine-j.js, js/engine-h.js   the wheels, copied unchanged from the Jarvis artifact
   ▲
js/shell.js             tabs, Me/Us, light/dark, sign-in, who may edit, starts everything
js/google.js            Google sign-in (token flow) and authorized fetch
```

## Files

| File | What it is |
|---|---|
| `index.html` | The page: header, sign-in strip (`#lv-bar`), tabs, both wheels' markup (from the artifact), script tags. The two hour-bank fields (`set-bbase`, `set-bstart`) are `hidden`: B19 is a formula and B20 stays 0. |
| `css/base.css` | Page basics the artifact's host supplied (safe areas, `[hidden]`). |
| `css/helm.css` | The artifact's styles, unchanged in look. Every color is a CSS variable (`:root` near the top; dark mode and the per-wheel `.app-j` / `.app-h` palettes follow). Added variables: `--tab-j`, `--tab-h`, `--on-fill`, `--scrim`. |
| `css/site.css` | Sign-in strip and the locked state (`#shell.lv-locked` hides tabs and wheels until the sheet is read). |
| `js/engine-j.js` | `createJ(root)`, Jensen's wheel. **Unchanged** from the artifact. |
| `js/engine-h.js` | `createH(root)`, Haley's wheel. **Unchanged** from the artifact. |
| `js/sheetdb.js` | `SheetDb.createDb(opts)`: `doc(path)` → `collection / get / set / delete / onSnapshot`, `collection.orderBy / limit / doc / get / onSnapshot`. The sync fills it with `put(path, data)` and `putCollection(path, map)`; listeners hear only real changes. Every engine write goes to `opts.onWrite(path, data)`; returning `SheetDb.IGNORE` drops it and sends the stored version straight back (no error toast). A doc's first snapshot is delivered before any collection's (see quirk 2). |
| `js/translate.js` | `HelmTranslate`: pure functions, no network. `fromSheet(...)` builds day records; `daysToTimeRows`, `rowToCells`, `daysToDailyRows`, `daysToNapkinRow`, `daysToShiftRows` go the other way (used by tests now, saving later). Serial date helpers. |
| `js/sync.js` | `HelmSync.create({api, db, onData, onError})`. Reads on open, every Settings B24 seconds (30 to 60), and when the page comes back into view. Finds where the last 8 days start in each log tab from column A (on open and every 10 minutes), then reads from that row down. Checks Settings B7 and that Activities has every name each wheel writes. |
| `js/google.js` | `Google.init / signIn / api / valid / email / signOut`. Token kept in localStorage (`lv-google`) until it expires (about an hour); then a "Reconnect to Google" tap. Scopes: openid, email, spreadsheets, calendar.events. |
| `js/shell.js` | `SAVING` switch. Matches the signed-in email to Settings B25 (Jensen, J wheel) / B26 (Haley, H wheel), opens that wheel, starts both engines once the first read is in. On a wheel you can't edit, a capture-phase click guard (`BLOCK` selector) stops taps that would change it and shows "View only…", and settings inputs are disabled. |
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
| `water`, `bankSpent` | Daily C (oz = bottles × 24, both people) and D (Jensen). |
| `chk`, `rooms` | Napkin Log B Plants, C–J rooms r0–r7, K Schedule (`chk.sched`), L Budget, M Meal prep, N Logistics, O Create, P Future. Cells hold the tick time. One shared row per day: both wheels get every tick, Create and Future included. |
| H `shift` | Shifts row (Date, Person, Shift type name, Start, End). Back: name → index in Haley's Shift Types rows (sheet order). Haley's Time Log **Work** rows, and Drive commutes exactly 15 min before/after a shift, are skipped when reading (her engine draws both from the shift). |
| config | J: B12 goal, B13 cap, B14/B15 sleep lines, B18 weekly line, B19 bank start, B20 base, B21/B22 bank colors. H: B16/B17 sleep lines, slots from Shift Types. When B19 is blank, J's `bankStart` is `"9999-12-31"` (see quirk 1). |
| not stored | `nap` (old napkin sessions; none in recent days, see milestone 5), `napItem` (never set by the engines), commute `dest` (never set). |

Times: the sheet holds serial numbers in its own time zone (America/Los_Angeles); `msToSerial` / `serialToMs` convert through wall-clock time, so the phones must be on Pacific time. The one-hour overlap when clocks fall back in November can't be told apart.

## Engine quirks the port works around (engines unchanged)

1. **`ensureBank()`** (engine-j.js line 108, called every second from `renderTop`, line 946): with no `bankStart`, it invents one (tomorrow, plus the old weekly balance) and saves it. The sheet owns the bank start (B19, formula from B27), so the translator never hands over an empty `bankStart`.
2. **Dial cache** (`dialSig`, j 675 / h 730): the dial only redraws when its signature changes, and settings such as Haley's shift times aren't in it. If days arrive before settings, the dial keeps placeholder shift times. `sheetdb.js` delivers doc snapshots (settings) before collection snapshots (days). A settings change in the middle of a session shows on the dial only at its next redraw.
3. **Writes the engines make on their own:** `ensureBank` (above), `enforceCap` (j 860 / h 895: ends a napkin task at its time limit), `seedShared` / `napSync` (j 1294–1302 / h 1378–1386), `migrateOld` (j 1339: the sync puts `meta/migrated` so it returns at once). On a wheel the phone can't edit, these are dropped silently.
4. `mergeDays` (j 1283 / h 1367) shares only plants, sched, budget, meals, logistics and rooms from the napkin collection. Create and Future still reach both wheels because the translator puts every Napkin Log tick into each person's own day record too.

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

- **Milestone 2 (saving time):** set `SAVING = true` in `shell.js` and replace `onWrite` with a writer that diffs the old and new day record (both are in hand) through `daysToTimeRows` / `rowToCells` and writes only the changed rows and cells. Time Log needs the row number of each row it changes (`._row` is kept on every row read). Never write F, G or I (`rowToCells` leaves them `null`). Settings editors write B12–B18, B21, B22 only, never B19/B20. Set B27 when saving goes live.
  - **Hour bank (decided Nov 28):** a running total stored as each day's ending value: previous day's end + hours worked + PTO − B18/7, every day including days off. It starts at 0 on B27 and never forgets; B19's 12-month formula retires. Editing a past day rewrites that day's end and every later one (reading older days on demand if needed). Proposed place: Daily F "Hour bank end (h)" on Jensen's rows, one row per day; confirm with Jensen, then update the Spec. Hand the engine `bankStart` = first day read and `bankBase` = the stored end of the day before (engine unchanged). See helm-open-issues.md.
  - **Row numbers can move:** the monthly retention job (milestone 5) deletes rows at the top of the log tabs, which moves every row's number. A write must check that the row still holds what it expects before changing it.
- **Milestone 3 (shared napkin):** "Level" in the dial center still counts out of 18 the old way (`napStatus`); the decision is ticked tier-2 items, 0 to 15.
- **Milestone 4 (shifts):** the planner shows 30 days back, but only 8 days are read. Past-shift editing needs a longer read of the Shifts tab (small: one row per day).
- **Milestone 5 (history):** `nap` entries (old napkin sessions) have no Activities name yet. The test fixture of real days lives outside the repo (see Tests).

## Tests

All in `tests/`. Run everything with `sh tests/run-all.sh` (needs node, python3 + playwright, Google Chrome).

- `drive_engines.py` taps through a scripted few days on the real engines (fake clock, `harness.html` + `harness.js`) and saves what they store to `engine-days.json` (made each run, not committed).
- `test-translate.js` turns those records, and real artifact days, into sheet cells and back, and compares. Also hand-typed rows, Haley's shift rows, and serial-date edge cases.
- `render_check.py` feeds the engines the original and the round-tripped records at the same moment and compares the HTML they draw.
- `page_check.py` opens the real `index.html` with Google faked (sign-in, and a stand-in sheet from `make-fake-sheet.js` that answers the same range requests) and checks sign-in, who sees which wheel, view only, the 8-day read, refresh, an expired sign-in, and that the site draws exactly what the engines draw. Screenshots go to `/tmp/lv-shots`.
- **Private fixture:** `tests/fixtures/artifact-days.json` holds real days from the Jarvis artifact, so it is kept out of this public repo (`.gitignore`). Copy it from Jensen's Jarvis folder, `Launch Vehicle/The Helm/test-data/artifact-days.json`, before running the tests.
