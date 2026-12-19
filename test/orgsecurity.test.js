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
  owner = await signIn('owner@llg.test');
  orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Lumen Leisure Group', agree: true })).json()).id;
  const base = `/api/org/${orgId}`;
  const nl = (await (await post(`${base}/units`, owner, { kind: 'site', name: 'Riverbend', region: 'Northern', code: 'RB 01', address: { suburb: 'Riverbend', state: 'QLD', postcode: '4509' } })).json()).id;
  const lts = (await (await post(`${base}/units`, owner, { kind: 'sport', name: 'Learn to Swim', parentId: nl, code: 'RB-LTS' })).json()).id;
  await post(`${base}/units`, owner, { kind: 'club', name: 'Riverbend Swim Club', parentId: nl, code: 'RB-SC' });
  assert.equal((await post(`${base}/units`, owner, { kind: 'sport', name: 'Gym', parentId: nl, code: 'rb-lts' })).status, 409, 'codes are unique in the organisation');
  const t = await get(`${base}/units`, owner);
  const loc = t.units.find((u) => u.id === nl);
  assert.equal(loc.region, 'Northern'); assert.equal(loc.code, 'RB-01');
  assert.equal(t.units.find((u) => u.id === lts).code, 'RB-LTS');
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { code: 'LTS-NL' } })).status, 200);
  // A business moves to another location (it has no address of its own)
  const wg = (await (await post(`${base}/units`, owner, { kind: 'site', name: 'Wattle Grove', address: { suburb: 'Wattle Grove', state: 'NSW', postcode: '2173' } })).json()).id;
  // Moving it changes its state (QLD → NSW): the portal is told what that affects and must confirm
  const check = await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { parentId: wg, address: {} } });
  assert.equal(check.status, 409);
  const im = (await check.json()).impact;
  assert.equal(im.fromState, 'QLD'); assert.equal(im.toState, 'NSW'); assert.equal(im.moveTo, 'Wattle Grove'); assert.equal(im.people, 0);
  assert.equal((await get(`${base}/units`, owner)).units.find((u) => u.id === lts).parentId, nl, 'nothing changed yet');
  // Confirming means typing CONFIRM exactly
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { parentId: wg, address: {}, confirm: true } })).status, 409);
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { parentId: wg, address: {}, confirm: 'confirm' } })).status, 409);
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { parentId: wg, address: {}, confirm: 'CONFIRM' } })).status, 200);
  // Renaming needs no confirmation, and every change is in the history
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { name: 'Swim School' } })).status, 200);
  const h = await get(`${base}/units/${lts}/history`, owner);
  assert.deepEqual(h.history.map((x) => x.action), ['unit_updated', 'unit_moved', 'unit_updated', 'unit_created']);
  assert.equal(h.history[0].detail.from, 'Learn to Swim'); assert.equal(h.history[1].detail.to, 'Wattle Grove');
  const moved = (await get(`${base}/units`, owner)).units.find((u) => u.id === lts);
  assert.equal(moved.parentId, wg); assert.equal(moved.state, 'NSW');
  assert.equal((await call(`${base}/units/${lts}`, { cookie: owner, method: 'PUT', json: { parentId: lts, confirm: 'CONFIRM' } })).status, 400);
  assert.equal((await post(`${base}/code`, owner, { code: 'LLG' })).status, 200);
  assert.equal((await get(`${base}/units`, owner)).orgCode, 'LLG');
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
  const again = await signIn('owner@llg.test');
  const blocked = await call(`${base}/units`, { cookie: again });
  assert.equal(blocked.status, 403); assert.equal((await blocked.json()).twoStep, 'verify');
  assert.equal((await post('/api/two-step/verify', again, { code: '000000' })).status, 400);
  assert.equal((await post('/api/two-step/verify', again, { code: await totp(unbase32(secret), Math.floor(Date.now() / 30000)) })).status, 200);
  assert.equal((await call(`${base}/units`, { cookie: again })).status, 200);
  // Their passport is never blocked
  assert.equal((await call('/api/me', { cookie: await signIn('owner@llg.test') })).status, 200);
});

test('spreadsheets are made in Reports: logged, contact details need CONFIRM and a fresh two-step code', async () => {
  const base = `/api/org/${orgId}`;
  const me = await signIn('owner@llg.test');
  const fresh = async () => { const secret = env.DB._raw.prepare("SELECT totp_secret FROM people WHERE email = 'owner@llg.test'").get(); return secret; };
  await fresh();
  // Two-step is required by this organisation (previous test): verify this session
  const raw = env.DB._raw;
  raw.prepare("UPDATE sessions SET mfa_at = datetime('now')").run();
  const plain = await call(`${base}/spreadsheets`, { cookie: me, method: 'POST', json: { kind: 'members' } });
  assert.equal(plain.status, 200);
  assert.match(plain.headers.get('content-type'), /text\/csv/);
  const text = await plain.text();
  assert.ok(text.includes('Name,SportsVIA ID,Compliance'), 'no contact columns by default');
  assert.ok(!text.includes('Email'));
  // Every spreadsheet starts with who downloaded it, and that SportsVIA can't control it once downloaded
  const lines = text.replace(/^\ufeff/, '').split('\r\n');
  assert.match(lines[0], /^"?Downloaded from SportsVIA by .*owner@llg\.test.* \(Brisbane time\)/);
  assert.match(lines[1], /SportsVIA can’t control or protect this data once it’s downloaded/);
  assert.equal(lines[2], '');
  // Downloads made in the browser are recorded too, and get the same note
  const log = await call(`${base}/download-log`, { cookie: me, method: 'POST', json: { what: 'invite links spreadsheet', rows: 3 } });
  assert.equal(log.status, 200);
  assert.match((await log.json()).note[1][0], /can’t control/);
  assert.ok(raw.prepare("SELECT 1 AS x FROM audit_log WHERE action = 'download' AND detail LIKE '%invite links%'").get());
  // Contact details: CONFIRM first
  const noConfirm = await call(`${base}/spreadsheets`, { cookie: me, method: 'POST', json: { kind: 'members', contact: true } });
  assert.equal(noConfirm.status, 409); assert.equal((await noConfirm.json()).needsConfirm, true);
  // …and a two-step code from the last 10 minutes
  raw.prepare("UPDATE sessions SET mfa_at = datetime('now', '-1 hour')").run();
  const stale = await call(`${base}/spreadsheets`, { cookie: me, method: 'POST', json: { kind: 'members', contact: true, confirm: 'CONFIRM' } });
  assert.equal(stale.status, 403); assert.equal((await stale.json()).freshTwoStep, true);
  raw.prepare("UPDATE sessions SET mfa_at = datetime('now')").run();
  const withContact = await call(`${base}/spreadsheets`, { cookie: me, method: 'POST', json: { kind: 'expiring', days: 60, contact: true, confirm: 'CONFIRM' } });
  assert.equal(withContact.status, 200);
  assert.ok((await withContact.text()).includes('Email,Phone,Date of birth'));
  // Both are in Report history, the second marked as having contact details
  const h = await get(`${base}/report-history`, me);
  assert.equal(h[0].kind, 'expiring-sheet'); assert.equal(h[0].contact, true);
  assert.equal(h[1].kind, 'members-sheet'); assert.equal(h[1].contact, false);
  // Formula-looking cells are made plain text
  const { toCsv } = await import('../src/report.js');
  assert.equal(toCsv([['=HYPERLINK("x")', -5]]).slice(1), `"'=HYPERLINK(""x"")",-5`);
});
