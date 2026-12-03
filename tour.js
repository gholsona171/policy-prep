/* The welcome tour: a walk over the REAL screens, one lit element at a time, with a
   bubble that says what it is (approved design: docs/mockups/tour-demo.html; the
   steps and the sample screens are in tour-steps.js).

   Shown once per ACCOUNT. public.app_user_state holds tour_version and tour_done_at
   for each user (RLS: own row only). The tour shows when the stored version is below
   TOUR_VERSION. Finishing, skipping, the x, Escape or the phone's back gesture all
   count as done: the row is upserted and the answer is also kept on this phone under
   NS, so it never flashes up offline. If the server cannot be asked, the tour is not
   shown that session (better to miss once than to nag). A write that fails is retried
   on the next open.

   The tour never changes a study record: a test, its results and the mock exam are
   sample screens it draws itself, nothing is answered or saved; settings are explained,
   not flipped. Narration the person plays is stopped when the listening steps end, and
   what the tour may have moved (speed, the saved listening place, the read-first list)
   is put back when it ends. Every way out lands on the Updated Study screen with no
   layer left behind.

   How it works: the dim is the huge shadow of a ring drawn over the lit element; four
   blockers around the ring (and a fifth over it on Next steps) stop every other tap,
   so a tap on the lit element reaches the real app (real navigation through the router).
   A window capture listener double-checks every click and runs the tour's own steps.
   The ring and the bubble follow the element every frame, so a screen redrawn by a sync
   never leaves them behind. */

import { NS } from './config.js';
import { db, rpc, currentUserId, signedIn } from './supa.js';
import { COURSES, loadCourse, courseMeta } from './data.js';
import { titleOf } from './model.js';
import { prefs, setPref } from './prefs.js';
import { stopNarration } from './audio.js';
import { esc } from './view.js';
import { build, sampleQuiz, sampleResult, sampleMock, revealAnswer, FALLBACK_Q } from './tour-steps.js';

export const TOUR_VERSION = 1;

/* ------------------------------------------------------------- the once-per-account marker */

const doneKey = (uid) => `${NS}tour-${uid}`;
const pendingKey = (uid) => `${NS}tour-pending-${uid}`;
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* not kept */ } };

/** true: show it; false: already done; null: could not ask the server (do not show). */
export async function tourNeeded(uid) {
  if ((Number(lsGet(doneKey(uid))) || 0) >= TOUR_VERSION) return false;
  let rows;
  try { rows = await db(`app_user_state?select=tour_version&user_id=eq.${encodeURIComponent(uid)}`); } catch { return null; }
  if (!Array.isArray(rows)) return null;
  if ((Number(rows[0]?.tour_version) || 0) >= TOUR_VERSION) { lsSet(doneKey(uid), String(TOUR_VERSION)); return false; }
  return true;
}

/** Records the tour as done: on this phone at once, on the server when it answers. */
export async function markTourDone(uid) {
  if (!uid) return false;
  lsSet(doneKey(uid), String(TOUR_VERSION));
  lsSet(pendingKey(uid), '1');
  const now = new Date().toISOString();
  try {
    await db('app_user_state?on_conflict=user_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { user_id: uid, tour_version: TOUR_VERSION, tour_done_at: now, updated_at: now },
    });
    lsSet(pendingKey(uid), null);
    return true;
  } catch { return false; }   // kept as pending: sent on the next open
}

let checked = false;   // asked once per app open

/** Called by app.js each time Home has drawn: starts the tour if this account has
    not had it. Asks the server at most once per app open. */
export async function maybeStartTour(go) {
  if (checked || run || !signedIn()) return;
  if (!document.querySelector('[data-tour="home-updated"]')) return;   // Home not drawn (yet)
  checked = true;
  const uid = currentUserId();
  if (!uid) return;
  if (lsGet(pendingKey(uid))) { markTourDone(uid); return; }
  const need = await tourNeeded(uid);
  if (need !== true || run) return;
  if (!/^#?\/?$/.test(location.hash)) return;   // moved on while asking: next open
  startTour(go, { first: true });
}

/* ------------------------------------------------------------- what this person has */

const goodQ = (q) => q && Array.isArray(q.choices) && q.choices.length >= 2
  && Number.isInteger(q.answer) && q.choices[q.answer] != null && q.stem;

/** Facts the steps depend on that do not move with a sync: how many policies there are
    and what Book 1 holds for this account. What the Study screen shows (an Up next, a
    paused test, all clear) is read from the screen when the step comes. */
export async function tourContext() {
  const ctx = { total: 0, bookOpen: false, bookPdf: false, bookChapters: false, returning: false };
  // Used the original app before (034 had_old_app): greeted as a free update, else as a welcome.
  try { ctx.returning = (await rpc('had_old_app')) === true; } catch { /* worded as a welcome */ }
  try { ctx.total = (await loadCourse(COURSES.updated)).policies.length; } catch { /* worded without a number */ }
  try {
    const meta = await courseMeta(COURSES.book1);
    ctx.bookOpen = true;
    ctx.bookPdf = !!meta.full_pdf?.path;
    ctx.bookChapters = Array.isArray(meta.chapters) && meta.chapters.some((x) => x && x.id && x.path);
  } catch { /* Book 1 is not open to this account */ }
  return ctx;
}

/** The sample questions: one from the policy open on screen (#/read/<id>), and one from
    another policy for the mock exam. Real wording, never answered for real. */
async function sampleQuestions() {
  const id = decodeURIComponent((location.hash.match(/^#\/read\/(.+)$/) ?? [])[1] ?? '');
  try {
    const c = await loadCourse(COURSES.updated);
    const all = c.policies.flatMap((p) => c.banks[p.id]?.questions ?? []).filter(goodQ);
    const quiz = all.find((q) => q.policyId === id) ?? all[0] ?? FALLBACK_Q;
    return { title: titleOf(c, quiz.policyId ?? id), quiz, mock: all.find((q) => q.policyId !== quiz.policyId) ?? quiz };
  } catch {
    return { title: 'Sample policy', quiz: FALLBACK_Q, mock: FALLBACK_Q };
  }
}

/* ------------------------------------------------------------- the running tour */

let run = null;
export const tourRunning = () => !!run;

const READ_KEY = `${NS}read`;
const KEEP = ['audioSpeed', 'audioPos', 'bookPlace'];

function snapshot() {
  const p = prefs();
  const a = document.getElementById('policyaudio');
  return { prefs: Object.fromEntries(KEEP.map((k) => [k, p[k]])), read: lsGet(READ_KEY), rate: a ? a.playbackRate : 1 };
}
function restore(s) {
  for (const k of KEEP) setPref(k, s.prefs[k]);   // undefined drops out of the JSON again
  lsSet(READ_KEY, s.read);
  const a = document.getElementById('policyaudio');
  if (a) a.defaultPlaybackRate = a.playbackRate = s.rate;
}

const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

function safeAreas() {
  const p = el('<div style="position:fixed;visibility:hidden;pointer-events:none;padding:var(--sat) var(--sar) var(--sab) var(--sal)"></div>');
  document.body.append(p);
  const cs = getComputedStyle(p);
  const s = { t: parseFloat(cs.paddingTop) || 0, b: parseFloat(cs.paddingBottom) || 0 };
  p.remove();
  return s;
}

/** Starts (or replays) the tour. `first`: the once-per-account showing. */
export async function startTour(go, { first = false } = {}) {
  if (run) return;
  const uid = currentUserId();
  const r = run = {
    go, uid, first, i: -1, steps: [], skipped: new Set(), shown: new Set(), misses: 0, snap: snapshot(), expectNav: true,
    audioTouched: false, busy: true, sample: null, frame: 0, last: '', step: null,
  };
  r.ui = el(`<div class="tour" aria-live="polite">
      <div class="tour-dim"></div><div class="tour-ring" hidden></div>
      <div class="tour-block" data-b="t"></div><div class="tour-block" data-b="b"></div>
      <div class="tour-block" data-b="l"></div><div class="tour-block" data-b="r"></div>
      <div class="tour-block" data-b="c"></div>
      <div class="tour-tip" role="dialog" aria-label="Tour" hidden></div></div>`);
  document.body.append(r.ui);
  r.onClick = (e) => onClick(r, e);
  r.onHash = () => { if (run === r && !r.expectNav) exitTour('back'); };
  r.onKey = (e) => { if (run === r && e.key === 'Escape') exitTour('skip'); };
  window.addEventListener('click', r.onClick, true);
  window.addEventListener('hashchange', r.onHash);
  window.addEventListener('keydown', r.onKey);

  const ctx = await tourContext();
  if (run !== r) return;
  r.ctx = ctx;
  r.steps = build(ctx);
  r.counted = r.steps.filter((s) => !s.onlyIfMissing);
  r.api = {
    openSample: (kind) => openSample(r, kind),
    closeSample: () => closeSample(r),
    reveal: () => { if (r.sample) revealAnswer(r.sample); },
  };
  if (!/^#?\/?$/.test(location.hash)) go('#/');
  await waitFor(r, () => document.querySelectorAll('[data-tour="home-updated"]'), 9000);
  if (run !== r) return;
  r.expectNav = false;
  welcome(r);
  loop(r);
}

function welcome(r) {
  const w = el(`<div class="tour-welcome" role="dialog" aria-modal="true" aria-labelledby="tourwt">
      <button class="tour-x" data-act="skip" aria-label="Close the tour">×</button>
      <span class="tour-badge">${!r.first ? 'The tour' : r.ctx?.returning ? 'Free update' : 'Welcome'}</span>
      <h2 id="tourwt">${!r.first ? 'Every button and tab' : r.ctx?.returning ? 'Policy Prep just got bigger' : 'Welcome to Policy Prep'}</h2>
      <p>${!r.first ? '' : r.ctx?.returning ? 'Same sign-in, same progress, nothing to pay. '
        : 'Every current directive, written the way the exam asks, plus the Task Force report. '}We'll walk you through every button and
        tab, about 3 minutes. You tap, we guide. Leave any time with Skip tour.</p>
      <button class="btn big wide" data-act="go">Show me around</button>
      <button class="tour-skip" data-act="skip">Skip, I'll explore</button></div>`);
  r.welcome = w;
  r.ui.append(w);
  w.querySelector('[data-act="go"]').focus({ preventScroll: true });
}

/** Every click while the tour runs: the tour's own buttons, the lit element, or nothing. */
function onClick(r, e) {
  if (run !== r) return;
  const act = e.target.closest?.('[data-act]');
  if (act && r.ui.contains(act)) {
    e.preventDefault();
    const a = act.dataset.act;
    if (a === 'skip') exitTour('skip');
    else if (a === 'go') { r.welcome?.remove(); r.welcome = null; show(r, 0); }
    else if (a === 'next' && !r.busy) next(r);
    return;
  }
  if (r.ui.contains(e.target)) return;
  const st = r.step;
  const hit = !r.busy && st?.tap && resolve(r, st).some((x) => x.contains(e.target));
  if (!hit) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  r.busy = true;
  if (st.tap === 'self') {
    e.preventDefault(); e.stopImmediatePropagation();
    st.onTap?.(r.api);
    setTimeout(() => show(r, r.i + 1), 450);
    return;
  }
  if (st.id === 'p-play') r.audioTouched = true;
  if (st.tap === 'nav') r.expectNav = true;
  setTimeout(() => show(r, r.i + 1), st.tap === 'nav' ? 0 : 600);   // the app's own handler runs first
}

function next(r) {
  const st = r.step;
  r.busy = true;
  if (st?.last) { exitTour('done'); return; }
  st?.onNext?.(r.api);
  show(r, r.i + 1);
}

/** The visible elements of a step (in the sample screen while one is open). */
function resolve(r, st) {
  if (!st?.el) return [];
  const root = r.sample ?? document;
  let list = [...root.querySelectorAll(`[data-tour="${st.el}"]`)];
  if (st.sub) list = list.map((x) => x.querySelector(st.sub)).filter(Boolean).slice(0, 1);
  return list.filter((x) => !x.hidden && x.getClientRects().length && !r.ui.contains(x));
}

function waitFor(r, find, ms) {
  return new Promise((done) => {
    const until = Date.now() + ms;
    const poll = () => {
      if (run !== r) return done([]);
      const found = [...find()];
      if (found.length || Date.now() > until) return done(found);
      setTimeout(poll, 100);
    };
    poll();
  });
}

async function show(r, i) {
  if (run !== r) return;
  if (i >= r.steps.length) { exitTour('done'); return; }
  const st = r.steps[i];
  r.i = i; r.busy = true; r.step = null; r.last = '';
  paint(r, null);
  if ((st.onlyIfMissing && !r.skipped.has(st.onlyIfMissing)) || (st.onlyIfShown && !r.shown.has(st.onlyIfShown))) {
    show(r, i + 1);
    return;
  }
  if (st.stopAudio && r.audioTouched) { stopNarration(); r.audioTouched = false; }
  if (st.el) {
    const found = await waitFor(r, () => resolve(r, st), st.wait ?? 2500);
    if (run !== r) return;
    if (!found.length) {
      r.skipped.add(st.id);
      // Several in a row missing: this screen is not what the tour expects (it failed to
      // load, say). End cleanly rather than leave the person waiting behind the dim.
      if (++r.misses >= 4) { exitTour('done'); return; }
      show(r, i + 1);
      return;
    }
  }
  r.misses = 0;
  r.shown.add(st.id);
  if (st.id === 'p-start' || st.id === 'p-sample') r.questions = await sampleQuestions();
  if (run !== r) return;
  const title = typeof st.title === 'function' ? st.title() : st.title;
  const text = typeof st.text === 'function' ? st.text() : st.text;
  r.expectNav = false;
  r.step = st;
  // "N of M": M leaves out the steps already found not to apply to this person, so the
  // last step always reads M of M.
  const live = r.counted.filter((s) => !r.skipped.has(s.id) && !(s.onlyIfShown && r.skipped.has(s.onlyIfShown)));
  const total = live.length;
  const n = st.last ? total : Math.min(total, live.filter((s) => r.steps.indexOf(s) <= i).length);
  const tip = r.ui.querySelector('.tour-tip');
  tip.innerHTML = `<button class="tour-x" data-act="skip" aria-label="Skip the tour">×</button>
    ${st.where ? `<div class="where">${esc(st.where)}</div>` : ''}<h4>${esc(title)}</h4><p>${esc(text)}</p>
    <div class="tour-prog"><i style="width:${Math.round((n / total) * 100)}%"></i></div>
    <div class="foot"><button class="tour-skip" data-act="skip">Skip tour</button><span class="count">${n} of ${total}</span>
    ${st.tap ? '<span class="go">Tap the glowing one</span>'
      : `<button class="tour-next" data-act="next">${st.last ? 'Start studying' : 'Next'}</button>`}</div>`;
  tip.hidden = false;
  tip.dataset.step = st.id;
  tip.dataset.el = st.el ?? '';
  if (st.el) bringIntoView(r, st, tip.offsetHeight);
  r.last = '';
  place(r);
  r.busy = false;
  tip.querySelector('.tour-next')?.focus({ preventScroll: true });
}

/** Union of the step's elements, in viewport pixels. */
function rectOf(list) {
  if (!list.length) return null;
  const rs = list.map((x) => x.getBoundingClientRect());
  const top = Math.min(...rs.map((q) => q.top)); const left = Math.min(...rs.map((q) => q.left));
  const bottom = Math.max(...rs.map((q) => q.bottom)); const right = Math.max(...rs.map((q) => q.right));
  return { top, left, bottom, right, height: bottom - top, width: right - left };
}

const GAP = 12;
const PAD = 6;

/** Scrolls so the lit element and the bubble fit together: the element (or, when it is
    taller than the room left, its top part) above, the bubble below. Fixed things (the
    tab bar) do not move; the bubble then goes above them. */
function bringIntoView(r, st, bh) {
  const list = resolve(r, st);
  const box = rectOf(list);
  if (!box || list[0].closest('nav.tabs')) return;
  const s = safeAreas();
  const top = s.t + GAP; const room = window.innerHeight - s.b - GAP - top;
  const hh = Math.max(60, Math.min(box.height + 2 * PAD, room - bh - GAP));
  const want = top + Math.max(0, (room - hh - GAP - bh) / 2) + PAD;
  const dy = box.top - want;
  if (Math.abs(dy) < 2) return;
  if (r.sample && r.sample.contains(list[0])) r.sample.scrollTop += dy;
  else window.scrollBy(0, dy);
}

/** Places the ring, the blockers and the bubble; the bubble never covers the ring. */
function place(r) {
  const st = r.step;
  const tip = r.ui.querySelector('.tour-tip');
  const s = safeAreas();
  const vh = window.innerHeight; const vw = document.documentElement.clientWidth;
  const top = s.t + GAP; const bottom = vh - s.b - GAP;
  const bh = tip.offsetHeight;
  const box = st ? rectOf(resolve(r, st)) : null;
  if (!box) {
    paint(r, null);
    tip.style.top = `${Math.max(top, bottom - bh - 70)}px`;
    return;
  }
  let h = { top: Math.max(0, box.top - PAD), bottom: Math.min(vh, box.bottom + PAD),
    left: Math.max(0, box.left - PAD), right: Math.min(vw, box.right + PAD) };
  // Too tall for the bubble to fit on either side: light the part that fits.
  const below = bottom - h.bottom; const above = h.top - top;
  let y;
  if (below >= bh + GAP) y = h.bottom + GAP;
  else if (above >= bh + GAP) y = h.top - GAP - bh;
  else if (h.top + PAD + 60 <= bottom - bh - GAP || above < below) {
    h.bottom = Math.max(h.top + 40, bottom - bh - GAP);
    y = h.bottom + GAP;
  } else {
    h.top = Math.min(h.bottom - 40, top + bh + GAP);
    y = h.top - GAP - bh;
  }
  paint(r, h);
  tip.style.top = `${Math.round(Math.max(top, Math.min(y, bottom - bh)))}px`;
}

/** Draws the ring and the blockers around hole `h` (null: everything blocked, all dim). */
function paint(r, h) {
  const ui = r.ui;
  const ring = ui.querySelector('.tour-ring');
  const set = (b, x, y, w, ht) => Object.assign(ui.querySelector(`[data-b="${b}"]`).style,
    { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, ht)}px` });
  const vw = window.innerWidth; const vh = window.innerHeight;
  ui.querySelector('.tour-dim').hidden = !!h;
  if (!h) {
    ring.hidden = true;
    set('t', 0, 0, vw, vh); set('b', 0, 0, 0, 0); set('l', 0, 0, 0, 0); set('r', 0, 0, 0, 0); set('c', 0, 0, 0, 0);
    if (!r.step) ui.querySelector('.tour-tip').hidden = true;
    return;
  }
  ring.hidden = false;
  ring.classList.toggle('tap', !!r.step?.tap);
  Object.assign(ring.style, { left: `${h.left}px`, top: `${h.top}px`, width: `${h.right - h.left}px`, height: `${h.bottom - h.top}px` });
  set('t', 0, 0, vw, h.top);
  set('b', 0, h.bottom, vw, vh - h.bottom);
  set('l', 0, h.top, h.left, h.bottom - h.top);
  set('r', h.right, h.top, vw - h.right, h.bottom - h.top);
  if (r.step?.tap) set('c', 0, 0, 0, 0); else set('c', h.left, h.top, h.right - h.left, h.bottom - h.top);
}

/** Follows the element every frame (a sync may redraw the screen, a picture may load).
    A redraw can also reset the scroll and carry the element off screen: it is then
    brought back into view. */
function loop(r) {
  if (run !== r) return;
  if (r.step && !r.busy) {
    let box = rectOf(resolve(r, r.step));
    if (box && (box.bottom < 0 || box.top > window.innerHeight)) {
      bringIntoView(r, r.step, r.ui.querySelector('.tour-tip').offsetHeight);
      box = rectOf(resolve(r, r.step));
    }
    const key = box ? [box.top, box.left, box.bottom, box.right, window.innerHeight, window.innerWidth].map(Math.round).join() : 'none';
    if (key !== r.last) { r.last = key; place(r); }
  }
  r.frame = requestAnimationFrame(() => loop(r));
}

function openSample(r, kind) {
  closeSample(r);
  const q = r.questions ?? { title: 'Sample policy', quiz: FALLBACK_Q, mock: FALLBACK_Q };
  const html = kind === 'quiz' ? sampleQuiz(q.quiz, q.title) : kind === 'result' ? sampleResult(q.title) : sampleMock(q.mock);
  r.sample = el(`<div class="tour-sample" aria-label="Sample screen"><main class="${kind === 'quiz' ? 'qscreen' : ''}">${html}</main></div>`);
  document.body.insertBefore(r.sample, r.ui);
}

function closeSample(r) {
  r.sample?.remove();
  r.sample = null;
}

/** Ends the tour, however it ends ('done', 'skip', 'back'): nothing left on screen,
    everything put back, the marker written, and the person on the Study screen. */
export function exitTour(how = 'skip') {
  const r = run;
  if (!r) return;
  run = null;
  cancelAnimationFrame(r.frame);
  window.removeEventListener('click', r.onClick, true);
  window.removeEventListener('hashchange', r.onHash);
  window.removeEventListener('keydown', r.onKey);
  closeSample(r);
  r.ui.remove();
  if (r.audioTouched) stopNarration();
  setTimeout(() => restore(r.snap), 60);   // after the paused player's last timeupdate
  markTourDone(r.uid);
  r.go('#/study');
  return how;
}
