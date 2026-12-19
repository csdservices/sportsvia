import { openViewer } from '../viewer.js';
import { wwccWords, actRegWord } from '../qualfields.js';
import { WWCC_STATES } from '../wwccstates.js';
import { qrSVG } from '../qr.js';
import { mountForm, answersHtml } from '../forms.js';
import { decodeQR } from '../qrscan.js';
// SportsVIA organisation app: overview, members, approvals and reports.
const root = document.getElementById('org');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const check = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';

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
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    if (d.twoStep && res.status === 403 && !twoStepOpen && !opts.noGate) twoStepGate(d.twoStep, d.error);
    throw Object.assign(new Error(d.error || 'Something went wrong'), { data: d, status: res.status });
  }
  return res;
}

// ------------------------------------------------------------ two-step sign-in (organisations can require it)
let twoStepOpen = false;
async function twoStepGate(step, why, { optional = false, after = null } = {}) {
  twoStepOpen = true;
  const host = optional ? modal('<div id="tsg"></div>').querySelector('#tsg') : root;
  const done = () => { twoStepOpen = false; if (optional) { closeDrawer(); if (after) after(); else render(); } else location.reload(); };
  const codeForm = (label, url, after) => `<form id="tsf"><input class="ts-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="123456" aria-label="${esc(label)}" required>
    <button class="btn block">${esc(label)}</button><div id="tsout"></div></form>`;
  const bind = (url, after) => {
    const f = host.querySelector('#tsf'); f.code.focus();
    f.onsubmit = async (e) => { e.preventDefault();
      try { const r = await (await api(url, { method: 'POST', body: JSON.stringify({ code: f.code.value.trim() }), noGate: true })).json(); after(r); }
      catch (err) { host.querySelector('#tsout').innerHTML = `<div class="error">${esc(err.message)}</div>`; f.code.select(); }
    };
  };
  if (step === 'verify') {
    host.innerHTML = `<div class="glass ts-gate"><div class="ts-ic">${svg('lock', 26, 2.2)}</div><h1 style="margin:0 0 6px;font-size:24px">Two-step sign-in</h1>
      <p class="muted" style="margin:0">${esc(why || 'Enter the 6-digit code from your authenticator app.')}</p>${codeForm('Continue')}
      <p class="small muted" style="margin:12px 0 0">Lost your phone? Enter one of your recovery codes instead.</p>${optional ? '' : '<a class="link small" href="/">Back to my passport</a>'}</div>`;
    return bind('/two-step/verify', done);
  }
  host.innerHTML = `<div class="glass ts-gate"><div class="ts-ic">${svg('lock', 26, 2.2)}</div><h1 style="margin:0 0 6px;font-size:24px">Turn on two-step sign-in</h1>
    <p class="muted" style="margin:0 0 6px">${esc(why || 'Protect access to your organisation with a code from an authenticator app.')}</p><div id="tsbody"><div class="spinner"></div></div></div>`;
  try {
    const k = await (await api('/two-step/setup', { method: 'POST', body: '{}', noGate: true })).json();
    host.querySelector('#tsbody').innerHTML = `<p class="small" style="text-align:left;margin:12px 0 8px"><b>1.</b> Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password or similar) and scan this code.</p>
      <div class="ts-qr" style="background:#fff;border-radius:14px;padding:10px;width:190px;margin:0 auto">${qrSVG(k.uri, { quiet: 1, dark: '#000000' })}</div>
      <p class="small muted" style="margin:8px 0 0">Can’t scan? Type this key: <code style="user-select:all">${esc(k.secret)}</code></p>
      <p class="small" style="text-align:left;margin:14px 0 0"><b>2.</b> Enter the 6-digit code it shows.</p>${codeForm('Turn on two-step sign-in')}`;
    bind('/two-step/enable', (r) => {
      host.querySelector('.ts-gate').innerHTML = `<div class="ts-ic">${svg('ok', 26, 2.4)}</div><h1 style="margin:0 0 6px;font-size:24px">Two-step is on</h1>
        <p class="muted">Keep these recovery codes somewhere safe, like your password manager. Each one works once if you lose your phone.</p>
        <div class="glass" style="padding:12px;border-radius:14px;font-family:ui-monospace,Menlo,monospace;font-size:15px;line-height:1.8;user-select:all">${(r.recoveryCodes || []).map(esc).join('<br>')}</div>
        <button class="btn block" id="tsdone" style="margin-top:14px">I’ve saved them, continue</button>`;
      host.querySelector('#tsdone').onclick = done;
    });
  } catch (err) { host.querySelector('#tsbody').innerHTML = `<div class="error">${esc(err.message)}</div><a class="btn ghost" href="/">Back to my passport</a>`; }
}

let orgs = [], orgId = null, options = null;
const sel = { people: new Set(), quals: new Set() };
const filter = { text: '', status: 'active', role: '' };

start();
async function start() {
  try {
    orgs = await (await api('/my-organisations')).json();
  } catch (e) { return; }
  // SportsVIA staff opening an organisation they don't belong to: a read-only support view (logged)
  const askedFirst = new URLSearchParams(location.search).get('org');
  if (askedFirst && !orgs.some((o) => o.id === askedFirst)) {
    try { const info = await (await api(`/org/${encodeURIComponent(askedFirst)}/support-info`)).json(); if (info.support) orgs.push(info); } catch {}
  }
  if (!orgs.length) {
    root.innerHTML = `<div class="glass soon-card" style="margin:60px auto;max-width:480px"><h1 style="margin-top:0">No organisation access</h1>
      <p class="muted">Your account isn’t linked to an organisation’s team yet. Ask your organisation’s owner, or SportsVIA, to give you access.</p>
      <a class="btn" href="/">Go to my passport</a></div>`;
    return;
  }
  // /org/?org=demo opens a particular organisation (e.g. the demo)
  const asked = new URLSearchParams(location.search).get('org');
  if (asked && orgs.some((o) => o.id === asked)) localStorage.setItem('sv_org', asked);
  orgId = localStorage.getItem('sv_org') && orgs.some((o) => o.id === localStorage.getItem('sv_org')) ? localStorage.getItem('sv_org') : orgs[0].id;
  // Support views are never remembered as "my" organisation
  if (orgs.find((o) => o.id === orgId)?.support) localStorage.removeItem('sv_org');
  if (asked && orgs.find((o) => o.id === asked)?.support) orgId = asked;
  window.addEventListener('hashchange', render);
  applyBrand();
  render();
}

// ------------------------------------------------------------ branding
// The organisation's colour drives buttons, links and highlights. Compliance colours
// (green / amber / red) never change, so status always reads the same.
const DEFAULT_ACCENT = '#c8f55a';
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (c, w, t) => c.map((v, i) => Math.round(v + (w[i] - v) * t));
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const isLight = () => document.documentElement.dataset.theme === 'light';
function palette(accent) {
  const a = rgb(accent || DEFAULT_ACCENT), light = isLight(), bg = light ? [238, 243, 236] : [14, 30, 21];
  let text = a; // lighten (dark mode) or darken (light mode) until readable on the background
  for (let t = 0.1; contrast(text, bg) < 4.5 && t <= 1; t += 0.1) text = mix(a, light ? [16, 32, 23] : [255, 255, 255], t);
  const ink = contrast(a, [11, 26, 16]) >= contrast(a, [255, 255, 255]) ? '#0b1a10' : '#ffffff';
  return { accent: hex(a), light: hex(mix(a, [255, 255, 255], 0.55)), text: hex(text), ink, glow: `rgba(${a.join(',')},${light ? 0.45 : 0.35})`, soft: `rgba(${a.join(',')},0.16)` };
}
function applyBrand(accent = currentOrg()?.accent) {
  const p = palette(accent), r = document.documentElement.style;
  r.setProperty('--accent', p.accent); r.setProperty('--accent-light', p.light); r.setProperty('--accent-text', p.text);
  r.setProperty('--accent-ink', p.ink); r.setProperty('--accent-glow', p.glow); r.setProperty('--accent-soft', p.soft);
  r.setProperty('--ok', p.text); r.setProperty('--ok-text', p.text);
  document.title = `${currentOrg()?.name || 'SportsVIA'} · Staff compliance`;
}
const currentOrg = () => orgs.find((o) => o.id === orgId);
// Parts of the portal that depend on the organisation's plan
const PAGE_FEATURE = { inspections: 'equipment', checklists: 'equipment', documents: 'documents', forms: 'forms', contractors: 'contractors' };
const FEATURE_INFO = { equipment: ['Plus', 'Equipment, inspections and checklists', 'Register equipment with QR stickers, run inspections and daily checklists, and see problems as staff find them.'],
  documents: ['Plus', 'Documents', 'Share policies and documents with your staff and see who’s read them.'],
  contractors: ['Pro', 'Contractor compliance', 'Check every contractor’s insurance, licences and inductions before they start. They upload certificates on a private link, you approve them, and everyone hears before anything expires.'],
  forms: ['Plus', 'Forms', 'Take incident, child safety and maintenance reports, and your own forms, from staff and the public. Work each one through to closed, and keep every report.'] };
const hasFeature = (f) => { const fs = currentOrg()?.features; return !fs || fs[f] !== false; };
const pageOn = (id) => !PAGE_FEATURE[id] || hasFeature(PAGE_FEATURE[id]);
const needOf = (id) => { const f = PAGE_FEATURE[id]; return f && !hasFeature(f) ? (currentOrg()?.featureNeeds?.[f] || { planName: FEATURE_INFO[f]?.[0], available: true }) : null; };
// A small marker after a locked page's name: the plan it needs, or Coming soon
const lockTag = (id) => { const n = needOf(id); return n ? ` <span class="lock-tag">${svg('lock', 11, 2.4)} ${n.available ? esc(n.planName) : 'Soon'}</span>` : ''; };

// The menu, in five groups. On phones the groups are a bar along the bottom, with the group's pages as tabs at the top.
const NAV = [
  { id: 'home', label: 'Home', icon: 'home', pages: [['overview', 'Overview'], ['check', 'Role check'], ['inbox', 'Notifications'], ['expiring', 'Expiring']] },
  { id: 'approvals', label: 'Approvals', icon: 'ok', pages: [['approvals', 'Approvals']] },
  { id: 'people', label: 'People', icon: 'users', pages: [['members', 'Members'], ['wwcc', 'Working with Children'], ['contractors', 'Contractors']] },
  { id: 'compliance', label: 'Compliance', icon: 'clip', pages: [['forms', 'Forms'], ['inspections', 'Inspections'], ['checklists', 'Checklists'], ['documents', 'Documents'], ['reports', 'Reports & data']] },
  { id: 'setup', label: 'Settings', icon: 'sliders', pages: [['organisation', 'Organisation'], ['structure', 'Structure'], ['roles', 'Roles'], ['training', 'Training'], ['reminders', 'Reminders'], ['settings', 'Branding'], ['billing', 'Subscription'], ['support', 'Support']] },
];
// The side menu (tablets in landscape, computers): Home is one item; Role check, Notifications and Expiring are tiles on it
const HOME_TILES = ['check', 'inbox', 'expiring'];
const sideNavPages = (g) => (g.id === 'home' ? [['overview', 'Home']] : navPages(g));
const navPages = (g) => g.pages.filter(([id]) => (id !== 'billing' || isOrgAdmin()) && (id !== 'contractors' || canManage())).map(([id, label]) => [id, id === 'settings' && !isOrgAdmin() ? 'Appearance' : label]);
const groupOf = (page) => NAV.find((g) => g.pages.some(([id]) => id === page)) || (['setup', 'manage'].includes(page) ? NAV[4] : page === 'compliance' ? NAV[3] : NAV[0]);
// On phones the bottom bar's Setup button opens a page listing the setup pages
const barHref = (g) => (g.id === 'setup' ? '#/manage' : g.id === 'compliance' ? '#/compliance' : '#/' + navPages(g)[0][0]);
function setTheme(t) {
  try { localStorage.setItem('sv-theme', t); } catch {}
  if (t === 'light') document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name=color-scheme]')?.setAttribute('content', t === 'light' ? 'light' : 'dark');
  applyBrand();
}
function shell(content, active) {
  const o = currentOrg();
  const group = groupOf(active), waiting = cache.approvals?.waiting.length || 0;
  const badge = (id) => (id === 'approvals' && waiting ? `<span class="badge-n">${waiting}</span>` : id === 'inbox' ? '<span class="badge-n inboxn" hidden></span>' : '');
  const comp = cache.members ? orgCompliance(cache.members) : null;
  root.innerHTML = `
    <aside class="glass side org-side" aria-label="Organisation menu">
      <div class="org-phonebar">${o.logoUrl ? `<img src="${esc(o.logoUrl)}" alt="" class="opb-logo">` : `<span class="org-mono opb-logo">${esc(initialsOf(o.name))}</span>`}
        <div class="grow opb-txt"><span class="opb-tag">${svg('tree', 11, 2.6)} ${o.support ? 'SportsVIA support view' : esc([{ owner: 'Owner', admin: 'Admin', approver: 'Approver' }[o.role] || 'Organisation portal', o.scopeName].filter(Boolean).join(' · '))}</span><b>${esc(o.name)}</b></div>
        <button type="button" class="opb-btn" id="opbsearch" aria-label="Search">${svg('search', 18, 2.4)}</button>
        <a class="opb-btn opb-exit" href="${o.support ? `/admin/#/org?id=${encodeURIComponent(o.id)}` : '/#/me'}" aria-label="${o.support ? 'Exit support view' : 'Exit organisation view, back to my passport'}">${svg('exit', 18, 2.4)}<span>Exit</span></a></div>
      <div class="brand org-brand">${o.logoUrl ? `<img src="${esc(o.logoUrl)}" alt="" class="org-logo">` : `<span class="org-mono">${esc(initialsOf(o.name))}</span>`}
        <div class="grow"><div class="org-name">${esc(o.name)}</div>${o.scopeName ? `<div class="meta">${esc(ROLE_NAME[o.role])} · ${esc(o.scopeName)}</div>` : ''}</div></div>
      ${comp ? `<a href="#/overview" class="org-status t-${comp.tone}">${orb(comp.tone, 40)}<span class="grow"><b>${esc(comp.word)}</b><small>${comp.pct === null ? 'Add roles to see status' : `${comp.pct}% compliant${comp.non ? ` · ${comp.non} need${comp.non === 1 ? 's' : ''} action` : ''}`}</small></span><span class="org-status-go" aria-hidden="true">›</span></a>` : ''}
      <div class="osearch" role="search"><span class="osearch-ic">${svg('search', 16, 2.4)}</span>
        <input id="osq" type="search" placeholder="Search" autocomplete="off" aria-label="Search" aria-controls="osres"><kbd>/</kbd>
        <div class="osres" id="osres" role="listbox" hidden></div></div>
      <nav class="navlist" aria-label="Sections">${NAV.map((g) => { const ps = sideNavPages(g); return ps.length > 1
        ? `<div class="nav-group">${esc(g.label)}</div>${ps.map(([id, label]) => `<a class="nav ${id === active ? 'on' : ''}" href="#/${id}">${label}${badge(id)}${lockTag(id)}</a>`).join('')}`
        : ps.map(([id, label]) => `<a class="nav solo ${id === active || (id === 'overview' && HOME_TILES.includes(active)) ? 'on' : ''}" href="#/${id}">${label}${id === 'overview' ? badge('inbox') : badge(id)}${lockTag(id)}</a>`).join(''); }).join('')}
      </nav>

      ${o.support ? `<a class="exit-org" href="/admin/#/org?id=${encodeURIComponent(o.id)}"><span class="exit-ic">${svg('exit', 18, 2.4)}</span><span><b>Exit support view</b><small>Back to the Control Centre</small></span></a>`
        : `<a class="exit-org" href="/#/me"><span class="exit-ic">${svg('exit', 18, 2.4)}</span><span><b>Exit organisation view</b><small>Go back to my passport</small></span></a>`}
      <div class="powered"><img src="/brand/orb.svg" alt="" width="22" height="22"> Powered by SportsVIA</div>
      <div class="small" style="color:var(--faint);padding:6px 12px 0" id="ver"></div>
    </aside>
    <main class="content">${content}</main>
    <nav class="obar glass" aria-label="Sections"> ${NAV.map((g) => { return `<a href="${barHref(g)}" class="${g === group ? 'on' : ''}" ${g === group ? 'aria-current="page"' : ''}>
      <span class="obar-ic">${svg(g.icon, 22, 2.2)}${g.id === 'approvals' && waiting ? `<span class="badge-n">${waiting}</span>` : g.id === 'home' ? '<span class="badge-n inboxn" hidden></span>' : ''}</span><span>${g.label}</span></a>`; }).join('')}</nav>`;
  bindSearch();
  // Phones: the search box opens from the header's search button
  document.getElementById('opbsearch')?.addEventListener('click', () => { const a = root.querySelector('aside.side'); a.classList.toggle('searching'); if (a.classList.contains('searching')) document.getElementById('osq')?.focus(); });
  if (o.support) root.insertAdjacentHTML('afterbegin', `<div class="support-bar" role="status"><b>SportsVIA support view</b> · read-only · you see what ${esc(o.name)}’s owners see, and opening it is logged</div>`);
  // Self-serve organisations only: the free trial, or read-only after it (organisations set up by SportsVIA have no account here)
  const ac = o.account;
  if (ac && !o.support && (ac.kind === 'trial' || ac.kind === 'read_only')) {
    const plan = `/start/#/plan?org=${encodeURIComponent(o.id)}`;
    const until = (iso) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', timeZone: 'Australia/Brisbane' });
    root.insertAdjacentHTML('afterbegin', ac.kind === 'trial'
      ? `<div class="trial-bar" role="status"><span><b>Free trial</b> · ${ac.daysLeft} day${ac.daysLeft === 1 ? '' : 's'} left · up to ${ac.memberCap} people</span><a href="${plan}">Choose a plan</a></div>`
      : `<div class="trial-bar ended" role="status"><span><b>${ac.reason === 'leaving' ? 'Leaving SportsVIA' : 'Your free trial has ended'}</b> · read-only until ${esc(until(ac.readOnlyUntil))}</span><a href="${plan}">${ac.reason === 'leaving' ? 'Download your data' : 'Choose a plan'}</a></div>`);
  }
  // Unread notifications badge
  api(`/org/${encodeURIComponent(orgId)}/inbox`).then((r) => r.json()).then((n) => { if (n.unread) for (const b of document.querySelectorAll('.inboxn')) { b.textContent = n.unread > 9 ? '9+' : n.unread; b.hidden = false; } }).catch(() => {});
  // On phones the menu is a sideways-scrolling bar: keep the current page's tab in view
  fetch('/api/config').then((r) => r.json()).then((c) => { const v = document.getElementById('ver'); if (v) v.textContent = `v${c.version}`; }).catch(() => {});
}

let cache = {};
const myRole = () => orgs.find((o) => o.id === orgId)?.role;
const canManage = () => ['owner', 'admin'].includes(myRole());
// Admins of a site, sport or club look after that part only; organisation admins look after everything
const orgLevel = () => !currentOrg()?.unitId;
const isOrgAdmin = () => canManage() && orgLevel();
const KIND = { site: 'Location', sport: 'Business', club: 'Club' };
const ROLE_NAME = { owner: 'Owner', admin: 'Admin', approver: 'Approver' };
// Units (from /units) this person can choose as a place, with "Whole organisation" for organisation admins
function placeOptions(selected = null, { whole = orgLevel() } = {}) {
  const us = (cache.units?.units || []).filter((u) => !u.archived).sort((a, b) => a.path.localeCompare(b.path));
  return `${whole ? `<option value="" ${!selected ? 'selected' : ''}>Whole organisation</option>` : ''}${us.map((u) => `<option value="${esc(u.id)}" ${selected === u.id ? 'selected' : ''}>${esc(u.path)} (${KIND[u.kind].toLowerCase()})</option>`).join('')}`;
}
function subtreeIds(id) {
  const us = cache.units?.units || [];
  const ids = new Set([id]);
  let grew = true;
  while (grew) { grew = false; for (const u of us) if (u.parentId && ids.has(u.parentId) && !ids.has(u.id)) { ids.add(u.id); grew = true; } }
  return ids;
}
const LOCKED_EMPTY = { equipment: () => ({ equipment: [], problems: [] }), documents: () => ({ documents: [] }) };
async function load(what) {
  if (LOCKED_EMPTY[what] && !hasFeature(what)) return (cache[what] ||= LOCKED_EMPTY[what]());
  if (!cache[what]) cache[what] = await (await api(`/org/${encodeURIComponent(orgId)}/${what}`)).json();
  return cache[what];
}
const fresh = () => { cache = {}; options = null; };

let lastPage = null;
async function render() {
  const page = (location.hash.slice(2) || 'overview').split('?')[0];
  const changed = page !== lastPage; lastPage = page;
  await renderPage();
  const main = document.querySelector('main');
  if (changed && main && !main.querySelector(':scope > .spinner')) { main.classList.remove('pg-in'); void main.offsetWidth; main.classList.add('pg-in'); }
}
async function renderPage() {
  closeDrawer(true);
  const page = (location.hash.slice(2) || 'overview').split('?')[0];
  if (!['contractors', 'overview', 'setup', 'check', 'inbox', 'expiring', 'structure', 'organisation', 'members', 'person', 'approvals', 'bluecard', 'wwcc', 'roles', 'training', 'reminders', 'reports', 'support', 'settings', 'manage', 'billing', 'inspections', 'checklists', 'documents', 'compliance', 'forms'].includes(page)) { location.hash = '#/overview'; return; }
  const navPage = page === 'person' ? 'members' : page;
  shell(skeleton(page), navPage);
  if (!pageOn(page)) { shell('', navPage); return drawLocked(PAGE_FEATURE[page]); }
  try {
    if (page === 'person') {
      const left = new URLSearchParams(location.hash.split('?')[1] || '').get('left');
      if (left) { shell('', navPage); window.scrollTo(0, 0); return drawFormer(left); }
      const id = new URLSearchParams(location.hash.split('?')[1] || '').get('m');
      const [members, approvals] = await Promise.all([load('members'), load('approvals'), load('positions'), load('units')]);
      shell('', navPage);
      const m = members.find((x) => x.membershipId === id);
      if (!m) { location.hash = '#/members'; return; }
      window.scrollTo(0, 0);
      return drawPerson(m, approvals);
    }
    if (page === 'reports') {
      const [opts] = await Promise.all([options || api(`/org/${encodeURIComponent(orgId)}/report-options`).then((r) => r.json()), load('approvals').catch(() => {}), load('members').catch(() => {})]);
      options = opts;
      shell('', page);
      return drawReports();
    }
    if (page === 'support') { shell('', page); return drawOrgSupport(new URLSearchParams(location.hash.split('?')[1] || '').get('r')); }
    if (page === 'settings') { await load('members').catch(() => {}); shell('', page); return drawSettings(); }
    if (page === 'inbox') {
      const n = await (await api(`/org/${encodeURIComponent(orgId)}/inbox`)).json();
      shell('', page); drawInbox(n);
      if (n.unread) api(`/org/${encodeURIComponent(orgId)}/inbox/read`, { method: 'POST', body: '{}' }).catch(() => {});
      return;
    }
    if (page === 'wwcc') { const [w] = await Promise.all([load('wwcc'), load('members').catch(() => {}), load('bluecard').catch(() => {})]); shell('', page); return drawWwcc(w); }
    if (page === 'bluecard') { history.replaceState(null, '', '#/wwcc'); return render(); }
    const [members, approvals] = await Promise.all([load('members'), load('approvals'), page === 'overview' ? load('roles') : null, page === 'overview' ? load('settings').catch(() => null) : null, page === 'overview' ? load('units').catch(() => null) : null, page === 'overview' ? load('equipment').catch(() => null) : null, page === 'overview' ? load('documents').catch(() => null) : null, page === 'overview' ? load('wwcc').catch(() => null) : null, ['overview', 'members'].includes(page) ? load('leavers').catch(() => null) : null]);
    shell('', page);
    if (page === 'training') {
      const tid = new URLSearchParams(location.hash.split('?')[1] || '').get('t');
      if (tid) return drawTrainingDetail(await (await api(`/org/${encodeURIComponent(orgId)}/training/${encodeURIComponent(tid)}`)).json(), await load('roles'));
      return drawTraining(await load('training'));
    }
    if (page === 'reminders') {
      const [settings, history] = await Promise.all([api(`/org/${encodeURIComponent(orgId)}/notifications`).then((r) => r.json()), api(`/org/${encodeURIComponent(orgId)}/reminders`).then((r) => r.json())]);
      return drawReminders(settings, history, members);
    }
    if (page === 'manage') { shell('', page); return drawManage(); }
    if (page === 'compliance') { await load('equipment').catch(() => null); shell('', page); return drawComplianceHub(); }
    if (page === 'documents') { await Promise.all([load('documents'), load('units').catch(() => null)]); shell('', page); return drawDocuments(); }
    if (page === 'forms') { await load('units').catch(() => null); shell('', page); return drawForms(); }
    if (page === 'contractors') { await Promise.all([load('contractors'), load('units').catch(() => null)]); shell('', page); return drawContractors(); }
    if (page === 'inspections' || page === 'checklists') { await Promise.all([load('equipment'), load('units').catch(() => null)]); shell('', page); return drawInspections(page); }
    if (page === 'billing') { await load('members').catch(() => {}); shell('', page); return drawBilling(); }
    if (page === 'setup') { const [units, roles] = await Promise.all([load('units'), load('roles'), load('members').catch(() => [])]); shell('', page); return drawSetup(units, roles, cache.members || []); }
    if (page === 'roles') { const [roles, catalogue, requests] = await Promise.all([load('roles'), load('catalogue'), load('qualification-requests'), load('documents').catch(() => null)]); return drawRoles(roles, catalogue, requests); }
    if (page === 'overview') drawOverview(members, approvals);
    if (page === 'expiring') drawOutlook(members);
    if (page === 'check') { await load('units').catch(() => {}); drawRoleCheck(members); }
    if (page === 'members') { await Promise.all([load('positions'), load('units')]); drawMembers(members); }
    if (page === 'structure') drawStructure(await load('units'));
    if (page === 'organisation') drawOrganisation(await load('units'));
    if (page === 'approvals') drawApprovals(approvals);
  } catch (e) { document.querySelector('main').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

// ------------------------------------------------------------ shared bits
const ICON = {
  ok: '<path d="m5 12 5 5 9-10"/>', bad: '<path d="M6 6l12 12M18 6 6 18"/>', warn: '<path d="M12 7v6M12 17h.01"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  exit: '<path d="M10 17l-5-5 5-5"/><path d="M5 12h11"/><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  dots: '<path d="M7 12h.01M12 12h.01M17 12h.01"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  clip: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM8.5 12.5l2 2 4-4.5"/>', camera: '<path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.3l1.5-2h7.4l1.5 2h2.3A1.5 1.5 0 0 1 21 8.5v10A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z"/><circle cx="12" cy="13" r="3.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/>', sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', place: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  chev: '<path d="m9 5 7 7-7 7"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  brief: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
  tree: '<rect x="9" y="3" width="6" height="5" rx="1.5"/><rect x="3" y="16" width="6" height="5" rx="1.5"/><rect x="15" y="16" width="6" height="5" rx="1.5"/><path d="M12 8v4M6 16v-2h12v2"/>',
  pack: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>', users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', bang: '<path d="M12 6v8M12 18h.01"/>', i: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
};
// The orb: SportsVIA's status symbol, the same as on the passport. Green compliant, amber partly / due soon,
// red non-compliant, purple waiting on SportsVIA, grey nothing yet.
const ORB_IC = { ok: 'ok', warn: 'bang', bad: 'x', info: 'clock', none: 'dots' };
const orb = (tone, size = 22) => `<span class="orb3 t-${tone}" style="--s:${size}px" aria-hidden="true">${svg(ORB_IC[tone] || 'dots', Math.max(10, Math.round(size * 0.52)), size < 30 ? 3.4 : 3)}</span>`;
const orbLabel = (tone, label) => `<span class="orb-label t-${tone}">${orb(tone, 18)}<span>${esc(label)}</span></span>`;
function orbInfo() {
  const rows = [
    ['ok', 'Green · Compliant', 'Everyone holding a role has everything it needs: checked by SportsVIA and approved by you. Renewals may be coming up.'],
    ['warn', 'Amber · Partly compliant or due soon', 'A person is fine for some roles but not others, or something expires soon.'],
    ['bad', 'Red · Non-compliant', 'At least one person can’t be counted as compliant yet. Your To do list shows who and why.'],
    ['info', 'Purple · Waiting on SportsVIA', 'You’ve approved it and SportsVIA is double-checking the document. Nothing for you to do.'],
    ['none', 'Grey · Nothing to check yet', 'No one has accepted a role yet, or a person has no role.'],
  ];
  modal(`<h2>What the orb’s colours mean</h2><p class="muted">The orb shows status at a glance: for your whole organisation on Overview, and for each person everywhere else.</p>
    <ul class="orb-key">${rows.map(([t, h, d]) => `<li>${orb(t, 34)}<div><b>${h}</b><p>${d}</p></div></li>`).join('')}</ul>`);
}
const svg = (n, size = 16, sw = 2.4) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const pill = (tone, text) => `<span class="opill ${tone}">${esc(text)}</span>`;
const dmy = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const OVERALL = {
  cleared: ['ok', 'Cleared'], cleared_due_soon: ['warn', 'Cleared · due soon'], not_cleared: ['bad', 'Not cleared'],
  partly_cleared: ['warn', 'Partly cleared'], no_roles: ['none', 'No role yet'], starting: ['info', 'Starting soon'],
};
const ROLE = { cleared: ['ok', 'Compliant'], cleared_due_soon: ['warn', 'Compliant · due soon'], not_cleared: ['bad', 'Non-compliant'] };
// Everything stopping this role is approved by the organisation and only waiting on SportsVIA's check
const roleWithSportsVIA = (r) => r.status === 'not_cleared' && r.blocking.length > 0 && r.blocking.every((q) => q.result === 'pending' && q.pendingWith === 'sportsvia');
// A role that hasn't started yet: doesn't count against compliance until its start date
const roleTone = (r) => (r.status === 'starting' ? (r.ready ? ['ok', `Ready · starts ${dmy(r.startDate)}`] : ['info', `Starts ${dmy(r.startDate)}`])
  : roleWithSportsVIA(r) ? ['info', 'With SportsVIA'] : ROLE[r.status]);
const todayISO = () => new Date(Date.now() + 36e6).toISOString().slice(0, 10);
// Start and end date fields for giving someone a role
const datesFields = (id) => `<div class="dates-row"><label class="field">Starts<input type="date" id="${id}-start" value="${todayISO()}" min="${todayISO()}"></label>
  <label class="field">Ends <span class="meta">(optional)</span><input type="date" id="${id}-end" min="${todayISO()}"></label></div>
  <p class="small muted" style="margin:2px 0 0">Starting later? They won’t count against your compliance until their start date, so you can get them ready first.</p>`;
const datesFrom = (root, id) => ({ startDate: root.querySelector(`#${id}-start`)?.value || undefined, endDate: root.querySelector(`#${id}-end`)?.value || undefined });
// The person isn't compliant yet, but there's nothing the organisation (or the person) can do: SportsVIA is checking
const withSportsVIA = (m) => m.status === 'active' && ['not_cleared', 'partly_cleared'].includes(m.overall)
  && m.roles.filter((r) => !r.ended && r.status === 'not_cleared').every(roleWithSportsVIA);
const needsAction = (m) => m.status === 'active' && ['not_cleared', 'partly_cleared'].includes(m.overall) && !withSportsVIA(m);
const memberPill = (m) => (m.status === 'invited' ? ['info', 'Invited'] : withSportsVIA(m) ? ['info', 'SportsVIA checking'] : COMPLIANCE[m.overall] || ['none', m.overall]);
function reqText(q) {
  if (q.blueCard?.notice) return `Blue Card ${q.blueCard.notice.kind} · notice ${dmy(q.blueCard.notice.noticeDate)}`;
  if (q.wwccNotice) return `${q.wwccNotice.state} check ${q.wwccNotice.kind} · notice ${dmy(q.wwccNotice.noticeDate)}`;
  if (q.pendingWith === 'link') return 'approved · not linked in the Blue Card portal yet';
  if (q.pendingWith === 'sa_certificate') return 'not verified yet: upload their Certificate of Interrogation';
  if (q.pendingWith === 'sa_checking') return 'certificate uploaded · SportsVIA is checking it';
  if (q.pendingWith === 'sa_rejected') return 'SportsVIA couldn’t accept the certificate: upload it again';
  if (q.result === 'wrong_state') return `only valid in ${(q.validIn || []).join(', ')}; this role is in ${q.placeState}`;
  if (q.result === 'unavailable') return `no ${q.placeState || ''} version on SportsVIA yet: ask SportsVIA to add it`;
  const w = q.pendingWith === 'organisation' ? 'waiting for your approval' : q.pendingWith === 'sportsvia' ? 'you approved · SportsVIA is double-checking' : q.pendingWith === 'both' ? 'waiting for you and SportsVIA' : 'being checked';
  return {
    missing: 'not provided', expired: 'expired', incomplete: 'details missing', pending: w, expiring: 'expires soon', grace: 'in grace period',
    due_after_start: q.dueBy ? `due by ${dmy(q.dueBy)}` : 'due after starting', provisional: 'provisional', met: 'current', manual_check: 'check manually', exempt: 'exempt',
  }[q.result] || q.result;
}
function modal(html, { wide = false } = {}) {
  closeDrawer(true);
  const wrap = document.createElement('div');
  wrap.className = 'drawer-back'; wrap.id = 'drawer';
  wrap.innerHTML = `<aside class="drawer glass ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="x" aria-label="Close">${svg('x', 20)}</button>${html}</aside>`;
  wrap.onclick = (e) => { if (e.target === wrap) closeDrawer(); };
  wrap.querySelector('.x').onclick = () => closeDrawer();
  document.body.appendChild(wrap);
  document.addEventListener('keydown', escClose);
  return wrap.querySelector('.drawer');
}
function escClose(e) { if (e.key === 'Escape') closeDrawer(); }
function closeDrawer(fromRender) {
  const d = document.getElementById('drawer'), dirty = d?.querySelector('.review-sheet[data-dirty]');
  d?.remove(); document.removeEventListener('keydown', escClose);
  if (dirty && !fromRender) { fresh(); render(); }
}
function confirmBox(title, text, okLabel, danger, { html = false } = {}) {
  return new Promise((resolve) => {
    const w = document.createElement('div');
    w.className = 'drawer-back center-box';
    w.innerHTML = `<div class="glass confirm"><h2>${esc(title)}</h2>${html ? `<div class="muted confirm-body">${text}</div>` : `<p class="muted">${esc(text)}</p>`}
      <div class="row-btns"><button class="btn ghost" data-r="0">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(okLabel)}</button></div></div>`;
    w.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { w.remove(); resolve(b.dataset.r === '1'); }; });
    document.body.appendChild(w);
    w.querySelector('[data-r="1"]').focus();
  });
}
function flash(text, tone = 'ok') {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div'); t.className = `toast ${tone}`; t.setAttribute('role', 'status'); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3100);
}

// ------------------------------------------------------------ compliance
// Organisation is compliant when everyone holding a role is cleared for all of their roles.
const initialsOf = (name) => String(name || '?').replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const COMPLIANCE = {
  cleared: ['ok', 'Compliant'], cleared_due_soon: ['warn', 'Compliant · due soon'], not_cleared: ['bad', 'Non-compliant'],
  partly_cleared: ['bad', 'Non-compliant'], no_roles: ['none', 'No role'], starting: ['info', 'Starting soon'],
};
function orgCompliance(members) {
  const withRoles = members.filter((m) => m.status === 'active' && !['no_roles', 'starting'].includes(m.overall));
  const non = withRoles.filter(needsAction), checking = withRoles.filter(withSportsVIA);
  const due = withRoles.filter((m) => m.overall === 'cleared_due_soon');
  const starting = members.filter((m) => m.status === 'active' && m.overall === 'starting').length;
  if (!withRoles.length) return { tone: 'none', word: 'Nothing to check yet', sub: starting ? `${starting} ${starting === 1 ? 'person starts' : 'people start'} soon. Compliance counts from their start date.` : 'Compliance shows once people accept their roles.', total: 0, non: 0, pct: null };
  const pct = Math.round(((withRoles.length - non.length - checking.length) / withRoles.length) * 100);
  const also = checking.length ? ` · ${checking.length} more waiting on SportsVIA` : '';
  if (non.length) return { tone: 'bad', word: 'Non-compliant', sub: `${non.length} of ${withRoles.length} ${non.length === 1 ? 'person isn’t' : 'people aren’t'} compliant for their roles${also}`, total: withRoles.length, non: non.length, pct };
  if (checking.length) return { tone: 'info', word: 'Waiting on SportsVIA', sub: `${checking.length === 1 ? '1 person isn’t' : `${checking.length} people aren’t`} compliant yet. You’ve approved everything; SportsVIA is double-checking. Nothing for you to do.`, total: withRoles.length, non: 0, pct };
  const st = starting ? ` · ${starting} starting soon` : '';
  return { tone: 'ok', word: 'Compliant', sub: (due.length ? `Everyone is compliant · ${due.length} due for renewal soon` : `All ${withRoles.length} ${withRoles.length === 1 ? 'person is' : 'people are'} compliant for their roles`) + st, total: withRoles.length, non: 0, pct };
}

// ------------------------------------------------------------ setup guide
let setupStep = 0;
function drawSetup(tree, roles, members) {
  const activeRoles = roles.filter((r) => r.active), units = tree.units.filter((u) => !u.archived);
  const steps = [
    { title: 'Your address', done: !!tree.orgState },
    { title: 'Locations, businesses and clubs', done: units.length > 0, optional: true },
    { title: 'Roles', done: activeRoles.length > 0 },
    { title: 'Invite your people', done: members.length > 0 },
  ];
  const reload = (msg) => { fresh(); if (msg) flash(msg); render(); };
  const go = (i) => { setupStep = Math.max(0, Math.min(steps.length, i)); render(); };
  const nav = (next = 'Next') => `<div class="row-btns" style="margin-top:18px">${setupStep ? '<button class="btn ghost" data-step="-1">Back</button>' : ''}<button class="btn" data-step="1">${next}</button></div>`;
  let body;
  if (setupStep === 0) body = `<h2>Where is ${esc(currentOrg().name)}?</h2>
    <p class="muted">Your main address. Its state tells SportsVIA which state’s Working with Children Check and other state-based qualifications your roles need. Sites, sports and clubs in other places can have their own address next.</p>
    <form id="sw0">${addressFields(tree.orgAddress)}<div class="row-btns" style="margin-top:18px"><button class="btn">${tree.orgState ? 'Save and continue' : 'Continue'}</button></div><div id="swout"></div></form>`;
  else if (setupStep === 1) body = `<h2>Your locations, businesses and clubs</h2>
    <p class="muted">Add the places you run things, each with its address. A role at a Queensland pool needs a Queensland Blue Card; a role at a NSW club needs the NSW check. If everything happens at one place, you can skip this.</p>
    <ul class="olist">${units.map((u) => `<li class="orow" style="cursor:default"><span class="kind ${u.kind}">${KIND[u.kind].toUpperCase()}</span><div class="grow"><div class="title">${esc(u.path)}</div>
      <div class="meta">${u.address ? esc(fmtAddress(u.address)) : 'No address'}${u.state ? ` · <span class="st">${esc(u.state)}</span>` : ''}</div></div><button class="link" data-editu="${esc(u.id)}">Edit</button></li>`).join('') || '<li class="muted small" style="padding:8px 4px">None yet.</li>'}</ul>
    <div class="row-btns" style="margin-top:10px">${['site', 'sport', 'club'].map((k) => `<button class="btn ghost" data-addu="${k}">+ ${KIND[k]}</button>`).join('')}</div>
    <p class="small muted">Businesses and clubs can be added at each location later on the Structure page.</p>
    ${nav(units.length ? 'Next' : 'Skip: we run everything in one place')}`;
  else if (setupStep === 2) body = `<h2>Your roles</h2>
    <p class="muted">Each role lists the qualifications people need. Roles that ask for a Working with Children Check get the right state’s check for where the person works, automatically.</p>
    <ul class="olist">${activeRoles.map((r) => `<li class="orow" style="cursor:default"><div class="grow"><div class="title">${esc(r.name)}</div><div class="meta">${esc(r.department)} · ${r.requirements.length} qualification${r.requirements.length === 1 ? '' : 's'}</div></div></li>`).join('') || '<li class="muted small" style="padding:8px 4px">No roles yet.</li>'}</ul>
    <div class="row-btns" style="margin-top:10px"><button class="btn ghost" id="swtpl">Start from a template</button><a class="btn ghost" href="#/roles">Build or edit roles</a></div>
    ${nav(activeRoles.length ? 'Next' : 'Skip for now')}`;
  else if (setupStep === 3) body = `<h2>Invite your people</h2>
    <p class="muted">They get an invitation, accept on their phone, and upload their qualifications. You’ll see straight away who’s compliant for their role.</p>
    <div class="row-btns" style="margin-top:10px"><button class="btn ghost" id="swone">Invite someone</button><button class="btn ghost" id="swbulk">Invite from a spreadsheet</button></div>
    <p class="small muted">${members.length ? `${members.length} ${members.length === 1 ? 'person' : 'people'} invited or linked so far.` : ''}</p>
    ${tree.orgState === 'QLD' || units.some((u) => u.state === 'QLD') ? '<p class="small muted">In Queensland, remember to link each Blue Card holder in the Blue Card Organisation Portal, then mark them as linked under Working with Children › Queensland blue cards.</p>' : ''}
    ${nav('Finish')}`;
  else body = `<h2>You’re set up</h2><p class="muted">You can change any of this later: addresses on Structure, roles on Roles, people on Members.</p>
    <div class="row-btns" style="margin-top:14px"><a class="btn" href="#/overview">Go to the overview</a><button class="btn ghost" data-step="-1">Back</button></div>`;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Setup guide</h1><span class="muted small">${steps.filter((s) => s.done).length} of ${steps.length} done</span></div>
    <ol class="stepper">${steps.map((s, i) => `<li class="${i === setupStep ? 'on' : ''} ${s.done ? 'done' : ''}"><button data-goto="${i}"><span class="sn">${s.done ? '✓' : i + 1}</span>${esc(s.title)}${s.optional ? ' <span class="meta">(optional)</span>' : ''}</button></li>`).join('')}</ol>
    <section class="glass panel setup-body">${body}</section>
    ${currentOrg().setupDone && isOrgAdmin() ? '<p class="small muted" style="margin-top:14px">The Getting started checklist is finished. <button class="link small" id="gsback">Show it on the overview again</button></p>' : ''}`;
  const main = document.querySelector('main');
  document.getElementById('gsback')?.addEventListener('click', async () => {
    try { await setSetupDone(false); flash('The checklist is back on the overview'); location.hash = '#/overview'; } catch (e) { flash(e.message, 'bad'); }
  });
  for (const b of main.querySelectorAll('[data-step]')) b.onclick = () => go(setupStep + Number(b.dataset.step));
  for (const b of main.querySelectorAll('[data-goto]')) b.onclick = () => go(Number(b.dataset.goto));
  const f0 = document.getElementById('sw0');
  if (f0) {
    bindAddress(f0); f0.street.focus();
    f0.onsubmit = async (e) => {
      e.preventDefault();
      const a = readAddress(f0);
      if (!a.state && tree.orgState) return go(1);
      try { await api(`/org/${encodeURIComponent(orgId)}/address`, { method: 'POST', body: JSON.stringify({ address: a }) }); setupStep = 1; reload('Address saved'); }
      catch (err) { document.getElementById('swout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
    };
  }
  for (const b of main.querySelectorAll('[data-addu]')) b.onclick = () => unitForm(b.dataset.addu, null, tree, reload);
  for (const b of main.querySelectorAll('[data-editu]')) b.onclick = () => { const u = tree.units.find((x) => x.id === b.dataset.editu); unitForm(u.kind, u.parentId, tree, reload, u); };
  document.getElementById('swtpl')?.addEventListener('click', templatePicker);
  document.getElementById('swone')?.addEventListener('click', inviteForm);
  document.getElementById('swbulk')?.addEventListener('click', bulkInviteForm);
}

// ------------------------------------------------------------ overview
// Getting started: a checklist on the overview that follows real progress, until it's done or hidden
// Finished (or the rest skipped) is saved for the organisation, so every admin sees the same thing
async function setSetupDone(done) {
  await api(`/org/${encodeURIComponent(orgId)}/getting-started`, { method: 'POST', body: JSON.stringify({ done }) });
  currentOrg().setupDone = done;
}
function gettingStarted(members) {
  if (!isOrgAdmin() || !orgLevel() || currentOrg().setupDone) return null;
  const active = members.filter((m) => m.status === 'active');
  const steps = [
    { t: 'Add your address', sub: 'Its state decides which Working with Children Check and other state-based qualifications apply.', done: !!cache.units?.orgState, href: '#/setup', go: 'Add address' },
    { t: 'Set up your roles', sub: 'Start from a template or build your own. Each role lists the qualifications people need.', done: (cache.roles || []).some((r) => r.active), href: '#/roles', go: 'Set up roles' },
    { t: 'Invite your people', sub: 'One at a time or from a spreadsheet, with a start date if they start later.', done: members.length > 0, href: '#/members', go: 'Invite people' },
    { t: 'Someone accepts', sub: members.length && !active.length ? `Waiting for ${members.length === 1 ? 'them' : 'your people'} to accept on their phone.` : 'They accept on their phone and add their qualifications.', done: active.length > 0, href: '#/members', go: 'See members' },
    { t: 'Add your logo', sub: 'Shown to your staff in their passport and on your reports.', done: !!currentOrg().logoUrl, href: '#/settings', go: 'Add logo', optional: true },
    { t: 'Add equipment to check', sub: 'A defibrillator, first aid kit or pool water test, from a ready-made checklist.', done: !!cache.equipment?.equipment?.length, href: '#/inspections', locked: !pageOn('inspections'), go: 'Add equipment', optional: true },
    { t: 'Share a policy', sub: 'Upload a policy and ask staff to confirm they’ve read it.', done: !!cache.documents?.documents?.length, href: '#/documents', locked: !pageOn('documents'), go: 'Upload', optional: true },
  ].filter((x) => !x.locked);
  if (steps.every((x) => x.done)) { if (!currentOrg().setupDone) setSetupDone(true).catch(() => {}); return null; }
  const required = steps.filter((x) => !x.optional), extras = steps.filter((x) => x.optional);
  const ready = required.every((x) => x.done);
  const row = (x, next) => `<li class="${x.done ? 'done' : ''} ${x === next ? 'next' : ''}"><span class="gs-dot">${x.done ? svg('ok', 14, 3) : ''}</span>
      <div class="grow"><div class="title">${esc(x.t)}</div>${x.done ? '' : `<div class="meta">${esc(x.sub)}</div>`}</div>
      ${x.done ? '' : `<a class="btn ${x === next ? '' : 'ghost'} sm" href="${x.href}">${esc(x.go)}</a>`}</li>`;
  if (ready) {
    // The essentials are done: celebrate, offer the extras, and let them finish here
    const left = extras.filter((x) => !x.done).length;
    return { blank: false, html: `<section class="glass panel gs gs-ready" aria-label="Getting started">
      <div class="gs-head"><div class="gs-win">${orb('ok', 40)}<div><h2>You’re all set up</h2><div class="small muted">The essentials are done. ${left === 1 ? 'One optional extra is' : `${left} optional extras are`} below, if you’d like ${left === 1 ? 'it' : 'them'}.</div></div></div></div>
      <div class="sect-mini">Optional extras</div>
      <ol class="gs-list">${extras.map((x) => row(x, null)).join('')}</ol>
      <div class="gs-foot"><button class="btn" id="gsdone">Finish setup</button><span class="small muted">This hides the checklist for everyone. You can bring it back from Setup.</span></div>
    </section>` };
  }
  const n = required.filter((x) => x.done).length, next = required.find((x) => !x.done);
  return { blank: !steps[1].done && !members.length, html: `<section class="glass panel gs" aria-label="Getting started">
    <div class="gs-head"><div><h2>Getting started</h2><div class="small muted">${n} of ${required.length} essentials done</div></div></div>
    <div class="gs-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${required.length}" aria-valuenow="${n}"><span style="width:${Math.round((n / required.length) * 100)}%"></span></div>
    <ol class="gs-list">${required.map((x) => row(x, next)).join('')}</ol>
    <div class="sect-mini">Optional extras</div>
    <ol class="gs-list">${extras.map((x) => row(x, null)).join('')}</ol>
  </section>` };
}
function bindGettingStarted() {
  document.getElementById('gsdone')?.addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    try { await setSetupDone(true); flash('Setup finished. Nice work.'); render(); }
    catch (e) { flash(e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
}
function drawOverview(members, approvals) {
  const gs = gettingStarted(members);
  // A brand-new organisation: just the checklist
  if (gs?.blank) {
    document.querySelector('main').innerHTML = `
      <div class="page-head"><h1>Welcome to SportsVIA</h1><span class="muted small">${esc(currentOrg().name)}</span></div>
      <p class="muted" style="margin:-6px 0 16px;max-width:640px">A few steps and you’ll see who’s compliant for their role, in one place. The <a href="#/setup">setup guide</a> walks you through the first four.</p>
      ${gs.html}`;
    bindGettingStarted();
    return;
  }
  const active = members.filter((m) => m.status === 'active'), invited = members.filter((m) => m.status === 'invited');
  const notCleared = active.filter(needsAction), checking = active.filter(withSportsVIA);
  const cleared = active.filter((m) => m.overall === 'cleared' || m.overall === 'cleared_due_soon');
  const tile = (n, label, tone, href) => `<a class="glass tile ${tone}" href="${href}"><div class="n">${n}</div><div class="l">${esc(label)}</div></a>`;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Overview</h1><span class="muted small">${esc(currentOrg().scopeName ? `${currentOrg().name} › ${currentOrg().scopeName}` : currentOrg().name)} · as of today</span></div>
    ${(() => { const soon = expiryItems(members).filter((x) => x.days >= 0 && x.days <= 30).length; return `<div class="quick-links">
      <a class="glass ql" href="#/check"><span class="ql-ic">${svg('ok', 18, 2.4)}</span><span>Role check</span></a>
      <a class="glass ql" href="#/inbox"><span class="ql-ic">${svg('bell', 18, 2.2)}<span class="badge-n inboxn" hidden></span></span><span>Notifications</span></a>
      <a class="glass ql" href="#/expiring"><span class="ql-ic">${svg('cal', 18, 2.2)}${soon ? `<span class="badge-n">${soon}</span>` : ''}</span><span>Expiring</span></a>
      ${pageOn('inspections') ? `<a class="glass ql" href="#/inspections"><span class="ql-ic">${svg('clip', 18, 2.2)}${cache.equipment?.problems.length ? `<span class="badge-n bad">${cache.equipment.problems.length}</span>` : ''}</span><span>Inspections</span></a>` : ''}</div>`; })()}
    ${gs ? gs.html : ''}
    ${(() => { const c = orgCompliance(members); return `<section class="glass panel orb-hero t-${c.tone}" role="status">
      <div class="orb-hero-orb"><span class="orb3 big t-${c.tone}" style="--s:156px">${svg(ORB_IC[c.tone] || 'dots', 44, 3)}
        <span class="ob-word">${esc(c.pct !== null ? c.pct + '%' : '—')}</span><span class="ob-sub">compliant</span></span>
        <button type="button" class="orb-i" id="orbinfo" aria-label="What the orb’s colours mean">${svg('i', 15, 2.4)}</button></div>
      <div class="grow"><div class="ob-title">${esc(c.word)}</div><div class="ob-text">${esc(c.sub)}</div></div></section>`; })()}

    ${(() => {
      // Calmer overview: what needs you now, what's coming up, and what's fine
      const all = todoItems(members, approvals);
      const now = all.filter((i) => i.tone !== 'none' && i.rank < 4 || i.tone === 'bad'), soon = all.filter((i) => !now.includes(i));
      const eq = cache.equipment?.equipment || [], docs = cache.documents?.documents || [];
      const good = [
        [cleared.length, `${cleared.length} ${cleared.length === 1 ? 'person is' : 'people are'} compliant`, '#/members'],
        [checking.length, `${checking.length} being checked by SportsVIA, nothing for you to do`, '#/members'],
        [!approvals.waiting.length && active.length, 'No approvals waiting', '#/approvals'],
        [eq.length && !eq.some((e) => ['overdue', 'missed', 'out'].includes(e.status)), `Equipment inspections on track (${eq.length} item${eq.length === 1 ? '' : 's'})`, '#/inspections'],
        [docs.length && !docs.some((d2) => d2.reviewDate && d2.reviewDate <= new Date(Date.now() + 36e6).toISOString().slice(0, 10)), `Policies and documents up to date (${docs.length})`, '#/documents'],
      ].filter(([n]) => n);
      return `<div class="ov-groups">
        <div class="ov-now">${todoHtml(now, { title: 'Requires attention', key: 'now', empty: 'Nothing requires attention right now.' })}</div>
        <div class="ov-side">
          ${todoHtml(soon, { title: 'Coming up', key: 'soon', empty: 'Nothing coming up in the next 30 days.', calm: true })}
          <section class="glass panel ov-good"><h2>All good</h2>
            ${good.length ? `<ul class="good-list">${good.map(([, t, h]) => `<li><a href="${h}">${svg('ok', 16, 3)}<span>${esc(t)}</span></a></li>`).join('')}</ul>` : '<p class="small muted">Once people are compliant, it shows here.</p>'}
            ${invited.length ? `<p class="small muted" style="margin:10px 0 0">${invited.length} invitation${invited.length === 1 ? '' : 's'} not yet accepted.</p>` : ''}</section>
        </div></div>`; })()}
    ${byPlaceHtml()}
      ${checking.length ? `<section class="glass panel sv-panel" style="margin-top:16px"><h2>Being checked by SportsVIA</h2>
        <p class="small muted" style="margin-top:-4px">You’ve approved these. SportsVIA is double-checking the documents, so there’s nothing for you or them to do. They’ll be compliant as soon as the check is finished.</p>
        <ul class="olist">${checking.map((m) => `<li><button class="orow" data-m="${esc(m.membershipId)}"><div class="grow"><div class="title">${esc(m.name)}</div>
          <div class="meta">${esc([...new Set(m.roles.flatMap((r) => r.blocking.map((q) => q.label)))].join(' · '))}</div></div>${pill('info', 'SportsVIA checking')}</button></li>`).join('')}</ul></section>` : ''}
`;
  bindMemberButtons(members); bindTodo(members);
  for (const b of document.querySelectorAll('[data-place]')) b.onclick = () => { mfilter.place = b.dataset.place; mfilter.status = 'all'; location.hash = '#/members'; };
  document.getElementById('orbinfo')?.addEventListener('click', orbInfo);
  document.getElementById('remindall')?.addEventListener('click', remindAll);
  bindGettingStarted();
  // The orb shrinks into a slim bar once it's scrolled out of view
}

// ------------------------------------------------------------ Setup (phones): one page listing the setup pages
function drawManage() {
  const items = [...(isOrgAdmin() ? [['organisation', 'tree', 'Organisation', 'Your organisation’s admins, address, code and sign-in security']] : []), ['structure', 'place', 'Structure', 'Your locations, the businesses and clubs at each, and who looks after them'], ['roles', 'pack', 'Roles', 'Each role and the qualifications it needs'],
    ['training', 'ok', 'Training', 'Inductions and training you record yourselves'], ['reminders', 'bell', 'Reminders', 'When people are reminded, and the reminder history'],
    isOrgAdmin() ? ['settings', 'sliders', 'Branding', 'Your logo and colour, and light or dark mode'] : ['settings', 'sun', 'Appearance', 'Light or dark mode'],
    ...(canSheets() ? [['support', 'i', 'Support', 'Common fixes, and ask SportsVIA for help']] : []),
    ...(isOrgAdmin() ? [['billing', 'card', 'Subscription', 'Your plan, billing, payment and invoices'], ...(currentOrg().setupDone ? [] : [['setup', 'home', 'Setup guide', 'The four steps to get going']])] : [])];
  document.querySelector('main').innerHTML = `<div class="page-head"><h1>Settings</h1></div>
    <section class="glass panel"><ul class="olist manage-list">${items.map(([id, ic, t, sub0]) => [id, ic, t, needOf(id) ? (needOf(id).available ? `Part of the ${needOf(id).planName} plan` : `Coming soon with ${needOf(id).planName}`) : sub0]).map(([id, ic, t, sub]) => `<li><a class="orow" href="#/${id}"><span class="rep-ic sm">${svg(ic, 16, 2.2)}</span>
      <div class="grow"><div class="title">${t}${lockTag(id)}</div><div class="meta">${sub}</div></div><span class="org-status-go">›</span></a></li>`).join('')}</ul></section>`;
}

// ------------------------------------------------------------ Subscription: plan, usage, billing, invoices, your data
async function drawBilling() {
  const main = document.querySelector('main'), o = currentOrg();
  if (!isOrgAdmin()) { main.innerHTML = `<div class="page-head"><h1>Subscription</h1></div><div class="glass soon-card"><p class="muted">Only organisation owners and admins can see the subscription.</p></div>`; return; }
  main.innerHTML = `<div class="page-head"><h1>Subscription</h1></div><div class="glass panel"><p class="muted">Loading…</p></div>`;
  let info = null;
  if (!o.support) { try { const r = await api(`/start/organisations/${encodeURIComponent(orgId)}`); if (r.ok) info = await r.json(); } catch {} }
  const a = info?.account || o.account || null, managed = !a;
  const members = info?.members ?? (cache.members || []).filter((m) => m.status === 'active' && (m.roles || []).some((r) => !r.ended)).length;
  const planUrl = `/start/#/plan?org=${encodeURIComponent(orgId)}`;
  const money = (n) => n == null ? '—' : '$' + Number(n).toFixed(2).replace(/\.00$/, '');
  const date = (iso) => new Date(iso.length === 10 ? iso + 'T00:00:00+10:00' : iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Brisbane' });
  const isOwner = o.role === 'owner';
  // Where the account stands
  let tone = 'ok', title, line, action = '';
  if (managed) { title = 'Managed by SportsVIA'; line = 'Your plan and billing are arranged directly with SportsVIA.'; tone = 'info'; }
  else if (a.kind === 'trial') { title = 'Free trial'; line = `${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} left · ends ${date(a.trialEndsAt)}`; tone = a.daysLeft <= 2 ? 'warn' : 'info'; action = `<a class="btn" href="${planUrl}">Choose a plan</a>`; }
  else if (a.kind === 'active' && a.licensed) { title = `${a.planName || 'Basic'} plan`; line = `Licence from SportsVIA${a.endsAt ? ` · until ${date(a.endsAt)}` : ''}`; action = isOwner ? `<a class="btn ghost" href="${planUrl}">Licence key</a>` : ''; }
  else if (a.kind === 'active') { title = `${a.planName || 'Basic'} plan`; line = `${a.cycle === 'annual' ? 'Paid yearly' : a.cycle === 'invoice' ? 'Invoiced by SportsVIA' : 'Paid monthly'}${a.endsAt ? ` · until ${date(a.endsAt)}` : ''}`; action = `<a class="btn ghost" href="${planUrl}">See plans</a>`; }
  else if (a.kind === 'read_only') { tone = 'warn'; title = a.reason === 'leaving' ? 'Leaving SportsVIA' : a.reason === 'plan_ended' ? 'Plan ended' : 'Free trial ended'; line = `Read-only until ${date(a.readOnlyUntil)}, then the portal closes.`; action = `<a class="btn" href="${planUrl}">${a.reason === 'leaving' ? 'Change my mind' : a.reason === 'plan_ended' ? 'Renew' : 'Choose a plan'}</a>`; }
  const cycle = a?.cycle === 'annual' ? 'annual' : 'monthly', planId = a?.plan || 'basic';
  const est = !managed && !a?.licensed ? info?.prices?.[planId]?.[cycle] || null : null;
  const stats = [[members, members === 1 ? 'active member' : 'active members'],
    a?.kind === 'trial' && info ? [`${info.headcount}/${a.memberCap}`, 'trial places used'] : null,
    est ? [money(est.perMonth), `a month, estimated, plus GST`] : null].filter(Boolean);
  // Invoices: from SportsVIA, and (once online billing is on) from Stripe
  const pill = (st, overdue) => `<span class="inv-st ${overdue ? 'bad' : st === 'paid' ? 'ok' : 'warn'}">${overdue ? 'Overdue' : st === 'paid' ? 'Paid' : 'Due'}</span>`;
  const invRows = [
    ...(info?.svInvoices || []).map((iv) => `<li class="inv-row"><span class="rep-ic sm">${svg('doc', 16, 2.2)}</span><div class="grow"><div class="title">${esc(iv.number)} · ${money(iv.total)}</div>
      <div class="meta">${esc(date(iv.issuedOn))}${iv.status === 'paid' ? '' : ` · due ${esc(date(iv.dueOn))}`}</div></div>${pill(iv.status, iv.overdue)}
      <a class="btn ghost sm" href="/api/start/organisations/${encodeURIComponent(orgId)}/invoice/${esc(iv.id)}" download>PDF</a></li>`),
    ...(info?.invoices || []).map((iv) => `<li class="inv-row"><span class="rep-ic sm">${svg('doc', 16, 2.2)}</span><div class="grow"><div class="title">${esc(iv.number || 'Invoice')} · ${money(iv.total)}</div>
      <div class="meta">${esc(date(iv.periodStart || iv.createdAt.replace(' ', 'T') + 'Z'))}</div></div>${pill(iv.status === 'paid' ? 'paid' : 'sent', false)}
      ${iv.pdf ? `<a class="btn ghost sm" href="${esc(iv.pdf)}" target="_blank" rel="noopener">PDF</a>` : ''}</li>`)];
  const bl = info?.billing, online = bl && bl.mode !== 'off' && !managed;
  const det = info?.billing?.details;
  main.innerHTML = `
    <div class="page-head"><h1>Subscription</h1></div>
    <section class="glass panel sub-hero t-${tone}">
      <div class="sub-top">${orb(tone, 52)}<div class="grow"><div class="rep-kicker">Your plan</div><h2 class="rep-title">${esc(title)}</h2><div class="rep-now">${esc(line)}</div></div>${action ? `<div class="sub-act">${action}</div>` : ''}</div>
      <div class="sub-stats">${stats.map(([n, l]) => `<div><b>${esc(String(n))}</b><span>${esc(l)}</span></div>`).join('')}</div>
      <button type="button" class="link sub-how" id="billhowbtn">How you’re billed ›</button>
    </section>
    ${a?.kind === 'active' && bl?.status === 'past_due' ? '<div class="notice bad">Your last payment didn’t go through. Please update your payment method.</div>' : ''}
    <section class="glass panel"><h2>Invoices</h2>
      ${invRows.length ? `<ul class="olist sub-list">${invRows.join('')}</ul>` : `<p class="small muted" style="margin:4px 0 0">${managed ? 'Invoices from SportsVIA will appear here to download.' : 'No invoices yet.'}</p>`}
    </section>
    ${online ? `<section class="glass panel"><h2>Payment</h2><p class="small muted" style="margin:4px 0 12px">${bl.connected ? 'Payments are handled securely by Stripe.' : 'Choose a plan to set up payment.'}</p>
      ${bl.connected && isOwner ? '<button class="btn ghost" id="payportal">Manage payment</button>' : ''}${bl.mode === 'test' ? '<p class="small muted" style="margin:10px 0 0">Test mode: no real money is charged.</p>' : ''}</section>` : ''}
    ${info?.usage?.length ? `<section class="glass panel"><h2>Active members by month</h2>
      <p class="small muted" style="margin:4px 0 12px">The average number of active members each day of the month.</p>
      ${(() => { const max = Math.max(1, ...info.usage.map((u) => u.average)); return `<div class="sub-bars">${info.usage.map((u) => `<div class="sub-bar"><span class="sub-bv">${Math.round(u.average * 10) / 10}</span><i style="height:${Math.max(4, Math.round((u.average / max) * 100))}%"></i>
        <span class="sub-bl">${new Date(u.month + '-01T00:00:00Z').toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' })}</span></div>`).join('')}</div>`; })()}</section>` : ''}
    ${info ? `<details class="glass panel sub-details"><summary><div class="grow"><h2>Billing details</h2><div class="meta">${det?.name || det?.email ? esc([det.name, det.email].filter(Boolean).join(' · ')) : 'Who invoices go to. Not added yet.'}</div></div><span class="org-status-go">›</span></summary>
      <form id="billform" class="sub-form">
        <label>Name on invoices<input name="name" maxlength="120" value="${esc(det.name)}" placeholder="${esc(o.name)}"></label>
        <label>Billing email<input name="email" type="email" maxlength="200" value="${esc(det.email)}" placeholder="accounts@yourclub.com.au"></label>
        <label>ABN <span class="muted">(optional)</span><input name="abn" inputmode="numeric" maxlength="20" value="${esc(det.abn)}" placeholder="11 digits"></label>
        <label class="wide">Postal address <span class="muted">(optional)</span><input name="address" maxlength="300" value="${esc(det.address)}"></label>
        <div class="wide"><button class="btn">Save billing details</button></div>
      </form></details>` : ''}
    ${a && isOwner && ['trial', 'read_only'].includes(a.kind) && a.reason !== 'leaving' ? `<section class="glass panel sub-data"><div class="grow"><h2>Leaving SportsVIA</h2><p class="small muted" style="margin:4px 0 0">Download your data from Reports first.</p></div>
      <div class="rep-btns"><a class="btn ghost danger-text" href="${planUrl}">Leave SportsVIA</a></div></section>` : ''}`;
  document.getElementById('billhowbtn').onclick = () => billingExplainer({ info, managed, licensed: !!a?.licensed, cycle, planId });
  document.getElementById('billform')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget, btn = f.querySelector('button');
    btn.disabled = true;
    try { const r = await api(`/start/organisations/${encodeURIComponent(orgId)}/billing`, { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(f))) });
      const d = await r.json(); f.abn.value = d.details.abn; flash('Billing details saved'); }
    catch (err) { flash(err.message, 'bad'); }
    btn.disabled = false;
  });
  document.getElementById('payportal')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await api(`/start/organisations/${encodeURIComponent(orgId)}/portal`, { method: 'POST' }); location.href = (await r.json()).url; }
    catch (err) { e.currentTarget.disabled = false; flash(err.message || 'Couldn’t open payments', 'bad'); }
  });
}
// How billing works, as a pop-up
function billingExplainer({ info, managed, licensed, cycle, planId }) {
  const money = (n) => '$' + Number(n).toFixed(2).replace(/\.00$/, '');
  const pl = (info?.plans || []).find((x) => x.id === planId) || (info?.plans || [])[0];
  if (managed || licensed || !pl || pl.contact) {
    modal(`<div class="meta">Subscription</div><h2>How you’re billed</h2>
      <p>${managed ? 'Your plan is arranged directly with SportsVIA, and SportsVIA invoices you as agreed.' : 'Your plan is on a licence from SportsVIA for a set time, invoiced by SportsVIA.'} Invoices appear on this page to download.</p>
      <p class="small muted">An <b>active member</b> is someone linked to your organisation with a current role, including a role that starts later. Invitations, people who’ve left and people with no current role are free.</p>`);
    return;
  }
  const rate = cycle === 'annual' ? pl.annual : pl.monthly, minN = Math.ceil(pl.minimumMonthly / rate);
  modal(`<div class="meta">Subscription</div><h2>How you’re billed</h2>
    <ol class="bill-steps">
      <li><b>You pay for active members only.</b> Someone linked to your organisation with a current role, including a role that starts later. Invitations, people who’ve left and people with no current role are free. Admins only count if they also have a role.</li>
      <li><b>We count them every morning.</b> The number at the top of Members is today’s count.</li>
      <li><b>Your bill follows that count, day by day.</b> Someone who joins halfway through the month costs about half a month; someone who leaves stops costing from the next day. Part-month amounts are added to, or taken off, your ${cycle === 'annual' ? 'next yearly' : 'next monthly'} invoice.</li>
      <li><b>There’s a minimum.</b> With fewer than ${minN} active members you pay the ${esc(pl.name)} minimum of ${money(pl.minimumMonthly)} a month.</li>
    </ol>
    <div class="bill-eg"><div class="rep-kicker">Example on ${esc(pl.name)}, ${money(rate)} a member a month</div>
      <p>40 active members all month: <b>${money(40 * rate)}</b>.<br>10 more join on the 16th: about <b>${money(10 * rate / 2)}</b> extra on your next invoice.</p></div>
    <p class="small muted" style="margin:12px 0 0">All prices plus GST.</p>`);
}
// A person's compliance work here: the site inspections switch, checks due, documents to read
async function drawPersonWork(m) {
  const box = document.getElementById('pwork'); if (!box) return;
  let w;
  try { w = await (await api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/work`)).json(); } catch { box.innerHTML = '<p class="muted small" style="margin:0">Couldn’t load this.</p>'; return; }
  const first = (m.name || '').split(' ')[0] || 'They';
  const due = w.checks.filter((c) => !c.done), toRead = w.documents.filter((d) => d.mustRead && !d.readAt), read = w.documents.filter((d) => d.mustRead && d.readAt);
  box.innerHTML = `
    <div class="work-switch"><div class="grow"><b>Site inspections</b><div class="meta">${w.inspections ? `${esc(first)} gets the equipment inspections they’re responsible for.` : `Switched off: ${esc(first)} doesn’t get equipment checks.`}</div></div>
      ${canManage() ? `<input type="checkbox" class="switch" id="winsp" aria-label="Site inspections" ${w.inspections ? 'checked' : ''}>` : pill(w.inspections ? 'ok' : 'none', w.inspections ? 'On' : 'Off')}</div>
    ${w.inspections ? `<div class="label" style="margin-top:14px">Equipment inspections</div>
      <ul class="reqs">${w.checks.map((c) => `<li><span class="dot ${c.done ? (c.done.flags ? 'bad' : 'ok') : 'warn'}"></span><span class="grow">${esc(c.name)}</span><span class="meta">${c.done ? `${c.done.flags ? 'problem reported' : 'checked'} by ${esc(c.done.by === 'You' ? first : c.done.by)}` : esc(c.due)}</span></li>`).join('') || '<li class="muted small">None assigned to them.</li>'}</ul>` : ''}
    <div class="label" style="margin-top:14px">Policies and documents</div>
    <ul class="reqs">${[...toRead, ...read].map((d) => `<li><span class="dot ${d.readAt ? 'ok' : 'warn'}"></span><span class="grow">${esc(d.title)}</span><span class="meta">${d.readAt ? `read ${dmy(d.readAt)}` : 'not read yet'}</span></li>`).join('') || '<li class="muted small">Nothing they need to read.</li>'}</ul>
    ${due.length || toRead.length ? `<div class="work-sum">${[due.length ? `${due.length} check${due.length === 1 ? '' : 's'} due` : '', toRead.length ? `${toRead.length} document${toRead.length === 1 ? '' : 's'} to read` : ''].filter(Boolean).join(' · ')}</div>` : ''}`;
  const sw = document.getElementById('winsp');
  if (sw) sw.onchange = async () => {
    sw.disabled = true;
    try { await api(`/org/${encodeURIComponent(orgId)}/members/inspections`, { method: 'POST', body: JSON.stringify({ ids: [m.membershipId], enabled: sw.checked }) }); }
    catch (e) { sw.checked = !sw.checked; sw.disabled = false; return flash(e.message, 'bad'); }
    m.inspections = sw.checked; delete cache.members;
    flash(sw.checked ? 'Site inspections switched on' : 'Site inspections switched off', sw.checked ? 'ok' : 'none');
    drawPersonWork(m);
  };
}

// ------------------------------------------------------------ Compliance (phones): inspections, documents, reports
function drawComplianceHub() {
  const probs = cache.equipment?.problems.length || 0;
  const eqProbs = (cache.equipment?.problems || []).filter((x) => cache.equipment.equipment.find((e) => e.id === x.equipmentId)?.kind !== 'checklist').length, clProbs = probs - eqProbs;
  const items = [['forms', 'flag', 'Forms', 'Incident, child safety and maintenance reports'], ['inspections', 'clip', 'Inspections', eqProbs ? `${eqProbs} problem${eqProbs === 1 ? '' : 's'} to fix` : 'Equipment inspections and what staff found'],
    ['checklists', 'ok', 'Checklists', clProbs ? `${clProbs} task${clProbs === 1 ? '' : 's'} not done` : 'Opening, closing and other flows of tasks'],
    ['documents', 'doc', 'Policies and documents', 'Shared with your staff, and who’s read them'], ['reports', 'pack', 'Reports & data', 'Compliance report, evidence packs and spreadsheets']];
  document.querySelector('main').innerHTML = `<div class="page-head"><h1>Compliance</h1></div>
    <section class="glass panel"><ul class="olist manage-list">${items.map(([id, ic, t, sub0]) => [id, ic, t, needOf(id) ? (needOf(id).available ? `Part of the ${needOf(id).planName} plan` : `Coming soon with ${needOf(id).planName}`) : sub0]).map(([id, ic, t, sub]) => `<li><a class="orow" href="#/${id}"><span class="rep-ic sm">${svg(ic, 16, 2.2)}</span>
      <div class="grow"><div class="title">${t}${lockTag(id)}</div><div class="meta ${(id === 'inspections' && eqProbs) || (id === 'checklists' && clProbs) ? 'bad-text' : ''}">${sub}</div></div><span class="org-status-go">›</span></a></li>`).join('')}</ul></section>`;
}

// ------------------------------------------------------------ A part of the portal not in the organisation's plan
function drawLocked(f) {
  const [plan0, name, what] = FEATURE_INFO[f] || ['a higher', 'This', ''];
  const need = currentOrg()?.featureNeeds?.[f] || { planName: plan0, available: true };
  const are = name.includes(',') || name.endsWith('s') ? 'are' : 'is';
  const o = currentOrg() || {}, owner = o.role === 'owner' || o.support;
  const selfServe = o.account && !['unmanaged'].includes(o.account.kind);
  const upgrade = !need.available ? `<span class="soon-pill">Coming soon</span>`
    : owner && selfServe ? `<a class="btn" href="/start/#/plan?org=${encodeURIComponent(orgId)}">${svg('up', 16, 2.4)} Upgrade to ${esc(need.planName)}</a>`
    : isOrgAdmin() ? `<a class="btn" href="#/billing">${svg('up', 16, 2.4)} Upgrade to ${esc(need.planName)}</a>` : '';
  const how = !need.available ? `It’s coming soon with the ${esc(need.planName)} plan.`
    : owner ? `Upgrade to turn it on. Everything you already have stays as it is.`
    : isOrgAdmin() ? 'Your organisation’s owner can upgrade the plan.' : 'Ask an organisation admin if you need it.';
  document.querySelector('main').innerHTML = `<section class="glass panel locked-pg">
    <span class="locked-ic">${svg('lock', 22, 2.2)}</span>
    <h1>${esc(name)}</h1><p class="muted">${esc(what)}</p>
    <p><b>${esc(name)} ${are} part of the ${esc(need.planName)} plan.</b> ${how}</p>
    ${upgrade}</section>`;
}

// ------------------------------------------------------------ Policies and documents
const DOC_CATS = [['policy', 'Policy'], ['procedure', 'Procedure'], ['form', 'Form'], ['guide', 'Guide'], ['position', 'Position description'], ['other', 'Other']];
const fileSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const docIcon = (x) => x.iconColor || x.iconEmoji ? `<span class="doc-ico c-${esc(x.iconColor || 'grey')}${x.iconEmoji ? '' : ' txt'}" aria-hidden="true">${x.iconEmoji ? esc(x.iconEmoji) : esc(String(x.type).toUpperCase())}</span>` : typeBadge(x.type);
const typeBadge = (t) => `<span class="doc-type t-${esc(t)}">${esc(String(t).toUpperCase())}</span>`;
// How much of the plan's document storage is used
const gbWord = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`);
function storageBar(st) {
  if (!st?.limit) return '';
  const pct = Math.min(100, (st.used / st.limit) * 100), tone = pct >= 95 ? 'bad' : pct >= 80 ? 'warn' : 'ok';
  return `<div class="glass panel store-bar t-${tone}"><div class="store-top"><b>Storage</b><span>${gbWord(st.used)} of ${gbWord(st.limit)} used</span></div>
    <div class="read-bar"><span style="width:${Math.max(pct, st.used ? 1 : 0).toFixed(1)}%"></span></div>
    ${tone !== 'ok' ? `<div class="meta">${pct >= 100 ? 'Full.' : 'Nearly full.'} Remove documents you no longer need${st.plan === 'plus' ? ', or move to Pro for 25 GB' : st.plan === 'pro' ? ', or talk to us about Enterprise (100 GB)' : ''}.</div>` : ''}</div>`;
}
function drawDocuments() {
  const d = cache.documents, main = document.querySelector('main');
  const docs = d.documents;
  const needRead = docs.filter((x) => x.mustRead);
  const outstanding = needRead.reduce((n, x) => n + (x.audience - x.confirmed), 0);
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const reviewDue = docs.filter((x) => x.reviewDate && x.reviewDate <= today);
  const row = (x) => `<li><button type="button" class="orow doc-row" data-doc="${esc(x.id)}">${docIcon(x)}
    <div class="grow"><div class="title">${esc(x.title)}</div><div class="meta">${esc([x.place || 'Whole organisation', x.positions.length ? `${x.positions.length} role${x.positions.length === 1 ? '' : 's'}` : 'Everyone', `updated ${ago(x.updatedAt)}`].join(' · '))}</div>
      ${x.mustRead ? `<div class="read-bar"><span style="width:${x.audience ? Math.round((x.confirmed / x.audience) * 100) : 0}%"></span></div><div class="meta">${x.confirmed} of ${x.audience} confirmed they’ve read it</div>` : ''}</div>
    ${x.reviewDate && x.reviewDate <= today ? '<span class="soon-pill warn">Review due</span>' : ''}<span class="org-status-go">›</span></button></li>`;
  main.innerHTML = `
    <div class="page-head insp-head"><div><h1>Policies and documents</h1><div class="muted small">Shared with your staff in their SportsVIA Passport.</div></div>
      <div class="head-btns">${docs.length ? `<button class="btn ghost" id="docaudit">${svg('clip', 16, 2.2)} Audit</button>` : ''}${canManage() ? `<button class="btn" id="adddoc">${svg('plus', 16, 2.6)} Upload a document</button>` : ''}</div></div>
    ${storageBar(d.storage)}
    ${docs.length ? `<div class="tiles insp-tiles">${[[docs.length, docs.length === 1 ? 'Document' : 'Documents', 'none'], [needRead.length, 'Must be read', 'none'],
      [outstanding, outstanding === 1 ? 'Person still to confirm' : 'Confirmations outstanding', outstanding ? 'warn' : 'ok'], [reviewDue.length, 'Due for review', reviewDue.length ? 'warn' : 'none']]
      .map(([n, l, t]) => `<div class="glass tile t-${t}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>
      ${DOC_CATS.filter(([c]) => docs.some((x) => x.category === c)).map(([c, l]) => `<h2 class="sect">${l === 'Policy' ? 'Policies' : l + 's'}</h2><section class="glass panel"><ul class="olist">${docs.filter((x) => x.category === c).map(row).join('')}</ul></section>`).join('')}`
      : `<section class="glass panel insp-empty">${emptyArt('doc')}<h2>Share your first policy</h2>
        <p class="muted">Upload policies, procedures, forms and guides as PDFs. Staff read them inside SportsVIA, with their name on every page and no download button. (Nothing can stop a screenshot, so only share what you’d be comfortable with your staff having.) Choose who sees each one, and ask staff to confirm they’ve read it. They find them in their SportsVIA Passport.</p>
        ${canManage() ? `<button class="btn" id="adddoc2">${svg('plus', 16, 2.6)} Upload a document</button>` : ''}</section>`}`;
  for (const id of ['adddoc', 'adddoc2']) { const b = document.getElementById(id); if (b) b.onclick = () => documentForm(); }
  document.getElementById('docaudit')?.addEventListener('click', () => documentAudit(docs));
  for (const b of main.querySelectorAll('[data-doc]')) b.onclick = () => documentSheet(b.dataset.doc);
}
async function documentSheet(id) {
  const x = cache.documents.documents.find((d) => d.id === id); if (!x) return;
  const roles = x.positions.map((pid) => cache.documents.positions.find((p) => p.id === pid)?.name).filter(Boolean);
  const dr = modal(`<div class="meta">${esc(x.categoryWord)}${x.version > 1 ? ` · version ${x.version}` : ''}</div><h2>${esc(x.title)}</h2>
    ${x.description ? `<p style="margin:0 0 12px">${esc(x.description)}</p>` : ''}
    <div class="doc-file">${typeBadge(x.type)}<div class="grow"><b>${esc(x.filename)}</b><div class="meta">${fileSize(x.size)} · updated ${ago(x.updatedAt)}</div></div>
      <a class="btn ghost sm" href="${esc(x.fileUrl)}" target="_blank" rel="noopener">Open</a></div>
    <div class="label" style="margin-top:14px">Shared with</div><p class="small" style="margin:4px 0 12px">${esc(roles.length ? roles.join(', ') : 'Everyone with a role')}${x.place ? ` at ${esc(x.place)}` : ''} · ${x.audience} ${x.audience === 1 ? 'person' : 'people'}</p>
    ${x.reviewDate ? `<div class="label">Review by</div><p class="small" style="margin:4px 0 12px">${esc(dmy(x.reviewDate))}</p>` : ''}
    ${canManage() ? `<div class="row-btns" style="justify-content:flex-start"><button class="btn ghost" id="docedit">Edit or upload a new version</button><button class="btn ghost danger-text" id="docdel">Remove</button></div>` : ''}
    ${x.mustRead ? `<div class="label" style="margin-top:16px">Who’s confirmed they’ve read it</div><ul class="olist" id="docreads"><li class="muted small">Loading…</li></ul>` : '<p class="small muted" style="margin-top:14px">Staff aren’t asked to confirm they’ve read this one.</p>'}`, { wide: true });
  dr.querySelector('#docedit')?.addEventListener('click', () => documentForm(x));
  dr.querySelector('#docdel')?.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove ${x.title}?`, 'Staff will no longer see it. Who read it is kept in your records.', 'Remove', true))) return;
    await api(`/org/${encodeURIComponent(orgId)}/documents/${x.id}/archive`, { method: 'POST', body: '{}' });
    flash('Removed'); fresh(); render();
  });
  const box = dr.querySelector('#docreads');
  if (box) try {
    const rows = await (await api(`/org/${encodeURIComponent(orgId)}/documents/${x.id}/reads`)).json();
    box.innerHTML = rows.map((r) => `<li class="orow">${orb(r.readAt ? 'ok' : 'none', 24)}<div class="grow"><div class="title">${esc(r.name)}</div><div class="meta">${r.readAt ? `Confirmed ${ago(r.readAt)}` : 'Not yet'}</div></div></li>`).join('') || '<li class="muted small">Nobody is in this audience yet.</li>';
  } catch {}
}
const ICON_COLORS = ['blue', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'purple', 'teal', 'grey'];
const DOC_EMOJIS = ['🧑', '👶', '🛟', '🏊', '🩹', '🔥', '⚠️', '🧹', '📋', '🔒', '💰', '📞'];
function documentForm(x = null) {
  const d = cache.documents;
  let file = null;
  const dr = modal(`<div class="meta">${x ? 'Edit document' : 'New document'}</div><h2>${x ? esc(x.title) : 'Upload a document'}</h2>
    <form id="docf" class="eq-form">
      <label class="doc-drop" id="drop"><input type="file" id="docfile" accept=".pdf,.png,.jpg,.jpeg,.txt" hidden>
        <span class="rep-ic">${svg('doc', 22, 2)}</span><span class="grow" id="dropname">${x ? `<b>${esc(x.filename)}</b><small>Choose a file to upload a new version. Everyone who must read it will be asked again.</small>` : '<b>Choose a file</b><small>PDF, image or text file, up to 10 MB. For a Word, Excel or PowerPoint file, save it as a PDF first. Staff read it inside SportsVIA and can’t download it.</small>'}</span></label>
      <label class="field">Title<input name="title" required maxlength="120" value="${esc(x?.title || '')}" placeholder="e.g. Child Safe Policy"></label>
      <div class="field"><span>Type</span><div class="seg-theme wrap" role="group">${DOC_CATS.map(([v, l]) => `<button type="button" data-c="${v}" class="${(x?.category || 'policy') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="field"><span>Icon <span class="muted">(optional)</span></span><div class="small muted" style="margin:-2px 0 8px">Pick a colour and an emoji so staff can tell documents apart.</div>
        <div class="icon-pick"><span class="doc-ico big c-${esc(x?.iconColor || 'grey')}${x?.iconEmoji ? '' : ' txt'}" id="icoprev">${esc(x?.iconEmoji || '') || 'PDF'}</span>
          <div class="grow"><div class="swatches" role="radiogroup" aria-label="Colour">${['', ...ICON_COLORS].map((c) => `<button type="button" class="swatch ${c ? 'c-' + c : 'none'} ${(x?.iconColor || '') === c ? 'on' : ''}" data-col="${c}" aria-label="${c || 'No colour'}"></button>`).join('')}</div>
            <div class="emojis">${DOC_EMOJIS.map((e) => `<button type="button" data-em="${e}" class="${x?.iconEmoji === e ? 'on' : ''}">${e}</button>`).join('')}<input name="iconEmoji" maxlength="16" placeholder="Other" aria-label="Your own emoji" value="${esc(x?.iconEmoji && !DOC_EMOJIS.includes(x.iconEmoji) ? x.iconEmoji : '')}"></div></div></div></div>
      <label class="field">Short description (optional)<textarea name="description" rows="2" maxlength="600" placeholder="What it covers, in a sentence">${esc(x?.description || '')}</textarea></label>
      ${cache.units?.units.length || !orgLevel() ? `<label class="field">Place<select name="unitId">${placeOptions(x ? x.unitId : currentOrg().unitId)}</select></label>` : ''}
      <div class="field"><span>Who sees it</span><div class="small muted" style="margin:-2px 0 6px">Choose roles, or leave empty for everyone with a role at this place.</div>
        ${d.positions.length ? `<div class="chips">${d.positions.map((p) => `<label class="chip"><input type="checkbox" name="pos" value="${esc(p.id)}" ${x?.positions.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>` : ''}</div>
      <div class="opt-group">
        <label class="opt-row"><div class="grow"><div class="title">Ask staff to confirm they’ve read it</div>
          <div class="meta">They tick “I’ve read and understood this” in their passport, and you see who hasn’t.</div></div>
          <input type="checkbox" class="switch" name="mustRead" ${x ? (x.mustRead ? 'checked' : '') : 'checked'}></label>
        <div class="opt-row col"><div><div class="title">Review date</div><div class="meta">We’ll remind you when it’s time to check it’s still up to date.</div></div>
          <div class="seg-theme wrap rv-pick" role="group" aria-label="Review date">${[['', 'None'], ['1', 'In 1 year'], ['2', 'In 2 years'], ['pick', 'Pick a date']].map(([v, l]) => `<button type="button" data-rv="${v}" class="${(x?.reviewDate ? 'pick' : '') === v ? 'on' : ''}">${l}</button>`).join('')}</div>
          <input type="date" name="reviewDate" value="${esc(x?.reviewDate || '')}" ${x?.reviewDate ? '' : 'hidden'} aria-label="Review date">
          <div class="small muted rv-word">${x?.reviewDate ? `Review by ${dmy(x.reviewDate)}` : ''}</div></div>
      </div>
      <div class="doc-note">${svg('lock', 16, 2.2)}<p><b>How SportsVIA protects shared documents.</b> Staff read them in SportsVIA’s own viewer. There’s no download button, the file’s address can’t be opened on its own, and every page shows the viewer’s name and the date. We can’t stop someone taking a screenshot or a photo of their screen, so only share what you’d be comfortable with your staff having.</p></div>
      <button class="btn block" type="submit" style="margin-top:6px">${x ? 'Save' : 'Upload and share'}</button>
    </form>`, { wide: true });
  let cat = x?.category || 'policy';
  // Review date: quick picks, or a date of their own
  const rvIn = dr.querySelector('[name=reviewDate]'), rvWord = dr.querySelector('.rv-word');
  const showRv = () => { rvWord.textContent = rvIn.value ? `Review by ${dmy(rvIn.value)}` : ''; };
  rvIn.onchange = showRv;
  for (const b of dr.querySelectorAll('[data-rv]')) b.onclick = () => {
    for (const y of dr.querySelectorAll('[data-rv]')) y.classList.toggle('on', y === b);
    const v = b.dataset.rv;
    rvIn.hidden = v !== 'pick';
    if (v === '') rvIn.value = '';
    else if (v !== 'pick') { const d2 = new Date(Date.now() + 36e6); d2.setUTCFullYear(d2.getUTCFullYear() + Number(v)); rvIn.value = d2.toISOString().slice(0, 10); }
    else if (!rvIn.value) rvIn.showPicker?.();
    showRv();
  };
  // Icon: colour swatches, quick emojis, or type your own
  const icon = { color: x?.iconColor || '', emoji: x?.iconEmoji || '' };
  const prev = dr.querySelector('#icoprev'), other = dr.querySelector('[name=iconEmoji]');
  const drawIcon = () => { prev.className = `doc-ico big c-${icon.color || 'grey'}${icon.emoji ? '' : ' txt'}`; prev.textContent = icon.emoji || (x ? String(x.type).toUpperCase() : 'PDF');
    dr.querySelectorAll('[data-col]').forEach((y) => y.classList.toggle('on', y.dataset.col === icon.color));
    dr.querySelectorAll('[data-em]').forEach((y) => y.classList.toggle('on', y.dataset.em === icon.emoji)); };
  dr.querySelectorAll('[data-col]').forEach((y) => y.onclick = () => { icon.color = y.dataset.col; drawIcon(); });
  dr.querySelectorAll('[data-em]').forEach((y) => y.onclick = () => { icon.emoji = icon.emoji === y.dataset.em ? '' : y.dataset.em; other.value = ''; drawIcon(); });
  other.oninput = () => { icon.emoji = other.value.trim(); drawIcon(); };
  for (const b of dr.querySelectorAll('[data-c]')) b.onclick = () => { cat = b.dataset.c; for (const y of dr.querySelectorAll('[data-c]')) y.classList.toggle('on', y === b); };
  dr.querySelector('#docfile').onchange = (ev) => {
    file = ev.target.files[0] || null;
    if (!file) return;
    dr.querySelector('#dropname').innerHTML = `<b>${esc(file.name)}</b><small>${fileSize(file.size)}${x ? ' · a new version' : ''}</small>`;
    const t = dr.querySelector('[name=title]'); if (!t.value) t.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  };
  dr.querySelector('#docf').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target, btn = f.querySelector('[type=submit]');
    if (!x && !file) return flash('Choose a file to upload', 'bad');
    const fd = new FormData();
    fd.set('title', f.title.value); fd.set('category', cat); fd.set('description', f.description.value); fd.set('iconColor', icon.color); fd.set('iconEmoji', icon.emoji);
    fd.set('unitId', f.unitId ? f.unitId.value : currentOrg().unitId || ''); fd.set('mustRead', f.mustRead.checked ? '1' : '0'); fd.set('reviewDate', f.reviewDate.value);
    fd.set('positions', JSON.stringify([...f.querySelectorAll('[name=pos]:checked')].map((y) => y.value)));
    if (file) fd.set('file', file);
    btn.disabled = true; btn.textContent = 'Uploading…';
    const r = await fetch(`/api/org/${encodeURIComponent(orgId)}/documents${x ? '/' + x.id : ''}`, { method: 'POST', body: fd, credentials: 'same-origin' });
    if (!r.ok) { btn.disabled = false; btn.textContent = x ? 'Save' : 'Upload and share'; return flash((await r.json().catch(() => ({}))).error || 'Couldn’t upload', 'bad'); }
    flash(x ? (file ? 'New version shared' : 'Saved') : 'Shared with your staff'); fresh(); render();
  };
}

// ------------------------------------------------------------ Site inspections
const EQ_STATUS = { out: ['bad', 'Out of service'], problem: ['bad', 'Problem found'], overdue: ['bad', 'Overdue'], missed: ['warn', 'Missed last time'], due: ['none', 'Due'], off: ['none', 'No check today'], done: ['ok', 'Checked'] };
const FREQ = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const Q_KINDS = [['task', 'Task to tick off'], ['yesno', 'Yes / No'], ['number', 'Reading'], ['choice', 'Choice'], ['photo', 'Photo'], ['date', 'Expiry date'], ['text', 'Written answer']];
const yn = (text, good = 'yes') => ({ kind: 'yesno', text, good });
// Ready-made checklists. Adjust them to your equipment, the manufacturer's instructions and local guidelines.
const tk = (text) => ({ kind: 'task', text });
// Ready-made checklists of tasks (opening, closing …). Adjust them to your venue.
const CHECKLIST_TEMPLATES = [
  { id: 'open', name: 'Opening checklist', frequency: 'daily', dueTime: '06:00', questions: [tk('Turn off the alarm and unlock the doors'), tk('Lights, air conditioning and music on'), tk('Walk through the facility: anything damaged or unsafe?'),
    tk('Check the first aid kit and defibrillator are in place'), tk('Set up reception: till, EFTPOS and phones on'), tk('Bathrooms clean and stocked'), { kind: 'text', text: 'Anything to hand over to the next shift?' }] },
  { id: 'close', name: 'Closing checklist', frequency: 'daily', dueTime: '21:00', questions: [tk('Check every area is clear of people, including change rooms'), tk('Equipment packed away and stored safely'), tk('Bins emptied'),
    tk('Till counted and takings secured'), tk('Lights, air conditioning and music off'), tk('Doors and windows locked'), tk('Alarm set'), { kind: 'text', text: 'Anything the opening shift needs to know?' }] },
  { id: 'poolopen', name: 'Pool opening', frequency: 'daily', dueTime: '05:30', questions: [tk('Walk the pool deck: clear of hazards and slip risks'), tk('Rescue equipment in place (tubes, spinal board, first aid)'),
    { kind: 'number', text: 'Free chlorine', unit: 'mg/L', min: 1, max: 3 }, { kind: 'number', text: 'pH', unit: '', min: 7.2, max: 7.8 }, yn('Is the water clear enough to see the bottom at the deep end?'),
    tk('Lane ropes and signage set up for the first session'), tk('Lifeguard roster checked and first shift on deck')] },
  { id: 'handover', name: 'Shift handover', frequency: 'daily', questions: [tk('Incidents or first aid this shift logged'), tk('Equipment problems reported'), tk('Next shift briefed'), { kind: 'text', text: 'Notes for the next shift' }] },
];
const TEMPLATES = [
  { id: 'aed', name: 'Defibrillator (AED)', frequency: 'daily', questions: [yn('Is the status indicator showing ready (green / OK)?'), yn('Is the AED in its cabinet or bag, easy to reach and signposted?'),
    { kind: 'date', text: 'Electrode pads expiry date', warnDays: 30 }, { kind: 'date', text: 'Battery expiry date', warnDays: 30 }, yn('Are spare pads (adult and child) with it?'), yn('Is the rescue kit there (razor, scissors, gloves, face shield)?')] },
  { id: 'firstaid', name: 'First aid kit', frequency: 'weekly', questions: [yn('Is the kit in its place and clearly signposted?'), yn('Is the seal intact, or has it been restocked since last used?'),
    yn('Is anything missing or running low?', 'no'), { kind: 'date', text: 'Earliest expiry date of items in the kit', warnDays: 30 }, yn('Are gloves and CPR face shields there?')] },
  { id: 'pool', name: 'Pool water test', frequency: 'daily', questions: [{ kind: 'number', text: 'Free chlorine', unit: 'mg/L', min: 1, max: 3 }, { kind: 'number', text: 'pH', unit: '', min: 7.2, max: 7.8 },
    { kind: 'number', text: 'Combined chlorine', unit: 'mg/L', min: null, max: 1 }, { kind: 'number', text: 'Water temperature', unit: '°C', min: null, max: null },
    { kind: 'choice', text: 'Water clarity', options: ['Clear, bottom visible', 'Slightly cloudy', 'Can’t see the bottom'], bad: ['Can’t see the bottom'] }, { kind: 'photo', text: 'Photo of the test result' }] },
  { id: 'spinal', name: 'Spinal board', frequency: 'monthly', questions: [yn('Is the board free of cracks and damage?'), yn('Are all straps and buckles there and working?'), yn('Is the head immobiliser there and working?'), yn('Is it clean and stored ready to use?')] },
  { id: 'oxygen', name: 'Oxygen resuscitation kit', frequency: 'daily', questions: [{ kind: 'choice', text: 'Cylinder level', options: ['Full', 'More than half', 'Less than half', 'Empty'], bad: ['Less than half', 'Empty'] },
    yn('Are the masks (adult and child) and tubing there and sealed?'), yn('Is the bag-valve-mask there and working?'), yn('Is the suction unit charged and working?'), { kind: 'date', text: 'Cylinder service / test due date', warnDays: 30 }] },
  { id: 'rescue', name: 'Rescue equipment', frequency: 'daily', questions: [yn('Are the rescue tubes in place and undamaged?'), yn('Are the reaching poles and throw ropes in place?'), yn('Is the lifebuoy in place?'), yn('Is anything damaged or missing?', 'no')] },
  { id: 'fire', name: 'Fire extinguisher', frequency: 'monthly', questions: [yn('Is it in its place, visible and unobstructed?'), yn('Is the gauge in the green (if it has one)?'), yn('Is the pin and tamper seal intact?'), yn('Any damage, rust or leaks?', 'no'), { kind: 'date', text: 'Next service date on the tag', warnDays: 14 }] },
  { id: 'chem', name: 'Chemical store', frequency: 'weekly', questions: [yn('Is the store locked?'), yn('Are containers labelled, closed and stored apart as required?'), yn('Any leaks or spills?', 'no'), yn('Is the spill kit and safety equipment (goggles, gloves) there?'), yn('Are the safety data sheets there and current?')] },
];
const ago = (iso) => {
  const t = Date.parse(iso.replace(' ', 'T') + (iso.includes('Z') ? '' : 'Z')), mins = Math.round((Date.now() - t) / 60000);
  if (mins < 2) return 'just now'; if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60); if (h < 24) return `${h} hr ago`;
  return new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Brisbane' });
};
const timeWord = (hhmm) => { const h = Number(hhmm.slice(0, 2)), mm = hhmm.slice(3, 5); return `${h % 12 || 12}${mm === '00' ? '' : ':' + mm}${h < 12 ? 'am' : 'pm'}`; };
const rangeWord = (q) => (q.min != null && q.max != null ? `${q.min}–${q.max}` : q.min != null ? `at least ${q.min}` : q.max != null ? `no more than ${q.max}` : '') + (q.unit && (q.min != null || q.max != null) ? ` ${q.unit}` : '');
const qSummary = (q) => ({ yesno: `right answer: ${q.good === 'no' ? 'No' : 'Yes'}`, number: rangeWord(q) ? `safe range: ${rangeWord(q)}` : `reading${q.unit ? ' in ' + q.unit : ''}`,
  choice: `${(q.options || []).join(' / ')}${q.bad?.length ? ` · flags: ${q.bad.join(', ')}` : ''}`, photo: 'photo required', date: `flags if expired or within ${q.warnDays ?? 30} days`, text: 'written answer' }[q.kind] || '');
// A photo as a JPEG no bigger than max px on its long side
function jpegFrom(file, max = 1400) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t read that photo'))), 'image/jpeg', 0.84);
    };
    img.onerror = () => reject(new Error('Couldn’t read that photo'));
    img.src = url;
  });
}
// Equipment grouped by site (the place in the structure), then by location within it
function groupedCards(list, card) {
  const sites = new Map();
  for (const e of list) { const site = e.place || 'Whole organisation'; if (!sites.has(site)) sites.set(site, new Map()); const locs = sites.get(site), loc = e.location || ''; if (!locs.has(loc)) locs.set(loc, []); locs.get(loc).push(e); }
  if (sites.size === 1 && [...sites.values()][0].size === 1) return `<div class="eq-grid">${list.map(card).join('')}</div>`;
  const siteNames = [...sites.keys()].sort((a, b) => (a === 'Whole organisation') - (b === 'Whole organisation') || a.localeCompare(b));
  return siteNames.map((site) => { const locs = sites.get(site), names = [...locs.keys()].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b)), count = [...locs.values()].reduce((n, l) => n + l.length, 0);
    return `<section class="eq-site"><h2 class="sect eq-site-h">${svg('tree', 16, 2.2)} ${esc(site)} <span class="eq-count">${count}</span></h2>
      ${names.map((loc) => `${names.length > 1 || loc ? `<h3 class="eq-loc-h">${esc(loc || 'Other')}</h3>` : ''}<div class="eq-grid">${locs.get(loc).map(card).join('')}</div>`).join('')}</section>`; }).join('');
}
function drawInspections(mode = 'inspections') {
  // Two pages share this: Inspections (equipment checks) and Checklists (flows of tasks)
  const cl = mode === 'checklists';
  const d = cache.equipment, main = document.querySelector('main');
  const eqs = d.equipment.filter((e) => (e.kind === 'checklist') === cl), ids = new Set(eqs.map((e) => e.id));
  const problems = d.problems.filter((x) => ids.has(x.equipmentId)), recent = d.recent.filter((x) => ids.has(x.equipmentId));
  const done = eqs.filter((e) => e.checked).length;
  const n = (s) => eqs.filter((e) => e.status === s).length;
  const counts = { overdue: n('overdue'), missed: n('missed'), due: n('due') };
  const card = (e) => { const [t, w] = EQ_STATUS[e.status];
    return `<button type="button" class="glass eq-card t-${t} ${e.status === 'out' ? 'is-out' : ''}" data-eq="${esc(e.id)}">
      <span class="eq-photo">${e.photoUrl ? `<img src="${esc(e.photoUrl)}" alt="" loading="lazy">` : svg(cl ? 'ok' : 'clip', 28, 1.8)}${e.status === 'out' ? '<span class="eq-out-tag">Out of service</span>' : ''}</span>
      <span class="eq-body"><span class="eq-top"><b>${esc(e.name)}</b>${orb(t, 22)}</span>
        <small>${esc([e.place, e.location].filter(Boolean).join(' · ') || 'Whole organisation')}</small>
        <span class="eq-meta"><span class="eq-freq">${e.frequencyWord}${e.dueTime ? ` · by ${timeWord(e.dueTime)}` : ''}</span><span class="eq-st">${w}</span></span>
        <small class="eq-last">${e.last ? `${cl ? 'Last done' : 'Last checked'} ${ago(e.last.at)} by ${esc(e.last.by)}` : cl ? 'Not done yet' : 'Not checked yet'}</small></span></button>`; };
  const order = { out: 0, problem: 1, overdue: 2, missed: 3, due: 4, done: 5, off: 6 };
  const sorted = [...eqs].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  const addBtn = canManage() ? (cl ? `<button class="btn" id="addcl">${svg('plus', 16, 2.6)} Checklist</button>` : `<button class="btn" id="addeq">${svg('plus', 16, 2.6)} Equipment</button>`) : '';
  main.innerHTML = `
    <div class="page-head insp-head"><div><h1>${cl ? 'Checklists' : 'Inspections'}</h1><div class="muted small">${cl ? 'Flows of tasks your staff work through, like opening and closing, and anything they couldn’t do.' : 'Equipment inspections your staff do, grouped by site and location, and what they found.'}</div></div>
      <div class="head-btns">${eqs.length ? `<button class="btn ghost" id="logpdf">${svg('down', 16, 2.6)} ${cl ? 'Checklist log' : 'Inspection log'}</button><button class="btn ghost" id="qrall">${svg('qr', 16, 2.2)} Print stickers</button>` : ''}${addBtn}</div></div>
    ${eqs.length ? `<div class="tiles insp-tiles">
      ${[[done + ' of ' + eqs.length, cl ? 'Done this period' : 'Checked this period', 'ok'],
        cl ? [problems.length, 'Tasks not done', problems.length ? 'bad' : 'none'] : [eqs.filter((e) => e.status === 'out' || e.status === 'problem' || e.openFlagId).length, 'With a problem or out of service', eqs.some((e) => e.status === 'out' || e.openFlagId) ? 'bad' : 'none'],
        [counts.overdue + counts.missed, 'Overdue or missed', counts.overdue + counts.missed ? 'warn' : 'none'], [counts.due, 'Still due', 'none']].map(([v, l, t]) => `<div class="glass tile t-${t}"><div class="n">${v}</div><div class="l">${l}</div></div>`).join('')}</div>` : ''}
    ${problems.length ? `<section class="glass panel insp-problems"><div class="todo-head"><h2>${cl ? 'Couldn’t be done' : 'Problems to fix'}</h2></div><ul class="olist">${problems.map((x) => `<li><button type="button" class="orow" data-insp="${esc(x.id)}">${orb('bad', 30)}
      <div class="grow"><div class="title">${esc(x.equipmentName)}${eqs.find((e) => e.id === x.equipmentId)?.status === 'out' ? ' <span class="eq-out-pill">Out of service</span>' : ''}</div><div class="meta">${esc(x.by)} · ${ago(x.at)}${x.note ? ` · “${esc(x.note)}”` : ''}</div></div><span class="org-status-go">›</span></button></li>`).join('')}</ul></section>` : ''}
    ${sorted.length ? groupedCards(sorted, card)
      : cl ? `<section class="glass panel insp-empty">${emptyArt('ok')}<h2>Add your first checklist</h2>
        <p class="muted">Push a flow of tasks to staff, like an opening or closing checklist, on the days you choose. Start from a ready-made one and adjust it to your venue. Staff tick each task as done, or say why they couldn’t, and you’re told straight away.</p>
        ${canManage() ? `<div class="row-btns" style="justify-content:center"><button class="btn" id="addcl2">${svg('plus', 16, 2.6)} Add a checklist</button></div>` : ''}</section>`
      : `<section class="glass panel insp-empty">${emptyArt('clip')}<h2>Set up your first piece of equipment</h2>
        <p class="muted">Start from a ready-made check (defibrillator, first aid kit, pool water test and more), add a photo and choose how often it’s checked. The staff responsible see it in their SportsVIA Passport, can scan its QR code to start, and anything wrong is flagged to you straight away.</p>
        ${canManage() ? `<div class="row-btns" style="justify-content:center"><button class="btn" id="addeq2">${svg('plus', 16, 2.6)} Add equipment</button></div>` : ''}</section>`}
    ${recent.length ? `<h2 class="sect">${cl ? 'Recently completed' : 'Recent inspections'}</h2><section class="glass panel"><ul class="olist">${recent.slice(0, 15).map((x) => `<li><button type="button" class="orow" data-insp="${esc(x.id)}">
      ${orb(x.flags ? (x.resolved ? 'info' : 'bad') : 'ok', 26)}<div class="grow"><div class="title">${esc(x.equipmentName)}</div><div class="meta">${esc(x.by)} · ${ago(x.at)}${x.flags ? ` · ${x.flags} ${cl ? 'not done' : `problem${x.flags === 1 ? '' : 's'}`}${x.resolved ? ', sorted' : ''}` : ''}${x.scanned ? ' · scanned' : ''}</div></div><span class="org-status-go">›</span></button></li>`).join('')}</ul></section>` : ''}`;
  for (const id of ['addeq', 'addeq2']) { const b = document.getElementById(id); if (b) b.onclick = () => equipmentForm(); }
  for (const id of ['addcl', 'addcl2']) { const b = document.getElementById(id); if (b) b.onclick = () => equipmentForm(null, 'checklist'); }
  document.getElementById('logpdf')?.addEventListener('click', () => logForm());
  document.getElementById('qrall')?.addEventListener('click', () => printQr(eqs));
  for (const b of main.querySelectorAll('[data-eq]')) b.onclick = () => equipmentSheet(b.dataset.eq);
  for (const b of main.querySelectorAll('[data-insp]')) b.onclick = () => inspectionSheet(b.dataset.insp);
  const i = new URLSearchParams(location.hash.split('?')[1] || '').get('i');
  if (i) inspectionSheet(i);
}
// The inspection log PDF for a period
function logForm(equipmentId = null) {
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const back = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  const mStart = today.slice(0, 8) + '01';
  const lastM = new Date(Date.parse(mStart) - 864e5).toISOString().slice(0, 10);
  const presets = [['Last 7 days', back(6), today], ['Last 30 days', back(29), today], ['This month', mStart, today], ['Last month', lastM.slice(0, 8) + '01', lastM], ['Last 12 months', back(364), today]];
  const eq = equipmentId && cache.equipment.equipment.find((e) => e.id === equipmentId);
  const dr = modal(`<div class="meta">PDF</div><h2>Inspection log${eq ? `: ${esc(eq.name)}` : ''}</h2>
    <p class="small muted" style="margin:0 0 12px">Every inspection and missed check in the period, with who did it, what they found and how it was fixed. Ready for councils, insurers and pool safety audits.</p>
    <div class="chips" style="margin-bottom:12px">${presets.map(([l, f, t], k) => `<button type="button" class="chip ${k === 1 ? 'on' : ''}" data-f="${f}" data-t="${t}">${l}</button>`).join('')}</div>
    <div class="log-dates"><label class="field">From<input type="date" id="lfrom" value="${back(29)}" max="${today}"></label><label class="field">To<input type="date" id="lto" value="${today}" max="${today}"></label></div>
    <button class="btn block" id="lgo">${svg('down', 16, 2.6)} Download PDF</button><div id="lout"></div>`);
  for (const b of dr.querySelectorAll('[data-f]')) b.onclick = () => { dr.querySelector('#lfrom').value = b.dataset.f; dr.querySelector('#lto').value = b.dataset.t; for (const x of dr.querySelectorAll('[data-f]')) x.classList.toggle('on', x === b); };
  dr.querySelector('#lgo').onclick = async (ev) => {
    const b = ev.currentTarget, from = dr.querySelector('#lfrom').value, to = dr.querySelector('#lto').value;
    if (!(await confirmDownload('the inspection and checklist log'))) return;
    b.disabled = true; b.textContent = 'Preparing…';
    try {
      const res = await api(`/org/${encodeURIComponent(orgId)}/inspections/log?from=${from}&to=${to}${equipmentId ? `&equipment=${encodeURIComponent(equipmentId)}` : ''}`);
      const url = URL.createObjectURL(await res.blob()), name = `${currentOrg().name} inspection log ${from} to ${to}.pdf`;
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      dr.querySelector('#lout').innerHTML = `<div class="notice" style="margin-top:12px">Downloaded. <a href="${url}" download="${esc(name)}">Download again</a></div>`;
    } catch (e) { flash(e.message, 'bad'); }
    b.disabled = false; b.innerHTML = `${svg('down', 16, 2.6)} Download PDF`;
  };
}
// Document audit: is every shared document current, and has everyone confirmed reading this version?
function documentAudit(docs) {
  const order = { bad: 0, warn: 1, none: 2, ok: 3 };
  const list = [...docs].sort((a, b) => order[a.audit.state] - order[b.audit.state] || a.title.localeCompare(b.title));
  const n = (st) => docs.filter((d) => d.audit.state === st).length;
  const needs = n('bad'), soon = n('warn'), current = docs.length - needs - soon;
  const mr = docs.filter((d) => d.mustRead), aud = mr.reduce((a, d) => a + d.audience, 0), conf = mr.reduce((a, d) => a + d.confirmed, 0);
  const dr = modal(`<div class="meta">Policies and documents</div><h2>Document audit</h2>
    <p class="muted small" style="margin-top:-4px">Every document you share, whether it’s current, and who has confirmed reading the current version. As of ${dmy(new Date(Date.now() + 36e6).toISOString().slice(0, 10))}.</p>
    <div class="tiles audit-tiles">
      <div class="glass tile ok"><div class="n">${current}</div><div class="l">Current</div></div>
      <div class="glass tile ${soon ? 'warn' : ''}"><div class="n">${soon}</div><div class="l">Review due or due soon</div></div>
      <div class="glass tile ${needs ? 'bad' : ''}"><div class="n">${needs}</div><div class="l">Need action now</div></div>
      <div class="glass tile ${aud && conf < aud ? 'warn' : 'ok'}"><div class="n">${aud ? Math.round((conf / aud) * 100) + '%' : '–'}</div><div class="l">Reads confirmed</div></div>
    </div>
    <ul class="olist audit-list">${list.map((d) => `<li><div class="orow"><div class="grow"><div class="title">${esc(d.title)}</div>
      <div class="meta">${esc(d.categoryWord)} · ${esc(d.place || 'Whole organisation')} · version ${d.version}, updated ${dmy(String(d.updatedAt).slice(0, 10))}${d.addedBy ? ` · added by ${esc(d.addedBy)}` : ''}</div>
      <div class="meta">${d.mustRead ? `${d.confirmed} of ${d.audience} confirmed this version` : `Shared with ${d.audience}, no confirmation asked`}</div></div>
      <div class="audit-st">${orbLabel(d.audit.state === 'none' ? 'ok' : d.audit.state, d.audit.word)}<div class="meta">${esc(d.audit.why.replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1'))}</div></div></div></li>`).join('')}</ul>
    <button class="btn block" id="audpdf" style="margin-top:14px">${svg('down', 16, 2.6)} Download as PDF</button><div id="audout"></div>`, { wide: true });
  dr.querySelector('#audpdf').onclick = async (ev) => {
    const b = ev.currentTarget; if (!(await confirmDownload('the document audit'))) return; b.disabled = true; b.textContent = 'Preparing…';
    try {
      const res = await api(`/org/${encodeURIComponent(orgId)}/documents/audit.pdf`);
      const url = URL.createObjectURL(await res.blob()), name = `${currentOrg().name} document audit.pdf`;
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      dr.querySelector('#audout').innerHTML = `<div class="notice" style="margin-top:12px">Downloaded. <a href="${url}" download="${esc(name)}">Download again</a></div>`;
    } catch (e) { flash(e.message, 'bad'); }
    b.disabled = false; b.innerHTML = `${svg('down', 16, 2.6)} Download as PDF`;
  };
}
// QR codes to print and stick on equipment: a printable page from the server, in a new tab
function printQr(list) {
  if (!list.length) return;
  const url = `/api/org/${encodeURIComponent(orgId)}/equipment/qr-sheet?ids=${list.map((e) => encodeURIComponent(e.id)).join(',')}`;
  const w = window.open(url, '_blank');
  if (!w) location.href = url;
}
async function equipmentSheet(id) {
  const e = cache.equipment.equipment.find((x) => x.id === id); if (!e) return;
  const [t, w] = EQ_STATUS[e.status];
  const who = [...e.positions.map((pid) => cache.equipment.positions.find((p) => p.id === pid)?.name), ...e.people.map((mid) => cache.equipment.people.find((p) => p.membershipId === mid)?.name)].filter(Boolean);
  const dr = modal(`${e.photoUrl ? `<img class="eq-hero" src="${esc(e.photoUrl)}" alt="">` : ''}
    <div class="meta">${esc(e.frequencyWord)} check${e.dueTime ? `, due by ${timeWord(e.dueTime)}` : ''} · ${esc(w)}</div><h2 style="display:flex;gap:10px;align-items:center">${orb(t, 26)} ${esc(e.name)}</h2>
    <p class="small muted" style="margin:0 0 12px">${esc([e.place || 'Whole organisation', e.location].filter(Boolean).join(' · '))}</p>
    ${e.outOfService ? `<div class="notice bad"><b>Out of service</b> since ${ago(e.outOfService.at)}${e.outOfService.note ? `: “${esc(e.outOfService.note)}”` : ''}. Staff see a warning not to use it, and its check is paused.</div>` : ''}
    <div class="row-btns" style="justify-content:flex-start;margin:4px 0 14px;flex-wrap:wrap">
      <button class="btn ghost sm" id="eqqr">${svg('qr', 15, 2.2)} Print QR code</button><button class="btn ghost sm" id="eqlog">${svg('down', 15, 2.6)} Inspection log</button>
      ${canManage() ? `<button class="btn ghost sm" id="eqsvc">${e.outOfService ? 'Back in service' : 'Take out of service'}</button>` : ''}</div>
    <div class="eq-qr" id="eqqrbox" hidden><div class="eq-qr-img"></div><div><b>Scan to do this check</b><div class="small muted">Staff point their phone camera at it. Print it and stick it on the equipment.</div></div></div>
    <div class="label">Who checks it</div><p class="small" style="margin:4px 0 14px">${who.length ? esc(who.join(', ')) : `Everyone with a role ${e.place ? 'at ' + esc(e.place) : 'in the organisation'}`}</p>
    <div class="label">Checklist</div><ol class="eq-qs">${e.questions.map((q) => `<li>${esc(q.text)} <span class="muted small">(${esc(qSummary(q))})</span></li>`).join('')}</ol>
    ${canManage() ? `<div class="row-btns" style="justify-content:flex-start"><button class="btn ghost" id="eqedit">Edit</button><button class="btn ghost danger-text" id="eqdel">Remove</button></div>` : ''}
    <div class="label" style="margin-top:16px">Inspections</div><ul class="olist" id="eqhist"><li class="muted small">Loading…</li></ul>`, { wide: true });
  dr.querySelector('#eqedit')?.addEventListener('click', () => equipmentForm(e));
  dr.querySelector('#eqqr').onclick = () => printQr([e]);
  api(`/org/${encodeURIComponent(orgId)}/equipment/${e.id}/qr`).then((r) => r.json()).then((q) => {
    const box = dr.querySelector('#eqqrbox'); if (!box) return;
    box.querySelector('.eq-qr-img').innerHTML = qrSVG(q.url, { quiet: 1 }); box.hidden = false;
  }).catch(() => {});
  dr.querySelector('#eqlog').onclick = () => logForm(e.id);
  dr.querySelector('#eqsvc')?.addEventListener('click', async () => {
    let note = '';
    if (!e.outOfService) {
      const d2 = modal(`<h2>Take ${esc(e.name)} out of service?</h2><p class="small muted">Staff will see a warning not to use it, and its check is paused until it’s back in service.</p>
        <label class="field">Why? (optional)<input id="oosnote" maxlength="500" placeholder="e.g. Pads expired, new ones ordered"></label><button class="btn block" id="oosgo">Take out of service</button>`);
      await new Promise((res) => { d2.querySelector('#oosgo').onclick = () => { note = d2.querySelector('#oosnote').value; res(); }; });
    }
    try { await api(`/org/${encodeURIComponent(orgId)}/equipment/${e.id}/service`, { method: 'POST', body: JSON.stringify({ out: !e.outOfService, note }) }); } catch (err) { return flash(err.message, 'bad'); }
    flash(e.outOfService ? 'Back in service' : 'Out of service'); fresh(); render();
  });
  dr.querySelector('#eqdel')?.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove ${e.name}?`, 'Staff stop seeing its check. Past inspections are kept.', 'Remove', true))) return;
    await api(`/org/${encodeURIComponent(orgId)}/equipment/${e.id}/archive`, { method: 'POST', body: '{}' });
    flash('Removed'); fresh(); render();
  });
  try {
    const h = await (await api(`/org/${encodeURIComponent(orgId)}/equipment/${e.id}/history`)).json();
    const box = dr.querySelector('#eqhist');
    box.innerHTML = h.length ? h.map((x) => `<li><button type="button" class="orow" data-insp="${esc(x.id)}">${orb(x.flags ? (x.resolved ? 'info' : 'bad') : 'ok', 24)}<div class="grow"><div class="title">${esc(x.by)}</div><div class="meta">${ago(x.at)}${x.flags ? ` · ${x.flags} problem${x.flags === 1 ? '' : 's'}${x.resolved ? ', fixed' : ''}` : ' · all fine'}${x.scanned ? ' · scanned' : ''}</div></div><span class="org-status-go">›</span></button></li>`).join('') : '<li class="muted small">No inspections yet.</li>';
    for (const b of box.querySelectorAll('[data-insp]')) b.onclick = () => inspectionSheet(b.dataset.insp);
  } catch {}
}
const answerWord = (a) => (a.kind === 'yesno' ? (a.a === 'yes' ? 'Yes' : 'No') : a.kind === 'number' ? `${a.a}${a.unit ? ' ' + a.unit : ''}` : a.kind === 'date' ? dmy(a.a) : a.kind === 'photo' ? 'Photo' : esc(a.a || 'No answer'));
async function inspectionSheet(id) {
  let x;
  try { x = await (await api(`/org/${encodeURIComponent(orgId)}/inspections/${encodeURIComponent(id)}`)).json(); } catch (e) { return flash(e.message, 'bad'); }
  const tone = x.flags ? (x.resolved ? 'info' : 'bad') : 'ok';
  const dr = modal(`<div class="meta">Inspection · ${esc(new Date(x.at.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</div>
    <h2 style="display:flex;gap:10px;align-items:center">${orb(tone, 26)} ${esc(x.equipmentName)}</h2>
    <p class="small muted" style="margin:0 0 12px">Checked by ${esc(x.by)}${x.place ? ` · ${esc(x.place)}` : ''}${x.scanned ? ' · <b class="scan-tag">' + svg('qr', 12, 2.4) + ' scanned at the equipment</b>' : ''}${x.syncedAt ? ` · done with no connection, sent ${esc(new Date(x.syncedAt.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}` : ''}</p>
    ${x.flags ? `<div class="notice ${x.resolved ? '' : 'bad'}">${x.resolved ? `Fixed${x.resolved.by ? ` by ${esc(x.resolved.by)}` : ''}${x.resolved.note ? `: “${esc(x.resolved.note)}”` : ''}` : `${x.flags} problem${x.flags === 1 ? '' : 's'} found${x.equipmentOutOfService ? ' · equipment is out of service' : ''}`}</div>` : '<div class="notice">Everything was as it should be.</div>'}
    <ul class="insp-answers">${x.answers.map((a) => `<li class="${a.ok ? '' : 'wrong'}">${orb(a.ok ? 'ok' : 'bad', 22)}<div class="grow"><div>${esc(a.q)}</div>
      <div class="meta"><b>${answerWord(a)}</b>${a.why && a.kind !== 'yesno' ? ` · ${esc(a.why)}` : ''}${!a.ok && a.kind === 'yesno' ? ` · should be ${a.good === 'yes' ? 'Yes' : 'No'}` : ''}${a.kind === 'number' && a.ok && (a.min != null || a.max != null) ? ` · safe range ${esc(rangeWord(a))}` : ''}</div>
      ${a.photoUrl ? `<a href="${esc(a.photoUrl)}" target="_blank" rel="noopener"><img class="ans-photo" src="${esc(a.photoUrl)}" alt="${esc(a.q)}"></a>` : ''}</div></li>`).join('')}</ul>
    ${x.note ? `<div class="label">Their note</div><p style="margin:4px 0 12px">“${esc(x.note)}”</p>` : ''}
    ${x.photoUrl ? `<div class="label">Their photo</div><img class="eq-hero" src="${esc(x.photoUrl)}" alt="Photo taken during the inspection">` : ''}
    ${x.flags && !x.resolved && canManage() ? `<label class="field" style="margin-top:12px">What was done? (optional)<input id="fixnote" maxlength="500" placeholder="e.g. New pads fitted"></label>
      ${x.equipmentOutOfService ? '<label class="toggle" style="margin:4px 0 12px"><input type="checkbox" id="backin" checked> Put it back in service</label>' : ''}<button class="btn block" id="fixed">Mark as fixed</button>` : ''}`, { wide: true });
  dr.querySelector('#fixed')?.addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    try { await api(`/org/${encodeURIComponent(orgId)}/inspections/${x.id}/resolve`, { method: 'POST', body: JSON.stringify({ note: dr.querySelector('#fixnote').value, backInService: !!dr.querySelector('#backin')?.checked }) }); }
    catch (e) { ev.currentTarget.disabled = false; return flash(e.message, 'bad'); }
    flash('Marked as fixed'); fresh(); if (location.hash.includes('?i=')) history.replaceState(null, '', '#/inspections'); render();
  });
}
function equipmentForm(e = null, kind = e?.kind || 'equipment') {
  const d = cache.equipment, cl = kind === 'checklist', TPL = cl ? CHECKLIST_TEMPLATES : TEMPLATES;
  const copyQs = (list) => list.map((q, i) => ({ id: q.id || 'n' + Date.now() + i, ...q, options: q.options ? [...q.options] : undefined, bad: q.bad ? [...q.bad] : undefined }));
  let qs = e ? copyQs(e.questions) : [];
  let photo = null, freq = e?.frequency || (cl ? 'daily' : 'weekly');
  const dr = modal(`<div class="meta">${cl ? (e ? 'Edit checklist' : 'New checklist') : e ? 'Edit equipment' : 'New equipment'}</div><h2>${e ? esc(e.name) : cl ? 'Add a checklist' : 'Add equipment'}</h2>
    <form id="eqf" class="eq-form">
      ${e ? '' : `<div class="field"><span>Start from a ready-made checklist</span><div class="tpl-grid">${TPL.map((t) => `<button type="button" class="tpl" data-tpl="${t.id}">${esc(t.name)}<small>${t.questions.length} ${cl ? 'tasks' : 'questions'} · ${t.frequency}</small></button>`).join('')}<button type="button" class="tpl" data-tpl="">Blank<small>Write your own</small></button></div>
        <div class="small muted" style="margin-top:6px">${cl ? 'Adjust any checklist to your venue and how you work.' : 'Adjust any checklist to your equipment, the manufacturer’s instructions and your local guidelines.'}</div></div>`}
      ${cl ? '' : `<div class="eq-photo-pick"><span class="eq-photo big" id="eqprev">${e?.photoUrl ? `<img src="${esc(e.photoUrl)}" alt="">` : svg('camera', 28, 1.8)}</span>
        <div><b>Photo</b><div class="small muted">Staff see it before they scan, so they can find the right equipment and know what to check.</div><label class="btn ghost sm" style="margin-top:8px;cursor:pointer">${e?.photoUrl ? 'Change photo' : 'Add a photo'}<input type="file" id="eqfile" accept="image/*" hidden></label></div></div>`}
      <label class="field">Name<input name="name" required maxlength="100" value="${esc(e?.name || '')}" placeholder="${cl ? 'e.g. Opening checklist, Closing checklist' : 'e.g. Defibrillator, Main pool water, Spinal board'}"></label>
      ${cache.units?.units.length || !orgLevel() ? `<label class="field">Place<select name="unitId">${placeOptions(e ? e.unitId : currentOrg().unitId)}</select></label>` : ''}
      <label class="field">${cl ? 'Where (optional)' : 'Location (optional)'}<input name="location" maxlength="120" value="${esc(e?.location || '')}" placeholder="${cl ? 'e.g. Front desk' : 'e.g. First aid room, Pool deck, Plant room'}">${cl ? '' : '<small class="muted">Equipment in the same location is grouped together.</small>'}</label>
      ${cl ? '' : `<label class="field">How to get to it (optional)<textarea name="accessNote" rows="2" maxlength="300" placeholder="e.g. In the white cabinet beside the door. Key is on the front desk hook.">${esc(e?.accessNote || '')}</textarea></label>`}
      <div class="field"><span>How often</span><div class="seg-theme" role="group" id="freqs">${FREQ.map(([v, l]) => `<button type="button" data-f="${v}" class="${freq === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div id="dailywrap" ${freq === 'daily' ? '' : 'hidden'}>
        <div class="field"><span>Which days</span><div class="day-pick" role="group" aria-label="Which days">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((l, i) => `<button type="button" data-day="${i + 1}" class="${!e?.days || e.days.includes(i + 1) ? 'on' : ''}" aria-pressed="${!e?.days || e.days.includes(i + 1)}">${l}</button>`).join('')}</div>
          <small class="muted" id="daysnote">On days that aren’t chosen, there’s no check, no reminder and nothing is marked missed.</small></div>
        <label class="field">Due by (optional)<input type="time" name="dueTime" value="${esc(e?.dueTime || '')}" step="900">
          <small class="muted">Leave empty for any time that day. If you set a time, staff are reminded 30 minutes before, and you’re told if it isn’t done by then.</small></label>
      </div>
      <div class="field"><span>${cl ? 'Who does it' : 'Who checks it'}</span><div class="small muted" style="margin:-2px 0 6px">Choose roles, people, or leave both empty for everyone with a role at this place.</div>
        ${d.positions.length ? `<div class="chips">${d.positions.map((p) => `<label class="chip"><input type="checkbox" name="pos" value="${esc(p.id)}" ${e?.positions.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>` : ''}
        <details class="eq-people" ${e?.people.length ? 'open' : ''}><summary>Choose people${e?.people.length ? ` (${e.people.length})` : ''}</summary>
          <div class="chips">${d.people.map((p) => `<label class="chip"><input type="checkbox" name="ppl" value="${esc(p.membershipId)}" ${e?.people.includes(p.membershipId) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('') || '<span class="muted small">Nobody linked yet</span>'}</div></details></div>
      <div class="field"><span>${cl ? 'Tasks, in order' : 'Checklist'}</span><div class="small muted" style="margin:-2px 0 6px">${cl ? 'Staff work through the tasks in order and tick each one off. Anything marked not done (with a reason), or an answer that isn’t right, is flagged to you.' : 'Answers that aren’t right (a No, a reading outside the safe range, a flagged choice, an expired date) flag the inspection to you.'}</div>
        <ol class="eq-qedit" id="qlist"></ol>
        <div class="add-q"><select id="addkind" aria-label="Type of question">${Q_KINDS.filter(([v]) => cl || v !== 'task').map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select><button type="button" class="btn ghost sm" id="addq">${svg('plus', 14, 2.6)} ${cl ? 'Add' : 'Add question'}</button></div></div>
      ${cl ? `<div class="field"><span>How staff see it</span>
        <div class="flow-pick">
          <label class="flow-opt"><input type="radio" name="flow" value="list" ${e?.flow !== 'steps' ? 'checked' : ''}><b>All on one page</b><small>Every task in a list. Quick for short checklists.</small></label>
          <label class="flow-opt"><input type="radio" name="flow" value="steps" ${e?.flow === 'steps' ? 'checked' : ''}><b>One task at a time</b><small>A big screen per task with Done and Couldn’t do it. Great for long or important routines.</small></label>
        </div></div>` : ''}
      <button class="btn block" type="submit">${e ? 'Save changes' : cl ? 'Add checklist' : 'Add equipment'}</button>
    </form>`, { wide: true });
  const setFreq = (f) => { freq = f; for (const x of dr.querySelectorAll('[data-f]')) x.classList.toggle('on', x.dataset.f === f); dr.querySelector('#dailywrap').hidden = f !== 'daily'; };
  for (const b of dr.querySelectorAll('[data-day]')) b.onclick = () => { b.classList.toggle('on'); b.setAttribute('aria-pressed', b.classList.contains('on')); };
  const chosenDays = () => [...dr.querySelectorAll('[data-day].on')].map((x) => Number(x.dataset.day));
  for (const b of dr.querySelectorAll('[data-f]')) b.onclick = () => setFreq(b.dataset.f);
  const qlist = dr.querySelector('#qlist');
  const settings = (q) => ({
    yesno: `<select class="qs" data-k="good"><option value="yes" ${q.good !== 'no' ? 'selected' : ''}>Right answer: Yes</option><option value="no" ${q.good === 'no' ? 'selected' : ''}>Right answer: No</option></select>`,
    number: `<span class="qrow"><input class="qs sm" data-k="min" type="number" step="any" placeholder="Min" value="${q.min ?? ''}"><span>to</span><input class="qs sm" data-k="max" type="number" step="any" placeholder="Max" value="${q.max ?? ''}"><input class="qs sm" data-k="unit" maxlength="12" placeholder="Unit" value="${esc(q.unit || '')}"></span><small class="muted">Safe range. Leave either end empty if there isn’t one.</small>`,
    choice: `<input class="qs" data-k="options" placeholder="Choices, separated by commas" value="${esc((q.options || []).join(', '))}"><input class="qs" data-k="bad" placeholder="Which choices are a problem? (separated by commas)" value="${esc((q.bad || []).join(', '))}">`,
    photo: '<small class="muted">Staff must take a photo.</small>',
    date: `<span class="qrow"><span>Flag if it expires within</span><input class="qs sm" data-k="warnDays" type="number" min="0" max="365" value="${q.warnDays ?? 30}"><span>days</span></span>`,
    text: '<small class="muted">Staff type an answer. It never flags.</small>',
  }[q.kind]);
  const drawQs = () => {
    qlist.innerHTML = qs.map((q, i) => `<li data-i="${i}" class="qcard"><div class="qhead"><span class="qkind">${esc(Q_KINDS.find(([v]) => v === q.kind)?.[1] || '')}</span><span class="grow"></span>
        <button type="button" class="q-mv" data-mv="-1" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="q-mv" data-mv="1" aria-label="Move down" ${i < qs.length - 1 ? '' : 'disabled'}>↓</button>
        <button type="button" class="q-del" aria-label="Remove question">${svg('trash', 16, 2)}</button></div>
      <input class="qtext" value="${esc(q.text)}" maxlength="200" placeholder="Question">
      <div class="qset">${settings(q)}</div></li>`).join('') || '<li class="muted small">No questions yet. Choose a ready-made checklist above, or add questions.</li>';
    for (const li of qlist.querySelectorAll('[data-i]')) {
      const i = +li.dataset.i, q = qs[i];
      li.querySelector('.qtext').oninput = (ev) => { q.text = ev.target.value; };
      for (const s of li.querySelectorAll('.qs')) s.oninput = s.onchange = () => {
        const k = s.dataset.k, v = s.value;
        if (k === 'options' || k === 'bad') q[k] = v.split(',').map((x) => x.trim()).filter(Boolean);
        else if (k === 'min' || k === 'max') q[k] = v === '' ? null : Number(v);
        else if (k === 'warnDays') q[k] = Number(v || 0);
        else q[k] = v;
      };
      li.querySelector('.q-del').onclick = () => { qs.splice(i, 1); drawQs(); };
      for (const b of li.querySelectorAll('[data-mv]')) b.onclick = () => { const j = i + Number(b.dataset.mv); [qs[i], qs[j]] = [qs[j], qs[i]]; drawQs(); };
    }
  };
  drawQs();
  for (const b of dr.querySelectorAll('[data-tpl]')) b.onclick = () => {
    const t = TPL.find((x) => x.id === b.dataset.tpl);
    for (const y of dr.querySelectorAll('[data-tpl]')) y.classList.toggle('on', y === b);
    qs = t ? copyQs(t.questions) : [];
    if (t) { const nm = dr.querySelector('[name=name]'); if (!nm.value) nm.value = t.name; setFreq(t.frequency); if (t.dueTime) dr.querySelector('[name=dueTime]').value = t.dueTime; }
    drawQs();
  };
  dr.querySelector('#addq').onclick = () => {
    const kind = dr.querySelector('#addkind').value;
    qs.push({ id: 'n' + Date.now(), kind, text: '', ...(kind === 'yesno' ? { good: 'yes' } : kind === 'number' ? { min: null, max: null, unit: '' } : kind === 'choice' ? { options: [], bad: [] } : kind === 'date' ? { warnDays: 30 } : {}) });
    drawQs(); qlist.lastElementChild.querySelector('.qtext').focus();
  };
  if (dr.querySelector('#eqfile')) dr.querySelector('#eqfile').onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try { photo = await jpegFrom(f); dr.querySelector('#eqprev').innerHTML = `<img src="${URL.createObjectURL(photo)}" alt="">`; } catch (err) { flash(err.message, 'bad'); }
  };
  dr.querySelector('#eqf').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target, btn = f.querySelector('[type=submit]');
    const body = { id: e?.id, kind, flow: f.querySelector('[name=flow]:checked')?.value || 'list', name: f.name.value, unitId: f.unitId ? f.unitId.value || null : currentOrg().unitId || null, location: f.location.value, accessNote: f.accessNote ? f.accessNote.value : '', frequency: freq, dueTime: freq === 'daily' ? f.dueTime.value : '', days: freq === 'daily' ? chosenDays() : null,
      positions: [...f.querySelectorAll('[name=pos]:checked')].map((x) => x.value), people: [...f.querySelectorAll('[name=ppl]:checked')].map((x) => x.value), questions: qs.filter((q) => q.text.trim()) };
    if (freq === 'daily' && !body.days.length) { flash('Choose at least one day for the check', 'bad'); return; }
    btn.disabled = true;
    try {
      const { id } = await (await api(`/org/${encodeURIComponent(orgId)}/equipment`, { method: 'POST', body: JSON.stringify(body) })).json();
      if (photo) {
        const fd = new FormData(); fd.set('file', new File([photo], 'photo.jpg', { type: 'image/jpeg' }));
        const r = await fetch(`/api/org/${encodeURIComponent(orgId)}/equipment/${id}/photo`, { method: 'POST', body: fd, credentials: 'same-origin' });
        if (!r.ok) flash('Saved, but the photo didn’t upload. Try adding it again.', 'bad');
      }
    } catch (err) { btn.disabled = false; return flash(err.message, 'bad'); }
    flash(e ? 'Saved' : 'Equipment added. Staff will see the check in their passport.'); fresh(); render();
  };
}

// ------------------------------------------------------------ Overview: compliance by place
function byPlaceHtml() {
  const us = (cache.units?.units || []).filter((u) => !u.archived && u.people);
  if (!us.length) return '';
  const tone = (c) => (c.nonCompliant ? 'bad' : c.withSportsVIA ? 'info' : 'ok');
  const rank = { bad: 0, info: 1, ok: 2 };
  const list = us.map((u) => ({ u, t: tone(u) }))
    .sort((a, b) => rank[a.t] - rank[b.t] || (b.u.nonCompliant / b.u.people) - (a.u.nonCompliant / a.u.people) || a.u.path.localeCompare(b.u.path));
  return `<section class="glass panel" style="margin-top:16px"><div class="todo-head"><h2>By place</h2><span class="small muted">Tap a place to see its people</span></div>
    <div class="place-grid">${list.map(({ u, t }) => `<button type="button" class="place-card t-${t}" data-place="${esc(u.id)}">${orb(t, 34)}
      <span class="grow"><b>${esc(u.name)}</b><small>${esc(u.path.includes(' › ') ? u.path.split(' › ').slice(0, -1).join(' › ') + ' · ' : '')}${esc(KIND[u.kind])}</small>
      <span class="pc-line">${t === 'ok' ? `All ${u.people} compliant` : t === 'info' ? `${u.withSportsVIA} with SportsVIA · ${u.compliant} of ${u.people} compliant` : `${u.nonCompliant} non-compliant · ${u.compliant} of ${u.people} compliant`}</span></span>
      <span class="pc-pct">${Math.round((u.compliant / u.people) * 100)}%</span></button>`).join('')}</div></section>`;
}

// ------------------------------------------------------------ search (people, roles, places, pages)
const PAGE_WORDS = { overview: 'home dashboard summary', check: 'role check who can work', inbox: 'notifications messages alerts', expiring: 'expiry expiring renewals due', approvals: 'approve review waiting', members: 'people staff members invite', wwcc: 'working with children check wwcc blue card bluecard queensland link notice suspended cancelled exemptions register wwc connect rwvp wwvp ocg act staff list', reports: 'reports pdf audit evidence export spreadsheet', structure: 'structure sites places clubs sports address', roles: 'roles requirements qualifications', training: 'training induction', reminders: 'reminders emails', settings: 'branding logo colour color' };
let searchSel = 0;
function bindSearch() {
  const q = document.getElementById('osq'), box = document.getElementById('osres');
  if (!q) return;
  const prime = () => Promise.all([load('members'), load('roles'), load('units')]).catch(() => {});
  q.onfocus = prime;
  const close = () => { box.hidden = true; box.innerHTML = ''; };
  const draw = async () => {
    const term = q.value.trim().toLowerCase();
    if (!term) return close();
    await prime();
    if (q.value.trim().toLowerCase() !== term) return;
    const has = (...xs) => xs.some((x) => String(x || '').toLowerCase().includes(term));
    const res = [];
    for (const g of NAV) for (const [id, label] of navPages(g)) if (has(label, PAGE_WORDS[id])) res.push({ kind: 'Page', icon: g.icon, title: label, sub: g.label, go: () => { location.hash = '#/' + id; } });
    for (const m of cache.members || []) if (has(m.name, m.email, m.publicId, m.phone)) {
      const [tone, word] = memberPill(m);
      res.push({ kind: 'Person', tone, title: m.name || m.email, sub: [word, ...new Set((m.roles || []).filter((r) => !r.ended).map((r) => r.positionName || r.name))].filter(Boolean).join(' · '), go: () => openMember(cache.members, m.membershipId) });
    }
    for (const r of cache.roles || []) if (r.active !== false && has(r.name)) res.push({ kind: 'Role', icon: 'pack', title: r.name, sub: 'Role', go: () => { location.hash = '#/roles'; } });
    const toPlace = (u) => { mfilter.place = u.id; mfilter.status = 'all'; if (location.hash === '#/members') render(); else location.hash = '#/members'; };
    for (const u of cache.units?.units || []) if (!u.archived && has(u.path)) res.push({ kind: 'Place', icon: 'place', title: u.name, sub: u.path, go: () => toPlace(u) });
    const order = { Person: 0, Page: 1, Role: 2, Place: 3 };
    const shown = res.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, 9);
    searchSel = 0;
    box.hidden = false;
    box.innerHTML = shown.length ? shown.map((r, i) => `<button type="button" role="option" class="osr ${i === 0 ? 'sel' : ''}" data-i="${i}">${r.tone ? orb(r.tone, 26) : `<span class="osr-ic">${svg(r.icon, 15, 2.2)}</span>`}
      <span class="grow"><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span><span class="osr-kind">${r.kind}</span></button>`).join('')
      : `<div class="osr-none">Nothing matches “${esc(q.value.trim())}”</div>`;
    for (const b of box.querySelectorAll('[data-i]')) b.onmousedown = (e) => { e.preventDefault(); close(); q.value = ''; q.blur(); shown[+b.dataset.i].go(); };
    box._shown = shown;
  };
  q.oninput = draw;
  q.onkeydown = (e) => {
    const items = [...box.querySelectorAll('.osr')];
    if (e.key === 'Escape') { q.value = ''; close(); q.blur(); return; }
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); searchSel = (searchSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((x, i) => x.classList.toggle('sel', i === searchSel)); items[searchSel].scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter') { e.preventDefault(); const r = box._shown?.[searchSel]; close(); q.value = ''; q.blur(); r?.go(); }
  };
  q.onblur = () => setTimeout(close, 150);
}
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || /^(input|textarea|select)$/i.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable) return;
  const q = document.getElementById('osq'); if (q) { e.preventDefault(); q.focus(); }
});

// ------------------------------------------------------------ Overview: one to-do list
// Everything that needs someone in the organisation to act, most urgent first.
function todoItems(members, approvals) {
  const items = [];
  // Site inspections and checklists: problems found, and checks nobody did last time
  const eqAll = cache.equipment?.equipment || [];
  const isCl = (id) => eqAll.find((e) => e.id === id)?.kind === 'checklist';
  const pg = (e) => (e.kind === 'checklist' ? ['#/checklists', 'Checklists'] : ['#/inspections', 'Inspections']);
  for (const x of cache.equipment?.problems || []) items.push({ rank: 0.5, tone: 'bad', title: isCl(x.equipmentId) ? `Not done: ${x.equipmentName}` : `Problem found: ${x.equipmentName}`, sub: `${x.by}${x.note ? `: “${x.note}”` : ''}`, go: `${isCl(x.equipmentId) ? '#/checklists' : '#/inspections'}?i=${x.id}`, goLabel: 'View' });
  for (const e of eqAll.filter((e) => e.status === 'out' && !(cache.equipment?.problems || []).some((x) => x.equipmentId === e.id))) items.push({ rank: 0.6, tone: 'bad', title: `${e.name} is out of service`, sub: e.outOfService?.note || 'Put it back in service once it’s fixed', go: pg(e)[0], goLabel: pg(e)[1] });
  for (const e of eqAll.filter((e) => e.status === 'overdue')) items.push({ rank: 1.5, tone: 'bad', title: `${e.name} ${e.kind === 'checklist' ? '' : 'check '}is overdue`, sub: `It was due by ${timeWord(e.dueTime)} today`, go: pg(e)[0], goLabel: pg(e)[1] });
  for (const e of eqAll.filter((e) => e.status === 'missed')) items.push({ rank: 4.5, tone: 'warn', title: `${e.name} wasn’t ${e.kind === 'checklist' ? 'done' : 'checked'} last ${({ daily: 'day', weekly: 'week', monthly: 'month' })[e.frequency]}`, sub: [e.place, e.frequencyWord + (e.kind === 'checklist' ? '' : ' check')].filter(Boolean).join(' · '), go: pg(e)[0], goLabel: pg(e)[1] });
  for (const x of wwccBoard(members).filter((y) => y.gate && (y.status === 'missing' || y.startIn > 0))) items.push({ rank: 0.2, tone: x.status === 'missing' ? 'bad' : 'warn', title: `${x.name} ${x.startIn > 0 ? `starts ${dmy(x.startDate)}` : x.startIn === 0 ? 'starts today' : `started ${dmy(x.startDate)}`} ${x.status === 'missing' ? 'without a Working with Children Check' : 'with their Working with Children Check still pending'}`, sub: `${x.state} · ${x.roles.join(', ')} · ${x.status === 'pending' ? 'still pending' : 'not added or not approved'}`, go: '#/wwcc', goLabel: 'See' });
  for (const r of cache.wwcc?.requests || []) items.push({ rank: 0.8, tone: 'warn', title: `${r.name} asked for a Working with Children exemption`, sub: `${r.label} (${r.state})`, go: '#/wwcc', goLabel: 'Review' });
  // People who unlinked themselves: stays here until an admin acknowledges it
  for (const x of cache.leavers || []) items.push({ rank: 0.1, tone: 'bad', title: `${x.name} unlinked themselves`, sub: `${x.roles.length ? `Was ${x.roles.join(', ')}. ` : ''}Make sure they’re not rostered, then acknowledge it.`, go: `#/person?left=${encodeURIComponent(x.membershipId)}`, goLabel: 'Review' });
  const active = members.filter((m) => m.status === 'active');
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const blocking = (m) => m.roles.filter((r) => !r.ended).flatMap((r) => r.blocking);
  if (isOrgAdmin() && cache.settings && !cache.settings.address?.state) items.push({ rank: 5, tone: 'warn', title: 'Add your organisation’s address', sub: 'Its state decides which Working with Children Check your roles need.', go: '#/setup', goLabel: 'Setup guide' });
  for (const m of active) {
    const qs = blocking(m);
    const notice = qs.find((q) => q.blueCard?.notice);
    if (notice) items.push({ rank: 0, tone: 'bad', m, title: `${m.name}: Blue Card ${notice.blueCard.notice.kind}`, sub: 'Must not do child-related work. Check it under Working with Children › Queensland blue cards.', go: '#/wwcc', goLabel: 'Open' });
    if (qs.some((q) => q.pendingWith === 'link')) items.push({ rank: 2, tone: 'warn', m, title: `Link ${m.name} in the Blue Card portal`, sub: 'Their Blue Card only counts once you’ve linked them and marked it here.', go: '#/wwcc', goLabel: 'Open' });
  }
  // Approvals: one line per person
  const byPerson = new Map();
  for (const a of approvals.waiting) { if (!byPerson.has(a.membershipId)) byPerson.set(a.membershipId, []); byPerson.get(a.membershipId).push(a); }
  for (const [id, list] of byPerson) {
    const m = members.find((x) => x.membershipId === id);
    items.push({ rank: 1, tone: 'warn', m, title: `Approve ${list[0].person.name}’s ${list.length === 1 ? list[0].name : `${list.length} qualifications`}`, sub: list.length === 1 ? (list[0].sportsviaStatus === 'submitted' ? 'SportsVIA is also checking it' : 'Verified by SportsVIA') : list.map((a) => a.name).join(', '), review: id });
  }
  // People who aren't compliant because of something they need to do
  for (const m of active.filter(needsAction)) {
    const theirs = blocking(m).filter((q) => !q.blueCard?.notice && !['organisation', 'link', 'sportsvia', 'both', 'sa_certificate', 'sa_checking', 'sa_rejected'].includes(q.pendingWith));
    if (!theirs.length) continue;
    items.push({ rank: 3, tone: 'bad', m, remind: true, title: `${m.name} isn’t compliant`, sub: [...new Set(theirs.map((q) => `${q.label} ${reqText(q)}`))].join(' · ') });
  }
  // Roles starting soon that aren't ready yet
  for (const m of active) for (const r of m.roles.filter((x) => !x.ended && x.upcoming && !x.ready)) {
    const days = Math.round((Date.parse(r.startDate) - Date.parse(today)) / 86400e3);
    const theirs = r.blocking.filter((q) => !['organisation', 'link', 'sportsvia', 'both', 'sa_certificate', 'sa_checking', 'sa_rejected'].includes(q.pendingWith));
    items.push({ rank: days <= 14 ? 2.5 : 5.5, tone: days <= 14 ? 'warn' : 'none', m, remind: theirs.length > 0,
      title: `${m.name} starts as ${r.positionName} ${days <= 1 ? (days === 1 ? 'tomorrow' : 'today') : `in ${days} days`} and isn’t ready`,
      sub: `${dmy(r.startDate)} · needs ${[...new Set(r.blocking.map((q) => q.label))].join(', ')}` });
  }
  // Working with Children Check steps each state asks of organisations
  for (const p2 of (cache.wwcc?.people || [])) for (const d2 of p2.due) {
    const soonish = d2.dueBy <= new Date(Date.parse(today) + 7 * 86400e3).toISOString().slice(0, 10);
    if (!d2.overdue && !soonish) continue;
    items.push({ rank: d2.overdue ? 1.5 : 3, tone: d2.overdue ? 'bad' : 'warn', go: '#/wwcc', goLabel: 'Working with Children',
      title: `${p2.name}: ${d2.word}`, sub: `${d2.overdue ? 'Overdue · was due' : 'Due'} ${dmy(d2.dueBy)} · ${d2.why}` });
  }
  // Documents due for review (within 30 days, or overdue)
  const in30 = new Date(Date.parse(today) + 30 * 86400e3).toISOString().slice(0, 10);
  for (const d2 of (cache.documents?.documents || []).filter((x) => x.reviewDate && x.reviewDate <= in30)) {
    const over = d2.reviewDate <= today;
    items.push({ rank: over ? 3.5 : 6, tone: over ? 'warn' : 'none', go: '#/documents', goLabel: 'Documents',
      title: over ? `${d2.title} is due for review` : `${d2.title} is due for review on ${dmy(d2.reviewDate)}`,
      sub: 'Check it’s still up to date. Upload a new version, or set the next review date.' });
  }
  // Expiring in the next 30 days (for people who are otherwise fine)
  for (const x of expiryItems(members)) {
    if (x.days < 0 || x.days > 30 || needsAction(x.m)) continue;
    items.push({ rank: 4, tone: 'warn', m: x.m, remind: true, title: `${x.m.name}: ${x.label} ${x.days === 0 ? 'expires today' : `expires in ${x.days} day${x.days === 1 ? '' : 's'}`}`, sub: `${dmy(x.expires)} · ${[...new Set(x.roles)].join(', ')}` });
  }
  // Invitations that haven't been accepted after a week
  for (const m of members.filter((x) => x.status === 'invited' && x.invitedAt)) {
    const days = Math.round((Date.parse(today) - Date.parse(m.invitedAt.slice(0, 10))) / 86400e3);
    if (days >= 7) items.push({ rank: 6, tone: 'none', m, title: `${m.name || m.email} hasn’t accepted their invitation`, sub: `Sent ${days} days ago. Ask them to check their SportsVIA Passport, or cancel it.` });
  }
  return items.sort((a, b) => a.rank - b.rank);
}
const todoAll = {};
function todoHtml(items, { title = 'To do', key = 'todo', empty = 'Nothing needs you right now.', calm = false } = {}) {
  const shown = todoAll[key] ? items : items.slice(0, calm ? 5 : 8);
  return `<section class="glass panel todo ${calm ? 'calm' : ''}"><div class="todo-head"><h2>${esc(title)}${items.length ? ` <span class="badge-n ${calm ? 'muted-n' : ''}">${items.length}</span>` : ''}</h2>
      ${!calm && canManage() && items.some((i) => i.remind) ? '<button class="btn ghost sm" id="remindall">Remind everyone non-compliant</button>' : ''}</div>
    ${items.length ? `<ul class="olist">${shown.map((it, i) => `<li class="todo-row">${orb(it.tone === 'none' ? 'none' : it.tone, 20)}
      <div class="grow todo-open" ${it.m ? `data-m="${esc(it.m.membershipId)}"` : ''} role="button" tabindex="0"><div class="title">${esc(it.title)}</div>${it.sub ? `<div class="meta">${esc(it.sub)}</div>` : ''}</div>
      <div class="todo-acts">${it.remind && canManage() ? `<button class="btn ghost sm" data-remind="${esc(it.m.membershipId)}">Remind</button>` : ''}
        ${it.review ? `<button class="btn sm" data-review="${esc(it.review)}">Review</button>` : it.go ? `<a class="btn sm" href="${esc(it.go)}">${esc(it.goLabel)}</a>` : it.m ? `<button class="btn sm" data-open="${esc(it.m.membershipId)}">Open</button>` : ''}</div></li>`).join('')}</ul>
      ${items.length > shown.length ? `<button class="link todomore" data-k="${key}" style="margin-top:8px">Show all ${items.length}</button>` : ''}`
      : `<div class="todo-done">${svg('ok', 22, 3)}<div><b>All done.</b><div class="small muted">${esc(empty)} We’ll show anything new here.</div></div></div>`}
  </section>`;
}
function bindTodo(members) {
  for (const el of document.querySelectorAll('.todo [data-open], .todo .todo-open[data-m]')) {
    const id = el.dataset.open || el.dataset.m;
    el.onclick = () => openMember(members, id);
    el.onkeydown = (e) => { if (e.key === 'Enter') openMember(members, id); };
  }
  for (const el of document.querySelectorAll('.todo-row')) {
    const r = el.querySelector('[data-review]'), o = el.querySelector('.todo-open');
    if (!r) continue;
    r.onclick = () => reviewSheet(r.dataset.review);
    if (o) { o.onclick = () => reviewSheet(r.dataset.review); o.onkeydown = (e) => { if (e.key === 'Enter') reviewSheet(r.dataset.review); }; }
  }
  for (const b of document.querySelectorAll('.todo [data-remind]')) b.onclick = () => remindMember(members.find((m) => m.membershipId === b.dataset.remind), b);
  for (const b of document.querySelectorAll('.todomore')) b.onclick = () => { todoAll[b.dataset.k] = true; drawOverview(members, cache.approvals); };
}

// ------------------------------------------------------------ Support: common fixes, and requests to SportsVIA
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
const SUP_EVENT = { resolved: 'Marked as resolved', resolved_by_customer: 'Marked as resolved by your organisation', reopened: 'Opened again', 'status:in_progress': 'SportsVIA is working on it', 'status:waiting': 'Waiting on you', 'status:open': 'Opened again' };
const supThread = (messages) => messages.map((m) => m.event && !m.body ? `<div class="sup-ev">${esc(SUP_EVENT[m.event] || m.event)} · ${esc(supDate(m.at))}</div>`
  : `<div class="sup-msg ${m.fromStaff ? 'them' : 'me'}"><div class="sup-by">${esc(m.by)} · ${esc(supDate(m.at))}</div>
    ${m.body ? `<div class="sup-body">${esc(m.body)}</div>` : ''}${m.photoUrl ? `<a href="${esc(m.photoUrl)}" target="_blank" rel="noopener"><img class="sup-img" src="${esc(m.photoUrl)}" alt="Screenshot"></a>` : ''}</div>`).join('');
// A small illustration for empty lists: soft shapes in the organisation's colour around an icon
const emptyArt = (ic) => `<div class="empty-art" aria-hidden="true"><span class="blob b1"></span><span class="blob b2"></span><span class="blob b3"></span><span class="ic">${svg(ic, 34, 2)}</span></div>`;
// Grey shapes shown while a page loads, roughly the shape of what's coming
const skeleton = (page) => `<div class="skel" aria-busy="true" aria-label="Loading"><div class="skel-line h"></div>
  ${['overview', 'check', 'expiring'].includes(page) ? '<div class="skel-tiles"><div class="skel-block"></div><div class="skel-block"></div><div class="skel-block"></div></div><div class="skel-block tall"></div>' : ''}
  ${[0, 1, 2, 3].map(() => '<div class="skel-row"><span class="skel-circle"></span><div><div class="skel-line w60"></div><div class="skel-line w40"></div></div></div>').join('')}
  <div class="skel-block"></div></div>`;
const supBase = () => `/org/${encodeURIComponent(orgId)}/support`;
async function drawOrgSupport(openId) {
  const main = document.querySelector('main');
  if (!canSheets() || currentOrg()?.support) { main.innerHTML = '<div class="page-head"><h1>Support</h1></div><section class="glass panel"><p class="muted">Owners, admins and approvers can ask SportsVIA for help here. For your own passport, use Help and support in your passport’s Settings.</p></section>'; return; }
  if (openId) return drawOrgSupportRequest(openId);
  const d = await (await api(supBase())).json();
  const row = (r) => `<li><a class="orow" href="#/support?r=${esc(r.id)}"><div class="grow"><div class="title">${esc(r.subject)}${r.unread ? ' <span class="sup-new">New reply</span>' : ''}</div>
    <div class="meta">${esc(r.ref)} · ${esc(r.raisedBy || '')} · ${esc(supDate(r.updatedAt))}</div></div><span class="sup-st t-${supTone(r.status)}">${esc(r.statusWord)}</span></a></li>`;
  const open = d.requests.filter((r) => r.status !== 'resolved'), done = d.requests.filter((r) => r.status === 'resolved');
  main.innerHTML = `<div class="page-head"><h1>Support</h1><button class="btn" id="supnew">${svg('plus', 16, 2.6)} Ask SportsVIA for help</button></div>
    <section class="glass panel"><h2>Common fixes</h2>${d.fixes.map((f) => `<details class="sup-fix"><summary>${esc(f.title)}</summary><p>${esc(f.body)}</p></details>`).join('')}</section>
    <section class="glass panel" style="margin-top:16px"><h2>Your organisation’s requests</h2>
      ${open.length ? `<ul class="olist">${open.map(row).join('')}</ul>` : `<div class="empty-state">${emptyArt('i')}<h3>Nothing open</h3><p>If something isn’t working, check Common fixes first, or ask us. We usually reply within one business day.</p></div>`}
      ${done.length ? `<details style="margin-top:10px"><summary class="small muted" style="cursor:pointer">Resolved (${done.length})</summary><ul class="olist">${done.map(row).join('')}</ul></details>` : ''}</section>`;
  document.getElementById('supnew').onclick = () => orgSupportForm(d.topics);
}
function orgSupportForm(topics) {
  const dr = modal(`<h2>Ask SportsVIA for help</h2>
    <form id="supf" class="sup-form">
      <label class="field"><span>What’s it about?</span><select name="topic">${Object.entries(topics).map(([k, v]) => `<option value="${k}" ${k === 'portal' ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label class="field"><span>Subject</span><input name="subject" maxlength="120" required placeholder="A few words"></label>
      <label class="field"><span>Tell us what’s happening</span><textarea name="message" rows="6" maxlength="5000" required placeholder="What you were doing, what you expected, and what happened instead"></textarea></label>
      <label class="sup-photo"><input type="file" accept="image/*" id="supph" hidden><span id="suphl">${svg('camera', 16, 2.2)} Add a screenshot (optional)</span></label>
      <div id="supout"></div><button class="btn block" style="margin-top:14px">Send request</button>
      <p class="small muted" style="margin:10px 0 0">Your organisation’s owners, admins and approvers can see this request. We’ll reply here and by email.</p></form>`);
  let photo = null;
  dr.querySelector('#supph').onchange = async (e) => { const f = e.target.files[0]; if (!f) return;
    try { photo = await shrinkPhoto(f); dr.querySelector('#suphl').textContent = 'Screenshot added · change'; } catch (err) { flash(err.message, 'bad'); } };
  dr.querySelector('#supf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.currentTarget, b = f.querySelector('button'); b.disabled = true;
    try { const r = await (await api(supBase(), { method: 'POST', body: JSON.stringify({ topic: f.topic.value, subject: f.subject.value, message: f.message.value, photo }) })).json();
      closeDrawer(); flash(`Sent. Your request ID is ${r.ref}`); location.hash = `#/support?r=${r.id}`; }
    catch (err) { dr.querySelector('#supout').innerHTML = `<div class="error">${esc(err.message)}</div>`; b.disabled = false; }
  };
}
async function drawOrgSupportRequest(id) {
  const main = document.querySelector('main');
  let r; try { r = await (await api(`${supBase()}/${encodeURIComponent(id)}`)).json(); } catch (e) { main.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  for (const m of r.messages) if (m.photoUrl) m.photoUrl = m.photoUrl.replace(/^\/api/, '/api');
  main.innerHTML = `<div class="page-head"><div><a href="#/support" class="small muted">← Support</a><h1 style="margin-top:4px">${esc(r.subject)}</h1>
      <div class="muted small">${esc(r.ref)} · ${esc(r.topicName)} · opened ${esc(supDate(r.createdAt))}</div></div><span class="sup-st t-${supTone(r.status)}">${esc(r.statusWord)}</span></div>
    <section class="glass panel"><div class="sup-thread">${supThread(r.messages)}</div></section>
    <form class="glass panel sup-form" id="supr" style="margin-top:16px">
      <label class="field" style="margin-top:0"><span>${r.status === 'resolved' ? 'Still need help? Reply to open it again' : 'Reply'}</span><textarea name="message" rows="3" maxlength="5000" placeholder="Write a message"></textarea></label>
      <label class="sup-photo"><input type="file" accept="image/*" id="supph" hidden><span id="suphl">${svg('camera', 16, 2.2)} Add a screenshot</span></label>
      <div id="supout"></div>
      <div class="row-btns"><button class="btn">Send</button>${r.status !== 'resolved' ? '<button type="button" class="btn ghost" id="supdone">Mark as resolved</button>' : ''}</div></form>`;
  let photo = null;
  document.getElementById('supph').onchange = async (e) => { const f = e.target.files[0]; if (!f) return;
    try { photo = await shrinkPhoto(f); document.getElementById('suphl').textContent = 'Screenshot added'; } catch (err) { flash(err.message, 'bad'); } };
  document.getElementById('supr').onsubmit = async (e) => {
    e.preventDefault(); const f = e.currentTarget, b = f.querySelector('button'); b.disabled = true;
    try { await api(`${supBase()}/${encodeURIComponent(r.id)}/messages`, { method: 'POST', body: JSON.stringify({ message: f.message.value, photo }) }); flash('Sent'); drawOrgSupportRequest(r.id); }
    catch (err) { document.getElementById('supout').innerHTML = `<div class="error">${esc(err.message)}</div>`; b.disabled = false; }
  };
  document.getElementById('supdone')?.addEventListener('click', async () => {
    try { await api(`${supBase()}/${encodeURIComponent(r.id)}/resolve`, { method: 'POST', body: '{}' }); flash('Marked as resolved'); drawOrgSupportRequest(r.id); } catch (err) { flash(err.message, 'bad'); }
  });
}

// ------------------------------------------------------------ spreadsheets (made on the server and logged)
const canSheets = () => ['owner', 'admin', 'approver'].includes(currentOrg()?.role) || !!currentOrg()?.support;
// A box where you type CONFIRM before something sensitive
function typeConfirm(title, html, okLabel) {
  return new Promise((resolve) => {
    const w = document.createElement('div');
    w.className = 'drawer-back center-box';
    w.innerHTML = `<div class="glass confirm vc-box"><h2>${esc(title)}</h2><div class="muted confirm-body">${html}</div>
      <div class="vc-code"><label class="vc-h" for="vcin">Type <b class="vc-word">CONFIRM</b> to continue</label>
        <input class="vc-in" id="vcin" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CONFIRM"></div>
      <div class="row-btns"><button class="btn ghost" data-r="0">Cancel</button><button class="btn" data-r="1" disabled>${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(w);
    const inp = w.querySelector('.vc-in'), btn = w.querySelector('[data-r="1"]');
    const typed = () => inp.value.trim() === 'CONFIRM';
    inp.addEventListener('input', () => { btn.disabled = !typed(); });
    setTimeout(() => inp.focus(), 50);
    const done = (v) => { w.remove(); resolve(v); };
    w.querySelector('[data-r="0"]').onclick = () => done(false);
    btn.onclick = () => typed() && done(true);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && typed()) done(true); });
  });
}
const CONTACT_WARNING = '<p style="margin:0 0 8px">This spreadsheet will include people’s <b>email addresses, phone numbers and dates of birth</b>.</p><p style="margin:0">Store and share it securely. The download is recorded with your name, and your organisation’s owners are told.</p>';
// Save a file the server sent
// Every download of people's data: a warning that it's recorded, then type CONFIRM
const DOWNLOAD_NOTE = (what) => `<p style="margin:0 0 8px">You’re downloading <b>${esc(what)}</b>. It holds people’s personal information, so keep it somewhere safe and delete it when you’re done.</p>
  <p style="margin:0">${svg('lock', 14, 2.4)} <b>Your downloads are tracked.</b> SportsVIA records who downloaded what, and when, for your organisation’s privacy records.</p>`;
const confirmDownload = (what, html = '') => typeConfirm(`Download ${what}?`, html + DOWNLOAD_NOTE(what), 'Download');
async function saveResponse(res, fallback) {
  const name = decodeURIComponent((res.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] || fallback);
  const url = URL.createObjectURL(await res.blob());
  const l = document.createElement('a'); l.href = url; l.download = name; document.body.appendChild(l); l.click(); l.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
// A members or expiring spreadsheet. Contact details need CONFIRM, and a fresh two-step code if the organisation requires two-step.
async function downloadSheet(kind, { contact = false, days = 90, btn, out, confirmed = false } = {}) {
  if (!confirmed && !(await confirmDownload(contact ? 'a spreadsheet with contact details' : 'a spreadsheet', contact ? CONTACT_WARNING : ''))) return;
  const label = btn?.innerHTML; if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
  if (out) out.innerHTML = '';
  try {
    const res = await api(`/org/${encodeURIComponent(orgId)}/spreadsheets`, { method: 'POST', noGate: true, body: JSON.stringify({ kind, contact, days, confirm: contact ? 'CONFIRM' : undefined }) });
    await saveResponse(res, `${currentOrg().name} ${kind}.csv`);
    flash('Spreadsheet downloaded');
  } catch (e) {
    if (e.data?.freshTwoStep) twoStepGate('verify', 'Enter the code from your authenticator app to download contact details.', { optional: true, after: () => downloadSheet(kind, { contact, days, btn, out, confirmed: true }) });
    else if (out) out.innerHTML = `<div class="notice bad" style="margin-top:12px">${esc(e.message)}</div>`;
    else flash(e.message);
  }
  if (btn) { btn.disabled = false; btn.innerHTML = label; }
}

// Everything in one .zip (owners only)
async function exportAll(b, confirmed) {
  const out = document.getElementById('exportout');
  if (!confirmed && !(await typeConfirm('Download all your data?', '<p style="margin:0 0 8px">One .zip with the compliance report, spreadsheets with people’s <b>contact details</b>, and a copy of every certificate.</p><p style="margin:0">Store it securely. The download is recorded with your name, and the other owners are told.</p>' + DOWNLOAD_NOTE('all your data'), 'Download'))) return;
  b.disabled = true; const label = b.innerHTML; b.textContent = 'Preparing your download…';
  try {
    const res = await api(`/org/${encodeURIComponent(orgId)}/export?confirm=CONFIRM`, { noGate: true });
    const url = URL.createObjectURL(await res.blob()), name = `${currentOrg().name} SportsVIA data.zip`;
    const l = document.createElement('a'); l.href = url; l.download = name; document.body.appendChild(l); l.click(); l.remove();
    out.innerHTML = `<div class="notice" style="margin-top:12px">Downloaded. <a href="${url}" download="${esc(name)}">Download again</a></div>`;
  } catch (err) {
    if (err.data?.freshTwoStep) twoStepGate('verify', 'Enter the code from your authenticator app to download all your data.', { optional: true, after: () => exportAll(document.getElementById('exportall'), true) });
    else out.innerHTML = `<div class="notice bad" style="margin-top:12px">${esc(err.message)}</div>`;
  }
  b.disabled = false; b.innerHTML = label;
}

// ------------------------------------------------------------ Charts in Reports (plain SVG, one colour, values as text)
const chartTable = (rows, head) => `<details class="chart-tbl"><summary>Show as a table</summary><table class="otable"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
// Vertical bars (e.g. expiries by month)
function chartBars(data, { unit = '' } = {}) {
  const W = 520, H = 190, pad = { l: 8, r: 8, t: 20, b: 28 }, max = Math.max(1, ...data.map((d) => d.value));
  const bw = (W - pad.l - pad.r) / data.length, inner = Math.max(6, Math.min(30, bw - 8));
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart">
    <line class="ax" x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}"/>
    ${data.map((d, i) => { const x = pad.l + i * bw + (bw - inner) / 2, top = y(d.value), h = H - pad.b - top;
      return `<g class="mk"><rect class="hit" x="${pad.l + i * bw}" y="${pad.t}" width="${bw}" height="${H - pad.t - pad.b}"/>
        ${d.value ? `<path class="bar" d="M${x},${H - pad.b} V${top + 4} q0,-4 4,-4 h${inner - 8} q4,0 4,4 V${H - pad.b} Z"/>` : ''}
        ${d.value ? `<text class="val" x="${x + inner / 2}" y="${top - 6}" text-anchor="middle">${d.value}</text>` : ''}
        <text class="lbl" x="${x + inner / 2}" y="${H - 10}" text-anchor="middle">${esc(d.label)}</text>
        <title>${esc(d.long || d.label)}: ${d.value}${unit}</title></g>`; }).join('')}</svg>`;
}
// Horizontal bars of a percentage (e.g. compliance by role)
function chartPct(data) {
  if (!data.length) return '<p class="muted small">Shows once people have roles.</p>';
  return `<div class="hbars">${data.map((d) => `<div class="hbar" title="${esc(d.label)}: ${d.pct}% compliant (${d.ok} of ${d.n})">
    <div class="hbar-top"><span class="hbar-l">${esc(d.label)}</span><b>${d.pct}%</b></div>
    <div class="hbar-track"><i style="width:${Math.max(d.pct, 1.5)}%"></i></div><small>${d.ok} of ${d.n} ${d.n === 1 ? 'person' : 'people'}</small></div>`).join('')}</div>`;
}
// A line over time (compliance %)
function chartLine(points) {
  const W = 520, H = 190, pad = { l: 34, r: 14, t: 16, b: 26 };
  const n = points.length, x = (i) => pad.l + (W - pad.l - pad.r) * (n === 1 ? 0.5 : i / (n - 1)), y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / 100);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');
  const area = `${path} L${x(n - 1).toFixed(1)},${H - pad.b} L${x(0).toFixed(1)},${H - pad.b} Z`;
  const last = points[n - 1], fmtD = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Compliance over time">
    ${[0, 50, 100].map((v) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text class="lbl" x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}
    <path class="area" d="${area}"/><path class="line" d="${path}"/>
    ${points.map((p, i) => `<g class="mk"><rect class="hit" x="${x(i) - 8}" y="${pad.t}" width="16" height="${H - pad.t - pad.b}"/><circle class="dot" cx="${x(i)}" cy="${y(p.pct)}" r="${i === n - 1 ? 5 : 3}"/><title>${fmtD(p.day)}: ${p.pct}% compliant (${p.compliant} of ${p.members})</title></g>`).join('')}
    <text class="lbl" x="${pad.l}" y="${H - 6}">${fmtD(points[0].day)}</text><text class="lbl" x="${W - pad.r}" y="${H - 6}" text-anchor="end">${fmtD(last.day)}</text>
    <text class="val" x="${Math.min(x(n - 1), W - pad.r - 4)}" y="${y(last.pct) - 10}" text-anchor="end">${last.pct}%</text></svg>`;
}
function chartCards(members) {
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  // Expiries in the next 12 months (required qualifications), by month
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(today.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + i); return d.toISOString().slice(0, 7); });
  const byMonth = Object.fromEntries(months.map((m) => [m, 0]));
  for (const x of expiryItems(members)) if (x.days >= 0 && byMonth[x.expires.slice(0, 7)] !== undefined) byMonth[x.expires.slice(0, 7)]++;
  const mWord = (m, style) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-AU', { month: style, year: style === 'long' ? 'numeric' : undefined, timeZone: 'UTC' });
  const exp = months.map((m) => ({ label: mWord(m, 'short').slice(0, 3), long: mWord(m, 'long'), value: byMonth[m] }));
  // Compliance by role and by location (people holding each)
  const tally = (keyOf) => { const t = new Map();
    for (const m of members.filter((x) => x.status === 'active')) for (const r of (m.roles || []).filter((x) => !x.ended && x.status !== 'starting')) {
      const k = keyOf(r); if (!k) continue; const v = t.get(k) || { label: k, n: 0, ok: 0 }; v.n++; if (['cleared', 'cleared_due_soon'].includes(r.status)) v.ok++; t.set(k, v); }
    return [...t.values()].map((v) => ({ ...v, pct: Math.round((v.ok / v.n) * 100) })).sort((a, b) => a.pct - b.pct || b.n - a.n).slice(0, 8); };
  const roles = tally((r) => r.positionName), places = tally((r) => (r.place || '').split(' › ')[0] || null);
  const total = exp.reduce((a, b) => a + b.value, 0);
  return `<section class="glass panel chart-card" id="histcard"><div class="chart-h"><b>Compliance over time</b><small>The last 12 weeks</small></div><div id="histbody"><div class="skel-block" style="height:150px"></div></div></section>
    <section class="glass panel chart-card"><div class="chart-h"><b>Expiring in the next 12 months</b><small>${total} required qualification${total === 1 ? '' : 's'}</small></div>
      ${total ? chartBars(exp) : '<p class="muted small">Nothing required expires in the next 12 months.</p>'}${chartTable(exp.map((d) => [d.long, d.value]), ['Month', 'Expiring'])}</section>
    <section class="glass panel chart-card"><div class="chart-h"><b>Compliance by role</b><small>Lowest first</small></div>${chartPct(roles)}${roles.length ? chartTable(roles.map((d) => [d.label, `${d.pct}%`, `${d.ok} of ${d.n}`]), ['Role', 'Compliant', 'People']) : ''}</section>
    ${places.length > 1 ? `<section class="glass panel chart-card"><div class="chart-h"><b>Compliance by location</b><small>Lowest first</small></div>${chartPct(places)}${chartTable(places.map((d) => [d.label, `${d.pct}%`, `${d.ok} of ${d.n}`]), ['Location', 'Compliant', 'Roles held'])}</section>` : ''}`;
}
async function drawComplianceHistory() {
  const box = document.getElementById('histbody');
  if (!box) return;
  try {
    const h = (await (await api(`/org/${encodeURIComponent(orgId)}/compliance-history`)).json()).filter((p) => p.pct !== null);
    box.innerHTML = h.length >= 2 ? chartLine(h) + chartTable(h.map((p) => [p.day.split('-').reverse().join('/'), `${p.pct}%`, `${p.compliant} of ${p.members}`]), ['Day', 'Compliant', 'People'])
      : `<div class="chart-empty"><b>${h.length ? h[0].pct + '%' : '—'}</b><p class="muted small">${h.length ? 'compliant today. ' : ''}This chart builds up day by day from now, each time your portal is opened.</p></div>`;
  } catch { box.innerHTML = '<p class="muted small">Couldn’t load the history.</p>'; }
}

// Recent reports: what was produced, by whom, when
async function drawReportHistory() {
  const box = document.getElementById('rephist');
  if (!box) return;
  try {
    const h = await (await api(`/org/${encodeURIComponent(orgId)}/report-history`)).json();
    const HK = { compliance: ['ok', 'Compliance report'], evidence: ['pack', 'Evidence pack'], 'members-sheet': ['users', 'Members spreadsheet'], 'expiring-sheet': ['cal', 'Expiring spreadsheet'], 'act-list': ['users', 'ACT staff list'], 'all-data': ['down', 'All data (.zip)'] };
    box.innerHTML = h.map((r) => `<li><span class="rep-ic sm">${svg((HK[r.kind] || HK.evidence)[0], 16, 2.2)}</span><div class="grow"><b>${(HK[r.kind] || HK.evidence)[1]}</b>${r.contact || ['act-list', 'all-data'].includes(r.kind) ? ' <span class="lock-tag">Contact details</span>' : ''}
      <div class="meta">${esc([r.by, new Date(r.at.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
        r.people ? `${r.people} ${r.people === 1 ? 'person' : 'people'}` : '', r.kind === 'evidence' && r.documents ? `${r.documents} document${r.documents === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '))}</div></div></li>`).join('')
      || '<li class="muted small">No reports or downloads yet. The first one will show here.</li>';
  } catch { box.innerHTML = '<li class="muted small">Couldn’t load the list.</li>'; }
}

// ------------------------------------------------------------ audit-ready compliance report
// A dated PDF (for councils, insurers, Blue Card audits), built by SportsVIA and recorded with who made it.
async function auditReport() {
  const btn = document.getElementById('auditgo'), out = document.getElementById('auditout');
  if (!(await confirmDownload('the compliance report'))) return;
  btn.disabled = true; btn.textContent = 'Building PDF…'; out.innerHTML = '';
  try {
    const res = await api(`/org/${encodeURIComponent(orgId)}/audit-report`, { method: 'POST', body: '{}' });
    const blob = await res.blob();
    const name = decodeURIComponent((res.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] || 'Compliance report.pdf');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    drawReportHistory();
    out.innerHTML = `<div class="notice" style="margin-top:12px">Your report has downloaded. <a href="${url}" download="${esc(name)}">Download again</a> · <a href="${url}" target="_blank" rel="noopener">Open</a></div>`;
  } catch (e) { out.innerHTML = `<div class="error" style="margin-top:12px">${esc(e.message)}</div>`; }
  btn.disabled = false; btn.textContent = 'Download PDF';
}

// ------------------------------------------------------------ spreadsheets (CSV, opens in Excel / Google Sheets)
const REQ_STATUS = (q) => ({ met: 'Current', expiring: 'Expiring soon', grace: 'Renew now', provisional: 'Provisional', pending: 'Being checked', missing: 'Missing', expired: 'Expired',
  incomplete: 'Details needed', due_after_start: 'Due', manual_check: 'Checked by you', exempt: 'Exempt', wrong_state: 'Not valid in this state', unavailable: 'Not on SportsVIA yet' }[q.result] || q.result);

// ------------------------------------------------------------ expiry outlook
let outlookDays = 90;
function expiryItems(members) {
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const map = new Map();
  for (const m of members.filter((x) => x.status === 'active')) for (const r of m.roles.filter((x) => !x.ended)) for (const q of r.requirements) {
    if (q.level !== 'mandatory' || !q.expires || !['met', 'expiring', 'grace', 'expired', 'provisional'].includes(q.result)) continue;
    const key = `${m.membershipId}|${q.label}`;
    const days = Math.round((Date.parse(q.expires) - Date.parse(today)) / 86400e3);
    if (!map.has(key)) map.set(key, { m, label: q.label, expires: q.expires, days, roles: [] });
    map.get(key).roles.push(r.positionName + (r.place ? ` (${r.place})` : ''));
  }
  return [...map.values()].sort((a, b) => a.expires.localeCompare(b.expires));
}
function drawOutlook(members) {
  const all = expiryItems(members);
  const expired = all.filter((x) => x.days < 0), soon = all.filter((x) => x.days >= 0 && x.days <= outlookDays);
  const bands = [[30, 'Next 30 days'], [60, '31 to 60 days'], [90, '61 to 90 days']].filter(([d]) => d <= outlookDays);
  const row = (x) => `<li><button class="orow" data-m="${esc(x.m.membershipId)}"><div class="xdate ${x.days < 0 ? 'bad' : x.days <= 30 ? 'warn' : ''}"><b>${dmy(x.expires)}</b><span>${x.days < 0 ? `${-x.days} days ago` : x.days === 0 ? 'today' : `in ${x.days} days`}</span></div>
    <div class="grow"><div class="title">${esc(x.m.name)}</div><div class="meta">${esc(x.label)} · ${esc([...new Set(x.roles)].join(', '))}</div></div></button></li>`;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Expiry outlook</h1><div class="head-btns"><select id="odays" aria-label="How far ahead">${[30, 60, 90].map((d) => `<option value="${d}" ${d === outlookDays ? 'selected' : ''}>Next ${d} days</option>`).join('')}</select>
      <a class="btn ghost" href="#/reports?sheets=1">Spreadsheet</a></div></div>
    <div class="tiles">
      <div class="glass tile ${expired.length ? 'bad' : 'none'}"><div class="n">${expired.length}</div><div class="l">Already expired</div></div>
      ${bands.map(([d, l], i) => { const lo = i ? bands[i - 1][0] : -1; const n = soon.filter((x) => x.days > lo && x.days <= d).length; return `<div class="glass tile ${n ? (d === 30 ? 'warn' : 'none') : 'none'}"><div class="n">${n}</div><div class="l">${l}</div></div>`; }).join('')}
    </div>
    ${expired.length ? `<section class="glass panel" style="margin-top:16px"><h2>Already expired</h2><ul class="olist">${expired.map(row).join('')}</ul></section>` : ''}
    ${bands.map(([d, l], i) => { const lo = i ? bands[i - 1][0] : -1; const xs = soon.filter((x) => x.days > lo && x.days <= d); return xs.length ? `<section class="glass panel" style="margin-top:16px"><h2>${l}</h2><ul class="olist">${xs.map(row).join('')}</ul></section>` : ''; }).join('')}
    ${!expired.length && !soon.length ? `<section class="glass panel" style="margin-top:16px"><p class="muted small">Nothing expires in the next ${outlookDays} days.</p></section>` : ''}`;
  document.getElementById('odays').onchange = (e) => { outlookDays = Number(e.target.value); drawOutlook(members); };
  bindMemberButtons(members);
}

// ------------------------------------------------------------ notifications
function drawInbox(n) {
  const when = (iso) => new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Notifications</h1></div>
    <section class="glass panel">${n.items.length ? `<ul class="olist">${n.items.map((x) => `<li><a class="orow note ${x.read ? '' : 'unread'}" href="${esc(x.link || '#/overview')}">
      <span class="dot ${esc(x.tone || 'info')}"></span><div class="grow"><div class="title">${esc(x.title)}</div>${x.body ? `<div class="meta">${esc(x.body)}</div>` : ''}<div class="meta">${esc(when(x.at))}</div></div></a></li>`).join('')}</ul>`
      : '<p class="muted small">Nothing yet. Summaries of expired qualifications and Blue Card alerts will show here.</p>'}</section>`;
}

// ------------------------------------------------------------ Role check
function drawRoleCheck(members) {
  const active = members.filter((m) => m.status === 'active');
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Role check</h1></div>
    <section class="glass panel rc-how">
      <h2>Check someone before they start</h2>
      <p class="muted" style="margin:0 0 14px">Ask them to open their <b>Digital ID</b> in SportsVIA Passport, then scan it. You’ll see their photo and whether they’re compliant for their roles at ${esc(currentOrg().name)}, and why not if they aren’t.</p>
      <button class="btn block" id="rcscan">${svg('qr', 18, 2.2)} Scan their Digital ID</button>
      <div id="rcscanbox"></div>
      <details class="rc-pin"><summary>Can’t scan? Enter their code</summary>
        <form id="rcpin" class="rc-pinform"><label class="field">Their SportsVIA ID<input name="pid" placeholder="SV-1234-5678" autocomplete="off" autocapitalize="characters" required></label>
          <label class="field">6-digit code on their Digital ID<input name="pin" inputmode="numeric" pattern="[0-9 ]*" maxlength="7" placeholder="123 456" autocomplete="one-time-code" required></label>
          <button class="btn ghost block">Check</button><div class="rc-pinout"></div></form></details>
      <p class="small muted" style="margin:12px 0 0">The code changes every minute, so a screenshot won’t work.</p>
    </section>
    <section class="glass panel" style="margin-top:16px">
      <h2>Or look someone up</h2>
      <input type="search" id="rcq" placeholder="Name, email or SportsVIA ID (e.g. SV-1234-5678)" aria-label="Look someone up" autocomplete="off">
      <div id="rcres" class="rc-res"></div>
    </section>`;
  const box = document.getElementById('rcres'), q = document.getElementById('rcq');
  const draw = () => {
    const t = q.value.trim().toLowerCase().replace(/\s+/g, ' ');
    if (t.length < 2) { box.innerHTML = '<p class="muted small">Start typing to find someone.</p>'; return; }
    const hits = active.filter((m) => (m.name || '').toLowerCase().includes(t) || m.email.includes(t) || (m.publicId || '').toLowerCase().replace(/-/g, '').includes(t.replace(/-/g, ''))).slice(0, 8);
    box.innerHTML = hits.map((m) => {
      const [tone, label] = memberPill(m);
      const roles = m.roles.filter((r) => !r.ended);
      return `<button class="rc-card ${tone}" data-m="${esc(m.membershipId)}"><div class="rc-top"><div class="grow"><div class="title">${esc(m.name)}</div><div class="meta">${esc(m.publicId || m.email)}</div></div>${orbLabel(tone, label)}</div>
        ${roles.map((r) => `<div class="rc-role">${orb(roleTone(r)[0], 16)}<div class="grow"><b>${esc(r.positionName)}</b>${r.place ? `<span class="meta"> · ${esc(r.place)}</span>` : ''}
          ${r.blocking.length ? `<div class="meta">${r.blocking.map((q2) => `${esc(q2.label)}: ${esc(reqText(q2))}`).join('<br>')}</div>` : ''}</div></div>`).join('') || '<div class="meta">No role assigned</div>'}</button>`;
    }).join('') || '<p class="muted small">No one matches. They need to accept your invitation first.</p>';
    for (const b of box.querySelectorAll('[data-m]')) b.onclick = () => memberDrawer(active.find((m) => m.membershipId === b.dataset.m));
  };
  q.oninput = draw; draw();
  document.getElementById('rcscan').onclick = () => idScanner();
  document.getElementById('rcpin').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget, out = f.querySelector('.rc-pinout'), btn = f.querySelector('button');
    btn.disabled = true; out.innerHTML = '';
    try { showIdResult((await (await api(`/org/${encodeURIComponent(orgId)}/id-check`, { method: 'POST', body: JSON.stringify({ publicId: f.pid.value, pin: f.pin.value }) })).json()).path); f.pin.value = ''; }
    catch (err) { out.innerHTML = `<div class="error">${esc(err.message)}</div>`; }
    btn.disabled = false;
  };
}

// Role check: the camera reads their Digital ID QR code, then their live Digital ID page opens here
// (signed in, so it shows their compliance for this organisation's roles).
let idScanStop = null;
async function idScanner() {
  const box = document.getElementById('rcscanbox');
  if (!box) return;
  idScanStop?.();
  box.innerHTML = `<div class="scan-wrap rc-scan"><video playsinline muted autoplay></video><div class="scan-frame"><i></i><i></i><i></i><i></i><span class="scan-sweep"></span></div></div>
    <p class="scan-hint">Point your camera at the QR code on their Digital ID.</p><button class="btn ghost block" id="rcstop">Stop scanning</button>`;
  const video = box.querySelector('video'), hint = box.querySelector('.scan-hint');
  let stream = null, done = false;
  const stop = () => { done = true; stream?.getTracks().forEach((t) => t.stop()); idScanStop = null; };
  idScanStop = () => { stop(); box.innerHTML = ''; };
  box.querySelector('#rcstop').onclick = () => idScanStop?.();
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); }
  catch { box.innerHTML = '<div class="error">The camera is needed to scan. Allow camera access for SportsVIA in your browser settings, or use “Can’t scan? Enter their code” below.</div>'; return; }
  video.srcObject = stream;
  try { await video.play(); } catch {}
  let detector = null;
  try { if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; }
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = async () => {
    if (done || !document.body.contains(video)) return stop();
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
        const m = text && String(text).match(/\/v\/(SV\d{8}\.[a-z0-9]+\.[a-f0-9]+)/i);
        if (m) { navigator.vibrate?.(40); idScanStop(); showIdResult(`/v/${m[1]}`); return; }
        if (text) hint.textContent = 'That’s not a SportsVIA Digital ID. Ask them to open their Digital ID in the passport.';
      } catch {}
    }
    setTimeout(tick, detector ? 150 : 220);
  };
  tick();
}
function showIdResult(path) {
  const dr = modal(`<div class="meta">Role check</div><iframe class="rc-frame" src="${esc(path)}" title="Their Digital ID"></iframe>
    <div class="row-btns" style="margin-top:12px"><button class="btn block" id="rcnext">${svg('qr', 16, 2.2)} Check someone else</button></div>`, { wide: true });
  dr.querySelector('#rcnext').onclick = () => { closeDrawer(true); idScanner(); };
}

// ------------------------------------------------------------ QLD Blue Cards
// ------------------------------------------------------------ Working with Children (every state)
const STEP_LINKS = { qld_delinked: ['Open the Blue Card Organisation Portal', 'https://www.qld.gov.au/jobs/blue-card/system/rights-and-obligations/organisations'], vic_checked: ['Open the status checker', 'https://service.vic.gov.au/services/working-with-children-check-status-checker/home'], vic_connect: ['Open WWC Connect', 'https://service.vic.gov.au/'], tas_checked: ['RWVP checking tool', 'https://www.justice.tas.gov.au/rwvp/check-a-registration'], tas_added: ['Open the Employer Portal', 'https://www.justice.tas.gov.au/rwvp/my-rwvp/employer-portal'],
  tas_removed: ['Open the Employer Portal', 'https://www.justice.tas.gov.au/rwvp/my-rwvp/employer-portal'], nsw_verified: ['Verify on the OCG employer site', 'https://wwccemployer.ocg.nsw.gov.au/Login'], act_verified: ['Email Access Canberra', 'mailto:wwvp@act.gov.au?subject=WWVP%20registration%20check'], nt_checked: ['Check validity', 'https://service.nt.gov.au/services/work-employment/working-with-children-clearance/check-validity'], sa_verified: ['Open the SA portal', 'https://organisation.workerscreening.sa.gov.au'], sa_interest: ['Open the SA portal', 'https://organisation.workerscreening.sa.gov.au'] };
// ------------------------------------------------------------ national dashboard: every check, by state and place
const orgToday = () => new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const dayGap = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 864e5);
const isWwReq = (q) => q.level === 'mandatory' && q.placeState && ([].concat(q.family || []).some((f) => /^wwcc/.test(f)) || /^wwcc/.test(q.qualTypeId || ''));
const wwRecState = (id) => (String(id).match(/_(nsw|vic|wa|sa|tas|act|nt)$/)?.[1] || 'qld').toUpperCase();
const STATE_NAME = { QLD: 'Queensland', NSW: 'New South Wales', VIC: 'Victoria', WA: 'Western Australia', SA: 'South Australia', TAS: 'Tasmania', ACT: 'Australian Capital Territory', NT: 'Northern Territory' };
function wwccBoard(members) {
  const today = orgToday(), seen = new Map();
  for (const m of (members || []).filter((x) => x.status === 'active')) for (const r of m.roles || []) for (const q of (r.requirements || []).filter(isWwReq)) {
    const st = q.placeState, place = r.place || 'Organisation-wide', key = `${m.membershipId}|${st}|${place}`;
    const rec = (m.records || []).filter((x) => /^wwcc_/.test(x.qualTypeId) && wwRecState(x.qualTypeId) === st).sort((a, b) => String(b.expiryDate || '').localeCompare(String(a.expiryDate || '')))[0];
    const status = q.result === 'exempt' ? 'exempt' : ['met', 'expiring', 'grace'].includes(q.result) ? 'ok' : ['pending', 'provisional', 'manual_check'].includes(q.result) ? 'pending' : 'missing';
    const left = rec?.expiryDate ? dayGap(today, rec.expiryDate) : null;
    const startIn = r.startDate ? dayGap(today, r.startDate) : null;
    const row = seen.get(key) || { membershipId: m.membershipId, name: m.name, state: st, place, status, left, roles: [], startDate: null, startIn: null };
    if (!row.roles.includes(r.positionName)) row.roles.push(r.positionName);
    if (startIn !== null && startIn >= -14 && (row.startIn === null || startIn < row.startIn)) { row.startIn = startIn; row.startDate = r.startDate; }
    if (['missing', 'pending'].includes(status) && row.status === 'ok') row.status = status;
    seen.set(key, row);
  }
  const rows = [...seen.values()];
  for (const x of rows) x.gate = !['ok', 'exempt'].includes(x.status) && x.startIn !== null && x.startIn <= 14;
  return rows;
}
const BOARD_COLS = [['all', 'People', () => true], ['ok', 'Compliant', (x) => x.status === 'ok'], ['d30', '≤30 days', (x) => ['ok', 'pending'].includes(x.status) && x.left !== null && x.left <= 30],
  ['d60', '31–60', (x) => ['ok', 'pending'].includes(x.status) && x.left !== null && x.left > 30 && x.left <= 60], ['d90', '61–90', (x) => ['ok', 'pending'].includes(x.status) && x.left !== null && x.left > 60 && x.left <= 90],
  ['pending', 'Pending', (x) => x.status === 'pending'], ['missing', 'Not met', (x) => x.status === 'missing'], ['exempt', 'Exempt', (x) => x.status === 'exempt']];
function boardHtml(rows) {
  const states = [...new Set(rows.map((x) => x.state))].sort();
  if (!states.length) return '';
  const cells = (list, st, place) => BOARD_COLS.map(([k, , f]) => { const n = list.filter(f).length; const tone = !n ? '' : k === 'missing' || k === 'd30' ? 't-bad' : k === 'pending' || k === 'd60' ? 't-warn' : '';
    return `<td>${n ? `<button class="link bd-n ${tone}" data-bd="${esc(`${st}|${place || ''}|${k}`)}">${n}</button>` : '<span class="muted">0</span>'}</td>`; }).join('');
  return `<section class="glass panel"><div class="panel-head"><h2 style="margin:0">National dashboard</h2><span class="muted small">Tap a number to see who</span></div>
    <div class="bd-wrap"><table class="bd"><thead><tr><th>State and place</th>${BOARD_COLS.map(([, l]) => `<th>${esc(l)}</th>`).join('')}<th></th></tr></thead><tbody>
    ${states.map((st) => { const sl = rows.filter((x) => x.state === st); const places = [...new Set(sl.map((x) => x.place))].sort();
      return `<tr class="bd-state"><th>${esc(STATE_NAME[st] || st)}${st === 'QLD' ? `<button class="link small bc-about" data-bcinfo="1">${svg('i', 13, 2.4)} What’s the Blue Card portal?</button>` : st === 'SA' ? `<button class="link small bc-about" data-sainfo="1">${svg('i', 13, 2.4)} What’s the Screening SA portal?</button>` : ''}</th>${cells(sl, st, '')}<td><button class="btn ghost sm" data-reg="${esc(st)}" title="Download the ${esc(st)} register">${svg('down', 13, 2.6)} Register</button></td></tr>
        ${places.length > 1 || places[0] !== 'Organisation-wide' ? places.map((pl) => `<tr class="bd-place"><th>${esc(pl)}</th>${cells(sl.filter((x) => x.place === pl), st, pl)}<td></td></tr>`).join('') : ''}`; }).join('')}
    </tbody></table></div>
    <div class="bd-phone">${states.map((st) => { const sl = rows.filter((x) => x.state === st); const places = [...new Set(sl.map((x) => x.place))].sort();
      const chips = (list, place) => BOARD_COLS.slice(1).map(([k, l, f]) => [k, l, list.filter(f).length]).filter(([, , n]) => n).map(([k, l, n]) => `<button class="bd-chip ${k === 'missing' || k === 'd30' ? 't-bad' : k === 'pending' || k === 'd60' ? 't-warn' : k === 'ok' ? 't-ok' : ''}" data-bd="${esc(`${st}|${place || ''}|${k}`)}"><b>${n}</b> ${esc(l === '≤30 days' ? 'expire ≤30 days' : l === '31–60' ? 'expire 31–60 days' : l === '61–90' ? 'expire 61–90 days' : l.toLowerCase())}</button>`).join('');
      return `<div class="bd-card"><div class="bd-card-head"><button class="link bd-card-name" data-bd="${esc(`${st}||all`)}">${esc(STATE_NAME[st] || st)} <span class="muted">· ${sl.length} ${sl.length === 1 ? 'person' : 'people'}</span></button>${st === 'QLD' ? `<button class="link small bc-about" data-bcinfo="1">${svg('i', 13, 2.4)} What’s the Blue Card portal?</button>` : st === 'SA' ? `<button class="link small bc-about" data-sainfo="1">${svg('i', 13, 2.4)} What’s the Screening SA portal?</button>` : ''}<button class="btn ghost sm" data-reg="${esc(st)}">${svg('down', 13, 2.6)} Register</button></div>
        <div class="bd-chips">${chips(sl, '')}</div>
        ${places.length > 1 ? `<details class="bd-places"><summary>By place</summary>${places.map((pl) => `<div class="bd-place-row"><div class="meta">${esc(pl)}</div><div class="bd-chips">${chips(sl.filter((x) => x.place === pl), pl)}</div></div>`).join('')}</details>` : ''}</div>`; }).join('')}</div>
    <p class="small muted desk-text" style="margin:8px 0 0">Each register lists everyone who needs that state’s check: their number, type, expiry, your decision and who made it, the state steps you’ve done, and any exemption. Victoria’s starts with the first 8 characters of the card number and the surname, ready to copy into the status checker’s bulk check.</p></section>`;
}
function boardList(rows, key) {
  const [st, place, col] = key.split('|');
  const f = BOARD_COLS.find((c) => c[0] === col)[2];
  const list = rows.filter((x) => x.state === st && (!place || x.place === place) && f(x)).sort((a, b) => a.name.localeCompare(b.name));
  const what = (x) => x.status === 'exempt' ? 'Exempt' : x.status === 'pending' ? 'Pending' : x.status === 'missing' ? 'Not met' : x.left === null ? 'Compliant' : x.left < 0 ? 'Expired' : `${x.left} days left`;
  modal(`<div class="meta">${esc(STATE_NAME[st] || st)}${place ? ` › ${esc(place)}` : ''}</div><h2>${esc(BOARD_COLS.find((c) => c[0] === col)[1])} (${list.length})</h2>
    <ul class="olist">${list.map((x) => `<li><a class="orow" href="#/person?m=${encodeURIComponent(x.membershipId)}">${orb(x.status === 'missing' ? 'bad' : x.status === 'pending' || (x.left !== null && x.left <= 30) ? 'warn' : x.status === 'exempt' ? 'info' : 'ok', 26)}
      <div class="grow"><div class="title">${esc(x.name)}</div><div class="meta">${esc([what(x), x.roles.join(', '), place ? '' : x.place].filter(Boolean).join(' · '))}</div></div></a></li>`).join('')}</ul>`, { wide: true });
}
function gateHtml(rows) {
  const g = rows.filter((x) => x.gate).sort((a, b) => a.startIn - b.startIn);
  if (!g.length) return '';
  return `<section class="glass panel gate-panel"><h2>Starting without a check <span class="badge-n bad">${g.length}</span></h2>
    <p class="muted small desk-text" style="margin-top:0">These people start, or started in the last two weeks, and their Working with Children Check isn’t met or approved for that state yet. Don’t roster them for child-related work until it is${g.some((x) => x.status === 'pending') ? ', unless that state lets them start on a pending application' : ''}.</p>
    <ul class="olist" data-fold>${g.map((x) => `<li><a class="orow" href="#/person?m=${encodeURIComponent(x.membershipId)}">${orb(x.status === 'missing' ? 'bad' : 'warn', 30)}<div class="grow"><div class="title">${esc(x.name)} · ${esc(x.state)}</div>
      <div class="meta">${x.startIn > 0 ? `Starts ${dmy(x.startDate)} (in ${x.startIn} day${x.startIn === 1 ? '' : 's'})` : x.startIn === 0 ? 'Starts today' : `Started ${dmy(x.startDate)}`} · ${esc(x.roles.join(', '))} · ${x.status === 'pending' ? 'Pending' : 'No check yet'}</div></div></a></li>`).join('')}</ul></section>`;
}
function dutiesHtml(rows) {
  const states = [...new Set([...rows.map((x) => x.state), ...(WWCC_STATES[cache.settings?.address?.state] ? [cache.settings.address.state] : [])])].filter((st) => WWCC_STATES[st]).sort();
  if (!states.length) return '';
  return `<section class="glass panel"><h2>Your obligations</h2><p class="muted small" style="margin-top:0">What each state where you have roles asks of organisations. General guidance only: the state’s own site is the final word.</p>
    ${states.map((st) => { const i = WWCC_STATES[st]; return `<details class="sub-details duty"><summary><b>${esc(i.name)}</b> · ${esc(i.check)}</summary>
      <ul class="wwlist">${i.duties.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${i.leaving?.length ? `<div class="meta" style="margin-top:8px"><b>When someone leaves:</b> ${esc(i.leaving.join(' '))}</div>` : ''}
      <a class="link small" href="${i.link}" target="_blank" rel="noopener">${esc(i.name)}’s guidance for organisations ›</a></details>`; }).join('')}</section>`;
}
async function downloadRegister(st) {
  if (!(await confirmDownload(`the ${st} Working with Children register`, '<p style="margin:0 0 8px">It lists names, dates of birth, emails and check numbers.</p>'))) return;
  try { const res = await api(`/org/${encodeURIComponent(orgId)}/wwcc/register.csv?state=${encodeURIComponent(st)}`); const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = `${currentOrg().name} ${st} Working with Children register.csv`; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { flash(e.message, 'bad'); }
}
function drawWwcc(w) {
  const board = wwccBoard(cache.members);
  // Queensland's blue card link is one more state step, alongside Victoria's WWC Connect, Tasmania's registration and SA's interest
  const bc = cache.bluecard && cache.bluecard.people ? cache.bluecard : { people: [], former: [], history: [] };
  const qldLink = bc.people.filter((x) => !x.linkedOn && !x.notice && x.card);
  const qldDelinkDue = new Set(w.people.filter((p2) => p2.due.some((d2) => d2.step === 'qld_delinked')).map((p2) => p2.membershipId));
  const qldFormer = bc.former.filter((x) => !qldDelinkDue.has(x.membershipId));
  const notices = bc.openNotices || [];
  const qldLinked = bc.people.filter((x) => x.linkedOn && !x.notice);
  const extraDue = qldLink.length + qldFormer.length;
  const todoN = w.dueCount + extraDue;
  const main = document.querySelector('main');
  const active = w.exemptions.filter((e) => e.active), past = w.exemptions.filter((e) => !e.active);
  const doneList = w.people.filter((p2) => p2.done.length);
  main.innerHTML = `
    <div class="page-head"><h1>Working with Children</h1>${canManage() && board.length ? '<div class="head-btns"><button class="btn ghost danger-text" id="bcpick">Record a notice or WWCC cancellation</button></div>' : '<span class="muted small">Every state’s checks, steps and exemptions in one place</span>'}</div>
    <div class="wwcc-page">
    <div class="tiles">
      <div class="glass tile ${w.overdue || notices.length ? 'bad' : todoN ? 'warn' : 'ok'}"><div class="n">${todoN}</div><div class="l">State steps to do${w.overdue ? ` · ${w.overdue} overdue` : ''}</div></div>
      <div class="glass tile"><div class="n">${active.length}</div><div class="l">Exemptions in use</div></div>
      ${w.act.length ? `<div class="glass tile"><div class="n">${w.act.length}</div><div class="l">On your ACT staff list</div></div>` : ''}
      ${board.some((x) => x.gate) ? `<div class="glass tile bad"><div class="n">${board.filter((x) => x.gate).length}</div><div class="l">Starting without a check</div></div>` : ''}
    </div>
    ${notices.length ? `<section class="glass panel gate-panel"><h2>Suspended or cancelled <span class="badge-n bad">${notices.length}</span></h2>
      <p class="muted small" style="margin-top:0">They must not do child-related work in that state while their check is suspended or cancelled.</p>
      <ul class="olist">${notices.map((x) => `<li><div class="orow">${orb('bad', 30)}<div class="grow"><div class="title">${esc(x.name)}: ${x.state === 'QLD' ? 'blue card' : `${esc(x.state)} check`} ${x.kind === 'suspended' ? 'suspended' : 'cancelled'}</div>
        <div class="meta">${esc(STATE_NAME[x.state] || x.state)} · notice dated ${dmy(x.noticeDate)}</div></div>
        ${canManage() ? `<button class="btn ghost sm" data-clear="${esc(x.id)}" data-kind="${x.kind}" data-name="${esc(x.name)}">${x.kind === 'suspended' ? 'Suspension ended' : 'Correct this'}</button>` : ''}</div></li>`).join('')}</ul></section>` : ''}
    ${gateHtml(board)}
    ${boardHtml(board)}
    ${(w.requests || []).length ? `<section class="glass panel exreq-panel"><h2>Exemption requests <span class="badge-n">${w.requests.length}</span></h2>
      <p class="muted small" style="margin-top:0">Staff asked in their passport. Approving adds it to your exemptions register, and the check stops being required for them in that state.</p>
      <ul class="olist">${w.requests.map((r) => `<li><div class="orow" style="align-items:flex-start"><div class="grow"><div class="title">${esc(r.name)} · ${esc(r.state)}</div>
        <div class="meta"><b>${esc(r.label)}</b></div>
        <div class="meta">${esc([r.number ? `Number: ${r.number}` : '', r.age !== null && r.age !== undefined ? `Age ${r.age}` : '', r.endDate ? `until ${dmy(r.endDate)}` : '', `asked ${dmy(r.createdAt.slice(0, 10))}`].filter(Boolean).join(' · '))}</div>
        ${r.details ? `<div class="meta">“${esc(r.details)}”</div>` : ''}
        ${r.hasFile ? `<button class="link small" data-exfile="${esc(r.id)}">${svg('doc', 14, 2)} ${esc(r.fileName || 'View proof')}</button>` : ''}</div>
        ${canManage() ? `<span class="rbtns" style="flex-direction:column;gap:6px"><button class="btn sm" data-exok="${esc(r.id)}">Approve</button><button class="btn ghost sm" data-exno="${esc(r.id)}">Decline</button></span>` : ''}</div></li>`).join('')}</ul></section>` : ''}
    <section class="glass panel"><h2>To do</h2>
      ${todoN ? `<ul class="olist" data-fold>${w.saPortalNeeded ? `<li><div class="orow">${orb('warn', 30)}<div class="grow"><div class="title">Set up your organisation in the Screening SA portal</div>
        <div class="meta">South Australia · once, before you can verify anyone: register with the Screening Unit and nominate who’ll use the portal</div></div>
        <div class="row-btns"><a class="btn ghost sm" href="${SA_REGISTER}" target="_blank" rel="noopener"><span class="desk-text">Register your organisation</span><span class="phone-text">Register</span></a>${isOrgAdmin() ? '<button class="btn sm" id="saportal">Mark done</button>' : ''}</div></div></li>` : ''}${qldLink.map((x) => `<li><div class="orow">${orb('warn', 30)}<div class="grow"><div class="title">${esc(x.name)}: Link them in the Blue Card Organisation Portal</div>
        <div class="meta">Queensland · their blue card only counts once you’ve linked them · ${esc(x.card.number || '')}${x.card.expiryDate ? ` · expires ${dmy(x.card.expiryDate)}` : ''}</div></div>
        <div class="row-btns"><a class="btn ghost sm" href="${BC_PORTAL}" target="_blank" rel="noopener"><span class="desk-text">Open the Organisation Portal</span><span class="phone-text">Open portal</span></a>${canManage() ? `<button class="btn sm" data-link="${esc(x.membershipId)}" data-name="${esc(x.name)}">Mark done</button>` : ''}</div></div></li>`).join('')}
        ${qldFormer.map((x) => `<li><div class="orow">${orb('warn', 30)}<div class="grow"><div class="title">${esc(x.name)} <span class="meta">(left)</span>: Delink them in the Blue Card Organisation Portal</div>
        <div class="meta">Queensland · linked ${dmy(x.linkedOn)}</div></div>
        <div class="row-btns"><a class="btn ghost sm" href="${BC_PORTAL}" target="_blank" rel="noopener"><span class="desk-text">Open the Organisation Portal</span><span class="phone-text">Open portal</span></a>${canManage() ? `<button class="btn sm" data-delink="${esc(x.membershipId)}">Mark done</button>` : ''}</div></div></li>`).join('')}
        ${w.people.filter((p2) => p2.due.length).map((p2) => p2.due.map((d2) => d2.waiting ? `<li><div class="orow">${orb('info', 30)}
        <div class="grow"><div class="title">${esc(p2.name)}: ${esc(d2.word)}</div><div class="meta">${esc(d2.why)}</div></div>
        <div class="row-btns">${pill('info', 'With SportsVIA')}${d2.hasFile ? `<button class="btn ghost sm" data-stfile="${esc(p2.membershipId)}|${esc(d2.step)}">View certificate</button>` : ''}</div></div></li>` : `<li><div class="orow">${orb(d2.overdue || d2.rejected ? 'bad' : 'warn', 30)}
        <div class="grow"><div class="title">${esc(p2.name)}${p2.left ? ' <span class="meta">(left)</span>' : ''}: ${esc(d2.word)}</div>
        <div class="meta">${d2.rejected ? `<b class="t-bad">Not accepted by SportsVIA</b> · ${esc(d2.why)}` : `${d2.overdue ? '<b class="t-bad">Overdue</b> · was due' : 'Due'} ${dmy(d2.dueBy)} · ${esc(d2.why)}`}</div></div>
        <div class="row-btns"><a class="btn ghost sm" href="${STEP_LINKS[d2.step][1]}" target="_blank" rel="noopener">${STEP_LINKS[d2.step][0]}</a>
        ${canManage() ? `<button class="btn sm" data-step="${esc(d2.step)}" data-mid="${esc(p2.membershipId)}" data-name="${esc(p2.name)}">Mark done</button>` : ''}</div></div></li>`).join('')).join('')}</ul>`
        : `<div class="all-done">${orb('ok', 26)}<span>Nothing to do. Each state’s steps (such as linking blue cards in Queensland, NSW verifying, SA’s Certificate of Interrogation, or Tasmania’s registration) show here when someone starts or leaves.</span></div>`}
    </section>
    <section class="glass panel"><div class="panel-head"><h2 style="margin:0">Exemptions register</h2>${canManage() ? '<button class="btn sm" id="addex">Add an exemption</button>' : ''}</div>
      <p class="muted small" style="margin-top:0">People working with children without a check because an exemption applies. Queensland requires organisations to keep this register. While an exemption is in use, the person’s Working with Children Check requirement shows as <b>Exempt</b>.</p>
      ${active.length ? `<ul class="olist">${active.map((e) => exRow(e)).join('')}</ul>` : '<p class="meta">No one is relying on an exemption.</p>'}
      ${past.length ? `<details class="sub-details"><summary>Ended or removed (${past.length})</summary><ul class="olist">${past.map((e) => exRow(e, true)).join('')}</ul></details>` : ''}
    </section>
    ${w.act.length ? `<section class="glass panel"><div class="panel-head"><h2 style="margin:0">ACT staff list</h2><button class="btn sm ghost" id="actcsv">${svg('down', 14, 2.6)} Download for Access Canberra</button></div>
      <p class="muted small" style="margin-top:0">Access Canberra asks organisations to email their staff list (names, dates of birth, WWVP registration numbers and expiry dates) to <a href="mailto:wwvp@act.gov.au">wwvp@act.gov.au</a>. Download it here and attach it to your email. Dates of birth come from each person’s passport.</p>
      <ul class="olist">${w.act.map((a) => `<li><div class="orow"><div class="grow"><div class="title">${esc(a.name)}</div><div class="meta">${a.registration ? `WWVP ${esc(a.registration)}${a.expiry ? ` · expires ${dmy(a.expiry)}` : ''}${a.checked ? '' : ' · being checked'}` : 'No WWVP registration added yet'}</div></div></div></li>`).join('')}</ul></section>` : ''}
    ${dutiesHtml(board)}
    ${doneList.length || qldLinked.length || w.saPortal ? `<section class="glass panel"><details class="sub-details"><summary>Steps already done (${doneList.reduce((n, p2) => n + p2.done.length, 0) + qldLinked.length + (w.saPortal ? 1 : 0)})</summary><ul class="olist">${w.saPortal ? `<li><div class="orow">${orb('ok', 26)}<div class="grow"><div class="title">Your organisation is set up in the Screening SA portal</div><div class="meta">${dmy(w.saPortal.on)}${w.saPortal.by ? ` · ${esc(w.saPortal.by)}` : ''}${w.saPortal.ref ? ` · ${esc(w.saPortal.ref)}` : ''}</div></div>${isOrgAdmin() ? '<button class="btn ghost sm" id="saportalundo">Undo</button>' : ''}</div></li>` : ''}${qldLinked.map((x) => `<li><div class="orow">${orb('ok', 26)}<div class="grow"><div class="title">${esc(x.name)}: Linked in the Blue Card Organisation Portal</div><div class="meta">${dmy(x.linkedOn)}${x.linkedBy ? ` · ${esc(x.linkedBy)}` : ''}</div></div>${canManage() ? `<button class="btn ghost sm danger-text" data-notice="${esc(x.membershipId)}" data-name="${esc(x.name)}">Record a notice</button>` : ''}</div></li>`).join('')}${doneList.map((p2) => p2.done.map((d2) => `<li><div class="orow">${orb('ok', 26)}<div class="grow"><div class="title">${esc(p2.name)}: ${esc(d2.word)}</div><div class="meta">${dmy(d2.on)}${d2.note ? ` · ${esc(d2.note)}` : ''}${d2.svCheckedAt ? ` · checked by SportsVIA ${dmy(d2.svCheckedAt.slice(0, 10))}` : ''}</div>${d2.hasFile ? `<button class="link small" data-stfile="${esc(p2.membershipId)}|${esc(d2.step)}">${svg('doc', 14, 2)} ${esc(d2.fileName || 'Certificate')}</button>` : ''}</div>
      ${canManage() ? `<button class="link small" data-undo="${esc(d2.step)}" data-mid="${esc(p2.membershipId)}">Undo</button>` : ''}</div></li>`).join('')).join('')}</ul></details></section>` : ''}
    ${bc.history.length ? `<section class="glass panel"><details class="sub-details"><summary>Notice history (${bc.history.length})</summary><ul class="olist">${bc.history.map((h) => `<li><div class="orow"><div class="grow">
      <div class="title">${esc(h.name)}: ${h.state && h.state !== 'QLD' ? `${esc(h.state)} check` : 'blue card'} ${h.kind === 'suspended' ? 'suspended' : 'cancelled'} (notice ${dmy(h.noticeDate)})</div>
      <div class="meta">Recorded by ${esc(h.reportedBy || 'an admin')} on ${dmy(h.at)}${h.note ? ` · ${esc(h.note)}` : ''}${h.clearedAt ? ` · Closed ${dmy(h.clearedAt)}: ${esc(h.clearNote || '')}` : ''}</div></div>
      ${pill(h.clearedAt ? 'none' : 'bad', h.clearedAt ? 'Closed' : 'Open')}</div></li>`).join('')}</ul></details></section>` : ''}
    </div>`;
  bindBlueCardActions();
  document.getElementById('bcpick')?.addEventListener('click', () => {
    // Everyone in a role that needs a Working with Children Check, once per state, without an open notice for that state
    const open = new Set(notices.map((n) => `${n.membershipId}|${n.state}`));
    const seen = new Set(), list = board.filter((x) => { const k = `${x.membershipId}|${x.state}`; if (seen.has(k) || open.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.name.localeCompare(b.name));
    const d = modal(`<h2>Record a notice or WWCC cancellation</h2><p class="muted small">When a state tells you someone’s Working with Children Check has been suspended or cancelled (for example, a Blue Card Services notice in Queensland). Choose the person and the state.</p>
      <input type="search" class="search-in" id="npsearch" placeholder="Search name or role" aria-label="Search name or role" autocomplete="off" style="width:100%;margin-bottom:10px">
      <ul class="olist" id="nplist">${list.map((x) => `<li data-q="${esc(`${x.name} ${x.roles.join(' ')} ${STATE_NAME[x.state] || ''} ${x.state}`.toLowerCase())}"><button class="orow link-row" data-notice="${esc(x.membershipId)}" data-name="${esc(x.name)}" data-state="${esc(x.state)}" style="width:100%;text-align:left;background:none;border:0;color:inherit;cursor:pointer"><div class="grow"><div class="title">${esc(x.name)}</div><div class="meta">${esc(STATE_NAME[x.state] || x.state)} · ${esc(x.roles.join(', '))}</div></div>›</button></li>`).join('') || '<li class="muted small">No one is in a role that needs a Working with Children Check.</li>'}</ul>
      <p class="muted small" id="npnone" hidden>No one matches.</p>`);
    const inp = d.querySelector('#npsearch');
    inp.oninput = () => { const t = inp.value.trim().toLowerCase(); let n = 0; for (const li of d.querySelectorAll('#nplist [data-q]')) { const hit = !t || li.dataset.q.includes(t); li.hidden = !hit; if (hit) n++; } d.querySelector('#npnone').hidden = n > 0; };
    setTimeout(() => inp.focus(), 50);
    bindBlueCardActions();
  });
  for (const b of main.querySelectorAll('[data-step]')) b.onclick = () => stepForm(b.dataset.mid, b.dataset.step, b.dataset.name);
  for (const b of main.querySelectorAll('[data-bd]')) b.onclick = () => boardList(board, b.dataset.bd);
  for (const b of main.querySelectorAll('[data-reg]')) b.onclick = () => downloadRegister(b.dataset.reg);
  for (const b of main.querySelectorAll('[data-bcinfo]')) b.onclick = blueCardInfo;
  for (const b of main.querySelectorAll('[data-sainfo]')) b.onclick = saPortalInfo;
  document.getElementById('saportal')?.addEventListener('click', saPortalForm);
  document.getElementById('saportalundo')?.addEventListener('click', async () => {
    if (!(await confirmBox('Undo the Screening SA portal set-up?', 'It goes back on your To do list.', 'Undo'))) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/wwcc/sa-portal`, { method: 'POST', body: JSON.stringify({ clear: true }) }); fresh(); render(); } catch (x) { flash(x.message, 'bad'); }
  });
  // Phones: long lists show the first four, with a button for the rest
  for (const ul of main.querySelectorAll('ul[data-fold]')) {
    const n = ul.children.length; if (n <= 4) continue;
    ul.classList.add('folded');
    const more = document.createElement('button'); more.className = 'btn ghost block fold-more'; more.textContent = `Show all ${n}`;
    more.onclick = () => { ul.classList.remove('folded'); more.remove(); };
    ul.after(more);
  }
  for (const b of main.querySelectorAll('[data-undo]')) b.onclick = async () => {
    try { await api(`/org/${encodeURIComponent(orgId)}/wwcc/steps`, { method: 'POST', body: JSON.stringify({ membershipId: b.dataset.mid, step: b.dataset.undo, clear: true }) }); fresh(); render(); } catch (e) { flash(e.message, 'bad'); }
  };
  for (const b of main.querySelectorAll('[data-stfile]')) b.onclick = () => { const [mid, st] = b.dataset.stfile.split('|'); openViewer({ src: `/api/org/${encodeURIComponent(orgId)}/wwcc/steps/${encodeURIComponent(mid)}/${st}/file`, filename: 'Certificate of Interrogation', contentType: 'application/pdf' }); };
  const exBase = `/org/${encodeURIComponent(orgId)}/wwcc/exemption-requests`;
  for (const b of main.querySelectorAll('[data-exfile]')) b.onclick = () => { const r = w.requests.find((x) => x.id === b.dataset.exfile); openViewer({ src: `/api${exBase}/${r.id}/file`, filename: r.fileName || 'proof', contentType: r.fileType || 'application/pdf' }); };
  for (const b of main.querySelectorAll('[data-exok]')) b.onclick = async () => {
    const r = w.requests.find((x) => x.id === b.dataset.exok);
    if (!confirm(`Approve ${r.name}’s exemption in ${r.state}? It goes into your exemptions register and the check stops being required for them there.`)) return;
    try { await api(`${exBase}/${r.id}/approve`, { method: 'POST', body: '{}' }); fresh(); flash('Approved and added to the register'); render(); } catch (e) { flash(e.message, 'bad'); }
  };
  for (const b of main.querySelectorAll('[data-exno]')) b.onclick = async () => {
    const r = w.requests.find((x) => x.id === b.dataset.exno);
    const why = prompt(`Why doesn’t this exemption apply to ${r.name}? They’ll see this.`);
    if (!why || !why.trim()) return;
    try { await api(`${exBase}/${r.id}/decline`, { method: 'POST', body: JSON.stringify({ reason: why.trim() }) }); fresh(); flash('Declined. They’ve been told.'); render(); } catch (e) { flash(e.message, 'bad'); }
  };
  for (const b of main.querySelectorAll('[data-exrm]')) b.onclick = async () => {
    if (!confirm('End this exemption? It stays on the register as history.')) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/wwcc/exemptions/${b.dataset.exrm}/remove`, { method: 'POST', body: '{}' }); fresh(); flash('Exemption ended'); render(); } catch (e) { flash(e.message, 'bad'); }
  };
  document.getElementById('addex')?.addEventListener('click', () => exemptionForm(w));
  document.getElementById('actcsv')?.addEventListener('click', async () => {
    if (!(await confirmDownload('the ACT staff list'))) return;
    try { const res = await api(`/org/${encodeURIComponent(orgId)}/wwcc/act.csv`); const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.download = `${currentOrg().name} ACT WWVP staff list.csv`; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { flash(e.message, 'bad'); }
  });
}
function exRow(e, past = false) {
  return `<li><div class="orow">${orb(past ? 'none' : 'info', 26)}<div class="grow"><div class="title">${esc(e.name)}${e.left ? ' <span class="meta">(left)</span>' : ''}</div>
    <div class="meta">${esc(e.reasonWord)}${e.state ? ` · ${esc(e.state)}` : ''} · from ${dmy(e.startDate)}${e.endDate ? ` to ${dmy(e.endDate)}` : ', no end date'}</div>
    ${e.note ? `<div class="meta">${esc(e.note)}</div>` : ''}</div>${!past && canManage() ? `<button class="link small" data-exrm="${esc(e.id)}">End</button>` : ''}</div></li>`;
}
function stepForm(mid, step, name) {
  const words = { qld_delinked: 'Delinked in the Organisation Portal', vic_checked: 'Status checked', tas_checked: 'Checked with RWVP', vic_connect: 'Recorded in WWC Connect', tas_added: 'Added to their RWVP', tas_removed: 'Removed from their RWVP', nsw_verified: 'Verified with the OCG', act_verified: 'Confirmed with Access Canberra', nt_checked: 'Checked on Territory Services', sa_verified: 'Verified in the SA portal', sa_interest: 'Interest registered in the SA portal' };
  const d = modal(`<div class="meta">${esc(name)}</div><h2>${esc(words[step])}</h2>
    <label class="field">Date it was done<input type="date" id="st-on" value="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}" max="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}"></label>
    ${step === 'sa_verified' ? '<label class="field">Certificate of Interrogation <span class="meta">(required)</span><input type="file" id="st-file" accept="application/pdf,image/*"><small class="muted">Generate it in the Screening SA organisation portal and upload the PDF. Sighting their outcome email isn’t enough. SportsVIA then checks it matches their SRN, name and date of birth before the step counts as done.</small></label>' : ''}
    <label class="field">Note (optional)<input id="st-note" maxlength="300" placeholder="e.g. reference number, or who did it"></label>
    <button class="btn block" id="st-save" style="margin-top:8px">Save</button>`);
  d.querySelector('#st-save').onclick = async (ev) => {
    ev.currentTarget.disabled = true;
    const file = d.querySelector('#st-file')?.files[0];
    let body;
    if (step === 'sa_verified') { body = new FormData(); body.set('membershipId', mid); body.set('step', step); body.set('doneOn', d.querySelector('#st-on').value); body.set('note', d.querySelector('#st-note').value); if (file) body.set('file', file); }
    else body = JSON.stringify({ membershipId: mid, step, doneOn: d.querySelector('#st-on').value, note: d.querySelector('#st-note').value });
    try { await api(`/org/${encodeURIComponent(orgId)}/wwcc/steps`, { method: 'POST', body });
      fresh(); closeDrawer(); flash('Saved'); render(); } catch (e) { flash(e.message, 'bad'); ev.currentTarget.disabled = false; }
  };
}
function exemptionForm(w) {
  const people = (cache.members || []).filter((m) => m.status === 'active').sort((a, b) => a.name.localeCompare(b.name));
  const d = modal(`<div class="meta">Exemptions register</div><h2>Add an exemption</h2>
    <label class="field">Person<select id="ex-m"><option value="">Choose a person</option>${people.map((m) => `<option value="${esc(m.membershipId)}">${esc(m.name)}</option>`).join('')}</select></label>
    <label class="field">Why they’re exempt<select id="ex-r">${w.reasons.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
    <label class="field">State <span class="meta">(optional)</span><select id="ex-s"><option value="">Wherever their roles are</option>${w.states.map((st) => `<option>${st}</option>`).join('')}</select></label>
    <div class="dates-row"><label class="field">From<input type="date" id="ex-from" value="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}"></label><label class="field">Until <span class="meta">(optional)</span><input type="date" id="ex-to"></label></div>
    <label class="field">Notes<input id="ex-note" maxlength="500" placeholder="e.g. their child is in the squad; only at Saturday carnivals"></label>
    <div class="doc-note">${svg('warn', 16, 2.2)}<p><b>Check the exemption really applies.</b> Each state has its own exemptions. In Queensland and Tasmania they never cover overnight camps or close personal care, and someone with a negative notice in any state can’t use one. The <a href="https://claude.ai/artifact/Y64rhfTCgiUYxcxq2VfgVb" target="_blank" rel="noopener">national rules guide</a> lists each state’s rules.</p></div>
    <button class="btn block" id="ex-save">Add to the register</button>`);
  d.querySelector('#ex-save').onclick = async (ev) => {
    const body = { membershipId: d.querySelector('#ex-m').value, reason: d.querySelector('#ex-r').value, state: d.querySelector('#ex-s').value || null,
      startDate: d.querySelector('#ex-from').value, endDate: d.querySelector('#ex-to').value || null, note: d.querySelector('#ex-note').value };
    if (!body.membershipId) return flash('Choose a person', 'bad');
    ev.currentTarget.disabled = true;
    try { await api(`/org/${encodeURIComponent(orgId)}/wwcc/exemptions`, { method: 'POST', body: JSON.stringify(body) }); fresh(); closeDrawer(); flash('Added to the exemptions register'); render(); }
    catch (e) { flash(e.message, 'bad'); ev.currentTarget.disabled = false; }
  };
}

const BC_PORTAL = 'https://orgportal.bluecard.qld.gov.au/';
const BC_LINKING = 'https://www.qld.gov.au/jobs/blue-card/organisations/linking-requirements-for-organisations';
const BC_CHECKER = 'https://www.qld.gov.au/law/laws-regulated-industries-and-accountability/queensland-laws-and-regulations/regulated-industries-and-licensing/blue-card/organisations/valid';
// South Australia's Screening Unit organisation portal: what it is and how SportsVIA fits in
const SA_REGISTER = 'https://organisationregistration.workerscreening.sa.gov.au/';
const SA_PORTAL = 'https://organisation.workerscreening.sa.gov.au';
const SA_OBLIGATIONS = 'https://www.sa.gov.au/topics/rights-and-law/rights-and-responsibilities/screening-checks/screening-wwcc/for-organisations/your-obligations-and-responsibilities';
function saPortalInfo() {
  modal(`<h2>The Screening SA organisation portal</h2>
    <div class="bc-info">
      <h3>What it is</h3>
      <p>South Australia’s Screening Unit (Department of Human Services) runs an online <b>organisation portal</b>. South Australia has no card: each person has a <b>Screening Reference Number (SRN)</b>, and organisations use the portal to verify their check and follow it.</p>
      <h3>What South Australia asks of you</h3>
      <ul>
        <li><b>Register your organisation</b> with the Screening Unit and set up your organisation portal, with nominated users whose details you keep up to date.</li>
        <li><b>Verify each person before they start</b> in a prescribed position, by generating a <b>Certificate of Interrogation</b> in the portal. Sighting their outcome email isn’t enough.</li>
        <li><b>Register an interest</b> in each person, so the Screening Unit emails you if their check changes (for example, when it expires).</li>
        <li>Keep records of your prescribed positions and when you verified each person, make sure checks are renewed every 5 years, and remove anyone who is prohibited or whose check has expired from child-related work straight away.</li>
      </ul>
      <h3>How SportsVIA fits in</h3>
      <ul>
        <li>Record that your organisation is set up in the portal (once).</li>
        <li>For each person, <b>upload their Certificate of Interrogation</b>. SportsVIA checks it matches their SRN, name and date of birth. <b>They aren’t compliant until it’s verified</b>, and their page says they can’t work with children yet.</li>
        <li>Then mark that you’ve <b>registered an interest</b> in them. SportsVIA reminds you to verify again every 5 years.</li>
      </ul>
      <div class="bc-links">
        <a class="btn" href="${SA_PORTAL}" target="_blank" rel="noopener"><span class="desk-text">Open the organisation portal</span><span class="phone-text">Open portal</span></a>
        <a class="btn ghost" href="${SA_REGISTER}" target="_blank" rel="noopener">Register your organisation</a>
        <a class="btn ghost" href="${SA_OBLIGATIONS}" target="_blank" rel="noopener">Your obligations (sa.gov.au)</a>
      </div>
      <p class="small muted">General information only, not legal advice. Screening Unit enquiries: 1300 321 592.</p>
    </div>`, { wide: true });
}
// Recording that the organisation is registered with the Screening Unit and has its organisation portal
function saPortalForm() {
  const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
  const d = modal(`<h2>Your Screening SA organisation portal</h2>
    <p class="muted small">Do this once: register your organisation with the Screening Unit, and set up your organisation portal with the people who’ll verify checks.</p>
    <div class="bc-links" style="margin:0 0 12px"><a class="btn ghost sm" href="${SA_REGISTER}" target="_blank" rel="noopener">Register your organisation</a><a class="btn ghost sm" href="${SA_PORTAL}" target="_blank" rel="noopener">Open the portal</a></div>
    <form class="stack" id="spf"><label class="field">Set up on<input type="date" name="on" value="${today}" max="${today}" required></label>
      <label class="field">Organisation ID or reference <span class="hint">optional</span><input name="ref" maxlength="60" placeholder="As shown in the portal"></label>
      <button class="btn">Mark as set up</button></form>`);
  d.querySelector('#spf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/org/${encodeURIComponent(orgId)}/wwcc/sa-portal`, { method: 'POST', body: JSON.stringify({ on: f.on.value, ref: f.ref.value }) }); fresh(); flash('Recorded'); closeDrawer(); render(); }
    catch (x) { flash(x.message, 'bad'); }
  };
}
function blueCardInfo() {
  modal(`<h2>The Blue Card Organisation Portal</h2>
    <div class="bc-info">
      <h3>What it is</h3>
      <p>The Queensland Government’s Blue Card Services runs an online <b>Organisation Portal</b>. Organisations use it to <b>link</b> the people who work or volunteer with them, de-link people when they leave, and see notices about their cards.</p>
      <h3>Why it’s required in Queensland</h3>
      <p>Under Queensland’s blue card laws, an organisation that provides regulated child-related services must link each blue card holder or applicant <b>before they start</b>: <b>No card. No link. No start.</b></p>
      <p>The Queensland Police Service checks every card holder every day. If a card is suspended or cancelled, Blue Card Services tells <b>every organisation linked to that person</b>. If you haven’t linked someone, you won’t be told.</p>
      <p>It’s an offence to let someone do regulated work while their blue card is suspended or cancelled, and penalties are significant. When someone stops working with you, you must de-link them.</p>
      <h3>How SportsVIA fits in</h3>
      <p>SportsVIA can’t see Blue Card Services’ notices, so:</p>
      <ul>
        <li>Once you’ve linked someone in the portal, mark them as <b>linked</b> here. Their Blue Card only counts as compliant once it’s linked.</li>
        <li>If you get a suspension or cancellation notice, <b>record it</b> under Working with Children › Queensland blue cards. They become non-compliant straight away, and your admins and SportsVIA are emailed.</li>
        <li>SportsVIA checks each Blue Card on the official validity checker before verifying it.</li>
      </ul>
      <div class="bc-links">
        <a class="btn" href="${BC_PORTAL}" target="_blank" rel="noopener"><span class="desk-text">Open the Organisation Portal</span><span class="phone-text">Open portal</span></a>
        <a class="btn ghost" href="${BC_LINKING}" target="_blank" rel="noopener">Linking requirements (qld.gov.au)</a>
        <a class="btn ghost" href="${BC_CHECKER}" target="_blank" rel="noopener">Check a card’s validity</a>
      </div>
      <p class="small muted">General information only, not legal advice. Your organisation’s nominated representative can register for the portal through Blue Card Services.</p>
    </div>`, { wide: true });
}
function bcStatus(x) {
  if (x.notice) return pill('bad', `${x.notice.kind === 'suspended' ? 'Suspended' : 'Cancelled'} · ${dmy(x.notice.noticeDate)}`);
  if (!x.card) return pill('none', 'No card uploaded yet');
  if (x.linkedOn) return pill('ok', `Linked · ${dmy(x.linkedOn)}${x.linkedBy ? ` · ${x.linkedBy}` : ''}`);
  return pill('warn', 'Not linked yet');
}
// Queensland blue card actions (link, record a notice, close a notice), used on the Working with Children page
function bindBlueCardActions() {
  const base = `/org/${encodeURIComponent(orgId)}/bluecard`;
  const after = (msg) => { fresh(); flash(msg); render(); };
  const info = document.getElementById('bcinfo'); if (info) info.onclick = blueCardInfo;
  for (const b of document.querySelectorAll('[data-link]')) b.onclick = () => {
    const d = modal(`<h2>Mark ${esc(b.dataset.name)} as linked</h2>
      <p class="muted small">Only do this once you’ve linked them to ${esc(currentOrg().name)} in the <a href="${BC_PORTAL}" target="_blank" rel="noopener">Blue Card Organisation Portal</a>. <button type="button" class="link bc-why">What’s this?</button></p>
      <form id="lf"><label class="field">Date linked in the portal<input type="date" name="d" required max="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}" value="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}"></label>
      <button class="btn block">Mark as linked</button><div id="lo"></div></form>`);
    d.querySelector('.bc-why').onclick = blueCardInfo;
    d.querySelector('#lf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`${base}/${encodeURIComponent(b.dataset.link)}/link`, { method: 'POST', body: JSON.stringify({ linkedOn: e.target.d.value }) }); closeDrawer(); after('Marked as linked'); }
      catch (x) { d.querySelector('#lo').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
    };
  };
  for (const b of document.querySelectorAll('[data-delink]')) b.onclick = async () => {
    if (!(await confirmBox('Mark as de-linked?', 'Only do this once you’ve de-linked them in the Blue Card Organisation Portal.', 'De-linked'))) return;
    try { await api(`${base}/${encodeURIComponent(b.dataset.delink)}/link`, { method: 'DELETE' }); after('Marked as de-linked'); } catch (x) { flash(x.message, 'bad'); }
  };
  for (const b of document.querySelectorAll('[data-notice]')) b.onclick = () => {
    const st = b.dataset.state || 'QLD', qld = st === 'QLD', what = qld ? 'Blue Card' : `${STATE_NAME[st] || st} Working with Children Check`;
    const d = modal(`<h2>Record a ${qld ? 'Blue Card notice' : 'notice or cancellation'}</h2>
      <p class="muted small">Use this when ${qld ? 'Blue Card Services' : `${esc(STATE_NAME[st] || st)}`} tells you ${esc(b.dataset.name)}’s ${esc(what)} has been suspended or cancelled. They’ll show as non-compliant straight away, and your admins and SportsVIA will be emailed. Only your organisation’s admins, SportsVIA and ${esc(b.dataset.name.split(' ')[0])} can see this.</p>
      <form id="nf2">
        <div class="seg"><label><input type="radio" name="k" value="suspended" required> Suspended</label><label><input type="radio" name="k" value="cancelled"> Cancelled</label></div>
        <label class="field">Date on the notice<input type="date" name="d" required max="${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}"></label>
        <label class="field">Note <span class="hint">optional, e.g. notice reference</span><input name="n" maxlength="300"></label>
        <p class="small"><b>They must not do child-related work${qld ? '' : ` in ${esc(STATE_NAME[st] || st)}`}</b> while their check is suspended or cancelled.</p>
        <button class="btn danger block">Record notice and alert admins</button><div id="no"></div></form>`);
    d.querySelector('#nf2').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        const r = await api(`${base}/${encodeURIComponent(b.dataset.notice)}/notice`, { method: 'POST', body: JSON.stringify({ kind: f.k.value, noticeDate: f.d.value, note: f.n.value, state: st }) }).then((x) => x.json());
        closeDrawer(); after(r.emailReady ? `Recorded. ${r.alerted} ${r.alerted === 1 ? 'person' : 'people'} emailed.` : 'Recorded. Alert emails will send once email is switched on.');
      } catch (x) { d.querySelector('#no').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
    };
  };
  for (const b of document.querySelectorAll('[data-clear]')) b.onclick = () => {
    const susp = b.dataset.kind === 'suspended';
    const d = modal(`<h2>${susp ? 'Close this suspension' : 'Correct this notice'}</h2>
      <form id="cf"><div class="seg col">
        ${susp ? '<label><input type="radio" name="r" value="ended" required> Blue Card Services ended the suspension (card continued)</label>' : '<p class="small">A cancelled card doesn’t come back: they’ll need to apply for a new one. Only close this if it was recorded by mistake.</p>'}
        <label><input type="radio" name="r" value="error" ${susp ? '' : 'checked'} required> It was recorded by mistake</label></div>
        <label class="field">Note <span class="hint">optional</span><input name="n" maxlength="300"></label>
        <button class="btn block">Close notice</button><div id="co"></div></form>`);
    d.querySelector('#cf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`${base}/notices/${encodeURIComponent(b.dataset.clear)}/clear`, { method: 'POST', body: JSON.stringify({ reason: e.target.r.value, note: e.target.n.value }) }); closeDrawer(); after('Notice closed'); }
      catch (x) { d.querySelector('#co').innerHTML = `<div class="error">${esc(x.message)}</div>`; }
    };
  };
}

// ------------------------------------------------------------ members
const mfilter = { text: '', status: 'all', place: '' };
// Members: expired and expiring qualifications, so everything about people is on one page.
// Four tiles (expired, next 30, 31–60, 61–90 days); tap one to list who and what, filter by qualification.
let xband = null, xqual = '', xtext = '';
const XBANDS = [['expired', 'Expired', (d) => d < 0], ['30', 'Next 30 days', (d) => d >= 0 && d <= 30], ['60', '31 to 60 days', (d) => d > 30 && d <= 60], ['90', '61 to 90 days', (d) => d > 60 && d <= 90]];
function expiryPanelHtml(members) {
  const all = expiryItems(members);
  if (!all.length) return '';
  return `<section class="glass panel xpanel"><div class="xp-head"><h2>Expiring and expired</h2><a class="small" href="#/reports?sheets=1">Spreadsheet ›</a></div>
    <div class="xp-tiles" role="tablist">${XBANDS.map(([id, label, f]) => { const n = all.filter((x) => f(x.days)).length;
      return `<button type="button" role="tab" class="xp-tile ${id === 'expired' ? (n ? 't-bad' : '') : id === '30' && n ? 't-warn' : ''} ${xband === id ? 'on' : ''}" data-xb="${id}" aria-selected="${xband === id}"><b>${n}</b><span>${label}</span></button>`; }).join('')}</div>
    <div id="xpbody"></div></section>`;
}
function bindExpiryPanel(members) {
  const panel = document.querySelector('.xpanel');
  if (!panel) return;
  const all = expiryItems(members);
  const body = panel.querySelector('#xpbody');
  const draw = () => {
    panel.querySelectorAll('[data-xb]').forEach((b) => { b.classList.toggle('on', b.dataset.xb === xband); b.setAttribute('aria-selected', b.dataset.xb === xband); });
    if (!xband) { body.innerHTML = '<p class="small muted xp-tip">Tap a box to see who and what.</p>'; return; }
    const band = XBANDS.find((x) => x[0] === xband);
    const quals = [...new Set(all.filter((x) => band[2](x.days)).map((x) => x.label))].sort();
    if (xqual && !quals.includes(xqual)) xqual = '';
    const t = xtext.trim().toLowerCase();
    const rows = all.filter((x) => band[2](x.days) && (!xqual || x.label === xqual) && (!t || `${x.m.name} ${x.m.email} ${x.label} ${x.roles.join(' ')}`.toLowerCase().includes(t)));
    if (band[0] === 'expired') rows.reverse(); // most recently expired first
    body.innerHTML = `<div class="tools xp-tools">${quals.length > 1 ? `<select id="xpq" aria-label="Qualification"><option value="">All qualifications (${quals.length})</option>${quals.map((q) => `<option ${xqual === q ? 'selected' : ''}>${esc(q)}</option>`).join('')}</select>` : ''}
        <input type="search" id="xpt" placeholder="Search name or role" value="${esc(xtext)}" aria-label="Search"></div>
      <ul class="olist">${rows.map((x) => `<li><button class="orow" data-m="${esc(x.m.membershipId)}"><div class="xdate ${x.days < 0 ? 'bad' : x.days <= 30 ? 'warn' : ''}"><b>${dmy(x.expires)}</b><span>${x.days < 0 ? `${-x.days} day${x.days === -1 ? '' : 's'} ago` : x.days === 0 ? 'today' : `in ${x.days} day${x.days === 1 ? '' : 's'}`}</span></div>
        <div class="grow"><div class="title">${esc(x.m.name)}</div><div class="meta">${esc(x.label)} · ${esc([...new Set(x.roles)].join(', '))}</div></div><span class="org-status-go">›</span></button></li>`).join('') || '<li class="small muted" style="padding:12px 8px">No one matches.</li>'}</ul>`;
    body.querySelector('#xpq')?.addEventListener('change', (e) => { xqual = e.target.value; draw(); });
    const st = body.querySelector('#xpt'); st.oninput = () => { xtext = st.value; const pos = st.selectionStart; draw(); const n = body.querySelector('#xpt'); n.focus(); n.setSelectionRange(pos, pos); };
    body.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => openMember(members, b.dataset.m));
  };
  panel.querySelectorAll('[data-xb]').forEach((b) => b.onclick = () => { xband = xband === b.dataset.xb ? null : b.dataset.xb; draw(); });
  draw();
}
function drawMembers(members) {
  const t = mfilter.text.toLowerCase();
  const list = members.filter((m) => (!t || (m.name || '').toLowerCase().includes(t) || m.email.includes(t) || (m.roles || []).some((r) => r.positionName.toLowerCase().includes(t)))
    && (mfilter.status === 'all' || (mfilter.status === 'invited' ? m.status === 'invited' : mfilter.status === 'not' ? needsAction(m) : mfilter.status === 'checking' ? withSportsVIA(m) : mfilter.status === 'starting' ? (m.roles || []).some((r) => !r.ended && r.upcoming) : ['cleared', 'cleared_due_soon'].includes(m.overall)))
    && (!mfilter.place || (() => { const ids = subtreeIds(mfilter.place); return (m.roles || []).some((r) => ids.has(r.unitId)) || (m.invitedTo || []).some((x) => ids.has(x.unitId)); })()));
  const main = document.querySelector('main');
  if (!members.length) {
    const noRoles = !(cache.positions || []).length;
    main.innerHTML = `<div class="page-head"><h1>Members</h1></div>
      <section class="glass panel insp-empty">${emptyArt('users')}<h2>Invite your first people</h2>
        <p class="muted">Each person gets an invitation, accepts on their phone and adds their qualifications in their free SportsVIA Passport. You’ll see who’s compliant for their role straight away. Someone starting later? Give them a start date and they won’t count against your compliance until then.</p>
        ${canManage() ? `<div class="row-btns" style="justify-content:center"><button class="btn" id="invite">Invite someone</button><button class="btn ghost" id="bulkinv">Invite from a spreadsheet</button></div>` : ''}
        ${canManage() && noRoles ? '<p class="small muted" style="margin-top:12px">Tip: <a href="#/roles">set up your roles</a> first, so you can choose each person’s role when you invite them.</p>' : ''}</section>`;
    document.getElementById('invite')?.addEventListener('click', inviteForm);
    document.getElementById('bulkinv')?.addEventListener('click', bulkInviteForm);
    return;
  }
  main.innerHTML = `
    <div class="page-head"><h1>Members</h1><div class="head-btns"><a class="btn ghost phone-only wwcc-full" href="#/wwcc">Working with Children</a>${canManage() ? '<button class="btn ghost" id="bulkinv">Invite from a spreadsheet</button><button class="btn" id="invite">Invite someone</button>' : ''}</div></div>
    ${(() => { const act = members.filter((m) => m.status === 'active' && (m.roles || []).some((r) => !r.ended)), inv = members.filter((m) => m.status === 'invited').length;
      const start = act.filter((m) => (m.roles || []).filter((r) => !r.ended).every((r) => r.upcoming)).length, norole = members.filter((m) => m.status === 'active').length - act.length;
      return `<section class="glass panel mcount"><div class="mc-main"><b>${act.length}</b><span><span class="mc-l">active member${act.length === 1 ? '' : 's'}</span><span class="meta">Linked with a current role${start ? `, including ${start} starting soon` : ''}.${isOrgAdmin() ? ' <a href="#/billing">This is what you’re billed for</a>.' : ''}</span></span></div>
        <div class="mc-side">${inv ? `<span><b>${inv}</b> invited</span>` : ''}${norole ? `<span><b>${norole}</b> with no current role</span>` : ''}</div></section>`; })()}
    ${leaversBanner()}
    ${expiryPanelHtml(members)}
    <div class="tools" style="margin-top:0">
      <input type="search" id="mtext" placeholder="Search name, email or role" value="${esc(mfilter.text)}" aria-label="Search members">
      <select id="mstatus" aria-label="Show">
        ${[['all', 'Everyone'], ['not', 'Non-compliant'], ['checking', 'Being checked by SportsVIA'], ['ok', 'Compliant'], ['starting', 'Starting soon'], ['invited', 'Invited']].map(([v, l]) => `<option value="${v}" ${mfilter.status === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      ${cache.units?.units.length ? `<select id="mplace" aria-label="Place"><option value="">All places</option>${(cache.units.units).filter((u) => !u.archived).sort((a, b) => a.path.localeCompare(b.path)).map((u) => `<option value="${esc(u.id)}" ${mfilter.place === u.id ? 'selected' : ''}>${esc(u.path)}</option>`).join('')}</select>` : ''}
    </div>
    ${canManage() ? `<div class="bulkbar glass mbulk" id="mbulk" hidden><span class="bn"></span><span class="grow"></span>
      <button class="btn ghost sm" id="bclear">Clear</button><button class="btn sm" id="bremind">Send reminder</button><button class="btn sm" id="brole">Add a role</button><button class="btn sm" id="bend">End a role</button><button class="btn sm ghost" id="binsp">Site inspections…</button>
      ${isOrgAdmin() ? '<button class="btn sm danger" id="bremove">Remove</button>' : ''}</div>` : ''}
    <section class="glass panel" style="padding:6px 8px">
      <table class="otable mtable"><thead><tr>${canManage() ? `<th class="msel-cell"><input type="checkbox" id="mselall" aria-label="Select everyone shown"></th>` : ''}<th>Name</th><th>Roles</th><th>Compliance</th><th class="hide-sm">Contact</th></tr></thead><tbody>
      ${list.map((m) => {
        const [tone, label] = memberPill(m);
        return `<tr data-m="${esc(m.membershipId)}" tabindex="0">${canManage() ? `<td class="msel-cell"><input type="checkbox" class="msel" value="${esc(m.membershipId)}" ${msel.has(m.membershipId) ? 'checked' : ''} aria-label="Select ${esc(m.name || m.email)}"></td>` : ''}<td class="c-name"><div class="m-name"><span class="m-av t-${tone}">${esc(initialsOf(m.name || m.email))}</span><div><div class="title">${esc(m.name || m.email)}</div>${m.publicId || (m.status === 'active' && m.inspections === false) ? `<div class="meta">${esc(m.publicId || '')}${m.status === 'active' && m.inspections === false ? ' · <span class="insp-off">inspections off</span>' : ''}</div>` : ''}</div></div></td>
          <td class="c-roles">${m.status === 'invited' ? `<span class="meta">Waiting for them to accept${(m.invitedTo || []).length ? ': ' + esc(m.invitedTo.map((x) => x.positionName + (x.place ? ` at ${x.place}` : '')).join(', ')) : ''}</span>` : (m.roles.filter((r) => !r.ended).map((r) => `<div class="rl">${orb(roleTone(r)[0], 14)}<span>${esc(r.positionName)}${r.place ? `<span class="meta"> · ${esc(r.place)}</span>` : ''}</span></div>`).join('') || '<span class="meta">No role</span>')}</td>
          <td class="c-comp">${orbLabel(tone, label)}</td><td class="hide-sm"><div class="meta">${esc(m.email)}</div>${m.phone ? `<div class="meta">${esc(m.phone)}</div>` : ''}</td></tr>`;
      }).join('') || `<tr><td colspan="5" class="muted small" style="padding:18px">${members.length ? 'No one matches.' : 'No members yet. Invite someone to get started.'}</td></tr>`}
      </tbody></table>
    </section>
    <details class="glass panel inactive-box" id="inactive" ${inactiveOpen ? 'open' : ''}><summary><h2>Not active</h2><span class="meta" id="inactn">People who’ve left, declined, or have no current role</span><span class="org-status-go">›</span></summary>
      <div id="inactbody"><p class="small muted">Loading…</p></div></details>`;
  const ib = document.getElementById('inactive');
  ib.ontoggle = () => { inactiveOpen = ib.open; };
  drawInactive(members);
  const mt = document.getElementById('mtext');
  mt.oninput = () => { mfilter.text = mt.value; const pos = mt.selectionStart; drawMembers(members); const n = document.getElementById('mtext'); n.focus(); n.setSelectionRange(pos, pos); };
  document.getElementById('mstatus').onchange = (e) => { mfilter.status = e.target.value; drawMembers(members); };
  const mp = document.getElementById('mplace'); if (mp) mp.onchange = (e) => { mfilter.place = e.target.value; drawMembers(members); };
  document.getElementById('invite')?.addEventListener('click', inviteForm);
  document.getElementById('bulkinv')?.addEventListener('click', bulkInviteForm);
  for (const tr of main.querySelectorAll('tr[data-m]')) {
    const open = () => openMember(members, tr.dataset.m);
    tr.onclick = (e) => { if (e.target.closest('.msel-cell')) return; open(); };
    tr.onkeydown = (e) => { if (e.key === 'Enter' && !e.target.closest('.msel-cell')) open(); };
  }
  bindBulk(members);
  bindExpiryPanel(members);
}
// Not active: left or removed (records kept 7 years), declined invitations, linked with no current role
let inactiveOpen = false;
async function drawInactive(members) {
  const box = document.getElementById('inactbody'); if (!box) return;
  let d;
  try { d = cache.inactive || (cache.inactive = await (await api(`/org/${encodeURIComponent(orgId)}/members/inactive`)).json()); }
  catch { box.innerHTML = '<p class="small muted">Couldn’t load the list.</p>'; return; }
  const n = d.left.length + d.declined.length + d.noRole.length;
  document.getElementById('inactn').textContent = n ? `${n} ${n === 1 ? 'person' : 'people'} · left, declined, or no current role` : 'No one';
  const row = (x, meta, act) => `<li><div class="orow"><span class="inact-av">${esc((x.name || x.email).slice(0, 1).toUpperCase())}</span><div class="grow"><div class="title">${esc(x.name || x.email)}</div>
    <div class="meta">${esc(meta)}</div></div>${act}</div></li>`;
  const again = (x) => canManage() ? `<button class="btn ghost sm" data-again="${esc(x.membershipId)}">Invite again</button>` : '';
  const group = (title, help, list) => list ? `<div class="inact-group"><div class="label">${title}</div><p class="small muted" style="margin:2px 0 6px">${help}</p><ul class="olist">${list}</ul></div>` : '';
  box.innerHTML = n ? `
    ${group('No current role', 'Still linked, but none of their roles here are current. Add a role, or remove them if they’ve finished.', d.noRole.map((x) => row(x, [x.email, x.lastRole ? `Last role: ${x.lastRole}` : 'Never had a role'].filter(Boolean).join(' · '), `<button class="btn ghost sm" data-open="${esc(x.membershipId)}">Open</button>`)).join(''))}
    ${group('Left or removed', 'Open someone to see the roles they held and the qualifications you reviewed. These are kept for 7 years after they finish, then deleted.', d.left.map((x) => row(x, [x.how === 'left' ? 'Unlinked themselves' : 'Removed', x.endedAt ? dmy(x.endedAt.slice(0, 10)) : '', x.roles.join(', '), x.keptUntil ? `kept until ${dmy(x.keptUntil)}` : ''].filter(Boolean).join(' · '), `<a class="btn ghost sm" href="#/person?left=${encodeURIComponent(x.membershipId)}">Records</a>${again(x)}`)).join(''))}
    ${group('Declined invitations', 'They chose not to link with you.', d.declined.map((x) => row(x, [x.email, x.at ? `Declined ${dmy(x.at.slice(0, 10))}` : ''].filter(Boolean).join(' · '), again(x))).join(''))}`
    : '<p class="small muted">No one. People who leave, are removed, decline an invitation or have no current role show here.</p>';
  for (const b of box.querySelectorAll('[data-open]')) b.onclick = () => openMember(members, b.dataset.open);
  for (const b of box.querySelectorAll('[data-again]')) b.onclick = () => { const x = [...d.left, ...d.declined].find((y) => y.membershipId === b.dataset.again); inviteForm({ email: x.email, name: x.name }); };
}
// Opening someone: their own page (invitations open a small pop-up)
function openMember(members, id) {
  const m = members.find((x) => x.membershipId === id);
  if (!m) return;
  if (m.status === 'invited') return memberDrawer(m);
  location.hash = '#/person?m=' + encodeURIComponent(id);
}
function bindMemberButtons(members) {
  for (const b of document.querySelectorAll('[data-m]')) b.onclick = () => openMember(members, b.dataset.m);
}
function positionPicker(positions, taken = []) {
  const depts = {};
  for (const p of positions) if (!taken.includes(p.id)) (depts[p.department || 'Other'] ||= []).push(p);
  return `<input type="search" class="psearch" placeholder="Search roles" aria-label="Search roles">
    <div class="picklist" style="max-height:320px">${Object.entries(depts).map(([d, ps]) => `<div class="dept"><div class="label" style="margin:10px 8px 4px">${esc(d)}</div>
      ${ps.map((p) => `<label class="opt" data-name="${esc(p.name.toLowerCase())}"><input type="checkbox" value="${esc(p.id)}"><div class="grow"><div class="title">${esc(p.name)}</div>
        <div class="meta">${p.requirements.filter((r) => r.level === 'mandatory').length} required qualifications</div></div></label>`).join('')}</div>`).join('')}</div>`;
}
function bindPicker(root) {
  const s = root.querySelector('.psearch');
  s.oninput = () => {
    const t = s.value.toLowerCase();
    for (const o of root.querySelectorAll('.opt')) o.hidden = t && !o.dataset.name.includes(t);
    for (const d of root.querySelectorAll('.dept')) d.hidden = ![...d.querySelectorAll('.opt')].some((o) => !o.hidden);
  };
}
function inviteForm(prefill = {}) {
  if (prefill.email) setTimeout(() => { const f = document.getElementById('inv'); if (f) { f.querySelector('[name=email]').value = prefill.email; if (prefill.name) f.querySelector('[name=name]').value = prefill.name; } }, 0);
  const d = modal(`<h2>${prefill.email ? 'Invite them again' : 'Invite someone'}</h2>
    <p class="muted small">They’ll see the invitation in their SportsVIA Passport and choose whether to accept. Once they do, you’ll see the qualifications their roles need.</p>
    <form id="inv">
      <label class="field">Email address<input type="email" name="email" required autocomplete="off" placeholder="name@example.com"></label>
      <label class="field">Name <span class="meta">(optional, shown until they sign up)</span><input name="name" autocomplete="off" maxlength="100"></label>
      ${cache.units?.units.length || !orgLevel() ? `<label class="field">Where<select name="place">${placeOptions(currentOrg().unitId)}</select></label>` : ''}
      <div class="label" style="margin-top:16px">Roles</div>${positionPicker(cache.positions)}
      <div style="margin-top:14px">${datesFields('inv')}</div>
      <button class="btn block" style="margin-top:16px">Send invitation</button><div id="iout"></div>
    </form>`);
  bindPicker(d);
  const f = d.querySelector('#inv');
  f.email.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const positionIds = [...f.querySelectorAll('.opt input:checked')].map((c) => c.value);
    try {
      const res = await (await api(`/org/${encodeURIComponent(orgId)}/invitations`, { method: 'POST', body: JSON.stringify({ email: f.email.value, name: f.name.value, positionIds, unitId: f.place?.value || null, ...datesFrom(d, 'inv') }) })).json();
      fresh();
      if (res.added) { flash('They’re already linked to your organisation, so the roles were added straight away'); render(); return; }
      render();
      // Show the link to share, so they hear about it even before email is set up
      inviteLinkBox({ url: res.inviteUrl, email: f.email.value.trim().toLowerCase(), name: f.name.value.trim(), accountExists: res.accountExists, emailReady: res.emailReady }, true);
    } catch (err) { d.querySelector('#iout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
// ---------------------------------------------------------------- invite from a spreadsheet
// Reads CSV, or cells copied straight from Excel / Google Sheets (tab-separated)
function parseTable(text) {
  text = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const firstLine = text.split('\n', 1)[0];
  const sep = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function bulkRowsFrom(table) {
  if (!table.length) return { error: 'There’s nothing in that file' };
  const head = table[0].map(normName);
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const ci = { email: col('email', 'email address', 'e mail'), name: col('name', 'full name'), first: col('first name', 'given name', 'first'),
    last: col('last name', 'family name', 'surname', 'last'), role: col('role', 'roles', 'position', 'positions'), place: col('place', 'where', 'site', 'location', 'club', 'sport') };
  if (ci.email < 0) return { error: 'We couldn’t find an “Email” column. Start from the template, or make the first row the column names.' };
  const positions = cache.positions || [];
  const byName = new Map(positions.map((p) => [normName(p.name), p]));
  const units = (cache.units?.units || []).filter((u) => !u.archived);
  const unitBy = new Map();
  for (const u of units) { unitBy.set(normName(u.path), u); if (!unitBy.has(normName(u.name))) unitBy.set(normName(u.name), u); }
  const myScope = currentOrg().unitId;
  const inScope = (id) => !myScope || subtreeIds(myScope).has(id);
  const out = [], seen = new Set();
  for (const [i, r] of table.slice(1).entries()) {
    const email = (r[ci.email] || '').toLowerCase();
    const name = ci.name >= 0 ? r[ci.name] : [r[ci.first], r[ci.last]].filter(Boolean).join(' ');
    const roleText = ci.role >= 0 ? r[ci.role] || '' : '';
    const placeText = ci.place >= 0 ? r[ci.place] || '' : '';
    const row = { line: i + 2, email, name: name || '', roleText, placeText, positionIds: [], unitId: null, problems: [] };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) row.problems.push(email ? 'Email doesn’t look right' : 'No email');
    else if (seen.has(email)) row.problems.push('Listed twice');
    seen.add(email);
    for (const part of roleText.split(/[;|\n]+/).map((x) => x.trim()).filter(Boolean)) {
      const p = byName.get(normName(part));
      if (p) row.positionIds.push(p.id); else row.problems.push(`No role called “${part}”`);
    }
    if (!roleText && !orgLevel()) row.problems.push('Needs a role');
    if (placeText) {
      const u = unitBy.get(normName(placeText)) || unitBy.get(normName(placeText.replace(/\s*[>/]\s*/g, ' › ')));
      if (!u) row.problems.push(`No place called “${placeText}”`);
      else if (!inScope(u.id)) row.problems.push('Outside the part you look after');
      else row.unitId = u.id;
    } else if (!orgLevel()) row.unitId = myScope;
    const existing = (cache.members || []).find((m) => m.email === email);
    if (!row.problems.length && existing?.status === 'invited') row.note = 'Already invited (skipped)';
    else if (!row.problems.length && existing?.status === 'active') row.note = 'Already linked: roles will be added';
    out.push(row);
  }
  return { rows: out };
}
function templateCsv() {
  const roles = (cache.positions || []).slice(0, 2).map((p) => p.name);
  const place = (cache.units?.units || []).find((u) => !u.archived)?.path || '';
  const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [['Email', 'Name', 'Role', 'Place'], ['jordan.smith@example.com', 'Jordan Smith', roles[0] || '', place], ['sam.lee@example.com', 'Sam Lee', roles.join('; '), '']];
  return lines.map((l) => l.map(q).join(',')).join('\r\n') + '\r\n';
}
async function bulkInviteForm() {
  await load('members');
  const d = modal(`<h2>Invite from a spreadsheet</h2>
    <p class="muted small">One person per row, with columns <b>Email</b>, <b>Name</b>, <b>Role</b> and <b>Place</b>. Put more than one role in a cell with a semicolon between them. Leave Place blank for the whole organisation.</p>
    <p><a href="#" id="tpl" class="btn ghost small-btn">Download the template</a></p>
    <label class="field">Choose a file (CSV)<input type="file" id="bfile" accept=".csv,.txt,text/csv"></label>
    <label class="field">…or copy the cells from Excel or Google Sheets and paste them here<textarea id="bpaste" rows="5" placeholder="Email\tName\tRole\tPlace"></textarea></label>
    <p class="meta">Saving from Excel: File › Save a copy › CSV UTF-8.</p>
    <div id="bprev"></div>`, { wide: true });
  d.querySelector('#tpl').onclick = (e) => {
    e.preventDefault();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + templateCsv()], { type: 'text/csv' }));
    a.download = 'SportsVIA invite template.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const preview = (text) => {
    const box = d.querySelector('#bprev');
    const { rows, error } = bulkRowsFrom(parseTable(text));
    if (error) { box.innerHTML = `<div class="error">${esc(error)}</div>`; return; }
    if (rows.length > 500) { box.innerHTML = '<div class="error">Up to 500 people at a time, please. Split the file into smaller ones.</div>'; return; }
    const good = rows.filter((r) => !r.problems.length), bad = rows.length - good.length;
    const sendable = good.filter((r) => !r.note?.startsWith('Already invited'));
    const roleName = (id) => cache.positions.find((p) => p.id === id)?.name;
    const placeName = (id) => cache.units?.units.find((u) => u.id === id)?.path;
    box.innerHTML = `<div class="bsum"><b>${good.length}</b> ready${bad ? ` · <b class="bad">${bad}</b> need fixing (they won’t be invited)` : ''}</div>
      <div class="bwrap"><table class="otable btable"><thead><tr><th>Row</th><th>Person</th><th>Roles</th><th>Check</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.problems.length ? 'bbad' : ''}"><td class="meta">${r.line}</td><td><div>${esc(r.name || '—')}</div><div class="meta">${esc(r.email)}</div></td>
        <td>${r.positionIds.map((id) => esc(roleName(id))).join(', ') || '<span class="meta">No role</span>'}${r.unitId ? `<div class="meta">${esc(placeName(r.unitId))}</div>` : ''}</td>
        <td>${r.problems.length ? pill('bad', r.problems.join('. ')) : r.note ? pill('info', r.note) : pill('ok', 'Ready')}</td></tr>`).join('')}
      </tbody></table></div>
      ${sendable.length ? `<div style="margin-top:12px">${datesFields('bulk')}</div>` : ''}
      <button class="btn block" id="bsend" ${sendable.length ? '' : 'disabled'} style="margin-top:14px">${sendable.length ? `Invite ${sendable.length} ${sendable.length === 1 ? 'person' : 'people'}` : 'No one to invite yet'}</button>
      <div id="bout"></div>`;
    box.querySelector('#bsend').onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const res = await (await api(`/org/${encodeURIComponent(orgId)}/invitations/bulk`, { method: 'POST',
          body: JSON.stringify({ ...datesFrom(box, 'bulk'), rows: good.map((r) => ({ email: r.email, name: r.name, positionIds: r.positionIds, unitId: r.unitId })) }) })).json();
        fresh();
        const parts = [res.invited && `${res.invited} invited`, res.added && `${res.added} already linked, roles added`, res.skipped && `${res.skipped} skipped`, res.errors && `${res.errors} not sent`].filter(Boolean);
        const links = res.results.filter((x) => x.inviteUrl);
        box.innerHTML = `<div class="okbox"><b>Done.</b> ${esc(parts.join(' · '))}.${res.emailReady ? ' Everyone invited has been emailed.' : ' SportsVIA can’t send emails yet, so send each person their invite link by text or message. People who already have a passport see it in their app straight away.'}</div>
          ${links.length ? `<button class="btn ghost block" id="blinks" style="margin-top:10px">Download invite links (spreadsheet)</button>` : ''}
          ${res.results.filter((x) => x.status === 'error').map((x) => `<div class="meta">${esc(x.email)}: ${esc(x.reason)}</div>`).join('')}
          <button class="btn block" id="bdone" style="margin-top:14px">Back to members</button>`;
        box.querySelector('#bdone').onclick = () => { closeDrawer(); render(); };
        box.querySelector('#blinks')?.addEventListener('click', async () => {
          if (!(await confirmDownload('the invite links'))) return;
          let note = [];
          try { note = (await (await api(`/org/${encodeURIComponent(orgId)}/download-log`, { method: 'POST', body: JSON.stringify({ what: 'invite links spreadsheet', rows: links.length }) })).json()).note || []; } catch (e) { return flash(e.message, 'bad'); }
          const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
          const csv = [...note.map((r) => r.map(q).join(',')), 'Name,Email,Invite link,Message to send', ...links.map((x) => [x.name, x.email, x.inviteUrl, smsText({ name: x.name, url: x.inviteUrl })].map(q).join(','))].join('\r\n');
          const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
          a.download = `${currentOrg().name} - invite links.csv`; a.click();
        });
      } catch (err) { btn.disabled = false; btn.textContent = 'Try again'; box.querySelector('#bout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
    };
  };
  d.querySelector('#bfile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) { d.querySelector('#bprev').innerHTML = '<div class="error">That’s an Excel file. Save it as CSV first (File › Save a copy › CSV UTF-8), or copy the cells and paste them below.</div>'; return; }
    preview(await f.text());
  };
  let t; d.querySelector('#bpaste').oninput = (e) => { clearTimeout(t); t = setTimeout(() => preview(e.target.value), 250); };
}
// Sharing an invitation: the person's own link, to send by text, WhatsApp or email
function inviteLinkHtml(l) {
  const who = l.name || l.email;
  return `<div class="invlink">
    <div class="label">Their invite link</div>
    <p class="small muted" style="margin:6px 0 10px">${l.accountExists ? `${esc(who)} already has a SportsVIA Passport, so the invitation is waiting in their app.` : `${esc(who)} doesn’t have a SportsVIA Passport yet.`}
      ${l.emailReady ? 'We’ve emailed them too.' : 'SportsVIA can’t send emails yet, so send them this link by text or message.'} It opens a page explaining SportsVIA and who invited them.</p>
    <div class="invlink-row"><input readonly value="${esc(l.url)}" aria-label="Invite link"><button class="btn sm" data-copy>Copy</button></div>
    <div class="invlink-btns">${navigator.share ? '<button class="btn ghost sm" data-share>Share…</button>' : ''}
      <a class="btn ghost sm" href="sms:?&body=${encodeURIComponent(smsText(l))}">Text message</a>
      <a class="btn ghost sm" href="mailto:${encodeURIComponent(l.email)}?subject=${encodeURIComponent(`You’re invited to SportsVIA`)}&body=${encodeURIComponent(smsText(l))}">Email</a></div>
  </div>`;
}
const smsText = (l) => `Hi${l.name ? ' ' + l.name.split(/\s+/)[0] : ''}, ${currentOrg().name} uses SportsVIA to keep track of staff qualifications. Set up your free passport here: ${l.url}`;
function bindInviteLink(root, l) {
  root.querySelector('[data-copy]').onclick = async (e) => {
    try { await navigator.clipboard.writeText(l.url); e.target.textContent = 'Copied'; } catch { root.querySelector('input').select(); flash('Select the link and copy it', 'bad'); }
  };
  root.querySelector('[data-share]')?.addEventListener('click', () => navigator.share({ title: `Join ${currentOrg().name} on SportsVIA`, text: smsText(l), url: l.url }).catch(() => {}));
}
function inviteLinkBox(l, justInvited) {
  const d = modal(`<h2>${justInvited ? 'Invitation created' : 'Invite link'}</h2>${inviteLinkHtml(l)}<button class="btn block" data-done style="margin-top:16px">Done</button>`);
  bindInviteLink(d, l);
  d.querySelector('[data-done]').onclick = closeDrawer;
}
function memberDrawer(m) {
  if (!m || m.status !== 'invited') return;
  const d = modal(`<h2>${esc(m.name || m.email)}</h2>${m.name ? `<div class="meta">${esc(m.email)}</div>` : ''}
    <p class="muted">Invited${m.invitedAt ? ` on ${dmy(m.invitedAt)}` : ''}. Waiting for them to accept in their SportsVIA Passport.</p>
    ${(m.invitedTo || []).length ? `<p class="small">Roles: ${esc(m.invitedTo.map((x) => x.positionName + (x.place ? ` at ${x.place}` : '')).join(', '))}</p>` : ''}
    ${canManage() ? '<div id="invlink"><div class="spinner" style="margin:16px auto"></div></div><button class="btn ghost danger-text block" id="cancelinv" style="margin-top:16px">Cancel invitation</button>' : ''}`);
  if (canManage()) api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/invite-link`).then((r) => r.json())
    .then((l) => { const box = d.querySelector('#invlink'); if (box) { box.innerHTML = inviteLinkHtml(l); bindInviteLink(box, l); } })
    .catch(() => { const box = d.querySelector('#invlink'); if (box) box.innerHTML = ''; });
  d.querySelector('#cancelinv')?.addEventListener('click', async () => {
    if (!(await confirmBox('Cancel this invitation?', 'They won’t be able to accept it. You can invite them again later.', 'Cancel invitation', true))) return;
    await act(`/members/${m.membershipId}/end`, 'Invitation cancelled');
  });
}
async function act(path, message, stay) {
  try { await api(`/org/${encodeURIComponent(orgId)}${path}`, { method: 'POST', body: '{}' }); }
  catch (e) { return flash(e.message, 'bad'); }
  fresh(); flash(message); closeDrawer();
  if (!stay && location.hash.startsWith('#/person')) location.hash = '#/members'; else render();
}
async function remindMember(m, btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const r = await (await api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/remind`, { method: 'POST', body: '{}' })).json();
    flash(r.emailReady ? `Reminder sent to ${m.name}` : `Reminder recorded for ${m.name}. It’ll send once SportsVIA switches on email.`);
    if (btn) { btn.textContent = 'Reminded'; btn.classList.add('done'); }
    return true;
  } catch (e) { flash(e.message, 'bad'); if (btn) { btn.disabled = false; btn.textContent = 'Remind'; } return false; }
}

// ------------------------------------------------------------ person page
const reqTone = (q) => ['met', 'manual_check', 'exempt'].includes(q.result) ? 'ok' : q.result === 'pending' && q.pendingWith === 'sportsvia' ? 'info'
  : ['expiring', 'grace', 'due_after_start', 'provisional', 'pending'].includes(q.result) && !q.blocks ? 'warn' : q.blocks ? 'bad' : 'warn';
// Unacknowledged leavers, at the top of Members
function leaversBanner() {
  const l = cache.leavers || [];
  if (!l.length) return '';
  return `<section class="glass panel leaver-banner">${orb('bad', 22)}<div class="grow"><b>${l.length === 1 ? `${esc(l[0].name)} unlinked themselves` : `${l.length} people unlinked themselves`}</b>
    <div class="meta">Their roles have ended and they no longer count towards your compliance. Make sure they’re not rostered, then acknowledge each one.</div>
    <ul class="leaver-list">${l.map((x) => `<li><a href="#/person?left=${encodeURIComponent(x.membershipId)}">${esc(x.name)}</a><span class="meta">${esc([x.roles.join(', '), x.endedAt ? `left ${dmy(x.endedAt)}` : ''].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></div></section>`;
}
// Someone who has left or been removed: read-only, with what you reviewed (kept 7 years)
function leavingHtml(mid, d) {
  const p = (cache.wwcc?.people || []).find((x) => x.membershipId === mid);
  const stepState = (st) => ({ qld: 'QLD', vic: 'VIC', tas: 'TAS', nsw: 'NSW', sa: 'SA', nt: 'NT', act: 'ACT' })[st.split('_')[0]];
  const states = [...new Set([...(d.records || []).filter((r) => /^wwcc_/.test(r.qualTypeId || '')).map((r) => wwRecState(r.qualTypeId)), ...(p ? [...p.due, ...p.done].map((x) => stepState(x.step)) : [])])].filter((st) => WWCC_STATES[st]?.leaving?.length);
  if (!states.length && !p?.due.length) return '';
  return `<h2 class="sect">Working with Children: when someone leaves</h2><section class="glass panel">
    ${p?.due.length ? `<ul class="olist">${p.due.map((x) => `<li><div class="orow">${orb(x.overdue ? 'bad' : 'warn', 26)}<div class="grow"><div class="title">${esc(x.word)}</div><div class="meta">${x.overdue ? 'Overdue · was due' : 'Due'} ${dmy(x.dueBy)}</div></div>
      <a class="btn ghost sm" href="${STEP_LINKS[x.step]?.[1] || '#/wwcc'}" target="_blank" rel="noopener">${esc(STEP_LINKS[x.step]?.[0] || 'Open')}</a>${canManage() ? `<a class="btn sm" href="#/wwcc">Mark done</a>` : ''}</div></li>`).join('')}</ul>` : ''}
    ${p?.done.length ? `<ul class="olist">${p.done.map((x) => `<li><div class="orow">${orb('ok', 26)}<div class="grow"><div class="title">${esc(x.word)}</div><div class="meta">Done ${dmy(x.on)}${x.note ? ` · ${esc(x.note)}` : ''}</div></div></div></li>`).join('')}</ul>` : ''}
    ${states.map((st) => `<p class="small" style="margin:8px 0 0"><b>${esc(WWCC_STATES[st].name)}:</b> ${esc(WWCC_STATES[st].leaving.join(' '))}</p>`).join('')}</section>`;
}
// A person's page heading: their name, or their email (smaller, wrapping) when they never gave a name
const nameHead = (name, email) => !name || name === email || /@/.test(name) ? `<h1 class="h1-email">${esc(name || email)}</h1>` : `<h1>${esc(name)}</h1>`;
async function drawFormer(id) {
  const main = document.querySelector('main');
  let d;
  await load('wwcc').catch(() => null);
  try { d = await (await api(`/org/${encodeURIComponent(orgId)}/members/${encodeURIComponent(id)}/former`)).json(); }
  catch { main.innerHTML = '<a class="backlink" href="#/members">‹ Back</a><section class="glass panel"><p class="muted">This person’s records couldn’t be found. They may be outside the places you look after.</p></section>'; return; }
  const first = (d.name || '').split(' ')[0] || 'They';
  const decisionPill = (r) => r.decision === 'approved' ? pill('ok', 'You approved') : r.decision === 'rejected' ? pill('bad', 'You didn’t approve') : pill('info', 'Reviewed');
  main.innerHTML = `
    <a class="backlink" href="#/members">‹ Back</a>
    <section class="glass panel phead">
      <span class="oavatar big">${esc(initialsOf(d.name))}</span>
      <div class="grow">${nameHead(d.name, d.email)}
        <div class="meta">${esc([d.publicId, d.since ? `linked ${dmy(d.since)}` : '', d.endedAt ? `${d.how === 'left' ? 'unlinked themselves' : `removed${d.removedBy ? ` by ${d.removedBy}` : ''}`} ${dmy(d.endedAt)}` : ''].filter(Boolean).join(' · '))}</div>
        <div class="pcontact">${d.name && d.name !== d.email ? `<span>${esc(d.email)}</span>` : ''}${d.dateOfBirth ? `<span>Born ${dmy(d.dateOfBirth)}</span>` : ''}</div></div>
      <div class="pstatus">${orbLabel('none', d.how === 'left' ? 'Left' : 'Removed')}</div>
    </section>
    ${d.needsAck ? `<section class="glass panel leaver-banner">${orb('bad', 22)}<div class="grow"><b>${esc(first)} unlinked themselves${d.endedAt ? ` on ${dmy(d.endedAt)}` : ''}</b>
      <div class="meta">All their roles here ended straight away, so they no longer count towards your compliance. If they’re still rostered or working, they aren’t covered by your checks. Remove them from rosters or invite them again.</div>
      ${d.canAck ? '<div class="row-btns" style="margin-top:10px"><button class="btn" id="ack">Acknowledge…</button><button class="btn ghost" id="reinv">Invite again</button></div>' : '<p class="small muted" style="margin:8px 0 0">An admin needs to acknowledge this.</p>'}</div></section>`
      : d.ackAt ? `<p class="small muted">Acknowledged${d.ackBy ? ` by ${esc(d.ackBy)}` : ''} on ${dmy(d.ackAt)}.</p>` : ''}
    ${leavingHtml(id, d)}
    <h2 class="sect">Roles they held</h2>
    <section class="glass panel"><ul class="reqs">${d.roles.map((r) => `<li><span class="grow"><b>${esc(r.positionName)}</b><br><span class="meta">${esc([r.place, `${dmy(r.startDate)} to ${r.endDate ? dmy(r.endDate) : '—'}`].filter(Boolean).join(' · '))}</span></span></li>`).join('') || '<li class="muted small">No roles recorded.</li>'}</ul></section>
    <h2 class="sect">Qualifications you reviewed</h2>
    <p class="small muted" style="margin:-4px 0 8px">${d.kept ? `Kept as part of your records until ${dmy(d.keptUntil)}, then deleted. Only what you reviewed while they were linked is kept. Anything they added later isn’t shared with you.` : 'The 7 years these were kept for have passed, so they’ve been deleted.'}</p>
    <section class="glass panel"><ul class="reqs">${d.records.map((r) => `<li class="frec"><span class="grow"><b>${esc(r.name)}</b><br><span class="meta">${esc([r.provider, r.licenceNumber, r.issueDate ? `obtained ${dmy(r.issueDate)}` : '', r.expiryDate ? `expires ${dmy(r.expiryDate)}` : '', r.decidedAt ? `${r.decision === 'approved' ? 'approved' : 'reviewed'}${r.decidedBy ? ` by ${r.decidedBy}` : ''} on ${dmy(r.decidedAt)}` : ''].filter(Boolean).join(' · '))}</span>
        ${r.documents.length ? `<span class="frec-docs">${r.documents.map((doc) => `<button class="link small" data-doc="${esc(doc.id)}">${svg('doc', 14, 2)} ${esc(doc.filename)}</button>`).join('')}</span>` : ''}</span>
        <span class="stack">${decisionPill(r)}</span></li>`).join('') || '<li class="muted small">Nothing kept.</li>'}</ul></section>
    <p class="small muted">For a PDF, use Reports &amp; data › Build an evidence pack.</p>`;
  const docs = d.records.flatMap((r) => r.documents);
  for (const b of main.querySelectorAll('[data-doc]')) b.onclick = () => { const doc = docs.find((x) => x.id === b.dataset.doc); openViewer({ src: `/api/documents/${doc.id}`, filename: doc.filename, contentType: doc.contentType }); };
  document.getElementById('reinv')?.addEventListener('click', () => inviteForm({ email: d.email, name: d.name }));
  document.getElementById('ack')?.addEventListener('click', async () => {
    const ok = await typeConfirm(`Acknowledge that ${d.name} has left?`, `<p style="margin:0 0 8px">${esc(first)} unlinked themselves${d.endedAt ? ` on ${dmy(d.endedAt)}` : ''}. Their roles ended that day${d.roles.length ? ` (${esc([...new Set(d.roles.map((r) => r.positionName))].join(', '))})` : ''}.</p><p style="margin:0">By confirming, you’re saying your organisation knows they’ve left and has made sure they won’t work without being linked. This is recorded with your name.</p>`, 'Acknowledge');
    if (!ok) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/members/${encodeURIComponent(d.membershipId)}/acknowledge-left`, { method: 'POST', body: JSON.stringify({ confirm: 'CONFIRM' }) }); }
    catch (e) { return flash(e.message || 'Couldn’t save that', 'bad'); }
    cache.leavers = null; cache.inactive = null; flash('Acknowledged');
    drawFormer(id);
  });
}
// A red banner when a role needs a Working with Children Check that isn't met for that state: they can't work with children yet
const wwOk = (q) => ['met', 'expiring', 'grace', 'exempt', 'manual_check'].includes(q.result);
function cannotWorkBanner(m, first) {
  if (m.status !== 'active') return '';
  const gaps = [];
  for (const r of (m.roles || []).filter((x) => !x.ended)) for (const q of r.requirements.filter((x) => x.level === 'mandatory' && isWwReq(x) && !wwOk(x))) {
    if (!gaps.some((g) => g.state === q.placeState)) gaps.push({ state: q.placeState, why: reqText(q), role: r.positionName });
  }
  if (!gaps.length) return '';
  return `<div class="cannot-work" role="alert">${svg('x', 20, 2.8)}<div><b>${esc(first)} can’t work with children yet.</b>
    ${gaps.map((g) => `<div class="meta">${esc(STATE_NAME[g.state] || g.state)} (${esc(g.role)}): ${esc(g.why)}</div>`).join('')}
    <div class="meta">Don’t roster them for child-related work until their Working with Children Check is done for ${gaps.length > 1 ? 'each state' : 'that state'}.</div></div></div>`;
}
function drawPerson(m, ap) {
  const roles = m.roles.filter((r) => !r.ended);
  const waiting = ap.waiting.filter((a) => a.membershipId === m.membershipId);
  const first = (m.name || '').split(' ')[0] || 'them';
  const main = document.querySelector('main');
  main.innerHTML = `
    <a class="backlink" href="#/members" id="pback">‹ Back</a>
    <section class="glass panel phead">
      <span class="oavatar big">${esc(initialsOf(m.name))}</span>
      <div class="grow">${nameHead(m.name, m.email)}
        <div class="meta">${esc([m.publicId, m.since ? `member since ${dmy(m.since)}` : ''].filter(Boolean).join(' · '))}</div>
        <div class="pcontact"><a href="mailto:${esc(m.email)}">${esc(m.email)}</a>${m.phone ? `<a href="tel:${esc(m.phone.replace(/\s/g, ''))}">${esc(m.phone)}</a>` : ''}${m.dateOfBirth ? `<span>Born ${dmy(m.dateOfBirth)}</span>` : ''}</div></div>
      <div class="pstatus">${orbLabel(...memberPill(m))}</div>
    </section>
    ${canManage() ? `<div class="pactions">
      <button class="btn" id="premind">Send reminder</button>
      <button class="btn ghost" id="paddrole">Add a role</button>
      ${isOrgAdmin() ? `<button class="btn ghost danger-text" id="pend">Remove from organisation</button>` : ''}</div>` : ''}
    ${cannotWorkBanner(m, first)}
    ${withSportsVIA(m) ? `<div class="sv-note">${svg('clock', 18, 2.4)}<div><b>Nothing for you to do.</b> You’ve approved ${esc(first)}’s qualifications. SportsVIA is double-checking the documents, and they’ll be compliant as soon as that’s done.</div></div>` : ''}
    ${waiting.length ? `<h2 class="sect">Waiting for your approval <span class="badge-n">${waiting.length}</span></h2>${waiting.map(approvalCard).join('')}` : ''}
    <h2 class="sect">Roles</h2>
    ${roles.map((r) => `<section class="glass panel rolebox"><div class="rtop"><div class="grow"><div class="title">${esc(r.positionName)}</div><div class="meta">${esc(r.place || (cache.units?.units.length ? 'Whole organisation' : r.department || ''))}</div>
        <div class="meta">${esc([r.startDate && !r.upcoming ? `Started ${dmy(r.startDate)}` : '', r.endDate ? `ends ${dmy(r.endDate)}` : ''].filter(Boolean).join(' · '))}</div></div>${orbLabel(...roleTone(r))}
        ${canManage() ? `<span class="rbtns"><button class="link" data-dates="${esc(r.appointmentId)}">Dates</button><button class="link" data-end="${esc(r.appointmentId)}" data-name="${esc(r.positionName)}">End role</button></span>` : ''}</div>
      ${r.upcoming ? `<p class="small muted" style="margin:6px 0 0">${r.ready ? 'Ready to start. ' : 'Not ready yet. '}This role counts towards your compliance from ${dmy(r.startDate)}.</p>` : ''}
      <ul class="reqs">${r.requirements.filter((q) => q.level === 'mandatory').map((q) => `<li><span class="dot ${reqTone(q)}"></span><span class="grow">${esc(q.label)}</span><span class="meta">${esc(reqText(q))}${q.expires && q.result !== 'missing' ? ` · ${q.result === 'expired' ? 'expired' : 'expires'} ${dmy(q.expires)}` : ''}</span></li>`).join('')}</ul>
      ${r.requirements.some((q) => q.level === 'desired') ? `<div class="label" style="margin:10px 0 2px">Desirable · doesn’t affect compliance</div><ul class="reqs">${r.requirements.filter((q) => q.level === 'desired').map((q) => {
        const has = ['met', 'expiring', 'grace', 'provisional'].includes(q.result);
        return `<li><span class="dot ${has ? 'ok' : ''}"></span><span class="grow">${esc(q.label)}</span><span class="meta">${has ? 'has it' : q.result === 'pending' ? 'being checked' : 'not held'}</span></li>`;
      }).join('')}</ul>` : ''}</section>`).join('') || '<section class="glass panel"><p class="muted small" style="margin:0">No role assigned.</p></section>'}
    ${m.status === 'active' ? `<h2 class="sect">Compliance work</h2><section class="glass panel" id="pwork"><p class="muted small" style="margin:0">Loading…</p></section>` : ''}
    <h2 class="sect">Qualifications shared with you</h2>
    <section class="glass panel"><ul class="reqs">${m.records.map((r) => `<li><span class="grow"><b>${esc(r.name)}</b><br><span class="meta">${esc([r.provider, r.licenceNumber, r.issueDate ? (r.source === 'organisation' ? 'completed ' : 'obtained ') + dmy(r.issueDate) : '', r.expiryDate ? 'expires ' + dmy(r.expiryDate) : '', r.registrationType ? `${actRegWord(r.registrationType)} registration` : ''].filter(Boolean).join(' · '))}</span>${r.registrationConditions ? `<br><span class="meta"><b>Conditions:</b> ${esc(r.registrationConditions)}</span>` : ''}${r.decidedBy && r.orgDecision !== 'pending' ? `<br><span class="meta approver">${r.orgDecision === 'approved' ? 'Approved' : 'Not approved'} by <b>${esc(r.decidedBy)}</b>${r.decidedAt ? ` on ${dmy(r.decidedAt)}` : ''}</span>` : ''}</span>
      <span class="stack">${r.source === 'organisation' ? pill('ok', 'Staff training · recorded by you') : `${pill(r.sportsviaStatus === 'verified' ? 'ok' : r.sportsviaStatus === 'provisional' ? 'warn' : r.sportsviaStatus === 'rejected' ? 'bad' : 'info', 'SportsVIA: ' + ({ submitted: 'checking', verified: 'verified', provisional: 'provisional', rejected: 'not accepted', withdrawn: 'withdrawn' }[r.sportsviaStatus] || r.sportsviaStatus))}
      ${pill(r.orgDecision === 'approved' ? 'ok' : r.orgDecision === 'rejected' ? 'bad' : 'warn', 'You: ' + ({ approved: 'approved', rejected: 'not approved', pending: 'to review' }[r.orgDecision]))}`}</span></li>`).join('') || '<li class="muted small">Nothing yet.</li>'}</ul></section>
    <h2 class="sect">Reminder history</h2>
    <section class="glass panel"><div id="remhist" class="small muted">Loading…</div></section>`;
  if (history.length > 1) document.getElementById('pback').onclick = (e) => { e.preventDefault(); history.back(); };
  for (const card of main.querySelectorAll('.acard')) bindApproval(card, ap);
  for (const b of main.querySelectorAll('[data-dates]')) b.onclick = () => roleDatesForm(m, roles.find((r) => r.appointmentId === b.dataset.dates));
  for (const b of main.querySelectorAll('[data-end]')) b.onclick = async () => {
    if (!(await confirmBox(`End ${b.dataset.name}?`, `${m.name} will no longer hold this role from today.`, 'End role', true))) return;
    await act(`/appointments/${b.dataset.end}/end`, 'Role ended', true);
  };
  document.getElementById('premind')?.addEventListener('click', async (ev) => {
    const b = ev.currentTarget;
    await remindMember(m, b); b.textContent = 'Send reminder'; b.disabled = false;
    loadHistory(m.membershipId, document.getElementById('remhist'));
  });
  document.getElementById('paddrole')?.addEventListener('click', () => addRoleForm([m]));
  if (m.status === 'active') drawPersonWork(m);
  document.getElementById('pend')?.addEventListener('click', async () => {
    const linked = m.roles.some((r) => r.requirements.some((q) => q.blueCard?.linkedOn));
    if (!(await confirmBox(`Remove ${m.name}?`, 'Their roles end today and you won’t see anything new. You keep what you’ve already reviewed for 7 years, for your records.'
      + (linked ? ' Remember: you must also de-link them in the Blue Card Organisation Portal.' : ''), 'Remove', true))) return;
    await act(`/members/${m.membershipId}/end`, `${m.name} removed`);
  });
  loadHistory(m.membershipId, document.getElementById('remhist'));
}

// Change when a role starts or ends
function roleDatesForm(m, r) {
  const t = todayISO();
  const d = modal(`<h2>${esc(r.positionName)}</h2><p class="muted small">${esc(m.name)}${r.place ? ` · ${esc(r.place)}` : ''}</p>
    <div class="dates-row"><label class="field">Starts<input type="date" id="rd-start" value="${esc(r.startDate || t)}" ${r.upcoming ? `min="${t}"` : `max="${t}"`}></label>
    <label class="field">Ends <span class="meta">(optional)</span><input type="date" id="rd-end" value="${esc(r.endDate || '')}" min="${t}"></label></div>
    <p class="small muted">${r.upcoming ? 'The role doesn’t count against your compliance until it starts.' : 'This role has started, so its start date can’t be moved later.'} With an end date, the role ends by itself on that day.</p>
    <button class="btn block" id="rdsave" style="margin-top:12px">Save dates</button>`);
  d.querySelector('#rdsave').onclick = async (ev) => {
    ev.currentTarget.disabled = true;
    try {
      await api(`/org/${encodeURIComponent(orgId)}/appointments/${r.appointmentId}/dates`, { method: 'POST',
        body: JSON.stringify({ startDate: d.querySelector('#rd-start').value, endDate: d.querySelector('#rd-end').value || null }) });
      fresh(); closeDrawer(); flash('Dates saved'); render();
    } catch (e) { flash(e.message, 'bad'); ev.currentTarget.disabled = false; }
  };
}

// Add a role to one or more people
function addRoleForm(people) {
  const d = modal(`<h2>Add a role ${people.length > 1 ? `for ${people.length} people` : `for ${esc(people[0].name)}`}</h2>
    ${cache.units?.units.length || !orgLevel() ? `<label class="field">Where<select id="arplace">${placeOptions(currentOrg().unitId)}</select></label>` : ''}
    <div class="label" style="margin-top:12px">Roles</div><div id="ar">${positionPicker(cache.positions)}</div>
    <div style="margin-top:14px">${datesFields('ar')}</div>
    <button class="btn block" id="addroles" style="margin-top:14px">Add selected roles</button>`);
  bindPicker(d.querySelector('#ar'));
  d.querySelector('#addroles').onclick = async (ev) => {
    const ids = [...d.querySelectorAll('.opt input:checked')].map((c) => c.value);
    if (!ids.length) return flash('Tick at least one role', 'bad');
    const unitId = d.querySelector('#arplace')?.value || null;
    const dates = datesFrom(d, 'ar');
    const btn = ev.currentTarget; btn.disabled = true;
    let done = 0, failed = 0, n = 0, why = '';
    for (const m of people) for (const id of ids) {
      btn.textContent = `Adding ${++n} of ${people.length * ids.length}…`;
      try { await api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/roles`, { method: 'POST', body: JSON.stringify({ positionId: id, unitId, ...dates }) }); done++; }
      catch (e) { failed++; why = e.message; }
    }
    fresh(); closeDrawer(); msel.clear();
    flash(failed ? `${done} added, ${failed} couldn’t be added${why ? `: ${why}` : ' (they may already have it)'}` : done === 1 ? 'Role added' : `${done} roles added`, failed ? 'bad' : 'ok');
    render();
  };
}

// ------------------------------------------------------------ Members: several at once
const msel = new Set();
function bindBulk(members) {
  const bar = document.getElementById('mbulk');
  if (!bar) return;
  const people = () => members.filter((m) => msel.has(m.membershipId));
  const sync = () => {
    const n = msel.size;
    bar.hidden = !n;
    bar.querySelector('.bn').textContent = `${n} selected`;
    const all = document.getElementById('mselall');
    const boxes = [...document.querySelectorAll('.msel')];
    if (all) { all.checked = boxes.length > 0 && boxes.every((c) => c.checked); all.indeterminate = !all.checked && boxes.some((c) => c.checked); }
  };
  for (const c of document.querySelectorAll('.msel')) c.onchange = () => { c.checked ? msel.add(c.value) : msel.delete(c.value); sync(); };
  const all = document.getElementById('mselall');
  if (all) all.onchange = () => { for (const c of document.querySelectorAll('.msel')) { c.checked = all.checked; all.checked ? msel.add(c.value) : msel.delete(c.value); } sync(); };
  bar.querySelector('#bclear').onclick = () => { msel.clear(); document.querySelectorAll('.msel').forEach((c) => { c.checked = false; }); sync(); };
  bar.querySelector('#bremind').onclick = async (ev) => {
    const ps = people().filter((m) => m.status === 'active');
    if (!ps.length) return flash('Reminders go to people who’ve accepted. Invitations can’t be reminded yet.', 'bad');
    if (!(await confirmBox(`Send ${ps.length} reminder${ps.length === 1 ? '' : 's'}?`, 'Each person gets a reminder listing what they still need for their roles here.', 'Send'))) return;
    const b = ev.currentTarget; b.disabled = true; let ok = 0;
    for (const [i, m] of ps.entries()) {
      b.textContent = `Sending ${i + 1} of ${ps.length}…`;
      try { await api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/remind`, { method: 'POST', body: '{}' }); ok++; } catch {}
    }
    flash(`${ok} reminder${ok === 1 ? '' : 's'} sent`); b.disabled = false; b.textContent = 'Send reminder';
  };
  bar.querySelector('#binsp').onclick = async () => {
    const ps = people().filter((m) => m.status === 'active');
    if (!ps.length) return flash('Choose people who’ve accepted their invitation', 'bad');
    const d = modal(`<div class="meta">${ps.length} ${ps.length === 1 ? 'person' : 'people'}</div><h2>Site inspections</h2>
      <p class="small muted">Switched on, people get the equipment inspections they’re responsible for in their passport. Switched off, they don’t.</p>
      <div class="row-btns" style="justify-content:flex-start"><button class="btn" data-on="1">Switch on</button><button class="btn ghost" data-on="0">Switch off</button></div>`);
    for (const b of d.querySelectorAll('[data-on]')) b.onclick = async () => {
      try { await api(`/org/${encodeURIComponent(orgId)}/members/inspections`, { method: 'POST', body: JSON.stringify({ ids: ps.map((m) => m.membershipId), enabled: b.dataset.on === '1' }) }); }
      catch (e) { return flash(e.message, 'bad'); }
      flash(`Site inspections switched ${b.dataset.on === '1' ? 'on' : 'off'} for ${ps.length} ${ps.length === 1 ? 'person' : 'people'}`); msel.clear(); fresh(); render();
    };
  };
  bar.querySelector('#brole').onclick = () => {
    const ps = people().filter((m) => m.status === 'active');
    if (!ps.length) return flash('Choose people who’ve accepted their invitation', 'bad');
    addRoleForm(ps);
  };
  bar.querySelector('#bend').onclick = () => {
    const ps = people().filter((m) => m.status === 'active');
    const names = [...new Set(ps.flatMap((m) => m.roles.filter((r) => !r.ended).map((r) => r.positionName)))].sort();
    if (!names.length) return flash('No roles to end for the people selected', 'bad');
    const d = modal(`<h2>End a role</h2><p class="muted small">Which role should end today for the ${ps.length} ${ps.length === 1 ? 'person' : 'people'} selected? Only those who hold it are affected.</p>
      <div class="picklist">${names.map((n) => { const k = ps.filter((m) => m.roles.some((r) => !r.ended && r.positionName === n)).length; return `<label class="opt"><input type="radio" name="er" value="${esc(n)}"><div class="grow"><div class="title">${esc(n)}</div><div class="meta">${k} ${k === 1 ? 'person' : 'people'}</div></div></label>`; }).join('')}</div>
      <button class="btn danger block" id="erok" style="margin-top:14px">End role</button>`);
    d.querySelector('#erok').onclick = async (ev) => {
      const n = d.querySelector('input[name=er]:checked')?.value;
      if (!n) return flash('Choose a role', 'bad');
      const appts = ps.flatMap((m) => m.roles.filter((r) => !r.ended && r.positionName === n).map((r) => r.appointmentId));
      const b = ev.currentTarget; b.disabled = true; let ok = 0;
      for (const [i, id] of appts.entries()) { b.textContent = `Ending ${i + 1} of ${appts.length}…`; try { await api(`/org/${encodeURIComponent(orgId)}/appointments/${id}/end`, { method: 'POST', body: '{}' }); ok++; } catch {} }
      fresh(); closeDrawer(); msel.clear(); flash(`${n} ended for ${ok} ${ok === 1 ? 'person' : 'people'}`); render();
    };
  };
  bar.querySelector('#bremove')?.addEventListener('click', async (ev) => {
    const ps = people();
    if (!(await confirmBox(`Remove ${ps.length} ${ps.length === 1 ? 'person' : 'people'}?`, 'Their roles end today (invitations are cancelled). You keep what you’ve already reviewed for 7 years. Remember to de-link anyone with a Blue Card in the Blue Card Organisation Portal.', 'Remove', true))) return;
    const b = ev.currentTarget; b.disabled = true; let ok = 0;
    for (const [i, m] of ps.entries()) { b.textContent = `Removing ${i + 1} of ${ps.length}…`; try { await api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/end`, { method: 'POST', body: '{}' }); ok++; } catch {} }
    fresh(); msel.clear(); flash(`${ok} removed`); render();
  });
  sync();
}

// ------------------------------------------------------------ approvals
// Review and approve someone's qualifications without leaving the page you're on
function reviewSheet(membershipId, dirty) {
  const ap = cache.approvals, list = (ap?.waiting || []).filter((a) => a.membershipId === membershipId);
  if (!list.length) return;
  const p = list[0].person;
  const d = modal(`<div class="meta">Waiting for your approval</div><h2>${esc(p.name)}</h2>
    <p class="small muted" style="margin:0 0 14px">${list.length === 1 ? 'Check the document, then approve it or say what’s wrong.' : `${list.length} qualifications. Check each document, then approve it or say what’s wrong.`}</p>
    ${list.map(approvalCard).join('')}
    <a class="link small" href="#/person?m=${encodeURIComponent(membershipId)}">Open ${esc(p.name.split(' ')[0])}’s page</a>`, { wide: true });
  d.classList.add('review-sheet'); d.dataset.m = membershipId; if (dirty) d.dataset.dirty = '1';
  for (const card of d.querySelectorAll('.acard')) bindApproval(card, ap);
}

let atab = 'waiting';
function drawApprovals(ap) {
  const list = atab === 'waiting' ? ap.waiting : ap.decided;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Approvals</h1><span class="muted small">A qualification counts towards compliance once SportsVIA has verified it <b>and</b> you’ve approved it.</span></div>
    <div class="seg-o" role="tablist">
      <button role="tab" class="${atab === 'waiting' ? 'on' : ''}" data-tab="waiting">Waiting <span class="badge-n">${ap.waiting.length}</span></button>
      <button role="tab" class="${atab === 'decided' ? 'on' : ''}" data-tab="decided">Decided</button>
    </div>
    ${atab === 'waiting' && list.length > 1 ? `<div class="bulkbar glass"><label class="check" style="margin:0"><input type="checkbox" id="selall"> Select all</label>
      <span class="grow"></span><button class="btn" id="bulkok" disabled>Approve selected</button></div>` : ''}
    ${list.map(approvalCard).join('') || `<div class="glass soon-card empty-state">${atab === 'waiting' ? emptyArt('ok') + '<h2 style="margin-top:0">All caught up</h2><p class="muted">Nothing is waiting for your approval.</p>' : '<p class="muted">No decisions yet.</p>'}</div>`}`;
  for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { atab = b.dataset.tab; drawApprovals(ap); };
  for (const card of document.querySelectorAll('.acard')) bindApproval(card, ap);
  // Approve several at once (e.g. after an induction day)
  const sel = () => [...document.querySelectorAll('.asel:checked')];
  const btn = document.getElementById('bulkok');
  const sync = () => { if (btn) { const n = sel().length; btn.disabled = !n; btn.textContent = n ? `Approve ${n} selected` : 'Approve selected'; } };
  for (const c of document.querySelectorAll('.asel')) c.onchange = sync;
  const all = document.getElementById('selall');
  if (all) all.onchange = () => { for (const c of document.querySelectorAll('.asel')) c.checked = all.checked; sync(); };
  if (btn) btn.onclick = async () => {
    const picked = sel();
    const unlinked = picked.filter((c) => { const b = c.closest('.acard').querySelector('.bc-linked'); return b && !b.checked; }).length;
    if (!(await confirmBox(`Approve ${picked.length} qualification${picked.length === 1 ? '' : 's'}?`, 'Check you’ve looked at each document.' + (unlinked ? ` ${unlinked} Blue Card${unlinked === 1 ? ' isn’t' : 's aren’t'} ticked as linked, so ${unlinked === 1 ? 'it' : 'they'} won’t count until you link ${unlinked === 1 ? 'it' : 'them'}.` : ''), 'Approve'))) return;
    btn.disabled = true;
    let done = 0, failed = 0;
    for (const c of picked) {
      const card = c.closest('.acard');
      btn.textContent = `Approving ${done + 1} of ${picked.length}…`;
      try { await api(`/org/${encodeURIComponent(orgId)}/records/${encodeURIComponent(card.dataset.r)}/approval`, { method: 'POST', body: JSON.stringify({ decision: 'approved', blueCardLinked: !!card.querySelector('.bc-linked')?.checked }) }); done++; }
      catch { failed++; }
    }
    fresh(); flash(failed ? `${done} approved, ${failed} couldn’t be approved` : `${done} approved`, failed ? 'bad' : 'ok'); render();
  };
}
function approvalCard(a) {
  const sv = { submitted: ['info', 'SportsVIA is still checking'], verified: ['ok', 'Verified by SportsVIA'], provisional: ['warn', 'Provisionally accepted by SportsVIA'] }[a.sportsviaStatus] || ['none', a.sportsviaStatus];
  const expired = a.state === 'expired';
  const ww = a.wwccState ? wwccWords(a.wwccState) : null;
  const fields = [['Provider', a.provider], [ww ? ww.number : 'Card / certificate number', a.licenceNumber], [ww?.type || 'Card type', a.cardType && ww ? ww[a.cardType] : null], ['Registration type', actRegWord(a.registrationType)], ['Conditions or restrictions', a.registrationConditions], ['Issued', a.issueDate && dmy(a.issueDate)],
    ['Expires', a.expires ? dmy(a.expires) : a.expiryDate ? dmy(a.expiryDate) : 'Does not expire'], ['Last annual update', a.lastUpdateDate && dmy(a.lastUpdateDate)],
    ['Membership expires', a.membershipExpiry && dmy(a.membershipExpiry)]].filter(([, v]) => v);
  return `<article class="glass acard" data-r="${esc(a.recordId)}">
    <div class="ahead">${!a.decision ? `<input type="checkbox" class="asel" aria-label="Select ${esc(a.person.name)}’s ${esc(a.name)}">` : ''}<div class="grow"><div class="meta">${esc(a.person.name)} · ${esc(a.person.publicId || a.person.email)}</div>
      <h2>${esc(a.name)}</h2><div class="meta">${a.unitCode ? esc(a.unitCode) + ' · ' : ''}Needed for ${esc(a.neededBy.join(', ') || 'a role')}</div></div>
      <div class="stack">${pill(sv[0], sv[1])}${expired ? pill('bad', 'Expired') : ''}${a.decision ? pill(a.decision.decision === 'approved' ? 'ok' : 'bad', `You ${a.decision.decision === 'approved' ? 'approved' : 'did not approve'} · ${dmy(a.decision.at)}`) : ''}</div></div>
    <div class="abody">
      <dl class="afields">${fields.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${ww?.verifyUrl ? `<p class="small" style="margin:4px 0 10px">${esc(ww.verifyText)} <a class="btn ghost sm" href="${ww.verifyUrl}" target="_blank" rel="noopener">${esc(ww.verifyLabel)}</a></p>` : ''}
      ${a.registrationType && a.registrationType !== 'general' ? `<div class="notice warn" style="margin:4px 0 10px"><strong>${esc(actRegWord(a.registrationType))} registration.</strong> ${a.registrationType === 'role_based' ? 'It only covers the activities and employer stated on it.' : 'It has conditions.'} Check they allow this role before approving.</div>` : ''}
      ${ww?.verifyEmail ? (() => { const body = [`Please confirm this Working with Vulnerable People registration is current.`, '', `Name: ${a.person.name}`, `Date of birth: ${a.person.dateOfBirth ? dmy(a.person.dateOfBirth) : ''}`, `Registration number: ${a.licenceNumber || ''}`, `Expiry: ${a.expiryDate ? dmy(a.expiryDate) : ''}`, ...(a.registrationType ? [`Registration type: ${actRegWord(a.registrationType)}${a.registrationConditions ? ` (${a.registrationConditions})` : ''}`] : []), '', `Organisation: ${currentOrg().name}`].join('\n');
        return `<p class="small" style="margin:4px 0 10px">ACT organisations must confirm the registration is current, and that its type and any conditions allow this role, before the person starts. <a class="btn ghost sm" href="mailto:${ww.verifyEmail}?subject=${encodeURIComponent(`WWVP registration check: ${a.person.name}`)}&body=${encodeURIComponent(body)}">Email Access Canberra to check it</a></p>`; })() : ''}
      <div class="evidence">${a.documents.map((doc) => doc.contentType.startsWith('image/')
        ? `<a href="/api/documents/${esc(doc.id)}" target="_blank" rel="noopener" class="ev" data-doc="${esc(doc.id)}"><img src="/api/documents/${esc(doc.id)}" alt="Evidence: ${esc(doc.filename)}" loading="lazy"></a>`
        : `<a href="/api/documents/${esc(doc.id)}" target="_blank" rel="noopener" class="ev file" data-doc="${esc(doc.id)}">${svg('doc', 26, 2)}<span>${esc(doc.filename)}</span></a>`).join('') || '<p class="muted small">No evidence uploaded.</p>'}</div>
    </div>
    ${a.evidence ? `<p class="small muted" style="margin:10px 0 0"><b>What we asked for:</b> ${esc(a.evidence)}</p>` : ''}
    ${a.decision?.note ? `<p class="small" style="margin:8px 0 0">Your note: ${esc(a.decision.note)}</p>` : ''}
    ${a.blueCard ? `<div class="bc-box">
      ${a.blueCard.validityCheckedAt ? `<p class="small" style="margin:0 0 8px">${svg('ok', 14, 3)} SportsVIA checked this card on the Blue Card Services validity checker on ${dmy(a.blueCard.validityCheckedAt)}.</p>` : ''}
      ${a.blueCard.linkedOn ? `<p class="small" style="margin:0">${svg('ok', 14, 3)} Linked in the Blue Card portal on ${dmy(a.blueCard.linkedOn)}.</p>`
        : `<label class="check"><input type="checkbox" class="bc-linked"> I’ve linked ${esc(a.person.name.split(' ')[0])} to ${esc(currentOrg().name)} in the Blue Card Organisation Portal</label>
          <p class="small muted" style="margin:6px 0 0">A Blue Card only counts as compliant once it’s linked. <button type="button" class="link bc-why">What’s this?</button></p>`}</div>` : ''}
    <div class="aact">
      <div class="noteblock" hidden><label class="field" style="margin:0">Why isn’t it approved? <span class="hint">the person sees this</span><input class="note" maxlength="500" placeholder="e.g. Card has expired, please upload the new one"></label>
        <div class="replies"><span class="small muted">Standard replies:</span>${ORG_REPLIES.map((t) => `<button type="button" class="reply" data-reply="${esc(t)}">${esc(t.split('.')[0])}</button>`).join('')}</div></div>
      <div class="row-btns">
        ${a.decision ? `<button class="btn ghost" data-d="change">Change decision</button>` : `<button class="btn ghost" data-d="rejected">Not approved</button><button class="btn" data-d="approved">${svg('ok', 16, 3)} Approve</button>`}
      </div>
    </div>
  </article>`;
}
// Standard replies for "Not approved"
const ORG_REPLIES = [
  'This certificate has expired. Please upload your current one.',
  'This isn’t the qualification we need for your role. Please check with us.',
  'The name doesn’t match our records. Please check your name or upload the right certificate.',
  'The photo is hard to read. Please upload a clearer photo.',
  'We need to see your Blue Card linked to our organisation first.',
  'The provider isn’t one we accept for this role.',
];
function bindApproval(card, ap) {
  const noteInput = card.querySelector('.note');
  for (const c of card.querySelectorAll('[data-reply]')) c.onclick = () => {
    const t = c.dataset.reply, v = noteInput.value.trim();
    noteInput.value = v.includes(t) ? v.replace(t, '').replace(/\s{2,}/g, ' ').trim() : (v ? v + ' ' : '') + t;
    c.classList.toggle('on', noteInput.value.includes(t));
  };
  const a0 = [...(ap.waiting || []), ...(ap.decided || [])].find((x) => x.recordId === card.dataset.r);
  card.querySelector('.bc-why')?.addEventListener('click', blueCardInfo);
  for (const el of card.querySelectorAll('[data-doc]')) el.onclick = (e) => {
    e.preventDefault();
    const d = a0?.documents.find((x) => x.id === el.dataset.doc);
    if (d) openViewer({ src: `/api/documents/${d.id}`, filename: d.filename, contentType: d.contentType });
  };
  const id = card.dataset.r, nb = card.querySelector('.noteblock'), btns = card.querySelector('.row-btns');
  const decide = async (decision, note) => {
    btns.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const bcBox = card.querySelector('.bc-linked');
    try { await api(`/org/${encodeURIComponent(orgId)}/records/${encodeURIComponent(id)}/approval`, { method: 'POST', body: JSON.stringify({ decision, note, blueCardLinked: !!bcBox?.checked }) }); }
    catch (e) { btns.querySelectorAll('button').forEach((b) => { b.disabled = false; }); return flash(e.message, 'bad'); }
    card.classList.add('gone');
    flash(decision === 'approved' ? 'Approved' : 'Marked as not approved. They’ll see your note.', decision === 'approved' ? 'ok' : 'none');
    const sheet = card.closest('.review-sheet');
    if (sheet) {
      // Reviewing from the To do list: stay in the sheet until every one is done
      ap.waiting = ap.waiting.filter((x) => x.recordId !== id); sheet.dataset.dirty = '1';
      setTimeout(() => { card.remove(); if (!sheet.querySelector('.acard')) { fresh(); render(); } }, 250);
      return;
    }
    fresh(); setTimeout(render, 250);
  };
  for (const b of card.querySelectorAll('[data-d]')) b.onclick = () => {
    const d = b.dataset.d;
    if (d === 'approved') return decide('approved');
    if (d === 'change') {
      btns.innerHTML = `<button class="btn ghost" data-d2="rejected">Not approved</button><button class="btn" data-d2="approved">${svg('ok', 16, 3)} Approve</button>`;
      return bindSecond();
    }
    showNote();
  };
  function showNote() {
    nb.hidden = false; const input = nb.querySelector('.note'); input.focus();
    btns.innerHTML = `<button class="btn ghost" data-c="1">Cancel</button><button class="btn danger" data-c="2">Confirm not approved</button>`;
    btns.querySelector('[data-c="1"]').onclick = () => { if (card.closest('.review-sheet')) { const sheet = card.closest('.review-sheet'); reviewSheet(sheet.dataset.m, sheet.dataset.dirty); } else render(); };
    btns.querySelector('[data-c="2"]').onclick = () => {
      if (!input.value.trim()) { input.focus(); return flash('Please add a short note so they can fix it', 'bad'); }
      decide('rejected', input.value.trim());
    };
  }
  function bindSecond() {
    btns.querySelector('[data-d2="approved"]').onclick = () => decide('approved');
    btns.querySelector('[data-d2="rejected"]').onclick = showNote;
  }
}

function visiblePeople() {
  const t = filter.text.toLowerCase();
  return options.people.filter((p) =>
    (filter.status === 'all' || p.status === filter.status) &&
    (!filter.role || p.roles.includes(filter.role)) &&
    (!t || p.name.toLowerCase().includes(t) || p.email.toLowerCase().includes(t)));
}

let packOpen = false; // the evidence pack builder stays folded away until asked for
function drawReports() {
  const roles = [...new Set(options.people.flatMap((p) => p.roles))].sort();
  const held = options.qualTypes.filter((q) => q.held > 0), other = options.qualTypes.filter((q) => q.held === 0);
  const formerCount = options.people.filter((p) => p.status === 'ended').length;
  document.querySelector('main').innerHTML = `
    <div class="page-head rep-pagehead"><div><h1>Reports &amp; data</h1><div class="muted small">Every report is dated and recorded with your name.</div></div>
      <button type="button" class="btn ghost sm" id="histbtn">${svg('cal', 15, 2.2)} Report history</button></div>
    ${(() => { const c = cache.members ? orgCompliance(cache.members) : { tone: 'none', word: 'Compliance', pct: null, sub: '' }; return `
    <section class="glass panel rep-hero ${new URLSearchParams(location.hash.split('?')[1] || '').get('audit') ? 'pulse' : ''}" id="auditbox">
      <div class="rep-head">${orb(c.tone, 58)}<div class="grow"><div class="rep-kicker">Most used</div><h2 class="rep-title">Compliance report</h2>
        <div class="rep-now">${c.pct !== null ? `<b>${c.pct}%</b> compliant now` : 'Shows once people accept their roles'}</div></div></div>
      <div><p class="rep-text">Everyone’s compliance right now, by role and by person, with your Blue Card register. Ready for a council, insurer or Blue Card audit.</p>
        <div class="rep-btns"><button class="btn" id="auditgo">${svg('down', 16, 2.6)} Download PDF</button><button class="btn ghost" id="auditcsv">Spreadsheet</button></div>
        <div id="auditout"></div>
        ${isOrgAdmin() ? `<label class="toggle rep-toggle"><input type="checkbox" id="monthly"> Email me this report on the 1st of each month</label><div class="small muted" id="monthlynote"></div>` : ''}</div>
    </section>`; })()}
    <h2 class="sect">At a glance</h2>
    <div class="chart-grid" id="charts">${chartCards(cache.members || [])}</div>
    <div class="rep-grid">
      <a class="glass panel rep-card" href="#/expiring"><span class="rep-ic">${svg('cal', 22, 2)}</span><div><h3>Expiry outlook</h3><p>What expires in the next 30, 60 or 90 days, and who it affects. Download it as a spreadsheet below.</p><span class="rep-go">Open ›</span></div></a>
      <button class="glass panel rep-card" id="chartpdf"><span class="rep-ic">${svg('tree', 22, 2)}</span><div><h3>Organisation structure</h3><p>A chart of your sites, sports and clubs: who looks after each, the roles held there and how compliant they are. Use it to check your structure is right.</p><span class="rep-go">Download PDF ›</span></div></button>
    </div>
    ${canSheets() ? `<h2 class="sect" id="sheets">Spreadsheets</h2>
    <section class="glass panel sheet-panel">
      <p class="small muted" style="margin:0 0 12px">For Excel or Google Sheets. Every download is recorded in Report history.</p>
      <div class="sheet-rows">
        <div class="sheet-row"><span class="rep-ic">${svg('users', 20, 2)}</span><div class="grow"><b>Members</b><div class="meta">Everyone, their roles and each requirement’s status</div></div>
          <button class="btn ghost" id="shmem">${svg('down', 15, 2.6)} Download</button></div>
        <div class="sheet-row"><span class="rep-ic">${svg('cal', 20, 2)}</span><div class="grow"><b>Expiring</b><div class="meta">What expires, and who it affects, in the next
          <select id="shdays" aria-label="How far ahead">${[30, 60, 90].map((d) => `<option value="${d}" ${d === 90 ? 'selected' : ''}>${d} days</option>`).join('')}</select></div></div>
          <button class="btn ghost" id="shexp">${svg('down', 15, 2.6)} Download</button></div>
      </div>
      ${currentOrg()?.support ? '' : `<label class="toggle sheet-contact"><input type="checkbox" id="shcontact"> Include contact details (email, phone and date of birth)</label>
      <p class="small muted" id="shnote" hidden style="margin:6px 0 0">You’ll type CONFIRM first${currentOrg()?.requireTwoStep ? ' and enter your two-step code' : ''}. Your organisation’s owners are told when contact details are downloaded.</p>`}
      <div id="shout"></div>
    </section>` : ''}
    <h2 class="sect" id="pack">Evidence pack</h2>
    <button type="button" class="glass panel pack-open ${packOpen ? 'on' : ''}" id="packtoggle" aria-expanded="${packOpen}" aria-controls="packbody"><span class="rep-ic">${svg('pack', 20, 2)}</span>
      <div class="grow"><b>Build an evidence pack</b><div class="meta">Choose people and qualifications, then download a PDF with a summary and copies of the evidence.</div></div><span class="org-status-go">›</span></button>
    <div id="packbody" ${packOpen ? '' : 'hidden'}>
    <div class="tools" style="margin-top:12px">
      <span class="small muted" style="align-self:center">Quick start:</span>
      <button class="chip" data-preset="bluecard">All Blue Cards</button>
      <button class="chip" data-preset="firstaid">CPR &amp; First Aid</button>
      <button class="chip" data-preset="all">Everything for everyone</button>
    </div>
    <div class="cols">
      <section class="glass panel" aria-labelledby="h-staff">
        <h2 id="h-staff"><span class="step">1</span>Staff <span class="count" id="pcount"></span></h2>
        <div class="tools">
          <input type="search" id="ptext" placeholder="Search name or email" value="${esc(filter.text)}" aria-label="Search staff">
          <select id="pstatus" aria-label="Who to show">
            <option value="active" ${filter.status === 'active' ? 'selected' : ''}>Current members</option>
            <option value="ended" ${filter.status === 'ended' ? 'selected' : ''}>Former members (${formerCount})</option>
            <option value="all" ${filter.status === 'all' ? 'selected' : ''}>Everyone</option>
          </select>
          <select id="prole" aria-label="Role"><option value="">All roles</option>${roles.map((r) => `<option ${filter.role === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        </div>
        <div class="tools"><button class="chip" id="pall">Select all shown</button><button class="chip" id="pnone">Clear</button></div>
        <div class="picklist" id="plist"></div>
      </section>
      <section class="glass panel" aria-labelledby="h-quals">
        <h2 id="h-quals"><span class="step">2</span>Qualifications <span class="count" id="qcount"></span></h2>
        <div class="tools"><button class="chip" id="qnone">Clear</button></div>
        <div class="picklist">
          ${held.length ? `<div class="label" style="margin:6px 8px">Held by your staff</div>${held.map(qualRow).join('')}` : ''}
          ${other.length ? `<div class="label" style="margin:14px 8px 6px">Required by your roles, none held yet</div>${other.map(qualRow).join('')}` : ''}
        </div>
      </section>
    </div>
    <section class="glass summary">
      <div class="grow"><div class="big" id="sumtext"></div><div class="small muted" id="subtext"></div></div>
      <label class="toggle"><input type="checkbox" id="evidence" checked> Include copies of the evidence</label>
      <button class="btn" id="go">Download PDF</button>
    </section>
    <div id="out"></div>
    </div>
    ${currentOrg()?.role === 'owner' && !currentOrg()?.support ? `<h2 class="sect">All your data</h2>
    <section class="glass panel sub-data"><div class="grow"><b>Download all data</b><p class="small muted" style="margin:4px 0 0">Everything in one .zip: the compliance report, spreadsheets with contact details, and every certificate. For owners only.</p></div>
      <div class="rep-btns"><button class="btn ghost" id="exportall">${svg('down', 16, 2.6)} Download all data</button></div>
      <div id="exportout"></div></section>` : ''}
    <p class="small muted" style="margin-top:14px">Every report is recorded with who created it and when. Reports contain personal information: store and share them securely.
      Former members’ records are kept for 7 years after they leave.</p>`;
  drawPeople(); bind(); summary();
  document.getElementById('auditgo').onclick = auditReport;
  drawComplianceHistory();
  document.getElementById('exportall')?.addEventListener('click', (e) => exportAll(e.currentTarget, false));
  document.getElementById('auditcsv').onclick = (e) => downloadSheet('members', { btn: e.currentTarget, out: document.getElementById('auditout') });
  if (canSheets()) {
    const contact = () => !!document.getElementById('shcontact')?.checked;
    document.getElementById('shcontact')?.addEventListener('change', (e) => { document.getElementById('shnote').hidden = !e.target.checked; });
    document.getElementById('shmem').onclick = (e) => downloadSheet('members', { contact: contact(), btn: e.currentTarget, out: document.getElementById('shout') });
    document.getElementById('shexp').onclick = (e) => downloadSheet('expiring', { contact: contact(), days: Number(document.getElementById('shdays').value), btn: e.currentTarget, out: document.getElementById('shout') });
    if (new URLSearchParams(location.hash.split('?')[1] || '').get('sheets')) setTimeout(() => document.getElementById('sheets')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  }
  document.getElementById('chartpdf').onclick = (e) => downloadChart(e.currentTarget);
  const setPack = (open) => { packOpen = open; const t = document.getElementById('packtoggle'); t.classList.toggle('on', open); t.setAttribute('aria-expanded', open); document.getElementById('packbody').hidden = !open; };
  document.getElementById('packtoggle').onclick = () => setPack(!packOpen);
  document.getElementById('histbtn').onclick = () => {
    modal('<h2>Report history</h2><p class="small muted" style="margin:0 0 12px">The last 10 reports and spreadsheets downloaded, and who downloaded them.</p><ul class="rep-hist" id="rephist"><li class="muted small">Loading…</li></ul>');
    drawReportHistory();
  };
  const mo = document.getElementById('monthly');
  if (mo) {
    api(`/org/${encodeURIComponent(orgId)}/notifications`).then((r) => r.json()).then((n) => {
      mo.checked = !!n.monthlyReport;
      if (!n.emailReady) document.getElementById('monthlynote').textContent = 'Email isn’t switched on yet, so for now it arrives in Notifications.';
    }).catch(() => {});
    mo.onchange = async () => {
      try { await api(`/org/${encodeURIComponent(orgId)}/monthly-report`, { method: 'POST', body: JSON.stringify({ on: mo.checked }) }); flash(mo.checked ? 'Monthly report on' : 'Monthly report off'); }
      catch (e) { mo.checked = !mo.checked; flash(e.message, 'bad'); }
    };
  }
}
function qualRow(q) {
  return `<label class="opt"><input type="checkbox" data-q="${esc(q.id)}" ${sel.quals.has(q.id) ? 'checked' : ''}>
    <div class="grow"><div class="title">${esc(q.name)}</div><div class="meta">${esc(q.category)}${q.held ? ` · held by ${q.held}` : ''}</div></div></label>`;
}
function drawPeople() {
  const list = visiblePeople();
  document.getElementById('plist').innerHTML = list.map((p) => `<label class="opt"><input type="checkbox" data-p="${esc(p.membershipId)}" ${sel.people.has(p.membershipId) ? 'checked' : ''}>
    <div class="grow"><div class="title">${esc(p.name)}</div><div class="meta">${esc(p.roles.join(', ') || 'No role')} · ${esc(p.email)}</div></div>
    ${p.status === 'ended' ? '<span class="tag">FORMER</span>' : ''}</label>`).join('') || '<p class="muted small" style="padding:8px">No one matches.</p>';
  for (const cb of document.querySelectorAll('[data-p]')) cb.onchange = () => { cb.checked ? sel.people.add(cb.dataset.p) : sel.people.delete(cb.dataset.p); summary(); };
}
function summary() {
  const n = sel.people.size, q = sel.quals.size;
  document.getElementById('pcount').textContent = n ? `· ${n} selected` : '';
  document.getElementById('qcount').textContent = q ? `· ${q} selected` : '';
  document.getElementById('sumtext').textContent = n && q ? `${n} ${n === 1 ? 'person' : 'people'} × ${q} qualification${q === 1 ? '' : 's'}` : 'Choose staff and qualifications';
  const names = options.qualTypes.filter((x) => sel.quals.has(x.id)).map((x) => x.name);
  document.getElementById('subtext').textContent = names.length ? names.join(', ') : 'Use the quick start buttons or tick items above.';
  document.getElementById('go').disabled = !(n && q);
}
function bind() {
  const t = document.getElementById('ptext');
  t.oninput = () => { filter.text = t.value; drawPeople(); };
  document.getElementById('pstatus').onchange = (e) => { filter.status = e.target.value; drawPeople(); };
  document.getElementById('prole').onchange = (e) => { filter.role = e.target.value; drawPeople(); };
  document.getElementById('pall').onclick = () => { visiblePeople().forEach((p) => sel.people.add(p.membershipId)); drawPeople(); summary(); };
  document.getElementById('pnone').onclick = () => { sel.people.clear(); drawPeople(); summary(); };
  document.getElementById('qnone').onclick = () => { sel.quals.clear(); document.querySelectorAll('[data-q]').forEach((c) => { c.checked = false; }); summary(); };
  for (const cb of document.querySelectorAll('[data-q]')) cb.onchange = () => { cb.checked ? sel.quals.add(cb.dataset.q) : sel.quals.delete(cb.dataset.q); summary(); };
  for (const b of document.querySelectorAll('[data-preset]')) b.onclick = () => {
    const sets = { bluecard: ['wwcc_paid', 'wwcc_volunteer'], firstaid: ['cpr', 'first_aid'], all: options.qualTypes.filter((q) => q.held).map((q) => q.id) };
    // Only include types someone actually holds (e.g. skip volunteer Blue Cards if there are none)
    const wanted = sets[b.dataset.preset].filter((id) => options.qualTypes.some((q) => q.id === id));
    const heldOnes = wanted.filter((id) => options.qualTypes.find((q) => q.id === id).held);
    sel.quals = new Set(heldOnes.length ? heldOnes : wanted);
    filter.status = 'active'; filter.role = ''; filter.text = '';
    sel.people = new Set(options.people.filter((p) => p.status === 'active').map((p) => p.membershipId));
    drawReports();
  };
  document.getElementById('go').onclick = generate;
}
async function generate() {
  const btn = document.getElementById('go'), out = document.getElementById('out');
  if (!(await confirmDownload('an evidence pack', document.getElementById('evidence')?.checked ? '<p style="margin:0 0 8px">It includes copies of people’s certificates and cards.</p>' : ''))) return;
  btn.disabled = true; btn.textContent = 'Building PDF…'; out.innerHTML = '';
  try {
    const res = await api(`/org/${encodeURIComponent(orgId)}/reports`, { method: 'POST', body: JSON.stringify({
      membershipIds: [...sel.people], qualTypeIds: [...sel.quals], includeEvidence: document.getElementById('evidence').checked,
    }) });
    const blob = await res.blob();
    const name = decodeURIComponent((res.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] || 'SportsVIA report.pdf');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    drawReportHistory();
    out.innerHTML = `<div class="notice" style="margin-top:14px">Your report has downloaded. <a href="${url}" download="${esc(name)}">Download again</a> · <a href="${url}" target="_blank" rel="noopener">Open</a></div>`;
  } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  btn.disabled = false; btn.textContent = 'Download PDF';
}

// ------------------------------------------------------------ branding settings
// Keep it simple: six colours. Must match ACCENTS in src/worker.js.
// Chosen so they don't clash with the status colours (green, amber, red, lavender).
const SWATCHES = [['#1e66f5', 'Blue'], ['#c8f55a', 'Light green'], ['#4cc3ff', 'Light blue'], ['#1b3a8c', 'Navy'], ['#14a39a', 'Teal'], ['#64748b', 'Slate grey'], ['#ffd23f', 'Yellow'], ['#ff7a1a', 'Orange'], ['#ff4fa3', 'Pink'], ['#c4ccd6', 'Light grey']];
// Require two-step sign-in for everyone using this organisation's portal
async function drawSecurity() {
  const el = document.getElementById('secpanel'); if (!el) return;
  let st; try { st = await (await api(`/org/${encodeURIComponent(orgId)}/settings`)).json(); } catch { return; }
  el.innerHTML = `<div class="sec-row"><div class="grow"><h2 style="margin:0">${svg('lock', 18, 2.2)} Two-step sign-in</h2>
      <p class="small muted" style="margin:4px 0 0">Everyone using ${esc(currentOrg().name)}’s portal (owners, admins and approvers) must enter a code from an authenticator app, every 12 hours. Recommended: the portal shows people’s details and documents.</p>
      ${st.myTwoStep ? '' : '<p class="small" style="margin:6px 0 0"><b>Set it up for yourself first</b>, so you don’t lock yourself out.</p>'}</div>
    <input type="checkbox" class="switch" id="req2" aria-label="Require two-step sign-in" ${st.requireTwoStep ? 'checked' : ''}></div>
    ${st.myTwoStep ? '' : '<button class="btn ghost" id="me2" style="margin-top:10px">Set up two-step for me</button>'}`;
  document.getElementById('me2')?.addEventListener('click', () => twoStepGate('setup', 'Set it up for yourself, then you can require it for everyone.', { optional: true }));
  document.getElementById('req2').onchange = async (e) => {
    const on = e.target.checked;
    if (on && !(await confirmBox('Require two-step sign-in?', 'Everyone using this portal will need to set up an authenticator app the next time they open it. Their passports aren’t affected.', 'Require it'))) { e.target.checked = false; return; }
    try { await api(`/org/${encodeURIComponent(orgId)}/security`, { method: 'POST', body: JSON.stringify({ requireTwoStep: on }), noGate: true }); flash(on ? 'Two-step sign-in is now required' : 'Two-step sign-in is no longer required'); }
    catch (err) { e.target.checked = !on; flash(err.message, 'bad'); }
  };
}
function drawSettings() {
  const o = currentOrg();
  let accent = o.accent || DEFAULT_ACCENT, logoFile = null, removeLogo = false;
  const main = document.querySelector('main');
  const appearance = `<section class="glass panel appear"><div class="grow"><h2>Appearance</h2><p class="small muted" style="margin:4px 0 0">Just for you, on this device. Your passport uses the same setting.</p></div>
    <div class="seg-theme" role="group" aria-label="Appearance"><button type="button" data-theme-set="dark" aria-pressed="${!isLight()}" class="${isLight() ? '' : 'on'}">${svg('moon', 16, 2.2)} Dark</button>
    <button type="button" data-theme-set="light" aria-pressed="${isLight()}" class="${isLight() ? 'on' : ''}">${svg('sun', 16, 2.2)} Light</button></div></section>`;
  const bindAppearance = () => { for (const b of main.querySelectorAll('[data-theme-set]')) b.onclick = () => { setTheme(b.dataset.themeSet); render(); }; };
  if (!isOrgAdmin()) { main.innerHTML = `<div class="page-head"><h1>Appearance</h1></div>${appearance}<p class="small muted">Only organisation owners and admins can change the logo and colour.</p>`; bindAppearance(); return; }
  main.innerHTML = `
    <div class="page-head"><h1>Branding</h1><span class="muted small">Make the portal yours. Your logo and colour appear for everyone in your team, and your logo shows on staff passports.</span></div>
    ${appearance}
    <div class="cols">
      <section class="glass panel">
        <h2>Logo</h2>
        <p class="small muted">A square or wide logo works best. PNG with a transparent background is ideal. Up to 1 MB.</p>
        <div class="logo-drop"><div id="logoprev" class="logo-prev"></div>
          <div class="row-btns" style="justify-content:flex-start;margin:0"><label class="btn ghost" style="cursor:pointer">Choose image<input type="file" id="logofile" accept="image/png,image/jpeg,image/webp" hidden></label>
          <button class="btn ghost" id="logorm" ${o.logoUrl ? '' : 'hidden'}>Remove</button></div></div>
        <h2 style="margin-top:22px">Accent colour</h2>
        <p class="small muted">Used for buttons, links and highlights. Compliance colours stay green, amber and red so status always reads the same.</p>
        <div class="swatches">${SWATCHES.map(([c, n]) => `<button class="sw-named" data-c="${c}" aria-label="${n}"><span style="background:${c}"></span>${n}</button>`).join('')}</div>
      </section>
      <section class="glass panel"><h2>Preview</h2>
        <div class="preview" id="preview"></div>
      </section>
    </div>
    <section class="glass summary"><div class="grow"><div class="big">Save your branding</div><div class="small muted">Changes apply straight away for everyone in your team.</div></div>
      <button class="btn" id="savebrand">Save</button></section>`;
  bindAppearance();
  const draw = () => {
    const p = palette(accent);
    for (const b of main.querySelectorAll('.sw-named')) { b.classList.toggle('on', b.dataset.c === accent); b.setAttribute('aria-pressed', b.dataset.c === accent); }
    const logoSrc = removeLogo ? null : logoFile ? URL.createObjectURL(logoFile) : o.logoUrl;
    document.getElementById('logoprev').innerHTML = logoSrc ? `<img src="${esc(logoSrc)}" alt="Your logo">` : `<span class="org-mono big">${esc(initialsOf(o.name))}</span>`;
    document.getElementById('logorm').hidden = !logoSrc;
    document.getElementById('preview').innerHTML = `
      <div class="pv" style="--accent:${p.accent};--accent-light:${p.light};--accent-text:${p.text};--accent-ink:${p.ink};--accent-glow:${p.glow};--accent-soft:${p.soft}">
        <div class="pv-side"><div class="org-brand">${logoSrc ? `<img src="${esc(logoSrc)}" class="org-logo" alt="">` : `<span class="org-mono">${esc(initialsOf(o.name))}</span>`}<div class="org-name">${esc(o.name)}</div></div>
          <div class="nav on">Overview</div><div class="nav">Members</div><div class="nav">Approvals</div></div>
        <div class="pv-main"><div class="comp-banner ok mini"><span class="comp-badge">${svg('ok', 22, 3)}</span><div><div class="comp-word">COMPLIANT</div></div></div>
          <button class="btn" tabindex="-1">Invite someone</button></div></div>`;
  };
  draw();
  for (const b of main.querySelectorAll('.sw-named')) b.onclick = () => { accent = b.dataset.c; draw(); };
  document.getElementById('logofile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { logoFile = await shrinkLogo(f); removeLogo = false; draw(); } catch (err) { flash(err.message, 'bad'); }
  };
  document.getElementById('logorm').onclick = () => { logoFile = null; removeLogo = true; draw(); };
  document.getElementById('savebrand').onclick = async (ev) => {
    const btn = ev.currentTarget; btn.disabled = true;
    try {
      await api(`/org/${encodeURIComponent(orgId)}/settings`, { method: 'POST', body: JSON.stringify({ accent: accent === DEFAULT_ACCENT ? null : accent }) });
      if (logoFile) {
        const fd = new FormData(); fd.append('logo', logoFile, 'logo.png');
        const res = await fetch(`/api/org/${encodeURIComponent(orgId)}/logo`, { method: 'POST', body: fd, credentials: 'same-origin' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Logo upload failed');
      } else if (removeLogo && o.logoUrl) await api(`/org/${encodeURIComponent(orgId)}/logo`, { method: 'DELETE' });
      orgs = await (await api('/my-organisations')).json();
      applyBrand(); flash('Branding saved'); render();
    } catch (err) { flash(err.message, 'bad'); btn.disabled = false; }
  };
}
// Resize to at most 512px and save as PNG, keeping transparency
async function shrinkLogo(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Please choose a PNG, JPEG or WebP image');
  const img = await createImageBitmap(file);
  const k = Math.min(1, 512 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (blob.size > 1024 * 1024) throw new Error('That image is too large even after resizing');
  return blob;
}

// ------------------------------------------------------------ roles
// Which states a family has versions for so far, e.g. "QLD Blue Card; other states coming"
function familyStates(family, catalogue) {
  const st = [...new Set(catalogue.filter((q) => [].concat(family).includes(q.family)).flatMap((q) => q.states || []))].sort();
  return st.length ? `available for ${st.join(', ')}` : 'all states';
}
function ruleLabel(rule, catalogue) {
  const n = (id) => catalogue.find((q) => q.id === id)?.name || id;
  if (typeof rule === 'string') return n(rule);
  if (rule.family) return [].concat(rule.family).map((f) => catalogue.find((q) => q.family === f)?.familyLabel || f).join(' or ');
  if (rule.any_of) return 'Any one of: ' + rule.any_of.map(n).join(' / ');
  if (rule.when === 'once_employed') return n(rule.qual);
  if (rule.free_text) return rule.free_text;
  return '?';
}
function drawRoles(roles, catalogue, requests) {
  const active = roles.filter((r) => r.active), archived = roles.filter((r) => !r.active);
  const depts = {};
  for (const r of active) (depts[r.department] ||= []).push(r);
  const main = document.querySelector('main');
  main.innerHTML = `
    <div class="page-head"><h1>Roles</h1>${isOrgAdmin() ? '<div class="row-btns" style="margin:0"><button class="btn ghost" id="fromtpl">Start from a template</button><button class="btn" id="newrole">New role</button></div>' : ''}</div>
    <p class="small muted" style="margin:-6px 0 14px">Each role lists the qualifications people need. Choose from the SportsVIA qualification list. If one is missing, request it and SportsVIA will add it so it’s checked the same way everywhere.</p>
    ${Object.entries(depts).map(([d, list]) => `<section class="glass panel" style="margin-bottom:14px"><h2>${esc(d)}</h2>
      <ul class="olist">${list.map((r) => {
        const req = r.requirements.filter((q) => q.level === 'mandatory').length, des = r.requirements.length - req;
        return `<li><button class="orow" data-role="${esc(r.id)}"><div class="grow"><div class="title">${esc(r.name)}</div>
          <div class="meta">${req} required${des ? ` · ${des} desirable` : ''} · ${esc(r.requirements.filter((q) => q.level === 'mandatory').slice(0, 4).map((q) => ruleLabel(q.rule, catalogue)).join(', '))}${req > 4 ? '…' : ''}</div></div>
          <span class="meta">${r.holders} ${r.holders === 1 ? 'person' : 'people'}</span></button></li>`;
      }).join('')}</ul></section>`).join('') || `<div class="glass soon-card empty-state">${emptyArt('brief')}<h2 style="margin-top:0">No roles yet</h2>
      <p class="muted">Roles list the qualifications and training each job needs. Start from a template made for your kind of organisation, or build your own.</p>
      ${isOrgAdmin() ? '<div class="row-btns" style="justify-content:center"><button class="btn" id="fromtpl2">Start from a template</button><button class="btn ghost" id="newrole2">Build my own</button></div>' : ''}</div>`}
    ${archived.length ? `<details class="glass panel" style="margin-bottom:14px"><summary class="title" style="cursor:pointer">Archived roles (${archived.length})</summary>
      <ul class="olist">${archived.map((r) => `<li><button class="orow" data-role="${esc(r.id)}"><div class="grow"><div class="title">${esc(r.name)}</div><div class="meta">${esc(r.department)}</div></div><span class="tag">ARCHIVED</span></button></li>`).join('')}</ul></details>` : ''}
    <section class="glass panel" id="requests"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><h2 style="flex:1;margin:0">Qualification requests</h2>
      ${canManage() ? '<button class="btn ghost" id="newreq">Request a qualification</button>' : ''}</div>
      ${requests.length ? `<ul class="olist">${requests.map((q) => `<li class="orow" style="cursor:default"><div class="grow"><div class="title">${esc(q.name)}</div>
        <div class="meta">${esc([q.details, `Requested by ${q.requestedBy} on ${dmy(q.createdAt)}`].filter(Boolean).join(' · '))}</div>
        ${q.response ? `<div class="small" style="margin-top:4px">SportsVIA: ${esc(q.response)}</div>` : ''}</div>
        ${pill({ open: 'info', added: 'ok', declined: 'bad' }[q.status], { open: 'With SportsVIA', added: 'Added', declined: 'Declined' }[q.status])}</li>`).join('')}</ul>`
        : '<p class="small muted">Need a qualification that isn’t on the list? Request it here.</p>'}
    </section>`;
  document.getElementById('newrole')?.addEventListener('click', () => roleEditor(null, roles, catalogue));
  document.getElementById('newrole2')?.addEventListener('click', () => roleEditor(null, roles, catalogue));
  for (const b of [document.getElementById('fromtpl'), document.getElementById('fromtpl2')]) b?.addEventListener('click', templatePicker);
  document.getElementById('newreq')?.addEventListener('click', () => requestForm());
  for (const b of main.querySelectorAll('[data-role]')) b.onclick = () => roleEditor(roles.find((r) => r.id === b.dataset.role), roles, catalogue);
}
function requestForm(prefill = '') {
  const d = modal(`<h2>Request a qualification</h2>
    <p class="muted small">SportsVIA adds every qualification centrally, with its expiry rules and what evidence to upload, so it’s checked the same way for everyone. We’ll let you know here when it’s added.</p>
    <form id="rq">
      <label class="field">Qualification name<input name="name" required maxlength="120" value="${esc(prefill)}" placeholder="e.g. Bronze Medallion"></label>
      <label class="field">Details <span class="hint">optional</span><textarea name="details" rows="4" maxlength="1000" placeholder="Who issues it, unit code, how long it lasts, a link to more information"></textarea></label>
      <button class="btn block" style="margin-top:14px">Send request</button><div id="rqout"></div>
    </form>`);
  const f = d.querySelector('#rq'); f.name.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/org/${encodeURIComponent(orgId)}/qualification-requests`, { method: 'POST', body: JSON.stringify({ name: f.name.value, details: f.details.value }) });
      delete cache['qualification-requests']; flash('Request sent to SportsVIA'); closeDrawer(); if (location.hash === '#/roles') render(); else location.hash = '#/roles';
    } catch (err) { d.querySelector('#rqout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
// Plus: a position description (PDF) for a role. It's a document for that role's holders, so they always have it in their passport.
const pdOf = (roleId) => roleId && (cache.documents?.documents || []).find((x) => x.category === 'position' && (x.positions || []).includes(roleId));
function positionDescHtml(role, manage) {
  const doc = pdOf(role?.id);
  if (!hasFeature('documents')) return `<div class="field"><span>Position description</span><p class="small muted" style="margin:0">${svg('lock', 13, 2.4)} Upload a position description for each role, and staff in the role always have it in their passport. Part of Plus. <a href="#/billing">Upgrade to Plus</a></p></div>`;
  return `<div class="field"><span>Position description <span class="hint">PDF, optional</span></span>
    ${doc ? `<div class="pd-row">${svg('doc', 16, 2)} <button type="button" class="link" id="pd-view">${esc(doc.filename)}</button><span class="meta">version ${doc.version} · ${doc.confirmed}/${doc.audience} read</span>${manage ? '<button type="button" class="link small danger-text" id="pd-rm">Remove</button>' : ''}</div>` : ''}
    ${manage ? `<div class="pd-pick"><input type="file" id="pd-file" accept="application/pdf,.pdf" hidden>
      <button type="button" class="btn ghost sm" id="pd-choose">${svg('up', 14, 2.4)} ${doc ? 'Replace PDF' : 'Upload PDF'}</button><span class="meta" id="pd-name"></span></div>
      <label class="pd-agree"><input type="checkbox" id="pd-agree" ${doc ? (doc.mustRead ? 'checked' : '') : 'checked'}> <span>Staff must confirm they’ve read and agree to it</span></label>
      <small class="muted">${doc ? 'A new PDF asks everyone in the role to read and agree again.' : 'Staff given this role see it in their passport’s documents for as long as they hold the role.'}</small>` : ''}</div>`;
}
async function savePositionDesc(roleId, roleName, file, mustRead) {
  if (file && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new Error('Upload the position description as a PDF');
  const doc = pdOf(roleId), fd = new FormData();
  fd.set('title', `${roleName} position description`); fd.set('category', 'position'); fd.set('positions', JSON.stringify([roleId]));
  fd.set('description', `For the ${roleName} role.`); fd.set('mustRead', mustRead ? '1' : '0'); if (file) fd.set('file', file);
  await api(`/org/${encodeURIComponent(orgId)}/documents${doc ? `/${doc.id}` : ''}`, { method: 'POST', body: fd });
}
function roleEditor(role, roles, catalogue) {
  const editing = !!role, manage = isOrgAdmin();
  // Working copy of requirements: { level, rule }
  let reqs = role ? role.requirements.map((r) => ({ level: r.level, rule: JSON.parse(JSON.stringify(r.rule)) })) : [];
  let paid = role?.paid || null, kids = role?.withChildren ?? null;
  const depts = [...new Set(roles.map((r) => r.department))].sort();
  const d = modal(`
    <h2>${editing ? esc(role.name) : 'New role'}</h2>
    ${editing && role.holders ? `<div class="notice" style="margin-top:6px">${role.holders} ${role.holders === 1 ? 'person holds' : 'people hold'} this role. Changes to requirements apply to them straight away.</div>` : ''}
    ${editing && !role.active ? '<div class="notice" style="margin-top:6px">This role is archived and can’t be given to anyone.</div>' : ''}
    <form id="rf">
      <label class="field">Role name<input name="name" required maxlength="80" value="${esc(role?.name || '')}" ${manage ? '' : 'disabled'} placeholder="e.g. Swim Teacher"></label>
      <label class="field">Department or area<input name="department" maxlength="60" list="deptlist" value="${esc(role?.department || '')}" ${manage ? '' : 'disabled'} placeholder="e.g. Learn to Swim"><datalist id="deptlist">${depts.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></label>
      <label class="field">Notes <span class="hint">optional</span><textarea name="notes" rows="2" maxlength="500" ${manage ? '' : 'disabled'}>${esc(role?.notes || '')}</textarea></label>
      <div class="field"><span>Is this a paid or volunteer role?</span><div class="seg-theme" role="group" id="rq-paid">${[['paid', 'Paid'], ['volunteer', 'Volunteer']].map(([v, l]) => `<button type="button" data-v="${v}" class="${role?.paid === v ? 'on' : ''}" ${manage ? '' : 'disabled'}>${l}</button>`).join('')}</div></div>
      <div class="field"><span>Does this role involve working with children?</span><div class="seg-theme" role="group" id="rq-kids">${[['yes', 'Yes'], ['no', 'No']].map(([v, l]) => `<button type="button" data-v="${v}" class="${role?.withChildren === (v === 'yes') ? 'on' : ''}" ${manage ? '' : 'disabled'}>${l}</button>`).join('')}</div></div>
      <div id="rq-tip"></div>
      ${positionDescHtml(role, manage)}
      <h3>Qualifications for this role</h3>
      <div id="reqlist"></div>
      ${manage ? `<div class="addreq">
        <input type="search" id="qsearch" class="psearch" placeholder="Search the SportsVIA list to add a qualification" aria-label="Search qualifications">
        <div id="qresults" class="qresults"></div>
        <div class="small muted" style="margin-top:8px">Can’t find it? <button type="button" class="link" id="askreq">Request it from SportsVIA</button></div>
      </div>` : ''}
      ${manage ? `<div class="row-btns" style="margin-top:20px">
        ${editing ? `<button type="button" class="btn ghost" id="archive">${role.active ? 'Archive role' : 'Restore role'}</button>` : ''}
        <button class="btn">${editing ? 'Save changes' : 'Create role'}</button></div>` : ''}
      <div id="rout"></div>
    </form>`, { wide: true });
  const list = d.querySelector('#reqlist');
  const drawReqs = () => {
    list.innerHTML = reqs.length ? reqs.map((r, i) => {
      const single = typeof r.rule === 'string' || r.rule.when === 'once_employed';
      const qid = typeof r.rule === 'string' ? r.rule : r.rule.qual;
      return `<div class="reqrow">
        <div class="grow"><div class="title">${esc(ruleLabel(r.rule, catalogue))}</div>
          ${r.rule.free_text ? '<div class="meta">Checked by your team (set up by SportsVIA)</div>' : ''}
          ${r.rule.family ? `<div class="meta">The right state’s version for where the role is (${esc(familyStates(r.rule.family, catalogue))})</div>` : ''}
          ${single && manage ? `<label class="mini-check"><input type="checkbox" data-grace="${i}" ${r.rule.when === 'once_employed' ? 'checked' : ''}> Can start first, must have it within 30 days</label>` : single && r.rule.when === 'once_employed' ? '<div class="meta">Within 30 days of starting</div>' : ''}
          ${qid && catalogue.find((q) => q.id === qid)?.kind === 'training' ? '<div class="meta">Your staff training · you record completions</div>' : qid && catalogue.find((q) => q.id === qid)?.ownOrg ? '<div class="meta">Added by SportsVIA for your organisation</div>' : ''}</div>
        <div class="lvl" role="group" aria-label="Required or desirable">
          <button type="button" data-lvl="${i}" data-v="mandatory" class="${r.level === 'mandatory' ? 'on' : ''}" ${manage ? '' : 'disabled'}>Required</button>
          <button type="button" data-lvl="${i}" data-v="desired" class="${r.level === 'desired' ? 'on' : ''}" ${manage ? '' : 'disabled'}>Desirable</button></div>
        ${manage ? `<button type="button" class="x-sm" data-rm="${i}" aria-label="Remove">${svg('x', 14, 2.6)}</button>` : ''}
      </div>`;
    }).join('') : '<p class="small muted">No qualifications yet. Search below to add one.</p>';
    for (const b of list.querySelectorAll('[data-lvl]')) b.onclick = () => { reqs[+b.dataset.lvl].level = b.dataset.v; drawReqs(); };
    for (const b of list.querySelectorAll('[data-rm]')) b.onclick = () => { reqs.splice(+b.dataset.rm, 1); drawReqs(); drawResults(); drawTip(); };
    for (const c of list.querySelectorAll('[data-grace]')) c.onchange = () => {
      const r = reqs[+c.dataset.grace]; const id = typeof r.rule === 'string' ? r.rule : r.rule.qual;
      r.rule = c.checked ? { qual: id, when: 'once_employed' } : id;
    };
  };
  // Paid or volunteer + works with children → which Working with Children Check to require
  const wwIdx = () => reqs.findIndex((r) => r.rule && r.rule.family && [].concat(r.rule.family).some((f) => /^wwcc_/.test(f)));
  const drawTip = () => {
    const box = d.querySelector('#rq-tip'), i = wwIdx(), cur = i < 0 ? null : [].concat(reqs[i].rule.family)[0];
    const want = paid === 'volunteer' ? 'wwcc_volunteer' : 'wwcc_paid', wantWord = want === 'wwcc_paid' ? 'Working with Children Check (paid work)' : 'Working with Children Check (volunteers)';
    const states = `<p class="small muted" style="margin:6px 0 0">${svg('i', 13, 2.4)} This one requirement works in every state. Each person needs the check for the <b>state where they work this role</b>: the address of the place you give them the role at decides it. A coach at your Geelong pool needs Victoria’s check, the same role at your Gold Coast pool needs a Queensland blue card, and someone in both needs both. They’re asked for the right one in their passport.</p>`;
    let html = '';
    if (kids === true && !paid) html = '<div class="notice info">Is it paid or volunteer? That decides which check to ask for.</div>';
    else if (kids === true && cur === want) html = `<div class="notice upd">✓ Requires a ${esc(wantWord)}.</div>${states}`;
    else if (kids === true && cur) html = `<div class="notice warn">This ${paid} role asks for the ${cur === 'wwcc_paid' ? 'paid' : 'volunteer'} check. ${paid === 'paid' ? 'In most states a volunteer check doesn’t cover paid work.' : 'A paid check also covers volunteering, so this works, but asking for the volunteer check lets volunteers use theirs.'} ${manage ? `<button type="button" class="link" id="rq-swap">Switch to the ${paid} check</button>` : ''}</div>${states}`;
    else if (kids === true) html = `<div class="notice warn">We suggest requiring a <b>${esc(wantWord)}</b>. ${manage ? `<button type="button" class="btn sm" id="rq-add" style="margin-left:6px">Add it</button>` : ''}</div>${states}`;
    else if (kids === false && cur) html = '<div class="notice info">This role has a Working with Children Check but doesn’t work with children. Keep it if they could still have contact with children, or remove it below.</div>';
    box.innerHTML = html;
    box.querySelector('#rq-add')?.addEventListener('click', () => { reqs.unshift({ level: 'mandatory', rule: { family: want } }); drawReqs(); drawResults(); drawTip(); });
    box.querySelector('#rq-swap')?.addEventListener('click', () => { reqs[wwIdx()].rule = { family: want }; drawReqs(); drawResults(); drawTip(); });
  };
  for (const b of d.querySelectorAll('#rq-paid [data-v]')) b.onclick = () => { paid = b.dataset.v; for (const x of d.querySelectorAll('#rq-paid [data-v]')) x.classList.toggle('on', x === b); drawTip(); };
  for (const b of d.querySelectorAll('#rq-kids [data-v]')) b.onclick = () => { kids = b.dataset.v === 'yes'; for (const x of d.querySelectorAll('#rq-kids [data-v]')) x.classList.toggle('on', x === b); drawTip(); };
  const used = () => new Set(reqs.flatMap((r) => typeof r.rule === 'string' ? [r.rule] : r.rule.qual ? [r.rule.qual] : r.rule.family ? [].concat(r.rule.family).map((f) => 'fam:' + f) : r.rule.any_of || []));
  // Families (state versions) are offered as one choice; their individual versions aren't listed
  const fams = [...new Map(catalogue.filter((q) => q.family).map((q) => [q.family, { id: 'fam:' + q.family, name: q.familyLabel || q.family, category: q.category,
    unitCode: `Right state for where the role is · ${familyStates(q.family, catalogue)}`, family: q.family }])).values()];
  const choices = [...fams, ...catalogue.filter((q) => !q.family)];
  const anyPick = new Set();
  const drawResults = () => {
    const box = d.querySelector('#qresults'); if (!box) return;
    const t = d.querySelector('#qsearch').value.trim().toLowerCase();
    const u = used();
    const hits = choices.filter((q) => !u.has(q.id) && (!t || q.name.toLowerCase().includes(t) || (q.unitCode || '').toLowerCase().includes(t) || q.category.toLowerCase().includes(t)));
    const groups = {};
    for (const q of hits.slice(0, t ? 40 : 200)) (groups[q.category] ||= []).push(q);
    box.innerHTML = `${anyPick.size ? `<div class="anybar"><span class="small"><b>${anyPick.size}</b> selected for “any one of”</span>
        <button type="button" class="btn ghost sm" id="anyclear">Clear</button><button type="button" class="btn sm" id="anyadd" ${anyPick.size < 2 ? 'disabled' : ''}>Add as “any one of”</button></div>` : ''}
      ${Object.entries(groups).map(([c, qs]) => `<div class="label" style="margin:10px 4px 4px">${esc(c)}</div>${qs.map((q) => `<div class="qhit">
        <div class="grow"><div class="title">${esc(q.name)}</div>${q.unitCode ? `<div class="meta">${esc(q.unitCode)}</div>` : ''}</div>
        ${q.family ? '' : `<label class="mini-check" title="Pick several, then add them as alternatives"><input type="checkbox" data-any="${esc(q.id)}" ${anyPick.has(q.id) ? 'checked' : ''}> Either/or</label>`}
        <button type="button" class="btn sm" data-add="${esc(q.id)}">Add</button></div>`).join('')}`).join('') || (t && catalogue.some((q) => u.has(q.id) && q.name.toLowerCase().includes(t))
          ? '<p class="small muted" style="padding:6px 4px">Already in this role.</p>'
          : `<p class="small muted" style="padding:6px 4px">No match on the SportsVIA list or your staff training. <button type="button" class="link" data-askname="${esc(t)}">Request “${esc(t)}” from SportsVIA</button> or create it on the Training page if your organisation delivers it.</p>`)}`;
    for (const b of box.querySelectorAll('[data-add]')) b.onclick = () => {
      const id = b.dataset.add;
      reqs.push({ level: 'mandatory', rule: id.startsWith('fam:') ? { family: id.slice(4) } : id }); anyPick.delete(id); drawReqs(); drawResults(); drawTip();
    };
    for (const c of box.querySelectorAll('[data-any]')) c.onchange = () => { c.checked ? anyPick.add(c.dataset.any) : anyPick.delete(c.dataset.any); drawResults(); };
    box.querySelector('#anyclear')?.addEventListener('click', () => { anyPick.clear(); drawResults(); });
    box.querySelector('#anyadd')?.addEventListener('click', () => { reqs.push({ level: 'mandatory', rule: { any_of: [...anyPick] } }); anyPick.clear(); drawReqs(); drawResults(); });
    box.querySelector('[data-askname]')?.addEventListener('click', (e) => requestForm(e.currentTarget.dataset.askname));
  };
  drawReqs(); drawTip();
  const pdDoc = pdOf(role?.id);
  d.querySelector('#pd-choose')?.addEventListener('click', () => d.querySelector('#pd-file').click());
  d.querySelector('#pd-file')?.addEventListener('change', (e) => { const fl = e.target.files[0]; d.querySelector('#pd-name').textContent = fl ? fl.name : ''; });
  d.querySelector('#pd-view')?.addEventListener('click', () => openViewer({ src: pdDoc.fileUrl, filename: pdDoc.filename, contentType: 'application/pdf' }));
  d.querySelector('#pd-rm')?.addEventListener('click', async () => {
    if (!(await confirmBox('Remove the position description?', 'Staff in this role won’t see it in their passport any more.', 'Remove', true))) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/documents/${pdDoc.id}/archive`, { method: 'POST', body: '{}' }); fresh(); flash('Position description removed'); closeDrawer(); render(); } catch (e) { flash(e.message, 'bad'); }
  });
  if (manage) {
    d.querySelector('#qsearch').oninput = drawResults;
    drawResults();
    d.querySelector('#askreq').onclick = () => requestForm();
  }
  const f = d.querySelector('#rf');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (kids === true && wwIdx() < 0 && !(await confirmBox('No Working with Children Check?', 'You said this role works with children, but it doesn’t require a Working with Children Check. Save it anyway?', 'Save anyway'))) return;
    const body = { name: f.name.value, department: f.department.value, notes: f.notes.value, requirements: reqs, paid, withChildren: kids };
    try {
      let id = role?.id;
      if (editing) await api(`/org/${encodeURIComponent(orgId)}/roles/${encodeURIComponent(role.id)}`, { method: 'PUT', body: JSON.stringify(body) });
      else id = (await (await api(`/org/${encodeURIComponent(orgId)}/roles`, { method: 'POST', body: JSON.stringify(body) })).json()).id;
      const pdf = d.querySelector('#pd-file')?.files[0], agree = !!d.querySelector('#pd-agree')?.checked, pdDoc0 = pdOf(id);
      // Upload or replace the PDF, or just change whether staff must agree to it
      if (pdf || (pdDoc0 && pdDoc0.mustRead !== agree)) await savePositionDesc(id, f.name.value.trim(), pdf || null, agree);
      fresh(); flash(editing ? 'Role saved' : 'Role created'); closeDrawer(); render();
    } catch (err) { d.querySelector('#rout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
  d.querySelector('#archive')?.addEventListener('click', async () => {
    if (role.active && !(await confirmBox(`Archive ${role.name}?`, 'It won’t be offered when inviting people or adding roles. You can restore it later.', 'Archive', true))) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/roles/${encodeURIComponent(role.id)}/${role.active ? 'archive' : 'restore'}`, { method: 'POST', body: '{}' }); }
    catch (err) { return flash(err.message, 'bad'); }
    fresh(); flash(role.active ? 'Role archived' : 'Role restored'); closeDrawer(); render();
  });
}

// ------------------------------------------------------------ staff training
const VALID = [[null, 'Doesn’t expire'], [1, '1 year'], [2, '2 years'], [3, '3 years'], [5, '5 years'], [10, '10 years']];
const validText = (y) => (y ? `Current for ${y} year${y === 1 ? '' : 's'}` : 'Doesn’t expire');
function drawTraining(list) {
  const active = list.filter((t) => !t.archived), archived = list.filter((t) => t.archived);
  const main = document.querySelector('main');
  main.innerHTML = `
    <div class="page-head"><h1>Staff training</h1>${isOrgAdmin() ? '<button class="btn" id="newtr">New training</button>' : ''}</div>
    <p class="small muted" style="margin:-6px 0 14px">Training your organisation delivers itself, like inductions, drills and policy briefings. You create it, add it to roles on the Roles page, and record who’s completed it. It doesn’t need a SportsVIA check, because you’re the source. Formal qualifications come from the SportsVIA list.</p>
    ${active.length ? `<div class="tgrid">${active.map((t) => `<a class="glass tcard" href="#/training?t=${encodeURIComponent(t.id)}">
      <div class="title" style="font-size:16px">${esc(t.name)}</div><div class="meta">${esc(validText(t.validYears))}</div>
      <div class="tstat"><span class="n">${t.completed}</span> completed</div>
      <div class="meta">${t.usedBy.length ? esc('In roles: ' + [...new Set(t.usedBy.map((u) => u.role))].join(', ')) : 'Not in any role yet'}</div></a>`).join('')}</div>`
      : `<div class="glass soon-card empty-state">${emptyArt('flag')}<h2 style="margin-top:0">No staff training yet</h2><p class="muted">Create your first training item, for example “Site induction” or “Pool evacuation drill”.</p></div>`}
    ${archived.length ? `<details class="glass panel" style="margin-top:14px"><summary class="title" style="cursor:pointer">Archived (${archived.length})</summary>
      <ul class="olist">${archived.map((t) => `<li><a class="orow" href="#/training?t=${encodeURIComponent(t.id)}"><div class="grow"><div class="title">${esc(t.name)}</div></div><span class="tag">ARCHIVED</span></a></li>`).join('')}</ul></details>` : ''}`;
  document.getElementById('newtr')?.addEventListener('click', () => trainingEditor(null));
}
function trainingEditor(t) {
  const d = modal(`<h2>${t ? 'Edit training' : 'New staff training'}</h2>
    <form id="tf">
      <label class="field">Name<input name="name" required maxlength="100" value="${esc(t?.name || '')}" placeholder="e.g. Pool evacuation drill"></label>
      <label class="field">Description <span class="hint">optional, staff see this</span><textarea name="description" rows="3" maxlength="500" placeholder="What it covers and how it’s delivered">${esc(t && t.description !== 'Delivered by your organisation' ? t.description : '')}</textarea></label>
      <label class="field">How long it stays current<select name="valid">${VALID.map(([v, l]) => `<option value="${v ?? ''}" ${(t?.validYears ?? null) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${t ? '<p class="small muted">Changing how long it stays current recalculates expiry dates for everyone.</p>' : ''}
      <div class="row-btns" style="margin-top:18px">${t ? `<button type="button" class="btn ghost" id="tarch">${t.archived ? 'Restore' : 'Archive'}</button>` : ''}<button class="btn">${t ? 'Save' : 'Create training'}</button></div>
      <div id="tout"></div>
    </form>`);
  const f = d.querySelector('#tf'); f.name.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, description: f.description.value, validYears: f.valid.value ? Number(f.valid.value) : null };
    try {
      if (t) await api(`/org/${encodeURIComponent(orgId)}/training/${encodeURIComponent(t.id)}`, { method: 'PUT', body: JSON.stringify(body) });
      else {
        const res = await (await api(`/org/${encodeURIComponent(orgId)}/training`, { method: 'POST', body: JSON.stringify(body) })).json();
        fresh(); closeDrawer(); flash('Training created. Now record who’s completed it, or add it to a role.'); location.hash = `#/training?t=${encodeURIComponent(res.id)}`; return;
      }
      fresh(); closeDrawer(); flash('Training saved'); render();
    } catch (err) { d.querySelector('#tout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
  d.querySelector('#tarch')?.addEventListener('click', async () => {
    try { await api(`/org/${encodeURIComponent(orgId)}/training/${encodeURIComponent(t.id)}/${t.archived ? 'restore' : 'archive'}`, { method: 'POST', body: '{}' }); }
    catch (err) { return flash(err.message, 'bad'); }
    fresh(); closeDrawer(); flash(t.archived ? 'Training restored' : 'Training archived'); render();
  });
}
const tsel = { ids: new Set(), text: '', show: 'all' };
function drawTrainingDetail(t, roles) {
  const main = document.querySelector('main');
  const manage = canManage() && !t.archived;
  const status = (p) => {
    if (!p.latest) return ['none', 'Not completed'];
    if (p.latest.state === 'expired') return ['bad', `Expired ${dmy(p.latest.expires)}`];
    if (p.latest.state === 'expiring' || p.latest.state === 'grace') return ['warn', `Completed ${dmy(p.latest.date)} · expires ${dmy(p.latest.expires)}`];
    return ['ok', `Completed ${dmy(p.latest.date)}${p.latest.expires ? ` · until ${dmy(p.latest.expires)}` : ''}`];
  };
  const needs = (p) => p.neededBy.length && (!p.latest || ['expired', 'expiring', 'grace'].includes(p.latest.state));
  const draw = () => {
    const q = tsel.text.toLowerCase();
    const shown = t.people.filter((p) => (!q || p.name.toLowerCase().includes(q) || p.email.includes(q) || p.roles.some((r) => r.toLowerCase().includes(q)))
      && (tsel.show === 'all' || (tsel.show === 'needs' ? needs(p) : tsel.show === 'done' ? p.latest && p.latest.state !== 'expired' : p.roles.includes(tsel.show))));
    const done = t.people.filter((p) => p.latest && p.latest.state !== 'expired').length, needing = t.people.filter(needs).length;
    main.innerHTML = `
      <div class="page-head"><div style="flex:1"><a href="#/training" class="small muted">← Staff training</a><h1 style="margin-top:4px">${esc(t.name)}</h1>
        <div class="meta">${esc(validText(t.validYears))}${t.description && t.description !== 'Delivered by your organisation' ? ' · ' + esc(t.description) : ''}</div></div>
        ${isOrgAdmin() ? '<button class="btn ghost" id="edittr">Edit</button>' : ''}</div>
      ${t.archived ? '<div class="notice" style="margin-bottom:14px">This training is archived. Restore it to record new completions.</div>' : ''}
      <div class="tiles" style="margin-bottom:16px">
        <div class="glass tile ok"><div class="n">${done}</div><div class="l">Completed and current</div></div>
        <div class="glass tile ${needing ? 'bad' : 'none'}"><div class="n">${needing}</div><div class="l">Need it for their role</div></div>
        <div class="glass tile none"><div class="n">${t.people.length}</div><div class="l">Linked staff</div></div>
      </div>
      <section class="glass panel">
        <h2>${manage ? '<span class="step">1</span>Choose who completed it' : 'Staff'}</h2>
        <div class="tools">
          <input type="search" id="tq" placeholder="Search name, email or role" value="${esc(tsel.text)}" aria-label="Search staff">
          <select id="tshow" aria-label="Show">
            <option value="all" ${tsel.show === 'all' ? 'selected' : ''}>Everyone</option>
            <option value="needs" ${tsel.show === 'needs' ? 'selected' : ''}>Need it (not done or expiring)</option>
            <option value="done" ${tsel.show === 'done' ? 'selected' : ''}>Completed</option>
            ${[...new Set(t.people.flatMap((p) => p.roles))].sort().map((r) => `<option value="${esc(r)}" ${tsel.show === r ? 'selected' : ''}>Role: ${esc(r)}</option>`).join('')}
          </select>
        </div>
        ${manage ? `<div class="tools"><button class="chip" id="tall">Select all shown</button><button class="chip" id="tneeds">Select everyone who needs it</button><button class="chip" id="tnone">Clear</button></div>` : ''}
        <div class="picklist" style="max-height:none">${shown.map((p) => { const [tone, label] = status(p); return `<div class="opt" style="cursor:${manage ? 'pointer' : 'default'}">
          ${manage ? `<input type="checkbox" data-tp="${esc(p.membershipId)}" ${tsel.ids.has(p.membershipId) ? 'checked' : ''} aria-label="${esc(p.name)}">` : ''}
          <div class="grow"><div class="title">${esc(p.name)}</div><div class="meta">${esc(p.roles.join(', ') || 'No role')}${p.neededBy.length ? ` · ${p.neededBy.some((n) => n.level === 'mandatory') ? 'required' : 'desirable'} for their role` : ''}</div></div>
          ${pill(tone, label)}
          ${manage && p.latest ? `<button class="link" data-undo="${esc(p.latest.recordId)}" data-name="${esc(p.name)}" title="Remove this completion">Undo</button>` : ''}</div>`; }).join('') || '<p class="muted small" style="padding:8px">No one matches.</p>'}</div>
      </section>
      ${manage ? `<section class="glass summary">
        <span class="step">2</span>
        <label class="field" style="margin:0">Date completed<input type="date" id="tdate" max="${new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Brisbane' })}" value="${new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Brisbane' })}"></label>
        <label class="field grow" style="margin:0">Note <span class="hint">optional, e.g. who ran it</span><input id="tnote" maxlength="300" placeholder="Session run by …"></label>
        <button class="btn" id="trec" ${tsel.ids.size ? '' : 'disabled'}>Record for ${tsel.ids.size || '…'} ${tsel.ids.size === 1 ? 'person' : 'people'}</button>
      </section>` : ''}`;
    const tq = document.getElementById('tq');
    tq.oninput = () => { tsel.text = tq.value; const pos = tq.selectionStart; draw(); const n = document.getElementById('tq'); n.focus(); n.setSelectionRange(pos, pos); };
    document.getElementById('tshow').onchange = (e) => { tsel.show = e.target.value; draw(); };
    document.getElementById('edittr')?.addEventListener('click', () => trainingEditor(t));
    if (!manage) return;
    for (const c of main.querySelectorAll('[data-tp]')) c.onchange = () => { c.checked ? tsel.ids.add(c.dataset.tp) : tsel.ids.delete(c.dataset.tp); keep(); };
    for (const o of main.querySelectorAll('.opt')) o.onclick = (e) => { if (e.target.closest('input,button')) return; const c = o.querySelector('[data-tp]'); c.checked = !c.checked; c.onchange(); };
    document.getElementById('tall').onclick = () => { shown.forEach((p) => tsel.ids.add(p.membershipId)); keep(); draw(); };
    document.getElementById('tneeds').onclick = () => { t.people.filter(needs).forEach((p) => tsel.ids.add(p.membershipId)); keep(); draw(); };
    document.getElementById('tnone').onclick = () => { tsel.ids.clear(); keep(); draw(); };
    for (const b of main.querySelectorAll('[data-undo]')) b.onclick = async () => {
      if (!(await confirmBox(`Remove ${b.dataset.name}’s completion?`, 'Use this if it was recorded by mistake. It will be removed from their passport.', 'Remove', true))) return;
      try { await api(`/org/${encodeURIComponent(orgId)}/training-records/${encodeURIComponent(b.dataset.undo)}/remove`, { method: 'POST', body: '{}' }); }
      catch (err) { return flash(err.message, 'bad'); }
      fresh(); flash('Completion removed', 'none'); render();
    };
    document.getElementById('trec').onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const n = tsel.ids.size;
      try {
        await api(`/org/${encodeURIComponent(orgId)}/training/${encodeURIComponent(t.id)}/completions`, { method: 'POST', body: JSON.stringify({ membershipIds: [...tsel.ids], date: document.getElementById('tdate').value, note: document.getElementById('tnote').value }) });
      } catch (err) { btn.disabled = false; return flash(err.message, 'bad'); }
      tsel.ids.clear(); fresh(); flash(`Recorded for ${n} ${n === 1 ? 'person' : 'people'}. It’s on their passports now.`); render();
    };
  };
  // Keep the button label in step without redrawing the list
  const keep = () => { const b = document.getElementById('trec'); if (b) { const n = tsel.ids.size; b.disabled = !n; b.textContent = `Record for ${n || '…'} ${n === 1 ? 'person' : 'people'}`; } };
  draw();
}

// ------------------------------------------------------------ structure: sites, sports, clubs
const KIND_ORDER = { site: 0, sport: 1, club: 2 };
const byKind = (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name);
const CHILD_KINDS = { null: ['site', 'sport', 'club'], site: ['sport', 'club'], sport: ['club'], club: [] };
const KIND_HELP = { site: 'A physical place you operate, with an address, e.g. Riverbend Aquatic Centre. Its state decides which state’s checks apply', sport: 'A service or program you run at a location, e.g. Learn to Swim or a fitness gym. Staff get roles in it', club: 'A club that operates at a location, usually with its own members, coaches and volunteers, e.g. Riverbend Swim Club. It works like a business' };
// What each part of an organisation means in SportsVIA
const STRUCTURE_TERMS = [
  ['tree', 'Organisation', 'The account that uses SportsVIA: the company, council or body that engages your people, e.g. Lumen Leisure Group.',
    ['Holds your roles, documents, inspections, checklists and subscription', 'Organisation admins see everyone, at every location']],
  ['place', 'Location', 'A physical place you operate, with an address, e.g. Riverbend Aquatic Centre.',
    ['Its state decides which state’s checks roles there need (a Queensland pool needs a Blue Card)', 'Location admins see everyone working at that location', 'Group locations by region, e.g. Northern or Coastal']],
  ['brief', 'Business', 'A service or program you run at a location, e.g. Learn to Swim, Fitness Gym or Squad.',
    ['Always at a location. Each location has its own: Learn to Swim at Riverbend and at Wattle Grove are separate', 'Staff get their roles in a business', 'Business admins see only that business’s people']],
  ['flag', 'Club', 'A club that operates at a location, usually with its own members, coaches and volunteers, e.g. Riverbend Swim Club.',
    ['Works just like a business, labelled as a club', 'Always at a location, or inside a business there (e.g. a squad’s club)', 'Club admins see only the club’s people']],
];
function structureGuide() {
  modal(`<div class="meta">Structure</div><h2>What do these mean?</h2>
    <p class="muted small" style="margin-top:-2px">How SportsVIA describes where your people work. Set it up once, then give people roles in the right business or club.</p>
    <div class="sg-terms">${STRUCTURE_TERMS.map(([ic, name, what, points]) => `<div class="sg-term k-${name.toLowerCase()}"><span class="sg-ic">${svg(ic, 20, 2.1)}</span>
      <div class="sg-body"><div class="sg-name">${name}</div><div class="sg-what">${what}</div><ul class="sg-pts">${points.map((x) => `<li>${x}</li>`).join('')}</ul></div></div>`).join('')}</div>
    <div class="sg-name" style="margin:18px 0 8px">An example</div>
    <div class="sg-eg">
      <div class="sg-l0">${svg('tree', 15, 2.2)} <b>Lumen Leisure Group</b> <span>organisation</span></div>
      <div class="sg-l1">${svg('place', 15, 2.2)} <b>Riverbend</b> <span>location · Northern</span></div>
      <div class="sg-l2">${svg('brief', 14, 2.2)} Learn to Swim <span>business</span></div>
      <div class="sg-l2">${svg('brief', 14, 2.2)} Fitness Gym <span>business</span></div>
      <div class="sg-l2">${svg('flag', 14, 2.2)} Riverbend Swim Club <span>club</span></div>
      <div class="sg-l1">${svg('place', 15, 2.2)} <b>Wattle Grove</b> <span>location · Northern</span></div>
      <div class="sg-l2">${svg('brief', 14, 2.2)} Learn to Swim <span>business</span></div>
    </div>
    <p class="small muted" style="margin:12px 0 0"><b>People who work in more than one place</b> hold a role in each, e.g. Sam is a Swim Teacher with Learn to Swim and a Coach with Riverbend Swim Club. Each one’s admins see Sam’s details for their role.</p>
    <p class="small muted" style="margin:8px 0 0"><b>Codes</b> are your own IDs for any of these (e.g. from your finance or booking system), so you can search and match them.</p>`, { wide: true });
}
function compChip(u) {
  if (!u.people) return pill('none', 'No one yet');
  if (u.nonCompliant) return pill('bad', `Non-compliant · ${u.nonCompliant} of ${u.people}`) + (u.withSportsVIA ? ' ' + pill('info', `${u.withSportsVIA} with SportsVIA`) : '');
  if (u.withSportsVIA) return pill('info', `Waiting on SportsVIA · ${u.withSportsVIA} of ${u.people}`);
  return pill('ok', `Compliant · ${u.people} ${u.people === 1 ? 'person' : 'people'}`);
}
function teamList(team, manage) {
  if (!team.length) return '<div class="meta">No admins here yet</div>';
  return team.map((t) => `<div class="team-row"><span class="tm-av">${esc(((t.name || t.email || '?').trim()[0] || '?').toUpperCase())}</span><span class="grow tm-who"><b>${esc(t.name || t.email)}${t.personId === cache.units?.me ? ' <span class="tm-you">You</span>' : ''}</b>${t.name ? `<span class="meta">${esc(t.email)}</span>` : ''}</span><span class="tag">${esc(ROLE_NAME[t.role])}</span>
    ${t.personId === cache.units?.me ? '' : manage && t.role !== 'owner' ? `<button class="link" data-rmteam="${esc(t.personId)}" data-name="${esc(t.name || t.email)}">Remove</button>` : ''}</div>`).join('');
}
// The organisation structure chart (PDF)
async function downloadChart(btn) {
  if (!(await confirmDownload('the structure chart'))) return;
  btn.disabled = true;
  try {
    const res = await api(`/org/${encodeURIComponent(orgId)}/units/chart.pdf`);
    const url = URL.createObjectURL(await res.blob()), a = document.createElement('a');
    a.href = url; a.download = `${currentOrg().name} structure ${new Date(Date.now() + 36e6).toISOString().slice(0, 10)}.pdf`; document.body.appendChild(a); a.click(); a.remove();
  } catch (err) { flash(err.message, 'bad'); }
  btn.disabled = false;
}
// Structure: a settings page, seldom used. One simple list: each location with its businesses and clubs under it.
// Tap anything for its details and what you can do with it. No compliance here (that's on the Overview).
let structView = { q: '', group: null, open: {} };
let canEdit = () => false; // set by drawStructure: who may change an existing part
function drawStructure(tree) {
  const manage = canManage();
  const myUnit = tree.units.find((x) => x.id === tree.myUnitId);
  canEdit = (u) => tree.orgLevel || (manage && myUnit?.kind === 'site' && u.kind !== 'site' && u.id !== tree.myUnitId);
  const active = tree.units.filter((u) => !u.archived), archived = tree.units.filter((u) => u.archived);
  const locations = active.filter((u) => u.kind === 'site').sort((a, b) => a.name.localeCompare(b.name));
  const kidsOf = (id) => active.filter((c) => c.parentId === id).sort(byKind);
  const inside = (id) => { const out = [], walk = (pid) => { for (const c of kidsOf(pid)) { out.push(c); walk(c.id); } }; walk(id); return out; };
  const loose = active.filter((u) => u.kind !== 'site' && (!u.parentId || !active.some((p) => p.id === u.parentId)));
  const nBiz = active.filter((u) => u.kind === 'sport').length, nClub = active.filter((u) => u.kind === 'club').length;
  const regions = [...new Set(locations.map((l) => l.region).filter(Boolean))];
  const states = [...new Set(locations.map((l) => l.state).filter(Boolean))];
  if (!structView.group) structView.group = regions.length ? 'region' : states.length > 1 ? 'state' : 'none';
  const big = locations.length > 6;
  const icon = (k) => svg(k === 'site' ? 'place' : k === 'club' ? 'flag' : 'brief', 17, 2.1);
  const row = (u, depth = 0) => {
    const sub = u.kind === 'site' ? [u.address?.suburb && `${u.address.suburb}${u.state ? ' ' + u.state : ''}`, u.region].filter(Boolean).join(' · ') : KIND[u.kind];
    return `<li><button type="button" class="sl-row k-${u.kind}" style="--d:${depth}" data-open="${esc(u.id)}">
      <span class="sl-ic">${icon(u.kind)}</span><span class="grow sl-main"><b>${esc(u.name)}</b>${u.code ? `<span class="sx-code">${esc(u.code)}</span>` : ''}<span class="sl-sub">${esc(sub || (u.kind === 'site' ? 'Location' : ''))}</span></span>
      <span class="sl-go">${svg('chev', 16, 2.4)}</span></button></li>${kidsOf(u.id).map((c) => row(c, depth + 1)).join('')}`;
  };
  const list = () => {
    const q = structView.q.trim().toLowerCase();
    const hit = (u) => [u.name, u.code, u.region, u.address?.suburb, u.state].filter(Boolean).join(' ').toLowerCase().includes(q);
    const shown = locations.filter((l) => !q || hit(l) || inside(l.id).some(hit));
    const key = (l) => structView.group === 'region' ? (l.region || 'No region') : structView.group === 'state' ? (l.state || 'No state') : '';
    const groups = new Map();
    for (const l of shown) { const k = key(l); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
    const keys = [...groups.keys()].sort((a, b) => (a.startsWith('No ') - b.startsWith('No ')) || a.localeCompare(b));
    const looseShown = loose.filter((u) => !q || hit(u));
    const html = keys.map((k) => { const ul = `<ul class="sl-list">${groups.get(k).map((l) => row(l)).join('')}</ul>`;
      return k ? `<details class="sl-group" data-group="${esc(k)}" ${(structView.open[k] ?? true) || q ? 'open' : ''}><summary>${esc(k)} <span class="sd-gn">${groups.get(k).length}</span>
        <svg class="sd-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary>${ul}</details>` : ul; }).join('')
      + (looseShown.length ? `<div class="sl-needs">${svg('bang', 16, 2.4)}<div><b>Needs a location</b><div class="small">Every business and club must be at a location. Tap each one, then Edit, to choose its location.</div></div></div><ul class="sl-list">${looseShown.map((u) => row(u)).join('')}</ul>` : '');
    return html || (q ? `<p class="sd-none">Nothing matches “${esc(structView.q)}”.</p>`
      : `<div class="sd-pick sd-first">${svg('place', 36, 1.8)}<h2>Add your first location</h2><p>Add each place you operate, then the businesses and clubs that run there. If everything happens in one place, you can skip this.</p>${isOrgAdmin() ? `<button class="btn" data-addloc>${svg('plus', 16, 2.6)} Add a location</button>` : ''}</div>`);
  };
  const main = document.querySelector('main');
  main.innerHTML = `
    <div class="page-head struct-head"><div><h1>Structure</h1><div class="muted small">${tree.orgLevel ? 'Where you operate, and the businesses and clubs at each location.' : `You look after ${esc(currentOrg().scopeName)}`}</div></div>
      <div class="sh-acts"><button class="btn ghost sh-ic" id="sguide" aria-label="What do these mean?" title="What do these mean?">${svg('i', 17, 2.4)}<span>What do these mean?</span></button><button class="btn ghost sh-ic" id="chartpdf2" aria-label="Download the structure chart" title="Structure chart (PDF)">${svg('down', 17, 2.6)}<span>Chart</span></button>${isOrgAdmin() ? `<button class="btn sh-add" data-addloc>${svg('plus', 16, 2.6)} Location</button>` : ''}</div></div>
    ${tree.orgLevel ? `<button type="button" class="glass sl-org" data-open="__org">
      <span class="sl-ic k-org">${svg('tree', 18, 2.1)}</span><span class="grow sl-main"><b>${esc(currentOrg().name)}</b>${tree.orgCode ? `<span class="sx-code">${esc(tree.orgCode)}</span>` : ''}
        <span class="sl-sub">Organisation · ${locations.length} ${locations.length === 1 ? 'location' : 'locations'} · ${nBiz} ${nBiz === 1 ? 'business' : 'businesses'} · ${nClub} ${nClub === 1 ? 'club' : 'clubs'}</span></span>
      <span class="sl-go">${svg('chev', 16, 2.4)}</span></button>` : ''}
    <section class="glass sl-card">
      ${big || loose.length + locations.length > 8 ? `<div class="sl-tools"><label class="sd-search">${svg('search', 16, 2.4)}<input type="search" id="sxq" placeholder="Search names, codes, suburbs" value="${esc(structView.q)}" autocomplete="off"></label>
        ${locations.length > 1 ? `<div class="sd-groupby"><span>Group</span>${[['region', 'Region'], ['state', 'State'], ['none', 'None']].map(([v, lab]) => `<button type="button" class="${structView.group === v ? 'on' : ''}" data-group-by="${v}">${lab}</button>`).join('')}</div>` : ''}</div>` : ''}
      <div id="sllist">${list()}</div>
    </section>
    ${archived.length ? `<details class="glass panel" style="margin-top:14px"><summary class="title" style="cursor:pointer">Archived (${archived.length})</summary>
      <ul class="olist">${archived.map((u) => `<li class="orow" style="cursor:default"><span class="kind ${u.kind}">${KIND[u.kind].toUpperCase()}</span><div class="grow">${esc(u.path)}</div>${manage ? `<button class="link" data-restore="${esc(u.id)}">Restore</button>` : ''}</li>`).join('')}</ul></details>` : ''}`;
  const refresh = () => { document.getElementById('sllist').innerHTML = list(); bindList(); };
  document.getElementById('sxq')?.addEventListener('input', (e) => { structView.q = e.target.value; refresh(); });
  main.querySelectorAll('[data-group-by]').forEach((b) => b.onclick = () => { structView.group = b.dataset.groupBy; structView.open = {}; main.querySelectorAll('[data-group-by]').forEach((x) => x.classList.toggle('on', x === b)); refresh(); });
  document.getElementById('sguide').onclick = structureGuide;
  bindList();
  function bindList() {
    main.querySelectorAll('details.sl-group').forEach((d) => d.ontoggle = () => { structView.open[d.dataset.group] = d.open; });
    main.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => (b.dataset.open === '__org' ? (location.hash = '#/organisation') : unitDetail(b.dataset.open)));
    main.querySelectorAll('[data-addloc]').forEach((b) => b.onclick = () => unitForm('site', null, tree, reload));
  }
  const reload = (msg) => { fresh(); flash(msg); render(); };
  document.getElementById('chartpdf2')?.addEventListener('click', (e) => downloadChart(e.currentTarget));
  // One location, business or club: what it is, where, who looks after it, and what you can do
  function unitDetail(id) {
    const u = tree.units.find((x) => x.id === id), parent = u.parentId ? tree.units.find((x) => x.id === u.parentId) : null;
    const loc = u.kind === 'site' ? u : parent?.kind === 'site' ? parent : parent ? tree.units.find((x) => x.id === parent.parentId) : null;
    const kids = kidsOf(u.id);
    const fact = (k, v) => `<div class="ud-fact"><div class="og-k">${k}</div><div>${v}</div></div>`;
    const dr = modal(`<div class="meta">${KIND[u.kind]}</div><h2>${esc(u.name)}${u.code ? ` <span class="sx-code">${esc(u.code)}</span>` : ''}</h2>
      <div class="ud-facts">
        ${u.kind === 'site' ? fact('Address', u.address ? esc(fmtAddress(u.address)) : '<span class="muted">Not added yet</span>') + (u.region ? fact('Region', esc(u.region)) : '')
          : fact('Location', loc ? `${esc(loc.name)}${loc.address ? `<div class="small muted">${esc(fmtAddress(loc.address))}</div>` : ''}` : '<span class="bad-text">Not at a location yet: edit it to choose one</span>') + (parent?.kind === 'sport' ? fact('Part of', esc(parent.name)) : '')}
        ${fact('People with roles here', `${u.people || 0}`)}
        ${kids.length ? fact(u.kind === 'site' ? 'Businesses and clubs here' : 'Clubs inside it', kids.map((k) => esc(k.name)).join(', ')) : ''}
      </div>
      <div class="og-k" style="margin:16px 0 6px">${u.kind === 'site' ? 'Location admins' : `${KIND[u.kind]} admins`}</div>
      <div class="og-team">${teamList(u.team, manage)}</div>
      <p class="small muted" style="margin:6px 0 0">${u.kind === 'site' ? 'They see everyone working at this location.' : `They see only the people in this ${KIND[u.kind].toLowerCase()}.`}</p>
      <ul class="olist pick-list" style="margin-top:14px">
        ${manage ? `<li><button type="button" class="orow" data-o="admin"><div class="grow"><div class="title">Add an admin</div></div><span class="org-status-go">›</span></button></li>` : ''}
        ${manage && u.kind === 'site' ? `<li><button type="button" class="orow" data-o="biz"><div class="grow"><div class="title">Add a business here</div></div><span class="org-status-go">›</span></button></li>
          <li><button type="button" class="orow" data-o="club"><div class="grow"><div class="title">Add a club here</div></div><span class="org-status-go">›</span></button></li>` : ''}
        ${manage && u.kind === 'sport' ? `<li><button type="button" class="orow" data-o="club"><div class="grow"><div class="title">Add a club inside it</div></div><span class="org-status-go">›</span></button></li>` : ''}
        ${canEdit(u) ? `<li><button type="button" class="orow" data-o="edit"><div class="grow"><div class="title">${u.kind === 'site' ? 'Edit name, code, region and address' : 'Edit name, code and location'}</div></div><span class="org-status-go">›</span></button></li>` : ''}
        <li><button type="button" class="orow" data-o="history"><div class="grow"><div class="title">Change history</div></div><span class="org-status-go">›</span></button></li>
        ${u.id !== tree.myUnitId && canEdit(u) ? `<li><button type="button" class="orow" data-o="archive"><div class="grow"><div class="title bad-text">Archive</div><div class="meta">Hide it from new roles. You can restore it later.</div></div><span class="org-status-go">›</span></button></li>` : ''}
      </ul>`);
    dr.querySelector('[data-o=admin]')?.addEventListener('click', () => teamForm(u.id, tree, reload));
    dr.querySelector('[data-o=biz]')?.addEventListener('click', () => unitForm('sport', u.id, tree, reload));
    dr.querySelector('[data-o=club]')?.addEventListener('click', () => unitForm('club', u.id, tree, reload));
    dr.querySelector('[data-o=edit]')?.addEventListener('click', () => unitForm(u.kind, u.parentId, tree, reload, u));
    dr.querySelector('[data-o=history]').onclick = () => unitHistory(u);
    dr.querySelectorAll('[data-rmteam]').forEach((b) => b.onclick = () => removeAdmin(b.dataset.rmteam, b.dataset.name, reload));
    dr.querySelector('[data-o=archive]')?.addEventListener('click', async () => {
      closeDrawer(true);
      if (!(await confirmBox(`Archive ${u.name}?`, 'It won’t be offered as a place for new roles. You can restore it later. Anything inside it must be archived first, and no one can hold a role there.', 'Archive', true))) return;
      try { await api(`/org/${encodeURIComponent(orgId)}/units/${encodeURIComponent(u.id)}/archive`, { method: 'POST', body: '{}' }); reload('Archived'); } catch (err) { flash(err.message, 'bad'); }
    });
  }
  for (const b of main.querySelectorAll('[data-rename]')) b.onclick = () => { const u = tree.units.find((x) => x.id === b.dataset.rename); unitForm(u.kind, u.parentId, tree, reload, u); };
  for (const id of ['orgaddr', 'orgaddr2']) document.getElementById(id)?.addEventListener('click', () => orgAddressForm(tree.orgAddress, reload));
  for (const b of main.querySelectorAll('[data-archive]')) b.onclick = async () => {
    if (!(await confirmBox(`Archive ${b.dataset.name}?`, 'It won’t be offered as a place for new roles. You can restore it later. Anything inside it must be archived first, and no one can hold a role there.', 'Archive', true))) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/units/${encodeURIComponent(b.dataset.archive)}/archive`, { method: 'POST', body: '{}' }); reload('Archived'); } catch (err) { flash(err.message, 'bad'); }
  };
  for (const b of main.querySelectorAll('[data-restore]')) b.onclick = async () => {
    try { await api(`/org/${encodeURIComponent(orgId)}/units/${encodeURIComponent(b.dataset.restore)}/restore`, { method: 'POST', body: '{}' }); reload('Restored'); } catch (err) { flash(err.message, 'bad'); }
  };
}
async function removeAdmin(personId, name, reload) {
  if (!(await confirmBox(`Remove ${name}?`, 'They’ll no longer be able to use the organisation portal. Their own passport isn’t affected.', 'Remove', true))) return;
  try { await api(`/org/${encodeURIComponent(orgId)}/team/${encodeURIComponent(personId)}`, { method: 'DELETE' }); reload('Removed'); } catch (err) { flash(err.message, 'bad'); }
}
function orgCodeForm(tree, reload) {
  const d = modal(`<h2>${esc(currentOrg().name)} code</h2><p class="muted small">Your own ID for the organisation, e.g. an account or member number.</p>
    <form id="ocf"><label class="field">Code<input name="code" maxlength="30" value="${esc(tree.orgCode || '')}" placeholder="e.g. LLG" autocapitalize="characters"></label><button class="btn block" style="margin-top:12px">Save</button><div id="ocout"></div></form>`);
  const f = d.querySelector('#ocf'); f.code.focus();
  f.onsubmit = async (e) => { e.preventDefault(); try { await api(`/org/${encodeURIComponent(orgId)}/code`, { method: 'POST', body: JSON.stringify({ code: f.code.value }) }); closeDrawer(); reload('Code saved'); } catch (err) { d.querySelector('#ocout').innerHTML = `<div class="error">${esc(err.message)}</div>`; } };
}
function aboutLine(x) {
  if (!x || !x.industry) return '<span class="muted">Not added yet</span>';
  return [x.industry, x.teamSize ? `${x.teamSize} staff and volunteers` : '', [x.contactEmail, x.contactPhone].filter(Boolean).join(' · ')].filter(Boolean).map(esc).join('<br>');
}
function orgAboutForm(tree, reload) {
  const x = tree.orgDetails || {}, L = tree.detailLists;
  const sel = (name, list, v, ph) => `<select name="${name}" required><option value="">${ph}</option>${list.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const d = modal(`<h2>About ${esc(currentOrg().name)}</h2><p class="muted small">SportsVIA uses the contact details for your account, trial and billing messages.</p>
    <form id="oaf"><label class="field">Industry${sel('industry', L.industries, x.industry, 'Choose the closest match')}</label>
      <label class="field">Staff and volunteers${sel('size', L.teamSizes, x.teamSize, 'Roughly how many?')}</label>
      <label class="field">Contact email<input name="email" type="email" required maxlength="160" value="${esc(x.contactEmail || '')}"></label>
      <label class="field">Contact number<input name="phone" type="tel" inputmode="tel" required value="${esc(x.contactPhone || '')}" placeholder="e.g. 0412 345 678"></label>
      <button class="btn block" style="margin-top:12px">Save</button><div class="out"></div></form>`);
  const f = d.querySelector('#oaf');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api(`/org/${encodeURIComponent(orgId)}/details`, { method: 'POST', body: JSON.stringify({ industry: f.industry.value, teamSize: f.size.value, contactEmail: f.email.value, contactPhone: f.phone.value }) }); closeDrawer(); reload('Saved'); }
    catch (err) { d.querySelector('.out').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
// Setup → Organisation: the organisation itself (admins who see everyone, address, code, sign-in security)
function drawOrganisation(tree) {
  const main = document.querySelector('main'), o = currentOrg(), admin = isOrgAdmin();
  const reload = (msg) => { fresh(); flash(msg); render(); };
  const active = tree.units.filter((u) => !u.archived);
  const n = (k) => active.filter((u) => u.kind === k).length;
  if (!tree.orgLevel) { main.innerHTML = `<div class="page-head"><h1>Organisation</h1></div><div class="glass soon-card"><p class="muted" style="margin:0">Only organisation admins can manage the organisation. You look after ${esc(o.scopeName || '')}.</p></div>`; return; }
  main.innerHTML = `
    <div class="page-head"><h1>Organisation</h1><span class="muted small">Who manages the organisation, where it’s based, and how people sign in to this portal.</span></div>
    <section class="glass og-hero">
      ${o.logoUrl ? `<img src="${esc(o.logoUrl)}" alt="" class="og-logo">` : `<span class="og-logo org-mono">${esc(initialsOf(o.name))}</span>`}
      <div class="og-name"><h2>${esc(o.name)}${tree.orgCode ? ` <span class="sx-code">${esc(tree.orgCode)}</span>` : ''}</h2><div class="meta">${tree.orgAddress ? esc(fmtAddress(tree.orgAddress)) : 'No address yet'}</div></div>
      <div class="og-stats">
        <a class="og-stat" href="#/structure"><b>${n('site')}</b><span>${n('site') === 1 ? 'Location' : 'Locations'}</span></a>
        <a class="og-stat" href="#/structure"><b>${n('sport')}</b><span>${n('sport') === 1 ? 'Business' : 'Businesses'}</span></a>
        <a class="og-stat" href="#/structure"><b>${n('club')}</b><span>${n('club') === 1 ? 'Club' : 'Clubs'}</span></a>
      </div>
    </section>
    <div class="og-cols">
      <section class="glass panel">
        <div class="og-h"><h2>Organisation admins</h2>${admin ? `<button class="btn sm" id="ogadd">${svg('plus', 14, 2.6)} Add</button>` : ''}</div>
        <p class="small muted" style="margin:0 0 10px">They see and manage everyone, at every location. To give someone just one location, business or club, add them there on the Structure page.</p>
        <div class="og-team">${teamList(tree.whole?.team || [], admin)}</div>
      </section>
      <section class="glass panel">
        <div class="og-h"><h2>Details</h2></div>
        <div class="og-row"><div class="grow"><div class="og-k">Address</div><div>${tree.orgAddress ? esc(fmtAddress(tree.orgAddress)) : '<span class="muted">Not added yet</span>'}</div>
          <div class="small muted">Its state is used for anything not at a location with its own address.</div></div>${admin ? `<button class="btn ghost sm" id="ogaddr">${tree.orgAddress ? 'Edit' : 'Add'}</button>` : ''}</div>
        <div class="og-row"><div class="grow"><div class="og-k">About</div><div>${aboutLine(tree.orgDetails)}</div>
          <div class="small muted">Industry, size and who SportsVIA contacts about your account.</div></div>${admin ? `<button class="btn ghost sm" id="ogabout">${tree.orgDetails?.industry ? 'Edit' : 'Add'}</button>` : ''}</div>
        <div class="og-row"><div class="grow"><div class="og-k">Code</div><div>${tree.orgCode ? `<span class="sx-code">${esc(tree.orgCode)}</span>` : '<span class="muted">None</span>'}</div>
          <div class="small muted">Your own ID for the organisation, e.g. an account or member number.</div></div>${admin ? `<button class="btn ghost sm" id="ogcode">${tree.orgCode ? 'Edit' : 'Add'}</button>` : ''}</div>
      </section>
    </div>
    ${admin ? `<section class="glass panel" id="secpanel"><h2>${svg('lock', 18, 2.2)} Two-step sign-in</h2><div class="small muted">Loading…</div></section>` : ''}`;
  document.getElementById('ogadd')?.addEventListener('click', () => teamForm(null, tree, reload));
  document.getElementById('ogaddr')?.addEventListener('click', () => orgAddressForm(tree.orgAddress, reload));
  document.getElementById('ogcode')?.addEventListener('click', () => orgCodeForm(tree, reload));
  document.getElementById('ogabout')?.addEventListener('click', () => orgAboutForm(tree, reload));
  for (const b of main.querySelectorAll('[data-rmteam]')) b.onclick = () => removeAdmin(b.dataset.rmteam, b.dataset.name, reload);
  drawSecurity();
}
// ---- addresses (the state decides which state's checks apply)
const AU_STATES = [['QLD', 'Queensland'], ['NSW', 'New South Wales'], ['VIC', 'Victoria'], ['SA', 'South Australia'], ['WA', 'Western Australia'], ['TAS', 'Tasmania'], ['ACT', 'Australian Capital Territory'], ['NT', 'Northern Territory'], ['CX', 'Christmas Island (uses WA’s check)'], ['CC', 'Cocos (Keeling) Islands (uses WA’s check)'], ['JBT', 'Jervis Bay Territory (uses the ACT’s check)'], ['NF', 'Norfolk Island (no check scheme)']];
function stateFromPostcode(pc) {
  const n = Number(pc); if (!/^\d{4}$/.test(pc)) return null;
  if (n === 6798) return 'CX';
  if (n === 6799) return 'CC';
  if (n === 2899) return 'NF';
  if ((n >= 200 && n <= 299) || (n >= 2600 && n <= 2618) || (n >= 2900 && n <= 2920)) return 'ACT';
  if (n >= 800 && n <= 999) return 'NT';
  if (n >= 1000 && n <= 2999) return 'NSW';
  if ((n >= 3000 && n <= 3999) || (n >= 8000 && n <= 8999)) return 'VIC';
  if ((n >= 4000 && n <= 4999) || (n >= 9000 && n <= 9999)) return 'QLD';
  if (n >= 5000 && n <= 5999) return 'SA';
  if (n >= 6000 && n <= 6999) return 'WA';
  if (n >= 7000 && n <= 7999) return 'TAS';
  return null;
}
function addressFields(a = {}, { optional = false } = {}) {
  return `<div class="addr">
    <label class="field">Street address${optional ? ' <span class="hint">optional</span>' : ''}<input name="street" maxlength="120" autocomplete="street-address" value="${esc(a?.street || '')}" placeholder="e.g. 12 Beach Road"></label>
    <div class="addr3">
      <label class="field">Suburb<input name="suburb" maxlength="60" value="${esc(a?.suburb || '')}"></label>
      <label class="field">Postcode<input name="postcode" inputmode="numeric" maxlength="4" value="${esc(a?.postcode || '')}"></label>
      <label class="field">State<select name="state">${optional ? '<option value="">—</option>' : '<option value="">Choose</option>'}${AU_STATES.map(([c, n]) => `<option value="${c}" ${a?.state === c ? 'selected' : ''} title="${esc(n)}">${c}</option>`).join('')}</select></label>
    </div></div>`;
}
function bindAddress(f) {
  f.postcode.addEventListener('input', () => { const s = stateFromPostcode(f.postcode.value.trim()); if (s && !f.state.value) f.state.value = s; });
}
const readAddress = (f) => ({ street: f.street.value, suburb: f.suburb.value, state: f.state.value || null, postcode: f.postcode.value });
const fmtAddress = (a) => a ? [a.street, [a.suburb, a.state, a.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
function orgAddressForm(current, reload) {
  const d = modal(`<h2>${esc(currentOrg().name)} address</h2>
    <p class="muted small">Your main address. Its state applies to roles at any location, business or club that doesn’t have its own address, so SportsVIA asks for the right state’s Working with Children Check and other state-based qualifications.</p>
    <form id="oaf">${addressFields(current)}<button class="btn block" style="margin-top:14px">Save address</button><div id="oaout"></div></form>`);
  const f = d.querySelector('#oaf'); bindAddress(f); f.street.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api(`/org/${encodeURIComponent(orgId)}/address`, { method: 'POST', body: JSON.stringify({ address: readAddress(f) }) }); closeDrawer(); reload('Address saved'); }
    catch (err) { d.querySelector('#oaout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
function unitForm(kind, parentId, tree, reload, existing = null) {
  if (kind !== 'site') return partForm(kind, parentId, tree, reload, existing);
  const d = modal(`<div class="meta">Location</div><h2>${existing ? `Edit ${esc(existing.name)}` : 'New location'}</h2>
    <p class="muted small">${esc(KIND_HELP.site)}. <button type="button" class="link small" data-guide>What’s the difference?</button></p>
    <form id="uf"><label class="field">Name<input name="name" required maxlength="80" value="${esc(existing?.name || '')}" placeholder="e.g. Riverbend Aquatic Centre"></label>
      <div class="uf-two"><label class="field">Code (optional)<input name="code" maxlength="30" value="${esc(existing?.code || '')}" placeholder="e.g. RB01" autocapitalize="characters"></label>
        <label class="field">Region (optional)<input name="region" maxlength="60" list="regionlist" value="${esc(existing?.region || '')}" placeholder="e.g. Northern"></label></div>
      <datalist id="regionlist">${[...new Set(tree.units.map((x) => x.region).filter(Boolean))].sort().map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
      <p class="small muted" style="margin:-2px 0 10px">Code: your own ID for it, e.g. from your booking system. Region: group your locations by area.</p>
      <h3 style="margin:12px 0 4px">Address</h3>
      <p class="small muted" style="margin:0 0 6px">Every business and club at this location uses it. The state decides which state’s checks roles here need.${tree.orgState ? ` Leave it blank to use ${esc(tree.orgState)} from your organisation’s address.` : ''}</p>
      ${addressFields(existing?.address, { optional: true })}
      <button class="btn block" style="margin-top:14px">${existing ? 'Save' : 'Add location'}</button><div id="ufout"></div></form>`);
  const f = d.querySelector('#uf'); bindAddress(f); f.name.focus();
  d.querySelector('[data-guide]')?.addEventListener('click', () => { closeDrawer(true); structureGuide(); });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, code: f.code.value, region: f.region.value, address: readAddress(f) };
    try {
      if (existing) { if (!(await saveUnit(existing, body))) return; }
      else await api(`/org/${encodeURIComponent(orgId)}/units`, { method: 'POST', body: JSON.stringify({ kind: 'site', ...body }) });
      closeDrawer(); reload(existing ? 'Saved' : 'Location added');
    } catch (err) { d.querySelector('#ufout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
// Save a change to an existing part. If it moves something or changes its state, show what that affects and ask first.
async function saveUnit(u, body) {
  const url = `/org/${encodeURIComponent(orgId)}/units/${encodeURIComponent(u.id)}`;
  try { await api(url, { method: 'PUT', body: JSON.stringify(body) }); return true; }
  catch (err) {
    const im = err.data?.impact;
    if (!err.data?.needsConfirm || !im) throw err;
    const lines = [
      im.moveTo ? `<li>Moves from <b>${esc(im.from)}</b> to <b>${esc(im.moveTo)}</b>${im.inside ? `, with the ${im.inside} part${im.inside === 1 ? '' : 's'} inside it` : ''}.</li>` : '',
      im.fromState !== im.toState ? `<li>Its state changes from <b>${esc(im.fromState || 'none')}</b> to <b>${esc(im.toState || 'none')}</b>. Roles here will need ${esc(im.toState || 'no state')}’s checks (e.g. the Working with Children Check), so some people may become non-compliant.</li>` : '',
      im.people ? `<li><b>${im.people} ${im.people === 1 ? 'person has a role' : 'people have roles'}</b> here. ${im.moveTo ? 'Their roles move with it, and who their admins are may change.' : 'Their roles stay where they are.'}</li>` : '',
      im.equipment ? `<li><b>${im.equipment} piece${im.equipment === 1 ? '' : 's'} of equipment</b> ${im.equipment === 1 ? 'is' : 'are'} here and move${im.equipment === 1 ? 's' : ''} with it.</li>` : '',
    ].filter(Boolean).join('');
    return confirmChange(u, url, body, lines);
  }
}
// Big changes: show what they affect, then type CONFIRM to make the change
function confirmChange(u, url, body, lines) {
  return new Promise((resolve) => {
    const w = document.createElement('div');
    w.className = 'drawer-back center-box';
    w.innerHTML = `<div class="glass confirm vc-box"><h2>Change ${esc(u.name)}?</h2><div class="muted confirm-body"><ul class="impact-list">${lines}</ul></div>
      <div class="vc-code"><label class="vc-h" for="vcin">Type <b class="vc-word">CONFIRM</b> to make this change</label>
        <input class="vc-in" id="vcin" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CONFIRM"><div id="vcout"></div></div>
      <p class="small muted" style="margin:6px 0 0">The change is recorded in its history.</p>
      <div class="row-btns"><button class="btn ghost" data-r="0">Cancel</button><button class="btn danger" data-r="1" disabled>Make the change</button></div></div>`;
    document.body.appendChild(w);
    const inp = w.querySelector('.vc-in'), btn = w.querySelector('[data-r="1"]'), out = w.querySelector('#vcout');
    const typed = () => inp.value.trim() === 'CONFIRM';
    inp.addEventListener('input', () => { btn.disabled = !typed(); });
    setTimeout(() => inp.focus(), 50);
    const done = (v) => { w.remove(); resolve(v); };
    w.querySelector('[data-r="0"]').onclick = () => done(false);
    const go = async () => {
      if (!typed()) return;
      btn.disabled = true; out.innerHTML = '';
      try { await api(url, { method: 'PUT', body: JSON.stringify({ ...body, confirm: 'CONFIRM' }) }); done(true); }
      catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; btn.disabled = false; }
    };
    btn.onclick = go;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}
// The history of changes to a location, business or club
async function unitHistory(u) {
  const d = modal(`<div class="meta">${KIND[u.kind]}</div><h2>${esc(u.name)}: change history</h2><div id="uhist"><div class="spinner"></div></div>`);
  try {
    const h = await (await api(`/org/${encodeURIComponent(orgId)}/units/${encodeURIComponent(u.id)}/history`)).json();
    const word = { unit_created: 'Added', unit_updated: 'Edited', unit_moved: 'Moved', unit_archived: 'Archived', unit_restored: 'Restored' };
    const what = (x) => [x.detail.from && x.detail.name && x.detail.from !== x.detail.name ? `renamed from “${esc(x.detail.from)}” to “${esc(x.detail.name)}”` : '',
      x.detail.to ? `to ${esc(x.detail.to)}` : '', x.detail.state ? `state ${esc(x.detail.state)}` : '', x.detail.code ? `code ${esc(x.detail.code)}` : ''].filter(Boolean).join(' · ');
    d.querySelector('#uhist').innerHTML = `<p class="small muted">Now: ${h.impact.people} ${h.impact.people === 1 ? 'person' : 'people'} with roles · ${h.impact.equipment} equipment${h.impact.inside ? ` · ${h.impact.inside} inside it` : ''}</p>
      ${h.history.length ? `<ul class="hist-list">${h.history.map((x) => `<li><b>${esc(word[x.action] || x.action.replace(/^unit_/, ''))}</b>${what(x) ? ` ${what(x)}` : ''}<div class="meta">${esc(x.by)} · ${esc(ago(x.at.replace(' ', 'T') + 'Z'))}</div></li>`).join('')}</ul>` : '<p class="muted">No changes recorded yet.</p>'}`;
  } catch (err) { d.querySelector('#uhist').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
}
// A business or club: no address of its own; you choose the location it runs at (a club can also be part of a business there)
function partForm(kind, parentId, tree, reload, existing = null) {
  const active = tree.units.filter((u) => !u.archived && (!existing || u.id !== existing.id));
  const locations = active.filter((u) => u.kind === 'site').sort((a, b) => a.name.localeCompare(b.name));
  const byId = (id) => tree.units.find((u) => u.id === id);
  const start = existing ? existing.parentId : parentId;
  const startParent = start ? byId(start) : null;
  let locId = startParent ? (startParent.kind === 'site' ? startParent.id : startParent.parentId) : (locations.length === 1 ? locations[0].id : '');
  let bizId = startParent?.kind === 'sport' ? startParent.id : '';
  const word = KIND[kind].toLowerCase();
  const d = modal(`<div class="meta">${KIND[kind]}</div><h2>${existing ? `Edit ${esc(existing.name)}` : `New ${word}`}</h2>
    <p class="muted small">${esc(KIND_HELP[kind])}. <button type="button" class="link small" data-guide>What’s the difference?</button></p>
    <form id="uf"><label class="field">Name<input name="name" required maxlength="80" value="${esc(existing?.name || '')}" placeholder="${kind === 'club' ? 'e.g. Riverbend Swim Club' : 'e.g. Learn to Swim'}"></label>
      <label class="field">Location<select name="loc">
        ${locId ? '' : '<option value="" selected disabled>Choose a location</option>'}
        ${locations.map((l) => `<option value="${esc(l.id)}" ${l.id === locId ? 'selected' : ''}>${esc(l.name)}${l.address?.suburb ? ` · ${esc(l.address.suburb)}` : ''}</option>`).join('')}
      </select><small class="muted" id="ufwhere"></small></label>
      ${kind === 'club' ? `<label class="field" id="ufbizw">Part of a business (optional)<select name="biz"></select><small class="muted">E.g. a squad’s club that sits inside the Squad business.</small></label>` : ''}
      <label class="field">Code (optional)<input name="code" maxlength="30" value="${esc(existing?.code || '')}" placeholder="${kind === 'club' ? 'e.g. RB-SC' : 'e.g. RB-LTS'}" autocapitalize="characters"><small class="muted">Your own ID for it, e.g. from your finance or booking system.</small></label>
      ${!locations.length ? `<p class="small" style="margin:0 0 8px">No locations yet. <button type="button" class="link small" id="ufnewloc">Add a location first</button>, then put ${word}s there.</p>` : ''}
      <button class="btn block" style="margin-top:14px">${existing ? 'Save' : `Add ${word}`}</button><div id="ufout"></div></form>`);
  const f = d.querySelector('#uf'); f.name.focus();
  d.querySelector('[data-guide]')?.addEventListener('click', () => { closeDrawer(true); structureGuide(); });
  d.querySelector('#ufnewloc')?.addEventListener('click', () => { closeDrawer(true); unitForm('site', null, tree, reload); });
  const paint = () => {
    locId = f.loc.value;
    const l = locId ? byId(locId) : null;
    d.querySelector('#ufwhere').textContent = l ? `Uses ${l.name}’s address${l.address ? `: ${fmtAddress(l.address)}` : ''}${l.state ? '' : '. That location has no address yet.'}` : `Every ${word} is at a location.`;
    if (f.biz) {
      const biz = active.filter((u) => u.kind === 'sport' && (u.parentId || '') === (locId || ''));
      if (!biz.some((b) => b.id === bizId)) bizId = '';
      f.biz.innerHTML = `<option value="">No, it sits at the location</option>${biz.map((b) => `<option value="${esc(b.id)}" ${b.id === bizId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}`;
      d.querySelector('#ufbizw').hidden = !biz.length;
    }
  };
  f.loc.onchange = paint; if (f.biz) f.biz.onchange = () => { bizId = f.biz.value; };
  paint();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const parent = (f.biz && f.biz.value) || f.loc.value || null;
    if (!parent) { d.querySelector('#ufout').innerHTML = `<div class="error">Choose the location this ${word} is at.</div>`; return; }
    const body = { name: f.name.value, code: f.code.value, parentId: parent };
    try {
      if (existing) { if (!(await saveUnit(existing, { ...body, address: {} }))) return; }
      else await api(`/org/${encodeURIComponent(orgId)}/units`, { method: 'POST', body: JSON.stringify({ kind, ...body }) });
      closeDrawer(); reload(existing ? 'Saved' : `${KIND[kind]} added`);
    } catch (err) { d.querySelector('#ufout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
async function teamForm(unitId, tree, reload) {
  const u = unitId ? tree.units.find((x) => x.id === unitId) : null;
  // Admins and approvers are chosen from your members; anyone else is invited first
  const members = ((await load('members').catch(() => [])) || []).filter((m) => m.status === 'active');
  const already = new Set([...(tree.whole?.team || []), ...tree.units.flatMap((x) => x.team)].map((t) => (t.email || '').toLowerCase()));
  let pick = null;
  const d = modal(`<div class="meta">${u ? esc(KIND[u.kind]) : 'Whole organisation'}</div><h2>Add an admin to ${esc(u ? u.name : currentOrg().name)}</h2>
    <form id="tmf">
      <label class="field">Find a member<input type="search" id="tmq" autocomplete="off" placeholder="Search name or email"></label>
      <ul class="olist tm-results" id="tmres"></ul>
      <div class="tm-none" id="tmnone"><div class="grow"><b>Not one of your members yet?</b><div class="small muted">Invite them first. Once they’ve accepted, add them here.</div></div><button type="button" class="btn ghost sm" id="tminv">Invite someone</button></div>
      <div id="tmpicked" hidden>
        <label class="field">What they can do<select name="role">
          <option value="admin">Admin: invite people, give roles, approve, record training and run reports</option>
          <option value="approver">Approver: approve qualifications and run reports</option>
        </select></label>
        <p class="small muted">${u ? `They’ll only see people with roles in ${esc(u.path)}${CHILD_KINDS[u.kind].length ? ' and anything inside it' : ''}.` : 'They’ll see everyone in the organisation.'}</p>
        <button class="btn block" style="margin-top:12px">Add</button>
      </div><div id="tmout"></div>
    </form>`);
  const q = d.querySelector('#tmq'), res = d.querySelector('#tmres'), none = d.querySelector('#tmnone'), picked = d.querySelector('#tmpicked');
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const list = members.filter((m) => !t || (m.name || '').toLowerCase().includes(t) || m.email.toLowerCase().includes(t)).slice(0, 8);
    res.innerHTML = list.map((m) => { const isAdmin = already.has(m.email.toLowerCase());
      return `<li><button type="button" class="orow tm-pick ${pick === m.membershipId ? 'on' : ''}" data-m="${esc(m.membershipId)}" ${isAdmin ? 'disabled' : ''}><span class="tm-av">${esc(((m.name || m.email)[0] || '?').toUpperCase())}</span>
        <div class="grow"><div class="title">${esc(m.name || m.email)}</div><div class="meta">${isAdmin ? 'Already an admin or approver' : esc([m.email, ...(m.roles || []).filter((r) => !r.ended).map((r) => r.positionName)].join(' · '))}</div></div>${pick === m.membershipId ? svg('check', 18, 3) : ''}</button></li>`; }).join('');
    none.querySelector('b').textContent = t && !list.length ? 'No member matches that' : 'Not one of your members yet?';
    for (const b of res.querySelectorAll('[data-m]')) b.onclick = () => { pick = b.dataset.m; picked.hidden = false; draw(); };
  };
  q.oninput = () => { pick = null; picked.hidden = true; draw(); };
  draw(); q.focus();
  d.querySelector('#tminv').onclick = () => { closeDrawer(true); inviteForm(); };
  d.querySelector('#tmf').onsubmit = async (e) => {
    e.preventDefault();
    if (!pick) return;
    try { await api(`/org/${encodeURIComponent(orgId)}/team`, { method: 'POST', body: JSON.stringify({ membershipId: pick, role: e.target.role.value, unitId }) }); closeDrawer(); reload('Added. They’ll see it next time they open the portal.'); }
    catch (err) { d.querySelector('#tmout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

// ------------------------------------------------------------ role templates
async function templatePicker() {
  let templates;
  try { templates = await (await api(`/org/${encodeURIComponent(orgId)}/role-templates`)).json(); } catch (e) { return flash(e.message, 'bad'); }
  const d = modal(`<h2>Start from a template</h2>
    <p class="muted small">Templates are a starting point. Pick the roles you want, then change their qualifications on the Roles page any time.</p>
    <div id="tpls">${templates.map((t) => `<section class="tpl" data-tpl="${esc(t.id)}">
      <div class="title" style="font-size:16px">${esc(t.name)}</div><div class="meta">${esc(t.description)}</div>
      ${t.roles.map((r) => `<label class="opt tplrole ${r.alreadyAdded ? 'done' : ''}"><input type="checkbox" value="${esc(r.name)}" ${r.alreadyAdded ? 'disabled' : 'checked'}>
        <div class="grow"><div class="title">${esc(r.name)}${r.alreadyAdded ? ' <span class="tag">ADDED</span>' : ''}</div>
          <div class="meta"><b>Required:</b> ${esc(r.required.join(', ') || 'nothing')}${r.desirable.length ? ` · <b>Desirable:</b> ${esc(r.desirable.join(', '))}` : ''}</div></div></label>`).join('')}
      <button class="btn block" data-apply="${esc(t.id)}" style="margin-top:10px" ${t.roles.every((r) => r.alreadyAdded) ? 'disabled' : ''}>Add selected roles</button>
    </section>`).join('')}</div>
    <p class="small muted" style="margin-top:14px">More templates are coming. Need one for your kind of organisation? Let SportsVIA know.</p>`, { wide: true });
  for (const b of d.querySelectorAll('[data-apply]')) b.onclick = async () => {
    const sec = b.closest('.tpl');
    const roles = [...sec.querySelectorAll('input:checked:not(:disabled)')].map((c) => c.value);
    if (!roles.length) return flash('Tick at least one role', 'bad');
    b.disabled = true;
    try {
      const r = await (await api(`/org/${encodeURIComponent(orgId)}/role-templates/${encodeURIComponent(b.dataset.apply)}/apply`, { method: 'POST', body: JSON.stringify({ roles }) })).json();
      fresh(); closeDrawer(); flash(`${r.created.length} role${r.created.length === 1 ? '' : 's'} added. Check their qualifications fit how you work.`);
      if (location.hash.startsWith('#/roles') || location.hash.startsWith('#/setup')) render(); else location.hash = '#/roles';
    } catch (e) { b.disabled = false; flash(e.message, 'bad'); }
  };
}

// ------------------------------------------------------------ reminders
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const stamp = (iso) => new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATUS = { sent: ['ok', 'Sent'], not_sent: ['info', 'Not sent yet'], failed: ['bad', 'Failed'] };
function historyRow(h, { showName = true } = {}) {
  const [tone, label] = STATUS[h.status] || ['none', h.status];
  return `<li class="hrow"><div class="grow">
      ${showName ? `<div class="title">${esc(h.name)}</div>` : ''}
      <div class="meta">${esc(stamp(h.at))} · ${h.kind === 'manual' ? `Sent by ${esc(h.sentBy)}` : h.kind === 'start' ? 'Automatic: getting ready to start' : 'Automatic expiry reminder'}</div>
      <div class="small" style="margin-top:3px">${h.items.map((i) => `${esc(i.name)} <span class="muted">(${esc(i.detail)})</span>`).join('<br>') || '<span class="muted">—</span>'}</div>
    </div>${pill(tone, label)}</li>`;
}
async function loadHistory(membershipId, el) {
  try {
    const rows = await (await api(`/org/${encodeURIComponent(orgId)}/reminders?membershipId=${encodeURIComponent(membershipId)}`)).json();
    el.innerHTML = rows.length ? `<ul class="olist">${rows.slice(0, 20).map((h) => historyRow(h, { showName: false })).join('')}</ul>` : 'No reminders yet.';
    el.classList.remove('muted');
  } catch (e) { el.textContent = e.message; }
}
async function remindAll(ev) {
  if (!(await confirmBox('Remind everyone who isn’t compliant?', 'Each person gets one email listing what they need to add or renew for their roles. Anyone reminded in the last 24 hours is skipped.', 'Send reminders'))) return;
  const b = ev?.currentTarget; if (b) b.disabled = true;
  try {
    const r = await (await api(`/org/${encodeURIComponent(orgId)}/remind`, { method: 'POST', body: '{}' })).json();
    const extra = r.skipped.recent ? ` ${r.skipped.recent} reminded recently, skipped.` : '';
    flash(r.sent ? `${r.sent} reminder${r.sent === 1 ? '' : 's'} ${r.emailReady ? 'sent' : 'recorded'}.${extra}` : `No one needed a reminder.${extra}`);
    if (location.hash.startsWith('#/reminders')) render();
  } catch (e) { flash(e.message, 'bad'); }
  if (b) b.disabled = false;
}
const rfilter = { text: '', kind: 'all' };
function drawReminders(settings, history, members) {
  const main = document.querySelector('main');
  const nonCompliant = members.filter((m) => ['not_cleared', 'partly_cleared'].includes(m.overall)).length;
  const draw = () => {
    const t = rfilter.text.toLowerCase();
    const shown = history.filter((h) => (!t || h.name.toLowerCase().includes(t) || h.items.some((i) => i.name.toLowerCase().includes(t))) && (rfilter.kind === 'all' || h.kind === rfilter.kind));
    main.innerHTML = `
      <div class="page-head"><h1>Reminders</h1>${canManage() ? `<button class="btn" id="remindall" ${nonCompliant ? '' : 'disabled'}>Remind everyone who isn’t compliant${nonCompliant ? ` (${nonCompliant})` : ''}</button>` : ''}</div>
      ${settings.emailReady ? '' : '<div class="notice" style="margin-bottom:14px">Email isn’t switched on yet. Reminders are recorded below as “Not sent yet” and will start going out once SportsVIA sets up email.</div>'}
      <div class="cols">
        <section class="glass panel"><h2>Staff reminders</h2>
          <p class="small">Staff are emailed automatically about each qualification:</p>
          <ul class="small steps-list"><li>30 days, 7 days and 3 days before it expires</li><li>on the day it expires</li><li>then every 3 days until it’s renewed, while one of their roles still needs it</li></ul>
          <p class="small muted">Staff training gets the same reminders, asking them to talk to you about a refresher. You can also send a reminder yourself from here or from a person’s details (at most one a day each).</p>
        </section>
        <section class="glass panel"><h2>Summaries for admins</h2>
          <p class="small muted" style="margin-top:0">A list of expired qualifications for the people each admin looks after. Site, sport and club admins only see their part.</p>
          <form id="nf">
            <label class="field">How often<select name="frequency" ${settings.canEdit ? '' : 'disabled'}>
              <option value="daily" ${settings.frequency === 'daily' ? 'selected' : ''}>Every day</option>
              <option value="weekly" ${settings.frequency === 'weekly' ? 'selected' : ''}>Once a week</option>
              <option value="off" ${settings.frequency === 'off' ? 'selected' : ''}>Never</option></select></label>
            <label class="field" id="wdwrap" ${settings.frequency === 'weekly' ? '' : 'hidden'}>On<select name="weekday" ${settings.canEdit ? '' : 'disabled'}>${WEEKDAYS.map((d, i) => `<option value="${i}" ${settings.weekday === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
            <label class="check" style="margin-top:10px"><input type="checkbox" name="exp" ${settings.includeExpiring ? 'checked' : ''} ${settings.canEdit ? '' : 'disabled'}> Also include anything expiring in the next 30 days</label>
            <p class="small muted">Sent at 7am.</p>
            ${settings.canEdit ? '<button class="btn">Save</button>' : '<p class="small muted">Only organisation admins can change this.</p>'}
          </form>
        </section>
      </div>
      <section class="glass panel"><h2>History</h2>
        <div class="tools" style="margin-top:0"><input type="search" id="rq" placeholder="Search name or qualification" value="${esc(rfilter.text)}" aria-label="Search reminders">
          <select id="rk" aria-label="Type"><option value="all">All reminders</option><option value="expiry" ${rfilter.kind === 'expiry' ? 'selected' : ''}>Automatic</option><option value="start" ${rfilter.kind === 'start' ? 'selected' : ''}>Getting ready to start</option><option value="manual" ${rfilter.kind === 'manual' ? 'selected' : ''}>Sent by your team</option></select></div>
        ${shown.length ? `<ul class="olist">${shown.map((h) => historyRow(h)).join('')}</ul>` : `<p class="small muted">${history.length ? 'Nothing matches.' : 'No reminders yet. They’ll appear here as they go out.'}</p>`}
      </section>`;
    const f = main.querySelector('#nf');
    f.frequency.onchange = () => { main.querySelector('#wdwrap').hidden = f.frequency.value !== 'weekly'; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/org/${encodeURIComponent(orgId)}/notifications`, { method: 'POST', body: JSON.stringify({ frequency: f.frequency.value, weekday: Number(f.weekday.value), includeExpiring: f.exp.checked }) });
        Object.assign(settings, { frequency: f.frequency.value, weekday: Number(f.weekday.value), includeExpiring: f.exp.checked });
        flash('Saved');
      } catch (err) { flash(err.message, 'bad'); }
    };
    const rq = main.querySelector('#rq');
    rq.oninput = () => { rfilter.text = rq.value; const pos = rq.selectionStart; draw(); const n = main.querySelector('#rq'); n.focus(); n.setSelectionRange(pos, pos); };
    main.querySelector('#rk').onchange = (e) => { rfilter.kind = e.target.value; draw(); };
    main.querySelector('#remindall')?.addEventListener('click', remindAll);
  };
  draw();
}

// ------------------------------------------------------------ Forms (Plus): reports from staff and the public
// Inbox: every report the person handles, newest first; open one to work on it and close it.
// Forms: the organisation's forms, ready-made ones from the library, and its own.
const FORM_COLORS = ['blue', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'purple', 'teal', 'grey'];
const FORM_EMOJIS = ['🩹', '🧒', '🔧', '⚠️', '🚨', '🧯', '🏊', '🧹', '💬', '📋', '🔒', '🌡️'];
const formIcon = (x, big) => `<span class="doc-ico ${big ? 'big' : ''} c-${esc(x.iconColor || 'grey')}${x.iconEmoji ? '' : ' txt'}" aria-hidden="true">${x.iconEmoji ? esc(x.iconEmoji) : 'F'}</span>`;
const frPill = (r) => `<span class="fr-pill s-${esc(r.status)}">${esc(r.statusWord)}</span>`;
const priPill = (p, w) => (['urgent', 'high'].includes(p) ? `<span class="fr-pill p-${p}">${esc(w)}</span>` : '');
let formsView = { status: 'open', form: '', q: '' };
const fbase = () => `/org/${encodeURIComponent(orgId)}`;

async function drawForms() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const tab = params.get('tab') === 'forms' ? 'forms' : 'inbox';
  const [fs, rs] = await Promise.all([load('forms'), api(`${fbase()}/form-reports`).then((r) => r.json())]);
  cache.formReports = rs;
  const main = document.querySelector('main');
  const c = rs.counts;
  main.innerHTML = `<div class="page-head insp-head"><div><h1>Forms</h1><div class="muted small">Incident, child safety and maintenance reports, and your own forms.</div></div>
    <div class="head-btns">${fs.forms.some((x) => x.active) ? `<button class="btn ghost" id="logrep">${svg('plus', 16, 2.6)} Enter a report</button>` : ''}${fs.canSetUp ? `<button class="btn" id="addform">${svg('plus', 16, 2.6)} Add a form</button>` : ''}</div></div>
    <div class="seg-theme fr-tabs" role="tablist"><a role="tab" href="#/forms" class="${tab === 'inbox' ? 'on' : ''}" aria-selected="${tab === 'inbox'}">Inbox${c.new + c.inProgress ? ` <b class="count-badge">${c.new + c.inProgress}</b>` : ''}</a><a role="tab" href="#/forms?tab=forms" class="${tab === 'forms' ? 'on' : ''}" aria-selected="${tab === 'forms'}">Forms <span class="muted">${fs.forms.length}</span></a></div>
    <div id="frbody"></div>`;
  document.getElementById('addform')?.addEventListener('click', () => addFormSheet());
  document.getElementById('logrep')?.addEventListener('click', () => logReport());
  if (tab === 'forms') drawFormList(); else drawInboxList();
  const open = params.get('r');
  if (open) reportSheet(open);
}

function drawInboxList() {
  const fs = cache.forms, rs = cache.formReports, c = rs.counts, box = document.getElementById('frbody');
  if (!fs.forms.length) {
    box.innerHTML = `<section class="glass panel insp-empty">${emptyArt('clip')}<h2>Start taking reports in SportsVIA</h2>
      <p class="muted">Add ready-made forms for incidents, child safety concerns and maintenance, or build your own. Staff fill them in on their phone, and they land here for you to work through and close. Everything is kept, so you can find and download any report later.</p>
      ${fs.canSetUp ? `<button class="btn" id="addform2">${svg('plus', 16, 2.6)} Add your first forms</button>` : '<p class="small muted">An organisation admin can set up forms.</p>'}</section>`;
    document.getElementById('addform2')?.addEventListener('click', () => addFormSheet());
    return;
  }
  box.innerHTML = `<div class="tiles insp-tiles">${[[c.new, 'New', c.new ? 'warn' : 'none'], [c.inProgress, 'In progress', 'none'], [c.urgent, 'Urgent or high, still open', c.urgent ? 'bad' : 'ok'], [c.closedThisMonth, 'Closed this month', 'ok']]
      .map(([n, l, t]) => `<div class="glass tile t-${t}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>
    <div class="tools fr-filters">
      <div class="seg-theme" role="group" aria-label="Status">${[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => `<button type="button" data-st="${k}" class="${formsView.status === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <select id="frform" aria-label="Form"><option value="">All forms</option>${fs.forms.map((x) => `<option value="${esc(x.id)}" ${formsView.form === x.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>
      <input type="search" id="frq" placeholder="Search number, place or words" value="${esc(formsView.q)}" aria-label="Search reports">
    </div>
    <section class="glass panel"><ul class="olist" id="frlist"></ul></section>`;
  const list = () => {
    const q = formsView.q.trim().toLowerCase();
    const rows = rs.reports.filter((r) => (formsView.status === 'all' || (formsView.status === 'open' ? r.status !== 'closed' : r.status === 'closed'))
      && (!formsView.form || r.formId === formsView.form) && (!q || [r.ref, r.summary, r.place, r.reporter, r.formTitle].join(' ').toLowerCase().includes(q)));
    const rank = { urgent: 0, high: 1, normal: 2, low: 3 };
    if (formsView.status === 'open') rows.sort((a, b) => (a.status === 'new' ? 0 : 1) - (b.status === 'new' ? 0 : 1) || rank[a.priority] - rank[b.priority] || b.sentAt.localeCompare(a.sentAt));
    document.getElementById('frlist').innerHTML = rows.map((r) => `<li><button type="button" class="orow fr-row ${r.seen || r.status === 'closed' ? '' : 'unseen'}" data-rep="${esc(r.id)}">${formIcon(r)}
      <div class="grow"><div class="title"><span class="fr-ref">${esc(r.ref)}</span> ${esc(r.formTitle)}</div>
        ${r.summary ? `<div class="fr-sum">${esc(r.summary)}</div>` : ''}
        <div class="meta">${esc([r.place, r.reporter, ago(r.sentAt), r.assignedName ? `with ${r.assignedName}` : ''].filter(Boolean).join(' · '))}</div>
        <div class="fr-pills">${frPill(r)}${r.status !== 'closed' ? priPill(r.priority, r.priorityWord) : ''}</div></div><span class="org-status-go">›</span></button></li>`).join('')
      || `<li class="muted small" style="padding:18px 10px">${formsView.status === 'open' ? 'Nothing open. All caught up.' : 'No reports match.'}</li>`;
    for (const b of document.querySelectorAll('[data-rep]')) b.onclick = () => reportSheet(b.dataset.rep);
  };
  for (const b of box.querySelectorAll('[data-st]')) b.onclick = () => { formsView.status = b.dataset.st; box.querySelectorAll('[data-st]').forEach((y) => y.classList.toggle('on', y === b)); list(); };
  document.getElementById('frform').onchange = (e) => { formsView.form = e.target.value; list(); };
  document.getElementById('frq').oninput = (e) => { formsView.q = e.target.value; list(); };
  list();
}

function drawFormList() {
  const fs = cache.forms, box = document.getElementById('frbody');
  const toAdd = fs.library.filter((t) => !t.added);
  box.innerHTML = `${fs.forms.length ? `<section class="glass panel"><ul class="olist">${fs.forms.map((x) => `<li><button type="button" class="orow" data-form="${esc(x.id)}">${formIcon(x)}
      <div class="grow"><div class="title">${esc(x.title)}${x.active ? '' : ' <span class="soon-pill">Turned off</span>'}</div>
        <div class="meta">${esc([`${x.fields.filter((q) => q.stage === 'report' && q.kind !== 'heading').length} questions`, x.anonymous === 'off' ? '' : x.anonymous === 'always' ? 'always anonymous' : 'can be anonymous', x.publicUrl ? 'public link on' : '', x.place || ''].filter(Boolean).join(' · '))}</div>
        <div class="meta">Handled by ${esc(x.handledBy)} · ${x.open} open, ${x.total} in all</div></div><span class="org-status-go">›</span></button></li>`).join('')}</ul></section>` : ''}
    ${fs.canSetUp && toAdd.length ? `<h2 class="sect">Ready-made forms</h2><div class="fr-lib">${toAdd.map(libCard).join('')}</div>` : ''}`;
  for (const b of box.querySelectorAll('[data-form]')) b.onclick = () => formSheet(fs.forms.find((x) => x.id === b.dataset.form));
  bindLib(box);
}
const libCard = (t) => `<div class="glass panel fr-libcard">${formIcon({ iconEmoji: t.emoji, iconColor: t.color }, true)}<div class="grow"><h3>${esc(t.title)}</h3><p class="small muted">${esc(t.description)}</p>
  <div class="meta">${t.questions} questions · ${t.reviewQuestions} for the manager${t.anonymous !== 'off' ? ' · can be anonymous' : ''}</div></div>
  <div class="row-btns" style="justify-content:flex-start"><button class="btn sm" data-addt="${esc(t.template)}">Add</button><button class="btn ghost sm" data-prevt="${esc(t.template)}">Preview</button></div></div>`;
function bindLib(root) {
  for (const b of root.querySelectorAll('[data-addt]')) b.onclick = async () => {
    b.disabled = true;
    try { const x = await (await api(`${fbase()}/forms`, { method: 'POST', body: JSON.stringify({ template: b.dataset.addt }) })).json(); delete cache.forms; closeDrawer(true); flash(`${x.title} added`); location.hash = '#/forms?tab=forms'; await render(); formSheet(cache.forms.forms.find((y) => y.id === x.id)); }
    catch (e) { b.disabled = false; flash(e.message, 'bad'); }
  };
  for (const b of root.querySelectorAll('[data-prevt]')) b.onclick = () => { const t = cache.forms.templates[b.dataset.prevt]; previewForm({ title: t.title, description: t.description, fields: t.fields, iconEmoji: t.emoji, iconColor: t.color }); };
}

// Add a form: from the library, or start from nothing
function addFormSheet() {
  const fs = cache.forms;
  const toAdd = fs.library.filter((t) => !t.added);
  const dr = modal(`<div class="meta">Forms</div><h2>Add a form</h2>
    ${toAdd.length ? `<p class="small muted">Ready-made forms, written for Australian sport and recreation. Add one, then change anything you like.</p><div class="fr-lib one">${toAdd.map(libCard).join('')}</div>` : ''}
    <div class="glass panel fr-libcard">${formIcon({ iconEmoji: '📋', iconColor: 'grey' }, true)}<div class="grow"><h3>Your own form</h3><p class="small muted">Start with a blank form: anything you need people to report, like a complaint, feedback, a hazard or a lost property log.</p></div>
      <div class="row-btns" style="justify-content:flex-start"><button class="btn sm" id="blank">Build a form</button></div></div>`, { wide: true });
  bindLib(dr);
  dr.querySelector('#blank').onclick = () => formEditor(null);
}

// One form: what it is, how to share it, and buttons to change it
function formSheet(x) {
  if (!x) return;
  const fs = cache.forms;
  const roles = x.positions.map((id) => fs.positions.find((p) => p.id === id)?.name).filter(Boolean);
  const url = x.publicUrl ? (x.publicUrl.startsWith('http') ? x.publicUrl : location.origin + x.publicUrl) : null;
  const dr = modal(`<div class="meta">Form · reports numbered ${esc(x.prefix)}-0001</div><div class="fr-formhead">${formIcon(x, true)}<h2>${esc(x.title)}</h2></div>
    ${x.description ? `<p style="margin:0 0 12px">${esc(x.description)}</p>` : ''}
    <div class="fr-facts">
      <div><span class="label">Who can report</span><p>${esc(roles.length ? roles.join(', ') : 'Everyone linked to your organisation')}${x.place ? ` at ${esc(x.place)}` : ''}, in their SportsVIA Passport${url ? ', and anyone with the public link' : ''}.</p></div>
      <div><span class="label">Anonymous</span><p>${x.anonymous === 'off' ? 'No, reports show who sent them' : x.anonymous === 'always' ? 'Always. No names are ever stored' : 'If the reporter chooses. No name is stored when they do'}.</p></div>
      <div><span class="label">Handled by</span><p>${esc(x.handledBy)}. They’re told about each new report, and only they can see these reports.</p></div>
    </div>
    ${fs.canSetUp ? `<div class="opt-group"><label class="opt-row"><div class="grow"><div class="title">Public link and QR poster</div><div class="meta">Lets parents, visitors and anyone without a passport report, without signing in. Put the poster up where people will see it.</div></div>
      <input type="checkbox" class="switch" id="pubon" ${url ? 'checked' : ''}></label>
      ${url ? `<div class="opt-row col"><input class="fr-url" readonly value="${esc(url)}" aria-label="Public link"><div class="row-btns" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn ghost sm" id="copyurl">Copy link</button><button class="btn ghost sm" id="poster">${svg('qr', 14, 2.2)} Print a poster</button><button class="btn ghost sm" id="renew">New link</button></div></div>` : ''}</div>` : ''}
    <div class="row-btns" style="justify-content:flex-start;flex-wrap:wrap;margin-top:14px"><button class="btn ghost" id="fprev">Preview</button>${fs.canSetUp ? `<button class="btn ghost" id="fedit">Edit questions and settings</button><button class="btn ghost danger-text" id="fdel">Remove</button>` : ''}</div>`, { wide: true });
  dr.querySelector('#fprev').onclick = () => previewForm(x);
  dr.querySelector('#fedit')?.addEventListener('click', () => formEditor(x));
  dr.querySelector('#fdel')?.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove ${x.title}?`, 'People won’t be able to send it any more and its public link stops working. Reports already sent are kept.', 'Remove', true))) return;
    await api(`${fbase()}/forms/${x.id}/archive`, { method: 'POST', body: '{}' }); delete cache.forms; closeDrawer(true); flash('Removed'); render();
  });
  const setPublic = async (on, renew) => {
    try { const r = await (await api(`${fbase()}/forms/${x.id}/public`, { method: 'POST', body: JSON.stringify({ on, renew }) })).json(); x.publicUrl = r.publicUrl; delete cache.forms; formSheet(x); flash(on ? (renew ? 'New link made. The old link and posters no longer work.' : 'Public link on') : 'Public link off'); }
    catch (e) { flash(e.message, 'bad'); }
  };
  dr.querySelector('#pubon')?.addEventListener('change', (e) => setPublic(e.target.checked));
  dr.querySelector('#renew')?.addEventListener('click', async () => { if (await confirmBox('Make a new link?', 'The current link and any posters printed with it will stop working. Use this if the link has been misused.', 'Make a new link', true)) setPublic(true, true); });
  dr.querySelector('#copyurl')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); flash('Link copied'); } catch { dr.querySelector('.fr-url').select(); } });
  dr.querySelector('#poster')?.addEventListener('click', () => formPoster(x, url));
}

// A printable A4 poster with the QR code
function formPoster(x, url) {
  const child = x.template === 'child_safe';
  const head = child ? 'Worried about a child’s safety?' : x.template === 'maintenance' ? 'Something broken or unsafe?' : x.template === 'incident' ? 'Report an incident' : x.title;
  const sub = child ? 'Tell us. You can stay anonymous. It goes privately to the people here who handle child safety.' : 'Scan the code with your phone camera to tell us. It only takes a minute.';
  const w = window.open('', '_blank');
  if (!w) return flash('Allow pop-ups to print the poster', 'bad');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(x.title)} poster</title><style>
    @page { size: A4; margin: 0; } body { margin: 0; font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #0b1a10; }
    .p { width: 210mm; height: 297mm; box-sizing: border-box; padding: 22mm 20mm; display: flex; flex-direction: column; align-items: center; text-align: center; }
    .org { font-weight: 800; font-size: 18pt; color: #3d4a43; } h1 { font-size: 40pt; line-height: 1.05; margin: 14mm 0 6mm; letter-spacing: -.02em; }
    p { font-size: 17pt; line-height: 1.35; margin: 0 0 12mm; max-width: 160mm; } .qr { width: 95mm; height: 95mm; padding: 6mm; border: 3px solid #0b1a10; border-radius: 8mm; }
    .qr svg { width: 100%; height: 100%; display: block; } .em { margin-top: auto; font-size: 15pt; font-weight: 700; padding: 6mm 10mm; border-radius: 6mm; background: ${child ? '#ffe1dd' : '#eef3ec'}; }
    .foot { margin-top: 8mm; font-size: 10pt; color: #6b7a72; word-break: break-all; }</style></head><body><div class="p">
    <div class="org">${esc(currentOrg().name)}</div><h1>${esc(head)}</h1><p>${esc(sub)}</p><div class="qr">${qrSVG(url)}</div>
    <div class="em">${child ? 'If a child is in immediate danger, call 000.' : 'In an emergency, call 000.'}</div><div class="foot">Or go to ${esc(url)} · SportsVIA</div></div>
    <script>setTimeout(() => print(), 300)<\/script></body></html>`);
  w.document.close();
}

// How the form looks to the person filling it in
function previewForm(x) {
  const dr = modal(`<div class="meta">Preview · this is what people see</div><div class="fr-formhead">${formIcon(x, true)}<h2>${esc(x.title)}</h2></div>${x.description ? `<p class="muted" style="margin:0 0 6px">${esc(x.description)}</p>` : ''}
    <div class="fm" id="pvform"></div><p class="small muted" style="margin-top:14px">Nothing is sent from a preview.</p>`, { wide: true });
  mountForm(dr.querySelector('#pvform'), x.fields.filter((q) => q.stage !== 'review'), { equipment: [] });
}

// ---- building and changing a form
function formEditor(x) {
  const fs = cache.forms;
  const st = x ? { ...x, fields: x.fields.map((q) => ({ ...q, options: q.options ? [...q.options] : undefined })) }
    : { title: '', description: '', prefix: '', iconEmoji: '📋', iconColor: 'blue', anonymous: 'off', unitId: null, positions: [], handleMode: 'place', handlerIds: [], active: true,
      fields: [{ id: 'what', kind: 'longtext', label: 'What happened?', required: true, stage: 'report' }] };
  let open = null; // the question being edited
  const dr = modal(`<div class="meta">${x ? 'Edit form' : 'New form'}</div><h2>${x ? esc(x.title) : 'Build a form'}</h2><div id="fed"></div>`, { wide: true });
  const kindOpts = (k) => Object.entries(fs.kinds).map(([v, l]) => `<option value="${v}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const qRow = (q, i, list) => {
    const n = list.length, earlier = list.slice(0, i).filter((y) => ['yesno', 'choice', 'multi'].includes(y.kind));
    const src = q.showIf && list.find((y) => y.id === q.showIf.field);
    if (open !== q) return `<li class="fe-q ${q.kind === 'heading' ? 'is-head' : ''}"><button type="button" class="fe-qbtn" data-open="${i}"><span class="fe-kind">${esc(fs.kinds[q.kind])}</span>
      <span class="fe-label">${esc(q.label)}${q.required ? ' <b class="fe-req">Required</b>' : ''}</span>${src ? `<span class="fe-if">Only if “${esc(src.label.slice(0, 40))}” is ${esc(q.showIf.is === 'yes' ? 'Yes' : q.showIf.is === 'no' ? 'No' : q.showIf.is)}</span>` : ''}</button>
      <span class="fe-move"><button type="button" aria-label="Move up" data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button type="button" aria-label="Move down" data-down="${i}" ${i < n - 1 ? '' : 'disabled'}>↓</button></span></li>`;
    const srcOpts = src ? (src.kind === 'yesno' ? [['yes', 'Yes'], ['no', 'No']] : src.options.map((o) => [o, o])) : [];
    return `<li class="fe-q editing"><div class="fe-edit">
      <label class="field">Type<select data-k="kind">${kindOpts(q.kind)}</select></label>
      <label class="field">${q.kind === 'heading' ? 'Heading' : q.kind === 'declaration' ? 'What they confirm' : 'Question'}<input data-k="label" maxlength="300" value="${esc(q.label)}"></label>
      <label class="field">${q.kind === 'heading' ? 'Text under it (optional)' : 'Help text (optional)'}<textarea data-k="help" rows="2" maxlength="600">${esc(q.help || '')}</textarea></label>
      ${['choice', 'multi'].includes(q.kind) ? `<label class="field">Choices, one per line<textarea data-k="options" rows="4">${esc((q.options || []).join('\n'))}</textarea></label>` : ''}
      ${q.kind === 'number' ? `<label class="field">Unit (optional)<input data-k="unit" maxlength="12" value="${esc(q.unit || '')}" placeholder="e.g. $, kg, °C"></label>` : ''}
      ${q.kind === 'heading' ? `<label class="field">Style<select data-k="tone"><option value="">Plain heading</option><option value="warn" ${q.tone === 'warn' ? 'selected' : ''}>Amber note</option><option value="bad" ${q.tone === 'bad' ? 'selected' : ''}>Red warning</option></select></label>`
        : `<label class="toggle"><input type="checkbox" data-k="required" ${q.required ? 'checked' : ''}> Required</label>`}
      ${earlier.length ? `<div class="fe-ifrow"><label class="field">Show this question<select data-k="ifField"><option value="">Always</option>${earlier.map((y) => `<option value="${esc(y.id)}" ${q.showIf?.field === y.id ? 'selected' : ''}>Only if “${esc(y.label.slice(0, 50))}”…</option>`).join('')}</select></label>
        ${src ? `<label class="field">is<select data-k="ifIs">${srcOpts.map(([v, l]) => `<option value="${esc(v)}" ${q.showIf.is === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}</div>` : ''}
      <div class="row-btns" style="justify-content:space-between"><button type="button" class="btn ghost sm danger-text" data-del="${i}">Delete</button><button type="button" class="btn sm" data-done>Done</button></div></div></li>`;
  };
  const draw = () => {
    const rep = st.fields.filter((q) => q.stage !== 'review'), rev = st.fields.filter((q) => q.stage === 'review');
    const unitsOk = cache.units?.units?.length;
    dr.querySelector('#fed').innerHTML = `
      <label class="field">Name<input id="fe-title" maxlength="120" value="${esc(st.title)}" placeholder="e.g. Hazard report"></label>
      <label class="field">Short description (optional)<textarea id="fe-desc" rows="2" maxlength="600" placeholder="Shown at the top of the form">${esc(st.description || '')}</textarea></label>
      <div class="field"><span>Icon</span><div class="icon-pick">${formIcon(st, true)}<div class="grow"><div class="swatches">${FORM_COLORS.map((c) => `<button type="button" class="swatch c-${c} ${st.iconColor === c ? 'on' : ''}" data-col="${c}" aria-label="${c}"></button>`).join('')}</div>
        <div class="emojis">${FORM_EMOJIS.map((e) => `<button type="button" data-em="${e}" class="${st.iconEmoji === e ? 'on' : ''}">${e}</button>`).join('')}</div></div></div></div>
      <h3 class="fe-h">Questions for the person reporting</h3><ol class="fe-list" data-stage="report">${rep.map((q, i) => qRow(q, i, rep)).join('')}</ol>
      <button type="button" class="btn ghost sm" data-add="report">${svg('plus', 14, 2.6)} Add a question</button>
      <h3 class="fe-h">Manager’s review</h3><p class="small muted" style="margin:-4px 0 8px">Questions the people handling the report answer, like who was told and what will stop it happening again. Required ones must be answered before a report can be closed.</p>
      <ol class="fe-list" data-stage="review">${rev.map((q, i) => qRow(q, i, rev)).join('')}</ol>
      <button type="button" class="btn ghost sm" data-add="review">${svg('plus', 14, 2.6)} Add a review question</button>
      <h3 class="fe-h">Settings</h3>
      <div class="field"><span>Can people report anonymously?</span><div class="seg-theme wrap" role="group">${[['off', 'No'], ['optional', 'If they choose'], ['always', 'Always']].map(([v, l]) => `<button type="button" data-anon="${v}" class="${st.anonymous === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="small muted" style="margin-top:6px">Anonymous reports store no name, not even for SportsVIA. The reporter gets a private code to see replies and add more.</div></div>
      ${unitsOk ? `<label class="field">Who can report: people with a role at<select id="fe-unit">${placeOptions(st.unitId, { whole: true })}</select></label>` : ''}
      ${fs.positions.length ? `<div class="field"><span>Only these roles <span class="muted">(leave empty for everyone)</span></span><div class="chips">${fs.positions.map((p) => `<label class="chip"><input type="checkbox" name="fe-pos" value="${esc(p.id)}" ${st.positions.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div></div>` : ''}
      <div class="field"><span>Who handles the reports</span><div class="fe-handle">${[['place', 'Admins for the place', 'Admins who look after the place it happened, plus organisation admins.'], ['org', 'Organisation admins only', 'Not admins of locations, businesses or clubs.'], ['people', 'Only the people I choose', 'For sensitive reports, like child safety. Nobody else can see them, including other admins.']]
        .map(([v, t, d]) => `<label class="fe-radio ${st.handleMode === v ? 'on' : ''}"><input type="radio" name="fe-hm" value="${v}" ${st.handleMode === v ? 'checked' : ''}><div><b>${t}</b><div class="meta">${d}</div></div></label>`).join('')}</div>
        ${st.handleMode === 'people' ? `<div class="chips" style="margin-top:8px">${fs.people.map((p) => `<label class="chip"><input type="checkbox" name="fe-hid" value="${esc(p.personId)}" ${st.handlerIds.includes(p.personId) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>
          <div class="small muted" style="margin-top:6px">They must have access to this portal (Settings › Organisation › Admins). Changes to this list are shown to the people on it.</div>` : ''}</div>
      <label class="field">Report numbers start with<input id="fe-prefix" maxlength="4" value="${esc(st.prefix || '')}" placeholder="e.g. HAZ" style="max-width:140px;text-transform:uppercase"></label>
      ${x ? `<label class="toggle"><input type="checkbox" id="fe-active" ${st.active ? 'checked' : ''}> Turned on (people can send it)</label>` : ''}
      <button class="btn block" id="fe-save" style="margin-top:14px">${x ? 'Save' : 'Add the form'}</button>`;
    bind();
  };
  const listOf = (stage) => st.fields.filter((q) => (q.stage === 'review') === (stage === 'review'));
  const readOpen = () => {
    const ed = dr.querySelector('.fe-edit'); if (!ed || !open) return;
    const v = (k) => ed.querySelector(`[data-k=${k}]`);
    open.label = v('label').value; open.help = v('help').value || undefined;
    if (v('options')) open.options = v('options').value.split('\n').map((o) => o.trim()).filter(Boolean);
    if (v('unit')) open.unit = v('unit').value || undefined;
    if (v('tone')) open.tone = v('tone').value || undefined;
    if (v('required')) open.required = v('required').checked;
    const ff = v('ifField')?.value;
    if (ff) { const src = st.fields.find((y) => y.id === ff); const is = v('ifIs')?.value; open.showIf = { field: ff, is: is && (open.showIf?.field === ff) ? is : (src.kind === 'yesno' ? 'yes' : src.options[0]) }; } else delete open.showIf;
  };
  const readTop = () => {
    st.title = dr.querySelector('#fe-title').value; st.description = dr.querySelector('#fe-desc').value; st.prefix = dr.querySelector('#fe-prefix').value;
    if (dr.querySelector('#fe-unit')) st.unitId = dr.querySelector('#fe-unit').value || null;
    st.positions = [...dr.querySelectorAll('[name=fe-pos]:checked')].map((y) => y.value);
    if (st.handleMode === 'people') st.handlerIds = [...dr.querySelectorAll('[name=fe-hid]:checked')].map((y) => y.value);
    if (dr.querySelector('#fe-active')) st.active = dr.querySelector('#fe-active').checked;
  };
  const redraw = () => { readOpen(); readTop(); const y = dr.scrollTop; draw(); dr.scrollTop = y; };
  const bind = () => {
    for (const ol of dr.querySelectorAll('.fe-list')) {
      const list = listOf(ol.dataset.stage);
      ol.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { readOpen(); open = list[Number(b.dataset.open)]; redraw(); dr.querySelector('.fe-edit [data-k=label]')?.focus(); });
      const move = (i, d) => { readOpen(); const a = list[i], b = list[i + d]; const ia = st.fields.indexOf(a), ib = st.fields.indexOf(b); st.fields[ia] = b; st.fields[ib] = a; redraw(); };
      ol.querySelectorAll('[data-up]').forEach((b) => b.onclick = () => move(Number(b.dataset.up), -1));
      ol.querySelectorAll('[data-down]').forEach((b) => b.onclick = () => move(Number(b.dataset.down), 1));
      ol.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { const q = list[Number(b.dataset.del)]; st.fields = st.fields.filter((y) => y !== q).map((y) => (y.showIf?.field === q.id ? (delete y.showIf, y) : y)); open = null; redraw(); });
      ol.querySelectorAll('[data-done]').forEach((b) => b.onclick = () => { readOpen(); open = null; redraw(); });
      ol.querySelectorAll('[data-k=kind]').forEach((s) => s.onchange = () => { readOpen(); open.kind = s.value; if (['choice', 'multi'].includes(s.value) && !open.options?.length) open.options = ['Option 1', 'Option 2']; redraw(); });
      ol.querySelectorAll('[data-k=ifField]').forEach((s) => s.onchange = () => redraw());
    }
    dr.querySelectorAll('[data-add]').forEach((b) => b.onclick = () => { readOpen(); const q = { id: 'q' + Math.random().toString(36).slice(2, 8), kind: 'text', label: '', stage: b.dataset.add }; st.fields.push(q); open = q; redraw(); dr.querySelector('.fe-edit [data-k=label]')?.focus(); });
    dr.querySelectorAll('[data-col]').forEach((b) => b.onclick = () => { st.iconColor = b.dataset.col; redraw(); });
    dr.querySelectorAll('[data-em]').forEach((b) => b.onclick = () => { st.iconEmoji = b.dataset.em; redraw(); });
    dr.querySelectorAll('[data-anon]').forEach((b) => b.onclick = () => { st.anonymous = b.dataset.anon; redraw(); });
    dr.querySelectorAll('[name=fe-hm]').forEach((r) => r.onchange = () => { readTop(); st.handleMode = r.value; redraw(); });
    dr.querySelector('#fe-save').onclick = async (e) => {
      readOpen(); readTop();
      const btn = e.currentTarget; btn.disabled = true;
      const body = { title: st.title, description: st.description, prefix: st.prefix, iconEmoji: st.iconEmoji, iconColor: st.iconColor, anonymous: st.anonymous, unitId: st.unitId, positions: st.positions,
        handleMode: st.handleMode, handlerIds: st.handlerIds, active: st.active, fields: st.fields.filter((q) => q.label.trim()) };
      try {
        const saved = await (await api(`${fbase()}/forms${x ? '/' + x.id : ''}`, { method: 'POST', body: JSON.stringify(body) })).json();
        delete cache.forms; closeDrawer(true); flash(x ? 'Saved' : 'Form added'); location.hash = '#/forms?tab=forms'; await render(); formSheet(cache.forms.forms.find((y) => y.id === saved.id));
      } catch (err) { btn.disabled = false; flash(err.message, 'bad'); }
    };
  };
  draw();
}

// ---- one report: read it, work on it, close it
const evWord = (e) => e.kind === 'status' ? ({ in_progress: 'Started work on it', closed: 'Closed it', reopened: 'Opened it again' }[e.detail?.to] || 'Changed the status')
  : e.kind === 'assigned' ? (e.detail?.name ? `Gave it to ${e.detail.name}` : 'Unassigned it') : e.kind === 'priority' ? `Changed priority to ${({ low: 'Low', normal: 'Medium', high: 'High', urgent: 'Urgent' })[e.detail?.to]}`
  : e.kind === 'review' ? 'Updated the manager’s review' : e.kind;
const fwhen = (at) => new Date(String(at).replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function reportSheet(id) {
  let r;
  try { r = await (await api(`${fbase()}/form-reports/${encodeURIComponent(id)}`)).json(); } catch (e) { return flash(e.message, 'bad'); }
  const rv = r.fields.filter((q) => q.stage === 'review');
  const closed = r.status === 'closed';
  const thread = [`<div class="fr-ev">Sent ${esc(fwhen(r.sentAt))}${r.source === 'public' ? ' with the public link' : r.source === 'portal' ? ` · entered by ${esc(r.loggedBy || 'a manager')}` : ''}</div>`,
    ...r.events.map((e) => ['note', 'to_reporter', 'from_reporter'].includes(e.kind) ? `<div class="fr-msg ${e.kind === 'note' ? 'note' : e.kind === 'to_reporter' ? 'out' : ''}"><div class="who">${esc(e.kind === 'note' ? `${e.by} · note, only handlers see this` : e.kind === 'to_reporter' ? `${e.by} to the reporter` : e.by)} · ${esc(fwhen(e.at))}</div><p>${esc(e.body)}</p></div>`
      : `<div class="fr-ev">${esc(e.by || '')} ${esc(evWord(e).replace(/^./, (c) => (e.by ? c.toLowerCase() : c)))}${e.kind === 'status' && e.body ? `: “${esc(e.body.slice(0, 200))}”` : ''} · ${esc(fwhen(e.at))}</div>`)].join('');
  const dr = modal(`<div class="meta">${esc(r.formTitle)}${r.place ? ` · ${esc(r.place)}` : ''}</div>
    <div class="fr-formhead">${formIcon(r, true)}<div><h2 style="margin:0">${esc(r.ref)}</h2><div class="fr-pills">${frPill(r)}${priPill(r.priority, r.priorityWord)}</div></div></div>
    <div class="fr-who">${r.anonymous ? `${svg('lock', 15, 2.2)} <span><b>Anonymous.</b> No name was stored. ${r.followCode ? 'They can read your messages with their private code.' : ''}</span>` : `<span>From <b>${esc(r.reporter)}</b>${r.reporterContact ? ` · ${esc(r.reporterContact)}` : ''}</span>`}</div>
    <div class="fr-ctrl">
      <label class="field">Priority<select id="frpri">${[['low', 'Low'], ['normal', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']].map(([k, l]) => `<option value="${k}" ${r.priority === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">Handled by<select id="frasg"><option value="">Nobody yet</option>${r.handlers.map((h) => `<option value="${esc(h.personId)}" ${r.assignedTo === h.personId ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select></label>
    </div>
    <details class="fr-sect" open><summary><h3>What was reported</h3></summary>${answersHtml(r.fields, r.answers, { files: r.files })}</details>
    ${rv.length ? `<details class="fr-sect" ${closed || r.status === 'new' ? '' : 'open'}><summary><h3>Manager’s review</h3>${rv.filter((q) => q.required).length ? `<span class="meta">${rv.filter((q) => q.required && q.kind !== 'heading' && (r.review[q.id] == null || r.review[q.id] === '')).length ? 'Needed before closing' : 'Done'}</span>` : ''}</summary>
      ${closed ? answersHtml(r.fields, r.review, { stage: 'review', hideEmpty: false }) : `<div class="fm" id="frrev"></div><button class="btn ghost sm" id="frsaverev" style="margin-top:10px">Save the review</button>`}</details>` : ''}
    ${closed ? `<div class="fr-outcome"><span class="label">Outcome</span><p>${esc(r.outcome)}</p><div class="meta">Closed by ${esc(r.closedBy || '–')} · ${esc(fwhen(r.closedAt))}</div></div>` : ''}
    <details class="fr-sect" open><summary><h3>History and messages</h3></summary><div class="fr-thread">${thread}</div>
      <div class="fr-compose"><textarea id="frmsg" rows="3" maxlength="3000" placeholder="${r.canMessage ? 'Add a note, or message the reporter' : 'Add a note for the people handling this'}"></textarea>
        <div class="row-btns" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn ghost sm" id="frnote">Add a note</button>${r.canMessage ? '<button class="btn ghost sm" id="frsend">Send to the reporter</button>' : ''}</div>
        ${r.canMessage ? '' : '<div class="small muted">This reporter can’t be messaged in SportsVIA.</div>'}</div></details>
    <div class="fr-actions">${closed ? '<button class="btn ghost" id="fropen">Open it again</button>' : `${r.status === 'new' ? '<button class="btn ghost" id="frstart">Start</button>' : ''}<button class="btn" id="frclose">Close the report</button>`}
      <a class="btn ghost fr-pdf" href="/api${fbase()}/form-reports/${encodeURIComponent(r.id)}/pdf" aria-label="Download as PDF">${svg('down', 15, 2.6)} PDF</a></div>`, { wide: true });
  dr.classList.add('fr-sheet');
  let rev = null;
  if (!closed && rv.length) rev = mountForm(dr.querySelector('#frrev'), rv, { values: r.review });
  dr.querySelector('.fr-pdf')?.addEventListener('click', async (e) => {
    e.preventDefault(); const href = e.currentTarget.href;
    if (await confirmDownload(`report ${r.ref}`, '<p style="margin:0 0 8px">Reports can hold sensitive details about people, including children.</p>')) window.location.href = href;
  });
  const act = async (body, msg, again = true) => {
    try { await api(`${fbase()}/form-reports/${encodeURIComponent(r.id)}`, { method: 'POST', body: JSON.stringify(body) }); if (msg) flash(msg); delete cache.forms; if (again) { await refreshForms(); reportSheet(r.id); } return true; }
    catch (e) { flash(e.message, 'bad'); return false; }
  };
  dr.querySelector('#frpri').onchange = (e) => act({ action: 'priority', priority: e.target.value }, 'Priority changed');
  dr.querySelector('#frasg').onchange = (e) => act({ action: 'assign', personId: e.target.value || null }, e.target.value ? 'Assigned' : 'Unassigned');
  dr.querySelector('#frsaverev')?.addEventListener('click', () => act({ action: 'review', review: rev.answers() }, 'Review saved'));
  dr.querySelector('#frnote').onclick = () => act({ action: 'note', message: dr.querySelector('#frmsg').value }, 'Note added');
  dr.querySelector('#frsend')?.addEventListener('click', async () => { if (await confirmBox('Send this to the reporter?', 'They’ll see it with the report. Keep it factual and don’t share details about other people.', 'Send')) act({ action: 'message', message: dr.querySelector('#frmsg').value }, 'Sent to the reporter'); });
  dr.querySelector('#frstart')?.addEventListener('click', () => act({ action: 'status', status: 'in_progress' }, 'Marked as in progress'));
  dr.querySelector('#fropen')?.addEventListener('click', () => act({ action: 'status', status: 'in_progress', why: 'Opened again' }, 'Opened again'));
  dr.querySelector('#frclose')?.addEventListener('click', async () => {
    // Save the review first if anything was filled in, then ask what was done
    if (rev && Object.keys(rev.answers()).length && !(await act({ action: 'review', review: rev.answers() }, null, false))) return;
    const missing = rv.filter((q) => q.required && q.kind !== 'heading' && shownInForm(q, rev ? rev.values : r.review, rv) && (() => { const v = (rev ? rev.values : r.review)[q.id]; return v == null || v === '' || (Array.isArray(v) && !v.length); })());
    if (missing.length) { rev?.check(); return flash('Fill in the manager’s review before closing', 'bad'); }
    const w = document.createElement('div'); w.className = 'drawer-back center-box';
    w.innerHTML = `<div class="glass confirm"><h2>Close ${esc(r.ref)}</h2><label class="field">What was done?<textarea id="cl-out" rows="4" maxlength="3000" placeholder="e.g. First aid given, parent told, wet floor signs added to the store room door."></textarea></label>
      ${r.canMessage ? `<label class="field">Message to the reporter (optional)<textarea id="cl-msg" rows="2" maxlength="3000" placeholder="e.g. Thanks for letting us know. This has been fixed."></textarea></label>` : ''}
      <div class="row-btns"><button class="btn ghost" data-x>Cancel</button><button class="btn" data-ok>Close the report</button></div></div>`;
    document.body.appendChild(w); w.querySelector('#cl-out').focus();
    w.querySelector('[data-x]').onclick = () => w.remove();
    w.querySelector('[data-ok]').onclick = async () => { if (await act({ action: 'status', status: 'closed', outcome: w.querySelector('#cl-out').value, message: w.querySelector('#cl-msg')?.value || '' }, 'Closed')) w.remove(); };
  });
}
const shownInForm = (q, answers, fields) => { if (!q.showIf) return true; const v = answers[q.showIf.field]; return Array.isArray(v) ? v.includes(q.showIf.is) : v === q.showIf.is; };
async function refreshForms() {
  const rs = await (await api(`${fbase()}/form-reports`)).json(); cache.formReports = rs;
  if (document.getElementById('frlist')) drawInboxList();
}

// A manager enters a report someone gave them (by phone, in person or on paper)
async function logReport(formId = null) {
  const fs = cache.forms, active = fs.forms.filter((x) => x.active);
  if (!formId && active.length > 1) {
    const dr = modal(`<div class="meta">Enter a report</div><h2>Which form?</h2><p class="small muted">For a report someone gave you by phone, in person or on paper.</p><ul class="olist">${active.map((x) => `<li><button type="button" class="orow" data-pick="${esc(x.id)}">${formIcon(x)}<div class="grow"><div class="title">${esc(x.title)}</div></div><span class="org-status-go">›</span></button></li>`).join('')}</ul>`);
    dr.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => logReport(b.dataset.pick));
    return;
  }
  const x = active.find((y) => y.id === (formId || active[0]?.id)); if (!x) return;
  const unitsOk = cache.units?.units?.length;
  const dr = modal(`<div class="meta">Enter a report</div><div class="fr-formhead">${formIcon(x, true)}<h2>${esc(x.title)}</h2></div>
    <div class="fr-ctrl"><label class="field">Who reported it<input id="lg-name" maxlength="120" placeholder="Name"></label><label class="field">Their phone or email (optional)<input id="lg-contact" maxlength="160"></label></div>
    ${unitsOk ? `<label class="field">Where<select id="lg-unit">${placeOptions(currentOrg().unitId || x.unitId)}</select></label>` : ''}
    <div class="fm" id="lgform"></div><button class="btn block" id="lgsend" style="margin-top:14px">Save the report</button>`, { wide: true });
  const fm = mountForm(dr.querySelector('#lgform'), x.fields.filter((q) => q.stage !== 'review' && q.kind !== 'equipment'));
  dr.querySelector('#lgsend').onclick = async (e) => {
    if (fm.check()) return;
    e.currentTarget.disabled = true;
    try {
      const out = await (await api(`${fbase()}/form-reports`, { method: 'POST', body: JSON.stringify({ formId: x.id, unitId: dr.querySelector('#lg-unit')?.value || null, answers: fm.answers(), reporterName: dr.querySelector('#lg-name').value, reporterContact: dr.querySelector('#lg-contact').value }) })).json();
      delete cache.forms; closeDrawer(true); flash(`${out.ref} saved`); location.hash = `#/forms?r=${out.id}`;
    } catch (err) { e.currentTarget.disabled = false; flash(err.message, 'bad'); }
  };
}

// ------------------------------------------------------------ Contractors (Pro): insurance, licences and inductions before they start
const C_STATE = { cleared: ['ok', 'Cleared to start'], expiring: ['warn', 'Cleared · expiring soon'], waiting: ['info', 'To check'], not_cleared: ['bad', 'Not cleared'] };
const R_STATE = { ok: ['ok', 'Approved'], soon: ['warn', 'Expiring soon'], pending: ['info', 'To check'], rejected: ['bad', 'Rejected'], expired: ['bad', 'Expired'], missing: ['bad', 'Not uploaded'] };
const cbase = () => `/org/${encodeURIComponent(orgId)}`;
const aud0 = (n) => '$' + Number(n).toLocaleString('en-AU');
let cFilter = 'all', cQ = '';
function drawContractors() {
  const d = cache.contractors, main = document.querySelector('main');
  const live = d.contractors.filter((c) => !c.archived);
  const n = (st) => live.filter((c) => c.state === st).length;
  const toCheck = live.filter((c) => c.toReview).length;
  const filters = [['all', 'All'], ['not_cleared', 'Not cleared'], ['check', 'To check'], ['expiring', 'Expiring'], ['archived', 'Archived']];
  const pick = (c) => cFilter === 'archived' ? c.archived : !c.archived && (cFilter === 'all' || (cFilter === 'check' ? c.toReview > 0 : c.state === cFilter));
  main.innerHTML = `
    <div class="page-head insp-head"><div><h1>Contractors</h1><div class="muted small">Insurance, licences and inductions checked before they start.</div></div>
      <div class="head-btns">${d.canSetUp ? `<button class="btn ghost" id="creqs">${svg('sliders', 16, 2.2)} What they need</button>` : ''}<button class="btn" id="cadd">${svg('plus', 16, 2.6)} Add a contractor</button></div></div>
    ${live.length ? `<div class="tiles insp-tiles">${[[n('cleared') + n('expiring'), 'Cleared to start', 'ok', 'all'], [n('not_cleared'), 'Not cleared', n('not_cleared') ? 'bad' : 'none', 'not_cleared'],
      [toCheck, 'To check', toCheck ? 'info' : 'none', 'check'], [n('expiring'), 'Expiring in 30 days', n('expiring') ? 'warn' : 'none', 'expiring']]
      .map(([v, l, t, f]) => `<button type="button" class="glass tile t-${t}" data-cf="${f}"><div class="n">${v}</div><div class="l">${l}</div></button>`).join('')}</div>
    <div class="chips">${filters.map(([f, l]) => `<button class="chip ${cFilter === f ? 'on' : ''}" data-cf="${f}">${l}</button>`).join('')}</div>
    <div class="tools" style="margin-top:0"><input type="search" id="cq" placeholder="Search name, trade or contact" value="${esc(cQ)}"></div>
    <section class="glass panel"><ul class="olist" id="clist"></ul></section>`
    : `<section class="glass panel insp-empty">${emptyArt('brief')}<h2>Add your first contractor</h2>
      <p class="muted">Electricians, cleaners, pool technicians, contracted coaches: anyone who works for you but isn’t staff. Each gets a private link to upload their insurance and licences, without an account. You approve them, and you both hear before anything expires.</p>
      <button class="btn" id="cadd2">${svg('plus', 16, 2.6)} Add a contractor</button></section>`}`;
  const list = () => {
    const t = cQ.toLowerCase();
    const rows = d.contractors.filter(pick).filter((c) => !t || [c.name, c.trade, c.contactName, c.email].some((v) => (v || '').toLowerCase().includes(t)));
    const el = document.getElementById('clist'); if (!el) return;
    el.innerHTML = rows.map((c) => { const [tone, word] = c.archived ? ['none', 'Archived'] : C_STATE[c.state];
      return `<li><button type="button" class="orow" data-c="${esc(c.id)}"><span class="oavatar">${esc(initialsOf(c.name))}</span>
        <div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">${esc([c.trade, c.place || 'Whole organisation'].filter(Boolean).join(' · '))}</div>
        ${!c.archived && c.missing.length ? `<div class="meta bad-text">Needs ${esc(c.missing.join(', ').toLowerCase())}</div>` : !c.archived && c.nextExpiry ? `<div class="meta">Next expiry ${dmy(c.nextExpiry)}</div>` : ''}</div>
        ${c.toReview && !c.archived ? pill('info', `${c.toReview} to check`) : ''}${pill(tone, word)}<span class="org-status-go">›</span></button></li>`; }).join('') || '<li class="muted small" style="padding:14px">No contractors match.</li>';
    for (const b of el.querySelectorAll('[data-c]')) b.onclick = () => contractorSheet(b.dataset.c);
  };
  list();
  for (const b of main.querySelectorAll('[data-cf]')) b.onclick = () => { cFilter = b.dataset.cf; main.querySelectorAll('.chip[data-cf]').forEach((x) => x.classList.toggle('on', x.dataset.cf === cFilter)); list(); };
  document.getElementById('cq')?.addEventListener('input', (e) => { cQ = e.target.value; list(); });
  for (const id of ['cadd', 'cadd2']) document.getElementById(id)?.addEventListener('click', () => contractorForm());
  document.getElementById('creqs')?.addEventListener('click', () => requirementsSheet());
  const open = new URLSearchParams(location.hash.split('?')[1] || '').get('c');
  if (open && d.contractors.some((c) => c.id === open)) contractorSheet(open);
}
const reloadContractors = async (msg) => { delete cache.contractors; if (msg) flash(msg); await render(); };

function contractorForm(x = null) {
  const d = cache.contractors;
  const trades = [...new Set([...d.trades, ...(x?.trade && !d.trades.includes(x.trade) ? [x.trade] : [])])];
  const dr = modal(`<h2>${x ? 'Edit contractor' : 'Add a contractor'}</h2>
    <form id="cf">
      <label class="field">Business name<input name="name" required maxlength="120" value="${esc(x?.name || '')}" placeholder="e.g. Bright Sparks Electrical"></label>
      <label class="field">Trade or service<select name="trade" required><option value="">Choose</option>${trades.map((t) => `<option ${x?.trade === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <span class="hint">Decides what they need, e.g. a trade licence for electricians.</span></label>
      <label class="field">Where they work<select name="unitId">${placeOptions(x?.unitId || (orgLevel() ? null : currentOrg().unitId))}</select></label>
      <label class="field">Contact name<input name="contactName" maxlength="80" value="${esc(x?.contactName || '')}" autocomplete="off"></label>
      <div class="two"><label class="field">Email<input name="email" type="email" maxlength="160" value="${esc(x?.email || '')}" autocomplete="off"></label>
        <label class="field">Phone<input name="phone" type="tel" inputmode="tel" value="${esc(x?.phone || '')}" autocomplete="off"></label></div>
      <label class="field">ABN <span class="muted">(optional)</span><input name="abn" inputmode="numeric" maxlength="14" value="${esc(x?.abn || '')}"></label>
      <label class="field">Notes <span class="muted">(only admins see these)</span><textarea name="notes" rows="2" maxlength="1000">${esc(x?.notes || '')}</textarea></label>
      ${x ? '' : '<label class="st-check" style="display:flex;gap:10px;margin-top:14px"><input type="checkbox" name="send" checked> <span>Email them their upload link now</span></label>'}
      <button class="btn block" style="margin-top:16px">${x ? 'Save' : 'Add contractor'}</button><div class="out"></div></form>`);
  const f = dr.querySelector('#cf');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const body = { name: f.name.value, trade: f.trade.value, unitId: f.unitId.value || null, contactName: f.contactName.value, email: f.email.value, phone: f.phone.value, abn: f.abn.value, notes: f.notes.value };
    if (!x) { body.sendLink = f.send.checked; if (body.sendLink && !body.email) return (dr.querySelector('.out').innerHTML = '<div class="error">Add their email to send the link, or untick it.</div>'); }
    try {
      const r = await (await api(`${cbase()}/contractors${x ? '/' + x.id : ''}`, { method: 'POST', body: JSON.stringify(body) })).json();
      closeDrawer(true); await reloadContractors(x ? 'Saved' : body.sendLink ? 'Added, and their upload link is on its way' : 'Contractor added'); contractorSheet(x ? x.id : r.id);
    } catch (e) { dr.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
}

function itemFacts(i, req) {
  if (!i) return '';
  return [req.kind === 'induction' && i.completedOn ? `Done ${dmy(i.completedOn)}` : '', i.expiresOn ? `Expires ${dmy(i.expiresOn)}` : 'No expiry', i.cover ? `${aud0(i.cover)} cover` : '',
    i.provider || '', i.reference ? `No. ${i.reference}` : ''].filter(Boolean).map(esc).join(' · ');
}
async function contractorSheet(id) {
  let x;
  try { x = await (await api(`${cbase()}/contractors/${encodeURIComponent(id)}`)).json(); } catch (e) { return flash(e.message, 'bad'); }
  const [tone, word] = x.archived ? ['none', 'Archived'] : C_STATE[x.state];
  const fileBtn = (i) => i?.hasFile ? `<a class="btn ghost sm" href="/api${cbase()}/contractor-items/${esc(i.id)}/file" target="_blank" rel="noopener">${svg('doc', 14, 2.2)} View</a>` : '';
  const reviewBox = (i) => `<div class="c-review" data-item="${esc(i.id)}"><div class="meta">Uploaded ${ago(i.createdAt)}: ${itemFacts(i, x.requirements.find((r) => r.id === i.requirementId) || {})}${i.note ? ` · “${esc(i.note)}”` : ''}</div>
    <div class="row-btns" style="justify-content:flex-start;margin-top:8px">${fileBtn(i)}<button class="btn sm" data-ok="${esc(i.id)}">${svg('ok', 14, 2.6)} Approve</button><button class="btn ghost sm" data-no="${esc(i.id)}">Reject</button></div>
    <div class="c-reject" hidden><label class="field">What’s wrong? <span class="muted">(we email this to them)</span><textarea rows="2" maxlength="600" placeholder="e.g. The certificate has expired, or the cover is under $20 million"></textarea></label>
      <button class="btn sm danger" data-send-no="${esc(i.id)}" style="margin-top:8px">Reject and ask for a new one</button></div></div>`;
  const reqRow = (r) => { const [t, w] = R_STATE[r.state];
    return `<li class="c-req"><div class="c-req-h"><div class="grow"><div class="title">${esc(r.name)}${r.minCover ? ` <span class="muted small">at least ${aud0(r.minCover)}</span>` : ''}</div>
      ${r.current && r.state !== 'pending' ? `<div class="meta">${itemFacts(r.current, r)}${r.current.source === 'org' ? ' · recorded by your team' : ''}</div>` : ''}
      ${r.state === 'rejected' && r.current?.reviewNote ? `<div class="meta bad-text">Rejected: ${esc(r.current.reviewNote)}</div>` : ''}</div>${pill(t, r.state === 'soon' && r.daysLeft !== null ? `${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} left` : w)}</div>
      ${r.state === 'pending' ? reviewBox(r.current) : r.pending ? `<div class="meta" style="margin-top:6px">A newer one is waiting:</div>${reviewBox(r.pending)}` : ''}
      ${r.state === 'pending' ? '' : `<div class="row-btns" style="justify-content:flex-start;margin-top:8px">${['ok', 'soon'].includes(r.state) ? fileBtn(r.current) : ''}<button class="btn ghost sm" data-rec="${esc(r.id)}">${svg('plus', 14, 2.4)} ${r.kind === 'induction' ? 'Record induction' : 'Add it yourself'}</button></div>`}</li>`; };
  const dr = modal(`<div class="meta">${esc([x.trade, x.place || 'Whole organisation'].filter(Boolean).join(' · '))}</div>
    <h2 style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${esc(x.name)} ${pill(tone, word)}</h2>
    <div class="c-contact small">${[x.contactName ? esc(x.contactName) : '', x.email ? `<a href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : '', x.phone ? `<a href="tel:${esc(x.phone.replace(/[^0-9+]/g, ''))}">${esc(x.phone)}</a>` : '', x.abn ? `ABN ${esc(x.abn.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4'))}` : ''].filter(Boolean).join(' · ') || '<span class="muted">No contact details</span>'}</div>
    ${x.notes ? `<p class="small muted" style="margin:6px 0 0">${esc(x.notes)}</p>` : ''}
    <div class="c-h">What they need</div>
    <ul class="c-reqs">${x.requirements.map(reqRow).join('') || '<li class="muted small">Nothing is required for their trade. Change this in What they need.</li>'}</ul>
    <div class="c-h">Their upload page</div>
    <p class="small muted" style="margin:0 0 8px">A private link where ${esc(x.contactName || x.name)} uploads certificates. No account needed. ${x.linkSentAt ? `Last emailed ${ago(x.linkSentAt)}.` : 'Not emailed yet.'}${x.lastUploadAt ? ` Last upload ${ago(x.lastUploadAt)}.` : ''}</p>
    <div class="row-btns" style="justify-content:flex-start">${x.email ? `<button class="btn sm" id="csend">${svg('bell', 14, 2.2)} Email it to them</button>` : ''}<button class="btn ghost sm" id="ccopy">Copy link</button><button class="btn ghost sm" id="cnew">New link</button></div>
    <div class="row-btns" style="justify-content:flex-start;margin-top:18px;border-top:1px solid rgba(var(--tint),.1);padding-top:14px"><button class="btn ghost sm" id="cedit">Edit details</button><button class="btn ghost sm" id="carch">${x.archived ? 'Restore' : 'Archive'}</button></div>
    ${x.history.length ? `<details class="c-hist"><summary>History (${x.history.length})</summary><ul class="olist">${x.history.map((i) => `<li class="small" style="padding:8px 0"><b>${esc(i.requirement)}</b> · ${esc(R_STATE[i.status === 'approved' ? 'ok' : i.status]?.[1] || i.status)} · ${dmy(i.createdAt)}${i.reviewedBy ? ` · ${esc(i.reviewedBy)}` : ''}${i.hasFile ? ` · <a href="/api${cbase()}/contractor-items/${esc(i.id)}/file" target="_blank" rel="noopener">file</a>` : ''}</li>`).join('')}</ul></details>` : ''}`, { wide: true });
  const again = async (msg) => { flash(msg); delete cache.contractors; await load('contractors'); if (document.querySelector('main h1')?.textContent === 'Contractors') drawContractors(); contractorSheet(id); };
  const review = async (itemId, decision, note) => {
    try { await api(`${cbase()}/contractor-items/${encodeURIComponent(itemId)}/review`, { method: 'POST', body: JSON.stringify({ decision, note }) }); await again(decision === 'approve' ? 'Approved' : 'Rejected, and we’ve asked them for a new one'); }
    catch (e) { flash(e.message, 'bad'); }
  };
  for (const b of dr.querySelectorAll('[data-ok]')) b.onclick = () => review(b.dataset.ok, 'approve');
  for (const b of dr.querySelectorAll('[data-no]')) b.onclick = () => { const box = b.closest('.c-review').querySelector('.c-reject'); box.hidden = false; box.querySelector('textarea').focus(); };
  for (const b of dr.querySelectorAll('[data-send-no]')) b.onclick = () => review(b.dataset.sendNo, 'reject', b.closest('.c-reject').querySelector('textarea').value);
  for (const b of dr.querySelectorAll('[data-rec]')) b.onclick = () => recordItemForm(x, x.requirements.find((r) => r.id === b.dataset.rec));
  dr.querySelector('#csend')?.addEventListener('click', async (e) => { e.target.disabled = true; try { await api(`${cbase()}/contractors/${x.id}/send-link`, { method: 'POST', body: '{}' }); await again(`Upload link emailed to ${x.email}`); } catch (err) { flash(err.message, 'bad'); e.target.disabled = false; } });
  dr.querySelector('#ccopy').onclick = async () => { try { await navigator.clipboard.writeText(x.uploadUrl); flash('Link copied'); } catch { prompt('Copy this link', x.uploadUrl); } };
  dr.querySelector('#cnew').onclick = async () => {
    if (!(await confirmBox('Make a new link?', 'The old link stops working straight away. Use this if the link was shared with the wrong person. Then email them the new one.', 'Make a new link'))) return contractorSheet(id);
    await api(`${cbase()}/contractors/${x.id}/new-link`, { method: 'POST', body: '{}' }); await again('New link made: email it to them');
  };
  dr.querySelector('#cedit').onclick = () => contractorForm(x);
  dr.querySelector('#carch').onclick = async () => { await api(`${cbase()}/contractors/${x.id}/archive`, { method: 'POST', body: JSON.stringify({ archived: !x.archived }) }); closeDrawer(true); await reloadContractors(x.archived ? 'Restored' : 'Archived'); };
}

// An admin adds an item themselves (approved straight away): the induction they ran, or a certificate emailed to them
function recordItemForm(c, r) {
  const ind = r.kind === 'induction', ins = r.kind === 'insurance';
  const dr = modal(`<div class="meta">${esc(c.name)}</div><h2>${ind ? 'Record their induction' : `Add ${esc(r.name.toLowerCase())}`}</h2>
    <p class="small muted">It counts as approved, with your name on it.</p>
    <form id="rif">${ind ? `<label class="field">Date it was done<input type="date" name="completedOn" required max="${new Date().toISOString().slice(0, 10)}"></label>
      <label class="field">Expires <span class="muted">${r.validMonths ? `(leave blank for ${r.validMonths} months)` : '(optional)'}</span><input type="date" name="expiresOn"></label>`
      : `<label class="field">${ins ? 'Policy ends' : 'Expires'}<input type="date" name="expiresOn" required></label>`}
      ${ins ? `<label class="field">Amount covered ($)<input name="cover" inputmode="numeric" placeholder="${r.minCover || 20000000}"></label><label class="field">Insurer<input name="provider" maxlength="100"></label>` : ''}
      ${ind ? '' : `<label class="field">${ins ? 'Policy number' : 'Licence number'}<input name="reference" maxlength="100"></label>`}
      <label class="field">${ind ? 'Sign-off sheet or certificate (optional)' : 'Certificate (PDF or photo)'}<input type="file" name="file" accept="application/pdf,image/jpeg,image/png" ${ind ? '' : 'required'}></label>
      <button class="btn block" style="margin-top:14px">Save</button><div class="out"></div></form>`);
  const f = dr.querySelector('#rif');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = new FormData(f); fd.set('requirementId', r.id);
    if (!f.file.files.length) fd.delete('file');
    const btn = f.querySelector('button'); btn.disabled = true;
    const res = await fetch(`/api${cbase()}/contractors/${encodeURIComponent(c.id)}/items`, { method: 'POST', body: fd, credentials: 'same-origin' });
    if (!res.ok) { btn.disabled = false; return (dr.querySelector('.out').innerHTML = `<div class="error">${esc((await res.json().catch(() => ({}))).error || 'Couldn’t save')}</div>`); }
    flash('Saved'); delete cache.contractors; await load('contractors'); drawContractors(); contractorSheet(c.id);
  };
}

// What every contractor needs (organisation admins)
function requirementsSheet() {
  const d = cache.contractors;
  const dr = modal(`<h2>What contractors need</h2><p class="small muted">A contractor is cleared to start when everything here that applies to their trade is approved and current.</p>
    <ul class="olist">${d.requirements.map((r) => `<li class="arow" style="padding:10px 0"><div class="grow"><div class="title">${esc(r.name)}${r.active ? '' : ' <span class="muted small">(off)</span>'}</div>
      <div class="meta">${esc([r.kindName, r.minCover ? `at least ${aud0(r.minCover)}` : '', r.validMonths ? `lasts ${r.validMonths} months` : '', r.trades.length ? `only ${r.trades.join(', ')}` : 'every contractor'].filter(Boolean).join(' · '))}</div></div>
      <button class="btn ghost sm" data-er="${esc(r.id)}">Edit</button></li>`).join('')}</ul>
    <button class="btn block" id="addreq" style="margin-top:12px">${svg('plus', 16, 2.6)} Add a requirement</button>`);
  dr.querySelector('#addreq').onclick = () => requirementForm();
  for (const b of dr.querySelectorAll('[data-er]')) b.onclick = () => requirementForm(d.requirements.find((r) => r.id === b.dataset.er));
}
function requirementForm(r = null) {
  const d = cache.contractors;
  let kind = r?.kind || 'insurance';
  const dr = modal(`<h2>${r ? 'Edit requirement' : 'Add a requirement'}</h2>
    <form id="rqf"><div class="field"><span>Kind</span><div class="seg-theme wrap" role="group">${Object.entries(d.kinds).map(([k, l]) => `<button type="button" data-k="${k}" class="${kind === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div></div>
      <label class="field">Name<input name="name" required maxlength="100" value="${esc(r?.name || '')}" placeholder="e.g. Public liability insurance"></label>
      <label class="field">What they should upload <span class="muted">(optional)</span><textarea name="description" rows="2" maxlength="600">${esc(r?.description || '')}</textarea></label>
      <label class="field" data-only="insurance">Least cover accepted ($) <span class="muted">(optional)</span><input name="minCover" inputmode="numeric" value="${esc(r?.minCover || '')}" placeholder="20000000"></label>
      <label class="field" data-only="induction">Lasts how many months <span class="muted">(optional)</span><input name="validMonths" type="number" min="1" max="120" value="${esc(r?.validMonths || '')}" placeholder="12"></label>
      <div class="field"><span>Who needs it</span><label class="st-check" style="display:flex;gap:8px"><input type="checkbox" name="all" ${!r || !r.trades.length ? 'checked' : ''}> Every contractor</label>
        <div class="c-trades" ${!r || !r.trades.length ? 'hidden' : ''}>${d.trades.map((t) => `<label class="st-check" style="display:flex;gap:8px"><input type="checkbox" name="trade" value="${esc(t)}" ${r?.trades.includes(t) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div></div>
      <button class="btn block" style="margin-top:14px">Save</button>
      ${r ? `<button type="button" class="btn ghost block" id="rqoff" style="margin-top:8px">${r.active ? 'Turn off' : 'Turn back on'}</button>` : ''}<div class="out"></div></form>`);
  const f = dr.querySelector('#rqf');
  const showKind = () => { for (const el of f.querySelectorAll('[data-only]')) el.hidden = el.dataset.only !== kind; for (const b of f.querySelectorAll('[data-k]')) b.classList.toggle('on', b.dataset.k === kind); };
  for (const b of f.querySelectorAll('[data-k]')) b.onclick = () => { kind = b.dataset.k; showKind(); };
  showKind();
  f.all.onchange = () => { f.querySelector('.c-trades').hidden = f.all.checked; };
  const done = async (msg) => { delete cache.contractors; await load('contractors'); drawContractors(); flash(msg); requirementsSheet(); };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const trades = f.all.checked ? [] : [...f.querySelectorAll('[name=trade]:checked')].map((x) => x.value);
    if (!f.all.checked && !trades.length) return (dr.querySelector('.out').innerHTML = '<div class="error">Tick at least one trade, or Every contractor.</div>');
    try { await api(`${cbase()}/contractor-requirements${r ? '/' + r.id : ''}`, { method: 'POST', body: JSON.stringify({ kind, name: f.name.value, description: f.description.value, minCover: f.minCover.value, validMonths: f.validMonths.value, trades }) }); await done('Saved'); }
    catch (e) { dr.querySelector('.out').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  dr.querySelector('#rqoff')?.addEventListener('click', async () => { await api(`${cbase()}/contractor-requirements/${r.id}`, { method: 'POST', body: JSON.stringify({ active: !r.active }) }); await done(r.active ? 'Turned off' : 'Turned back on'); });
}
