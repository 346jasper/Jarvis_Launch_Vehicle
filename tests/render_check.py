"""render_check.py: the wheels must look the same whether they get the original day records or the
same records after a trip through sheet rows. For each case, opens the harness twice at the same
moment (once per version) and compares both wheels' HTML.
Run: TZ=America/Los_Angeles node tests/make-render-pairs.js > /tmp/pairs.json && python3 tests/render_check.py /tmp/pairs.json"""
import json, os, sys, difflib
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); LA = ZoneInfo("America/Los_Angeles")
cases = json.load(open(sys.argv[1]))
bad = 0
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for c in cases:
        html = {}
        for which in ("orig", "trip"):
            ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": 390, "height": 900})
            page = ctx.new_page(); errs = []
            page.on("pageerror", lambda e: errs.append(str(e)))
            page.clock.install(time=datetime.fromtimestamp(c["at"] / 1000, LA))
            page.clock.pause_at(datetime.fromtimestamp(c["at"] / 1000, LA))
            page.add_init_script("window.__seedDays = %s; window.__seedNapkin = %s;" % (json.dumps(c[which]["days"]), json.dumps(c[which]["napkin"])))
            page.goto("file://" + os.path.join(HERE, "harness.html"))
            page.clock.run_for(3000)
            html[which] = {w: page.evaluate("w => __html(w)", w) for w in ("j", "h")}
            if errs: print("  page errors (%s): %s" % (which, errs)); bad += 1
            ctx.close()
        for w in ("j", "h"):
            a, t = html["orig"][w], html["trip"][w]
            if a == t: print("ok   %-58s %s wheel looks the same (%d chars)" % (c["label"], w.upper(), len(a)))
            else:
                bad += 1; print("FAIL %-58s %s wheel differs" % (c["label"], w.upper()))
                for line in list(difflib.unified_diff(a.split(">"), t.split(">"), lineterm="", n=0))[:12]: print("     " + line[:200])
    b.close()
print("\nall wheels match" if not bad else "\n%d mismatch(es)" % bad); sys.exit(1 if bad else 0)
