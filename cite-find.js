/* Finds a question's quoted words ("cite") inside a policy's reading text, so the
   reading screen can open on them (read.js, from the link under a test answer).
   Matching ignores case, spacing and punctuation, as tools/check-ios.py does. A cite
   may be several quotes joined by "..."; the span runs from the first to the last.
   If the whole quote is not found (a list letter the quote left out), the longest
   opening that is found is used, so the reader still lands in the right place. */

const FRACTIONS = { '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3' };

// List markers ("d. ", "iv) ", "2. ") that the retyped text keeps and a quote may leave out.
const MARKER = /(^|[\s;:])((?:[a-z]|[ivx]{1,4}|\d{1,2})[.)])(?=\s)/gi;

/** { n, map }: the letters and digits of `s`, lower case, and where each came from. */
function norm(s) {
  const skip = new Set();
  for (const m of s.matchAll(MARKER)) {
    const at = m.index + m[1].length;
    for (let k = 0; k < m[2].length; k++) skip.add(at + k);
  }
  let n = '';
  const map = [];
  for (let i = 0; i < s.length; i++) {
    if (skip.has(i)) continue;
    const c = (FRACTIONS[s[i]] ?? s[i]).toLowerCase();
    for (const ch of c) if (/[a-z0-9]/.test(ch)) { n += ch; map.push(i); }
  }
  return { n, map };
}

const plain = (s) => norm(s).n;

/** Index of `needle` in `hay` from `from`, trying shorter openings when the whole is missing. */
function find(hay, needle, from, fromEnd) {
  const tries = [needle.length, 60, 40, 25].filter((k, i) => i === 0 || k < needle.length);
  for (const k of tries) {
    const bit = fromEnd ? needle.slice(-k) : needle.slice(0, k);
    const at = hay.indexOf(bit, from);
    if (at >= 0) return { at: fromEnd ? at + bit.length : at, len: bit.length, whole: k === needle.length };
  }
  return null;
}

/** { start, end, whole } as character offsets into `text`, or null when it is not there. */
export function locate(text, cite) {
  const parts = String(cite || '').split(/\.\.\.|…/).map(plain).filter((p) => p.length >= 12);
  if (!parts.length || !text) return null;
  const { n, map } = norm(text);
  const first = parts[0];
  const last = parts[parts.length - 1];
  const a = find(n, first, 0, false);
  if (!a) return null;
  let endN = a.at + a.len;
  let whole = a.whole;
  const b = find(n, last, a.at, true);
  if (b) { endN = Math.max(endN, b.at); whole = whole && b.whole; } else whole = false;
  return { start: map[a.at], end: map[endN - 1] + 1, whole };
}
