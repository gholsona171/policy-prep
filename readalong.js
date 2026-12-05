/* Read along (Anton, 5 Dec 2026, look B): while a part's own narration plays, the reading
   screen tints the sentence being read, marks the word in it, and keeps them in view.

   The timings come from the recordings themselves (tools/make-read-along.py: the pauses in
   the mp3 matched to the text), one small file per narrated part in the private
   course-audio bucket beside its mp3, <course>/<id>.align.json:
     { v: 1, n: <words>, w: [start of each word in 1/100 s, as differences], q }
   kept on the phone in its own cache, per audio_ver (a new recording brings new timings).

   The words are the text of the reading's <p> paragraphs, split on white space, in order:
   the same count the tool made from reading.txt. A count that differs (text changed since
   the timings were made) shows nothing rather than the wrong place. Drawn with the CSS
   Highlight API (iPhone iOS 17.2 and later), so the text itself is never rewritten; a
   phone without it simply shows no highlight. Scrolling the page by hand pauses the
   following for a few seconds. */

import { SUPABASE_URL, SUPABASE_ANON_KEY, NS } from './config.js';
import { authToken } from './supa.js';
import { narrationKey } from './audio.js';

const CACHE = `${NS}readalong`;
const HAND_PAUSE = 4000;     // ms the page is left alone after a hand scroll
const SENTENCE_END = /[.?!;:]["'”’)\]]*$/;
const ENUMERATOR = /^(?:\d{1,2}|[a-zA-Z]|[ivxIVX]{1,4})[.)]$/;

let run = 0;   // a newer mount stops the old loop

/** The part's timings (seconds per word), or null when there are none. */
async function timings(spec, p) {
  const key = new URL(`readalong/${spec.id}/${encodeURIComponent(p.id)}.json?v=${p.audioVer ?? 0}`, location.href).href;
  try {
    const cache = await caches.open(CACHE);
    let res = await cache.match(key);
    if (!res) {
      const token = await authToken();
      const live = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/course-audio/${spec.id}/${p.id}.align.json`,
        { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
      if (!live.ok) return null;
      // one version per part: older ones go
      for (const req of await cache.keys()) if (req.url.split('?')[0] === key.split('?')[0]) await cache.delete(req);
      await cache.put(key, new Response(await live.text(), { headers: { 'Content-Type': 'application/json' } }));
      res = await cache.match(key);
    }
    const d = await res.json();
    if (d.v !== 1 || !Array.isArray(d.w)) return null;
    let t = 0;
    return { n: d.n, at: d.w.map((x) => (t += x) / 100) };
  } catch { return null; }
}

/** Every word of the reading's paragraphs: its text node and offsets, and its sentence. */
function wordsOf(box) {
  const out = [];
  let sentence = 0;
  for (const p of box.querySelectorAll('p')) {
    if (out.length) sentence++;
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (const m of n.data.matchAll(/\S+/g)) {
        out.push({ node: n, a: m.index, b: m.index + m[0].length, s: sentence });
        if (SENTENCE_END.test(m[0]) && !ENUMERATOR.test(m[0])) sentence++;
      }
    }
  }
  return out;
}

/** Starts following part `p` in `box` (the drawn reading text) whenever its narration plays. */
export async function mountReadAlong(box, spec, p) {
  const my = ++run;
  if (!p.hasAudio || !(window.CSS?.highlights && window.Highlight)) return;
  const tm = await timings(spec, p);
  if (my !== run || !tm || !box.isConnected) return;
  const words = wordsOf(box);
  if (words.length !== tm.n) return;
  const first = [];   // first word of each sentence
  words.forEach((w, i) => { if (!i || w.s !== words[i - 1].s) first[w.s] = i; });
  const key = `${spec.id}/${p.id}`;
  const a = document.getElementById('policyaudio');
  let shown = -1;
  let handUntil = 0;
  const hand = () => { handUntil = Date.now() + HAND_PAUSE; };
  window.addEventListener('touchmove', hand, { passive: true });
  window.addEventListener('wheel', hand, { passive: true });
  const range = (from, to) => {
    const r = document.createRange();
    r.setStart(words[from].node, words[from].a);
    r.setEnd(words[to].node, words[to].b);
    return r;
  };
  const clear = () => { CSS.highlights.delete('ra-sent'); CSS.highlights.delete('ra-word'); shown = -1; };
  const find = (t) => {   // last word that has started by t
    let lo = 0;
    let hi = tm.at.length - 1;
    if (t < tm.at[0]) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (tm.at[mid] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const tick = () => {
    if (my !== run || !box.isConnected) {
      clear();
      window.removeEventListener('touchmove', hand);
      window.removeEventListener('wheel', hand);
      return;
    }
    const mine = narrationKey() === key && a && a.duration > 0 && (!a.paused || a.currentTime > 0.5);
    const i = mine ? find(a.currentTime) : -1;
    if (i < 0) { if (shown !== -1) clear(); }
    else if (i !== shown) {
      shown = i;
      const s = words[i].s;
      let end = i;
      while (end + 1 < words.length && words[end + 1].s === s) end++;
      CSS.highlights.set('ra-sent', new Highlight(range(first[s], end)));
      CSS.highlights.set('ra-word', new Highlight(range(i, i)));
      if (!a.paused && Date.now() > handUntil) {
        const rect = range(i, i).getBoundingClientRect();
        const h = window.innerHeight;
        if (rect.top < h * 0.2 || rect.bottom > h * 0.7) {
          window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - h * 0.35), behavior: 'smooth' });
        }
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
