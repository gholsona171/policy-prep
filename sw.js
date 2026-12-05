/* Offline shell for the new app (home, Updated, books), ported from pwa/sw.js.
   Course content lives in IndexedDB (content-cache.js); downloaded narration and a
   book's whole-report PDF live in AUDIO_CACHE (media.js) and are served from here in
   byte ranges (see ranged below).

   archive/ (the live app as it is today) sits inside this worker's scope with its own
   worker and its own caches. This worker never answers anything under archive/, and
   only ever deletes old copies of its OWN shell, so neither can break the other.
   Prod: the shell cache is 'policy-prep-b<BUILD>', which purges the old live app's
   'policy-prep-b49' on activation; the archive's cache is 'policy-prep-archive-b..',
   which this prefix does not match.

   tools/build.mjs rewrites the ENV line for dist/prod; tools/check-shell.mjs fails if
   SHELL and the folder disagree or if these names drift from config.js. */
const ENV = 'prod';
const BUILD = 118;
const NAMES = {
  test: { shell: 'pptest-shell-', audio: 'pptest-audio-v1' },
  prod: { shell: 'policy-prep-b', audio: 'pp2-audio-v1' },
};
const CACHE = `${NAMES[ENV].shell}${BUILD}`;
const AUDIO_CACHE = NAMES[ENV].audio;
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'ui.css',
  'app.js', 'audio.js', 'readalong.js', 'auth.js', 'choice-mix.js', 'cite-find.js', 'config.js', 'content-cache.js', 'data.js', 'engine.js', 'home.js',
  'media.js', 'media-lru.js', 'misses.js', 'mock-exam.js', 'model.js', 'pdfview.js', 'prefs.js', 'progress.js',
  'quiz.js', 'read.js', 'report.js', 'settings.js', 'signin.js', 'store.js', 'study.js', 'supa.js',
  'sync.js', 'view.js', 'wholebook.js', 'tour.js', 'tour-steps.js',
  'activity.js', 'activity-view.js', 'owner-board.js', 'customers.js', 'owner-controls.js', 'archive-activity.js',
  'board.js', 'suggest.js', 'suggest-inbox.js', 'inbox-badge.js'];

const SCOPE = new URL('./', self.location.href).pathname;
const ARCHIVE = `${SCOPE}archive/`;

/* Half a build is worse than an old one: every module is fetched with the HTTP cache
   bypassed so a fresh file can never run beside a stale one (pwa/sw.js, 21 Aug 2026). */
const RELOAD = (req) => fetch(req, { cache: 'reload' });

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => RELOAD(new Request(u, { cache: 'reload' }))
        .then((res) => (res.ok ? c.put(u, res) : null)))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith(NAMES[ENV].shell) && k !== CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/* Downloaded media (media.js), served from the device in byte ranges: narration under
   listen/ (Apple's player needs ranges) and a book's whole-report PDF under doc/ (pdf.js
   reads it page by page). The file is held as a Blob and sliced per request, so even a
   49 MB chapter is never copied whole into this worker's memory. */
let held = { url: null, blob: null };   // the file in use, kept between range requests

async function ranged(req) {
  if (held.url !== req.url) {
    const hit = await (await caches.open(AUDIO_CACHE)).match(req.url);
    if (!hit) return new Response('', { status: 404 });
    held = { url: req.url, blob: await hit.blob() };
  }
  const { blob } = held;
  const size = blob.size;
  const type = new URL(req.url).pathname.endsWith('.pdf') ? 'application/pdf' : 'audio/mpeg';
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  if (!m) return new Response(blob, { status: 200, headers: { ...base, 'Content-Length': String(size) } });
  let start;
  let end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }   // last N bytes
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end) {
    return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1, type), {
    status: 206,
    headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
  });
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // Never touch Supabase or any other origin: a cached API answer would show stale scores.
  if (url.origin !== self.location.origin) return;
  // The archive answers for itself (its own worker, or the network before that installs).
  if (url.pathname.startsWith(ARCHIVE) || url.pathname === ARCHIVE.slice(0, -1)) return;
  if (url.pathname.startsWith(`${SCOPE}listen/`) || url.pathname.startsWith(`${SCOPE}doc/`)) {
    e.respondWith(ranged(e.request));
    return;
  }
  // Network first so a deployed fix arrives; this build's own cache when there is no signal.
  e.respondWith(
    RELOAD(e.request)
      .then((res) => {
        const copy = res.clone();
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: false })
        .then((r) => r || c.match('index.html')))),
  );
});
