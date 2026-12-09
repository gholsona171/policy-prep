/* Glue between a course's stored progress and the live app's study rules (engine.js, a
   byte-for-byte copy of pwa/engine.js that the build checks). Nothing here decides anything the engine decides.
   Every function takes the course (data.js loadCourse) and works on that course's own store. */

import { buildSession, gate, leeches, policyStats, CONFIG } from './engine.js';
import { storeFor } from './store.js';
import { passMark, unlockedAll, repeatBlockOn } from './prefs.js';
import { mixChoices, bankChoice } from './choice-mix.js';

export { CONFIG };

/** The course's own progress record: { progress, passed, open }. */
export const stateOf = (course) => storeFor(course.spec).state;
const saveOf = (course) => storeFor(course.spec).save();

/** The course's word for one part: "policy" or "pillar". */
export const one = (course) => course.spec.unit[0];

/** The course's word for its parts: "policies" or "pillars" ("Pillars" with cap). */
export function many(course, cap = false) {
  const w = course.spec.unit[1];
  return cap ? w[0].toUpperCase() + w.slice(1) : w;
}

/** A counted number of parts: "1 pillar", "6 pillars". */
export const count = (course, n) => `${n} ${n === 1 ? one(course) : many(course)}`;

/** The store shape engine.js expects, with passed flags from the course's own record. */
export function engineView(course) {
  const state = stateOf(course);
  return {
    index: { policies: course.policies.map((p) => ({ ...p, passed: !!state.passed[p.id] })) },
    banks: course.banks,
    progress: state.progress,
  };
}

export const hasQuestions = (course, id) => (course.banks[id]?.questions?.length ?? 0) > 0;

/** First part not passed that has questions: the one in focus. */
export function focusId(course) {
  const state = stateOf(course);
  return course.policies.find((p) => !state.passed[p.id] && hasQuestions(course, p.id))?.id ?? null;
}

export const titleOf = (course, id) => course.policies.find((p) => p.id === id)?.title ?? id;

/** Series a policy belongs to, from its id. */
function seriesOf(id) {
  const head = id.split('-')[0];
  if (head === '22') return 'Training 22.xx';
  return `${head[0]}00s`;
}

/** Rows grouped for display, keeping exam order inside and between groups: by series on the
    Updated side, one group of every part for a book. */
export function groupParts(course, list) {
  if (!course.spec.grouped) return list.length ? [{ name: many(course, true), items: list }] : [];
  const groups = [];
  for (const p of list) {
    const name = seriesOf(p.id);
    let g = groups.find((x) => x.name === name);
    if (!g) { g = { name, items: [] }; groups.push(g); }
    g.items.push(p);
  }
  return groups;
}

/** Everything the screens show about one part. */
export function policyInfo(course, id, focus = focusId(course)) {
  const state = stateOf(course);
  const bank = course.banks[id];
  const items = course.items[id];
  // The personal pass mark goes into the gate exactly as pwa passes it (app.js:221).
  const g = gate(id, items, state.progress, bank, false, passMark(), repeatBlockOn());
  const passed = !!state.passed[id];
  const status = !hasQuestions(course, id) ? 'reading'
    : passed ? 'passed' : id === focus ? 'focus' : unlockedAll() ? 'open' : 'locked';
  return {
    id, title: titleOf(course, id), detail: course.policies.find((p) => p.id === id)?.detail ?? '',
    status, gate: g, passedRec: state.passed[id] ?? null,
    count: bank?.questions?.length ?? 0,
    stats: policyStats(id, items, bank, state.progress),
    leeches: leeches(items, state.progress),
  };
}

export function overview(course) {
  const state = stateOf(course);
  const focus = focusId(course);
  const infos = course.policies.map((p) => policyInfo(course, p.id, focus));
  const a = state.progress.answers;
  const right = a.filter((x) => x.correct).length;
  return {
    focus, infos,
    total: course.policies.length,
    passed: infos.filter((i) => i.status === 'passed').length,
    accuracy: a.length ? Math.round((right / a.length) * 100) : null,
    answered: a.length,
    sessions: state.progress.sessions.length,
    repeatMisses: infos.reduce((n, i) => n + i.leeches.length, 0),
  };
}

/* ------------------------------------------------------------- sessions */

/** Builds a session on the engine's rules. focus: a passed part to revise, or null for the
    one in focus; allowUnpassed (the personal "study any section" switch) lets focus be
    any part, as pwa start(id, true) does. */
export function startSession(course, focus = null, allowUnpassed = false) {
  const state = stateOf(course);
  const built = buildSession(engineView(course), Date.now(), focus, { allowUnpassed });
  if (!built.questions.length) return null;
  // Each sitting deals every question's choices in a new order (choice-mix.js).
  state.open = { ...built, questions: built.questions.map((q) => mixChoices(q)),
    i: 0, right: 0, answered: 0, choice: null, savedAt: Date.now() };
  saveOf(course);
  return state.open;
}

/** Records one answer on the open session. Returns true when it was correct. */
export function answer(course, n) {
  const state = stateOf(course);
  const S = state.open;
  if (!S || S.choice !== null) return null;
  const q = S.questions[S.i];
  const correct = n === q.answer;
  S.choice = n;
  S.answered++;
  if (correct) S.right++;
  state.progress.answers.push({
    at: Date.now(), policyId: q.policyId, itemId: q.itemId, questionId: q.id, choice: bankChoice(q, n), correct,
  });
  S.savedAt = Date.now();
  saveOf(course);
  return correct;
}

/** Moves on. Returns false when there is no next question (time to finish). */
export function advance(course) {
  const S = stateOf(course).open;
  if (S.i + 1 >= S.questions.length) return false;
  S.i++; S.choice = null; S.savedAt = Date.now();
  saveOf(course);
  return true;
}

/** Scores the part being gated on the questions actually answered, exactly as the
    live app's finish() does: review questions never lift the current part's score. */
export function finishSession(course) {
  const state = stateOf(course);
  const S = state.open;
  const done = S.questions.slice(0, S.i + (S.choice !== null ? 1 : 0));
  const current = done.filter((q) => q.policyId === S.currentId);
  const lastCorrect = (qid) => {
    const a = state.progress.answers;
    for (let n = a.length - 1; n >= 0; n--) if (a[n].questionId === qid) return a[n].correct;
    return false;
  };
  const right = current.filter((q) => lastCorrect(q.id)).length;
  const pct = current.length ? Math.round((right / current.length) * 100) : 0;

  state.open = null;
  state.progress.sessions.push({
    id: `s${Date.now()}`, at: Date.now(), currentId: S.currentId, currentCount: current.length,
    asked: S.answered, right, pct,
  });
  // The personal pass mark, as pwa finish() (app.js:1164); the pass keeps the score and
  // the mark it was cleared with (synced as pass_pct / pass_mark).
  const g = gate(S.currentId, course.items[S.currentId], state.progress, course.banks[S.currentId], false, passMark(), repeatBlockOn());
  const newlyPassed = g.passed && !state.passed[S.currentId];
  if (newlyPassed) state.passed[S.currentId] = { at: Date.now(), pct: g.bestPct, mark: g.mark };
  saveOf(course);
  return {
    policyId: S.currentId, pct, right, count: current.length,
    review: done.length - current.length,
    gate: g, newlyPassed, next: newlyPassed ? focusId(course) : null,
  };
}
