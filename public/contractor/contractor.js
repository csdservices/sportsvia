// A contractor's private upload page (the link is the key; no account needed).
// Shows what the organisation needs from them, and lets them upload each certificate.
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dmy = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const money = (n) => '$' + Number(n).toLocaleString('en-AU');
const token = new URLSearchParams(location.search).get('t') || '';
const TAG = { ok: ['ok', 'Approved'], soon: ['warn', 'Expiring soon'], pending: ['info', 'Being checked'], rejected: ['bad', 'Please upload again'], expired: ['bad', 'Expired'], missing: ['bad', 'Needed'] };
const STATE = { cleared: ['ok', '✓', 'You’re cleared to start', 'Everything is approved. We’ll email you before anything expires.'],
  expiring: ['warn', '!', 'Something expires soon', 'You’re cleared for now. Upload the new one when you have it.'],
  waiting: ['info', '…', 'Thanks, we’re checking them', 'You’ll get an email if anything needs fixing.'],
  not_cleared: ['bad', '!', 'A few things are needed', 'Upload each one below. It takes a few minutes.'] };
let data;

async function load() {
  try {
    const r = await fetch(`/api/public/contractor/${encodeURIComponent(token)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'This link isn’t working.');
    data = d; draw();
  } catch (e) { $('#cp').innerHTML = `<div class="glass cp-card" style="margin-top:30px"><h1 style="margin:0 0 8px;font-size:22px">This link isn’t working</h1><p class="muted" style="margin:0">${esc(e.message)}</p></div>${foot()}`; }
}
const foot = () => `<p class="cp-foot">This page is private to you. Don’t share the link.<br>Powered by <b>SportsVIA</b> · <a href="/privacy.html" target="_blank">Privacy</a></p>`;

function draw(open = null) {
  const d = data, o = d.org;
  if (o.accent) document.documentElement.style.setProperty('--accent', o.accent);
  const [tone, mark, head, sub] = STATE[d.state];
  $('#cp').innerHTML = `
    <div class="cp-head">${o.logoUrl ? `<img src="${esc(o.logoUrl)}" alt="">` : `<span class="mono">${esc(o.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span>`}
      <div><div class="cp-org">${esc(o.name)}</div><h1>${esc(d.contractor.name)}</h1></div></div>
    <div class="glass cp-card cp-state ${tone}"><span class="dot" aria-hidden="true">${mark}</span><div><b>${head}</b><span>${sub}</span></div></div>
    ${d.requirements.map((r) => {
      const [t, w] = TAG[r.state];
      const canUpload = r.state !== 'ok' || r.state === 'soon';
      const ask = !['ok'].includes(r.state) && !(r.state === 'pending');
      return `<div class="glass cp-card"><div class="cp-req"><div class="grow"><h2>${esc(r.name)}</h2>
        <p>${esc(r.description || '')}${r.minCover ? `${r.description ? ' ' : ''}At least ${money(r.minCover)} of cover.` : ''}${r.expiresOn && ['ok', 'soon'].includes(r.state) ? ` Current one expires ${dmy(r.expiresOn)}.` : ''}</p></div><span class="cp-tag ${t}">${w}</span></div>
        ${r.reviewNote ? `<div class="cp-why">${esc(o.name)} said: ${esc(r.reviewNote)}</div>` : ''}
        ${r.waiting && r.state !== 'pending' ? '<p class="muted small" style="margin:8px 0 0">Your new one is being checked.</p>' : ''}
        ${open === r.id ? form(r) : canUpload && (ask || r.state === 'soon') ? `<button class="btn block" style="margin-top:12px" data-open="${esc(r.id)}">${r.state === 'soon' || r.state === 'expired' ? 'Upload the new one' : r.state === 'rejected' ? 'Upload again' : 'Upload'}</button>`
          : r.state === 'ok' ? `<button class="btn ghost block" style="margin-top:12px" data-open="${esc(r.id)}">Upload a newer one</button>` : ''}</div>`;
    }).join('') || '<div class="glass cp-card"><p class="muted" style="margin:0">Nothing is needed from you right now.</p></div>'}
    ${foot()}`;
  for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => { draw(b.dataset.open); document.getElementById('cpf')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  const f = document.getElementById('cpf');
  if (f) { f.onsubmit = submit; f.querySelector('[data-cancel]').onclick = () => draw(); }
}
function form(r) {
  const ins = r.kind === 'insurance', ind = r.kind === 'induction';
  return `<form class="cp-form" id="cpf" data-req="${esc(r.id)}">
    ${ind ? `<label>Date you did it<input type="date" name="completedOn" required max="${new Date().toISOString().slice(0, 10)}"></label>` : ''}
    <div class="two"><label>${ins ? 'Policy ends' : ind ? 'Expires (if shown)' : 'Expires'}<input type="date" name="expiresOn" ${ind ? '' : 'required'}></label>
      ${ins ? `<label>Amount covered ($)<input name="cover" inputmode="numeric" placeholder="${r.minCover || 20000000}"></label>` : `<label>${ind ? 'Certificate number (optional)' : 'Licence number'}<input name="reference" maxlength="100"></label>`}</div>
    ${ins ? `<div class="two"><label>Insurer<input name="provider" maxlength="100" placeholder="e.g. QBE"></label><label>Policy number<input name="reference" maxlength="100"></label></div>` : ''}
    <label>${ins ? 'Certificate of currency' : 'Certificate or licence'} (PDF or photo)<input type="file" name="file" accept="application/pdf,image/jpeg,image/png" required></label>
    <label>Note <span style="font-weight:500">(optional)</span><textarea name="note" rows="2" maxlength="600"></textarea></label>
    <div class="cp-err" id="cperr" role="alert"></div>
    <button class="btn block">Send</button><button type="button" class="btn ghost block" data-cancel>Cancel</button></form>`;
}
async function submit(ev) {
  ev.preventDefault();
  const f = ev.target, btn = f.querySelector('button:not([data-cancel])');
  const fd = new FormData(f); fd.set('requirementId', f.dataset.req);
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    const r = await fetch(`/api/public/contractor/${encodeURIComponent(token)}/upload`, { method: 'POST', body: fd });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Couldn’t send it. Please try again.');
    await load();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { $('#cperr').textContent = e.message; btn.disabled = false; btn.textContent = 'Send'; }
}
load();
