// Online billing with Stripe. Off until SportsVIA is ready to take payments.
//
// Switching it on (see README "Billing"):
//   BILLING_MODE            "off" (default), "test" (Stripe test keys) or "live"
//   STRIPE_SECRET_KEY       secret   sk_test_… or sk_live_…
//   STRIPE_WEBHOOK_SECRET   secret   whsec_… from the webhook pointed at /api/billing/webhook
//   STRIPE_PRICE_BASIC_MONTHLY, STRIPE_PRICE_BASIC_ANNUAL (and _PLUS_, _PRO_ later)
//                           Stripe price ids: per unit, recurring, in AUD, unit amount = the per-member rate
//   STRIPE_GST_RATE         optional tax rate id (10% GST, exclusive) added to every subscription
//
// How usage billing works: each organisation has one subscription whose quantity is its active
// member count (linked with a current role, including people starting later). Every day the
// count is saved in usage_daily, and when it has changed, the subscription quantity is updated
// (Stripe prorates the difference onto the next invoice). The plan's monthly minimum is kept by
// never sending a quantity below minimumMonthly / rate.
import { json, HttpError, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';
import { planById } from './plans.js';

export const billingMode = (env) => (['test', 'live'].includes(env.BILLING_MODE) && env.STRIPE_SECRET_KEY ? env.BILLING_MODE : 'off');
export const billingOn = (env) => billingMode(env) !== 'off';

const priceId = (env, plan, cycle) => env[`STRIPE_PRICE_${plan.toUpperCase()}_${cycle === 'annual' ? 'ANNUAL' : 'MONTHLY'}`] || null;

// Members charged for, with the plan's minimum applied
export function billedQuantity(plan, members, cycle = 'monthly') {
  if (!plan || plan.contact) return members;
  const rate = cycle === 'annual' ? plan.annual : plan.monthly;
  return Math.max(members, Math.ceil(plan.minimumMonthly / rate));
}

// Stripe's API takes form-encoded bodies with nested keys: a[b][0]=c
export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export async function stripe(env, method, path, params, { idempotencyKey } = {}) {
  const res = await (env.STRIPE_FETCH || fetch)(`https://api.stripe.com/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded', ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
    body: method === 'GET' ? undefined : formEncode(params || {}).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Payment provider: ${body.error?.message || res.status}`);
  return body;
}

// ---------------------------------------------------------------- checkout and the billing portal
export async function startCheckout(env, { org, plan, cycle, members, person, appUrl }) {
  const price = priceId(env, plan.id, cycle);
  if (!price) throw new HttpError(503, `Online payment for ${plan.name} (${cycle}) isn’t set up yet. Please contact SportsVIA.`);
  const back = `${appUrl}/start/#/plan?org=${encodeURIComponent(org.id)}`;
  const session = await stripe(env, 'POST', '/checkout/sessions', {
    mode: 'subscription',
    client_reference_id: org.id,
    ...(org.stripe_customer_id ? { customer: org.stripe_customer_id } : { customer_email: org.billing_email || person.email }),
    line_items: [{ price, quantity: billedQuantity(plan, members, cycle) }],
    subscription_data: { metadata: { org_id: org.id, plan: plan.id, cycle }, ...(env.STRIPE_GST_RATE ? { default_tax_rates: [env.STRIPE_GST_RATE] } : {}) },
    metadata: { org_id: org.id, plan: plan.id, cycle, person_id: person.id },
    tax_id_collection: { enabled: true },
    billing_address_collection: 'required',
    success_url: `${back}&paid=1`,
    cancel_url: back,
  }, { idempotencyKey: `checkout-${org.id}-${plan.id}-${cycle}-${todayBrisbane()}-${members}` });
  return session.url;
}

export async function portalLink(env, org, appUrl) {
  if (!org.stripe_customer_id) throw new HttpError(409, 'There’s no payment set up for this organisation yet');
  const s = await stripe(env, 'POST', '/billing_portal/sessions', { customer: org.stripe_customer_id, return_url: `${appUrl}/org/#/billing` });
  return s.url;
}

// ---------------------------------------------------------------- webhook
// Stripe signs each event: header "t=<time>,v1=<hex hmac of `${t}.${body}`>"
export async function verifyStripeSignature(secret, header, body, now = Date.now(), toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((x) => x.split('=')).filter((x) => x.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = header.split(',').filter((x) => x.trim().startsWith('v1=')).map((x) => x.trim().slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length || Math.abs(now / 1000 - t) > toleranceSec) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  return sigs.some((s) => s.length === hex.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ hex.charCodeAt(i)), 0) === 0);
}

const isoFromUnix = (s) => (s ? new Date(s * 1000).toISOString() : null);

export async function handleWebhook(request, env) {
  const body = await request.text();
  if (!(await verifyStripeSignature(env.STRIPE_WEBHOOK_SECRET, request.headers.get('stripe-signature'), body))) throw new HttpError(400, 'Bad signature');
  const ev = JSON.parse(body);
  const db = env.DB;
  if (await first(db, 'SELECT 1 AS x FROM billing_events WHERE id = ?', ev.id)) return json({ ok: true, duplicate: true });
  const o = ev.data?.object || {};
  const orgFor = async () => {
    const id = o.metadata?.org_id || o.client_reference_id || o.subscription_details?.metadata?.org_id;
    if (id) return first(db, 'SELECT * FROM organisations WHERE id = ?', id);
    const sub = o.subscription || (o.object === 'subscription' ? o.id : null);
    if (sub) return first(db, 'SELECT * FROM organisations WHERE stripe_subscription_id = ?', sub);
    return o.customer ? first(db, 'SELECT * FROM organisations WHERE stripe_customer_id = ?', o.customer) : null;
  };
  const org = await orgFor();

  if (org && ev.type === 'checkout.session.completed') {
    const plan = planById(o.metadata?.plan) ? o.metadata.plan : 'basic', cycle = o.metadata?.cycle === 'annual' ? 'annual' : 'monthly';
    let itemId = null, qty = null;
    if (o.subscription) {
      try { const sub = await stripe(env, 'GET', `/subscriptions/${o.subscription}`); itemId = sub.items?.data?.[0]?.id || null; qty = sub.items?.data?.[0]?.quantity ?? null; } catch {}
    }
    await run(db, `UPDATE organisations SET account_status = 'active', plan = ?, billing_cycle = ?, plan_chosen_at = datetime('now'), read_only_until = NULL,
      stripe_customer_id = ?, stripe_subscription_id = ?, stripe_item_id = ?, billed_quantity = ?, billing_status = 'active' WHERE id = ?`,
      plan, cycle, o.customer || org.stripe_customer_id, o.subscription || null, itemId, qty, org.id);
    await audit(db, o.metadata?.person_id || null, 'plan_chosen', 'organisation', org.id, { plan, cycle, via: 'stripe', from: org.account_status });
  }
  if (org && ['customer.subscription.updated', 'customer.subscription.deleted'].includes(ev.type)) {
    await run(db, 'UPDATE organisations SET billing_status = ? WHERE id = ?', o.status || null, org.id);
    // Cancelled: the portal goes read-only for 30 days so everything can be downloaded, then closes
    if (ev.type === 'customer.subscription.deleted' && org.account_status === 'active') {
      const until = new Date(Date.now() + 30 * 864e5).toISOString();
      await run(db, "UPDATE organisations SET account_status = 'leaving', read_only_until = ? WHERE id = ?", until, org.id);
      await audit(db, null, 'organisation_leaving', 'organisation', org.id, { readOnlyUntil: until, via: 'stripe' });
    }
  }
  if (org && ev.type.startsWith('invoice.')) {
    await run(db, `INSERT INTO invoices (id, org_id, number, status, total_cents, tax_cents, currency, period_start, period_end, hosted_url, pdf_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET number = excluded.number, status = excluded.status, total_cents = excluded.total_cents, tax_cents = excluded.tax_cents,
        hosted_url = excluded.hosted_url, pdf_url = excluded.pdf_url`,
      o.id, org.id, o.number || null, o.status || null, o.total ?? null, o.tax ?? null, o.currency || 'aud',
      isoFromUnix(o.period_start), isoFromUnix(o.period_end), o.hosted_invoice_url || null, o.invoice_pdf || null);
    if (ev.type === 'invoice.payment_failed') await run(db, "UPDATE organisations SET billing_status = 'past_due' WHERE id = ?", org.id);
  }
  await run(db, 'INSERT INTO billing_events (id, type, org_id) VALUES (?, ?, ?)', ev.id, ev.type, org?.id || null);
  return json({ ok: true });
}

// ---------------------------------------------------------------- daily: count, save, update Stripe
// Saves today's active member count for every organisation (whether or not billing is on), and
// when billing is on, updates each subscription whose quantity has changed.
export async function runUsageJob(env, today = todayBrisbane()) {
  const db = env.DB;
  const counts = await all(db, `SELECT o.id, o.plan, o.billing_cycle, o.stripe_subscription_id, o.stripe_item_id, o.billed_quantity, o.account_status,
      (SELECT count(DISTINCT ms.id) FROM memberships ms JOIN appointments a ON a.membership_id = ms.id
        WHERE ms.org_id = o.id AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)) AS members
    FROM organisations o WHERE o.is_demo = 0 AND (o.account_status IS NULL OR o.account_status != 'closed')`, today);
  if (counts.length) {
    await db.batch(counts.map((c) => db.prepare('INSERT INTO usage_daily (org_id, day, members) VALUES (?, ?, ?) ON CONFLICT(org_id, day) DO UPDATE SET members = excluded.members').bind(c.id, today, c.members)));
  }
  const out = { saved: counts.length, updated: 0, failed: 0 };
  if (!billingOn(env)) return out;
  for (const c of counts) {
    if (!c.stripe_item_id || c.account_status !== 'active') continue;
    const qty = billedQuantity(planById(c.plan), c.members, c.billing_cycle);
    if (qty === c.billed_quantity) continue;
    try {
      await stripe(env, 'POST', `/subscription_items/${c.stripe_item_id}`, { quantity: qty, proration_behavior: 'create_prorations' }, { idempotencyKey: `qty-${c.stripe_item_id}-${today}-${qty}` });
      await run(db, 'UPDATE organisations SET billed_quantity = ? WHERE id = ?', qty, c.id);
      out.updated++;
    } catch (e) { console.error('usage sync', c.id, e.message); out.failed++; }
  }
  return out;
}

// Usage for the Subscription page: today, and the highest count in each of the last 6 months
export async function usageSummary(db, orgId) {
  const rows = await all(db, "SELECT substr(day, 1, 7) AS month, max(members) AS peak, round(avg(members), 1) AS average FROM usage_daily WHERE org_id = ? AND day >= date('now', '+10 hours', 'start of month', '-5 months') GROUP BY month ORDER BY month", orgId);
  return rows;
}

// ---------------------------------------------------------------- billing details (work now; printed on invoices later)
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
export function validAbn(abn) {
  const d = String(abn || '').replace(/\s/g, '');
  if (!/^\d{11}$/.test(d)) return false;
  const digits = d.split('').map(Number); digits[0] -= 1;
  return digits.reduce((s, n, i) => s + n * ABN_WEIGHTS[i], 0) % 89 === 0;
}
export function cleanBillingDetails(body) {
  const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '') || null;
  const d = { billing_name: s(body.name, 120), billing_email: s(body.email, 200)?.toLowerCase() || null, billing_abn: s(body.abn, 20), billing_address: s(body.address, 300) };
  if (d.billing_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.billing_email)) throw new HttpError(400, 'Check the billing email address');
  if (d.billing_abn) { if (!validAbn(d.billing_abn)) throw new HttpError(400, 'That ABN doesn’t look right. It should be 11 digits.'); d.billing_abn = d.billing_abn.replace(/\s/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4'); }
  return d;
}
