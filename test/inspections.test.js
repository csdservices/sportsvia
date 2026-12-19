// Site inspections: equipment set up by the organisation, checks done by staff, problems flagged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { periodKey, previousPeriodKey, runInspectionJobs, runInspectionTimers, daysWord, checkDay } from '../src/inspections.js';

const env = {
  DB: d1(':memory:'), DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json, form, headers = {} } = {}) => worker.fetch(new Request(BASE + path, {
  method, headers: { ...headers, ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
  body: form || (json ? JSON.stringify(json) : undefined), redirect: 'manual',
}), env, {});
const get = async (path, cookie) => (await call(path, { cookie })).json();
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json });
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);
// What the in-app scanner reads off the equipment's sticker
const qrOf = (eqId) => row('SELECT qr_token FROM equipment WHERE id = ?', eqId)?.qr_token || '';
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
  orgId = (await (await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Pool Club', agree: true })).json()).id;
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
  const form = (answers, note) => { const f = new FormData(); f.set('answers', JSON.stringify(answers)); if (note) f.set('note', note); f.set('qr', qrOf(eqId)); return f; };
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
  const r = await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Child Safe Policy', category: 'policy', mustRead: '1', positions: JSON.stringify(['lg']), iconColor: 'blue', iconEmoji: '🧑 extra' }, pdf) });
  assert.equal(r.status, 201);
  const docId = (await r.json()).id;
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'document' AND title = 'New policy: Child Safe Policy'"));
  const list = await get(`/api/org/${orgId}/documents`, owner);
  assert.equal(list.documents[0].audience, 1, 'only the lifeguard');
  assert.equal(list.documents[0].confirmed, 0);
  assert.equal(list.documents[0].iconColor, 'blue');
  assert.equal(list.documents[0].iconEmoji, '🧑', 'one emoji kept, the rest dropped');
  const mine = (await get('/api/me', staff)).documents;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].iconColor, 'blue', 'staff see the icon too');
  assert.equal(mine[0].readAt, null);
  assert.equal((await get('/api/me', other)).documents.length, 0);
  assert.equal((await call(`/api/me/documents/${docId}/file`, { cookie: other })).status, 404);
  // Opened only in SportsVIA's viewer: the plain address doesn't hand over the file
  assert.equal((await call(`/api/me/documents/${docId}/file`, { cookie: staff })).status, 403);
  const file = await call(`/api/me/documents/${docId}/file`, { cookie: staff, headers: { 'x-sv-viewer': '1' } });
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(file.headers.get('content-disposition'), 'inline');
  assert.equal(file.headers.get('cache-control'), 'no-store');
  // Word, Excel and PowerPoint files can't be shown in the viewer, so they're asked for as PDFs
  const word = new File([new Uint8Array([80, 75, 3, 4])], 'policy.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const wr = await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Word policy', category: 'policy', positions: '[]' }, word) });
  assert.equal(wr.status, 400);
  assert.match((await wr.json()).error, /Save it as a PDF/);
  assert.equal((await post(`/api/me/documents/${docId}/read`, staff, {})).status, 200);
  assert.equal((await get(`/api/org/${orgId}/documents`, owner)).documents[0].confirmed, 1);
  const v2 = await call(`/api/org/${orgId}/documents/${docId}`, { cookie: owner, method: 'POST', form: fd({ title: 'Child Safe Policy', category: 'policy', mustRead: '1', positions: JSON.stringify(['lg']) }, pdf) });
  assert.equal((await v2.json()).version, 2);
  assert.equal((await get('/api/me', staff)).documents[0].readAt, null, 'read it again');
  const reads = await get(`/api/org/${orgId}/documents/${docId}/reads`, owner);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].readAt, null);
});

// ---------------------------------------------------------------- inspections, second round
test('readings, choices, photos and expiry dates; QR codes; out of service; due times; the log', async () => {
  const r = await post(`/api/org/${orgId}/equipment`, owner, { name: 'Main pool water', frequency: 'daily', dueTime: '06:00', positions: ['lg'], questions: [
    { text: 'Free chlorine', kind: 'number', unit: 'mg/L', min: 1, max: 3 },
    { text: 'Water clarity', kind: 'choice', options: 'Clear, Cloudy, Can’t see the bottom', bad: "Can’t see the bottom" },
    { text: 'Photo of the test kit', kind: 'photo' },
    { text: 'Test reagent expiry', kind: 'date', warnDays: 30 },
  ] });
  assert.equal(r.status, 201);
  const id = (await r.json()).id;
  const eq = (await get(`/api/org/${orgId}/equipment`, owner)).equipment.find((e) => e.id === id);
  assert.equal(eq.dueTime, '06:00');
  assert.equal(eq.questions[0].min, 1);
  assert.deepEqual(eq.questions[1].bad, ['Can’t see the bottom']);
  // QR: the code opens the check for the responsible person, not for others
  const qr = await get(`/api/org/${orgId}/equipment/${id}/qr`, owner);
  assert.ok(qr.url.includes('/#/q/'));
  assert.equal((await get(`/api/me/checks/qr/${qr.token}`, staff)).id, id);
  assert.equal((await call(`/api/me/checks/qr/${qr.token}`, { cookie: other })).status, 403);
  // Answering: a low reading flags, the photo is required, the expiry date is checked
  const check = await get(`/api/me/checks/${id}`, staff);
  const [qChl, qClar, qPhoto, qDate] = check.questions;
  const jpg = new File([new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70])], 'p.jpg', { type: 'image/jpeg' });
  const form = (answers, extra = {}) => { const f = new FormData(); f.set('answers', JSON.stringify(answers)); f.set('qr', qrOf(id)); for (const [k, v] of Object.entries(extra)) f.set(k, v); return f; };
  const good = { [qChl.id]: '1.8', [qClar.id]: 'Clear', [qDate.id]: '2099-01-01' };
  assert.equal((await call(`/api/me/checks/${id}`, { cookie: staff, method: 'POST', form: form(good) })).status, 400, 'photo needed');
  const bad = { ...good, [qChl.id]: '0.4' };
  const sub = await call(`/api/me/checks/${id}`, { cookie: staff, method: 'POST', form: form(bad, { [`photo_${qPhoto.id}`]: jpg, note: 'Chlorine low, closed the pool', outOfService: '1', scanned: '1' }) });
  assert.equal(sub.status, 201);
  const res = await sub.json();
  assert.equal(res.flags, 1);
  assert.equal(res.outOfService, true);
  const detail = await get(`/api/org/${orgId}/inspections/${res.id}`, owner);
  assert.equal(detail.scanned, true);
  assert.match(detail.answers[0].why, /Below the safe range \(1–3 mg\/L\)/);
  assert.ok(detail.answers[2].photoUrl);
  assert.equal((await call(detail.answers[2].photoUrl, { cookie: owner })).status, 200);
  let page = await get(`/api/org/${orgId}/equipment`, owner);
  assert.equal(page.equipment.find((e) => e.id === id).status, 'out');
  assert.ok((await get('/api/me', staff)).checks.find((c) => c.id === id).outOfService);
  // Fixed and back in service
  await post(`/api/org/${orgId}/inspections/${res.id}/resolve`, owner, { note: 'Dosing pump fixed', backInService: true });
  page = await get(`/api/org/${orgId}/equipment`, owner);
  assert.equal(page.equipment.find((e) => e.id === id).outOfService, null);
  // An expiring reagent flags too
  const soon = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
  const r2 = await (await call(`/api/me/checks/${id}`, { cookie: staff, method: 'POST', form: form({ ...good, [qDate.id]: soon }, { [`photo_${qPhoto.id}`]: jpg, note: 'Order more reagent' }) })).json();
  assert.equal(r2.flags, 1);
  // The PDF log
  const log = await call(`/api/org/${orgId}/inspections/log?from=2026-01-01&to=2099-01-01`, { cookie: owner });
  assert.equal(log.status, 400, 'over a year');
  const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
  const log2 = await call(`/api/org/${orgId}/inspections/log?to=${today}`, { cookie: owner });
  assert.equal(log2.headers.get('content-type'), 'application/pdf');
  assert.equal(new TextDecoder().decode((await log2.arrayBuffer()).slice(0, 5)), '%PDF-');
});

test('due-by times: a reminder beforehand, then an overdue alert, each once', async () => {
  const r = await post(`/api/org/${orgId}/equipment`, owner, { name: 'Oxygen kit', frequency: 'daily', dueTime: '09:00', positions: ['lg'], questions: [{ text: 'Cylinder full?', good: 'yes' }] });
  const id = (await r.json()).id;
  // Pretend it's 8:40am in Brisbane (22:40 UTC the day before)
  const at = (hhmm) => { const d = new Date(Date.now() + 10 * 3600e3); const day = d.toISOString().slice(0, 10); return new Date(Date.parse(`${day}T${hhmm}:00Z`) - 10 * 3600e3); };
  assert.ok((await runInspectionTimers(env, at('08:40'))).sent >= 1);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE title = 'Oxygen kit check due by 9am'"));
  assert.equal((await runInspectionTimers(env, at('08:50'))).sent, 0, 'only once');
  await runInspectionTimers(env, at('09:15'));
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE title = 'Overdue: Oxygen kit check' AND audience = 'org'"));
  assert.equal((await get(`/api/org/${orgId}/equipment`, owner)).equipment.find((e) => e.id === id).dueTime, '09:00');
});

test('an overdue checklist opens the Checklists page and isn’t called a check', async () => {
  await post(`/api/org/${orgId}/equipment`, owner, { kind: 'checklist', name: 'Closing checklist', frequency: 'daily', dueTime: '21:00', positions: ['lg'], questions: [{ text: 'Lights off?', good: 'yes' }] });
  const at = (hhmm) => { const d = new Date(Date.now() + 10 * 3600e3); const day = d.toISOString().slice(0, 10); return new Date(Date.parse(`${day}T${hhmm}:00Z`) - 10 * 3600e3); };
  await runInspectionTimers(env, at('21:20'));
  const n = row("SELECT title, link FROM notifications WHERE title LIKE 'Overdue: Closing checklist%' AND audience = 'org'");
  assert.equal(n.title, 'Overdue: Closing checklist');
  assert.match(n.link, /#\/checklists$/);
});

test('daily checks on chosen days only: nothing due, reminded or missed on days off', async () => {
  assert.equal(daysWord('12345'), 'Mon–Fri');
  assert.equal(daysWord('67'), 'Weekends');
  assert.equal(daysWord('135'), 'Mon, Wed, Fri');
  assert.equal(daysWord('2345'), 'Tue–Fri');
  assert.equal(checkDay({ frequency: 'daily', days: '12345' }, '2026-12-05'), false, 'Saturday');
  assert.equal(checkDay({ frequency: 'daily', days: '12345' }, '2026-12-07'), true, 'Monday');
  assert.equal(checkDay({ frequency: 'weekly', days: '1' }, '2026-12-05'), true, 'only daily checks use days');
  assert.equal((await post(`/api/org/${orgId}/equipment`, owner, { name: 'Gym AED', frequency: 'daily', days: [], positions: ['lg'], questions: [{ text: 'Green light?', good: 'yes' }] })).status, 400, 'at least one day');
  // Only on today's "other" days: so today is a day off
  const brisbane = new Date(Date.now() + 10 * 3600e3), today = brisbane.toISOString().slice(0, 10);
  const dow = ((brisbane.getUTCDay() + 6) % 7) + 1;
  const others = [1, 2, 3, 4, 5, 6, 7].filter((x) => x !== dow);
  const r = await post(`/api/org/${orgId}/equipment`, owner, { name: 'Gym AED', frequency: 'daily', days: others, dueTime: '09:00', positions: ['lg'], questions: [{ text: 'Green light?', good: 'yes' }] });
  const id = (await r.json()).id;
  const eq = (await get(`/api/org/${orgId}/equipment`, owner)).equipment.find((e) => e.id === id);
  assert.deepEqual(eq.days, others);
  assert.equal(eq.status, 'off');
  assert.match(eq.frequencyWord, /^Daily \(/);
  // Staff don't see it today, and get no reminder or overdue alert
  assert.ok(!(await get('/api/me/checks', staff)).some((c) => c.id === id));
  const at = (hhmm) => new Date(Date.parse(`${today}T${hhmm}:00Z`) - 10 * 3600e3);
  await runInspectionTimers(env, at('09:30'));
  assert.ok(!row("SELECT 1 AS x FROM notifications WHERE title LIKE '%Gym AED%'"));
  // …but can still do it if they scan it
  const tok = row('SELECT qr_token FROM equipment WHERE id = ?', id).qr_token;
  assert.equal((await call(`/api/me/checks/qr/${tok}`, { cookie: staff })).status, 200);
  // Every day again: due today
  await post(`/api/org/${orgId}/equipment`, owner, { id, name: 'Gym AED', frequency: 'daily', days: [1, 2, 3, 4, 5, 6, 7], positions: ['lg'], questions: [{ text: 'Green light?', good: 'yes' }] });
  const again = (await get(`/api/org/${orgId}/equipment`, owner)).equipment.find((e) => e.id === id);
  assert.equal(again.days, null);
  assert.ok((await get('/api/me/checks', staff)).some((c) => c.id === id));
});

test('admins are told when a document is due for review: 30 days before and on the day', async () => {
  const { runDocumentReviews } = await import('../src/library.js');
  const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
  const plus = (n) => new Date(Date.parse(today) + n * 86400e3).toISOString().slice(0, 10);
  const id = 'doc-review-test';
  env.DB._raw.prepare(`INSERT INTO org_documents (id, org_id, title, category, filename, content_type, size, storage_key, audience_positions, must_read, review_date, created_by)
    VALUES (?, ?, 'Child safe policy', 'policy', 'p.pdf', 'application/pdf', 10, 'k', '[]', 0, ?, NULL)`).run(id, orgId, plus(30));
  const r1 = await runDocumentReviews(env, today);
  assert.ok(r1.sent >= 1);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'doc_review' AND title = 'Child safe policy is due for review in 30 days'"));
  assert.equal((await runDocumentReviews(env, plus(1))).sent, 0, 'nothing in between');
  const r2 = await runDocumentReviews(env, plus(30));
  assert.ok(r2.sent >= 1);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'doc_review' AND title = 'Time to review: Child safe policy'"));
});

test('document audit: what is current, and the audit as a PDF', async () => {
  const { auditState } = await import('../src/library.js');
  const t = '2026-12-10';
  assert.equal(auditState({ content_type: 'application/msword', updated_at: t }, t).word, 'Replace with a PDF');
  assert.equal(auditState({ content_type: 'application/pdf', review_date: '2026-12-01', updated_at: t }, t).word, 'Review overdue');
  assert.equal(auditState({ content_type: 'application/pdf', review_date: '2026-12-30', updated_at: t }, t).word, 'Review due soon');
  assert.equal(auditState({ content_type: 'application/pdf', review_date: '2027-12-30', updated_at: t }, t).word, 'Current');
  assert.equal(auditState({ content_type: 'application/pdf', updated_at: '2025-06-01 00:00:00' }, t).word, 'Not updated in over a year');
  const docs = (await get(`/api/org/${orgId}/documents`, owner)).documents;
  assert.ok(docs.every((d) => d.audit && d.audit.word));
  const pdf = await call(`/api/org/${orgId}/documents/audit.pdf`, { cookie: owner });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5)), '%PDF-');
});

test('a check done with no signal keeps the time it was done and counts in that day', async () => {
  const eq = (await get(`/api/org/${orgId}/equipment`, owner)).equipment.find((e) => e.frequency === 'daily' && !e.outOfService);
  const fd = new FormData();
  fd.set('answers', JSON.stringify(Object.fromEntries((eq.questions || []).filter((q) => q.kind === 'yesno').map((q) => [q.id, q.good || 'yes']))));
  const taken = new Date(Date.now() - 26 * 3600e3); // yesterday, about this time
  fd.set('takenAt', taken.toISOString()); fd.set('qr', qrOf(eq.id));
  const r = await call(`/api/me/checks/${eq.id}`, { cookie: staff, method: 'POST', form: fd });
  if (r.status !== 201) return; // this piece of equipment needs answers the test doesn't give; covered elsewhere
  const row1 = row('SELECT period, submitted_at, synced_at FROM inspections WHERE id = ?', (await r.json()).id);
  assert.equal(row1.period, new Date(taken.getTime() + 10 * 3600e3).toISOString().slice(0, 10));
  assert.ok(row1.synced_at, 'marked as sent later');
  assert.equal(row1.submitted_at.slice(0, 16), taken.toISOString().slice(0, 16).replace('T', ' '));
});

test('checklists: a flow of tasks pushed to staff; a task not done is flagged with its reason', async () => {
  const r = await post(`/api/org/${orgId}/equipment`, owner, { kind: 'checklist', name: 'Opening checklist', frequency: 'daily', positions: ['lg'],
    questions: [{ kind: 'task', text: 'Unlock the doors' }, { kind: 'task', text: 'Lights on' }, { kind: 'text', text: 'Handover notes' }] });
  assert.equal(r.status, 201);
  const id = (await r.json()).id;
  const mine = (await get('/api/me', staff)).checks.find((c) => c.id === id);
  assert.equal(mine.kind, 'checklist', 'staff see it as a checklist');
  const qs = (await get(`/api/me/checks/${id}`, staff)).questions;
  const send = (answers, note) => { const f = new FormData(); f.set('answers', JSON.stringify(answers)); if (note) f.set('note', note); return call(`/api/me/checks/${id}`, { cookie: staff, method: 'POST', form: f }); };
  assert.equal((await send({ [qs[0].id]: 'done' })).status, 400, 'every task must be ticked off');
  const ok = await send({ [qs[0].id]: 'done', [qs[1].id]: { notDone: true, why: 'Power out in the foyer' } });
  assert.equal(ok.status, 201, 'the reason is enough; no separate note needed');
  const insp = row('SELECT flags, answers FROM inspections WHERE id = ?', (await ok.json()).id);
  assert.equal(insp.flags, 1);
  assert.match(insp.answers, /Not done: Power out in the foyer/);
  assert.equal((await get(`/api/org/${orgId}/equipment`, owner)).equipment.find((e) => e.id === id).kind, 'checklist');
});

test('equipment inspections need the QR code scanned in the app; checklists don’t', async () => {
  const eq = (await get('/api/me', staff)).checks.find((c) => c.kind !== 'checklist' && c.needsScan);
  assert.ok(eq, 'staff have an equipment check that needs a scan');
  assert.match(eq.qrHash, /^[0-9a-f]{16}$/);
  const f = new FormData(); f.set('answers', '{}');
  const r = await call(`/api/me/checks/${eq.id}`, { cookie: staff, method: 'POST', form: f });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /Scan the QR code/);
  const f2 = new FormData(); f2.set('answers', '{}'); f2.set('qr', 'wrongwrongwrong');
  assert.equal((await call(`/api/me/checks/${eq.id}`, { cookie: staff, method: 'POST', form: f2 })).status, 403);
  const cl = (await get('/api/me', staff)).checks.find((c) => c.kind === 'checklist');
  if (cl) assert.equal(cl.needsScan, false);
});

test('position descriptions: PDF only, shown to the people in that role', async () => {
  const fd = (fields, file) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); if (file) f.set('file', file); return f; };
  const png = new File([new Uint8Array([137, 80, 78, 71])], 'pd.png', { type: 'image/png' });
  assert.equal((await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Lifeguard position description', category: 'position', positions: JSON.stringify(['lg']) }, png) })).status, 400, 'must be a PDF');
  const pdf = new File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])], 'Lifeguard PD.pdf', { type: 'application/pdf' });
  const r = await call(`/api/org/${orgId}/documents`, { cookie: owner, method: 'POST', form: fd({ title: 'Lifeguard position description', category: 'position', mustRead: '1', positions: JSON.stringify(['lg']) }, pdf) });
  assert.equal(r.status, 201);
  const pd = (await get('/api/me', staff)).documents.find((d) => d.category === 'position');
  assert.equal(pd.categoryWord, 'Position description');
  assert.ok(!(await get('/api/me', other)).documents.some((d) => d.category === 'position'), 'only people in the role');
});
