/* A book's whole narration, chapter by chapter (#/book/<n>/listen): the chapters from
   courses.meta.chapters in book order, one player with previous / next chapter, the next
   chapter following on at the end of each, and the place kept like a policy's. Each
   chapter downloads only when it is played (media.js keeps the phone's share sane). */

import { href, courseMeta } from './data.js';
import { mountChapters } from './audio.js';
import { chapterTrack } from './media.js';
import { esc } from './view.js';

/** The chapter tracks of a book, in listening order (pure, from the meta). */
export const chaptersOf = (spec, meta) => (Array.isArray(meta?.chapters) ? meta.chapters : [])
  .filter((c) => c && c.id && c.path)
  .map((c) => chapterTrack(spec, c));

export async function renderListen(el, course, go) {
  const spec = course.spec;
  el.innerHTML = `<div class="top"><button class="pill-btn" id="back" data-tour="l-back">‹ ${esc(spec.name)}</button></div>
    <h1 class="hero" style="font-size:24px;margin:8px 0 4px">Listen to the whole report</h1>
    <div class="meta" id="lsub">Loading the chapters...</div>
    <div class="stack" style="margin-top:14px">
      <div id="playerslot" data-tour="l-player"></div>
      <h2 class="sec" style="margin:8px 0 0">Chapters</h2>
      <div class="stack tight" id="chapterlist" data-tour="l-chapters"></div>
    </div>`;
  window.scrollTo(0, 0);
  el.querySelector('#back').onclick = () => go(href(spec));
  const here = location.hash;
  const meta = await courseMeta(spec).catch(() => ({}));
  if (location.hash !== here || !el.isConnected) return;
  const tracks = chaptersOf(spec, meta);
  if (!tracks.length) { el.querySelector('#lsub').textContent = 'The narration is not on file yet.'; return; }
  const total = tracks.reduce((n, t) => n + (t.bytes || 0), 0);
  el.querySelector('#lsub').textContent = `${tracks.length} chapters${total ? `, about ${Math.round(total / 1048576)} MB in all` : ''}.`
    + ' Each one downloads when you play it; the phone keeps only the most recent ones.';
  mountChapters(el.querySelector('#playerslot'), el.querySelector('#chapterlist'), spec, tracks, spec.name);
}
