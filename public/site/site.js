// SportsVIA website: prices from the same source as the app (/api/start/plans), the calculator, and the contact form.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '');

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
