// SportsVIA staff app. Plain JavaScript, no build step.
// Screens: sign in, welcome, home, Digital ID, qualifications, add, detail, roles, profile, verifier queue.
import { qrSVG } from './qr.js';
import { openViewer } from './viewer.js';

const app = document.getElementById('app');
const MOTION = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tabbar = document.getElementById('tabbar');
let me = null;          // /api/me summary
let types = null;       // qualification types (cached)
let config = null;
let idTimer = null;

// ------------------------------------------------------------ helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const initials = (p) => esc((((p.givenName || '?')[0] || '') + ((p.familyName || '')[0] || '')).toUpperCase());
const mask = (n) => (n ? '•••• ' + esc(String(n).replace(/\s+/g, '').slice(-4)) : '');

let offlineSince = null; // set when showing a saved copy because there's no signal
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
window.addEventListener('online', () => { if (offlineSince !== null) { me = null; render(); } });
const offlineNote = () => offlineSince === null ? '' : `<div class="offline-note">${icon('clock', 15)} <span>No signal. Showing your passport as it was ${offlineSince ? `at ${esc(new Date(offlineSince).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}` : 'when you were last online'}.</span></div>`;
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json', ...(opts.headers || {}) } : opts.headers });
  if (res.status === 401) { me = null; go('#/login'); throw new Error('Please sign in'); }
  // Offline: the service worker gave us the last saved copy of your passport
  if (path === '/me') offlineSince = res.headers.get('x-sv-offline') ? res.headers.get('x-sv-synced') || '' : null;
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new Error(data?.error || 'Something went wrong');
  return data;
}
const go = (hash) => { if (location.hash !== hash) location.hash = hash; else render(); };

const I = {
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  check: '<path d="m5 12 5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', bang: '<path d="M12 7v6M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', dots: '<path d="M8 12h.01M12 12h.01M16 12h.01"/>',
  home: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2"/><path d="M6 16a3 3 0 0 1 6 0M15 10h3M15 14h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', back: '<path d="m15 5-7 7 7 7"/>',
  chev: '<path d="m9 5 7 7-7 7"/>', qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-7"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
};
const icon = (name, size = 20, sw = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name]}</svg>`;
const toneIcon = { ok: 'check', warn: 'bang', bad: 'x', info: 'clock', none: 'dots' };
const dot = (tone) => `<span class="dot ${tone}">${icon(toneIcon[tone], 12, 3.4)}</span>`;
const pill = (tone, text) => `<span class="pill ${tone}">${icon(toneIcon[tone], 11, 3.4)} ${esc(text)}</span>`;

// Record state -> words + colour
function recordLabel(r) {
  switch (r.state) {
    case 'current': return ['ok', r.expires ? 'Current' : 'Current · no expiry'];
    case 'expiring': return ['warn', `Expires in ${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'}`];
    case 'grace': return ['warn', `Renew by ${fmt(r.graceUntil)}`];
    case 'provisional': return ['warn', 'Provisional'];
    case 'pending': return ['info', 'Awaiting verification'];
    case 'expired': return ['bad', 'Expired'];
    case 'incomplete': return ['bad', 'Details needed'];
    case 'rejected': return ['bad', 'Not accepted'];
    default: return ['none', r.state];
  }
}
function reqLabel(q) {
  switch (q.result) {
    case 'met': return ['ok', 'Current'];
    case 'expiring': return ['warn', `Expires in ${q.daysLeft} days`];
    case 'grace': return ['warn', 'Renew now'];
    case 'provisional': return ['warn', 'Provisional'];
    case 'pending': return ['info', q.pendingWith === 'organisation' ? `Awaiting ${q.orgName || 'organisation'} approval` : q.pendingWith === 'sportsvia' ? 'Awaiting SportsVIA check'
      : q.pendingWith === 'link' ? `Waiting for ${q.orgName || 'your organisation'} to link your Blue Card` : 'Awaiting checks'];
    case 'wrong_state': return ['bad', `Only valid in ${(q.validIn || []).join(', ')}. This role is in ${q.placeState}`];
    case 'unavailable': return ['bad', `${q.placeState || 'This state'}’s version isn’t on SportsVIA yet`];
    case 'missing': if (q.blueCard?.notice) return ['bad', `Blue Card ${q.blueCard.notice.kind} (notice ${fmt(q.blueCard.notice.noticeDate)})`];
      return q.notApproved ? ['bad', `Not approved by ${q.orgName || 'your organisation'}${q.notApproved.note ? ': ' + q.notApproved.note : ''}`] : ['bad', 'Missing'];
    case 'expired': return ['bad', 'Expired'];
    case 'incomplete': return ['bad', 'Details needed'];
    case 'due_after_start': return ['warn', `Due by ${fmt(q.dueBy)}`];
    case 'manual_check': return ['none', 'Checked by your organisation'];
    default: return ['none', q.result];
  }
}
const allRoles = (s) => s.organisations.flatMap((o) => o.roles.filter((r) => !r.ended).map((r) => ({ ...r, orgName: o.orgName })));
function overallInfo(s) {
  if (s.overall === null) {
    // Personal passport (not linked to any organisation): no compliance verdict
    const p = s.passport;
    return {
      ok: { tone: 'ok', word: 'All current', sub: `${p.held} verified`, icon: 'check' },
      warn: { tone: 'warn', word: 'Renew soon', sub: p.label, icon: 'bang' },
      bad: { tone: 'bad', word: 'Expired', sub: p.label, icon: 'x' },
      info: { tone: 'info', word: 'Being checked', sub: p.label, icon: 'clock' },
      none: { tone: 'none', word: 'Get started', sub: 'Add your first qualification', icon: 'plus' },
    }[p.tone];
  }
  const active = allRoles(s);
  const blocking = active.flatMap((r) => r.blocking.map((b) => ({ ...b, orgName: r.orgName })));
  const allPending = blocking.length > 0 && blocking.every((b) => b.result === 'pending');
  const dueSoon = active.flatMap((r) => r.requirements.filter((q) => q.level === 'mandatory' && ['expiring', 'grace', 'due_after_start'].includes(q.result)));
  const uniq = (a) => [...new Map(a.map((x) => [x.qualTypeId || x.label, x])).values()];
  switch (s.overall) {
    case 'cleared': return { tone: 'ok', word: 'Compliant', sub: 'All requirements met', icon: 'check' };
    case 'cleared_due_soon': { const n = uniq(dueSoon).length; return { tone: 'ok', word: 'Compliant', sub: `${n} renewal${n === 1 ? '' : 's'} due soon`, icon: 'check' }; }
    case 'partly_cleared': return { tone: 'warn', word: 'Partly compliant', sub: 'Not compliant for every role', icon: 'bang' };
    case 'not_cleared': {
      const n = uniq(blocking).length;
      // Nothing for them to do: only waiting on the organisation (approval, Blue Card link) or SportsVIA
      return allPending ? { tone: 'info', word: 'Waiting on others', sub: waitingText(blocking), icon: 'clock', waiting: true }
        : { tone: 'bad', word: 'Non-compliant', sub: `${n} thing${n === 1 ? '' : 's'} to fix`, icon: 'x' };
    }
    default: return { tone: 'none', word: 'No roles yet', sub: 'Your organisation will assign one', icon: 'dots' };
  }
}
// What they're waiting for, in plain words
function waitingText(items) {
  const w = new Set(items.map((q) => q.pendingWith));
  const org = items.find((q) => q.orgName)?.orgName || 'your organisation';
  if (w.size === 1 && w.has('link')) return `Waiting for ${org} to link your Blue Card`;
  if (w.size === 1 && w.has('sportsvia')) return 'SportsVIA is checking';
  if (w.size === 1 && w.has('organisation')) return `Waiting for ${org} to approve`;
  return 'Being checked and approved';
}
// "…once GSA has linked your Blue Card in the Blue Card portal."
function onceText(items) {
  const org = items.find((q) => q.orgName)?.orgName || 'your organisation';
  const parts = [...new Set(items.map((q) => q.pendingWith))].map((w) => ({ link: `${org} has linked your Blue Card in the Blue Card portal`,
    sportsvia: 'SportsVIA has checked your documents', organisation: `${org} has approved your qualifications`, both: `SportsVIA and ${org} have checked your qualifications` }[w] || 'the checks are done'));
  return parts.join(' and ');
}
// Where "Add" goes for a requirement: one qualification, a choice, or the state picker for a family
function addLink(q) {
  if (q.kind === 'any_of') return '#/add';
  if (q.kind === 'family' && (q.options?.length || q.result === 'wrong_state' || !q.qualTypeId)) return (q.family || []).some((f) => /^wwcc/.test(f)) ? '#/add?wwcc=1' : '#/add';
  return `#/add?type=${encodeURIComponent(q.qualTypeId)}`;
}
const roleWaiting = (r) => r.status === 'not_cleared' && r.blocking.length > 0 && r.blocking.every((b) => b.result === 'pending');
const roleNames = (roles) => roles.map((r) => `<strong>${esc(r.positionName)}</strong>${r.place ? ` at ${esc(r.place)}` : ''}`).join(' and ');

// ------------------------------------------------------------ router
window.addEventListener('hashchange', render);
render();
// Coming back to the app (e.g. after a verifier approved something): refresh
// the screens that only show information, never ones with a half-filled form.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !me) return;
  const h = location.hash || '#/';
  if (!(h === '#/' || h === '#' || h.startsWith('#/id') || h.startsWith('#/quals') || h.startsWith('#/qual/') || h.startsWith('#/orgs'))) return;
  try { const before = JSON.stringify(me); await refresh(); if (JSON.stringify(me) !== before) render(); } catch { /* offline: keep what's on screen */ }
});

async function render() {
  clearInterval(idTimer);
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!config) config = await fetch('/api/config').then((r) => r.json());
    if (parts[0] === 'login') return viewLogin(params);
    if (!me) {
      try { me = await api('/me'); } catch { return; }
    }
    if (me.person.needsProfile) return viewWelcome();
    queueMicrotask(ensureDataNotice);
    switch (parts[0]) {
      case undefined: return viewHome();
      case 'id': return viewId();
      case 'quals': return viewQuals();
      case 'qual': return viewRecord(parts[1]);
      case 'add': return params.get('wwcc') ? viewWwcc() : viewAdd(params.get('type'), params.get('replaces'));
      case 'orgs': return viewOrgs();
      case 'me': return viewProfile();
      case 'admin': return viewAdmin();
      case 'catalogue': return viewCatalogue(params);
      case 'notifications': return viewNotifications();
      default: return go('#/');
    }
  } catch (e) {
    show(`<div class="error">${esc(e.message)}</div><p><a href="#/">Back to home</a></p>`);
  }
}

function show(html, { nav = true, tone = null } = {}) {
  app.innerHTML = html;
  app.classList.remove('screen-in'); void app.offsetWidth; app.classList.add('screen-in');
  document.body.className = tone === 'bad' ? 'tone-bad' : '';
  tabbar.hidden = !nav;
  if (nav) {
    const h = location.hash || '#/';
    const homeOn = h === '#/' || h === '#' || h === '' || /^#\/(id|quals?)(\/|$|\?)/.test(h);
    const meOn = /^#\/(me|orgs|admin)/.test(h);
    tabbar.innerHTML = `
      <a href="#/" class="tab ${homeOn ? 'on' : ''}" aria-label="Home">${icon('home', 22, 1.9)}<span>Home</span></a>
      <button type="button" class="add" id="plusbtn" aria-label="Add">${icon('plus', 24, 2.4)}</button>
      <a href="#/me" class="tab ${meOn ? 'on' : ''}" aria-label="Me">${icon('user', 22, 1.9)}<span>Me</span></a>`;
    document.getElementById('plusbtn').onclick = plusSheet;
  }
  window.scrollTo(0, 0);
}
// Small message that slides in at the top and fades away
function toast(text, tone = 'ok') {
  document.querySelectorAll('.toast').forEach((old) => old.remove());
  const t = document.createElement('div');
  t.className = `toast ${tone}`; t.setAttribute('role', 'status');
  t.innerHTML = `${icon(toneIcon[tone] || 'check', 16, 3)}<span>${esc(text)}</span>`;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('out'), 2800);
  setTimeout(() => t.remove(), 3300);
}
// Bottom sheet asking the person to confirm. Resolves true or false.
function confirmSheet({ title, text, ok = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="sheet-t">
      <h2 id="sheet-t">${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      <div class="two" style="margin-top:16px"><button class="btn ghost" data-r="0">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(ok)}</button></div></div>`;
    const done = (v) => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); resolve(v); };
    wrap.onclick = (e) => { if (e.target === wrap) done(false); };
    wrap.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => done(b.dataset.r === '1'); });
    document.body.appendChild(wrap);
    wrap.querySelector('[data-r="1"]').focus();
  });
}

// ------------------------------------------------------------ data notice
// Shown once to everyone (and again if the wording changes). Re-readable from Profile.
const DATA_POINTS = [
  ['lock', 'Your passport is yours', 'What you add here is stored in your SportsVIA Passport, under your control. You choose what to upload, and you can keep using it even if you never join an organisation.'],
  ['check', 'SportsVIA checks what you upload', 'SportsVIA reviewers, helped by automated assistants, look at your documents to confirm they’re genuine and current. A person makes the final decision.'],
  ['link', 'Organisations see only what they need', 'When you accept an invitation, that organisation can see your name, email, mobile and the qualifications its roles require or desire — nothing else in your passport. You choose whether to accept each one.'],
  ['doc', 'Linked organisations keep records', 'Once linked, the organisation holds copies of what it reviews as part of its own records and can include them in reports, such as Blue Card checks. If you unlink, it keeps those copies for 7 years, then they expire.'],
  ['qr', 'Your Digital ID shows a summary', 'Anyone who scans your live QR code sees your name, roles and verified qualifications — not your documents.'],
];
// ------------------------------------------------------------ install as an app
let installEvent = null; // Chrome/Edge/Samsung on Android and desktop offer a one-tap install
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
window.addEventListener('appinstalled', () => { installEvent = null; try { localStorage.setItem('sv_installed', '1'); } catch {} });
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function deviceKind() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}
const INSTALL_STEPS = {
  ios: { name: 'iPhone or iPad', steps: [
    ['share', 'Tap the <b>Share</b> button', 'The square with an arrow pointing up, at the bottom of Safari (top right on iPad).'],
    ['plus', 'Choose <b>Add to Home Screen</b>', 'Scroll down the list if you can’t see it.'],
    ['check', 'Tap <b>Add</b>', 'SportsVIA appears on your home screen like any other app.']],
    note: 'Use Safari. In Chrome on iPhone, tap the Share button in the address bar instead.' },
  android: { name: 'Android', steps: [
    ['more', 'Tap the <b>⋮</b> menu', 'Top right of Chrome.'],
    ['plus', 'Choose <b>Install app</b> or <b>Add to Home screen</b>', ''],
    ['check', 'Tap <b>Install</b>', 'SportsVIA appears with your other apps.']] },
  samsung: { name: 'Samsung Internet', steps: [
    ['more', 'Tap the <b>≡</b> menu', 'Bottom right of the browser.'],
    ['plus', 'Choose <b>Add page to</b>, then <b>Home screen</b>', ''],
    ['check', 'Tap <b>Add</b>', 'SportsVIA appears on your home screen.']] },
  desktop: { name: 'Computer', steps: [
    ['plus', 'Click the <b>install</b> icon in the address bar', 'In Chrome or Edge it’s a small screen with a down arrow, at the right of the address bar.'],
    ['check', 'Click <b>Install</b>', 'SportsVIA opens in its own window.']],
    note: 'Safari on a Mac: File › Add to Dock.' },
};
function installSheet() {
  const kind = deviceKind();
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  const draw = (k) => {
    const d = INSTALL_STEPS[k];
    wrap.innerHTML = `<div class="sheet glass tall" role="dialog" aria-modal="true" aria-labelledby="in-t">
      <div class="label">Get the app</div>
      <h2 id="in-t">Put SportsVIA on your home screen</h2>
      <p class="muted small">It opens like an app, and your passport still shows when there’s no signal, like on the pool deck. It’s free and there’s nothing to download from an app store.</p>
      ${installEvent && k !== 'ios' ? '<button class="btn block" id="in-go" style="margin:12px 0">Install SportsVIA</button><p class="small muted center">Or do it yourself:</p>' : ''}
      <ol class="in-steps">${d.steps.map(([ic, t, x], i) => `<li><span class="in-n">${i + 1}</span><div><div class="in-t">${t}</div>${x ? `<div class="small muted">${x}</div>` : ''}</div></li>`).join('')}</ol>
      ${d.note ? `<p class="small muted">${d.note}</p>` : ''}
      <div class="in-other small muted">Different device? ${Object.entries(INSTALL_STEPS).filter(([x]) => x !== k).map(([x, v]) => `<button class="link" data-k="${x}">${esc(v.name)}</button>`).join(' · ')}</div>
      <button class="btn ghost block" data-close style="margin-top:14px">Done</button></div>`;
    wrap.querySelector('[data-close]').onclick = close;
    wrap.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => draw(b.dataset.k); });
    const go = wrap.querySelector('#in-go');
    if (go) go.onclick = async () => { installEvent.prompt(); const r = await installEvent.userChoice; installEvent = null; if (r.outcome === 'accepted') close(); else draw(k); };
  };
  const close = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); try { localStorage.setItem('sv_install_seen', '1'); } catch {} };
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  draw(kind);
  document.body.appendChild(wrap);
}
function bindInstallCard() {
  const c = document.getElementById('installcard');
  if (!c) return;
  c.onclick = (e) => {
    if (e.target.id === 'installx') { try { localStorage.setItem('sv_install_seen', '1'); } catch {} c.remove(); return; }
    installSheet();
  };
}
const installCard = () => {
  if (isInstalled()) return '';
  let seen = false; try { seen = localStorage.getItem('sv_install_seen') === '1'; } catch {}
  if (seen) return '';
  return `<button class="glass card install-card" id="installcard">${icon('plus', 20)}<div class="grow"><div class="title">Get the app</div><div class="meta">Add SportsVIA to your home screen. Works without signal.</div></div>
    <span class="x" id="installx" aria-label="Not now">×</span></button>`;
};

function dataNoticeSheet({ required = false } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    const agreed = me?.person?.dataNoticeAt;
    wrap.innerHTML = `<div class="sheet glass tall" role="dialog" aria-modal="true" aria-labelledby="dn-t">
      <div class="label">Before you start</div>
      <h2 id="dn-t">Your passport, your data</h2>
      <ul class="dn-list">${DATA_POINTS.map(([ic, t, d]) => `<li><span class="dn-ic">${icon(ic, 18)}</span><div><strong>${esc(t)}</strong><p>${esc(d)}</p></div></li>`).join('')}</ul>
      ${required
        ? `<p class="small" style="margin-top:14px"><a href="/privacy.html" target="_blank" rel="noopener" style="color:var(--ok);font-weight:700">Read the full Privacy Policy</a></p>
           <label class="check" style="margin-top:10px"><input type="checkbox" id="dn-ok"> I agree to SportsVIA storing and sharing my information as described here and in the Privacy Policy.</label>
           <button class="btn block" id="dn-go" disabled style="margin-top:12px">Agree and continue</button><div id="dn-out"></div>`
        : `<p class="small" style="margin-top:14px"><a href="/privacy.html" target="_blank" rel="noopener" style="color:var(--ok);font-weight:700">Read the full Privacy Policy</a></p>${agreed ? `<p class="small muted" style="margin-top:8px">You agreed on ${esc(fmt(agreed.slice(0, 10)))}.</p>` : ''}<button class="btn ghost block" id="dn-close" style="margin-top:12px">Close</button>`}
    </div>`;
    const done = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); resolve(); };
    document.body.appendChild(wrap);
    if (!required) {
      wrap.onclick = (e) => { if (e.target === wrap) done(); };
      wrap.querySelector('#dn-close').onclick = done;
      return;
    }
    const box = wrap.querySelector('#dn-ok'), go = wrap.querySelector('#dn-go');
    box.onchange = () => { go.disabled = !box.checked; };
    go.onclick = async () => {
      go.disabled = true;
      try { await api('/data-notice', { method: 'POST', body: '{}' }); await refresh(); done(); }
      catch (e) { go.disabled = false; wrap.querySelector('#dn-out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
    };
  });
}
let noticeOpen = false;
async function ensureDataNotice() {
  if (noticeOpen || !me || me.person.needsProfile || me.person.dataNoticeAt) return;
  noticeOpen = true;
  await dataNoticeSheet({ required: true });
  noticeOpen = false;
}

// The + button: one place for everything you can add or start. More actions will join this list.
const PLUS_ACTIONS = [
  { href: '#/add', icon: 'shield', title: 'Add a qualification', meta: 'Upload a card or certificate to your passport' },
];
function plusSheet() {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="plus-t">
    <h2 id="plus-t">Add</h2>
    <ul class="list">${PLUS_ACTIONS.map((a) => `<li><a class="row" href="${a.href}"><span class="dn-ic">${icon(a.icon, 18)}</span><div class="grow"><div class="title">${esc(a.title)}</div><div class="meta">${esc(a.meta)}</div></div>${icon('chev', 18)}</a></li>`).join('')}</ul>
  </div>`;
  const done = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); };
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest('a')) done(); };
  document.body.appendChild(wrap);
  wrap.querySelector('a')?.focus();
}
// Top of the Home tab: greeting plus the Status / Digital ID switch
function homeHeader(active) {
  const s = me;
  return `<div class="topbar">
      <span class="avatar">${initials(s.person)}</span>
      <div class="hello"><small>Hello</small><strong>${esc(s.person.givenName)}</strong></div>
      ${s.person.isAdmin || s.person.adminStep ? `<a class="icon-btn" href="#/admin" aria-label="Verification queue">${icon('shield')}</a>` : ''}
      <a class="icon-btn bell" href="#/notifications" aria-label="Notifications${s.unread ? `, ${s.unread} new` : ''}">${icon('bell')}${s.unread ? `<span class="bell-n">${s.unread > 9 ? '9+' : s.unread}</span>` : ''}</a>
    </div>
    <nav class="seg" aria-label="Home views">
      <a href="#/" class="${active === 'status' ? 'on' : ''}" ${active === 'status' ? 'aria-current="page"' : ''}>Status</a>
      <a href="#/id" class="${active === 'id' ? 'on' : ''}" ${active === 'id' ? 'aria-current="page"' : ''}>${icon('qr', 15, 2.2)} Digital ID</a>
    </nav>`;
}
const topbar = (title, back = '#/') => `<div class="topbar"><a class="icon-btn" href="${back}" aria-label="Back">${icon('back')}</a><h1>${esc(title)}</h1><span class="spacer"></span></div>`;
async function refresh() { me = await api('/me'); }

// ------------------------------------------------------------ sign in
function viewLogin(params) {
  const err = params.get('error');
  show(`
    <div class="login-hero"><div class="logo">${icon('check', 32, 2.8)}</div><h1>SportsVIA Passport</h1>
      <p class="muted">Your sport qualifications in one place. Free.</p></div>
    <form class="glass card" id="f">
      <label class="field">Email address
        <input type="email" name="email" autocomplete="email" required placeholder="you@example.com"></label>
      <button class="btn block" style="margin-top:16px">Email me a sign-in link</button>
      ${err ? `<div class="error">${esc(err)}</div>` : ''}
      <div id="out"></div>
    </form>
    <p class="center muted small">${config.pilot ? 'Private pilot: sign-in is open to invited testers.' : 'No password needed. We’ll email you a link that signs you in.'}</p>
    <p class="center small"><a href="/privacy.html" style="color:var(--muted)">Privacy Policy</a></p>
    <p class="center small" style="color:var(--faint);margin-top:28px">v${esc(config.version || '')}</p>`, { nav: false });
  const f = document.getElementById('f');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    const out = document.getElementById('out');
    try {
      const r = await fetch('/api/auth/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: f.email.value }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      out.innerHTML = d.devLink
        ? `<div class="notice"><strong>Test mode:</strong> emails aren’t switched on yet, so here’s your link.<br><a class="btn block" style="margin-top:10px" href="${esc(d.devLink)}">Sign in now</a></div>`
        : `<div class="notice">Check your email for a sign-in link. It works once and expires in 15 minutes.</div>`;
    } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; btn.disabled = false; }
  };
}

function viewWelcome() {
  // Use the name an organisation typed when inviting them, if they haven't entered one
  const invited = (me.invitations || []).find((i) => i.invitedName)?.invitedName || '';
  const [ig, ...ifam] = invited.split(/\s+/);
  const given = me.person.givenName || ig || '', family = me.person.familyName || ifam.join(' ');
  show(`
    <div class="login-hero" style="margin-top:30px"><h1>Welcome</h1><p class="muted">Let’s set up your SportsVIA Passport.</p></div>
    <form class="glass card" id="f">
      <div class="two">
        <label class="field">First name<input name="g" autocomplete="given-name" required value="${esc(given)}"></label>
        <label class="field">Last name<input name="f" autocomplete="family-name" required value="${esc(family)}"></label>
      </div>
      <label class="field">Mobile <span class="hint">optional</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0412 345 678"></label>
      <p class="small muted">Use the name on your Blue Card and certificates so they can be matched.</p>
      <button class="btn block" style="margin-top:8px">Continue</button><div id="out"></div>
    </form>`, { nav: false });
  const f = document.getElementById('f');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await api('/profile', { method: 'POST', body: JSON.stringify({ givenName: f.g.value, familyName: f.f.value, phone: f.phone.value }) });
      await refresh(); go('#/');
    } catch (e) { document.getElementById('out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
}

// ------------------------------------------------------------ home
function attentionItems(s) {
  const map = new Map();
  for (const r of allRoles(s)) {
    for (const q of r.requirements.filter((q) => q.level === 'mandatory' && !['met', 'manual_check'].includes(q.result))) {
      const key = q.qualTypeId || q.label;
      if (!map.has(key)) map.set(key, { ...q, orgName: r.orgName, roles: [] });
      const rn = r.place ? `${r.positionName} (${r.place})` : r.positionName;
      if (!map.get(key).roles.includes(rn)) map.get(key).roles.push(rn);
    }
  }
  // Personal passport: anything of yours that has expired or needs renewing
  for (const rec of s.records) {
    if (map.has(rec.qualTypeId)) continue;
    const result = { expired: 'expired', expiring: 'expiring', grace: 'grace', incomplete: 'incomplete', rejected: 'missing' }[rec.state];
    if (result && !s.records.some((o) => o.qualTypeId === rec.qualTypeId && o.id !== rec.id && ['current', 'pending', 'provisional'].includes(o.state))) {
      map.set(rec.qualTypeId, { kind: 'qual', qualTypeId: rec.qualTypeId, label: rec.name, result, daysLeft: rec.daysLeft, recordId: rec.id, roles: [] });
    }
  }
  const order = { missing: 0, expired: 0, incomplete: 1, due_after_start: 2, grace: 2, expiring: 3, pending: 4, provisional: 5 };
  return [...map.values()].sort((a, b) => (order[a.result] ?? 9) - (order[b.result] ?? 9));
}
function attentionRow(q) {
  let [tone, label] = reqLabel(q);
  // Staff training is recorded by the organisation, so there's nothing to upload
  if (q.qualKind === 'training') {
    const who = q.orgName || 'your organisation';
    if (q.result === 'missing') label = `Staff training · ${who} records it when you complete it`;
    else if (['expired', 'expiring', 'grace'].includes(q.result)) label = `${label} · ask ${who} about a refresher`;
    else if (q.result === 'due_after_start') label = `${label} · ${who} records it when you complete it`;
    return `<li class="row">${dot(tone)}<div class="grow"><div class="title">${esc(q.label)}</div>
      <div class="meta">${esc(label)}${q.roles.length ? ' · needed for ' + esc(q.roles.join(', ')) : ''}</div></div>${q.recordId ? `<a class="act none" href="#/qual/${q.recordId}">View</a>` : ''}</li>`;
  }
  const needsAction = ['missing', 'expired', 'incomplete', 'expiring', 'grace', 'due_after_start', 'wrong_state'].includes(q.result);
  const target = addLink(q);
  const action = needsAction ? `<a class="act ${tone === 'bad' ? 'bad' : 'none'}" href="${target}">${q.result === 'expiring' || q.result === 'grace' ? 'Renew' : q.notApproved ? 'Fix' : 'Add'}</a>`
    : q.recordId ? `<a class="act none" href="#/qual/${q.recordId}">View</a>` : '';
  return `<li class="row">${dot(tone)}<div class="grow"><div class="title">${esc(q.label)}</div>
    <div class="meta">${esc(label)}${q.roles.length ? ' · needed for ' + esc(q.roles.join(', ')) : ''}</div></div>${action}</li>`;
}

function viewHome() {
  const s = me, o = overallInfo(s);
  const active = allRoles(s);
  const ok = active.filter((r) => r.status !== 'not_cleared'), notOk = active.filter((r) => r.status === 'not_cleared');
  const onlyWaiting = notOk.length > 0 && notOk.every(roleWaiting);
  const caption = s.overall === null ? 'Your SportsVIA Passport. It’s yours: organisations you link with only see what your role needs.'
    : !active.length ? 'You’re linked, but no role has been assigned yet.'
    : notOk.length === 0 ? `You can work as ${roleNames(ok)}.`
    : ok.length === 0 && onlyWaiting ? `Nothing for you to do. You can start as ${roleNames(notOk)} once ${esc(onceText(notOk.flatMap((r) => r.blocking.map((b) => ({ ...b, orgName: r.orgName })))))}.`
    : ok.length === 0 ? `You can’t work as ${roleNames(notOk)} until this is fixed.`
    : `You can work as ${roleNames(ok)}, but not as ${roleNames(notOk)}.`;
  const all = attentionItems(s);
  const waiting = all.filter((q) => q.result === 'pending'), items = all.filter((q) => q.result !== 'pending');
  const upcoming = s.records.filter((r) => r.expires && ['current', 'expiring', 'grace', 'provisional'].includes(r.state))
    .sort((a, b) => a.expires.localeCompare(b.expires)).slice(0, 4);
  const nVerified = s.records.filter((r) => ['current', 'expiring', 'grace', 'provisional'].includes(r.state)).length;
  const nPending = s.records.filter((r) => r.state === 'pending').length;
  show(`
    ${homeHeader('status')}
    ${offlineNote()}
    ${s.invitations.map(invitationCard).join('')}
    <div class="tone-${o.tone}">
      <div class="orb-wrap"><a class="orb-ring orb-link" href="${s.records.length ? '#/quals' : '#/add'}" aria-label="${s.records.length ? 'See all my qualifications' : 'Add your first qualification'}"><div class="orb" role="status">
        ${icon(o.icon, 50, 2.8)}<div class="word">${esc(o.word)}</div><div class="sub">${esc(o.sub)}</div>${s.records.length ? '<div class="orb-more">Tap for details</div>' : ''}</div></a></div>
    </div>
    <p class="orb-caption">${caption}</p>
    <a class="glass card row" href="#/quals" style="padding:16px;margin-top:20px">
      <span class="dn-ic" style="width:48px;height:48px;border-radius:16px">${icon('shield', 24)}</span>
      <div class="grow"><div class="title" style="font-size:16px">My qualifications</div><div class="meta">${s.records.length ? `${nVerified} current${nPending ? ` · ${nPending} being checked` : ''}` : 'Nothing added yet'}</div></div>${icon('chev')}
    </a>
    ${installCard()}
    ${s.organisations.length ? `<section class="glass card"><h2>Your organisations</h2>${s.organisations.map(orgBlock).join('')}</section>` : ''}
    ${items.length ? `<section class="glass card"><h2>Needs attention</h2><ul class="list">${items.map(attentionRow).join('')}</ul></section>` : ''}
    ${waiting.length ? `<section class="glass card"><h2>Waiting on others</h2><p class="small muted" style="margin:-4px 0 6px">Nothing for you to do. We’ll let you know when it’s done.</p><ul class="list">${waiting.map(attentionRow).join('')}</ul></section>` : ''}
    ${upcoming.length ? `<section class="glass card"><h2>Renewals coming up</h2>${upcoming.map(renewalBar).join('')}</section>` : ''}
    ${!s.records.length ? `<a class="btn block" style="margin-top:16px" href="#/add">Add your first qualification</a>` : ''}
  `, { tone: o.tone });
  bindInstallCard();
  bindInvitations();
}
const ROLE_PILL = { cleared: ['ok', 'Compliant'], cleared_due_soon: ['ok', 'Compliant'], not_cleared: ['bad', 'Non-compliant'] };
// A role only waiting on the organisation or SportsVIA isn't shown as red: there's nothing to fix
const rolePill = (r) => (roleWaiting(r) ? ['info', r.blocking.every((b) => b.pendingWith === 'link') ? 'Linking pending' : 'Pending'] : ROLE_PILL[r.status]);
function orgBlock(org) {
  const roles = org.roles.filter((r) => !r.ended);
  return `<div style="padding:8px 0"><div class="org-label">${org.logoUrl ? `<img src="${esc(org.logoUrl)}" alt="" class="org-logo-sm">` : ''}<span class="label">${esc(org.orgName)}</span></div>
    ${roles.map((r) => { const [t, l] = rolePill(r); return `<div class="row" style="border:none;padding:8px 0"><div class="grow"><div class="title">${esc(r.positionName)}</div>${r.place ? `<div class="meta">${esc(r.place)}</div>` : ''}</div>${pill(t, l)}</div>`; }).join('') || '<div class="meta">No role assigned yet</div>'}</div>`;
}
function invitationCard(inv) {
  return `<section class="glass card" style="border-color:rgba(200,245,90,.6)">
    <div class="label">Invitation</div>
    <div style="display:flex;gap:12px;align-items:center;margin-top:6px">${inv.logoUrl ? `<img src="${esc(inv.logoUrl)}" alt="" class="org-logo-sm big">` : ''}<div style="font-size:17px;font-weight:800">${esc(inv.orgName)} wants to link with you</div></div>
    ${inv.positions.length ? `<div class="small muted" style="margin-top:4px">Role${inv.positions.length > 1 ? 's' : ''}: <strong style="color:var(--text)">${esc(inv.positions.join(', '))}</strong></div>` : ''}
    <div class="notice"><strong>They’ll be able to see:</strong> ${inv.willSee.length ? esc(inv.willSee.join(', ')) : 'nothing until a role is assigned'}.<br>Nothing else in your passport is shared. If you unlink later, they keep copies of what they’ve already approved for 7 years, as part of their records.</div>
    <div class="two" style="margin-top:12px"><button class="btn ghost" data-inv="${esc(inv.id)}" data-act="decline">Decline</button><button class="btn" data-inv="${esc(inv.id)}" data-act="accept">Accept</button></div>
  </section>`;
}
function bindInvitations() {
  for (const b of document.querySelectorAll('[data-inv]')) b.onclick = async () => {
    if (b.dataset.act === 'accept') {
      const inv = me.invitations.find((i) => String(i.id) === b.dataset.inv);
      const ok = await confirmSheet({ title: `Share with ${inv?.orgName || 'this organisation'}?`,
        text: `They’ll see your name, email, mobile and ${inv?.willSee.length ? inv.willSee.join(', ') : 'the qualifications their roles need'}. Once linked, they keep copies of what they review as part of their records, for 7 years after you leave.`,
        ok: 'Accept and share' });
      if (!ok) return;
    }
    b.disabled = true;
    try { await api(`/memberships/${b.dataset.inv}/${b.dataset.act}`, { method: 'POST' }); await refresh(); types = null; render(); }
    catch (e) { b.disabled = false; toast(e.message, 'bad'); return; }
    toast(b.dataset.act === 'accept' ? 'Linked. Your role’s requirements are now on your home screen.' : 'Invitation declined.', b.dataset.act === 'accept' ? 'ok' : 'none');
  };
}
function renewalBar(r) {
  const [tone, label] = recordLabel(r);
  const start = r.lastUpdateDate || r.issueDate;
  let pct = 50;
  if (start && r.expires) {
    const total = (Date.parse(r.expires) - Date.parse(start)) || 1;
    pct = Math.max(4, Math.min(100, Math.round(((Date.parse(r.expires) - Date.parse(me.today)) / total) * 100)));
  }
  const when = r.daysLeft != null && r.daysLeft < 120 ? `${r.daysLeft} days` : fmt(r.expires);
  return `<a href="#/qual/${r.id}" style="display:block;color:inherit;padding:8px 0">
    <div style="display:flex;justify-content:space-between;font-size:13px;gap:10px"><strong>${esc(r.name)}</strong>
    <span style="font-weight:700;color:${tone === 'ok' ? '#d8ff6e' : '#ffd27a'}">${esc(tone === 'ok' ? when : label)}</span></div>
    <div class="bar ${tone === 'ok' ? '' : 'warn'}"><span style="width:${pct}%"></span></div></a>`;
}

// ------------------------------------------------------------ Digital ID
function viewId() {
  const s = me, o = overallInfo(s);
  const bannerTone = o.tone === 'none' ? 'none' : o.tone;
  const current = s.records.filter((r) => ['current', 'expiring', 'grace', 'provisional'].includes(r.state));
  const held = current.filter((r) => r.kind !== 'training'), training = current.filter((r) => r.kind === 'training');
  show(`
    ${homeHeader('id')}
    ${offlineNote()}
    <article class="glass pass">
      <div class="pass-head">
        <span class="avatar">${initials(s.person)}</span>
        <div style="flex:1"><div class="name">${esc(s.person.givenName)} ${esc(s.person.familyName)}</div><div class="muted small">ID ${esc(s.person.publicId)}</div></div>
        <span class="brand">SPORTSVIA<br>DIGITAL ID</span>
      </div>
      <div class="banner ${bannerTone}" role="status">
        <span class="badge">${icon(o.icon, 28, 3)}</span>
        <div><div class="word">${esc(o.word.toUpperCase())}</div><div class="sub">${esc(o.sub)}</div></div>
      </div>
      ${s.organisations.map((org) => `<div class="pass-section"><div class="org-label">${org.logoUrl ? `<img src="${esc(org.logoUrl)}" alt="" class="org-logo-sm">` : ''}<span class="label">${esc(org.orgName)}</span></div>
        ${org.roles.filter((r) => !r.ended).map((r) => { const [t, l] = rolePill(r); return `<div class="row" style="border:none;padding:6px 0"><div class="grow"><div class="title" style="${r.status === 'not_cleared' && !roleWaiting(r) ? 'color:#ffb3aa' : ''}">${esc(r.positionName)}</div>${r.place ? `<div class="meta">${esc(r.place)}</div>` : ''}</div>${pill(t, l)}</div>`; }).join('') || '<div class="meta">No role assigned yet</div>'}
      </div>`).join('')}
      <div class="pass-section">
        <div class="label" style="margin-bottom:4px">Verified by SportsVIA</div>
        <ul class="list">${held.length ? held.map((r) => {
          const [tone] = recordLabel(r);
          return `<li class="row">${dot(tone)}<div class="grow"><div class="title" style="font-size:13px">${esc(r.name)}</div>
            <div class="meta">${esc([r.unitCode, r.licenceNumber ? mask(r.licenceNumber) : ''].filter(Boolean).join(' · '))}</div></div>
            <div style="text-align:right"><div class="label">Expires</div><div style="font-size:13px;font-weight:700">${r.expires ? esc(new Date(r.expires + 'T00:00:00Z').toLocaleDateString('en-AU', { month: '2-digit', year: '2-digit', timeZone: 'UTC' })) : 'Never'}</div></div></li>`;
        }).join('') : '<li class="row muted small">Nothing verified yet.</li>'}</ul>
        ${s.records.some((r) => r.state === 'pending') ? `<p class="small muted">${s.records.filter((r) => r.state === 'pending').length} more awaiting verification.</p>` : ''}
      </div>
      ${training.length ? `<div class="pass-section"><div class="label" style="margin-bottom:4px">Staff training</div>
        <ul class="list">${training.map((r) => `<li class="row">${dot(recordLabel(r)[0])}<div class="grow"><div class="title" style="font-size:13px">${esc(r.name)}</div><div class="meta">Recorded by ${esc(r.recordedBy || 'your organisation')}</div></div>
          <div style="text-align:right"><div class="label">Expires</div><div style="font-size:13px;font-weight:700">${r.expires ? esc(new Date(r.expires + 'T00:00:00Z').toLocaleDateString('en-AU', { month: '2-digit', year: '2-digit', timeZone: 'UTC' })) : 'Never'}</div></div></li>`).join('')}</ul></div>` : ''}
      <div class="perf"><span></span></div>
      <div class="qr-row">
        <button class="qr" id="qr" aria-label="Show the QR code full screen"><div class="spinner" style="margin:40px auto;width:24px;height:24px"></div></button>
        <div>
          <div style="font-size:15px;font-weight:800">Scan to verify</div>
          <div class="small muted" style="margin-top:4px;line-height:1.45">Shows your live status to a coordinator. The code changes every minute, so screenshots don’t work.</div>
          <div class="live"><i></i><span id="countdown">Live</span></div>
        </div>
      </div>
    </article>
    ${o.tone === 'bad' ? `<a class="btn light block" style="margin-top:14px" href="#/">See what to fix</a>` : ''}
    ${s.overall === null ? `<p class="small muted center" style="margin-top:14px">When an organisation links with you, your role and whether you’re compliant for it will appear here.</p>` : ''}
  `, { tone: o.tone });
  loadIdCode();
  bindInstallCard();
}
let idUrl = null;
function openBigQr() {
  if (!idUrl) return;
  const o = overallInfo(me);
  const wrap = document.createElement('div');
  wrap.className = 'bigqr'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-label', 'QR code');
  wrap.innerHTML = `<div class="bigqr-name">${esc(me.person.givenName)} ${esc(me.person.familyName)}</div>
    <div class="bigqr-status ${o.tone}">${icon(o.icon, 18, 3)} ${esc(o.word)}</div>
    <div id="bigqr-code" class="live">${qrSVG(idUrl, { quiet: 3, animated: MOTION })}</div>
    <div class="bigqr-hint">The moving colours show this is a live code, not a screenshot.<br>Turn your screen brightness up. Tap anywhere to close.</div>`;
  wrap.onclick = () => wrap.remove();
  document.body.appendChild(wrap);
}

async function loadIdCode() {
  const box = document.getElementById('qr');
  if (!box) return;
  try {
    const d = await api('/id/code');
    box.innerHTML = qrSVG(d.url, { animated: MOTION });
    box.classList.add('live');
    box.onclick = () => openBigQr();
    idUrl = d.url;
    const big = document.getElementById('bigqr-code');
    if (big) big.innerHTML = qrSVG(d.url, { quiet: 3, animated: MOTION });
    let left = Math.ceil(d.expiresInMs / 1000);
    const cd = document.getElementById('countdown');
    const tick = () => {
      if (!document.getElementById('qr')) return clearInterval(idTimer);
      left--;
      if (left <= 0) { clearInterval(idTimer); return loadIdCode(); }
      cd.textContent = `Live · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    };
    clearInterval(idTimer); tick(); idTimer = setInterval(tick, 1000);
  } catch (e) {
    // No signal: a live code can't be made offline (it's signed by SportsVIA), so say so plainly
    box.innerHTML = `<div class="over">No signal</div>`;
    const cd = document.getElementById('countdown');
    if (cd) { cd.textContent = 'Not live'; cd.parentElement.classList.add('off'); }
    const hint = box.parentElement.querySelector('.small.muted');
    if (hint) hint.textContent = 'A live code needs signal. The details above are your last saved copy, not a live check. Move somewhere with signal to show a live code.';
    setTimeout(() => { if (document.getElementById('qr') && navigator.onLine) loadIdCode(); }, 15000);
  }
}

// ------------------------------------------------------------ qualifications list
function viewQuals() {
  const s = me;
  // Older certificates replaced by a newer one are kept in that qualification's history, not listed here
  const quals = s.records.filter((r) => r.kind !== 'training' && !r.replacedBy);
  const groups = [
    ['Needs action', quals.filter((r) => ['expired', 'incomplete', 'rejected', 'expiring', 'grace'].includes(r.state))],
    ['Awaiting verification', quals.filter((r) => r.state === 'pending')],
    ['Current', quals.filter((r) => ['current', 'provisional'].includes(r.state))],
    ['Staff training', s.records.filter((r) => r.kind === 'training')],
  ];
  // Desirable for your roles: not required, never blocks, shared with the organisation if you have it
  const desirable = new Map();
  for (const role of allRoles(s)) for (const q of role.requirements.filter((x) => x.level === 'desired')) {
    if (['met', 'expiring', 'grace', 'provisional', 'pending'].includes(q.result)) continue;
    const key = q.qualTypeId || q.label;
    if (!desirable.has(key)) desirable.set(key, { ...q, orgName: role.orgName, roles: [] });
    const rn = role.place ? `${role.positionName} (${role.place})` : role.positionName;
    if (!desirable.get(key).roles.includes(rn)) desirable.get(key).roles.push(rn);
  }
  const missing = attentionItems(s).filter((q) => q.result === 'missing');
  const bar = (r) => {
    if (!r.expires || r.state === 'pending') return '';
    const start = r.lastUpdateDate || r.issueDate;
    const pct = start ? Math.max(3, Math.min(100, Math.round(((Date.parse(r.expires) - Date.parse(s.today)) / ((Date.parse(r.expires) - Date.parse(start)) || 1)) * 100))) : 50;
    const [tone] = recordLabel(r);
    return `<div class="bar ${tone === 'ok' ? '' : tone === 'bad' ? 'bad' : 'warn'}" style="margin-top:6px"><span style="width:${r.state === 'expired' ? 100 : pct}%"></span></div>`;
  };
  show(`
    ${topbar('My qualifications')}
    ${s.records.length > 4 ? `<label class="field" style="margin-top:0"><span class="sr">Search your qualifications</span><input class="search" id="qs" type="search" placeholder="Search your qualifications"></label>` : ''}
    ${missing.length ? `<section class="glass card"><h2>Missing for your roles</h2><ul class="list">${missing.map(attentionRow).join('')}</ul></section>` : ''}
    ${groups.filter(([, list]) => list.length).map(([title, list]) => `
      <section class="glass card"><h2>${title}</h2><ul class="list">${list.map((r) => {
        const [tone, label] = recordLabel(r);
        return `<li data-name="${esc(r.name.toLowerCase())}"><a class="row" href="#/qual/${r.id}">${dot(tone)}<div class="grow"><div class="title">${esc(r.name)}</div>
          <div class="meta">${esc(r.kind === 'training' ? `${label} · recorded by ${r.recordedBy || 'your organisation'}` : label)}${r.expires ? ' · expires ' + fmt(r.expires) : ''}${r.updatePending ? ' · update being checked' : ''}</div>${bar(r)}</div>${icon('chev', 18)}</a></li>`;
      }).join('')}</ul></section>`).join('')}
    ${desirable.size ? `<section class="glass card"><h2>Desirable for your roles</h2>
      <p class="small muted" style="margin:0 0 4px">Not required, and they won’t stop you working. If you add them, the organisation can see them.</p>
      <ul class="list">${[...desirable.values()].map((q) => `<li class="row">${dot('none')}<div class="grow"><div class="title">${esc(q.label)}</div>
        <div class="meta">Desirable for ${esc(q.roles.join(', '))} at ${esc(q.orgName)}</div></div>
        ${q.qualKind === 'training' || q.result === 'unavailable' ? '' : `<a class="act none" href="${addLink(q)}">Add</a>`}</li>`).join('')}</ul></section>` : ''}
    ${s.records.length ? '' : `<div class="glass card center"><p>You haven’t added any qualifications yet.</p><a class="btn" href="#/add">Add your first</a></div>`}
  `);
  const qs = document.getElementById('qs');
  if (qs) qs.oninput = () => {
    const v = qs.value.trim().toLowerCase();
    for (const li of document.querySelectorAll('li[data-name]')) li.hidden = v && !li.dataset.name.includes(v);
  };
}

// Standard replies for a reviewer's note. Tap one to add it; tap again to take it out.
const REVIEW_REPLIES = [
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
const replyChips = (list) => `<div class="replies" role="group" aria-label="Standard replies"><span class="small muted">Standard replies:</span>${list.map((t) => `<button type="button" class="reply" data-reply="${esc(t)}">${esc(t.split('.')[0])}</button>`).join('')}</div>`;
function bindReplyChips(root, input) {
  for (const c of root.querySelectorAll('[data-reply]')) c.onclick = () => {
    const t = c.dataset.reply;
    const v = input.value.trim();
    input.value = v.includes(t) ? v.replace(t, '').replace(/\s{2,}/g, ' ').trim() : (v ? v + ' ' : '') + t;
    c.classList.toggle('on', input.value.includes(t));
    input.dispatchEvent(new Event('input'));
  };
}

// ------------------------------------------------------------ record detail
async function viewRecord(id) {
  const r = me.records.find((x) => x.id === id);
  if (!r) return go('#/quals');
  const [tone, label] = recordLabel(r);
  const extra = await api('/records/' + id);
  const start = r.lastUpdateDate || r.issueDate;
  let pct = null;
  if (start && r.expires) pct = Math.max(0, Math.min(100, Math.round(((Date.parse(r.expires) - Date.parse(me.today)) / ((Date.parse(r.expires) - Date.parse(start)) || 1)) * 100)));
  const trailWords = { submitted: 'Submitted by you', verified: 'Verified by SportsVIA', provisional: 'Accepted provisionally by SportsVIA', rejected: 'Not accepted by SportsVIA', withdrawn: 'Withdrawn', org_approved: 'Approved', org_rejected: 'Not approved', document_viewed: 'Document viewed', document_cropped: 'Photo cropped' };
  const svPill = { submitted: ['info', 'Checking'], verified: ['ok', 'Verified'], provisional: ['warn', 'Provisional'], rejected: ['bad', 'Not accepted'] }[r.status] || ['none', r.status];
  const orgPill = { approved: ['ok', 'Approved'], rejected: ['bad', 'Not approved'], pending: ['info', 'Waiting'] };
  // Earlier certificates of this qualification (only shown on the current one)
  const prev = r.replacedBy ? [] : me.records.filter((x) => x.qualTypeId === r.qualTypeId && x.id !== r.id && x.replacedBy).sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
  const canUpdate = r.source !== 'organisation' && !r.replacedBy && !r.updatePending && ['verified', 'provisional'].includes(r.status);
  show(`
    ${topbar(r.name, '#/quals')}
    <div class="banner ${tone}" role="status"><span class="badge">${icon(toneIcon[tone], 26, 3)}</span>
      <div><div class="word" style="font-size:22px">${esc(label)}</div><div class="sub">${r.expires ? (r.state === 'expired' ? 'Expired ' : 'Valid until ') + fmt(r.expires) : r.state === 'pending' ? 'We’ll let you know once it’s checked' : 'Does not expire'}</div></div></div>
    ${r.replacedBy ? `<div class="notice upd"><strong>Replaced by a newer certificate.</strong> This one is kept as history. <a href="#/qual/${esc(r.replacedBy.id)}">See the current one</a></div>` : ''}
    ${r.updatePending ? `<div class="notice upd"><strong>Update being checked.</strong> This certificate keeps counting until SportsVIA checks the new one. <a href="#/qual/${esc(r.updatePending)}">See the update</a></div>` : ''}
    ${r.state === 'rejected' && r.reviewNote ? `<div class="error"><strong>Why:</strong> ${esc(r.reviewNote)}<br><a class="btn block" style="margin-top:10px" href="#/add?type=${encodeURIComponent(r.qualTypeId)}">Submit again</a></div>` : ''}
    ${pct !== null && r.state !== 'pending' ? `<div class="glass card"><div style="display:flex;justify-content:space-between;font-size:13px"><strong>Validity</strong><span class="muted">${r.daysLeft != null && r.daysLeft >= 0 ? r.daysLeft + ' days left' : ''}</span></div>
      <div class="bar ${tone === 'ok' ? '' : tone === 'bad' ? 'bad' : 'warn'}"><span style="width:${pct}%"></span></div>
      <div style="display:flex;justify-content:space-between" class="small muted"><span>${fmt(start)}</span><span>${fmt(r.expires)}</span></div></div>` : ''}
    ${r.source === 'organisation' ? `<section class="glass card"><h2>Staff training</h2><ul class="list">
      <li class="row"><div class="grow"><div class="title">Recorded by ${esc(r.recordedBy || 'your organisation')}</div><div class="meta">${r.reviewNote ? esc(r.reviewNote) : 'Training delivered by your organisation'}</div></div>${pill('ok', 'Completed')}</li></ul></section>` : `<section class="glass card"><h2>Checks</h2><ul class="list">
      <li class="row"><div class="grow"><div class="title">SportsVIA</div><div class="meta">Checks the document is genuine and the details are right</div></div>${pill(...svPill)}</li>
      ${r.approvals.map((a) => `<li class="row"><div class="grow"><div class="title">${esc(a.orgName)}</div><div class="meta">${a.note ? esc(a.note) : 'Approves it for your role there'}</div></div>${pill(...orgPill[a.decision])}</li>`).join('')}
    </ul></section>`}
    <section class="glass card"><h2>Details</h2><ul class="list">
      ${[['Qualification', r.name + (r.unitCode ? ` (${r.unitCode})` : '')], ['Card / certificate number', r.licenceNumber], ['Provider', r.provider],
        [r.source === 'organisation' ? 'Completed' : 'Issued / completed', fmt(r.issueDate)], ['Most recent update', fmt(r.lastUpdateDate)], ['Expiry printed', fmt(r.expiryDate)], ['Membership expires', fmt(r.membershipExpiry)]]
        .filter(([, v]) => v).map(([k, v]) => `<li class="row"><div class="grow"><div class="meta">${esc(k)}</div><div class="title">${esc(v)}</div></div></li>`).join('')}
    </ul></section>
    ${r.source === 'organisation' ? '' : `<section class="glass card"><h2>Evidence</h2>
      <div class="doc-grid">${extra.documents.map((d) => d.content_type.startsWith('image/') && d.content_type !== 'image/heic' && d.content_type !== 'image/heif'
        ? `<a class="doc-img" href="/api/documents/${d.id}" target="_blank" rel="noopener" data-doc="${esc(d.id)}" aria-label="Open ${esc(d.filename)}"><img src="/api/documents/${d.id}" alt="Evidence: ${esc(d.filename)}" loading="lazy"></a>`
        : `<a class="doc-link" href="/api/documents/${d.id}" target="_blank" rel="noopener" data-doc="${esc(d.id)}">${icon('doc', 16)} ${esc(d.filename)}</a>`).join('') || '<p class="muted small">No files</p>'}</div>
      ${r.status === 'submitted' && extra.documents.some((d) => d.content_type.startsWith('image/')) ? '<p class="small muted" style="margin:8px 0 0">Tap a photo to view it. You can crop or rotate it while it’s waiting to be checked.</p>' : ''}
    </section>`}
    ${extra.trail.length ? `<section class="glass card"><h2>History</h2><ul class="list">
      ${extra.trail.filter((t) => t.action !== 'sportsvia_overturned').map((t) => `<li class="row">${dot(['rejected', 'org_rejected'].includes(t.action) ? 'bad' : ['submitted', 'document_viewed'].includes(t.action) ? 'info' : 'ok')}<div class="grow"><div class="title">${esc((trailWords[t.action] || t.action) + (t.orgName ? ' by ' + t.orgName : t.detail?.by === 'sportsvia' ? ' by SportsVIA' : ''))}</div>
        <div class="meta">${esc(new Date(t.at.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }))}${t.detail?.note ? ' · ' + esc(t.detail.note) : ''}</div></div></li>`).join('')}
    </ul></section>` : ''}
    ${r.status === 'submitted' ? `<button class="btn ghost block" id="withdraw" style="margin-top:14px">Withdraw this submission</button>` : ''}
    ${prev.length ? `<section class="glass card"><h2>Previous certificates</h2><ul class="list">${prev.map((p) => `<li><a class="row" href="#/qual/${p.id}">${dot('none')}<div class="grow"><div class="title">${esc(p.licenceNumber ? 'No. ' + p.licenceNumber : 'Certificate')} · obtained ${esc(fmt(p.issueDate) || '—')}</div>
      <div class="meta">${p.expires ? 'Expiry ' + esc(fmt(p.expires)) + ' · ' : ''}${p.status === 'rejected' ? 'Not accepted' : 'Replaced'}</div></div>${icon('chev', 18)}</a></li>`).join('')}</ul></section>` : ''}
    ${canUpdate ? `<a class="btn ${['expiring', 'grace', 'expired'].includes(r.state) ? '' : 'ghost'} block" style="margin-top:14px" href="#/add?type=${encodeURIComponent(r.qualTypeId)}&replaces=${encodeURIComponent(r.id)}">${icon('plus', 16)} Update with a new ${r.state === 'expired' || r.state === 'expiring' || r.state === 'grace' ? 'certificate (renewal)' : 'certificate'}</a>
      <p class="small muted center" style="margin:6px 0 0">Got a newer one? It becomes current once it’s checked. This one is kept in its history.</p>` : ''}
  `);
  bindDocs(app, extra.documents, { canCrop: r.status === 'submitted' });
  const w = document.getElementById('withdraw');
  if (w) w.onclick = async () => {
    if (!(await confirmSheet({ title: 'Withdraw this submission?', text: 'It hasn’t been checked yet. You can upload it again later.', ok: 'Withdraw', danger: true }))) return;
    await api('/records/' + id, { method: 'DELETE' }); await refresh(); toast('Submission withdrawn', 'none'); go('#/quals');
  };
}

// Evidence files open in a pop-up. canCrop lets the person crop / rotate a photo, which
// replaces the stored copy (SportsVIA keeps the original upload).
function bindDocs(root, docs, { canCrop = false } = {}) {
  for (const a of root.querySelectorAll('[data-doc]')) {
    a.onclick = (e) => {
      e.preventDefault();
      const d = docs.find((x) => x.id === a.dataset.doc);
      const type = d.content_type || d.contentType;
      openViewer({ src: a.querySelector('img')?.src || `/api/documents/${d.id}`, filename: d.filename, contentType: type, size: d.size_bytes,
        onCrop: canCrop ? async (blob) => {
          const fd = new FormData();
          fd.append('file', blob, 'crop.jpg');
          const res = await api(`/documents/${d.id}/crop`, { method: 'POST', body: fd });
          const src = `/api/documents/${d.id}?v=${Date.now()}`;
          for (const img of root.querySelectorAll(`[data-doc="${d.id}"] img`)) img.src = src;
          Object.assign(d, { size_bytes: res.size, filename: res.filename, content_type: 'image/jpeg', contentType: 'image/jpeg' });
          toast('Photo updated');
          return src;
        } : null });
    };
  }
}

// What the automated assistant read from the photo (a suggestion only; the reviewer decides)
function autoReadBox(a) {
  if (!a?.fields) return '';
  const f = a.fields, d = (x) => (x ? x.split('-').reverse().join('/') : '—');
  const issues = [...(a.flags || []).map((x) => x.text), ...(a.differences || [])];
  return `<div class="readnote ${issues.length ? 'warn' : ''}"><p><b>Automated read of the photo</b></p>
    <p class="small">${esc([f.holderName, f.qualification, f.number, f.provider].filter(Boolean).join(' · ') || 'Nothing read')}${f.issued || f.expires ? ` · issued ${d(f.issued)} · expires ${d(f.expires)}` : ''}</p>
    ${issues.length ? `<ul>${issues.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="small">Matches what was entered.</p>'}</div>`;
}

// ------------------------------------------------------------ add a qualification
async function viewAdd(typeId, replacesId = null) {
  if (!types) types = await api('/qualification-types');
  if (!typeId) return viewPicker();
  const t = types.find((x) => x.id === typeId);
  if (!t) return go('#/add');
  // Updating an earlier certificate: the new one becomes current once it's checked
  const old = replacesId ? me.records.find((r) => r.id === replacesId && r.qualTypeId === t.id) : null;
  const wwcc = !!t.wwccState;
  const autoYears = t.expiryType === 'years_from_issue' ? t.expiryYears : null;
  const showExpiry = ['years_from_issue', 'annual_update', 'org_managed_annual'].includes(t.expiryType);
  const providerField = t.approvedProviders
    ? `<label class="field">Provider <span class="req">required</span><select name="provider" required><option value="">Choose…</option>${t.approvedProviders.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>`
    : `<label class="field">Training provider <span class="hint">optional</span><input name="provider" maxlength="120" placeholder="e.g. Royal Life Saving Society"></label>`;
  const expiryText = { years_from_issue: `Valid for ${t.expiryYears} year${t.expiryYears === 1 ? '' : 's'} from the date you obtained it.`, annual_update: 'Needs an annual update.',
    calendar_annual: 'A new edition is released each December.', membership_annual: `Stays current while your ${t.needsMembership} membership is current.`,
    while_parent_current: `Valid while your ${t.parentName || 'main licence'} is current.`, org_managed_annual: 'Renewed each year.', none: 'Does not expire.' }[t.expiryType] || '';
  const docsNeeded = Math.max(1, t.evidenceDocuments || 1);
  show(`
    ${topbar(old ? 'Update qualification' : 'Add a qualification', old ? `#/qual/${old.id}` : t.wwccState ? '#/add?wwcc=1' : '#/add')}
    <div class="glass card"><div class="title" style="font-size:17px;font-weight:800">${esc(t.name)}</div>
      <div class="small muted" style="margin-top:4px">${esc([t.unitCode, expiryText].filter(Boolean).join(' · '))}</div>
      ${old ? `<div class="notice upd"><strong>Updating your certificate.</strong> Your current one${old.expires ? ` (expires ${esc(fmt(old.expires))})` : ''} keeps counting until SportsVIA checks this new one. Then this becomes current, and the old one is kept in its history.</div>` : ''}
      ${t.wwccState === 'QLD' ? '<p class="small muted" style="margin:8px 0 0">Queensland Blue Card. SportsVIA checks it on the official Blue Card Services validity checker, and your organisation links it in the Blue Card portal.</p>' : ''}</div>
    <form class="glass card addform" id="f" novalidate>
      <div class="step"><span class="sn">1</span><div><div class="st-t">Attach your ${esc(wwcc ? 'card' : 'certificate')}</div><div class="st-s">${esc(t.evidence)}${docsNeeded > 1 ? ` (${docsNeeded} files)` : ''}</div></div></div>
      <div class="pick3">
        <label class="pickbtn">${icon('camera', 24)}<span>Take a photo</span><input type="file" accept="image/*" capture="environment" data-pick></label>
        <label class="pickbtn">${icon('image', 24)}<span>Choose a photo</span><input type="file" accept="image/*" multiple data-pick></label>
        <label class="pickbtn">${icon('doc', 24)}<span>Attach a file</span><input type="file" accept="application/pdf,image/*" multiple data-pick></label>
      </div>
      <div class="thumbs" id="files"></div>
      <div id="readbox"></div><input type="hidden" name="readId">
      <div class="step"><span class="sn">2</span><div><div class="st-t">Check the details</div><div class="st-s">${'Photos are read automatically to fill these in where possible.'}</div></div></div>
      <label class="field">${wwcc ? 'Card number <span class="req">required</span>' : 'Certificate number <span class="hint">optional</span>'}<input name="licenceNumber" maxlength="40" autocomplete="off" ${wwcc ? 'required' : ''} placeholder="${wwcc ? 'e.g. 1234567/1' : ''}"></label>
      <div class="${showExpiry ? 'two' : ''}">
        <label class="field">Date obtained <span class="req">required</span><input type="date" name="issueDate" required max="${me.today}"></label>
        ${showExpiry ? `<label class="field">Expiry date <span class="hint" id="exphint">${autoYears ? 'fills in automatically' : 'if printed on it'}</span><input type="date" name="expiryDate"></label>` : ''}
      </div>
      ${autoYears ? `<p class="small muted" id="expnote" style="margin:-4px 0 6px" hidden></p>` : ''}
      ${t.expiryType === 'annual_update' ? `<label class="field">Date of most recent annual update<input type="date" name="lastUpdateDate" max="${me.today}"></label>` : ''}
      ${t.expiryType === 'membership_annual' ? `<label class="field">${esc(t.needsMembership)} membership expires <span class="req">required</span><input type="date" name="membershipExpiry" required></label>` : ''}
      ${providerField}
      ${t.allowsProvisional ? `<label class="check"><input type="checkbox" id="prov"> I have an approval email, but my card hasn’t arrived yet. I’ve attached the email.</label>` : ''}
      <label class="field">Anything else we should know? <span class="hint">optional</span><textarea name="note" rows="2" maxlength="500"></textarea></label>
      <div class="notice submit-note">
        <p>${icon('shield', 15)} <span>This qualification will be reviewed by SportsVIA and automated assistants. It will also be seen by any organisation linked to your profile that needs it for a role.</span></p>
        <p>${icon('check', 15)} <span><strong>You’re responsible for what you enter.</strong> SportsVIA checks uploads, but it’s up to you to make sure the information is correct, and you remain responsible for your own compliance.</span></p>
        <p>${icon('lock', 15)} <span>By submitting, you agree to share this information with SportsVIA in line with our <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</span></p>
      </div>
      <ul class="checklist" id="chk"></ul>
      <button class="btn block" id="go" style="margin-top:10px">${old ? 'Agree and submit update' : 'Agree and submit'}</button>
      <div id="out"></div>
    </form>`);
  const f = document.getElementById('f');
  let chosen = [];
  const drawFiles = () => {
    const box = document.getElementById('files');
    box.querySelectorAll('img').forEach((img) => URL.revokeObjectURL(img.src));
    box.innerHTML = chosen.map((file, i) => `<div class="thumb">
      ${file.type.startsWith('image/') ? `<img src="${URL.createObjectURL(file)}" alt="" data-v="${i}">` : `<div class="thumb-doc">${icon('doc', 26)}<span>${esc(file.name)}</span></div>`}
      ${file.type.startsWith('image/') && !/hei[cf]/.test(file.type) ? `<button type="button" class="thumb-edit" data-v="${i}">Crop</button>` : ''}
      <button type="button" class="thumb-x" data-i="${i}" aria-label="Remove ${esc(file.name)}">${icon('x', 14, 3)}</button></div>`).join('');
    box.querySelectorAll('[data-v]').forEach((el) => { el.onclick = () => {
      const i = Number(el.dataset.v), file = chosen[i];
      openViewer({ src: box.querySelector(`img[data-v="${i}"]`).src, filename: file.name, contentType: file.type, size: file.size,
        onCrop: async (blob) => { chosen[i] = new File([blob], file.name.replace(/\.[a-z0-9]+$/i, '') + '.jpg', { type: 'image/jpeg' }); drawFiles(); } });
    }; });
    box.querySelectorAll('img').forEach((img) => { img.onerror = () => { img.replaceWith(Object.assign(document.createElement('div'), { className: 'thumb-doc', textContent: 'Photo' })); }; });
    box.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => { chosen.splice(Number(b.dataset.i), 1); drawFiles(); }; });
    check();
  };
  // What's still needed before it can be submitted
  const check = () => {
    const items = [
      [chosen.length >= 1, chosen.length ? `${chosen.length} file${chosen.length === 1 ? '' : 's'} attached` : 'Attach a photo or file'],
      ...(wwcc ? [[!!f.licenceNumber.value.trim(), 'Card number']] : []),
      [!!f.issueDate.value, 'Date obtained'],
      ...(t.approvedProviders ? [[!!f.provider.value, 'Provider']] : []),
      ...(t.expiryType === 'membership_annual' ? [[!!f.membershipExpiry.value, 'Membership expiry']] : []),
    ];
    const ok = items.every(([done]) => done);
    document.getElementById('chk').innerHTML = ok ? '' : items.map(([done, label]) => `<li class="${done ? 'done' : ''}">${icon(done ? 'check' : 'dots', 14, 3)} ${esc(label)}</li>`).join('');
    document.getElementById('go').disabled = !ok;
    return ok;
  };
  f.addEventListener('input', check); f.addEventListener('change', check);
  // Expiry fills in from the date obtained (e.g. CPR: 1 year), unless they've typed their own
  let expTouched = false;
  if (autoYears && f.expiryDate) {
    f.expiryDate.addEventListener('input', () => { expTouched = true; });
    f.issueDate.addEventListener('change', () => {
      const v = f.issueDate.value; if (!v || expTouched) return;
      const d = new Date(v + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + autoYears); d.setUTCDate(d.getUTCDate() - 1);
      f.expiryDate.value = d.toISOString().slice(0, 10);
      const n = document.getElementById('expnote');
      if (n) { n.hidden = false; n.textContent = `Filled in: ${autoYears} year${autoYears === 1 ? '' : 's'} after the date obtained. Change it if your ${wwcc ? 'card' : 'certificate'} shows a different date.`; }
    });
  }
  // Read the first photo and suggest the details. Only empty fields are filled; the person checks them.
  let readStarted = false;
  const readPhoto = async (file) => {
    readStarted = true;
    const box = document.getElementById('readbox');
    box.innerHTML = `<div class="readnote busy"><span class="spin"></span> Reading your photo…</div>`;
    try {
      const fd = new FormData();
      fd.append('qualTypeId', t.id);
      fd.append('file', await toJpeg(file, 1280));
      const r = await api('/records/read', { method: 'POST', body: fd });
      if (!r.available) { box.innerHTML = ''; return; }
      const filled = [];
      const put = (name, value) => {
        const el = f.elements[name];
        if (!el || !value || el.value) return;
        if (el.tagName === 'SELECT') {
          const want = value.toLowerCase();
          const opt = [...el.options].find((o) => o.value && (want.includes(o.value.toLowerCase()) || o.value.toLowerCase().includes(want)));
          if (!opt) return; el.value = opt.value;
        } else if (el.type === 'date') {
          if ((el.max && value > el.max) || (el.min && value < el.min)) return; el.value = value;
        } else el.value = value.slice(0, Number(el.maxLength) > 0 ? Number(el.maxLength) : 200);
        el.closest('.field')?.classList.add('autofilled'); filled.push(name);
        el.addEventListener('input', () => el.closest('.field')?.classList.remove('autofilled'), { once: true });
      };
      if (r.fields) {
        put('licenceNumber', r.fields.number); put('issueDate', r.fields.issued); put('expiryDate', r.fields.expires); put('provider', r.fields.provider);
        f.elements.readId.value = r.readId || '';
        // A printed expiry wins; otherwise work it out from the date obtained
        if (filled.includes('expiryDate')) expTouched = true;
        else if (filled.includes('issueDate')) f.issueDate.dispatchEvent(new Event('change'));
        check();
      }
      const flags = (r.flags || []).map((x) => `<li>${esc(x.text)}</li>`).join('');
      box.innerHTML = filled.length || flags ? `<div class="readnote ${flags ? 'warn' : ''}">
        ${filled.length ? `<p>${icon('check', 15)} <span>We filled in ${filled.length === 1 ? 'a detail' : 'some details'} from your photo (highlighted). <b>Please check they’re right</b> before you submit.</span></p>` : ''}
        ${flags ? `<ul>${flags}</ul><p class="small">If that looks wrong, check you’ve chosen the right photo. You can still submit, and SportsVIA will look at it.</p>` : ''}</div>` : '';
    } catch { box.innerHTML = ''; }
  };
  for (const input of f.querySelectorAll('[data-pick]')) input.onchange = () => {
    const before = chosen.length;
    chosen = [...chosen, ...input.files].slice(0, 3);
    const firstPhoto = chosen.find((x) => /^image\//.test(x.type));
    if (firstPhoto && !readStarted) readPhoto(firstPhoto);
    if (before + input.files.length > 3) toast('Up to 3 files per qualification', 'warn');
    input.value = '';
    drawFiles();
  };
  check();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const out = document.getElementById('out'); out.innerHTML = '';
    if (!check()) { out.innerHTML = '<div class="error">Please finish the items above.</div>'; return; }
    const btn = document.getElementById('go');
    btn.disabled = true; btn.textContent = 'Preparing…';
    const fd = new FormData(f);
    for (const file of chosen) fd.append('files', await toJpeg(file));
    fd.append('qualTypeId', t.id);
    if (old) fd.append('replaces', old.id);
    const prov = document.getElementById('prov');
    if (prov?.checked) fd.set('note', ('Approval email – card not yet received. ' + (fd.get('note') || '')).trim());
    btn.textContent = 'Uploading…';
    try {
      const r = await api('/records', { method: 'POST', body: fd });
      await refresh(); toast(old ? 'Update submitted. Your current one counts until it’s checked.' : 'Submitted. SportsVIA will check it soon.'); go('#/qual/' + r.id);
    } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; btn.disabled = false; btn.textContent = old ? 'Agree and submit update' : 'Agree and submit'; }
  };
}

// Photos are converted to JPEG (max 2000px) before upload: smaller files, and
// they can be placed straight into organisation PDF reports. PDFs are kept as-is.
async function toJpeg(file, max = 2000) {
  if (!file.type.startsWith('image/')) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return file; } // e.g. HEIC on a browser that can't read it: upload the original
}

function viewPicker() {
  const needed = attentionItems(me).filter((q) => q.result !== 'pending');
  const neededIds = new Set(needed.flatMap((q) => q.options ? q.options.map((o) => o.qualTypeId) : [q.qualTypeId]).filter(Boolean));
  const byCat = {};
  const WWCC = { id: '__wwcc', name: 'Working with Children Check', category: 'Child safety', search: 'working with children check wwcc blue card' };
  for (const t of types) if (!t.wwccState) (byCat[t.category] ||= []).push(t);
  if (types.some((t) => t.wwccState)) (byCat[WWCC.category] ||= []).unshift(WWCC);
  const item = (t) => t === WWCC
    ? `<a class="pick" href="#/add?wwcc=1" data-name="${esc(WWCC.search)}"><div class="grow"><div class="title">${esc(WWCC.name)}</div><div class="meta">Choose your state: QLD Blue Card and more</div></div>${icon('chev', 18)}</a>`
    : `<a class="pick" href="#/add?type=${encodeURIComponent(t.id)}" data-name="${esc(t.name.toLowerCase())}">
    <div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${esc(t.unitCode || t.category)}</div></div>${icon('chev', 18)}</a>`;
  const popular = [WWCC, ...['cpr', 'first_aid', 'swim_teacher', 'pool_lifeguard'].map((id) => types.find((t) => t.id === id))].filter(Boolean).slice(0, 4);
  const short = { __wwcc: 'Working with Children Check', cpr: 'CPR', first_aid: 'First Aid', swim_teacher: 'Swim Teacher Licence', pool_lifeguard: 'Pool Lifeguard' };
  show(`
    ${topbar('Add a qualification')}
    <div class="quick">${popular.map((t) => `<a class="quick-tile glass" href="${t === WWCC ? '#/add?wwcc=1' : `#/add?type=${encodeURIComponent(t.id)}`}"><span class="dot ok">${icon('plus', 12, 3.4)}</span><strong>${esc(short[t.id] || t.name)}</strong><span class="meta">${esc(t === WWCC ? 'Choose your state' : t.unitCode || t.category)}</span></a>`).join('')}</div>
    <label class="field"><span class="sr">Search</span><input class="search" id="q" type="search" placeholder="Search all ${types.length}, e.g. Tennis or Triathlon"></label>
    <div class="chips" role="group" aria-label="Filter by category"><button class="chip-f on" data-cat="">All</button>${Object.keys(byCat).sort().map((c) => `<button class="chip-f" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div id="list">
      ${neededIds.size ? `<div class="label group-title">Needed for your roles</div>${types.filter((t) => neededIds.has(t.id)).map(item).join('')}` : ''}
      ${Object.keys(byCat).sort().map((c) => `<div class="cat" data-cat="${esc(c)}"><div class="label group-title">${esc(c)}</div>${byCat[c].map(item).join('')}</div>`).join('')}
    </div>`);
  const q = document.getElementById('q');
  let cat = '';
  const apply = () => {
    const v = q.value.trim().toLowerCase();
    for (const el of document.querySelectorAll('#list .pick')) el.hidden = !!v && !el.dataset.name.includes(v);
    for (const el of document.querySelectorAll('#list .group-title')) el.hidden = !!v;
    for (const el of document.querySelectorAll('#list .cat')) el.hidden = !!cat && el.dataset.cat !== cat;
    const needed = document.querySelector('#list > .label');
    if (needed) { needed.hidden = !!v || !!cat; let n = needed.nextElementSibling; while (n && n.classList.contains('pick')) { n.hidden = needed.hidden; n = n.nextElementSibling; } }
  };
  q.oninput = apply;
  for (const b of document.querySelectorAll('.chip-f')) b.onclick = () => {
    cat = b.dataset.cat;
    document.querySelectorAll('.chip-f').forEach((x) => x.classList.toggle('on', x === b));
    apply();
  };
}

const BC_CHECKER = 'https://www.qld.gov.au/law/laws-regulated-industries-and-accountability/queensland-laws-and-regulations/regulated-industries-and-licensing/blue-card/organisations/valid';
// Working with Children Checks are different in each state: choose the state first
const STATES = [['QLD', 'Queensland', 'Blue Card'], ['NSW', 'New South Wales', 'Working with Children Check'], ['VIC', 'Victoria', 'Working with Children Check'],
  ['SA', 'South Australia', 'Working with Children Check'], ['WA', 'Western Australia', 'Working with Children Check'], ['TAS', 'Tasmania', 'Registration to Work with Vulnerable People'],
  ['ACT', 'Australian Capital Territory', 'Working with Vulnerable People registration'], ['NT', 'Northern Territory', 'Working with Children Clearance (Ochre Card)']];
async function viewWwcc() {
  if (!types) types = await api('/qualification-types');
  const short = (t) => t.name.replace(/^Working with Children Check\s*/i, '').replace(/\s*–\s*QLD Blue Card$/, '').replace(/[()]/g, '') || t.name;
  show(`
    ${topbar('Working with Children Check', '#/add')}
    <p class="small muted" style="margin:0 4px 12px">Each state has its own check. Choose the state that issued yours.</p>
    ${STATES.map(([code, name, card]) => {
      const ts = types.filter((t) => t.wwccState === code);
      return `<div class="glass card wwcc-state ${ts.length ? '' : 'soon'}"><div class="title" style="font-weight:800">${esc(name)} <span class="meta">· ${esc(card)}</span></div>
        ${ts.length ? `<div class="wwcc-opts">${ts.map((t) => `<a class="btn ghost" href="#/add?type=${encodeURIComponent(t.id)}">${esc(short(t))}</a>`).join('')}</div>
          ${code === 'QLD' ? '<p class="small muted" style="margin:8px 0 0">Your organisation links your Blue Card in the Blue Card Services portal, so they’re told if anything changes.</p>' : ''}`
          : '<div class="meta" style="margin-top:4px">Coming soon. Ask your organisation, or contact SportsVIA, if you need it now.</div>'}</div>`;
    }).join('')}`);
}

// ------------------------------------------------------------ organisations
function viewOrgs() {
  const s = me;
  show(`
    ${topbar('My organisations', '#/me')}
    ${s.invitations.map(invitationCard).join('')}
    ${s.organisations.map((org) => `<section class="glass card org-card" style="${org.accent ? `--org-accent:${esc(org.accent)}` : ''}">
      <div class="org-head">${org.logoUrl ? `<img src="${esc(org.logoUrl)}" alt="${esc(org.orgName)} logo" class="org-logo-lg">` : `<span class="org-logo-lg mono">${esc(org.orgName.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span>`}
        <div class="grow"><h2 style="margin:0">${esc(org.orgName)}</h2><div class="meta">Linked since ${esc(fmt((org.since || '').slice(0, 10)))}</div></div></div>
      ${org.roles.filter((r) => !r.ended).map((r) => { const [t, l] = ROLE_PILL[r.status]; return `<div class="row"><div class="grow"><div class="title">${esc(r.positionName)}</div><div class="meta">${esc(r.place || r.department)} · since ${fmt(r.startDate)}</div></div>${pill(t, l)}</div>`; }).join('') || '<p class="meta">No role assigned yet</p>'}
      <p class="small muted">They can see: ${esc(org.visibleQualTypes.map((id) => s.records.find((x) => x.qualTypeId === id)?.name).filter(Boolean).join(', ') || 'nothing yet')}.</p>
      <button class="link-btn" data-leave="${esc(org.membershipId)}">Unlink from ${esc(org.orgName)}</button>
    </section>`).join('')}
    ${!s.organisations.length && !s.invitations.length ? `<div class="glass card center"><p>You’re not linked to any organisation.</p><p class="small muted">When a club, school or employer invites your email address, the invitation appears here. You choose whether to accept.</p></div>` : ''}`);
  bindInvitations();
  for (const b of document.querySelectorAll('[data-leave]')) b.onclick = async () => {
    if (!(await confirmSheet({ title: 'Unlink from this organisation?', text: 'Your roles there will end and they won’t see anything new. They keep copies of what they’ve already approved for 7 years.', ok: 'Unlink', danger: true }))) return;
    await api(`/memberships/${b.dataset.leave}/leave`, { method: 'POST' }); await refresh(); types = null; toast('Unlinked', 'none'); render();
  };
}

// ------------------------------------------------------------ profile
// What this person is in SportsVIA, shown under their name: their access to run
// organisations (or parts of them), or otherwise the roles they hold as staff.
const KIND_WORD = { site: 'Site', sport: 'Sport', club: 'Club' };
const ACCESS_WORD = { owner: 'owner', admin: 'admin', approver: 'approver' };
function myRoleBadges(orgAccess) {
  const badges = [];
  if (me.person.isAdmin || me.person.adminStep) badges.push(['god', 'SportsVIA admin']);
  for (const o of orgAccess) {
    const level = o.unitKind ? KIND_WORD[o.unitKind] : 'Organisation';
    badges.push(['admin', `${level} ${ACCESS_WORD[o.role]} · ${o.scopeName || o.name}`]);
  }
  return badges.map(([k, t]) => `<span class="role-badge ${k}">${esc(t)}</span>`).join('');
}
function viewProfile() {
  const p = me.person;
  show(`
    <div class="topbar"><h1 style="text-align:left;font-size:24px;font-weight:800">Me</h1></div>
    <section class="glass card" style="display:flex;gap:14px;align-items:center"><span class="avatar" style="width:58px;height:58px;font-size:20px">${initials(p)}</span>
      <div style="flex:1"><div style="font-size:18px;font-weight:800">${esc(p.givenName)} ${esc(p.familyName)}</div><div class="small muted">ID ${esc(p.publicId)}</div>
        <div class="role-badges" id="myroles">${myRoleBadges([])}</div></div></section>
    <div id="portalbtn"></div>
    <section class="glass card" id="details">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">Your details</h2><button class="link-btn" id="editname">Edit</button></div>
      <ul class="list">
        <li class="row"><div class="grow"><div class="meta">Name</div><div class="title">${esc(p.givenName)} ${esc(p.familyName)}</div></div></li>
        <li class="row"><div class="grow"><div class="meta">Mobile</div><div class="title">${p.phone ? esc(p.phone) : '<span class="muted">Not added</span>'}</div></div></li>
        <li class="row"><div class="grow"><div class="meta">Email (used to sign in)</div><div class="title">${esc(p.email)}</div></div></li>
      </ul>
    </section>
    <form class="glass card" id="namef" hidden>
      <h2>Edit your details</h2>
      <div class="two"><label class="field">First name<input name="g" required autocomplete="given-name" value="${esc(p.givenName)}"></label>
      <label class="field">Last name<input name="f" required autocomplete="family-name" value="${esc(p.familyName)}"></label></div>
      <label class="field">Mobile <span class="hint">optional</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0412 345 678" value="${esc(p.phone || '')}"></label>
      <p class="small muted">Use the name on your Blue Card and certificates. Organisations you’re linked to can see your mobile number so they can contact you.</p>
      <div class="two"><button type="button" class="btn ghost" id="cancelname">Cancel</button><button class="btn">Save</button></div><div id="nameout"></div>
    </form>
    <section class="glass card"><h2>Email reminders</h2>
      <label class="switch-row"><div class="grow"><div class="title">Remind me before things expire</div>
        <div class="meta">30, 7 and 3 days before, on the day, then every 3 days until renewed. Organisations you work for can still send you a reminder.</div></div>
        <input type="checkbox" class="switch" id="remsw" ${me.person.emailReminders ? 'checked' : ''} aria-label="Email reminders"></label>
    </section>
    <section class="glass card"><h2>Your data</h2>
      <p class="small muted" style="margin:0 0 6px">Your passport is stored by you. Organisations you link to see only what their roles need, and keep copies of what they review for 7 years after you leave.</p>
      <ul class="list">${isInstalled() ? '' : `<li><button class="row link-row" id="getapp"><div class="grow"><div class="title">Get the app</div><div class="meta">How to add SportsVIA to your home screen</div></div>${icon('chev', 18)}</button></li>`}<li><button class="row link-row" id="readnotice"><div class="grow"><div class="title">How your information is stored and shared</div><div class="meta">${me.person.dataNoticeAt ? `Agreed ${esc(fmt(me.person.dataNoticeAt.slice(0, 10)))}` : 'Not agreed yet'}</div></div>${icon('chev', 18)}</button></li>
        <li><a class="row" href="/privacy.html"><div class="grow"><div class="title">Privacy Policy</div><div class="meta">Version 1 · 3 December 2026</div></div>${icon('chev', 18)}</a></li>
        <li><a class="row" href="/api/me/export" download><div class="grow"><div class="title">Download my data</div><div class="meta">A zip file with your details, qualifications, organisations and uploaded documents</div></div>${icon('chev', 18)}</a></li>
        <li><button class="row link-row" id="closeacct"><div class="grow"><div class="title" style="color:#ff9b90">Close my account</div><div class="meta">Deletes your passport. Organisations keep what they’ve reviewed.</div></div>${icon('chev', 18)}</button></li></ul>
    </section>
    <section class="glass card"><ul class="list">
      <li><a class="row" href="#/orgs">${me.organisations.filter((o) => o.logoUrl).slice(0, 3).map((o) => `<img src="${esc(o.logoUrl)}" alt="" class="org-logo-sm">`).join('')}<div class="grow"><div class="title">My organisations</div><div class="meta">${esc(me.organisations.map((o) => o.orgName).join(', ') || 'Not linked to any organisation')}${me.invitations.length ? ` · ${me.invitations.length} invitation` : ''}</div></div>${icon('chev', 18)}</a></li>
      ${p.isAdmin || p.adminStep ? `<li><a class="row" href="#/admin"><div class="grow"><div class="title">Verification queue</div><div class="meta">${p.adminStep ? 'Needs your two-step code' : 'SportsVIA verifier'}</div></div>${icon('chev', 18)}</a></li>` : ''}
    </ul></section>
    <button class="btn ghost block" id="out" style="margin-top:14px">Sign out</button>
    <p class="center small muted" style="margin-top:18px">${esc(config.appName || 'SportsVIA Passport')} · v${esc(config.version || '')}</p>`);
  document.getElementById('readnotice').onclick = () => dataNoticeSheet();
  document.getElementById('getapp')?.addEventListener('click', installSheet);
  document.getElementById('closeacct').onclick = () => {
    show(`${topbar('Close my account', '#/me')}
      <section class="glass card">
        <p style="margin-top:0"><b>This can’t be undone.</b> Closing your account:</p>
        <ul class="small" style="padding-left:18px;line-height:1.6">
          <li>deletes your passport, and the qualifications and documents no organisation has reviewed</li>
          <li>ends your links with ${esc(me.organisations.map((o) => o.orgName).join(', ') || 'any organisations')} and declines any invitations</li>
          <li>signs you out everywhere</li>
        </ul>
        <p class="small muted">Organisations keep copies of what they reviewed for up to 7 years, as the Privacy Policy explains. You might like to <a href="/api/me/export" download>download your data</a> first.</p>
        <form id="cf"><label class="field">Type your email address to confirm<input name="e" type="email" autocomplete="off" required placeholder="${esc(me.person.email)}"></label>
          <button class="btn danger block">Close my account</button><div id="co"></div></form>
      </section>`);
    document.getElementById('cf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/me/close', { method: 'POST', body: JSON.stringify({ confirm: e.target.e.value }) }); try { await caches.delete('sv-data'); } catch {} me = null; location.hash = '#/login'; location.reload(); }
      catch (x) { document.getElementById('co').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
    };
  };
  document.getElementById('remsw').onchange = async (e) => {
    try { await api('/profile', { method: 'POST', body: JSON.stringify({ emailReminders: e.target.checked }) }); me.person.emailReminders = e.target.checked; toast(e.target.checked ? 'Reminders on' : 'Reminders off', 'none'); }
    catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'bad'); }
  };
  const nf = document.getElementById('namef');
  document.getElementById('editname').onclick = () => { nf.hidden = false; document.getElementById('details').hidden = true; nf.g.focus(); };
  document.getElementById('cancelname').onclick = () => { nf.hidden = true; document.getElementById('details').hidden = false; };
  nf.onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('/profile', { method: 'POST', body: JSON.stringify({ givenName: nf.g.value, familyName: nf.f.value, phone: nf.phone.value }) }); await refresh(); toast('Details saved'); render(); }
    catch (e) { document.getElementById('nameout').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  api('/my-organisations').then((o) => {
    const pb = document.getElementById('portalbtn');
    // One button per organisation, each opening that organisation's portal
    if (o.length && pb) {
      const ROLE = { owner: 'Owner', admin: 'Admin', approver: 'Approver' };
      const ini = (n) => n.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      pb.innerHTML = `${o.length > 1 ? '<div class="label" style="margin:18px 4px 0">Organisation portals</div>' : ''}` + o.map((x) => `<a class="portal-btn" href="/org/?org=${encodeURIComponent(x.id)}#/overview">
        ${x.logoUrl ? `<img src="${esc(x.logoUrl)}" alt="" class="org-logo-sm big">` : `<span class="portal-ic org-ini" style="${x.accent ? `background:${esc(x.accent)};color:#0b1a10` : ''}">${esc(ini(x.name))}</span>`}
        <div class="grow"><div class="t">${o.length > 1 ? esc(x.name) : 'Open organisation portal'}</div><div class="s">${o.length > 1 ? `${esc(ROLE[x.role] || '')}${x.scopeName ? ` · ${esc(x.scopeName)}` : ''} · open the portal` : `${esc(x.scopeName ? `${x.name} › ${x.scopeName}` : x.name)} · members, approvals and reports`}</div></div>${icon('chev', 20)}</a>`).join('');
    }
    const el = document.getElementById('myroles'); if (el) el.innerHTML = myRoleBadges(o);
  }).catch(() => {});
  document.getElementById('out').onclick = async () => { await api('/auth/logout', { method: 'POST' }); try { await caches.delete('sv-data'); } catch {} me = null; types = null; go('#/login'); };
}

// ------------------------------------------------------------ verifier queue
// ------------------------------------------------------------ qualification list (SportsVIA admins)
const EXPIRY_TEXT = (e) => ({ none: 'Doesn’t expire', years_from_issue: `${e.years} year${e.years === 1 ? '' : 's'} from issue`, annual_update: 'Annual update', calendar_annual: 'New edition each year',
  membership_annual: 'While membership is current', while_parent_current: 'While the main licence is current', org_managed_annual: 'Renewed each year' }[e.type] || e.type);
async function viewCatalogue(params) {
  if (me.person.adminStep) return viewTwoStep();
  if (!me.person.isAdmin) return go('#/');
  const [list, requests] = await Promise.all([api('/admin/qual-types'), params.get('req') ? api('/admin/qualification-requests') : []]);
  const editId = params.get('edit'), isNew = params.has('new');
  if (editId || isNew) return catalogueEditor(list, editId ? list.find((t) => t.id === editId) : null, requests.find((q) => q.id === params.get('req')));
  const cats = [...new Set(list.map((t) => t.category))].sort();
  show(`
    ${topbar('Qualification list', '#/admin')}
    <a class="btn block" href="#/catalogue?new=1" style="margin-bottom:12px">Add a qualification</a>
    <label class="field"><span class="sr">Search</span><input class="search" id="cq" type="search" placeholder="Search ${list.length} qualifications"></label>
    <label class="check" style="margin:0 0 10px"><input type="checkbox" id="cret"> Show retired</label>
    <div id="clist">${cats.map((c) => `<div class="ccat"><div class="label group-title">${esc(c)}</div>${list.filter((t) => t.category === c).map((t) => `
      <a class="pick ${t.active ? '' : 'retired'}" href="#/catalogue?edit=${encodeURIComponent(t.id)}" data-name="${esc((t.name + ' ' + (t.unitCode || '')).toLowerCase())}" ${t.active ? '' : 'hidden'}>
        <div class="grow"><div class="title">${esc(t.name)}${t.active ? '' : ' <span class="meta">(retired)</span>'}</div>
        <div class="meta">${esc([EXPIRY_TEXT(t.expiry), t.wwccState ? `WWCC · ${t.wwccState}` : null, t.usedBy.length ? `${t.usedBy.length} role${t.usedBy.length === 1 ? '' : 's'}` : 'No roles yet', t.records ? `${t.records} uploaded` : null].filter(Boolean).join(' · '))}</div></div>${icon('chev', 18)}</a>`).join('')}</div>`).join('')}</div>`);
  const q = document.getElementById('cq'), ret = document.getElementById('cret');
  const apply = () => {
    const v = q.value.trim().toLowerCase();
    for (const a of document.querySelectorAll('#clist .pick')) a.hidden = (!ret.checked && a.classList.contains('retired')) || (!!v && !a.dataset.name.includes(v));
    for (const c of document.querySelectorAll('#clist .ccat')) c.hidden = ![...c.querySelectorAll('.pick')].some((a) => !a.hidden);
  };
  q.oninput = apply; ret.onchange = apply; apply();
}
function catalogueEditor(list, t, req) {
  const cats = [...new Set(list.map((x) => x.category))].sort();
  const families = [...new Map(list.filter((x) => x.family).map((x) => [x.family, x.familyLabel || x.family])).entries()];
  const simple = !t || ['none', 'years_from_issue', 'annual_update'].includes(t.expiry.type);
  const type = t ? (simple ? t.expiry.type : 'keep') : 'years_from_issue';
  show(`
    ${topbar(t ? 'Edit qualification' : 'Add a qualification', req ? '#/admin' : '#/catalogue')}
    ${req ? `<div class="glass card"><div class="label">Request from ${esc(req.org_name)}</div><div class="title" style="font-weight:800;margin-top:4px">${esc(req.name)}</div>${req.details ? `<div class="small muted">${esc(req.details)}</div>` : ''}
      <p class="small muted" style="margin:6px 0 0">Saving adds it to the list, marks the request as added and tells ${esc(req.requested_by_name || 'them')}.</p></div>` : ''}
    <form class="glass card" id="cf">
      <label class="field">Name<input name="name" required maxlength="120" value="${esc(t?.name || req?.name || '')}"></label>
      <div class="two"><label class="field">Category<input name="category" list="cats" required maxlength="40" value="${esc(t?.category || '')}"></label>
        <label class="field">Unit code <span class="hint">optional</span><input name="unitCode" maxlength="40" value="${esc(t?.unitCode || '')}"></label></div>
      <datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <label class="field">How it expires<select name="expiryType">
        ${!simple ? `<option value="keep" selected>Keep current rule: ${esc(EXPIRY_TEXT(t.expiry))}</option>` : ''}
        <option value="years_from_issue" ${type === 'years_from_issue' ? 'selected' : ''}>A number of years after it’s issued</option>
        <option value="annual_update" ${type === 'annual_update' ? 'selected' : ''}>Needs an update every year</option>
        <option value="none" ${type === 'none' ? 'selected' : ''}>Doesn’t expire</option></select></label>
      <label class="field" id="yrs">Years<input name="expiryYears" type="number" min="1" max="10" value="${esc(t?.expiry.years || 1)}"></label>
      <label class="field">What people need to upload<textarea name="evidence" rows="3" required maxlength="500">${esc(t?.evidence || '')}</textarea></label>
      <div class="two"><label class="field">Documents needed<select name="evidenceDocuments">${[1, 2, 3].map((n) => `<option ${(t?.evidenceDocuments || 1) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="field">Working with Children Check?<select name="wwccState"><option value="">No</option>${STATES.map(([c, n]) => `<option value="${c}" ${t?.wwccState === c ? 'selected' : ''}>Yes: ${esc(n)}</option>`).join('')}</select></label></div>
      <fieldset class="field states"><legend>Valid in <span class="hint">leave all unticked if it’s national</span></legend>
        <div class="stbox">${STATES.map(([c]) => `<label class="mini-check"><input type="checkbox" name="st" value="${c}" ${(t?.states || []).includes(c) ? 'checked' : ''}> ${c}</label>`).join('')}</div></fieldset>
      <label class="field">State version of <span class="hint">roles can ask for the group, and the place picks the state</span><select name="family">
        <option value="">Not a state version</option>
        ${families.map(([f, l]) => `<option value="${esc(f)}" ${t?.family === f ? 'selected' : ''}>${esc(l)}</option>`).join('')}
        <option value="__new">A new group…</option></select></label>
      <label class="field" id="famnew" hidden>Group name<input name="familyLabel" maxlength="80" placeholder="e.g. Working with Children Check (paid)"></label>
      <label class="field">Approved providers <span class="hint">optional, one per line: people choose from these</span><textarea name="approvedProviders" rows="3">${esc((t?.approvedProviders || []).join('\n'))}</textarea></label>
      <label class="check"><input type="checkbox" name="allowsProvisional" ${t?.allowsProvisional ? 'checked' : ''}> Can be accepted provisionally (e.g. an approval email before the card arrives)</label>
      <label class="field">Note for reviewers <span class="hint">optional</span><input name="note" maxlength="300" value="${esc(t?.note || req?.details || '')}"></label>
      ${t ? `<p class="small muted">${t.usedBy.length ? `Needed by: ${esc(t.usedBy.join(', '))}` : 'No roles use it yet.'} ${t.records ? `${t.records} uploaded.` : ''} Changes apply straight away to everyone.</p>` : ''}
      <button class="btn block" style="margin-top:12px">${t ? 'Save changes' : req ? 'Add to the list and tell them' : 'Add to the list'}</button>
      ${t ? `<button type="button" class="btn ghost block" id="cretire" style="margin-top:8px">${t.active ? 'Retire' : 'Bring back'}</button>` : ''}
      <div id="cout"></div>
    </form>`);
  const f = document.getElementById('cf');
  const yrs = () => { document.getElementById('yrs').hidden = f.expiryType.value !== 'years_from_issue'; };
  f.expiryType.onchange = yrs; yrs();
  f.family.onchange = () => { document.getElementById('famnew').hidden = f.family.value !== '__new'; };
  // Choosing a WWCC state ticks that state
  f.wwccState.onchange = () => { const v = f.wwccState.value; if (v) for (const c of f.querySelectorAll('[name=st]')) c.checked = c.value === v; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, category: f.category.value, unitCode: f.unitCode.value, expiryType: f.expiryType.value, expiryYears: Number(f.expiryYears.value),
      evidence: f.evidence.value, evidenceDocuments: Number(f.evidenceDocuments.value), wwccState: f.wwccState.value || null,
      approvedProviders: f.approvedProviders.value.split('\n').map((x) => x.trim()).filter(Boolean), allowsProvisional: f.allowsProvisional.checked, note: f.note.value, requestId: req?.id,
      states: [...f.querySelectorAll('[name=st]:checked')].map((x) => x.value),
      family: f.family.value === '__new' ? f.familyLabel.value : f.family.value || null,
      familyLabel: f.family.value === '__new' ? f.familyLabel.value : families.find(([x]) => x === f.family.value)?.[1] || null };
    try {
      await api(t ? `/admin/qual-types/${encodeURIComponent(t.id)}` : '/admin/qual-types', { method: t ? 'PUT' : 'POST', body: JSON.stringify(body) });
      types = null; toast(t ? 'Saved' : req ? 'Added, and the organisation has been told' : 'Added to the list'); go(req ? '#/admin' : '#/catalogue');
    } catch (x) { document.getElementById('cout').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
  };
  document.getElementById('cretire')?.addEventListener('click', async () => {
    if (t.active && !(await confirmSheet({ title: `Retire ${t.name}?`, text: 'People won’t be able to add it any more. What’s already been uploaded stays.', ok: 'Retire', danger: true }))) return;
    try { await api(`/admin/qual-types/${encodeURIComponent(t.id)}/${t.active ? 'retire' : 'restore'}`, { method: 'POST', body: '{}' }); types = null; toast(t.active ? 'Retired' : 'Brought back'); go('#/catalogue'); }
    catch (x) { document.getElementById('cout').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
  });
}

// ------------------------------------------------------------ notifications (the bell)
const ago = (iso) => {
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z'), mins = Math.round((Date.now() - d) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Brisbane' });
};
async function viewNotifications() {
  const n = await api('/notifications');
  show(`
    ${topbar('Notifications', '#/')}
    ${n.items.length ? `<section class="glass card"><ul class="list notes">${n.items.map((x) => `<li><a class="row note ${x.read ? '' : 'unread'}" href="${esc(x.link || '#/')}">
      ${dot(x.tone || 'info')}<div class="grow"><div class="title">${esc(x.title)}</div>${x.body ? `<div class="meta">${esc(x.body)}</div>` : ''}<div class="meta when">${esc(ago(x.at))}</div></div></a></li>`).join('')}</ul></section>`
      : '<div class="glass card"><p class="muted" style="margin:0">Nothing yet. Reminders, approvals and messages from your organisations will show here.</p></div>'}`);
  if (n.unread) { await api('/notifications/read', { method: 'POST', body: '{}' }); me.unread = 0; }
}

// ------------------------------------------------------------ two-step sign-in (SportsVIA admins)
async function viewTwoStep() {
  const setup = me.person.adminStep === 'setup';
  show(`
    ${topbar('Two-step sign-in', '#/me')}
    <div class="glass card"><div class="title" style="font-size:17px;font-weight:800">${icon('shield', 18)} ${setup ? 'Protect your admin access' : 'Enter your code'}</div>
      <p class="small muted" style="margin:6px 0 0">${setup
        ? 'SportsVIA admins can see everyone’s documents, so admin access needs a second step: a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password or similar). You’ll be asked for it each time you sign in.'
        : 'Open your authenticator app and enter the 6-digit SportsVIA code. Lost your phone? Enter one of your recovery codes instead.'}</p></div>
    <div class="glass card" id="ts">${setup ? '<button class="btn block" id="tsgo">Set up</button>' : codeForm('Unlock admin access')}</div>`);
  const box = document.getElementById('ts');
  if (!setup) return bindCode(box, '/two-step/verify', async (r) => {
    await refresh();
    toast(r.recoveryCodesLeft != null ? `Recovery code used · ${r.recoveryCodesLeft} left` : 'Admin access unlocked', r.recoveryCodesLeft != null && r.recoveryCodesLeft < 4 ? 'warn' : 'ok');
    go('#/admin');
  });
  document.getElementById('tsgo').onclick = async () => {
    let d;
    try { d = await api('/two-step/setup', { method: 'POST', body: '{}' }); }
    catch (x) { box.insertAdjacentHTML('beforeend', `<div class="error" style="margin-top:10px">${esc(x.message)}</div>`); return; }
    box.innerHTML = `<p class="small"><b>1.</b> In your authenticator app, add an account and scan this code.</p>
      <div class="ts-qr">${qrSVG(d.uri, { quiet: 2 })}</div>
      <p class="small muted">On this phone? Open <a href="${esc(d.uri)}">your authenticator app</a>, or type this key: <b class="mono">${esc(d.secret)}</b></p>
      <p class="small" style="margin-top:14px"><b>2.</b> Enter the 6-digit code it shows.</p>${codeForm('Turn on two-step sign-in')}`;
    bindCode(box, '/two-step/enable', async (r) => {
      await refresh();
      const text = r.recoveryCodes.join('\n');
      box.innerHTML = `<p class="small"><b>Two-step sign-in is on.</b> Save these recovery codes somewhere safe, like a password manager. Each one works once if you lose your phone. You won’t see them again.</p>
        <div class="ts-codes mono">${r.recoveryCodes.map((c) => `<span>${esc(c)}</span>`).join('')}</div>
        <div class="two" style="margin-top:12px"><button class="btn ghost" id="tscopy">Copy</button><button class="btn ghost" id="tsdl">Download</button></div>
        <button class="btn block" id="tsdone" style="margin-top:10px">I’ve saved them</button>`;
      document.getElementById('tscopy').onclick = async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Couldn’t copy. Write them down instead.', 'warn'); } };
      document.getElementById('tsdl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`SportsVIA recovery codes for ${me.person.email}\n\n${text}\n`], { type: 'text/plain' })); a.download = 'SportsVIA recovery codes.txt'; a.click(); };
      document.getElementById('tsdone').onclick = () => go('#/admin');
    });
  };
}
function codeForm(label) {
  return `<form id="tsf"><label class="field">Code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required placeholder="123 456" class="ts-input"></label>
    <button class="btn block">${esc(label)}</button><div id="tsout"></div></form>`;
}
function bindCode(root, path, done) {
  const f = root.querySelector('#tsf');
  f.code.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    try { await done(await api(path, { method: 'POST', body: JSON.stringify({ code: f.code.value }) })); }
    catch (x) { btn.disabled = false; f.querySelector('#tsout').innerHTML = `<div class="error">${esc(x.message)}</div>`; f.code.select(); }
  };
}

async function viewAdmin() {
  if (me.person.adminStep) return viewTwoStep();
  if (!me.person.isAdmin) return go('#/');
  const [queue, requests, notices] = await Promise.all([api('/admin/queue'), api('/admin/qualification-requests'), api('/admin/bluecard-notices')]);
  const openReqs = requests.filter((q) => q.status === 'open');
  const openNotices = notices.filter((n) => n.open);
  show(`
    ${topbar('Verification queue', '#/me')}
    ${me.person.twoStepProblem ? `<div class="error"><strong>Two-step sign-in can’t start yet.</strong> The ID_SECRET setting in Cloudflare is missing or shorter than 20 characters, so admin access isn’t protected by a code. Set ID_SECRET (Workers → sportsvia → Settings → Variables and secrets, type Secret) to a long random value, then come back here to set up your authenticator. The Digital ID QR code needs it too.</div>` : ''}
    ${openNotices.length ? `<section class="glass card bc-notices"><h2>Blue Card notices (${openNotices.length})</h2>
      <p class="small muted" style="margin:0 0 8px">Recorded by organisations from Blue Card Services. Check the card on the <a href="${BC_CHECKER}" target="_blank" rel="noopener">validity checker</a>; if it’s cancelled, mark the record as not accepted.</p>
      ${openNotices.map((n) => `<div class="bc-n"><div class="grow"><div class="title">${esc(n.person.name)} · ${n.kind === 'suspended' ? 'Suspended' : 'Cancelled'}</div>
        <div class="meta">${esc(n.orgName)} · notice ${fmt(n.noticeDate)}${n.card ? ` · card ${esc(n.card.licence_number || '')} (${esc(n.card.status)})` : ''}${n.note ? ` · ${esc(n.note)}` : ''}</div></div>
        ${n.card && n.kind === 'cancelled' && n.card.status !== 'rejected' ? `<button class="btn ghost sm" data-cancelrec="${esc(n.card.id)}">Mark card not accepted</button>` : ''}</div>`).join('')}</section>` : ''}
    <p class="muted small">${queue.length} submission${queue.length === 1 ? '' : 's'} waiting. Check the document matches the person and the dates before verifying.</p>
    ${queue.map((r) => `
      <form class="glass card" data-id="${esc(r.id)}">
        <div style="display:flex;justify-content:space-between;gap:10px"><div><div class="title" style="font-weight:800">${esc(r.given_name)} ${esc(r.family_name)}</div><div class="small muted">${esc(r.email)}</div></div>
          <span class="small muted">${esc(new Date(r.created_at.replace(' ', 'T') + 'Z').toLocaleDateString('en-AU'))}</span></div>
        <div style="margin-top:10px;font-weight:700">${esc(r.qual_name)}</div>
        <div class="small muted">${esc([r.provider, r.licence_number].filter(Boolean).join(' · '))}</div>
        ${r.review_note ? `<div class="notice">${esc(r.review_note)}</div>` : ''}
        ${autoReadBox(r.autoRead)}
        <div class="small muted" style="margin-top:8px">Required evidence: ${esc(r.evidence)}</div>
        <div class="qdocs">${r.documents.map((d) => d.content_type.startsWith('image/') && !/hei[cf]/.test(d.content_type)
          ? `<a class="qthumb" href="/api/documents/${d.id}" target="_blank" rel="noopener" data-doc="${esc(d.id)}" aria-label="Open ${esc(d.filename)}"><img src="/api/documents/${d.id}" alt="" loading="lazy"><span>${esc(d.filename)}${d.size_bytes ? ` · ${d.size_bytes > 1048576 ? (d.size_bytes / 1048576).toFixed(1) + ' MB' : Math.round(d.size_bytes / 1024) + ' KB'}` : ''}</span></a>`
          : `<a class="doc-link" href="/api/documents/${d.id}" target="_blank" rel="noopener" data-doc="${esc(d.id)}">${icon('doc', 16)} ${esc(d.filename)}</a>`).join('')}</div>
        <div class="two">
          <label class="field">Issued<input type="date" name="issue_date" value="${esc(r.issue_date || '')}"></label>
          <label class="field">Expiry printed<input type="date" name="expiry_date" value="${esc(r.expiry_date || '')}"></label>
        </div>
        ${r.wwcc_state === 'QLD' ? `<label class="check vc"><input type="checkbox" name="vc"><span>I checked this card on the <a href="${BC_CHECKER}" target="_blank" rel="noopener">Blue Card Services validity checker</a> and it’s valid</span></label>` : ''}
        <label class="field">Note to the person <span class="hint">required if not accepted</span><textarea name="note" rows="3" maxlength="500"></textarea></label>
        ${replyChips(REVIEW_REPLIES)}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
          <button class="btn" value="verified">Verify</button>
          ${r.allows_provisional ? '<button class="btn ghost" value="provisional">Accept provisionally</button>' : ''}
          <button class="btn danger" value="rejected">Not accepted</button>
        </div><div class="out"></div>
      </form>`).join('') || '<div class="glass card center muted">All caught up.</div>'}
    <section class="glass card"><ul class="list">
      <li><a class="row" href="#/catalogue"><div class="grow"><div class="title">Qualification list</div><div class="meta">Add, edit or retire the qualifications everyone can use</div></div>${icon('chev', 18)}</a></li>
      <li><div class="row" style="display:block"><div class="title">Demo organisation</div><div class="meta">Sunny Days Swim School: 15 made-up people in every situation. Never emailed.</div>
        <div class="two" style="margin-top:10px"><button class="btn ghost" id="demoreset">Reset demo</button><a class="btn" href="/org/?org=demo#/overview" id="demoopen">Open</a></div></div></li>
    </ul></section>
    <section class="glass card"><h2>Qualification requests${openReqs.length ? ` (${openReqs.length} open)` : ''}</h2>
      <p class="small muted">Organisations can only use qualifications on the SportsVIA list. “Add to the list” creates it and tells them.</p>
      <ul class="list">${requests.slice(0, 30).map((q) => `<li class="row" style="display:block" data-req="${esc(q.id)}">
        <div style="display:flex;gap:10px;align-items:flex-start"><div class="grow"><div class="title">${esc(q.name)}</div>
          <div class="meta">${esc(q.org_name)} · ${esc(q.requested_by_name)} (${esc(q.requested_by_email)}) · ${esc(fmt(q.created_at.slice(0, 10)))}</div>
          ${q.details ? `<div class="small" style="margin-top:4px">${esc(q.details)}</div>` : ''}
          ${q.response ? `<div class="small muted" style="margin-top:4px">Reply: ${esc(q.response)}</div>` : ''}</div>
          ${pill({ open: 'info', added: 'ok', declined: 'bad' }[q.status], { open: 'Open', added: 'Added', declined: 'Declined' }[q.status])}</div>
        ${q.status === 'open' ? `<label class="field" style="margin-top:8px">Reply to the organisation <span class="hint">required to decline</span><input class="reqreply" maxlength="300"></label>
          <div class="two" style="margin-top:8px"><button class="btn ghost" data-rs="declined">Decline</button><a class="btn" href="#/catalogue?new=1&req=${encodeURIComponent(q.id)}">Add to the list</a></div>
          <button class="link small" data-rs="added" style="margin-top:6px">It’s already on the list: mark as added</button>` : ''}
      </li>`).join('') || '<li class="row muted small">No requests yet.</li>'}</ul>
    </section>
    <section class="glass card" id="orgs"><h2>Organisations</h2>
      <ul class="list" id="orglist"><li class="row muted small">Loading…</li></ul>
      <form id="neworg" style="margin-top:10px"><h2 style="margin-top:10px">New organisation</h2>
        <p class="small muted" style="margin:0">Any customer signing up is an organisation, from a large centre to a single club. It starts with no roles; the owner can start from a template in the Roles page.</p>
        <label class="field">Organisation name<input name="name" required maxlength="100" placeholder="e.g. Splash Swim School"></label>
        <label class="field">Owner’s email address<input type="email" name="email" required placeholder="owner@example.com"></label>
        <p class="small muted">They sign in with this address. It’s added to the pilot list automatically.</p>
        <button class="btn block" style="margin-top:8px">Create organisation</button><div class="out"></div>
      </form>
    </section>
    <section class="glass card" id="emails"><h2>Emails</h2>
      <p class="small muted" id="emailstate" style="margin:0">Loading…</p>
      <button class="btn ghost block" id="runrem" style="margin-top:10px">Run today’s reminders now</button>
      <ul class="list" id="emaillist"></ul>
    </section>
    <section class="glass card" id="pilot"><h2>Pilot testers</h2>
      <p class="small muted" style="margin:0">While sign-in links are shown on screen, only these email addresses can sign in.</p>
      <ul class="list" id="pilotlist"><li class="row muted small">Loading…</li></ul>
      <form id="pilotadd" style="display:flex;gap:8px;align-items:flex-end;margin-top:8px"><label class="field" style="flex:1;margin:0">Add an email address<input type="email" name="email" required placeholder="tester@example.com"></label><button class="btn">Add</button></form>
    </section>
    <form class="glass card" id="orguser"><h2>Give someone access to an organisation account</h2>
      <p class="small muted">Until organisations can manage their own team, add their owners, admins and approvers here.</p>
      <label class="field">Organisation<select name="org" required></select></label>
      <label class="field">Email<input type="email" name="email" required></label>
      <label class="field">Access<select name="role"><option value="owner">Owner (everything)</option><option value="admin">Admin (members, roles, approvals, reports)</option><option value="approver">Approver (approvals and reports)</option></select></label>
      <button class="btn block" style="margin-top:14px">Give access</button><div class="out"></div>
    </form>`);
  for (const li of document.querySelectorAll('[data-req]')) for (const b of li.querySelectorAll('[data-rs]')) b.onclick = async () => {
    try { await api(`/admin/qualification-requests/${li.dataset.req}`, { method: 'POST', body: JSON.stringify({ status: b.dataset.rs, response: li.querySelector('.reqreply').value }) }); toast(b.dataset.rs === 'added' ? 'Marked as added' : 'Request declined'); render(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const ou = document.getElementById('orguser');
  const orgList = await api('/admin/organisations');
  ou.org.innerHTML = orgList.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('');
  document.getElementById('orglist').innerHTML = orgList.map((o) => `<li class="row"><div class="grow"><div class="title">${esc(o.name)}</div>
    <div class="meta">${esc([`${o.members} member${o.members === 1 ? '' : 's'}`, `${o.roles} role${o.roles === 1 ? '' : 's'}`, o.owners ? `owner: ${o.owners}` : 'no owner yet'].join(' · '))}</div></div></li>`).join('') || '<li class="row muted small">None yet.</li>';
  const drawPilot = async () => {
    const pl = await api('/admin/pilot');
    document.getElementById('pilotlist').innerHTML = [...pl.fixed.map((e) => `<li class="row"><div class="grow"><div class="title">${esc(e)}</div><div class="meta">Set in the app’s settings</div></div></li>`),
      ...pl.added.filter((e) => !pl.fixed.includes(e)).map((e) => `<li class="row"><div class="grow"><div class="title">${esc(e)}</div></div><button class="act none" data-unpilot="${esc(e)}">Remove</button></li>`)].join('');
    for (const b of document.querySelectorAll('[data-unpilot]')) b.onclick = async () => { await api('/admin/pilot/' + encodeURIComponent(b.dataset.unpilot), { method: 'DELETE' }); toast('Removed', 'none'); drawPilot(); };
  };
  drawPilot();
  const drawEmails = async () => {
    const e = await api('/admin/emails');
    document.getElementById('emailstate').textContent = e.ready
      ? 'Email is switched on. Reminders go out every day at 7am.'
      : 'Email isn’t switched on yet, so nothing is actually sent. Everything that would be sent is listed here as “Not sent yet”. It needs a domain and a Resend key.';
    const tone = { sent: 'ok', not_sent: 'none', failed: 'bad' }, word = { sent: 'Sent', not_sent: 'Not sent yet', failed: 'Failed' };
    const kind = { expiry: 'Expiry reminder', manual: 'Organisation reminder', org_digest: 'Admin summary' };
    document.getElementById('emaillist').innerHTML = e.emails.slice(0, 30).map((x) => `<li class="row"><div class="grow"><div class="title">${esc(x.subject)}</div>
      <div class="meta">${esc([kind[x.kind] || x.kind, x.toEmail, x.orgName, new Date(x.createdAt.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · '))}</div></div>${pill(tone[x.status], word[x.status])}</li>`).join('') || '<li class="row muted small">No emails yet.</li>';
  };
  drawEmails();
  document.getElementById('runrem').onclick = async (ev) => {
    const btn = ev.currentTarget; btn.disabled = true;
    try { const r = await api('/admin/reminders/run', { method: 'POST', body: '{}' }); toast(`${r.staff} staff and ${r.organisations} admin email${r.organisations === 1 ? '' : 's'}`); drawEmails(); }
    catch (e) { toast(e.message, 'bad'); }
    btn.disabled = false;
  };
  const pa = document.getElementById('pilotadd');
  pa.onsubmit = async (ev) => { ev.preventDefault(); try { await api('/admin/pilot', { method: 'POST', body: JSON.stringify({ email: pa.email.value }) }); pa.reset(); toast('Added to the pilot'); drawPilot(); } catch (e) { toast(e.message, 'bad'); } };
  const no = document.getElementById('neworg');
  no.onsubmit = async (ev) => {
    ev.preventDefault();
    const out = no.querySelector('.out');
    try {
      await api('/admin/organisations', { method: 'POST', body: JSON.stringify({ name: no.name.value, ownerEmail: no.email.value }) });
      toast(`${no.name.value.trim()} created`); render();
    } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  ou.onsubmit = async (ev) => {
    ev.preventDefault();
    const out = ou.querySelector('.out');
    try { await api('/admin/org-users', { method: 'POST', body: JSON.stringify({ orgId: ou.org.value, email: ou.email.value, role: ou.role.value }) });
      out.innerHTML = `<div class="notice">Done. They can now open the organisation app at <a href="/org/">/org</a>.</div>`; ou.email.value = ''; }
    catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  document.getElementById('demoreset').onclick = async (e) => {
    const b = e.currentTarget;
    if (!(await confirmSheet({ title: 'Reset the demo?', text: 'This wipes Sunny Days Swim School and rebuilds it with the same 15 made-up people. You become its owner. Real organisations aren’t touched.', ok: 'Reset demo' }))) return;
    b.disabled = true; b.textContent = 'Resetting…';
    try { const r = await api('/admin/demo/reset', { method: 'POST', body: '{}' }); toast(`Demo reset: ${r.people} people, ${r.invited} invited`); } catch (x) { toast(x.message, 'bad'); }
    b.disabled = false; b.textContent = 'Reset demo';
  };
  for (const b of document.querySelectorAll('[data-cancelrec]')) b.onclick = async () => {
    if (!(await confirmSheet({ title: 'Mark this Blue Card not accepted?', text: 'Do this once you’ve confirmed on the validity checker that it’s cancelled. Every organisation using it will see it as not valid.', ok: 'Mark not accepted', danger: true }))) return;
    try { await api(`/admin/records/${b.dataset.cancelrec}/review`, { method: 'POST', body: JSON.stringify({ decision: 'rejected', note: 'Blue Card cancelled by Blue Card Services' }) }); toast('Marked not accepted', 'none'); render(); }
    catch (e) { toast(e.message, 'bad'); }
  };
  for (const f of document.querySelectorAll('form[data-id]')) {
    bindReplyChips(f, f.note);
    bindDocs(f, queue.find((x) => x.id === f.dataset.id)?.documents || [], { canCrop: true });
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const decision = ev.submitter?.value;
      try {
        await api(`/admin/records/${f.dataset.id}/review`, { method: 'POST', body: JSON.stringify({
          decision, note: f.note.value, issue_date: f.issue_date.value, expiry_date: f.expiry_date.value, validityChecked: !!f.vc?.checked,
        }) });
        await refresh(); toast({ verified: 'Verified', provisional: 'Accepted provisionally', rejected: 'Marked as not accepted' }[decision], decision === 'rejected' ? 'none' : 'ok'); render();
      } catch (e) { f.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
    };
  }
}
