// Control Centre: running SportsVIA as a business. Dashboard figures, customers and their health,
// notes and follow-up tasks, leads, referrals, invoices sent outside Stripe, announcements,
// search across everything, and the activity log. SportsVIA staff only (checked by the caller).
import { json, HttpError, newId, todayBrisbane, parseJSON } from './util.js';
import { all, first, run, audit } from './data.js';
import { PLANS, planById, accountState, priceFor } from './plans.js';
import { notify } from './notify.js';
import { buildInvoicePdf } from './report.js';

const REAL = 'o.is_demo = 0';
const cents = (n) => Math.round(n * 100);

// Active members (linked with a current role) for every organisation, in one query
async function membersByOrg(db, today = todayBrisbane()) {
  const rows = await all(db, `SELECT ms.org_id, count(DISTINCT ms.id) AS n FROM memberships ms JOIN appointments a ON a.membership_id = ms.id
    WHERE ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?) GROUP BY ms.org_id`, today);
  return Object.fromEntries(rows.map((r) => [r.org_id, r.n]));
}
// What an organisation is worth a month, ex GST (per member with the plan's minimum; yearly at the yearly rate)
function monthlyValue(org, members) {
  const plan = planById(org.plan || 'basic');
  if (!plan || plan.contact) return null;
  return priceFor(plan, members, org.billing_cycle === 'annual' ? 'annual' : 'monthly').perMonth;
}
// Where a customer stands, in a word
function stage(org, a) {
  if (a.kind === 'suspended') return 'deactivated';
  if (a.kind === 'unmanaged') return 'managed';
  if (a.kind === 'trial') return 'trial';
  if (a.kind === 'active') return 'paying';
  if (a.kind === 'read_only') return a.reason === 'trial_ended' ? 'trial_ended' : 'ending';
  return 'closed';
}

// ---------------------------------------------------------------- customers and their health
async function customers(db) {
  const today = todayBrisbane();
  const [orgs, mem, extra, grown, overdue, tasks] = await Promise.all([
    all(db, `SELECT o.* FROM organisations o WHERE ${REAL} ORDER BY o.name`),
    membersByOrg(db, today),
    all(db, `SELECT o.id,
        (SELECT count(*) FROM memberships ms WHERE ms.org_id = o.id AND ms.status = 'invited') AS invited,
        (SELECT count(*) FROM positions p WHERE p.org_id = o.id AND p.active = 1) AS roles,
        (SELECT max(s.created_at) FROM sessions s JOIN org_users u ON u.person_id = s.person_id WHERE u.org_id = o.id) AS lastAdmin,
        (SELECT group_concat(pe.email, ', ') FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = o.id AND u.role = 'owner') AS owners
      FROM organisations o WHERE ${REAL}`),
    all(db, "SELECT org_id, members FROM usage_daily WHERE day = date('now', '+10 hours', '-30 days')"),
    all(db, "SELECT org_id, count(*) AS n, sum(total_cents) AS c FROM sv_invoices WHERE status = 'sent' AND due_on < date('now', '+10 hours') GROUP BY org_id"),
    all(db, "SELECT org_id, count(*) AS n FROM org_notes WHERE kind = 'task' AND done_at IS NULL GROUP BY org_id"),
  ]);
  const ex = Object.fromEntries(extra.map((x) => [x.id, x])), was = Object.fromEntries(grown.map((x) => [x.org_id, x.members]));
  const od = Object.fromEntries(overdue.map((x) => [x.org_id, x])), tk = Object.fromEntries(tasks.map((x) => [x.org_id, x.n]));
  const now = Date.now();
  return orgs.map((o) => {
    const a = accountState(o), st = stage(o, a), e = ex[o.id] || {}, members = mem[o.id] || 0;
    const daysQuiet = e.lastAdmin ? Math.floor((now - Date.parse(e.lastAdmin.replace(' ', 'T') + 'Z')) / 864e5) : null;
    // Health, out of 100: set up (40), using it (35), growing (25)
    const setup = (o.address_state ? 10 : 0) + (e.roles ? 10 : 0) + (e.invited || members ? 10 : 0) + (members ? 10 : 0);
    const engage = daysQuiet === null ? 0 : daysQuiet <= 7 ? 35 : daysQuiet <= 21 ? 20 : daysQuiet <= 45 ? 8 : 0;
    const growth = Math.min(members, 10) * 1.5 + (was[o.id] !== undefined && members > was[o.id] ? 10 : 0);
    const health = Math.round(setup + engage + growth);
    const flags = [];
    if (st === 'trial' && a.daysLeft <= 5 && health < 60) flags.push('At risk');
    if (st === 'trial' && health >= 70) flags.push('Likely to buy');
    if (daysQuiet !== null && daysQuiet > 21 && ['trial', 'paying', 'managed'].includes(st)) flags.push('Quiet');
    if (daysQuiet === null && ['trial', 'paying'].includes(st)) flags.push('Never signed in');
    if (o.plan_ends_at && st === 'paying' && Date.parse(o.plan_ends_at) - now < 30 * 864e5) flags.push('Plan ending');
    if (od[o.id]) flags.push('Invoice overdue');
    return { id: o.id, name: o.name, stage: st, plan: o.plan || null, planName: o.plan ? planById(o.plan)?.name || o.plan : null, cycle: o.billing_cycle || null,
      members, invited: e.invited || 0, roles: e.roles || 0, membersMonthAgo: was[o.id] ?? null, health, flags, lastAdminAt: e.lastAdmin || null, daysQuiet,
      trialEndsAt: o.account_status === 'trial' ? o.trial_ends_at : null, planEndsAt: o.plan_ends_at || null, createdAt: o.created_at, owners: e.owners || '', industry: o.industry || '', contactEmail: o.contact_email || '', contactPhone: o.contact_phone || '', teamSize: o.team_size || '',
      state: o.address_state || null, monthly: ['paying', 'managed'].includes(st) && o.plan ? monthlyValue(o, members) : st === 'trial' ? null : null,
      potential: st === 'trial' ? monthlyValue({ plan: 'basic' }, members) : null, overdue: od[o.id] ? { count: od[o.id].n, total: od[o.id].c / 100 } : null, openTasks: tk[o.id] || 0,
      referredBy: o.referred_by || null };
  });
}

// ---------------------------------------------------------------- the business at a glance
async function business(db) {
  const list = await customers(db);
  const by = (s) => list.filter((c) => c.stage === s);
  const paying = by('paying'), managed = by('managed'), trials = by('trial');
  const mrr = paying.reduce((n, c) => n + (c.monthly || 0), 0) + managed.reduce((n, c) => n + (c.monthly || 0), 0);
  const months = []; { const d = new Date(Date.now() + 10 * 3600e3); d.setUTCDate(1); for (let i = 11; i >= 0; i--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); months.push(x.toISOString().slice(0, 7)); } }
  const since = months[0] + '-01';
  const [created, converted, left, usage, invoiced, paid, people, outstanding] = await Promise.all([
    all(db, `SELECT substr(created_at, 1, 7) AS m, count(*) AS n FROM organisations o WHERE ${REAL} AND created_at >= ? GROUP BY m`, since),
    all(db, "SELECT substr(at, 1, 7) AS m, count(DISTINCT entity_id) AS n FROM audit_log WHERE action IN ('plan_chosen','licence_activated') AND at >= ? GROUP BY m", since),
    all(db, "SELECT substr(at, 1, 7) AS m, count(DISTINCT entity_id) AS n FROM audit_log WHERE action IN ('organisation_leaving','organisation_deactivated') AND at >= ? GROUP BY m", since),
    all(db, `SELECT substr(day, 1, 7) AS m, round(avg(t), 1) AS n FROM (SELECT u.day, sum(u.members) AS t FROM usage_daily u JOIN organisations o ON o.id = u.org_id WHERE ${REAL} AND u.day >= ? GROUP BY u.day) GROUP BY m`, since),
    all(db, "SELECT substr(issued_on, 1, 7) AS m, sum(total_cents) AS c FROM sv_invoices WHERE status != 'void' AND status != 'draft' AND issued_on >= ? GROUP BY m", since),
    all(db, "SELECT substr(paid_on, 1, 7) AS m, sum(total_cents) AS c FROM sv_invoices WHERE status = 'paid' AND paid_on >= ? GROUP BY m", since),
    first(db, "SELECT count(*) AS n, sum(CASE WHEN created_at >= datetime('now', '-30 days') THEN 1 ELSE 0 END) AS recent FROM people WHERE closed_at IS NULL AND is_demo = 0 AND email NOT LIKE '%.invalid'"),
    first(db, "SELECT count(*) AS n, coalesce(sum(total_cents), 0) AS c, coalesce(sum(CASE WHEN due_on < date('now', '+10 hours') THEN total_cents ELSE 0 END), 0) AS overdue FROM sv_invoices WHERE status = 'sent'"),
  ]);
  const series = (rows, key = 'n', scale = 1) => { const m = Object.fromEntries(rows.map((r) => [r.m, r[key] || 0])); return months.map((x) => Math.round(((m[x] || 0) / scale) * 100) / 100); };
  const started = await first(db, `SELECT count(*) AS n FROM organisations o WHERE ${REAL} AND signup_by IS NOT NULL AND created_at >= datetime('now', '-90 days')`);
  const conv = await first(db, `SELECT count(DISTINCT a.entity_id) AS n FROM audit_log a JOIN organisations o ON o.id = a.entity_id WHERE ${REAL} AND a.action IN ('plan_chosen','licence_activated') AND o.created_at >= datetime('now', '-90 days')`);
  return {
    mrr: Math.round(mrr * 100) / 100, arr: Math.round(mrr * 12 * 100) / 100,
    pipeline: Math.round(trials.reduce((n, c) => n + (c.potential || 0), 0) * 100) / 100,
    billedMembers: [...paying, ...managed].reduce((n, c) => n + c.members, 0), allMembers: list.reduce((n, c) => n + c.members, 0),
    counts: { paying: paying.length, managed: managed.length, trial: trials.length, trialEnded: by('trial_ended').length, ending: by('ending').length, deactivated: by('deactivated').length, closed: by('closed').length },
    trialsEndingThisWeek: trials.filter((c) => c.trialEndsAt && Date.parse(c.trialEndsAt) - Date.now() < 7 * 864e5).length,
    conversion90: started.n ? Math.round((conv.n / started.n) * 100) : null, trialsStarted90: started.n,
    atRisk: list.filter((c) => c.flags.includes('At risk') || c.flags.includes('Quiet') || c.flags.includes('Never signed in')).length,
    people: people.n, newPeople30: people.recent || 0,
    invoices: { outstanding: outstanding.c / 100, overdue: outstanding.overdue / 100, count: outstanding.n },
    months, series: { newOrgs: series(created), conversions: series(converted), lost: series(left), members: series(usage), invoiced: series(invoiced, 'c', 100), paid: series(paid, 'c', 100) },
    topCustomers: [...paying, ...managed].sort((a, b) => (b.monthly || 0) - (a.monthly || 0)).slice(0, 5).map((c) => ({ id: c.id, name: c.name, monthly: c.monthly, members: c.members, planName: c.planName })),
    plans: PLANS.map((p) => ({ id: p.id, name: p.name, count: [...paying, ...managed].filter((c) => (c.plan || 'basic') === p.id).length })),
  };
}

// ---------------------------------------------------------------- invoices
const settingKeys = ['business_name', 'abn', 'address', 'email', 'phone', 'bank_name', 'bsb', 'account_number', 'payment_terms_days', 'invoice_note'];
async function settings(db) { return Object.fromEntries((await all(db, 'SELECT key, value FROM sv_settings')).map((r) => [r.key, r.value])); }
async function nextInvoiceNumber(db) {
  const r = await first(db, "SELECT max(CAST(substr(number, 4) AS INTEGER)) AS n FROM sv_invoices WHERE number LIKE 'SV-%'");
  return `SV-${String((r?.n || 0) + 1).padStart(4, '0')}`;
}
const invOut = (i, orgName) => {
  const today = todayBrisbane();
  return { id: i.id, number: i.number, orgId: i.org_id, orgName: orgName ?? null, billTo: i.bill_to, licenceId: i.licence_id, lines: parseJSON(i.lines, []),
    subtotal: i.subtotal_cents / 100, gst: i.gst_cents / 100, total: i.total_cents / 100, issuedOn: i.issued_on, dueOn: i.due_on, status: i.status,
    overdue: i.status === 'sent' && i.due_on < today, sentAt: i.sent_at, paidOn: i.paid_on, notes: i.notes, createdAt: i.created_at };
};
function cleanLines(lines) {
  const out = (Array.isArray(lines) ? lines : []).map((l) => ({ description: String(l.description || '').trim().slice(0, 200), quantity: Math.max(0, Number(l.quantity) || 0), unitCents: Math.round(Number(l.unitPrice ?? l.unitCents / 100) * 100) }))
    .filter((l) => l.description && l.quantity > 0 && Number.isFinite(l.unitCents));
  if (!out.length) throw new HttpError(400, 'Add at least one line with a description, quantity and price');
  return out.slice(0, 30);
}

// ---------------------------------------------------------------- the API
export async function businessApi(request, env, person, p) {
  const db = env.DB, m = request.method, url = new URL(request.url);
  let match;

  if (p === '/admin/business' && m === 'GET') return json(await business(db));
  if (p === '/admin/customers' && m === 'GET') return json(await customers(db));

  // Search across people, organisations, licence keys and invoices
  if (p === '/admin/search' && m === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    if (q.length < 2) return json({ people: [], organisations: [], licences: [], invoices: [] });
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const [people, orgs, keys, invs] = await Promise.all([
      all(db, `SELECT id, given_name, family_name, email, public_id FROM people WHERE closed_at IS NULL AND is_demo = 0 AND (given_name || ' ' || family_name LIKE ? OR email LIKE ? OR public_id LIKE ?) LIMIT 8`, like, like, like),
      all(db, 'SELECT id, name, account_status, suspended_at FROM organisations WHERE name LIKE ? ORDER BY is_demo, name LIMIT 8', like),
      all(db, 'SELECT k.id, k.code, k.plan, o.name AS org FROM licence_keys k LEFT JOIN organisations o ON o.id = k.org_id WHERE k.code LIKE ? OR k.note LIKE ? LIMIT 5', like, like),
      all(db, 'SELECT i.id, i.number, i.total_cents, i.status, o.name AS org FROM sv_invoices i LEFT JOIN organisations o ON o.id = i.org_id WHERE i.number LIKE ? OR i.bill_to LIKE ? OR o.name LIKE ? LIMIT 5', like, like, like),
    ]);
    return json({
      people: people.map((x) => ({ id: x.id, name: `${x.given_name} ${x.family_name}`.trim() || x.email, email: x.email, publicId: x.public_id })),
      organisations: orgs.map((x) => ({ id: x.id, name: x.name, status: x.suspended_at ? 'Deactivated' : x.account_status || 'Managed' })),
      licences: keys.map((x) => ({ id: x.id, code: x.code, plan: x.plan, org: x.org })),
      invoices: invs.map((x) => ({ id: x.id, number: x.number, total: x.total_cents / 100, status: x.status, org: x.org })),
    });
  }

  // Activity log: everything, searchable, newest first
  if (p === '/admin/activity' && m === 'GET') {
    const q = (url.searchParams.get('q') || '').trim(), org = url.searchParams.get('org'), before = Number(url.searchParams.get('before')) || null;
    const where = [], args = [];
    if (q) { where.push("(a.action LIKE ? OR pe.email LIKE ? OR (pe.given_name || ' ' || pe.family_name) LIKE ? OR a.detail LIKE ?)"); const l = `%${q}%`; args.push(l, l, l, l); }
    if (org) { where.push("(a.entity_id = ? OR a.detail LIKE ?)"); args.push(org, `%"orgId":"${org.replace(/"/g, '')}"%`); }
    if (before) { where.push('a.id < ?'); args.push(before); }
    const rows = await all(db, `SELECT a.id, a.action, a.entity, a.entity_id, a.at, a.detail, pe.given_name, pe.family_name, pe.email FROM audit_log a LEFT JOIN people pe ON pe.id = a.actor_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT 60`, ...args);
    return json(rows.map((r) => ({ id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id, at: r.at, by: `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email || null, detail: parseJSON(r.detail, null) })));
  }

  // Notes and follow-up tasks (on an organisation, or general)
  if ((match = p.match(/^\/admin\/organisations\/([^/]+)\/notes$/)) && m === 'GET') {
    return json(await all(db, `SELECT n.*, pe.given_name || ' ' || pe.family_name AS by_name FROM org_notes n LEFT JOIN people pe ON pe.id = n.created_by WHERE n.org_id = ? ORDER BY n.done_at IS NOT NULL, n.created_at DESC LIMIT 100`, match[1]));
  }
  if (p === '/admin/tasks' && m === 'GET') {
    return json(await all(db, `SELECT n.*, o.name AS org_name FROM org_notes n LEFT JOIN organisations o ON o.id = n.org_id WHERE n.kind = 'task' AND n.done_at IS NULL ORDER BY coalesce(n.due_on, '9999'), n.created_at LIMIT 200`));
  }
  if (p === '/admin/notes' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const body = String(b.body || '').trim().slice(0, 2000);
    if (!body) throw new HttpError(400, 'Write the note or task');
    const kind = b.kind === 'task' ? 'task' : 'note';
    const due = kind === 'task' && /^\d{4}-\d{2}-\d{2}$/.test(b.dueOn || '') ? b.dueOn : null;
    const id = newId();
    await run(db, 'INSERT INTO org_notes (id, org_id, kind, body, due_on, created_by) VALUES (?, ?, ?, ?, ?, ?)', id, b.orgId || null, kind, body, due, person.id);
    return json({ id }, 201);
  }
  if ((match = p.match(/^\/admin\/notes\/([\w-]+)$/)) && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (b.delete) await run(db, 'DELETE FROM org_notes WHERE id = ?', match[1]);
    else await run(db, `UPDATE org_notes SET done_at = ${b.done ? "datetime('now')" : 'NULL'} WHERE id = ?`, match[1]);
    return json({ ok: true });
  }

  // Leads: website enquiries moved through stages
  if ((match = p.match(/^\/admin\/enquiries\/([\w-]+)\/stage$/)) && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (!['new', 'contacted', 'demo', 'trial', 'won', 'lost'].includes(b.stage)) throw new HttpError(400, 'Choose a stage');
    await run(db, `UPDATE enquiries SET stage = ?, notes = coalesce(?, notes), org_id = coalesce(?, org_id), handled_at = CASE WHEN ? IN ('won','lost') THEN coalesce(handled_at, datetime('now')) ELSE handled_at END WHERE id = ?`,
      b.stage, b.notes ?? null, b.orgId || null, b.stage, match[1]);
    return json({ ok: true });
  }
  // Referrals: passport holders who brought in organisations
  if (p === '/admin/referrals' && m === 'GET') {
    const rows = await all(db, `SELECT pe.id, pe.given_name, pe.family_name, pe.email, pe.public_id, count(o.id) AS orgs,
        sum(CASE WHEN o.account_status = 'active' AND o.suspended_at IS NULL THEN 1 ELSE 0 END) AS paying, group_concat(o.name, ', ') AS names
      FROM organisations o JOIN people pe ON pe.id = o.referred_by GROUP BY pe.id ORDER BY paying DESC, orgs DESC LIMIT 50`);
    return json(rows.map((r) => ({ id: r.id, name: `${r.given_name} ${r.family_name}`.trim(), email: r.email, publicId: r.public_id, organisations: r.orgs, paying: r.paying, names: r.names })));
  }

  // SportsVIA's business details (printed on invoices)
  if (p === '/admin/settings' && m === 'GET') return json(await settings(db));
  if (p === '/admin/settings' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const stmts = settingKeys.filter((k) => k in b).map((k) => db.prepare('INSERT INTO sv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(b[k] ?? '').trim().slice(0, 500)));
    if (stmts.length) await db.batch(stmts);
    await audit(db, person.id, 'business_details_changed', 'system', null, null);
    return json(await settings(db));
  }

  // Invoices sent outside Stripe (licences, enterprise, anything else)
  if (p === '/admin/invoices' && m === 'GET') {
    const rows = await all(db, 'SELECT i.*, o.name AS org_name FROM sv_invoices i LEFT JOIN organisations o ON o.id = i.org_id ORDER BY i.issued_on DESC, i.number DESC LIMIT 500');
    return json(rows.map((i) => invOut(i, i.org_name)));
  }
  if (p === '/admin/invoices' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const lines = cleanLines(b.lines);
    const org = b.orgId ? await first(db, 'SELECT * FROM organisations WHERE id = ?', String(b.orgId)) : null;
    const s = await settings(db);
    const issued = /^\d{4}-\d{2}-\d{2}$/.test(b.issuedOn || '') ? b.issuedOn : todayBrisbane();
    const terms = Math.max(0, Number(b.termsDays ?? s.payment_terms_days ?? 14) || 14);
    const due = /^\d{4}-\d{2}-\d{2}$/.test(b.dueOn || '') ? b.dueOn : new Date(Date.parse(issued) + terms * 864e5).toISOString().slice(0, 10);
    const subtotal = lines.reduce((n, l) => n + Math.round(l.quantity * l.unitCents), 0), gst = b.noGst ? 0 : Math.round(subtotal * 0.1);
    const billTo = String(b.billTo || (org ? [org.billing_name || org.name, org.billing_abn ? `ABN ${org.billing_abn}` : null, org.billing_address].filter(Boolean).join('\n') : '')).trim().slice(0, 500);
    if (!billTo) throw new HttpError(400, 'Who is the invoice to?');
    const id = newId(), number = await nextInvoiceNumber(db);
    await run(db, `INSERT INTO sv_invoices (id, number, org_id, bill_to, licence_id, lines, subtotal_cents, gst_cents, total_cents, issued_on, due_on, status, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`, id, number, org?.id || null, billTo, b.licenceId || null, JSON.stringify(lines), subtotal, gst, subtotal + gst, issued, due,
      String(b.notes || '').trim().slice(0, 1000) || null, person.id);
    await audit(db, person.id, 'invoice_created', 'invoice', id, { number, orgId: org?.id || null, total: (subtotal + gst) / 100 });
    return json(invOut(await first(db, 'SELECT * FROM sv_invoices WHERE id = ?', id), org?.name), 201);
  }
  if ((match = p.match(/^\/admin\/invoices\/([\w-]+)\/(sent|paid|void|draft)$/)) && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const inv = await first(db, 'SELECT * FROM sv_invoices WHERE id = ?', match[1]);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    const to = match[2];
    if (to === 'paid') await run(db, "UPDATE sv_invoices SET status = 'paid', paid_on = ?, sent_at = coalesce(sent_at, datetime('now')) WHERE id = ?", /^\d{4}-\d{2}-\d{2}$/.test(b.paidOn || '') ? b.paidOn : todayBrisbane(), inv.id);
    else if (to === 'sent') await run(db, "UPDATE sv_invoices SET status = 'sent', sent_at = datetime('now'), paid_on = NULL WHERE id = ?", inv.id);
    else await run(db, 'UPDATE sv_invoices SET status = ?, paid_on = NULL WHERE id = ?', to, inv.id);
    await audit(db, person.id, `invoice_${to}`, 'invoice', inv.id, { number: inv.number, orgId: inv.org_id });
    return json({ ok: true });
  }
  if ((match = p.match(/^\/admin\/invoices\/([\w-]+)\.pdf$/)) && m === 'GET') {
    const inv = await first(db, 'SELECT * FROM sv_invoices WHERE id = ?', match[1]);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    const pdf = await buildInvoicePdf({ invoice: invOut(inv), business: await settings(db) });
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${inv.number}.pdf"` } });
  }

  // Announcements: to every organisation's owners and admins, or to every passport
  if (p === '/admin/announcements' && m === 'GET') return json(await all(db, 'SELECT * FROM announcements ORDER BY created_at DESC LIMIT 50'));
  if (p === '/admin/announcements' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const title = String(b.title || '').trim().slice(0, 120), body = String(b.body || '').trim().slice(0, 1000);
    if (!title) throw new HttpError(400, 'Give it a title');
    const audience = b.audience === 'everyone' ? 'everyone' : 'admins';
    const targets = audience === 'everyone'
      ? (await all(db, "SELECT id FROM people WHERE closed_at IS NULL AND is_demo = 0 AND given_name != ''")).map((r) => ({ personId: r.id, audience: 'staff', orgId: null }))
      : (await all(db, `SELECT DISTINCT u.person_id, u.org_id FROM org_users u JOIN organisations o ON o.id = u.org_id WHERE ${REAL} AND o.suspended_at IS NULL AND u.role IN ('owner','admin')`)).map((r) => ({ personId: r.person_id, audience: 'org', orgId: r.org_id }));
    await notify(db, targets.map((t) => ({ ...t, kind: 'announcement', title, body: body || null, link: b.link || null, tone: 'info' })));
    const id = newId();
    await run(db, 'INSERT INTO announcements (id, title, body, audience, sent_to, created_by) VALUES (?, ?, ?, ?, ?, ?)', id, title, body || null, audience, targets.length, person.id);
    await audit(db, person.id, 'announcement_sent', 'announcement', id, { audience, people: targets.length });
    return json({ id, sentTo: targets.length }, 201);
  }
  return null;
}
