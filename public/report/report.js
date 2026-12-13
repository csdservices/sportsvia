// The public report page: anyone with an organisation's link or QR poster can report without
// signing in (parents, visitors, children). Also where anonymous reporters check for replies.
import { mountForm } from '/forms.js';

const el = document.getElementById('rp');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const when = (at) => new Date(String(at).replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function call(path, body) {
  const r = await fetch('/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
}
const foot = `<p class="rp-foot">Sent securely with SportsVIA. If anyone is in danger, call 000.<br><a href="/report/?check=1">Already sent a report? Check for replies</a></p>`;

async function showForm(token) {
  let d;
  try { d = await call(`/public/forms/${encodeURIComponent(token)}`); } catch (e) { el.innerHTML = `<div class="glass rp-card"><h1>Form not found</h1><p class="muted">${esc(e.message)}</p></div>`; return; }
  const f = d.form, ini = d.org.name.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('');
  document.title = `${f.title} · ${d.org.name}`;
  el.innerHTML = `<header class="rp-head">${d.org.logoUrl ? `<img src="${esc(d.org.logoUrl)}" alt="">` : `<span class="mono">${esc(ini)}</span>`}<div><div class="rp-org">${esc(d.org.name)}</div><h1>${esc(f.title)}</h1></div></header>
    ${f.description ? `<p class="muted" style="margin:-6px 0 14px">${esc(f.description)}</p>` : ''}
    ${f.anonymous === 'optional' ? `<section class="glass rp-card"><label class="anon-row"><div class="grow"><div class="title">Stay anonymous</div><div class="meta">Don’t ask for my name. You’ll get a private code to see replies.</div></div><input type="checkbox" class="switch" id="anon" checked></label></section>` : ''}
    <section class="glass rp-card" id="who" ${f.anonymous === 'always' || f.anonymous === 'optional' ? 'hidden' : ''}><div class="rp-field"><label class="fm-label" for="nm">Your name <span class="fm-opt">optional</span></label><input class="fm-in" id="nm" maxlength="120" autocomplete="name"></div>
      <div class="rp-field"><label class="fm-label" for="ct">Phone or email <span class="fm-opt">optional</span></label><p class="fm-help">So they can contact you about it.</p><input class="fm-in" id="ct" maxlength="160" autocomplete="email"></div></section>
    ${f.places.length > 1 ? `<section class="glass rp-card"><label class="fm-label" for="pl">Where?</label><select class="fm-in" id="pl"><option value="">Choose a place</option>${f.places.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></section>` : ''}
    <section class="glass rp-card"><div class="fm" id="ff"></div></section>
    <button class="btn block" id="send">Send the report</button>${foot}`;
  if (d.org.accent) document.documentElement.style.setProperty('--accent-text', d.org.accent);
  const fm = mountForm(document.getElementById('ff'), f.fields);
  const anon = document.getElementById('anon');
  if (anon) anon.onchange = () => { document.getElementById('who').hidden = anon.checked; };
  document.getElementById('send').onclick = async (e) => {
    if (fm.check()) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const a = f.anonymous === 'always' || !!anon?.checked;
      const out = await call(`/public/forms/${encodeURIComponent(token)}`, { anonymous: a, unitId: document.getElementById('pl')?.value || f.places[0]?.id || null, answers: fm.answers(),
        name: a ? '' : document.getElementById('nm').value, contact: a ? '' : document.getElementById('ct').value });
      window.scrollTo(0, 0);
      el.innerHTML = `<section class="glass rp-card center" style="padding:28px 20px"><h1 style="margin:0 0 6px">Thank you</h1><p class="muted" style="margin:0">${esc(d.org.name)} has your report.</p><div class="fr-ref-big">${esc(out.ref)}</div>
        <p class="small" style="margin:16px 0 8px"><b>Your private code.</b> Use it to see replies and add more. Write it down or take a screenshot: it can’t be shown again.</p><div class="fr-code">${esc(out.code)}</div>
        <a class="btn ghost block" style="margin-top:16px" href="/report/?check=1#${encodeURIComponent(out.code)}">Check for replies later</a></section>${foot}`;
    } catch (err) { btn.disabled = false; btn.textContent = 'Send the report'; alertBox(err.message); }
  };
}
function alertBox(text) { const t = document.createElement('div'); t.className = 'toast bad'; t.setAttribute('role', 'alert'); t.textContent = text; document.body.appendChild(t); setTimeout(() => t.remove(), 4000); }

function showCheck(code = '') {
  el.innerHTML = `<header class="rp-head"><div><div class="rp-org">SportsVIA</div><h1>Check on a report</h1></div></header>
    <section class="glass rp-card"><label class="fm-label" for="cd">Your private code</label><p class="fm-help">The code you were given when you sent the report.</p>
      <input class="fm-in" id="cd" value="${esc(code)}" autocapitalize="characters" autocomplete="off" placeholder="XXXXX-XXXXX" style="font-size:20px;letter-spacing:.06em"><button class="btn block" id="go" style="margin-top:12px">Check</button></section><div id="res"></div>${foot}`;
  const go = async () => {
    const c = document.getElementById('cd').value, res = document.getElementById('res');
    try {
      const r = await call('/public/reports/check', { code: c });
      res.innerHTML = `<section class="glass rp-card"><div class="rp-org">${esc(r.orgName || '')}</div><h2 style="margin:4px 0">${esc(r.ref)} · ${esc(r.formTitle || '')}</h2>
        <div><span class="fr-pill s-${esc(r.status)}">${esc(r.statusWord)}</span></div><p class="meta">Sent ${esc(when(r.sentAt))}</p>
        <div class="fr-thread">${r.messages.map((m) => m.event ? `<div class="fr-ev">${esc(m.event)} · ${esc(when(m.at))}</div>` : `<div class="fr-msg ${m.from === 'you' ? 'out' : ''}"><div class="who">${esc(m.from === 'you' ? 'You' : m.from)} · ${esc(when(m.at))}</div><p>${esc(m.body)}</p></div>`).join('') || '<p class="meta">No replies yet.</p>'}</div>
        <textarea class="fm-in" id="more" rows="3" maxlength="3000" placeholder="Add more information" style="margin-top:12px"></textarea><button class="btn ghost block" id="send" style="margin-top:8px">Send</button></section>`;
      document.getElementById('send').onclick = async () => { try { await call('/public/reports/reply', { code: c, message: document.getElementById('more').value }); go(); } catch (e) { alertBox(e.message); } };
    } catch (e) { res.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };
  document.getElementById('go').onclick = go;
  if (code) go();
}

if (params.get('f')) showForm(params.get('f'));
else showCheck(decodeURIComponent(location.hash.slice(1)));
