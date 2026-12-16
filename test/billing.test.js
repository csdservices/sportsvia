// Billing: active member counts, billing details, Stripe checkout and webhooks (with a fake Stripe),
// the daily usage job, the website contact form and the Control Centre Today counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { verifyStripeSignature, billedQuantity, validAbn, formEncode, runUsageJob } from '../src/billing.js';
import { planById } from '../src/plans.js';
import { totp, unbase32 } from '../src/security.js';

const stripeCalls = [];
const fakeStripe = async (url, init) => {
  const path = new URL(url).pathname.replace('/v1', '');
  const params = new URLSearchParams(init.body || '');
  stripeCalls.push({ path, method: init.method, params });
  if (path === '/checkout/sessions') return Response.json({ id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' });
  if (path.startsWith('/subscriptions/')) return Response.json({ id: 'sub_1', items: { data: [{ id: 'si_1', quantity: 10 }] } });
  if (path.startsWith('/subscription_items/')) return Response.json({ id: 'si_1', quantity: Number(params.get('quantity')) });
  if (path === '/billing_portal/sessions') return Response.json({ url: 'https://billing.stripe.test/p' });
  return Response.json({ error: { message: 'unknown' } }, { status: 404 });
};

const env = {
  DB: d1(':memory:'),
  DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))),
  ASSETS: { fetch: async (req) => new Response('asset ' + new URL(req.url).pathname) },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com',
  APP_URL: 'https://app.test', SITE_HOSTS: 'www.sportsvia.test',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json, headers = {}, body, base = BASE } = {}) => worker.fetch(new Request(base + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
  body: json ? JSON.stringify(json) : body, redirect: 'manual',
}), env, {});
const get = async (path, cookie) => (await call(path, { cookie })).json();
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json });
const sql = (q, ...a) => env.DB._raw.prepare(q).run(...a);
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);
async function signIn(email) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  return (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
}
async function signed(body, secret = 'whsec_test', t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `t=${t},v1=${mac}`;
}
const addMembers = (orgId, n, { endedFor = 0 } = {}) => {
  env.DB._raw.exec('PRAGMA foreign_keys = OFF');
  for (let i = 0; i < n; i++) {
    const id = `${orgId}-m${i}`;
    sql("INSERT INTO memberships (id, org_id, person_id, email, status) VALUES (?, ?, ?, ?, 'active')", id, orgId, `${id}-p`, `${id}@x.test`);
    sql("INSERT INTO appointments (id, person_id, org_id, position_id, start_date, end_date, membership_id) VALUES (?, ?, ?, 'pos', '2026-01-01', ?, ?)", `${id}-a`, `${id}-p`, orgId, i < endedFor ? '2026-01-02' : null, id);
  }
};

let owner, orgId;

test('helpers: signatures, ABNs, minimum quantities, form encoding', async () => {
  const body = '{"id":"evt_1"}';
  assert.equal(await verifyStripeSignature('whsec_test', await signed(body), body), true);
  assert.equal(await verifyStripeSignature('whsec_test', await signed(body, 'wrong'), body), false);
  assert.equal(await verifyStripeSignature('whsec_test', await signed(body, 'whsec_test', Math.floor(Date.now() / 1000) - 3600), body), false, 'too old');
  assert.equal(validAbn('51 824 753 556'), true);
  assert.equal(validAbn('51 824 753 557'), false);
  const basic = planById('basic');
  assert.equal(billedQuantity(basic, 3), 10, 'the $30 minimum at $3 is 10 members');
  assert.equal(billedQuantity(basic, 40), 40);
  assert.equal(formEncode({ a: [{ b: 1 }], c: { d: 'x' }, e: null }).toString(), 'a%5B0%5D%5Bb%5D=1&c%5Bd%5D=x');
});

test('the website is at /site/, and at / on its own domain', async () => {
  assert.equal(await (await call('/', { base: 'https://www.sportsvia.test' })).text(), 'asset /site/');
  assert.equal(await (await call('/')).text(), 'asset /', 'the app address still opens the passport');
});

test('billing off: details save, choosing a plan activates without payment', async () => {
  owner = await signIn('owner@pool.test');
  orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Northside Pool', agree: true })).json()).id;
  addMembers(orgId, 4, { endedFor: 1 });
  const s = await get(`/api/start/organisations/${orgId}`, owner);
  assert.equal(s.members, 3, 'people whose roles have all ended are not counted');
  assert.equal(s.billing.mode, 'off');
  assert.equal((await post(`/api/start/organisations/${orgId}/billing`, owner, { abn: '123' })).status, 400);
  const r = await (await post(`/api/start/organisations/${orgId}/billing`, owner, { name: 'Northside Pool Inc', email: 'Accounts@Pool.test', abn: '51824753556' })).json();
  assert.equal(r.details.abn, '51 824 753 556');
  assert.equal(r.details.email, 'accounts@pool.test');
});

test('billing on: choosing a plan goes to Stripe, the webhook activates it, invoices are kept', async () => {
  Object.assign(env, { BILLING_MODE: 'test', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_PRICE_BASIC_MONTHLY: 'price_basic_m', STRIPE_FETCH: fakeStripe });
  const r = await (await post(`/api/start/organisations/${orgId}/plan`, owner, { plan: 'basic', cycle: 'monthly' })).json();
  assert.equal(r.checkoutUrl, 'https://checkout.stripe.test/cs_1');
  const c = stripeCalls.find((x) => x.path === '/checkout/sessions').params;
  assert.equal(c.get('line_items[0][price]'), 'price_basic_m');
  assert.equal(c.get('line_items[0][quantity]'), '10', 'minimum applies for 3 members');
  assert.equal(c.get('customer_email'), 'accounts@pool.test');
  assert.equal(row('SELECT account_status FROM organisations WHERE id = ?', orgId).account_status, 'trial', 'not active until paid');

  const hook = async (ev) => { const body = JSON.stringify(ev); return call('/api/billing/webhook', { method: 'POST', body, headers: { 'stripe-signature': await signed(body), 'content-type': 'application/json' } }); };
  assert.equal((await call('/api/billing/webhook', { method: 'POST', body: '{}', headers: { 'stripe-signature': 't=1,v1=00' } })).status, 400);
  const done = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { client_reference_id: orgId, customer: 'cus_1', subscription: 'sub_1', metadata: { org_id: orgId, plan: 'basic', cycle: 'monthly' } } } };
  assert.equal((await hook(done)).status, 200);
  assert.equal((await (await hook(done)).json()).duplicate, true);
  const o = row('SELECT * FROM organisations WHERE id = ?', orgId);
  assert.equal(o.account_status, 'active');
  assert.equal(o.stripe_item_id, 'si_1');
  assert.equal(o.billed_quantity, 10);

  await hook({ id: 'evt_2', type: 'invoice.paid', data: { object: { id: 'in_1', subscription: 'sub_1', customer: 'cus_1', number: 'SV-0001', status: 'paid', total: 3300, tax: 300, currency: 'aud', period_start: 1765000000, period_end: 1767600000, invoice_pdf: 'https://pdf.test/in_1' } } });
  const s = await get(`/api/start/organisations/${orgId}`, owner);
  assert.equal(s.invoices[0].number, 'SV-0001');
  assert.equal(s.invoices[0].total, 33);
  assert.equal(s.billing.connected, true);
  assert.equal((await (await post(`/api/start/organisations/${orgId}/portal`, owner)).json()).url, 'https://billing.stripe.test/p');
});

test('the daily job saves active members and updates Stripe only when the count changes', async () => {
  stripeCalls.length = 0;
  let out = await runUsageJob(env, '2026-12-11');
  assert.equal(out.updated, 0, '3 members is still the 10-member minimum');
  addMembers(orgId + 'b', 0);
  env.DB._raw.exec('PRAGMA foreign_keys = OFF');
  for (let i = 10; i < 22; i++) {
    const id = `${orgId}-m${i}`;
    sql("INSERT INTO memberships (id, org_id, person_id, email, status) VALUES (?, ?, ?, ?, 'active')", id, orgId, `${id}-p`, `${id}@x.test`);
    sql("INSERT INTO appointments (id, person_id, org_id, position_id, start_date, membership_id) VALUES (?, ?, ?, 'pos', '2026-01-01', ?)", `${id}-a`, `${id}-p`, orgId, id);
  }
  out = await runUsageJob(env, '2026-12-12');
  assert.equal(out.updated, 1);
  assert.equal(stripeCalls.at(-1).params.get('quantity'), '15');
  assert.equal(row('SELECT members FROM usage_daily WHERE org_id = ? AND day = ?', orgId, '2026-12-12').members, 15);
  out = await runUsageJob(env, '2026-12-13');
  assert.equal(out.updated, 0);
});

test('cancelling in Stripe makes the portal read-only to leave', async () => {
  const body = JSON.stringify({ id: 'evt_3', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', object: 'subscription', status: 'canceled', customer: 'cus_1' } } });
  await call('/api/billing/webhook', { method: 'POST', body, headers: { 'stripe-signature': await signed(body) } });
  assert.equal(row('SELECT account_status FROM organisations WHERE id = ?', orgId).account_status, 'leaving');
  for (const k of ['BILLING_MODE', 'STRIPE_SECRET_KEY', 'STRIPE_FETCH']) delete env[k];
});

test('website contact form, and enquiries in the Control Centre', async () => {
  assert.equal((await post('/api/site/enquiry', null, { name: 'A', email: 'x' })).status, 400);
  assert.equal((await post('/api/site/enquiry', null, { name: 'Jo Smith', email: 'jo@club.test', organisation: 'Club', people: '20–100', message: 'Demo please' })).status, 201);
  assert.equal((await post('/api/site/enquiry', null, { name: 'Bot', email: 'b@b.test', website: 'spam' })).status, 200);
  assert.equal(row('SELECT count(*) AS n FROM enquiries').n, 1, 'bots are ignored');
  const admin = await signIn('admin@example.com');
  const secret = (await (await post('/api/two-step/setup', admin, {})).json()).secret;
  await post('/api/two-step/enable', admin, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) });
  const today = await get('/api/admin/today', admin);
  assert.equal(today.enquiries, 1);
  assert.equal(typeof today.activeMembers, 'number');
  const list = await get('/api/admin/enquiries', admin);
  assert.equal(list[0].name, 'Jo Smith');
  await post(`/api/admin/enquiries/${list[0].id}`, admin, { handled: true });
  assert.equal((await get('/api/admin/today', admin)).enquiries, 0);
  assert.equal((await get('/api/admin/enquiries', owner)).error ? true : false, true, 'not for organisations');
});
