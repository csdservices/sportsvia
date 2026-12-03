// SportsVIA staff app – Cloudflare Worker entry point.
// Serves the API under /api, the sign-in link handler, the public ID
// verification page under /v/<code>, and the static app from /public.
import { json, error, HttpError, randomToken, newId, sha256, hmacHex, getCookie, cookie, isDate, todayBrisbane, escapeHtml, parseJSON } from './util.js';
import { all, first, run, audit, loadCatalogue, personSummary } from './data.js';
import { renderVerifyPage } from './verify-page.js';

const SESSION_COOKIE = 'sv_session';
const SESSION_DAYS = 30;
const LOGIN_TOKEN_MINUTES = 15;
const ID_WINDOW_MS = 60_000; // QR code changes every minute
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 3;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'application/pdf']);

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return error(e.status, e.message);
      console.error(e);
      return error(500, 'Something went wrong. Please try again.');
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname.startsWith('/api/')) {
    // Block cross-site form posts: state-changing calls must come from our own pages
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) throw new HttpError(403, 'Bad origin');
    }
    return api(request, env, url);
  }
  if (pathname === '/auth/verify') return verifyLogin(request, env, url);
  if (pathname.startsWith('/v/')) return verifyIdPage(env, url, decodeURIComponent(pathname.slice(3)));
  return env.ASSETS.fetch(request);
}

// ------------------------------------------------------------------ API
async function api(request, env, url) {
  const p = url.pathname.replace(/^\/api/, '');
  const m = request.method;
  const db = env.DB;

  // Public endpoints
  if (p === '/auth/request' && m === 'POST') return requestLogin(request, env, url);
  if (p === '/config' && m === 'GET') return json({ devAuth: env.AUTH_MODE === 'dev' });

  // Everything below needs a signed-in person
  const person = await currentPerson(request, env);
  if (!person) throw new HttpError(401, 'Please sign in');

  if (p === '/auth/logout' && m === 'POST') {
    const token = getCookie(request, SESSION_COOKIE);
    if (token) await run(db, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
    return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, secure: isSecure(url) }) });
  }

  if (p === '/me' && m === 'GET') return json(await personSummary(db, person));

  if (p === '/profile' && m === 'POST') {
    const body = await request.json();
    const given = String(body.givenName || '').trim().slice(0, 60);
    const family = String(body.familyName || '').trim().slice(0, 60);
    if (!given || !family) throw new HttpError(400, 'Please enter your first and last name');
    await run(db, 'UPDATE people SET given_name = ?, family_name = ? WHERE id = ?', given, family, person.id);
    return json({ ok: true });
  }

  if (p === '/organisations' && m === 'GET') return json(await all(db, 'SELECT id, name FROM organisations ORDER BY name'));

  let match;
  if ((match = p.match(/^\/organisations\/([^/]+)\/positions$/)) && m === 'GET') {
    return json(await all(db, 'SELECT id, department, name FROM positions WHERE org_id = ? AND active = 1 ORDER BY department, name', match[1]));
  }

  if (p === '/appointments' && m === 'POST') {
    const body = await request.json();
    const pos = await first(db, 'SELECT id, org_id FROM positions WHERE id = ? AND active = 1', body.positionId);
    if (!pos) throw new HttpError(400, 'Unknown position');
    const start = isDate(body.startDate) ? body.startDate : todayBrisbane();
    const dup = await first(db, 'SELECT id FROM appointments WHERE person_id = ? AND position_id = ? AND end_date IS NULL', person.id, pos.id);
    if (dup) return json({ id: dup.id });
    const id = newId();
    await run(db, 'INSERT INTO appointments (id, person_id, org_id, position_id, start_date) VALUES (?, ?, ?, ?, ?)', id, person.id, pos.org_id, pos.id, start);
    await audit(db, person.id, 'role_added', 'appointment', id, { positionId: pos.id });
    return json({ id }, 201);
  }
  if ((match = p.match(/^\/appointments\/([^/]+)$/)) && m === 'DELETE') {
    const r = await run(db, 'DELETE FROM appointments WHERE id = ? AND person_id = ?', match[1], person.id);
    if (!r.meta.changes) throw new HttpError(404, 'Not found');
    await audit(db, person.id, 'role_removed', 'appointment', match[1]);
    return json({ ok: true });
  }

  if (p === '/qualification-types' && m === 'GET') {
    const cat = await loadCatalogue(db);
    const orgs = (await all(db, 'SELECT DISTINCT org_id FROM appointments WHERE person_id = ?', person.id)).map((r) => r.org_id);
    const visible = Object.values(cat).filter((t) => !t.org_id || orgs.includes(t.org_id));
    return json(visible.map((t) => ({
      id: t.id, name: t.name, category: t.category, unitCode: t.unit_code, evidence: t.evidence,
      evidenceDocuments: t.evidence_documents, approvedProviders: t.approved_providers,
      needsMembership: t.needs_membership, allowsProvisional: !!t.allows_provisional, note: t.note,
      expiryType: t.expiry_rule.type, expiryYears: t.expiry_rule.years || null,
    })).sort((a, b) => a.name.localeCompare(b.name)));
  }

  if (p === '/records' && m === 'POST') return createRecord(request, env, person);

  if ((match = p.match(/^\/records\/([^/]+)$/))) {
    const rec = await first(db, 'SELECT * FROM qualification_records WHERE id = ?', match[1]);
    if (!rec || (rec.person_id !== person.id && !person.is_platform_admin)) throw new HttpError(404, 'Not found');
    if (m === 'GET') {
      const docs = await all(db, 'SELECT id, filename, content_type, size_bytes, uploaded_at FROM documents WHERE record_id = ?', rec.id);
      const trail = await all(db, `SELECT action, at, detail FROM audit_log WHERE entity = 'record' AND entity_id = ? ORDER BY id`, rec.id);
      return json({ documents: docs, trail: trail.map((t) => ({ ...t, detail: parseJSON(t.detail) })) });
    }
    if (m === 'DELETE') {
      if (rec.person_id !== person.id) throw new HttpError(403, 'Not allowed');
      if (rec.status !== 'submitted') throw new HttpError(400, 'Only submissions still awaiting verification can be withdrawn');
      await run(db, "UPDATE qualification_records SET status = 'withdrawn', updated_at = datetime('now') WHERE id = ?", rec.id);
      await audit(db, person.id, 'withdrawn', 'record', rec.id);
      return json({ ok: true });
    }
  }

  if ((match = p.match(/^\/documents\/([^/]+)$/)) && m === 'GET') {
    const doc = await first(db, `SELECT d.*, r.person_id FROM documents d JOIN qualification_records r ON r.id = d.record_id WHERE d.id = ?`, match[1]);
    if (!doc || (doc.person_id !== person.id && !person.is_platform_admin)) throw new HttpError(404, 'Not found');
    const obj = await env.DOCS.get(doc.storage_key);
    if (!obj) throw new HttpError(404, 'File missing');
    return new Response(obj.body, { headers: {
      'content-type': doc.content_type, 'cache-control': 'private, no-store',
      'content-disposition': `inline; filename="${doc.filename.replace(/"/g, '')}"`, 'x-content-type-options': 'nosniff',
    } });
  }

  if (p === '/id/code' && m === 'GET') {
    const now = Date.now();
    const window = Math.floor(now / ID_WINDOW_MS);
    const code = await idCode(env, person.public_id, window);
    return json({ code, url: `${url.origin}/v/${code}`, expiresInMs: (window + 1) * ID_WINDOW_MS - now });
  }

  // ---- SportsVIA verifier (platform admin) ----
  if (p.startsWith('/admin/')) {
    if (!person.is_platform_admin) throw new HttpError(403, 'Not allowed');
    if (p === '/admin/queue' && m === 'GET') {
      const rows = await all(db, `SELECT r.*, p.given_name, p.family_name, p.email, t.name AS qual_name, t.evidence, t.allows_provisional
        FROM qualification_records r JOIN people p ON p.id = r.person_id JOIN qualification_types t ON t.id = r.qual_type_id
        WHERE r.status = 'submitted' ORDER BY r.created_at`);
      const docs = rows.length ? await all(db, `SELECT id, record_id, filename, content_type FROM documents WHERE record_id IN (${rows.map(() => '?').join(',')})`, ...rows.map((r) => r.id)) : [];
      return json(rows.map((r) => ({ ...r, documents: docs.filter((d) => d.record_id === r.id) })));
    }
    if ((match = p.match(/^\/admin\/records\/([^/]+)\/review$/)) && m === 'POST') {
      const body = await request.json();
      const rec = await first(db, 'SELECT r.*, t.allows_provisional FROM qualification_records r JOIN qualification_types t ON t.id = r.qual_type_id WHERE r.id = ?', match[1]);
      if (!rec) throw new HttpError(404, 'Not found');
      const decision = body.decision;
      if (!['verified', 'provisional', 'rejected'].includes(decision)) throw new HttpError(400, 'Unknown decision');
      if (decision === 'provisional' && !rec.allows_provisional) throw new HttpError(400, 'This qualification cannot be accepted provisionally');
      if (decision === 'rejected' && !String(body.note || '').trim()) throw new HttpError(400, 'Please say why it was rejected so the person can fix it');
      // Verifier may correct dates read from the document
      const fix = {};
      for (const f of ['issue_date', 'expiry_date', 'last_update_date', 'membership_expiry']) {
        if (body[f] !== undefined) { if (body[f] && !isDate(body[f])) throw new HttpError(400, 'Bad date: ' + f); fix[f] = body[f] || null; }
      }
      const sets = Object.keys(fix).map((k) => `${k} = ?`);
      await run(db, `UPDATE qualification_records SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now')${sets.length ? ', ' + sets.join(', ') : ''} WHERE id = ?`,
        decision, body.note || null, person.id, ...Object.values(fix), rec.id);
      await audit(db, person.id, decision, 'record', rec.id, { note: body.note || null, corrections: fix });
      return json({ ok: true });
    }
  }

  throw new HttpError(404, 'Not found');
}

// ------------------------------------------------------------------ records
async function createRecord(request, env, person) {
  const db = env.DB;
  const form = await request.formData();
  const get = (k) => { const v = form.get(k); return typeof v === 'string' && v.trim() ? v.trim() : null; };
  const typeId = get('qualTypeId');
  const type = typeId && await first(db, 'SELECT * FROM qualification_types WHERE id = ? AND active = 1', typeId);
  if (!type) throw new HttpError(400, 'Please choose a qualification');
  if (type.org_id) {
    const member = await first(db, 'SELECT 1 AS ok FROM appointments WHERE person_id = ? AND org_id = ?', person.id, type.org_id);
    if (!member) throw new HttpError(400, 'This qualification belongs to another organisation');
  }
  const rule = parseJSON(type.expiry_rule, { type: 'none' });
  const fields = {
    issue_date: get('issueDate'), expiry_date: get('expiryDate'),
    last_update_date: get('lastUpdateDate'), membership_expiry: get('membershipExpiry'),
  };
  for (const [k, v] of Object.entries(fields)) if (v && !isDate(v)) throw new HttpError(400, 'Please check the date: ' + k);
  if (!fields.issue_date && !fields.expiry_date) throw new HttpError(400, 'Please enter the date it was issued or completed');
  if (fields.issue_date && fields.issue_date > todayBrisbane()) throw new HttpError(400, 'The issue date can’t be in the future');
  if (rule.type === 'membership_annual' && !fields.membership_expiry) throw new HttpError(400, `Please enter when your ${type.needs_membership || ''} membership expires`.replace('  ', ' '));

  const files = form.getAll('files').filter((f) => f && typeof f === 'object' && f.size > 0);
  if (!files.length) throw new HttpError(400, 'Please add a photo or PDF of your evidence');
  if (files.length > MAX_FILES) throw new HttpError(400, `Up to ${MAX_FILES} files please`);
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) throw new HttpError(400, `${f.name} is larger than 10 MB`);
    if (!ALLOWED_TYPES.has(f.type)) throw new HttpError(400, `${f.name}: please upload a photo (JPG, PNG, HEIC) or a PDF`);
  }

  const id = newId();
  const licence = get('licenceNumber');
  const note = get('note');
  await run(db, `INSERT INTO qualification_records (id, person_id, qual_type_id, licence_number, provider, issue_date, expiry_date, last_update_date, membership_expiry, status, review_note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?)`,
    id, person.id, type.id, licence ? licence.slice(0, 40) : null, (get('provider') || '').slice(0, 120) || null,
    fields.issue_date, fields.expiry_date, fields.last_update_date, fields.membership_expiry, note ? 'Staff note: ' + note.slice(0, 500) : null);
  for (const f of files) {
    const docId = newId();
    const safe = f.name.replace(/[^\w.\- ]+/g, '_').slice(-80) || 'evidence';
    const key = `records/${id}/${docId}-${safe}`;
    await env.DOCS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type } });
    await run(db, 'INSERT INTO documents (id, record_id, storage_key, filename, content_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)', docId, id, key, safe, f.type, f.size);
  }
  await audit(db, person.id, 'submitted', 'record', id, { files: files.length });
  return json({ id }, 201);
}

// ------------------------------------------------------------------ auth
const isSecure = (url) => url.protocol === 'https:' || url.hostname === 'localhost';

async function requestLogin(request, env, url) {
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'Please enter a valid email address');
  const token = randomToken();
  const expires = new Date(Date.now() + LOGIN_TOKEN_MINUTES * 60e3).toISOString();
  await run(env.DB, 'INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)', await sha256(token), email, expires);
  const link = `${url.origin}/auth/verify?token=${encodeURIComponent(token)}`;

  if (env.AUTH_MODE === 'dev') return json({ ok: true, devLink: link });

  if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new HttpError(500, 'Email sign-in is not set up yet');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM, to: [email], subject: 'Your SportsVIA sign-in link',
      html: `<p>Tap the button to sign in to SportsVIA. The link works once and expires in ${LOGIN_TOKEN_MINUTES} minutes.</p>
        <p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;border-radius:24px;background:#0B1A10;color:#C8F55A;font-weight:700;text-decoration:none">Sign in to SportsVIA</a></p>
        <p style="color:#666">If you didn’t ask for this, you can ignore this email.</p>`,
    }),
  });
  if (!res.ok) { console.error('Email send failed', res.status, await res.text()); throw new HttpError(502, 'We couldn’t send the email. Please try again.'); }
  return json({ ok: true });
}

async function verifyLogin(request, env, url) {
  const db = env.DB;
  const token = url.searchParams.get('token') || '';
  const row = token && await first(db, 'SELECT * FROM login_tokens WHERE token_hash = ?', await sha256(token));
  const fail = (msg) => new Response(null, { status: 302, headers: { location: '/#/login?error=' + encodeURIComponent(msg) } });
  if (!row || row.used_at) return fail('That sign-in link has already been used. Please request a new one.');
  if (row.expires_at < new Date().toISOString()) return fail('That sign-in link has expired. Please request a new one.');
  await run(db, "UPDATE login_tokens SET used_at = datetime('now') WHERE token_hash = ?", row.token_hash);

  let person = await first(db, 'SELECT * FROM people WHERE email = ?', row.email);
  if (!person) {
    const id = newId();
    let publicId;
    for (let i = 0; i < 5; i++) {
      const n = crypto.getRandomValues(new Uint32Array(2));
      publicId = `SV-${String(n[0] % 10000).padStart(4, '0')}-${String(n[1] % 10000).padStart(4, '0')}`;
      if (!(await first(db, 'SELECT 1 AS x FROM people WHERE public_id = ?', publicId))) break;
    }
    await run(db, "INSERT INTO people (id, public_id, email, given_name, family_name) VALUES (?, ?, ?, '', '')", id, publicId, row.email);
    person = await first(db, 'SELECT * FROM people WHERE id = ?', id);
    await audit(db, id, 'account_created', 'person', id);
  }
  const admins = String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  if (admins.includes(person.email.toLowerCase()) && !person.is_platform_admin) {
    await run(db, 'UPDATE people SET is_platform_admin = 1 WHERE id = ?', person.id);
  }
  const session = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString();
  await run(db, 'INSERT INTO sessions (token_hash, person_id, expires_at) VALUES (?, ?, ?)', await sha256(session), person.id, expires);
  await audit(db, person.id, 'signed_in', 'person', person.id);
  return new Response(null, { status: 302, headers: {
    location: '/#/', 'set-cookie': cookie(SESSION_COOKIE, session, { maxAge: SESSION_DAYS * 86400, secure: isSecure(url) }),
  } });
}

async function currentPerson(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  return first(env.DB, `SELECT p.* FROM sessions s JOIN people p ON p.id = s.person_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    await sha256(token), new Date().toISOString());
}

// ------------------------------------------------------------------ Digital ID
// The QR holds  <publicId>.<minute>.<signature>. It is only accepted for the
// current and previous minute, so a screenshot stops working quickly.
async function idCode(env, publicId, window) {
  const sig = (await hmacHex(env.ID_SECRET, `${publicId}.${window}`)).slice(0, 16);
  return `${publicId.replace(/-/g, '')}.${window.toString(36)}.${sig}`;
}

async function verifyIdPage(env, url, code) {
  const html = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const parts = code.split('.');
  if (parts.length !== 3 || !/^SV\d{8}$/.test(parts[0])) return html(renderVerifyPage({ kind: 'invalid' }), 404);
  const publicId = `SV-${parts[0].slice(2, 6)}-${parts[0].slice(6)}`;
  const window = parseInt(parts[1], 36);
  const nowWindow = Math.floor(Date.now() / ID_WINDOW_MS);
  if (!(await idCode(env, publicId, window)).endsWith(parts[2])) return html(renderVerifyPage({ kind: 'invalid' }), 404);
  if (window < nowWindow - 1 || window > nowWindow + 1) return html(renderVerifyPage({ kind: 'expired' }), 410);

  const person = await first(env.DB, 'SELECT * FROM people WHERE public_id = ?', publicId);
  if (!person) return html(renderVerifyPage({ kind: 'invalid' }), 404);
  const s = await personSummary(env.DB, person);
  await audit(env.DB, null, 'id_scanned', 'person', person.id);
  return html(renderVerifyPage({ kind: 'ok', summary: s, checkedAt: new Date() }));
}
