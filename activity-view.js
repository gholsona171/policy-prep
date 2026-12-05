/* Activity: the owner's (master-only) view of how much each customer uses the app.
   #/activity           every customer, newest use first, with a search box
   #/activity/<user id> one person: totals, the last 30 / 90 days, the latest app-opens,
                        and "Copy summary", a plain factual paragraph for a reply.
   Reads only the master functions of 033-activity.sql (activity_overview, activity_days,
   activity_sessions) and, for when the time log began, the first app_activity row (a
   master may read that table). Not a master: "Not available" and nothing else. Times are
   America/Detroit. The summary wording matches pgtools/activity-report.js. */

import { rpc, db } from './supa.js';
import { esc, plural } from './view.js';

const TZ = 'America/Detroit';
const SIDES = [
  ['updated', 'Updated', 'minutes_updated'],
  ['book1', 'Book 1', 'minutes_book1'],
  ['archive', 'Archive', 'minutes_archive'],
  ['home', 'Home', 'minutes_home'],
  ['book2', 'Book 2', 'minutes_book2'],   // last: the older sides keep their colours
];
const SIDE_NAME = Object.fromEntries(SIDES.map(([k, n]) => [k, n]));

let cache = null;   // { at, rows, logStart } for one minute, so going back to the list is instant

/* ---- words and numbers ---- */
const dateStr = (d) => new Date(d).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' });
const timeStr = (d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
/** A calendar day from the database ('2026-11-09'), which is already a Detroit day. */
const dayStr = (day, opts = { month: 'short', day: 'numeric' }) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
/** 4335 s -> "1 h 12 min"; 600 -> "10 min"; 0 -> "0 min". */
export function duration(secs) {
  const m = Math.floor((secs || 0) / 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}
export function ago(d) {
  if (!d) return 'never';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return dateStr(d);
}

/** The paragraph "Copy summary" puts on the clipboard. Facts only, no judgement. The
    same words as pgtools/activity-report.js summaryText(). */
export function summaryText({ grantedAt, daysActive, activeSeconds, lastSeen, answers, logStart }) {
  const since = grantedAt ? `Access granted ${dateStr(grantedAt)}. Since then: ` : 'No access record on file. In total: ';
  const last = lastSeen ? `last used ${dateStr(lastSeen)} at ${timeStr(lastSeen)}` : 'no use recorded';
  return `${since}${plural(daysActive, 'day')} active, ${duration(activeSeconds)} of active use in total, ${last}. `
    + `${answers.toLocaleString('en-US')} practice ${answers === 1 ? 'answer' : 'answers'} recorded.`
    + (logStart && (!grantedAt || new Date(grantedAt) < new Date(logStart))
      ? ` Time in use has been recorded since ${dateStr(logStart)}; use before then shows in the answers only.` : '');
}

const STYLE = `<style id="act-style">
  .act { --s1: #338ced; --s2: #e76624; --s3: #00a888; --s4: #d28e05; --s5: #9b6bd6; --ans: #7D8794; }
  .act .arow { display: block; width: 100%; text-align: left; padding: 14px 16px; border-radius: 16px;
    background: var(--card); border: 1px solid var(--line); color: inherit; }
  .act .arow .who { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .act .arow .who .nm { font-weight: 400; color: var(--dim); }
  .act .arow .nums { font-size: 13px; color: var(--dim); margin-top: 4px; line-height: 1.5; }
  .act .tot { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 10px; }
  .act .tot .n { font-family: var(--head); font-size: 20px; font-weight: 700; }
  .act .tot .l { font-size: 12px; color: var(--dim); margin-top: 2px; }
  .act .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 13px; color: var(--text2); }
  .act .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
  .act svg { display: block; width: 100%; height: auto; overflow: visible; }
  .act svg text { fill: var(--dim); font: 10px var(--body); }
  .act .hit { fill: transparent; cursor: pointer; }
  .act .sel { fill: var(--line2); opacity: .55; }
  .act .detail { min-height: 40px; font-size: 13px; color: var(--text2); line-height: 1.45; }
  .act .seg { display: inline-flex; border: 1px solid var(--line2); border-radius: 12px; overflow: hidden; }
  .act .seg button { min-height: 36px; padding: 0 14px; border: 0; background: transparent; color: var(--dim); font-size: 13px; }
  .act .seg button[aria-pressed="true"] { background: var(--teal-bg); color: var(--teal); }
  .act table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .act th, .act td { text-align: right; padding: 6px 4px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  .act th:first-child, .act td:first-child { text-align: left; }
  .act th { color: var(--dim); font-weight: 600; }
  .act .tablewrap { overflow-x: auto; }
  .act .srow { padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 14px; }
  .act .srow:last-child { border-bottom: 0; }
  .act .srow .s2 { font-size: 12px; color: var(--dim); margin-top: 3px; overflow-wrap: anywhere; }
  .act summary { cursor: pointer; color: var(--teal); font-size: 14px; }
</style>`;

/** Draws the Activity screen. `arg` is a user id for the person view, else the list. */
export async function renderActivity(el, go, arg = '') {
  el.innerHTML = `${STYLE}<div class="act"><div class="loading">Loading</div></div>`;
  const box = el.querySelector('.act');
  let master = false;
  try { master = (await rpc('is_master')) === true; } catch { master = false; }
  if (!master) { el.innerHTML = '<div class="loading">Not available</div>'; return; }
  let data;
  try { data = await overview(); } catch (e) {
    box.innerHTML = `<div class="loading">Could not load the activity. ${esc(e.message)}</div>`;
    return;
  }
  const uid = decodeURIComponent(arg || '');
  if (uid) return renderPerson(box, go, data, uid);
  return renderList(box, go, data);
}

async function overview() {
  if (cache && Date.now() - cache.at < 60000) return cache;
  const [rows, first] = await Promise.all([
    rpc('activity_overview'),
    db('app_activity?select=started_at&order=started_at.asc&limit=1').catch(() => []),
  ]);
  cache = { at: Date.now(), rows: rows ?? [], logStart: first?.[0]?.started_at ?? null };
  return cache;
}

const neverUsed = (r) => !r.minutes_total && !r.answers_total && !r.last_seen;

function renderList(box, go, { rows }) {
  const sorted = [...rows].sort((a, b) => (new Date(b.last_seen || 0)) - (new Date(a.last_seen || 0)));
  box.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ Back</button></div>
    <h1 class="hero" style="font-size:28px;margin:8px 0 16px">Activity</h1>
    <div class="stack">
      <input class="search" id="q" type="search" placeholder="Search email or name" autocomplete="off">
      <div class="meta small" id="count"></div>
      <div class="stack tight" id="list"></div>
    </div>`;
  box.querySelector('#back').onclick = () => go('#/settings');
  const list = box.querySelector('#list');
  const draw = () => {
    const q = box.querySelector('#q').value.trim().toLowerCase();
    const shown = sorted.filter((r) => !q || `${r.email ?? ''} ${r.display_name ?? ''}`.toLowerCase().includes(q));
    box.querySelector('#count').textContent = `${plural(shown.length, 'customer')}${q ? ` matching "${q}"` : ''}, most recent use first.`;
    list.innerHTML = shown.map((r) => `<button class="arow" data-u="${esc(r.user_id)}">
        <div class="row between" style="align-items:flex-start">
          <div class="who">${esc(r.email || '(no email)')}${r.display_name ? ` <span class="nm">· ${esc(r.display_name)}</span>` : ''}</div>
          ${neverUsed(r) ? '<span class="status-chip">never used</span>' : `<span class="meta small" style="white-space:nowrap">${esc(ago(r.last_seen))}</span>`}
        </div>
        <div class="nums">7 d ${esc(duration(r.minutes_7d * 60))} · 30 d ${esc(duration(r.minutes_30d * 60))} · total ${esc(duration(r.minutes_total * 60))}<br>
          ${plural(r.days_active, 'day')} active · ${esc(Number(r.answers_total).toLocaleString('en-US'))} answers</div>
      </button>`).join('') || '<div class="meta">Nobody matches.</div>';
    list.querySelectorAll('.arow').forEach((b) => { b.onclick = () => go(`#/activity/${encodeURIComponent(b.dataset.u)}`); });
  };
  box.querySelector('#q').oninput = draw;
  draw();
}

async function renderPerson(box, go, { rows, logStart }, uid) {
  const r = rows.find((x) => x.user_id === uid);
  if (!r) { go('#/activity'); return; }
  const summary = summaryText({ grantedAt: r.granted_at, daysActive: r.days_active, activeSeconds: r.minutes_total * 60,
    lastSeen: r.last_seen, answers: r.answers_total, logStart });
  box.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ All customers</button></div>
    <h1 class="hero" style="font-size:22px;margin:8px 0 4px;overflow-wrap:anywhere">${esc(r.email || '(no email)')}</h1>
    ${r.display_name ? `<div class="meta">${esc(r.display_name)}</div>` : ''}
    <div class="stack" style="margin-top:16px">
      <div class="card tot">
        <div><div class="n">${r.granted_at ? esc(dateStr(r.granted_at)) : '-'}</div><div class="l">Access granted</div></div>
        <div><div class="n">${esc(duration(r.minutes_total * 60))}</div><div class="l">Active time in total</div></div>
        <div><div class="n">${esc(String(r.days_active))}</div><div class="l">Days active</div></div>
        <div><div class="n">${esc(Number(r.answers_total).toLocaleString('en-US'))}</div><div class="l">Answers</div></div>
        <div style="grid-column:1/-1"><div class="n" style="font-size:16px">${r.last_seen ? `${esc(dateStr(r.last_seen))} at ${esc(timeStr(r.last_seen))}` : 'Never'}</div>
          <div class="l">Last seen${r.last_seen ? ` · ${esc(ago(r.last_seen))}` : ''}</div></div>
      </div>
      <div class="card stack tight">
        <div class="label">Summary</div>
        <div class="meta2" id="sum">${esc(summary)}</div>
        <button class="btn quiet wide" id="copy">Copy summary</button>
        <div class="meta small" id="copied" role="status"></div>
      </div>
      <div class="card stack tight">
        <div class="row between"><div class="label">Active minutes per day</div>
          <div class="seg" role="group" aria-label="Days shown"><button data-d="30" aria-pressed="true">30 d</button><button data-d="90" aria-pressed="false">90 d</button></div></div>
        <div id="chart"><div class="meta small">Loading</div></div>
      </div>
      <div class="card stack tight">
        <div class="label">Latest app-opens</div>
        <div id="sessions"><div class="meta small">Loading</div></div>
      </div>
    </div>`;
  box.querySelector('#back').onclick = () => go('#/activity');
  box.querySelector('#copy').onclick = async () => {
    const msg = box.querySelector('#copied');
    try { await navigator.clipboard.writeText(summary); msg.textContent = 'Copied.'; } catch {
      const range = document.createRange(); range.selectNodeContents(box.querySelector('#sum'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
      msg.textContent = 'Selected. Use Copy from the menu.';
    }
  };
  const chart = box.querySelector('#chart');
  const loadDays = async (n) => {
    box.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.d === String(n))));
    try {
      const days = await rpc('activity_days', { p_user: uid, p_days: n });
      if (!box.isConnected) return;
      drawDays(chart, [...(days ?? [])].reverse());
    } catch (e) { chart.innerHTML = `<div class="meta small">Could not load the days. ${esc(e.message)}</div>`; }
  };
  box.querySelectorAll('.seg button').forEach((b) => { b.onclick = () => loadDays(Number(b.dataset.d)); });
  loadDays(30);
  try {
    const ses = await rpc('activity_sessions', { p_user: uid, p_limit: 30 });
    if (box.isConnected) drawSessions(box.querySelector('#sessions'), ses ?? []);
  } catch (e) { box.querySelector('#sessions').innerHTML = `<div class="meta small">Could not load. ${esc(e.message)}</div>`; }
}

/* ---- the chart: active minutes per day stacked by side, answers per day below ---- */
const sideMinutes = (d) => SIDES.reduce((a, [, , k]) => a + (d[k] || 0), 0);
const answersOf = (d) => (d.answers_archive || 0) + (d.answers_new || 0);
function niceMax(v) {
  if (v <= 5) return 5;
  const step = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * step).find((x) => x >= v);
}
/** A bar rising from the baseline with its top corners rounded (radius r, kept small). */
function topRounded(x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

function drawDays(host, days) {
  const W = 340; const L = 30; const R = 4; const n = days.length;
  const step = (W - L - R) / n; const gap = n > 45 ? 1 : 2; const bw = Math.max(1, step - gap);
  const x = (i) => L + i * step + gap / 2;
  const fmt = (d) => dayStr(d.day);
  // Active minutes
  const H1 = 150; const T1 = 8; const B1 = 20; const ph1 = H1 - T1 - B1;
  const max1 = niceMax(Math.max(1, ...days.map(sideMinutes)));
  const y1 = (v) => T1 + ph1 - (v / max1) * ph1;
  let bars = '';
  days.forEach((d, i) => {
    let base = 0;
    const segs = SIDES.map(([, , k], si) => ({ v: d[k] || 0, si })).filter((s) => s.v > 0);
    segs.forEach((s, j) => {
      const top = j === segs.length - 1;
      const yTop = y1(base + s.v); const yBot = y1(base);
      const h = Math.max(1, yBot - yTop - (j > 0 ? 2 : 0));   // a 2px surface gap between segments
      const yy = yBot - (j > 0 ? 2 : 0) - h;
      bars += top ? `<path d="${topRounded(x(i), yy, bw, h, bw > 6 ? 3 : 1)}" fill="var(--s${s.si + 1})"/>`
        : `<rect x="${x(i)}" y="${yy}" width="${bw}" height="${h}" fill="var(--s${s.si + 1})"/>`;
      base += s.v;
    });
  });
  const grid = [0, max1 / 2, max1].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y1(v)}" y2="${y1(v)}" stroke="var(--line)" stroke-width="1"/>
    <text x="${L - 6}" y="${y1(v) + 3}" text-anchor="end">${Math.round(v)}</text>`).join('');
  const xl = [0, Math.floor((n - 1) / 2), n - 1].map((i) => `<text x="${x(i) + bw / 2}" y="${H1 - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(fmt(days[i]))}</text>`).join('');
  // Answers per day (its own small chart: a different measure never shares an axis)
  const H2 = 70; const T2 = 6; const B2 = 4; const ph2 = H2 - T2 - B2;
  const max2 = niceMax(Math.max(1, ...days.map(answersOf)));
  const y2 = (v) => T2 + ph2 - (v / max2) * ph2;
  const abars = days.map((d, i) => (answersOf(d) ? `<path d="${topRounded(x(i), y2(answersOf(d)), bw, Math.max(1, y2(0) - y2(answersOf(d))), bw > 6 ? 3 : 1)}" fill="var(--ans)"/>` : '')).join('');
  const agrid = [0, max2].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y2(v)}" y2="${y2(v)}" stroke="var(--line)" stroke-width="1"/>
    <text x="${L - 6}" y="${y2(v) + 3}" text-anchor="end">${Math.round(v)}</text>`).join('');
  const hits = (H, T, ph) => days.map((d, i) => `<rect class="hit" data-i="${i}" x="${L + i * step}" y="${T}" width="${step}" height="${ph}"/>`).join('');
  const totalMin = days.reduce((a, d) => a + sideMinutes(d), 0);
  const totalAns = days.reduce((a, d) => a + answersOf(d), 0);
  host.innerHTML = `<div class="legend">${SIDES.map(([, name], si) => `<span><i style="background:var(--s${si + 1})"></i>${name}</span>`).join('')}</div>
    <svg viewBox="0 0 ${W} ${H1}" role="img" aria-label="Active minutes per day, last ${n} days, ${duration(totalMin * 60)} in all">
      ${grid}<g id="selA"></g>${bars}${xl}<g>${hits(H1, T1, ph1)}</g></svg>
    <div class="meta small" style="margin-top:6px">Answers per day <span class="mutetxt">· ${totalAns.toLocaleString('en-US')} in ${n} days</span></div>
    <svg viewBox="0 0 ${W} ${H2}" role="img" aria-label="Answers per day, ${totalAns} in all">${agrid}<g id="selB"></g>${abars}<g>${hits(H2, T2, ph2)}</g></svg>
    <div class="detail" id="detail">Tap a day for its numbers. ${duration(totalMin * 60)} active in these ${n} days.</div>
    <details><summary>Show as a table</summary><div class="tablewrap">${daysTable(days)}</div></details>`;
  const detail = host.querySelector('#detail');
  const pick = (i) => {
    const d = days[i];
    host.querySelector('#selA').innerHTML = `<rect class="sel" x="${L + i * step}" y="${T1}" width="${step}" height="${ph1}"/>`;
    host.querySelector('#selB').innerHTML = `<rect class="sel" x="${L + i * step}" y="${T2}" width="${step}" height="${ph2}"/>`;
    const parts = SIDES.filter(([, , k]) => d[k]).map(([, name, k]) => `${name} ${d[k]} min`);
    detail.innerHTML = `<b class="strong">${esc(dayStr(d.day, { weekday: 'short', month: 'short', day: 'numeric' }))}</b>: `
      + `${parts.length ? esc(parts.join(', ')) : 'no active time'} · ${plural(d.opens || 0, 'app-open')} · ${plural(answersOf(d), 'answer')}`;
  };
  host.querySelectorAll('.hit').forEach((h) => {
    h.addEventListener('click', () => pick(Number(h.dataset.i)));
    h.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pick(Number(h.dataset.i)); });
  });
}

function daysTable(days) {
  const used = days.filter((d) => sideMinutes(d) || answersOf(d) || d.opens).reverse();
  if (!used.length) return '<div class="meta small" style="padding:8px 0">No use in these days.</div>';
  return `<table><thead><tr><th>Day</th>${SIDES.map(([, name]) => `<th>${name}</th>`).join('')}<th>Opens</th><th>Answers</th></tr></thead>
    <tbody>${used.map((d) => `<tr><td>${esc(dayStr(d.day))}</td>${SIDES.map(([, , k]) => `<td>${d[k] || '-'}</td>`).join('')}
      <td>${d.opens || '-'}</td><td>${answersOf(d) || '-'}</td></tr>`).join('')}</tbody></table>
    <div class="meta small" style="margin-top:6px">Minutes of active use.</div>`;
}

function drawSessions(host, rows) {
  if (!rows.length) { host.innerHTML = '<div class="meta small">None recorded.</div>'; return; }
  host.innerHTML = rows.map((s) => {
    const secs = s.active_seconds || 0;
    const screens = Object.entries(s.screens || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k} ${v >= 60 ? duration(v) : `${v} s`}`).join(', ');
    return `<div class="srow"><div class="row between"><span>${esc(dateStr(s.started_at))} · ${esc(timeStr(s.started_at))}</span>
      <span class="strong">${esc(secs >= 60 ? duration(secs) : `${secs} s`)}</span></div>
      <div class="s2">${esc(SIDE_NAME[s.side] || s.side)} · ${esc(screens || '-')}</div></div>`;
  }).join('');
}
