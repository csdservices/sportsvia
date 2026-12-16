// Contractor compliance (Pro): what contractors need, the private upload link, approving,
// "Cleared to start", plan lock, places, and expiry notices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { runContractorJobs, contractorState } from '../src/contractors.js';

const env = { DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com', APP_URL: 'https://app.test' };
const call = (path, { cookie, method = 'GET', json, body } = {}) => worker.fetch(new Request('https://app.test' + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : body }), env, {});
const get = async (path, cookie) => (await call(path, { cookie })).json();
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json: json || {} });
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);
const sql = (q, ...a) => env.DB._raw.prepare(q).run(...a);
async function signIn(email) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  const c = (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
  await post('/api/profile', c, { givenName: email.split('@')[0], familyName: 'Test', dateOfBirth: '1990-01-01' });
  return c;
}
const PDF = new Blob(['%PDF-1.4\n% test certificate\n'], { type: 'application/pdf' });
const upload = (path, cookie, fields, file = PDF) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); if (file) fd.set('file', file, 'cert.pdf'); return call(path, { cookie, method: 'POST', body: fd }); };
const day = (n) => new Date(Date.now() + 10 * 36e5 + n * 864e5).toISOString().slice(0, 10);

let owner, orgId, sparkyId, token, reqs;
test('contractor compliance needs Pro', async () => {
  owner = await signIn('boss@pool.test');
  orgId = (await (await post('/api/start/organisations', owner, { name: 'Pool Group', agree: true, industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678' })).json()).id;
  const r = await call(`/api/org/${orgId}/contractors`, { cookie: owner });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).needsPlan, 'pro');
  sql("UPDATE organisations SET account_status = 'active', plan = 'pro' WHERE id = ?", orgId);
});

test('an organisation starts with sensible requirements and adds a contractor', async () => {
  const list = await get(`/api/org/${orgId}/contractors`, owner);
  reqs = list.requirements;
  assert.deepEqual(reqs.map((r) => r.name), ['Public liability insurance', 'Workers’ compensation insurance', 'Trade licence', 'Site induction']);
  assert.equal(reqs[0].minCover, 20000000);
  assert.equal((await post(`/api/org/${orgId}/contractors`, owner, { name: 'Bright Sparks', trade: 'Electrician', abn: '123' })).status, 400, 'ABN has 11 digits');
  const r = await post(`/api/org/${orgId}/contractors`, owner, { name: 'Bright Sparks', trade: 'Electrician', abn: '51 824 753 556', contactName: 'Sam', email: 'Sam@Sparks.test', phone: '0412345678', sendLink: true });
  assert.equal(r.status, 201);
  sparkyId = (await r.json()).id;
  const one = await get(`/api/org/${orgId}/contractors/${sparkyId}`, owner);
  assert.equal(one.state, 'not_cleared');
  assert.equal(one.requirements.length, 4, 'an electrician needs the trade licence too');
  token = new URL(one.uploadUrl).searchParams.get('t');
  assert.ok(row("SELECT 1 AS x FROM email_log WHERE to_email = 'sam@sparks.test' AND kind = 'contractor'"), 'the link was emailed');
  // A cleaner doesn't need a trade licence
  const cl = (await (await post(`/api/org/${orgId}/contractors`, owner, { name: 'Shine Cleaning', trade: 'Cleaner' })).json()).id;
  assert.equal((await get(`/api/org/${orgId}/contractors/${cl}`, owner)).requirements.length, 3);
});

test('the contractor uploads on their private page, without an account', async () => {
  const page = await get(`/api/public/contractor/${token}`);
  assert.equal(page.org.name, 'Pool Group');
  assert.equal(page.requirements.length, 4);
  assert.equal((await call('/api/public/contractor/not-a-real-token-at-all-xx')).status, 404);
  const pl = reqs[0];
  assert.equal((await upload(`/api/public/contractor/${token}/upload`, null, { requirementId: pl.id, cover: '20000000' })).status, 400, 'insurance needs an end date');
  assert.equal((await upload(`/api/public/contractor/${token}/upload`, null, { requirementId: pl.id, cover: '5000000', expiresOn: day(200) })).status, 400, 'not enough cover');
  assert.equal((await upload(`/api/public/contractor/${token}/upload`, null, { requirementId: pl.id, cover: '20000000', expiresOn: day(-1) })).status, 400, 'already expired');
  assert.equal((await upload(`/api/public/contractor/${token}/upload`, null, { requirementId: pl.id, expiresOn: day(200) }, null)).status, 400, 'needs the file');
  for (const [i, f] of [[0, { cover: '20,000,000', expiresOn: day(200), provider: 'QBE', reference: 'PL-1' }], [1, { expiresOn: day(200) }], [2, { expiresOn: day(20), reference: 'EL 12345' }]]) {
    assert.equal((await upload(`/api/public/contractor/${token}/upload`, null, { requirementId: reqs[i].id, ...f })).status, 201);
  }
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'contractor'"), 'admins hear about it');
  const one = await get(`/api/org/${orgId}/contractors/${sparkyId}`, owner);
  assert.equal(one.requirements.filter((r) => r.state === 'pending').length, 3);
});

test('admins approve or reject, record the induction, and the contractor is cleared to start', async () => {
  let one = await get(`/api/org/${orgId}/contractors/${sparkyId}`, owner);
  const [pl, wc, lic] = one.requirements;
  assert.equal((await call(`/api/org/${orgId}/contractor-items/${pl.current.id}/file`, { cookie: owner })).headers.get('content-type'), 'application/pdf');
  assert.equal((await post(`/api/org/${orgId}/contractor-items/${wc.current.id}/review`, owner, { decision: 'reject' })).status, 400, 'a rejection needs a reason');
  assert.equal((await post(`/api/org/${orgId}/contractor-items/${wc.current.id}/review`, owner, { decision: 'reject', note: 'That’s last year’s certificate' })).status, 200);
  for (const x of [pl, lic]) assert.equal((await post(`/api/org/${orgId}/contractor-items/${x.current.id}/review`, owner, { decision: 'approve' })).status, 200);
  // The induction they ran: recorded by the admin, no file needed, lasts 12 months
  const fd = { requirementId: reqs[3].id, completedOn: day(-2) };
  assert.equal((await upload(`/api/org/${orgId}/contractors/${sparkyId}/items`, owner, fd, null)).status, 201);
  one = await get(`/api/org/${orgId}/contractors/${sparkyId}`, owner);
  assert.equal(one.requirements[1].state, 'rejected');
  assert.equal(one.requirements[3].state, 'ok');
  assert.equal(one.requirements[3].expiresOn.slice(0, 4), String(Number(day(-2).slice(0, 4)) + 1));
  assert.equal(one.state, 'not_cleared');
  const page = await get(`/api/public/contractor/${token}`);
  assert.equal(page.requirements[1].reviewNote, 'That’s last year’s certificate', 'the contractor sees why');
  const it = (await (await upload(`/api/public/contractor/${token}/upload`, null, { requirementId: reqs[1].id, expiresOn: day(300) })).json());
  assert.ok(it.ok);
  one = await get(`/api/org/${orgId}/contractors/${sparkyId}`, owner);
  assert.equal(one.state, 'waiting');
  await post(`/api/org/${orgId}/contractor-items/${one.requirements[1].current.id}/review`, owner, { decision: 'approve' });
  one = await get(`/api/org/${orgId}/contractors/${sparkyId}`, owner);
  assert.equal(one.state, 'expiring', 'cleared, but the licence runs out within 30 days');
  const list = await get(`/api/org/${orgId}/contractors`, owner);
  assert.equal(list.contractors.find((c) => c.id === sparkyId).nextExpiry, day(20));
});

test('expiry notices go once, and a new link stops the old one', async () => {
  await runContractorJobs(env);
  const n = () => row("SELECT count(*) AS n FROM email_log WHERE to_email = 'sam@sparks.test' AND subject LIKE '%expires on%'").n;
  assert.equal(n(), 1);
  await runContractorJobs(env);
  assert.equal(n(), 1, 'not sent twice');
  await post(`/api/org/${orgId}/contractors/${sparkyId}/new-link`, owner);
  assert.equal((await call(`/api/public/contractor/${token}`)).status, 404);
  await post(`/api/org/${orgId}/contractors/${sparkyId}/archive`, owner, {});
  assert.ok((await get(`/api/org/${orgId}/contractors`, owner)).contractors.find((c) => c.id === sparkyId).archived);
});

test('requirements can be added, limited to trades and turned off (organisation admins only)', async () => {
  const r = await post(`/api/org/${orgId}/contractor-requirements`, owner, { kind: 'other', name: 'Working with Children Check', trades: ['Coach or instructor (contracted)'] });
  assert.equal(r.status, 201);
  const id = (await r.json()).id;
  assert.equal((await post(`/api/org/${orgId}/contractor-requirements/${id}`, owner, { active: false })).status, 200);
  assert.equal((await get(`/api/org/${orgId}/contractors`, owner)).requirements.find((x) => x.id === id).active, false);
  // Status logic on its own
  const today = '2026-06-01';
  const reqs2 = [{ id: 'a', active: 1, trades: null }, { id: 'b', active: 1, trades: '["Plumber"]' }];
  assert.equal(contractorState(reqs2, 'Cleaner', [{ requirement_id: 'a', status: 'approved', expires_on: '2027-01-01', created_at: '1' }], today).state, 'cleared');
  assert.equal(contractorState(reqs2, 'Plumber', [{ requirement_id: 'a', status: 'approved', expires_on: '2027-01-01', created_at: '1' }], today).state, 'not_cleared');
  assert.equal(contractorState(reqs2, 'Cleaner', [{ requirement_id: 'a', status: 'approved', expires_on: '2026-05-01', created_at: '1' }], today).list[0].state, 'expired');
});
