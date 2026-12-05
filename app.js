/* Shell: sign-in gate, hash routes, tab bar, mock exam host, sync and updates.
   #/settings: this person's own study settings (from Home and every Progress tab).
   #/suggest: write to the owner and read the replies (Home, Settings, "Report this question").
   #/suggestions: the owner's suggestion inbox (master only, linked from Settings).
   Updated side: #/ home · #/study · #/test · #/result · #/exam · #/misses · #/read · #/read/<id> · #/pdf/<id> · #/progress
   A book with questions: the same pages under #/book/<n>, whose own screen is its Study tab
     (#/book/<n> · #/book/<n>/test · .../result · .../exam · .../read · .../read/<id> · .../pdf/<id> · .../progress),
     and for a book with a whole report: .../report (the full PDF) · .../listen (every chapter).
   The Archive card leaves for archive/, the live app as it is today, with its own storage.
   Once Home has drawn, maybeStartTour shows the welcome tour to an account that has not had it. */

import { COURSES, BOOKS, loadCourse, href } from './data.js';
import { titleOf, many, count } from './model.js';
import { esc, tabBar } from './view.js';
import { renderHome } from './home.js';
import { renderStudy } from './study.js';
import { renderTest, renderResult } from './quiz.js';
import { renderReadList, renderReadPolicy } from './read.js';
import { renderProgress } from './progress.js';
import { renderPdf, renderReport } from './pdfview.js';
import { renderListen } from './wholebook.js';
import { mountMockExam } from './mock-exam.js';
import { missesCard, renderMisses } from './misses.js';
import { storeFor, mockKey } from './store.js';
import { signedIn } from './supa.js';
import { syncAll, kick } from './sync.js';
import { claimThisDevice, enforceAccess, obeyMinBuild } from './auth.js';
import { renderSignIn, tempPasswordWall } from './signin.js';
import { pullSwitches } from './prefs.js';
import { renderSettings } from './settings.js';
import { maybeStartTour } from './tour.js';
import { startActivity, setActivity } from './activity.js';
import { renderActivity } from './activity-view.js';
import { renderOwnerBoard } from './owner-board.js';
import { renderCustomers } from './customers.js';
import { renderControls } from './owner-controls.js';
import { renderSuggest } from './suggest.js';
import { renderInbox } from './suggest-inbox.js';
import './report.js';   // uncaught errors to client_errors, as pwa does

const root = document.getElementById('app');
let stopPage = null;   // the exam clock or a PDF drawing of the screen being left
let routing = false;   // false while the sign-in screen or the password wall is up
let lastHash = '#/';   // where Settings goes back to
let hereHash = '#/';   // the screen on show, so Suggestions can go back to whatever opened it

const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

function frame(tab, spec) {
  root.innerHTML = `<main class="${tab ? 'with-tabs' : ''}" id="main"></main>${tab ? tabBar(tab, spec) : ''}`;
  return root.querySelector('#main');
}

function mountExam(el, c) {
  const spec = c.spec;
  const store = storeFor(spec);
  el.innerHTML = `<div class="top" style="margin-bottom:8px"><h1>Exam</h1></div>
    ${spec.book ? `<div class="meta" style="margin-bottom:12px">${esc(spec.name)} · questions from all ${count(c, c.policies.length)}</div>` : ''}
    <div id="missslot" style="margin-bottom:14px"></div><div id="mock"></div>`;
  // "My misses" sits above the mock exam's intro and steps aside while an exam is running.
  const slot = el.querySelector('#missslot');
  slot.append(missesCard(c, go));
  return mountMockExam(el.querySelector('#mock'), {
    onPhase: (phase) => { slot.hidden = phase !== 'intro'; },
    pool: c.policies.flatMap((p) => c.banks[p.id].questions),
    storageKey: mockKey(spec),
    titleOf: (id) => titleOf(c, id),
    history: () => store.mockHistory(),
    onResult: (r) => { store.addMock(r); kick(spec); },
    onExit: () => go(href(spec)),
  });
}

/** Splits a hash into the course it belongs to and the page inside that course. */
function parse(hash) {
  const book = hash.match(/^#\/book\/(\d+)(\/.*)?$/);
  if (book) {
    const b = BOOKS.find((x) => String(x.n) === book[1]);
    if (!b?.course) return { home: true };   // a book with no course (Book 3) is "coming soon" on the home screen
    const [, page = '', arg = ''] = (book[2] ?? '').match(/^\/?([a-z]*)\/?(.*)$/) ?? [];
    return { spec: b.course, page: page || 'study', arg };
  }
  const [, page = '', arg = ''] = hash.match(/^#\/([a-z]*)\/?(.*)$/) ?? [];
  if (!page) return { home: true };
  if (page === 'activity') return { activity: true, arg };   // master only (activity-view.js checks)
  if (page === 'ownerboard') return { ownerboard: true, arg };   // master only (owner-board.js checks)
  if (page === 'customers') return { customers: true };   // master only (customers.js checks)
  if (page === 'controls') return { controls: true };   // master only (owner-controls.js checks)
  if (page === 'settings') return { settings: true };
  if (page === 'suggest') return { suggest: true };
  if (page === 'suggestions') return { inbox: true };   // master only (suggest-inbox.js checks)
  return { spec: COURSES.updated, page, arg };
}

async function route() {
  if (stopPage) { stopPage(); stopPage = null; }
  const hash = location.hash || '#/';
  const r = parse(hash);
  const from = hereHash === hash ? lastHash : hereHash;
  hereHash = hash;
  const own = r.settings ? 'settings' : r.activity ? 'activity' : r.ownerboard ? 'ownerboard' : r.customers ? 'customers' : r.controls ? 'controls'
    : r.suggest ? 'suggest' : r.inbox ? 'suggestions' : null;
  // Time in use is booked to the side and screen on show (activity.js).
  setActivity(r.home ? { side: 'home', screen: 'home' }
    : own ? { side: 'home', screen: own }
    : { side: r.spec.book ? r.spec.id : 'updated', screen: r.page });
  if (r.activity) return renderActivity(frame(null), go, decodeURIComponent(r.arg || ''));
  if (r.ownerboard) return renderOwnerBoard(frame(null), go, decodeURIComponent(r.arg || ''));
  if (r.customers) return renderCustomers(frame(null), go);
  if (r.controls) return renderControls(frame(null), go);
  if (r.settings) return renderSettings(frame(null), lastHash, go);
  if (r.suggest) return renderSuggest(frame(null), from, go);
  if (r.inbox) return renderInbox(frame(null), from === '#/suggestions' ? '#/settings' : from, go);
  lastHash = hash;
  // Home drawn: the welcome tour, once per account (tour.js).
  if (r.home) return renderHome(frame(null)).then(() => maybeStartTour(go));

  const { spec, page, arg } = r;
  const tab = { study: 'study', exam: 'exam', misses: 'exam', read: 'read', pdf: 'read', progress: 'progress', report: 'study', listen: 'study' }[page] ?? null;
  const el = frame(tab, spec);
  let c;
  try {
    el.innerHTML = `<div class="loading">Loading the ${many({ spec })}</div>`;
    c = await loadCourse(spec);
  } catch (e) {
    el.innerHTML = `<div class="loading">Could not load the ${many({ spec })}. ${esc(e.message)}</div>
      <button class="btn ghost wide" id="home">Back to Home</button>`;
    el.querySelector('#home').onclick = () => go('#/');
    return undefined;
  }
  if ((location.hash || '#/') !== hash) return undefined;   // moved on while loading

  if (page === 'study') return renderStudy(el, c, go);
  if (page === 'test') return renderTest(el, c, go);
  if (page === 'result') return renderResult(el, c, go);
  if (page === 'read') return arg ? renderReadPolicy(el, c, decodeURIComponent(arg), go) : renderReadList(el, c, go);
  if (page === 'pdf' && arg) { stopPage = renderPdf(el, c, decodeURIComponent(arg), go); return undefined; }
  if (page === 'report' && spec.book) { stopPage = renderReport(el, c, go); return undefined; }
  if (page === 'listen' && spec.book) return renderListen(el, c, go);
  if (page === 'progress') return renderProgress(el, c, go);
  if (page === 'exam') { stopPage = mountExam(el, c); return undefined; }
  if (page === 'misses') return renderMisses(el, c, go);
  return go(href(spec));
}

/** Screens that only show totals are redrawn when a sync brings news; a test, an exam,
    a PDF or a reading screen (which may be playing audio) are never pulled away. */
function quietScreen() {
  const r = parse(location.hash || '#/');
  return r.home || ['study', 'progress'].includes(r.page) || (r.page === 'read' && !r.arg);
}

async function sync() {
  if (!signedIn()) return;
  if (!(await enforceAccess())) return;
  obeyMinBuild();
  pullSwitches();
  await syncAll();
  if (routing && quietScreen()) route();
}

/* Signed in: the device claim and the first sync start at once (the server enforces
   regardless), but no screen is drawn until the temporary-password wall, if any, has
   been passed: a killed app must not dodge the wall on relaunch (pwa/app.js:2011). */
async function start({ claim }) {
  if (claim) claimThisDevice();   // no await: this just explains a refusal
  sync();
  window.addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  await tempPasswordWall(root);
  routing = true;
  startActivity({ side: 'home', screen: 'home' });
  window.addEventListener('hashchange', route);
  route();
}

if (signedIn()) start({ claim: true });
else renderSignIn(root, () => start({ claim: false }));

/* Updates. An iPhone home-screen app resumes rather than reloads, so check for a new
   worker on launch and on return to the foreground, and reload once it takes control. */
if ('serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch(() => {});
}
