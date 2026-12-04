/* The owner's heads-up for the Suggestions inbox (Anton, 4 Dec 2026: "Badge on Home").
   Nothing alerts him otherwise when a customer sends a suggestion or reports a question.
   Only a master account ever sees it: is_master first, and master_list_suggestions (019)
   refuses everyone else regardless. "New" is the inbox's own status: a suggestion stays
   new until he marks it planned, done or not planned. Offline or refused, it shows nothing. */

import { rpc } from './supa.js';
import { esc } from './view.js';

const FRESH = 60000;   // Home redraws on every sync; ask the server at most once a minute
let cached = null;     // { at, n }

/** How many suggestions are still marked new; 0 for everyone but the owner. */
export async function newSuggestions() {
  if (cached && Date.now() - cached.at < FRESH) return cached.n;
  let n = 0;
  try {
    if ((await rpc('is_master')) === true) {
      const rows = (await rpc('master_list_suggestions')) || [];
      n = rows.filter((r) => r.status === 'new').length;
    }
  } catch { return cached?.n ?? 0; }
  cached = { at: Date.now(), n };
  return n;
}

/** Forgets the count (after he changes a status in the inbox). */
export const forgetInboxCount = () => { cached = null; };

/** The link text for the inbox: "Suggestions inbox · 2 new" or just "Suggestions inbox". */
export const inboxLabel = (n) => `Suggestions inbox${n ? ` · ${n} new` : ''}`;

/** Fills `slot` on Home with the heads-up when something is new, or removes it. */
export async function mountInboxBadge(slot) {
  if (!slot) return;
  const here = location.hash;
  const n = await newSuggestions();
  if (location.hash !== here || !slot.isConnected) return;
  if (!n) { slot.remove(); return; }
  slot.innerHTML = `<a class="card card-link inbox-badge" href="#/suggestions" style="display:block">
      <div class="label" style="color:var(--teal)">Owner</div>
      <div class="card-title">${esc(inboxLabel(n))}</div>
      <div class="meta small">From customers: suggestions and question reports. Tap to read and reply.</div>
    </a>`;
}
