/* Where the courses get their content: the course tables in Supabase, read with the
   signed-in user's session (supa.js), kept per course in IndexedDB (content-cache.js)
   and pulled again only when courses.content_rev moves. The only module that knows
   where content comes from; the screens see the same shapes the staged preview had.

   A course is one set of parts studied under the same rules: the Updated side's
   policies, or one book's pillars. Read only; progress lives in store.js / sync.js. */

import { db, dbAll, currentUserId } from './supa.js';
import { readCourse, writeCourse } from './content-cache.js';

/* ------------------------------------------------------------- courses */

/** The Updated side. Routes live at the top level: #/study, #/read/<id>, ... */
const UPDATED = {
  id: 'updated',
  name: 'Updated',
  unit: ['policy', 'policies'],
  base: '#',
  home: '#/study',
  grouped: true,                 // rows grouped by series (100s, 200s, ...)
};

/** A book whose parts are studied like policies. Routes live under #/book/<n>.
    unit: what its parts are called (Book 1's are pillars, Book 2's chapters). */
const bookCourse = (n, unit) => ({
  id: `book${n}`,
  book: n,
  name: `Book ${n}`,
  unit,
  base: `#/book/${n}`,
  home: `#/book/${n}`,
  grouped: false,
});

export const COURSES = {
  updated: UPDATED,
  book1: bookCourse(1, ['pillar', 'pillars']),
  book2: bookCourse(2, ['chapter', 'chapters']),
};

/** The study books shown on the home screen. A book with a `course` is studyable. */
export const BOOKS = [
  {
    n: 1, title: "Final Report of the President's Task Force on 21st Century Policing", detail: 'pp. 9-68',
    exam: 'All exams', course: COURSES.book1,
  },
  {
    n: 2, title: 'Challenging the Law Enforcement Organization', detail: 'Jack E. Enter, 2022',
    exam: 'Sergeant & Lieutenant', course: COURSES.book2,
  },
  { n: 3, title: 'Bleeding Out', detail: 'Thomas Abt, 2026', exam: 'Detective', course: null },
];

/** Route to a page of a course: href(spec, 'study') is the course's own start screen. */
export function href(spec, page = 'study', arg = '') {
  if (page === 'study') return spec.home;
  return `${spec.base}/${page}${arg ? `/${encodeURIComponent(arg)}` : ''}`;
}

/* ------------------------------------------------------------- the server copy */

const eq = (v) => `eq.${encodeURIComponent(v)}`;

/** content_rev of every course this account can see: { id: rev }. */
export async function courseRevs() {
  const rows = await db('courses?select=id,content_rev');
  return Object.fromEntries((rows ?? []).map((r) => [r.id, Number(r.content_rev) || 0]));
}

function pagesOf(p) {
  const v = p.pages;
  if (Array.isArray(v) && v.length >= 2) return [v[0], v[1]];
  if (v && typeof v === 'object' && v.first != null) return [v.first, v.last ?? v.first];
  return null;
}

/** All of one course from the tables, in the shapes the screens use. */
async function fetchCourse(id, rev) {
  const c = eq(id);
  const policies = await dbAll(`course_policies?select=id,title,sort_order,version,body_text,source_ref,status,has_audio,audio_ver,pdf_doc,pdf_page,pages&course=${c}&published=is.true&order=sort_order,id`);
  const items = await dbAll(`course_policy_items?select=policy_id,item_id,label,type,quote&course=${c}&order=policy_id,item_id`);
  const questions = await dbAll(`course_questions?select=id,policy_id,item_id,kind,stem,choices,answer,why,cite,avoid,explain&course=${c}&order=policy_id,id`);
  // The course's own meta: a book's chapter list and whole-report PDF (book-audio contract).
  const courseRow = await db(`courses?select=meta&id=${c}`);
  // All three arrive or nothing changes: a half pull is never stored.
  if (![policies, items, questions].every(Array.isArray)) throw new Error('the course came back incomplete');
  const record = {
    rev, shape: SHAPE, uid: currentUserId(), at: Date.now(), meta: courseRow?.[0]?.meta ?? {},
    policies: policies.map((p) => {
      const pages = pagesOf(p);
      return {
        id: p.id, title: p.title, status: p.status ?? '', source: p.source_ref ?? '',
        detail: pages ? `pp. ${pages[0]}-${pages[1]}` : '', pages,
        version: p.version ?? 1, text: p.body_text ?? '',
        hasAudio: p.has_audio === true, audioVer: p.audio_ver ?? 0,
        pdfDoc: p.pdf_doc ?? null, pdfPage: p.pdf_page ?? 1,
      };
    }),
    items: {},
    banks: {},
  };
  for (const p of record.policies) { record.items[p.id] = { items: [] }; record.banks[p.id] = { questions: [] }; }
  for (const i of items) {
    record.items[i.policy_id]?.items.push({ id: i.item_id, label: i.label, type: i.type, quote: i.quote });
  }
  for (const q of questions) {
    record.banks[q.policy_id]?.questions.push({
      id: q.id, itemId: q.item_id, policyId: q.policy_id, kind: q.kind ?? '', stem: q.stem,
      choices: q.choices, answer: q.answer, why: q.why ?? '', cite: q.cite ?? '', avoid: q.avoid ?? [],
      explain: q.explain ?? null,
    });
  }
  return record;
}

/* ------------------------------------------------------------- the phone copy */

// The shape of a stored record. Bumped when a field is added (2: question "explain", 037), so
// a phone holding an older copy pulls the course again even if content_rev has not moved.
const SHAPE = 2;
const records = new Map();   // course id -> promise of the record in use
const loaded = new Map();    // course id -> { rev, course } built from that record

/** The record of a course: memory, then this phone, then the server. A stored record
    belonging to another account is not used (content visibility is per account). */
function recordOf(spec) {
  if (!records.has(spec.id)) {
    const p = (async () => {
      const kept = await readCourse(spec.id).catch(() => null);
      if (kept?.policies?.length && kept.uid === currentUserId() && kept.shape === SHAPE) return kept;
      const revs = await courseRevs();   // read before the content: a publish mid-pull is caught next time
      if (!(spec.id in revs)) throw new Error('This course is not open to this account yet.');
      const rec = await fetchCourse(spec.id, revs[spec.id]);
      if (!rec.policies.length) throw new Error('This course is not open to this account yet.');
      await writeCourse(spec.id, rec).catch(() => {});
      return rec;
    })();
    records.set(spec.id, p);
    p.catch(() => { if (records.get(spec.id) === p) records.delete(spec.id); });
  }
  return records.get(spec.id);
}

/** Pulls a course again when the server's content_rev differs from the copy in use.
    Returns true when new content arrived (the caller re-renders). */
export async function refreshContent(spec, rev) {
  const have = await recordOf(spec).catch(() => null);
  if (have && have.rev === rev && have.uid === currentUserId() && have.shape === SHAPE) return false;
  const rec = await fetchCourse(spec.id, rev);
  if (!rec.policies.length) return false;   // hidden from this account now: keep what is here
  await writeCourse(spec.id, rec).catch(() => {});
  records.set(spec.id, Promise.resolve(rec));
  return true;
}

/** The course's meta (courses.meta): for a book { chapters: [...], full_pdf: {...} }. */
export const courseMeta = async (spec) => (await recordOf(spec)).meta ?? {};

/** Parts in exam order: [{ id, title, status, source, detail, ... }]. */
export const loadParts = async (spec) => (await recordOf(spec)).policies;

/** The readable text of a part, or '' when there is none (kept on the phone, works offline). */
export const loadReading = async (spec, id) => (await loadParts(spec)).find((p) => p.id === id)?.text ?? '';

/** { doc, page, label } for the part's original document, or null. Every part with a
    pdf_doc has one, whatever its status (all 147 Updated policies, each Book 1 pillar);
    only the owner's show_pdf switch hides it (read.js). Opened in the app's own viewer. */
export async function sourcePdf(spec, id) {
  const p = (await loadParts(spec)).find((x) => x.id === id);
  if (!p?.pdfDoc) return null;
  return {
    doc: p.pdfDoc, page: p.pdfPage || 1,
    label: `Open the original PDF${spec.book && p.pages ? ` (pp. ${p.pages[0]}-${p.pages[1]})` : ''}`,
  };
}

/** Everything the study rules need: { spec, policies, banks: {id: bank}, items: {id: items} }.
    The same object is handed out until the content changes. */
export async function loadCourse(spec) {
  const rec = await recordOf(spec);
  const have = loaded.get(spec.id);
  if (have && have.rec === rec) return have.course;
  const course = { spec, policies: rec.policies, banks: rec.banks, items: rec.items, rev: rec.rev };
  loaded.set(spec.id, { rec, course });
  return course;
}
