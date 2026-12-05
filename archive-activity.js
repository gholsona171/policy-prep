/* Time in use on the Archive side, for the owner's records. The same rules as the new
   app's activity.js: on screen AND touched in the last 2 minutes or narration / read-aloud
   playing; sent to log_activity() as side 'archive' about once a minute and when the app
   is hidden or left. Shows nothing and never throws.

   Standalone on purpose (no imports): the Archive is the live app as it is, and this file
   is the only thing added to it, by one script tag that tools/build.mjs writes into
   archive/index.html. It reads the Archive's stored sign-in but never refreshes it (the
   Archive does that itself; two refreshers could sign the person out), so while the
   stored token is stale the seconds wait in memory (at most 5 minutes' worth).
   tools/build.mjs swaps SESSION_KEY for the test copy's. The core below is word for word
   app/activity.js's createTracker(); tools/test-activity.mjs fails if they drift. */

const SESSION_KEY = 'policy-prep-session';
const DEVICE_KEY = 'policy-prep-device';
const SUPABASE_URL = 'https://xmbiqxdozrysvoqxdbns.supabase.co';
const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhtYmlxeGRvenJ5c3ZvcXhkYm5zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcyNTc1NTQsImV4cCI6MjEwMjgzMzU1NH0.OrJBNy0LZ1AOqJYiAKDgFUA-uEJuELdaVZX_QvqwKVI';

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

/* The Archive's screens (pwa/app.js `screens`): the one without .hide is on show. */
const SCREENS = ['auth', 'home', 'quiz', 'result', 'stats', 'read', 'pdf', 'settings', 'practice', 'extras', 'suggest', 'newpass'];
function currentScreen() {
  try {
    for (const s of SCREENS) {
      const el = document.getElementById(s);
      if (el && !el.classList.contains('hide')) return s;
    }
  } catch (e) { /* fall through */ }
  return 'other';
}

function stored(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

async function send(body, leaving) {
  let s = null;
  try { s = JSON.parse(stored(SESSION_KEY)); } catch (e) { s = null; }
  if (!s || !s.access_token || !(s.expires_at && Date.now() < s.expires_at - 30000)) return false;
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${s.access_token}`,
    'Content-Type': 'application/json',
  };
  const device = stored(DEVICE_KEY);
  if (device) headers['x-device-id'] = device;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/log_activity`, {
    method: 'POST', keepalive: true, headers, body: JSON.stringify(body),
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

try {
  const tracker = createTracker({
    doc: document,
    win: window,
    now: () => Date.now(),
    setInterval: (f, ms) => setInterval(f, ms),
    clearInterval: (t) => clearInterval(t),
    uuid: newId,
    send: (body, leaving) => send(body, leaving).catch(() => false),
  });
  const where = () => {
    try {
      const screen = currentScreen();
      // The sign-in and new-password screens are not use of the app.
      if (screen !== 'auth' && screen !== 'newpass') tracker.set({ side: 'archive', screen });
    } catch (e) { /* never */ }
  };
  where();
  setInterval(where, 5000);
  document.addEventListener('click', () => setTimeout(where, 0), { capture: true, passive: true });
} catch (e) { /* never into the Archive */ }
