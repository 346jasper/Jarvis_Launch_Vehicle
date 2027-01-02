"""tally_check.py: The Tally (Round 6) on the real purser.html at Jensen's laptop size (1225 x 589), with Google faked out and a
stand-in sheet that works out the Ledger's formula columns and the Monthly tab's SUMIFS columns. Made-up people, vendors and
amounts (this repo is public).

Checks: the switch (wide screens and Scribe only, remembered per device); Full (every column on one screen, no sideways
scroll, the icon bar and Scribe hidden) and Beside (Scribe on the left, The Tally scrolling sideways with the headers pinned);
columns, banners, header rows (count, budget, total, remaining, %) and the summary block against sums worked out here; every
finished month equals Monthly (no Sheet check line); the marks (shaded / bold / outlined / faded, faded at the bottom); Entered
per card; tapping a number; the worked-out Surprises and Tithe budgets; changing a budget (this month only; one Budgets row
through one all-or-nothing request, read back; the Cover's rings and Scribe's line follow it); Full re-reading every Settings
B24 seconds and the Refresh button, with new numbers dashed; a missing Budgets tab; the Ledger is never written; light and dark
screenshots (/tmp/lv-shots).

Run: python3 tests/tally_check.py"""
import json, os, re, threading, http.server, socketserver, functools, urllib.parse, copy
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
SETTINGS += [""] * (36 - len(SETTINGS)) + [0.1]      # B37 tithe rate; B24 = 45 s
def L(k, v, a, acct, src="Statement", over="", recon=""): return [ks(k), v, a, acct, "", over, "", "", "", "", "", src, ks(recon) if recon else ""]
LEDGER = [L("2026-07-20", "Garage", 900, "WF Chk"),
          L("2026-08-01", "Landlord", 1500, "WF Chk"), L("2026-08-04", "Garage", 300, "WF Chk"), L("2026-08-15", "Payroll", 2400, "WF Chk"),
          L("2026-09-01", "Landlord", 1500, "WF Chk"), L("2026-09-03", "Market", 82.15, "Amzn"), L("2026-09-10", "Diner", 45.5, "REI"),
          L("2026-09-15", "Payroll", 2500, "WF Chk"), L("2026-09-12", "Chase Savings (tithe)", 250, "Chs Chk"), L("2026-09-09", "Garage", 640, "WF Chk"),
          L("2026-10-01", "Landlord", 1500, "WF Chk"), L("2026-10-02", "Market", 70, "Amzn", "Jensen", recon="2026-11-20"),
          L("2026-10-03", "Market", 31, "Amzn", "Jensen", recon="2026-11-20"), L("2026-10-25", "Market", 18.75, "Amzn", "Haley"),   # never on a statement
          L("2026-10-03", "Diner", 22, "Amzn"), L("2026-10-15", "Payroll", 2600, "WF Chk"), L("2026-10-16", "Payroll B", 1400, "Chs Chk"),
          L("2026-10-21", "Refund check", 300, "Chs Chk", over="Surprise income"), L("2026-10-20", "Chase Savings (tithe)", 400, "Chs Chk"),
          L("2026-10-22", "Chase Savings (tithe)", -15, "Chs Chk"), L("2026-10-24", "Mystery shop", 19.99, "REI"), L("2026-10-26", "Market", -6.5, "Amzn"),
          L("2026-10-05", "Card payment", 800, "WF Chk"), L("2026-10-06", "Rent Co", 1000, "Chs Chk"),
          L("2026-11-01", "Landlord", 1500, "WF Chk"), L("2026-11-14", "Market", 40, "Amzn"), L("2026-11-15", "Payroll", 2600, "WF Chk"), L("2026-11-20", "Garage", 2400, "REI"),
          L("2026-12-01", "Landlord", 1500, "WF Chk", "Jensen"), L("2026-12-02", "Market", 64.1, "Amzn", "Jensen"), L("2026-12-05", "Diner", 38, "Free", "Haley"),
          L("2026-12-06", "Market", 12.4, "Amzn"), L("2026-12-10", "Payroll", 1300, "WF Chk", "Jensen")]
def base_tabs():
    return {
        "Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)],
        "Vendors": [["Vendor", "Default category", "Notes"], ["Landlord", "Rent", ""], ["Market", "Groceries", ""], ["Diner", "Restaurants", ""], ["Payroll", "WET Design", ""],
                    ["Payroll B", "Haley's Job", ""], ["Chase Savings (tithe)", "Tithe", ""], ["Card payment", "Transfer", ""], ["Garage", "Auto", ""], ["Rent Co", "Passive", ""]],
        "Categories": [["Category", "Group", "Kind", "Monthly budget", "Notes"], ["WET Design", "Income", "Income", 5000, ""], ["Haley's Job", "Income", "Income", 3000, ""],
                       ["Passive", "Income", "Income", "-", ""], ["Tithe", "Tithe", "Expense", 800, ""], ["Rent", "Reoccurring", "Expense", 1500, ""],
                       ["Utilities", "Reoccurring", "Expense", 60, ""], ["Groceries", "Habits", "Expense", 600, ""], ["Restaurants", "Habits", "Expense", 200, ""],
                       ["Laundry", "Reoccurring", "Expense", 10, ""], ["Auto", "Surprises", "Expense", 300, ""], ["Medical", "Surprises", "Expense", 500, ""],
                       ["Transfer", "Transfer", "Transfer", "-", ""], ["To Webull", "Savings", "Savings", "-", ""], ["Unassigned", "Surprises", "Expense", 0, ""],
                       ["Surprise income", "Income", "Income", "-", ""]],
        "Accounts": [["Account", "Used by", "Type", "Notes", "Color", "Short"], ["WF Chk", "J", "", "", "#AA2233", "WF"], ["Chs Chk", "J&H", "", "", "#113377", "Chs"],
                     ["Disco", "J", "", "", "#DD5511", "Disc"], ["Free", "H", "", "", "#66BBEE", "Free"], ["Amzn", "J", "", "", "#222833", "Amzn"], ["REI", "J", "", "", "#335533", "REI"]],
        "Groups": [["Group", "Color", "Order", "Notes"], ["Income", "#229944", 1, ""], ["Reoccurring", "#EEAA00", 2, ""], ["Habits", "#EE7711", 3, ""],
                   ["Surprises", "#DD2222", 4, ""], ["Tithe", "#6644DD", 5, ""], ["Transfer", "#888888", 6, ""], ["Savings", "#444444", 7, ""]],
        "Ledger": [["Date", "Vendor", "Amount", "Account", "Default category", "Override", "Category", "Group", "Kind", "Month", "Notes", "Source", "Reconciled"]] + copy.deepcopy(LEDGER),
        "Statements": [["Account", "From", "To", "Notes"], ["Amzn", ks("2026-08-19"), ks("2026-09-18"), ""], ["Amzn", ks("2026-09-19"), ks("2026-10-18"), ""],
                       ["Amzn", ks("2026-10-19"), ks("2026-11-18"), ""]],
        "Statement Inbox": [["Account", "From", "To", "Date", "Bank text", "Vendor", "Amount", "Kind", "Notes"]],
        "Budgets": [["Month", "Category", "Budget", "Notes"], [ks("2026-11-01"), "Restaurants", 250, "made up"]],
        "Monthly": None,
    }
_base_tabs0 = base_tabs   # Dec 27: every sheet has the Surprises History tab (empty here), as the real one does
def base_tabs(): t = _base_tabs0(); t.setdefault("Surprises History", [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]]); return t
TABS = base_tabs()
SHEET_IDS = {"Settings": 1, "Vendors": 2, "Categories": 3, "Accounts": 4, "Groups": 5, "Ledger": 6, "Statements": 7, "Statement Inbox": 880013, "Budgets": 880014, "Monthly": 9}
log = {"reads": [], "cells": [], "structural": [], "other": [], "appends": []}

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
def led(): return computed("Ledger")[1:]
def S(ym, t): return round(sum(r[2] for r in led() if isinstance(r[0], int) and kd(r[0])[:7] == ym and isinstance(r[2], (int, float)) and t(r)), 2)
def monthly():
    out = [["Month"] + ["c%d" % i for i in range(21)]]
    for ym in ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]:
        g = lambda r, *n: str(r[6]).lower() in [x.lower() for x in n]
        row = [ks(ym + "-01")] + [0] * 21
        row[1] = S(ym, lambda r: r[8] == "Income"); row[2] = S(ym, lambda r: r[8] == "Expense"); row[3] = round(row[1] - row[2], 2); row[4] = S(ym, lambda r: r[8] == "Savings")
        row[11] = S(ym, lambda r: g(r, "WET Design", "Haley's Job")); row[13] = S(ym, lambda r: r[7] == "Reoccurring" and r[8] == "Expense")
        row[14] = S(ym, lambda r: r[7] == "Habits" and r[8] == "Expense"); row[15] = S(ym, lambda r: r[7] == "Surprises" and r[8] == "Expense")
        row[16] = S(ym, lambda r: r[7] == "Tithe" and r[8] == "Expense"); row[17] = S(ym, lambda r: g(r, "Passive")); row[18] = S(ym, lambda r: g(r, "Surprise income"))
        row[21] = S(ym, lambda r: str(r[1]).lower() == "chase savings (tithe)" and r[2] > 0 and str(r[5]).lower() != "transfer")
        out.append(row)
    return out
def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def parse(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$", r)
    tab = m.group(1).replace("''", "'"); c1 = colnum(m.group(2)); r1 = int(m.group(3) or 1); c2 = colnum(m.group(4) or m.group(2))
    r2 = int(m.group(5)) if m.group(4) and m.group(5) else (r1 if not m.group(4) else None)
    return tab, c1, r1, c2, r2
def get_range(r):
    tab, c1, r1, c2, r2 = parse(r)
    if tab not in TABS: return None
    rows = computed(tab); r2 = r2 or len(rows); out = []
    for i in range(r1 - 1, min(r2, len(rows))):
        row = rows[i][c1 - 1: c2]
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
            got = [get_range(r) for r in q["ranges"]]; log["reads"].extend(q["ranges"])
            if any(g is None for g in got): return route.fulfill(status=400, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Unable to parse range"}}))
            return ok({"valueRanges": got})
        body = json.loads(request.post_data or "{}")
        if ":append" in path:   # Scribe's save (one Ledger row)
            rng = urllib.parse.unquote(path.split("/values/")[1].split(":append")[0])
            tab, c1, r1, c2, r2 = parse(rng)
            rows = TABS[tab]; row = max([i + 1 for i, r in enumerate(rows) if any(v not in ("", None) for v in r[:c2])] + [0]) + 1
            for j, v in enumerate(body["values"][0]):
                if v is not None: setcell(tab, row, c1 + j, v)
            log["appends"].append((tab, row))
            return ok({"updates": {"updatedRange": "'%s'!A%d:%s%d" % (tab, row, chr(64 + c2), row)}})
        if path.endswith(":batchUpdate") and "/values" not in path:
            ids = {v: k for k, v in SHEET_IDS.items()}
            log["structural"].append(len(body["requests"]))
            for rq in body["requests"]:
                uc = rq["updateCells"]; s0 = uc["start"]; tab = ids[s0["sheetId"]]
                ev = uc["rows"][0]["values"][0]["userEnteredValue"]; v = ev.get("numberValue", ev.get("stringValue"))
                setcell(tab, s0["rowIndex"] + 1, s0["columnIndex"] + 1, v); log["cells"].append((tab, s0["rowIndex"] + 1, s0["columnIndex"] + 1))
            return ok({})
        if request.method == "GET" and "fields=" in u:
            return ok({"sheets": [{"properties": {"sheetId": i, "title": t}} for t, i in SHEET_IDS.items()]})
        log["other"].append(request.method + " " + u)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/purser.html" % PORT
def money(x): return ("−" if x < 0 else "") + "{:,.2f}".format(abs(x))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def wait(page, ms=500):
        for _ in range(max(1, ms // 100)): page.wait_for_timeout(40); page.clock.run_for(100)
    def new_page(width=1225, height=589, theme=None, mode=None, ctx=None, scribe=True, now=NOW):
        ctx = ctx or b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": height}, device_scale_factor=1.5, color_scheme="dark" if theme == "dark" else "light")
        ctx.route("**/*", handle)
        init = "try { localStorage.setItem('lv-google', JSON.stringify({ t: 'tok', exp: 4102444800000, email: '%s' })); } catch (e) {}" % MAIL_J
        if mode: init += " try { if (!sessionStorage.getItem('set')) { localStorage.setItem('lv-tally', '%s'); sessionStorage.setItem('set', 1); } } catch (e) {}" % mode
        ctx.add_init_script(init)
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=now); page.goto(URL)
        for _ in range(12): page.wait_for_timeout(50); page.clock.run_for(150)
        if scribe: page.locator(".p-tabs button[data-tab=scribe]").click(); wait(page, 200)   # Dec 27: the page opens on the Cover
        return page
    def ev(page, js, arg=None): return page.evaluate(js, arg)
    def txt(page, sel): return ev(page, "(s) => { var e = document.querySelector(s); return e ? e.innerText : ''; }", sel)
    def names(page): return ev(page, "() => [...document.querySelectorAll('.t-cn:not(.t-lab)')].map(e => e.getAttribute('data-name'))")
    def col(page, name):
        """a column's header rows and numbers: {count, budget, total, left, pct, nums: [[text, classes]]}"""
        return ev(page, """(n) => {
          var rows = [...document.querySelector('.t-grid').children], cn = [...document.querySelectorAll('.t-cn:not(.t-lab)')], i = cn.findIndex(e => e.getAttribute('data-name') === n);
          if (i < 0) return null;
          var start = rows.indexOf(document.querySelector('.t-cn.t-lab')), per = cn.length + 1, out = {nums: []};
          ['count', 'budget', 'total', 'left', 'pct'].forEach((k, j) => { var c = rows[start + (1 + j) * per + 1 + i]; out[k] = c.textContent; out[k + 'Cls'] = c.className; });
          for (var r = 6; start + r * per < rows.length; r++) { var c = rows[start + r * per + 1 + i]; if (c && c.textContent) out.nums.push([c.textContent, c.className]); }
          return out; }""", name)
    def pop(page): return txt(page, ".t-pop")

    # ---- the page opens on the Cover: no Tally there, even when this device remembers Full (Dec 27) ----
    page = new_page(mode="full", scribe=False)
    check(page.locator("#c-rings").is_visible() and page.locator("#t-switch").is_hidden() and page.locator("#t-tally").is_hidden() and not ev(page, "() => document.body.className"), "opens on the Cover: no switch, no Tally, though Full is remembered")
    page.locator(".p-tabs button[data-tab=scribe]").click(); wait(page, 200)
    check(ev(page, "() => document.body.classList.contains('t-full')"), "tapping Scribe brings the remembered Full back")

    # ---- laptop, Off: the switch on Scribe, no Tally ----
    page = new_page()
    check(page.locator("#t-switch").is_visible() and "The Tally" in txt(page, "#t-switch"), "the switch shows on Scribe at 1225 px")
    check(page.locator("#t-tally").is_hidden() and not ev(page, "() => document.body.className"), "Off: no Tally, Scribe as before")
    page.locator(".p-tabs button", has_text="Ledger").click(); wait(page, 200)
    check(page.locator("#t-switch").is_hidden(), "the switch hides on the Ledger tab")
    page.locator(".p-tabs button", has_text="Scribe").click(); wait(page, 200)

    # ---- Full ----
    page.locator("#t-switch button[data-mode=full]").click(); wait(page, 300)
    check(ev(page, "() => document.body.classList.contains('t-full')") and page.locator("#t-tally").is_visible(), "Full: The Tally on its own")
    check(page.locator("#p-shell").is_hidden() and page.locator(".lv-parts").is_hidden(), "Full hides Scribe and the icon bar")
    check(ev(page, "() => localStorage.getItem('lv-tally')") == "full", "the choice is stored on this device")
    want = ["WET Design", "Haley's Job", "Passive", "Tithe", "Surprise income", "Rent", "Utilities", "Laundry", "Groceries", "Restaurants", "Auto", "Medical", "Unassigned"]
    check(names(page) == want, "columns: Categories order by group, Tithe inside Income after Passive, no Transfer or To Webull (%s)" % names(page))
    sc = ev(page, "() => { var s = document.querySelector('.t-scroll'); return [s.scrollWidth, s.clientWidth, document.documentElement.scrollWidth, innerWidth]; }")
    check(sc[0] <= sc[1] and sc[2] <= sc[3], "Full: every column on one screen, no sideways scroll (%s)" % sc)
    check(ev(page, "() => [...document.querySelectorAll('.t-month option')].map(o => o.textContent)") == ["Jul 2026", "Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026", "Dec 2026"], "months: back to the oldest Ledger month (July)")
    check(ev(page, "() => document.querySelector('.t-month').value") == "2026-12", "opens on this month")
    bans = ev(page, "() => [...document.querySelectorAll('.t-ban:not(.t-lab)')].map(e => [e.textContent, getComputedStyle(e).backgroundColor, e.style.gridColumn])")
    check([x[0].split(" · ")[0] for x in bans] == ["Income", "Reoccurring", "Habits", "Surprises"] and bans[0][1] == "rgb(34, 153, 68)" and bans[1][2] == "span 3",
          "group banners in Groups order, colors from Groups B, spanning their columns (%s)" % bans)
    page.screenshot(path=SHOTS + "/tally-full-dec.png")

    # December: typed rows bold, a statement row faded at the bottom, budgets this month
    gro = col(page, "Groceries")
    check(gro["nums"] == [["64.10", gro["nums"][0][1]], ["12.40", gro["nums"][1][1]]] and "t-wait" in gro["nums"][0][1] and "t-fad" in gro["nums"][1][1],
          "Dec Groceries: the typed number bold, the statement-only one faded at the bottom (%s)" % gro["nums"])
    check([gro["count"], gro["budget"], gro["total"], gro["left"], gro["pct"]] == ["2", "600.00", "76.50", "523.50", "13%"], "header rows: count, budget, total, left, %% (%s)" % gro)
    check("t-ed" in gro["budgetCls"], "this month's typed budget is tappable")
    res = col(page, "Restaurants")
    check(res["budget"] == "250.00", "Restaurants reads the Budgets tab's Nov change, carried into Dec (%s)" % res["budget"])
    auto = col(page, "Auto")
    # Auto average over Aug to Nov: (300 + 640 + 0 + 2400) / 4 = 835 (July is before the first Monthly month)
    check(auto["budget"] == "835.00" and "t-calc" in auto["budgetCls"] and "t-ed" not in auto["budgetCls"], "Auto = average of Aug to Nov, italic, not typed (%s)" % auto["budget"])
    med = col(page, "Medical"); check(med["budget"] == "0.00", "Medical: average of months with none = 0 (%s)" % med["budget"])
    un = col(page, "Unassigned"); check(un["budget"] == "–" and un["left"] == "–" and un["pct"] == "–", "Unassigned: no budget")
    ti = col(page, "Tithe"); check(ti["budget"] == "−130.00" and "t-calc" in ti["budgetCls"], "Tithe budget = −10%% of Dec's checks so far (1,300) (%s)" % ti["budget"])
    wet = col(page, "WET Design"); check(wet["nums"][0][0] == "1,300.00" and "t-wait" in wet["nums"][0][1], "a typed paycheck is bold too")
    ent = ev(page, "() => [...document.querySelectorAll('.t-card')].map(e => e.innerText.replace(/\\s+/g, ' '))")
    check(ent == ["WF Dec 10", "Chs –", "Disc –", "Free Dec 5", "Amzn Dec 2", "REI –"], "Entered: each card's last typed date (%s)" % ent)

    # tapping a budget that's worked out explains it; tapping a number shows its details
    page.locator(".t-bud[data-cat=Auto]").click(); wait(page, 200)
    check("average of Aug 2026 to Nov 2026 (4 finished months)" in pop(page), "tapping Auto's budget explains the average (%r)" % pop(page))
    page.locator(".t-e", has_text="64.10").click(); wait(page, 200)
    t = pop(page)
    check("$64.10 · Groceries" in t and "Market · Dec 2" in t and "Typed by Jensen" in t and "waiting for the statement" in t and "Amzn" in t, "a number's details (%r)" % t)
    page.keyboard.press("Escape"); wait(page, 100)
    check(not page.locator(".t-pop").count(), "Escape closes it")

    # ---- October: finished, checked against Monthly, the marks ----
    page.select_option(".t-month", "2026-10"); wait(page, 200)
    check(not page.locator(".t-check").count(), "October equals Monthly: no Sheet check line")
    g10 = col(page, "Groceries")
    check([x[0] for x in g10["nums"]] == ["70.00", "31.00", "18.75", "−6.50"] and "t-agree" in g10["nums"][0][1] and "t-dis" in g10["nums"][2][1] and "t-fad" in g10["nums"][3][1],
          "Oct Groceries: matched = shaded, never on the statement = outlined, statement-only = faded at the bottom (%s)" % g10["nums"])
    check(ev(page, "() => getComputedStyle([...document.querySelectorAll('.t-e')].find(e => e.textContent === '70.00')).backgroundColor") != "rgba(0, 0, 0, 0)", "shaded uses a tint")
    check("t-ed" not in g10["budgetCls"], "October's budgets are read only")
    page.locator(".t-e", has_text="18.75").click(); wait(page, 200)
    check("not on the statement" in pop(page) and "Typed by Haley" in pop(page), "the outlined number says why (%r)" % pop(page))
    page.keyboard.press("Escape")
    a10 = col(page, "Auto"); check(a10["budget"] == "470.00", "Oct Auto = average of Aug and Sep (%s)" % a10["budget"])
    t10 = col(page, "Tithe"); check(t10["nums"] == [["−400.00", t10["nums"][0][1]], ["15.00", t10["nums"][1][1]]] and t10["budget"] == "−400.00" and t10["total"] == "−385.00",
                                   "Tithe turned round: deposit minus, payback plus; budget −10%% of Oct's checks (%s)" % t10)
    m10 = [r for r in monthly() if r[0] == ks("2026-10-01")][0]
    summ = ev(page, "() => [...document.querySelectorAll('.t-stab tr')].map(r => [...r.children].map(c => c.textContent))")
    inc_total = m10[1] - m10[16]; spend = m10[13] + m10[14] + m10[15]
    check(summ[1][1] == "$" + "{:,.2f}".format(inc_total) and summ[1][5] == "$" + "{:,.2f}".format(m10[3]), "summary: Income = Monthly B − Q, NET = Monthly D (%s)" % summ[1])
    check(summ[1][2:5] == ["$" + "{:,.2f}".format(x) for x in (m10[13], m10[14], m10[15])], "summary: Reoccurring, Habits, Surprises = N, O, P (%s)" % summ[1])
    inc_b = 8000 - 400
    check(summ[2][1] == "$" + "{:,.2f}".format(inc_b), "Income budget = checks budget − the tithe budget (%s)" % summ[2][1])
    check(summ[4][1] == "50% checks", "Income %% counts the checks only (4,000 of 8,000) (%s)" % summ[4][1])
    check(summ[3][5].startswith("ahead $") or summ[3][5].startswith("behind $"), "NET: ahead or behind (%s)" % summ[3][5])
    page.screenshot(path=SHOTS + "/tally-full-oct.png")
    page.select_option(".t-month", "2026-11"); wait(page, 200)
    check(not page.locator(".t-check").count(), "November equals Monthly")
    # a Monthly that differs is named
    TABS["Monthly"] = monthly(); TABS["Monthly"][4][14] += 1
    page.locator(".t-refresh").click(); wait(page, 600)
    check("Habits (O)" in txt(page, ".t-check"), "a Monthly difference shows a Sheet check line (%r)" % txt(page, ".t-check"))
    TABS["Monthly"] = None
    page.locator(".t-refresh").click(); wait(page, 600)
    check(not page.locator(".t-check").count(), "and goes away")

    # ---- changing a budget (December only) ----
    page.select_option(".t-month", "2026-12"); wait(page, 200)
    page.locator(".t-bud.t-ed[data-cat=Groceries]").click(); wait(page, 200)
    check("From Dec 2026 on" in pop(page) and page.locator("#t-budin").input_value() == "600.00", "the editor opens with the current budget")
    page.locator("#t-budin").fill("0"); page.locator(".t-save").click(); wait(page, 200)
    check("more than $0.00" in pop(page) and not log["cells"], "a $0 budget is refused, nothing written")
    page.locator("#t-budin").fill("650"); page.locator("#t-budnote").fill("Holiday baking"); page.locator(".t-save").click(); wait(page, 1200)
    bud = TABS["Budgets"]
    check(bud[2][:3] == [ks("2026-12-01"), "Groceries", 650] and bud[2][3].startswith("Holiday baking · Changed on The Tally by Jensen, 2026-12-12"), "one Budgets row written (%s)" % bud[2])
    check(log["structural"] == [4] and all(c[0] == "Budgets" for c in log["cells"]), "in one all-or-nothing request, Budgets only (%s)" % log["cells"])
    check("Saved and read back" in txt(page, ".t-msg") and col(page, "Groceries")["budget"] == "650.00", "read back, and the column shows it (%r)" % txt(page, ".t-msg"))
    page.locator(".t-bud.t-ed[data-cat=Groceries]").click(); wait(page, 200)
    page.locator("#t-budin").fill("675"); page.locator(".t-save").click(); wait(page, 1200)
    check(len(TABS["Budgets"]) == 3 and TABS["Budgets"][2][2] == 675, "a second change in the same month updates that row, not a new one")
    page.select_option(".t-month", "2026-11"); wait(page, 200)
    check(col(page, "Groceries")["budget"] == "600.00", "November keeps its budget")
    check(not any(c[0] == "Ledger" for c in log["cells"]), "The Tally never writes the Ledger")

    # ---- Full re-reads every B24 seconds; new numbers dashed; the Refresh button ----
    page.select_option(".t-month", "2026-12"); wait(page, 200)
    n0 = len(log["reads"])
    TABS["Ledger"].append(L("2026-12-11", "Diner", 21, "REI", "Haley"))
    page.clock.run_for(46000); wait(page, 600)
    check(len(log["reads"]) > n0, "Full re-read on its own after 45 s")
    r12 = col(page, "Restaurants")
    check(any(x[0] == "21.00" and "t-new" in x[1] for x in r12["nums"]), "the new number is dashed (%s)" % r12["nums"])
    check(ev(page, "() => getComputedStyle([...document.querySelectorAll('.t-e')].find(e => e.textContent === '21.00')).borderTopStyle") == "dashed", "dashed, not the amber outline")
    check(txt(page, ".t-upd").startswith("Updated "), "Updated <time>")
    page.clock.run_for(46000); wait(page, 600)
    check(any(x[0] == "21.00" and "t-new" in x[1] for x in col(page, "Restaurants")["nums"]), "it stays dashed until something else is new")
    n1 = len(log["reads"]); page.locator(".t-refresh").click(); wait(page, 400)
    check(len(log["reads"]) > n1, "Refresh reads the sheet")
    page.screenshot(path=SHOTS + "/tally-full-edited.png")

    # ---- the Cover's rings and Scribe's line follow the Budgets tab ----
    page.locator("#t-tally .t-sw button[data-mode=beside]").click(); wait(page, 300)
    check(ev(page, "() => document.body.classList.contains('t-beside')") and page.locator("#p-shell").is_visible() and page.locator("#t-tally").is_visible(), "Beside: Scribe and The Tally")
    sc = ev(page, "() => { var s = document.querySelector('.t-scroll'); return [s.scrollWidth, s.clientWidth]; }")
    check(sc[0] > sc[1], "Beside scrolls sideways (%s)" % sc)
    xs = ev(page, "() => { var a = document.getElementById('p-shell').getBoundingClientRect(), b = document.getElementById('t-tally').getBoundingClientRect(); return [a.left, a.right, b.left, b.right]; }")
    check(xs[0] == 0 and xs[2] >= xs[1] - 1 and xs[3] == 1225, "Scribe on the left, The Tally on the right (%s)" % xs)
    check(ev(page, "() => getComputedStyle(document.querySelector('.t-h3')).position") == "sticky", "header rows pinned")
    ev(page, "() => { var s = document.querySelector('.t-scroll'); s.scrollTop = 200; s.scrollLeft = 300; }"); wait(page, 100)
    pin = ev(page, "() => { var s = document.querySelector('.t-scroll').getBoundingClientRect(), b = document.querySelector('.t-ban:not(.t-lab)').getBoundingClientRect(), l = document.querySelector('.t-h3.t-lab').getBoundingClientRect(); return [Math.round(b.top - s.top), Math.round(l.left - s.left)]; }")
    check(pin == [0, 0], "scrolled down and sideways, the banners stay on top and the row labels on the left (%s)" % pin)
    page.screenshot(path=SHOTS + "/tally-beside.png")
    page.fill("#p-amount", "5"); page.fill("#p-vendor", "Market"); wait(page, 200)
    page.locator("#p-save").click(); wait(page, 1200)
    line = txt(page, "#p-done .p-spend")
    if not line: print("DEBUG", txt(page, "#p-warn"), "|", txt(page, "#p-msg"))
    check("of $675.00" in line, "Scribe's line uses this month's budget from the Budgets tab (%r)" % line)
    check(any(x[0] == "5.00" and "t-new" in x[1] for x in col(page, "Groceries")["nums"]), "the saved entry lands in its column, dashed")
    page.locator(".p-tabs button", has_text="Cover").click(); wait(page, 300)
    check(page.locator("#t-tally").is_hidden() and not ev(page, "() => document.body.className"), "The Tally hides on the Cover")
    hab = ev(page, "() => [...document.querySelectorAll('.g-ring')].map(r => r.querySelector('.g-ramt').textContent)")
    check(any("of $925" in h for h in hab), "the Cover's Habits ring reads the new budget (675 + 250) (%s)" % hab)
    page.locator(".p-tabs button", has_text="Scribe").click(); wait(page, 300)
    check(page.locator("#t-tally").is_visible(), "back on Scribe it shows again")
    check(page._errs == [], "no page errors (%s)" % page._errs)

    # ---- remembered on reload; phones never see it ----
    page2 = new_page(mode="full")
    check(ev(page2, "() => document.body.classList.contains('t-full')"), "opens in Full when Full was picked on this device")
    dark = new_page(theme="dark", mode="full")
    dark.screenshot(path=SHOTS + "/tally-full-dark.png")
    check(dark._errs == [], "dark: no page errors")
    phone = new_page(390, 844, mode="full")
    check(phone.locator("#t-switch").is_hidden() and phone.locator("#t-tally").is_hidden() and phone.locator("#p-shell").is_visible(), "a phone gets plain Scribe even with Full stored")
    check(ev(phone, "() => document.documentElement.scrollWidth <= innerWidth"), "no sideways scroll on the phone")

    # ---- a missing Budgets tab ----
    saved = TABS.pop("Budgets")
    miss = new_page(mode="full")
    check("Budgets tab couldn't be read" in txt(miss, ".t-check") and col(miss, "Groceries")["budget"] == "600.00", "no Budgets tab: Categories budgets, with a Sheet check line")
    TABS["Budgets"] = saved

    # ---- January 2027: Reoccurring and the checks are worked out, and every column we have fits (Jensen, Dec 27) ----
    keep = copy.deepcopy(TABS)
    row = {r[0]: r for r in TABS["Categories"][1:]}
    more = lambda g, names: [[n, g, "Expense", 100, ""] for n in names]
    TABS["Categories"] = [TABS["Categories"][0]] + [row[n] for n in ["WET Design", "Haley's Job", "Passive", "Tithe", "Rent", "Utilities"]] + \
        more("Reoccurring", ["Insurance"]) + more("Habits", ["Subscriptions"]) + more("Reoccurring", ["Fitness", "Spectrum"]) + \
        more("Habits", ["J's Food Out", "H's Food Out"]) + [row["Restaurants"]] + more("Habits", ["Coffee", "Amazon", "Other Stores"]) + [row["Groceries"], row["Laundry"]] + \
        more("Habits", ["Transit", "Gifts", "Entertainment", "Beauty", "Cash Out"]) + [row["Auto"], row["Medical"]] + more("Surprises", ["Travel", "Misc"]) + \
        [row["Transfer"], row["To Webull"], ["Unassigned", "Attention needed", "Expense", 0, ""], row["Surprise income"], ["Work expense", "Attention needed", "Expense", "-", ""], ["Productivity", "Habits", "Expense", "-", ""]]
    TABS["Groups"].insert(5, ["Attention needed", "#229988", 4.5, ""])
    TABS["Budgets"].append([ks("2026-12-01"), "Rent", 1400, "December only"])
    TABS["Vendors"].append(["Bistro", "J's Food Out", ""])
    TABS["Ledger"] += [L("2026-12-15", "Garage", 1234.56, "REI"), L("2027-01-02", "Landlord", 1500, "WF Chk", "Jensen"), L("2027-01-03", "Bistro", 1234.56, "REI", "Haley"), L("2027-01-04", "Payroll", 3456.78, "WF Chk", "Jensen")]
    JAN = datetime(2027, 1, 6, 9, 0, tzinfo=LA)
    j = new_page(mode="full", now=JAN)
    c = col(j, "Rent"); check(c["budget"] == "1,500.00" and "t-calc" in c["budgetCls"], "January: Rent's budget is its average, not December's typed 1,400 (%s)" % c["budget"])
    c = col(j, "WET Design"); check(c["budget"] == "5,364.95" and "t-calc" in c["budgetCls"], "January: WET Design = the last 6 checks averaged x 26 / 12 (%s)" % c["budget"])
    c = col(j, "Restaurants"); check(c["budget"] == "250.00" and "t-ed" in c["budgetCls"], "January: Habits budgets are still typed (%s)" % c["budget"])
    c = col(j, "Productivity"); check(c["budget"] == "–" and "t-ed" in c["budgetCls"], "Productivity has no budget yet and can be given one")
    sc = ev(j, "() => { var s = document.querySelector('.t-scroll'); return [s.scrollWidth, s.clientWidth, document.querySelectorAll('.t-cn:not(.t-lab)').length, getComputedStyle(document.querySelector('.t-grid')).fontSize]; }")
    check(sc[0] <= sc[1] and sc[2] == 31, "Full at 1225 px: all 31 columns, no sideways scroll (%s)" % sc)
    j.locator(".t-bud[data-cat='Rent']").click(); wait(j, 200)
    check("The average of Aug 2026 to Dec 2026 (5 finished months)" in pop(j), "tapping it says which months (%r)" % pop(j)[:120])
    j.screenshot(path=SHOTS + "/tally-january.png")
    check(j.locator(".t-check").count() == 0 or "Rent" not in txt(j, ".t-check"), "December's typed Rent row is not called a problem")
    d = new_page(mode="full", now=datetime(2026, 12, 30, 9, 0, tzinfo=LA))
    c = col(d, "Rent"); check(c["budget"] == "1,400.00" and "t-ed" in c["budgetCls"], "December keeps its typed Rent budget (%s)" % c["budget"])
    cov = new_page(390, 844, scribe=False, now=JAN)
    ring = ev(cov, "() => [...document.querySelectorAll('.g-ring')].map(r => [r.querySelector('.g-rlab').textContent, r.querySelector('.g-ramt').textContent])")
    check(ring[0] == ["Income", "$3,457 of $11,432"] and ring[1] == ["Reoccurring", "$1,500 of $1,500"], "January's rings use the same budgets: Income = the last checks over a year's pay days, 5,364.95 + 6,066.67 (%s)" % ring)
    check(j._errs == [] and d._errs == [] and cov._errs == [], "January: no page errors")

    # ---- Dec 31 (Jensen): Food Out ends, Travel rolls over in Habits, Transit averages ----
    for r in TABS["Categories"][1:]:
        r += [""] * (7 - len(r))
        if r[0] in ("J's Food Out", "H's Food Out"): r[5] = ks("2027-01-01")
        if r[0] == "Travel": r[1] = "Habits"; r[6] = ks("2027-01-01")
        if r[0] == "Transit": r[1] = "Reoccurring"
    TABS["Budgets"].append([ks("2027-01-01"), "Travel", 500, ""])
    TABS["Vendors"] += [["Hotel", "Travel", ""]]
    for r in TABS["Vendors"]:
        if r[0] == "Bistro": r[1] = "Restaurants"
    TABS["Ledger"] += [L("2027-01-05", "Hotel", 120, "REI"), L("2027-03-02", "Hotel", 1500, "REI")]
    FEB, MAR, APR = [datetime(2027, mo, 6, 9, 0, tzinfo=LA) for mo in (2, 3, 4)]
    TABS["Monthly"] = monthly() + [[ks("2027-02-01")] + [0] * 21, [ks("2027-03-01")] + [0] * 21, [ks("2027-04-01")] + [0] * 21]
    f = new_page(mode="full", now=FEB)
    names = ev(f, "() => [...document.querySelectorAll('.t-cn:not(.t-lab)')].map(e => e.dataset.name)")
    check("J's Food Out" not in names and "H's Food Out" not in names and "Restaurants" in names and len(names) == 29, "February's Tally: no Food Out columns (%d)" % len(names))
    c = col(f, "Travel"); check(c["budget"] == "880.00" and "t-ed" in c["budgetCls"], "Travel in February: 500 + 380 left from January (%s)" % c["budget"])
    f.locator(".t-bud[data-cat='Travel']").click(); wait(f, 200)
    check("$500.00 a month, plus $380.00 saved from earlier months." in pop(f) and f.locator("#t-budin").input_value() == "500.00", "its card says so, and edits the $500 (%r)" % pop(f)[:160])
    f.screenshot(path=SHOTS + "/tally-travel.png")
    c2 = new_page(390, 844, scribe=False, now=FEB)
    c2.locator(".g-ring", has_text="Habits").click(); wait(c2, 200)
    t2 = c2.locator("#c-rings").inner_text()
    check("$0.00 of $880.00" in t2 and "$500.00 for this month; $380.00 saved up" in t2, "the Cover's Habits list shows what's saved")
    c2.screenshot(path=SHOTS + "/cover-travel.png", full_page=True)
    c2.locator(".p-tabs button[data-tab=scribe]").click(); wait(c2, 100)
    c2.locator("#p-groups button", has_text="Habits").click(); wait(c2, 100)
    offered = c2.locator("#p-catlist button").all_inner_texts()
    check("Restaurants" in offered and "Travel" in offered and not [x for x in offered if "Food Out" in x], "Scribe offers Restaurants and Travel, no Food Out (%s)" % offered)
    a4 = new_page(390, 844, scribe=False, now=APR)
    a4.locator(".g-ring", has_text="Habits").click(); wait(a4, 200)
    t4 = a4.locator("#c-rings").inner_text()
    check("$0.00 of $380.00" in t4 and "$120.00 behind" in t4, "April after a $1,500 trip: 500 - 120 behind (%r)" % t4[-420:])
    check(f._errs == [] and c2._errs == [] and a4._errs == [], "Travel and Food Out: no page errors (%s)" % (f._errs + c2._errs + a4._errs))
    TABS.clear(); TABS.update(keep)
    b.close()

fails = [w for ok, w in results if not ok]
print("tally_check: %d passed, %d failed" % (len(results) - len(fails), len(fails)))
if fails: raise SystemExit(1)
