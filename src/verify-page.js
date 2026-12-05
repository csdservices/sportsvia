// The page a coordinator sees after scanning someone's Digital ID.
// Server-rendered so it works on any phone camera, with no app or login.
// Shows status and qualification names/expiry only – never card numbers.
import { escapeHtml as e } from './util.js';
import { VERSION } from './version.js';

const OVERALL = {
  cleared: { word: 'COMPLIANT', sub: 'Compliant for all roles', tone: 'ok' },
  cleared_due_soon: { word: 'COMPLIANT', sub: 'Compliant – a renewal is due soon', tone: 'ok' },
  partly_cleared: { word: 'PARTLY COMPLIANT', sub: 'Compliant for some roles only – check the role below', tone: 'warn' },
  not_cleared: { word: 'NON-COMPLIANT', sub: 'Must not work in their role until fixed', tone: 'bad' },
  starting: { word: 'NOT STARTED YET', sub: 'Their role hasn’t started yet – see the start date below', tone: 'warn' },
  no_roles: { word: 'NO ROLE', sub: 'No role has been set up for this person yet', tone: 'warn' },
};
const ROLE = { cleared: ['Compliant', 'ok'], cleared_due_soon: ['Compliant', 'ok'], not_cleared: ['Non-compliant', 'bad'] };
const roleLabel = (r) => (r.status === 'starting' ? [`Starts ${fmtDate(r.startDate)}${r.ready ? '' : ' · not ready'}`, r.ready ? 'ok' : 'warn'] : ROLE[r.status] || ['Check', 'warn']);
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'No expiry');
const REASON = { missing: 'missing', expired: 'expired', pending: 'awaiting verification', incomplete: 'details needed', wrong_state: 'not valid in this state', unavailable: 'not on SportsVIA yet' };
const ICON = {
  ok: '<path d="m5 12 5 5 9-10"/>',
  bad: '<path d="M6 6l12 12M18 6 6 18"/>',
  warn: '<path d="M12 7v6M12 17h.01"/>',
};
const icon = (tone, size = 28) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[tone]}</svg>`;

// Why a requirement is stopping someone, worded for the organisation doing a Role check
function checkReason(q, admin) {
  if (q.blueCard?.notice) return admin ? `Blue Card ${q.blueCard.notice.kind}` : 'Blue Card not valid';
  if (q.result === 'pending') return { organisation: 'waiting for your approval', sportsvia: 'SportsVIA is checking', link: 'not linked in the Blue Card portal', both: 'waiting for your approval and SportsVIA' }[q.pendingWith] || 'being checked';
  if (q.result === 'missing') return q.notApproved ? 'you didn’t approve it' : 'not provided';
  if (q.result === 'wrong_state') return `only valid in ${(q.validIn || []).join(', ')}; this role is in ${q.placeState}`;
  if (q.result === 'unavailable') return `no ${q.placeState || ''} version on SportsVIA yet`;
  if (q.result === 'expired') return q.expires ? `expired ${fmtDate(q.expires)}` : 'expired';
  return REASON[q.result] || q.result;
}
function roleCheckSection(rc, name) {
  if (!rc.linked) return `<section class="rc"><div class="rc-head">Role check · ${e(rc.orgName)}</div>
    <section class="banner warn"><span class="badge">${icon('warn', 34)}</span><div><div class="word">NOT LINKED</div>
    <div class="sub">${e(name)} isn’t linked to ${e(rc.orgName)}. Invite them from the organisation portal before they start.</div></div></section></section>`;
  const o = OVERALL[rc.overall] || OVERALL.no_roles;
  const roles = rc.roles.map((r) => {
    const [label, tone] = roleLabel(r);
    const soon = r.requirements.filter((q) => q.level === 'mandatory' && ['expiring', 'grace', 'due_after_start'].includes(q.result));
    const why = [...r.blocking.map((q) => `<div class="bad-t">${e(q.label)}: ${e(checkReason(q, rc.admin))}</div>`),
      ...soon.map((q) => `<div class="warn-t">${e(q.label)}: ${q.result === 'due_after_start' ? `due by ${fmtDate(q.dueBy)}` : `expires ${fmtDate(q.expires)}`}</div>`)].join('');
    return `<div class="role"><div><strong>${e(r.positionName)}</strong>${r.place ? `<div class="muted">${e(r.place)}</div>` : ''}${why ? `<div class="why">${why}</div>` : ''}</div><span class="pill ${tone}">${icon(tone, 14)} ${label}</span></div>`;
  }).join('') || '<div class="muted">No roles here that you look after.</div>';
  return `<section class="rc"><div class="rc-head">${rc.logoUrl ? `<img src="${e(rc.logoUrl)}" alt="" class="orglogo">` : ''}Role check · ${e(rc.orgName)}</div>
    <section class="banner ${o.tone}"><span class="badge">${icon(o.tone, 34)}</span><div><div class="word">${o.word}</div><div class="sub">${e(o.sub)}</div></div></section>
    <section class="card"><ul class="roles"><li class="org">${roles}</li></ul></section></section>`;
}

export function renderVerifyPage({ kind, summary, checkedAt, roleCheck = [], photo = null }) {
  let body;
  if (kind === 'expired') {
    body = message('bad', 'Code expired', 'This QR code is more than a minute old. Ask the person to open their Digital ID and show you the live code.');
  } else if (kind === 'invalid') {
    body = message('bad', 'Not a valid SportsVIA ID', 'This code could not be verified. It may have been altered. Ask the person to open their Digital ID again.');
  } else {
    const s = summary;
    const current = s.records.filter((r) => ['current', 'expiring', 'grace', 'provisional'].includes(r.state));
    const held = current.filter((r) => r.kind !== 'training');
    const training = current.filter((r) => r.kind === 'training');
    // With organisations: their compliance ticks decide the banner. Without: the personal passport.
    const o = s.overall ? OVERALL[s.overall] : s.passport.tone === 'bad'
      ? { word: 'CHECK DETAILS', sub: `${s.passport.label} – see below`, tone: 'warn' }
      : held.length ? { word: 'VERIFIED', sub: `${held.length} qualification${held.length === 1 ? '' : 's'} verified by SportsVIA`, tone: 'ok' }
      : { word: 'NOTHING VERIFIED', sub: 'No qualifications have been verified yet', tone: 'warn' };
    const roles = s.organisations.map((org) => `<li class="org"><div class="orgname">${org.logoUrl ? `<img src="${e(org.logoUrl)}" alt="" class="orglogo">` : ''}${e(org.orgName)}</div>${org.roles.filter((r) => !r.ended).map((r) => {
      const [label, tone] = roleLabel(r);
      const why = r.blocking.length ? `<div class="why">${r.blocking.map((b) => `${e(b.label)} – ${b.result === 'pending' ? 'being checked' : REASON[b.result] || b.result}`).map((t) => `<div>${t}</div>`).join('')}</div>` : '';
      return `<div class="role"><div><strong>${e(r.positionName)}</strong>${r.place ? `<div class="muted">${e(r.place)}</div>` : ''}${why}</div><span class="pill ${tone}">${icon(tone, 14)} ${label}</span></div>`;
    }).join('') || '<div class="muted">No roles assigned</div>'}</li>`).join('');
    const quals = held.map((q) => `<li><span>${e(q.name)}${q.state === 'provisional' ? ' <em>(provisional)</em>' : ''}</span><span>${fmtDate(q.graceUntil && q.state === 'grace' ? q.graceUntil : q.expires)}</span></li>`).join('');
    const time = checkedAt.toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short', year: 'numeric' });
    const name = `${s.person.givenName} ${s.person.familyName}`.trim();
    body = `
      ${roleCheck.length ? roleCheck.map((rc) => roleCheckSection(rc, name)).join('') + '<h2 class="sep">Their SportsVIA ID</h2>' : `<section class="banner ${o.tone}">
        <span class="badge">${icon(o.tone, 34)}</span>
        <div><div class="word">${o.word}</div><div class="sub">${o.sub}</div></div>
      </section>`}
      <section class="card person">
        ${photo ? `<img class="avatar photo" src="${photo}" alt="Photo of ${e(s.person.givenName)}">` : `<span class="avatar">${e((s.person.givenName[0] || '') + (s.person.familyName[0] || ''))}</span>`}
        <div><div class="name">${e(s.person.givenName)} ${e(s.person.familyName)}</div><div class="muted">ID ${e(s.person.publicId)}</div></div>
      </section>
      ${roles ? `<section class="card"><h2>Organisations and roles</h2><ul class="roles">${roles}</ul></section>` : ''}
      <section class="card"><h2>Verified by SportsVIA</h2><ul class="quals">${quals || '<li class="muted">None verified yet</li>'}</ul></section>
      ${training.length ? `<section class="card"><h2>Staff training</h2><ul class="quals">${training.map((q) => `<li><span>${e(q.name)}<br><small class="muted">Recorded by ${e(q.recordedBy || 'organisation')}</small></span><span>${fmtDate(q.expires)}</span></li>`).join('')}</ul></section>` : ''}
      <p class="foot">Live check at ${e(time)} (Brisbane time). Verified by SportsVIA · v${VERSION}</p>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<title>SportsVIA ID check</title><meta name="robots" content="noindex"><link rel="stylesheet" href="/verify.css"></head>
<body><main><header><img src="/brand/orb.svg" alt="" width="28" height="28"> SportsVIA ID check</header>${body}</main></body></html>`;
}

function message(tone, title, text) {
  return `<section class="banner ${tone}"><span class="badge">${icon(tone, 34)}</span><div><div class="word">${e(title)}</div><div class="sub">${e(text)}</div></div></section>`;
}
