"""crows_check.py: the Crow's Nest on the real crows-nest.html at phone width, with Google faked out and a stand-in
sheet (tests/crows-sheet.js: real public VTI closes, made-up money) that answers like the Sheets API: FORMATTED_VALUE
reads, USER_ENTERED writes, appends with OVERWRITE.

Checks: the icon bar; nothing shows and nothing is read until Refresh; Refresh signs in from the tap; exactly which
cells the first Refresh writes, how (USER_ENTERED, one appended row) and in what order (the Crow's Nest tab read
last); the porthole, notes, napkin, tithe, Orbit and VTI chart drawn from it; no sample "would write" list; the last
result kept on the phone (lv-crows-nest-v3) and shown on reopen without reading the sheet; a second Refresh writes
only B5, B6 and B31; a double tap runs one Refresh; an expired sign-in says so and the next tap reconnects; layout at
360 and 390 px with nothing wider than the screen. Screenshots go to /tmp/lv-shots.

Run: TZ=America/Los_Angeles python3 tests/crows_check.py"""
import json, os, re, subprocess, threading, http.server, socketserver, functools, urllib.parse
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 11, 30, 20, 15, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)

TABS = json.loads(subprocess.check_output(["node", os.path.join(HERE, "crows-sheet.js")]))
# a little real-shaped log data from B27 on (made up): one exercise day each, one napkin row
TABS["Time Log"] += [["2026-11-28", "Jensen", "Exercise", "2026-11-28 07:00", "2026-11-28 07:45", "0.75"],
                     ["2026-11-29", "Haley", "Exercise", "2026-11-29 08:00", "2026-11-29 08:10", "0.17"],
                     ["2026-11-29", "Jensen", "Work", "2026-11-29 09:00", "2026-11-29 15:00", "6"]]
TABS["Napkin Log"] += [["2026-11-28"] + [""] * 15 + ["6"]]
for k in ("Tithe quota, last 3 months", "Tithe deposited, last 3 months", "Tithe still to deposit"):
    pass
TABS["Crow's Nest"] += [["Tithe quota, last 3 months", "$1,650"], ["Tithe deposited, last 3 months", "$1,500"], ["Tithe still to deposit", "$150"], ["Borrowed from tithe, not paid back", "$400"],
                        ["Complete months averaged", "3"], ["Average monthly expenses", "$2,100"], ["12-month overhead", "$25,200"], ["Invested value", "$35,514"]]

def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def parse(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$", r)
    tab = m.group(1).replace("''", "'"); c1 = m.group(2); r1 = m.group(3); c2 = m.group(4) or c1; r2 = m.group(5) if m.group(4) else r1
    return tab, colnum(c1), int(r1) if r1 else 1, colnum(c2), int(r2) if r2 else None
def fmt(v):
    if isinstance(v, float): return ("%.6f" % v).rstrip("0").rstrip(".")
    return str(v) if v is not None else ""
def get_range(r):
    tab, c1, r1, c2, r2 = parse(r)
    rows = TABS[tab]; r2 = r2 or len(rows); out = []
    for i in range(r1 - 1, min(r2, len(rows))):
        row = [fmt(v) for v in rows[i][c1 - 1: c2]]
        while row and row[-1] == "": row = row[:-1]
        out.append(row)
    while out and not out[-1]: out.pop()
    return {"range": r, "values": out} if out else {"range": r}
def setcell(tab, row, col, v):
    rows = TABS[tab]
    while len(rows) < row: rows.append([])
    rr = rows[row - 1]
    while len(rr) < col: rr.append("")
    rr[col - 1] = v
def last_row(tab, ncols):
    rows = TABS[tab]
    for i in range(len(rows) - 1, -1, -1):
        if any(v not in ("", None) for v in rows[i][:ncols]): return i + 1
    return 0

state = {"email": "jensen.test@example.com", "expire": False, "signins": 0}
log = {"reads": [], "writes": [], "order": [], "bad": []}
GSI = """window.google = { accounts: { oauth2: {
  initTokenClient: function (cfg) { return { requestAccessToken: function (o) { window.__signins = (window.__signins || 0) + 1; setTimeout(function () { cfg.callback({ access_token: "tok-" + Date.now(), expires_in: 3600 }); }, 20); } }; },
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
        if state["expire"]: return route.fulfill(status=401, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Request had invalid authentication credentials."}}))
        pu = urllib.parse.urlparse(u); path = pu.path; q = urllib.parse.parse_qs(pu.query)
        if path.endswith("/values:batchGet"):
            if q.get("valueRenderOption") != ["FORMATTED_VALUE"]: log["bad"].append("read not FORMATTED_VALUE: " + u)
            for r in q["ranges"]: log["reads"].append(r); log["order"].append(("read", r))
            return ok({"valueRanges": [get_range(r) for r in q["ranges"]]})
        body = json.loads(request.post_data or "{}")
        if path.endswith("/values:batchUpdate"):
            if body.get("valueInputOption") != "USER_ENTERED": log["bad"].append("write not USER_ENTERED")
            for d in body["data"]:
                tab, c1, r1, c2, r2 = parse(d["range"])
                for i, vals in enumerate(d["values"]):
                    for j, v in enumerate(vals): setcell(tab, r1 + i, c1 + j, v)
                log["writes"].append((d["range"], d["values"])); log["order"].append(("write", d["range"]))
            return ok({})
        if ":append" in path:
            rng = urllib.parse.unquote(path.split("/values/")[1].split(":append")[0])
            if q.get("insertDataOption") != ["OVERWRITE"] or q.get("valueInputOption") != ["USER_ENTERED"]: log["bad"].append("append options " + str(q))
            tab, c1, r1, c2, r2 = parse(rng); row = last_row(tab, c2) + 1
            if len(body["values"]) != 1: log["bad"].append("append of more than one row in a call")
            for j, v in enumerate(body["values"][0]): setcell(tab, row, c1 + j, v)
            log["writes"].append(("append " + tab + " row %d" % row, body["values"])); log["order"].append(("write", "append"))
            return ok({"updates": {"updatedRange": "'%s'!A%d:%s%d" % (tab, row, chr(64 + c2), row)}})
        log["bad"].append(request.method + " " + u)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/crows-nest.html" % PORT

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = None
    def new_page(width=390, keep=None):
        global ctx
        ctx = keep or b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 900}, device_scale_factor=2)
        if not keep: ctx.route("**/*", handle)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=NOW)
        page.goto(URL)
        for _ in range(6): page.wait_for_timeout(50); page.clock.run_for(150)
        return page
    def txt(page, sel): return page.evaluate("(s) => { var e = document.querySelector(s); return e && !e.closest('[hidden]') ? e.textContent.trim() : ''; }", sel)
    def visible(page, sel): return page.evaluate("(s) => { var e = document.querySelector(s); return !!e && !e.closest('[hidden]'); }", sel)
    def wait(page, ms=800):
        for _ in range(max(1, ms // 100)): page.wait_for_timeout(60); page.clock.run_for(100)
    def refresh(page):
        page.click("#go")
        for _ in range(60):
            wait(page, 200)
            if page.evaluate("() => !document.getElementById('go').disabled"): break

    # ---------- 1. open, signed out: nothing shows, nothing is read ----------
    page = new_page()
    navs = page.evaluate("() => [...document.querySelectorAll('nav.lv-parts .lv-part')].map(e => [e.tagName, e.textContent, e.classList.contains('here'), e.getAttribute('href')])")
    check(navs[0] == ["BUTTON", "Crow's Nest", True, None] and navs[1] == ["A", "Helm", False, "./"] and navs[3] == ["A", "Purser", False, "purser.html"],
          "icon bar: Crow's Nest marked here, Helm and Purser links (%s)" % navs)
    check(page.evaluate("() => document.getElementById('port').classList.contains('shut')") and "Press Refresh" in txt(page, ".shutnote"), "porthole closed with 'Press Refresh' until the first Refresh")
    check(txt(page, "#last") == "Not refreshed on this phone yet", "header says not refreshed yet")
    check(not log["reads"] and not log["writes"], "nothing read or written on open")
    check(not page.query_selector("#wbox") and not page.query_selector("#writes"), "the sample-mode 'would write' list is gone")
    check("sample" not in page.inner_text("body").lower(), "no mention of sample data on the page")
    page.screenshot(path=SHOTS + "/crows-390-closed.png", full_page=True)

    # ---------- 2. first Refresh: signs in from the tap, then refreshes ----------
    refresh(page)
    check(page.evaluate("() => window.__signins") == 1, "the Refresh tap opened Google sign-in once")
    exp = ["append VTI History row 3523", "'Settings'!B5", "'Settings'!B6", "'Settings'!B31", "'Monthly'!G2", "'Monthly'!G3", "'Monthly'!G4"]
    got = [w[0] for w in log["writes"]]
    check(got == exp, "first Refresh writes exactly these, in order: %s" % got)
    vals = {w[0]: w[1] for w in log["writes"]}
    check(vals.get("append VTI History row 3523") == [["2026-11-30", 361.08]], "VTI History row 3523 = 2026-11-30, 361.08: %s" % vals.get("append VTI History row 3523"))
    check(vals.get("'Settings'!B5") == [[355.1369]] and vals.get("'Settings'!B6") == [["2026-11-30 20:15"]] and vals.get("'Settings'!B31") == [[0.110293]],
          "Settings B5 355.1369, B6 '2026-11-30 20:15', B31 0.110293: %s %s %s" % (vals.get("'Settings'!B5"), vals.get("'Settings'!B6"), vals.get("'Settings'!B31")))
    check([vals.get("'Monthly'!G%d" % r) for r in (2, 3, 4)] == [[[340.9777]], [[345.8245]], [[351.0642]]], "Monthly G2:G4 = 340.9777, 345.8245, 351.0642")
    last_w = max(i for i, o in enumerate(log["order"]) if o[0] == "write")
    cn_i = [i for i, o in enumerate(log["order"]) if o == ("read", "'Crow''s Nest'!A1:B60")]
    check(cn_i and cn_i[0] > last_w, "the Crow's Nest tab ('Crow''s Nest'!A1:B60, quoted) is read only after every write")
    check(any(r == "'Settings'!B38:B39" for r in log["reads"]), "the exercise minimums are read from Settings B38:B39")
    check(not log["bad"], "every read FORMATTED_VALUE, every write USER_ENTERED, appends one row with OVERWRITE (%s)" % log["bad"])
    # what the page shows
    check(not page.evaluate("() => document.getElementById('port').classList.contains('shut')"), "porthole open after Refresh")
    check(txt(page, "#p-ay") == "8.0years" and txt(page, "#p-ad") == "Oct 2034", "top: 8.0 years, Oct 2034 (%s / %s)" % (txt(page, "#p-ay"), txt(page, "#p-ad")))
    check(txt(page, "#p-cy") == "12.0years" and txt(page, "#p-cd") == "Oct 2038", "bottom: 12.0 years, Oct 2038")
    check(txt(page, "#p-rate") == "90.8%", "rate needed now 90.8%")
    check(txt(page, "#p-ar") == "11.1%" and txt(page, "#p-cr") == "4%", "rate labels from Settings B2:B3: %s / %s" % (txt(page, "#p-ar"), txt(page, "#p-cr")))
    check(txt(page, "#last").startswith("Refreshed Nov 30"), "header: %s" % txt(page, "#last"))
    check(txt(page, "#nap-num") == "4.5" and "last 7 days" in txt(page, "#napkin"), "napkin: the 7-day average 4.5, not today's 9: %s" % txt(page, "#napkin"))
    op = page.evaluate("[...document.querySelectorAll('#pips i')].map(e => +getComputedStyle(e).opacity)")
    check(len(op) == 15 and op[:4] == [1] * 4 and abs(op[4] - 0.58) < 0.01 and all(abs(o - 0.16) < 0.01 for o in op[5:]), "napkin: 4 pips lit, the 5th half lit: %s" % op)
    check("$150" in txt(page, "#tithe") and "to deposit" in txt(page, "#tithe"), "tithe: $150 to deposit")
    check("includes $400 borrowed from savings, not paid back" in txt(page, "#tithe"), "tithe: the loan not paid back is named (Round 5)")
    check(page.evaluate("() => document.querySelectorAll('#o-months button').length") == 4, "Orbit: month buttons Aug to Nov")
    check(page.evaluate("() => document.querySelectorAll('#o-svg path[fill=none]').length") >= 1, "Orbit: weekly lines drawn (one short week)")
    check(page.evaluate("() => document.querySelectorAll('#vti-svg path').length") == 3 and not visible(page, "#vti-empty"), "VTI chart drawn (close, fill, anchor)")
    check("was already" not in txt(page, "#status") and not visible(page, "#status"), "no status line after a clean Refresh")
    page.click(".notes > summary"); wait(page, 200)
    check("$25,200" in txt(page, "#notes") and "through 2026-11-27" in txt(page, "#notes"), "Notes filled with this Refresh's values (overhead, anchor fitted through Nov 27)")
    check(txt(page, ".hz.down") == "4%rule covers overhead" and "4% rule for retirement" in txt(page, "#notes"), "bottom label and Notes name the 4%% rule: %s" % txt(page, ".hz.down"))
    check("growing 6.7% a year" in txt(page, "#notes"), "Notes: the growth is Settings B4 (6.7%), not B3's 4%")
    # the high-water mark: 50% x $5,500 = $2,750, at the right height, in both views, with a chip that hides it
    def mark():
        return page.evaluate("""() => { const l = document.getElementById('o-mark'); if (!l) return null;
          const t = [...document.querySelectorAll('#o-svg text[text-anchor=end]')].map(e => [e.textContent, +e.getAttribute('y') - 4]);
          const v = s => s === '0' ? 0 : parseFloat(s) * 1000, a = t[0], b = t[t.length - 1], y = +l.getAttribute('y1');
          return {dollars: v(a[0]) + (y - a[1]) / (b[1] - a[1]) * (v(b[0]) - v(a[0])), text: document.querySelector('#o-chips [data-k=mark] small').textContent, onChart: /mark/.test(document.getElementById('o-svg').textContent)}; }""")
    mk = mark(); check(mk and abs(mk["dollars"] - 2750) < 15 and mk["text"] == "50% · $2,750" and not mk["onChart"], "Orbit: high-water mark drawn at $2,750, its numbers on the chip and not on the chart (%s)" % mk)
    check("50% of our average paychecks" in txt(page, "#notes"), "Notes explain the mark")
    check(not page.query_selector("#o-chips [data-k=W]"), "Simple view: no Unassigned chip")
    page.click(".seg [data-m=d]"); wait(page, 200)
    check(mark() is not None and page.query_selector("#o-chips [data-k=W]") is not None, "Detailed view: the mark, and an Unassigned chip because Sep has some")
    page.screenshot(path=SHOTS + "/crows-390-detailed.png", full_page=True)
    page.click("#o-chips [data-k=mark]"); wait(page, 200); check(mark() is None, "its chip hides the mark")
    page.click("#o-chips [data-k=mark]"); page.click(".seg [data-m=s]"); wait(page, 200)
    page.click("#o-months [data-i='1']"); wait(page, 200)
    check("Overhead $2,190" in txt(page, "#o-read"), "Sep's overhead counts its $90 Unassigned: %s" % txt(page, "#o-read"))
    page.screenshot(path=SHOTS + "/crows-390-refreshed.png", full_page=True)
    stored = page.evaluate("() => JSON.parse(localStorage.getItem('lv-crows-nest-v3') || 'null')")
    check(stored and stored["cn"]["Years to aggressive target"] == "8.0", "last result kept on the phone (lv-crows-nest-v3)")

    # ---------- 3. reopen: the last result shows without reading the sheet ----------
    n_reads = len(log["reads"])
    page2 = new_page(keep=ctx)
    check(txt(page2, "#p-ay") == "8.0years" and txt(page2, "#last").startswith("Refreshed"), "reopened: the last result shows")
    check(len(log["reads"]) == n_reads, "and nothing was read from the sheet")
    page2.close()

    # ---------- 4. second Refresh (double tap): only B5, B6, B31 ----------
    log["writes"].clear()
    page.evaluate("() => { const b = document.getElementById('go'); b.click(); b.click(); }")
    for _ in range(60):
        wait(page, 200)
        if page.evaluate("() => !document.getElementById('go').disabled"): break
    check([w[0] for w in log["writes"]] == ["'Settings'!B5", "'Settings'!B6", "'Settings'!B31"], "a second Refresh (double-tapped) runs once and writes only B5, B6, B31: %s" % [w[0] for w in log["writes"]])
    check(sum(1 for r in TABS["VTI History"] if r and r[0] == "2026-11-30") == 1, "still one Nov 30 row in VTI History")
    check(page.evaluate("() => window.__signins") == 1, "no second sign-in while the token is good")

    # ---------- 5. sign-in runs out ----------
    state["expire"] = True; log["writes"].clear()
    refresh(page)
    check("sign-in has run out" in txt(page, "#status") and "Tap Refresh to reconnect" in txt(page, "#status"), "expired sign-in: %s" % txt(page, "#status"))
    check(txt(page, "#p-ay") == "8.0years", "the last result stays on screen")
    check(not log["writes"], "nothing written")
    state["expire"] = False
    refresh(page)
    check(page.evaluate("() => window.__signins") == 2 and not visible(page, "#status"), "the next tap signs in again and refreshes")

    # ---------- 6. layout ----------
    for w in (360, 390):
        pg = new_page(width=w, keep=None)
        refresh(pg)
        over = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(over <= 0, "%d px: nothing wider than the screen (%d px over)" % (w, over))
        pg.screenshot(path=SHOTS + "/crows-%d.png" % w, full_page=True)
        check(not pg._errs, "%d px: no script errors (%s)" % (w, pg._errs))
    check(not page._errs, "no script errors (%s)" % page._errs)
    b.close()

failed = [w for ok, w in results if not ok]
print("crows_check: %d passed, %d failed" % (len(results) - len(failed), len(failed)))
raise SystemExit(1 if failed else 0)
