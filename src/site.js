// The public website's API: the contact form. Enquiries show in the Control Centre.
import { json, HttpError, newId } from './util.js';
import { all, run, audit } from './data.js';
import { limit } from './security.js';

export async function siteApi(request, env, p) {
  if (p === '/site/enquiry' && request.method === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (b.website) return json({ ok: true }); // hidden field only bots fill in
    const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const e = { name: s(b.name, 100), email: s(b.email, 200).toLowerCase(), organisation: s(b.organisation, 150), people: s(b.people, 30), message: s(b.message, 3000) };
    if (e.name.length < 2) throw new HttpError(400, 'Please tell us your name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.email)) throw new HttpError(400, 'Please check your email address');
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    await limit(env.DB, `enquiry:${ip}`, 5, 60, 'Thanks, we’ve already got your message. Please wait a little before sending another.');
    await run(env.DB, 'INSERT INTO enquiries (id, name, email, organisation, people, message) VALUES (?, ?, ?, ?, ?, ?)', newId(), e.name, e.email, e.organisation || null, e.people || null, e.message || null);
    return json({ ok: true }, 201);
  }
  return null;
}

// Control Centre: list enquiries, mark one handled (or not)
export async function adminEnquiries(request, env, person, p) {
  if (p === '/admin/enquiries' && request.method === 'GET') {
    const rows = await all(env.DB, 'SELECT * FROM enquiries ORDER BY handled_at IS NOT NULL, created_at DESC LIMIT 200');
    return json(rows.map((r) => ({ id: r.id, name: r.name, email: r.email, phone: r.phone || null, orgId: r.org_id || null, signup: /^Started a free trial sign-up/.test(r.message || ''), organisation: r.organisation, people: r.people, message: r.message, createdAt: r.created_at, handledAt: r.handled_at, stage: r.stage || 'new', notes: r.notes || null })));
  }
  const m = p.match(/^\/admin\/enquiries\/([\w-]+)$/);
  if (m && request.method === 'POST') {
    const { handled } = await request.json().catch(() => ({}));
    await run(env.DB, `UPDATE enquiries SET handled_at = ${handled ? "datetime('now')" : 'NULL'} WHERE id = ?`, m[1]);
    await audit(env.DB, person.id, 'enquiry_handled', 'enquiry', m[1], { handled: !!handled });
    return json({ ok: true });
  }
  return null;
}
