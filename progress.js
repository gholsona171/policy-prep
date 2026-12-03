/* Progress tab of a course: totals, every part's best score, coverage and repeat misses,
   mock exam history, and a reset of that course alone (on the server and this phone;
   no other course and nothing on the archive side is touched). */

import { href } from './data.js';
import { overview, groupParts } from './model.js';
import { storeFor } from './store.js';
import { esc, statusText, plural } from './view.js';
import { resetCourse } from './sync.js';

export function renderProgress(el, course, go) {
  const spec = course.spec;
  const store = storeFor(spec);
  const o = overview(course);
  const mocks = store.mockHistory().slice(-5).reverse();

  const row = (i) => {
    const g = i.gate;
    // Plain words: no full sitting yet reads as not tested yet.
    const best = g.bestPct === null ? 'not tested yet' : `best: ${g.bestPct}%`;
    const pct = g.coverage.total ? (g.coverage.done / g.coverage.total) * 100 : 0;
    return `<div class="prog-row">
      <div class="row between" style="align-items:flex-start">
        <span class="t${i.status === 'locked' ? ' mutetxt' : ''}">${esc(i.title)}${i.detail ? `<span class="d">${esc(i.detail)}</span>` : ''}</span>
        <span class="small ${i.status === 'passed' ? 'tealtxt' : i.status === 'focus' ? 'warntxt' : 'mutetxt'}" style="white-space:nowrap">${esc(statusText(i))}</span>
      </div>
      <div class="chips">
        <span class="chip ${g.bestPct !== null && g.bestPct >= g.mark ? 'ok' : ''}">${best}</span>
        <span class="chip ${g.coverage.complete ? 'ok' : ''}">answered ${g.coverage.done} of ${g.coverage.total}</span>
        ${i.stats.accuracy === null ? '' : `<span class="chip">${i.stats.accuracy}% right overall</span>`}
        ${i.leeches.length ? `<span class="chip warn">${plural(i.leeches.length, 'repeat miss', 'repeat misses')}</span>` : ''}
      </div>
      ${g.coverage.done ? `<div class="minibar"><i style="width:${pct}%"></i></div>` : ''}
      ${i.leeches.length ? `<ul class="leechlist">${i.leeches.slice(0, 4).map((l) =>
        `<li>${esc(l.label)} · missed ${l.wrong}x</li>`).join('')}${i.leeches.length > 4 ? `<li>and ${i.leeches.length - 4} more</li>` : ''}</ul>` : ''}
    </div>`;
  };

  el.innerHTML = `<div class="top"><h1>Progress</h1><a class="pill-btn" href="#/settings" data-tour="g-settings" style="display:inline-flex;align-items:center;text-decoration:none">Settings</a></div>
    <div class="stack" style="margin-top:8px">
      <div class="card" data-tour="g-stats"><div class="stat3">
        <div><div class="n">${o.passed}/${o.total}</div><div class="l">passed</div></div>
        <div><div class="n">${o.accuracy === null ? '--' : `${o.accuracy}%`}</div><div class="l">right overall</div></div>
        <div><div class="n ${o.repeatMisses ? 'warntxt' : ''}">${o.repeatMisses}</div><div class="l">repeat misses</div></div>
      </div>
      <div class="meta small" style="margin-top:12px;text-align:center">${plural(o.answered, 'answer')} · ${plural(o.sessions, 'finished test')}</div></div>
      ${mocks.length ? `<div class="card" data-tour="g-mocks"><div class="label">Mock exams</div><div class="mx-list">${mocks.map((h) =>
        `<div><span>${esc(new Date(h.at).toLocaleDateString())}</span><span>${h.right} of ${h.asked} · ${h.pct}%</span></div>`).join('')}</div></div>` : ''}
    </div>
    <div data-tour="g-list">${groupParts(course, o.infos).map((g) => `<h2 class="sec">${esc(g.name)}</h2>
      <div class="stack tight">${g.items.map(row).join('')}</div>`).join('')}</div>
    <div class="card" style="margin-top:22px" id="resetbox" data-tour="g-reset">
      <div class="label" style="color:var(--dim)">Start over</div>
      <div class="meta" style="margin:4px 0 12px">Clears every answer, test and mock exam in ${esc(spec.name)}, on every device. Nothing else is touched.</div>
      <button class="btn danger wide" id="reset">Start ${esc(spec.name)} over</button>
    </div>`;

  el.querySelector('#reset').onclick = () => {
    const box = el.querySelector('#resetbox');
    box.innerHTML = `<div class="meta2" style="margin-bottom:12px">Clear every answer, test and mock exam in ${esc(spec.name)}? This cannot be undone.</div>
      <div class="row"><button class="btn danger" id="yes">Yes, clear it</button><button class="btn quiet" id="no">Keep it</button></div>`;
    box.querySelector('#yes').onclick = async () => {
      const yes = box.querySelector('#yes');
      yes.disabled = true; yes.textContent = 'Clearing...';
      try { await resetCourse(spec); go(href(spec)); } catch (e) {
        box.innerHTML = `<div class="meta2">${esc(navigator.onLine ? `Could not clear it: ${e.message}` : 'Starting over needs a connection. Nothing was cleared.')}</div>`;
      }
    };
    box.querySelector('#no').onclick = () => renderProgress(el, course, go);
  };
}
