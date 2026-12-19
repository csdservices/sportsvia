// The SportsVIA team: who works in the Control Centre and what each person can do.
// Each staff member has one role; a role is a set of permissions. Owners can add staff,
// change roles and make their own roles. People listed in ADMIN_EMAILS are always owners.
import { json, HttpError, newId, parseJSON } from './util.js';
import { all, first, run, audit } from './data.js';

export const PERMS = [
  ['check', 'Check qualifications', 'Verification queue, Blue Card notices, qualification requests and the qualification list'],
  ['customers', 'View customers and people', 'Customers, people, search, notes and follow-ups, and the activity log'],
  ['support', 'Support', 'Answer support requests, and open an organisation’s portal read-only to help them'],
  ['sales', 'Sales', 'Pipeline, website enquiries, referrals, announcements and setting up new customers'],
  ['billing', 'Billing and licences', 'Business dashboard, invoices, licence keys, subscriptions and deactivating customers'],
  ['system', 'System', 'Reports, data protection, the demo, emails and pilot testers'],
  ['team', 'Manage the SportsVIA team', 'Add or remove staff, change their roles and edit roles'],
];
export const ALL_PERMS = PERMS.map(([k]) => k);
const envOwners = (env) => String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

// What this signed-in person can do in the Control Centre
export async function permsOf(db, person) {
  if (!person?.is_platform_admin) return [];
  const id = person.platform_role || 'owner';
  if (id === 'owner') return ALL_PERMS;
  const r = await first(db, 'SELECT perms FROM sv_roles WHERE id = ?', id);
  return (parseJSON(r?.perms, []) || []).filter((x) => ALL_PERMS.includes(x));
}

// Which permission each Control Centre address needs (null: any SportsVIA staff member)
export function permFor(p, m) {
  if (p === '/admin/today') return null;
  if (/^\/admin\/(queue|records|bluecard-notices|sa-certificates|qualification-requests|qual-types)(\/|$)/.test(p)) return 'check';
  if (/^\/admin\/organisations\/[^/]+\/(subscription|deactivate|reactivate)$/.test(p)) return 'billing';
  if (/^\/admin\/(business|invoices|licences|settings)(\/|$|\.)/.test(p)) return 'billing';
  if (/^\/admin\/(enquiries|referrals|announcements|org-users)(\/|$)/.test(p)) return 'sales';
  if (p === '/admin/organisations' && m === 'POST') return 'sales';
  if (/^\/admin\/(customers|people|search|activity|notes|tasks|organisations)(\/|$)/.test(p)) return 'customers';
  if (/^\/admin\/support(\/|$)/.test(p)) return 'support';
  if (/^\/admin\/team(\/|$)/.test(p)) return 'team';
  return 'system'; // reports, protection, demo, emails, pilot, reminders and anything new
}

// Signing in: owners from ADMIN_EMAILS, and anyone added to the team before they had an account
export async function grantOnSignIn(db, env, person) {
  const email = String(person.email || '').toLowerCase();
  if (envOwners(env).includes(email)) {
    if (!person.is_platform_admin || person.platform_role !== 'owner') await run(db, "UPDATE people SET is_platform_admin = 1, platform_role = 'owner' WHERE id = ?", person.id);
    return;
  }
  const inv = await first(db, 'SELECT role FROM sv_team_invites WHERE email = ?', email);
  if (inv) {
    await run(db, 'UPDATE people SET is_platform_admin = 1, platform_role = ? WHERE id = ?', inv.role, person.id);
    await run(db, 'DELETE FROM sv_team_invites WHERE email = ?', email);
    await audit(db, person.id, 'sv_team_joined', 'person', person.id, { role: inv.role });
  }
}

const cleanPerms = (list) => [...new Set((Array.isArray(list) ? list : []).filter((x) => ALL_PERMS.includes(x)))];

export async function teamApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  const owners = envOwners(env);
  const body = async () => { try { return await request.json(); } catch { return {}; } };
  const roleExists = async (id) => !!(await first(db, 'SELECT 1 AS x FROM sv_roles WHERE id = ?', id));
  const ownerCount = async () => (await first(db, "SELECT count(*) AS n FROM people WHERE is_platform_admin = 1 AND COALESCE(platform_role, 'owner') = 'owner' AND closed_at IS NULL")).n;

  if (p === '/admin/team' && m === 'GET') {
    const roles = await all(db, "SELECT id, name, perms, builtin FROM sv_roles ORDER BY id = 'owner' DESC, builtin DESC, name");
    const staff = await all(db, `SELECT id, email, given_name, family_name, COALESCE(platform_role, 'owner') AS role, totp_enabled_at, photo_key,
      (SELECT max(at) FROM audit_log WHERE actor_id = people.id) AS last_seen FROM people WHERE is_platform_admin = 1 AND closed_at IS NULL ORDER BY given_name, family_name`);
    const invites = await all(db, 'SELECT email, role, created_at FROM sv_team_invites ORDER BY created_at DESC');
    return json({
      perms: PERMS.map(([key, label, sub]) => ({ key, label, sub })),
      roles: roles.map((r) => ({ id: r.id, name: r.name, perms: r.id === 'owner' ? ALL_PERMS : cleanPerms(parseJSON(r.perms, [])), builtin: !!r.builtin, count: staff.filter((s) => s.role === r.id).length })),
      staff: staff.map((s) => ({ id: s.id, email: s.email, name: `${s.given_name || ''} ${s.family_name || ''}`.trim() || s.email, role: s.role,
        fromSettings: owners.includes(String(s.email).toLowerCase()), twoStep: !!s.totp_enabled_at, lastSeen: s.last_seen, you: s.id === person.id })),
      invites: invites.map((i) => ({ email: i.email, role: i.role, at: i.created_at })),
    });
  }
  // Add someone to the team by email (now if they have an account, otherwise when they first sign in)
  if (p === '/admin/team' && m === 'POST') {
    const b = await body();
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Please enter their email address');
    if (!(await roleExists(b.role))) throw new HttpError(400, 'Please choose a role');
    const who = await first(db, 'SELECT id, is_platform_admin FROM people WHERE lower(email) = ? AND closed_at IS NULL', email);
    if (who?.is_platform_admin) throw new HttpError(409, 'They’re already on the SportsVIA team');
    if (who) {
      await run(db, 'UPDATE people SET is_platform_admin = 1, platform_role = ? WHERE id = ?', b.role, who.id);
      await audit(db, person.id, 'sv_team_added', 'person', who.id, { role: b.role });
      return json({ ok: true, added: true }, 201);
    }
    await run(db, 'INSERT INTO sv_team_invites (email, role, invited_by) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET role = excluded.role', email, b.role, person.id);
    await audit(db, person.id, 'sv_team_invited', 'person', null, { email, role: b.role });
    return json({ ok: true, invited: true }, 201);
  }
  let mm;
  if ((mm = p.match(/^\/admin\/team\/invites\/(.+)$/)) && m === 'DELETE') {
    await run(db, 'DELETE FROM sv_team_invites WHERE email = ?', decodeURIComponent(mm[1]).toLowerCase());
    return json({ ok: true });
  }
  // Roles: make your own, change what a role can do, remove one nobody has
  if (p === '/admin/team/roles' && m === 'POST') {
    const b = await body(), name = String(b.name || '').trim().slice(0, 60), perms = cleanPerms(b.perms);
    if (!name) throw new HttpError(400, 'Please give the role a name');
    if (!perms.length) throw new HttpError(400, 'Tick at least one thing this role can do');
    const id = newId();
    await run(db, 'INSERT INTO sv_roles (id, name, perms) VALUES (?, ?, ?)', id, name, JSON.stringify(perms));
    await audit(db, person.id, 'sv_role_created', 'role', id, { name, perms });
    return json({ id }, 201);
  }
  if ((mm = p.match(/^\/admin\/team\/roles\/([^/]+)$/))) {
    const r = await first(db, 'SELECT * FROM sv_roles WHERE id = ?', mm[1]);
    if (!r) throw new HttpError(404, 'Not found');
    if (r.id === 'owner') throw new HttpError(409, 'The Owner role always has full access');
    if (m === 'POST') {
      const b = await body(), name = String(b.name || r.name).trim().slice(0, 60), perms = cleanPerms(b.perms);
      if (!perms.length) throw new HttpError(400, 'Tick at least one thing this role can do');
      await run(db, 'UPDATE sv_roles SET name = ?, perms = ? WHERE id = ?', name, JSON.stringify(perms), r.id);
      await audit(db, person.id, 'sv_role_changed', 'role', r.id, { name, perms });
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      if (r.builtin) throw new HttpError(409, 'Built-in roles can’t be removed');
      const used = await first(db, 'SELECT (SELECT count(*) FROM people WHERE is_platform_admin = 1 AND platform_role = ?) + (SELECT count(*) FROM sv_team_invites WHERE role = ?) AS n', r.id, r.id);
      if (used.n) throw new HttpError(409, 'Move everyone with this role to another role first');
      await run(db, 'DELETE FROM sv_roles WHERE id = ?', r.id);
      await audit(db, person.id, 'sv_role_removed', 'role', r.id, { name: r.name });
      return json({ ok: true });
    }
  }
  // One staff member: change their role, or take them off the team
  if ((mm = p.match(/^\/admin\/team\/([^/]+)$/))) {
    const who = await first(db, "SELECT id, email, COALESCE(platform_role, 'owner') AS role FROM people WHERE id = ? AND is_platform_admin = 1", mm[1]);
    if (!who) throw new HttpError(404, 'Not on the team');
    if (owners.includes(String(who.email).toLowerCase())) throw new HttpError(409, 'This person is an owner through the ADMIN_EMAILS setting in Cloudflare. Change it there.');
    const lastOwner = who.role === 'owner' && (await ownerCount()) <= 1;
    if (m === 'POST') {
      const b = await body();
      if (!(await roleExists(b.role))) throw new HttpError(400, 'Please choose a role');
      if (lastOwner && b.role !== 'owner') throw new HttpError(409, 'The team needs at least one owner');
      await run(db, 'UPDATE people SET platform_role = ? WHERE id = ?', b.role, who.id);
      await audit(db, person.id, 'sv_team_role_changed', 'person', who.id, { from: who.role, to: b.role });
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      if (who.id === person.id) throw new HttpError(409, 'You can’t remove yourself. Ask another owner.');
      if (lastOwner) throw new HttpError(409, 'The team needs at least one owner');
      await run(db, 'UPDATE people SET is_platform_admin = 0, platform_role = NULL WHERE id = ?', who.id);
      await audit(db, person.id, 'sv_team_removed', 'person', who.id, { role: who.role });
      return json({ ok: true });
    }
  }
  return null;
}
