/* Progress of one course on this phone: the working copy. Every answer is recorded here
   first, so a sitting with no signal behaves exactly like one on wifi; sync.js pushes it
   to the course tables and takes the server's version back.

   Each course has its own key (NS + "progress-<course>"), and the running mock exam has
   its own (NS + "mock-<course>"). NS comes from config.js, so the test copy, the new app
   and the archive side ("policy-prep-v1") never see or damage each other's records.
   A record written for another account is never read back as this one's.
   Every read and write is wrapped: a private window or a full disk degrades to
   "not saved" instead of a broken app. */

import { NS } from './config.js';
import { currentUserId } from './supa.js';

const fresh = (uid = null) => ({
  v: 1, uid,
  progress: { answers: [], sessions: [] },   // answers and sessions carry synced: true once on the server
  passed: {},                                // id -> { at, pct, mark }
  open: null,                                // a test started and not finished
  drill: null,                               // the running "My misses" test (misses.js)
  epoch: null,                               // the server's progress epoch this copy matches
  mocks: [],                                 // finished mock exams: { id, at, asked, right, pct, ..., synced }
});

export const progressKey = (spec) => `${NS}progress-${spec.id}`;
export const mockKey = (spec) => `${NS}mock-${spec.id}`;

function read(key) {
  const uid = currentUserId();
  try {
    const raw = JSON.parse(localStorage.getItem(key) || 'null');
    if (!raw || raw.v !== 1 || raw.uid !== uid) return fresh(uid);
    return {
      ...fresh(uid), ...raw,
      progress: { answers: raw.progress?.answers ?? [], sessions: raw.progress?.sessions ?? [] },
      passed: raw.passed ?? {},
      mocks: raw.mocks ?? [],
    };
  } catch { return fresh(uid); }
}

const stores = new Map();

/** The store of one course: { state, save(), saved(), resetAll(), mockHistory() }. One per course. */
export function storeFor(spec) {
  const key = progressKey(spec);
  if (stores.has(key) && stores.get(key).state.uid === currentUserId()) return stores.get(key);
  const state = read(key);
  let saveOk = true;
  const store = {
    key,
    mockKey: mockKey(spec),
    state,
    save() {
      try { localStorage.setItem(key, JSON.stringify(state)); saveOk = true; } catch { saveOk = false; }
      return saveOk;
    },
    saved: () => saveOk,
    /** Local half of a course reset (sync.js resetCourse runs the server half first). */
    resetAll() {
      Object.assign(state, fresh(currentUserId()));
      try { localStorage.removeItem(mockKey(spec)); } catch { /* nothing to clear */ }
      store.save();
    },
    /** Finished mock exams, oldest first. */
    mockHistory: () => state.mocks.slice().sort((a, b) => a.at - b.at),
    /** Records a finished mock exam (never touches study progress). */
    addMock(r) {
      if (!state.mocks.some((m) => m.id === r.id)) state.mocks.push(r);
      store.save();
    },
  };
  stores.set(key, store);
  return store;
}
