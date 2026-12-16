// SportsVIA website: prices from the same source as the app (/api/start/plans), the calculator, and the contact form.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '');

// Hero: where people work changes every 5 seconds. With "reduce motion" on (common on iPads) it still
// changes, as a plain fade with no movement. Runs first, so nothing later on the page can stop it.
(() => {
  const el = document.getElementById('rot');
  if (!el) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) el.classList.add('still');
  const places = ['on deck', 'in the water', 'on court', 'in the office', 'on the field', 'in the gym', 'on the beach', 'on the mat', 'behind the bar'];
  let i = 0;
  setInterval(() => {
    if (document.hidden) return;
    i = (i + 1) % places.length;
    el.classList.add('out');
    setTimeout(() => { el.textContent = places[i]; el.classList.remove('out'); }, 350);
  }, 2500);
})();

$('#yr').textContent = new Date().getFullYear();
// Shared by someone with a SportsVIA Passport: remember who, for when this organisation starts a trial
try { const ref = new URLSearchParams(location.search).get('ref'); if (ref && /^[A-Z0-9-]{4,20}$/i.test(ref)) localStorage.setItem('sv-ref', ref); } catch {}
const nav = $('#nav');
addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 8), { passive: true });

let plans = [], cycle = 'monthly';

function drawPlans() {
  $('#plans').innerHTML = plans.map((p) => {
    const rate = cycle === 'annual' ? p.annual : p.monthly;
    return `<article class="plan ${p.available ? 'main' : ''}">
      <span class="soon">${p.available ? 'Available now' : p.contact ? 'Talk to us' : 'Coming soon'}</span>
      <h3>${esc(p.name)}</h3><p class="tl">${esc(p.tagline)}</p>
      ${p.contact ? '<div class="price">Custom</div><p class="min">Priced for your group</p>'
        : `<div class="price">${money(rate)}<small> / member / month</small></div><p class="min">Minimum ${money(p.minimumMonthly)} a month${cycle === 'annual' ? ', paid yearly' : ''}</p>`}
      <ul>${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      ${p.available ? '<a class="btn block" href="/start/">Start free trial</a>' : p.contact ? '<a class="btn ghost block" href="#contact">Get in touch</a>' : '<a class="btn ghost block" href="#contact">Ask about it</a>'}
    </article>`;
  }).join('');
}

function calc() {
  const n = Number($('#people').value);
  $('#peopleOut').textContent = n === 500 ? '500+' : n;
  const p = plans.find((x) => x.available);
  if (!p) return;
  const rate = cycle === 'annual' ? p.annual : p.monthly;
  const per = Math.max(rate * n, p.minimumMonthly);
  $('#calcPrice').textContent = money(per);
  $('#calcNote').textContent = `a month on ${p.name}, plus GST${cycle === 'annual' ? ` (${money(per * 12)} a year)` : ''}${rate * n < p.minimumMonthly ? '. Minimum applies' : ''}`;
}

document.querySelectorAll('.cycle button').forEach((b) => b.onclick = () => {
  cycle = b.dataset.c;
  document.querySelectorAll('.cycle button').forEach((x) => x.classList.toggle('on', x === b));
  drawPlans(); calc();
});
$('#people').addEventListener('input', calc);

fetch('/api/start/plans').then((r) => r.json()).then((info) => { plans = info.plans || []; drawPlans(); calc(); })
  .catch(() => { $('#plans').innerHTML = '<p class="muted">Prices couldn’t load. Please refresh the page.</p>'; });

// Contact form
$('#enquiry').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget, out = $('#enqOut'), btn = f.querySelector('button');
  const body = Object.fromEntries(new FormData(f));
  if (!body.name.trim()) { out.innerHTML = '<div class="bad-msg">Please tell us your name.</div>'; f.name.focus(); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) { out.innerHTML = '<div class="bad-msg">Please check your email address.</div>'; f.email.focus(); return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    const r = await fetch('/api/site/enquiry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Couldn’t send. Please try again.');
    f.reset();
    out.innerHTML = '<div class="ok-msg">Thanks! Your message is with us and we’ll be in touch soon.</div>';
  } catch (err) { out.innerHTML = `<div class="bad-msg">${esc(err.message)}</div>`; }
  btn.disabled = false; btn.textContent = 'Send';
});

// "Is it for me?": six questions, one at a time, then an honest answer with a plan, a rough price
// and only the reasons that apply. "Talk to us" fills in the contact form with the answers.
const FIT = [
  ['compliant', 'Is your organisation currently compliant?', ['Yes, and I can prove it', 'Mostly, I think', 'I’m honestly not sure', 'No, we have gaps']],
  ['tracking', 'How do you keep track of qualifications today?', ['Spreadsheet or paper', 'Another app', 'Each person looks after their own', 'We don’t really']],
  ['people', 'How many staff and volunteers do you have?', ['Under 20', '20–100', '100–500', 'Over 500']],
  ['children', 'Do any of them work with children?', ['Yes', 'No']],
  ['equipment', 'Do you have safety equipment or daily routines to check?', ['Yes', 'No']],
  ['multi', 'Do you run more than one location, business or club?', ['Yes', 'No']],
];
const fitAns = {};
let fitStep = 0;
const SIZE = { 'Under 20': 15, '20–100': 50, '100–500': 250 };
function drawFit() {
  const box = $('#fitbox');
  if (fitStep < FIT.length) {
    const [id, q, opts] = FIT[fitStep];
    box.innerHTML = `<div class="fit-top"><span>Question ${fitStep + 1} of ${FIT.length}</span><div class="fit-bar"><i style="width:${(fitStep / FIT.length) * 100}%"></i></div></div>
      <h3>${esc(q)}</h3><div class="fit-opts">${opts.map((o) => `<button type="button" class="${fitAns[id] === o ? 'on' : ''}" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div>
      ${fitStep ? '<button type="button" class="fit-back">‹ Back</button>' : ''}`;
    box.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => { fitAns[id] = b.dataset.o; fitStep++; drawFit(); });
    box.querySelector('.fit-back')?.addEventListener('click', () => { fitStep--; drawFit(); });
    return;
  }
  const a = fitAns, big = a.people === 'Over 500', plus = a.equipment === 'Yes';
  const pid = big ? 'enterprise' : plus ? 'plus' : 'basic', p = plans.find((x) => x.id === pid);
  const price = p && !p.contact ? Math.max(p.monthly * SIZE[a.people], p.minimumMonthly) : null;
  // Honest: small, already compliant, a system that works, no children or equipment
  const notYet = a.compliant === 'Yes, and I can prove it' && a.people === 'Under 20' && a.children === 'No' && a.equipment === 'No' && a.tracking !== 'We don’t really';
  const reasons = [
    a.compliant !== 'Yes, and I can prove it' ? ['Know where you stand', 'See exactly who is and isn’t compliant for their role, at a glance, and prove it with one report.'] : null,
    ['Spreadsheet or paper', 'We don’t really'].includes(a.tracking) ? ['No more chasing', 'People keep their own qualifications up to date on their phone. SportsVIA checks every certificate and reminds them before anything expires.'] : null,
    a.tracking === 'Another app' ? ['Everything in one place', 'Qualifications, compliance and reports together, checked by SportsVIA, not just stored.'] : null,
    a.children === 'Yes' ? ['Working with Children, sorted', `Checks for every state and the QLD Blue Card register${plus ? ', plus a child safety concern form people can use anonymously' : ''}.`] : null,
    plus ? ['Equipment you can rely on', 'Inspections and daily checklists with QR codes, so problems are found and fixed, plus incident and maintenance reports.'] : null,
    a.multi === 'Yes' ? ['Every location covered', 'Locations, businesses and clubs with their own admins, and one view across all of them.'] : null,
  ].filter(Boolean);
  $('#fitbox').innerHTML = `<div class="fit-res"><span class="kicker">Our suggestion</span>
    <h3>${notYet ? 'You might not need us yet' : big ? 'Talk to us about Enterprise' : `${esc(p?.name || pid)} plan`}</h3>
    ${notYet ? '<p>Honestly, if you’re small, already compliant and your system works, SportsVIA may not be worth it for you yet. It earns its keep when chasing certificates and expiry dates starts eating your time, or when you take on children’s programs or equipment checks. Your staff can still use the free passport.</p>' : ''}
    ${reasons.length && !notYet ? `<ul class="fit-why">${reasons.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ul>` : ''}
    ${price != null && !notYet ? `<div class="fit-price"><b>about ${money(price)} a month</b><small>For about ${SIZE[a.people]} active members on ${esc(p.name)}, plus GST. A rough guide: you pay for active members, counted daily.</small></div>` : ''}
    ${big ? '<div class="fit-price"><b>Priced for your group</b><small>Over 500 people: we’ll set it up and price it with you.</small></div>' : ''}
    <div class="fit-btns">${big || notYet ? '' : '<a class="btn" href="/start/">Start your free trial</a>'}<button type="button" class="btn ${big ? '' : 'ghost'}" id="fittalk">Talk to us</button><button type="button" class="fit-back" id="fitagain">Start again</button></div></div>`;
  $('#fitagain').onclick = () => { fitStep = 0; Object.keys(fitAns).forEach((k) => delete fitAns[k]); drawFit(); };
  $('#fittalk').onclick = () => {
    const f = $('#enquiry');
    f.people.value = { 'Under 20': 'Under 20', '20–100': '20–100', '100–500': '100–500', 'Over 500': '500+' }[a.people] || '';
    f.message.value = `From the “Is SportsVIA right for you?” check (suggested: ${notYet ? 'not yet' : p ? p.name : pid}):\n${FIT.map(([id, q]) => `• ${q} ${a[id]}`).join('\n')}\n\n`;
    $('#contact').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => f.name.focus({ preventScroll: true }), 600);
  };
}
drawFit();

