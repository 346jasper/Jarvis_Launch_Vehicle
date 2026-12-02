"""meds_check.py: Haley's meds and vitamins (Dec 1, 2026). Also: her water dots glow blue (--wtr). The pill in the top-left corner of her wheel
toggles today's meds: Daily G on her row ("Yes" or blank), a fourth tier-1 box that gates her
napkin. The antelope (exercise light) moved to the bottom left, just above NEXT SHIFT. Checks the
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
def tier1_on(page):   # the four tier-1 pips: count the ones filled with the tier-1 color
    return page.evaluate("() => Array.from(document.querySelectorAll('#app-h #dial path')).filter(p => (p.getAttribute('style') || '').indexOf('fill:var(--tier1)') >= 0).length")
def boxes(page):
    return page.evaluate("""() => { var d = document.querySelector('#app-h #dial');
      function bb(e) { var r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }
      var pill = d.querySelector('[data-do="med"]'), ante = d.querySelector('[aria-label*="orked out"], [aria-label*="workout"]'),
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
    check(tier1_on(page) == on0 + 1, "one more tier-1 box is filled (%d -> %d)" % (on0, tier1_on(page)))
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

    # --- 6. layout at phone width, light and dark ---
    for width in (360, 390):
        for theme in ("light", "dark"):
            ctx, page = open_as(Hy, width=width, theme=theme)
            bx = boxes(page)
            gl = water_glow(page)
            m = re.match(r"rgb\((\d+), (\d+), (\d+)\)", gl or "")
            check(m and int(m.group(3)) > int(m.group(1)) + 60, "%d %s: her water dots glow blue (%s)" % (width, theme, gl))
            ob = page.evaluate("() => { var e = document.querySelector('#app-h #dial [data-do=\"vit\"]'), r = e.getBoundingClientRect(), p = document.querySelector('#app-h #dial [data-do=\"med\"]').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, pr: p.right, pt: p.top }; }")
            check(ob["l"] >= ob["pr"] - 1 and abs(ob["t"] - ob["pt"]) < 2, "%d %s: the orange slice sits right of the pill, same height" % (width, theme))
            gaps = page.evaluate("""() => { function bb(sel) { return document.querySelector('#app-h #dial ' + sel).getBoundingClientRect(); }
              var m = bb('[data-do="med"]'), v = bb('[data-do="vit"]'), w1 = bb('[data-do="water:2"]'), w2 = bb('[data-do="water:4"]');
              var s1 = document.querySelector('#app-h #dial [data-do="water:2"] .hud-dot').getBoundingClientRect(), s2 = document.querySelector('#app-h #dial [data-do="water:4"] .hud-dot').getBoundingClientRect();
              var mi = document.querySelector('#app-h #dial [data-do="med"] .hud-med').getBoundingClientRect(), vi = document.querySelector('#app-h #dial [data-do="vit"] .hud-vit').getBoundingClientRect();
              return { mv: v.left - m.right, hit: w2.left - w1.right, seam: s2.left - s1.right, wt: Math.abs(s1.top - s2.top) + Math.abs(s1.height - s2.height),
                       slot: s2.right - s1.left, sw1: s1.width, tall: s1.height, dotw: 24 * document.querySelector('#app-h #dial').getBoundingClientRect().width / 340, pair: ((vi.left + vi.right) - (mi.left + mi.right)) / 2 }; }""")
            check(gaps["mv"] >= 4, "%d %s: pill and slice tap areas don't touch (gap %.1f px)" % (width, theme, gaps["mv"]))
            check(gaps["wt"] < 1 and gaps["hit"] >= 4 and abs(gaps["seam"] - (gaps["pair"] - gaps["sw1"])) < 1.5,
                  "%d %s: water is two slots side by side, tap areas don't touch (gap %.1f px), centers as far apart as the pill and slice" % (width, theme, gaps["hit"]))
            check(gaps["sw1"] > gaps["tall"] + 4 and abs(gaps["tall"] - gaps["dotw"]) < 0.6, "%d %s: each slot is wider than tall and as tall as the old dots (%.1f px)" % (width, theme, gaps["tall"]))
            ok = bx["pill"] and bx["ante"] and bx["ns"] and bx["shift"]
            check(ok, "%d %s: pill, antelope and next shift all drawn" % (width, theme))
            if ok:
                top_left = bx["pill"]["t"] - bx["dial"]["t"] < 40 and bx["pill"]["l"] - bx["dial"]["l"] < 40
                check(top_left, "%d %s: the pill is in the top-left corner" % (width, theme))
                check(bx["ante"]["b"] <= bx["shift"]["t"] + 0.5 and bx["ante"]["t"] > bx["dial"]["t"] + (bx["dial"]["b"] - bx["dial"]["t"]) * 0.6,
                      "%d %s: the antelope sits just above the next shift time, bottom left (antelope bottom %.1f, shift top %.1f)" % (width, theme, bx["ante"]["b"], bx["shift"]["t"]))
                check(bx["shift"]["t"] - bx["ante"]["b"] < 20, "%d %s: and close to it (gap %.1f px)" % (width, theme, bx["shift"]["t"] - bx["ante"]["b"]))
            check(bx["sw"] <= bx["vw"], "%d %s: nothing wider than the screen" % (width, theme))
            page.screenshot(path=SHOTS + "/med-h-%d-%s.png" % (width, theme))
            check(not page._errs, "no script errors (%s)" % page._errs); ctx.close()

    jg = [r for _, r in rows_of("Daily", "Jensen") if any(len(r) > i and r[i] not in ("", None) for i in (6, 7))]
    check(not jg, "Jensen's Daily rows never get a G or H value: %s" % jg)
    check(not log["formula"], "no write ever touched a formula column: %s" % log["formula"])
    check(not log["other"], "no unexpected API calls: %s" % log["other"])
    b.close()
srv.shutdown()
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
