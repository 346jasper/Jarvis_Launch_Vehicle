"""chartroom_check.py: the Chartroom (P4, Dec 27 2026) on the real chartroom.html at phone width, with Google faked out and a
stand-in sheet that takes writes like the Sheets API. Made-up cards only (this repo is public).

Checks: signed out shows only Sign in; the page opens on Calendar the first time, then on the tab last used; the Calendar
tab lists our calendar (Settings B11) for 2 months by week and day, shifts marked, each event a link to Google Calendar,
an empty week said so, a calendar this account can't read explained, nothing written to the calendar; the icon bar marks the Chartroom; Calendar has the
Open Google Calendar link; Habits says it's coming; posting a card (title required, Wanted pre-picked, the row written
cell by cell, who and when); the board order (urgency, then oldest posted); an edit writes only the changed cell;
Collect fills F and G, Undo and Put back clear them; a card the other phone changed is not overwritten; Haley's
phone; an unknown account; an expired sign-in keeping what was typed; nothing ever deleted and nothing written
outside the Bounty tab; only Google contacted; layout at 360 and 390 px in light and dark (no sideways scroll).
Screenshots go to /tmp/lv-shots.

Run: python3 tests/chartroom_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 12, 27, 16, 30, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)
def serial(y, m, d, h=0, mi=0): return (datetime(y, m, d, h, mi) - datetime(1899, 12, 30)).total_seconds() / 86400

SETTINGS = ["Value", 0.12, 0.04, 0.07, "", "", "Work", "Jensen", "Haley", "", "cal@example.com", 8, 9, 7, 6, 7, 6, 42, "", "", 30, 40, 96, 45,
            "jensen.test@example.com", "haley.test@example.com"]
HEAD = ["Title", "Description", "Urgency", "Posted by", "Posted", "Collected", "Collected by"]
def fresh_tabs(cards=None):
    return {"Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)], "Bounty": [HEAD] + copy.deepcopy(cards or [])}
TABS = fresh_tabs()
log = {"updates": [], "appends": [], "other": [], "hosts": set(), "cal": []}
def iso(y, m, d, h=0, mi=0): return datetime(y, m, d, h, mi, tzinfo=LA).isoformat()
CAL = [
    {"id": "e1", "summary": "Dentist", "start": {"dateTime": iso(2026, 12, 28, 9)}, "end": {"dateTime": iso(2026, 12, 28, 10, 30)}, "htmlLink": "https://www.google.com/calendar/event?eid=e1", "location": "Main St"},
    {"id": "e2", "summary": "Trip to the coast", "start": {"date": "2026-12-30"}, "end": {"date": "2027-01-02"}, "htmlLink": "https://www.google.com/calendar/event?eid=e2"},
    {"id": "e3", "summary": "Haley: Night", "start": {"dateTime": iso(2026, 12, 29, 19)}, "end": {"dateTime": iso(2026, 12, 30, 7, 30)}, "extendedProperties": {"private": {"lvShift": "1"}}, "htmlLink": "https://www.google.com/calendar/event?eid=e3"},
    {"id": "e4", "summary": "Baby shower", "start": {"dateTime": iso(2027, 2, 13, 14)}, "end": {"dateTime": iso(2027, 2, 13, 17)}, "htmlLink": "https://www.google.com/calendar/event?eid=e4"},
    {"id": "e5", "summary": "Cancelled lunch", "status": "cancelled", "start": {"dateTime": iso(2026, 12, 28, 12)}},
]
cal_state = {"status": 200}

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
        row = list(rows[i][c1 - 1: c2])
        while row and row[-1] in ("", None): row = row[:-1]
        out.append(row)
    while out and not out[-1]: out.pop()
    return {"range": r, "majorDimension": "ROWS", "values": out} if out else {"range": r, "majorDimension": "ROWS"}
def setcell(tab, row, col, v):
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

state = {"email": "jensen.test@example.com", "expire": False}
GSI = """window.google = { accounts: { oauth2: {
  initTokenClient: function (cfg) { return { requestAccessToken: function (o) { setTimeout(function () { cfg.callback({ access_token: "tok-" + Date.now(), expires_in: 3600 }); }, 20); } }; },
  revoke: function () {} } } };"""
def handle(route, request):
    u = request.url; log["hosts"].add(urllib.parse.urlparse(u).hostname)
    if "accounts.google.com/gsi/client" in u: return route.fulfill(status=200, content_type="text/javascript", body=GSI)
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type"}
    if request.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
    def ok(body): return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps(body))
    if "oauth2/v3/userinfo" in u: return ok({"email": state["email"]})
    if "/calendar/v3/" in u:
        log["cal"].append((request.method, u))
        if request.method != "GET": return route.fulfill(status=400, headers=cors, body="{}")
        if cal_state["status"] != 200: return route.fulfill(status=cal_state["status"], headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Not Found"}}))
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if "pageToken" not in q: return ok({"items": CAL[:2], "nextPageToken": "p2"})
        return ok({"items": CAL[2:]})
    if "sheets.googleapis.com" in u:
        if state["expire"]: return route.fulfill(status=401, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Request had invalid authentication credentials."}}))
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if path.endswith("/values:batchGet"):
            return ok({"valueRanges": [get_range(r) for r in q["ranges"]]})
        body = json.loads(request.post_data or "{}")
        if path.endswith("/values:batchUpdate"):
            assert body["valueInputOption"] == "RAW"
            for d in body["data"]:
                tab, c1, r1, c2, r2 = parse(d["range"])
                for i, vals in enumerate(d["values"]):
                    for j, v in enumerate(vals):
                        if v is not None: setcell(tab, r1 + i, c1 + j, v)
                log["updates"].append((d["range"], d["values"]))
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
        log["other"].append(request.method + " " + u)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1"): return route.continue_()
    log["other"].append(request.method + " " + u)
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/chartroom.html" % PORT

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(width=390, theme=None, signed=True, stored=None, tab="bounty"):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 900}, device_scale_factor=2,
                            color_scheme="dark" if theme == "dark" else "light")
        ctx.route("**/*", handle)
        if signed:
            ctx.add_init_script("try { localStorage.setItem('lv-google', JSON.stringify({ t: 'tok', exp: 4102444800000, email: '%s' })); } catch (e) {}" % state["email"])
        if tab:
            ctx.add_init_script("try { if (!sessionStorage.getItem('t0')) { localStorage.setItem('lv-chart-tab', '%s'); sessionStorage.setItem('t0', '1'); } } catch (e) {}" % tab)
        if stored:
            ctx.add_init_script("try { localStorage.setItem('jv-theme', '%s'); } catch (e) {}" % stored)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=NOW)
        page.goto(URL)
        wait(page, 800)
        return page
    def wait(page, ms=500):
        for _ in range(max(1, ms // 100)): page.wait_for_timeout(40); page.clock.run_for(100)
    def txt(page, sel): return page.evaluate("(s) => { var e = document.querySelector(s); return e && !e.closest('[hidden]') ? e.textContent : ''; }", sel)
    def visible(page, sel): return page.evaluate("(s) => { var e = document.querySelector(s); return !!e && !e.closest('[hidden]'); }", sel)
    def board(page): return page.evaluate("() => [...document.querySelectorAll('#c-board .c-bounty')].map(a => [a.querySelector('.c-chip').textContent, a.querySelector('.c-title').textContent])")
    def done(page): return page.evaluate("() => [...document.querySelectorAll('#c-done .c-bounty')].map(a => a.querySelector('.c-title').textContent)")
    def card_btn(page, title, label):
        page.locator("#c-board .c-bounty", has=page.locator(".c-title", has_text=re.compile("^" + re.escape(title) + "$"))).locator("button", has_text=label).click()
    def post(page, title, desc="", urg=None):
        page.click("#c-new"); page.fill("#c-title", title); page.fill("#c-desc", desc)
        if urg: page.locator("#c-urg button", has_text=re.compile("^" + urg + "$")).click()
        page.click("#c-save"); wait(page, 600)

    # ---------- 1. signed out ----------
    page = new_page(signed=False)
    check(visible(page, "#c-signin") and txt(page, "#c-signin") == "Sign in with Google" and not visible(page, "#c-main"), "signed out: only Sign in with Google, the board stays closed")
    check(not log["updates"] and not log["appends"], "nothing written before sign-in")
    page.click("#c-signin"); wait(page, 600)
    check(visible(page, "#c-main") and not visible(page, "#c-signin"), "after signing in the board opens")
    page.context.close()

    # ---------- 2. the Calendar tab (P5): the first open of the page on a phone ----------
    page = new_page(tab=None)
    check(page.evaluate("() => window.__chartroom.tab()") == "calendar" and visible(page, "#c-agenda") and not visible(page, "#c-tab-bounty"), "the first time, the page opens on Calendar")
    urls = [u for m, u in log["cal"]]
    check(len(urls) == 2 and all(u.startswith("https://www.googleapis.com/calendar/v3/calendars/cal%40example.com/events?") for u in urls) and "pageToken=p2" in urls[1],
          "reads the Settings B11 calendar, both pages of events (%d calls)" % len(urls))
    tmin = urllib.parse.parse_qs(urllib.parse.urlparse(urls[0]).query)
    check(tmin["timeMin"] == ["2026-12-27T08:00:00.000Z"] and tmin["timeMax"] == ["2027-02-28T08:00:00.000Z"], "window: today to 2 months on (%s to %s)" % (tmin["timeMin"], tmin["timeMax"]))
    weeks = page.evaluate("() => [...document.querySelectorAll('#c-agenda .c-week')].map(w => [w.querySelector('.c-weekh').textContent, [...w.querySelectorAll('.c-day')].map(d => [d.querySelector('.c-dayh').textContent, [...d.querySelectorAll('.c-ev')].map(e => [e.querySelector('.c-evt').textContent, e.querySelector('.c-evn').firstChild.textContent, e.className, e.getAttribute('href')])]), !!w.querySelector('.c-free')])")
    check(weeks[0][0] == "Week of Dec 21" and weeks[0][1] == [] and weeks[0][2], "this week (from Monday Dec 21): nothing on the calendar, said so")
    w1 = weeks[1]
    check(w1[0] == "Week of Dec 28" and [d[0] for d in w1[1]] == ["Tomorrow · Mon, Dec 28", "Tue, Dec 29", "Wed, Dec 30", "Thu, Dec 31", "Fri, Jan 1"], "next week's days with events (%s)" % [d[0] for d in w1[1]])
    check(w1[1][0][1] == [["9 am – 10:30 am", "Dentist", "c-ev", "https://www.google.com/calendar/event?eid=e1"]], "an event: time, title, a link to it in Google Calendar")
    check("Main St" in txt(page, "#c-agenda"), "its location shows")
    check(w1[1][1][1] == [["from 7 pm", "Haley: Night", "c-ev shift", "https://www.google.com/calendar/event?eid=e3"]] and w1[1][2][1][1][:3] == ["until 7:30 am", "Haley: Night", "c-ev shift cont"],
          "Haley's shift is marked as a shift and shows on both days of the night")
    check(w1[1][2][1][0][:2] == ["All day · until Jan 1", "Trip to the coast"] and w1[1][4][1][0][:2] == ["All day · last day", "Trip to the coast"], "a 3-day trip shows each day, all day first")
    check("Cancelled lunch" not in txt(page, "#c-agenda"), "a cancelled event isn't shown")
    feb = [w for w in weeks if w[0] == "Week of Feb 8"]
    check(feb and feb[0][1][0][0] == "Sat, Feb 13" and feb[0][1][0][1][0][1] == "Baby shower", "an event 7 weeks out shows")
    check(len(weeks) == 10 and weeks[-1][0] == "Week of Feb 22", "ten weeks, through Feb 27")
    check(page.evaluate("() => [...document.querySelectorAll('#c-agenda a.c-ev')].every(a => a.target === '_blank')"), "events open in a new tab")
    page.screenshot(path=SHOTS + "/chartroom-calendar-390-light.png", full_page=True)
    page.click(".c-tabs [data-tab=bounty]"); wait(page, 100)
    page.reload(); wait(page, 800)
    check(page.evaluate("() => window.__chartroom.tab()") == "bounty", "the page then opens on the tab last used (Bounty)")
    n = len(log["cal"]); page.click(".c-tabs [data-tab=calendar]"); wait(page, 300)
    check(len(log["cal"]) == n + 2, "opening Calendar reads it")
    n = len(log["cal"]); page.click(".c-tabs [data-tab=bounty]"); page.click(".c-tabs [data-tab=calendar]"); wait(page, 300)
    check(len(log["cal"]) == n, "switching back within a minute doesn't read it again")
    page.clock.run_for(70 * 1000); wait(page, 400)
    check(len(log["cal"]) > n, "while Calendar is open it reads again each minute")
    page.click(".c-tabs [data-tab=bounty]")
    page.context.close()
    cal_state["status"] = 404
    page = new_page(tab="calendar")
    check("can't read the calendar in Settings B11" in txt(page, "#c-calerr") and visible(page, "#c-gcal"), "a calendar this account can't read: says so, Open Google Calendar still there")
    page.context.close()
    cal_state["status"] = 200

    # ---------- 2b. Jensen opens an empty board ----------
    page = new_page()
    check(page.evaluate("() => window.__chartroom.tab()") == "bounty" and visible(page, "#c-tab-bounty") and not visible(page, "#c-tab-calendar"), "Bounty, when it was the last tab used")
    tabs = page.evaluate("() => [...document.querySelectorAll('.c-tabs [data-tab]')].map(b => [b.textContent, b.getAttribute('aria-selected')])")
    check(tabs == [["Calendar", "false"], ["Bounty", "true"], ["Habits", "false"]], "three tabs in order Calendar, Bounty, Habits (%s)" % tabs)
    navs = page.evaluate("() => [...document.querySelectorAll('nav.lv-parts .lv-part')].map(e => [e.tagName, e.textContent, e.classList.contains('here'), e.getAttribute('href')])")
    check(navs == [["A", "Crow's Nest", False, "crows-nest.html"], ["A", "Helm", False, "./"], ["BUTTON", "Chartroom", True, None], ["A", "Purser", False, "purser.html"], ["A", "Galley", False, "galley.html"]],
          "icon bar: Chartroom marked here, the other four are links (%s)" % navs)
    check("No open bounties" in txt(page, "#c-board") and not visible(page, "#c-tabn") and not visible(page, "#c-showdone"), "empty board: a friendly line, no count badge, no Collected button")
    check(txt(page, "#c-status").startswith("Jensen · updated"), "status line: Jensen and when the board was read (%s)" % txt(page, "#c-status"))
    page.click(".c-tabs [data-tab=calendar]"); wait(page, 200)
    gcal = page.evaluate("() => { var a = document.getElementById('c-gcal'); return [a.textContent, a.getAttribute('href'), a.getAttribute('target')]; }")
    check(visible(page, "#c-gcal") and gcal == ["Open Google Calendar", "https://calendar.google.com/calendar/r", "_blank"], "Calendar tab: Open Google Calendar, in a new tab (%s)" % gcal)
    page.click(".c-tabs [data-tab=habits]")
    check("Coming soon" in txt(page, "#c-tab-habits") and not visible(page, "#c-tab-bounty"), "Habits tab says it's coming")
    page.click(".c-tabs [data-tab=bounty]")

    # ---------- 3. posting ----------
    page.click("#c-new")
    check(visible(page, "#c-form") and not visible(page, "#c-new"), "Post a bounty opens the form")
    sel = page.evaluate("() => [...document.querySelectorAll('#c-urg button')].map(b => [b.textContent, b.getAttribute('aria-checked')])")
    check(sel == [["High Noon", "false"], ["Infamous", "false"], ["Wanted", "true"], ["Drifter", "false"], ["Tumbleweed", "false"]], "five urgency buttons, Wanted pre-picked")
    page.click("#c-save"); wait(page, 300)
    check("Give the bounty a title." in txt(page, "#c-err") and not log["appends"], "no title: says so and writes nothing")
    page.click("#c-cancel"); wait(page, 100)
    post(page, "Call the landlord", "About the heater\nAsk for Tuesday", "High Noon")
    a = log["appends"][-1]
    check(a[0] == "Bounty" and a[1] == 2 and a[2][:4] == ["Call the landlord", "About the heater\nAsk for Tuesday", "High Noon", "Jensen"] and abs(a[2][4] - serial(2026, 12, 27, 16, 30)) < 2e-3 and a[2][5:] == ["", ""],
          "posting appends one row A to G: title, description, urgency, Jensen, now, blank F and G (%s)" % (a,))
    check(not visible(page, "#c-form") and "Posted" in txt(page, "#c-msg"), "after posting the form closes and says Posted")
    check(board(page) == [["High Noon", "Call the landlord"]] and txt(page, "#c-tabn") == "1", "the card shows, the tab badge counts 1")
    check("About the heater\nAsk for Tuesday" in page.evaluate("() => document.querySelector('#c-board .c-desc').textContent") and "Posted by Jensen · today" in txt(page, "#c-board"),
          "card shows the description (line breaks kept), who posted it and when")
    page.clock.run_for(60 * 1000); wait(page, 200)
    post(page, "Buy stamps")                                  # Wanted by default
    page.clock.run_for(60 * 1000); wait(page, 200)
    post(page, "Book the dentist", "", "High Noon")
    post(page, "Wash the car", "", "Tumbleweed")
    check(log["appends"][1][2][2] == "Wanted", "a card posted without picking is Wanted")
    order = board(page)
    check(order == [["High Noon", "Call the landlord"], ["High Noon", "Book the dentist"], ["Wanted", "Buy stamps"], ["Tumbleweed", "Wash the car"]],
          "board: most urgent first, the older card first within a level (%s)" % order)
    heads = page.evaluate("() => [...document.querySelectorAll('.c-levelh')].map(h => h.textContent)")
    check(heads == ["High Noon · 2", "Wanted · 1", "Tumbleweed · 1"], "one heading per level that has cards (%s)" % heads)
    check(txt(page, "#c-count") == "4 open bounties", "count line")
    page.screenshot(path=SHOTS + "/chartroom-board-390-light.png", full_page=True)

    # ---------- 4. editing writes only what changed ----------
    n = len(log["updates"])
    card_btn(page, "Buy stamps", "Edit"); wait(page, 100)
    check(txt(page, "#c-formh") == "Edit bounty" and page.input_value("#c-title") == "Buy stamps" and txt(page, "#c-save") == "Save changes", "Edit opens the form filled in")
    page.locator("#c-urg button", has_text="Infamous").click(); page.click("#c-save"); wait(page, 600)
    new = log["updates"][n:]
    check(new == [("'Bounty'!C3", [["Infamous"]])], "changing only the urgency writes only C on that row (%s)" % new)
    check(board(page)[2] == ["Infamous", "Buy stamps"], "the card moved up to Infamous")
    n = len(log["updates"])
    card_btn(page, "Buy stamps", "Edit"); wait(page, 100); page.click("#c-save"); wait(page, 400)
    check(len(log["updates"]) == n and "Nothing changed" in txt(page, "#c-msg"), "saving an edit with no change writes nothing")

    # ---------- 5. collect, undo, put back ----------
    n = len(log["updates"])
    card_btn(page, "Wash the car", "Collect"); wait(page, 600)
    u = log["updates"][n:]
    check(len(u) == 1 and u[0][0] == "'Bounty'!F5:G5" and abs(u[0][1][0][0] - serial(2026, 12, 27, 16, 32)) < 2e-3 and u[0][1][0][1] == "Jensen",
          "Collect writes F (now) and G (Jensen) on that card's row only (%s)" % u)
    check(["Tumbleweed", "Wash the car"] not in board(page) and txt(page, "#c-showdone") == "Collected (1)" and not visible(page, "#c-done"),
          "the card leaves the board; Collected (1) shows, closed")
    check(visible(page, "#c-undo"), "an Undo shows after collecting")
    page.click("#c-undo"); wait(page, 600)
    check(log["updates"][-1] == ("'Bounty'!F5:G5", [["", ""]]) and ["Tumbleweed", "Wash the car"] in board(page) and not visible(page, "#c-showdone"),
          "Undo clears F and G and the card is back")
    card_btn(page, "Wash the car", "Collect"); wait(page, 600)
    page.click("#c-showdone"); wait(page, 100)
    check(done(page) == ["Wash the car"] and "Collected by Jensen · Dec 27" in txt(page, "#c-done") and txt(page, "#c-showdone") == "Hide collected (1)",
          "Collected opens the list: who collected it and when")
    page.screenshot(path=SHOTS + "/chartroom-collected-390-light.png", full_page=True)
    page.locator("#c-done button", has_text="Put back").click(); wait(page, 600)
    check(log["updates"][-1] == ("'Bounty'!F5:G5", [["", ""]]) and ["Tumbleweed", "Wash the car"] in board(page), "Put back clears F and G")
    rows = len(TABS["Bounty"])
    check(rows == 5 and [r[0] for r in TABS["Bounty"][1:]] == ["Call the landlord", "Buy stamps", "Book the dentist", "Wash the car"], "nothing deleted: the 4 cards are still rows 2 to 5")

    # ---------- 6. the other phone changed a card ----------
    TABS["Bounty"][2][5] = serial(2026, 12, 27, 16, 40); TABS["Bounty"][2][6] = "Haley"   # Haley collected Buy stamps (row 3) meanwhile
    n = len(log["updates"])
    card_btn(page, "Buy stamps", "Collect"); wait(page, 600)
    check(len(log["updates"]) == n and "changed on the other phone" in txt(page, "#c-msg"), "a card the other phone changed is not overwritten; says so")
    check(["Infamous", "Buy stamps"] not in board(page) and done(page) == ["Buy stamps"] and "Collected by Haley" in txt(page, "#c-done"), "and the board shows the latest (Haley's collect)")
    TABS["Bounty"][3][1] = "Ask for the 8 am slot"            # an edit from the other phone shows within a minute, with nothing tapped
    page.clock.run_for(65 * 1000); wait(page, 300)
    check("Ask for the 8 am slot" in txt(page, "#c-board"), "the other phone's change shows within a minute")
    check(not page._errs, "no page errors (%s)" % page._errs)

    # ---------- 7. expired sign-in keeps what was typed ----------
    state["expire"] = True
    page.click("#c-new"); page.fill("#c-title", "Pick up the parcel"); page.click("#c-save"); wait(page, 600)
    check(txt(page, "#c-signin") == "Reconnect to Google" and "Tap Reconnect" in txt(page, "#c-msg") and page.input_value("#c-title") == "Pick up the parcel",
          "expired sign-in: Reconnect shows and the typed card is kept")
    state["expire"] = False
    page.click("#c-signin"); wait(page, 600); page.click("#c-save"); wait(page, 600)
    check(log["appends"][-1][2][0] == "Pick up the parcel", "after Reconnect the same card posts")
    page.context.close()

    # ---------- 8. Haley's phone ----------
    state["email"] = "haley.test@example.com"
    page = new_page()
    check(txt(page, "#c-status").startswith("Haley ·"), "Haley's phone: status says Haley")
    post(page, "Sort the mail", "", "Drifter")
    check(log["appends"][-1][2][3] == "Haley", "a card Haley posts says Haley in D")
    check("Posted by Jensen" in txt(page, "#c-board") and "Posted by Haley" in txt(page, "#c-board"), "both people's cards on one board")
    page.context.close()

    # ---------- 9. an account that isn't ours ----------
    state["email"] = "someone@example.com"
    page = new_page()
    check(not visible(page, "#c-main") and "isn't on Settings B25 or B26" in txt(page, "#c-msg") and visible(page, "#c-signin"), "an unknown account: the Chartroom stays closed")
    page.context.close()
    state["email"] = "jensen.test@example.com"

    # ---------- 10. a hand-typed row with an unknown urgency ----------
    TABS["Bounty"].append(["Hand-typed", "", "ASAP", "Jensen", serial(2026, 12, 1)])
    page = new_page()
    check(board(page)[-1] == ["ASAP (not one of the five)", "Hand-typed"], "an urgency typed by hand that isn't one of the five shows last, marked")
    page.context.close()

    # ---------- 11. layout ----------
    for width in (360, 390):
        for theme in ("light", "dark"):
            page = new_page(width=width, theme=theme)
            over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check(over <= 0, "%d px %s: no sideways scroll (%d)" % (width, theme, over))
            small = page.evaluate("() => [...document.querySelectorAll('#c-main button, #c-new')].filter(b => !b.closest('[hidden]')).map(b => b.getBoundingClientRect().height).filter(h => h > 0 && h < 44).length")
            check(small == 0, "%d px %s: every button is at least 44 px tall" % (width, theme))
            navbg = page.evaluate("() => [getComputedStyle(document.querySelector('.lv-part:not(.here)')).backgroundColor, getComputedStyle(document.querySelector('.c-card, .c-bounty') || document.body).backgroundColor]")
            check(navbg[0] == navbg[1], "%d px %s: the icon bar uses the page's own colors (%s)" % (width, theme, navbg))
            page.screenshot(path=SHOTS + "/chartroom-board-%d-%s.png" % (width, theme), full_page=True)
            page.click("#c-new"); page.fill("#c-title", "Example"); wait(page, 100)
            page.screenshot(path=SHOTS + "/chartroom-form-%d-%s.png" % (width, theme), full_page=False)
            page.click("#c-cancel"); page.click(".c-tabs [data-tab=calendar]"); wait(page, 400)
            over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            small = page.evaluate("() => [...document.querySelectorAll('#c-tab-calendar a, #c-main .c-tabs button')].filter(b => !b.closest('[hidden]')).map(b => b.getBoundingClientRect().height).filter(h => h > 0 && h < 44).length")
            check(over <= 0 and small == 0, "%d px %s, Calendar: no sideways scroll, every tap target 44 px or more" % (width, theme))
            page.screenshot(path=SHOTS + "/chartroom-calendar-%d-%s.png" % (width, theme), full_page=True)
            page.click(".c-tabs [data-tab=bounty]")
            page.context.close()
    page = new_page(theme="light", stored="dark")
    bg = page.evaluate("() => getComputedStyle(document.body).backgroundColor")
    check(bg == "rgb(21, 18, 14)", "the Helm's saved dark switch (jv-theme) wins over the phone's light setting (%s)" % bg)
    page.context.close()

    hosts = sorted(h for h in log["hosts"] if h)
    check(set(hosts) <= {"127.0.0.1", "accounts.google.com", "sheets.googleapis.com", "www.googleapis.com"}, "only Google and this site contacted (%s)" % hosts)
    check(all(r[0].startswith("'Bounty'!") for r in log["updates"]) and all(a[0] == "Bounty" for a in log["appends"]), "every write is on the Bounty tab")
    check(not log["other"], "no other calls (no deletes, nothing structural) (%s)" % log["other"])
    check(all(m == "GET" for m, u in log["cal"]), "the calendar is only read, never written")
    b.close()

bad = [w for ok, w in results if not ok]
print("%d checks, %d failed" % (len(results), len(bad)))
sys.exit(1 if bad else 0)
