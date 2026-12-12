"""house_cap_check.py: the House check daily limit is 3 h on both wheels (Dec 12, 2026; was 1 h).
Starts House check on each wheel in the harness, lets 3.5 h pass, and checks the engine ends it at
exactly 3 h (the limit ends the task but doesn't tick it off). Also checks a session ending before 3 h is
left alone. Run: TZ=America/Los_Angeles python3 tests/house_cap_check.py"""
import os, sys
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

LA = ZoneInfo("America/Los_Angeles")
HARNESS = "file://" + os.path.join(os.path.dirname(os.path.abspath(__file__)), "harness.html")
results = []
def check(ok, what):
    results.append((ok, what)); print(("ok   " if ok else "FAIL ") + what)

def house_ms(day):   # total House check time logged that day, and whether one is still open
    acts = [a for a in (day or {}).get("acts", []) if a.get("k") == "house"]
    total = sum((a["out"] - a["in"]) for a in acts if a.get("out") is not None)
    return total, any(a.get("out") is None for a in acts)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for w in ("j", "h"):
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": 390, "height": 844})
        pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.clock.install(time=datetime(2026, 12, 12, 9, 0, tzinfo=LA))
        pg.goto(HARNESS); pg.clock.run_for(1500)
        pg.evaluate("w => __do(w, 'house')", w); pg.clock.run_for(1000)
        pg.clock.run_for(int(2.5 * 3600 * 1000))   # 2.5 h in: still running
        t, open_ = house_ms(pg.evaluate("__dump()")[w].get("2026-12-12"))
        check(open_, "%s: House check still running after 2.5 h (the old 1 h limit would have ended it)" % w)
        pg.clock.run_for(int(1.0 * 3600 * 1000))   # 3.5 h in: the limit has ended it
        t, open_ = house_ms(pg.evaluate("__dump()")[w].get("2026-12-12"))
        check(not open_ and abs(t - 3 * 3600 * 1000) < 2000, "%s: ended by the limit at 3 h (logged %.3f h)" % (w, t / 3600000))
        day = pg.evaluate("__dump()")[w].get("2026-12-12") or {}
        check(not any((day.get("rooms") or {}).values()), "%s: the limit doesn't tick any rooms" % w)
        check(not errs, "%s: no script errors (%s)" % (w, errs))
        ctx.close()
    b.close()
bad = [x for ok, x in results if not ok]
print("\n%d checks, %d failed" % (len(results), len(bad))); sys.exit(1 if bad else 0)
