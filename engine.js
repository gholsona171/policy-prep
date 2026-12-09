/* Selection, scoring and the unlock gate. Same rules as the desktop server, rewritten
   for the browser so the phone app works with no server and no signal.

   Deliberately dependency free and deterministic: nothing here calls a model, so a
   session can never be steered by something decided in the moment. */

/* THESE ARE NOT SETTINGS AND MUST NOT BECOME SETTINGS AGAIN.
   They were briefly adjustable from the master profile. That was a mistake and was
   removed on 21 Aug 2026 at Anton's instruction. A dial that changes how a pass is
   earned is not a preference: moved by accident, it silently rewrites what "cleared"
   means, and every session already recorded under the old number keeps counting as
   though nothing changed. There is no way to notice that from inside the app.

   The size of a session is not here either, because it is not a number anyone picks.
   A session is the whole policy: see sessionSize(). */
export const CONFIG = {
  MIX_CURRENT: 0.8,          // share of a session spent on the policy in focus
  LEECH_THRESHOLD: 2,        // misses before an item is treated as a leech
  PASS_PCT: 90,
};

export function itemStats(progress, itemId) {
  const answers = progress.answers.filter((a) => a.itemId === itemId);
  if (!answers.length) return { seen: 0, wrong: 0, resolved: false, lastAt: 0, leech: false };
  const wrong = answers.filter((a) => !a.correct).length;
  const last = answers[answers.length - 1];
  return {
    seen: answers.length, wrong, resolved: last.correct, lastAt: last.at,
    leech: wrong >= CONFIG.LEECH_THRESHOLD && !last.correct,
  };
}

/** A question you have never been asked comes first, because clearing a policy
    now requires answering every question in it. After that: repeat misses,
    then anything still wrong, then whatever is stalest. */
function priority(s, questionSeen) {
  if (!questionSeen) return s.seen === 0 ? 0 : 1;
  if (s.leech) return 2;
  if (!s.resolved) return 3;
  return 4;
}

function shuffle(arr, seed) {
  const a = arr.slice();
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function rank(questions, progress, seed) {
  const asked = new Set(progress.answers.map((a) => a.questionId));
  return shuffle(questions, seed)
    .map((q) => ({ q, s: itemStats(progress, q.itemId), seen: asked.has(q.id) }))
    .sort((x, y) => priority(x.s, x.seen) - priority(y.s, y.seen) || x.s.lastAt - y.s.lastAt)
    .map((r) => r.q);
}

/* Review (Anton, 5 Dec 2026): the review questions that ride on top of a session go to
   what gave you trouble, not to what you ace. In his words: the stuff where I was failing
   or retested multiple times, or missed multiple times, or even missed, I should get those.

   1. Each passed policy gets a share of the review places by how hard it was:
        weight = 1 + shaky + (retests, while shaky > 0)
      retests = its sittings that did not reach the pass mark; shaky = its items you have
      missed at some point and have not since answered right SOLID times running. Retests
      count only while the policy still has a shaky item: once you have proven every miss
      there, a hard history no longer earns it extra places. A policy you have proven
      keeps the floor of 1, so it still turns up now and then but no longer crowds the
      rest out.
   2. Inside a policy, its questions in this order: wrong last time (missed most first),
      missed before and not yet solid, never asked, not yet solid, then proven (right SOLID
      times running); the stalest first among equals.
   Nothing here is a dial. */
const SOLID = 3;

function itemHistory(progress) {
  const item = new Map();   // itemId -> { seen, wrong, streak, lastAt, correct }
  for (const a of progress.answers.slice().sort((x, y) => x.at - y.at)) {
    const s = item.get(a.itemId) ?? { seen: 0, wrong: 0, streak: 0, lastAt: 0, correct: false };
    s.seen++;
    if (a.correct) s.streak++; else { s.wrong++; s.streak = 0; }
    s.lastAt = a.at;
    s.correct = a.correct;
    item.set(a.itemId, s);
  }
  return item;
}

function pickReview(store, passedIds, simple, want, seed) {
  if (!want || !passedIds.length) return [];
  const progress = store.progress;
  const hist = itemHistory(progress);
  const asked = new Set(progress.answers.map((a) => a.questionId));
  const retests = new Map();
  for (const x of progress.sessions ?? []) {
    if (x.pct < CONFIG.PASS_PCT) retests.set(x.currentId, (retests.get(x.currentId) ?? 0) + 1);
  }
  const tier = (q) => {
    const s = hist.get(q.itemId);
    if (s?.seen && !s.correct) return 0;                  // wrong last time
    if (s?.wrong && s.streak < SOLID) return 1;           // missed before, not yet solid
    if (!asked.has(q.id) || !s?.seen) return 2;           // never asked
    return s.streak < SOLID ? 3 : 4;                      // not yet solid, then proven
  };
  const pools = passedIds.map((id, n) => {
    const qs = shuffle(lens(store.banks[id], simple), seed + n)
      .map((q) => ({ q, t: tier(q), s: hist.get(q.itemId) }))
      .sort((x, y) => x.t - y.t || (y.s?.wrong ?? 0) - (x.s?.wrong ?? 0) || (x.s?.lastAt ?? 0) - (y.s?.lastAt ?? 0))
      .map((r) => r.q);
    const shaky = new Set(qs.filter((q) => { const s = hist.get(q.itemId); return s?.wrong && s.streak < SOLID; })
      .map((q) => q.itemId)).size;
    return { qs, w: 1 + shaky + (shaky ? (retests.get(id) ?? 0) : 0), take: 0 };
  }).filter((p) => p.qs.length);
  // Places by weight (largest remainder), never more than a policy has; any left over go
  // round again to the policies that still have questions.
  let left = Math.min(want, pools.reduce((n, p) => n + p.qs.length, 0));
  while (left > 0) {
    const open = pools.filter((p) => p.take < p.qs.length);
    const total = open.reduce((n, p) => n + p.w, 0);
    const share = open.map((p) => ({ p, x: (left * p.w) / total }));
    let given = 0;
    for (const r of share) {
      const k = Math.min(Math.floor(r.x), r.p.qs.length - r.p.take);
      r.p.take += k;
      given += k;
    }
    for (const r of share.sort((x, y) => (y.x % 1) - (x.x % 1) || y.p.w - x.p.w)) {
      if (given >= left) break;
      if (r.p.take < r.p.qs.length) { r.p.take++; given++; }
    }
    left -= given;
    if (!given) break;
  }
  return pools.flatMap((p) => p.qs.slice(0, p.take));
}

/* Simple mode, added 25 Aug 2026 at Anton's explicit instruction, and he chose
   it knowing it reverses the 20 Aug whole-bank rule FOR THIS MODE ONLY: with
   simple on, a session is the section's key questions and the section can be
   cleared on them. The key set is data (is_key, chosen at import: numbers and
   time limits first), never a number anyone dials. With simple off, nothing
   below behaves any differently than before.

   A bank with no key questions falls back to the whole bank rather than to an
   empty session, so old content can never brick the course. */
export function lens(bank, simple) {
  const qs = bank?.questions ?? [];
  if (!simple) return qs;
  const key = qs.filter((q) => q.key === true);
  return key.length ? key : qs;
}

/** A session is every question in the policy (the key ones, in simple mode),
    so finishing one covers the section. Derived from the bank at build time,
    never configured. */
export function sessionSize(bank, simple = false) {
  return lens(bank, simple).length;
}

/**
 * @param focusId  optional: revisit a policy you have ALREADY PASSED.
 *
 * Deliberately refuses to focus a policy that has not been passed. The sequence is the
 * point of the system: you work one policy until it is cleared, and you cannot skip
 * ahead to a later one because it looks easier or more interesting. Revision of
 * finished material is allowed; jumping the queue is not.
 */
export function buildSession(store, seed = Date.now(), focusId = null,
  { allowUnpassed = false, simple = false } = {}) {
  const policies = store.index.policies;
  const requested = focusId ? policies.find((p) => p.id === focusId) : null;
  // allowUnpassed is the personal "let me pick any section" switch. The sequence
  // is still the default, because working one policy until it is clear is the
  // point of the system; but somebody revising one specific area for a specific
  // reason should not have to grind through everything before it.
  // A policy with no questions yet is readable but cannot be tested, so it must
  // never become the one in focus: if it did, it would block everything behind
  // it forever and the course would simply stop.
  const testable = (p) => lens(store.banks[p.id], simple).length > 0;
  const current = (requested && (requested.passed || allowUnpassed) ? requested : null)
    ?? policies.find((p) => !p.passed && testable(p))
    ?? policies.filter(testable).slice(-1)[0];
  if (!current) return { questions: [], currentId: null, currentCount: 0 };

  const passedIds = policies.filter((p) => p.passed && p.id !== current.id).map((p) => p.id);
  const currentPool = rank(lens(store.banks[current.id], simple), store.progress, seed);

  /* The whole current policy, then review on top in the same 80/20 proportion as
     before. Review rides on top rather than eating into the section, because taking
     its place would mean a session no longer covers the policy and the whole point
     of one sitting per section would be lost. */
  const cur = currentPool;
  const wantReview = passedIds.length
    ? Math.round((cur.length * (1 - CONFIG.MIX_CURRENT)) / CONFIG.MIX_CURRENT) : 0;
  const review = pickReview(store, passedIds, simple, wantReview, seed + 1);

  return {
    questions: shuffle(cur.concat(review), seed + 2),
    currentId: current.id,
    currentCount: cur.length,
  };
}

export function coverage(items, bank) {
  const covered = new Set((bank?.questions ?? []).map((q) => q.itemId));
  const list = items?.items ?? [];
  const hit = list.filter((i) => covered.has(i.id)).length;
  return { total: list.length, covered: hit, complete: list.length > 0 && hit === list.length };
}

export function leeches(items, progress) {
  return (items?.items ?? [])
    .map((i) => ({ item: i, s: itemStats(progress, i.id) }))
    .filter((r) => r.s.leech)
    .map((r) => ({ id: r.item.id, label: r.item.label, wrong: r.s.wrong }));
}

/**
 * How many questions from a policy a session must contain before its score counts:
 * all of them.
 *
 * This used to be a sample, thirty by default and adjustable. Both are gone. A score
 * on thirty of fifty seven questions says nothing about the twenty seven never asked,
 * and a sample size anyone can lower is a pass mark anyone can lower. Since a session
 * is now the whole policy, clearing one is a single honest sitting.
 */
export function requiredForGate(bank, simple = false) {
  return Math.max(1, sessionSize(bank, simple));
}

/** How many of a policy's questions have been answered at least once. */
export function questionCoverage(policyId, progress, bank, simple = false) {
  const all = lens(bank, simple);
  const seen = new Set(progress.answers.filter((a) => a.policyId === policyId).map((a) => a.questionId));
  const done = all.filter((q) => seen.has(q.id)).length;
  return { total: all.length, done, complete: all.length > 0 && done === all.length };
}

/** Three conditions, and the first one is not negotiable.
 *
 * The whole section has to be answered. Not a qualifying sample of it, all of
 * it: a score on thirty of fifty seven questions says nothing about the
 * twenty seven that were never asked, and those are exactly where an exam finds
 * you out. On top of that the best qualifying session must clear the pass mark,
 * and nothing may still be wrong after repeated misses, because a percentage
 * alone can be cleared while carrying a handful of facts you reliably get wrong.
 */
/* passPct: the pass mark for THIS user. Defaults to the department-standard 90.
   Made per-user on 26 Aug 2026 at Anton's instruction - a personal dial, never a
   master setting, so it can only ever move the bar for the person holding the
   phone. Coverage (rule 1) stays hard-coded.
   leechRule: rule 3, on unless this person switched it off in their own Settings
   (Anton, 9 Dec 2026: "people can turn off the repeat miss blocker", each person for
   themselves). Off, repeat misses are still listed but no longer hold a policy back. */
export function gate(policyId, items, progress, bank, simple = false, passPct = CONFIG.PASS_PCT, leechRule = true) {
  const need = requiredForGate(bank, simple);
  const best = progress.sessions
    .filter((s) => s.currentId === policyId && s.currentCount >= need)
    .reduce((b, s) => (!b || s.pct > b.pct ? s : b), null);

  const outstanding = leeches(items, progress);
  const cov = questionCoverage(policyId, progress, bank, simple);
  const mark = Math.min(100, Math.max(50, Number(passPct) || CONFIG.PASS_PCT));
  const scoreOk = !!best && best.pct >= mark;
  const blocking = leechRule ? outstanding.length : 0;

  return {
    passed: cov.complete && scoreOk && blocking === 0,
    mark,
    // The one case rule 3 is the ONLY thing in the way: coverage done, score
    // made, and repeat misses still standing. The app pops a plain explanation
    // then, because "why can I not move on" must never be a mystery.
    blockedOnlyByLeeches: cov.complete && scoreOk && blocking > 0,
    bestPct: best ? best.pct : null,
    scoreOk,
    need,
    coverage: cov,
    leeches: outstanding,
    reason: !cov.complete
      ? `${cov.total - cov.done} of ${cov.total} questions in this policy still unanswered.`
      : !best
      ? `No complete sitting yet. A qualifying session is all ${need} questions in one go.`
      : !scoreOk ? `Best qualifying session is ${best.pct}%, needs ${mark}%.`
      : blocking ? `${blocking} item(s) still wrong after ${CONFIG.LEECH_THRESHOLD}+ misses.`
      : 'Passed.',
  };
}

/** Everything the home screen and the stats screen want to show about one policy. */
export function policyStats(policyId, items, bank, progress) {
  const answers = progress.answers.filter((a) => a.policyId === policyId);
  const sessions = progress.sessions.filter((s) => s.currentId === policyId);
  const right = answers.filter((a) => a.correct).length;
  const list = items?.items ?? [];

  const seen = new Set(answers.map((a) => a.itemId));
  const mastered = list.filter((i) => {
    const s = itemStats(progress, i.id);
    return s.seen > 0 && s.resolved;
  }).length;

  return {
    answered: answers.length,
    right,
    accuracy: answers.length ? Math.round((right / answers.length) * 100) : null,
    sessions: sessions.length,
    lastPct: sessions.length ? sessions[sessions.length - 1].pct : null,
    itemsTotal: list.length,
    itemsSeen: list.filter((i) => seen.has(i.id)).length,
    itemsMastered: mastered,
  };
}
