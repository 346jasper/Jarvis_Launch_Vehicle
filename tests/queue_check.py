"""queue_check.py: the sorting queue (Round 5) on the real purser.html at phone width, with Google faked out and a stand-in
sheet that takes spreadsheets.batchUpdate like the Sheets API and works out the Ledger's formula columns. Made-up people,
vendors and amounts (this repo is public).

Checks: the inbox sections in order (Unassigned, Tithe review, Whose eating out) with their counts; Venmo and Zelle get no
Always; Just this row writes only F; income for money in writes F and turns C positive; a refund with Always adds a Vendors
row and keeps the minus; a tithe payback takes the suggested purchase's category (C stays negative); Short-term loan and Loan
payback move "Borrowed from savings" up and back down; a deposit confirmed as Tithe; whose eating out; Not eating out with
Always changes the vendor's Vendors row; a card answered on the other phone; a failed write changes nothing; every answer is
ONE request and reads back; never E or G to J; layout at 360 and 390 px, light and dark. Screenshots go to /tmp/lv-shots.

Run: python3 tests/queue_check.py"""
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
def L(k, v, a, acct, src="Statement", recon="", over="", note=""): return [ks(k), v, a, acct, "", over, "", "", "", "", note, src, recon]
SAV = "Chase Savings (tithe)"
def base_tabs():
    return {
        "Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)],
        "Vendors": [["Vendor", "Default category", "Notes"], ["Green Grocer", "Groceries", ""], [SAV, "Tithe", ""], ["Noodle Barn", "Restaurants", ""],
                    ["Corner Shop", "Restaurants", ""], ["Card payment", "Transfer", ""]],
        "Categories": [["Category", "Group", "Kind", "Monthly budget", "Notes"], ["WET Design", "Income", "Income", 5000, ""], ["Haley's Job", "Income", "Income", 3000, ""],
                       ["Passive", "Income", "Income", "-", ""], ["Tithe", "Tithe", "Expense", 800, ""], ["Groceries", "Habits", "Expense", 900, ""],
                       ["J's Food Out", "Habits", "Expense", 100, ""], ["H's Food Out", "Habits", "Expense", 100, ""], ["Restaurants", "Habits", "Expense", 200, ""],
                       ["Other Stores", "Habits", "Expense", 90, ""], ["Gifts", "Habits", "Expense", 50, ""], ["Misc", "Surprises", "Expense", 300, ""],
                       ["Transfer", "Transfer", "Transfer", "-", ""], ["To Webull", "Savings", "Savings", "-", ""], ["Unassigned", "Surprises", "Expense", 0, ""],
                       ["Surprise income", "Income", "Income", "-", ""]],
        "Accounts": [["Account", "Used by", "Type", "Notes", "Color", "Short"], ["WF Chk", "J", "", "", "#AA2233", "WF"], ["Chs Chk", "J&H", "", "", "#113377", "Chs"],
                     ["Free", "H", "", "", "#66BBEE", "Free"], ["Amzn", "J", "", "", "#222833", "Amzn"], ["REI", "J", "", "", "#335533", "REI"]],
        "Groups": [["Group", "Color", "Order", "Notes"], ["Income", "#229944", 1, ""], ["Reoccurring", "#EEAA00", 2, ""], ["Habits", "#EE7711", 3, ""],
                   ["Surprises", "#DD2222", 4, ""], ["Tithe", "#6644DD", 5, ""], ["Transfer", "#888888", 6, ""], ["Savings", "#444444", 7, ""]],
        "Ledger": [["Date", "Vendor", "Amount", "Account", "Default category", "Override", "Category", "Group", "Kind", "Month", "Notes", "Source", "Reconciled"],
                   L("2026-11-02", "Venmo", 8, "Chs Chk"),                       # row 2: Unassigned
                   L("2026-11-09", "Venmo", 12.5, "Chs Chk"),                    # row 3: Unassigned (newest)
                   L("2026-10-15", "Zelle: Sam Example", -300, "Chs Chk"),       # row 4: money in → income
                   L("2026-10-20", "Bead Maker", -10.5, "REI"),                  # row 5: money in → a refund
                   L("2026-10-21", "Bead Maker", 40, "REI"),                     # row 6: its purchase (Unassigned)
                   L("2026-11-01", "Green Grocer", 6.25, "REI"),                 # row 7: the hint for row 8
                   L("2026-11-03", SAV, -6.25, "Chs Chk"),                       # row 8: payback out
                   L("2026-11-04", SAV, -400, "Chs Chk"),                        # row 9: payback out → short-term loan
                   L("2026-11-05", SAV, 50, "Chs Chk"),                          # row 10: deposit → Tithe
                   L("2026-11-08", SAV, 400, "Chs Chk"),                         # row 11: deposit → loan payback
                   L("2026-11-10", "Noodle Barn", 22, "Amzn"),                   # row 12: eating out
                   L("2026-11-11", "Noodle Barn", 18, "Amzn", "Jensen"),         # row 13: typed: no card
                   L("2026-11-12", "Corner Shop", 5, "Amzn"),                    # row 14: not eating out
                   L("2026-11-06", "Card payment", 100, "Chs Chk")],             # row 15: nothing
        "Statements": [["Account", "From", "To", "Notes"]],
        "Monthly": [["Month"]],
        "Statement Inbox": [["Account", "From", "To", "Date", "Bank text", "Vendor", "Amount", "Kind", "Notes"]]
    }
_base_tabs0 = base_tabs   # Dec 27: every sheet has the Surprises History tab (empty here), as the real one does
def base_tabs(): t = _base_tabs0(); t.setdefault("Surprises History", [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]]); return t
TABS = base_tabs()
SHEET_IDS = {t: 100 + i for i, t in enumerate(TABS)}
FORMULA = {"Ledger": {5, 7, 8, 9, 10}}   # 1-based: E, G, H, I, J
log = {"updates": [], "appends": [], "deletes": [], "formula": [], "cells": [], "structural": [], "other": []}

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

state = {"email": J_MAIL, "fail_struct": False}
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
            log["structural"].append(len(body["requests"]))
            for rq in body["requests"]:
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
        t = page.locator(sel).first.inner_text() if page.locator(sel).count() else ""
        return t + ("\n" + txt(page, "#c-tray") if sel == "#c-recon" else "")
    def tap(loc, page, ms=900): loc.click(); wait(page, ms)
    def qcard(page, text): return page.locator("#c-recon .q-card", has_text=text).first
    def secs(page): return page.evaluate("() => [...document.querySelectorAll('.q-sec h3')].map(e => e.textContent)")
    def led(row): return ledger()[row - 1]
    def nstruct(): return len(log["structural"])
    def pick(card, page, group, cat):
        tap(card.locator(".p-groups button", has_text=group), page, 150); tap(card.locator(".p-catlist button", has_text=cat), page, 150)

    page = new_page()
    check(secs(page) == ["Unassigned · 5", "Tithe review · 4", "Whose eating out · 2"], "sections in order with counts (%s)" % secs(page))
    # Dec 10: the inbox lives on Scribe → Statement; the count on the Scribe tab and on Statement; nothing of it on the Cover
    nav = page.evaluate("""() => ({ tab: document.getElementById('p-tabn').textContent, tabHidden: document.getElementById('p-tabn').hidden,
      sub: document.querySelector('#p-sub button[data-sub=statement]').textContent, inCover: !!document.querySelector('#p-tab-cover #c-recon'),
      inScribe: !!document.querySelector('#p-tab-scribe #p-statement #c-recon'), manual: document.getElementById('p-manual').hidden })""")
    check(nav == {"tab": "11", "tabHidden": False, "sub": "Statement · 11", "inCover": False, "inScribe": True, "manual": True}, "inbox under Scribe → Statement, count on the tab and the half (%s)" % nav)
    # the pickers' group buttons take their group's color (Groups tab), like the Ledger's group buttons; Other = Transfer's
    c = qcard(page, "Nov 9")
    cols = page.evaluate("""(c) => [...c.querySelectorAll('.p-groups button')].map(b => [b.textContent, b.style.getPropertyValue('--g'), getComputedStyle(b).borderLeftColor])""", c.element_handle())
    want = {"Habits": "#EE7711", "Reoccurring": "#EEAA00", "Surprises": "#DD2222", "Tithe": "#6644DD", "Other": "#888888"}
    check(cols and all(want.get(n) == g for n, g, _ in cols) and all(bl != "rgba(0, 0, 0, 0)" for _, _, bl in cols), "card picker: each group button in its group's color (%s)" % cols)
    tap(c.locator(".p-groups button", has_text="Habits"), page, 150)
    bg = page.evaluate("""() => { var b = [...document.querySelectorAll('#c-recon .p-groups button')].find(b => b.getAttribute('aria-expanded') === 'true'); return b && getComputedStyle(b).backgroundColor; }""")
    check(bg == "rgb(238, 119, 17)", "an open group fills with its color (%s)" % bg)
    tap(qcard(page, "Nov 9").locator(".p-groups button", has_text="Habits"), page, 150)
    page.locator("#p-sub button[data-sub=manual]").click(); wait(page, 150)
    sc = page.evaluate("""() => [...document.querySelectorAll('#p-groups button')].map(b => [b.textContent, b.style.getPropertyValue('--g')])""")
    check(sc and all(want.get(n, "#229944" if n == "Income" else None) == g for n, g in sc), "Scribe's group buttons in their groups' colors (%s)" % sc)
    page.locator("#p-sub button[data-sub=statement]").click(); wait(page, 150)
    check("Inbox · 11" in txt(page, ".c-head"), "Inbox heading counts the cards (%r)" % txt(page, ".c-head"))
    vend = page.evaluate("() => [...document.querySelectorAll('.q-card')].map(c => c.querySelector('.c-line + .c-line b').textContent)")
    check(vend[:5] == ["Venmo", "Venmo", "Bead Maker", "Bead Maker", "Zelle: Sam Example"], "Unassigned newest first (%s)" % vend[:5])
    check("Venmo has 2 Unassigned rows ($20.50 out)" in txt(page, "#c-recon .q-card"), "Venmo: how many rows")
    owed0 = txt(page, ".q-owed"); check("$0.00" in owed0, "nothing borrowed yet (%r)" % owed0)

    check("Bead Maker has 2 Unassigned rows ($40.00 out · $10.50 in)" in txt(page, "#c-recon"), "a vendor with money both ways shows both")
    # Venmo: Just this row; never Always
    c = qcard(page, "Nov 9"); pick(c, page, "Habits", "Gifts")
    check(c.locator("button", has_text="Always").count() == 0 and "one row at a time" in c.inner_text(), "Venmo: no Always")
    n0 = nstruct(); tap(c.locator("button", has_text="Just this row"), page)
    check(nstruct() == n0 + 1 and led(3)[5] == "Gifts" and led(3)[2] == 12.5 and led(2)[5] == "", "Just this row: one request, only that row's F")
    check(secs(page)[0] == "Unassigned · 4" and "Gifts" in txt(page, ".q-sec + .p-msg"), "card gone, message under its section (%s)" % txt(page, ".q-sec + .p-msg"))

    # money in: income turns it positive
    c = qcard(page, "Zelle: Sam Example")
    check(c.locator(".p-seg button").first.inner_text() == "Surprise income" and c.locator("button", has_text="Always").count() == 0, "money in: Surprise income first")
    tap(c.locator("button", has_text="Surprise income"), page)
    check(led(4)[5] == "Surprise income" and led(4)[2] == 300 and led(4)[8] == "Income", "income: F set, amount positive")

    # money in as a refund, Always: Vendors row added, the minus kept; its purchase sorts itself too
    c = qcard(page, "Oct 20"); tap(c.locator("button", has_text="A refund of"), page, 150)
    c = qcard(page, "Oct 20"); pick(c, page, "Habits", "Other Stores")
    tap(c.locator("button", has_text="Always: every Bead Maker row (2)"), page)
    vrow = TABS["Vendors"][-1]
    check(vrow[0] == "Bead Maker" and vrow[1] == "Other Stores" and "sorting queue by Jensen" in vrow[2], "Always: Vendors row (%s)" % vrow)
    check(led(5)[2] == -10.5 and led(5)[6] == "Other Stores" and led(6)[6] == "Other Stores" and led(5)[5] == "", "refund keeps its minus; both rows follow Vendors")
    check(secs(page)[0] == "Unassigned · 1", "two cards gone with one answer (%s)" % secs(page))

    # tithe: payback with the suggested purchase
    c = qcard(page, "Nov 3")
    check("Same amount, 2 days before: Green Grocer $6.25 (REI) · Groceries" in c.inner_text(), "payback hint (%r)" % c.inner_text())
    tap(c.locator("button", has_text="Covered Groceries"), page)
    check(led(8)[5] == "Groceries" and led(8)[2] == -6.25, "payback: Override Groceries, amount still negative")
    # short-term loan: owed goes up at once
    tap(qcard(page, "Nov 4").locator("button", has_text="Short-term loan"), page)
    check(led(9)[5] == "Transfer" and "$400.00" in txt(page, ".q-owed") and page.locator(".q-owed.bad").count() == 1, "loan out: owed $400 (%r)" % txt(page, ".q-owed"))
    tap(qcard(page, "Nov 8").locator("button", has_text="Loan payback"), page)
    check(led(11)[5] == "Transfer" and "$0.00" in txt(page, ".q-owed"), "loan payback: owed back to $0")
    tap(qcard(page, "Nov 5").locator("button", has_text="Tithe"), page)
    check(led(10)[5] == "Tithe" and led(10)[2] == 50, "deposit confirmed: Override Tithe")
    check(not any(s.startswith("Tithe review") for s in secs(page)), "tithe review done")

    # eating out
    tap(qcard(page, "Noodle Barn").locator("button", has_text="J's"), page)
    check(led(12)[5] == "J's Food Out" and led(13)[5] == "", "J's: only that row (the typed one never had a card)")
    c = qcard(page, "Corner Shop"); tap(c.locator("button", has_text="Not eating out"), page, 150)
    c = qcard(page, "Corner Shop")
    pick(c, page, "Habits", "Other Stores")
    tap(c.locator("button", has_text="Always: every Corner Shop row"), page)
    cs = [r for r in TABS["Vendors"] if r[0] == "Corner Shop"]
    check(len(cs) == 1 and cs[0][1] == "Other Stores" and led(14)[6] == "Other Stores" and led(14)[5] == "", "Not eating out, Always: Corner Shop's Vendors row changed")

    # the other phone answers first; then a failed write
    c = qcard(page, "Venmo"); pick(c, page, "Habits", "Gifts")
    setcell("Ledger", 2, 6, "Groceries"); n0 = nstruct()
    tap(c.locator("button", has_text="Just this row"), page)
    check(nstruct() == n0 and led(2)[5] == "Groceries" and "other phone" in txt(page, "#c-recon"), "answered on the other phone: nothing written")
    setcell("Ledger", 2, 6, ""); page.context.close(); page = new_page()
    state["fail_struct"] = True; before = copy.deepcopy(TABS)
    c = qcard(page, "Venmo"); pick(c, page, "Habits", "Gifts"); tap(c.locator("button", has_text="Just this row"), page)
    check(TABS == before and "Not saved" in txt(page, "#c-recon"), "a failed write changes nothing")
    state["fail_struct"] = False
    check(not log["formula"], "never E or G to J (%s)" % log["formula"])
    check(all(t != "Ledger" or col in (3, 6) for t, r, col in log["cells"]), "Ledger: only C and F written")
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()

    # Reimbursements (Dec 20): Work expense rows in Attention needed, checked off one by one (a line in K Notes)
    TABS.clear(); TABS.update(base_tabs())
    TABS["Categories"] = [r if r[0] != "Unassigned" else ["Unassigned", "Attention needed", "Expense", 0, ""] for r in TABS["Categories"]] + [["Work expense", "Attention needed", "Expense", "-", ""]]
    TABS["Groups"] = TABS["Groups"][:5] + [["Attention needed", "#0C8599", 5, ""], ["Tithe", "#6644DD", 6, ""], ["Transfer", "#888888", 7, ""], ["Savings", "#444444", 8, ""]]
    TABS["Ledger"] += [L("2026-08-03", "Car Rental Co", 27.5, "Amzn", note="Bank: CAR RENTAL CO DUBAI", over="Work expense"),   # row 16
                       L("2026-08-07", "Hotel Example", 84.1, "Amzn", over="Work expense"),                                     # row 17
                       L("2026-07-20", "Train Example", 12, "Free", over="Work expense", note="Paid back 2026-11-30 (Haley).")]  # row 18
    log["cells"].clear()
    page = new_page()
    sec = page.locator("#c-recon .r-sec")
    t = txt(page, "#c-recon .r-sec")
    check(sec.count() == 1 and "Reimbursements" in t and "$111.60" in t and "2 waiting on WET" in t, "the section: total and count (%r)" % t)
    names = page.evaluate("() => [...document.querySelectorAll('.r-sec .r-item:not(.r-done) .r-v')].map(e => e.textContent)")
    check(names == ["Car Rental Co", "Hotel Example"], "oldest first (%s)" % names)
    check("Paid back (1)" in t and page.locator(".r-sec .r-done").count() == 0, "Paid back folded, with its count")
    check(secs(page)[0].startswith("Unassigned"), "Unassigned still the first inbox section (Venmo etc. now in Attention needed) (%s)" % secs(page))
    tap(sec.locator(".r-item .r-box").first, page)
    note = led(16)[10]
    check(note.startswith("Bank: CAR RENTAL CO DUBAI | Paid back 2026-12-") and note.endswith(").") , "check off: the note keeps its text, gains the paid-back line (%r)" % note)
    check([c for c in log["cells"] if c[0] == "Ledger"] == [("Ledger", 16, 11)], "only K16 written (%s)" % log["cells"])
    t = txt(page, "#c-recon .r-sec")
    check("$84.10" in t and "1 waiting on WET" in t and "marked paid back" in t and "Paid back (2)" in t, "the list updates and says so (%r)" % t)
    check(led(16)[6] == "Work expense" and led(16)[2] == 27.5, "the expense itself is unchanged: still Work expense, same amount")
    tap(page.locator(".r-sec .r-undo"), page)
    check(led(16)[10] == "Bank: CAR RENTAL CO DUBAI" and "2 waiting on WET" in txt(page, "#c-recon .r-sec"), "Undo puts the note back exactly (%r)" % led(16)[10])
    tap(page.locator(".r-sec .r-fold"), page, 200)
    check(page.locator(".r-sec .r-done").count() == 1 and "paid back Nov 30 · Haley" in txt(page, ".r-sec .r-done"), "Paid back opens: date and who")
    tap(page.locator(".r-sec .r-done .r-box"), page)
    check(led(18)[10] == "" and "3 waiting on WET" in txt(page, "#c-recon .r-sec"), "unchecking a paid one puts it back on the list")
    check(not log["formula"] and not page._errs, "no formula cells, no page errors (%s %s)" % (log["formula"], page._errs))
    for w in (360, 390):
        for th in ("light", "dark"):
            pg = new_page(w, th)
            over = pg.evaluate("() => document.documentElement.scrollWidth")
            small = pg.evaluate("() => [...document.querySelectorAll('.r-sec button')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 40).length")
            check(over <= w and small == 0, "%d px %s: Reimbursements fits, taps 40 px+ (%s, %s)" % (w, th, over, small))
            pg.locator(".r-sec").screenshot(path="%s/reimb-%d-%s.png" % (SHOTS, w, th))
            pg.context.close()
    page.context.close()

    # layout
    TABS.clear(); TABS.update(base_tabs())
    for w in (360, 390):
        for th in ("light", "dark"):
            page = new_page(w, th)
            over = page.evaluate("() => document.documentElement.scrollWidth")
            small = page.evaluate("() => [...document.querySelectorAll('.q-card button')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 40).length")
            cut = page.evaluate("() => [...document.querySelectorAll('.q-card button')].filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent)")
            check(over <= w and small == 0 and not cut, "%d px %s: no sideways scroll, taps 40 px+, no cut buttons (%s, %s, %s)" % (w, th, over, small, cut))
            page.screenshot(path="%s/queue-%d-%s.png" % (SHOTS, w, th), full_page=True)
            page.locator("#p-sub button[data-sub=manual]").click(); wait(page, 150)
            page.locator("#p-groups button", has_text="Habits").click(); wait(page, 150)
            over2 = page.evaluate("() => document.documentElement.scrollWidth")
            check(over2 <= w, "%d px %s: Scribe · Manual fits (%s)" % (w, th, over2))
            page.screenshot(path="%s/scribe-manual-%d-%s.png" % (SHOTS, w, th))
            page.context.close()
    b.close()

srv.shutdown()
bad = [w for ok, w in results if not ok]
print("queue_check: %d passed, %d failed" % (len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
