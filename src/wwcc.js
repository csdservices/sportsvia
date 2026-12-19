// State Working with Children Check obligations for organisations, and the exemptions register.
// See the WWCC national rules register (project doc) for the rules these follow.
//  VIC: record each person in WWC Connect within 7 days (workers) or 21 days (volunteers) of starting
//  TAS: add the organisation to the person's RWVP within 10 working days of starting; remove it within 10 working days of leaving
//  NT: check the Ochre Card is valid (Territory Services validity checker) before they start; starting on an
//      application alone isn't allowed: the organisation applies to SAFE NT for a short-term exemption
//  NSW: verify the check with the Office of the Children's Guardian before they start
//  ACT: confirm the registration is current with Access Canberra (wwvp@act.gov.au) before they start, and that its
//       type and conditions allow the role; email Access Canberra the staff list (name, date of birth, registration number, expiry)
//  Everywhere: a separate register of people relying on an exemption (Queensland law requires one)
import { json, HttpError, newId, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';

export const STEPS = {
  vic_connect: { state: 'VIC', word: 'Record in WWC Connect', done: 'Recorded in WWC Connect' },
  tas_added: { state: 'TAS', word: 'Add your organisation to their RWVP', done: 'Added to their RWVP' },
  tas_removed: { state: 'TAS', word: 'Remove your organisation from their RWVP', done: 'Removed from their RWVP' },
  nsw_verified: { state: 'NSW', word: 'Verify their check with the Office of the Children’s Guardian', done: 'Verified with the OCG' },
  nt_checked: { state: 'NT', word: 'Check their Ochre Card is valid on Territory Services', done: 'Checked on Territory Services' },
  act_verified: { state: 'ACT', word: 'Confirm their WWVP registration with Access Canberra', done: 'Confirmed with Access Canberra' },
};
export const REASONS = [
  ['parent_volunteer', 'Parent volunteering in their own child’s activity'],
  ['young', 'Under the age that needs a check'],
  ['short_term', 'Short-term work, within the state’s day limit'],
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
      if (s) done.push({ step, word: STEPS[step].done, on: s.done_on, note: s.note });
      else due.push({ step, word: STEPS[step].word, dueBy, overdue: today > dueBy, ...extra });
    };
    if (states.includes('VIC')) { const st = startIn('VIC'); const paid = paidIn('VIC'); need('vic_connect', addDays(st, paid ? 7 : 21), { why: `Within ${paid ? 7 : 21} days of starting (${paid ? 'worker' : 'volunteer'})` }); }
    if (states.includes('TAS')) need('tas_added', addWorkingDays(startIn('TAS'), 10), { why: 'Within 10 working days of starting' });
    if (states.includes('NSW')) need('nsw_verified', startIn('NSW'), { why: 'Before they start' });
    if (states.includes('NT')) need('nt_checked', startIn('NT'), { why: 'Before they start, unless SAFE NT has given you a short-term exemption for them' });
    if (states.includes('ACT')) need('act_verified', startIn('ACT'), { why: 'Before they start: email wwvp@act.gov.au, and check its type and conditions suit the role' });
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

  const dueCount = people.reduce((n, p) => n + p.due.length, 0), overdue = people.reduce((n, p) => n + p.due.filter((d) => d.overdue).length, 0);
  return { people, exemptions, act, reasons: REASONS, states: STATES, dueCount, overdue };
}

export async function orgWwccApi(ctx) {
  const { request, env, person, orgId, p, canManage, scope } = ctx;
  if (!/^\/wwcc(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method, today = todayBrisbane();
  const needManage = () => { if (!canManage) throw new HttpError(403, 'Only admins can change this'); };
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
  if (p === '/wwcc/steps' && m === 'POST') {
    needManage();
    const b = await request.json();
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
    await run(db, `INSERT INTO wwcc_steps (membership_id, step, done_on, done_by, note) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (membership_id, step) DO UPDATE SET done_on = excluded.done_on, done_by = excluded.done_by, note = excluded.note`, b.membershipId, b.step, on, person.id, note);
    await audit(db, person.id, 'wwcc_step_done', 'membership', b.membershipId, { orgId, step: b.step, on });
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

  // ACT: staff list for Access Canberra, as a spreadsheet file
  if (p === '/wwcc/act.csv' && m === 'GET') {
    const { act } = await wwccOverview(db, { orgId, scope, today });
    const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', orgId);
    const rows = [['Name', 'Date of birth', 'WWVP registration number', 'Expiry', 'Email', 'Checked by SportsVIA'],
      ...act.map((a) => [a.name, a.dateOfBirth ? a.dateOfBirth.split('-').reverse().join('/') : 'Not added yet', a.registration || 'Not added yet', a.expiry || '', a.email, a.checked ? 'Yes' : 'No'])];
    await audit(db, person.id, 'wwcc_act_list', 'organisation', orgId, { people: act.length });
    return new Response('﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), { headers: {
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="${(org?.name || 'Staff').replace(/[^\w\s-]/g, '')} ACT WWVP staff list ${today}.csv"` } });
  }
  return null;
}
