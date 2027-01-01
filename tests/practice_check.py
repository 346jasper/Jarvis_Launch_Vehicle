"""practice_check.py: the Both tab is practice mode (Dec 31, 2026). Either of us can tap both wheels there, locks open, and nothing
reaches the sheet or the real wheels: not on leaving, not through Undo, not through a save still waiting in line. A real tap made
just before opening the tab still saves.
Uses the stand-in sheet and harness copied from tiers_check.py.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/practice_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 11, 28, 8, 30, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
FAKE = json.load(open("/tmp/fake-sheet.json"))
TABS = FAKE["tabs"]
TABS["Daily"][0] = ["Date", "Person", "Water (oz)", "PTO used (h)", "Month", "Hour bank end (h)", "Meds", "Vitamins"]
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


def hrow(key):
    rs = [r for _, r in rows_of("Daily", "Haley") if isinstance(r[0], (int, float)) and int(r[0]) == key_ser(key)]
    return rs[0] if rs else None
def g_of(key):
    r = hrow(key); return (r[6] if r and len(r) > 6 else "") if r else None
def h_of(key):
    r = hrow(key); return (r[7] if r and len(r) > 7 else "") if r else None
def orange(page, w="h"):
    return page.evaluate("(w) => { var g = document.querySelector('#app-' + w + ' #dial [data-do=\"vit\"]'); return g ? g.getAttribute('aria-label') : null; }", w)
def water_glow(page):
    return page.evaluate("""() => { var d = document.querySelector('#app-h #dial .hud-dot'); if (!d) return null; d.classList.add('on'); var c = getComputedStyle(d).fill; d.classList.remove('on'); return c; }""")
def pill(page, w="h"):
    return page.evaluate("(w) => { var g = document.querySelector('#app-' + w + ' #dial [data-do=\"med\"]'); return g ? g.getAttribute('aria-label') : null; }", w)
def tier1_on(page):   # meds are her whole tier 1 (Dec 31, 2026): 1 when her napkin is unlocked
    return page.evaluate("() => document.querySelector('#app-h #dial .seg.locked[data-do=\"napkin\"]') ? 0 : 1")
def boxes(page):
    return page.evaluate("""() => { var d = document.querySelector('#app-h #dial');
      function bb(e) { var r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }
      var pill = d.querySelector('[data-do="med"]'), ante = d.querySelector('[aria-label*="eal prep done"], [aria-label*="o meal prep"]'),
          ns = Array.from(d.querySelectorAll('text')).filter(t => t.textContent === 'NEXT SHIFT')[0], shift = ns && ns.previousElementSibling, db = bb(d);
      return { dial: db, pill: pill && bb(pill), ante: ante && bb(ante), ns: ns && bb(ns), shift: shift && bb(shift), vw: window.innerWidth, sw: document.documentElement.scrollWidth }; }""")

TODAY = NOW.strftime("%Y-%m-%d")
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(at=NOW, width=390, theme=None):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 844}, device_scale_factor=2, color_scheme=theme or "light")
        ctx.route("**/*", handle)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=at)
        return ctx, page
    def open_as(email, at=NOW, width=390, rounds=16, theme=None):
        state["email"] = email
        ctx, page = new_page(at, width, theme)
        page.goto(URL); page.clock.run_for(1500); page.click("#lv-signin"); settle(page, rounds)
        return ctx, page
    J, Hy = "jensen.test@example.com", "haley.test@example.com"

    CLEAN = copy.deepcopy(TABS)
    def reset(boxes=0, acts=(), med=False):
        for k in TABS: TABS[k][:] = copy.deepcopy(CLEAN[k])
        TABS["Napkin Log"][1:] = [[key_ser(TODAY)] + [key_ser(TODAY) + .3] * boxes + [""] * (15 - boxes)] if boxes else []
        TABS["Time Log"][1:] = [[key_ser(k), who, a, key_ser(k) + .25, key_ser(k) + .25 + mins / 1440] for (k, who, a, mins) in acts]
        TABS["Daily"][1:] = [[key_ser(TODAY), "Haley", "", "", "", "", "Yes"]] if med else []
    def day(n): return (NOW - timedelta(days=n)).strftime("%Y-%m-%d")
    def labels(page, w="h"): return page.evaluate("(w) => Array.from(document.querySelectorAll('#app-' + w + ' #dial [aria-label]')).map(e => e.getAttribute('aria-label'))", w)
    def dos(page, w="h"): return page.evaluate("(w) => Array.from(document.querySelectorAll('#app-' + w + ' #dial [data-do]')).map(e => e.getAttribute('data-do'))", w)
    def acts(who, a): return [r for _, r in rows_of("Time Log", who) if r[2] == a]
    def state_text(page, w="h"): return page.evaluate("(w) => document.querySelector('#app-' + w + ' #dial-state').textContent", w)
    J, Hy = "jensen.test@example.com", "haley.test@example.com"


    DATA = ("Time Log", "Napkin Log", "Daily", "Shifts", "Shift Types", "Settings")
    def snap(): return json.dumps({k: TABS[k] for k in DATA})
    def view(page, v): page.click(".tabs button[data-view='%s']" % v)
    def shown(page): return page.evaluate("() => !document.querySelector('#lv-practice').hidden")
    def dialtext(page, w): return page.evaluate("(w) => document.querySelector('#app-' + w + ' #dial').textContent", w)
    for who, email, own in (("Jensen", J, "j"), ("Haley", Hy, "h")):
        reset(); ctx, page = open_as(email); settle(page, 10)
        was, n0 = snap(), (len(log["updates"]), len(log["appends"]), len(log["deletes"]), len(log["other"]))
        real = {w: dialtext(page, w) for w in "jh"}
        check(not shown(page), "%s's own tab: no practice note" % who)
        view(page, "both"); settle(page, 4)
        check(shown(page), "%s: the Both tab says Practice mode" % who)
        # Jensen's wheel
        page.click('#app-j #dial [data-do="napkin"]'); settle(page, 2)
        check(state_text(page, "j") == "House check" and "Practice" in toast(page, "j"), "%s, J wheel: the locked napkin opens, and says it's normally locked" % who)
        tap(page, "j", "napnext"); settle(page, 2); check(state_text(page, "j") == "Schedule", "J: Next goes to Schedule")
        tap(page, "j", "napend"); settle(page, 2)
        for first, subs in (("exercise", ["exercise:bike", "exercise:yoga"]), ("commute", ["commute:bike", "commute:drive"])):
            tap(page, "j", first); settle(page, 1); d = dos(page, "j")
            check(all(x in d for x in subs), "J: %s opens its menu" % first); tap(page, "j", "back"); settle(page, 1)
        tap(page, "j", "work"); settle(page, 1); check("clockout" in dos(page, "j"), "J: Work clocks in"); tap(page, "j", "sleep"); settle(page, 1)
        check(state_text(page, "j") == "Asleep", "J: Sleep"); tap(page, "j", "awake"); settle(page, 1)
        # Haley's wheel
        page.click('#app-h #dial [data-do="cafe"]'); settle(page, 1)
        check("sched" in dos(page) and "Practice" in toast(page, "h"), "H: locked Cafecito opens its menu"); tap(page, "h", "lord"); settle(page, 1)
        check(state_text(page) == "Lord Time", "H: Lord Time runs"); tap(page, "h", "stop"); settle(page, 1)
        page.click('#app-h #dial [data-do="med"]'); page.click('#app-h #dial [data-do="water:2"]'); settle(page, 1)
        tap(page, "h", "napkin"); settle(page, 1); page.click('#app-h [data-do="room:0"]'); settle(page, 2)
        check("on" in page.evaluate("() => document.querySelector('#app-j #dial').parentNode && document.querySelector('#app-h [data-do=\"room:0\"]').className"), "H: a room ticks")
        tap(page, "h", "work"); settle(page, 1)
        check(page.evaluate("() => document.querySelector('#app-h #sheet-root').children.length") > 0, "H: Work opens her shift planner")
        page.evaluate("() => { var s = document.querySelectorAll('#app-h #sheet-root select'); s.forEach(function (x) { if (x.options.length > 1) { x.selectedIndex = x.options.length - 1; x.dispatchEvent(new Event('change', { bubbles: true })); } }); var b = document.querySelector(\"#app-h [data-act='plan-save']\"); if (b) b.click(); }"); settle(page, 3)
        page.clock.run_for(70000); settle(page, 6)   # a sheet read comes and goes meanwhile
        # leave in the same instant as a tap, so its save is still waiting
        page.evaluate("""() => { function tp(w, n) { var dial = document.querySelector('#app-' + w + ' #dial'), g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('data-do', n); dial.appendChild(g); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
          tp('j', 'lord'); tp('h', 'meals'); tp('j', 'water:3'); document.querySelector(".tabs button[data-view='%s']").click(); }""" % own)
        settle(page, 20); page.clock.run_for(70000); settle(page, 10)
        check(snap() == was and n0 == (len(log["updates"]), len(log["appends"]), len(log["deletes"]), len(log["other"])), "%s: not one cell of the sheet changed, and no write was even tried" % who)
        check(not shown(page), "%s: the note is gone on the way out" % who)
        check({w: dialtext(page, w) for w in "jh"} == real, "%s: both wheels show the real day again" % who)
        check(page.evaluate("() => document.querySelector('#app-j #undo-row').hidden && document.querySelector('#app-h #undo-row').hidden"), "%s: no practice step left to undo" % who)
        check(page.evaluate("() => !document.querySelector('#app-h #sheet-root').children.length"), "%s: no practice sheet left open" % who)
        # the real wheel still saves afterwards, and the other one is still view only
        tap(page, own, "meals"); settle(page, 8)
        check(len(acts(who, "Meal prep")) == 1, "%s: back on the own tab, a tap saves again" % who)
        oth = "h" if own == "j" else "j"; other = "Haley" if own == "j" else "Jensen"
        view(page, oth); settle(page, 2); tap(page, oth, "meals"); settle(page, 6)
        check(not acts(other, "Meal prep"), "%s: %s's own tab is still view only" % (who, other))
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

        # a real tap, then Both at once, with a slow sheet: the real tap still saves, the practice one doesn't
        reset(); ctx, page = open_as(email); settle(page, 6); state["slow"] = 0.3
        page.evaluate("""([w]) => { function tp(n) { var dial = document.querySelector('#app-' + w + ' #dial'), g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('data-do', n); dial.appendChild(g); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
          tp('meals'); tp('water:2'); document.querySelector(".tabs button[data-view='both']").click(); setTimeout(function () { tp('lord'); }, 50); }""", [own]); settle(page, 20); state["slow"] = 0
        view(page, own); settle(page, 10)
        check(len(acts(who, "Meal prep")) == 1 and not acts(who, "Lord Time"), "%s: a real tap just before opening Both is saved; the practice tap after it isn't" % who)
        check([r for _, r in rows_of("Daily", who) if int(r[0]) == key_ser(TODAY) and r[2] == 48], "%s: and so is the water tap queued behind it (%s)" % (who, rows_of("Daily", who)))
        check(state_text(page, own) == "Meal prep", "%s: the real wheel shows it running" % who)
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    for width, theme in ((360, "light"), (390, "dark")):
        reset(5); ctx, page = open_as(J, width=width, theme=theme); view(page, "both"); settle(page, 4)
        check(page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth"), "%d %s: nothing wider than the screen" % (width, theme))
        page.screenshot(path=SHOTS + "/practice-%d-%s.png" % (width, theme)); ctx.close()
    check(not log["formula"] and not log["other"], "no formula column written, no unexpected calls")
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
