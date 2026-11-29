"""napkin_check.py: milestone 3, the shared napkin. Opens the real site at phone width with Google faked out and the
same stand-in sheet as save_check.py (it takes writes like the Sheets API). Ticks napkin items on both wheels and
checks that each tap writes only its own Napkin Log cell (the tick time), that today's row is added when missing,
that unticking clears the cell, that the other phone's ticks are kept, that either person's tick (Create and
Future too) shows on both wheels, and that Level in the dial center is the ticked tier-2 items, 0 to 15.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/napkin_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 11, 28, 8, 30, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
FAKE = json.load(open("/tmp/fake-sheet.json"))
TABS = FAKE["tabs"]
TABS["Daily"][0] = ["Date", "Person", "Water (oz)", "PTO used (h)", "Month", "Hour bank end (h)"]
SHEET_IDS = {t: 100 + i for i, t in enumerate(TABS)}
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/index.html" % PORT

# ---------- the stand-in sheet, now taking writes ----------
def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def parse(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$", r)
    tab = m.group(1).replace("''", "'"); c1 = m.group(2); r1 = m.group(3); c2 = m.group(4) or c1; r2 = m.group(5) if m.group(4) else r1
    return tab, colnum(c1), int(r1) if r1 else 1, colnum(c2), int(r2) if r2 else None
def get_range(r):
    tab, c1, r1, c2, r2 = parse(r)
    rows = TABS[tab]; r2 = r2 or len(rows)
    out = []
    for i in range(r1 - 1, min(r2, len(rows))):
        row = rows[i][c1 - 1: c2]
        while row and row[-1] in ("", None): row = row[:-1]
        out.append(row)
    while out and not out[-1]: out.pop()
    return {"range": r, "majorDimension": "ROWS", "values": out} if out else {"range": r, "majorDimension": "ROWS"}
FORMULA = {"Time Log": {6, 7, 9}, "Daily": {5}, "Napkin Log": {17, 18}}   # 1-based: F G I; E; Q R
log = {"updates": [], "appends": [], "deletes": [], "formula": [], "other": []}
def setcell(tab, row, col, v):
    if col in FORMULA.get(tab, ()): log["formula"].append((tab, row, col)); return
    rows = TABS[tab]
    while len(rows) < row: rows.append([])
    r = rows[row - 1]
    while len(r) < col: r.append("")
    r[col - 1] = v
def last_row(tab, ncols):
    rows = TABS[tab]
    for i in range(len(rows) - 1, -1, -1):
        if any(v not in ("", None) for v in rows[i][:ncols]): return i + 1
    return 0

state = {"email": "jensen.test@example.com", "slow": 0}
GSI = """window.google = { accounts: { oauth2: {
  initTokenClient: function (cfg) { return { requestAccessToken: function (o) { setTimeout(function () { cfg.callback({ access_token: "tok-" + Date.now(), expires_in: 3600 }); }, 20); } }; },
  revoke: function () {} } } };"""
def handle(route, request):
    u = request.url
    if "accounts.google.com/gsi/client" in u: return route.fulfill(status=200, content_type="text/javascript", body=GSI)
    if "fonts.googleapis.com" in u or "fonts.gstatic.com" in u: return route.fulfill(status=200, content_type="text/css", body="")
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type"}
    if request.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
    def ok(body): return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps(body))
    if "oauth2/v3/userinfo" in u: return ok({"email": state["email"]})
    if "sheets.googleapis.com" in u:
        if state["slow"] and request.method == "POST":
            import time; time.sleep(state["slow"])
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if path.endswith("/values:batchGet"): return ok({"valueRanges": [get_range(r) for r in q["ranges"]]})
        body = json.loads(request.post_data or "{}")
        if path.endswith("/values:batchUpdate"):
            assert body["valueInputOption"] == "RAW"
            for d in body["data"]:
                tab, c1, r1, c2, r2 = parse(d["range"])
                for i, vals in enumerate(d["values"]):
                    for j, v in enumerate(vals):
                        if v is not None: setcell(tab, r1 + i, c1 + j, v)
                log["updates"].append((d["range"], d["values"][0][0]))
            return ok({})
        if ":append" in path:
            rng = urllib.parse.unquote(path.split("/values/")[1].split(":append")[0])
            assert q.get("insertDataOption") == ["OVERWRITE"] and q.get("valueInputOption") == ["RAW"], q
            tab, c1, r1, c2, r2 = parse(rng)
            row = last_row(tab, c2) + 1
            for j, v in enumerate(body["values"][0]):
                if v is not None: setcell(tab, row, c1 + j, v)
            log["appends"].append((tab, row, body["values"][0]))
            return ok({"updates": {"updatedRange": "'%s'!A%d:%s%d" % (tab, row, chr(64 + c2), row)}})
        if path.endswith(":batchUpdate"):
            ids = {v: k for k, v in SHEET_IDS.items()}
            for rq in body["requests"]:
                dd = rq["deleteDimension"]["range"]; tab = ids[dd["sheetId"]]
                assert dd["dimension"] == "ROWS" and dd["endIndex"] == dd["startIndex"] + 1 and dd["startIndex"] >= 1
                del TABS[tab][dd["startIndex"]]
                log["deletes"].append((tab, dd["startIndex"] + 1))
            return ok({})
        if request.method == "GET" and "fields=" in u:
            return ok({"sheets": [{"properties": {"sheetId": i, "title": t}} for t, i in SHEET_IDS.items()]})
        log["other"].append(request.method + " " + u)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1") or u.startswith("file://"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

def settle(page, rounds=14):
    for _ in range(rounds): page.wait_for_timeout(60); page.clock.run_for(250)
def tap(page, w, name):
    page.evaluate("""([w, n]) => { var dial = document.querySelector('#app-' + w + ' #dial'), g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('data-do', n); dial.appendChild(g); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); if (g.parentNode) g.parentNode.removeChild(g); }""", [w, name])
def toast(page, w):
    return page.evaluate("(w) => { var t = document.querySelector('#app-' + w + ' #toast'); return t.hidden ? '' : t.textContent; }", w)
def ser(dt): return (dt.replace(tzinfo=None) - datetime(1899, 12, 30)).total_seconds() / 86400
def key_ser(k): return (datetime.strptime(k, "%Y-%m-%d") - datetime(1899, 12, 30)).days
def rows_of(tab, person):
    return [(i + 1, r) for i, r in enumerate(TABS[tab]) if i > 0 and len(r) > 1 and r[1] == person]
def near(a, b, tol=1e-6): return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) < tol
def wheel(page, w):
    return page.evaluate("(w) => ['#dial', '#tiles', '#week-chart', '#day-bar', '#recent', '#today-worked', '#week-total'].map(p => { var e = document.querySelector('#app-' + w + ' ' + p); return e ? e.innerHTML : null; })", w)
def hud(page, w="j"):
    lab = page.evaluate("(w) => { var g = document.querySelector('#app-' + w + ' #dial [aria-label^=\"Hour bank\"]'); return g ? g.getAttribute('aria-label') : ''; }", w)
    m = re.search(r"Hour bank: (-?[\d.]+) hours", lab or ""); return float(m.group(1)) if m else None

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(at=NOW):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": 390, "height": 844}, device_scale_factor=2)
        ctx.route("**/*", handle)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=at)
        return ctx, page

    # Napkin Log columns, 1-based as on the sheet: A Date, B Plants, C..J rooms r0..r7, K Schedule, L Budget, M Meal prep,
    # N Logistics, O Create, P Future (Q Level and R Month are header formulas)
    COL = {"plants": 2, "sched": 11, "budget": 12, "meals": 13, "logistics": 14, "create": 15, "future": 16}
    for i in range(8): COL["r%d" % i] = 3 + i
    TODAY, YDAY = "2026-11-28", "2026-11-27"
    def nap_rows(k): return [(i + 1, r) for i, r in enumerate(TABS["Napkin Log"]) if i > 0 and r and r[0] == key_ser(k)]
    def cellv(r, c): return r[c - 1] if len(r) >= c else ""
    def ticked(k): return sorted(n for n, c in COL.items() if any(cellv(r, c) not in ("", None) for _, r in nap_rows(k)))
    def level(page, w): return page.evaluate("(w) => document.querySelector('#app-' + w + ' #dial-sub').textContent", w)
    def nwrites(): return len(log["updates"]) + len(log["appends"]) + len(log["deletes"])
    def since(n0):
        allw = [("u",) + x for x in log["updates"]] + [("a",) + x for x in log["appends"]] + [("d",) + x for x in log["deletes"]]
        return allw[n0:] if False else None
    def record(page, w, k):
        return page.evaluate("([w, k]) => { var d = window.__lv.db._docs['household/main/profiles/' + w + '/days/' + k]; return d ? { chk: d.chk || {}, rooms: d.rooms || {} } : null; }", [w, k])
    # start clean: no napkin rows for today or yesterday
    TABS["Napkin Log"] = [r for i, r in enumerate(TABS["Napkin Log"]) if i == 0 or not r or r[0] not in (key_ser(TODAY), key_ser(YDAY))]

    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page)
    check(page.get_attribute("#shell", "data-view") == "j", "Jensen signs in")
    check(level(page, "j") == "Level 0", "nothing ticked today: the dial center says %r" % level(page, "j"))
    check(not log["updates"] and not log["appends"], "opening writes nothing")

    # --- 1. the first tick of the day adds today's row, holding the tick time ---
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 40, tzinfo=LA)); page.clock.run_for(200)
    u0, a0 = len(log["updates"]), len(log["appends"])
    tap(page, "j", "chk-plants"); settle(page)
    nr = nap_rows(TODAY)
    check(len(nr) == 1 and len(log["appends"]) == a0 + 1 and log["appends"][-1][0] == "Napkin Log", "Plants ticked: one new Napkin Log row for Nov 28 (%s)" % log["appends"][a0:])
    check(nr and near(cellv(nr[0][1], 2), ser(datetime(2026, 11, 28, 8, 40)), 2e-5), "B Plants holds the tick time, 8:40 (%s)" % (nr and cellv(nr[0][1], 2)))
    check(ticked(TODAY) == ["plants"], "and nothing else is ticked in that row (%s)" % ticked(TODAY))
    check(len(log["updates"]) == u0, "no other cell was written (Time Log, Daily untouched): %s" % log["updates"][u0:])
    check(level(page, "j") == "Level 1", "the dial center now says %r" % level(page, "j"))
    check(not toast(page, "j") or "milestone" not in toast(page, "j"), "no 'not saved yet' note (%r)" % toast(page, "j"))

    # --- 2. the next tick writes only its own cell ---
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 42, tzinfo=LA)); page.clock.run_for(200)
    u0, a0 = len(log["updates"]), len(log["appends"])
    tap(page, "j", "room:1"); settle(page)
    row = nap_rows(TODAY)[0][0]
    check(len(log["appends"]) == a0 and [x[0] for x in log["updates"][u0:]] == ["'Napkin Log'!D%d" % row], "Kitchen ticked: one cell written, Napkin Log D%d (%s)" % (row, log["updates"][u0:]))
    check(near(cellv(nap_rows(TODAY)[0][1], 4), ser(datetime(2026, 11, 28, 8, 42)), 2e-5), "holding 8:42")

    # --- 3. Haley's phone ticks Budget meanwhile; Jensen's next tick keeps it ---
    hal = ser(datetime(2026, 11, 28, 8, 43))
    setcell("Napkin Log", row, COL["budget"], hal)
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 44, tzinfo=LA)); page.clock.run_for(200)
    u0 = len(log["updates"])
    tap(page, "j", "room:2"); settle(page)
    check([x[0] for x in log["updates"][u0:]] == ["'Napkin Log'!E%d" % row], "Bathroom / Hall ticked before the refresh: only E%d written (%s)" % (row, log["updates"][u0:]))
    check(cellv(nap_rows(TODAY)[0][1], COL["budget"]) == hal, "Haley's Budget tick is still there with her time")
    check("changed on another device" not in toast(page, "j"), "no 'sheet changed' message for a tick in another cell")
    page.clock.run_for(46000); settle(page, 20)
    check(ticked(TODAY) == sorted(["plants", "r1", "r2", "budget"]), "sheet: Plants, Kitchen, Bathroom / Hall, Budget (%s)" % ticked(TODAY))
    check(level(page, "j") == "Level 4", "after the refresh Jensen's wheel shows Haley's tick too: %r" % level(page, "j"))
    check(level(page, "h") == "Level 4", "and Haley's wheel (view only here) shows the same: %r" % level(page, "h"))

    # --- 4. unticking clears the cell; undo puts it back ---
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 50, tzinfo=LA)); page.clock.run_for(200)
    u0, d0 = len(log["updates"]), len(log["deletes"])
    tap(page, "j", "room:1"); settle(page)
    check(log["updates"][u0:] == [("'Napkin Log'!D%d" % row, "")], "Kitchen unticked: D%d cleared, nothing else (%s)" % (row, log["updates"][u0:]))
    check(ticked(TODAY) == sorted(["plants", "r2", "budget"]) and len(log["deletes"]) == d0, "the row stays, with the other ticks (%s)" % ticked(TODAY))
    check(level(page, "j") == "Level 3", "Level 3 (%r)" % level(page, "j"))
    u0 = len(log["updates"])
    page.evaluate("document.querySelector('#app-j #undo-btn').click()"); settle(page)
    check(len(log["updates"]) == u0 + 1 and log["updates"][-1][0] == "'Napkin Log'!D%d" % row and isinstance(log["updates"][-1][1], (int, float)), "undo: Kitchen ticked again in D%d (%s)" % (row, log["updates"][u0:]))

    # --- 5. a tick on the other person's wheel is stopped here ---
    nw = nwrites()
    page.click("#tab-h") if page.query_selector("#tab-h") else None
    page.evaluate("document.querySelector('#app-h #dial [data-do=\"chk-plants\"]') && document.querySelector('#app-h #dial [data-do=\"chk-plants\"]').dispatchEvent(new MouseEvent('click', {bubbles: true}))")
    tap(page, "h", "room:5"); settle(page)
    check(nwrites() == nw, "taps on Haley's wheel from Jensen's phone write nothing (%r)" % toast(page, "h"))

    # --- 6. Create and Future ticked by Haley count on both wheels ---
    setcell("Napkin Log", row, COL["create"], ser(datetime(2026, 11, 28, 8, 55)))
    setcell("Napkin Log", row, COL["future"], ser(datetime(2026, 11, 28, 8, 56)))
    page.clock.run_for(46000); settle(page, 20)
    rj, rh = record(page, "j", TODAY), record(page, "h", TODAY)
    check(rj and rj["chk"].get("create") and rj["chk"].get("future"), "Create and Future from the sheet are in Jensen's day (%s)" % (rj and rj["chk"]))
    check(rh and rh["chk"].get("create") and rh["chk"].get("future"), "and in Haley's (%s)" % (rh and rh["chk"]))
    n15 = len(ticked(TODAY))
    check(level(page, "j") == "Level %d" % n15 and level(page, "h") == "Level %d" % n15, "both dial centers say Level %d (= the sheet's ticked items): %r / %r" % (n15, level(page, "j"), level(page, "h")))
    # unticking Create on Jensen's wheel clears Haley's tick for both (the napkin is shared)
    u0 = len(log["updates"])
    tap(page, "j", "chk-create"); settle(page)
    check(log["updates"][u0:] == [("'Napkin Log'!O%d" % row, "")], "Jensen unticks Create: O%d cleared (%s)" % (row, log["updates"][u0:]))

    # --- 7. two rows for one day (both phones added it at once) ---
    TABS["Napkin Log"].append([key_ser(TODAY)] + [""] * 8 + [ser(datetime(2026, 11, 28, 9, 0))])   # Garage (J) ticked in a second row
    page.clock.run_for(46000); settle(page, 20)
    rj = record(page, "j", TODAY)
    check(rj and rj["rooms"].get("r7") and rj["rooms"].get("r2"), "a second Nov 28 row: its Garage tick shows alongside the first row's ticks")
    dup = nap_rows(TODAY)[1][0]
    u0 = len(log["updates"])
    tap(page, "j", "room:7"); settle(page)
    check(log["updates"][u0:] == [("'Napkin Log'!J%d" % dup, "")], "unticking Garage clears it in the row that has it, J%d (%s)" % (dup, log["updates"][u0:]))
    u0 = len(log["updates"])
    tap(page, "j", "room:7"); settle(page)
    check(log["updates"][u0:] and log["updates"][u0][0] == "'Napkin Log'!J%d" % row, "ticking it again writes the first row of the day, J%d (%s)" % (row, log["updates"][u0:]))

    # --- 8. a past day from the day editor: a row is added for that date ---
    a0 = len(log["appends"])
    page.evaluate("document.querySelector('#app-j #add-day').click()"); page.clock.run_for(200)
    page.evaluate("document.querySelector('#app-j #pick-date').value = '%s'" % YDAY); page.evaluate("document.querySelector('#app-j [data-act=\"pick\"]').click()"); page.clock.run_for(200)
    page.evaluate("document.querySelector('#app-j #rm-3').checked = true; document.querySelector('#app-j #ck-meals').checked = true")
    page.evaluate("document.querySelector('#app-j [data-act=\"save\"]').click()"); settle(page, 20)
    yr = nap_rows(YDAY)
    check(len(yr) == 1 and len(log["appends"]) == a0 + 1, "Nov 27 Living Room and Meal prep ticked in the day editor: one new row dated Nov 27 (%s)" % log["appends"][a0:])
    check(ticked(YDAY) == sorted(["r3", "meals"]), "with exactly those two ticks (%s)" % ticked(YDAY))
    check(ticked(TODAY) == sorted(["plants", "r1", "r2", "r7", "budget", "future"]), "today's ticks untouched (%s)" % ticked(TODAY))
    hs = page.evaluate("[...document.querySelectorAll('#app-j #week-chart rect[class^=\"s-\"]')].map(r => [+r.getAttribute('height'), +r.getAttribute('y')])")
    check(hs and min(h for h, _ in hs) >= 4 and max(h + y for h, y in hs) <= 154.0001, "7-day chart: every session bar is at least 4 points tall and stays inside the chart (%d bars, shortest %.1f)" % (len(hs), min(h for h, _ in hs) if hs else -1))
    check(not page._errs, "no script errors (%s)" % page._errs)
    page.screenshot(path=SHOTS + "/9-napkin-jensen.png", full_page=True)
    ctx.close()

    # --- 9. Haley's phone: her ticks land in the same shared row ---
    state["email"] = "haley.test@example.com"
    ctx, page = new_page(datetime(2026, 11, 28, 10, 0, tzinfo=LA))
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, 20)
    n_before = len(ticked(TODAY))
    check(level(page, "h") == "Level %d" % n_before, "Haley signs in: her dial center says Level %d like the sheet (%r)" % (n_before, level(page, "h")))
    page.clock.set_system_time(datetime(2026, 11, 28, 10, 5, tzinfo=LA)); page.clock.run_for(200)
    u0, a0 = len(log["updates"]), len(log["appends"])
    tap(page, "h", "room:0"); settle(page)
    check(len(log["appends"]) == a0 and [x[0] for x in log["updates"][u0:]] == ["'Napkin Log'!C%d" % row], "Haley ticks Bedroom: only C%d written, in the same row (%s)" % (row, log["updates"][u0:]))
    tap(page, "h", "chk-plants"); settle(page)
    check(cellv(nap_rows(TODAY)[0][1], 2) in ("", None), "Haley unticks Plants: B%d cleared for both" % row)
    check(level(page, "h") == "Level %d" % len(ticked(TODAY)), "her Level follows the sheet (%r, sheet %d)" % (level(page, "h"), len(ticked(TODAY))))
    check(not page._errs, "no script errors for Haley (%s)" % page._errs)
    ctx.close()

    check(not log["formula"], "no write ever touched a formula column (Napkin Log Q, R and the others): %s" % log["formula"])
    check(not [a for a in log["appends"] if a[0] == "Napkin Log" and len(a[2]) != 16], "every new Napkin Log row is A to P only")
    check(not log["other"], "no unexpected API calls: %s" % log["other"])
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
