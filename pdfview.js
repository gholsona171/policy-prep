/* Original documents drawn inside the app (ported from pwa/app.js loadPdfjs, openPdf,
   closePdf). window.open of a downloaded file is blocked on iOS, so PDF.js (vendor/
   pdfjs, loaded the first time a PDF is opened) draws the pages here.

   Two sources:
   - a part's own PDF (a policy, a pillar): fetched live through get_course_pdf, so
     cancelling an account closes it at once; opened at the part's pdf_page;
   - a book's whole report (courses.meta.full_pdf, 21 MB): downloaded once with the
     user's token into the media cache (media.js, same rules as narration) and read by
     PDF.js from its doc/ address in byte ranges through sw.js, so only the pages being
     looked at are read into memory. Never base64.

   Pages are drawn as they come into view (one canvas, kept as JPEG images: a stack of
   live full-resolution canvases is what makes iOS kill a tab), so a 116-page report
   opens as fast as a two-page policy. */

import { href, sourcePdf, courseMeta } from './data.js';
import { coursePdfBytes } from './supa.js';
import { titleOf } from './model.js';
import { esc } from './view.js';
import { fetchToCache, reportItem } from './media.js';

let pdfjs = null;
let job = 0;   // a newer open, or leaving the screen, cancels everything in progress

async function loadPdfjs() {
  if (!pdfjs) {
    const lib = await import('./vendor/pdfjs/pdf.min.js');
    lib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.js', location.href).href;
    pdfjs = lib;
  }
  return pdfjs;
}

/** The viewer: header, status line, and lazily drawn pages. `open(status)` returns
    { params, page }: the pdf.js loading parameters and the page to start at.
    Returns a stop function. */
function viewer(el, { title, backLabel, onBack, open }) {
  const mine = ++job;
  el.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ ${esc(backLabel)}</button></div>
    <h1 class="hero" style="font-size:22px;margin:8px 0 4px">${esc(title)}</h1>
    <div class="meta" id="pdfstatus" role="status">Fetching the PDF...</div>
    <div class="pdfpages" id="pdfpages"></div>`;
  window.scrollTo(0, 0);
  const pages = el.querySelector('#pdfpages');
  const status = (t) => { if (mine === job) el.querySelector('#pdfstatus').textContent = t; };
  let observer = null;
  let doc = null;
  const stop = () => {
    if (job === mine) job++;
    observer?.disconnect();
    for (const img of pages.querySelectorAll('img')) URL.revokeObjectURL(img.src);
    doc?.destroy();
  };
  el.querySelector('#back').onclick = onBack;

  (async () => {
    try {
      const [lib, { params, page = 1 }] = await Promise.all([loadPdfjs(), open(status)]);
      if (mine !== job) return;
      status('Opening the PDF...');
      doc = await lib.getDocument({
        ...params, standardFontDataUrl: new URL('vendor/pdfjs/standard_fonts/', location.href).href,
      }).promise;
      if (mine !== job) { doc.destroy(); return; }
      const width = pages.clientWidth || 600;
      const sharp = Math.min(window.devicePixelRatio || 1, 2);
      const first = await doc.getPage(1);
      const ratio = first.getViewport({ scale: 1 }).height / first.getViewport({ scale: 1 }).width;
      // One placeholder per page, sized like page 1, drawn when it nears the screen.
      for (let n = 1; n <= doc.numPages; n++) {
        const box = document.createElement('div');
        box.className = 'pdfpage';
        box.dataset.n = String(n);
        box.style.aspectRatio = `1 / ${ratio.toFixed(4)}`;
        box.innerHTML = `<span class="meta small">Page ${n}</span>`;
        pages.append(box);
      }
      const canvas = document.createElement('canvas');
      let queue = Promise.resolve();
      const draw = (box) => {
        queue = queue.then(async () => {
          if (mine !== job || box.dataset.done) return;
          box.dataset.done = '1';
          const pg = await doc.getPage(Number(box.dataset.n));
          const viewport = pg.getViewport({ scale: (width / pg.getViewport({ scale: 1 }).width) * sharp });
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          await pg.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
          pg.cleanup();
          if (mine !== job || !blob) return;
          const img = new Image();
          img.alt = `Page ${box.dataset.n}`;
          img.src = URL.createObjectURL(blob);
          box.replaceChildren(img);
          box.style.aspectRatio = '';
        }).catch(() => { delete box.dataset.done; });
      };
      observer = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { draw(e.target); observer.unobserve(e.target); }
      }, { rootMargin: '600px 0px' });
      pages.querySelectorAll('.pdfpage').forEach((b) => observer.observe(b));
      const start = Math.min(Math.max(1, page), doc.numPages);
      if (start > 1) pages.querySelector(`[data-n="${start}"]`)?.scrollIntoView({ block: 'start' });
      status(`${doc.numPages} page${doc.numPages === 1 ? '' : 's'}. Pinch to zoom.`);
    } catch (e) {
      status(navigator.onLine ? `Could not open the PDF: ${e.message}` : 'The PDF needs a connection the first time. The reading text works offline.');
    }
  })();
  return stop;
}

/** The original PDF of part `id` of a course. */
export function renderPdf(el, course, id, go) {
  const spec = course.spec;
  return viewer(el, {
    title: titleOf(course, id),
    backLabel: 'Back to reading',
    onBack: () => go(href(spec, 'read', id)),
    open: async () => {
      const src = await sourcePdf(spec, id);
      if (!src) throw new Error('there is no PDF on file for this one');
      return { params: { data: await coursePdfBytes(spec.id, src.doc) }, page: src.page || 1 };
    },
  });
}

/** A book's whole report, from courses.meta.full_pdf. */
export function renderReport(el, course, go) {
  const spec = course.spec;
  return viewer(el, {
    title: 'The whole report',
    backLabel: spec.name,
    onBack: () => go(href(spec)),
    open: async (status) => {
      const pdf = (await courseMeta(spec)).full_pdf;
      if (!pdf?.path) throw new Error('the report is not on file yet');
      const item = reportItem(spec, pdf);
      await fetchToCache(item, status);
      // Read through the service worker in ranges when it is in charge; otherwise from memory.
      if (navigator.serviceWorker?.controller) {
        return { params: { url: item.url, rangeChunkSize: 262144, disableAutoFetch: true, disableStream: true } };
      }
      const res = await fetchToCache(item);
      return { params: { data: new Uint8Array(await res.arrayBuffer()) } };
    },
  });
}
