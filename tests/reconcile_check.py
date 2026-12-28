"""reconcile_check.py: Reconcile (Round 3) on the real purser.html at phone width, with Google faked out and a stand-in sheet
that takes writes like the Sheets API (values reads, and spreadsheets.batchUpdate with updateCells and deleteDimension) and works
out the Ledger's formula columns. Made-up people, vendors and amounts (this repo is public).

Checks: a statement waiting in the Statement Inbox; the review (counts and totals per kind, adding up to the statement);
Confirm writes in ONE request exactly the Reconciled dates, the automatic rows, the Statements row and the double-charge note,
and deletes the handled inbox rows; the cards (Keep bank's, Two purchases, a new vendor with Always, Charged twice, Not sure yet,
the never-posted entry deleted or moved to another card); a statement a cent off or overlapping is refused; the Ledger changing
between review and Confirm; a failed write leaves the sheet as it was; the other phone answering a card first; never E or G to J;
layout at 360 and 390 px, light and dark. Screenshots go to /tmp/lv-shots.

Run: python3 tests/reconcile_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 12, 12, 19, 0, tzinfo=LA); TODAY = "2026-12-12"
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)
def ks(k): return (datetime.strptime(k, "%Y-%m-%d") - datetime(1899, 12, 30)).days

J_MAIL, H_MAIL = "jensen@example.com", "haley@example.com"
SETTINGS = ["Value", 0.12, 0.04, 0.07, "", "", "Work", "Jensen", "Haley", "", "cal", 8, 9, 7, 6, 7, 6, 42, "", "", 30, 40, 96, 45, J_MAIL, H_MAIL]
F, T = "2026-11-11", "2026-12-10"
def L(k, v, a, acct, src="Jensen", recon="", over="", note=""): return [ks(k), v, a, acct, "", over, "", "", "", "", note, src, recon]
def I(k, text, vendor, amt, kind="Row", acct="REI", f=F, t=T, note=""): return [acct, ks(f), ks(t), ks(k) if k else "", text, vendor, amt, kind, note]
def base_tabs():
    return {
        "Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)],
        "Vendors": [["Vendor", "Default category", "Notes"], ["Trader Joes", "Groceries", ""], ["Spotify", "Subscriptions", ""], ["Card payment", "Transfer", ""],
                    ["Payroll", "WET Design", ""], ["Corner Cafe", "Coffee", ""], ["Lamp Shop", "Misc", ""]],
        "Categories": [["Category", "Group", "Kind", "Monthly budget", "Notes"], ["WET Design", "Income", "Income", 5000, ""], ["Surprise income", "Income", "Income", 0, ""],
                       ["Subscriptions", "Reoccurring", "Expense", 50, ""], ["Groceries", "Habits", "Expense", 900, ""], ["Coffee", "Habits", "Expense", 40, ""],
                       ["Restaurants", "Habits", "Expense", 200, ""], ["Misc", "Surprises", "Expense", 300, ""], ["Transfer", "Transfer", "Transfer", "-", ""], ["Unassigned", "Surprises", "Expense", 0, ""]],
        "Accounts": [["Account", "Used by", "Type", "Notes", "Color", "Short"], ["WF Chk", "J", "", "", "#AA2233", "WF"], ["Chs Chk", "J&H", "", "", "#113377", "Chs"],
                     ["Free", "H", "", "", "#66BBEE", "Free"], ["Amzn", "J", "", "", "#222833", "Amzn"], ["REI", "J", "", "", "#335533", "REI"]],
        "Groups": [["Group", "Color", "Order", "Notes"], ["Income", "#229944", 1, ""], ["Reoccurring", "#EEAA00", 2, ""], ["Habits", "#EE7711", 3, ""],
                   ["Surprises", "#DD2222", 4, ""], ["Tithe", "#6644DD", 5, ""], ["Transfer", "#888888", 6, ""], ["Savings", "#444444", 7, ""]],
        "Ledger": [["Date", "Vendor", "Amount", "Account", "Default category", "Override", "Category", "Group", "Kind", "Month", "Notes", "Source", "Reconciled"],
                   L("2026-11-01", "Corner Cafe", 4, "REI", "Statement", ks("2026-11-29")),   # row 2: from the older statement
                   L("2026-12-03", "Trader Joes", 41.82, "REI"),                                # row 3: bank says 48.12
                   L("2026-11-20", "Corner Cafe", 6.5, "REI"),                                  # row 4: never on the statement
                   L("2026-12-01", "Spotify", 18.99, "REI", "Haley"),                           # row 5: one of two Spotify charges
                   L("2026-12-08", "Lamp Shop", 40, "REI"),                                     # row 6: bank Dec 1 (+7 days)
                   L("2026-12-02", "Vallarta", 12, "Free", "Haley")],                           # row 7: Free has no statements
        "Statements": [["Account", "From", "To", "Notes"], ["REI", ks("2026-10-12"), ks("2026-11-10"), "older"]],
        "Monthly": [["Month"]],   # read by the Cover's rings (Round 4); tests/rings_check.py checks them
        "Statement Inbox": [["Account", "From", "To", "Date", "Bank text", "Vendor", "Amount", "Kind", "Notes"],
                            I("", "", "", 203.87, "Total out", note="REI Mastercard 2026-11-11 to 2026-12-10.pdf"),
                            I("2026-12-03", "TRADER JOE'S #552", "Trader Joes", 48.12), I("2026-12-01", "SPOTIFY USA", "Spotify", 18.99),
                            I("2026-12-01", "SPOTIFY USA", "Spotify", 18.99), I("2026-12-01", "LAMP SHOP 88", "Lamp Shop", 40),
                            I("2026-12-06", "PAYMENT THANK YOU", "Card payment", -500), I("2026-12-06", "MYSTERY LLC 4471", "Mystery LLC", 77.77),
                            I("", "", "", -500, "Total in")]
    }
_base_tabs0 = base_tabs   # Dec 27: every sheet has the Surprises History tab (empty here), as the real one does
def base_tabs(): t = _base_tabs0(); t.setdefault("Surprises History", [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]]); return t
TABS = base_tabs()
SHEET_IDS = {t: 100 + i for i, t in enumerate(TABS)}
FORMULA = {"Ledger": {5, 7, 8, 9, 10}}   # 1-based: E, G, H, I, J
log = {"updates": [], "appends": [], "deletes": [], "formula": [], "cells": [], "structural": [], "other": [], "refused": [], "grown": [], "reads": 0, "r429": 0}
GRID = {}   # tab heights (rows, header included); a tab not listed is 1000 rows

def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def parse(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$", r)
    tab = m.group(1).replace("''", "'"); c1 = m.group(2); r1 = m.group(3); c2 = m.group(4) or c1; r2 = m.group(5) if m.group(4) else r1
    return tab, colnum(c1), int(r1) if r1 else 1, colnum(c2), int(r2) if r2 else None
def computed(tab):
    rows = copy.deepcopy(TABS[tab])
    if tab != "Ledger": return rows
    vend = {}
    for r in TABS["Vendors"][1:]:
        if r and r[0] not in ("", None) and str(r[0]).lower() not in vend: vend[str(r[0]).lower()] = r[1]
    cats = {str(r[0]).lower(): r for r in TABS["Categories"][1:]}
    for r in rows[1:]:
        while len(r) < 14: r.append("")
        if r[1] in ("", None): continue
        r[4] = vend.get(str(r[1]).lower(), "Unassigned")
        r[6] = r[5] if r[5] not in ("", None) else r[4]
        c = cats.get(str(r[6]).lower()); r[7] = c[1] if c else ""; r[8] = c[2] if c else ""
        if isinstance(r[0], (int, float)):
            d = datetime(1899, 12, 30) + timedelta(days=int(r[0])); r[9] = ks("%04d-%02d-01" % (d.year, d.month))
    return rows
def get_range(r):
    tab, c1, r1, c2, r2 = parse(r)
    rows = computed(tab); r2 = r2 or len(rows)
    out = []
    for i in range(r1 - 1, min(r2, len(rows))):
        row = rows[i][c1 - 1: c2]
        while row and row[-1] in ("", None): row = row[:-1]
        out.append(row)
    while out and not out[-1]: out.pop()
    return {"range": r, "majorDimension": "ROWS", "values": out} if out else {"range": r, "majorDimension": "ROWS"}
def setcell(tab, row, col, v):
    if col in FORMULA.get(tab, ()): log["formula"].append((tab, row, col)); return
    rows = TABS[tab]
    while len(rows) < row: rows.append([])
    r = rows[row - 1]
    while len(r) < col: r.append("")
    r[col - 1] = v

state = {"email": J_MAIL, "fail_struct": False, "q429": 0}   # q429: the next n Sheets calls answer "too many" (Google's read limit)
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
        if state["q429"] > 0:
            state["q429"] -= 1; log["r429"] += 1
            return route.fulfill(status=429, headers=cors, content_type="application/json", body=json.dumps({"error": {"code": 429, "message": "Quota exceeded for quota metric 'Read requests' and limit 'Read requests per minute per user'"}}))
        if request.method == "GET": log["reads"] += 1
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if path.endswith("/values:batchGet"):
            if any(parse(r)[0] not in TABS for r in q["ranges"]): return route.fulfill(status=400, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Unable to parse range"}}))
            return ok({"valueRanges": [get_range(r) for r in q["ranges"]]})
        body = json.loads(request.post_data or "{}")
        if path.endswith("/values:batchUpdate"):
            for d in body["data"]:
                tab, c1, r1, c2, r2 = parse(d["range"])
                for i, vals in enumerate(d["values"]):
                    for j, v in enumerate(vals):
                        if v is not None: setcell(tab, r1 + i, c1 + j, v)
                log["updates"].append(d["range"])
            return ok({})
        if path.endswith(":batchUpdate"):
            ids = {v: k for k, v in SHEET_IDS.items()}
            if state["fail_struct"]: return route.fulfill(status=500, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "backend error"}}))
            # like Google: a tab has a fixed height; a write below it refuses the whole request, unless an appendDimension earlier in it made room
            h = dict(GRID)
            for rq in body["requests"]:
                if "appendDimension" in rq:
                    ad = rq["appendDimension"]; assert ad["dimension"] == "ROWS" and ad["length"] > 0; h[ids[ad["sheetId"]]] = h.get(ids[ad["sheetId"]], 1000) + ad["length"]
                elif "updateCells" in rq:
                    s0 = rq["updateCells"]["start"]; t0 = ids[s0["sheetId"]]
                    if s0["rowIndex"] + 1 > h.get(t0, 1000):
                        log["refused"].append((t0, s0["rowIndex"] + 1))
                        return route.fulfill(status=400, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Range ('%s'!A%d) exceeds grid limits. Max rows: %d, max columns: 26" % (t0, s0["rowIndex"] + 1, h.get(t0, 1000))}}))
            log["structural"].append(len(body["requests"]))
            for rq in body["requests"]:
                if "appendDimension" in rq:
                    ad = rq["appendDimension"]; t0 = ids[ad["sheetId"]]; GRID[t0] = GRID.get(t0, 1000) + ad["length"]; log["grown"].append((t0, ad["length"])); continue
                if "updateCells" in rq:
                    uc = rq["updateCells"]; s0 = uc["start"]; tab = ids[s0["sheetId"]]
                    assert len(uc["rows"]) == 1 and len(uc["rows"][0]["values"]) == 1 and uc["fields"] in ("userEnteredValue", "userEnteredValue,userEnteredFormat.numberFormat"), uc
                    ev = uc["rows"][0]["values"][0]["userEnteredValue"]; v = ev.get("numberValue", ev.get("stringValue"))
                    setcell(tab, s0["rowIndex"] + 1, s0["columnIndex"] + 1, v); log["cells"].append((tab, s0["rowIndex"] + 1, s0["columnIndex"] + 1)); continue
                dd = rq["deleteDimension"]["range"]; tab = ids[dd["sheetId"]]
                assert dd["dimension"] == "ROWS" and dd["endIndex"] == dd["startIndex"] + 1 and dd["startIndex"] >= 1
                del TABS[tab][dd["startIndex"]]; log["deletes"].append((tab, dd["startIndex"] + 1))
            return ok({})
        if request.method == "GET" and "fields=" in u:
            return ok({"sheets": [{"properties": {"sheetId": i, "title": t, "gridProperties": {"rowCount": GRID.get(t, 1000), "columnCount": 26}}} for t, i in SHEET_IDS.items()]})
        log["other"].append(request.method + " " + u)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/purser.html" % PORT
def ledger(): return computed("Ledger")
def inbox(): return TABS["Statement Inbox"][1:]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(width=390, theme=None):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 900}, device_scale_factor=2, color_scheme="dark" if theme == "dark" else "light")
        ctx.route("**/*", handle)
        ctx.add_init_script("try { localStorage.setItem('lv-google', JSON.stringify({ t: 'tok', exp: 4102444800000, email: '%s' })); } catch (e) {}" % state["email"])
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=NOW); page.goto(URL)
        for _ in range(10): page.wait_for_timeout(50); page.clock.run_for(150)
        page.locator(".p-tabs button[data-tab=scribe]").click(); wait(page, 100)   # Dec 27: the page opens on the Cover
        page.locator("#p-sub button[data-sub=statement]").click(); wait(page, 200)   # Dec 10: the inbox is on Scribe → Statement
        return page
    def wait(page, ms=500):
        for _ in range(max(1, ms // 100)): page.wait_for_timeout(40); page.clock.run_for(100)
    def txt(page, sel):   # #c-recon also reads the bottom bar (Dec 24: save results moved there)
        t = page.evaluate("(s) => { var e = document.querySelector(s); return e && !e.closest('[hidden]') ? e.innerText : ''; }", sel)
        return t + ("\n" + txt(page, "#c-tray") if sel == "#c-recon" else "")
    def cards(page): return page.evaluate("() => [...document.querySelectorAll('#c-recon .c-card:not(.q-card)')].map(c => c.querySelector('.c-tag').textContent)")
    def inbox_n(page):   # the heading counts Reconcile's cards plus Round 5's sorting-queue cards (.q-card); this returns Reconcile's
        h = txt(page, ".c-head"); import re as _re; n = int(_re.search(r"Inbox · (\d+)", h).group(1)); return n - page.locator("#c-recon .q-card").count()
    def card(page, tag): return page.locator("#c-recon .c-card:not(.q-card)", has=page.locator(".c-tag", has_text=tag)).first
    def tap(loc, page, ms=600): loc.click(); wait(page, ms)

    # ---------- 1. the waiting statement and its review ----------
    page = new_page()
    w = txt(page, ".c-wait")
    check("Statement ready to import" in w and "6 bank rows" in w and "Checked to the cent" in w and "$203.87" in w and "$500.00" in w, "the waiting statement: 6 rows, checked to the cent (%r)" % w[:160])
    check("Nov 11 – Dec 10" in w and "REI Mastercard 2026-11-11 to 2026-12-10.pdf" in w, "its period and file name")
    check(inbox_n(page) == 1 and cards(page) == ["Entered, not on a statement"], "before the import: only Corner Cafe (Nov 20) is asked about? no: REI is waiting, so nothing on REI yet (%s)" % cards(page)) if False else None
    check(cards(page) == [], "nothing on REI is asked about while its statement waits (%s)" % cards(page))
    tap(page.locator(".c-wait button", has_text="Review import"), page, 200)
    k = page.evaluate("() => [...document.querySelectorAll('.c-kind > span')].map(s => s.textContent.trim())")
    check(k[3:] == ["Match our entries (mark Reconciled)", "2", "$58.99", "Add automatically (transfers, paychecks)", "1", "-$500.00", "Need your answer (cards)", "3", "$144.88", "Bank rows", "6", "-$296.13"],
          "review: 2 matched $58.99, 1 automatic −$500, 3 cards $144.88, 6 rows net −$296.13 (%s)" % k[3:])
    check("✓ 6 rows, net -$296.13 = money out $203.87 − money in $500.00." in txt(page, ".c-wait"), "the review adds up to the statement")
    check("1 different amount, 1 not entered, 1 possible double charge (1 row)" in txt(page, ".c-wait"), "which cards will come")
    go = page.locator(".c-wait button", has_text="Confirm")
    check(go.inner_text() == "Confirm: write 4 changes", "Confirm says how many changes (%s)" % go.inner_text())
    page.screenshot(path=SHOTS + "/reconcile-review.png", full_page=True)
    tap(page.locator(".c-wait button", has_text="Cancel"), page, 100)
    check(page.locator(".c-wait button", has_text="Review import").count() == 1 and not log["structural"], "Cancel writes nothing")

    # the Ledger changes between review and Confirm (the other phone edits Lamp Shop)
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100)
    TABS["Ledger"][5][2] = 41
    tap(page.locator(".c-wait button", has_text="Confirm"), page, 800)
    check(not log["structural"] and "Review it again" in txt(page, "#c-recon"), "the Ledger changed since the review: nothing written, review again")
    TABS["Ledger"][5][2] = 40; page.context.close()

    # a failed write leaves everything as it was
    page = new_page(); before = copy.deepcopy(TABS); state["fail_struct"] = True
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 800)
    check(TABS == before and "Not saved" in txt(page, "#c-recon"), "a failed write changes nothing and says Not saved")
    state["fail_struct"] = False; page.context.close()

    # ---------- 2. Confirm ----------
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    led = ledger()
    check(len(log["structural"]) == 1, "the import is one request (%s)" % log["structural"])
    check([r[12] for r in led[1:7]] == [ks("2026-11-29"), "", "", ks(TODAY), ks(TODAY), ""], "Reconciled today on Spotify (Haley's) and Lamp Shop (+7 days) only (%s)" % [r[12] for r in led[1:7]])
    check(led[7][:4] + [led[7][11], led[7][12]] == [ks("2026-12-06"), "Card payment", -500, "REI", "Statement", ks(TODAY)] and led[7][5] == "", "the card payment added as a Statement row, −$500, Reconciled")
    check(len(led) == 8, "one row added to the Ledger")
    check(TABS["Statements"][-1] == ["REI", ks(F), ks(T), "REI Mastercard 2026-11-11 to 2026-12-10.pdf. Imported 2026-12-12 in the Purser."], "the Statements row (%s)" % TABS["Statements"][-1])
    check([(r[5], r[8]) for r in inbox()] == [("Trader Joes", ""), ("Spotify", "Possible double charge"), ("Mystery LLC", "")], "the inbox keeps the 3 card rows, the second Spotify noted (%s)" % [(r[5], r[8]) for r in inbox()])
    check("imported: 2 marked, 1 added, Statements row added. Read back: matches." in txt(page, "#c-recon"), "it says what it did and that it read back")
    check(cards(page) == ["Different amount", "On the statement, not entered", "Possible double charge", "Entered, not on a statement"], "the 4 cards (%s)" % cards(page))
    check(inbox_n(page) == 4, "Inbox · 4 Reconcile cards (plus the sorting queue's own)")
    page.locator(".p-tabs button", has_text="Cover").click(); wait(page, 200)   # Dec 10: the last-statement card stays on the Cover
    check("REI" in txt(page, ".c-stmts") and "Dec 10" in txt(page, ".c-stmts") and "No statements yet: WF Chk, Chs Chk, Free, Amzn." in txt(page, "#c-rings"), "last statement per card (%s)" % txt(page, ".c-stmts"))
    check(page.locator("#p-tab-cover #c-recon").count() == 0 and not page.locator("#c-recon").is_visible(), "the inbox is not on the Cover")
    page.locator(".p-tabs button", has_text="Scribe").click(); wait(page, 200)
    check(page.locator("#c-recon").is_visible(), "Scribe opens on the half it was on (Statement)")
    for wd, theme in ((360, None), (390, None), (360, "dark"), (390, "dark")):
        page.set_viewport_size({"width": wd, "height": 900})
        if theme: page.emulate_media(color_scheme="dark")
        wait(page, 100)
        over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        small = page.evaluate("() => [...document.querySelectorAll('#c-recon button')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 40).map(e => e.textContent)")
        cut = page.evaluate("() => [...document.querySelectorAll('#c-recon button')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)")
        check(over <= 0 and not small and not cut, "cards %d px %s: nothing wider than the screen, taps 40 px+, no cut words (%d, %s, %s)" % (wd, theme or "light", over, small, cut))
        page.screenshot(path=SHOTS + "/reconcile-cards-%d-%s.png" % (wd, theme or "light"), full_page=True)
    page.emulate_media(color_scheme="light"); page.set_viewport_size({"width": 390, "height": 900}); wait(page, 100)

    # ---------- 3. the cards ----------
    # different amount → Keep bank's
    nled = len(TABS["Ledger"])
    tap(card(page, "Different amount").locator("button", has_text="Keep bank's"), page, 900)
    led = ledger()
    check(led[2][2] == 48.12 and led[2][12] == ks(TODAY) and len(TABS["Ledger"]) == nled, "Keep bank's: Trader Joes is now $48.12 and Reconciled, no new row")
    check([r[5] for r in inbox()] == ["Spotify", "Mystery LLC"], "its inbox row is gone")
    # not entered, new vendor: Add needs a category and Always / Just this once
    fc = card(page, "On the statement, not entered")
    check(fc.locator("button", has_text=re.compile("^Add$")).is_disabled(), "Add waits for a category (no category yet: the button just says Add)")
    tap(fc.locator(".p-groups button", has_text="Habits"), page, 100); tap(card(page, "On the statement, not entered").locator(".p-catlist button", has_text="Restaurants"), page, 100)
    fc = card(page, "On the statement, not entered")
    check(fc.locator("button", has_text=re.compile("^Add as Restaurants$")).is_disabled() and "Category: Restaurants" in fc.inner_text(), "picked Restaurants; Add still waits for Always / Just this once")
    tap(fc.locator("button", has_text="Always"), page, 100)
    tap(card(page, "On the statement, not entered").locator("button", has_text=re.compile("^Add as Restaurants$")), page, 900)
    led = ledger()
    check(TABS["Vendors"][-1][:2] == ["Mystery LLC", "Restaurants"] and "Reconcile by Jensen, 2026-12-12" in TABS["Vendors"][-1][2], "Always added Mystery LLC to Vendors")
    check(led[-1][:4] + [led[-1][5], led[-1][6], led[-1][11], led[-1][12]] == [ks("2026-12-06"), "Mystery LLC", 77.77, "REI", "", "Restaurants", "Statement", ks(TODAY)], "Mystery LLC added: Restaurants, Statement, Reconciled (%s)" % led[-1])
    # double charge: Spotify is known (Subscriptions), so Charged twice works straight away
    dc = card(page, "Possible double charge")
    check("one of them matched an entry, this one didn't" in dc.inner_text() and "Usually Subscriptions" in dc.inner_text(), "the double-charge card explains itself")
    tap(dc.locator("button", has_text="Charged twice"), page, 900)
    led = ledger()
    check(led[-1][1] == "Spotify" and led[-1][2] == 18.99 and led[-1][10] == "Charged twice on 2026-12-01; dispute with the bank." and led[-1][5] == "", "Charged twice: added with the note, no Override")
    check(inbox() == [] or all(not any(v not in ("", None) for v in r) for r in inbox()), "the inbox is empty")
    # never posted: Delete asks first; Keep it; then Other card moves it
    nc = card(page, "Entered, not on a statement")
    check("Corner Cafe" in nc.inner_text() and "$6.50" in nc.inner_text() and "through Dec 10" in nc.inner_text(), "never posted: Corner Cafe $6.50")
    tap(nc.locator("button", has_text="Delete it"), page, 100)
    check("Delete this entry from the Ledger?" in card(page, "Entered, not on a statement").inner_text(), "Delete asks first")
    tap(card(page, "Entered, not on a statement").locator("button", has_text="Keep it"), page, 100)
    check(not [d for d in log["deletes"] if d[0] == "Ledger"] and ledger()[3][1] == "Corner Cafe", "Keep it deletes nothing")
    tap(card(page, "Entered, not on a statement").locator("button", has_text="Other card"), page, 100)
    tap(card(page, "Entered, not on a statement").locator("button", has_text="Amzn"), page, 900)
    check(ledger()[3][3] == "Amzn" and ledger()[3][1] == "Corner Cafe", "Other card: Corner Cafe moved to Amzn (D only)")
    check(cards(page) == [] and inbox_n(page) == 0, "nothing left for Reconcile to ask (the sorting queue's cards remain)")
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()

    # ---------- 4. refused statements, Not sure yet, the other phone first ----------
    TABS = base_tabs(); TABS["Statement Inbox"][1][6] = 203.88
    page = new_page()
    w = txt(page, ".c-wait")
    check("can't import yet" in w and "Money out adds up to $203.87 but the statement says $203.88." in w and page.locator(".c-wait button").count() == 0, "a cent off: refused, no Review button")
    page.context.close()
    TABS = base_tabs()
    for r in TABS["Statement Inbox"][1:]: r[1] = ks("2026-11-05")
    page = new_page()
    check("overlaps the REI statement 2026-10-12 to 2026-11-10" in txt(page, ".c-wait"), "a period overlapping a statement on the Ledger is refused")
    page.context.close()
    TABS = base_tabs(); TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 77.77, "Total out"), I("2026-12-06", "MYSTERY LLC 4471", "Mystery LLC", 77.77), I("", "", "", 0, "Total in")]
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    tap(card(page, "On the statement, not entered").locator("button", has_text="Not sure yet"), page, 900)
    led = ledger()
    check(led[-1][1] == "Mystery LLC" and led[-1][6] == "Unassigned" and led[-1][10] == "Bank: MYSTERY LLC 4471" and led[-1][11] == "Statement", "Not sure yet: added as Unassigned with the bank text")
    check(TABS["Vendors"] == base_tabs()["Vendors"], "Not sure yet adds no vendor")
    un = page.evaluate("() => [...document.querySelectorAll('.q-sec h3')].map(e => e.textContent)")
    check("Unassigned · 2" in un and page.locator("#c-recon .q-card", has_text="Mystery LLC").count() == 1, "Not sure yet: Mystery LLC becomes an Unassigned card, 1 (Vallarta) to 2 (%s)" % un)
    page.context.close()
    TABS = base_tabs(); TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 48.12, "Total out"), I("2026-12-03", "TRADER JOE'S #552", "Trader Joes", 48.12), I("", "", "", 0, "Total in")]
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    n = len(log["structural"]); TABS["Statement Inbox"] = TABS["Statement Inbox"][:1]    # the other phone answered it first
    tap(card(page, "Different amount").locator("button", has_text="Two purchases"), page, 900)
    check(len(log["structural"]) == n and "answered on the other phone" in txt(page, "#c-recon"), "a card the other phone answered first: nothing written, it says so")
    page.context.close()
    TABS = base_tabs(); TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 48.12, "Total out"), I("2026-12-03", "TRADER JOE'S #552", "Trader Joes", 48.12), I("", "", "", 0, "Total in")]
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    tap(card(page, "Different amount").locator("button", has_text="Two purchases"), page, 900)
    check(inbox()[0][8] == "Two purchases" and cards(page)[:1] == ["On the statement, not entered"], "Two purchases: the bank row becomes a not-entered card")
    check(ledger()[2][2] == 41.82 and ledger()[2][12] == "", "our Trader Joes entry stays as typed")
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()

    # ---------- 5. one tap for known vendors; eating out asked once (Jensen, Dec 19) ----------
    TABS = base_tabs()
    TABS["Categories"] += [["J's Food Out", "Habits", "Expense", 100, ""], ["H's Food Out", "Habits", "Expense", 100, ""]]
    TABS["Vendors"] += [["Burger Barn", "Restaurants", ""]]
    TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 70, "Total out"),
                               I("2026-12-04", "BIG BOX 12", "Big Box", 10), I("2026-12-05", "BIG BOX 12", "Big Box", 20),
                               I("2026-12-06", "BURGER BARN", "Burger Barn", 15), I("2026-12-07", "BURGER BARN", "Burger Barn", 25),
                               I("", "", "", 0, "Total in")]
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    def fresh(v): return page.locator("#c-recon .c-card:not(.q-card)", has=page.locator(".c-tag", has_text="On the statement, not entered")).filter(has_text=v)
    check(fresh("Big Box").count() == 2 and "New vendor" in fresh("Big Box").first.inner_text(), "two cards of a new vendor (Big Box), both drawn before it is known")
    bb = fresh("Big Box").first
    tap(bb.locator(".p-groups button", has_text="Surprises"), page, 100); tap(fresh("Big Box").first.locator(".p-catlist button", has_text="Misc"), page, 100)
    tap(fresh("Big Box").first.locator("button", has_text="Always"), page, 100)
    tap(fresh("Big Box").first.locator("button", has_text=re.compile("^Add as Misc$")), page, 900)
    bb = fresh("Big Box")
    check(bb.count() == 1 and "Usually Misc" in bb.inner_text() and "Category: Misc" in bb.inner_text(), "after Always on the first card, the second Big Box card pre-picks Misc (%s)" % (bb.inner_text() if bb.count() else "gone"))
    add = bb.locator("button", has_text=re.compile("^Add as Misc$"))
    check(add.count() == 1 and not add.is_disabled(), "the second Big Box card is one tap: the button reads Add as Misc and is ready")
    tap(add, page, 900)
    led = ledger()
    check(led[-1][1] == "Big Box" and led[-1][2] == 20 and led[-1][5] == "" and led[-1][6] == "Misc", "one tap added Big Box $20 as Misc, no Override (%s)" % led[-1])
    burg = fresh("Burger Barn").first
    t = burg.inner_text()
    check("Category: Restaurants" in t and burg.locator("button", has_text=re.compile("^Add as Restaurants$")).count() == 1 and "Whose eating out?" not in t, "a Restaurants vendor: one tap, Add as Restaurants")
    tap(burg.locator(".p-groups button", has_text="Habits"), page, 100)
    names = fresh("Burger Barn").first.locator(".p-catlist button").all_inner_texts()
    check("Restaurants" in names and "J's Food Out" not in names and "H's Food Out" not in names, "the card's list shows Restaurants only, not J's or H's Food Out (%s)" % names)
    tap(fresh("Burger Barn").first.locator(".p-groups button", has_text="Habits"), page, 100)
    tap(fresh("Burger Barn").first.locator("button", has_text=re.compile("^Add as Restaurants$")), page, 900)
    led = ledger()
    check(led[-1][1] == "Burger Barn" and led[-1][5] == "" and led[-1][6] == "Restaurants", "Burger Barn added as Restaurants, no Override (%s)" % led[-1])
    check(page.locator("#c-recon .q-card", has_text="Burger Barn").count() == 1, "it then waits on a Whose eating out card")
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()

    # ---------- 6. a full tab grows itself (Dec 22: the Ledger was 451 rows tall and full; every card that added a row was refused) ----------
    TABS = base_tabs()
    TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 30, "Total out"), I("2026-12-04", "BIG BOX 12", "Big Box", 10), I("2026-12-05", "BIG BOX 12", "Big Box", 20), I("", "", "", 0, "Total in")]
    TABS["Vendors"] += [["Big Box", "Misc", ""]]
    GRID.clear(); GRID["Ledger"] = len(TABS["Ledger"]); log["grown"].clear(); log["refused"].clear()
    full = len(TABS["Ledger"])
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    check(not log["refused"] and not log["grown"], "Confirm writes only Statements: nothing refused, nothing grown (%s %s)" % (log["refused"], log["grown"]))
    def bb(): return page.locator("#c-recon .c-card:not(.q-card)").filter(has_text="Big Box").first
    tap(bb().locator("button", has_text=re.compile("^Add as Misc$")), page, 900)
    check(not log["refused"], "a card with the Ledger exactly full: not refused (%s)" % log["refused"])
    check(log["grown"] == [("Ledger", 1 + 500)] and GRID["Ledger"] == full + 501, "the Ledger grew by the 1 row needed plus 500 spare, in the same save (%s)" % log["grown"])
    check(len(TABS["Ledger"]) == full + 1 and TABS["Ledger"][full][1] == "Big Box", "the new row went into row %d" % (full + 1))
    tap(bb().locator("button", has_text=re.compile("^Add as Misc$")), page, 900)
    check(log["grown"] == [("Ledger", 501)] and len(TABS["Ledger"]) == full + 2 and TABS["Ledger"][full + 1][1] == "Big Box", "the next card fits in the spare rows: no second growth (%s)" % log["grown"])
    check(not page._errs and "Not saved" not in txt(page, "#c-recon"), "no errors (%s)" % page._errs)
    page.context.close(); GRID.clear()

    # ---------- 7. Google's read limit (Dec 24): few reads per answer; a "too many" is waited out with the card greyed ----------
    TABS = base_tabs(); TABS["Budgets"] = [["Month", "Category", "Budget", "Note"]]
    TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 60, "Total out")] + [I("2026-12-0%d" % d, "BIG BOX 12", "Big Box", 10 * d) for d in (1, 2, 3)] + [I("", "", "", 0, "Total in")]
    TABS["Vendors"] += [["Big Box", "Misc", ""]]
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    def bb(): return page.locator("#c-recon .c-card:not(.q-card)").filter(has_text="Big Box").first
    tap(bb().locator("button", has_text=re.compile("^Add as Misc$")), page, 900)   # the first save also looks up tab heights
    r0 = log["reads"]
    tap(bb().locator("button", has_text=re.compile("^Add as Misc$")), page, 900)
    check(log["reads"] - r0 == 2, "one card answer: 2 reads (fresh read before, one combined reload after), was about 8 (%d)" % (log["reads"] - r0))
    check(len(TABS["Ledger"]) == 9 and "saved" in txt(page, "#c-recon").lower() or "added" in txt(page, "#c-recon").lower(), "and it saved")
    state["q429"] = 2; log["r429"] = 0
    bb().locator("button", has_text=re.compile("^Add as Misc$")).click()
    for _ in range(4): page.wait_for_timeout(40); page.clock.run_for(300)
    st = txt(page, "#c-tray")
    check("trying again in" in st and page.locator("#c-recon .c-card:not(.q-card)").filter(has_text="Big Box").count() == 0, "the tapped card left the stack; the bar says it's waiting on Google (%r)" % st)
    page.locator("#c-tray").screenshot(path="%s/tray-429.png" % SHOTS)
    n_led = len(TABS["Ledger"])
    for _ in range(30): page.wait_for_timeout(30); page.clock.run_for(1000)
    check(log["r429"] == 2 and len(TABS["Ledger"]) == n_led + 1, "after waiting it out, the answer saved by itself, once (%d refused, %d rows)" % (log["r429"], len(TABS["Ledger"]) - n_led))
    check(txt(page, "#c-tray").startswith("Saved") or page.locator("#c-tray").is_hidden(), "the bar says Saved (or has gone)")
    check("Not saved" not in txt(page, "#c-recon") and not page._errs, "no error shown (%s)" % page._errs)
    state["q429"] = 99; log["r429"] = 0; n_led = len(TABS["Ledger"])
    nc = page.locator("#c-recon .c-card:not(.q-card)", has=page.locator(".c-tag", has_text="Entered, not on a statement")).first
    tap(nc.locator("button", has_text="Delete it"), page, 100)
    page.locator("#c-recon .c-card:not(.q-card)", has=page.locator(".c-tag", has_text="Entered, not on a statement")).first.locator("button.p-danger", has_text="Delete it").click()
    for _ in range(80): page.wait_for_timeout(20); page.clock.run_for(1000)
    t = txt(page, "#c-recon")
    fc = page.locator("#c-recon .c-failed")
    check("Not saved" in t and "60 reads a minute" in t and len(TABS["Ledger"]) == n_led and fc.count() == 1 and "Corner Cafe" in fc.inner_text() and "60 reads a minute" in fc.inner_text(),
          "still full after a minute: says so plainly, nothing written, the card back at the top with the reason (%r)" % t[:200])
    check(page.evaluate("() => { var c = document.querySelector('#c-recon .c-failed'), h = document.querySelector('#c-recon .c-head'); return !!c && h.nextElementSibling === c; }"), "it's the first card under the heading")
    state["q429"] = 0
    page.context.close()

    # ---------- 8. the line-up (Dec 24): tap card after card in one spot; saves run in order; a second Always adds no second vendor ----------
    TABS = base_tabs(); TABS["Budgets"] = [["Month", "Category", "Budget", "Note"]]
    TABS["Statement Inbox"] = [TABS["Statement Inbox"][0], I("", "", "", 69, "Total out")] + [I("2026-12-0%d" % d, "BIG BOX %d" % d, "Big Box", 10 * d) for d in (1, 2, 3)] + \
        [I("2026-12-0%d" % d, "NEW SHOP", "New Shop", d) for d in (4, 5)] + [I("", "", "", 0, "Total in")]
    TABS["Vendors"] += [["Big Box", "Misc", ""]]
    page = new_page()
    tap(page.locator(".c-wait button", has_text="Review import"), page, 100); tap(page.locator(".c-wait button", has_text="Confirm"), page, 900)
    def fresh_cards(): return page.locator("#c-recon .c-card:not(.q-card)", has=page.locator(".c-tag", has_text="On the statement, not entered"))
    y_first = fresh_cards().first.bounding_box()["y"]
    state["q429"] = 1   # the first save waits a few seconds, so the next taps line up behind it
    order = []
    for k in range(3):
        c = fresh_cards().first
        order.append(c.inner_text().split("\n")[2] if len(c.inner_text().split("\n")) > 2 else "")
        check(abs(c.bounding_box()["y"] - y_first) < 2, "tap %d: the next card is in the same spot (%.0f)" % (k + 1, c.bounding_box()["y"]))
        c.locator("button", has_text=re.compile("^Add as Misc$")).click()
        page.wait_for_timeout(20)
    bar = txt(page, "#c-tray")
    check("Saving 3…" in bar and "trying again in" in bar, "three quick taps: the bar counts what's in line (%r)" % bar)
    page.locator("#c-tray .c-tray-head").click(); page.wait_for_timeout(20)
    check(page.locator("#c-tray .c-tray-row").count() >= 2, "tapping the bar lists the line-up")
    page.locator("#c-tray").screenshot(path="%s/tray-list.png" % SHOTS)
    # Dec 27 (Jensen): switching to Manual while saves are in line asks nothing; they go on in the background
    page.locator("#p-sub button[data-sub=manual]").click(); page.wait_for_timeout(20)
    check(page.locator("#p-manual").is_visible() and page.locator("#c-tray").is_hidden(), "Manual opens at once while saves are in line; the bar stays on Statement")
    for _ in range(20): page.wait_for_timeout(40); page.clock.run_for(500)
    page.locator("#p-sub button[data-sub=statement]").click(); page.wait_for_timeout(150)
    bigs = [r for r in TABS["Ledger"] if r[1] == "Big Box"]
    check([r[2] for r in bigs] == [10, 20, 30], "all three saved, once each, in tap order (%s)" % [r[2] for r in bigs])
    check(fresh_cards().filter(has_text="Big Box").count() == 0, "none of them came back")
    # two cards of a new vendor, both Always, tapped before the first is saved
    for k in range(2):
        c = fresh_cards().filter(has_text="New Shop").first
        tap(c.locator(".p-groups button", has_text="Surprises"), page, 0); c = fresh_cards().filter(has_text="New Shop").first
        tap(c.locator(".p-catlist button", has_text="Misc"), page, 0); c = fresh_cards().filter(has_text="New Shop").first
        if c.locator("button", has_text="Always").count(): tap(c.locator("button", has_text="Always"), page, 0); c = fresh_cards().filter(has_text="New Shop").first
        c.locator("button", has_text=re.compile("^Add as Misc$")).click(); page.wait_for_timeout(20)
    for _ in range(12): page.wait_for_timeout(40); page.clock.run_for(500)
    check(len([r for r in TABS["Vendors"] if r[0] == "New Shop"]) == 1 and len([r for r in TABS["Ledger"] if r[1] == "New Shop"]) == 2,
          "a second Always for the same new vendor: one Vendors row, both Ledger rows (%d, %d)" % (len([r for r in TABS["Vendors"] if r[0] == "New Shop"]), len([r for r in TABS["Ledger"] if r[1] == "New Shop"])))
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()

    check(not log["formula"], "no write ever touched E or G to J (%s)" % log["formula"])
    check(not log["updates"] and not log["appends"], "Reconcile writes only through the one-request batchUpdate (%s %s)" % (log["updates"], log["appends"]))
    check(not log["other"], "no unexpected requests (%s)" % log["other"])
    b.close()

bad = [w for ok, w in results if not ok]
print("reconcile_check: %d passed, %d failed" % (len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
