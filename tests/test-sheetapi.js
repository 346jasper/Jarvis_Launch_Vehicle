// test-sheetapi.js: the Sheets layer's waiting-out of Google's read limit (429) and its few seconds of read memory (Dec 24)
// node tests/test-sheetapi.js
var pass = 0, fail = 0;
function ok(c, msg) { if (c) pass++; else { fail++; console.log("FAIL " + msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + " (got " + JSON.stringify(a) + ")"); }

// time under our control: setTimeout runs at once but moves the clock forward
var now = 1e12, realNow = Date.now;
Date.now = function () { return now; };
global.setTimeout = function (fn, ms) { now += ms || 0; Promise.resolve().then(fn); return 0; };
var H = (function () { var g = { setTimeout: global.setTimeout, Date: Date, Promise: Promise, encodeURIComponent: encodeURIComponent, JSON: JSON, Error: Error, Object: Object }; require("vm").runInNewContext(require("fs").readFileSync(__dirname + "/../js/sheetapi.js", "utf8"), g, { filename: "sheetapi.js" }); return g; })();

function fake(plan) {   // plan: list of responses in order; "429" = too many, an object = the JSON
  var calls = [];
  var api = function (url, init) {
    calls.push({ url: url, post: !!(init && init.method === "POST") });
    var r = plan.length ? plan.shift() : { valueRanges: [{ values: [["x"]] }] };
    if (r === "429") { var e = new Error("Quota exceeded for quota metric 'Read requests'"); e.code = 429; return Promise.reject(e); }
    if (r === "500") { var e5 = new Error("backend"); e5.code = 500; return Promise.reject(e5); }
    return Promise.resolve(r);
  };
  return { api: api, calls: calls };
}
function vr(v) { return { valueRanges: v.map(function (x) { return { values: x }; }) }; }

(async function () {
  var S = H.HelmSheets;
  ok(S && S.make, "HelmSheets loads");

  // 1. two "too many" then fine: waits 5 s and 10 s, says so, gets the answer
  var f = fake(["429", "429", vr([[[1]]])]), s = S.make(f.api), waits = [];
  s.onWait(function (left) { waits.push(left); });
  var t0 = now, got = await s.batchGet(["A!A1"]);
  eq(got, [[[1]]], "the read comes through after two waits");
  eq(f.calls.length, 3, "three tries");
  ok(waits[0] === 5 && waits.indexOf(0) > 0 && waits.indexOf(10) > 0, "the waiting line counts down 5…0 then 10…0 (" + waits.join(",") + ")");
  eq(Math.round((now - t0) / 1000), 15, "about 15 s waited in all");

  // 2. still full after about a minute: gives up with a plain message, code 429
  f = fake(["429", "429", "429", "429", "429"]); s = S.make(f.api); t0 = now;
  var err = null; try { await s.batchGet(["A!A1"]); } catch (e) { err = e; }
  ok(err && err.code === 429 && /60 reads a minute/.test(err.message) && /tap again/.test(err.message), "gives up with a plain message (" + (err && err.message) + ")");
  eq([f.calls.length, Math.round((now - t0) / 1000)], [5, 60], "5 tries over 60 s");

  // 3. other errors aren't retried
  f = fake(["500"]); s = S.make(f.api); err = null;
  try { await s.batchGet(["A!A1"]); } catch (e) { err = e; }
  eq([err && err.code, f.calls.length], [500, 1], "a 500 fails at once, no retry");

  // 4. a write that hit the limit is retried too (Google refused it, so nothing was written), and only once it gets through
  f = fake(["429", {}]); s = S.make(f.api);
  await s.structural([{ updateCells: {} }]);
  eq(f.calls.map(function (c) { return c.post; }), [true, true], "the refused write is sent again, once");

  // 5. read memory: cached:true uses a read from the last 5 s; plain reads always go to Google
  f = fake([vr([[[1]], [[2]]]), vr([[[3]]]), vr([[[9]]])]); s = S.make(f.api);
  await s.batchGet(["A!A1", "B!A1"]);
  eq(await s.batchGet(["B!A1"], { cached: true }), [[[2]]], "cached: the combined read's B");
  eq(f.calls.length, 1, "no second request");
  eq(await s.batchGet(["B!A1"]), [[[3]]], "without cached: a fresh read");
  now += 6000;
  eq(await s.batchGet(["B!A1"], { cached: true }), [[[9]]], "older than 5 s: read again");
  eq(s.cached("B!A1"), [[9]], "cached() gives the latest");

  // 6. any write forgets every remembered read
  f = fake([vr([[[1]]]), {}, vr([[[2]]])]); s = S.make(f.api);
  await s.batchGet(["A!A1"]); await s.structural([{ updateCells: {} }]);
  eq(s.cached("A!A1"), null, "after a write, nothing remembered");
  eq(await s.batchGet(["A!A1"], { cached: true }), [[[2]]], "so a cached read goes to Google");

  // 7. a read that overlapped a write isn't remembered
  var hold, f7 = { calls: 0 }, s7 = S.make(function (url, init) {
    f7.calls++;
    if (init && init.method === "POST") return Promise.resolve({});
    if (f7.calls === 1) return new Promise(function (res) { hold = function () { res(vr([[["old"]]])); }; });
    return Promise.resolve(vr([[["new"]]]));
  });
  var pr = s7.batchGet(["A!A1"]); await s7.structural([{ updateCells: {} }]); hold(); await pr;
  eq(s7.cached("A!A1"), null, "the read that started before the write isn't kept");

  // 8. tab heights: remembered 10 minutes, forgotten after a growth
  var meta = { sheets: [{ properties: { sheetId: 1, title: "Ledger", gridProperties: { rowCount: 451 } } }] };
  f = fake([meta, {}, { sheets: [{ properties: { sheetId: 1, title: "Ledger", gridProperties: { rowCount: 952 } } }] }]); s = S.make(f.api);
  eq((await s.sheetGrid()).rows.Ledger, 451, "heights read");
  await s.sheetGrid(); eq(f.calls.length, 1, "second look: remembered");
  await s.structural([{ appendDimension: { sheetId: 1, dimension: "ROWS", length: 501 } }]);
  eq((await s.sheetGrid()).rows.Ledger, 952, "after a growth, read again");

  Date.now = realNow;
  console.log("test-sheetapi: " + pass + " passed, " + fail + " failed");
  if (fail) process.exit(1);
})().catch(function (e) { console.log("FAIL threw " + (e && e.stack || e)); process.exit(1); });
