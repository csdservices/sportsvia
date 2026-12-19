// Demo organisation: a made-up swim school with people in every situation, for showing
// SportsVIA to others and trying features. Reset wipes and rebuilds it. Demo people
// (people.is_demo = 1) can't sign in, and never get emails.
import { newId, randomToken } from './util.js';
import { TEMPLATES, cleanFields } from './forms.js';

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
// South Australia: no card. Each person gives their Screening Reference Number (SRN); the organisation verifies it in the
// Screening SA portal, uploads the Certificate of Interrogation, then registers an interest. These people are at each stage.
// start: days from today they start (negative = already started). steps: [step, daysAgo, withCertificate]
const SA_PEOPLE = [
  { g: 'Priya', f: 'Sharma', role: 'lts', start: 6, story: 'SA: SRN added, waiting for your approval', srn: '4821-7350', card: 'paid', org: null, steps: [] },
  { g: 'Marcus', f: 'Bell', role: 'lts', start: 10, story: 'SA: SRN added, waiting on SportsVIA', srn: '5530-1184', card: 'paid', sportsvia: 'submitted', org: null, steps: [] },
  { g: 'Sam', f: 'Kowalski', role: 'guard', start: 4, story: 'SA: approved, certificate not uploaded yet', srn: '3092-6641', card: 'paid', steps: [] },
  { g: 'Zoe', f: 'Mitchell', role: 'guard', start: -20, story: 'SA: certificate uploaded and waiting for SportsVIA to check it; interest not registered (overdue)', srn: '7714-2058', card: 'paid', steps: [['sa_verified', 21, true]] },
  { g: 'Ethan', f: 'Clarke', role: 'lts', start: -90, story: 'SA: all steps done', srn: '2268-9403', card: 'paid', steps: [['sa_verified', 92, true], ['sa_interest', 90]] },
  { g: 'Ruby', f: 'Anderson', role: 'lts', start: -45, story: 'SA: tertiary student check, all steps done', srn: '6147-3329', card: 'student', steps: [['sa_verified', 47, true], ['sa_interest', 44]] },
  { g: 'Lucy', f: 'Walker', role: 'vol', start: 3, story: 'SA: volunteer starting in 3 days with no check yet', srn: null, steps: [] },
];
// A tiny one-page PDF standing in for a Certificate of Interrogation
function demoCertificatePdf(lines) {
  const esc = (t) => t.replace(/[\\()]/g, (c) => '\\' + c);
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${760 - i * 26} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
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

export async function resetDemo(db, { ownerId, today, docs = null }) {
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
    `DELETE FROM wwcc_steps WHERE membership_id IN (SELECT id FROM memberships WHERE org_id = '${D}')`,
    `DELETE FROM form_report_events WHERE report_id IN (SELECT id FROM form_reports WHERE org_id = '${D}')`,
    `DELETE FROM form_report_files WHERE report_id IN (SELECT id FROM form_reports WHERE org_id = '${D}')`,
    `DELETE FROM form_report_seen WHERE report_id IN (SELECT id FROM form_reports WHERE org_id = '${D}')`,
    `DELETE FROM form_reports WHERE org_id = '${D}'`,
    `DELETE FROM org_forms WHERE org_id = '${D}'`,
    `DELETE FROM check_alerts WHERE equipment_id IN (SELECT id FROM equipment WHERE org_id = '${D}')`,
    `DELETE FROM inspections WHERE org_id = '${D}'`,
    `DELETE FROM equipment WHERE org_id = '${D}'`,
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
  const sites = { north: newId(), south: newId(), sa: newId() };
  q("INSERT INTO org_units (id, org_id, kind, name, created_by, address_suburb, address_state, address_postcode, effective_state) VALUES (?, ?, 'site', 'Glenelg pool (SA)', ?, 'Glenelg', 'SA', '5045', 'SA')", sites.sa, D, ownerId);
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
  const ids = await freshIds(db, PEOPLE.length + SA_PEOPLE.length);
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

  // South Australia, each person at a different stage of the SRN → certificate → register an interest process
  const certKey = 'demo/sa-certificate-of-interrogation.pdf';
  if (docs) await docs.put(certKey, demoCertificatePdf(['Certificate of Interrogation (DEMO)', 'Illustration only: not a real certificate.', 'Issued by: DHS Screening Unit, South Australia (example)',
    'Organisation: Sunny Days Swim School (demo)', 'Check type: Working with Children Check', 'Outcome: cleared to work with children', 'Shows the person\'s SRN, name, date of birth and expiry.']), { httpMetadata: { contentType: 'application/pdf' } });
  const saMembers = {};
  for (const p of SA_PEOPLE) {
    n++;
    const id = newId(), membershipId = newId();
    people.push(id); saMembers[p.g] = { id, membershipId };
    const email = `${p.g.toLowerCase()}.${p.f.toLowerCase()}@demo.sportsvia.invalid`;
    q("INSERT INTO people (id, public_id, email, given_name, family_name, is_demo, data_notice_version, data_notice_at, email_reminders, date_of_birth) VALUES (?, ?, ?, ?, ?, 1, '1', datetime('now'), 0, ?)",
      id, ids[n - 1], email, p.g, p.f, `${1985 + (n % 15)}-0${(n % 9) + 1}-1${n % 10}`);
    q("INSERT INTO memberships (id, org_id, person_id, email, status, invited_by, responded_at) VALUES (?, ?, ?, ?, 'active', ?, datetime('now', '-30 days'))", membershipId, D, id, email, ownerId);
    q('INSERT INTO appointments (id, person_id, org_id, position_id, unit_id, start_date, membership_id, assigned_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      newId(), id, D, roleIds[p.role], sites.sa, add(today, p.start), membershipId, ownerId);
    if (p.srn) {
      const rid = newId(), issue = add(today, -Math.max(30, -p.start + 20)), status = p.sportsvia || 'verified';
      q(`INSERT INTO qualification_records (id, person_id, qual_type_id, licence_number, provider, issue_date, expiry_date, status, card_type, reviewed_by, reviewed_at, created_at)
         VALUES (?, ?, ?, ?, 'DHS Screening Unit', ?, ?, ?, ?, ?, ?, datetime('now', '-5 days'))`,
        rid, id, p.role === 'vol' ? 'wwcc_volunteer_sa' : 'wwcc_paid_sa', `SRN ${p.srn}`, issue, years(issue, 5), status, p.card,
        status === 'submitted' ? null : ownerId, status === 'submitted' ? null : new Date().toISOString());
      if (p.org !== null) q("INSERT INTO record_approvals (record_id, org_id, decision, decided_by) VALUES (?, ?, 'approved', ?)", rid, D, ownerId);
    }
    for (const [step, ago, withCert] of p.steps) {
      // SportsVIA checks each certificate: Zoe's is still waiting, the rest have been verified
      const sv = step !== 'sa_verified' ? null : p.g === 'Zoe' ? 'pending' : 'verified';
      q(`INSERT INTO wwcc_steps (membership_id, step, done_on, done_by, note, file_key, file_type, file_name, sv_status, sv_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, membershipId, step, add(today, -ago), ownerId,
        step === 'sa_verified' ? 'Checked in the Screening SA portal' : null, withCert && docs ? certKey : null, withCert && docs ? 'application/pdf' : null, withCert && docs ? `Certificate of Interrogation ${p.g} ${p.f}.pdf` : null,
        sv, sv === 'verified' ? `${add(today, -ago + 1)} 00:30:00` : null);
    }
  }

  // A form with reports at the SA pool: an Incident report (one closed, one being looked at)
  const formId = newId(), tpl = TEMPLATES.incident, fields = cleanFields(tpl.fields);
  q(`INSERT INTO org_forms (id, org_id, template, title, description, prefix, icon_emoji, icon_color, fields, anonymous, public_token, unit_id, audience_positions, handle_mode, handler_ids, active, created_by)
     VALUES (?, ?, 'incident', ?, ?, ?, ?, ?, ?, 'off', NULL, NULL, '[]', 'place', '[]', 1, ?)`, formId, D, tpl.title, tpl.description, tpl.prefix, tpl.emoji, tpl.color, JSON.stringify(fields), ownerId);
  const reports = [
    { by: 'Ethan', days: 12, status: 'closed', priority: 'normal', a: { type: ['Injury or illness'], where: 'Pool deck, shallow end', what: 'A child slipped on the wet deck near the steps and grazed their knee. Parent was nearby.', priority: 'normal', injured: 'yes', injured_name: 'Child in Level 2 class', injured_is: 'Child or young person', injury: 'Grazed knee, no bleeding after cleaning.', first_aid: 'yes', first_aid_detail: 'Cleaned and dressed by Ethan Clarke.', ambulance: 'no', damage: 'no', immediate: 'Parent told, wet-floor sign put out by the steps.', declare: true },
      review: { r_notifiable: 'no', r_family: 'Yes' }, outcome: 'Non-slip mat added at the shallow-end steps.' },
    { by: 'Zoe', days: 2, status: 'in_progress', priority: 'high', a: { type: ['Damage to property or equipment', 'Near miss'], where: 'Plant room door', what: 'The plant room door was found unlocked during the afternoon session. Chemicals inside were within reach.', priority: 'high', injured: 'no', damage: 'yes', damage_detail: 'Latch doesn’t catch unless pushed hard.', immediate: 'Door locked with the padlock, swimmers kept away.', declare: true } },
  ];
  reports.forEach((r, i) => {
    const rid = newId(), at = `${add(today, -r.days)} 0${i + 3}:15:00`;
    const answers = { ...r.a, date: add(today, -r.days), time: '15:40' };
    q(`INSERT INTO form_reports (id, org_id, form_id, ref, seq, unit_id, status, priority, summary, fields, answers, review, person_id, source, outcome, closed_at, closed_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'passport', ?, ?, ?, ?, ?)`, rid, D, formId, `INC-000${i + 1}`, i + 1, sites.sa, r.status, r.priority, r.a.what.slice(0, 140),
      JSON.stringify(fields), JSON.stringify(answers), r.review ? JSON.stringify(r.review) : null, saMembers[r.by].id, r.outcome || null,
      r.status === 'closed' ? `${add(today, -r.days + 2)} 01:00:00` : null, r.status === 'closed' ? ownerId : null, at, at);
    q("INSERT INTO form_report_events (id, report_id, kind, body, by_person, at) VALUES (?, ?, 'note', ?, ?, ?)", newId(), rid,
      r.status === 'closed' ? 'Ordered a non-slip mat for the steps.' : 'Facilities booked to replace the latch this week.', ownerId, at);
  });

  // A checklist at the SA pool: Opening checklist, one task per screen, done by the swim teachers and lifeguards
  const clId = newId();
  const tasks = [['Pool gates and fences closed and latched', 'yes'], ['Water chemistry tested and within range', 'yes'], ['Rescue tube, first aid kit and AED in place', 'yes'],
    ['Any glass or hazards on the pool deck?', 'no'], ['Emergency phone working', 'yes']].map(([text, good], i) => ({ id: `t${i + 1}`, text, kind: 'yesno', good }));
  q(`INSERT INTO equipment (id, org_id, unit_id, name, location, frequency, due_time, days, questions, assign_positions, assign_people, created_by, qr_token, kind, flow)
     VALUES (?, ?, ?, 'Opening checklist', 'Pool deck', 'daily', '06:30', NULL, ?, ?, '[]', ?, ?, 'checklist', 'steps')`,
    clId, D, sites.sa, JSON.stringify(tasks), JSON.stringify([roleIds.lts, roleIds.guard]), ownerId, randomToken(12));
  for (const [ago, who, flag] of [[1, 'Ethan', false], [2, 'Zoe', true], [3, 'Ruby', false], [4, 'Ethan', false]]) {
    const answers = tasks.map((t) => { const bad = flag && t.id === 't4'; return { q: t.text, kind: 'yesno', good: t.good, a: bad ? 'yes' : t.good, ok: !bad }; });
    q(`INSERT INTO inspections (id, org_id, equipment_id, period, person_id, answers, flags, note, submitted_at, resolved_at, resolved_by, resolve_note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, newId(), D, clId, add(today, -ago), saMembers[who].id, JSON.stringify(answers), flag ? 1 : 0,
      flag ? 'Broken glass by the kiosk, swept up before opening.' : null, `${add(today, -ago - 1)} 20:10:00`, flag ? `${add(today, -ago - 1)} 22:00:00` : null, flag ? ownerId : null, flag ? 'Kiosk told to use plastic cups only.' : null);
  }

  for (let i = 0; i < st.length; i += 60) await db.batch(st.slice(i, i + 60));
  return { people: people.length, invited: PEOPLE.filter((p) => p.invited).length, stories: [...PEOPLE, ...SA_PEOPLE].map((p) => `${p.g} ${p.f}: ${p.story}`) };
}
