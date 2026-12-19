// Site inspections: an organisation sets up equipment (a photo, a place, a checklist and how
// often it's checked), and says who's responsible: roles, named people, or everyone there.
// Those staff see the check in their passport each day / week / month, answer the checklist
// and submit. Any answer that isn't right flags the inspection to the organisation.
//
// Checklist questions: Yes/No (with the right answer), a reading with a safe range (e.g. chlorine
// 1.0–3.0 mg/L), multiple choice (some choices flag), a photo, an expiry date (flags when it's
// expired or close), and written answers.
// Each piece of equipment can have a QR code (scan → straight into the check), a due-by time for
// daily checks (reminder beforehand, alert when overdue), and be taken out of service.
import { json, HttpError, newId, todayBrisbane, parseJSON, randomToken } from './util.js';
import { all, first, run, audit } from './data.js';
import { loadUnits, subtree, unitPath } from './structure.js';
import { notify } from './notify.js';
import { buildInspectionLog } from './report.js';
import { qrSVG } from '../public/qr.js';
import { escapeHtml } from './util.js';
import { orgsWith } from './plans.js';

export const FREQUENCIES = ['daily', 'weekly', 'monthly'];
const KINDS = ['task', 'yesno', 'number', 'choice', 'photo', 'date', 'text'];
const MAX_PHOTO = 2 * 1024 * 1024;

// ---------------------------------------------------------------- periods and times (Brisbane)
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
function periodStart(frequency, day = todayBrisbane()) {
  if (frequency === 'daily') return day;
  if (frequency === 'weekly') return mondayOf(day);
  return day.slice(0, 7) + '-01';
}
// Daily checks can run on chosen days only (a place closed on weekends): ISO weekdays, Monday = 1
const isoDow = (d) => ((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;
const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const checkDay = (e, d) => e.frequency !== 'daily' || !e.days || e.days.includes(String(isoDow(d)));
// The last day before this one that the check was needed (for "missed last time")
const prevCheckDay = (e, d) => { let x = addDaysISO(d, -1); for (let i = 0; i < 7 && !checkDay(e, x); i++) x = addDaysISO(x, -1); return x; };
export function daysWord(days) {
  if (!days || days.length === 7) return 'Every day';
  const ds = [...days].map(Number).sort();
  if (ds.join('') === '12345') return 'Mon–Fri';
  if (ds.join('') === '67') return 'Weekends';
  // a run of three or more consecutive days reads as a range
  if (ds.length >= 3 && ds.every((x, i) => !i || x === ds[i - 1] + 1)) return `${DAY_SHORT[ds[0] - 1]}–${DAY_SHORT[ds[ds.length - 1] - 1]}`;
  return ds.map((x) => DAY_SHORT[x - 1]).join(', ');
}
const freqWord = (e) => (e.frequency === 'daily' && e.days ? `Daily (${daysWord(e.days)})` : FREQ_WORD[e.frequency]);
const brisbaneNow = (now = new Date()) => { const t = new Date(now.getTime() + 10 * 3600e3).toISOString(); return { day: t.slice(0, 10), time: t.slice(11, 16) }; };
const toMins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const timeWord = (hhmm) => { const h = Number(hhmm.slice(0, 2)), mm = hhmm.slice(3, 5); return `${h % 12 || 12}${mm === '00' ? '' : ':' + mm}${h < 12 ? 'am' : 'pm'}`; };
export const dueLabel = (f, dueTime) => (f === 'daily' && dueTime ? `Due by ${timeWord(dueTime)} today` : { daily: 'Due today', weekly: 'Due this week', monthly: 'Due this month' }[f]);
const FREQ_WORD = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
const brisbaneDay = (sqlUtc) => new Date(Date.parse(sqlUtc.replace(' ', 'T') + 'Z') + 10 * 3600e3).toISOString().slice(0, 10);

// ---------------------------------------------------------------- checklist questions
const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
function cleanQuestions(list) {
  const out = [];
  for (const q of Array.isArray(list) ? list : []) {
    const text = String(q?.text || '').trim().slice(0, 200);
    if (!text) continue;
    const kind = KINDS.includes(q.kind) ? q.kind : 'yesno';
    const base = { id: String(q.id || newId()).slice(0, 40), text, kind };
    if (kind === 'yesno') base.good = q.good === 'no' ? 'no' : 'yes';
    if (kind === 'number') {
      Object.assign(base, { unit: String(q.unit || '').trim().slice(0, 12), min: num(q.min), max: num(q.max) });
      if (base.min !== null && base.max !== null && base.min > base.max) [base.min, base.max] = [base.max, base.min];
    }
    if (kind === 'choice') {
      const options = [...new Set((Array.isArray(q.options) ? q.options : String(q.options || '').split(',')).map((o) => String(o).trim().slice(0, 40)).filter(Boolean))].slice(0, 8);
      if (options.length < 2) throw new HttpError(400, `Give “${text}” at least two choices`);
      base.options = options;
      base.bad = (Array.isArray(q.bad) ? q.bad : String(q.bad || '').split(',')).map((o) => String(o).trim()).filter((o) => options.includes(o));
    }
    if (kind === 'date') base.warnDays = Math.max(0, Math.min(365, Math.round(num(q.warnDays) ?? 30)));
    out.push(base);
  }
  return out.slice(0, 40);
}
const fmtNum = (n) => String(Math.round(n * 1000) / 1000);
export const rangeWord = (q) => (q.min !== null && q.max !== null ? `${fmtNum(q.min)}–${fmtNum(q.max)}` : q.min !== null ? `at least ${fmtNum(q.min)}` : q.max !== null ? `no more than ${fmtNum(q.max)}` : '') + (q.unit && (q.min !== null || q.max !== null) ? ` ${q.unit}` : '');
// Check one answer against its question: { a, ok, why }
function judge(q, raw, today) {
  // A task in a checklist: done, or not done (which is reported like a problem, with the reason)
  if (q.kind === 'task') {
    if (raw === 'done') return { a: 'done', ok: true, why: null };
    if (raw && typeof raw === 'object' && raw.notDone) { const why = String(raw.why || '').trim().slice(0, 300); return { a: 'not_done', ok: false, why: why ? `Not done: ${why}` : 'Not done' }; }
    throw new HttpError(400, `Please tick off: ${q.text}`);
  }
  if (q.kind === 'yesno') {
    if (raw !== 'yes' && raw !== 'no') throw new HttpError(400, `Please answer: ${q.text}`);
    return { a: raw, ok: raw === q.good, why: raw === q.good ? null : `Answered ${raw === 'yes' ? 'Yes' : 'No'}` };
  }
  if (q.kind === 'number') {
    const v = num(raw);
    if (v === null) throw new HttpError(400, `Please enter the reading: ${q.text}`);
    const low = q.min !== null && v < q.min, high = q.max !== null && v > q.max;
    return { a: v, ok: !low && !high, why: low ? `Below the safe range (${rangeWord(q)})` : high ? `Above the safe range (${rangeWord(q)})` : null };
  }
  if (q.kind === 'choice') {
    if (!q.options.includes(raw)) throw new HttpError(400, `Please choose an answer: ${q.text}`);
    const bad = (q.bad || []).includes(raw);
    return { a: raw, ok: !bad, why: bad ? `Answered “${raw}”` : null };
  }
  if (q.kind === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw || ''))) throw new HttpError(400, `Please enter the date: ${q.text}`);
    const expired = raw < today, soon = !expired && raw <= addDaysISO(today, q.warnDays);
    return { a: raw, ok: !expired && !soon, why: expired ? 'Expired' : soon ? `Expires within ${q.warnDays} days` : null };
  }
  if (q.kind === 'text') return { a: String(raw ?? '').trim().slice(0, 500), ok: true, why: null };
  return { a: null, ok: true, why: null }; // photo: handled with the files
}

const photoUrlOrg = (orgId, e) => (e.photo_key ? `/api/org/${encodeURIComponent(orgId)}/equipment/${e.id}/photo?v=${e.photo_version}` : null);
const photoUrlMe = (e) => (e.photo_key ? `/api/me/checks/${e.id}/photo?v=${e.photo_version}` : null);
const personName = (r) => `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email || 'Someone';
const jpeg = (obj, cache = 'private, max-age=31536000, immutable') => new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': cache } });
const outOfService = (e) => (e.out_of_service_at ? { at: e.out_of_service_at, note: e.out_of_service_note } : null);
const isOverdue = (e, done, now) => e.frequency === 'daily' && !!e.due_time && !done && !e.out_of_service_at && checkDay(e, now.day) && now.time >= e.due_time;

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
// Everyone responsible for a piece of equipment right now (person ids)
async function assigneesOf(db, e, units, day) {
  const mems = await all(db, "SELECT id, person_id FROM memberships WHERE org_id = ? AND status = 'active' AND inspections_enabled = 1 AND person_id IS NOT NULL", e.org_id);
  const appts = await all(db, 'SELECT membership_id, position_id, unit_id FROM appointments WHERE org_id = ? AND (end_date IS NULL OR end_date > ?)', e.org_id, day);
  return [...new Set(mems.filter((ms) => isAssigned(e, units, ms.id, appts.filter((a) => a.membership_id === ms.id))).map((ms) => ms.person_id))];
}
async function adminsFor(db, e, units) {
  return (await all(db, "SELECT person_id, unit_id FROM org_users WHERE org_id = ? AND role IN ('owner','admin')", e.org_id))
    .filter((a) => !a.unit_id || (e.unit_id && subtree(units, a.unit_id).has(e.unit_id))).map((a) => a.person_id);
}

// ---------------------------------------------------------------- staff side (the passport)
// Every check this person is responsible for, with whether it's been done this period
// Days off (a daily check on chosen days only) are left out, except when opening a check directly or by QR code
// Only organisations whose plan includes equipment
export async function checksFor(db, personId, ...rest) {
  const list = await allChecksFor(db, personId, ...rest);
  const ok = await orgsWith(db, list.map((c) => c.orgId), 'equipment');
  return list.filter((c) => ok.has(c.orgId));
}
async function allChecksFor(db, personId, day = todayBrisbane(), now = brisbaneNow(), { includeDaysOff = false } = {}) {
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
  const mine = eqs.filter((e) => (includeDaysOff || checkDay(e, day)) && mems.some((m) => m.org_id === e.org_id && isAssigned(e, unitsBy[e.org_id], m.id, appts.filter((a) => a.membership_id === m.id))));
  if (!mine.length) return [];
  const done = await all(db, `SELECT i.equipment_id, i.period, i.flags, i.submitted_at, pe.given_name, pe.family_name, pe.email, i.person_id
    FROM inspections i LEFT JOIN people pe ON pe.id = i.person_id WHERE i.equipment_id IN (${mine.map(() => '?').join(',')}) ORDER BY i.submitted_at DESC`, ...mine.map((e) => e.id));
  const hashes = Object.fromEntries(await Promise.all(mine.filter((e) => e.qr_token).map(async (e) => [e.id, await qrHash(e.qr_token)])));
  return mine.map((e) => {
    const d = done.find((x) => x.equipment_id === e.id && x.period === periodKey(e.frequency, day));
    const org = mems.find((m) => m.org_id === e.org_id);
    return { id: e.id, kind: e.kind || 'equipment', flow: e.flow || 'list', orgId: e.org_id, orgName: org.org_name, name: e.name, place: e.unit_id ? unitPath(unitsBy[e.org_id], e.unit_id) : null, location: e.location || null, accessNote: e.access_note || null,
      frequency: e.frequency, dueTime: e.frequency === 'daily' ? e.due_time : null, due: checkDay(e, day) ? dueLabel(e.frequency, e.due_time) : 'Not needed today', overdue: isOverdue(e, d, now), dayOff: !checkDay(e, day),
      questionCount: (parseJSON(e.questions, []) || []).length, photoUrl: photoUrlMe(e), outOfService: outOfService(e),
      done: d ? { at: d.submitted_at, by: d.person_id === personId ? 'You' : personName(d), flags: d.flags } : null,
      needsScan: (e.kind || 'equipment') !== 'checklist' && !!e.qr_token, qrHash: hashes[e.id] || null };
  });
}

// Equipment inspections start by scanning the equipment's QR code in the passport app. The phone gets a short hash of each
// code so it can match a scan with no signal; the code itself only comes from the sticker.
export async function qrHash(token) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('sv-qr:' + token)));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
const sameToken = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };

export async function personChecksApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  if (p === '/me/checks' && m === 'GET') return json(await checksFor(db, person.id));
  // A QR code on a piece of equipment → which check it is
  const qr = p.match(/^\/me\/checks\/qr\/([A-Za-z0-9_-]{8,64})$/);
  if (qr && m === 'GET') {
    const e = await first(db, 'SELECT id, org_id, name FROM equipment WHERE qr_token = ? AND archived_at IS NULL', qr[1]);
    if (!e) throw new HttpError(404, 'This QR code isn’t in use any more');
    const item = (await checksFor(db, person.id, undefined, undefined, { includeDaysOff: true })).find((c) => c.id === e.id);
    if (!item) {
      const linked = await first(db, "SELECT 1 AS x FROM memberships WHERE org_id = ? AND person_id = ? AND status = 'active'", e.org_id, person.id);
      throw new HttpError(403, linked ? `The ${e.name} check isn’t one of yours. Ask your organisation if you should be doing it.` : 'This equipment belongs to an organisation you’re not linked to.');
    }
    return json({ id: e.id });
  }
  const match = p.match(/^\/me\/checks\/([^/]+)(\/photo)?$/);
  if (!match) return null;
  const list = await checksFor(db, person.id, undefined, undefined, { includeDaysOff: true });
  const item = list.find((c) => c.id === match[1]);
  if (!item) throw new HttpError(404, 'This check isn’t one of yours');
  const e = await first(db, 'SELECT * FROM equipment WHERE id = ?', item.id);
  if (match[2] && m === 'GET') {
    const obj = e.photo_key && await env.DOCS.get(e.photo_key);
    if (!obj) throw new HttpError(404, 'No photo');
    return jpeg(obj);
  }
  if (!match[2] && m === 'GET') return json({ ...item, today: todayBrisbane(), questions: parseJSON(e.questions, []) || [] });
  if (!match[2] && m === 'POST') {
    const form = await request.formData();
    if (item.needsScan && !sameToken(String(form.get('qr') || ''), e.qr_token)) throw new HttpError(403, 'Scan the QR code on the equipment with the SportsVIA app to start this inspection.');
    const given = parseJSON(form.get('answers'), {}) || {};
    const questions = parseJSON(e.questions, []) || [];
    const today = todayBrisbane(), id = newId();
    const uploads = [];
    const photoFrom = (field) => {
      const f = form.get(field);
      if (!f || typeof f === 'string' || !f.size) return null;
      if (f.type !== 'image/jpeg' || f.size > MAX_PHOTO) throw new HttpError(400, 'Please add the photo again');
      return f;
    };
    const answers = questions.map((q, n) => {
      const r = judge(q, given[q.id], today);
      const out = { q: q.text, kind: q.kind, a: r.a, ok: r.ok, ...(r.why ? { why: r.why } : {}) };
      if (q.kind === 'yesno') out.good = q.good;
      if (q.kind === 'number') Object.assign(out, { unit: q.unit, min: q.min, max: q.max });
      if (q.kind === 'choice') out.bad = q.bad;
      if (q.kind === 'photo') {
        const f = photoFrom(`photo_${q.id}`);
        if (!f) throw new HttpError(400, `Please take the photo: ${q.text}`);
        out.photo = `inspections/${e.org_id}/${id}-q${n}.jpg`; uploads.push([out.photo, f]);
      }
      return out;
    });
    const flags = answers.filter((a) => !a.ok).length;
    const note = String(form.get('note') || '').trim().slice(0, 1000) || null;
    // Tasks marked not done carry their own reason; anything else that's wrong needs a note
    const unexplained = answers.filter((a) => !a.ok && !(a.kind === 'task' && a.why && a.why !== 'Not done')).length;
    if (unexplained && !note) throw new HttpError(400, 'Please say what’s wrong, so it can be fixed');
    const extra = photoFrom('file');
    const photoKey = extra ? `inspections/${e.org_id}/${id}.jpg` : null;
    if (extra) uploads.push([photoKey, extra]);
    for (const [key, f] of uploads) await env.DOCS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
    const scanned = item.needsScan || form.get('scanned') === '1' ? 1 : 0;
    // Done with no signal and sent later: keep when it was actually done (up to 7 days ago), and count it in that day's period
    const takenMs = Date.parse(String(form.get('takenAt') || ''));
    const late = Number.isFinite(takenMs) && takenMs > Date.now() - 7 * 86400e3 && takenMs < Date.now() - 60e3;
    const takenSql = late ? new Date(takenMs).toISOString().slice(0, 19).replace('T', ' ') : null;
    const period = late ? periodKey(e.frequency, brisbaneDay(takenSql)) : periodKey(e.frequency);
    const takeOut = flags > 0 && form.get('outOfService') === '1' && !e.out_of_service_at;
    await run(db, `INSERT INTO inspections (id, org_id, equipment_id, period, person_id, answers, flags, note, photo_key, scanned, submitted_at, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ${late ? "datetime('now')" : 'NULL'})`,
      id, e.org_id, e.id, period, person.id, JSON.stringify(answers), flags, note, photoKey, scanned, takenSql);
    if (takeOut) await run(db, "UPDATE equipment SET out_of_service_at = datetime('now'), out_of_service_note = ?, out_of_service_by = ? WHERE id = ?", note, person.id, e.id);
    await audit(db, person.id, 'inspection_submitted', 'equipment', e.id, { orgId: e.org_id, inspectionId: id, flags, scanned: !!scanned, outOfService: takeOut, ...(late ? { doneOffline: takenSql } : {}) });
    if (flags) {
      // Tell the organisation's admins who look after this place
      const units = await loadUnits(db, e.org_id);
      const bad = answers.filter((a) => !a.ok).map((a) => (a.why ? `${a.q} (${a.why})` : a.q));
      await notify(db, (await adminsFor(db, e, units)).map((pid) => ({ personId: pid, audience: 'org', orgId: e.org_id, kind: 'inspection_flag', tone: 'bad',
        title: `${takeOut ? 'Out of service' : 'Problem found'}: ${e.name}`, body: `${personName(person)}: ${bad.slice(0, 2).join(' · ')}${bad.length > 2 ? ` and ${bad.length - 2} more` : ''}. “${note}”`,
        link: `/org/?org=${encodeURIComponent(e.org_id)}#/${e.kind === 'checklist' ? 'checklists' : 'inspections'}?i=${id}` })));
    }
    return json({ ok: true, id, flags, outOfService: takeOut }, 201);
  }
  return null;
}

// ---------------------------------------------------------------- organisation side (the portal)
// ctx: { request, env, person, orgId, org, p, canManage, scope (Set of unit ids or null), scopeName }
export async function orgInspectionsApi(ctx) {
  const { request, env, person, orgId, p, canManage, scope } = ctx;
  if (!/^\/(equipment|inspections)(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method, day = todayBrisbane(), now = brisbaneNow();
  const needManage = () => { if (!canManage) throw new HttpError(403, 'Only admins can change equipment'); };
  const visible = (e) => (scope === null ? true : !!e.unit_id && scope.has(e.unit_id));
  const units = await loadUnits(db, orgId);
  const getEq = async (id) => {
    const e = await first(db, 'SELECT * FROM equipment WHERE id = ? AND org_id = ?', id, orgId);
    if (!e || !visible(e)) throw new HttpError(404, 'Not found');
    return e;
  };
  const shapeInspection = (i) => ({ id: i.id, equipmentId: i.equipment_id, equipmentName: i.equipment_name, period: i.period, at: i.submitted_at, syncedAt: i.synced_at || null, by: personName(i),
    flags: i.flags, note: i.note, scanned: !!i.scanned, resolved: i.resolved_at ? { at: i.resolved_at, note: i.resolve_note } : null });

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
      const prevKey = e.frequency === 'daily' ? prevCheckDay(e, day) : previousPeriodKey(e.frequency, day);
      const prev = mine.find((i) => i.equipment_id === e.id && i.period === prevKey);
      const dayOff = !checkDay(e, day);
      const last = mine.find((i) => i.equipment_id === e.id);
      const openFlag = mine.find((i) => i.equipment_id === e.id && i.flags > 0 && !i.resolved_at);
      const existedLastPeriod = e.frequency === 'daily' ? brisbaneDay(e.created_at) <= prevKey : brisbaneDay(e.created_at) < periodStart(e.frequency, day);
      const status = e.out_of_service_at ? 'out' : openFlag ? 'problem' : isOverdue(e, cur, now) ? 'overdue' : cur ? 'done' : existedLastPeriod && !prev ? 'missed' : dayOff ? 'off' : 'due';
      return { id: e.id, kind: e.kind || 'equipment', flow: e.flow || 'list', name: e.name, unitId: e.unit_id, place: e.unit_id ? unitPath(units, e.unit_id) : null, location: e.location, accessNote: e.access_note || null, frequency: e.frequency,
        frequencyWord: freqWord(e), days: e.frequency === 'daily' && e.days ? [...e.days].map(Number) : null, dueTime: e.due_time, due: dueLabel(e.frequency, e.due_time), questions: parseJSON(e.questions, []) || [],
        positions: parseJSON(e.assign_positions, []) || [], people: parseJSON(e.assign_people, []) || [], photoUrl: photoUrlOrg(orgId, e), status, checked: !!cur,
        outOfService: outOfService(e), hasQr: !!e.qr_token,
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
    const accessNote = String(b.accessNote || '').trim().slice(0, 300) || null;
    const dueTime = b.frequency === 'daily' && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.dueTime || '') ? b.dueTime : null;
    let days = null;
    if (b.frequency === 'daily' && Array.isArray(b.days)) {
      const set = [...new Set(b.days.map(Number).filter((x) => Number.isInteger(x) && x >= 1 && x <= 7))].sort();
      if (!set.length) throw new HttpError(400, 'Choose at least one day for the check');
      days = set.length === 7 ? null : set.join('');
    }
    const kind = b.kind === 'checklist' ? 'checklist' : 'equipment';
    const flow = kind === 'checklist' && b.flow === 'steps' ? 'steps' : 'list';
    if (b.id) {
      const e = await getEq(b.id);
      await run(db, `UPDATE equipment SET name = ?, unit_id = ?, location = ?, access_note = ?, frequency = ?, due_time = ?, days = ?, questions = ?, assign_positions = ?, assign_people = ?, flow = ?, updated_at = datetime('now') WHERE id = ?`,
        name, unitId, location, accessNote, b.frequency, dueTime, days, JSON.stringify(questions), JSON.stringify(positions), JSON.stringify(people), flow, e.id);
      await audit(db, person.id, 'equipment_updated', 'equipment', e.id, { orgId, name });
      return json({ id: e.id });
    }
    const id = newId();
    await run(db, 'INSERT INTO equipment (id, org_id, unit_id, name, location, access_note, frequency, due_time, days, questions, assign_positions, assign_people, created_by, qr_token, kind, flow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, orgId, unitId, name, location, accessNote, b.frequency, dueTime, days, JSON.stringify(questions), JSON.stringify(positions), JSON.stringify(people), person.id, randomToken(12), kind, flow);
    await audit(db, person.id, kind === 'checklist' ? 'checklist_added' : 'equipment_added', 'equipment', id, { orgId, name });
    return json({ id }, 201);
  }

  // The inspection log PDF: every check (and missed check) between two dates
  if (p === '/inspections/log' && m === 'GET') {
    const url = new URL(request.url), iso = /^\d{4}-\d{2}-\d{2}$/;
    let from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!iso.test(to || '')) to = day;
    if (!iso.test(from || '')) from = addDaysISO(to, -29);
    if (from > to) [from, to] = [to, from];
    if ((Date.parse(to) - Date.parse(from)) / 86400e3 > 400) throw new HttpError(400, 'Choose up to a year at a time');
    const eqId = url.searchParams.get('equipment');
    const eqs = (await all(db, 'SELECT * FROM equipment WHERE org_id = ? ORDER BY name', orgId)).filter(visible)
      .filter((e) => (eqId ? e.id === eqId : !e.archived_at || brisbaneDay(e.archived_at) >= from));
    const rows = eqs.length ? await all(db, `SELECT i.*, pe.given_name, pe.family_name, pe.email, rp.given_name AS r_given, rp.family_name AS r_family FROM inspections i
      LEFT JOIN people pe ON pe.id = i.person_id LEFT JOIN people rp ON rp.id = i.resolved_by
      WHERE i.org_id = ? AND i.submitted_at >= datetime(?, '-10 hours') AND i.submitted_at < datetime(?, '+14 hours') ORDER BY i.submitted_at`, orgId, from, to) : [];
    const ids = new Set(eqs.map((e) => e.id));
    const inspections = rows.filter((r) => ids.has(r.equipment_id)).map((r) => ({ equipmentId: r.equipment_id, at: r.submitted_at, by: personName(r), flags: r.flags,
      answers: parseJSON(r.answers, []) || [], note: r.note, scanned: !!r.scanned, period: r.period,
      resolved: r.resolved_at ? { at: r.resolved_at, note: r.resolve_note, by: `${r.r_given || ''} ${r.r_family || ''}`.trim() || null } : null }));
    // Missed checks: whole periods inside the range, after the equipment was added, with no inspection
    const allPeriods = await all(db, `SELECT equipment_id, period FROM inspections WHERE org_id = ?`, orgId);
    const has = new Set(allPeriods.map((x) => x.equipment_id + '|' + x.period));
    const missed = [];
    for (const e of eqs) {
      const start = [from, brisbaneDay(e.created_at)].sort()[1];
      const end = [to, addDaysISO(day, -1), e.archived_at ? brisbaneDay(e.archived_at) : '9999'].sort()[0];
      const seen = new Set();
      for (let d = start; d <= end; d = addDaysISO(d, 1)) {
        const k = periodKey(e.frequency, d);
        if (seen.has(k)) continue; seen.add(k);
        // a week or month counts only once it has ended inside the range
        const last = e.frequency === 'daily' ? d : e.frequency === 'weekly' ? addDaysISO(mondayOf(d), 6) : addDaysISO(addDaysISO(d.slice(0, 7) + '-01', 32).slice(0, 7) + '-01', -1);
        if (last > end || periodStart(e.frequency, d) < brisbaneDay(e.created_at) || !checkDay(e, d)) continue;
        if (!has.has(e.id + '|' + k)) missed.push({ equipmentId: e.id, period: k, day: periodStart(e.frequency, d) });
      }
    }
    const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', orgId);
    const pdf = await buildInspectionLog({ org, scopeName: ctx.scopeUnitId ? unitPath(units, ctx.scopeUnitId) : null, generatedBy: personName(person), from, to,
      equipment: eqs.map((e) => ({ id: e.id, kind: e.kind || 'equipment', name: e.name, place: e.unit_id ? unitPath(units, e.unit_id) : null, location: e.location, frequency: e.frequency,
        frequencyWord: freqWord(e), dueTime: e.due_time ? timeWord(e.due_time) : null, outOfService: outOfService(e), removed: !!e.archived_at })),
      inspections, missed });
    await audit(db, person.id, 'inspection_log', 'organisation', orgId, { from, to, equipment: eqs.length });
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="Inspection log ${from} to ${to}.pdf"`, 'cache-control': 'no-store' } });
  }

  // A printable page of QR codes (opened in a new tab; works on phones too)
  if (p === '/equipment/qr-sheet' && m === 'GET') {
    const url = new URL(request.url), want = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    const eqs = (await all(db, 'SELECT * FROM equipment WHERE org_id = ? AND archived_at IS NULL ORDER BY name', orgId)).filter(visible).filter((e) => !want.length || want.includes(e.id));
    for (const e of eqs) if (!e.qr_token && canManage) { e.qr_token = randomToken(12); await run(db, 'UPDATE equipment SET qr_token = ? WHERE id = ?', e.qr_token, e.id); }
    const org = await first(db, 'SELECT name, logo_key, logo_version FROM organisations WHERE id = ?', orgId);
    const h = escapeHtml, origin = url.origin;
    const logo = org.logo_key ? `${origin}/api/orgs/${encodeURIComponent(orgId)}/logo?v=${org.logo_version || 0}` : null;
    const small = url.searchParams.get('size') === 'small';
    const orb = '<svg viewBox="0 0 24 24" width="100%" height="100%"><circle cx="12" cy="12" r="11" fill="#c8f55a"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#0b1a10" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const cards = eqs.filter((e) => e.qr_token).map((e) => {
      const where = [e.unit_id ? unitPath(units, e.unit_id) : null, e.location].filter(Boolean).join(' · ');
      const when = `${freqWord(e)}${e.frequency === 'daily' && e.due_time ? ' · by ' + timeWord(e.due_time) : ''}`;
      return `<div class="st"><div class="st-top"><span class="st-orb">${orb}</span><span class="st-brand">Sports<b>VIA</b></span>${logo ? `<span class="st-logo"><img src="${h(logo)}" alt="${h(org.name)}"></span>` : `<span class="st-tag">${h(org.name)}</span>`}</div>
        <div class="st-scan">SCAN TO INSPECT</div>
        <div class="st-qr"><img alt="QR code" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSVG(`${origin}/#/q/${e.qr_token}`, { quiet: 1, dark: '#000000' }))}"></div>
        <div class="st-name">${h(e.name)}</div>${where ? `<div class="st-where">${h(where)}</div>` : ''}
        <div class="st-foot"><div class="st-how"><b>Scan in the SportsVIA app</b><span>Open SportsVIA → <b>+</b> → Inspect equipment</span></div><div class="st-when">${h(when)}</div></div></div>`; }).join('');
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="only light"><title>QR stickers · ${h(org.name)}</title><style>
      @page { size: A4; margin: 10mm; } * { box-sizing: border-box; } html { -webkit-print-color-adjust: exact; print-color-adjust: exact; color-scheme: only light; background: #fff; }
      html, body { scrollbar-width: none; } html::-webkit-scrollbar, body::-webkit-scrollbar { width: 0; height: 0; display: none; }
      body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #0b1a10; background: #fff; }
      .bar { position: sticky; top: 0; z-index: 2; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 18px; background: #0b1a10; color: #fff; font-size: 14px; }
      .bar button, .bar a { font: inherit; font-weight: 700; padding: 10px 18px; border-radius: 999px; border: 0; background: #c8f55a; color: #0b1a10; cursor: pointer; text-decoration: none; }
      .bar a.alt { background: rgba(255,255,255,.12); color: #fff; } .bar a.on { outline: 2px solid #c8f55a; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, ${small ? '56mm' : '86mm'}); gap: 6mm; padding: 8mm; justify-content: center; }
      .st { width: ${small ? '56mm' : '86mm'}; border-radius: ${small ? '4mm' : '6mm'}; overflow: hidden; background: #fff; border: 0.6mm solid #0b1a10; break-inside: avoid; display: flex; flex-direction: column; align-items: center; text-align: center; position: relative; box-shadow: 0 2mm 6mm rgba(0,0,0,.12); }
      .st-top { width: 100%; display: flex; align-items: center; gap: 1.6mm; padding: ${small ? '2mm 3mm' : '3mm 4mm'}; background: #0b1a10; color: #fff; }
      .st-orb { width: ${small ? '4.5mm' : '6mm'}; height: ${small ? '4.5mm' : '6mm'}; flex-shrink: 0; }
      .st-brand { font-weight: 800; font-size: ${small ? '9pt' : '12pt'}; letter-spacing: -.01em; } .st-brand b { color: #c8f55a; }
      .st-logo { margin-left: auto; height: ${small ? '6.5mm' : '9mm'}; max-width: ${small ? '22mm' : '32mm'}; padding: ${small ? '.6mm 1.4mm' : '.8mm 2mm'}; background: #fff; border-radius: ${small ? '1.2mm' : '1.8mm'}; display: flex; align-items: center; }
      .st-logo img { max-height: 100%; max-width: 100%; object-fit: contain; display: block; }
      .st-tag { margin-left: auto; max-width: 55%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: ${small ? '5.5pt' : '7pt'}; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: rgba(255,255,255,.7); }
      .st-scan { width: 100%; background: #c8f55a; color: #0b1a10; font-weight: 900; letter-spacing: .14em; font-size: ${small ? '9pt' : '13pt'}; padding: ${small ? '1.6mm' : '2.4mm'} 0; }
      .st-qr { margin: ${small ? '3mm' : '4.5mm'} 0 ${small ? '2mm' : '3mm'}; padding: ${small ? '1.5mm' : '2.5mm'}; border: ${small ? '1mm' : '1.4mm'} solid #c8f55a; border-radius: ${small ? '3mm' : '4mm'}; background: #fff; }
      .st-qr img { display: block; width: ${small ? '34mm' : '50mm'}; height: ${small ? '34mm' : '50mm'}; }
      .st-name { font-weight: 900; font-size: ${small ? '11pt' : '16pt'}; line-height: 1.1; padding: 0 3mm; letter-spacing: -.01em; }
      .st-where { font-size: ${small ? '7pt' : '9pt'}; font-weight: 600; color: #3b4a41; margin-top: 1mm; padding: 0 3mm; }
      .st-foot { width: 100%; margin-top: ${small ? '2.5mm' : '4mm'}; display: flex; align-items: stretch; border-top: 0.4mm solid #0b1a10; }
      .st-how { flex: 1; text-align: left; padding: ${small ? '1.6mm 2.5mm' : '2.4mm 3.5mm'}; display: flex; flex-direction: column; gap: .4mm; font-size: ${small ? '6pt' : '7.5pt'}; } .st-how b { font-weight: 800; }
      .st-when { display: flex; align-items: center; padding: 0 ${small ? '2.5mm' : '3.5mm'}; background: #0b1a10; color: #c8f55a; font-weight: 800; font-size: ${small ? '6.5pt' : '8pt'}; text-transform: capitalize; }
      .empty { padding: 30px; font-size: 16px; }
      @media print { body { background: #fff; } .bar { display: none; } .grid { padding: 0; } .st { box-shadow: none; } }</style></head><body>
      <div class="bar"><span>${eqs.length} sticker${eqs.length === 1 ? '' : 's'}. Print on sticker paper (or print and laminate), cut out, and stick each one on its equipment.</span><span style="flex:1"></span>
        <a class="alt ${small ? '' : 'on'}" href="?${new URLSearchParams({ ...(want.length ? { ids: want.join(',') } : {}) })}">Large</a><a class="alt ${small ? 'on' : ''}" href="?${new URLSearchParams({ ...(want.length ? { ids: want.join(',') } : {}), size: 'small' })}">Small</a>
        <button onclick="print()">Print</button></div>
      ${cards ? `<div class="grid">${cards}</div>` : '<p class="empty">No QR codes yet. An admin needs to open this page once to create them.</p>'}</body></html>`;
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' } });
  }

  let match;
  if ((match = p.match(/^\/equipment\/([^/]+)\/photo$/))) {
    const e = await getEq(match[1]);
    if (m === 'GET') {
      const obj = e.photo_key && await env.DOCS.get(e.photo_key);
      if (!obj) throw new HttpError(404, 'No photo');
      return jpeg(obj);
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
  // The QR code for a piece of equipment (made the first time it's asked for)
  if ((match = p.match(/^\/equipment\/([^/]+)\/qr$/)) && (m === 'GET' || m === 'POST')) {
    const e = await getEq(match[1]);
    let token = e.qr_token;
    if (!token || m === 'POST') {
      needManage();
      token = randomToken(12);
      await run(db, 'UPDATE equipment SET qr_token = ? WHERE id = ?', token, e.id);
      if (m === 'POST') await audit(db, person.id, 'equipment_qr_replaced', 'equipment', e.id, { orgId });
    }
    return json({ token, url: `${new URL(request.url).origin}/#/q/${token}` });
  }
  // Take out of service, or put back in service
  if ((match = p.match(/^\/equipment\/([^/]+)\/service$/)) && m === 'POST') {
    needManage();
    const e = await getEq(match[1]);
    const b = await request.json().catch(() => ({}));
    const note = String(b.note || '').trim().slice(0, 500) || null;
    if (b.out) await run(db, "UPDATE equipment SET out_of_service_at = datetime('now'), out_of_service_note = ?, out_of_service_by = ? WHERE id = ?", note, person.id, e.id);
    else await run(db, 'UPDATE equipment SET out_of_service_at = NULL, out_of_service_note = NULL, out_of_service_by = NULL WHERE id = ?', e.id);
    await audit(db, person.id, b.out ? 'equipment_out_of_service' : 'equipment_back_in_service', 'equipment', e.id, { orgId, note });
    return json({ ok: true });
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

  // One inspection: the answers, the note, the photos; and marking a problem as fixed
  if ((match = p.match(/^\/inspections\/([^/]+)(\/photo|\/resolve)?$/))) {
    const i = await first(db, `SELECT i.*, e.name AS equipment_name, e.unit_id, e.photo_key AS eq_photo, e.photo_version, e.id AS eid, e.out_of_service_at, pe.given_name, pe.family_name, pe.email
      FROM inspections i JOIN equipment e ON e.id = i.equipment_id LEFT JOIN people pe ON pe.id = i.person_id WHERE i.id = ? AND i.org_id = ?`, match[1], orgId);
    if (!i || !visible(i)) throw new HttpError(404, 'Not found');
    const answers = parseJSON(i.answers, []) || [];
    if (match[2] === '/photo' && m === 'GET') {
      const q = new URL(request.url).searchParams.get('q');
      const key = q !== null ? answers[Number(q)]?.photo : i.photo_key;
      const obj = key && await env.DOCS.get(key);
      if (!obj) throw new HttpError(404, 'No photo');
      return jpeg(obj, 'private, max-age=3600');
    }
    if (match[2] === '/resolve' && m === 'POST') {
      needManage();
      const b = await request.json().catch(() => ({}));
      const note = String(b.note || '').trim().slice(0, 500) || null;
      await run(db, "UPDATE inspections SET resolved_at = datetime('now'), resolved_by = ?, resolve_note = ? WHERE id = ?", person.id, note, i.id);
      if (b.backInService && i.out_of_service_at) await run(db, 'UPDATE equipment SET out_of_service_at = NULL, out_of_service_note = NULL, out_of_service_by = NULL WHERE id = ?', i.eid);
      await audit(db, person.id, 'inspection_resolved', 'inspection', i.id, { orgId, note, backInService: !!b.backInService });
      return json({ ok: true });
    }
    if (!match[2] && m === 'GET') {
      const resolver = i.resolved_by ? await first(db, 'SELECT given_name, family_name, email FROM people WHERE id = ?', i.resolved_by) : null;
      const base = `/api/org/${encodeURIComponent(orgId)}/inspections/${i.id}/photo`;
      return json({ ...shapeInspection(i), place: i.unit_id ? unitPath(units, i.unit_id) : null,
        answers: answers.map((a, n) => ({ ...a, photo: undefined, photoUrl: a.photo ? `${base}?q=${n}` : null })),
        photoUrl: i.photo_key ? base : null, equipmentOutOfService: !!i.out_of_service_at,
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
  const day = brisbaneNow(now).day;
  const starts = ['daily', ...(periodStart('weekly', day) === day ? ['weekly'] : []), ...(periodStart('monthly', day) === day ? ['monthly'] : [])];
  const eqs = await all(db, `SELECT DISTINCT e.org_id FROM equipment e WHERE e.archived_at IS NULL AND e.frequency IN (${starts.map(() => '?').join(',')})`, ...starts);
  if (!eqs.length) return { notified: 0 };
  const people = await all(db, `SELECT DISTINCT ms.person_id FROM memberships ms WHERE ms.status = 'active' AND ms.person_id IS NOT NULL AND ms.org_id IN (${eqs.map(() => '?').join(',')})`, ...eqs.map((x) => x.org_id));
  const rows = [];
  for (const { person_id } of people) {
    const due = (await checksFor(db, person_id, day)).filter((c) => !c.done && !c.outOfService && starts.includes(c.frequency));
    if (!due.length) continue;
    rows.push({ personId: person_id, kind: 'check_due', audience: 'staff', tone: 'info', link: '/#/checks',
      title: due.length === 1 ? `Equipment inspection due: ${due[0].name}` : `${due.length} equipment inspections due`,
      body: due.slice(0, 3).map((c) => `${c.name} (${c.due.toLowerCase()})`).join(' · ') + (due.length > 3 ? ` and ${due.length - 3} more` : '') });
  }
  await notify(db, rows);
  return { notified: rows.length };
}

// ---------------------------------------------------------------- every 15 minutes: due-by times
// 30 minutes before a daily check's due time, remind the people responsible if it isn't done.
// Once it's overdue, tell them and the admins who look after that place. Each alert goes once a day.
export async function runInspectionTimers(env, now = new Date()) {
  const db = env.DB, { day, time } = brisbaneNow(now), mins = toMins(time);
  const eqs = await all(db, `SELECT e.* FROM equipment e WHERE e.archived_at IS NULL AND e.out_of_service_at IS NULL AND e.frequency = 'daily' AND e.due_time IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.equipment_id = e.id AND i.period = ?)`, day);
  let sent = 0;
  for (const e of eqs) {
    if (!checkDay(e, day)) continue; // not a check day for this one
    const due = toMins(e.due_time);
    const kind = mins >= due ? 'overdue' : mins >= due - 30 ? 'soon' : null;
    if (!kind) continue;
    if (await first(db, 'SELECT 1 AS x FROM check_alerts WHERE equipment_id = ? AND period = ? AND kind = ?', e.id, day, kind)) continue;
    await run(db, 'INSERT OR IGNORE INTO check_alerts (equipment_id, period, kind) VALUES (?, ?, ?)', e.id, day, kind);
    const units = await loadUnits(db, e.org_id);
    const staff = await assigneesOf(db, e, units, day);
    // Checklists open the Checklists page and aren't called a "check"; equipment opens Inspections
    const isList = e.kind === 'checklist', what = isList ? e.name : `${e.name} check`, page = isList ? 'checklists' : 'inspections';
    const rows = staff.map((pid) => ({ personId: pid, kind: 'check_due', audience: 'staff', tone: kind === 'overdue' ? 'bad' : 'warn', link: `/#/check/${e.id}`,
      title: kind === 'overdue' ? `Overdue: ${what}` : `${what} due by ${timeWord(e.due_time)}`,
      body: kind === 'overdue' ? `It was due by ${timeWord(e.due_time)} and hasn’t been done yet.` : 'It hasn’t been done yet today.' }));
    if (kind === 'overdue') {
      for (const pid of await adminsFor(db, e, units)) rows.push({ personId: pid, kind: 'check_overdue', audience: 'org', orgId: e.org_id, tone: 'bad',
        link: `/org/?org=${encodeURIComponent(e.org_id)}#/${page}`, title: `Overdue: ${what}`, body: `Due by ${timeWord(e.due_time)} today and not done yet.` });
    }
    await notify(db, rows);
    sent += rows.length;
  }
  return { sent };
}
