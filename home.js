/* Home screen: Archive (the live app as it is today, in archive/), Updated, and the
   three books. Book 1 opens its own Study screen; Books 2 and 3 are coming soon.
   At the foot: who is signed in, the build, the last sync, Study settings (settings.js),
   Suggestions (suggest.js),
   For the owner only, a card at the top when the Suggestions inbox has new items (inbox-badge.js),
   Account & settings, and Sign out. Account & settings opens archive/, where the live app's Settings (password,
   preferences, master tools) live; it shares this sign-in in prod. pwa has no address
   for its Settings screen (it is opened from the corner menu), so the link lands on the
   archive's home with that menu in the corner. */

import { COURSES, BOOKS, loadParts } from './data.js';
import { storeFor } from './store.js';
import { currentEmail } from './supa.js';
import { APP_VERSION, TEST_COPY } from './config.js';
import { status } from './sync.js';
import { leave } from './auth.js';
import { esc, ring, plural } from './view.js';
import { mountInboxBadge } from './inbox-badge.js';

/** Passed count of a course, from its parts list and its own store only; null when the
    course cannot be loaded for this account (not open to it yet, or offline first run). */
async function passedOf(spec) {
  try {
    const parts = await loadParts(spec);
    const passed = storeFor(spec).state.passed;
    return { total: parts.length, passed: parts.filter((p) => passed[p.id]).length };
  } catch { return null; }
}

export async function renderHome(el) {
  el.innerHTML = '<div class="loading">Loading</div>';
  const here = location.hash;
  const [u, ...books] = await Promise.all([
    passedOf(COURSES.updated),
    ...BOOKS.map((b) => (b.course ? passedOf(b.course) : null)),
  ]);
  if (location.hash !== here || !el.isConnected) return;
  el.innerHTML = `<div style="padding:56px 4px 0">
      <div class="eyebrow">Policy Prep${TEST_COPY ? ' · test copy' : ''}</div>
      <div class="hero">Pick up where<br>you left off</div>
    </div>
    <div class="stack" style="padding:32px 0 0">
      <div id="inboxslot"></div>
      <a class="card card-link" href="archive/" style="display:block" data-tour="home-archive">
        <div class="card-title" style="color:var(--text2)">Archive</div>
        <div class="meta">Original 80 policies, as they were</div>
      </a>
      <a class="card hot card-link" href="#/study" data-tour="home-updated">
        ${u ? ring(u.passed, u.total, 64, `${u.passed} of ${u.total} policies passed`) : ''}
        <div><div class="card-title">Updated</div>
          <div class="meta">${u ? `${plural(u.total, 'policy', 'policies')} · ` : ''}exam style · mock exam</div>
          ${u ? `<div class="small tealtxt" style="margin-top:6px">${u.passed} of ${u.total} passed</div>` : ''}</div>
      </a>
    </div>
    <h2 class="sec">Books</h2>
    <div class="stack tight">${BOOKS.map((b, n) => {
      const p = books[n];
      const inner = `<div class="label" style="color:var(--teal)">Book ${b.n}</div>
        <div class="book-title">${esc(b.title)} <span class="mutetxt">(${esc(b.detail)})</span></div>
        <div class="meta small" style="margin-top:4px">${esc(b.exam)}</div>
        ${b.course ? (p ? `<div class="small tealtxt" style="margin-top:6px">${p.passed} of ${plural(p.total, b.course.unit[0], b.course.unit[1])} passed</div>` : '')
          : '<div class="small warntxt" style="margin-top:6px">Coming soon</div>'}`;
      return b.course
        ? `<a class="card card-link book" href="#/book/${b.n}" style="display:block" data-tour="home-book${b.n}">${inner}</a>`
        : `<div class="card book soon" data-tour="home-soon">${inner}</div>`;
    }).join('')}</div>
    <div class="card" style="margin-top:22px" data-tour="home-account">
      <div class="meta small">Signed in as <span class="strong">${esc(currentEmail() ?? '')}</span></div>
      <div class="meta small" style="margin-top:4px">${esc(APP_VERSION)}${status.text ? ` · ${esc(status.text)}` : ''}</div>
      <a class="btn quiet wide" href="#/settings" style="margin-top:12px;text-decoration:none">Study settings</a>
      <a class="btn quiet wide" href="#/suggest" style="margin-top:10px;text-decoration:none" data-tour="home-suggest">Suggestions</a>
      <a class="btn quiet wide" href="archive/" style="margin-top:10px;text-decoration:none">Account &amp; settings</a>
      <button class="btn quiet wide" id="signout" style="margin-top:10px">Sign out</button>
    </div>
    ${TEST_COPY ? '<div class="note-staged">Private test copy. Progress here is saved to your account for the new courses only.</div>' : ''}`;
  el.querySelector('#signout').onclick = () => leave();
  mountInboxBadge(el.querySelector('#inboxslot'));
}
