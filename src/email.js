// Sending email. Every email is written to email_log, which is also the reminder
// history organisations see. If email isn't set up yet (no Resend key or sender),
// emails are logged as "not sent" so nothing is lost and SportsVIA can see what
// would have gone out.
import { notify, fromEmail } from './notify.js';
import { newId, todayBrisbane } from './util.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const emailReady = (env) => !!(env.RESEND_API_KEY && env.MAIL_FROM);
export const appUrl = (env) => (env.APP_URL || 'https://sportsvia.csdhello.workers.dev').replace(/\/$/, '');

// msgs: [{ to, personId, orgId, orgIds, kind, subject, html, text, items, sentBy }]
// Returns the same list with status filled in.
export async function sendEmails(env, msgs) {
  if (!msgs.length) return [];
  // Made-up addresses (the demo organisation) are never emailed
  msgs = msgs.map((m) => (/\.invalid$/i.test(m.to || '') ? { ...m, emailOff: true } : m));
  const out = msgs.map((m) => ({ ...m, id: newId(), status: m.emailOff ? 'in_app' : 'not_sent', error: m.emailOff ? 'Email reminders turned off: shown in the app only' : emailReady(env) ? null : 'Email isn’t set up yet' }));
  const toSend = out.filter((m) => !m.emailOff);
  if (emailReady(env)) {
    // Resend takes up to 100 emails per request
    for (let i = 0; i < toSend.length; i += 100) {
      const chunk = toSend.slice(i, i + 100);
      try {
        const res = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify(chunk.map((m) => ({ from: env.MAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text }))),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || `Email service said ${res.status}`);
        chunk.forEach((m, j) => { m.status = 'sent'; m.providerId = body.data?.[j]?.id || null; });
      } catch (e) {
        chunk.forEach((m) => { m.status = 'failed'; m.error = String(e.message || e).slice(0, 300); });
      }
    }
  }
  const db = env.DB;
  for (let i = 0; i < out.length; i += 50) {
    await db.batch(out.slice(i, i + 50).map((m) => db.prepare(`INSERT INTO email_log (id, to_email, person_id, org_id, org_ids, kind, subject, items, status, error, provider_id, sent_by, for_day)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(m.id, m.to, m.personId || null, m.orgId || null, m.orgIds ? JSON.stringify(m.orgIds) : null,
      m.kind, m.subject, JSON.stringify(m.items || []), m.status, m.error || null, m.providerId || null, m.sentBy || null, m.forDay || todayBrisbane())));
  }
  // The same message in the app (the bell)
  await notify(db, out.map(fromEmail).filter(Boolean));
  return out;
}

// A plain, readable email in SportsVIA style
export function emailLayout(env, { heading, intro, items = [], button, footer }) {
  const url = appUrl(env);
  const rows = items.map((it) => `<tr><td style="padding:10px 0;border-top:1px solid #e3e8e5">
      <div style="font-weight:700;color:#13201a">${esc(it.name)}</div>
      <div style="font-size:13px;color:${it.tone === 'bad' ? '#b3261e' : it.tone === 'warn' ? '#8a5a00' : '#4a5a52'}">${esc(it.detail)}</div></td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f2f5f3;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;padding:24px">
    <tr><td style="font-weight:800;font-size:14px;color:#1f6b3d"><img src="${esc(url)}/icons/icon-192.png" width="28" height="28" alt="" style="vertical-align:middle;border-radius:8px;margin-right:8px">SportsVIA Passport</td></tr>
    <tr><td style="padding-top:12px;font-size:22px;font-weight:800;color:#13201a">${esc(heading)}</td></tr>
    <tr><td style="padding-top:8px;font-size:15px;line-height:1.5;color:#2c3a33">${esc(intro)}</td></tr>
    ${rows ? `<tr><td style="padding-top:12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>` : ''}
    <tr><td style="padding-top:20px"><a href="${esc(url + (button?.path || '/'))}" style="display:inline-block;background:#9ee03a;color:#0b1a10;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:24px">${esc(button?.label || 'Open SportsVIA')}</a></td></tr>
    <tr><td style="padding-top:22px;font-size:12px;line-height:1.5;color:#6b7a72">${esc(footer || '')}</td></tr>
  </table></td></tr></table></body></html>`;
  const text = [heading, '', intro, '', ...items.map((it) => `• ${it.name}: ${it.detail}`), '', `${button?.label || 'Open SportsVIA'}: ${url}${button?.path || '/'}`, '', footer || ''].join('\n');
  return { html, text };
}

// "You've been invited" email, sent when an organisation invites someone
export function invitationEmail(env, { org, email, name, roles, personId, sentBy }) {
  const first = String(name || '').trim().split(/\s+/)[0];
  const { html, text } = emailLayout(env, {
    heading: `${org.name} has invited you`,
    intro: `Hi ${first || 'there'}, ${org.name} uses SportsVIA Passport to keep track of staff qualifications. Sign in with this email address to accept, then add your qualifications. It’s free, and your passport stays yours.`,
    items: roles.map((r) => ({ name: r, detail: 'Role offered', tone: 'ok' })),
    button: { label: 'Accept the invitation', path: '/' },
    footer: `You can see exactly what ${org.name} will be able to see before you accept. If you weren’t expecting this, you can ignore it.`,
  });
  return { to: email, personId: personId || null, orgId: org.id, kind: 'invite', subject: `${org.name} has invited you to SportsVIA Passport`, html, text, items: roles.map((r) => ({ name: r })), sentBy,
    notify: { title: `${org.name} wants to link with you`, body: roles.length ? `Role${roles.length > 1 ? 's' : ''} offered: ${roles.join(', ')}. Tap to review and accept.` : 'Tap to review and accept.', link: '/#/orgs', tone: 'info' } };
}
