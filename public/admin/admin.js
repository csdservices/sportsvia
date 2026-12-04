import { openViewer } from '../viewer.js';
// SportsVIA admin portal: the verification queue, Blue Card notices, qualification requests,
// organisations and system settings, for SportsVIA staff.
const root = document.getElementById('org');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BC_CHECKER = 'https://www.qld.gov.au/law/laws-regulated-industries-and-accountability/queensland-laws-and-regulations/regulated-industries-and-licensing/blue-card/organisations/valid';

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts, headers: opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {} });
  if (res.status === 401) { location.href = '/#/login'; throw new Error('Please sign in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

// ------------------------------------------------------------ shared bits
const ICON = {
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

// ------------------------------------------------------------ start
let me = null;
let data = { queue: null, notices: null, requests: null, orgs: null };
let current = null; // record id open in the queue
start();
async function start() {
  try { me = await api('/me'); } catch { return; }
  // Two-step sign-in happens in the passport app, then comes back here
  if (me.person.adminStep) { location.href = '/#/admin'; return; }
  if (!me.person.isAdmin) {
    root.innerHTML = `<div class="glass soon-card" style="margin:60px auto;max-width:480px"><h1 style="margin-top:0">SportsVIA staff only</h1>
      <p class="muted">This is where SportsVIA checks qualifications. Your account doesn’t have access.</p><a class="btn" href="/">Go to my passport</a></div>`;
    return;
  }
  window.addEventListener('hashchange', render);
  document.addEventListener('keydown', keys);
  render();
}

const NAV = [['queue', 'Verification queue'], ['notices', 'Blue Card notices'], ['requests', 'Qualification requests'], ['orgs', 'Organisations'], ['system', 'System']];
function shell(content, active) {
  const n = { queue: data.queue?.length, notices: data.notices?.filter((x) => x.open).length, requests: data.requests?.filter((x) => x.status === 'open').length };
  root.innerHTML = `
    <aside class="glass side" aria-label="Admin menu">
      <div class="brand org-brand"><span class="org-mono sv">SV</span><div><div class="org-name">SportsVIA admin</div><div class="meta">${esc(me.person.givenName || '')} · verifier</div></div></div>
      <nav class="navlist" aria-label="Sections">${NAV.map(([id, label]) => `<a class="nav ${id === active ? 'on' : ''}" href="#/${id}">${label}${n[id] ? `<span class="badge-n">${n[id]}</span>` : ''}</a>`).join('')}
        <a class="nav" href="/#/catalogue">Qualification list ${svg('ext', 13)}</a>
        <a class="nav" href="/org/?org=demo#/overview">Demo organisation ${svg('ext', 13)}</a></nav>
      <a class="exit-org" href="/"><span class="exit-ic">${svg('exit', 18)}</span><span><b>Exit admin</b><small>Go back to my passport</small></span></a>
      <div class="small" style="color:var(--faint);padding:6px 12px 0" id="ver"></div>
    </aside>
    <main class="content">${content}</main>`;
  root.querySelector('.navlist a.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  fetch('/api/config').then((r) => r.json()).then((c) => { const v = document.getElementById('ver'); if (v) v.textContent = `v${c.version}`; }).catch(() => {});
}
const main = () => document.querySelector('main');

async function render() {
  const [page, qs] = (location.hash.replace(/^#\//, '') || 'queue').split('?');
  if (!NAV.some(([id]) => id === page)) { location.hash = '#/queue'; return; }
  if (!data.queue) shell('<div class="spinner"></div>', page);
  try {
    // Counts for the menu, then the page
    [data.queue, data.notices, data.requests] = await Promise.all([api('/admin/queue'), api('/admin/bluecard-notices'), api('/admin/qualification-requests')]);
    shell('', page);
    if (me.person.twoStepProblem) main().insertAdjacentHTML('afterbegin', `<div class="error"><strong>Two-step sign-in can’t start yet.</strong> The ID_SECRET setting in Cloudflare is missing or shorter than 20 characters, so admin access isn’t protected by a code. Set ID_SECRET (Workers → sportsvia → Settings → Variables and secrets, type Secret) to a long random value, then sign in again to set up your authenticator.</div>`);
    if (page === 'queue') return drawQueue(new URLSearchParams(qs || '').get('r'));
    if (page === 'notices') return drawNotices();
    if (page === 'requests') return drawRequests();
    if (page === 'orgs') return drawOrgs();
    if (page === 'system') return drawSystem();
  } catch (e) { main().innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

// ------------------------------------------------------------ verification queue
let qfilter = 'all';
const isBlueCard = (r) => r.wwcc_state === 'QLD';
const differs = (r) => (r.autoRead?.flags?.length || 0) + (r.autoRead?.differences?.length || 0) > 0;
const FILTERS = [['all', 'All', () => true], ['bluecard', 'Blue Cards', isBlueCard], ['updates', 'Updates', (r) => !!r.replaces_id], ['flagged', 'Read differs', differs], ['old', 'Over 2 days', (r) => Date.now() - when(r.created_at) > 2 * 864e5]];

function drawQueue(openId) {
  const q = data.queue;
  const list = q.filter(FILTERS.find((f) => f[0] === qfilter)[2]);
  if (openId && !q.some((r) => r.id === openId)) openId = null;
  current = openId || (window.matchMedia('(min-width: 1100px)').matches ? list[0]?.id : null) || null;
  const oldest = q[0];
  main().innerHTML = `
    <div class="page-head"><h1>Verification queue</h1>
      <span class="muted small">${q.length ? `${q.length} waiting · oldest ${ago(oldest.created_at)}` : 'Nothing waiting'}</span>
      <span class="grow"></span><span class="small muted keys-hint">Keys: <kbd>J</kbd>/<kbd>K</kbd> next/previous · <kbd>V</kbd> verify</span></div>
    ${q.length ? `<div class="qfilters" role="tablist">${FILTERS.map(([id, label, fn]) => { const n = q.filter(fn).length; return `<button class="qf ${qfilter === id ? 'on' : ''}" data-f="${id}" ${!n && id !== 'all' ? 'disabled' : ''}>${label} <span>${n}</span></button>`; }).join('')}</div>` : ''}
    <div class="qsplit ${current ? 'has-open' : ''}">
      <div class="qlist glass">${list.map((r) => `<button class="qitem ${r.id === current ? 'on' : ''}" data-r="${esc(r.id)}">
          <div class="qi-top"><b>${esc(r.given_name)} ${esc(r.family_name)}</b><span class="meta">${ago(r.created_at)}</span></div>
          <div class="qi-q">${esc(r.qual_name)}</div>
          <div class="qi-tags">${isBlueCard(r) ? '<span class="tag bc">Blue Card</span>' : ''}${r.replaces_id ? '<span class="tag">Update</span>' : ''}${differs(r) ? '<span class="tag warn">Read differs</span>' : ''}${r.earlierRejections.length ? '<span class="tag">Tried before</span>' : ''}${r.documents.length ? '' : '<span class="tag bad">No file</span>'}</div>
        </button>`).join('') || `<div class="qempty">${q.length ? 'Nothing in this filter.' : `${svg('ok', 28, 3)}<b>All caught up</b><span class="small muted">New submissions appear here.</span>`}</div>`}</div>
      <div class="qreview" id="qreview">${current ? reviewHtml(q.find((r) => r.id === current)) : q.length ? '<div class="glass qpick muted">Choose a submission to review.</div>' : ''}</div>
    </div>`;
  for (const b of main().querySelectorAll('[data-f]')) b.onclick = () => { qfilter = b.dataset.f; drawQueue(); };
  for (const b of main().querySelectorAll('[data-r]')) b.onclick = () => openRecord(b.dataset.r);
  if (current) bindReview(q.find((r) => r.id === current));
}
function openRecord(id) {
  history.replaceState(null, '', `#/queue?r=${encodeURIComponent(id)}`);
  drawQueue(id);
  if (!window.matchMedia('(min-width: 1100px)').matches) window.scrollTo(0, 0);
}

// The review: the document beside what was entered and what was read from it
function reviewHtml(r) {
  const a = r.autoRead?.fields || {};
  const name = `${r.given_name} ${r.family_name}`.trim();
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cmp = (entered, read) => (!read ? '' : !entered ? 'warn' : norm(entered) === norm(read) || norm(read).includes(norm(entered)) || norm(entered).includes(norm(read)) ? 'ok' : 'bad');
  const rows = [
    ['Name', esc(name), a.holderName, cmp(name, a.holderName)],
    ['Qualification', esc(r.qual_name), a.qualification, a.qualification ? '' : ''],
    ['Number', r.licence_number ? esc(r.licence_number) : '<span class="muted">—</span>', a.number, cmp(r.licence_number, a.number)],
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
        <div class="meta">${r.orgs.length ? esc(r.orgs.join(', ')) : 'Not in an organisation yet'}</div></div>
      <div class="qwhen"><div class="small muted">Submitted</div><b>${esc(when(r.created_at).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</b><div class="small muted">${ago(r.created_at)} ago</div></div></div>
    <div class="qqual"><h2>${esc(r.qual_name)}</h2>
      <div class="small muted">Evidence needed: ${esc(r.evidence)}${r.evidence_documents > 1 ? ` (${r.evidence_documents} files)` : ''}</div></div>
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
        ${isBlueCard(r) ? `<label class="check vc"><input type="checkbox" name="vc"><span>I checked this card on the <a href="${BC_CHECKER}" target="_blank" rel="noopener">Blue Card Services validity checker</a> and it’s valid</span></label>` : ''}
      </div>
    </div>
    <div class="qdecide">
      <label class="field" style="margin:0">Note to ${esc(r.given_name)} <span class="hint">required if not accepted</span><textarea name="note" rows="2" maxlength="500"></textarea></label>
      <div class="replies" role="group" aria-label="Standard replies">${REVIEW_REPLIES.map((t) => `<button type="button" class="reply" data-reply="${esc(t)}">${esc(t.split('.')[0])}</button>`).join('')}</div>
      <div class="qbtns"><button class="btn danger" value="rejected">Not accepted</button>
        ${r.allows_provisional ? '<button class="btn ghost" value="provisional" title="Accept provisionally">Provisional</button>' : ''}
        <span class="grow"></span><button class="btn qverify" value="verified">${svg('ok', 16, 3)} Verify</button></div>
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

async function decide(r, decision) {
  const f = document.getElementById('qform');
  const out = f.querySelector('.out');
  if (decision === 'rejected' && !f.note.value.trim()) { out.innerHTML = '<div class="error">Say why it wasn’t accepted (tap a standard reply or write your own) so they can fix it.</div>'; f.note.focus(); return; }
  for (const b of f.querySelectorAll('.qbtns .btn')) b.disabled = true;
  try {
    await api(`/admin/records/${r.id}/review`, { method: 'POST', body: JSON.stringify({ decision, note: f.note.value, issue_date: f.issue_date.value, expiry_date: f.expiry_date.value, validityChecked: !!f.vc?.checked }) });
    flash({ verified: `Verified ${r.given_name}’s ${r.qual_name}`, provisional: 'Accepted provisionally', rejected: 'Marked as not accepted' }[decision], decision === 'rejected' ? 'none' : 'ok');
    // Move straight on to the next one
    const list = data.queue.filter(FILTERS.find((x) => x[0] === qfilter)[2]);
    const i = list.findIndex((x) => x.id === r.id);
    const next = list[i + 1] || list[i - 1];
    data.queue = data.queue.filter((x) => x.id !== r.id);
    history.replaceState(null, '', next && next.id !== r.id ? `#/queue?r=${encodeURIComponent(next.id)}` : '#/queue');
    shell('', 'queue');
    drawQueue(next && next.id !== r.id ? next.id : null);
  } catch (e) {
    out.innerHTML = `<div class="error">${esc(e.message)}</div>`;
    for (const b of f.querySelectorAll('.qbtns .btn')) b.disabled = false;
  }
}

// Keyboard: J/K to move through the list, V to verify
function keys(e) {
  if (!location.hash.startsWith('#/queue') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input, textarea, select') || document.querySelector('.drawer-back, .viewer')) return;
  const list = data.queue?.filter(FILTERS.find((x) => x[0] === qfilter)[2]) || [];
  const i = list.findIndex((x) => x.id === current);
  if (e.key === 'j' || e.key === 'k') {
    const n = list[e.key === 'j' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1)];
    if (n) { openRecord(n.id); document.querySelector(`.qitem[data-r="${CSS.escape(n.id)}"]`)?.scrollIntoView({ block: 'nearest' }); }
  }
  if (e.key === 'v' && current) { e.preventDefault(); decide(list[i], 'verified'); }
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
      <a class="btn sm" href="/#/catalogue?new=1&req=${encodeURIComponent(q.id)}">Add to the list</a></div>` : ''}</li>`;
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
      ${orgs.map((o) => `<tr><td><div class="title">${esc(o.name)}</div></td><td>${o.members}</td><td>${o.roles}</td><td class="hide-sm">${o.owners ? esc(o.owners) : '<span class="muted">No owner yet</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">None yet.</td></tr>'}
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
async function drawSystem() {
  main().innerHTML += `<div class="page-head"><h1>System</h1></div>
    <div class="cols">
      <section class="glass panel"><h2>Demo organisation</h2>
        <p class="small muted">Sunny Days Swim School: 15 made-up people in every situation. Never emailed; they can’t sign in.</p>
        <div class="row-btns" style="justify-content:flex-start"><button class="btn ghost" id="demoreset">Reset demo</button><a class="btn" href="/org/?org=demo#/overview">Open demo</a></div></section>
      <section class="glass panel"><h2>Pilot testers</h2>
        <p class="small muted">While sign-in links are shown on screen, only these email addresses can sign in.</p>
        <ul class="alist" id="pilotlist"><li class="muted small">Loading…</li></ul>
        <form id="pilotadd" class="inline-form"><input type="email" name="email" required placeholder="tester@example.com" aria-label="Email address"><button class="btn sm">Add</button></form></section>
    </div>
    <section class="glass panel" style="margin-top:16px"><div class="todo-head"><h2>Emails</h2><button class="btn ghost sm" id="runrem">Run today’s reminders now</button></div>
      <p class="small muted" id="emailstate">Loading…</p><ul class="alist" id="emaillist"></ul></section>`;
  const drawPilot = async () => {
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
    if (!(await confirmBox('Reset the demo?', 'This wipes Sunny Days Swim School and rebuilds it with the same 15 made-up people. You become its owner. Real organisations aren’t touched.', 'Reset demo'))) return;
    b.disabled = true; b.textContent = 'Resetting…';
    try { const r = await api('/admin/demo/reset', { method: 'POST', body: '{}' }); flash(`Demo reset: ${r.people} people, ${r.invited} invited`); } catch (x) { flash(x.message, 'bad'); }
    b.disabled = false; b.textContent = 'Reset demo';
  };
}
