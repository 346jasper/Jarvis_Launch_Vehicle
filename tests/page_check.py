"""page_check.py: opens the real site (index.html, served locally) at phone width with Google faked out:
a stand-in sign-in, and a stand-in sheet (tests/make-fake-sheet.js) that answers the same Sheets API
range requests the real one does. Checks sign-in, who sees which wheel, view only, the 8-day read,
the regular refresh, an expired sign-in, and that the wheels show exactly what the engines show
when given the same days directly. Saves phone-width screenshots to /tmp/lv-shots.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/page_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 11, 28, 8, 30, tzinfo=LA)
SAME = datetime(2026, 11, 28, 8, 31, 10, tzinfo=LA)   # both pages are compared at this exact moment, after the 1-minute chart redraw
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
FAKE = json.load(open("/tmp/fake-sheet.json"))
TABS = FAKE["tabs"]
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)

# ---------- a local web server for the site ----------
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/index.html" % PORT

# ---------- the stand-in sheet ----------
def col(c): n = 0
def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def get_range(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*):([A-Z]+)(\d*)$", r)
    tab, c1, r1, c2, r2 = m.group(1).replace("''", "'"), m.group(2), m.group(3), m.group(4), m.group(5)
    rows = TABS[tab]; r1 = int(r1 or 1); r2 = int(r2) if r2 else len(rows)
    out = []
    for i in range(r1 - 1, min(r2, len(rows))):
        row = rows[i][colnum(c1) - 1: colnum(c2)]
        while row and row[-1] in ("", None): row = row[:-1]
        out.append(row)
    while out and not out[-1]: out.pop()
    return {"range": r, "majorDimension": "ROWS", "values": out} if out else {"range": r, "majorDimension": "ROWS"}

state = {"email": "jensen.test@example.com", "expired": False, "gets": 0, "writes": [], "ranges": []}
GSI = """window.google = { accounts: { oauth2: {
  initTokenClient: function (cfg) { return { requestAccessToken: function (o) { window.__lastTokenReq = o; setTimeout(function () { cfg.callback({ access_token: "tok-" + Date.now(), expires_in: 3600 }); }, 20); } }; },
  revoke: function () {} } } };"""
def handle(route, request):
    u = request.url
    if "accounts.google.com/gsi/client" in u: return route.fulfill(status=200, content_type="text/javascript", body=GSI)
    if "fonts.googleapis.com" in u or "fonts.gstatic.com" in u: return route.fulfill(status=200, content_type="text/css", body="")
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type"}
    if request.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
    if "googleapis.com" in u and request.method != "GET": state["writes"].append(request.method + " " + u)
    if state["expired"] and "googleapis.com" in u: return route.fulfill(status=401, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Invalid Credentials"}}))
    if "oauth2/v3/userinfo" in u: return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps({"email": state["email"]}))
    if "sheets.googleapis.com" in u and ":batchGet" in u:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        assert q.get("valueRenderOption") == ["UNFORMATTED_VALUE"] and q.get("dateTimeRenderOption") == ["SERIAL_NUMBER"]
        if state["email"] not in ("jensen.test@example.com", "haley.test@example.com"):
            return route.fulfill(status=403, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "The caller does not have permission"}}))
        state["gets"] += 1; state["ranges"].append(q["ranges"])
        return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps({"spreadsheetId": "x", "valueRanges": [get_range(r) for r in q["ranges"]]}))
    if u.startswith("http://127.0.0.1") or u.startswith("file://"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

def settle(page, rounds=12):
    # the stand-in Google answers in real time while the page runs on a fake clock: give both a turn
    for _ in range(rounds): page.wait_for_timeout(60); page.clock.run_for(250)

PARTS = ["#dial", "#tiles", "#week-chart", "#day-bar", "#recent", "#today-prod", "#today-worked", "#week-total"]
def parts(page, w):
    return page.evaluate("([w, ps]) => ps.map(p => { var e = document.querySelector('#app-' + w + ' ' + p); return e ? e.innerHTML : null; })", [w, PARTS])

def expected_days():
    fx = json.load(open(os.path.join(HERE, "fixtures/artifact-days.json")))
    days = {w: {k: v for k, v in fx[w].items() if k >= "2026-11-21"} for w in ("j", "h")}
    nap = {}
    for w in ("j", "h"):
        for k, d in days[w].items():
            x = nap.setdefault(k, {"date": k, "chk": {}, "rooms": {}})
            for c, v in (d.get("chk") or {}).items():
                if v: x["chk"][c] = True
            for c, v in (d.get("rooms") or {}).items():
                if v: x["rooms"][c] = True
    nap = {k: v for k, v in nap.items() if v["chk"] or v["rooms"]}
    days["h"].setdefault("2026-11-26", {"date": "2026-11-26", "punches": [], "breaks": [], "nap": [], "acts": [], "chk": {}, "rooms": {}})["shift"] = 2
    for w in ("j", "h"):
        for k, n in nap.items():
            d = days[w].setdefault(k, {"date": k, "punches": [], "breaks": [], "nap": [], "acts": [], "chk": {}, "rooms": {}})
            d["chk"] = dict(n["chk"]); d["rooms"] = dict(n["rooms"])
            if w == "h": d.setdefault("shift", None)
    return days, nap

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page():
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": 390, "height": 844}, device_scale_factor=2)
        ctx.route("**/*", handle)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=NOW)
        return ctx, page

    # --- what the engines show when handed the same 8 days directly (the harness) ---
    days, nap = expected_days()
    ctx, hp = new_page()
    hp.add_init_script("window.__seedDays = %s; window.__seedNapkin = %s;" % (json.dumps(days), json.dumps(nap)))
    hp.goto("file://" + os.path.join(HERE, "harness.html")); hp.clock.run_for(3000); hp.clock.pause_at(SAME)
    want = {w: parts(hp, w) for w in ("j", "h")}
    ctx.close()

    # --- Jensen signs in ---
    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500)
    check(page.is_visible("#lv-signin") and not page.is_visible(".tabs"), "before sign-in: only the sign-in button shows (no wheels, no tabs)")
    page.screenshot(path=SHOTS + "/0-signed-out.png")
    page.click("#lv-signin"); settle(page)
    check(page.get_attribute("#shell", "data-view") == "j", "Jensen's sign-in opens the J wheel")
    check(page.is_visible(".tabs") and not page.is_visible("#lv-signin"), "tabs show and the sign-in button goes away")
    page.clock.pause_at(SAME)
    st = page.inner_text("#lv-status"); check(st.startswith("Jensen · updated 8:30"), "status line says who and when: " + st)
    for w in ("j", "h"):
        got = parts(page, w)
        same = [PARTS[i] for i in range(len(PARTS)) if got[i] == want[w][i]]
        check(len(same) == len(PARTS), "%s wheel on the site matches the engines fed the same days directly (%d of %d parts)" % (w.upper(), len(same), len(PARTS)))
    r0 = state["ranges"]
    check(r0[0] == ["'Time Log'!A2:A", "'Napkin Log'!A2:A", "'Daily'!A2:A", "'Shifts'!A2:A"], "first read: column A of each log tab only (to find where the last 8 days start)")
    tl = [r for r in r0[1] if r.startswith("'Time Log'")][0]
    first_recent = next(i for i, row in enumerate(TABS["Time Log"][1:]) if row[0] >= 46347) + 2
    check(tl == "'Time Log'!A%d:Q" % first_recent, "then Time Log from row %d down (the first row dated Nov 21 or later): %s" % (first_recent, tl))
    banners = page.evaluate("[...document.querySelectorAll('#banner')].map(b => b.hidden ? '' : b.textContent)")
    check(banners == ["", ""], "no sheet problems reported: %s" % banners)
    page.screenshot(path=SHOTS + "/1-jensen-J.png", full_page=True)
    page.click(".tabs button[data-view='h']"); page.clock.run_for(500); page.screenshot(path=SHOTS + "/2-jensen-H.png", full_page=True)
    page.click(".tabs button[data-view='both']"); page.clock.run_for(500); page.screenshot(path=SHOTS + "/3-jensen-both.png", full_page=True)
    page.click(".tabs button[data-view='j']"); page.clock.run_for(500)
    page.click(".dashtoggle .sw"); page.clock.run_for(300)
    check(page.get_attribute("#shell", "data-dash") == "both", "Me / Us switch works")
    page.screenshot(path=SHOTS + "/4-jensen-us.png", full_page=True)
    page.click(".dashtoggle .sw"); page.clock.run_for(300)

    # --- view only: on Haley's wheel a tap changes nothing and says why ---
    page.clock.pause_at(datetime(2026, 11, 28, 8, 31, 20, tzinfo=LA))
    before = parts(page, "j"); hbefore = parts(page, "h")
    page.evaluate("document.querySelector('#app-h #dial [data-do]').dispatchEvent(new MouseEvent('click', {bubbles: true}))")
    page.clock.run_for(50)
    toast = page.evaluate("document.querySelector('#app-h #toast').hidden ? '' : document.querySelector('#app-h #toast').textContent")
    check(toast == "This is Haley's wheel: you can view it, not change it.", "a tap on Haley's wheel shows: " + toast)
    check(parts(page, "h") == hbefore, "and her wheel is unchanged")
    page.clock.run_for(3000)
    dis = page.evaluate("[[...document.querySelectorAll('#app-j .settings input')].every(i => !i.disabled), [...document.querySelectorAll('#app-h .settings input')].every(i => i.disabled)]")
    check(dis == [True, True], "Jensen can edit his settings fields, not Haley's")
    hid = page.evaluate("['set-bbase','set-bstart'].map(id => document.getElementById(id).closest('.field').hidden)")
    check(hid == [True, True], "the two hour-bank fields that belong to the sheet (B19, B20) are hidden")

    # --- regular refresh: every B24 (45) seconds, only from the recent rows, and picks up a new row ---
    g0 = state["gets"]
    lord = [46354, "Jensen", "Lord Time", 46354 + 7.5 / 24, 46354 + 8 / 24]
    TABS["Time Log"].append(lord)
    page.clock.run_for(46000); settle(page)
    check(state["gets"] == g0 + 1, "one more read after 45 seconds (%d)" % (state["gets"] - g0))
    check(len(state["ranges"][-1]) == 7, "the refresh reads 7 ranges in one request (no column A re-scan yet)")
    page.clock.run_for(500)
    tw = page.inner_text("#app-j #today-worked")
    check(parts(page, "j") != before, "a row added to the sheet shows on the wheel at the next refresh (today: %s)" % tw)
    TABS["Time Log"].remove(lord)
    check(not state["writes"], "nothing was written to Google (%s)" % state["writes"])

    # --- sign-in runs out ---
    state["expired"] = True
    page.clock.run_for(46000); settle(page)
    check(page.is_visible("#lv-signin") and page.inner_text("#lv-signin") == "Reconnect to Google", "an expired sign-in shows a Reconnect button")
    check(page.is_visible(".tabs"), "and the wheels stay up with what was last read")
    page.screenshot(path=SHOTS + "/5-expired.png")
    state["expired"] = False
    page.click("#lv-signin"); settle(page)
    check(not page.is_visible("#lv-signin") and "updated" in page.inner_text("#lv-status"), "Reconnect brings it back")
    # reopening the page within the hour needs no tap
    page.reload(); settle(page)
    check(page.is_visible(".tabs") and page.get_attribute("#shell", "data-view") == "j", "reopening within the hour loads without a tap")
    check(not page._errs, "no script errors for Jensen (%s)" % page._errs)
    ctx.close()

    # --- Haley signs in ---
    state["email"] = "haley.test@example.com"
    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page)
    check(page.get_attribute("#shell", "data-view") == "h", "Haley's sign-in opens the H wheel")
    check(page.inner_text("#lv-status").startswith("Haley · updated"), "status line: " + page.inner_text("#lv-status"))
    nx = page.evaluate("(document.querySelector('#app-h [aria-label^=\"Next shift\"]') || {getAttribute: () => 'none'}).getAttribute('aria-label')")
    check(nx == "Next shift Sun 6:30a", "her next shift uses her real shift types from the sheet (Open Reg, Nov 29): " + nx)
    hw = page.evaluate("document.querySelector('#app-h #week-total').textContent")
    check(hw.startswith("8h 00m"), "Haley's 7-day work total counts her Nov 26 Mid 1 shift once (not again from its Work row): " + hw)
    page.screenshot(path=SHOTS + "/6-haley-H.png", full_page=True)
    check(not page._errs, "no script errors for Haley (%s)" % page._errs)
    ctx.close()

    # --- someone else ---
    state["email"] = "someone@example.com"
    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page)
    msg = page.inner_text("#lv-msg")
    check(not page.is_visible(".tabs") and "can't open the sheet" in msg, "another account sees no wheels: " + msg)
    page.screenshot(path=SHOTS + "/7-other.png")
    ctx.close()
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
