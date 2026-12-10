/* #/customers (masters only, Anton 5 Dec 2026): selling access from the phone, on the
   Updated side. The same jobs as the archive's "Selling access" card (archive/app.js
   createCustomer / loadCustomers): add a person (email, a sayable password, how long,
   a note), see who has access and on which device(s), and per person Release device,
   New password and Revoke, each armed with a "Sure?" tap.

   Anton, 10 Dec 2026: per person "Allow 2 devices" / "Back to 1 device"
   (master_set_devices, 042). Going back to 1 keeps their oldest device; it asks "Sure?".

   Every action is a database function that checks for itself that the caller is a master
   (master_add_customer, master_list_customers, master_release_device,
   master_reset_password, master_revoke, master_set_devices), so hiding the link from customers is a courtesy,
   not the security. Passwords cannot be shown later (stored one-way): a new account or a
   reset shows the password once.

   Anton, 5 Dec 2026: the link to give people sits at the top with its own Copy button,
   and the handout copies as a message ready to send: the app link, how to put it on
   the home screen, their email and their password. */

import { rpc } from './supa.js';
import { esc, plural } from './view.js';

const LENGTHS = [['', 'No expiry'], ['30', '30 days'], ['90', '90 days'], ['180', '6 months'], ['365', '1 year']];

const STYLE = `<style id="cu-style">
  .cu .seg { display: flex; flex-wrap: wrap; gap: 8px; }
  .cu .seg button { flex: 1 1 28%; min-height: 44px; border-radius: 12px; border: 1px solid var(--line2);
    background: var(--card); color: var(--text2); font-weight: 600; }
  .cu .seg button[aria-pressed="true"] { color: var(--teal); border-color: var(--teal-line); }
  .cu .handout { padding: 16px; border-radius: 16px; background: var(--teal-bg); border: 1px solid var(--teal-line);
    font-size: 17px; line-height: 1.6; overflow-wrap: anywhere; }
  .cu .crow { padding: 14px 16px; border-radius: 16px; background: var(--card); border: 1px solid var(--line); }
  .cu .crow .who { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .cu .crow .nums { font-size: 13px; color: var(--dim); margin-top: 4px; line-height: 1.5; overflow-wrap: anywhere; }
  .cu .crow .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .cu .crow .acts button { flex: 1 1 auto; min-height: 40px; }
  .cu .crow.gone { opacity: .6; }
</style>`;

/** Said out loud down a phone line, so no l/1 and no O/0 to argue about. */
function rollPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let out = '';
  for (let i = 0; i < 10; i++) {
    const pool = i === 4 || i === 9 ? digits : letters;
    out += pool[bytes[i] % pool.length];
  }
  return out[0].toUpperCase() + out.slice(1);
}

const day = (t) => String(t ?? '').slice(0, 10);

/** This app's own address (the live one on the live app, the test one on the test link). */
export const appLink = () => (location.origin + location.pathname).replace(/(index|tour-dev)\.html$/, '');

/** What gets pasted into a text or email for a new customer. */
const message = (email, password) => [
  `Policy Prep: ${appLink()}`,
  'Open it in Safari, tap Share, then Add to Home Screen.',
  `Email: ${email}`,
  `Password: ${password}`,
  'You will choose your own password the first time you sign in.',
].join('\n');

export async function renderCustomers(el, go) {
  el.innerHTML = `${STYLE}<div class="cu"><div class="loading">Loading</div></div>`;
  const box = el.querySelector('.cu');
  let master = false;
  try { master = (await rpc('is_master')) === true; } catch { master = false; }
  if (!master) { el.innerHTML = '<div class="loading">Not available</div>'; return; }

  box.innerHTML = `<div class="top"><button class="pill-btn" id="back">‹ Back</button></div>
    <h1 class="hero" style="font-size:28px;margin:8px 0 6px">Customers</h1>
    <div class="meta small" style="margin-bottom:14px">Only you see this. Add a paying person, give a new
      password, allow a second device, free a device or take access away.</div>
    <div class="stack">
      <div class="card stack tight">
        <div class="label">The link to give people</div>
        <div style="overflow-wrap:anywhere;font-weight:600" id="link"></div>
        <button class="btn ghost wide" id="copylink">Copy the link</button>
      </div>
      <div class="meta small tealtxt" id="msg" role="status"></div>
      <div class="handout" id="handout" hidden></div>
      <button class="btn wide" id="addbtn">Add a person</button>
      <div class="card stack" id="form" hidden>
        <div class="label">New person</div>
        <input class="search" type="email" id="email" placeholder="Their email" inputmode="email"
          autocapitalize="none" autocorrect="off" spellcheck="false">
        <div class="row">
          <input class="search" type="text" id="pass" placeholder="Password" style="flex:1;min-width:0"
            autocapitalize="none" autocorrect="off" spellcheck="false">
          <button class="btn ghost" id="roll" style="flex:0 0 auto">New one</button>
        </div>
        <div class="meta2">How long</div>
        <div class="seg" id="len">${LENGTHS.map(([v, t]) => `<button data-d="${v}" aria-pressed="${v === ''}">${t}</button>`).join('')}</div>
        <input class="search" type="text" id="note" placeholder="Who they are, what they paid">
        <button class="btn wide" id="create">Create their account</button>
        <button class="btn quiet wide" id="cancel">Cancel</button>
        <div class="meta small">They will be asked to choose their own password the first time they sign in.</div>
      </div>
      <div class="label" style="margin-top:6px">Who has access</div>
      <input class="search" id="q" type="search" placeholder="Search email or note" autocomplete="off">
      <div class="meta small" id="count"></div>
      <div class="stack tight" id="list"><div class="loading">Loading</div></div>
    </div>`;
  window.scrollTo(0, 0);
  const $ = (id) => box.querySelector(`#${id}`);
  const say = (t) => { $('msg').textContent = t; };
  $('back').onclick = () => go('#/settings');
  $('link').textContent = appLink();
  $('copylink').onclick = () => {
    navigator.clipboard?.writeText(appLink())
      .then(() => say('Link copied. Paste it to them.'))
      .catch(() => say('Could not copy. The address is above.'));
  };

  let days = '';
  const showForm = (open) => {
    $('form').hidden = !open;
    $('addbtn').hidden = open;
    if (!open) return;
    $('email').value = '';
    $('note').value = '';
    $('pass').value = rollPassword();
    days = '';
    box.querySelectorAll('[data-d]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.d === '')));
    $('handout').hidden = true;
    say('Their account is made the moment you tap Create.');
    $('email').focus();
  };
  const handout = (title, email, password, foot) => {
    $('handout').innerHTML = `<b>${esc(title)}</b><br>${esc(appLink())}<br>${esc(email)}<br>${esc(password)}<br>
      <span class="meta small">${esc(foot)}</span>
      <button class="btn wide" id="copymsg" style="margin-top:10px">Copy message to send</button>`;
    $('handout').hidden = false;
    $('copymsg').onclick = () => {
      navigator.clipboard?.writeText(message(email, password))
        .then(() => say('Copied: the link, their email and password. Paste it into a text or email to them.'))
        .catch(() => say('Could not copy. Read the lines above to them.'));
    };
    say('Tap Copy message to send, then paste it to them.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  $('addbtn').onclick = () => showForm(true);
  $('cancel').onclick = () => { showForm(false); say(''); };
  $('roll').onclick = () => { $('pass').value = rollPassword(); };
  box.querySelectorAll('[data-d]').forEach((b) => {
    b.onclick = () => {
      days = b.dataset.d;
      box.querySelectorAll('[data-d]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    };
  });
  $('create').onclick = async () => {
    const email = $('email').value.trim().toLowerCase();
    const password = $('pass').value.trim();
    if (!email || password.length < 8) { say('Their email, and a password of at least 8 characters.'); return; }
    $('create').disabled = true;
    say('Creating...');
    try {
      const r = await rpc('master_add_customer', {
        p_email: email, p_password: password, p_days: days ? Number(days) : null, p_note: $('note').value.trim() || null,
      });
      showForm(false);
      handout(r.created ? 'Account created' : 'Existing account: access renewed, password reset', r.email, r.password,
        r.expires_at ? `Access until ${day(r.expires_at)}` : 'Access does not expire');
      await load();
    } catch (e) { say(navigator.onLine ? e.message : 'Needs a connection. Try again on signal.'); }
    $('create').disabled = false;
  };

  /** A button that needs a second tap within 4 s ("Sure?") before `act` runs. */
  const armed = (b, label, act) => {
    b.onclick = async () => {
      if (b.dataset.armed !== '1') {
        b.dataset.armed = '1';
        b.textContent = 'Sure?';
        setTimeout(() => { b.dataset.armed = ''; b.textContent = label; }, 4000);
        return;
      }
      b.disabled = true;
      try { await act(); } catch (e) { say(navigator.onLine ? e.message : 'Needs a connection. Try again on signal.'); }
      b.disabled = false;
    };
  };

  let rows = [];
  const draw = () => {
    const q = $('q').value.trim().toLowerCase();
    const shown = rows.filter((r) => !q || `${r.email ?? ''} ${r.note ?? ''}`.toLowerCase().includes(q));
    const live = rows.filter((r) => r.live).length;
    $('count').textContent = `${plural(live, 'person', 'people')} with access${rows.length > live
      ? `, ${rows.length - live} expired` : ''}${q ? `. ${shown.length} matching "${q}"` : ''}.`;
    $('list').innerHTML = shown.map((r, i) => `<div class="crow${r.live ? '' : ' gone'}">
        <div class="who">${esc(r.email)}</div>
        <div class="nums">${r.live ? (r.expires_at ? `Until ${day(r.expires_at)}` : 'No expiry') : `Expired ${day(r.expires_at)}`}
          · added ${day(r.granted_at)}${r.note ? ` · ${esc(r.note)}` : ''}<br>
          ${r.device_label ? `On ${esc(r.device_label)} since ${day(r.device_claimed)}` : 'No device yet'}
          · ${(r.max_devices ?? 1) > 1 ? `<b>${r.max_devices} devices allowed</b>` : '1 device allowed'}</div>
        <div class="acts">
          <button class="btn ghost" data-act="devices" data-i="${i}">${(r.max_devices ?? 1) > 1 ? 'Back to 1 device' : 'Allow 2 devices'}</button>
          ${r.device_label ? `<button class="btn ghost" data-act="release" data-i="${i}">Release device</button>` : ''}
          <button class="btn ghost" data-act="newpass" data-i="${i}">New password</button>
          <button class="btn ghost" data-act="revoke" data-i="${i}">Revoke</button>
        </div>
      </div>`).join('') || `<div class="meta">${rows.length ? 'Nobody matches.' : 'Nobody has been given access yet.'}</div>`;
    $('list').querySelectorAll('[data-act]').forEach((b) => {
      const r = shown[Number(b.dataset.i)];
      if (b.dataset.act === 'devices') {
        const two = (r.max_devices ?? 1) > 1;
        const setTo = async (n) => {
          const x = await rpc('master_set_devices', { p_email: r.email, p_max: n });
          say(n > 1 ? `${x.email} can now be signed in on 2 devices at once.`
            : `${x.email} is back to 1 device.${x.freed ? ' Their newest device lost its place; the oldest keeps it.' : ''}`);
          await load();
        };
        if (two) armed(b, 'Back to 1 device', () => setTo(1));
        else b.onclick = async () => {
          b.disabled = true;
          try { await setTo(2); } catch (e) { say(navigator.onLine ? e.message : 'Needs a connection. Try again on signal.'); }
          b.disabled = false;
        };
      } else if (b.dataset.act === 'release') {
        armed(b, 'Release device', async () => {
          await rpc('master_release_device', { p_email: r.email });
          say(`${r.email} can now sign in on a new device. The first one in takes the place.`);
          await load();
        });
      } else if (b.dataset.act === 'newpass') {
        armed(b, 'New password', async () => {
          const x = await rpc('master_reset_password', { p_email: r.email, p_password: rollPassword() });
          handout('New password set', x.email, x.password, 'Their old password stopped working just now.');
        });
      } else {
        armed(b, 'Revoke', async () => {
          await rpc('master_revoke', { p_email: r.email });
          say(`${r.email} can no longer see the courses. Their phone is cleared on its next sync.`);
          await load();
        });
      }
    });
  };
  const load = async () => {
    try {
      rows = (await rpc('master_list_customers')) ?? [];
      draw();
    } catch (e) {
      $('list').innerHTML = `<div class="meta">Could not load the list. ${esc(e.message)}</div>`;
    }
  };
  $('q').oninput = draw;
  await load();
}
