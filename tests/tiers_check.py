"""tiers_check.py: Haley's three tiers and the Meal prep button (Dec 31, 2026). Meds unlock the napkin; any 5 of the 15
napkin boxes unlock Cafecito; Plan Time and Lord Time light up for any amount in the last 7 days. Both wheels time Meal prep
with its own button: no time limit, no jump to another task, and its napkin box still counts.
Uses the stand-in sheet and harness copied from meds_check.py.

Run: TZ=America/Los_Angeles node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/tiers_check.py"""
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

    reset(); ctx, page = open_as(Hy)
    d = dos(page)
    check([x for x in d if x in ("work", "napkin", "meals", "cafe", "exercise", "sleep")] == ["work", "napkin", "meals", "cafe"], "her wheel: Work, Napkin, Meal prep, Cafecito; no Exercise or Sleep (%s)" % d)
    check(page.evaluate("() => !document.querySelector('#app-h #set-sgood') && !/sleep/i.test(document.querySelector('#app-h').textContent)"), "no sleep anywhere on her page")
    check(page.evaluate("() => !document.querySelector('#app-h #dial').innerHTML.includes('undefined')"), "every part of the dial has a color")
    page.click('#app-h #dial [data-do="napkin"]'); settle(page, 4)
    check("meds" in toast(page, "h") and not acts("Haley", "House check"), "napkin is locked before meds, and says why (%r)" % toast(page, "h"))
    page.click('#app-h #dial [data-do="med"]'); settle(page, 8)
    page.click('#app-h #dial [data-do="napkin"]'); settle(page, 8)
    check(len(acts("Haley", "House check")) == 1, "meds alone unlock the napkin: House check starts")
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    for n in (0, 4, 5, 15):
        reset(n); ctx, page = open_as(Hy)
        page.click('#app-h #dial [data-do="cafe"]'); settle(page, 4); d = dos(page)
        if n < 5: check("sched" not in d and str(5 - n) + " more" in toast(page, "h"), "%d boxes: Cafecito stays locked (%r)" % (n, toast(page, "h")))
        else: check("sched" in d and "lord" in d, "%d boxes: Cafecito opens Plan Time and Lord Time" % n)
        if n == 5:
            tap(page, "h", "sched"); settle(page, 8)
            check(len(acts("Haley", "Plan Time")) == 1, "Plan Time starts and is saved (no meds needed for it)")
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    for (who, back, mins, lit) in (("Haley", 0, 6, True), ("Haley", 6, 6, True), ("Haley", 7, 90, False), ("Jensen", 1, 90, False)):
        reset(0, [(day(back), who, "Lord Time", mins)]); ctx, page = open_as(Hy); l = labels(page)
        check(("Lord Time: done in the last 7 days" in l) == lit and "Plan Time: not in the last 7 days" in l, "%s's %d min of Lord Time %d days ago: light %s, Plan Time off" % (who, mins, back, "on" if lit else "off"))
        ctx.close()

    for who, email, w in (("Jensen", J, "j"), ("Haley", Hy, "h")):
        reset(); ctx, page = open_as(email)
        page.click('#app-%s #dial [data-do="meals"]' % w); settle(page, 8)
        check(len(acts(who, "Meal prep")) == 1 and state_text(page, w) == "Meal prep", "%s: the Meal prep button starts a saved Meal prep row, napkin locked or not" % who)
        page.clock.run_for(95 * 60000); settle(page, 8)
        check(state_text(page, w) == "Meal prep" and len(acts(who, "Meal prep")) == 1, "%s: still running after 95 minutes (the old 1 hour limit is gone)" % who)
        # Google's sign-in lasts an hour, so after 95 minutes the phone is opened (signed in) again before ticking
        ctx.close(); ctx, page = open_as(email, at=NOW + timedelta(minutes=95))
        check(state_text(page, w) == "Meal prep", "%s: a fresh open still shows it running" % who)
        before = len(TABS["Time Log"])
        page.click('#app-%s [data-do="chk-meals"]' % w); settle(page, 10)
        nl = TABS["Napkin Log"]
        check(len(nl) == 2 and nl[1][12] not in ("", None) and sum(1 for v in nl[1][1:16] if v not in ("", None)) == 1, "%s: ticking it fills only Meal prep's napkin box (M)" % who)
        row = acts(who, "Meal prep")[0]
        check(len(row) > 4 and 94 < (row[4] - row[3]) * 1440 < 98, "%s: and ends the timer at about 95 minutes" % who)
        check(state_text(page, w) == "Momentum" and len(TABS["Time Log"]) == before, "%s: nothing else starts by itself" % who)
        other = "h" if w == "j" else "j"
        if w == "h": check("Meal prep done today" in labels(page), "the dumpling lights up")
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    for who, email, w in (("Jensen", J, "j"), ("Haley", Hy, "h")):   # the 3 hour limit
        reset(0, [(day(0), who, "Meal prep", 100)]); ctx, page = open_as(email)   # 100 min already done today
        page.click('#app-%s #dial [data-do="meals"]' % w); settle(page, 8)
        ctx.close(); ctx, page = open_as(email, at=NOW + timedelta(minutes=85))
        rows = acts(who, "Meal prep"); tot = sum((r[4] - r[3]) * 1440 for r in rows if len(r) > 4 and isinstance(r[4], float))
        check(len(rows) == 2 and abs(tot - 180) < 0.2 and state_text(page, w) == "Momentum" and not [r for r in TABS["Time Log"][1:] if r[2] not in ("Meal prep", "Work", "Commute")], "%s: meal prep ends itself at 3 hours for the day, and nothing else starts (%.1f min)" % (who, tot))
        page.click('#app-%s #dial [data-do="meals"]' % w); settle(page, 6)
        check(len(acts(who, "Meal prep")) == 2 and "used up" in toast(page, w), "%s: and can't be started again that day (%r)" % (who, toast(page, w)))
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    for who, email, w in (("Jensen", J, "j"), ("Haley", Hy, "h")):   # Change start on a running Meal prep (found by Jensen, Jan 1 2027)
        reset(); ctx, page = open_as(email)
        tap(page, w, "meals"); settle(page, 8); s0 = acts(who, "Meal prep")[0][3]
        tap(page, w, "startedit"); settle(page, 2)
        check(page.evaluate("(w) => !!document.querySelector('#app-' + w + ' #cs-in')", w), "%s: Change start opens while Meal prep runs" % who)
        page.click("#app-%s [data-cs-adj='-15']" % w); page.click("#app-%s [data-act='cs-save']" % w); settle(page, 8)
        m = acts(who, "Meal prep")
        check(len(m) == 1 and 14.9 < (s0 - m[0][3]) * 1440 < 16.1 and state_text(page, w) == "Meal prep", "%s: 15 minutes earlier is saved, and it keeps running (%.1f)" % (who, (s0 - m[0][3]) * 1440))
        ctx.close()
        # another task ended in the same minute this one started: Save without a change isn't an overlap
        reset(0, [(day(0), who, "Lord Time", 30)]); r = TABS["Time Log"][1]; n0 = key_ser(TODAY) + (NOW.hour * 60 + NOW.minute - 10 + 20 / 60) / 1440
        r[3], r[4] = n0 - 30 / 1440, n0; TABS["Time Log"].append([key_ser(TODAY), who, "Meal prep", n0])
        ctx, page = open_as(email); tap(page, w, "startedit"); settle(page, 2); page.click("#app-%s [data-act='cs-save']" % w); settle(page, 6)
        check(page.evaluate("(w) => !document.querySelector('#app-' + w + ' #cs-in')", w) and abs(acts(who, "Meal prep")[0][3] - n0) < 1e-7, "%s: Save with the time unchanged just closes, no false overlap" % who)
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # Recent days: shifts picked ahead don't push the past days off Haley's list (Jan 1 2027)
    reset(0, [(day(n), "Haley", "Lord Time", 20) for n in range(1, 6)])
    for n in range(1, 21): TABS["Shifts"].append([key_ser(day(-n)), "Haley", "Mid 1", key_ser(day(-n)) + 8 / 24, key_ser(day(-n)) + 16 / 24])
    ctx, page = open_as(Hy); ks = page.evaluate("() => Array.from(document.querySelectorAll('#app-h #recent [data-edit]')).map(b => b.getAttribute('data-edit'))")
    check(all(day(n) in ks for n in range(1, 6)) and max(ks) <= TODAY and len(ks) <= 14, "20 shifts ahead: Recent days still lists the past 5 and nothing later than today (%s)" % ks)
    check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    # Jensen's exercise box follows Settings B38
    def lit(page): return page.evaluate("() => Array.from(document.querySelectorAll('#app-j #dial path')).filter(p => (p.getAttribute('style') || '').indexOf('fill:var(--tier1)') >= 0).length")
    got = {}
    for v in ("", 40, 30, 50):
        reset(0, [(day(0), "Jensen", "Exercise", 42 if v == 50 else 35 if v else 41)])
        while len(TABS["Settings"]) < 38: TABS["Settings"].append(["Setting %d" % (len(TABS["Settings"]) + 1), ""])
        TABS["Settings"][37][1] = v; ctx, page = open_as(J); got[v] = lit(page)
        if v == 30:
            page.evaluate("() => { document.querySelectorAll('#app-j details').forEach(d => d.open = true); }"); page.fill("#app-j #set-cap", "10"); page.evaluate("() => document.querySelector('#app-j #set-cap').dispatchEvent(new Event('change', { bubbles: true }))"); settle(page, 1)
            check(lit(page) == got[v], "and it stays lit right after another setting is changed"); settle(page, 8)
            check(TABS["Settings"][12][1] == 10 and TABS["Settings"][37][1] == 30, "that change writes B13 only, never B38")
        check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()
    check(got[30] == got[40] + 1 and got[""] == got[40] + 1 and got[50] == got[40], "35 min lights the box at B38 = 30, not at 40; 42 min doesn't at 50; blank means 40 (%s)" % got)
    check(log["appends"] and not any(c == "" for _, _, cells in log["appends"] for c in cells), "new rows skip their blank cells, so the sheet keeps its date format there")

    def pct(page): return page.evaluate("() => [document.querySelector('#app-h #dial-timer').textContent, document.querySelector('#app-h #today-prod').textContent]")
    at = lambda h, m=0: NOW.replace(hour=h, minute=m)
    for acts0, when, want in (([(day(0), "Haley", "Lord Time", 75)], at(8, 30), "50%"),   # 6:00 to 7:15 of 6:00 to 8:30
                              ([(day(0), "Haley", "Lord Time", 450)], at(21, 0), "50%"), ([(day(0), "Haley", "Lord Time", 450)], at(23, 0), "50%"),   # 7.5 of 15 h; the evening after 9 costs nothing
                              ([(day(0), "Haley", "Lord Time", 900)], at(21, 30), "100%"), ([], at(5, 0), "–")):
        reset(0, acts0); ctx, page = open_as(Hy, at=when, rounds=10)
        check(pct(page) == [want, want], "Haley's momentum at %s with %s min logged: %s (%s)" % (when.strftime("%H:%M"), acts0[0][3] if acts0 else 0, want, pct(page))); ctx.close()
    # Jensen's sleep stands in for hers, in her percentage only (Jan 2 2027)
    def rows(*rs): reset(); TABS["Time Log"][1:] = [[key_ser(TODAY), who, a, key_ser(TODAY) + s / 24, key_ser(TODAY) + e / 24 if e is not None else ""] for who, a, s, e in rs]
    at = NOW.replace(hour=12, minute=0, second=0)   # 15 of the 24 hours since 9pm have passed
    for rs, want, why in (([("Jensen", "Sleep", -2, 6.5), ("Haley", "Meal prep", 9, 11)], "70%", "his 10pm to 6:30am (8.5 h) and her 2 h, over 15 h"),
                          ([("Jensen", "Sleep", -2, 6.5), ("Jensen", "Sleep", 9, 11)], "57%", "his daytime nap doesn't count for her"),
                          ([("Jensen", "Sleep", -2, 6.5), ("Haley", "Meal prep", 5.5, 7.5)], "63%", "an hour they share is counted once"),
                          ([("Jensen", "Sleep", -2, 6.5), ("Haley", "Sleep", 0, 6), ("Haley", "Meal prep", 9, 11)], "53%", "sleep of her own replaces his"),
                          ([("Haley", "Meal prep", 9, 11)], "33%", "no sleep from him: 6am to 9pm as before")):
        rows(*rs); before = copy.deepcopy(TABS["Time Log"]); ctx, page = open_as(Hy, at=at)
        check(pct(page) == [want, want], "%s: %s (%s)" % (why, want, pct(page)))
        if why.startswith("his 10pm"):
            check(page.query_selector("#app-h #week-chart .s-sleep") is None and "--slp" not in page.inner_html("#app-h #day-bar"), "no sleep is drawn on her charts")
            check([r for r in TABS["Time Log"] if r[1] != "Haley" or r[2] not in ("Work", "Commute")] == before and not [x for x in rows_of("Time Log", "Haley") if x[1][2] == "Sleep"], "and none is written for her")
            page.click(".tabs [data-view='both']"); settle(page, 6); check(pct(page) == [want, want], "the Both tab shows the same percentage (%s)" % pct(page))
        ctx.close()

    reset(0, [(day(0), "Haley", "Meal prep", 30)])
    ctx, page = open_as(J); page.click("button[data-view='h']"); settle(page, 4)
    check("Meal prep done today" in labels(page), "Jensen's phone shows her dumpling lit too")
    check("Exercise" in page.evaluate("() => document.querySelector('#app-j #dial').textContent"), "his wheel keeps Exercise and Sleep"); ctx.close()

    reset(0, [(day(1), "Haley", "Exercise", 30), (day(1), "Haley", "Sleep", 300)]); ctx, page = open_as(Hy)
    page.evaluate("(k) => document.querySelector('#app-h [data-edit=\"' + k + '\"]').click()", day(1)); settle(page, 2)
    check(sorted(page.evaluate("() => Array.from(document.querySelectorAll('#app-h .etype')).map(s => s.value)")) == ["exercise", "sleep"], "an old Exercise or Sleep entry keeps its type in the day editor")
    ctx.close()
    check(not log["formula"] and not log["other"], "no formula column written, no unexpected calls")
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
