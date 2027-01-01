"""rings_check.py: the Cover's Round 4 part (rings, seismograph, tithe bar) on the real purser.html at phone width, with Google
faked out and a read-only stand-in sheet that works out the Ledger's formula columns and the Monthly tab's SUMIFS columns.
Made-up people, vendors and amounts (this repo is public).

Checks: four rings in Groups order and colors, their % and amounts; the arrows (this month so far, finished months, ends);
tapping a ring lists its categories; the small line; every finished month agrees with Monthly (no Sheet check line), and a
Monthly that differs is shown; the tithe bar (deposited of 10% of the checks); the Inbox heading's tithe-payback count;
the seismograph's lines, views (1 / 3 / 9 months), backgrounds, ghost and a tapped day; a missing Monthly tab only greys the
rings; the Cover never writes; layout at 360 and 390 px, light and dark, without sideways scrolling. Screenshots go to /tmp/lv-shots.

Run: python3 tests/rings_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 12, 12, 19, 0, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)
def ks(k): return (datetime.strptime(k, "%Y-%m-%d") - datetime(1899, 12, 30)).days
def kd(s): return (datetime(1899, 12, 30) + timedelta(days=int(s))).strftime("%Y-%m-%d")

MAIL_J = "jensen@" + "example.com"; MAIL_H = "haley@" + "example.com"
SETTINGS = ["Value", 0.12, 0.04, 0.07, "", "", "Work", "Jensen", "Haley", "", "cal", 8, 9, 7, 6, 7, 6, 42, "", "", 30, 40, 96, 45, MAIL_J, MAIL_H]
SETTINGS += [""] * (36 - len(SETTINGS)) + [0.1]      # B37 tithe rate
def L(k, v, a, acct, src="Statement", over=""): return [ks(k), v, a, acct, "", over, "", "", "", "", "", src, ""]
LEDGER = [L("2026-07-20", "Market", 5, "Amzn"), L("2026-09-01", "Landlord", 1500, "WF Chk"), L("2026-09-03", "Market", 82.15, "Amzn"), L("2026-09-03", "Market", 12.4, "Amzn"),
          L("2026-09-10", "Diner", 45.5, "REI"), L("2026-09-15", "Payroll", 2500, "WF Chk"), L("2026-09-12", "Chase Savings (tithe)", 250, "Chs Chk"),
          L("2026-09-20", "Chase Savings (tithe)", -25.5, "Chs Chk"), L("2026-09-05", "Card payment", 800, "WF Chk"), L("2026-09-09", "Garage", 640, "WF Chk"),
          L("2026-10-01", "Landlord", 1500, "WF Chk"), L("2026-10-02", "Market", 70, "Amzn"), L("2026-10-03", "Market", 31, "Amzn"), L("2026-10-03", "Diner", 22, "Amzn"),
          L("2026-10-15", "Payroll", 2600, "WF Chk"), L("2026-10-21", "Refund check", 300, "Chs Chk", over="Surprise income"),
          L("2026-10-20", "Chase Savings (tithe)", 260, "Chs Chk"), L("2026-10-24", "Mystery shop", 19.99, "REI"),
          L("2026-11-01", "Landlord", 1500, "WF Chk"), L("2026-11-14", "Market", 40, "Amzn"), L("2026-11-14", "Market", 26.4, "Amzn"), L("2026-11-14", "Market", 20, "Amzn"),
          L("2026-11-15", "Payroll", 2600, "WF Chk"), L("2026-11-18", "Chase Savings (tithe)", -12, "Chs Chk"), L("2026-11-20", "Garage", 2400, "REI"),
          L("2026-12-01", "Landlord", 1500, "WF Chk", "Jensen"), L("2026-12-02", "Market", 64.1, "Amzn", "Jensen"), L("2026-12-05", "Diner", 38, "Free", "Haley"), L("2026-12-06", "Market", 0.4, "Amzn", "Jensen"),
          L("2026-12-10", "Payroll", 1300, "WF Chk", "Jensen")]
def base_tabs():
    return {
        "Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)],
        "Vendors": [["Vendor", "Default category", "Notes"], ["Landlord", "Rent", ""], ["Market", "Groceries", ""], ["Diner", "Restaurants", ""], ["Payroll", "WET Design", ""],
                    ["Chase Savings (tithe)", "Tithe", ""], ["Card payment", "Transfer", ""], ["Garage", "Auto", ""]],
        "Categories": [["Category", "Group", "Kind", "Monthly budget", "Notes"], ["WET Design", "Income", "Income", 5000, ""], ["Haley's Job", "Income", "Income", 3000, ""],
                       ["Passive", "Income", "Income", "-", ""], ["Tithe", "Tithe", "Expense", 800, ""], ["Rent", "Reoccurring", "Expense", 1500, ""],
                       ["Groceries", "Habits", "Expense", 600, ""], ["Restaurants", "Habits", "Expense", 200, ""], ["Auto", "Surprises", "Expense", 300, ""],
                       ["Transfer", "Transfer", "Transfer", "-", ""], ["Unassigned", "Surprises", "Expense", 0, ""], ["Surprise income", "Income", "Income", "-", ""]],
        "Accounts": [["Account", "Used by", "Type", "Notes", "Color", "Short"], ["WF Chk", "J", "", "", "#AA2233", "WF"], ["Chs Chk", "J&H", "", "", "#113377", "Chs"],
                     ["Disco", "J", "", "", "#DD5511", "Disc"], ["Free", "H", "", "", "#66BBEE", "Free"], ["Amzn", "J", "", "", "#222833", "Amzn"], ["REI", "J", "", "", "#335533", "REI"]],
        "Groups": [["Group", "Color", "Order", "Notes"], ["Income", "#229944", 1, ""], ["Reoccurring", "#EEAA00", 2, ""], ["Habits", "#EE7711", 3, ""],
                   ["Surprises", "#DD2222", 4, ""], ["Tithe", "#6644DD", 5, ""], ["Transfer", "#888888", 6, ""], ["Savings", "#444444", 7, ""]],
        "Ledger": [["Date", "Vendor", "Amount", "Account", "Default category", "Override", "Category", "Group", "Kind", "Month", "Notes", "Source", "Reconciled"]] + copy.deepcopy(LEDGER),
        "Statements": [["Account", "From", "To", "Notes"], ["WF Chk", ks("2026-09-01"), ks("2026-09-30"), ""], ["WF Chk", ks("2026-10-01"), ks("2026-10-31"), ""],
                       ["WF Chk", ks("2026-11-01"), ks("2026-11-30"), ""], ["Amzn", ks("2026-08-19"), ks("2026-09-18"), ""], ["Amzn", ks("2026-09-19"), ks("2026-10-18"), ""],
                       ["Amzn", ks("2026-10-19"), ks("2026-11-18"), ""]],
        "Statement Inbox": [["Account", "From", "To", "Date", "Bank text", "Vendor", "Amount", "Kind", "Notes"]],
        "Budgets": [["Month", "Category", "Budget", "Notes"]],
        "Monthly": None,     # filled from the Ledger by monthly() below, like the sheet's SUMIFS
    }
_base_tabs0 = base_tabs   # Dec 27: every sheet has the Surprises History tab (empty here), as the real one does
def base_tabs(): t = _base_tabs0(); t.setdefault("Surprises History", [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]]); return t
TABS = base_tabs()
reads, writes = [], []

def computed(tab):
    rows = copy.deepcopy(TABS[tab])
    if tab == "Monthly" and rows is None: return monthly()
    if tab != "Ledger": return rows
    vend = {}
    for r in TABS["Vendors"][1:]:
        if r and str(r[0]).lower() not in vend: vend[str(r[0]).lower()] = r[1]
    cats = {str(r[0]).lower(): r for r in TABS["Categories"][1:]}
    for r in rows[1:]:
        while len(r) < 14: r.append("")
        if r[1] in ("", None): continue
        r[4] = vend.get(str(r[1]).lower(), "Unassigned"); r[6] = r[5] if r[5] not in ("", None) else r[4]
        c = cats.get(str(r[6]).lower()); r[7] = c[1] if c else ""; r[8] = c[2] if c else ""
        if isinstance(r[0], (int, float)): d = kd(r[0]); r[9] = ks(d[:8] + "01")
    return rows
def monthly():
    led = computed("Ledger")[1:]; out = [["Month"] + ["c%d" % i for i in range(21)]]
    for ym in ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]:
        def s(t): return round(sum(r[2] for r in led if isinstance(r[0], int) and kd(r[0])[:7] == ym and isinstance(r[2], (int, float)) and t(r)), 2)
        g = lambda r, *n: str(r[6]).lower() in [x.lower() for x in n]
        row = [ks(ym + "-01")] + [0] * 21
        row[1] = s(lambda r: r[8] == "Income"); row[2] = s(lambda r: r[8] == "Expense"); row[4] = s(lambda r: r[8] == "Savings")
        row[11] = s(lambda r: g(r, "WET Design", "Haley's Job")); row[13] = s(lambda r: r[7] == "Reoccurring" and r[8] == "Expense")
        row[14] = s(lambda r: r[7] == "Habits" and r[8] == "Expense"); row[15] = s(lambda r: r[7] == "Surprises" and r[8] == "Expense")
        row[16] = s(lambda r: r[7] == "Tithe" and r[8] == "Expense"); row[17] = s(lambda r: g(r, "Passive")); row[18] = s(lambda r: g(r, "Surprise income"))
        row[21] = s(lambda r: str(r[1]).lower() == "chase savings (tithe)" and r[2] > 0 and str(r[5]).lower() != "transfer")
        out.append(row)
    return out
def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def get_range(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$", r)
    tab = m.group(1).replace("''", "'")
    if tab not in TABS or (TABS[tab] is None and tab != "Monthly"): return None
    c1 = colnum(m.group(2)); r1 = int(m.group(3) or 1); c2 = colnum(m.group(4) or m.group(2)); r2 = int(m.group(5)) if m.group(4) and m.group(5) else (r1 if not m.group(4) else None)
    rows = computed(tab); r2 = r2 or len(rows); out = []
    for i in range(r1 - 1, min(r2, len(rows))):
        row = rows[i][c1 - 1: c2]
        while row and row[-1] in ("", None): row = row[:-1]
        out.append(row)
    while out and not out[-1]: out.pop()
    return {"range": r, "majorDimension": "ROWS", "values": out} if out else {"range": r, "majorDimension": "ROWS"}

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
    if "oauth2/v3/userinfo" in u: return ok({"email": MAIL_J})
    if "sheets.googleapis.com" in u:
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if path.endswith("/values:batchGet"):
            got = [get_range(r) for r in q["ranges"]]; reads.extend(q["ranges"])
            if any(g is None for g in got): return route.fulfill(status=400, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Unable to parse range"}}))
            return ok({"valueRanges": got})
        writes.append(request.method + " " + path)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/purser.html" % PORT

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def wait(page, ms=500):
        for _ in range(max(1, ms // 100)): page.wait_for_timeout(40); page.clock.run_for(100)
    def new_page(width=390, theme=None):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 900}, device_scale_factor=2, color_scheme="dark" if theme == "dark" else "light")
        ctx.route("**/*", handle)
        ctx.add_init_script("try { localStorage.setItem('lv-google', JSON.stringify({ t: 'tok', exp: 4102444800000, email: '%s' })); } catch (e) {}" % MAIL_J)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=NOW); page.goto(URL)
        for _ in range(10): page.wait_for_timeout(50); page.clock.run_for(150)
        return page   # Dec 27: the page opens on the Cover
    def txt(page, sel): return page.evaluate("(s) => { var e = document.querySelector(s); return e ? e.innerText : ''; }", sel)
    def rings(page): return page.evaluate("() => [...document.querySelectorAll('.g-ring')].map(r => [r.querySelector('.g-rlab').textContent, r.querySelector('.g-rpct').textContent, r.querySelector('.g-ramt').textContent, r.querySelectorAll('circle')[1] ? r.querySelectorAll('circle')[1].getAttribute('stroke') : ''])")
    def tap(loc, page, ms=300): loc.click(); wait(page, ms)

    page = new_page()
    head = txt(page, ".c-head")
    secs = page.evaluate("() => [...document.querySelectorAll('.q-sec h3')].map(e => e.textContent)")
    # Dec 31: this sheet has no J's or H's Food Out, so its 2 eating-out rows are no longer asked about (7 before)
    check("Inbox · 5" in head and secs[:1] == ["Unassigned · 1"] and any(x.startswith("Tithe review · ") for x in secs), "Inbox heading counts the Round 5 cards, drawn as sections (%r, %s)" % (head, secs))
    owed = txt(page, "#c-rings .q-owed")
    check("Borrowed from savings, not paid back" in owed and "$0.00" in owed, "tithe bar: nothing borrowed (%r)" % owed)
    check(page.locator("#c-rings .g-card").count() == 3, "three cards below Reconcile: rings, seismograph, tithe")
    order = page.evaluate("() => [...document.querySelectorAll('#c-rings > section')].map(c => (c.querySelector('h2') || c.querySelector('.g-mtitle b')).textContent)")
    check(order == ["December 2026", "Seismograph", "Last statement on the Ledger", "Tithe · December"], "order: rings, seismograph, last statement, tithe (%s)" % order)
    check(not page.locator("#c-recon .c-stmts").count(), "the last-statement card left Reconcile's part")
    check(page.evaluate("() => { var a = document.getElementById('c-recon'), b = document.getElementById('c-rings'); return !!(a.compareDocumentPosition(b) & 4); }"), "they sit below Reconcile's part")
    check("December 2026" in txt(page, ".g-mtitle") and "This month so far" in txt(page, ".g-mtitle"), "opens on this month, marked so far")
    r = rings(page)
    check([x[0] for x in r] == ["Income", "Reoccurring", "Habits", "Surprises"], "four rings in Groups order (%s)" % [x[0] for x in r])
    check([x[3] for x in r][:3] == ["#229944", "#EEAA00", "#EE7711"], "ring colors from Groups B (%s)" % [x[3] for x in r])
    check(r[0][1:3] == ["16%", "$1,300 of $8,000"] and r[1][1:3] == ["100%", "$1,500 of $1,500"] and r[2][1:3] == ["13%", "$103 of $800"], "December: %% and amounts (%s)" % r)
    check(r[3][1] == "0%" and r[3][3] == "", "an empty ring draws no arc")
    check(not page.locator(".g-small").count(), "no small line when Surprise income and To Webull are both zero")
    check(page.locator(".g-arrow").nth(1).is_disabled(), "› stops at this month")
    t = txt(page, ".g-tithe")
    check("Tithe · December" in t and "0%" in t and "Deposited\n$0.00 of $130.00" in t and "10% of J's and H's checks ($1,300.00)" in t, "tithe bar: deposited of 10%% of checks (%r)" % t)
    page.screenshot(path=SHOTS + "/rings-dec-390.png", full_page=True)

    # back through the finished months: each must match Monthly (no Sheet check line)
    tap(page.locator(".g-arrow").first, page)
    check("November 2026" in txt(page, ".g-mtitle") and "Finished month" in txt(page, ".g-mtitle"), "‹ goes to November, a finished month")
    r = rings(page)
    # Round 6: Surprises budgets are the average of the finished months before (Aug, Sep, Oct: Auto 0 + 640 + 0 → $213.33)
    check(r[3][1] == "1125%" and r[3][2] == "$2,400 of $213" and r[3][3] == "#DD2222" and page.locator(".g-ring").nth(3).locator("circle").count() == 3, "over 100%%: a second inner lap, Surprises color, budget = the Surprises average (%s)" % r[3])
    for ym in ["November", "October", "September", "August"]:
        check(ym + " 2026" in txt(page, ".g-mtitle") and not page.locator("#c-rings .p-check").count(), ym + ": the rings match Monthly (no Sheet check line)")
        if ym != "August": tap(page.locator(".g-arrow").first, page)
    check(page.locator(".g-arrow").first.is_disabled(), "‹ stops at August, the first Monthly row, though the Ledger has a July row")
    tap(page.locator(".g-arrow").nth(1), page); tap(page.locator(".g-arrow").nth(1), page)
    check("October 2026" in txt(page, ".g-mtitle") and "Surprise income $300.00" in txt(page, ".g-small"), "October's small line: Surprise income")
    tap(page.locator(".g-ring").nth(2), page)
    cats = txt(page, ".g-cats")
    check("Habits in October" in cats and "Groceries\n$101.00 of $600.00" in cats and "Restaurants\n$22.00 of $200.00" in cats, "tapping Habits lists its categories (%r)" % cats)
    check(page.locator(".g-ring.on").count() == 1 and page.locator(".g-ring").nth(2).get_attribute("aria-expanded") == "true", "the tapped ring is marked open")
    tap(page.locator(".g-ring").nth(2), page)
    check(not page.locator(".g-cats").count(), "tapping it again closes the list")
    t = txt(page, ".g-tithe")
    check("Tithe · October" in t and "100%" in t and "$260.00 of $260.00" in t, "October tithe: 100%% (%r)" % t)

    # the seismograph
    def stripes(page): return page.evaluate("() => [...document.querySelectorAll('.g-splot svg rect')].length")
    labs = page.evaluate("() => [...document.querySelectorAll('.g-slab .l-chip')].map(c => c.textContent)")
    check(labs == ["WF", "Chs", "Disc", "Free", "Amzn", "REI"], "one line per account, Accounts order, F Short labels (%s)" % labs)
    vb = page.evaluate("() => document.querySelector('.g-splot svg').getAttribute('viewBox')")
    check(vb == "0 0 31 240", "1 month: one column per day of December (%s)" % vb)
    tap(page.locator(".g-seg button", has_text="3 mo"), page)
    check(page.evaluate("() => document.querySelector('.g-splot svg').getAttribute('viewBox')") == "0 0 92 240", "3 months: Oct to Dec, 92 days")
    tap(page.locator(".g-seg button", has_text="9 mo"), page)
    check(page.evaluate("() => document.querySelector('.g-splot svg').getAttribute('viewBox')") == "0 0 275 240", "9 months: Apr to Dec, 275 days")
    check(page.locator(".g-seg button.on").inner_text() == "9 mo", "the picked view is marked")
    tap(page.locator(".g-seg button", has_text="3 mo"), page)
    hint = txt(page, "#c-rings .g-card:nth-child(2)")
    check("No ghost yet: Chs, Disc, Free, Amzn, REI" in hint, "ghost only for WF (3 full statement months); Amzn has 2 (%r)" % hint[-120:])
    # tap Nov 14 on Amzn: day index 44 of 92, line 5 of 6
    page.locator(".g-legend").scroll_into_view_if_needed(); wait(page, 100)
    box = page.locator(".g-splot svg").bounding_box()
    page.mouse.click(box["x"] + (44.5 / 92) * box["width"], box["y"] + 4 * 40 + 20); wait(page)
    tip = txt(page, ".g-tip")
    check("Sat Nov 14 · Amzn" in tip and "$86.40 · 3 entries" in tip and "on a statement" in tip, "a tapped day: date, dollars, entries, statement (%r)" % tip)
    sel = page.evaluate("() => [...document.querySelectorAll('.g-splot svg rect')].filter(r => r.getAttribute('stroke')).length")
    check(sel == 1, "the tapped stripe is outlined")
    fills = page.evaluate("() => [...document.querySelectorAll('.g-splot svg rect')].map(r => r.getAttribute('fill'))")
    check(all(re.match(r"^#[0-9a-f]{6}$", f) or f.startswith("rgba") for f in fills) and "#000000" not in fills, "every stripe has a real color, none black (%s)" % sorted(set(fills))[:8])
    tap(page.locator(".g-tiprow .g-arrow").nth(1), page)
    check("Sun Nov 15 · Amzn" in txt(page, ".g-tip") and "no spending" in txt(page, ".g-tip"), "› steps to the next day on the same card (%r)" % txt(page, ".g-tip"))
    tap(page.locator(".g-tiprow .g-arrow").first, page); tap(page.locator(".g-tiprow .g-arrow").first, page)
    check("Fri Nov 13 · Amzn" in txt(page, ".g-tip"), "‹ steps back (%r)" % txt(page, ".g-tip"))
    hs = page.evaluate("() => [...document.querySelectorAll('.g-tiprow .g-arrow')].map(b => b.getBoundingClientRect().height)")
    check(all(h >= 44 for h in hs), "the day arrows are big enough to tap (%s)" % hs)
    tap(page.locator(".g-tiprow .g-arrow").nth(1), page)
    page.mouse.click(box["x"] + (44.5 / 92) * box["width"], box["y"] + 4 * 40 + 20); wait(page)
    check(not page.locator(".g-tip").count(), "tapping the picked day again closes the tip")
    page.mouse.click(box["x"] + (34.5 / 92) * box["width"], box["y"] + 3 * 40 + 20); wait(page)
    check("Free" in txt(page, ".g-tip") and "no spending · typed only" in txt(page, ".g-tip"), "a quiet day on a card with no statements: typed only (%r)" % txt(page, ".g-tip"))
    page.mouse.click(box["x"] + (80.5 / 92) * box["width"], box["y"] + 20); wait(page)
    check(page.locator(".g-tip").count() == 0 or "Dec 20" not in txt(page, ".g-tip"), "a future day can't be tapped")
    bg = page.evaluate("""() => ['stmt', 'man'].map(k => [...document.querySelectorAll('.g-sbg .g-run.' + k)].reduce((a, r) => a + +r.dataset.days, 0))""")
    # statement days in Oct-Dec view: WF Oct 1 - Nov 30 = 61, Amzn Oct 1 - Nov 18 = 49; every other past day typed only: 6 x 73 - 110
    check(bg == [110, 6 * 73 - 110], "backgrounds: statement days vs typed-only days, nothing after today (%s)" % bg)
    ghost = page.evaluate("() => [...document.querySelectorAll('.g-splot svg rect')].filter(r => r.getAttribute('fill') === getComputedStyle(document.documentElement).getPropertyValue('--p-seis-ghost').trim()).length")
    check(ghost == 6, "WF's ghost: its rent day (1st) and garage day (9th) in each of the 3 months (%d)" % ghost)
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()

    # Dec 6: the last-statement card: "Last · next" from 3 statements on, a badge (teal caught up, amber ready to import)
    page = new_page()
    ls = page.evaluate("() => [...document.querySelectorAll('.c-stl')].map(l => [l.querySelector('.l-chip').textContent, l.querySelector('.c-stt').textContent, (l.querySelector('.c-bd') || {}).className || '', (l.querySelector('.c-bd') || {}).textContent || ''])")
    check(ls == [["WF", "Last Nov 30 · next Dec 31", "c-bd ok", "Caught up"], ["Amzn", "Last Nov 18 · next Dec 18", "c-bd ok", "Caught up"]], "last-statement lines and badges (%s)" % ls)
    check("No statements yet:" in txt(page, "#c-rings") and page.locator(".c-stl").count() == 2, "cards with no statement still listed below the lines")
    page.context.close()
    keep = copy.deepcopy(TABS["Statements"])
    TABS["Statements"] = [keep[0], ["WF Chk", ks("2026-08-01"), ks("2026-08-31"), ""], keep[1], keep[2], ["Amzn", ks("2026-10-19"), ks("2026-11-18"), ""], ["Amzn", ks("2026-09-19"), ks("2026-10-18"), ""]]
    page = new_page()
    ls = page.evaluate("() => [...document.querySelectorAll('.c-stl')].map(l => [l.querySelector('.c-stt').textContent, (l.querySelector('.c-bd') || {}).textContent || ''])")
    check(ls == [["Last Oct 31 · next Nov 30", "Ready to import"], ["Last Nov 18", ""]], "WF's November statement has closed: Ready to import; Amzn with 2 statements: no next, no badge (%s)" % ls)
    check(page.locator(".c-bd.need").count() == 1, "the ready badge is the amber one")
    page.context.close(); TABS["Statements"] = keep

    # a Monthly that differs from the Ledger is shown, and only for that month
    TABS["Monthly"] = monthly(); TABS["Monthly"][3][14] = 999
    page = new_page(); tap(page.locator(".g-arrow").first, page)
    check(not page.locator("#c-rings .p-check").count(), "November still matches")
    tap(page.locator(".g-arrow").first, page)
    c = txt(page, "#c-rings .p-check")
    check("Sheet check" in c and "Habits (O): $123.00 here, $999.00 on Monthly" in c, "October's Monthly O differs: shown (%r)" % c)
    page.context.close()

    # no Monthly tab: the rings still draw, grey, and say so; Reconcile and the Ledger keep working
    TABS = base_tabs(); del TABS["Monthly"]
    page = new_page()
    check("Couldn't read the Groups, Settings B37 or Monthly tab" in txt(page, "#c-rings") and page.locator(".g-ring").count() == 4, "a missing tab only greys the rings")
    check("Inbox · 5" in txt(page, ".c-head") and "No ghost yet" in txt(page, "#c-rings"), "Reconcile and the seismograph still draw")
    check(not page._errs, "no page errors")
    page.context.close()
    TABS = base_tabs()

    # layout: 360 and 390 px, light and dark, no sideways scrolling
    for w in (360, 390):
        for theme in ("light", "dark"):
            page = new_page(w, theme); tap(page.locator(".g-arrow").first, page); tap(page.locator(".g-ring").nth(2), page)
            sw = page.evaluate("() => document.documentElement.scrollWidth")
            check(sw <= w, "%d px %s: no sideways scroll (%d)" % (w, theme, sw))
            fits = page.evaluate("() => [...document.querySelectorAll('.g-ring')].every(r => r.getBoundingClientRect().right <= innerWidth)")
            check(fits, "%d px %s: the rings fit" % (w, theme))
            page.locator("#p-tab-cover").screenshot(path=SHOTS + "/rings-%d-%s.png" % (w, theme))
            tap(page.locator(".g-seg button", has_text="3 mo"), page)
            page.locator(".g-card", has_text="Seismograph").screenshot(path=SHOTS + "/seis-%d-%s.png" % (w, theme))
            page.locator("section.p-card", has_text="Last statement on the Ledger").screenshot(path=SHOTS + "/laststmt-%d-%s.png" % (w, theme))
            over = page.evaluate("() => [...document.querySelectorAll('.c-stl')].filter(l => l.scrollWidth > l.clientWidth + 1).length")
            check(over == 0, "%d px %s: every last-statement line fits (the badge wraps under when needed)" % (w, theme))
            page.context.close()

    check(not writes, "the Cover's rings never write (%s)" % writes)
    check(any("Monthly!A2:V" in r for r in reads) and any("Settings!B37" in r for r in reads), "reads Monthly and Settings B37")
    b.close()

bad = [w for ok, w in results if not ok]
print("rings_check: %d passed, %d failed" % (len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
