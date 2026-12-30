"""pantry_check.py: the Galley's Pantry, Shopping and Restocks tabs (P8) on the real galley.html, with Google faked out and a stand-in
sheet that takes writes like the Sheets API. Made-up items only (this repo is public).
Checks: the meal plan needs no sign-in; order, colors and numbers; a restock adds one row with the estimate pre-filled;
bad input refused; adding an item, a duplicate refused; stop and track again; an edit writes one cell and refuses a row the
other phone changed; an expired sign-in keeps what was typed; Haley's phone; an unknown account; missing tabs explained;
nothing written outside the two tabs; no sideways scroll at 360 and 390 px, light and dark. Run: python3 tests/pantry_check.py"""
import json, os, re, sys, threading, http.server, socketserver, functools, urllib.parse, copy
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); LA = ZoneInfo("America/Los_Angeles")
NOW = datetime(2026, 12, 29, 9, 0, tzinfo=LA); D = 46385
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)
SET = [""] * 26; SET[7] = "Jensen"; SET[8] = "Haley"; SET[24] = "jensen.test@example.com"; SET[25] = "haley.test@example.com"
def fresh():
    L = [["Date", "Item", "Left", "Bought", "Price", "Vendor", "Entered by"]]
    def two(name, ago, gap, q, price="", v=""): L.extend([[D - ago - gap, name, 0, q, price, v, "Haley"], [D - ago, name, 0, q, price, v, "Jensen"]])
    two("Eggs", 9, 9, 36, 12, "Store A"); two("Beef", 7, 8, 4, 28, "Store B"); two("Peaches", 3, 5, 10); two("Paper towels", 27, 30, 6, 9, "Store A"); two("Rice", 3, 40, 10)
    L.append([D - 1, "Yogurt", 0, 2, "", "", "Jensen"])
    return {"Settings": [["x", v] for v in SET], "Supplies": [["Item", "Unit", "Stopped"], ["Rice", "lb"], ["Beef", "lb"], ["Yogurt", "tubs"], ["Eggs", "eggs"], ["Peaches", "peaches"], ["Paper towels", "rolls"], ["Old powder", "scoops", "Yes"]], "Supply Log": L}
TABS = fresh(); SHEET_IDS = {}
log = {"updates": [], "appends": [], "other": [], "hosts": set()}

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
        row = list(rows[i][c1 - 1: c2])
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
    u = request.url; log["hosts"].add(urllib.parse.urlparse(u).hostname)
    if "accounts.google.com/gsi/client" in u: return route.fulfill(status=200, content_type="text/javascript", body=GSI)
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type"}
    if request.method == "OPTIONS": return route.fulfill(status=204, headers=cors)
    def ok(body): return route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps(body))
    if "oauth2/v3/userinfo" in u: return ok({"email": state["email"]})
    if "sheets.googleapis.com" in u:
        if state["expire"]: return route.fulfill(status=401, headers=cors, content_type="application/json", body=json.dumps({"error": {"message": "Request had invalid authentication credentials."}}))
        path = urllib.parse.urlparse(u).path; q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        if request.method == "GET" and re.search(r"/spreadsheets/[^/]+$", path):   # sheetGrid: tab ids and heights
            for i, name in enumerate(TABS):
                SHEET_IDS.setdefault(name, 9000 + i)
            return ok({"sheets": [{"properties": {"sheetId": SHEET_IDS[n], "title": n, "gridProperties": {"rowCount": 1000}}} for n in TABS]})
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
                log["updates"].append((d["range"], d["values"]))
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
        log["other"].append(request.method + " " + u)
        return route.fulfill(status=400, headers=cors, body="{}")
    if u.startswith("http://127.0.0.1"): return route.continue_()
    log["other"].append(request.method + " " + u)
    return route.fulfill(status=404, body="blocked in test")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE)); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/galley.html" % PORT

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    def new_page(width=390, theme="light", signed=True, tab="pantry"):
        ctx = b.new_context(viewport={"width": width, "height": 800}, timezone_id="America/Los_Angeles", device_scale_factor=2)
        ctx.add_init_script("if(!sessionStorage.s){sessionStorage.s=1;localStorage.setItem('jv-theme','%s');%s%s}" % (theme, "localStorage.setItem('lv-galley-tab','%s');" % tab if tab else "",
            "localStorage.setItem('lv-google',JSON.stringify({t:'tok',exp:%d,email:'%s'}));" % (NOW.timestamp() * 1000 + 3e6, state["email"]) if signed else ""))
        pg = ctx.new_page(); pg.clock.set_fixed_time(NOW); pg.on("pageerror", lambda e: log["other"].append("pageerror " + str(e))); pg.route("**/*", handle); pg.goto(URL); return pg
    pg = new_page(signed=False, tab=None); pg.wait_for_selector(".meal")
    check(pg.is_visible("#totals") and not pg.is_visible("#g-sheet"), "opens on the meal plan, no sign-in asked")
    pg.click("[data-tab=pantry]"); pg.wait_for_selector("#h-signin:visible"); check(not pg.is_visible("#h-cards"), "the Pantry asks for sign-in"); pg.click("#h-signin")
    pg.wait_for_selector(".h-card[data-item=Beef]")
    check(True, "sign-in opens the Pantry"); pg.context.close()
    pg = new_page(); pg.wait_for_selector(".h-card[data-item=Beef]")
    got = pg.evaluate("() => [...document.querySelectorAll('#h-cards .h-card')].map(c => [c.dataset.item, c.querySelector('.h-pill').textContent, c.querySelector('.h-pill').className.slice(-2)])")
    check(got == [["Eggs", "Out", "l0"], ["Beef", "1 day", "l1"], ["Peaches", "2 days", "l2"], ["Paper towels", "3 days", "l3"], ["Rice", "37 days", "l4"], ["Yogurt", "New", "ew"]], "order, days and colors (%s)" % got)
    check("Old powder" not in pg.inner_text("#h-cards"), "a stopped item isn't on the board")
    pg.screenshot(path=SHOTS + "/pantry-closed.png", full_page=True)
    beef = pg.locator(".h-card[data-item=Beef]"); beef.locator("summary").click()
    check("0.5 lb a day" in beef.inner_text() and "$7.00 per lb, Store B" in beef.inner_text(), "rate and best price in the dropdown")
    check(beef.locator("input").first.input_value() == "0.5", "Left is pre-filled with the estimate")
    pg.screenshot(path=SHOTS + "/pantry-open.png", full_page=True)
    beef.locator("input").nth(1).fill("abc"); beef.locator("[data-act=save]").click(); check("Bought must be a number" in beef.inner_text() and not log["appends"], "bad input refused, nothing written")
    beef.locator("input").nth(1).fill("5"); beef.locator("input").nth(2).fill("30"); beef.locator("input").nth(3).fill("Store C"); beef.locator("[data-act=save]").click()
    pg.wait_for_selector("#h-msg.ok"); check(log["appends"] == [("Supply Log", 13, [D, "Beef", 0.5, 5, 30, "Store C", "Jensen"])] and not log["updates"], "a restock is one new row (%s)" % log["appends"])
    beef = pg.locator(".h-card[data-item=Beef]"); check("5.5 lb left" in beef.inner_text() and "$6.00 per lb, Store C" in beef.inner_text() and beef.get_attribute("open") is not None, "the card updates and stays open")
    pg.click("[data-tab=shop]"); shop = pg.inner_text("#h-shop"); heads = pg.locator(".h-vendor").all_inner_texts()
    check(heads == ["Store A", "Running low, no vendor yet", "No estimate yet"] and "Eggs" in shop and "Paper towels" in shop and "Beef" not in shop and "Rice" not in shop and "Yogurt" in shop, "Shopping: low items by vendor; the restocked beef is gone, no-vendor items apart (%s)" % heads)
    pg.screenshot(path=SHOTS + "/pantry-shop.png", full_page=True)
    pg.locator(".h-shoprow", has_text="Paper towels").click(); check(pg.is_visible(".h-card[data-item='Paper towels'] form"), "tapping a shopping item opens its restock card")
    pg.click("#h-new"); pg.fill("#h-item", "beef"); pg.fill("#h-unit", "lb"); pg.click("[data-act=add]"); check("already in the Pantry" in pg.inner_text("#h-adderr"), "a duplicate item is refused")
    pg.fill("#h-item", "Oats"); pg.fill("#h-unit", "bags"); pg.click("[data-act=add]"); pg.wait_for_selector(".h-card[data-item=Oats][open]")
    check(TABS["Supplies"][8][:2] == ["Oats", "bags"] and "Bought (bags)" in pg.inner_text(".h-card[data-item=Oats]"), "a new item is added with its own unit, card open")
    pg.locator(".h-card[data-item=Oats] [data-act=stop]").click(); pg.wait_for_function("() => !document.querySelector('.h-card[data-item=Oats]')")
    check(TABS["Supplies"][8][2] == "Yes", "Stop tracking marks it and keeps the row")
    pg.locator("#h-off summary").click(); pg.locator("#h-off .h-line", has_text="Oats").locator("button").click(); pg.wait_for_selector(".h-card[data-item=Oats]"); check(TABS["Supplies"][8][2] == "", "Track again brings it back")
    pg.click("[data-tab=log]"); check("Beef" in pg.locator(".h-row").first.inner_text() and "bought 5 lb" in pg.locator(".h-row").first.inner_text(), "Restocks: newest first")
    log["updates"].clear(); pg.locator(".h-row [data-act=edit]").first.click(); pg.screenshot(path=SHOTS + "/pantry-log.png"); pg.locator(".h-row input").nth(1).fill("6"); pg.locator(".h-row [data-act=save]").click(); pg.wait_for_function("() => /bought 6 lb/.test(document.querySelector('.h-row').innerText)")
    check(log["updates"] == [("'Supply Log'!D13", [[6]])], "an edit writes one cell (%s)" % log["updates"])
    log["updates"].clear(); pg.locator(".h-row [data-act=edit]").first.click(); setcell("Supply Log", 13, 4, 7); pg.locator(".h-row input").nth(1).fill("9"); pg.locator(".h-row [data-act=save]").click(); pg.wait_for_selector("#h-msg.bad")
    check("other phone" in pg.inner_text("#h-msg") and TABS["Supply Log"][12][3] == 7 and not log["updates"], "a row the other phone changed isn't overwritten")
    pg.click("[data-tab=pantry]"); rice = pg.locator(".h-card[data-item=Rice]"); rice.locator("summary").click(); rice.locator("input").nth(1).fill("3"); state["expire"] = True; n = len(log["appends"]); rice.locator("[data-act=save]").click(); pg.wait_for_selector("#h-signin:visible")
    check(rice.locator("input").nth(1).input_value() == "3" and len(log["appends"]) == n, "an expired sign-in keeps what was typed")
    state["expire"] = False; pg.click("#h-signin"); pg.wait_for_selector("#h-signin", state="hidden"); pg.wait_for_timeout(200); rice.locator("[data-act=save]").click(); pg.wait_for_selector("#h-msg.ok"); check(len(log["appends"]) == n + 1 and TABS["Supply Log"][13][3] == 3, "after Reconnect it saves once")
    pg.context.close()
    state["email"] = "haley.test@example.com"; pg = new_page(); pg.wait_for_selector(".h-card[data-item=Yogurt]"); y = pg.locator(".h-card[data-item=Yogurt]"); y.locator("summary").click(); y.locator("input").nth(0).fill("0"); y.locator("input").nth(1).fill("2"); y.locator("[data-act=save]").click(); pg.wait_for_selector("#h-msg.ok")
    check(TABS["Supply Log"][14][6] == "Haley" and "2 tubs a day" in y.inner_text(), "Haley's phone enters as Haley; the second purchase gives a rate"); pg.context.close()
    state["email"] = "stranger@example.com"; pg = new_page(); pg.wait_for_selector("#h-msg.bad"); check(not pg.is_visible("#g-pantry"), "an unknown account sees nothing"); pg.context.close()
    state["email"] = "jensen.test@example.com"; gone = TABS.pop("Supplies"); pg = new_page(); pg.wait_for_selector("#h-msg.bad"); check("no Supplies" in pg.inner_text("#h-msg"), "missing tabs explained"); pg.context.close(); TABS["Supplies"] = gone
    for w in (360, 390):
        for t in ("light", "dark"):
            pg = new_page(w, t); pg.wait_for_selector(".h-card[data-item=Rice]"); pg.locator(".h-card summary").nth(1).click()
            check(pg.evaluate("() => [...document.querySelectorAll('.g-tabs button')].every(b => b.scrollWidth <= b.clientWidth)"), "%d %s: tab names fit" % (w, t))
            check(pg.evaluate("() => document.documentElement.scrollWidth <= innerWidth"), "%d %s: no sideways scroll" % (w, t)); pg.screenshot(path=SHOTS + "/pantry-%d-%s.png" % (w, t), full_page=True); pg.context.close()
    b.close()
check(all(r.startswith(("'Supplies'", "'Supply Log'")) for r, _ in log["updates"]) and all(a[0] in ("Supplies", "Supply Log") for a in log["appends"]), "nothing written outside the two tabs")
check(not log["other"], "no page errors or other requests (%s)" % log["other"])
bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
