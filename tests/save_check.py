"""save_check.py: milestone 2, saving. Opens the real site at phone width with Google faked out, like
page_check.py, but the stand-in sheet also takes writes the way the Sheets API does (cell updates,
append into the first empty row after the table, row deletes). Taps the wheels and checks what lands
on the sheet, that it reads back the same, that the formula columns are never written, that a row
changed behind the page's back stops a save, and the hour bank in Daily F.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/save_check.py"""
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

    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page)
    check(page.get_attribute("#shell", "data-view") == "j" and page.inner_text("#lv-status").startswith("Jensen · updated"), "Jensen signs in; status: " + page.inner_text("#lv-status"))
    n_time = len(rows_of("Time Log", "Jensen"))

    # --- 1. start and stop a timer ---
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 31, tzinfo=LA)); page.clock.run_for(200)
    tap(page, "j", "lord"); settle(page)
    mine = rows_of("Time Log", "Jensen")
    new = [r for _, r in mine if r[2] == "Lord Time" and near(r[3], ser(datetime(2026, 11, 28, 8, 31)), 1e-5)]
    check(len(mine) == n_time + 1 and len(new) == 1, "Lord Time started: one new Time Log row (%d -> %d rows)" % (n_time, len(mine)))
    check(new and new[0][0] == key_ser("2026-11-28") and (len(new[0]) < 5 or new[0][4] in ("", None)), "dated Nov 28, End blank while it runs")
    check(not log["updates"] and len(log["appends"]) == 1 and not log["deletes"], "that was one append, nothing else (%s)" % log)
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 41, tzinfo=LA)); page.clock.run_for(200)
    tap(page, "j", "stop"); settle(page)
    new = [r for _, r in rows_of("Time Log", "Jensen") if r[2] == "Lord Time" and near(r[3], ser(datetime(2026, 11, 28, 8, 31)), 1e-5)]
    check(new and near(new[0][4], ser(datetime(2026, 11, 28, 8, 41)), 1e-5), "stopped: its End is 8:41")
    check(len(log["updates"]) == 1 and log["updates"][0][0].startswith("'Time Log'!E"), "stopping wrote one cell, the End (%s)" % log["updates"])

    # --- 2. water ---
    def jdaily(k):
        for i, r in rows_of("Daily", "Jensen"):
            if r[0] == key_ser(k): return r
        return None
    w0 = (jdaily("2026-11-28") or [0, 0, 0])[2] or 0
    tap(page, "j", "water:4"); settle(page)
    r = jdaily("2026-11-28")
    check(r is not None and r[2] == 96, "water tapped to 4 bottles: Daily C = 96 oz (was %s)" % w0)

    # --- 3. a fresh open (another phone, or a reload) shows exactly what this page shows ---
    ctx2, page2 = new_page(datetime(2026, 11, 28, 8, 44, tzinfo=LA))
    page2.goto(URL); page2.clock.run_for(1500); page2.click("#lv-signin"); settle(page2)
    T3 = datetime(2026, 11, 28, 8, 46, 10, tzinfo=LA)
    page.clock.pause_at(T3); page2.clock.pause_at(T3); page.clock.run_for(61000); page2.clock.run_for(61000)   # after the 1-minute redraw
    a, c = wheel(page, "j"), wheel(page2, "j")
    da = page.evaluate("JSON.stringify(Object.keys(__lv.db._docs).filter(k => k.indexOf('/days/') >= 0).sort().map(k => [k, __lv.db._docs[k]]))")
    dc = page2.evaluate("JSON.stringify(Object.keys(__lv.db._docs).filter(k => k.indexOf('/days/') >= 0).sort().map(k => [k, __lv.db._docs[k]]))")
    A = dict(json.loads(da)); C = dict(json.loads(dc))
    def strip_upd(d): d = dict(d or {}); d.pop("updatedAt", None); d.pop("date", None); return d
    diff = [k for k in sorted(set(A) | set(C)) if json.dumps(strip_upd(A.get(k)), sort_keys=True) != json.dumps(strip_upd(C.get(k)), sort_keys=True)]
    check(not diff, "a fresh open of the site reads back exactly the day records the saving page holds (%d days; differ: %s)" % (len(A), diff))
    # the drawing too; the engines keep an empty day record for a day a tap only looked at, which tints the
    # 7-day momentum colour slightly until the next reload (an engine quirk, same in the artifact), so colours are left out
    nocol = lambda h: re.sub(r"hsl\([^)]*\)", "hsl", h or "")
    same = sum(1 for x, y in zip(a, c) if nocol(x) == nocol(y))
    check(same == len(a), "and it draws the J wheel the same (%d of %d parts, colours aside)" % (same, len(a)))
    ctx2.close(); page.clock.resume()

    # --- 4b. two quick taps on a slow connection: the second waits for the first, no false alarm ---
    state["slow"] = 0.4
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 47, 30, tzinfo=LA)); page.clock.run_for(200)
    n1 = len(rows_of("Time Log", "Jensen"))
    tap(page, "j", "lord"); page.wait_for_timeout(150); page.clock.run_for(100)
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 53, tzinfo=LA))   # (the wheel drops a session under 5 minutes)
    tap(page, "j", "stop"); page.wait_for_timeout(150); page.clock.run_for(100)
    settle(page, 20); state["slow"] = 0
    r2 = [r for _, r in rows_of("Time Log", "Jensen") if r[2] == "Lord Time" and r[3] > ser(datetime(2026, 11, 28, 8, 47))]
    check(len(rows_of("Time Log", "Jensen")) == n1 + 1 and len(r2) == 1 and isinstance(r2[0][4], (int, float)) and r2[0][4] > r2[0][3],
      "start, then stop while the first save is still going, on a slow connection: one Lord Time row with its End (toast: %r)" % toast(page, "j"))
    check("changed on another device" not in toast(page, "j"), "and no false 'the sheet changed' message")

    # --- 4. a row changed behind the page's back stops the save ---
    page.clock.set_system_time(datetime(2026, 11, 28, 8, 54, tzinfo=LA)); page.clock.run_for(200)
    tap(page, "j", "peace"); settle(page)
    idx = [i for i, r in rows_of("Time Log", "Jensen") if r[2] == "Peace Time" and near(r[3], ser(datetime(2026, 11, 28, 8, 54)), 1e-5)]
    check(len(idx) == 1, "Peace Time started at 8:54")
    TABS["Time Log"][idx[0] - 1][3] = ser(datetime(2026, 11, 28, 8, 55))   # someone fixes the start by hand
    nu = len(log["updates"])
    page.clock.set_system_time(datetime(2026, 11, 28, 9, 26, tzinfo=LA)); page.clock.run_for(200)
    tap(page, "j", "stop"); page.wait_for_timeout(150); page.clock.run_for(100)
    t = toast(page, "j")
    check("changed on another device" in t, "the stop isn't saved over the hand edit; the wheel says: " + t)
    check(len(log["updates"]) == nu and (len(TABS["Time Log"][idx[0] - 1]) < 5 or TABS["Time Log"][idx[0] - 1][4] in ("", None)), "and nothing was written")
    settle(page)
    tap(page, "j", "stop"); settle(page)
    row = TABS["Time Log"][idx[0] - 1]
    check(near(row[3], ser(datetime(2026, 11, 28, 8, 55)), 1e-5) and near(row[4], ser(datetime(2026, 11, 28, 9, 26)), 1e-4), "after the re-read, stopping again keeps the hand-fixed start (8:55) and ends at 9:26")

    # --- 5. settings editor ---
    page.evaluate("var e = document.querySelector('#app-j #set-cap'); e.value = '10'; e.dispatchEvent(new Event('change'))"); settle(page)
    check(TABS["Settings"][12][1] == 10, "work cap changed to 10 in the settings editor: Settings B13 = %s" % TABS["Settings"][12][1])
    check(TABS["Settings"][18][1] == "" and TABS["Settings"][19][1] == 0, "B19 and B20 untouched")
    page.evaluate("var e = document.querySelector('#app-j #set-cap'); e.value = '9'; e.dispatchEvent(new Event('change'))"); settle(page)

    # --- 6. Haley's wheel can't be changed from Jensen's phone ---
    nw = len(log["updates"]) + len(log["appends"]) + len(log["deletes"])
    tap(page, "h", "lord"); page.clock.run_for(100)
    check(toast(page, "h").startswith("This is Haley's wheel"), "a tap on Haley's wheel: " + toast(page, "h"))
    settle(page)
    check(len(log["updates"]) + len(log["appends"]) + len(log["deletes"]) == nw, "and nothing was written")

    # --- 7. undo deletes the row it added ---
    page.clock.set_system_time(datetime(2026, 11, 28, 9, 27, tzinfo=LA)); page.clock.run_for(200)   # (the fake sign-in lasts an hour, like Google's)
    n0 = len(rows_of("Time Log", "Jensen"))
    tap(page, "j", "lord"); page.clock.run_for(100); t7 = toast(page, "j"); settle(page)
    check(len(rows_of("Time Log", "Jensen")) == n0 + 1, "Lord Time started again: one more row (toast: %s; dial: %s)" % (t7, page.evaluate("document.querySelector('#app-j #dial').getAttribute('aria-label')")))
    page.evaluate("document.querySelector('#app-j #undo-btn').click()"); settle(page)
    check(len(rows_of("Time Log", "Jensen")) == n0 and log["deletes"] and log["deletes"][-1][0] == "Time Log", "undo: the row is deleted again (%s)" % (log["deletes"][-1:],))
    check(not page._errs, "no script errors (%s)" % page._errs)
    ctx.close()

    # --- 8. Haley saves her own wheel; her shift rows stay ---
    state["email"] = "haley.test@example.com"
    shift_rows = [r for _, r in rows_of("Time Log", "Haley") if r[2] in ("Work",) or (r[2] == "Commute" and len(r) > 7 and r[7] == "Drive")]
    ctx, page = new_page(datetime(2026, 11, 28, 10, 0, tzinfo=LA))
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page)
    nh = len(rows_of("Time Log", "Haley")); nj = copy.deepcopy(rows_of("Time Log", "Jensen"))
    tap(page, "h", "lord"); settle(page)
    check(len(rows_of("Time Log", "Haley")) == nh + 1, "Haley starts Lord Time: one new row of hers")
    check(rows_of("Time Log", "Jensen") == nj, "Jensen's rows untouched")
    still = [r for _, r in rows_of("Time Log", "Haley") if r[2] in ("Work",) or (r[2] == "Commute" and len(r) > 7 and r[7] == "Drive")]
    check(still == shift_rows, "her Work and drive rows from the Nov 26 shift are still there, unchanged")
    tap(page, "h", "water:2"); settle(page)
    hd = [r for _, r in rows_of("Daily", "Haley") if r[0] == key_ser("2026-11-28")]
    check(hd and hd[0][2] == 48, "Haley's one 48 oz bottle: Daily C = 48 (%s)" % hd)
    check(not page._errs, "no script errors for Haley (%s)" % page._errs)
    ctx.close()

    # --- 9. the hour bank: fresh start Nov 15, the app fills in every finished day ---
    state["email"] = "jensen.test@example.com"
    TABS["Settings"][26][1] = key_ser("2026-11-15")
    def expected_ends():
        # worked out straight from the sheet, the way the Hours formula sees it: Jensen's Work rows (breaks are already cut out) + PTO - 42/7
        ends, e = {}, 0.0
        d = datetime(2026, 11, 15)
        while d < datetime(2026, 11, 28):
            k = d.strftime("%Y-%m-%d"); s = key_ser(k)
            hrs = sum((r[4] - r[3]) * 24 for _, r in rows_of("Time Log", "Jensen") if r[0] == s and r[2] == "Work" and len(r) > 4 and isinstance(r[4], (int, float)))
            pto = sum((r[3] if len(r) > 3 and isinstance(r[3], (int, float)) else 0) for _, r in rows_of("Daily", "Jensen") if r[0] == s)
            e = e + hrs + pto - 6; ends[k] = e; d += timedelta(days=1)
        return ends
    ctx, page = new_page(datetime(2026, 11, 28, 11, 0, tzinfo=LA))
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, 24)
    want = expected_ends()
    got = {}
    for _, r in rows_of("Daily", "Jensen"):
        if len(r) > 5 and isinstance(r[5], (int, float)): got[datetime(1899, 12, 30) + timedelta(days=r[0])] = r[5]
    got = {k.strftime("%Y-%m-%d"): v for k, v in got.items()}
    check(sorted(got) == sorted(want), "Daily F has an end for every finished day from Nov 15 to Nov 27 (%d days)" % len(got))
    bad = [k for k in want if not (k in got and abs(got[k] - want[k]) < 1e-3)]
    check(not bad, "each end = previous + hours worked + PTO - 6, checked against the sheet's own rows (off: %s)" % [(k, got.get(k), round(want[k], 4)) for k in bad])
    check(len([1 for _, r in rows_of("Daily", "Jensen") if r[0] == key_ser("2026-11-28") and len(r) > 5 and r[5] not in ("", None)]) == 0, "today (Nov 28) has no stored end yet")
    h1 = hud(page)
    # the J engine gets start Nov 21 and the stored Nov 20 end; that must show the same as the whole bank from Nov 15
    check(h1 is not None, "the hour bank shows on the wheel: %s h" % h1)
    today_worked = sum((min(r[4] if isinstance(r[4], (int, float)) else ser(datetime(2026, 11, 28, 11, 0)), ser(datetime(2026, 11, 28, 11, 0))) - r[3]) * 24 for _, r in rows_of("Time Log", "Jensen") if r[0] == key_ser("2026-11-28") and r[2] == "Work")
    exp = want["2026-11-27"] + today_worked - 6
    check(h1 is not None and abs(h1 - exp) < 0.051, "and it equals Nov 27's end + today so far - 6 = %.2f h (shows %s)" % (exp, h1))
    nb = len(log["appends"]) + len(log["updates"])
    page.reload(); settle(page, 20)
    check(len(log["appends"]) + len(log["updates"]) == nb, "opening again writes nothing more (everything already adds up)")

    # --- 10. editing a past day rewrites that day's end and every later one ---
    end25, end26, end27 = got["2026-11-25"], got["2026-11-26"], got["2026-11-27"]
    pto26 = [r for _, r in rows_of("Daily", "Jensen") if r[0] == key_ser("2026-11-26")][0][3] or 0
    dp = 2 - pto26   # Nov 26 already had PTO in the real days (Thanksgiving)
    page.evaluate("document.querySelector('#app-j #add-day').click()"); page.clock.run_for(200)
    page.evaluate("document.querySelector('#app-j #pick-date').value = '2026-11-26'"); page.evaluate("document.querySelector('#app-j [data-act=\"pick\"]').click()"); page.clock.run_for(200)
    page.evaluate("document.querySelector('#app-j #sh-bank').value = '2'"); page.evaluate("document.querySelector('#app-j [data-act=\"save\"]').click()"); settle(page, 20)
    f = {}
    for _, r in rows_of("Daily", "Jensen"):
        if len(r) > 5 and isinstance(r[5], (int, float)): f[(datetime(1899, 12, 30) + timedelta(days=r[0])).strftime("%Y-%m-%d")] = r
    check(f["2026-11-26"][3] == 2, "2 h PTO on Nov 26 from the day editor: Daily D = 2")
    check(abs(f["2026-11-25"][5] - end25) < 1e-9 and abs(f["2026-11-26"][5] - (end26 + dp)) < 1e-6 and abs(f["2026-11-27"][5] - (end27 + dp)) < 1e-6,
      "PTO on Nov 26 changed by %+g h: the Nov 26 and Nov 27 ends moved by the same, Nov 25 stayed (%.4f %.4f %.4f)" % (dp, f["2026-11-25"][5], f["2026-11-26"][5], f["2026-11-27"][5]))
    h2 = hud(page)
    check(h2 is not None and h1 is not None and abs(h2 - (h1 + dp)) < 0.051, "the wheel's hour bank moved by the same (%s -> %s)" % (h1, h2))
    # a hand edit on the sheet to a past day's work is picked up at the next refresh
    w25 = [i for i, r in rows_of("Time Log", "Jensen") if r[0] == key_ser("2026-11-25") and r[2] == "Work" and isinstance(r[4], (int, float))]
    TABS["Time Log"][w25[-1] - 1][4] += 1 / 24
    page.clock.run_for(46000); settle(page, 20)
    f2 = {(datetime(1899, 12, 30) + timedelta(days=r[0])).strftime("%Y-%m-%d"): r[5] for _, r in rows_of("Daily", "Jensen") if len(r) > 5 and isinstance(r[5], (int, float))}
    check(abs(f2["2026-11-25"] - (end25 + 1)) < 1e-4 and abs(f2["2026-11-26"] - (end26 + dp + 1)) < 1e-4 and abs(f2["2026-11-27"] - (end27 + dp + 1)) < 1e-4 and abs(f2["2026-11-24"] - got["2026-11-24"]) < 1e-9,
      "an hour added by hand to a Nov 25 Work row: the Nov 25, 26 and 27 ends rise by 1 at the next refresh, Nov 24 stays")
    dup = {}
    for _, r in rows_of("Daily", "Jensen"): dup[r[0]] = dup.get(r[0], 0) + 1
    check(all(v == 1 for v in dup.values()), "Jensen has exactly one Daily row per day (no doubles)")
    check(not page._errs, "no script errors (%s)" % page._errs)
    page.screenshot(path=SHOTS + "/8-saving-jensen.png", full_page=True)
    ctx.close()

    # --- 11. Haley's phone never writes the hour bank ---
    state["email"] = "haley.test@example.com"
    TABS["Daily"] = [r for r in TABS["Daily"] if not (len(r) > 1 and r[1] == "Jensen" and r[0] == key_ser("2026-11-27"))]   # one end missing
    nb = len(log["appends"]) + len(log["updates"])
    ctx, page = new_page(datetime(2026, 11, 28, 12, 0, tzinfo=LA))
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, 20)
    check(len(log["appends"]) + len(log["updates"]) == nb, "Haley's phone sees a missing bank day and leaves it for Jensen's")
    ctx.close()

    check(not log["formula"], "no write ever touched a formula column (Time Log F, G, I; Daily E): %s" % log["formula"])
    check(not log["other"], "no unexpected API calls: %s" % log["other"])
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
