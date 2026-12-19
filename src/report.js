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

// ---- SportsVIA look: the orb, a dark green header band with the wordmark, lime accents ----
const INK = '#0b1a10', LIME = '#c8f55a', SAGE = '#a9bdae';
const ORB = { ok: ['#7fbb1c', '#c8f55a', '#f2ffc2', INK], warn: ['#e39a17', '#ffc24d', '#fff1c9', '#2e1e00'], bad: ['#d9362b', '#ff6b5e', '#ffd0ca', '#2a0400'],
  info: ['#7d7ae0', '#b8b6f5', '#f0efff', '#14142b'], none: ['#9fb2a6', '#d7e2da', '#ffffff', INK] };
// The orb: a glossy circle in the status colour, with its mark (tick, cross, !, clock) when big enough
function drawOrb(p, cx, cy, r, tone = 'ok', glyph = r >= 6) {
  const [dark, mid, light, ink] = ORB[tone] || ORB.none;
  p.circle(cx, cy, r, dark);
  p.circle(cx - r * 0.07, cy - r * 0.07, r * 0.88, mid);
  if (!glyph) return;
  const w = Math.max(1, r * 0.2);
  if (tone === 'ok') p.path([[cx - r * 0.42, cy + r * 0.02], [cx - r * 0.12, cy + r * 0.32], [cx + r * 0.44, cy - r * 0.32]], { color: ink, width: w });
  else if (tone === 'bad') { p.path([[cx - r * 0.32, cy - r * 0.32], [cx + r * 0.32, cy + r * 0.32]], { color: ink, width: w }); p.path([[cx + r * 0.32, cy - r * 0.32], [cx - r * 0.32, cy + r * 0.32]], { color: ink, width: w }); }
  else if (tone === 'warn') { p.path([[cx, cy - r * 0.42], [cx, cy + r * 0.1]], { color: ink, width: w }); p.circle(cx, cy + r * 0.38, w * 0.6, ink); }
  else if (tone === 'info') { p.path([[cx, cy - r * 0.4], [cx, cy], [cx + r * 0.3, cy + r * 0.18]], { color: ink, width: w }); }
  else { for (const dx of [-0.3, 0, 0.3]) p.circle(cx + r * dx, cy, w * 0.55, ink); }
}
const rightText = (p, xRight, y, str, opts) => p.text(xRight - textWidth(str, opts.size, !!opts.bold), y, str, opts);
// First page: a dark band with the orb, SportsVIA wordmark, the report's title and who it's for.
// Other pages: a slim band. Content starts at y = 152 on the first page, 60 on the rest.
function brandHeader(p, { title, sub, right = [], first }) {
  if (first) {
    p.rect(0, 0, A4.w, 126, { fill: INK });
    p.rect(0, 126, A4.w, 3, { fill: LIME });
    drawOrb(p, M + 14, 36, 14, 'ok');
    p.text(M + 36, 41.5, 'Sports', { size: 15, bold: true, color: '#f3f8f1' });
    p.text(M + 36 + textWidth('Sports', 15, true), 41.5, 'VIA', { size: 15, bold: true, color: LIME });
    right.forEach((t, i) => rightText(p, A4.w - M, 30 + i * 12, fit(t, 8.5, 240), { size: 8.5, color: SAGE }));
    p.text(M, 90, fit(title, 24, W), { size: 24, bold: true, color: '#ffffff' });
    if (sub) p.text(M, 110, fit(sub, 11, W), { size: 11, color: SAGE });
  } else {
    p.rect(0, 0, A4.w, 38, { fill: INK });
    p.rect(0, 38, A4.w, 2, { fill: LIME });
    drawOrb(p, M + 8, 19, 8, 'ok');
    p.text(M + 22, 22.5, 'Sports', { size: 9.5, bold: true, color: '#f3f8f1' });
    p.text(M + 22 + textWidth('Sports', 9.5, true), 22.5, 'VIA', { size: 9.5, bold: true, color: LIME });
    rightText(p, A4.w - M, 22.5, fit(`${title}${sub ? ' · ' + sub : ''}`, 8, 360), { size: 8, color: SAGE });
  }
}
function brandFooter(doc, text) {
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    p.line(M, A4.h - 34, A4.w - M, A4.h - 34, { color: '#dfe6e1' });
    p.text(M, A4.h - 22, fit(text, 7.5, W - 70), { size: 7.5, color: C.muted });
    rightText(p, A4.w - M, A4.h - 22, `Page ${i + 1} of ${total}`, { size: 7.5, bold: true, color: C.muted });
  });
}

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
  // Who made each decision (shown in the report; organisations keep this as part of their records)
  const deciderIds = [...new Set(Object.values(appr).map((a) => a.decided_by).filter(Boolean))];
  const deciders = deciderIds.length ? Object.fromEntries((await all(db, `SELECT id, given_name, family_name FROM people WHERE id IN (${deciderIds.map(() => '?').join(',')})`, ...deciderIds))
    .map((x) => [x.id, `${x.given_name || ''} ${x.family_name || ''}`.trim()])) : {};
  for (const a of Object.values(appr)) a.decider = (a.decided_by && deciders[a.decided_by]) || null;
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
  const header = (p) => brandHeader(p, { title, sub: org.name });
  let page = doc.addPage();
  brandHeader(page, { title, sub: org.name, first: true, right: [`Generated ${stamp}`, `by ${generatedBy}`] });
  let y = 156;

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
    const w = 30 + textWidth(text, 8.5, true);
    if (x + w > A4.w - M) { x = M; y += 26; }
    page.roundRect(x, y, w, 22, 11, { fill: C.band }); drawOrb(page, x + 11, y + 11, 6, tone); page.text(x + 21, y + 14.5, text, { size: 8.5, bold: true });
    x += w + 6;
  }
  y += 36;

  // Summary table
  const cols = [['Name', 84], ['Qualification', 92], ['Number', 56], ['Issued', 58], ['Expires', 58], ['Approved by', 80], ['Status', W - 428]];
  const tableHead = () => {
    page.roundRect(M, y, W, 20, 6, { fill: INK });
    let cx = M + 8;
    for (const [h, w] of cols) { page.text(cx, y + 13.5, h.toUpperCase(), { size: 7, bold: true, color: LIME }); cx += w; }
    y += 18;
  };
  tableHead();
  rows.forEach((r, i) => {
    if (y > A4.h - 70) { page = doc.addPage(); header(page); y = 56; tableHead(); }
    if (i % 2) page.rect(M, y, W, 18, { fill: '#f4f7f2' });
    const ap = r.approval;
    const vals = [r.name + (r.former ? ' (former)' : ''), r.qual.name, r.rec?.licence_number || '–', fmtShort(r.rec?.issue_date), fmtShort(r.status.expires || r.rec?.expiry_date)];
    let cx = M + 6;
    cols.slice(0, 5).forEach(([, w], k) => { page.text(cx, y + 12.5, fit(vals[k], 8.5, w - 8, k === 0), { size: 8.5, bold: k === 0, color: vals[k] === '–' ? C.none : C.ink }); cx += w; });
    // Approved by: name on top, date underneath (small)
    if (ap) {
      page.text(cx, y + 8.5, fit(`${ap.decision === 'approved' ? '' : 'Declined: '}${ap.decider || 'Former admin'}`, 7.5, cols[5][1] - 8), { size: 7.5 });
      page.text(cx, y + 16, fmtShort(ap.decided_at), { size: 6.5, color: C.muted });
    } else page.text(cx, y + 12.5, '–', { size: 8.5, color: C.none });
    cx += cols[5][1];
    drawOrb(page, cx + 4, y + 9, 4.5, r.status.tone, false);
    page.text(cx + 12, y + 12.5, fit(r.status.text, 8.5, cols[6][1] - 18), { size: 8.5, color: C[r.status.tone], bold: true });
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
        r.approval ? `${r.approval.decision === 'approved' ? 'Approved' : 'Not approved'} by ${r.approval.decider ? `${r.approval.decider}, ` : ''}${org.name}, ${fmtDate(r.approval.decided_at)}` : `Awaiting ${org.name} approval`,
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

  brandFooter(doc, `Confidential – contains personal information. Generated by SportsVIA for ${org.name} on ${stamp}.`);

  return { bytes: await doc.toBytes(), title, rows: rows.length, documents: rows.reduce((n, r) => n + r.docs.length, 0) };
}

// ---------------------------------------------------------------- compliance (audit) report
// Everyone's compliance right now, by role and by person, plus the Queensland Blue Card register.
// `members` is the organisation's member list as the portal sees it (roles with each requirement).
const REQ_WORD = { met: 'Current', expiring: 'Expiring soon', grace: 'Renew now', provisional: 'Provisional', pending: 'Being checked', missing: 'Missing', expired: 'Expired',
  incomplete: 'Details needed', due_after_start: 'Due', manual_check: 'Checked by the organisation', exempt: 'Exempt (on the exemptions register)', wrong_state: 'Not valid in this state', unavailable: 'Not on SportsVIA yet' };
const reqWord = (q) => (q.blueCard?.notice ? `Blue Card ${q.blueCard.notice.kind}` : q.pendingWith === 'link' ? 'Approved, not linked in the Blue Card portal'
  : q.result === 'pending' && q.pendingWith === 'organisation' ? 'Waiting for organisation approval' : q.result === 'pending' && q.pendingWith === 'sportsvia' ? 'Approved, SportsVIA checking' : REQ_WORD[q.result] || q.result);
const reqTone = (q) => (['met', 'manual_check', 'exempt'].includes(q.result) ? 'ok' : q.result === 'pending' && q.pendingWith === 'sportsvia' ? 'info'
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
  // People whose roles haven't started yet aren't part of today's compliance
  const people = active.map((m) => ({ m, roles: m.roles.filter((r) => !r.ended && !r.upcoming) })).filter((x) => x.roles.length)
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
  const orgLine = org.name + (scopeName ? ` › ${scopeName}` : '');
  const newPage = () => { const p = doc.addPage(); brandHeader(p, { title, sub: orgLine }); pages.push(p); return p; };
  let page = doc.addPage(); pages.push(page);
  brandHeader(page, { title, sub: orgLine, first: true, right: [`Status as at ${fmtDate(today)}`, `Generated ${stamp} (Brisbane)`, `by ${generatedBy}`] });
  let y = 152;
  // Summary boxes
  const overall = non ? ['bad', 'Non-compliant'] : checking ? ['info', 'Waiting on SportsVIA'] : people.length ? ['ok', 'Compliant'] : ['none', 'No one holds a role'];
  const boxes = [[overall[1], 'Overall', overall[0]], [`${compliant} of ${people.length}`, `people compliant${people.length ? ` (${Math.round((compliant / people.length) * 100)}%)` : ''}`, compliant === people.length ? 'ok' : 'bad'],
    [String(expired), 'expired qualifications', expired ? 'bad' : 'ok'], [String(soon), 'expiring in 30 days', soon ? 'warn' : 'ok'], [String(invited), 'invitations not accepted', 'none']];
  const bw = (W - 4 * 8) / 5;
  boxes.forEach(([big, small, tone], i) => {
    const bx = M + i * (bw + 8);
    page.roundRect(bx, y, bw, 64, 10, { fill: '#f2f6f0', stroke: '#e1e8e3' });
    drawOrb(page, bx + 17, y + 18, 8, tone);
    let fs = 14; while (fs > 8 && textWidth(big, fs, true) > bw - 18) fs -= 0.5;
    page.text(bx + 10, y + 43, big, { size: fs, bold: true, color: tone === 'none' ? C.ink : C[tone] });
    wrap(small, 7.5, bw - 18).slice(0, 2).forEach((l, j) => page.text(bx + 10, y + 54 + j * 8.5, l, { size: 7, color: C.muted }));
  });
  y += 84;

  const ensure = (h, onBreak) => { if (y + h > A4.h - 50) { page = newPage(); y = 60; onBreak?.(); } };
  const heading = (t) => { ensure(60); page.rect(M, y - 10, 3, 13, { fill: '#7fbb1c' }); page.text(M + 9, y, t, { size: 13, bold: true }); y += 12; };
  const tableHead = (cols) => {
    page.roundRect(M, y, W, 20, 6, { fill: INK });
    let cx = M + 6;
    for (const [h, w] of cols) { page.text(cx, y + 13.5, h.toUpperCase(), { size: 7, bold: true, color: LIME }); cx += w; }
    y += 20;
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
    if (i % 2) page.rect(M, y, W, 18, { fill: '#f4f7f2' });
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
    if (i % 2) page.rect(M, y, W, h, { fill: '#f4f7f2' });
    let ly = y + 13;
    page.text(M + 6, ly, fit(x.m.name || x.m.email, 9, 150, true), { size: 9, bold: true }); ly += 10;
    if (x.m.publicId) { page.text(M + 6, ly, x.m.publicId, { size: 7.5, color: C.muted }); ly += 9.5; }
    roleLines.forEach((l) => { page.text(M + 6, ly, l, { size: 7.5, color: C.muted }); ly += 9.5; });
    drawOrb(page, M + 6 + 160 + 4, y + 9, 5, x.status[0], false);
    wrap(x.status[1], 8, 68, true).forEach((l, j) => page.text(M + 6 + 160 + 13, y + 12.5 + j * 10, l, { size: 8, bold: true, color: C[x.status[0]] }));
    let ry = y + 12.5;
    for (const { q, lines } of reqLines) {
      drawOrb(page, qx + 3, ry - 3, 3.4, reqTone(q), false);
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
      if (i % 2) page.rect(M, y, W, 18, { fill: '#f4f7f2' });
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
  brandFooter(doc, `Confidential – contains personal information. Generated by SportsVIA for ${org.name} on ${stamp}.`);
  return doc.toBytes();
}
function addDaysIso(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// ---------------------------------------------------------------- inspection log
// Every inspection (and missed check) of each piece of equipment between two dates, for
// councils, insurers and pool safety audits.
export async function buildInspectionLog({ org, scopeName, generatedBy, from, to, equipment, inspections, missed }) {
  const title = 'Inspection log';
  const doc = new PDFDoc({ title: `${org.name} – ${title}`, author: 'SportsVIA' });
  const stamp = fmtStamp(new Date().toISOString());
  const range = `${fmtDate(from)} to ${fmtDate(to)}`;
  const orgLine = org.name + (scopeName ? ` › ${scopeName}` : '');
  const newPage = () => { const p = doc.addPage(); brandHeader(p, { title, sub: `${orgLine} · ${range}` }); return p; };
  let page = doc.addPage();
  brandHeader(page, { title, sub: orgLine, first: true, right: [range, `Generated ${stamp} (Brisbane)`, `by ${generatedBy}`] });
  let y = 152;
  const problems = inspections.filter((i) => i.flags > 0), fixed = problems.filter((i) => i.resolved).length;
  const out = equipment.filter((e) => e.outOfService).length;
  const boxes = [[String(inspections.length), 'inspections done', 'ok'], [String(problems.length), 'found a problem', problems.length ? 'bad' : 'ok'],
    [`${fixed} of ${problems.length}`, 'problems fixed', fixed === problems.length ? 'ok' : 'warn'], [String(missed.length), 'checks missed', missed.length ? 'warn' : 'ok'],
    [String(out), 'out of service now', out ? 'bad' : 'ok']];
  const bw = (W - 4 * 8) / 5;
  boxes.forEach(([big, small, tone], i) => {
    const bx = M + i * (bw + 8);
    page.roundRect(bx, y, bw, 64, 10, { fill: '#f2f6f0', stroke: '#e1e8e3' });
    drawOrb(page, bx + 17, y + 18, 8, tone);
    page.text(bx + 10, y + 43, big, { size: 14, bold: true, color: C[tone] });
    page.text(bx + 10, y + 55, fit(small, 7, bw - 18), { size: 7, color: C.muted });
  });
  y += 84;
  const ensure = (h, onBreak) => { if (y + h > A4.h - 50) { page = newPage(); y = 60; onBreak?.(); } };
  const cols = [['Date and time', 104], ['Checked by', 110], ['Result', 92], ['Details', W - 306]];
  const tableHead = () => {
    page.roundRect(M, y, W, 20, 6, { fill: INK });
    let cx = M + 6;
    for (const [h, w] of cols) { page.text(cx, y + 13.5, h.toUpperCase(), { size: 7, bold: true, color: LIME }); cx += w; }
    y += 20;
  };
  const dx = M + 6 + 306, dw = W - 312;
  const answerWord = (a) => (a.kind === 'yesno' ? (a.a === 'yes' ? 'Yes' : 'No') : a.kind === 'number' ? `${a.a}${a.unit ? ' ' + a.unit : ''}` : a.kind === 'date' ? fmtShort(a.a) : a.kind === 'photo' ? 'photo taken' : String(a.a ?? ''));
  if (!equipment.length) { page.text(M, y, 'No equipment is set up for inspections.', { size: 10, color: C.muted }); y += 20; }
  for (const e of equipment) {
    const rows = [...inspections.filter((i) => i.equipmentId === e.id).map((i) => ({ kind: 'done', at: i.at, i })),
      ...missed.filter((x) => x.equipmentId === e.id).map((x) => ({ kind: 'missed', at: x.day + ' 00:00:00', x }))].sort((a, b) => a.at.localeCompare(b.at));
    ensure(90);
    page.rect(M, y - 10, 3, 13, { fill: '#7fbb1c' });
    page.text(M + 9, y, fit(e.name, 13, W - 140, true), { size: 13, bold: true });
    if (e.outOfService) { const t = 'OUT OF SERVICE'; const w = textWidth(t, 7.5, true) + 14; page.roundRect(A4.w - M - w, y - 11, w, 15, 7.5, { fill: '#fde3e0' }); page.text(A4.w - M - w + 7, y - 1, t, { size: 7.5, bold: true, color: C.bad }); }
    y += 13;
    page.text(M + 9, y, fit([e.place || 'Whole organisation', e.location, `${e.frequencyWord} check${e.dueTime ? ` by ${e.dueTime}` : ''}`, e.removed ? 'no longer in use' : ''].filter(Boolean).join(' · '), 8, W - 9), { size: 8, color: C.muted });
    y += 10;
    tableHead();
    if (!rows.length) { page.text(M + 6, y + 13, 'No inspections in this period.', { size: 8.5, color: C.muted }); y += 40; continue; }
    rows.forEach((r, n) => {
      let lines = [];
      if (r.kind === 'done') {
        const bad = r.i.answers.filter((a) => !a.ok);
        for (const a of bad) lines.push(...wrap(`${a.q} ${answerWord(a)}${a.why && a.kind !== 'yesno' ? ` (${a.why})` : ''}`, 7.5, dw - 4));
        if (r.i.note) lines.push(...wrap(`Note: “${r.i.note}”`, 7.5, dw - 4));
        if (r.i.resolved) lines.push(...wrap(`Fixed ${fmtShort(fmtStamp(r.i.resolved.at) && r.i.resolved.at.slice(0, 10))}${r.i.resolved.by ? ` by ${r.i.resolved.by}` : ''}${r.i.resolved.note ? `: ${r.i.resolved.note}` : ''}`, 7.5, dw - 4));
        if (!lines.length) lines = [r.i.scanned ? 'All as it should be · scanned at the equipment' : 'All as it should be'];
        else if (r.i.scanned) lines.push('Scanned at the equipment');
      } else lines = ['Not checked'];
      const h = Math.max(18, 8 + lines.length * 9.5);
      ensure(h, tableHead);
      if (n % 2) page.rect(M, y, W, h, { fill: '#f4f7f2' });
      const when = r.kind === 'done' ? fmtStamp(r.at) : r.x.period.startsWith('W') ? `Week of ${fmtShort(r.x.day)}` : r.x.period.length === 7 ? `Month of ${fmtDate(r.x.day).slice(3)}` : fmtDate(r.x.day);
      page.text(M + 6, y + 12.5, fit(when, 8, 98), { size: 8 });
      page.text(M + 6 + 104, y + 12.5, fit(r.kind === 'done' ? r.i.by : '–', 8, 104), { size: 8 });
      const tone = r.kind === 'missed' ? 'warn' : r.i.flags ? (r.i.resolved ? 'info' : 'bad') : 'ok';
      const word = r.kind === 'missed' ? 'Missed' : r.i.flags ? `${r.i.flags} problem${r.i.flags === 1 ? '' : 's'}` : 'All fine';
      drawOrb(page, M + 6 + 214 + 4, y + 9, 4.5, tone, false);
      page.text(M + 6 + 214 + 12, y + 12.5, word, { size: 8, bold: true, color: C[tone] });
      lines.forEach((l, k) => page.text(dx, y + 12.5 + k * 9.5, l, { size: 7.5, color: r.kind === 'missed' ? C.muted : C.ink }));
      y += h;
    });
    y += 18;
  }
  const notes = ['Each inspection is recorded by SportsVIA with who submitted it and when (Brisbane time). “Scanned at the equipment” means the person opened the check from the QR code on it.',
    'A check is “missed” when no one did it in that day, week or month. Problems are answers outside what the organisation set as right (for example a reading outside its safe range).'];
  for (const n of notes) for (const l of wrap(n, 8, W)) { ensure(12); page.text(M, y, l, { size: 8, color: C.muted }); y += 11; }
  brandFooter(doc, `Generated by SportsVIA for ${org.name} on ${stamp}.`);
  return doc.toBytes();
}

// ---------------------------------------------------------------- document audit
// Every shared document: is it current (review date, file type), and who has confirmed reading this version
export async function buildDocumentAudit({ org, scopeName, generatedBy, documents }) {
  const title = 'Document audit';
  const doc = new PDFDoc({ title: `${org.name} – ${title}`, author: 'SportsVIA' });
  const stamp = fmtStamp(new Date().toISOString());
  const orgLine = org.name + (scopeName ? ` › ${scopeName}` : '');
  const newPage = () => { const p = doc.addPage(); brandHeader(p, { title, sub: orgLine }); return p; };
  let page = doc.addPage();
  brandHeader(page, { title, sub: orgLine, first: true, right: [`Generated ${stamp} (Brisbane)`, `by ${generatedBy}`] });
  let y = 152;
  const needs = documents.filter((d) => d.audit.state === 'bad').length, soon = documents.filter((d) => d.audit.state === 'warn').length;
  const current = documents.length - needs - soon;
  const mustRead = documents.filter((d) => d.mustRead), aud = mustRead.reduce((a, d) => a + d.audience, 0), conf = mustRead.reduce((a, d) => a + d.confirmed, 0);
  const boxes = [[String(documents.length), 'documents shared', 'ok'], [String(current), 'current', 'ok'], [String(soon), 'review due or due soon', soon ? 'warn' : 'ok'],
    [String(needs), 'need action now', needs ? 'bad' : 'ok'], [aud ? `${Math.round((conf / aud) * 100)}%` : '–', 'reads confirmed', !aud || conf === aud ? 'ok' : 'warn']];
  const bw = (W - 4 * 8) / 5;
  boxes.forEach(([big, small, tone], i) => {
    const bx = M + i * (bw + 8);
    page.roundRect(bx, y, bw, 64, 10, { fill: '#f2f6f0', stroke: '#e1e8e3' });
    drawOrb(page, bx + 17, y + 18, 8, tone);
    page.text(bx + 10, y + 43, big, { size: 14, bold: true, color: C[tone] });
    page.text(bx + 10, y + 55, fit(small, 7, bw - 18), { size: 7, color: C.muted });
  });
  y += 84;
  const ensure = (h, onBreak) => { if (y + h > A4.h - 50) { page = newPage(); y = 60; onBreak?.(); } };
  const cols = [['Document', 190], ['Version and update', 100], ['Status', 130], ['Read and confirmed', W - 420]];
  const head = () => {
    page.roundRect(M, y, W, 20, 6, { fill: INK });
    let cx = M + 6;
    for (const [h, w] of cols) { page.text(cx, y + 13.5, h.toUpperCase(), { size: 7, bold: true, color: LIME }); cx += w; }
    y += 20;
  };
  if (!documents.length) { page.text(M, y, 'No documents are shared yet.', { size: 10, color: C.muted }); y += 20; }
  else head();
  const order = { bad: 0, warn: 1, none: 2, ok: 3 };
  [...documents].sort((a, b) => order[a.audit.state] - order[b.audit.state] || a.title.localeCompare(b.title)).forEach((d, n) => {
    const left = [...wrap(d.title, 8.5, 182).slice(0, 2), fit([d.categoryWord, d.category === 'position' && d.roleNames?.length ? `for ${d.roleNames.join(', ')}` : (d.place || 'Whole organisation'), d.type.toUpperCase()].join(' · '), 7, 182)];
    const st = [d.audit.word, ...wrap(d.audit.why, 7, 112).slice(0, 2)];
    const h = Math.max(24, 8 + Math.max(left.length, st.length, 2) * 10);
    ensure(h, head);
    if (n % 2) page.rect(M, y, W, h, { fill: '#f4f7f2' });
    left.forEach((l, k) => page.text(M + 6, y + 12.5 + k * 10, l, k < left.length - 1 ? { size: 8.5, bold: true } : { size: 7, color: C.muted }));
    page.text(M + 196, y + 12.5, `Version ${d.version}`, { size: 8 });
    page.text(M + 196, y + 22.5, fit(`Updated ${fmtShort(String(d.updatedAt).slice(0, 10))}`, 7, 94), { size: 7, color: C.muted });
    const tone = d.audit.state === 'none' ? 'ok' : d.audit.state;
    drawOrb(page, M + 300, y + 9, 4.5, tone, false);
    st.forEach((l, k) => page.text(M + 308, y + 12.5 + k * 10, fit(l, k ? 7 : 8, 118, !k), k ? { size: 7, color: C.muted } : { size: 8, bold: true, color: C[tone] }));
    const rx = M + 6 + 420;
    page.text(rx, y + 12.5, d.mustRead ? `${d.confirmed} of ${d.audience}` : 'Not required', { size: 8, bold: d.mustRead, color: d.mustRead && d.confirmed < d.audience ? C.warn : C.ink });
    page.text(rx, y + 22.5, fit(d.mustRead ? 'have confirmed this version' : `shared with ${d.audience}`, 7, W - 426), { size: 7, color: C.muted });
    y += h;
  });
  // Position descriptions: which role each belongs to, whether staff must agree to it, and who has
  const pds = documents.filter((d) => d.category === 'position');
  if (pds.length) {
    y += 22; ensure(60);
    page.text(M, y, 'Position descriptions', { size: 13, bold: true }); y += 8;
    const pcols = [['Role', 150], ['Position description', 170], ['Agreement', 90], ['Read and agreed', W - 410]];
    const phead = () => { page.roundRect(M, y, W, 20, 6, { fill: INK }); let cx = M + 6; for (const [h, w] of pcols) { page.text(cx, y + 13.5, h.toUpperCase(), { size: 7, bold: true, color: LIME }); cx += w; } y += 20; };
    y += 6; phead();
    const rows = pds.flatMap((d) => (d.roleNames.length ? d.roleNames : ['No role (removed)']).map((role) => ({ role, d }))).sort((a, b) => a.role.localeCompare(b.role));
    rows.forEach(({ role, d }, n) => {
      const h = 26; ensure(h, phead);
      if (n % 2) page.rect(M, y, W, h, { fill: '#f4f7f2' });
      page.text(M + 6, y + 12.5, fit(role, 8.5, 140, true), { size: 8.5, bold: true });
      page.text(M + 6, y + 22.5, fit(d.place || 'Whole organisation', 7, 140), { size: 7, color: C.muted });
      page.text(M + 156, y + 12.5, fit(d.filename, 8, 162), { size: 8 });
      page.text(M + 156, y + 22.5, fit(`Version ${d.version} · updated ${fmtShort(String(d.updatedAt).slice(0, 10))}`, 7, 162), { size: 7, color: C.muted });
      page.text(M + 326, y + 12.5, d.mustRead ? 'Required' : 'Not required', { size: 8, bold: d.mustRead, color: d.mustRead ? C.ink : C.muted });
      page.text(M + 326, y + 22.5, d.mustRead ? 'staff confirm they agree' : 'shared to read', { size: 7, color: C.muted });
      page.text(M + 416, y + 12.5, d.mustRead ? `${d.confirmed} of ${d.audience}` : `shared with ${d.audience}`, { size: 8, bold: d.mustRead, color: d.mustRead && d.confirmed < d.audience ? C.warn : C.ink });
      if (d.mustRead) page.text(M + 416, y + 22.5, fit('have read and agreed to this version', 7, W - 422), { size: 7, color: C.muted });
      y += h;
    });
  }
  y += 18;
  const notes = ['“Current” means the file can be opened in SportsVIA and its review date hasn’t passed. Documents without a review date are flagged once they haven’t been updated for a year.',
    'Read confirmations count only the current version: when a new version is uploaded, everyone who must read it is asked again. Shared with = people who currently hold a role it’s shared with.'];
  for (const t of notes) for (const l of wrap(t, 8, W)) { ensure(12); page.text(M, y, l, { size: 8, color: C.muted }); y += 11; }
  brandFooter(doc, `Generated by SportsVIA for ${org.name} on ${stamp}.`);
  return doc.toBytes();
}

// ---------------------------------------------------------------- organisation structure chart
// A tree of the organisation and its sites, sports and clubs: who looks after each part, the
// roles held there and how compliant the people in it are. For checking the structure is right.
const KIND_WORD = { site: 'LOCATION', sport: 'BUSINESS', club: 'CLUB' };
const KIND_FILL = { org: '#0b1a10', site: '#2f6fe0', sport: '#1f9b5c', club: '#7a55e8' };
const ROLE_WORD = { owner: 'Owner', admin: 'Admin', approver: 'Approver', viewer: 'Viewer' };
export async function buildStructureChart({ org, generatedBy, whole, units, address }) {
  const title = 'Organisation structure';
  const doc = new PDFDoc({ title: `${org.name} – ${title}`, author: 'SportsVIA' });
  const stamp = fmtStamp(new Date().toISOString());
  const newPage = () => { const p = doc.addPage(); brandHeader(p, { title, sub: org.name }); return p; };
  let page = doc.addPage();
  brandHeader(page, { title, sub: org.name, first: true, right: [`Generated ${stamp} (Brisbane)`, `by ${generatedBy}`] });
  let y = 152;
  const active = units.filter((u) => !u.archived);
  const counts = ['site', 'sport', 'club'].map((k) => [active.filter((u) => u.kind === k).length, k]);
  const tops = active.filter((u) => !u.parentId || !active.some((p) => p.id === u.parentId));
  const sum = (k) => tops.reduce((n, u) => n + (u[k] || 0), 0);
  const tot = whole || { people: sum('people'), compliant: sum('compliant'), nonCompliant: sum('nonCompliant') };
  const boxes = [[String(tot.people), 'people with a role', 'ok'],
    [tot.people ? `${Math.round((tot.compliant / tot.people) * 100)}%` : '–', 'compliant', !tot.people || tot.nonCompliant === 0 ? 'ok' : 'bad'],
    ...counts.map(([n, k]) => [String(n), `${k}${n === 1 ? '' : 's'}`, 'none']),
    [String(active.filter((u) => !u.team.length).length), 'parts with no admin', active.some((u) => !u.team.length) ? 'warn' : 'ok']];
  const bw = (W - (boxes.length - 1) * 8) / boxes.length;
  boxes.forEach(([big, small, tone], i) => {
    const bx = M + i * (bw + 8);
    page.roundRect(bx, y, bw, 56, 10, { fill: '#f2f6f0', stroke: '#e1e8e3' });
    page.text(bx + 10, y + 26, big, { size: 15, bold: true, color: C[tone] || C.ink });
    page.text(bx + 10, y + 42, fit(small, 7, bw - 16), { size: 7, color: C.muted });
  });
  y += 76;

  // One box per part, indented under its parent, joined by elbow lines
  const IND = 26, roots = active.filter((u) => !u.parentId || !active.some((p) => p.id === u.parentId));
  const order = { site: 0, sport: 1, club: 2 };
  const kidsOf = (id) => active.filter((u) => u.parentId === id).sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
  const drawn = []; // { depth, top, mid } to draw connectors per page
  const nodeHeight = (n, w) => {
    const rolesLines = n.roles.length ? wrap(n.roles.map(([r, c]) => `${r} ×${c}`).join(' · '), 7.5, w - 24).length : 1;
    return 46 + Math.max(1, n.team.length) * 11 + rolesLines * 10;
  };
  const drawNode = (n, depth) => {
    const x = M + depth * IND, w = W - depth * IND, h = nodeHeight(n, w);
    if (y + h > A4.h - 50) { page = newPage(); y = 60; drawn.length = 0; }
    // connector from the parent's left side
    if (depth > 0) {
      const parent = [...drawn].reverse().find((d) => d.depth === depth - 1);
      const px = M + (depth - 1) * IND + 12;
      page.line(px, parent ? parent.bottom : y - 6, px, y + 18, { color: '#b9c6bd', width: 1 });
      page.line(px, y + 18, x, y + 18, { color: '#b9c6bd', width: 1 });
    }
    page.roundRect(x, y, w, h, 8, { fill: n.kind === 'org' ? '#f2f6f0' : '#ffffff', stroke: n.kind === 'org' ? '#c8d6cc' : '#dfe6e1', width: n.kind === 'org' ? 1 : 0.75 });
    const tag = n.kind === 'org' ? 'ORGANISATION' : KIND_WORD[n.kind];
    const tw = textWidth(tag, 6.5, true) + 12;
    page.roundRect(x + 10, y + 9, tw, 13, 6.5, { fill: KIND_FILL[n.kind] });
    page.text(x + 16, y + 18.5, tag, { size: 6.5, bold: true, color: n.kind === 'org' ? LIME : '#ffffff' });
    page.text(x + 16 + tw, y + 19, fit(n.name, 11, w - tw - 150, true), { size: 11, bold: true });
    // compliance on the right
    const tone = !n.people ? 'none' : n.nonCompliant ? 'bad' : n.withSportsVIA ? 'info' : 'ok';
    drawOrb(page, x + w - 120, y + 15, 5, tone, false);
    page.text(x + w - 110, y + 18, !n.people ? 'No one yet' : `${n.compliant} of ${n.people} compliant`, { size: 8, bold: true, color: C[tone] });
    let ty = y + 34;
    page.text(x + 16, ty, fit([n.where, n.state ? `State: ${n.state}` : 'No state set'].filter(Boolean).join(' · '), 7.5, w - 30), { size: 7.5, color: n.state ? C.muted : C.warn });
    ty += 12;
    if (n.team.length) for (const t of n.team) { page.text(x + 16, ty, fit(`${ROLE_WORD[t.role] || t.role}: ${t.name}${t.email ? ` (${t.email})` : ''}`, 7.5, w - 30), { size: 7.5, color: C.ink }); ty += 11; }
    else { page.text(x + 16, ty, n.kind === 'org' ? 'No organisation admins' : 'No admin here: organisation admins look after it', { size: 7.5, color: C.warn }); ty += 11; }
    const rl = n.roles.length ? wrap('Roles here: ' + n.roles.map(([r, c]) => `${r} ×${c}`).join(' · '), 7.5, w - 30) : ['No roles held directly here'];
    for (const l of rl) { page.text(x + 16, ty + 1, l, { size: 7.5, color: C.muted }); ty += 10; }
    drawn.push({ depth, bottom: y + h });
    y += h + 10;
  };
  const walk = (u, depth) => { drawNode(u, depth); for (const k of kidsOf(u.id)) walk(k, depth + 1); };
  // Admins of one part see only their part, so the chart starts there
  if (whole) drawNode({ kind: 'org', name: org.name, where: address || 'No address yet', state: org.address_state || null, team: whole?.team || [], roles: whole?.rolesDirect || [],
    people: whole?.people || 0, compliant: whole?.compliant || 0, nonCompliant: whole?.nonCompliant || 0, withSportsVIA: whole?.withSportsVIA || 0 }, 0);
  for (const r of roots.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name))) walk(r, whole ? 1 : 0);
  if (!roots.length) { page.text(M, y + 4, 'No locations, businesses or clubs yet: everyone belongs to the organisation as a whole.', { size: 9, color: C.muted }); y += 20; }

  y += 8;
  const notes = ['People and compliance for each part include everyone holding a role in it or in anything inside it, so a person can be counted in more than one part. “Roles here” counts only roles held directly in that part.',
    'Admins of a part see and manage only the people with roles in their part. Organisation admins see everything. Archived parts are not shown.'];
  for (const t of notes) for (const l of wrap(t, 8, W)) { if (y + 12 > A4.h - 50) { page = newPage(); y = 60; } page.text(M, y, l, { size: 8, color: C.muted }); y += 11; }
  brandFooter(doc, `Generated by SportsVIA for ${org.name} on ${stamp}.`);
  return doc.toBytes();
}

// ---------------------------------------------------------------- invoices from SportsVIA (sent outside Stripe)
// A tax invoice when SportsVIA's ABN is set (Control Centre → Invoices → Business details), otherwise an invoice.
export async function buildInvoicePdf({ invoice: inv, business: b = {} }) {
  const title = b.abn ? 'Tax invoice' : 'Invoice';
  const doc = new PDFDoc({ title: `${title} ${inv.number}`, author: b.business_name || 'SportsVIA' });
  const p = doc.addPage();
  const money = (n) => '$' + Number(n || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const d = (s) => (s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '–');
  brandHeader(p, { title, sub: inv.number, first: true, right: [`Issued ${d(inv.issuedOn)}`, `Due ${d(inv.dueOn)}`] });
  let y = 150;
  // From and to
  const from = [b.business_name || 'SportsVIA', b.abn ? `ABN ${b.abn}` : null, ...(b.address || '').split('\n'), b.email, b.phone].filter(Boolean);
  const to = (inv.billTo || '').split('\n').filter(Boolean);
  p.text(M, y, 'FROM', { size: 7, bold: true, color: C.muted }); p.text(M + W / 2, y, 'BILL TO', { size: 7, bold: true, color: C.muted });
  y += 13;
  const rows = Math.max(from.length, to.length);
  for (let i = 0; i < rows; i++) {
    if (from[i]) p.text(M, y, fit(from[i], 9.5, W / 2 - 10, i === 0), { size: 9.5, bold: i === 0 });
    if (to[i]) p.text(M + W / 2, y, fit(to[i], 9.5, W / 2, i === 0), { size: 9.5, bold: i === 0 });
    y += 13;
  }
  y += 14;
  // Lines
  const cols = [['Description', W - 230], ['Qty', 50], ['Unit price', 85], ['Amount', 95]];
  p.roundRect(M, y, W, 20, 6, { fill: INK });
  let cx = M + 8;
  cols.forEach(([h, w], i) => { const tx = i ? cx + w - 8 - textWidth(h.toUpperCase(), 7, true) : cx; p.text(tx, y + 13.5, h.toUpperCase(), { size: 7, bold: true, color: LIME }); cx += w; });
  y += 20;
  for (const l of inv.lines) {
    const desc = wrap(l.description, 9, cols[0][1] - 12);
    const h = Math.max(22, desc.length * 11 + 10);
    p.line(M, y + h, M + W, y + h, { color: C.line });
    desc.forEach((t, k) => p.text(M + 8, y + 14 + k * 11, t, { size: 9 }));
    const vals = [String(l.quantity), money(l.unitCents / 100), money((l.quantity * l.unitCents) / 100)];
    let vx = M + 8 + cols[0][1];
    vals.forEach((v, i) => { const w = cols[i + 1][1]; p.text(vx + w - 8 - textWidth(v, 9), y + 14, v, { size: 9 }); vx += w; });
    y += h;
  }
  y += 12;
  const tot = [['Subtotal (ex GST)', money(inv.subtotal)], ['GST', money(inv.gst)], ['Total (AUD)', money(inv.total)]];
  tot.forEach(([l, v], i) => {
    const last = i === tot.length - 1;
    if (last) p.roundRect(M + W - 230, y - 4, 230, 24, 6, { fill: '#f2f6f0' });
    p.text(M + W - 220, y + 11, l, { size: last ? 10 : 9, bold: last, color: last ? C.ink : C.muted });
    p.text(M + W - 10 - textWidth(v, last ? 11 : 9, last), y + 11, v, { size: last ? 11 : 9, bold: last });
    y += last ? 28 : 18;
  });
  if (inv.status === 'paid') { y += 4; p.text(M, y, `PAID ${d(inv.paidOn)}`, { size: 14, bold: true, color: C.ok }); y += 18; }
  // How to pay
  y += 16;
  if (b.bank_name || b.bsb || b.account_number) {
    p.text(M, y, 'HOW TO PAY', { size: 7, bold: true, color: C.muted }); y += 13;
    for (const l of [b.bank_name ? `Bank: ${b.bank_name}` : null, b.bsb ? `BSB: ${b.bsb}` : null, b.account_number ? `Account: ${b.account_number}` : null, `Reference: ${inv.number}`].filter(Boolean)) { p.text(M, y, l, { size: 9.5 }); y += 13; }
    y += 8;
  }
  for (const t of [inv.notes, b.invoice_note].filter(Boolean)) for (const l of wrap(t, 8.5, W)) { p.text(M, y, l, { size: 8.5, color: C.muted }); y += 11; }
  brandFooter(doc, `${b.business_name || 'SportsVIA'}${b.abn ? ` · ABN ${b.abn}` : ''} · ${inv.number}`);
  return doc.toBytes();
}

// ---------------------------------------------------------------- spreadsheets (made on the server, logged)
// Members (compliance by requirement) or the expiry outlook, as CSV rows.
// Contact details (email, phone, date of birth) only when asked for.
const SHEET_ROLE_WORD = { cleared: 'Compliant', cleared_due_soon: 'Compliant, due soon', not_cleared: 'Not compliant' };
export function memberSpreadsheet(members, { kind = 'members', contact = false, days = 90, today }) {
  const who = (m) => (contact ? [m.name || '', m.publicId || '', m.email || '', m.phone || '', m.dateOfBirth || ''] : [m.name || '', m.publicId || '']);
  const whoHead = contact ? ['Name', 'SportsVIA ID', 'Email', 'Phone', 'Date of birth'] : ['Name', 'SportsVIA ID'];
  if (kind === 'expiring') {
    const map = new Map();
    for (const m of members.filter((x) => x.status === 'active')) for (const r of (m.roles || []).filter((x) => !x.ended)) for (const q of r.requirements) {
      if (q.level !== 'mandatory' || !q.expires || !['met', 'expiring', 'grace', 'expired', 'provisional'].includes(q.result)) continue;
      const d = Math.round((Date.parse(q.expires) - Date.parse(today)) / 86400e3);
      if (d > days) continue;
      const key = `${m.membershipId}|${q.label}`;
      if (!map.has(key)) map.set(key, { m, label: q.label, expires: q.expires, d, roles: new Set() });
      map.get(key).roles.add(r.positionName + (r.place ? ` (${r.place})` : ''));
    }
    const xs = [...map.values()].sort((a, b) => a.expires.localeCompare(b.expires));
    return { people: new Set(xs.map((x) => x.m.membershipId)).size,
      rows: [['Expires', 'Days', ...whoHead, 'Qualification', 'Roles'], ...xs.map((x) => [x.expires, x.d, ...who(x.m), x.label, [...x.roles].join('; ')])] };
  }
  const rows = [[...whoHead, 'Compliance', 'Role', 'Place', 'Role status', 'Requirement', 'Required or desirable', 'Status', 'Expires']];
  for (const m of members) {
    if (m.status === 'invited') { rows.push([...who(m), 'Invited', (m.invitedTo || []).map((x) => x.positionName).join('; '), '', '', '', '', '', '']); continue; }
    const roles = (m.roles || []).filter((x) => !x.ended);
    const overall = personStatus(m, roles)[1];
    for (const r of roles) for (const q of r.requirements) rows.push([...who(m), overall, r.positionName, r.place || '', SHEET_ROLE_WORD[r.status] || r.status, q.label, q.level === 'mandatory' ? 'Required' : 'Desirable', reqWord(q), q.expires || '']);
    if (!roles.length) rows.push([...who(m), overall, '', '', '', '', '', '', '']);
  }
  return { people: members.length, rows };
}
// The first lines of every spreadsheet an organisation downloads: who downloaded it and when, and that
// SportsVIA can't control the data once it has left SportsVIA. Then a blank line before the table.
export function downloadNote({ by, email, org }) {
  return [[`Downloaded from SportsVIA by ${by || email}${email && by && by !== email ? ` (${email})` : ''} on ${fmtStamp(new Date().toISOString())} (Brisbane time)${org ? ` for ${org}` : ''}.`],
    ['SportsVIA can’t control or protect this data once it’s downloaded. Keep it secure, share it only with people who need it, and delete it when you no longer need it.'], []];
}
// CSV text; cells that a spreadsheet would treat as a formula are made plain text
export function toCsv(rows) {
  const cell = (v) => { let s = v == null ? '' : String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

// ---------------------------------------------------------------- one form report (Forms, Plus plan)
// Everything about a report: the answers, photos, the manager's review, what was done and its history.
const FR_TONE = { urgent: 'bad', high: 'warn', normal: 'info', low: 'none' };
const answerText = (q, v, photoCount) => {
  if (q.kind === 'photos') return photoCount ? `${photoCount} photo${photoCount === 1 ? '' : 's'} (below)` : 'None';
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '–';
  if (q.kind === 'yesno') return v === 'yes' ? 'Yes' : 'No';
  if (q.kind === 'date') return fmtShort(v);
  if (q.kind === 'multi') return v.join(', ');
  if (q.kind === 'priority') return { low: 'Low', normal: 'Medium', high: 'High', urgent: 'Urgent' }[v] || v;
  if (q.kind === 'equipment') return v.name || '–';
  if (q.kind === 'declaration') return v ? 'Confirmed' : 'Not confirmed';
  if (q.kind === 'number') return `${q.unit === '$' ? '$' : ''}${v}${q.unit && q.unit !== '$' ? ' ' + q.unit : ''}`;
  return String(v);
};
const frShown = (q, answers, fields) => { if (!q.showIf) return true; const src = fields.find((y) => y.id === q.showIf.field); if (src && !frShown(src, answers, fields)) return false; const v = answers[q.showIf.field]; return Array.isArray(v) ? v.includes(q.showIf.is) : v === q.showIf.is; };
export async function buildFormReportPdf({ org, report: r, photos = [], generatedBy, confidential }) {
  const doc = new PDFDoc({ title: `${org.name} – ${r.ref}`, author: 'SportsVIA' });
  const stamp = fmtStamp(new Date().toISOString());
  const sub = `${org.name}${confidential ? ' · CONFIDENTIAL' : ''}`;
  const newPage = () => { const p = doc.addPage(); brandHeader(p, { title: `${r.ref} · ${r.formTitle}`, sub }); return p; };
  let page = doc.addPage();
  brandHeader(page, { title: `${r.ref} · ${r.formTitle}`, sub, first: true, right: [`Generated ${stamp} (Brisbane)`, `by ${generatedBy}`] });
  let y = 150;
  const ensure = (h) => { if (y + h > A4.h - 50) { page = newPage(); y = 60; } };
  // Summary boxes
  const boxes = [[r.statusWord, 'Status', r.status === 'closed' ? 'ok' : r.status === 'new' ? 'warn' : 'info'], [r.priorityWord, 'Priority', FR_TONE[r.priority] || 'none'],
    [fmtStamp(r.sentAt), 'Sent', 'none'], [r.closedAt ? fmtStamp(r.closedAt) : '–', 'Closed', r.closedAt ? 'ok' : 'none']];
  const bw = (W - 3 * 8) / 4;
  boxes.forEach(([big, small, tone], i) => {
    const bx = M + i * (bw + 8);
    page.roundRect(bx, y, bw, 52, 10, { fill: '#f2f6f0', stroke: '#e1e8e3' });
    drawOrb(page, bx + 15, y + 16, 6, tone, false);
    page.text(bx + 26, y + 19, small.toUpperCase(), { size: 7, bold: true, color: C.muted });
    page.text(bx + 10, y + 40, fit(big, 10, bw - 18, true), { size: 10, bold: true });
  });
  y += 70;
  const kv = (label, value) => {
    const lines = wrap(value || '–', 9.5, W - 170);
    ensure(14 * lines.length + 6);
    page.text(M, y, fit(label, 8.5, 158, true), { size: 8.5, bold: true, color: C.muted });
    lines.forEach((l, k) => page.text(M + 168, y + k * 13, l, { size: 9.5 }));
    y += 13 * lines.length + 6;
  };
  const head = (t) => { ensure(40); y += 8; page.roundRect(M, y, W, 22, 6, { fill: INK }); page.text(M + 10, y + 14.5, t.toUpperCase(), { size: 8, bold: true, color: LIME }); y += 34; };
  head('Details');
  kv('Place', r.place || 'Whole organisation');
  kv('Reported by', r.reporter + (r.reporterContact ? ` (${r.reporterContact})` : '') + (r.source === 'public' ? ' · public link' : r.source === 'portal' ? ` · entered by ${r.loggedBy || 'a manager'}` : ''));
  kv('Handled by', r.assignedName || 'Not assigned');
  const sect = (stage, title) => {
    const qs = r.fields.filter((q) => q.stage === stage);
    const ans = stage === 'review' ? r.review : r.answers;
    if (!qs.some((q) => q.kind !== 'heading')) return;
    head(title);
    for (const q of qs) {
      if (!frShown(q, ans, r.fields)) continue;
      if (q.kind === 'heading') { if (stage === 'report' && q.tone) continue; ensure(22); y += 4; page.text(M, y, fit(q.label, 10, W, true), { size: 10, bold: true }); y += 16; continue; }
      kv(q.label, answerText(q, ans[q.id], r.files.filter((f) => f.fieldId === q.id).length));
    }
  };
  sect('report', 'What was reported');
  sect('review', 'Manager’s review');
  if (r.outcome) { head('Outcome'); for (const l of wrap(r.outcome, 9.5, W)) { ensure(14); page.text(M, y, l, { size: 9.5 }); y += 13; } y += 4; kv('Closed by', `${r.closedBy || '–'}${r.closedAt ? ' · ' + fmtStamp(r.closedAt) : ''}`); }
  // History
  const word = (e) => e.kind === 'note' ? 'Note' : e.kind === 'to_reporter' ? 'Message to reporter' : e.kind === 'from_reporter' ? 'From the reporter'
    : e.kind === 'status' ? ({ in_progress: 'Started', closed: 'Closed', reopened: 'Opened again' }[e.detail?.to] || 'Status changed') : e.kind === 'assigned' ? `Assigned to ${e.detail?.name || 'nobody'}`
    : e.kind === 'priority' ? `Priority changed to ${({ low: 'Low', normal: 'Medium', high: 'High', urgent: 'Urgent' })[e.detail?.to] || ''}` : e.kind === 'review' ? 'Review updated' : e.kind;
  head('History');
  kv(fmtStamp(r.sentAt), 'Report sent');
  for (const e of r.events) kv(fmtStamp(e.at), `${word(e)}${e.by ? ' · ' + e.by : ''}${e.body ? ': ' + e.body : ''}`);
  // Photos, two to a row
  const ids = photos.map((ph) => doc.addJpeg(ph.bytes)).filter(Boolean);
  if (ids.length) {
    head('Photos');
    const pw = (W - 12) / 2, ph = 220;
    ids.forEach((id, i) => { if (i % 2 === 0) ensure(ph + 12); page.roundRect(M + (i % 2) * (pw + 12), y, pw, ph, 8, { fill: '#f2f6f0' }); page.image(id, M + (i % 2) * (pw + 12) + 6, y + 6, pw - 12, ph - 12); if (i % 2 === 1 || i === ids.length - 1) y += ph + 12; });
  }
  brandFooter(doc, `${confidential ? 'Confidential. ' : ''}Generated by SportsVIA for ${org.name} on ${stamp}.`);
  return doc.toBytes();
}
