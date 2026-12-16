// Licence keys and SportsVIA's control of subscriptions: create, activate, enter, limits, cancel, deactivate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { totp, unbase32 } from '../src/security.js';
import { accountState } from '../src/plans.js';

const env = { DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com' };
const call = (path, { cookie, method = 'GET', json } = {}) => worker.fetch(new Request('https://app.test' + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined }), env, {});
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json: json || {} });
const get = async (path, cookie) => (await call(path, { cookie })).json();
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);
async function signIn(email) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  const c = (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
  await post('/api/profile', c, { givenName: email.split('@')[0], familyName: 'Test', dateOfBirth: '1990-01-01' });
  return c;
}

let admin, owner, orgId;
test('setup: a SportsVIA admin and a trial organisation', async () => {
  admin = await signIn('admin@example.com');
  const secret = (await (await post('/api/two-step/setup', admin)).json()).secret;
  await post('/api/two-step/enable', admin, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) });
  owner = await signIn('owner@club.test');
  orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Bayside Swim', agree: true })).json()).id;
  assert.equal(accountState(row('SELECT * FROM organisations WHERE id = ?', orgId)).kind, 'trial');
});

test('only SportsVIA can make licence keys', async () => {
  assert.equal((await post('/api/admin/licences', owner, { plan: 'pro', months: 6 })).status, 403);
  assert.equal((await post('/api/admin/licences', admin, { plan: 'nope', months: 6 })).status, 400);
});

test('a key made for an organisation and switched on now gives them the plan for that long', async () => {
  const k = await (await post('/api/admin/licences', admin, { plan: 'pro', months: 6, note: 'Invoice SV-0001', orgId, activate: true })).json();
  assert.match(k.code, /^SV-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(k.status, 'active');
  const o = row('SELECT * FROM organisations WHERE id = ?', orgId);
  const a = accountState(o);
  assert.equal(a.kind, 'active'); assert.equal(a.plan, 'pro'); assert.equal(a.licensed, true);
  const months = (new Date(o.plan_ends_at) - Date.now()) / (30.4 * 864e5);
  assert.ok(months > 5.8 && months < 6.2, 'about six months');
  assert.equal((await post(`/api/admin/licences/${k.id}/activate`, admin, { orgId })).status, 409, 'a key works once');
});

test('the owner can enter a key SportsVIA gave them; it starts when the current licence ends', async () => {
  const before = row('SELECT plan_ends_at FROM organisations WHERE id = ?', orgId).plan_ends_at;
  const k = await (await post('/api/admin/licences', admin, { plan: 'pro', months: 12 })).json();
  assert.equal(k.status, 'unused');
  assert.equal((await post(`/api/start/organisations/${orgId}/licence`, owner, { code: 'SV-AAAA-BBBB-CCCC' })).status, 404);
  const r = await post(`/api/start/organisations/${orgId}/licence`, owner, { code: k.code.toLowerCase().replace(/-/g, ' ') });
  assert.equal(r.status, 200, 'spacing and case don’t matter');
  const after = row('SELECT plan_ends_at FROM organisations WHERE id = ?', orgId).plan_ends_at;
  const added = (new Date(after) - new Date(before)) / (30.4 * 864e5);
  assert.ok(added > 11.8 && added < 12.2, 'back to back: 12 more months');
  assert.equal((await post(`/api/start/organisations/${orgId}/licence`, owner, { code: k.code })).status, 409);
});

test('a licence with a member limit stops invitations at the limit', async () => {
  const k = await (await post('/api/admin/licences', admin, { plan: 'basic', months: 3, maxMembers: 1 })).json();
  env.DB._raw.prepare('UPDATE organisations SET licence_id = ? WHERE id = ?').run(k.id, orgId);
  env.DB._raw.prepare('UPDATE licence_keys SET activated_at = datetime(\'now\'), org_id = ? WHERE id = ?').run(orgId, k.id);
  const pos = (await (await post(`/api/org/${orgId}/roles`, owner, { name: 'Coach', requirements: [] })).json());
  const pid = pos.id || row('SELECT id FROM positions WHERE org_id = ? LIMIT 1', orgId)?.id;
  assert.equal((await post(`/api/org/${orgId}/invitations`, owner, { email: 'a@x.test', positionIds: [pid] })).status < 300, true);
  const r = await post(`/api/org/${orgId}/invitations`, owner, { email: 'b@x.test', positionIds: [pid] });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /licence covers up to 1/);
});

test('SportsVIA sets the subscription directly: managed, trial, or a plan until a date', async () => {
  assert.equal((await post(`/api/admin/organisations/${orgId}/subscription`, owner, { status: 'managed' })).status, 403);
  assert.equal((await post(`/api/admin/organisations/${orgId}/subscription`, admin, { status: 'active', plan: 'enterprise', cycle: 'invoice', until: '2027-06-30' })).status, 200);
  let o = row('SELECT * FROM organisations WHERE id = ?', orgId);
  assert.equal(o.plan, 'enterprise'); assert.equal(o.billing_cycle, 'invoice');
  assert.equal(accountState(o, new Date('2027-06-30T12:00:00Z')).kind, 'active', 'still on the last day (Brisbane)');
  assert.equal(accountState(o, new Date('2027-07-02T00:00:00Z')).reason, 'plan_ended', 'then read-only');
  assert.equal(accountState(o, new Date('2027-08-15T00:00:00Z')).kind, 'closed');
  await post(`/api/admin/organisations/${orgId}/subscription`, admin, { status: 'trial', until: '2030-01-31' });
  assert.equal(accountState(row('SELECT * FROM organisations WHERE id = ?', orgId)).kind, 'trial');
  await post(`/api/admin/organisations/${orgId}/subscription`, admin, { status: 'managed', plan: 'basic' });
  assert.equal(accountState(row('SELECT * FROM organisations WHERE id = ?', orgId)).kind, 'unmanaged');
  const d = await get(`/api/admin/organisations/${orgId}`, admin);
  assert.equal(d.subscription.managed, true);
  assert.ok(d.subscription.keys.length >= 2, 'their licence keys are listed');
});

test('cancelling a licence in use ends that plan now', async () => {
  const k = await (await post('/api/admin/licences', admin, { plan: 'plus', months: 6, orgId, activate: true })).json();
  assert.equal(accountState(row('SELECT * FROM organisations WHERE id = ?', orgId)).kind, 'active');
  await post(`/api/admin/licences/${k.id}/revoke`, admin);
  assert.equal(accountState(row('SELECT * FROM organisations WHERE id = ?', orgId)).reason, 'plan_ended');
  assert.equal((await get('/api/admin/licences', admin)).find((x) => x.id === k.id).status, 'revoked');
});

test('deactivate locks the portal (data download still works); reactivate opens it again', async () => {
  await post(`/api/admin/organisations/${orgId}/subscription`, admin, { status: 'managed' });
  assert.equal((await post(`/api/admin/organisations/${orgId}/deactivate`, admin, { reason: 'Invoice overdue' })).status, 200);
  const r = await call(`/api/org/${orgId}/members`, { cookie: owner });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /deactivated/);
  assert.notEqual((await call(`/api/org/${orgId}/export`, { cookie: owner })).status, 403, 'they can still take their data');
  assert.equal((await post(`/api/start/organisations/${orgId}/licence`, owner, { code: 'SV-AAAA-BBBB-CCCC' })).status, 403);
  await post(`/api/admin/organisations/${orgId}/reactivate`, admin);
  assert.equal((await call(`/api/org/${orgId}/members`, { cookie: owner })).status, 200);
});
