/* The owner's suggestion inbox (#/suggestions, master only), ported from pwa's "Read
   customer suggestions" (app.js 1753-1780). Every suggestion from either side, in the
   order master_list_suggestions gives (new first, newest first): who, when, the text,
   the status and any reply. The buttons do exactly what pwa's do through
   master_set_suggestion: Planned / Done / No set the status; Reply saves the reply text
   and sets the status to planned, as pwa does. Not a master: "Not available" and nothing
   else; the functions refuse everyone else regardless. */

import { rpc } from './supa.js';
import { esc } from './view.js';
import { forgetInboxCount } from './inbox-badge.js';

const STATUS = { new: 'new', planned: 'planned', done: 'done', declined: 'not planned' };
const when = (d) => {
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? String(d ?? '').slice(0, 10)
    : t.toLocaleString('en-US', { timeZone: 'America/Detroit', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

const cardHtml = (r) => `<div class="card stack tight" data-sugrow="${esc(r.id)}">
    <div class="row between"><span class="strong small" style="overflow-wrap:anywhere">${esc(r.email)}</span>
      <span class="status-chip${r.status === 'new' ? ' new' : ''}">${esc(STATUS[r.status] ?? r.status)}</span></div>
    <div class="meta small">${esc(when(r.created_at))}</div>
    <div class="meta2 sugbody">${esc(r.body)}</div>
    ${r.reply ? `<div class="sugreply"><span class="label">Your reply</span><div class="meta2">${esc(r.reply)}</div></div>` : ''}
    <div class="sugbtns">
      <button class="btn quiet" data-set="planned">Planned</button>
      <button class="btn quiet" data-set="done">Done</button>
      <button class="btn quiet" data-set="declined">No</button>
      <button class="btn quiet" data-set="reply">Reply</button>
    </div>
    <div class="stack tight" data-replybox hidden>
      <textarea class="search sugtext" rows="3" maxlength="2000" placeholder="Reply to the customer"></textarea>
      <button class="btn" data-send>Send reply</button>
    </div>
    <div class="meta small" data-msg role="status"></div>
  </div>`;

/** Draws the inbox in `el`. `back` is the address to return to. */
export async function renderInbox(el, back, go) {
  el.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ Back</button></div>
    <h1 class="hero" style="font-size:28px;margin:8px 0 6px">Suggestions inbox</h1>
    <div class="meta" id="inboxsum" style="margin-bottom:14px">Loading</div>
    <div class="stack tight" id="inbox"></div>`;
  window.scrollTo(0, 0);
  el.querySelector('#back').onclick = () => go(back || '#/settings');
  const here = location.hash;
  let master = false;
  try { master = (await rpc('is_master')) === true; } catch { /* treated as no */ }
  if (location.hash !== here) return;
  if (!master) { el.querySelector('#inboxsum').textContent = 'Not available.'; return; }
  await paint(el);
}

async function paint(el) {
  const sum = el.querySelector('#inboxsum');
  const box = el.querySelector('#inbox');
  let rows;
  try { rows = (await rpc('master_list_suggestions')) || []; } catch (e) {
    sum.textContent = navigator.onLine ? e.message : 'Needs a connection.';
    return;
  }
  if (!box.isConnected) return;
  const fresh = rows.filter((r) => r.status === 'new').length;
  sum.textContent = rows.length ? `${rows.length} in all · ${fresh} new` : 'The box is empty.';
  box.innerHTML = rows.map(cardHtml).join('');
  box.querySelectorAll('[data-sugrow]').forEach((card) => {
    const id = card.dataset.sugrow;
    const msg = card.querySelector('[data-msg]');
    const set = async (args) => {
      card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      msg.textContent = 'Saving...';
      try { await rpc('master_set_suggestion', { p_id: id, ...args }); forgetInboxCount(); await paint(el); } catch (e) {
        msg.textContent = e.message;
        card.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    };
    card.querySelectorAll('[data-set]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.set !== 'reply') { set({ p_status: b.dataset.set }); return; }
        const rb = card.querySelector('[data-replybox]');
        rb.hidden = !rb.hidden;
        if (!rb.hidden) rb.querySelector('textarea').focus();
      };
    });
    card.querySelector('[data-send]').onclick = () => {
      const text = card.querySelector('textarea').value.trim();
      if (!text) { msg.textContent = 'Write the reply first.'; return; }
      set({ p_status: 'planned', p_reply: text });
    };
  });
}
