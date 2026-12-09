/* The welcome tour's script (run by tour.js): every step in order, and the sample
   screens the tour draws itself for the parts that must never touch a study record
   (a test, its results, the mock exam). Built from the approved demo,
   docs/mockups/tour-demo.html, over the real screens.

   A step: { id, where, title, text, el, sub, tap, wait, onTap, onNext, stopAudio, last }
   - el: the data-tour hook to light (null: a bubble on its own). sub narrows it to a
     child (the first row of a list). Every match of el is lit as one area.
   - tap: 'nav'  the person taps the real thing and the app really navigates;
          'real' the person taps the real thing and stays on the screen (Play, speed);
          'self' the tour catches the tap and does the work itself (sample screens);
          absent: a Next button.
   - wait: how long to wait for el to appear (a screen still loading); a step whose
     element never appears is skipped, so content that differs per person never
     strands anyone.
   - title / text may be functions, read when the step shows: what a person's screen
     holds (an Up next, a paused test, nothing left) is only known once it has drawn,
     and a first sync can change it after the tour has started.
   - onlyIfMissing: id  shown only when that step's element was not there (the other way
     to do the same thing); not counted in "N of M".
     onlyIfShown: id    shown only when that step was.
   build(ctx) leaves out what does not apply to this person (no Book 1). */

import { esc, ICONS } from './view.js';

const KEYS = 'ABCD';

/* ------------------------------------------------------------- sample screens */

const SAMPLE_TAG = '<div class="tour-sampletag">Sample · nothing here is saved</div>';

/** A test question, drawn like quiz.js, from a real question of the policy being shown. */
export function sampleQuiz(q, title) {
  return `${SAMPLE_TAG}<div class="qhead">
      <div class="track" aria-hidden="true"><i style="flex:1"></i><b style="flex:27"></b></div>
      <div class="qline"><span>${esc(title)}</span><span>Q1 of 28 · 0 right</span></div>
    </div>
    <div class="stack tight">
      <div class="stem">${esc(q.stem)}</div>
      ${q.choices.map((c, n) => `<button class="choice" data-n="${n}" ${n === q.answer ? 'data-tour="q-right"' : ''}>
        <span class="k">${KEYS[n]}</span><span>${esc(c)}</span></button>`).join('')}
      <div class="feedback" data-tour="q-why" hidden><b class="ok">Correct.</b> ${esc(q.why || '')}
        ${q.cite ? `<div class="cite">"${esc(q.cite)}"</div>
          <span class="citelink">Read it in the policy ›</span>` : ''}</div>
    </div>
    <div class="qfoot">
      <button class="iconbtn" data-tour="q-pause" aria-label="Pause">${ICONS.pause}</button>
      <button class="btn big" style="flex:1" data-tour="q-next">Next question</button>
    </div>`;
}

/** Shows the right answer and its reason on the sample question. */
export function revealAnswer(root) {
  root.querySelector('[data-tour="q-right"]')?.classList.add('right');
  root.querySelectorAll('.choice').forEach((b) => { b.disabled = true; });
  const why = root.querySelector('[data-tour="q-why"]');
  if (why) why.hidden = false;
}

export function sampleResult(title) {
  return `${SAMPLE_TAG}<div class="top"><h1>Test finished</h1></div>
    <div class="stack" style="margin-top:8px">
      <div class="card"><div class="meta">${esc(title)}</div>
        <div class="score" style="margin-top:10px">93%</div>
        <div class="meta" style="margin-top:8px">26 of 28 on this policy. Pass mark 90%.</div></div>
      <div class="card focus"><div class="label">Passed</div>
        <div class="meta2" style="margin-top:4px">The next policy is now unlocked.</div></div>
      <div class="row" data-tour="r-btns">
        <button class="btn">Start next</button><button class="btn ghost">Back to Study</button>
      </div>
    </div>`;
}

/** The inside of a mock exam, drawn like mock-exam.js, with a real question. */
export function sampleMock(q) {
  return `${SAMPLE_TAG}<div class="stack">
      <div class="card"><div class="row between">
        <span class="meta">Question 1 of 100 · 0 answered</span><span class="mx-clock">2:29:41</span></div>
        <div class="minibar"><i style="width:0"></i></div></div>
      <div class="stem">${esc(q.stem)}</div>
      <div class="stack tight">${q.choices.map((c, n) => `<button class="choice"><span class="k">${KEYS[n]}</span><span>${esc(c)}</span></button>`).join('')}</div>
      <div class="row" data-tour="m-ctl"><button class="btn quiet" disabled>Back</button><button class="btn">Next</button></div>
      <div class="row" data-tour="m-ctl"><button class="btn quiet">Mark for later</button><button class="btn quiet">Answer sheet</button></div>
      <div class="card stack" data-tour="m-turnin"><div class="label">On the answer sheet</div>
        <button class="btn">Turn in the exam</button><button class="btn quiet">Keep working</button></div>
    </div>`;
}

/** Used when the course has no question to borrow (never expected, never fatal). */
export const FALLBACK_Q = {
  stem: 'Which tab holds the full mock exam?', choices: ['Study', 'Exam', 'Read', 'Progress'], answer: 1,
  why: 'The Exam tab holds the timed mock exam.', cite: '',
};

/* ------------------------------------------------------------- the steps */

/** What the Study screen's top card is showing right now. */
function upNext() {
  if (document.getElementById('resume')) {
    return { title: 'Your paused test', text: 'You have a test on pause. Resume carries on where you stopped; End and score finishes it now.' };
  }
  if (document.getElementById('readfocus')) {
    return { title: 'Up next', text: 'The policy you\'re on. Start test, or Read · Listen first. Score your pass mark to unlock the next one. A paused test shows here with Resume and End and score.' };
  }
  return { title: 'All clear', text: 'Every policy is passed. Open any one below to read or revise it, or sit a mock exam.' };
}

/** The leaderboard card, as it shows for this person: named and listed, or not on it. */
function boardText() {
  const base = 'The top five of this course (See all shows ten): policies passed and average score. Only people who choose a leaderboard name are listed; others see only the name.';
  return document.querySelector('[data-lb="noname"]')
    ? `${base} You have no name yet, so you are not on it: Create a name takes you to Settings.`
    : `${base} Switch it off in Settings if you would rather not see it.`;
}

const NAV_WAIT = 9000;   // a screen that loads a course after a tap

/** The steps for this person. ctx (tour.js): { total, bookOpen, bookPdf, bookChapters }. */
export function build(ctx) {
  const S = [];
  const add = (s) => S.push(s);

  /* Home */
  add({ id: 'home-updated', where: 'Home', el: 'home-updated', title: 'Updated',
    text: `All ${ctx.total || 'the'} current directives, with questions written the way the exam asks. This is where you study now.` });
  add({ id: 'home-archive', where: 'Home', el: 'home-archive', title: 'Archive',
    text: ctx.returning
      ? 'The app you know: your original 80 policies and every score, exactly as you left them.'
      : 'The original app: 80 policies in their earlier versions. Study on Updated; the Archive is there for reference.' });
  add({ id: 'home-book1', where: 'Home', el: 'home-book1', title: 'Book 1',
    text: ctx.bookOpen
      ? 'The Task Force report: questions on every part, the whole report to read, and the whole thing narrated.'
      : 'The Task Force report. Its questions, the whole report and the narration open here once it is on your account.' });
  add({ id: 'home-soon', where: 'Home', el: 'home-soon', title: 'Books 2 and 3',
    text: 'Coming soon. They light up here as soon as they\'re ready, no update needed.' });
  add({ id: 'home-account', where: 'Home', el: 'home-account', title: 'Your account',
    text: 'Who\'s signed in and when you last synced. Settings (including your password) and Sign out live here.' });
  add({ id: 'home-suggest', where: 'Home', el: 'home-suggest', title: 'Suggestions',
    text: 'Ideas, problems, a question you think is wrong: write to us here. Replies show up on the same screen.' });
  add({ id: 'home-go', where: 'Home', el: 'home-updated', tap: 'nav', title: 'Let\'s go in', text: 'Tap Updated.' });

  /* Study tab */
  add({ id: 'study-switch', where: 'Study tab', el: 'study-switch', wait: NAV_WAIT, title: 'Switch',
    text: 'Takes you back to Home, to jump between Updated, Book 1 and the Archive.' });
  add({ id: 'study-ring', where: 'Study tab', el: 'study-ring', title: 'Your progress at a glance',
    text: 'How many policies you\'ve passed, how often you\'re right, and any repeat misses to fix.' });
  add({ id: 'study-next', where: 'Study tab', el: 'study-next', title: () => upNext().title, text: () => upNext().text });
  add({ id: 'study-board', where: 'Study tab', el: 'study-board', wait: 3000, title: 'Leaderboard', text: boardText });
  add({ id: 'study-list', where: 'Study tab', el: 'study-list', title: 'Every policy, by series',
    text: 'Passed (with your score), in focus or locked. Tap any one to open it.' });
  add({ id: 'study-read', where: 'Study tab', el: 'study-read', wait: 1500, tap: 'nav', title: 'Read and listen', text: 'Tap Read · Listen.' });
  add({ id: 'study-row', where: 'Study tab', el: 'study-list', sub: '[data-open]', tap: 'nav', onlyIfMissing: 'study-read',
    title: 'Open a policy', text: 'Tap this one to open it.' });

  /* Policy page */
  add({ id: 'p-back', where: 'Policy page', el: 'p-back', wait: NAV_WAIT, title: 'Back to the list',
    text: '‹ All policies goes back. Its status (passed, in focus, locked) shows on the right.' });
  add({ id: 'p-play', where: 'Policy page', el: 'p-play', wait: 1200, tap: 'real', title: 'Listen',
    text: 'Tap Play. The narration keeps going with the screen off.' });
  add({ id: 'p-audio', where: 'Policy page', el: 'p-audio', onlyIfShown: 'p-play', title: 'Player controls',
    text: 'Drag the bar to jump. -15s and +30s skip back and ahead. Stop ends it and forgets the place. Play becomes Pause.' });
  add({ id: 'p-speed', where: 'Policy page', el: 'p-speed', onlyIfShown: 'p-play', tap: 'real', title: 'Speed',
    text: 'Tap the speed to cycle 1x, 1.25x, 1.5x, 0.75x. (We\'ll put yours back after the tour.)' });
  add({ id: 'p-noaudio', where: 'Policy page', el: 'p-audio', onlyIfMissing: 'p-play', title: 'Listen',
    text: 'Policies with narration have a player here: Play, -15s, +30s, Stop and speed. It keeps going with the screen off.' });
  add({ id: 'p-pdf', where: 'Policy page', el: 'p-pdf', wait: 4000, stopAudio: true, title: 'The original PDF',
    text: 'The department\'s own document, opened inside the app. Pinch to zoom; ‹ Back to reading returns here.' });
  add({ id: 'p-text', where: 'Policy page', el: 'p-text', wait: 4000, stopAudio: true, title: 'The text',
    text: 'The full policy, cleaned up for reading. Section numbers are in teal so you can match a question to its line.' });
  add({ id: 'p-start', where: 'Policy page', el: 'p-start', tap: 'self', stopAudio: true, title: 'Test yourself',
    text: 'Tap it. (This one is a sample: nothing is scored or saved.)', onTap: (api) => api.openSample('quiz') });
  add({ id: 'p-sample', where: 'Policy page', el: null, title: 'What a test looks like',
    text: 'Here is a sample question. Nothing is scored or saved.', onlyIfMissing: 'p-start', onNext: (api) => api.openSample('quiz') });

  /* Sample test */
  add({ id: 'q-right', where: 'Test · sample', el: 'q-right', tap: 'self', title: 'Answer',
    text: 'Exam wording, four options. Tap the right one (it\'s lit).', onTap: (api) => api.reveal() });
  add({ id: 'q-why', where: 'Test · sample', el: 'q-why', title: 'Why it\'s right',
    text: 'Right or wrong, you see the reason and the policy\'s own words. "Read it in" opens the policy at those words and pauses the test; Back to the question picks it up again.' });
  add({ id: 'q-pause', where: 'Test · sample', el: 'q-pause', title: 'Pause',
    text: 'Stop any time. Your place is kept; Resume it from Study, or End and score it.' });
  add({ id: 'q-next', where: 'Test · sample', el: 'q-next', tap: 'self', title: 'Next',
    text: 'Tap Next question. (We\'ll skip to the end of this one.)', onTap: (api) => api.openSample('result') });
  add({ id: 'r-btns', where: 'Results · sample', el: 'r-btns', title: 'After a test',
    text: 'Your score. Passed? Start next. Not yet? Test again. Or go Back to Study.' });
  add({ id: 'tabs', where: '', el: null, title: 'Now the tabs',
    text: 'Every course has four tabs along the bottom: Study, Exam, Read and Progress.', onNext: (api) => api.closeSample() });

  /* Exam tab */
  add({ id: 'tab-exam', where: 'Tabs', el: 'tab-exam', tap: 'nav', title: 'Exam', text: 'Tap Exam.' });
  add({ id: 'e-intro', where: 'Exam tab', el: 'e-intro', wait: NAV_WAIT, title: 'Full mock exam',
    text: 'Built like the real one: 100 questions, 2½ hours, nothing marked until you turn it in. The clock keeps running if you close the app. It never clears or locks a policy.' });
  add({ id: 'e-past', where: 'Exam tab', el: 'e-past', wait: 600, title: 'Past exams', text: 'Your last five mock exams, with the score.' });
  add({ id: 'e-start', where: 'Exam tab', el: 'e-start', tap: 'self', title: 'Look inside',
    text: 'Tap Start the exam. (Just a peek: no clock starts and nothing is saved.)', onTap: (api) => api.openSample('mock') });
  add({ id: 'm-ctl', where: 'Mock exam', el: 'm-ctl', title: 'Move around',
    text: 'Back and Next. Mark for later flags a question to come back to. Answer sheet shows every question, answered or marked, and jumps to any one.' });
  add({ id: 'm-turnin', where: 'Mock exam', el: 'm-turnin', title: 'Turn in',
    text: 'On the answer sheet, when you\'re done. It asks you to confirm, then shows your score, where you lost points and every miss.',
    onNext: (api) => api.closeSample() });

  /* Read tab */
  add({ id: 'tab-read', where: 'Tabs', el: 'tab-read', tap: 'nav', title: 'Read', text: 'Tap Read.' });
  add({ id: 'rl-search', where: 'Read tab', el: 'rl-search', wait: NAV_WAIT, title: 'Find a policy',
    text: 'Type a number or a word to find it fast.' });
  add({ id: 'rl-list', where: 'Read tab', el: 'rl-list', title: 'Every policy',
    text: `All ${ctx.total || 'of them'}, open to read and listen even if the test is still locked.` });

  /* Progress tab */
  add({ id: 'tab-progress', where: 'Tabs', el: 'tab-progress', tap: 'nav', title: 'Progress', text: 'Tap Progress.' });
  add({ id: 'g-stats', where: 'Progress tab', el: 'g-stats', wait: NAV_WAIT, title: 'Your numbers',
    text: 'Passed, right overall, and repeat misses: questions you\'ve got wrong more than once.' });
  add({ id: 'g-mocks', where: 'Progress tab', el: 'g-mocks', wait: 600, title: 'Mock exam history', text: 'Every mock score in one place.' });
  add({ id: 'g-list', where: 'Progress tab', el: 'g-list', title: 'Policy by policy',
    text: 'Your best score, how much of each one you\'ve answered, and exactly which points you keep missing.' });
  add({ id: 'g-reset', where: 'Progress tab', el: 'g-reset', title: 'Start over',
    text: 'Clears this course only, on every device. It asks first. The Archive and Book 1 are never touched.' });
  add({ id: 'g-settings', where: 'Progress tab', el: 'g-settings', tap: 'nav', title: 'Settings', text: 'Tap Settings.' });

  /* Settings (explained, never flipped) */
  add({ id: 'st-speak', where: 'Settings', el: 'st-speak', wait: NAV_WAIT, title: 'Read aloud',
    text: 'Your phone reads each question and answer out loud. Off unless you switch it on.' });
  add({ id: 'st-pass', where: 'Settings', el: 'st-pass', title: 'Your pass mark', text: '90% is the standard. Set yours anywhere from 50 to 100.' });
  add({ id: 'st-unlock', where: 'Settings', el: 'st-unlock', title: 'Study any section',
    text: 'Off: policies unlock in order. On: jump to any one you want.' });
  add({ id: 'st-repeat', where: 'Settings', el: 'st-repeat', title: 'Repeat misses',
    text: 'On: a fact you have missed twice keeps that policy from clearing until you fix it. Off: your score alone clears it.' });
  add({ id: 'st-name', where: 'Settings', el: 'st-name', title: 'Your leaderboard name',
    text: 'Type a name and Save to appear on the leaderboard. Only people who choose a name are listed, and other customers see only that name, never your email. Remove my name takes you off again; your progress stays.' });
  add({ id: 'st-board', where: 'Settings', el: 'st-board', title: 'Show the leaderboard',
    text: 'On: each course shows its top five (See all for ten) on the Study screen. Off hides it from you.' });
  add({ id: 'st-suggest', where: 'Settings', el: 'st-suggest', title: 'Suggestions',
    text: 'The same Suggestions screen as on Home: write to us, and read the replies.' });
  add({ id: 'st-tour', where: 'Settings', el: 'st-tour', title: 'Replay the tour', text: 'See this walkthrough again any time.' });
  add({ id: 'st-account', where: 'Settings', el: 'st-account', title: 'Your password',
    text: 'Change your password right here. One sign-in covers the whole app, Archive included.' });
  add({ id: 'st-back', where: 'Settings', el: 'st-back', tap: 'nav', title: 'Back', text: 'Tap ‹ Back.' });

  /* Book 1 */
  if (ctx.bookOpen) {
    add({ id: 'tab-study', where: 'Tabs', el: 'tab-study', wait: NAV_WAIT, tap: 'nav', title: 'One more thing', text: 'Tap Study.' });
    add({ id: 'study-home', where: 'Study tab', el: 'study-switch', wait: NAV_WAIT, tap: 'nav', title: 'Switch', text: 'Tap switch to go Home.' });
    add({ id: 'home-book', where: 'Home', el: 'home-book1', wait: NAV_WAIT, tap: 'nav', title: 'Book 1', text: 'Tap Book 1.' });
    add({ id: 'book-study', where: 'Book 1', el: 'study-next', wait: NAV_WAIT, title: 'Book 1 works the same',
      text: 'Each pillar of the report is studied like a policy: Up next, Start test, Read · Listen, and the same four tabs.' });
    if (ctx.bookPdf || ctx.bookChapters) {
      add({ id: 'book-whole', where: 'Book 1', el: 'book-whole', wait: 4000, title: 'The whole report',
        text: 'Every page and every chapter, not only the pillars.' });
    }
    if (ctx.bookPdf) {
      add({ id: 'book-pdf', where: 'Book 1', el: 'book-pdf', title: 'Read the whole report',
        text: 'The full report as a PDF. It downloads once, then opens on this phone, offline too.' });
    }
    if (ctx.bookChapters) {
      add({ id: 'book-listen', where: 'Book 1', el: 'book-listen', tap: 'nav', title: 'Listen to the whole report', text: 'Tap Listen to the whole report.' });
      add({ id: 'l-player', where: 'Whole report', el: 'l-player', wait: NAV_WAIT, title: 'One player, every chapter',
        text: 'Play, skip and speed work as on a policy. ‹ Previous chapter and Next chapter › move through the book, and the next chapter follows on by itself.' });
      add({ id: 'l-chapters', where: 'Whole report', el: 'l-chapters', title: 'Chapters',
        text: 'Tap any chapter to play it. Each downloads when you play it; it starts where you last stopped.' });
    }
  }
  add({ id: 'done', where: '', el: null, last: true, title: 'You\'re all set',
    text: 'That\'s every button and tab. Your progress syncs across your devices. Good luck on the exam.' });
  return S;
}
