"""storage_check.py: milestone 5 (nothing is deleted; the sheet watches its size). Uses save_check.py's
stand-in sheet. Checks the storage chip on Jensen's wheel (Settings B36), the data review banner on both
phones (B36 at 100% or the review date B32), the hour bank on hold when a finished day has open work,
and that it catches up once that work gets an end.

(Harness below copied from save_check.py:) milestone 2, saving. Opens the real site at phone width with Google faked out, like
page_check.py, but the stand-in sheet also takes writes the way the Sheets API does (cell updates,
append into the first empty row after the table, row deletes). Taps the wheels and checks what lands
on the sheet, that it reads back the same, that the formula columns are never written, that a row
changed behind the page's back stops a save, and the hour bank in Daily F.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/storage_check.py"""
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


def set_storage(date_key, line, tab, rows):
    st = TABS["Settings"]
    while len(st) < 36: st.append(["Setting %d" % (len(st) + 1), ""])
    st[31][1] = key_ser(date_key); st[32][1] = line; st[33][1] = tab; st[34][1] = rows; st[35][1] = rows / line
def chip(page):
    return page.evaluate("""() => { var c = document.getElementById('lv-store'), r = c.getBoundingClientRect(), t = document.getElementById('theme-btn').getBoundingClientRect();
      return { shown: !c.hidden && r.width > 0, text: c.textContent, cls: c.className, label: c.getAttribute('aria-label') || '', right: r.right, top: r.top, bottom: r.bottom, ttop: t.top, tbottom: t.bottom, tright: t.right, vw: window.innerWidth }; }""")
def shown(page, id):
    return page.evaluate("(id) => { var e = document.getElementById(id); return e && !e.hidden && e.getBoundingClientRect().height > 0 ? e.textContent : ''; }", id)
def hud_label(page):
    return page.evaluate("() => { var g = document.querySelector('#app-j #dial [aria-label^=\"Hour bank\"]'); return g ? g.getAttribute('aria-label') : ''; }")
def week_err(page):
    return page.evaluate("() => (document.querySelector('#app-j #week-chart').innerHTML.match(/>ERR</g) || []).length")
def ends():
    return {(datetime(1899, 12, 30) + timedelta(days=r[0])).strftime("%Y-%m-%d"): r[5] for _, r in rows_of("Daily", "Jensen") if len(r) > 5 and isinstance(r[5], (int, float))}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(at=NOW, width=390):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 844}, device_scale_factor=2)
        ctx.route("**/*", handle)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=at)
        return ctx, page
    def open_as(email, at=NOW, width=390, rounds=16):
        state["email"] = email
        ctx, page = new_page(at, width)
        page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, rounds)
        return ctx, page
    J, Hy = "jensen.test@example.com", "haley.test@example.com"

    # --- 1. no storage cells on Settings yet (an older sheet): nothing shows, nothing breaks ---
    ctx, page = open_as(J)
    c = chip(page)
    check(not c["shown"] and not shown(page, "lv-review"), "Settings without B32 to B36: no chip, no banner")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # --- 2. the real numbers today: Ledger 487 rows of 25,000 ---
    set_storage("2029-11-28", 25000, "Ledger", 487)
    for width in (390, 360):
        ctx, page = open_as(J, width=width)
        c = chip(page)
        check(c["shown"] and c["text"] == "1.9%" and c["cls"] == "lv-store num", "%dpx: Jensen's wheel shows the chip 1.9%% (%s, %s)" % (width, c["text"], c["cls"]))
        check(c["top"] < c["tbottom"] and c["bottom"] > c["ttop"] and c["right"] <= c["vw"] and c["right"] > c["tright"], "%dpx: on the same row as the light/dark switch, just right of it, inside the screen (%s)" % (width, c))
        check("487 rows on Ledger of 25,000" in c["label"], "its label says what it counts: " + c["label"])
        if width == 390: page.locator(".dashtoggle").screenshot(path=SHOTS + "/storage-chip.png"); page.screenshot(path=SHOTS + "/storage-jensen.png")
        ctx.close()
    ctx, page = open_as(J)
    check(not shown(page, "lv-review"), "no review banner at 1.9% before the review date")
    page.click(".tabs button[data-view='h']"); page.clock.run_for(300)
    check(not chip(page)["shown"], "on the H tab the chip is gone (it lives on Jensen's wheel)")
    page.click(".tabs button[data-view='both']"); page.clock.run_for(300)
    check(not chip(page)["shown"], "on Both it is gone too")
    page.click(".tabs button[data-view='j']"); page.clock.run_for(300)
    check(chip(page)["shown"], "back on J it shows again")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    ctx, page = open_as(Hy)
    check(not chip(page)["shown"] and not shown(page, "lv-review"), "Haley's phone: no chip, no banner")
    page.click(".tabs button[data-view='j']"); page.clock.run_for(300)
    check(not chip(page)["shown"], "Haley's phone viewing Jensen's wheel: still no chip (his phone only)")
    ctx.close()

    # --- 3. getting close, and past the line ---
    set_storage("2029-11-28", 25000, "Time Log", 21000)
    ctx, page = open_as(J)
    c = chip(page)
    check(c["text"] == "84%" and "near" in c["cls"] and not shown(page, "lv-review"), "84%%: the chip turns the warning color, no banner yet (%s, %s)" % (c["text"], c["cls"]))
    set_storage("2029-11-28", 25000, "Time Log", 25500)
    page.clock.run_for(46000); settle(page, 8)
    c = chip(page); rv = shown(page, "lv-review")
    check(c["text"] == "102%" and "full" in c["cls"], "after the next refresh at 25,500 rows: 102%% in red (%s, %s)" % (c["text"], c["cls"]))
    check("Time to review" in rv and "Time Log has 25,500 rows" in rv and "Nothing has been deleted" in rv, "the review banner shows on Jensen's phone: " + rv)
    page.screenshot(path=SHOTS + "/storage-full.png"); ctx.close()
    ctx, page = open_as(Hy)
    check("Time to review" in shown(page, "lv-review") and not chip(page)["shown"], "and on Haley's phone (banner, no chip)")
    ctx.close()

    # --- 4. the review date has come, storage still low ---
    set_storage("2026-11-28", 25000, "Ledger", 487)
    ctx, page = open_as(J)
    rv = shown(page, "lv-review")
    check("review date" in rv and "2026-11-28" in rv, "on the review date the banner shows: " + rv)
    ctx.close()
    set_storage("2029-11-28", 25000, "Ledger", 487)

    # --- 5. open work puts the hour bank on hold ---
    TABS["Settings"][26][1] = key_ser("2026-11-15")
    TABS["Daily"][0] = ["Date", "Person", "Water (oz)", "PTO used (h)", "Month", "Hour bank end (h)"]
    check(not [1 for _, r in rows_of("Time Log", "Jensen") if r[0] == key_ser("2026-11-26") and r[2] in ("Work", "Break")], "set-up: Jensen has no Work on Nov 26 in the stand-in sheet")
    TABS["Time Log"].append([key_ser("2026-11-26"), "Jensen", "Work", ser(datetime(2026, 11, 26, 9, 0)), ""])
    open_row = len(TABS["Time Log"])
    ctx, page = open_as(J, at=datetime(2026, 11, 28, 11, 0, tzinfo=LA), rounds=24)
    e = ends()
    check("2026-11-25" in e and "2026-11-26" not in e and "2026-11-27" not in e, "Daily F written up to Nov 25, nothing for Nov 26 (open work) or Nov 27 (%s)" % sorted(e))
    hl = hud_label(page); hold = shown(page, "lv-hold")
    check(hl.startswith("Hour bank on hold") and "2026-11-26" in hl, "the wheel's hour bank shows ERR: " + hl)
    check(week_err(page) >= 2, "the 7-day bank row shows ERR from Nov 26 on (%d cells)" % week_err(page))
    check("Hour bank on hold" in hold and "Nov 26" in hold, "the message names the day: " + hold)
    page.screenshot(path=SHOTS + "/storage-hold.png")
    nb = len(log["appends"]) + len(log["updates"])
    page.clock.run_for(46000); settle(page, 10)
    check(len(log["appends"]) + len(log["updates"]) == nb, "on hold, the next refresh writes nothing (no loop)")
    # the end gets set (here by hand on the sheet; the day editor writes the same cell)
    TABS["Time Log"][open_row - 1][4] = ser(datetime(2026, 11, 26, 17, 0))
    page.clock.run_for(46000); settle(page, 24)
    e2 = ends()
    def pto(k): return sum((r[3] if len(r) > 3 and isinstance(r[3], (int, float)) else 0) for _, r in rows_of("Daily", "Jensen") if r[0] == key_ser(k))
    def worked(k): return sum((r[4] - r[3]) * 24 for _, r in rows_of("Time Log", "Jensen") if r[0] == key_ser(k) and r[2] == "Work" and len(r) > 4 and isinstance(r[4], (int, float)))
    ok5 = "2026-11-26" in e2 and "2026-11-27" in e2
    ok5 = ok5 and abs(e2["2026-11-26"] - (e2["2026-11-25"] + worked("2026-11-26") + pto("2026-11-26") - 6)) < 1e-3 and abs(e2["2026-11-27"] - (e2["2026-11-26"] + worked("2026-11-27") + pto("2026-11-27") - 6)) < 1e-3
    check(ok5 and abs(worked("2026-11-26") - 8) < 1e-6, "with the end set, the bank catches up: Nov 26 = Nov 25 + 8 h worked + %s h PTO - 6, then Nov 27 (%s)" % (pto("2026-11-26"), {k: e2.get(k) for k in ("2026-11-25", "2026-11-26", "2026-11-27")}))
    check(not shown(page, "lv-hold") and hud_label(page).startswith("Hour bank:") and week_err(page) == 0, "the message and ERR are gone")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    ctx, page = open_as(Hy, at=datetime(2026, 11, 28, 11, 0, tzinfo=LA))
    check(not shown(page, "lv-hold"), "Haley's phone never shows the hour bank message")
    ctx.close()

    # --- 6. work across midnight, younger than 16 hours: just running, no ERR ---
    TABS["Time Log"].append([key_ser("2026-11-27"), "Jensen", "Work", ser(datetime(2026, 11, 27, 21, 0)), ""])
    ctx, page = open_as(J, at=datetime(2026, 11, 28, 5, 0, tzinfo=LA), rounds=20)
    check(not shown(page, "lv-hold") and not hud_label(page).startswith("Hour bank on hold") and week_err(page) == 0, "Work since 9 pm last night, 8 h at 5 am: no hold, no ERR")
    page.clock.set_system_time(datetime(2026, 11, 28, 13, 30, tzinfo=LA)); page.clock.run_for(61000); settle(page, 12)
    check("Nov 27" in shown(page, "lv-hold") and hud_label(page).startswith("Hour bank on hold"), "still open at 1:30 pm (16.5 h): now it is on hold (%r, %r, ERR cells %d)" % (shown(page, "lv-hold"), hud_label(page), week_err(page)))
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    check(not log["formula"], "no write ever touched a formula column: %s" % log["formula"])
    check(not log["other"], "no unexpected API calls: %s" % log["other"])
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
