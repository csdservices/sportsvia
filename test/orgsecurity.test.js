// Organisations: codes and regions in the structure, and requiring two-step sign-in for the portal.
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
let owner, orgId;

test('locations with regions and codes; businesses and clubs at each', async () => {
  owner = await signIn('owner@cvm.test');
  orgId = (await (await post('/api/start/organisations', owner, { name: 'City Venue Management', agree: true })).json()).id;
  const base = `/api/org/${orgId}`;
  const nl = (await (await post(`${base}/units`, owner, { kind: 'site', name: 'North Lakes', region: 'North Brisbane', code: 'NL 01', address: { suburb: 'North Lakes', state: 'QLD', postcode: '4509' } })).json()).id;
  const lts = (await (await post(`${base}/units`, owner, { kind: 'sport', name: 'Learn to Swim', parentId: nl, code: 'NL-LTS' })).json()).id;
  await post(`${base}/units`, owner, { kind: 'club', name: 'North Lakes Swim Club', parentId: nl, code: 'NL-SC' });
  assert.equal((await post(`${base}/units`, owner, { kind: 'sport', name: 'Gym', parentId: nl, code: 'nl-lts' })).status, 409, 'codes are unique in the organisation');
  const t = await get(`${base}/units`, owner);
  const loc = t.units.find((u) => u.id === nl);
  assert.equal(loc.region, 'North Brisbane'); assert.equal(loc.code, 'NL-01');
  assert.equal(t.units.find((u) => u.id === lts).code, 'NL-LTS');
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { code: 'LTS-NL' } })).status, 200);
  assert.equal((await post(`${base}/code`, owner, { code: 'CVM' })).status, 200);
  assert.equal((await get(`${base}/units`, owner)).orgCode, 'CVM');
  assert.match((await (await post(`${base}/units`, owner, { kind: 'site', name: 'Inside', parentId: lts })).json()).error, /location can’t go inside a business/);
});

test('an organisation can require two-step sign-in for its portal', async () => {
  const base = `/api/org/${orgId}`;
  // You can't switch it on before setting it up yourself
  const r = await post(`${base}/security`, owner, { requireTwoStep: true });
  assert.equal(r.status, 409); assert.equal((await r.json()).twoStep, 'setup');
  const secret = (await (await post('/api/two-step/setup', owner)).json()).secret;
  assert.equal((await post('/api/two-step/enable', owner, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) })).status, 200);
  assert.equal((await post(`${base}/security`, owner, { requireTwoStep: true })).status, 200);
  assert.equal((await get(`${base}/settings`, owner)).requireTwoStep, true);
  // A fresh sign-in has to enter the code before the portal opens
  const again = await signIn('owner@cvm.test');
  const blocked = await call(`${base}/units`, { cookie: again });
  assert.equal(blocked.status, 403); assert.equal((await blocked.json()).twoStep, 'verify');
  assert.equal((await post('/api/two-step/verify', again, { code: '000000' })).status, 400);
  assert.equal((await post('/api/two-step/verify', again, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) })).status, 200);
  assert.equal((await call(`${base}/units`, { cookie: again })).status, 200);
  // Their passport is never blocked
  assert.equal((await call('/api/me', { cookie: await signIn('owner@cvm.test') })).status, 200);
});
