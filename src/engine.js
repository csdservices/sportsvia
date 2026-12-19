// SportsVIA compliance engine.
// Pure functions only: no database, no network. Give it the qualification
// catalogue, a person's records and their appointments, and it tells you
// whether they are cleared to work in each role, and why.

export const DUE_SOON_DAYS = 30;          // "expiring soon" window
export const ONCE_EMPLOYED_GRACE_DAYS = 30; // time after starting to complete "(Once Employed)" items

// ---------- date helpers (calendar dates as 'YYYY-MM-DD', UTC) ----------
const toDate = (s) => new Date(s + 'T00:00:00Z');
const fmt = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const addYears = (s, n) => {
  const d = toDate(s); const m = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + n);
  if (d.getUTCMonth() !== m) d.setUTCDate(0); // 29 Feb -> 28 Feb
  return fmt(d);
};
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);

// ---------- 1. When does a single record expire? ----------
// Returns { expires: 'YYYY-MM-DD' | null, graceUntil?: 'YYYY-MM-DD', problem?: string }
// expires = last day the record is valid. null = never expires.
export function expiryFor(record, qualType, ctx = {}) {
  // A printed expiry date on the card always wins.
  if (record.expiry_date) return { expires: record.expiry_date };
  const rule = qualType.expiry_rule;
  const start = record.issue_date;
  switch (rule.type) {
    case 'none':
      return { expires: null };
    case 'years_from_issue':
      if (!start) return { expires: null, problem: 'missing_issue_date' };
      return { expires: addDays(addYears(start, rule.years), -1) };
    case 'annual_update': {
      const from = record.last_update_date || start;
      if (!from) return { expires: null, problem: 'missing_issue_date' };
      return { expires: addDays(addYears(from, 1), -1) };
    }
    case 'calendar_annual': {
      // e.g. SIA Annual Update: released each December, valid for the
      // following calendar year, with a grace period into January.
      if (!start) return { expires: null, problem: 'missing_issue_date' };
      const d = toDate(start);
      const edition = d.getUTCMonth() === 11 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
      const [gm, gd] = (rule.grace_until || '01-01').split('-');
      return { expires: `${edition}-12-31`, graceUntil: `${edition + 1}-${gm}-${gd}` };
    }
    case 'membership_annual':
      if (!record.membership_expiry) return { expires: null, problem: 'missing_membership_expiry' };
      return { expires: record.membership_expiry };
    case 'org_managed_annual':
      if (!start) return { expires: null, problem: 'missing_issue_date' };
      return { expires: addDays(addYears(start, 1), -1) };
    case 'while_parent_current': {
      // e.g. a swim teaching endorsement lasts as long as the Swim Teacher Licence
      const parent = ctx.bestRecordFor ? ctx.bestRecordFor(rule.parent) : null;
      if (!parent) return { expires: null, problem: 'parent_missing', parent: rule.parent };
      if (parent.state === 'pending') return { expires: null, problem: 'parent_pending', parent: rule.parent };
      if (!['current', 'expiring', 'grace', 'provisional'].includes(parent.state)) return { expires: parent.expires, problem: 'parent_expired', parent: rule.parent };
      return { expires: parent.graceUntil && parent.state === 'grace' ? parent.graceUntil : parent.expires, parent: rule.parent };
    }
    default:
      return { expires: null, problem: 'unknown_rule' };
  }
}

// ---------- 2. What state is a single record in today? ----------
// state: 'current' | 'expiring' | 'grace' | 'expired' | 'pending' | 'provisional' | 'incomplete' | 'rejected'
export function recordState(record, qualType, today, ctx = {}) {
  if (record.status === 'rejected' || record.status === 'withdrawn') return { state: 'rejected', expires: null };
  const exp = expiryFor(record, qualType, ctx);
  const out = { ...exp };
  if (record.status === 'submitted') return { ...out, state: 'pending' };
  if (exp.problem === 'parent_pending') return { ...out, state: 'pending' };
  if (exp.problem === 'parent_missing' || exp.problem === 'parent_expired') return { ...out, state: 'expired' };
  if (exp.problem) return { ...out, state: 'incomplete' };
  if (exp.expires && today > exp.expires) {
    if (exp.graceUntil && today <= exp.graceUntil) return { ...out, state: 'grace', daysLeft: daysBetween(today, exp.graceUntil) };
    return { ...out, state: 'expired' };
  }
  const daysLeft = exp.expires ? daysBetween(today, exp.expires) : null;
  if (record.status === 'provisional') return { ...out, state: 'provisional', daysLeft };
  if (daysLeft !== null && daysLeft <= DUE_SOON_DAYS) return { ...out, state: 'expiring', daysLeft };
  return { ...out, state: 'current', daysLeft };
}

// Which states let someone work?
const COUNTS_AS_HELD = new Set(['current', 'expiring', 'grace', 'provisional']);
const RANK = { current: 6, expiring: 5, grace: 4, provisional: 3, pending: 2, incomplete: 1, expired: 0, rejected: -1 };

// ---------- 3. Evaluate a whole person ----------
// catalogue: { [qualTypeId]: qualType }   (qualType.expiry_rule already parsed)
// records:   person's qualification_records rows
// appointments: [{ id, position, start_date }] where position has requirements [{level, rule}]
export function evaluatePerson({ catalogue, records, appointments, today }) {
  // Work out each record's state. Endorsements depend on their parent, so
  // resolve records without parents first.
  const best = {}; // qualTypeId -> best evaluated record
  const evaluated = [];
  const evalOne = (rec) => {
    const qt = catalogue[rec.qual_type_id];
    if (!qt) return null;
    const st = recordState(rec, qt, today, { bestRecordFor: (id) => best[id] });
    const e = { record: rec, qualType: qt, ...st };
    const cur = best[rec.qual_type_id];
    if (!cur || RANK[e.state] > RANK[cur.state] || (RANK[e.state] === RANK[cur.state] && (e.expires || '9999') > (cur.expires || '9999'))) {
      best[rec.qual_type_id] = e;
    }
    return e;
  };
  const isChild = (r) => catalogue[r.qual_type_id]?.expiry_rule?.type === 'while_parent_current';
  for (const r of records.filter((r) => !isChild(r))) { const e = evalOne(r); if (e) evaluated.push(e); }
  for (const r of records.filter(isChild)) { const e = evalOne(r); if (e) evaluated.push(e); }

  const roles = appointments.map((a) => evaluateRole(a, best, catalogue, today));
  // Roles that haven't started yet don't count: the person shows as "starting" until their first role starts
  const active = roles.filter((r) => !r.ended && !r.upcoming);
  let overall;
  if (active.length === 0) overall = roles.some((r) => !r.ended && r.upcoming) ? 'starting' : 'no_roles';
  else if (active.every((r) => r.status === 'not_cleared')) overall = 'not_cleared';
  else if (active.some((r) => r.status === 'not_cleared')) overall = 'partly_cleared';
  else if (active.some((r) => r.status === 'cleared_due_soon')) overall = 'cleared_due_soon';
  else overall = 'cleared';

  return { overall, roles, qualifications: Object.values(best), allRecords: evaluated };
}

function evaluateRole(appt, best, catalogue, today) {
  const ended = appt.end_date && appt.end_date <= today;
  // A start date in the future: the role isn't counted yet, but what's needed by then is shown
  const upcoming = !ended && !!appt.start_date && appt.start_date > today;
  const items = [];
  for (const req of appt.position.requirements) {
    items.push({ level: req.level, ...evaluateRule(req.rule, best, catalogue, appt, today) });
  }
  const mandatory = items.filter((i) => i.level === 'mandatory');
  const blocking = mandatory.filter((i) => i.blocks);
  const dueSoon = mandatory.filter((i) => i.result === 'expiring' || i.result === 'grace' || i.result === 'due_after_start');
  let status = 'cleared';
  if (blocking.length) status = 'not_cleared';
  else if (dueSoon.length) status = 'cleared_due_soon';
  const ready = status !== 'not_cleared';
  if (upcoming) status = 'starting';
  return {
    appointmentId: appt.id,
    positionId: appt.position.id,
    positionName: appt.position.name,
    department: appt.position.department,
    ended: !!ended,
    upcoming,
    startDate: appt.start_date || null,
    endDate: appt.end_date || null,
    ready,
    status,
    provisional: mandatory.some((i) => i.result === 'provisional'),
    blocking,
    requirements: items,
  };
}

// result: met | expiring | grace | provisional | pending | missing | expired | incomplete | due_after_start | manual_check
// appt.state: the state where the role is (from the site/sport/club or organisation address), or null.
// result can also be: wrong_state (held, but not valid where the role is) | unavailable (no version for that state yet)
// An exemption on the exemptions register satisfies a Working with Children Check requirement
// (shown as "Exempt", not as a check held)
const isWwccRule = (rule) => (typeof rule === 'string' ? rule.startsWith('wwcc') : rule.family ? [].concat(rule.family).some((f) => String(f).startsWith('wwcc')) : rule.qual ? String(rule.qual).startsWith('wwcc') : false);
function exemptionFor(appt) {
  let list = appt?.exemptions;
  if (!list && appt?.exemptions_json) { try { list = JSON.parse(appt.exemptions_json); } catch { list = []; } }
  return (list || []).find((e) => e && e.id && (!e.state || !appt.state || e.state === appt.state)) || null;
}
function evaluateRule(rule, best, catalogue, appt, today) {
  const r = evaluateRuleRaw(rule, best, catalogue, appt, today);
  // Norfolk Island: no Working with Children Check scheme applies there
  if (r.blocks && isWwccRule(rule) && appt?.state === 'NF') return { ...r, result: 'exempt', blocks: false, exemption: { reason: 'no_scheme', until: null }, note: 'No Working with Children Check applies on Norfolk Island' };
  if (r.blocks && isWwccRule(rule)) {
    const ex = exemptionFor(appt);
    if (ex) return { ...r, result: 'exempt', blocks: false, exemption: { reason: ex.reason, until: ex.endDate || null } };
  }
  return r;
}
function evaluateRuleRaw(rule, best, catalogue, appt, today) {
  if (typeof rule === 'string') return qual(rule, best, catalogue, appt);

  // A family of state versions, e.g. "Working with Children Check (paid)": the role's state picks the version
  if (rule.family) {
    const fams = [].concat(rule.family);
    const members = Object.values(catalogue).filter((t) => fams.includes(t.family));
    const st = appt.state || null;
    const fits = st ? members.filter((t) => !Array.isArray(t.states) || !t.states.length || t.states.includes(st)) : members;
    const famLabel = fams.map((f) => members.find((t) => t.family === f)?.family_label || f).join(' or ');
    if (!fits.length) return { kind: 'family', family: fams, label: `${famLabel}${st ? ` (${st})` : ''}`, result: 'unavailable', blocks: true, placeState: st };
    const options = fits.map((t) => qual(t.id, best, catalogue, appt));
    options.sort((a, b) => scoreResult(b.result) - scoreResult(a.result));
    const top = options[0];
    return { ...top, kind: 'family', family: fams, placeState: st, familyLabel: famLabel,
      label: fits.length === 1 ? fits[0].name : `${famLabel}${st ? ` (${st})` : ''}`, ...(fits.length > 1 ? { options } : {}) };
  }

  if (rule.any_of) {
    const options = rule.any_of.map((id) => qual(id, best, catalogue, appt));
    options.sort((a, b) => scoreResult(b.result) - scoreResult(a.result));
    const top = options[0];
    return { ...top, kind: 'any_of', label: 'One of: ' + rule.any_of.map((id) => catalogue[id]?.name || id).join(' / '), options };
  }

  if (rule.qual && rule.when === 'once_employed') {
    const r = qual(rule.qual, best, catalogue, appt);
    if (r.blocks) {
      const dueBy = addDays(appt.start_date, ONCE_EMPLOYED_GRACE_DAYS);
      if (today <= dueBy) return r.result === 'pending' ? { ...r, blocks: false, dueBy } : { ...r, result: 'due_after_start', blocks: false, dueBy };
    }
    return { ...r, onceEmployed: true };
  }

  if (rule.free_text) return { kind: 'free_text', label: rule.free_text, result: 'manual_check', blocks: false };

  return { kind: 'unknown', label: JSON.stringify(rule), result: 'missing', blocks: true };
}

// A held qualification that's only valid in some states doesn't count for a role in another state
function qual(id, best, catalogue, appt) {
  const r = fromQual(id, best, catalogue);
  const states = catalogue[id]?.states;
  if (appt?.state && Array.isArray(states) && states.length && !states.includes(appt.state) && !r.blocks) {
    return { ...r, result: 'wrong_state', blocks: true, validIn: states, placeState: appt.state };
  }
  return r;
}

function fromQual(id, best, catalogue) {
  const e = best[id];
  const label = catalogue[id]?.name || id;
  const qualKind = catalogue[id]?.kind || 'qualification';
  if (!e) return { kind: 'qual', qualTypeId: id, qualKind, label, result: 'missing', blocks: true };
  const map = { current: 'met', expiring: 'expiring', grace: 'grace', provisional: 'provisional', pending: 'pending', expired: 'expired', incomplete: 'incomplete', rejected: 'missing' };
  const result = map[e.state];
  return {
    kind: 'qual', qualTypeId: id, qualKind, label, result,
    blocks: !COUNTS_AS_HELD.has(e.state),
    expires: e.expires, daysLeft: e.daysLeft, recordId: e.record.id,
  };
}
const scoreResult = (r) => ({ met: 6, expiring: 5, grace: 4, provisional: 3, pending: 2, incomplete: 1, expired: 0, wrong_state: -0.5, missing: -1 }[r] ?? -2);
