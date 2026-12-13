// Support: people (from their passport) and organisations (from the portal) ask SportsVIA for help.
// Each request has an ID like SR-1042, a thread of messages, and a status:
//   open (new or the customer replied) → in_progress (SportsVIA is on it) → waiting (on the customer) → resolved
// SportsVIA answers from the Control Centre. Replies reach the customer in the bell and by email.
import { json, HttpError, newId } from './util.js';
import { all, first, run, audit } from './data.js';
import { notify } from './notify.js';
import { sendEmails, emailLayout } from './email.js';

export const SUPPORT_TOPICS = {
  account: 'Signing in or my account',
  qualification: 'A qualification or certificate',
  digital_id: 'Digital ID or QR code',
  organisation: 'An organisation or my roles',
  portal: 'The organisation portal',
  billing: 'Plans, billing or invoices',
  data: 'My data or privacy',
  idea: 'An idea or feedback',
  other: 'Something else',
};
// Common fixes, shown on the Support pages before someone raises a request. Add to this as new ones turn up.
export const TROUBLESHOOTING = [
  { id: 'samsung-contrast', title: 'Text looks green or the colours look wrong (Samsung phones)',
    body: 'Samsung Internet’s High contrast mode recolours websites, which can turn SportsVIA’s text green. In Samsung Internet, open the menu (☰), go to Settings, then Accessibility, and turn off High contrast mode.' },
  { id: 'qr-signal', title: 'My Digital ID QR code won’t load',
    body: 'A live code is made by SportsVIA each minute, so it needs an internet connection. Connect to Wi-Fi or mobile data and open your Digital ID again. Your details still show from your last saved copy when you’re not connected.' },
  { id: 'sign-in-email', title: 'I didn’t get my sign-in email',
    body: 'Check your junk or spam folder, and that you typed your email address correctly. Sign-in links only work once and for a short time, so ask for a new one if it’s been a while.' },
  { id: 'two-step-phone', title: 'I’ve lost the phone with my authenticator app',
    body: 'Enter one of the recovery codes you saved when you turned on two-step sign-in, instead of the 6-digit code. If you don’t have them, raise a request below.' },
  { id: 'old-version', title: 'Something looks out of date or isn’t working',
    body: 'Close SportsVIA completely and open it again, or pull down to refresh. SportsVIA updates itself, and this makes sure you have the latest version.' },
];
export const STATUS_WORD = { open: 'Open', in_progress: 'In progress', waiting: 'Waiting on you', resolved: 'Resolved' };
const ORG_ROLES = ['owner', 'admin', 'approver'];
const ref = (r) => `SR-${r.seq}`;
const MAX_PHOTO = 4 * 1024 * 1024;

// A photo sent as a data URL (a screenshot): checked and stored privately
async function savePhoto(env, requestId, photo) {
  if (!photo) return null;
  const m = String(photo).match(/^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new HttpError(400, 'The photo must be a PNG, JPEG, WebP or GIF image');
  const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
  if (bytes.length > MAX_PHOTO) throw new HttpError(400, 'The photo is too big. Up to 4 MB, please');
  const key = `support/${requestId}/${newId()}`;
  await env.DOCS.put(key, bytes, { httpMetadata: { contentType: m[1] } });
  return { key, type: m[1] };
}
const cleanText = (v, max) => String(v || '').replace(/\r/g, '').trim().slice(0, max);

function requestOut(r, extra = {}) {
  return { id: r.id, ref: ref(r), topic: r.topic, topicName: SUPPORT_TOPICS[r.topic] || r.topic, subject: r.subject, status: r.status, statusWord: STATUS_WORD[r.status] || r.status,
    priority: r.priority, orgId: r.org_id || null, orgName: r.org_name || null, createdAt: r.created_at, updatedAt: r.updated_at, resolvedAt: r.resolved_at, ...extra };
}
function messageOut(m, base, staffView) {
  return { id: m.id, fromStaff: !!m.from_staff, internal: !!m.internal, body: m.body, event: m.event, at: m.created_at,
    by: m.from_staff ? (staffView ? `${m.given_name || ''} ${m.family_name || ''}`.trim() || 'SportsVIA' : 'SportsVIA support') : `${m.given_name || ''} ${m.family_name || ''}`.trim() || 'You',
    photoUrl: m.photo_key ? `${base}/messages/${m.id}/photo` : null };
}
async function thread(db, r, base, staffView) {
  const msgs = await all(db, `SELECT sm.*, pe.given_name, pe.family_name FROM support_messages sm LEFT JOIN people pe ON pe.id = sm.author_id
    WHERE sm.request_id = ? ${staffView ? '' : 'AND sm.internal = 0'} ORDER BY sm.created_at, sm.rowid`, r.id);
  return msgs.map((m) => messageOut(m, base, staffView));
}
async function photoResponse(env, db, requestId, messageId, staffView) {
  const m = await first(db, 'SELECT * FROM support_messages WHERE id = ? AND request_id = ?', messageId, requestId);
  if (!m || !m.photo_key || (m.internal && !staffView)) throw new HttpError(404, 'Not found');
  const obj = await env.DOCS.get(m.photo_key);
  if (!obj) throw new HttpError(404, 'Not found');
  return new Response(obj.body, { headers: { 'content-type': m.photo_type || 'image/png', 'cache-control': 'private, max-age=3600' } });
}
// The SportsVIA team members who handle support (told when something new comes in)
async function supportTeam(db) {
  const rows = await all(db, "SELECT p.id, p.platform_role, r.perms FROM people p LEFT JOIN sv_roles r ON r.id = p.platform_role WHERE p.is_platform_admin = 1");
  return rows.filter((p) => p.platform_role === 'owner' || String(p.perms || '').includes('support')).map((p) => p.id);
}

// ---- the customer side: /api/support (own requests) and /api/org/:id/support (an organisation's)
// orgCtx: { orgId, role } when called from the organisation portal
export async function customerSupportApi(request, env, person, p, orgCtx = null) {
  const db = env.DB, m = request.method;
  const base = orgCtx ? `/api/org/${encodeURIComponent(orgCtx.orgId)}/support` : '/api/support';
  if (orgCtx && !ORG_ROLES.includes(orgCtx.role)) throw new HttpError(403, 'Only owners, admins and approvers can see the organisation’s support requests');
  // Which requests this person can see here
  const mine = async (id) => {
    const r = await first(db, 'SELECT r.*, o.name AS org_name FROM support_requests r LEFT JOIN organisations o ON o.id = r.org_id WHERE r.id = ?', id);
    if (!r) return null;
    if (orgCtx ? r.org_id === orgCtx.orgId : (r.person_id === person.id && !r.org_id)) return r;
    return null;
  };
  if (p === '' && m === 'GET') {
    const rows = orgCtx
      ? await all(db, 'SELECT r.*, o.name AS org_name, pe.given_name, pe.family_name FROM support_requests r LEFT JOIN organisations o ON o.id = r.org_id LEFT JOIN people pe ON pe.id = r.person_id WHERE r.org_id = ? ORDER BY r.status = \'resolved\', r.updated_at DESC LIMIT 200', orgCtx.orgId)
      : await all(db, 'SELECT r.*, NULL AS org_name FROM support_requests r WHERE r.person_id = ? AND r.org_id IS NULL ORDER BY r.status = \'resolved\', r.updated_at DESC LIMIT 200', person.id);
    return json({ topics: SUPPORT_TOPICS, fixes: TROUBLESHOOTING, requests: rows.map((r) => requestOut(r, { unread: !!r.unread_customer, raisedBy: orgCtx ? `${r.given_name || ''} ${r.family_name || ''}`.trim() : undefined })) });
  }
  if (p === '' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    const topic = SUPPORT_TOPICS[body.topic] ? body.topic : 'other';
    const subject = cleanText(body.subject, 120), message = cleanText(body.message, 5000);
    if (!subject) throw new HttpError(400, 'Give your request a short subject');
    if (message.length < 5) throw new HttpError(400, 'Tell us a bit more about what you need');
    const open = await first(db, "SELECT count(*) AS n FROM support_requests WHERE person_id = ? AND created_at > datetime('now', '-1 hour')", person.id);
    if (open.n >= 10) throw new HttpError(429, 'That’s a lot of requests in the last hour. Please add to an existing one instead.');
    const id = newId();
    const seq = ((await first(db, 'SELECT max(seq) AS s FROM support_requests'))?.s || 1000) + 1;
    const photo = await savePhoto(env, id, body.photo);
    await db.batch([
      db.prepare('INSERT INTO support_requests (id, seq, person_id, org_id, topic, subject) VALUES (?, ?, ?, ?, ?, ?)').bind(id, seq, person.id, orgCtx?.orgId || null, topic, subject),
      db.prepare('INSERT INTO support_messages (id, request_id, author_id, body, photo_key, photo_type) VALUES (?, ?, ?, ?, ?, ?)').bind(newId(), id, person.id, message, photo?.key || null, photo?.type || null),
    ]);
    await audit(db, person.id, 'support_requested', 'support', id, { ref: `SR-${seq}`, topic, orgId: orgCtx?.orgId || null });
    const team = (await supportTeam(db)).filter((x) => x !== person.id);
    if (team.length) await notify(db, team.map((pid) => ({ personId: pid, audience: 'sportsvia', kind: 'support_new', link: `/admin/#/support?id=${id}`, tone: 'warn',
      title: `New support request SR-${seq}`, body: subject })));
    return json({ id, ref: `SR-${seq}` }, 201);
  }
  const match = p.match(/^\/([\w-]+)(\/.*)?$/);
  if (!match) return null;
  const r = await mine(match[1]);
  if (!r) throw new HttpError(404, 'We couldn’t find that request');
  const rest = match[2] || '';
  if (rest === '' && m === 'GET') {
    if (r.unread_customer) await run(db, 'UPDATE support_requests SET unread_customer = 0 WHERE id = ?', r.id);
    return json({ ...requestOut(r), messages: await thread(db, r, `${base}/${r.id}`, false) });
  }
  const ph = rest.match(/^\/messages\/([\w-]+)\/photo$/);
  if (ph && m === 'GET') return photoResponse(env, db, r.id, ph[1], false);
  if (rest === '/messages' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    const message = cleanText(body.message, 5000);
    if (!message && !body.photo) throw new HttpError(400, 'Write a message or add a photo');
    const photo = await savePhoto(env, r.id, body.photo);
    // A reply re-opens a resolved request, and takes it off "waiting on you"
    const status = ['resolved', 'waiting'].includes(r.status) ? 'open' : r.status;
    await db.batch([
      db.prepare('INSERT INTO support_messages (id, request_id, author_id, body, photo_key, photo_type, event) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(newId(), r.id, person.id, message || null, photo?.key || null, photo?.type || null, r.status === 'resolved' ? 'reopened' : null),
      db.prepare("UPDATE support_requests SET status = ?, unread_staff = 1, updated_at = datetime('now'), resolved_at = NULL WHERE id = ?").bind(status, r.id),
    ]);
    const team = await supportTeam(db);
    const notifyTo = r.assigned_to ? [r.assigned_to] : team;
    if (notifyTo.length) await notify(db, notifyTo.filter((x) => x !== person.id).map((pid) => ({ personId: pid, audience: 'sportsvia', kind: 'support_reply', link: `/admin/#/support?id=${r.id}`,
      title: `Reply on ${ref(r)}`, body: (message || 'Sent a photo').slice(0, 140) })));
    return json({ ok: true, status });
  }
  if (rest === '/resolve' && m === 'POST') {
    if (r.status === 'resolved') return json({ ok: true });
    await db.batch([
      db.prepare("UPDATE support_requests SET status = 'resolved', resolved_at = datetime('now'), updated_at = datetime('now'), unread_staff = 1 WHERE id = ?").bind(r.id),
      db.prepare("INSERT INTO support_messages (id, request_id, author_id, event) VALUES (?, ?, ?, 'resolved_by_customer')").bind(newId(), r.id, person.id),
    ]);
    await audit(db, person.id, 'support_resolved', 'support', r.id, { ref: ref(r), by: 'customer' });
    return json({ ok: true });
  }
  return null;
}

// ---- the Control Centre side: /api/admin/support
export async function adminSupportApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  if (p === '/admin/support' && m === 'GET') {
    const status = new URL(request.url).searchParams.get('status') || 'active';
    const where = status === 'active' ? "r.status != 'resolved'" : status === 'all' ? '1 = 1' : 'r.status = ?';
    const rows = await all(db, `SELECT r.*, o.name AS org_name, pe.given_name, pe.family_name, pe.email, pe.public_id, a.given_name AS a_given,
        (SELECT body FROM support_messages sm WHERE sm.request_id = r.id AND sm.internal = 0 AND sm.body IS NOT NULL ORDER BY sm.created_at DESC, sm.rowid DESC LIMIT 1) AS last_body
      FROM support_requests r LEFT JOIN organisations o ON o.id = r.org_id LEFT JOIN people pe ON pe.id = r.person_id LEFT JOIN people a ON a.id = r.assigned_to
      WHERE ${where} ORDER BY r.priority = 'high' DESC, r.unread_staff DESC, r.updated_at DESC LIMIT 300`, ...(['active', 'all'].includes(status) ? [] : [status]));
    const counts = Object.fromEntries((await all(db, 'SELECT status, count(*) AS n FROM support_requests GROUP BY status')).map((x) => [x.status, x.n]));
    return json({ counts, statusWords: STATUS_WORD, topics: SUPPORT_TOPICS, requests: rows.map((r) => requestOut(r, {
      unread: !!r.unread_staff, person: { name: `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email, email: r.email, publicId: r.public_id },
      assignedTo: r.assigned_to ? { id: r.assigned_to, name: r.a_given || 'Someone', me: r.assigned_to === person.id } : null, last: (r.last_body || '').slice(0, 160) })) });
  }
  const match = p.match(/^\/admin\/support\/([\w-]+)(\/.*)?$/);
  if (!match) return null;
  const r = await first(db, `SELECT r.*, o.name AS org_name, pe.given_name, pe.family_name, pe.email, pe.public_id, pe.phone FROM support_requests r
    LEFT JOIN organisations o ON o.id = r.org_id LEFT JOIN people pe ON pe.id = r.person_id WHERE r.id = ? OR ('SR-' || r.seq) = upper(?)`, match[1], match[1]);
  if (!r) throw new HttpError(404, 'No request with that ID');
  const rest = match[2] || '';
  const base = `/api/admin/support/${r.id}`;
  if (rest === '' && m === 'GET') {
    if (r.unread_staff) await run(db, 'UPDATE support_requests SET unread_staff = 0 WHERE id = ?', r.id);
    const team = await all(db, "SELECT id, given_name, family_name FROM people WHERE is_platform_admin = 1 ORDER BY given_name");
    const others = await all(db, "SELECT id, seq, subject, status, created_at FROM support_requests WHERE person_id = ? AND id != ? ORDER BY created_at DESC LIMIT 5", r.person_id, r.id);
    return json({ ...requestOut(r), assignedTo: r.assigned_to || null,
      person: { id: r.person_id, name: `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email, email: r.email, publicId: r.public_id, phone: r.phone },
      team: team.map((t) => ({ id: t.id, name: `${t.given_name || ''} ${t.family_name || ''}`.trim() || 'Team member', me: t.id === person.id })),
      others: others.map((o) => ({ id: o.id, ref: `SR-${o.seq}`, subject: o.subject, status: o.status, statusWord: STATUS_WORD[o.status], createdAt: o.created_at })),
      messages: await thread(db, r, base, true) });
  }
  const ph = rest.match(/^\/messages\/([\w-]+)\/photo$/);
  if (ph && m === 'GET') return photoResponse(env, db, r.id, ph[1], true);
  if (rest === '/messages' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    const message = cleanText(body.message, 5000), internal = !!body.internal;
    if (!message && !body.photo) throw new HttpError(400, 'Write a message');
    const photo = await savePhoto(env, r.id, body.photo);
    // A reply to the customer: waiting on them (or resolved, if chosen). An internal note changes nothing they see.
    const next = internal ? r.status : body.resolve ? 'resolved' : 'waiting';
    const stmts = [db.prepare('INSERT INTO support_messages (id, request_id, author_id, from_staff, internal, body, photo_key, photo_type) VALUES (?, ?, ?, 1, ?, ?, ?, ?)')
      .bind(newId(), r.id, person.id, internal ? 1 : 0, message || null, photo?.key || null, photo?.type || null)];
    if (!internal) {
      stmts.push(db.prepare(`UPDATE support_requests SET status = ?, unread_customer = 1, updated_at = datetime('now'), assigned_to = COALESCE(assigned_to, ?),
        resolved_at = ${next === 'resolved' ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(next, person.id, r.id));
      if (next === 'resolved') stmts.push(db.prepare("INSERT INTO support_messages (id, request_id, author_id, from_staff, event) VALUES (?, ?, ?, 1, 'resolved')").bind(newId(), r.id, person.id));
    } else stmts.push(db.prepare("UPDATE support_requests SET updated_at = datetime('now') WHERE id = ?").bind(r.id));
    await db.batch(stmts);
    await audit(db, person.id, internal ? 'support_note' : 'support_replied', 'support', r.id, { ref: ref(r), status: next });
    if (!internal) await tellCustomer(env, r, message, next);
    return json({ ok: true, status: next });
  }
  if (rest === '/update' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    const sets = [], vals = [], events = [];
    if (body.status && STATUS_WORD[body.status] && body.status !== r.status) {
      sets.push('status = ?', `resolved_at = ${body.status === 'resolved' ? "datetime('now')" : 'NULL'}`); vals.push(body.status);
      events.push(body.status === 'resolved' ? 'resolved' : r.status === 'resolved' ? 'reopened' : `status:${body.status}`);
    }
    if (body.priority && ['normal', 'high'].includes(body.priority)) { sets.push('priority = ?'); vals.push(body.priority); }
    if (body.assignTo !== undefined) {
      const to = body.assignTo === 'me' ? person.id : body.assignTo || null;
      if (to && !(await first(db, 'SELECT 1 AS x FROM people WHERE id = ? AND is_platform_admin = 1', to))) throw new HttpError(400, 'That person isn’t on the SportsVIA team');
      sets.push('assigned_to = ?'); vals.push(to);
    }
    if (!sets.length) return json({ ok: true });
    const stmts = [db.prepare(`UPDATE support_requests SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, r.id)];
    for (const ev of events) stmts.push(db.prepare('INSERT INTO support_messages (id, request_id, author_id, from_staff, event) VALUES (?, ?, ?, 1, ?)').bind(newId(), r.id, person.id, ev));
    if (body.status === 'resolved' && r.status !== 'resolved') stmts.push(db.prepare('UPDATE support_requests SET unread_customer = 1 WHERE id = ?').bind(r.id));
    await db.batch(stmts);
    await audit(db, person.id, 'support_updated', 'support', r.id, { ref: ref(r), status: body.status, priority: body.priority, assignTo: body.assignTo });
    if (body.status === 'resolved' && r.status !== 'resolved') await tellCustomer(env, r, null, 'resolved');
    return json({ ok: true });
  }
  return null;
}

// The customer hears about a reply (or completion): in the bell, and by email
async function tellCustomer(env, r, message, status) {
  const link = r.org_id ? `/org/?org=${encodeURIComponent(r.org_id)}#/support?r=${r.id}` : `/#/support/${r.id}`;
  const heading = status === 'resolved' ? `${ref(r)} is resolved` : `SportsVIA replied to ${ref(r)}`;
  const intro = status === 'resolved'
    ? `We’ve marked your request “${r.subject}” as resolved.${message ? '' : ' If you still need help, reply and it will open again.'}`
    : `We’ve replied to your request “${r.subject}”.`;
  const { html, text } = emailLayout(env, { heading, intro, sections: message ? [{ title: 'Our reply', text: message.slice(0, 1500) }] : [], button: { label: 'Open the request', path: link },
    footer: 'Reply in SportsVIA so the whole conversation stays together.' });
  await sendEmails(env, [{ to: r.email, personId: r.person_id, orgId: r.org_id || null, kind: 'support_reply', subject: heading, html, text,
    notify: { audience: r.org_id ? 'org' : 'staff', title: heading, body: message ? message.slice(0, 140) : 'Reply if you still need help.', link, tone: status === 'resolved' ? 'ok' : null } }]);
}
