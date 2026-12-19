// SportsVIA staff app. Plain JavaScript, no build step.
// Screens: sign in, welcome, home, Digital ID, qualifications, add, detail, roles, profile, verifier queue.
import { qrSVG } from './qr.js';
import { decodeQR } from './qrscan.js';
import { openViewer } from './viewer.js';
import { wwccWords, nswClearanceFromNumber, PAID_WWCC, ACT_REG_TYPES, actRegWord, wwccStateOf } from './qualfields.js';
import { offeredExemptions, ageOn } from './wwccexempt.js';
import { WWCC_STATES } from './wwccstates.js';
import { openDocCamera } from './doccam.js';
import { mountForm, answersHtml } from './forms.js';

const app = document.getElementById('app');
let myOrgsCache = null, prefetchedOrgs = false; // Settings: organisation portal buttons, kept between visits
const MOTION = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tabbar = document.getElementById('tabbar');
let me = null;          // /api/me summary
let booted = false;     // first render done (shows the saved copy first only then)
let types = null;       // qualification types (cached)
let config = null;
let idTimer = null;

// ------------------------------------------------------------ helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const initials = (p) => esc((((p.givenName || '?')[0] || '') + ((p.familyName || '')[0] || '')).toUpperCase());
// Their photo if they've added one, otherwise their initials
const faceHtml = (p) => (p.photoUrl ? `<img src="${esc(p.photoUrl)}" alt="" class="face">` : initials(p));
const mask = (n) => (n ? '•••• ' + esc(String(n).replace(/\s+/g, '').slice(-4)) : '');

let offlineSince = null; // set when showing a saved copy because there's no signal
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
window.addEventListener('online', () => { if (offlineSince !== null) { me = null; render(); } });
const offlineNote = () => offlineSince === null ? '' : `<div class="offline-note">${icon('nowifi', 16, 2.2)} <span>No connection. Showing your passport as it was ${offlineSince ? `at ${esc(new Date(offlineSince).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}` : 'when you were last online'}.</span></div>`;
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
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json', ...(opts.headers || {}) } : opts.headers });
  checkVersion(res);
  if (res.status === 401) { me = null; if (/^#\/q\//.test(location.hash)) try { sessionStorage.setItem('sv-after', location.hash); } catch {} go('#/login'); throw new Error('Please sign in'); }
  // Offline: the service worker gave us the last saved copy of your passport
  if (path === '/me') offlineSince = res.headers.get('x-sv-offline') ? res.headers.get('x-sv-synced') || '' : null;
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new Error(data?.error || 'Something went wrong');
  return data;
}
const go = (hash) => { if (location.hash !== hash) location.hash = hash; else render(); };

const I = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  check: '<path d="m5 12 5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', bang: '<path d="M12 7v6M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', dots: '<path d="M8 12h.01M12 12h.01M16 12h.01"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  home: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2"/><path d="M6 16a3 3 0 0 1 6 0M15 10h3M15 14h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', back: '<path d="m15 5-7 7 7 7"/>',
  chev: '<path d="m9 5 7 7-7 7"/>', qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-7"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  clip: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM8.5 12.5l2 2 4-4.5"/>',
  nowifi: '<path d="M12 19.5h.01M8.6 16a5 5 0 0 1 6.8 0M5.2 12.6a10 10 0 0 1 9.3-2.5M18.8 12.6a10 10 0 0 0-1.9-1.4M2 9.2a15 15 0 0 1 6.4-3.6M22 9.2a15 15 0 0 0-9.6-4.1"/><path d="M3 3l18 18"/>',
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
      : q.pendingWith === 'link' ? `Waiting for ${q.orgName || 'your organisation'} to link your Blue Card`
      : ['sa_certificate', 'sa_checking', 'sa_rejected'].includes(q.pendingWith) ? `Waiting for ${q.orgName || 'your organisation'} to verify your check. Don’t start until they have` : 'Awaiting checks'];
    case 'wrong_state': return ['bad', `Only valid in ${(q.validIn || []).join(', ')}. This role is in ${q.placeState}`];
    case 'unavailable': return ['bad', `${q.placeState || 'This state'}’s version isn’t on SportsVIA yet`];
    case 'missing': if (q.blueCard?.notice) return ['bad', `Blue Card ${q.blueCard.notice.kind} (notice ${fmt(q.blueCard.notice.noticeDate)})`];
      return q.notApproved ? ['bad', `Not approved by ${q.orgName || 'your organisation'}${q.notApproved.note ? ': ' + q.notApproved.note : ''}`] : ['bad', 'Missing'];
    case 'expired': return ['bad', 'Expired'];
    case 'incomplete': return ['bad', 'Details needed'];
    case 'due_after_start': return ['warn', `Due by ${fmt(q.dueBy)}`];
    case 'manual_check': return ['none', 'Checked by your organisation'];
    case 'exempt': return ['ok', 'Exempt'];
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
  // Compliant only because something was accepted provisionally (e.g. a Blue Card application): amber until the real one is added
  const prov = uniq(active.flatMap((r) => r.requirements.filter((q) => q.level === 'mandatory' && q.result === 'provisional')));
  if (prov.length && ['cleared', 'cleared_due_soon'].includes(s.overall)) return { tone: 'warn', word: 'Compliant', sub: 'Needs updating', icon: 'bang', provisional: true };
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
    case 'starting': {
      // No role has started yet: get ready before the first start date
      const first = active.map((r) => r.startDate).filter(Boolean).sort()[0];
      const n = uniq(blocking).length;
      return n ? { tone: 'warn', word: 'Get ready', sub: `${n} thing${n === 1 ? '' : 's'} needed before you start ${fmt(first)}`, icon: 'clock' }
        : { tone: 'ok', word: 'Ready to start', sub: `You start ${fmt(first)}`, icon: 'check' };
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
  if (q.kind === 'family' && (q.options?.length || q.result === 'wrong_state' || !q.qualTypeId)) return (q.family || []).some((f) => /^wwcc/.test(f)) ? `#/add?wwcc=1${q.placeState ? `&state=${encodeURIComponent(q.placeState)}` : ''}` : '#/add';
  return `#/add?type=${encodeURIComponent(q.qualTypeId)}`;
}
const roleWaiting = (r) => (r.status === 'not_cleared' || (r.status === 'starting' && !r.ready)) && r.blocking.length > 0 && r.blocking.every((b) => b.result === 'pending');
const roleNames = (roles) => roles.map((r) => `<strong>${esc(r.positionName)}</strong>${r.place ? ` at ${esc(r.place)}` : ''}`).join(' and ');

// ------------------------------------------------------------ router
// ---- Smooth navigation: the browser's view transitions, where it has them
// Tabs slide left or right (and you can swipe between them); a qualification grows out of the row you tapped.
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const tabList = () => (me?.organisations?.length ? ['#/', '#/org', '#/me'] : ['#/', '#/me']);
const tabOf = (h) => { h = (h || '#/').split('?')[0]; if (h === '#' || h === '') h = '#/'; return tabList().indexOf(h); };
let lastHash = location.hash, morphEl = null, skipScreenIn = false;
document.addEventListener('click', (e) => { const a = e.target.closest('a[href^="#/qual/"]'); morphEl = a ? (a.closest('li') || a) : null; }, true);
window.addEventListener('hashchange', () => {
  for (const x of document.querySelectorAll('.sheet-backdrop')) x.remove(); // a sheet never outlives the screen it was opened on
  // Opening or closing the Digital ID over the home screen: just the card moves; the screen behind isn't rebuilt
  const isHome = (h) => ['', '#', '#/'].includes(h.split('?')[0]);
  if (app.dataset.home === '1' && ((isHome(lastHash) && location.hash === '#/id') || (lastHash === '#/id' && isHome(location.hash)))) {
    lastHash = location.hash;
    if (location.hash === '#/id') openIdCard(); else closeIdCard();
    return;
  }
  const from = tabOf(lastHash), to = tabOf(location.hash);
  lastHash = location.hash;
  let kind = from >= 0 && to >= 0 && from !== to ? (to > from ? 'next' : 'prev') : /^#\/qual\//.test(location.hash) && morphEl?.isConnected ? 'morph' : null;
  if (!kind || !document.startViewTransition || reducedMotion()) { morphEl = null; return render(); }
  const root = document.documentElement;
  root.dataset.vt = kind;
  if (kind === 'morph') morphEl.style.viewTransitionName = 'qcard';
  skipScreenIn = true;
  const t = document.startViewTransition(async () => {
    if (morphEl) morphEl.style.viewTransitionName = '';
    await render();
    if (kind === 'morph') app.querySelector('.qcard-target')?.style.setProperty('view-transition-name', 'qcard');
  });
  t.finished.catch(() => {}).finally(() => { delete root.dataset.vt; skipScreenIn = false; morphEl = null; app.querySelector('.qcard-target')?.style.removeProperty('view-transition-name'); });
});
// Swipe left or right between Me, Organisation and Settings
{
  let sx = 0, sy = 0, st = 0, ok = false;
  app.addEventListener('touchstart', (e) => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
    ok = e.touches.length === 1 && tabOf(location.hash) >= 0 && !e.target.closest('input, textarea, select, [data-noswipe], .hscroll')
      && !document.querySelector('.idsheet-back, .sheet-backdrop') && sx > 24 && sx < innerWidth - 24; // leave the screen edges to the phone's own back gesture
  }, { passive: true });
  app.addEventListener('touchend', (e) => {
    if (!ok) return; ok = false;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    // Mostly sideways is enough: up to about 40° off horizontal, so a natural thumb swipe counts
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.85 || Date.now() - st > 900) return;
    const tabs = tabList(), i = tabOf(location.hash), j = i + (dx < 0 ? 1 : -1);
    if (j >= 0 && j < tabs.length) location.hash = tabs[j];
  }, { passive: true });
}
render();
// Coming back to the app (e.g. after a verifier approved something): refresh
// the screens that only show information, never ones with a half-filled form.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !me) return;
  const h = location.hash || '#/';
  if (!(h === '#/' || h === '#' || h.startsWith('#/id') || h.startsWith('#/quals') || h.startsWith('#/qual/') || h.startsWith('#/orgs'))) return;
  try { const before = JSON.stringify(me); await refresh(); if (JSON.stringify(me) !== before) render(); } catch { /* offline: keep what's on screen */ }
});

// ------------------------------------------------------------ new invitations pop up straight away
// Checked when the app opens, when you come back to it, and every 20 seconds while it's open.
let invTimer = null;
const infoPage = () => { const h = location.hash || '#/'; return h === '#/' || h === '#' || h.startsWith('#/orgs') || h.startsWith('#/me') || h.startsWith('#/quals') || h.startsWith('#/notifications'); };
function watchInvitations() {
  if (invTimer) return;
  invTimer = setInterval(() => checkInvitations(true), 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkInvitations(true); });
  setTimeout(() => checkInvitations(false), 800);
}
async function checkInvitations(reload) {
  if (!me || me.person.needsProfile || document.visibilityState !== 'visible' || noticeOpen || document.querySelector('.sheet-backdrop')) return;
  if (reload) {
    try {
      const before = JSON.stringify([me.invitations.map((i) => i.id), me.unread]);
      await refresh();
      if (JSON.stringify([me.invitations.map((i) => i.id), me.unread]) !== before && infoPage()) render();
    } catch { return; }
  }
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem('sv-inv-seen') || '[]'); } catch {}
  const inv = me.invitations.find((i) => !seen.includes(String(i.id)));
  if (!inv) return;
  try { localStorage.setItem('sv-inv-seen', JSON.stringify([...seen, String(inv.id)].slice(-50))); } catch {}
  invitationSheet(inv);
}
function invitationSheet(inv) {
  navigator.vibrate?.(60);
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet glass inv-sheet" role="dialog" aria-modal="true" aria-labelledby="inv-t">
    <div class="label">New invitation</div>
    <div class="inv-head">${inv.logoUrl ? `<img src="${esc(inv.logoUrl)}" alt="" class="org-logo-sm big">` : ''}<h2 id="inv-t">${esc(inv.orgName)} wants to link with you</h2></div>
    ${inv.positions.length ? `<p class="small" style="margin:6px 0 0">Role${inv.positions.length > 1 ? 's' : ''}: <strong>${esc(inv.positions.join(', '))}</strong></p>` : ''}
    <div class="notice"><strong>They’ll be able to see:</strong> ${inv.willSee.length ? esc(inv.willSee.join(', ')) : 'nothing until a role is assigned'}, plus your name, email and mobile. Nothing else in your passport is shared. If you unlink later, they keep copies of what they’ve already approved for 7 years.</div>
    <div class="two" style="margin-top:14px"><button class="btn ghost" data-a="decline">Decline</button><button class="btn" data-a="accept">Accept and share</button></div>
    <button class="link block-link" data-a="later">Decide later</button></div>`;
  const close = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); };
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  wrap.querySelector('[data-a="later"]').onclick = () => { close(); toast('It’s waiting on Home and in My organisations', 'none'); };
  for (const b of wrap.querySelectorAll('[data-a="accept"], [data-a="decline"]')) b.onclick = async () => {
    b.disabled = true;
    try {
      await api(`/memberships/${inv.id}/${b.dataset.a}`, { method: 'POST' });
      close(); await refresh(); types = null; render();
      toast(b.dataset.a === 'accept' ? `Linked with ${inv.orgName}` : 'Invitation declined', b.dataset.a === 'accept' ? 'ok' : 'none');
    } catch (e) { b.disabled = false; toast(e.message, 'bad'); }
  };
  document.body.appendChild(wrap);
}

async function render() {
  clearInterval(idTimer);
  delete app.dataset.home;
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!config) config = (!booted && await savedJson('/api/config')) || await fetch('/api/config').then((r) => r.json());
    if (parts[0] === 'login') return viewLogin(params);
    if (parts[0] === 'join') return viewJoin(params);
    if (!me) {
      // First open: show the copy saved on this phone straight away, then bring it up to date
      const saved = !booted && await savedJson('/api/me');
      booted = true;
      if (saved) { me = saved; freshen(); }
      else { try { me = await api('/me'); afterMe(); } catch { return; } }
    }
    if (me.person.needsProfile) return viewWelcome();
    queueMicrotask(ensureDataNotice);
    watchInvitations();
    if (parts[0] !== 'id') closeIdCard();
    switch (parts[0]) {
      case undefined: return viewHome();
      case 'id': viewHome(); return openIdCard();
      case 'org': return viewMyOrg();
      case 'quals': return viewQuals();
      case 'qual': return viewRecord(parts[1]);
      case 'add': return params.get('wwcc') ? viewWwcc() : viewAdd(params.get('type'), params.get('replaces'));
      case 'exempt': return viewExempt(params.get('state'));
      case 'mywwcc': return viewMyWwcc();
      case 'orgs': return viewOrgs();
      case 'me': return viewProfile();
      case 'support': return parts[1] ? viewSupportRequest(parts[1]) : viewSupport(params);
      case 'admin': return viewAdmin();
      case 'catalogue': return viewCatalogue(params);
      case 'notifications': return viewNotifications();
      case 'checks': return viewChecks();
      case 'check': return viewCheck(parts.slice(1).join('/'));
      case 'q': return viewQr(parts[1]);
      case 'scan': return viewScan();
      case 'docs': return viewDocs();
      case 'doc': return viewDoc(parts[1]);
      case 'read': return viewReader(parts[1]);
      case 'report': return parts[1] === 'new' ? viewReportForm(parts[2]) : parts[1] === 'mine' ? viewMyReport(parts[2]) : viewReports();
      default: return go('#/');
    }
  } catch (e) {
    show(`<div class="error">${esc(e.message)}</div><p><a href="#/">Back to home</a></p>`);
  }
}

let lastScreen = null;
function show(html, { nav = true, tone = null } = {}) {
  let screen = (location.hash || '#/').split('?')[0].replace(/^#\/id$/, '#/').replace(/^#$|^$/, '#/');
  // Picking a qualification from the Add list opens its form on the same address: still a new screen, so start at the top
  if (screen === '#/add') { const q = new URLSearchParams((location.hash.split('?')[1]) || ''); screen += `?${q.get('type') || (q.get('wwcc') ? 'wwcc' : '')}`; }
  const same = screen === lastScreen; lastScreen = screen;
  app.innerHTML = html;
  if (!same && !skipScreenIn) { app.classList.remove('screen-in'); void app.offsetWidth; app.classList.add('screen-in'); }
  const syncing = document.body.classList.contains('syncing');
  document.body.className = (tone === 'bad' ? 'tone-bad' : '') + (syncing ? ' syncing' : '');
  tabbar.hidden = !nav;
  if (nav) {
    const h = location.hash || '#/';
    const homeOn = h === '#/' || h === '#' || h === '' || /^#\/(id|quals?)(\/|$|\?)/.test(h);
    const meOn = /^#\/(me|orgs|admin|support)/.test(h);
    // Organisation sits in the bottom bar for anyone linked to one (with a count when something's waiting)
    const orgs = me?.organisations?.length || 0, orgOn = /^#\/org(\/|$|\?)/.test(h), pending = orgs ? orgPending(me) : 0;
    tabbar.classList.toggle('four', !!orgs);
    tabbar.innerHTML = `
      <a href="#/" class="tab ${homeOn ? 'on' : ''}" aria-label="Me">${icon('user', 22, 1.9)}<span>Me</span></a>
      ${orgs ? `<a href="#/org" class="tab ${orgOn ? 'on' : ''}" aria-label="${orgs > 1 ? 'Organisations' : 'Organisation'}${pending ? `, ${pending} waiting` : ''}">${icon('building', 22, 1.9)}<span>${orgs > 1 ? 'Organisations' : 'Organisation'}</span>${pending ? `<i class="tab-n">${pending > 9 ? '9+' : pending}</i>` : ''}</a>` : ''}
      <button type="button" class="add" id="plusbtn" aria-label="Add">${icon('plus', 24, 2.4)}</button>
      <a href="#/me" class="tab ${meOn ? 'on' : ''}" aria-label="Settings">${icon('gear', 22, 1.9)}<span>Settings</span></a>`;
    document.getElementById('plusbtn').onclick = plusSheet;
    // Fetch what Settings shows ahead of time, so switching to it is instant
    if (!myOrgsCache && !prefetchedOrgs && me) { prefetchedOrgs = true; api('/my-organisations').then((o) => { myOrgsCache = o; if (location.hash.startsWith('#/me')) paintPortals(o); }).catch(() => { prefetchedOrgs = false; }); }
  }
  if (!same) window.scrollTo(0, 0);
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
// ------------------------------------------------------------ profile photo
// Take or choose a photo; it's cropped to a square in the middle and made small before uploading
async function squareJpeg(file, size = 480) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  return new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
}
function photoSheet() {
  const has = !!me.person.photoUrl;
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="ph-t">
    <h2 id="ph-t">${has ? 'Your photo' : 'Add a photo'}</h2>
    <p class="muted">A clear photo of your face. It shows on your passport and when someone scans your Digital ID, so they can see it’s you.</p>
    <div class="ph-btns">
      <label class="btn block">${icon('image', 18)} Choose a photo<input type="file" accept="image/*" hidden data-ph></label>
      <label class="btn ghost block">${icon('camera', 18)} Take a photo<input type="file" accept="image/*" capture="user" hidden data-ph></label></div>
    ${has ? '<button class="link block-link" data-remove style="color:var(--bad-text)">Remove photo</button>' : ''}
    <button class="link block-link" data-close>Cancel</button><div id="phout"></div></div>`;
  const close = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); };
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); };
  for (const input of wrap.querySelectorAll('[data-ph]')) input.onchange = async () => {
    const f = input.files[0]; if (!f) return;
    wrap.querySelector('#phout').innerHTML = '<div class="spinner" style="margin:16px auto"></div>';
    try {
      const blob = await squareJpeg(f);
      const fd = new FormData(); fd.append('file', blob, 'photo.jpg');
      const res = await fetch('/api/me/photo', { method: 'POST', body: fd, credentials: 'same-origin' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Something went wrong');
      await refresh(); close(); render(); toast('Photo saved');
    } catch (e) { wrap.querySelector('#phout').innerHTML = `<div class="error">${esc(e.message || 'That photo couldn’t be used. Try another.')}</div>`; }
  };
  wrap.querySelector('[data-remove]')?.addEventListener('click', async () => {
    try { await api('/me/photo', { method: 'DELETE' }); await refresh(); close(); render(); toast('Photo removed', 'none'); }
    catch (e) { toast(e.message, 'bad'); }
  });
  document.body.appendChild(wrap);
}

// What the status colours mean (the (i) on the orb)
function orbInfoSheet() {
  const rows = [
    ['ok', 'check', 'Green · Compliant', 'Everything your roles need is current, checked by SportsVIA and approved by your organisation. You’re good to go.'],
    ['warn', 'bang', 'Amber · Partly compliant or renew soon', 'You’re fine for some roles but not others, or something expires soon. Renew it before it runs out.'],
    ['bad', 'x', 'Red · Non-compliant', 'Something is missing, expired or wasn’t accepted. Open your qualifications to see what to fix.'],
    ['info', 'clock', 'Purple · Being checked', 'You’ve done your part. It’s waiting on SportsVIA or your organisation to check or approve it, so there’s nothing for you to do.'],
    ['none', 'plus', 'Grey · Get started', 'You haven’t added anything yet. Tap the orb to add your first qualification.'],
  ];
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="oi-t">
    <h2 id="oi-t">What the orb’s colours mean</h2>
    <p class="muted" style="margin-bottom:6px">The orb on Home shows your status at a glance. Its colour tells you where you stand; tap the orb for the details.</p>
    <ul class="orb-key">${rows.map(([tone, ic, t, d]) => `<li><span class="orb-dot tone-${tone}"><span class="orb">${icon(ic, 16, 3)}</span></span><div><b>${t}</b><p>${d}</p></div></li>`).join('')}</ul>
    <button class="btn block" data-close style="margin-top:14px">Got it</button></div>`;
  const close = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); };
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); };
  document.body.appendChild(wrap);
}
// Light or dark look, remembered on this device
function setTheme(t) {
  if (t === 'light') document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('sv-theme', t); } catch {}
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#eef3ec' : '#06140e');
  document.querySelector('meta[name=color-scheme]')?.setAttribute('content', t === 'light' ? 'light' : 'dark');
}
// Bottom sheet asking the person to confirm. Resolves true or false.
// For things that are hard to undo: type a word to confirm
function typedConfirmSheet({ title, text, word, ok }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="sheet-t">
      <h2 id="sheet-t">${esc(title)}</h2><p class="muted">${esc(text)}</p>
      <label class="field"><span>Type <b>${esc(word)}</b> to confirm</span><input id="tc-in" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
      <div class="two" style="margin-top:16px"><button class="btn ghost" data-r="0">Keep me linked</button><button class="btn danger" data-r="1" disabled>${esc(ok)}</button></div></div>`;
    const inp = wrap.querySelector('#tc-in'), go2 = wrap.querySelector('[data-r="1"]');
    inp.oninput = () => { go2.disabled = inp.value.trim().toUpperCase() !== word; };
    const done = (v) => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); resolve(v); };
    wrap.onclick = (e) => { if (e.target === wrap) done(false); const r = e.target.closest('[data-r]'); if (r && !r.disabled) done(r.dataset.r === '1'); };
    document.body.appendChild(wrap);
  });
}
function confirmSheet({ title, text, ok = 'Confirm', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="sheet-t">
      <h2 id="sheet-t">${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      <div class="two" style="margin-top:16px"><button class="btn ghost" data-r="0">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(ok)}</button></div></div>`;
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
  ['link', 'Organisations see only what they need', 'When you accept an invitation, that organisation can see your name, email, date of birth, mobile and the qualifications its roles require or desire — nothing else in your passport. You choose whether to accept each one.'],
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
      <p class="muted small">It opens like an app, and your passport still shows when there’s no connection, like on the pool deck. It’s free and there’s nothing to download from an app store.</p>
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
// ------------------------------------------------------------ not linked yet: share SportsVIA with your workplace
// Staff using the passport on their own are shown how to share it with an organisation, and can send
// their workplace a link to SportsVIA (with their ID, so SportsVIA can see who brought them in).
const unlinked = (s) => !s.organisations.length && !(s.invitations || []).length;
// The marketing website lives on its own address; links to it open in the browser, not inside the installed app
const siteUrl = () => (config?.siteUrl ? config.siteUrl + '/' : `${location.origin}/site/`);
const shareUrl = () => `${siteUrl()}?ref=${encodeURIComponent(me.person.publicId || '')}`;
const shareText = () => `Hi! I keep my qualifications in SportsVIA. If you link me there, you’ll see my verified certificates straight away, and you can track everyone’s compliance in one place. There’s a free 14-day trial: ${shareUrl()}`;
async function shareSportsVIA() {
  try {
    if (navigator.share) { await navigator.share({ title: 'SportsVIA', text: shareText() }); return; }
    await navigator.clipboard.writeText(shareText()); toast('Message copied. Paste it to your manager.');
  } catch (e) { if (e?.name !== 'AbortError') toast('Couldn’t share. Try again.', 'bad'); }
}
// A small pop-up above the bottom bar, only while someone isn't linked to an organisation (can be closed for a week)
const shareCard = (s) => {
  if (!unlinked(s)) return '';
  try { if (Number(localStorage.getItem('sv_share_hide') || 0) > Date.now()) return ''; } catch {}
  return `<div class="share-pop glass" id="sharepop" role="region" aria-label="Share SportsVIA">
    <button type="button" class="share-pop-txt" id="sharehow"><span class="share-ic">${icon('link', 18, 2.2)}</span><span><b>Share your passport with your workplace</b><small>They link you, and see your checked qualifications</small></span></button>
    <button type="button" class="btn sm" id="sharesv">Share</button>
    <button type="button" class="share-x" id="sharex" aria-label="Close">×</button></div>`;
};
function shareSheet() {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="sh-t">
    <div class="share-hero">${icon('link', 30, 2.2)}</div>
    <h2 id="sh-t">Share your qualifications in one tap</h2>
    <ol class="share-steps">
      <li><b>Your passport is yours.</b> Everything you add is checked by SportsVIA and stays with you, whichever club or job you’re at.</li>
      <li><b>Get linked.</b> Ask your organisation to invite you on SportsVIA. Once you accept, they see the qualifications your role needs, already checked.</li>
      <li><b>Not on SportsVIA yet?</b> Send them our link. They can try it free for 14 days, and it makes keeping everyone compliant easy.</li>
    </ol>
    <button class="btn block" id="sh-share">Share SportsVIA with my workplace</button>
    <button class="btn ghost block" data-close style="margin-top:8px">Maybe later</button></div>`;
  const close = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); };
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); };
  wrap.querySelector('#sh-share').onclick = () => { shareSportsVIA(); close(); };
  document.body.appendChild(wrap);
}
function bindShareCard() {
  document.getElementById('sharesv')?.addEventListener('click', shareSportsVIA);
  document.getElementById('sharehow')?.addEventListener('click', shareSheet);
  document.getElementById('sharex')?.addEventListener('click', () => {
    try { localStorage.setItem('sv_share_hide', String(Date.now() + 7 * 864e5)); } catch {}
    document.getElementById('sharepop')?.remove();
  });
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
  return `<button class="glass card install-card" id="installcard">${icon('plus', 20)}<div class="grow"><div class="title">Get the app</div><div class="meta">Add SportsVIA to your home screen. Works with no connection.</div></div>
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
        ? `<p class="small" style="margin-top:14px"><a href="/privacy.html" target="_blank" rel="noopener" style="color:var(--ok-text);font-weight:700">Read the full Privacy Policy</a></p>
           <label class="check" style="margin-top:10px"><input type="checkbox" id="dn-ok"> I agree to SportsVIA storing and sharing my information as described here and in the Privacy Policy.</label>
           <button class="btn block" id="dn-go" disabled style="margin-top:12px">Agree and continue</button><div id="dn-out"></div>`
        : `<p class="small" style="margin-top:14px"><a href="/privacy.html" target="_blank" rel="noopener" style="color:var(--ok-text);font-weight:700">Read the full Privacy Policy</a></p>${agreed ? `<p class="small muted" style="margin-top:8px">You agreed on ${esc(fmt(agreed.slice(0, 10)))}.</p>` : ''}<button class="btn ghost block" id="dn-close" style="margin-top:12px">Close</button>`}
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
  const checks = me?.checks || [], due = checks.filter(checkPending);
  const linked = (me?.organisations || []).length || checks.length;
  const actions = [...PLUS_ACTIONS,
    ...(linked ? [{ href: '#/scan', icon: 'qr', title: 'Inspect equipment', meta: 'Scan the QR code on the equipment to start its inspection' }] : []),
    ...((me?.forms || []).length ? [{ href: '#/report', icon: 'flag', title: 'Make a report', meta: 'An incident, a child safety concern, something broken, and more' }] : []),
    ...(checks.length ? [{ href: '#/checks', icon: 'clip', title: 'Checklists and inspections',
      meta: due.length ? `${due.length} to do${due.some((c) => c.overdue) ? ', including overdue' : ''}` : 'Everything your organisation has asked you to do' }] : [])];
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="plus-t">
    <h2 id="plus-t">Add</h2>
    <ul class="list">${actions.map((a) => `<li><a class="row" href="${a.href}"><span class="dn-ic">${icon(a.icon, 18)}</span><div class="grow"><div class="title">${esc(a.title)}</div><div class="meta">${esc(a.meta)}</div></div>${icon('chev', 18)}</a></li>`).join('')}</ul>
  </div>`;
  const done = () => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 200); };
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest('a')) done(); };
  document.body.appendChild(wrap);
  wrap.querySelector('a')?.focus();
}
// ------------------------------------------------------------ Help and support
// A photo (screenshot) made smaller on the phone before it's sent
function shrinkPhoto(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src); resolve(c.toDataURL('image/jpeg', 0.85)); };
    img.onerror = () => reject(new Error('That photo couldn’t be read'));
    img.src = URL.createObjectURL(file);
  });
}
const supTone = (st) => ({ open: 'info', in_progress: 'info', waiting: 'warn', resolved: 'ok' }[st] || 'none');
const supDate = (at) => new Date(String(at).replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function viewSupport(params) {
  show(`${topbar('Help and support', '#/me')}${skelList()}`);
  let d; try { d = await api('/support'); } catch (e) { show(`${topbar('Help and support', '#/me')}<p class="error">${esc(e.message)}</p>`); return; }
  const open = d.requests.filter((r) => r.status !== 'resolved'), done = d.requests.filter((r) => r.status === 'resolved');
  const row = (r) => `<li><a class="row" href="#/support/${esc(r.id)}"><div class="grow"><div class="title">${esc(r.subject)}${r.unread ? ' <span class="sup-new">New reply</span>' : ''}</div>
    <div class="meta">${esc(r.ref)} · ${esc(supDate(r.updatedAt))}</div></div><span class="sup-st t-${supTone(r.status)}">${esc(r.statusWord)}</span></a></li>`;
  show(`${topbar('Help and support', '#/me')}
    <section class="glass card"><div class="label" style="margin-bottom:6px">Common fixes</div>
      ${d.fixes.map((f) => `<details class="sup-fix"><summary>${esc(f.title)}</summary><p>${esc(f.body)}</p></details>`).join('')}</section>
    <button class="btn block" id="newreq" style="margin:14px 0">${icon('plus', 18, 2.6)} Ask SportsVIA for help</button>
    ${open.length ? `<section class="glass card"><div class="label" style="margin-bottom:4px">Your requests</div><ul class="list">${open.map(row).join('')}</ul></section>` : ''}
    ${done.length ? `<section class="glass card"><div class="label" style="margin-bottom:4px">Resolved</div><ul class="list">${done.map(row).join('')}</ul></section>` : ''}
    ${!d.requests.length ? '<p class="center small muted">You haven’t asked for help yet. We usually reply within one business day.</p>' : ''}`);
  document.getElementById('newreq').onclick = () => newSupportForm(d.topics);
  if (params?.get('new')) newSupportForm(d.topics);
}
function newSupportForm(topics) {
  show(`${topbar('Ask for help', '#/support')}
    <form class="glass card sup-form" id="supf">
      <label class="field"><span>What’s it about?</span><select name="topic">${Object.entries(topics).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
      <label class="field"><span>Subject</span><input name="subject" maxlength="120" required placeholder="A few words, e.g. QR code won’t load"></label>
      <label class="field"><span>Tell us what’s happening</span><textarea name="message" rows="6" maxlength="5000" required placeholder="What you were doing, what you expected, and what happened instead"></textarea></label>
      <label class="sup-photo"><input type="file" accept="image/*" id="supph" hidden><span id="suphl">${icon('camera', 18)} Add a screenshot (optional)</span></label>
      <div id="supout"></div>
      <button class="btn block">Send request</button>
      <p class="small muted center" style="margin:10px 0 0">You’ll get a request ID, and we’ll reply here and by email.</p>
    </form>`);
  let photo = null;
  document.getElementById('supph').onchange = async (e) => { const f = e.target.files[0]; if (!f) return;
    try { photo = await shrinkPhoto(f); document.getElementById('suphl').innerHTML = `${icon('check', 18, 2.6)} Screenshot added · <u>change</u>`; } catch (err) { toast(err.message, 'bad'); } };
  document.getElementById('supf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.currentTarget, b = f.querySelector('button'); b.disabled = true;
    try {
      const r = await api('/support', { method: 'POST', body: JSON.stringify({ topic: f.topic.value, subject: f.subject.value, message: f.message.value, photo }) });
      toast(`Sent. Your request ID is ${r.ref}`); go(`#/support/${r.id}`);
    } catch (err) { document.getElementById('supout').innerHTML = `<p class="error">${esc(err.message)}</p>`; b.disabled = false; }
  };
}
const EVENT_WORD = { resolved: 'Marked as resolved', resolved_by_customer: 'You marked this as resolved', reopened: 'Opened again', 'status:in_progress': 'SportsVIA is working on it', 'status:waiting': 'Waiting on you', 'status:open': 'Opened again' };
function supportThread(messages, mineLabel = 'You') {
  return messages.map((m) => m.event && !m.body ? `<div class="sup-ev">${esc(EVENT_WORD[m.event] || m.event)} · ${esc(supDate(m.at))}</div>`
    : `<div class="sup-msg ${m.fromStaff ? 'them' : 'me'}"><div class="sup-by">${esc(m.fromStaff ? m.by : mineLabel)} · ${esc(supDate(m.at))}</div>
      ${m.body ? `<div class="sup-body">${esc(m.body)}</div>` : ''}${m.photoUrl ? `<a href="${esc(m.photoUrl)}" target="_blank" rel="noopener"><img class="sup-img" src="${esc(m.photoUrl)}" alt="Screenshot"></a>` : ''}</div>`).join('');
}
async function viewSupportRequest(id) {
  let r; try { r = await api(`/support/${encodeURIComponent(id)}`); } catch (e) { show(`${topbar('Request', '#/support')}<p class="error">${esc(e.message)}</p>`); return; }
  show(`${topbar(r.ref, '#/support')}
    <section class="glass card"><div class="sup-head"><div class="grow"><div class="title" style="font-size:17px">${esc(r.subject)}</div><div class="meta">${esc(r.topicName)} · opened ${esc(supDate(r.createdAt))}</div></div>
      <span class="sup-st t-${supTone(r.status)}">${esc(r.statusWord)}</span></div>
      <div class="sup-thread">${supportThread(r.messages)}</div></section>
    <form class="glass card sup-form" id="supr">
      <label class="field"><span>${r.status === 'resolved' ? 'Still need help? Reply to open it again' : 'Reply'}</span><textarea name="message" rows="3" maxlength="5000" placeholder="Write a message"></textarea></label>
      <label class="sup-photo"><input type="file" accept="image/*" id="supph" hidden><span id="suphl">${icon('camera', 18)} Add a screenshot</span></label>
      <div id="supout"></div>
      <div class="row-btns"><button class="btn">Send</button>${r.status !== 'resolved' ? '<button type="button" class="btn ghost" id="supdone">Mark as resolved</button>' : ''}</div>
    </form>`);
  let photo = null;
  document.getElementById('supph').onchange = async (e) => { const f = e.target.files[0]; if (!f) return;
    try { photo = await shrinkPhoto(f); document.getElementById('suphl').innerHTML = `${icon('check', 18, 2.6)} Screenshot added`; } catch (err) { toast(err.message, 'bad'); } };
  document.getElementById('supr').onsubmit = async (e) => {
    e.preventDefault(); const f = e.currentTarget, b = f.querySelector('button'); b.disabled = true;
    try { await api(`/support/${encodeURIComponent(r.id)}/messages`, { method: 'POST', body: JSON.stringify({ message: f.message.value, photo }) }); toast('Sent'); viewSupportRequest(r.id); }
    catch (err) { document.getElementById('supout').innerHTML = `<p class="error">${esc(err.message)}</p>`; b.disabled = false; }
  };
  document.getElementById('supdone')?.addEventListener('click', async () => {
    try { await api(`/support/${encodeURIComponent(r.id)}/resolve`, { method: 'POST', body: '{}' }); toast('Marked as resolved'); viewSupportRequest(r.id); } catch (err) { toast(err.message, 'bad'); }
  });
}

// A small illustration for empty lists
const emptyArt = (ic) => `<div class="empty-art" aria-hidden="true"><span class="blob b1"></span><span class="blob b2"></span><span class="blob b3"></span><span class="ic">${icon(ic, 34, 2)}</span></div>`;
// Grey shapes while a screen loads
const skelList = () => `<div class="skel" aria-busy="true" aria-label="Loading">${[0, 1, 2].map(() => '<div class="skel-block" style="height:84px"></div>').join('')}</div>`;
// A small celebration on the orb when things get better: newly compliant, or another qualification verified
function celebrateIfBetter(s) {
  const verified = s.records.filter((r) => ['current', 'expiring'].includes(r.state)).length;
  const now = { overall: s.overall, verified };
  let before = null; try { before = JSON.parse(localStorage.getItem('sv-orb-last') || 'null'); } catch {}
  try { localStorage.setItem('sv-orb-last', JSON.stringify(now)); } catch {}
  if (!before || reducedMotion()) return;
  const nowOk = ['cleared', 'cleared_due_soon'].includes(now.overall), wasOk = ['cleared', 'cleared_due_soon'].includes(before.overall);
  const reason = nowOk && !wasOk ? 'You’re compliant!' : now.verified > before.verified ? 'Verified by SportsVIA' : null;
  if (!reason) return;
  const ring = app.querySelector('.orb-ring');
  if (!ring) return;
  const burst = document.createElement('span');
  burst.className = 'orb-burst'; burst.setAttribute('aria-hidden', 'true');
  burst.innerHTML = Array.from({ length: 14 }, (_, k) => `<i style="--a:${k * (360 / 14)}deg;--d:${70 + (k % 3) * 18}px;--t:${(k % 4) * 40}ms"></i>`).join('');
  ring.parentElement.appendChild(burst);
  ring.classList.add('celebrate');
  setTimeout(() => toast(reason), 350);
  setTimeout(() => { burst.remove(); ring.classList.remove('celebrate'); }, 2200);
}

// Top of the Home screen: greeting, then Digital ID and notifications as round buttons
function homeHeader(active) {
  const s = me;
  if (!active && /^#\/id(\?|$)/.test(location.hash)) active = 'id';
  return `<div class="topbar home-top">
      <a class="avatar avatar-link" href="#/me" aria-label="My details">${faceHtml(s.person)}</a>
      <div class="hello"><small>Hello</small><strong>${esc(s.person.givenName)}</strong></div>
      <div class="top-btns">
        <a class="icon-btn bell idbtn ${active === 'id' ? 'on' : ''}" href="${active === 'id' ? '#/' : '#/id'}" aria-label="${active === 'id' ? 'Close Digital ID' : 'Digital ID'}" ${active === 'id' ? 'aria-current="page"' : ''}>${icon(active === 'id' ? 'x' : 'qr', 22, 2)}</a>
        <a class="icon-btn bell" href="#/notifications" aria-label="Notifications${s.unread ? `, ${s.unread} new` : ''}">${icon('bell')}${s.unread ? `<span class="bell-n">${s.unread > 9 ? '9+' : s.unread}</span>` : ''}</a>
      </div>
    </div>`;
}
const topbar = (title, back = '#/') => `<div class="topbar"><a class="icon-btn" href="${back}" aria-label="Back">${icon('back')}</a><h1>${esc(title)}</h1><span class="spacer"></span></div>`;
async function refresh() { me = await api('/me'); afterMe(); }
// The last copy the service worker saved (cleared when you sign out)
async function savedJson(path) {
  try { const hit = await (await caches.open('sv-data')).match(path); return hit ? await hit.json() : null; } catch { return null; }
}
async function freshen() {
  document.body.classList.add('syncing');
  try {
    const before = JSON.stringify(me);
    const fresh = await api('/me'); afterMe();
    fetch('/api/config').then((r) => r.json()).then((c) => { config = c; }).catch(() => {});
    me = fresh;
    // Only redraw read-only screens, never a form someone's filling in
    const p = (location.hash.slice(1) || '/').split('?')[0].split('/').filter(Boolean)[0];
    if ((JSON.stringify(fresh) !== before || offlineSince !== null) && [undefined, 'org', 'id', 'quals', 'checks', 'docs'].includes(p)) render();
  } catch (e) {
    if (e.message !== 'Please sign in') { offlineSince = offlineSince ?? ''; const p = (location.hash.slice(1) || '/').split('/')[1]; if (!p || p === 'org') render(); }
  } finally { document.body.classList.remove('syncing'); }
}
// Whenever the passport loads: send any checks saved with no signal, and save checks for offline use
function afterMe() { loadQueued().then(() => { flushChecks(); setTimeout(warmChecks, 3000); }).catch(() => {}); }

// ------------------------------------------------------------ sign in
// ------------------------------------------------------------ invite link (#/join?t=…)
// Someone an organisation invited, who may never have heard of SportsVIA
async function viewJoin(params) {
  const t = params.get('t') || '';
  // Already signed in: the invitation pops up on Home
  if (!me) { try { me = await api('/me'); afterMe(); } catch { me = null; } }
  if (me) return go('#/');
  let inv;
  try { const r = await fetch('/api/invite/' + encodeURIComponent(t)); inv = await r.json(); if (!r.ok) throw new Error(inv.error); }
  catch (e) { return show(`<div class="login-hero"><img class="logo-orb" src="/brand/orb.svg" alt="SportsVIA"><h1>Invite link not found</h1><p class="muted">${esc(e.message || 'Ask the organisation to send it again.')}</p></div><a class="btn block" href="#/login">Sign in</a>`, { nav: false }); }
  if (inv.status === 'used') return show(`<div class="login-hero"><img class="logo-orb" src="/brand/orb.svg" alt="SportsVIA"><h1>Already answered</h1><p class="muted">This invitation from ${esc(inv.orgName)} has already been accepted or declined. Sign in to see your passport.</p></div><a class="btn block" href="#/login">Sign in</a>`, { nav: false });
  const first = String(inv.name || '').split(/\s+/)[0];
  show(`
    <div class="join-hero">
      ${inv.logoUrl ? `<img src="${esc(inv.logoUrl)}" alt="" class="org-logo-lg">` : `<img class="logo-orb" src="/brand/orb.svg" alt="">`}
      <h1>${first ? `Hi ${esc(first)}, ` : ''}${esc(inv.orgName)} has invited you</h1>
      <p class="muted">They use SportsVIA to keep track of the qualifications their staff and volunteers need.${inv.roles.length ? ` Role${inv.roles.length > 1 ? 's' : ''} offered: <strong>${esc(inv.roles.join(', '))}</strong>.` : ''}</p>
    </div>
    <section class="glass card join-what"><h2>What is SportsVIA?</h2>
      <ul class="join-list">
        <li>${icon('shield', 18)}<span><b>Your passport, free.</b> All your sport qualifications on your phone. It’s yours, even if you change clubs.</span></li>
        <li>${icon('check', 18, 2.8)}<span><b>Checked for you.</b> SportsVIA checks each certificate and reminds you before anything expires.</span></li>
        <li>${icon('qr', 18)}<span><b>A live Digital ID.</b> Show a coordinator you’re cleared to work or volunteer.</span></li>
        <li>${icon('lock', 18)}<span><b>Private.</b> ${esc(inv.orgName)} only sees what its roles need. You choose whether to accept.</span></li>
      </ul></section>
    <form class="glass card" id="f">
      <h2>Set up your passport</h2>
      <label class="field">Your email address<input type="email" name="email" value="${esc(inv.email)}" readonly></label>
      <p class="small muted" style="margin:6px 0 0">This is the address ${esc(inv.orgName)} invited. No password needed.</p>
      <button class="btn block" style="margin-top:14px">Set up my passport</button><div id="out"></div>
    </form>
    <p class="center small"><a href="/privacy.html" style="color:var(--muted)">Privacy Policy</a></p>`, { nav: false });
  const f = document.getElementById('f');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    const out = document.getElementById('out');
    try {
      const r = await fetch('/api/auth/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: inv.email, invite: t }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      out.innerHTML = d.devLink
        ? `<a class="btn block" style="margin-top:12px" href="${esc(d.devLink)}">Continue</a>`
        : `<div class="notice">Check your email for a sign-in link. It works once and expires in 15 minutes.</div>`;
      if (d.devLink) location.href = d.devLink;
    } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; btn.disabled = false; }
  };
}

function viewLogin(params) {
  const err = params.get('error');
  show(`
    <div class="login-hero"><img class="logo-orb" src="/brand/orb.svg" alt="SportsVIA"><h1>SportsVIA Passport</h1>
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
      const r = await fetch('/api/auth/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: f.email.value, next: (() => { try { const h = sessionStorage.getItem('sv-after'); return h ? '/' + h : undefined; } catch { return undefined; } })() }) });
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
    ${me.person.givenName && me.person.familyName && !me.person.dateOfBirth
      ? '<div class="login-hero" style="margin-top:30px"><h1>One more thing</h1><p class="muted">Please add your date of birth. It’s needed to check your Blue Card and other Working with Children Checks.</p></div>'
      : '<div class="login-hero" style="margin-top:30px"><h1>Welcome</h1><p class="muted">Let’s set up your SportsVIA Passport.</p></div>'}
    <form class="glass card" id="f">
      <div class="two">
        <label class="field">First name<input name="g" autocomplete="given-name" required value="${esc(given)}"></label>
        <label class="field">Last name<input name="f" autocomplete="family-name" required value="${esc(family)}"></label>
      </div>
      <label class="field">Date of birth<input name="dob" type="date" required autocomplete="bday" max="${new Date(Date.now() - 10 * 365.25 * 864e5).toISOString().slice(0, 10)}" value="${esc(me.person.dateOfBirth || '')}"></label>
      <label class="field">Mobile <span class="hint">optional</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0412 345 678" value="${esc(me.person.phone || '')}"></label>
      <p class="small muted">Use the name on your Blue Card and certificates so they can be matched. Your date of birth is needed to check your Blue Card and other Working with Children Checks.</p>
      <button class="btn block" style="margin-top:8px">Continue</button><div id="out"></div>
    </form>`, { nav: false });
  const f = document.getElementById('f');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await api('/profile', { method: 'POST', body: JSON.stringify({ givenName: f.g.value, familyName: f.f.value, phone: f.phone.value, dateOfBirth: f.dob.value }) });
      await refresh(); go('#/');
    } catch (e) { document.getElementById('out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
}

// ------------------------------------------------------------ home
const isWwccReq = (q) => [].concat(q.family || []).some((f) => /^wwcc/.test(f)) || /^wwcc/.test(q.qualTypeId || '');
// Each state where one of their roles needs a Working with Children Check, and whether it's sorted
function wwccStates(s) {
  const out = new Map();
  for (const r of allRoles(s)) for (const q of r.requirements.filter((q) => q.level === 'mandatory' && isWwccReq(q) && q.placeState && q.result !== 'exempt')) {
    const x = out.get(q.placeState) || { state: q.placeState, ok: true, roles: [] };
    if (!['met', 'expiring', 'grace', 'provisional', 'pending', 'manual_check'].includes(q.result)) x.ok = false;
    const rn = r.place ? `${r.positionName} at ${r.place}` : r.positionName;
    if (!x.roles.includes(rn)) x.roles.push(rn);
    out.set(q.placeState, x);
  }
  return [...out.values()].sort((a, b) => a.state.localeCompare(b.state));
}
// Everything about a person's Working with Children Checks, by state: what they hold, renewals, deadlines, first shifts
const daysTo = (d, today) => Math.round((new Date(`${d}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 864e5);
function wwccPlan(s) {
  const today = s.today;
  return wwccStates(s).map((x) => {
    const info = WWCC_STATES[x.state] || { name: x.state, check: 'Working with Children Check', firstShift: [] };
    const rec = s.records.filter((r) => (r.qualTypeId || '').startsWith('wwcc_') && (r.qualTypeId.match(/_(nsw|vic|wa|sa|tas|act|nt)$/)?.[1] || 'qld').toUpperCase() === x.state && !r.replacedBy)
      .sort((a, b) => String(b.expires || '').localeCompare(String(a.expires || '')))[0] || null;
    const left = rec?.expires ? daysTo(rec.expires, today) : null;
    const renewOpen = !!(info.renewFrom && left !== null && left <= info.renewFrom && left >= 0);
    const roles = allRoles(s).filter((r) => r.requirements.some((q) => isWwccReq(q) && q.placeState === x.state));
    const starts = roles.map((r) => r.startDate).filter(Boolean).sort();
    const firstStart = starts[0] || null;
    const newHere = firstStart && daysTo(firstStart, today) >= -7;
    const deadlines = [];
    if (x.state === 'VIC' && firstStart && daysTo(firstStart, today) > -21) {
      const by = new Date(`${firstStart}T00:00:00Z`); by.setUTCDate(by.getUTCDate() + 21);
      deadlines.push({ text: 'Add your organisation to your check in Service Victoria', by: by.toISOString().slice(0, 10), url: 'https://service.vic.gov.au/services/working-with-children-check-update-details/home' });
    }
    return { ...x, info, rec, left, renewOpen, firstStart, newHere, deadlines };
  });
}
function wwccHomeCard(s) {
  const plan = wwccPlan(s);
  const soon = plan.filter((x) => x.newHere && !x.ok);
  if (!plan.length || !((plan.length > 1 && plan.some((x) => !x.ok)) || soon.length || plan.some((x) => x.renewOpen) || plan.some((x) => x.deadlines.length))) return '';
  const title = soon.length ? 'Before your first shift' : plan.length > 1 && plan.some((x) => !x.ok) ? 'You need a check for each state' : 'Your Working with Children Checks';
  return `<section class="glass card"><h2>${esc(title)}</h2>
    ${plan.length > 1 ? `<p class="small muted" style="margin:-4px 0 8px">Your roles are in ${esc(plan.map((x) => x.info.name).join(' and '))}. Each state only accepts its own check.</p>` : ''}
    <ul class="list">${plan.map((x) => `<li class="row">${dot(x.ok ? (x.renewOpen ? 'warn' : 'ok') : 'bad')}<div class="grow"><div class="title">${esc(x.info.name)}: ${esc(x.info.check)}</div>
      <div class="meta">${x.ok ? (x.renewOpen ? `Renewal is open · ${x.left} days left` : x.left !== null ? `${x.left} days left` : 'Added') : 'Still needed'} · for ${esc(x.roles.join(', '))}</div></div>
      ${x.ok ? '' : `<a class="act bad" href="#/add?wwcc=1&state=${encodeURIComponent(x.state)}">Add</a>`}</li>`).join('')}</ul>
    <a class="btn ghost block" href="#/mywwcc" style="margin-top:10px">See what to do</a></section>`;
}
function viewMyWwcc() {
  const plan = wwccPlan(me);
  const fmt = (d) => d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  show(`
    ${topbar('Working with Children Checks', '#/')}
    ${plan.length ? '' : '<div class="glass card"><p class="muted" style="margin:0">None of your roles need a Working with Children Check yet.</p></div>'}
    ${plan.map((x) => `<section class="glass card wwcc-plan">
      <div class="title" style="font-weight:800;font-size:17px">${esc(x.info.name)}</div><div class="meta">${esc(x.info.check)} · for ${esc(x.roles.join(', '))}</div>
      ${x.rec ? `<div class="wwcc-ring ${x.left !== null && x.left < 0 ? 'bad' : x.renewOpen || (x.left !== null && x.left <= 30) ? 'warn' : 'ok'}"><b>${x.left === null ? '✓' : x.left < 0 ? 'Expired' : x.left}</b><span>${x.left === null ? 'No expiry' : x.left < 0 ? fmt(x.rec.expires) : `days left · ${fmt(x.rec.expires)}`}</span></div>`
        : `<div class="notice warn" style="margin-top:10px"><strong>Still needed.</strong> <a href="#/add?wwcc=1&state=${encodeURIComponent(x.state)}">Add your ${esc(x.info.check)}</a> or <a href="#/exempt?state=${encodeURIComponent(x.state)}">tell your organisation you’re exempt</a>.</div>`}
      ${x.renewOpen ? `<div class="notice info" style="margin-top:10px">Renewal is open: ${esc(x.info.name)} lets you renew ${esc(x.info.renewWords)}. <a href="${x.info.renewUrl}" target="_blank" rel="noopener">Renew now</a>, then add the new one here.</div>` : ''}
      ${x.deadlines.map((d) => `<div class="notice ${daysTo(d.by, me.today) < 0 ? 'warn' : 'info'}" style="margin-top:10px"><strong>${esc(d.text)}</strong> by ${fmt(d.by)}. <a href="${d.url}" target="_blank" rel="noopener">Open Service Victoria</a></div>`).join('')}
      ${x.newHere && x.info.firstShift?.length ? `<h3 class="small" style="margin:14px 0 6px">Before your first shift${x.firstStart && daysTo(x.firstStart, me.today) > 0 ? ` on ${fmt(x.firstStart)}` : ''}</h3><ul class="wwlist">${x.info.firstShift.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    </section>`).join('')}`);
}
function attentionItems(s) {
  const map = new Map();
  for (const r of allRoles(s)) {
    for (const q of r.requirements.filter((q) => q.level === 'mandatory' && !['met', 'manual_check', 'exempt'].includes(q.result))) {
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
  // Accepted provisionally: the real card still needs adding
  for (const rec of s.records) {
    if (rec.status === 'provisional' && !rec.replacedBy && !rec.updatePending && !map.has(rec.qualTypeId))
      map.set(rec.qualTypeId, { kind: 'qual', qualTypeId: rec.qualTypeId, label: rec.name, result: 'card_due', recordId: rec.id, roles: [] });
  }
  const order = { missing: 0, expired: 0, incomplete: 1, due_after_start: 2, grace: 2, expiring: 3, card_due: 3, pending: 4, provisional: 5 };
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
  if (q.result === 'card_due') return `<li class="row">${dot('warn')}<div class="grow"><div class="title">${esc(q.label)}</div>
    <div class="meta">Provisional · add your actual ${/blue card/i.test(q.label) ? 'blue card' : 'card'} once it arrives</div></div><a class="act none" href="#/add?type=${encodeURIComponent(q.qualTypeId)}&replaces=${encodeURIComponent(q.recordId)}">Add</a></li>`;
  const needsAction = ['missing', 'expired', 'incomplete', 'expiring', 'grace', 'due_after_start', 'wrong_state'].includes(q.result);
  const target = addLink(q);
  // Working with Children: an exemption they've asked for, or the way to ask
  if (needsAction && isWwccReq(q) && q.placeState) {
    const req = (me.exemptionRequests || []).find((x) => x.state === q.placeState && ['pending', 'declined'].includes(x.status));
    const exLink = `<a class="small" href="#/exempt?state=${encodeURIComponent(q.placeState)}">Exempt?</a>`;
    if (req?.status === 'pending') return `<li class="row">${dot('info')}<div class="grow"><div class="title">${esc(q.label)}</div>
      <div class="meta">Exemption requested · waiting for ${esc(req.orgName)} to approve${q.roles.length ? ' · needed for ' + esc(q.roles.join(', ')) : ''}</div></div><a class="act none" href="${target}">Add</a></li>`;
    return `<li class="row">${dot(tone)}<div class="grow"><div class="title">${esc(q.label)}</div>
      <div class="meta">${esc(label)}${q.roles.length ? ' · needed for ' + esc(q.roles.join(', ')) : ''}</div>
      ${req?.status === 'declined' ? `<div class="meta bad-text">${esc(req.orgName)} didn’t accept your exemption: ${esc(req.declineReason || '')}</div>` : ''}<div class="meta">${exLink}</div></div>
      <a class="act ${tone === 'bad' ? 'bad' : 'none'}" href="${target}">${q.result === 'expiring' || q.result === 'grace' ? 'Renew' : q.notApproved ? 'Fix' : 'Add'}</a></li>`;
  }
  const action = needsAction ? `<a class="act ${tone === 'bad' ? 'bad' : 'none'}" href="${target}">${q.result === 'expiring' || q.result === 'grace' ? 'Renew' : q.notApproved ? 'Fix' : 'Add'}</a>`
    : q.recordId ? `<a class="act none" href="#/qual/${q.recordId}">View</a>` : '';
  return `<li class="row">${dot(tone)}<div class="grow"><div class="title">${esc(q.label)}</div>
    <div class="meta">${esc(label)}${q.roles.length ? ' · needed for ' + esc(q.roles.join(', ')) : ''}</div></div>${action}</li>`;
}

function viewHome() {
  app.dataset.home = '1';
  const s = me, o = overallInfo(s);
  const active = allRoles(s);
  const ok = active.filter((r) => r.status !== 'not_cleared'), notOk = active.filter((r) => r.status === 'not_cleared');
  const onlyWaiting = notOk.length > 0 && notOk.every(roleWaiting);
  // One line under the orb that changes with its state
  const caption = s.overall === null
    ? ({ none: 'Welcome to your SportsVIA Passport', ok: 'All your qualifications are current', warn: 'Something expires soon: renew it in time',
      bad: 'Something has expired: tap the orb to fix it', info: 'SportsVIA is checking what you uploaded' }[o.tone] || 'Welcome to your SportsVIA Passport')
    : !active.length ? 'Linked: waiting for a role to be assigned'
    : o.provisional ? 'Compliant for now: add your actual card once it arrives'
    : s.overall === 'cleared' ? 'You’re compliant for every role'
    : s.overall === 'cleared_due_soon' ? 'You’re compliant, with renewals due soon'
    : o.waiting ? 'Nothing for you to do: waiting on others'
    : s.overall === 'partly_cleared' ? 'Compliant for some roles, not all of them'
    : s.overall === 'starting' ? (o.tone === 'ok' ? 'You’re ready for your first day' : 'Get everything in before your first day')
    : 'Tap the orb to see what to fix';
  const all = attentionItems(s);
  const waiting = all.filter((q) => q.result === 'pending'), items = all.filter((q) => q.result !== 'pending');
  // Renewals: only what expires in the next 60 days (anything in its grace period always shows)
  const RENEW_DAYS = 60;
  const horizon = new Date(Date.now() + 10 * 3600e3 + RENEW_DAYS * 86400e3).toISOString().slice(0, 10);
  // One line per certificate: older copies that a newer one has replaced are history, not renewals
  const dated = s.records.filter((r) => r.expires && !r.replacedBy && ['current', 'expiring', 'grace', 'provisional'].includes(r.state));
  const upcoming = dated.filter((r) => r.state === 'grace' || r.expires <= horizon)
    .sort((a, b) => a.expires.localeCompare(b.expires)).slice(0, 4);
  const nVerified = s.records.filter((r) => ['current', 'expiring', 'grace', 'provisional'].includes(r.state)).length;
  const nPending = s.records.filter((r) => r.state === 'pending').length;
  show(`
    ${homeHeader('status')}
    ${offlineNote()}
    ${s.invitations.map(invitationCard).join('')}
    ${workBanner(s)}
    <div class="tone-${o.tone}">
      <div class="orb-wrap"><button type="button" class="orb-info" id="orbinfo" aria-label="What the orb’s colours mean">${icon('info', 15, 2.4)}</button><a class="orb-ring orb-link" href="${s.records.length ? '#/quals' : '#/add'}" aria-label="${s.records.length ? 'See all my qualifications' : 'Add your first qualification'}"><div class="orb" role="status">
        ${icon(o.icon, 50, 2.8)}<div class="word">${esc(o.word)}</div><div class="sub">${esc(o.sub)}</div>${s.records.length ? '<div class="orb-more">Tap for details</div>' : ''}</div></a></div>
    </div>
    <p class="orb-caption">${esc(caption)}</p>
    <a class="glass card row" href="#/quals" style="padding:16px;margin-top:20px">
      <span class="dn-ic" style="width:48px;height:48px;border-radius:16px">${icon('shield', 24)}</span>
      <div class="grow"><div class="title" style="font-size:16px">My qualifications</div><div class="meta">${s.records.length ? `${nVerified} current${nPending ? ` · ${nPending} being checked` : ''}` : 'Nothing added yet'}</div></div>${icon('chev')}
    </a>
    ${shareCard(s)}
    ${installCard()}
    ${wwccHomeCard(s)}
    ${items.length ? `<section class="glass card"><h2>Needs attention</h2><ul class="list">${items.map(attentionRow).join('')}</ul></section>` : ''}
    ${waiting.length ? `<section class="glass card"><h2>Waiting on others</h2><p class="small muted" style="margin:-4px 0 6px">Nothing for you to do. We’ll let you know when it’s done.</p><ul class="list">${waiting.map(attentionRow).join('')}</ul></section>` : ''}
    ${upcoming.length ? `<section class="glass card"><h2>Renewals coming up</h2>${upcoming.map(renewalBar).join('')}</section>`
      : dated.length ? `<section class="glass card"><h2>Renewals coming up</h2><p class="muted" style="margin:0">Nothing expires in the next ${RENEW_DAYS} days. We’ll remind you when a renewal gets close.</p></section>` : ''}
    ${!s.records.length ? `<a class="btn block" style="margin-top:16px" href="#/add">Add your first qualification</a>` : ''}
  `, { tone: o.tone });
  bindInstallCard(); bindShareCard();
  bindInvitations();
  document.getElementById('orbinfo')?.addEventListener('click', orbInfoSheet);
  workSheetOnce(s);
  celebrateIfBetter(s);
}
// ------------------------------------------------------------ workplace tasks (Status tab)
// What an organisation is waiting on from you, outside your qualifications: equipment checks and documents to read
function workSummary(s) {
  const due = (s.checks || []).filter(checkPending), late = due.filter((c) => c.overdue), read = (s.documents || []).filter((d) => d.mustRead && !d.readAt);
  const bits = [late.length ? `${late.length} overdue check${late.length === 1 ? '' : 's'}` : due.length ? `${due.length} equipment inspection${due.length === 1 ? '' : 's'}` : '',
    read.length ? `${read.length} document${read.length === 1 ? '' : 's'} to read` : ''].filter(Boolean);
  const orgs = [...new Set([...due.map((c) => c.orgName), ...read.map((d) => d.orgName)])];
  return { n: due.length + read.length, late: late.length, bits, orgs };
}
function workBanner(s) {
  const w = workSummary(s);
  if (!w.n) return '';
  return `<a class="glass card work-banner ${w.late ? 'late' : ''}" href="#/org">
    <span class="wb-ic">${icon('clip', 22)}</span>
    <div class="grow"><div class="title">Workplace tasks</div><div class="meta">${esc(w.orgs.length === 1 ? w.orgs[0] : 'Your organisations')}: ${esc(w.bits.join(' and '))}</div></div>
    <span class="count-badge ${w.late ? 'late' : ''}">${w.n}</span></a>`;
}
// Once a day, a sheet when you open the app and something's waiting
function workSheetOnce(s) {
  const w = workSummary(s);
  if (!w.n) return;
  const key = `sv-work-${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}`;
  try { if (sessionStorage.getItem('sv-work-seen') || localStorage.getItem(key)) return; localStorage.setItem(key, '1'); sessionStorage.setItem('sv-work-seen', '1'); } catch { return; }
  setTimeout(async () => {
    if (location.hash && !['#/', '#'].includes(location.hash)) return;
    const ok = await confirmSheet({ title: `${w.late ? 'Overdue' : 'Outstanding'} tasks for your organisation${w.orgs.length === 1 ? '' : 's'}`,
      text: `${w.orgs.length === 1 ? w.orgs[0] : 'Your organisations'} ${w.orgs.length === 1 ? 'has' : 'have'} ${w.bits.join(' and ')} for you to do${w.late ? ', and something is overdue' : ''}.`, ok: 'Show me', cancel: 'Later' });
    if (ok) go('#/org');
  }, 600);
}
const ROLE_PILL = { cleared: ['ok', 'Compliant'], cleared_due_soon: ['ok', 'Compliant'], not_cleared: ['bad', 'Non-compliant'] };
// A role only waiting on the organisation or SportsVIA isn't shown as red: there's nothing to fix
const rolePill = (r) => (r.status === 'starting' ? [r.ready ? 'ok' : 'warn', `${r.ready ? 'Ready · ' : ''}Starts ${fmt(r.startDate)}`] : roleWaiting(r) ? ['info', r.blocking.every((b) => b.pendingWith === 'link') ? 'Linking pending' : 'Pending'] : ROLE_PILL[r.status]);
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
  // A renewal is already in and being checked: nothing to do
  if (r.updatePending) return `<a href="#/qual/${r.updatePending}" style="display:block;color:inherit;padding:8px 0">
    <div style="display:flex;justify-content:space-between;font-size:13px;gap:10px"><strong>${esc(r.name)}</strong>
    <span style="font-weight:700;color:var(--info-text)">Renewal being checked</span></div>
    <p class="small muted" style="margin:4px 0 0">Your current one counts until the new one is checked.</p></a>`;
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
    <span style="font-weight:700;color:${tone === 'ok' ? 'var(--ok-text)' : 'var(--warn-text)'}">${esc(tone === 'ok' ? when : label)}</span></div>
    <div class="bar ${tone === 'ok' ? '' : 'warn'}"><span style="width:${pct}%"></span></div></a>`;
}

// ------------------------------------------------------------ equipment checks (site inspections)
const checkPending = (c) => !c.done && !c.outOfService && !queuedIds.has(c.id);

// ------------------------------------------------------------ equipment checks with no signal
// A check done with no signal is saved on the phone (IndexedDB) and sent when the signal is back,
// keeping the time it was done. Each check's questions are saved ahead of time so it can be opened offline.
let queuedIds = new Set();
function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('sv-offline', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('checks', { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('checks', mode), st = tx.objectStore('checks');
    const req = fn(st); let out;
    if (req) req.onsuccess = () => { out = req.result; };
    tx.oncomplete = () => { db.close(); resolve(out); }; tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
const queuedChecks = () => idbDo('readonly', (st) => st.getAll()).catch(() => []);
async function loadQueued() { queuedIds = new Set((await queuedChecks()).map((x) => x.checkId)); return queuedIds.size; }
let flushing = false;
async function flushChecks() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  let sent = 0;
  try {
    for (const x of await queuedChecks()) {
      const fd = new FormData();
      fd.set('answers', JSON.stringify(x.answers)); fd.set('note', x.note || ''); fd.set('takenAt', x.takenAt);
      if (x.scanned) fd.set('scanned', '1');
      if (x.qr) fd.set('qr', x.qr);
      if (x.outOfService) fd.set('outOfService', '1');
      for (const [qid, blob] of Object.entries(x.photos || {})) fd.set(`photo_${qid}`, new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
      if (x.extra) fd.set('file', new File([x.extra], 'photo.jpg', { type: 'image/jpeg' }));
      let res;
      try { res = await fetch('/api/me/checks/' + encodeURIComponent(x.checkId), { method: 'POST', body: fd, credentials: 'same-origin' }); }
      catch { break; } // still no signal: try again later
      if (res.status === 401) break; // signed out: send after signing in
      if (res.ok) sent++;
      else { const d = await res.json().catch(() => null); toast(`Your check of ${x.name} couldn’t be sent: ${d?.error || 'something went wrong'}`, 'bad'); }
      await idbDo('readwrite', (st) => st.delete(x.key));
    }
  } finally { flushing = false; }
  await loadQueued();
  if (sent) { toast(`${sent} equipment inspection${sent === 1 ? '' : 's'} sent`, 'ok'); try { await refresh(); render(); } catch {} }
}
window.addEventListener('online', () => setTimeout(flushChecks, 1500));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flushChecks(); });
// Save each check's questions for offline use, once per app open, while there's signal
let checksWarmed = false;
async function warmChecks() {
  if (checksWarmed || !navigator.onLine || !me?.checks?.length) return;
  checksWarmed = true;
  for (const c of me.checks) { try { await fetch('/api/me/checks/' + encodeURIComponent(c.id), { credentials: 'same-origin' }); } catch { return; } }
}
const queuedNote = () => (queuedIds.size ? `<div class="offline-note queued">${icon(navigator.onLine ? 'clock' : 'nowifi', 15)} <span>${queuedIds.size} check${queuedIds.size === 1 ? '' : 's'} saved on your phone. ${queuedIds.size === 1 ? 'It’ll' : 'They’ll'} send when you’re connected.</span></div>` : '');
function checksCard(s) {
  const list = s.checks || [];
  if (!list.length) return '';
  const due = list.filter(checkPending), late = due.filter((c) => c.overdue);
  return `<a class="glass card row checks-card ${late.length ? 'has-late' : due.length ? 'has-due' : ''}" href="#/checks" style="padding:16px;margin-top:12px">
    <span class="dn-ic" style="width:48px;height:48px;border-radius:16px">${icon('clip', 24)}</span>
    <div class="grow"><div class="title" style="font-size:16px">Equipment inspections</div>
      <div class="meta">${late.length ? `<b class="late">${late.length} overdue</b>` : due.length ? `${due.length} to do · ${esc(due[0].due.toLowerCase())}` : 'All done for now'}</div></div>
    ${due.length ? `<span class="count-badge ${late.length ? 'late' : ''}">${due.length}</span>` : ''}${icon('chev')}</a>`;
}
function viewChecks() {
  const list = me.checks || [];
  const savedHere = list.filter((c) => queuedIds.has(c.id));
  const due = list.filter(checkPending).sort((a, b) => b.overdue - a.overdue), done = list.filter((c) => c.done && !c.outOfService), out = list.filter((c) => c.outOfService);
  const item = (c) => `<li><a class="row check-row ${c.outOfService ? 'is-out' : ''}" href="#/check/${esc(c.id)}">
    <span class="check-thumb">${c.photoUrl ? `<img src="${esc(c.photoUrl)}" alt="" loading="lazy">` : icon(c.kind === 'checklist' ? 'list' : 'clip', 22)}</span>
    <div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">${esc([c.place, c.location].filter(Boolean).join(' · ') || c.orgName)}</div>
      <div class="meta">${c.outOfService ? '<b class="late">Out of service: don’t use it</b>' : c.done ? `${c.done.flags ? '⚠︎ Problem reported' : 'Checked'} by ${esc(c.done.by)}` : c.overdue ? `<b class="late">Overdue · ${esc(c.due.replace(' today', ''))}</b>` : `<b class="due">${esc(c.due)}</b> · ${c.questionCount} question${c.questionCount === 1 ? '' : 's'}`}</div></div>${icon('chev', 18)}</a></li>`;
  show(`
    ${topbar(list.some((c) => c.kind === 'checklist') ? 'Checklists and inspections' : 'Equipment inspections')}
    ${queuedNote()}
    ${savedHere.length ? `<section class="glass card"><h2>Saved on your phone</h2><ul class="list">${savedHere.map((c) => `<li class="row check-row"><span class="check-thumb">${icon('clock', 20)}</span><div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">Done · waiting for a connection to send</div></div></li>`).join('')}</ul></section>` : ''}
    <p class="small muted" style="margin:0 0 12px">Checks your organisation has asked you to do. Anyone responsible can do each one; once it’s done, it’s done for everyone. Equipment inspections start by scanning the QR code on the equipment: tap + then Inspect equipment.</p>
    ${out.length ? `<section class="glass card out-card"><h2>Out of service</h2><ul class="list">${out.map(item).join('')}</ul></section>` : ''}
    ${due.length ? `<section class="glass card"><h2>To do</h2><ul class="list">${due.map(item).join('')}</ul></section>` : '<div class="glass card center"><p style="margin:0">All done. Nice work.</p></div>'}
    ${done.length ? `<section class="glass card"><h2>Done</h2><ul class="list">${done.map(item).join('')}</ul></section>` : ''}
  `);
}
// Equipment QR codes only work when scanned inside the app. Opened from the phone's own camera: explain, and offer the scanner.
function viewQr() {
  show(`${topbar('Inspect equipment', '#/')}
    <div class="glass card center scan-gate"><span class="scan-gate-ic">${icon('qr', 30, 2)}</span>
      <h2 style="margin:12px 0 6px">Scan it in the SportsVIA app</h2>
      <p class="meta" style="margin:0 0 16px">Equipment inspections start by scanning the QR code with the scanner in this app, so your organisation knows the check was done at the equipment.</p>
      <a class="btn block" href="#/scan">${icon('qr', 18)} Open the scanner</a>
      <p class="small muted" style="margin:12px 0 0">Next time: tap <b>+</b> at the bottom, then <b>Inspect equipment</b>.</p></div>`);
}

// Scanned codes, per check, for this visit. The code only ever comes from the in-app scanner.
const scanKey = (id) => 'sv-scan-' + id;
const scannedToken = (id) => { try { return sessionStorage.getItem(scanKey(id)); } catch { return null; } };
const rememberScan = (id, token) => { try { sessionStorage.setItem(scanKey(id), token); } catch { /* private mode */ } };
const forgetScan = (id) => { try { sessionStorage.removeItem(scanKey(id)); } catch { /* ignore */ } };
async function qrHashOf(token) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('sv-qr:' + token)));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The in-app scanner: camera → read the code → open that equipment's inspection
async function viewScan() {
  show(`${topbar('Inspect equipment', '#/')}
    <div class="scan-wrap"><video id="scv" playsinline muted autoplay></video>
      <div class="scan-frame"><i></i><i></i><i></i><i></i><span class="scan-sweep"></span></div></div>
    <p class="scan-hint" id="schint">Point your camera at the QR code on the equipment.</p>
    <div id="scmsg"></div>`);
  const video = document.getElementById('scv'), hint = document.getElementById('schint'), msgBox = document.getElementById('scmsg');
  let stream = null, done = false;
  const stop = () => { done = true; stream?.getTracks().forEach((t) => t.stop()); };
  const problem = (text, again = true) => {
    stop();
    document.querySelector('.scan-wrap')?.setAttribute('hidden', ''); hint.textContent = '';
    msgBox.innerHTML = `<div class="glass card center"><p style="margin:0 0 12px">${esc(text)}</p>${again ? `<button class="btn block" id="scagain">${icon('qr', 18)} Scan again</button>` : ''}</div>`;
    document.getElementById('scagain')?.addEventListener('click', () => viewScan());
  };
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); }
  catch { return problem('The camera is needed to scan. Allow camera access for SportsVIA in your browser settings, then try again.'); }
  if (location.hash !== '#/scan') return stop();
  video.srcObject = stream;
  try { await video.play(); } catch { /* autoplay */ }
  let detector = null;
  try { if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; }
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  let lastBad = '';
  const found = async (text) => {
    const m = String(text).match(/#\/q\/([A-Za-z0-9_-]{8,64})/);
    if (!m) { if (text !== lastBad) { lastBad = text; hint.textContent = 'That’s not a SportsVIA equipment code. Try the sticker on the equipment.'; } return false; }
    stop(); navigator.vibrate?.(40);
    hint.textContent = 'Opening the inspection…';
    const token = m[1];
    let id = null;
    try { id = (await api('/me/checks/qr/' + encodeURIComponent(token))).id; }
    catch (e) {
      if (!(e instanceof TypeError)) { problem(e.message); return true; }
      // No signal: match the code against the checks saved on this phone
      const h = await qrHashOf(token);
      id = (me?.checks || []).find((c) => c.qrHash === h)?.id || null;
      if (!id) { problem('No connection, and this equipment isn’t one of the checks saved on your phone.'); return true; }
    }
    rememberScan(id, token);
    go(`#/check/${id}`);
    return true;
  };
  const tick = async () => {
    if (done) return;
    if (location.hash !== '#/scan') return stop();
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        let text = null;
        if (detector) text = (await detector.detect(video))[0]?.rawValue || null;
        else {
          const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * k); canvas.height = Math.round(video.videoHeight * k);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          text = decodeQR(ctx.getImageData(0, 0, canvas.width, canvas.height));
        }
        if (text && await found(text)) return;
      } catch { /* try the next frame */ }
    }
    setTimeout(tick, detector ? 150 : 220);
  };
  tick();
}

// ------------------------------------------------------------ My organisation (Home tab): compliance work there
const orgPending = (s) => (s.checks || []).filter(checkPending).length + (s.documents || []).filter((d) => d.mustRead && !d.readAt).length;
function viewMyOrg() {
  const s = me;
  if (!s.organisations.length) return go('#/');
  const initials = (n) => n.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const logo = (org, cls = 'org-logo-lg') => (org.logoUrl ? `<img src="${esc(org.logoUrl)}" alt="" class="${cls}">` : `<span class="${cls} mono">${esc(initials(org.orgName))}</span>`);
  const pendingFor = (org) => (s.checks || []).filter((c) => c.orgId === org.orgId && checkPending(c)).length + (s.documents || []).filter((d) => d.orgId === org.orgId && docToRead(d)).length;
  // More than one organisation: one at a time, with a switcher (remembered on this device)
  let pick = null; try { pick = localStorage.getItem('sv-org-pick'); } catch {}
  const org = s.organisations.find((o) => o.orgId === pick) || [...s.organisations].sort((a, b) => pendingFor(b) - pendingFor(a))[0];
  const checks = (s.checks || []).filter((c) => c.orgId === org.orgId), docs = (s.documents || []).filter((d) => d.orgId === org.orgId);
  const due = checks.filter(checkPending).sort((a, b) => b.overdue - a.overdue), toRead = docs.filter(docToRead);
  const roles = org.roles.filter((r) => !r.ended);
  const notOk = roles.filter((r) => r.status === 'not_cleared' && !roleWaiting(r)).length;
  const [st, sl] = !roles.length ? ['none', 'No role yet'] : notOk ? ['bad', `Not compliant for ${notOk === roles.length ? (roles.length === 1 ? 'your role' : 'your roles') : `${notOk} of ${roles.length} roles`}`] : roles.every((r) => r.status === 'starting') ? ['info', 'Starting soon'] : ['ok', 'Compliant for every role'];
  const checkState = (c) => (c.outOfService ? ['bad', 'Out of service'] : c.done ? [c.done.flags ? 'warn' : 'ok', c.done.flags ? 'Problem reported' : 'Done'] : c.overdue ? ['bad', 'Overdue'] : ['warn', c.due]);
  const upNext = [
    ...due.map((c) => ({ href: `#/check/${c.id}`, ic: c.kind === 'checklist' ? 'list' : 'clip', tone: c.overdue ? 'bad' : 'warn', t: c.kind === 'checklist' ? c.name : `Check ${c.name}`, m: c.overdue ? `Overdue · ${c.due.replace(' today', '')}` : c.due })),
    ...toRead.map((d) => ({ href: `#/doc/${d.id}`, ic: 'doc', tone: 'warn', t: `Read ${d.title}`, m: `${d.categoryWord} · confirm you’ve read it` })),
  ];
  const tiles = [...checks].sort((a, b) => (checkPending(b) - checkPending(a)) || (b.overdue - a.overdue) || a.name.localeCompare(b.name));
  const docsSorted = [...docs].sort((a, b) => (docToRead(b) - docToRead(a)) || a.title.localeCompare(b.title));
  show(`
    ${homeHeader('org')}
    ${queuedNote()}
    ${s.invitations.map(invitationCard).join('')}
    ${s.organisations.length > 1 ? `<div class="org-switch" role="tablist">${s.organisations.map((o) => `<button role="tab" aria-selected="${o === org}" class="${o === org ? 'on' : ''}" data-org="${esc(o.orgId)}">${logo(o, 'org-logo-xs')}<span class="org-tile-name">${esc(o.orgName.replace(/\s*\(.*?\)\s*/g, ' ').trim())}</span>${pendingFor(o) ? `<b class="count-badge">${pendingFor(o)}</b>` : ''}</button>`).join('')}</div>` : ''}
    <section class="org-hero" style="${org.accent ? `--org-accent:${esc(org.accent)}` : ''}">
      ${logo(org)}
      <div class="grow"><div class="org-hero-name">${esc(org.orgName)}</div>
        <div class="org-hero-meta">${pill(st, sl)}</div></div>
    </section>
    <section class="glass card">
      <div class="org-sect-h"><h2>Up next</h2>${upNext.length ? `<span class="count-badge ${upNext.some((x) => x.tone === 'bad') ? 'late' : ''}">${upNext.length}</span>` : ''}</div>
      ${upNext.length ? `<ul class="up-next">${upNext.map((x) => `<li><a class="un-row t-${x.tone}" href="${x.href}"><span class="un-ic">${icon(x.ic, 20)}</span><div class="grow"><div class="title">${esc(x.t)}</div><div class="meta">${esc(x.m)}</div></div>${icon('chev', 18)}</a></li>`).join('')}</ul>`
        : `<div class="all-done">${dot('ok')}<span>Nothing waiting. You’re up to date with ${esc(org.orgName)}.</span></div>`}
    </section>
    ${[['Checklists', tiles.filter((c) => c.kind === 'checklist')], ['Equipment inspections', tiles.filter((c) => c.kind !== 'checklist')]].filter(([, list]) => list.length).map(([title, list]) => `<section class="glass card"><div class="org-sect-h"><h2>${title}</h2><a class="more-link" href="#/checks">All ${icon('chev', 14)}</a></div>
      <ul class="eq-list">${list.slice(0, 6).map((c) => { const [t, l] = checkState(c); return `<li><a class="eq-row t-${t} ${c.outOfService ? 'is-out' : ''}" href="#/check/${esc(c.id)}">
        <span class="eq-thumb">${c.photoUrl ? `<img src="${esc(c.photoUrl)}" alt="" loading="lazy">` : icon(c.kind === 'checklist' ? 'list' : 'clip', 24, 2)}</span>
        <span class="grow eq-txt"><span class="eq-name">${esc(c.name)}</span><span class="eq-where">${esc([c.place, c.location].filter(Boolean).join(' · ') || (c.kind === 'checklist' ? `${c.questionCount} tasks` : 'Equipment inspection'))}</span>${pill(t, l)}</span>
        ${['warn', 'bad'].includes(t) && !c.outOfService ? `<span class="eq-go">${c.kind === 'checklist' ? 'Start' : c.needsScan ? 'Scan' : 'Inspect'}</span>` : icon('chev', 18)}</a></li>`; }).join('')}</ul></section>`).join('')}
    ${docs.length ? (() => { const toRead = docsSorted.filter(docToRead);
      return `<section class="glass card"><div class="org-sect-h"><h2>Policies and documents</h2>${toRead.length ? `<span class="count-badge">${toRead.length}</span>` : ''}</div>
      ${toRead.length ? `<p class="meta" style="margin:-4px 0 6px">To read</p><ul class="list">${toRead.slice(0, 5).map((d) => `<li><a class="row check-row" href="#/doc/${esc(d.id)}">${docIcon(d)}<div class="grow"><div class="title">${esc(d.title)}</div>
        <div class="meta">${esc(d.categoryWord)}${d.place ? ` · ${esc(d.place)}` : ''}</div></div>${pill('warn', 'To read')}</a></li>`).join('')}</ul>${toRead.length > 5 ? `<p class="meta" style="margin:6px 0 0">and ${toRead.length - 5} more to read</p>` : ''}`
        : `<div class="all-done">${dot('ok')}<span>You’ve read everything you need to.</span></div>`}
      <a class="btn ghost block docs-btn" href="#/docs">${icon('doc', 18)} View documents <span class="docs-n">${docs.length}</span></a></section>`; })() : ''}
    ${reportCard(org)}
    <section class="glass card"><div class="org-sect-h"><h2>Your roles</h2></div>
      ${roles.map((r) => { const [t, l] = rolePill(r); return `<div class="role-line"><div class="grow"><div class="title">${esc(r.positionName)}</div><div class="meta">${esc([r.place, r.upcoming ? `starts ${fmt(r.startDate)}` : '', r.endDate ? `ends ${fmt(r.endDate)}` : ''].filter(Boolean).join(' · ') || 'Whole organisation')}</div></div>${pill(t, l)}</div>`; }).join('') || '<p class="meta">No role assigned yet</p>'}
      <a class="org-foot" href="#/orgs">${icon('link', 16)}<span class="grow">Your link and what they can see</span>${icon('chev', 16)}</a>
    </section>
  `);
  bindInvitations();
  for (const b of document.querySelectorAll('[data-org]')) b.onclick = () => { try { localStorage.setItem('sv-org-pick', b.dataset.org); } catch {} viewMyOrg(); };
}

// ------------------------------------------------------------ policies and documents
const docToRead = (d) => d.mustRead && !d.readAt;
const DOC_ORDER = ['position', 'policy', 'procedure', 'form', 'guide', 'other'];
const DOC_PLURAL = { position: 'Your position descriptions', policy: 'Policies', procedure: 'Procedures', form: 'Forms', guide: 'Guides', other: 'Other documents' };
const typeTag = (t) => `<span class="doc-tag t-${esc(t)}">${esc(String(t).toUpperCase())}</span>`;
// The organisation's chosen colour and emoji for a document, or the file type if they haven't chosen one
const docIcon = (d) => d.iconColor || d.iconEmoji ? `<span class="doc-ico c-${esc(d.iconColor || 'grey')}${d.iconEmoji ? '' : ' txt'}" aria-hidden="true">${d.iconEmoji ? esc(d.iconEmoji) : esc(String(d.type).toUpperCase())}</span>` : typeTag(d.type);
function docsCard(s) {
  const list = s.documents || [];
  if (!list.length) return '';
  const toRead = list.filter(docToRead).length;
  return `<a class="glass card row checks-card ${toRead ? 'has-due' : ''}" href="#/docs" style="padding:16px;margin-top:12px">
    <span class="dn-ic" style="width:48px;height:48px;border-radius:16px">${icon('doc', 24)}</span>
    <div class="grow"><div class="title" style="font-size:16px">Policies and documents</div>
      <div class="meta">${toRead ? `${toRead} to read and confirm` : `${list.length} from your organisation${new Set(list.map((d) => d.orgId)).size > 1 ? 's' : ''}`}</div></div>
    ${toRead ? `<span class="count-badge">${toRead}</span>` : ''}${icon('chev')}</a>`;
}
function viewDocs() {
  const list = me.documents || [];
  const toRead = list.filter(docToRead);
  const row = (d) => `<li><a class="row check-row" href="#/doc/${esc(d.id)}">${docIcon(d)}<div class="grow"><div class="title">${esc(d.title)}</div>
    <div class="meta">${esc(d.orgName)}${d.place ? ` · ${esc(d.place)}` : ''}</div>
    <div class="meta">${docToRead(d) ? '<b class="due">Please read and confirm</b>' : d.readAt ? 'You’ve confirmed you’ve read this' : `Updated ${fmt(d.updatedAt.slice(0, 10))}`}</div></div>${icon('chev', 18)}</a></li>`;
  show(`
    ${topbar('Policies and documents')}
    <p class="small muted" style="margin:0 0 12px">Shared with you by your organisations for your roles.</p>
    ${toRead.length ? `<section class="glass card read-first"><h2>To read</h2><ul class="list">${toRead.map(row).join('')}</ul></section>` : ''}
    ${DOC_ORDER.filter((c) => list.some((d) => d.category === c && !docToRead(d))).map((c) => `<section class="glass card"><h2>${DOC_PLURAL[c]}</h2><ul class="list">${list.filter((d) => d.category === c && !docToRead(d)).map(row).join('')}</ul></section>`).join('')}
    ${list.length ? '' : '<div class="glass card center"><p style="margin:0">Nothing shared with you yet.</p></div>'}
  `);
}
function viewDoc(id) {
  const d = (me.documents || []).find((x) => x.id === id);
  if (!d) return go('#/docs');
  const size = d.size > 1048576 ? `${(d.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(d.size / 1024))} KB`;
  show(`
    ${topbar(d.categoryWord, '#/docs')}
    <section class="glass card doc-hero">${docIcon(d)}<div class="label" style="margin-top:14px">${esc(d.orgName)}${d.place ? ` · ${esc(d.place)}` : ''}</div>
      <h2 style="margin:4px 0 6px;font-size:22px">${esc(d.title)}</h2>
      ${d.description ? `<p class="muted" style="margin:0 0 10px">${esc(d.description)}</p>` : ''}
      <div class="meta">${esc(d.filename)} · ${size} · updated ${fmt(d.updatedAt.slice(0, 10))}${d.version > 1 ? ` · version ${d.version}` : ''}</div>
      ${d.viewable ? `<a class="btn block" style="margin-top:16px" href="#/read/${esc(d.id)}" id="openit">${icon('doc', 18)} Read it</a>`
        : `<p class="small muted" style="margin:14px 0 0">This file can’t be shown in SportsVIA. Ask ${esc(d.orgName)} to share it as a PDF.</p>`}</section>
    ${d.mustRead ? (d.readAt
      ? `<div class="glass card row" style="padding:14px">${dot('ok')}<div class="grow"><div class="title">${d.category === 'position' ? 'You’ve confirmed you’ve read and agree to this' : 'You’ve confirmed you’ve read this'}</div><div class="meta">${fmt(d.readAt.slice(0, 10))}</div></div></div>`
      : d.category === 'position' ? `<section class="glass card"><h2>Read and agree to it</h2><p class="small muted" style="margin:0">${esc(d.orgName)} asks you to read your position description and confirm you agree to it. Tap <b>Read it</b>, then confirm at the bottom.</p></section>`
      : `<section class="glass card"><h2>Confirm you’ve read it</h2><p class="small muted" style="margin:0">${esc(d.orgName)} has asked everyone in your role to read this ${esc(d.categoryWord.toLowerCase())}. Tap <b>Read it</b>, then confirm at the bottom once you’ve read it.</p></section>`)
      : ''}
  `);
  const ack = document.getElementById('ack'), btn = document.getElementById('confirm');
  if (ack) {
    ack.onchange = () => { btn.disabled = !ack.checked; };
    btn.onclick = async () => {
      btn.disabled = true;
      try { await api(`/me/documents/${encodeURIComponent(d.id)}/read`, { method: 'POST', body: '{}' }); } catch (e) { btn.disabled = false; return toast(e.message, 'bad'); }
      await refresh(); toast('Thanks, that’s recorded.'); go('#/docs');
    };
  }
}

// ---------------------------------------------------------------- document viewer
// Documents open here, inside SportsVIA, not as a download: PDFs are drawn page by page with PDF.js,
// images and text files are shown directly.
let pdfjsLib = null;
async function loadPdfJs() {
  if (!pdfjsLib) {
    pdfjsLib = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  }
  return pdfjsLib;
}
// Every page carries a faint watermark with who is viewing it and when, so a screenshot or a photo
// of the screen shows where it came from
const markText = () => `${[me.person.givenName, me.person.familyName].filter(Boolean).join(' ') || me.person.email} · ${new Date().toLocaleDateString('en-AU')} · SportsVIA`;
function stampCanvas(c, text) {
  const g = c.getContext('2d'), w = c.width, h = c.height;
  const size = Math.max(14, Math.round(w / 26));
  g.save();
  g.font = `700 ${size}px system-ui, -apple-system, sans-serif`;
  g.fillStyle = 'rgba(40, 60, 50, 0.13)';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.translate(w / 2, h / 2); g.rotate(-Math.PI / 6);
  const stepX = g.measureText(text).width + size * 5, stepY = size * 9, span = Math.hypot(w, h);
  for (let y = -span; y < span; y += stepY) for (let x = -span + ((y / stepY) % 2 ? stepX / 2 : 0); x < span; x += stepX) g.fillText(text, x, y);
  g.restore();
}
function markLayer(text) {
  const svgMark = `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='200'><text x='180' y='100' text-anchor='middle' transform='rotate(-30 180 100)' font-family='system-ui,sans-serif' font-size='15' font-weight='700' fill='rgba(127,140,130,0.22)'>${text.replace(/[<>&'"]/g, '')}</text></svg>`;
  return `<div class="reader-mark" style="background-image:url(&quot;data:image/svg+xml,${encodeURIComponent(svgMark)}&quot;)"></div>`;
}
async function viewReader(id) {
  const d = (me.documents || []).find((x) => x.id === id);
  if (!d) return go('#/docs');
  if (!d.viewable) return go('#/doc/' + id);
  const canConfirm = d.mustRead && !d.readAt;
  show(`<div class="reader">
    <header class="reader-top"><a class="icon-btn" href="#/doc/${esc(d.id)}" aria-label="Close">${icon('x', 20)}</a>
      <div class="grow"><div class="title">${esc(d.title)}</div><div class="meta" id="rdmeta">${esc(d.orgName)}</div></div>
      <div class="reader-zoom" ${d.contentType === 'application/pdf' ? '' : 'hidden'}><button class="icon-btn" id="zout" aria-label="Zoom out">−</button><button class="icon-btn" id="zin" aria-label="Zoom in">+</button></div></header>
    <div class="reader-body" id="rdbody"><div class="reader-wait">Opening…</div></div>
    ${canConfirm ? `<div class="reader-foot"><button class="btn block" id="rdconfirm">${d.category === 'position' ? 'I’ve read and agree to my position description' : 'I’ve read and understood this'}</button></div>` : ''}
  </div>`, { nav: false });
  const body = document.getElementById('rdbody');
  body.oncontextmenu = (e) => e.preventDefault();
  let res;
  try { res = await fetch(d.fileUrl, { credentials: 'same-origin', headers: { 'x-sv-viewer': '1' } }); } catch { res = null; }
  if (!res || !res.ok) { body.innerHTML = `<div class="error" style="margin:20px">Couldn’t open this document. Check your connection and try again.</div>`; return; }
  const type = d.contentType;
  if (type === 'text/plain') {
    body.innerHTML = `<div class="reader-textwrap"><pre class="reader-text">${esc(await res.text())}</pre>${markLayer(markText())}</div>`;
  } else if (type.startsWith('image/')) {
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.className = 'reader-page';
    c.getContext('2d').drawImage(bmp, 0, 0); stampCanvas(c, markText()); body.innerHTML = ''; body.append(c);
  } else {
    let pdf;
    try { pdf = await (await loadPdfJs()).getDocument({ data: new Uint8Array(await res.arrayBuffer()), isEvalSupported: false }).promise; }
    catch { body.innerHTML = `<div class="error" style="margin:20px">This PDF couldn’t be opened. Ask ${esc(d.orgName)} to check the file.</div>`; return; }
    document.getElementById('rdmeta').textContent = `${d.orgName} · ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}`;
    let zoom = 1;
    const draw = async () => {
      body.innerHTML = '';
      const width = Math.min(body.clientWidth - 16, 900) * zoom;
      const slots = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = width / vp1.width, ratio = window.devicePixelRatio || 1;
        const vp = page.getViewport({ scale: scale * ratio });
        const c = document.createElement('canvas'); c.className = 'reader-page';
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        c.style.width = `${Math.floor(vp.width / ratio)}px`; c.style.height = `${Math.floor(vp.height / ratio)}px`;
        c.dataset.n = i; body.append(c); slots.push({ c, page, vp, done: false });
      }
      // Draw pages as they come into view
      const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) {
        const s = slots[Number(e.target.dataset.n) - 1];
        if (!s.done) { s.done = true; s.page.render({ canvasContext: s.c.getContext('2d'), viewport: s.vp }).promise.then(() => stampCanvas(s.c, markText())).catch(() => {}); }
      } }, { root: body, rootMargin: '600px 0px' });
      for (const s of slots) io.observe(s.c);
    };
    await draw();
    document.getElementById('zin').onclick = () => { zoom = Math.min(3, zoom + 0.5); draw(); };
    document.getElementById('zout').onclick = () => { zoom = Math.max(1, zoom - 0.5); draw(); };
  }
  const cf = document.getElementById('rdconfirm');
  if (cf) cf.onclick = async () => {
    cf.disabled = true;
    try { await api(`/me/documents/${encodeURIComponent(d.id)}/read`, { method: 'POST', body: '{}' }); } catch (e) { cf.disabled = false; return toast(e.message, 'bad'); }
    await refresh(); toast('Thanks, that’s recorded.'); go('#/docs');
  };
}

// A photo as a JPEG no bigger than max px on its long side
async function fitJpeg(file, max = 1400) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Couldn’t read that photo'))), 'image/jpeg', 0.84));
}
const rangeText = (q) => (q.min != null && q.max != null ? `${q.min}–${q.max}` : q.min != null ? `at least ${q.min}` : q.max != null ? `no more than ${q.max}` : '') + (q.unit && (q.min != null || q.max != null) ? ` ${q.unit}` : '');
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
async function viewCheck(id) {
  const [cid, qs] = String(id).split('?');
  let scanned = new URLSearchParams(qs || location.hash.split('?')[1] || '').get('scanned') === '1';
  let c;
  try { c = await api('/me/checks/' + encodeURIComponent(cid)); } catch (e) {
    const msg = e instanceof TypeError ? 'No connection, and this check hasn’t been saved on your phone yet. Open the app once while connected and your checks are saved for next time.' : e.message;
    return show(`${topbar('Check', '#/checks')}<div class="error">${esc(msg)}</div>`);
  }
  const qr = c.needsScan ? scannedToken(c.id) : null;
  if (c.needsScan && !qr) {
    return show(`${topbar(c.name, '#/checks')}
      ${c.photoUrl ? `<div class="find-photo"><img src="${esc(c.photoUrl)}" alt="Photo of the ${esc(c.name)}"></div>` : ''}
      <section class="glass card find-card"><h2 style="margin:0 0 10px">Where to find it</h2>
        <div class="find-row">${icon('pin', 18)}<div><b>${esc([c.place, c.location].filter(Boolean).join(' · ') || c.orgName)}</b>${c.accessNote ? `<div class="meta" style="margin-top:4px">${esc(c.accessNote)}</div>` : ''}</div></div></section>
      <div class="glass card center scan-gate"><span class="scan-gate-ic">${icon('qr', 30, 2)}</span>
        <h2 style="margin:12px 0 6px">Scan to start</h2>
        <p class="meta" style="margin:0 0 16px">At the ${esc(c.name)}, scan its QR code with the SportsVIA scanner to start the inspection.</p>
        <a class="btn block" href="#/scan">${icon('qr', 18)} Scan the QR code</a></div>`);
  }
  const answers = {}, photos = {};
  let extra = null;
  // Is this answer a problem? (the same rules the server applies)
  const wrong = (q, a) => {
    if (a === undefined || a === '' || a === null) return false;
    if (q.kind === 'task') return typeof a === 'object';
    if (q.kind === 'yesno') return a !== q.good;
    if (q.kind === 'number') { const v = Number(a); return (q.min != null && v < q.min) || (q.max != null && v > q.max); }
    if (q.kind === 'choice') return (q.bad || []).includes(a);
    if (q.kind === 'date') return a <= addDays(c.today, q.warnDays ?? 30);
    return false;
  };
  const flagWord = (q, a) => (q.kind === 'task' ? 'Not done' : q.kind === 'number' ? (q.min != null && Number(a) < q.min ? `Below the safe range (${rangeText(q)})` : `Above the safe range (${rangeText(q)})`) : q.kind === 'date' ? (a < c.today ? 'Expired' : `Expires within ${q.warnDays ?? 30} days`) : 'Not right');
  const input = (q) => ({
    task: `<div class="task-q"><button type="button" class="task-done" data-a="done">${icon('check', 22, 3)} Done</button><button type="button" class="task-skip" data-skip="1">Couldn’t do it</button></div>
      <textarea class="task-why" rows="2" maxlength="300" placeholder="Why not? (required)" hidden></textarea>`,
    yesno: `<div class="yn"><button type="button" data-a="yes">${icon('check', 22, 3)} Yes</button><button type="button" data-a="no">${icon('x', 22, 3)} No</button></div>`,
    number: `<div class="reading"><input type="number" inputmode="decimal" step="any" placeholder="Reading"><span>${esc(q.unit || '')}</span></div>${rangeText(q) ? `<div class="q-hint">Safe range: ${esc(rangeText(q))}</div>` : ''}`,
    choice: `<div class="choices">${(q.options || []).map((o) => `<button type="button" data-a="${esc(o)}">${esc(o)}</button>`).join('')}</div>`,
    photo: `<label class="btn ghost block photo-q">${icon('camera', 18)} <span>Take the photo</span><input type="file" accept="image/*" capture="environment" hidden></label><img class="q-photo" hidden alt="">`,
    date: `<input type="date" class="q-date">${q.warnDays ? `<div class="q-hint">Flags if it expires within ${q.warnDays} days</div>` : ''}`,
    text: `<textarea rows="2" maxlength="500" placeholder="Type your answer"></textarea>`,
  }[q.kind] || '');
  show(`
    ${topbar(c.name, '#/checks')}
    ${c.photoUrl ? `<img class="check-hero" src="${esc(c.photoUrl)}" alt="${esc(c.name)}">` : ''}
    <div class="check-head"><div class="label">${esc(c.orgName)}</div><h2 style="margin:2px 0 4px">${esc(c.name)}</h2>
      <div class="meta">${esc([c.place, c.location].filter(Boolean).join(' · '))}</div>
      ${c.outOfService ? `<div class="notice bad" style="margin-top:10px"><b>Out of service: don’t use it.</b>${c.outOfService.note ? ` “${esc(c.outOfService.note)}”` : ''} You can still check it, for example once it’s been fixed.</div>`
        : c.done ? `<div class="notice" style="margin-top:10px">Already checked ${c.done.by === 'You' ? 'by you' : 'by ' + esc(c.done.by)} this ${({ daily: 'day', weekly: 'week', monthly: 'month' })[c.frequency]}. You can check it again if something’s changed.</div>`
        : `<div class="pill-due ${c.overdue ? 'late' : ''}">${c.overdue ? 'Overdue · ' + esc(c.due.replace(' today', '')) : esc(c.due)}</div>`}
      ${scanned ? `<div class="scan-ok">${icon('check', 14, 3)} Scanned at the equipment</div>` : ''}</div>
    <form id="cf">
      ${c.questions.map((q, i) => `<section class="glass card check-q" data-q="${esc(q.id)}"><div class="q-n">${i + 1}</div><div class="grow"><div class="q-text">${esc(q.text)}</div>
        ${input(q)}<div class="q-flag" hidden>${icon('bang', 14, 3)} <span></span>. This will be flagged to ${esc(c.orgName)}</div></div></section>`).join('')}
      <section class="glass card"><label class="field" style="margin:0" id="notewrap"><span id="notelabel">Anything to add? (optional)</span><textarea name="note" rows="3" maxlength="1000" placeholder="e.g. what you found, what you did"></textarea></label>
        <label class="check-line oos-line" id="ooswrap" hidden><input type="checkbox" id="oos"> Take it out of service until it’s fixed <small>Others will see a warning not to use it.</small></label>
        <div class="photo-add"><span class="check-thumb" id="pprev">${icon('camera', 22)}</span><div class="grow"><b>Photo</b><div class="meta">Optional. Useful if something’s wrong.</div></div>
          <label class="btn ghost small-btn">Add<input type="file" accept="image/*" capture="environment" id="pfile" hidden></label></div></section>
      <div class="check-bar"><div class="check-prog"><b id="cprog">0 of ${c.questions.length}</b> ${c.kind === 'checklist' ? 'done' : 'answered'}<span class="cbar"><i id="cbar"></i></span></div>
        <button class="btn" type="submit">Submit</button></div>
    </form>`, { nav: false });
  const form = document.getElementById('cf'), noteLabel = document.getElementById('notelabel');
  const isDone = (q) => (q.kind === 'photo' ? !!photos[q.id] : q.kind === 'text' ? true : q.kind === 'task' ? answers[q.id] === 'done' || !!(answers[q.id] && answers[q.id].why) : answers[q.id] !== undefined && answers[q.id] !== '');
  const progress = () => {
    const n = c.questions.filter(isDone).length;
    document.getElementById('cprog').textContent = `${n} of ${c.questions.length}`;
    document.getElementById('cbar').style.width = `${c.questions.length ? (n / c.questions.length) * 100 : 100}%`;
    form.classList.toggle('complete', n === c.questions.length);
    for (const sec of form.querySelectorAll('[data-q]')) sec.classList.toggle('answered', isDone(c.questions.find((x) => x.id === sec.dataset.q)) && c.questions.find((x) => x.id === sec.dataset.q).kind !== 'text');
  };
  // After a tap answer, bring the next unanswered question into view (one-handed use)
  const next = (sec) => {
    const after = [...form.querySelectorAll('[data-q]')].slice([...form.querySelectorAll('[data-q]')].indexOf(sec) + 1)
      .find((x) => !isDone(c.questions.find((q) => q.id === x.dataset.q)));
    setTimeout(() => (after || document.getElementById('notewrap')).scrollIntoView({ behavior: 'smooth', block: 'center' }), 180);
  };
  const update = () => {
    progress();
    const bad = c.questions.filter((q) => q.kind !== 'task' && wrong(q, answers[q.id])).length;
    noteLabel.textContent = bad ? 'What’s wrong? (required)' : 'Anything to add? (optional)';
    document.getElementById('notewrap').classList.toggle('need', !!bad);
    document.getElementById('ooswrap').hidden = !bad || !!c.outOfService;
  };
  for (const sec of form.querySelectorAll('[data-q]')) {
    const q = c.questions.find((x) => x.id === sec.dataset.q);
    const set = (v) => {
      answers[q.id] = v;
      const w = wrong(q, v);
      sec.classList.toggle('wrong', w); sec.querySelector('.q-flag').hidden = !w;
      if (w) sec.querySelector('.q-flag span').textContent = flagWord(q, v);
      update();
    };
    for (const b of sec.querySelectorAll('[data-a]')) b.onclick = () => { for (const x of sec.querySelectorAll('[data-a]')) x.classList.toggle('on', x === b); set(b.dataset.a); if (!wrong(q, b.dataset.a)) next(sec); };
    const n = sec.querySelector('.reading input'); if (n) n.oninput = () => set(n.value === '' ? undefined : n.value);
    const d = sec.querySelector('.q-date'); if (d) d.onchange = () => set(d.value || undefined);
    const t = sec.querySelector('textarea:not(.task-why)'); if (t) t.oninput = () => { answers[q.id] = t.value; };
    // A task that couldn't be done: say why (that's flagged to the organisation)
    const skip = sec.querySelector('[data-skip]'), why = sec.querySelector('.task-why');
    if (skip) skip.onclick = () => { for (const x of sec.querySelectorAll('[data-a],[data-skip]')) x.classList.toggle('on', x === skip); why.hidden = false; why.focus(); set({ notDone: true, why: why.value.trim() }); };
    if (why) why.oninput = () => { answers[q.id] = { notDone: true, why: why.value.trim() }; progress(); };
    if (skip) for (const b of sec.querySelectorAll('[data-a]')) b.addEventListener('click', () => { skip.classList.remove('on'); why.hidden = true; });
    const f = sec.querySelector('.photo-q input');
    if (f) f.onchange = async () => {
      const file = f.files[0]; if (!file) return;
      try { photos[q.id] = await fitJpeg(file); const img = sec.querySelector('.q-photo'); img.src = URL.createObjectURL(photos[q.id]); img.hidden = false; sec.querySelector('.photo-q span').textContent = 'Retake the photo'; progress(); }
      catch (err) { toast(err.message, 'bad'); }
    };
  }
  progress();
  // "One task at a time" checklists: a screen per task, a progress ring, Back and Next
  const stepMode = c.flow === 'steps' && c.questions.length > 0;
  if (stepMode) {
    const secs = [...form.querySelectorAll('[data-q]')], tail = document.getElementById('notewrap').closest('section'), bar = form.querySelector('.check-bar');
    const n = secs.length, C = 2 * Math.PI * 19;
    let at = 0;
    form.classList.add('stepmode');
    form.insertAdjacentHTML('afterbegin', `<div class="step-top"><div class="step-ring"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="trk" cx="22" cy="22" r="19"/><circle class="val" id="sval" cx="22" cy="22" r="19" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><span id="sring"></span></div><div class="grow"><b id="stitle"></b><div class="meta" id="ssub"></div></div></div>`);
    bar.insertAdjacentHTML('beforebegin', `<div class="step-nav" id="snav"><button type="button" class="btn ghost" id="sback">${icon('back', 18, 2.6)} Back</button><button type="button" class="btn" id="snext">Next</button></div>`);
    const show = (i, dir = 1) => {
      at = Math.max(0, Math.min(n, i));
      secs.forEach((x, k) => { x.hidden = k !== at; x.classList.remove('step-in', 'step-back'); });
      tail.hidden = at !== n; bar.hidden = at !== n;
      const cur = at < n ? secs[at] : tail;
      void cur.offsetWidth; cur.classList.add(dir > 0 ? 'step-in' : 'step-back');
      document.getElementById('sring').textContent = at < n ? `${at + 1}/${n}` : '✓';
      document.getElementById('sval').style.strokeDashoffset = String(C * (1 - Math.min(at, n) / n));
      document.getElementById('stitle').textContent = at < n ? `Task ${at + 1} of ${n}` : 'Last step';
      document.getElementById('ssub').textContent = at < n ? (c.questions[at].kind === 'task' ? 'Tap Done, or Couldn’t do it' : 'Answer, then tap Next') : 'Add anything else, then submit';
      document.getElementById('sback').disabled = at === 0;
      document.getElementById('snext').hidden = at === n;
      document.getElementById('snext').textContent = at === n - 1 ? 'Finish' : 'Next';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    document.getElementById('sback').onclick = () => show(at - 1, -1);
    document.getElementById('snext').onclick = () => {
      const q = c.questions[at];
      if (!isDone(q)) return toast(q.kind === 'task' ? (answers[q.id] ? 'Say why it couldn’t be done' : 'Tap Done, or Couldn’t do it') : q.kind === 'photo' ? 'Please take the photo' : 'Please answer first', 'none');
      show(at + 1);
    };
    // Done moves straight on (a problem waits, so they can see the flag)
    secs.forEach((sec, k) => { for (const b of sec.querySelectorAll('[data-a]')) b.addEventListener('click', () => {
      const q = c.questions[k];
      if (isDone(q) && !wrong(q, answers[q.id])) setTimeout(() => { if (at === k) show(k + 1); }, 420);
    }); });
    show(0);
  }
  document.getElementById('pfile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { extra = await fitJpeg(f); document.getElementById('pprev').innerHTML = `<img src="${URL.createObjectURL(extra)}" alt="">`; } catch (err) { toast(err.message, 'bad'); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const missing = c.questions.find((q) => (q.kind === 'photo' ? !photos[q.id] : q.kind === 'task' ? !isDone(q) : q.kind !== 'text' && (answers[q.id] === undefined || answers[q.id] === '')));
    if (missing) { toast(missing.kind === 'photo' ? 'Please take the photo' : missing.kind === 'task' ? (answers[missing.id] ? 'Please say why it couldn’t be done' : 'Please tick off every task') : 'Please answer every question', 'bad'); form.querySelector(`[data-q="${missing.id}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const fd = new FormData(); fd.set('answers', JSON.stringify(answers)); fd.set('note', form.note.value);
    if (qr) { fd.set('qr', qr); scanned = true; }
    if (scanned) fd.set('scanned', '1');
    if (document.getElementById('oos').checked && !document.getElementById('ooswrap').hidden) fd.set('outOfService', '1');
    for (const [qid, blob] of Object.entries(photos)) fd.set(`photo_${qid}`, new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
    if (extra) fd.set('file', new File([extra], 'photo.jpg', { type: 'image/jpeg' }));
    const btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Sending…';
    const saveOnPhone = async () => {
      await idbDo('readwrite', (st) => st.put({ key: `${c.id}-${Date.now()}`, checkId: c.id, name: c.name, orgName: c.orgName, takenAt: new Date().toISOString(),
        answers, note: form.note.value, scanned, qr, outOfService: fd.get('outOfService') === '1', photos, extra }));
      forgetScan(c.id);
      await loadQueued();
      toast('No connection, so it’s saved on your phone. It’ll send by itself when you’re back online.', 'none');
      go('#/checks');
    };
    let r;
    if (!navigator.onLine) { try { return await saveOnPhone(); } catch { btn.disabled = false; btn.textContent = 'Submit'; return toast('Couldn’t save it on your phone. Try again when you’re connected.', 'bad'); } }
    try { r = await api('/me/checks/' + encodeURIComponent(c.id), { method: 'POST', body: fd }); }
    catch (err) {
      if (err instanceof TypeError) { try { return await saveOnPhone(); } catch { /* fall through */ } }
      btn.disabled = false; btn.textContent = 'Submit'; return toast(err.message, 'bad');
    }
    forgetScan(c.id);
    await refresh();
    toast(r.outOfService ? `Sent, and marked out of service. ${c.orgName} has been told.` : r.flags ? `Sent. ${c.orgName} has been told about the problem.` : 'Inspection done. Thank you!', r.flags ? 'none' : 'ok');
    if (stepMode && !r.flags) await finishCelebration(c.kind === 'checklist' ? 'Checklist done' : 'Inspection done');
    go('#/checks');
  };
}
// A big tick and a burst of sparks at the end of a one-task-at-a-time checklist
function finishCelebration(word) {
  return new Promise((resolve) => {
    const w = document.createElement('div');
    w.className = 'finish-pop';
    w.innerHTML = `<div class="finish-card"><span class="finish-tick">${icon('check', 54, 3)}<span class="orb-burst">${reducedMotion() ? '' : Array.from({ length: 16 }, (_, k) => `<i style="--a:${k * 22.5}deg;--d:${60 + (k % 3) * 22}px;--t:${(k % 4) * 35}ms"></i>`).join('')}</span></span><b>${esc(word)}</b><span>Thank you!</span></div>`;
    document.body.appendChild(w);
    requestAnimationFrame(() => w.classList.add('in'));
    const done = () => { w.classList.remove('in'); setTimeout(() => { w.remove(); resolve(); }, 250); };
    w.onclick = done; setTimeout(done, 1700);
  });
}

// ------------------------------------------------------------ Digital ID
// The Digital ID: a glass card that grows out of the ID button over Home, and shrinks back into it
function idCardHtml() {
  const s = me, o = overallInfo(s);
  const bannerTone = o.tone === 'none' ? 'none' : o.tone;
  const current = s.records.filter((r) => ['current', 'expiring', 'grace', 'provisional'].includes(r.state));
  const held = current.filter((r) => r.kind !== 'training'), training = current.filter((r) => r.kind === 'training');
  return `${offlineNote()}
    <article class="glass pass">
      <div class="pass-head">
        <span class="avatar">${faceHtml(s.person)}</span>
        <div style="flex:1"><div class="name">${esc(s.person.givenName)} ${esc(s.person.familyName)}</div><div class="muted small">ID ${esc(s.person.publicId)}</div></div>
        <span class="brand"><img src="/brand/orb.svg" alt="" class="brand-orb"><span>SPORTSVIA<br>DIGITAL ID</span></span>
      </div>
      <div class="banner ${bannerTone}" role="status">
        <span class="badge">${icon(o.icon, 28, 3)}</span>
        <div><div class="word">${esc(o.word.toUpperCase())}</div><div class="sub">${esc(o.sub)}</div></div>
      </div>
      ${s.organisations.map((org) => `<div class="pass-section"><div class="org-label">${org.logoUrl ? `<img src="${esc(org.logoUrl)}" alt="" class="org-logo-sm">` : ''}<span class="label">${esc(org.orgName)}</span></div>
        ${org.roles.filter((r) => !r.ended).map((r) => { const [t, l] = rolePill(r); return `<div class="row" style="border:none;padding:6px 0"><div class="grow"><div class="title" style="${r.status === 'not_cleared' && !roleWaiting(r) ? 'color:var(--bad-text)' : ''}">${esc(r.positionName)}</div>${r.place ? `<div class="meta">${esc(r.place)}</div>` : ''}</div>${pill(t, l)}</div>`; }).join('') || '<div class="meta">No role assigned yet</div>'}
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
          <div class="id-pin" id="idpin" hidden><span class="small muted">Can’t scan? Give your ID and this code</span><b></b></div>
        </div>
      </div>
    </article>
    ${o.tone === 'bad' ? `<a class="btn light block" style="margin-top:14px" href="#/">See what to fix</a>` : ''}
    ${s.overall === null ? `<p class="small muted center" style="margin-top:14px">When an organisation links with you, your role and whether you’re compliant for it will appear here.</p>` : ''}
  `;
}
let idCardEl = null;
function openIdCard() {
  const btn = document.querySelector('.idbtn');
  if (idCardEl) { // already open: refresh what it shows without moving it
    idCardEl.querySelector('.idcard-body').innerHTML = idCardHtml();
    loadIdCode(); return;
  }
  const back = document.createElement('div');
  back.className = 'idsheet-back';
  back.innerHTML = `<div class="idcard" role="dialog" aria-modal="true" aria-label="Digital ID">
      <div class="idcard-body">${idCardHtml()}</div>
      <button type="button" class="idcard-back">${icon('back', 20, 2.6)} Back</button></div>`;
  const card = back.querySelector('.idcard');
  // Grow from the ID button
  const r = btn?.getBoundingClientRect();
  if (r) { card.style.setProperty('--ox', `${r.left + r.width / 2}px`); card.style.setProperty('--oy', `${r.top + r.height / 2}px`); }
  document.body.appendChild(back);
  document.body.classList.add('idcard-open');
  idCardEl = back;
  requestAnimationFrame(() => requestAnimationFrame(() => back.classList.add('in')));
  back.addEventListener('click', (e) => { if (e.target === back) location.hash = '#/'; });
  card.querySelector('.idcard-back').onclick = () => { location.hash = '#/'; };
  document.addEventListener('keydown', idCardKeys);
  loadIdCode();
}
function idCardKeys(e) {
  if (e.key !== 'Escape' || !idCardEl) return;
  const big = document.querySelector('.bigqr'); // the big QR sits above the card: close that first
  if (big) big.remove(); else location.hash = '#/';
}
function closeIdCard() {
  const back = idCardEl;
  if (!back) return;
  idCardEl = null;
  document.removeEventListener('keydown', idCardKeys);
  clearInterval(idTimer);
  back.classList.remove('in'); back.classList.add('out');
  document.body.classList.remove('idcard-open');
  const done = () => back.remove();
  back.addEventListener('transitionend', (e) => { if (e.target === back) done(); });
  setTimeout(done, 400);
}
let idUrl = null, idCodeCache = null;
// The code is drawn as an image (black on white) so a phone's forced dark mode can't recolour it;
// the moving colours sit in the frame around it.
const qrImg = (url, quiet) => `<img class="qr-img" alt="QR code" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSVG(url, { quiet, dark: '#000000' }))}">`;
function openBigQr() {
  if (!idUrl) return;
  const o = overallInfo(me);
  const wrap = document.createElement('div');
  wrap.className = 'bigqr'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-label', 'QR code');
  wrap.innerHTML = `<div class="bigqr-brand"><img src="/brand/orb.svg" alt=""><span>Sports<b>VIA</b></span><small>Digital ID</small></div>
    <div class="bigqr-name">${esc(me.person.givenName)} ${esc(me.person.familyName)}</div>
    <div class="bigqr-status ${o.tone}">${icon(o.icon, 18, 3)} ${esc(o.word)}</div>
    <div id="bigqr-code" class="live">${qrImg(idUrl, 3)}</div>
    <div class="bigqr-hint">The moving colours around the code show it’s live, not a screenshot.<br>Turn your screen brightness up. Tap anywhere to close.</div>`;
  wrap.onclick = () => wrap.remove();
  document.body.appendChild(wrap);
}

async function loadIdCode() {
  let box = document.getElementById('qr');
  if (!box) return;
  try {
    // Reuse a code that's still live, so a refresh doesn't flash a spinner
    const cached = idCodeCache && idCodeCache.until - Date.now() > 5000 ? idCodeCache : null;
    const d = cached ? { url: cached.url, pin: cached.pin, expiresInMs: cached.until - Date.now() } : await api('/id/code');
    if (!cached) idCodeCache = { url: d.url, pin: d.pin, until: Date.now() + d.expiresInMs };
    const pinBox = document.getElementById('idpin');
    if (pinBox && d.pin) { pinBox.hidden = false; pinBox.querySelector('b').textContent = `${d.pin.slice(0, 3)} ${d.pin.slice(3)}`; }
    box = document.getElementById('qr');
    if (!box) return;
    box.innerHTML = qrImg(d.url, 2);
    box.classList.add('live');
    box.onclick = () => openBigQr();
    idUrl = d.url;
    const big = document.getElementById('bigqr-code');
    if (big) big.innerHTML = qrImg(d.url, 3);
    let left = Math.ceil(d.expiresInMs / 1000);
    const cd = document.getElementById('countdown');
    const tick = () => {
      if (!document.getElementById('qr')) return clearInterval(idTimer);
      left--;
      if (left <= 0) { clearInterval(idTimer); idCodeCache = null; return loadIdCode(); }
      cd.textContent = `Live · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    };
    clearInterval(idTimer); tick(); idTimer = setInterval(tick, 1000);
  } catch (e) {
    // No signal: a live code can't be made offline (it's signed by SportsVIA), so say so plainly
    box.innerHTML = `<div class="over">${icon('nowifi', 22, 2.2)}<span>No connection</span></div>`;
    const cd = document.getElementById('countdown');
    if (cd) { cd.textContent = 'Not live'; cd.parentElement.classList.add('off'); }
    const hint = box.parentElement.querySelector('.small.muted');
    if (hint) hint.textContent = 'A live code needs an internet connection. The details above are your last saved copy, not a live check. Connect to Wi-Fi or mobile data to show a live code.';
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
    ${s.records.length ? '' : `<div class="glass card center"><p style="margin-top:0">You haven’t added any qualifications yet.</p></div>`}
    <a class="btn block add-qual" href="#/add">${icon('plus', 18, 2.8)} ${s.records.length ? 'Add a qualification' : 'Add your first qualification'}</a>
    <p class="add-note">${icon('lock', 14, 2.2)}<span>Add all your qualifications here, so your passport is complete. Organisations only see the ones their roles need.</span></p>
  `);
  const qs = document.getElementById('qs');
  if (qs) qs.oninput = () => {
    const v = qs.value.trim().toLowerCase();
    for (const li of document.querySelectorAll('li[data-name]')) li.hidden = v && !li.dataset.name.includes(v);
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
  const canUpdate = r.source !== 'organisation' && !r.replacedBy && !r.updatePending && r.status === 'verified';
  show(`
    ${topbar(r.name, '#/quals')}
    <div class="banner ${tone} qcard-target" role="status"><span class="badge">${icon(toneIcon[tone], 26, 3)}</span>
      <div><div class="word" style="font-size:22px">${esc(label)}</div><div class="sub">${r.expires ? (r.state === 'expired' ? 'Expired ' : 'Valid until ') + fmt(r.expires) : r.state === 'pending' ? 'We’ll let you know once it’s checked' : 'Does not expire'}</div></div></div>
    ${r.replacedBy ? `<div class="notice upd"><strong>Replaced by a newer certificate.</strong> This one is kept as history. <a href="#/qual/${esc(r.replacedBy.id)}">See the current one</a></div>` : ''}
    ${r.status === 'provisional' && !r.replacedBy && !r.updatePending ? `<div class="notice prov"><strong>Add your actual ${/blue card/i.test(r.name) ? 'blue card' : 'card'} when it arrives.</strong> SportsVIA accepted this provisionally, from your application or approval. Once your ${/blue card/i.test(r.name) ? 'blue card' : 'card'} arrives, update this qualification with a photo of it so it can be fully verified.
      <a class="btn block" style="margin-top:10px" href="#/add?type=${encodeURIComponent(r.qualTypeId)}&replaces=${encodeURIComponent(r.id)}">${icon('plus', 16)} Add my actual ${/blue card/i.test(r.name) ? 'blue card' : 'card'}</a></div>` : ''}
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
        [r.source === 'organisation' ? 'Completed' : 'Issued / completed', fmt(r.issueDate)], ['Most recent update', fmt(r.lastUpdateDate)], [wwccWords(wwccStateOf(r.qualTypeId)).type, r.cardType ? wwccWords(wwccStateOf(r.qualTypeId))[r.cardType] || '' : ''], ['Registration type', actRegWord(r.registrationType) || ''], ['Conditions or restrictions', r.registrationConditions || ''], ['Expiry printed', fmt(r.expiryDate)], ['Membership expires', fmt(r.membershipExpiry)]]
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

// ------------------------------------------------------------ add a qualification
async function viewAdd(typeId, replacesId = null) {
  if (!types) types = await api('/qualification-types');
  if (!typeId) return viewPicker();
  const t = types.find((x) => x.id === typeId);
  if (!t) return go('#/add');
  // Updating an earlier certificate: the new one becomes current once it's checked
  const old = replacesId ? me.records.find((r) => r.id === replacesId && r.qualTypeId === t.id) : null;
  const wwcc = !!t.wwccState;
  const ww = wwccWords(t.wwccState);
  const autoYears = t.expiryType === 'years_from_issue' ? t.expiryYears : null;
  const showExpiry = ['years_from_issue', 'annual_update', 'org_managed_annual'].includes(t.expiryType);
  // Which details to ask (set per qualification by SportsVIA): required, optional, or not asked
  const F = t.fields || {};
  const ask = (k) => F[k] && F[k] !== 'hidden', need = (k) => F[k] === 'required';
  const tag = (k) => need(k) ? '<span class="req">required</span>' : '<span class="hint">optional</span>';
  const providerField = !ask('provider') ? '' : t.approvedProviders
    ? `<label class="field">Provider ${tag('provider')}<select name="provider"><option value="">Choose…</option>${t.approvedProviders.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>`
    : `<label class="field">Training provider ${tag('provider')}<input name="provider" maxlength="120" placeholder="e.g. Royal Life Saving Society"></label>`;
  const expiryText = { years_from_issue: `Valid for ${t.expiryYears} year${t.expiryYears === 1 ? '' : 's'} from the date you obtained it.`, annual_update: 'Needs an annual update.',
    calendar_annual: 'A new edition is released each December.', membership_annual: `Stays current while your ${t.needsMembership} membership is current.`,
    while_parent_current: `Valid while your ${t.parentName || 'main licence'} is current.`, org_managed_annual: 'Renewed each year.', none: 'Does not expire.' }[t.expiryType] || '';
  const docsNeeded = Math.max(1, t.evidenceDocuments || 1);
  show(`
    ${topbar(old ? 'Update qualification' : 'Add a qualification', old ? `#/qual/${old.id}` : t.wwccState ? '#/add?wwcc=1' : '#/add')}
    <div class="glass card"><div class="title" style="font-size:17px;font-weight:800">${esc(t.name)}</div>
      <div class="small muted" style="margin-top:4px">${esc([t.unitCode, expiryText].filter(Boolean).join(' · '))}</div>
      ${old ? `<div class="notice upd"><strong>Updating your certificate.</strong> Your current one${old.expires ? ` (expires ${esc(fmt(old.expires))})` : ''} keeps counting until SportsVIA checks this new one. Then this becomes current, and the old one is kept in its history.</div>` : ''}
      ${t.wwccState === 'VIC' ? '<p class="small muted" style="margin:8px 0 0">Victorian Working with Children Check. Enter the card no. (top right, like 234567A-01) and the type on your card. Within 21 days of starting, add your organisation to your check in Service Victoria.</p>' : ''}
      ${t.wwccState === 'TAS' ? '<p class="small muted" style="margin:8px 0 0">Tasmanian Registration to Work with Vulnerable People (RWVP). Enter the Registration No. and choose the class printed along the bottom of your card. Your organisation checks it with the RWVP checking tool before you start.</p>' : ''}
      ${t.wwccState === 'SA' ? '<p class="small muted" style="margin:8px 0 0">South Australia doesn’t issue a card. Attach your outcome email from the DHS Screening Unit and enter your Screening Reference Number (SRN) from it. Your organisation verifies it in the Screening SA organisation portal before you start.</p>' : ''}
      ${t.wwccState === 'WA' ? '<p class="small muted" style="margin:8px 0 0">WA Working with Children Card. Enter the notice number printed on your card. Your receipt from lodging your application lets you start in most cases while it’s assessed.</p>' : ''}
      ${t.wwccState === 'NT' ? '<p class="small muted" style="margin:8px 0 0">NT Working with Children Clearance (Ochre Card) from SAFE NT. Enter the notice number printed on your card. You can’t start just because you’ve applied: you need your card, unless your organisation gets a short-term exemption from SAFE NT.</p>' : ''}
      ${t.wwccState === 'ACT' ? '<p class="small muted" style="margin:8px 0 0">ACT Working with Vulnerable People (WWVP) registration from Access Canberra. Enter the number under “Registration No.” on your card. Your organisation confirms it with Access Canberra before you start.</p>' : ''}
      ${t.wwccState === 'NSW' ? '<p class="small muted" style="margin:8px 0 0">NSW doesn’t issue a card: your Working with Children Check is digital, in the Service NSW app. Your organisation verifies it with the Office of the Children’s Guardian before you start.</p>' : ''}
      ${t.wwccState === 'QLD' ? '<p class="small muted" style="margin:8px 0 0">Queensland Blue Card. SportsVIA checks it on the official Blue Card Services validity checker, and your organisation links it in the Blue Card portal.</p>' : ''}</div>
    <form class="glass card addform" id="f" novalidate>
      <div class="step"><span class="sn">1</span><div><div class="st-t">Attach your ${esc(wwcc ? ww.thing : 'certificate')}</div><div class="st-s">${esc(t.evidence)}${docsNeeded > 1 ? ` (${docsNeeded} files)` : ''}</div></div></div>
      <div class="pick3">
        <button type="button" class="pickbtn" id="doccam">${icon('camera', 24)}<span>Take a photo</span></button>
        <input type="file" accept="image/*" capture="environment" data-pick id="nativecam" hidden>
        <label class="pickbtn">${icon('image', 24)}<span>${t.wwccState === 'NSW' ? 'Choose a screenshot' : 'Choose a photo'}</span><input type="file" accept="image/*" multiple data-pick></label>
        <label class="pickbtn">${icon('doc', 24)}<span>Attach a file</span><input type="file" accept="application/pdf,image/*" multiple data-pick></label>
      </div>
      <div class="thumbs" id="files"></div>
      <div id="readbox"></div><input type="hidden" name="readId">
      <div class="step"><span class="sn">2</span><div><div class="st-t">Check the details</div><div class="st-s">${'Photos are read automatically to fill these in where possible.'}</div></div></div>
      ${ask('number') ? `<label class="field">${wwcc ? ww.number : 'Certificate number'} ${tag('number')}<input name="licenceNumber" maxlength="40" autocomplete="off" ${t.wwccState === 'NSW' ? 'autocapitalize="characters"' : ''} placeholder="${wwcc ? ww.placeholder : ''}"></label>` : ''}
      ${ask('cardType') ? `<label class="field">${esc(ww.type)} ${tag('cardType')}<select name="cardType"><option value="">Choose…</option><option value="paid">${esc(ww.optPaid)}</option><option value="volunteer">${esc(ww.optVol)}</option>${ww.optStudent ? `<option value="student">${esc(ww.optStudent)}</option>` : ''}${ww.optExemption ? `<option value="exemption">${esc(ww.optExemption)}</option>` : ''}</select></label>
        <div class="notice warn" id="vcard" hidden>${t.wwccState === 'NSW' ? '<strong>A check for unpaid work only can’t be accepted for paid work.</strong> Upgrade it to paid and unpaid work with Service NSW. <a href="#/add?type=wwcc_volunteer_nsw">Add it as a volunteer check instead</a>.' : '<strong>A Volunteer (V) card can’t be accepted for paid work.</strong> You need a Paid (P) Blue Card for this. <a href="#/add?type=wwcc_volunteer">Add it as a Volunteer Blue Card instead</a>.'}</div>` : ''}
      ${t.wwccState === 'ACT' ? `<label class="field">Registration type <span class="req">required</span><select name="registrationType"><option value="">Choose…</option>${ACT_REG_TYPES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><small class="muted">Printed at the top of your card, under Working with Vulnerable People.</small></label>
        <label class="field" id="regcond" hidden><span id="regcondl">Conditions or restrictions</span> <span class="req">required</span><textarea name="registrationConditions" maxlength="500" rows="3" placeholder="As shown on your card or Access Canberra letter"></textarea></label>` : ''}
      <div class="${ask('issueDate') && ask('expiryDate') ? 'two' : ''}">
        ${ask('issueDate') ? `<label class="field">Date obtained ${tag('issueDate')}<input type="date" name="issueDate" max="${me.today}"></label>` : ''}
        ${ask('expiryDate') ? `<label class="field">Expiry date ${need('expiryDate') ? tag('expiryDate') : `<span class="hint" id="exphint">${autoYears && ask('issueDate') ? 'fills in automatically' : 'if printed on it'}</span>`}<input type="date" name="expiryDate"></label>` : ''}
      </div>
      ${!ask('issueDate') && t.allowsProvisional ? `<label class="field" id="provdate" hidden>Date of the approval email <span class="req">required</span><input type="date" name="issueDate" max="${me.today}"></label>` : ''}
      ${autoYears && ask('issueDate') && ask('expiryDate') && !need('expiryDate') ? `<p class="small muted" id="expnote" style="margin:-4px 0 6px" hidden></p>` : ''}
      ${t.expiryType === 'annual_update' ? `<label class="field">Date of most recent annual update<input type="date" name="lastUpdateDate" max="${me.today}"></label>` : ''}
      ${t.expiryType === 'membership_annual' ? `<label class="field">${esc(t.needsMembership)} membership expires <span class="req">required</span><input type="date" name="membershipExpiry" required></label>` : ''}
      ${providerField}
      ${t.allowsProvisional ? `<label class="check"><input type="checkbox" id="prov"> ${esc(ww.pending)}</label>` : ''}
      <label class="field">Anything else we should know? <span class="hint">optional</span><textarea name="note" rows="2" maxlength="500"></textarea></label>
      <div class="notice submit-note">
        <p>${icon('shield', 15)} <span>This qualification will be reviewed by SportsVIA and automated assistants. It will also be seen by any organisation linked to your profile that needs it for a role.</span></p>
        <p>${icon('check', 15)} <span><strong>You’re responsible for what you enter.</strong> SportsVIA checks uploads, but it’s up to you to make sure the information is correct, and you remain responsible for your own compliance.</span></p>
        <p>${icon('lock', 15)} <span>By submitting, you agree to share this information with SportsVIA in line with our <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</span></p>
      </div>
      <ul class="wwlist" id="chk"></ul>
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
    // NSW: the check number's last letter says the clearance (E = paid and unpaid, V = unpaid only)
    if (t.wwccState === 'NSW' && f.cardType) { const c = nswClearanceFromNumber(f.licenceNumber?.value); if (c && f.cardType.value !== c) f.cardType.value = c; }
    const rc = document.getElementById('regcond'); const rt = f.registrationType?.value;
    if (rc) { rc.hidden = !rt || rt === 'general'; document.getElementById('regcondl').textContent = rt === 'role_based' ? 'Activities and employer it’s restricted to' : 'Conditions on your registration'; }
    const items = [
      [chosen.length >= 1, chosen.length ? `${chosen.length} file${chosen.length === 1 ? '' : 's'} attached` : 'Attach a photo or file'],
      ...(need('number') ? [[!!f.licenceNumber?.value.trim(), wwcc ? ww.number : 'Certificate number']] : []),
      ...(t.wwccState === 'ACT' ? [[!!f.registrationType?.value, 'Registration type'], ...(f.registrationType?.value && f.registrationType.value !== 'general' ? [[!!f.registrationConditions?.value.trim(), 'Conditions or restrictions']] : [])] : []),
      ...(need('cardType') ? [[!!f.cardType?.value || (t.wwccState === 'NSW' && /^APP/i.test(f.licenceNumber?.value || '')), t.wwccState === 'NSW' ? 'Type of clearance' : 'Card type (P or V)']] : []),
      ...(PAID_WWCC.includes(t.id) && f.cardType?.value === 'volunteer' ? [[false, t.wwccState === 'NSW' ? 'A check valid for paid work' : 'A Paid (P) card']] : []),
      ...(need('issueDate') ? [[!!f.issueDate?.value, 'Date obtained']] : []),
      // Waiting for the card: the approval email's date stands in for the expiry
      ...(need('expiryDate') ? [document.getElementById('prov')?.checked ? [!!f.issueDate?.value, 'Date of the approval email'] : [!!f.expiryDate?.value, 'Expiry date']] : []),
      ...(need('provider') ? [[!!f.provider?.value, 'Provider']] : []),
      ...(t.expiryType === 'membership_annual' ? [[!!f.membershipExpiry.value, 'Membership expiry']] : []),
    ];
    const ok = items.every(([done]) => done);
    const vc = document.getElementById('vcard'); if (vc) vc.hidden = !(PAID_WWCC.includes(t.id) && f.cardType?.value === 'volunteer');
    document.getElementById('chk').innerHTML = ok ? '' : items.map(([done, label]) => `<li class="${done ? 'done' : ''}">${icon(done ? 'check' : 'dots', 14, 3)} ${esc(label)}</li>`).join('');
    document.getElementById('go').disabled = !ok;
    return ok;
  };
  f.addEventListener('input', check); f.addEventListener('change', check);
  document.getElementById('prov')?.addEventListener('change', (e) => { const pd = document.getElementById('provdate'); if (pd) pd.hidden = !e.target.checked; check(); });
  // Expiry fills in from the date obtained (e.g. CPR: 1 year), unless they've typed their own
  let expTouched = false;
  if (autoYears && f.expiryDate && ask('issueDate') && !need('expiryDate')) {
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
    box.innerHTML = `<div class="readnote busy"><span class="spin"></span> Reading your ${/pdf/i.test(file.type + (file.name || '')) ? 'certificate' : 'photo'}…</div>`;
    try {
      const fd = new FormData();
      fd.append('qualTypeId', t.id);
      const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
      const img = pdf ? file : await toJpeg(file, 1600);
      if (!pdf && !/^image\/(jpeg|png|webp)$/.test(img.type)) { box.innerHTML = ''; readStarted = false; return; } // a photo the phone couldn't convert (e.g. some HEIC)
      fd.append('file', img, pdf ? (file.name || 'certificate.pdf') : 'photo.jpg');
      const r = await api('/records/read', { method: 'POST', body: fd });
      if (!r.available) { box.innerHTML = r.reason === 'limit' ? '<div class="readnote"><p class="small">You’ve used today’s automatic reads. Please type the details in.</p></div>' : ''; return; }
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
        if (ask('cardType')) put('cardType', r.fields.cardType);
        if (t.wwccState === 'ACT' && r.fields.registrationType) put('registrationType', r.fields.registrationType);
        put('licenceNumber', r.fields.number); put('issueDate', r.fields.issued); put('expiryDate', r.fields.expires); put('provider', r.fields.provider);
        f.elements.readId.value = r.readId || '';
        // A printed expiry wins; otherwise work it out from the date obtained
        if (filled.includes('expiryDate')) expTouched = true;
        else if (filled.includes('issueDate')) f.issueDate.dispatchEvent(new Event('change'));
        check();
      }
      const flags = (r.flags || []).map((x) => `<li>${esc(x.text)}</li>`).join('');
      if (!filled.length && !flags) {
        // Nothing usable: say so (and let a clearer photo be tried) rather than doing nothing
        readStarted = false;
        box.innerHTML = `<div class="readnote"><p class="small">${r.fields ? 'Your details are already filled in, or we couldn’t find them on this file.' : 'We couldn’t read the details from this file.'} Please type them in${r.fields ? '' : ', or add a clearer, straight-on photo'}.</p></div>`;
        return;
      }
      box.innerHTML = `<div class="readnote ${flags ? 'warn' : ''}">
        ${filled.length ? `<p>${icon('check', 15)} <span>We filled in ${filled.length === 1 ? 'a detail' : 'some details'} from your photo (highlighted). <b>Please check they’re right</b> before you submit.</span></p>` : ''}
        ${flags ? `<ul>${flags}</ul><p class="small">If that looks wrong, check you’ve chosen the right photo. You can still submit, and SportsVIA will look at it.</p>` : ''}</div>`;
    } catch { readStarted = false; box.innerHTML = '<div class="readnote"><p class="small">We couldn’t read this file just now. Please type the details in.</p></div>'; }
  };
  const addFiles = (files) => {
    const before = chosen.length;
    chosen = [...chosen, ...files].slice(0, 3);
    // Read the newest photo or PDF (a PDF certificate works too, if it has real text)
    const toRead = files.find((x) => /^image\//.test(x.type) || x.type === 'application/pdf' || /\.pdf$/i.test(x.name || ''));
    if (toRead && !readStarted) readPhoto(toRead);
    if (before + files.length > 3) toast('Up to 3 files per qualification', 'warn');
    drawFiles();
  };
  for (const input of f.querySelectorAll('[data-pick]')) input.onchange = () => { addFiles([...input.files]); input.value = ''; };
  // The document camera (cropped to the document); the phone's own camera is the backup
  const nativeCam = document.getElementById('nativecam');
  document.getElementById('doccam').onclick = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return nativeCam.click();
    let fellBack = false;
    const file = await openDocCamera({ title: wwcc ? 'Photo of your card' : 'Photo of your certificate', onFallback: () => { fellBack = true; nativeCam.click(); } });
    if (file) addFiles([file]);
    else if (fellBack) toast('If the camera didn’t open, use Choose a photo', 'warn');
  };
  check();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const out = document.getElementById('out'); out.innerHTML = '';
    if (!check()) { out.innerHTML = '<div class="error">Please finish the items above.</div>'; return; }
    const btn = document.getElementById('go');
    if (btn.disabled) return; // already sending
    btn.disabled = true; btn.textContent = 'Preparing…';
    const fd = new FormData(f);
    for (const file of chosen) fd.append('files', await toJpeg(file));
    fd.append('qualTypeId', t.id);
    if (old) fd.append('replaces', old.id);
    const prov = document.getElementById('prov');
    if (prov?.checked) fd.set('note', ((ww.pendingNote || 'Approval email – card not yet received.') + ' ' + (fd.get('note') || '')).trim());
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
  const short = (t) => t.name.match(/\(([^)]+)\)/)?.[1] || t.name;
  const want = new URLSearchParams(location.hash.split('?')[1] || '').get('state');
  const needed = [...new Set([want, ...wwccStates(me).filter((x) => !x.ok).map((x) => x.state)].filter(Boolean))];
  const order = [...STATES].sort((a, b) => (needed.includes(b[0]) - needed.includes(a[0])));
  show(`
    ${topbar('Working with Children Check', '#/add')}
    <p class="small muted" style="margin:0 4px 12px">Each state has its own check. ${needed.length ? `Your roles need ${needed.length === 1 ? 'this one' : 'these'}, shown first.` : 'Choose the state that issued yours.'}</p>
    ${order.map(([code, name, card], i) => {
      const ts = types.filter((t) => t.wwccState === code);
      const need = needed.includes(code);
      return `${i === needed.length && needed.length ? '<h2 class="small muted" style="margin:18px 4px 8px">Other states</h2>' : ''}<div class="glass card wwcc-state ${ts.length ? '' : 'soon'} ${need ? 'wwcc-need' : ''}"><div class="title" style="font-weight:800">${esc(name)} <span class="meta">· ${esc(card)}</span>${need ? ` ${pill('warn', 'Needed for your role')}` : ''}</div>
        ${ts.length ? `<div class="wwcc-opts">${ts.map((t) => `<a class="btn ghost" href="#/add?type=${encodeURIComponent(t.id)}">${esc(short(t))}</a>`).join('')}</div>
          ${code === 'QLD' ? '<p class="small muted" style="margin:8px 0 0">Your organisation links your Blue Card in the Blue Card Services portal, so they’re told if anything changes.</p>' : ''}`
          : '<div class="meta" style="margin-top:4px">Coming soon. Ask your organisation, or contact SportsVIA, if you need it now.</div>'}</div>`;
    }).join('')}`);
}

// ------------------------------------------------------------ exemptions
// Claim a Working with Children Check exemption for a state; it goes to their organisation to approve
function viewExempt(state) {
  const st = wwccStates(me).find((x) => x.state === state);
  const sname = (STATES.find((x) => x[0] === state) || [state, state])[1];
  // A paid role there rules out the volunteer-only exemptions
  const paid = allRoles(me).some((r) => r.requirements.some((q) => q.level === 'mandatory' && isWwccReq(q) && q.placeState === state && [].concat(q.family || []).includes('wwcc_paid') && ![].concat(q.family || []).includes('wwcc_volunteer')));
  const age = ageOn(me.person.dateOfBirth, me.today);
  const list = offeredExemptions(state, { age, paid });
  const pending = (me.exemptionRequests || []).filter((x) => x.state === state && x.status === 'pending');
  show(`
    ${topbar('Exempt from the check?', '#/')}
    <div class="glass card"><div class="title" style="font-weight:800">${esc(sname)}</div>
      <p class="small muted" style="margin:6px 0 0">Some people don’t need a Working with Children Check in ${esc(sname)}. If one of these applies to you, tell your organisation: they’ll check it and add it to their exemptions register.${st?.roles?.length ? ` For ${esc(st.roles.join(', '))}.` : ''}</p></div>
    ${pending.map((x) => `<div class="notice info">You’ve asked ${esc(x.orgName)}: “${esc(x.label)}”. Waiting for them to approve. <button class="link" data-withdraw="${esc(x.id)}">Withdraw</button></div>`).join('')}
    ${list.length ? `<form class="glass card addform" id="exf" novalidate>
      <fieldset class="field"><legend>Which applies to you?</legend>
        ${list.map((x) => `<label class="check exopt"><input type="radio" name="kind" value="${esc(x.key)}"> <span><b>${esc(x.label)}</b>${x.likely ? ` ${pill('ok', 'Likely, from your date of birth')}` : ''}${x.help ? `<br><span class="small muted">${esc(x.help)}</span>` : ''}</span></label>`).join('')}
      </fieldset>
      <label class="field" id="exnum" hidden><span id="exnuml">Number</span><input name="number" maxlength="60" autocomplete="off"></label>
      <label class="field" id="exfile" hidden><span id="exfilel">Attach a photo or PDF</span><input type="file" name="file" accept="application/pdf,image/*"></label>
      <label class="field">Anything your organisation should know <span class="hint">optional</span><textarea name="details" rows="3" maxlength="500" placeholder="e.g. which activity, or the dates you’ll be here"></textarea></label>
      <label class="field">Ends on <span class="hint">optional, e.g. when a visit finishes</span><input type="date" name="endDate" min="${me.today}"></label>
      <div id="exout"></div>
      <button class="btn block" id="exgo" disabled>Send to my organisation</button>
      <p class="small muted" style="margin:10px 0 0">Until they approve it, you still show as needing a check for this role.</p>
    </form>` : '<div class="glass card"><p class="muted" style="margin:0">No exemptions apply to your role here, so you’ll need the check.</p></div>'}`);
  for (const b of document.querySelectorAll('[data-withdraw]')) b.onclick = async () => { await api(`/me/exemptions/${b.dataset.withdraw}/withdraw`, { method: 'POST' }); await refresh(); viewExempt(state); };
  const f = document.getElementById('exf'); if (!f) return;
  const pick = () => list.find((x) => x.key === f.kind.value);
  f.onchange = () => {
    const x = pick(); document.getElementById('exgo').disabled = !x;
    const n = document.getElementById('exnum'), fl = document.getElementById('exfile');
    n.hidden = !x?.number; if (x?.number) document.getElementById('exnuml').textContent = x.number + (x.proof === 'required' ? '' : ' (optional)');
    fl.hidden = !x || x.proof === 'none'; if (x) document.getElementById('exfilel').textContent = x.proof === 'required' ? 'Attach a photo or PDF of it (required)' : 'Attach a photo or PDF (optional)';
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const out = document.getElementById('exout'), btn = document.getElementById('exgo');
    btn.disabled = true; btn.textContent = 'Sending…';
    const fd = new FormData(f);
    const file = f.file.files[0];
    if (file && file.type.startsWith('image/')) fd.set('file', await toJpeg(file), 'photo.jpg');
    try {
      const r = await api('/me/exemptions', { method: 'POST', body: fd });
      await refresh(); toast(r.organisations > 1 ? `Sent to your ${r.organisations} organisations` : 'Sent to your organisation', 'ok'); go('#/');
    } catch (err) { out.innerHTML = `<div class="error">${esc(err.message)}</div>`; btn.disabled = false; btn.textContent = 'Send to my organisation'; }
  };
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
      ${org.roles.filter((r) => !r.ended).map((r) => { const [t, l] = rolePill(r); return `<div class="row"><div class="grow"><div class="title">${esc(r.positionName)}</div><div class="meta">${esc(r.place || r.department)} · ${r.upcoming ? 'starts' : 'since'} ${fmt(r.startDate)}${r.endDate ? ` · ends ${fmt(r.endDate)}` : ''}</div></div>${pill(t, l)}</div>`; }).join('') || '<p class="meta">No role assigned yet</p>'}
      <p class="small muted">They can see: ${esc(org.visibleQualTypes.map((id) => s.records.find((x) => x.qualTypeId === id)?.name).filter(Boolean).join(', ') || 'nothing yet')}.</p>
      <details class="leave-box"><summary>Leave this organisation</summary>
        <p class="small muted">Unlinking ends all your roles at ${esc(org.orgName)}. Their admins are told straight away, and you’ll stop counting as working there. They keep copies of what they’ve already approved for 7 years, as part of their records. To work there again, they’ll need to invite you again.</p>
        <p class="small muted">If something’s wrong with a role or what they can see, talk to them first.</p>
        <button class="btn ghost danger-ghost" data-leave="${esc(org.membershipId)}" data-name="${esc(org.orgName)}">Unlink from ${esc(org.orgName)}…</button>
      </details>
    </section>`).join('')}
    ${!s.organisations.length && !s.invitations.length ? `<div class="glass card center"><p>You’re not linked to any organisation.</p><p class="small muted">When a club, school or employer invites your email address, the invitation appears here. You choose whether to accept.</p></div>` : ''}`);
  bindInvitations();
  for (const b of document.querySelectorAll('[data-leave]')) b.onclick = async () => {
    if (!(await typedConfirmSheet({ title: `Unlink from ${b.dataset.name}?`, text: 'All your roles there end straight away and their admins are told. They keep copies of what they’ve already approved for 7 years. This can’t be undone: they’d need to invite you again.', word: 'UNLINK', ok: 'Unlink' }))) return;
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
// Organisation portal buttons and role badges on Settings. Kept from last time so the page appears whole, then refreshed quietly.
// The portal button in the organisation's own colour, with text dark or light so it can be read
function portalStyle(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '';
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const l = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  const light = '#' + c.map((v) => Math.round(v + (255 - v) * 0.55).toString(16).padStart(2, '0')).join('');
  return `--pb:${hex};--pb-light:${light};--pb-ink:${lum > 0.35 ? '#0b1a10' : '#ffffff'};--pb-glow:${hex}59`;
}
function paintPortals(o) {
    const pb = document.getElementById('portalbtn');
    // One button per organisation, each opening that organisation's portal
    if (o.length && pb) {
      const ROLE = { owner: 'Owner', admin: 'Admin', approver: 'Approver' };
      const ini = (n) => n.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      pb.innerHTML = `${o.length > 1 || me.person.isAdmin || me.person.adminStep ? `<div class="label me-label">Organisation portal${o.length > 1 ? 's' : ''}</div>` : ''}` + o.map((x) => `<a class="portal-btn ${x.accent ? 'branded' : ''}" style="${x.accent ? portalStyle(x.accent) : ''}" href="/org/?org=${encodeURIComponent(x.id)}#/overview">
        ${x.logoUrl ? `<img src="${esc(x.logoUrl)}" alt="" class="org-logo-sm big">` : `<span class="portal-ic org-ini" style="${x.accent ? `background:${esc(x.accent)};color:#0b1a10` : ''}">${esc(ini(x.name))}</span>`}
        <div class="grow"><div class="t">${o.length > 1 ? esc(x.name) : 'Open organisation portal'}</div><div class="s">${o.length > 1 ? `${esc(ROLE[x.role] || '')}${x.scopeName ? ` · ${esc(x.scopeName)}` : ''} · open the portal` : `${esc(x.scopeName ? `${x.name} › ${x.scopeName}` : x.name)} · members, approvals and reports`}</div></div>${icon('chev', 20)}</a>`).join('');
    }
    const el = document.getElementById('myroles'); if (el) el.innerHTML = myRoleBadges(o);
}
function viewProfile() {
  const p = me.person;
  show(`
    <div class="topbar"><h1 style="text-align:left;font-size:24px;font-weight:800">Settings</h1></div>
    <div class="me-page">
    <section class="glass card me-card" id="details"><button type="button" class="avatar me-photo" id="mephoto" aria-label="${p.photoUrl ? 'Change your photo' : 'Add a photo'}">${faceHtml(p)}<span class="cam">${icon('camera', 13, 2.4)}</span></button>
      <div style="flex:1;min-width:0"><div style="font-size:18px;font-weight:800">${esc(p.givenName)} ${esc(p.familyName)}</div><div class="small muted">ID ${esc(p.publicId)}</div>
        <div class="me-contact">${icon('mail', 14, 2.2)}<span>${esc(p.email)}</span></div>
        <div class="me-contact">${icon('phone', 14, 2.2)}${p.phone ? `<span>${esc(p.phone)}</span>` : '<span class="muted">No mobile added</span>'}</div>
        <div class="me-contact">${icon('cal', 14, 2.2)}${p.dateOfBirth ? `<span>Born ${esc(fmt(p.dateOfBirth))}</span>` : '<span class="muted">No date of birth</span>'}</div>
        <div class="role-badges" id="myroles">${myRoleBadges([])}</div></div>
      <button class="link-btn me-edit" id="editname" aria-label="Edit your details">Edit</button></section>
    <form class="glass card" id="namef" hidden>
      <h2>Edit your details</h2>
      <div class="two"><label class="field">First name<input name="g" required autocomplete="given-name" value="${esc(p.givenName)}"></label>
      <label class="field">Last name<input name="f" required autocomplete="family-name" value="${esc(p.familyName)}"></label></div>
      <label class="field">Date of birth<input name="dob" type="date" required autocomplete="bday" max="${new Date(Date.now() - 10 * 365.25 * 864e5).toISOString().slice(0, 10)}" value="${esc(p.dateOfBirth || '')}"></label>
      <label class="field">Mobile <span class="hint">optional</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0412 345 678" value="${esc(p.phone || '')}"></label>
      <div class="field"><span>Email <span class="hint">used to sign in</span></span><div class="readonly-val">${esc(p.email)}</div></div>
      <p class="small muted">Use the name on your Blue Card and certificates. Organisations you’re linked to can see your date of birth (to check your Working with Children Check) and your mobile number.</p>
      <div class="two"><button type="button" class="btn ghost" id="cancelname">Cancel</button><button class="btn">Save</button></div><div id="nameout"></div>
    </form>
    ${p.isAdmin || p.adminStep ? `<div class="label me-label">SportsVIA staff</div>
      <a class="portal-btn god" href="#/admin"><span class="portal-ic god-ic">SV</span>
        <div class="grow"><div class="t">Control Centre</div><div class="s">${p.adminStep ? 'Enter your two-step code to open it' : 'Verification queue, Blue Card notices, organisations'}</div></div>${icon('chev', 20)}</a>` : ''}
    <div id="portalbtn"></div>
    <section class="glass card"><h2>Appearance</h2>
      <label class="switch-row"><div class="grow"><div class="title">Dark mode</div><div class="meta">Turn off for a light background. Saved on this device.</div></div>
        <input type="checkbox" class="switch" id="darksw" ${document.documentElement.dataset.theme === 'light' ? '' : 'checked'} aria-label="Dark mode"></label>
    </section>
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
        <li><button class="row link-row" id="closeacct"><div class="grow"><div class="title" style="color:var(--bad-text)">Close my account</div><div class="meta">Deletes your passport. Organisations keep what they’ve reviewed.</div></div>${icon('chev', 18)}</button></li></ul>
    </section>
    <section class="glass card"><ul class="list">
      <li><a class="row" href="#/orgs">${me.organisations.filter((o) => o.logoUrl).slice(0, 3).map((o) => `<img src="${esc(o.logoUrl)}" alt="" class="org-logo-sm">`).join('')}<div class="grow"><div class="title">My organisations</div><div class="meta">${esc(me.organisations.map((o) => o.orgName).join(', ') || 'Not linked to any organisation')}${me.invitations.length ? ` · ${me.invitations.length} invitation` : ''}</div></div>${icon('chev', 18)}</a></li>
    </ul></section>
    <section class="glass card"><ul class="list">
      <li><a class="row" href="#/support"><span class="todo-ic">${icon('info', 18)}</span><div class="grow"><div class="title">Help and support</div><div class="meta">Common fixes, and ask SportsVIA for help</div></div>${icon('chev', 16)}</a></li>
    </ul></section>
    <a class="glass card start-org" href="${esc(siteUrl())}#pricing" target="_blank" rel="noopener"><span class="start-org-ic">${icon('building', 22, 2)}</span><div class="grow"><div class="title">Start your own organisation</div>
      <div class="meta">Run a club, school or business? Try SportsVIA free for 14 days.</div></div>${icon('chev', 16)}</a>
    <button class="btn ghost block" id="out" style="margin-top:14px">Sign out</button>
    <p class="center small muted" style="margin-top:18px">${esc(config.appName || 'SportsVIA Passport')} · v${esc(config.version || '')}</p></div>`);
  document.getElementById('readnotice').onclick = () => dataNoticeSheet();
  document.getElementById('darksw').onchange = (e) => setTheme(e.target.checked ? 'dark' : 'light');
  document.getElementById('mephoto').onclick = photoSheet;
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
    try { await api('/profile', { method: 'POST', body: JSON.stringify({ givenName: nf.g.value, familyName: nf.f.value, phone: nf.phone.value, dateOfBirth: nf.dob.value }) }); await refresh(); toast('Details saved'); render(); }
    catch (e) { document.getElementById('nameout').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  if (myOrgsCache) paintPortals(myOrgsCache);
  api('/my-organisations').then((o) => {
    // Always draw them once the list arrives (on a fresh load another lookup may have filled the cache first)
    myOrgsCache = o;
    if (location.hash.startsWith('#/me')) paintPortals(o);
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
    ${topbar('Qualification list', '/admin/')}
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
    ${topbar(t ? 'Edit qualification' : 'Add a qualification', req ? '/admin/#/requests' : '#/catalogue')}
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
      types = null; toast(t ? 'Saved' : req ? 'Added, and the organisation has been told' : 'Added to the list'); if (req) location.href = '/admin/#/requests'; else go('#/catalogue');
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
    ${n.items.length ? `<div class="notes-head"><span class="small muted">${n.items.length} notification${n.items.length === 1 ? '' : 's'}</span><button type="button" class="btn ghost" id="noteclear" style="min-height:36px;padding:6px 14px;font-size:13px">Clear all</button></div>
      <section class="glass card"><ul class="list notes">${n.items.map((x) => `<li class="note-li" data-n="${esc(x.id)}"><a class="row note ${x.read ? '' : 'unread'}" href="${esc(x.link || '#/')}">
      ${dot(x.tone || 'info')}<div class="grow"><div class="title">${esc(x.title)}</div>${x.body ? `<div class="meta">${esc(x.body)}</div>` : ''}<div class="meta when">${esc(ago(x.at))}</div></div></a>
      <button type="button" class="note-del" aria-label="Delete this notification">${icon('x', 16, 2.4)}</button></li>`).join('')}</ul></section>`
      : `<div class="glass card empty-state">${emptyArt('bell')}<h3>You’re all caught up</h3><p>Reminders, approvals and messages from your organisations will show here.</p></div>`}`);
  for (const b of document.querySelectorAll('.note-del')) b.onclick = async (e) => {
    e.preventDefault(); e.stopPropagation();
    const li = b.closest('.note-li'); li.classList.add('going');
    try { await api(`/notifications/${encodeURIComponent(li.dataset.n)}`, { method: 'DELETE' }); setTimeout(() => { li.remove(); if (!document.querySelector('.note-li')) viewNotifications(); }, 200); }
    catch (x) { li.classList.remove('going'); toast(x.message, 'bad'); }
  };
  const clr = document.getElementById('noteclear');
  if (clr) clr.onclick = async () => {
    if (!confirmTwice(clr, 'Tap again to delete all')) return;
    try { await api('/notifications', { method: 'DELETE' }); me.unread = 0; toast('Notifications cleared', 'ok'); viewNotifications(); } catch (x) { toast(x.message, 'bad'); }
  };
  if (n.unread) { await api('/notifications/read', { method: 'POST', body: '{}' }); me.unread = 0; }
}
// Second tap confirms (no browser dialogs)
function confirmTwice(btn, label) {
  if (btn.dataset.armed) return true;
  const old = btn.textContent; btn.dataset.armed = '1'; btn.textContent = label; btn.classList.add('danger');
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; btn.classList.remove('danger'); }, 3000);
  return false;
}

// ------------------------------------------------------------ two-step sign-in (SportsVIA admins)
async function viewTwoStep() {
  const setup = me.person.adminStep === 'setup';
  // Entering the code happens on the Control Centre's opening screen
  if (!setup) { location.href = '/admin/'; return; }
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

// SportsVIA staff: two-step code here, then the admin portal
async function viewAdmin() {
  if (me.person.adminStep) return viewTwoStep();
  if (!me.person.isAdmin) return go('#/');
  location.href = '/admin/';
}

// ------------------------------------------------------------ Forms: make a report
// Staff report incidents, child safety concerns, maintenance and their organisation's own forms.
// Anonymous reports keep no name: the person gets a private code instead, kept only on this phone.
const formIco = (x) => `<span class="doc-ico c-${esc(x.iconColor || 'grey')}${x.iconEmoji ? '' : ' txt'}" aria-hidden="true">${x.iconEmoji ? esc(x.iconEmoji) : 'F'}</span>`;
const frPillP = (s, w) => `<span class="fr-pill s-${esc(s)}">${esc(w)}</span>`;
const anonKept = () => { try { return JSON.parse(localStorage.getItem('sv-anon-reports') || '[]'); } catch { return []; } };
const keepAnon = (x) => { try { localStorage.setItem('sv-anon-reports', JSON.stringify([x, ...anonKept()].slice(0, 30))); } catch {} };
let formsCache = null;
const loadForms = async (again) => (formsCache && !again ? formsCache : (formsCache = await api('/me/forms')));
const whenShort = (at) => new Date(String(at).replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// The Organisation tab's "Report something" card
function reportCard(org) {
  const forms = (me.forms || []).filter((x) => x.orgId === org.orgId);
  if (!forms.length) return '';
  return `<section class="glass card"><div class="org-sect-h"><h2>Report something</h2><a class="more-link" href="#/report">My reports ${icon('chev', 14)}</a></div>
    <div class="rep-tiles">${forms.map((x) => `<a class="rep-tile" href="#/report/new/${esc(x.id)}">${formIco(x)}<span>${esc(x.title)}</span></a>`).join('')}</div></section>`;
}

async function viewReports() {
  show(`${topbar('Reports')}<div class="glass card"><div class="skel"><div class="skel-line w60"></div><div class="skel-line"></div></div></div>`);
  let d; try { d = await loadForms(true); } catch (e) { return show(`${topbar('Reports')}<div class="error">${esc(e.message)}</div>`); }
  const anon = anonKept();
  const byOrg = [...new Set(d.forms.map((x) => x.orgName))];
  show(`${topbar('Reports')}
    ${d.forms.length ? byOrg.map((o) => `<section class="glass card"><h2>Make a report${byOrg.length > 1 ? ` · ${esc(o)}` : ''}</h2><ul class="list">${d.forms.filter((x) => x.orgName === o).map((x) => `<li><a class="row" href="#/report/new/${esc(x.id)}">${formIco(x)}
      <div class="grow"><div class="title">${esc(x.title)}</div>${x.description ? `<div class="meta">${esc(x.description)}</div>` : ''}${x.anonymous !== 'off' ? `<div class="meta">${icon('lock', 12)} ${x.anonymous === 'always' ? 'Always anonymous' : 'You can stay anonymous'}</div>` : ''}</div>${icon('chev', 18)}</a></li>`).join('')}</ul></section>`).join('')
      : '<div class="glass card center"><p style="margin:0">Your organisation hasn’t set up any forms yet.</p></div>'}
    <section class="glass card"><h2>Reports you’ve sent</h2>${d.reports.length ? `<ul class="list">${d.reports.map((r) => `<li><a class="row" href="#/report/mine/${esc(r.id)}">${formIco(r)}<div class="grow"><div class="title">${esc(r.ref)} · ${esc(r.formTitle)}</div>
      <div class="meta">${esc(r.orgName)} · sent ${esc(whenShort(r.sentAt))}</div><div style="margin-top:4px">${frPillP(r.status, r.statusWord)}${r.lastReply ? ' <span class="pill info">Reply</span>' : ''}</div></div>${icon('chev', 18)}</a></li>`).join('')}</ul>` : '<p class="meta" style="margin:0">None yet.</p>'}</section>
    <section class="glass card"><h2>Anonymous reports</h2><p class="small muted" style="margin:0 0 10px">These have no name on them. Check for replies with the private code you were given.</p>
      ${anon.length ? `<ul class="list">${anon.map((a, i) => `<li><button type="button" class="row" data-anon="${i}" style="width:100%;text-align:left;background:none;border:0;color:inherit;font:inherit;cursor:pointer">${icon('lock', 18)}<div class="grow"><div class="title">${esc(a.ref)} · ${esc(a.formTitle || 'Report')}</div><div class="meta">${esc(a.orgName || '')} · ${esc(whenShort(a.at))}</div></div>${icon('chev', 18)}</button></li>`).join('')}</ul>` : ''}
      <a class="btn ghost block" href="/report/?check=1" style="margin-top:10px">Check with a code</a></section>`);
  for (const b of document.querySelectorAll('[data-anon]')) b.onclick = () => { location.href = `/report/?check=1#${encodeURIComponent(anon[Number(b.dataset.anon)].code)}`; };
}

async function viewReportForm(id) {
  let d; try { d = await loadForms(); } catch (e) { return show(`${topbar('Report', '#/report')}<div class="error">${esc(e.message)}</div>`); }
  const x = d.forms.find((y) => y.id === id);
  if (!x) return go('#/report');
  const draftKey = `sv-draft-${x.id}`;
  let draft = {}; try { draft = JSON.parse(localStorage.getItem(draftKey) || '{}'); } catch {}
  const places = x.places || [];
  show(`${topbar(x.title, '#/report')}
    <section class="glass card fr-intro">${formIco(x)}<div class="grow"><div class="label">${esc(x.orgName)}</div>${x.description ? `<p class="small muted" style="margin:4px 0 0">${esc(x.description)}</p>` : ''}</div></section>
    ${x.anonymous === 'optional' ? `<section class="glass card"><label class="anon-row"><div class="grow"><div class="title">${icon('lock', 15)} Stay anonymous</div><div class="meta">Your name won’t be stored with this report, not even by SportsVIA. You’ll get a private code to see replies.</div></div><input type="checkbox" class="switch" id="anon"></label></section>`
      : x.anonymous === 'always' ? `<div class="glass card small">${icon('lock', 15)} This form is always anonymous. Your name isn’t stored with it.</div>` : ''}
    ${places.length > 1 ? `<section class="glass card"><label class="fm-label" for="fplace">Where?</label><select class="fm-in" id="fplace">${places.map((p) => `<option value="${esc(p.id)}" ${(draft._place || x.defaultPlace) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></section>` : ''}
    <section class="glass card"><div class="fm" id="fform"></div></section>
    <button class="btn block" id="fsend" style="margin:6px 0 8px">Send the report</button>
    <p class="small muted center" id="fdraft">Saved on this phone as you go, until you send it.</p>`, { nav: false });
  const fm = mountForm(document.getElementById('fform'), x.fields, { values: draft, equipment: x.equipment || [],
    onChange: (v) => { try { const keep = Object.fromEntries(Object.entries(v).filter(([k]) => !x.fields.find((q) => q.id === k && q.kind === 'photos'))); keep._place = document.getElementById('fplace')?.value; localStorage.setItem(draftKey, JSON.stringify(keep)); } catch {} } });
  document.getElementById('fsend').onclick = async (e) => {
    if (fm.check()) return;
    const btn = e.currentTarget, anon = x.anonymous === 'always' || !!document.getElementById('anon')?.checked;
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const out = await api(`/me/forms/${encodeURIComponent(x.id)}`, { method: 'POST', body: JSON.stringify({ unitId: document.getElementById('fplace')?.value || places[0]?.id || null, answers: fm.answers(), anonymous: anon }) });
      try { localStorage.removeItem(draftKey); } catch {}
      formsCache = null;
      if (out.code) keepAnon({ ref: out.ref, code: out.code, formTitle: x.title, orgName: x.orgName, at: new Date().toISOString().replace('T', ' ').slice(0, 19) });
      show(`<section class="glass card center fr-done">${dot('ok')}<h2 style="margin:12px 0 4px">Report sent</h2><p class="muted" style="margin:0 0 6px">${esc(x.orgName)} has your ${esc(x.title.toLowerCase())}.</p><div class="fr-ref-big">${esc(out.ref)}</div>
        ${out.code ? `<p class="small" style="margin:14px 0 6px"><b>Your private code.</b> It’s the only way to see replies, because your name isn’t on the report. It’s saved on this phone; write it down too.</p><div class="fr-code">${esc(out.code)}</div>` : '<p class="small muted">You’ll be told when they reply or close it.</p>'}
        <a class="btn block" href="${out.id ? `#/report/mine/${esc(out.id)}` : '#/report'}" style="margin-top:16px">${out.id ? 'See the report' : 'Done'}</a><a class="btn ghost block" href="#/org" style="margin-top:8px">Back to ${esc(x.orgName)}</a></section>`);
    } catch (err) { btn.disabled = false; btn.textContent = 'Send the report'; toast(err.message, 'bad'); }
  };
}

async function viewMyReport(id) {
  let r; try { r = await api(`/me/reports/${encodeURIComponent(id)}`); } catch (e) { return show(`${topbar('Report', '#/report')}<div class="error">${esc(e.message)}</div>`); }
  show(`${topbar(r.ref, '#/report')}
    <section class="glass card fr-intro">${formIco(r)}<div class="grow"><div class="title">${esc(r.formTitle)}</div><div class="meta">${esc([r.orgName, r.place].filter(Boolean).join(' · '))} · sent ${esc(whenShort(r.sentAt))}</div><div style="margin-top:6px">${frPillP(r.status, r.statusWord)}</div></div></section>
    <section class="glass card"><h2>Messages</h2><div class="fr-thread">${r.messages.map((m) => m.event ? `<div class="fr-ev">${esc(m.event)} · ${esc(whenShort(m.at))}</div>` : `<div class="fr-msg ${m.from === 'you' ? 'out' : ''}"><div class="who">${esc(m.from === 'you' ? 'You' : m.from)} · ${esc(whenShort(m.at))}</div><p>${esc(m.body)}</p></div>`).join('') || '<p class="meta" style="margin:0">No messages yet. You’ll be told when there’s a reply.</p>'}</div>
      <textarea class="fm-in" id="rmsg" rows="3" maxlength="3000" placeholder="Add more information" style="margin-top:12px"></textarea><button class="btn ghost block" id="rsend" style="margin-top:8px">Send</button></section>
    <section class="glass card"><h2>What you reported</h2>${answersHtml(r.fields, r.answers)}</section>`);
  document.getElementById('rsend').onclick = async (e) => {
    const t = document.getElementById('rmsg').value; e.currentTarget.disabled = true;
    try { await api(`/me/reports/${encodeURIComponent(id)}/reply`, { method: 'POST', body: JSON.stringify({ message: t }) }); toast('Sent'); viewMyReport(id); } catch (err) { e.currentTarget.disabled = false; toast(err.message, 'bad'); }
  };
}
