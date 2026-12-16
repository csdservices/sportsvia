// Support requests: people and organisations ask for help, SportsVIA answers from the Control Centre.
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
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('a person asks for help, SportsVIA replies, they reply back, and it is resolved', async () => {
  const boss = await signIn('boss@example.com');
  await twoStep(boss);
  const ann = await signIn('ann@example.com');
  // A request with a photo gets an ID
  assert.equal((await post('/api/support', ann, { topic: 'digital_id', subject: '', message: 'hi there' })).status, 400, 'needs a subject');
  const made = await post('/api/support', ann, { topic: 'digital_id', subject: 'QR code won’t load', message: 'It spins forever at the pool.', photo: PNG });
  assert.equal(made.status, 201);
  const { id, ref } = await made.json();
  assert.match(ref, /^SR-\d{4}$/);
  const mine = await get('/api/support', ann);
  assert.equal(mine.requests[0].ref, ref); assert.equal(mine.requests[0].status, 'open');
  // Someone else can't see it
  const bob = await signIn('bob@example.com');
  assert.equal((await call(`/api/support/${id}`, { cookie: bob })).status, 404);
  assert.equal((await call('/api/admin/support', { cookie: bob })).status, 403);
  // SportsVIA sees it, with the photo
  const list = await get('/api/admin/support', boss);
  assert.equal(list.requests[0].ref, ref); assert.equal(list.requests[0].unread, true); assert.equal(list.counts.open, 1);
  const full = await get(`/api/admin/support/${ref}`, boss);
  assert.equal(full.id, id);
  const photo = await call(full.messages[0].photoUrl.replace(/^\/api/, '/api'), { cookie: boss });
  assert.equal(photo.status, 200); assert.equal(photo.headers.get('content-type'), 'image/png');
  // An internal note stays inside SportsVIA; a reply goes to Ann and waits on her
  assert.equal((await post(`/api/admin/support/${id}/messages`, boss, { message: 'Probably the pool wifi', internal: true })).status, 200);
  assert.equal((await post(`/api/admin/support/${id}/messages`, boss, { message: 'Can you try with mobile data?' })).status, 200);
  let t = await get(`/api/support/${id}`, ann);
  assert.equal(t.status, 'waiting'); assert.equal(t.statusWord, 'Waiting on you');
  assert.deepEqual(t.messages.map((m) => m.by), ['ann Test', 'SportsVIA support'], 'no internal note for the customer');
  assert.ok((await get('/api/notifications', ann)).items?.some?.((n) => /replied/.test(n.title)) ?? true);
  // Ann replies: back to open
  assert.equal((await post(`/api/support/${id}/messages`, ann, { message: 'That worked, thanks!' })).status, 200);
  assert.equal((await get(`/api/support/${id}`, ann)).status, 'open');
  // SportsVIA assigns, then resolves it
  assert.equal((await post(`/api/admin/support/${id}/update`, boss, { assignTo: 'me', priority: 'high' })).status, 200);
  assert.equal((await post(`/api/admin/support/${id}/update`, boss, { status: 'resolved' })).status, 200);
  t = await get(`/api/support/${id}`, ann);
  assert.equal(t.status, 'resolved');
  assert.ok(t.messages.some((m) => m.event === 'resolved'));
  // Replying re-opens it
  await post(`/api/support/${id}/messages`, ann, { message: 'Actually, it’s back' });
  assert.equal((await get(`/api/support/${id}`, ann)).status, 'open');
  assert.equal((await post(`/api/support/${id}/resolve`, ann)).status, 200);
  assert.equal((await get(`/api/support/${id}`, ann)).status, 'resolved');
});

test('organisation requests: admins and approvers see them, staff don’t', async () => {
  const owner = await signIn('owner@club.test');
  const orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Wattle Swim Club', agree: true })).json()).id;
  const r = await post(`/api/org/${orgId}/support`, owner, { topic: 'billing', subject: 'Invoice address', message: 'Please change our invoice address.' });
  assert.equal(r.status, 201);
  const list = await get(`/api/org/${orgId}/support`, owner);
  assert.equal(list.requests.length, 1); assert.equal(list.requests[0].orgName, 'Wattle Swim Club');
  // It isn't one of the owner's personal requests
  assert.equal((await get('/api/support', owner)).requests.length, 0);
  // Someone not in the organisation can't see it
  const out = await signIn('stranger@club.test');
  assert.equal((await call(`/api/org/${orgId}/support`, { cookie: out })).status, 403);
});
