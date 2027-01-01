"""galley_check.py: The Galley (v1, the fixed daily meal plan) on the real galley.html.

Checks: the totals the page draws equal the PDF script's totals (tools/galley_pdf.py) and hand-checked numbers;
every meal and food from data/galley-plan.json is on the page with its amount; who eats what (Both / Haley / Jensen);
the PDF link opens galley/meal-plan.pdf, which exists, is one page and shows the same totals; the icon bar marks
Galley here; the page makes no request except to this site (no sign-in, no sheet); layout at 360 and 390 px, light
and dark, with nothing wider than the screen. Screenshots go to /tmp/lv-shots.

Run: python3 tests/galley_check.py"""
import functools, http.server, json, os, socketserver, subprocess, sys, threading, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE)
SHOTS = "/tmp/lv-shots"; os.makedirs(SHOTS, exist_ok=True)
sys.path.insert(0, os.path.join(SITE, "tools"))
import galley_pdf  # noqa: E402

results = []
def check(ok, what):
    results.append((bool(ok), what)); print(("ok   " if ok else "FAIL ") + what)

PLAN = json.load(open(os.path.join(SITE, "data", "galley-plan.json"), encoding="utf-8"))
PY = galley_pdf.day_totals(PLAN)
# Hand-checked Dec 31, 2026: Haley's app (1548 kcal) with cooked 80/20 beef from USDA (3.5 oz: 270 kcal, P 26.8, F 17.2, instead of raw 93/7 151 / 20 / 7.1), one oatmeal packet from its label (150 kcal, P 3, C 31 - fiber 3 = 28 net, F 2, instead of 35 g plain oats 133 / 4.6 / 20.2 / 2.3) and the smoothie's line items (Truvani label: 120 kcal, P 20, C 3 - fiber 2 = 1 net, F 2.5).
check(PY["H"] == {"kcal": 1684, "p": 121.7, "c": 173.0, "f": 45.8}, "Haley's day by hand: 1,684 kcal, P 121.7, C 173, F 45.8 (%s)" % PY["H"])
check(PY["J"] == {"kcal": 2152, "p": 149.3, "c": 200.9, "f": 70.9}, "Jensen's day by hand (Truvani scoop): 2,152 kcal, P 149.3, C 200.9, F 70.9 (%s)" % PY["J"])

# Node: the page's own math module gives the same totals.
js = subprocess.check_output(["node", "-e", "const G=require(process.argv[1]);const p=require(process.argv[2]);console.log(JSON.stringify(G.dayTotals(p)))",
                              os.path.join(SITE, "js", "galley.js"), os.path.join(SITE, "data", "galley-plan.json")])
check(json.loads(js) == PY, "js/galley.js dayTotals equals the PDF script's totals")

pdf = os.path.join(SITE, "galley", "meal-plan.pdf")
check(os.path.exists(pdf), "galley/meal-plan.pdf exists")
info = subprocess.check_output(["pdfinfo", pdf]).decode()
check("Pages:           1" in info, "the PDF is one page")
text = subprocess.check_output(["pdftotext", "-layout", pdf, "-"]).decode()
check("1,684 kcal" in text and "2,152 kcal" in text, "the PDF shows both daily totals")
flat = " ".join(text.split())
missing = [n for m in PLAN["meals"] for n in [m["name"]] + [i["food"] for i in m["items"]] if n not in flat]
check(not missing, "every meal and food in the plan file is in the PDF, so it isn't stale (missing: %s)" % missing)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=SITE))
port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/" % port

with sync_playwright() as pw:
    br = pw.chromium.launch(channel="chrome")
    for width in (360, 390):
        for scheme in ("light", "dark"):
            ctx = br.new_context(viewport={"width": width, "height": 800}, color_scheme=scheme, device_scale_factor=2)
            page = ctx.new_page(); hosts = set()
            page.route("https://accounts.google.com/**", lambda r: r.fulfill(status=200, content_type="text/javascript", body=""))
            page.on("request", lambda r: hosts.add(urllib.parse.urlparse(r.url).netloc))
            page.goto(BASE + "galley.html"); page.wait_for_selector(".meal")
            tag = "%d %s" % (width, scheme)
            over = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            check(over <= 0, "%s: nothing wider than the screen (%d px over)" % (tag, over))
            page.screenshot(path=os.path.join(SHOTS, "galley-%d-%s.png" % (width, scheme)), full_page=True)
            check(hosts <= {"127.0.0.1:%d" % port, "accounts.google.com"}, "%s: only this site and Google's sign-in script are contacted (%s)" % (tag, sorted(hosts)))
            if width != 390 or scheme != "light":
                ctx.close(); continue

            tots = page.evaluate("() => [...document.querySelectorAll('.tot')].map(t => [t.dataset.who, t.querySelector('.kcal').textContent, [...t.querySelectorAll('dd')].map(d => d.textContent)])")
            check(tots == [["H", "1,684 kcal", ["121.7 g", "173 g", "45.8 g"]], ["J", "2,152 kcal", ["149.3 g", "200.9 g", "70.9 g"]]],
                  "totals cards: Haley then Jensen, same numbers as the PDF (%s)" % tots)
            meals = page.evaluate("() => [...document.querySelectorAll('.meal')].map(m => [m.querySelector('h3').textContent, m.querySelector('.badge').textContent, [...m.querySelectorAll('tr')].map(r => [r.querySelector('td').firstChild.textContent, r.querySelector('.amt').textContent])])")
            want = [[m["name"], {2: "Both"}.get(len(m["who"]), {"H": "Haley", "J": "Jensen"}[m["who"][0]]), [[i["food"], i["amt"]] for i in m["items"]]] for m in PLAN["meals"]]
            check(meals == want, "every meal, who eats it, and every food with its amount, in plan order")
            check(page.get_attribute("a.pdf", "href") == "galley/meal-plan.pdf", "the PDF button links galley/meal-plan.pdf")
            r = page.request.get(BASE + "galley/meal-plan.pdf")
            check(r.ok and r.headers.get("content-type", "").startswith("application/pdf"), "the PDF is served")
            navs = page.evaluate("() => [...document.querySelectorAll('nav.lv-parts .lv-part')].map(e => [e.textContent, e.classList.contains('here'), e.getAttribute('href')])")
            check(navs == [["Crow's Nest", False, "crows-nest.html"], ["Helm", False, "./"], ["Chartroom", False, "chartroom.html"], ["Purser", False, "purser.html"], ["Galley", True, None]],
                  "icon bar: Galley marked here (%s)" % navs)
            check(len(page.evaluate("() => [...document.querySelectorAll('#notes li')]")) == len(PLAN["notes"]), "notes listed")
            ctx.close()

    # The theme switch saved by the Helm (jv-theme) wins over the phone's setting.
    ctx = br.new_context(viewport={"width": 390, "height": 800}, color_scheme="light")
    ctx.add_init_script("localStorage.setItem('jv-theme','dark')")
    page = ctx.new_page(); page.goto(BASE + "galley.html"); page.wait_for_selector(".meal")
    bg = page.evaluate("() => getComputedStyle(document.body).backgroundColor")
    check(bg == "rgb(16, 19, 23)", "jv-theme dark is used even when the phone is light (%s)" % bg)
    ctx.close(); br.close()
srv.shutdown()

bad = [w for ok, w in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad)))
sys.exit(1 if bad else 0)
