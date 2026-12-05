/* Sync is one-way for content and two-way for progress, per course (modelled on
   pwa/sync.js; read that file for the history behind each rule).

   Content: the server is the only writer; a course is pulled again only when its
            courses.content_rev moves (data.js refreshContent).
   Progress: answers, finished tests and passes are recorded on the phone first, pushed
             to course_answers / course_sessions / course_policy_state, and the server's
             version is then pulled back as the truth. Pulls are DELTA with two safety
             devices from sync_state_course(p_course): the EPOCH (moved by
             reset_course_progress, so a wiped course never keeps ghost answers) and the
             COUNTS (local totals must equal the server's after the delta, or one full
             pull heals the copy). Mock exams go to course_mock_results and never touch
             study progress. */

import { db, dbAll, rpc, currentUserId, signedIn } from './supa.js';
import { COURSES, courseRevs, refreshContent } from './data.js';
import { storeFor, mockKey } from './store.js';

const eq = (v) => `eq.${encodeURIComponent(v)}`;
const iso = (ms) => new Date(ms).toISOString();

async function pushProgress(spec, state) {
  const uid = currentUserId();
  if (!uid) return;
  const course = spec.id;

  const pendingA = state.progress.answers.filter((a) => !a.synced);
  if (pendingA.length) {
    await db('course_answers', {
      method: 'POST',
      prefer: 'return=minimal',
      body: pendingA.map((a) => ({
        user_id: uid, course, policy_id: a.policyId, item_id: a.itemId,
        question_id: a.questionId, choice: a.choice, correct: a.correct, at: iso(a.at),
        via_misses: a.viaMisses === true,   // given in the My misses test (misses.js, migration 038)
      })),
    });
    pendingA.forEach((a) => { a.synced = true; });
  }

  const pendingS = state.progress.sessions.filter((s) => !s.synced);
  if (pendingS.length) {
    await db('course_sessions', {
      method: 'POST',
      prefer: 'return=minimal,resolution=merge-duplicates',
      body: pendingS.map((s) => ({
        user_id: uid, course, id: s.id, policy_id: s.currentId,
        current_count: s.currentCount, asked: s.asked, correct: s.right, pct: s.pct, at: iso(s.at),
      })),
    });
    pendingS.forEach((s) => { s.synced = true; });
  }

  // Only passes this phone earned and has not sent yet. Re-sending every pass on every
  // sync (as pwa/sync.js does) would bring back passes that a reset on another device
  // removed, before the pull below could drop them.
  const passed = Object.entries(state.passed).filter(([, p]) => !p.synced);
  if (passed.length) {
    await db('course_policy_state', {
      method: 'POST',
      prefer: 'return=minimal,resolution=merge-duplicates',
      body: passed.map(([id, p]) => ({
        user_id: uid, course, policy_id: id, passed: true,
        passed_at: iso(p.at ?? Date.now()), pass_pct: p.pct ?? null, pass_mark: p.mark ?? null,
      })),
    });
    passed.forEach(([, p]) => { p.synced = true; });
  }
}

const mapAnswers = (rows) => rows.map((a) => ({
  at: Date.parse(a.at), policyId: a.policy_id, itemId: a.item_id,
  questionId: a.question_id, choice: a.choice, correct: a.correct, viaMisses: a.via_misses === true, synced: true,
}));
const mapSessions = (rows) => rows.map((s) => ({
  id: s.id, at: Date.parse(s.at), currentId: s.policy_id,
  currentCount: s.current_count, asked: s.asked, right: s.correct, pct: s.pct, synced: true,
}));
const A_COLS = 'policy_id,item_id,question_id,choice,correct,at,via_misses';
const S_COLS = 'id,policy_id,current_count,asked,correct,pct,at';

async function fullProgressPull(spec, state) {
  const c = eq(spec.id);
  const answers = await dbAll(`course_answers?select=${A_COLS}&course=${c}&order=at,id`);
  const sessions = await dbAll(`course_sessions?select=${S_COLS}&course=${c}&order=at,id`);
  if (!Array.isArray(answers) || !Array.isArray(sessions)) return false;
  state.progress.answers = mapAnswers(answers);
  state.progress.sessions = mapSessions(sessions);
  return true;
}

async function pullProgress(spec, state) {
  const c = eq(spec.id);
  let server = null;
  try { server = await rpc('sync_state_course', { p_course: spec.id }); } catch { /* fall through to a full pull */ }

  const epochMoved = server && server.epoch !== (state.epoch ?? 0);
  let pulled = false;
  if (!server || epochMoved || !state.progress.answers.length) {
    pulled = await fullProgressPull(spec, state);
  } else {
    // Delta: only rows newer than the newest thing this phone has. The phone's own
    // pushes come back too; the keys below keep them from doubling.
    const newest = Math.max(0, ...state.progress.answers.map((a) => a.at), ...state.progress.sessions.map((x) => x.at));
    const since = encodeURIComponent(iso(newest));
    const answers = await dbAll(`course_answers?select=${A_COLS}&course=${c}&at=gt.${since}&order=at,id`);
    const sessions = await dbAll(`course_sessions?select=${S_COLS}&course=${c}&at=gt.${since}&order=at,id`);
    if (Array.isArray(answers) && Array.isArray(sessions)) {
      const haveA = new Set(state.progress.answers.map((a) => `${a.questionId}|${a.at}`));
      for (const a of mapAnswers(answers)) if (!haveA.has(`${a.questionId}|${a.at}`)) state.progress.answers.push(a);
      const haveS = new Set(state.progress.sessions.map((x) => x.id));
      for (const x of mapSessions(sessions)) if (!haveS.has(x.id)) state.progress.sessions.push(x);
      pulled = true;
    }
  }

  // The tripwire: local totals that disagree with the server's mean something was
  // missed somewhere, and the cure is one full pull, right now.
  if (server && pulled) {
    const okA = state.progress.answers.filter((a) => a.synced).length === Number(server.answers);
    const okS = state.progress.sessions.filter((x) => x.synced).length === Number(server.sessions);
    if (!okA || !okS) await fullProgressPull(spec, state);
    state.epoch = server.epoch;
  }

  // Both directions: a pass the server no longer has (a reset elsewhere) is dropped here.
  const rows = await dbAll(`course_policy_state?select=policy_id,passed,passed_at,pass_pct,pass_mark&course=${c}&order=policy_id`);
  if (Array.isArray(rows)) {
    state.passed = Object.fromEntries(rows.filter((s) => s.passed).map((s) => [s.policy_id, {
      at: Date.parse(s.passed_at) || Date.now(), pct: s.pass_pct ?? null, mark: s.pass_mark ?? null, synced: true,
    }]));
  }
}

/** Finished mock exams: push what is new here, then take the server's list plus anything
    still waiting to go up. */
async function syncMocks(spec, state) {
  const uid = currentUserId();
  const pending = state.mocks.filter((m) => !m.synced);
  if (pending.length) {
    await db('course_mock_results', {
      method: 'POST',
      prefer: 'return=minimal,resolution=merge-duplicates',
      body: pending.map((m) => ({
        user_id: uid, course: spec.id, id: m.id, at: iso(m.at), asked: m.asked, right_count: m.right, pct: m.pct,
        detail: { blank: m.blank, usedMs: m.usedMs, timeUp: m.timeUp, per: m.per ?? {} },
      })),
    });
    pending.forEach((m) => { m.synced = true; });
  }
  const rows = await dbAll(`course_mock_results?select=id,at,asked,right_count,pct,detail&course=${eq(spec.id)}&order=at,id`);
  if (!Array.isArray(rows)) return;
  const server = rows.map((r) => ({
    id: r.id, at: Date.parse(r.at), asked: r.asked, right: r.right_count, pct: r.pct,
    blank: r.detail?.blank ?? 0, usedMs: r.detail?.usedMs ?? 0, timeUp: !!r.detail?.timeUp,
    per: r.detail?.per ?? {}, synced: true,
  }));
  state.mocks = [...server, ...state.mocks.filter((m) => !m.synced)];
}

/* Every course sync runs one after another, never two at once: two pushes of the same
   pending answers would store them twice (course_answers has no natural key). */
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

/** One course: send what is queued, then take the server's version. */
export const syncCourse = (spec) => serial(() => syncCourseNow(spec));

async function syncCourseNow(spec) {
  const store = storeFor(spec);
  const st = store.state;
  await pushProgress(spec, st);
  store.save();
  await pullProgress(spec, st);
  await syncMocks(spec, st);
  store.save();
}

let running = null;
export const status = { text: '', at: 0 };

/** Every course this account can see: content when its rev moved, then progress.
    One at a time; a call while one runs waits for that one. Returns the ids of the
    courses whose content changed. */
export function syncAll() {
  if (running) return running;
  running = (async () => {
    if (!signedIn()) return [];
    const changed = [];
    try {
      const revs = await courseRevs();
      for (const spec of Object.values(COURSES)) {
        if (!(spec.id in revs)) continue;
        if (await refreshContent(spec, revs[spec.id]).catch(() => false)) changed.push(spec.id);
        await syncCourse(spec);
      }
      status.text = 'Up to date.';
    } catch (e) {
      status.text = navigator.onLine ? `Sync problem: ${e.message}` : 'Offline. Your answers are saved here and sync later.';
    }
    status.at = Date.now();
    return changed;
  })().finally(() => { running = null; });
  return running;
}

/** Pushes one course in the background (after a finished test or mock exam). */
export function kick(spec) {
  if (!signedIn() || !navigator.onLine) return;
  syncCourse(spec).catch(() => { /* the next open or sync retries */ });
}

/** Starts one course over: the server first (it must succeed), then this phone. The
    epoch marker is dropped so the next sync full-pulls the now empty truth. */
export const resetCourse = (spec) => serial(async () => {
  await rpc('reset_course_progress', { p_course: spec.id });
  storeFor(spec).resetAll();
  try { localStorage.removeItem(mockKey(spec)); } catch { /* nothing to clear */ }
});
