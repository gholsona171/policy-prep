/* Time in use, for the owner's records. Counts only time the app is on screen AND in use:
   touched (pointer, touch, key, scroll) in the last 2 minutes, or narration / any media
   or read-aloud playing. Sends the seconds to log_activity() about once a minute, and
   when the app is hidden or left (fetch keepalive). Shows nothing, never throws into
   the app, never blocks it.

   One session id per app-open per side; a new one when the side changes or after the
   app was hidden for more than 30 minutes. Unsent seconds (offline) wait in memory for
   the next send, at most 120 per call and at most 5 minutes in all.

   The core, createTracker(), is kept word for word in archive-activity.js (the archive
   cannot import); tools/test-activity.mjs fails if the two copies drift apart. */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { session, authToken, deviceId } from './supa.js';

/* ---- core: begin (identical in archive-activity.js) ---- */
function createTracker(env) {
  const TICK = 15000;            // how often in-use time is counted
  const FLUSH_EVERY = 60000;     // how often it is sent
  const IDLE = 120000;           // a touch counts for 2 minutes
  const CAP = 120;               // seconds per call (the server caps there too)
  const KEEP = 300;              // unsent seconds kept at most (offline)
  const GAP = 30 * 60000;        // hidden longer than this: a new session
  const SIDES = ['updated', 'book1', 'book2', 'archive', 'home'];
  let side = null;
  let screen = 'other';
  let id = null;
  let pendingMs = 0;             // counted, not yet queued
  let queue = [];                // [{ p_id, p_side, p_screen, p_seconds }] waiting to send
  let lastInput = -Infinity;
  let lastTick = env.now();
  let lastFlush = env.now();
  let hiddenAt = null;
  let timer = null;
  let wired = false;

  const visible = () => env.doc.visibilityState === 'visible';
  function playing() {
    try {
      const media = env.doc.querySelectorAll('audio, video');
      for (let i = 0; i < media.length; i++) if (!media[i].paused && !media[i].ended) return true;
      return !!(env.win.speechSynthesis && env.win.speechSynthesis.speaking);
    } catch (e) { return false; }
  }
  const queued = () => queue.reduce((n, b) => n + b.p_seconds, 0);
  function enqueue(body) {
    if (!body.p_id || body.p_seconds < 1) return;
    const same = queue.find((b) => b.p_id === body.p_id && b.p_screen === body.p_screen);
    if (same) same.p_seconds += body.p_seconds; else queue.push({ ...body });
    let over = queued() - KEEP;   // too much waiting: drop the oldest first
    while (over > 0 && queue.length) {
      const cut = Math.min(over, queue[0].p_seconds);
      queue[0].p_seconds -= cut; over -= cut;
      if (queue[0].p_seconds < 1) queue.shift();
    }
  }
  /* Moves the whole seconds counted so far into the queue, under the current session. */
  function bank() {
    const secs = Math.floor(pendingMs / 1000);
    if (secs < 1 || !id) return;
    pendingMs -= secs * 1000;
    enqueue({ p_id: id, p_side: side, p_screen: screen, p_seconds: secs });
  }
  function tick(wasVisible) {
    const t = env.now();
    const dt = Math.min(Math.max(t - lastTick, 0), TICK * 2);
    lastTick = t;
    const shown = wasVisible === undefined ? visible() : wasVisible;
    if (side && shown && (t - lastInput <= IDLE || playing())) pendingMs = Math.min(pendingMs + dt, KEEP * 1000);
    if (t - lastFlush >= FLUSH_EVERY) flush(false);
  }
  function flush(leaving) {
    lastFlush = env.now();
    bank();
    const out = [];
    for (const b of queue) {
      const n = Math.min(b.p_seconds, CAP);
      out.push({ ...b, p_seconds: n });
      b.p_seconds -= n;
    }
    queue = queue.filter((b) => b.p_seconds >= 1);
    for (const body of out) {
      const back = () => enqueue(body);
      let p;
      try { p = env.send(body, leaving); } catch (e) { p = Promise.resolve(false); }
      Promise.resolve(p).then((ok) => { if (!ok) back(); }, back);
    }
  }
  function run() { if (!timer) timer = env.setInterval(() => { try { tick(); } catch (e) { /* never */ } }, TICK); }
  function halt() { if (timer) { env.clearInterval(timer); timer = null; } }
  function onInput() { lastInput = env.now(); }
  function onVisibility() {
    try {
      if (visible()) {
        if (hiddenAt !== null && env.now() - hiddenAt > GAP) { bank(); id = env.uuid(); }
        hiddenAt = null;
        lastTick = env.now();
        run();
      } else {
        tick(true);   // the time up to this moment was on screen
        flush(true);
        hiddenAt = env.now();
        halt();
      }
    } catch (e) { /* never */ }
  }
  function onLeave() { try { tick(); flush(true); } catch (e) { /* never */ } }
  function wire() {
    if (wired) return;
    wired = true;
    const opts = { capture: true, passive: true };
    for (const type of ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll']) {
      env.doc.addEventListener(type, onInput, opts);
    }
    env.doc.addEventListener('visibilitychange', onVisibility);
    env.win.addEventListener('pagehide', onLeave);
    if (visible()) run(); else hiddenAt = env.now();
  }
  /** Where the person is now. A side change ends the old session and starts a new one. */
  function set(where) {
    try {
      const s = SIDES.includes(where && where.side) ? where.side : null;
      const sc = String((where && where.screen) || 'other').slice(0, 40);
      if (!s) return;
      wire();
      if (s === side && sc === screen) return;
      tick();   // the time so far belongs to where the person was
      bank();
      if (s !== side || !id) id = env.uuid();
      side = s;
      screen = sc;
      flush(false);
    } catch (e) { /* never */ }
  }
  return { set, tick, flush, state: () => ({ side, screen, id, pendingMs, queue: queue.map((b) => ({ ...b })) }) };
}
/* ---- core: end ---- */

export { createTracker };

/** Sends one call. Resolves true when the server took it. Never refreshes the sign-in
    while the page is being left (that needs a round trip the page may not get). */
async function send(body, leaving) {
  const s = session();
  if (!s || !s.access_token) return false;
  let token = s.access_token;
  if (!(s.expires_at && Date.now() < s.expires_at - 60000)) {
    if (leaving) return false;
    token = await authToken();
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/log_activity`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-device-id': deviceId(),
    },
    body: JSON.stringify(body),
  });
  return res.ok;
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let tracker = null;

/** Starts counting (once per page) and says where the person is. */
export function startActivity(where) {
  try {
    if (!tracker) {
      tracker = createTracker({
        doc: document,
        win: window,
        now: () => Date.now(),
        setInterval: (f, ms) => setInterval(f, ms),
        clearInterval: (t) => clearInterval(t),
        uuid: newId,
        send: (body, leaving) => send(body, leaving).catch(() => false),
      });
    }
    tracker.set(where);
  } catch (e) { /* never into the app */ }
}

/** Call on every route change: { side: 'updated' | 'book1' | 'book2' | 'home', screen }. */
export function setActivity(where) {
  try {
    if (!tracker) startActivity(where); else tracker.set(where);
  } catch (e) { /* never into the app */ }
}
