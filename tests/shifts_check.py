"""shifts_check.py: milestone 4, Haley's shifts. Opens the real site at phone width with Google faked out: the same
stand-in sheet as save_check.py (it takes writes like the Sheets API) plus a stand-in Google Calendar. Checks that
her shift picker writes Shifts rows (one per planned day, Off = no row), that her shift-type editor writes Shift
Types (renames follow into every Shifts row, new times move only shifts that haven't started), that her Work and
15-minute drive rows are written from each shift once it has passed (and rewritten when a past shift changes),
that each shift is mirrored to one calendar event (ID jvshifth + date, "Haley: <type>", no alerts), and that
Jensen's phone writes only the calendar (either phone does, since Jan 1 2027).

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/shifts_check.py"""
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
  initTokenClient: function (cfg) { return { requestAccessToken: function (o) { setTimeout(function () { cfg.callback({ access_token: "tok-" + Date.now(), expires_in: 86400 }); }, 20); } }; },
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
    if "www.googleapis.com/calendar/v3/" in u: return calendar(route, request, ok, cors)
    if u.startswith("http://127.0.0.1") or u.startswith("file://"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")


# ---------- the stand-in Google Calendar (events on Jensen's calendar, Settings B11) ----------
CAL = {"events": {}, "calls": [], "fail": False, "who": []}
def calendar(route, request, ok, cors):
    u = urllib.parse.urlparse(request.url); q = urllib.parse.parse_qs(u.query)
    CAL["calls"].append((request.method, u.path)); CAL["who"].append(state["email"])
    assert "/calendars/jensen.test%40example.com/events" in u.path or "/calendars/jensen.test@example.com/events" in u.path, u.path
    if CAL["fail"]: return route.fulfill(status=500, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "calendar is down"}}))
    tail = u.path.split("/events")[1].strip("/")
    def err(code): return route.fulfill(status=code, headers=cors, content_type="application/json", body=json.dumps({"error": {"code": code, "message": "HTTP %d" % code}}))
    if request.method == "GET" and not tail:
        prop = q.get("privateExtendedProperty", [""])[0]; tmin = q.get("timeMin", [""])[0]
        items = [e for e in CAL["events"].values() if e["status"] != "cancelled" and (not prop or e.get("extendedProperties", {}).get("private", {}).get(prop.split("=")[0]) == prop.split("=")[1])
                 and (not tmin or e["end"]["dateTime"] > tmin)]
        return ok({"items": items})
    body = json.loads(request.post_data or "{}")
    if request.method == "PUT":
        if tail not in CAL["events"]: return err(404)
        assert body["id"] == tail; CAL["events"][tail] = dict(body); return ok(body)
    if request.method == "POST" and not tail:
        if CAL.get("race") == body["id"]: CAL["race"] = None; CAL["events"][body["id"]] = dict(body); return err(409)   # the other phone got there first
        if body["id"] in CAL["events"]: return err(409)
        CAL["events"][body["id"]] = dict(body); return ok(body)
    if request.method == "DELETE":
        e = CAL["events"].get(tail)
        if not e: return err(404)
        if e["status"] == "cancelled": return err(410)
        e["status"] = "cancelled"; return route.fulfill(status=204, headers=cors, body="")
    return err(400)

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

    H = "Haley"
    def shifts(): return sorted([(datetime(1899, 12, 30) + timedelta(days=r[0])).strftime("%Y-%m-%d") + " " + r[2] for r in TABS["Shifts"][1:] if len(r) > 2 and r[1] == H])
    def shift_row(k): 
        m = [(i + 1, r) for i, r in enumerate(TABS["Shifts"]) if i > 0 and r and r[0] == key_ser(k) and r[1] == H]
        return m[0] if m else (None, None)
    def hrows(k): return [r for r in TABS["Time Log"][1:] if r and r[0] == key_ser(k) and r[1] == H and (r[2] == "Work" or (r[2] == "Commute" and len(r) > 7 and r[7] == "Drive"))]
    def span(r): return (datetime(1899, 12, 30) + timedelta(days=r[3])).strftime("%H:%M") + "-" + (datetime(1899, 12, 30) + timedelta(days=r[4])).strftime("%H:%M")
    def hsum(k): return sorted(r[2] + " " + span(r) for r in hrows(k))
    def events(): return {i: e for i, e in CAL["events"].items() if e["status"] != "cancelled"}
    def ev_span(e): return datetime.fromisoformat(e["start"]["dateTime"].replace("Z", "+00:00")).astimezone(LA).strftime("%m-%d %H:%M") + "-" + datetime.fromisoformat(e["end"]["dateTime"].replace("Z", "+00:00")).astimezone(LA).strftime("%H:%M")
    def click(page, sel): page.click("#app-h " + sel); settle(page, 6)
    def planner(page): tap(page, "h", "work"); settle(page, 6)

    # an older shift (Nov 15, outside the 8-day read) with no Work rows yet, as if Haley hadn't opened the site since
    TABS["Shifts"].append([key_ser("2026-11-15"), H, "Mid 1", ser(datetime(2026, 11, 15, 8, 0)), ser(datetime(2026, 11, 15, 16, 0))])
    check(not hrows("2026-11-15"), "setup: Nov 15 Mid 1 on Shifts, no Work rows for it yet")

    # --- 1. Jensen's phone: writes no shift data at all ---
    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, 20)
    check(page.get_attribute("#shell", "data-view") == "j", "Jensen signs in")
    jev = events()
    check(sorted(jev) == ["jvshifth20261115", "jvshifth20261126", "jvshifth20261129"] and jev["jvshifth20261126"]["summary"] == "Haley: Mid 1", "Jensen's phone puts her shifts on the calendar (%s)" % sorted(jev))
    TABS["Shifts"].append([key_ser("2026-12-03"), H, "Special", ser(datetime(2026, 12, 3, 7, 30)), ser(datetime(2026, 12, 3, 13, 30))])
    CAL["race"] = "jvshifth20261203"; page.clock.run_for(46000); settle(page, 20)
    check(CAL["race"] is None and ev_span(events()["jvshifth20261203"]) == "12-03 07:30-13:30" and not toast(page, "j"), "both phones adding one event at once: one event, the right hours, no error (%r)" % toast(page, "j"))
    del TABS["Shifts"][shift_row("2026-12-03")[0] - 1]; page.clock.run_for(46000); settle(page, 20)
    check("jvshifth20261203" not in events(), "a shift taken off the sheet leaves the calendar from his phone too")
    page.evaluate("() => { var t = document.querySelector('#app-j #toast'); t.hidden = true; }")
    TABS["Shifts"].append([key_ser("2026-12-03"), H, "Mid 1", ser(datetime(2026, 12, 3, 8, 0)), ser(datetime(2026, 12, 3, 16, 0))])
    CAL["fail"] = True; said = ""
    for _ in range(120):   # the message only shows for a few seconds
        settle(page, 2); said = toast(page, "j")
        if said: break
    check("Haley's shifts didn't reach the calendar" in said, "calendar down: his phone says so (%r)" % said)
    CAL["fail"] = False; del TABS["Shifts"][shift_row("2026-12-03")[0] - 1]; page.clock.run_for(46000); settle(page, 20)
    check(not hrows("2026-11-15"), "and doesn't write Haley's Work rows")
    check(not [a for a in log["appends"] + log["updates"] if "Shift" in str(a[0])], "nor Shifts or Shift Types")
    ctx.close(); puts0 = len([c for c in CAL["calls"] if c[0] != "GET"])

    # --- 2. Haley opens the site ---
    state["email"] = "haley.test@example.com"
    ctx, page = new_page()
    page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, 30)
    check(page.get_attribute("#shell", "data-view") == "h", "Haley signs in")
    check(hsum("2026-11-15") == ["Commute 07:45-08:00", "Commute 16:00-16:15", "Work 08:00-16:00"], "catch-up: Nov 15 gets drive in, Work, drive home (%s)" % hsum("2026-11-15"))
    check(len(hrows("2026-11-26")) == 3, "Nov 26 (already written) is left as it was (%d rows)" % len(hrows("2026-11-26")))
    ev = events()
    check(sorted(ev) == ["jvshifth20261115", "jvshifth20261126", "jvshifth20261129"], "calendar: one event per shift in the last 30 days and ahead (%s)" % sorted(ev))
    check(len([c for c in CAL["calls"] if c[0] != "GET"]) == puts0, "his phone already added them: hers writes nothing again")
    e26 = ev.get("jvshifth20261126", {})
    check(e26.get("summary") == "Haley: Mid 1" and ev_span(e26) == "11-26 08:00-16:00", "Nov 26 event: \"Haley: Mid 1\", 8:00 to 4:00 (%s %s)" % (e26.get("summary"), e26 and ev_span(e26)))
    check(e26.get("reminders") == {"useDefault": False, "overrides": []}, "no alerts on the event")
    d15 = page.evaluate("() => { var d = window.__lv.db._docs['household/main/profiles/h/days/2026-11-15']; return d ? d.shift : 'none'; }")
    check(d15 == 2, "her wheel has the Nov 15 shift (Shifts is read 30 days back for the past-shift editor): %r" % (d15,))
    page.screenshot(path=SHOTS + "/m4-haley-open.png", full_page=True)

    # --- 3. plan ahead: Nov 30 Mid 1, Nov 29 Off ---
    planner(page)
    page.screenshot(path=SHOTS + "/m4-planner.png")
    click(page, "[data-pk='2026-11-30|2']"); click(page, "[data-pk='2026-11-29|-1']")
    a0, d0 = len(log["appends"]), len(log["deletes"])
    click(page, "[data-act='plan-save']"); settle(page, 20)
    check(shifts() == ["2026-11-15 Mid 1", "2026-11-26 Mid 1", "2026-11-30 Mid 1"], "Shifts: Nov 30 Mid 1 added, Nov 29 deleted (%s)" % shifts())
    r30 = shift_row("2026-11-30")[1]
    check(r30 and near(r30[3], ser(datetime(2026, 11, 30, 8, 0))) and near(r30[4], ser(datetime(2026, 11, 30, 16, 0))) and len(r30) == 5, "Nov 30 row: start 8:00, end 4:00, A to E only (%s)" % (r30,))
    check(not [a for a in log["appends"][a0:] if a[0] == "Time Log"], "a future shift writes no Time Log rows")
    ev = events()
    check("jvshifth20261129" not in ev and ev.get("jvshifth20261130", {}).get("summary") == "Haley: Mid 1", "calendar: Nov 29 event deleted, Nov 30 added (%s)" % sorted(ev))
    check(not toast(page, "h") or "milestone" not in toast(page, "h"), "no 'not saved yet' note (%r)" % toast(page, "h"))

    # --- 4. edit a past shift: Nov 26 was really Open Mach ---
    planner(page); click(page, "[data-act='plan-past']")
    page.screenshot(path=SHOTS + "/m4-planner-past.png")
    check(page.query_selector("#app-h [data-pk='2026-11-15|2'].on") is not None, "the past-shift list shows Nov 15 as Mid 1 (older than 8 days)")
    click(page, "[data-pk='2026-11-26|0']"); click(page, "[data-act='plan-save']"); settle(page, 20)
    r26 = shift_row("2026-11-26")[1]
    check(r26 and r26[2] == "Open Mach" and near(r26[3], ser(datetime(2026, 11, 26, 6, 0))), "Shifts Nov 26 is now Open Mach 6:00 (%s)" % (r26,))
    check(hsum("2026-11-26") == ["Commute 05:45-06:00", "Commute 12:00-12:15", "Work 06:00-12:00"], "its Work and drive rows are rewritten (%s)" % hsum("2026-11-26"))
    check(ev_span(events()["jvshifth20261126"]) == "11-26 06:00-12:00" and events()["jvshifth20261126"]["summary"] == "Haley: Open Mach", "the calendar event moved with it")
    fh = page.evaluate("() => { var d = window.__lv.db._docs['household/main/profiles/h/days/2026-11-26']; return d && { shift: d.shift, acts: d.acts.length }; }")
    check(fh == {"shift": 0, "acts": 0}, "her Nov 26 reads back as Open Mach, the rows not counted twice (%s)" % fh)

    # --- 5. a shift today gets its rows once it (and the drive home) has passed ---
    planner(page); click(page, "[data-pk='2026-11-28|1']"); click(page, "[data-act='plan-save']"); settle(page, 20)
    check(shift_row("2026-11-28")[1] is not None and not hrows("2026-11-28"), "today Open Reg 6:30 to 12:30, under way at 8:30: no Work rows yet")
    page.clock.set_system_time(datetime(2026, 11, 28, 12, 40, tzinfo=LA)); page.clock.run_for(46000); settle(page, 20)
    check(not hrows("2026-11-28"), "12:40, drive home still going (ends 12:45): still none")
    page.clock.set_system_time(datetime(2026, 11, 28, 12, 50, tzinfo=LA)); page.clock.run_for(46000); settle(page, 20)
    check(hsum("2026-11-28") == ["Commute 06:15-06:30", "Commute 12:30-12:45", "Work 06:30-12:30"], "12:50: drive in, Work, drive home written (%s)" % hsum("2026-11-28"))
    n0 = len(log["appends"]); page.clock.run_for(46000); settle(page, 20)
    check(len(log["appends"]) == n0, "the next refresh writes nothing more")

    # --- 6. shift types: rename Mid 1 and move it half an hour; add a type ---
    planner(page); click(page, "[data-act='plan-opts']")
    page.screenshot(path=SHOTS + "/m4-types.png")
    page.fill("#app-h #sl-n2", "Mid A"); page.select_option("#app-h #sl-s2", "08:30"); page.select_option("#app-h #sl-e2", "16:30")
    click(page, "[data-act='plan-addslot']")
    page.fill("#app-h #sl-n9", "Late"); page.select_option("#app-h #sl-s9", "14:00"); page.select_option("#app-h #sl-e9", "22:00")
    click(page, "[data-act='plan-save']"); settle(page, 24)
    st = [r[1:4] for r in TABS["Shift Types"][1:]]
    check(st[2] == ["Mid A", 8.5 / 24, 16.5 / 24] or (st[2][0] == "Mid A" and near(st[2][1], 8.5 / 24) and near(st[2][2], 16.5 / 24)), "Shift Types row 4 is now Mid A 8:30 to 4:30 (%s)" % (st[2],))
    check(len(st) == 10 and st[9][0] == "Late" and near(st[9][1], 14 / 24) and TABS["Shift Types"][10][0] == H, "Late 2:00 to 10:00 added as row 11 (%s)" % (st[9:],))
    r15, r30 = shift_row("2026-11-15")[1], shift_row("2026-11-30")[1]
    check(r15[2] == "Mid A" and near(r15[3], ser(datetime(2026, 11, 15, 8, 0))), "Nov 15 (past) renamed Mid A, keeps 8:00 (%s)" % (r15,))
    check(r30[2] == "Mid A" and near(r30[3], ser(datetime(2026, 11, 30, 8, 30))) and near(r30[4], ser(datetime(2026, 11, 30, 16, 30))), "Nov 30 (future) renamed and moved to 8:30 to 4:30 (%s)" % (r30,))
    check(hsum("2026-11-15") == ["Commute 07:45-08:00", "Commute 16:00-16:15", "Work 08:00-16:00"], "Nov 15's Work rows are untouched (%s)" % hsum("2026-11-15"))
    ev = events()
    check(ev["jvshifth20261130"]["summary"] == "Haley: Mid A" and ev_span(ev["jvshifth20261130"]) == "11-30 08:30-16:30", "calendar Nov 30 follows (%s)" % ev_span(ev["jvshifth20261130"]))
    check(ev["jvshifth20261115"]["summary"] == "Haley: Mid A" and ev_span(ev["jvshifth20261115"]) == "11-15 08:00-16:00", "calendar Nov 15 renamed, same times")
    page.clock.run_for(46000); settle(page, 20)
    slots = page.evaluate("() => window.__lv.db._docs['household/main/profiles/h/config/main'].slots.map(s => s.n + ' ' + s.s)")
    check(slots[2] == "Mid A 08:30" and slots[9] == "Late 14:00", "after a fresh read the wheel has the new types (%s)" % slots)
    check(page.evaluate("() => document.querySelector('#app-h #banner').hidden"), "no sheet problems reported (%r)" % page.evaluate("() => document.querySelector('#app-h #banner').textContent"))

    # --- 7. two types with one name: nothing written, and she's told why ---
    w0 = len(log["updates"]) + len(log["appends"]) + len(log["deletes"])
    planner(page); click(page, "[data-act='plan-opts']"); page.fill("#app-h #sl-n9", "mid a"); page.click("#app-h [data-act='plan-save']"); settle(page, 4)
    check(len(log["updates"]) + len(log["appends"]) + len(log["deletes"]) == w0, "duplicate names: nothing written")
    check("both called" in toast(page, "h"), "the message says why (%r)" % toast(page, "h"))
    page.clock.run_for(46000); settle(page, 20)

    # --- 8. the calendar is down: the shift still saves; the calendar catches up later ---
    CAL["fail"] = True
    planner(page); click(page, "[data-pk='2026-12-01|5']"); page.click("#app-h [data-act='plan-save']"); settle(page, 6)
    cal_toast = toast(page, "h"); settle(page, 14)
    check(shift_row("2026-12-01")[1] is not None and shift_row("2026-12-01")[1][2] == "Close Reg 2", "calendar down: Dec 1 still saved on Shifts")
    check("calendar wasn't updated" in cal_toast, "and she's told the calendar will catch up (%r)" % cal_toast)
    CAL["fail"] = False
    page.clock.run_for(46000); settle(page, 20)
    check("jvshifth20261201" in events(), "next refresh: the Dec 1 event is there")
    # a hand edit on the Shifts tab reaches the calendar too (the sheet is the record)
    del TABS["Shifts"][shift_row("2026-12-01")[0] - 1]
    page.clock.run_for(46000); settle(page, 20)
    check("jvshifth20261201" not in events(), "a Shifts row deleted by hand: its event goes at the next refresh")
    # a deleted day picked again: the same event ID comes back
    planner(page); click(page, "[data-pk='2026-11-29|1']"); click(page, "[data-act='plan-save']"); settle(page, 20)
    check(events().get("jvshifth20261129", {}).get("summary") == "Haley: Open Reg", "Nov 29 picked again: its old event ID is reused")

    # --- 9. undo ---
    page.evaluate("document.querySelector('#app-h #undo-btn').click()"); settle(page, 20)
    check(shift_row("2026-11-29")[1] is None and "jvshifth20261129" not in events(), "undo takes Nov 29 off again (sheet and calendar)")

    # --- 10. Special: a shift with its own hours (Jan 1 2027) ---
    types0 = copy.deepcopy(TABS["Shift Types"])
    planner(page); click(page, "[data-pk='2026-11-30|special']")
    check(page.input_value("#app-h #sp-s2026-11-30") == "08:30" and page.input_value("#app-h #sp-e2026-11-30") == "16:30", "Special starts from the shift it replaces")
    page.select_option("#app-h #sp-e2026-11-30", "05:00"); settle(page, 2)
    check("next morning" in page.inner_text("#app-h #sp-l2026-11-30"), "a wrong AM/PM shows as ending the next morning (%r)" % page.inner_text("#app-h #sp-l2026-11-30"))
    page.select_option("#app-h #sp-s2026-11-30", "07:30"); page.select_option("#app-h #sp-e2026-11-30", "13:30"); settle(page, 2)
    check(page.inner_text("#app-h #sp-l2026-11-30") == "6 h", "its length shows")
    click(page, "[data-pk='2026-12-02|special']")
    check(page.input_value("#app-h #sp-s2026-11-30") == "07:30" and page.input_value("#app-h #sp-s2026-12-02") == "09:00", "picking another day keeps the first day's hours; an empty day starts at 9 to 5")
    page.locator("#app-h #sp-s2026-11-30").scroll_into_view_if_needed(); page.screenshot(path=SHOTS + "/special-planner.png")
    w0 = len(log["updates"]) + len(log["appends"]) + len(log["deletes"])
    page.select_option("#app-h #sp-e2026-12-02", "09:00"); click(page, "[data-act='plan-save']")
    check(page.query_selector("#app-h #sp-s2026-12-02") is not None and "same time" in toast(page, "h") and len(log["updates"]) + len(log["appends"]) + len(log["deletes"]) == w0, "start and end the same: the picker stays open, says why, writes nothing")
    page.select_option("#app-h #sp-e2026-12-02", "17:15"); click(page, "[data-act='plan-save']"); settle(page, 20)
    r30, r02 = shift_row("2026-11-30")[1], shift_row("2026-12-02")[1]
    check(r30[2] == "Special" and span(r30) == "07:30-13:30" and len(r30) == 5, "Shifts: Nov 30 Special 7:30 to 1:30 (%s)" % (r30,))
    check(r02 and r02[2] == "Special" and span(r02) == "09:00-17:15", "and Dec 2 Special 9:00 to 5:15")
    check(ev_span(events()["jvshifth20261130"]) == "11-30 07:30-13:30" and events()["jvshifth20261130"]["summary"] == "Haley: Special", "calendar: Haley: Special, the right hours")
    check(TABS["Shift Types"] == types0, "Shift Types isn't touched")
    page.clock.run_for(46000); settle(page, 20)
    d30 = page.evaluate("() => { var d = window.__lv.db._docs['household/main/profiles/h/days/2026-11-30']; return d && [d.shift, d.spec]; }")
    check(d30 == ["special", {"s": "07:30", "e": "13:30"}], "a fresh read gives her wheel the same hours (%s)" % d30)
    w0 = len(log["updates"]) + len(log["appends"]) + len(log["deletes"])
    planner(page); click(page, "[data-act='plan-save']"); settle(page, 10)
    check(len(log["updates"]) + len(log["appends"]) + len(log["deletes"]) == w0, "opening and saving with no change writes nothing")
    planner(page); page.select_option("#app-h #sp-e2026-11-30", "14:00"); click(page, "[data-act='plan-save']"); settle(page, 20)
    check(span(shift_row("2026-11-30")[1]) == "07:30-14:00" and ev_span(events()["jvshifth20261130"]) == "11-30 07:30-14:00", "changing only its hours updates the sheet and the calendar")
    page.evaluate("document.querySelector('#app-h #undo-btn').click()"); settle(page, 20)
    check(span(shift_row("2026-11-30")[1]) == "07:30-13:30", "undo puts the hours back")
    # a past Special: Work and drives use its hours, and the day editor keeps it
    planner(page); click(page, "[data-act='plan-past']"); click(page, "[data-pk='2026-11-26|special']")
    page.select_option("#app-h #sp-s2026-11-26", "07:30"); page.select_option("#app-h #sp-e2026-11-26", "13:30"); click(page, "[data-act='plan-save']"); settle(page, 24)
    want26 = ["Commute 07:15-07:30", "Commute 13:30-13:45", "Work 07:30-13:30"]
    check(hsum("2026-11-26") == want26, "a past Special rewrites its Work and drives (%s)" % hsum("2026-11-26"))
    page.evaluate("document.querySelector('#app-h #recent [data-edit=\"2026-11-26\"]').click()"); settle(page, 4)
    page.click("#app-h #sheet-root .btn.primary >> nth=0"); settle(page, 24)
    check(shift_row("2026-11-26")[1][2] == "Special" and hsum("2026-11-26") == want26, "saving that day in the day editor keeps its hours")
    planner(page); click(page, "[data-pk='2026-11-30|0']"); click(page, "[data-pk='2026-12-02|-1']"); click(page, "[data-act='plan-save']"); settle(page, 20)
    check(shift_row("2026-11-30")[1][2] == "Open Mach" and shift_row("2026-12-02")[1] is None, "Special changes back to a normal type, or Off")
    check(page.evaluate("() => document.querySelector('#app-h #banner').hidden"), "no sheet problems reported")

    check(not page._errs, "no script errors (%s)" % page._errs)
    page.screenshot(path=SHOTS + "/m4-haley-end.png", full_page=True)
    ctx.close()

    check(set(CAL["who"]) == {"haley.test@example.com", "jensen.test@example.com"}, "either phone keeps the calendar")
    check(not log["formula"], "no write ever touched a formula column: %s" % log["formula"])
    check(not [a for a in log["appends"] if a[0] == "Shifts" and len(a[2]) != 5], "every new Shifts row is A to E only")
    check(not [a for a in log["appends"] if a[0] == "Time Log" and len(a[2]) > 17], "Time Log rows stay within A to Q")
    check(not log["other"], "no unexpected API calls: %s" % log["other"])
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
