/* Downloaded media on the phone: narration (one policy, one pillar, one book chapter)
   and the whole-report PDF. Fetched only when someone plays or opens it, with the user's
   own token from the private course-audio bucket, kept in this build's media cache under
   an address inside the app's scope (listen/... or doc/...), and served back by sw.js in
   byte ranges: Apple's player needs ranges, and pdf.js reads the 21 MB report page by
   page the same way instead of holding it all in memory.

   What stays is decided by media-lru.js: at most 12 items and 250 MB, oldest out first,
   the item in use always kept, a superseded version (ver / audio_ver moved) always gone.
   A pillar's narration is one item whether it was played from the pillar or from the
   whole-book list (same key, same file). */

import { SUPABASE_URL, SUPABASE_ANON_KEY, NS, AUDIO_CACHE } from './config.js';
import { authToken } from './supa.js';
import { planEviction } from './media-lru.js';

const LRU_KEY = `${NS}media-lru`;
const here = (rel) => new URL(rel, location.href).href;

/** A policy's or pillar's narration. */
export const policyTrack = (spec, p) => ({
  k: `${spec.id}/${p.id}`, path: `${spec.id}/${p.id}.mp3`, ver: p.audioVer ?? 0, bytes: null, title: p.title,
  url: here(`listen/${spec.id}/${encodeURIComponent(p.id)}.mp3?v=${p.audioVer ?? 0}`),
});

/** One chapter of a book (courses.meta.chapters). */
export const chapterTrack = (spec, ch) => ({
  k: `${spec.id}/${ch.id}`, path: ch.path, ver: ch.ver ?? 0, bytes: ch.bytes ?? null, title: ch.title,
  url: here(`listen/${spec.id}/${encodeURIComponent(ch.id)}.mp3?v=${ch.ver ?? 0}`),
});

/** A book's whole-report PDF (courses.meta.full_pdf). */
export const reportItem = (spec, pdf) => ({
  k: `doc/${spec.id}/report`, path: pdf.path, ver: pdf.ver ?? 0, bytes: pdf.bytes ?? null, title: 'The whole report',
  url: here(`doc/${spec.id}/report.pdf?v=${pdf.ver ?? 0}`),
});

/** The item a cached address belongs to, and its version. */
function itemOf(url) {
  const u = new URL(url);
  const l = u.pathname.match(/\/listen\/([^/]+)\/([^/]+)\.mp3$/);
  if (l) return { k: `${l[1]}/${decodeURIComponent(l[2])}`, v: Number(u.searchParams.get('v')) || 0 };
  const d = u.pathname.match(/\/doc\/([^/]+)\/([^/]+)\.pdf$/);
  if (d) return { k: `doc/${d[1]}/${decodeURIComponent(d[2])}`, v: Number(u.searchParams.get('v')) || 0 };
  return null;
}

const readLru = () => { try { return JSON.parse(localStorage.getItem(LRU_KEY) || '[]'); } catch { return []; } };

/** Marks `item` as the one in use and clears what the rule says goes. */
async function touch(cache, item, bytes) {
  try {
    const lru = [{ k: item.k, b: bytes }, ...readLru().filter((e) => e.k !== item.k)];
    const { keep } = planEviction(lru, item.k);
    localStorage.setItem(LRU_KEY, JSON.stringify(keep));
    const kept = new Set(keep.map((e) => e.k));
    for (const req of await cache.keys()) {
      const it = itemOf(req.url);
      if (!it || !kept.has(it.k) || (it.k === item.k && it.v !== item.ver)) await cache.delete(req);
    }
  } catch { /* a full cache is survivable; a crashed player is not */ }
}

const mb = (n) => `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB`;

/** Makes sure `item` is on the phone and returns its cached Response. onProgress(text)
    reports the download ("Downloading 8 of 49 MB..."). Throws a plain sentence on failure. */
export async function fetchToCache(item, onProgress = () => {}) {
  const cache = await caches.open(AUDIO_CACHE);
  const hit = await cache.match(item.url);
  if (hit) {
    touch(cache, item, Number(hit.headers.get('content-length')) || item.bytes || 0);
    return hit;
  }
  const token = await authToken();
  const live = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/course-audio/${item.path}`,
    { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
  if (!live.ok) {
    throw new Error(live.status === 400 || live.status === 404
      ? 'Not on file for this account yet.' : 'Could not download it. Are you online?');
  }
  const total = Number(live.headers.get('content-length')) || item.bytes || 0;
  const type = live.headers.get('content-type') || (item.k.startsWith('doc/') ? 'application/pdf' : 'audio/mpeg');
  // Streamed straight into the cache, counting on the way: a 49 MB chapter never sits
  // in the page's memory as one piece.
  let got = 0;
  const say = () => onProgress(total ? `Downloading ${mb(got)} of ${mb(total)}...` : `Downloading ${mb(got)}...`);
  const body = live.body && typeof TransformStream === 'function'
    ? live.body.pipeThrough(new TransformStream({ transform(chunk, ctl) { got += chunk.byteLength; say(); ctl.enqueue(chunk); } }))
    : await live.blob();
  const headers = { 'Content-Type': type };
  if (total) headers['Content-Length'] = String(total);
  await cache.put(item.url, new Response(body, { headers }));
  const res = await cache.match(item.url);
  if (!res) throw new Error('This phone would not keep the download (storage full?).');
  await touch(cache, item, total || got);
  return res;
}
