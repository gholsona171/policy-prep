/* The app tells on itself, exactly as pwa/app.js:1987-2004 does: an uncaught error
   becomes one client_errors row the master can read from the PC. Hard-capped per page
   load, signed in and online only, and every step is swallowed: telemetry must never
   be able to hurt the app. The build number says which build sent it (100 and up are
   this app; the archive side keeps reporting its own 49). */

import { BUILD } from './config.js';
import { db, signedIn, currentUserId } from './supa.js';

let errorsSent = 0;

export function reportError(message, stack) {
  try {
    if (errorsSent >= 3 || !signedIn() || !navigator.onLine) return;
    errorsSent++;
    db('client_errors', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        user_id: currentUserId(), build: BUILD,
        message: String(message).slice(0, 500), stack: String(stack ?? '').slice(0, 2000),
        ua: navigator.userAgent.slice(0, 300),
      },
    }).catch(() => {});
  } catch { /* never let telemetry hurt the app */ }
}

window.addEventListener('error', (e) => reportError(e.message, e.error?.stack));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason?.message ?? e.reason, e.reason?.stack));
