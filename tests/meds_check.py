"""meds_check.py: Haley's meds and vitamins (Dec 1, 2026). Also: her water dots glow blue (--wtr). The pill in the top-left corner of her wheel
toggles today's meds: Daily G on her row ("Yes" or blank), her one tier-1 box, which gates her
napkin. The Meal prep dumpling is at the bottom left, just above NEXT SHIFT. Checks the
sheet writes, reading back, untick, the day editor's checkbox, Jensen's phone being blocked, the
layout at 360 and 390 px, and that no formula column is written.

Uses the stand-in sheet and harness copied from storage_check.py (which copied save_check.py).

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/meds_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 11, 28, 8, 30, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
FAKE = json.load(open("/tmp/fake-sheet.json"))
TABS = FAKE["tabs"]
TABS["Daily"][0] = ["Date", "Person", "Water (oz)", "PTO used (h)", "Month", "Hour bank end (h)", "Meds", "Vitamins", "Workouts"]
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
    before_g = g_of(TODAY)
    water_before = (hrow(TODAY) or [None, None, ""])[2]

    # --- 1. Haley taps the pill ---
    ctx, page = open_as(Hy)
    check(pill(page) == "Mark meds taken", "Haley's wheel: the pill is in the corner, not taken yet (%r)" % pill(page))
    on0 = tier1_on(page)
    n_app, n_upd = len(log["appends"]), len(log["updates"])
    page.click('#app-h #dial [data-do="med"]'); settle(page, 8)
    check(g_of(TODAY) == "Yes", "tap: Haley's Daily row for today has G = Yes (%r)" % (hrow(TODAY),))
    check((hrow(TODAY) or [None, None, ""])[2] == water_before, "her water (C) is unchanged (%r)" % ((hrow(TODAY) or [])[2:3],))
    check(pill(page) == "Meds taken, tap to undo", "the pill shows taken")
    check(tier1_on(page) == on0 + 1, "her napkin unlocks (%d -> %d)" % (on0, tier1_on(page)))
    wrote = log["appends"][n_app:] + [("upd",) + u for u in log["updates"][n_upd:]]
    check(len(wrote) == 1, "exactly one write: %s" % wrote)
    check(not toast(page, "h"), "no error toast (%r)" % toast(page, "h"))
    page.screenshot(path=SHOTS + "/med-h-390-on.png")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # --- 2. a fresh open reads it back ---
    ctx, page = open_as(Hy)
    check(pill(page) == "Meds taken, tap to undo", "a fresh open on Haley's phone reads it back from G")
    # --- 3. untick ---
    page.click('#app-h #dial [data-do="med"]'); settle(page, 8)
    check(g_of(TODAY) in (None, ""), "second tap: G is blank again or the empty row is gone (%r)" % (hrow(TODAY),))
    if water_before not in ("", None): check(hrow(TODAY) is not None, "the row stays because it still has water")
    check(pill(page) == "Mark meds taken" and tier1_on(page) == on0, "the pill and tier-1 box are off again")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # --- 4. Jensen's phone: can see it, can't tap it ---
    ctx, page = open_as(J)
    page.click("button[data-view='h']"); settle(page, 4)
    n = len(log["appends"]) + len(log["updates"]) + len(log["deletes"])
    page.click('#app-h #dial [data-do="med"]'); settle(page, 6)
    check(len(log["appends"]) + len(log["updates"]) + len(log["deletes"]) == n and g_of(TODAY) in (None, ""), "Jensen's phone: tapping Haley's pill writes nothing")
    check("wheel" in toast(page, "h").lower() or "wheel" in page.evaluate("document.body.innerText").lower(), "and says it's Haley's wheel")
    check(pill(page, "j") is None, "Jensen's own wheel has no pill")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # --- 5. the day editor's checkbox (yesterday) ---
    YEST = (NOW - timedelta(days=1)).strftime("%Y-%m-%d")
    ctx, page = open_as(Hy)
    page.evaluate("() => document.querySelector('#app-h #add-day').click()"); settle(page, 2)
    page.evaluate("(v) => { var e = document.querySelector('#app-h #pick-date'); e.value = v; document.querySelector(\"#app-h [data-act='pick']\").click(); }", YEST); settle(page, 2)
    check(page.evaluate("() => !!document.querySelector('#app-h #sh-med')"), "Recent days editor has a Meds checkbox")
    page.evaluate("() => { document.querySelector('#app-h #sh-med').checked = true; document.querySelector(\"#app-h [data-act='save']\").click(); }"); settle(page, 10)
    check(g_of(YEST) == "Yes", "saving yesterday with Meds ticked writes G = Yes on yesterday's row (%r)" % (hrow(YEST),))
    check(g_of(TODAY) in (None, ""), "today is untouched")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # --- 5b. vitamins: the orange slice, yes/no only (Daily H), not a tier-1 box ---
    ctx, page = open_as(Hy)
    check(orange(page) == "Mark vitamins taken", "Haley's wheel: the orange slice is there, not taken yet (%r)" % orange(page))
    on0 = tier1_on(page); g0 = g_of(TODAY)
    n_app, n_upd = len(log["appends"]), len(log["updates"])
    page.click('#app-h #dial [data-do="vit"]'); settle(page, 8)
    check(h_of(TODAY) == "Yes", "tap: today's Daily row has H = Yes (%r)" % (hrow(TODAY),))
    check((g_of(TODAY) or "") == (g0 or ""), "meds (G) untouched (%r -> %r)" % (g0, g_of(TODAY)))
    check(len(log["appends"]) + len(log["updates"]) - n_app - n_upd == 1, "exactly one write")
    check(tier1_on(page) == on0, "no tier-1 box changes (vitamins are not tier 1)")
    check(orange(page) == "Vitamins taken, tap to undo", "the slice shows taken")
    page.screenshot(path=SHOTS + "/vit-h-390-orange.png")
    ctx.close()
    ctx, page = open_as(Hy)
    check(orange(page) == "Vitamins taken, tap to undo", "a fresh open reads vitamins back from H")
    page.click('#app-h #dial [data-do="vit"]'); settle(page, 8)
    check(h_of(TODAY) in (None, ""), "second tap clears H (%r)" % (hrow(TODAY),))
    page.evaluate("() => document.querySelector('#app-h #add-day').click()"); settle(page, 2)
    page.evaluate("(v) => { var e = document.querySelector('#app-h #pick-date'); e.value = v; document.querySelector(\"#app-h [data-act='pick']\").click(); }", YEST); settle(page, 2)
    check(page.evaluate("() => !!document.querySelector('#app-h #sh-vit')"), "Recent days editor has a Vitamins checkbox too")
    page.evaluate("() => { document.querySelector('#app-h #sh-vit').checked = true; document.querySelector(\"#app-h [data-act='save']\").click(); }"); settle(page, 10)
    check(h_of(YEST) == "Yes" and g_of(YEST) == "Yes", "saving yesterday with Vitamins ticked writes H and keeps G (%r)" % (hrow(YEST),))
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    ctx, page = open_as(J)
    page.click("button[data-view='h']"); settle(page, 4)
    n = len(log["appends"]) + len(log["updates"]) + len(log["deletes"])
    page.click('#app-h #dial [data-do="vit"]'); settle(page, 6)
    check(len(log["appends"]) + len(log["updates"]) + len(log["deletes"]) == n, "Jensen's phone: tapping her orange slice writes nothing")
    check(orange(page, "j") is None, "Jensen's own wheel has no orange slice")
    ctx.close()

    # --- 5c. workouts: three little weights, lit for the last 7 days (Daily I, a count per day; Jan 2 2027) ---
    def weights(page, w="h"): return page.evaluate("(w) => Array.from(document.querySelectorAll('#app-' + w + ' #dial [data-do^=\"wo:\"]')).map(g => g.getAttribute('data-do') === 'wo:lit' ? 1 : 0)", w)
    def i_of(key):
        r = hrow(key); return r[8] if r and len(r) > 8 and r[8] != "" else None
    def hit(page, n): page.click('#app-h #dial [data-do^="wo:"] >> nth=%d' % n); settle(page, 8)
    day = lambda n: (NOW - timedelta(days=n)).strftime("%Y-%m-%d")   # NOW is Saturday Nov 28: Mon 23 is 5 back, Wed 25 is 3, Fri 27 is 1
    hold = copy.deepcopy(TABS["Daily"])
    def plan(*ks): TABS["Daily"][:] = copy.deepcopy(hold) + [[key_ser(k), "Haley", "", "", "", "", "", "", 1] for k in ks]
    mon, wed, fri = "2026-11-23", "2026-11-25", "2026-11-20"   # fri = the Friday before
    wed0 = "2026-11-18"; at = lambda k, h=8: datetime.strptime(k, "%Y-%m-%d").replace(hour=h, tzinfo=LA)
    for done, when, want, why in (((wed0, fri), mon, 2, "on pace, Monday morning, today's still to do"), ((wed0, fri, mon), mon, 3, "Monday's done"), ((wed0, fri, mon), "2026-11-24", 3, "Tuesday, a rest day: all stay lit"),
                                  ((wed0, fri, mon), wed, 2, "Wednesday morning"), ((wed0, fri), wed, 1, "Monday missed, Wednesday morning: 2 behind"), ((wed0, fri, mon, wed), "2026-11-29", 2, "Friday missed, Sunday"), ((), wed, 0, "nothing in 7 days")):
        plan(*done); ctx, page = open_as(Hy, at=at(when)); check(sum(weights(page)) == want and weights(page) == [1] * want + [0] * (3 - want), "%s: %d lit (%s)" % (why, want, weights(page))); ctx.close()
    plan(mon, wed); ctx, page = open_as(Hy)
    check(weights(page) == [1, 1, 0], "Saturday after Monday and Wednesday: 2 lit"); page.screenshot(path=SHOTS + "/weights.png")
    t1 = tier1_on(page); n0 = len(log["appends"]) + len(log["updates"]); hit(page, 2)
    check(i_of(TODAY) == 1 and weights(page) == [1, 1, 1], "tapping the grey one logs a workout today (%r)" % (hrow(TODAY),))
    check(len(log["appends"]) + len(log["updates"]) - n0 == 1 and tier1_on(page) == t1, "one write, no tier-1 change")
    page.clock.run_for(46000); settle(page, 20); check(weights(page) == [1, 1, 1], "a fresh read shows the same")
    hit(page, 0); check(i_of(TODAY) is None and i_of(mon) == 1 and i_of(wed) == 1 and weights(page) == [1, 1, 0], "tapping a lit one takes today's back, never an earlier day's")
    page.evaluate("document.querySelector('#app-h #undo-btn').click()"); settle(page, 10); check(i_of(TODAY) == 1, "Undo brings it back")
    page.click('#app-h #dial [data-do="med"]'); settle(page, 8); page.click('#app-h #dial [data-do="med"]'); settle(page, 8)
    check(i_of(TODAY) == 1, "ticking and unticking the pill keeps the workout"); hit(page, 0)
    page.evaluate("() => document.querySelector('#app-h #add-day').click()"); settle(page, 2)
    page.evaluate("(v) => { var e = document.querySelector('#app-h #pick-date'); e.value = v; document.querySelector(\"#app-h [data-act='pick']\").click(); }", day(1)); settle(page, 2)
    page.fill("#app-h #sh-wo", "1"); page.click("#app-h [data-act='save'] >> nth=0"); settle(page, 10)
    check(i_of(day(1)) == 1 and g_of(day(1)) == "Yes" and weights(page) == [1, 1, 1], "a forgotten workout can be added in the day editor (%r)" % (hrow(day(1)),))
    hit(page, 1); check(i_of(TODAY) == 1 and weights(page) == [1, 1, 1] and "logged for today" in toast(page, "h"), "with all 3 lit, a tap still logs an extra one and says so (%r)" % toast(page, "h"))
    gap = page.evaluate("() => { var b = Array.from(document.querySelectorAll('#app-h #dial [data-do^=\"wo:\"] > circle')).map(c => { var r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width / 2]; }); return Math.min(Math.hypot(b[0][0]-b[1][0], b[0][1]-b[1][1]) - b[0][2] - b[1][2], Math.hypot(b[1][0]-b[2][0], b[1][1]-b[2][1]) - b[1][2] - b[2][2]); }")
    check(gap >= 0, "the weights' tap areas don't overlap (%.1f px)" % gap)
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    ctx, page = open_as(J); page.click("button[data-view='h']"); settle(page, 4); n = len(log["appends"]) + len(log["updates"]) + len(log["deletes"])
    check(weights(page) == [1, 1, 1] and weights(page, "j") == [], "Jensen sees her weights; his own wheel has none")
    page.click('#app-h #dial [data-do^="wo:"] >> nth=2'); settle(page, 6)
    check(len(log["appends"]) + len(log["updates"]) + len(log["deletes"]) == n, "and tapping them on his phone writes nothing"); ctx.close()

    # --- 6. layout at phone width, light and dark ---
    for width in (360, 390):
        for theme in ("light", "dark"):
            ctx, page = open_as(Hy, width=width, theme=theme)
            bx = boxes(page)
            gl = water_glow(page)
            m = re.match(r"rgb\((\d+), (\d+), (\d+)\)", gl or "")
            check(m and int(m.group(3)) > int(m.group(1)) + 60, "%d %s: her water dots glow blue (%s)" % (width, theme, gl))
            ob = page.evaluate("() => { var e = document.querySelector('#app-h #dial [data-do=\"vit\"]'), r = e.getBoundingClientRect(), p = document.querySelector('#app-h #dial [data-do=\"med\"]').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, pr: p.right, pt: p.top }; }")
            check(ob["l"] > ob["pr"] - 20 and ob["t"] < ob["pt"] - 15, "%d %s: the orange slice sits up and to the right of the pill, along the ring" % (width, theme))
            arc = page.evaluate("() => { var d = document.querySelector('#app-h #dial').getBoundingClientRect(), k = d.width / d.height, f = s => { var r = document.querySelector('#app-h #dial ' + s + ' > circle'); return Math.hypot(+r.getAttribute('cx') - 170, +r.getAttribute('cy') - 170); }; return [f('[data-do=med]'), f('[data-do=vit]'), f('[data-do^=\"wo:\"]')]; }")
            check(max(arc) - min(arc) < 0.5, "%d %s: pill, slice and weights are all the same distance from the center (%s)" % (width, theme, arc))
            gaps = page.evaluate("""() => { var D = document.querySelector('#app-h #dial'), k = D.getBoundingClientRect().width / 340;
              function dr0() { return D.getBoundingClientRect(); }
              function cc(s) { var c = D.querySelector(s + ' > circle').getBoundingClientRect(); return [c.left + c.width / 2, c.top + c.height / 2, c.width / 2]; }
              function wc(n) { var t = /translate\\(([\\d.]+) ([\\d.]+)\\)/.exec(D.querySelector('[data-do="water:' + n + '"]').getAttribute('transform')); return [+t[1], +t[2]]; }
              var m = cc('[data-do="med"]'), v = cc('[data-do="vit"]'), a = wc(2), b = wc(4), box = D.querySelector('[data-do="water:2"] rect'), dot = D.querySelector('[data-do="water:2"] .hud-dot');
              var r = q => Math.hypot(q[0] - 170, q[1] - 170), turn = Math.acos(((a[0] - 170) * (b[0] - 170) + (a[1] - 170) * (b[1] - 170)) / (r(a) * r(b)));
              var inner = 2 * (r(a) - +box.getAttribute('height') / 2) * Math.tan(turn / 2);   // room for one tap area at its tightest, the side toward the wheel
              var wk = D.querySelector('[aria-label^="Worked in"] text').getBoundingClientRect(), pc = D.querySelector('[aria-label^="Productive"] text').getBoundingClientRect(), dr = D.getBoundingClientRect();
              return { mv: Math.hypot(m[0] - v[0], m[1] - v[1]) - m[2] - v[2], ra: r(a), rb: r(b), mid: [[m, v].map(q => Math.atan2(-(q[1] - (dr0().top + 170 * k)), -(q[0] - (dr0().left + 170 * k))) * 180 / Math.PI), [a, b].map(q => Math.atan2(-(q[1] - 170), q[0] - 170) * 180 / Math.PI)].map(x => (x[0] + x[1]) / 2), hit: (inner - +box.getAttribute('width')) * k, sw1: +dot.getAttribute('width') * k, tall: +dot.getAttribute('height') * k, dotw: 24 * k,
                       top: wk.top - dr.top, right: Math.abs(wk.right - pc.right), size: Math.abs(wk.height - pc.height), clear: clear() };
              // a long week (38.5h): how far the number's box (down to its baseline) stays from the nearer water slot, in dial units
              function clear() {
                var t = D.querySelector('[aria-label^="Worked in"] text'), keep = t.firstChild.textContent; t.firstChild.textContent = '38.5'; var w = t.getBBox().width, best = 99;
                [[a, 2], [b, 4]].forEach(function (z) { var g = +/rotate\\(([\\d.]+)/.exec(D.querySelector('[data-do="water:' + z[1] + '"]').getAttribute('transform'))[1] * Math.PI / 180;
                  for (var u = -6; u <= 6; u += .5) { var x = z[0][0] + u * Math.cos(g), y = z[0][1] + u * Math.sin(g); best = Math.min(best, Math.hypot(Math.max(330 - w - x, 0), Math.max(y - 20, 0)) - 12.75); } });
                t.firstChild.textContent = keep; return best; } }""")
            check(gaps["mv"] >= 4, "%d %s: pill and slice tap areas don't touch (gap %.1f px)" % (width, theme, gaps["mv"]))
            check(abs(gaps["ra"] - 168) < 0.5 and abs(gaps["rb"] - 168) < 0.5 and gaps["hit"] >= 1, "%d %s: the two water slots follow the ring, tap areas don't touch (gap %.1f px at the tightest)" % (width, theme, gaps["hit"]))
            check(all(abs(x - 45) < 0.6 for x in gaps["mid"]), "%d %s: pill and slice, and the two waters, sit evenly around 45 degrees (%s)" % (width, theme, gaps["mid"]))
            check(gaps["top"] < 14 and gaps["right"] < 1 and gaps["size"] < 1 and gaps["clear"] >= 1.5, "%d %s: her work hours fill the top right corner, same size and edge as the %% below, clear of the water (%s)" % (width, theme, gaps))
            check(gaps["sw1"] > gaps["tall"] + 4 and abs(gaps["tall"] - gaps["dotw"]) < 0.6, "%d %s: each slot is wider than tall and as tall as the old dots (%.1f px)" % (width, theme, gaps["tall"]))
            ok = bx["pill"] and bx["ante"] and bx["ns"] and bx["shift"]
            check(ok, "%d %s: pill, dumpling and next shift all drawn" % (width, theme))
            if ok:
                top_left = bx["pill"]["t"] - bx["dial"]["t"] < 60 and bx["pill"]["l"] - bx["dial"]["l"] < 40
                check(top_left, "%d %s: the pill is in the upper left" % (width, theme))
                check(bx["ante"]["b"] <= bx["shift"]["t"] + 0.5 and bx["ante"]["t"] > bx["dial"]["t"] + (bx["dial"]["b"] - bx["dial"]["t"]) * 0.6,
                      "%d %s: the dumpling sits just above the next shift time, bottom left (dumpling bottom %.1f, shift top %.1f)" % (width, theme, bx["ante"]["b"], bx["shift"]["t"]))
                check(bx["shift"]["t"] - bx["ante"]["b"] < 20, "%d %s: and close to it (gap %.1f px)" % (width, theme, bx["shift"]["t"] - bx["ante"]["b"]))
            check(bx["sw"] <= bx["vw"], "%d %s: nothing wider than the screen" % (width, theme))
            page.evaluate("() => { document.querySelector('#app-h #dial [aria-label^=\"Worked in\"] text').firstChild.textContent = '38.5'; }")
            page.screenshot(path=SHOTS + "/med-h-%d-%s.png" % (width, theme))
            check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    jg = [r for _, r in rows_of("Daily", "Jensen") if any(len(r) > i and r[i] not in ("", None) for i in (6, 7, 8))]
    check(not jg, "Jensen's Daily rows never get a G, H or I value: %s" % jg)
    check(not log["formula"], "no write ever touched a formula column: %s" % log["formula"])
    check(not log["other"], "no unexpected API calls: %s" % log["other"])
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
