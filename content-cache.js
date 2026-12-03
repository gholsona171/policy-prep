/* Course content on the phone, one record per course, in IndexedDB (localStorage has
   an iOS cliff near 5 MB: see pwa/content-store.js for the night that cost). Content is
   a read-only mirror of the server, so losing it is never data loss; the next open
   refills it. The database name carries the build's namespace, so the test copy, the
   new app and the archive side never share or clear each other's content. */

import { NS } from './config.js';

const DB_NAME = `${NS}content`;
const STORE = 'courses';

function open() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('this browser has no IndexedDB')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('could not open IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
  });
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result ?? null);
    t.onerror = () => reject(t.error || new Error('IndexedDB write failed'));
    t.onabort = () => reject(t.error || new Error('IndexedDB transaction aborted'));
  });
}

/** The stored record of one course, or null. */
export async function readCourse(id) {
  const db = await open();
  try { return await tx(db, 'readonly', (s) => s.get(id)); } finally { db.close(); }
}

export async function writeCourse(id, record) {
  const db = await open();
  try { await tx(db, 'readwrite', (s) => s.put(record, id)); } finally { db.close(); }
}

/** Drops every course's content (sign-out, revocation). */
export function clearAllContent(name = DB_NAME) {
  return new Promise((resolve) => {
    if (!('indexedDB' in window)) { resolve(); return; }
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}
