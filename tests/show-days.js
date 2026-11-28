/* show-days.js: prints a snapshot from engine-days.json as readable lines (a quick look at what the engines stored).
   Run: TZ=America/Los_Angeles node tests/show-days.js [snapshot number] */
var e = require("./engine-days.json"), s = e.snapshots[+(process.argv[2] || e.snapshots.length - 1)];
function t(x) { return x == null ? "running" : new Date(x).toLocaleString("en-US", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }); }
console.log("snapshot: " + s.label);
["j", "h"].forEach(function (w) {
  Object.keys(s[w]).sort().forEach(function (k) {
    var d = s[w][k], parts = [];
    (d.punches || []).forEach(function (p) { parts.push("work " + t(p["in"]) + " to " + t(p.out)); });
    (d.breaks || []).forEach(function (p) { parts.push("break " + t(p.start) + " to " + t(p.end)); });
    (d.acts || []).forEach(function (a) { parts.push(a.k + (a.x ? "/" + a.x : "") + (a.m ? "/" + a.m : "") + (a.side ? "/side" : "") + (a.cont ? "/cont" : "") + (a.v ? JSON.stringify(a.v) : "") + " " + t(a["in"]) + " to " + t(a.out)); });
    if (d.bed != null) parts.push("sleep " + t(d.bed) + " to " + t(d.wake));
    (d.sleeps || []).forEach(function (x) { parts.push("nap " + t(x.bed) + " to " + t(x.wake)); });
    if (d.cpause) parts.push("PAUSED since " + t(d.cpause.since));
    if (d.leftHome) parts.push("left " + t(d.leftHome) + ", back " + (d.backHome ? t(d.backHome) : "-"));
    if (d.water) parts.push("water " + d.water);
    if (Object.keys(d.chk || {}).length) parts.push("ticks " + Object.keys(d.chk).join(","));
    if (Object.keys(d.rooms || {}).length) parts.push("rooms " + Object.keys(d.rooms).length);
    if (d.shift != null) parts.push("shift " + d.shift);
    console.log(w + " " + k + ":\n    " + (parts.join("\n    ") || "(empty)"));
  });
});
