// Turns data/gsa_requirements_seed.json into SQL inserts for the database.
// Usage: npm run seed:sql   (writes db/seed_gsa.sql)
import { readFileSync } from 'node:fs';

const seed = JSON.parse(readFileSync(new URL('../data/gsa_requirements_seed.json', import.meta.url)));
const ORG = 'gsa';
const ORG_SPECIFIC = new Set(['gcc_annual_update', 'gcc_volunteers']);
const PROVISIONAL = new Set(['wwcc_paid', 'wwcc_volunteer']);

const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const j = (v) => (v === null || v === undefined ? 'NULL' : q(JSON.stringify(v)));
const slug = (s) => s.toLowerCase().replace(/\+/g, 'plus').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const out = ['-- Generated from ' + seed.source, 'BEGIN TRANSACTION;'];
out.push(`INSERT INTO organisations (id, name) VALUES (${q(ORG)}, ${q(seed.organisation)});`);

for (const t of seed.qualifications) {
  out.push(`INSERT INTO qualification_types (id, org_id, name, category, unit_code, expiry_rule, evidence, evidence_documents, approved_providers, needs_membership, allows_provisional, note) VALUES (${[
    q(t.id), ORG_SPECIFIC.has(t.id) ? q(ORG) : 'NULL', q(t.name), q(t.category), q(t.unit_code), j(t.expiry), q(t.evidence),
    q(t.evidence_documents || 1), j(t.approved_providers), q(t.needs_membership), PROVISIONAL.has(t.id) ? 1 : 0, q(t.note),
  ].join(', ')});`);
}

for (const p of seed.positions) {
  const id = `${ORG}_${slug(p.name)}`;
  out.push(`INSERT INTO positions (id, org_id, department, name, notes) VALUES (${q(id)}, ${q(ORG)}, ${q(p.department)}, ${q(p.name)}, ${j(p.notes)});`);
  let i = 0;
  for (const [level, list] of [['mandatory', p.mandatory], ['desired', p.desired]]) {
    for (const rule of list) {
      out.push(`INSERT INTO position_requirements (position_id, level, rule, sort_order) VALUES (${q(id)}, ${q(level)}, ${j(rule)}, ${i++});`);
    }
  }
}
out.push('COMMIT;');
console.log(out.join('\n'));
