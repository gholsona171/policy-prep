/* Listen aloud, ported from pwa/app.js (armAudio, paintAudio, loadAudio, audioPlayPause,
   audioSkip, audioStop, audioRemember, audioSession, audioPosition, the trace and
   client_errors reports 720-760 and the element wiring 1851-1897), built around tracks
   so one player serves a policy, a pillar, or a book read chapter after chapter.

   A track (media.js) is one narration file: policyTrack for a policy or pillar,
   chapterTrack for a chapter of a book. It is downloaded only when Play is pressed,
   kept in the media cache under its listen/ address, and streamed back by sw.js in
   byte ranges (Apple's player needs ranges; fed a blob, an iPad sat at "playing" with
   its clock frozen). A sliver of silence played inside the tap unlocks the element on
   iOS, so the real file can arrive whenever it arrives. One <audio> element lives
   outside the screens (index.html), so playback carries on across the app.

   Places are kept in the personal prefs like pwa's: audioPos per track, audioSpeed,
   and for a book, the chapter last listened to (bookPlace). */

import { BUILD } from './config.js';
import { ICONS, esc } from './view.js';
import { reportError } from './report.js';
import { prefs, setPref } from './prefs.js';
import { fetchToCache, policyTrack } from './media.js';

const SPEEDS = [1, 1.25, 1.5, 0.75];
const SKIP_BACK = 15;
const SKIP_FWD = 30;
const HINT = 'Keeps playing with your screen locked - pocket the phone and go.';

const el = () => document.getElementById('policyaudio');
const $ = (id) => document.getElementById(id);
/* A context is one card's list: { id, spec, list: [track], i, album }. `current` is the
   card on screen; `playing` is the one loaded into the element (they differ once the
   user moves on while a chapter plays). */
let current = null;
let playing = null;
let audioFor = null;   // track key loaded into the element
let loadSeq = 0;       // a newer load, or a stop from another card, cancels a download in flight
let audioUrl = null;   // object URL in use when playing from memory
let seeking = false;
let pausedByUser = 0;
let playingFrom = null;
let audioTrace = [];
let audioT0 = 0;
const trace = (step) => { audioTrace.push(`${Math.round(performance.now() - audioT0)}ms ${step}`); };

const speed = () => SPEEDS[Number(prefs().audioSpeed) || 0] ?? 1;
const clock = (t) => `${Math.floor(t / 3600) ? `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}` : Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const trackNow = () => (current ? current.list[current.i] : null);
const say = (t) => { const m = $('audmsg'); if (m) m.textContent = t; };

/** The chapter `d` steps from `i` in a list of `n` (-1 previous, +1 next), or null at either end. */
/** The track now in the player (`<course>/<id>`), or null: read along follows it. */
export const narrationKey = () => audioFor;

export const stepChapter = (n, i, d) => (Number.isInteger(i) && i + d >= 0 && i + d < n ? i + d : null);

/** Where a book's list starts: the chapter last listened to (bookPlace), else the first. */
export const startChapter = (tracks, placeKey) => Math.max(0, tracks.findIndex((t) => t.k === placeKey));

const SILENCE = (() => {
  const n = 800;
  const b = new Uint8Array(44 + n);
  const v = new DataView(b.buffer);
  const tag = (at, s) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + n, true); tag(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  tag(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
})();

/** Draws the card from the element's real state. */
function paint() {
  const a = el();
  const t = trackNow();
  if (!a) return;
  paintFloat(a, !!audioFor && a.duration > 0);
  if (!$('audplay') || !t) return;
  const loaded = audioFor === t.k && a.duration > 0;
  $('audplay').textContent = loaded && !a.paused ? 'Pause' : loaded && a.currentTime > 1 ? 'Resume' : 'Play';
  for (const id of ['audseek', 'audback', 'audfwd', 'audstop']) $(id).disabled = !loaded;
  $('audseek').max = String(loaded ? Math.floor(a.duration) : 0);
  if (!seeking) $('audseek').value = String(loaded ? Math.floor(a.currentTime) : 0);
  $('audcur').textContent = clock(seeking ? Number($('audseek').value) : loaded ? a.currentTime : 0);
  $('auddur').textContent = loaded ? clock(a.duration) : '--:--';
  if ($('audtitle')) $('audtitle').textContent = t.title;
  if ($('audprev')) $('audprev').disabled = current.i === 0;
  if ($('audnext')) $('audnext').disabled = current.i >= current.list.length - 1;
  document.querySelectorAll('[data-chapter]').forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.chapter) === current.i)));
}

/* The floating player (Anton, 4 Dec 2026): reading along while listening, the Listen card
   scrolls away and pausing meant scrolling back up. Once narration has been started, a
   small bar with -15s, Play/Pause and +30s shows on every screen (the part's PDF
   included, Anton 5 Dec 2026) except while a Listen card is in view, until the narration
   is stopped. It is made once, at the end of <body> beside the <audio> element, outside
   the screens, so no screen redraw removes it. */
let cardOut = false;
let cardWatch = null;
/** The screen the hash names: 'read', 'pdf', 'test', ... ('' for Home and the like). */
const screenNow = () => (location.hash.match(/^#(?:\/book\/[^/]+)?\/([a-z]+)/) ?? [])[1] ?? '';
/** The bar belongs to the reading side only: a part's text, its PDF, a book's chapter
    list and report (Anton, 5 Dec 2026: not on a test, the exam, Home or the totals). */
const BAR_SCREENS = ['read', 'pdf', 'listen', 'report'];

function paintFloat(a, loaded) {
  const f = $('audfloat');
  if (!f) return;
  const card = document.querySelector('.listen');
  const show = loaded && BAR_SCREENS.includes(screenNow()) && (!card || cardOut) && (!a.paused || a.currentTime > 1);
  f.hidden = !show;
  if (!show) return;
  f.classList.toggle('withq', !!$('backq'));
  f.classList.toggle('overtabs', !!document.querySelector('main.with-tabs'));
  $('fplay').textContent = a.paused ? 'Play' : 'Pause';
  $('ftime').textContent = `${clock(a.currentTime)} / ${clock(a.duration)}`;
}

function watchdog(key) {
  const a = el();
  const pauses = pausedByUser;
  playingFrom = null;
  setTimeout(() => {
    const progressed = playingFrom !== null && a.currentTime - playingFrom > 0.5;
    if (audioFor !== key || pausedByUser !== pauses || progressed) return;
    trace(`watchdog: paused=${a.paused} t=${a.currentTime.toFixed(1)} ready=${a.readyState}`
      + ` net=${a.networkState} err=${a.error?.code ?? '-'} dur=${a.duration}`);
    say('The narration has not started. A report has been sent - tap Play to try again.');
    reportError(`audio did not start on ${key}`, audioTrace.join('\n'));
  }, 12000);
}

async function inMemory(res) {
  const blob = await res.clone().blob();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(new Blob([blob], { type: 'audio/mpeg' }));
  return audioUrl;
}

/** Loads and plays the track at ctx.i. `unlock`: still inside a tap (iOS). */
async function load(ctx, unlock = true) {
  const a = el();
  const t = ctx.list[ctx.i];
  const my = ++loadSeq;
  const onCard = () => current?.id === ctx.id;
  audioTrace = [];
  audioT0 = performance.now();
  const streamed = !!navigator.serviceWorker?.controller;
  trace(`tap, build ${BUILD}, ${streamed ? 'stream' : 'memory'}, ${t.k}`);
  if (unlock) {
    a.src = SILENCE;              // still inside the tap: this is the unlock
    a.play().then(() => trace('unlock played'), (e) => trace(`unlock refused ${e.name}`));
  }
  if (onCard() && $('audplay')) $('audplay').disabled = true;
  if (onCard()) say(t.bytes ? `Getting the narration (${Math.round(t.bytes / 1048576)} MB the first time)...` : 'Getting the narration...');
  let src;
  try {
    const res = await fetchToCache(t, (msg) => { if (onCard() && my === loadSeq) say(msg); });
    if (my !== loadSeq) return;   // something else was started or stopped meanwhile
    src = streamed ? t.url : await inMemory(res);
    trace(streamed ? 'on the device, streaming it' : 'copied to memory');
  } catch (e) {
    trace(`fetch failed ${e.message}`);
    if (onCard()) { say(e.message); if ($('audplay')) $('audplay').disabled = false; }
    return;
  }
  if (streamed) {
    // A stream that fails before a single sound falls back to memory, once.
    a.addEventListener('error', async () => {
      if (audioFor !== t.k || playingFrom !== null) return;
      trace('stream failed, playing from memory');
      a.src = await inMemory(await fetchToCache(t));
      a.play().catch(() => {});
    }, { once: true });
  }
  // Play straight away, never after waiting for metadata: iOS reads a file's length only after play().
  audioFor = t.k;
  playing = ctx;
  if (ctx.list.length > 1) setPref('bookPlace', { ...(prefs().bookPlace ?? {}), [ctx.spec.id]: t.k });
  const pos = Number((prefs().audioPos ?? {})[t.k]) || 0;
  if (pos > 5) a.addEventListener('loadedmetadata', () => { a.currentTime = pos - 3; }, { once: true });
  a.pause();                      // the unlocking silence stops before the swap
  a.src = src;
  a.defaultPlaybackRate = a.playbackRate = speed();
  session(ctx, t);
  if (onCard()) { say(HINT); if ($('audplay')) $('audplay').disabled = false; }   // before play(): on iOS that promise can stay pending
  paint();
  watchdog(t.k);
  trace('play() called');
  a.play().then(() => trace('play resolved'), (e) => {
    trace(`play refused ${e.name}`);
    if (onCard()) say(`Ready - tap Play to start. (${e.name})`);
  });
}

function playPause() {
  const t = trackNow();
  if (!t) return;
  const a = el();
  if (audioFor !== t.k) { load(current); return; }
  if (a.paused) {
    trace('play tapped again');
    watchdog(t.k);
    a.play().then(() => trace('play resolved'), (e) => {
      trace(`play refused on tap ${e.name}`);
      say(`This device would not start the audio (${e.name}).`);
      reportError(`audio play refused on tap: ${e.name}: ${e.message}`, audioTrace.join('\n'));
    });
  } else { pausedByUser++; a.pause(); }
}

function skip(seconds) {
  const a = el();
  if (!(a.duration > 0)) return;
  a.currentTime = Math.min(Math.max(0, a.currentTime + seconds), a.duration - 0.5);
  paint();
}

/** Stop is pause plus back to the start, and the saved place is forgotten. */
function stop() {
  const a = el();
  pausedByUser++;
  a.pause();
  if (a.duration > 0) a.currentTime = 0;
  if (audioFor) { const pos = { ...(prefs().audioPos ?? {}) }; delete pos[audioFor]; setPref('audioPos', pos); }
  paint();
}

/** Silences the narration from outside a card (the welcome tour, tour.js): pauses it and
    cancels a download still on its way, so nothing starts playing after the person has
    moved on. The saved place is left to the caller. */
export function stopNarration() {
  loadSeq++;
  pausedByUser++;
  const a = el();
  if (a) a.pause();
  if ($('audplay')) $('audplay').disabled = false;
  paint();
}

function remember() {
  const a = el();
  if (!audioFor || !(a.duration > 0)) return;
  const pos = { ...(prefs().audioPos ?? {}) };
  if (a.currentTime > a.duration - 20) delete pos[audioFor];
  else pos[audioFor] = Math.floor(a.currentTime);
  setPref('audioPos', pos);
}

/** Moves context `ctx` to chapter `i`; `play` loads it at once (`unlock` false when
    no tap is involved, e.g. the end of the previous chapter). */
function goTo(ctx, i, play, unlock = true) {
  if (!ctx || i === null || i < 0 || i >= ctx.list.length) return;
  const next = { ...ctx, i };
  if (current?.id === ctx.id) current = next;
  if (audioFor === next.list[i].k) { if (play && el().paused) playPause(); paint(); return; }
  pausedByUser++;
  el().pause();
  paint();
  if (play) load(next, unlock);
}

/** Lock screen and Control Center: title, play/pause, stop, skips, chapters, scrubber. */
function session(ctx, t) {
  if (!('mediaSession' in navigator)) return;
  const a = el();
  const ms = navigator.mediaSession;
  ms.metadata = new MediaMetadata({
    title: t.title, artist: 'Policy Prep', album: ctx.album,
    artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }],
  });
  const on = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* unsupported here */ } };
  on('play', () => a.play());
  on('pause', () => { pausedByUser++; a.pause(); });
  on('stop', () => stop());
  on('seekbackward', (d) => skip(-(d.seekOffset || SKIP_BACK)));
  on('seekforward', (d) => skip(d.seekOffset || SKIP_FWD));
  on('seekto', (d) => { a.currentTime = d.seekTime; paint(); });
  const many = ctx.list.length > 1;
  const step = (d) => () => { if (playing) goTo(playing, stepChapter(playing.list.length, playing.i, d), true, false); };
  on('previoustrack', many ? step(-1) : null);
  on('nexttrack', many ? step(1) : null);
}

function position() {
  if (!('mediaSession' in navigator)) return;
  const a = el();
  try {
    navigator.mediaSession.playbackState = audioFor && !a.paused ? 'playing' : 'paused';
    if (audioFor && a.duration > 0 && navigator.mediaSession.setPositionState) {
      navigator.mediaSession.setPositionState({ duration: a.duration, playbackRate: a.playbackRate, position: Math.min(a.currentTime, a.duration) });
    }
  } catch { /* a lock screen that cannot show position is not worth a crash */ }
}

function controls(many) {
  return `<input type="range" id="audseek" min="0" max="0" step="1" value="0" disabled aria-label="Position in the narration">
      <div class="row between small mutetxt"><span id="audcur">0:00</span><span id="auddur">--:--</span></div>
      <div class="audctl">
        <button class="btn quiet" id="audback" aria-label="Back 15 seconds">-15s</button>
        <button class="btn" id="audplay" data-tour="p-play">Play</button>
        <button class="btn quiet" id="audstop">Stop</button>
        <button class="btn quiet" id="audfwd" aria-label="Forward 30 seconds">+30s</button>
        <button class="btn quiet" id="audspeed" data-tour="p-speed" aria-label="Playback speed">${speed()}x</button>
      </div>
      ${many ? `<div class="row" data-tour="a-chapters"><button class="btn quiet" id="audprev">‹ Previous chapter</button>
        <button class="btn quiet" id="audnext">Next chapter ›</button></div>` : ''}
      <div class="meta small" id="audmsg">${HINT}</div>`;
}

/** Shows context `ctx` in `slot`. What is playing carries on if it belongs to this
    card (the same part, or a chapter of this book, which the card then shows); anything
    else stops, as opening another policy does in pwa (armAudio). */
function mount(slot, ctx) {
  const mine = audioFor ? ctx.list.findIndex((t) => t.k === audioFor) : -1;
  current = mine >= 0 ? { ...ctx, i: mine } : ctx;
  if (audioFor && mine < 0) {
    loadSeq++;
    const a = el();
    a.pause(); a.removeAttribute('src'); a.load();
    if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
    audioFor = null;
    playing = null;
  }
  const many = ctx.list.length > 1;
  slot.innerHTML = `<div class="card listen stack tight" data-tour="p-audio">
      <div class="label">Listen</div>
      ${many ? '<div class="strong" id="audtitle"></div>' : ''}
      ${controls(many)}</div>`;
  if (cardWatch) cardWatch.disconnect();
  cardOut = false;
  if ('IntersectionObserver' in window) {
    cardWatch = new IntersectionObserver(([e]) => { cardOut = !e.isIntersecting; paint(); });
    cardWatch.observe(slot.querySelector('.listen'));
  }
  $('audplay').onclick = playPause;
  $('audback').onclick = () => skip(-SKIP_BACK);
  $('audfwd').onclick = () => skip(SKIP_FWD);
  $('audstop').onclick = stop;
  $('audspeed').onclick = () => {
    const i = ((Number(prefs().audioSpeed) || 0) + 1) % SPEEDS.length;
    setPref('audioSpeed', i);
    el().defaultPlaybackRate = el().playbackRate = SPEEDS[i];
    $('audspeed').textContent = `${SPEEDS[i]}x`;
  };
  if (many) {
    $('audprev').onclick = () => goTo(current, stepChapter(current.list.length, current.i, -1), true);
    $('audnext').onclick = () => goTo(current, stepChapter(current.list.length, current.i, 1), true);
  }
  // Dragging shows where you would land; letting go is the jump.
  $('audseek').addEventListener('input', () => { seeking = true; paint(); });
  $('audseek').addEventListener('change', () => {
    if (el().duration > 0) el().currentTime = Number($('audseek').value);
    seeking = false;
    paint();
  });
  paint();
}

/** The Listen card of one part. Without narration: "Audio coming". */
export function mountAudio(slot, spec, p) {
  if (!slot) return;
  if (!p.hasAudio) {
    current = null;
    slot.innerHTML = `<div class="card audio" data-tour="p-audio"><div class="disc">${ICONS.audio}</div>
      <div><div class="strong" style="font-size:15px">Listen</div><div class="meta small">Audio coming. Reading works now.</div></div></div>`;
    return;
  }
  const t = policyTrack(spec, p);
  mount(slot, { id: t.k, spec, list: [t], i: 0, album: spec.book ? spec.name : 'Policy Prep' });
}

/** A book read chapter after chapter: the player in `slot`, the chapter list in
    `listEl`. Starts at the chapter last listened to. */
export function mountChapters(slot, listEl, spec, tracks, album) {
  if (!slot || !tracks.length) return;
  const start = startChapter(tracks, (prefs().bookPlace ?? {})[spec.id]);
  mount(slot, { id: `book:${spec.id}`, spec, list: tracks, i: start, album });
  if (listEl) {
    listEl.innerHTML = tracks.map((t, n) => `<button class="prow chapter" data-chapter="${n}" aria-current="${n === current.i}">
      <span class="t">${esc(t.title)}</span><span class="s">${t.bytes ? `${Math.round(t.bytes / 1048576)} MB` : ''}</span></button>`).join('');
    listEl.querySelectorAll('[data-chapter]').forEach((b) => { b.onclick = () => goTo(current, Number(b.dataset.chapter), true); });
    paint();
  }
}

/* The element's own events, wired once. At the end of a chapter the next one follows. */
function wire() {
  const a = el();
  if (!a) return;
  for (const ev of ['play', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'seeked', 'ratechange']) {
    a.addEventListener(ev, () => { paint(); position(); });
  }
  a.addEventListener('playing', () => { playingFrom = a.currentTime; if (audioFor) say(HINT); });
  a.addEventListener('seeked', () => { if (!a.paused) playingFrom = a.currentTime; });
  a.addEventListener('ended', () => {
    const next = playing ? stepChapter(playing.list.length, playing.i, 1) : null;
    if (!audioFor || next === null) return;
    const pos = { ...(prefs().audioPos ?? {}) }; delete pos[audioFor]; setPref('audioPos', pos);
    goTo(playing, next, true, false);
  });
  for (const ev of ['loadstart', 'loadedmetadata', 'canplay', 'playing', 'waiting', 'stalled', 'suspend', 'abort', 'emptied']) {
    a.addEventListener(ev, () => { if (audioTrace.length < 60) trace(`event ${ev}`); });
  }
  // A file the device cannot decode says so on the card and in the error table.
  a.addEventListener('error', () => {
    if (!audioFor) return;
    const code = a.error?.code;
    say(`This device could not play the narration (error ${code}).`);
    trace(`element error ${code}`);
    reportError(`audio element error ${code} on ${audioFor}: ${a.error?.message ?? ''}`, audioTrace.join('\n'));
  });
  a.addEventListener('timeupdate', () => { if (!audioFor) return; remember(); paint(); });
  // The floating bar, made and wired once. It only shows while narration is loaded, which
  // is the card's own track unless a later card has not taken it over yet.
  const bar = document.createElement('div');
  bar.className = 'floatplay';
  bar.id = 'audfloat';
  bar.hidden = true;
  bar.innerHTML = `<button class="btn quiet" id="fback" aria-label="Back 15 seconds">-15s</button>
    <button class="btn" id="fplay">Pause</button>
    <button class="btn quiet" id="ffwd" aria-label="Forward 30 seconds">+30s</button>
    <span class="ftime" id="ftime"></span>`;
  document.body.append(bar);
  $('fplay').onclick = () => {
    if (trackNow()?.k === audioFor) playPause();
    else if (a.paused) a.play().catch(() => {});
    else { pausedByUser++; a.pause(); }
  };
  $('fback').onclick = () => skip(-SKIP_BACK);
  $('ffwd').onclick = () => skip(SKIP_FWD);
  // A new screen (the part's PDF, another tab) decides whether the bar shows: repaint once
  // it has been drawn.
  // A test or the exam stops the narration: nobody listens while answering.
  window.addEventListener('hashchange', () => {
    if (['test', 'exam'].includes(screenNow()) && audioFor && !a.paused) { pausedByUser++; a.pause(); }
    setTimeout(paint, 60); setTimeout(paint, 600);
  });
}
wire();
