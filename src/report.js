// Organisation qualification reports: a summary table plus copies of the
// evidence (e.g. every Blue Card for the selected staff), as one PDF.
import { PDFDoc, A4, fit, wrap, textWidth } from './pdf.js';
import { all, loadCatalogue, orgAccessibleRecordsBulk, retained, ruleQualIds } from './data.js';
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
    ruleQualIds(r, catalogue).forEach((x) => ids.add(x));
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

// ---------------------------------------------------------------- compliance (audit) report
// Everyone's compliance right now, by role and by person, plus the Queensland Blue Card register.
// `members` is the organisation's member list as the portal sees it (roles with each requirement).
const REQ_WORD = { met: 'Current', expiring: 'Expiring soon', grace: 'Renew now', provisional: 'Provisional', pending: 'Being checked', missing: 'Missing', expired: 'Expired',
  incomplete: 'Details needed', due_after_start: 'Due', manual_check: 'Checked by the organisation', wrong_state: 'Not valid in this state', unavailable: 'Not on SportsVIA yet' };
const reqWord = (q) => (q.blueCard?.notice ? `Blue Card ${q.blueCard.notice.kind}` : q.pendingWith === 'link' ? 'Approved, not linked in the Blue Card portal'
  : q.result === 'pending' && q.pendingWith === 'organisation' ? 'Waiting for organisation approval' : q.result === 'pending' && q.pendingWith === 'sportsvia' ? 'Approved, SportsVIA checking' : REQ_WORD[q.result] || q.result);
const reqTone = (q) => (['met', 'manual_check'].includes(q.result) ? 'ok' : q.result === 'pending' && q.pendingWith === 'sportsvia' ? 'info'
  : ['expiring', 'grace', 'provisional', 'due_after_start'].includes(q.result) && !q.blocks ? 'warn' : 'bad');
const svChecking = (r) => r.status === 'not_cleared' && r.blocking.length > 0 && r.blocking.every((q) => q.result === 'pending' && q.pendingWith === 'sportsvia');
function personStatus(m, roles) {
  if (['cleared'].includes(m.overall)) return ['ok', 'Compliant'];
  if (m.overall === 'cleared_due_soon') return ['warn', 'Compliant, due soon'];
  const bad = roles.filter((r) => r.status === 'not_cleared');
  if (bad.length && bad.every(svChecking)) return ['info', 'SportsVIA checking'];
  return ['bad', 'Non-compliant'];
}

export async function buildComplianceReport({ org, scopeName, generatedBy, members, today }) {
  const active = members.filter((m) => m.status === 'active');
  const people = active.map((m) => ({ m, roles: m.roles.filter((r) => !r.ended) })).filter((x) => x.roles.length)
    .sort((a, b) => (a.m.name || '').localeCompare(b.m.name || ''));
  for (const x of people) x.status = personStatus(x.m, x.roles);
  const compliant = people.filter((x) => ['ok', 'warn'].includes(x.status[0])).length;
  const checking = people.filter((x) => x.status[0] === 'info').length;
  const non = people.length - compliant - checking;
  const allReqs = people.flatMap((x) => x.roles.flatMap((r) => r.requirements.filter((q) => q.level === 'mandatory').map((q) => ({ q, m: x.m }))));
  const uniq = (list) => { const seen = new Set(); return list.filter(({ q, m }) => { const k = m.membershipId + '|' + q.label; if (seen.has(k)) return false; seen.add(k); return true; }); };
  const expired = uniq(allReqs.filter(({ q }) => q.result === 'expired')).length;
  const soon = uniq(allReqs.filter(({ q }) => q.expires && q.expires >= today && q.expires <= addDaysIso(today, 30) && ['met', 'expiring', 'grace', 'provisional'].includes(q.result))).length;
  const invited = members.filter((m) => m.status === 'invited').length;

  const title = 'Compliance report';
  const doc = new PDFDoc({ title: `${org.name} – ${title}`, author: 'SportsVIA' });
  const stamp = fmtStamp(new Date().toISOString());
  const pages = [];
  const header = (p) => {
    p.text(M, 30, 'SportsVIA', { size: 9, bold: true, color: C.ok });
    p.text(M + 70, 30, fit(`${org.name}${scopeName ? ` › ${scopeName}` : ''} · ${title} · ${stamp}`, 8, 400), { size: 8, color: C.muted });
    p.line(M, 38, A4.w - M, 38);
  };
  const newPage = () => { const p = doc.addPage(); header(p); pages.push(p); return p; };
  let page = newPage();
  let y = 76;
  page.text(M, y, title, { size: 22, bold: true }); y += 22;
  page.text(M, y, fit(org.name + (scopeName ? ` › ${scopeName}` : ''), 12, W), { size: 12, color: C.muted }); y += 22;
  for (const [k, v] of [['Generated by', generatedBy], ['Generated on', `${stamp} (Brisbane)`], ['Status as at', fmtDate(today)]]) {
    page.text(M, y, k, { size: 9, color: C.muted }); page.text(M + 100, y, v, { size: 9.5 }); y += 14;
  }
  y += 10;
  // Summary boxes
  const overall = non ? ['bad', 'Non-compliant'] : checking ? ['info', 'Waiting on SportsVIA'] : people.length ? ['ok', 'Compliant'] : ['none', 'No one holds a role'];
  const boxes = [[overall[1], 'Overall', overall[0]], [`${compliant} of ${people.length}`, `people compliant${people.length ? ` (${Math.round((compliant / people.length) * 100)}%)` : ''}`, compliant === people.length ? 'ok' : 'bad'],
    [String(expired), 'expired qualifications', expired ? 'bad' : 'ok'], [String(soon), 'expiring in 30 days', soon ? 'warn' : 'ok'], [String(invited), 'invitations not accepted', 'none']];
  const bw = (W - 4 * 8) / 5;
  boxes.forEach(([big, small, tone], i) => {
    const bx = M + i * (bw + 8);
    page.rect(bx, y, bw, 46, { fill: C.band });
    page.rect(bx, y, 3, 46, { fill: C[tone] });
    let fs = 13; while (fs > 8 && textWidth(big, fs, true) > bw - 14) fs -= 0.5;
    page.text(bx + 10, y + 20, big, { size: fs, bold: true, color: tone === 'none' ? C.ink : C[tone] });
    wrap(small, 7.5, bw - 14).slice(0, 2).forEach((l, j) => page.text(bx + 10, y + 32 + j * 9, l, { size: 7.5, color: C.muted }));
  });
  y += 66;

  const ensure = (h, onBreak) => { if (y + h > A4.h - 50) { page = newPage(); y = 60; onBreak?.(); } };
  const heading = (t) => { ensure(60); page.text(M, y, t, { size: 13, bold: true }); y += 8; page.line(M, y, A4.w - M, y, { color: C.ink, width: 1 }); y += 8; };
  const tableHead = (cols) => {
    page.rect(M, y, W, 18, { fill: C.ink });
    let cx = M + 6;
    for (const [h, w] of cols) { page.text(cx, y + 12.5, h, { size: 8, bold: true, color: '#ffffff' }); cx += w; }
    y += 18;
  };

  // By role
  heading('By role');
  const groups = new Map();
  for (const x of people) for (const r of x.roles) {
    const k = `${r.positionName}${r.place ? ` · ${r.place}` : ''}`;
    if (!groups.has(k)) groups.set(k, { n: 0, ok: 0 });
    const g = groups.get(k); g.n++; if (r.status !== 'not_cleared') g.ok++;
  }
  const rc = [['Role', W - 160], ['People', 70], ['Compliant', 90]];
  tableHead(rc);
  const gl = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (!gl.length) { page.text(M + 6, y + 13, 'No one holds a role yet.', { size: 9, color: C.muted }); y += 20; }
  gl.forEach(([k, g], i) => {
    ensure(18, () => tableHead(rc));
    if (i % 2) page.rect(M, y, W, 18, { fill: '#f7f9f8' });
    page.text(M + 6, y + 12.5, fit(k, 8.5, rc[0][1] - 10), { size: 8.5 });
    page.text(M + 6 + rc[0][1], y + 12.5, String(g.n), { size: 8.5 });
    page.text(M + 6 + rc[0][1] + rc[1][1], y + 12.5, `${g.ok} of ${g.n}`, { size: 8.5, bold: true, color: g.ok === g.n ? C.ok : C.bad });
    y += 18;
  });
  y += 20;

  // People: name, roles and status on the left; each required qualification on the right
  heading('People');
  const pc = [['Name and roles', 160], ['Status', 90], ['Required qualifications', W - 250]];
  tableHead(pc);
  const qx = M + 6 + 250, qw = W - 256;
  people.forEach((x, i) => {
    const reqs = [];
    const seen = new Set();
    for (const r of x.roles) for (const q of r.requirements.filter((z) => z.level === 'mandatory')) if (!seen.has(q.label)) { seen.add(q.label); reqs.push(q); }
    const reqLines = reqs.map((q) => ({ q, lines: wrap(`${q.label}: ${reqWord(q)}${q.expires && q.result !== 'missing' ? `, ${q.result === 'expired' ? 'expired' : 'expires'} ${fmtShort(q.expires)}` : ''}`, 8, qw - 12) }));
    const roleLines = wrap(x.roles.map((r) => r.positionName + (r.place ? ` (${r.place})` : '')).join(', '), 7.5, 150);
    const h = Math.max(14 + 10 + roleLines.length * 9.5 + (x.m.publicId ? 9.5 : 0), 8 + reqLines.reduce((n, r) => n + r.lines.length * 10.5, 0)) + 6;
    ensure(h, () => tableHead(pc));
    if (i % 2) page.rect(M, y, W, h, { fill: '#f7f9f8' });
    let ly = y + 13;
    page.text(M + 6, ly, fit(x.m.name || x.m.email, 9, 150, true), { size: 9, bold: true }); ly += 10;
    if (x.m.publicId) { page.text(M + 6, ly, x.m.publicId, { size: 7.5, color: C.muted }); ly += 9.5; }
    roleLines.forEach((l) => { page.text(M + 6, ly, l, { size: 7.5, color: C.muted }); ly += 9.5; });
    page.circle(M + 6 + 160 + 3, y + 9.5, 3.2, C[x.status[0]]);
    wrap(x.status[1], 8, 74, true).forEach((l, j) => page.text(M + 6 + 160 + 10, y + 12.5 + j * 10, l, { size: 8, bold: true, color: C[x.status[0]] }));
    let ry = y + 12.5;
    for (const { q, lines } of reqLines) {
      page.circle(qx + 3, ry - 3, 2.6, C[reqTone(q)]);
      lines.forEach((l) => { page.text(qx + 10, ry, l, { size: 8 }); ry += 10.5; });
    }
    y += h;
    page.line(M, y, A4.w - M, y);
  });
  if (!people.length) { page.text(M + 6, y + 13, 'No one holds a role yet.', { size: 9, color: C.muted }); y += 20; }
  y += 20;

  // Queensland Blue Card register
  const bc = [];
  for (const x of people) {
    const q = x.roles.flatMap((r) => r.requirements).find((z) => z.blueCard);
    if (!q) continue;
    const rec = (x.m.records || []).filter((r) => r.qualTypeId === q.qualTypeId || (q.options || []).some((o) => o.qualTypeId === r.qualTypeId) || /blue card/i.test(r.name || ''))
      .sort((a, b) => String(b.expiryDate || '').localeCompare(String(a.expiryDate || '')))[0];
    bc.push({ name: x.m.name, number: rec?.licenceNumber || '–', expires: rec?.expiryDate || q.expires, linked: q.blueCard.linkedOn, checked: rec?.validityCheckedAt, notice: q.blueCard.notice });
  }
  if (bc.length) {
    heading('Blue Card register (Queensland)');
    const cc = [['Name', 150], ['Card number', 90], ['Expires', 70], ['Linked in BCS portal', 105], ['Validity checked', W - 415]];
    tableHead(cc);
    bc.forEach((b, i) => {
      ensure(18, () => tableHead(cc));
      if (i % 2) page.rect(M, y, W, 18, { fill: '#f7f9f8' });
      let cx = M + 6;
      const vals = [[b.name + (b.notice ? ` (${b.notice.kind})` : ''), b.notice ? C.bad : C.ink, !!b.notice], [b.number], [fmtShort(b.expires)], [b.linked ? fmtShort(b.linked) : 'Not linked', b.linked ? C.ink : C.bad, !b.linked], [b.checked ? fmtShort(b.checked) : '–']];
      cc.forEach(([, w], k) => { page.text(cx, y + 12.5, fit(vals[k][0], 8.5, w - 8, !!vals[k][2]), { size: 8.5, color: vals[k][1] || C.ink, bold: !!vals[k][2] }); cx += w; });
      y += 18;
    });
    y += 16;
  }

  // Notes
  const notes = [`A qualification counts once SportsVIA has verified the document and ${org.name} has approved it. Statuses are as at the time this report was generated.`,
    'Each person is responsible for the accuracy of the information they provide and for their own compliance.',
    'This report contains personal information. Store and share it securely.'];
  for (const n of notes) for (const l of wrap(n, 8, W)) { ensure(12); page.text(M, y, l, { size: 8, color: C.muted }); y += 11; }

  // Page numbers
  pages.forEach((p, i) => p.text(A4.w - M - 50, A4.h - 24, `Page ${i + 1} of ${pages.length}`, { size: 7.5, color: C.muted }));
  return doc.toBytes();
}
function addDaysIso(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
