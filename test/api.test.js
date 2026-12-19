// End-to-end tests: run the real Worker against in-memory stand-ins for
// Cloudflare D1 and R2, walking through the staff and organisation journeys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { totp, unbase32 } from '../src/security.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = {
  DB: d1(':memory:'),
  DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))),
  ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json, form, headers = {} } = {}) => worker.fetch(new Request(BASE + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
  body: json ? JSON.stringify(json) : form, redirect: 'manual',
}), env, {});
const get = async (path, cookie) => (await call(path, { cookie })).json();
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json });

async function signIn(email, given, family, { notice = true } = {}) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  const v = await call(u.pathname + u.search);
  assert.equal(v.status, 302);
  const cookie = v.headers.get('set-cookie').split(';')[0];
  if (given) await post('/api/profile', cookie, { givenName: given, familyName: family, dateOfBirth: '1995-04-12' });
  if (notice) assert.equal((await post('/api/data-notice', cookie, {})).status, 200);
  return cookie;
}
const jpg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], 'card.jpg', { type: 'image/jpeg' });
async function submit(cookie, fields) {
  const fd = new FormData();
  // QLD Blue Cards say Paid (P) or Volunteer (V); tests mean the right one unless they say otherwise
  if (/^wwcc_(paid|volunteer)$/.test(fields.qualTypeId) && !('cardType' in fields)) fields = { ...fields, cardType: fields.qualTypeId === 'wwcc_paid' ? 'paid' : 'volunteer' };
  for (const [k, v] of Object.entries(fields)) if (v !== null) fd.append(k, v);
  fd.append('files', jpg());
  return call('/api/records', { cookie, method: 'POST', form: fd });
}
const makeOrgUser = (email, role) => env.DB._raw.prepare(
  "INSERT INTO org_users (org_id, person_id, role) SELECT 'gsa', id, ? FROM people WHERE email = ?").run(role, email);

let sam, admin, owner, approver, adminSecret, adminRecovery;
const rec = {}; // qualTypeId -> record id for Sam

// ---------------------------------------------------------------- sign-in
test('sign-in link creates an account; a link only works once', async () => {
  const r = await (await post('/api/auth/request', null, { email: 'Sam@Example.com' })).json();
  const u = new URL(r.devLink);
  const first = await call(u.pathname + u.search);
  assert.equal(first.headers.get('location'), '/#/');
  assert.match(decodeURIComponent((await call(u.pathname + u.search)).headers.get('location')), /already been used/);
  sam = first.headers.get('set-cookie').split(';')[0];
  const me = await get('/api/me', sam);
  assert.equal(me.person.email, 'sam@example.com');
  assert.match(me.person.publicId, /^SV-\d{4}-\d{4}$/);
  assert.equal(me.person.needsProfile, true);
});

test('no session -> 401', async () => {
  assert.equal((await call('/api/me')).status, 401);
});

// ---------------------------------------------------------------- free passport
test('a free user has a passport, no organisation and no compliance verdict', async () => {
  // Date of birth is required, and has to be a real, sensible date
  assert.equal((await post('/api/profile', sam, { givenName: 'Sam', familyName: 'Taylor' })).status, 400);
  assert.equal((await get('/api/me', sam)).person.needsProfile, true);
  assert.equal((await post('/api/profile', sam, { givenName: 'Sam', familyName: 'Taylor', dateOfBirth: '2030-01-01' })).status, 400);
  assert.equal((await post('/api/profile', sam, { givenName: 'Sam', familyName: 'Taylor', dateOfBirth: '31/01/1990' })).status, 400);
  assert.equal((await post('/api/profile', sam, { givenName: 'Sam', familyName: 'Taylor', dateOfBirth: '1990-01-31' })).status, 200);
  assert.equal((await get('/api/me', sam)).person.dateOfBirth, '1990-01-31');
  await post('/api/data-notice', sam, {});
  const me = await get('/api/me', sam);
  assert.equal(me.overall, null);
  assert.deepEqual(me.organisations, []);
  assert.equal(me.passport.tone, 'none');
});

test('free users cannot give themselves roles', async () => {
  assert.equal((await post('/api/appointments', sam, { positionId: 'gsa_lts_instructor' })).status, 404);
});

test('uploading validates input; org-only qualifications need membership', async () => {
  const noFile = new FormData(); noFile.append('qualTypeId', 'cpr'); noFile.append('issueDate', '2026-06-01');
  assert.equal((await call('/api/records', { cookie: sam, method: 'POST', form: noFile })).status, 400);
  assert.equal((await submit(sam, { qualTypeId: 'cpr', issueDate: '2099-01-01' })).status, 400);
  assert.equal((await submit(sam, { qualTypeId: 'gcc_annual_update', issueDate: '2026-02-01' })).status, 400);
  const types = await get('/api/qualification-types', sam);
  assert.ok(!types.find((t) => t.id === 'gcc_annual_update'), 'org-specific type hidden from free users');
  const bad = new FormData(); bad.append('qualTypeId', 'cpr'); bad.append('issueDate', '2026-06-01');
  bad.append('files', new File(['<script>'], 'x.html', { type: 'text/html' }));
  assert.equal((await call('/api/records', { cookie: sam, method: 'POST', form: bad })).status, 400);
});

test('free user uploads; SportsVIA verifies; passport shows current', async () => {
  for (const f of [
    { qualTypeId: 'wwcc_paid', issueDate: '2025-01-10', licenceNumber: '1234567/1' },
    { qualTypeId: 'cpr', issueDate: '2026-06-01' },
    { qualTypeId: 'swim_teacher', issueDate: '2025-02-01', provider: 'AUSTSWIM – Teacher of Swimming & Water Safety (TSW)' },
    { qualTypeId: 'marine_licence', issueDate: '2019-05-01' }, // not needed by an LTS Instructor
  ]) {
    const r = await submit(sam, f);
    assert.equal(r.status, 201);
    rec[f.qualTypeId] = (await r.json()).id;
  }
  assert.equal((await get('/api/me', sam)).passport.tone, 'info');
  assert.equal((await call('/api/admin/queue', { cookie: sam })).status, 403);

  admin = await signIn('admin@example.com', 'Cal', 'Admin');
  // SportsVIA admins have no admin powers until they pass the second step
  assert.equal((await get('/api/me', admin)).person.adminStep, 'setup');
  assert.equal((await call('/api/admin/queue', { cookie: admin })).status, 403);
  adminSecret = (await (await post('/api/two-step/setup', admin, {})).json()).secret;
  const code = await totp(unbase32(adminSecret), Math.floor(Date.now() / 30000));
  assert.equal((await post('/api/two-step/enable', admin, { code: '000000' === code ? '111111' : '000000' })).status, 400);
  const en = await (await post('/api/two-step/enable', admin, { code })).json();
  assert.equal(en.recoveryCodes.length, 10);
  adminRecovery = en.recoveryCodes;
  assert.equal((await get('/api/me', admin)).person.isAdmin, true);
  const queue = await get('/api/admin/queue', admin);
  assert.equal(queue.length, 4);
  assert.equal((await post(`/api/admin/records/${rec.cpr}/review`, admin, { decision: 'rejected' })).status, 400, 'reason required');
  assert.equal((await post(`/api/admin/records/${rec.cpr}/review`, admin, { decision: 'provisional', validityChecked: true })).status, 400, 'CPR cannot be provisional');
  for (const id of Object.values(rec)) assert.equal((await post(`/api/admin/records/${id}/review`, admin, { decision: 'verified', validityChecked: true })).status, 200);
  const me = await get('/api/me', sam);
  assert.equal(me.passport.tone, 'ok');
  assert.equal(me.passport.held, 4);
});

// ---------------------------------------------------------------- organisation links
test('only organisation users can use the organisation API', async () => {
  assert.equal((await get('/api/org/gsa/members', sam)).error, 'Not allowed');
  owner = await signIn('owner@gsa.example', 'Olivia', 'Owner');
  approver = await signIn('approver@gsa.example', 'Alex', 'Approver');
  makeOrgUser('owner@gsa.example', 'owner');
  makeOrgUser('approver@gsa.example', 'approver');
  assert.equal((await get('/api/org/gsa/positions', owner)).length, 34);
});

test('organisation invites Sam; Sam sees what they will be able to see', async () => {
  assert.equal((await post('/api/org/gsa/invitations', approver, { email: 'sam@example.com', positionIds: [] })).status, 403, 'approvers cannot invite');
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'sam@example.com', positionIds: ['nope'] })).status, 400);
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'sam@example.com', positionIds: ['gsa_lts_instructor'] })).status, 201);
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'sam@example.com', positionIds: [] })).status, 409);
  const me = await get('/api/me', sam);
  assert.equal(me.invitations.length, 1);
  assert.deepEqual(me.invitations[0].positions, ['LTS Instructor']);
  assert.ok(me.invitations[0].willSee.includes('CPR Certificate'));
  assert.ok(!me.invitations[0].willSee.includes('Marine Licence (QLD TMR)'));
  // Before accepting, the organisation sees nothing of Sam's
  assert.equal((await call('/api/records/' + rec.cpr, { cookie: owner })).status, 404);
});

test('Sam accepts: role appears; not cleared until GSA approves', async () => {
  const me0 = await get('/api/me', sam);
  assert.equal((await post(`/api/memberships/${me0.invitations[0].id}/accept`, sam)).status, 200);
  const me = await get('/api/me', sam);
  assert.equal(me.invitations.length, 0);
  assert.equal(me.organisations[0].orgName, 'Genesis Sport & Aquatics (GSA)');
  assert.equal(me.organisations[0].overall, 'not_cleared');
  const blocking = me.organisations[0].roles[0].blocking;
  assert.deepEqual(blocking.map((b) => [b.qualTypeId, b.pendingWith]).sort(), [['cpr', 'organisation'], ['swim_teacher', 'organisation'], ['wwcc_paid', 'organisation']]);
  // GSA's own training is recorded by GSA, so it's never offered for upload
  assert.ok(!(await get('/api/qualification-types', sam)).find((t) => t.id === 'gcc_annual_update'));
});

test('the organisation only sees what its roles require or desire', async () => {
  const members = await get('/api/org/gsa/members', owner);
  const s = members.find((m) => m.email === 'sam@example.com');
  assert.deepEqual(s.records.map((r) => r.qualTypeId).sort(), ['cpr', 'swim_teacher', 'wwcc_paid']);
  assert.equal((await call('/api/records/' + rec.marine_licence, { cookie: owner })).status, 404);
  const { documents } = await get('/api/records/' + rec.cpr, owner);
  assert.equal((await call('/api/documents/' + documents[0].id, { cookie: owner })).status, 200);
  const marineDocs = await get('/api/records/' + rec.marine_licence, sam);
  assert.equal((await call('/api/documents/' + marineDocs.documents[0].id, { cookie: owner })).status, 404);
});

test('approvals queue lists what the organisation can see and has not decided', async () => {
  const q = await get('/api/org/gsa/approvals', approver);
  const types = q.waiting.map((w) => w.qualTypeId).sort();
  assert.ok(types.includes('cpr') && types.includes('wwcc_paid'));
  assert.ok(!types.includes('marine_licence'), 'not needed by any GSA role');
  const cpr = q.waiting.find((w) => w.qualTypeId === 'cpr');
  assert.equal(cpr.person.name, 'Sam Taylor');
  assert.ok(cpr.neededBy.length >= 1);
  assert.ok(cpr.documents.length >= 1 && cpr.documents[0].contentType);
  assert.equal(q.decided.length, 0);
  assert.equal((await call('/api/org/gsa/approvals', { cookie: sam })).status, 403, 'staff cannot see the queue');
});

test('organisation approves -> Sam is cleared for GSA', async () => {
  assert.equal((await post(`/api/org/gsa/records/${rec.marine_licence}/approval`, approver, { decision: 'approved', blueCardLinked: true })).status, 404, 'cannot approve what it cannot see');
  assert.equal((await post(`/api/org/gsa/records/${rec.cpr}/approval`, approver, { decision: 'rejected' })).status, 400, 'reason required');
  for (const q of ['wwcc_paid', 'cpr', 'swim_teacher']) {
    assert.equal((await post(`/api/org/gsa/records/${rec[q]}/approval`, approver, { decision: 'approved', blueCardLinked: true })).status, 200);
  }
  const me = await get('/api/me', sam);
  // GCC update is "once employed": due within 30 days, so cleared but due soon
  assert.equal(me.organisations[0].overall, 'cleared_due_soon');
  assert.equal(me.overall, 'cleared_due_soon');
  const cpr = me.records.find((r) => r.qualTypeId === 'cpr');
  assert.deepEqual(cpr.approvals.map((a) => [a.orgName, a.decision]), [['Genesis Sport & Aquatics (GSA)', 'approved']]);
  const marine = me.records.find((r) => r.qualTypeId === 'marine_licence');
  assert.deepEqual(marine.approvals, [], 'GSA cannot see the marine licence');
  const q = await get('/api/org/gsa/approvals', approver);
  assert.ok(q.decided.some((d) => d.qualTypeId === 'cpr' && d.decision.decision === 'approved'));
  assert.ok(!q.waiting.some((d) => d.qualTypeId === 'cpr'));
});

test('when the organisation says "not approved", staff see why instead of "missing"', async () => {
  await post(`/api/org/gsa/records/${rec.cpr}/approval`, approver, { decision: 'rejected', note: 'Name on the certificate doesn’t match' });
  let me = await get('/api/me', sam);
  const q = me.organisations[0].roles.flatMap((x) => x.requirements).find((x) => x.qualTypeId === 'cpr');
  assert.equal(q.result, 'missing');
  assert.equal(q.notApproved.note, 'Name on the certificate doesn’t match');
  assert.equal(q.recordId, rec.cpr);
  await post(`/api/org/gsa/records/${rec.cpr}/approval`, approver, { decision: 'approved', blueCardLinked: true });
  me = await get('/api/me', sam);
  assert.equal(me.organisations[0].overall, 'cleared_due_soon');
});

test('org approval alone is not enough: a new upload waits for SportsVIA too', async () => {
  const r = await submit(sam, { qualTypeId: 'first_aid', issueDate: '2026-11-25' });
  const id = (await r.json()).id;
  await post(`/api/org/gsa/records/${id}/approval`, approver, { decision: 'approved', blueCardLinked: true });
  let me = await get('/api/me', sam);
  let fa = me.organisations[0].roles[0].requirements.find((q) => q.qualTypeId === 'first_aid');
  assert.equal(fa.result, 'pending');
  assert.equal(fa.pendingWith, 'sportsvia');
  await post(`/api/admin/records/${id}/review`, admin, { decision: 'verified', validityChecked: true });
  me = await get('/api/me', sam);
  fa = me.organisations[0].roles[0].requirements.find((q) => q.qualTypeId === 'first_aid');
  assert.equal(fa.result, 'met');
});

test('GSA records its own GCC Annual Compliance Update as staff training', async () => {
  const t = (await get('/api/org/gsa/training', owner)).find((x) => x.id === 'gcc_annual_update');
  assert.equal(t.validYears, 1);
  assert.ok(t.usedBy.length > 0, 'already in GSA roles');
  const samMem = (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'sam@example.com').membershipId;
  assert.equal((await post('/api/org/gsa/training/gcc_annual_update/completions', owner, { date: '2026-11-25', membershipIds: [samMem] })).status, 201);
  const me = await get('/api/me', sam);
  assert.equal(me.organisations[0].overall, 'cleared');
  const gcc = me.records.find((r) => r.qualTypeId === 'gcc_annual_update');
  assert.equal(gcc.kind, 'training');
  assert.equal(gcc.expires, '2027-11-24');
});

test('if SportsVIA later rejects something GSA approved, Sam is no longer cleared', async () => {
  await post(`/api/admin/records/${rec.cpr}/review`, admin, { decision: 'rejected', note: 'Certificate is for a different person' });
  const me = await get('/api/me', sam);
  assert.equal(me.organisations[0].overall, 'not_cleared');
  const flag = env.DB._raw.prepare("SELECT count(*) n FROM audit_log WHERE action = 'sportsvia_overturned'").get();
  assert.equal(flag.n, 1);
  // Sam re-uploads, both check it, cleared again
  const id = (await (await submit(sam, { qualTypeId: 'cpr', issueDate: '2026-07-01' })).json()).id;
  await post(`/api/admin/records/${id}/review`, admin, { decision: 'verified', validityChecked: true });
  await post(`/api/org/gsa/records/${id}/approval`, owner, { decision: 'approved', blueCardLinked: true });
  assert.equal((await get('/api/me', sam)).organisations[0].overall, 'cleared');
});

test('Digital ID: live code shows the organisation and role; tampered or old codes fail', async () => {
  const { code } = await get('/api/id/code', sam);
  const page = await call('/v/' + code);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /COMPLIANT/);
  assert.match(html, /Genesis Sport &amp; Aquatics/);
  assert.match(html, /LTS Instructor/);
  assert.doesNotMatch(html, /1234567/, 'card numbers never shown');
  const tampered = code.slice(0, -1) + (code.endsWith('a') ? 'b' : 'a');
  assert.equal((await call('/v/' + tampered)).status, 404);
  const realNow = Date.now;
  Date.now = () => realNow() + 5 * 60_000;
  try { assert.equal((await call('/v/' + code)).status, 410); } finally { Date.now = realNow; }
});

test('an invitation to an email with no account appears when they sign up', async () => {
  await post('/api/org/gsa/invitations', owner, { email: 'newcoach@example.com', positionIds: ['gsa_tennis_coach'] });
  const nc = await signIn('newcoach@example.com', 'Nia', 'Coach');
  const me = await get('/api/me', nc);
  assert.equal(me.invitations[0].orgName, 'Genesis Sport & Aquatics (GSA)');
  assert.equal((await post(`/api/memberships/${me.invitations[0].id}/decline`, nc)).status, 200);
  assert.equal((await get('/api/me', nc)).invitations.length, 0);
});

test('reports: organisation builds a Blue Card PDF with evidence copies', async () => {
  const opts = await get('/api/org/gsa/report-options', owner);
  const samOpt = opts.people.find((p) => p.email === 'sam@example.com');
  assert.equal(samOpt.status, 'active');
  assert.deepEqual(samOpt.roles, ['LTS Instructor']);
  assert.equal(opts.qualTypes.find((q) => q.id === 'wwcc_paid').held, 1);
  assert.equal((await post('/api/org/gsa/reports', owner, { membershipIds: [], qualTypeIds: ['wwcc_paid'] })).status, 400);
  assert.equal((await post('/api/org/gsa/reports', sam, { membershipIds: [samOpt.membershipId], qualTypeIds: ['wwcc_paid'] })).status, 403);
  const r = await post('/api/org/gsa/reports', approver, { membershipIds: [samOpt.membershipId], qualTypeIds: ['wwcc_paid', 'cpr'], includeEvidence: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /attachment; filename=/);
  const pdf = Buffer.from(await r.arrayBuffer()).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'));
  assert.ok((pdf.match(/\/Type \/Page\b/g) || []).length >= 2, 'summary page plus evidence page');
  assert.match(pdf, /%%EOF\s*$/);
  const logged = env.DB._raw.prepare("SELECT detail FROM audit_log WHERE action = 'report_generated'").get();
  assert.equal(JSON.parse(logged.detail).rows, 2);
});

test('staff training: the organisation creates it, adds it to a role and records completions in bulk', async () => {
  assert.equal((await post('/api/org/gsa/training', approver, { name: 'Pool evacuation drill' })).status, 403);
  assert.equal((await post('/api/org/gsa/training', owner, { name: 'X', validYears: 20 })).status, 400);
  const c = await post('/api/org/gsa/training', owner, { name: 'Pool evacuation drill', description: 'In-person drill at the centre', validYears: 1 });
  assert.equal(c.status, 201);
  const { id } = await c.json();
  assert.equal((await post('/api/org/gsa/training', owner, { name: 'pool evacuation drill' })).status, 409);

  // It's on the organisation's list for roles, labelled as its own training, but staff can't upload it
  const cat = await get('/api/org/gsa/catalogue', owner);
  assert.equal(cat.find((q) => q.id === id).kind, 'training');
  assert.ok(!(await get('/api/qualification-types', sam)).some((q) => q.id === id));
  assert.equal((await submit(sam, { qualTypeId: id, issueDate: '2026-11-01' })).status, 400);

  // Add it to Sam's role as required: Sam is no longer cleared until it's recorded
  const roles = await get('/api/org/gsa/roles', owner);
  const lts = roles.find((r) => r.id === 'gsa_lts_instructor');
  const put = (reqs) => call('/api/org/gsa/roles/gsa_lts_instructor', { cookie: owner, method: 'PUT', json: { name: lts.name, department: lts.department, requirements: reqs } });
  assert.equal((await put([...lts.requirements, { level: 'mandatory', rule: id }])).status, 200);
  let me = await get('/api/me', sam);
  assert.equal(me.organisations[0].overall, 'not_cleared');

  // Bulk record: future dates refused, other organisations' people refused
  const samMem = (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'sam@example.com').membershipId;
  assert.equal((await post(`/api/org/gsa/training/${id}/completions`, owner, { date: '2099-01-01', membershipIds: [samMem] })).status, 400);
  assert.equal((await post(`/api/org/gsa/training/${id}/completions`, owner, { date: '2026-11-20', membershipIds: [samMem, 'nope'] })).status, 400);
  const rec = await post(`/api/org/gsa/training/${id}/completions`, owner, { date: '2026-11-20', membershipIds: [samMem], note: 'Session run by Olivia' });
  assert.equal(rec.status, 201);
  assert.equal((await rec.json()).recorded, 1);

  // No SportsVIA check needed: Sam is cleared again, and the record says who recorded it
  me = await get('/api/me', sam);
  assert.ok(['cleared', 'cleared_due_soon'].includes(me.organisations[0].overall));
  const r = me.records.find((x) => x.qualTypeId === id);
  assert.equal(r.kind, 'training');
  assert.equal(r.source, 'organisation');
  assert.equal(r.recordedBy, 'Genesis Sport & Aquatics (GSA)');
  assert.equal(r.expires, '2027-11-19');
  assert.ok(!(await get('/api/admin/queue', admin)).some((q) => q.id === r.id), 'not in the SportsVIA queue');
  assert.ok(!(await get('/api/org/gsa/approvals', approver)).decided.some((q) => q.recordId === r.id), 'not in Approvals');

  // Detail view and list
  const detail = await get(`/api/org/gsa/training/${id}`, owner);
  const samRow = detail.people.find((x) => x.email === 'sam@example.com');
  assert.equal(samRow.latest.date, '2026-11-20');
  assert.equal(samRow.neededBy[0].level, 'mandatory');
  assert.equal((await get('/api/org/gsa/training', owner)).find((t) => t.id === id).completed, 1);

  // Can't archive while a role uses it; remove from the role, then archive
  assert.equal((await post(`/api/org/gsa/training/${id}/archive`, owner, {})).status, 409);
  assert.equal((await put(lts.requirements)).status, 200);
  assert.equal((await post(`/api/org/gsa/training/${id}/archive`, owner, {})).status, 200);
  assert.ok(!(await get('/api/org/gsa/catalogue', owner)).some((q) => q.id === id), 'archived training is not offered for roles');
  assert.ok((await get('/api/me', sam)).records.some((x) => x.qualTypeId === id), 'Sam keeps the record');

  // Undo a mistaken record
  assert.equal((await post(`/api/org/gsa/training-records/${r.id}/remove`, owner, {})).status, 200);
  assert.ok(!(await get('/api/me', sam)).records.some((x) => x.id === r.id));
});

test('desirable qualifications never block, and are shared when held', async () => {
  const me = await get('/api/me', sam);
  const role = me.organisations[0].roles.find((x) => x.positionId === 'gsa_lts_instructor');
  const desirable = role.requirements.filter((q) => q.level === 'desired');
  assert.ok(desirable.length > 0);
  assert.ok(!role.blocking.some((q) => q.level === 'desired'));
});

test('when Sam leaves, GSA keeps what it reviewed (for 7 years) but sees nothing new', async () => {
  const me = await get('/api/me', sam);
  assert.equal((await post(`/api/memberships/${me.organisations[0].membershipId}/leave`, sam)).status, 200);
  const after = await get('/api/me', sam);
  assert.deepEqual(after.organisations, []);
  assert.equal(after.overall, null);
  assert.ok(!(await get('/api/org/gsa/members', owner)).find((m) => m.email === 'sam@example.com'), 'no longer a current member');
  // Reviewed records stay with GSA
  assert.equal((await call('/api/records/' + rec.swim_teacher, { cookie: owner })).status, 200);
  // Never reviewed, or added after leaving: private
  assert.equal((await call('/api/records/' + rec.marine_licence, { cookie: owner })).status, 404);
  const { id } = await (await submit(sam, { qualTypeId: 'pool_lifeguard', issueDate: '2026-09-01' })).json();
  assert.equal((await call('/api/records/' + id, { cookie: owner })).status, 404);
  // Shows up as a former member in reports
  const opts = await get('/api/org/gsa/report-options', owner);
  assert.equal(opts.people.find((p) => p.email === 'sam@example.com').status, 'ended');
  // After 7 years GSA's access expires
  env.DB._raw.prepare("UPDATE memberships SET ended_at = '2018-01-01 00:00:00' WHERE email = 'sam@example.com' AND org_id = 'gsa'").run();
  assert.equal((await call('/api/records/' + rec.swim_teacher, { cookie: owner })).status, 404);
  assert.ok(!(await get('/api/org/gsa/report-options', owner)).people.find((p) => p.email === 'sam@example.com'));
  env.DB._raw.prepare("UPDATE memberships SET ended_at = datetime('now') WHERE email = 'sam@example.com' AND org_id = 'gsa'").run();
});

// ---------------------------------------------------------------- housekeeping
test('withdrawing only works while awaiting verification', async () => {
  assert.equal((await call('/api/records/' + rec.swim_teacher, { cookie: sam, method: 'DELETE' })).status, 400);
  const { id } = await (await submit(sam, { qualTypeId: 'first_aid', issueDate: '2025-06-01' })).json();
  assert.equal((await call('/api/records/' + id, { cookie: sam, method: 'DELETE' })).status, 200);
});

test('cross-site POSTs are blocked', async () => {
  const r = await call('/api/profile', { cookie: sam, method: 'POST', json: { givenName: 'X', familyName: 'Y' }, headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('sign out ends the session', async () => {
  await post('/api/auth/logout', sam);
  assert.equal((await call('/api/me', { cookie: sam })).status, 401);
});

test('details: phone number is tidied, checked, and visible to linked organisations only', async () => {
  const nia = await signIn('phone@example.com', 'Pat', 'Phone');
  assert.equal((await post('/api/profile', nia, { givenName: 'Pat', familyName: 'Phone', phone: 'call me' })).status, 400);
  assert.equal((await post('/api/profile', nia, { givenName: 'Pat', familyName: 'Phone', phone: '+61 412 345 678' })).status, 200);
  assert.equal((await get('/api/me', nia)).person.phone, '0412 345 678');
  await post('/api/profile', nia, { givenName: 'Pat', familyName: 'Phone' }); // phone not sent: kept
  assert.equal((await get('/api/me', nia)).person.phone, '0412 345 678');
  await post('/api/org/gsa/invitations', owner, { email: 'phone@example.com', positionIds: ['gsa_kiosk_assistant'] });
  assert.equal((await get('/api/org/gsa/members', owner)).find((m) => m.email === 'phone@example.com').phone, null, 'not before they accept');
  const inv = (await get('/api/me', nia)).invitations[0];
  await post(`/api/memberships/${inv.id}/accept`, nia);
  assert.equal((await get('/api/org/gsa/members', owner)).find((m) => m.email === 'phone@example.com').phone, '0412 345 678');
  await post('/api/profile', nia, { givenName: 'Pat', familyName: 'Phone', phone: '' });
  assert.equal((await get('/api/me', nia)).person.phone, null);
});

test('the app reports its version', async () => {
  const c = await (await call('/api/config')).json();
  assert.match(c.version, /^\d+\.\d+(\.\d+)?$/);
  assert.equal(c.appName, 'SportsVIA Passport');
});

// ---------------------------------------------------------------- data notice
test('nothing is stored or shared until the person agrees to the data notice', async () => {
  const kit = await signIn('kit@example.com', 'Kit', 'New', { notice: false });
  let me = await get('/api/me', kit);
  assert.equal(me.person.dataNoticeAt, null);
  const fd = new FormData();
  fd.append('qualTypeId', 'cpr'); fd.append('files', jpg());
  assert.equal((await call('/api/records', { cookie: kit, method: 'POST', form: fd })).status, 409);
  assert.equal((await post('/api/data-notice', kit, {})).status, 200);
  me = await get('/api/me', kit);
  assert.ok(me.person.dataNoticeAt);
});

// ---------------------------------------------------------------- pilot sign-in
test('pilot mode: only listed emails get an on-screen sign-in link', async () => {
  const pilotEnv = { ...env, AUTH_MODE: 'pilot', PILOT_EMAILS: 'tester@example.com, Second@Example.com' };
  const ask = (email) => worker.fetch(new Request('http://localhost/api/auth/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }), pilotEnv);
  assert.equal((await ask('stranger@example.com')).status, 403);
  assert.ok((await (await ask('tester@example.com')).json()).devLink);
  assert.ok((await (await ask('second@example.com')).json()).devLink, 'case-insensitive');
  assert.ok((await (await ask('admin@example.com')).json()).devLink, 'admins are always allowed');
  // SportsVIA can add testers in the app
  assert.equal((await post('/api/admin/pilot', admin, { email: 'Added@Example.com' })).status, 201);
  assert.ok((await (await ask('added@example.com')).json()).devLink);
  assert.ok((await get('/api/admin/pilot', admin)).added.includes('added@example.com'));
  await call('/api/admin/pilot/added%40example.com', { cookie: admin, method: 'DELETE' });
  assert.equal((await ask('added@example.com')).status, 403);
});

// ---------------------------------------------------------------- branding, roles, requests
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], 'logo.png', { type: 'image/png' });
test('organisations brand their portal with a colour and logo', async () => {
  assert.equal((await post('/api/org/gsa/settings', owner, { accent: 'blue' })).status, 400);
  assert.equal((await post('/api/org/gsa/settings', owner, { accent: '#123456' })).status, 400, 'only the six colours');
  assert.equal((await post('/api/org/gsa/settings', approver, { accent: '#1e66f5' })).status, 403, 'approvers cannot change branding');
  assert.equal((await post('/api/org/gsa/settings', owner, { accent: '#1E66F5' })).status, 200);
  const svgFd = new FormData(); svgFd.append('logo', new File(['<svg onload="alert(1)"/>'], 'x.svg', { type: 'image/svg+xml' }));
  assert.equal((await call('/api/org/gsa/logo', { cookie: owner, method: 'POST', form: svgFd })).status, 400, 'SVG is refused');
  const fd = new FormData(); fd.append('logo', png());
  assert.equal((await call('/api/org/gsa/logo', { cookie: owner, method: 'POST', form: fd })).status, 200);
  const mine = (await get('/api/my-organisations', owner)).find((o) => o.id === 'gsa');
  assert.equal(mine.accent, '#1e66f5');
  assert.match(mine.logoUrl, /^\/api\/orgs\/gsa\/logo\?v=\d+$/);
  const logo = await call(mine.logoUrl);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
});

test('organisations build roles only from the SportsVIA qualification list', async () => {
  env.DB._raw.prepare("INSERT INTO organisations (id, name) VALUES ('other', 'Other Club')").run();
  env.DB._raw.prepare(`INSERT INTO qualification_types (id, org_id, name, category, expiry_rule, evidence) VALUES ('other_only', 'other', 'Other club induction', 'Induction', '{"type":"none"}', 'Certificate')`).run();
  const cat = await get('/api/org/gsa/catalogue', owner);
  assert.ok(cat.some((q) => q.id === 'cpr'));
  assert.ok(cat.some((q) => q.id === 'gcc_annual_update' && q.ownOrg), 'own SportsVIA-added items are included');
  assert.ok(!cat.some((q) => q.id === 'other_only'), 'another organisation’s items are not');

  const bad = await post('/api/org/gsa/roles', owner, { name: 'Bad role', requirements: [{ level: 'mandatory', rule: 'other_only' }] });
  assert.equal(bad.status, 400);
  assert.equal((await post('/api/org/gsa/roles', owner, { name: 'Made up', requirements: [{ level: 'mandatory', rule: 'my_own_cert' }] })).status, 400);
  assert.equal((await post('/api/org/gsa/roles', approver, { name: 'X', requirements: [] })).status, 403);

  const created = await post('/api/org/gsa/roles', owner, { name: 'Aqua Aerobics Instructor', department: 'Fitness', notes: 'Weekday mornings',
    requirements: [{ level: 'mandatory', rule: 'wwcc_paid' }, { level: 'mandatory', rule: { any_of: ['cpr', 'first_aid'] } },
      { level: 'mandatory', rule: { qual: 'gcc_annual_update', when: 'once_employed' } }, { level: 'desired', rule: 'swim_teacher' }] });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await post('/api/org/gsa/roles', owner, { name: 'Aqua Aerobics Instructor' })).status, 409, 'names are unique');
  let role = (await get('/api/org/gsa/roles', owner)).find((r) => r.id === id);
  assert.equal(role.requirements.length, 4);
  assert.equal(role.notes, 'Weekday mornings');

  const upd = await call(`/api/org/gsa/roles/${id}`, { cookie: owner, method: 'PUT', json: { name: 'Aqua Instructor', department: 'Fitness', requirements: [{ level: 'mandatory', rule: 'cpr' }] } });
  assert.equal(upd.status, 200);
  role = (await get('/api/org/gsa/roles', owner)).find((r) => r.id === id);
  assert.equal(role.name, 'Aqua Instructor');
  assert.deepEqual(role.requirements, [{ level: 'mandatory', rule: 'cpr' }]);

  // Archive is blocked while someone holds the role
  const members = await get('/api/org/gsa/members', owner);
  const someone = members.find((x) => x.status === 'active');
  assert.equal((await post(`/api/org/gsa/members/${someone.membershipId}/roles`, owner, { positionId: id })).status, 201);
  assert.equal((await post(`/api/org/gsa/roles/${id}/archive`, owner, {})).status, 409);
  const appt = (await get('/api/org/gsa/members', owner)).find((x) => x.membershipId === someone.membershipId).roles.find((r) => r.positionId === id);
  assert.equal((await post(`/api/org/gsa/appointments/${appt.appointmentId}/end`, owner, {})).status, 200);
  // Ending a role takes effect straight away
  const after = (await get('/api/org/gsa/members', owner)).find((x) => x.membershipId === someone.membershipId);
  assert.ok(!after.roles.some((r) => r.positionId === id && !r.ended), 'ended role no longer shows');
  assert.equal((await post(`/api/org/gsa/roles/${id}/archive`, owner, {})).status, 200);
  assert.ok(!(await get('/api/org/gsa/positions', owner)).some((p) => p.id === id), 'archived roles are not offered');
  assert.equal((await post(`/api/org/gsa/roles/${id}/restore`, owner, {})).status, 200);
});

test('organisations request new qualifications from SportsVIA', async () => {
  assert.equal((await post('/api/org/gsa/qualification-requests', owner, { name: '' })).status, 400);
  const r = await post('/api/org/gsa/qualification-requests', owner, { name: 'Bronze Medallion', details: 'Royal Life Saving, renewed yearly' });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.equal((await get('/api/org/gsa/qualification-requests', owner))[0].status, 'open');
  assert.equal((await call('/api/admin/qualification-requests', { cookie: owner })).status, 403, 'only SportsVIA sees all requests');
  const all = await get('/api/admin/qualification-requests', admin);
  assert.ok(all.some((q) => q.id === id && q.org_name));
  assert.equal((await post(`/api/admin/qualification-requests/${id}`, admin, { status: 'declined' })).status, 400, 'decline needs a reason');
  assert.equal((await post(`/api/admin/qualification-requests/${id}`, admin, { status: 'added', response: 'Added as Bronze Medallion' })).status, 200);
  const mine = (await get('/api/org/gsa/qualification-requests', owner)).find((q) => q.id === id);
  assert.equal(mine.status, 'added');
  assert.equal(mine.response, 'Added as Bronze Medallion');
});

// ---------------------------------------------------------------- structure: sites, sports, clubs
test('organisations build a structure, and each admin only sees their own part', async () => {
  const mk = async (who, body) => post('/api/org/gsa/units', who, body);
  assert.equal((await mk(approver, { kind: 'site', name: 'X' })).status, 403, 'approvers can’t change the structure');
  const site = (await (await mk(owner, { kind: 'site', name: 'Kallangur' })).json()).id;
  assert.equal((await mk(owner, { kind: 'site', name: 'Inside', parentId: site })).status, 400, 'a site can’t go inside a site');
  const swim = (await (await mk(owner, { kind: 'sport', name: 'Swimming', parentId: site })).json()).id;
  assert.equal((await mk(owner, { kind: 'club', name: 'Nowhere Club' })).status, 400, 'every club is at a location');
  const riverside = (await (await mk(owner, { kind: 'site', name: 'Riverside courts' })).json()).id;
  const club = (await (await mk(owner, { kind: 'club', name: 'Riverside Tennis Club', parentId: riverside })).json()).id;
  assert.equal((await mk(owner, { kind: 'sport', name: 'swimming', parentId: site })).status, 409, 'no duplicate names in the same place');

  // Admins must be members first: someone not linked can't be added
  assert.equal((await post('/api/org/gsa/team', owner, { email: 'kal.admin@example.com', role: 'admin', unitId: site })).status, 400);
  const linkMember = async (email, given, family) => {
    const pos = env.DB._raw.prepare("SELECT id FROM positions WHERE org_id = 'gsa' AND active = 1 LIMIT 1").get();
    await post('/api/org/gsa/invitations', owner, { email, positionIds: [pos.id] });
    const c = await signIn(email, given, family);
    const inv = (await get('/api/me', c)).invitations.find((i) => i.orgId === 'gsa' || true);
    await post(`/api/memberships/${inv.id}/accept`, c, {});
    return (await get('/api/org/gsa/members', owner)).find((x) => x.email === email).membershipId;
  };
  const kalMem = await linkMember('kal.admin@example.com', 'Kim', 'Kallangur');
  await linkMember('kal.approver@example.com', 'Abe', 'Approver');
  // A site admin for Kallangur, chosen from the members
  assert.equal((await post('/api/org/gsa/team', owner, { membershipId: kalMem, role: 'admin', unitId: site })).status, 201);
  const kal = await signIn('kal.admin@example.com', 'Kim', 'Kallangur');
  const mine = (await get('/api/my-organisations', kal)).find((o) => o.id === 'gsa');
  assert.equal(mine.scopeName, 'Kallangur');

  // One person at Kallangur > Swimming, one at the club
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'ava@example.com', positionIds: ['gsa_lts_instructor'], unitId: swim })).status, 201);
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'cole@example.com', positionIds: ['gsa_lts_instructor'], unitId: club })).status, 201);
  for (const [email, g] of [['ava@example.com', 'Ava'], ['cole@example.com', 'Cole']]) {
    const c = await signIn(email, g, 'Test');
    const inv = (await get('/api/me', c)).invitations[0];
    assert.match(inv.positions[0], /LTS Instructor \((Kallangur › Swimming|Riverside courts › Riverside Tennis Club)\)/);
    assert.equal((await post(`/api/memberships/${inv.id}/accept`, c, {})).status, 200);
  }
  const ava = await signIn('ava@example.com');
  assert.equal((await get('/api/me', ava)).organisations[0].roles[0].place, 'Kallangur › Swimming');

  // The site admin sees Ava, but not Cole (club) or anyone with organisation-wide roles
  const seen = (await get('/api/org/gsa/members', kal)).map((x) => x.email);
  assert.deepEqual(seen, ['ava@example.com']);
  const all = (await get('/api/org/gsa/members', owner)).map((x) => x.email);
  assert.ok(all.includes('ava@example.com') && all.includes('cole@example.com'));
  assert.equal((await get('/api/org/gsa/members', kal))[0].roles[0].place, 'Kallangur › Swimming');

  // Approvals, reports and training follow the same rule
  const coleMem = (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'cole@example.com').membershipId;
  assert.equal((await post('/api/org/gsa/reports', kal, { membershipIds: [coleMem], qualTypeIds: ['cpr'] })).status, 403);
  assert.ok(!(await get('/api/org/gsa/report-options', kal)).people.some((x) => x.membershipId === coleMem));

  // What a site admin can and can't do
  assert.equal((await post('/api/org/gsa/invitations', kal, { email: 'dan@example.com', positionIds: ['gsa_lts_instructor'], unitId: club })).status, 403, 'not outside their site');
  assert.equal((await post('/api/org/gsa/invitations', kal, { email: 'dan@example.com', positionIds: ['gsa_lts_instructor'] })).status, 403, 'must choose a place');
  assert.equal((await post('/api/org/gsa/invitations', kal, { email: 'dan@example.com', positionIds: ['gsa_lts_instructor'], unitId: swim })).status, 201);
  assert.equal((await post('/api/org/gsa/roles', kal, { name: 'Site-only role', requirements: [] })).status, 403, 'roles are set by the organisation');
  assert.equal((await post('/api/org/gsa/settings', kal, { accent: '#1e66f5' })).status, 403, 'branding is set by the organisation');
  assert.equal((await mk(kal, { kind: 'sport', name: 'Diving', parentId: riverside })).status, 403, 'only inside their site');
  assert.equal((await mk(kal, { kind: 'sport', name: 'Diving', parentId: site })).status, 201);
  const avaMem = (await get('/api/org/gsa/members', kal)).find((x) => x.email === 'ava@example.com').membershipId;
  assert.equal((await post(`/api/org/gsa/members/${avaMem}/end`, kal, {})).status, 403, 'only the organisation removes people');
  assert.equal((await post('/api/org/gsa/team', kal, { email: 'kal.approver@example.com', role: 'approver', unitId: swim })).status, 201);
  assert.equal((await post('/api/org/gsa/team', kal, { email: 'x@example.com', role: 'admin', unitId: club })).status, 403);

  // Someone already linked elsewhere can be given a role at this site
  const r = await post('/api/org/gsa/invitations', kal, { email: 'cole@example.com', positionIds: ['gsa_lts_instructor'], unitId: swim });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).added, true);
  const coleSeen = (await get('/api/org/gsa/members', kal)).find((x) => x.email === 'cole@example.com');
  assert.deepEqual(coleSeen.roles.map((x) => x.place), ['Kallangur › Swimming'], 'only their role at this site');

  // Compliance per part
  const tree = await get('/api/org/gsa/units', owner);
  const k = tree.units.find((u) => u.id === site);
  assert.equal(k.people, 2);
  assert.equal(k.nonCompliant, 2);
  assert.equal(k.team[0].email, 'kal.admin@example.com');
  assert.ok(tree.whole.people >= 3);
  assert.equal((await get('/api/org/gsa/units', kal)).whole, null);

  // A part can't be archived while roles are held there
  assert.equal((await post(`/api/org/gsa/units/${swim}/archive`, owner, {})).status, 409);
});

// ---------------------------------------------------------------- new organisations and templates
test('SportsVIA creates a new organisation; its owner starts from a role template', async () => {
  assert.equal((await post('/api/admin/organisations', owner, { name: 'Splash Swim School', ownerEmail: 'jo@splash.example' })).status, 403, 'only SportsVIA');
  assert.equal((await post('/api/admin/organisations', admin, { name: '', ownerEmail: 'jo@splash.example' })).status, 400);
  const r = await post('/api/admin/organisations', admin, { name: 'Splash Swim School', ownerEmail: 'jo@splash.example' });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.match(id, /^splash-swim-school-/);
  assert.equal((await post('/api/admin/organisations', admin, { name: 'splash swim school', ownerEmail: 'x@y.example' })).status, 409);
  const list = await get('/api/admin/organisations', admin);
  const row = list.find((o) => o.id === id);
  assert.equal(row.roles, 0, 'starts with no roles');
  assert.equal(row.owners, 'jo@splash.example');
  assert.ok((await get('/api/admin/pilot', admin)).added.includes('jo@splash.example'), 'owner can sign in during the pilot');

  // The owner signs in and sees their organisation, with no roles
  const jo = await signIn('jo@splash.example', 'Jo', 'Owner');
  assert.equal((await get('/api/my-organisations', jo))[0].role, 'owner');
  assert.equal((await get(`/api/org/${id}/roles`, jo)).length, 0);
  assert.equal((await get(`/api/org/${id}/members`, jo)).length, 0, 'no one from other organisations');

  // Learn to swim school template
  const templates = await get(`/api/org/${id}/role-templates`, jo);
  const lts = templates.find((t) => t.id === 'learn_to_swim');
  assert.deepEqual(lts.roles.map((x) => x.name), ['Administration', 'Learn to Swim Instructor', 'Cleaner']);
  assert.ok(lts.roles[1].required.includes('Swim Teacher Licence'));
  const applied = await post(`/api/org/${id}/role-templates/learn_to_swim/apply`, jo, { roles: ['Administration', 'Learn to Swim Instructor'] });
  assert.equal(applied.status, 201);
  assert.deepEqual((await applied.json()).created, ['Administration', 'Learn to Swim Instructor']);
  const again = await (await post(`/api/org/${id}/role-templates/learn_to_swim/apply`, jo, {})).json();
  assert.deepEqual(again, { created: ['Cleaner'], skipped: ['Administration', 'Learn to Swim Instructor'] });
  const roles = await get(`/api/org/${id}/roles`, jo);
  assert.equal(roles.length, 3);
  const inst = roles.find((x) => x.name === 'Learn to Swim Instructor');
  assert.ok(inst.requirements.some((q) => q.rule === 'swim_teacher' && q.level === 'mandatory'));
  assert.ok(inst.requirements.some((q) => q.rule === 'end_babies' && q.level === 'desired'));
  assert.ok((await get(`/api/org/${id}/role-templates`, jo))[0].roles.every((x) => x.alreadyAdded));
  // Other organisations' admins can't touch it
  assert.equal((await call(`/api/org/${id}/roles`, { cookie: owner })).status, 403);
});

// ---------------------------------------------------------------- free-plan limit: 50 queries per request
test('organisation pages stay under 50 database queries with 40 staff', async () => {
  const raw = env.DB._raw;
  for (let i = 0; i < 40; i++) {
    const pid = `bulk-p${i}`, mid = `bulk-m${i}`;
    raw.prepare("INSERT INTO people (id, public_id, email, given_name, family_name) VALUES (?, ?, ?, 'Bulk', ?)").run(pid, `SV-9${String(i).padStart(3, '0')}-0000`, `bulk${i}@example.com`, `Person ${i}`);
    raw.prepare("INSERT INTO memberships (id, org_id, person_id, email, status, responded_at) VALUES (?, 'gsa', ?, ?, 'active', datetime('now'))").run(mid, pid, `bulk${i}@example.com`);
    raw.prepare("INSERT INTO appointments (id, person_id, org_id, position_id, start_date, membership_id) VALUES (?, ?, 'gsa', 'gsa_lts_instructor', '2026-01-01', ?)").run(`bulk-a${i}`, pid, mid);
    raw.prepare("INSERT INTO qualification_records (id, person_id, qual_type_id, issue_date, status) VALUES (?, ?, 'cpr', '2026-06-01', 'verified')").run(`bulk-r${i}`, pid);
  }
  for (const path of ['/members', '/approvals', '/units', '/report-options', '/training/gcc_annual_update']) {
    env.DB._queries.n = 0;
    const r = await call(`/api/org/gsa${path}`, { cookie: owner });
    assert.equal(r.status, 200, path);
    assert.ok(env.DB._queries.n < 50, `${path} used ${env.DB._queries.n} queries`);
  }
  env.DB._queries.n = 0;
  const all = (await get('/api/org/gsa/members', owner)).filter((x) => x.status === 'active').map((x) => x.membershipId);
  env.DB._queries.n = 0;
  const rep = await call('/api/org/gsa/reports', { cookie: owner, method: 'POST', json: { membershipIds: all.slice(0, 40), qualTypeIds: ['cpr', 'wwcc_paid'], includeEvidence: true } });
  assert.equal(rep.status, 200);
  assert.ok(env.DB._queries.n < 50, `report used ${env.DB._queries.n} queries`);
});

// ---------------------------------------------------------------- reminders
test('expiry reminders go out at 30, 7, 3 days, on the day, then every 3 days while still required', async () => {
  const run = async (today) => (await post('/api/admin/reminders/run', admin, { today })).json();
  assert.equal((await post('/api/admin/reminders/run', owner, {})).status, 403);
  // Rae works for GSA as an LTS Instructor (Blue Card required)
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'rae@example.com', positionIds: ['gsa_lts_instructor'] })).status, 201);
  const rae = await signIn('rae@example.com', 'Rae', 'Reed');
  const inv = (await get('/api/me', rae)).invitations[0];
  await post(`/api/memberships/${inv.id}/accept`, rae, {});
  const raeId = (await get('/api/me', rae)).person.id;
  env.DB._raw.prepare("INSERT INTO qualification_records (id, person_id, qual_type_id, licence_number, issue_date, expiry_date, status) VALUES ('rae-bc', ?, 'wwcc_paid', '123/1', '2024-01-31', '2027-01-31', 'verified')").run(raeId);
  env.DB._raw.prepare("INSERT INTO record_approvals (record_id, org_id, decision, decided_by) VALUES ('rae-bc', 'gsa', 'approved', ?)").run(raeId);
  env.DB._raw.prepare("INSERT INTO bluecard_links (org_id, person_id, linked_on, linked_by) VALUES ('gsa', ?, '2024-02-01', ?)").run(raeId, raeId);
  const mine = (s) => s.emails.filter((e) => e.to === 'rae@example.com');

  // Queensland lets you renew 16 weeks out: one email when that window opens, with the renewal page
  let s = await run('2026-10-11');
  assert.equal(mine(s).length, 1);
  assert.match(mine(s)[0].subject, /You can renew your blue card now/i);
  assert.equal(mine(await run('2026-10-20')).length, 0, 'only once');
  s = await run('2027-01-01');                           // 30 days
  assert.equal(mine(s).length, 1);
  assert.match(mine(s)[0].subject, /expires in 30 days/);
  assert.equal(mine(s)[0].status, 'not_sent', 'logged, waiting for email to be set up');
  assert.equal(mine(await run('2027-01-01')).length, 0, 'only once');
  assert.equal(mine(await run('2027-01-02')).length, 0);
  assert.equal(mine(await run('2027-01-24')).length, 1); // 7 days
  assert.equal(mine(await run('2027-01-28')).length, 1); // 3 days
  s = await run('2027-01-31');                           // on the day
  assert.match(mine(s)[0].subject, /expires today/);
  assert.equal(mine(await run('2027-02-02')).length, 0);
  s = await run('2027-02-03');                           // expired 3 days ago
  assert.match(mine(s)[0].subject, /expired/);
  assert.equal(mine(await run('2027-02-06')).length, 1); // and every 3 days
  assert.equal(mine(await run('2027-02-07')).length, 0);

  // A renewal waiting for a check pauses reminders
  env.DB._raw.prepare("INSERT INTO qualification_records (id, person_id, qual_type_id, licence_number, issue_date, expiry_date, status) VALUES ('rae-bc2', ?, 'wwcc_paid', '123/2', '2027-02-01', '2030-02-01', 'submitted')").run(raeId);
  assert.equal(mine(await run('2027-02-09')).length, 0);
  env.DB._raw.prepare("DELETE FROM qualification_records WHERE id = 'rae-bc2'").run();
  // Turning email reminders off: no email, but the reminder still shows in the app
  assert.equal((await post('/api/profile', rae, { emailReminders: false })).status, 200);
  assert.equal((await get('/api/me', rae)).person.emailReminders, false);
  const off = mine(await run('2027-02-12'));
  assert.equal(off.length, 1);
  assert.equal(off[0].status, 'in_app');
  const bell = await get('/api/notifications', rae);
  assert.ok(bell.unread >= 1);
  assert.match(bell.items[0].title, /Blue Card|expire/i);
  await post('/api/profile', rae, { emailReminders: true });
  assert.equal(mine(await run('2027-02-15')).length, 1);

  // GSA sees the automatic reminders in its history, with only what GSA can see
  const raeMem = (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'rae@example.com').membershipId;
  const hist = (await get(`/api/org/gsa/reminders?membershipId=${raeMem}`, owner)).filter((h) => h.kind !== 'start');
  assert.ok(hist.length >= 6);
  assert.ok(hist.every((h) => h.kind === 'expiry' && h.sentBy === null && h.items.every((i) => i.name.includes('Blue Card'))));
});

test('organisations choose when admins get a summary, and can send reminders with a history', async () => {
  const runOrgs = async (today) => (await post('/api/admin/reminders/run', admin, { today })).json();
  assert.equal((await post('/api/org/gsa/notifications', approver, { frequency: 'daily' })).status, 403);
  assert.equal((await post('/api/org/gsa/notifications', owner, { frequency: 'hourly' })).status, 400);
  // Weekly on Friday: nothing on a Thursday, a summary on Friday
  assert.equal((await post('/api/org/gsa/notifications', owner, { frequency: 'weekly', weekday: 5, includeExpiring: true })).status, 200);
  const toAdmins = (s) => s.emails.filter((e) => /^Genesis/.test(e.subject));
  assert.equal(toAdmins(await runOrgs('2027-03-04')).length, 0, 'Thursday');
  const fri = await runOrgs('2027-03-05');
  assert.ok(toAdmins(fri).length >= 1, 'Friday');
  assert.equal(toAdmins(await runOrgs('2027-03-05')).length, 0, 'once a day');
  assert.equal((await post('/api/org/gsa/notifications', owner, { frequency: 'off', weekday: 1 })).status, 200);
  assert.equal(toAdmins(await runOrgs('2027-03-12')).length, 0, 'off');
  const settings = await get('/api/org/gsa/notifications', owner);
  assert.equal(settings.frequency, 'off');

  // Send reminder to one person, then not again within 24 hours
  const members = await get('/api/org/gsa/members', owner);
  const target = members.find((x) => x.email === 'ava@example.com');
  const r = await post(`/api/org/gsa/members/${target.membershipId}/remind`, owner, {});
  assert.equal(r.status, 201);
  assert.equal((await r.json()).sent, 1);
  assert.equal((await post(`/api/org/gsa/members/${target.membershipId}/remind`, owner, {})).status, 429);
  assert.equal((await post(`/api/org/gsa/members/${target.membershipId}/remind`, approver, {})).status, 403, 'approvers can’t send');
  // Everyone who isn't compliant
  const all = await (await post('/api/org/gsa/remind', owner, {})).json();
  assert.ok(all.sent >= 1);
  assert.ok(all.skipped.recent >= 1);
  // History shows who sent it and what it was about
  const hist = await get(`/api/org/gsa/reminders?membershipId=${target.membershipId}`, owner);
  const manual = hist.find((h) => h.kind === 'manual');
  assert.ok(manual.sentBy);
  assert.ok(manual.items.length >= 1);
  // A site admin only sees history for their part
  const kal = await signIn('kal.admin@example.com');
  const kalHist = await get('/api/org/gsa/reminders', kal);
  const kalMembers = new Set((await get('/api/org/gsa/members', kal)).map((x) => x.membershipId));
  assert.ok(kalHist.every((h) => kalMembers.has(h.membershipId)));
  // SportsVIA sees everything that was sent
  const out = await get('/api/admin/emails', admin);
  assert.equal(out.ready, false);
  assert.ok(out.emails.some((e) => e.kind === 'manual'));
});

// ---------------------------------------------------------------- bulk invites
test('organisations invite many people at once from a spreadsheet', async () => {
  const lts = 'gsa_lts_instructor';
  const rows = [
    { email: 'Zoe@Example.com', name: 'Zoe Park', positionIds: [lts] },
    { email: 'not-an-email', name: 'Bad', positionIds: [lts] },
    { email: 'zoe@example.com', name: 'Zoe again', positionIds: [lts] },
    { email: 'yan@example.com', name: 'Yan Li', positionIds: ['made_up_role'] },
    { email: 'jess@example.com', positionIds: [lts] },                      // already invited earlier
    { email: 'ava@example.com', positionIds: ['gsa_swim_school_co_ordinator'] }, // already linked: role added
  ];
  await post('/api/org/gsa/invitations', owner, { email: 'jess@example.com', positionIds: [lts] });
  for (let i = 0; i < 200; i++) rows.push({ email: `crew${i}@example.com`, name: `Crew ${i}`, positionIds: [lts] });
  assert.equal((await post('/api/org/gsa/invitations/bulk', approver, { rows })).status, 403);
  env.DB._queries.n = 0;
  const r = await post('/api/org/gsa/invitations/bulk', owner, { rows });
  assert.ok(env.DB._queries.n < 50, `used ${env.DB._queries.n} queries for 206 rows`);
  assert.equal(r.status, 201);
  const out = await r.json();
  assert.equal(out.invited, 201);
  assert.equal(out.added, 1);
  assert.equal(out.skipped, 1);
  assert.equal(out.errors, 3);
  assert.deepEqual(out.results.filter((x) => x.status === 'error').map((x) => x.reason), ['Email address doesn’t look right', 'Listed twice', 'Unknown role']);
  // Names show before people sign up, and everyone got an invitation email
  const zoe = (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'zoe@example.com');
  assert.equal(zoe.name, 'Zoe Park');
  assert.equal(zoe.status, 'invited');
  const emails = await get('/api/admin/emails', admin);
  assert.ok(emails.emails.some((e) => e.kind === 'invite' && e.toEmail === 'zoe@example.com'));
  // When Zoe signs up she sees the invitation with her name ready
  const z = await signIn('zoe@example.com');
  const me = await get('/api/me', z);
  assert.equal(me.invitations[0].invitedName, 'Zoe Park');
  // A site admin can only invite into their part
  const kal = await signIn('kal.admin@example.com');
  const k = await (await post('/api/org/gsa/invitations/bulk', kal, { rows: [{ email: 'q1@example.com', positionIds: [lts] }] })).json();
  assert.equal(k.results[0].reason, 'Place is outside the part you look after');
});

// ---------------------------------------------------------------- reading certificates
test('the assistant reads a certificate photo, flags problems, and the reviewer sees it', async () => {
  const reader = await signIn('reader@example.com', 'Sam', 'Taylor');
  const replies = [];
  env.AI = { run: async (model, input) => {
    replies.push(input);
    if (replies.length === 1) throw new Error('5016: Prior to using this model, you must submit the prompt agree');
    if (input.prompt === 'agree') return { response: 'Thank you' };
    return { response: 'Here you go: {"holder_name":"Sam TAYLOR","qualification":"Blue Card","number":"1234567/1","issued":"2025-06-30","expires":"2028-06-30","provider":"Blue Card Services","readable":true}' };
  } };
  try {
    const read = async (cookie) => { const fd = new FormData(); fd.append('qualTypeId', 'wwcc_paid'); fd.append('file', jpg()); return call('/api/records/read', { cookie, method: 'POST', form: fd }); };
    const rr = await read(reader);
    const r = await rr.json();
    assert.equal(r.available, true);
    assert.equal(r.fields.number, '1234567/1');
    assert.equal(r.fields.expires, '2028-06-30');
    assert.deepEqual(r.flags, [], 'name matches Sam Taylor, not expired');
    assert.ok(replies.some((x) => x.prompt === 'agree'), 'accepted the model licence once');
    // Sam changes the number: the reviewer sees the difference
    const rec = await submit(reader, { qualTypeId: 'wwcc_paid', licenceNumber: '9999999/1', issueDate: '2025-06-30', expiryDate: '2028-06-30', readId: r.readId });
    const id = (await rec.json()).id;
    const q = (await get('/api/admin/queue', admin)).find((x) => x.id === id);
    assert.equal(q.autoRead.fields.holderName, 'Sam TAYLOR');
    assert.deepEqual(q.autoRead.differences, ['Number entered (9999999/1) differs from the card (1234567/1)']);
    // Someone else's card is flagged
    env.AI = { run: async () => ({ response: '{"holder_name":"Jordan Smith","qualification":"CPR","number":null,"issued":"2020-01-01","expires":"2021-01-01","provider":null,"readable":true}' }) };
    const other = await (await read(reader)).json();
    assert.deepEqual(other.flags.map((f) => f.code), ['name', 'expired']);
    // A reply that isn't JSON
    env.AI = { run: async () => ({ response: 'I cannot read this image.' }) };
    assert.equal((await (await read(reader)).json()).flags[0].code, 'unreadable');
  } finally { delete env.AI; }
  // Without the AI service the app just says it isn't available
  const fd = new FormData(); fd.append('file', jpg());
  assert.equal((await (await call('/api/records/read', { cookie: reader, method: 'POST', form: fd })).json()).available, false);
});

test('the reader uses Llama 4 first, falls back to Llama 3.2, reads Australian dates and PDFs, and keeps failures', async () => {
  const reader = await signIn('reader2@example.com', 'Ali', 'Khan');
  const read = async (file) => { const fd = new FormData(); fd.append('qualTypeId', 'cpr'); fd.append('file', file || jpg()); return (await call('/api/records/read', { cookie: reader, method: 'POST', form: fd })).json(); };
  const seen = [];
  env.AI = { run: async (model, input) => {
    seen.push([model, input]);
    if (model.includes('llama-4')) throw new Error('3010: Invalid input');
    return { response: '{"holder_name":"Ali Khan","number":"C-77","issued":"05/03/2026","expires":null,"provider":"St John","readable":true}' };
  } };
  try {
    const r = await read();
    assert.equal(r.fields.issued, '2026-03-05', 'day/month/year becomes 2026-03-05');
    const { toIsoDate } = await import('../src/reader.js');
    assert.equal(toIsoDate('20-Aug-2029'), '2029-08-20', 'the Queensland Blue Card format');
    assert.equal(toIsoDate('5 March 2026'), '2026-03-05');
    const { parseReply } = await import('../src/reader.js');
    assert.equal(parseReply('{"card_type":"Volunteer","readable":true}').cardType, 'volunteer');
    assert.equal(seen[0][0], '@cf/meta/llama-4-scout-17b-16e-instruct');
    assert.equal(seen[0][1].messages[1].content[1].type, 'image_url', 'Llama 4 gets the photo as an image part');
    assert.ok(seen[1][0].includes('llama-3.2'), 'then falls back');
    // Both fail: the person is told, and SportsVIA can see why
    env.AI = { run: async () => { throw new Error('4006: daily free allocation used up'); } };
    const bad = await read();
    assert.equal(bad.reason, 'error');
    assert.match(JSON.parse(env.DB._raw.prepare("SELECT result FROM ai_reads WHERE result LIKE '%allocation%' LIMIT 1").get().result).error, /allocation/);
    // A PDF certificate: its text is read
    env.AI = { toMarkdown: async () => [{ data: 'Certificate of completion. Ali Khan. HLTAID009 Provide CPR. Date 05/03/2026. Certificate number C-88. St John Ambulance.' }],
      run: async (model, input) => { assert.match(input.messages[1].content, /HLTAID009/); return { response: { holder_name: 'Ali Khan', number: 'C-88', issued: '2026-03-05', readable: true } }; } };
    const pdf = await read(new File([new Uint8Array([37, 80, 68, 70])], 'cpr.pdf', { type: 'application/pdf' }));
    assert.equal(pdf.fields.number, 'C-88', 'a reply that is already an object is fine too');
  } finally { delete env.AI; }
});

// ---------------------------------------------------------------- cropping evidence
test('a photo can be cropped while waiting, and by SportsVIA; the original is kept', async () => {
  const p = await signIn('cropper@example.com', 'Cara', 'Cropper');
  const id = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-06-01' })).json()).id;
  const docs = (await get('/api/records/' + id, p)).documents;
  const doc = docs[0];
  const crop = async (cookie, type = 'image/jpeg') => {
    const fd = new FormData();
    fd.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], 'crop.jpg', { type }));
    return call(`/api/documents/${doc.id}/crop`, { cookie, method: 'POST', form: fd });
  };
  assert.equal((await crop(await signIn('nosy@example.com', 'Nora', 'Nosy'))).status, 404, 'someone else can’t');
  assert.equal((await crop(p, 'image/png')).status, 400);
  const r = await crop(p);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).size, 6);
  const row = env.DB._raw.prepare('SELECT * FROM documents WHERE id = ?').get(doc.id);
  assert.ok(row.original_key && row.original_key !== row.storage_key);
  assert.ok(await env.DOCS.get(row.original_key), 'original upload kept');
  assert.equal((await call(`/api/documents/${doc.id}`, { cookie: p })).headers.get('content-type'), 'image/jpeg');
  // Once it's checked, only SportsVIA can change it
  await post(`/api/admin/records/${id}/review`, admin, { decision: 'verified', validityChecked: true });
  assert.equal((await crop(p)).status, 409);
  assert.equal((await crop(admin)).status, 200);
  const again = env.DB._raw.prepare('SELECT * FROM documents WHERE id = ?').get(doc.id);
  assert.equal(again.original_key, row.original_key, 'still points at the very first upload');
  assert.equal(await env.DOCS.get(row.storage_key), null, 'earlier crop removed');
});

// ---------------------------------------------------------------- security
test('a new admin session needs the code again; recovery codes work once', async () => {
  const s2 = await signIn('admin@example.com');
  assert.equal((await get('/api/me', s2)).person.adminStep, 'verify');
  assert.equal((await call('/api/admin/queue', { cookie: s2 })).status, 403);
  assert.equal((await call('/api/documents/anything', { cookie: s2 })).status, 404, 'no admin access to documents either');
  assert.equal((await post('/api/two-step/verify', s2, { code: '123456' })).status, 400);
  const code = await totp(unbase32(adminSecret), Math.floor(Date.now() / 30000));
  assert.equal((await post('/api/two-step/verify', s2, { code })).status, 200);
  assert.equal((await call('/api/admin/queue', { cookie: s2 })).status, 200);
  // The code is asked again after 2 hours, even in the same sign-in
  env.DB._raw.prepare("UPDATE sessions SET mfa_at = datetime('now', '-3 hours') WHERE rowid = (SELECT max(rowid) FROM sessions WHERE mfa_at IS NOT NULL)").run();
  assert.equal((await get('/api/me', s2)).person.adminStep, 'verify');
  assert.equal((await call('/api/admin/queue', { cookie: s2 })).status, 403);
  // Recovery code (lost phone)
  const s3 = await signIn('admin@example.com');
  const r = await (await post('/api/two-step/verify', s3, { code: adminRecovery[0].toLowerCase() })).json();
  assert.equal(r.recoveryCodesLeft, 9);
  const s4 = await signIn('admin@example.com');
  assert.equal((await post('/api/two-step/verify', s4, { code: adminRecovery[0] })).status, 400, 'used codes don’t work again');
  // Too many wrong tries are refused
  for (let i = 0; i < 6; i++) await post('/api/two-step/verify', s4, { code: '000001' });
  assert.equal((await post('/api/two-step/verify', s4, { code })).status, 429);
  // Staff never see the two-step prompt
  assert.equal((await get('/api/me', await signIn('plain@example.com'))).person.adminStep, null);
});

test('sign-in links are rate limited per email and per network', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post('/api/auth/request', null, { email: 'spam@example.com' })).status, 200);
  assert.equal((await post('/api/auth/request', null, { email: 'spam@example.com' })).status, 429);
  const fromIp = (email) => call('/api/auth/request', { method: 'POST', json: { email }, headers: { 'cf-connecting-ip': '203.0.113.9' } });
  for (let i = 0; i < 30; i++) await fromIp(`n${i}@example.com`);
  assert.equal((await fromIp('fresh@example.com')).status, 429);
});

test('when someone else opens a document, it shows in the owner’s history', async () => {
  const p = await signIn('viewed@example.com', 'Vic', 'Viewed');
  const id = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-06-01' })).json()).id;
  const doc = (await get('/api/records/' + id, p)).documents[0];
  await call(`/api/documents/${doc.id}`, { cookie: p });
  await call(`/api/documents/${doc.id}`, { cookie: admin });
  await call(`/api/documents/${doc.id}`, { cookie: admin }); // within 30 minutes: one entry
  const trail = (await get('/api/records/' + id, p)).trail.filter((t) => t.action === 'document_viewed');
  assert.equal(trail.length, 1);
  assert.equal(trail[0].detail.by, 'sportsvia');
});

// ---------------------------------------------------------------- QLD Blue Card
test('Blue Card: validity check, link in the BCS portal, suspension alerts', async () => {
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Front Desk (BC test)', requirements: [{ level: 'mandatory', rule: 'wwcc_paid' }] })).json();
  await post('/api/org/gsa/invitations', owner, { email: 'bo@example.com', positionIds: [role.id] });
  const bo = await signIn('bo@example.com', 'Bo', 'Brown');
  await post(`/api/memberships/${(await get('/api/me', bo)).invitations[0].id}/accept`, bo, {});
  const rec = (await (await submit(bo, { qualTypeId: 'wwcc_paid', licenceNumber: '1678458/3', issueDate: '2024-08-20', expiryDate: '2029-08-20' })).json()).id;

  // SportsVIA must tick the validity-checker box for a QLD Blue Card
  assert.equal((await post(`/api/admin/records/${rec}/review`, admin, { decision: 'verified' })).status, 400);
  assert.equal((await post(`/api/admin/records/${rec}/review`, admin, { decision: 'verified', validityChecked: true })).status, 200);

  const boNow = async () => (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'bo@example.com');
  // Approved but not linked: not compliant, waiting on the organisation to link
  assert.equal((await post(`/api/org/gsa/records/${rec}/approval`, owner, { decision: 'approved' })).status, 200);
  let m = await boNow();
  assert.equal(m.overall, 'not_cleared');
  const q = m.roles[0].blocking[0];
  assert.equal(q.pendingWith, 'link');
  assert.equal(q.blueCard.linkedOn, null);
  const list = await get('/api/org/gsa/bluecard', owner);
  const row = list.people.find((x) => x.email === 'bo@example.com');
  assert.equal(row.linkedOn, null);
  assert.equal(row.card.number, '1678458/3');
  assert.ok(row.neededBy.includes('Front Desk (BC test)'));

  // Linked: compliant
  assert.equal((await post(`/api/org/gsa/bluecard/${m.membershipId}/link`, owner, { linkedOn: '2099-01-01' })).status, 400, 'not in the future');
  assert.equal((await post(`/api/org/gsa/bluecard/${m.membershipId}/link`, owner, {})).status, 200);
  assert.equal((await boNow()).overall, 'cleared');

  // Suspension: non-compliant straight away, admins and SportsVIA emailed
  assert.equal((await post(`/api/org/gsa/bluecard/${m.membershipId}/notice`, approver, { kind: 'suspended', noticeDate: '2026-11-30' })).status, 403);
  const n = await post(`/api/org/gsa/bluecard/${m.membershipId}/notice`, owner, { kind: 'suspended', noticeDate: '2026-11-30' });
  assert.equal(n.status, 201);
  m = await boNow();
  assert.equal(m.overall, 'not_cleared');
  assert.equal(m.roles[0].blocking[0].blueCard.notice.kind, 'suspended');
  const mails = env.DB._raw.prepare("SELECT to_email AS toEmail FROM email_log WHERE kind = 'bluecard'").all();
  assert.ok(mails.some((e) => e.toEmail === 'owner@gsa.example'));
  assert.ok(mails.some((e) => e.toEmail === 'admin@example.com'));
  assert.ok(!mails.some((e) => e.toEmail === 'bo@example.com'), 'the card holder isn’t emailed by us');
  // Bo sees it on their passport for GSA
  const org = (await get('/api/me', bo)).organisations.find((o) => o.orgId === 'gsa');
  assert.equal(org.roles[0].requirements[0].blueCard.notice.kind, 'suspended');
  // SportsVIA sees the notice
  assert.ok((await get('/api/admin/bluecard-notices', admin)).some((x) => x.person.email === 'bo@example.com' && x.open));

  // Suspension ends: compliant again
  const nid = (await n.json()).id;
  assert.equal((await post(`/api/org/gsa/bluecard/notices/${nid}/clear`, owner, { reason: 'ended' })).status, 200);
  assert.equal((await boNow()).overall, 'cleared');
  // A cancellation can't be "ended", only corrected if it was a mistake
  const c = await (await post(`/api/org/gsa/bluecard/${m.membershipId}/notice`, owner, { kind: 'cancelled', noticeDate: '2026-12-01' })).json();
  assert.equal((await post(`/api/org/gsa/bluecard/notices/${c.id}/clear`, owner, { reason: 'ended' })).status, 400);
  assert.equal((await boNow()).overall, 'not_cleared');
  // History keeps both
  assert.equal((await get('/api/org/gsa/bluecard', owner)).history.filter((h) => h.name === 'Bo Brown').length, 2);
  // Approving a renewal with "linked" ticked links at the same time
  assert.equal((await call(`/api/org/gsa/bluecard/${m.membershipId}/link`, { cookie: owner, method: 'DELETE' })).status, 200);
  assert.equal((await get('/api/org/gsa/bluecard', owner)).people.find((x) => x.email === 'bo@example.com').linkedOn, null);
});

// ---------------------------------------------------------------- Role check and the bell
test('Role check: an organisation scanning a Digital ID sees compliance for its roles', async () => {
  const cara = await signIn('rc.person@example.com', 'Ria', 'Check');
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Kiosk volunteer', requirements: [{ level: 'mandatory', rule: 'cpr' }] })).json();
  await post('/api/org/gsa/invitations', owner, { email: 'rc.person@example.com', positionIds: [role.id] });
  await post(`/api/memberships/${(await get('/api/me', cara)).invitations[0].id}/accept`, cara, {});
  const { code } = await get('/api/id/code', cara);
  // Public scan: no role check
  assert.doesNotMatch(await (await call('/v/' + code)).text(), /Role check/);
  // GSA owner scanning: role check with the reason
  const html = await (await call('/v/' + code, { cookie: owner })).text();
  assert.match(html, /Role check · Genesis Sport/);
  assert.match(html, /NON-COMPLIANT/);
  assert.match(html, /CPR Certificate: not provided/);
  // Someone from another organisation, where they aren't linked
  env.DB._raw.prepare("INSERT INTO organisations (id, name) VALUES ('other-club', 'Other Swim Club')").run();
  const other = await signIn('other.owner@example.com', 'Oli', 'Other');
  env.DB._raw.prepare("INSERT INTO org_users (org_id, person_id, role) SELECT 'other-club', id, 'owner' FROM people WHERE email = 'other.owner@example.com'").run();
  assert.match(await (await call('/v/' + code, { cookie: other })).text(), /NOT LINKED/);
  // The person is told when things happen: SportsVIA's decision lands in their bell
  const rec = (await (await submit(cara, { qualTypeId: 'cpr', issueDate: '2026-06-01' })).json()).id;
  await post(`/api/admin/records/${rec}/review`, admin, { decision: 'verified' });
  await post(`/api/org/gsa/records/${rec}/approval`, owner, { decision: 'approved' });
  const bell = await get('/api/notifications', cara);
  assert.equal(bell.unread, 4, 'invitation, what to get ready (role starts today), verified, approved');
  assert.deepEqual(bell.items.slice(0, 2).map((n) => n.title), ['Genesis Sport & Aquatics (GSA) approved your CPR Certificate', 'CPR Certificate verified by SportsVIA']);
  assert.match(bell.items[2].title, /You start at Genesis Sport & Aquatics \(GSA\) today/);
  assert.match(bell.items[3].title, /wants to link with you/);
  assert.equal((await get('/api/me', cara)).unread, 4);
  await post('/api/notifications/read', cara, {});
  assert.equal((await get('/api/notifications', cara)).unread, 0);
  // People can delete one notification, or clear them all
  const firstId = (await get('/api/notifications', cara)).items[0].id;
  assert.equal((await call(`/api/notifications/${firstId}`, { cookie: cara, method: 'DELETE' })).status, 200);
  assert.equal((await get('/api/notifications', cara)).items.length, 3);
  assert.equal((await call('/api/notifications', { cookie: cara, method: 'DELETE' })).status, 200);
  assert.equal((await get('/api/notifications', cara)).items.length, 0);
  assert.match(await (await call('/v/' + code, { cookie: owner })).text(), /COMPLIANT/);
});

// ---------------------------------------------------------------- qualification list and demo
test('SportsVIA admins edit the qualification list and answer requests in one step', async () => {
  const viewer = await signIn('quallist@example.com', 'Quin', 'List');
  const req = await (await post('/api/org/gsa/qualification-requests', owner, { name: 'Bronze Medallion (BM test)', details: 'RLSSA, renewed yearly' })).json();
  assert.equal((await post('/api/admin/qual-types', owner, { name: 'Nope' })).status, 403);
  assert.equal((await post('/api/admin/qual-types', admin, { name: 'Bronze Medallion', category: 'Aquatics', evidence: 'Certificate', expiryType: 'years_from_issue', expiryYears: 0 })).status, 400);
  const r = await post('/api/admin/qual-types', admin, { name: 'Bronze Medallion', category: 'Aquatics', evidence: 'Photo of your certificate', expiryType: 'years_from_issue', expiryYears: 1, requestId: req.id, approvedProviders: ['Royal Life Saving'] });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.equal(id, 'bronze_medallion');
  // Staff can now add it; the requester is told
  assert.ok((await get('/api/qualification-types', viewer)).some((t) => t.id === id && t.expiryYears === 1));
  const bell = await get('/api/org/gsa/inbox', owner);
  assert.ok(bell.items.some((n) => /SportsVIA added “Bronze Medallion \(BM test\)”/.test(n.title)));
  assert.equal((await get('/api/admin/qualification-requests', admin)).find((q) => q.id === req.id).status, 'added');
  // A new state's WWCC appears under "choose your state"
  await post('/api/admin/qual-types', admin, { name: 'Working with Children Check – NSW', category: 'Child safety', evidence: 'Your WWC number and clearance', expiryType: 'years_from_issue', expiryYears: 5, wwccState: 'NSW' });
  assert.ok((await get('/api/qualification-types', viewer)).some((t) => t.wwccState === 'NSW'));
  // Edit, then retire: blocked while a role needs it
  assert.equal((await call(`/api/admin/qual-types/${id}`, { cookie: admin, method: 'PUT', json: { name: 'Bronze Medallion', category: 'Aquatics', evidence: 'Photo of your certificate', expiryType: 'none' } })).status, 200);
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'BM role', requirements: [{ level: 'mandatory', rule: id }] })).json();
  assert.equal((await post(`/api/admin/qual-types/${id}/retire`, admin, {})).status, 409);
  await post(`/api/org/gsa/roles/${role.id}/archive`, owner, {});
  assert.equal((await post(`/api/admin/qual-types/${id}/retire`, admin, {})).status, 200);
  assert.ok(!(await get('/api/qualification-types', viewer)).some((t) => t.id === id), 'retired ones aren’t offered');
  assert.equal((await get('/api/admin/qual-types', admin)).find((t) => t.id === id).active, false);
});

test('the demo organisation resets to a known state and never emails anyone', async () => {
  env.DB._queries.n = 0;
  const r = await (await post('/api/admin/demo/reset', admin, {})).json();
  assert.ok(env.DB._queries.n < 50, `used ${env.DB._queries.n} queries`);
  assert.equal(r.people, 21);
  const members = await get('/api/org/demo/members', admin);
  const by = (first) => members.find((m) => (m.name || '').startsWith(first));
  assert.equal(by('Ava').overall, 'cleared');
  assert.equal(by('Ben').overall, 'cleared_due_soon');
  assert.equal(by('Daniel').overall, 'not_cleared');
  assert.equal(by('Finn').roles[0].blocking[0].pendingWith, 'link');
  assert.equal(by('Grace').roles[0].blocking[0].pendingWith, 'sportsvia');
  assert.equal(by('Isla').roles[0].blocking[0].blueCard.notice.kind, 'suspended');
  assert.equal(by('Noah').status, 'invited');
  assert.equal((await get('/api/org/demo/approvals', admin)).waiting.length, 3, 'Harry, Priya and Marcus are waiting for approval');
  // South Australia: each person at a different stage of the certificate process
  assert.equal(by('Lucy').overall, 'starting', 'Lucy starts in 3 days with no check');
  const w = await get('/api/org/demo/wwcc', admin);
  const steps = (first) => w.people.find((x) => x.name.startsWith(first));
  assert.ok(steps('Sam').due.some((d) => d.step === 'sa_verified'), 'Sam: certificate to upload');
  assert.ok(steps('Zoe').due.find((d) => d.step === 'sa_interest').overdue, 'Zoe: interest overdue');
  assert.ok(steps('Zoe').due.find((d) => d.step === 'sa_verified').waiting, 'Zoe: certificate with SportsVIA');
  assert.ok(steps('Ethan').done.find((d) => d.step === 'sa_verified').svCheckedAt);
  assert.ok((await get('/api/admin/sa-certificates', admin)).some((x) => x.status === 'pending' && x.person.name === 'Zoe Mitchell'));
  assert.equal(steps('Ethan').due.length, 0);
  const cert = await call(`/api/org/demo/wwcc/steps/${steps('Ethan').membershipId}/sa_verified/file`, { cookie: admin });
  assert.equal(cert.status, 200);
  assert.match(new TextDecoder().decode(await cert.arrayBuffer()).slice(0, 8), /^%PDF/);
  // A form with two reports, and a checklist with its history
  const forms = await get('/api/org/demo/forms', admin);
  assert.equal(forms.forms.length, 1);
  assert.equal(forms.forms[0].total, 2);
  const checks = await get('/api/org/demo/equipment', admin);
  assert.ok(JSON.stringify(checks).includes('Opening checklist'));
  // Reset again: same picture, nothing left over
  await post('/api/admin/demo/reset', admin, {});
  assert.equal((await get('/api/org/demo/members', admin)).length, 22);
  // Reminders go to the app only, never by email; demo people can't sign in
  const s = await (await post('/api/org/demo/remind', admin, {})).json();
  assert.ok(env.DB._raw.prepare("SELECT count(*) AS n FROM email_log WHERE to_email LIKE '%.invalid' AND status != 'in_app'").get().n === 0);
  assert.equal((await post('/api/auth/request', null, { email: 'ava.nguyen@demo.sportsvia.invalid' })).status, 400);
  assert.ok(s);
});

test('staff can download all their data, and close their account', async () => {
  const p = await signIn('leaver@example.com', 'Lee', 'Leaver');
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Leaver role', requirements: [{ level: 'mandatory', rule: 'cpr' }] })).json();
  await post('/api/org/gsa/invitations', owner, { email: 'leaver@example.com', positionIds: [role.id] });
  await post(`/api/memberships/${(await get('/api/me', p)).invitations[0].id}/accept`, p, {});
  const kept = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-06-01' })).json()).id;
  const gone = (await (await submit(p, { qualTypeId: 'first_aid', issueDate: '2026-06-01' })).json()).id;
  await post(`/api/org/gsa/records/${kept}/approval`, owner, { decision: 'approved' });
  // Download: a zip with the data file and the documents
  const z = await call('/api/me/export', { cookie: p });
  assert.equal(z.status, 200);
  assert.equal(z.headers.get('content-type'), 'application/zip');
  const bytes = new Uint8Array(await z.arrayBuffer());
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /my-sportsvia-data\.json/);
  assert.match(text, /"qualification": "CPR Certificate"/);
  assert.match(text, /documents\//);
  // Close: needs the email typed; the sole owner of an organisation can't
  assert.equal((await post('/api/me/close', p, { confirm: 'wrong' })).status, 400);
  assert.equal((await post('/api/me/close', owner, { confirm: 'owner@gsa.example' })).status, 409);
  const c = await (await post('/api/me/close', p, { confirm: 'Leaver@example.com' })).json();
  assert.equal(c.deleted, 1);
  assert.equal(c.keptForOrganisations, 1);
  assert.equal((await call('/api/me', { cookie: p })).status, 401, 'signed out');
  assert.equal(env.DB._raw.prepare('SELECT count(*) AS n FROM qualification_records WHERE id = ?').get(gone).n, 0);
  assert.equal(env.DB._raw.prepare('SELECT count(*) AS n FROM qualification_records WHERE id = ?').get(kept).n, 1, 'GSA keeps what it reviewed');
  const m = (await get('/api/org/gsa/members', owner)).find((x) => x.name === 'Lee Leaver');
  assert.ok(!m || m.status !== 'active', 'no longer an active member');
  // Signing in again with the same email starts a fresh, empty passport
  const again = await signIn('leaver@example.com');
  assert.equal((await get('/api/me', again)).records.length, 0);
});

test('when someone unlinks themselves, admins are told and must acknowledge it with CONFIRM; former records stay viewable', async () => {
  const p = await signIn('quitter@example.com', 'Quinn', 'Quitter');
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Quitter role', requirements: [{ level: 'mandatory', rule: 'cpr' }] })).json();
  await post('/api/org/gsa/invitations', owner, { email: 'quitter@example.com', positionIds: [role.id] });
  const inv = (await get('/api/me', p)).invitations[0].id;
  await post(`/api/memberships/${inv}/accept`, p, {});
  const rec = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-06-01' })).json()).id;
  await post(`/api/org/gsa/records/${rec}/approval`, owner, { decision: 'approved' });
  assert.equal((await post(`/api/memberships/${inv}/leave`, p)).status, 200);
  // Bell for the owner, and listed until acknowledged
  const bell = await get('/api/org/gsa/inbox', owner);
  assert.ok(bell.items.some((x) => /Quinn Quitter unlinked/.test(x.title) && x.tone === 'bad'));
  const l = await get('/api/org/gsa/leavers', owner);
  assert.ok(l.some((x) => x.membershipId === inv && x.roles.includes('Quitter role')));
  // Former page: roles and the approved record
  const f = await get(`/api/org/gsa/members/${inv}/former`, owner);
  assert.equal(f.how, 'left'); assert.equal(f.needsAck, true);
  assert.ok(f.roles.some((r) => r.positionName === 'Quitter role'));
  assert.ok(f.records.some((r) => r.id === rec && r.decision === 'approved'));
  // Needs CONFIRM typed
  assert.equal((await post(`/api/org/gsa/members/${inv}/acknowledge-left`, owner, { confirm: 'yes' })).status, 400);
  assert.equal((await post(`/api/org/gsa/members/${inv}/acknowledge-left`, owner, { confirm: 'CONFIRM' })).status, 200);
  assert.ok(!(await get('/api/org/gsa/leavers', owner)).some((x) => x.membershipId === inv));
  const after = await get(`/api/org/gsa/members/${inv}/former`, owner);
  assert.equal(after.needsAck, false); assert.ok(after.ackAt);
});

test('organisations see who approved each qualification and when; the person does not', async () => {
  const p = await signIn('approved@example.com', 'Ari', 'Approved');
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Approver test role', requirements: [{ level: 'mandatory', rule: 'cpr' }] })).json();
  await post('/api/org/gsa/invitations', owner, { email: 'approved@example.com', positionIds: [role.id] });
  await post(`/api/memberships/${(await get('/api/me', p)).invitations[0].id}/accept`, p, {});
  const rec = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-06-01' })).json()).id;
  await post(`/api/org/gsa/records/${rec}/approval`, owner, { decision: 'approved' });
  const ownerName = (await get('/api/me', owner)).person;
  const m = (await get('/api/org/gsa/members', owner)).find((x) => x.name === 'Ari Approved');
  const r = m.records.find((x) => x.id === rec);
  assert.equal(r.decidedBy, `${ownerName.givenName} ${ownerName.familyName}`.trim());
  assert.ok(r.decidedAt);
  const mine = JSON.stringify(await get('/api/me', p));
  assert.ok(!mine.includes('decidedBy') && !mine.includes(ownerName.familyName), 'not in the passport');
});

test('NSW checks: digital, check number WWC…E/V decides the clearance, unpaid-only refused for paid work', async () => {
  const p = await signIn('nsw@example.com', 'Nia', 'Sydney');
  const e = (x) => ({ qualTypeId: 'wwcc_paid_nsw', expiryDate: '2030-05-12', ...x });
  // Not a NSW number
  let r = await submit(p, e({ licenceNumber: '1234567/1', cardType: 'paid' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /start with WWC/);
  // Ends in V (unpaid only): refused for paid work
  r = await submit(p, e({ licenceNumber: 'WWC0884263V' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /unpaid work only/);
  // Type chosen doesn't match the number's letter
  r = await submit(p, e({ licenceNumber: 'WWC0884263E', cardType: 'volunteer' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /ends in E/);
  // Ends in E: paid and unpaid work, filled in from the number
  r = await submit(p, e({ licenceNumber: 'WWC0884263E' }));
  assert.equal(r.status, 201);
  const id = (await r.json()).id;
  assert.equal(env.DB._raw.prepare('SELECT card_type FROM qualification_records WHERE id = ?').get(id).card_type, 'paid');
  // An application (APP) number has no letter yet: accepted without a clearance type
  r = await submit(p, { qualTypeId: 'wwcc_volunteer_nsw', licenceNumber: 'APP0123456', expiryDate: '2027-01-01' });
  assert.equal(r.status, 201);
  const t = (await get('/api/catalogue', p)).find?.((x) => x.id === 'wwcc_paid_nsw');
  if (t) assert.match(t.evidence, /Service NSW app/);
});

test('ACT WWVP: registration number required, digits only', async () => {
  const p = await signIn('act@example.com', 'Ava', 'Canberra');
  let r = await submit(p, { qualTypeId: 'wwcc_paid_act', expiryDate: '2030-11-07' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /registration number/i);
  r = await submit(p, { qualTypeId: 'wwcc_paid_act', licenceNumber: 'ABC123', expiryDate: '2030-11-07' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /digits only/);
  // Registration type is required; role-based and conditional need what it's restricted to
  r = await submit(p, { qualTypeId: 'wwcc_paid_act', licenceNumber: '75776552', expiryDate: '2030-11-07' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /registration type/);
  r = await submit(p, { qualTypeId: 'wwcc_paid_act', licenceNumber: '75776552', expiryDate: '2030-11-07', registrationType: 'conditional' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /conditions/);
  r = await submit(p, { qualTypeId: 'wwcc_paid_act', licenceNumber: '75776552', expiryDate: '2030-11-07', registrationType: 'role_based', registrationConditions: 'Swim teaching at Genesis only' });
  assert.equal(r.status, 201);
  const row = env.DB._raw.prepare('SELECT registration_type, registration_conditions FROM qualification_records WHERE id = ?').get((await r.json()).id);
  assert.equal(row.registration_type, 'role_based'); assert.equal(row.registration_conditions, 'Swim teaching at Genesis only');
  r = await submit(p, { qualTypeId: 'wwcc_volunteer_act', licenceNumber: '75776552', expiryDate: '2030-11-07', registrationType: 'general', registrationConditions: 'ignored' });
  assert.equal(r.status, 201);
});

test('SA: SRN, applicant type (tertiary student counts for paid work), and the Certificate of Interrogation step', async () => {
  const p = await signIn('sa@example.com', 'Sam', 'Adelaide');
  const e = (x) => ({ qualTypeId: 'wwcc_paid_sa', issueDate: '2026-04-06', ...x });
  let r = await submit(p, e({ licenceNumber: '123', cardType: 'paid' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /SRN/);
  r = await submit(p, e({ licenceNumber: 'SRN 1162-5472', cardType: 'volunteer' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /employee check/);
  r = await submit(p, e({ licenceNumber: 'SRN 1162-5472', cardType: 'student' }));
  assert.equal(r.status, 201);
  const saRecId = (await r.json()).id;
  await post(`/api/admin/records/${saRecId}/review`, admin, { decision: 'verified', validityChecked: true });
  // Organisation side: verifying needs the certificate uploaded
  const site = (await (await post('/api/org/gsa/units', owner, { kind: 'site', name: 'Adelaide pool (SA test)', address: { street: '1 Pool Rd', suburb: 'Adelaide', state: 'SA', postcode: '5000' } })).json()).id;
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Coach (SA test)', requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }] })).json();
  await post('/api/org/gsa/invitations', owner, { email: 'sa@example.com', positionIds: [role.id], unitId: site });
  await post(`/api/memberships/${(await get('/api/me', p)).invitations[0].id}/accept`, p, {});
  const w = await get('/api/org/gsa/wwcc', owner);
  const person = w.people.find((x) => x.name === 'Sam Adelaide');
  assert.ok(person.due.some((d) => d.step === 'sa_verified') && person.due.some((d) => d.step === 'sa_interest'));
  assert.equal((await post('/api/org/gsa/wwcc/steps', owner, { membershipId: person.membershipId, step: 'sa_verified' })).status, 400);
  const fd = new FormData(); fd.append('membershipId', person.membershipId); fd.append('step', 'sa_verified');
  fd.append('file', new File([new Uint8Array([37, 80, 68, 70])], 'certificate.pdf', { type: 'application/pdf' }));
  assert.equal((await call('/api/org/gsa/wwcc/steps', { cookie: owner, method: 'POST', form: fd })).status, 200);
  // Not compliant in SA until the certificate is verified (sighting the outcome email isn't enough)
  await post(`/api/org/gsa/records/${saRecId}/approval`, owner, { decision: 'approved' });
  const saReq = async () => (await get('/api/org/gsa/members', owner)).find((x) => x.membershipId === person.membershipId).roles.flatMap((r) => r.requirements).find((q) => q.placeState === 'SA');
  assert.equal((await saReq()).pendingWith, 'sa_checking', 'approved, certificate with SportsVIA: not compliant yet');
  // The organisation's own Screening SA portal: on the To do list until recorded
  let wsa = await get('/api/org/gsa/wwcc', owner);
  assert.equal(wsa.saPortalNeeded, true);
  assert.equal((await post('/api/org/gsa/wwcc/sa-portal', owner, { on: '2026-12-01', ref: 'ORG-123' })).status, 200);
  wsa = await get('/api/org/gsa/wwcc', owner);
  assert.equal(wsa.saPortalNeeded, false);
  assert.equal(wsa.saPortal.ref, 'ORG-123');
  // Uploaded: with SportsVIA for checking, not done yet, and not on the organisation's to-do count
  const sam = async () => (await get('/api/org/gsa/wwcc', owner)).people.find((x) => x.name === 'Sam Adelaide');
  let st = (await sam()).due.find((d) => d.step === 'sa_verified');
  assert.ok(st.waiting);
  const held = await saReq();
  assert.notEqual(held.result, 'met', 'certificate with SportsVIA: still not compliant');
  assert.equal(held.pendingWith, 'sa_checking');
  assert.ok(!(await sam()).done.some((d) => d.step === 'sa_verified'));
  assert.equal((await call(`/api/org/gsa/wwcc/steps/${person.membershipId}/sa_verified/file`, { cookie: owner })).status, 200);
  // The Control Centre sees it, with their SRN
  const list = await get('/api/admin/sa-certificates', admin);
  const item = list.find((x) => x.membershipId === person.membershipId);
  assert.equal(item.status, 'pending');
  assert.equal((await call(`/api/admin/sa-certificates/${person.membershipId}/file`, { cookie: admin })).status, 200);
  assert.equal((await call(`/api/admin/sa-certificates/${person.membershipId}/file`, { cookie: owner })).status, 403, 'organisations use their own route');
  // Not accepted needs a reason; the organisation is told and the step comes back
  assert.equal((await post(`/api/admin/sa-certificates/${person.membershipId}/decide`, admin, { decision: 'rejected' })).status, 400);
  assert.equal((await post(`/api/admin/sa-certificates/${person.membershipId}/decide`, admin, { decision: 'rejected', reason: 'The date of birth doesn’t match' })).status, 200);
  st = (await sam()).due.find((d) => d.step === 'sa_verified');
  assert.ok(st.rejected && /date of birth/.test(st.why));
  // Upload again, SportsVIA verifies: now done
  assert.equal((await call('/api/org/gsa/wwcc/steps', { cookie: owner, method: 'POST', form: fd })).status, 200);
  assert.ok((await sam()).due.find((d) => d.step === 'sa_verified').waiting);
  assert.equal((await post(`/api/admin/sa-certificates/${person.membershipId}/decide`, admin, { decision: 'verified' })).status, 200);
  const done = (await sam()).done.find((d) => d.step === 'sa_verified');
  assert.ok(done && done.hasFile && done.svCheckedAt);
  assert.ok(!(await sam()).due.some((d) => d.step === 'sa_verified'));
  assert.equal((await saReq()).result, 'met', 'verified: compliant in SA');
});

test('TAS RWVP: registration number keeps its leading zero, class required, Volunteering refused for paid work', async () => {
  const p = await signIn('tas@example.com', 'Tia', 'Hobart');
  const e = (x) => ({ qualTypeId: 'wwcc_paid_tas', expiryDate: '2028-11-22', ...x });
  let r = await submit(p, e({ licenceNumber: 'RWVP-1', cardType: 'paid' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /Registration No/);
  r = await submit(p, e({ licenceNumber: '060623279' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /class/);
  r = await submit(p, e({ licenceNumber: '060623279', cardType: 'volunteer' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /Volunteering/);
  r = await submit(p, e({ licenceNumber: '060623279', cardType: 'paid' }));
  assert.equal(r.status, 201);
});

test('VIC: card no. like 234567A-01, type required, Volunteer refused for paid work, application number while applying', async () => {
  const p = await signIn('vic@example.com', 'Vi', 'Melbourne');
  const e = (x) => ({ qualTypeId: 'wwcc_paid_vic', expiryDate: '2030-06-01', ...x });
  let r = await submit(p, e({ licenceNumber: 'ABC', cardType: 'paid' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /234567A-01/);
  r = await submit(p, e({ licenceNumber: '234567A-01', cardType: 'volunteer' }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /Volunteer card/);
  r = await submit(p, e({ licenceNumber: '234567A-01', cardType: 'paid' }));
  assert.equal(r.status, 201);
  r = await submit(p, e({ licenceNumber: 'APP-998877', cardType: 'paid', note: 'Applied – Victorian application lodged and being assessed.' }));
  assert.equal(r.status, 201);
});

test('WA WWC Card: notice number, digits only', async () => {
  const p = await signIn('wa@example.com', 'Wil', 'Perth');
  let r = await submit(p, { qualTypeId: 'wwcc_paid_wa', licenceNumber: 'WA-1', expiryDate: '2028-12-11' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /notice number/);
  r = await submit(p, { qualTypeId: 'wwcc_paid_wa', licenceNumber: '123 456', expiryDate: '2028-12-11' });
  assert.equal(r.status, 201);
});

test('NT Ochre Card: notice number, digits only', async () => {
  const p = await signIn('nt@example.com', 'Nell', 'Darwin');
  let r = await submit(p, { qualTypeId: 'wwcc_paid_nt', licenceNumber: 'NT-ABC', expiryDate: '2028-10-18' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /notice number/);
  r = await submit(p, { qualTypeId: 'wwcc_paid_nt', licenceNumber: '133429', expiryDate: '2028-10-18' });
  assert.equal(r.status, 201);
});

test('WWCC exemptions: staff ask in the passport, the organisation approves, the requirement is met', async () => {
  const site = (await (await post('/api/org/gsa/units', owner, { kind: 'site', name: 'Melbourne pool (exempt test)', address: { street: '1 Pool Rd', suburb: 'Richmond', state: 'VIC', postcode: '3121' } })).json()).id;
  const role = await (await post('/api/org/gsa/roles', owner, { name: 'Parent helper (exempt test)', requirements: [{ level: 'mandatory', rule: { family: 'wwcc_volunteer' } }] })).json();
  const p = await signIn('exempt@example.com', 'Ella', 'Exempt');
  await post('/api/org/gsa/invitations', owner, { email: 'exempt@example.com', positionIds: [role.id], unitId: site });
  await post(`/api/memberships/${(await get('/api/me', p)).invitations[0].id}/accept`, p, {});
  const ask = (fields) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, v); return call('/api/me/exemptions', { cookie: p, method: 'POST', form: fd }); };
  // Adults can't claim the under-18 one; another state's exemption is refused
  assert.equal((await ask({ kind: 'vic_young' })).status, 400);
  assert.equal((await ask({ kind: 'qld_parent' })).status, 400);
  const r = await ask({ kind: 'vic_parent', details: 'Helping at my son’s Saturday squad' });
  assert.equal(r.status, 201);
  const me = await get('/api/me', p);
  assert.ok(me.exemptionRequests.some((x) => x.state === 'VIC' && x.status === 'pending'));
  const w = await get('/api/org/gsa/wwcc', owner);
  const req = w.requests.find((x) => x.name === 'Ella Exempt');
  assert.ok(req && req.state === 'VIC');
  assert.ok((await get('/api/org/gsa/inbox', owner)).items.some((x) => /Ella Exempt asked for a Working with Children exemption/.test(x.title)));
  // Decline needs a reason; approve puts it on the register and the requirement stops blocking
  assert.equal((await post(`/api/org/gsa/wwcc/exemption-requests/${req.id}/decline`, owner, {})).status, 400);
  assert.equal((await post(`/api/org/gsa/wwcc/exemption-requests/${req.id}/approve`, owner, {})).status, 200);
  const w2 = await get('/api/org/gsa/wwcc', owner);
  assert.ok(w2.exemptions.some((e) => e.name === 'Ella Exempt' && e.reason === 'parent_volunteer' && e.state === 'VIC'));
  const m = (await get('/api/org/gsa/members', owner)).find((x) => x.email === 'exempt@example.com');
  const q = m.roles.find((x) => x.positionName === 'Parent helper (exempt test)').requirements[0];
  assert.equal(q.result, 'exempt');
  assert.equal((await post(`/api/org/gsa/wwcc/exemption-requests/${req.id}/approve`, owner, {})).status, 409);
});

test('nobody can lock themselves out by changing their own organisation access', async () => {
  const units = await get('/api/org/gsa/units', owner);
  const club = units.units.find((u) => u.kind === 'club') || units.units[0];
  const r = await post('/api/org/gsa/team', owner, { email: 'owner@gsa.example', role: 'admin', unitId: club.id });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /can’t change your own access/);
  const me = env.DB._raw.prepare("SELECT u.role, u.unit_id FROM org_users u JOIN people p ON p.id = u.person_id WHERE u.org_id = 'gsa' AND p.email = 'owner@gsa.example'").get();
  assert.equal(me.role, 'owner');
  assert.equal(me.unit_id, null, 'still looks after the whole organisation');
  // Can't remove yourself either
  const ownerId = env.DB._raw.prepare("SELECT id FROM people WHERE email = 'owner@gsa.example'").get().id;
  assert.equal((await call(`/api/org/gsa/team/${ownerId}`, { cookie: owner, method: 'DELETE' })).status, 403);
  // The page knows which row is you
  assert.equal(units.me, ownerId);
  // SportsVIA can still restore someone's access (how a locked-out owner gets back in)
  assert.equal((await post('/api/admin/org-users', admin, { email: 'owner@gsa.example', orgId: 'gsa', role: 'owner' })).status, 200);
});

// ---------------------------------------------------------------- places and states
test('a role’s place decides which state’s Working with Children Check it needs', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Border Swim Club', ownerEmail: 'border.owner@example.com' })).json();
  const O = created.id;
  const bo = await signIn('border.owner@example.com', 'Bea', 'Border');
  // Addresses: organisation in NSW; Gold Coast site in QLD; a club inside it has no address of its own
  assert.equal((await post(`/api/org/${O}/address`, bo, { address: { street: '1 Main St', suburb: 'Tweed Heads', state: 'XX', postcode: '2485' } })).status, 400);
  assert.equal((await post(`/api/org/${O}/address`, bo, { address: { street: '1 Main St', suburb: 'Tweed Heads', state: 'NSW', postcode: '2485' } })).status, 200);
  const gc = (await (await post(`/api/org/${O}/units`, bo, { kind: 'site', name: 'Gold Coast pool', address: { street: '2 Beach Rd', suburb: 'Coolangatta', state: 'QLD', postcode: '4225' } })).json()).id;
  const club = (await (await post(`/api/org/${O}/units`, bo, { kind: 'club', name: 'Juniors', parentId: gc })).json()).id;
  const tw = (await (await post(`/api/org/${O}/units`, bo, { kind: 'site', name: 'Tweed pool' })).json()).id;
  const units = (await get(`/api/org/${O}/units`, bo)).units;
  const u = (id) => units.find((x) => x.id === id);
  assert.deepEqual([u(gc).state, u(gc).stateFrom], ['QLD', 'own']);
  assert.deepEqual([u(club).state, u(club).stateFrom], ['QLD', 'above']);
  assert.deepEqual([u(tw).state, u(tw).stateFrom], ['NSW', 'organisation']);
  // One role that just asks for "Working with Children Check (paid)"
  const role = await (await post(`/api/org/${O}/roles`, bo, { name: 'Coach', requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }] })).json();
  const qldOnly = await (await post(`/api/org/${O}/roles`, bo, { name: 'QLD-card coach', requirements: [{ level: 'mandatory', rule: 'wwcc_paid' }] })).json();
  const coach = await signIn('two.states@example.com', 'Tess', 'Twostate');
  await post(`/api/org/${O}/invitations`, bo, { email: 'two.states@example.com', positionIds: [role.id], unitId: club });
  await post(`/api/memberships/${(await get('/api/me', coach)).invitations[0].id}/accept`, coach, {});
  const m0 = (await get(`/api/org/${O}/members`, bo)).find((x) => x.email === 'two.states@example.com');
  await post(`/api/org/${O}/members/${m0.membershipId}/roles`, bo, { positionId: role.id, unitId: tw });
  await post(`/api/org/${O}/members/${m0.membershipId}/roles`, bo, { positionId: qldOnly.id, unitId: tw });
  // A QLD Blue Card, verified, approved and linked
  const rec = (await (await submit(coach, { qualTypeId: 'wwcc_paid', licenceNumber: '1111111/1', issueDate: '2025-01-01', expiryDate: '2030-01-01' })).json()).id;
  await post(`/api/admin/records/${rec}/review`, admin, { decision: 'verified', validityChecked: true });
  await post(`/api/org/${O}/records/${rec}/approval`, bo, { decision: 'approved', blueCardLinked: true });
  const roles = async () => (await get(`/api/org/${O}/members`, bo)).find((x) => x.email === 'two.states@example.com').roles.filter((r) => !r.ended);
  let rs = await roles();
  const at = (name, place) => rs.find((r) => r.positionName === name && (r.place || '').includes(place));
  assert.equal(at('Coach', 'Juniors').status, 'cleared', 'QLD role: Blue Card counts');
  const nsw = at('Coach', 'Tweed').requirements[0];
  assert.equal(nsw.result, 'missing', 'NSW role: asks for the NSW check, not the Blue Card');
  assert.equal(nsw.label, 'Working with Children Check (Paid) – NSW');
  assert.equal(at('QLD-card coach', 'Tweed').requirements[0].result, 'wrong_state', 'a QLD-only card asked for by name, at an NSW place');
  assert.deepEqual(at('QLD-card coach', 'Tweed').requirements[0].validIn, ['QLD']);
  // Every state and territory has a paid and a volunteer version
  const cat = await get(`/api/org/${O}/catalogue`, bo);
  for (const st of ['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'])
    for (const fam of ['wwcc_paid', 'wwcc_volunteer']) assert.ok(cat.some((q) => q.family === fam && (q.states || []).includes(st)), `${fam} ${st}`);
  assert.equal(at('Coach', 'Juniors').status, 'cleared', 'QLD role unaffected');
  // Without any addresses, a family accepts any state's version (as before)
  assert.ok((await get(`/api/org/${O}/catalogue`, bo)).some((q) => q.family === 'wwcc_paid' && q.familyLabel));
});

// ---------------------------------------------------------------- adding and updating a qualification
test('date obtained is required (a WWCC needs its expiry instead), a WWCC needs its card number, and a V card can’t count for paid work', async () => {
  const p = await signIn('rules@example.com', 'Rhea', 'Rules');
  const noDate = await submit(p, { qualTypeId: 'cpr', expiryDate: '2027-06-01' });
  assert.equal(noDate.status, 400);
  assert.match((await noDate.json()).error, /date you obtained/);
  const noNumber = await submit(p, { qualTypeId: 'wwcc_paid', issueDate: '2025-01-10' });
  assert.equal(noNumber.status, 400);
  assert.match((await noNumber.json()).error, /card number/);
  assert.equal((await submit(p, { qualTypeId: 'wwcc_paid', issueDate: '2025-01-10', licenceNumber: '7654321/1' })).status, 201);
  // A Blue Card: the expiry alone is enough
  assert.equal((await submit(p, { qualTypeId: 'wwcc_volunteer', expiryDate: '2029-08-20', licenceNumber: '1678458/3' })).status, 201);
  const neither = await submit(p, { qualTypeId: 'wwcc_volunteer', licenceNumber: '1111111/1' });
  assert.match((await neither.json()).error, /expiry date/);
  // Paid or Volunteer must be chosen, and a V card isn't accepted for paid work
  assert.match((await (await submit(p, { qualTypeId: 'wwcc_paid', expiryDate: '2029-08-20', licenceNumber: '2222222/1', cardType: null })).json()).error, /Paid \(P\), Volunteer \(V\) or an Exemption card \(E\)/);
  const v = await submit(p, { qualTypeId: 'wwcc_paid', expiryDate: '2029-08-20', licenceNumber: '2222222/1', cardType: 'volunteer' });
  assert.equal(v.status, 400);
  assert.match((await v.json()).error, /can’t be accepted for paid work/);
  // A paid card is fine for volunteer work
  const pv = await submit(p, { qualTypeId: 'wwcc_volunteer', expiryDate: '2029-09-01', licenceNumber: '3333333/1', cardType: 'paid' });
  assert.equal(pv.status, 201);
  const pvRow = env.DB._raw.prepare('SELECT card_type, provider FROM qualification_records WHERE id = ?').get((await pv.json()).id);
  assert.equal(pvRow.card_type, 'paid');
  assert.equal(pvRow.provider, 'Queensland Government', 'a Blue Card is always issued by the Queensland Government');
  // A Queensland exemption card (E, registered teachers and police officers) counts for paid and volunteer work
  const ex = await submit(p, { qualTypeId: 'wwcc_paid', expiryDate: '2029-10-01', licenceNumber: '4444444/1', cardType: 'exemption' });
  assert.equal(ex.status, 201);
  assert.equal(env.DB._raw.prepare('SELECT card_type FROM qualification_records WHERE id = ?').get((await ex.json()).id).card_type, 'exemption');
  // Other states don't have one
  assert.equal(env.DB._raw.prepare("SELECT 1 AS x FROM qualification_records WHERE card_type = 'exemption' AND qual_type_id != 'wwcc_paid' AND qual_type_id != 'wwcc_volunteer'").get(), undefined);
});

test('a new certificate updates the old one, which is kept as history', async () => {
  const p = await signIn('renew@example.com', 'Ren', 'Ewer');
  const oldId = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-01-05' })).json()).id;
  await post(`/api/admin/records/${oldId}/review`, admin, { decision: 'verified' });
  // Only your own certificate of the same qualification can be replaced
  assert.equal((await submit(p, { qualTypeId: 'first_aid', issueDate: '2026-11-20', replaces: oldId })).status, 400);
  const other = await signIn('other-renew@example.com', 'Otto', 'Other');
  assert.equal((await submit(other, { qualTypeId: 'cpr', issueDate: '2026-11-20', replaces: oldId })).status, 400);
  const newId = (await (await submit(p, { qualTypeId: 'cpr', issueDate: '2026-11-20', replaces: oldId })).json()).id;
  assert.equal(env.DB._raw.prepare('SELECT replaces_id FROM qualification_records WHERE id = ?').get(newId).replaces_id, oldId);
  let me = await get('/api/me', p);
  let old = me.records.find((r) => r.id === oldId);
  assert.equal(old.updatePending, newId, 'old one still counts while the update is checked');
  assert.equal(old.replacedBy, null);
  await post(`/api/admin/records/${newId}/review`, admin, { decision: 'verified' });
  me = await get('/api/me', p);
  old = me.records.find((r) => r.id === oldId);
  assert.equal(old.replacedBy.id, newId);
  assert.equal(me.records.find((r) => r.id === newId).replacesId, oldId);
  assert.equal(me.records.find((r) => r.id === newId).replacedBy, null);
});

test('without a usable ID_SECRET, admins keep access with a warning instead of being locked out', async () => {
  const saved = env.ID_SECRET;
  env.ADMIN_EMAILS = env.ADMIN_EMAILS + ',newadmin@example.com';
  const a = await signIn('newadmin@example.com', 'Ned', 'Admin');
  env.DB._raw.prepare("UPDATE people SET is_platform_admin = 1 WHERE email = 'newadmin@example.com'").run();
  try {
    env.ID_SECRET = 'short';
    const me = await get('/api/me', a);
    assert.equal(me.person.twoStepProblem, 'ID_SECRET');
    assert.equal(me.person.isAdmin, true);
    env.ID_SECRET = saved;
    const me2 = await get('/api/me', a);
    assert.equal(me2.person.adminStep, 'setup');
    assert.equal(me2.person.isAdmin, false);
  } finally { env.ID_SECRET = saved; }
});

// ---------------------------------------------------------------- organisation portal: report and member details
test('monthly compliance report: owners switch it on, it goes out on the 1st once', async () => {
  assert.equal((await post('/api/org/gsa/monthly-report', approver, { on: true })).status, 403);
  assert.equal((await post('/api/org/gsa/monthly-report', owner, { on: true })).status, 200);
  assert.equal((await get('/api/org/gsa/notifications', owner)).monthlyReport, true);
  const run = async (today) => (await (await post('/api/admin/reminders/run', admin, { today })).json()).emails.filter((e) => /compliance report/.test(e.subject));
  assert.equal((await run('2027-05-14')).length, 0, 'not mid-month');
  const first = await run('2027-06-01');
  assert.ok(first.length >= 1);
  assert.match(first[0].subject, /June 2027 compliance report/);
  assert.equal((await run('2027-06-01')).length, 0, 'only once');
  const inbox = await get('/api/org/gsa/inbox', owner);
  assert.ok(inbox.items.some((n) => /compliance report/.test(n.title) && /#\/reports\?audit=1/.test(n.link)));
  await post('/api/org/gsa/monthly-report', owner, { on: false });
});

test('producing the compliance report is recorded, and members show when they joined', async () => {
  const res = await post('/api/org/gsa/audit-report', approver, {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /Compliance report/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  assert.ok(env.DB._raw.prepare("SELECT 1 FROM audit_log WHERE action = 'audit_report'").get());
  const members = await get('/api/org/gsa/members', owner);
  const active = members.find((m) => m.status === 'active');
  assert.ok(active.since, 'join date');
});

test('an invitation sent before someone has an account appears in their notifications when they first sign in', async () => {
  assert.equal((await post('/api/org/gsa/invitations', owner, { email: 'newbie@example.com', name: 'Nora Newbie', positionIds: [] })).status, 201);
  const nora = await signIn('newbie@example.com', 'Nora', 'Newbie');
  const bell = await get('/api/notifications', nora);
  assert.ok(bell.items.some((n) => /wants to link with you/.test(n.title) && n.link === '/#/orgs' && n.tone === 'info'));
  assert.equal((await get('/api/me', nora)).invitations.length, 1);
});

// ---------------------------------------------------------------- Control Centre
test('Control Centre: urgent submissions, Today, people lookup and organisation oversight', async () => {
  // Someone who needs CPR for a role they hold now
  const pos = env.DB._raw.prepare(`SELECT pr.position_id AS id FROM position_requirements pr JOIN positions ps ON ps.id = pr.position_id
    WHERE ps.org_id = 'gsa' AND pr.level = 'mandatory' AND pr.rule = '"cpr"' LIMIT 1`).get();
  assert.ok(pos, 'a GSA role that needs CPR');
  await post('/api/org/gsa/invitations', owner, { email: 'urgent@example.com', positionIds: [pos.id] });
  const u = await signIn('urgent@example.com', 'Ursula', 'Urgent');
  const inv = (await get('/api/me', u)).invitations[0];
  assert.equal((await post(`/api/memberships/${inv.id}/accept`, u, {})).status, 200);
  const id = (await (await submit(u, { qualTypeId: 'cpr', issueDate: '2026-11-01' })).json()).id;
  const row = (await get('/api/admin/queue', admin)).find((r) => r.id === id);
  assert.ok(row.urgentFor.length && /at Genesis/.test(row.urgentFor[0]), 'needed to work');

  const today = await get('/api/admin/today', admin);
  assert.ok(today.queue >= 1 && today.oldest);
  assert.ok('medianHours' in today.week && Array.isArray(today.activity));
  assert.equal((await call('/api/admin/today', { cookie: u })).status, 403);

  const found = await get('/api/admin/people?q=ursula', admin);
  assert.equal(found.length, 1);
  assert.equal(found[0].waiting, 1);
  assert.match(found[0].orgs, /Genesis/);
  const byId = await get(`/api/admin/people?q=${encodeURIComponent(found[0].publicId)}`, admin);
  assert.equal(byId[0].id, found[0].id);
  const detail = await get(`/api/admin/people/${found[0].id}`, admin);
  assert.equal(detail.person.email, 'urgent@example.com');
  assert.ok(detail.records.some((r) => r.id === id && r.documents.length === 1));
  assert.ok(detail.memberships.some((x) => x.orgId === 'gsa' && x.status === 'active'));
  assert.ok(detail.organisations.length === 1);

  const org = await get('/api/admin/organisations/gsa', admin);
  assert.equal(org.org.name, 'Genesis Sport & Aquatics (GSA)');
  assert.ok(org.team.some((t) => t.role === 'owner'));
  assert.ok(org.people.some((x) => x.name === 'Ursula Urgent'));
  assert.ok(org.compliance.withRoles >= 1);
});

test('SportsVIA support view: staff can open any organisation’s portal read-only, and it’s logged', async () => {
  env.DB._raw.prepare("DELETE FROM org_users WHERE org_id = 'gsa' AND person_id = (SELECT id FROM people WHERE email = 'admin@example.com')").run();
  const info = await get('/api/org/gsa/support-info', admin);
  assert.equal(info.support, true);
  assert.equal(info.role, 'support');
  assert.ok(env.DB._raw.prepare("SELECT 1 FROM audit_log WHERE action = 'support_view_opened' AND entity_id = 'gsa'").get());
  assert.ok((await get('/api/org/gsa/members', admin)).length > 0, 'can see members');
  const w = await post('/api/org/gsa/invitations', admin, { email: 'nope@example.com', positionIds: [] });
  assert.equal(w.status, 403);
  assert.match((await w.json()).error, /read-only/);
  assert.equal((await post('/api/org/gsa/audit-report', admin, {})).status, 200, 'reports still work');
  // Not for ordinary people
  assert.equal((await call('/api/org/gsa/support-info', { cookie: await signIn('plain@example.com', 'Pat', 'Plain') })).status, 403);
});

test('profile photo: add, show on the Digital ID check, replace and remove', async () => {
  const p = await signIn('photo@example.com', 'Phoebe', 'Photo');
  const fd = new FormData(); fd.append('file', jpg());
  const up = await call('/api/me/photo', { cookie: p, method: 'POST', form: fd });
  assert.equal(up.status, 200);
  const me1 = await get('/api/me', p);
  assert.match(me1.person.photoUrl, /^\/api\/me\/photo\?v=1$/);
  assert.equal((await call('/api/me/photo', { cookie: p })).status, 200);
  const bad = new FormData(); bad.append('file', new File(['x'], 'x.png', { type: 'image/png' }));
  assert.equal((await call('/api/me/photo', { cookie: p, method: 'POST', form: bad })).status, 400);
  const { code } = await get('/api/id/code', p);
  assert.match(await (await call('/v/' + code)).text(), /data:image\/jpeg;base64,/);
  assert.equal((await call('/api/me/photo', { cookie: p, method: 'DELETE' })).status, 200);
  assert.equal((await get('/api/me', p)).person.photoUrl, null);
  assert.equal((await call('/api/me/photo', { cookie: p })).status, 404);
});

test('invite link: shows who invited them, and lets that email sign in during the pilot', async () => {
  const res = await (await post('/api/org/gsa/invitations', owner, { email: 'linky@example.com', name: 'Lin Kee', positionIds: [] })).json();
  assert.match(res.inviteUrl, /\/#\/join\?t=[A-Za-z0-9_-]{20,}$/);
  assert.equal(res.accountExists, false);
  const t = res.inviteUrl.split('t=')[1];
  const preview = await (await call('/api/invite/' + t)).json();
  assert.equal(preview.status, 'invited');
  assert.equal(preview.email, 'linky@example.com');
  assert.match(preview.orgName, /Genesis/);
  assert.equal((await call('/api/invite/not-a-real-token-at-all-xx')).status, 404);
  // The organisation can get the link again later
  const link = await get(`/api/org/gsa/members/${res.id}/invite-link`, owner);
  assert.equal(link.url, res.inviteUrl);
  assert.equal((await call(`/api/org/gsa/members/${res.id}/invite-link`, { cookie: approver })).status, 403);
  // Pilot mode: only with the link, and only for the invited address
  const saved = env.AUTH_MODE; env.AUTH_MODE = 'pilot';
  try {
    const ask = (b) => call('/api/auth/request', { method: 'POST', json: b });
    assert.equal((await ask({ email: 'linky@example.com' })).status, 403, 'not on the pilot list');
    assert.equal((await ask({ email: 'someone.else@example.com', invite: t })).status, 403, 'link is for one address');
    assert.ok((await (await ask({ email: 'linky@example.com', invite: t })).json()).devLink);
  } finally { env.AUTH_MODE = saved; }
  // The email explains SportsVIA and links to the invite page
  const mail = env.DB._raw.prepare("SELECT subject FROM email_log WHERE to_email = 'linky@example.com' AND kind = 'invite'").get();
  assert.match(mail.subject, /has invited you to SportsVIA/);
});

// ---------------------------------------------------------------- start and end dates for roles
test('a role starting later doesn’t count against compliance until its start date', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Future Start Club', ownerEmail: 'future.owner@example.com' })).json();
  const O = created.id;
  const fo = await signIn('future.owner@example.com', 'Fay', 'Future');
  const role = await (await post(`/api/org/${O}/roles`, fo, { name: 'Coach', requirements: [{ level: 'mandatory', rule: 'cpr' }] })).json();
  const now = new Date(Date.now() + 10 * 3600e3);
  const day = (n) => new Date(now.getTime() + n * 86400e3).toISOString().slice(0, 10);
  // Dates are checked
  assert.equal((await post(`/api/org/${O}/invitations`, fo, { email: 'future.starter@example.com', positionIds: [role.id], startDate: day(10), endDate: day(5) })).status, 400);
  assert.equal((await post(`/api/org/${O}/invitations`, fo, { email: 'future.starter@example.com', positionIds: [role.id], startDate: day(400) })).status, 400);
  // Invited to start in 10 days, on a fixed term
  assert.equal((await post(`/api/org/${O}/invitations`, fo, { email: 'future.starter@example.com', name: 'Ned Newbie', positionIds: [role.id], startDate: day(10), endDate: day(100) })).status, 201);
  const ned = await signIn('future.starter@example.com', 'Ned', 'Newbie');
  await post(`/api/memberships/${(await get('/api/me', ned)).invitations[0].id}/accept`, ned, {});
  const me = await get('/api/me', ned);
  assert.equal(me.overall, 'starting');
  const r = me.organisations[0].roles[0];
  assert.deepEqual([r.status, r.upcoming, r.ready, r.startDate, r.endDate], ['starting', true, false, day(10), day(100)]);
  assert.equal(r.blocking[0].qualTypeId, 'cpr', 'still shows what they need before starting');
  // The organisation stays compliant: no one with a started role is non-compliant
  const member = (await get(`/api/org/${O}/members`, fo)).find((x) => x.email === 'future.starter@example.com');
  assert.equal(member.overall, 'starting');
  const org = await get(`/api/admin/organisations/${O}`, admin);
  assert.equal(org.compliance.withRoles, 0);
  // Moving the start date: earlier is fine; once started, it can't be moved later
  const appt = member.roles[0].appointmentId;
  assert.equal((await post(`/api/org/${O}/appointments/${appt}/dates`, fo, { startDate: day(0) })).status, 200);
  const now0 = (await get(`/api/org/${O}/members`, fo)).find((x) => x.email === 'future.starter@example.com');
  assert.equal(now0.overall, 'not_cleared', 'counts once the role has started');
  assert.equal((await post(`/api/org/${O}/appointments/${appt}/dates`, fo, { startDate: day(7) })).status, 400);
  assert.equal((await post(`/api/org/${O}/appointments/${appt}/dates`, fo, { endDate: day(-1) })).status, 400);
  assert.equal((await post(`/api/org/${O}/appointments/${appt}/dates`, fo, { endDate: day(30) })).status, 200);
  // Adding a role with a future start date to someone already linked
  const role2 = await (await post(`/api/org/${O}/roles`, fo, { name: 'Camp leader', requirements: [{ level: 'mandatory', rule: 'first_aid' }] })).json();
  assert.equal((await post(`/api/org/${O}/members/${member.membershipId}/roles`, fo, { positionId: role2.id, startDate: day(14) })).status, 201);
  const both = (await get(`/api/org/${O}/members`, fo)).find((x) => x.email === 'future.starter@example.com');
  assert.equal(both.roles.find((x) => x.positionName === 'Camp leader').status, 'starting');
});

test('people starting later are reminded as soon as they’re linked, then before their start date', async () => {
  const { runStartReminders } = await import('../src/reminders.js');
  const created = await (await post('/api/admin/organisations', admin, { name: 'Ready Set Club', ownerEmail: 'ready.owner@example.com' })).json();
  const O = created.id;
  const ro = await signIn('ready.owner@example.com', 'Rae', 'Ready');
  const role = await (await post(`/api/org/${O}/roles`, ro, { name: 'Coach', requirements: [{ level: 'mandatory', rule: 'cpr' }] })).json();
  const now = new Date(Date.now() + 10 * 3600e3);
  const day = (n) => new Date(now.getTime() + n * 86400e3).toISOString().slice(0, 10);
  await post(`/api/org/${O}/invitations`, ro, { email: 'gina.getready@example.com', positionIds: [role.id], startDate: day(10) });
  const gina = await signIn('gina.getready@example.com', 'Gina', 'Getready');
  await post(`/api/memberships/${(await get('/api/me', gina)).invitations.find((i) => i.orgId === O).id}/accept`, gina, {});
  const starts = () => env.DB._raw.prepare("SELECT subject, for_day FROM email_log WHERE to_email = 'gina.getready@example.com' AND kind = 'start' ORDER BY created_at").all();
  // Straight away when linked
  assert.equal(starts().length, 1);
  assert.match(starts()[0].subject, /Get ready to start at Ready Set Club/);
  // Nothing more until 7 days before (the daily job runs every day)
  await runStartReminders(env, { today: day(0) });
  await runStartReminders(env, { today: day(2) });
  assert.equal(starts().length, 1);
  const r = await runStartReminders(env, { today: day(3) });
  assert.equal(r.sent, 1);
  assert.match(starts()[1].subject, /7 days until you start at Ready Set Club: 1 thing still needed/);
  await runStartReminders(env, { today: day(3) });
  assert.equal(starts().length, 2, 'once per step');
  // The organisation sees it in the reminder history
  const hist = await get(`/api/org/${O}/reminders`, ro);
  assert.ok((hist.history || hist).some((h) => h.kind === 'start'));
  // Once they're ready, no more
  const rec = (await (await submit(gina, { qualTypeId: 'cpr', issueDate: day(-30) })).json()).id;
  await post(`/api/admin/records/${rec}/review`, admin, { decision: 'verified' });
  await post(`/api/org/${O}/records/${rec}/approval`, ro, { decision: 'approved' });
  await runStartReminders(env, { today: day(7) });
  await runStartReminders(env, { today: day(10) });
  assert.equal(starts().length, 2);
});

test('the same certificate can’t be added twice', async () => {
  const dee = await signIn('dee.double@example.com', 'Dee', 'Double');
  const a = await submit(dee, { qualTypeId: 'cpr', issueDate: '2026-11-01' });
  assert.equal(a.status, 201);
  const b = await submit(dee, { qualTypeId: 'cpr', issueDate: '2026-11-01' });
  assert.equal(b.status, 409);
  assert.match((await b.json()).error, /already added/);
  // A different certificate of the same qualification is fine
  assert.equal((await submit(dee, { qualTypeId: 'cpr', issueDate: '2026-12-01' })).status, 201);
});

test('finishing setup hides the getting started checklist for the whole organisation', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Done Deal Club', ownerEmail: 'done.owner@example.com' })).json();
  const dd = await signIn('done.owner@example.com', 'Dana', 'Done');
  const mine = async () => (await get('/api/my-organisations', dd)).find((o) => o.id === created.id);
  assert.equal((await mine()).setupDone, false);
  assert.equal((await post(`/api/org/${created.id}/getting-started`, dd, { done: true })).status, 200);
  assert.equal((await mine()).setupDone, true);
  assert.equal((await post(`/api/org/${created.id}/getting-started`, dd, { done: false })).status, 200);
  assert.equal((await mine()).setupDone, false);
  // People who aren't its admins can't change it
  const other = await signIn('not.admin@example.com', 'Nat', 'Other');
  assert.notEqual((await post(`/api/org/${created.id}/getting-started`, other, { done: true })).status, 200);
});

test('state WWCC steps, the exemptions register and the ACT staff list', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Two States Club', ownerEmail: 'twostates.owner@example.com' })).json();
  const O = created.id;
  const ow = await signIn('twostates.owner@example.com', 'Tess', 'Twostates');
  assert.equal((await post(`/api/org/${O}/address`, ow, { address: { street: '1 Main St', suburb: 'Geelong', postcode: '3220', state: 'VIC' } })).status, 200);
  const role = await (await post(`/api/org/${O}/roles`, ow, { name: 'Coach', requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }] })).json();
  await post(`/api/org/${O}/invitations`, ow, { email: 'vic.coach@example.com', name: 'Vic Coach', positionIds: [role.id] });
  const vc = await signIn('vic.coach@example.com', 'Vic', 'Coach');
  await post(`/api/memberships/${(await get('/api/me', vc)).invitations.find((i) => i.orgId === O).id}/accept`, vc, {});
  const member = async () => (await get(`/api/org/${O}/members`, ow)).find((x) => x.email === 'vic.coach@example.com');
  assert.equal((await member()).overall, 'not_cleared');
  // Victoria: record in WWC Connect within 7 days of a worker starting
  let w = await get(`/api/org/${O}/wwcc`, ow);
  const row = w.people.find((x) => x.email === 'vic.coach@example.com');
  // Victoria: check status before they start, then record in WWC Connect within 7 days of a worker starting
  assert.deepEqual(row.due.map((d) => d.step).sort(), ['vic_checked', 'vic_connect']);
  assert.match(row.due.find((d) => d.step === 'vic_connect').why, /7 days/);
  assert.equal(w.dueCount, 2);
  assert.equal((await post(`/api/org/${O}/wwcc/steps`, ow, { membershipId: row.membershipId, step: 'vic_checked' })).status, 200);
  assert.equal((await post(`/api/org/${O}/wwcc/steps`, ow, { membershipId: row.membershipId, step: 'vic_connect' })).status, 200);
  w = await get(`/api/org/${O}/wwcc`, ow);
  assert.equal(w.dueCount, 0);
  assert.ok(w.people[0].done.some((d) => d.word === 'Recorded in WWC Connect'));
  // An exemption makes the check requirement "Exempt" (not held), and is kept as history when removed
  assert.equal((await post(`/api/org/${O}/wwcc/exemptions`, ow, { membershipId: row.membershipId, reason: 'other' })).status, 400, 'other needs a note');
  const ex = await (await post(`/api/org/${O}/wwcc/exemptions`, ow, { membershipId: row.membershipId, reason: 'parent_volunteer', state: 'VIC' })).json();
  const m1 = await member();
  assert.equal(m1.overall, 'cleared');
  assert.equal(m1.roles[0].requirements[0].result, 'exempt');
  assert.equal((await get(`/api/org/${O}/wwcc`, ow)).exemptions[0].reasonWord, 'Parent volunteering in their own child’s activity');
  assert.equal((await post(`/api/org/${O}/wwcc/exemptions/${ex.id}/remove`, ow, {})).status, 200);
  assert.equal((await member()).overall, 'not_cleared');
  // ACT staff list downloads as a spreadsheet file
  const csv = await call(`/api/org/${O}/wwcc/act.csv`, { cookie: ow });
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /WWVP registration number/);
});

test('WWCC: someone leaving Queensland while linked asks you to delink them, and doing it ends the link', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Delink Club', ownerEmail: 'delink.owner@example.com' })).json();
  const O = created.id;
  const ow = await signIn('delink.owner@example.com', 'Del', 'Owner');
  assert.equal((await post(`/api/org/${O}/address`, ow, { address: { street: '1 Main St', suburb: 'Toowong', postcode: '4066', state: 'QLD' } })).status, 200);
  const role = await (await post(`/api/org/${O}/roles`, ow, { name: 'Coach', requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }] })).json();
  await post(`/api/org/${O}/invitations`, ow, { email: 'delink.coach@example.com', name: 'Dee Coach', positionIds: [role.id] });
  const dc = await signIn('delink.coach@example.com', 'Dee', 'Coach');
  const inv = (await get('/api/me', dc)).invitations.find((i) => i.orgId === O);
  await post(`/api/memberships/${inv.id}/accept`, dc, {});
  const pid = (await get('/api/me', dc)).person.id;
  env.DB._raw.prepare("INSERT INTO bluecard_links (org_id, person_id, linked_on, linked_by) VALUES (?, ?, '2026-01-01', ?)").run(O, pid, pid);
  assert.equal((await post(`/api/memberships/${inv.id}/leave`, dc, {})).status, 200);
  let w = await get(`/api/org/${O}/wwcc`, ow);
  const row = w.people.find((x) => x.email === 'delink.coach@example.com');
  assert.ok(row.due.some((d) => d.step === 'qld_delinked'));
  assert.equal((await post(`/api/org/${O}/wwcc/steps`, ow, { membershipId: row.membershipId, step: 'qld_delinked' })).status, 200);
  assert.ok(env.DB._raw.prepare('SELECT unlinked_on FROM bluecard_links WHERE org_id = ? AND person_id = ?').get(O, pid).unlinked_on);
  w = await get(`/api/org/${O}/wwcc`, ow);
  assert.ok(!w.people.find((x) => x.email === 'delink.coach@example.com').due.some((d) => d.step === 'qld_delinked'));
});

test('roles keep the paid/volunteer and working-with-children answers', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Question Club', ownerEmail: 'question.owner@example.com' })).json();
  const O = created.id;
  const ow = await signIn('question.owner@example.com', 'Quin', 'Owner');
  const r = await (await post(`/api/org/${O}/roles`, ow, { name: 'Junior Coach', paid: 'volunteer', withChildren: true, requirements: [{ level: 'mandatory', rule: { family: 'wwcc_volunteer' } }] })).json();
  let role = (await get(`/api/org/${O}/roles`, ow)).find((x) => x.id === r.id);
  assert.equal(role.paid, 'volunteer');
  assert.equal(role.withChildren, true);
  assert.equal((await call(`/api/org/${O}/roles/${r.id}`, { cookie: ow, method: 'PUT', json: { name: 'Junior Coach', paid: 'paid', withChildren: false, requirements: [] } })).status, 200);
  role = (await get(`/api/org/${O}/roles`, ow)).find((x) => x.id === r.id);
  assert.equal(role.paid, 'paid');
  assert.equal(role.withChildren, false);
  const plain = await (await post(`/api/org/${O}/roles`, ow, { name: 'Office', paid: 'nonsense', requirements: [] })).json();
  assert.equal((await get(`/api/org/${O}/roles`, ow)).find((x) => x.id === plain.id).withChildren, null, 'not answered');
});

test('WWCC: yearly re-checks come back, and each state has a register to download', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Recheck Club', ownerEmail: 'recheck.owner@example.com' })).json();
  const O = created.id;
  const ow = await signIn('recheck.owner@example.com', 'Rhea', 'Recheck');
  assert.equal((await post(`/api/org/${O}/address`, ow, { address: { street: '1 Main St', suburb: 'Geelong', postcode: '3220', state: 'VIC' } })).status, 200);
  const role = await (await post(`/api/org/${O}/roles`, ow, { name: 'Coach', requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }] })).json();
  await post(`/api/org/${O}/invitations`, ow, { email: 'recheck.coach@example.com', name: 'Ria Coach', positionIds: [role.id] });
  const rc = await signIn('recheck.coach@example.com', 'Ria', 'Coach');
  await post(`/api/memberships/${(await get('/api/me', rc)).invitations.find((i) => i.orgId === O).id}/accept`, rc, {});
  let w = await get(`/api/org/${O}/wwcc`, ow);
  const mid = w.people[0].membershipId;
  const longAgo = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  assert.equal((await post(`/api/org/${O}/wwcc/steps`, ow, { membershipId: mid, step: 'vic_checked', doneOn: longAgo })).status, 200);
  w = await get(`/api/org/${O}/wwcc`, ow);
  const again = w.people[0].due.find((d) => d.step === 'vic_checked');
  assert.ok(again && again.recheck && again.overdue, 'a status check done over a year ago is due again');
  // A fresh check clears it
  assert.equal((await post(`/api/org/${O}/wwcc/steps`, ow, { membershipId: mid, step: 'vic_checked' })).status, 200);
  assert.ok(!(await get(`/api/org/${O}/wwcc`, ow)).people[0].due.some((d) => d.step === 'vic_checked'));
  // Register: Victoria leads with the bulk status-check columns
  const reg = await call(`/api/org/${O}/wwcc/register.csv?state=VIC`, { cookie: ow });
  assert.equal(reg.status, 200);
  const text = await reg.text();
  assert.match(text, /first 8 characters/);
  assert.match(text, /Ria Coach/);
  assert.match(text, /Status checked/);
  assert.equal((await call(`/api/org/${O}/wwcc/register.csv?state=XX`, { cookie: ow })).status, 400);
  const nsw = await (await call(`/api/org/${O}/wwcc/register.csv?state=NSW`, { cookie: ow })).text();
  assert.doesNotMatch(nsw, /Ria Coach/, 'only people who need that state’s check');
  // A notice for any state: a Victorian cancellation makes her VIC check not count
  const vr = await submit(rc, { qualTypeId: 'wwcc_paid_vic', licenceNumber: '01234567A-01', cardType: 'paid', expiryDate: '2030-05-01' });
  assert.equal(vr.status, 201);
  const vreq = async () => (await get(`/api/org/${O}/members`, ow)).find((x) => x.membershipId === mid).roles.flatMap((r) => r.requirements).find((q) => q.placeState === 'VIC');
  assert.equal((await post(`/api/org/${O}/bluecard/${mid}/notice`, ow, { kind: 'cancelled', noticeDate: '2026-12-01', state: 'VIC' })).status, 201);
  const q = await vreq();
  assert.equal(q.wwccNotice?.state, 'VIC');
  assert.notEqual(q.result, 'met');
  const bc = await get(`/api/org/${O}/bluecard`, ow);
  assert.ok(bc.openNotices.some((n) => n.state === 'VIC' && n.kind === 'cancelled'));
  // A second open VIC notice isn't allowed, but correcting it closes it
  assert.equal((await post(`/api/org/${O}/bluecard/${mid}/notice`, ow, { kind: 'suspended', noticeDate: '2026-12-02', state: 'VIC' })).status, 409);
  const nid = bc.openNotices.find((n) => n.state === 'VIC').id;
  assert.equal((await post(`/api/org/${O}/bluecard/notices/${nid}/clear`, ow, { reason: 'error' })).status, 200);
  assert.equal((await vreq()).wwccNotice, undefined);
});

test('members: not active list (left, declined, no role) and Control Centre reports', async () => {
  const created = await (await post('/api/admin/organisations', admin, { name: 'Quiet Club', ownerEmail: 'quiet.owner@example.com' })).json();
  const O = created.id;
  const ow = await signIn('quiet.owner@example.com', 'Quinn', 'Owner');
  const role = await (await post(`/api/org/${O}/roles`, ow, { name: 'Helper', requirements: [] })).json();
  for (const e of ['quiet.leaver@example.com', 'quiet.decliner@example.com']) await post(`/api/org/${O}/invitations`, ow, { email: e, positionIds: [role.id] });
  const lv = await signIn('quiet.leaver@example.com', 'Lee', 'Leaver');
  const inv = (await get('/api/me', lv)).invitations.find((i) => i.orgId === O);
  await post(`/api/memberships/${inv.id}/accept`, lv, {});
  assert.equal((await post(`/api/memberships/${inv.id}/leave`, lv, {})).status, 200);
  const dc = await signIn('quiet.decliner@example.com', 'Dee', 'Decliner');
  await post(`/api/memberships/${(await get('/api/me', dc)).invitations.find((i) => i.orgId === O).id}/decline`, dc, {});
  const x = await get(`/api/org/${O}/members/inactive`, ow);
  assert.equal(x.left.length, 1);
  assert.equal(x.left[0].how, 'left');
  assert.deepEqual(x.left[0].roles, ['Helper']);
  assert.equal(x.declined[0].email, 'quiet.decliner@example.com');
  // Control Centre reports: staff only
  assert.equal((await call('/api/admin/reports', { cookie: ow })).status, 403);
  const r = await get('/api/admin/reports?days=30', admin);
  assert.ok(r.orgs.total >= 1);
  assert.equal(r.months.length, 12);
  assert.ok(r.organisations.some((o) => o.name === 'Quiet Club'));
  const csv = await call('/api/admin/reports/organisations.csv?days=30', { cookie: admin });
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /Quiet Club/);
});

test('organisation structure chart: a PDF of the parts, their admins and roles', async () => {
  const r = await call('/api/org/gsa/units/chart.pdf', { cookie: owner });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const bytes = new Uint8Array(await r.arrayBuffer()), raw = new TextDecoder('latin1').decode(bytes);
  assert.match(raw, /^%PDF/);
  // Page content is compressed: inflate it to check what's drawn
  const { inflateSync } = await import('node:zlib');
  const start = raw.indexOf('stream\n', raw.indexOf('/FlateDecode')) + 7, end = raw.indexOf('endstream', start);
  const page = inflateSync(Buffer.from(bytes.slice(start, end))).toString('latin1');
  assert.match(page, /Kallangur/);
  assert.match(page, /ORGANISATION/);
});

test('SportsVIA sets which details a qualification asks for, and the passport and checks follow', async () => {
  const fields = await import('../public/qualfields.js');
  assert.deepEqual(fields.defaultFields({ wwccState: 'QLD' }), { number: 'required', cardType: 'required', issueDate: 'hidden', expiryDate: 'required', provider: 'hidden' });
  // Can't leave it unable to work out the expiry
  const bad = await call('/api/admin/qual-types/cpr', { cookie: admin, method: 'PUT', json: { name: 'Provide CPR', category: 'First aid', expiryType: 'keep', evidence: 'Certificate', fields: { issueDate: 'hidden', expiryDate: 'hidden' } } });
  assert.equal(bad.status, 400);
  // CPR: certificate number required, provider not asked
  const cpr = (await (await call('/api/admin/qual-types', { cookie: admin })).json()).find((t) => t.id === 'cpr');
  const r = await call('/api/admin/qual-types/cpr', { cookie: admin, method: 'PUT', json: { name: cpr.name, category: cpr.category, unitCode: cpr.unitCode, expiryType: 'keep', evidence: cpr.evidence, evidenceDocuments: cpr.evidenceDocuments, fields: { number: 'required', provider: 'hidden' } } });
  assert.equal(r.status, 200);
  const after = (await (await call('/api/admin/qual-types', { cookie: admin })).json()).find((t) => t.id === 'cpr');
  assert.equal(after.fields.number, 'required'); assert.equal(after.customFields, true);
  // An edit that doesn't send fields keeps them
  await call('/api/admin/qual-types/cpr', { cookie: admin, method: 'PUT', json: { name: cpr.name, category: cpr.category, unitCode: cpr.unitCode, expiryType: 'keep', evidence: cpr.evidence, evidenceDocuments: cpr.evidenceDocuments } });
  assert.equal((await (await call('/api/admin/qual-types', { cookie: admin })).json()).find((t) => t.id === 'cpr').fields.number, 'required');
  const p = await signIn('fields@example.com', 'Fi', 'Elds');
  const passportTypes = await (await call('/api/qualification-types', { cookie: p })).json();
  assert.equal(passportTypes.find((t) => t.id === 'cpr').fields.provider, 'hidden', 'the passport is told');
  const noNumber = await submit(p, { qualTypeId: 'cpr', issueDate: '2026-11-01' });
  assert.match((await noNumber.json()).error, /certificate number/);
  assert.equal((await submit(p, { qualTypeId: 'cpr', issueDate: '2026-11-01', licenceNumber: 'C-1', provider: 'Ignored' })).status, 201);
  assert.equal(env.DB._raw.prepare("SELECT provider FROM qualification_records WHERE person_id = (SELECT id FROM people WHERE email = 'fields@example.com')").get().provider, null, 'a detail that isn’t asked isn’t kept');
  // Back to the defaults
  await call('/api/admin/qual-types/cpr', { cookie: admin, method: 'PUT', json: { name: cpr.name, category: cpr.category, unitCode: cpr.unitCode, expiryType: 'keep', evidence: cpr.evidence, evidenceDocuments: cpr.evidenceDocuments, fields: fields.defaultFields({ expiryType: cpr.expiry.type }) } });
  assert.equal((await (await call('/api/admin/qual-types', { cookie: admin })).json()).find((t) => t.id === 'cpr').customFields, false);
});

test('Control Centre: queue settings, quick approvals are marked, sign-in emails are kept, duplicates merge, daily summary', async () => {
  const raw = env.DB._raw;
  // Queue settings: Ready to approve on by default; saved reasons editable and resettable
  let st = await get('/api/admin/queue/settings', admin);
  assert.equal(st.quickApprove, true); assert.ok(st.replies.length >= 8); assert.equal(st.dailySummary, true);
  st = await (await post('/api/admin/queue/settings', admin, { quickApprove: false, replies: ['Too blurry.', ' ', 'Wrong card.'] })).json();
  assert.equal(st.quickApprove, false); assert.deepEqual(st.replies, ['Too blurry.', 'Wrong card.']);
  st = await (await post('/api/admin/queue/settings', admin, { quickApprove: true, replies: [] })).json();
  assert.equal(st.customReplies, false);
  // An approval from the Ready to approve group is marked in the activity log
  const a = await signIn('dupe.one@example.com', 'Dana', 'Double');
  const rec = (await (await submit(a, { qualTypeId: 'cpr', issueDate: '2026-10-01' })).json()).id;
  assert.equal((await post(`/api/admin/records/${rec}/review`, admin, { decision: 'verified', quick: true })).status, 200);
  assert.match(raw.prepare("SELECT detail FROM audit_log WHERE entity_id = ? AND action = 'verified'").get(rec).detail, /readyToApprove/);
  // Sign-in emails are in the email history
  const one = raw.prepare("SELECT id FROM people WHERE email = 'dupe.one@example.com'").get().id;
  assert.ok(raw.prepare("SELECT 1 FROM email_log WHERE to_email = 'dupe.one@example.com' AND kind = 'signin'").get());
  const page = await get(`/api/admin/people/${one}`, admin);
  assert.ok(page.emails.some((e) => e.kind === 'signin'));
  // Two accounts for the same person (same name and date of birth)
  const b = await signIn('dupe.two@example.com', 'Dana', 'Double');
  const two = raw.prepare("SELECT id FROM people WHERE email = 'dupe.two@example.com'").get().id;
  const rec2 = (await (await submit(b, { qualTypeId: 'first_aid', issueDate: '2026-09-01' })).json()).id;
  const clean = await get('/api/admin/people/cleanup', admin);
  assert.ok(clean.duplicates.some((g) => g.some((x) => x.id === one) && g.some((x) => x.id === two)));
  assert.equal((await post('/api/admin/people/merge', admin, { keep: one, remove: two })).status, 200);
  assert.equal(raw.prepare('SELECT person_id FROM qualification_records WHERE id = ?').get(rec2).person_id, one, 'qualifications move to the kept account');
  assert.ok(raw.prepare('SELECT closed_at FROM people WHERE id = ?').get(two).closed_at);
  // Signing in with the merged email opens the kept account
  const r = await (await post('/api/auth/request', null, { email: 'dupe.two@example.com' })).json();
  const u = new URL(r.devLink);
  const cookie = (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
  assert.equal((await get('/api/me', cookie)).person.email, 'dupe.one@example.com');
  assert.ok(!(await get('/api/admin/people/cleanup', admin)).duplicates.some((g) => g.some((x) => x.id === two)));
  // Daily summary to the SportsVIA team: once a day, and Send one now
  const { runStaffSummary } = await import('../src/worker.js');
  const s1 = await runStaffSummary(env);
  assert.ok(s1 && /to check/.test(s1.subject));
  assert.equal(await runStaffSummary(env), null, 'only once a day');
  assert.equal((await post('/api/admin/queue/summary', admin, {})).status, 200);
  await post('/api/admin/queue/settings', admin, { dailySummary: false });
  raw.prepare("DELETE FROM sv_settings WHERE key = 'staff_summary_day'").run();
  assert.equal(await runStaffSummary(env), null, 'switched off');
  await post('/api/admin/queue/settings', admin, { dailySummary: true });
});
