// Site inspections: equipment set up by the organisation, checks done by staff, problems flagged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { periodKey, previousPeriodKey, runInspectionJobs } from '../src/inspections.js';

const env = {
  DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json, form } = {}) => worker.fetch(new Request(BASE + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
  body: form || (json ? JSON.stringify(json) : undefined), redirect: 'manual',
}), env, {});
const get = async (path, cookie) => (await call(path, { cookie })).json();
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json });
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);
const sql = (q, ...a) => env.DB._raw.prepare(q).run(...a);
async function signIn(email) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  return (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
}

test('periods: daily, weekly (from Monday) and monthly', () => {
  assert.equal(periodKey('daily', '2026-12-05'), '2026-12-05');
  assert.equal(periodKey('weekly', '2026-12-05'), 'W2026-11-30'); // Saturday → that week's Monday
  assert.equal(periodKey('weekly', '2026-11-30'), 'W2026-11-30');
  assert.equal(periodKey('monthly', '2026-12-05'), '2026-12');
  assert.equal(previousPeriodKey('monthly', '2026-01-10'), '2025-12');
  assert.equal(previousPeriodKey('weekly', '2026-12-05'), 'W2026-11-23');
});

let owner, staff, other, orgId, eqId, inspId;
test('an organisation sets up equipment with a checklist, for a role', async () => {
  owner = await signIn('boss@pool.test');
  orgId = (await (await post('/api/start/organisations', owner, { name: 'Pool Club', agree: true })).json()).id;
  sql("INSERT INTO positions (id, org_id, department, name) VALUES ('lg', ?, 'Aquatics', 'Lifeguard')", orgId);
  // Staff member linked with the Lifeguard role; another linked with no role
  staff = await signIn('lee@pool.test'); other = await signIn('kim@pool.test');
  for (const [email, c] of [['lee@pool.test', staff], ['kim@pool.test', other]]) {
    await post(`/api/org/${orgId}/invitations`, owner, { email, positionIds: [] });
    await post('/api/data-notice', c, {});
    const mem = row('SELECT id FROM memberships WHERE org_id = ? AND email = ?', orgId, email);
    assert.equal((await post(`/api/memberships/${mem.id}/accept`, c, {})).status, 200);
  }
  const lee = row("SELECT ms.id, ms.person_id FROM memberships ms WHERE ms.email = 'lee@pool.test'");
  sql("INSERT INTO appointments (id, person_id, org_id, position_id, start_date, membership_id) VALUES ('ap1', ?, ?, 'lg', '2026-01-01', ?)", lee.person_id, orgId, lee.id);

  assert.equal((await post(`/api/org/${orgId}/equipment`, owner, { name: 'Defib', frequency: 'daily', questions: [] })).status, 400, 'needs a question');
  assert.equal((await post(`/api/org/${orgId}/equipment`, staff, { name: 'x' })).status, 403, 'staff can’t');
  const r = await post(`/api/org/${orgId}/equipment`, owner, { name: 'Defibrillator', frequency: 'daily', location: 'First aid room', positions: ['lg'],
    questions: [{ text: 'Is the status light green?', good: 'yes' }, { text: 'Are the pads out of date?', good: 'no' }, { text: 'Anything else?', kind: 'text' }] });
  assert.equal(r.status, 201);
  eqId = (await r.json()).id;
  const page = await get(`/api/org/${orgId}/equipment`, owner);
  assert.equal(page.equipment.length, 1);
  assert.equal(page.equipment[0].status, 'due');
  assert.equal(page.equipment[0].questions.length, 3);
});

test('only the responsible staff see the check, and the morning job tells them', async () => {
  const me = await get('/api/me', staff);
  assert.equal(me.checks.length, 1);
  assert.equal(me.checks[0].name, 'Defibrillator');
  assert.equal(me.checks[0].done, null);
  assert.equal((await get('/api/me', other)).checks.length, 0);
  assert.equal((await call(`/api/me/checks/${eqId}`, { cookie: other })).status, 404);
  const out = await runInspectionJobs(env);
  assert.equal(out.notified, 1);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'check_due' AND title LIKE '%Defibrillator%'"));
});

test('site inspections can be switched off and on for a person', async () => {
  const lee = row("SELECT id FROM memberships WHERE email = 'lee@pool.test'").id;
  assert.equal((await post(`/api/org/${orgId}/members/inspections`, staff, { ids: [lee], enabled: false })).status, 403);
  assert.equal((await post(`/api/org/${orgId}/members/inspections`, owner, { ids: [lee], enabled: false })).status, 200);
  assert.equal((await get('/api/me', staff)).checks.length, 0);
  assert.equal((await get(`/api/org/${orgId}/members/${lee}/work`, owner)).inspections, false);
  assert.equal((await get(`/api/org/${orgId}/members`, owner)).find((x) => x.membershipId === lee).inspections, false);
  await post(`/api/org/${orgId}/members/inspections`, owner, { ids: [lee], enabled: true });
  const work = await get(`/api/org/${orgId}/members/${lee}/work`, owner);
  assert.equal(work.inspections, true);
  assert.equal(work.checks.length, 1);
});

test('a wrong answer needs a note, flags the inspection and tells the admins', async () => {
  const form = (answers, note) => { const f = new FormData(); f.set('answers', JSON.stringify(answers)); if (note) f.set('note', note); return f; };
  const check = await get(`/api/me/checks/${eqId}`, staff);
  const [q1, q2, q3] = check.questions;
  assert.equal((await call(`/api/me/checks/${eqId}`, { cookie: staff, method: 'POST', form: form({ [q1.id]: 'yes' }) })).status, 400, 'all yes/no answered');
  assert.equal((await call(`/api/me/checks/${eqId}`, { cookie: staff, method: 'POST', form: form({ [q1.id]: 'yes', [q2.id]: 'yes' }) })).status, 400, 'say what’s wrong');
  const r = await call(`/api/me/checks/${eqId}`, { cookie: staff, method: 'POST', form: form({ [q1.id]: 'yes', [q2.id]: 'yes', [q3.id]: 'All good otherwise' }, 'Pads expired last month') });
  assert.equal(r.status, 201);
  const res = await r.json();
  assert.equal(res.flags, 1);
  inspId = res.id;
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'inspection_flag' AND audience = 'org' AND title = 'Problem found: Defibrillator'"));
  assert.equal((await get('/api/me', staff)).checks[0].done.by, 'You');
  const page = await get(`/api/org/${orgId}/equipment`, owner);
  assert.equal(page.equipment[0].status, 'problem');
  assert.equal(page.problems.length, 1);
  const detail = await get(`/api/org/${orgId}/inspections/${inspId}`, owner);
  assert.equal(detail.answers.find((a) => !a.ok).q, 'Are the pads out of date?');
  assert.equal(detail.note, 'Pads expired last month');
});

test('an admin marks the problem fixed; the job doesn’t nag about done checks', async () => {
  assert.equal((await post(`/api/org/${orgId}/inspections/${inspId}/resolve`, owner, { note: 'New pads fitted' })).status, 200);
  const page = await get(`/api/org/${orgId}/equipment`, owner);
  assert.equal(page.equipment[0].status, 'done');
  assert.equal(page.problems.length, 0);
  assert.equal((await runInspectionJobs(env)).notified, 0);
  assert.equal((await get(`/api/org/${orgId}/equipment/${eqId}/history`, owner)).length, 1);
  assert.equal((await post(`/api/org/${orgId}/equipment/${eqId}/archive`, owner, {})).status, 200);
  assert.equal((await get('/api/me', staff)).checks.length, 0);
});

// ---------------------------------------------------------------- policies and documents
test('documents: shared with a role, read and confirmed, a new version asks again', async () => {
  const fd = (fields, file) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); if (file) f.set('file', file); return f; };
  const pdf = new File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])], 'Child Safe Policy.pdf', { type: 'application/pdf' });
  assert.equal((await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Child Safe Policy' }) })).status, 400, 'needs a file');
  assert.equal((await call(`/api/org/${orgId}/documents`, { cookie: staff, method: 'POST', form: fd({ title: 'x' }, pdf) })).status, 403);
  const exe = new File([new Uint8Array([1, 2])], 'virus.exe', { type: 'application/x-msdownload' });
  assert.equal((await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Bad' }, exe) })).status, 400);
  const r = await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Child Safe Policy', category: 'policy', mustRead: '1', positions: JSON.stringify(['lg']) }, pdf) });
  assert.equal(r.status, 201);
  const docId = (await r.json()).id;
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'document' AND title = 'New policy: Child Safe Policy'"));
  const list = await get(`/api/org/${orgId}/documents`, owner);
  assert.equal(list.documents[0].audience, 1, 'only the lifeguard');
  assert.equal(list.documents[0].confirmed, 0);
  const mine = (await get('/api/me', staff)).documents;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].readAt, null);
  assert.equal((await get('/api/me', other)).documents.length, 0);
  assert.equal((await call(`/api/me/documents/${docId}/file`, { cookie: other })).status, 404);
  const file = await call(`/api/me/documents/${docId}/file`, { cookie: staff });
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal((await post(`/api/me/documents/${docId}/read`, staff, {})).status, 200);
  assert.equal((await get(`/api/org/${orgId}/documents`, owner)).documents[0].confirmed, 1);
  const v2 = await call(`/api/org/${orgId}/documents/${docId}`, { cookie: owner, method: 'POST', form: fd({ title: 'Child Safe Policy', category: 'policy', mustRead: '1', positions: JSON.stringify(['lg']) }, pdf) });
  assert.equal((await v2.json()).version, 2);
  assert.equal((await get('/api/me', staff)).documents[0].readAt, null, 'read it again');
  const reads = await get(`/api/org/${orgId}/documents/${docId}/reads`, owner);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].readAt, null);
});
