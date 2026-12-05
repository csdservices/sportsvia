import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { d1 } from '../dev/shims.js';
import { evaluatePerson } from '../src/engine.js';

// Proves the schema and generated seed load cleanly, and that data read
// back from the database drives the engine correctly.
const db = d1(':memory:', { migrations: new URL('../migrations', import.meta.url).pathname })._raw;

test('seed loads: 75 qualification types, 34 positions', () => {
  assert.equal(db.prepare('SELECT count(*) n FROM qualification_types').get().n, 75);
  assert.equal(db.prepare('SELECT count(*) n FROM positions').get().n, 34);
  assert.equal(db.prepare("SELECT count(*) n FROM qualification_types WHERE org_id = 'gsa'").get().n, 2);
});

test('every requirement points at a real qualification', () => {
  const ids = new Set(db.prepare('SELECT id FROM qualification_types').all().map((r) => r.id));
  for (const { rule } of db.prepare('SELECT rule FROM position_requirements').all()) {
    const r = JSON.parse(rule);
    const refs = typeof r === 'string' ? [r] : r.any_of || (r.qual ? [r.qual] : []);
    for (const x of refs) assert.ok(ids.has(x), x);
  }
});

test('round trip: person stored in DB evaluates as cleared', () => {
  db.exec(`INSERT INTO people (id, public_id, email, given_name, family_name) VALUES ('p1','SV-0001-0001','sam@example.com','Sam','Taylor');
    INSERT INTO memberships (id, org_id, person_id, email, status) VALUES ('m1','gsa','p1','sam@example.com','active');
    INSERT INTO appointments (id, person_id, org_id, position_id, start_date, membership_id) VALUES ('a1','p1','gsa','gsa_lts_instructor','2026-01-01','m1');
    INSERT INTO qualification_records (id, person_id, qual_type_id, issue_date, status) VALUES
      ('r1','p1','wwcc_paid','2024-01-10','verified'), ('r2','p1','cpr','2026-06-01','verified'),
      ('r3','p1','swim_teacher','2025-02-01','verified'), ('r4','p1','gcc_annual_update','2026-02-01','verified');`);
  const catalogue = Object.fromEntries(db.prepare('SELECT * FROM qualification_types').all().map((t) => [t.id, { ...t, expiry_rule: JSON.parse(t.expiry_rule) }]));
  const appointments = db.prepare('SELECT a.*, p.name, p.department FROM appointments a JOIN positions p ON p.id = a.position_id WHERE person_id = ?').all('p1')
    .map((a) => ({ ...a, position: { id: a.position_id, name: a.name, department: a.department,
      requirements: db.prepare('SELECT level, rule FROM position_requirements WHERE position_id = ? ORDER BY sort_order').all(a.position_id).map((r) => ({ level: r.level, rule: JSON.parse(r.rule) })) } }));
  const records = db.prepare('SELECT * FROM qualification_records WHERE person_id = ?').all('p1');
  const result = evaluatePerson({ catalogue, records, appointments, today: '2026-12-03' });
  assert.equal(result.overall, 'cleared');
});
