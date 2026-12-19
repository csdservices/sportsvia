import { openViewer } from '../viewer.js';
import { FIELDS, defaultFields, fieldsProblem, wwccWords, actRegWord, wwccStateOf } from '../qualfields.js';
// SportsVIA admin portal: the verification queue, Blue Card notices, qualification requests,
// organisations and system settings, for SportsVIA staff.
const root = document.getElementById('org');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BC_CHECKER = 'https://www.qld.gov.au/law/laws-regulated-industries-and-accountability/queensland-laws-and-regulations/regulated-industries-and-licensing/blue-card/organisations/valid';

// After an update goes live, an app that was already open reloads itself (once per version),
// so nobody is left using an old screen against a newer server.
let svBootVersion = null;
function checkVersion(res) {
  const v = res.headers.get('x-sv-version');
  if (!v || res.headers.get('x-sv-offline')) return;
  if (!svBootVersion) { svBootVersion = v; return; }
  if (v === svBootVersion) return;
  try { if (sessionStorage.getItem('sv-reloaded') === v) return; sessionStorage.setItem('sv-reloaded', v); } catch {}
  location.reload();
}
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts, headers: opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {} });
  checkVersion(res);
  if (res.status === 401) { location.href = '/#/login'; throw new Error('Please sign in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

// ------------------------------------------------------------ shared bits
const ICON = {
  plus: '<path d="M12 5v14M5 12h14"/>', back: '<path d="m15 5-7 7 7 7"/>', down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  home: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M8 17v-5M13 17V8M18 17v-8"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h1.5M13.5 7H15M9 11h1.5M13.5 11H15M9 15h1.5M13.5 15H15M10 21v-3h4v3"/>',
  flow: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/><path d="M5.5 8h1M11.5 8h1M17.5 8h1M5.5 11.5h1M11.5 11.5h1M5.5 15h1"/>',
  receipt: '<path d="M5 3h14v18l-2.5-1.6L14 21l-2-1.6-2 1.6-2.5-1.6L5 21z"/><path d="M9 8h6M9 12h6M9 16h3"/>', key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 20 3M16.5 6.5l3 3M14 9l2.5 2.5"/>',
  check: '<path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>', card: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5 5h14l3 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>', users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  mega: '<path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 9a3 3 0 0 1 0 6M19 6a7 7 0 0 1 0 12"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>', phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  report: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>', list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  tasks: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18M8 15l2 2 4-4"/>',
  ok: '<path d="m5 12 5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  exit: '<path d="M10 17l-5-5 5-5"/><path d="M5 12h11"/><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/>',
  zoom: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M11 8v6M8 11h6"/>', ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  warn: '<path d="M12 4 2 20h20z"/><path d="M12 10v4M12 17h.01"/>', back: '<path d="M15 6l-6 6 6 6"/>',
};
const svg = (n, size = 16, sw = 2.4) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const pill = (tone, text) => `<span class="opill ${tone}">${esc(text)}</span>`;
const dmy = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const when = (iso) => new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
function ago(iso) {
  const mins = Math.max(0, Math.round((Date.now() - when(iso)) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} hr`;
  return `${Math.round(h / 24)} days`;
}
function flash(text, tone = 'ok') {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div'); t.className = `toast ${tone}`; t.setAttribute('role', 'status'); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3100);
}
// A sheet (bottom on phones) for forms; returns the sheet element
function sheet(html) {
  closeSheet();
  const w = document.createElement('div');
  w.className = 'sheet-backdrop'; w.id = 'ccsheet';
  w.innerHTML = `<div class="sheet glass cc-sheet" role="dialog" aria-modal="true"><button class="x cc-x" aria-label="Close" data-close>${svg('x', 18, 2.4)}</button>${html}</div>`;
  w.onclick = (e) => { if (e.target === w || e.target.closest('[data-close]')) closeSheet(); };
  document.body.appendChild(w);
  return w.querySelector('.sheet');
}
function closeSheet() { document.getElementById('ccsheet')?.remove(); }
function confirmBox(title, text, okLabel, danger) {
  return new Promise((resolve) => {
    const w = document.createElement('div');
    w.className = 'drawer-back center-box';
    w.innerHTML = `<div class="glass confirm"><h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
      <div class="row-btns"><button class="btn ghost" data-r="0">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(okLabel)}</button></div></div>`;
    w.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { w.remove(); resolve(b.dataset.r === '1'); }; });
    document.body.appendChild(w);
    w.querySelector('[data-r="1"]').focus();
  });
}

// Standard replies for a reviewer's note. Tap one to add it; tap again to take it out.
// Saved reasons for not accepting (SportsVIA can edit them in the queue's Settings)
let REVIEW_REPLIES = [
  'No file is attached. Please upload a photo or PDF of your certificate.',
  'The photo is blurry or hard to read. Please upload a clearer photo.',
  'Part of the certificate is cut off. Please upload a photo showing the whole certificate.',
  'Please upload both the front and back of the card.',
  'The name doesn’t match your profile. Please check your name or upload the right certificate.',
  'This is a different qualification from the one selected. Please upload the right certificate.',
  'This certificate has expired. Please upload your current one.',
  'The dates entered don’t match the certificate. Please check them.',
  'The card number is missing or doesn’t match the card.',
  'The provider isn’t on the approved list for this qualification.',
  'We couldn’t confirm this card on the official checker. Please check it’s current.',
];

// ------------------------------------------------------------ start
let me = null;
let data = { queue: null, notices: null, requests: null, orgs: null };
let current = null; // record id open in the queue
// Authorisation screen: shown only when this sign-in needs its two-step code (every 2 hours). The admin types it here:
// right code → Access granted → in; wrong code → Access denied → back to the passport.
const intro = (() => {
  let w, ds, st; const timers = [];
  function build() {
  w = document.createElement('div');
  w.className = 'cc-intro'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', 'Control Centre sign-in');
  w.innerHTML = `<div class="ci-grid"></div>
    <div class="ci-panel">
      <div class="ci-top"><img src="/brand/orb.svg" alt="" class="ci-orb"><div><b>SportsVIA</b><span>Control Centre</span></div><span class="ci-secure">${svg('lock', 12, 2.4)} Secure sign-in</span></div>
      <div class="ci-core">
        <div class="ci-label">Authorisation required</div>
        <p class="ci-sub">Enter the 6-digit code from your authenticator app.</p>
        <div class="ci-digits">${'<span class="ci-d"></span>'.repeat(6)}</div>
        <div class="ci-status"><i class="ci-led"></i><span class="ci-st">Connecting</span></div>
        <div class="ci-bar"><i></i></div><div class="ci-extra"></div>
      </div>
      <div class="ci-foot"><span>${new Date().toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', hour12: false, dateStyle: 'medium', timeStyle: 'short' })} AEST</span><span>Re-authorise every 2 hours</span></div>
    </div>`;
  document.body.appendChild(w);
  // Phones: keep the screen the size of the visible area, so the keyboard never covers the code boxes or buttons
  const vv = window.visualViewport;
  if (vv) { const fit = () => { if (!w.isConnected) return vv.removeEventListener('resize', fit); w.style.height = `${vv.height}px`; w.style.top = `${vv.offsetTop}px`; }; vv.addEventListener('resize', fit); fit(); }
  ds = [...w.querySelectorAll('.ci-d')]; st = w.querySelector('.ci-st');
  }
  const clear = () => { timers.forEach(clearInterval); timers.forEach(clearTimeout); timers.length = 0; };
  const close = () => { clear(); if (!w) return; w.classList.add('ci-out'); setTimeout(() => w.remove(), 360); };
  const status = (t, cls) => { st.textContent = t; w.classList.remove('ci-ok', 'ci-no', 'ci-wait'); if (cls) w.classList.add(cls); };
  // Two-step: the admin types their authenticator code here. Resolves once access is granted.
  function gate() {
    build();
    return new Promise((resolve) => {
      w.classList.add('ci-gate'); status('Awaiting code', 'ci-wait');
      
      w.querySelector('.ci-extra').innerHTML = `<input class="ci-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="Code from your authenticator app" autofocus>
        <div class="ci-links"><button type="button" class="btn ghost ci-btn" id="cirec">Use a recovery code</button><a class="btn ghost ci-btn" href="/#/me">Back to passport</a></div>
        <form class="ci-rec" hidden><input class="ci-recin" maxlength="9" autocomplete="off" autocapitalize="characters" placeholder="Recovery code" aria-label="Recovery code"><button class="btn ci-go">Unlock</button></form>`;
      const inp = w.querySelector('.ci-input'), rec = w.querySelector('.ci-rec');
      ds.forEach((d) => { d.textContent = ''; });
      let busy = false;
      const paint = () => { const v = inp.value; ds.forEach((d, i) => { d.textContent = v[i] || ''; d.classList.toggle('typed', !!v[i]); d.classList.toggle('cur', i === v.length && !busy); }); };
      w.addEventListener('click', (e) => { if (!e.target.closest('.ci-links, .ci-rec')) inp.focus(); });
      inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); paint(); if (inp.value.length === 6) submit(inp.value); });
      w.querySelector('#cirec').onclick = () => { rec.hidden = false; w.querySelector('.ci-recin').focus(); };
      rec.onsubmit = (e) => { e.preventDefault(); const v = w.querySelector('.ci-recin').value.trim(); if (v) submit(v, true); };
      async function submit(code, recovery) {
        if (busy) return; busy = true; paint(); inp.blur();
        status('Verifying', 'ci-wait');
        if (!recovery) ds.forEach((d, i) => { const spin = setInterval(() => { d.textContent = Math.floor(Math.random() * 10); }, 40); timers.push(spin); timers.push(setTimeout(() => { clearInterval(spin); d.textContent = code[i]; }, 120 + i * 70)); });
        const wait = new Promise((r) => setTimeout(r, recovery ? 300 : 650));
        let ok = false, msg = '', left = null;
        try {
          const res = await fetch('/api/two-step/verify', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
          const d = await res.json().catch(() => ({})); ok = res.ok; msg = d.error || ''; left = d.recoveryCodesLeft ?? null;
        } catch { msg = 'No connection'; }
        await wait; clear();
        if (ok) {
          ds.forEach((d) => d.classList.add('lock'));
          w.querySelector('.ci-extra').innerHTML = '';
          w.querySelector('.ci-label').textContent = 'Authorised'; w.querySelector('.ci-sub').textContent = 'Opening the Control Centre…';
          status(left != null ? `Access granted · ${left} recovery codes left` : 'Access granted', 'ci-ok');
          setTimeout(() => resolve(close), 650);
        } else {
          ds.forEach((d) => d.classList.add('deny'));
          w.querySelector('.ci-label').textContent = 'Access denied'; w.querySelector('.ci-sub').textContent = /too many/i.test(msg) ? 'Too many tries. Wait 15 minutes before trying again.' : 'That code wasn’t recognised.';
          status('Returning to passport', 'ci-no');
          w.querySelector('.ci-extra').innerHTML = '';
          setTimeout(() => { location.href = '/'; }, 2000);
        }
      }
      paint(); setTimeout(() => inp.focus(), 50);
    });
  }
  return { gate, close };
})();
function agoText(iso) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} h${r ? ` ${r} min` : ''} ago`;
}
start();
async function start() {
  try { me = await api('/me'); } catch { intro.close(); return; }
  // First-time two-step setup happens in the passport app; the code itself is entered on the opening screen
  if (me.person.adminStep === 'setup') { location.href = '/#/admin'; return; }
  if (me.person.adminStep === 'verify') {
    const done = await intro.gate();
    try { me = await api('/me'); } catch { return; }
    done();
  } else if (me.person.isAdmin && me.person.twoStepAt) flash(`Authorisation approved ${agoText(me.person.twoStepAt)}`);
  if (!me.person.isAdmin) {
    root.innerHTML = `<div class="glass soon-card" style="margin:60px auto;max-width:480px"><h1 style="margin-top:0">SportsVIA staff only</h1>
      <p class="muted">This is where SportsVIA checks qualifications. Your account doesn’t have access.</p><a class="btn" href="/">Go to my passport</a></div>`;
    return;
  }
  window.addEventListener('hashchange', render);
  document.addEventListener('keydown', keys);
  render();
}

// The Control Centre's sections, grouped. The phone bar shows the essentials; everything is under More.
const NAV_GROUPS = [
  ['Overview', [['today', 'Today', 'home'], ['business', 'Business', 'chart']]],
  ['Customers', [['orgs', 'Customers', 'building'], ['pipeline', 'Pipeline', 'flow'], ['invoices', 'Invoices', 'receipt'], ['licences', 'Licence keys', 'key']]],
  ['Checking', [['queue', 'Verification queue', 'check'], ['notices', 'Blue Card notices', 'card'], ['certs', 'SA certificates', 'doc'], ['quals', 'Qualifications', 'list'], ['requests', 'Qualification requests', 'inbox']]],
  ['People and messages', [['support', 'Support requests', 'inbox'], ['people', 'People', 'users'], ['cleanup', 'Data clean-up', 'check'], ['announce', 'Announcements', 'mega'], ['enquiries', 'Website enquiries', 'mail']]],
  ['Insights', [['reports', 'Reports', 'report'], ['activity', 'Activity log', 'list'], ['system', 'System', 'gear']]],
  ['Team', [['team', 'SportsVIA team', 'users']]],
];
const NAV = NAV_GROUPS.flatMap(([, items]) => items);
// What each page needs from the person's SportsVIA role (no entry: any staff member)
const PAGE_PERM = { business: 'billing', orgs: 'customers', org: 'customers', person: 'customers', pipeline: 'sales', invoices: 'billing', licences: 'billing', queue: 'check', notices: 'check', certs: 'check', requests: 'check', quals: 'check', qual: 'check',
  people: 'customers', cleanup: 'customers', support: 'support', announce: 'sales', enquiries: 'sales', reports: 'system', activity: 'customers', system: 'system', team: 'team', search: 'customers' };
const can = (perm) => !perm || (me?.person?.adminPerms || []).includes(perm);
const canPage = (id) => can(PAGE_PERM[id]);
const navGroups = () => NAV_GROUPS.map(([g, items]) => [g, items.filter(([id]) => canPage(id))]).filter(([, items]) => items.length);
const phoneBar = () => PHONE_BAR.filter(([id]) => id === 'more' || canPage(id));
const PHONE_BAR = [['today', 'Today', 'home'], ['queue', 'Queue', 'check'], ['search', 'Search', 'search'], ['orgs', 'Customers', 'building'], ['more', 'More', 'more']];
// Pages reached from another page (kept highlighted under their parent in the menu)
const SUB = { person: 'people', org: 'orgs', qual: 'quals' };
// Search everything (Ctrl/Cmd + K): people, customers, licence keys, invoices, and jump to any section
let searchTimer = null;
function openSearch() {
  if (document.getElementById('ccpal')) return;
  const w = document.createElement('div');
  w.className = 'cc-pal-back'; w.id = 'ccpal';
  w.innerHTML = `<div class="cc-pal glass" role="dialog" aria-modal="true" aria-label="Search"><div class="cc-pal-in">${svg('search', 18, 2.4)}<input id="palq" placeholder="Search people, customers, invoices, keys, or a page…" autocomplete="off"><kbd>Esc</kbd></div><div id="palres" class="cc-pal-res"></div></div>`;
  const close = () => { w.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => {
    if (e.key === 'Escape') close();
    const items = [...w.querySelectorAll('.pal-item')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0])?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) w.querySelector('#palq').focus(); else items[i - 1].focus(); }
  };
  document.addEventListener('keydown', key);
  w.onclick = (e) => { if (e.target === w) close(); const a = e.target.closest('a.pal-item'); if (a) close(); };
  document.body.appendChild(w);
  const q = w.querySelector('#palq'), res = w.querySelector('#palres');
  const item = (href, ic, t, sub) => `<a class="pal-item" href="${href}">${svg(ic, 16, 2.2)}<span class="grow"><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></a>`;
  const draw = async () => {
    const t = q.value.trim().toLowerCase();
    const pages = NAV.filter(([id]) => canPage(id)).filter(([, l]) => !t || l.toLowerCase().includes(t)).slice(0, t ? 4 : 8).map(([id, l, ic]) => item(`#/${id}`, ic, l, 'Go to page'));
    if (t.length < 2) { res.innerHTML = `<div class="pal-h">Pages</div>${pages.join('')}`; return; }
    let r = { people: [], organisations: [], licences: [], invoices: [] };
    try { r = await api('/admin/search?q=' + encodeURIComponent(t)); } catch {}
    if (q.value.trim().toLowerCase() !== t) return;
    const sec = (h, list) => (list.length ? `<div class="pal-h">${h}</div>${list.join('')}` : '');
    res.innerHTML = sec('Customers', r.organisations.map((o) => item(`#/org?id=${encodeURIComponent(o.id)}`, 'building', o.name, o.status)))
      + sec('People', r.people.map((p) => item(`#/person?id=${encodeURIComponent(p.id)}`, 'users', p.name, `${p.email} · ${p.publicId}`)))
      + sec('Invoices', r.invoices.map((i) => item('#/invoices', 'receipt', `${i.number} · $${i.total.toFixed(2)}`, `${i.org || ''} · ${i.status}`)))
      + sec('Licence keys', r.licences.map((k) => item('#/licences', 'key', k.code, `${k.plan}${k.org ? ' · ' + k.org : ''}`)))
      + sec('Pages', pages) || '<p class="muted small" style="padding:14px">Nothing found.</p>';
  };
  q.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(draw, 160); };
  q.onkeydown = (e) => { if (e.key === 'Enter') { const a = res.querySelector('.pal-item'); if (a) { location.hash = a.getAttribute('href'); close(); } } };
  draw(); q.focus();
}
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && can('customers')) { e.preventDefault(); openSearch(); } });
// Phone: every section, from the More button
function openMore(active, n) {
  const dr = sheet(`<h2>Control Centre</h2>${navGroups().map(([g, items]) => `<div class="cc-group">${esc(g)}</div><div class="more-grid">${items.map(([id, label, ic]) => `<a href="#/${id}" class="${id === active ? 'on' : ''}" data-close>${svg(ic, 20, 2)}<span>${label}</span>${n[id] ? `<i>${n[id]}</i>` : ''}</a>`).join('')}</div>`).join('')}
    <a class="exit-org" href="/#/me" style="margin-top:14px"><span class="exit-ic">${svg('exit', 18)}</span><span><b>Exit Control Centre</b><small>Go back to my passport</small></span></a>`);
  return dr;
}
function shell(content, active) {
  const n = { queue: data.queue?.length, notices: data.notices?.filter((x) => x.open).length, requests: data.requests?.filter((x) => x.status === 'open').length, certs: data.certs?.filter((x) => x.status === 'pending').length };
  // Already showing the Control Centre: keep the menu exactly where it is (no rebuild, no jump), just swap the page
  const side = root.querySelector('aside.side'), mainEl = root.querySelector('main.content');
  if (side && mainEl && !content.includes('class="spinner"')) {
    side.querySelectorAll('a.nav').forEach((a) => { const id = a.getAttribute('href').slice(2); a.classList.toggle('on', id === active);
      const b = a.querySelector('.badge-n'); if (n[id]) { if (b) b.textContent = n[id]; else a.insertAdjacentHTML('beforeend', `<span class="badge-n">${n[id]}</span>`); } else b?.remove(); });
    root.querySelectorAll('.cc-tabbar a').forEach((a) => { const id = a.dataset.bar; a.classList.toggle('on', id === active || (id === 'more' && !PHONE_BAR.some((x) => x[0] === active))); });
    mainEl.innerHTML = content;
    return;
  }
  root.innerHTML = `
    <aside class="glass side" aria-label="Admin menu">
      <div class="brand org-brand"><img src="/brand/orb.svg" alt="" class="cc-orb"><div class="grow"><div class="org-name">Control Centre</div><div class="meta">SportsVIA staff only</div>${me.person.twoStepAt ? `<div class="meta cc-auth" title="Your two-step code is asked for again every 2 hours">${svg('lock', 12, 2.4)} Authorised ${esc(agoText(me.person.twoStepAt))}</div>` : ''}</div>
        <button type="button" class="theme-btn" id="themebtn" aria-label="Switch to ${document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'} mode">${document.documentElement.dataset.theme === 'light'
          ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>'
          : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'}</button><a class="theme-btn cc-exit-top" href="/#/me" aria-label="Exit Control Centre, back to my passport" title="Exit Control Centre">${svg('exit', 18, 2.2)}</a></div>
      ${can('customers') ? '' : '<!--'}<button type="button" class="cc-search-btn" id="ccsearch">${svg('search', 16, 2.4)}<span>Search everything</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>${can('customers') ? '' : '-->'}
      <nav class="navlist cc-nav" aria-label="Sections">${navGroups().map(([g, items]) => `<div class="cc-group">${esc(g)}</div>${items.map(([id, label, ic]) => `<a class="nav ${id === active ? 'on' : ''}" href="#/${id}">${svg(ic, 17, 2)}<span class="grow">${label}</span>${n[id] ? `<span class="badge-n">${n[id]}</span>` : ''}</a>`).join('')}`).join('')}
        ${can('system') ? `<a class="nav" href="/org/?org=demo#/overview">Demo organisation ${svg('ext', 13)}</a>` : ''}</nav>
      <a class="exit-org" href="/#/me"><span class="exit-ic">${svg('exit', 18)}</span><span><b>Exit Control Centre</b><small>Go back to my passport</small></span></a>
      <div class="small" style="color:var(--faint);padding:6px 12px 0" id="ver"></div>
    </aside>
    <main class="content">${content}</main>
    <nav class="cc-tabbar" aria-label="Main">${phoneBar().map(([id, label, ic]) => `<a class="${id === 'search' ? 'cc-raised ' : ''}${id === active || (id === 'more' && !PHONE_BAR.some((x) => x[0] === active)) ? 'on' : ''}" href="${id === 'search' || id === 'more' ? '#' : '#/' + id}" data-bar="${id}">${svg(ic, 21, 2)}<span>${label}</span>${n[id] ? `<i>${n[id]}</i>` : ''}</a>`).join('')}</nav>`;
  const ccs = document.getElementById('ccsearch'); if (ccs) ccs.onclick = openSearch;
  root.querySelector('[data-bar=search]')?.addEventListener('click', (e) => { e.preventDefault(); openSearch(); });
  root.querySelector('[data-bar=more]').onclick = (e) => { e.preventDefault(); openMore(active, n); };
  document.getElementById('themebtn').onclick = () => {
    const light = document.documentElement.dataset.theme !== 'light';
    try { localStorage.setItem('sv-theme', light ? 'light' : 'dark'); } catch {}
    if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
    document.querySelector('meta[name=color-scheme]')?.setAttribute('content', light ? 'light' : 'dark');
    render();
  };
  root.querySelector('.navlist a.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  fetch('/api/config').then((r) => r.json()).then((c) => { const v = document.getElementById('ver'); if (v) v.textContent = `v${c.version}`; }).catch(() => {});
}
const main = () => document.querySelector('main');

async function render() {
  const [page, qs] = (location.hash.replace(/^#\//, '') || 'today').split('?');
  if ((!NAV.some(([id]) => id === page) && !SUB[page]) || !canPage(page)) { location.hash = '#/today'; return; }
  const params = new URLSearchParams(qs || '');
  const navPage = SUB[page] || page;
  // Leaving the queue: send any decision still waiting to be undone
  if (page !== 'queue') await commitPending();
  if (!data.queue) shell(`<div class="skel" aria-busy="true" aria-label="Loading"><div class="skel-line h"></div><div class="skel-tiles"><div class="skel-block"></div><div class="skel-block"></div><div class="skel-block"></div><div class="skel-block"></div></div>${[0, 1, 2, 3].map(() => '<div class="skel-row"><span class="skel-circle"></span><div><div class="skel-line w60"></div><div class="skel-line w40"></div></div></div>').join('')}</div>`, navPage);
  try {
    // Counts for the menu, then the page
    [data.queue, data.notices, data.requests, data.certs] = can('check') ? await Promise.all([api('/admin/queue'), api('/admin/bluecard-notices'), api('/admin/qualification-requests'), api('/admin/sa-certificates').catch(() => [])]) : [[], [], [], []];
    if (can('check') && !data.qset) { data.qset = await api('/admin/queue/settings').catch(() => null); if (data.qset?.replies?.length) REVIEW_REPLIES = data.qset.replies; }
    shell('', navPage);
    if (me.person.twoStepProblem) main().insertAdjacentHTML('afterbegin', `<details class="cc-alert"><summary><span class="cc-alert-dot"></span><span class="grow"><b>Admin sign-in isn’t protected by a code yet</b><span class="cc-sub">Tap to see how to fix it</span></span><span class="cc-go">›</span></summary>
      <p>The ID_SECRET setting in Cloudflare is missing or shorter than 20 characters, so two-step sign-in can’t start. In Cloudflare go to Workers → sportsvia → Settings → Variables and secrets, add <b>ID_SECRET</b> as a <b>Secret</b> with a long random value, then sign in again to set up your authenticator.</p></details>`);
    if (page === 'today') return drawToday();
    if (page === 'queue') { if (params.get('f')) qfilter = params.get('f'); return drawQueue(params.get('r')); }
    if (page === 'people') return drawPeople();
    if (page === 'person') return drawPerson(params.get('id'));
    if (page === 'org') return drawOrg(params.get('id'));
    if (page === 'notices') return drawNotices();
    if (page === 'certs') return drawCerts();
    if (page === 'requests') return drawRequests();
    if (page === 'cleanup') return drawCleanup();
    if (page === 'quals') return drawQuals();
    if (page === 'qual') return drawQual(params.get('id'), params.get('req'));
    if (page === 'orgs') return drawCustomers(params);
    if (page === 'system') return drawSystem();
    if (page === 'reports') return drawReports();
    if (page === 'support') return params.get('id') ? drawSupportRequest(params.get('id')) : drawSupport(params);
    if (page === 'enquiries') return drawEnquiries();
    if (page === 'business') return drawBusiness();
    if (page === 'pipeline') return drawPipeline();
    if (page === 'invoices') return drawInvoices(params);
    if (page === 'announce') return drawAnnouncements();
    if (page === 'activity') return drawActivity();
    if (page === 'licences') return drawLicences();
    if (page === 'team') return drawTeam();
  } catch (e) { main().innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

// ------------------------------------------------------------ verification queue
let qfilter = 'all';
// Focus: hide the list so the document gets the room (remembered on this computer)
let qfocus = (() => { try { return localStorage.getItem('cc-qfocus') === '1'; } catch { return false; } })();
const QKEYS = [['J or N', 'Next submission'], ['K', 'Previous submission'], ['V or A', 'Verify'], ['P', 'Provisional (when allowed)'], ['R', 'Not accepted (write the note first, or press R to jump to it)'],
  ['1 – 6', 'Add a standard reply'], ['O', 'Open the document larger'], ['B', 'Blue Card: copy the number and open the validity checker'], ['F', 'Focus: hide or show the list'], ['U or Z', 'Undo the last decision'], ['?', 'Show these shortcuts']];
function queueShortcuts() {
  if (document.querySelector('.drawer-back')) return;
  const w = document.createElement('div');
  w.className = 'drawer-back center-box';
  w.innerHTML = `<div class="glass confirm"><h2 style="margin-top:0">Keyboard shortcuts</h2><table class="keys-table">${QKEYS.map(([k, t]) => `<tr><td>${k.split(' ').map((x) => (/^(or|–)$/.test(x) ? x : `<kbd>${esc(x)}</kbd>`)).join(' ')}</td><td>${esc(t)}</td></tr>`).join('')}</table>
    <div class="row-btns"><button class="btn" data-x>Done</button></div></div>`;
  document.body.appendChild(w);
  const close = () => { w.remove(); document.removeEventListener('keydown', esc2); };
  const esc2 = (e) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); close(); } };
  w.onclick = (e) => { if (e.target === w || e.target.closest('[data-x]')) close(); };
  document.addEventListener('keydown', esc2);
}
const isBlueCard = (r) => r.wwcc_state === 'QLD';
const differs = (r) => (r.autoRead?.flags?.length || 0) + (r.autoRead?.differences?.length || 0) > 0;
const isUrgent = (r) => (r.urgentFor || []).length > 0;
// Ready to approve: the automated read matches everything they entered, nothing was flagged,
// and it isn't a Blue Card (those need the official checker). Can be switched off in the queue's Settings.
const nrm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const same = (a, b) => !!a && !!b && (nrm(a) === nrm(b) || nrm(a).includes(nrm(b)) || nrm(b).includes(nrm(a)));
function isReady(r) {
  if (!data.qset?.quickApprove) return false;
  const a = r.autoRead?.fields;
  if (!a || a.readable === false || !r.documents?.length || isBlueCard(r)) return false;
  if ((r.autoRead.flags || []).length || (r.autoRead.differences || []).length) return false;
  if (!same(`${r.given_name} ${r.family_name}`, a.holderName)) return false;
  if (a.number && r.licence_number && !same(a.number, r.licence_number)) return false;
  if (a.issued && r.issue_date && a.issued !== r.issue_date) return false;
  if (a.expires && r.expiry_date && a.expires !== r.expiry_date) return false;
  if (!(a.issued && r.issue_date) && !(a.expires && r.expiry_date)) return false; // at least one date confirmed by the read
  if (r.approvedProviders && !(r.provider && r.approvedProviders.includes(r.provider))) return false;
  if (r.expiry_date && r.expiry_date < new Date(Date.now() + 36e6).toISOString().slice(0, 10)) return false;
  return true;
}
const FILTERS = [['all', 'All', () => true], ['ready', 'Ready to approve', isReady], ['urgent', 'Needed to work', isUrgent], ['bluecard', 'Blue Cards', isBlueCard], ['updates', 'Updates', (r) => !!r.replaces_id], ['flagged', 'Read differs', differs], ['old', 'Over 2 days', (r) => Date.now() - when(r.created_at) > 2 * 864e5]];

function drawQueue(openId) {
  // Someone needs it to start work: those first, then oldest first
  const q = data.queue = [...data.queue].filter((r) => r.id !== pending?.r.id).sort((a, b) => (isUrgent(b) - isUrgent(a)) || a.created_at.localeCompare(b.created_at));
  const list = q.filter(FILTERS.find((f) => f[0] === qfilter)[2]);
  if (openId && !q.some((r) => r.id === openId)) openId = null;
  current = openId || (window.matchMedia('(min-width: 1100px)').matches ? list[0]?.id : null) || null;
  const oldest = q[0];
  main().innerHTML = `
    <div class="page-head"><h1>Verification queue</h1>
      <span class="muted small">${q.length ? `${q.length} waiting · oldest ${ago(q.reduce((a, r) => (r.created_at < a ? r.created_at : a), oldest.created_at))}` : 'Nothing waiting'}</span>
      <span class="grow"></span><button type="button" class="btn ghost sm keys-btn" id="qkeys"><kbd>?</kbd> Shortcuts</button><button type="button" class="btn ghost sm" id="qfocus">${qfocus ? 'Show list' : 'Focus'} <kbd>F</kbd></button><button type="button" class="btn ghost sm" id="qset">${svg('gear', 14, 2.2)} Settings</button></div>
    ${q.filter(isReady).length ? `<div class="glass qready"><span class="qready-ic">${svg('ok', 18, 3)}</span><div class="grow"><b>${q.filter(isReady).length} ready to approve</b><div class="small muted">The automated read matches everything they entered, with nothing flagged.</div></div><button type="button" class="btn" id="qreadybtn">Review and approve</button></div>` : ''}
    ${q.length ? `<div class="qfilters" role="tablist">${FILTERS.map(([id, label, fn]) => { const n = q.filter(fn).length; return `<button class="qf ${qfilter === id ? 'on' : ''}" data-f="${id}" ${!n && id !== 'all' ? 'disabled' : ''}>${label} <span>${n}</span></button>`; }).join('')}</div>` : ''}
    <div class="qsplit ${current ? 'has-open' : ''} ${qfocus && current ? 'focus' : ''}">
      <div class="qlist glass">${list.map((r) => `<button class="qitem ${r.id === current ? 'on' : ''}" data-r="${esc(r.id)}">
          <div class="qi-top"><b>${esc(r.given_name)} ${esc(r.family_name)}</b><span class="meta">${ago(r.created_at)}</span></div>
          <div class="qi-q">${esc(r.qual_name)}</div>
          <div class="qi-tags">${isUrgent(r) ? '<span class="tag bad">Needed to work</span>' : ''}${isBlueCard(r) ? '<span class="tag bc">Blue Card</span>' : ''}${r.replaces_id ? '<span class="tag">Update</span>' : ''}${differs(r) ? '<span class="tag warn">Read differs</span>' : ''}${r.earlierRejections.length ? '<span class="tag">Tried before</span>' : ''}${r.documents.length ? '' : '<span class="tag bad">No file</span>'}</div>
        </button>`).join('') || `<div class="qempty">${q.length ? 'Nothing in this filter.' : `${svg('ok', 28, 3)}<b>All caught up</b><span class="small muted">New submissions appear here.</span>`}</div>`}</div>
      <div class="qreview" id="qreview">${current ? reviewHtml(q.find((r) => r.id === current)) : q.length ? '<div class="glass qpick muted">Choose a submission to review.</div>' : ''}</div>
    </div>`;
  for (const b of main().querySelectorAll('[data-f]')) b.onclick = () => { qfilter = b.dataset.f; drawQueue(); };
  document.getElementById('qfocus').onclick = () => { qfocus = !qfocus; try { localStorage.setItem('cc-qfocus', qfocus ? '1' : ''); } catch {} drawQueue(current); };
  document.getElementById('qkeys').onclick = queueShortcuts;
  document.getElementById('qset').onclick = queueSettingsSheet;
  document.getElementById('qreadybtn')?.addEventListener('click', () => readySheet(q.filter(isReady)));
  for (const b of main().querySelectorAll('[data-r]')) b.onclick = () => openRecord(b.dataset.r);
  if (current) bindReview(q.find((r) => r.id === current));
}
function openRecord(id) {
  history.replaceState(null, '', `#/queue?r=${encodeURIComponent(id)}`);
  drawQueue(id);
  // New page starts at its top; the side menu (sticky) stays exactly where it was
  if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
}

// The review: the document beside what was entered and what was read from it
function reviewHtml(r) {
  const a = r.autoRead?.fields || {};
  const name = `${r.given_name} ${r.family_name}`.trim();
  const wwW = wwccWords(r.wwcc_state || wwccStateOf(r.qual_type_id));
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cmp = (entered, read) => (!read ? '' : !entered ? 'warn' : norm(entered) === norm(read) || norm(read).includes(norm(entered)) || norm(entered).includes(norm(read)) ? 'ok' : 'bad');
  const rows = [
    ['Name', esc(name), a.holderName, cmp(name, a.holderName)],
    ['Qualification', esc(r.qual_name), a.qualification, a.qualification ? '' : ''],
    ['Number', r.licence_number ? esc(r.licence_number) : '<span class="muted">—</span>', a.number, cmp(r.licence_number, a.number)],
    ...(r.registration_type || a.registrationType ? [['Registration type', r.registration_type ? esc(actRegWord(r.registration_type)) + (r.registration_conditions ? `<div class="meta">${esc(r.registration_conditions)}</div>` : '') : '<span class="muted">—</span>', actRegWord(a.registrationType) || '', a.registrationType ? (a.registrationType === r.registration_type ? 'ok' : 'bad') : '']] : []),
    ...(r.card_type || a.cardType ? [[wwW.type, r.card_type ? wwW[r.card_type] : '<span class="muted">—</span>', a.cardType ? wwW[a.cardType] : '', a.cardType ? (a.cardType === r.card_type ? 'ok' : 'bad') : '']] : []),
    ['Provider', r.provider ? esc(r.provider) : '<span class="muted">—</span>', a.provider, r.approvedProviders && r.provider && !r.approvedProviders.includes(r.provider) ? 'bad' : cmp(r.provider, a.provider)],
    ['Date obtained', `<input type="date" name="issue_date" value="${esc(r.issue_date || '')}">`, a.issued ? dmy(a.issued) : '', a.issued ? (a.issued === r.issue_date ? 'ok' : 'bad') : ''],
    ['Expiry', `<input type="date" name="expiry_date" value="${esc(r.expiry_date || '')}">`, a.expires ? dmy(a.expires) : '', a.expires ? (a.expires === r.expiry_date ? 'ok' : 'bad') : ''],
  ];
  const issues = [...(r.autoRead?.flags || []).map((x) => x.text), ...(r.autoRead?.differences || [])];
  const docs = r.documents;
  const first = docs[0];
  const isImg = (d) => d.content_type.startsWith('image/') && !/hei[cf]/.test(d.content_type);
  return `<form class="glass qcard" id="qform" data-id="${esc(r.id)}">
    <button type="button" class="link qback">${svg('back', 16)} All submissions</button>
    <div class="qhead"><div class="grow"><div class="qname">${esc(name)}</div>
        <div class="meta">${esc([r.public_id, r.email].filter(Boolean).join(' · '))}</div>
        <div class="meta"><b>Born ${r.date_of_birth ? esc(r.date_of_birth.split('-').reverse().join('/')) : 'not given'}</b> · check it matches the card</div>
        <div class="meta">${r.orgs.length ? esc(r.orgs.join(', ')) : 'Not in an organisation yet'}</div></div>
      <div class="qwhen"><div class="small muted">Submitted</div><b>${esc(when(r.created_at).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</b><div class="small muted">${ago(r.created_at)} ago</div></div></div>
    <div class="qqual"><h2>${esc(r.qual_name)}</h2>
      <div class="small muted">Evidence needed: ${esc(r.evidence)}${r.evidence_documents > 1 ? ` (${r.evidence_documents} files)` : ''}</div></div>
    ${isUrgent(r) ? `<div class="qnote bad"><b>Needed to work:</b> ${esc(r.urgentFor.join(', '))}. They can’t be compliant until this is checked.</div>` : ''}
    ${r.replaces ? `<div class="qnote info"><b>Update to an earlier certificate.</b> Previous: ${esc([r.replaces.licence_number ? 'No. ' + r.replaces.licence_number : '', r.replaces.issue_date ? 'obtained ' + dmy(r.replaces.issue_date) : '', r.replaces.expiry_date ? 'expires ' + dmy(r.replaces.expiry_date) : '', r.replaces.status].filter(Boolean).join(' · '))}. Verifying this makes it current; the old one is kept as history.</div>` : ''}
    ${r.earlierRejections.length ? `<div class="qnote"><b>Tried before.</b> ${r.earlierRejections.map((x) => `${esc(dmy(x.at))}: “${esc(x.note || '')}”`).join(' · ')}</div>` : ''}
    ${r.review_note ? `<div class="qnote"><b>Their note:</b> ${esc(r.review_note.replace(/^Staff note: /, ''))}</div>` : ''}
    <div class="qbody">
      <div class="qdoc">
        ${first ? (isImg(first) ? `<button type="button" class="qdoc-main" data-doc="${esc(first.id)}" aria-label="Open ${esc(first.filename)} larger"><img src="/api/documents/${first.id}" alt="${esc(first.filename)}"><span class="qzoom">${svg('zoom', 16)} Open larger · crop · rotate</span></button>`
          : `<div class="qdoc-file"><iframe src="/api/documents/${first.id}" title="${esc(first.filename)}"></iframe><a class="btn ghost sm" href="/api/documents/${first.id}" target="_blank" rel="noopener">${svg('ext', 14)} Open ${esc(first.filename)}</a></div>`)
          : `<div class="qdoc-none">${svg('warn', 28)}<b>No file attached</b><span class="small muted">Use “No file is attached” below.</span></div>`}
        ${docs.length > 1 ? `<div class="qthumbs">${docs.map((d) => `<button type="button" class="qt" data-doc="${esc(d.id)}">${isImg(d) ? `<img src="/api/documents/${d.id}" alt="" loading="lazy">` : svg('doc', 22)}<span>${esc(d.filename)}</span></button>`).join('')}</div>` : ''}
      </div>
      <div class="qside">
        <table class="qcmp"><thead><tr><th></th><th>Entered</th><th>Read from photo</th></tr></thead><tbody>
          ${rows.map(([k, entered, read, tone]) => `<tr class="${tone}"><th>${k}</th><td>${entered}</td><td>${read ? `<span class="rd ${tone}">${tone === 'ok' ? svg('ok', 12, 3) : tone === 'bad' ? svg('x', 12, 3) : ''}${esc(read)}</span>` : '<span class="muted small">—</span>'}</td></tr>`).join('')}
        </tbody></table>
        ${r.autoRead ? (issues.length ? `<ul class="qissues">${issues.map((x) => `<li>${svg('warn', 13)} ${esc(x)}</li>`).join('')}</ul>` : '<p class="small muted" style="margin:6px 0 0">The automated read matches what was entered. It’s a guide only: check the document.</p>') : '<p class="small muted" style="margin:6px 0 0">No automated read for this one.</p>'}
        ${r.approvedProviders ? `<p class="small muted" style="margin:8px 0 0">Approved providers: ${esc(r.approvedProviders.join(', '))}</p>` : ''}
        ${isBlueCard(r) ? bcCheckPanel(r) : ''}
      </div>
    </div>
    <div class="qdecide">
      <label class="field" style="margin:0">Note to ${esc(r.given_name)} <span class="hint">required if not accepted</span><textarea name="note" rows="2" maxlength="500"></textarea></label>
      <div class="replies" role="group" aria-label="Standard replies">${REVIEW_REPLIES.map((t, k) => `<button type="button" class="reply" data-reply="${esc(t)}">${k < 6 ? `<kbd>${k + 1}</kbd> ` : ''}${esc(t.split('.')[0])}</button>`).join('')}</div>
      <div class="qbtns"><button class="btn danger" value="rejected">Not accepted <kbd>R</kbd></button>
        ${r.allows_provisional ? '<button class="btn ghost" value="provisional" title="Accept provisionally">Provisional <kbd>P</kbd></button>' : ''}
        <span class="grow"></span><button class="btn qverify" value="verified">${svg('ok', 16, 3)} Verify <kbd>V</kbd></button></div>
      <div class="out"></div>
    </div>
  </form>`;
}

function bindReview(r) {
  const f = document.getElementById('qform');
  if (!f) return;
  f.querySelector('.qback').onclick = () => { history.replaceState(null, '', '#/queue'); current = null; drawQueue(); };
  for (const el of f.querySelectorAll('[data-doc]')) el.onclick = () => {
    const d = r.documents.find((x) => x.id === el.dataset.doc);
    if (!d.content_type.startsWith('image/')) { window.open(`/api/documents/${d.id}`, '_blank', 'noopener'); return; }
    openViewer({ src: `/api/documents/${d.id}?v=${d.v || ''}`, filename: d.filename, contentType: d.content_type, size: d.size_bytes,
      onCrop: async (blob) => {
        const fd = new FormData(); fd.append('file', blob, 'crop.jpg');
        const res = await api(`/documents/${d.id}/crop`, { method: 'POST', body: fd });
        Object.assign(d, { size_bytes: res.size, filename: res.filename, content_type: 'image/jpeg', v: Date.now() });
        for (const img of f.querySelectorAll(`[data-doc="${d.id}"] img`)) img.src = `/api/documents/${d.id}?v=${d.v}`;
        flash('Photo updated');
        return `/api/documents/${d.id}?v=${d.v}`;
      } });
  };
  for (const c of f.querySelectorAll('[data-reply]')) c.onclick = () => {
    const t = c.dataset.reply, v = f.note.value.trim();
    f.note.value = v.includes(t) ? v.replace(t, '').replace(/\s{2,}/g, ' ').trim() : (v ? v + ' ' : '') + t;
    c.classList.toggle('on', f.note.value.includes(t));
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const decision = ev.submitter?.value || 'verified';
    await decide(r, decision);
  };
}

// A decision waits a few seconds before it's sent, so it can be undone
let pending = null; // { r, decision, body, timer }
async function commitPending() {
  if (!pending) return;
  const p = pending; pending = null;
  clearTimeout(p.timer);
  document.querySelector('.undo-toast')?.remove();
  try { await api(`/admin/records/${p.r.id}/review`, { method: 'POST', body: JSON.stringify(p.body) }); }
  catch (e) {
    // Put it back in the queue so it isn't lost
    data.queue = [p.r, ...data.queue.filter((x) => x.id !== p.r.id)];
    flash(`${p.r.given_name}’s ${p.r.qual_name} wasn’t saved: ${e.message}`, 'bad');
    if (location.hash.startsWith('#/queue')) drawQueue(p.r.id);
  }
}
// If the page is closed during the few seconds, send it anyway
window.addEventListener('pagehide', () => {
  if (!pending) return;
  fetch(`/api/admin/records/${pending.r.id}/review`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pending.body) });
  pending = null;
});

// Blue Card: one click copies the card number and opens the official validity checker in a new tab;
// the verifier pastes it, presses Check there, then records what it said here (the date and time are kept).
function bcCheckPanel(r) {
  const name = `${r.given_name} ${r.family_name}`.trim(), num = r.licence_number || '';
  return `<div class="bcc" data-bcc>
    <div class="bcc-h">${svg('card', 16, 2.2)} <b>Blue Card validity check</b></div>
    <div class="bcc-rows">
      <button type="button" class="bcc-copy" data-copy="${esc(name)}"><span class="small muted">Name</span><b>${esc(name)}</b><span class="bcc-c">Copy</span></button>
      <button type="button" class="bcc-copy" data-copy="${esc(num)}" ${num ? '' : 'disabled'}><span class="small muted">Card number</span><b>${esc(num || 'Not entered')}</b><span class="bcc-c">Copy</span></button>
    </div>
    <button type="button" class="btn sm block" data-bcopen="${esc(num)}">${svg('ext', 14, 2.4)} Check on Blue Card site <kbd>B</kbd></button>
    <div class="bcc-ask" hidden><div class="small">What did the checker say?</div>
      <div class="bcc-btns"><button type="button" class="btn sm" data-bcres="valid">${svg('ok', 14, 3)} Valid</button><button type="button" class="btn ghost sm danger-text" data-bcres="invalid">Not valid or not found</button></div></div>
    <div class="bcc-done" hidden></div>
    <input type="checkbox" name="vc" hidden>
  </div>`;
}
async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } }
document.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-copy]');
  if (c) { if (await copyText(c.dataset.copy)) { const l = c.querySelector('.bcc-c'); l.textContent = 'Copied'; setTimeout(() => { l.textContent = 'Copy'; }, 1500); } return; }
  const o = e.target.closest('[data-bcopen]');
  if (o) {
    const ok = o.dataset.bcopen && await copyText(o.dataset.bcopen);
    window.open(BC_CHECKER, '_blank', 'noopener');
    const box = o.closest('[data-bcc]'); box.querySelector('.bcc-ask').hidden = false;
    flash(ok ? 'Card number copied. Paste it into the checker with the name, then press Check.' : 'Checker opened. Enter the name and card number, then press Check.', 'none');
    return;
  }
  const res = e.target.closest('[data-bcres]');
  if (res) {
    const box = res.closest('[data-bcc]'), f = document.getElementById('qform'), valid = res.dataset.bcres === 'valid';
    box.querySelector('[name=vc]').checked = valid;
    const at = new Date().toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const done = box.querySelector('.bcc-done');
    done.hidden = false; done.className = `bcc-done ${valid ? 'ok' : 'bad'}`;
    done.innerHTML = valid ? `${svg('ok', 14, 3)} Shown as valid on the checker · ${esc(at)}. Now press Verified.` : `${svg('x', 14, 3)} Not valid or not found · ${esc(at)}. Check the name and number were typed right; if so, press Not accepted.`;
    box.querySelector('.bcc-ask').hidden = true;
    if (!valid && f && !f.note.value.trim()) f.note.value = 'Blue Card Services’ validity checker didn’t show this card as valid. Check the name and card number match your card exactly, then update it.';
    return;
  }
});
async function decide(r, decision) {
  const f = document.getElementById('qform');
  const out = f.querySelector('.out');
  if (decision === 'rejected' && !f.note.value.trim()) { out.innerHTML = '<div class="error">Say why it wasn’t accepted (tap a standard reply or write your own) so they can fix it.</div>'; f.note.focus(); return; }
  if (decision !== 'rejected' && isBlueCard(r) && !f.vc?.checked) { out.innerHTML = '<div class="error">Check the card on the Blue Card site first (press B), then record that it’s valid.</div>'; f.querySelector('[data-bcopen]')?.focus(); return; }
  await commitPending();
  const body = { decision, note: f.note.value, issue_date: f.issue_date.value, expiry_date: f.expiry_date.value, validityChecked: !!f.vc?.checked };
  // Move straight on to the next one
  const list = data.queue.filter(FILTERS.find((x) => x[0] === qfilter)[2]);
  const i = list.findIndex((x) => x.id === r.id);
  const next = list[i + 1] || list[i - 1];
  const nextId = next && next.id !== r.id ? next.id : null;
  data.queue = data.queue.filter((x) => x.id !== r.id);
  pending = { r, decision, body, timer: setTimeout(commitPending, 6000) };
  history.replaceState(null, '', nextId ? `#/queue?r=${encodeURIComponent(nextId)}` : '#/queue');
  shell('', 'queue');
  drawQueue(nextId);
  undoToast(r, decision);
}
function undoToast(r, decision) {
  document.querySelectorAll('.toast, .undo-toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = `undo-toast ${decision === 'rejected' ? 'none' : 'ok'}`; t.setAttribute('role', 'status');
  t.innerHTML = `<span>${esc({ verified: 'Verified', provisional: 'Accepted provisionally', rejected: 'Not accepted' }[decision])}: ${esc(r.given_name)}’s ${esc(r.qual_name)}</span><button type="button">Undo</button><i></i>`;
  t.querySelector('button').onclick = () => {
    if (!pending || pending.r.id !== r.id) return;
    clearTimeout(pending.timer);
    data.queue = [r, ...data.queue];
    const body = pending.body; pending = null;
    t.remove();
    history.replaceState(null, '', `#/queue?r=${encodeURIComponent(r.id)}`);
    shell('', 'queue'); drawQueue(r.id);
    // Put back what was typed
    const f = document.getElementById('qform');
    if (f) { f.note.value = body.note; f.issue_date.value = body.issue_date; f.expiry_date.value = body.expiry_date; if (f.vc) f.vc.checked = body.validityChecked; }
    flash('Undone. Nothing was sent.', 'none');
  };
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 6000);
}

// Keyboard: J/K to move through the list, V to verify
function keys(e) {
  if (!location.hash.startsWith('#/queue') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input, textarea, select') || document.querySelector('.drawer-back, .viewer')) return;
  const list = data.queue?.filter(FILTERS.find((x) => x[0] === qfilter)[2]) || [];
  const i = list.findIndex((x) => x.id === current);
  const k = e.key.toLowerCase(), f = document.getElementById('qform');
  if (e.key === '?') { e.preventDefault(); return queueShortcuts(); }
  if (k === 'j' || k === 'n' || k === 'k') {
    const n = list[k === 'k' ? Math.max(0, i - 1) : Math.min(list.length - 1, i + 1)];
    if (n) { openRecord(n.id); document.querySelector(`.qitem[data-r="${CSS.escape(n.id)}"]`)?.scrollIntoView({ block: 'nearest' }); }
  }
  if (k === 'f') { e.preventDefault(); document.getElementById('qfocus')?.click(); }
  if ((k === 'u' || k === 'z') && pending) { e.preventDefault(); document.querySelector('.undo-toast button')?.click(); }
  if (!current || !f) return;
  if (k === 'v' || k === 'a') { e.preventDefault(); f.querySelector('button[value="verified"]')?.click(); }
  if (k === 'p') { e.preventDefault(); f.querySelector('button[value="provisional"]')?.click(); }
  if (k === 'r') { e.preventDefault(); if (f.note.value.trim()) f.querySelector('button[value="rejected"]')?.click(); else { f.note.focus(); flash('Write a note for them, then press Not accepted', 'none'); } }
  if (k === 'o') { e.preventDefault(); f.querySelector('.qdoc-main, .qt')?.click(); }
  if (k === 'b') { const b = f.querySelector('[data-bcopen]'); if (b) { e.preventDefault(); b.click(); } }
  if (/^[1-6]$/.test(k)) { e.preventDefault(); f.querySelectorAll('[data-reply]')[Number(k) - 1]?.click(); }
}

// ------------------------------------------------------------ Blue Card notices
function drawNotices() {
  const open = data.notices.filter((n) => n.open), closed = data.notices.filter((n) => !n.open);
  const row = (n) => `<li class="arow"><span class="dot ${n.open ? 'bad' : 'none'}"></span><div class="grow"><div class="title">${esc(n.person.name)} · ${n.kind === 'suspended' ? 'Suspended' : 'Cancelled'}</div>
      <div class="meta">${esc([n.orgName, `notice ${dmy(n.noticeDate)}`, n.card ? `card ${n.card.licence_number || ''} (${n.card.status})` : '', n.note].filter(Boolean).join(' · '))}</div></div>
      ${n.open && n.card && n.kind === 'cancelled' && n.card.status !== 'rejected' ? `<button class="btn ghost sm" data-cancelrec="${esc(n.card.id)}">Mark card not accepted</button>` : ''}</li>`;
  main().innerHTML += `<div class="page-head"><h1>Blue Card notices</h1></div>
    <p class="muted small" style="margin-top:-6px">Organisations record suspension and cancellation notices from Blue Card Services. Check the card on the <a href="${BC_CHECKER}" target="_blank" rel="noopener">validity checker</a>. If it’s cancelled, mark the card not accepted so every organisation sees it.</p>
    <section class="glass panel"><h2>Open ${open.length ? `<span class="badge-n">${open.length}</span>` : ''}</h2><ul class="alist">${open.map(row).join('') || '<li class="muted small">No open notices.</li>'}</ul></section>
    ${closed.length ? `<section class="glass panel" style="margin-top:14px"><h2>Closed</h2><ul class="alist">${closed.slice(0, 50).map(row).join('')}</ul></section>` : ''}`;
  for (const b of main().querySelectorAll('[data-cancelrec]')) b.onclick = async () => {
    if (!(await confirmBox('Mark this Blue Card not accepted?', 'Do this once you’ve confirmed on the validity checker that it’s cancelled. Every organisation using it will see it as not valid.', 'Mark not accepted', true))) return;
    try { await api(`/admin/records/${b.dataset.cancelrec}/review`, { method: 'POST', body: JSON.stringify({ decision: 'rejected', note: 'Blue Card cancelled by Blue Card Services' }) }); flash('Marked not accepted', 'none'); render(); }
    catch (e) { flash(e.message, 'bad'); }
  };
}

// ------------------------------------------------------------ South Australian certificates
// Organisations upload the Certificate of Interrogation from the Screening SA portal; SportsVIA checks it before the step counts as done
function drawCerts() {
  const open = data.certs.filter((c) => c.status === 'pending'), done = data.certs.filter((c) => c.status !== 'pending');
  const srnLine = (c) => c.srn ? `${c.srn.licence_number || 'SRN not given'} · ${{ paid: 'Employee', volunteer: 'Volunteer', student: 'Tertiary student' }[c.srn.card_type] || 'type not given'} · expires ${dmy(c.srn.expiry_date)}` : 'No SA check in their passport';
  const card = (c) => `<li class="arow block" data-cert="${esc(c.membershipId)}"><div class="arow-top"><div class="grow">
      <div class="title">${esc(c.person.name)} <span class="meta">· ${esc(c.orgName)}</span></div>
      <div class="meta">Born ${c.person.dateOfBirth ? dmy(c.person.dateOfBirth) : 'not given'} · ${esc(srnLine(c))}</div>
      <div class="meta">Uploaded ${dmy(c.uploadedOn)}${c.uploadedBy ? ` by ${esc(c.uploadedBy)}` : ''}${c.orgNote ? ` · “${esc(c.orgNote)}”` : ''}</div>
      ${c.status !== 'pending' ? `<div class="meta">${c.status === 'verified' ? 'Verified' : 'Not accepted'} by ${esc(c.checkedBy || 'SportsVIA')} ${c.checkedAt ? dmy(c.checkedAt.slice(0, 10)) : ''}${c.reason ? `: ${esc(c.reason)}` : ''}</div>` : ''}</div>
      ${pill({ pending: 'info', verified: 'ok', rejected: 'bad' }[c.status], { pending: 'To check', verified: 'Verified', rejected: 'Not accepted' }[c.status])}</div>
    <div class="reqact"><button class="btn ghost sm" data-view>${svg('doc', 14, 2.2)} View certificate</button>
      ${c.status === 'pending' ? `<input class="reqreply" maxlength="300" placeholder="Why it can’t be accepted (needed to reject)" aria-label="Reason">
      <button class="btn ghost sm" data-dec="rejected">Not accepted</button><button class="btn sm" data-dec="verified">Verify</button>` : ''}</div></li>`;
  main().innerHTML += `<div class="page-head"><h1>SA certificates</h1></div>
    <p class="muted small" style="margin-top:-6px">South Australian organisations upload the Certificate of Interrogation from the Screening SA portal. Check it’s for the same person (name, date of birth and SRN match), the outcome lets them work with children, it isn’t expired, and it names the organisation. Their step only counts as done once you verify it. Not accepted sends your reason to the organisation’s admins.</p>
    <section class="glass panel"><h2>To check ${open.length ? `<span class="badge-n">${open.length}</span>` : ''}</h2><ul class="alist">${open.map(card).join('') || '<li class="muted small">Nothing waiting.</li>'}</ul></section>
    ${done.length ? `<section class="glass panel" style="margin-top:14px"><h2>Checked</h2><ul class="alist">${done.slice(0, 60).map(card).join('')}</ul></section>` : ''}`;
  for (const li of main().querySelectorAll('[data-cert]')) {
    const mid = li.dataset.cert;
    li.querySelector('[data-view]').onclick = async () => {
      try { const r = await fetch(`/api/admin/sa-certificates/${encodeURIComponent(mid)}/file`, { credentials: 'same-origin' }); if (!r.ok) throw new Error('Couldn’t open the certificate');
        window.open(URL.createObjectURL(await r.blob()), '_blank', 'noopener'); } catch (e) { flash(e.message, 'bad'); }
    };
    for (const b of li.querySelectorAll('[data-dec]')) b.onclick = async () => {
      const reason = li.querySelector('.reqreply')?.value.trim();
      if (b.dataset.dec === 'rejected' && !reason) { flash('Say why it can’t be accepted', 'bad'); li.querySelector('.reqreply').focus(); return; }
      try { await api(`/admin/sa-certificates/${encodeURIComponent(mid)}/decide`, { method: 'POST', body: JSON.stringify({ decision: b.dataset.dec, reason }) });
        flash(b.dataset.dec === 'verified' ? 'Verified' : 'Sent back to the organisation', b.dataset.dec === 'verified' ? 'ok' : 'none'); data.certs = await api('/admin/sa-certificates'); render(); }
      catch (e) { flash(e.message, 'bad'); }
    };
  }
}

// ------------------------------------------------------------ qualification requests
function drawRequests() {
  const reqs = data.requests;
  const open = reqs.filter((q) => q.status === 'open'), done = reqs.filter((q) => q.status !== 'open');
  const card = (q) => `<li class="arow block" data-req="${esc(q.id)}"><div class="arow-top"><div class="grow"><div class="title">${esc(q.name)}</div>
      <div class="meta">${esc(q.org_name)} · ${esc(q.requested_by_name)} (${esc(q.requested_by_email)}) · ${esc(dmy(q.created_at))}</div>
      ${q.details ? `<div class="small" style="margin-top:4px">${esc(q.details)}</div>` : ''}${q.response ? `<div class="small muted" style="margin-top:4px">Reply: ${esc(q.response)}</div>` : ''}</div>
      ${pill({ open: 'info', added: 'ok', declined: 'bad' }[q.status], { open: 'Open', added: 'Added', declined: 'Declined' }[q.status])}</div>
    ${q.status === 'open' ? `<div class="reqact"><input class="reqreply" maxlength="300" placeholder="Reply to the organisation (needed to decline)" aria-label="Reply to the organisation">
      <button class="btn ghost sm" data-rs="declined">Decline</button><button class="btn ghost sm" data-rs="added">Already on the list</button>
      <a class="btn sm" href="#/qual?id=new&req=${encodeURIComponent(q.id)}">Add to the list</a></div>` : ''}</li>`;
  main().innerHTML += `<div class="page-head"><h1>Qualification requests</h1></div>
    <p class="muted small" style="margin-top:-6px">Organisations can only use qualifications on the SportsVIA list. “Add to the list” creates it and tells them.</p>
    <section class="glass panel"><h2>Open ${open.length ? `<span class="badge-n">${open.length}</span>` : ''}</h2><ul class="alist">${open.map(card).join('') || '<li class="muted small">No open requests.</li>'}</ul></section>
    ${done.length ? `<section class="glass panel" style="margin-top:14px"><h2>Done</h2><ul class="alist">${done.slice(0, 40).map(card).join('')}</ul></section>` : ''}`;
  for (const li of main().querySelectorAll('[data-req]')) for (const b of li.querySelectorAll('[data-rs]')) b.onclick = async () => {
    try { await api(`/admin/qualification-requests/${li.dataset.req}`, { method: 'POST', body: JSON.stringify({ status: b.dataset.rs, response: li.querySelector('.reqreply').value }) }); flash(b.dataset.rs === 'added' ? 'Marked as added' : 'Request declined'); render(); }
    catch (e) { flash(e.message, 'bad'); }
  };
}

// ------------------------------------------------------------ organisations
async function drawOrgs() {
  const orgs = await api('/admin/organisations');
  main().innerHTML += `<div class="page-head"><h1>Organisations</h1><span class="muted small">${orgs.length} in total</span></div>
    <section class="glass panel"><table class="otable"><thead><tr><th>Organisation</th><th>Members</th><th>Roles</th><th class="hide-sm">Owner</th></tr></thead><tbody>
      ${orgs.map((o) => `<tr data-o="${esc(o.id)}" tabindex="0"><td><div class="title">${esc(o.name)}${o.isDemo ? ' <span class="tag">Demo</span>' : ''}${o.suspendedAt ? ' <span class="tag bad-tag">Deactivated</span>' : ''}</div><div class="meta">${o.suspendedAt ? 'Deactivated' : !o.accountStatus ? 'Managed by SportsVIA' : o.accountStatus === 'active' ? `${PLAN_NAMES[o.plan] || 'Basic'}${o.planEndsAt ? ` until ${day(o.planEndsAt)}` : ''}` : o.accountStatus === 'trial' ? 'Free trial' : o.accountStatus}</div></td><td>${o.members}</td><td>${o.roles}</td><td class="hide-sm">${o.owners ? esc(o.owners) : '<span class="muted">No owner yet</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">None yet.</td></tr>'}
    </tbody></table></section>
    <div class="cols" style="margin-top:16px">
      <form class="glass panel" id="neworg"><h2>New organisation</h2>
        <p class="small muted">Any customer is an organisation, from a large centre to a single club. It starts empty; the owner is guided through setup.</p>
        <label class="field">Organisation name<input name="name" required maxlength="100" placeholder="e.g. Splash Swim School"></label>
        <label class="field">Owner’s email address<input type="email" name="email" required placeholder="owner@example.com"></label>
        <p class="small muted">They sign in with this address. It’s added to the pilot list automatically.</p>
        <button class="btn block">Create organisation</button><div class="out"></div></form>
      <form class="glass panel" id="orguser"><h2>Give someone access</h2>
        <p class="small muted">Add an owner, admin or approver to an organisation’s account.</p>
        <label class="field">Organisation<select name="org" required>${orgs.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></label>
        <label class="field">Email<input type="email" name="email" required></label>
        <label class="field">Access<select name="role"><option value="owner">Owner (everything)</option><option value="admin">Admin (members, roles, approvals, reports)</option><option value="approver">Approver (approvals and reports)</option></select></label>
        <button class="btn block">Give access</button><div class="out"></div></form>
    </div>`;
  for (const tr of main().querySelectorAll('[data-o]')) { const go = () => { location.hash = '#/org?id=' + encodeURIComponent(tr.dataset.o); }; tr.onclick = go; tr.onkeydown = (e) => { if (e.key === 'Enter') go(); }; }
  const no = document.getElementById('neworg');
  no.onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('/admin/organisations', { method: 'POST', body: JSON.stringify({ name: no.name.value, ownerEmail: no.email.value }) }); flash(`${no.name.value.trim()} created`); render(); }
    catch (e) { no.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  const ou = document.getElementById('orguser');
  ou.onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('/admin/org-users', { method: 'POST', body: JSON.stringify({ orgId: ou.org.value, email: ou.email.value, role: ou.role.value }) });
      ou.querySelector('.out').innerHTML = '<div class="notice">Done. They can now open the organisation portal from their passport.</div>'; ou.email.value = ''; }
    catch (e) { ou.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
}

// ------------------------------------------------------------ system: emails, pilot testers, demo
async function drawProtection() {
  const box = document.getElementById('protect'); if (!box) return;
  let d; try { d = await api('/admin/protection'); } catch (e) { box.innerHTML = `<p class="small muted">${esc(e.message)}</p>`; return; }
  const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  box.innerHTML = `<ul class="cc-rows">
    <li><div class="cc-row" style="cursor:default"><span class="cc-num ${d.encryption ? 't-ok' : 't-bad'}">${d.encryption ? '✓' : '!'}</span><span class="grow"><span class="cc-lab">Field encryption ${d.encryption ? 'on' : 'off'}</span>
      <span class="cc-sub">${d.encryption ? (d.notYetEncrypted ? `${d.notYetEncrypted} older values still to encrypt (done each morning) <button class="link" id="encnow">Do it now</button>` : 'Dates of birth and licence numbers are stored encrypted.') : 'Add the DATA_KEY secret in Cloudflare (a long random value) to encrypt dates of birth and licence numbers.'}</span></span></div></li>
    <li><div class="cc-row" style="cursor:default"><span class="cc-num ${d.backups.length ? 't-ok' : 't-warn'}">${d.backups.length}</span><span class="grow"><span class="cc-lab">Weekly backups</span>
      <span class="cc-sub">${d.backups.length ? `Latest ${esc(d.backups[0].name.replace('.svbak', ''))} (${kb(d.backups[0].size)}). Made every Sunday; the last 12 are kept, encrypted.` : d.backupKey ? 'None yet. The first is made on Sunday, or make one now.' : 'Add the DATA_KEY (or BACKUP_KEY) secret to turn backups on.'}</span></span></div></li></ul>`;
  document.getElementById('encnow')?.addEventListener('click', async () => { try { const r = await api('/admin/protection/encrypt', { method: 'POST', body: '{}' }); flash(`${r.encrypted} encrypted`); drawProtection(); } catch (e) { flash(e.message, 'bad'); } });
}
async function drawSystem() {
  main().innerHTML += `<div class="page-head"><h1>System</h1></div>
    <div class="cols">
      <section class="glass panel"><h2>Demo organisation</h2>
        <p class="small muted">Sunny Days Swim School: 22 made-up people in every situation, across Queensland and South Australia, plus a form and a checklist. Never emailed; they can’t sign in.</p>
        <div class="row-btns" style="justify-content:flex-start"><button class="btn ghost" id="demoreset">Reset demo</button><a class="btn" href="/org/?org=demo#/overview">Open demo</a></div></section>
      <section class="glass panel"><h2>Pilot testers</h2>
        <p class="small muted">While sign-in links are shown on screen, only these email addresses can sign in.</p>
        <ul class="alist" id="pilotlist"><li class="muted small">Loading…</li></ul>
        <form id="pilotadd" class="inline-form"><input type="email" name="email" required placeholder="tester@example.com" aria-label="Email address"><button class="btn sm">Add</button></form></section>
    </div>
    <section class="glass panel" style="margin-top:16px"><h2>Automatic reading</h2><div id="readerbox"><p class="small muted">Loading…</p></div></section>
    <section class="glass panel" style="margin-top:16px"><div class="todo-head"><h2>Data protection</h2><button class="btn ghost sm" id="backupnow">Make a backup now</button></div>
      <div id="protect"><p class="small muted">Loading…</p></div></section>
    <section class="glass panel" style="margin-top:16px"><div class="todo-head"><h2>Emails</h2><button class="btn ghost sm" id="runrem">Run today’s reminders now</button></div>
      <p class="small muted" id="emailstate">Loading…</p><ul class="alist" id="emaillist"></ul></section>`;
  const drawPilot = async () => {
    api('/admin/reader').then((x) => {
      document.getElementById('readerbox').innerHTML = !x.connected ? '<p class="small bad-text">Not connected: the app has no Workers AI binding (AI), so photos aren’t read.</p>'
        : `<p class="small">Last 7 days: <b>${x.total}</b> files sent · <b>${x.read}</b> read · ${x.unreadable} couldn’t be read · <span class="${x.failed ? 'bad-text' : ''}">${x.failed} failed</span>${x.models.length ? ` · ${esc(x.models.map((mm) => mm.split('/').pop()).join(', '))}` : ''}</p>
          ${x.problems.length ? `<ul class="small">${x.problems.map((pr) => `<li><span class="muted">${esc(pr.at)}</span> ${esc(pr.error)}</li>`).join('')}</ul>` : ''}`;
    }).catch(() => {});
    const pl = await api('/admin/pilot');
    document.getElementById('pilotlist').innerHTML = [...pl.fixed.map((e) => `<li class="arow"><div class="grow"><div class="title">${esc(e)}</div><div class="meta">Set in the app’s settings</div></div></li>`),
      ...pl.added.filter((e) => !pl.fixed.includes(e)).map((e) => `<li class="arow"><div class="grow"><div class="title">${esc(e)}</div></div><button class="btn ghost sm" data-unpilot="${esc(e)}">Remove</button></li>`)].join('');
    for (const b of document.querySelectorAll('[data-unpilot]')) b.onclick = async () => { await api('/admin/pilot/' + encodeURIComponent(b.dataset.unpilot), { method: 'DELETE' }); flash('Removed', 'none'); drawPilot(); };
  };
  const drawEmails = async () => {
    const e = await api('/admin/emails');
    document.getElementById('emailstate').textContent = e.ready ? 'Email is switched on. Reminders go out every day at 7am.'
      : 'Email isn’t switched on yet, so nothing is actually sent. Everything that would be sent is listed here as “Not sent yet”. It needs a domain and a Resend key.';
    const tone = { sent: 'ok', not_sent: 'none', failed: 'bad' }, word = { sent: 'Sent', not_sent: 'Not sent yet', failed: 'Failed' };
    const kind = { expiry: 'Expiry reminder', manual: 'Organisation reminder', org_digest: 'Admin summary', org_monthly: 'Monthly report' };
    document.getElementById('emaillist').innerHTML = e.emails.slice(0, 40).map((x) => `<li class="arow"><div class="grow"><div class="title">${esc(x.subject)}</div>
      <div class="meta">${esc([kind[x.kind] || x.kind, x.toEmail, x.orgName, when(x.createdAt).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · '))}</div></div>${pill(tone[x.status], word[x.status])}</li>`).join('') || '<li class="muted small">No emails yet.</li>';
  };
  drawPilot(); drawEmails();
  drawProtection();
  document.getElementById('backupnow').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true; b.textContent = 'Backing up…';
    try { const r = await api('/admin/protection/backup', { method: 'POST', body: '{}' }); flash(`Backup saved: ${r.tables} tables`); drawProtection(); } catch (e) { flash(e.message, 'bad'); }
    b.disabled = false; b.textContent = 'Make a backup now';
  };
  document.getElementById('runrem').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    try { const r = await api('/admin/reminders/run', { method: 'POST', body: '{}' }); flash(`${r.staff} staff and ${r.organisations} admin email${r.organisations === 1 ? '' : 's'}`); drawEmails(); }
    catch (e) { flash(e.message, 'bad'); }
    b.disabled = false;
  };
  const pa = document.getElementById('pilotadd');
  pa.onsubmit = async (ev) => { ev.preventDefault(); try { await api('/admin/pilot', { method: 'POST', body: JSON.stringify({ email: pa.email.value }) }); pa.reset(); flash('Added to the pilot'); drawPilot(); } catch (e) { flash(e.message, 'bad'); } };
  document.getElementById('demoreset').onclick = async (e) => {
    const b = e.currentTarget;
    if (!(await confirmBox('Reset the demo?', 'This wipes Sunny Days Swim School and rebuilds it with the same 22 made-up people. You become its owner. Real organisations aren’t touched.', 'Reset demo'))) return;
    b.disabled = true; b.textContent = 'Resetting…';
    try { const r = await api('/admin/demo/reset', { method: 'POST', body: '{}' }); flash(`Demo reset: ${r.people} people, ${r.invited} invited`); } catch (x) { flash(x.message, 'bad'); }
    b.disabled = false; b.textContent = 'Reset demo';
  };
}

// ------------------------------------------------------------ words for the activity feed
const ACTION = {
  record_reviewed: 'checked a qualification', record_submitted: 'submitted a qualification', org_created: 'created an organisation', member_invited: 'invited someone',
  members_bulk_invited: 'invited people from a spreadsheet', bluecard_notice: 'recorded a Blue Card notice', sa_certificate_verified: 'verified an SA certificate', sa_certificate_rejected: 'didn’t accept an SA certificate', sa_certificate_viewed: 'opened an SA certificate', support_view_opened: 'opened the support view',
  qual_type_created: 'added a qualification to the list', audit_report: 'downloaded a compliance report', org_user_added: 'gave someone access',
  account_created: 'created their account', support_person_viewed: 'looked up this person', membership_accepted: 'accepted an invitation', membership_declined: 'declined an invitation',
  role_assigned: 'assigned a role', appointment_ended: 'ended a role', member_ended: 'removed someone', record_approved: 'approved a qualification', org_branding: 'changed the branding',
  report_generated: 'downloaded an evidence pack', reminder_sent: 'sent a reminder', document_viewed: 'viewed a document', demo_reset: 'reset the demo',
};
const actionWord = (a) => ACTION[a] || a.replace(/_/g, ' ');
const activityList = (items) => items.length ? `<ul class="alist">${items.map((a) => `<li class="arow"><div class="grow"><div class="title">${esc(a.by || 'SportsVIA')} <span class="muted" style="font-weight:600">${esc(actionWord(a.action))}</span>${a.detail?.decision ? ` · ${esc(a.detail.decision)}` : ''}</div>
  <div class="meta">${esc(when(a.at).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</div></div></li>`).join('')}</ul>` : '<p class="muted small">Nothing yet.</p>';
const hrs = (h) => (h === null || h === undefined ? '—' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h * 10) / 10} hr` : `${Math.round(h / 24)} days`);

// ------------------------------------------------------------ Today
async function drawToday() {
  const [t, tasks] = await Promise.all([api('/admin/today'), api('/admin/tasks').catch(() => [])]);
  const todayIso = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const dueTasks = tasks.filter((x) => !x.due_on || x.due_on <= new Date(Date.now() + 36e6 + 3 * 864e5).toISOString().slice(0, 10));
  const urgent = data.queue.filter((r) => r.urgentFor?.length).length;
  const n0 = (n) => Number(n || 0).toLocaleString('en-AU');
  // One tappable row: coloured count, what it is, a hint, and a chevron
  const row = (href, n, label, tone, sub = '') => `<li><a class="cc-row" href="${href}"><span class="cc-num t-${tone}">${n0(n)}</span>
    <span class="grow"><span class="cc-lab">${esc(label)}</span>${sub ? `<span class="cc-sub">${esc(sub)}</span>` : ''}</span><span class="cc-go" aria-hidden="true">›</span></a></li>`;
  const stat = (n, label, sub = '', tone = '', href = '') => { const tag = href ? 'a' : 'div';
    return `<${tag} class="cc-stat${tone ? ' t-' + tone : ''}"${href ? ` href="${href}"` : ''}><span class="cc-sl">${esc(label)}</span><b>${typeof n === 'number' ? n0(n) : esc(n)}</b>${sub ? `<span class="cc-sub">${sub}</span>` : ''}</${tag}>`; };
  const needs = [
    can('check') && urgent && row('#/queue?f=urgent', urgent, 'needed to start work', 'bad', 'Check these first'),
    can('check') && t.notices && row('#/notices', t.notices, 'Blue Card notices open', 'bad'),
    can('check') && t.queue && row('#/queue', t.queue, 'waiting to be checked', 'warn', t.oldest ? `Oldest has waited ${ago(t.oldest)}` : ''),
    can('check') && t.requests && row('#/requests', t.requests, 'qualification requests', 'warn'),
    can('billing') && t.plansEnding && row('#/licences', t.plansEnding, `plan${t.plansEnding === 1 ? '' : 's'} ending in the next 30 days`, 'warn', 'Renew or invoice before they end'),
    can('support') && t.support && row('#/support', t.support, `support request${t.support === 1 ? '' : 's'} to answer`, 'warn'),
    can('sales') && t.enquiries && row('#/enquiries', t.enquiries, `website enquir${t.enquiries === 1 ? 'y' : 'ies'} to answer`, 'warn'),
  ].filter(Boolean);
  // Speed compared with last week
  const wk = t.week.medianHours, lw = t.lastWeek.medianHours;
  const speed = wk === null ? 'No checks yet this week' : lw === null ? 'Nothing to compare with last week'
    : wk <= lw ? `<span class="good">▼ faster</span> than last week (${esc(hrs(lw))})` : `<span class="slow">▲ slower</span> than last week (${esc(hrs(lw))})`;
  const date = new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Australia/Brisbane' });
  const hr = Number(new Date().toLocaleString('en-AU', { hour: 'numeric', hour12: false, timeZone: 'Australia/Brisbane' }));
  const hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const first = me.person.givenName || me.person.name?.split(' ')[0] || '';
  const needN = needs.length;
  // A key number: big figure, short label, optional hint; tappable when it leads somewhere
  const kpi = (n, label, hint = '', href = '', tone = '') => `<${href ? 'a' : 'div'} class="td-kpi${tone ? ' t-' + tone : ''}"${href ? ` href="${href}"` : ''}>
    <span class="td-kl">${esc(label)}</span><b>${typeof n === 'number' ? n0(n) : esc(n)}</b>${hint ? `<span class="td-kh">${hint}</span>` : ''}</${href ? 'a' : 'div'}>`;
  // One line of "This week": label on the left, figure on the right
  const line = (label, value, hint = '', href = '') => `<li><${href ? 'a' : 'div'} class="td-line"${href ? ` href="${href}"` : ''}><span class="grow"><span class="td-ll">${esc(label)}</span>${hint ? `<span class="td-lh">${hint}</span>` : ''}</span><b>${value}</b>${href ? '<span class="cc-go">›</span>' : ''}</${href ? 'a' : 'div'}></li>`;
  main().innerHTML += `<div class="td-hero">
      <div class="cc-kicker">${esc(date)}</div>
      <h1>${esc(hello)}${first ? `, ${esc(first)}` : ''}</h1>
      <a class="td-status ${needN ? 'warn' : 'ok'}" href="${needN ? '#/queue' : '#/activity'}"><i></i>${needN ? `${needN} thing${needN === 1 ? '' : 's'} need${needN === 1 ? 's' : ''} you` : 'All caught up'}</a>
    </div>
    <div class="td-kpis">
      ${!can('check') ? '' : kpi(t.queue || 0, 'To check', t.oldest ? `Oldest ${esc(ago(t.oldest))}` : 'Queue is clear', '#/queue', t.queue ? 'warn' : '')}
      ${kpi(t.week.checked, 'Checked this week', `${n0(t.week.verified)} accepted · ${n0(t.week.rejected)} not`)}
      ${kpi(t.activeMembers ?? 0, 'Active members', 'Billed', '', 'ok')}
      ${kpi(t.orgs, 'Organisations', '', can('customers') ? '#/orgs' : '')}
    </div>
    <div class="td-grid">
      ${needN ? `<section class="glass panel cc-card td-card"><h2 class="td-h">Requires attention</h2><ul class="cc-rows">${needs.join('')}</ul></section>` : ''}
      ${dueTasks.length ? `<section class="glass panel cc-card td-card"><h2 class="td-h">Your follow-ups</h2><ul class="note-list">${dueTasks.map((n) => `<li class="task"><input type="checkbox" data-tdone="${esc(n.id)}" aria-label="Done">
        <div class="grow"><div class="note-body">${esc(n.body)}</div><div class="cc-sub">${n.org_name ? `<a href="#/org?id=${encodeURIComponent(n.org_id)}">${esc(n.org_name)}</a> · ` : ''}${n.due_on ? `<b class="${n.due_on < todayIso ? 'bad-text' : ''}">Due ${day(n.due_on + 'T00:00:00+10:00')}</b>` : 'No due date'}</div></div></li>`).join('')}</ul></section>` : ''}
      <section class="glass panel cc-card td-card"><h2 class="td-h">This week</h2><ul class="td-lines">
        ${line('Qualifications submitted', n0(t.submitted7))}
        ${line('Typical time to check', esc(hrs(wk)), speed)}
        ${line('People', n0(t.people), `${n0(t.newPeople)} new this week`, can('customers') ? '#/people' : '')}
        ${line('Invitations waiting', n0(t.invites), 'Sent, not accepted yet')}
      </ul></section>
      ${can('customers') ? '' : '<!--'}<a class="glass panel cc-card cc-linkcard td-card" href="#/activity">${svg('list', 18, 2.2)}<span class="grow"><b>Recent activity</b><span class="cc-sub">Everything that’s happened, searchable</span></span><span class="cc-go">›</span></a>${can('customers') ? '' : '-->'}
    </div>`;
  main().querySelectorAll('[data-tdone]').forEach((c) => c.onchange = async () => { await api(`/admin/notes/${c.dataset.tdone}`, { method: 'POST', body: JSON.stringify({ done: c.checked }) }); c.closest('li').classList.toggle('done', c.checked); flash(c.checked ? 'Done' : 'Not done'); });
}

// ------------------------------------------------------------ SportsVIA team: staff, their roles, and what each role can do
async function drawTeam() {
  const t = await api('/admin/team');
  const roleName = (id) => t.roles.find((r) => r.id === id)?.name || id;
  const permLabel = (k) => t.perms.find((x) => x.key === k)?.label || k;
  const ini = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const owners = t.staff.filter((x) => x.role === 'owner').length;
  const roleSelect = (s) => `<select class="tm-role" data-person="${esc(s.id)}" aria-label="Role for ${esc(s.name)}" ${s.fromSettings || (s.role === 'owner' && owners <= 1) ? 'disabled' : ''}>
    ${t.roles.map((r) => `<option value="${esc(r.id)}" ${r.id === s.role ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
  main().innerHTML += `<div class="cc-head cc-head-row"><div><div class="cc-kicker">Who works in the Control Centre</div><h1>SportsVIA team</h1></div>
      <button class="btn" id="tmadd">${svg('plus', 16, 2.6)} Add staff</button></div>
    <section class="glass panel cc-card"><h2 class="td-h">Staff <span class="eq-count">${t.staff.length}</span></h2>
      <ul class="tm-list">${t.staff.map((s) => `<li class="tm-row">
        <span class="tm-av">${esc(ini(s.name) || '?')}</span>
        <div class="grow tm-who"><b>${esc(s.name)}${s.you ? ' <span class="tm-you">You</span>' : ''}</b><span>${esc(s.email)}</span>
          <span class="tm-meta">${s.twoStep ? `${svg('lock', 11, 2.6)} Two-step on` : '<span class="bad-text">Two-step not set up yet</span>'}${s.lastSeen ? ` · active ${esc(ago(s.lastSeen))}` : ''}${s.fromSettings ? ' · owner through Cloudflare settings' : ''}</span></div>
        <div class="tm-acts">${roleSelect(s)}${s.you || s.fromSettings ? '' : `<button class="btn ghost sm" data-remove="${esc(s.id)}" data-name="${esc(s.name)}">Remove</button>`}</div></li>`).join('')}</ul>
      ${t.invites.length ? `<h3 class="eq-loc-h">Added, waiting for their first sign-in</h3><ul class="tm-list">${t.invites.map((i) => `<li class="tm-row"><span class="tm-av tm-wait">${svg('mail', 16, 2.2)}</span>
        <div class="grow tm-who"><b>${esc(i.email)}</b><span>${esc(roleName(i.role))} · added ${esc(ago(i.at))}. They get access when they sign in to SportsVIA with this email.</span></div>
        <div class="tm-acts"><button class="btn ghost sm" data-uninvite="${esc(i.email)}">Cancel</button></div></li>`).join('')}</ul>` : ''}
    </section>
    <section class="glass panel cc-card"><div class="cc-head-row" style="margin-bottom:8px"><h2 class="td-h" style="margin:0">Roles</h2><button class="btn ghost sm" id="tmrole">${svg('plus', 14, 2.6)} New role</button></div>
      <p class="small muted" style="margin:0 0 12px">A role is a set of things someone can do. Give each person the role that fits their job; change a role and everyone with it changes too.</p>
      <div class="tm-roles">${t.roles.map((r) => `<div class="tm-rolecard"><div class="tm-rolehead"><b>${esc(r.name)}</b><span class="tm-count">${r.count} ${r.count === 1 ? 'person' : 'people'}</span></div>
        <div class="tm-perms">${r.perms.map((k) => `<span class="tm-perm">${esc(permLabel(k))}</span>`).join('')}</div>
        ${r.id === 'owner' ? '<div class="small muted">Always has full access, including managing the team.</div>' : `<button class="link-btn small" data-editrole="${esc(r.id)}">Edit</button>`}</div>`).join('')}</div>
    </section>
    <p class="small muted">Everyone on the team signs in with their own SportsVIA account and must set up two-step sign-in. Changes are recorded in the activity log.</p>`;
  const m = main();
  m.querySelector('#tmadd').onclick = () => teamAddForm(t);
  m.querySelector('#tmrole').onclick = () => roleForm(t);
  m.querySelectorAll('[data-editrole]').forEach((b) => b.onclick = () => roleForm(t, t.roles.find((r) => r.id === b.dataset.editrole)));
  m.querySelectorAll('.tm-role').forEach((sel) => sel.onchange = async () => {
    try { await api(`/admin/team/${encodeURIComponent(sel.dataset.person)}`, { method: 'POST', body: JSON.stringify({ role: sel.value }) }); flash(`Role changed to ${roleName(sel.value)}`); render(); }
    catch (e) { flash(e.message, 'bad'); render(); }
  });
  m.querySelectorAll('[data-remove]').forEach((b) => b.onclick = async () => {
    if (!(await confirmBox(`Remove ${b.dataset.name}?`, 'They lose access to the Control Centre straight away. Their SportsVIA Passport is not affected.', 'Remove', true))) return;
    try { await api(`/admin/team/${encodeURIComponent(b.dataset.remove)}`, { method: 'DELETE' }); flash('Removed from the team'); render(); } catch (e) { flash(e.message, 'bad'); }
  });
  m.querySelectorAll('[data-uninvite]').forEach((b) => b.onclick = async () => {
    try { await api(`/admin/team/invites/${encodeURIComponent(b.dataset.uninvite)}`, { method: 'DELETE' }); flash('Cancelled'); render(); } catch (e) { flash(e.message, 'bad'); }
  });
}
function teamAddForm(t) {
  const dr = sheet(`<h2>Add staff</h2><p class="small muted" style="margin-top:-4px">They sign in to SportsVIA with this email. If they don’t have an account yet, they get access the first time they sign in.</p>
    <form id="tmf" class="stack">
      <label class="field">Email<input type="email" name="email" required placeholder="name@example.com" autocomplete="off"></label>
      <div class="field"><span>Role</span><div class="tm-pick">${t.roles.map((r, i) => `<label class="tm-pickrow"><input type="radio" name="role" value="${esc(r.id)}" ${r.id === 'checker' || (i === 0 && !t.roles.some((x) => x.id === 'checker')) ? 'checked' : ''}>
        <span><b>${esc(r.name)}</b><small>${esc(r.perms.map((k) => t.perms.find((x) => x.key === k)?.label || k).join(' · '))}</small></span></label>`).join('')}</div></div>
      <button class="btn block">Add to the team</button></form>`);
  const f = dr.querySelector('#tmf');
  f.onsubmit = async (e) => { e.preventDefault();
    try { const r = await api('/admin/team', { method: 'POST', body: JSON.stringify({ email: f.email.value, role: f.role.value }) }); closeSheet(); flash(r.invited ? 'Added. They’ll get access when they first sign in.' : 'Added to the team'); render(); }
    catch (x) { flash(x.message, 'bad'); }
  };
  f.email.focus();
}
function roleForm(t, r = null) {
  const dr = sheet(`<h2>${r ? `Edit ${esc(r.name)}` : 'New role'}</h2>
    <form id="rlf" class="stack">
      <label class="field">Name<input name="name" required maxlength="60" value="${esc(r?.name || '')}" placeholder="e.g. Checker and support"></label>
      <div class="field"><span>What they can do</span><div class="tm-pick">${t.perms.map((x) => `<label class="tm-pickrow"><input type="checkbox" name="perm" value="${esc(x.key)}" ${r?.perms.includes(x.key) ? 'checked' : ''}>
        <span><b>${esc(x.label)}</b><small>${esc(x.sub)}</small></span></label>`).join('')}</div></div>
      <button class="btn block">${r ? 'Save role' : 'Create role'}</button>
      ${r && !r.builtin ? `<button type="button" class="btn ghost block" id="rldel">Remove this role</button>` : ''}</form>`);
  const f = dr.querySelector('#rlf');
  f.onsubmit = async (e) => { e.preventDefault();
    const perms = [...f.querySelectorAll('[name=perm]:checked')].map((c) => c.value);
    try { await api(r ? `/admin/team/roles/${encodeURIComponent(r.id)}` : '/admin/team/roles', { method: 'POST', body: JSON.stringify({ name: f.name.value, perms }) }); closeSheet(); flash(r ? 'Role saved' : 'Role created'); render(); }
    catch (x) { flash(x.message, 'bad'); }
  };
  dr.querySelector('#rldel')?.addEventListener('click', async () => {
    try { await api(`/admin/team/roles/${encodeURIComponent(r.id)}`, { method: 'DELETE' }); closeSheet(); flash('Role removed'); render(); } catch (x) { flash(x.message, 'bad'); }
  });
}

// ------------------------------------------------------------ shared bits for the business pages
const aud = (n, dp = 0) => (n == null ? '—' : '$' + Number(n).toLocaleString('en-AU', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
const STAGE = { trial: ['info', 'Free trial'], paying: ['ok', 'Paying'], managed: ['ok', 'Managed'], trial_ended: ['warn', 'Trial ended'], ending: ['warn', 'Ending'], deactivated: ['bad', 'Deactivated'], closed: ['none', 'Closed'] };
const stagePill = (st) => { const [t, l] = STAGE[st] || ['none', st]; return `<span class="st-pill t-${t}">${l}</span>`; };
const monthLabel = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' });
const healthBar = (h) => `<span class="hbar" title="Health ${h} of 100"><i style="width:${h}%" class="${h >= 70 ? 'ok' : h >= 40 ? 'warn' : 'bad'}"></i></span><span class="hnum">${h}</span>`;
const flagPills = (f) => f.map((x) => `<span class="flag ${/risk|overdue|Never/i.test(x) ? 'bad' : /Likely/.test(x) ? 'ok' : 'warn'}">${esc(x)}</span>`).join('');
const quiet = (c) => (c.daysQuiet === null ? 'Never' : c.daysQuiet === 0 ? 'Today' : `${c.daysQuiet} day${c.daysQuiet === 1 ? '' : 's'} ago`);
// Bars for up to two series over the months, drawn with plain elements (works on any screen)
function barsChart(months, a, b = null, { money = false, labels = [] } = {}) {
  const max = Math.max(1, ...a, ...(b || []));
  return `<div class="bz">${months.map((m, i) => `<div class="bz-col" title="${monthLabel(m)}: ${money ? aud(a[i]) : a[i]}${b ? ` / ${money ? aud(b[i]) : b[i]}` : ''}"><div class="bz-bars">
    <i class="s1" style="height:${(a[i] / max) * 100}%"></i>${b ? `<i class="s2" style="height:${(b[i] / max) * 100}%"></i>` : ''}</div><span>${monthLabel(m)}</span></div>`).join('')}</div>
    ${labels.length ? `<div class="bz-key">${labels.map((l, i) => `<span><i class="s${i + 1}"></i>${esc(l)}</span>`).join('')}</div>` : ''}`;
}

// ------------------------------------------------------------ Business: the dashboard
async function drawBusiness() {
  const b = await api('/admin/business');
  const kpi = (v, l, sub = '', tone = '', href = '') => `<${href ? 'a' : 'div'} class="glass kpi ${tone ? 't-' + tone : ''}"${href ? ` href="${href}"` : ''}><span class="kl">${esc(l)}</span><b>${v}</b>${sub ? `<span class="ks">${sub}</span>` : ''}</${href ? 'a' : 'div'}>`;
  const c = b.counts;
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">SportsVIA as a business</div><h1>Business</h1></div>
    <div class="kpis">
      ${kpi(aud(b.mrr), 'Monthly revenue (est.)', `${aud(b.arr)} a year · ex GST`, 'ok')}
      ${kpi(b.billedMembers.toLocaleString('en-AU'), 'Members billed', `${b.allMembers.toLocaleString('en-AU')} active members in all`)}
      ${kpi(aud(b.pipeline), 'Trial pipeline', `${c.trial} trial${c.trial === 1 ? '' : 's'} · ${b.trialsEndingThisWeek} ending this week`, b.trialsEndingThisWeek ? 'warn' : '', '#/pipeline')}
      ${kpi(b.conversion90 === null ? '—' : b.conversion90 + '%', 'Trials that bought', `of ${b.trialsStarted90} started in 90 days`)}
      ${kpi(aud(b.invoices.outstanding, 2), 'Invoices outstanding', b.invoices.overdue ? `<b class="bad-text">${aud(b.invoices.overdue, 2)} overdue</b>` : `${b.invoices.count} sent, none overdue`, b.invoices.overdue ? 'bad' : '', '#/invoices')}
      ${kpi(b.atRisk, 'Customers needing a nudge', 'At risk, quiet or never signed in', b.atRisk ? 'warn' : '', '#/orgs?f=risk')}
    </div>
    <div class="cc-pair">
      <section class="glass panel cc-card"><h2 class="cc-h">Customers</h2>
        <div class="stage-row">${[['paying', c.paying], ['managed', c.managed], ['trial', c.trial], ['trial_ended', c.trialEnded], ['ending', c.ending], ['deactivated', c.deactivated]].map(([s, n]) => `<a href="#/orgs?f=${s}" class="stage-chip">${stagePill(s)}<b>${n}</b></a>`).join('')}</div>
        <div class="cc-h" style="margin-top:16px">Plans</div><div class="plan-mix">${b.plans.map((p) => `<div><span>${esc(p.name)}</span><b>${p.count}</b></div>`).join('')}</div>
        <div class="cc-h" style="margin-top:16px">People</div><p class="small" style="margin:0"><b>${b.people.toLocaleString('en-AU')}</b> passports · <b>${b.newPeople30}</b> new in 30 days</p></section>
      <section class="glass panel cc-card"><h2 class="cc-h">Biggest customers</h2>
        ${b.topCustomers.length ? `<ul class="cc-rows">${b.topCustomers.map((t) => `<li><a class="cc-row" href="#/org?id=${encodeURIComponent(t.id)}"><span class="grow"><span class="cc-lab">${esc(t.name)}</span><span class="cc-sub">${esc(t.planName || 'Basic')} · ${t.members} members</span></span><b>${aud(t.monthly)}</b><span class="cc-go">›</span></a></li>`).join('')}</ul>` : '<p class="small muted">No paying customers yet.</p>'}</section>
    </div>
    <div class="cc-pair">
      <section class="glass panel cc-card"><h2 class="cc-h">New customers and sales, by month</h2>${barsChart(b.months, b.series.newOrgs, b.series.conversions, { labels: ['New organisations', 'Bought a plan'] })}</section>
      <section class="glass panel cc-card"><h2 class="cc-h">Active members, by month</h2>${barsChart(b.months, b.series.members, null, { labels: ['Average active members across all customers'] })}</section>
    </div>
    <section class="glass panel cc-card"><h2 class="cc-h">Invoiced and paid, by month (incl. GST)</h2>${barsChart(b.months, b.series.invoiced, b.series.paid, { money: true, labels: ['Invoiced', 'Paid'] })}</section>
    <p class="small muted">Monthly revenue is estimated from each paying or managed customer’s plan and today’s active members (with the plan minimum), before GST. Invoices are the ones made in the Control Centre.</p>`;
}

// ------------------------------------------------------------ Customers: every organisation, with health
let custFilter = 'all', custSort = 'health', custQ = '';
async function drawCustomers(params) {
  if (params?.get('f')) custFilter = params.get('f');
  const list = await api('/admin/customers');
  const filters = [['all', 'All'], ['trial', 'Trials'], ['paying', 'Paying'], ['managed', 'Managed'], ['risk', 'Needs a nudge'], ['trial_ended', 'Trial ended'], ['ending', 'Ending'], ['deactivated', 'Deactivated']];
  const pick = (c) => custFilter === 'all' ? c.stage !== 'closed' : custFilter === 'risk' ? c.flags.some((f) => /risk|Quiet|Never|overdue/i.test(f)) : c.stage === custFilter;
  const sorters = { health: (a, b) => b.health - a.health, members: (a, b) => b.members - a.members, value: (a, b) => (b.monthly ?? b.potential ?? 0) - (a.monthly ?? a.potential ?? 0), name: (a, b) => a.name.localeCompare(b.name), quiet: (a, b) => (b.daysQuiet ?? 9999) - (a.daysQuiet ?? 9999), newest: (a, b) => (a.createdAt < b.createdAt ? 1 : -1) };
  const draw = () => {
    const t = custQ.toLowerCase();
    const rows = list.filter(pick).filter((c) => !t || c.name.toLowerCase().includes(t) || (c.owners || '').toLowerCase().includes(t) || (c.industry || '').toLowerCase().includes(t) || (c.contactEmail || '').toLowerCase().includes(t)).sort(sorters[custSort]);
    document.getElementById('custbody').innerHTML = rows.map((c) => `<tr data-o="${esc(c.id)}" tabindex="0">
      <td><div class="title">${esc(c.name)}</div><div class="meta">${c.industry ? esc(c.industry) + ' · ' : ''}${c.state ? esc(c.state) + ' · ' : ''}${c.owners ? esc(c.owners.split(',')[0]) : 'No owner'}</div>${c.flags.length ? `<div class="flags">${flagPills(c.flags)}</div>` : ''}</td>
      <td>${stagePill(c.stage)}<div class="meta">${c.planName ? esc(c.planName) : ''}${c.trialEndsAt ? ` ends ${day(c.trialEndsAt)}` : c.planEndsAt ? ` to ${day(c.planEndsAt)}` : ''}</div></td>
      <td class="num">${c.members}${c.membersMonthAgo !== null && c.members !== c.membersMonthAgo ? `<div class="meta ${c.members > c.membersMonthAgo ? 'ok-text' : 'bad-text'}">${c.members > c.membersMonthAgo ? '+' : ''}${c.members - c.membersMonthAgo} in 30d</div>` : ''}<div class="meta">${c.invited ? `${c.invited} invited` : ''}</div></td>
      <td class="num hide-sm">${c.monthly != null ? aud(c.monthly) : c.potential != null ? `<span class="muted">${aud(c.potential)}</span><div class="meta">if they buy</div>` : '—'}</td>
      <td class="hide-sm">${healthBar(c.health)}</td>
      <td class="hide-sm"><span class="${c.daysQuiet === null || c.daysQuiet > 21 ? 'warn-text' : ''}">${quiet(c)}</span>${c.openTasks ? `<div class="meta">${c.openTasks} task${c.openTasks === 1 ? '' : 's'}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted small" style="padding:18px">No customers match.</td></tr>';
    document.querySelectorAll('#custbody tr[data-o]').forEach((tr) => { const go = () => { location.hash = '#/org?id=' + encodeURIComponent(tr.dataset.o); }; tr.onclick = go; tr.onkeydown = (e) => { if (e.key === 'Enter') go(); }; });
    document.getElementById('custn').textContent = `${rows.length} shown`;
  };
  const counts = Object.fromEntries(filters.map(([f]) => [f, list.filter((c) => (f === 'all' ? c.stage !== 'closed' : f === 'risk' ? c.flags.some((x) => /risk|Quiet|Never|overdue/i.test(x)) : c.stage === f)).length]));
  main().innerHTML += `<div class="cc-head cc-head-row"><div><div class="cc-kicker">Every organisation, with how they’re going</div><h1>Customers</h1></div>
      <div class="head-btns"><button class="btn ghost" id="custcsv">${svg('down', 16, 2.4)} Spreadsheet</button><button class="btn" id="newlic2">${svg('key', 16, 2.2)} Licence key</button></div></div>
    <div class="chips cust-chips">${filters.map(([f, l]) => `<button class="chip ${custFilter === f ? 'on' : ''}" data-f="${f}">${l} <b>${counts[f]}</b></button>`).join('')}</div>
    <div class="tools" style="margin-top:0"><input type="search" id="custq" placeholder="Search name or owner email" value="${esc(custQ)}">
      <select id="custsort" aria-label="Sort">${[['health', 'Healthiest first'], ['value', 'Most valuable'], ['members', 'Most members'], ['quiet', 'Quietest first'], ['newest', 'Newest'], ['name', 'Name']].map(([v, l]) => `<option value="${v}" ${custSort === v ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="muted small" id="custn"></span></div>
    <section class="glass panel" style="padding:6px 8px"><table class="otable cust-table"><thead><tr><th>Customer</th><th>Stage</th><th class="num">Members</th><th class="num hide-sm">Per month</th><th class="hide-sm">Health</th><th class="hide-sm">Admin last in</th></tr></thead><tbody id="custbody"></tbody></table></section>
    <p class="small muted">Health (out of 100) adds up setup (address, roles, people invited and linked), how recently an admin signed in, and growth in members.</p>`;
  draw();
  main().querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { custFilter = b.dataset.f; main().querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  document.getElementById('custq').oninput = (e) => { custQ = e.target.value; draw(); };
  document.getElementById('custsort').onchange = (e) => { custSort = e.target.value; draw(); };
  document.getElementById('newlic2').onclick = () => licenceForm();
  document.getElementById('custcsv').onclick = () => {
    const rows = [['Name', 'Stage', 'Plan', 'Members', 'Invited', 'Per month (est.)', 'Health', 'Admin last signed in', 'Trial ends', 'Plan ends', 'Owners', 'Industry', 'Staff and volunteers', 'Contact email', 'Contact number', 'Flags'],
      ...list.map((c) => [c.name, (STAGE[c.stage] || [, c.stage])[1], c.planName || '', c.members, c.invited, c.monthly ?? '', c.health, c.lastAdminAt || '', (c.trialEndsAt || '').slice(0, 10), (c.planEndsAt || '').slice(0, 10), c.owners, c.industry, c.teamSize, c.contactEmail, c.contactPhone, c.flags.join('; ')])];
    const csv = '﻿' + rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `SportsVIA customers ${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  };
}

// ------------------------------------------------------------ Pipeline: leads → trials → paying, and referrals
async function drawPipeline() {
  const [list, leads, refs] = await Promise.all([api('/admin/customers'), api('/admin/enquiries'), api('/admin/referrals')]);
  const LEAD = [['new', 'New'], ['contacted', 'Contacted'], ['demo', 'Demo booked'], ['trial', 'Started a trial'], ['won', 'Won'], ['lost', 'Lost']];
  const open = leads.filter((l) => !['won', 'lost', 'trial'].includes(l.stage || 'new'));
  const trials = list.filter((c) => c.stage === 'trial').sort((a, b) => (a.trialEndsAt < b.trialEndsAt ? -1 : 1));
  const ended = list.filter((c) => c.stage === 'trial_ended');
  const paying = list.filter((c) => c.stage === 'paying').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 12);
  const card = (c, extra = '') => `<a class="pl-card" href="#/org?id=${encodeURIComponent(c.id)}"><b>${esc(c.name)}</b><span class="meta">${c.members} members · ${extra}</span>${healthBar(c.health)}${c.flags.length ? `<div class="flags">${flagPills(c.flags)}</div>` : ''}</a>`;
  const daysLeft = (c) => Math.max(0, Math.ceil((Date.parse(c.trialEndsAt) - Date.now()) / 864e5));
  // Follow up: unfinished sign-ups and trials about to end (or ended with no plan), with what we know and a call/email/note
  const follow = [
    ...leads.filter((l) => l.signup && ['new', 'contacted'].includes(l.stage || 'new')).map((l) => ({ kind: 'lead', id: l.id, sort: '0' + l.createdAt, l })),
    ...list.filter((c) => (c.stage === 'trial' && daysLeft(c) <= 7) || c.stage === 'trial_ended').map((c) => ({ kind: 'org', id: c.id, sort: c.stage === 'trial_ended' ? '2' : '1' + c.trialEndsAt, c })),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  const tel = (n) => String(n || '').replace(/[^0-9+]/g, '');
  const contactBtns = (phone, email, subject) => `${phone ? `<a class="btn sm" href="tel:${esc(tel(phone))}">${svg('phone', 14, 2.2)} ${esc(phone)}</a>` : ''}${email ? `<a class="btn ghost sm" href="mailto:${esc(email)}?subject=${encodeURIComponent(subject)}">${svg('mail', 14, 2.2)} Email</a>` : ''}`;
  const followCard = (x) => {
    if (x.kind === 'lead') { const l = x.l;
      return `<li class="fu" data-fu="lead" data-id="${esc(l.id)}"><div class="fu-top"><div class="grow"><b>${esc(l.organisation || 'No organisation name yet')}</b>
          <div class="meta">${esc(l.name)} · ${esc(l.email)} · started ${ago(l.createdAt)}</div></div>${pill(l.stage === 'contacted' ? 'info' : 'warn', l.stage === 'contacted' ? 'Contacted' : 'Didn’t finish sign-up')}</div>
        ${l.notes ? `<div class="fu-note">${esc(l.notes)}</div>` : ''}
        <div class="fu-act">${contactBtns(l.phone, l.email, 'Your SportsVIA free trial')}</div>
        <div class="fu-add"><input placeholder="Add a note, e.g. Called, call back Friday" maxlength="500" aria-label="Note"><button type="button" class="btn ghost sm" data-save>Save</button>${l.stage !== 'contacted' ? '<button type="button" class="btn ghost sm" data-contacted>Mark contacted</button>' : ''}</div></li>`; }
    const c = x.c, d = c.stage === 'trial' ? daysLeft(c) : null;
    return `<li class="fu" data-fu="org" data-id="${esc(c.id)}"><div class="fu-top"><div class="grow"><a href="#/org?id=${encodeURIComponent(c.id)}"><b>${esc(c.name)}</b></a>
        <div class="meta">${esc([c.industry, c.teamSize ? `${c.teamSize} staff and volunteers` : '', c.state, `${c.members} member${c.members === 1 ? '' : 's'} added`].filter(Boolean).join(' · '))}</div>
        ${c.owners ? `<div class="meta">Owner: ${esc(c.owners)}</div>` : ''}</div>${pill(d === null ? 'bad' : d <= 3 ? 'bad' : 'warn', d === null ? 'Trial ended, no plan' : `${d} day${d === 1 ? '' : 's'} left`)}</div>
      ${healthBar(c.health)}
      <div class="fu-note" data-last hidden></div>
      <div class="fu-act">${contactBtns(c.contactPhone, c.contactEmail, `${c.name} and SportsVIA`)}</div>
      <div class="fu-add"><input placeholder="Add a note, e.g. Left a voicemail" maxlength="500" aria-label="Note"><button type="button" class="btn ghost sm" data-save>Save</button></div></li>`;
  };
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">From first contact to paying customer</div><h1>Pipeline</h1></div>
    <h2 class="sect">Follow up ${follow.length ? `<span class="badge-n">${follow.length}</span>` : ''}</h2>
    <section class="glass panel" style="margin-bottom:16px">${follow.length ? `<ul class="fulist">${follow.map(followCard).join('')}</ul>`
      : '<p class="small muted">Nobody to follow up right now. People who stop part-way through signing up, and trials ending in the next 7 days, show here.</p>'}</section>
    <div class="pipeline">
      <section class="pl-col"><h2>Leads <span>${open.length}</span></h2>${open.map((l) => `<div class="pl-card lead"><b>${esc(l.organisation || l.name)}</b><span class="meta">${esc(l.name)} · <a href="mailto:${esc(l.email)}">${esc(l.email)}</a>${l.people ? ` · ${esc(l.people)} people` : ''}</span>
        ${l.message ? `<p class="small">${esc(l.message.slice(0, 160))}${l.message.length > 160 ? '…' : ''}</p>` : ''}<select data-lead="${esc(l.id)}" aria-label="Stage">${LEAD.map(([v, t]) => `<option value="${v}" ${(l.stage || 'new') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`).join('') || '<p class="small muted">No open leads. Website enquiries land here.</p>'}</section>
      <section class="pl-col"><h2>Trials <span>${trials.length}</span></h2>${trials.map((c) => card(c, `<b class="${daysLeft(c) <= 3 ? 'bad-text' : ''}">${daysLeft(c)} day${daysLeft(c) === 1 ? '' : 's'} left</b>`)).join('') || '<p class="small muted">No trials running.</p>'}
        ${ended.length ? `<h3 class="pl-sub">Trial ended, no plan yet</h3>${ended.map((c) => card(c, 'read-only')).join('')}` : ''}</section>
      <section class="pl-col"><h2>Paying <span>${list.filter((c) => c.stage === 'paying').length}</span></h2>${paying.map((c) => card(c, `${esc(c.planName || 'Basic')} · ${aud(c.monthly)}/mo`)).join('') || '<p class="small muted">No paying customers yet.</p>'}</section>
    </div>
    <h2 class="sect">Staff who brought in customers</h2>
    <section class="glass panel">${refs.length ? `<ul class="cc-rows">${refs.map((r, i) => `<li><a class="cc-row" href="#/person?id=${encodeURIComponent(r.id)}"><span class="cc-num ${r.paying ? 't-ok' : 't-warn'}">${i + 1}</span><span class="grow"><span class="cc-lab">${esc(r.name)}</span><span class="cc-sub">${esc(r.names || '')}</span></span><span class="small"><b>${r.organisations}</b> brought in · <b>${r.paying}</b> paying</span></a></li>`).join('')}</ul>`
      : '<p class="small muted">When passport holders share SportsVIA and their workplace starts a trial, they show here.</p>'}</section>`;
  // Follow up: save notes, mark contacted, show each trial's latest note
  for (const li of main().querySelectorAll('.fu')) {
    const input = li.querySelector('input'), isLead = li.dataset.fu === 'lead', id = li.dataset.id;
    const lead = isLead ? leads.find((l) => l.id === id) : null;
    const save = async (stage) => {
      const text = input.value.trim();
      if (!text && !stage) return input.focus();
      const stamp = new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Brisbane' });
      try {
        if (isLead) await api(`/admin/enquiries/${id}/stage`, { method: 'POST', body: JSON.stringify({ stage: stage || lead.stage || 'new', notes: text ? [lead.notes, `${stamp}: ${text}`].filter(Boolean).join('\n') : undefined }) });
        else await api('/admin/notes', { method: 'POST', body: JSON.stringify({ orgId: id, kind: 'note', body: `Follow-up: ${text}` }) });
        flash('Saved'); render();
      } catch (e) { flash(e.message, 'bad'); }
    };
    li.querySelector('[data-save]').onclick = () => save();
    input.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    li.querySelector('[data-contacted]')?.addEventListener('click', () => save('contacted'));
    if (!isLead) api(`/admin/organisations/${encodeURIComponent(id)}/notes`).then((ns) => { const n = (ns || []).find((x) => x.kind === 'note'); const box = li.querySelector('[data-last]'); if (n && box) { box.hidden = false; box.textContent = `${dmy(n.created_at)}: ${n.body}`; } }).catch(() => {});
  }
  main().querySelectorAll('[data-lead]').forEach((s) => s.onchange = async () => {
    try { await api(`/admin/enquiries/${s.dataset.lead}/stage`, { method: 'POST', body: JSON.stringify({ stage: s.value }) }); flash('Lead updated'); } catch (e) { flash(e.message, 'bad'); }
  });
}

// ------------------------------------------------------------ Invoices: sent outside Stripe (licences, enterprise)
let invFilter = 'open';
async function drawInvoices(params) {
  const [list, biz, orgs] = await Promise.all([api('/admin/invoices'), api('/admin/settings'), api('/admin/organisations').catch(() => [])]);
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const sum = (xs) => xs.reduce((n, i) => n + i.total, 0);
  const sent = list.filter((i) => i.status === 'sent'), overdue = sent.filter((i) => i.overdue), paidMonth = list.filter((i) => i.status === 'paid' && (i.paidOn || '').slice(0, 7) === today.slice(0, 7));
  const filters = [['open', 'Draft and sent'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['all', 'All']];
  const pick = (i) => invFilter === 'all' ? true : invFilter === 'open' ? ['draft', 'sent'].includes(i.status) : invFilter === 'overdue' ? i.overdue : i.status === invFilter;
  const st = (i) => i.overdue ? '<span class="st-pill t-bad">Overdue</span>' : `<span class="st-pill t-${{ draft: 'none', sent: 'warn', paid: 'ok', void: 'none' }[i.status]}">${{ draft: 'Draft', sent: 'Sent', paid: 'Paid', void: 'Cancelled' }[i.status]}</span>`;
  const missing = !biz.business_name || !biz.bank_name;
  main().innerHTML += `<div class="cc-head cc-head-row"><div><div class="cc-kicker">Billing outside online payments</div><h1>Invoices</h1></div>
      <div class="head-btns"><button class="btn ghost" id="bizbtn">${svg('gear', 16, 2.2)} Business details</button><button class="btn" id="newinv">${svg('plus', 16, 2.6)} New invoice</button></div></div>
    ${missing ? `<div class="notice" style="margin-bottom:14px"><b>Add your business details</b> (name, ABN, bank account) so they print on invoices. Without an ABN, invoices say “Invoice”, not “Tax invoice”. <button class="link" id="bizbtn2">Add them</button></div>` : ''}
    <div class="kpis kpis-3">
      <div class="glass kpi t-warn"><span class="kl">Outstanding</span><b>${aud(sum(sent), 2)}</b><span class="ks">${sent.length} sent, not paid</span></div>
      <div class="glass kpi ${overdue.length ? 't-bad' : ''}"><span class="kl">Overdue</span><b>${aud(sum(overdue), 2)}</b><span class="ks">${overdue.length} past their due date</span></div>
      <div class="glass kpi t-ok"><span class="kl">Paid this month</span><b>${aud(sum(paidMonth), 2)}</b><span class="ks">${paidMonth.length} invoice${paidMonth.length === 1 ? '' : 's'}</span></div>
    </div>
    <div class="chips cust-chips">${filters.map(([f, l]) => `<button class="chip ${invFilter === f ? 'on' : ''}" data-f="${f}">${l}</button>`).join('')}</div>
    <section class="glass panel" style="padding:6px 8px"><table class="otable"><thead><tr><th>Invoice</th><th>Customer</th><th class="num">Total</th><th class="hide-sm">Due</th><th></th></tr></thead><tbody>
      ${list.filter(pick).map((i) => `<tr><td><b>${esc(i.number)}</b><div class="meta">${day(i.issuedOn)}</div></td><td>${i.orgId ? `<a href="#/org?id=${encodeURIComponent(i.orgId)}">${esc(i.orgName || '')}</a>` : esc((i.billTo || '').split('\n')[0])}<div class="meta">${st(i)}</div></td>
        <td class="num"><b>${aud(i.total, 2)}</b><div class="meta">incl. ${aud(i.gst, 2)} GST</div></td><td class="hide-sm">${i.status === 'paid' ? `Paid ${day(i.paidOn)}` : day(i.dueOn)}</td>
        <td class="inv-actions"><a class="btn ghost sm" href="/api/admin/invoices/${esc(i.id)}.pdf" download>PDF</a>
          ${i.status === 'draft' ? `<button class="btn sm" data-inv="${esc(i.id)}" data-to="sent">Mark sent</button>` : ''}${i.status === 'sent' ? `<button class="btn sm" data-inv="${esc(i.id)}" data-to="paid">Mark paid</button>` : ''}
          ${['draft', 'sent'].includes(i.status) ? `<button class="link danger-text" data-inv="${esc(i.id)}" data-to="void">Cancel</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted small" style="padding:18px">No invoices here.</td></tr>'}
    </tbody></table></section>`;
  main().querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { invFilter = b.dataset.f; render(); });
  main().querySelectorAll('[data-inv]').forEach((b) => b.onclick = async () => {
    if (b.dataset.to === 'void' && !(await confirmBox('Cancel this invoice?', 'It stays in the list as cancelled, and isn’t counted as owing.', 'Cancel invoice', true))) return;
    try { await api(`/admin/invoices/${b.dataset.inv}/${b.dataset.to}`, { method: 'POST', body: '{}' }); flash({ sent: 'Marked as sent', paid: 'Marked as paid', void: 'Cancelled' }[b.dataset.to]); render(); } catch (e) { flash(e.message, 'bad'); }
  });
  document.getElementById('newinv').onclick = () => invoiceForm({ orgs, biz, orgId: params?.get('org') || null });
  for (const id of ['bizbtn', 'bizbtn2']) document.getElementById(id)?.addEventListener('click', () => businessForm(biz));
  if (params?.get('new')) invoiceForm({ orgs, biz, orgId: params.get('org') });
}
function businessForm(biz) {
  const f = (k, l, ph = '', type = 'text') => `<label class="field">${l}<input name="${k}" type="${type}" value="${esc(biz[k] || '')}" placeholder="${esc(ph)}"></label>`;
  const dr = sheet(`<h2>Business details</h2><p class="small muted" style="margin-top:-4px">Printed on every invoice.</p><form id="bizf" class="stack">
    ${f('business_name', 'Business name', 'SportsVIA Pty Ltd')}${f('abn', 'ABN', '11 digits')}
    <label class="field">Address<textarea name="address" rows="2">${esc(biz.address || '')}</textarea></label>${f('email', 'Accounts email', 'accounts@…', 'email')}${f('phone', 'Phone')}
    ${f('bank_name', 'Bank account name')}${f('bsb', 'BSB', '000-000')}${f('account_number', 'Account number')}${f('payment_terms_days', 'Payment terms (days)', '14', 'number')}
    <label class="field">Note on every invoice (optional)<textarea name="invoice_note" rows="2" placeholder="e.g. Thank you for choosing SportsVIA.">${esc(biz.invoice_note || '')}</textarea></label>
    <button class="btn block">Save</button></form>`);
  dr.querySelector('#bizf').onsubmit = async (e) => { e.preventDefault();
    try { await api('/admin/settings', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); closeSheet(); flash('Business details saved'); render(); } catch (err) { flash(err.message, 'bad'); } };
}
function invoiceForm({ orgs, biz, orgId = null }) {
  const lines = [{ description: '', quantity: 1, unitPrice: '' }];
  const dr = sheet(`<h2>New invoice</h2><form id="invf" class="stack">
    <label class="field">Customer<select name="org"><option value="">Someone else (type below)</option>${orgs.filter((o) => !o.isDemo).map((o) => `<option value="${esc(o.id)}" ${o.id === orgId ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>
    <label class="field">Bill to <small class="muted">(name, ABN, address; filled from their billing details if left empty)</small><textarea name="billTo" rows="2"></textarea></label>
    <div class="field"><span>Lines</span><div id="invlines"></div><button type="button" class="btn ghost sm" id="addline">${svg('plus', 14, 2.6)} Add a line</button>
      <div class="quick-lines"><span class="small muted">Quick:</span>${['basic', 'plus', 'pro'].map((p) => `<button type="button" class="chip" data-quick="${p}">${PLAN_NAMES[p]} licence</button>`).join('')}</div></div>
    <div class="two-col"><label class="field">Issued<input type="date" name="issuedOn" value="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}"></label><label class="field">Payment terms (days)<input type="number" name="terms" value="${esc(biz.payment_terms_days || '14')}" min="0"></label></div>
    <label class="check-line"><input type="checkbox" name="noGst"> No GST on this invoice</label>
    <label class="field">Note (optional)<input name="notes" maxlength="1000" placeholder="e.g. Licence SV-XXXX-XXXX-XXXX, 6 months"></label>
    <div class="inv-total" id="invtotal"></div>
    <button class="btn block">Create invoice</button></form>`);
  const box = dr.querySelector('#invlines'), f = dr.querySelector('#invf');
  const total = () => { const sub = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0), gst = f.noGst.checked ? 0 : sub * 0.1;
    dr.querySelector('#invtotal').innerHTML = `<span>Subtotal ${aud(sub, 2)} · GST ${aud(gst, 2)}</span><b>Total ${aud(sub + gst, 2)}</b>`; };
  const drawLines = () => { box.innerHTML = lines.map((l, i) => `<div class="inv-line"><input data-k="description" data-i="${i}" value="${esc(l.description)}" placeholder="Description"><input data-k="quantity" data-i="${i}" type="number" min="0" step="any" value="${esc(l.quantity)}" aria-label="Quantity"><input data-k="unitPrice" data-i="${i}" type="number" min="0" step="0.01" value="${esc(l.unitPrice)}" placeholder="Unit $ ex GST" aria-label="Unit price"><button type="button" class="link" data-rm="${i}" aria-label="Remove line">×</button></div>`).join('');
    box.querySelectorAll('input').forEach((x) => x.oninput = () => { lines[x.dataset.i][x.dataset.k] = x.value; total(); });
    box.querySelectorAll('[data-rm]').forEach((x) => x.onclick = () => { if (lines.length > 1) { lines.splice(Number(x.dataset.rm), 1); drawLines(); } }); total(); };
  drawLines();
  f.noGst.onchange = total;
  dr.querySelector('#addline').onclick = () => { lines.push({ description: '', quantity: 1, unitPrice: '' }); drawLines(); };
  // A licence line: the plan's monthly rate × members × months
  dr.querySelectorAll('[data-quick]').forEach((b) => b.onclick = () => {
    const months = Number(prompt('How many months?', '6')) || 0, members = Number(prompt('How many members?', '20')) || 0;
    if (!months || !members) return;
    const rate = { basic: 3, plus: 4.5, pro: 6 }[b.dataset.quick];
    const blank = lines.findIndex((l) => !l.description);
    const line = { description: `SportsVIA ${PLAN_NAMES[b.dataset.quick]} licence, ${months} months, up to ${members} members`, quantity: months, unitPrice: (Math.max(rate * members, rate * 10)).toFixed(2) };
    if (blank >= 0) lines[blank] = line; else lines.push(line); drawLines();
  });
  f.onsubmit = async (e) => { e.preventDefault();
    try { await api('/admin/invoices', { method: 'POST', body: JSON.stringify({ orgId: f.org.value || null, billTo: f.billTo.value, lines, issuedOn: f.issuedOn.value, termsDays: Number(f.terms.value), noGst: f.noGst.checked, notes: f.notes.value }) });
      closeSheet(); flash('Invoice created as a draft. Download the PDF, send it, then mark it sent.'); location.hash = '#/invoices'; render(); }
    catch (err) { flash(err.message, 'bad'); } };
}

// ------------------------------------------------------------ Announcements
async function drawAnnouncements() {
  const list = await api('/admin/announcements');
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">Tell everyone something at once</div><h1>Announcements</h1></div>
    <div class="ann-grid">
      <section class="glass panel cc-card"><h2 class="cc-h">New announcement</h2>
        <form id="annf" class="stack">
          <div class="field"><span>Who it’s for</span><div class="seg2" role="radiogroup">
            <label><input type="radio" name="audience" value="admins" checked><span><b>Organisation admins</b><small>Owners and admins, in their portal</small></span></label>
            <label><input type="radio" name="audience" value="everyone"><span><b>Everyone</b><small>Every passport holder, in their app</small></span></label></div></div>
          <label class="field">Title<input name="title" maxlength="120" required placeholder="e.g. New: checklists for opening and closing"></label>
          <label class="field">Message<textarea name="body" rows="5" maxlength="1000" placeholder="A few short sentences."></textarea><small class="muted" id="annlen">0 / 1000</small></label>
          <label class="field">Link (optional)<input name="link" placeholder="e.g. /org/#/inspections"><small class="muted">Where tapping it goes. Leave empty for none.</small></label>
          <button class="btn block">Send announcement</button>
          <p class="small muted" style="margin:0">It appears under the bell straight away. It isn’t emailed.</p></form></section>
      <div class="ann-side">
        <section class="glass panel cc-card"><h2 class="cc-h">How it will look</h2>
          <div class="ann-prev"><span class="ann-bell">${svg('mega', 18, 2.2)}</span><div class="grow"><b id="pvt">Your title</b><div class="small muted" id="pvb">Your message</div><div class="cc-sub" id="pva">To organisation admins · just now</div></div></div></section>
        <section class="glass panel cc-card"><h2 class="cc-h">Sent</h2>${list.length ? `<ul class="cc-feed">${list.map((a) => `<li><span class="cc-dot"></span><div class="grow"><div><b>${esc(a.title)}</b> <span class="cc-times">${a.audience === 'everyone' ? 'Everyone' : 'Admins'} · ${a.sent_to} people</span></div>${a.body ? `<div class="small muted">${esc(a.body)}</div>` : ''}<div class="cc-sub">${esc(ago(a.created_at))} ago</div></div></li>`).join('')}</ul>` : '<p class="small muted">Nothing sent yet.</p>'}</section>
      </div></div>`;
  const f = document.getElementById('annf');
  const prev = () => { document.getElementById('pvt').textContent = f.title.value || 'Your title'; document.getElementById('pvb').textContent = f.body.value || 'Your message';
    document.getElementById('pva').textContent = `To ${f.audience.value === 'everyone' ? 'everyone with a passport' : 'organisation admins'} · just now`; document.getElementById('annlen').textContent = `${f.body.value.length} / 1000`; };
  f.oninput = prev; f.onchange = prev;
  f.onsubmit = async (e) => { e.preventDefault();
    if (!(await confirmBox('Send this announcement?', f.audience.value === 'everyone' ? 'Everyone with a SportsVIA Passport will see it.' : 'Every organisation’s owners and admins will see it.', 'Send', false))) return;
    try { const r = await api('/admin/announcements', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(f))) }); flash(`Sent to ${r.sentTo} people`); render(); } catch (err) { flash(err.message, 'bad'); } };
}

// ------------------------------------------------------------ Activity log: everything that happened, searchable
let actQ = '';
async function drawActivity() {
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">Everything that happened, newest first</div><h1>Activity log</h1></div>
    <div class="tools" style="margin-top:0"><input type="search" id="actq" placeholder="Search a name, email or what happened (e.g. licence, invoice, approved)" value="${esc(actQ)}"></div>
    <section class="glass panel"><ul class="cc-feed" id="actlist"></ul><button class="btn ghost block" id="actmore" hidden>Show older</button></section>`;
  let last = null;
  const load = async (more) => {
    const rows = await api(`/admin/activity?q=${encodeURIComponent(actQ)}${more && last ? `&before=${last}` : ''}`);
    const ul = document.getElementById('actlist');
    const html = rows.map((a) => `<li><span class="cc-dot"></span><div class="grow"><div><b>${esc(a.by || 'SportsVIA')}</b> ${esc(actionWord(a.action))}${a.detail?.name || a.detail?.title || a.detail?.number || a.detail?.code ? ` <span class="muted">· ${esc(a.detail.name || a.detail.title || a.detail.number || a.detail.code)}</span>` : ''}</div>
      <div class="cc-sub">${esc(when(a.at).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }))}${a.entity === 'organisation' && a.entityId ? ` · <a href="#/org?id=${encodeURIComponent(a.entityId)}">open organisation</a>` : ''}</div></div></li>`).join('');
    if (more) ul.insertAdjacentHTML('beforeend', html); else ul.innerHTML = html || '<li class="muted small">Nothing found.</li>';
    last = rows.length ? rows[rows.length - 1].id : last;
    document.getElementById('actmore').hidden = rows.length < 60;
  };
  let t = null;
  document.getElementById('actq').oninput = (e) => { actQ = e.target.value; clearTimeout(t); t = setTimeout(() => load(false), 250); };
  document.getElementById('actmore').onclick = () => load(true);
  load(false);
}

// ------------------------------------------------------------ Notes and follow-up tasks (on an organisation, or general)
async function notesPanel(orgId) {
  const box = document.getElementById('notesbox'); if (!box) return;
  let list = [];
  try { list = await api(`/admin/organisations/${encodeURIComponent(orgId)}/notes`); } catch {}
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  box.innerHTML = `<form id="notef" class="note-form"><textarea name="body" rows="2" maxlength="2000" placeholder="Add a note, or a follow-up task (e.g. Call about renewal)"></textarea>
      <div class="note-btns"><label class="check-line"><input type="checkbox" name="task"> Task, due <input type="date" name="due" value="${new Date(Date.now() + 36e6 + 7 * 864e5).toISOString().slice(0, 10)}"></label><button class="btn sm">Save</button></div></form>
    <ul class="note-list">${list.map((n) => `<li class="${n.kind} ${n.done_at ? 'done' : ''}">${n.kind === 'task' ? `<input type="checkbox" data-done="${esc(n.id)}" ${n.done_at ? 'checked' : ''} aria-label="Done">` : `<span class="note-ic">${svg('doc', 14, 2.2)}</span>`}
      <div class="grow"><div class="note-body">${esc(n.body)}</div><div class="cc-sub">${n.kind === 'task' && n.due_on ? `<b class="${!n.done_at && n.due_on < today ? 'bad-text' : ''}">Due ${day(n.due_on + 'T00:00:00+10:00')}</b> · ` : ''}${esc(n.by_name || '')} · ${esc(ago(n.created_at))} ago</div></div>
      <button class="link" data-del="${esc(n.id)}" aria-label="Delete">×</button></li>`).join('')}</ul>`;
  box.querySelector('#notef').onsubmit = async (e) => { e.preventDefault(); const f = e.target;
    try { await api('/admin/notes', { method: 'POST', body: JSON.stringify({ orgId, body: f.body.value, kind: f.task.checked ? 'task' : 'note', dueOn: f.due.value }) }); notesPanel(orgId); } catch (err) { flash(err.message, 'bad'); } };
  box.querySelectorAll('[data-done]').forEach((c) => c.onchange = async () => { await api(`/admin/notes/${c.dataset.done}`, { method: 'POST', body: JSON.stringify({ done: c.checked }) }); notesPanel(orgId); });
  box.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { if (await confirmBox('Delete this?', 'It can’t be brought back.', 'Delete', true)) { await api(`/admin/notes/${b.dataset.del}`, { method: 'POST', body: JSON.stringify({ delete: true }) }); notesPanel(orgId); } });
}

// ------------------------------------------------------------ Support requests: answer, note, assign, resolve
const SUP_TONE = { open: 'warn', in_progress: 'info', waiting: 'none', resolved: 'ok' };
const supWhen = (at) => new Date(String(at).replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function drawSupport(params) {
  const status = params.get('s') || 'active';
  const d = await api(`/admin/support?status=${encodeURIComponent(status)}`);
  const tabs = [['active', 'Needs us', (d.counts.open || 0) + (d.counts.in_progress || 0) + (d.counts.waiting || 0)], ['open', 'Open', d.counts.open || 0], ['in_progress', 'In progress', d.counts.in_progress || 0],
    ['waiting', 'Waiting on customer', d.counts.waiting || 0], ['resolved', 'Resolved', d.counts.resolved || 0], ['all', 'All', null]];
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">From passports and organisation portals</div><h1>Support requests</h1></div>
    <div class="sup-bar"><div class="sup-tabs">${tabs.map(([k, l, n]) => `<a class="chip ${k === status ? 'on' : ''}" href="#/support?s=${k}">${l}${n !== null ? ` <b>${n}</b>` : ''}</a>`).join('')}</div>
      <form id="supgo" class="sup-go"><input name="ref" placeholder="Go to SR-…" aria-label="Request ID" autocomplete="off"></form></div>
    ${d.requests.length ? `<section class="glass panel cc-card"><ul class="sup-list">${d.requests.map((r) => `<li><a href="#/support?id=${esc(r.id)}" class="sup-row ${r.unread ? 'unread' : ''}">
      <span class="sup-ref">${esc(r.ref)}</span>
      <span class="grow"><b>${esc(r.subject)}</b>${r.priority === 'high' ? ' <span class="cc-pill bad">High</span>' : ''}
        <span class="cc-sub">${esc(r.person.name)}${r.orgName ? ` · ${esc(r.orgName)}` : ' · Passport'} · ${esc(r.topicName)} · ${esc(ago(r.updatedAt))} ago${r.assignedTo ? ` · ${r.assignedTo.me ? 'You' : esc(r.assignedTo.name)}` : ''}</span>
        ${r.last ? `<span class="sup-last">${esc(r.last)}</span>` : ''}</span>
      <span class="cc-pill ${SUP_TONE[r.status]}">${esc(d.statusWords[r.status])}</span></a></li>`).join('')}</ul></section>`
      : `<section class="glass panel cc-card"><div class="cc-calm"><span class="cc-ok">${svg('ok', 22, 3)}</span><div><b>Nothing here</b><div class="small muted">No ${status === 'active' ? 'requests need us right now' : 'requests with this status'}.</div></div></div></section>`}`;
  document.getElementById('supgo').onsubmit = (e) => { e.preventDefault(); const v = e.currentTarget.ref.value.trim().toUpperCase(); if (v) location.hash = `#/support?id=${encodeURIComponent(/^\d+$/.test(v) ? 'SR-' + v : v)}`; };
}
async function drawSupportRequest(id) {
  const r = await api(`/admin/support/${encodeURIComponent(id)}`);
  const EV = { resolved: 'Marked as resolved', resolved_by_customer: 'Customer marked it resolved', reopened: 'Opened again', 'status:in_progress': 'Moved to In progress', 'status:waiting': 'Moved to Waiting on customer', 'status:open': 'Moved to Open' };
  const msgs = r.messages.map((m) => m.event && !m.body ? `<div class="sup-ev">${esc(EV[m.event] || m.event)} · ${esc(m.by)} · ${esc(supWhen(m.at))}</div>`
    : `<div class="sup-msg ${m.fromStaff ? 'me' : 'them'} ${m.internal ? 'note' : ''}"><div class="sup-by">${m.internal ? 'Internal note · ' : ''}${esc(m.by)} · ${esc(supWhen(m.at))}</div>
      ${m.body ? `<div class="sup-body">${esc(m.body)}</div>` : ''}${m.photoUrl ? `<a href="${esc(m.photoUrl)}" target="_blank" rel="noopener"><img class="sup-img" src="${esc(m.photoUrl)}" alt="Screenshot"></a>` : ''}</div>`).join('');
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker"><a href="#/support">← Support requests</a></div><h1>${esc(r.subject)}</h1>
      <div class="cc-sub">${esc(r.ref)} · ${esc(r.topicName)} · opened ${esc(supWhen(r.createdAt))}</div></div>
    <div class="sup-grid">
      <div>
        <section class="glass panel cc-card"><div class="sup-thread">${msgs}</div></section>
        <form class="glass panel cc-card sup-form" id="supr">
          <div class="sup-mode" role="tablist"><button type="button" class="chip on" data-mode="reply">Reply to customer</button><button type="button" class="chip" data-mode="note">Internal note</button></div>
          <textarea name="message" rows="5" maxlength="5000" placeholder="Write your reply. It goes to them in SportsVIA and by email."></textarea>
          <div id="supout"></div>
          <div class="row-btns"><button class="btn" id="sendbtn">Send reply</button><button type="button" class="btn ghost" id="sendres">Send and resolve</button></div>
        </form>
      </div>
      <aside class="sup-side">
        <section class="glass panel cc-card"><h3 class="td-h">Status</h3>
          <select id="supst">${Object.entries({ open: 'Open', in_progress: 'In progress', waiting: 'Waiting on customer', resolved: 'Resolved' }).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <h3 class="td-h" style="margin-top:14px">Assigned to</h3>
          <select id="supas"><option value="">No one</option>${r.team.map((t) => `<option value="${esc(t.id)}" ${t.id === r.assignedTo ? 'selected' : ''}>${esc(t.name)}${t.me ? ' (you)' : ''}</option>`).join('')}</select>
          <label class="toggle" style="margin-top:14px"><input type="checkbox" id="suppr" ${r.priority === 'high' ? 'checked' : ''}> High priority</label></section>
        <section class="glass panel cc-card"><h3 class="td-h">From</h3><b>${esc(r.person.name)}</b>
          <div class="small muted">${esc(r.person.email || '')}${r.person.phone ? ` · ${esc(r.person.phone)}` : ''}</div>
          <div class="small" style="margin-top:6px"><a href="#/person?id=${esc(r.person.id)}">Open their record</a>${r.orgId ? ` · <a href="#/org?id=${esc(r.orgId)}">${esc(r.orgName)}</a>` : ' · Their passport'}</div>
          ${r.others.length ? `<h3 class="td-h" style="margin-top:14px">Their other requests</h3><ul class="sup-others">${r.others.map((o) => `<li><a href="#/support?id=${esc(o.id)}">${esc(o.ref)}</a> ${esc(o.subject)} <span class="small muted">${esc(o.statusWord)}</span></li>`).join('')}</ul>` : ''}</section>
      </aside>
    </div>`;
  const f = document.getElementById('supr');
  let mode = 'reply';
  for (const b of f.querySelectorAll('[data-mode]')) b.onclick = () => {
    mode = b.dataset.mode; for (const x of f.querySelectorAll('[data-mode]')) x.classList.toggle('on', x === b);
    f.message.placeholder = mode === 'note' ? 'Only the SportsVIA team sees notes.' : 'Write your reply. It goes to them in SportsVIA and by email.';
    document.getElementById('sendbtn').textContent = mode === 'note' ? 'Add note' : 'Send reply';
    document.getElementById('sendres').hidden = mode === 'note';
  };
  const send = async (resolve) => {
    const btns = f.querySelectorAll('button.btn'); btns.forEach((b) => { b.disabled = true; });
    try { await api(`/admin/support/${encodeURIComponent(r.id)}/messages`, { method: 'POST', body: JSON.stringify({ message: f.message.value, internal: mode === 'note', resolve }) });
      flash(mode === 'note' ? 'Note added' : resolve ? 'Sent and resolved' : 'Reply sent'); render(); }
    catch (e) { document.getElementById('supout').innerHTML = `<div class="error">${esc(e.message)}</div>`; btns.forEach((b) => { b.disabled = false; }); }
  };
  f.onsubmit = (e) => { e.preventDefault(); send(false); };
  document.getElementById('sendres').onclick = () => send(true);
  const upd = async (body) => { try { await api(`/admin/support/${encodeURIComponent(r.id)}/update`, { method: 'POST', body: JSON.stringify(body) }); flash('Updated'); render(); } catch (e) { flash(e.message, 'bad'); } };
  document.getElementById('supst').onchange = (e) => upd({ status: e.target.value });
  document.getElementById('supas').onchange = (e) => upd({ assignTo: e.target.value });
  document.getElementById('suppr').onchange = (e) => upd({ priority: e.target.checked ? 'high' : 'normal' });
}

// ------------------------------------------------------------ Website enquiries
async function drawEnquiries() {
  const list = await api('/admin/enquiries');
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">From the contact form on the website</div><h1>Website enquiries</h1></div>
    ${list.length ? list.map((e) => `<section class="glass panel cc-card enq ${e.handledAt ? 'done' : ''}">
      <div class="enq-top"><div class="grow"><b>${esc(e.name)}</b>${e.organisation ? ` · ${esc(e.organisation)}` : ''}${e.people ? ` <span class="cc-times">${esc(e.people)} people</span>` : ''}
        <span class="cc-sub"><a href="mailto:${esc(e.email)}">${esc(e.email)}</a> · ${ago(e.createdAt) === '0 min' ? 'just now' : esc(ago(e.createdAt)) + ' ago'}</span></div>
        <button class="btn sm ${e.handledAt ? 'ghost' : ''}" data-enq="${esc(e.id)}" data-h="${e.handledAt ? '' : '1'}">${e.handledAt ? 'Mark as not answered' : 'Mark answered'}</button></div>
      ${e.message ? `<p class="enq-msg">${esc(e.message)}</p>` : ''}</section>`).join('')
      : `<section class="glass panel cc-card"><div class="cc-calm"><span class="cc-ok">${svg('ok', 22, 3)}</span><div><b>No enquiries yet</b><div class="small muted">Messages sent from the website’s contact form will appear here.</div></div></div></section>`}`;
  main().querySelectorAll('[data-enq]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { await api(`/admin/enquiries/${b.dataset.enq}`, { method: 'POST', body: JSON.stringify({ handled: !!b.dataset.h }) }); render(); }
    catch (err) { b.disabled = false; flash(err.message, 'bad'); }
  });
}

// ------------------------------------------------------------ Reports
let repDays = 30;
async function drawReports() {
  const r = await api('/admin/reports?days=' + repDays);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
  const stat = (n, label, sub = '') => `<div class="glass tile"><div class="n">${esc(String(n))}</div><div class="l">${esc(label)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}</div>`;
  const st = r.orgs.byStatus, word = { pilot: 'Pilot', trial: 'On trial', active: 'Paying', leaving: 'Leaving', closed: 'Closed' };
  const bars = (vals, label) => { const max = Math.max(1, ...vals); return `<div class="cc-bars" role="img" aria-label="${esc(label)}">${vals.map((v, i) => `<div class="cc-bar"><span class="cc-bv">${v || ''}</span><i style="height:${Math.round((v / max) * 100)}%"></i>
    <span class="cc-bl">${new Date(r.months[i] + '-01T00:00:00Z').toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' })}</span></div>`).join('')}</div>`; };
  const q = `?days=${repDays}`;
  main().innerHTML += `<div class="page-head"><h1>Reports</h1><div class="head-btns">
      <select id="repdays" aria-label="Period">${[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months']].map(([v, l]) => `<option value="${v}" ${repDays === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <a class="btn ghost" href="/api/admin/reports/organisations.csv${q}" download>Organisations (CSV)</a><a class="btn ghost" href="/api/admin/reports/checking.csv${q}" download>Checking (CSV)</a></div></div>
    <p class="muted small" style="margin:-6px 0 14px">Real organisations only (the demo is left out). “New” means in the period you choose.</p>
    <h2 class="sect">Growth</h2>
    <div class="tiles">
      ${stat(r.orgs.total, 'organisations', `${r.orgs.new} new · ${Object.entries(st).map(([k, v]) => `${v} ${(word[k] || k).toLowerCase()}`).join(' · ')}`)}
      ${stat(r.people, 'people with a passport', `${r.newPeople} new`)}
      ${stat(r.linked, 'linked to an organisation')}
      ${stat(pct(r.accepted, r.invited), 'invitations accepted', `${r.accepted} of ${r.invited} sent`)}
      ${stat(r.leftOrgs, 'left or removed')}
    </div>
    <h2 class="sect">Checking by SportsVIA</h2>
    <div class="tiles">
      ${stat(r.checking.checked, 'qualifications checked', `${r.checking.accepted} accepted · ${r.checking.rejected} not accepted`)}
      ${stat(hrs(r.checking.medianHours), 'typical time to check')}
      ${stat(pct(r.checking.within24, r.checking.checked), 'checked within 24 hours')}
      ${stat(pct(r.checking.rejected, r.checking.checked), 'not accepted')}
    </div>
    <div class="cc-two">
      <section class="glass panel"><h2>New people each month</h2>${bars(r.monthsPeople, 'New people each month, last 12 months')}</section>
      <section class="glass panel"><h2>Qualifications checked each month</h2>${bars(r.monthsChecked, 'Qualifications checked each month, last 12 months')}</section>
    </div>
    <section class="glass panel" style="margin-top:16px"><h2>Most added qualifications</h2>
      ${r.byType.length ? `<table class="otable"><thead><tr><th>Qualification</th><th>Added</th><th>Not accepted</th></tr></thead><tbody>
        ${r.byType.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.submitted}</td><td>${t.rejected ? `${t.rejected} (${pct(t.rejected, t.submitted)})` : '—'}</td></tr>`).join('')}</tbody></table>` : '<p class="small muted">Nothing added in this period.</p>'}</section>
    <h2 class="sect">Workplace compliance use</h2>
    <div class="tiles">
      ${stat(r.inspections, 'equipment checks done', `${r.problems} found a problem`)}
      ${stat(r.docs, 'documents added')}
      ${stat(r.reads, 'documents confirmed read')}
      ${stat(r.reports, 'compliance reports downloaded')}
    </div>
    <section class="glass panel" style="margin-top:16px"><h2>Organisations</h2>
      <table class="otable"><thead><tr><th>Organisation</th><th>Status</th><th>Linked</th><th class="hide-sm">Waiting</th><th class="hide-sm">Equipment</th><th class="hide-sm">Documents</th><th class="hide-sm">Started</th></tr></thead><tbody>
      ${r.organisations.map((o) => `<tr data-o="${esc(o.id)}" tabindex="0"><td><b>${esc(o.name)}</b>${o.state ? `<div class="meta">${esc(o.state)}</div>` : ''}</td><td>${esc(word[o.status] || o.status)}${o.plan ? `<div class="meta">${esc(o.plan)}</div>` : ''}</td><td>${o.linked}</td>
        <td class="hide-sm">${o.invited}</td><td class="hide-sm">${o.equipment}</td><td class="hide-sm">${o.documents}</td><td class="hide-sm">${esc(new Date(o.createdAt.replace(' ', 'T') + 'Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }))}</td></tr>`).join('')
        || '<tr><td colspan="7" class="muted small">No organisations yet.</td></tr>'}</tbody></table></section>`;
  document.getElementById('repdays').onchange = (e) => { repDays = Number(e.target.value); render(); };
  for (const tr of main().querySelectorAll('tr[data-o]')) { tr.onclick = () => { location.hash = '#/org?id=' + encodeURIComponent(tr.dataset.o); }; tr.onkeydown = (e) => { if (e.key === 'Enter') tr.onclick(); }; }
}

// ------------------------------------------------------------ People lookup
let peopleQ = '';
async function drawPeople() {
  main().innerHTML += `<div class="page-head"><h1>People</h1></div>
    <form class="glass panel searchbar" id="psearch" role="search"><input name="q" value="${esc(peopleQ)}" placeholder="Name, email or SportsVIA ID (e.g. SV-1234-5678)" aria-label="Search people" autocomplete="off"><button class="btn sm">Search</button></form>
    <p class="small muted" id="pcaption" style="margin:10px 4px">${peopleQ ? '' : 'Newest sign-ups first.'}</p>
    <section class="glass panel" style="padding:6px 8px"><table class="otable"><thead><tr><th>Name</th><th class="hide-sm">Organisations</th><th>Qualifications</th></tr></thead><tbody id="presults"><tr><td colspan="3"><div class="spinner"></div></td></tr></tbody></table></section>`;
  const f = document.getElementById('psearch');
  const run = async () => {
    peopleQ = f.q.value.trim();
    const rows = await api('/admin/people?q=' + encodeURIComponent(peopleQ));
    document.getElementById('pcaption').textContent = peopleQ ? `${rows.length}${rows.length === 40 ? '+' : ''} found` : 'Newest sign-ups first.';
    document.getElementById('presults').innerHTML = rows.map((x) => `<tr data-p="${esc(x.id)}" tabindex="0"><td><div class="title">${esc(x.name || x.email)}${x.isAdmin ? ' <span class="tag">SportsVIA</span>' : ''}${x.closed ? ' <span class="tag bad">Closed</span>' : ''}</div><div class="meta">${esc([x.publicId, x.email].join(' · '))}</div></td>
      <td class="hide-sm">${esc(x.orgs) || '<span class="muted">—</span>'}</td><td>${x.records}${x.waiting ? ` <span class="tag warn">${x.waiting} to check</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No one found.</td></tr>';
    for (const tr of document.querySelectorAll('[data-p]')) { const go = () => { location.hash = '#/person?id=' + encodeURIComponent(tr.dataset.p); }; tr.onclick = go; tr.onkeydown = (e) => { if (e.key === 'Enter') go(); }; }
  };
  let tmr;
  f.q.oninput = () => { clearTimeout(tmr); tmr = setTimeout(run, 300); };
  f.onsubmit = (e) => { e.preventDefault(); run(); };
  f.q.focus();
  run();
}

const STATE_WORD = { current: ['ok', 'Current'], expiring: ['warn', 'Expiring soon'], grace: ['warn', 'Renew now'], provisional: ['warn', 'Provisional'], pending: ['info', 'Waiting for SportsVIA'], rejected: ['bad', 'Not accepted'], expired: ['bad', 'Expired'], withdrawn: ['none', 'Withdrawn'], superseded: ['none', 'Replaced'] };
const OVERALL_WORD = { cleared: ['ok', 'Compliant'], cleared_due_soon: ['warn', 'Compliant, due soon'], not_cleared: ['bad', 'Non-compliant'], partly_cleared: ['warn', 'Partly compliant'], no_roles: ['none', 'No role'], starting: ['info', 'Starting soon'] };
async function drawPerson(id) {
  const d = await api('/admin/people/' + encodeURIComponent(id));
  const p = d.person;
  const recs = d.records.filter((r) => r.state !== 'withdrawn');
  main().innerHTML += `<a class="backlink" href="#/people">‹ People</a>
    <section class="glass panel phead"><span class="oavatar big">${esc((p.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span>
      <div class="grow"><h1>${esc(p.name || p.email)}</h1><div class="meta">${esc([p.publicId, `joined ${dmy(p.joined)}`, p.closed ? `closed ${dmy(p.closed)}` : ''].filter(Boolean).join(' · '))}</div>
        <div class="pcontact"><a href="mailto:${esc(p.email)}">${esc(p.email)}</a>${p.phone ? `<a href="tel:${esc(p.phone.replace(/\s/g, ''))}">${esc(p.phone)}</a>` : ''}</div>
        <div class="meta" style="margin-top:6px">${esc([p.emailReminders ? 'Email reminders on' : 'Email reminders off', p.dataNoticeAt ? `agreed to the data notice ${dmy(p.dataNoticeAt)}` : 'hasn’t agreed to the data notice yet', p.isAdmin ? 'SportsVIA staff' : ''].filter(Boolean).join(' · '))}</div></div></section>
    <h2 class="sect">Organisations</h2>
    ${d.organisations.map((o) => { const [tone, word] = OVERALL_WORD[o.overall] || ['none', o.overall]; return `<section class="glass panel rolebox"><div class="rtop"><div class="grow"><div class="title">${esc(o.orgName)}</div><div class="meta">${esc(o.roles.filter((r) => !r.ended).map((r) => r.positionName + (r.place ? ` at ${r.place}` : '')).join(', ') || 'No role yet')}</div></div>${pill(tone, word)}
        <a class="btn ghost sm" href="#/org?id=${encodeURIComponent(o.orgId)}">Organisation</a></div>
      ${o.roles.filter((r) => !r.ended).flatMap((r) => r.blocking).length ? `<ul class="reqs">${[...new Map(o.roles.filter((r) => !r.ended).flatMap((r) => r.blocking).map((q) => [q.label, q])).values()].map((q) => `<li><span class="dot ${q.result === 'pending' ? 'info' : 'bad'}"></span><span class="grow">${esc(q.label)}</span><span class="meta">${esc(q.result === 'pending' ? (q.pendingWith === 'organisation' ? 'waiting for the organisation to approve' : q.pendingWith === 'sportsvia' ? 'waiting for SportsVIA' : q.pendingWith === 'link' ? 'not linked in the Blue Card portal' : 'waiting') : q.result)}</span></li>`).join('')}</ul>` : ''}</section>`; }).join('')
      || '<section class="glass panel"><p class="muted small" style="margin:0">Not linked to any organisation.</p></section>'}
    ${d.invitations.length ? `<p class="small muted" style="margin:6px 4px">Invitations waiting: ${esc(d.invitations.map((i) => i.orgName).join(', '))}</p>` : ''}
    <h2 class="sect">Qualifications</h2>
    <section class="glass panel" style="padding:6px 8px"><table class="otable"><thead><tr><th>Qualification</th><th>Status</th><th class="hide-sm">Dates</th><th>Files</th></tr></thead><tbody>
      ${recs.map((r) => { const [tone, word] = STATE_WORD[r.state] || ['none', r.state]; return `<tr${r.state === 'pending' ? ` data-q="${esc(r.id)}" tabindex="0"` : ''}><td><div class="title">${esc(r.name)}</div><div class="meta">${esc([r.licenceNumber, r.provider].filter(Boolean).join(' · '))}</div>
          ${r.reviewNote ? `<div class="meta">“${esc(r.reviewNote.replace(/^Staff note: /, ''))}”</div>` : ''}</td>
        <td>${pill(tone, word)}<div class="meta">${r.reviewedAt ? `${r.reviewedBy ? esc(r.reviewedBy) + ', ' : ''}${dmy(r.reviewedAt)}` : r.submittedAt ? `submitted ${dmy(r.submittedAt)}` : ''}</div></td>
        <td class="hide-sm"><div class="meta">${r.issueDate ? 'obtained ' + dmy(r.issueDate) : ''}${r.expires ? `<br>expires ${dmy(r.expires)}` : ''}</div></td>
        <td>${r.documents.map((x) => `<button type="button" class="btn ghost sm" data-doc="${esc(x.id)}" data-ct="${esc(x.content_type)}" data-fn="${esc(x.filename)}">${svg('doc', 14)}</button>`).join(' ') || '<span class="muted">—</span>'}</td></tr>`; }).join('') || '<tr><td colspan="4" class="muted">None yet.</td></tr>'}
    </tbody></table></section>
    ${d.access.length ? `<h2 class="sect">Organisation portal access</h2><section class="glass panel"><ul class="alist">${d.access.map((a) => `<li class="arow"><div class="grow"><div class="title">${esc(a.orgName)}</div><div class="meta">${esc({ owner: 'Owner', admin: 'Admin', approver: 'Approver' }[a.role] || a.role)}${a.unitId ? ' · part of the organisation' : ''}</div></div></li>`).join('')}</ul></section>` : ''}
    <div class="cols" style="margin-top:6px">
      <div><h2 class="sect">Emails</h2><section class="glass panel">${emailHistory(d.emails)}</section></div>
      <div><h2 class="sect">Activity</h2><section class="glass panel">${activityList(d.activity)}</section></div>
    </div>`;
  for (const b of main().querySelectorAll('[data-doc]')) b.onclick = (e) => {
    e.stopPropagation();
    if (!b.dataset.ct.startsWith('image/')) return window.open('/api/documents/' + b.dataset.doc, '_blank', 'noopener');
    openViewer({ src: '/api/documents/' + b.dataset.doc, filename: b.dataset.fn, contentType: b.dataset.ct });
  };
  for (const tr of main().querySelectorAll('[data-q]')) tr.onclick = () => { location.hash = '#/queue?r=' + encodeURIComponent(tr.dataset.q); };
}

// ------------------------------------------------------------ one organisation
// ------------------------------------------------------------ Subscriptions and licence keys (SportsVIA controls these)
const PLAN_NAMES = { basic: 'Basic', plus: 'Plus', pro: 'Pro', enterprise: 'Enterprise' };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Brisbane' }) : '—');
const inputDay = (iso) => (iso ? new Date(new Date(iso).getTime() + 10 * 3600e3 - 864e5).toISOString().slice(0, 10) : '');
function subWords(sub) {
  const a = sub.state;
  if (a.kind === 'suspended') return ['bad', 'Deactivated', `Since ${day(a.since)}${a.reason ? ` · ${a.reason}` : ''}`];
  if (a.kind === 'unmanaged') return ['info', 'Managed by SportsVIA', sub.planName ? `${sub.planName} plan, no end date` : 'No plan set'];
  if (a.kind === 'trial') return ['info', 'Free trial', `Ends ${day(a.trialEndsAt)} · ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} left`];
  if (a.kind === 'active') return ['ok', `${sub.planName || 'Basic'} plan`, [sub.licence ? `Licence ${sub.licence.code}` : sub.cycle === 'invoice' ? 'Invoiced' : sub.cycle ? `Paid ${sub.cycle === 'annual' ? 'yearly' : sub.cycle}` : '', sub.planEndsAt ? `ends ${day(sub.planEndsAt)}` : 'no end date'].filter(Boolean).join(' · ')];
  if (a.kind === 'read_only') return ['warn', a.reason === 'plan_ended' ? 'Plan ended (read-only)' : a.reason === 'leaving' ? 'Leaving (read-only)' : 'Trial ended (read-only)', `Read-only until ${day(a.readOnlyUntil)}`];
  return ['none', 'Closed', ''];
}
function subPanel(d) {
  const sub = d.subscription; if (!sub) return '<p class="muted small">Not available.</p>';
  const [tone, title, line] = subWords(sub);
  return `<div class="sub-now"><span class="cc-num t-${tone === 'ok' ? 'ok' : tone === 'bad' ? 'bad' : 'warn'}">${tone === 'ok' ? '✓' : tone === 'bad' ? '×' : '•'}</span><div class="grow"><b>${esc(title)}</b><div class="small muted">${esc(line)}</div></div></div>
    <div class="row-btns" style="justify-content:flex-start;margin-top:12px">
      <button class="btn sm" id="subset">Change subscription</button><button class="btn ghost sm" id="sublic">Give a licence</button>
      ${sub.suspendedAt ? '<button class="btn ghost sm" id="subre">Reactivate</button>' : '<button class="btn ghost sm danger-text" id="subde">Deactivate</button>'}</div>
    ${sub.keys.length ? `<div class="small muted" style="margin-top:12px">Licence keys for them: ${sub.keys.map((k) => `<b>${esc(k.code)}</b> (${esc(k.planName)}, ${k.months} mo, ${esc(k.status)})`).join(' · ')}</div>` : ''}`;
}
function bindSubPanel(d, id) {
  const sub = d.subscription; if (!sub) return;
  const reload = (msg) => { flash(msg); render(); };
  document.getElementById('subset')?.addEventListener('click', () => {
    const cur = sub.state.kind === 'trial' ? 'trial' : sub.managed ? 'managed' : 'active';
    const dr = sheet(`<h2>Subscription for ${esc(d.org.name)}</h2>
      <form id="subf" class="stack">
        <label class="field">What they’re on<select name="status"><option value="managed" ${cur === 'managed' ? 'selected' : ''}>Managed by SportsVIA (no limits, billed by arrangement)</option>
          <option value="trial" ${cur === 'trial' ? 'selected' : ''}>Free trial</option><option value="active" ${cur === 'active' ? 'selected' : ''}>A plan</option></select></label>
        <label class="field" data-for="managed active">Plan<select name="plan">${Object.entries(PLAN_NAMES).map(([v, l]) => `<option value="${v}" ${(sub.plan || 'basic') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field" data-for="active">How it’s paid<select name="cycle"><option value="invoice" ${sub.cycle === 'invoice' ? 'selected' : ''}>Invoiced by SportsVIA</option><option value="monthly" ${sub.cycle === 'monthly' ? 'selected' : ''}>Monthly</option><option value="annual" ${sub.cycle === 'annual' ? 'selected' : ''}>Yearly</option></select></label>
        <label class="field" data-for="active">Ends on (optional)<input type="date" name="until" value="${inputDay(sub.planEndsAt)}"><small class="muted">Leave empty for no end date. After it ends the portal is read-only for 30 days, then closes.</small></label>
        <label class="field" data-for="trial">Trial ends on<input type="date" name="trial" value="${inputDay(sub.trialEndsAt)}"></label>
        <button class="btn block">Save</button></form>`);
    const f = dr.querySelector('#subf');
    const show = () => dr.querySelectorAll('[data-for]').forEach((x) => { x.hidden = !x.dataset.for.split(' ').includes(f.status.value); });
    f.status.onchange = show; show();
    f.onsubmit = async (e) => { e.preventDefault();
      try { await api(`/admin/organisations/${encodeURIComponent(id)}/subscription`, { method: 'POST', body: JSON.stringify({ status: f.status.value, plan: f.plan.value, cycle: f.cycle.value, until: f.status.value === 'trial' ? f.trial.value : f.until.value }) }); closeSheet(); reload('Subscription saved'); }
      catch (err) { flash(err.message, 'bad'); } };
  });
  document.getElementById('sublic')?.addEventListener('click', () => licenceForm({ orgId: id, orgName: d.org.name }));
  document.getElementById('subde')?.addEventListener('click', () => {
    const dr = sheet(`<h2>Deactivate ${esc(d.org.name)}?</h2><p class="muted">Their portal is locked straight away, with a message to contact SportsVIA. Their owner can still download their data. Staff passports aren’t affected. You can reactivate them any time.</p>
      <label class="field">Reason (optional, shown to them)<input id="dereason" maxlength="300" placeholder="e.g. Invoice overdue"></label><button class="btn block danger" id="dego">Deactivate</button>`);
    dr.querySelector('#dego').onclick = async () => { try { await api(`/admin/organisations/${encodeURIComponent(id)}/deactivate`, { method: 'POST', body: JSON.stringify({ reason: dr.querySelector('#dereason').value }) }); closeSheet(); reload('Deactivated'); } catch (err) { flash(err.message, 'bad'); } };
  });
  document.getElementById('subre')?.addEventListener('click', async () => { try { await api(`/admin/organisations/${encodeURIComponent(id)}/reactivate`, { method: 'POST', body: '{}' }); reload('Reactivated'); } catch (err) { flash(err.message, 'bad'); } });
}
// Make a licence key (optionally for one organisation, and optionally switch it on for them now)
async function licenceForm({ orgId = null, orgName = null } = {}) {
  const orgs = orgId ? [] : await api('/admin/organisations').catch(() => []);
  const dr = sheet(`<h2>New licence key</h2><p class="small muted" style="margin-top:-4px">For a plan billed outside online payments: an enterprise invoice, a promotion or a pilot.</p>
    <form id="licf" class="stack">
      <label class="field">Plan<select name="plan">${Object.entries(PLAN_NAMES).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      <label class="field">Length<select name="months">${[1, 3, 6, 12, 24, 36].map((m) => `<option value="${m}" ${m === 6 ? 'selected' : ''}>${m} month${m === 1 ? '' : 's'}</option>`).join('')}</select></label>
      <label class="field">Member limit (optional)<input type="number" name="max" min="1" placeholder="No limit"></label>
      <label class="field">Note (optional)<input name="note" maxlength="200" placeholder="e.g. Invoice SV-0042, Swim QLD promotion"></label>
      ${orgId ? `<div class="field"><span>For</span><b>${esc(orgName)}</b></div>` : `<label class="field">For an organisation (optional)<select name="org"><option value="">Any organisation (they enter it)</option>${orgs.filter((o) => !o.isDemo).map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></label>`}
      <label class="check-line" id="actwrap" ${orgId ? '' : 'hidden'}><input type="checkbox" name="activate" ${orgId ? 'checked' : ''}> Switch it on for them now</label>
      <button class="btn block">Create licence key</button><div id="licout"></div></form>`);
  const f = dr.querySelector('#licf');
  if (f.org) f.org.onchange = () => { dr.querySelector('#actwrap').hidden = !f.org.value; };
  f.onsubmit = async (e) => { e.preventDefault();
    try {
      const k = await api('/admin/licences', { method: 'POST', body: JSON.stringify({ plan: f.plan.value, months: Number(f.months.value), maxMembers: f.max.value || null, note: f.note.value, orgId: orgId || f.org?.value || null, activate: f.activate.checked && !!(orgId || f.org?.value) }) });
      dr.querySelector('#licout').innerHTML = `<div class="lic-made"><div class="small muted">Licence key</div><div class="lic-code">${esc(k.code)}</div><div class="small muted">${esc(k.planName)} · ${k.months} months${k.activatedAt ? ` · <b>switched on</b>, ends ${day(k.endsAt)}` : ' · not used yet. The organisation’s owner enters it under Subscription → Have a licence key?'}</div>
        <button type="button" class="btn ghost sm" id="liccopy" style="margin-top:8px">Copy key</button></div>`;
      dr.querySelector('#liccopy').onclick = () => navigator.clipboard.writeText(k.code).then(() => flash('Copied'));
      f.querySelector('button.btn.block').hidden = true;
      if (location.hash.startsWith('#/licences') || orgId) render();
    } catch (err) { flash(err.message, 'bad'); } };
}
async function drawLicences() {
  const keys = await api('/admin/licences');
  const tone = { active: 'ok', unused: 'info', ended: 'none', revoked: 'bad' };
  main().innerHTML += `<div class="cc-head"><div class="cc-kicker">Plans billed outside online payments</div><h1>Licence keys</h1></div>
    <div class="row-btns" style="justify-content:flex-start;margin-bottom:14px"><button class="btn" id="newlic">${svg('plus', 16, 2.6)} New licence key</button></div>
    ${keys.length ? `<section class="glass panel" style="padding:6px 8px"><table class="otable"><thead><tr><th>Key</th><th>Plan</th><th>Organisation</th><th class="hide-sm">Ends</th><th></th></tr></thead><tbody>
      ${keys.map((k) => `<tr><td><b class="lic-mono">${esc(k.code)}</b>${k.note ? `<div class="meta">${esc(k.note)}</div>` : ''}</td><td>${esc(k.planName)}<div class="meta">${k.months} months${k.maxMembers ? ` · up to ${k.maxMembers}` : ''}</div></td>
        <td>${k.orgName ? `<a href="#/org?id=${encodeURIComponent(k.orgId)}">${esc(k.orgName)}</a>` : '<span class="muted">Not used yet</span>'}<div class="meta"><span class="dotlabel t-${tone[k.status]}">${esc(k.status)}</span></div></td>
        <td class="hide-sm">${k.endsAt ? day(k.endsAt) : '—'}</td><td>${k.status === 'revoked' ? '' : `<button class="link" data-copy="${esc(k.code)}">Copy</button> · <button class="link danger-text" data-revoke="${esc(k.id)}" data-code="${esc(k.code)}">Cancel</button>`}</td></tr>`).join('')}</tbody></table></section>`
      : `<section class="glass panel cc-card"><div class="cc-calm"><span class="cc-ok">${svg('ok', 22, 3)}</span><div><b>No licence keys yet</b><div class="small muted">Make one for an enterprise customer you invoice, a promotion or a pilot.</div></div></div></section>`}`;
  document.getElementById('newlic').onclick = () => licenceForm();
  main().querySelectorAll('[data-copy]').forEach((b) => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => flash('Copied')));
  main().querySelectorAll('[data-revoke]').forEach((b) => b.onclick = async () => {
    if (!(await confirmBox(`Cancel licence ${b.dataset.code}?`, 'If it’s in use, that organisation’s plan ends now and their portal is read-only for 30 days.', 'Cancel licence', true))) return;
    try { await api(`/admin/licences/${b.dataset.revoke}/revoke`, { method: 'POST', body: '{}' }); flash('Cancelled'); render(); } catch (err) { flash(err.message, 'bad'); }
  });
}
// What they told us when their trial started (or changed since on their Organisation page)
function aboutOrg(x) {
  if (!x || !(x.industry || x.contactEmail || x.contactPhone)) return '';
  const row = (k, v) => v ? `<div><div class="meta">${k}</div><div>${v}</div></div>` : '';
  return `<h2 class="sect">About them</h2><section class="glass panel about-org">
    ${row('Industry', esc(x.industry || ''))}${row('Staff and volunteers', esc(x.teamSize || ''))}
    ${row('Contact email', x.contactEmail ? `<a href="mailto:${esc(x.contactEmail)}">${esc(x.contactEmail)}</a>` : '')}
    ${row('Contact number', x.contactPhone ? `<a href="tel:${esc(x.contactPhone.replace(/[^0-9+]/g, ''))}">${esc(x.contactPhone)}</a>` : '')}
    ${row('Heard about us from', esc(x.heardFrom || ''))}</section>`;
}
async function drawOrg(id) {
  const d = await api('/admin/organisations/' + encodeURIComponent(id));
  const o = d.org, s = d.setup, c = d.compliance;
  const pct = c.withRoles ? Math.round((c.compliant / c.withRoles) * 100) : null;
  const steps = [['Address', s.address], ['Places', s.places > 0], ['Roles', s.roles > 0], ['Owner', s.owner], ['People invited', s.members + s.invited > 0], ['People linked', s.members > 0]];
  main().innerHTML += `<a class="backlink" href="#/orgs">‹ Organisations</a>
    <section class="glass panel phead">${o.logoUrl ? `<img src="${esc(o.logoUrl)}" alt="" class="org-logo-big">` : `<span class="oavatar big">${esc(o.name.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span>`}
      <div class="grow"><h1>${esc(o.name)}</h1><div class="meta">${esc([o.isDemo ? 'Demo' : '', `created ${dmy(o.createdAt)}`, o.address?.state ? [o.address.suburb, o.address.state].filter(Boolean).join(' ') : 'no address yet'].filter(Boolean).join(' · '))}</div>${d.referredBy ? `<div class="meta"><b>Shared by ${esc(d.referredBy.name)}</b> (${esc(d.referredBy.publicId)}), a passport holder</div>` : ''}</div>
      <a class="btn" href="/org/?org=${encodeURIComponent(o.id)}#/overview">Open their portal</a></section>
    <p class="small muted" style="margin:8px 4px 0">“Open their portal” shows exactly what their owners see, read-only. Opening it is recorded.</p>
    <div class="tiles" style="margin-top:14px">
      <div class="glass tile ${pct === null ? 'none' : pct === 100 ? 'ok' : 'bad'}"><div class="n">${pct === null ? '—' : pct + '%'}</div><div class="l">compliant</div><div class="s">${c.compliant} of ${c.withRoles} people with roles</div></div>
      <div class="glass tile"><div class="n">${s.members}</div><div class="l">people linked</div><div class="s">${s.invited} invited, not accepted</div></div>
      <div class="glass tile ${d.waitingOnOrg ? 'warn' : 'ok'}"><div class="n">${d.waitingOnOrg}</div><div class="l">waiting for them to approve</div></div>
      <div class="glass tile"><div class="n">${s.roles}</div><div class="l">roles</div><div class="s">${s.places} places</div></div>
    </div>
    ${aboutOrg(o.details)}
    <h2 class="sect">Setup</h2>
    <section class="glass panel"><div class="steps">${steps.map(([l, done]) => `<span class="stepchip ${done ? 'done' : ''}">${done ? svg('ok', 13, 3) : ''}${esc(l)}</span>`).join('')}</div></section>
    <div class="cc-pair org-pair"><div><h2 class="sect">Subscription</h2><section class="glass panel" id="subbox">${subPanel(d)}
      <div class="row-btns" style="justify-content:flex-start;margin-top:10px"><a class="btn ghost sm" href="#/invoices?org=${encodeURIComponent(id)}&new=1">${svg('receipt', 14, 2.2)} New invoice</a><a class="btn ghost sm" href="#/activity" id="orgact">${svg('list', 14, 2.2)} Their activity</a></div></section></div>
      <div><h2 class="sect">Notes and tasks</h2><section class="glass panel" id="notesbox"><p class="small muted">Loading…</p></section></div></div>
    <h2 class="sect">Their team (portal access)</h2>
    <section class="glass panel"><ul class="alist">${d.team.map((t) => `<li class="arow"><div class="grow"><a class="title" href="#/person?id=${encodeURIComponent(t.personId)}">${esc(t.name)}</a><div class="meta">${esc([{ owner: 'Owner', admin: 'Admin', approver: 'Approver' }[t.role] || t.role, t.place, t.email].filter(Boolean).join(' · '))}</div></div></li>`).join('') || '<li class="muted small">No one yet. Give someone access on the Organisations page.</li>'}</ul></section>
    <h2 class="sect">People</h2>
    <section class="glass panel" style="padding:6px 8px"><table class="otable"><thead><tr><th>Name</th><th>Status</th><th class="hide-sm">What’s missing</th></tr></thead><tbody>
      ${d.people.map((x) => { const [tone, word] = OVERALL_WORD[x.overall] || ['none', x.overall]; return `<tr data-p="${esc(x.id)}" tabindex="0"><td><div class="title">${esc(x.name)}</div><div class="meta">${esc(x.roles.join(', ') || 'No role yet')}</div></td><td>${pill(tone, word)}</td>
        <td class="hide-sm"><div class="meta">${esc([...x.blocking.filter((q) => !x.toApprove.includes(q)), ...x.toApprove.map((q) => q + ' (waiting for them to approve)')].join(' · ') || '—')}</div></td></tr>`; }).join('') || '<tr><td colspan="3" class="muted">No one linked yet.</td></tr>'}
    </tbody></table></section>
    ${d.invited.length ? `<p class="small muted" style="margin:8px 4px">Invited, not accepted: ${esc(d.invited.map((x) => `${x.name || x.email} (${dmy(x.invitedAt)})`).join(', '))}</p>` : ''}
    <h2 class="sect">Activity</h2><section class="glass panel">${activityList(d.activity)}</section>`;
  bindSubPanel(d, id);
  notesPanel(id);
  document.getElementById('orgact').onclick = (e) => { e.preventDefault(); actQ = d.org.name; location.hash = '#/activity'; };
  for (const tr of main().querySelectorAll('[data-p]')) { const go = () => { location.hash = '#/person?id=' + encodeURIComponent(tr.dataset.p); }; tr.onclick = go; tr.onkeydown = (e) => { if (e.key === 'Enter') go(); }; }
}


// ------------------------------------------------------------ the qualification list (what people can add, and what each asks for)
const Q_STATES = [['QLD', 'Queensland'], ['NSW', 'New South Wales'], ['VIC', 'Victoria'], ['SA', 'South Australia'], ['WA', 'Western Australia'], ['TAS', 'Tasmania'], ['ACT', 'Australian Capital Territory'], ['NT', 'Northern Territory']];
const Q_EXPIRY = (e) => ({ none: 'Doesn’t expire', years_from_issue: `${e.years} year${e.years === 1 ? '' : 's'} from issue`, annual_update: 'Annual update', calendar_annual: 'New edition each year',
  membership_annual: 'While membership is current', while_parent_current: 'While the main licence is current', org_managed_annual: 'Renewed each year' }[e.type] || e.type);
const MODE_WORD = { required: 'Required', optional: 'Optional', hidden: 'Not asked' };
let qList = null, qQ = '', qRetired = false;
async function drawQuals() {
  qList = await api('/admin/qual-types');
  const cats = [...new Set(qList.map((t) => t.category))].sort();
  main().innerHTML += `<div class="page-head"><div><h1>Qualifications</h1><div class="muted small">What people can add to their passport, how each expires, and which details each asks for.</div></div>
      <a class="btn" href="#/qual?id=new">${svg('plus', 16, 2.6)} Add a qualification</a></div>
    <div class="tools" style="margin-top:0"><input type="search" id="qq" placeholder="Search ${qList.length} qualifications" value="${esc(qQ)}">
      <label class="small" style="display:flex;gap:8px;align-items:center;white-space:nowrap"><input type="checkbox" id="qret" ${qRetired ? 'checked' : ''}> Show retired</label></div>
    <div id="qcats"></div>`;
  const list = () => {
    const v = qQ.trim().toLowerCase();
    const show = (t) => (qRetired || t.active) && (!v || `${t.name} ${t.unitCode || ''} ${t.category}`.toLowerCase().includes(v));
    document.getElementById('qcats').innerHTML = cats.map((c) => {
      const rows = qList.filter((t) => t.category === c && show(t));
      return rows.length ? `<section class="glass panel" style="margin-bottom:14px"><h2>${esc(c)} <span class="muted small">${rows.length}</span></h2><ul class="olist">${rows.map((t) => `
        <li><a class="orow" href="#/qual?id=${encodeURIComponent(t.id)}"><div class="grow"><div class="title">${esc(t.name)}${t.active ? '' : ' <span class="tag">Retired</span>'}${t.customFields ? ' <span class="tag">Custom fields</span>' : ''}</div>
          <div class="meta">${esc([t.unitCode, Q_EXPIRY(t.expiry), t.wwccState ? `WWCC · ${t.wwccState}` : null, `asks ${FIELDS.filter(([k]) => t.fields[k] !== 'hidden').map(([k, l]) => (t.fields[k] === 'required' ? l : l + ' (optional)')).join(', ').toLowerCase() || 'no details'}`,
            t.usedBy.length ? `${t.usedBy.length} role${t.usedBy.length === 1 ? '' : 's'}` : 'no roles', t.records ? `${t.records} uploaded` : null].filter(Boolean).join(' · '))}</div></div><span class="org-status-go">›</span></a></li>`).join('')}</ul></section>` : '';
    }).join('') || '<section class="glass panel"><p class="muted small">No qualifications match.</p></section>';
  };
  list();
  document.getElementById('qq').oninput = (e) => { qQ = e.target.value; list(); };
  document.getElementById('qret').onchange = (e) => { qRetired = e.target.checked; list(); };
}

async function drawQual(id, reqId) {
  if (!qList) qList = await api('/admin/qual-types');
  const t = id && id !== 'new' ? qList.find((x) => x.id === id) : null;
  if (id && id !== 'new' && !t) { location.hash = '#/quals'; return; }
  const req = reqId ? (data.requests || []).find((q) => q.id === reqId) : null;
  const cats = [...new Set(qList.map((x) => x.category))].sort();
  const families = [...new Map(qList.filter((x) => x.family).map((x) => [x.family, x.familyLabel || x.family])).entries()];
  const simple = !t || ['none', 'years_from_issue', 'annual_update'].includes(t.expiry.type);
  const etype = t ? (simple ? t.expiry.type : 'keep') : 'years_from_issue';
  let fields = { ...(t ? t.fields : defaultFields({ expiryType: 'years_from_issue' })) };
  const L = (text, hint) => `<span class="ql">${text}${hint ? ` <small>${hint}</small>` : ''}</span>`;
  // An existing qualification opens locked: readable, but editing needs a confirmation
  let locked = !!t;
  main().innerHTML += `<div class="page-head"><div><a class="small muted" href="${req ? '#/requests' : '#/quals'}">‹ ${req ? 'Qualification requests' : 'Qualifications'}</a><h1>${t ? esc(t.name) : 'Add a qualification'}</h1>
      ${t ? `<div class="qmeta">${t.wwccState ? `<span class="tag">WWCC · ${esc(t.wwccState)}</span>` : ''}${t.active ? '' : '<span class="tag">Retired</span>'}<span>${t.usedBy.length} role${t.usedBy.length === 1 ? '' : 's'}</span><span>${t.records} uploaded</span></div>
        ${t.usedBy.length ? `<details class="qused"><summary>Which roles need it</summary><ul>${t.usedBy.map((u) => `<li>${esc(u)}</li>`).join('')}</ul></details>` : ''}` : ''}</div></div>
    ${t ? `<div class="glass qlock" id="qlock"><span class="qlock-ic">${svg('lock', 18, 2.4)}</span><div class="grow"><b>Locked</b><div class="small muted">Qualifications rarely change, so editing needs a confirmation. Changes apply straight away to everyone.</div></div>
      <button type="button" class="btn" id="qunlock">Edit</button></div>` : ''}
    ${req ? `<section class="glass panel" style="margin-bottom:14px"><div class="meta">Request from ${esc(req.org_name)}</div><div class="title">${esc(req.name)}</div>${req.details ? `<div class="small muted">${esc(req.details)}</div>` : ''}
      <p class="small muted" style="margin:6px 0 0">Saving adds it to the list, marks the request as added and tells ${esc(req.requested_by_name || 'them')}.</p></section>` : ''}
    <form id="qf" class="qedit">
      <section class="glass panel"><h2>About it</h2>
        <label class="field">${L('Name')}<input name="name" required maxlength="120" value="${esc(t?.name || req?.name || '')}"></label>
        <div class="two"><label class="field">${L('Category')}<input name="category" list="qcatl" required maxlength="40" value="${esc(t?.category || '')}"></label>
          <label class="field">${L('Unit code', 'optional')}<input name="unitCode" maxlength="40" value="${esc(t?.unitCode || '')}"></label></div>
        <datalist id="qcatl">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
        <div class="two"><label class="field">${L('How it expires')}<select name="expiryType">
          ${!simple ? `<option value="keep" selected>Keep current rule: ${esc(Q_EXPIRY(t.expiry))}</option>` : ''}
          <option value="years_from_issue" ${etype === 'years_from_issue' ? 'selected' : ''}>A number of years after it’s issued</option>
          <option value="annual_update" ${etype === 'annual_update' ? 'selected' : ''}>Needs an update every year</option>
          <option value="none" ${etype === 'none' ? 'selected' : ''}>Doesn’t expire</option></select></label>
          <label class="field" id="qyrs">${L('Years')}<input name="expiryYears" type="number" min="1" max="10" value="${esc(t?.expiry.years || 1)}"></label></div>
        <label class="field">${L('What people need to upload')}<textarea name="evidence" rows="3" required maxlength="500">${esc(t?.evidence || '')}</textarea></label>
        <div class="two"><label class="field">${L('Documents needed')}<select name="evidenceDocuments">${[1, 2, 3].map((n) => `<option ${(t?.evidenceDocuments || 1) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field">${L('Working with Children Check?')}<select name="wwccState"><option value="">No</option>${Q_STATES.map(([c, n]) => `<option value="${c}" ${t?.wwccState === c ? 'selected' : ''}>Yes: ${esc(n)}</option>`).join('')}</select></label></div>
        <div class="field">${L('Valid in', 'none ticked = national')}<div class="qstates">${Q_STATES.map(([c]) => `<label class="qst"><input type="checkbox" name="st" value="${c}" ${(t?.states || []).includes(c) ? 'checked' : ''}><span>${c}</span></label>`).join('')}</div></div>
        <div class="two"><label class="field">${L('State version of', 'roles ask for the group; the place picks the state')}<select name="family"><option value="">Not a state version</option>
          ${families.map(([f, l]) => `<option value="${esc(f)}" ${t?.family === f ? 'selected' : ''}>${esc(l)}</option>`).join('')}<option value="__new">A new group…</option></select></label>
          <label class="field" id="qfamnew" hidden>${L('Group name')}<input name="familyLabel" maxlength="80" placeholder="e.g. Working with Children Check (paid)"></label></div>
        <label class="field">${L('Approved providers', 'optional · one per line · people choose from these')}<textarea name="approvedProviders" rows="3">${esc((t?.approvedProviders || []).join('\n'))}</textarea></label>
        <label class="qcheck"><input type="checkbox" name="allowsProvisional" ${t?.allowsProvisional ? 'checked' : ''}> Can be accepted provisionally (e.g. an approval email before the card arrives)</label>
        <label class="field">${L('Note for reviewers', 'optional')}<input name="note" maxlength="300" value="${esc(t?.note || req?.details || '')}"></label>
      </section>
      <section class="glass panel" style="margin-top:14px"><div class="todo-head"><h2>Details people fill in</h2><button type="button" class="btn ghost sm qedit-only" id="qreset">Use the defaults</button></div>
        <p class="small muted" style="margin:-4px 0 10px">Choose what the passport asks when someone adds this. A photo or file is always required.</p>
        <div id="qfields"></div><div id="qfprob" class="small bad-text" role="alert"></div></section>
      <div class="row-btns qsave" style="justify-content:flex-start;margin-top:14px"><button class="btn">${t ? 'Save changes' : req ? 'Add to the list and tell them' : 'Add to the list'}</button>
        ${t ? `<button type="button" class="btn ghost" id="qretire">${t.active ? 'Retire' : 'Bring back'}</button>` : ''}</div>
      <div id="qout"></div>
    </form>`;
  const f = document.getElementById('qf');
  const expiryNow = () => (f.expiryType.value === 'keep' ? t.expiry.type : f.expiryType.value);
  const defaults = () => defaultFields({ wwccState: f.wwccState.value || null, expiryType: expiryNow(), approvedProviders: f.approvedProviders.value.split('\n').map((x) => x.trim()).filter(Boolean) });
  const drawFields = () => {
    const d = defaults();
    document.getElementById('qfields').innerHTML = FIELDS.map(([k, label]) => `<div class="qfrow"><div class="grow"><div class="title">${esc(label)}</div>${fields[k] === d[k] ? '<div class="meta">Default</div>' : `<div class="meta">Default: ${MODE_WORD[d[k]].toLowerCase()}</div>`}</div>
      <div class="seg-mini" role="group" aria-label="${esc(label)}">${['required', 'optional', 'hidden'].map((mo) => `<button type="button" data-f="${k}" data-m="${mo}" class="${fields[k] === mo ? 'on' : ''}">${MODE_WORD[mo]}</button>`).join('')}</div></div>`).join('');
    for (const b of document.querySelectorAll('[data-f]')) { b.disabled = locked; b.onclick = () => { fields[b.dataset.f] = b.dataset.m; drawFields(); }; }
    document.getElementById('qfprob').textContent = fieldsProblem(fields, expiryNow()) || '';
  };
  const yrs = () => { document.getElementById('qyrs').hidden = f.expiryType.value !== 'years_from_issue'; };
  // Changing what it is (expiry, WWCC, providers) moves any detail still on its default
  let lastDefaults = defaults();
  const moved = () => { const now = defaults(); for (const [k] of FIELDS) if (fields[k] === lastDefaults[k]) fields[k] = now[k]; lastDefaults = now; yrs(); drawFields(); };
  f.expiryType.onchange = moved; f.approvedProviders.oninput = moved;
  f.wwccState.onchange = () => { const v = f.wwccState.value; if (v) for (const c of f.querySelectorAll('[name=st]')) c.checked = c.value === v; moved(); };
  f.family.onchange = () => { document.getElementById('qfamnew').hidden = f.family.value !== '__new'; };
  document.getElementById('qreset').onclick = () => { fields = { ...defaults() }; drawFields(); };
  yrs(); drawFields();
  // Locked: every control is read-only until they confirm
  const setLocked = (on) => {
    locked = on;
    f.classList.toggle('locked', on);
    for (const el of f.querySelectorAll('input, select, textarea, button')) el.disabled = on;
    document.getElementById('qlock')?.classList.toggle('open', !on);
  };
  document.getElementById('qunlock')?.addEventListener('click', async () => {
    const ok = await confirmBox(`Edit ${t.name}?`, `${t.usedBy.length ? `${t.usedBy.length} role${t.usedBy.length === 1 ? ' needs' : 's need'} it` : 'No roles use it yet'}${t.records ? ` and ${t.records} ${t.records === 1 ? 'person has' : 'people have'} uploaded it` : ''}. Saved changes apply straight away to everyone.`, 'Edit');
    if (!ok) return;
    setLocked(false);
    const l = document.getElementById('qlock'); l.querySelector('b').textContent = 'Editing'; l.querySelector('.small').textContent = 'Save your changes, or go back to leave it as it was.';
    l.querySelector('#qunlock').remove();
    f.name.focus();
  });
  if (locked) setLocked(true);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, category: f.category.value, unitCode: f.unitCode.value, expiryType: f.expiryType.value, expiryYears: Number(f.expiryYears.value),
      evidence: f.evidence.value, evidenceDocuments: Number(f.evidenceDocuments.value), wwccState: f.wwccState.value || null,
      approvedProviders: f.approvedProviders.value.split('\n').map((x) => x.trim()).filter(Boolean), allowsProvisional: f.allowsProvisional.checked, note: f.note.value, requestId: req?.id,
      states: [...f.querySelectorAll('[name=st]:checked')].map((x) => x.value),
      family: f.family.value === '__new' ? f.familyLabel.value : f.family.value || null,
      familyLabel: f.family.value === '__new' ? f.familyLabel.value : families.find(([x]) => x === f.family.value)?.[1] || null, fields };
    try {
      await api(t ? `/admin/qual-types/${encodeURIComponent(t.id)}` : '/admin/qual-types', { method: t ? 'PUT' : 'POST', body: JSON.stringify(body) });
      qList = null; flash(t ? 'Saved' : req ? 'Added, and the organisation has been told' : 'Added to the list'); location.hash = req ? '#/requests' : '#/quals';
    } catch (x) { document.getElementById('qout').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
  };
  document.getElementById('qretire')?.addEventListener('click', async () => {
    if (t.active && !(await confirmBox(`Retire ${t.name}?`, 'People won’t be able to add it any more. What’s already been uploaded stays.', 'Retire', true))) return;
    try { await api(`/admin/qual-types/${encodeURIComponent(t.id)}/${t.active ? 'retire' : 'restore'}`, { method: 'POST', body: '{}' }); qList = null; flash(t.active ? 'Retired' : 'Brought back'); location.hash = '#/quals'; }
    catch (x) { document.getElementById('qout').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
  });
}


// ------------------------------------------------------------ Ready to approve, and the queue's settings
function readySheet(list) {
  const el = sheet(`<h2>Ready to approve</h2><p class="small muted">The automated read matches what each person entered. Glance at each, untick any you want to look at properly, then approve the rest.</p>
    <ul class="qrlist">${list.map((r) => { const a = r.autoRead.fields, d = r.documents[0], img = d && d.content_type.startsWith('image/') && !/hei[cf]/.test(d.content_type);
      return `<li><label class="qrrow"><input type="checkbox" checked data-id="${esc(r.id)}">
        ${img ? `<img src="/api/documents/${d.id}" alt="" loading="lazy">` : `<span class="qrdoc">${svg('doc', 22)}</span>`}
        <span class="grow"><b>${esc(r.given_name)} ${esc(r.family_name)}</b><span class="meta">${esc(r.qual_name)}</span>
        <span class="meta">${esc([a.number ? `No. ${a.number}` : '', r.issue_date ? `obtained ${dmy(r.issue_date)}` : '', r.expiry_date ? `expires ${dmy(r.expiry_date)}` : '', r.provider || ''].filter(Boolean).join(' · '))}</span></span></label>
        <button type="button" class="btn ghost sm" data-open="${esc(r.id)}">Open</button></li>`; }).join('')}</ul>
    <button type="button" class="btn block" id="qrgo" style="margin-top:12px">Approve ${list.length}</button><div class="out"></div>`);
  const go = el.querySelector('#qrgo');
  const count = () => { const n = el.querySelectorAll('[data-id]:checked').length; go.textContent = n ? `Approve ${n}` : 'Tick at least one'; go.disabled = !n; };
  el.querySelectorAll('[data-id]').forEach((c) => { c.onchange = count; });
  el.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => { closeSheet(); openRecord(b.dataset.open); }; });
  go.onclick = async () => {
    const ids = [...el.querySelectorAll('[data-id]:checked')].map((c) => c.dataset.id);
    go.disabled = true; let done = 0;
    for (const id of ids) {
      try { await api(`/admin/records/${id}/review`, { method: 'POST', body: JSON.stringify({ decision: 'verified', quick: true }) }); done++; go.textContent = `Approving… ${done} of ${ids.length}`; }
      catch (e) { el.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
    }
    closeSheet(); flash(`${done} approved`);
    data.queue = await api('/admin/queue'); drawQueue();
  };
}
function queueSettingsSheet() {
  const st = data.qset || { quickApprove: true, replies: REVIEW_REPLIES };
  const el = sheet(`<h2>Queue settings</h2>
    <label class="qtoggle"><input type="checkbox" id="qsquick" ${st.quickApprove ? 'checked' : ''}><span class="grow"><b>Ready to approve</b><span class="small muted">Group uploads where the automated read matches everything they entered, so they can be approved together. Blue Cards are never included (they need the official checker).</span></span></label>
    <label class="qtoggle" style="margin-top:14px"><input type="checkbox" id="qsdaily" ${st.dailySummary !== false ? 'checked' : ''}><span class="grow"><b>Daily summary email</b><span class="small muted">Each morning at 7am Brisbane time, the SportsVIA team gets what’s waiting, trials ending this week, new leads and anything that failed. <button type="button" class="link" id="qssend">Send one now</button></span></span></label>
    <label class="field" style="margin-top:16px">Saved reasons for “Not accepted” <span class="small muted" style="font-weight:500">one per line · the first 6 have number keys</span>
      <textarea id="qsrep" rows="10" maxlength="6000">${esc((st.replies || []).join('\n'))}</textarea></label>
    <div class="row-btns" style="justify-content:flex-start;margin-top:10px"><button type="button" class="btn" id="qssave">Save</button><button type="button" class="btn ghost" id="qsdef">Use the standard reasons</button></div><div class="out"></div>`);
  const save = async (replies) => {
    try {
      data.qset = await api('/admin/queue/settings', { method: 'POST', body: JSON.stringify({ quickApprove: el.querySelector('#qsquick').checked, dailySummary: el.querySelector('#qsdaily').checked, replies }) });
      REVIEW_REPLIES = data.qset.replies; closeSheet(); flash('Saved'); drawQueue(current);
    } catch (e) { el.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  el.querySelector('#qssave').onclick = () => save(el.querySelector('#qsrep').value.split('\n').map((x) => x.trim()).filter(Boolean));
  el.querySelector('#qsdef').onclick = () => save([]);
  el.querySelector('#qssend').onclick = async (e) => { e.preventDefault(); try { await api('/admin/queue/summary', { method: 'POST', body: '{}' }); flash('Summary sent to the SportsVIA team'); } catch (x) { flash(x.message, 'bad'); } };
}

// Every email SportsVIA sent someone (sign-in links included), newest first, with why any failed
const EMAIL_KIND = { signin: 'Sign-in link', expiry: 'Expiry reminder', manual: 'Reminder from their organisation', org_digest: 'Organisation summary', invite: 'Invitation', contractor: 'Contractor', review: 'Review' };
function emailHistory(list) {
  if (!list.length) return '<p class="muted small">No emails yet.</p>';
  const failed = list.filter((e) => e.status === 'failed').length;
  const row = (e) => `<li class="arow"><div class="grow"><div class="title">${esc(e.subject)}</div>
    <div class="meta">${esc([EMAIL_KIND[e.kind] || e.kind, new Date(e.created_at.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].join(' · '))}</div>
    ${e.error ? `<div class="meta ${e.status === 'failed' ? 'bad-text' : ''}">${esc(e.error)}</div>` : ''}</div>${pill({ sent: 'ok', not_sent: 'none', failed: 'bad' }[e.status] || 'none', { sent: 'Sent', not_sent: 'Not sent', failed: 'Failed' }[e.status] || e.status)}</li>`;
  return `${failed ? `<p class="small bad-text" style="margin:0 0 8px">${failed} failed to send.</p>` : ''}<ul class="alist">${list.slice(0, 8).map(row).join('')}</ul>
    ${list.length > 8 ? `<details class="qused"><summary>Show all ${list.length}</summary><ul class="alist">${list.slice(8).map(row).join('')}</ul></details>` : ''}`;
}

// ------------------------------------------------------------ Data clean-up: duplicate accounts and name mismatches
async function drawCleanup() {
  const d = await api('/admin/people/cleanup');
  main().innerHTML += `<div class="page-head"><div><h1>Data clean-up</h1><div class="muted small">Accounts that look like the same person, and certificates whose name doesn’t match the profile.</div></div></div>
    <h2 class="sect">Possible duplicate accounts ${d.duplicates.length ? `<span class="badge-n">${d.duplicates.length}</span>` : ''}</h2>
    <section class="glass panel">${d.duplicates.length ? `<p class="small muted" style="margin:0 0 6px">Same name and date of birth. Choose the account to keep: the other’s qualifications, organisations and history move to it, and its email will sign in to the kept account.</p>
      ${d.duplicates.map((g, gi) => `<div class="dup" data-g="${gi}">${g.map((x, i) => `<label class="duprow"><input type="radio" name="keep${gi}" value="${esc(x.id)}" ${i === 0 ? 'checked' : ''}>
        <span class="grow"><b>${esc(x.name)}</b> <span class="meta">${esc(x.publicId || '')}</span><span class="meta">${esc(x.email)} · joined ${esc(dmy(x.createdAt))} · ${x.records} qualification${x.records === 1 ? '' : 's'}${x.orgs ? ` · ${esc(x.orgs)}` : ''}</span></span>
        <a class="btn ghost sm" href="#/person?id=${encodeURIComponent(x.id)}">Open</a></label>`).join('')}
        <button type="button" class="btn sm" data-merge="${gi}" style="margin-top:8px">Keep the ticked account and merge</button></div>`).join('')}`
      : '<p class="small muted">No likely duplicates.</p>'}</section>
    <h2 class="sect">Name doesn’t match the certificate ${d.mismatches.length ? `<span class="badge-n">${d.mismatches.length}</span>` : ''}</h2>
    <section class="glass panel">${d.mismatches.length ? `<ul class="alist">${d.mismatches.map((x) => `<li class="arow"><div class="grow"><div class="title">${esc(x.name)} <span class="muted">· certificate says</span> “${esc(x.read)}”</div>
        <div class="meta">${esc(x.qualification)} · ${esc(x.status === 'submitted' ? 'waiting to be checked' : x.status)} · ${esc(dmy(x.at))}</div></div>
        ${x.status === 'submitted' ? `<a class="btn sm" href="#/queue?r=${encodeURIComponent(x.recordId)}">Review</a>` : ''}<a class="btn ghost sm" href="#/person?id=${encodeURIComponent(x.personId)}">Person</a></li>`).join('')}</ul>`
      : '<p class="small muted">Every automatically read name matches its profile.</p>'}</section>`;
  for (const b of main().querySelectorAll('[data-merge]')) b.onclick = async () => {
    const g = d.duplicates[Number(b.dataset.merge)], keepId = main().querySelector(`[name=keep${b.dataset.merge}]:checked`).value;
    const keep = g.find((x) => x.id === keepId);
    for (const gone of g.filter((x) => x.id !== keepId)) {
      if (!(await confirmBox(`Merge ${gone.email} into ${keep.email}?`, `${gone.email}’s qualifications, organisations and history move to ${keep.email}. That account closes, and signing in with ${gone.email} opens the kept account. This can’t be undone.`, 'Merge', true))) return;
      try { await api('/admin/people/merge', { method: 'POST', body: JSON.stringify({ keep: keepId, remove: gone.id }) }); }
      catch (e) { flash(e.message, 'bad'); return; }
    }
    flash('Merged'); render();
  };
}
