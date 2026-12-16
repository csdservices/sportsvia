// Forms (Plus): ready-made and custom forms, reports from staff, anonymous and public reports,
// handling a report through to closed, and who can see what.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { cleanFields, checkAnswers, TEMPLATES } from '../src/forms.js';

const env = { DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com' };
const call = (path, { cookie, method = 'GET', json, headers = {} } = {}) => worker.fetch(new Request('https://app.test' + path, {
  method, headers: { ...headers, ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined }), env, {});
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
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

test('questions are checked: types, choices, show-if and required', () => {
  assert.throws(() => cleanFields([{ kind: 'choice', label: 'Pick', options: ['one'] }]), /two choices/);
  assert.throws(() => cleanFields([{ kind: 'heading', label: 'Only a heading' }]), /at least one question/);
  const f = cleanFields(TEMPLATES.incident.fields);
  assert.ok(f.find((q) => q.id === 'injury').showIf);
  // A hidden question isn't required; a showing one is
  const base = { type: ['Near miss'], date: '2026-12-10', time: '09:30', what: 'Slipped near the steps', priority: 'normal', injured: 'no', damage: 'no', declare: true };
  assert.ok(checkAnswers(f, base, 'report').answers.what);
  assert.throws(() => checkAnswers(f, { ...base, what: '' }, 'report'), /Describe what happened/);
  const out = checkAnswers(f, { ...base, injury: 'should be dropped' }, 'report');
  assert.equal(out.answers.injury, undefined, 'answers to hidden questions are dropped');
});

let owner, lee, kim, orgId, incId, csId, mntId;
test('an organisation adds the ready-made forms; staff see them', async () => {
  owner = await signIn('boss@club.test');
  orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Swim Club', agree: true })).json()).id;
  lee = await signIn('lee@club.test'); kim = await signIn('kim@club.test');
  for (const [email, c] of [['lee@club.test', lee], ['kim@club.test', kim]]) {
    await post(`/api/org/${orgId}/invitations`, owner, { email, positionIds: [] });
    await post('/api/data-notice', c, {});
    const mem = row('SELECT id FROM memberships WHERE org_id = ? AND email = ?', orgId, email);
    assert.equal((await post(`/api/memberships/${mem.id}/accept`, c, {})).status, 200);
  }
  const page = await get(`/api/org/${orgId}/forms`, owner);
  assert.equal(page.library.length, 3);
  assert.equal((await post(`/api/org/${orgId}/forms`, lee, { template: 'incident' })).status, 403, 'staff can’t');
  incId = (await (await post(`/api/org/${orgId}/forms`, owner, { template: 'incident' })).json()).id;
  const cs = await (await post(`/api/org/${orgId}/forms`, owner, { template: 'child_safe' })).json();
  csId = cs.id;
  assert.ok(cs.publicUrl, 'child safety form has a public link');
  assert.equal(cs.anonymous, 'optional'); assert.equal(cs.handleMode, 'org');
  mntId = (await (await post(`/api/org/${orgId}/forms`, owner, { template: 'maintenance' })).json()).id;
  const me = await get('/api/me', lee);
  assert.equal(me.forms.length, 3);
});

let incReport;
test('staff send an incident report with a photo; the handlers are told', async () => {
  const bad = await post(`/api/me/forms/${incId}`, lee, { answers: { what: 'x' } });
  assert.equal(bad.status, 400);
  const r = await post(`/api/me/forms/${incId}`, lee, { answers: { type: ['Injury or illness'], date: '2026-12-12', time: '10:15', what: 'Child slipped on the pool deck', priority: 'high',
    injured: 'yes', injured_name: 'Sam', first_aid: 'yes', first_aid_detail: 'Ice pack', damage: 'no', declare: true, photos: [JPG] } });
  assert.equal(r.status, 201);
  incReport = await r.json();
  assert.equal(incReport.ref, 'INC-0001');
  assert.equal(row('SELECT count(*) AS n FROM form_report_files').n, 1);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'form_report' AND audience = 'org' AND title LIKE '%INC-0001%'"));
  const mine = await get('/api/me/forms', lee);
  assert.equal(mine.reports[0].ref, 'INC-0001');
  assert.equal((await call(`/api/me/reports/${incReport.id}`, { cookie: kim })).status, 404, 'others can’t see it');
});

test('a manager works the report through: review, message, close needs the review and an outcome', async () => {
  const list = await get(`/api/org/${orgId}/form-reports`, owner);
  assert.equal(list.counts.new, 1); assert.equal(list.counts.urgent, 1);
  const id = incReport.id;
  const full = await get(`/api/org/${orgId}/form-reports/${id}`, owner);
  assert.equal(full.reporter, 'lee Test'); assert.equal(full.files.length, 1);
  assert.equal((await call(full.files[0].url, { cookie: owner })).status, 200);
  // Closing without the required review is refused
  const early = await post(`/api/org/${orgId}/form-reports/${id}`, owner, { action: 'status', status: 'closed', outcome: 'Done' });
  assert.equal(early.status, 400); assert.match((await early.json()).error, /review/);
  assert.equal((await post(`/api/org/${orgId}/form-reports/${id}`, owner, { action: 'review', review: { r_notifiable: 'no', r_cause: 'Wet deck' } })).status, 200);
  assert.equal((await post(`/api/org/${orgId}/form-reports/${id}`, owner, { action: 'note', message: 'Spoke to the lifeguard' })).status, 200);
  assert.equal((await post(`/api/org/${orgId}/form-reports/${id}`, owner, { action: 'message', message: 'Thanks Lee, we’re on it' })).status, 200);
  // Lee sees the message but not the internal note
  const seen = await get(`/api/me/reports/${id}`, lee);
  assert.deepEqual(seen.messages.filter((m) => m.body).map((m) => m.body), ['Thanks Lee, we’re on it']);
  assert.equal((await post(`/api/org/${orgId}/form-reports/${id}`, owner, { action: 'status', status: 'closed', outcome: '' })).status, 400, 'needs an outcome');
  assert.equal((await post(`/api/org/${orgId}/form-reports/${id}`, owner, { action: 'status', status: 'closed', outcome: 'Non-slip mats added', message: 'Fixed' })).status, 200);
  assert.equal((await get(`/api/me/reports/${id}`, lee)).status, 'closed');
  // The PDF
  const pdf = await call(`/api/org/${orgId}/form-reports/${id}/pdf`, { cookie: owner });
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  // A reply from Lee opens it again
  await post(`/api/me/reports/${id}/reply`, lee, { message: 'It happened again today' });
  assert.equal((await get(`/api/org/${orgId}/form-reports/${id}`, owner)).status, 'in_progress');
});

test('anonymous child safety reports keep no name; the code shows replies', async () => {
  const r = await post(`/api/me/forms/${csId}`, kim, { anonymous: true, answers: { who_am_i: 'Parent or carer', concern: ['Bullying between children'], danger: 'no', what: 'Something I saw at training' } });
  assert.equal(r.status, 201);
  const out = await r.json();
  assert.match(out.code, /^[A-Z0-9]{5}-[A-Z0-9]{5}$/); assert.equal(out.id, undefined);
  const rep = row('SELECT * FROM form_reports WHERE ref = ?', out.ref);
  assert.equal(rep.person_id, null); assert.equal(rep.anonymous, 1);
  assert.equal(row("SELECT actor_id FROM audit_log WHERE action = 'form_report_sent' AND entity_id = ?", rep.id).actor_id, null, 'no name in the audit log either');
  const full = await get(`/api/org/${orgId}/form-reports/${rep.id}`, owner);
  assert.equal(full.reporter, 'Anonymous');
  await post(`/api/org/${orgId}/form-reports/${rep.id}`, owner, { action: 'message', message: 'Thank you, we’re looking into it' });
  const chk = await (await post('/api/public/reports/check', null, { code: out.code })).json();
  assert.equal(chk.ref, out.ref); assert.equal(chk.messages[0].body, 'Thank you, we’re looking into it');
  assert.equal((await post('/api/public/reports/check', null, { code: 'WRONG-CODE1' })).status, 404);
});

test('the public link works without signing in', async () => {
  const f = await get(`/api/org/${orgId}/forms`, owner);
  const token = f.forms.find((x) => x.id === csId).publicUrl.split('f=')[1];
  const pub = await get(`/api/public/forms/${token}`);
  assert.equal(pub.org.name, 'Swim Club'); assert.ok(pub.form.fields.length);
  const r = await post(`/api/public/forms/${token}`, null, { anonymous: false, name: 'A parent', contact: '0400 000 000', answers: { who_am_i: 'Parent or carer', concern: ['Neglect'], danger: 'no', what: 'Worried about a child' } });
  assert.equal(r.status, 201);
  const out = await r.json(); assert.ok(out.code);
  assert.equal(row('SELECT reporter_name FROM form_reports WHERE ref = ?', out.ref).reporter_name, 'A parent');
  // Turning the link off stops it
  await post(`/api/org/${orgId}/forms/${csId}/public`, owner, { on: false });
  assert.equal((await call(`/api/public/forms/${token}`)).status, 404);
});

test('a private form is only seen by the people chosen; changes are announced to them', async () => {
  const kimId = row("SELECT id FROM people WHERE email = 'kim@club.test'").id;
  sql("INSERT INTO org_users (org_id, person_id, role) VALUES (?, ?, 'approver')", orgId, kimId);
  const f = (await get(`/api/org/${orgId}/forms`, owner)).forms.find((x) => x.id === csId);
  assert.equal((await post(`/api/org/${orgId}/forms/${csId}`, owner, { ...f, handleMode: 'people', handlerIds: [kimId] })).status, 200);
  const ownerSees = await get(`/api/org/${orgId}/form-reports`, owner);
  assert.ok(!ownerSees.reports.some((r) => r.formId === csId), 'owner no longer sees child safety reports');
  const kimSees = await get(`/api/org/${orgId}/form-reports`, kim);
  assert.equal(kimSees.reports.filter((r) => r.formId === csId).length, 2);
  await post(`/api/org/${orgId}/forms/${csId}`, owner, { ...f, handleMode: 'org', handlerIds: [] });
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'form_handlers' AND person_id = ?", kimId), 'Kim is told she was removed');
});

test('a custom form, and Forms are part of Plus', async () => {
  const r = await post(`/api/org/${orgId}/forms`, owner, { title: 'Hazard report', fields: [{ kind: 'text', label: 'What hazard?', required: true }, { kind: 'yesno', label: 'Fixed already?', stage: 'review' }] });
  assert.equal(r.status, 201);
  const x = await r.json();
  assert.equal(x.prefix, 'HR');
  const s = await post(`/api/me/forms/${x.id}`, lee, { answers: { [x.fields[0].id]: 'Loose tile' } });
  assert.equal((await s.json()).ref, 'HR-0001');
  // On Basic, Forms are locked
  sql("UPDATE organisations SET account_status = 'active', plan = 'basic' WHERE id = ?", orgId);
  const locked = await call(`/api/org/${orgId}/forms`, { cookie: owner });
  assert.equal(locked.status, 403); assert.equal((await locked.json()).needsPlan, 'plus');
  assert.equal((await get('/api/me', lee)).forms.length, 0);
});

test('document storage is limited by plan: Plus 10 GB, Pro 25 GB, Enterprise 100 GB', async () => {
  const { storageLimit } = await import('../src/plans.js');
  const GB = 1024 ** 3;
  assert.equal(storageLimit({ account_status: 'active', plan: 'plus' }), 10 * GB);
  assert.equal(storageLimit({ account_status: 'trial' }), 10 * GB);
  assert.equal(storageLimit({ account_status: 'active', plan: 'pro' }), 25 * GB);
  assert.equal(storageLimit({ account_status: null, plan: null }), 100 * GB);
  assert.equal(storageLimit({ account_status: 'active', plan: 'basic' }), 0);
  // An upload that would go over is refused
  sql("UPDATE organisations SET account_status = 'active', plan = 'plus' WHERE id = ?", orgId);
  sql("INSERT INTO org_documents (id, org_id, title, filename, content_type, size, storage_key) VALUES ('big', ?, 'Big', 'big.pdf', 'application/pdf', ?, 'k')", orgId, 10 * GB - 10);
  const st = (await get(`/api/org/${orgId}/documents`, owner)).storage;
  assert.equal(st.limit, 10 * GB); assert.equal(st.used, 10 * GB - 10);
  const fd = new FormData();
  fd.set('title', 'Policy'); fd.set('file', new File(['%PDF-1.4 hello world'], 'p.pdf', { type: 'application/pdf' }));
  const r = await worker.fetch(new Request(`https://app.test/api/org/${orgId}/documents`, { method: 'POST', headers: { cookie: owner }, body: fd }), env, {});
  assert.equal(r.status, 413); assert.match((await r.json()).error, /10\.0 GB/);
});

test('role check by code: their SportsVIA ID and the 6-digit code on their Digital ID', async () => {
  sql("UPDATE organisations SET account_status = 'active', plan = 'plus' WHERE id = ?", orgId);
  const idc = await get('/api/id/code', lee);
  assert.match(idc.pin, /^\d{6}$/);
  const pid = row("SELECT public_id FROM people WHERE email = 'lee@club.test'").public_id;
  const ok = await post(`/api/org/${orgId}/id-check`, owner, { publicId: pid, pin: idc.pin.slice(0, 3) + ' ' + idc.pin.slice(3) });
  assert.equal(ok.status, 200);
  const { path } = await ok.json();
  assert.equal(path, new URL(idc.url).pathname, 'opens the same Digital ID page a scan would');
  const bad = await post(`/api/org/${orgId}/id-check`, owner, { publicId: pid, pin: idc.pin === '000000' ? '111111' : '000000' });
  assert.equal(bad.status, 400);
});
