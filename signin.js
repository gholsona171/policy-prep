/* The sign-in screen (with self sign-up where allowed) and the temporary-password wall,
   ported from pwa/app.js: doAuth 1614, applySettings 1302-1307 (the allow_self_signup
   switch), enforceTempPassword 1686, the npSave handler 1695, afterSignIn 1712, the
   sign-in/sign-up wiring 1725-1726, and the boot-time wall check 2011. Screens are drawn
   in the Night Shift look instead of pwa's #auth / #newpass markup.

   Sign-up shows only when the build allows it (config ALLOW_SIGNUP: prod yes, test no)
   AND the owner's switch app_settings.allow_self_signup is not false (prefs.js reads
   it, never writes it); like pwa, a phone that has never seen it shows the button. */

import { signIn, signUp, changePassword, rpc } from './supa.js';
import { TEST_COPY, ALLOW_SIGNUP } from './config.js';
import { switches } from './prefs.js';
import { claimThisDevice, MSG_KEY } from './auth.js';
import { esc } from './view.js';

const signupShown = () => ALLOW_SIGNUP && switches().allow_self_signup !== false;

const NO_FIX = 'autocapitalize="none" autocorrect="off" spellcheck="false"';

/** The sign-in screen. `onIn` runs once this device holds the account's slot. */
export function renderSignIn(root, onIn) {
  let msg = '';
  try { msg = sessionStorage.getItem(MSG_KEY) || ''; sessionStorage.removeItem(MSG_KEY); } catch { /* none */ }
  const withSignup = signupShown();
  root.innerHTML = `<main><div style="padding:56px 4px 0">
      <div class="eyebrow">Policy Prep</div>
      <div class="hero">Sign in</div>
      ${TEST_COPY ? '' : '<div class="meta" style="margin-top:10px">Sign in once. After that it stays signed in and pulls new material by itself. Access is per person and works on one device at a time.</div>'}
    </div>
    <form class="stack" id="authform" style="padding-top:28px" novalidate>
      ${TEST_COPY ? '<div class="card"><div class="label" style="color:var(--warn)">Test copy</div><div class="meta2" style="margin-top:4px">This is a private test copy. Sign in with the account you already have.</div></div>' : ''}
      <input class="search" id="email" type="email" inputmode="email" autocomplete="username" placeholder="Email" aria-label="Email" ${NO_FIX}>
      <input class="search" id="password" type="password" autocomplete="current-password" placeholder="Password" aria-label="Password" ${NO_FIX}>
      <button class="btn big wide" id="signin" type="submit">Sign in</button>
      ${withSignup ? '<button class="btn ghost wide" id="signup" type="button">Create an account</button>' : ''}
      <div class="meta2" id="authmsg" role="status">${esc(msg)}</div>
    </form></main>`;
  const say = (t) => { root.querySelector('#authmsg').textContent = t; };
  const buttons = () => root.querySelectorAll('#signin, #signup');

  async function doAuth(fn, label) {
    // Lowercased: Supabase stores emails lowercase, and a phone keyboard capitalises.
    const email = root.querySelector('#email').value.trim().toLowerCase();
    const password = root.querySelector('#password').value;
    if (!email || !password) { say('Email and password, please.'); return; }
    say(`${label}...`);
    buttons().forEach((b) => { b.disabled = true; });
    try {
      const d = await fn(email, password);
      if (!d.access_token) {
        say('Account created. Check your email to confirm, then sign in.');
      } else {
        if (!(await claimThisDevice())) return;
        onIn();
        return;
      }
    } catch (err) { say(err.message); }
    buttons().forEach((b) => { b.disabled = false; });
  }

  root.querySelector('#authform').onsubmit = (e) => { e.preventDefault(); doAuth(signIn, 'Signing in'); };
  const up = root.querySelector('#signup');
  if (up) up.onclick = () => doAuth(signUp, 'Creating account');
}

/** The temporary-password wall. A master-set password was read out loud at the counter,
    so the next sign-in must choose its own before anything else. Resolves false at once
    when the password is the account's own (or the check cannot run: offline or an old
    server never locks anyone out); otherwise draws the wall and resolves true once the
    new password is saved. */
export async function tempPasswordWall(root) {
  try {
    if (await rpc('password_is_temp') !== true) return false;
  } catch { return false; }
  return new Promise((resolve) => {
    root.innerHTML = `<main><div style="padding:56px 4px 0">
        <div class="eyebrow">Policy Prep</div>
        <div class="hero">Make it yours</div>
        <div class="meta" style="margin-top:10px">The password you signed in with was a temporary one, read out when your
          account was set up. Pick your own now - nobody else will ever know it, and nobody can look it up, not even the owner.</div>
      </div>
      <form class="stack" id="npform" style="padding-top:28px" novalidate>
        <input class="search" id="npNew" type="password" autocomplete="new-password" placeholder="New password (8 or more characters)" aria-label="New password" ${NO_FIX}>
        <input class="search" id="npAgain" type="password" autocomplete="new-password" placeholder="Same password again" aria-label="Same password again" ${NO_FIX}>
        <button class="btn big wide" id="npSave" type="submit">Set my password</button>
        <div class="meta2" id="npMsg" role="status"></div>
      </form></main>`;
    const $ = (id) => root.querySelector(`#${id}`);
    $('npform').onsubmit = async (e) => {
      e.preventDefault();
      const a = $('npNew').value;
      const b = $('npAgain').value;
      if (a.length < 8) { $('npMsg').textContent = 'Eight characters or more.'; return; }
      if (a !== b) { $('npMsg').textContent = 'Those two do not match.'; return; }
      $('npSave').disabled = true;
      $('npMsg').textContent = 'Saving...';
      try {
        await changePassword(a);
        await rpc('password_made_own');
        resolve(true);
        return;
      } catch (err) { $('npMsg').textContent = err.message; }
      $('npSave').disabled = false;
    };
  });
}
