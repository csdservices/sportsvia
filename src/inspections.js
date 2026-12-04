// Site inspections: an organisation sets up equipment (a photo, a place, a checklist and how
// often it's checked), and says who's responsible: roles, named people, or everyone there.
// Those staff see the check in their passport each day / week / month, answer the checklist
// and submit. Any answer that isn't the right one flags the inspection to the organisation.
import { json, HttpError, newId, todayBrisbane, parseJSON } from './util.js';
import { all, first, run, audit } from './data.js';
import { loadUnits, subtree, unitPath } from './structure.js';
import { notify } from './notify.js';

export const FREQUENCIES = ['daily', 'weekly', 'monthly'];
const MAX_PHOTO = 2 * 1024 * 1024;

// ---------------------------------------------------------------- periods (Brisbane dates)
const addDaysISO = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const mondayOf = (d) => { const wd = (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; return addDaysISO(d, -wd); };
export function periodKey(frequency, day = todayBrisbane()) {
  if (frequency === 'daily') return day;
  if (frequency === 'weekly') return 'W' + mondayOf(day);
  return day.slice(0, 7);
}
export function previousPeriodKey(frequency, day = todayBrisbane()) {
  if (frequency === 'daily') return addDaysISO(day, -1);
  if (frequency === 'weekly') return 'W' + addDaysISO(mondayOf(day), -7);
  const [y, m] = day.slice(0, 7).split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
// When the current period started (to tell whether the previous one counts as missed)
function periodStart(frequency, day = todayBrisbane()) {
  if (frequency === 'daily') return day;
  if (frequency === 'weekly') return mondayOf(day);
  return day.slice(0, 7) + '-01';
}
export const dueLabel = (f) => ({ daily: 'Due today', weekly: 'Due this week', monthly: 'Due this month' }[f]);
const FREQ_WORD = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };

// ---------------------------------------------------------------- shapes
function cleanQuestions(list) {
  const out = [];
  for (const q of Array.isArray(list) ? list : []) {
    const text = String(q?.text || '').trim().slice(0, 200);
    if (!text) continue;
    const kind = q.kind === 'text' ? 'text' : 'yesno';
    out.push({ id: String(q.id || newId()).slice(0, 40), text, kind, ...(kind === 'yesno' ? { good: q.good === 'no' ? 'no' : 'yes' } : {}) });
  }
  return out.slice(0, 30);
}
const photoUrlOrg = (orgId, e) => (e.photo_key ? `/api/org/${encodeURIComponent(orgId)}/equipment/${e.id}/photo?v=${e.photo_version}` : null);
const photoUrlMe = (e) => (e.photo_key ? `/api/me/checks/${e.id}/photo?v=${e.photo_version}` : null);
const personName = (r) => `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email || 'Someone';

// Who an item of equipment is for: named people, people in the chosen roles (at its place or
// above/below it), or, when nothing is chosen, everyone with a role there.
export function isAssigned(e, units, membershipId, appts) {
  const people = parseJSON(e.assign_people, []) || [], positions = parseJSON(e.assign_positions, []) || [];
  if (people.includes(membershipId)) return true;
  const place = e.unit_id ? subtree(units, e.unit_id) : null;
  const atPlace = (a) => !place || !a.unit_id || place.has(a.unit_id);
  if (!people.length && !positions.length) return appts.some(atPlace);
  return appts.some((a) => positions.includes(a.position_id) && atPlace(a));
}

// ---------------------------------------------------------------- staff side (the passport)
// Every check this person is responsible for, with whether it's been done this period
export async function checksFor(db, personId, day = todayBrisbane()) {
  // Only links where the organisation has site inspections switched on for this person
  const mems = await all(db, `SELECT ms.id, ms.org_id, o.name AS org_name FROM memberships ms JOIN organisations o ON o.id = ms.org_id
    WHERE ms.person_id = ? AND ms.status = 'active' AND ms.inspections_enabled = 1 AND (o.account_status IS NULL OR o.account_status != 'closed')`, personId);
  if (!mems.length) return [];
  const orgIds = [...new Set(mems.map((m) => m.org_id))];
  const marks = orgIds.map(() => '?').join(',');
  const [eqs, appts] = await Promise.all([
    all(db, `SELECT * FROM equipment WHERE org_id IN (${marks}) AND archived_at IS NULL ORDER BY name`, ...orgIds),
    all(db, `SELECT membership_id, position_id, unit_id, org_id FROM appointments WHERE person_id = ? AND (end_date IS NULL OR end_date > ?)`, personId, day),
  ]);
  if (!eqs.length) return [];
  const unitsBy = {};
  for (const id of orgIds) unitsBy[id] = await loadUnits(db, id);
  // (someone with two links to the same organisation still gets each check once)
  const mine = eqs.filter((e) => mems.some((m) => m.org_id === e.org_id && isAssigned(e, unitsBy[e.org_id], m.id, appts.filter((a) => a.membership_id === m.id))));
  if (!mine.length) return [];
  const done = await all(db, `SELECT i.equipment_id, i.period, i.flags, i.submitted_at, pe.given_name, pe.family_name, pe.email, i.person_id
    FROM inspections i LEFT JOIN people pe ON pe.id = i.person_id WHERE i.equipment_id IN (${mine.map(() => '?').join(',')}) ORDER BY i.submitted_at DESC`, ...mine.map((e) => e.id));
  return mine.map((e) => {
    const d = done.find((x) => x.equipment_id === e.id && x.period === periodKey(e.frequency, day));
    const org = mems.find((m) => m.org_id === e.org_id);
    return { id: e.id, orgId: e.org_id, orgName: org.org_name, name: e.name, place: e.unit_id ? unitPath(unitsBy[e.org_id], e.unit_id) : null, location: e.location || null,
      frequency: e.frequency, due: dueLabel(e.frequency), questionCount: (parseJSON(e.questions, []) || []).length, photoUrl: photoUrlMe(e),
      done: d ? { at: d.submitted_at, by: d.person_id === personId ? 'You' : personName(d), flags: d.flags } : null };
  });
}

export async function personChecksApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  if (p === '/me/checks' && m === 'GET') return json(await checksFor(db, person.id));
  const match = p.match(/^\/me\/checks\/([^/]+)(\/photo)?$/);
  if (!match) return null;
  const list = await checksFor(db, person.id);
  const item = list.find((c) => c.id === match[1]);
  if (!item) throw new HttpError(404, 'This check isn’t one of yours');
  const e = await first(db, 'SELECT * FROM equipment WHERE id = ?', item.id);
  if (match[2] && m === 'GET') {
    const obj = e.photo_key && await env.DOCS.get(e.photo_key);
    if (!obj) throw new HttpError(404, 'No photo');
    return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
  }
  if (!match[2] && m === 'GET') return json({ ...item, questions: parseJSON(e.questions, []) || [] });
  if (!match[2] && m === 'POST') {
    const form = await request.formData();
    const given = parseJSON(form.get('answers'), {}) || {};
    const questions = parseJSON(e.questions, []) || [];
    const answers = questions.map((q) => {
      const a = q.kind === 'text' ? String(given[q.id] ?? '').trim().slice(0, 500) : given[q.id] === 'yes' || given[q.id] === 'no' ? given[q.id] : null;
      if (q.kind === 'yesno' && !a) throw new HttpError(400, `Please answer: ${q.text}`);
      return { q: q.text, kind: q.kind, ...(q.kind === 'yesno' ? { good: q.good, ok: a === q.good } : { ok: true }), a };
    });
    const flags = answers.filter((a) => !a.ok).length;
    const note = String(form.get('note') || '').trim().slice(0, 1000) || null;
    if (flags && !note) throw new HttpError(400, 'Please say what’s wrong, so it can be fixed');
    const id = newId();
    let photoKey = null;
    const f = form.get('file');
    if (f && typeof f !== 'string' && f.size) {
      if (f.type !== 'image/jpeg' || f.size > MAX_PHOTO) throw new HttpError(400, 'Please add the photo again');
      photoKey = `inspections/${e.org_id}/${id}.jpg`;
      await env.DOCS.put(photoKey, await f.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
    }
    await run(db, 'INSERT INTO inspections (id, org_id, equipment_id, period, person_id, answers, flags, note, photo_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, e.org_id, e.id, periodKey(e.frequency), person.id, JSON.stringify(answers), flags, note, photoKey);
    await audit(db, person.id, 'inspection_submitted', 'equipment', e.id, { orgId: e.org_id, inspectionId: id, flags });
    if (flags) {
      // Tell the organisation's admins who look after this place
      const units = await loadUnits(db, e.org_id);
      const admins = (await all(db, "SELECT person_id, unit_id FROM org_users WHERE org_id = ? AND role IN ('owner','admin')", e.org_id))
        .filter((a) => !a.unit_id || (e.unit_id && subtree(units, a.unit_id).has(e.unit_id)));
      const bad = answers.filter((a) => !a.ok).map((a) => a.q);
      await notify(db, admins.map((a) => ({ personId: a.person_id, audience: 'org', orgId: e.org_id, kind: 'inspection_flag', tone: 'bad',
        title: `Problem found: ${e.name}`, body: `${personName(person)}: ${bad.slice(0, 2).join(' · ')}${bad.length > 2 ? ` and ${bad.length - 2} more` : ''}. “${note}”`,
        link: `/org/?org=${encodeURIComponent(e.org_id)}#/inspections?i=${id}` })));
    }
    return json({ ok: true, id, flags }, 201);
  }
  return null;
}

// ---------------------------------------------------------------- organisation side (the portal)
// ctx: { request, env, person, orgId, p, canManage, scope (Set of unit ids or null), support }
export async function orgInspectionsApi(ctx) {
  const { request, env, person, orgId, p, canManage, scope } = ctx;
  if (!/^\/(equipment|inspections)(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method, day = todayBrisbane();
  const needManage = () => { if (!canManage) throw new HttpError(403, 'Only admins can change equipment'); };
  const visible = (e) => (scope === null ? true : !!e.unit_id && scope.has(e.unit_id));
  const units = await loadUnits(db, orgId);
  const getEq = async (id) => {
    const e = await first(db, 'SELECT * FROM equipment WHERE id = ? AND org_id = ?', id, orgId);
    if (!e || !visible(e)) throw new HttpError(404, 'Not found');
    return e;
  };
  const shapeInspection = (i) => ({ id: i.id, equipmentId: i.equipment_id, equipmentName: i.equipment_name, period: i.period, at: i.submitted_at, by: personName(i),
    flags: i.flags, note: i.note, resolved: i.resolved_at ? { at: i.resolved_at, note: i.resolve_note } : null });

  // Everything on the Inspections page in one go
  if (p === '/equipment' && m === 'GET') {
    const eqs = (await all(db, 'SELECT * FROM equipment WHERE org_id = ? AND archived_at IS NULL ORDER BY name', orgId)).filter(visible);
    const ids = eqs.map((e) => e.id);
    const recent = ids.length ? await all(db, `SELECT i.*, e.name AS equipment_name, pe.given_name, pe.family_name, pe.email FROM inspections i
      JOIN equipment e ON e.id = i.equipment_id LEFT JOIN people pe ON pe.id = i.person_id
      WHERE i.org_id = ? AND (i.submitted_at > datetime('now', '-62 days') OR (i.flags > 0 AND i.resolved_at IS NULL)) ORDER BY i.submitted_at DESC LIMIT 400`, orgId) : [];
    const mine = recent.filter((i) => ids.includes(i.equipment_id));
    const [positions, people] = await Promise.all([
      all(db, 'SELECT id, name FROM positions WHERE org_id = ? AND active = 1 ORDER BY name', orgId),
      all(db, `SELECT ms.id, pe.given_name, pe.family_name, pe.email FROM memberships ms JOIN people pe ON pe.id = ms.person_id WHERE ms.org_id = ? AND ms.status = 'active' ORDER BY pe.given_name, pe.family_name`, orgId),
    ]);
    const equipment = eqs.map((e) => {
      const cur = mine.find((i) => i.equipment_id === e.id && i.period === periodKey(e.frequency, day));
      const prev = mine.find((i) => i.equipment_id === e.id && i.period === previousPeriodKey(e.frequency, day));
      const last = mine.find((i) => i.equipment_id === e.id);
      const openFlag = mine.find((i) => i.equipment_id === e.id && i.flags > 0 && !i.resolved_at);
      const createdDay = new Date(Date.parse(e.created_at.replace(' ', 'T') + 'Z') + 10 * 3600e3).toISOString().slice(0, 10); // Brisbane date
      const existedLastPeriod = createdDay < periodStart(e.frequency, day);
      const status = openFlag ? 'problem' : cur ? 'done' : existedLastPeriod && !prev ? 'missed' : 'due';
      return { id: e.id, name: e.name, unitId: e.unit_id, place: e.unit_id ? unitPath(units, e.unit_id) : null, location: e.location, frequency: e.frequency,
        frequencyWord: FREQ_WORD[e.frequency], due: dueLabel(e.frequency), questions: parseJSON(e.questions, []) || [],
        positions: parseJSON(e.assign_positions, []) || [], people: parseJSON(e.assign_people, []) || [], photoUrl: photoUrlOrg(orgId, e), status, checked: !!cur,
        last: last ? { id: last.id, at: last.submitted_at, by: personName(last), flags: last.flags } : null, openFlagId: openFlag?.id || null };
    });
    return json({ today: day, equipment, recent: mine.slice(0, 40).map(shapeInspection),
      problems: mine.filter((i) => i.flags > 0 && !i.resolved_at).map(shapeInspection),
      positions, people: people.map((x) => ({ membershipId: x.id, name: personName(x) })) });
  }

  // Add or change a piece of equipment
  if (p === '/equipment' && m === 'POST') {
    needManage();
    const b = await request.json().catch(() => ({}));
    const name = String(b.name || '').trim().slice(0, 100);
    if (name.length < 2) throw new HttpError(400, 'Give the equipment a name');
    if (!FREQUENCIES.includes(b.frequency)) throw new HttpError(400, 'Choose how often it’s checked');
    const questions = cleanQuestions(b.questions);
    if (!questions.length) throw new HttpError(400, 'Add at least one question to the checklist');
    const unitId = b.unitId || null;
    if (unitId && !units.some((u) => u.id === unitId)) throw new HttpError(400, 'Choose a place');
    if (scope !== null && (!unitId || !scope.has(unitId))) throw new HttpError(403, 'Choose a place you look after');
    const positions = (Array.isArray(b.positions) ? b.positions : []).map(String).slice(0, 50);
    const people = (Array.isArray(b.people) ? b.people : []).map(String).slice(0, 200);
    const location = String(b.location || '').trim().slice(0, 120) || null;
    if (b.id) {
      const e = await getEq(b.id);
      await run(db, `UPDATE equipment SET name = ?, unit_id = ?, location = ?, frequency = ?, questions = ?, assign_positions = ?, assign_people = ?, updated_at = datetime('now') WHERE id = ?`,
        name, unitId, location, b.frequency, JSON.stringify(questions), JSON.stringify(positions), JSON.stringify(people), e.id);
      await audit(db, person.id, 'equipment_updated', 'equipment', e.id, { orgId, name });
      return json({ id: e.id });
    }
    const id = newId();
    await run(db, 'INSERT INTO equipment (id, org_id, unit_id, name, location, frequency, questions, assign_positions, assign_people, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, orgId, unitId, name, location, b.frequency, JSON.stringify(questions), JSON.stringify(positions), JSON.stringify(people), person.id);
    await audit(db, person.id, 'equipment_added', 'equipment', id, { orgId, name });
    return json({ id }, 201);
  }

  let match;
  if ((match = p.match(/^\/equipment\/([^/]+)\/photo$/))) {
    const e = await getEq(match[1]);
    if (m === 'GET') {
      const obj = e.photo_key && await env.DOCS.get(e.photo_key);
      if (!obj) throw new HttpError(404, 'No photo');
      return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
    }
    if (m === 'POST') {
      needManage();
      const f = (await request.formData()).get('file');
      if (!f || typeof f === 'string' || f.type !== 'image/jpeg' || f.size > MAX_PHOTO) throw new HttpError(400, 'Please choose a photo');
      const key = `equipment/${orgId}/${e.id}/${Date.now()}.jpg`;
      await env.DOCS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
      await run(db, 'UPDATE equipment SET photo_key = ?, photo_version = photo_version + 1 WHERE id = ?', key, e.id);
      if (e.photo_key) await env.DOCS.delete(e.photo_key).catch(() => {});
      return json({ ok: true, photoUrl: photoUrlOrg(orgId, { ...e, photo_key: key, photo_version: e.photo_version + 1 }) });
    }
  }
  if ((match = p.match(/^\/equipment\/([^/]+)\/archive$/)) && m === 'POST') {
    needManage();
    const e = await getEq(match[1]);
    await run(db, "UPDATE equipment SET archived_at = datetime('now') WHERE id = ?", e.id);
    await audit(db, person.id, 'equipment_removed', 'equipment', e.id, { orgId, name: e.name });
    return json({ ok: true });
  }
  if ((match = p.match(/^\/equipment\/([^/]+)\/history$/)) && m === 'GET') {
    const e = await getEq(match[1]);
    const rows = await all(db, `SELECT i.*, ? AS equipment_name, pe.given_name, pe.family_name, pe.email FROM inspections i LEFT JOIN people pe ON pe.id = i.person_id
      WHERE i.equipment_id = ? ORDER BY i.submitted_at DESC LIMIT 60`, e.name, e.id);
    return json(rows.map(shapeInspection));
  }

  // One inspection: the answers, the note, the photo; and marking a problem as fixed
  if ((match = p.match(/^\/inspections\/([^/]+)(\/photo|\/resolve)?$/))) {
    const i = await first(db, `SELECT i.*, e.name AS equipment_name, e.unit_id, e.photo_key AS eq_photo, e.photo_version, e.id AS eid, pe.given_name, pe.family_name, pe.email
      FROM inspections i JOIN equipment e ON e.id = i.equipment_id LEFT JOIN people pe ON pe.id = i.person_id WHERE i.id = ? AND i.org_id = ?`, match[1], orgId);
    if (!i || !visible(i)) throw new HttpError(404, 'Not found');
    if (match[2] === '/photo' && m === 'GET') {
      const obj = i.photo_key && await env.DOCS.get(i.photo_key);
      if (!obj) throw new HttpError(404, 'No photo');
      return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
    }
    if (match[2] === '/resolve' && m === 'POST') {
      needManage();
      const b = await request.json().catch(() => ({}));
      const note = String(b.note || '').trim().slice(0, 500) || null;
      await run(db, "UPDATE inspections SET resolved_at = datetime('now'), resolved_by = ?, resolve_note = ? WHERE id = ?", person.id, note, i.id);
      await audit(db, person.id, 'inspection_resolved', 'inspection', i.id, { orgId, note });
      return json({ ok: true });
    }
    if (!match[2] && m === 'GET') {
      const resolver = i.resolved_by ? await first(db, 'SELECT given_name, family_name, email FROM people WHERE id = ?', i.resolved_by) : null;
      return json({ ...shapeInspection(i), place: i.unit_id ? unitPath(units, i.unit_id) : null, answers: parseJSON(i.answers, []) || [],
        photoUrl: i.photo_key ? `/api/org/${encodeURIComponent(orgId)}/inspections/${i.id}/photo` : null,
        equipmentPhotoUrl: photoUrlOrg(orgId, { id: i.eid, photo_key: i.eq_photo, photo_version: i.photo_version }),
        resolved: i.resolved_at ? { at: i.resolved_at, note: i.resolve_note, by: resolver ? personName(resolver) : null } : null });
    }
  }
  return null;
}

// ---------------------------------------------------------------- daily job (7am Brisbane)
// When a new period starts (every day, Mondays, the 1st), tell each responsible person
// what's due: one notification per person.
export async function runInspectionJobs(env, now = new Date()) {
  const db = env.DB;
  const day = new Date(now.getTime() + 10 * 3600e3).toISOString().slice(0, 10);
  const starts = ['daily', ...(periodStart('weekly', day) === day ? ['weekly'] : []), ...(periodStart('monthly', day) === day ? ['monthly'] : [])];
  const eqs = await all(db, `SELECT DISTINCT e.org_id FROM equipment e WHERE e.archived_at IS NULL AND e.frequency IN (${starts.map(() => '?').join(',')})`, ...starts);
  if (!eqs.length) return { notified: 0 };
  const people = await all(db, `SELECT DISTINCT ms.person_id FROM memberships ms WHERE ms.status = 'active' AND ms.person_id IS NOT NULL AND ms.org_id IN (${eqs.map(() => '?').join(',')})`, ...eqs.map((x) => x.org_id));
  const rows = [];
  for (const { person_id } of people) {
    const due = (await checksFor(db, person_id, day)).filter((c) => !c.done && starts.includes(c.frequency));
    if (!due.length) continue;
    rows.push({ personId: person_id, kind: 'check_due', audience: 'staff', tone: 'info', link: '/#/checks',
      title: due.length === 1 ? `Equipment check due: ${due[0].name}` : `${due.length} equipment checks due`,
      body: due.slice(0, 3).map((c) => `${c.name} (${c.due.toLowerCase()})`).join(' · ') + (due.length > 3 ? ` and ${due.length - 3} more` : '') });
  }
  await notify(db, rows);
  return { notified: rows.length };
}
