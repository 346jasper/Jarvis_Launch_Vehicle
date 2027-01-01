"""editor_check.py: the day editor's time picker rounds a start up and an end down to 5 minutes (Jan 1, 2027), so editing one entry
never makes it overlap the one it touches; a time nobody moved stays exact. Also Jensen's hour bank on the page: 8 h a weekday,
1 h a weekend day from Jan 4, 2027.
Uses the stand-in sheet and harness copied from tiers_check.py.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/editor_check.py"""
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


    K = day(1)
    def t(h, m, s=0): return (h * 3600 + m * 60 + s) / 86400
    def near(a, b): return abs(a - b) < 0.6 / 86400
    def setup(rows, who="Jensen"):
        reset(); TABS["Time Log"][1:] = [[key_ser(K), who, a, key_ser(K) + s, key_ser(K) + e] for a, s, e in rows]
    def edit(page, w, pick, **wheels):   # open the day, open the nth entry's times, move the named wheels, Save, Save
        page.evaluate("([w, k]) => document.querySelector('#app-' + w + ' [data-edit=\"' + k + '\"]').click()", [w, K]); settle(page, 2)
        page.evaluate("([w, n]) => document.querySelectorAll('#app-' + w + ' .etime')[n].click()", [w, pick]); settle(page, 2)
        shown = page.evaluate("(w) => ['psh','psm','psa','peh','pem','pea'].map(i => +document.querySelector('#app-' + w + ' #' + i).dataset.idx)", w)
        for i, v in wheels.items(): page.evaluate("([w, i, v]) => { document.querySelector('#app-' + w + ' #' + i).scrollTop = v * 40; }", [w, i, v])
        page.click("#app-%s [data-act='pk-save']" % w); settle(page, 2); page.click("#app-%s [data-act='save']" % w); settle(page, 10)
        err = page.evaluate("(w) => { var e = document.querySelector('#app-' + w + ' #sheet-err'); return e ? e.textContent : null; }", w)
        return shown, err
    def times(who): return sorted((r[3] - key_ser(K), r[4] - key_ser(K), r[2]) for _, r in rows_of("Time Log", who) if r[2] not in ("Work", "Commute"))   # her phone also fills in Work and Drive rows for passed shifts

    for who, email, w, a1, a2 in (("Jensen", J, "j", "Lord Time", "Exercise"), ("Haley", Hy, "h", "Lord Time", "Meal prep")):
        mid = t(12, 3, 20)   # switched tasks at 12:03:20: the second starts the moment the first ends
        base = [(a1, t(11, 31, 10), mid), (a2, mid, t(13, 2, 40))]
        setup(base, who); ctx, page = open_as(email)
        sh, err = edit(page, w, 1, pem=6)   # the next task: move only its end, to 1:30
        got = times(who)
        check(sh[:2] == [11, 1], "%s: 12:03:20 start shows as 12:05" % who)
        check(err is None and near(got[1][0], t(12, 5)) and near(got[1][1], t(13, 30)), "%s: editing the next task saves with no overlap, 12:05 to 1:30 (%s)" % (who, err))
        check(near(got[0][0], t(11, 31, 10)) and near(got[0][1], mid), "%s: the task before it is untouched" % who); ctx.close()
        setup(base, who); ctx, page = open_as(email)
        sh, err = edit(page, w, 0, psm=5)   # the first task: move only its start, to 11:25
        got = times(who)
        check(sh[3:5] == [11, 0], "%s: 12:03:20 end shows as 12:00" % who)
        check(err is None and near(got[0][0], t(11, 25)) and near(got[0][1], t(12, 0)), "%s: editing the task before saves too, 11:25 to 12:00 (%s)" % (who, err)); ctx.close()
        setup(base, who); ctx, page = open_as(email)
        sh, err = edit(page, w, 1); got = times(who)
        check(err is None and near(got[1][0], mid) and near(got[1][1], t(13, 2, 40)), "%s: Save with nothing moved keeps the exact times" % who)
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    for s, e, want, why in ((t(12, 5), t(13, 0), [11, 1, 1, 0, 0, 1], "times already on a 5 stay put"), (t(12, 5, 1), t(12, 59, 59), [11, 2, 1, 11, 11, 1], "one second past a 5 goes to the next; one second short goes back"),
                            (t(12, 2), t(12, 8), [11, 1, 1, 11, 2, 1], "a 6 minute entry shows one 5 minute step, never nothing")):
        setup([("Exercise", s, e)]); ctx, page = open_as(J); sh, err = edit(page, "j", 0); check(sh == want, "%s (%s)" % (why, sh)); ctx.close()
    setup([("Exercise", t(22, 0), t(23, 0)), ("Lord Time", t(23, 57), 1 + t(0, 40))]); ctx, page = open_as(J)
    sh, err = edit(page, "j", 1, pem=10); got = times("Jensen")
    check(err is None and near(got[-1][0], 1.0) and near(got[-1][1], 1 + t(0, 50)), "11:57 PM rounds to midnight of the next day, not the same day's (%s)" % (got[-1],)); ctx.close()

    # the hour bank across the change, as the app fills in the missing days: no work logged at all
    reset(); start = TABS["Settings"][26]; was = start[1]; start[1] = key_ser("2026-12-30")
    when = NOW + timedelta(days=(key_ser("2027-01-11") - key_ser(TODAY)))
    ctx, page = open_as(J, at=when, rounds=40)
    f = {int(r[0]): r[5] for _, r in rows_of("Daily", "Jensen") if len(r) > 5}
    ends = [f.get(key_ser("2026-12-30") + n) for n in range(12)]
    check(ends == [-6, -12, -18, -24, -30, -38, -46, -54, -62, -70, -71, -72], "Daily F: 6 a day through Sun Jan 3, then 8 a weekday and 1 a weekend day (%s)" % ends)
    hud = page.evaluate("() => document.querySelector('#app-j #dial').textContent")
    check("-80.0h" in hud or "\u221280.0h" in hud, "and the wheel shows Monday's 8 on top, -80.0 (%s)" % hud[-60:]); ctx.close(); start[1] = was
    check(not log["formula"] and not log["other"], "no formula column written, no unexpected calls")
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
