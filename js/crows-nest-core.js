/* crows-nest-core.js: the Crow's Nest's math, copied from the approved artifact "Crow's Nest"
   (slug 5161185a-f72c-4530-9d39-082dff0d389d). No page code and no network here: it talks to the sheet only through
   the data module S = {getRange, writeRange, appendRows} (js/crows-nest.js builds it on sheetapi.js).
   Changes from the artifact (site move, Nov 30): the sample data module is gone; the exercise minimums come from
   Settings B38:B39 (was the EXERCISE_MIN constant); before appending to VTI History the dates are re-read and any
   already there are skipped; each Monthly G cell is re-read and written only if still blank. Dec 27: Monthly W
   (Unassigned) counts in the Orbit's overhead, and Settings B4 (growth) is read with B2 and B3. Everything else,
   including the anchor code and the Orbit math, is unchanged. Works in the browser and in node (tests). */
// ---------- Anchor (V1 on VTI): same code as the Squigs 7 Tracker, plus the slope c1 ----------
const W = Math.round(8.74*252), TRIM = 0.006, SYM = 0.481, IT = 2, CHART_DAYS = 252, GROWTH_MONTHS = 60;
function fitLine(xs, ys, keep){
  let n=0,sx=0,sy=0,sxx=0,sxy=0;
  for (let k=0;k<xs.length;k++) if (keep[k]){ n++; sx+=xs[k]; sy+=ys[k]; sxx+=xs[k]*xs[k]; sxy+=xs[k]*ys[k]; }
  const c1 = (n*sxy-sx*sy)/(n*sxx-sx*sx); return [(sy-c1*sx)/n, c1];
}
// Anchor for day i, fitted on the W closes before it (rows i-W .. i-1). i = L+1 gives the anchor for the next session, fitted through the latest close.
function anchorFit(lp, i){
  if (i < W) return {a: NaN, c1: NaN};
  const xs = new Array(W), ys = new Array(W), keep = new Array(W).fill(true), per = TRIM/IT*W;
  for (let k=0;k<W;k++){ xs[k] = k; ys[k] = lp[i-W+k]; }
  for (let p=0;p<IT;p++){
    const [c0,c1] = fitLine(xs, ys, keep), idx = [];
    for (let k=0;k<W;k++) if (keep[k]) idx.push([ys[k]-(c0+c1*xs[k]), k]);
    idx.sort((a,b)=>a[0]-b[0]);
    const nlo = Math.floor(per*SYM), nhi = Math.floor(per) - nlo;
    for (let j=0;j<nlo;j++) keep[idx[j][1]] = false;
    for (let j=0;j<nhi;j++) keep[idx[idx.length-1-j][1]] = false;
  }
  const [c0,c1] = fitLine(xs, ys, keep); return {a: Math.exp(c0 + c1*W), c1};
}

// ---------- parsing (works with the API's formatted strings or raw numbers) ----------
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const pad = n => String(n).padStart(2,'0');
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
function toISO(v){                                  // "2026-11-27", "11/27/2026 16:00:00", or a Sheets serial
  if (typeof v === 'number') return isoOf(new Date(Date.UTC(1899,11,30) + v*864e5 + new Date().getTimezoneOffset()*6e4));
  const s = String(v||'').trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
  return null;
}
function parseTradeTime(v){                          // "2026-11-27 17:00" or "11/27/2026 16:00:00"
  const date = toISO(v); if (!date) return null;
  const m = String(v).match(/(\d{1,2}):(\d{2})/); return {date, hm: m ? pad(m[1])+':'+m[2] : '00:00'};
}
function monthKey(v){                                // "Aug 2026", "2026-08-01" or serial -> "2026-08"
  const s = String(v||'').trim(), m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/);
  if (m){ const i = MON.indexOf(m[1][0].toUpperCase()+m[1].slice(1,3).toLowerCase()); return i < 0 ? null : `${m[2]}-${pad(i+1)}`; }
  const iso = toISO(v); return iso ? iso.slice(0,7) : null;
}
function num(v){                                     // "$6,210", "($385)", "-$385", "90.8%", 6210 -> number (NaN if not a number)
  if (typeof v === 'number') return v;
  let s = String(v ?? '').trim(); if (!s || s === '-') return NaN;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /^\$-/.test(s), pct = s.endsWith('%');
  s = s.replace(/[()$,%\s-]/g,''); if (!/^\d*\.?\d+$/.test(s)) return NaN;
  const x = parseFloat(s) * (neg ? -1 : 1); return pct ? x/100 : x;
}

// ---------- Refresh: the order the Spec sets ----------
async function refresh(S, now = new Date()){
  const writes = [], notes = [];
  // (1) update VTI History
  const raw = await S.getRange('VTI History!A2:B');
  const hist = raw.map(r => ({date: toISO(r[0]), close: num(r[1])})).filter(r => r.date && isFinite(r.close) && r.close > 0);
  const have = new Set(hist.map(r => r.date)); hist.sort((a,b) => a.date < b.date ? -1 : 1);
  if (!hist.length) throw new Error('VTI History is empty.');
  const add = [];
  try {                                               // gap fill from the GOOGLEFINANCE block (works only when the sheet was last calculated in a browser)
    for (const r of await S.getRange('VTI Feed!A6:B')){ const d = toISO(r[0]), c = num(r[1]); if (d && isFinite(c) && c > 0 && d > hist[0].date && !have.has(d)){ add.push([d, c]); have.add(d); } }
  } catch(e){}
  const feed = await S.getRange('VTI Feed!B2:B3'), price = num(feed[0] && feed[0][0]), tt = parseTradeTime(feed[1] && feed[1][0]);
  const lastDate = hist[hist.length-1].date;
  if (tt && isFinite(price) && tt.date > lastDate && tt.hm >= '16:00' && !have.has(tt.date)){ add.push([tt.date, price]); have.add(tt.date); }
  else if (tt && tt.date > lastDate) notes.push(`Latest quote (${tt.date} ${tt.hm}) is not a final close yet, so it was not saved.`);
  if (add.length){
    // the other phone may have refreshed since our read: re-read the dates just before appending and skip any already there
    const fresh = new Map();
    for (const r of await S.getRange('VTI History!A2:B')){ const d = toISO(r[0]), x = num(r[1]); if (d && isFinite(x) && x > 0) fresh.set(d, x); }
    for (let k = add.length - 1; k >= 0; k--) if (fresh.has(add[k][0])){ notes.push(`${add[k][0]} was already in VTI History (the other phone saved it), so it was skipped.`); add.splice(k, 1); }
    const inHist = new Set(hist.map(r => r.date));
    for (const [d, x] of fresh) if (!inHist.has(d)){ hist.push({date: d, close: x}); have.add(d); }   // closes the other phone added count too
    hist.sort((a,b) => a.date < b.date ? -1 : 1);
  }
  if (add.length){
    add.sort((a,b) => a[0] < b[0] ? -1 : 1);
    const at = await S.appendRows('VTI History', add);
    add.forEach((r,k) => writes.push([`VTI History A${at+k}:B${at+k}`, `${r[0]}, ${r[1]}`]));
    for (const r of add) hist.push({date: r[0], close: r[1]});
    hist.sort((a,b) => a.date < b.date ? -1 : 1);
  }
  // (2) today's anchor and the 5-year anchor growth
  const lp = hist.map(r => Math.log(r.close)), L = hist.length - 1;
  const ends = []; for (let i = 0; i < L; i++) if (hist[i].date.slice(0,7) !== hist[i+1].date.slice(0,7)) ends.push(i);
  const last60 = ends.slice(-GROWTH_MONTHS);
  if (L + 1 < W || last60.length < GROWTH_MONTHS || last60[0] < W)
    throw new Error(`VTI History is too short: ${hist.length} closes; the anchor and its 5-year growth need about ${W + GROWTH_MONTHS*21 + 21}.`);
  // today's anchor uses closes before today only (yesterday's close and earlier), even after today's close is saved
  const todayIso = isoOf(now); let ti = hist.findIndex(r => r.date >= todayIso); if (ti < 0) ti = L + 1;
  const today = anchorFit(lp, ti);
  const growth = last60.reduce((s,i) => s + Math.exp(252*anchorFit(lp, i).c1) - 1, 0) / last60.length;
  // (3) write Settings B5, B6, B31, and Monthly G once a month
  const stamp = `${isoOf(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  await S.writeRange('Settings!B5', [[+today.a.toFixed(4)]]); writes.push(['Settings B5', today.a.toFixed(4)]);
  await S.writeRange('Settings!B6', [[stamp]]);              writes.push(['Settings B6', stamp]);
  await S.writeRange('Settings!B31', [[+growth.toFixed(6)]]); writes.push(['Settings B31', (growth*100).toFixed(4) + '%']);
  // Monthly G: every finished month with a blank G gets the anchor for its last trading day (fitted on the closes before that day)
  const endOf = new Map(ends.map(i => [hist[i].date.slice(0,7), i]));
  const monthly = await S.getRange('Monthly!A2:G');
  for (let r = 0; r < monthly.length; r++){
    const k = monthKey(monthly[r][0]), i = endOf.get(k);
    if (i === undefined || (monthly[r][6] !== undefined && String(monthly[r][6]).trim() !== '')) continue;
    const g = anchorFit(lp, i).a;
    const now2 = (await S.getRange(`Monthly!A${r+2}:G${r+2}`))[0] || [];   // fresh look just before writing
    if (monthKey(now2[0]) !== k || (now2[6] !== undefined && String(now2[6]).trim() !== '')) continue;
    await S.writeRange(`Monthly!G${r+2}`, [[+g.toFixed(4)]]); writes.push([`Monthly G${r+2}`, `${g.toFixed(4)} (anchor on ${hist[i].date})`]);
  }
  // chart series: close and the anchor on each of the last 12 months of trading days
  const series = []; for (let i = Math.max(W, L - CHART_DAYS + 1); i <= L; i++) series.push([hist[i].date, hist[i].close, anchorFit(lp, i).a]);
  // (4) only then read the Crow's Nest tab, by label
  const cn = {}; for (const r of await S.getRange("Crow's Nest!A1:B60")) if (r[0]) cn[String(r[0]).trim()] = r[1] === undefined ? '' : r[1];
  const rates = await S.getRange('Settings!B2:B4');
  const orbit = await readOrbit(S, now);
  return {cn, orbit, rates: [0,1,2].map(i => rates[i] && rates[i][0]), series, writes, notes, anchor: today.a, growth, close: hist[L], through: hist[ti-1].date, when: now.toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})};
}

// ---------- Orbit tracker math (Spec: Orbit tracker rows) ----------
function minutesOf(r){                                // Time Log row -> minutes, from Start/End when both parse, else Hours (F)
  const p = s => { const m = String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/); return m ? Date.UTC(+m[1], m[2]-1, +m[3], +m[4], +m[5]) : NaN; };
  const a = p(r[3]), b = p(r[4]); if (isFinite(a) && isFinite(b) && b >= a) return (b - a) / 6e4;
  const f = num(r[5]); return isFinite(f) ? f*60 : 0;
}
// A Time Log time -> minutes: '2026-12-04 07:02', or a bare serial number where the cell has no date format
function clockOf(x){
  const m = String(x||'').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/); if (m) return Date.UTC(+m[1], m[2]-1, +m[3], +m[4], +m[5]) / 6e4;
  const n = num(x); return n > 40000 && n < 80000 ? (n - 25569) * 1440 : NaN;
}
// Bike commutes count as exercise (Jensen, Dec 31), the same as on his wheel (engine-j.js actTotals): a Bike commute is all
// exercise; a finished Bike + train leg is 20 minutes, once per leg. A leg that Lord Time (While riding) cut in two, or that
// went on after a pause, is still one leg. rides = the end times of this person's While riding rows.
const TRAIN_RIDE_MIN = 20;
function rideMinutes(r, rides){
  const type = String(r[7]||'').trim(), leg = String(r[9]||'').trim();
  if (type === 'Bike') return minutesOf(r);
  if (type !== 'Bike + train' || /^Continued/.test(leg) || String(r[4] ?? '').trim() === '') return 0;
  const a = clockOf(r[3]);
  return rides.some(b => Math.abs(b - a) < 1.5) ? 0 : TRAIN_RIDE_MIN;
}
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d); };
function orbitMonths(monthly, now){
  const cur = isoOf(now).slice(0,7), out = [];
  const v = (r,c) => { const x = num(r['ABCDEFGHIJKLMNOPQRSTUVW'.indexOf(c)]); return isFinite(x) ? x : 0; };
  for (const r of monthly){
    const key = monthKey(r[0]); if (!key || key > cur) continue;
    const m = {key, T: v(r,'T'), U: v(r,'U'), R: v(r,'R'), Q: v(r,'Q'), N: v(r,'N'), O: v(r,'O'), P: v(r,'P'), W: v(r,'W'), inProgress: key === cur};
    if (m.T + m.U + m.R + m.Q + m.N + m.O + m.P + m.W <= 0) continue;
    m.pay = m.T + m.U; m.gross = m.T + m.U + m.R; m.income = m.gross - m.Q; m.overhead = m.N + m.O + m.P + m.W;   // income after tithe; Surprise income (S) never drawn
    out.push(m);
  }
  return out.sort((a,b) => a.key < b.key ? -1 : 1);
}
function orbitWeeks(timeLog, napkinLog, s, now){
  const today = isoOf(now), start = toISO(s.start); if (!start || start >= today) return [];
  const nap = new Map(); for (const r of napkinLog){ const d = toISO(r[0]), q = num(r[16]); if (d) nap.set(d, isFinite(q) ? q : 0); }
  const work = new Map(), ex = new Map(), rides = {};
  for (const r of timeLog) if (String(r[7]||'').trim() === 'While riding'){ const p = String(r[1]||'').trim(); (rides[p] = rides[p] || []).push(clockOf(r[4])); }
  for (const r of timeLog){
    const d = toISO(r[0]); if (!d || d < start || d >= today) continue;
    const act = String(r[2]||'').trim(), who = String(r[1]||'').trim(), min = minutesOf(r);
    if (act === s.workName) work.set(d, (work.get(d) || 0) + min);
    const exMin = act === 'Exercise' ? min : act === 'Commute' ? rideMinutes(r, rides[who] || []) : 0;
    if (exMin) ex.set(d + '|' + who, (ex.get(d + '|' + who) || 0) + exMin);
  }
  const weeks = new Map();
  for (let d = start; d < today; d = addDays(d, 1)){     // finished days only; today waits until it ends
    const wd = (new Date(d + 'T12:00:00').getDay() + 6) % 7, mon = addDays(d, -wd);
    if (!weeks.has(mon)) weeks.set(mon, {start: mon, days: 0, napSum: 0, workMin: 0, exYes: 0});
    const w = weeks.get(mon); w.days++; w.napSum += nap.get(d) || 0; w.workMin += work.get(d) || 0;
    for (const p of [s.p1, s.p2]) if ((ex.get(d + '|' + p) || 0) >= (s.exMin[p] ?? Infinity) - 0.5) w.exYes++;
  }
  return [...weeks.values()].map(w => ({start: w.start, days: w.days, partial: w.days < 7,
    nap: w.napSum / (15 * w.days),
    work: s.target > 0 ? (w.workMin / 60) / (s.target * w.days / 7) : NaN,
    ex: w.exYes / (2 * w.days)}));
}
async function readOrbit(S, now = new Date()){
  const [monthly, set, tl, nl, tg, em] = await Promise.all([S.getRange('Monthly!A2:W'), S.getRange('Settings!B7:B9'), S.getRange('Time Log!A2:J'), S.getRange('Napkin Log!A2:Q'), S.getRange('Settings!B27:B29'), S.getRange('Settings!B38:B39')]);
  const cell = (g, i) => g[i] && g[i][0] !== undefined ? g[i][0] : '';
  const s = {workName: String(cell(set,0)).trim(), p1: String(cell(set,1)).trim(), p2: String(cell(set,2)).trim(), start: cell(tg,0), target: (num(cell(tg,1)) || 0) + (num(cell(tg,2)) || 0)};
  // daily exercise minimums: Settings B38 (person 1, Jensen) and B39 (person 2, Haley). A blank or non-number cell means that person's days never count.
  s.exMin = {}; const m1 = num(cell(em,0)), m2 = num(cell(em,1));
  if (s.p1 && isFinite(m1) && m1 > 0) s.exMin[s.p1] = m1; if (s.p2 && isFinite(m2) && m2 > 0) s.exMin[s.p2] = m2;
  return {months: orbitMonths(monthly, now), weeks: orbitWeeks(tl, nl, s, now), today: isoOf(now)};
}

if (typeof module !== 'undefined') module.exports = {W, GROWTH_MONTHS, fitLine, anchorFit, toISO, parseTradeTime, monthKey, num, isoOf, refresh, minutesOf, orbitMonths, orbitWeeks, readOrbit};
