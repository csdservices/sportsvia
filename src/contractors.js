// Contractor compliance (Pro plan).
// An organisation lists what a contractor must have before they start (insurance, licences,
// inductions), adds its contractors, and sends each one a private upload link. Contractors
// upload certificates there, without an account; admins approve or reject them. A contractor is
// "Cleared to start" while every requirement for their trade has an approved, current item.
// Daily: contractors and admins hear 30 days before something expires, and when it does.
import { json, HttpError, newId, parseJSON, isDate, randomToken, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';
import { loadUnits, subtree, unitPath } from './structure.js';
import { notify } from './notify.js';
import { sendEmails, emailLayout } from './email.js';
import { limit } from './security.js';
import { orgsWith } from './plans.js';
import { cleanPhone } from './orgdetails.js';

export const KINDS = { insurance: 'Insurance', licence: 'Licence or registration', induction: 'Induction', other: 'Other' };
export const TRADES = ['Electrician', 'Plumber', 'Builder or carpenter', 'Cleaner', 'Pool or plant maintenance', 'Gardener or grounds', 'Painter', 'Air conditioning and refrigeration',
  'Pest control', 'Security', 'Catering', 'IT or audio-visual', 'Coach or instructor (contracted)', 'Equipment supplier or servicing', 'Other'];
// What a new organisation starts with (all editable)
const STARTERS = [
  { kind: 'insurance', name: 'Public liability insurance', minCover: 20000000, description: 'Certificate of currency showing the insured, the policy period and the amount covered.' },
  { kind: 'insurance', name: 'Workers’ compensation insurance', description: 'Certificate of currency. Sole traders without employees can upload their personal accident or income protection cover instead.' },
  { kind: 'licence', name: 'Trade licence', trades: ['Electrician', 'Plumber', 'Builder or carpenter', 'Air conditioning and refrigeration', 'Pest control', 'Security'], description: 'The licence for their trade, with its number and expiry.' },
  { kind: 'induction', name: 'Site induction', validMonths: 12, description: 'Completed with us before their first job: safety rules, emergency procedures, sign-in and child safety.' },
];
const MAX_FILE = 10 * 1024 * 1024;
const TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const EXT_TYPE = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const SOON_DAYS = 30;
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const addMonths = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const money = (n) => `$${Number(n).toLocaleString('en-AU')}`;
const ipOf = (request) => request.headers.get('cf-connecting-ip') || 'local';
const appBase = (env) => (env.APP_URL || '').replace(/\/$/, '');

// ---------------------------------------------------------------- status
const appliesTo = (req, trade) => { const t = parseJSON(req.trades, []) || []; return !t.length || t.includes(trade); };

// One requirement for one contractor: ok | soon | pending | rejected | expired | missing
export function requirementState(req, items, today) {
  const mine = items.filter((i) => i.requirement_id === req.id).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const good = mine.filter((i) => i.status === 'approved' && (!i.expires_on || i.expires_on >= today)).sort((a, b) => (b.expires_on || '9999').localeCompare(a.expires_on || '9999'))[0];
  const pending = mine.find((i) => i.status === 'pending');
  if (good) {
    const left = good.expires_on ? daysBetween(today, good.expires_on) : null;
    return { state: left !== null && left <= SOON_DAYS ? 'soon' : 'ok', item: good, expiresOn: good.expires_on || null, daysLeft: left, pending: pending || null };
  }
  if (pending) return { state: 'pending', item: pending };
  const latest = mine[0];
  if (!latest) return { state: 'missing' };
  if (latest.status === 'rejected') return { state: 'rejected', item: latest };
  return { state: 'expired', item: latest, expiresOn: latest.expires_on };
}
// The whole contractor: cleared | expiring | waiting (something to review) | not_cleared
export function contractorState(reqs, trade, items, today) {
  const list = reqs.filter((r) => r.active && appliesTo(r, trade)).map((r) => ({ req: r, ...requirementState(r, items, today) }));
  const bad = list.filter((x) => !['ok', 'soon'].includes(x.state));
  const state = !bad.length ? (list.some((x) => x.state === 'soon') ? 'expiring' : 'cleared') : bad.every((x) => x.state === 'pending') ? 'waiting' : 'not_cleared';
  const next = list.filter((x) => x.expiresOn && ['ok', 'soon'].includes(x.state)).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))[0];
  return { state, list, missing: bad.filter((x) => x.state !== 'pending').map((x) => x.req.name), toReview: list.filter((x) => x.state === 'pending' || x.pending).length, nextExpiry: next ? next.expiresOn : null };
}

// ---------------------------------------------------------------- shared checks
function fileFrom(form) {
  const f = form.get('file');
  if (!f || typeof f === 'string' || !f.size) return null;
  const ext = String(f.name || '').split('.').pop().toLowerCase();
  const type = TYPES[f.type] ? f.type : EXT_TYPE[ext];
  if (!type) throw new HttpError(400, 'Upload a PDF or a photo (JPG or PNG)');
  if (f.size > MAX_FILE) throw new HttpError(400, 'That file is over 10 MB');
  return { f, type, name: str(f.name || `certificate.${TYPES[type]}`, 120) };
}
// The details sent with an item (from a contractor or an admin)
function itemDetails(form, req, today) {
  const g = (k) => str(form.get(k), 200);
  const out = { reference: g('reference') || null, provider: g('provider') || null, note: str(form.get('note'), 600) || null, cover: null, completed_on: null, expires_on: null };
  const exp = g('expiresOn'), done = g('completedOn');
  if (exp) { if (!isDate(exp)) throw new HttpError(400, 'Check the expiry date'); out.expires_on = exp; }
  if (done) { if (!isDate(done) || done > today) throw new HttpError(400, 'Check the date it was completed'); out.completed_on = done; }
  if (req.kind === 'insurance') {
    const c = Number(String(form.get('cover') || '').replace(/[$,\s]/g, ''));
    if (form.get('cover') && !(c > 0)) throw new HttpError(400, 'Enter the amount covered, e.g. 20000000');
    out.cover = c > 0 ? Math.round(c) : null;
    if (!out.expires_on) throw new HttpError(400, 'Enter the date the policy ends');
    if (req.min_cover && out.cover && out.cover < req.min_cover) throw new HttpError(400, `This needs at least ${money(req.min_cover)} of cover`);
  }
  if (req.kind === 'licence' && !out.expires_on) throw new HttpError(400, 'Enter the date the licence expires');
  if (req.kind === 'induction') {
    if (!out.completed_on) throw new HttpError(400, 'Enter the date the induction was done');
    if (!out.expires_on && req.valid_months) out.expires_on = addMonths(out.completed_on, req.valid_months);
  }
  if (out.expires_on && out.expires_on < today) throw new HttpError(400, 'That has already expired. Upload the current one.');
  return out;
}
async function saveItem(env, { orgId, contractor, req, form, source, personId }) {
  const today = todayBrisbane();
  const d = itemDetails(form, req, today);
  const file = fileFrom(form);
  if (!file && source === 'contractor') throw new HttpError(400, 'Attach the certificate or licence (a PDF or photo)');
  if (!file && req.kind !== 'induction' && source === 'org') throw new HttpError(400, 'Attach the certificate or licence (a PDF or photo)');
  const id = newId();
  let key = null;
  if (file) { key = `contractors/${orgId}/${contractor.id}/${id}.${TYPES[file.type]}`; await env.DOCS.put(key, await file.f.arrayBuffer(), { httpMetadata: { contentType: file.type } }); }
  const approved = source === 'org';
  await run(env.DB, `INSERT INTO contractor_items (id, org_id, contractor_id, requirement_id, status, source, reference, provider, cover, completed_on, expires_on, note, file_key, file_type, file_name, reviewed_by, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, orgId, contractor.id, req.id, approved ? 'approved' : 'pending', source, d.reference, d.provider, d.cover, d.completed_on, d.expires_on, d.note,
    key, file?.type || null, file?.name || null, approved ? personId : null, approved ? new Date().toISOString() : null);
  return id;
}
async function ensureStarters(db, orgId) {
  if (await first(db, 'SELECT 1 AS x FROM contractor_requirements WHERE org_id = ? LIMIT 1', orgId)) return;
  await db.batch(STARTERS.map((s, i) => db.prepare('INSERT INTO contractor_requirements (id, org_id, kind, name, description, min_cover, valid_months, trades, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId(), orgId, s.kind, s.name, s.description || null, s.minCover || null, s.validMonths || null, s.trades ? JSON.stringify(s.trades) : null, i)));
}
const reqOut = (r) => ({ id: r.id, kind: r.kind, kindName: KINDS[r.kind], name: r.name, description: r.description, minCover: r.min_cover, validMonths: r.valid_months, trades: parseJSON(r.trades, []) || [], active: !!r.active });
const itemOut = (i, names = {}) => ({ id: i.id, requirementId: i.requirement_id, status: i.status, source: i.source, reference: i.reference, provider: i.provider, cover: i.cover, completedOn: i.completed_on,
  expiresOn: i.expires_on, note: i.note, hasFile: !!i.file_key, fileName: i.file_name, fileType: i.file_type, reviewNote: i.review_note, reviewedBy: names[i.reviewed_by] || null, reviewedAt: i.reviewed_at, createdAt: i.created_at });

// Admins who look after a contractor: organisation owners/admins, and admins of the contractor's place (or above it)
async function adminsFor(db, orgId, unitId, units) {
  const users = await all(db, `SELECT u.person_id, u.unit_id, p.email, p.given_name FROM org_users u JOIN people p ON p.id = u.person_id WHERE u.org_id = ? AND u.role IN ('owner','admin') AND p.closed_at IS NULL`, orgId);
  return users.filter((u) => !u.unit_id || (unitId && subtree(units, u.unit_id).has(unitId)));
}
async function tellAdmins(env, { org, contractor, title, body, units, email = false }) {
  const people = await adminsFor(env.DB, org.id, contractor.unit_id, units || await loadUnits(env.DB, org.id));
  const link = `/org/?org=${encodeURIComponent(org.id)}#/contractors?c=${contractor.id}`;
  if (!email) return notify(env.DB, people.map((u) => ({ personId: u.person_id, audience: 'org', orgId: org.id, kind: 'contractor', title, body, link })));
  const { html, text } = emailLayout(env, { heading: title, intro: body, button: { label: 'Open in SportsVIA', path: link }, footer: `You’re getting this because you’re an admin for ${org.name}.` });
  await sendEmails(env, people.filter((u) => u.email).map((u) => ({ to: u.email, personId: u.person_id, orgId: org.id, kind: 'contractor', subject: title, html, text, notify: { audience: 'org', title, body, link } })));
}
async function emailContractor(env, { org, contractor, subject, heading, intro, items = [] }) {
  if (!contractor.email) return;
  const { html, text } = emailLayout(env, { heading, intro, items, button: { label: 'Open your upload page', path: `/contractor/?t=${contractor.token}` },
    footer: `${org.name} uses SportsVIA to keep contractor insurance, licences and inductions up to date. This link is private to ${contractor.name}: don’t share it.` });
  await sendEmails(env, [{ to: contractor.email, orgId: org.id, kind: 'contractor', subject, html, text }]);
}

// ---------------------------------------------------------------- the contractor's upload page (no sign-in)
export async function publicContractorApi(request, env, p) {
  const match = p.match(/^\/public\/contractor\/([A-Za-z0-9_-]{20,80})(\/upload|\/file\/[\w-]+)?$/);
  if (!match) return null;
  const db = env.DB, m = request.method;
  await limit(db, `contractor-page:${ipOf(request)}`, 120, 60, 'Too many tries. Please wait a few minutes.');
  const c = await first(db, 'SELECT * FROM contractors WHERE token = ? AND archived_at IS NULL', match[1]);
  const org = c && await first(db, 'SELECT * FROM organisations WHERE id = ?', c.org_id);
  if (!c || !org || org.account_status === 'closed' || !(await orgsWith(db, [org.id], 'contractors')).has(org.id)) throw new HttpError(404, 'This link isn’t active. Ask the organisation for a new one.');
  const reqs = await all(db, 'SELECT * FROM contractor_requirements WHERE org_id = ? AND active = 1 ORDER BY sort, name', org.id);
  const items = await all(db, 'SELECT * FROM contractor_items WHERE contractor_id = ? ORDER BY created_at DESC', c.id);
  const today = todayBrisbane();
  if (!match[2] && m === 'GET') {
    const st = contractorState(reqs, c.trade, items, today);
    return json({ org: { name: org.name, accent: org.accent_color || null, logoUrl: org.logo_key ? `/api/orgs/${org.id}/logo?v=${org.logo_version || 0}` : null },
      contractor: { name: c.name, trade: c.trade, contactName: c.contact_name }, state: st.state,
      requirements: st.list.map((x) => ({ ...reqOut(x.req), state: x.state, expiresOn: x.expiresOn || x.item?.expires_on || null, reviewNote: x.state === 'rejected' ? x.item.review_note : null,
        waiting: !!x.pending || x.state === 'pending' })) });
  }
  if (match[2] === '/upload' && m === 'POST') {
    await limit(db, `contractor-upload:${c.id}`, 30, 60 * 24, 'That’s a lot of uploads today. Please contact the organisation.');
    const form = await request.formData();
    const req = reqs.find((r) => r.id === String(form.get('requirementId') || ''));
    if (!req || !appliesTo(req, c.trade)) throw new HttpError(400, 'Choose what you’re uploading');
    await saveItem(env, { orgId: org.id, contractor: c, req, form, source: 'contractor' });
    await run(db, "UPDATE contractors SET last_upload_at = datetime('now') WHERE id = ?", c.id);
    await audit(db, null, 'contractor_upload', 'contractor', c.id, { requirement: req.name });
    await tellAdmins(env, { org, contractor: c, title: `${c.name} uploaded ${req.name.toLowerCase()}`, body: 'It’s waiting for you to check and approve it.' });
    return json({ ok: true }, 201);
  }
  throw new HttpError(404, 'Not found');
}

// ---------------------------------------------------------------- the organisation's side
export async function orgContractorsApi(ctx) {
  const { request, env, person, orgId, p, canManage, scope, link, org } = ctx;
  if (!/^\/(contractors|contractor-requirements|contractor-items)(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method, today = todayBrisbane();
  if (!canManage) throw new HttpError(403, 'Only admins can see contractors');
  const orgLevel = scope === null;
  const units = await loadUnits(db, orgId);
  const inScope = (c) => orgLevel || (c.unit_id && scope.has(c.unit_id));
  const needOrgAdmin = () => { if (!orgLevel) throw new HttpError(403, 'Only organisation admins can change what contractors need'); };
  const getC = async (id) => { const c = await first(db, 'SELECT * FROM contractors WHERE id = ? AND org_id = ?', id, orgId); if (!c || !inScope(c)) throw new HttpError(404, 'Contractor not found'); return c; };
  await ensureStarters(db, orgId);
  const reqs = await all(db, 'SELECT * FROM contractor_requirements WHERE org_id = ? ORDER BY sort, name', orgId);
  const readC = (b, base = {}) => {
    const v = (k) => (b[k] !== undefined ? b[k] : base[k]);
    const name = str(v('name'), 120);
    if (name.length < 2) throw new HttpError(400, 'Enter the contractor’s business name');
    const email = str(v('email'), 160).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'Check the email address');
    let phone = str(v('phone'), 30);
    if (phone) { phone = cleanPhone(phone); if (!phone) throw new HttpError(400, 'Check the phone number, e.g. 0412 345 678'); }
    const abn = str(v('abn'), 20).replace(/\s/g, '');
    if (abn && !/^\d{11}$/.test(abn)) throw new HttpError(400, 'An ABN has 11 digits');
    const unitId = v('unitId') || null;
    if (unitId && !units.some((u) => u.id === unitId)) throw new HttpError(400, 'Choose a place');
    if (!orgLevel && (!unitId || !scope.has(unitId))) throw new HttpError(400, 'Choose one of your places');
    const trade = str(v('trade'), 60);
    if (!trade) throw new HttpError(400, 'Choose their trade or service');
    return { name, email: email || null, phone: phone || null, abn: abn || null, unit_id: unitId, trade, contact_name: str(v('contactName'), 80) || null, notes: str(v('notes'), 1000) || null };
  };

  // ---- the list
  if (p === '/contractors' && m === 'GET') {
    const cs = (await all(db, 'SELECT * FROM contractors WHERE org_id = ? ORDER BY name', orgId)).filter(inScope);
    const items = cs.length ? await all(db, `SELECT * FROM contractor_items WHERE org_id = ? AND contractor_id IN (${cs.map(() => '?').join(',')})`, orgId, ...cs.map((c) => c.id)) : [];
    return json({
      contractors: cs.map((c) => {
        const st = contractorState(reqs, c.trade, items.filter((i) => i.contractor_id === c.id), today);
        return { id: c.id, name: c.name, trade: c.trade, contactName: c.contact_name, email: c.email, phone: c.phone, unitId: c.unit_id, place: c.unit_id ? unitPath(units, c.unit_id) : null,
          archived: !!c.archived_at, state: st.state, missing: st.missing, toReview: st.toReview, nextExpiry: st.nextExpiry, linkSentAt: c.link_sent_at, lastUploadAt: c.last_upload_at };
      }),
      requirements: reqs.map(reqOut), kinds: KINDS, trades: TRADES, canSetUp: orgLevel,
    });
  }
  if (p === '/contractors' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const d = readC(b);
    const id = newId();
    await run(db, 'INSERT INTO contractors (id, org_id, unit_id, name, abn, trade, contact_name, email, phone, notes, token, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, orgId, d.unit_id, d.name, d.abn, d.trade, d.contact_name, d.email, d.phone, d.notes, randomToken(24), person.id);
    await audit(db, person.id, 'contractor_added', 'contractor', id, { name: d.name });
    if (b.sendLink && d.email) await sendLink(await getC(id));
    return json({ id }, 201);
  }
  async function sendLink(c) {
    if (!c.email) throw new HttpError(400, 'Add their email address first');
    const needs = reqs.filter((r) => r.active && appliesTo(r, c.trade));
    await emailContractor(env, { org, contractor: c, subject: `${org.name}: please upload your insurance and licences`, heading: `Hi ${c.contact_name || c.name}`,
      intro: `Before you start work with ${org.name}, please upload the following. It takes a few minutes, and you don’t need an account.`, items: needs.map((r) => ({ name: r.name, detail: r.min_cover ? `At least ${money(r.min_cover)} of cover` : KINDS[r.kind] })) });
    await run(db, "UPDATE contractors SET link_sent_at = datetime('now') WHERE id = ?", c.id);
    await audit(db, person.id, 'contractor_link_sent', 'contractor', c.id, {});
  }

  // ---- what contractors need (organisation admins)
  if (p === '/contractor-requirements' && m === 'POST') {
    needOrgAdmin();
    const b = await request.json().catch(() => ({}));
    const d = readReq(b);
    const id = newId();
    await run(db, 'INSERT INTO contractor_requirements (id, org_id, kind, name, description, min_cover, valid_months, trades, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, orgId, d.kind, d.name, d.description, d.min_cover, d.valid_months, d.trades, reqs.length);
    await audit(db, person.id, 'contractor_requirement_added', 'organisation', orgId, { name: d.name });
    return json({ id }, 201);
  }
  let match;
  if ((match = p.match(/^\/contractor-requirements\/([\w-]+)$/)) && m === 'POST') {
    needOrgAdmin();
    const r = reqs.find((x) => x.id === match[1]);
    if (!r) throw new HttpError(404, 'Not found');
    const b = await request.json().catch(() => ({}));
    if (b.active !== undefined && Object.keys(b).length === 1) await run(db, 'UPDATE contractor_requirements SET active = ? WHERE id = ?', b.active ? 1 : 0, r.id);
    else { const d = readReq(b, reqOut(r)); await run(db, 'UPDATE contractor_requirements SET kind = ?, name = ?, description = ?, min_cover = ?, valid_months = ?, trades = ? WHERE id = ?', d.kind, d.name, d.description, d.min_cover, d.valid_months, d.trades, r.id); }
    await audit(db, person.id, 'contractor_requirement_changed', 'organisation', orgId, { name: r.name });
    return json({ ok: true });
  }
  function readReq(b, base = {}) {
    const v = (k) => (b[k] !== undefined ? b[k] : base[k]);
    const kind = KINDS[v('kind')] ? v('kind') : null;
    if (!kind) throw new HttpError(400, 'Choose what kind of requirement it is');
    const name = str(v('name'), 100);
    if (name.length < 2) throw new HttpError(400, 'Give it a name, e.g. Public liability insurance');
    const cover = Number(String(v('minCover') ?? '').replace(/[$,\s]/g, '')) || null;
    const months = Number(v('validMonths')) || null;
    if (months && (months < 1 || months > 120)) throw new HttpError(400, 'An induction can last 1 to 120 months');
    const trades = (Array.isArray(v('trades')) ? v('trades') : []).map((t) => str(t, 60)).filter(Boolean).slice(0, 40);
    return { kind, name, description: str(v('description'), 600) || null, min_cover: kind === 'insurance' ? cover : null, valid_months: kind === 'induction' ? months : null, trades: trades.length ? JSON.stringify(trades) : null };
  }

  // ---- reviewing an item, and its file
  if ((match = p.match(/^\/contractor-items\/([\w-]+)(\/review|\/file)$/))) {
    const it = await first(db, 'SELECT * FROM contractor_items WHERE id = ? AND org_id = ?', match[1], orgId);
    const c = it && await getC(it.contractor_id);
    if (!it || !c) throw new HttpError(404, 'Not found');
    if (match[2] === '/file' && m === 'GET') {
      const obj = it.file_key && await env.DOCS.get(it.file_key);
      if (!obj) throw new HttpError(404, 'No file');
      await audit(db, person.id, 'contractor_file_viewed', 'contractor', c.id, {});
      return new Response(obj.body, { headers: { 'content-type': it.file_type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `inline; filename="${(it.file_name || 'certificate').replace(/["\\]/g, '')}"` } });
    }
    if (match[2] === '/review' && m === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!['approve', 'reject'].includes(b.decision)) throw new HttpError(400, 'Approve or reject it');
      const note = str(b.note, 600);
      if (b.decision === 'reject' && !note) throw new HttpError(400, 'Tell them what’s wrong, so they can fix it');
      const req = reqs.find((r) => r.id === it.requirement_id);
      if (b.decision === 'approve' && it.expires_on && it.expires_on < today) throw new HttpError(400, 'This has already expired, so it can’t be approved');
      await run(db, "UPDATE contractor_items SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?", b.decision === 'approve' ? 'approved' : 'rejected', note || null, person.id, it.id);
      await audit(db, person.id, b.decision === 'approve' ? 'contractor_item_approved' : 'contractor_item_rejected', 'contractor', c.id, { requirement: req?.name });
      if (b.decision === 'reject') await emailContractor(env, { org, contractor: c, subject: `${org.name}: please upload your ${req?.name.toLowerCase() || 'document'} again`, heading: `Your ${req?.name.toLowerCase() || 'document'} wasn’t accepted`,
        intro: `${org.name} said: “${note}”. Please upload a new one.` });
      return json({ ok: true });
    }
  }

  // ---- one contractor
  if (!(match = p.match(/^\/contractors\/([\w-]+)(\/[a-z-]+)?$/))) throw new HttpError(404, 'Not found');
  const c = await getC(match[1]);
  const action = match[2] || '';
  if (!action && m === 'GET') {
    const items = await all(db, 'SELECT * FROM contractor_items WHERE contractor_id = ? ORDER BY created_at DESC', c.id);
    const names = Object.fromEntries((await all(db, `SELECT id, given_name, family_name FROM people WHERE id IN (${[...new Set(items.map((i) => i.reviewed_by).filter(Boolean))].map(() => '?').join(',') || 'NULL'})`,
      ...new Set(items.map((i) => i.reviewed_by).filter(Boolean)))).map((x) => [x.id, `${x.given_name || ''} ${x.family_name || ''}`.trim()]));
    const st = contractorState(reqs, c.trade, items, today);
    return json({ id: c.id, name: c.name, abn: c.abn, trade: c.trade, contactName: c.contact_name, email: c.email, phone: c.phone, notes: c.notes, unitId: c.unit_id, place: c.unit_id ? unitPath(units, c.unit_id) : null,
      archived: !!c.archived_at, linkSentAt: c.link_sent_at, lastUploadAt: c.last_upload_at, uploadUrl: `${appBase(env)}/contractor/?t=${c.token}`, state: st.state,
      requirements: st.list.map((x) => ({ ...reqOut(x.req), state: x.state, expiresOn: x.expiresOn || null, daysLeft: x.daysLeft ?? null, current: x.item ? itemOut(x.item, names) : null, pending: x.pending ? itemOut(x.pending, names) : null })),
      history: items.map((i) => ({ ...itemOut(i, names), requirement: reqs.find((r) => r.id === i.requirement_id)?.name || '' })) });
  }
  if (!action && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const d = readC(b, { name: c.name, email: c.email, phone: c.phone, abn: c.abn, unitId: c.unit_id, trade: c.trade, contactName: c.contact_name, notes: c.notes });
    await run(db, 'UPDATE contractors SET name = ?, email = ?, phone = ?, abn = ?, unit_id = ?, trade = ?, contact_name = ?, notes = ? WHERE id = ?', d.name, d.email, d.phone, d.abn, d.unit_id, d.trade, d.contact_name, d.notes, c.id);
    await audit(db, person.id, 'contractor_changed', 'contractor', c.id, {});
    return json({ ok: true });
  }
  if (action === '/send-link' && m === 'POST') { await sendLink(c); return json({ ok: true }); }
  if (action === '/new-link' && m === 'POST') {
    await run(db, 'UPDATE contractors SET token = ? WHERE id = ?', randomToken(24), c.id);
    await audit(db, person.id, 'contractor_link_replaced', 'contractor', c.id, {});
    return json({ ok: true });
  }
  if (action === '/archive' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    await run(db, 'UPDATE contractors SET archived_at = ? WHERE id = ?', b.archived === false ? null : new Date().toISOString(), c.id);
    await audit(db, person.id, b.archived === false ? 'contractor_restored' : 'contractor_archived', 'contractor', c.id, {});
    return json({ ok: true });
  }
  // An admin records something themselves (e.g. the induction they ran, or a certificate emailed to them): approved straight away
  if (action === '/items' && m === 'POST') {
    const form = await request.formData();
    const req = reqs.find((r) => r.id === String(form.get('requirementId') || ''));
    if (!req) throw new HttpError(400, 'Choose what you’re recording');
    const id = await saveItem(env, { orgId, contractor: c, req, form, source: 'org', personId: person.id });
    await audit(db, person.id, 'contractor_item_recorded', 'contractor', c.id, { requirement: req.name });
    return json({ id }, 201);
  }
  throw new HttpError(404, 'Not found');
}

// ---------------------------------------------------------------- daily: expiry notices
export async function runContractorJobs(env) {
  const db = env.DB, today = todayBrisbane();
  const soon = new Date(Date.parse(today + 'T00:00:00Z') + SOON_DAYS * 864e5).toISOString().slice(0, 10);
  const rows = await all(db, `SELECT i.*, r.name AS req_name FROM contractor_items i JOIN contractor_requirements r ON r.id = i.requirement_id JOIN contractors c ON c.id = i.contractor_id
    WHERE i.status = 'approved' AND i.expires_on IS NOT NULL AND i.expires_on <= ? AND i.notice_level < 2 AND c.archived_at IS NULL AND r.active = 1`, soon);
  if (!rows.length) return;
  const ok = await orgsWith(db, rows.map((r) => r.org_id), 'contractors');
  for (const it of rows.filter((r) => ok.has(r.org_id))) {
    const level = it.expires_on < today ? 2 : 1;
    if (it.notice_level >= level) continue;
    // A newer approved one that lasts longer means nothing is needed
    const newer = await first(db, "SELECT 1 AS x FROM contractor_items WHERE contractor_id = ? AND requirement_id = ? AND status IN ('approved','pending') AND id != ? AND (expires_on IS NULL OR expires_on > ?)", it.contractor_id, it.requirement_id, it.id, it.expires_on);
    await run(db, 'UPDATE contractor_items SET notice_level = ? WHERE id = ?', level, it.id);
    if (newer) continue;
    const c = await first(db, 'SELECT * FROM contractors WHERE id = ?', it.contractor_id);
    const org = await first(db, 'SELECT * FROM organisations WHERE id = ?', it.org_id);
    const when = level === 2 ? 'has expired' : `expires on ${it.expires_on.split('-').reverse().join('/')}`;
    await emailContractor(env, { org, contractor: c, subject: `${org.name}: your ${it.req_name.toLowerCase()} ${when}`, heading: `Your ${it.req_name.toLowerCase()} ${when}`,
      intro: `Please upload the new one so you stay cleared to work with ${org.name}.` });
    await tellAdmins(env, { org, contractor: c, title: `${c.name}: ${it.req_name.toLowerCase()} ${when}`, body: level === 2 ? 'They’re no longer cleared to start until a current one is approved.' : 'We’ve asked them to upload the new one.' });
  }
}
