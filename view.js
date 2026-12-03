/* Small drawing helpers shared by every screen. */

import { href } from './data.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Progress ring. size 64 for cards, 96 for the Study header. */
export function ring(done, total, size = 96, label = '') {
  const stroke = size >= 90 ? 10 : 7;
  const r = size / 2 - stroke / 2 - 1;
  const c = 2 * Math.PI * r;
  const len = total ? Math.max(done ? 3 : 0, (done / total) * c) : 0;
  const mid = size / 2;
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img"
    aria-label="${esc(label || `${done} of ${total} passed`)}">
    <circle cx="${mid}" cy="${mid}" r="${r}" fill="none" stroke="#222830" stroke-width="${stroke}"/>
    ${len ? `<circle cx="${mid}" cy="${mid}" r="${r}" fill="none" stroke="#4FD1C0" stroke-width="${stroke}"
      stroke-dasharray="${len.toFixed(1)} ${c.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 ${mid} ${mid})"/>` : ''}
    ${size >= 90 ? `<text x="${mid}" y="${mid + 7}" text-anchor="middle" fill="#E9EDF2" font-size="22">${done}</text>` : ''}
  </svg>`;
}

const svg = (d) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  study: svg('<path d="M4 5h7v14H4zM13 5h7v14h-7z"/>'),
  exam: svg('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>'),
  read: svg('<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7"/>'),
  progress: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  pause: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>',
  audio: svg('<path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>'),
};

export const TABS = [
  ['study', 'Study'], ['exam', 'Exam'], ['read', 'Read'], ['progress', 'Progress'],
];

/** The tab bar of one course (data.js COURSES): its tabs link inside that course. */
export function tabBar(active, spec) {
  return `<nav class="tabs" aria-label="${esc(spec.name)} sections">${TABS.map(([id, name]) =>
    `<a href="${esc(href(spec, id))}" data-tour="tab-${id}" ${id === active ? 'aria-current="page"' : ''}>${ICONS[id]}${name}</a>`).join('')}</nav>`;
}

/** Status text for a policy or pillar row. */
export function statusText(info) {
  if (info.status === 'passed') {
    const pct = info.passedRec?.pct ?? info.gate.bestPct;
    return pct != null ? `${pct}%` : 'Passed';
  }
  if (info.status === 'focus') return 'In focus';
  if (info.status === 'reading') return 'Reading only';
  if (info.status === 'open') return 'Open';   // "study any section" is on
  return 'Locked';
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
