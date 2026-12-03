// SportsVIA organisation app. Reports first; overview, members and approvals next.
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
      ${nav.map(([id, label]) => `<a class="nav ${id === active ? 'on' : ''}" href="#/${id}">${label}${id === 'reports' ? '' : '<span class="soon">SOON</span>'}</a>`).join('')}
      <a class="nav" href="/" style="margin-top:16px">My passport</a>
      <div class="small" style="color:var(--faint);padding:14px 12px 0" id="ver"></div>
    </aside>
    <main class="content">${content}</main>`;
  fetch('/api/config').then((r) => r.json()).then((c) => { const v = document.getElementById('ver'); if (v) v.textContent = `SportsVIA for organisations · v${c.version}`; }).catch(() => {});
  const os = document.getElementById('orgsel');
  if (os) os.onchange = () => { orgId = os.value; localStorage.setItem('sv_org', orgId); options = null; sel.people.clear(); sel.quals.clear(); render(); };
}

async function render() {
  const page = (location.hash.slice(2) || 'reports').split('?')[0];
  if (page !== 'reports') {
    const names = { overview: 'Overview', members: 'Members', approvals: 'Approvals' };
    shell(`<div class="page-head"><h1>${esc(names[page] || 'Coming soon')}</h1></div>
      <div class="glass soon-card"><p>This part of the organisation app is being built next.</p><a class="btn" href="#/reports">Go to Reports</a></div>`, page);
    return;
  }
  shell('<div class="spinner"></div>', 'reports');
  try { if (!options) options = await (await api(`/org/${encodeURIComponent(orgId)}/report-options`)).json(); }
  catch (e) { document.querySelector('main').innerHTML = `<div class="error">${esc(e.message)}</div>`; return; }
  drawReports();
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
