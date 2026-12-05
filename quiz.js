/* The test screen and the finish screen of a course. One question at a time, immediate
   feedback with the reason and the source's own words, Pause keeps the sitting.
   Answers are saved on the phone as they are given; a finished test is pushed at once.
   Questions and verdicts are read aloud when that switch is on (pwa/app.js:1093, 1119).
   Under each verdict, a quiet "Report this question" opens Suggestions with a draft, and
   "Read it in <policy>" opens the retyped policy at the quoted words (read.js, readCite).
   Where a question has one, "Explain it" (Anton, 4 Dec 2026) opens the longer explanation:
   the rule in plain words, why each wrong option is wrong, and a memory tip. Closed at
   first; once opened it stays open for the following questions until closed again.
   On the finish screen each repeat miss opens to study it (Anton, 5 Dec 2026): what the policy
   says, every question on that fact with its answer and explanation, and a link into the
   reading that comes back to this result. */

import { href } from './data.js';
import { answer, advance, finishSession, startSession, titleOf, focusId, stateOf, one } from './model.js';
import { esc, ICONS, plural } from './view.js';
import { kick } from './sync.js';
import { unlockedAll, switches, hasRead, speak } from './prefs.js';
import { setDraft, reportText } from './suggest.js';
import { readCite } from './read.js';

const KEYS = 'ABCD';

/** The "Explain it" panel for an answered question, or '' when it has none (also used by
    the misses test, misses.js, with wireExplain). */
export function explainHtml(q) {
  const e = q.explain;
  if (!e?.plain) return '';
  const others = [...(e.others ?? [])].sort((a, b) => Math.min(...a.options) - Math.min(...b.options))
    .map((o) => `<p><b>${[...o.options].sort().map((i) => KEYS[i]).join(', ')}</b> · ${esc(o.text)}</p>`).join('');
  return `<div class="explain">
      <button class="explain-head" id="explainbtn" aria-expanded="${explainOpen}">Explain it<span class="chev" aria-hidden="true">›</span></button>
      <div class="explain-body" id="explainbody" ${explainOpen ? '' : 'hidden'}>
        <div class="xl">In plain words</div><p>${esc(e.plain)}</p>
        ${others ? `<div class="xl">Why not the others</div>${others}` : ''}
        ${e.tip ? `<div class="xl">Remember it</div><p class="tip">${esc(e.tip)}</p>` : ''}
      </div></div>`;
}
/** One repeat miss on the finish screen, closed until tapped. */
function leechHtml(course, policyId, l, k) {
  const item = course.items[policyId]?.items.find((i) => i.id === l.id);
  const qs = (course.banks[policyId]?.questions ?? []).filter((q) => q.itemId === l.id);
  const quote = item?.quote || qs.find((q) => q.cite)?.cite || '';
  const asked = qs.map((q) => `<div class="xl">Question</div><p>${esc(q.stem)}</p>
      <p><b>Answer: ${esc(q.choices[q.answer])}</b></p>
      ${q.why ? `<p>${esc(q.why)}</p>` : ''}${q.explain?.plain ? `<p>${esc(q.explain.plain)}</p>` : ''}
      ${q.explain?.tip ? `<p class="tip">${esc(q.explain.tip)}</p>` : ''}`).join('');
  return `<div class="explain">
      <button class="explain-head" data-leech="${k}" aria-expanded="false" style="text-align:left;gap:10px">
        <span>${esc(l.label)} <span class="small warntxt">· missed ${l.wrong}x</span></span><span class="chev" aria-hidden="true">›</span></button>
      <div class="explain-body" id="leech${k}" hidden>
        ${quote ? `<div class="xl">What the ${esc(one(course))} says</div><div class="cite">"${esc(quote)}"</div>` : ''}
        ${asked}
        ${quote ? `<button class="citelink" data-cite="${k}">Read it in ${esc(titleOf(course, policyId))} ›</button>` : ''}
      </div></div>`;
}

let explainOpen = false;        // the reader's choice, kept for the rest of this visit

/** Opens and closes the panel explainHtml drew in `el`. */
export function wireExplain(el, q) {
  const xb = el.querySelector('#explainbtn');
  if (!xb) return;
  xb.onclick = () => {
    explainOpen = !explainOpen;
    xb.setAttribute('aria-expanded', String(explainOpen));
    el.querySelector('#explainbody').hidden = !explainOpen;
    if (explainOpen) speak(q.explain.plain);
  };
}
const lastResult = new Map();   // course id -> the last finished test's result, for #/result

/** Starts a test on part `id` (or on the one in focus with no id), on pwa's rules
    (startSection, app.js:983-1004): with "study any section" on, any part opens
    directly; otherwise a passed part is revised and the part in focus runs as normal.
    If the owner's require_read_first switch is on, a part must have been opened once
    before its test starts (it opens the reading instead). Returns false when it did nothing. */
export function beginTest(course, id, go) {
  const spec = course.spec;
  const target = id ?? focusId(course);
  if (!target) return false;
  if (switches().require_read_first && !hasRead(spec, target)) {
    alert(`Read ${titleOf(course, target)} first, then take the test on it.`);
    go(href(spec, 'read', target));
    return true;
  }
  const passed = !!stateOf(course).passed[target];
  let started;
  if (unlockedAll()) started = startSession(course, target, true);
  else if (passed) started = startSession(course, target);
  else if (target === focusId(course)) started = startSession(course);
  else return false;
  if (started) go(href(spec, 'test'));
  return !!started;
}

/** Ends the open session now and shows its score (used by Finish and by "End and score"). */
export function endSession(course, go) {
  if (!stateOf(course).open) return go(href(course.spec));
  lastResult.set(course.spec.id, finishSession(course));
  kick(course.spec);
  go(href(course.spec, 'result'));
}

export function renderTest(el, course, go) {
  const S = stateOf(course).open;
  if (!S) return go(href(course.spec));
  const q = S.questions[S.i];
  const answered = S.choice !== null;
  const last = S.i === S.questions.length - 1;
  const done = S.i + (answered ? 1 : 0);
  const review = q.policyId !== S.currentId;

  el.classList.add('qscreen');
  const choiceClass = (n) => {
    if (!answered) return '';
    if (n === q.answer) return ' right';
    if (n === S.choice) return ' wrong';
    return '';
  };

  el.innerHTML = `<div class="qhead">
      <div class="track" aria-hidden="true"><i style="flex:${done || 0.001}"></i><b style="flex:${S.questions.length - done || 0.001}"></b></div>
      <div class="qline"><span>${esc(titleOf(course, S.currentId))}</span>
        <span>Q${S.i + 1} of ${S.questions.length} · ${S.right} right</span></div>
      ${review ? `<div class="review-tag">Review · ${esc(titleOf(course, q.policyId))}</div>` : ''}
    </div>
    <div class="stack tight">
      <div class="stem" id="stem">${esc(q.stem)}</div>
      ${q.choices.map((c, n) => `<button class="choice${choiceClass(n)}" data-n="${n}" ${answered ? 'disabled' : ''}>
        <span class="k">${KEYS[n]}</span><span>${esc(c)}</span></button>`).join('')}
      ${answered ? `<div class="feedback" role="status">
        ${S.choice === q.answer ? '<b class="ok">Correct.</b>' : `<b class="no">Not this time.</b> The answer is ${KEYS[q.answer]}.`}
        ${esc(q.why || '')}
        ${q.cite ? `<div class="cite">"${esc(q.cite)}"</div>
          <button class="citelink" id="readcite">Read it in ${esc(titleOf(course, q.policyId))} ›</button>` : ''}</div>
        ${explainHtml(q)}
        <div><button class="quietlink" id="reportq">Report this question</button></div>` : ''}
    </div>
    <div class="qfoot">
      <button class="iconbtn" id="pause" aria-label="Pause">${ICONS.pause}</button>
      <button class="btn big" style="flex:1" id="next" ${answered ? '' : 'disabled'}>${last ? 'Finish' : 'Next question'}</button>
    </div>`;
  window.scrollTo(0, 0);
  if (!answered) speak(`${q.stem}. ${q.choices.map((c, n) => `${KEYS[n]}. ${c}`).join('. ')}`);

  el.querySelectorAll('[data-n]').forEach((b) => {
    b.onclick = () => {
      const correct = answer(course, Number(b.dataset.n));
      if (correct === null) return;
      renderTest(el, course, go);
      speak(`${correct ? 'Correct.' : 'Not this time.'} ${q.why || ''}`);
    };
  });
  el.querySelector('#pause').onclick = () => go(href(course.spec));
  // Anton, 4 Dec 2026: the answer's quote opens the retyped policy at those words. Leaving
  // the test screen is a pause (the sitting stays open); the reading screen offers the way back.
  const rc = el.querySelector('#readcite');
  if (rc) {
    rc.onclick = () => {
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      readCite(course.spec, q.policyId, q.cite);
      go(href(course.spec, 'read', q.policyId));
    };
  }
  wireExplain(el, q);
  // The test stays open: Back on Suggestions returns to this same answered question.
  const rep = el.querySelector('#reportq');
  if (rep) {
    rep.onclick = () => {
      setDraft(reportText({ course: course.spec.name, part: one(course), id: q.policyId,
        title: titleOf(course, q.policyId), qid: q.id, stem: q.stem }));
      go('#/suggest');
    };
  }
  el.querySelector('#next').onclick = () => {
    if (advance(course)) renderTest(el, course, go);
    else endSession(course, go);
  };
}

export function renderResult(el, course, go) {
  const spec = course.spec;
  const r = lastResult.get(spec.id);
  if (!r) return go(href(spec));
  const g = r.gate;
  const wasPassedBefore = !r.newlyPassed && g.passed;
  const nextTitle = r.next ? titleOf(course, r.next) : null;

  const verdict = r.newlyPassed
    ? `<div class="card focus"><div class="label">Passed</div>
        <div class="meta2" style="margin-top:4px">${nextTitle ? `${esc(nextTitle)} is now unlocked.` : `That was the last ${one(course)}. Everything is passed.`}</div></div>`
    : wasPassedBefore
    ? `<div class="card"><div class="label">Revision</div>
        <div class="meta2" style="margin-top:4px">This ${one(course)} is already passed. Revision never locks it again.</div></div>`
    : `<div class="card"><div class="label" style="color:var(--warn)">Not yet</div>
        <div class="meta2" style="margin-top:4px">${esc(g.reason)}</div>
        ${g.blockedOnlyByLeeches ? `<div class="meta small" style="margin-top:8px">Your score cleared the bar, but the ${one(course)} stays
          locked because of ${plural(g.leeches.length, 'repeat miss', 'repeat misses')}: facts answered wrong twice and not yet fixed.
          Get each one right once and the ${one(course)} clears. They keep appearing until you do.</div>` : ''}
      </div>`;
  const misses = g.leeches.length ? `<div class="label" style="margin-top:6px">Repeat misses · tap one to study it</div>
      ${g.leeches.map((l, k) => leechHtml(course, r.policyId, l, k)).join('')}` : '';

  el.innerHTML = `<div class="top"><h1>Test finished</h1></div>
    <div class="stack" style="margin-top:8px">
      <div class="card">
        <div class="meta">${esc(titleOf(course, r.policyId))}</div>
        <div class="score" style="margin-top:10px">${r.count ? `${r.pct}%` : "--"}</div>
        <div class="meta" style="margin-top:8px">${r.right} of ${r.count} on this ${one(course)}${r.review ? `, plus ${r.review} review` : ''}.
          Pass mark ${g.mark}%. Best full sitting ${g.bestPct === null ? 'none yet' : `${g.bestPct}%`}.</div>
      </div>
      ${verdict}
      ${misses}
      <div class="row">
        ${r.newlyPassed && r.next ? '<button class="btn" id="startnext">Start next</button>'
          : '<button class="btn" id="again">Test again</button>'}
        <button class="btn ghost" id="home">Back to Study</button>
      </div>
    </div>`;
  window.scrollTo(0, 0);

  const on = (id, fn) => { const b = el.querySelector(`#${id}`); if (b) b.onclick = fn; };
  const done = () => lastResult.delete(spec.id);
  el.querySelectorAll('[data-leech]').forEach((b) => {
    b.onclick = () => {
      const open = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(open));
      el.querySelector(`#leech${b.dataset.leech}`).hidden = !open;
    };
  });
  // The reading opens at the fact's words; its back button returns to this same result.
  el.querySelectorAll('[data-cite]').forEach((b) => {
    b.onclick = () => {
      const l = g.leeches[Number(b.dataset.cite)];
      const item = course.items[r.policyId]?.items.find((i) => i.id === l.id);
      const quote = (course.banks[r.policyId]?.questions ?? []).find((q) => q.itemId === l.id && q.cite)?.cite || item?.quote;
      readCite(spec, r.policyId, quote, { hash: href(spec, 'result'), label: 'Back to your result' });
      go(href(spec, 'read', r.policyId));
    };
  });
  on('home', () => { done(); go(href(spec)); });
  on('startnext', () => { done(); beginTest(course, null, go); });
  // The same part again: revision if passed, the part in focus, or any part with
  // "study any section" on; anything else goes back to Study.
  on('again', () => { done(); if (!beginTest(course, r.policyId, go)) go(href(spec)); });
}
