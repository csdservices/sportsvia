// Control Centre business tools: dashboard, customers, search, activity, notes/tasks, invoices, announcements, leads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { totp, unbase32 } from '../src/security.js';

const env = { DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com' };
const call = (path, { cookie, method = 'GET', json } = {}) => worker.fetch(new Request('https://app.test' + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined }), env, {});
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json: json || {} });
const get = async (path, cookie) => (await call(path, { cookie })).json();
async function signIn(email) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  const c = (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
  await post('/api/profile', c, { givenName: email.split('@')[0], familyName: 'Test', dateOfBirth: '1990-01-01' });
  return c;
}
let admin, owner, orgId;

test('setup', async () => {
  admin = await signIn('admin@example.com');
  const secret = (await (await post('/api/two-step/setup', admin)).json()).secret;
  await post('/api/two-step/enable', admin, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) });
  owner = await signIn('owner@club.test');
  orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Coral Coast Aquatics', agree: true })).json()).id;
});

test('business tools are for SportsVIA only', async () => {
  for (const p of ['/api/admin/business', '/api/admin/customers', '/api/admin/invoices', '/api/admin/search?q=co']) assert.equal((await call(p, { cookie: owner })).status, 403, p);
});

test('dashboard and customers: stages, health and flags', async () => {
  const b = await get('/api/admin/business', admin);
  assert.equal(b.months.length, 12);
  assert.ok(b.counts.trial >= 1);
  assert.equal(typeof b.mrr, 'number');
  const c = (await get('/api/admin/customers', admin)).find((x) => x.id === orgId);
  assert.equal(c.stage, 'trial');
  assert.ok(c.health >= 0 && c.health <= 100);
  assert.ok(c.potential >= 20, 'a trial shows what it would be worth (the minimum at least)');
  await post(`/api/admin/organisations/${orgId}/subscription`, admin, { status: 'active', plan: 'pro', cycle: 'invoice' });
  const paying = (await get('/api/admin/customers', admin)).find((x) => x.id === orgId);
  assert.equal(paying.stage, 'paying');
  assert.equal(paying.monthly, 40, 'Pro minimum with no members');
  assert.equal((await get('/api/admin/business', admin)).mrr >= 40, true);
});

test('search finds customers and people', async () => {
  const r = await get('/api/admin/search?q=coral', admin);
  assert.equal(r.organisations[0].name, 'Coral Coast Aquatics');
  assert.ok((await get('/api/admin/search?q=owner@club', admin)).people.length === 1);
});

test('notes and follow-up tasks on a customer', async () => {
  assert.equal((await post('/api/admin/notes', admin, { orgId, body: '' })).status, 400);
  await post('/api/admin/notes', admin, { orgId, body: 'Spoke to the manager, keen on Pro' });
  const t = await (await post('/api/admin/notes', admin, { orgId, body: 'Call about renewal', kind: 'task', dueOn: '2026-12-20' })).json();
  assert.equal((await get(`/api/admin/organisations/${orgId}/notes`, admin)).length, 2);
  assert.equal((await get('/api/admin/tasks', admin))[0].body, 'Call about renewal');
  await post(`/api/admin/notes/${t.id}`, admin, { done: true });
  assert.equal((await get('/api/admin/tasks', admin)).length, 0);
});

test('invoices: business details, create, send, overdue, paid, PDF, and the customer sees it', async () => {
  await post('/api/admin/settings', admin, { business_name: 'SportsVIA Pty Ltd', abn: '51 824 753 556', bank_name: 'SportsVIA', bsb: '000-000', account_number: '12345678', payment_terms_days: '14' });
  assert.equal((await post('/api/admin/invoices', admin, { orgId, lines: [] })).status, 400);
  const inv = await (await post('/api/admin/invoices', admin, { orgId, lines: [{ description: 'Pro licence, 6 months', quantity: 6, unitPrice: 60 }], issuedOn: '2026-11-01', termsDays: 14 })).json();
  assert.equal(inv.number, 'SV-0001');
  assert.equal(inv.subtotal, 360); assert.equal(inv.gst, 36); assert.equal(inv.total, 396);
  assert.match(inv.billTo, /Coral Coast Aquatics/, 'filled from the organisation');
  assert.equal(inv.status, 'draft');
  let mine = await get(`/api/start/organisations/${orgId}`, owner);
  assert.equal(mine.svInvoices.length, 0, 'drafts aren’t shown to the customer');
  await post(`/api/admin/invoices/${inv.id}/sent`, admin);
  const listed = (await get('/api/admin/invoices', admin))[0];
  assert.equal(listed.overdue, true, 'due 15 Nov, so overdue now');
  assert.ok((await get('/api/admin/customers', admin)).find((x) => x.id === orgId).flags.includes('Invoice overdue'));
  mine = await get(`/api/start/organisations/${orgId}`, owner);
  assert.equal(mine.svInvoices[0].number, 'SV-0001');
  const pdf = await call(`/api/start/organisations/${orgId}/invoice/${inv.id}`, { cookie: owner });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await call(`/api/admin/invoices/${inv.id}.pdf`, { cookie: admin })).status, 200);
  await post(`/api/admin/invoices/${inv.id}/paid`, admin, { paidOn: '2026-12-01' });
  assert.equal((await get('/api/admin/invoices', admin))[0].status, 'paid');
  const second = await (await post('/api/admin/invoices', admin, { billTo: 'Someone Else', lines: [{ description: 'Setup', quantity: 1, unitPrice: 100 }], noGst: true })).json();
  assert.equal(second.number, 'SV-0002'); assert.equal(second.total, 100);
});

test('announcements reach organisation admins', async () => {
  const r = await (await post('/api/admin/announcements', admin, { title: 'New: checklists', body: 'Try opening checklists.', audience: 'admins' })).json();
  assert.ok(r.sentTo >= 1);
  const n = await get(`/api/org/${orgId}/notifications`, owner).catch(() => null);
  assert.ok(env.DB._raw.prepare("SELECT count(*) AS n FROM notifications WHERE kind = 'announcement'").get().n >= 1);
});

test('activity log is searchable', async () => {
  const rows = await get('/api/admin/activity?q=invoice', admin);
  assert.ok(rows.some((r) => r.action === 'invoice_created'));
});

test('website enquiries move through lead stages', async () => {
  await post('/api/site/enquiry', null, { name: 'Pat Lead', email: 'pat@lead.test', organisation: 'Lead Swim' });
  const id = (await get('/api/admin/enquiries', admin))[0].id;
  assert.equal((await post(`/api/admin/enquiries/${id}/stage`, admin, { stage: 'nope' })).status, 400);
  await post(`/api/admin/enquiries/${id}/stage`, admin, { stage: 'demo' });
  assert.equal((await get('/api/admin/enquiries', admin))[0].stage, 'demo');
});
