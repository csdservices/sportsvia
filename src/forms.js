// Forms (Plus plan). Organisations capture important reports from their people: incidents, child
// safety concerns, maintenance, and forms of their own. A report goes to the managers who handle that
// form; they add notes, message the reporter, fill in the manager's review and close it. Reports are
// kept, so they can be found and downloaded later.
//
//   Staff (passport)  ──┐
//   Public link (QR)  ──┼─► new ─► in progress ─► closed (with what was done)
//   Logged by manager ──┘                    ▲        │
//                                            └────────┘ reopened
//
// Anonymous reports (child safe) store no name. The reporter gets a follow-up code instead, which lets
// them see replies and add more without anyone knowing who they are.
import { json, HttpError, newId, parseJSON, isDate, sha256, randomToken, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';
import { loadUnits, subtree, unitPath } from './structure.js';
import { notify } from './notify.js';
import { isAssigned } from './inspections.js';
import { orgsWith } from './plans.js';
import { sendEmails, emailLayout } from './email.js';
import { limit } from './security.js';

// ---------------------------------------------------------------- questions
export const KINDS = {
  heading: 'Heading or note', text: 'Short answer', longtext: 'Long answer', choice: 'Pick one', multi: 'Pick any',
  yesno: 'Yes or no', date: 'Date', time: 'Time', number: 'Number', photos: 'Photos', priority: 'How urgent',
  equipment: 'Equipment (from your register)', person: 'Person’s name', declaration: 'Tick to confirm',
};
export const PRIORITIES = { low: 'Low', normal: 'Medium', high: 'High', urgent: 'Urgent' };
export const STATUS = { new: 'New', in_progress: 'In progress', closed: 'Closed' };
const MAX_PHOTOS = 6, MAX_PHOTO_BYTES = 4 * 1024 * 1024, MAX_FIELDS = 60;

const f = (id, kind, label, more = {}) => ({ id, kind, label, ...more });
const sh = (field, is) => ({ showIf: { field, is } });

// The ready-made forms. Organisations add them from the library and change anything they like.
export const TEMPLATES = {
  incident: {
    title: 'Incident report', prefix: 'INC', emoji: '🩹', color: 'red', anonymous: 'off', handleMode: 'place',
    description: 'Injuries, illness, near misses, damage, aggressive behaviour or anything else that went wrong.',
    fields: [
      f('h1', 'heading', 'What happened', { help: 'If someone needs urgent medical help, call 000 first. Fill this in as soon as you safely can, while it’s fresh.', tone: 'warn' }),
      f('type', 'multi', 'Type of incident', { required: true, options: ['Injury or illness', 'Near miss', 'Damage to property or equipment', 'Aggressive or threatening behaviour', 'Lost or missing person', 'Security or theft', 'Other'] }),
      f('date', 'date', 'Date it happened', { required: true }),
      f('time', 'time', 'Time it happened', { required: true }),
      f('where', 'text', 'Where exactly?', { help: 'e.g. Pool deck, north end' }),
      f('what', 'longtext', 'Describe what happened', { required: true, help: 'What led up to it, what happened and what happened next. Stick to what you saw and heard.' }),
      f('priority', 'priority', 'How serious is it?', { required: true }),
      f('h2', 'heading', 'People involved'),
      f('injured', 'yesno', 'Was anyone injured or unwell?', { required: true }),
      f('injured_name', 'person', 'Name of the injured person', sh('injured', 'yes')),
      f('injured_is', 'choice', 'They are a…', { options: ['Staff member or volunteer', 'Member or participant', 'Child or young person', 'Visitor or spectator', 'Contractor', 'Other'], ...sh('injured', 'yes') }),
      f('injury', 'longtext', 'What were the injuries or symptoms?', sh('injured', 'yes')),
      f('first_aid', 'yesno', 'Was first aid given?', sh('injured', 'yes')),
      f('first_aid_detail', 'longtext', 'What first aid was given, and by whom?', sh('first_aid', 'yes')),
      f('ambulance', 'yesno', 'Were emergency services called?', sh('injured', 'yes')),
      f('damage', 'yesno', 'Was any property or equipment damaged?', { required: true }),
      f('equipment', 'equipment', 'Which equipment?', { help: 'Pick it from your equipment register, if it’s there.', ...sh('damage', 'yes') }),
      f('damage_detail', 'longtext', 'Describe the damage', sh('damage', 'yes')),
      f('witnesses', 'longtext', 'Witnesses', { help: 'Names and how to contact them.' }),
      f('immediate', 'longtext', 'What was done straight away?', { help: 'e.g. area closed off, parent called, equipment taken out of use.' }),
      f('photos', 'photos', 'Photos', { help: 'Of the scene or damage. Please don’t photograph injured people or children.' }),
      f('declare', 'declaration', 'This report is true and correct to the best of my knowledge.', { required: true }),
      // Manager's review
      f('r_notifiable', 'yesno', 'Is this a notifiable incident?', { stage: 'review', required: true, help: 'A death, serious injury or illness, or a dangerous incident must be reported to your state’s work health and safety regulator straight away, and the site left undisturbed.' }),
      f('r_regulator', 'date', 'Date the regulator was told', { stage: 'review', ...sh('r_notifiable', 'yes') }),
      f('r_family', 'choice', 'Family, guardian or next of kin told?', { stage: 'review', options: ['Yes', 'Not needed', 'Not yet'] }),
      f('r_insurer', 'yesno', 'Insurer notified?', { stage: 'review' }),
      f('r_cause', 'longtext', 'What caused it?', { stage: 'review' }),
      f('r_actions', 'longtext', 'What will stop it happening again?', { stage: 'review', help: 'Changes to equipment, procedures, training or supervision, with who’s doing them.' }),
    ],
  },
  child_safe: {
    title: 'Child safety concern', prefix: 'CSC', emoji: '🧒', color: 'purple', anonymous: 'optional', handleMode: 'org', publicLink: true,
    description: 'Report a concern about the safety or wellbeing of a child or young person. You can stay anonymous.',
    fields: [
      f('h0', 'heading', 'If a child is in immediate danger, call 000 now.', { help: 'This form goes privately to the people at this organisation who handle child safety. You don’t need proof, just a concern. You can stay anonymous.', tone: 'bad' }),
      f('who_am_i', 'choice', 'I am a…', { required: true, options: ['Staff member or volunteer', 'Coach or instructor', 'Parent or carer', 'Child or young person', 'Other'] }),
      f('concern', 'multi', 'What is your concern about?', { required: true, options: ['Physical harm', 'Emotional or psychological harm', 'Sexual misconduct or grooming', 'Neglect', 'An adult behaving inappropriately with a child', 'Bullying between children', 'Online safety', 'Breach of the code of conduct', 'Something else'] }),
      f('danger', 'yesno', 'Is a child in danger right now?', { required: true, help: 'If yes, call 000 now, then finish this form.' }),
      f('child', 'person', 'The child’s name (if you know it)'),
      f('child_age', 'text', 'The child’s age (if you know it)'),
      f('person', 'person', 'Name of the person you’re concerned about (if known)'),
      f('person_is', 'choice', 'That person is…', { options: ['Staff member, volunteer or coach', 'Another child', 'Parent or carer', 'Someone else', 'I don’t know'] }),
      f('date', 'date', 'When did it happen, or when did you notice it?'),
      f('where', 'text', 'Where did it happen?'),
      f('what', 'longtext', 'What did you see, hear or get told?', { required: true, help: 'Write it in the words that were used, if you can. Please don’t question the child further or look into it yourself; that’s for the people trained to do it.' }),
      f('told', 'longtext', 'Who else knows about this?', { help: 'e.g. you told a coach, or the child told a friend.' }),
      // Manager's review
      f('r_risk', 'choice', 'Risk right now', { stage: 'review', required: true, options: ['Immediate risk to a child', 'Ongoing concern', 'Low risk', 'Not a child safety matter'] }),
      f('r_police', 'yesno', 'Reported to police?', { stage: 'review', required: true }),
      f('r_child_protection', 'yesno', 'Reported to child protection?', { stage: 'review', required: true, help: 'e.g. Child Safety (QLD), DCJ (NSW), DFFH (VIC).' }),
      f('r_screening', 'yesno', 'Working with children screening body told?', { stage: 'review', help: 'e.g. Blue Card Services (QLD), if it involves someone who holds a check.' }),
      f('r_oversight', 'yesno', 'Reportable conduct or oversight body told?', { stage: 'review', help: 'e.g. your state’s Ombudsman or Children’s Commission, where the law requires it.' }),
      f('r_family', 'choice', 'Parents or carers told?', { stage: 'review', options: ['Yes', 'Not appropriate (advised by police or child protection)', 'Not yet'] }),
      f('r_safety', 'longtext', 'What has been done to keep children safe?', { stage: 'review', required: true, help: 'e.g. person stood down while it’s looked into, supervision changed.' }),
    ],
  },
  maintenance: {
    title: 'Maintenance request', prefix: 'MNT', emoji: '🔧', color: 'amber', anonymous: 'off', handleMode: 'place',
    description: 'Damage or faults with buildings, plant or equipment that need fixing.',
    fields: [
      f('kind', 'choice', 'What needs fixing?', { required: true, options: ['Building', 'Plant (pumps, filtration, heating, air con)', 'Equipment', 'Electrical', 'Plumbing', 'Grounds and fences', 'Cleaning or hygiene', 'Other'] }),
      f('equipment', 'equipment', 'Which equipment?', { help: 'If it’s in your equipment register.', ...sh('kind', 'Equipment') }),
      f('where', 'text', 'Where exactly?', { required: true, help: 'e.g. Change rooms, men’s shower 3' }),
      f('what', 'longtext', 'What’s wrong?', { required: true }),
      f('hazard', 'yesno', 'Is it a safety hazard?', { required: true }),
      f('made_safe', 'choice', 'Has it been made safe?', { required: true, options: ['Area closed or taped off', 'Taken out of use', 'Signs put up', 'Not yet'], ...sh('hazard', 'yes') }),
      f('priority', 'priority', 'How urgent is it?', { required: true }),
      f('photos', 'photos', 'Photos'),
      // Manager's review
      f('r_who', 'text', 'Who is fixing it?', { stage: 'review', help: 'A staff member or contractor.' }),
      f('r_done', 'longtext', 'Work done', { stage: 'review' }),
      f('r_cost', 'number', 'Cost', { stage: 'review', unit: '$' }),
      f('r_date', 'date', 'Date fixed', { stage: 'review' }),
      f('r_back', 'yesno', 'Back in use?', { stage: 'review' }),
    ],
  },
};
export const libraryList = () => Object.entries(TEMPLATES).map(([id, t]) => ({ template: id, title: t.title, description: t.description, emoji: t.emoji, color: t.color, questions: t.fields.filter((x) => x.stage !== 'review' && x.kind !== 'heading').length, reviewQuestions: t.fields.filter((x) => x.stage === 'review').length, anonymous: t.anonymous }));

// ---------------------------------------------------------------- checking a form's questions
const ICON_COLORS = ['blue', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'purple', 'teal', 'grey'];
const str = (v, n) => String(v ?? '').trim().slice(0, n);
export function cleanFields(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'Add some questions');
  if (list.length > MAX_FIELDS) throw new HttpError(400, `Up to ${MAX_FIELDS} questions, please`);
  const seen = new Set();
  const out = list.map((x, i) => {
    const kind = KINDS[x?.kind] ? x.kind : null;
    if (!kind) throw new HttpError(400, `Question ${i + 1} needs a type`);
    let id = str(x.id, 40).replace(/[^\w-]/g, '') || `q${i + 1}`;
    while (seen.has(id)) id += '_';
    seen.add(id);
    const label = str(x.label, 300);
    if (!label) throw new HttpError(400, `Question ${i + 1} needs some words`);
    const q = { id, kind, label, stage: x.stage === 'review' ? 'review' : 'report' };
    const help = str(x.help, 600); if (help) q.help = help;
    if (kind !== 'heading' && x.required) q.required = true;
    if (kind === 'heading' && ['warn', 'bad'].includes(x.tone)) q.tone = x.tone;
    if (kind === 'number') { const u = str(x.unit, 12); if (u) q.unit = u; }
    if (kind === 'choice' || kind === 'multi') {
      const opts = [...new Set((Array.isArray(x.options) ? x.options : []).map((o) => str(o, 120)).filter(Boolean))].slice(0, 30);
      if (opts.length < 2) throw new HttpError(400, `“${label.slice(0, 40)}” needs at least two choices`);
      q.options = opts;
    }
    if (x.showIf?.field) q.showIf = { field: str(x.showIf.field, 40), is: str(x.showIf.is, 120) };
    return q;
  });
  // "Show if" must point at an earlier yes/no or choice question on the same part of the form
  for (const q of out) {
    if (!q.showIf) continue;
    const at = out.indexOf(q), src = out.slice(0, at).find((y) => y.id === q.showIf.field && y.stage === q.stage);
    if (!src || !['yesno', 'choice', 'multi'].includes(src.kind)) delete q.showIf;
  }
  if (!out.some((q) => q.stage === 'report' && q.kind !== 'heading')) throw new HttpError(400, 'Add at least one question for the person reporting');
  if (out.filter((q) => q.kind === 'priority' && q.stage === 'report').length > 1) throw new HttpError(400, 'Use one “How urgent” question');
  return out;
}
const prefixFrom = (title) => { const ini = (title.match(/\b[A-Za-z]/g) || []).join('').toUpperCase(); return ini.length >= 2 ? ini.slice(0, 3) : (title.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3) || 'REP'); };

// Is this question showing, given the answers so far?
export function shown(q, answers, fields) {
  if (!q.showIf) return true;
  const src = fields.find((y) => y.id === q.showIf.field);
  if (src && !shown(src, answers, fields)) return false;
  const v = answers[q.showIf.field];
  return Array.isArray(v) ? v.includes(q.showIf.is) : v === q.showIf.is;
}
const empty = (v) => v == null || v === '' || v === false || (Array.isArray(v) && !v.length);

// Checks the answers to one part of the form. Photos come as data URLs and are returned separately to be saved.
export function checkAnswers(fields, raw, stage, { equipment = [] } = {}) {
  const qs = fields.filter((q) => q.stage === stage && q.kind !== 'heading');
  raw = raw && typeof raw === 'object' ? raw : {};
  const out = {}, photos = [];
  for (const q of qs) {
    let v = raw[q.id];
    if (q.kind === 'text' || q.kind === 'person') v = str(v, 300);
    else if (q.kind === 'longtext') v = str(v, 5000);
    else if (q.kind === 'choice') v = q.options.includes(v) ? v : '';
    else if (q.kind === 'multi') v = (Array.isArray(v) ? v : []).filter((o) => q.options.includes(o));
    else if (q.kind === 'yesno') v = ['yes', 'no'].includes(v) ? v : '';
    else if (q.kind === 'date') v = isDate(v) ? v : '';
    else if (q.kind === 'time') v = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? v : '';
    else if (q.kind === 'number') v = v === '' || v == null || !Number.isFinite(Number(v)) ? '' : Number(v);
    else if (q.kind === 'priority') v = PRIORITIES[v] ? v : '';
    else if (q.kind === 'declaration') v = v === true || v === 'yes';
    else if (q.kind === 'equipment') { const e = equipment.find((x) => x.id === (v?.id || v)); v = e ? { id: e.id, name: e.name } : ''; }
    else if (q.kind === 'photos') {
      const list = (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string');
      if (list.length > MAX_PHOTOS) throw new HttpError(400, `Up to ${MAX_PHOTOS} photos for “${q.label}”`);
      for (const p of list) photos.push({ fieldId: q.id, data: p });
      v = list.length;
    }
    out[q.id] = v;
  }
  // Required questions (only the ones showing)
  for (const q of qs) {
    if (!shown(q, out, fields)) { delete out[q.id]; continue; }
    if (q.required && (q.kind === 'photos' ? !out[q.id] : empty(out[q.id]))) throw new HttpError(400, `Please answer “${q.label}”`);
  }
  return { answers: out, photos };
}
// Which required review questions are still empty (closing needs them)
export function missingReview(fields, review) {
  return fields.filter((q) => q.stage === 'review' && q.required && q.kind !== 'heading' && shown(q, review || {}, fields) && empty((review || {})[q.id])).map((q) => q.label);
}

function decodePhoto(data) {
  const m = String(data).match(/^data:(image\/(jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new HttpError(400, 'Photos must be JPEG, PNG or WebP images');
  const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
  if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(400, 'A photo is too big. Up to 4 MB each, please');
  return { type: m[1], bytes };
}

// A line for lists: the first written answer
function summaryOf(fields, answers) {
  for (const q of fields) {
    if (q.stage !== 'report' || !['longtext', 'text'].includes(q.kind)) continue;
    const v = answers[q.id];
    if (v) return String(v).replace(/\s+/g, ' ').slice(0, 140);
  }
  const m = fields.find((q) => ['multi', 'choice'].includes(q.kind) && !empty(answers[q.id]));
  return m ? [].concat(answers[m.id]).join(', ').slice(0, 140) : null;
}

// ---------------------------------------------------------------- who handles a form's reports
async function orgUsers(db, orgId) {
  return all(db, `SELECT u.person_id, u.role, u.unit_id, pe.given_name, pe.family_name, pe.email FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = ?`, orgId);
}
function handlersFrom(users, form, unitId, units) {
  if (form.handle_mode === 'people') { const ids = parseJSON(form.handler_ids, []) || []; return users.filter((u) => ids.includes(u.person_id)); }
  const admins = users.filter((u) => ['owner', 'admin'].includes(u.role));
  if (form.handle_mode === 'org') return admins.filter((u) => !u.unit_id);
  return admins.filter((u) => !u.unit_id || (unitId && subtree(units, u.unit_id).has(unitId)));
}
// Can this portal user see a report?
export function canHandle(link, personId, form, report, units) {
  if (!link || link.role === 'support') return false;
  if (form.handle_mode === 'people') return (parseJSON(form.handler_ids, []) || []).includes(personId);
  if (!['owner', 'admin'].includes(link.role)) return false;
  if (!link.unit_id) return true;
  if (form.handle_mode === 'org') return false;
  return !!report.unit_id && subtree(units, link.unit_id).has(report.unit_id);
}
const personName = (r) => `${r?.given_name || ''} ${r?.family_name || ''}`.trim() || r?.email || 'Someone';
const handleWord = (form, users) => form.handle_mode === 'org' ? 'Organisation admins'
  : form.handle_mode === 'people' ? ((parseJSON(form.handler_ids, []) || []).map((id) => users.find((u) => u.person_id === id)).filter(Boolean).map(personName).join(', ') || 'Nobody yet')
  : 'Admins for the place, and organisation admins';

// ---------------------------------------------------------------- who can report
const orgOk = (o) => !o.account_status || o.account_status !== 'closed';
// Forms a person can fill in (only organisations whose plan includes forms)
export async function formsFor(db, personId, { full = false } = {}) {
  const mems = await all(db, `SELECT ms.id, ms.org_id, o.name AS org_name, o.account_status FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ms.person_id = ? AND ms.status = 'active'`, personId);
  const live = mems.filter(orgOk);
  if (!live.length) return [];
  const ok = await orgsWith(db, live.map((m) => m.org_id), 'forms');
  const orgIds = [...new Set(live.map((m) => m.org_id))].filter((id) => ok.has(id));
  if (!orgIds.length) return [];
  const forms = await all(db, `SELECT * FROM org_forms WHERE org_id IN (${orgIds.map(() => '?').join(',')}) AND archived_at IS NULL AND active = 1 ORDER BY title`, ...orgIds);
  if (!forms.length) return [];
  const appts = await all(db, `SELECT membership_id, position_id, unit_id FROM appointments WHERE person_id = ? AND (end_date IS NULL OR end_date > date('now'))`, personId);
  const out = [];
  for (const orgId of orgIds) {
    const units = await loadUnits(db, orgId);
    const ms = live.find((m) => m.org_id === orgId);
    const mine = appts.filter((a) => a.membership_id === ms.id);
    for (const fm of forms.filter((x) => x.org_id === orgId)) {
      const positions = parseJSON(fm.audience_positions, []) || [];
      const can = !positions.length && !fm.unit_id ? true : isAssigned({ unit_id: fm.unit_id, assign_positions: fm.audience_positions, assign_people: null }, units, ms.id, mine);
      if (!can) continue;
      const item = { id: fm.id, orgId, orgName: ms.org_name, title: fm.title, template: fm.template, iconEmoji: fm.icon_emoji, iconColor: fm.icon_color, anonymous: fm.anonymous };
      if (full) {
        const places = placesFor(units, fm.unit_id);
        const myPlace = mine.map((a) => a.unit_id).find((u) => places.some((p) => p.id === u)) || null;
        Object.assign(item, { description: fm.description, fields: parseJSON(fm.fields, []).filter((q) => q.stage === 'report'), places, defaultPlace: myPlace,
          equipment: await equipmentFor(db, orgId, units, fm.unit_id) });
      }
      out.push(item);
    }
  }
  return out;
}
// Places a report can be for: the form's place and everything under it
function placesFor(units, unitId) {
  const live = units.filter((u) => !u.archived_at);
  const inside = unitId ? subtree(units, unitId) : null;
  return live.filter((u) => !inside || inside.has(u.id)).map((u) => ({ id: u.id, name: unitPath(units, u.id) })).sort((a, b) => a.name.localeCompare(b.name));
}
async function equipmentFor(db, orgId, units, unitId) {
  const inside = unitId ? subtree(units, unitId) : null;
  return (await all(db, `SELECT id, name, unit_id, location FROM equipment WHERE org_id = ? AND archived_at IS NULL AND kind = 'equipment' ORDER BY name`, orgId))
    .filter((e) => !inside || !e.unit_id || inside.has(e.unit_id)).map((e) => ({ id: e.id, name: e.name, unitId: e.unit_id, where: [e.unit_id ? unitPath(units, e.unit_id) : null, e.location].filter(Boolean).join(' · ') }));
}

// ---------------------------------------------------------------- sending a report (all three ways in)
async function createReport(env, { form, org, unitId, answersRaw, anonymous, personId, source, reporterName, reporterContact, loggedBy }) {
  const db = env.DB;
  const units = await loadUnits(db, form.org_id);
  const fields = parseJSON(form.fields, []);
  const places = placesFor(units, form.unit_id);
  if (unitId && !places.some((p) => p.id === unitId)) throw new HttpError(400, 'Choose a place from the list');
  if (!unitId && places.length && form.unit_id) unitId = form.unit_id;
  const equipment = fields.some((q) => q.kind === 'equipment') ? await equipmentFor(db, form.org_id, units, form.unit_id) : [];
  const { answers, photos } = checkAnswers(fields, answersRaw, 'report', { equipment });
  const decoded = photos.map((p) => ({ ...p, ...decodePhoto(p.data) }));
  const pq = fields.find((q) => q.kind === 'priority' && q.stage === 'report');
  const priority = (pq && answers[pq.id]) || 'normal';
  const prefix = form.prefix;
  const id = newId();
  // A follow-up code for reporters we can't reach by name
  const code = anonymous || source === 'public' ? randomToken(9).replace(/[^A-Za-z0-9]/g, '').toUpperCase().replace(/[O0I1L]/g, 'X').slice(0, 10).padEnd(10, 'Z') : null;
  let ref;
  for (let tries = 0; tries < 3; tries++) {
    const n = ((await first(db, 'SELECT max(seq) AS n FROM form_reports WHERE org_id = ? AND ref LIKE ?', form.org_id, `${prefix}-%`))?.n || 0) + 1;
    ref = `${prefix}-${String(n).padStart(4, '0')}`;
    try {
      await run(db, `INSERT INTO form_reports (id, org_id, form_id, ref, seq, unit_id, priority, summary, fields, answers, person_id, reporter_name, reporter_contact, anonymous, source, follow_hash, logged_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, form.org_id, form.id, ref, n, unitId || null, priority, summaryOf(fields, answers), form.fields, JSON.stringify(answers),
        anonymous ? null : personId || null, reporterName || null, reporterContact || null, anonymous ? 1 : 0, source, code ? await sha256('follow|' + code) : null, loggedBy || null);
      break;
    } catch (e) { if (tries === 2 || !/UNIQUE/i.test(String(e.message))) throw e; }
  }
  for (const p of decoded) {
    const fid = newId(), key = `form-reports/${form.org_id}/${id}/${fid}`;
    await env.DOCS.put(key, p.bytes, { httpMetadata: { contentType: p.type } });
    await run(db, 'INSERT INTO form_report_files (id, report_id, field_id, storage_key, content_type, size) VALUES (?, ?, ?, ?, ?, ?)', fid, id, p.fieldId, key, p.type, p.bytes.length);
  }
  // No name in the audit log for anonymous reports
  await audit(db, anonymous ? null : personId || loggedBy || null, 'form_report_sent', 'form_report', id, { orgId: form.org_id, ref, source, anonymous: !!anonymous });
  await tellHandlers(env, { form, org, report: { id, ref, unit_id: unitId, priority }, units, fresh: true });
  return { id, ref, code: code ? `${code.slice(0, 5)}-${code.slice(5)}` : null };
}

// The handlers hear about a new report (or a reply): in the bell, and by email for new reports.
// Emails never include what the report says, only that there is one.
async function tellHandlers(env, { form, org, report, units, fresh = false, text = null, skip = null }) {
  const db = env.DB;
  const users = await orgUsers(db, form.org_id);
  const people = handlersFrom(users, form, report.unit_id, units).filter((u) => u.person_id !== skip);
  if (!people.length) return;
  const place = report.unit_id ? unitPath(units, report.unit_id) : null;
  const link = `/org/?org=${encodeURIComponent(form.org_id)}#/forms?r=${report.id}`;
  const urgent = ['urgent', 'high'].includes(report.priority);
  const title = fresh ? `${urgent ? `${PRIORITIES[report.priority]}: ` : ''}New ${form.title.toLowerCase()} ${report.ref}` : text || `Update on ${report.ref}`;
  const body = fresh ? [place, 'Open it to read it and take action.'].filter(Boolean).join(' · ') : 'Open it in the Forms inbox.';
  const tone = report.priority === 'urgent' ? 'bad' : urgent ? 'warn' : 'info';
  if (!fresh) return notify(db, people.map((u) => ({ personId: u.person_id, audience: 'org', orgId: form.org_id, kind: 'form_report', title, body, link, tone })));
  const { html, text: plain } = emailLayout(env, { heading: title, intro: `A ${form.title.toLowerCase()} has been sent to ${org?.name || 'your organisation'}${place ? ` for ${place}` : ''}. For privacy, what it says is only in SportsVIA.`,
    button: { label: 'Open the report', path: link }, footer: `You’re getting this because you handle ${form.title} reports for ${org?.name || 'your organisation'}.` });
  await sendEmails(env, people.filter((u) => u.email).map((u) => ({ to: u.email, personId: u.person_id, orgId: form.org_id, kind: 'form_report', subject: title, html, text: plain,
    notify: { audience: 'org', title, body, link, tone } })));
}
// The reporter hears about a message or the report closing (only if we know who they are)
async function tellReporter(env, r, form, heading, message) {
  if (!r.person_id) return;
  const pe = await first(env.DB, 'SELECT email FROM people WHERE id = ?', r.person_id);
  const link = `/#/report/mine/${r.id}`;
  const { html, text } = emailLayout(env, { heading, intro: `About your ${form.title.toLowerCase()} ${r.ref}.`, sections: message ? [{ title: 'Message', text: message.slice(0, 1500) }] : [],
    button: { label: 'Open the report', path: link }, footer: 'Reply in SportsVIA so everything stays with the report.' });
  if (!pe?.email) return notify(env.DB, [{ personId: r.person_id, audience: 'staff', kind: 'form_reply', title: heading, body: message ? message.slice(0, 140) : null, link }]);
  await sendEmails(env, [{ to: pe.email, personId: r.person_id, orgId: r.org_id, kind: 'form_reply', subject: heading, html, text, notify: { audience: 'staff', title: heading, body: message ? message.slice(0, 140) : null, link } }]);
}

// What a reporter sees of their report: status, and messages to and from them (never internal notes)
async function reporterView(db, r) {
  const form = await first(db, 'SELECT title, icon_emoji, icon_color FROM org_forms WHERE id = ?', r.form_id);
  const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', r.org_id);
  const ev = await all(db, `SELECT kind, body, detail, at FROM form_report_events WHERE report_id = ? AND kind IN ('to_reporter','from_reporter','status') ORDER BY at, rowid`, r.id);
  const units = r.unit_id ? await loadUnits(db, r.org_id) : [];
  return { id: r.anonymous ? undefined : r.id, ref: r.ref, formTitle: form?.title, iconEmoji: form?.icon_emoji, iconColor: form?.icon_color, orgName: org?.name, place: r.unit_id ? unitPath(units, r.unit_id) : null,
    status: r.status, statusWord: STATUS[r.status], sentAt: r.created_at, updatedAt: r.updated_at, anonymous: !!r.anonymous,
    fields: parseJSON(r.fields, []).filter((q) => q.stage === 'report'), answers: parseJSON(r.answers, {}),
    messages: ev.filter((e) => e.kind !== 'status' || ['closed', 'reopened'].includes(parseJSON(e.detail, {})?.to)).map((e) => ({
      from: e.kind === 'from_reporter' ? 'you' : e.kind === 'to_reporter' ? (org?.name || 'Organisation') : null, event: e.kind === 'status' ? (parseJSON(e.detail, {}).to === 'closed' ? 'Closed' : 'Opened again') : null, body: e.body, at: e.at })) };
}
async function reporterReply(env, r, body, personId) {
  const text = str(body, 3000);
  if (text.length < 2) throw new HttpError(400, 'Write a message');
  const db = env.DB;
  await run(db, 'INSERT INTO form_report_events (id, report_id, kind, body, by_person) VALUES (?, ?, ?, ?, ?)', newId(), r.id, 'from_reporter', text, personId || null);
  if (r.status === 'closed') {
    await run(db, "UPDATE form_reports SET status = 'in_progress', closed_at = NULL, updated_at = datetime('now') WHERE id = ?", r.id);
    await run(db, 'INSERT INTO form_report_events (id, report_id, kind, detail) VALUES (?, ?, ?, ?)', newId(), r.id, 'status', JSON.stringify({ from: 'closed', to: 'reopened', why: 'reporter replied' }));
  } else await run(db, "UPDATE form_reports SET updated_at = datetime('now') WHERE id = ?", r.id);
  await run(db, 'DELETE FROM form_report_seen WHERE report_id = ?', r.id);
  const form = await first(db, 'SELECT * FROM org_forms WHERE id = ?', r.form_id);
  await tellHandlers(env, { form, report: r, units: await loadUnits(db, r.org_id), text: `The reporter added to ${r.ref}` });
}

// ---------------------------------------------------------------- staff side
export async function personFormsApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  if (p === '/me/forms' && m === 'GET') {
    const forms = await formsFor(db, person.id, { full: true });
    const mine = await all(db, `SELECT r.id, r.ref, r.status, r.created_at, r.updated_at, r.unit_id, r.org_id, f.title, f.icon_emoji, f.icon_color, o.name AS org_name,
      (SELECT max(at) FROM form_report_events e WHERE e.report_id = r.id AND e.kind = 'to_reporter') AS last_reply
      FROM form_reports r JOIN org_forms f ON f.id = r.form_id JOIN organisations o ON o.id = r.org_id WHERE r.person_id = ? AND r.anonymous = 0 ORDER BY r.created_at DESC LIMIT 100`, person.id);
    return json({ forms, reports: mine.map((r) => ({ id: r.id, ref: r.ref, formTitle: r.title, iconEmoji: r.icon_emoji, iconColor: r.icon_color, orgName: r.org_name, status: r.status, statusWord: STATUS[r.status], sentAt: r.created_at, updatedAt: r.updated_at, lastReply: r.last_reply })) });
  }
  let match;
  if ((match = p.match(/^\/me\/forms\/([^/]+)$/)) && m === 'POST') {
    const item = (await formsFor(db, person.id)).find((x) => x.id === match[1]);
    if (!item) throw new HttpError(404, 'This form isn’t available to you');
    const form = await first(db, 'SELECT * FROM org_forms WHERE id = ?', item.id);
    const org = await first(db, 'SELECT id, name FROM organisations WHERE id = ?', form.org_id);
    const body = await request.json().catch(() => ({}));
    const anonymous = form.anonymous === 'always' || (form.anonymous === 'optional' && !!body.anonymous);
    // Rate limit: by organisation for anonymous reports (so nothing ties the report to the person)
    await limit(db, anonymous ? `form-anon:${form.org_id}` : `form:${person.id}`, anonymous ? 60 : 20, 60, 'That’s a lot of reports in a short time. Please wait a little and try again.');
    const out = await createReport(env, { form, org, unitId: str(body.unitId, 60) || null, answersRaw: body.answers, anonymous, personId: person.id, source: 'passport' });
    return json(anonymous ? { ref: out.ref, code: out.code, anonymous: true } : { id: out.id, ref: out.ref }, 201);
  }
  if ((match = p.match(/^\/me\/reports\/([^/]+)(\/reply)?$/))) {
    const r = await first(db, 'SELECT * FROM form_reports WHERE id = ? AND person_id = ? AND anonymous = 0', match[1], person.id);
    if (!r) throw new HttpError(404, 'Report not found');
    if (!match[2] && m === 'GET') return json(await reporterView(db, r));
    if (match[2] && m === 'POST') { await reporterReply(env, r, (await request.json().catch(() => ({}))).message, person.id); return json({ ok: true }); }
  }
  return null;
}

// ---------------------------------------------------------------- public link (no sign-in) and follow-up codes
const siteBase = (env) => { const h = (env.SITE_HOSTS || '').split(',').map((x) => x.trim()).filter(Boolean)[0]; return h ? `https://${h}` : ''; };
const ipOf = (request) => request.headers.get('cf-connecting-ip') || 'local';
export async function publicFormsApi(request, env, p) {
  const db = env.DB, m = request.method;
  let match;
  if ((match = p.match(/^\/public\/forms\/([A-Za-z0-9_-]{16,})$/))) {
    const form = await first(db, 'SELECT * FROM org_forms WHERE public_token = ? AND archived_at IS NULL AND active = 1', match[1]);
    const org = form && await first(db, 'SELECT * FROM organisations WHERE id = ?', form.org_id);
    const ok = org && orgOk(org) && !org.suspended_at && (await orgsWith(db, [org.id], 'forms')).has(org.id);
    if (!ok) throw new HttpError(404, 'This form isn’t available. Check the link or QR code with the organisation.');
    if (m === 'GET') {
      const units = await loadUnits(db, org.id);
      return json({ org: { name: org.name, accent: org.accent_color || null, logoUrl: org.logo_key ? `/api/orgs/${org.id}/logo?v=${org.logo_version || 0}` : null },
        form: { title: form.title, description: form.description, iconEmoji: form.icon_emoji, iconColor: form.icon_color, anonymous: form.anonymous, fields: parseJSON(form.fields, []).filter((q) => q.stage === 'report' && q.kind !== 'equipment'), places: placesFor(units, form.unit_id) } });
    }
    if (m === 'POST') {
      await limit(db, `form-public-ip:${ipOf(request)}`, 5, 30, 'Too many reports from here in a short time. Please wait and try again, or call the organisation.');
      await limit(db, `form-public:${form.id}`, 60, 60, 'This form is very busy right now. Please try again soon, or call the organisation.');
      const body = await request.json().catch(() => ({}));
      const anonymous = form.anonymous === 'always' || (form.anonymous === 'optional' && !!body.anonymous);
      const fields = parseJSON(form.fields, []).filter((q) => q.kind !== 'equipment');
      const out = await createReport(env, { form: { ...form, fields: JSON.stringify(fields) }, org, unitId: str(body.unitId, 60) || null, answersRaw: body.answers, anonymous, source: 'public',
        reporterName: anonymous ? null : str(body.name, 120) || null, reporterContact: anonymous ? null : str(body.contact, 160) || null });
      return json({ ref: out.ref, code: out.code }, 201);
    }
  }
  // Following up with a code: see replies, add more
  if ((p === '/public/reports/check' || p === '/public/reports/reply') && m === 'POST') {
    await limit(db, `form-check:${ipOf(request)}`, 30, 30, 'Too many tries. Please wait a few minutes.');
    const body = await request.json().catch(() => ({}));
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const r = code.length === 10 && await first(db, 'SELECT * FROM form_reports WHERE follow_hash = ?', await sha256('follow|' + code));
    if (!r) throw new HttpError(404, 'That code doesn’t match a report. Check it and try again.');
    if (p === '/public/reports/reply') { await reporterReply(env, r, body.message, null); return json({ ok: true }); }
    const view = await reporterView(db, r);
    return json({ ...view, fields: undefined, answers: undefined });
  }
  return null;
}

// ---------------------------------------------------------------- organisation side
// ctx: { request, env, person, orgId, p, link, scope, org }
export async function orgFormsApi(ctx) {
  const { request, env, person, orgId, p, link, org } = ctx;
  if (!/^\/(forms|form-reports)(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method;
  const units = await loadUnits(db, orgId);
  const orgAdmin = ['owner', 'admin'].includes(link.role) && !link.unit_id;
  const needOrgAdmin = () => { if (!orgAdmin) throw new HttpError(403, 'Only organisation admins can set up forms'); };
  const users = await orgUsers(db, orgId);
  const getForm = async (id) => { const x = await first(db, 'SELECT * FROM org_forms WHERE id = ? AND org_id = ? AND archived_at IS NULL', id, orgId); if (!x) throw new HttpError(404, 'Form not found'); return x; };
  const formOut = (x, counts = {}) => ({ id: x.id, template: x.template, title: x.title, description: x.description, prefix: x.prefix, iconEmoji: x.icon_emoji, iconColor: x.icon_color,
    fields: parseJSON(x.fields, []), anonymous: x.anonymous, publicUrl: x.public_token ? `${siteBase(env)}/report/?f=${x.public_token}` : null, unitId: x.unit_id, place: x.unit_id ? unitPath(units, x.unit_id) : null,
    positions: parseJSON(x.audience_positions, []) || [], handleMode: x.handle_mode, handlerIds: parseJSON(x.handler_ids, []) || [], handledBy: handleWord(x, users), active: !!x.active,
    open: counts.open || 0, total: counts.total || 0, updatedAt: x.updated_at, canSee: x.handle_mode !== 'people' || (parseJSON(x.handler_ids, []) || []).includes(person.id) });
  const readSettings = (b, base = {}) => {
    const title = str(b.title ?? base.title, 120);
    if (title.length < 2) throw new HttpError(400, 'Give the form a name');
    const fields = cleanFields(b.fields ?? base.fields);
    const unitId = (b.unitId ?? base.unitId) || null;
    if (unitId && !units.some((u) => u.id === unitId)) throw new HttpError(400, 'Choose a place');
    const handleMode = ['place', 'org', 'people'].includes(b.handleMode ?? base.handleMode) ? (b.handleMode ?? base.handleMode) : 'place';
    const handlerIds = [...new Set((b.handlerIds ?? base.handlerIds ?? []).map(String))].filter((id) => users.some((u) => u.person_id === id)).slice(0, 30);
    if (handleMode === 'people' && !handlerIds.length) throw new HttpError(400, 'Choose at least one person to handle these reports');
    const emoji = str(b.iconEmoji ?? base.iconEmoji, 16) || null;
    return { title, fields, unitId, handleMode, handlerIds, description: str(b.description ?? base.description, 600) || null,
      prefix: (str(b.prefix ?? base.prefix, 4).toUpperCase().replace(/[^A-Z]/g, '') || prefixFrom(title)).slice(0, 4),
      iconEmoji: emoji && /\p{Extended_Pictographic}/u.test(emoji) ? emoji : null, iconColor: ICON_COLORS.includes(b.iconColor ?? base.iconColor) ? (b.iconColor ?? base.iconColor) : null,
      anonymous: ['off', 'optional', 'always'].includes(b.anonymous ?? base.anonymous) ? (b.anonymous ?? base.anonymous) : 'off',
      positions: (b.positions ?? base.positions ?? []).map(String).slice(0, 50), active: (b.active ?? base.active ?? true) ? 1 : 0 };
  };

  // ---- the forms themselves
  if (p === '/forms' && m === 'GET') {
    const forms = await all(db, 'SELECT * FROM org_forms WHERE org_id = ? AND archived_at IS NULL ORDER BY active DESC, title', orgId);
    const counts = await all(db, "SELECT form_id, count(*) AS total, sum(status != 'closed') AS open FROM form_reports WHERE org_id = ? GROUP BY form_id", orgId);
    const positions = await all(db, 'SELECT id, name FROM positions WHERE org_id = ? AND active = 1 ORDER BY name', orgId);
    return json({ forms: forms.map((x) => formOut(x, counts.find((c) => c.form_id === x.id))), library: libraryList().map((t) => ({ ...t, added: forms.some((x) => x.template === t.template) })),
      templates: TEMPLATES, kinds: KINDS, priorities: PRIORITIES, positions, canSetUp: orgAdmin,
      people: users.map((u) => ({ personId: u.person_id, name: personName(u), role: u.role, place: u.unit_id ? unitPath(units, u.unit_id) : null })) });
  }
  if (p === '/forms' && m === 'POST') {
    needOrgAdmin();
    const b = await request.json().catch(() => ({}));
    const t = b.template && TEMPLATES[b.template];
    if (b.template && !t) throw new HttpError(400, 'Unknown form');
    const s = readSettings(b, t ? { title: t.title, description: t.description, prefix: t.prefix, fields: t.fields, anonymous: t.anonymous, handleMode: t.handleMode, iconEmoji: t.emoji, iconColor: t.color } : {});
    const id = newId();
    await run(db, `INSERT INTO org_forms (id, org_id, template, title, description, prefix, icon_emoji, icon_color, fields, anonymous, public_token, unit_id, audience_positions, handle_mode, handler_ids, active, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, orgId, t ? b.template : null, s.title, s.description, s.prefix, s.iconEmoji, s.iconColor, JSON.stringify(s.fields), s.anonymous,
      t?.publicLink ? randomToken(18) : null, s.unitId, JSON.stringify(s.positions), s.handleMode, JSON.stringify(s.handlerIds), s.active, person.id);
    await audit(db, person.id, 'form_added', 'org_form', id, { orgId, title: s.title, template: b.template || null });
    return json(formOut(await getForm(id)), 201);
  }
  let match;
  if ((match = p.match(/^\/forms\/([^/]+)(\/public|\/archive)?$/)) && m === 'POST') {
    needOrgAdmin();
    const x = await getForm(match[1]);
    const b = await request.json().catch(() => ({}));
    if (match[2] === '/archive') {
      await run(db, "UPDATE org_forms SET archived_at = datetime('now'), active = 0, public_token = NULL WHERE id = ?", x.id);
      await audit(db, person.id, 'form_removed', 'org_form', x.id, { orgId, title: x.title });
      return json({ ok: true });
    }
    if (match[2] === '/public') {
      const token = b.on ? (b.renew || !x.public_token ? randomToken(18) : x.public_token) : null;
      await run(db, "UPDATE org_forms SET public_token = ?, updated_at = datetime('now') WHERE id = ?", token, x.id);
      await audit(db, person.id, b.on ? (b.renew ? 'form_link_renewed' : 'form_link_on') : 'form_link_off', 'org_form', x.id, { orgId });
      return json({ publicUrl: token ? `${siteBase(env)}/report/?f=${token}` : null });
    }
    const s = readSettings(b, formOut(x));
    await run(db, `UPDATE org_forms SET title = ?, description = ?, prefix = ?, icon_emoji = ?, icon_color = ?, fields = ?, anonymous = ?, unit_id = ?, audience_positions = ?, handle_mode = ?, handler_ids = ?, active = ?, updated_at = datetime('now') WHERE id = ?`,
      s.title, s.description, s.prefix, s.iconEmoji, s.iconColor, JSON.stringify(s.fields), s.anonymous, s.unitId, JSON.stringify(s.positions), s.handleMode, JSON.stringify(s.handlerIds), s.active, x.id);
    await audit(db, person.id, 'form_updated', 'org_form', x.id, { orgId, title: s.title, handleMode: s.handleMode });
    // Changing who handles a private form: the people who handled it are told (so nobody is quietly added or removed)
    const before = x.handle_mode === 'people' ? parseJSON(x.handler_ids, []) || [] : [];
    if (before.length && (s.handleMode !== 'people' || before.join() !== s.handlerIds.join())) {
      await notify(db, before.filter((id) => id !== person.id).map((id) => ({ personId: id, audience: 'org', orgId, kind: 'form_handlers', tone: 'warn', link: `/org/?org=${encodeURIComponent(orgId)}#/forms?tab=forms`,
        title: `Who handles ${s.title} reports was changed`, body: `Changed by ${personName(users.find((u) => u.person_id === person.id))}. Now: ${handleWord({ handle_mode: s.handleMode, handler_ids: JSON.stringify(s.handlerIds) }, users)}.` })));
    }
    return json(formOut(await getForm(x.id)));
  }

  // ---- reports
  const visibleReports = async (where = '', ...args) => {
    const rows = await all(db, `SELECT r.*, f.handle_mode, f.handler_ids, f.title AS form_title, f.icon_emoji, f.icon_color, f.template,
      (SELECT 1 FROM form_report_seen s WHERE s.report_id = r.id AND s.person_id = ?) AS seen FROM form_reports r JOIN org_forms f ON f.id = r.form_id WHERE r.org_id = ? ${where} ORDER BY r.created_at DESC`, person.id, orgId, ...args);
    return rows.filter((r) => canHandle(link, person.id, r, r, units));
  };
  const nameOf = (id) => (id ? personName(users.find((u) => u.person_id === id) || null) : null);
  const reporterOf = async (r) => r.anonymous ? 'Anonymous' : r.person_id ? personName(await first(db, 'SELECT given_name, family_name, email FROM people WHERE id = ?', r.person_id)) : r.reporter_name || 'Someone (public link)';
  const listOut = async (r) => ({ id: r.id, ref: r.ref, formId: r.form_id, formTitle: r.form_title, template: r.template, iconEmoji: r.icon_emoji, iconColor: r.icon_color, status: r.status, statusWord: STATUS[r.status],
    priority: r.priority, priorityWord: PRIORITIES[r.priority], summary: r.summary, place: r.unit_id ? unitPath(units, r.unit_id) : null, unitId: r.unit_id, reporter: await reporterOf(r), anonymous: !!r.anonymous,
    source: r.source, assignedTo: r.assigned_to, assignedName: nameOf(r.assigned_to), sentAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at, seen: !!r.seen });

  if (p === '/form-reports' && m === 'GET') {
    const rows = await visibleReports();
    const list = await Promise.all(rows.map(listOut));
    const month = todayBrisbane().slice(0, 7);
    return json({ reports: list, counts: { new: list.filter((r) => r.status === 'new').length, inProgress: list.filter((r) => r.status === 'in_progress').length,
      urgent: list.filter((r) => r.status !== 'closed' && ['urgent', 'high'].includes(r.priority)).length, closedThisMonth: list.filter((r) => r.status === 'closed' && String(r.closedAt || '').slice(0, 7) === month).length,
      unseen: list.filter((r) => !r.seen && r.status !== 'closed').length } });
  }
  // A manager enters a report someone gave them (by phone, in person or on paper)
  if (p === '/form-reports' && m === 'POST') {
    if (!['owner', 'admin'].includes(link.role) && !users.some((u) => u.person_id === person.id)) throw new HttpError(403, 'Not allowed');
    const b = await request.json().catch(() => ({}));
    const form = await getForm(str(b.formId, 60));
    if (link.unit_id && b.unitId && !subtree(units, link.unit_id).has(b.unitId)) throw new HttpError(403, 'Choose a place you look after');
    const out = await createReport(env, { form, org, unitId: str(b.unitId, 60) || (link.unit_id || null), answersRaw: b.answers, anonymous: false, source: 'portal',
      reporterName: str(b.reporterName, 120) || null, reporterContact: str(b.reporterContact, 160) || null, loggedBy: person.id });
    return json({ id: out.id, ref: out.ref }, 201);
  }
  if ((match = p.match(/^\/form-reports\/([^/]+)(\/pdf|\/files\/[^/]+)?$/))) {
    const r = (await visibleReports('AND r.id = ?', match[1]))[0];
    if (!r) throw new HttpError(404, 'Report not found');
    const form = await first(db, 'SELECT * FROM org_forms WHERE id = ?', r.form_id);
    if (match[2]?.startsWith('/files/') && m === 'GET') {
      const fl = await first(db, 'SELECT * FROM form_report_files WHERE id = ? AND report_id = ?', match[2].slice(7), r.id);
      const obj = fl && await env.DOCS.get(fl.storage_key);
      if (!obj) throw new HttpError(404, 'Photo not found');
      return new Response(obj.body, { headers: { 'content-type': fl.content_type, 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' } });
    }
    const full = async () => {
      const [events, files] = await Promise.all([all(db, 'SELECT * FROM form_report_events WHERE report_id = ? ORDER BY at, rowid', r.id), all(db, 'SELECT id, field_id, content_type, size FROM form_report_files WHERE report_id = ? ORDER BY created_at', r.id)]);
      return { ...(await listOut(r)), fields: parseJSON(r.fields, []), answers: parseJSON(r.answers, {}), review: parseJSON(r.review, {}), outcome: r.outcome, closedBy: nameOf(r.closed_by),
        reporterContact: r.reporter_contact, loggedBy: nameOf(r.logged_by), canMessage: !!(r.person_id || r.follow_hash), followCode: !!r.follow_hash,
        files: files.map((x) => ({ id: x.id, fieldId: x.field_id, url: `/api/org/${encodeURIComponent(orgId)}/form-reports/${r.id}/files/${x.id}`, contentType: x.content_type })),
        handlers: handlersFrom(users, form, r.unit_id, units).map((u) => ({ personId: u.person_id, name: personName(u) })),
        events: events.map((e) => ({ kind: e.kind, body: e.body, detail: parseJSON(e.detail, null), by: e.by_person ? nameOf(e.by_person) : e.kind === 'from_reporter' ? (r.anonymous ? 'Anonymous reporter' : 'Reporter') : null, at: e.at })) };
    };
    if (match[2] === '/pdf' && m === 'GET') {
      const { buildFormReportPdf } = await import('./report.js');
      const data = await full();
      const photos = [];
      for (const fl of data.files) {
        const row = await first(db, 'SELECT storage_key, content_type FROM form_report_files WHERE id = ?', fl.id);
        const obj = row && row.content_type === 'image/jpeg' && await env.DOCS.get(row.storage_key);
        if (obj) photos.push({ fieldId: fl.fieldId, bytes: new Uint8Array(await obj.arrayBuffer()) });
      }
      const me = users.find((u) => u.person_id === person.id);
      const pdf = await buildFormReportPdf({ org, report: data, photos, generatedBy: personName(me || person), confidential: form.handle_mode !== 'place' || form.anonymous !== 'off' });
      await audit(db, person.id, 'form_report_pdf', 'form_report', r.id, { orgId, ref: r.ref });
      return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${r.ref}.pdf"`, 'cache-control': 'no-store' } });
    }
    if (!match[2] && m === 'GET') {
      await run(db, "INSERT OR REPLACE INTO form_report_seen (report_id, person_id, seen_at) VALUES (?, ?, datetime('now'))", r.id, person.id);
      return json(await full());
    }
    // Working on it: status, priority, assigning, the manager's review, notes and messages
    if (!match[2] && m === 'POST') {
      if (link.role === 'support') throw new HttpError(403, 'Read-only');
      const b = await request.json().catch(() => ({}));
      const ev = (kind, body, detail) => run(db, 'INSERT INTO form_report_events (id, report_id, kind, body, detail, by_person) VALUES (?, ?, ?, ?, ?, ?)', newId(), r.id, kind, body || null, detail ? JSON.stringify(detail) : null, person.id);
      const touch = () => run(db, "UPDATE form_reports SET updated_at = datetime('now') WHERE id = ?", r.id);
      const fields = parseJSON(r.fields, []);
      if (b.action === 'review') {
        if (r.status === 'closed') throw new HttpError(400, 'Open the report again to change the review');
        const { answers } = checkAnswers(fields, b.review, 'review');
        await run(db, "UPDATE form_reports SET review = ?, status = CASE WHEN status = 'new' THEN 'in_progress' ELSE status END, updated_at = datetime('now') WHERE id = ?", JSON.stringify(answers), r.id);
        await ev('review', null, { answered: Object.values(answers).filter((v) => !empty(v)).length });
      } else if (b.action === 'note' || b.action === 'message') {
        const text = str(b.message, 3000);
        if (text.length < 2) throw new HttpError(400, 'Write something first');
        if (b.action === 'message' && !r.person_id && !r.follow_hash) throw new HttpError(400, 'This reporter can’t be messaged in SportsVIA');
        await ev(b.action === 'note' ? 'note' : 'to_reporter', text);
        if (r.status === 'new') { await run(db, "UPDATE form_reports SET status = 'in_progress' WHERE id = ?", r.id); await ev('status', null, { from: 'new', to: 'in_progress' }); }
        await touch();
        if (b.action === 'message') await tellReporter(env, r, form, `${org.name} replied about ${r.ref}`, text);
      } else if (b.action === 'status') {
        const to = b.status;
        if (!['in_progress', 'closed'].includes(to) || to === r.status) throw new HttpError(400, 'Nothing to change');
        if (to === 'closed') {
          const outcome = str(b.outcome, 3000);
          if (outcome.length < 3) throw new HttpError(400, 'Say what was done before closing it');
          const missing = missingReview(fields, parseJSON(r.review, {}));
          if (missing.length) throw new HttpError(400, `Fill in the manager’s review first: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`, { missing });
          await run(db, "UPDATE form_reports SET status = 'closed', outcome = ?, closed_at = datetime('now'), closed_by = ?, updated_at = datetime('now') WHERE id = ?", outcome, person.id, r.id);
          await ev('status', outcome, { from: r.status, to: 'closed' });
          const tell = str(b.message, 3000);
          if (tell && (r.person_id || r.follow_hash)) { await ev('to_reporter', tell); }
          if (r.person_id) await tellReporter(env, r, form, `${r.ref} has been closed`, tell || null);
        } else {
          await run(db, "UPDATE form_reports SET status = 'in_progress', closed_at = NULL, updated_at = datetime('now') WHERE id = ?", r.id);
          await ev('status', str(b.why, 500) || null, { from: r.status, to: r.status === 'closed' ? 'reopened' : 'in_progress' });
        }
      } else if (b.action === 'priority') {
        if (!PRIORITIES[b.priority] || b.priority === r.priority) throw new HttpError(400, 'Nothing to change');
        await run(db, "UPDATE form_reports SET priority = ?, updated_at = datetime('now') WHERE id = ?", b.priority, r.id);
        await ev('priority', null, { from: r.priority, to: b.priority });
      } else if (b.action === 'assign') {
        const to = b.personId ? String(b.personId) : null;
        const allowed = handlersFrom(users, form, r.unit_id, units).map((u) => u.person_id);
        if (to && !allowed.includes(to)) throw new HttpError(400, 'Choose someone who handles this form');
        await run(db, "UPDATE form_reports SET assigned_to = ?, updated_at = datetime('now') WHERE id = ?", to, r.id);
        await ev('assigned', null, { to, name: nameOf(to) });
        if (to && to !== person.id) await notify(db, [{ personId: to, audience: 'org', orgId, kind: 'form_report', tone: 'info', title: `${r.ref} was given to you`, body: `${form.title}. Assigned by ${nameOf(person.id)}.`, link: `/org/?org=${encodeURIComponent(orgId)}#/forms?r=${r.id}` }]);
      } else throw new HttpError(400, 'Unknown action');
      await audit(db, person.id, `form_report_${b.action}`, 'form_report', r.id, { orgId, ref: r.ref, status: b.status, priority: b.priority });
      return json({ ok: true });
    }
  }
  return null;
}

// For the passport's /me: forms this person can fill in (light)
export const formsSummary = (db, personId) => formsFor(db, personId);
