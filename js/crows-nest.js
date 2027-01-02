/* crows-nest.js: the Crow's Nest page (crows-nest.html). The UI code is the approved artifact's, unchanged, except:
   the sample data module is replaced by the real one below (getRange / writeRange / appendRows on sheetapi.js, all
   writes through one save queue), sign-in happens on the Refresh tap (google.js; same token as the Helm and Purser),
   and the sample-mode "would write" list is gone. The math is in crows-nest-core.js. */
{

// ---------- UI ----------
const $ = id => document.getElementById(id), STORE = 'lv-crows-nest-v3'   /* v3 (Dec 27): a result kept from before the 4% rule must not show under its label */;

// ---------- Data module: the handoff's three calls on the site's Sheets layer (sheetapi.js + google.js sign-in) ----------
// getRange reads FORMATTED_VALUE strings; writeRange and appendRows write USER_ENTERED. Every write goes through one
// save queue (one write at a time, in order), like the Helm writer's and the Purser's queues.
const sheets = HelmSheets.make(Google.api);
const qa = a1 => { const i = a1.lastIndexOf('!'); return HelmSheets.q(a1.slice(0, i).replace(/^'(.*)'$/, '$1').replace(/''/g, "'"), a1.slice(i + 1)); };
let chain = Promise.resolve();
const queue = job => { const p = chain.then(job); chain = p.catch(() => {}); return p; };
const colOf = n => String.fromCharCode(64 + n);
const Sheet = {
  getRange: a1 => sheets.getFormatted(qa(a1)),
  writeRange: (a1, values) => queue(() => sheets.writeEntered(qa(a1), values)),
  appendRows: (tab, rows) => queue(async () => {          // one row per call (sheetapi's rule); returns the first row's number
    let first = null;
    for (const r of rows){ const at = await sheets.appendEntered(tab, colOf(r.length), r); if (first === null) first = at; }
    return first;
  })
};
window.__crows = {Sheet, refresh};                        // for tests and the console
let gsiReady = false; Google.init(() => { gsiReady = true; });
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// porthole: two solid half circles with a gap for the horizon
(function drawPort(){
  const r = 190, g = 7;   // radius and half the gap, in viewBox units
  $('port-svg').innerHTML =
    `<path d="M${200-r},${200-g} A${r},${r} 0 0 1 ${200+r},${200-g} Z" fill="var(--port-top)"/>` +
    `<path d="M${200-r},${200+g} A${r},${r} 0 0 0 ${200+r},${200+g} Z" fill="var(--port-bottom)"/>`;
})();

function showYears(yId, dId, years, date){
  const y = $(yId), d = $(dId), n = num(years);
  if (typeof years === 'string' && !isFinite(n) && years.trim()){ y.innerHTML = '<span class="kind">Not reached at this pace yet</span>'; d.textContent = 'Saving more or spending less moves it back in view'; return; }
  if (!isFinite(n) || String(years).trim() === ''){ y.textContent = '—'; d.textContent = ' '; return; }
  if (n < 0){ y.innerHTML = '<span class="kind">Not reached at this pace yet</span>'; d.textContent = 'Saving more or spending less moves it back in view'; return; }
  if (n === 0){ y.innerHTML = '<span class="kind">Already covered</span>'; d.textContent = ' '; return; }
  y.innerHTML = esc(n.toFixed(1)) + '<small>years</small>'; d.textContent = String(date || '');
}
function render(res){
  const cn = res.cn;
  $('port').classList.remove('shut');
  showYears('p-ay', 'p-ad', cn['Years to aggressive target'], cn['Date, aggressive']);
  showYears('p-cy', 'p-cd', cn['Years to conservative target'], cn['Date, conservative']);
  $('p-rate').textContent = cn['Rate needed now'] || '—';
  const pr = v => { const x = num(v); return isFinite(x) ? (Math.abs(x) > 1 ? x : x*100).toFixed(1) + '%' : ''; };
  $('p-ar').textContent = pr(res.rates && res.rates[0]); $('p-cr').textContent = pr(res.rates && res.rates[1]).replace('.0%', '%');
  $('last').textContent = 'Refreshed ' + res.when;
  // tithe
  const q = num(cn['Tithe quota, last 3 months']), dep = num(cn['Tithe deposited, last 3 months']), owe = num(cn['Tithe still to deposit']);
  if ([q,dep,owe].every(isFinite)){
    const mx = Math.max(q, dep, 1), m = v => '$' + Math.round(Math.abs(v)).toLocaleString('en-US');
    const lead = owe > 0.5 ? `<p class="tithe-big owed">${m(owe)}</p><p class="tsub">to deposit</p>` : owe < -0.5 ? `<p class="tithe-big ahead">${m(owe)}</p><p class="tsub">ahead of quota</p>` : `<p class="tithe-big ahead">Even</p><p class="tsub">matches quota</p>`;
    $('tithe').innerHTML = `${lead}<div class="bars" style="margin-top:12px">
      <div class="bar"><span>Quota</span><b>${m(q)}</b><div class="track"><div class="fill" style="width:${(q/mx*100).toFixed(1)}%"></div></div></div>
      <div class="bar"><span>Deposited</span><b>${m(dep)}</b><div class="track"><div class="fill dep" style="width:${(Math.max(dep,0)/mx*100).toFixed(1)}%"></div></div></div></div>` +
      // Round 5 (Dec 2026): loans from savings count as owed until paid back; "Tithe still to deposit" already includes them
      (num(cn['Borrowed from tithe, not paid back']) > 0.5 ? `<p class="tsub owed-loan">includes ${m(num(cn['Borrowed from tithe, not paid back']))} borrowed from savings, not paid back</p>` : '');
  }
  // napkin
  // the average level over the last 7 finished days (Jensen, Jan 1); a part-lit pip is the fraction
  const avg7 = num(cn['Napkin, 7-day average']), nap = isFinite(avg7) ? Math.max(0, Math.min(15, avg7)) : 0;
  $('nap-num').textContent = isFinite(avg7) ? nap.toFixed(1) : '—'; const hue = k => Math.round(k/14*280); $('napkin').style.setProperty('--napc', nap ? `hsl(${hue(Math.ceil(nap)-1)} 85% 60%)` : 'transparent'); $('napkin').style.setProperty('--glow', (0.35 + nap/15*0.35).toFixed(2));
  $('pips').innerHTML = Array.from({length:15}, (_,k) => `<i style="--c:hsl(${hue(k)} 85% 65%);opacity:${(0.16 + 0.84*Math.max(0, Math.min(1, nap - k))).toFixed(2)}"></i>`).join('');
  // writes
  const N = k => esc(cn[k] ?? '—'), pc = v => { const x = num(v); return isFinite(x) ? ((Math.abs(x) > 1 ? x : x*100).toFixed(1) + '%') : '—'; };
  const rt = res.rates || [], b4 = num(rt[2]);
  $('notes').innerHTML = `
    <dt>Overhead</dt><dd>Habits and Unassigned averaged over the last ${N('Complete months averaged')} full months, plus Reoccurring over up to 6, plus Surprises over the last ${N('Surprise months averaged')} (up to 12)${num(cn['Surprise history months averaged']) > 0 ? `; Surprises also count ${N('Surprise history months averaged')} older months from the Surprises History tab` : ''}: <b>${N('Average monthly expenses')}/mo</b>, <b>${N('12-month overhead')}/yr</b>.</dd>
    <dt>Savings pace</dt><dd>J's + H's average paychecks (${N('Average monthly paychecks')}/mo: his last 6 checks, her last 12, over a year's pay days), plus Passive − tithe averaged over the last ${N('Complete months averaged')} full months, minus overhead: <b>${N('Average monthly net')}/mo</b>. Surprise income is left out.</dd>
    <dt>Invested</dt><dd>${N('VTI shares')} VTI shares × today's anchor ${N('VTI anchor price')} = <b>${N('Invested value')}</b>. The anchor is VTI's 8.74-year trimmed trend, fitted on closes through ${esc(res.through || '—')}.</dd>
    <dt>Top: ${pc(rt[0])}</dt><dd>VTI anchor growth, averaged over the last 60 month ends. Target = overhead ÷ ${pc(rt[0])} = <b>${N('Target, aggressive rate')}</b>: the year's growth on what we hold matches a year of overhead.</dd>
    <dt>Bottom: ${pc(rt[1])}</dt><dd>The 4% rule for retirement: a year of overhead is 4% of what we hold. Target = overhead ÷ ${pc(rt[1])} = <b>${N('Target, conservative rate')}</b>. The rule comes from mixed stock and bond savings lasting about 30 years; a longer retirement needs a little more.</dd>
    <dt>Years and date</dt><dd>Saving the pace each year, with what we hold growing ${pc(b4)} a year after inflation, until it reaches each target; counted from the start of this month, in today's dollars.</dd>
    <dt>Rate needed now</dt><dd>Overhead ÷ invested = <b>${N('Rate needed now')}</b>: the return that would cover us today.</dd>` + (markOf(cn) ? `
    <dt>High-water mark</dt><dd>${goalPct(cn)} of our average paychecks (his last 6 checks, her last 12; ${N('Average monthly paychecks')}/mo) = <b>${N('High-water mark')}/mo</b>: the overhead we aim to stay under (a ${100 - parseInt(goalPct(cn), 10)}% savings rate on the Chartroom).</dd>` : '');
  series = res.series; drawVti();
  orbit = res.orbit || null; mark = markOf(cn) ? {v: markOf(cn), pct: goalPct(cn)} : null; oPick = null; orbitChips(); drawOrbit();
}
// the high-water mark (Dec 27): goal % (Settings B40) x average paychecks, worked out on the Crow's Nest tab
const markOf = cn => { const x = num(cn['High-water mark']); return isFinite(x) && x > 0 ? x : 0; };
const goalPct = cn => { const p = num(cn['Average monthly paychecks']); return p > 0 ? Math.round(markOf(cn) / p * 100) + '%' : ''; };
let mark = null, series = null;
function drawVti(){
  const s = $('vti-svg'); $('vti-empty').hidden = !!(series && series.length); if (!series || !series.length){ s.innerHTML = ''; return; }
  const Wd = s.clientWidth || 340, Ht = s.clientHeight || 240, pl = 40, pr = Wd < 420 ? 52 : 60, pt = 12, pb = 24;
  const vals = series.flatMap(r => [r[1], r[2]]), lo = Math.min(...vals), hi = Math.max(...vals), step = (hi - lo) > 120 ? 50 : (hi - lo) > 50 ? 20 : 10;
  const y0 = Math.floor(lo/step)*step, y1 = Math.ceil(hi/step)*step;
  const X = i => pl + (Wd-pl-pr)*i/(series.length-1), Y = v => pt + (Ht-pt-pb)*(1-(v-y0)/(y1-y0));
  const path = k => series.map((r,i) => (i?'L':'M') + X(i).toFixed(1) + ',' + Y(r[k]).toFixed(1)).join('');
  let grid = ''; for (let v = y0; v <= y1 + 1e-9; v += step) grid += `<line x1="${pl}" x2="${Wd-pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--rule)"/><text x="${pl-6}" y="${Y(v)+4}" text-anchor="end">${v}</text>`;
  let ticks = ''; series.forEach((r,i) => { if (i && r[0].slice(5,7) !== series[i-1][0].slice(5,7)){ const mo = +r[0].slice(5,7); if (Wd >= 520 || mo % 3 === 1) ticks += `<text x="${X(i)}" y="${Ht-6}" text-anchor="middle">${MON[mo-1]}</text>`; } });
  const L = series[series.length-1], yc = Y(L[1]), ya = Y(L[2]), sep = Math.abs(yc - ya) < 16 ? (yc < ya ? -8 : 8) : 0;
  s.innerHTML = grid + ticks +
    `<path d="${path(1)} L${X(series.length-1)},${Y(y0)} L${X(0)},${Y(y0)} Z" fill="var(--vti)" opacity=".10"/>` +
    `<path d="${path(1)}" fill="none" stroke="var(--vti)" stroke-width="1.4"/>` +
    `<path d="${path(2)}" fill="none" stroke="var(--anchor)" stroke-width="3" stroke-linecap="round"/>` +
    `<text class="end" x="${X(series.length-1)+6}" y="${yc+4+sep}" style="fill:var(--vti)">${Math.round(L[1])}</text>` +
    `<text class="end" x="${X(series.length-1)+6}" y="${ya+4-sep}" style="fill:var(--anchor)">${Math.round(L[2])}</text>`;
}
const vtiObs = new ResizeObserver(drawVti); vtiObs.observe($('vti-fig'));

// ---------- Orbit tracker chart ----------
const OSER = {
  inc: {name: 'Paychecks', color: 'var(--o-inc)', mode: 's'}, exp: {name: 'Overhead', color: 'var(--o-exp)', mode: 's'},
  T: {name: "J's checks", color: 'var(--o-t)', mode: 'd'}, U: {name: "H's checks", color: 'var(--o-u)', mode: 'd'}, R: {name: 'Passive', color: 'var(--o-r)', mode: 'd'},
N: {name: 'Reoccurring', color: 'var(--o-n)', mode: 'd'}, O: {name: 'Habits', color: 'var(--o-o)', mode: 'd'}, P: {name: 'Surprises', color: 'var(--o-p)', mode: 'd'},
  W: {name: 'Unassigned', color: 'var(--o-w)', mode: 'd', ifAny: 1}, mark: {name: 'High-water mark', color: 'var(--o-mark)', line: 1, dot: 1},
  nap: {name: 'Napkin', color: 'var(--o-nap)', line: 1}, work: {name: 'Work hours', color: 'var(--o-work)', line: 1}, ex: {name: 'Exercise', color: 'var(--o-ex)', line: 1}
};
let orbit = null, oMode = 's', oHidden = new Set(), oPick = null;
try { const o = JSON.parse(localStorage.getItem('lv-orbit-view') || 'null'); if (o){ oMode = o.mode === 'd' ? 'd' : 's'; oHidden = new Set(o.hidden || []); } } catch(e){}
const saveO = () => { try { localStorage.setItem('lv-orbit-view', JSON.stringify({mode: oMode, hidden: [...oHidden]})); } catch(e){} };
function orbitChips(){
  $('o-chips').innerHTML = Object.entries(OSER).filter(([k,v]) => (v.line || v.mode === oMode) && (!v.ifAny || (orbit && orbit.months.some(m => m[k] > 0))) && (k !== 'mark' || mark)).map(([k,v]) =>
    `<button type="button" class="chipbtn${v.line ? ' ln' : ''}${v.dot ? ' dot' : ''}${['T','N','nap'].includes(k) && oMode === 'd' ? ' row' : ''}" data-k="${k}" aria-pressed="${!oHidden.has(k)}"><i style="background:${v.color}"></i>${esc(v.name)}${k === 'mark' ? `<small>${mark.pct} · ${money0(mark.v)}</small>` : ''}</button>`).join('');
  $('o-chips').classList.toggle('det', oMode === 'd'); $('o-chips').classList.toggle('una', !!$('o-chips').querySelector('[data-k=W]'));
  document.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === oMode)));
}
const money0 = v => (v < 0 ? '-$' : '$') + Math.round(Math.abs(v)).toLocaleString('en-US');
function drawOrbit(){
  const s = $('o-svg'), ms = orbit ? orbit.months : [], wk = orbit ? orbit.weeks : [];
  $('o-empty').hidden = !!ms.length; if (!ms.length){ s.innerHTML = ''; $('o-months').innerHTML = ''; $('o-read').textContent = ''; return; }
  const Wd = s.clientWidth || 340, Ht = s.clientHeight || 300, narrow = Wd < 520, pl = 44, pr = 40, pt = 14, pb = 44;
  const t0 = new Date(ms[0].key + '-01T00:00:00').getTime(), lastM = ms[ms.length-1].key, end = new Date(+lastM.slice(0,4), +lastM.slice(5,7), 1).getTime();
  const X = t => pl + (Wd-pl-pr) * (t - t0) / (end - t0), mid = m => new Date(m.key + '-15T12:00:00').getTime();
  const on = k => !oHidden.has(k);
  let top = 0; for (const m of ms) top = Math.max(top, oMode === 's' ? Math.max(on('inc') ? m.pay : 0, on('exp') ? m.overhead : 0) : Math.max(m.gross, m.overhead));
  if (mark && on('mark')) top = Math.max(top, mark.v);
  const step = top > 16000 ? 5000 : top > 8000 ? 2000 : 1000, yMax = Math.max(step, Math.ceil(top*1.05/step)*step);
  const Y = v => pt + (Ht-pt-pb) * (1 - v/yMax), Y2 = p => pt + (Ht-pt-pb) * (1 - Math.min(p, 1.5)/1.5);
  const xs = [X(t0), ...ms.map(m => X(mid(m))), X(end)];
  const ext = a => [a[0], ...a, a[a.length-1]];                       // flat shoulders to the chart edges
  const band = (lo, hi, fill, op) => { const u = ext(hi), l = ext(lo); return `<path d="M${xs.map((x,i) => x.toFixed(1)+','+Y(u[i]).toFixed(1)).join('L')}L${xs.map((x,i) => x.toFixed(1)+','+Y(l[i]).toFixed(1)).reverse().join('L')}Z" fill="${fill}" opacity="${op}"/>`; };
  const zero = ms.map(() => 0); let g = '';
  for (let v = 0; v <= yMax; v += step) g += `<line x1="${pl}" x2="${Wd-pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--rule)"/><text x="${pl-6}" y="${Y(v)+4}" text-anchor="end">${v ? (v/1000) + 'k' : '0'}</text>`;
  for (const p of [0.5, 1, 1.5]) g += `<text x="${Wd-pr+6}" y="${Y2(p)+4}">${p*100}%</text>`;
  g += `<line x1="${pl}" x2="${Wd-pr}" y1="${Y2(1)}" y2="${Y2(1)}" stroke="var(--muted)" stroke-dasharray="2 4" opacity=".6"/>`;
  let a = '';
  if (oMode === 's'){
    if (on('inc')) a += band(zero, ms.map(m => m.pay), 'var(--o-inc)', .9);
    if (on('exp')) a += band(zero, ms.map(m => m.overhead), 'var(--o-exp)', .88);
  } else {
    let cum = zero.slice();
    for (const k of ['T','U','R']){ const nxt = cum.map((c,i) => c + ms[i][k]); if (on(k)) a += band(cum, nxt, OSER[k].color, .92); cum = nxt; }   // J's, H's, then Passive as it happened; no tithe slice
    cum = zero.slice();
    for (const k of ['N','O','P','W']){ const nxt = cum.map((c,i) => c + ms[i][k]); if (on(k)) a += band(cum, nxt, OSER[k].color, .9); cum = nxt; }
  }
  let hw = '';
  if (mark && on('mark')){
    const y = Y(mark.v).toFixed(1);
    hw = `<line id="o-mark" x1="${pl}" x2="${Wd-pr}" y1="${y}" y2="${y}" stroke="var(--o-mark)" stroke-width="3" stroke-linecap="round" stroke-dasharray="0.1 7"/>`;
  }
  const ip = ms[ms.length-1].inProgress ? ms[ms.length-1] : null;
  if (ip) a += `<rect x="${X(new Date(ip.key + '-01T00:00:00').getTime())}" y="${pt}" width="${X(end) - X(new Date(ip.key + '-01T00:00:00').getTime())}" height="${Ht-pt-pb}" fill="var(--hull)" opacity=".45"/><text x="${(X(new Date(ip.key + '-01T00:00:00').getTime()) + X(end))/2}" y="${pt+12}" text-anchor="middle">so far</text>`;
  let l = '';
  for (const k of ['nap','work','ex']){
    if (!on(k)) continue; const pts = wk.filter(w => isFinite(w[k])).map(w => [X(new Date(addDays(w.start, 3) + 'T12:00:00').getTime()), Y2(w[k]), w.partial]);
    if (!pts.length) continue;
    l += `<path d="M${pts.map(p => p[0].toFixed(1)+','+p[1].toFixed(1)).join('L')}" fill="none" stroke="${OSER[k].color}" stroke-width="2.2" stroke-linejoin="round"/>`;
    const lp = pts[pts.length-1]; l += `<circle cx="${lp[0]}" cy="${lp[1]}" r="3.5" fill="${lp[2] ? 'var(--hull)' : OSER[k].color}" stroke="${OSER[k].color}" stroke-width="2"/>`;
  }
  const sel = oPick !== null && ms[oPick] ? oPick : ms.length - 1, gapPx = ms.length > 1 ? X(mid(ms[1])) - X(mid(ms[0])) : 999;
  $('o-months').innerHTML = ms.map((m,i) => `<button type="button" data-i="${i}" aria-pressed="${i === sel}" style="left:${X(mid(m)).toFixed(1)}px">${gapPx < 44 ? MON[+m.key.slice(5)-1][0] : MON[+m.key.slice(5)-1]}${!narrow && gapPx > 90 ? ' ' + m.key.slice(0,4) : ''}</button>`).join('');
  const mt = '';
  let pick = ''; if (ms[sel]) pick = `<line x1="${X(mid(ms[sel]))}" x2="${X(mid(ms[sel]))}" y1="${pt}" y2="${Ht-pb}" stroke="var(--ink)" stroke-width="1" opacity=".5"/>`;
  s.innerHTML = g + a + l + hw + mt + pick;
  readout();
}
function readout(){
  const ms = orbit ? orbit.months : []; if (!ms.length) return;
  const i = oPick !== null && ms[oPick] ? oPick : ms.length - 1, m = ms[i], lbl = MON[+m.key.slice(5)-1] + ' ' + m.key.slice(0,4) + (m.inProgress ? ' so far' : '');
  const save = m.income - m.overhead;
  const wk = (orbit.weeks || []).filter(w => w.start.slice(0,7) <= m.key && addDays(w.start, 6).slice(0,7) >= m.key);
  const avg = k => { const ws = wk.filter(w => isFinite(w[k])); if (!ws.length) return '—'; const d = ws.reduce((s,w) => s + w.days, 0); return Math.round(ws.reduce((s,w) => s + w[k]*w.days, 0) / d * 100) + '%'; };
  $('o-read').innerHTML = `<b>${esc(lbl)}</b><span>Paychecks ${money0(m.pay)}</span>${m.R > 0 ? `<span>Passive ${money0(m.R)}</span>` : ''}<span>Tithe ${money0(m.Q)}</span><span>Overhead ${money0(m.overhead)}</span><span class="${save >= 0 ? 'pos' : 'neg'}">${save >= 0 ? 'Saved' : 'Short'} ${money0(Math.abs(save))}</span>` +
    (wk.length ? `<span>Napkin ${avg('nap')} · Work ${avg('work')} · Exercise ${avg('ex')}</span>` : '');
}
$('o-chips').addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (!b) return; const k = b.dataset.k; oHidden.has(k) ? oHidden.delete(k) : oHidden.add(k); saveO(); orbitChips(); drawOrbit(); });
document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => { oMode = b.dataset.m; saveO(); orbitChips(); drawOrbit(); }));
$('o-months').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; oPick = +b.dataset.i; drawOrbit(); });
$('o-svg').addEventListener('click', e => {
  const ms = orbit ? orbit.months : []; if (!ms.length) return; const r = $('o-svg').getBoundingClientRect(), x = e.clientX - r.left;
  const t0 = new Date(ms[0].key + '-01T00:00:00').getTime(), lastM = ms[ms.length-1].key, end = new Date(+lastM.slice(0,4), +lastM.slice(5,7), 1).getTime();
  const t = t0 + (x - 44) / (r.width - 84) * (end - t0); let best = 0; ms.forEach((m,i) => { if (Math.abs(new Date(m.key + '-15').getTime() - t) < Math.abs(new Date(ms[best].key + '-15').getTime() - t)) best = i; });
  oPick = best; drawOrbit();
});
const oObs = new ResizeObserver(drawOrbit); oObs.observe($('o-fig'));
orbitChips();

try { const c = JSON.parse(localStorage.getItem(STORE) || 'null'); if (c && c.cn) render(c); } catch(e){}

$('go').addEventListener('click', async () => {
  const b = $('go'), st = $('status'); if (b.disabled) return; b.disabled = true; st.hidden = true;
  try {
    if (!Google.valid()){                                 // sign in (or reconnect) from this tap; Google's window needs a tap
      if (!gsiReady) throw new Error('Google sign-in is still loading. Try again in a second.');
      b.textContent = 'Signing in…'; await Google.signIn();
    }
    b.textContent = 'Refreshing…';
    await new Promise(r => setTimeout(r, 30));
    const res = await refresh(Sheet);
    render(res); try { localStorage.setItem(STORE, JSON.stringify(res)); } catch(e){}
    if (res.notes.length){ st.hidden = false; st.classList.remove('err'); st.textContent = res.notes.join(' '); }
  } catch(e){
    st.hidden = false; st.classList.add('err');
    st.textContent = (e && (e.code === 401 || /signed out/.test(e.message))) ? 'Google sign-in has run out (it lasts about an hour). Tap Refresh to reconnect; the last result is still shown.'
      : 'Couldn’t refresh: ' + (e && e.message || e);
  }
  finally { b.disabled = false; b.textContent = 'Refresh'; }
});
}
