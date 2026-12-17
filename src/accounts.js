// Self-serve sign-up API (/api/start/...) used by the /start/ pages, and the daily
// job that sends trial reminders and closes organisations whose read-only time is up.
// The rules themselves (trial length, member cap, prices) live in plans.js.
import { json, HttpError, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';
import { limit } from './security.js';
import { sendEmails, emailLayout } from './email.js';
import { notify } from './notify.js';
import { redeemLicence } from './licences.js';
import { cleanOrgDetails, detailLists } from './orgdetails.js';
import { buildInvoicePdf } from './report.js';
import { billingOn, billingMode, startCheckout, portalLink, usageSummary, cleanBillingDetails, billedQuantity } from './billing.js';
import { PLANS, planById, priceFor, accountState, publicAccount, trialColumns, addDays, TRIAL_DAYS, TRIAL_MEMBER_CAP, READ_ONLY_DAYS } from './plans.js';

// Step one of the sign-up done: a lead in the Control Centre Pipeline, so SportsVIA can follow up if they don't finish
async function signupLead(db, person, orgName) {
  const who = `${person.given_name || ''} ${person.family_name || ''}`.trim() || person.email;
  const fresh = await first(db, 'SELECT phone FROM people WHERE id = ?', person.id);
  const msg = `Started a free trial sign-up but hasn’t finished yet.${fresh?.phone ? ` Mobile ${fresh.phone}.` : ''}`;
  const open = await first(db, "SELECT id FROM enquiries WHERE lower(email) = lower(?) AND message LIKE 'Started a free trial sign-up%' AND stage = 'new'", person.email);
  if (open) await run(db, 'UPDATE enquiries SET name = ?, organisation = ?, message = ?, phone = ? WHERE id = ?', who, orgName, msg, fresh?.phone || null, open.id);
  else await run(db, 'INSERT INTO enquiries (id, name, email, organisation, message, phone) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), who, person.email, orgName, msg, fresh?.phone || null);
}
async function checkNewName(db, name) {
  if (name.length < 2) throw new HttpError(400, 'Please enter your organisation’s name');
  if (await first(db, "SELECT 1 AS x FROM organisations WHERE lower(name) = lower(?) AND ifnull(account_status, '') != 'closed'", name)) {
    throw new HttpError(409, 'There’s already an organisation with this name on SportsVIA. If it’s yours, ask its owner to give you access.');
  }
}
export const plansInfo = () => ({ ...detailLists(), trialDays: TRIAL_DAYS, trialMemberCap: TRIAL_MEMBER_CAP, readOnlyDays: READ_ONLY_DAYS, currency: 'AUD', gst: 'plus GST', plans: PLANS });

// People who count towards the price: linked, holding a current role
export async function billableMembers(db, orgId) {
  const r = await first(db, `SELECT count(DISTINCT ms.id) AS n FROM memberships ms JOIN appointments a ON a.membership_id = ms.id
    WHERE ms.org_id = ? AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)`, orgId, todayBrisbane());
  return r.n;
}
// People who count towards the trial's cap: linked or invited
export async function trialHeadcount(db, orgId) {
  return (await first(db, "SELECT count(*) AS n FROM memberships WHERE org_id = ? AND status IN ('invited','active')", orgId)).n;
}

const appUrl = (env, request) => (env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');
const fmtDate = (iso) => new Date(new Date(iso).getTime() + 10 * 3600e3).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export async function startApi(request, env, person, p, { uniqueId }) {
  const db = env.DB;
  const m = request.method;
  let match;

  // Start a trial: a new organisation with this person as its owner
  // Step one of the sign-up: is the name OK and free? (nothing is created yet)
  if (p === '/name-check' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    await limit(db, `namecheck:${person.id}`, 30, 60, 'Please wait a little before trying again.');
    const orgName = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    await checkNewName(db, orgName);
    await signupLead(db, person, orgName);
    return json({ ok: true });
  }
  if (p === '/organisations' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (name.length < 2) throw new HttpError(400, 'Please enter your organisation’s name');
    if (!body.agree) throw new HttpError(400, 'Please agree to the trial terms and privacy policy');
    const details = cleanOrgDetails({ ...body, contactEmail: body.contactEmail ?? person.email }, { required: true });
    await limit(db, `trial:${person.id}`, 3, 60 * 24, 'You’ve started a few trials today. Please contact SportsVIA if you need another.');
    const already = await first(db, `SELECT o.id, o.name FROM organisations o JOIN org_users u ON u.org_id = o.id
      WHERE u.person_id = ? AND u.role = 'owner' AND o.account_status IN ('trial','leaving') LIMIT 1`, person.id);
    if (already && accountState(await first(db, 'SELECT * FROM organisations WHERE id = ?', already.id)).kind === 'trial') {
      throw new HttpError(409, `You already have a free trial running for ${already.name}.`);
    }
    await checkNewName(db, name);
    const id = await uniqueId(name);
    const cols = trialColumns(person.id);
    // Shared by a passport holder? (their public ID came with the website link)
    const ref = /^[A-Z0-9-]{4,20}$/i.test(String(body.ref || '')) ? await first(db, 'SELECT id FROM people WHERE public_id = ?', String(body.ref).toUpperCase()) : null;
    await run(db, 'INSERT INTO organisations (id, name, account_status, trial_ends_at, signup_by, referred_by) VALUES (?, ?, ?, ?, ?, ?)', id, name, cols.account_status, cols.trial_ends_at, cols.signup_by, ref && ref.id !== person.id ? ref.id : null);
    await run(db, `UPDATE organisations SET ${Object.keys(details).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(details), id);
    await run(db, "INSERT INTO org_users (org_id, person_id, role) VALUES (?, ?, 'owner')", id, person.id);
    await run(db, "UPDATE enquiries SET stage = 'trial', org_id = ?, organisation = ? WHERE lower(email) = lower(?) AND message LIKE 'Started a free trial sign-up%' AND stage = 'new'", id, name, person.email);
    await audit(db, person.id, 'trial_started', 'organisation', id, { name, trialEndsAt: cols.trial_ends_at, industry: details.industry, state: details.address_state, teamSize: details.team_size });
    return json({ id, name, account: publicAccount({ ...cols }) }, 201);
  }

  // An invoice from SportsVIA, as a PDF (owners and admins of that organisation)
  if ((match = p.match(/^\/organisations\/([^/]+)\/invoice\/([\w-]+)$/)) && m === 'GET') {
    const link = await first(db, "SELECT role FROM org_users WHERE org_id = ? AND person_id = ? AND role IN ('owner','admin')", match[1], person.id);
    const inv = link && await first(db, "SELECT * FROM sv_invoices WHERE id = ? AND org_id = ? AND status IN ('sent','paid')", match[2], match[1]);
    if (!inv) throw new HttpError(404, 'Not found');
    const business = Object.fromEntries((await all(db, 'SELECT key, value FROM sv_settings')).map((x) => [x.key, x.value]));
    const pdf = await buildInvoicePdf({ business, invoice: { number: inv.number, billTo: inv.bill_to, lines: JSON.parse(inv.lines || '[]'), subtotal: inv.subtotal_cents / 100, gst: inv.gst_cents / 100,
      total: inv.total_cents / 100, issuedOn: inv.issued_on, dueOn: inv.due_on, status: inv.status, paidOn: inv.paid_on, notes: inv.notes } });
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${inv.number}.pdf"` } });
  }
  // Everything else is about one organisation this person owns or administers
  if (!(match = p.match(/^\/organisations\/([^/]+)(\/[a-z]+)?$/))) throw new HttpError(404, 'Not found');
  const orgId = match[1], action = match[2] || '';
  const org = await first(db, 'SELECT * FROM organisations WHERE id = ?', orgId);
  const link = org && await first(db, 'SELECT role FROM org_users WHERE org_id = ? AND person_id = ?', orgId, person.id);
  if (!org || !link || !['owner', 'admin'].includes(link.role)) throw new HttpError(404, 'Not found');
  const acct = accountState(org);
  if (acct.kind === 'suspended') throw new HttpError(403, 'This organisation’s SportsVIA account has been deactivated. Please contact SportsVIA.');
  // Managed by SportsVIA: they can see their usage, invoices and billing details, but plans are set by SportsVIA
  if (acct.kind === 'unmanaged' && !((action === '' && m === 'GET') || action === '/billing')) throw new HttpError(409, 'This organisation’s account is managed by SportsVIA. Please contact us about your plan.');
  const needOwner = () => { if (link.role !== 'owner') throw new HttpError(403, 'Only the organisation’s owner can do this'); };

  if (action === '' && m === 'GET') {
    const [members, headcount] = await Promise.all([billableMembers(db, orgId), trialHeadcount(db, orgId)]);
    const estimate = (count) => Object.fromEntries(PLANS.map((pl) => [pl.id, { monthly: priceFor(pl, count, 'monthly'), annual: priceFor(pl, count, 'annual') }]));
    const svInvoices = await all(db, "SELECT id, number, status, total_cents, issued_on, due_on, paid_on FROM sv_invoices WHERE org_id = ? AND status IN ('sent','paid') ORDER BY issued_on DESC LIMIT 24", orgId);
    const [usage, invoices] = await Promise.all([usageSummary(db, orgId),
      all(db, 'SELECT id, number, status, total_cents, tax_cents, currency, period_start, period_end, hosted_url, pdf_url, created_at FROM invoices WHERE org_id = ? ORDER BY created_at DESC LIMIT 24', orgId)]);
    return json({ id: org.id, name: org.name, role: link.role, account: publicAccount(org), members, headcount, prices: estimate(members), ...plansInfo(),
      billing: { mode: billingMode(env), connected: !!org.stripe_customer_id, status: org.billing_status || null, billedQuantity: org.billed_quantity ?? null,
        details: { name: org.billing_name || '', email: org.billing_email || '', abn: org.billing_abn || '', address: org.billing_address || '' } },
      svInvoices: svInvoices.map((i) => ({ id: i.id, number: i.number, status: i.status, total: i.total_cents / 100, issuedOn: i.issued_on, dueOn: i.due_on, paidOn: i.paid_on, overdue: i.status === 'sent' && i.due_on < todayBrisbane() })),
      usage, invoices: invoices.map((i) => ({ id: i.id, number: i.number, status: i.status, total: i.total_cents / 100, tax: (i.tax_cents || 0) / 100, currency: (i.currency || 'aud').toUpperCase(),
        periodStart: i.period_start, periodEnd: i.period_end, url: i.hosted_url, pdf: i.pdf_url, createdAt: i.created_at })) });
  }

  // Billing details: name, email, ABN and address for invoices (owners and admins)
  if (action === '/billing' && m === 'POST') {
    const d = cleanBillingDetails(await request.json().catch(() => ({})));
    await run(db, 'UPDATE organisations SET billing_name = ?, billing_email = ?, billing_abn = ?, billing_address = ? WHERE id = ?', d.billing_name, d.billing_email, d.billing_abn, d.billing_address, orgId);
    await audit(db, person.id, 'billing_details_changed', 'organisation', orgId, null);
    return json({ ok: true, details: { name: d.billing_name || '', email: d.billing_email || '', abn: d.billing_abn || '', address: d.billing_address || '' } });
  }

  // Enter a licence key from SportsVIA (owner): the plan runs for the licence's months
  if (action === '/licence' && m === 'POST') {
    needOwner();
    const { code } = await request.json().catch(() => ({}));
    const ends = await redeemLicence(db, org, person, code);
    return json({ ok: true, endsAt: ends, account: publicAccount(await first(db, 'SELECT * FROM organisations WHERE id = ?', orgId)) });
  }

  // Manage payment method, invoices and cancelling in Stripe's billing portal (owner)
  if (action === '/portal' && m === 'POST') {
    needOwner();
    if (!billingOn(env)) throw new HttpError(409, 'Online billing isn’t switched on yet');
    return json({ url: await portalLink(env, org, appUrl(env, request)) });
  }

  // Choose a plan. Payment isn't connected yet: SportsVIA arranges billing with the organisation.
  if (action === '/plan' && m === 'POST') {
    needOwner();
    const body = await request.json().catch(() => ({}));
    const plan = planById(body.plan);
    const cycle = body.cycle === 'annual' ? 'annual' : 'monthly';
    if (!plan) throw new HttpError(400, 'Choose a plan');
    if (plan.contact) throw new HttpError(400, 'Enterprise is arranged with SportsVIA directly. Please get in touch.');
    if (!plan.available) throw new HttpError(400, `${plan.name} is coming soon. Basic and Plus are available now.`);
    if (acct.kind === 'closed') throw new HttpError(409, 'This organisation has closed. Start a new trial to come back.');
    const members = await billableMembers(db, orgId);
    // With online billing on, the plan starts once payment is set up (Stripe tells us through the webhook)
    if (billingOn(env) && !(acct.kind === 'active' && org.stripe_subscription_id)) {
      const url = await startCheckout(env, { org, plan, cycle, members, person, appUrl: appUrl(env, request) });
      await audit(db, person.id, 'checkout_started', 'organisation', orgId, { plan: plan.id, cycle, members, quantity: billedQuantity(plan, members, cycle) });
      return json({ ok: true, checkoutUrl: url });
    }
    await run(db, "UPDATE organisations SET account_status = 'active', plan = ?, billing_cycle = ?, plan_chosen_at = datetime('now'), read_only_until = NULL WHERE id = ?", plan.id, cycle, orgId);
    await audit(db, person.id, 'plan_chosen', 'organisation', orgId, { plan: plan.id, cycle, members, from: acct.kind });
    const updated = await first(db, 'SELECT * FROM organisations WHERE id = ?', orgId);
    return json({ ok: true, account: publicAccount(updated), price: priceFor(plan, members, cycle) });
  }

  // Leave: the portal stays open read-only for 30 days so everything can be downloaded, then closes
  if (action === '/leave' && m === 'POST') {
    needOwner();
    if (acct.kind === 'closed') throw new HttpError(409, 'This organisation has already closed');
    if (acct.kind === 'active') throw new HttpError(409, 'Your plan is active. Please contact SportsVIA to cancel it.');
    const until = acct.kind === 'read_only' ? acct.readOnlyUntil : addDays(new Date().toISOString(), READ_ONLY_DAYS);
    await run(db, "UPDATE organisations SET account_status = 'leaving', read_only_until = ? WHERE id = ?", until, orgId);
    await audit(db, person.id, 'organisation_leaving', 'organisation', orgId, { readOnlyUntil: until, from: acct.kind });
    return json({ ok: true, account: publicAccount({ ...org, account_status: 'leaving', read_only_until: until }) });
  }
  throw new HttpError(404, 'Not found');
}

// ---------------------------------------------------------------- daily job
// Trial reminders to owners (7 days and 2 days left, and the day it ends), and
// closing organisations whose read-only time has run out.
export async function runAccountJobs(env, now = new Date()) {
  const db = env.DB;
  const out = { reminders: 0, closed: 0 };
  const orgs = await all(db, "SELECT * FROM organisations WHERE (account_status IN ('trial','leaving') OR (account_status = 'active' AND plan_ends_at IS NOT NULL)) AND suspended_at IS NULL");
  const emails = [];
  for (const org of orgs) {
    const a = accountState(org, now);
    if (a.kind === 'closed') { await closeOrganisation(db, org); out.closed++; continue; }
    // Reminders: 7 days left, 2 days left, then ended (0)
    if (org.account_status !== 'trial') continue;
    const daysLeft = a.kind === 'trial' ? a.daysLeft : 0;
    const due = daysLeft <= 0 ? 0 : daysLeft <= 2 ? 2 : daysLeft <= 7 ? 7 : null;
    // trial_notice: 0 none yet, 7 or 2 that reminder sent, -1 the "ended" one sent. Each is sent once, in order.
    const rank = (n) => ({ 0: 0, 7: 1, 2: 2, [-1]: 3 })[n] ?? 0;
    if (due === null || rank(due === 0 ? -1 : due) <= rank(org.trial_notice)) continue;
    const owners = await all(db, "SELECT pe.id, pe.email, pe.given_name FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = ? AND u.role = 'owner'", org.id);
    const ended = due === 0;
    const heading = ended ? `${org.name}’s free trial has ended` : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in ${org.name}’s free trial`;
    const intro = ended
      ? `Your portal is now read-only until ${fmtDate(addDays(org.trial_ends_at, READ_ONLY_DAYS))}. Choose a plan to keep going, or download your data before then.`
      : `Your trial ends on ${fmtDate(org.trial_ends_at)}. Choose a plan to keep everything running, or download your data and leave.`;
    for (const o of owners) {
      const { html, text } = emailLayout(env, { heading, intro, button: { label: ended ? 'Choose a plan' : 'See the plans', path: `/start/#/plan?org=${encodeURIComponent(org.id)}` },
        footer: 'Your people’s passports are theirs and aren’t affected, whatever you decide.' });
      emails.push({ to: o.email, personId: o.id, orgId: org.id, kind: 'trial', subject: heading, html, text,
        notify: { title: heading, body: intro, link: `/start/#/plan?org=${encodeURIComponent(org.id)}`, tone: ended ? 'warn' : 'info' } });
    }
    await run(db, 'UPDATE organisations SET trial_notice = ? WHERE id = ?', ended ? -1 : due, org.id);
    out.reminders++;
  }
  await sendEmails(env, emails);
  return out;
}

// Closing: everyone's link ends (their passports are untouched), invitations lapse, the portal shuts
export async function closeOrganisation(db, org) {
  const people = await all(db, "SELECT person_id FROM memberships WHERE org_id = ? AND status = 'active' AND person_id IS NOT NULL", org.id);
  await db.batch([
    db.prepare("UPDATE appointments SET end_date = ? WHERE org_id = ? AND end_date IS NULL").bind(todayBrisbane(), org.id),
    db.prepare("UPDATE memberships SET status = 'ended', ended_at = datetime('now') WHERE org_id = ? AND status IN ('active','invited')").bind(org.id),
    db.prepare("UPDATE organisations SET account_status = 'closed', closed_at = datetime('now') WHERE id = ?").bind(org.id),
  ]);
  await notify(db, people.map((x) => ({ personId: x.person_id, kind: 'org_closed', title: `${org.name} has left SportsVIA`,
    body: 'You’re no longer linked to them. Your passport and qualifications are yours and haven’t changed.', link: '/#/orgs', tone: 'info' })));
  await audit(db, null, 'organisation_closed', 'organisation', org.id, { name: org.name, people: people.length });
}
