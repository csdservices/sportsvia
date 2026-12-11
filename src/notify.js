// In-app notifications: the bell in the passport and the organisation portal.
// Every email that has a person is also a notification, so reminders and alerts
// work even when email isn't set up or the person has turned emails off.
import { newId } from './util.js';
import { all, first, run } from './data.js';

const DEFAULT_LINK = { expiry: '/#/quals', manual: '/#/quals', invite: '/#/', org_digest: '/org/#/overview', bluecard: '/org/#/bluecard', org_monthly: '/org/#/reports?audit=1' };
const AUDIENCE = { org_digest: 'org', bluecard: 'org', org_monthly: 'org' };

// rows: [{ personId, audience, orgId, kind, title, body, link, tone }]
export function notificationStatements(db, rows) {
  return rows.filter((r) => r.personId && r.title).map((r) => db.prepare(
    'INSERT INTO notifications (id, person_id, audience, org_id, kind, title, body, link, tone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId(), r.personId, r.audience || AUDIENCE[r.kind] || 'staff', r.orgId || null, r.kind, String(r.title).slice(0, 200),
      r.body ? String(r.body).slice(0, 500) : null, r.link || DEFAULT_LINK[r.kind] || '/#/', r.tone || null));
}
export async function notify(db, rows) {
  const st = notificationStatements(db, rows);
  for (let i = 0; i < st.length; i += 50) await db.batch(st.slice(i, i + 50));
}

// What an email becomes in the bell
export function fromEmail(m) {
  if (m.notify === false || !m.personId) return null;
  const items = (m.items || []).filter((x) => x.name).map((x) => (x.detail ? `${x.name}: ${x.detail}` : x.name));
  return {
    personId: m.personId, orgId: m.orgId || null, kind: m.kind, audience: m.notify?.audience, title: m.notify?.title || m.subject,
    body: m.notify?.body || (items.length ? items.slice(0, 4).join(' · ') + (items.length > 4 ? ` and ${items.length - 4} more` : '') : null),
    link: m.notify?.link, tone: m.notify?.tone || ((m.items || []).some((x) => x.tone === 'bad') ? 'bad' : (m.items || []).some((x) => x.tone === 'warn') ? 'warn' : null),
  };
}

export async function listNotifications(db, personId, { audience, orgId } = {}) {
  const where = audience === 'org' ? "audience = 'org' AND org_id = ?" : "audience IN ('staff','sportsvia')";
  const args = audience === 'org' ? [orgId] : [];
  const rows = await all(db, `SELECT id, kind, title, body, link, tone, org_id, created_at, read_at FROM notifications WHERE person_id = ? AND ${where} ORDER BY created_at DESC LIMIT 50`, personId, ...args);
  const unread = await first(db, `SELECT count(*) AS n FROM notifications WHERE person_id = ? AND read_at IS NULL AND ${where}`, personId, ...args);
  return { unread: unread.n, items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, tone: r.tone, at: r.created_at, read: !!r.read_at })) };
}
export const markRead = (db, personId, { audience, orgId } = {}) => run(db,
  `UPDATE notifications SET read_at = datetime('now') WHERE person_id = ? AND read_at IS NULL AND ${audience === 'org' ? "audience = 'org' AND org_id = ?" : "audience IN ('staff','sportsvia')"}`,
  personId, ...(audience === 'org' ? [orgId] : []));

// A person removes notifications from their own list (one, or all of them)
export const deleteNotifications = (db, personId, id) => id
  ? run(db, "DELETE FROM notifications WHERE id = ? AND person_id = ? AND audience IN ('staff','sportsvia')", id, personId)
  : run(db, "DELETE FROM notifications WHERE person_id = ? AND audience IN ('staff','sportsvia')", personId);
