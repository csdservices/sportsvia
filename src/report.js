// Organisation qualification reports: a summary table plus copies of the
// evidence (e.g. every Blue Card for the selected staff), as one PDF.
import { PDFDoc, A4, fit, wrap, textWidth } from './pdf.js';
import { all, loadCatalogue, orgAccessibleRecordsBulk, retained } from './data.js';
import { recordState } from './engine.js';
import { todayBrisbane, parseJSON } from './util.js';

const MAX_EVIDENCE_BYTES = 60 * 1024 * 1024;
const M = 40;                      // page margin
const W = A4.w - M * 2;            // content width
const C = { ink: '#13201a', muted: '#5e6b63', line: '#d5ddd7', ok: '#3f8f12', warn: '#b7791f', bad: '#c42519', info: '#5b57c9', none: '#8a968f', band: '#f2f5f3' };

const fmtDate = (d) => (d ? new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-AU', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('June', 'Jun').replace('July', 'Jul').replace('Sept', 'Sep') : '–');
const fmtShort = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '–');
const fmtStamp = (iso) => new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

async function loadMembers(db, orgId, membershipIds) {
  const where = membershipIds ? `AND m.id IN (${membershipIds.map(() => '?').join(',')})` : '';
  const rows = await all(db, `SELECT m.*, p.given_name, p.family_name, p.public_id FROM memberships m JOIN people p ON p.id = m.person_id
    WHERE m.org_id = ? AND m.status IN ('active','ended') ${where} ORDER BY p.family_name, p.given_name`, orgId, ...(membershipIds || []));
  return rows.filter((m) => m.status === 'active' || retained(m.ended_at));
}

// Role names for each membership: current roles for active members, past roles for former members
async function rolesForAll(db, members, accessible) {
  const out = new Map();
  const ended = members.filter((m) => m.status !== 'active').map((m) => m.id);
  const past = [];
  for (let i = 0; i < ended.length; i += 90) {
    const c = ended.slice(i, i + 90);
    past.push(...await all(db, `SELECT a.membership_id, p.name FROM appointments a JOIN positions p ON p.id = a.position_id WHERE a.membership_id IN (${c.map(() => '?').join(',')})`, ...c));
  }
  for (const m of members) {
    out.set(m.id, m.status === 'active'
      ? [...new Set((accessible.get(m.id)?.appts || []).map((a) => a.position?.name).filter(Boolean))]
      : [...new Set(past.filter((r) => r.membership_id === m.id).map((r) => r.name))]);
  }
  return out;
}

// What the report builder can offer: people (current and former) and qualification types
export async function reportOptions(db, orgId) {
  const today = todayBrisbane();
  const catalogue = await loadCatalogue(db);
  const members = await loadMembers(db, orgId, null);
  const counts = {};
  const people = [];
  const accessible = await orgAccessibleRecordsBulk(db, orgId, members, catalogue, today);
  const roles = await rolesForAll(db, members, accessible);
  for (const m of members) {
    const recs = accessible.get(m.id).records;
    for (const t of new Set(recs.map((r) => r.qual_type_id))) counts[t] = (counts[t] || 0) + 1;
    people.push({ membershipId: m.id, name: `${m.given_name} ${m.family_name}`.trim() || m.email, email: m.email, status: m.status, endedAt: m.ended_at, roles: roles.get(m.id) });
  }
  // Every qualification any of the organisation's positions asks for, plus anything held
  const reqRows = await all(db, 'SELECT r.rule FROM position_requirements r JOIN positions p ON p.id = r.position_id WHERE p.org_id = ?', orgId);
  const ids = new Set(Object.keys(counts));
  for (const { rule } of reqRows) {
    const r = parseJSON(rule);
    if (typeof r === 'string') ids.add(r); else if (r?.any_of) r.any_of.forEach((x) => ids.add(x)); else if (r?.qual) ids.add(r.qual);
  }
  const qualTypes = [...ids].filter((id) => catalogue[id]).map((id) => ({ id, name: catalogue[id].name, category: catalogue[id].category, held: counts[id] || 0 }))
    .sort((a, b) => b.held - a.held || a.name.localeCompare(b.name));
  return { people, qualTypes };
}

// Status of one person's qualification, from the organisation's point of view
function describe(rec, approval, qt, today) {
  if (!rec) return { tone: 'none', text: 'Not provided' };
  if (rec.status === 'rejected' || approval?.decision === 'rejected') return { tone: 'bad', text: 'Not accepted' };
  const st = recordState({ ...rec, status: rec.status === 'provisional' ? 'provisional' : rec.status === 'submitted' ? 'submitted' : 'verified' }, qt, today);
  if (st.state === 'expired') return { tone: 'bad', text: 'Expired', expires: st.expires };
  if (st.state === 'incomplete') return { tone: 'bad', text: 'Details missing', expires: st.expires };
  const svDone = rec.status === 'verified' || rec.status === 'provisional';
  const orgDone = approval?.decision === 'approved';
  if (!svDone || !orgDone) return { tone: 'info', text: !orgDone && !svDone ? 'Awaiting checks' : !orgDone ? 'Awaiting your approval' : 'Awaiting SportsVIA', expires: st.expires };
  if (st.state === 'expiring' || st.state === 'grace') return { tone: 'warn', text: `Expires in ${Math.max(0, st.daysLeft ?? 0)} days`, expires: st.expires };
  return { tone: 'ok', text: rec.status === 'provisional' ? 'Current (provisional)' : 'Current', expires: st.expires };
}

export async function buildReport(env, { org, generatedBy, membershipIds, qualTypeIds, includeEvidence }) {
  const db = env.DB;
  const today = todayBrisbane();
  const catalogue = await loadCatalogue(db);
  const quals = qualTypeIds.filter((id) => catalogue[id]);
  const members = await loadMembers(db, org.id, membershipIds);

  // ---- gather rows ----
  const rows = [];
  let evidenceBytes = 0;
  const accessible = await orgAccessibleRecordsBulk(db, org.id, members, catalogue, today);
  // This organisation's latest decision on every record, in one query
  const appr = Object.fromEntries((await all(db, `SELECT a.* FROM record_approvals a WHERE a.org_id = ?
    AND a.id = (SELECT max(b.id) FROM record_approvals b WHERE b.record_id = a.record_id AND b.org_id = a.org_id)`, org.id)).map((a) => [a.record_id, a]));
  const chosen = [];
  for (const m of members) {
    const recs = accessible.get(m.id).records;
    for (const q of quals) {
      // Best record: approved and verified first, then the latest expiry
      const cands = recs.filter((r) => r.qual_type_id === q).sort((a, b) => {
        const score = (r) => (appr[r.id]?.decision === 'approved' ? 2 : 0) + (['verified', 'provisional'].includes(r.status) ? 1 : 0);
        return score(b) - score(a) || String(b.expiry_date || b.issue_date || '').localeCompare(String(a.expiry_date || a.issue_date || ''));
      });
      const rec = cands[0] || null;
      const status = describe(rec, rec && appr[rec.id], catalogue[q], today);
      if (rec) chosen.push(rec.id);
      rows.push({ member: m, name: `${m.given_name} ${m.family_name}`.trim(), former: m.status === 'ended', qual: catalogue[q], rec, approval: rec && appr[rec.id], status, docs: [] });
    }
  }
  // Evidence files for the chosen records, in bulk
  if (includeEvidence && chosen.length) {
    const docs = [];
    for (let i = 0; i < chosen.length; i += 90) {
      const c = chosen.slice(i, i + 90);
      docs.push(...await all(db, `SELECT * FROM documents WHERE record_id IN (${c.map(() => '?').join(',')}) ORDER BY uploaded_at`, ...c));
    }
    for (const row of rows) if (row.rec) row.docs = docs.filter((d) => d.record_id === row.rec.id);
    evidenceBytes = docs.reduce((n, d) => n + d.size_bytes, 0);
  }
  if (evidenceBytes > MAX_EVIDENCE_BYTES) {
    const e = new Error('That selection has too many document copies for one report. Please choose fewer staff or qualifications.');
    e.status = 413; throw e;
  }

  // ---- layout ----
  const title = quals.length === 1 ? `${catalogue[quals[0]].name} report` : 'Qualification report';
  const doc = new PDFDoc({ title: `${org.name} – ${title}`, author: 'SportsVIA' });
  const stamp = fmtStamp(new Date().toISOString());
  const header = (p) => {
    p.text(M, 30, 'SportsVIA', { size: 9, bold: true, color: C.ok });
    const right = fit(`${org.name} · ${title}`, 8, 380);
    p.text(M + 70, 30, right, { size: 8, color: C.muted });
    p.line(M, 38, A4.w - M, 38);
  };
  let page = doc.addPage(); header(page);
  let y = 76;
  for (const l of wrap(title, 20, W, true).slice(0, 2)) { page.text(M, y, l, { size: 20, bold: true }); y += 24; }
  y -= 4;
  page.text(M, y, org.name, { size: 12, color: C.muted }); y += 26;

  const counts = rows.reduce((c, r) => { c[r.status.tone] = (c[r.status.tone] || 0) + 1; return c; }, {});
  const meta = [
    ['Generated by', generatedBy], ['Generated on', `${stamp} (Brisbane)`],
    ['Staff included', `${members.length}${members.some((m) => m.status === 'ended') ? ` (${members.filter((m) => m.status === 'ended').length} former)` : ''}`],
    ['Qualifications', quals.map((q) => catalogue[q].name).join(', ')],
    ['Evidence copies', includeEvidence ? 'Included at the end of this report' : 'Not included'],
  ];
  for (const [k, v] of meta) {
    page.text(M, y, k, { size: 9, color: C.muted });
    const lines = wrap(v, 9.5, W - 110);
    lines.forEach((l, i) => page.text(M + 110, y + i * 12, l, { size: 9.5 }));
    y += 12 * lines.length + 4;
  }
  y += 6;
  // Summary chips
  let x = M;
  for (const [tone, label] of [['ok', 'Current'], ['warn', 'Expiring soon'], ['bad', 'Expired / not accepted'], ['info', 'Awaiting checks'], ['none', 'Not provided']]) {
    const text = `${counts[tone] || 0}  ${label}`;
    const w = 26 + textWidth(text, 8.5, true);
    if (x + w > A4.w - M) { x = M; y += 26; }
    page.rect(x, y, w, 20, { fill: C.band }); page.circle(x + 10, y + 10, 3.5, C[tone]); page.text(x + 18, y + 13.5, text, { size: 8.5, bold: true });
    x += w + 6;
  }
  y += 36;

  // Summary table
  const cols = [['Name', 112], ['Qualification', 130], ['Number', 76], ['Issued', 58], ['Expires', 58], ['Status', W - 434]];
  const tableHead = () => {
    page.rect(M, y, W, 18, { fill: '#13201a' });
    let cx = M + 6;
    for (const [h, w] of cols) { page.text(cx, y + 12.5, h, { size: 8, bold: true, color: '#ffffff' }); cx += w; }
    y += 18;
  };
  tableHead();
  rows.forEach((r, i) => {
    if (y > A4.h - 70) { page = doc.addPage(); header(page); y = 56; tableHead(); }
    if (i % 2) page.rect(M, y, W, 18, { fill: '#f7f9f8' });
    const vals = [r.name + (r.former ? ' (former)' : ''), r.qual.name, r.rec?.licence_number || '–', fmtShort(r.rec?.issue_date), fmtShort(r.status.expires || r.rec?.expiry_date)];
    let cx = M + 6;
    cols.slice(0, 5).forEach(([, w], k) => { page.text(cx, y + 12.5, fit(vals[k], 8.5, w - 8, k === 0), { size: 8.5, bold: k === 0, color: vals[k] === '–' ? C.none : C.ink }); cx += w; });
    page.circle(cx + 3, y + 9.5, 3.2, C[r.status.tone]);
    page.text(cx + 10, y + 12.5, fit(r.status.text, 8.5, cols[5][1] - 16), { size: 8.5, color: C[r.status.tone], bold: true });
    y += 18;
  });
  page.line(M, y, A4.w - M, y);
  y += 16;
  const note = 'Current means SportsVIA has verified the document and your organisation has approved it, and it has not expired. ' +
    'Numbers are shown in full because this report is for your organisation’s records. Handle and store it securely.';
  wrap(note, 8, W).forEach((l) => { if (y > A4.h - 50) { page = doc.addPage(); header(page); y = 56; } page.text(M, y, l, { size: 8, color: C.muted }); y += 11; });

  // Evidence copies: up to two per page
  if (includeEvidence) {
    const withDocs = rows.filter((r) => r.docs.length);
    const blocks = [];
    for (const r of withDocs) for (const d of r.docs) blocks.push({ r, d });
    if (!blocks.length) {
      page = doc.addPage(); header(page);
      page.text(M, 76, 'Evidence copies', { size: 16, bold: true }); page.text(M, 98, 'No document copies are held for this selection.', { size: 10, color: C.muted });
    }
    let slot = 2;
    for (const { r, d } of blocks) {
      if (slot === 2) { page = doc.addPage(); header(page); slot = 0; }
      const top = slot === 0 ? 52 : 52 + (A4.h - 90) / 2;
      const boxH = (A4.h - 90) / 2 - 16;
      page.rect(M, top, W, 44, { fill: C.band });
      page.text(M + 10, top + 17, fit(`${r.name}${r.former ? ' (former)' : ''} – ${r.qual.name}`, 11, W - 20, true), { size: 11, bold: true });
      const facts = [r.rec.licence_number ? `No. ${r.rec.licence_number}` : null, `Issued ${fmtDate(r.rec.issue_date)}`, `Expires ${fmtDate(r.status.expires || r.rec.expiry_date)}`, r.status.text].filter(Boolean).join('   ·   ');
      page.text(M + 10, top + 31, fit(facts, 8.5, W - 20), { size: 8.5, color: C.muted });
      const checks = [
        ['verified', 'provisional'].includes(r.rec.status) && r.rec.reviewed_at ? `SportsVIA verified ${fmtDate(r.rec.reviewed_at)}` : 'SportsVIA check pending',
        r.approval ? `${r.approval.decision === 'approved' ? 'Approved' : 'Not approved'} by ${org.name} ${fmtDate(r.approval.decided_at)}` : `Awaiting ${org.name} approval`,
      ].join('   ·   ');
      page.text(M + 10, top + 41, fit(checks, 7.5, W - 20), { size: 7.5, color: C.muted });
      const imgTop = top + 52, imgH = boxH - 56;
      const obj = d.content_type === 'image/jpeg' ? await env.DOCS.get(d.storage_key) : null;
      const id = obj ? doc.addJpeg(await obj.arrayBuffer()) : null;
      if (id) {
        const placed = page.image(id, M, imgTop, W, imgH);
        page.rect(placed.x, placed.y, placed.w, placed.h, { stroke: C.line });
      } else {
        const file = await env.DOCS.get(d.storage_key);
        const name = `${r.name} - ${r.qual.name} - ${d.filename}`.replace(/[\\/:*?"<>|]+/g, ' ');
        if (file) doc.attach(name, await file.arrayBuffer(), d.content_type, `${r.name} – ${r.qual.name}`);
        page.rect(M, imgTop, W, 60, { stroke: C.line });
        page.text(M + 14, imgTop + 24, fit(`File attached to this PDF: ${name}`, 9.5, W - 28, true), { size: 9.5, bold: true });
        page.text(M + 14, imgTop + 40, 'Open your PDF reader’s attachments panel (paperclip icon) to view it.', { size: 8.5, color: C.muted });
      }
      slot++;
    }
  }

  // Footers with page numbers
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    p.line(M, A4.h - 34, A4.w - M, A4.h - 34);
    p.text(M, A4.h - 22, fit(`Confidential – contains personal information. Generated by SportsVIA for ${org.name} on ${stamp}.`, 7.5, W - 70), { size: 7.5, color: C.muted });
    p.text(A4.w - M - 55, A4.h - 22, `Page ${i + 1} of ${total}`, { size: 7.5, color: C.muted });
  });

  return { bytes: await doc.toBytes(), title, rows: rows.length, documents: rows.reduce((n, r) => n + r.docs.length, 0) };
}
