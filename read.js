/* Read tab of a course: every part, open one to read its text, and the original PDF
   where the course has one (for a book: the pillar's part of the report), drawn in the
   app's own viewer (pdfview.js). Narration plays through audio.js where the part has it.
   Opened from a test answer's "Read it in ..." link (readCite), the text scrolls to the
   quoted words and marks them, and a "Back to the question" button returns to the paused test.
   Opened from a repeat miss on the result screen (quiz.js), the button goes back to that result. */

import { href, loadReading, sourcePdf } from './data.js';
import { overview, groupParts, policyInfo, stateOf, one, many, count } from './model.js';
import { beginTest } from './quiz.js';
import { switches, markRead } from './prefs.js';
import { esc, statusText, plural } from './view.js';
import { partRow } from './study.js';
import { mountAudio } from './audio.js';
import { mountBest } from './board.js';
import { locate } from './cite-find.js';
import { mountReadAlong } from './readalong.js';

let pendingCite = null;     // { course, id, cite, back } from a test answer or a result, used once

/** Called just before part `id` opens to show `cite`. `back` ({ hash, label }) is where the
    return button goes; without it the button returns to the paused test, if there is one. */
export function readCite(spec, id, cite, back = null) { pendingCite = { course: spec.id, id, cite, back }; }

/** Marks the quoted words in the drawn text and scrolls to them. */
function showCite(box, cite) {
  const nodes = [];
  let s = '';
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { nodes.push({ n, at: s.length }); s += `${n.data}
`; }
  const hit = locate(s, cite);
  if (!hit) return showCiteFigure(box, cite);
  const spot = (off) => {
    let k = nodes.length - 1;
    while (k > 0 && nodes[k].at > off) k--;
    return { node: nodes[k].n, off: Math.min(off - nodes[k].at, nodes[k].n.data.length) };
  };
  const a = spot(hit.start);
  const b = spot(hit.end);
  const range = document.createRange();
  range.setStart(a.node, a.off);
  range.setEnd(b.node, b.off);
  // The exact words where the phone can mark them; their paragraphs on every phone.
  if (window.CSS?.highlights && window.Highlight) CSS.highlights.set('cite', new Highlight(range));
  box.querySelectorAll('p').forEach((p) => { if (range.intersectsNode(p)) p.classList.add('cited'); });
  const top = range.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({ top: Math.max(0, top - 140), behavior: 'smooth' });
  return true;
}

/** A quote from a diagram (its words are the picture's, not text on the page): mark the
    diagram that says it and scroll to it. */
function showCiteFigure(box, cite) {
  const fig = [...box.querySelectorAll('figure.fig')].find((f) => locate(`${f.dataset.said}\n`, cite));
  if (!fig) return false;
  fig.classList.add('cited');
  window.scrollTo({ top: Math.max(0, fig.getBoundingClientRect().top + window.scrollY - 140), behavior: 'smooth' });
  return true;
}

const queries = new Map();   // course id -> the text in the search box

/** What changed in the teletype, as a small chip; nothing for current/kept policies. */
export function changeChip(status) {
  if (status === 'changed') return '<span class="status-chip changed">Changed</span>';
  if (status === 'new') return '<span class="status-chip new">New</span>';
  return '';
}

export function renderReadList(el, course, go) {
  const spec = course.spec;
  const o = overview(course);
  const query = queries.get(spec.id) ?? '';
  const q = query.trim().toLowerCase();
  const list = q ? o.infos.filter((i) => i.title.toLowerCase().includes(q)) : o.infos;
  const groups = groupParts(course, list).map((g) => `<h2 class="sec">${esc(g.name)}</h2>
    <div class="stack tight">${g.items.map(partRow).join('')}</div>`).join('');

  el.innerHTML = `<div class="top"><h1>Read</h1></div>
    <div class="meta" style="margin-bottom:12px">${count(course, o.total)}. Reading is open for every one, locked or not.</div>
    <input class="search" id="q" type="search" placeholder="Find a ${one(course)}" aria-label="Find a ${one(course)}" data-tour="rl-search" value="${esc(query)}">
    <div id="groups" data-tour="rl-list">${groups || `<div class="meta" style="margin-top:16px">No ${one(course)} matches.</div>`}</div>`;

  const input = el.querySelector('#q');
  input.oninput = () => {
    queries.set(spec.id, input.value);
    const pos = input.selectionStart;
    renderReadList(el, course, go);
    const again = el.querySelector('#q');
    again.focus(); again.setSelectionRange(pos, pos);
  };
  el.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => go(href(spec, 'read', b.dataset.open)); });
}

/** Turns extracted text into readable paragraphs. Policy section numbers such as
    "202.1 - 3.2" are picked out; underline rules left over from the PDF are dropped;
    a book's printed-page markers "[p. 12]" become page labels. */
export function formatReading(text) {
  const out = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.replace(/_{4,}/g, ' ').replace(/\s{2,}/g, ' ').trim()).filter(Boolean);
    let para = [];
    const flush = () => { if (para.length) out.push(`<p>${para.join('<br>')}</p>`); para = []; };
    for (const l of lines) {
      // A book's picture (Book 2): [figure data:image/jpeg;base64,...|caption|what it says].
      const fig = l.match(/^\[figure (data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+)\|([^|]*)\|([^|]*)\]$/);
      if (fig) {
        flush();
        out.push(`<figure class="fig" data-said="${esc(fig[3])}"><img src="${fig[1]}" alt="${esc(fig[3])}" loading="lazy">
          <figcaption>${esc(fig[2])}</figcaption></figure>`);
        continue;
      }
      const page = l.match(/^\[p\. (\d+)\]$/);
      if (page) { flush(); out.push(`<div class="pagemark" id="page-${page[1]}">Page ${page[1]}</div>`); continue; }
      const m = l.match(/^(\d{2,3}\.\d+\s*-\s*[\d.]+)\s+(.*)$/);
      para.push(m ? `<span class="sn">${esc(m[1])}</span> ${esc(m[2])}` : esc(l));
    }
    flush();
  }
  return out.join('');
}

export async function renderReadPolicy(el, course, id, go) {
  const spec = course.spec;
  const p = course.policies.find((x) => x.id === id);
  if (!p) return go(href(spec, 'read'));
  const info = policyInfo(course, id);
  const word = one(course);
  // Arrived from a test answer: the quote to show, once, and the way back to that question.
  const mine = pendingCite?.course === spec.id && pendingCite.id === id ? pendingCite : null;
  pendingCite = null;
  const cite = mine?.cite ?? null;
  if (window.CSS?.highlights) CSS.highlights.delete('cite');
  const back = !cite ? null : mine.back ?? (stateOf(course).open ? { hash: href(spec, 'test'), label: 'Back to the question' } : null);
  const action = stateOf(course).open
    ? '<button class="btn" id="resume" data-tour="p-start">Resume paused test</button>'
    : info.status === 'focus' ? `<button class="btn" id="start" data-tour="p-start">Start test · ${plural(info.count, 'question')}</button>`
    : info.status === 'passed' ? `<button class="btn ghost" id="start" data-tour="p-start">Revise · ${plural(info.count, 'question')}</button>`
    : info.status === 'open' ? `<button class="btn ghost" id="start" data-tour="p-start">Start test · ${plural(info.count, 'question')}</button>`
    : info.status === 'locked' ? `<div class="meta small">Locked until the ${word} before it is passed. Reading is open.</div>`
    : `<div class="meta small">Questions for this ${word} are still being written.</div>`;

  el.innerHTML = `<div class="top" data-tour="p-back"><button class="pill-btn" id="back">‹ All ${many(course)}</button>
      <span class="small ${info.status === 'passed' ? 'tealtxt' : info.status === 'focus' ? 'warntxt' : 'mutetxt'}">${esc(statusText(info))}</span></div>
    <h1 class="hero" style="font-size:26px;margin:8px 0 4px">${esc(p.title)}</h1>
    <div class="row" style="flex-wrap:wrap;gap:8px">${changeChip(p.status)}<span class="meta">${esc(p.detail ? `${p.detail} · ${p.source}` : p.source)}</span></div>
    <div id="bestslot" style="margin-top:6px"></div>
    <div class="stack" style="margin:16px 0 20px">
      <div id="audioslot"></div>
      <div id="pdfslot"></div>
      ${action}
    </div>
    <article class="reading" id="text" data-tour="p-text"><p class="meta">Loading the text...</p></article>
    ${back ? `<button class="btn backq" id="backq">‹ ${esc(back.label)}</button>` : ''}`;
  window.scrollTo(0, 0);

  const on = (bid, fn) => { const b = el.querySelector(`#${bid}`); if (b) b.onclick = fn; };
  on('back', () => go(href(spec, 'read')));
  on('resume', () => go(href(spec, 'test')));
  on('backq', () => go(back.hash));
  on('start', () => beginTest(course, id, go));
  markRead(spec, id);   // opened once: require_read_first is satisfied for this part
  mountAudio(el.querySelector('#audioslot'), spec, p);
  mountBest(el.querySelector('#bestslot'), spec, id);   // "Best: 100% by NAME" (board.js)

  const here = location.hash;
  const [text, pdf] = await Promise.all([loadReading(spec, id), sourcePdf(spec, id).catch(() => null)]);
  if (location.hash !== here) return undefined;
  const slot = el.querySelector('#pdfslot');
  // The owner's show_pdf switch hides the original documents (pwa applySettings, app.js:1307).
  if (pdf && switches().show_pdf !== false) {
    slot.innerHTML = `<a class="btn ghost wide" id="pdf" data-tour="p-pdf" href="${esc(href(spec, 'pdf', id))}"
      style="text-decoration:none">${esc(pdf.label)}</a>`;
  } else slot.remove();
  el.querySelector('#text').innerHTML = text.trim() ? formatReading(text) : `<p class="meta">No reading text for this ${word} yet.</p>`;
  if (cite) showCite(el.querySelector('#text'), cite);
  mountReadAlong(el.querySelector('#text'), spec, p);   // highlight follows the narration
  return undefined;
}
