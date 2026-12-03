import { SUPABASE_URL, SUPABASE_ANON_KEY, SESSION_KEY, DEVICE_KEY } from './config.js';

/* A deliberately tiny Supabase client: sign in, refresh, and read/write tables.
   Ported from pwa/supa.js. Differences, all on purpose:
   - the session key comes from config.js (test copy: its own key, so signing out of the
     test copy never signs out the live app; prod: the live app's key);
   - the PDF call takes a course and a document (get_course_pdf). */

/* This phone's identity, minted once on first run and shared with the live app (the
   key is the same in every build). The server compares it to the registered slot on
   every content read; the id proves nothing by itself. */
export function deviceId() {
  let id = null;
  try { id = localStorage.getItem(DEVICE_KEY); } catch { /* fall through */ }
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
    try { localStorage.setItem(DEVICE_KEY, id); } catch { /* memory-only session */ }
  }
  return id;
}

/** A short human name for this device, shown to the master when a slot is locked. */
export function deviceLabel() {
  const ua = navigator.userAgent || '';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows browser';
  if (/Macintosh/.test(ua)) return 'Mac browser';
  return 'a device';
}

export function session() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { return null; }
}
function setSession(s) {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* storage refused: the session lives as long as this page */ }
}
export function signedIn() { return !!session()?.access_token; }
export function currentUserId() { return session()?.user?.id ?? null; }
export function currentEmail() { return session()?.user?.email ?? null; }

async function authCall(path, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.msg || data.message || `sign-in failed (${res.status})`);
  return data;
}

export async function signIn(email, password) {
  const d = await authCall('token?grant_type=password', { email, password });
  setSession({ ...d, expires_at: Date.now() + (d.expires_in ?? 3600) * 1000 });
  return d;
}

/** Self sign-up (pwa/supa.js signUp). Only offered where the build and the owner's
    allow_self_signup switch both allow it (auth.js). */
export async function signUp(email, password) {
  const d = await authCall('signup', { email, password });
  // With email confirmation on, signup returns no tokens: the account exists but is not
  // usable until confirmed. Say so rather than silently appearing to work.
  if (d.access_token) setSession({ ...d, expires_at: Date.now() + (d.expires_in ?? 3600) * 1000 });
  return d;
}

export function signOut() { setSession(null); }

/** Changes the signed-in account's own password (pwa/supa.js changePassword). The token
    is the account, so this cannot be aimed at anyone else. */
export async function changePassword(newPassword) {
  const token = await fresh();
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: newPassword }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.msg || data.error_description || data.message || 'that password was refused');
  return true;
}

/** Keeps the token alive so the app does not log itself out mid-week. */
async function fresh() {
  const s = session();
  if (!s) throw new Error('not signed in');
  if (s.expires_at && Date.now() < s.expires_at - 60000) return s.access_token;
  const d = await authCall('token?grant_type=refresh_token', { refresh_token: s.refresh_token });
  setSession({ ...s, ...d, expires_at: Date.now() + (d.expires_in ?? 3600) * 1000 });
  return d.access_token;
}

/** The current access token, refreshed if stale (the audio download needs it). */
export async function authToken() { return fresh(); }

/** Calls a database function, with this phone's device id on the request. */
export async function rpc(name, args = {}) {
  const token = await fresh();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-device-id': deviceId(),
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
  // Postgres raises are the useful message; show that, not "400".
  if (!res.ok) throw new Error(data?.message || data?.hint || text || `${name} failed`);
  return data;
}

/** One course document, fetched fresh every time through a database function that
    checks live access on every request (see pwa/supa.js policyPdfBytes for why this
    is never a signed storage link). */
export async function coursePdfBytes(course, doc) {
  const base64 = await rpc('get_course_pdf', { p_course: course, p_doc: doc });
  if (typeof base64 !== 'string' || !base64) throw new Error('that document is not on file');
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** REST helper. `path` is everything after /rest/v1/, e.g. "courses?select=*". */
export async function db(path, { method = 'GET', body, prefer, range } = {}) {
  const token = await fresh();
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'x-device-id': deviceId(),
  };
  if (prefer) headers.Prefer = prefer;
  if (range) headers.Range = range;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

/* The API hands back at most 1000 rows per request and says nothing about the rest
   (measured 21 Aug 2026, see pwa/supa.js). Every list that can grow is walked page by
   page until a short page comes back, the only honest end of a list. */
const PAGE = 1000;
export async function dbAll(path, { pageSize = PAGE, maxPages = 500 } = {}) {
  const out = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const rows = await db(path, { range: `${from}-${from + pageSize - 1}` });
    if (!Array.isArray(rows)) return page === 0 ? rows : out;
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
  throw new Error(`${path}: more than ${maxPages * pageSize} rows, refusing to guess`);
}
