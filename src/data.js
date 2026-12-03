// Database access. Everything goes through env.DB (Cloudflare D1).
import { evaluatePerson } from './engine.js';
import { parseJSON, todayBrisbane } from './util.js';

const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
export const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
export { all, first };

export async function audit(db, actorId, action, entity, entityId, detail) {
  await run(db, 'INSERT INTO audit_log (actor_id, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)',
    actorId, action, entity, entityId, detail ? JSON.stringify(detail) : null);
}

export async function loadCatalogue(db) {
  const rows = await all(db, 'SELECT * FROM qualification_types WHERE active = 1');
  return Object.fromEntries(rows.map((t) => [t.id, {
    ...t,
    expiry_rule: parseJSON(t.expiry_rule, { type: 'none' }),
    approved_providers: parseJSON(t.approved_providers, null),
  }]));
}

export async function loadAppointments(db, personId) {
  const appts = await all(db, `SELECT a.id, a.org_id, a.position_id, a.start_date, a.end_date,
      p.name AS position_name, p.department, o.name AS org_name
    FROM appointments a JOIN positions p ON p.id = a.position_id JOIN organisations o ON o.id = a.org_id
    WHERE a.person_id = ? ORDER BY a.created_at`, personId);
  if (!appts.length) return [];
  const ids = [...new Set(appts.map((a) => a.position_id))];
  const reqs = await all(db, `SELECT position_id, level, rule FROM position_requirements
    WHERE position_id IN (${ids.map(() => '?').join(',')}) ORDER BY sort_order`, ...ids);
  return appts.map((a) => ({
    ...a,
    position: {
      id: a.position_id, name: a.position_name, department: a.department, orgName: a.org_name,
      requirements: reqs.filter((r) => r.position_id === a.position_id).map((r) => ({ level: r.level, rule: parseJSON(r.rule) })),
    },
  }));
}

export const loadRecords = (db, personId) =>
  all(db, `SELECT r.*, (SELECT count(*) FROM documents d WHERE d.record_id = r.id) AS document_count
    FROM qualification_records r WHERE r.person_id = ? AND r.status != 'withdrawn' ORDER BY r.created_at DESC`, personId);

// Everything the staff app needs to draw the home screen and Digital ID
export async function personSummary(db, person, today = todayBrisbane()) {
  const [catalogue, appointments, records] = await Promise.all([
    loadCatalogue(db), loadAppointments(db, person.id), loadRecords(db, person.id),
  ]);
  const evaluation = evaluatePerson({ catalogue, records, appointments, today });
  const byRecord = Object.fromEntries(evaluation.allRecords.map((e) => [e.record.id, e]));
  return {
    today,
    person: publicPerson(person),
    overall: evaluation.overall,
    roles: evaluation.roles.map((r) => ({
      ...r,
      orgName: appointments.find((a) => a.id === r.appointmentId)?.org_name,
      startDate: appointments.find((a) => a.id === r.appointmentId)?.start_date,
    })),
    records: records.map((r) => {
      const e = byRecord[r.id];
      const qt = catalogue[r.qual_type_id];
      return {
        id: r.id, qualTypeId: r.qual_type_id, name: qt?.name || r.qual_type_id, category: qt?.category,
        unitCode: qt?.unit_code, provider: r.provider, licenceNumber: r.licence_number,
        issueDate: r.issue_date, expiryDate: r.expiry_date, lastUpdateDate: r.last_update_date, membershipExpiry: r.membership_expiry,
        status: r.status, reviewNote: r.review_note, reviewedAt: r.reviewed_at, createdAt: r.created_at,
        documentCount: r.document_count,
        state: e?.state || 'incomplete', expires: e?.expires || null, graceUntil: e?.graceUntil || null, daysLeft: e?.daysLeft ?? null,
      };
    }),
  };
}

export const publicPerson = (p) => ({
  id: p.id, publicId: p.public_id, email: p.email, givenName: p.given_name, familyName: p.family_name,
  isAdmin: !!p.is_platform_admin, needsProfile: !p.given_name || !p.family_name,
});

// Masks a card number for display: "12345678" -> "•••• 5678"
export const maskNumber = (n) => (n ? '•••• ' + String(n).replace(/\s+/g, '').slice(-4) : null);
