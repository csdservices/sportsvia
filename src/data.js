import { effectiveFields } from '../public/qualfields.js';
import { DATA_NOTICE_VERSION } from './version.js';
import { proposals, unitPath, loadUnitsFor } from './structure.js';
// Database access and the views built on top of the compliance engine.
import { evaluatePerson, recordState } from './engine.js';
import { parseJSON, todayBrisbane } from './util.js';

export const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
export const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
export const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
const inList = (ids) => ids.map(() => '?').join(',');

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
    states: parseJSON(t.states, null),
    // Which details it asks for (required / optional / hidden)
    fields: effectiveFields({ wwccState: t.wwcc_state, expiryType: parseJSON(t.expiry_rule, { type: 'none' }).type, approvedProviders: parseJSON(t.approved_providers, null) }, parseJSON(t.fields, null)),
  }]));
}

export async function loadPositions(db, positionIds) {
  if (!positionIds.length) return {};
  const ids = [...new Set(positionIds)];
  const pos = await all(db, `SELECT id, org_id, department, name FROM positions WHERE id IN (${inList(ids)})`, ...ids);
  const reqs = await all(db, `SELECT position_id, level, rule FROM position_requirements WHERE position_id IN (${inList(ids)}) ORDER BY sort_order`, ...ids);
  return Object.fromEntries(pos.map((p) => [p.id, {
    id: p.id, orgId: p.org_id, name: p.name, department: p.department,
    requirements: reqs.filter((r) => r.position_id === p.id).map((r) => ({ level: r.level, rule: parseJSON(r.rule) })),
  }]));
}

// Active roles inside active memberships
export async function loadAppointments(db, personId, today = todayBrisbane()) {
  const rows = await all(db, `SELECT a.id, a.person_id, a.org_id, a.position_id, a.unit_id, a.start_date, a.end_date, a.membership_id,
      CASE COALESCE(u.effective_state, o.address_state) WHEN 'CX' THEN 'WA' WHEN 'CC' THEN 'WA' WHEN 'JBT' THEN 'ACT' ELSE COALESCE(u.effective_state, o.address_state) END AS state,
      (SELECT json_group_array(json_object('id', e.id, 'reason', e.reason, 'state', e.state, 'endDate', e.end_date)) FROM wwcc_exemptions e
        WHERE e.membership_id = a.membership_id AND e.removed_at IS NULL AND e.start_date <= ? AND (e.end_date IS NULL OR e.end_date >= ?)) AS exemptions_json
    FROM appointments a JOIN memberships m ON m.id = a.membership_id
    JOIN organisations o ON o.id = a.org_id LEFT JOIN org_units u ON u.id = a.unit_id
    WHERE a.person_id = ? AND m.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)
    ORDER BY a.created_at`, today, today, personId, today);
  const positions = await loadPositions(db, rows.map((r) => r.position_id));
  return rows.map((a) => ({ ...a, position: positions[a.position_id] }));
}

export const loadRecords = (db, personId) =>
  all(db, `SELECT r.*, (SELECT count(*) FROM documents d WHERE d.record_id = r.id) AS document_count
    FROM qualification_records r WHERE r.person_id = ? AND r.status != 'withdrawn' ORDER BY r.created_at DESC`, personId);

// The database allows at most 100 values per query, so long lists go in chunks
const chunks = (arr, n = 90) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

// Records, current roles and approvals for many people in a few queries, so
// organisation pages stay within the free plan's 50 queries per request.
export async function loadPeopleBulk(db, personIds, today = todayBrisbane(), { approvals: withApprovals = true } = {}) {
  const ids = [...new Set(personIds)].filter(Boolean);
  const out = new Map(ids.map((id) => [id, { records: [], appts: [], approvals: [] }]));
  if (!ids.length) return out;
  const records = [], appts = [];
  for (const c of chunks(ids)) {
    records.push(...await all(db, `SELECT r.*, (SELECT count(*) FROM documents d WHERE d.record_id = r.id) AS document_count
      FROM qualification_records r WHERE r.person_id IN (${inList(c)}) AND r.status != 'withdrawn' ORDER BY r.created_at DESC`, ...c));
    appts.push(...await all(db, `SELECT a.id, a.person_id, a.org_id, a.position_id, a.unit_id, a.start_date, a.end_date, a.membership_id,
        CASE COALESCE(u.effective_state, o.address_state) WHEN 'CX' THEN 'WA' WHEN 'CC' THEN 'WA' WHEN 'JBT' THEN 'ACT' ELSE COALESCE(u.effective_state, o.address_state) END AS state,
        (SELECT json_group_array(json_object('id', e.id, 'reason', e.reason, 'state', e.state, 'endDate', e.end_date)) FROM wwcc_exemptions e
          WHERE e.membership_id = a.membership_id AND e.removed_at IS NULL AND e.start_date <= ? AND (e.end_date IS NULL OR e.end_date >= ?)) AS exemptions_json
      FROM appointments a JOIN memberships m ON m.id = a.membership_id
      JOIN organisations o ON o.id = a.org_id LEFT JOIN org_units u ON u.id = a.unit_id
      WHERE a.person_id IN (${inList(c)}) AND m.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?) ORDER BY a.created_at`, today, today, ...c, today));
  }
  const positions = {};
  for (const c of chunks([...new Set(appts.map((a) => a.position_id))])) Object.assign(positions, await loadPositions(db, c));
  const approvals = [];
  if (withApprovals) for (const c of chunks(records.map((r) => r.id))) approvals.push(...await loadLatestApprovals(db, c));
  const personOfRecord = Object.fromEntries(records.map((r) => [r.id, r.person_id]));
  for (const r of records) out.get(r.person_id)?.records.push(r);
  for (const a of appts) out.get(a.person_id)?.appts.push({ ...a, position: positions[a.position_id] });
  for (const a of approvals) out.get(personOfRecord[a.record_id])?.approvals.push(a);
  return out;
}

// Latest decision per (record, organisation)
export async function loadLatestApprovals(db, recordIds) {
  if (!recordIds.length) return [];
  return all(db, `SELECT a.* FROM record_approvals a
    WHERE a.record_id IN (${inList(recordIds)})
      AND a.id = (SELECT max(b.id) FROM record_approvals b WHERE b.record_id = a.record_id AND b.org_id = a.org_id)`, ...recordIds);
}

// Which qualification types an organisation may see for a member: only what
// the member's roles there require or desire (plus parents of endorsements).
// Every qualification a requirement could be met by (a family = every state's version)
export function ruleQualIds(rule, catalogue) {
  if (typeof rule === 'string') return [rule];
  if (rule?.family) { const f = [].concat(rule.family); return Object.values(catalogue).filter((t) => f.includes(t.family)).map((t) => t.id); }
  if (rule?.any_of) return rule.any_of;
  if (rule?.qual) return [rule.qual];
  return [];
}
// Readable name for a requirement
export function ruleLabel(rule, catalogue) {
  if (rule?.family) { const f = [].concat(rule.family); return f.map((x) => Object.values(catalogue).find((t) => t.family === x)?.family_label || x).join(' or '); }
  if (rule?.any_of) return rule.any_of.map((x) => catalogue[x]?.name || x).join(' or ');
  if (rule?.free_text) return rule.free_text;
  const id = typeof rule === 'string' ? rule : rule?.qual;
  return catalogue[id]?.name || id;
}

export function visibleQualTypes(positions, catalogue) {
  const ids = new Set();
  for (const p of positions) for (const { rule } of p.requirements) ruleQualIds(rule, catalogue).forEach((x) => ids.add(x));
  for (const id of [...ids]) {
    const parent = catalogue[id]?.expiry_rule?.type === 'while_parent_current' ? catalogue[id].expiry_rule.parent : null;
    if (parent) ids.add(parent);
  }
  return ids;
}

// How a record looks from one organisation's point of view. It counts only
// when SportsVIA has verified it AND the organisation has approved it.
export function effectiveForOrg(record, approval) {
  const sv = record.status; // SportsVIA status
  if (sv === 'rejected' || approval?.decision === 'rejected') return { ...record, status: 'rejected', pendingWith: null };
  const svDone = sv === 'verified' || sv === 'provisional';
  const orgDone = approval?.decision === 'approved';
  if (svDone && orgDone) return { ...record, pendingWith: null };
  return { ...record, status: 'submitted', pendingWith: !svDone && !orgDone ? 'both' : !svDone ? 'sportsvia' : 'organisation' };
}

export function combineOverall(roles) {
  const active = roles.filter((r) => !r.ended && !r.upcoming);
  if (!active.length) return roles.some((r) => !r.ended && r.upcoming) ? 'starting' : 'no_roles';
  if (active.every((r) => r.status === 'not_cleared')) return 'not_cleared';
  if (active.some((r) => r.status === 'not_cleared')) return 'partly_cleared';
  if (active.some((r) => r.status === 'cleared_due_soon')) return 'cleared_due_soon';
  return 'cleared';
}

// QLD Blue Card state for organisations: who they've linked in the Blue Card Services
// portal, and any open suspension/cancellation notices. Keys are "orgId|personId".
export async function loadBlueCard(db, { orgId = null, orgIds = null, personId = null } = {}) {
  const ids = orgIds || (orgId ? [orgId] : null);
  const where = ids ? `org_id IN (${ids.map(() => '?').join(',') || "''"})` : 'person_id = ?';
  const args = ids || [personId];
  const [links, notices, sa] = await Promise.all([
    all(db, `SELECT org_id, person_id, linked_on FROM bluecard_links WHERE ${where} AND unlinked_on IS NULL`, ...args),
    all(db, `SELECT id, org_id, person_id, kind, notice_date, created_at, COALESCE(state, 'QLD') AS state FROM bluecard_notices WHERE ${where} AND cleared_at IS NULL ORDER BY created_at`, ...args),
    // South Australia: the Certificate of Interrogation the organisation uploaded, and whether SportsVIA has verified it
    all(db, `SELECT mem.org_id, mem.person_id, s.sv_status, s.done_on FROM wwcc_steps s JOIN memberships mem ON mem.id = s.membership_id
      WHERE s.step = 'sa_verified' AND ${where.replace(/\b(org_id|person_id)\b/g, 'mem.$1')}`, ...args),
  ]);
  return {
    saCert: new Map(sa.map((x) => [`${x.org_id}|${x.person_id}`, { status: x.sv_status || 'pending', on: x.done_on }])),
    linked: new Map(links.map((l) => [`${l.org_id}|${l.person_id}`, l.linked_on])),
    // Queensland notices keep the old "org|person" key; every state's notice is also under "org|person|STATE"
    notices: new Map([...notices.filter((n) => n.state === 'QLD').map((n) => [`${n.org_id}|${n.person_id}`, { id: n.id, kind: n.kind, noticeDate: n.notice_date, createdAt: n.created_at, state: 'QLD' }]),
      ...notices.map((n) => [`${n.org_id}|${n.person_id}|${n.state}`, { id: n.id, kind: n.kind, noticeDate: n.notice_date, createdAt: n.created_at, state: n.state }])]),
  };
}
export const isBlueCard = (t) => t?.wwcc_state === 'QLD';
export const isSaCheck = (t) => t?.wwcc_state === 'SA';

// Compliance for one organisation, using only what it can see and has approved.
// For QLD Blue Cards (when blueCard is given): the card only counts once the organisation
// has linked the person in the Blue Card portal, and not while a suspension or
// cancellation notice is open.
export function evaluateForOrg({ orgId, catalogue, records, approvals, appointments, today, blueCard = null }) {
  const appts = appointments.filter((a) => a.org_id === orgId);
  const visible = visibleQualTypes(appts.map((a) => a.position), catalogue);
  // An organisation always sees its own items (e.g. staff training it recorded)
  for (const r of records) if (catalogue[r.qual_type_id]?.org_id === orgId) visible.add(r.qual_type_id);
  const latest = Object.fromEntries(approvals.filter((a) => a.org_id === orgId).map((a) => [a.record_id, a]));
  const personId = appts[0]?.person_id || records[0]?.person_id;
  const bcKey = `${orgId}|${personId}`;
  const linkedOn = blueCard?.linked.get(bcKey) || null;
  let notice = null, wwNotices = null;
  const eff = records.filter((r) => visible.has(r.qual_type_id)).map((r) => {
    const e = effectiveForOrg(r, latest[r.id]);
    if (!blueCard || !isBlueCard(catalogue[r.qual_type_id])) return e;
    const n = blueCard.notices.get(bcKey);
    // A notice covers cards uploaded before it was recorded (a new card after it is a new check)
    if (n && r.created_at <= n.createdAt.replace('T', ' ')) { notice = n; return { ...e, status: 'rejected', pendingWith: null }; }
    if (!linkedOn && ['verified', 'provisional'].includes(e.status)) return { ...e, status: 'submitted', pendingWith: 'link' };
    return e;
  }).map((e) => {
    // South Australia: not compliant until the organisation has verified them (uploaded the Certificate of
    // Interrogation) and SportsVIA has checked that certificate. Sighting the outcome email isn't enough.
    if (!blueCard?.saCert || !isSaCheck(catalogue[e.qual_type_id]) || !['verified', 'provisional'].includes(e.status)) return e;
    const c = blueCard.saCert.get(bcKey);
    if (c?.status === 'verified') return e;
    return { ...e, status: 'submitted', pendingWith: c?.status === 'pending' ? 'sa_checking' : c?.status === 'rejected' ? 'sa_rejected' : 'sa_certificate' };
  }).map((e) => {
    // Any other state: a suspension or cancellation notice the organisation recorded makes that state's check not count
    const st = catalogue[e.qual_type_id]?.wwcc_state;
    if (!blueCard || !st || st === 'QLD') return e;
    const n = blueCard.notices.get(`${bcKey}|${st}`);
    if (n && e.created_at <= n.createdAt.replace('T', ' ')) { (wwNotices ||= {})[st] = n; return { ...e, status: 'rejected', pendingWith: null }; }
    return e;
  });
  const pendingWith = Object.fromEntries(eff.map((r) => [r.id, r.pendingWith]));
  const result = evaluatePerson({ catalogue, records: eff, appointments: appts, today });
  // Newest record of each type that this organisation marked "not approved", so staff see why
  const notApproved = {};
  for (const r of [...records].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (!visible.has(r.qual_type_id)) continue;
    notApproved[r.qual_type_id] = latest[r.id]?.decision === 'rejected' && r.status !== 'rejected' ? { recordId: r.id, note: latest[r.id].note } : null;
  }
  for (const role of result.roles) {
    for (const q of [...role.requirements, ...role.blocking]) {
      if (q.result === 'pending' && q.recordId) q.pendingWith = pendingWith[q.recordId];
      const typeIds = q.qualTypeId ? [q.qualTypeId] : (q.options || []).map((o) => o.qualTypeId);
      if (blueCard && typeIds.some((id) => isBlueCard(catalogue[id]))) {
        q.blueCard = { linkedOn, notice: notice ? { kind: notice.kind, noticeDate: notice.noticeDate } : null };
      }
      const nst = typeIds.map((id) => catalogue[id]?.wwcc_state).find((s0) => s0 && s0 !== 'QLD' && wwNotices?.[s0]);
      if (nst) q.wwccNotice = { state: nst, kind: wwNotices[nst].kind, noticeDate: wwNotices[nst].noticeDate };
      if (q.result === 'missing') {
        const ids = q.qualTypeId ? [q.qualTypeId] : (q.options || []).map((o) => o.qualTypeId);
        const hit = ids.map((id) => notApproved[id]).find(Boolean);
        if (hit) { q.notApproved = hit; q.recordId = hit.recordId; }
      }
    }
  }
  return { ...result, overall: combineOverall(result.roles), visible, latest };
}

function passportInfo(states) {
  const count = (s) => states.filter((x) => s.includes(x)).length;
  const bad = count(['expired', 'incomplete']), warn = count(['expiring', 'grace']), pending = count(['pending']), held = count(['current', 'expiring', 'grace', 'provisional']);
  if (bad) return { tone: 'bad', label: `${bad} expired`, held, pending };
  if (warn) return { tone: 'warn', label: `${warn} expiring soon`, held, pending };
  if (held) return { tone: 'ok', label: 'All current', held, pending };
  if (pending) return { tone: 'info', label: `${pending} awaiting verification`, held, pending };
  return { tone: 'none', label: 'Add your first qualification', held, pending };
}

// Everything the staff app needs: the personal passport, each organisation's
// view, and any invitations waiting for an answer.
export async function personSummary(db, person, today = todayBrisbane()) {
  const [catalogue, records, appointments, memberships] = await Promise.all([
    loadCatalogue(db), loadRecords(db, person.id), loadAppointments(db, person.id, today),
    all(db, `SELECT m.*, o.name AS org_name, o.accent_color, o.logo_key, o.logo_version FROM memberships m JOIN organisations o ON o.id = m.org_id
      WHERE (m.person_id = ? OR (m.person_id IS NULL AND m.email = ?)) AND m.status IN ('invited','active') ORDER BY m.invited_at`, person.id, person.email),
  ]);
  const [approvals, blueCard] = await Promise.all([loadLatestApprovals(db, records.map((r) => r.id)), loadBlueCard(db, { personId: person.id })]);

  // Personal passport: SportsVIA status only
  const passport = evaluatePerson({ catalogue, records, appointments: [], today });
  const stateOf = Object.fromEntries(passport.allRecords.map((e) => [e.record.id, e]));

  const active = memberships.filter((m) => m.status === 'active');
  const units = await loadUnitsFor(db, [...new Set(memberships.map((m) => m.org_id))]);
  const organisations = active.map((m) => {
    const ev = evaluateForOrg({ orgId: m.org_id, catalogue, records, approvals, appointments, today, blueCard });
    return {
      membershipId: m.id, orgId: m.org_id, orgName: m.org_name, since: m.responded_at, overall: ev.overall,
      ...brand({ id: m.org_id, accent_color: m.accent_color, logo_key: m.logo_key, logo_version: m.logo_version }),
      visibleQualTypes: [...ev.visible],
      roles: ev.roles.map((r) => {
        const appt = appointments.find((a) => a.id === r.appointmentId);
        return { ...r, startDate: appt?.start_date, unitId: appt?.unit_id || null, place: appt?.unit_id ? unitPath(units, appt.unit_id) : null };
      }),
    };
  });

  const proposed = await loadPositions(db, memberships.filter((m) => m.status === 'invited').flatMap((m) => proposals(m).map((x) => x.positionId)));
  const invitations = memberships.filter((m) => m.status === 'invited').map((m) => {
    const offered = proposals(m).filter((x) => proposed[x.positionId]);
    const pos = offered.map((x) => proposed[x.positionId]);
    return {
      id: m.id, orgId: m.org_id, orgName: m.org_name, invitedAt: m.invited_at, invitedName: m.invited_name || null,
      ...brand({ id: m.org_id, accent_color: m.accent_color, logo_key: m.logo_key, logo_version: m.logo_version }),
      positions: offered.map((x) => proposed[x.positionId].name + (x.unitId ? ` (${unitPath(units, x.unitId)})` : '')),
      willSee: [...visibleQualTypes(pos, catalogue)].map((id) => catalogue[id]?.name || id).sort(),
    };
  });

  const orgName = Object.fromEntries(active.map((m) => [m.org_id, m.org_name]));
  return {
    today,
    person: publicPerson(person),
    passport: passportInfo(records.map((r) => stateOf[r.id]?.state || 'incomplete')),
    overall: organisations.length ? combineOverall(organisations.flatMap((o) => o.roles)) : null,
    organisations,
    invitations,
    records: records.map((r) => {
      const e = stateOf[r.id];
      const qt = catalogue[r.qual_type_id];
      // A newer certificate of the same qualification that's been accepted replaces this one (kept as history);
      // one that's still being checked is shown as an update on the way
      const newer = records.filter((x) => x.qual_type_id === r.qual_type_id && x.id !== r.id && (x.replaces_id === r.id || (x.created_at > r.created_at && r.replaces_id !== x.id)));
      const replacedBy = newer.find((x) => ['verified', 'provisional'].includes(x.status)) || null;
      const updatePending = !replacedBy && newer.find((x) => x.status === 'submitted') || null;
      return {
        replacesId: r.replaces_id || null, replacedBy: replacedBy ? { id: replacedBy.id, at: replacedBy.reviewed_at || replacedBy.created_at } : null, updatePending: updatePending?.id || null,
        id: r.id, qualTypeId: r.qual_type_id, name: qt?.name || r.qual_type_id, category: qt?.category,
        kind: qt?.kind || 'qualification', source: r.source || 'staff', recordedBy: r.recorded_by_org ? (orgName[r.recorded_by_org] || 'your organisation') : null,
        unitCode: qt?.unit_code, provider: r.provider, licenceNumber: r.licence_number, cardType: r.card_type || null, registrationType: r.registration_type || null, registrationConditions: r.registration_conditions || null,
        issueDate: r.issue_date, expiryDate: r.expiry_date, lastUpdateDate: r.last_update_date, membershipExpiry: r.membership_expiry,
        status: r.status, reviewNote: r.review_note, reviewedAt: r.reviewed_at, createdAt: r.created_at, documentCount: r.document_count,
        state: e?.state || 'incomplete', expires: e?.expires || null, graceUntil: e?.graceUntil || null, daysLeft: e?.daysLeft ?? null,
        // Only organisations that may see this record are listed
        approvals: organisations.filter((o) => o.visibleQualTypes.includes(r.qual_type_id)).map((o) => {
          const a = approvals.find((x) => x.record_id === r.id && x.org_id === o.orgId);
          return { orgId: o.orgId, orgName: orgName[o.orgId], decision: a?.decision || 'pending', note: a?.note || null, decidedAt: a?.decided_at || null };
        }),
      };
    }),
  };
}

export const publicPerson = (p) => ({
  id: p.id, publicId: p.public_id, email: p.email, givenName: p.given_name, familyName: p.family_name, phone: p.phone || null, dateOfBirth: p.date_of_birth || null,
  isAdmin: !!p.is_platform_admin, adminStep: p.admin_step || null, twoStepProblem: p.two_step_problem || null, twoStepAt: p.session_mfa_at ? new Date(String(p.session_mfa_at).replace(' ', 'T') + (String(p.session_mfa_at).endsWith('Z') ? '' : 'Z')).toISOString() : null, needsProfile: !p.given_name || !p.family_name || !p.date_of_birth,
  dataNoticeAt: p.data_notice_version === DATA_NOTICE_VERSION ? p.data_notice_at : null,
  emailReminders: p.email_reminders !== 0,
  photoUrl: p.photo_key ? `/api/me/photo?v=${p.photo_version}` : null,
});

// Branding fields sent to the apps
export function brand(o) {
  return { accent: o.accent_color || null, logoUrl: o.logo_key ? `/api/orgs/${encodeURIComponent(o.id)}/logo?v=${o.logo_version}` : null };
}

export { recordState };

// How long an organisation keeps access to a former member's records
export const RETENTION_YEARS = 7;

// What an organisation may access for one member, as rows of qualification_records.
// Active member: qualifications their roles there require or desire, plus anything
// the organisation has already reviewed. Former member: only what the organisation
// reviewed while they were linked (the organisation keeps its own records),
// for RETENTION_YEARS after they left. After that the organisation's access
// expires; the person's own passport is unaffected.
export async function orgAccessibleRecords(db, orgId, membership, catalogue, today = todayBrisbane()) {
  const records = await loadRecords(db, membership.person_id);
  if (!records.length) return [];
  const reviewed = new Set((await all(db, `SELECT DISTINCT record_id FROM record_approvals WHERE org_id = ? AND record_id IN (${inList(records.map((r) => r.id))})`,
    orgId, ...records.map((r) => r.id))).map((r) => r.record_id));
  if (membership.status === 'active') {
    const appts = (await loadAppointments(db, membership.person_id, today)).filter((a) => a.org_id === orgId);
    const visible = visibleQualTypes(appts.map((a) => a.position), catalogue);
    return records.filter((r) => visible.has(r.qual_type_id) || reviewed.has(r.id));
  }
  if (membership.status === 'ended') {
    if (!retained(membership.ended_at, today)) return [];
    return records.filter((r) => reviewed.has(r.id) && (!membership.ended_at || r.created_at <= membership.ended_at));
  }
  return [];
}

// Same rules as orgAccessibleRecords, for many memberships at once (a few queries in total).
// Returns Map membershipId -> records.
export async function orgAccessibleRecordsBulk(db, orgId, memberships, catalogue, today = todayBrisbane()) {
  const bulk = await loadPeopleBulk(db, memberships.map((m) => m.person_id), today);
  const reviewed = new Set((await all(db, 'SELECT DISTINCT record_id FROM record_approvals WHERE org_id = ?', orgId)).map((r) => r.record_id));
  const out = new Map();
  for (const m of memberships) {
    const { records, appts } = bulk.get(m.person_id) || { records: [], appts: [] };
    if (m.status === 'active') {
      const visible = visibleQualTypes(appts.filter((a) => a.org_id === orgId).map((a) => a.position), catalogue);
      for (const r of records) if (catalogue[r.qual_type_id]?.org_id === orgId) visible.add(r.qual_type_id);
      out.set(m.id, { records: records.filter((r) => visible.has(r.qual_type_id) || reviewed.has(r.id)), appts: appts.filter((a) => a.org_id === orgId) });
    } else if (m.status === 'ended' && retained(m.ended_at, today)) {
      out.set(m.id, { records: records.filter((r) => reviewed.has(r.id) && (!m.ended_at || r.created_at <= m.ended_at)), appts: [] });
    } else out.set(m.id, { records: [], appts: [] });
  }
  return out;
}

export function retained(endedAt, today = todayBrisbane()) {
  if (!endedAt) return true;
  const until = new Date(endedAt.slice(0, 10) + 'T00:00:00Z');
  until.setUTCFullYear(until.getUTCFullYear() + RETENTION_YEARS);
  return today < until.toISOString().slice(0, 10);
}
