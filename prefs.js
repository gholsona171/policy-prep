/* Personal settings and the owner's switches, ported from pwa/app.js (SWITCHES/settings
   1209-1226, prefs/setPref 1228-1241, speakOn/unlockedAll/passMark 1248-1275, speak
   1312-1320, the read-first record 1005-1013).

   House rule (owner, binding): the pass rules are constants in engine.js. The only
   personal dials are the pass mark (50-100) and these switches: reading aloud,
   "study any section, in any order", showing the leaderboard and the repeat-miss rule
   (Anton, 9 Dec 2026). Nothing else is a setting.

   Personal prefs keep pwa's shape exactly ({ speak, unlockAll, formats, passMark,
   simple, audioSpeed, audioPos, ... }). In prod they live under the archive's own key
   'policy-prep-prefs', so one setting applies on both sides; the test copy keeps its
   own (config PREFS_KEY). Keys this app adds (audioPos entries named "<course>/<id>")
   never collide with the archive's (plain policy ids).

   The owner's switches (app_settings: allow_self_signup, show_pdf, require_read_first)
   are read on every sync (written only by the owner, on #/controls, owner-controls.js), and kept on the phone because the table can
   only be read once signed in. */

import { NS, PREFS_KEY } from './config.js';
import { db } from './supa.js';

export function prefs() {
  try { return { speak: null, unlockAll: false, formats: {}, ...JSON.parse(localStorage.getItem(PREFS_KEY)) }; } catch { return { speak: null, unlockAll: false, formats: {} }; }
}
export function setPref(key, value) {
  const p = prefs();
  p[key] = value;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* not kept on this phone */ }
}

/** Reading aloud: off unless this person switched it on. */
export const speakOn = () => prefs().speak === true;
/** "Let me study any section, in any order". */
export const unlockedAll = () => prefs().unlockAll === true;
/** The pass mark: this person's own, default 90, clamped 50-100. */
export const passMark = () => {
  const n = Number(prefs().passMark);
  return Number.isFinite(n) && n >= 50 && n <= 100 ? n : 90;
};

/** The leaderboard: ON unless this person switched it off (pwa leaderboardOn, app.js:1258;
    the same pref name, so the switch is shared with the archive side in prod). */
export const leaderboardOn = () => prefs().leaderboard !== false;

/** The repeat-miss rule (engine gate rule 3): ON unless this person switched it off
    (Anton, 9 Dec 2026, each person for themselves). Off, a policy clears on coverage and
    the pass mark alone. */
export const repeatBlockOn = () => prefs().repeatMissBlock !== false;

/** Reads a question or a verdict out loud with the phone's own voice, when switched on. */
export function speak(text) {
  if (!speakOn() || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    u.rate = 1;
    speechSynthesis.speak(u);
  } catch { /* a phone that will not speak is not a reason to stop the quiz */ }
}

export function setSpeak(on) {
  setPref('speak', on);
  if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
}

/* ------------------------------------------------------------- owner's switches */

const SWITCHES_KEY = `${NS}switches`;

/** The owner's switches as last read: { allow_self_signup, show_pdf, require_read_first }. */
export function switches() {
  try { return JSON.parse(localStorage.getItem(SWITCHES_KEY)) || {}; } catch { return {}; }
}

/** Reads the owner's switches (read only). */
export async function pullSwitches() {
  try {
    const rows = await db('app_settings?select=allow_self_signup,show_pdf,require_read_first&limit=1');
    if (Array.isArray(rows) && rows[0]) localStorage.setItem(SWITCHES_KEY, JSON.stringify(rows[0]));
  } catch { /* keep what we had */ }
}

/* ------------------------------------------------------------- read first */

/* Who has opened what is a nudge for require_read_first, not a record worth syncing,
   so it stays on the phone (pwa keeps it the same way). */
const READ_KEY = `${NS}read`;
const readSet = () => { try { return JSON.parse(localStorage.getItem(READ_KEY)) || []; } catch { return []; } };
export const hasRead = (spec, id) => readSet().includes(`${spec.id}/${id}`);
export function markRead(spec, id) {
  const seen = readSet();
  const k = `${spec.id}/${id}`;
  if (!seen.includes(k)) { try { localStorage.setItem(READ_KEY, JSON.stringify(seen.concat(k))); } catch { /* not kept */ } }
}
