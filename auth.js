/* The device lock, revocation, the update push and leaving, ported from pwa/app.js
   (claimThisDevice 1636, enforceAccess 1664, obeyMinBuild 1289, the sign-out wiring 1728).
   The sign-in screen and the temporary-password wall are in signin.js.

   Wiping: every key this build owns starts with NS; the device id is shared on purpose
   and is never wiped. The archive side's copy of the account (config ARCHIVE) is cleared
   too, because both sides share one sign-in: in prod that is the live app's storage, in
   the test copy the test archive's own pptest-archive-* storage, so the test copy never
   touches the live app's data. The page is then reloaded, so nothing of the old
   account survives in memory either; the reason rides across in sessionStorage. */

import { signOut, rpc, db, deviceId, deviceLabel } from './supa.js';
import { NS, BUILD, ARCHIVE, AUDIO_CACHE, PREFS_KEY } from './config.js';
import { clearAllContent } from './content-cache.js';

/** Where the reason for a sign-out waits across the reload (read by signin.js). */
export const MSG_KEY = `${NS}authmsg`;

async function wipeLocal() {
  try {
    const mine = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      // Personal settings stay, as in pwa (its sign-out keeps policy-prep-prefs too).
      if (k && k.startsWith(NS) && k !== PREFS_KEY) mine.push(k);
    }
    mine.forEach((k) => localStorage.removeItem(k));
    ARCHIVE.localStorage.forEach((k) => localStorage.removeItem(k));
  } catch { /* storage refused: nothing was kept either */ }
  await clearAllContent().catch(() => {});
  await clearAllContent(ARCHIVE.indexedDB).catch(() => {});
  if ('caches' in window) {
    await caches.delete(AUDIO_CACHE).catch(() => {});
    await caches.delete(ARCHIVE.audioCache).catch(() => {});
  }
}

/** Signs out, clears this account from the phone, and starts the app over on the
    sign-in screen with `message` shown there. */
export async function leave(message = '') {
  signOut();
  await wipeLocal();
  try { if (message) sessionStorage.setItem(MSG_KEY, message); } catch { /* shown nowhere, still signed out */ }
  location.replace(location.pathname + location.search);
}

/* The device lock, client side. The server refuses content to any device but the
   registered one regardless; this says WHY the screen would otherwise be empty. */
export async function claimThisDevice() {
  try {
    const r = await rpc('claim_device', { p_device_id: deviceId(), p_label: deviceLabel() });
    if (r?.ok) return true;
    await leave(`This account is locked to ${r?.holder ? `another device (${r.holder})` : 'another device'}.`
      + ' Ask the person who sold you access to release it, then sign in again.');
    return false;
  } catch {
    // Offline at boot: the server still refuses content if this device lost the slot.
    return true;
  }
}

/* Revoke means revoked (Anton, 22 Sep 2026): on every open and sync the phone asks
   whether access still stands; a no scrubs everything local and says so. Offline
   fails open: a basement is not a revocation. */
export async function enforceAccess() {
  try {
    const state = await rpc('my_access');
    if (state === 'ok') return true;
    await leave(state === 'expired'
      ? 'Your access has expired. Renew with the person who sold you access, then sign in again.'
      : 'Your access has been revoked. If you believe this is a mistake, contact the person who sold you access.');
    return false;
  } catch { return true; }
}

/* The master's update push. app_release.min_build is the floor; a phone below it reloads
   into the newest build now. Once per app-open per floor, so it can never loop. Read
   only: nothing in this app writes app_release (Anton, 5 Dec 2026: no push button; every
   phone already checks for a new build on open and on return, see app.js "Updates"). */
export async function obeyMinBuild() {
  let floor = 0;
  try {
    const rows = await db('app_release?select=min_build&limit=1');
    floor = Number(rows?.[0]?.min_build) || 0;
  } catch { return; }
  if (floor <= BUILD || !navigator.onLine) return;
  try {
    if (sessionStorage.getItem(`${NS}forced`) === String(floor)) return;
    sessionStorage.setItem(`${NS}forced`, String(floor));
  } catch { return; }
  navigator.serviceWorker?.getRegistration?.().then((r) => r?.update()).catch(() => {});
  location.reload();
}
