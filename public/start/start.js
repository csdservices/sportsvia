// SportsVIA sign-up pages: start a 14-day free trial, choose a plan, or download your data and leave.
// Separate from the passport (/), the organisation portal (/org/) and the Control Centre (/admin/).
// Later the public website links here.
//   #/            what you get, and the plans
//   #/signin      email sign-in (comes back to #/create)
//   #/create      your name (if new) and the organisation's name -> trial starts
//   #/ready?org=  trial started: open the portal's setup guide
//   #/plan?org=   where the account stands, choose a plan, or download and leave
const root = document.getElementById('start');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (Number.isInteger(n) ? n.toLocaleString('en-AU') : n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const rateMoney = (n) => '$' + n.toFixed(2);
const date = (iso) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Brisbane' });

class SignInNeeded extends Error {}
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
  const res = await fetch('/api' + path, { credentials: 'same-origin', ...opts, headers: opts.body ? { 'content-type': 'application/json' } : {} });
  checkVersion(res);
  if (res.status === 401) throw new SignInNeeded('Please sign in');
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });

let info = null, config = {}, cycle = 'monthly';
const show = (html, { wide = false } = {}) => { root.className = wide ? 'wide' : ''; root.innerHTML = html; window.scrollTo(0, 0); };
const top = (right = '') => `<div class="st-top"><img src="/brand/orb.svg" alt=""><span class="grow">SportsVIA</span>${right}</div>`;
const foot = () => `<p class="st-foot"><a href="/privacy.html">Privacy Policy</a> · Prices in Australian dollars, plus GST${config.version ? ` · v${esc(config.version)}` : ''}</p>`;
const params = () => new URLSearchParams(location.hash.split('?')[1] || '');
const steps = (n) => `<div class="st-steps" aria-label="Step ${n} of 3">${[1, 2, 3].map((i) => `<span class="${i <= n ? 'on' : ''}"></span>`).join('')}</div>`;

window.addEventListener('hashchange', render);
boot();
async function boot() {
  [info, config] = await Promise.all([api('/start/plans'), fetch('/api/config').then((r) => r.json()).catch(() => ({}))]);
  render();
}

async function render() {
  const page = (location.hash.slice(2) || '').split('?')[0];
  try {
    if (page === 'signin') return viewSignIn();
    if (page === 'create') return await viewCreate();
    if (page === 'ready') return await viewReady();
    if (page === 'plan') return await viewPlan();
    return viewWelcome();
  } catch (e) {
    if (e instanceof SignInNeeded) { sessionStorage.setItem('sv_start_next', location.hash || '#/create'); location.hash = '#/signin'; return; }
    show(`${top()}<div class="glass card"><h2>Something went wrong</h2><div class="error">${esc(e.message)}</div><a class="btn block" style="margin-top:14px" href="#/">Back to the start</a></div>`);
  }
}

// ------------------------------------------------------------ welcome and plans
function planCards({ members = null, current = null, canChoose = false, showChoose = false } = {}) {
  return `<div class="st-plans">${info.plans.map((p) => {
    const rate = cycle === 'annual' ? p.annual : p.monthly;
    const est = members !== null && !p.contact ? Math.max(rate * members, p.minimumMonthly) : null;
    const isCurrent = current === p.id;
    return `<section class="glass st-plan ${p.available ? '' : 'soon'} ${isCurrent ? 'current' : ''}">
      <div style="display:flex;align-items:center;gap:8px"><h2>${esc(p.name)}</h2>${isCurrent ? '<span class="st-pill ok">Your plan</span>' : !p.available ? `<span class="st-pill">${p.contact ? 'Talk to us' : 'Coming soon'}</span>` : ''}</div>
      <div class="tag">${esc(p.tagline)}</div>
      ${p.contact ? '<div class="st-price">Custom</div><div class="st-est">Priced for your organisation</div>'
        : `<div class="st-price">${rateMoney(rate)}<small> per member a month</small></div>
           <div class="st-est">${est !== null ? (rate * members < p.minimumMonthly ? `${money(p.minimumMonthly)} a month (the minimum) for your ${members} member${members === 1 ? '' : 's'}` : `About ${money(Math.round(est * 100) / 100)} a month for your ${members} members`) : `Minimum ${money(p.minimumMonthly)} a month${cycle === 'annual' ? ', paid yearly' : ''}`}</div>`}
      <ul class="st-ticks">${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      ${showChoose ? (p.available && !isCurrent ? `<button class="btn block" data-choose="${esc(p.id)}" ${canChoose ? '' : 'disabled'}>Choose ${esc(p.name)}</button>`
        : isCurrent ? '<button class="btn ghost block" disabled>Current plan</button>'
        : `<button class="btn ghost block" disabled>${p.contact ? 'Contact SportsVIA' : 'Coming soon'}</button>`) : ''}
    </section>`;
  }).join('')}</div>`;
}
const cycleToggle = () => `<div style="text-align:center"><div class="st-cycle" role="group" aria-label="Billing">
  <button data-cycle="monthly" class="${cycle === 'monthly' ? 'on' : ''}">Monthly</button>
  <button data-cycle="annual" class="${cycle === 'annual' ? 'on' : ''}">Yearly <small>save ${Math.round((1 - info.plans[0].annual / info.plans[0].monthly) * 100)}%</small></button></div></div>`;
const wireCycle = (again) => root.querySelectorAll('[data-cycle]').forEach((b) => { b.onclick = () => { cycle = b.dataset.cycle; again(); }; });

function viewWelcome() {
  show(`${top('<a class="small" href="/">Staff? Open your passport</a>')}
    <div class="st-hero"><h1>Try SportsVIA free for ${info.trialDays} days</h1>
      <p class="muted">Know every coach, instructor and volunteer is qualified for their role, with every certificate checked by SportsVIA.</p></div>
    <div class="glass card">
      <ul class="st-ticks">
        <li>Everything in the Basic plan, for up to ${info.trialMemberCap} people</li>
        <li>No card needed. Nothing is charged when the trial ends</li>
        <li>Choose a plan at the end, or download your data and leave</li>
        <li>Your people’s passports are free and always theirs</li>
      </ul>
      <a class="btn block" style="margin-top:18px" href="#/create">Start free trial</a>
    </div>
    <h2 style="margin:34px 0 0;text-align:center">Plans</h2>
    <p class="center muted small" style="margin:6px 0 0">You pay for each person linked to your organisation with a current role. Invitations and people who’ve left are free.</p>
    ${cycleToggle()}${planCards()}${foot()}`, { wide: true });
  wireCycle(viewWelcome);
}

// ------------------------------------------------------------ sign in
function viewSignIn() {
  const next = '/start/' + (sessionStorage.getItem('sv_start_next') || '#/create');
  show(`${top()}${steps(1)}
    <div class="st-hero" style="margin-top:20px"><h1>First, sign in</h1><p class="muted">Use your work email. You’ll be the owner of your organisation’s account. No password: we send a link.</p></div>
    <form class="glass card" id="f">
      <label class="field">Email address<input type="email" name="email" autocomplete="email" required placeholder="you@yourclub.com.au"></label>
      <button class="btn block" style="margin-top:16px">Email me a sign-in link</button>
      <div id="out"></div>
    </form>
    <p class="center muted small">${config.pilot ? 'SportsVIA is in a private pilot: sign-in is open to invited testers.' : 'Already have a SportsVIA Passport? Use the same email.'}</p>${foot()}`);
  const f = document.getElementById('f');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    const out = document.getElementById('out');
    try {
      const d = await post('/auth/request', { email: f.email.value, next });
      out.innerHTML = d.devLink
        ? `<div class="notice"><strong>Test mode:</strong> emails aren’t switched on yet, so here’s your link.<a class="btn block" style="margin-top:10px" href="${esc(d.devLink)}">Sign in now</a></div>`
        : '<div class="notice">Check your email for a sign-in link. It works once and expires in 15 minutes.</div>';
    } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; btn.disabled = false; }
  };
}

// ------------------------------------------------------------ create the organisation
async function viewCreate() {
  const me = await api('/me');
  const p = me.person;
  const needName = !p.givenName || !p.familyName;
  show(`${top(`<span class="small muted">${esc(p.email)}</span>`)}${steps(2)}
    <div class="st-hero" style="margin-top:20px"><h1>About your organisation</h1><p class="muted">You can add sites, sports, clubs and your logo in the setup guide next.</p></div>
    <form class="glass card" id="f">
      ${needName ? `<div class="two">
        <label class="field">Your first name<input name="g" autocomplete="given-name" required value="${esc(p.givenName || '')}"></label>
        <label class="field">Last name<input name="fam" autocomplete="family-name" required value="${esc(p.familyName || '')}"></label></div>` : ''}
      <label class="field">Organisation name<input name="name" required maxlength="100" placeholder="e.g. Riverside Swim Club" autocomplete="organization"></label>
      <label class="st-check"><input type="checkbox" name="agree" required>
        <span>I’m authorised to set this up for my organisation, and I agree to the <a href="/privacy.html" target="_blank">Privacy Policy</a>. The trial is free for ${info.trialDays} days and up to ${info.trialMemberCap} people; nothing is charged unless we choose a plan.</span></label>
      <button class="btn block" style="margin-top:18px">Start our free trial</button>
      <div id="out"></div>
    </form>${foot()}`);
  const f = document.getElementById('f');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    try {
      if (needName) await post('/profile', { givenName: f.g.value, familyName: f.fam.value, phone: p.phone || '' });
      let ref = null; try { ref = localStorage.getItem('sv-ref'); } catch {}
      const org = await post('/start/organisations', { name: f.name.value, agree: f.agree.checked, ref });
      sessionStorage.removeItem('sv_start_next');
      location.hash = `#/ready?org=${encodeURIComponent(org.id)}`;
    } catch (e) { document.getElementById('out').innerHTML = `<div class="error">${esc(e.message)}</div>`; btn.disabled = false; }
  };
}

async function viewReady() {
  const id = params().get('org');
  const s = await api(`/start/organisations/${encodeURIComponent(id)}`);
  show(`${top()}${steps(3)}
    <div class="st-hero" style="margin-top:20px"><img src="/brand/orb.svg" alt="" width="84" height="84" style="filter:drop-shadow(0 12px 28px rgba(184,242,58,.35))">
      <h1 style="margin-top:12px">You’re in</h1>
      <p class="muted">${esc(s.name)}’s free trial runs until <b>${esc(date(s.account.trialEndsAt))}</b>.</p></div>
    <div class="glass card"><h2>Next, in your portal</h2>
      <ul class="st-ticks"><li>Add your address and places (sites, sports, clubs)</li><li>Set up roles from a template, with the qualifications each needs</li><li>Invite your people (up to ${info.trialMemberCap} in the trial)</li></ul>
      <a class="btn block" style="margin-top:18px" href="/org/?org=${encodeURIComponent(s.id)}#/setup">Open your portal</a>
      <a class="btn ghost block" style="margin-top:10px" href="#/plan?org=${encodeURIComponent(s.id)}">See plans and your trial</a>
    </div>${foot()}`);
}

// ------------------------------------------------------------ plan: choose, or download and leave
async function viewPlan() {
  const id = params().get('org');
  const s = await api(`/start/organisations/${encodeURIComponent(id)}`);
  const a = s.account;
  const owner = s.role === 'owner';
  const pill = a.kind === 'trial' ? `<span class="st-pill ${a.daysLeft <= 2 ? 'warn' : 'ok'}">Free trial · ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} left</span>`
    : a.kind === 'active' ? `<span class="st-pill ok">${esc(a.planName)} plan · ${a.cycle === 'annual' ? 'yearly' : 'monthly'}</span>`
    : a.kind === 'read_only' ? `<span class="st-pill ${a.reason === 'leaving' ? 'bad' : 'warn'}">${a.reason === 'leaving' ? 'Leaving' : 'Trial ended'} · read-only</span>`
    : '<span class="st-pill bad">Closed</span>';
  const line = a.kind === 'trial' ? `Your trial ends on <b>${esc(date(a.trialEndsAt))}</b>. Choose a plan any time to keep everything running.`
    : a.kind === 'active' && a.licensed ? `Your plan is on a licence from SportsVIA${a.endsAt ? ` until <b>${esc(date(a.endsAt))}</b>` : ''}. Contact SportsVIA to renew it.`
    : a.kind === 'active' ? (s.billing?.connected ? 'Thanks for choosing SportsVIA. Your payment is set up, and invoices go to your billing email.' : 'Thanks for choosing SportsVIA. SportsVIA will be in touch to set up billing.')
    : a.kind === 'read_only' && a.reason === 'leaving' ? `Your portal is read-only until <b>${esc(date(a.readOnlyUntil))}</b>, then it closes. Download your data before then. Changed your mind? Choose a plan below.`
    : a.kind === 'read_only' ? `Your portal is read-only until <b>${esc(date(a.readOnlyUntil))}</b>. Choose a plan to pick up where you left off, or download your data and leave.`
    : 'This organisation has closed its SportsVIA account.';
  // Back from Stripe before its message reached us: check again in a few seconds
  if (params().get('paid') && a.kind !== 'active' && !viewPlan.waited) { viewPlan.waited = true; setTimeout(() => viewPlan().catch(() => {}), 4000); }
  const paying = params().get('paid') && a.kind !== 'active' ? '<div class="notice">Thanks, your payment details are in. Your plan will switch on in a moment.</div>' : '';
  const canLeave = owner && (a.kind === 'trial' || (a.kind === 'read_only' && a.reason === 'trial_ended'));
  const again = () => viewPlan().catch(() => {});
  show(`${top(`<a class="small" href="/org/?org=${encodeURIComponent(s.id)}">Open portal</a>`)}
    <h1 style="margin:10px 0 8px;font-size:26px">${esc(s.name)}</h1>${pill}
    <p class="muted" style="margin:12px 0 0">${line}</p>${paying}
    <div class="st-stats">
      <div class="st-stat"><b>${s.members}</b><span>linked with a role (what you’d pay for)</span></div>
      ${a.kind === 'trial' ? `<div class="st-stat"><b>${s.headcount} / ${s.trialMemberCap}</b><span>trial places used (linked or invited)</span></div>`
        : `<div class="st-stat"><b>${s.headcount}</b><span>linked or invited</span></div>`}
    </div>
    ${!owner ? '<div class="notice">Only your organisation’s owner can choose a plan or leave.</div>' : ''}
    ${cycleToggle()}${planCards({ members: s.members, current: a.kind === 'active' ? a.plan : null, canChoose: owner && a.kind !== 'closed', showChoose: true })}
    ${owner && a.kind !== 'closed' ? `<section class="glass st-leave st-licence">
      <h2>Have a licence key?</h2>
      <p class="muted small" style="margin:0 0 10px">If SportsVIA has given you a licence key (for example with an invoice or a promotion), enter it here to switch on your plan.</p>
      <form id="licf" class="st-licform"><input name="code" autocomplete="off" autocapitalize="characters" placeholder="SV-XXXX-XXXX-XXXX" aria-label="Licence key" required><button class="btn">Use key</button></form>
      <div id="licout"></div></section>` : ''}
    ${a.kind !== 'active' && a.kind !== 'closed' ? `<section class="glass st-leave">
      <h2>${a.kind === 'read_only' && a.reason === 'leaving' ? 'Download your data' : 'Not for you? Download your data and leave'}</h2>
      <p class="muted small" style="margin:0">One download with your compliance report (PDF), your members and their qualifications (spreadsheets), and the certificates behind them. Your people’s passports stay theirs either way.</p>
      <div class="st-actions row">
        <a class="btn ${a.kind === 'read_only' ? '' : 'ghost'} block" href="/api/org/${encodeURIComponent(s.id)}/export" download>Download our data</a>
        ${canLeave ? '<button class="btn ghost block" id="leave">Leave SportsVIA</button>' : ''}
      </div></section>` : ''}
    ${foot()}`, { wide: true });
  wireCycle(again);
  root.querySelectorAll('[data-choose]').forEach((b) => { b.onclick = () => confirmPlan(s, b.dataset.choose); });
  const lv = document.getElementById('leave');
  if (lv) lv.onclick = () => confirmLeave(s);
  const lf = document.getElementById('licf');
  if (lf) lf.onsubmit = async (e) => {
    e.preventDefault(); const b = lf.querySelector('button'); b.disabled = true;
    try { const r = await post(`/start/organisations/${encodeURIComponent(s.id)}/licence`, { code: lf.code.value }); await viewPlan(); toastMsg(`Licence switched on until ${date(r.endsAt)}.`); }
    catch (err) { document.getElementById('licout').innerHTML = `<div class="notice bad" style="margin-top:10px">${esc(err.message)}</div>`; b.disabled = false; }
  };
}

function toastMsg(text) { const t = document.createElement('div'); t.className = 'toast ok'; t.textContent = text; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }
function sheet(html, onConfirm) {
  const el = document.createElement('div');
  el.className = 'st-sheet';
  el.innerHTML = `<div class="glass" role="dialog" aria-modal="true">${html}<div id="sout"></div>
    <div class="st-actions row"><button class="btn ghost block" data-x>Cancel</button><button class="btn block" data-ok>${el.dataset.ok || 'Confirm'}</button></div></div>`;
  document.body.appendChild(el);
  const close = () => el.remove();
  el.querySelector('[data-x]').onclick = close;
  el.onclick = (e) => { if (e.target === el) close(); };
  const ok = el.querySelector('[data-ok]');
  ok.onclick = async () => {
    ok.disabled = true;
    try { await onConfirm(); close(); } catch (e) { el.querySelector('#sout').innerHTML = `<div class="error">${esc(e.message)}</div>`; ok.disabled = false; }
  };
  return el;
}

function confirmPlan(s, planId) {
  const p = info.plans.find((x) => x.id === planId);
  const est = s.prices[planId]?.[cycle];
  const online = s.billing && s.billing.mode !== 'off' && !s.billing.connected;
  const el = sheet(`<h2>Choose ${esc(p.name)}, paid ${cycle === 'annual' ? 'yearly' : 'monthly'}?</h2>
    <p class="muted" style="margin:0">${rateMoney(cycle === 'annual' ? p.annual : p.monthly)} per member a month, minimum ${money(p.minimumMonthly)} a month, plus GST.</p>
    ${est ? `<div class="st-stat" style="margin-top:14px"><b>${money(est.perMonth)} a month</b><span>for your ${s.members} active member${s.members === 1 ? '' : 's'} today${cycle === 'annual' ? ` (${money(est.perYear)} a year)` : ''}.</span></div>` : ''}
    <ul class="st-ticks" style="margin:14px 0 0">
      <li><span>You only pay for <b>active members</b>: people linked with a current role. Invitations and people who’ve left are free.</span></li>
      <li><span>We count them every morning, and your bill follows the count day by day. Someone who joins halfway through the month costs about half a month.</span></li>
      <li><span>Part-month changes are added to, or taken off, your next invoice. Fewer than ${Math.ceil(p.minimumMonthly / (cycle === 'annual' ? p.annual : p.monthly))} members? You pay the ${money(p.minimumMonthly)} minimum.</span></li>
    </ul>
    ${online ? `<div class="notice">Next you’ll add your card or bank details on Stripe’s secure payment page.${s.billing.mode === 'test' ? ' <b>Test mode:</b> no real money is charged.' : ''}</div>`
      : '<div class="notice">Online payment isn’t switched on yet. SportsVIA will contact you to set up billing. Nothing is charged until then.</div>'}`, async () => {
    const r = await post(`/start/organisations/${encodeURIComponent(s.id)}/plan`, { plan: planId, cycle });
    if (r?.checkoutUrl) { location.href = r.checkoutUrl; return; }
    await viewPlan();
  });
  el.querySelector('[data-ok]').textContent = online ? 'Continue to payment' : `Choose ${p.name}`;
}

function confirmLeave(s) {
  const el = sheet(`<h2>Leave SportsVIA?</h2>
    <ul class="st-ticks" style="margin:10px 0 0">
      <li>Your portal becomes read-only for ${info.readOnlyDays} days, so you can still view and download everything</li>
      <li>After that it closes and everyone’s link to ${esc(s.name)} ends</li>
      <li>Your people keep their passports and qualifications</li>
      <li>You can still choose a plan during those ${info.readOnlyDays} days</li>
    </ul>
    <p class="muted small" style="margin:12px 0 0">Download your data first: SportsVIA won’t keep a copy for you after the portal closes.</p>`, async () => {
    await post(`/start/organisations/${encodeURIComponent(s.id)}/leave`);
    await viewPlan();
  });
  const ok = el.querySelector('[data-ok]');
  ok.textContent = 'Leave SportsVIA';
  ok.className = 'btn danger block';
}
