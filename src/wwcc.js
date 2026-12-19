// State Working with Children Check obligations for organisations, and the exemptions register.
// See the WWCC national rules register (project doc) for the rules these follow.
//  VIC: record each person in WWC Connect within 7 days (workers) or 21 days (volunteers) of starting
//  TAS: add the organisation to the person's RWVP within 10 working days of starting; remove it within 10 working days of leaving
//  NT: check the Ochre Card is valid (Territory Services validity checker) before they start; starting on an
//      application alone isn't allowed: the organisation applies to SAFE NT for a short-term exemption
//  SA: verify in the organisation portal (Certificate of Interrogation, uploaded here) before they start; register an interest
//  NSW: verify the check with the Office of the Children's Guardian before they start
//  ACT: confirm the registration is current with Access Canberra (wwvp@act.gov.au) before they start, and that its
//       type and conditions allow the role; email Access Canberra the staff list (name, date of birth, registration number, expiry)
//  Everywhere: a separate register of people relying on an exemption (Queensland law requires one)
import { json, HttpError, newId, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';
import { notify } from './notify.js';
import { loadUnits, subtree } from './structure.js';
import { downloadNote } from './report.js';
import { EXEMPTIONS, exemptionByKey, ageOn, offeredExemptions } from '../public/wwccexempt.js';

export const STEPS = {
  vic_checked: { state: 'VIC', word: 'Check their status on the status checker, and that they’ve added your organisation in Service Victoria', done: 'Status checked', recheckMonths: 12, recheckWord: 'Check their status again on the status checker (yearly)' },
  vic_connect: { state: 'VIC', word: 'Record in WWC Connect', done: 'Recorded in WWC Connect' },
  tas_checked: { state: 'TAS', word: 'Check their registration with the RWVP checking tool or Employer Portal', done: 'Checked with RWVP', recheckMonths: 12, recheckWord: 'Check their registration again on the RWVP checking tool (yearly)' },
  qld_delinked: { state: 'QLD', word: 'Delink them in the Blue Card Services Organisation Portal', done: 'Delinked in the Organisation Portal' },
  tas_added: { state: 'TAS', word: 'Add your organisation to their RWVP', done: 'Added to their RWVP' },
  tas_removed: { state: 'TAS', word: 'Remove your organisation from their RWVP', done: 'Removed from their RWVP' },
  nsw_verified: { state: 'NSW', word: 'Verify their check with the Office of the Children’s Guardian', done: 'Verified with the OCG' },
  sa_verified: { state: 'SA', word: 'Verify in the Screening SA organisation portal and upload the Certificate of Interrogation', done: 'Verified in the SA portal', needsFile: true, svCheck: true, recheckMonths: 60, recheckWord: 'Re-verify in the Screening SA organisation portal (every 5 years) and upload a new Certificate of Interrogation' },
  sa_interest: { state: 'SA', word: 'Register an interest in them in the Screening SA organisation portal', done: 'Interest registered in the SA portal' },
  nt_checked: { state: 'NT', word: 'Check their Ochre Card is valid on Territory Services', done: 'Checked on Territory Services' },
  act_verified: { state: 'ACT', word: 'Confirm their WWVP registration with Access Canberra', done: 'Confirmed with Access Canberra' },
};
export const REASONS = [
  ['parent_volunteer', 'Parent volunteering in their own child’s activity'],
  ['young', 'Under the age that needs a check'],
  ['short_term', 'Short-term work, within the state’s day limit'],
  ['exemption_card', 'Holds a state exemption card (e.g. Queensland, for registered teachers and police)'],
  ['same_team', 'Adult playing in the same team as children'],
  ['nt_short_term', 'NT short-term exemption from SAFE NT while their application is processed'],
  ['wa_student', 'WA: unpaid student under 18 on a course placement'],
  ['wa_visitor', 'WA: short-term visitor, first 2 weeks after arriving (2 weeks a year at most)'],
  ['national_event', 'One-off national event or national tour'],
  ['interstate_visitor', 'Interstate visitor with a check from their home state'],
  ['close_relative', 'Close relative of the children involved'],
  ['teacher_police', 'Registered teacher or police officer'],
  ['incidental', 'Incidental contact with children only'],
  ['other', 'Another exemption under the state’s law'],
];
const REASON_WORD = Object.fromEntries(REASONS);
const STATES = ['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'];
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const addWorkingDays = (d, n) => { let x = d; while (n > 0) { x = addDays(x, 1); const w = new Date(`${x}T00:00:00Z`).getUTCDay(); if (w !== 0 && w !== 6) n--; } return x; };
const nameOf = (r) => `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email || 'Someone';
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };

// Everything the Working with Children page needs, in a few queries
export async function wwccOverview(db, { orgId, scope = null, today = todayBrisbane() }) {
  const since = addDays(today, -60);
  const appts = await all(db, `SELECT a.id, a.membership_id, a.person_id, a.unit_id, a.start_date, a.end_date, m.status AS mstatus,
      CASE COALESCE(u.effective_state, o.address_state) WHEN 'CX' THEN 'WA' WHEN 'CC' THEN 'WA' WHEN 'JBT' THEN 'ACT' ELSE COALESCE(u.effective_state, o.address_state) END AS state,
      (SELECT group_concat(pr.rule, ' ') FROM position_requirements pr WHERE pr.position_id = a.position_id AND pr.level = 'mandatory') AS reqs,
      p.given_name, p.family_name, p.email, p.date_of_birth
    FROM appointments a JOIN memberships m ON m.id = a.membership_id JOIN people p ON p.id = a.person_id
    JOIN organisations o ON o.id = a.org_id LEFT JOIN org_units u ON u.id = a.unit_id
    WHERE a.org_id = ? AND (a.end_date IS NULL OR a.end_date > ?)`, orgId, since);
  const inScope = (a) => scope === null || (a.unit_id && scope.has(a.unit_id));
  const mine = appts.filter(inScope);
  const memIds = [...new Set(mine.map((a) => a.membership_id))];
  const steps = memIds.length ? await all(db, `SELECT * FROM wwcc_steps WHERE membership_id IN (${memIds.map(() => '?').join(',')})`, ...memIds) : [];
  const stepOf = (mid, st) => steps.find((x) => x.membership_id === mid && x.step === st);
  const links = new Set((await all(db, 'SELECT person_id FROM bluecard_links WHERE org_id = ? AND unlinked_on IS NULL', orgId)).map((x) => x.person_id));
  // Someone relying on an exemption holds no check, so there's nothing to record for them
  const exNow = memIds.length ? await all(db, `SELECT membership_id, state FROM wwcc_exemptions WHERE removed_at IS NULL AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)
    AND membership_id IN (${memIds.map(() => '?').join(',')})`, today, today, ...memIds) : [];
  const exemptIn = (mid, st) => exNow.some((e) => e.membership_id === mid && (!e.state || e.state === st));
  const people = [];
  for (const mid of memIds) {
    const list = mine.filter((a) => a.membership_id === mid);
    const cur = list.filter((a) => a.mstatus === 'active' && (!a.end_date || a.end_date > today));
    const p0 = list[0];
    const due = [], done = [];
    const states = [...new Set(cur.map((a) => a.state).filter(Boolean))];
    const startIn = (st) => cur.filter((a) => a.state === st).map((a) => a.start_date).sort()[0];
    const paidIn = (st) => cur.some((a) => a.state === st && /wwcc_paid/.test(a.reqs || ''));
    const need = (step, dueBy, extra = {}) => {
      const s = stepOf(mid, step);
      if (!s && step !== 'tas_removed' && exemptIn(mid, STEPS[step].state)) return;
      // SportsVIA checks some uploads (SA's Certificate of Interrogation) before the step counts as done
      if (s && STEPS[step].svCheck && s.sv_status === 'pending') {
        due.push({ step, word: 'Certificate with SportsVIA for checking', waiting: true, dueBy, overdue: false, hasFile: !!s.file_key, fileName: s.file_name,
          why: `Uploaded ${s.done_on.split('-').reverse().join('/')}. SportsVIA checks it matches their SRN, name and date of birth` });
        return;
      }
      if (s && STEPS[step].svCheck && s.sv_status === 'rejected') {
        due.push({ step, word: STEPS[step].word, dueBy, overdue: today > dueBy, rejected: true, why: `SportsVIA couldn’t accept the certificate you uploaded: ${s.sv_note || 'see the reason'}. Upload it again.` });
        return;
      }
      if (s) {
        done.push({ step, word: STEPS[step].done, on: s.done_on, note: s.note, hasFile: !!s.file_key, fileName: s.file_name, svCheckedAt: s.sv_status === 'verified' ? s.sv_at : null });
        // Some states want it checked again: due 30 days ahead of the anniversary
        const again = STEPS[step].recheckMonths && addMonths(s.done_on, STEPS[step].recheckMonths);
        if (again && addDays(today, 30) >= again && cur.length) due.push({ step, word: STEPS[step].recheckWord, dueBy: again, overdue: today > again, recheck: true, why: `Last done ${s.done_on.split('-').reverse().join('/')}` });
      } else due.push({ step, word: STEPS[step].word, dueBy, overdue: today > dueBy, ...extra });
    };
    if (states.includes('VIC')) need('vic_checked', startIn('VIC'), { why: 'Before they start: seeing the card isn’t enough' });
    if (states.includes('VIC')) { const st = startIn('VIC'); const paid = paidIn('VIC'); need('vic_connect', addDays(st, paid ? 7 : 21), { why: `Within ${paid ? 7 : 21} days of starting (${paid ? 'worker' : 'volunteer'})` }); }
    if (states.includes('TAS')) { need('tas_checked', startIn('TAS'), { why: 'Before they start: the card itself isn’t proof' }); need('tas_added', addWorkingDays(startIn('TAS'), 10), { why: 'Within 10 working days of starting' }); }
    if (states.includes('NSW')) need('nsw_verified', startIn('NSW'), { why: 'Before they start' });
    if (states.includes('SA')) { need('sa_verified', startIn('SA'), { why: 'Before they start: sighting their outcome email isn’t enough' }); need('sa_interest', addDays(startIn('SA'), 7), { why: 'So the Screening Unit tells you if their check changes or expires' }); }
    if (states.includes('NT')) need('nt_checked', startIn('NT'), { why: 'Before they start, unless SAFE NT has given you a short-term exemption for them' });
    if (states.includes('ACT')) need('act_verified', startIn('ACT'), { why: 'Before they start: email wwvp@act.gov.au, and check its type and conditions suit the role' });
    // Left Queensland (or the organisation) while still linked to their blue card
    const qldEnded = list.filter((a) => a.state === 'QLD' && a.end_date && a.end_date <= today);
    if (!states.includes('QLD') && (qldEnded.length || !cur.length) && (links.has(p0.person_id) || stepOf(mid, 'qld_delinked'))) {
      const last = qldEnded.map((a) => a.end_date).sort().pop() || today;
      need('qld_delinked', addDays(last, 7), { why: 'When they leave, so you stop getting their blue card notices' });
    }
    // Left Tasmania (or SportsVIA altogether) recently, after being added to their registration
    const tasEnded = list.filter((a) => a.state === 'TAS' && (a.end_date && a.end_date <= today));
    if (!states.includes('TAS') && tasEnded.length && stepOf(mid, 'tas_added')) {
      const last = tasEnded.map((a) => a.end_date).sort().pop();
      need('tas_removed', addWorkingDays(last, 10), { why: 'Within 10 working days of leaving' });
    }
    if (!due.length && !done.length) continue;
    people.push({ membershipId: mid, personId: p0.person_id, name: nameOf(p0), email: p0.email, states, left: !cur.length, due, done });
  }
  people.sort((a, b) => (b.due.some((d) => d.overdue) - a.due.some((d) => d.overdue)) || (b.due.length - a.due.length) || a.name.localeCompare(b.name));

  // Exemptions register
  const exRows = await all(db, `SELECT e.*, p.given_name, p.family_name, p.email, m.status AS mstatus,
      (SELECT group_concat(DISTINCT a.unit_id) FROM appointments a WHERE a.membership_id = e.membership_id) AS units
    FROM wwcc_exemptions e JOIN memberships m ON m.id = e.membership_id LEFT JOIN people p ON p.id = m.person_id
    WHERE e.org_id = ? AND e.removed_at IS NULL ORDER BY e.start_date DESC`, orgId);
  const exemptions = exRows.filter((e) => scope === null || String(e.units || '').split(',').some((u) => scope.has(u))).map((e) => ({
    id: e.id, membershipId: e.membership_id, name: e.given_name ? nameOf(e) : e.email || 'Invited person', reason: e.reason, reasonWord: REASON_WORD[e.reason] || e.reason,
    state: e.state, startDate: e.start_date, endDate: e.end_date, note: e.note, createdAt: e.created_at,
    active: e.start_date <= today && (!e.end_date || e.end_date >= today), ended: !!e.end_date && e.end_date < today, left: e.mstatus !== 'active',
  }));

  // ACT staff list for Access Canberra
  const actPeople = [...new Set(mine.filter((a) => a.state === 'ACT' && a.mstatus === 'active' && (!a.end_date || a.end_date > today)).map((a) => a.person_id))];
  const actRecs = actPeople.length ? await all(db, `SELECT person_id, licence_number, expiry_date, status FROM qualification_records
      WHERE person_id IN (${actPeople.map(() => '?').join(',')}) AND qual_type_id LIKE 'wwcc_%_act' AND status IN ('verified','provisional','submitted')
      ORDER BY COALESCE(expiry_date, '') DESC`, ...actPeople) : [];
  const act = actPeople.map((pid) => {
    const a = mine.find((x) => x.person_id === pid), r = actRecs.find((x) => x.person_id === pid);
    return { name: nameOf(a), email: a.email, dateOfBirth: a.date_of_birth || null, registration: r?.licence_number || null, expiry: r?.expiry_date || null, checked: r?.status === 'verified' };
  }).sort((x, y) => x.name.localeCompare(y.name));

  const dueCount = people.reduce((n, p) => n + p.due.filter((d) => !d.waiting).length, 0), overdue = people.reduce((n, p) => n + p.due.filter((d) => d.overdue).length, 0);
  // Exemptions staff have asked for in their passport, waiting for an admin
  const reqRows = await all(db, `SELECT r.*, p.given_name, p.family_name, p.email, p.date_of_birth FROM wwcc_exemption_requests r JOIN people p ON p.id = r.person_id
    WHERE r.org_id = ? AND r.status = 'pending' ORDER BY r.created_at`, orgId);
  const reqUnits = reqRows.length ? await all(db, `SELECT membership_id, unit_id FROM appointments WHERE membership_id IN (${reqRows.map(() => '?').join(',')})`, ...reqRows.map((r) => r.membership_id)) : [];
  const requests = reqRows.filter((r) => scope === null || reqUnits.some((u) => u.membership_id === r.membership_id && u.unit_id && scope.has(u.unit_id))).map((r) => ({
    id: r.id, membershipId: r.membership_id, name: nameOf(r), email: r.email, state: r.state, kind: r.kind, label: exemptionByKey(r.kind)?.label || REASON_WORD[r.reason] || r.reason,
    reasonWord: REASON_WORD[r.reason] || r.reason, details: r.details, number: r.number, endDate: r.end_date, hasFile: !!r.file_key, fileName: r.file_name, fileType: r.file_type,
    age: ageOn(r.date_of_birth, today), createdAt: r.created_at,
  }));
  // South Australia: the organisation's own registration with the Screening Unit and its organisation portal
  const o = await first(db, `SELECT o.sa_portal_on, o.sa_portal_ref, pe.given_name, pe.family_name FROM organisations o LEFT JOIN people pe ON pe.id = o.sa_portal_by WHERE o.id = ?`, orgId);
  const saPortal = o?.sa_portal_on ? { on: o.sa_portal_on, ref: o.sa_portal_ref, by: `${o.given_name || ''} ${o.family_name || ''}`.trim() || null } : null;
  const hasSa = people.some((p) => [...p.due, ...p.done].some((d) => /^sa_/.test(d.step)));
  return { people, exemptions, act, requests, reasons: REASONS, states: STATES, dueCount: dueCount + (hasSa && !saPortal ? 1 : 0), overdue, saPortal, saPortalNeeded: hasSa && !saPortal };
}

export async function orgWwccApi(ctx) {
  const { request, env, person, orgId, p, canManage, scope } = ctx;
  if (!/^\/wwcc(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method, today = todayBrisbane();
  const needManage = () => { if (!canManage) throw new HttpError(403, 'Only admins can change this'); };
  let match0;
  const memInOrg = async (mid) => {
    const mem = await first(db, 'SELECT * FROM memberships WHERE id = ? AND org_id = ?', mid, orgId);
    if (!mem) throw new HttpError(404, 'Person not found');
    if (scope !== null) {
      const units = (await all(db, 'SELECT unit_id FROM appointments WHERE membership_id = ?', mid)).map((r) => r.unit_id);
      if (!units.some((u) => u && scope.has(u))) throw new HttpError(404, 'Person not found');
    }
    return mem;
  };

  if (p === '/wwcc' && m === 'GET') return json(await wwccOverview(db, { orgId, scope, today }));

  // Record (or undo) a state step for a person
  // A step's file (SA: the Certificate of Interrogation)
  if ((match0 = p.match(/^\/wwcc\/steps\/([^/]+)\/([a-z_]+)\/file$/)) && m === 'GET') {
    await memInOrg(match0[1]);
    const st = await first(db, 'SELECT * FROM wwcc_steps WHERE membership_id = ? AND step = ?', match0[1], match0[2]);
    const obj = st?.file_key && await env.DOCS.get(st.file_key);
    if (!obj) throw new HttpError(404, 'No file');
    return new Response(obj.body, { headers: { 'content-type': st.file_type || 'application/pdf', 'cache-control': 'private, no-store', 'content-disposition': 'inline' } });
  }
  if (p === '/wwcc/steps' && m === 'POST') {
    needManage();
    const multipart = (request.headers.get('content-type') || '').includes('multipart/form-data');
    const form = multipart ? await request.formData() : null;
    const b = form ? Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string')) : await request.json();
    if (b.clear === 'true') b.clear = true;
    const f = form?.get('file');
    const file = f && typeof f !== 'string' && f.size ? f : null;
    if (STEPS[b.step]?.needsFile && !b.clear && !file) throw new HttpError(400, 'Upload the Certificate of Interrogation from the Screening SA organisation portal');
    if (file && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) throw new HttpError(400, 'Upload a PDF or a photo (JPG or PNG)');
    if (file && file.size > 10 * 1024 * 1024) throw new HttpError(400, 'That file is over 10 MB');
    if (!STEPS[b.step]) throw new HttpError(400, 'Unknown step');
    await memInOrg(b.membershipId);
    if (b.clear) {
      await run(db, 'DELETE FROM wwcc_steps WHERE membership_id = ? AND step = ?', b.membershipId, b.step);
      await audit(db, person.id, 'wwcc_step_cleared', 'membership', b.membershipId, { orgId, step: b.step });
      return json({ ok: true });
    }
    const on = isDate(b.doneOn) ? b.doneOn : today;
    if (on > today) throw new HttpError(400, 'The date can’t be in the future');
    const note = String(b.note || '').trim().slice(0, 300) || null;
    if (b.step === 'qld_delinked' && !b.clear) {
      const mm = await first(db, 'SELECT person_id FROM memberships WHERE id = ?', b.membershipId);
      if (mm) await run(db, "UPDATE bluecard_links SET unlinked_on = ?, unlinked_by = ? WHERE org_id = ? AND person_id = ? AND unlinked_on IS NULL", today, person.id, orgId, mm.person_id);
    }
    let key = null;
    if (file) { key = `wwcc-steps/${orgId}/${b.membershipId}/${b.step}-${newId()}.${{ 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[file.type]}`; await env.DOCS.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } }); }
    const sv = STEPS[b.step].svCheck ? (file ? 'pending' : undefined) : null;
    if (STEPS[b.step].svCheck && !file) throw new HttpError(400, 'Upload the Certificate of Interrogation so SportsVIA can check it');
    await run(db, `INSERT INTO wwcc_steps (membership_id, step, done_on, done_by, note, file_key, file_type, file_name, sv_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (membership_id, step) DO UPDATE SET done_on = excluded.done_on, done_by = excluded.done_by, note = excluded.note,
        sv_status = excluded.sv_status, sv_by = NULL, sv_at = NULL, sv_note = NULL,
        file_key = COALESCE(excluded.file_key, wwcc_steps.file_key), file_type = COALESCE(excluded.file_type, wwcc_steps.file_type), file_name = COALESCE(excluded.file_name, wwcc_steps.file_name)`,
      b.membershipId, b.step, on, person.id, note, key, file ? file.type : null, file ? String(file.name || 'certificate').slice(0, 120) : null, sv);
    await audit(db, person.id, 'wwcc_step_done', 'membership', b.membershipId, { orgId, step: b.step, on });
    return json({ ok: true });
  }

  // South Australia: record (or undo) that the organisation is registered with the Screening Unit and has its organisation portal
  if (p === '/wwcc/sa-portal' && m === 'POST') {
    needManage();
    if (scope !== null) throw new HttpError(403, 'Only organisation admins can record this');
    const b = await request.json().catch(() => ({}));
    if (b.clear) {
      await run(db, 'UPDATE organisations SET sa_portal_on = NULL, sa_portal_by = NULL, sa_portal_ref = NULL WHERE id = ?', orgId);
      await audit(db, person.id, 'sa_portal_cleared', 'organisation', orgId, {});
      return json({ ok: true });
    }
    const on = isDate(b.on) ? b.on : today;
    if (on > today) throw new HttpError(400, 'The date can’t be in the future');
    const ref = String(b.ref || '').trim().slice(0, 60) || null;
    await run(db, 'UPDATE organisations SET sa_portal_on = ?, sa_portal_by = ?, sa_portal_ref = ? WHERE id = ?', on, person.id, ref, orgId);
    await audit(db, person.id, 'sa_portal_set_up', 'organisation', orgId, { on, ref });
    return json({ ok: true });
  }

  // Exemptions register
  if (p === '/wwcc/exemptions' && m === 'POST') {
    needManage();
    const b = await request.json();
    await memInOrg(b.membershipId);
    if (!REASON_WORD[b.reason]) throw new HttpError(400, 'Choose the reason for the exemption');
    const note = String(b.note || '').trim().slice(0, 500) || null;
    if (b.reason === 'other' && !note) throw new HttpError(400, 'Say which exemption applies');
    const start = isDate(b.startDate) ? b.startDate : today;
    const end = b.endDate ? String(b.endDate) : null;
    if (end && (!isDate(end) || end < start)) throw new HttpError(400, 'The end date must be after the start date');
    const state = b.state && STATES.includes(b.state) ? b.state : null;
    const id = newId();
    await run(db, 'INSERT INTO wwcc_exemptions (id, org_id, membership_id, reason, state, start_date, end_date, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, orgId, b.membershipId, b.reason, state, start, end, note, person.id);
    await audit(db, person.id, 'wwcc_exemption_added', 'membership', b.membershipId, { orgId, id, reason: b.reason, state, start, end });
    return json({ id }, 201);
  }
  let match;
  if ((match = p.match(/^\/wwcc\/exemptions\/([^/]+)\/remove$/)) && m === 'POST') {
    needManage();
    const e = await first(db, 'SELECT * FROM wwcc_exemptions WHERE id = ? AND org_id = ? AND removed_at IS NULL', match[1], orgId);
    if (!e) throw new HttpError(404, 'Not found');
    await memInOrg(e.membership_id);
    // Kept as history: the register shows who relied on an exemption and when
    await run(db, "UPDATE wwcc_exemptions SET removed_at = datetime('now'), removed_by = ?, end_date = COALESCE(end_date, ?) WHERE id = ?", person.id, today, e.id);
    await audit(db, person.id, 'wwcc_exemption_removed', 'membership', e.membership_id, { orgId, id: e.id });
    return json({ ok: true });
  }

  // Exemption requests from staff: view the proof, approve into the register, or decline
  if ((match = p.match(/^\/wwcc\/exemption-requests\/([^/]+)(\/file|\/approve|\/decline)$/))) {
    const r = await first(db, 'SELECT * FROM wwcc_exemption_requests WHERE id = ? AND org_id = ?', match[1], orgId);
    if (!r) throw new HttpError(404, 'Not found');
    await memInOrg(r.membership_id);
    if (match[2] === '/file' && m === 'GET') {
      const obj = r.file_key && await env.DOCS.get(r.file_key);
      if (!obj) throw new HttpError(404, 'No file');
      return new Response(obj.body, { headers: { 'content-type': r.file_type || 'application/octet-stream', 'cache-control': 'private, no-store', 'content-disposition': 'inline' } });
    }
    if (m !== 'POST') return null;
    needManage();
    if (r.status !== 'pending') throw new HttpError(409, 'This request has already been decided');
    const b = await request.json().catch(() => ({}));
    const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', orgId);
    const x = exemptionByKey(r.kind);
    if (match[2] === '/approve') {
      const end = b.endDate ? String(b.endDate) : r.end_date;
      if (end && (!isDate(end) || end < today)) throw new HttpError(400, 'The end date must be today or later');
      const id = newId();
      const note = [x?.label || null, r.number ? `${x?.number || 'Number'}: ${r.number}` : null, r.details || null, 'Requested in their passport'].filter(Boolean).join(' · ').slice(0, 500);
      await run(db, 'INSERT INTO wwcc_exemptions (id, org_id, membership_id, reason, state, start_date, end_date, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, orgId, r.membership_id, r.reason, r.state, today, end || null, note, person.id);
      await run(db, "UPDATE wwcc_exemption_requests SET status = 'approved', decided_by = ?, decided_at = datetime('now'), exemption_id = ?, end_date = ? WHERE id = ?", person.id, id, end || null, r.id);
      await audit(db, person.id, 'wwcc_exemption_request_approved', 'membership', r.membership_id, { orgId, id: r.id, exemptionId: id, reason: r.reason, state: r.state });
      await notify(db, [{ personId: r.person_id, kind: 'wwcc_exemption', tone: 'ok', title: `${org?.name || 'Your organisation'} approved your exemption`, body: `${x?.label || 'Working with Children Check exemption'} (${r.state}).`, link: '/#/' }]);
      return json({ ok: true, exemptionId: id });
    }
    const why = String(b.reason || '').trim().slice(0, 300);
    if (!why) throw new HttpError(400, 'Say why, so they know what to do instead');
    await run(db, "UPDATE wwcc_exemption_requests SET status = 'declined', decided_by = ?, decided_at = datetime('now'), decline_reason = ? WHERE id = ?", person.id, why, r.id);
    await audit(db, person.id, 'wwcc_exemption_request_declined', 'membership', r.membership_id, { orgId, id: r.id });
    await notify(db, [{ personId: r.person_id, kind: 'wwcc_exemption', tone: 'bad', title: `${org?.name || 'Your organisation'} didn’t accept your exemption`, body: `${why} You’ll need a ${r.state} Working with Children Check.`, link: '/#/' }]);
    return json({ ok: true });
  }

  // ACT: staff list for Access Canberra, as a spreadsheet file
  if (p === '/wwcc/act.csv' && m === 'GET') {
    const { act } = await wwccOverview(db, { orgId, scope, today });
    const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', orgId);
    const rows = [['Name', 'Date of birth', 'WWVP registration number', 'Expiry', 'Email', 'Checked by SportsVIA'],
      ...act.map((a) => [a.name, a.dateOfBirth ? a.dateOfBirth.split('-').reverse().join('/') : 'Not added yet', a.registration || 'Not added yet', a.expiry || '', a.email, a.checked ? 'Yes' : 'No'])];
    await audit(db, person.id, 'wwcc_act_list', 'organisation', orgId, { people: act.length });
    const note = downloadNote({ by: `${person.given_name || ''} ${person.family_name || ''}`.trim(), email: person.email, org: org?.name });
    return new Response('﻿' + [...note, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n'), { headers: {
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="${(org?.name || 'Staff').replace(/[^\w\s-]/g, '')} ACT WWVP staff list ${today}.csv"` } });
  }
  return null;
}


// ---------------------------------------------------------------- staff side
// The passport asks for an exemption in a state; it goes to every organisation where they hold a role
// there that needs a Working with Children Check.
const FILE_TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
export async function myExemptionRequests(db, personId) {
  const rows = await all(db, `SELECT r.*, o.name AS org_name FROM wwcc_exemption_requests r JOIN organisations o ON o.id = r.org_id
    WHERE r.person_id = ? AND (r.status = 'pending' OR r.decided_at >= datetime('now', '-60 days')) ORDER BY r.created_at DESC LIMIT 50`, personId);
  return rows.map((r) => ({ id: r.id, orgName: r.org_name, state: r.state, kind: r.kind, label: exemptionByKey(r.kind)?.label || r.reason, status: r.status,
    declineReason: r.decline_reason, createdAt: r.created_at, decidedAt: r.decided_at }));
}
export async function personExemptionApi(request, env, person, p) {
  const db = env.DB, m = request.method, today = todayBrisbane();
  if (p === '/me/exemptions' && m === 'POST') {
    const form = await request.formData();
    const kind = String(form.get('kind') || '');
    const x = exemptionByKey(kind);
    const state = Object.keys(EXEMPTIONS).find((st) => EXEMPTIONS[st].some((e) => e.key === kind));
    if (!x || !state) throw new HttpError(400, 'Choose which exemption applies to you');
    // Their roles in that state that need a Working with Children Check
    const appts = await all(db, `SELECT a.membership_id, a.org_id, a.unit_id,
        (SELECT group_concat(pr.rule, ' ') FROM position_requirements pr WHERE pr.position_id = a.position_id AND pr.level = 'mandatory') AS reqs,
        CASE COALESCE(u.effective_state, o.address_state) WHEN 'CX' THEN 'WA' WHEN 'CC' THEN 'WA' WHEN 'JBT' THEN 'ACT' ELSE COALESCE(u.effective_state, o.address_state) END AS state
      FROM appointments a JOIN memberships ms ON ms.id = a.membership_id JOIN organisations o ON o.id = a.org_id LEFT JOIN org_units u ON u.id = a.unit_id
      WHERE a.person_id = ? AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)`, person.id, today);
    const here = appts.filter((a) => a.state === state && /wwcc/.test(a.reqs || ''));
    if (!here.length) throw new HttpError(400, `None of your roles in ${state} need a Working with Children Check`);
    const paid = here.some((a) => /wwcc_paid/.test(a.reqs || '') && !/wwcc_volunteer/.test(a.reqs || ''));
    const age = ageOn(person.date_of_birth, today);
    if (!offeredExemptions(state, { age, paid }).some((e) => e.key === kind)) throw new HttpError(400, x.under && age !== null && age >= x.under ? `This exemption is only for people under ${x.under}` : 'This exemption doesn’t cover paid roles');
    const details = String(form.get('details') || '').trim().slice(0, 500) || null;
    const number = String(form.get('number') || '').trim().slice(0, 60) || null;
    if (x.number && x.proof === 'required' && !number) throw new HttpError(400, `Please enter your ${x.number.toLowerCase()}`);
    const end = form.get('endDate') ? String(form.get('endDate')) : null;
    if (end && (!isDate(end) || end < today)) throw new HttpError(400, 'The end date must be today or later');
    const f = form.get('file');
    const file = f && typeof f !== 'string' && f.size ? f : null;
    if (file && !FILE_TYPES[file.type]) throw new HttpError(400, 'Upload a PDF or a photo (JPG or PNG)');
    if (file && file.size > 10 * 1024 * 1024) throw new HttpError(400, 'That file is over 10 MB');
    if (x.proof === 'required' && !file) throw new HttpError(400, 'Please attach a photo or PDF of it');
    const mems = [...new Set(here.map((a) => a.membership_id))];
    const bytes = file ? await file.arrayBuffer() : null;
    const ids = [];
    for (const mid of mems) {
      const orgId = here.find((a) => a.membership_id === mid).org_id;
      // One open request per state and organisation: a new one replaces it
      await run(db, "UPDATE wwcc_exemption_requests SET status = 'withdrawn' WHERE membership_id = ? AND state = ? AND status = 'pending'", mid, state);
      const id = newId();
      let key = null;
      if (bytes) { key = `exemptions/${orgId}/${id}.${FILE_TYPES[file.type]}`; await env.DOCS.put(key, bytes, { httpMetadata: { contentType: file.type } }); }
      await run(db, `INSERT INTO wwcc_exemption_requests (id, org_id, membership_id, person_id, state, kind, reason, details, number, end_date, file_key, file_type, file_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, orgId, mid, person.id, state, kind, x.reason, details, number, end, key, file ? file.type : null, file ? String(file.name || '').slice(0, 120) : null);
      await audit(db, person.id, 'wwcc_exemption_requested', 'membership', mid, { orgId, id, kind, state });
      // Tell the admins who look after them
      const units = await loadUnits(db, orgId);
      const theirUnits = here.filter((a) => a.membership_id === mid).map((a) => a.unit_id).filter(Boolean);
      const admins = (await all(db, "SELECT person_id, unit_id FROM org_users WHERE org_id = ? AND role IN ('owner','admin')", orgId))
        .filter((u) => !u.unit_id || theirUnits.some((t) => subtree(units, u.unit_id).has(t)));
      const name = `${person.given_name || ''} ${person.family_name || ''}`.trim() || person.email;
      await notify(db, admins.map((u) => ({ personId: u.person_id, audience: 'org', orgId, kind: 'wwcc_exemption', tone: 'warn',
        title: `${name} asked for a Working with Children exemption`, body: `${x.label} (${state}). Approve or decline it on the Working with Children page.`, link: `/org/?org=${encodeURIComponent(orgId)}#/wwcc` })));
      ids.push(id);
    }
    return json({ ok: true, ids, organisations: mems.length }, 201);
  }
  let match;
  if ((match = p.match(/^\/me\/exemptions\/([^/]+)\/withdraw$/)) && m === 'POST') {
    const r = await first(db, "SELECT * FROM wwcc_exemption_requests WHERE id = ? AND person_id = ? AND status = 'pending'", match[1], person.id);
    if (!r) throw new HttpError(404, 'Not found');
    await run(db, "UPDATE wwcc_exemption_requests SET status = 'withdrawn' WHERE id = ?", r.id);
    return json({ ok: true });
  }
  return null;
}


// ------------------------------------------------------------ Control Centre: checking South Australian certificates
// Organisations upload the Certificate of Interrogation; SportsVIA checks it against the person's SRN, name and date of birth.
export async function adminSaCertificatesApi({ request, env, person, p, m }) {
  const db = env.DB;
  if (p === '/admin/sa-certificates' && m === 'GET') {
    const rows = await all(db, `SELECT s.membership_id, s.done_on, s.file_name, s.sv_status, s.sv_at, s.sv_note, s.note, mem.person_id, mem.org_id, o.name AS org_name,
        pe.given_name, pe.family_name, pe.email, pe.date_of_birth, pe.public_id, d.given_name AS by_given, d.family_name AS by_family, v.given_name AS sv_given, v.family_name AS sv_family
      FROM wwcc_steps s JOIN memberships mem ON mem.id = s.membership_id JOIN organisations o ON o.id = mem.org_id JOIN people pe ON pe.id = mem.person_id
      LEFT JOIN people d ON d.id = s.done_by LEFT JOIN people v ON v.id = s.sv_by
      WHERE s.step = 'sa_verified' AND s.sv_status IS NOT NULL ORDER BY CASE s.sv_status WHEN 'pending' THEN 0 ELSE 1 END, COALESCE(s.sv_at, s.done_on) DESC LIMIT 150`);
    const ids = [...new Set(rows.map((r) => r.person_id))];
    const recs = ids.length ? await all(db, `SELECT person_id, licence_number, card_type, issue_date, expiry_date, status FROM qualification_records
      WHERE qual_type_id IN ('wwcc_paid_sa','wwcc_volunteer_sa') AND status IN ('verified','provisional','submitted') AND person_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at DESC`, ...ids) : [];
    const name = (g, f) => `${g || ''} ${f || ''}`.trim();
    return json(rows.map((r) => ({ membershipId: r.membership_id, status: r.sv_status, uploadedOn: r.done_on, fileName: r.file_name, orgName: r.org_name, orgNote: r.note,
      uploadedBy: name(r.by_given, r.by_family), checkedBy: name(r.sv_given, r.sv_family) || null, checkedAt: r.sv_at, reason: r.sv_note,
      person: { name: name(r.given_name, r.family_name) || r.email, email: r.email, dateOfBirth: r.date_of_birth, publicId: r.public_id },
      srn: recs.find((x) => x.person_id === r.person_id) || null })));
  }
  let mm;
  if ((mm = p.match(/^\/admin\/sa-certificates\/([^/]+)\/file$/)) && m === 'GET') {
    const s = await first(db, "SELECT file_key, file_type, file_name FROM wwcc_steps WHERE membership_id = ? AND step = 'sa_verified'", mm[1]);
    const obj = s?.file_key && await env.DOCS.get(s.file_key);
    if (!obj) throw new HttpError(404, 'No certificate uploaded');
    await audit(db, person.id, 'sa_certificate_viewed', 'membership', mm[1], {});
    return new Response(obj.body, { headers: { 'content-type': s.file_type || 'application/octet-stream', 'content-disposition': `inline; filename="${String(s.file_name || 'certificate').replace(/["\\\r\n]/g, '')}"`, 'cache-control': 'no-store' } });
  }
  if ((mm = p.match(/^\/admin\/sa-certificates\/([^/]+)\/decide$/)) && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (!['verified', 'rejected'].includes(b.decision)) throw new HttpError(400, 'Choose verify or not accepted');
    const reason = String(b.reason || '').trim().slice(0, 300);
    if (b.decision === 'rejected' && !reason) throw new HttpError(400, 'Say why it can’t be accepted, so the organisation can fix it');
    const s = await first(db, `SELECT s.*, mem.org_id, mem.person_id, pe.given_name, pe.family_name FROM wwcc_steps s JOIN memberships mem ON mem.id = s.membership_id JOIN people pe ON pe.id = mem.person_id
      WHERE s.membership_id = ? AND s.step = 'sa_verified'`, mm[1]);
    if (!s || !s.sv_status) throw new HttpError(404, 'Certificate not found');
    await run(db, "UPDATE wwcc_steps SET sv_status = ?, sv_by = ?, sv_at = datetime('now'), sv_note = ? WHERE membership_id = ? AND step = 'sa_verified'", b.decision, person.id, reason || null, mm[1]);
    await audit(db, person.id, b.decision === 'verified' ? 'sa_certificate_verified' : 'sa_certificate_rejected', 'membership', mm[1], { orgId: s.org_id, reason: reason || undefined });
    if (b.decision === 'rejected') {
      const admins = await all(db, "SELECT person_id FROM org_users WHERE org_id = ? AND role IN ('owner','admin')", s.org_id);
      const who = `${s.given_name || ''} ${s.family_name || ''}`.trim() || 'someone';
      await notify(db, admins.map((a) => ({ personId: a.person_id, audience: 'org', orgId: s.org_id, kind: 'sa_certificate_rejected', tone: 'bad',
        title: `SportsVIA couldn’t accept ${who}’s SA certificate`, body: reason, link: '/org/#/wwcc' })));
    }
    return json({ ok: true });
  }
  return null;
}
