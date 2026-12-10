// Licence keys and SportsVIA's control of subscriptions (Control Centre), and entering a key (organisation owner).
// A licence gives an organisation a plan for a number of months, billed outside Stripe (an invoice, a promotion).
import { json, HttpError, newId } from './util.js';
import { all, first, run, audit } from './data.js';
import { planById, accountState, publicAccount, addDays } from './plans.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
export function newLicenceCode() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  const c = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('');
  return `SV-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
}
const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^SV/, '');
const addMonths = (iso, n) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString(); };
const keyOut = (k, orgName) => ({ id: k.id, code: k.code, plan: k.plan, planName: planById(k.plan)?.name || k.plan, months: k.months, maxMembers: k.max_members,
  note: k.note, orgId: k.org_id, orgName: orgName || null, createdAt: k.created_at, activatedAt: k.activated_at, endsAt: k.ends_at, revokedAt: k.revoked_at,
  status: k.revoked_at ? 'revoked' : !k.activated_at ? 'unused' : k.ends_at && k.ends_at < new Date().toISOString() ? 'ended' : 'active' });

// Put a licence to use: the organisation is on its plan from now until now + months (or extends a current licence)
export async function activateLicence(db, key, org, personId) {
  if (key.revoked_at) throw new HttpError(400, 'This licence key has been cancelled.');
  if (key.activated_at) throw new HttpError(409, key.org_id === org.id ? 'This licence key is already in use for this organisation.' : 'This licence key has already been used.');
  if (key.org_id && key.org_id !== org.id) throw new HttpError(400, 'This licence key is for a different organisation.');
  const now = new Date().toISOString();
  // Back to back: a new licence starts when the current one ends
  const from = org.plan_ends_at && org.plan_ends_at > now && org.licence_id ? org.plan_ends_at : now;
  const ends = addMonths(from, key.months);
  await db.batch([
    db.prepare('UPDATE licence_keys SET org_id = ?, activated_at = ?, activated_by = ?, ends_at = ? WHERE id = ?').bind(org.id, now, personId, ends, key.id),
    db.prepare(`UPDATE organisations SET account_status = 'active', plan = ?, billing_cycle = 'licence', plan_chosen_at = COALESCE(plan_chosen_at, datetime('now')),
      plan_ends_at = ?, licence_id = ?, read_only_until = NULL, closed_at = NULL WHERE id = ?`).bind(key.plan, ends, key.id, org.id),
  ]);
  await audit(db, personId, 'licence_activated', 'organisation', org.id, { code: key.code, plan: key.plan, months: key.months, endsAt: ends });
  return ends;
}

// ---------------------------------------------------------------- Control Centre
export async function adminLicenceApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  let match;
  if (p === '/admin/licences' && m === 'GET') {
    const keys = await all(db, 'SELECT k.*, o.name AS org_name FROM licence_keys k LEFT JOIN organisations o ON o.id = k.org_id ORDER BY k.created_at DESC LIMIT 500');
    return json(keys.map((k) => keyOut(k, k.org_name)));
  }
  if (p === '/admin/licences' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const plan = planById(b.plan);
    if (!plan) throw new HttpError(400, 'Choose a plan');
    const months = Math.round(Number(b.months));
    if (!(months >= 1 && months <= 60)) throw new HttpError(400, 'Choose a length from 1 to 60 months');
    const maxMembers = b.maxMembers ? Math.max(1, Math.round(Number(b.maxMembers))) : null;
    const org = b.orgId ? await first(db, 'SELECT * FROM organisations WHERE id = ?', String(b.orgId)) : null;
    if (b.orgId && !org) throw new HttpError(404, 'Organisation not found');
    const id = newId(), code = newLicenceCode();
    await run(db, 'INSERT INTO licence_keys (id, code, plan, months, max_members, note, org_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, code, plan.id, months, maxMembers, String(b.note || '').trim().slice(0, 200) || null, org?.id || null, person.id);
    await audit(db, person.id, 'licence_created', 'licence', id, { code, plan: plan.id, months, orgId: org?.id || null });
    if (org && b.activate) await activateLicence(db, await first(db, 'SELECT * FROM licence_keys WHERE id = ?', id), org, person.id);
    return json(keyOut(await first(db, 'SELECT * FROM licence_keys WHERE id = ?', id), org?.name), 201);
  }
  if ((match = p.match(/^\/admin\/licences\/([\w-]+)\/(revoke|activate)$/)) && m === 'POST') {
    const key = await first(db, 'SELECT * FROM licence_keys WHERE id = ?', match[1]);
    if (!key) throw new HttpError(404, 'Licence key not found');
    if (match[2] === 'activate') {
      const b = await request.json().catch(() => ({}));
      const org = await first(db, 'SELECT * FROM organisations WHERE id = ?', String(b.orgId || key.org_id || ''));
      if (!org) throw new HttpError(400, 'Choose the organisation');
      await activateLicence(db, key, org, person.id);
      return json({ ok: true });
    }
    if (key.revoked_at) return json({ ok: true });
    await run(db, "UPDATE licence_keys SET revoked_at = datetime('now') WHERE id = ?", key.id);
    // Cancelling a licence in use ends that organisation's plan now (read-only for 30 days)
    if (key.activated_at) await run(db, "UPDATE organisations SET plan_ends_at = ? WHERE licence_id = ? AND plan_ends_at > ?", new Date().toISOString(), key.id, new Date().toISOString());
    await audit(db, person.id, 'licence_revoked', 'licence', key.id, { code: key.code, orgId: key.org_id });
    return json({ ok: true });
  }
  // Set an organisation's subscription directly
  if ((match = p.match(/^\/admin\/organisations\/([^/]+)\/(subscription|deactivate|reactivate)$/)) && m === 'POST') {
    const org = await first(db, 'SELECT * FROM organisations WHERE id = ?', match[1]);
    if (!org) throw new HttpError(404, 'Organisation not found');
    const b = await request.json().catch(() => ({}));
    if (match[2] === 'deactivate') {
      const reason = String(b.reason || '').trim().slice(0, 300) || null;
      await run(db, "UPDATE organisations SET suspended_at = datetime('now'), suspended_reason = ? WHERE id = ?", reason, org.id);
      await audit(db, person.id, 'organisation_deactivated', 'organisation', org.id, { reason });
      return json({ ok: true });
    }
    if (match[2] === 'reactivate') {
      await run(db, 'UPDATE organisations SET suspended_at = NULL, suspended_reason = NULL WHERE id = ?', org.id);
      await audit(db, person.id, 'organisation_reactivated', 'organisation', org.id, null);
      return json({ ok: true });
    }
    const status = b.status;
    const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const endIso = (d) => new Date(Date.parse(d + 'T00:00:00+10:00') + 864e5).toISOString(); // end of that day, Brisbane
    if (status === 'managed') {
      await run(db, "UPDATE organisations SET account_status = NULL, plan = ?, plan_ends_at = NULL, licence_id = NULL, read_only_until = NULL, closed_at = NULL WHERE id = ?", planById(b.plan)?.id || org.plan || null, org.id);
    } else if (status === 'trial') {
      if (!isDate(b.until)) throw new HttpError(400, 'Choose when the trial ends');
      await run(db, "UPDATE organisations SET account_status = 'trial', trial_ends_at = ?, trial_notice = 0, plan_ends_at = NULL, licence_id = NULL, read_only_until = NULL, closed_at = NULL WHERE id = ?", endIso(b.until), org.id);
    } else if (status === 'active') {
      const plan = planById(b.plan);
      if (!plan) throw new HttpError(400, 'Choose a plan');
      if (b.until && !isDate(b.until)) throw new HttpError(400, 'Check the end date');
      await run(db, `UPDATE organisations SET account_status = 'active', plan = ?, billing_cycle = COALESCE(?, billing_cycle, 'monthly'), plan_chosen_at = COALESCE(plan_chosen_at, datetime('now')),
        plan_ends_at = ?, read_only_until = NULL, closed_at = NULL WHERE id = ?`, plan.id, ['monthly', 'annual', 'licence', 'invoice'].includes(b.cycle) ? b.cycle : null, b.until ? endIso(b.until) : null, org.id);
    } else throw new HttpError(400, 'Choose what they’re on');
    await audit(db, person.id, 'subscription_set', 'organisation', org.id, { status, plan: b.plan || null, until: b.until || null, from: org.account_status || 'managed' });
    return json({ ok: true, account: publicAccount(await first(db, 'SELECT * FROM organisations WHERE id = ?', org.id)) });
  }
  return null;
}

// What the Control Centre shows about an organisation's subscription
export async function subscriptionInfo(db, org) {
  const a = accountState(org);
  const lic = org.licence_id ? await first(db, 'SELECT * FROM licence_keys WHERE id = ?', org.licence_id) : null;
  const keys = await all(db, 'SELECT * FROM licence_keys WHERE org_id = ? ORDER BY created_at DESC LIMIT 20', org.id);
  return { state: a, managed: !org.account_status, plan: org.plan || null, planName: org.plan ? planById(org.plan)?.name || org.plan : null, cycle: org.billing_cycle || null,
    trialEndsAt: org.trial_ends_at || null, planEndsAt: org.plan_ends_at || null, suspendedAt: org.suspended_at || null, suspendedReason: org.suspended_reason || null,
    licence: lic ? keyOut(lic, org.name) : null, keys: keys.map((k) => keyOut(k, org.name)) };
}

// ---------------------------------------------------------------- the organisation's owner enters a key
export async function redeemLicence(db, org, person, code) {
  const c = cleanCode(code);
  if (c.length !== 12) throw new HttpError(400, 'Check the licence key. It looks like SV-XXXX-XXXX-XXXX.');
  const key = await first(db, 'SELECT * FROM licence_keys WHERE code = ?', `SV-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`);
  if (!key) throw new HttpError(404, 'That licence key wasn’t found. Check it, or contact SportsVIA.');
  return activateLicence(db, key, org, person.id);
}
