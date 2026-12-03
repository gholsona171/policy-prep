/* What stays on the phone: the eviction rule for downloaded narration and the whole-
   report PDF, kept pure (no storage, no DOM) so it can be tested on its own.

   Entries are most-recent-first: [{ k, b }] with k the item ("book1/tf-1",
   "updated/101-01", "doc/book1/report") and b its size in bytes. The item in use is
   always kept. Others are kept, newest first, while the count stays within maxCount
   AND the bytes within maxBytes; everything older goes. A policy narration is a few MB,
   a book chapter up to 49 MB, so the byte cap is what keeps the phone from filling. */

export const MAX_COUNT = 12;
export const MAX_BYTES = 250 * 1024 * 1024;

/** { keep: [entries], drop: [entries] } for the list `entries` with `current` in use. */
export function planEviction(entries, current, { maxCount = MAX_COUNT, maxBytes = MAX_BYTES } = {}) {
  const seen = new Set();
  const list = entries.filter((e) => e && e.k && !seen.has(e.k) && seen.add(e.k));
  const cur = list.find((e) => e.k === current) ?? null;
  const keep = cur ? [cur] : [];
  const drop = [];
  let count = keep.length;
  let bytes = cur ? Number(cur.b) || 0 : 0;
  for (const e of list) {
    if (e === cur) continue;
    const b = Number(e.b) || 0;
    if (count + 1 <= maxCount && bytes + b <= maxBytes) { keep.push(e); count++; bytes += b; } else drop.push(e);
  }
  // Keep the newest-first order of the input.
  keep.sort((x, y) => list.indexOf(x) - list.indexOf(y));
  return { keep, drop };
}
