// Reminder emails. Runs once a day (7am Brisbane) and can be run by SportsVIA on demand.
//
// Staff: about each qualification they hold, 30, 7 and 3 days before it expires,
// on the day it expires, then every 3 days while a role still requires it.
// Organisation admins: a summary of expired (and, if they choose, soon-expiring)
// qualifications for the people they look after, daily, weekly or never.
import { all, loadCatalogue, loadPeopleBulk, evaluateForOrg, loadBlueCard, ruleQualIds } from './data.js';
import { evaluatePerson, daysBetween } from './engine.js';
import { loadUnitsFor, subtree, unitInScope } from './structure.js';
import { sendEmails, emailLayout } from './email.js';
import { todayBrisbane } from './util.js';
import { WWCC_STATES } from '../public/wwccstates.js';
import { wwccStateOf } from '../public/qualfields.js';

const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
export const STAFF_MARKS = { 30: 'd30', 7: 'd7', 3: 'd3', 0: 'd0' };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function whenText(daysLeft, expires) {
  if (daysLeft > 0) return `Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${dmy(expires)})`;
  if (daysLeft === 0) return `Expires today (${dmy(expires)})`;
  return `Expired ${-daysLeft} day${daysLeft === -1 ? '' : 's'} ago (${dmy(expires)})`;
}

// Which reminder (if any) is due today for this many days left
export function markFor(daysLeft, stillRequired, today) {
  if (STAFF_MARKS[daysLeft]) return STAFF_MARKS[daysLeft];
  if (daysLeft < 0 && -daysLeft % 3 === 0 && stillRequired) return `over-${today}`;
  return null;
}

export async function runReminders(env, { today = todayBrisbane(), only } = {}) {
  const db = env.DB;
  const catalogue = await loadCatalogue(db);
  const summary = { staff: 0, organisations: 0, emails: [] };

  // ---------------------------------------------------------------- staff
  if (!only || only === 'staff') {
    // People who turned email reminders off still get them in the app
    const people = await all(db, `SELECT p.id, p.email, p.given_name, p.email_reminders FROM people p WHERE p.email != '' AND p.is_demo = 0
      AND EXISTS (SELECT 1 FROM qualification_records r WHERE r.person_id = p.id AND r.status IN ('verified','provisional'))`);
    const bulk = await loadPeopleBulk(db, people.map((p) => p.id), today, { approvals: false });
    const marks = new Set((await all(db, "SELECT record_id || '|' || mark AS k FROM reminder_marks WHERE sent_on >= date(?, '-40 days') OR mark = 'renew-open'", today)).map((r) => r.k));
    const orgNames = Object.fromEntries((await all(db, 'SELECT id, name FROM organisations')).map((o) => [o.id, o.name]));
    const msgs = [], newMarks = [];
    for (const person of people) {
      const { records, appts } = bulk.get(person.id);
      const own = evaluatePerson({ catalogue, records, appointments: [], today });
      // Required somewhere? (keeps overdue reminders going) Which organisations care?
      const requiredBy = {}, relevantTo = {};
      for (const a of appts) for (const q of a.position?.requirements || []) {
        const ids = ruleQualIds(q.rule, catalogue);
        for (const id of ids) {
          (relevantTo[id] ||= new Set()).add(a.org_id);
          if (q.level === 'mandatory') requiredBy[id] = true;
        }
      }
      // The best current record of each type; skip types with a renewal already waiting for a check
      const best = {};
      for (const e of own.allRecords) {
        if (!['verified', 'provisional'].includes(e.record.status) || !e.expires) continue;
        if (!best[e.record.qual_type_id] || e.expires > best[e.record.qual_type_id].expires) best[e.record.qual_type_id] = e;
      }
      const renewing = new Set(records.filter((r) => r.status === 'submitted').map((r) => r.qual_type_id));
      const items = [];
      for (const [typeId, e] of Object.entries(best)) {
        if (renewing.has(typeId)) continue;
        const daysLeft = daysBetween(today, e.expires);
        // Working with Children Checks: also when that state's renewal window opens (once), with its renewal page
        const ws = /^wwcc_/.test(typeId) ? WWCC_STATES[wwccStateOf(typeId)] : null;
        if (ws?.renewFrom && daysLeft <= ws.renewFrom && daysLeft > 30 && !marks.has(`${e.record.id}|renew-open`)) {
          items.push({ qualTypeId: typeId, recordId: e.record.id, name: catalogue[typeId]?.name || typeId, expires: e.expires, daysLeft, tone: 'warn', renewOpen: ws.check, orgs: [...(relevantTo[typeId] || [])],
            detail: `${whenText(daysLeft, e.expires)} · ${ws.name} lets you renew ${ws.renewWords}: ${ws.renewUrl}` });
          newMarks.push([e.record.id, 'renew-open']);
          continue;
        }
        const mark = markFor(daysLeft, !!requiredBy[typeId], today);
        if (!mark || marks.has(`${e.record.id}|${mark}`)) continue;
        const qt = catalogue[typeId];
        const training = qt?.kind === 'training';
        items.push({
          qualTypeId: typeId, recordId: e.record.id, name: qt?.name || typeId, expires: e.expires, daysLeft,
          tone: daysLeft <= 0 ? 'bad' : 'warn', orgs: [...(relevantTo[typeId] || [])],
          detail: whenText(daysLeft, e.expires) + (training ? ` · ask ${orgNames[qt.org_id] || 'your organisation'} about a refresher` : ''),
        });
        newMarks.push([e.record.id, mark]);
      }
      if (!items.length) continue;
      items.sort((a, b) => a.daysLeft - b.daysLeft);
      const anyExpired = items.some((i) => i.daysLeft < 0);
      const subject = items.every((i) => i.renewOpen) ? `You can renew your ${items[0].renewOpen} now` : anyExpired ? 'A qualification has expired: please renew it' : items[0].daysLeft === 0 ? 'A qualification expires today' : `A qualification expires in ${items[0].daysLeft} days`;
      const { html, text } = emailLayout(env, {
        heading: anyExpired ? 'Time to renew' : 'Renewal coming up',
        intro: `Hi ${person.given_name || 'there'}, ${items.length === 1 ? 'this qualification needs' : 'these qualifications need'} renewing. Upload the new certificate in your SportsVIA Passport so your organisations can see you’re up to date.`,
        items, button: { label: 'Upload a renewal', path: '/#/quals' },
        footer: 'You get these reminders because you keep your qualifications in SportsVIA Passport. You can turn them off in Me › Email reminders.',
      });
      msgs.push({ emailOff: !person.email_reminders, forDay: today, to: person.email, personId: person.id, orgIds: [...new Set(items.flatMap((i) => i.orgs))], kind: 'expiry', subject, html, text,
        items: items.map(({ qualTypeId, name, expires, daysLeft, orgs, detail }) => ({ qualTypeId, name, expires, daysLeft, orgs, detail })) });
    }
    const sent = await sendEmails(env, msgs);
    for (let i = 0; i < newMarks.length; i += 50) {
      await db.batch(newMarks.slice(i, i + 50).map(([rid, mark]) => db.prepare('INSERT OR IGNORE INTO reminder_marks (record_id, mark, sent_on) VALUES (?, ?, ?)').bind(rid, mark, today)));
    }
    summary.staff = sent.length;
    summary.emails.push(...sent.map((m) => ({ to: m.to, subject: m.subject, status: m.status })));
  }

  // ---------------------------------------------------------------- getting ready to start
  if (!only || only === 'start') {
    const r = await runStartReminders(env, { today });
    summary.starting = r.sent;
    summary.emails.push(...(r.emails || []));
  }

  // ---------------------------------------------------------------- organisation admins
  if (!only || only === 'organisations') {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const orgs = (await all(db, "SELECT * FROM organisations WHERE notify_frequency != 'off' AND is_demo = 0"))
      .filter((o) => o.notify_frequency === 'daily' || (o.notify_frequency === 'weekly' && o.notify_weekday === weekday));
    const msgs = [];
    if (orgs.length) {
      const already = new Set((await all(db, "SELECT org_id || '|' || to_email AS k FROM email_log WHERE kind = 'org_digest' AND for_day = ?", today)).map((r) => r.k));
      const ids = orgs.map((o) => o.id);
      const mems = await all(db, `SELECT m.id, m.org_id, m.person_id, pe.given_name, pe.family_name FROM memberships m JOIN people pe ON pe.id = m.person_id
        WHERE m.status = 'active' AND m.org_id IN (${ids.map(() => '?').join(',')})`, ...ids);
      const team = await all(db, `SELECT u.org_id, u.unit_id, u.person_id, pe.email, pe.given_name FROM org_users u JOIN people pe ON pe.id = u.person_id
        WHERE u.role IN ('owner','admin') AND pe.email != '' AND u.org_id IN (${ids.map(() => '?').join(',')})`, ...ids);
      const bulk = await loadPeopleBulk(db, mems.map((m) => m.person_id), today);
      const allUnits = await loadUnitsFor(db, ids);
      const blueCard = await loadBlueCard(db, { orgIds: ids });
      for (const org of orgs) {
        const units = allUnits.filter((u) => u.org_id === org.id);
        // Problems per person, with the place of each role
        const rows = [];
        for (const mem of mems.filter((x) => x.org_id === org.id)) {
          const { records, appts, approvals } = bulk.get(mem.person_id);
          const ev = evaluateForOrg({ orgId: org.id, catalogue, records, approvals, appointments: appts, today, blueCard });
          const unitOf = Object.fromEntries(appts.map((a) => [a.id, a.unit_id || null]));
          for (const role of ev.roles) for (const q of role.requirements.filter((x) => x.level === 'mandatory')) {
            const expired = q.result === 'expired';
            const soon = org.notify_expiring && ['expiring', 'grace'].includes(q.result);
            if (!expired && !soon) continue;
            rows.push({ name: `${mem.given_name} ${mem.family_name}`.trim(), qual: q.label, unitId: unitOf[role.appointmentId], expired, expires: q.expires, daysLeft: q.daysLeft, membershipId: mem.id });
          }
        }
        for (const t of team.filter((x) => x.org_id === org.id)) {
          if (already.has(`${org.id}|${t.email}`)) continue;
          const scope = t.unit_id ? subtree(units, t.unit_id) : null;
          const mine = rows.filter((r) => unitInScope(scope, r.unitId));
          // One line per person and qualification, even if several roles need it
          const seen = new Set();
          const items = mine.filter((r) => { const k = r.membershipId + r.qual; if (seen.has(k)) return false; seen.add(k); return true; })
            .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
            .map((r) => ({ name: `${r.name}: ${r.qual}`, tone: r.expired ? 'bad' : 'warn', detail: r.expires ? whenText(r.daysLeft ?? daysBetween(today, r.expires), r.expires) : 'Expired', membershipId: r.membershipId }));
          if (!items.length) continue;
          const expiredN = items.filter((i) => i.tone === 'bad').length;
          const { html, text } = emailLayout(env, {
            heading: expiredN ? `${expiredN} expired qualification${expiredN === 1 ? '' : 's'}` : 'Qualifications expiring soon',
            intro: `Hi ${t.given_name || 'there'}, here’s your ${org.notify_frequency === 'daily' ? 'daily' : 'weekly'} summary for ${org.name}. Staff have been reminded automatically; you can also send a reminder from the organisation portal.`,
            items, button: { label: 'Open the organisation portal', path: '/org/#/overview' },
            footer: `You get this because you’re an admin for ${org.name}. Your organisation chooses when these are sent (${org.notify_frequency === 'weekly' ? `weekly on ${WEEKDAYS[org.notify_weekday]}` : 'daily'}) on the Reminders page.`,
          });
          msgs.push({ forDay: today, to: t.email, personId: t.person_id, orgId: org.id, kind: 'org_digest', subject: `${org.name}: ${expiredN ? `${expiredN} expired` : `${items.length} expiring soon`}`, html, text, items });
        }
      }
    }
    const sent = await sendEmails(env, msgs);
    summary.organisations = sent.length;
    summary.emails.push(...sent.map((m) => ({ to: m.to, subject: m.subject, status: m.status })));
  }

  // ---------------------------------------------------------------- monthly compliance report (1st of the month)
  if ((!only || only === 'monthly') && (today.endsWith('-01') || only === 'monthly')) {
    const orgs = await all(db, 'SELECT * FROM organisations WHERE monthly_report = 1 AND is_demo = 0');
    const msgs = [];
    if (orgs.length) {
      const ids = orgs.map((o) => o.id);
      const already = new Set((await all(db, "SELECT org_id || '|' || to_email AS k FROM email_log WHERE kind = 'org_monthly' AND for_day = ?", today)).map((r) => r.k));
      const mems = await all(db, `SELECT m.id, m.org_id, m.person_id FROM memberships m WHERE m.status = 'active' AND m.org_id IN (${ids.map(() => '?').join(',')})`, ...ids);
      const owners = await all(db, `SELECT u.org_id, u.person_id, pe.email, pe.given_name FROM org_users u JOIN people pe ON pe.id = u.person_id
        WHERE u.role IN ('owner','admin') AND u.unit_id IS NULL AND pe.email != '' AND u.org_id IN (${ids.map(() => '?').join(',')})`, ...ids);
      const bulk = await loadPeopleBulk(db, mems.map((m) => m.person_id), today);
      const blueCard = await loadBlueCard(db, { orgIds: ids });
      const month = new Date(`${today}T00:00:00Z`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      for (const org of orgs) {
        let withRoles = 0, compliant = 0, expired = 0;
        for (const mem of mems.filter((x) => x.org_id === org.id)) {
          const { records, appts, approvals } = bulk.get(mem.person_id);
          const ev = evaluateForOrg({ orgId: org.id, catalogue, records, approvals, appointments: appts, today, blueCard });
          if (['no_roles', 'starting'].includes(ev.overall)) continue;
          withRoles++;
          if (['cleared', 'cleared_due_soon'].includes(ev.overall)) compliant++;
          expired += ev.roles.flatMap((r) => r.requirements).filter((q) => q.level === 'mandatory' && q.result === 'expired').length;
        }
        const pct = withRoles ? Math.round((compliant / withRoles) * 100) : null;
        for (const t of owners.filter((x) => x.org_id === org.id)) {
          if (already.has(`${org.id}|${t.email}`)) continue;
          const { html, text } = emailLayout(env, {
            heading: `${month} compliance report`,
            intro: `Hi ${t.given_name || 'there'}, here’s ${org.name} at the start of ${month}. Open the portal for the full report you can print or save as a PDF for audits.`,
            items: [
              { name: 'Compliant', tone: pct === 100 ? 'ok' : 'warn', detail: withRoles ? `${compliant} of ${withRoles} people (${pct}%)` : 'No one holds a role yet' },
              ...(withRoles - compliant ? [{ name: 'Not compliant', tone: 'bad', detail: `${withRoles - compliant} ${withRoles - compliant === 1 ? 'person' : 'people'}` }] : []),
              ...(expired ? [{ name: 'Expired qualifications', tone: 'bad', detail: String(expired) }] : []),
            ],
            button: { label: 'Open the compliance report', path: `/org/?org=${encodeURIComponent(org.id)}#/reports?audit=1` },
            footer: `You get this because monthly reports are switched on for ${org.name} (Reports page).`,
          });
          msgs.push({ forDay: today, to: t.email, personId: t.person_id, orgId: org.id, kind: 'org_monthly', subject: `${org.name}: ${month} compliance report`, html, text,
            notify: { link: `/org/?org=${encodeURIComponent(org.id)}#/reports?audit=1`, tone: pct === 100 ? null : 'warn' } });
        }
      }
    }
    const sent = await sendEmails(env, msgs);
    summary.monthly = sent.length;
    summary.emails.push(...sent.map((m) => ({ to: m.to, subject: m.subject, status: m.status })));
  }
  return summary;
}

// "Send reminder" from the organisation portal: what this person needs to sort out for the organisation's roles
// ---------------------------------------------------------------- getting ready to start
// For a role that hasn't started yet (or starts today) and isn't ready: remind the person as soon as
// they're linked, then 14, 7, 3 and 1 days before the start, and on the day. Nothing is sent once
// they're ready, or if everything left is only waiting on the organisation or SportsVIA.
export const START_MARKS = { 14: 'd14', 7: 'd7', 3: 'd3', 1: 'd1', 0: 'd0' };
const STEP = { missing: 'Not added yet', expired: 'Expired: add the renewal', incomplete: 'Some details are missing', wrong_state: 'Not valid in this state: add the right one', unavailable: 'Ask your organisation' };
export async function runStartReminders(env, { today = todayBrisbane(), personIds = null } = {}) {
  const db = env.DB;
  const ids = personIds ? personIds.filter(Boolean) : null;
  if (ids && !ids.length) return { sent: 0 };
  const rows = await all(db, `SELECT a.id, a.person_id, a.org_id, a.start_date, p.email, p.given_name, p.email_reminders, o.name AS org_name
    FROM appointments a JOIN memberships m ON m.id = a.membership_id JOIN people p ON p.id = a.person_id JOIN organisations o ON o.id = a.org_id
    WHERE m.status = 'active' AND a.start_date >= ? AND (a.end_date IS NULL OR a.end_date > ?) AND p.email != '' AND p.is_demo = 0 AND o.is_demo = 0
    ${ids ? `AND a.person_id IN (${ids.map(() => '?').join(',')})` : ''}`, today, today, ...(ids || []));
  if (!rows.length) return { sent: 0 };
  const catalogue = await loadCatalogue(db);
  const people = [...new Set(rows.map((r) => r.person_id))];
  const bulk = await loadPeopleBulk(db, people, today);
  const blueCard = await loadBlueCard(db, { orgIds: [...new Set(rows.map((r) => r.org_id))] });
  const marks = new Set((await all(db, `SELECT appointment_id || '|' || mark AS k FROM start_reminder_marks WHERE appointment_id IN (${rows.map(() => '?').join(',')})`, ...rows.map((r) => r.id))).map((x) => x.k));
  const msgs = [], newMarks = [];
  const groups = new Map(); // person|org -> appointments
  for (const r of rows) { const k = `${r.person_id}|${r.org_id}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  for (const list of groups.values()) {
    const { person_id: personId, org_id: orgId, email, given_name: given, email_reminders: emailOn, org_name: orgName } = list[0];
    const { records, appts, approvals } = bulk.get(personId);
    const ev = evaluateForOrg({ orgId, catalogue, records, approvals, appointments: appts, today, blueCard });
    const roles = [];
    for (const a of list) {
      const role = ev.roles.find((x) => x.appointmentId === a.id);
      if (!role || role.ended) continue;
      const days = daysBetween(today, a.start_date);
      const notReady = role.upcoming ? !role.ready : role.status === 'not_cleared';
      if (!notReady) continue;
      const theirs = role.blocking.filter((q) => q.result !== 'pending' && !q.blueCard?.notice);
      if (!theirs.length) continue; // only waiting on others
      const mark = !marks.has(`${a.id}|linked`) ? 'linked' : START_MARKS[days];
      if (!mark || marks.has(`${a.id}|${mark}`)) continue;
      roles.push({ a, role, days, mark, theirs });
    }
    if (!roles.length) continue;
    const first = roles.slice().sort((x, y) => x.days - y.days)[0];
    const items = [], seen = new Set();
    for (const { role, theirs } of roles) for (const q of theirs) {
      if (seen.has(q.label)) continue; seen.add(q.label);
      items.push({ name: q.label, detail: `${STEP[q.result] || 'Needs attention'} · needed for ${role.positionName}`, tone: first.days <= 3 ? 'bad' : 'warn', qualTypeId: q.qualTypeId || null });
    }
    const when = first.days === 0 ? 'today' : first.days === 1 ? 'tomorrow' : `on ${dmy(first.a.start_date)}`;
    const subject = first.days === 0 ? `You start at ${orgName} today: ${items.length} thing${items.length === 1 ? '' : 's'} still needed`
      : first.mark === 'linked' ? `Get ready to start at ${orgName} ${when}`
      : `${first.days} day${first.days === 1 ? '' : 's'} until you start at ${orgName}: ${items.length} thing${items.length === 1 ? '' : 's'} still needed`;
    const { html, text } = emailLayout(env, {
      heading: first.days === 0 ? 'You start today' : 'Get ready to start',
      intro: `Hi ${given || 'there'}, you start as ${roles.map((x) => x.role.positionName).join(' and ')} at ${orgName} ${when}. ${orgName} needs ${items.length === 1 ? 'this' : 'these'} before you start. Add ${items.length === 1 ? 'it' : 'them'} in your SportsVIA Passport so ${orgName} can check ${items.length === 1 ? 'it' : 'them'} in time.`,
      items, button: { label: 'Open my passport', path: '/' },
      footer: `You get these because ${orgName} has linked you to a role on SportsVIA. Email reminders can be turned off in Me › Email reminders; you’ll still see them in the app.`,
    });
    msgs.push({ emailOff: !emailOn, forDay: today, to: email, personId, orgId, kind: 'start', subject, html, text, items });
    for (const x of roles) { newMarks.push([x.a.id, x.mark]); if (x.mark !== 'linked' && !marks.has(`${x.a.id}|linked`)) newMarks.push([x.a.id, 'linked']); }
  }
  const sent = await sendEmails(env, msgs);
  for (let i = 0; i < newMarks.length; i += 50) {
    await db.batch(newMarks.slice(i, i + 50).map(([id, mark]) => db.prepare('INSERT OR IGNORE INTO start_reminder_marks (appointment_id, mark, sent_on) VALUES (?, ?, ?)').bind(id, mark, today)));
  }
  return { sent: sent.length, emails: sent.map((m) => ({ to: m.to, subject: m.subject, status: m.status })) };
}

export function manualReminder(env, { org, person, ev, sentBy, places }) {
  const items = [];
  const seen = new Set();
  for (const role of ev.roles) for (const q of role.requirements.filter((x) => x.level === 'mandatory')) {
    if (seen.has(q.label)) continue;
    let detail = null, tone = 'bad';
    if (q.result === 'missing') detail = q.qualKind === 'training' ? `Not completed yet · ${org.name} records this` : 'Not added yet';
    else if (q.result === 'expired') detail = whenText(q.daysLeft ?? -1, q.expires);
    else if (q.result === 'incomplete') detail = 'Some details are missing';
    else if (['expiring', 'grace'].includes(q.result)) { detail = whenText(q.daysLeft, q.expires); tone = 'warn'; }
    else if (q.result === 'due_after_start') { detail = `Needed by ${dmy(q.dueBy)}`; tone = 'warn'; }
    if (detail && role.upcoming) { detail += ` · needed before you start ${dmy(role.startDate)}`; tone = 'warn'; }
    if (!detail) continue;
    seen.add(q.label);
    items.push({ name: q.label, detail, tone, qualTypeId: q.qualTypeId || null, role: role.positionName + (places?.[role.appointmentId] ? ` (${places[role.appointmentId]})` : '') });
  }
  if (!items.length) return null;
  const { html, text } = emailLayout(env, {
    heading: `A reminder from ${org.name}`,
    intro: `Hi ${person.given_name || 'there'}, ${org.name} needs these qualifications to be up to date for your role${ev.roles.length === 1 ? '' : 's'}. Please add or renew them in your SportsVIA Passport.`,
    items, button: { label: 'Open my passport', path: '/' },
    footer: `${org.name} sent this reminder through SportsVIA.`,
  });
  return { to: person.email, personId: person.id, orgId: org.id, kind: 'manual', subject: `${org.name}: please update your qualifications`, html, text, items, sentBy };
}
