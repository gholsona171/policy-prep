/* Suggestions (#/suggest): this person writes to the owner and reads the answers, ported
   from pwa (index.html 424-436, app.js 1803-1836: the same checks, messages and statuses).
   Rows go to public.suggestions (019-suggestions.sql), the same table the archive side
   writes, so the owner reads every suggestion in one inbox (suggest-inbox.js). RLS: a
   person inserts and reads only their own rows, and needs access to write.

   "Report this question" on the test screen (quiz.js) opens this screen with a draft
   already written (setDraft): the course, the policy, the question id and the stem. */

import { db, currentUserId } from './supa.js';
import { esc } from './view.js';

let draft = '';   // what is in the box, kept while the person steps away (a report from a test)

/** Puts `text` in the box for the next time this screen opens. */
export function setDraft(text) { draft = String(text ?? '').slice(0, 2000); }

/** The draft a question report starts from. `part` is the course's word ("policy"). */
export function reportText({ course, part, id, title, qid, stem }) {
  const name = String(title ?? '').startsWith(id) ? title : `${id} ${title ?? ''}`.trim();
  const s = String(stem ?? '');
  return `Question report (${course})\n${part[0].toUpperCase()}${part.slice(1)}: ${name}\nQuestion id: ${qid}\n`
    + `"${s.length > 700 ? `${s.slice(0, 700)}...` : s}"\n\nWhat looks wrong: `;
}

const SUG_STATUS = { new: 'received', planned: 'planned', done: 'done', declined: 'not planned' };
const day = (d) => String(d ?? '').slice(0, 10);

async function paintList(el) {
  const list = el.querySelector('#suglist');
  try {
    const rows = await db(`suggestions?select=body,created_at,status,reply&user_id=eq.${encodeURIComponent(currentUserId())}&order=created_at.desc`);
    if (!list.isConnected) return;
    list.innerHTML = (rows ?? []).map((r) => `<div class="card stack tight">
        <div class="meta2 sugbody">${esc(r.body)}</div>
        <div class="meta small">${esc(day(r.created_at))} · ${esc(SUG_STATUS[r.status] ?? r.status)}</div>
        ${r.reply ? `<div class="sugreply"><span class="label">Reply</span><div class="meta2">${esc(r.reply)}</div></div>` : ''}
      </div>`).join('') || '<div class="meta">Nothing sent yet.</div>';
  } catch { if (list.isConnected) list.innerHTML = ''; }
}

/** Draws the screen in `el`. `back` is the address to return to. */
export function renderSuggest(el, back, go) {
  el.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ Back</button></div>
    <h1 class="hero" style="font-size:28px;margin:8px 0 6px">Suggestions</h1>
    <div class="meta2" style="margin-bottom:16px">Ideas, problems, a question you think is wrong: tell us.
      It goes straight to the owner, and answers show up on this screen.</div>
    <div class="card stack tight">
      <label class="label" for="sugtext">Your message</label>
      <textarea class="search sugtext" id="sugtext" rows="7" maxlength="2000"
        placeholder="A feature you want, something confusing, anything."></textarea>
      <button class="btn wide" id="sugsend">Send it</button>
      <div class="meta small" id="sugmsg" role="status"></div>
    </div>
    <h2 class="sec">What you have sent</h2>
    <div class="stack tight" id="suglist"><div class="meta">Loading</div></div>`;
  window.scrollTo(0, 0);
  const $ = (id) => el.querySelector(`#${id}`);
  const box = $('sugtext');
  box.value = draft;
  box.oninput = () => { draft = box.value; };
  if (draft) { box.focus(); box.setSelectionRange(draft.length, draft.length); }
  $('back').onclick = () => go(back || '#/');
  $('sugsend').onclick = async () => {
    const body = box.value.trim();
    if (body.length < 3) { $('sugmsg').textContent = 'Say a little more than that.'; return; }
    $('sugsend').disabled = true;
    $('sugmsg').textContent = 'Sending...';
    try {
      await db('suggestions', { method: 'POST', prefer: 'return=minimal', body: { user_id: currentUserId(), body } });
      box.value = ''; draft = '';
      $('sugmsg').textContent = 'Sent. Answers show up on this screen.';
      paintList(el);
    } catch (e) {
      $('sugmsg').textContent = navigator.onLine ? e.message : 'Needs a connection. Copy it and send again on signal.';
    }
    $('sugsend').disabled = false;
  };
  paintList(el);
}
