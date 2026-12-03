/* The leaderboard of a course (Updated and Book 1 each have their own board), ported from
   pwa/app.js (leaderboardOn 1258, the board on Home 160-170, sectionBest 135-145) onto
   035-leaderboard-course.sql: leaderboard_course(p_course) ->
     { overall: [{ name, passed, avg_pct, me }] (top 10), sections: [{ policy_id, best, name }],
       me: { name, passed, rank } }.
   Owner, 3 Dec 2026: only people who create a name are on it. me.name null means this
   person is not listed; the card says so and offers "Create a name" (Settings).
   Shown when the person's own switch is on (pref 'leaderboard', the pwa name, ON unless
   switched off). The board is a nicety: offline or refused, it simply is not drawn. */

import { rpc } from './supa.js';
import { leaderboardOn } from './prefs.js';
import { esc, plural } from './view.js';

const FRESH = 60000;   // one fetch a minute per course: a sync redraws Study often
const boards = new Map();   // course id -> { at, data }

/** Forgets every fetched board (a new name, the switch flipped). */
export const forgetBoards = () => boards.clear();

/** The board of `spec`, from memory when fresh; null when it cannot be had. */
export async function boardOf(spec) {
  const hit = boards.get(spec.id);
  if (hit && Date.now() - hit.at < FRESH) return hit.data;
  try {
    const data = await rpc('leaderboard_course', { p_course: spec.id });
    if (!data || !Array.isArray(data.overall)) return hit?.data ?? null;
    boards.set(spec.id, { at: Date.now(), data });
    return data;
  } catch { return hit?.data ?? null; }
}

const rowHtml = (r, n) => `<div class="lbrow${r.me ? ' me' : ''}">
    <span class="n">${n + 1}</span>
    <span class="who">${esc(r.name)}${r.me ? ' <span class="small tealtxt">(you)</span>' : ''}</span>
    <span class="nums">${plural(Number(r.passed) || 0, 'passed', 'passed')}${r.avg_pct != null ? ` · ${r.avg_pct}%` : ''}</span>
  </div>`;

const SHOWN = 5;   // Owner, 3 Dec 2026: the card sits under Up next and shows the top 5; See all opens the 10

/** The card's inner HTML for one board. Exported for the dev checks. */
export function boardHtml(b) {
  const me = b.me ?? {};
  const named = typeof me.name === 'string' && me.name.trim() !== '';
  const inTop = b.overall.slice(0, SHOWN).some((r) => r.me);
  const rows = b.overall.length ? b.overall.slice(0, SHOWN).map(rowHtml).join('')
    : '<div class="meta small">No one is on this board yet.</div>';
  const more = b.overall.length > SHOWN
    ? `<div class="lb" id="lbmore" hidden>${b.overall.slice(SHOWN).map((r, i) => rowHtml(r, i + SHOWN)).join('')}</div>
       <button class="btn quiet wide" id="lball" aria-expanded="false">See all ${b.overall.length}</button>` : '';
  const mine = !named
    ? `<div class="meta2 small" data-lb="noname">You are not on the board. Only people who choose a leaderboard name are listed.</div>
       <a class="btn ghost wide" href="#/settings" id="lbname" style="text-decoration:none">Create a name</a>`
    : inTop ? ''
    : `<div class="meta small" data-lb="rank">You: ${me.rank ? `#${me.rank}, ` : ''}${plural(Number(me.passed) || 0, 'passed', 'passed')}${me.rank ? '' : ' (not ranked until you pass one)'}</div>`;
  return `<div class="label">Leaderboard</div>
    <div class="meta small">Other customers see only the name each person chose, never an email.</div>
    <div class="lb">${rows}</div>${more}${mine}`;
}

/** Fills `slot` (a placeholder on Study, under Up next) with the board card, or removes it. */
export async function mountBoard(slot, spec) {
  if (!slot) return;
  if (!leaderboardOn()) { slot.remove(); return; }
  const here = location.hash;
  const b = await boardOf(spec);
  if (location.hash !== here || !slot.isConnected) return;
  if (!b) { slot.remove(); return; }
  slot.className = 'card stack tight';
  slot.dataset.tour = 'study-board';
  slot.innerHTML = boardHtml(b);
  const all = slot.querySelector('#lball');
  if (all) all.onclick = () => {
    const box = slot.querySelector('#lbmore');
    const open = box.hidden;
    box.hidden = !open;
    all.setAttribute('aria-expanded', String(open));
    all.textContent = open ? `Top ${SHOWN} only` : `See all ${b.overall.length}`;
  };
}

/** "Best: 100% by NAME" for one part on its policy page, when anyone named holds it. */
export async function mountBest(slot, spec, id) {
  if (!slot) return;
  if (!leaderboardOn()) { slot.remove(); return; }
  const here = location.hash;
  const b = await boardOf(spec);
  if (location.hash !== here || !slot.isConnected) return;
  const best = (b?.sections ?? []).find((x) => x.policy_id === id);
  if (!best || best.best == null) { slot.remove(); return; }
  slot.className = 'meta small';
  slot.textContent = `Best: ${best.best}% by ${best.name}`;
}
