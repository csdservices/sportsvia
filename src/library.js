// Policies and documents: an organisation uploads files (policies, procedures, forms, guides),
// chooses who sees each one (roles at a place, or everyone with a role there), and can ask
// staff to confirm they've read it. Staff find them in their passport.
import { json, HttpError, newId, parseJSON, todayBrisbane } from './util.js';
import { all, first, run, audit } from './data.js';
import { loadUnits, subtree, unitPath } from './structure.js';
import { notify } from './notify.js';
import { isAssigned } from './inspections.js';
import { buildDocumentAudit } from './report.js';
import { orgsWith, storageLimit, featurePlan } from './plans.js';

// Document icons: a colour from this palette and/or one emoji (organisations choose; staff see it in their passport)
export const ICON_COLORS = ['blue', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'purple', 'teal', 'grey'];
function cleanEmoji(v) {
  const t = String(v || '').trim();
  if (!t) return null;
  // One emoji (including ones made of several characters, like flags or skin tones), no letters or digits
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(t)].map((x) => x.segment) : [t];
  const first = seg[0];
  return /\p{Extended_Pictographic}/u.test(first) && first.length <= 16 ? first : null;
}

export const CATEGORIES = { policy: 'Policy', procedure: 'Procedure', form: 'Form', guide: 'Guide', position: 'Position description', other: 'Other' };
const MAX_FILE = 10 * 1024 * 1024;
const TYPES = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'text/plain': 'txt',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};
const EXT_TYPE = Object.fromEntries(Object.entries(TYPES).map(([t, e]) => [e, t]));
// Staff open documents in SportsVIA's own viewer, not as a download, so only these can be shared now
export const VIEWABLE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'text/plain']);
const personName = (r) => `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email || 'Someone';
const asAssignee = (d) => ({ unit_id: d.unit_id, assign_positions: d.audience_positions, assign_people: null });
const fileOut = (obj, d, download) => new Response(obj.body, { headers: {
  'content-type': d.content_type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff',
  'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${d.filename.replace(/["\\\r\n]/g, '')}"`,
} });
function fileFrom(form) {
  const f = form.get('file');
  if (!f || typeof f === 'string' || !f.size) return null;
  const ext = String(f.name || '').split('.').pop().toLowerCase();
  const type = TYPES[f.type] ? f.type : EXT_TYPE[ext];
  if (!type) throw new HttpError(400, 'Upload a PDF, an image or a text file');
  if (!VIEWABLE.has(type)) throw new HttpError(400, 'Staff read documents inside SportsVIA, which shows PDFs, images and text files. Save it as a PDF (File › Save as › PDF), then upload that.');
  if (f.size > MAX_FILE) throw new HttpError(400, 'That file is over 10 MB');
  return { f, type, name: String(f.name || `document.${TYPES[type]}`).slice(0, 120) };
}

// ---------------------------------------------------------------- staff side
// Only organisations whose plan includes documents
export async function documentsFor(db, personId) {
  const list = await allDocumentsFor(db, personId);
  const ok = await orgsWith(db, list.map((d) => d.orgId), 'documents');
  return list.filter((d) => ok.has(d.orgId));
}
async function allDocumentsFor(db, personId) {
  const mems = await all(db, `SELECT ms.id, ms.org_id, o.name AS org_name FROM memberships ms JOIN organisations o ON o.id = ms.org_id
    WHERE ms.person_id = ? AND ms.status = 'active' AND (o.account_status IS NULL OR o.account_status != 'closed')`, personId);
  if (!mems.length) return [];
  const orgIds = [...new Set(mems.map((m) => m.org_id))], marks = orgIds.map(() => '?').join(',');
  const docs = await all(db, `SELECT * FROM org_documents WHERE org_id IN (${marks}) AND archived_at IS NULL ORDER BY title`, ...orgIds);
  if (!docs.length) return [];
  const appts = await all(db, `SELECT membership_id, position_id, unit_id FROM appointments WHERE person_id = ? AND (end_date IS NULL OR end_date > date('now'))`, personId);
  const unitsBy = {};
  for (const id of orgIds) unitsBy[id] = await loadUnits(db, id);
  const mine = docs.filter((d) => mems.some((m) => m.org_id === d.org_id && isAssigned(asAssignee(d), unitsBy[d.org_id], m.id, appts.filter((a) => a.membership_id === m.id))));
  if (!mine.length) return [];
  const reads = await all(db, `SELECT document_id, version, read_at FROM document_reads WHERE person_id = ? AND document_id IN (${mine.map(() => '?').join(',')})`, personId, ...mine.map((d) => d.id));
  return mine.map((d) => {
    const r = reads.find((x) => x.document_id === d.id && x.version === d.version);
    return { id: d.id, orgId: d.org_id, orgName: mems.find((m) => m.org_id === d.org_id).org_name, title: d.title, category: d.category, categoryWord: CATEGORIES[d.category] || 'Document', iconColor: d.icon_color || null, iconEmoji: d.icon_emoji || null,
      description: d.description, filename: d.filename, type: TYPES[d.content_type] || 'file', size: d.size, place: d.unit_id ? unitPath(unitsBy[d.org_id], d.unit_id) : null,
      updatedAt: d.updated_at, version: d.version, mustRead: !!d.must_read, readAt: r?.read_at || null, fileUrl: `/api/me/documents/${d.id}/file`, viewable: VIEWABLE.has(d.content_type), contentType: d.content_type };
  });
}

export async function personDocumentsApi(request, env, person, p) {
  const db = env.DB, m = request.method;
  if (p === '/me/documents' && m === 'GET') return json(await documentsFor(db, person.id));
  const match = p.match(/^\/me\/documents\/([^/]+)\/(file|read)$/);
  if (!match) return null;
  const item = (await documentsFor(db, person.id)).find((d) => d.id === match[1]);
  if (!item) throw new HttpError(404, 'This document isn’t shared with you');
  const d = await first(db, 'SELECT * FROM org_documents WHERE id = ?', item.id);
  if (match[2] === 'file' && m === 'GET') {
    // Only SportsVIA's viewer asks for the file (it sends this header); opening the address directly
    // in a browser, which would offer to download it, is refused.
    if (request.headers.get('x-sv-viewer') !== '1') throw new HttpError(403, 'Open this document in SportsVIA');
    if (!VIEWABLE.has(d.content_type)) throw new HttpError(415, 'This file can’t be shown in SportsVIA');
    const obj = await env.DOCS.get(d.storage_key);
    if (!obj) throw new HttpError(404, 'File not found');
    return new Response(obj.body, { headers: { 'content-type': d.content_type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' } });
  }
  if (match[2] === 'read' && m === 'POST') {
    await run(db, 'INSERT OR IGNORE INTO document_reads (document_id, person_id, version) VALUES (?, ?, ?)', d.id, person.id, d.version);
    await audit(db, person.id, 'document_read', 'org_document', d.id, { orgId: d.org_id, version: d.version });
    return json({ ok: true });
  }
  return null;
}

// ---------------------------------------------------------------- organisation side
// ctx: { request, env, person, orgId, p, canManage, scope }
export async function orgDocumentsApi(ctx) {
  const { request, env, person, orgId, p, canManage, scope } = ctx;
  if (!/^\/documents(\/|$)/.test(p)) return null;
  const db = env.DB, m = request.method;
  const units = await loadUnits(db, orgId);
  const visible = (d) => (scope === null ? true : !!d.unit_id && scope.has(d.unit_id));
  const needManage = () => { if (!canManage) throw new HttpError(403, 'Only admins can change documents'); };
  const getDoc = async (id) => {
    const d = await first(db, 'SELECT * FROM org_documents WHERE id = ? AND org_id = ? AND archived_at IS NULL', id, orgId);
    if (!d || !visible(d)) throw new HttpError(404, 'Not found');
    return d;
  };
  // Storage used by the organisation's documents (current versions), against its plan's limit
  const storage = async () => {
    const org = await first(db, 'SELECT id, plan, account_status FROM organisations WHERE id = ?', orgId);
    const used = (await first(db, 'SELECT coalesce(sum(size), 0) AS n FROM org_documents WHERE org_id = ? AND archived_at IS NULL', orgId)).n;
    return { used, limit: storageLimit(org), plan: featurePlan(org) };
  };
  const roomFor = async (bytes, replacing = 0) => {
    const s = await storage();
    if (s.used - replacing + bytes > s.limit) {
      const gb = (n) => `${(n / 1024 ** 3).toFixed(n < 1024 ** 3 ? 2 : 1)} GB`;
      throw new HttpError(413, `Your documents would go over your plan’s ${gb(s.limit)} of storage (${gb(s.used)} used). Remove documents you no longer need${s.plan === 'plus' ? ', or move to Pro for 25 GB' : s.plan === 'pro' ? ', or talk to us about Enterprise (100 GB)' : ''}.`, { storageFull: true });
    }
  };
  // Who a document is for, right now: active members matching its audience
  const audienceOf = async (docs) => {
    const mems = await all(db, `SELECT ms.id, ms.person_id, pe.given_name, pe.family_name, pe.email FROM memberships ms JOIN people pe ON pe.id = ms.person_id WHERE ms.org_id = ? AND ms.status = 'active'`, orgId);
    const appts = await all(db, `SELECT membership_id, position_id, unit_id FROM appointments WHERE org_id = ? AND (end_date IS NULL OR end_date > date('now'))`, orgId);
    return new Map(docs.map((d) => [d.id, mems.filter((ms) => isAssigned(asAssignee(d), units, ms.id, appts.filter((a) => a.membership_id === ms.id)))]));
  };
  const readMetaFrom = (form) => {
    const color = ICON_COLORS.includes(form.get('iconColor')) ? form.get('iconColor') : null;
    const emoji = cleanEmoji(form.get('iconEmoji'));
    const title = String(form.get('title') || '').trim().slice(0, 120);
    if (title.length < 2) throw new HttpError(400, 'Give the document a title');
    const category = CATEGORIES[form.get('category')] ? form.get('category') : 'other';
    const unitId = String(form.get('unitId') || '') || null;
    if (unitId && !units.some((u) => u.id === unitId)) throw new HttpError(400, 'Choose a place');
    if (scope !== null && (!unitId || !scope.has(unitId))) throw new HttpError(403, 'Choose a place you look after');
    const positions = (parseJSON(form.get('positions'), []) || []).map(String).slice(0, 50);
    const review = String(form.get('reviewDate') || '');
    return { title, category, unitId, positions, description: String(form.get('description') || '').trim().slice(0, 600) || null,
      mustRead: form.get('mustRead') === '1' ? 1 : 0, reviewDate: /^\d{4}-\d{2}-\d{2}$/.test(review) ? review : null, iconColor: color, iconEmoji: emoji };
  };
  const tellStaff = async (d, people, updated) => {
    if (!d.must_read && !updated) return;
    await notify(db, people.map((ms) => ({ personId: ms.person_id, orgId, kind: 'document', audience: 'staff', tone: d.must_read ? 'info' : null, link: `/#/doc/${d.id}`,
      title: `${updated ? 'Updated' : 'New'} ${(CATEGORIES[d.category] || 'document').toLowerCase()}: ${d.title}`,
      body: d.must_read ? (d.category === 'position' ? 'Please read it and confirm you agree in your SportsVIA Passport.' : 'Please read it and confirm in your SportsVIA Passport.') : 'It’s in your SportsVIA Passport.' })));
  };

  if ((p === '/documents' || p === '/documents/audit.pdf') && m === 'GET') {
    const docs = (await all(db, `SELECT d.*, pe.given_name AS by_given, pe.family_name AS by_family FROM org_documents d LEFT JOIN people pe ON pe.id = d.created_by
      WHERE d.org_id = ? AND d.archived_at IS NULL ORDER BY d.category, d.title`, orgId)).filter(visible);
    const aud = await audienceOf(docs);
    const reads = docs.length ? await all(db, `SELECT document_id, person_id, version FROM document_reads WHERE document_id IN (${docs.map(() => '?').join(',')})`, ...docs.map((d) => d.id)) : [];
    const positions = await all(db, 'SELECT id, name FROM positions WHERE org_id = ? AND active = 1 ORDER BY name', orgId);
    const list = docs.map((d) => {
      const people = aud.get(d.id), done = people.filter((ms) => reads.some((r) => r.document_id === d.id && r.person_id === ms.person_id && r.version === d.version));
      return { id: d.id, title: d.title, category: d.category, categoryWord: CATEGORIES[d.category], description: d.description, filename: d.filename, type: TYPES[d.content_type] || 'file', iconColor: d.icon_color || null, iconEmoji: d.icon_emoji || null,
        size: d.size, unitId: d.unit_id, place: d.unit_id ? unitPath(units, d.unit_id) : null, positions: parseJSON(d.audience_positions, []) || [], mustRead: !!d.must_read,
        roleNames: (parseJSON(d.audience_positions, []) || []).map((id) => positions.find((x) => x.id === id)?.name).filter(Boolean),
        version: d.version, reviewDate: d.review_date, updatedAt: d.updated_at, audience: people.length, confirmed: done.length,
        addedBy: [d.by_given, d.by_family].filter(Boolean).join(' ') || null, audit: auditState(d),
        fileUrl: `/api/org/${encodeURIComponent(orgId)}/documents/${d.id}/file` };
    });
    if (p === '/documents' ) return json({ categories: CATEGORIES, positions, documents: list, storage: await storage() });
    // The audit as a PDF: every document, whether it's current, and who has confirmed reading it
    const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', orgId);
    const me = await first(db, 'SELECT given_name, family_name, email FROM people WHERE id = ?', ctx.person.id);
    const pdf = await buildDocumentAudit({ org, scopeName: scope === null ? null : (ctx.scopeUnitId ? unitPath(units, ctx.scopeUnitId) : null), generatedBy: personName(me), documents: list });
    await audit(db, ctx.person.id, 'document_audit', 'organisation', orgId, { documents: list.length });
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="Document audit ${todayBrisbane()}.pdf"`, 'cache-control': 'no-store' } });
  }

  // Add a document (multipart: file + details)
  if (p === '/documents' && m === 'POST') {
    needManage();
    const form = await request.formData();
    const meta = readMetaFrom(form), file = fileFrom(form);
    if (!file) throw new HttpError(400, 'Choose a file to upload');
    if (meta.category === 'position' && file.type !== 'application/pdf') throw new HttpError(400, 'Upload the position description as a PDF');
    await roomFor(file.f.size);
    const id = newId(), key = `org-docs/${orgId}/${id}/1-${Date.now()}`;
    await env.DOCS.put(key, await file.f.arrayBuffer(), { httpMetadata: { contentType: file.type } });
    await run(db, `INSERT INTO org_documents (id, org_id, unit_id, title, category, description, filename, content_type, size, storage_key, audience_positions, must_read, review_date, created_by, icon_color, icon_emoji)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, orgId, meta.unitId, meta.title, meta.category, meta.description, file.name, file.type, file.f.size, key,
      JSON.stringify(meta.positions), meta.mustRead, meta.reviewDate, person.id, meta.iconColor, meta.iconEmoji);
    await audit(db, person.id, 'document_added', 'org_document', id, { orgId, title: meta.title });
    const d = await first(db, 'SELECT * FROM org_documents WHERE id = ?', id);
    await tellStaff(d, (await audienceOf([d])).get(id), false);
    return json({ id }, 201);
  }

  let match;
  if ((match = p.match(/^\/documents\/([^/]+)(\/file|\/archive|\/reads)?$/))) {
    const d = await getDoc(match[1]);
    if (match[2] === '/file' && m === 'GET') {
      const obj = await env.DOCS.get(d.storage_key);
      if (!obj) throw new HttpError(404, 'File not found');
      return fileOut(obj, d, new URL(request.url).searchParams.has('download'));
    }
    if (match[2] === '/archive' && m === 'POST') {
      needManage();
      await run(db, "UPDATE org_documents SET archived_at = datetime('now') WHERE id = ?", d.id);
      await audit(db, person.id, 'document_removed', 'org_document', d.id, { orgId, title: d.title });
      return json({ ok: true });
    }
    if (match[2] === '/reads' && m === 'GET') {
      const people = (await audienceOf([d])).get(d.id);
      const reads = await all(db, 'SELECT person_id, read_at FROM document_reads WHERE document_id = ? AND version = ?', d.id, d.version);
      return json(people.map((ms) => ({ membershipId: ms.id, name: personName(ms), readAt: reads.find((r) => r.person_id === ms.person_id)?.read_at || null }))
        .sort((a, b) => (!!a.readAt - !!b.readAt) || a.name.localeCompare(b.name)));
    }
    // Change the details, and optionally upload a new version (everyone is asked to read it again)
    if (!match[2] && m === 'POST') {
      needManage();
      const form = await request.formData();
      const meta = readMetaFrom(form), file = fileFrom(form);
      let key = d.storage_key, version = d.version, name = d.filename, type = d.content_type, size = d.size;
      if (file) {
        if (meta.category === 'position' && file.type !== 'application/pdf') throw new HttpError(400, 'Upload the position description as a PDF');
        await roomFor(file.f.size, d.size);
        version = d.version + 1; key = `org-docs/${orgId}/${d.id}/${version}-${Date.now()}`; name = file.name; type = file.type; size = file.f.size;
        await env.DOCS.put(key, await file.f.arrayBuffer(), { httpMetadata: { contentType: type } });
      }
      await run(db, `UPDATE org_documents SET unit_id = ?, title = ?, category = ?, description = ?, audience_positions = ?, must_read = ?, review_date = ?, icon_color = ?, icon_emoji = ?,
        filename = ?, content_type = ?, size = ?, storage_key = ?, version = ?, updated_at = datetime('now') WHERE id = ?`,
        meta.unitId, meta.title, meta.category, meta.description, JSON.stringify(meta.positions), meta.mustRead, meta.reviewDate, meta.iconColor, meta.iconEmoji, name, type, size, key, version, d.id);
      await audit(db, person.id, file ? 'document_new_version' : 'document_updated', 'org_document', d.id, { orgId, title: meta.title, version });
      if (file) {
        const nd = await first(db, 'SELECT * FROM org_documents WHERE id = ?', d.id);
        await tellStaff(nd, (await audienceOf([nd])).get(d.id), true);
      }
      return json({ id: d.id, version });
    }
  }
  return null;
}

// ---------------------------------------------------------------- audit
// Is this document current? One rule, used by the portal and the audit PDF.
const dmyAU = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
export function auditState(d, today = todayBrisbane()) {
  if (!VIEWABLE.has(d.content_type)) return { state: 'bad', word: 'Replace with a PDF', why: 'Staff can’t open this file type in SportsVIA' };
  if (d.review_date && d.review_date < today) return { state: 'bad', word: 'Review overdue', why: `Review was due ${dmyAU(d.review_date)}` };
  if (d.review_date && d.review_date <= plusDays(today, 30)) return { state: 'warn', word: 'Review due soon', why: `Review due ${dmyAU(d.review_date)}` };
  const age = (Date.parse(today) - Date.parse(String(d.updated_at).slice(0, 10))) / 86400e3;
  if (!d.review_date && age > 365) return { state: 'warn', word: 'Not updated in over a year', why: 'No review date set' };
  if (!d.review_date) return { state: 'none', word: 'Current · no review date', why: 'Set a review date so you’re reminded' };
  return { state: 'ok', word: 'Current', why: `Next review ${dmyAU(d.review_date)}` };
}

// ---------------------------------------------------------------- review dates
// A document with a review date: the organisation's admins (for its place) are told 30 days before and on the day.
const plusDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export async function runDocumentReviews(env, today = todayBrisbane()) {
  const db = env.DB;
  const soon = plusDays(today, 30);
  const docs = await all(db, `SELECT d.* FROM org_documents d JOIN organisations o ON o.id = d.org_id
    WHERE d.archived_at IS NULL AND d.review_date IN (?, ?) AND (o.account_status IS NULL OR o.account_status != 'closed')`, today, soon);
  const rows = [];
  for (const d of docs) {
    const units = await loadUnits(db, d.org_id);
    const admins = (await all(db, "SELECT person_id, unit_id FROM org_users WHERE org_id = ? AND role IN ('owner','admin')", d.org_id))
      .filter((a) => !a.unit_id || (d.unit_id && subtree(units, a.unit_id).has(d.unit_id))).map((a) => a.person_id);
    const due = d.review_date === today;
    for (const pid of admins) rows.push({ personId: pid, audience: 'org', orgId: d.org_id, kind: 'doc_review', tone: due ? 'warn' : null,
      title: due ? `Time to review: ${d.title}` : `${d.title} is due for review in 30 days`,
      body: 'Check it’s still up to date. Upload a new version if anything has changed, or set the next review date.',
      link: `/org/?org=${encodeURIComponent(d.org_id)}#/documents` });
  }
  await notify(db, rows);
  return { sent: rows.length };
}
