// The SportsVIA team: roles made of permissions, adding staff, and each role only reaching its parts of the Control Centre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { totp, unbase32 } from '../src/security.js';

const env = { DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'boss@example.com' };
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
async function twoStep(c) {
  const secret = (await (await post('/api/two-step/setup', c)).json()).secret;
  await post('/api/two-step/enable', c, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) });
}
let boss;

test('owners manage the team; a checker only reaches checking', async () => {
  boss = await signIn('boss@example.com');
  await twoStep(boss);
  const t = await get('/api/admin/team', boss);
  assert.deepEqual(t.roles.map((r) => r.id).sort(), ['checker', 'owner', 'sales', 'support']);
  assert.ok(t.staff.find((s) => s.you && s.role === 'owner' && s.fromSettings));
  assert.equal((await get('/api/me', boss)).person.adminPerms.length, 7);

  // Added before they have an account: they join as a checker when they first sign in
  assert.equal((await post('/api/admin/team', boss, { email: 'Chloe@Example.com', role: 'checker' })).status, 201);
  assert.equal((await get('/api/admin/team', boss)).invites[0].email, 'chloe@example.com');
  const chloe = await signIn('chloe@example.com');
  await twoStep(chloe);
  const me = (await get('/api/me', chloe)).person;
  assert.deepEqual(me.adminPerms, ['check']);
  assert.equal((await call('/api/admin/queue', { cookie: chloe })).status, 200);
  assert.equal((await call('/api/admin/today', { cookie: chloe })).status, 200);
  for (const p of ['/api/admin/invoices', '/api/admin/business', '/api/admin/licences', '/api/admin/team', '/api/admin/customers', '/api/admin/protection']) {
    const r = await call(p, { cookie: chloe });
    assert.equal(r.status, 403, p);
  }
  assert.match((await (await call('/api/admin/invoices', { cookie: chloe })).json()).error, /role/);

  // A role of your own: checking plus support
  const rid = (await (await post('/api/admin/team/roles', boss, { name: 'Checker and support', perms: ['check', 'support', 'nonsense'] })).json()).id;
  const chloeId = (await get('/api/admin/team', boss)).staff.find((s) => s.email === 'chloe@example.com').id;
  assert.equal((await post(`/api/admin/team/${chloeId}`, boss, { role: rid })).status, 200);
  assert.deepEqual((await get('/api/me', chloe)).person.adminPerms.sort(), ['check', 'support']);
  assert.equal((await call(`/api/admin/team/roles/${rid}`, { cookie: boss, method: 'DELETE' })).status, 409, 'still in use');

  // Guard rails: ADMIN_EMAILS owners can't be changed here; the Owner role is fixed; removing someone takes their access away
  const bossId = (await get('/api/admin/team', boss)).staff.find((s) => s.you).id;
  assert.equal((await post(`/api/admin/team/${bossId}`, boss, { role: 'checker' })).status, 409);
  assert.equal((await post('/api/admin/team/roles/owner', boss, { perms: ['check'] })).status, 409);
  assert.equal((await call(`/api/admin/team/${chloeId}`, { cookie: boss, method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/admin/queue', { cookie: chloe })).status, 403);
  assert.equal((await get('/api/me', chloe)).person.isAdmin, false);
});
