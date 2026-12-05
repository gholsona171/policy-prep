/* #/ownerboard (masters only, Anton 5 Dec 2026): the owner's own leaderboard. The public board
   (board.js) lists only people who chose a name; this one ranks every customer of a course,
   named or not, with email. Data: owner_leaderboard(p_course) (migration 039), which refuses
   anyone who is not a master. Customers never see this page or its link (Settings adds the
   link only for a master). #/ownerboard is the Updated side, #/ownerboard/book1 Book 1.
   Tapping a person opens their Activity page. */

import { rpc } from './supa.js';
import { esc, plural } from './view.js';
import { ago } from './activity-view.js';

const COURSES = [['updated', 'Updated'], ['book1', 'Book 1'], ['book2', 'Book 2']];

const STYLE = `<style id="ob-style">
  .ob .seg { display: flex; gap: 8px; }
  .ob .seg button { flex: 1; min-height: 44px; border-radius: 12px; border: 1px solid var(--line2);
    background: var(--card); color: var(--text2); font-weight: 600; }
  .ob .seg button[aria-pressed="true"] { color: var(--teal); border-color: var(--teal-line); }
  .ob .orow { display: grid; grid-template-columns: 34px 1fr; gap: 10px; width: 100%; text-align: left;
    padding: 14px 16px; border-radius: 16px; background: var(--card); border: 1px solid var(--line); color: inherit; }
  .ob .orow .rk { font-family: var(--head); font-size: 20px; font-weight: 700; color: var(--teal); }
  .ob .orow .who { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .ob .orow .nm { font-weight: 400; color: var(--dim); }
  .ob .orow .nums { font-size: 13px; color: var(--dim); margin-top: 4px; line-height: 1.5; }
</style>`;

export async function renderOwnerBoard(el, go, arg = '') {
  const course = COURSES.some(([id]) => id === arg) ? arg : 'updated';
  el.innerHTML = `${STYLE}<div class="ob"><div class="loading">Loading</div></div>`;
  const box = el.querySelector('.ob');
  let master = false;
  try { master = (await rpc('is_master')) === true; } catch { master = false; }
  if (!master) { el.innerHTML = '<div class="loading">Not available</div>'; return; }
  let rows;
  try { rows = (await rpc('owner_leaderboard', { p_course: course })) ?? []; } catch (e) {
    box.innerHTML = `<div class="loading">Could not load the board. ${esc(e.message)}</div>`;
    return;
  }

  box.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ Back</button></div>
    <h1 class="hero" style="font-size:28px;margin:8px 0 6px">My leaderboard</h1>
    <div class="meta small" style="margin-bottom:14px">Only you see this. Everyone is ranked, including people
      who did not choose a public name. Ranked by ${{ book1: 'pillars', book2: 'chapters' }[course] ?? 'policies'} passed, then average pass score.</div>
    <div class="stack">
      <div class="seg">${COURSES.map(([id, label]) => `<button data-c="${id}" aria-pressed="${id === course}">${label}</button>`).join('')}</div>
      <input class="search" id="q" type="search" placeholder="Search email or name" autocomplete="off">
      <div class="meta small" id="count"></div>
      <div class="stack tight" id="list"></div>
    </div>`;
  box.querySelector('#back').onclick = () => go('#/settings');
  box.querySelectorAll('[data-c]').forEach((b) => {
    b.onclick = () => go(b.dataset.c === 'updated' ? '#/ownerboard' : `#/ownerboard/${b.dataset.c}`);
  });
  const list = box.querySelector('#list');
  const draw = () => {
    const q = box.querySelector('#q').value.trim().toLowerCase();
    const shown = rows.filter((r) => !q || `${r.email ?? ''} ${r.display_name ?? ''}`.toLowerCase().includes(q));
    box.querySelector('#count').textContent = `${plural(shown.length, 'customer')}${q ? ` matching "${q}"` : ''}.`;
    list.innerHTML = shown.map((r) => `<button class="orow" data-u="${esc(r.user_id)}">
        <div class="rk">${r.rank}</div>
        <div>
          <div class="who">${esc(r.email || '(no email)')}${r.display_name
            ? ` <span class="nm">· ${esc(r.display_name)}</span>` : ' <span class="status-chip">not on public board</span>'}</div>
          <div class="nums">${r.passed} passed${r.avg_pct === null ? '' : ` · avg ${r.avg_pct}%`}
            · ${Number(r.answers).toLocaleString('en-US')} answers${r.right_pct === null ? '' : ` · ${r.right_pct}% right`}<br>
            Last answer ${esc(ago(r.last_answer_at))}</div>
        </div>
      </button>`).join('') || '<div class="meta">Nobody matches.</div>';
    list.querySelectorAll('.orow').forEach((b) => { b.onclick = () => go(`#/activity/${encodeURIComponent(b.dataset.u)}`); });
  };
  box.querySelector('#q').oninput = draw;
  draw();
}
