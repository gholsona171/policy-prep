/* "My misses" (Anton, 5 Dec 2026): a test, on the Exam tab, of the facts on a person's
   misses list, from every part of the course, mixed.

   Two separate things, on Anton's rules:
   - Passing a part is unchanged. A right answer in a regular test clears a repeat miss for
     the gate (engine.js itemStats, gate), so a retest lets you move on the same day.
   - The misses list is its own record. A fact goes on it with every wrong answer, anywhere.
     It comes off only when answered right in this test, and this test only opens a fact
     at 7:00 a.m. the morning after its last miss (opensAt), so a fact is cleared after a
     night's sleep, never a minute after its answer was shown.
   Answers given here carry viaMisses (course_answers.via_misses, migration 038), so the
   list is the same on every phone. History before MISSES_FROM is not replayed: a fact
   joins the list from then only if its last earlier answer was wrong (Anton's pick, 5 Dec).

   Answers here are real answers: they go into the course's progress like any test answer,
   so they count for the gate too. When the last repeat miss in a part's way is answered
   right here, the part is marked passed here.

   One fact per question, and where a fact has more than one question, a different one from
   the question last missed, so the fact is tested and not the wording. Choices are dealt in
   a new order (choice-mix.js). The running test lives in the course store (state.drill), so
   leaving and coming back resumes it. */

import { href } from './data.js';
import { stateOf, titleOf } from './model.js';
import { itemStats, gate } from './engine.js';
import { storeFor } from './store.js';
import { passMark, repeatBlockOn } from './prefs.js';
import { mixChoices } from './choice-mix.js';
import { esc, ICONS, plural } from './view.js';
import { kick } from './sync.js';
import { readCite } from './read.js';
import { explainHtml, wireExplain } from './quiz.js';

export const MISSES_FROM = Date.parse('2026-12-05T00:00:00-05:00');
export const OPEN_HOUR = 7;
export const PER_SITTING = 20;
const KEYS = 'ABCD';

/** 7:00 a.m. (phone time) on the calendar day after `t`. */
export function opensAt(t) {
  const d = new Date(t);
  d.setDate(d.getDate() + 1);
  d.setHours(OPEN_HOUR, 0, 0, 0);
  return d.getTime();
}

/** Whether a fact is on the list, from its answers oldest first: { on, since } (since = last miss). */
export function listState(answers) {
  const before = answers.filter((a) => a.at < MISSES_FROM);
  const last = before[before.length - 1];
  let on = !!last && !last.correct;
  let since = on ? last.at : 0;
  for (const a of answers) {
    if (a.at < MISSES_FROM) continue;
    if (!a.correct) { on = true; since = a.at; } else if (a.viaMisses && on && a.at >= opensAt(since)) on = false;
  }
  return { on, since };
}

/** Every fact on the list: { policyId, itemId, label, repeat, since, opens, open, lastQ }. */
export function onList(course, now = Date.now()) {
  const progress = stateOf(course).progress;
  const byItem = new Map();
  for (const a of [...progress.answers].sort((x, y) => x.at - y.at)) {
    if (!byItem.has(a.itemId)) byItem.set(a.itemId, []);
    byItem.get(a.itemId).push(a);
  }
  const out = [];
  for (const p of course.policies) {
    for (const item of course.items[p.id]?.items ?? []) {
      const mine = byItem.get(item.id);
      if (!mine) continue;
      const { on, since } = listState(mine);
      if (!on) continue;
      const opens = opensAt(since);
      out.push({ policyId: p.id, itemId: item.id, label: item.label, repeat: itemStats(progress, item.id).leech,
        since, opens, open: now >= opens, lastQ: mine[mine.length - 1].questionId });
    }
  }
  return out;
}

const shuffled = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

/** Up to PER_SITTING open facts, repeat misses (the ones holding a part back) first. */
function deal(course) {
  const open = onList(course).filter((f) => f.open);
  const picked = [...shuffled(open.filter((f) => f.repeat)), ...shuffled(open.filter((f) => !f.repeat))].slice(0, PER_SITTING);
  const questions = [];
  for (const f of picked) {
    const qs = (course.banks[f.policyId]?.questions ?? []).filter((q) => q.itemId === f.itemId);
    const other = qs.filter((q) => q.id !== f.lastQ);
    const q = shuffled(other.length ? other : qs)[0];
    if (q) questions.push(mixChoices(q));
  }
  return questions;
}

const saveOf = (course) => storeFor(course.spec).save();

/** "7:00 a.m. today", "7:00 a.m. tomorrow" or "7:00 a.m. Mon" for an opening time. */
function whenOpens(t, now = Date.now()) {
  const day = (x) => new Date(x).toDateString();
  const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
  const label = day(t) === day(now) ? 'today' : day(t) === day(tomorrow) ? 'tomorrow'
    : new Date(t).toLocaleDateString(undefined, { weekday: 'short' });
  return `${OPEN_HOUR}:00 a.m. ${label}`;
}

/** The card on the Exam tab: what is on the list, what is open, and Start or Resume. */
export function missesCard(course, go) {
  const d = stateOf(course).drill;
  const facts = onList(course);
  const open = facts.filter((f) => f.open);
  const locked = facts.filter((f) => !f.open);
  const repeat = facts.filter((f) => f.repeat).length;
  const resume = d && !d.finished;
  const next = locked.length ? whenOpens(Math.min(...locked.map((f) => f.opens))) : '';
  const body = !facts.length && !resume
    ? '<div class="meta2" style="margin-top:6px">Nothing on your list. Every fact you miss lands here.</div>'
    : `<div class="card-big">${plural(facts.length, 'fact')} on your list</div>
      <div class="meta2" style="margin-top:6px">${open.length} open now${locked.length ? ` · ${locked.length} open at ${next}` : ''}${repeat
        ? ` · ${plural(repeat, 'repeat miss', 'repeat misses')} among them` : ''}.
        A fact you miss opens here at ${OPEN_HOUR}:00 a.m. the next morning, and comes off the list when you get it right here.</div>
      ${resume || open.length ? `<div class="row" style="margin-top:14px"><button class="btn" id="missgo">${resume
        ? `Resume · ${d.i + 1} of ${d.questions.length}` : `Start · ${plural(Math.min(PER_SITTING, open.length), 'question')}`}</button></div>` : ''}`;
  const el = document.createElement('div');
  el.className = 'card';
  el.innerHTML = `<div class="label">My misses</div>${body}`;
  const b = el.querySelector('#missgo');
  if (b) {
    b.onclick = () => {
      const state = stateOf(course);
      if (!resume) {
        state.drill = { questions: deal(course), i: 0, choice: null, outcome: [], passed: [], finished: false };
        saveOf(course);
      }
      go(href(course.spec, 'misses'));
    };
  }
  return el;
}

/** Records one answer, marked as given in this test. Returns 'cleared' | 'miss'. */
function record(course, q, n) {
  const state = stateOf(course);
  const now = Date.now();
  const correct = n === q.answer;
  state.progress.answers.push({ at: now, policyId: q.policyId, itemId: q.itemId, questionId: q.id,
    choice: Array.isArray(q.order) ? q.order[n] : n, correct, viaMisses: true });
  if (!correct) return 'miss';
  // A repeat miss may have been the last thing between this part and a pass.
  const id = q.policyId;
  const g = gate(id, course.items[id], state.progress, course.banks[id], false, passMark(), repeatBlockOn());
  if (g.passed && !state.passed[id]) {
    state.passed[id] = { at: now, pct: g.bestPct, mark: g.mark };
    state.drill.passed.push(id);
  }
  return 'cleared';
}

/** #/misses: the running test, or its summary once finished. */
export function renderMisses(el, course, go) {
  const spec = course.spec;
  const state = stateOf(course);
  const d = state.drill;
  if (!d || !d.questions.length) { state.drill = null; saveOf(course); return go(href(spec, 'exam')); }
  if (d.finished) return summary(el, course, go);
  const q = d.questions[d.i];
  const answered = d.choice !== null;
  const last = d.i === d.questions.length - 1;
  const cls = (n) => (!answered ? '' : n === q.answer ? ' right' : n === d.choice ? ' wrong' : '');

  el.classList.add('qscreen');
  el.innerHTML = `<div class="qhead">
      <div class="track" aria-hidden="true"><i style="flex:${d.i + (answered ? 1 : 0) || 0.001}"></i><b style="flex:${d.questions.length - d.i - (answered ? 1 : 0) || 0.001}"></b></div>
      <div class="qline"><span>My misses</span><span>Q${d.i + 1} of ${d.questions.length}</span></div>
      <div class="review-tag">${esc(titleOf(course, q.policyId))}</div>
    </div>
    <div class="stack tight">
      <div class="stem">${esc(q.stem)}</div>
      ${q.choices.map((c, n) => `<button class="choice${cls(n)}" data-n="${n}" ${answered ? 'disabled' : ''}>
        <span class="k">${KEYS[n]}</span><span>${esc(c)}</span></button>`).join('')}
      ${answered ? `<div class="feedback" role="status">
        ${d.outcome[d.i] === 'cleared' ? '<b class="ok">Correct. Off your list.</b>'
          : `<b class="no">Not this time.</b> The answer is ${KEYS[q.answer]}. It opens again at ${OPEN_HOUR}:00 a.m. tomorrow.`}
        ${esc(q.why || '')}
        ${q.cite ? `<div class="cite">"${esc(q.cite)}"</div>
          <button class="citelink" id="readcite">Read it in ${esc(titleOf(course, q.policyId))} ›</button>` : ''}</div>
        ${explainHtml(q)}` : ''}
    </div>
    <div class="qfoot">
      <button class="iconbtn" id="pause" aria-label="Pause">${ICONS.pause}</button>
      <button class="btn big" style="flex:1" id="next" ${answered ? '' : 'disabled'}>${last ? 'Finish' : 'Next question'}</button>
    </div>`;
  window.scrollTo(0, 0);

  el.querySelectorAll('[data-n]').forEach((b) => {
    b.onclick = () => {
      if (d.choice !== null) return;
      const n = Number(b.dataset.n);
      d.outcome[d.i] = record(course, q, n);
      d.choice = n;
      saveOf(course);
      renderMisses(el, course, go);
    };
  });
  el.querySelector('#pause').onclick = () => { kick(spec); go(href(spec, 'exam')); };
  const rc = el.querySelector('#readcite');
  if (rc) {
    rc.onclick = () => {
      readCite(spec, q.policyId, q.cite, { hash: href(spec, 'misses'), label: 'Back to the question' });
      go(href(spec, 'read', q.policyId));
    };
  }
  wireExplain(el, q);
  el.querySelector('#next').onclick = () => {
    if (last) d.finished = true;
    else { d.i++; d.choice = null; }
    saveOf(course);
    if (last) kick(spec);
    renderMisses(el, course, go);
  };
  return undefined;
}

function summary(el, course, go) {
  const spec = course.spec;
  const d = stateOf(course).drill;
  const cleared = d.outcome.filter((o) => o === 'cleared').length;
  const missed = d.outcome.filter((o) => o === 'miss').length;
  el.innerHTML = `<div class="top"><h1>My misses</h1></div>
    <div class="stack" style="margin-top:8px">
      <div class="card">
        <div class="score">${cleared} cleared</div>
        <div class="meta" style="margin-top:8px">${plural(d.outcome.length, 'question')}.${missed
          ? ` ${missed} missed again, open at ${OPEN_HOUR}:00 a.m. tomorrow.` : ''}</div>
      </div>
      ${d.passed.length ? `<div class="card focus"><div class="label">Passed</div>
        <div class="meta2" style="margin-top:4px">${d.passed.map((id) => esc(titleOf(course, id))).join(', ')}: the last repeat miss is cleared.</div></div>` : ''}
      <div class="row"><button class="btn" id="done">Back to Exam</button></div>
    </div>`;
  window.scrollTo(0, 0);
  el.querySelector('#done').onclick = () => { stateOf(course).drill = null; saveOf(course); go(href(spec, 'exam')); };
  return undefined;
}
