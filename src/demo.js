// Demo organisation: a made-up swim school with people in every situation, for showing
// SportsVIA to others and trying features. Reset wipes and rebuilds it. Demo people
// (people.is_demo = 1) can't sign in, and never get emails.
import { newId } from './util.js';

export const DEMO_ORG = 'demo';
const DAY = 86400e3;
const add = (iso, days) => new Date(Date.parse(iso + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
const years = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };

// People and their situation. Dates are worked out from today, so the demo always looks current.
// q: [type, status, { issueYearsAgo, daysLeft, ... }]
const PEOPLE = [
  { g: 'Ava', f: 'Nguyen', role: 'lts', site: 'north', story: 'Compliant', quals: ['bc', 'cpr', 'swim', 'induct'] },
  { g: 'Ben', f: 'Carter', role: 'lts', site: 'north', story: 'CPR expires in 20 days', quals: ['bc', ['cpr', { daysLeft: 20 }], 'swim', 'induct'] },
  { g: 'Chloe', f: 'Smith', role: 'guard', site: 'south', story: 'Compliant', quals: ['bc', 'cpr', 'fa', 'lifeguard'] },
  { g: 'Daniel', f: 'Rossi', role: 'guard', site: 'south', story: 'CPR expired', quals: ['bc', ['cpr', { daysLeft: -10 }], 'fa', 'lifeguard'] },
  { g: 'Ella', f: 'Brown', role: 'admin', site: null, story: 'Compliant, has First Aid (desirable)', quals: ['bc', 'fa'] },
  { g: 'Finn', f: 'O’Connor', role: 'lts', site: 'north', story: 'Blue Card not linked yet', quals: [['bc', { unlinked: true }], 'cpr', 'swim', 'induct'] },
  { g: 'Grace', f: 'Lee', role: 'lts', site: 'south', story: 'Waiting on SportsVIA', quals: ['bc', 'cpr', ['swim', { sportsvia: 'submitted' }], 'induct'] },
  { g: 'Harry', f: 'Wilson', role: 'guard', site: 'north', story: 'Waiting for your approval', quals: ['bc', 'cpr', 'fa', ['lifeguard', { org: null }]] },
  { g: 'Isla', f: 'Martin', role: 'lts', site: 'north', story: 'Blue Card suspended', quals: [['bc', { notice: 'suspended' }], 'cpr', 'swim', 'induct'] },
  { g: 'Jack', f: 'Taylor', role: 'vol', site: 'south', story: 'Volunteer, compliant', quals: ['bcv'] },
  { g: 'Kiara', f: 'Patel', role: 'lts', site: 'south', story: 'Swim Teacher Licence missing', quals: ['bc', 'cpr', 'induct'] },
  { g: 'Liam', f: 'Johnson', role: 'guard', site: 'south', story: 'First Aid expires in 45 days', quals: ['bc', 'cpr', ['fa', { daysLeft: 45 }], 'lifeguard'] },
  { g: 'Mia', f: 'Thompson', role: 'admin', site: null, story: 'Compliant', quals: ['bc'] },
  { g: 'Olivia', f: 'Davis', role: 'vol', site: 'north', story: 'Volunteer, provisional Blue Card', quals: [['bcv', { sportsvia: 'provisional', noCard: true }]] },
  { g: 'Noah', f: 'Williams', role: 'lts', site: 'north', story: 'Invited, not accepted yet', invited: true, quals: [] },
];
const QUAL = {
  bc: { type: 'wwcc_paid', years: 3, ago: 2, number: true },
  bcv: { type: 'wwcc_volunteer', years: 3, ago: 1, number: true },
  cpr: { type: 'cpr', years: 1, ago: 0.5, provider: 'Royal Life Saving Society Queensland' },
  fa: { type: 'first_aid', years: 3, ago: 1, provider: 'St John Ambulance Queensland' },
  swim: { type: 'swim_teacher', years: 3, ago: 1, provider: 'AUSTSWIM' },
  lifeguard: { type: 'pool_lifeguard', annual: true, ago: 2, provider: 'Royal Life Saving Society Queensland' },
  induct: { training: true },
};
const ROLES = [
  { key: 'lts', name: 'Learn to Swim Instructor', dept: 'Swim school', req: [['mandatory', { family: 'wwcc_paid' }], ['mandatory', 'cpr'], ['mandatory', 'swim_teacher'], ['mandatory', 'TRAINING'], ['desired', 'first_aid']] },
  { key: 'guard', name: 'Lifeguard', dept: 'Aquatics', req: [['mandatory', { family: 'wwcc_paid' }], ['mandatory', 'cpr'], ['mandatory', 'first_aid'], ['mandatory', 'pool_lifeguard']] },
  { key: 'admin', name: 'Swim School Administration', dept: 'Administration', req: [['mandatory', { family: 'wwcc_paid' }], ['desired', 'first_aid']] },
  { key: 'vol', name: 'Volunteer Helper', dept: 'Volunteers', req: [['mandatory', { family: 'wwcc_volunteer' }]] },
];

// SportsVIA IDs for the demo people, checked against existing ones in one query
async function freshIds(db, count) {
  for (;;) {
    const ids = Array.from({ length: count }, () => { const r = crypto.getRandomValues(new Uint32Array(2)); return `SV-${String(r[0] % 10000).padStart(4, '0')}-${String(r[1] % 10000).padStart(4, '0')}`; });
    if (new Set(ids).size !== count) continue;
    const taken = await db.prepare(`SELECT public_id FROM people WHERE public_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
    if (!taken.results.length) return ids;
  }
}

export async function resetDemo(db, { ownerId, today }) {
  const D = DEMO_ORG;
  const demoPeople = "(SELECT id FROM people WHERE is_demo = 1)";
  const demoRecords = `(SELECT id FROM qualification_records WHERE person_id IN ${demoPeople} OR qual_type_id IN (SELECT id FROM qualification_types WHERE org_id = '${D}'))`;
  // 1. Wipe (children first, as the database enforces links between tables)
  await db.batch([
    `DELETE FROM record_approvals WHERE org_id = '${D}' OR record_id IN ${demoRecords}`,
    `DELETE FROM documents WHERE record_id IN ${demoRecords}`,
    `DELETE FROM reminder_marks WHERE record_id IN ${demoRecords}`,
    `DELETE FROM qualification_records WHERE id IN ${demoRecords}`,
    `DELETE FROM bluecard_links WHERE org_id = '${D}'`,
    `DELETE FROM bluecard_notices WHERE org_id = '${D}'`,
    `DELETE FROM appointments WHERE org_id = '${D}'`,
    `DELETE FROM memberships WHERE org_id = '${D}'`,
    `DELETE FROM position_requirements WHERE position_id IN (SELECT id FROM positions WHERE org_id = '${D}')`,
    `DELETE FROM positions WHERE org_id = '${D}'`,
    `DELETE FROM qualification_types WHERE org_id = '${D}'`,
    `DELETE FROM org_users WHERE org_id = '${D}'`,
    `UPDATE org_units SET parent_id = NULL WHERE org_id = '${D}'`,
    `DELETE FROM org_units WHERE org_id = '${D}'`,
    `DELETE FROM notifications WHERE org_id = '${D}' OR person_id IN ${demoPeople}`,
    `DELETE FROM email_log WHERE org_id = '${D}' OR person_id IN ${demoPeople}`,
    `DELETE FROM qualification_requests WHERE org_id = '${D}'`,
    `DELETE FROM ai_reads WHERE person_id IN ${demoPeople}`,
    `DELETE FROM sessions WHERE person_id IN ${demoPeople}`,
    `DELETE FROM people WHERE is_demo = 1`,
  ].map((sql) => db.prepare(sql)));

  // 2. Rebuild
  const st = [];
  const q = (sql, ...args) => st.push(db.prepare(sql).bind(...args));
  q(`INSERT INTO organisations (id, name, accent_color, is_demo, notify_frequency, address_street, address_suburb, address_state, address_postcode)
     VALUES (?, 'Sunny Days Swim School (demo)', '#14a39a', 1, 'off', '1 Example Street', 'Brisbane City', 'QLD', '4000')
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, accent_color = excluded.accent_color, is_demo = 1, notify_frequency = 'off',
       address_street = excluded.address_street, address_suburb = excluded.address_suburb, address_state = excluded.address_state, address_postcode = excluded.address_postcode`, D);
  q("INSERT INTO org_users (org_id, person_id, role) VALUES (?, ?, 'owner')", D, ownerId);
  const sites = { north: newId(), south: newId() };
  q("INSERT INTO org_units (id, org_id, kind, name, created_by, address_suburb, address_state, address_postcode, effective_state) VALUES (?, ?, 'site', 'Northside pool', ?, 'Chermside', 'QLD', '4032', 'QLD')", sites.north, D, ownerId);
  q("INSERT INTO org_units (id, org_id, kind, name, created_by, address_suburb, address_state, address_postcode, effective_state) VALUES (?, ?, 'site', 'Southside pool', ?, 'Sunnybank', 'QLD', '4109', 'QLD')", sites.south, D, ownerId);
  const trainingId = 'demo_induction';
  q(`INSERT INTO qualification_types (id, org_id, name, category, expiry_rule, evidence, kind, created_by) VALUES (?, ?, 'Sunny Days Induction', 'Staff training', ?, 'Recorded by Sunny Days Swim School', 'training', ?)`,
    trainingId, D, JSON.stringify({ type: 'years_from_issue', years: 1 }), ownerId);
  const roleIds = {};
  for (const r of ROLES) {
    roleIds[r.key] = `demo_${r.key}`;
    q('INSERT INTO positions (id, org_id, department, name, active, created_by) VALUES (?, ?, ?, ?, 1, ?)', roleIds[r.key], D, r.dept, r.name, ownerId);
    r.req.forEach(([level, t], i) => q('INSERT INTO position_requirements (position_id, level, rule, sort_order) VALUES (?, ?, ?, ?)', roleIds[r.key], level, JSON.stringify(t === 'TRAINING' ? trainingId : t), i));
  }
  const people = [];
  const ids = await freshIds(db, PEOPLE.length);
  let n = 0;
  for (const p of PEOPLE) {
    n++;
    const email = `${p.g.toLowerCase()}.${p.f.toLowerCase().replace(/[^a-z]/g, '')}@demo.sportsvia.invalid`;
    const membershipId = newId();
    if (p.invited) {
      q("INSERT INTO memberships (id, org_id, email, status, proposed_positions, invited_by, invited_name) VALUES (?, ?, ?, 'invited', ?, ?, ?)",
        membershipId, D, email, JSON.stringify([{ positionId: roleIds[p.role], unitId: p.site ? sites[p.site] : null }]), ownerId, `${p.g} ${p.f}`);
      continue;
    }
    const id = newId();
    people.push(id);
    q("INSERT INTO people (id, public_id, email, given_name, family_name, is_demo, data_notice_version, data_notice_at, email_reminders) VALUES (?, ?, ?, ?, ?, 1, '1', datetime('now'), 0)",
      id, ids[n - 1], email, p.g, p.f);
    q("INSERT INTO memberships (id, org_id, person_id, email, status, invited_by, responded_at) VALUES (?, ?, ?, ?, 'active', ?, datetime('now', '-60 days'))", membershipId, D, id, email, ownerId);
    q('INSERT INTO appointments (id, person_id, org_id, position_id, unit_id, start_date, membership_id, assigned_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      newId(), id, D, roleIds[p.role], p.site ? sites[p.site] : null, add(today, -60), membershipId, ownerId);
    for (const item of p.quals) {
      const [key, opt = {}] = Array.isArray(item) ? item : [item];
      const Q = QUAL[key];
      const rid = newId();
      if (Q.training) {
        q(`INSERT INTO qualification_records (id, person_id, qual_type_id, issue_date, status, review_note, reviewed_by, reviewed_at, source, recorded_by_org)
           VALUES (?, ?, ?, ?, 'verified', 'Induction day', ?, datetime('now'), 'organisation', ?)`, rid, id, trainingId, add(today, -50), ownerId, D);
        q("INSERT INTO record_approvals (record_id, org_id, decision, decided_by) VALUES (?, ?, 'approved', ?)", rid, D, ownerId);
        continue;
      }
      // Issue date so that it expires in opt.daysLeft days (or a sensible time ago)
      let issue = opt.daysLeft !== undefined ? add(years(today, -Q.years), opt.daysLeft) : add(today, -Math.round(Q.ago * 365));
      let last = null, expiry = Q.years ? years(issue, Q.years) : null;
      if (Q.annual) { last = add(today, -(opt.daysLeft !== undefined ? 365 - opt.daysLeft : 120)); expiry = null; }
      const status = opt.sportsvia || 'verified';
      const number = Q.number ? `${1500000 + n * 7919 % 400000}/${(n % 3) + 1}` : null;
      q(`INSERT INTO qualification_records (id, person_id, qual_type_id, licence_number, provider, issue_date, expiry_date, last_update_date, status, review_note, reviewed_by, reviewed_at, validity_checked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '-30 days'))`,
        rid, id, Q.type, number, Q.provider || (Q.number ? 'Blue Card Services' : null), issue, opt.noCard ? null : expiry, last, status,
        status === 'provisional' ? 'Approval email: card not yet received' : null, status === 'submitted' ? null : ownerId, status === 'submitted' ? null : new Date().toISOString(),
        Q.number && status !== 'submitted' ? new Date().toISOString() : null);
      if (opt.org !== null) q("INSERT INTO record_approvals (record_id, org_id, decision, decided_by) VALUES (?, ?, 'approved', ?)", rid, D, ownerId);
      if (Q.number) {
        if (!opt.unlinked) q('INSERT INTO bluecard_links (org_id, person_id, linked_on, linked_by) VALUES (?, ?, ?, ?)', D, id, add(today, -58), ownerId);
        if (opt.notice) q("INSERT INTO bluecard_notices (id, org_id, person_id, kind, notice_date, note, reported_by, created_at) VALUES (?, ?, ?, ?, ?, 'Demo notice', ?, datetime('now', '-1 day'))",
          newId(), D, id, opt.notice, add(today, -2), ownerId);
      }
    }
  }
  for (let i = 0; i < st.length; i += 60) await db.batch(st.slice(i, i + 60));
  return { people: people.length, invited: PEOPLE.filter((p) => p.invited).length, stories: PEOPLE.map((p) => `${p.g} ${p.f}: ${p.story}`) };
}
