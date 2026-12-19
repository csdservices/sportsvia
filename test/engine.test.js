import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluatePerson, expiryFor, recordState, addYears } from '../src/engine.js';

// Load the real GSA catalogue so tests exercise real rules
const seed = JSON.parse(readFileSync(new URL('../data/gsa_requirements_seed.json', import.meta.url)));
const catalogue = Object.fromEntries(seed.qualifications.map((q) => [q.id, { ...q, expiry_rule: q.expiry }]));
const position = (name) => {
  const p = seed.positions.find((x) => x.name === name);
  assert.ok(p, 'position ' + name);
  return {
    id: name, name: p.name, department: p.department,
    requirements: [
      ...p.mandatory.map((rule) => ({ level: 'mandatory', rule })),
      ...p.desired.map((rule) => ({ level: 'desired', rule })),
    ],
  };
};
let n = 0;
const rec = (qual_type_id, fields = {}) => ({ id: 'r' + ++n, qual_type_id, status: 'verified', ...fields });
const appt = (name, start = '2026-01-01') => ({ id: 'a-' + name, position: position(name), start_date: start });
const TODAY = '2026-12-03';

// ---- expiry rules ----
test('CPR expires the day before 1 year after issue', () => {
  assert.equal(expiryFor({ issue_date: '2026-03-10' }, catalogue.cpr).expires, '2027-03-09');
});
test('Blue Card lasts 5 years; printed expiry wins', () => {
  assert.equal(expiryFor({ issue_date: '2023-08-04' }, catalogue.wwcc_paid).expires, '2028-08-03');
  assert.equal(expiryFor({ issue_date: '2023-08-04', expiry_date: '2028-08-01' }, catalogue.wwcc_paid).expires, '2028-08-01');
});
test('Pool Lifeguard runs 1 year from the latest annual update', () => {
  assert.equal(expiryFor({ issue_date: '2022-05-01', last_update_date: '2026-06-15' }, catalogue.pool_lifeguard).expires, '2027-06-14');
});
test('SIA Annual Update: done in Dec counts for next year, with January grace', () => {
  const dec = expiryFor({ issue_date: '2025-12-12' }, catalogue.sia_annual);
  assert.deepEqual([dec.expires, dec.graceUntil], ['2026-12-31', '2027-01-30']);
  assert.equal(recordState({ status: 'verified', issue_date: '2025-12-12' }, catalogue.sia_annual, '2027-01-15').state, 'grace');
  assert.equal(recordState({ status: 'verified', issue_date: '2025-12-12' }, catalogue.sia_annual, '2027-02-01').state, 'expired');
});
test('Tennis coach depends on membership expiry', () => {
  assert.equal(recordState({ status: 'verified', issue_date: '2020-01-01' }, catalogue.ta_dev_l1, TODAY).state, 'incomplete');
  assert.equal(recordState({ status: 'verified', membership_expiry: '2027-06-30' }, catalogue.ta_dev_l1, TODAY).state, 'current');
});
test('No-expiry course never expires', () => {
  assert.equal(recordState({ status: 'verified', issue_date: '2015-01-01' }, catalogue.sia_antidoping, TODAY).state, 'current');
});
test('29 Feb issue date rolls to 28 Feb', () => {
  assert.equal(addYears('2024-02-29', 1), '2025-02-28');
});

// ---- whole-person scenarios ----
test('LTS Instructor with everything current is CLEARED', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor')], records: [
    rec('wwcc_paid', { issue_date: '2024-01-10' }),
    rec('cpr', { issue_date: '2026-06-01' }),
    rec('swim_teacher', { issue_date: '2025-02-01' }),
    rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'cleared');
  assert.equal(r.roles[0].blocking.length, 0);
});

test('Expired Blue Card makes them NOT CLEARED and says why', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor')], records: [
    rec('wwcc_paid', { issue_date: '2021-11-28' }), // expired 2026-11-27
    rec('cpr', { issue_date: '2026-06-01' }),
    rec('swim_teacher', { issue_date: '2025-02-01' }),
    rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'not_cleared');
  assert.deepEqual(r.roles[0].blocking.map((b) => [b.qualTypeId, b.result]), [['wwcc_paid', 'expired']]);
});

test('CPR expiring within 30 days -> cleared but due soon', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor')], records: [
    rec('wwcc_paid', { issue_date: '2024-01-10' }),
    rec('cpr', { issue_date: '2025-12-20' }), // expires 2026-12-19
    rec('swim_teacher', { issue_date: '2025-02-01' }),
    rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'cleared_due_soon');
});

test('Endorsement: any one of four is enough, and it dies with the licence', () => {
  const base = [
    rec('wwcc_paid', { issue_date: '2024-01-10' }), rec('cpr', { issue_date: '2026-06-01' }),
    rec('first_aid', { issue_date: '2025-06-01' }), rec('gcc_annual_update', { issue_date: '2026-02-01' }),
    rec('end_babies', { issue_date: '2024-03-01' }),
  ];
  const ok = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor (+Endorsement)')],
    records: [...base, rec('swim_teacher', { issue_date: '2025-02-01' })] });
  assert.equal(ok.overall, 'cleared');
  const lapsed = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor (+Endorsement)')],
    records: [...base, rec('swim_teacher', { issue_date: '2022-02-01' })] });
  assert.equal(lapsed.overall, 'not_cleared');
  const blockers = lapsed.roles[0].blocking.map((b) => b.qualTypeId).sort();
  assert.deepEqual(blockers, ['end_babies', 'swim_teacher']);
});

test('"Once employed" items do not block a new starter for 30 days', () => {
  const records = [rec('wwcc_paid', { issue_date: '2024-01-10' }), rec('cpr', { issue_date: '2026-06-01' }), rec('swim_teacher', { issue_date: '2025-02-01' })];
  const newStarter = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor', '2026-11-20')], records });
  assert.equal(newStarter.overall, 'cleared_due_soon');
  const longStarted = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('LTS Instructor', '2026-01-01')], records });
  assert.equal(longStarted.overall, 'not_cleared');
});

test('Blue Card approval email gives provisional clearance', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('Kiosk Assistant')], records: [
    rec('wwcc_paid', { status: 'provisional', issue_date: '2026-11-30' }),
    rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'cleared');
  assert.equal(r.roles[0].provisional, true);
});

test('A submitted (unverified) qualification does not clear anyone yet', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('Kiosk Assistant')], records: [
    rec('wwcc_paid', { status: 'submitted', issue_date: '2026-11-30' }),
    rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'not_cleared');
  assert.equal(r.roles[0].blocking[0].result, 'pending');
});

test('Desired qualifications never block', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('GSA Marketing Coordinator')], records: [
    rec('wwcc_paid', { issue_date: '2024-01-10' }), rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'cleared');
});

test('Director free-text requirements show as manual checks, not blockers', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('Director of GSA')], records: [] });
  const manual = r.roles[0].requirements.filter((x) => x.result === 'manual_check');
  assert.equal(manual.length, 2);
  assert.ok(manual.every((m) => !m.blocks));
});

test('Two roles, one cleared and one not -> partly cleared', () => {
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt('Kiosk Assistant'), appt('LTS Instructor')], records: [
    rec('wwcc_paid', { issue_date: '2024-01-10' }), rec('gcc_annual_update', { issue_date: '2026-02-01' }),
  ] });
  assert.equal(r.overall, 'partly_cleared');
  assert.deepEqual(r.roles.map((x) => x.status), ['cleared', 'not_cleared']);
});

test('Every GSA position evaluates without errors', () => {
  for (const p of seed.positions) {
    const r = evaluatePerson({ catalogue, today: TODAY, appointments: [appt(p.name)], records: [] });
    assert.ok(['not_cleared', 'cleared', 'cleared_due_soon'].includes(r.overall), p.name);
  }
});

test('Norfolk Island: no Working with Children Check needed; other requirements still apply', () => {
  const a = { ...appt('LTS Instructor'), state: 'NF' };
  const r = evaluatePerson({ catalogue, today: TODAY, appointments: [a], records: [] });
  const reqs = r.roles[0].requirements.filter((q) => q.level === 'mandatory');
  const wwcc = reqs.filter((q) => String(q.qualTypeId || q.family || '').includes('wwcc') || /working with children|blue card/i.test(q.label || ''));
  assert.ok(wwcc.length, 'role has a WWCC requirement');
  assert.ok(wwcc.every((q) => q.result === 'exempt'));
  assert.ok(reqs.some((q) => q.result === 'missing'), 'CPR etc. still needed');
});
