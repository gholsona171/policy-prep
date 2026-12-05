/* Timed mock exam, built the way the test company's own candidate guides describe
   the real one: 100 multiple-choice items, 2 hours 30 minutes, four options, no
   penalty for guessing, and nothing marked until the end.

   Built from the approved preview (green/mock-exam.js). Markup is in the Night Shift
   look (classes from ui.css). Two changes for the real app: the finished exams are
   handed to the caller (onResult), which keeps them in the course's store and sends
   them to course_mock_results, and the past-exams list comes from the caller (history).

   The running exam keeps its own storage and never touches study progress: a mock can
   neither clear a section nor lock one. The running exam holds a copy of its questions,
   so a content update halfway through cannot change the paper. The clock is wall
   time, like the real room: closing the app does not stop it.

   Each question's choices are dealt in a new order for every exam (choice-mix.js). */

import { mixChoices } from './choice-mix.js';

export const ITEMS = 100;
export const MINUTES = 150;

export function shuffled(list, rand = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newExam(pool, now, rand = Math.random) {
  // A question is never drawn with one that gives its answer away (its `avoid` list).
  const questions = [];
  const taken = new Set();
  const barred = new Set();
  for (const q of shuffled(pool, rand)) {
    if (questions.length === ITEMS) break;
    const avoid = q.avoid ?? [];
    if (barred.has(q.id) || avoid.some((id) => taken.has(id))) continue;
    questions.push(mixChoices(q, rand));
    taken.add(q.id);
    avoid.forEach((id) => barred.add(id));
  }
  return {
    startedAt: now,
    endsAt: now + MINUTES * 60000,
    i: 0,
    questions,
    picks: questions.map(() => null),
    flags: questions.map(() => false),
  };
}

/** Right and asked per policy: { policyId: { asked, right } }. */
export function perPolicy(exam) {
  const per = {};
  exam.questions.forEach((q, n) => {
    const p = (per[q.policyId] ??= { asked: 0, right: 0 });
    p.asked++; if (exam.picks[n] === q.answer) p.right++;
  });
  return per;
}

export const msLeft = (exam, now) => Math.max(0, exam.endsAt - now);

export function grade(exam, now) {
  const right = exam.questions.filter((q, n) => exam.picks[n] === q.answer).length;
  const asked = exam.questions.length;
  return {
    at: exam.startedAt,
    asked,
    right,
    blank: exam.picks.filter((p) => p === null).length,
    pct: asked ? Math.round((right / asked) * 100) : 0,
    usedMs: Math.min(now, exam.endsAt) - exam.startedAt,
    timeUp: now >= exam.endsAt,
  };
}

export function clock(ms) {
  const s = Math.ceil(ms / 1000);
  const two = (n) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const KEYS = 'ABCD';

/** Draws the exam in `el`. `storageKey` (the running exam) must be unique to the course
    and the signed-in account. history(): finished exams, oldest first. onResult(r): a
    finished exam, with an id and the per-policy breakdown. onPhase('intro' | 'exam'): which
    screen is up, so the host can hide what belongs next to the intro only. */
export function mountMockExam(el, {
  pool, storageKey, titleOf = (id) => id, onExit, onResult, history = () => [], now = Date.now, onPhase,
}) {
  const empty = { exam: null };
  let state = read();
  let ticker = null;
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(state)); return true; } catch { return false; } };

  function read() {
    try { return { ...empty, ...JSON.parse(localStorage.getItem(storageKey) || '{}') }; } catch { return { ...empty }; }
  }
  const on = (id, fn) => { const b = el.querySelector(`#${id}`); if (b) b.onclick = fn; };
  const stop = () => { clearInterval(ticker); ticker = null; };

  function paint(html) { stop(); el.innerHTML = `<div class="stack">${html}</div>`; window.scrollTo(0, 0); }

  function intro() {
    onPhase?.('intro');
    const past = history().slice(-5).reverse();
    const count = Math.min(ITEMS, pool.length);
    paint(`<div class="card focus" data-tour="e-intro">
        <div class="label">Timed mock exam</div>
        <div class="card-big">${count} questions · ${MINUTES / 60} hours</div>
        <div class="meta2" style="margin-top:6px">Drawn from every policy. No answers are shown until you turn it in.
          There is no penalty for guessing, so answer everything. The clock keeps running if you leave.
          Nothing here clears or locks a policy.</div>
        <div class="row" style="margin-top:14px">
          <button id="mockstart" data-tour="e-start" class="btn" ${count ? '' : 'disabled'}>Start the exam</button>
          <button id="mockexit" class="btn ghost">Back</button>
        </div>
      </div>
      ${past.length ? `<div class="card" data-tour="e-past"><div class="label">Past exams</div><div class="mx-list">${past.map((h) =>
        `<div><span>${esc(new Date(h.at).toLocaleDateString())}</span><span>${h.right} of ${h.asked} · ${h.pct}%</span></div>`).join('')}</div></div>` : ''}`);
    on('mockstart', () => { state.exam = newExam(pool, now()); save(); question(); });
    on('mockexit', () => onExit?.());
  }

  function tick() {
    if (!el.isConnected) return stop();
    const left = msLeft(state.exam, now());
    if (!left) return turnIn();
    const t = el.querySelector('#mocktime');
    if (t) { t.textContent = clock(left); t.classList.toggle('warn', left < 10 * 60000); }
  }

  const header = () => {
    const x = state.exam;
    const done = x.picks.filter((p) => p !== null).length;
    return `<div class="card">
      <div class="row between">
        <span class="meta">Question ${x.i + 1} of ${x.questions.length} · ${done} answered</span>
        <span class="mx-clock" id="mocktime" role="timer" aria-label="Time left">${clock(msLeft(x, now()))}</span>
      </div>
      <div class="minibar"><i style="width:${(done / x.questions.length) * 100}%"></i></div></div>`;
  };

  const startClock = () => { ticker = setInterval(tick, 1000); tick(); };

  function question() {
    onPhase?.('exam');
    const x = state.exam; const q = x.questions[x.i]; const last = x.i === x.questions.length - 1;
    paint(`${header()}
      <div class="stem">${esc(q.stem)}</div>
      <div class="stack tight" id="mockchoices">${q.choices.map((c, n) => `<button class="choice${x.picks[x.i] === n ? ' picked' : ''}"
        data-n="${n}" aria-pressed="${x.picks[x.i] === n}"><span class="k">${KEYS[n]}</span><span>${esc(c)}</span></button>`).join('')}</div>
      <div class="row" data-tour="m-ctl">
        <button id="mockback" class="btn quiet" ${x.i ? '' : 'disabled'}>Back</button>
        <button id="mocknext" class="btn">${last ? 'Review' : 'Next'}</button>
      </div>
      <div class="row" data-tour="m-ctl">
        <button id="mockflag" class="btn quiet" aria-pressed="${x.flags[x.i]}">${x.flags[x.i] ? 'Marked · unmark' : 'Mark for later'}</button>
        <button id="mocksheet" class="btn quiet">Answer sheet</button>
      </div>`);
    el.querySelectorAll('[data-n]').forEach((b) => {
      // Tapping the chosen option again clears it, so nobody is stuck with a slip.
      b.onclick = () => { const n = Number(b.dataset.n); x.picks[x.i] = x.picks[x.i] === n ? null : n; save(); question(); };
    });
    const move = (d) => { x.i += d; save(); question(); };
    on('mockback', () => move(-1));
    on('mocknext', () => (last ? sheet() : move(1)));
    on('mockflag', () => { x.flags[x.i] = !x.flags[x.i]; save(); question(); });
    on('mocksheet', sheet);
    startClock();
  }

  function sheet() {
    const x = state.exam; const blank = x.picks.filter((p) => p === null).length;
    paint(`${header()}
      <div class="card"><div class="label">Answer sheet</div>
        <div class="meta" style="margin-top:4px">${blank ? `${blank} not answered` : 'Every question answered'},
          ${x.flags.filter(Boolean).length} marked for later (*)</div>
        <div class="mx-sheet">${x.picks.map((p, n) =>
          `<button data-go="${n}" class="${p === null ? 'blank' : ''}${x.flags[n] ? ' flag' : ''}">${n + 1}${x.flags[n] ? '*' : ''} ${p === null ? '-' : KEYS[p]}</button>`).join('')}</div>
      </div>
      <div class="card stack" id="mockend">
        <button id="mockturnin" data-tour="m-turnin" class="btn">Turn in the exam</button>
        <button id="mockreturn" class="btn quiet">Keep working</button>
      </div>`);
    el.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { x.i = Number(b.dataset.go); save(); question(); }; });
    on('mockreturn', question);
    on('mockturnin', () => {
      el.querySelector('#mockend').innerHTML = `<div class="meta2">${blank ? `${blank} question${blank > 1 ? 's are' : ' is'} not answered and will count as wrong. ` : ''}Turn it in now? You cannot change answers after this.</div>
        <button id="mockyes" class="btn">Yes, turn it in</button><button id="mockno" class="btn quiet">Keep working</button>`;
      on('mockyes', turnIn); on('mockno', question);
    });
    startClock();
  }

  function turnIn() {
    const x = state.exam; const r = grade(x, now());
    state.exam = null; save();
    onResult?.({ ...r, id: `m${r.at}`, per: perPolicy(x) });
    result(x, r);
  }

  function result(x, r) {
    onPhase?.('exam');
    const per = perPolicy(x);
    const weak = Object.entries(per).filter(([, p]) => p.right < p.asked).sort((a, b) => (b[1].asked - b[1].right) - (a[1].asked - a[1].right));
    const missed = x.questions.map((q, n) => ({ q, n })).filter(({ q, n }) => x.picks[n] !== q.answer);
    paint(`<div class="card"><div class="score">${r.pct}%</div>
        <div class="meta" style="margin-top:8px">${r.right} of ${r.asked} right${r.blank ? `, ${r.blank} left blank` : ''}.
          ${r.timeUp ? 'Time ran out.' : `Time used ${clock(r.usedMs)}.`}</div></div>
      ${weak.length ? `<div class="card"><div class="label">Where you lost points</div><div class="mx-list">${weak.map(([id, p]) =>
        `<div><span>${esc(titleOf(id))}</span><span class="warntxt">${p.asked - p.right} of ${p.asked} missed</span></div>`).join('')}</div></div>` : ''}
      ${missed.map(({ q, n }) => `<div class="card"><div class="meta small">Question ${n + 1}</div><div class="stem" style="font-size:17px">${esc(q.stem)}</div>
        <div class="meta">Your answer: ${x.picks[n] === null ? 'blank' : `${KEYS[x.picks[n]]}. ${esc(q.choices[x.picks[n]])}`}</div>
        <div class="feedback" style="margin-top:10px;background:var(--app)"><b class="ok">${KEYS[q.answer]}. ${esc(q.choices[q.answer])}</b>
          ${esc(q.why)}<div class="cite">"${esc(q.cite)}"</div></div></div>`).join('')}
      <button id="mockdone" class="btn big wide">Done</button>`);
    on('mockdone', intro);
  }

  if (!state.exam) intro();
  else if (!msLeft(state.exam, now())) turnIn();
  else question();
  return stop;
}
