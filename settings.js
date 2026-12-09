/* Settings: this person's own study settings, the same ones the archive side has
   (pwa/app.js: the "Yours" card in index.html 215-235, paintSettings 1350-1360, the
   prefSpeak / prefPass / prefUnlock / prefBoard / prefNameSave handlers 1931-1971). In
   prod they are stored under the archive's key, so one setting applies on both sides.

   House rule (owner, binding): the pass rules are constants in engine.js; the only
   personal dials are the pass mark (50-100) and these switches. Nothing else goes here.

   Cards, in order:
   - Yours: read aloud, the pass mark, study any section, the repeat-miss rule (Anton, 9 Dec 2026).
   - Leaderboard: the leaderboard name (set_display_name, 021; Remove my name, clear_display_name, 036; read back from the person's
     own profiles row) and "Show the leaderboard". Owner, 3 Dec 2026: only people who
     choose a name are on the board (035), and others see only that name.
   - Help: Suggestions (suggest.js) and Replay the tour (tour.js).
   - Your password: change it here (supa.js changePassword, as the archive's pwSave), so
     nothing needs the Archive's Settings any more (Anton, 5 Dec 2026).
   - Owner (masters only, added once is_master says so): Customers (customers.js), Activity, My leaderboard (owner-board.js)
     and the Suggestions inbox. */

import { setPref, speakOn, setSpeak, unlockedAll, passMark, leaderboardOn, repeatBlockOn } from './prefs.js';
import { esc } from './view.js';
import { startTour } from './tour.js';
import { rpc, db, currentUserId, changePassword } from './supa.js';
import { forgetBoards } from './board.js';
import { newSuggestions, inboxLabel } from './inbox-badge.js';

const toggle = (id, on, label) => `<button class="toggle" id="${id}" aria-pressed="${on}">
    <span>${esc(label)}</span><span class="sw" aria-hidden="true"></span></button>`;

const NO_NAME = 'No name yet, so you are not on the board.';

/** Draws Settings in `el`. `back` is the address to return to. */
export function renderSettings(el, back, go) {
  el.innerHTML = `<div class="top"><button class="pill-btn" id="back" data-tour="st-back">‹ Back</button></div>
    <h1 class="hero" style="font-size:28px;margin:8px 0 16px">Settings</h1>
    <div class="stack">
      <div class="card stack">
        <div class="label">Yours</div>
        <div class="stack tight" data-tour="st-speak">
          ${toggle('prefSpeak', speakOn(), 'Read questions and answers aloud')}
          <div class="meta small">Uses the phone's own voice. Off unless you switch it on.</div>
        </div>
        <div class="stack tight" data-tour="st-pass">
          <label class="meta2" for="prefPass">My pass mark (percent)</label>
          <input class="search" type="number" id="prefPass" min="50" max="100" inputmode="numeric" value="${passMark()}">
          <div class="meta small">The score a sitting needs before a section can clear, for you alone. 90 is the
            standard and the default. Every cleared section keeps a record of the score and the mark it was cleared with.</div>
          <div class="meta small tealtxt" id="setmsg" role="status"></div>
        </div>
        <div class="stack tight" data-tour="st-unlock">
          ${toggle('prefUnlock', unlockedAll(), 'Let me study any section, in any order')}
          <div class="meta small">Locked order is how the course is meant to be taken: one section until it is
            clear. Switch this on if you only want one particular area.</div>
        </div>
        <div class="stack tight" data-tour="st-repeat">
          ${toggle('prefRepeat', repeatBlockOn(), 'Hold me back for repeat misses')}
          <div class="meta small">On: a fact you have missed twice and not yet fixed keeps that section from
            clearing, even with a passing score. Off: your score alone clears it. Repeat misses still show
            up in your results and keep coming back in review either way.</div>
        </div>
      </div>
      <div class="card stack">
        <div class="label">Leaderboard</div>
        <div class="stack tight" data-tour="st-name">
          <label class="meta2" for="prefName">Leaderboard name</label>
          <div class="row">
            <input class="search" type="text" id="prefName" maxlength="24" autocomplete="nickname"
              placeholder="Name on the leaderboard" style="flex:1;min-width:0">
            <button class="btn ghost" id="prefNameSave" style="flex:0 0 auto">Save</button>
          </div>
          <div class="meta small" id="prefNameMsg" role="status">${NO_NAME}</div>
          <button class="btn quiet wide" id="prefNameClear" hidden>Remove my name</button>
          <div class="meta small">Only people who choose a name are listed. Other customers see only that name,
            never your email. 2 to 24 letters, numbers, spaces, dots or dashes. Remove my name takes you off
            the board; your progress stays.</div>
        </div>
        <div class="stack tight" data-tour="st-board">
          ${toggle('prefBoard', leaderboardOn(), 'Show the leaderboard')}
          <div class="meta small">The top five of each course (See all for ten), on its Study screen. This only hides it from you.</div>
        </div>
      </div>
      <div class="card stack tight">
        <div class="label">Help</div>
        <a class="btn quiet wide" href="#/suggest" style="text-decoration:none" data-tour="st-suggest">Suggestions</a>
        <button class="btn quiet wide" id="replaytour" data-tour="st-tour">Replay the tour</button>
      </div>
      <div class="card stack tight">
        <div class="label">Your password</div>
        <div class="stack tight" data-tour="st-account">
          <input class="search" type="password" id="pwNew" placeholder="New password, at least 8 characters"
            autocomplete="new-password" autocapitalize="none" spellcheck="false">
          <input class="search" type="password" id="pwAgain" placeholder="Type it again"
            autocomplete="new-password" autocapitalize="none" spellcheck="false">
          <button class="btn ghost wide" id="pwSave">Change my password</button>
          <div class="meta small tealtxt" id="pwMsg" role="status"></div>
          <div class="meta small">One password covers the Updated side, the books and the Archive.</div>
        </div>
      </div>
      <div id="ownerslot"></div>
    </div>`;
  window.scrollTo(0, 0);
  const $ = (id) => el.querySelector(`#${id}`);
  const flip = (b) => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); return on; };
  $('back').onclick = () => go(back || '#/');
  $('replaytour').onclick = () => startTour(go);
  $('pwSave').onclick = async () => {
    const a = $('pwNew').value;
    if (a.length < 8) { $('pwMsg').textContent = 'At least 8 characters.'; return; }
    if (a !== $('pwAgain').value) { $('pwMsg').textContent = 'Those two do not match.'; return; }
    $('pwSave').disabled = true;
    $('pwMsg').textContent = 'Changing...';
    try {
      await changePassword(a);
      $('pwNew').value = '';
      $('pwAgain').value = '';
      $('pwMsg').textContent = 'Done. Use the new one next time you sign in.';
    } catch (e) { $('pwMsg').textContent = navigator.onLine ? e.message : 'Needs a connection. Try again on signal.'; }
    $('pwSave').disabled = false;
  };
  // The owner's card: added only for a master account; the functions behind it refuse
  // everyone else regardless.
  rpc('is_master').then((m) => {
    if (m !== true || !$('ownerslot')) return;
    $('ownerslot').outerHTML = `<div class="card stack tight" id="ownercard">
        <div class="label">Owner</div>
        <a class="btn quiet wide" href="#/customers" style="text-decoration:none">Customers: add, revoke, devices</a>
        <a class="btn quiet wide" href="#/controls" style="text-decoration:none">App switches: sign-ups, PDF, read first</a>
        <a class="btn quiet wide" href="#/activity" style="text-decoration:none">Activity</a>
        <a class="btn quiet wide" href="#/ownerboard" style="text-decoration:none">My leaderboard</a>
        <a class="btn quiet wide" href="#/suggestions" id="inboxlink" style="text-decoration:none">Suggestions inbox</a>
      </div>`;
    newSuggestions().then((n) => { if ($('inboxlink')) $('inboxlink').textContent = inboxLabel(n); });
  }).catch(() => {});
  // The name on file, from this person's own profiles row (RLS profiles_self).
  db(`profiles?select=display_name&id=eq.${encodeURIComponent(currentUserId())}`).then((rows) => {
    const name = Array.isArray(rows) ? String(rows[0]?.display_name ?? '').trim() : '';
    if (!name || !$('prefName')) return;
    if (!$('prefName').value) $('prefName').value = name;
    $('prefNameMsg').textContent = `You appear as ${name}.`;
    $('prefNameClear').hidden = false;
  }).catch(() => {});
  $('prefNameSave').onclick = async () => {
    const name = $('prefName').value.trim();
    if (!name) { $('prefNameMsg').textContent = 'Type a name first.'; return; }
    $('prefNameSave').disabled = true;
    try {
      const r = await rpc('set_display_name', { p_name: name });
      $('prefName').value = r?.name ?? name;
      $('prefNameMsg').textContent = `You appear as ${r?.name ?? name}.`;
      $('prefNameClear').hidden = false;
      forgetBoards();
    } catch (e) {
      $('prefNameMsg').textContent = navigator.onLine ? e.message : 'Needs a connection. Try again on signal.';
    }
    $('prefNameSave').disabled = false;
  };
  // Owner, 3 Dec 2026: people can take their name off the board (clear_display_name, 036).
  $('prefNameClear').onclick = async () => {
    $('prefNameClear').disabled = true;
    try {
      await rpc('clear_display_name');
      $('prefName').value = '';
      $('prefNameMsg').textContent = `Name removed. ${NO_NAME}`;
      $('prefNameClear').hidden = true;
      forgetBoards();
    } catch (e) {
      $('prefNameMsg').textContent = navigator.onLine ? e.message : 'Needs a connection. Try again on signal.';
    }
    $('prefNameClear').disabled = false;
  };
  $('prefBoard').onclick = function () { setPref('leaderboard', flip(this)); forgetBoards(); };
  $('prefSpeak').onclick = function () { setSpeak(flip(this)); };
  $('prefUnlock').onclick = function () { setPref('unlockAll', flip(this)); };
  $('prefRepeat').onclick = function () { setPref('repeatMissBlock', flip(this)); };
  // Clamped 50-100 on the way in, exactly as pwa (app.js:1965), so a typo can neither
  // make sections free nor make them impossible.
  $('prefPass').onchange = function () {
    const n = Math.min(100, Math.max(50, Number(this.value) || 90));
    this.value = n;
    setPref('passMark', n);
    $('setmsg').textContent = `Pass mark ${n}%.`;
  };
}
