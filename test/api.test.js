// End-to-end tests: run the real Worker against in-memory stand-ins for
// Cloudflare D1 and R2, walking through the whole staff journey.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = {
  DB: d1(':memory:', { schema: join(root, 'migrations/0001_schema.sql'), seed: join(root, 'migrations/0002_seed_gsa.sql') }),
  DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))),
  ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret', ADMIN_EMAILS: 'admin@example.com',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json, form, headers = {} } = {}) => worker.fetch(new Request(BASE + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
  body: json ? JSON.stringify(json) : form, redirect: 'manual',
}), env, {});

async function signIn(email) {
  const r = await (await call('/api/auth/request', { method: 'POST', json: { email } })).json();
  assert.ok(r.devLink, 'dev link returned');
  const v = await call(new URL(r.devLink).pathname + new URL(r.devLink).search);
  assert.equal(v.status, 302);
  return v.headers.get('set-cookie').split(';')[0];
}
const jpg = (name = 'card.jpg') => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], name, { type: 'image/jpeg' });
async function submit(cookie, fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('files', jpg());
  return call('/api/records', { cookie, method: 'POST', form: fd });
}

let sam, admin, samRecordIds = [];

test('sign-in link creates an account and a session', async () => {
  sam = await signIn('Sam@Example.com');
  const me = await (await call('/api/me', { cookie: sam })).json();
  assert.equal(me.person.email, 'sam@example.com');
  assert.match(me.person.publicId, /^SV-\d{4}-\d{4}$/);
  assert.equal(me.person.needsProfile, true);
  assert.equal(me.overall, 'no_roles');
});

test('a sign-in link only works once', async () => {
  const r = await (await call('/api/auth/request', { method: 'POST', json: { email: 'x@example.com' } })).json();
  const path = new URL(r.devLink).pathname + new URL(r.devLink).search;
  assert.equal((await call(path)).headers.get('location'), '/#/');
  assert.match(decodeURIComponent((await call(path)).headers.get('location')), /already been used/);
});

test('no session -> 401', async () => {
  assert.equal((await call('/api/me')).status, 401);
});

test('profile and role set-up', async () => {
  assert.equal((await call('/api/profile', { cookie: sam, method: 'POST', json: { givenName: 'Sam', familyName: 'Taylor' } })).status, 200);
  const orgs = await (await call('/api/organisations', { cookie: sam })).json();
  assert.equal(orgs[0].id, 'gsa');
  const positions = await (await call('/api/organisations/gsa/positions', { cookie: sam })).json();
  assert.equal(positions.length, 34);
  const r = await call('/api/appointments', { cookie: sam, method: 'POST', json: { positionId: 'gsa_lts_instructor', startDate: '2026-01-05' } });
  assert.equal(r.status, 201);
  const me = await (await call('/api/me', { cookie: sam })).json();
  assert.equal(me.overall, 'not_cleared');
  assert.deepEqual(me.roles[0].blocking.map((b) => b.qualTypeId).sort(), ['cpr', 'gcc_annual_update', 'swim_teacher', 'wwcc_paid']);
});

test('qualification types include the org-specific ones once you have a GSA role', async () => {
  const types = await (await call('/api/qualification-types', { cookie: sam })).json();
  assert.ok(types.find((t) => t.id === 'gcc_annual_update'));
  assert.ok(types.find((t) => t.id === 'swim_teacher').approvedProviders.length === 4);
});

test('uploading validates input', async () => {
  const noFile = new FormData(); noFile.append('qualTypeId', 'cpr'); noFile.append('issueDate', '2026-06-01');
  assert.equal((await call('/api/records', { cookie: sam, method: 'POST', form: noFile })).status, 400);
  assert.equal((await submit(sam, { qualTypeId: 'cpr', issueDate: '2099-01-01' })).status, 400);
  assert.equal((await submit(sam, { qualTypeId: 'nope', issueDate: '2026-06-01' })).status, 400);
  const bad = new FormData(); bad.append('qualTypeId', 'cpr'); bad.append('issueDate', '2026-06-01');
  bad.append('files', new File(['<script>'], 'x.html', { type: 'text/html' }));
  assert.equal((await call('/api/records', { cookie: sam, method: 'POST', form: bad })).status, 400);
});

test('staff submit qualifications -> awaiting verification', async () => {
  for (const f of [
    { qualTypeId: 'wwcc_paid', issueDate: '2024-01-10', licenceNumber: '1234567/1' },
    { qualTypeId: 'cpr', issueDate: '2026-06-01', provider: 'RLSS QLD' },
    { qualTypeId: 'swim_teacher', issueDate: '2025-02-01', provider: 'AUSTSWIM – Teacher of Swimming & Water Safety (TSW)' },
    { qualTypeId: 'gcc_annual_update', issueDate: '2026-02-01' },
  ]) {
    const r = await submit(sam, f);
    assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
    samRecordIds.push((await r.json()).id);
  }
  const me = await (await call('/api/me', { cookie: sam })).json();
  assert.equal(me.overall, 'not_cleared');
  assert.ok(me.roles[0].blocking.every((b) => b.result === 'pending'));
});

test('staff cannot use the verifier queue', async () => {
  assert.equal((await call('/api/admin/queue', { cookie: sam })).status, 403);
});

test('verifier reviews: reject needs a reason, then verify all', async () => {
  admin = await signIn('admin@example.com');
  const queue = await (await call('/api/admin/queue', { cookie: admin })).json();
  assert.equal(queue.length, 4);
  assert.equal(queue[0].documents.length, 1);
  const noReason = await call(`/api/admin/records/${samRecordIds[1]}/review`, { cookie: admin, method: 'POST', json: { decision: 'rejected' } });
  assert.equal(noReason.status, 400);
  const notProv = await call(`/api/admin/records/${samRecordIds[1]}/review`, { cookie: admin, method: 'POST', json: { decision: 'provisional' } });
  assert.equal(notProv.status, 400, 'CPR cannot be provisional');
  for (const id of samRecordIds) {
    const r = await call(`/api/admin/records/${id}/review`, { cookie: admin, method: 'POST', json: { decision: 'verified' } });
    assert.equal(r.status, 200);
  }
  const me = await (await call('/api/me', { cookie: sam })).json();
  assert.ok(['cleared', 'cleared_due_soon'].includes(me.overall), me.overall);
  const trail = await (await call('/api/records/' + samRecordIds[0], { cookie: sam })).json();
  assert.deepEqual(trail.trail.map((t) => t.action), ['submitted', 'verified']);
});

test('documents are private to the owner and verifier', async () => {
  const { documents } = await (await call('/api/records/' + samRecordIds[0], { cookie: sam })).json();
  const url = '/api/documents/' + documents[0].id;
  assert.equal((await call(url, { cookie: sam })).status, 200);
  assert.equal((await call(url, { cookie: admin })).status, 200);
  const other = await signIn('other@example.com');
  assert.equal((await call(url, { cookie: other })).status, 404);
  assert.equal((await call('/api/records/' + samRecordIds[0], { cookie: other })).status, 404);
});

test('Digital ID: live code shows CLEARED; tampered code is rejected', async () => {
  const { code, url } = await (await call('/api/id/code', { cookie: sam })).json();
  assert.ok(url.endsWith('/v/' + code));
  const page = await call('/v/' + code);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /CLEARED/);
  assert.match(html, /Sam/);
  assert.doesNotMatch(html, /1234567/, 'card numbers never shown');
  const tampered = code.slice(0, -1) + (code.endsWith('a') ? 'b' : 'a');
  assert.equal((await call('/v/' + tampered)).status, 404);
});

test('Digital ID: an old code has expired', async () => {
  const realNow = Date.now;
  const { code } = await (await call('/api/id/code', { cookie: sam })).json();
  Date.now = () => realNow() + 5 * 60_000;
  try { assert.equal((await call('/v/' + code)).status, 410); } finally { Date.now = realNow; }
});

test('withdrawing only works while awaiting verification', async () => {
  assert.equal((await call('/api/records/' + samRecordIds[0], { cookie: sam, method: 'DELETE' })).status, 400);
  const r = await submit(sam, { qualTypeId: 'first_aid', issueDate: '2025-06-01' });
  const { id } = await r.json();
  assert.equal((await call('/api/records/' + id, { cookie: sam, method: 'DELETE' })).status, 200);
});

test('cross-site POSTs are blocked', async () => {
  const r = await call('/api/profile', { cookie: sam, method: 'POST', json: { givenName: 'X', familyName: 'Y' }, headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('sign out ends the session', async () => {
  await call('/api/auth/logout', { cookie: sam, method: 'POST' });
  assert.equal((await call('/api/me', { cookie: sam })).status, 401);
});
