"""purser_check.py: The Purser, step 1 (quick entry), on the real purser.html at phone width, with Google
faked out and a stand-in sheet that takes writes like the Sheets API and works out the Ledger's formula
columns (E, G to J) the way the real sheet does. Made-up vendors and amounts (this repo is public).

Checks (Round 2 at the end): the Cover / Scribe / Ledger tabs and the Ledger list (order, colors, badges, refunds, filters,
Show all, details, edit and delete from the list, back to the same spot). Step 1 checks: sign-in and who it is; the account pre-picked; vendor suggestions and the pre-picked category;
the saved row cell by cell (A to D, F, K, L, N only; never E, G to J or M); the month line after saving;
Override; a new vendor (Always / Just this once); the double-entry and big-amount warnings; future dates;
editing and deleting (also after the other phone changed the Ledger); a reconciled entry locked; Haley's
phone; an unknown account; an expired sign-in keeping what was typed; the sheet check; layout at 360 and
390 px in light and dark. Screenshots go to /tmp/lv-shots.

Run: python3 tests/purser_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 11, 29, 18, 30, tzinfo=LA)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)
def ks(k): return (datetime.strptime(k, "%Y-%m-%d") - datetime(1899, 12, 30)).days

SETTINGS = ["Value", 0.12, 0.04, 0.07, "", "", "Work", "Jensen", "Haley", "", "cal", 8, 9, 7, 6, 7, 6, 42, "", "", 30, 40, 96, 45, "jensen.test@example.com", "haley.test@example.com"]
def base_tabs():
    st = lambda k, v, a, acct: [ks(k), v, a, acct, "", "", "", "", "", "", "", "Statement", ks("2026-11-29")]
    return {
        "Settings": [["Setting %d" % (i + 1), v] for i, v in enumerate(SETTINGS)],
        "Vendors": [["Vendor", "Default category", "Notes"], ["Vallarta", "Groceries", ""], ["Als Asian", "Restaurants", ""], ["Amazon", "Amazon", ""],
                    ["Chase Freedom card payment", "Transfer", ""], ["Spectrum", "Spectrum", ""]],
        "Categories": [["Category", "Group", "Kind", "Monthly budget", "Notes"], ["WET Design", "Income", "Income", 5000, ""], ["Tithe", "Tithe", "Expense", 500, ""], ["Church gift", "Giving", "Expense", 0, "old group word still grouped"],
                       ["Spectrum", "Reoccurring", "Expense", 100, ""], ["Laundry", "Reoccuring", "Expense", 10, "old spelling still grouped"], ["J's Food Out", "Habits", "Expense", 100, ""], ["H's Food Out", "Habits", "Expense", 100, ""],
                       ["Restaurants", "Habits", "Expense", 200, ""], ["Amazon", "Habits", "Expense", 100, ""], ["Groceries", "Habits", "Expense", 900, ""],
                       ["Gifts", "Habits", "Expense", 50, ""], ["Misc", "Surprises", "Expense", 300, ""], ["Transfer", "Transfer", "Transfer", "-", ""],
                       ["Unassigned", "Surprises", "Expense", 0, ""]],
        "Accounts": [["Account", "Used by", "Type", "Notes", "Color", "Short"], ["WF Chk", "J", "Checking", "", "#AA2233", "WF"], ["Chs Chk", "J&H", "Checking", "", "#113377", "Chs"],
                     ["Disco", "J", "Credit card", "", "#DD6611", "Disc"], ["Free", "H", "Credit card", "", "#66BBEE", "Free"], ["Amzn", "J", "Credit card", "", "#222833", "Amzn"],
                     ["REI", "J", "Credit card", "", "#335533", ""]],
        "Groups": [["Group", "Color", "Order", "Notes"], ["Income", "#229944", 1, ""], ["Reoccurring", "#EEAA00", 2, ""], ["Habits", "#EE7711", 3, ""],
                   ["Surprises", "#DD2222", 4, ""], ["Tithe", "#6644DD", 5, ""], ["Transfer", "#888888", 6, ""], ["Savings", "#444444", 7, ""]],
        "Ledger": [["Date", "Vendor", "Amount", "Account", "Default category", "Override", "Category", "Group", "Kind", "Month", "Notes", "Source", "Reconciled"],
                   st("2026-11-02", "Vallarta", 100.25, "Disco"), st("2026-11-05", "Als Asian", 60, "Disco"), st("2026-11-08", "Venmo", 12, "Chs Chk"),
                   st("2026-10-30", "Vallarta", 99, "Disco"), st("2026-11-10", "Chase Freedom card payment", 400, "Chs Chk")],
        "Statements": [["Account", "From", "To", "Notes"]],          # read by the Cover (Round 3); Reconcile itself is tests/reconcile_check.py
        "Monthly": [["Month"]],                                      # read by the Cover's rings (Round 4); tests/rings_check.py checks them
        "Statement Inbox": [["Account", "From", "To", "Date", "Bank text", "Vendor", "Amount", "Kind", "Notes"]]
    }
_base_tabs0 = base_tabs   # Dec 27: every sheet has the Surprises History tab (empty here), as the real one does
def base_tabs(): t = _base_tabs0(); t.setdefault("Surprises History", [["Month", "Auto", "Medical", "Travel", "Misc", "Notes"]]); return t
TABS = base_tabs()
SHEET_IDS = {t: 100 + i for i, t in enumerate(TABS)}
FORMULA = {"Ledger": {5, 7, 8, 9, 10}}   # 1-based: E, G, H, I, J
log = {"updates": [], "appends": [], "deletes": [], "formula": [], "recon": [], "other": []}

def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def parse(r):
    m = re.match(r"^'?(.+?)'?!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$", r)
    tab = m.group(1).replace("''", "'"); c1 = m.group(2); r1 = m.group(3); c2 = m.group(4) or c1; r2 = m.group(5) if m.group(4) else r1
    return tab, colnum(c1), int(r1) if r1 else 1, colnum(c2), int(r2) if r2 else None
def computed(tab):
    """the tab as the Sheets API would serve it: the Ledger's formula columns worked out like the real ARRAYFORMULAs"""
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
            d = datetime(1899, 12, 30) + __import__("datetime").timedelta(days=int(r[0])); r[9] = ks("%04d-%02d-01" % (d.year, d.month))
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
    if tab == "Ledger" and col == 13: log["recon"].append((row, v))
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

state = {"email": "jensen.test@example.com", "expire": False}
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
        if state["expire"]: return route.fulfill(status=401, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Request had invalid authentication credentials."}}))
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if path.endswith("/values:batchGet"):
            if any(parse(r)[0] not in TABS for r in q["ranges"]): return route.fulfill(status=400, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Unable to parse range"}}))
            return ok({"valueRanges": [get_range(r) for r in q["ranges"]]})
        body = json.loads(request.post_data or "{}")
        if path.endswith("/values:batchUpdate"):
            assert body["valueInputOption"] == "RAW"
            for d in body["data"]:
                tab, c1, r1, c2, r2 = parse(d["range"])
                for i, vals in enumerate(d["values"]):
                    for j, v in enumerate(vals):
                        if v is not None: setcell(tab, r1 + i, c1 + j, v)
                log["updates"].append(d["range"])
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
    if u.startswith("http://127.0.0.1"): return route.continue_()
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/purser.html" % PORT

def ledger(): return computed("Ledger")
def manual(): return [(i + 1, r) for i, r in enumerate(ledger()) if i > 0 and len(r) > 11 and r[11] not in ("", None, "Statement")]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(width=390, theme=None, signed=True, scribe=True):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": width, "height": 900}, device_scale_factor=2,
                            color_scheme="dark" if theme == "dark" else "light")
        ctx.route("**/*", handle)
        if signed:
            ctx.add_init_script("try { localStorage.setItem('lv-google', JSON.stringify({ t: 'tok', exp: 4102444800000, email: '%s' })); } catch (e) {}" % state["email"])
        page = ctx.new_page(); page._errs = []
        page.on("pageerror", lambda e: page._errs.append(str(e)))
        page.clock.install(time=NOW)
        page.goto(URL)
        for _ in range(8): page.wait_for_timeout(50); page.clock.run_for(150)
        page._opened = page.evaluate("() => [...document.querySelectorAll('.p-tabs button[aria-selected=true]')].map(b => b.getAttribute('data-tab'))")
        if scribe and page.locator("#p-main").is_visible(): page.locator(".p-tabs button[data-tab=scribe]").click(); page.clock.run_for(100)   # Dec 27: the page opens on the Cover
        return page
    def txt(page, sel):   # #c-recon also reads the bottom bar (Dec 24: save results moved there)
        t = page.evaluate("(s) => { var e = document.querySelector(s); return e && !e.closest('[hidden]') ? e.textContent : ''; }", sel)
        return t + ("\n" + txt(page, "#c-tray") if sel == "#c-recon" else "")
    def visible(page, sel): return page.evaluate("(s) => { var e = document.querySelector(s); return !!e && !e.closest('[hidden]'); }", sel)
    def pressed(page, box): return page.evaluate("(s) => [...document.querySelectorAll(s + ' button[aria-pressed=\"true\"]')].map(b => b.textContent)", box)
    def wait(page, ms=500):
        for _ in range(max(1, ms // 100)): page.wait_for_timeout(40); page.clock.run_for(100)
    GROUP = {"J's Food Out": "Habits", "H's Food Out": "Habits", "Restaurants": "Habits", "Groceries": "Habits", "Gifts": "Habits", "Amazon": "Habits",
             "Spectrum": "Reoccurring", "Misc": "Surprises", "Tithe": "Tithe", "WET Design": "Income", "Transfer": "Other"}
    def pick_cat(page, name):
        if not visible(page, "#p-catlist") or page.get_attribute("#p-groups button[aria-expanded=\"true\"]", "aria-expanded") is None or \
           page.locator("#p-groups button[aria-expanded=\"true\"]").inner_text() != GROUP[name]:
            page.locator("#p-groups button", has_text=re.compile("^" + GROUP[name] + "$")).click()
        page.locator("#p-catlist button", has_text=re.compile("^" + re.escape(name) + "$")).click()
    def save(page): page.click("#p-save"); wait(page, 700)

    # ---------- 1. Jensen opens, nothing typed in yet ----------
    page = new_page()
    check(visible(page, "#p-main") and not visible(page, "#p-signin"), "signed in: the form shows, no sign-in button")
    navs = page.evaluate("() => [...document.querySelectorAll('nav.lv-parts .lv-part')].map(e => [e.tagName, e.textContent, e.classList.contains('here'), e.getAttribute('href')])")
    check(navs == [["A", "Crow's Nest", False, "crows-nest.html"], ["A", "Helm", False, "./"], ["A", "Chartroom", False, "chartroom.html"], ["BUTTON", "Purser", True, None], ["A", "Galley", False, "galley.html"]],
          "icon bar: five parts, Purser marked here, the other four are links (Chartroom since Dec 27) (%s)" % navs)
    check(page.evaluate("() => document.querySelectorAll('#p-groups button').length") == 6 and not visible(page, "#p-catlist"),
          "category: six groups shown, no long list until one is tapped")
    check("Jensen" in txt(page, "#p-status"), "status names Jensen")
    # Dec 10: the name line carries this month's net so far (Monthly D's rule), worked out here from the stand-in sheet
    def expect_net(month):
        vend = {r[0].lower(): r[1] for r in TABS["Vendors"][1:] if r and r[0]}
        kind = {r[0]: r[2] for r in TABS["Categories"][1:] if r}
        n = 0
        for r in TABS["Ledger"][1:]:
            if not isinstance(r[0], (int, float)) or not isinstance(r[2], (int, float)): continue
            if (datetime(1899, 12, 30) + timedelta(days=int(r[0]))).strftime("%Y-%m") != month: continue
            cat = r[5] or vend.get(str(r[1]).lower(), "Unassigned")
            k = kind.get(cat, ""); n += round(r[2] * 100) if k == "Income" else -round(r[2] * 100) if k == "Expense" else 0
        return n
    net = expect_net("2026-11"); want = ("+" if net > 0 else "−" if net < 0 else "") + "$" + format(round(abs(net) / 100), ",")
    st = txt(page, "#p-status")
    check(st == "Jensen · Nov so far " + want, "name line: November's net so far (%r, want %s)" % (st, want))
    page.click("#p-status"); wait(page, 50)
    check(txt(page, "#p-status").startswith("Jensen · updated "), "tap: when it was last read (%r)" % txt(page, "#p-status"))
    page.click("#p-status"); wait(page, 50)
    check(pressed(page, "#p-acct") == ["REI"], "Jensen's first account is REI")
    check(not visible(page, "#p-check"), "no sheet check problems")
    check(page.input_value("#p-date") == "2026-11-29", "date defaults to today")
    check("No entries typed in yet" in txt(page, "#p-recent"), "empty recent list says so")
    page.screenshot(path=SHOTS + "/purser-390-empty.png", full_page=True)

    # ---------- 2. a plain purchase with a suggested vendor ----------
    page.fill("#p-amount", "12.50"); page.fill("#p-vendor", "vall"); wait(page, 100)
    chips = page.evaluate("() => [...document.querySelectorAll('#p-sugg button')].map(b => b.textContent)")
    check(chips and chips[0] == "VallartaGroceries", "typing 'vall' suggests Vallarta with its category (%s)" % chips)
    page.locator("#p-sugg button").first.click(); wait(page, 50)
    check(page.input_value("#p-vendor") == "Vallarta" and txt(page, "#p-cat") == "Groceries", "tapping it fills Vallarta and pre-picks Groceries")
    check(not visible(page, "#p-newv"), "a known vendor gets no Always / Just this once")
    page.fill("#p-note", "milk"); save(page)
    rows = manual()
    check(len(rows) == 1, "one Manual row added")
    r = rows[0][1]
    check(rows[0][0] == 7 and r[:4] == [ks("2026-11-29"), "Vallarta", 12.5, "REI"], "row 7: A date serial, B vendor, C amount, D account (%s)" % r[:4])
    check(r[5] == "" and r[10] == "milk" and r[11] == "Jensen" and r[12] == "" and r[13] == "", "F blank, K note, L Jensen (merged Source), M blank, nothing in N")
    check(r[6] == "Groceries", "the sheet's own formula gives it Groceries")
    done = txt(page, "#p-done")
    check("Saved: $12.50 at Vallarta (Groceries, REI)" in done, "saved line (%s)" % done)
    check("Groceries: $112.75 of $900.00 this month" in done, "month line: 100.25 + 12.50, October's row left out")
    check(page.evaluate("() => document.querySelector('#p-done .p-meter i').style.width") == "12.5%", "meter at 112.75 / 900 = 12.5%")
    check(page.input_value("#p-amount") == "" and page.input_value("#p-vendor") == "" and pressed(page, "#p-acct") == ["REI"], "form cleared, account kept")
    check("Vallarta" in txt(page, "#p-recent") and "$12.50" in txt(page, "#p-recent"), "the entry shows in Recent entries")
    page.screenshot(path=SHOTS + "/purser-390-saved.png", full_page=True)

    # ---------- 3. Override, another account ----------
    page.fill("#p-amount", "30"); page.fill("#p-vendor", "Als Asian"); wait(page, 50)
    check(txt(page, "#p-cat") == "Restaurants", "typing the full name pre-picks Restaurants")
    pick_cat(page, "J's Food Out")
    check("Override" in txt(page, "#p-catnote"), "changing the category says Override")
    page.locator("#p-acct button", has_text="Disco").click(); save(page)
    r = manual()[-1][1]
    check(r[1] == "Als Asian" and r[3] == "Disco" and r[5] == "J's Food Out" and r[6] == "J's Food Out", "Override written to F, account Disco")
    check("J's Food Out: $30.00 of $100.00 this month" in txt(page, "#p-done"), "month line for the Override category")
    check(pressed(page, "#p-acct") == ["Disco"], "the account just used stays picked")

    # ---------- 4. refund, and a new vendor with Always ----------
    page.fill("#p-amount", "8.99"); page.click("#p-refund"); page.fill("#p-vendor", "Corner Market"); wait(page, 50)
    check(page.inner_text("#p-refund") == "\u00b1" and page.inner_text("#p-cur") == "\u2212$" and "money back" in txt(page, "#p-signhint"), "the \u00b1 button turns the amount to minus and says so")
    check(visible(page, "#p-newv") and "isn't on the Vendors list" in txt(page, "#p-newv"), "new vendor: Always / Just this once shows")
    check(txt(page, "#p-cat") == "pick a group, then the category", "nothing pre-picked for a vendor never seen")
    save(page)
    check("pick Always or Just this once" in txt(page, "#p-err") and "Pick a category" in txt(page, "#p-err"), "Save refused until both are picked")
    page.locator("#p-newv button", has_text="Always").click(); wait(page, 50)
    offered = []
    for g in ("Habits", "Reoccurring", "Surprises", "Tithe", "Income", "Other"):
        page.locator("#p-groups button", has_text=re.compile("^" + g + "$")).click(); wait(page, 20)
        offered += page.evaluate("() => [...document.querySelectorAll('#p-catlist button')].map(b => b.textContent)")
    check("Unassigned" not in offered and sorted(offered) == sorted(["WET Design", "Tithe", "Spectrum", "J's Food Out", "H's Food Out", "Restaurants", "Amazon", "Groceries", "Gifts", "Misc", "Transfer", "Laundry", "Church gift"]),
          "every category but Unassigned sits under exactly one group (%s)" % offered)
    page.locator("#p-groups button", has_text="Other").click(); wait(page, 20)
    check(not visible(page, "#p-catlist"), "tapping the open group again closes its list")
    pick_cat(page, "Groceries"); n_app = len(log["appends"]); save(page)
    vend = TABS["Vendors"][-1]
    check(vend[:2] == ["Corner Market", "Groceries"] and "Added from the Purser by Jensen, 2026-11-29" in vend[2], "Always added a Vendors row (%s)" % vend)
    check([a[0] for a in log["appends"][n_app:]] == ["Vendors", "Ledger"], "Vendors first, then the Ledger")
    r = manual()[-1][1]
    check(r[2] == -8.99 and r[5] == "" and r[6] == "Groceries", "refund saved negative, no Override, the new Vendors row sorts it")
    check("Groceries: $103.76 of $900.00" in txt(page, "#p-done"), "the refund lowers the month total (112.75 - 8.99)")
    check(page.get_attribute("#p-refund", "aria-checked") == "false", "Refund switch resets after saving")

    # ---------- 5. new vendor, Just this once ----------
    page.fill("#p-amount", "25"); page.fill("#p-vendor", "Flower Stand"); wait(page, 50)
    page.locator("#p-newv button", has_text="Just this once").click(); pick_cat(page, "Gifts"); nv = len(TABS["Vendors"]); save(page)
    check(len(TABS["Vendors"]) == nv, "Just this once adds no Vendors row")
    r = manual()[-1][1]
    check(r[1] == "Flower Stand" and r[5] == "Gifts" and r[4] == "Unassigned" and r[6] == "Gifts", "Just this once = Override Gifts (E stays Unassigned)")
    page.fill("#p-vendor", "flower"); wait(page, 50)
    check(page.evaluate("() => document.querySelector('#p-sugg button').textContent") == "Flower StandGifts", "next time, 'flower' suggests Flower Stand with the Override it got")
    page.locator("#p-sugg button").first.click(); wait(page, 30)
    check(txt(page, "#p-cat") == "Gifts", "and tapping it pre-picks Gifts")
    page.fill("#p-vendor", ""); wait(page, 30)

    # ---------- 6. warnings: double entry, big amount, future date ----------
    n0 = len(manual())
    page.fill("#p-amount", "12.5"); page.fill("#p-vendor", "Vallarta"); wait(page, 30); page.locator("#p-acct button", has_text="REI").click(); save(page)
    check(visible(page, "#p-warn") and "Jensen already entered $12.50 at Vallarta on 2026-11-29" in txt(page, "#p-warn"), "double entry asks first")
    check(len(manual()) == n0, "nothing saved while it asks")
    page.click("#p-warnback"); check(not visible(page, "#p-warn") and page.input_value("#p-amount") == "12.5", "Go back keeps the form")
    page.click("#p-save"); wait(page, 100); page.click("#p-warnok"); wait(page, 700)
    check(len(manual()) == n0 + 1, "Save anyway saves it")
    page.fill("#p-amount", "1500"); page.fill("#p-vendor", "Spectrum"); wait(page, 30); save(page)
    check("That's $1,500.00. Is the amount right?" in txt(page, "#p-warn"), "a big amount asks")
    page.click("#p-warnback")
    page.fill("#p-amount", "15"); page.fill("#p-date", "2026-11-30"); page.dispatch_event("#p-date", "change"); save(page)
    check("The date is in the future." in txt(page, "#p-err") and len(manual()) == n0 + 1, "a future date is refused")
    page.fill("#p-date", "2026-11-29"); page.dispatch_event("#p-date", "change"); wait(page, 30)
    check(page.is_disabled("#p-dnext"), "+ is off on today")
    page.click("#p-dprev"); page.click("#p-dprev"); wait(page, 30)
    check(page.input_value("#p-date") == "2026-11-27" and not page.is_disabled("#p-dnext"), "\u2212 twice steps back to 2026-11-27, + is on")
    page.click("#p-dnext"); page.click("#p-dnext"); wait(page, 30)
    check(page.input_value("#p-date") == "2026-11-29" and page.is_disabled("#p-dnext"), "+ steps forward and stops at today")
    page.click("#p-dprev"); page.fill("#p-amount", "abc"); save(page)
    check("The amount should look like 12.34." in txt(page, "#p-err"), "a bad amount is explained")
    page.fill("#p-amount", "15"); page.dispatch_event("#p-amount", "input"); save(page)
    r = manual()[-1][1]
    check(r[0] == ks("2026-11-28") and r[1] == "Spectrum" and r[2] == 15, "\u2212 sets the date a day back (2026-11-28)")

    # ---------- 7. edit ----------
    target_row, target = [x for x in manual() if x[1][1] == "Als Asian"][0]
    nrows = len(TABS["Ledger"]); nupd = len(log["updates"])
    page.locator("#p-recent button", has_text="Als Asian").click(); wait(page, 100)
    check(visible(page, "#p-edithead") and "Editing Jensen's entry from 2026-11-29" in txt(page, "#p-edithead"), "tapping an entry opens it for editing")
    check(page.input_value("#p-amount") == "30.00" and txt(page, "#p-cat") == "J's Food Out" and pressed(page, "#p-acct") == ["Disco"], "the form holds the entry")
    page.fill("#p-amount", "32.40"); pick_cat(page, "Restaurants"); page.click("#p-save"); wait(page, 700)
    r = computed("Ledger")[target_row - 1]
    check(len(TABS["Ledger"]) == nrows and r[2] == 32.4 and r[5] == "" and r[6] == "Restaurants", "edit changed row %d in place: amount 32.40, back to the vendor's own category (F cleared)" % target_row)
    check(log["updates"][nupd:] == ["Ledger!A%d:D%d" % (target_row, target_row), "Ledger!F%d" % target_row, "Ledger!K%d" % target_row], "edit wrote only A:D, F and K of that row")
    check(r[11] == "Jensen", "L untouched by the edit")
    check("Changed: $32.40 at Als Asian" in txt(page, "#p-done") and not visible(page, "#p-edithead"), "edit confirmed, form back to new entry")

    # ---------- 8. delete ----------
    fl_row = [x for x in manual() if x[1][1] == "Flower Stand"][0][0]
    page.locator("#p-recent button", has_text="Flower Stand").click(); wait(page, 50)
    page.click("#p-del"); wait(page, 50)
    check(visible(page, "#p-confirm") and "Delete $25.00 at Flower Stand on 2026-11-29?" in txt(page, "#p-confirm"), "delete asks first")
    page.click("#p-confirmback"); check(not log["deletes"], "Keep it deletes nothing")
    page.click("#p-del"); page.click("#p-confirmok"); wait(page, 700)
    check(log["deletes"] == [("Ledger", fl_row)], "deleted exactly row %d" % fl_row)
    check(not [x for x in manual() if x[1][1] == "Flower Stand"] and "Deleted: $25.00 at Flower Stand" in txt(page, "#p-done"), "gone from the Ledger and confirmed")
    page.screenshot(path=SHOTS + "/purser-390-after.png", full_page=True)

    # ---------- 9. the other phone changed the Ledger behind this page ----------
    page.locator("#p-recent button", has_text="Spectrum").click(); wait(page, 50)
    del TABS["Ledger"][2]                                   # a row above deleted elsewhere
    sp_row = [x for x in manual() if x[1][1] == "Spectrum"][0][0]
    page.fill("#p-amount", "16"); page.dispatch_event("#p-amount", "input"); page.click("#p-save"); wait(page, 700)
    check(computed("Ledger")[sp_row - 1][2] == 16 and computed("Ledger")[sp_row - 1][1] == "Spectrum", "edit found the entry one row up after a delete above (row %d)" % sp_row)
    page.locator("#p-recent button", has_text="Corner Market").click(); wait(page, 50)
    cm = [x for x in manual() if x[1][1] == "Corner Market"][0][0]
    TABS["Ledger"][cm - 1][2] = -9.99                       # changed on the other phone
    nupd = len(log["updates"]); page.fill("#p-note", "x"); page.dispatch_event("#p-note", "input"); page.click("#p-save"); wait(page, 700)
    check(len(log["updates"]) == nupd and "changed or deleted on the other phone" in txt(page, "#p-msg"), "a changed entry is not overwritten; it says why (%s / %s)" % (txt(page, "#p-msg"), log["updates"][nupd:]))
    check(not visible(page, "#p-edithead") and "$-9.99" not in txt(page, "#p-recent") and "-$9.99" in txt(page, "#p-recent"), "the list refreshed to the sheet's version")
    # a reconciled entry is locked
    _r = TABS["Ledger"][cm - 1]; _r += [""] * (13 - len(_r)); _r[12] = ks("2026-11-29");   # the sheet's hand, not the app page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    page.clock.run_for(31000); page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))"); wait(page, 500)
    check(page.evaluate("() => [...document.querySelectorAll('#p-recent button')].some(b => b.disabled && /Corner Market/.test(b.textContent) && /matched/.test(b.textContent))"), "a reconciled entry shows 'matched' and can't be tapped")
    check(not page._errs, "no page errors on Jensen's phone (%s)" % page._errs)

    # ---------- 10. expired sign-in keeps what was typed ----------
    page.fill("#p-amount", "4.25"); page.fill("#p-vendor", "Vallarta"); wait(page, 30); state["expire"] = True; n0 = len(manual()); save(page)
    check("Tap Reconnect" in txt(page, "#p-msg") and visible(page, "#p-signin") and page.input_value("#p-amount") == "4.25", "expired: says Reconnect, keeps the amount")
    state["expire"] = False; page.click("#p-signin"); wait(page, 500); save(page)
    check(len(manual()) == n0 + 1 and manual()[-1][1][2] == 4.25, "after Reconnect, Save goes through")
    page.context.close()

    # ---------- 11. Haley's phone ----------
    state["email"] = "haley.test@example.com"
    page = new_page()
    check("Haley" in txt(page, "#p-status") and pressed(page, "#p-acct") == ["Free"], "Haley: her first account is Free")
    page.fill("#p-amount", "9"); page.fill("#p-vendor", "Als Asian"); wait(page, 30); pick_cat(page, "H's Food Out"); save(page)
    r = manual()[-1][1]
    check(r[11] == "Haley" and r[3] == "Free" and r[5] == "H's Food Out", "Haley's entry: L Haley, Free, Override H's Food Out")
    TABS["Ledger"].append([ks("2026-11-28"), "Vallarta", 3.5, "REI", "", "", "", "", "", "", "", "Manual", "", "Jensen"])   # typed before the Source merge
    old_row = len(TABS["Ledger"])
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))"); page.clock.run_for(31000); page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))"); wait(page, 500)
    old = page.evaluate("() => [...document.querySelectorAll('#p-recent button')].map(b => b.textContent).filter(t => /3\\.50/.test(t))")
    check(len(old) == 1 and "Jensen" in old[0] and "matched" not in old[0], "an old-style row (L Manual, N Jensen) shows as Jensen's and can be edited (%s)" % old)
    page.locator("#p-recent button", has_text="3.50").click(); wait(page, 50)
    page.fill("#p-note", "old row"); page.dispatch_event("#p-note", "input"); page.click("#p-save"); wait(page, 700)
    o = TABS["Ledger"][old_row - 1]
    check(o[10] == "old row" and o[11] == "Manual" and o[13] == "Jensen", "editing it changes only the note; L and N stay as they were (%s)" % o[10:])
    jr = [x for x in manual() if x[1][1] == "Spectrum"][0][0]
    page.locator("#p-recent button", has_text="Spectrum").click(); wait(page, 50)
    check("Editing Jensen's entry" in txt(page, "#p-edithead"), "Haley can open Jensen's entry (either person may edit)")
    page.fill("#p-note", "checked by H"); page.dispatch_event("#p-note", "input"); page.click("#p-save"); wait(page, 700)
    check(TABS["Ledger"][jr - 1][10] == "checked by H" and TABS["Ledger"][jr - 1][11] == "Jensen", "Haley's edit keeps L = Jensen")
    page.screenshot(path=SHOTS + "/purser-390-haley.png", full_page=True)
    check(not page._errs, "no page errors on Haley's phone (%s)" % page._errs)
    page.context.close()

    # ---------- 12. someone else, and signed out ----------
    state["email"] = "someone@example.com"
    page = new_page()
    check(not visible(page, "#p-main") and "isn't on Settings B25 or B26" in txt(page, "#p-msg"), "an unknown account sees no form")
    page.context.close()
    state["email"] = "jensen.test@example.com"
    page = new_page(signed=False)
    check(visible(page, "#p-signin") and not visible(page, "#p-main"), "signed out: only the sign-in button")
    page.click("#p-signin"); wait(page, 500)
    check(visible(page, "#p-main"), "signing in opens the form")
    page.context.close()

    # ---------- 13. the sheet check ----------
    TABS["Vendors"].append(["Odd Shop", "Not A Category", ""])
    page = new_page()
    check(visible(page, "#p-check") and "Odd Shop" in txt(page, "#p-check"), "a Vendors category missing from Categories is flagged")
    page.context.close(); TABS["Vendors"].pop()

    # ---------- 14. layout ----------
    for w, theme in ((360, None), (360, "dark"), (390, "dark")):
        page = new_page(width=w, theme=theme)
        page.fill("#p-amount", "12"); page.click("#p-refund"); page.fill("#p-vendor", "Corner"); wait(page, 50); page.locator("#p-groups button", has_text="Habits").click(); wait(page, 50)
        over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        small = page.evaluate("""() => [...document.querySelectorAll('#p-main button, #p-main input')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 40).map(e => e.id || e.textContent)""")
        check(over <= 0, "%d px %s: nothing wider than the screen (%d)" % (w, theme or "light", over))
        check(not small, "%d px %s: every button and box at least 40 px tall (%s)" % (w, theme or "light", small))
        page.screenshot(path=SHOTS + "/purser-%d-%s.png" % (w, theme or "light"), full_page=True)
        page.context.close()


    # ---------- 15. the Ledger tab (Round 2): tabs, the list, filters, details, edit and delete from the list ----------
    TABS = base_tabs()
    def lrow(k, v, a, acct, src="Statement", recon=None, over="", note=""):
        return [ks(k), v, a, acct, "", over, "", "", "", "", note, src, ks("2026-11-29") if recon is None and src == "Statement" else (recon or "")]
    TABS["Ledger"] += [lrow("2026-11-28", "Als Asian", 25, "Disco", "Jensen"),               # row 7: Jensen's, editable
                       lrow("2026-11-27", "Vallarta", -8, "Free", "Haley", note="returned"),  # row 8: Haley's refund
                       lrow("2026-11-27", "Amazon", 14, "Amzn", "Jensen", ks("2026-11-28")),  # row 9: Jensen's, reconciled: locked
                       lrow("2026-08-15", "Vallarta", 33, "REI")]                             # row 10: before the 3-month window
    def items(page): return page.evaluate("""() => [...document.querySelectorAll('#l-list .l-item')].map(e => ({ row: +e.dataset.row, dir: e.classList.contains('in') ? 'in' : 'out',
        badge: e.querySelector('.l-badge').className.replace('l-badge ', ''), v: e.querySelector('.l-v').textContent, sub: e.querySelector('.l-sub').textContent,
        amt: e.querySelector('.l-amt').textContent, hollow: e.querySelector('.l-amt').classList.contains('hollow'), chip: e.querySelector('.l-chip').textContent,
        chipBg: getComputedStyle(e.querySelector('.l-chip')).backgroundColor, chipInk: getComputedStyle(e.querySelector('.l-chip')).color,
        bar: getComputedStyle(e.querySelector('.gb')).backgroundColor, open: !!e.querySelector('.l-det') }))""")
    def tab_on(page): return page.evaluate("() => [...document.querySelectorAll('.p-tabs button')].filter(b => b.getAttribute('aria-selected') === 'true').map(b => b.childNodes[0].textContent)")   # the tab's own word (Dec 10: Scribe can carry the inbox count)
    def to_ledger(page): page.locator(".p-tabs button", has_text="Ledger").click(); wait(page, 100)
    def tap_row(page, row): page.click("#l-list .l-item[data-row='%d'] .l-row" % row); wait(page, 100)
    page = new_page(scribe=False)
    order = page.evaluate("() => [...document.querySelectorAll('.p-tabs button')].map(b => b.childNodes[0].textContent)")
    check(order == ["Cover", "Scribe", "Ledger"], "tabs in the order Cover, Scribe, Ledger (%s)" % order)
    check(tab_on(page) == ["Cover"] and page.locator("#c-rings .g-card").count() > 0 and visible(page, "#c-rings") and not visible(page, "#p-form") and not visible(page, "#l-list"), "the page opens on the Cover, already drawn (%s)" % tab_on(page))
    page.locator(".p-tabs button[data-tab=scribe]").click(); wait(page, 100)
    check(tab_on(page) == ["Scribe"] and visible(page, "#p-form") and not visible(page, "#c-rings") and not visible(page, "#l-list"), "Scribe is one tap away, on quick entry")
    page.fill("#p-amount", "7.25")   # typed on Scribe, must survive everything done on the Ledger tab
    to_ledger(page)
    check(tab_on(page) == ["Ledger"] and not visible(page, "#p-form") and visible(page, "#l-list"), "Ledger tab: the list shows, the Scribe form is hidden")
    it = items(page); rows = [x["row"] for x in it]
    check(rows == [7, 8, 9, 4, 3, 2, 5], "newest first; Nov 27: Free before Amzn (Accounts order); Aug row and the transfer hidden (%s)" % rows)
    check("7 entries · Sep 1 to today" in txt(page, "#l-count") and "transfers hidden" in txt(page, "#l-count"), "count line: 7 entries from Sep 1, transfers hidden (%s)" % txt(page, "#l-count"))
    days = page.evaluate("() => [...document.querySelectorAll('#l-list .l-day .l-plab')].map(e => e.textContent)")
    check(days == ["Sat, Nov 28", "Fri, Nov 27", "Sun, Nov 8", "Thu, Nov 5", "Mon, Nov 2", "Fri, Oct 30"], "day headers (%s)" % days)
    # Round 5 subtotals: month headers, each day's out / in, and the Out / In / Net card add up to the same rows
    sub = page.evaluate("""() => ({ mon: [...document.querySelectorAll('#l-list .l-mon')].map(e => [e.querySelector('.l-plab').textContent, e.querySelector('.l-psum').textContent]),
      day: [...document.querySelectorAll('#l-list .l-day .l-psum')].map(e => e.textContent),
      tot: [...document.querySelectorAll('#l-tot .l-tgrid b')].map(e => e.textContent), first: document.querySelector('#l-list').firstElementChild.className })""")
    def cents(t, word):
        import re
        m_ = re.search(word + r" \$([\d,]+\.\d\d)", t); return round(float(m_.group(1).replace(",", "")) * 100) if m_ else 0
    check([x[0] for x in sub["mon"]] == ["Nov 2026", "Oct 2026"] and sub["first"] == "l-mon", "month headers above their days (%s)" % sub["mon"])
    dout = sum(cents(t, "out") for t in sub["day"]); din = sum(cents(t, "in") for t in sub["day"])
    mout = sum(cents(t[1], "out") for t in sub["mon"]); mtot = [round(float(x.replace("$", "").replace(",", "")) * 100) for x in sub["tot"]]
    amt = sum(round(float(x["amt"].replace("$", "").replace(",", "")) * 100) for x in it)
    check(dout == mout == mtot[0] and din == mtot[1] and dout + din == amt and mtot[2] == abs(dout - din), "day, month and Out / In / Net add up to the rows shown (%s, %s, %s, %s)" % (dout, din, mtot, amt))
    check(sub["day"][1] == "out $14.00 · in $8.00", "a day with money in shows both (%s)" % sub["day"][1])
    page.click("#l-tot .l-catbtn"); page.wait_for_timeout(150)
    cs = page.evaluate("() => [...document.querySelectorAll('#l-tot .l-catsum span')].map(e => e.textContent)")
    check(len(cs) >= 4 and len(cs) % 2 == 0, "By category opens (%s)" % cs)
    page.click("#l-tot .l-catbtn"); page.wait_for_timeout(150)
    check(page.evaluate("() => !document.querySelector('#l-tot .l-catsum')"), "By category closes")
    J = [x for x in it if x["row"] == 7][0]; H = [x for x in it if x["row"] == 8][0]; Lk = [x for x in it if x["row"] == 9][0]; St = [x for x in it if x["row"] == 2][0]
    check(J["badge"] == "j" and J["dir"] == "out" and J["amt"] == "$25.00" and not J["hollow"] and J["sub"] == "Restaurants · Habits", "Jensen's entry: J badge, out, $25.00, Restaurants · Habits")
    check(H["badge"] == "h" and H["dir"] == "in" and H["hollow"] and H["amt"] == "$8.00" and H["sub"].startswith("Refund · Groceries"), "Haley's refund: H, darker in background, hollow $8.00, 'Refund ·' first")
    check(Lk["badge"] == "lock" and St["badge"] == "lock", "reconciled entry and statement row: lock badge")
    check(J["chip"] == "Disc" and J["chipBg"] == "rgb(221, 102, 17)" and J["chipInk"] == "rgb(255, 255, 255)", "Disco chip: short name and color from Accounts E/F, white text")
    check(H["chip"] == "Free" and H["chipBg"] == "rgb(102, 187, 238)" and H["chipInk"] == "rgb(17, 17, 17)", "Free chip: light blue with dark text")
    check(St["chip"] == "Disc" and [x for x in it if x["row"] == 4][0]["chip"] == "Chs", "chips on statement rows too")
    check(J["bar"] == "rgb(238, 119, 17)", "Habits bar = Groups B Habits")
    bgs = page.evaluate("() => [...document.querySelectorAll('#l-list .l-item')].map(e => getComputedStyle(e).backgroundColor)")
    check(len(set(bgs)) == 2, "two row backgrounds only (out and in)")
    # Show all, filters
    check(visible(page, "#l-more") and "Show all" in txt(page, "#l-more"), "Show all offered (an older row exists)")
    page.click("#l-more"); wait(page, 100)
    check(10 in [x["row"] for x in items(page)] and not visible(page, "#l-more"), "Show all brings in August; nothing older, so no Show more")
    gchips = page.evaluate("() => [...document.querySelectorAll('#l-groups button')].map(b => b.textContent)")
    check(gchips == ["Income", "Reoccurring", "Habits", "Surprises", "Tithe", "Other"], "group chips in Groups order, Tithe its own (Dec 10) (%s)" % gchips)
    page.locator("#l-groups button", has_text="Other").click(); wait(page, 100)
    check([x["row"] for x in items(page)] == [6], "Other shows the transfer (Chase Freedom card payment)")
    check(page.evaluate("() => getComputedStyle(document.querySelector('#l-groups button[aria-pressed=\"true\"]')).backgroundColor") == "rgb(136, 136, 136)", "picked Other chip takes Transfer's color (Dec 10)")
    page.locator("#l-groups button", has_text="Habits").click(); wait(page, 100)
    cats = page.evaluate("() => [...document.querySelectorAll('#l-cats button')].map(b => b.textContent)")
    check(cats[:3] == ["All Habits", "J's Food Out", "H's Food Out"] and "Groceries" in cats, "Habits opens its categories, in Categories order")
    page.locator("#l-cats button", has_text="Groceries").click(); wait(page, 100)
    check([x["row"] for x in items(page)] == [8, 2, 5, 10], "Groceries only (%s)" % [x["row"] for x in items(page)])
    page.locator("#l-groups button", has_text="Habits").click(); wait(page, 100)
    page.select_option("#l-acct", "Disco"); wait(page, 100)
    check([x["row"] for x in items(page)] == [7, 3, 2, 5], "card filter Disco")
    page.select_option("#l-acct", ""); page.select_option("#l-src", "Haley"); wait(page, 100)
    check([x["row"] for x in items(page)] == [8], "source filter Haley")
    page.select_option("#l-src", ""); page.select_option("#l-month", "2026-08"); wait(page, 100)
    check([x["row"] for x in items(page)] == [10] and "in Aug 2026" in txt(page, "#l-count"), "month filter August")
    page.select_option("#l-month", ""); page.fill("#l-q", "ALS"); wait(page, 100)
    check([x["row"] for x in items(page)] == [7, 3], "vendor search, any case")
    page.fill("#l-q", ""); wait(page, 100)
    # details
    tap_row(page, 9)
    check(visible(page, ".l-det") and "matched to the bank 2026-11-28" in txt(page, ".l-det") and page.locator(".l-det button").count() == 0, "a reconciled row opens read only: no Edit or Delete")
    tap_row(page, 2)
    check("statement" in txt(page, ".l-det") and page.locator(".l-det button").count() == 0 and page.locator(".l-det").count() == 1, "a statement row: read only; only one row open at a time")
    tap_row(page, 8)
    check("Entered by Haley" in txt(page, ".l-det") and "Note: returned" in txt(page, ".l-det") and page.locator(".l-det button", has_text="Edit").count() == 1, "Haley's entry: who, note, Edit and Delete (Jensen may change either person's entry)")
    # edit from the list -> Scribe card -> back to the same place
    tap_row(page, 7)
    page.evaluate("() => window.scrollTo(0, 400)"); y0 = page.evaluate("() => window.scrollY")
    page.locator(".l-det button", has_text="Edit").click(); wait(page, 200)
    check(tab_on(page) == ["Scribe"] and visible(page, "#p-edithead") and page.input_value("#p-amount") == "25.00" and page.input_value("#p-vendor") == "Als Asian", "Edit opens the Scribe card with the entry")
    page.click("#p-cancel"); wait(page, 200)
    check(tab_on(page) == ["Ledger"] and not visible(page, "#p-edithead"), "Cancel comes back to the Ledger")
    tap_row(page, 7); page.evaluate("() => window.scrollTo(0, 400)")
    nupd = len(log["updates"]); n0 = len(TABS["Ledger"])
    page.locator(".l-det button", has_text="Edit").click(); wait(page, 200)
    page.fill("#p-amount", "26.5"); save(page); wait(page, 300)
    r7 = computed("Ledger")[6]
    check(r7[2] == 26.5 and r7[1] == "Als Asian" and r7[11] == "Jensen" and len(TABS["Ledger"]) == n0, "the edit changed row 7 in place: $26.50")
    check(log["updates"][nupd:] == ["Ledger!A7:D7", "Ledger!F7", "Ledger!K7"], "the edit wrote only A:D, F and K of row 7 (%s)" % log["updates"][nupd:])
    check(tab_on(page) == ["Ledger"] and "Changed: $26.50 at Als Asian" in txt(page, "#l-note"), "Save comes back to the Ledger with a Changed line")
    check(abs(page.evaluate("() => window.scrollY") - y0) < 5, "and to the same spot in the list")
    check([x["amt"] for x in items(page) if x["row"] == 7] == ["$26.50"], "the list shows the new amount")
    # delete from the list (Haley's refund), the Scribe form untouched
    tap_row(page, 8); page.locator(".l-det button", has_text="Delete").click(); wait(page, 100)
    check("Delete $-8.00" in txt(page, ".l-det") or "Delete -$8.00" in txt(page, ".l-det"), "Delete asks first (%s)" % txt(page, ".l-det"))
    page.locator(".l-det button", has_text="Keep it").click(); wait(page, 100)
    check(len(TABS["Ledger"]) == n0 and page.locator(".l-det .p-confirm").count() == 0, "Keep it deletes nothing")
    page.locator(".l-det button", has_text="Delete").click(); wait(page, 100)
    page.locator(".l-det button", has_text="Delete it").click(); wait(page, 600)
    check(len(TABS["Ledger"]) == n0 - 1 and log["deletes"][-1] == ("Ledger", 8) and not any(r[1] == "Vallarta" and r[2] == -8 for r in TABS["Ledger"]), "Delete it removed row 8 only")
    check("Deleted: -$8.00 at Vallarta" in txt(page, "#l-note") and 8 not in [x["row"] for x in items(page) if x["v"] == "Vallarta" and x["hollow"]], "the list says Deleted and the row is gone")
    # the other phone deleted it first
    tap_row(page, 7); page.locator(".l-det button", has_text="Delete").click(); wait(page, 100)
    del TABS["Ledger"][6]; nd = len(log["deletes"])
    page.locator(".l-det button", has_text="Delete it").click(); wait(page, 600)
    check(len(log["deletes"]) == nd and "other phone" in txt(page, "#l-note"), "already gone on the other phone: nothing deleted, it says so")
    page.locator(".p-tabs button", has_text="Scribe").click(); wait(page, 100)
    check(page.input_value("#p-amount") == "7.25" and not visible(page, "#p-edithead") and page.input_value("#p-vendor") == "", "what was typed on Scribe is still there after an edit, a cancel and two deletes from the Ledger")
    check(not page._errs, "no page errors (%s)" % page._errs)
    page.context.close()
    # layout of the Ledger tab
    for w, theme in ((360, None), (390, None), (360, "dark"), (390, "dark")):
        TABS = base_tabs(); TABS["Ledger"] += [lrow("2026-11-28", "A very long vendor name that goes on and on", 1234.56, "Amzn", "Jensen", over="Amazon"), lrow("2026-11-27", "Vallarta", -8, "Free", "Haley")]
        page = new_page(width=w, theme=theme); to_ledger(page)
        page.locator("#l-groups button", has_text="Habits").click(); wait(page, 50); tap_row(page, 7)
        over = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        small = page.evaluate("""() => [...document.querySelectorAll('#p-tab-ledger button, #p-tab-ledger input, #p-tab-ledger select, .p-tabs button')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 40).map(e => e.id || e.textContent)""")
        clip = page.evaluate("() => { var a = document.querySelector('.l-item[data-row=\"7\"] .l-amt'); var r = a.getBoundingClientRect(); return r.right <= document.documentElement.clientWidth && a.scrollWidth <= a.clientWidth + 1; }")
        cut = page.evaluate("() => [...document.querySelectorAll('#l-groups button, .p-tabs button')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)")
        cut += page.evaluate("() => [...document.querySelectorAll('.l-sel select')].filter(s => { var c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(s).font; return c.measureText(s.options[s.selectedIndex].text).width > s.clientWidth - 24; }).map(s => s.id)")
        check(not cut, "Ledger %d px %s: group chip, tab and filter words not cut off (%s)" % (w, theme or "light", cut))
        check(over <= 0 and not small and clip, "Ledger %d px %s: nothing wider than the screen, taps 40 px+, $1,234.56 not cut (%d, %s)" % (w, theme or "light", over, small))
        page.screenshot(path=SHOTS + "/ledger-%d-%s.png" % (w, theme or "light"), full_page=True)
        page.context.close()

    check(not log["formula"], "no write ever touched E or G to J (%s)" % log["formula"])
    check(not log["recon"], "no write ever touched M Reconciled")
    check(not log["other"], "no unexpected requests (%s)" % log["other"])
    b.close()

bad = [w for ok, w in results if not ok]
print("purser_check: %d passed, %d failed" % (len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
