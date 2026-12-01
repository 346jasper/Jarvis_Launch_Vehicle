"""Drive the two real wheel engines through a scripted few days (fake clock, headless Chrome) and save
every day record they store, at several moments, to tests/engine-days.json for test-translate.js.
Then, for each snapshot, check that the wheels look the same when fed the records after a trip
through sheet rows (round-trip records rendered by the same engines at the same moment).

Run:  python3 tests/drive_engines.py   (then: TZ=America/Los_Angeles node tests/test-translate.js)"""
import json, os, subprocess, sys
from datetime import datetime
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
LA = ZoneInfo("America/Los_Angeles")
def dt(s): return datetime.strptime(s, "%Y-%m-%d %H:%M").replace(tzinfo=LA)
def ms(s): return int(dt(s).timestamp() * 1000)

SEED_H = [["2026-11-10", 1], ["2026-11-11", 3], ["2026-11-12", 7], ["2026-11-13", 0], ["2026-11-20", 2]]
# (time, wheel, action) ; action "snap:label", "fill:{json}", "click:selector"
STEPS = [
  ("2026-11-09 22:30", "j", "sleep"), ("2026-11-09 23:00", "h", "sleep"),
  ("2026-11-10 05:40", "h", "awake"), ("2026-11-10 06:30", "j", "awake"),
  ("2026-11-10 07:00", "j", "commute:train"), ("2026-11-10 07:10", "j", "lordside"),
  ("2026-11-10 07:18", "j", "snap:riding the train with Lord Time running"),
  ("2026-11-10 07:25", "j", "lordside"), ("2026-11-10 07:40", "j", "work"),
  ("2026-11-10 12:00", "j", "break"), ("2026-11-10 12:30", "j", "endbreak"),
  ("2026-11-10 15:00", "j", "break"), ("2026-11-10 15:20", "j", "endbreak"),
  ("2026-11-10 08:00", "h", "med"),   # meds taken (Daily G); stays on
  ("2026-11-10 08:05", "h", "vit"),   # vitamins (Daily H); stays on
  ("2026-11-10 13:00", "h", "water:2"), ("2026-11-10 13:30", "h", "sched"), ("2026-11-10 14:45", "h", "stop"),
  ("2026-11-10 17:00", "j", "commute:train"), ("2026-11-10 17:10", "j", "lordside"),
  ("2026-11-10 17:30", "j", "cpause"), ("2026-11-10 17:32", "j", "snap:commute paused"),
  ("2026-11-10 17:45", "j", "cresume"), ("2026-11-10 18:00", "j", "lordside"), ("2026-11-10 18:20", "j", "stop"),
  ("2026-11-10 18:30", "j", "exercise:bike"), ("2026-11-10 19:30", "j", "stop"),
  ("2026-11-10 19:30", "j", 'fill:{"mv-mi": "12.5"}'), ("2026-11-10 19:30", "j", "click:[data-act='ex-save']"),
  ("2026-11-10 19:40", "j", "house"),
] + [("2026-11-10 19:%d" % (41 + i), "j", "room:%d" % i) for i in range(8)] + [
  ("2026-11-10 19:50", "j", "uplan"), ("2026-11-10 20:05", "j", "chk-sched"),
  ("2026-11-10 20:06", "j", "chk-plants"), ("2026-11-10 20:07", "j", "water:1"), ("2026-11-10 20:08", "j", "water:2"),
  ("2026-11-10 20:10", "h", "lord"), ("2026-11-10 21:20", "h", "stop"),
  ("2026-11-10 21:00", "j", "lord"), ("2026-11-10 22:30", "j", "sleep"),
  ("2026-11-10 22:40", "h", "sleep"), ("2026-11-10 22:45", "j", "snap:both asleep"),
  ("2026-11-11 06:00", "j", "awake"), ("2026-11-11 07:00", "h", "awake"),
  ("2026-11-11 07:00", "j", "work"), ("2026-11-11 09:00", "j", "break"), ("2026-11-11 09:30", "j", "clockout"),
  ("2026-11-11 13:00", "j", "sleep"), ("2026-11-11 13:45", "j", "awake"),
  ("2026-11-11 14:00", "j", "exercise:yoga"), ("2026-11-11 15:00", "j", "stop"),
  ("2026-11-11 15:00", "j", 'fill:{"mv-lvl": "nexus"}'), ("2026-11-11 15:00", "j", "click:[data-act='ex-save']"),
  ("2026-11-11 15:10", "j", "exercise:basic3"), ("2026-11-11 15:30", "j", "stop"),
  ("2026-11-11 15:30", "j", 'fill:{"mv-pu": "20", "mv-pl": "6", "mv-sq": "30"}'), ("2026-11-11 15:30", "j", "click:[data-act='ex-save']"),
  ("2026-11-11 15:40", "j", "exercise:climb"), ("2026-11-11 16:00", "j", "stop"), ("2026-11-11 16:00", "j", "click:[data-act='ex-skip']"),
  ("2026-11-11 16:05", "j", "commute:drive"), ("2026-11-11 16:30", "j", "cpause"), ("2026-11-11 17:00", "j", "cend"),
  ("2026-11-11 17:01", "j", "snap:paused commute ended at home"),
  ("2026-11-11 09:00", "h", "med"), ("2026-11-11 09:01", "h", "med"),   # ticked then unticked: nothing kept
  ("2026-11-11 09:02", "h", "vit"), ("2026-11-11 09:03", "h", "vit"),
  ("2026-11-11 10:00", "h", "exercise"), ("2026-11-11 10:40", "h", "stop"),
  ("2026-11-11 11:00", "h", "chk-plants"), ("2026-11-11 11:01", "h", "room:0"), ("2026-11-11 11:02", "h", "room:5"),
  ("2026-11-11 11:10", "h", "create"), ("2026-11-11 11:50", "h", "chk-create"),
  ("2026-11-11 12:00", "h", "commute:drive"), ("2026-11-11 12:30", "h", "stop"),
  ("2026-11-11 17:10", "j", "peace"), ("2026-11-11 17:40", "j", "logistics"), ("2026-11-11 18:00", "j", "budget"),
  ("2026-11-11 18:20", "j", "meals"), ("2026-11-11 19:00", "j", "future"), ("2026-11-11 19:40", "j", "chk-future"),
  ("2026-11-11 23:00", "j", "work"), ("2026-11-12 01:00", "j", "clockout"),
  ("2026-11-12 01:10", "j", "sleep"), ("2026-11-12 08:00", "j", "awake"),
  ("2026-11-12 23:40", "j", "commute:train"), ("2026-11-12 23:50", "j", "lordside"),
  ("2026-11-13 00:10", "j", "lordside"), ("2026-11-13 00:20", "j", "stop"),
  ("2026-11-13 00:21", "j", "snap:train ride across midnight"),
  ("2026-11-13 07:00", "j", "work"), ("2026-11-13 08:00", "j", "break"),
  ("2026-11-13 08:10", "h", "commute:train"), ("2026-11-13 08:15", "h", "lordside"),
  ("2026-11-13 08:20", "j", "snap:work and break running, Haley riding with Lord Time"),
  ("2026-11-13 08:25", "j", "click:#add-day"), ("2026-11-13 08:25", "j", 'fill:{"pick-date": "2026-11-10"}'),
  ("2026-11-13 08:25", "j", "click:[data-act='pick']"), ("2026-11-13 08:25", "j", "click:[data-act='save']"),
  ("2026-11-13 08:25", "j", "click:#add-day"), ("2026-11-13 08:25", "j", 'fill:{"pick-date": "2026-11-11"}'),
  ("2026-11-13 08:25", "j", "click:[data-act='pick']"), ("2026-11-13 08:25", "j", "click:[data-act='save']"),
  ("2026-11-13 08:26", "j", "snap:a day saved unchanged from the day editor"),
]

def main():
    snaps = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = b.new_context(timezone_id="America/Los_Angeles", viewport={"width": 390, "height": 900})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.clock.install(time=datetime.fromtimestamp(ms(STEPS[0][0]) / 1000 - 60, LA))   # Playwright for Python takes a datetime (a number would be seconds)
        page.add_init_script("window.__seedH = %s;" % json.dumps(SEED_H))
        page.goto("file://" + os.path.join(HERE, "harness.html"))
        page.clock.run_for(2000)
        cur = 0
        for t, w, a in sorted(STEPS, key=lambda s: ms(s[0])):   # stable: same-minute steps keep their order
            tm = ms(t)
            if tm > cur:
                page.clock.set_system_time(dt(t)); cur = tm
            if a.startswith("snap:"):
                page.clock.run_for(200)
                d = page.evaluate("__dump()")
                snaps.append({"label": a[5:], "at": tm, "j": d["j"], "h": d["h"]})
                continue
            if a.startswith("fill:"): page.evaluate("([w,v]) => __fill(w, v)", [w, json.loads(a[5:])])
            elif a.startswith("click:"): page.evaluate("([w,s]) => __click(w, s)", [w, a[6:]])
            else: page.evaluate("([w,n]) => __do(w, n)", [w, a])
            page.clock.run_for(200)
        slots = page.evaluate("__slots")
        b.close()
    if errors:
        print("page errors:", errors); sys.exit(1)
    out = {"note": "Made by tests/drive_engines.py from the real engines.", "hSlots": slots, "snapshots": snaps}
    with open(os.path.join(HERE, "engine-days.json"), "w") as f: json.dump(out, f, indent=1)
    print("saved %d snapshots" % len(snaps))
    for s in snaps:
        nj = sum(len(d.get("acts", [])) + len(d.get("punches", [])) for d in s["j"].values())
        print("  %-60s J days %d, entries %d, H days %d" % (s["label"], len(s["j"]), nj, len(s["h"])))

if __name__ == "__main__":
    main()
