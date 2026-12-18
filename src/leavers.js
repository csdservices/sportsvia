// When someone unlinks themselves from an organisation, its admins are told straight away
// (bell + email) and it stays under "Requires attention" until an admin acknowledges it by typing CONFIRM.
import { all, first } from './data.js';
import { loadUnits, subtree, unitPath } from './structure.js';
import { notify } from './notify.js';
import { sendEmails, emailLayout } from './email.js';

export async function tellOrgSomeoneLeft(env, mem, person) {
  const db = env.DB;
  const org = await first(db, 'SELECT id, name FROM organisations WHERE id = ?', mem.org_id);
  if (!org) return;
  const units = await loadUnits(db, org.id);
  // The roles that just ended because they left
  const roles = await all(db, `SELECT a.unit_id, po.name FROM appointments a JOIN positions po ON po.id = a.position_id
    WHERE a.membership_id = ? AND a.end_date = ?`, mem.id, mem.ended_on);
  const unitIds = roles.map((r) => r.unit_id).filter(Boolean);
  // Organisation-level owners/admins, and admins of any place they held a role in
  const admins = (await all(db, `SELECT u.person_id, u.unit_id, p.email FROM org_users u JOIN people p ON p.id = u.person_id
    WHERE u.org_id = ? AND u.role IN ('owner','admin') AND p.closed_at IS NULL`, org.id))
    .filter((u) => !u.unit_id || unitIds.some((id) => subtree(units, u.unit_id).has(id)));
  if (!admins.length) return;
  const name = `${person.given_name || ''} ${person.family_name || ''}`.trim() || person.email;
  const roleWords = [...new Set(roles.map((r) => r.name + (r.unit_id ? ` (${unitPath(units, r.unit_id)})` : '')))];
  const title = `${name} unlinked from ${org.name}`;
  const body = `${roleWords.length ? `Their roles ended today: ${roleWords.join(', ')}.` : 'They had no current role.'} Make sure they’re not rostered, then acknowledge it in SportsVIA.`;
  const link = `/org/?org=${encodeURIComponent(org.id)}#/person?left=${encodeURIComponent(mem.id)}`;
  const { html, text } = emailLayout(env, { heading: title, intro: `${name} removed themselves from ${org.name} in their SportsVIA Passport. ${body}`,
    button: { label: 'Review and acknowledge', path: link }, footer: `You’re getting this because you’re an admin for ${org.name}.` });
  const withEmail = admins.filter((u) => u.email);
  await sendEmails(env, withEmail.map((u) => ({ to: u.email, personId: u.person_id, orgId: org.id, kind: 'member_left', subject: title, html, text,
    notify: { audience: 'org', title, body, link, tone: 'bad' } })));
  const noEmail = admins.filter((u) => !u.email);
  if (noEmail.length) await notify(db, noEmail.map((u) => ({ personId: u.person_id, audience: 'org', orgId: org.id, kind: 'member_left', title, body, link, tone: 'bad' })));
}
