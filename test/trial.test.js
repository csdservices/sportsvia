// Self-serve sign-up: free trial, member cap, choosing a plan, leaving and closing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { runAccountJobs } from '../src/accounts.js';
import { priceFor, planById, accountState, featuresOf } from '../src/plans.js';

const env = {
  DB: d1(':memory:'),
  DOCS: r2(mkdtempSync(join(tmpdir(), 'sv-docs-'))),
  ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json } = {}) => worker.fetch(new Request(BASE + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
  body: json ? JSON.stringify(json) : undefined, redirect: 'manual',
}), env, {});
const get = async (path, cookie) => (await call(path, { cookie })).json();
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json });
const sql = (q, ...a) => env.DB._raw.prepare(q).run(...a);
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);

async function signIn(email, next) {
  const r = await (await post('/api/auth/request', null, { email, next })).json();
  const u = new URL(r.devLink);
  const v = await call(u.pathname + u.search);
  return { cookie: v.headers.get('set-cookie').split(';')[0], location: v.headers.get('location') };
}

let owner, orgId;

test('plans and prices are public; the price has a monthly minimum', async () => {
  const info = await get('/api/start/plans');
  assert.equal(info.trialDays, 14);
  assert.equal(info.trialMemberCap, 20);
  assert.deepEqual(info.plans.map((p) => p.id), ['basic', 'plus', 'pro', 'enterprise']);
  const basic = planById('basic');
  assert.equal(priceFor(basic, 5).perMonth, basic.minimumMonthly);
  assert.equal(priceFor(basic, 5).minimumApplies, true);
  assert.equal(priceFor(basic, 40).perMonth, 40 * basic.monthly);
  assert.equal(priceFor(basic, 40, 'annual').perYear, Math.round(40 * basic.annual * 12 * 100) / 100);
});

test('signing in from the sign-up pages comes back to them, and only to them', async () => {
  const s = await signIn('owner@club.test', '/start/#/create');
  assert.equal(s.location, '/start/#/create');
  owner = s.cookie;
  assert.equal((await signIn('x@club.test', 'https://evil.test/start/')).location, '/#/');
  assert.equal((await signIn('y@club.test', '//evil.test/start/')).location, '/#/');
  assert.equal((await signIn('z@club.test', '/org/')).location, '/#/');
});

test('starting a trial makes an organisation with you as owner, for 14 days', async () => {
  assert.equal((await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Riverside Swim Club' })).status, 400, 'must agree');
  const r = await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Riverside Swim Club', agree: true });
  assert.equal(r.status, 201);
  const body = await r.json();
  orgId = body.id;
  assert.equal(body.account.kind, 'trial');
  assert.equal(body.account.daysLeft, 14);
  const mine = await get('/api/my-organisations', owner);
  assert.equal(mine[0].role, 'owner');
  assert.equal(mine[0].account.kind, 'trial');
  // One trial at a time, and no duplicate names
  assert.equal((await post('/api/start/organisations', owner, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Another Club', agree: true })).status, 409);
  const other = (await signIn('other@club.test')).cookie;
  assert.equal((await post('/api/start/organisations', other, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'riverside swim club', agree: true })).status, 409);
});

test('a trial asks about the organisation, and admins can change it later', async () => {
  const c = (await signIn('details@club.test')).cookie;
  const base = { name: 'Detail Club', agree: true, industry: 'Community sports club', state: 'NSW', teamSize: 'Under 20', contactEmail: 'Office@Detail.test', contactPhone: '+61 2 9876 5432', heardFrom: 'Social media' };
  for (const [k, v] of [['industry', 'Knitting'], ['state', 'XX'], ['teamSize', ''], ['contactPhone', '12345'], ['contactEmail', 'nope']]) {
    assert.equal((await post('/api/start/organisations', c, { ...base, [k]: v })).status, 400, k);
  }
  const id = (await (await post('/api/start/organisations', c, base)).json()).id;
  const o = row('SELECT * FROM organisations WHERE id = ?', id);
  assert.equal(o.industry, 'Community sports club');
  assert.equal(o.contact_email, 'office@detail.test');
  assert.equal(o.contact_phone, '(02) 9876 5432');
  assert.equal(o.address_state, 'NSW');
  assert.equal(o.heard_from, 'Social media');
  const tree = await get(`/api/org/${id}/units`, c);
  assert.equal(tree.orgDetails.teamSize, 'Under 20');
  assert.ok(tree.detailLists.industries.includes('Other'));
  assert.equal((await post(`/api/org/${id}/details`, c, { industry: 'Other', teamSize: '20–100', contactEmail: 'a@b.test', contactPhone: '0412345678' })).status, 200);
  assert.equal(row('SELECT contact_phone FROM organisations WHERE id = ?', id).contact_phone, '0412 345 678');
  assert.equal((await post(`/api/org/${id}/details`, c, { contactPhone: 'x' })).status, 400);
  // Step one checks the name before anything is created
  assert.equal((await post('/api/start/name-check', c, { name: 'Detail Club' })).status, 409);
  assert.equal((await post('/api/start/name-check', c, { name: 'x' })).status, 400);
  assert.equal((await post('/api/start/name-check', c, { name: 'Brand New Club' })).status, 200);
  const lead = row("SELECT * FROM enquiries WHERE email = 'details@club.test' AND stage = 'new'");
  assert.equal(lead.organisation, 'Brand New Club', 'an unfinished sign-up shows as a lead');
  assert.equal((await post('/api/start/name-check', c, { name: 'Brand New Club 2' })).status, 200);
  assert.equal(row("SELECT count(*) AS n FROM enquiries WHERE email = 'details@club.test'").n, 1, 'one lead per person');
  // The sign-up lists come with the plans
  assert.ok((await get('/api/start/plans')).industries.length > 5);
});

test('organisations set up by SportsVIA are not affected', async () => {
  assert.equal(accountState(row("SELECT * FROM organisations WHERE id = 'gsa'")).kind, 'unmanaged');
  assert.equal((await get('/api/start/organisations/gsa', owner)).error, 'Not found');
});

test('the trial covers up to 20 people, linked or invited', async () => {
  const rows = Array.from({ length: 22 }, (_, i) => ({ email: `p${i}@club.test`, positionIds: [] }));
  const r = await (await post(`/api/org/${orgId}/invitations/bulk`, owner, { rows })).json();
  assert.equal(r.invited, 20);
  assert.equal(r.errors, 2);
  assert.match(r.results.find((x) => x.status === 'error').reason, /up to 20 people/);
  const one = await post(`/api/org/${orgId}/invitations`, owner, { email: 'late@club.test', positionIds: [] });
  assert.equal(one.status, 403);
  const status = await get(`/api/start/organisations/${orgId}`, owner);
  assert.equal(status.headcount, 20);
  assert.equal(status.members, 0, 'invitations are not billable');
});

test('features follow the plan: trials get Plus, SportsVIA-set-up organisations get everything', async () => {
  assert.deepEqual(featuresOf({ account_status: 'trial' }), { equipment: true, documents: true, forms: true, contractors: false });
  assert.deepEqual(featuresOf({ account_status: 'active', plan: 'basic' }), { equipment: false, documents: false, forms: false, contractors: false });
  assert.deepEqual(featuresOf({ account_status: 'active', plan: 'plus' }), { equipment: true, documents: true, forms: true, contractors: false });
  assert.deepEqual(featuresOf({ account_status: 'active', plan: 'pro' }), { equipment: true, documents: true, forms: true, contractors: true });
  assert.deepEqual(featuresOf({ account_status: null, plan: null }), { equipment: true, documents: true, forms: true, contractors: true });
  // In a trial: equipment and documents open; in-house training is in every plan
  assert.equal((await call(`/api/org/${orgId}/equipment`, { cookie: owner })).status, 200);
  assert.equal((await call(`/api/org/${orgId}/documents`, { cookie: owner })).status, 200);
  assert.equal((await call(`/api/org/${orgId}/training`, { cookie: owner })).status, 200);
  const mine = (await get('/api/my-organisations', owner)).find((o) => o.id === orgId);
  assert.deepEqual(mine.features, { equipment: true, documents: true, forms: true, contractors: false });
});

test('choosing Basic ends the trial and lifts the cap; coming-soon plans can’t be chosen', async () => {
  assert.equal((await post(`/api/start/organisations/${orgId}/plan`, owner, { plan: 'pro' })).status, 400);
  assert.equal((await post(`/api/start/organisations/${orgId}/plan`, owner, { plan: 'enterprise' })).status, 400);
  const r = await (await post(`/api/start/organisations/${orgId}/plan`, owner, { plan: 'basic', cycle: 'annual' })).json();
  assert.equal(r.account.kind, 'active');
  assert.equal(r.account.plan, 'basic');
  assert.equal(r.account.cycle, 'annual');
  const eq = await call(`/api/org/${orgId}/equipment`, { cookie: owner });
  assert.equal(eq.status, 403, 'Basic has no equipment');
  assert.equal((await eq.json()).needsPlan, 'plus');
  assert.equal((await call(`/api/org/${orgId}/documents`, { cookie: owner })).status, 403, 'or documents');
  assert.equal((await post(`/api/org/${orgId}/invitations`, owner, { email: 'late@club.test', positionIds: [] })).status, 201);
  assert.equal((await post(`/api/start/organisations/${orgId}/leave`, owner, {})).status, 409, 'active plans are cancelled with SportsVIA');
});

test('when a trial ends without a plan, the portal is read-only and the owner is told once', async () => {
  const c = (await signIn('second@club.test')).cookie;
  const id = (await (await post('/api/start/organisations', c, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Hilltop Netball', agree: true })).json()).id;
  // 7 days left: one reminder
  sql("UPDATE organisations SET trial_ends_at = ? WHERE id = ?", new Date(Date.now() + 6.5 * 86400e3).toISOString(), id);
  await runAccountJobs(env);
  await runAccountJobs(env);
  assert.equal(row("SELECT count(*) AS n FROM email_log WHERE kind = 'trial' AND org_id = ?", id).n, 1);
  // Ended
  sql("UPDATE organisations SET trial_ends_at = ? WHERE id = ?", new Date(Date.now() - 3600e3).toISOString(), id);
  await runAccountJobs(env);
  await runAccountJobs(env);
  assert.equal(row("SELECT count(*) AS n FROM email_log WHERE kind = 'trial' AND org_id = ?", id).n, 2);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'trial' AND title LIKE '%has ended%'"));
  const mine = await get('/api/my-organisations', c);
  assert.equal(mine[0].account.kind, 'read_only');
  assert.equal(mine[0].account.reason, 'trial_ended');
  const w = await post(`/api/org/${id}/invitations`, c, { email: 'a@b.test', positionIds: [] });
  assert.equal(w.status, 403);
  assert.match((await w.json()).error, /read-only/);
  assert.equal((await call(`/api/org/${id}/members`, { cookie: c })).status, 200, 'can still look');
  // Choosing a plan brings it back
  assert.equal((await (await post(`/api/start/organisations/${id}/plan`, c, { plan: 'basic' })).json()).account.kind, 'active');
});

test('download and leave: read-only for 30 days with a full download, then it closes', async () => {
  const c = (await signIn('third@club.test')).cookie;
  const id = (await (await post('/api/start/organisations', c, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Bayside Athletics', agree: true })).json()).id;
  await post(`/api/org/${id}/invitations`, c, { email: 'third@club.test', positionIds: [] });
  const mem = row("SELECT id FROM memberships WHERE org_id = ?", id);
  await post('/api/data-notice', c, {});
  assert.equal((await post(`/api/memberships/${mem.id}/accept`, c, {})).status, 200);
  const left = await (await post(`/api/start/organisations/${id}/leave`, c, {})).json();
  assert.equal(left.account.kind, 'read_only');
  assert.equal(left.account.reason, 'leaving');
  assert.equal((await call(`/api/org/${id}/export`, { cookie: c })).status, 409, 'type CONFIRM first');
  const zip = await call(`/api/org/${id}/export?confirm=CONFIRM`, { cookie: c });
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  const bytes = Buffer.from(await zip.arrayBuffer());
  for (const name of ['README.txt', 'Compliance report.pdf', 'Members.csv', 'Qualifications.csv']) assert.ok(bytes.includes(Buffer.from(name)), name);
  // 30 days later the daily job closes it
  sql("UPDATE organisations SET read_only_until = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), id);
  const out = await runAccountJobs(env);
  assert.equal(out.closed, 1);
  assert.equal(row('SELECT account_status FROM organisations WHERE id = ?', id).account_status, 'closed');
  assert.equal(row("SELECT count(*) AS n FROM memberships WHERE org_id = ? AND status IN ('active','invited')", id).n, 0);
  assert.deepEqual(await get('/api/my-organisations', c), []);
  assert.ok(row("SELECT 1 AS x FROM notifications WHERE kind = 'org_closed' AND title LIKE 'Bayside%'"), 'linked people are told');
  assert.equal((await call(`/api/org/${id}/members`, { cookie: c })).status, 403);
});

test('a trial started from a passport holder’s shared link remembers who shared it', async () => {
  const sharer = (await signIn('sharer@club.test')).cookie;
  await post('/api/profile', sharer, { givenName: 'Sha', familyName: 'Rer', dateOfBirth: '1990-01-01' });
  const pub = row("SELECT public_id FROM people WHERE email = 'sharer@club.test'").public_id;
  const boss = (await signIn('boss@newclub.test')).cookie;
  const r = await (await post('/api/start/organisations', boss, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Newtown Aquatics', agree: true, ref: pub })).json();
  assert.equal(row('SELECT referred_by FROM organisations WHERE id = ?', r.id).referred_by, row("SELECT id FROM people WHERE email = 'sharer@club.test'").id);
  const other = (await signIn('x2@other.test')).cookie;
  const r2 = await (await post('/api/start/organisations', other, { industry: 'Swim school or aquatic centre', state: 'QLD', teamSize: '20–100', contactPhone: '0412 345 678',  name: 'Other Club', agree: true, ref: 'nonsense!!' })).json();
  assert.equal(row('SELECT referred_by FROM organisations WHERE id = ?', r2.id).referred_by, null);
});
