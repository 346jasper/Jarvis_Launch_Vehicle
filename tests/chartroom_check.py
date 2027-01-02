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
            "jensen.test@example.com", "haley.test@example.com", "", "", "", "", "", "", "", "", "", "", 0.10, 40, 5, 0.5, 20, 0]   # B37 tithe rate, B40 goal, B41 and B42 shares
HEAD = ["Title", "Description", "Urgency", "Posted by", "Posted", "Collected", "Collected by"]
# ---------- made-up money for the Habits tab (P7) ----------
def d(y, m, dd=1): return int(serial(y, m, dd))
CATS = [["WET Design", "Income", "Income", 5000], ["Haley's Job", "Income", "Income", 3000], ["Tithe", "Tithe", "Expense", 800],
        ["Rent", "Reoccurring", "Expense", 2000], ["Utilities", "Reoccurring", "Expense", 100], ["Groceries", "Habits", "Expense", 600],
        ["Restaurants", "Habits", "Expense", 200], ["Productivity", "Habits", "Expense", "-"], ["Auto", "Surprises", "Expense", 300],
        ["Unassigned", "Attention needed", "Expense", 0]]
VENDORS = [["Market", "Groceries"], ["Cafe", "Restaurants"], ["Landlord", "Rent"], ["Power Co", "Utilities"], ["Garage", "Auto"],
           ["Employer A", "WET Design"], ["Employer B", "Haley's Job"]]
GROUPS = [["Income", "#22A04B", 1], ["Reoccurring", "#E6A700", 2], ["Habits", "#EF7A12", 3], ["Surprises", "#DD2B22", 4]]
def lrow(dt, vendor, amt): return [dt, vendor, amt, "Chk", "", "", "", "", "", "", "", "Jensen", "", ""]
LEDGER = []
for (y, m), auto in zip([(2026, 9), (2026, 10), (2026, 11), (2026, 12)], [300, 0, 600, 300]):
    LEDGER += [lrow(d(y, m, 1), "Employer A", 2312.29), lrow(d(y, m, 2), "Employer B", 690.01), lrow(d(y, m, 3), "Landlord", 2000), lrow(d(y, m, 4), "Power Co", 100)]
    if auto: LEDGER.append(lrow(d(y, m, 9), "Garage", auto))
    LEDGER.append(lrow(d(y, m, 10), "Market", 500))
LEDGER += [lrow(d(2027, 1, 5), "Market", 150), lrow(d(2027, 1, 6), "Cafe", 300)]   # January's spending so far (shows once it's January)
MONTHLY = [[d(2026, m, 1)] for m in (9, 10, 11, 12)]
NEST = [["Output", "Value"], ["This month", d(2026, 12, 1)], ["Average monthly expenses", 4000], ["Average monthly net", 2000], ["Invested value", 50000]]
def fresh_tabs(cards=None):
    t = {"Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)], "Bounty": [HEAD] + copy.deepcopy(cards or []),
         "Categories": [["Category", "Group", "Kind", "Monthly budget"]] + copy.deepcopy(CATS), "Vendors": [["Vendor", "Default category", "Notes"]] + copy.deepcopy(VENDORS),
         "Accounts": [["Account", "Used by", "Type"], ["Chk", "J&H", "Checking"]], "Ledger": [["Date"]] + copy.deepcopy(LEDGER),
         "Groups": [["Group", "Color", "Order"]] + copy.deepcopy(GROUPS), "Monthly": [["Month"]] + copy.deepcopy(MONTHLY),
         "Statements": [["Account", "From", "To", "Notes"]], "Budgets": [["Month", "Category", "Budget", "Notes"]], "Crow's Nest": copy.deepcopy(NEST),
         "Wish List": [["Title", "Vendor", "Price", "Need", "Posted by", "Posted", "Got", "Got by"]],
         "Surprises History": [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]],
         "Calendar Categories": [["Category", "Google color", "Notes"], ["Fitness", "Sage", ""], ["Fun", "lavender", ""], ["Oops", "Teal", ""]]}
    return t
SHEET_IDS = {}
TABS = fresh_tabs()
# the sheet's own years for the horizon check: worked out by js/horizon.js at the sheet's overhead
import subprocess
_y = json.loads(subprocess.check_output(["node", "-e", "var H=require('%s/js/horizon.js');var i=H.inputs(%s,[[0.12],[0.04],[0.07]]);var h=H.horizons(i,i.overhead);console.log(JSON.stringify([h.top.years,h.bottom.years]))" % (SITE, json.dumps(NEST))]))
NEST += [["Years to aggressive target", _y[0]], ["Years to conservative target", _y[1]]]
TABS["Crow's Nest"] = copy.deepcopy(NEST)
log = {"updates": [], "appends": [], "other": [], "hosts": set(), "cal": [], "structural": []}
def iso(y, m, d, h=0, mi=0): return datetime(y, m, d, h, mi, tzinfo=LA).isoformat()
CAL = [
    {"id": "e1", "summary": "Dentist", "start": {"dateTime": iso(2026, 12, 28, 9)}, "end": {"dateTime": iso(2026, 12, 28, 10, 30)}, "htmlLink": "https://www.google.com/calendar/event?eid=e1", "location": "Main St"},
    {"id": "e2", "summary": "Trip to the coast", "start": {"date": "2026-12-30"}, "end": {"date": "2027-01-02"}, "htmlLink": "https://www.google.com/calendar/event?eid=e2"},
    {"id": "e3", "summary": "Haley: Night", "start": {"dateTime": iso(2026, 12, 29, 19)}, "end": {"dateTime": iso(2026, 12, 30, 7, 30)}, "extendedProperties": {"private": {"lvShift": "1"}}, "htmlLink": "https://www.google.com/calendar/event?eid=e3"},
    {"id": "e4", "summary": "Baby shower", "start": {"dateTime": iso(2027, 2, 13, 14)}, "end": {"dateTime": iso(2027, 2, 13, 17)}, "htmlLink": "https://www.google.com/calendar/event?eid=e4"},
    {"id": "e5", "summary": "Cancelled lunch", "status": "cancelled", "start": {"dateTime": iso(2026, 12, 28, 12)}},
    # event codes (Jan 1 2027): WHO-Name-BEANS; Brunch is earlier this week (fetched from Monday, not shown, counted)
    {"id": "e6", "summary": "HJ-Swim-2", "colorId": "2", "start": {"dateTime": iso(2027, 1, 4, 7)}, "end": {"dateTime": iso(2027, 1, 4, 8)}, "htmlLink": "https://www.google.com/calendar/event?eid=e6"},
    {"id": "e7", "summary": "J-Game night", "colorId": "1", "start": {"dateTime": iso(2027, 1, 4, 20)}, "end": {"dateTime": iso(2027, 1, 4, 22)}, "htmlLink": "https://www.google.com/calendar/event?eid=e7"},
    {"id": "e8", "summary": "H-Call the vet", "start": {"date": "2027-01-05"}, "end": {"date": "2027-01-06"}, "extendedProperties": {"private": {"lvKind": "reminder"}}, "htmlLink": "https://www.google.com/calendar/event?eid=e8"},
    {"id": "e9", "summary": "HJ-Poker-3", "organizer": {"email": "friend@example.com", "self": False}, "start": {"dateTime": iso(2027, 1, 6, 19)}, "end": {"dateTime": iso(2027, 1, 6, 22)}, "htmlLink": "https://www.google.com/calendar/event?eid=e9"},
    {"id": "e10", "summary": "H-Brunch-3", "colorId": "7", "start": {"dateTime": iso(2026, 12, 22, 10)}, "end": {"dateTime": iso(2026, 12, 22, 11)}},
    {"id": "e12", "summary": "HJ-Piano-1", "recurringEventId": "s1", "originalStartTime": {"dateTime": iso(2027, 1, 7, 18)}, "start": {"dateTime": iso(2027, 1, 7, 18)}, "end": {"dateTime": iso(2027, 1, 7, 19)}, "htmlLink": "https://www.google.com/calendar/event?eid=e12"},
    {"id": "e13", "summary": "Yoga", "extendedProperties": {"private": {"lvWho": "H", "lvBeans": "1", "lvKind": "event"}}, "start": {"dateTime": iso(2027, 1, 8, 9)}, "end": {"dateTime": iso(2027, 1, 8, 10)}, "htmlLink": "https://www.google.com/calendar/event?eid=e13"},
    {"id": "e14", "summary": "Wedding", "start": {"date": "2027-06-12"}, "end": {"date": "2027-06-13"}, "htmlLink": "https://www.google.com/calendar/event?eid=e14"},
    {"id": "e11", "summary": "Car service", "colorId": "8", "start": {"dateTime": iso(2027, 1, 5, 14)}, "end": {"dateTime": iso(2027, 1, 5, 15)}, "htmlLink": "https://www.google.com/calendar/event?eid=e11"},
]
cal_state = {"status": 200}
# the series e12 belongs to (read by the card) and what the card writes (method, event id, body)
MASTERS = {"s1": {"id": "s1", "summary": "HJ-Piano-1", "start": {"dateTime": iso(2026, 12, 31, 18), "timeZone": "America/Los_Angeles"}, "end": {"dateTime": iso(2026, 12, 31, 19), "timeZone": "America/Los_Angeles"}, "recurrence": ["RRULE:FREQ=WEEKLY"], "colorId": "9"}}
log_calw = []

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
        path = urllib.parse.urlparse(u).path; m = re.match(r"^/calendar/v3/calendars/([^/]+)/events(?:/([^/]+))?$", path)
        if not m: return route.fulfill(status=400, headers=cors, body="{}")
        eid = urllib.parse.unquote(m.group(2)) if m.group(2) else None
        if request.method != "GET" or eid:
            body = json.loads(request.post_data) if request.post_data else None
            if request.method != "GET": log_calw.append((request.method, eid, body, urllib.parse.unquote(m.group(1))))
            if request.method == "GET":
                e = MASTERS.get(eid) or next((x for x in CAL if x["id"] == eid), None)
                return ok(e) if e else route.fulfill(status=404, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Not Found"}}))
            if request.method == "POST": return ok(dict(body, id="new%d" % len(log_calw)))
            if request.method == "PATCH": return ok(dict(body or {}, id=eid))
            if request.method == "DELETE": return route.fulfill(status=204, headers=cors, body="")
            return route.fulfill(status=400, headers=cors, body="{}")
        if cal_state["status"] != 200: return route.fulfill(status=cal_state["status"], headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Not Found"}}))
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if "pageToken" not in q: return ok({"items": CAL[:2], "nextPageToken": "p2"})
        return ok({"items": CAL[2:]})
    if "sheets.googleapis.com" in u:
        if state["expire"]: return route.fulfill(status=401, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Request had invalid authentication credentials."}}))
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if request.method == "GET" and re.search(r"/spreadsheets/[^/]+$", path):   # sheetGrid: tab ids and heights
            for i, name in enumerate(TABS):
                SHEET_IDS.setdefault(name, 9000 + i)
            return ok({"sheets": [{"properties": {"sheetId": SHEET_IDS[n], "title": n, "gridProperties": {"rowCount": 1000}}} for n in TABS]})
        if path.endswith("/values:batchGet"):
            if any(parse(r)[0] not in TABS for r in q["ranges"]): return route.fulfill(status=400, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Unable to parse range"}}))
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
        if re.search(r"/spreadsheets/[^/]+:batchUpdate$", path):   # structural (the Budgets save, as The Tally's)
            names = {v: k for k, v in SHEET_IDS.items()}
            for rq in body["requests"]:
                if "updateCells" not in rq: log["other"].append("structural " + json.dumps(rq)[:80]); continue
                st = rq["updateCells"]["start"]; tab = names[st["sheetId"]]
                for j, c in enumerate(rq["updateCells"]["rows"][0]["values"]):
                    uv = c["userEnteredValue"]; setcell(tab, st["rowIndex"] + 1, st["columnIndex"] + 1 + j, uv.get("numberValue", uv.get("stringValue")))
                log["structural"].append((tab, st["rowIndex"] + 1, st["columnIndex"], rq["updateCells"]["rows"][0]["values"][0]["userEnteredValue"]))
            return ok({"replies": []})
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
    def new_page(width=390, theme=None, signed=True, stored=None, tab="bounty", now=None):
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
        page.clock.install(time=now or NOW)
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
    check(tmin["timeMin"] == ["2026-12-21T08:00:00.000Z"] and tmin["timeMax"] == ["2027-12-28T08:00:00.000Z"], "window: read from this week's Monday (for its beans) to 12 months on (%s to %s)" % (tmin["timeMin"], tmin["timeMax"]))
    check("colorId" in tmin["fields"][0] and "organizer" in tmin["fields"][0] and "recurringEventId" in tmin["fields"][0], "asks for each event's color, organizer and series")
    weeks = page.evaluate("() => [...document.querySelectorAll('#c-agenda .c-week')].map(w => [w.querySelector('.c-weekh span').textContent, [...w.querySelectorAll('.c-day')].map(d => [d.querySelector('.c-dayh').textContent, [...d.querySelectorAll('.c-ev')].map(e => [e.querySelector('.c-evt').textContent, e.querySelector('.c-evn').firstChild.textContent, e.className, e.getAttribute('href')])]), !!w.querySelector('.c-free')])")
    check(weeks[0][0] == "Week of Dec 21" and weeks[0][1] == [] and weeks[0][2], "this week (from Monday Dec 21): nothing on the calendar, said so")
    w1 = weeks[1]
    check(w1[0] == "Week of Dec 28" and [d[0] for d in w1[1]] == ["Tomorrow · Mon, Dec 28", "Tue, Dec 29", "Wed, Dec 30", "Thu, Dec 31", "Fri, Jan 1"], "next week's days with events (%s)" % [d[0] for d in w1[1]])
    check(w1[1][0][1] == [["9 am – 10:30 am", "Dentist", "c-ev", None]], "an event: time, title; ours open the card, not Google (Jan 1 2027)")
    check("Main St" in txt(page, "#c-agenda"), "its location shows")
    check(w1[1][1][1] == [["from 7 pm", "Haley: Night", "c-ev shift", "https://www.google.com/calendar/event?eid=e3"]] and w1[1][2][1][1][:3] == ["until 7:30 am", "Haley: Night", "c-ev shift cont"],
          "Haley's shift is marked as a shift and shows on both days of the night")
    check(w1[1][2][1][0][:2] == ["All day · until Jan 1", "Trip to the coast"] and w1[1][4][1][0][:2] == ["All day · last day", "Trip to the coast"], "a 3-day trip shows each day, all day first")
    check("Cancelled lunch" not in txt(page, "#c-agenda"), "a cancelled event isn't shown")
    feb = [w for w in weeks if w[0] == "Week of Feb 8"]
    check(feb and feb[0][1][0][0] == "Sat, Feb 13" and feb[0][1][0][1][0][1] == "Baby shower", "an event 7 weeks out shows")
    check([w[0] for w in weeks] == ["Week of Dec 21", "Week of Dec 28", "Week of Jan 4", "Week of Feb 8", "Week of Jun 7"] and weeks[-1][1][0][0] == "Sat, Jun 12",
          "12 months: June's event shows; weeks with events each get their own heading (%s)" % [w[0] for w in weeks])
    gaps = page.evaluate("() => [...document.querySelectorAll('#c-agenda .c-gap')].map(g => g.textContent)")
    check(gaps == ["Jan 11 to Feb 7: nothing on the calendar", "Feb 15 to Jun 6: nothing on the calendar", "Jun 14 to Jan 2: nothing on the calendar"], "runs of empty weeks are one line each (%s)" % gaps)
    check(page.evaluate("() => [...document.querySelectorAll('#c-agenda a.c-ev')].every(a => a.target === '_blank')") and page.evaluate("() => [...document.querySelectorAll('#c-agenda a.c-ev')].map(a => a.querySelector('.c-evn').firstChild.textContent)").count("Poker") == 1,
          "invites and shifts open Google Calendar in a new tab")
    # event codes (Jan 1 2027)
    wb = page.evaluate("() => Object.fromEntries([...document.querySelectorAll('#c-agenda .c-week')].map(w => [w.querySelector('.c-weekh span').textContent, w.querySelector('.c-beans').textContent]))")
    check(wb["Week of Dec 21"] == "3 beans" and wb["Week of Dec 28"] == "0 beans" and wb["Week of Jan 4"] == "7 beans",
          "week headings: beans for each person (Swim HJ-2 = 4, Piano HJ-1 = 2, Yoga tagged H 1 = 1; not scored, reminders, invites and nobody's events 0); this week counts Tuesday's Brunch, before today (%s)" % wb)
    jan = page.evaluate("""() => { var w = [...document.querySelectorAll('#c-agenda .c-week')].find(w => w.querySelector('.c-weekh span').textContent === 'Week of Jan 4');
      return [...w.querySelectorAll('.c-ev, .c-rem')].map(e => ({ cls: e.className, name: e.querySelector('.c-evn').firstChild.textContent, who: [...e.querySelectorAll('.c-who i')].map(i => i.textContent).join(''),
        meta: (e.querySelector('.c-evl') || {}).textContent || '', bn: (e.querySelector('.c-bn') || {}).textContent || '', left: getComputedStyle(e).borderLeftColor, label: e.getAttribute('aria-label') })); }""")
    by = dict((x["name"], x) for x in jan)
    sw = by.get("Swim", {})
    check(sw.get("who") == "JH" and sw.get("bn") == "2" and sw.get("meta", "").startswith("Fitness") and sw.get("left") == "rgb(51, 182, 121)" and "HJ-" not in txt(page, "#c-agenda"),
          "HJ-Swim-2 shows as Swim with J and H badges, 2 beans, its Sage color named Fitness; the code is hidden (%s)" % sw)
    check("both of us" in sw.get("label", "") and "2 beans each" in sw.get("label", ""), "read aloud: both of us, 2 beans each (%s)" % sw.get("label"))
    check(by.get("Game night", {}).get("bn") == "not scored" and by["Game night"]["who"] == "J" and by["Game night"]["meta"].startswith("Fun"), "J-Game night: Jensen's, not scored; Lavender named Fun (case doesn't matter)")
    rem = by.get("Call the vet", {})
    check(rem.get("cls") == "c-rem" and rem.get("who") == "H" and jan.index(rem) == 2, "a reminder is a note at the top of its day, with its badge (%s)" % [x["name"] for x in jan])
    pk = by.get("Poker", {})
    check("invite" in pk.get("meta", "") and pk.get("bn") == "" and pk.get("who") == "JH", "an invite from another calendar is marked and never scored")
    check('row 4: "Teal" isn\'t one of Google\'s 11 event colors' in txt(page, ".c-catnote"), "a category row with an unknown color is pointed out (%s)" % txt(page, ".c-catnote"))
    yg = by.get("Yoga", {})
    check(yg.get("who") == "H" and yg.get("bn") == "1", "an event with hidden tags (lvWho H, lvBeans 1) and a plain title: Haley's, 1 bean (%s)" % yg)
    cs = by.get("Car service", {})
    check(cs.get("who") == "" and cs.get("bn") == "" and cs.get("meta") == "" and cs.get("left") == "rgb(97, 97, 97)", "no code: nobody's, no beans; a color with no category name shows just the color (%s)" % cs)

    # ---------- the event card (Jan 1 2027) ----------
    def calw_since(n): return log_calw[n:]
    def card_open(name):
        page.evaluate("(n) => [...document.querySelectorAll('#c-agenda button.c-ev, #c-agenda button.c-rem')].find(b => b.querySelector('.c-evn').firstChild.textContent === n).click()", name); wait(page, 300)
    def pick(box, v): page.click("#%s [data-v='%s']" % (box, v)); wait(page, 50)
    def body(i=-1): return log_calw[i][2]
    reads0 = sum(1 for mm, uu in log["cal"] if mm == "GET")
    card_open("Dentist")
    check(visible(page, "#e-form") and page.input_value("#e-name") == "Dentist" and page.get_attribute("#e-who [data-v='']", "aria-checked") == "true" and not visible(page, "#e-beansrow") and txt(page, "#e-formh") == "Edit event",
          "tap Dentist: the card opens with its name, nobody's, no beans row")
    pick("e-who", "HJ"); page.click("#e-bplus"); page.click("#e-bplus"); page.click("#e-cats [data-c='2']"); wait(page, 50)
    check(txt(page, "#e-prev") == "On Google Calendar: Dentist · Sage (LV only: both, 2 beans)" and txt(page, "#e-beans") == "2", "Both, 2 beans, Fitness: Google gets the plain name, who and beans stay in LV (%s)" % txt(page, "#e-prev"))
    n = len(log_calw); page.click("#e-save"); wait(page, 500)
    w = calw_since(n)
    check(len(w) == 1 and w[0][0] == "PATCH" and w[0][1] == "e1" and w[0][3] == "cal@example.com" and body()["summary"] == "Dentist" and body()["colorId"] == "2" and body()["extendedProperties"] == {"private": {"lvKind": "event", "lvWho": "HJ", "lvBeans": "2"}}
          and body()["start"]["dateTime"] == "2026-12-28T09:00:00" and body()["end"]["dateTime"] == "2026-12-28T10:30:00" and body()["start"]["timeZone"] == "America/Los_Angeles",
          "Save: one change to that event on the B11 calendar, title Dentist, hidden tags both and 2, Sage, times kept (%s)" % w)
    check(not visible(page, "#e-form") and "Saved Dentist." in txt(page, "#c-msgtext") and sum(1 for mm, uu in log["cal"] if mm == "GET") > reads0, "the card closes, says so, and the calendar is read again")
    page.click("#e-new"); wait(page, 100)
    check(visible(page, "#e-form") and txt(page, "#e-formh") == "New event" and page.get_attribute("#e-who [data-v='J']", "aria-checked") == "true" and page.input_value("#e-sdate") == "2026-12-27" and page.input_value("#e-stime") == "17:00" and page.input_value("#e-etime") == "18:00",
          "+ Add: a new card for the one signed in (Jensen), today at the next hour (%s %s)" % (page.input_value("#e-sdate"), page.input_value("#e-stime")))
    n = len(log_calw); page.click("#e-save"); wait(page, 100)
    check(txt(page, "#e-err") == "Say what it is." and len(log_calw) == n, "saving with no name says so and writes nothing")
    page.fill("#e-name", "HJ-Swim"); page.click("#e-save"); wait(page, 100)
    check("Leave the J / H code off" in txt(page, "#e-err") and len(log_calw) == n, "a code typed into the name is refused: pick who instead")
    page.fill("#e-name", "Swim laps"); page.check("#e-allday"); page.select_option("#e-repeat", "weekly"); wait(page, 50)
    check(not visible(page, "#e-stime"), "All day hides the times")
    page.click("#e-save"); wait(page, 500)
    w = calw_since(n)
    check(len(w) == 1 and w[0][0] == "POST" and w[0][1] is None and body()["summary"] == "Swim laps" and body()["extendedProperties"]["private"]["lvWho"] == "J" and body()["extendedProperties"]["private"]["lvBeans"] == "" and body()["start"]["date"] == "2026-12-27" and body()["end"]["date"] == "2026-12-28" and body()["recurrence"] == ["RRULE:FREQ=WEEKLY"] and body()["colorId"] is None,
          "Add: Swim laps, tagged Jensen, not scored, all day today, weekly (%s)" % w)
    page.click("#e-new"); wait(page, 100); pick("e-kind", "reminder"); pick("e-who", "H"); page.fill("#e-name", "Call the vet"); page.fill("#e-sdate", "2027-01-08"); wait(page, 50)
    check(not visible(page, "#e-beansrow") and not visible(page, "#e-endrow") and not visible(page, "#e-reprow") and txt(page, "#e-prev") == "On Google Calendar: Call the vet · reminder (LV only: Haley)", "a Reminder: one day, no beans, no repeat")
    n = len(log_calw); page.click("#e-save"); wait(page, 500)
    check(len(calw_since(n)) == 1 and body()["start"]["date"] == "2027-01-08" and body()["end"]["date"] == "2027-01-09" and body()["extendedProperties"]["private"] == {"lvKind": "reminder", "lvWho": "H", "lvBeans": ""} and body()["summary"] == "Call the vet",
          "Add a reminder: all day Jan 8, hidden tag reminder (%s)" % calw_since(n))
    card_open("Car service"); page.click("#e-del"); wait(page, 50)
    check(visible(page, "#e-scope") and txt(page, "#e-scopeq") == "Delete Car service? You can undo it for a few seconds." and not visible(page, "#e-btns"), "Delete asks first")
    page.click("#e-scopeback"); wait(page, 50)
    check(not visible(page, "#e-scope") and visible(page, "#e-btns"), "Back: nothing deleted")
    page.click("#e-del"); n = len(log_calw); page.click("#e-scope [data-scope='all']"); wait(page, 500)
    w = calw_since(n)
    check([x[:2] for x in w] == [("DELETE", "e11")] and visible(page, "#c-undo") and "Deleted Car service." in txt(page, "#c-msgtext"), "Delete: the event goes, with Undo (%s)" % w)
    n = len(log_calw); page.click("#c-undo"); wait(page, 500)
    w = calw_since(n)
    check(len(w) == 1 and w[0][0] == "POST" and w[0][2]["summary"] == "Car service" and w[0][2]["colorId"] == "8" and "id" not in w[0][2], "Undo writes it back from the copy read before deleting (%s)" % w)
    card_open("Piano"); wait(page, 300)
    check(page.input_value("#e-repeat") == "weekly", "a day of a series: the card reads the series, Repeat shows Weekly")
    page.click("#e-bplus"); n = len(log_calw); page.click("#e-save"); wait(page, 100)
    check(visible(page, "#e-scope") and len(log_calw) == n and [b.get_attribute("data-scope") for b in page.query_selector_all("#e-scope [data-scope]") if b.is_visible()] == ["this", "following", "all"],
          "saving a day of a series asks: just this one, this and following, all of them")
    page.click("#e-scope [data-scope='following']"); wait(page, 600)
    w = calw_since(n)
    check(len(w) == 2 and w[0][:2] == ("PATCH", "s1") and w[0][2] == {"recurrence": ["RRULE:FREQ=WEEKLY;UNTIL=20270108T015959Z"]} and w[1][0] == "POST" and w[1][2]["summary"] == "Piano" and w[1][2]["extendedProperties"]["private"]["lvBeans"] == "2" and w[1][2]["recurrence"] == ["RRULE:FREQ=WEEKLY"] and w[1][2]["start"]["dateTime"] == "2027-01-07T18:00:00",
          "This and following: the series ends the day before, a new one starts here with 2 beans (%s)" % w)
    card_open("Piano"); wait(page, 300); page.fill("#e-name", "Piano recital"); n = len(log_calw); page.click("#e-save"); wait(page, 100); page.click("#e-scope [data-scope='this']"); wait(page, 500)
    w = calw_since(n)
    check(len(w) == 1 and w[0][:2] == ("PATCH", "e12") and w[0][2]["summary"] == "Piano recital" and w[0][2]["extendedProperties"]["private"]["lvWho"] == "HJ" and w[0][2]["extendedProperties"]["private"]["lvBeans"] == "1" and "recurrence" not in w[0][2], "Just this one: only that day changes (%s)" % w)
    card_open("Piano"); wait(page, 300); page.fill("#e-stime", "18:30"); page.fill("#e-etime", "19:30"); n = len(log_calw); page.click("#e-save"); wait(page, 100); page.click("#e-scope [data-scope='all']"); wait(page, 500)
    w = calw_since(n)
    check(len(w) == 1 and w[0][:2] == ("PATCH", "s1") and w[0][2]["start"]["dateTime"] == "2026-12-31T18:30:00" and w[0][2]["end"]["dateTime"] == "2026-12-31T19:30:00" and w[0][2]["recurrence"] == ["RRULE:FREQ=WEEKLY"],
          "All of them: the series moves half an hour, from its first day (%s)" % w)
    card_open("Piano"); wait(page, 300); page.select_option("#e-repeat", "2weeks"); page.click("#e-save"); wait(page, 100)
    check(not page.is_visible("#e-scope [data-scope='this']"), "changing the repeat can't be 'just this one'")
    page.click("#e-scopeback"); page.click("#e-del"); wait(page, 50)
    check(txt(page, "#e-scopeq") == "This event repeats. Delete…", "deleting a day of a series asks which")
    n = len(log_calw); page.click("#e-scope [data-scope='this']"); wait(page, 500)
    w = calw_since(n)
    check([x[:2] for x in w] == [("DELETE", "e12")] and visible(page, "#c-undo"), "delete just this one: that day goes")
    n = len(log_calw); page.click("#c-undo"); wait(page, 500)
    check([x[:2] for x in calw_since(n)] == [("PATCH", "e12")] and calw_since(n)[0][2] == {"status": "confirmed"}, "Undo restores that day in place")
    card_open("Piano"); wait(page, 300); page.click("#e-del"); n = len(log_calw); page.click("#e-scope [data-scope='following']"); wait(page, 500)
    w = calw_since(n)
    check([x[:2] for x in w] == [("PATCH", "s1")] and w[0][2] == {"recurrence": ["RRULE:FREQ=WEEKLY;UNTIL=20270108T015959Z"]}, "delete this and following: the series ends the day before")
    n = len(log_calw); page.click("#c-undo"); wait(page, 500)
    check([x[:2] for x in calw_since(n)] == [("PATCH", "s1")] and calw_since(n)[0][2] == {"recurrence": ["RRULE:FREQ=WEEKLY"]}, "Undo gives the series its old rule back")
    check(page.evaluate("() => !document.querySelector('#c-agenda button.c-ev .c-tag')") , "invites never get the card")
    page.screenshot(path=SHOTS + "/chartroom-calendar-codes-390-light.png", full_page=True)
    card_open("Swim"); wait(page, 200); page.screenshot(path=SHOTS + "/chartroom-event-card-390-light.png", full_page=True); page.click("#e-cancel")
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
    check(tabs == [["Calendar", "false"], ["Bounty", "true"], ["Wish list", "false"], ["Habits", "false"]], "four tabs in order Calendar, Bounty, Wish list, Habits (%s)" % tabs)
    navs = page.evaluate("() => [...document.querySelectorAll('nav.lv-parts .lv-part')].map(e => [e.tagName, e.textContent, e.classList.contains('here'), e.getAttribute('href')])")
    check(navs == [["A", "Crow's Nest", False, "crows-nest.html"], ["A", "Helm", False, "./"], ["BUTTON", "Chartroom", True, None], ["A", "Purser", False, "purser.html"], ["A", "Galley", False, "galley.html"]],
          "icon bar: Chartroom marked here, the other four are links (%s)" % navs)
    check("No open bounties" in txt(page, "#c-board") and not visible(page, "#c-tabn") and not visible(page, "#c-showdone"), "empty board: a friendly line, no count badge, no Collected button")
    check(txt(page, "#c-status").startswith("Jensen · updated"), "status line: Jensen and when the board was read (%s)" % txt(page, "#c-status"))
    page.click(".c-tabs [data-tab=calendar]"); wait(page, 200)
    gcal = page.evaluate("() => { var a = document.getElementById('c-gcal'); return [a.textContent, a.getAttribute('href'), a.getAttribute('target')]; }")
    check(visible(page, "#c-gcal") and gcal == ["Open Google Calendar", "https://calendar.google.com/calendar/r", "_blank"], "Calendar tab: Open Google Calendar, in a new tab (%s)" % gcal)
    page.click(".c-tabs [data-tab=habits]"); wait(page, 300)
    check(visible(page, "#h-month") and not visible(page, "#c-tab-bounty"), "the Habits tab opens")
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

    # ---------- 10b. Habits (P7) before January: a preview of January ----------
    TABS = fresh_tabs(); TABS["Crow's Nest"] = copy.deepcopy(NEST); globals()["TABS"] = TABS
    page = new_page(tab="habits")
    hd = page.evaluate("() => window.__chartroom.habits()")
    check(hd and hd["ym"] == "2027-01", "Habits plans January 2027 before Jan 1 (%s)" % (hd and hd["ym"]))
    pl = hd["plan"]
    check(pl["income"] == 800000 and pl["checks"] == {"WET Design": 4, "Haley's Job": 4} and "(Jensen's last 4 checks, Haley's last 4 checks)" in txt(page, "#h-goalnote"), "paychecks: each job's last checks over a year's pay days, $8,000 (%s over %s)" % (pl["income"], pl["checks"]))
    check(pl["reoccurring"] == 210000 and pl["surprises"] == 30000 and pl["months"] == 3, "Reoccurring $2,100 and Surprises $300: averages of the 3 finished months (%s, %s, %s)" % (pl["reoccurring"], pl["surprises"], pl["months"]))
    check(pl["habits"] == 80000 and pl["allowed"] == 160000 and pl["left"] == 80000 and pl["meets"], "goal 50%: $4,000 − $2,400 = $1,600 allowed, $800 budgeted, $800 to spare")
    check(txt(page, "#h-month") == "January 2027" and txt(page, "#h-monthnote") == "The plan for next month", "header: January 2027, the plan for next month")
    check(txt(page, "#h-goal") == "50%" and "$8,000" in txt(page, "#h-goalnote") and "$4,000" in txt(page, "#h-goalnote"), "goal card: 50% of $8,000 = $4,000")
    check(txt(page, ".h-goal + p") and "The 50% includes our 10% tithe, so 40% is left to invest" in txt(page, "#h-goalnote"), "and it says the tithe is part of the savings rate (%r)" % txt(page, "#h-goalnote"))
    rows = page.evaluate("() => [...document.querySelectorAll('#h-rows > span')].map(s => s.textContent)")
    check(rows == ["Spending limit", "$4,000", "Reoccurring · avg 3 mo", "−$2,100", "Surprises · avg 3 mo", "−$300", "Most Habits allowed", "$1,600", "Habits budgets", "$800"], "the math rows (%s)" % rows)
    check("Under the limit by $800 a month" in txt(page, "#h-gap") and "under" in page.get_attribute("#h-gap", "class"), "under the goal: says so, by how much")
    segs = page.evaluate("() => [...document.querySelectorAll('#h-bar .h-seg')].map(s => getComputedStyle(s).backgroundColor)")
    check(segs == ["rgb(230, 167, 0)", "rgb(221, 43, 34)", "rgb(239, 122, 18)"], "simple bar in each group's Groups color: Reoccurring, Surprises, Habits (%s)" % segs)
    page.click(".h-mode [data-mode=detailed]"); wait(page, 100)
    check(page.is_hidden("#h-bar") and page.is_visible("#h-blocks") and page.is_visible("#h-legend"), "Detailed: the block chart and its legend take the bar's place")
    blk = page.evaluate("""() => { var b = document.getElementById('h-blocks').getBoundingClientRect();
      return [...document.querySelectorAll('#h-blocks .h-blk')].map(e => { var r = e.getBoundingClientRect();
        return { l: e.getAttribute('aria-label'), x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height, c: getComputedStyle(e).backgroundColor, t: e.textContent, room: e.classList.contains('room'), W: b.width, H: b.height }; }); }""")
    labels = sorted(b["l"] for b in blk)
    check(labels == sorted(["Rent $2,000 · Reoccurring", "Utilities $100 · Reoccurring", "Auto $300 · Surprises", "Groceries $600 · Habits", "Restaurants $200 · Habits", "Room left $4,800"]),
          "a block per category with a budget, plus Room left = $8,000 − $3,200 (%s)" % labels)
    by = dict((b["l"].split(" ")[0], b) for b in blk)
    W, H = blk[0]["W"], blk[0]["H"]
    area = lambda b: b["w"] * b["h"]
    check(abs(sum(area(b) for b in blk) - W * H) < W * H * 0.002, "the blocks fill the chart exactly (%s of %s)" % (sum(area(b) for b in blk), W * H))
    check(abs(area(by["Rent"]) / (W * H) - 0.25) < 0.005 and abs(area(by["Room"]) / (W * H) - 0.6) < 0.005, "a block's size is its share of the paychecks (Rent 25%, Room left 60%)")
    rm = by["Room"]
    check(abs(rm["y"]) < 1 and abs(rm["h"] - H) < 1 and abs(rm["x"] + rm["w"] - W) < 1 and abs(rm["w"] / W - 0.6) < 0.005, "Room left is a full-height strip down the right, 60%% wide (%s)" % rm)
    gl = page.evaluate("() => { var b = document.getElementById('h-blocks').getBoundingClientRect(), g = document.querySelector('#h-blocks .h-goalline'); if (!g) return null; var r = g.getBoundingClientRect(); return [(r.left + r.width / 2 - b.left) / b.width, g.textContent]; }")
    check(gl and abs(gl[0] - 0.5) < 0.01 and gl[1] == "Save 50%", "the dashed goal line crosses at goal / paychecks: $4,000 of $8,000, inside Room left since we're under (%s)" % gl)
    def together(names):
        bs = [by[n] for n in names]; x0 = min(b["x"] for b in bs); y0 = min(b["y"] for b in bs); x1 = max(b["x"] + b["w"] for b in bs); y1 = max(b["y"] + b["h"] for b in bs)
        return abs((x1 - x0) * (y1 - y0) - sum(area(b) for b in bs)) < 2
    check(together(["Rent", "Utilities"]) and together(["Groceries", "Restaurants"]), "each group's blocks sit together as one rectangle")
    check(by["Rent"]["c"] == "rgb(230, 167, 0)" and by["Utilities"]["c"] != by["Rent"]["c"] and by["Groceries"]["c"] == "rgb(239, 122, 18)" and by["Restaurants"]["c"] != by["Groceries"]["c"] and by["Auto"]["c"] == "rgb(221, 43, 34)",
          "blocks are darker shades of their group's color, the biggest in the group's own (%s)" % [(n, by[n]["c"]) for n in by])
    check(by["Rent"]["t"] == "Rent$2,000" and by["Room"]["room"] and by["Room"]["t"].startswith("Room left"), "big blocks show their name and amount; Room left is the striped block (%s, %s)" % (by["Rent"]["t"], by["Room"]["t"]))
    check("Reoccurring $2,100" in txt(page, "#h-legend") and "Habits $800" in txt(page, "#h-legend") and "Room left $4,800" in txt(page, "#h-legend"), "the legend carries the group totals (%s)" % txt(page, "#h-legend"))
    page.click("#h-blocks .h-blk[aria-label^='Utilities']"); wait(page, 50)
    check(txt(page, "#h-blocksnote") == "Utilities $100 · Reoccurring" and page.evaluate("() => document.querySelector(\"#h-blocks .h-blk[aria-label^='Utilities']\").classList.contains('on')"), "tap a block: its name and amount show under the chart")
    page.click("#h-blocks .h-blk[aria-label^='Utilities']"); wait(page, 50)
    check(txt(page, "#h-blocksnote") == "" and not page.query_selector("#h-blocks .h-blk.on"), "tap it again: cleared")
    rows = page.evaluate("() => [...document.querySelectorAll('#h-rows > span')].map(s => s.textContent)")
    check(rows == ["Spending limit", "$4,000", "Reoccurring · avg 3 mo", "−$2,100", "Surprises · avg 3 mo", "−$300", "Most Habits allowed", "$1,600", "Habits budgets", "$800"], "the rows stay as in Simple (%s)" % rows)
    page.screenshot(path=SHOTS + "/chartroom-habits-detailed-390-light.png", full_page=True)
    page.reload(); wait(page, 900)
    check(page.get_attribute(".h-mode [data-mode=detailed]", "aria-pressed") == "true" and len(page.query_selector_all("#h-blocks .h-blk")) == 6, "the phone remembers Detailed")
    page.click(".h-mode [data-mode=simple]"); wait(page, 100)
    check(len(page.query_selector_all("#h-bar .h-seg")) == 3 and page.is_visible("#h-bar") and page.is_hidden("#h-blocks") and page.is_hidden("#h-legend"), "back to Simple: the bar, three segments, no blocks")
    ring = page.evaluate("() => { var c = document.querySelectorAll('#h-tiles .h-tile svg circle')[1]; return c ? c.getAttribute('stroke') : null; }")
    check(ring in ("#ef7a12", "#EF7A12"), "the rings use the Habits group's color, as on the Cover (%s)" % ring)
    tl = page.evaluate("() => [...document.querySelectorAll('#h-tiles .h-tile')].map(t => [t.querySelector('.h-tn').textContent, t.querySelector('.h-tm').textContent, t.querySelector('text').textContent, t.querySelectorAll('button').length])")
    check(tl == [["Groceries", "$500 of $600", "83%", 0], ["Restaurants", "$0 of $200", "0%", 0], ["Productivity", "$0 of $0", "–", 0]] and txt(page, "#h-catsh") == "Habits · December so far" and not visible(page, "#h-savebar"),
          "before Jan 1 the rings show December's spending, with nothing to change (%s)" % tl)
    port = page.evaluate("() => [...document.querySelectorAll('#h-port .h-half')].map(h => h.textContent)")
    check(len(port) == 2 and "years" in port[0] and "12% growth covers overhead" in port[0] and "4% rule covers overhead" in port[1], "porthole: both horizons (%s)" % port)
    check("$3,200" in txt(page, "#h-portnote") and "$4,000" in txt(page, "#h-portnote") and "Horizon check" not in txt(page, "#h-portnote"), "porthole overhead $3,200 (Reoccurring + Surprises + Habits) against $4,000 now; the sheet agrees")
    exp = json.loads(subprocess.check_output(["node", "-e", "var H=require('%s/js/horizon.js');var i=H.inputs(%s,[[0.12],[0.04],[0.07]]);var h=H.horizons(i,3200);console.log(JSON.stringify([h.top.label,h.bottom.label]))" % (SITE, json.dumps(NEST))]))
    check(exp[0] in port[0] and exp[1] in port[1], "porthole dates match LVHorizon at $3,200 (%s)" % exp)
    page.screenshot(path=SHOTS + "/chartroom-habits-390-light.png", full_page=True)
    # the goal: 5% a tap, stepped from a fresh read
    n = len(log["updates"])
    page.click("#h-plus"); wait(page, 600)
    check(log["updates"][n:] == [("Settings!B40", [[0.45]])] and txt(page, "#h-goal") == "55%", "+ saves 5% more: writes Settings B40 = 45%, read back")
    TABS["Settings"][39][1] = 0.40   # the other phone moved it meanwhile
    page.click("#h-plus"); wait(page, 600)
    check(log["updates"][-1] == ("Settings!B40", [[0.35]]), "the step starts from the cell as it is now (40% on the sheet → 35%)")
    page.click("#h-plus"); wait(page, 600)
    check(txt(page, "#h-goal") == "70%" and "Over the limit by $800 a month" in txt(page, "#h-gap") and "alone use" not in txt(page, "#h-gap"), "goal 30%: over by $800, room for Habits exactly $0")
    page.click("#h-plus"); wait(page, 600)
    check(txt(page, "#h-goal") == "75%", "savings rate now 75%")
    check("Over the limit by $1,200 a month" in txt(page, "#h-gap") and "Reoccurring and Surprises alone use 30%" in txt(page, "#h-gap") and "we'd save 60%" in txt(page, "#h-gap"),
          "over the goal: by $1,200, what Reoccurring + Surprises alone take, and the goal these budgets meet (%s)" % txt(page, "#h-gap"))
    check("over" in page.get_attribute("#h-gap", "class") and "scold" not in txt(page, "#h-gap").lower(), "over: an orange edge, plain words")
    page.screenshot(path=SHOTS + "/chartroom-habits-over-390-light.png", full_page=True)
    TABS["Settings"][39][1] = 1.0
    page.reload(); wait(page, 900)
    n = len(log["updates"]); page.click("#h-minus"); wait(page, 600)
    check(len(log["updates"]) == n and "stays at 0%" in txt(page, "#c-msg"), "− at a 0% savings rate writes nothing")
    TABS["Settings"][39][1] = 0.5
    # our VTI shares (Dec 27): Webull B41, Schwab B42, whole shares; saving also writes this month's Monthly F
    check(page.input_value("#h-webull") == "20" and page.input_value("#h-schwab") == "0" and "20 shares in all" in txt(page, "#h-sharesnote") and "$50,000" in txt(page, "#h-sharesnote"),
          "shares card: Webull 20, Schwab 0, invested $50,000 from the Crow's Nest (%s)" % txt(page, "#h-sharesnote"))
    n = len(log["updates"])
    page.fill("#h-schwab", "12"); page.click("#h-sharesave"); wait(page, 900)
    new = log["updates"][n:]
    check(new == [("Settings!B42", [[12]]), ("Monthly!F5", [[32]])], "saving writes only what changed: Schwab (B42) and December's Monthly F = 32 (%s)" % new)
    check("Shares saved and read back" in txt(page, "#c-msg") and page.input_value("#h-schwab") == "12", "says saved and read back; the field keeps 12")
    n = len(log["updates"]); page.click("#h-sharesave"); wait(page, 600)
    check(len(log["updates"]) == n and "already" in txt(page, "#c-msg"), "saving again with nothing changed writes nothing")
    page.fill("#h-webull", "20.5"); page.click("#h-sharesave"); wait(page, 300)
    check("whole shares only" in txt(page, "#h-shareserr") and len(log["updates"]) == n, "a fraction is refused, nothing written")
    page.fill("#h-webull", "20"); TABS["Settings"][41][1] = 0; TABS["Monthly"][4] = TABS["Monthly"][4][:1]
    # Surprises History (Dec 27): an older month counts in the Surprises average, inside the same 12-month window
    TABS["Surprises History"].append([d(2025, 12, 1), 1200, "", "", "", "made up"])
    page.reload(); wait(page, 900)
    hd = page.evaluate("() => window.__chartroom.habits()")
    check(hd["plan"]["surprises"] == 52500 and hd["plan"]["historyMonths"] == 1, "a Dec 2025 history month counts: Auto (1200 + 300 + 0 + 600) / 4 = $525 (%s)" % hd["plan"]["surprises"])
    rows = page.evaluate("() => [...document.querySelectorAll('#h-rows > span')].map(s => s.textContent)")
    check("Surprises · avg 4 mo (1 from history)" in rows and "Reoccurring · avg 3 mo" in rows, "the Surprises line says how many months came from history (%s)" % rows)
    TABS["Surprises History"] = TABS["Surprises History"][:1]
    del TABS["Surprises History"]
    page.reload(); wait(page, 900)
    check(page.evaluate("() => window.__chartroom.habits().plan.surprises") == 30000 and visible(page, "#h-body"), "with no Surprises History tab the tab still works, without history")
    TABS["Surprises History"] = [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]]
    page.reload(); wait(page, 900)
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()
    TABS = fresh_tabs(); TABS["Crow's Nest"] = copy.deepcopy(NEST); globals()["TABS"] = TABS

    # ---------- 10c. Habits as shares of the pot, on rings that open (Jensen, Jan 2) ----------
    TABS["Categories"][4] += ["", "", "", 1900]; TABS["Categories"][5] += ["", "", "", 100]   # starting amounts (Categories H): Rent, Utilities
    TABS["Categories"] += [["Beauty", "Habits", "Expense", 200, "", "", d(2027, 1, 1)]]; TABS["Vendors"].append(["Salon", "Beauty"])
    JAN = dict(tab="habits", now=datetime(2027, 1, 15, 12, 0, tzinfo=LA))
    page = new_page(**JAN)
    sh = lambda: page.evaluate("() => [...document.querySelectorAll('#h-tiles .h-tile')].map(t => [t.dataset.cat, t.querySelector('.h-tm').textContent, t.querySelector('.h-rpct').textContent])")
    pcts = lambda: [x[2] for x in sh()]
    tile = lambda name: page.locator("#h-tiles .h-tile[data-cat='%s']" % name)
    def tap(name, k):
        if tile(name).get_attribute("aria-expanded") != "true": tile(name).click()
        page.locator(".h-panel .h-sbtn").nth(1 if k == "+" else 0).click()
    hd = page.evaluate("() => window.__chartroom.habits()")
    check(hd["ym"] == "2027-01" and txt(page, "#h-monthnote") == "This month", "on Jan 15 the tab is this month's")
    check(hd["plan"]["reoccurring"] == 200000 and hd["plan"]["allowed"] == 170000 and "Reoccurring · starting numbers" in txt(page, "#h-rows"), "Reoccurring starts from Categories H: $2,000, so the pot is 4,000 - 2,000 - 300 = $1,700 (%s)" % hd["plan"]["allowed"])
    check(sh() == [["Groceries", "$150 of $1,020", "60%"], ["Restaurants", "$300 of $340", "20%"], ["Productivity", "$0 of $0", "0%"], ["Beauty", "$0 of $340", "20%"]], "the saved budgets (600, 200, 0, 200) give the shares, fitted to the pot (%s)" % sh())
    check(visible(page, "#h-savebar") and "Saved budgets add up to $1,000; our savings rate leaves $1,700. Save to fit" in txt(page, "#h-savenote") and not visible(page, "#h-undo"), "says the saved budgets don't fit the goal (%r)" % txt(page, "#h-savenote"))
    n = len(log["structural"])
    check(page.locator(".h-panel").count() == 0, "no panel until a ring is tapped")
    tap("Beauty", "+"); tap("Beauty", "+"); tap("Beauty", "+"); tap("Beauty", "+")
    check(pcts() == ["56%", "20%", "0%", "24%"] and page.locator(".h-panel").count() == 1 and "left" in txt(page, ".h-panel") and "%" not in txt(page, ".h-panel"), "four 1%% taps on Beauty's + come from what the others haven't spent (%s)" % pcts())
    page.screenshot(path=SHOTS + "/chartroom-dial-390-light.png", full_page=True)
    kids = page.evaluate("() => [...document.querySelectorAll('#h-tiles > *')].map(e => e.dataset.cat || 'panel')")
    check(kids == ["Groceries", "Restaurants", "Productivity", "Beauty", "panel"], "the panel sits under the tapped ring's row, the ring stays in its place (%s)" % kids)
    tile("Restaurants").click(); wait(page, 50)
    kids = page.evaluate("() => [...document.querySelectorAll('#h-tiles > *')].map(e => e.dataset.cat || 'panel')"); ht = page.evaluate("() => document.querySelector('.h-panel').getBoundingClientRect().height")
    check(kids == ["Groceries", "Restaurants", "Productivity", "panel", "Beauty"] and page.locator(".h-tile.on").count() == 1 and ht <= 140, "another ring: the panel moves to its row, %d px tall" % ht)
    for k in range(4): tap("Beauty", "-")
    check(pcts() == ["60%", "20%", "0%", "20%"], "four taps back: exactly as before (%s)" % pcts())
    
    for k in range(5): tap("Productivity", "+")
    check(pcts()[2] == "5%" and sum(int(x[:-1]) for x in pcts()) == 100 and "aren't saved yet" in txt(page, "#h-savenote") and visible(page, "#h-undo"), "five taps from 0, still 100%% in all (%s)" % pcts())
    bb = page.locator(".h-panel .h-sbtn").nth(1); tile("Beauty").click(); bx = bb.bounding_box(); before = int(pcts()[3][:-1])
    page.mouse.move(bx["x"] + 20, bx["y"] + 20); page.mouse.down(); page.clock.run_for(900); mid = int(pcts()[3][:-1]); page.mouse.up(); wait(page, 50); after = int(pcts()[3][:-1]); page.clock.run_for(600)
    check(mid - before >= 3 and after == mid and int(pcts()[3][:-1]) == after, "holding + keeps going, letting go stops it (%s, %s, %s)" % (before, mid, after))
    for k in range(60): tap("Beauty", "+")
    now = dict((x[0], x[2]) for x in sh())
    check(now["Groceries"] == "9%" and now["Restaurants"] == "18%" and now["Beauty"] == "73%" and "no unspent money left" in txt(page, "#c-msg"), "it stops at what the others have already spent: $150 is 9%%, $300 is 18%% (%s)" % now)
    check(len(log["structural"]) == n and len(TABS["Budgets"]) == 1, "nothing is written while tapping")
    page.click("#h-undo"); wait(page, 100)
    check(pcts() == ["60%", "20%", "0%", "20%"], "Undo changes: the saved shares again")
    page.click(".h-close"); check(page.locator(".h-panel").count() == 0, "Close shuts the panel"); tile("Beauty").click(); tile("Beauty").click(); check(page.locator(".h-panel").count() == 0, "so does tapping the ring again")
    # an expensive haircut: Beauty goes over, Cover takes it from the others
    TABS["Ledger"].append(lrow(d(2027, 1, 14), "Salon", 500)); page.reload(); wait(page, 900)
    check("$500 of $340" in tile("Beauty").inner_text() and tile("Beauty").locator("circle").count() == 3, "over its share: the inner lap shows (%r)" % tile("Beauty").inner_text())
    tile("Beauty").click(); check("$160 over" in txt(page, ".h-panel") and visible(page, ".h-cover"), "opened, it says by how much and offers Cover (%r)" % txt(page, ".h-panel"))
    page.screenshot(path=SHOTS + "/chartroom-over-390-light.png", full_page=True)
    page.click(".h-cover"); wait(page, 100)
    check(sum(int(x[:-1]) for x in pcts()) == 100 and pcts()[3] == "30%" and " over" not in txt(page, ".h-panel") and not visible(page, ".h-cover"), "covered: 30%% of $1,700 is $510; the rest shrank by what they hadn't spent (%s)" % pcts())
    want = [round(1700 * int(x[:-1]) / 100) for x in pcts()]
    page.click("#h-save"); wait(page, 900)
    b2 = [x[:4] for x in TABS["Budgets"][1:]]
    check([(x[1], x[2]) for x in b2] == list(zip(["Groceries", "Restaurants", "Productivity", "Beauty"], want)) and sum(want) == 1700 and all(x[0] == d(2027, 1, 1) and x[3] == "Changed on The Chartroom by Jensen, 2027-01-15." for x in b2),
          "Save writes one January row per category, adding up to the pot (%s)" % b2)
    check(all(x[0] == "Budgets" for x in log["structural"]) and "now add up to $1,700. Saved and read back" in txt(page, "#c-msg") and not visible(page, "#h-savebar") and "Under the limit by $0" in txt(page, "#h-gap"), "only the Budgets tab; read back; the plan sits on the goal (%r)" % txt(page, "#h-gap"))
    tap("Beauty", "-"); check("can't go lower" in txt(page, "#c-msg"), "a category can't give money it already spent")
    tap("Groceries", "-"); page.click("#h-save"); wait(page, 900)
    check(len(TABS["Budgets"]) == 5 and abs(sum(x[2] for x in TABS["Budgets"][1:]) - 1700) < 0.001, "saving again updates the same four rows, still $1,700")
    # the other phone saved meanwhile
    tap("Groceries", "-"); TABS["Budgets"][1][2] = 800; before = copy.deepcopy(TABS["Budgets"]); page.click("#h-save"); wait(page, 900)
    check("changed on the other phone" in txt(page, "#c-msg") and TABS["Budgets"] == before, "budgets saved on the other phone aren't overwritten")
    TABS["Settings"][39][1] = 0.25; page.reload(); wait(page, 900)
    check("nothing to share out" in txt(page, "#h-catsnote") and page.locator("#h-tiles button").count() == 0, "no pot left: no shares to change, and it says why")
    check(not page._errs, "no page errors (%s)" % page._errs); page.context.close()
    TABS["Settings"][39][1] = 0.5
    state["email"] = "haley.test@example.com"; page = new_page(**JAN)
    page.click("#h-save"); wait(page, 900)
    check(all("by Haley" in x[3] for x in TABS["Budgets"][1:]), "Haley can save the shares too"); page.context.close()
    state["email"] = "jensen.test@example.com"
    for width in (360, 390):
        for theme in ("light", "dark"):
            page = new_page(width=width, theme=theme, **JAN); page.locator("#h-tiles .h-tile").nth(1).click(); wait(page, 200)
            over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            small = page.evaluate("() => [...document.querySelectorAll('#c-tab-habits button')].filter(b => !b.closest('[hidden]') && !b.closest('.h-blocks')).filter(b => { var h = b.getBoundingClientRect().height; return h > 0 && h < 44; }).map(b => b.textContent)")
            check(over <= 0 and not small, "%d px %s, a ring open: no sideways scroll, every button 44 px or more (%s, %s)" % (width, theme, over, small))
            page.locator("#h-tiles").screenshot(path=SHOTS + "/chartroom-dial-%d-%s.png" % (width, theme)); page.context.close()
    # nine categories: with a panel open, all nine rings and the panel fit on a small phone's screen
    keep = copy.deepcopy(TABS["Categories"]); TABS["Categories"] += [[x, "Habits", "Expense", 100, "", "", d(2027, 1, 1)] for x in ("Coffee", "Amazon", "Other Stores", "Entertainment", "Travel")]
    for width, height in ((360, 640), (390, 760)):
        for k in (0, 4, 8):
            page = new_page(width=width, **JAN); page.set_viewport_size({"width": width, "height": height}); page.locator("#h-tiles .h-tile").nth(k).click(); wait(page, 1200)
            g = page.evaluate("() => { var r = document.getElementById('h-tiles').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight, document.querySelectorAll('#h-tiles .h-tile').length]; }")
            check(g[3] == 9 and g[0] >= 0 and g[1] <= g[2], "%d x %d, ring %d open: all nine rings and the panel in sight (%s)" % (width, height, k + 1, g))
            if width == 390 and k == 4: page.screenshot(path=SHOTS + "/chartroom-nine.png")
            page.context.close()
    TABS["Categories"] = keep
    # a real month joins only when every account's statements cover it
    TABS["Ledger"] += [lrow(d(2027, 1, 3), "Landlord", 2500)]; TABS["Statements"] += [["Chk", d(2026, 12, 20), d(2027, 1, 30), ""]]
    page = new_page(tab="habits", now=datetime(2027, 2, 15, 12, 0, tzinfo=LA))
    check(page.evaluate("() => window.__chartroom.habits().plan.reoccurring") == 200000, "January's last day isn't on a statement yet: still the starting numbers")
    TABS["Statements"][1][2] = d(2027, 2, 2); page.reload(); wait(page, 900)
    check(page.evaluate("() => window.__chartroom.habits().plan.reoccurring") == 200000 + 8333 and "Reoccurring · 1 real mo, 5 starting" in txt(page, "#h-rows"), "then January is one of the six: Rent (5 x 1,900 + 2,500) / 6, Utilities (5 x 100 + 0) / 6 (%s)" % txt(page, "#h-rows"))
    page.context.close()
    TABS = fresh_tabs(); TABS["Crow's Nest"] = copy.deepcopy(NEST); globals()["TABS"] = TABS

    # ---------- 10d. Travel rolls over, an ended category is gone (Jensen, Dec 31) ----------
    TABS["Categories"] += [["Travel", "Habits", "Expense", 193.23, "", "", d(2027, 1, 1)], ["J's Food Out", "Habits", "Expense", 100, "", d(2027, 1, 1)]]
    TABS["Vendors"].append(["Hotel", "Travel"])
    TABS["Budgets"] += [[d(2027, 1, 1), "Travel", 500, ""]]
    TABS["Ledger"] += [lrow(d(2027, 1, 20), "Hotel", 120), lrow(d(2027, 2, 3), "Hotel", 220), lrow(d(2027, 3, 3), "Hotel", 2000)]
    TABS["Monthly"] += [[d(2027, 1, 1)], [d(2027, 2, 1)]]
    page = new_page(tab="habits", now=datetime(2027, 2, 15, 12, 0, tzinfo=LA))
    tv = page.locator("#h-tiles .h-tile", has_text="Travel").inner_text(); pl = page.evaluate("() => window.__chartroom.habits().plan")
    share = page.evaluate("() => window.ChartroomCore.split(window.__chartroom.habits().plan.allowed, [46, 15, 0, 39])[3]")
    check("39%" in tv and ("$220 of $%s" % format(int((share + 38000) / 100 + 0.5), ",")) in tv, "February's Travel: its share plus January's 380 saved (%r, %s)" % (tv, share))
    page.locator("#h-tiles .h-tile", has_text="Travel").click(); check("includes $380 saved up" in txt(page, ".h-panel"), "its panel says what was saved (%r)" % txt(page, ".h-panel"))
    check(page.locator("#h-tiles .h-tile", has_text="Food Out").count() == 0, "no ring for an ended category")
    check(pl["habits"] == 80000 + 50000, "the saved total counts Travel's $500, not its savings")
    page.screenshot(path=SHOTS + "/chartroom-travel.png", full_page=True); check(not page._errs, "no page errors (%s)" % page._errs); page.context.close()
    page = new_page(tab="habits", now=datetime(2027, 4, 2, 12, 0, tzinfo=LA))
    page.locator("#h-tiles .h-tile", has_text="Travel").click(); tv = txt(page, ".h-panel")
    check("behind" in tv, "after an expensive trip: behind (%r)" % tv); page.context.close()
    TABS = fresh_tabs(); TABS["Crow's Nest"] = copy.deepcopy(NEST); globals()["TABS"] = TABS

    # ---------- 10e. Wish list (Jensen, Dec 31) ----------
    TABS["Categories"] += [["Amazon", "Habits", "Expense", 200, "", "", d(2027, 1, 1)], ["Other Stores", "Habits", "Expense", 100]]
    TABS["Vendors"] += [["Amazon", "Amazon"], ["Target", "Other Stores"]]
    TABS["Ledger"] += [lrow(d(2027, 1, 7), "Amazon", 50), lrow(d(2027, 2, 2), "Amazon", 30), lrow(d(2027, 2, 2), "Target", 118)]
    TABS["Monthly"] += [[d(2027, 1, 1)], [d(2027, 2, 1)]]
    page = new_page(tab="wish", now=datetime(2027, 2, 15, 12, 0, tzinfo=LA)); wait(page, 600)
    left = page.evaluate("() => [...document.querySelectorAll('.w-bud')].map(b => b.innerText.split('\\n').map(s => s.trim()).filter(Boolean))")
    check(txt(page, "#w-lefth") == "Left in February" and left == [["Amazon", "$320", "of $350"], ["Other Stores", "−$18", "over"], ["Entertainment", "–", "no budget"]], "money left this month, January's rolled over (%s)" % left)
    check("Nothing on the wish list" in txt(page, "#w-board"), "an empty list says so")
    def wish(title, vendor="", price="", need=None):
        page.click("#w-new"); page.fill("#w-title", title); page.fill("#w-vendor", vendor); page.fill("#w-price", price)
        if need: page.locator("#w-need button").nth(need - 1).click()
        page.click("#w-save"); wait(page, 600)
    page.click("#w-new")
    names = page.locator("#w-need button").all_inner_texts()
    check(names == ["1 · Wish upon a star", "2 · Can I?", "3 · Please", "4 · I'm begging", "5 · Need"] and page.locator("#w-need button").nth(2).get_attribute("aria-checked") == "true", "five ratings, Please picked first (%s)" % names)
    page.click("#w-save"); wait(page, 100)
    check("Give the wish a title" in txt(page, "#w-formerr") and len(TABS["Wish List"]) == 1, "no title: nothing written")
    page.click("#w-cancel")
    wish("Pan", "Shop A", "120", 2); wish("Tent", "", "", 5); wish("Lamp", "Shop B", "$1,040.50")
    w = TABS["Wish List"]
    check([r[:5] for r in w[1:]] == [["Pan", "Shop A", 120, 2, "Jensen"], ["Tent", "", "", 5, "Jensen"], ["Lamp", "Shop B", 1040.5, 3, "Jensen"]], "the rows on the sheet (%s)" % [r[:5] for r in w[1:]])
    order = page.evaluate("() => [...document.querySelectorAll('#w-board .c-bounty')].map(a => [a.querySelector('.c-chip').textContent, a.querySelector('.c-title').textContent, a.querySelector('.w-line').innerText.replace(/\\s+/g, ' ')])")
    check(order == [["5 · Need", "Tent", "No vendor yet No price yet"], ["3 · Please", "Lamp", "Shop B $1,040.50"], ["2 · Can I?", "Pan", "Shop A $120.00"]], "most needed first, with vendor and price (%s)" % order)
    check(txt(page, "#w-count") == "3 wishes · $1,160.50 in all (1 without a price)", "the count and total (%r)" % txt(page, "#w-count"))
    page.screenshot(path=SHOTS + "/chartroom-wish.png", full_page=True)
    log["updates"].clear()
    wc = lambda t: page.locator("#w-board .c-bounty", has_text=t)
    wc("Pan").locator("button", has_text="Edit").click(); page.fill("#w-price", "99.99"); page.click("#w-save"); wait(page, 600)
    check(log["updates"] == [("'Wish List'!C2", [[99.99]])], "editing the price writes one cell (%s)" % log["updates"])
    wc("Pan").locator("button", has_text="Got it").click(); wait(page, 600)
    check(TABS["Wish List"][1][7] == "Jensen" and wc("Pan").count() == 0 and "Enter the purchase on Scribe too" in txt(page, "#c-msg") and txt(page, "#w-showgot") == "Got (1)", "Got it: off the list, kept on the sheet")
    page.click("#c-undo"); wait(page, 600)
    check(wc("Pan").count() == 1 and not visible(page, "#w-showgot"), "Undo puts it back")
    TABS["Wish List"][1][2] = 80
    wc("Pan").locator("button", has_text="Got it").click(); wait(page, 600)
    check("changed on the other phone" in txt(page, "#c-msg") and "$80.00" in wc("Pan").inner_text() and TABS["Wish List"][1][6] in ("", None), "a card changed elsewhere isn't overwritten")
    check(all(x[0] != "Ledger" for x in log["appends"]), "the Ledger is never written")
    check(not page._errs, "Wish list: no page errors (%s)" % page._errs); page.context.close()
    del TABS["Wish List"]
    page = new_page(tab="wish")
    check("Couldn't read the Wish List tab" in txt(page, "#w-err") and len(page.locator(".w-bud").all()) == 3, "without the sheet tab it says so, and the rest of the page works"); page.context.close()
    TABS = fresh_tabs(); TABS["Crow's Nest"] = copy.deepcopy(NEST); globals()["TABS"] = TABS
    for width in (360, 390):
        for theme in ("light", "dark"):
            page = new_page(width=width, theme=theme, tab="wish"); page.click("#w-new"); wait(page, 200)
            over = page.evaluate("() => Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, ...[...document.querySelectorAll('.c-tabs button')].map(b => b.scrollWidth - b.clientWidth))")
            small = page.evaluate("() => [...document.querySelectorAll('#c-main button')].filter(b => !b.closest('[hidden]')).filter(b => { var h = b.getBoundingClientRect().height; return h > 0 && h < 44; }).length")
            check(over <= 0 and small == 0, "%d px %s, Wish list: no sideways scroll, tab names fit, every button 44 px or more (%s, %s)" % (width, theme, over, small))
            page.screenshot(path=SHOTS + "/chartroom-wishform-%d-%s.png" % (width, theme), full_page=True); page.context.close()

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
            page.click(".c-tabs [data-tab=habits]"); wait(page, 600)
            over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            small = page.evaluate("() => [...document.querySelectorAll('#c-tab-habits button')].filter(b => !b.closest('[hidden]')).map(b => b.getBoundingClientRect().height).filter(h => h > 0 && h < 44).length")
            check(over <= 0 and small == 0, "%d px %s, Habits: no sideways scroll, every button 44 px or more" % (width, theme))
            page.screenshot(path=SHOTS + "/chartroom-habits-%d-%s.png" % (width, theme), full_page=True)
            page.click(".c-tabs [data-tab=bounty]")
            page.context.close()
    page = new_page(theme="light", stored="dark")
    bg = page.evaluate("() => getComputedStyle(document.body).backgroundColor")
    check(bg == "rgb(16, 19, 23)", "the Helm's saved dark switch (jv-theme) wins over the phone's light setting (%s)" % bg)
    page.context.close()

    hosts = sorted(h for h in log["hosts"] if h)
    check(set(hosts) <= {"127.0.0.1", "accounts.google.com", "sheets.googleapis.com", "www.googleapis.com"}, "only Google and this site contacted (%s)" % hosts)
    check(all(r[0].startswith("'Bounty'!") or r[0].startswith("'Wish List'!") or r[0] in ("Settings!B40", "Settings!B41", "Settings!B42") or re.match(r"^Monthly!F\d+$", r[0]) for r in log["updates"]) and all(a[0] in ("Bounty", "Wish List") for a in log["appends"]) and all(x[0] == "Budgets" for x in log["structural"]),
          "every write is on the Bounty or Wish List tab, Settings B40 to B42, a Monthly F cell or the Budgets tab (%s)" % sorted(set(r[0] for r in log["updates"] if not r[0].startswith("'Bounty'"))))
    check(not log["other"], "no other calls (no deletes, nothing structural) (%s)" % log["other"])
    check(all(w[3] == "cal@example.com" and w[0] in ("POST", "PATCH", "DELETE") for w in log_calw) and all(m in ("GET", "POST", "PATCH", "DELETE") for m, u in log["cal"]),
          "the calendar is written only to the B11 calendar's events, by the card (%d writes)" % len(log_calw))
    b.close()

bad = [w for ok, w in results if not ok]
print("%d checks, %d failed" % (len(results), len(bad)))
sys.exit(1 if bad else 0)
