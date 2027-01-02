/* harness.js: runs the two real wheel engines on an in-memory database that accepts every write,
   so tests/drive_engines.py can tap through a scripted few days and collect what the engines store. */
(function () {
  "use strict";
  var db = SheetDb.createDb({});
  var SLOTS = [{"e":"12:00","n":"Open Mach","s":"06:00"},{"e":"12:30","n":"Open Reg","s":"06:30"},{"e":"16:00","n":"Mid 1","s":"08:00"},{"e":"05:00","n":"Mid 2","s":"21:00"},{"e":"17:00","n":"Close Reg 1","s":"11:00"},{"e":"18:00","n":"Close Reg 2","s":"12:00"},{"e":"18:00","n":"Close Mach 1","s":"10:00"},{"e":"19:00","n":"Close Mach 2","s":"11:00"},{"e":"14:00","n":"Milk/Expo","s":"06:00"}];
  db.put("household/main/profiles/j/meta/migrated", { at: 0 });
  db.put("household/main/profiles/j/config/main", { goal: 8, cap: 9, sleepGood: 7, sleepOk: 6, otWeek: 42, otYellow: 30, otRed: 40, bankStart: "9999-12-31", bankBase: 0 });
  db.put("household/main/profiles/h/config/main", { goal: 8, cap: 9, sleepGood: 7, sleepOk: 6, slots: SLOTS });
  if (window.__seedDays) {   // render check: start from given days instead of an empty week
    ["j", "h"].forEach(function (w) { db.putCollection("household/main/profiles/" + w + "/days", window.__seedDays[w]); });
    db.putCollection("household/main/napkin", window.__seedNapkin || {});
    // her percentage uses his sleep (Jan 2 2027); the site gets it from sync.js
    var sleep = [], jd = window.__seedDays.j;
    Object.keys(jd).sort().forEach(function (k) { if (jd[k].bed != null) sleep.push([jd[k].bed, jd[k].wake]); (jd[k].sleeps || []).forEach(function (x) { sleep.push([x.bed, x.wake]); }); });
    db.put("household/main/profiles/h/meta/mate", { sleep: sleep });
  }
  (window.__seedH || []).forEach(function (s) { db.put("household/main/profiles/h/days/" + s[0], { date: s[0], punches: [], breaks: [], nap: [], acts: [], chk: {}, rooms: {}, shift: s[1] }); });
  var apps = { j: document.getElementById("app-j"), h: document.getElementById("app-h") };
  var jApp = createJ(apps.j), hApp = createH(apps.h);
  jApp.start({ db: db, uid: "test", base: "household/main/profiles/j", napBase: "household/main" });
  hApp.start({ db: db, uid: "test", base: "household/main/profiles/h", napBase: "household/main" });
  window.__slots = SLOTS;
  window.__do = function (w, name) {
    var dial = apps[w].querySelector("#dial"), g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("data-do", name); dial.appendChild(g);
    g.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    if (g.parentNode) g.parentNode.removeChild(g);
  };
  window.__fill = function (w, vals) {
    Object.keys(vals).forEach(function (id) { var el = apps[w].querySelector("#" + id); if (!el) throw new Error("no field " + id); el.value = vals[id]; });
  };
  window.__click = function (w, sel) { var el = apps[w].querySelector(sel); if (!el) throw new Error("nothing matches " + sel); el.dispatchEvent(new MouseEvent("click", { bubbles: true })); };
  window.__dump = function () {
    var out = { j: {}, h: {} };
    Object.keys(db._docs).forEach(function (p) {
      var m = p.match(/^household\/main\/profiles\/(j|h)\/days\/(.+)$/); if (m) out[m[1]][m[2]] = JSON.parse(JSON.stringify(db._docs[p]));
    });
    return out;
  };
  window.__html = function (w) { return apps[w].innerHTML; };
})();
