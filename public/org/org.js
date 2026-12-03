// SportsVIA organisation app: overview, members, approvals and reports.
const root = document.getElementById('org');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const check = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts, headers: opts.body ? { 'content-type': 'application/json' } : {} });
  if (res.status === 401) { location.href = '/#/login'; throw new Error('Please sign in'); }
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Something went wrong'); }
  return res;
}

let orgs = [], orgId = null, options = null;
const sel = { people: new Set(), quals: new Set() };
const filter = { text: '', status: 'active', role: '' };

start();
async function start() {
  try {
    orgs = await (await api('/my-organisations')).json();
  } catch (e) { return; }
  if (!orgs.length) {
    root.innerHTML = `<div class="glass soon-card" style="margin:60px auto;max-width:480px"><h1 style="margin-top:0">No organisation access</h1>
      <p class="muted">Your account isn’t linked to an organisation’s team yet. Ask your organisation’s owner, or SportsVIA, to give you access.</p>
      <a class="btn" href="/">Go to my passport</a></div>`;
    return;
  }
  orgId = localStorage.getItem('sv_org') && orgs.some((o) => o.id === localStorage.getItem('sv_org')) ? localStorage.getItem('sv_org') : orgs[0].id;
  window.addEventListener('hashchange', render);
  render();
}

function shell(content, active) {
  const nav = [['overview', 'Overview'], ['members', 'Members'], ['approvals', 'Approvals'], ['reports', 'Reports']];
  root.innerHTML = `
    <aside class="glass side" aria-label="Organisation menu">
      <div class="brand"><span>${check}</span>SportsVIA</div>
      ${orgs.length > 1 ? `<label class="sr" for="orgsel">Organisation</label><select id="orgsel">${orgs.map((o) => `<option value="${esc(o.id)}" ${o.id === orgId ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`
        : `<div style="padding:4px 8px 14px;font-weight:700">${esc(orgs[0].name)}</div>`}
      ${nav.map(([id, label]) => `<a class="nav ${id === active ? 'on' : ''}" href="#/${id}">${label}${id === 'approvals' && cache.approvals?.waiting.length ? `<span class="badge-n">${cache.approvals.waiting.length}</span>` : ''}</a>`).join('')}
      <a class="nav" href="/" style="margin-top:16px">My passport</a>
      <div class="small" style="color:var(--faint);padding:14px 12px 0" id="ver"></div>
    </aside>
    <main class="content">${content}</main>`;
  fetch('/api/config').then((r) => r.json()).then((c) => { const v = document.getElementById('ver'); if (v) v.textContent = `SportsVIA for organisations · v${c.version}`; }).catch(() => {});
  const os = document.getElementById('orgsel');
  if (os) os.onchange = () => { orgId = os.value; localStorage.setItem('sv_org', orgId); options = null; cache = {}; sel.people.clear(); sel.quals.clear(); render(); };
}

let cache = {};
const myRole = () => orgs.find((o) => o.id === orgId)?.role;
const canManage = () => ['owner', 'admin'].includes(myRole());
async function load(what) {
  if (!cache[what]) cache[what] = await (await api(`/org/${encodeURIComponent(orgId)}/${what}`)).json();
  return cache[what];
}
const fresh = () => { cache = {}; options = null; };

async function render() {
  closeDrawer();
  const page = (location.hash.slice(2) || 'overview').split('?')[0];
  if (!['overview', 'members', 'approvals', 'reports'].includes(page)) { location.hash = '#/overview'; return; }
  shell('<div class="spinner"></div>', page);
  try {
    if (page === 'reports') {
      if (!options) options = await (await api(`/org/${encodeURIComponent(orgId)}/report-options`)).json();
      load('approvals').then(() => shell(document.querySelector('main').innerHTML, page)).catch(() => {});
      return drawReports();
    }
    const [members, approvals] = await Promise.all([load('members'), load('approvals')]);
    shell('', page);
    if (page === 'overview') drawOverview(members, approvals);
    if (page === 'members') { await load('positions'); drawMembers(members); }
    if (page === 'approvals') drawApprovals(approvals);
  } catch (e) { document.querySelector('main').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

// ------------------------------------------------------------ shared bits
const ICON = {
  ok: '<path d="m5 12 5 5 9-10"/>', bad: '<path d="M6 6l12 12M18 6 6 18"/>', warn: '<path d="M12 7v6M12 17h.01"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const svg = (n, size = 16, sw = 2.4) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const pill = (tone, text) => `<span class="opill ${tone}">${esc(text)}</span>`;
const dmy = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const OVERALL = {
  cleared: ['ok', 'Cleared'], cleared_due_soon: ['warn', 'Cleared · due soon'], not_cleared: ['bad', 'Not cleared'],
  partly_cleared: ['warn', 'Partly cleared'], no_roles: ['none', 'No role yet'],
};
const ROLE = { cleared: ['ok', 'Cleared'], cleared_due_soon: ['warn', 'Due soon'], not_cleared: ['bad', 'Not cleared'] };
function reqText(q) {
  const w = q.pendingWith === 'organisation' ? 'waiting for your approval' : q.pendingWith === 'sportsvia' ? 'SportsVIA is checking' : q.pendingWith === 'both' ? 'waiting for you and SportsVIA' : 'being checked';
  return {
    missing: 'not provided', expired: 'expired', incomplete: 'details missing', pending: w, expiring: 'expires soon', grace: 'in grace period',
    due_after_start: q.dueBy ? `due by ${dmy(q.dueBy)}` : 'due after starting', provisional: 'provisional', met: 'current', manual_check: 'check manually',
  }[q.result] || q.result;
}
function modal(html, { wide = false } = {}) {
  closeDrawer();
  const wrap = document.createElement('div');
  wrap.className = 'drawer-back'; wrap.id = 'drawer';
  wrap.innerHTML = `<aside class="drawer glass ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="x" aria-label="Close">${svg('x', 20)}</button>${html}</aside>`;
  wrap.onclick = (e) => { if (e.target === wrap) closeDrawer(); };
  wrap.querySelector('.x').onclick = closeDrawer;
  document.body.appendChild(wrap);
  document.addEventListener('keydown', escClose);
  return wrap.querySelector('.drawer');
}
function escClose(e) { if (e.key === 'Escape') closeDrawer(); }
function closeDrawer() { document.getElementById('drawer')?.remove(); document.removeEventListener('keydown', escClose); }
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
function flash(text, tone = 'ok') {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div'); t.className = `toast ${tone}`; t.setAttribute('role', 'status'); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3100);
}

// ------------------------------------------------------------ overview
function drawOverview(members, approvals) {
  const active = members.filter((m) => m.status === 'active'), invited = members.filter((m) => m.status === 'invited');
  const notCleared = active.filter((m) => m.overall === 'not_cleared' || m.overall === 'partly_cleared');
  const cleared = active.filter((m) => m.overall === 'cleared' || m.overall === 'cleared_due_soon');
  const dueSoon = active.filter((m) => m.overall === 'cleared_due_soon');
  const tile = (n, label, tone, href) => `<a class="glass tile ${tone}" href="${href}"><div class="n">${n}</div><div class="l">${esc(label)}</div></a>`;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Overview</h1><span class="muted small">${esc(orgs.find((o) => o.id === orgId)?.name || '')} · as of today</span></div>
    <div class="tiles">
      ${tile(cleared.length, 'Cleared', 'ok', '#/members')}
      ${tile(notCleared.length, 'Not cleared', notCleared.length ? 'bad' : 'none', '#/members')}
      ${tile(approvals.waiting.length, 'Waiting for your approval', approvals.waiting.length ? 'warn' : 'none', '#/approvals')}
      ${tile(invited.length, 'Invitations not yet accepted', 'none', '#/members')}
    </div>
    <div class="cols" style="margin-top:16px">
      <section class="glass panel"><h2>Not cleared</h2>
        ${notCleared.length ? `<ul class="olist">${notCleared.map((m) => `<li><button class="orow" data-m="${esc(m.membershipId)}"><div class="grow"><div class="title">${esc(m.name)}</div>
          <div class="meta">${esc(m.roles.filter((r) => r.status === 'not_cleared').map((r) => `${r.positionName}: ${r.blocking.map((q) => `${q.label} ${reqText(q)}`).join('; ')}`).join(' · '))}</div></div>${pill('bad', 'Not cleared')}</button></li>`).join('')}</ul>`
          : `<p class="muted small">Everyone with a role is cleared.</p>`}
      </section>
      <section class="glass panel"><h2>Due soon</h2>
        ${dueSoon.length ? `<ul class="olist">${dueSoon.map((m) => `<li><button class="orow" data-m="${esc(m.membershipId)}"><div class="grow"><div class="title">${esc(m.name)}</div>
          <div class="meta">${esc(m.roles.flatMap((r) => r.requirements.filter((q) => q.level === 'mandatory' && ['expiring', 'grace', 'due_after_start'].includes(q.result)).map((q) => `${q.label} ${reqText(q)}`)).join(' · '))}</div></div>${pill('warn', 'Due soon')}</button></li>`).join('')}</ul>`
          : `<p class="muted small">Nothing expiring in the next 30 days.</p>`}
      </section>
    </div>
    ${approvals.waiting.length ? `<a class="glass summary" href="#/approvals" style="color:inherit"><div class="grow"><div class="big">${approvals.waiting.length} qualification${approvals.waiting.length === 1 ? '' : 's'} waiting for your approval</div>
      <div class="small muted">Someone is only cleared once SportsVIA has verified a qualification and you have approved it.</div></div><span class="btn">Review now</span></a>` : ''}`;
  bindMemberButtons(members);
}

// ------------------------------------------------------------ members
const mfilter = { text: '', status: 'all' };
function drawMembers(members) {
  const t = mfilter.text.toLowerCase();
  const list = members.filter((m) => (!t || (m.name || '').toLowerCase().includes(t) || m.email.includes(t) || (m.roles || []).some((r) => r.positionName.toLowerCase().includes(t)))
    && (mfilter.status === 'all' || (mfilter.status === 'invited' ? m.status === 'invited' : mfilter.status === 'not' ? ['not_cleared', 'partly_cleared'].includes(m.overall) : ['cleared', 'cleared_due_soon'].includes(m.overall))));
  const main = document.querySelector('main');
  main.innerHTML = `
    <div class="page-head"><h1>Members</h1>${canManage() ? '<button class="btn" id="invite">Invite someone</button>' : ''}</div>
    <div class="tools" style="margin-top:0">
      <input type="search" id="mtext" placeholder="Search name, email or role" value="${esc(mfilter.text)}" aria-label="Search members">
      <select id="mstatus" aria-label="Show">
        ${[['all', 'Everyone'], ['not', 'Not cleared'], ['ok', 'Cleared'], ['invited', 'Invited']].map(([v, l]) => `<option value="${v}" ${mfilter.status === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </div>
    <section class="glass panel" style="padding:6px 8px">
      <table class="otable"><thead><tr><th>Name</th><th>Roles</th><th>Status</th><th class="hide-sm">Contact</th></tr></thead><tbody>
      ${list.map((m) => {
        const [tone, label] = m.status === 'invited' ? ['info', 'Invited'] : OVERALL[m.overall] || ['none', m.overall];
        return `<tr data-m="${esc(m.membershipId)}" tabindex="0"><td><div class="title">${esc(m.name || m.email)}</div>${m.publicId ? `<div class="meta">${esc(m.publicId)}</div>` : ''}</td>
          <td>${m.status === 'invited' ? '<span class="meta">Waiting for them to accept</span>' : (m.roles.filter((r) => !r.ended).map((r) => `<div class="rl"><span class="dot ${ROLE[r.status][0]}"></span>${esc(r.positionName)}</div>`).join('') || '<span class="meta">No role</span>')}</td>
          <td>${pill(tone, label)}</td><td class="hide-sm"><div class="meta">${esc(m.email)}</div>${m.phone ? `<div class="meta">${esc(m.phone)}</div>` : ''}</td></tr>`;
      }).join('') || `<tr><td colspan="4" class="muted small" style="padding:18px">${members.length ? 'No one matches.' : 'No members yet. Invite someone to get started.'}</td></tr>`}
      </tbody></table>
    </section>`;
  const mt = document.getElementById('mtext');
  mt.oninput = () => { mfilter.text = mt.value; const pos = mt.selectionStart; drawMembers(members); const n = document.getElementById('mtext'); n.focus(); n.setSelectionRange(pos, pos); };
  document.getElementById('mstatus').onchange = (e) => { mfilter.status = e.target.value; drawMembers(members); };
  document.getElementById('invite')?.addEventListener('click', inviteForm);
  for (const tr of main.querySelectorAll('tr[data-m]')) {
    const open = () => memberDrawer(members.find((m) => m.membershipId === tr.dataset.m));
    tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter') open(); };
  }
}
function bindMemberButtons(members) {
  for (const b of document.querySelectorAll('[data-m]')) b.onclick = () => memberDrawer(members.find((m) => m.membershipId === b.dataset.m));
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
function inviteForm() {
  const d = modal(`<h2>Invite someone</h2>
    <p class="muted small">They’ll see the invitation in their SportsVIA Passport and choose whether to accept. Once they do, you’ll see the qualifications their roles need.</p>
    <form id="inv">
      <label class="field">Email address<input type="email" name="email" required autocomplete="off" placeholder="name@example.com"></label>
      <div class="label" style="margin-top:16px">Roles</div>${positionPicker(cache.positions)}
      <button class="btn block" style="margin-top:16px">Send invitation</button><div id="iout"></div>
    </form>`);
  bindPicker(d);
  const f = d.querySelector('#inv');
  f.email.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const positionIds = [...f.querySelectorAll('.opt input:checked')].map((c) => c.value);
    try {
      await api(`/org/${encodeURIComponent(orgId)}/invitations`, { method: 'POST', body: JSON.stringify({ email: f.email.value, positionIds }) });
      fresh(); flash(`Invitation sent to ${f.email.value.trim().toLowerCase()}`); render();
    } catch (err) { d.querySelector('#iout').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
function memberDrawer(m) {
  if (!m) return;
  if (m.status === 'invited') {
    const d = modal(`<h2>${esc(m.email)}</h2><p class="muted">Invited. Waiting for them to accept in their SportsVIA Passport.</p>
      ${canManage() ? '<button class="btn danger block" id="cancelinv" style="margin-top:16px">Cancel invitation</button>' : ''}`);
    d.querySelector('#cancelinv')?.addEventListener('click', async () => {
      if (!(await confirmBox('Cancel this invitation?', 'They won’t be able to accept it. You can invite them again later.', 'Cancel invitation', true))) return;
      await act(`/members/${m.membershipId}/end`, 'Invitation cancelled');
    });
    return;
  }
  const roles = m.roles.filter((r) => !r.ended);
  const d = modal(`
    <div class="dhead"><span class="oavatar">${esc((m.name || '?').split(' ').map((x) => x[0]).join('').slice(0, 2))}</span>
      <div><h2 style="margin:0">${esc(m.name)}</h2><div class="meta">${esc([m.publicId, m.email, m.phone].filter(Boolean).join(' · '))}</div></div></div>
    <div style="margin-top:12px">${pill(...(OVERALL[m.overall] || ['none', m.overall]))}</div>
    <h3>Roles</h3>
    ${roles.map((r) => `<div class="rolebox"><div class="rtop"><div class="grow"><div class="title">${esc(r.positionName)}</div><div class="meta">${esc(r.department || '')}</div></div>${pill(...ROLE[r.status])}
        ${canManage() ? `<button class="link" data-end="${esc(r.appointmentId)}" data-name="${esc(r.positionName)}">End role</button>` : ''}</div>
      <ul class="reqs">${r.requirements.filter((q) => q.level === 'mandatory').map((q) => {
        const tone = ['met', 'manual_check'].includes(q.result) ? 'ok' : ['expiring', 'grace', 'due_after_start', 'provisional', 'pending'].includes(q.result) && !q.blocks ? 'warn' : q.blocks ? 'bad' : 'warn';
        return `<li><span class="dot ${tone}"></span><span class="grow">${esc(q.label)}</span><span class="meta">${esc(reqText(q))}</span></li>`;
      }).join('')}</ul></div>`).join('') || '<p class="muted small">No role assigned.</p>'}
    ${canManage() ? `<details class="addrole"><summary class="btn ghost">Add a role</summary><div id="ar">${positionPicker(cache.positions, roles.map((r) => r.positionId))}
      <button class="btn block" id="addroles" style="margin-top:12px">Add selected roles</button></div></details>` : ''}
    <h3>Qualifications shared with you</h3>
    <ul class="reqs">${m.records.map((r) => `<li><span class="grow"><b>${esc(r.name)}</b><br><span class="meta">${esc([r.provider, r.licenceNumber, r.expiryDate ? 'expires ' + dmy(r.expiryDate) : ''].filter(Boolean).join(' · '))}</span></span>
      <span class="stack">${pill(r.sportsviaStatus === 'verified' ? 'ok' : r.sportsviaStatus === 'provisional' ? 'warn' : r.sportsviaStatus === 'rejected' ? 'bad' : 'info', 'SportsVIA: ' + ({ submitted: 'checking', verified: 'verified', provisional: 'provisional', rejected: 'not accepted', withdrawn: 'withdrawn' }[r.sportsviaStatus] || r.sportsviaStatus))}
      ${pill(r.orgDecision === 'approved' ? 'ok' : r.orgDecision === 'rejected' ? 'bad' : 'warn', 'You: ' + ({ approved: 'approved', rejected: 'not approved', pending: 'to review' }[r.orgDecision]))}</span></li>`).join('') || '<li class="muted small">Nothing yet.</li>'}</ul>
    ${m.records.some((r) => r.orgDecision === 'pending' && r.sportsviaStatus !== 'rejected') ? '<a class="btn block" href="#/approvals" style="margin-top:10px">Review in Approvals</a>' : ''}
    ${canManage() ? `<button class="btn danger ghost-danger block" id="endmem" style="margin-top:22px">Remove from ${esc(orgs.find((o) => o.id === orgId)?.name || 'organisation')}</button>` : ''}`, { wide: true });
  for (const b of d.querySelectorAll('[data-end]')) b.onclick = async () => {
    if (!(await confirmBox(`End ${b.dataset.name}?`, `${m.name} will no longer hold this role from today.`, 'End role', true))) return;
    await act(`/appointments/${b.dataset.end}/end`, 'Role ended', m.membershipId);
  };
  const ar = d.querySelector('#ar');
  if (ar) {
    bindPicker(ar);
    d.querySelector('#addroles').onclick = async () => {
      const ids = [...ar.querySelectorAll('.opt input:checked')].map((c) => c.value);
      if (!ids.length) return flash('Tick at least one role', 'bad');
      try { for (const id of ids) await api(`/org/${encodeURIComponent(orgId)}/members/${m.membershipId}/roles`, { method: 'POST', body: JSON.stringify({ positionId: id }) }); }
      catch (e) { return flash(e.message, 'bad'); }
      fresh(); flash(ids.length === 1 ? 'Role added' : `${ids.length} roles added`); await reopen(m.membershipId);
    };
  }
  d.querySelector('#endmem')?.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove ${m.name}?`, 'Their roles end today and you won’t see anything new. You keep what you’ve already reviewed for 7 years, for your records.', 'Remove', true))) return;
    await act(`/members/${m.membershipId}/end`, `${m.name} removed`);
  });
}
async function act(path, message, reopenId) {
  try { await api(`/org/${encodeURIComponent(orgId)}${path}`, { method: 'POST', body: '{}' }); }
  catch (e) { return flash(e.message, 'bad'); }
  fresh(); flash(message);
  if (reopenId) await reopen(reopenId); else { closeDrawer(); render(); }
}
async function reopen(id) {
  await render();
  const members = await load('members');
  memberDrawer(members.find((x) => x.membershipId === id));
}

// ------------------------------------------------------------ approvals
let atab = 'waiting';
function drawApprovals(ap) {
  const list = atab === 'waiting' ? ap.waiting : ap.decided;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Approvals</h1><span class="muted small">Someone is cleared once SportsVIA has verified a qualification <b>and</b> you’ve approved it.</span></div>
    <div class="seg-o" role="tablist">
      <button role="tab" class="${atab === 'waiting' ? 'on' : ''}" data-tab="waiting">Waiting <span class="badge-n">${ap.waiting.length}</span></button>
      <button role="tab" class="${atab === 'decided' ? 'on' : ''}" data-tab="decided">Decided</button>
    </div>
    ${list.map(approvalCard).join('') || `<div class="glass soon-card">${atab === 'waiting' ? '<h2 style="margin-top:0">All caught up</h2><p class="muted">Nothing is waiting for your approval.</p>' : '<p class="muted">No decisions yet.</p>'}</div>`}`;
  for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { atab = b.dataset.tab; drawApprovals(ap); };
  for (const card of document.querySelectorAll('.acard')) bindApproval(card, ap);
}
function approvalCard(a) {
  const sv = { submitted: ['info', 'SportsVIA is still checking'], verified: ['ok', 'Verified by SportsVIA'], provisional: ['warn', 'Provisionally accepted by SportsVIA'] }[a.sportsviaStatus] || ['none', a.sportsviaStatus];
  const expired = a.state === 'expired';
  const fields = [['Provider', a.provider], ['Card / certificate number', a.licenceNumber], ['Issued', a.issueDate && dmy(a.issueDate)],
    ['Expires', a.expires ? dmy(a.expires) : a.expiryDate ? dmy(a.expiryDate) : 'Does not expire'], ['Last annual update', a.lastUpdateDate && dmy(a.lastUpdateDate)],
    ['Membership expires', a.membershipExpiry && dmy(a.membershipExpiry)]].filter(([, v]) => v);
  return `<article class="glass acard" data-r="${esc(a.recordId)}">
    <div class="ahead"><div class="grow"><div class="meta">${esc(a.person.name)} · ${esc(a.person.publicId || a.person.email)}</div>
      <h2>${esc(a.name)}</h2><div class="meta">${a.unitCode ? esc(a.unitCode) + ' · ' : ''}Needed for ${esc(a.neededBy.join(', ') || 'a role')}</div></div>
      <div class="stack">${pill(sv[0], sv[1])}${expired ? pill('bad', 'Expired') : ''}${a.decision ? pill(a.decision.decision === 'approved' ? 'ok' : 'bad', `You ${a.decision.decision === 'approved' ? 'approved' : 'did not approve'} · ${dmy(a.decision.at)}`) : ''}</div></div>
    <div class="abody">
      <dl class="afields">${fields.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <div class="evidence">${a.documents.map((doc) => doc.contentType.startsWith('image/')
        ? `<a href="/api/documents/${esc(doc.id)}" target="_blank" rel="noopener" class="ev"><img src="/api/documents/${esc(doc.id)}" alt="Evidence: ${esc(doc.filename)}" loading="lazy"></a>`
        : `<a href="/api/documents/${esc(doc.id)}" target="_blank" rel="noopener" class="ev file">${svg('doc', 26, 2)}<span>${esc(doc.filename)}</span></a>`).join('') || '<p class="muted small">No evidence uploaded.</p>'}</div>
    </div>
    ${a.evidence ? `<p class="small muted" style="margin:10px 0 0"><b>What we asked for:</b> ${esc(a.evidence)}</p>` : ''}
    ${a.decision?.note ? `<p class="small" style="margin:8px 0 0">Your note: ${esc(a.decision.note)}</p>` : ''}
    <div class="aact">
      <div class="noteblock" hidden><label class="field" style="margin:0">Why isn’t it approved? <span class="hint">the person sees this</span><input class="note" maxlength="300" placeholder="e.g. Card has expired, please upload the new one"></label></div>
      <div class="row-btns">
        ${a.decision ? `<button class="btn ghost" data-d="change">Change decision</button>` : `<button class="btn ghost" data-d="rejected">Not approved</button><button class="btn" data-d="approved">${svg('ok', 16, 3)} Approve</button>`}
      </div>
    </div>
  </article>`;
}
function bindApproval(card, ap) {
  const id = card.dataset.r, nb = card.querySelector('.noteblock'), btns = card.querySelector('.row-btns');
  const decide = async (decision, note) => {
    btns.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try { await api(`/org/${encodeURIComponent(orgId)}/records/${encodeURIComponent(id)}/approval`, { method: 'POST', body: JSON.stringify({ decision, note }) }); }
    catch (e) { btns.querySelectorAll('button').forEach((b) => { b.disabled = false; }); return flash(e.message, 'bad'); }
    card.classList.add('gone');
    flash(decision === 'approved' ? 'Approved' : 'Marked as not approved. They’ll see your note.', decision === 'approved' ? 'ok' : 'none');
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
    btns.querySelector('[data-c="1"]').onclick = () => { drawApprovals(ap); };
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

function drawReports() {
  const roles = [...new Set(options.people.flatMap((p) => p.roles))].sort();
  const held = options.qualTypes.filter((q) => q.held > 0), other = options.qualTypes.filter((q) => q.held === 0);
  const formerCount = options.people.filter((p) => p.status === 'ended').length;
  document.querySelector('main').innerHTML = `
    <div class="page-head"><h1>Reports</h1><span class="muted small">Choose staff and qualifications, then download a PDF with a summary and copies of the evidence.</span></div>
    <div class="tools" style="margin-top:0">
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
    <p class="small muted" style="margin-top:14px">Every report is recorded with who created it and when. Reports contain personal information: store and share them securely.
      Former members’ records are kept for 7 years after they leave.</p>`;
  drawPeople(); bind(); summary();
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
  btn.disabled = true; btn.textContent = 'Building PDF…'; out.innerHTML = '';
  try {
    const res = await api(`/org/${encodeURIComponent(orgId)}/reports`, { method: 'POST', body: JSON.stringify({
      membershipIds: [...sel.people], qualTypeIds: [...sel.quals], includeEvidence: document.getElementById('evidence').checked,
    }) });
    const blob = await res.blob();
    const name = decodeURIComponent((res.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] || 'SportsVIA report.pdf');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    out.innerHTML = `<div class="notice" style="margin-top:14px">Your report has downloaded. <a href="${url}" download="${esc(name)}">Download again</a> · <a href="${url}" target="_blank" rel="noopener">Open</a></div>`;
  } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  btn.disabled = false; btn.textContent = 'Download PDF';
}
