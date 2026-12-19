// SportsVIA staff app – Cloudflare Worker entry point.
// Serves the API under /api, the sign-in link handler, the public ID
// verification page under /v/<code>, and the static app from /public.
import { json, error, HttpError, randomToken, newId, sha256, hmacHex, getCookie, cookie, isDate, todayBrisbane, escapeHtml, parseJSON } from './util.js';
import { all, first, run, audit, loadCatalogue, loadPositions, loadAppointments, loadRecords, loadLatestApprovals, evaluateForOrg, visibleQualTypes, personSummary, orgAccessibleRecords, brand, combineOverall, loadPeopleBulk, loadBlueCard, isBlueCard, ruleQualIds, ruleLabel, retained } from './data.js';
import { reportOptions, buildReport, buildComplianceReport, buildStructureChart, memberSpreadsheet, toCsv, downloadNote } from './report.js';
import { evaluatePerson } from './engine.js';
import { ROLE_TEMPLATES } from './templates.js';
import { runReminders, manualReminder, runStartReminders } from './reminders.js';
import { orgWwccApi, personExemptionApi, myExemptionRequests, wwccOverview, adminSaCertificatesApi } from './wwcc.js';
import { sendEmails, emailReady, invitationEmail, emailLayout } from './email.js';
import { readCertificate, flagsFor, compareWithEntered, READS_PER_DAY } from './reader.js';
import { loadUnits, subtree, unitPath, scopeFor, unitInScope, proposals, ALLOWED_PARENT, UNIT_KINDS, cleanAddress, addrOut, recomputeStates, STATES } from './structure.js';
import { ensureMigrated } from './migrate.js';
import { VERSION, APP_NAME, DATA_NOTICE_VERSION } from './version.js';
import { renderVerifyPage } from './verify-page.js';
import { notify, listNotifications, markRead, deleteNotifications } from './notify.js';
import { permsOf, permFor, grantOnSignIn, teamApi } from './team.js';
import { resetDemo, DEMO_ORG } from './demo.js';
import { zip } from './zip.js';
import { checksFor, personChecksApi, orgInspectionsApi, runInspectionJobs, runInspectionTimers } from './inspections.js';
import { documentsFor, personDocumentsApi, orgDocumentsApi, runDocumentReviews } from './library.js';
import { formsSummary, personFormsApi, publicFormsApi, orgFormsApi } from './forms.js';
import { cleanOrgDetails, detailsOut, detailLists } from './orgdetails.js';
import { FIELDS, MODES, defaultFields, effectiveFields, fieldsProblem, PAID_WWCC, wwccWords, nswClearanceFromNumber, actRegistrationOk, actRegWord, ntNoticeOk, saSrn, wwccStateOf, tasRegOk, vicCardOk } from '../public/qualfields.js';
import { publicContractorApi, orgContractorsApi, runContractorJobs } from './contractors.js';
import { startApi, runAccountJobs, plansInfo, trialHeadcount, billableMembers } from './accounts.js';
import { accountState, publicAccount, TRIAL_MEMBER_CAP, featuresOf, featurePlan, featureNeeds, FEATURES, planById } from './plans.js';
import { handleWebhook, runUsageJob } from './billing.js';
import { siteApi, adminEnquiries } from './site.js';
import { customerSupportApi, adminSupportApi } from './support.js';
import { adminLicenceApi, subscriptionInfo } from './licences.js';
import { businessApi } from './business.js';
import { tellOrgSomeoneLeft } from './leavers.js';
import { wrapDb, encField, encryptExisting, runBackup, runRetention } from './protect.js';
// The database as the app sees it: dates of birth and licence numbers decrypted (see protect.js)
const protectEnv = (env) => (env.DB?.__protected ? env : { ...env, DB: wrapDb(env.DB, env) });
import { base32, checkTotp, sealSecret, openSecret, newRecoveryCodes, recoveryHash, limit, clearOldRateEvents, secretReady } from './security.js';

const SESSION_COOKIE = 'sv_session';
const SESSION_DAYS = 30;
const LOGIN_TOKEN_MINUTES = 15;
const ID_WINDOW_MS = 60_000; // QR code changes every minute
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 3;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'application/pdf']);

export default {
  async fetch(request, env, ctx) {
    env = protectEnv(env);
    try {
      return await route(request, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return error(e.status, e.message, e.extra);
      console.error(e);
      return error(500, 'Something went wrong. Please try again.');
    }
  },
  // Daily at 7am Brisbane (see [triggers] in wrangler.toml): expiry reminders and organisation summaries
  async scheduled(event, env, ctx) {
    // The website's own copy (deployed with --var WORKER_ROLE:site) leaves the daily jobs to the app
    if (env.WORKER_ROLE === 'site') return;
    env = protectEnv(env);
    // Every 15 minutes: due-by times for equipment checks. Once a day (7am Brisbane): everything else.
    if (event.cron === '*/15 * * * *') { ctx.waitUntil((async () => { await ensureMigrated(env.DB); await runInspectionTimers(env); })()); return; }
    ctx.waitUntil((async () => { await ensureMigrated(env.DB); await runReminders(env); await runAccountJobs(env); await runContractorJobs(env); await runStaffSummary(env); await runUsageJob(env); await encryptExisting(env); await runRetention(env); await runBackup(env); await runInspectionJobs(env); await runDocumentReviews(env); await clearOldRateEvents(env.DB); })());
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (pathname.startsWith('/api/') || pathname.startsWith('/auth/') || pathname.startsWith('/v/')) await ensureMigrated(env.DB);

  if (pathname.startsWith('/api/')) {
    // Block cross-site form posts: state-changing calls must come from our own pages
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) throw new HttpError(403, 'Bad origin');
    }
    // Every API answer says which version is live, so open apps can reload after an update
    const res = await api(request, env, url);
    try { res.headers.set('x-sv-version', VERSION); } catch {}
    return res;
  }
  if (pathname === '/auth/verify') return verifyLogin(request, env, url);
  if (pathname.startsWith('/v/')) return verifyIdPage(request, env, url, decodeURIComponent(pathname.slice(3)));
  // Website and apps on separate addresses (SITE_HOSTS). The website address shows the website and the
  // public report pages; anything for the apps is sent to the app address (APP_URL), and the other way round.
  // Separate addresses stop the installed passport from opening the website inside the app.
  const sep = addresses(env, url);
  if (sep) {
    const to = (origin, path) => Response.redirect(origin + path + url.search, 302);
    if (sep.onSite) {
      if (pathname === '/') return env.ASSETS.fetch(new Request(new URL('/site/', url), request));
      if (pathname === '/site/' || pathname === '/site/index.html') return to(sep.site, '/');
      if (/^\/(org|admin|start|contractor)(\/|$)/.test(pathname) || pathname.startsWith('/auth/') || pathname.startsWith('/v/')) return to(sep.app, pathname);
    } else {
      if (pathname === '/site/' || pathname === '/site/index.html') return to(sep.site, '/');
      if (/^\/site\/[^/]+\.html$/.test(pathname) || /^\/report(\/|$)/.test(pathname)) return to(sep.site, pathname);
    }
  }
  return env.ASSETS.fetch(request);
}

// The website's and the apps' addresses, when they're separate (SITE_HOSTS set). Not on a local test server.
function addresses(env, url) {
  const hosts = (env.SITE_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!hosts.length || !env.APP_URL || ['localhost', '127.0.0.1'].includes(url.hostname)) return null;
  const app = new URL(env.APP_URL).origin;
  if (hosts.includes(new URL(app).hostname)) return null;
  return { onSite: hosts.includes(url.hostname), site: `https://${hosts[0]}`, app };
}
export const siteOrigin = (env) => { const h = (env.SITE_HOSTS || '').split(',').map((x) => x.trim()).filter(Boolean)[0]; return h ? `https://${h}` : ''; };

// ------------------------------------------------------------------ API
async function api(request, env, url) {
  const p = url.pathname.replace(/^\/api/, '');
  const m = request.method;
  const db = env.DB;

  // Public endpoints
  if (p === '/auth/request' && m === 'POST') return requestLogin(request, env, url);
  // An invite link: who's inviting, for which roles (no sign-in needed; the token is the secret)
  const inviteMatch = p.match(/^\/invite\/([A-Za-z0-9_-]{20,})$/);
  if (inviteMatch && m === 'GET') {
    const mem = await first(db, `SELECT ms.*, o.name AS org_name, o.id AS oid, o.accent_color, o.logo_key, o.logo_version FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ms.invite_token = ?`, inviteMatch[1]);
    if (!mem) throw new HttpError(404, 'This invite link isn’t valid. Ask the organisation to send it again.');
    if (mem.status !== 'invited') return json({ status: 'used', orgName: mem.org_name });
    const positions = await loadPositions(db, parseJSON(mem.proposed_positions, []).map((x) => x.positionId));
    return json({ status: 'invited', orgName: mem.org_name, email: mem.email, name: mem.invited_name || null, roles: Object.values(positions).map((x) => x.name), ...brand({ ...mem, id: mem.oid }) });
  }
  // Self-serve sign-up: plans and prices (public, for the /start/ pages and later the website)
  if (p === '/start/plans' && m === 'GET') return json(plansInfo());
  // Stripe tells us about payments here (signed; does nothing unless billing is set up)
  if (p === '/billing/webhook' && m === 'POST') return handleWebhook(request, env);
  // The public website: contact form
  if (p.startsWith('/site/')) { const r = await siteApi(request, env, p); if (r) return r; }
  // Forms: the public report link (no sign-in) and following up with a code
  if (p.startsWith('/public/contractor/')) { const r = await publicContractorApi(request, env, p); if (r) return r; }
  if (p.startsWith('/public/')) { const r = await publicFormsApi(request, env, p); if (r) return r; }
  if (p === '/config' && m === 'GET') return json({ devAuth: env.AUTH_MODE === 'dev' || env.AUTH_MODE === 'pilot', pilot: env.AUTH_MODE === 'pilot', version: VERSION, appName: APP_NAME, siteUrl: siteOrigin(env) || null });

  // Organisation logos are public (they appear on Digital ID pages)
  let lm;
  if ((lm = p.match(/^\/orgs\/([^/]+)\/logo$/)) && m === 'GET') {
    const org = await first(db, 'SELECT logo_key, logo_type FROM organisations WHERE id = ?', lm[1]);
    const obj = org?.logo_key && await env.DOCS.get(org.logo_key);
    if (!obj) throw new HttpError(404, 'No logo');
    return new Response(obj.body, { headers: { 'content-type': org.logo_type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } });
  }

  // Everything below needs a signed-in person
  const person = await currentPerson(request, env);
  if (!person) throw new HttpError(401, 'Please sign in');

  if (p === '/auth/logout' && m === 'POST') {
    const token = getCookie(request, SESSION_COOKIE);
    if (token) await run(db, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
    return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, secure: isSecure(url) }) });
  }

  if (p === '/me' && m === 'GET') {
    const unread = await first(db, "SELECT count(*) AS n FROM notifications WHERE person_id = ? AND read_at IS NULL AND audience IN ('staff','sportsvia')", person.id);
    const sum = await personSummary(db, person);
    if (person.is_platform_admin) { sum.person.adminPerms = await permsOf(db, person); sum.person.adminRole = person.platform_role || 'owner'; }
    return json({ ...sum, unread: unread.n, checks: await checksFor(db, person.id), documents: await documentsFor(db, person.id), forms: await formsSummary(db, person.id), exemptionRequests: await myExemptionRequests(db, person.id) });
  }
  // Equipment checks this person is responsible for (site inspections)
  if (p.startsWith('/me/checks')) { const r = await personChecksApi(request, env, person, p); if (r) return r; }
  // Policies and documents shared by their organisations
  // Help and support: your own requests
  if (p === '/support' || p.startsWith('/support/')) { const r = await customerSupportApi(request, env, person, p.slice(8)); if (r) return r; }
  // Forms: reporting, and their own reports
  if (p.startsWith('/me/forms') || p.startsWith('/me/reports')) { const r = await personFormsApi(request, env, person, p); if (r) return r; }
  if (p.startsWith('/me/exemptions')) { const r = await personExemptionApi(request, env, person, p); if (r) return r; }
  if (p.startsWith('/me/documents')) { const r = await personDocumentsApi(request, env, person, p); if (r) return r; }
  // ---- your data: download everything, or close your account ----
  if (p === '/me/export' && m === 'GET') {
    await limit(db, `export:${person.id}`, 5, 60, 'You’ve downloaded your data a few times in the last hour. Please try again later.');
    const [records, docs, memberships, appointments, approvals, notes, activity] = await Promise.all([
      all(db, `SELECT r.id, t.name AS qualification, r.licence_number, r.provider, r.issue_date, r.expiry_date, r.last_update_date, r.membership_expiry, r.status, r.review_note, r.source, r.created_at
        FROM qualification_records r JOIN qualification_types t ON t.id = r.qual_type_id WHERE r.person_id = ? ORDER BY r.created_at`, person.id),
      all(db, 'SELECT d.id, d.record_id, d.filename, d.content_type, d.storage_key FROM documents d JOIN qualification_records r ON r.id = d.record_id WHERE r.person_id = ?', person.id),
      all(db, 'SELECT o.name AS organisation, m.status, m.invited_at, m.responded_at, m.ended_at FROM memberships m JOIN organisations o ON o.id = m.org_id WHERE m.person_id = ?', person.id),
      all(db, 'SELECT o.name AS organisation, p.name AS role, a.start_date, a.end_date FROM appointments a JOIN positions p ON p.id = a.position_id JOIN organisations o ON o.id = a.org_id WHERE a.person_id = ?', person.id),
      all(db, 'SELECT a.record_id, o.name AS organisation, a.decision, a.note, a.decided_at FROM record_approvals a JOIN organisations o ON o.id = a.org_id JOIN qualification_records r ON r.id = a.record_id WHERE r.person_id = ?', person.id),
      all(db, 'SELECT title, body, created_at FROM notifications WHERE person_id = ? ORDER BY created_at', person.id),
      all(db, "SELECT action, entity, at FROM audit_log WHERE actor_id = ? OR (entity = 'person' AND entity_id = ?) ORDER BY id DESC LIMIT 1000", person.id, person.id),
    ]);
    const files = [];
    const used = new Set();
    for (const d of docs) {
      const obj = await env.DOCS.get(d.storage_key);
      if (!obj) continue;
      let name = `documents/${d.record_id.slice(0, 8)}-${d.filename.replace(/[^\w.-]+/g, '_')}`;
      while (used.has(name)) name = name.replace(/(\.[^.]+)?$/, '_2$1');
      used.add(name);
      files.push({ name, data: new Uint8Array(await obj.arrayBuffer()) });
    }
    const data = {
      exported_at: new Date().toISOString(), note: 'Everything SportsVIA holds about you, as at this time. Documents are in the documents folder.',
      you: { name: `${person.given_name} ${person.family_name}`.trim(), email: person.email, phone: person.phone || null, date_of_birth: person.date_of_birth || null, sportsvia_id: person.public_id, created_at: person.created_at, data_notice_agreed: person.data_notice_at },
      qualifications: records.map((r) => ({ ...r, decisions_by_organisations: approvals.filter((a) => a.record_id === r.id).map(({ record_id, ...x }) => x) })),
      organisations: memberships, roles: appointments, notifications: notes, activity,
    };
    files.unshift({ name: 'my-sportsvia-data.json', data: JSON.stringify(data, null, 2) }, { name: 'README.txt', data: 'Your SportsVIA Passport data.\n\nmy-sportsvia-data.json has your details, qualifications, organisations, roles and activity.\nThe documents folder has the files you uploaded.\n' });
    await audit(db, person.id, 'data_exported', 'person', person.id, { documents: files.length - 2 });
    return new Response(zip(files), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="SportsVIA data ${person.public_id}.zip"`, 'cache-control': 'no-store' } });
  }
  if (p === '/me/close' && m === 'POST') {
    const body = await request.json().catch(() => ({}));
    if (String(body.confirm || '').trim().toLowerCase() !== person.email.toLowerCase()) throw new HttpError(400, 'Type your email address to confirm');
    const soleOwner = await first(db, `SELECT o.name FROM org_users u JOIN organisations o ON o.id = u.org_id WHERE u.person_id = ? AND u.role = 'owner'
      AND NOT EXISTS (SELECT 1 FROM org_users x WHERE x.org_id = u.org_id AND x.role = 'owner' AND x.person_id != u.person_id)`, person.id);
    if (soleOwner) throw new HttpError(409, `You’re the only owner of ${soleOwner.name}. Make someone else an owner first, or contact SportsVIA.`);
    // Organisations keep what they reviewed (see the Privacy Policy). Everything else of yours is deleted.
    const mems = await all(db, "SELECT * FROM memberships WHERE person_id = ? AND status IN ('active','invited')", person.id);
    for (const mem of mems) {
      if (mem.status === 'active') {
        await endMembership(db, mem, person.id);
        try { await tellOrgSomeoneLeft(env, { ...mem, ended_on: todayBrisbane() }, person); } catch (e) { console.error('leaver alert failed', e); }
      }
      else await run(db, "UPDATE memberships SET status = 'declined', responded_at = datetime('now') WHERE id = ?", mem.id);
    }
    const mine = await all(db, `SELECT r.id, (SELECT count(*) FROM record_approvals a WHERE a.record_id = r.id) AS reviewed FROM qualification_records r WHERE r.person_id = ?`, person.id);
    const drop = mine.filter((r) => !r.reviewed).map((r) => r.id);
    let removedFiles = 0;
    for (let i = 0; i < drop.length; i += 90) {
      const c = drop.slice(i, i + 90), ph = c.map(() => '?').join(',');
      const docs = await all(db, `SELECT storage_key, original_key FROM documents WHERE record_id IN (${ph})`, ...c);
      for (const d of docs) { await env.DOCS.delete(d.storage_key); if (d.original_key) await env.DOCS.delete(d.original_key); removedFiles++; }
      await db.batch([`DELETE FROM documents WHERE record_id IN (${ph})`, `DELETE FROM reminder_marks WHERE record_id IN (${ph})`, `DELETE FROM qualification_records WHERE id IN (${ph})`].map((sql) => db.prepare(sql).bind(...c)));
    }
    const closedEmail = `closed-${person.id}@closed.sportsvia.invalid`;
    if (person.photo_key) await env.DOCS.delete(person.photo_key).catch(() => {});
    await db.batch([
      db.prepare(`UPDATE people SET email = ?, phone = NULL, totp_secret = NULL, totp_enabled_at = NULL, recovery_codes = NULL, email_reminders = 0, is_platform_admin = 0, photo_key = NULL, date_of_birth = NULL, closed_at = datetime('now') WHERE id = ?`).bind(closedEmail, person.id),
      db.prepare('DELETE FROM notifications WHERE person_id = ?').bind(person.id),
      db.prepare('DELETE FROM ai_reads WHERE person_id = ?').bind(person.id),
      db.prepare('DELETE FROM org_users WHERE person_id = ?').bind(person.id),
      db.prepare('DELETE FROM login_tokens WHERE email = ?').bind(person.email),
      db.prepare('DELETE FROM sessions WHERE person_id = ?').bind(person.id),
    ]);
    await audit(db, person.id, 'account_closed', 'person', person.id, { recordsDeleted: drop.length, recordsKeptForOrganisations: mine.length - drop.length, files: removedFiles });
    return json({ ok: true, deleted: drop.length, keptForOrganisations: mine.length - drop.length }, 200, { 'set-cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, secure: isSecure(url) }) });
  }

  // The bell (passport side). Organisation-portal notifications are under /org/:id/inbox
  if (p === '/notifications' && m === 'GET') return json(await listNotifications(db, person.id));
  if (p === '/notifications/read' && m === 'POST') { await markRead(db, person.id); return json({ ok: true }); }
  if (p === '/notifications' && m === 'DELETE') { await deleteNotifications(db, person.id); return json({ ok: true }); }
  if (p.startsWith('/notifications/') && m === 'DELETE') { await deleteNotifications(db, person.id, decodeURIComponent(p.slice(15))); return json({ ok: true }); }

  // ---- two-step sign-in (SportsVIA admins) ----
  if (p.startsWith('/two-step/') && m === 'POST') {
    // SportsVIA staff, and anyone who uses an organisation portal (some organisations require it)
    if (!person.admin_step && (await first(db, 'SELECT 1 AS x FROM org_users WHERE person_id = ? LIMIT 1', person.id))) person.admin_step = person.totp_enabled_at ? 'verify' : 'setup';
    if (!person.admin_step) throw new HttpError(400, 'Two-step sign-in isn’t needed for this account right now');
    const body = await request.json().catch(() => ({}));
    if (p === '/two-step/setup') {
      if (person.admin_step !== 'setup') throw new HttpError(409, 'Two-step sign-in is already set up');
      const secret = crypto.getRandomValues(new Uint8Array(20));
      await run(db, 'UPDATE people SET totp_secret = ? WHERE id = ?', await sealSecret(env, secret), person.id);
      const key = base32(secret);
      return json({ secret: key.replace(/(.{4})/g, '$1 ').trim(), uri: `otpauth://totp/SportsVIA:${encodeURIComponent(person.email)}?secret=${key}&issuer=SportsVIA&digits=6&period=30` });
    }
    await limit(db, `two-step:${person.id}`, 6, 15, 'Too many tries. Please wait 15 minutes and try again.');
    if (p === '/two-step/enable') {
      if (person.admin_step !== 'setup' || !person.totp_secret) throw new HttpError(409, 'Start the setup again');
      if (!(await checkTotp(await openSecret(env, person.totp_secret), body.code))) throw new HttpError(400, 'That code didn’t work. Check the time on your phone is set automatically, and try the newest code.');
      const codes = newRecoveryCodes();
      await run(db, "UPDATE people SET totp_enabled_at = datetime('now'), recovery_codes = ? WHERE id = ?", JSON.stringify(await Promise.all(codes.map(recoveryHash))), person.id);
      await run(db, "UPDATE sessions SET mfa_at = datetime('now') WHERE token_hash = ?", person.session_hash);
      await audit(db, person.id, 'two_step_enabled', 'person', person.id);
      return json({ ok: true, recoveryCodes: codes });
    }
    if (p === '/two-step/verify') {
      if (person.admin_step !== 'verify') throw new HttpError(409, 'Set up two-step sign-in first');
      let how = null;
      if (await checkTotp(await openSecret(env, person.totp_secret), body.code)) how = 'app';
      else {
        const hashes = parseJSON(person.recovery_codes, []);
        const h = await recoveryHash(body.code || '');
        if (String(body.code || '').replace(/[^A-Za-z0-9]/g, '').length === 8 && hashes.includes(h)) {
          await run(db, 'UPDATE people SET recovery_codes = ? WHERE id = ?', JSON.stringify(hashes.filter((x) => x !== h)), person.id);
          how = 'recovery';
        }
      }
      if (!how) { await audit(db, person.id, 'two_step_failed', 'person', person.id); throw new HttpError(400, 'That code didn’t work. Try the newest code in your authenticator app.'); }
      await run(db, "UPDATE sessions SET mfa_at = datetime('now') WHERE token_hash = ?", person.session_hash);
      await audit(db, person.id, 'two_step_passed', 'person', person.id, { how });
      const left = how === 'recovery' ? parseJSON(person.recovery_codes, []).length - 1 : null;
      return json({ ok: true, recoveryCodesLeft: left });
    }
    throw new HttpError(404, 'Not found');
  }

  if (p === '/profile' && m === 'POST') {
    const body = await request.json();
    // Just the email reminders switch
    if (body.emailReminders !== undefined && body.givenName === undefined) {
      await run(db, 'UPDATE people SET email_reminders = ? WHERE id = ?', body.emailReminders ? 1 : 0, person.id);
      return json({ ok: true });
    }
    const given = String(body.givenName || '').trim().slice(0, 60);
    const family = String(body.familyName || '').trim().slice(0, 60);
    if (!given || !family) throw new HttpError(400, 'Please enter your first and last name');
    let phone = person.phone ?? null;
    if (body.phone !== undefined) {
      phone = normalisePhone(body.phone);
      if (phone === false) throw new HttpError(400, 'Please check your phone number, e.g. 0412 345 678');
    }
    // Date of birth: required (Blue Cards and other Working with Children Checks are checked against it)
    let dob = person.date_of_birth ?? null;
    if (body.dateOfBirth !== undefined) dob = checkDob(body.dateOfBirth);
    if (!dob) throw new HttpError(400, 'Please enter your date of birth');
    await run(db, 'UPDATE people SET given_name = ?, family_name = ?, phone = ?, date_of_birth = ? WHERE id = ?', given, family, phone, await encField(env, dob), person.id);
    if (dob !== person.date_of_birth) await audit(db, person.id, 'date_of_birth_changed', 'person', person.id, null);
    return json({ ok: true });
  }

  if (p === '/data-notice' && m === 'POST') {
    await run(db, "UPDATE people SET data_notice_version = ?, data_notice_at = datetime('now') WHERE id = ?", DATA_NOTICE_VERSION, person.id);
    await audit(db, person.id, 'data_notice_agreed', 'person', person.id, { version: DATA_NOTICE_VERSION });
    return json({ ok: true });
  }

  let match;
  // ---- organisation invitations and memberships (staff side) ----
  if ((match = p.match(/^\/memberships\/([^/]+)\/(accept|decline|leave)$/)) && m === 'POST') {
    return respondToMembership(env, person, match[1], match[2]);
  }

  // ---- self-serve sign-up: start a trial, choose a plan, leave ----
  if ((match = p.match(/^\/start(\/.*)$/))) return startApi(request, env, person, match[1], { uniqueId: (name) => newOrgId(db, name) });

  // ---- organisation side (used by the organisation app) ----
  if ((match = p.match(/^\/org\/([^/]+)(\/.*)$/))) return orgApi(request, env, person, match[1], match[2]);

  if (p === '/my-organisations' && m === 'GET') {
    const rows = (await all(db, `SELECT o.*, u.role, u.unit_id, un.kind AS unit_kind
      FROM org_users u JOIN organisations o ON o.id = u.org_id LEFT JOIN org_units un ON un.id = u.unit_id WHERE u.person_id = ? ORDER BY o.name`, person.id))
      .filter((o) => accountState(o).kind !== 'closed'); // closed self-serve organisations drop off
    const out = [];
    for (const o of rows) {
      const scopeName = o.unit_id ? unitPath(await loadUnits(db, o.id), o.unit_id) : null;
      out.push({ id: o.id, name: o.name, role: o.role, unitId: o.unit_id || null, unitKind: o.unit_kind || null, scopeName, ...brand(o), account: publicAccount(o), setupDone: !!o.setup_done_at, features: featuresOf(o), featurePlan: featurePlan(o), featureNeeds: featureNeeds(), requireTwoStep: !!o.require_two_step });
    }
    return json(out);
  }

  if (p === '/qualification-types' && m === 'GET') {
    const cat = await loadCatalogue(db);
    const orgs = (await all(db, "SELECT DISTINCT org_id FROM memberships WHERE person_id = ? AND status = 'active'", person.id)).map((r) => r.org_id);
    // Staff training is recorded by the organisation, so it isn't offered for upload
    const visible = Object.values(cat).filter((t) => t.kind !== 'training' && (!t.org_id || orgs.includes(t.org_id)));
    return json(visible.map((t) => ({
      id: t.id, name: t.name, category: t.category, unitCode: t.unit_code, evidence: t.evidence,
      evidenceDocuments: t.evidence_documents, approvedProviders: t.approved_providers,
      needsMembership: t.needs_membership, allowsProvisional: !!t.allows_provisional, note: t.note,
      expiryType: t.expiry_rule.type, expiryYears: t.expiry_rule.years || null, parentName: t.expiry_rule.parent ? cat[t.expiry_rule.parent]?.name || null : null,
      fields: t.fields,
      wwccState: t.wwcc_state || null,
    })).sort((a, b) => a.name.localeCompare(b.name)));
  }

  if (p === '/records' && m === 'POST') return createRecord(request, env, person);
  // Read a certificate photo and suggest the details (the person checks them before submitting)
  if (p === '/records/read' && m === 'POST') {
    if (person.data_notice_version !== DATA_NOTICE_VERSION) throw new HttpError(409, 'Please read and agree to the data notice first');
    if (!env.AI) return json({ available: false });
    const used = await first(db, "SELECT count(*) AS n FROM ai_reads WHERE person_id = ? AND created_at >= datetime('now', '-1 day')", person.id);
    if (used.n >= READS_PER_DAY) return json({ available: false, reason: 'limit' });
    const form = await request.formData();
    const f = form.get('file');
    const qualTypeId = String(form.get('qualTypeId') || '').slice(0, 60) || null;
    const isPdf = f && typeof f !== 'string' && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''));
    if (!f || typeof f === 'string' || !(isPdf || /^image\/(jpeg|png|webp)$/.test(f.type))) throw new HttpError(400, 'Choose a photo or PDF to read');
    if (f.size > (isPdf ? 8 : 3) * 1024 * 1024) throw new HttpError(400, 'That file is too large to read');
    let got;
    try { got = await readCertificate(env, new Uint8Array(await f.arrayBuffer()), isPdf ? 'application/pdf' : f.type); }
    catch (e) {
      console.error('reader', e);
      // Kept so SportsVIA can see why reading failed (Control Centre › System)
      await run(db, 'INSERT INTO ai_reads (id, person_id, qual_type_id, result) VALUES (?, ?, ?, ?)', newId(), person.id, qualTypeId, JSON.stringify({ error: String(e.message || e).slice(0, 600) }));
      return json({ available: true, fields: null, reason: 'error', flags: [] });
    }
    if (!got) return json({ available: false });
    const fields = got.fields;
    if (!fields) {
      await run(db, 'INSERT INTO ai_reads (id, person_id, qual_type_id, result) VALUES (?, ?, ?, ?)', newId(), person.id, qualTypeId, JSON.stringify({ fields: null, model: got.model }));
      return json({ available: true, fields: null, flags: [{ code: 'unreadable', text: 'We couldn’t read this file' }] });
    }
    const flags = flagsFor(fields, { person, today: todayBrisbane() });
    if (/_nsw$/.test(qualTypeId) && !fields.cardType) fields.cardType = nswClearanceFromNumber(fields.number);
    if (PAID_WWCC.includes(qualTypeId) && fields.cardType === 'volunteer') flags.push({ code: 'card_type', text: wwccWords(wwccStateOf(qualTypeId)).readFlag });
    const id = newId();
    await run(db, 'INSERT INTO ai_reads (id, person_id, qual_type_id, result) VALUES (?, ?, ?, ?)', id, person.id, qualTypeId, JSON.stringify({ fields, flags, model: got.model }));
    return json({ available: true, readId: id, fields, flags });
  }

  if ((match = p.match(/^\/records\/([^/]+)$/))) {
    const rec = await first(db, 'SELECT * FROM qualification_records WHERE id = ?', match[1]);
    if (!rec || !(await canViewRecord(db, person, rec))) throw new HttpError(404, 'Not found');
    if (m === 'GET') {
      const docs = await all(db, 'SELECT id, filename, content_type, size_bytes, uploaded_at FROM documents WHERE record_id = ?', rec.id);
      const trail = await all(db, `SELECT action, at, detail FROM audit_log WHERE entity = 'record' AND entity_id = ? ORDER BY id`, rec.id);
      const orgNames = Object.fromEntries((await all(db, 'SELECT id, name FROM organisations')).map((o) => [o.id, o.name]));
      return json({ documents: docs, trail: trail.map((t) => { const d = parseJSON(t.detail); return { action: t.action, at: t.at, orgName: d?.orgId ? orgNames[d.orgId] : null, detail: d }; }) });
    }
    if (m === 'DELETE') {
      if (rec.person_id !== person.id) throw new HttpError(404, 'Not found');
      if (rec.status !== 'submitted') throw new HttpError(400, 'Only submissions still awaiting verification can be withdrawn');
      await run(db, "UPDATE qualification_records SET status = 'withdrawn', updated_at = datetime('now') WHERE id = ?", rec.id);
      await audit(db, person.id, 'withdrawn', 'record', rec.id);
      return json({ ok: true });
    }
  }

  if ((match = p.match(/^\/documents\/([^/]+)$/)) && m === 'GET') {
    const doc = await first(db, `SELECT d.*, r.person_id, r.qual_type_id FROM documents d JOIN qualification_records r ON r.id = d.record_id WHERE d.id = ?`, match[1]);
    const via = doc && await canViewRecord(db, person, { id: doc.record_id, person_id: doc.person_id, qual_type_id: doc.qual_type_id });
    if (!via) throw new HttpError(404, 'Not found');
    // Anyone other than the owner opening a document is recorded, and the owner can see it
    // in the qualification's history. One entry per person per record every 30 minutes.
    if (doc.person_id !== person.id) {
      const recent = await first(db, `SELECT 1 AS x FROM audit_log WHERE entity = 'record' AND entity_id = ? AND action = 'document_viewed' AND actor_id = ? AND at > datetime('now', '-30 minutes')`, doc.record_id, person.id);
      if (!recent) await audit(db, person.id, 'document_viewed', 'record', doc.record_id, via === 'sportsvia' ? { by: 'sportsvia', documentId: doc.id } : { orgId: via, documentId: doc.id });
    }
    const obj = await env.DOCS.get(doc.storage_key);
    if (!obj) throw new HttpError(404, 'File missing');
    return new Response(obj.body, { headers: {
      'content-type': doc.content_type, 'cache-control': 'private, no-store',
      'content-disposition': `inline; filename="${doc.filename.replace(/"/g, '')}"`, 'x-content-type-options': 'nosniff',
    } });
  }

  // ---- profile photo (the person's own; square JPEG made in the app)
  if (p === '/me/photo' && m === 'GET') {
    const obj = person.photo_key && await env.DOCS.get(person.photo_key);
    if (!obj) throw new HttpError(404, 'No photo');
    return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
  }
  if (p === '/me/photo' && m === 'POST') {
    const f = (await request.formData()).get('file');
    if (!f || typeof f === 'string' || f.type !== 'image/jpeg') throw new HttpError(400, 'Please choose a photo');
    if (f.size > 1024 * 1024) throw new HttpError(400, 'That photo is too large');
    const key = `photos/${person.id}/${Date.now()}.jpg`;
    await env.DOCS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
    await run(db, 'UPDATE people SET photo_key = ?, photo_version = photo_version + 1 WHERE id = ?', key, person.id);
    if (person.photo_key) await env.DOCS.delete(person.photo_key).catch(() => {});
    await audit(db, person.id, 'profile_photo_set', 'person', person.id, {});
    return json({ ok: true, photoUrl: `/api/me/photo?v=${(person.photo_version || 0) + 1}` });
  }
  if (p === '/me/photo' && m === 'DELETE') {
    if (person.photo_key) await env.DOCS.delete(person.photo_key).catch(() => {});
    await run(db, 'UPDATE people SET photo_key = NULL, photo_version = photo_version + 1 WHERE id = ?', person.id);
    await audit(db, person.id, 'profile_photo_removed', 'person', person.id, {});
    return json({ ok: true });
  }

  // Replace an evidence photo with a cropped / rotated version. The person can do this
  // while it's waiting to be checked; SportsVIA reviewers can do it any time.
  if ((match = p.match(/^\/documents\/([^/]+)\/crop$/)) && m === 'POST') {
    const doc = await first(db, `SELECT d.*, r.person_id, r.status FROM documents d JOIN qualification_records r ON r.id = d.record_id WHERE d.id = ?`, match[1]);
    if (!doc) throw new HttpError(404, 'Not found');
    const own = doc.person_id === person.id;
    if (!person.is_platform_admin && !own) throw new HttpError(404, 'Not found');
    if (!person.is_platform_admin && doc.status !== 'submitted') throw new HttpError(409, 'This has already been checked, so it can’t be changed');
    if (!doc.content_type.startsWith('image/')) throw new HttpError(400, 'Only photos can be cropped');
    const form = await request.formData();
    const f = form.get('file');
    if (!f || typeof f === 'string' || f.type !== 'image/jpeg') throw new HttpError(400, 'Expected a JPEG');
    if (f.size > 5 * 1024 * 1024) throw new HttpError(400, 'Cropped photo is too large');
    const key = `${doc.storage_key.replace(/(\.crop\d+)?(\.[a-z0-9]+)?$/i, '')}.crop${Date.now()}.jpg`;
    await env.DOCS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
    const filename = doc.filename.replace(/\.[a-z0-9]+$/i, '') + '.jpg';
    await run(db, `UPDATE documents SET storage_key = ?, content_type = 'image/jpeg', size_bytes = ?, filename = ?, original_key = coalesce(original_key, ?), cropped_by = ?, cropped_at = datetime('now') WHERE id = ?`,
      key, f.size, filename, doc.storage_key, person.id, doc.id);
    // Drop an earlier crop (the original upload is always kept)
    if (doc.original_key) await env.DOCS.delete(doc.storage_key).catch(() => {});
    await audit(db, person.id, 'document_cropped', 'document', doc.id, { recordId: doc.record_id, before: doc.size_bytes, after: f.size });
    return json({ ok: true, size: f.size, filename });
  }

  if (p === '/id/code' && m === 'GET') {
    const now = Date.now();
    const window = Math.floor(now / ID_WINDOW_MS);
    const code = await idCode(env, person.public_id, window);
    return json({ code, url: `${url.origin}/v/${code}`, pin: await idPin(env, person.public_id, window), expiresInMs: (window + 1) * ID_WINDOW_MS - now });
  }

  // ---- SportsVIA verifier (platform admin) ----
  if (p.startsWith('/admin/')) {
    if (!person.is_platform_admin) throw new HttpError(403, 'Not allowed');
    // Each SportsVIA staff member's role decides which parts of the Control Centre they can use
    const need = permFor(p, m);
    if (need && !(await permsOf(db, person)).includes(need)) throw new HttpError(403, 'Your SportsVIA role doesn’t include this. Ask an owner to change your role.');
    if (p.startsWith('/admin/team')) { const r = await teamApi(request, env, person, p); if (r) return r; }
    // Demo organisation: wipe and rebuild (you become its owner)
    // Data protection: is encryption on, recent backups, make a backup now
    if (p === '/admin/protection' && m === 'GET') {
      const list = typeof env.DOCS?.list === 'function' ? ((await env.DOCS.list({ prefix: 'backups/' })).objects || []) : [];
      const plain = await first(db, "SELECT (SELECT count(*) FROM people WHERE date_of_birth IS NOT NULL AND date_of_birth NOT LIKE 'enc:%') + (SELECT count(*) FROM qualification_records WHERE licence_number IS NOT NULL AND licence_number != '' AND licence_number NOT LIKE 'enc:%') AS n");
      return json({ encryption: !!(env.DATA_KEY && env.DATA_KEY.length >= 20), notYetEncrypted: plain.n, backupKey: !!(env.BACKUP_KEY || env.DATA_KEY),
        backups: list.map((o) => ({ name: o.key.replace('backups/', ''), size: o.size, at: o.uploaded })).sort((x, y) => (x.name < y.name ? 1 : -1)) });
    }
    if (p === '/admin/protection/backup' && m === 'POST') {
      const r = await runBackup(env, { force: true });
      await audit(db, person.id, 'backup_made', 'system', null, r);
      if (r.skipped) throw new HttpError(409, 'Backups need the DATA_KEY or BACKUP_KEY secret to be set first');
      return json(r);
    }
    if (p === '/admin/protection/encrypt' && m === 'POST') return json(await encryptExisting(env, 1000));
    // Automatic reading: is it working? (last 7 days, and the latest problems)
    if (p === '/admin/reader' && m === 'GET') {
      const rows = await all(db, "SELECT result, created_at FROM ai_reads WHERE created_at >= datetime('now', '-7 days') ORDER BY created_at DESC LIMIT 500");
      const parsed = rows.map((r) => ({ at: r.created_at, ...(parseJSON(r.result, {}) || {}) }));
      return json({ connected: !!env.AI, total: parsed.length, read: parsed.filter((x) => x.fields).length, unreadable: parsed.filter((x) => !x.fields && !x.error).length,
        failed: parsed.filter((x) => x.error).length, models: [...new Set(parsed.map((x) => x.model).filter(Boolean))], problems: parsed.filter((x) => x.error).slice(0, 5).map((x) => ({ at: x.at, error: x.error })) });
    }
    if (p === '/admin/demo/reset' && m === 'POST') {
      const r = await resetDemo(db, { ownerId: person.id, today: todayBrisbane(), docs: env.DOCS });
      await audit(db, person.id, 'demo_reset', 'organisation', DEMO_ORG, { people: r.people });
      return json(r);
    }
    if (p === '/admin/organisations' && m === 'GET') {
      return json(await all(db, `SELECT o.id, o.name, o.created_at AS createdAt, o.is_demo AS isDemo, o.account_status AS accountStatus, o.plan, o.plan_ends_at AS planEndsAt, o.suspended_at AS suspendedAt,
          (SELECT count(*) FROM memberships ms WHERE ms.org_id = o.id AND ms.status = 'active') AS members,
          (SELECT count(*) FROM positions ps WHERE ps.org_id = o.id AND ps.active = 1) AS roles,
          (SELECT group_concat(pe.email, ', ') FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = o.id AND u.role = 'owner') AS owners
        FROM organisations o ORDER BY o.name`));
    }
    // ---- Today: what needs SportsVIA now, and how quickly checks are going
    if (/^\/admin\/(business|customers|search|activity|tasks|notes|referrals|settings|invoices|announcements)(\/|$|\.)/.test(p) || /^\/admin\/organisations\/[^/]+\/notes$/.test(p) || /^\/admin\/enquiries\/[\w-]+\/stage$/.test(p)) { const r = await businessApi(request, env, person, p); if (r) return r; }
    if (p.startsWith('/admin/licences') || /^\/admin\/organisations\/[^/]+\/(subscription|deactivate|reactivate)$/.test(p)) { const r = await adminLicenceApi(request, env, person, p); if (r) return r; }
    if (p.startsWith('/admin/support')) { const r = await adminSupportApi(request, env, person, p); if (r) return r; }
    if (p.startsWith('/admin/enquiries')) { const r = await adminEnquiries(request, env, person, p); if (r) return r; }
    if (p === '/admin/today' && m === 'GET') {
      const day = (n) => `datetime('now', '-${n} days')`;
      const [queue, reviewed, counts, activity] = await db.batch([
        db.prepare("SELECT count(*) AS n, min(created_at) AS oldest FROM qualification_records WHERE status = 'submitted'"),
        db.prepare(`SELECT status, created_at, reviewed_at FROM qualification_records WHERE reviewed_by IS NOT NULL AND reviewed_at >= ${day(14)}`),
        db.prepare(`SELECT
            (SELECT count(*) FROM bluecard_notices WHERE cleared_at IS NULL) AS notices,
            (SELECT count(*) FROM qualification_requests WHERE status = 'open') AS requests,
            (SELECT count(*) FROM enquiries WHERE handled_at IS NULL) AS enquiries,
            (SELECT count(*) FROM support_requests WHERE status = 'open') AS support,
            (SELECT count(*) FROM organisations WHERE plan_ends_at IS NOT NULL AND suspended_at IS NULL AND account_status = 'active' AND plan_ends_at > datetime('now') AND plan_ends_at < datetime('now', '+30 days')) AS plansEnding,
            (SELECT count(*) FROM organisations WHERE is_demo = 0) AS orgs,
            (SELECT count(*) FROM people WHERE closed_at IS NULL AND email NOT LIKE '%.invalid') AS people,
            (SELECT count(*) FROM people WHERE created_at >= ${day(7)} AND email NOT LIKE '%.invalid') AS newPeople,
            (SELECT count(*) FROM memberships WHERE status = 'invited') AS invites,
            (SELECT count(DISTINCT ms.id) FROM memberships ms JOIN organisations o ON o.id = ms.org_id JOIN appointments a ON a.membership_id = ms.id
              WHERE o.is_demo = 0 AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > date('now', '+10 hours'))) AS activeMembers,
            (SELECT count(*) FROM qualification_records WHERE created_at >= ${day(7)}) AS submitted7`),
        db.prepare(`SELECT a.action, a.entity, a.entity_id, a.at, a.detail, pe.given_name, pe.family_name FROM audit_log a LEFT JOIN people pe ON pe.id = a.actor_id
          WHERE a.action IN ('record_reviewed','org_created','member_invited','members_bulk_invited','bluecard_notice','support_view_opened','qual_type_created','audit_report','org_user_added','account_created')
          ORDER BY a.id DESC LIMIT 15`),
      ]).then((rs) => rs.map((x) => x.results));
      const hours = (r) => (Date.parse(r.reviewed_at.replace(' ', 'T') + 'Z') - Date.parse(r.created_at.replace(' ', 'T') + 'Z')) / 36e5;
      const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
      const cut = Date.now() - 7 * 864e5;
      const thisWeek = reviewed.filter((r) => Date.parse(r.reviewed_at.replace(' ', 'T') + 'Z') >= cut), lastWeek = reviewed.filter((r) => !thisWeek.includes(r));
      return json({
        queue: queue[0].n, oldest: queue[0].oldest, ...counts[0],
        week: { checked: thisWeek.length, verified: thisWeek.filter((r) => r.status !== 'rejected').length, rejected: thisWeek.filter((r) => r.status === 'rejected').length, medianHours: median(thisWeek.map(hours)) },
        lastWeek: { checked: lastWeek.length, medianHours: median(lastWeek.map(hours)) },
        activity: activity.map((a) => ({ action: a.action, entity: a.entity, entityId: a.entity_id, at: a.at, by: `${a.given_name || ''} ${a.family_name || ''}`.trim() || null, detail: parseJSON(a.detail, null) })),
      });
    }
    // ---- Reports: how the platform is growing and how checking is going, over a period
    if ((p === '/admin/reports' || p === '/admin/reports/organisations.csv' || p === '/admin/reports/checking.csv') && m === 'GET') {
      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 30, 7), 366);
      const since = `datetime('now', '-${days} days')`;
      const real = "o.is_demo = 0";
      const [orgs, counts, checks, byType, months, orgRows] = await db.batch([
        db.prepare(`SELECT COALESCE(account_status, 'pilot') AS status, count(*) AS n, sum(CASE WHEN created_at >= ${since} THEN 1 ELSE 0 END) AS new FROM organisations o WHERE ${real} GROUP BY 1`),
        db.prepare(`SELECT
            (SELECT count(*) FROM people WHERE closed_at IS NULL AND email NOT LIKE '%.invalid') AS people,
            (SELECT count(*) FROM people WHERE created_at >= ${since} AND email NOT LIKE '%.invalid') AS newPeople,
            (SELECT count(*) FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ${real} AND ms.status = 'active') AS linked,
            (SELECT count(*) FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ${real} AND ms.invited_at >= ${since}) AS invited,
            (SELECT count(*) FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ${real} AND ms.invited_at >= ${since} AND ms.status IN ('active','ended')) AS accepted,
            (SELECT count(*) FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ${real} AND ms.ended_at >= ${since}) AS leftOrgs,
            (SELECT count(*) FROM inspections i JOIN organisations o ON o.id = i.org_id WHERE ${real} AND i.submitted_at >= ${since}) AS inspections,
            (SELECT count(*) FROM inspections i JOIN organisations o ON o.id = i.org_id WHERE ${real} AND i.submitted_at >= ${since} AND i.flags > 0) AS problems,
            (SELECT count(*) FROM org_documents d JOIN organisations o ON o.id = d.org_id WHERE ${real} AND d.created_at >= ${since}) AS docs,
            (SELECT count(*) FROM document_reads WHERE read_at >= ${since}) AS reads,
            (SELECT count(*) FROM audit_log WHERE action = 'audit_report' AND at >= ${since}) AS reports`),
        db.prepare(`SELECT status, created_at, reviewed_at, qual_type_id FROM qualification_records WHERE reviewed_by IS NOT NULL AND reviewed_at >= ${since}`),
        db.prepare(`SELECT r.qual_type_id AS id, q.name, count(*) AS submitted, sum(CASE WHEN r.status = 'rejected' THEN 1 ELSE 0 END) AS rejected
          FROM qualification_records r JOIN qualification_types q ON q.id = r.qual_type_id WHERE r.created_at >= ${since} GROUP BY 1 ORDER BY submitted DESC LIMIT 12`),
        db.prepare(`SELECT substr(created_at, 1, 7) AS month, count(*) AS n, 'people' AS k FROM people WHERE created_at >= datetime('now', '-12 months') AND email NOT LIKE '%.invalid' GROUP BY 1
          UNION ALL SELECT substr(reviewed_at, 1, 7), count(*), 'checked' FROM qualification_records WHERE reviewed_by IS NOT NULL AND reviewed_at >= datetime('now', '-12 months') GROUP BY 1`),
        db.prepare(`SELECT o.id, o.name, COALESCE(o.account_status, 'pilot') AS status, o.plan, o.created_at, o.trial_ends_at, o.address_state AS state,
            (SELECT count(*) FROM memberships ms WHERE ms.org_id = o.id AND ms.status = 'active') AS linked,
            (SELECT count(*) FROM memberships ms WHERE ms.org_id = o.id AND ms.status = 'invited') AS invited,
            (SELECT count(*) FROM equipment e WHERE e.org_id = o.id) AS equipment,
            (SELECT count(*) FROM org_documents d WHERE d.org_id = o.id) AS documents
          FROM organisations o WHERE ${real} ORDER BY linked DESC, o.name`),
      ]).then((rs) => rs.map((x) => x.results));
      const hours = (r) => (Date.parse(r.reviewed_at.replace(' ', 'T') + 'Z') - Date.parse(r.created_at.replace(' ', 'T') + 'Z')) / 36e5;
      const median = (xs) => { if (!xs.length) return null; const t = [...xs].sort((a2, b2) => a2 - b2); return t[Math.floor(t.length / 2)]; };
      const csv = (rows) => '\ufeff' + rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n';
      const stamp = todayBrisbane();
      const file = (name, body) => new Response(body, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
      if (p.endsWith('organisations.csv')) {
        await audit(db, person.id, 'admin_report', 'report', 'organisations', { days });
        return file(`SportsVIA organisations ${stamp}.csv`, csv([['Organisation', 'Status', 'Plan', 'State', 'Started', 'Trial ends', 'Linked people', 'Invitations waiting', 'Equipment', 'Documents'],
          ...orgRows.map((o) => [o.name, o.status, o.plan || '', o.state || '', (o.created_at || '').slice(0, 10), (o.trial_ends_at || '').slice(0, 10), o.linked, o.invited, o.equipment, o.documents])]));
      }
      if (p.endsWith('checking.csv')) {
        await audit(db, person.id, 'admin_report', 'report', 'checking', { days });
        const types = Object.fromEntries(byType.map((t) => [t.id, t.name]));
        const cat = await loadCatalogue(db);
        return file(`SportsVIA checking last ${days} days ${stamp}.csv`, csv([['Qualification', 'Submitted', 'Checked', 'Result', 'Hours to check'],
          ...checks.map((r) => [cat[r.qual_type_id]?.name || types[r.qual_type_id] || r.qual_type_id, r.created_at, r.reviewed_at, r.status === 'rejected' ? 'Not accepted' : 'Accepted', hours(r).toFixed(1)])]));
      }
      const monthList = [];
      for (let i = 11; i >= 0; i--) { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i); monthList.push(d.toISOString().slice(0, 7)); }
      const byMonth = (k) => monthList.map((mo) => months.find((x) => x.k === k && x.month === mo)?.n || 0);
      return json({
        days, orgs: { byStatus: Object.fromEntries(orgs.map((o) => [o.status, o.n])), total: orgs.reduce((t, o) => t + o.n, 0), new: orgs.reduce((t, o) => t + (o.new || 0), 0) },
        ...counts[0],
        checking: { checked: checks.length, accepted: checks.filter((r) => r.status !== 'rejected').length, rejected: checks.filter((r) => r.status === 'rejected').length,
          medianHours: median(checks.map(hours)), within24: checks.filter((r) => hours(r) <= 24).length },
        byType, months: monthList, people: counts[0].people, monthsPeople: byMonth('people'), monthsChecked: byMonth('checked'),
        organisations: orgRows.map((o) => ({ id: o.id, name: o.name, status: o.status, plan: o.plan, state: o.state, createdAt: o.created_at, trialEndsAt: o.trial_ends_at, linked: o.linked, invited: o.invited, equipment: o.equipment, documents: o.documents })),
      });
    }
    // ---- People lookup: by name, email or SportsVIA ID (newest first when there's no search)
    if (p === '/admin/people' && m === 'GET') {
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
      const like = `%${q.replace(/[%_]/g, '')}%`;
      const rows = await all(db, `SELECT pe.id, pe.public_id, pe.email, pe.given_name, pe.family_name, pe.created_at, pe.is_platform_admin, pe.closed_at,
          (SELECT count(*) FROM qualification_records r WHERE r.person_id = pe.id AND r.status != 'withdrawn') AS records,
          (SELECT count(*) FROM qualification_records r WHERE r.person_id = pe.id AND r.status = 'submitted') AS waiting,
          (SELECT group_concat(o.name, ', ') FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ms.person_id = pe.id AND ms.status = 'active') AS orgs
        FROM people pe WHERE pe.email NOT LIKE '%.invalid' ${q ? `AND (pe.given_name || ' ' || pe.family_name LIKE ? OR pe.email LIKE ? OR replace(pe.public_id, '-', '') LIKE replace(?, '-', ''))` : ''}
        ORDER BY ${q ? 'pe.family_name, pe.given_name' : 'pe.created_at DESC'} LIMIT 40`, ...(q ? [like, like, like] : []));
      return json(rows.map((r) => ({ id: r.id, publicId: r.public_id, email: r.email, name: `${r.given_name} ${r.family_name}`.trim(), joined: r.created_at, isAdmin: !!r.is_platform_admin, closed: !!r.closed_at, records: r.records, waiting: r.waiting, orgs: r.orgs || '' })));
    }
    // Data clean-up: likely duplicate accounts, and certificates whose name doesn't match the profile
    if (p === '/admin/people/cleanup' && m === 'GET') {
      const dupes = await all(db, `SELECT lower(trim(given_name)) AS g, lower(trim(family_name)) AS f, date_of_birth AS dob, group_concat(id) AS ids FROM people
        WHERE closed_at IS NULL AND merged_into IS NULL AND trim(given_name) != '' AND trim(family_name) != '' GROUP BY g, f, dob HAVING count(*) > 1 LIMIT 50`);
      const ids = dupes.flatMap((d) => d.ids.split(','));
      const people = ids.length ? await all(db, `SELECT pe.id, pe.public_id, pe.email, pe.given_name, pe.family_name, pe.created_at,
          (SELECT count(*) FROM qualification_records r WHERE r.person_id = pe.id AND r.status != 'withdrawn') AS records,
          (SELECT group_concat(o.name, ', ') FROM memberships ms JOIN organisations o ON o.id = ms.org_id WHERE ms.person_id = pe.id AND ms.status = 'active') AS orgs
        FROM people pe WHERE pe.id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
      const recs = await all(db, `SELECT r.id, r.auto_read, r.created_at, r.status, t.name AS qual, pe.id AS person_id, pe.given_name, pe.family_name FROM qualification_records r
        JOIN people pe ON pe.id = r.person_id JOIN qualification_types t ON t.id = r.qual_type_id
        WHERE r.auto_read IS NOT NULL AND r.status IN ('submitted','verified','provisional') ORDER BY r.created_at DESC LIMIT 800`);
      const nrm = (x) => String(x || '').toLowerCase().replace(/[^a-z]/g, '');
      const mismatches = recs.map((r) => ({ r, read: parseJSON(r.auto_read, {})?.fields?.holderName })).filter(({ r, read }) => {
        if (!read) return false;
        const a = nrm(read), b = nrm(`${r.given_name} ${r.family_name}`), fam = nrm(r.family_name), giv = nrm(r.given_name);
        return !(a === b || a.includes(b) || b.includes(a) || (a.includes(fam) && a.includes(giv)));
      }).slice(0, 60).map(({ r, read }) => ({ recordId: r.id, personId: r.person_id, name: `${r.given_name} ${r.family_name}`.trim(), read, qualification: r.qual, status: r.status, at: r.created_at }));
      return json({ duplicates: dupes.map((d) => d.ids.split(',').map((id) => people.find((x) => x.id === id)).filter(Boolean).map((x) => ({ id: x.id, publicId: x.public_id, email: x.email,
        name: `${x.given_name} ${x.family_name}`.trim(), createdAt: x.created_at, records: x.records, orgs: x.orgs || '' }))), mismatches });
    }
    // Merge one account into another: everything moves to the one kept; the other closes and its email signs in to the kept one
    if (p === '/admin/people/merge' && m === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!b.keep || !b.remove || b.keep === b.remove) throw new HttpError(400, 'Choose the account to keep and the one to merge into it');
      const keep = await first(db, 'SELECT * FROM people WHERE id = ? AND closed_at IS NULL', b.keep), gone = await first(db, 'SELECT * FROM people WHERE id = ? AND closed_at IS NULL', b.remove);
      if (!keep || !gone) throw new HttpError(404, 'One of those accounts no longer exists');
      if (gone.is_platform_admin) throw new HttpError(400, 'A SportsVIA team member’s account can’t be merged away');
      const both = await first(db, "SELECT o.name FROM memberships a JOIN memberships b2 ON b2.org_id = a.org_id JOIN organisations o ON o.id = a.org_id WHERE a.person_id = ? AND b2.person_id = ? AND a.status != 'ended' AND b2.status != 'ended' LIMIT 1", keep.id, gone.id);
      if (both) throw new HttpError(409, `Both accounts are linked to ${both.name}. Ask ${both.name} to end one of the links first, then merge.`);
      const COLS = [['ai_reads', 'person_id'], ['announcements', 'created_by'], ['appointments', 'assigned_by'], ['appointments', 'person_id'], ['audit_log', 'actor_id'],
        ['bluecard_links', 'linked_by'], ['bluecard_links', 'person_id'], ['bluecard_links', 'unlinked_by'], ['bluecard_notices', 'cleared_by'], ['bluecard_notices', 'person_id'], ['bluecard_notices', 'reported_by'],
        ['contractor_items', 'reviewed_by'], ['contractors', 'created_by'], ['document_reads', 'person_id'], ['documents', 'cropped_by'], ['email_log', 'person_id'], ['email_log', 'sent_by'],
        ['equipment', 'created_by'], ['equipment', 'out_of_service_by'], ['form_report_events', 'by_person'], ['form_report_seen', 'person_id'], ['form_reports', 'assigned_to'], ['form_reports', 'closed_by'],
        ['form_reports', 'logged_by'], ['form_reports', 'person_id'], ['inspections', 'person_id'], ['inspections', 'resolved_by'], ['licence_keys', 'activated_by'], ['licence_keys', 'created_by'],
        ['memberships', 'ended_by'], ['memberships', 'invited_by'], ['memberships', 'person_id'], ['notifications', 'person_id'], ['org_documents', 'created_by'], ['org_forms', 'created_by'],
        ['org_notes', 'created_by'], ['org_units', 'created_by'], ['org_users', 'person_id'], ['organisations', 'referred_by'], ['organisations', 'signup_by'], ['pilot_emails', 'added_by'],
        ['positions', 'created_by'], ['qualification_records', 'person_id'], ['qualification_records', 'reviewed_by'], ['qualification_records', 'validity_checked_by'], ['qualification_requests', 'requested_by'],
        ['qualification_requests', 'resolved_by'], ['qualification_types', 'created_by'], ['record_approvals', 'decided_by'], ['support_messages', 'author_id'], ['support_requests', 'assigned_to'],
        ['support_requests', 'person_id'], ['sv_invoices', 'created_by'], ['sv_team_invites', 'invited_by'], ['wwcc_exemptions', 'created_by'], ['wwcc_exemptions', 'removed_by'], ['wwcc_steps', 'done_by']];
      // Tables that might not exist on an older database are skipped
      const existing = new Set((await all(db, "SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name));
      const stmts = COLS.filter(([t]) => existing.has(t)).map(([t, c]) => db.prepare(`UPDATE OR IGNORE ${t} SET ${c} = ? WHERE ${c} = ?`).bind(keep.id, gone.id));
      // Rows that would have been doubled (e.g. both read the same document) stay with the kept account
      for (const [t, c] of [['org_users', 'person_id'], ['document_reads', 'person_id'], ['form_report_seen', 'person_id'], ['bluecard_links', 'person_id']]) if (existing.has(t)) stmts.push(db.prepare(`DELETE FROM ${t} WHERE ${c} = ?`).bind(gone.id));
      stmts.push(db.prepare('DELETE FROM sessions WHERE person_id = ?').bind(gone.id));
      stmts.push(db.prepare("UPDATE people SET closed_at = datetime('now'), merged_into = ?, email = ? WHERE id = ?").bind(keep.id, `merged-${gone.id}@merged.sportsvia.invalid`, gone.id));
      await db.batch(stmts);
      await audit(db, person.id, 'people_merged', 'person', keep.id, { removed: gone.id, removedEmail: gone.email });
      // The old email still finds them
      await run(db, 'INSERT INTO sv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', `merged_email:${String(gone.email).toLowerCase()}`, keep.id);
      return json({ ok: true });
    }
    if ((match = p.match(/^\/admin\/people\/([^/]+)$/)) && m === 'GET') {
      const pe = await first(db, 'SELECT * FROM people WHERE id = ?', match[1]);
      if (!pe) throw new HttpError(404, 'Not found');
      const summary = await personSummary(db, pe);
      const recIds = summary.records.map((r) => r.id);
      const ph = (xs) => xs.map(() => '?').join(',') || 'NULL';
      const [docs, raw, mems, access, emails, log] = await db.batch([
        db.prepare(`SELECT id, record_id, filename, content_type, size_bytes FROM documents WHERE record_id IN (${ph(recIds)})`).bind(...recIds),
        db.prepare(`SELECT r.id, r.created_at, r.reviewed_at, r.review_note, r.replaces_id, rv.given_name AS rv_given, rv.family_name AS rv_family FROM qualification_records r
          LEFT JOIN people rv ON rv.id = r.reviewed_by WHERE r.person_id = ? ORDER BY r.created_at DESC`).bind(pe.id),
        db.prepare(`SELECT ms.id, ms.status, ms.invited_at, ms.responded_at, ms.ended_at, o.id AS org_id, o.name FROM memberships ms JOIN organisations o ON o.id = ms.org_id
          WHERE ms.person_id = ? OR (ms.person_id IS NULL AND ms.email = ?) ORDER BY ms.invited_at DESC`).bind(pe.id, pe.email),
        db.prepare(`SELECT u.role, u.unit_id, o.id AS org_id, o.name FROM org_users u JOIN organisations o ON o.id = u.org_id WHERE u.person_id = ?`).bind(pe.id),
        db.prepare('SELECT kind, subject, status, error, created_at FROM email_log WHERE person_id = ? OR to_email = ? ORDER BY created_at DESC LIMIT 50').bind(pe.id, pe.email),
        db.prepare(`SELECT a.action, a.entity, a.at, a.detail, ac.given_name, ac.family_name FROM audit_log a LEFT JOIN people ac ON ac.id = a.actor_id
          WHERE a.actor_id = ?1 OR a.entity_id = ?1 OR a.entity_id IN (${recIds.map((_, i) => `?${i + 2}`).join(',') || 'NULL'}) ORDER BY a.id DESC LIMIT 40`).bind(pe.id, ...recIds),
      ]).then((rs) => rs.map((x) => x.results));
      await audit(db, person.id, 'support_person_viewed', 'person', pe.id, {});
      const rawOf = Object.fromEntries(raw.map((r) => [r.id, r]));
      return json({
        person: { id: pe.id, publicId: pe.public_id, email: pe.email, name: `${pe.given_name} ${pe.family_name}`.trim(), phone: pe.phone || null, dateOfBirth: pe.date_of_birth || null, joined: pe.created_at, closed: pe.closed_at || null, isAdmin: !!pe.is_platform_admin, emailReminders: !!pe.email_reminders, dataNoticeAt: pe.data_notice_at || null },
        overall: summary.overall, organisations: summary.organisations, invitations: summary.invitations,
        records: summary.records.map((r) => ({ ...r, submittedAt: rawOf[r.id]?.created_at, reviewedAt: rawOf[r.id]?.reviewed_at, reviewNote: rawOf[r.id]?.review_note,
          reviewedBy: rawOf[r.id]?.rv_given ? `${rawOf[r.id].rv_given} ${rawOf[r.id].rv_family}`.trim() : null, documents: docs.filter((d) => d.record_id === r.id) })),
        memberships: mems.map((x) => ({ id: x.id, orgId: x.org_id, orgName: x.name, status: x.status, invitedAt: x.invited_at, respondedAt: x.responded_at, endedAt: x.ended_at })),
        access: access.map((x) => ({ orgId: x.org_id, orgName: x.name, role: x.role, unitId: x.unit_id })),
        emails, activity: log.map((a) => ({ action: a.action, entity: a.entity, at: a.at, by: `${a.given_name || ''} ${a.family_name || ''}`.trim() || null, detail: parseJSON(a.detail, null) })),
      });
    }
    // ---- One organisation, for oversight: team, setup, compliance, recent activity
    if ((match = p.match(/^\/admin\/organisations\/([^/]+)$/)) && m === 'GET') {
      const org = await first(db, 'SELECT * FROM organisations WHERE id = ?', match[1]);
      if (!org) throw new HttpError(404, 'Not found');
      const today = todayBrisbane();
      const [team, unitsN, roles, mems, log] = await db.batch([
        db.prepare(`SELECT u.role, u.unit_id, pe.id, pe.given_name, pe.family_name, pe.email FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = ? ORDER BY u.role DESC, pe.family_name`).bind(org.id),
        db.prepare('SELECT count(*) AS n FROM org_units WHERE org_id = ? AND archived_at IS NULL').bind(org.id),
        db.prepare('SELECT count(*) AS n FROM positions WHERE org_id = ? AND active = 1').bind(org.id),
        db.prepare(`SELECT ms.id, ms.person_id, ms.status, ms.email, ms.invited_at, pe.given_name, pe.family_name FROM memberships ms LEFT JOIN people pe ON pe.id = ms.person_id
          WHERE ms.org_id = ? AND ms.status IN ('active','invited')`).bind(org.id),
        db.prepare(`SELECT a.action, a.entity, a.at, a.detail, pe.given_name, pe.family_name FROM audit_log a LEFT JOIN people pe ON pe.id = a.actor_id
          WHERE (a.entity = 'organisation' AND a.entity_id = ?1) OR a.detail LIKE ?2 ORDER BY a.id DESC LIMIT 30`).bind(org.id, `%"orgId":"${org.id.replace(/["%_]/g, '')}"%`),
      ]).then((rs) => rs.map((x) => x.results));
      // Compliance for everyone holding a role
      const active = mems.filter((x) => x.status === 'active' && x.person_id);
      const catalogue = await loadCatalogue(db);
      const bulk = await loadPeopleBulk(db, active.map((x) => x.person_id), today);
      const blueCard = await loadBlueCard(db, { orgId: org.id });
      const people = [];
      for (const x of active) {
        const { records, appts, approvals } = bulk.get(x.person_id);
        const ev = evaluateForOrg({ orgId: org.id, catalogue, records, approvals, appointments: appts, today, blueCard });
        people.push({ id: x.person_id, membershipId: x.id, name: `${x.given_name} ${x.family_name}`.trim(), overall: ev.overall,
          roles: ev.roles.filter((r) => !r.ended).map((r) => r.positionName), blocking: [...new Set(ev.roles.flatMap((r) => r.blocking.map((q) => q.label)))],
          toApprove: [...new Set(ev.roles.flatMap((r) => r.requirements).filter((q) => ['organisation', 'both'].includes(q.pendingWith)).map((q) => q.label))] });
      }
      const withRoles = people.filter((x) => !['no_roles', 'starting'].includes(x.overall));
      const units = await loadUnits(db, org.id);
      return json({
        subscription: await subscriptionInfo(db, org),
        referredBy: org.referred_by ? await first(db, 'SELECT given_name, family_name, public_id FROM people WHERE id = ?', org.referred_by).then((r) => r && { name: `${r.given_name} ${r.family_name}`.trim(), publicId: r.public_id }) : null,
        org: { id: org.id, name: org.name, createdAt: org.created_at, isDemo: !!org.is_demo, address: addrOut(org), details: detailsOut(org), ...brand(org) },
        team: team.map((t) => ({ personId: t.id, name: `${t.given_name} ${t.family_name}`.trim() || t.email, email: t.email, role: t.role, place: t.unit_id ? unitPath(units, t.unit_id) : null })),
        setup: { address: !!org.address_state, places: unitsN[0].n, roles: roles[0].n, members: active.length, invited: mems.filter((x) => x.status === 'invited').length, owner: team.some((t) => t.role === 'owner') },
        compliance: { withRoles: withRoles.length, compliant: withRoles.filter((x) => ['cleared', 'cleared_due_soon'].includes(x.overall)).length },
        waitingOnOrg: people.reduce((n, x) => n + x.toApprove.length, 0),
        people: people.sort((a, b) => a.name.localeCompare(b.name)),
        invited: mems.filter((x) => x.status === 'invited').map((x) => ({ email: x.email, invitedAt: x.invited_at, name: x.given_name ? `${x.given_name} ${x.family_name}`.trim() : null })),
        activity: log.map((a) => ({ action: a.action, entity: a.entity, at: a.at, by: `${a.given_name || ''} ${a.family_name || ''}`.trim() || null, detail: parseJSON(a.detail, null) })),
      });
    }
    // A new organisation, with its first owner. It starts with no roles; the owner can start from a template.
    if (p === '/admin/organisations' && m === 'POST') {
      const body = await request.json();
      const name = String(body.name || '').trim().slice(0, 100);
      const email = String(body.ownerEmail || '').trim().toLowerCase();
      if (!name) throw new HttpError(400, 'Please enter the organisation’s name');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter the owner’s email address');
      if (await first(db, 'SELECT 1 AS x FROM organisations WHERE lower(name) = lower(?)', name)) throw new HttpError(409, 'There’s already an organisation with this name');
      const slug = name.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'org';
      const id = `${slug}-${crypto.getRandomValues(new Uint16Array(1))[0].toString(36)}`;
      await run(db, 'INSERT INTO organisations (id, name) VALUES (?, ?)', id, name);
      let owner = await first(db, 'SELECT id FROM people WHERE email = ?', email);
      if (!owner) {
        owner = { id: newId() };
        await run(db, "INSERT INTO people (id, public_id, email, given_name, family_name) VALUES (?, ?, ?, '', '')", owner.id, await uniquePublicId(db), email);
      }
      await run(db, "INSERT INTO org_users (org_id, person_id, role) VALUES (?, ?, 'owner')", id, owner.id);
      // The owner needs to be able to sign in during the pilot
      await run(db, 'INSERT OR IGNORE INTO pilot_emails (email, added_by) VALUES (?, ?)', email, person.id);
      await audit(db, person.id, 'organisation_created', 'organisation', id, { name, ownerEmail: email });
      return json({ id }, 201);
    }
    // Email: run today's reminders now, and see what was sent
    if (p === '/admin/reminders/run' && m === 'POST') {
      const body = await request.json().catch(() => ({}));
      return json(await runReminders(env, { today: isDate(body.today) ? body.today : todayBrisbane() }));
    }
    if (p === '/admin/emails' && m === 'GET') {
      return json({ ready: emailReady(env), emails: await all(db, `SELECT l.id, l.to_email AS toEmail, l.kind, l.subject, l.status, l.error, l.created_at AS createdAt, o.name AS orgName
        FROM email_log l LEFT JOIN organisations o ON o.id = l.org_id ORDER BY l.created_at DESC LIMIT 100`) });
    }
    // Pilot testers (sign-in is limited to these while links are shown on screen)
    if (p === '/admin/pilot' && m === 'GET') {
      return json({ fixed: [...pilotEmails(env)], added: (await all(db, 'SELECT email, added_at AS addedAt FROM pilot_emails ORDER BY email')).map((r) => r.email), mode: env.AUTH_MODE });
    }
    if (p === '/admin/pilot' && m === 'POST') {
      const email = String((await request.json()).email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email address');
      await run(db, 'INSERT OR IGNORE INTO pilot_emails (email, added_by) VALUES (?, ?)', email, person.id);
      await audit(db, person.id, 'pilot_added', 'person', null, { email });
      return json({ ok: true }, 201);
    }
    if ((match = p.match(/^\/admin\/pilot\/(.+)$/)) && m === 'DELETE') {
      const email = decodeURIComponent(match[1]).toLowerCase();
      await run(db, 'DELETE FROM pilot_emails WHERE email = ?', email);
      await audit(db, person.id, 'pilot_removed', 'person', null, { email });
      return json({ ok: true });
    }
    if (p === '/admin/qualification-requests' && m === 'GET') {
      return json(await all(db, `SELECT q.*, o.name AS org_name, pe.given_name || ' ' || pe.family_name AS requested_by_name, pe.email AS requested_by_email
        FROM qualification_requests q JOIN organisations o ON o.id = q.org_id JOIN people pe ON pe.id = q.requested_by
        ORDER BY q.status = 'open' DESC, q.created_at DESC LIMIT 200`));
    }
    // Answer an organisation's qualification request, and tell whoever asked
    async function resolveRequest(id, status, response, qualTypeId) {
      const q = await first(db, 'SELECT * FROM qualification_requests WHERE id = ?', id);
      if (!q) throw new HttpError(404, 'Not found');
      await run(db, "UPDATE qualification_requests SET status = ?, response = ?, qual_type_id = coalesce(?, qual_type_id), resolved_at = CASE WHEN ? = 'open' THEN NULL ELSE datetime('now') END, resolved_by = ? WHERE id = ?",
        status, response, qualTypeId, status, person.id, id);
      await audit(db, person.id, 'qualification_request_' + status, 'qualification_request', id, { response, qualTypeId });
      if (status !== 'open') await notify(db, [{ personId: q.requested_by, audience: 'org', orgId: q.org_id, kind: 'qual_request', link: '/org/#/roles', tone: status === 'added' ? 'ok' : null,
        title: status === 'added' ? `SportsVIA added “${q.name}”` : `SportsVIA answered your request for “${q.name}”`, body: response }]);
    }
    // ---- the qualification list (SportsVIA-controlled) ----
    if (p === '/admin/qual-types' && m === 'GET') {
      const types = await all(db, 'SELECT * FROM qualification_types WHERE org_id IS NULL ORDER BY category, name');
      const reqs = await all(db, `SELECT pr.rule, p.name, o.name AS org_name FROM position_requirements pr JOIN positions p ON p.id = pr.position_id JOIN organisations o ON o.id = p.org_id WHERE p.active = 1`);
      const recs = Object.fromEntries((await all(db, "SELECT qual_type_id, count(*) AS n FROM qualification_records WHERE status != 'withdrawn' GROUP BY qual_type_id")).map((r) => [r.qual_type_id, r.n]));
      return json(types.map((t) => ({
        id: t.id, name: t.name, category: t.category, unitCode: t.unit_code, expiry: parseJSON(t.expiry_rule, { type: 'none' }), evidence: t.evidence,
        evidenceDocuments: t.evidence_documents, approvedProviders: parseJSON(t.approved_providers, null), needsMembership: t.needs_membership,
        allowsProvisional: !!t.allows_provisional, note: t.note, wwccState: t.wwcc_state || null, active: !!t.active,
        states: parseJSON(t.states, null), family: t.family || null, familyLabel: t.family_label || null,
        fields: effectiveFields({ wwccState: t.wwcc_state, expiryType: parseJSON(t.expiry_rule, { type: 'none' }).type, approvedProviders: parseJSON(t.approved_providers, null) }, parseJSON(t.fields, null)),
        customFields: !!t.fields,
        usedBy: reqs.filter((r) => r.rule.includes(`"${t.id}"`)).map((r) => `${r.name} (${r.org_name})`), records: recs[t.id] || 0,
      })));
    }
    if (p === '/admin/qual-types' && m === 'POST') {
      const body = await request.json();
      const t = cleanQualType(body, null);
      let id = (t.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'qual').slice(0, 40), n = 1;
      while (await first(db, 'SELECT 1 AS x FROM qualification_types WHERE id = ?', id)) id = `${id.replace(/_\d+$/, '')}_${++n}`;
      await run(db, `INSERT INTO qualification_types (id, org_id, name, category, unit_code, expiry_rule, evidence, evidence_documents, approved_providers, allows_provisional, note, wwcc_state, states, family, family_label, kind, created_by, fields)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'qualification', ?, ?)`, id, t.name, t.category, t.unitCode, JSON.stringify(t.expiry), t.evidence, t.evidenceDocuments,
        t.approvedProviders ? JSON.stringify(t.approvedProviders) : null, t.allowsProvisional ? 1 : 0, t.note, t.wwccState, t.states ? JSON.stringify(t.states) : null, t.family, t.familyLabel, person.id, t.fields ?? null);
      await audit(db, person.id, 'qual_type_created', 'qualification_type', id, { name: t.name });
      // Answering an organisation's request at the same time
      if (body.requestId) await resolveRequest(body.requestId, 'added', body.response || `Added to the SportsVIA list as “${t.name}”. You can now add it to your roles.`, id);
      return json({ id }, 201);
    }
    if ((match = p.match(/^\/admin\/qual-types\/([^/]+)$/)) && m === 'PUT') {
      const old = await first(db, 'SELECT * FROM qualification_types WHERE id = ? AND org_id IS NULL', match[1]);
      if (!old) throw new HttpError(404, 'Not found');
      const t = cleanQualType(await request.json(), parseJSON(old.expiry_rule, { type: 'none' }));
      await run(db, `UPDATE qualification_types SET name = ?, category = ?, unit_code = ?, expiry_rule = ?, evidence = ?, evidence_documents = ?, approved_providers = ?, allows_provisional = ?, note = ?, wwcc_state = ?, states = ?, family = ?, family_label = ?, fields = ? WHERE id = ?`,
        t.name, t.category, t.unitCode, JSON.stringify(t.expiry), t.evidence, t.evidenceDocuments, t.approvedProviders ? JSON.stringify(t.approvedProviders) : null, t.allowsProvisional ? 1 : 0, t.note, t.wwccState,
        t.states ? JSON.stringify(t.states) : null, t.family, t.familyLabel, t.fields === undefined ? old.fields : t.fields, old.id);
      await audit(db, person.id, 'qual_type_updated', 'qualification_type', old.id, { before: { name: old.name, expiry: old.expiry_rule }, after: { name: t.name, expiry: t.expiry } });
      return json({ ok: true });
    }
    if ((match = p.match(/^\/admin\/qual-types\/([^/]+)\/(retire|restore)$/)) && m === 'POST') {
      const old = await first(db, 'SELECT * FROM qualification_types WHERE id = ? AND org_id IS NULL', match[1]);
      if (!old) throw new HttpError(404, 'Not found');
      if (match[2] === 'retire') {
        const used = await all(db, `SELECT p.name, o.name AS org_name FROM position_requirements pr JOIN positions p ON p.id = pr.position_id JOIN organisations o ON o.id = p.org_id
          WHERE p.active = 1 AND pr.rule LIKE ?`, `%"${old.id}"%`);
        if (used.length) throw new HttpError(409, `Still needed by ${used.length} role${used.length === 1 ? '' : 's'}: ${used.slice(0, 5).map((u) => `${u.name} (${u.org_name})`).join(', ')}${used.length > 5 ? '…' : ''}. Those organisations need to take it off their roles first.`);
      }
      await run(db, 'UPDATE qualification_types SET active = ? WHERE id = ?', match[2] === 'retire' ? 0 : 1, old.id);
      await audit(db, person.id, `qual_type_${match[2]}d`, 'qualification_type', old.id);
      return json({ ok: true });
    }
    if ((match = p.match(/^\/admin\/qualification-requests\/([^/]+)$/)) && m === 'POST') {
      const body = await request.json();
      if (!['added', 'declined', 'open'].includes(body.status)) throw new HttpError(400, 'Unknown status');
      const response = String(body.response || '').trim().slice(0, 1000) || null;
      if (body.status === 'declined' && !response) throw new HttpError(400, 'Please say why, so the organisation knows');
      await resolveRequest(match[1], body.status, response, body.qualTypeId || null);
      return json({ ok: true });
    }
    if (p === '/admin/org-users' && m === 'POST') {
      // Gives someone access to an organisation's account (until organisations can manage this themselves)
      const body = await request.json();
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email address');
      if (!['owner', 'admin', 'approver'].includes(body.role)) throw new HttpError(400, 'Unknown role');
      if (!(await first(db, 'SELECT id FROM organisations WHERE id = ?', body.orgId))) throw new HttpError(400, 'Unknown organisation');
      let target = await first(db, 'SELECT id FROM people WHERE email = ?', email);
      if (!target) {
        target = { id: newId() };
        await run(db, "INSERT INTO people (id, public_id, email, given_name, family_name) VALUES (?, ?, ?, '', '')", target.id, await uniquePublicId(db), email);
      }
      await run(db, 'INSERT INTO org_users (org_id, person_id, role) VALUES (?, ?, ?) ON CONFLICT (org_id, person_id) DO UPDATE SET role = excluded.role, unit_id = NULL', body.orgId, target.id, body.role);
      await audit(db, person.id, 'org_user_set', 'organisation', body.orgId, { email, role: body.role });
      return json({ ok: true });
    }
    { const r = await adminSaCertificatesApi({ request, env, person, p, m }); if (r) return r; }
    // Blue Card suspensions/cancellations recorded by organisations
    if (p === '/admin/bluecard-notices' && m === 'GET') {
      const rows = await all(db, `SELECT n.id, n.kind, n.notice_date, n.note, n.created_at, n.cleared_at, n.clear_note, o.name AS org_name, pe.given_name, pe.family_name, pe.email, pe.id AS person_id
        FROM bluecard_notices n JOIN organisations o ON o.id = n.org_id JOIN people pe ON pe.id = n.person_id ORDER BY n.created_at DESC LIMIT 100`);
      const ids = [...new Set(rows.map((r) => r.person_id))];
      const cards = ids.length ? await all(db, `SELECT r.id, r.person_id, r.status, r.licence_number, r.expiry_date FROM qualification_records r JOIN qualification_types t ON t.id = r.qual_type_id
        WHERE t.wwcc_state = 'QLD' AND r.status IN ('verified','provisional','submitted') AND r.person_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.created_at DESC`, ...ids) : [];
      return json(rows.map((r) => ({ id: r.id, kind: r.kind, noticeDate: r.notice_date, note: r.note, at: r.created_at, open: !r.cleared_at, clearNote: r.clear_note, orgName: r.org_name,
        person: { name: `${r.given_name} ${r.family_name}`.trim(), email: r.email }, card: cards.find((c) => c.person_id === r.person_id) || null })));
    }
    if (p === '/admin/queue' && m === 'GET') {
      const rows = await all(db, `SELECT r.*, p.given_name, p.family_name, p.email, p.public_id, p.date_of_birth, t.name AS qual_name, t.evidence, t.evidence_documents, t.allows_provisional, t.wwcc_state,
          t.approved_providers, t.expiry_rule
        FROM qualification_records r JOIN people p ON p.id = r.person_id JOIN qualification_types t ON t.id = r.qual_type_id
        WHERE r.status = 'submitted' ORDER BY r.created_at`);
      const ids = rows.map((r) => r.id);
      const ph = (xs) => xs.map(() => '?').join(',');
      const people = [...new Set(rows.map((r) => r.person_id))];
      const olds = [...new Set(rows.map((r) => r.replaces_id).filter(Boolean))];
      const [docs, orgsOf, prev, earlier] = rows.length ? await db.batch([
        db.prepare(`SELECT id, record_id, filename, content_type, size_bytes FROM documents WHERE record_id IN (${ph(ids)})`).bind(...ids),
        // Which organisations each person belongs to (helps judge who's waiting on this)
        db.prepare(`SELECT m.person_id, o.name FROM memberships m JOIN organisations o ON o.id = m.org_id WHERE m.status = 'active' AND m.person_id IN (${ph(people)})`).bind(...people),
        // The certificate an update replaces
        olds.length ? db.prepare(`SELECT id, licence_number, provider, issue_date, expiry_date, status, reviewed_at FROM qualification_records WHERE id IN (${ph(olds)})`).bind(...olds)
          : db.prepare('SELECT NULL AS id WHERE 0'),
        // Earlier attempts at the same qualification that weren't accepted
        db.prepare(`SELECT person_id, qual_type_id, review_note, reviewed_at FROM qualification_records WHERE status = 'rejected' AND person_id IN (${ph(people)}) ORDER BY reviewed_at DESC`).bind(...people),
      ]).then((rs) => rs.map((x) => x.results)) : [[], [], [], []];
      // Urgent: a role they hold now needs this, and they have nothing else current that counts
      const today = todayBrisbane();
      const [needs, current] = rows.length ? await db.batch([
        db.prepare(`SELECT a.person_id, ps.name AS position, o.name AS org, pr.rule FROM appointments a JOIN positions ps ON ps.id = a.position_id JOIN organisations o ON o.id = a.org_id
          JOIN position_requirements pr ON pr.position_id = a.position_id AND pr.level = 'mandatory'
          JOIN memberships ms ON ms.id = a.membership_id AND ms.status = 'active'
          WHERE (a.end_date IS NULL OR a.end_date >= ?) AND a.person_id IN (${ph(people)})`).bind(today, ...people),
        db.prepare(`SELECT person_id, qual_type_id FROM qualification_records WHERE status IN ('verified','provisional') AND (expiry_date IS NULL OR expiry_date >= ?) AND person_id IN (${ph(people)})`).bind(today, ...people),
      ]).then((rs) => rs.map((x) => x.results)) : [[], []];
      const catalogue = await loadCatalogue(db);
      const urgentFor = (r) => {
        const out = [];
        for (const n of needs.filter((x) => x.person_id === r.person_id)) {
          const ids = ruleQualIds(parseJSON(n.rule, n.rule), catalogue);
          if (!ids.includes(r.qual_type_id)) continue;
          if (current.some((c) => c.person_id === r.person_id && ids.includes(c.qual_type_id))) continue;
          out.push(`${n.position} at ${n.org}`);
        }
        return [...new Set(out)];
      };
      return json(rows.map((r) => ({
        ...r, autoRead: parseJSON(r.auto_read, null), approvedProviders: parseJSON(r.approved_providers, null),
        documents: docs.filter((d) => d.record_id === r.id),
        orgs: [...new Set(orgsOf.filter((o) => o.person_id === r.person_id).map((o) => o.name))],
        replaces: prev.find((x) => x.id === r.replaces_id) || null,
        earlierRejections: earlier.filter((x) => x.person_id === r.person_id && x.qual_type_id === r.qual_type_id).slice(0, 3).map((x) => ({ note: x.review_note, at: x.reviewed_at })),
        urgentFor: urgentFor(r),
      })));
    }
    // Queue settings: "Ready to approve" on or off, and the saved reasons for not accepting
    if (p === '/admin/queue/settings' && m === 'GET') return json(await queueSettings(db));
    if (p === '/admin/queue/summary' && m === 'POST') { const r = await runStaffSummary(env, { force: true }); await audit(db, person.id, 'staff_summary_sent', 'system', null, null); return json({ ok: true, ...(r || {}) }); }
    if (p === '/admin/queue/settings' && m === 'POST') {
      const b = await request.json().catch(() => ({}));
      const stmts = [];
      const put = (k, v) => stmts.push(db.prepare('INSERT INTO sv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v));
      if (b.quickApprove !== undefined) put('quick_approve', b.quickApprove ? '1' : '0');
      if (b.replies !== undefined) {
        const list = (Array.isArray(b.replies) ? b.replies : []).map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 300)).filter(Boolean).slice(0, 20);
        put('review_replies', list.length ? JSON.stringify(list) : '');
      }
      if (b.dailySummary !== undefined) put('daily_summary', b.dailySummary ? '1' : '0');
      if (stmts.length) await db.batch(stmts);
      await audit(db, person.id, 'queue_settings_changed', 'system', null, { quickApprove: b.quickApprove, replies: b.replies !== undefined, dailySummary: b.dailySummary });
      return json(await queueSettings(db));
    }
    if ((match = p.match(/^\/admin\/records\/([^/]+)\/review$/)) && m === 'POST') {
      const body = await request.json();
      const rec = await first(db, 'SELECT r.*, t.allows_provisional, t.wwcc_state FROM qualification_records r JOIN qualification_types t ON t.id = r.qual_type_id WHERE r.id = ?', match[1]);
      if (!rec) throw new HttpError(404, 'Not found');
      const decision = body.decision;
      if (!['verified', 'provisional', 'rejected'].includes(decision)) throw new HttpError(400, 'Unknown decision');
      if (decision === 'provisional' && !rec.allows_provisional) throw new HttpError(400, 'This qualification cannot be accepted provisionally');
      if (decision === 'rejected' && !String(body.note || '').trim()) throw new HttpError(400, 'Please say why it was rejected so the person can fix it');
      // QLD Blue Cards: the reviewer must check the card on the official validity checker first
      const bcCheck = rec.wwcc_state === 'QLD' && decision !== 'rejected';
      if (bcCheck && !body.validityChecked) throw new HttpError(400, 'Check the card on the Blue Card Services validity checker first, then tick the box');
      // Verifier may correct dates read from the document
      const fix = {};
      for (const f of ['issue_date', 'expiry_date', 'last_update_date', 'membership_expiry']) {
        if (body[f] !== undefined) { if (body[f] && !isDate(body[f])) throw new HttpError(400, 'Bad date: ' + f); fix[f] = body[f] || null; }
      }
      const sets = Object.keys(fix).map((k) => `${k} = ?`);
      await run(db, `UPDATE qualification_records SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now')${sets.length ? ', ' + sets.join(', ') : ''} WHERE id = ?`,
        decision, body.note || null, person.id, ...Object.values(fix), rec.id);
      if (bcCheck) await run(db, "UPDATE qualification_records SET validity_checked_at = datetime('now'), validity_checked_by = ? WHERE id = ?", person.id, rec.id);
      await audit(db, person.id, decision, 'record', rec.id, { note: body.note || null, corrections: fix, ...(bcCheck ? { validityChecked: true } : {}), ...(body.quick ? { readyToApprove: true } : {}) });
      const qname = (await first(db, 'SELECT name FROM qualification_types WHERE id = ?', rec.qual_type_id))?.name || 'Your qualification';
      await notify(db, [{ personId: rec.person_id, kind: 'review', link: `/#/qual/${rec.id}`, tone: decision === 'rejected' ? 'bad' : decision === 'provisional' ? 'warn' : 'ok',
        title: decision === 'verified' ? `${qname} verified by SportsVIA` : decision === 'provisional' ? `${qname} accepted provisionally` : `${qname} wasn’t accepted`,
        body: decision === 'rejected' ? body.note : decision === 'provisional' ? 'Upload the card when it arrives.' : null }]);
      if (decision === 'rejected') {
        // Organisations that already approved it must be told (alerts come with the organisation app)
        const approvedBy = await all(db, `SELECT DISTINCT org_id FROM record_approvals a WHERE record_id = ? AND decision = 'approved'
          AND id = (SELECT max(id) FROM record_approvals b WHERE b.record_id = a.record_id AND b.org_id = a.org_id)`, rec.id);
        for (const o of approvedBy) await audit(db, person.id, 'sportsvia_overturned', 'record', rec.id, { orgId: o.org_id, note: body.note });
      }
      return json({ ok: true });
    }
  }

  throw new HttpError(404, 'Not found');
}

// ------------------------------------------------------------------ records
async function createRecord(request, env, person) {
  const db = env.DB;
  if (person.data_notice_version !== DATA_NOTICE_VERSION) throw new HttpError(409, 'Please read and agree to the data notice first');
  const form = await request.formData();
  const get = (k) => { const v = form.get(k); return typeof v === 'string' && v.trim() ? v.trim() : null; };
  const typeId = get('qualTypeId');
  const type = typeId && await first(db, 'SELECT * FROM qualification_types WHERE id = ? AND active = 1', typeId);
  if (!type) throw new HttpError(400, 'Please choose a qualification');
  if (type.kind === 'training') throw new HttpError(400, 'Staff training is recorded by your organisation when you complete it');
  if (type.org_id) {
    const member = await first(db, "SELECT 1 AS ok FROM memberships WHERE person_id = ? AND org_id = ? AND status = 'active'", person.id, type.org_id);
    if (!member) throw new HttpError(400, 'This qualification belongs to another organisation');
  }
  const rule = parseJSON(type.expiry_rule, { type: 'none' });
  const fields = {
    issue_date: get('issueDate'), expiry_date: get('expiryDate'),
    last_update_date: get('lastUpdateDate'), membership_expiry: get('membershipExpiry'),
  };
  for (const [k, v] of Object.entries(fields)) if (v && !isDate(v)) throw new HttpError(400, 'Please check the date: ' + k);
  // Which details this qualification asks for (set per qualification in the Control Centre)
  const F = effectiveFields({ wwccState: type.wwcc_state, expiryType: rule.type, approvedProviders: parseJSON(type.approved_providers, null) }, parseJSON(type.fields, null));
  // An approval email before the card arrives gives its date instead of an expiry
  if (F.expiryDate === 'required' && !fields.expiry_date && !(type.allows_provisional && fields.issue_date)) throw new HttpError(400, type.wwcc_state ? 'Please enter the expiry date on your card' : 'Please enter the expiry date');
  if (F.issueDate === 'required' && !fields.issue_date) throw new HttpError(400, 'Please enter the date you obtained it');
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
  const ww = wwccWords(type.wwcc_state);
  if (F.number === 'required' && !licence) throw new HttpError(400, type.wwcc_state ? `Please enter your ${ww.number.toLowerCase()}` : 'Please enter the certificate number');
  // NSW: digital check only. Numbers start WWC (cleared) or APP (applied); a cleared number ends in E (paid and unpaid) or V (unpaid only)
  const nswFromNumber = type.wwcc_state === 'NSW' ? nswClearanceFromNumber(licence) : null;
  if (type.wwcc_state === 'NSW' && licence && !/^(WWC|APP)\d{5,}[EV]?$/i.test(licence.replace(/\s/g, ''))) throw new HttpError(400, 'NSW check numbers start with WWC (or APP while your application is being processed), like WWC0123456E');
  // VIC: a card number like 234567A-01; while applying, an application number is accepted
  if (type.wwcc_state === 'VIC' && licence && !vicCardOk(licence) && !/^Applied/.test(note || '')) throw new HttpError(400, 'A Victorian card number looks like 234567A-01 (top right of your card). Still waiting for your card? Tick that you’ve applied and use your application number.');
  if (type.wwcc_state === 'TAS' && licence && !tasRegOk(licence)) throw new HttpError(400, 'A Tasmanian RWVP registration number is the number after “Registration No.” on your card: digits only, like 060623279');
  if (type.wwcc_state === 'SA' && licence && !saSrn(licence)) throw new HttpError(400, 'An SA Screening Reference Number (SRN) has 8 digits, like SRN 1162-5472. It’s on your outcome email.');
  if (type.wwcc_state === 'WA' && licence && !ntNoticeOk(licence)) throw new HttpError(400, 'A WA WWC Card notice number is the number after “Notice number” on your card: digits only, like 123456');
  if (type.wwcc_state === 'NT' && licence && !ntNoticeOk(licence)) throw new HttpError(400, 'An NT Ochre Card notice number is the number printed after “Notice number” on your card: digits only, like 133429');
  if (type.wwcc_state === 'ACT' && licence && !actRegistrationOk(licence)) throw new HttpError(400, 'An ACT WWVP registration number is the number on your card under “Registration No.”: digits only, like 75776552');
  // QLD Blue Cards say P (paid) or V (volunteer); NSW checks are cleared for paid and unpaid work, or unpaid only. Unpaid-only can't count for paid work.
  let cardType = F.cardType !== 'hidden' && (['paid', 'volunteer'].includes(get('cardType')) || (type.wwcc_state === 'SA' && get('cardType') === 'student') || (type.wwcc_state === 'QLD' && get('cardType') === 'exemption')) ? get('cardType') : null;
  if (!cardType && nswFromNumber && F.cardType !== 'hidden') cardType = nswFromNumber;
  if (F.cardType === 'required' && !cardType && !(type.wwcc_state === 'NSW' && /^APP/i.test(licence || ''))) throw new HttpError(400, ww.choose);
  if (nswFromNumber && cardType && nswFromNumber !== cardType) throw new HttpError(400, `Your check number ends in ${nswFromNumber === 'paid' ? 'E, which means paid and unpaid work' : 'V, which means unpaid work only'}. Please choose that type of clearance, or check the number.`);
  // ACT: the registration type, and any conditions or restrictions for role-based or conditional ones
  const regType = type.wwcc_state === 'ACT' && ['general', 'role_based', 'conditional'].includes(get('registrationType')) ? get('registrationType') : null;
  const regConditions = regType && regType !== 'general' ? String(get('registrationConditions') || '').trim().slice(0, 500) || null : null;
  if (type.wwcc_state === 'ACT' && !regType) throw new HttpError(400, 'Please choose your registration type: it’s printed at the top of your card, e.g. General registration');
  if (regType && regType !== 'general' && !regConditions) throw new HttpError(400, `Please enter the ${regType === 'role_based' ? 'activities and employer your registration is restricted to' : 'conditions on your registration'}, as shown on your card or letter`);
  if (F.provider === 'required' && !get('provider')) throw new HttpError(400, 'Please choose the provider');
  if (PAID_WWCC.includes(type.id) && cardType === 'volunteer') throw new HttpError(400, ww.refuse);
  // Updating an earlier certificate of the same qualification
  let replacesId = null;
  if (get('replaces')) {
    const old = await first(db, "SELECT id, qual_type_id FROM qualification_records WHERE id = ? AND person_id = ? AND status != 'withdrawn'", get('replaces'), person.id);
    if (!old || old.qual_type_id !== type.id) throw new HttpError(400, 'That isn’t one of your certificates for this qualification');
    replacesId = old.id;
  }
  // What the automated assistant read from the photo, compared with what was entered, for the reviewer
  let autoRead = null;
  const readId = get('readId');
  if (readId) {
    const r = await first(db, "SELECT result FROM ai_reads WHERE id = ? AND person_id = ? AND created_at >= datetime('now', '-1 day')", readId, person.id);
    if (r) {
      const res = parseJSON(r.result, {});
      autoRead = JSON.stringify({ ...res, differences: compareWithEntered(res.fields || {}, { licenceNumber: licence, issueDate: fields.issue_date, expiryDate: fields.expiry_date, cardType }) });
    }
  }
  // Licence and card numbers are stored encrypted (the same number always encrypts the same way, so this check still works)
  const encLicence = licence ? await encField(env, (type.wwcc_state === 'SA' ? `SRN ${saSrn(licence)}` : licence).slice(0, 40)) : null;
  // The same certificate added twice (a double tap, or added again by mistake)
  const twin = await first(db, `SELECT id FROM qualification_records WHERE person_id = ? AND qual_type_id = ? AND status NOT IN ('rejected','withdrawn')
    AND issue_date IS ? AND expiry_date IS ? AND licence_number IS ?`, person.id, type.id, fields.issue_date ?? null, fields.expiry_date ?? null, encLicence);
  if (twin) throw new HttpError(409, 'You’ve already added this certificate. Open it from My qualifications to see where it’s up to.');
  // Working with Children cards: the issuer is always that state's government (no training provider)
  const WWCC_ISSUER = { QLD: 'Queensland Government', NSW: 'NSW Government', VIC: 'Victorian Government', SA: 'South Australian Government', WA: 'WA Government', TAS: 'Tasmanian Government', ACT: 'ACT Government', NT: 'NT Government' };
  const provider = F.provider !== 'hidden' ? (get('provider') || '').slice(0, 120) || null : type.wwcc_state ? (WWCC_ISSUER[type.wwcc_state] || null) : null;
  await run(db, `INSERT INTO qualification_records (id, person_id, qual_type_id, licence_number, provider, issue_date, expiry_date, last_update_date, membership_expiry, status, review_note, auto_read, replaces_id, card_type, registration_type, registration_conditions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?)`,
    id, person.id, type.id, encLicence, provider,
    fields.issue_date, fields.expiry_date, fields.last_update_date, fields.membership_expiry, note ? 'Staff note: ' + note.slice(0, 500) : null, autoRead, replacesId, cardType, regType, regConditions);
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
// AUTH_MODE: "email" sends the link by email (needs Resend). "pilot" shows the link
// on screen, but only to addresses in PILOT_EMAILS or ADMIN_EMAILS. "dev" shows it
// to anyone and is for local testing only.
const emailList = (v) => String(v || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
const pilotEmails = (env) => new Set([...emailList(env.PILOT_EMAILS), ...emailList(env.ADMIN_EMAILS)]);
const isSecure = (url) => url.protocol === 'https:' || url.hostname === 'localhost';

// How many people (linked or invited) an organisation can have: the trial's limit, or a licence's
async function memberCap(db, org, acct) {
  if (acct.kind === 'trial') return { max: TRIAL_MEMBER_CAP, message: trialCapMessage() };
  if (acct.kind === 'active' && org.licence_id) {
    const k = await first(db, 'SELECT max_members FROM licence_keys WHERE id = ?', org.licence_id);
    if (k?.max_members) return { max: k.max_members, message: `Your licence covers up to ${k.max_members} people (linked or invited). Contact SportsVIA to add more.` };
  }
  return null;
}
const trialCapMessage = () => `The free trial covers up to ${TRIAL_MEMBER_CAP} people (linked or invited). Choose a plan to add more.`;

// After signing in, go back to the sign-up pages if that's where they came from (never anywhere else)
// Where to go after signing in: the sign-up pages, or an equipment QR code
// A date of birth: a real date, at least 10 and under 100 years ago
function checkDob(v) {
  const d = String(v || '').trim();
  if (!d) return null;
  if (!isDate(d)) throw new HttpError(400, 'Please check your date of birth');
  const age = (Date.now() - Date.parse(d + 'T00:00:00Z')) / (365.25 * 864e5);
  if (age < 10 || age >= 100) throw new HttpError(400, 'Please check your date of birth');
  return d;
}
const safeNext = (v) => (typeof v === 'string' && (/^\/start\/[\w\-/#?=&.%]*$/.test(v) || /^\/#\/q\/[A-Za-z0-9_-]{8,64}$/.test(v)) && !v.includes('//') ? v : null);

async function requestLogin(request, env, url) {
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'Please enter a valid email address');
  if (email.endsWith('@demo.sportsvia.invalid')) throw new HttpError(400, 'That’s a made-up demo person, so they can’t sign in');
  // Limits: 5 links per email address per 15 minutes, 30 per network per hour
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) await limit(env.DB, `signin-ip:${ip}`, 30, 60, 'Too many sign-in requests from this network. Please try again in an hour.');
  await limit(env.DB, `signin:${email}`, 5, 15, 'Too many sign-in links for this email. Please wait 15 minutes, or use the most recent link.');
  // Pilot: the link is shown on screen, so only people on the list may sign in
  // ...or someone an organisation invited, signing in from their invite link
  const viaInvite = body.invite && await first(env.DB, "SELECT 1 AS x FROM memberships WHERE invite_token = ? AND email = ? AND status = 'invited'", String(body.invite), email);
  if (env.AUTH_MODE === 'pilot' && !viaInvite && !pilotEmails(env).has(email) && !(await first(env.DB, 'SELECT 1 AS x FROM pilot_emails WHERE email = ?', email))) {
    throw new HttpError(403, 'SportsVIA is in a private pilot. If you’ve been invited to test it, use the email address you gave us.');
  }
  const token = randomToken();
  const expires = new Date(Date.now() + LOGIN_TOKEN_MINUTES * 60e3).toISOString();
  await run(env.DB, 'INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)', await sha256(token), email, expires);
  const next = safeNext(body.next);
  const link = `${url.origin}/auth/verify?token=${encodeURIComponent(token)}${next ? `&next=${encodeURIComponent(next)}` : ''}`;

  // Sign-in emails are kept in the email history (Control Centre › People), without the link itself
  const who = await first(env.DB, 'SELECT id FROM people WHERE email = ?', email);
  const logSignIn = (status, error, providerId) => run(env.DB, "INSERT INTO email_log (id, to_email, person_id, kind, subject, status, error, provider_id) VALUES (?, ?, ?, 'signin', 'Your SportsVIA sign-in link', ?, ?, ?)",
    newId(), email, who?.id || null, status, error || null, providerId || null).catch(() => {});
  if (env.AUTH_MODE === 'dev' || env.AUTH_MODE === 'pilot') { await logSignIn('not_sent', 'Shown on screen (pilot mode)'); return json({ ok: true, devLink: link }); }

  if (!env.RESEND_API_KEY || !env.MAIL_FROM) { await logSignIn('failed', 'Email isn’t set up'); throw new HttpError(500, 'Email sign-in is not set up yet'); }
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
  if (!res.ok) { const why = await res.text(); console.error('Email send failed', res.status, why); await logSignIn('failed', `${res.status}: ${why.slice(0, 200)}`); throw new HttpError(502, 'We couldn’t send the email. Please try again.'); }
  await logSignIn('sent', null, (await res.json().catch(() => ({})))?.id);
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
  if (!person) { const moved = await first(db, 'SELECT value FROM sv_settings WHERE key = ?', `merged_email:${String(row.email).toLowerCase()}`); if (moved) person = await first(db, 'SELECT * FROM people WHERE id = ? AND closed_at IS NULL', moved.value); }
  if (!person) {
    const id = newId();
    await run(db, "INSERT INTO people (id, public_id, email, given_name, family_name) VALUES (?, ?, ?, '', '')", id, await uniquePublicId(db), row.email);
    person = await first(db, 'SELECT * FROM people WHERE id = ?', id);
    await audit(db, id, 'account_created', 'person', id);
  }
  // Invitations sent before they had an account: link them, and put each in their notifications
  const waiting = await all(db, `SELECT m.id, o.name FROM memberships m JOIN organisations o ON o.id = m.org_id
    WHERE m.person_id IS NULL AND m.email = ? AND m.status = 'invited'`, person.email);
  await run(db, 'UPDATE memberships SET person_id = ? WHERE person_id IS NULL AND email = ?', person.id, person.email);
  await notify(db, waiting.map((w) => ({ personId: person.id, kind: 'invite', title: `${w.name} wants to link with you`, body: 'Tap to review and accept.', link: '/#/orgs', tone: 'info' })));
  // SportsVIA team: owners from ADMIN_EMAILS, and staff added in the Control Centre before they had an account
  await grantOnSignIn(db, env, person);
  const session = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString();
  await run(db, 'INSERT INTO sessions (token_hash, person_id, expires_at) VALUES (?, ?, ?)', await sha256(session), person.id, expires);
  await audit(db, person.id, 'signed_in', 'person', person.id);
  return new Response(null, { status: 302, headers: {
    location: safeNext(url.searchParams.get('next')) || '/#/', 'set-cookie': cookie(SESSION_COOKIE, session, { maxAge: SESSION_DAYS * 86400, secure: isSecure(url) }),
  } });
}

async function currentPerson(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const p = await first(env.DB, `SELECT p.*, s.token_hash AS session_hash, s.mfa_at AS session_mfa_at FROM sessions s JOIN people p ON p.id = s.person_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    await sha256(token), new Date().toISOString());
  // SportsVIA admins can see everyone's documents, so their admin powers only switch on
  // after the second sign-in step (a code from an authenticator app) in this session.
  // The code is asked again once the last one is more than ADMIN_TWO_STEP_HOURS old (default 12).
  if (p) p.mfa_at_raw = p.session_mfa_at || null;
  if (p?.session_mfa_at) {
    const hours = Number(env.ADMIN_TWO_STEP_HOURS) || 2;
    const at = Date.parse(String(p.session_mfa_at).replace(' ', 'T') + (String(p.session_mfa_at).endsWith('Z') ? '' : 'Z'));
    if (!(at > Date.now() - hours * 3600e3)) p.session_mfa_at = null;
  }
  if (p?.is_platform_admin && !p.session_mfa_at && env.ADMIN_TWO_STEP !== "off") {
    if (!p.totp_enabled_at && !secretReady(env)) {
      // The server can't store an authenticator key (ID_SECRET missing or too short), so setup can't work.
      // Rather than lock every admin out, keep access and show a warning until it's fixed.
      p.two_step_problem = 'ID_SECRET';
    } else {
      p.is_platform_admin = 0;
      p.admin_step = p.totp_enabled_at ? 'verify' : 'setup';
    }
  }
  return p;
}

// A code an organisation gives itself or a location, business or club (letters, numbers, - _ . /)
const cleanCode = (v) => { const c = String(v || '').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9\-_./]/g, '').slice(0, 30); return c || null; };

// ------------------------------------------------------------------ Digital ID
// The QR holds  <publicId>.<minute>.<signature>. It is only accepted for the
// current and previous minute, so a screenshot stops working quickly.
async function idCode(env, publicId, window) {
  // Never sign with a missing or short secret: codes would be guessable
  if (!env.ID_SECRET || String(env.ID_SECRET).length < 20) throw new HttpError(500, 'The Digital ID isn’t set up yet (ID_SECRET is missing).');
  const sig = (await hmacHex(env.ID_SECRET, `${publicId}.${window}`)).slice(0, 16);
  return `${publicId.replace(/-/g, '')}.${window.toString(36)}.${sig}`;
}

// A 6-digit code shown under the QR code, for when it can't be scanned. Changes with the QR code (every minute).
async function idPin(env, publicId, window) {
  if (!env.ID_SECRET || String(env.ID_SECRET).length < 20) throw new HttpError(500, 'The Digital ID isn’t set up yet (ID_SECRET is missing).');
  return String(parseInt((await hmacHex(env.ID_SECRET, `pin|${publicId}|${window}`)).slice(0, 10), 16) % 1e6).padStart(6, '0');
}
async function verifyIdPage(request, env, url, code) {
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
  // Their photo, so whoever scans can see it's really them
  let photo = null;
  if (person.photo_key) {
    const obj = await env.DOCS.get(person.photo_key).catch(() => null);
    if (obj) { const b = new Uint8Array(await obj.arrayBuffer()); let bin = ''; for (let k = 0; k < b.length; k += 0x8000) bin += String.fromCharCode(...b.subarray(k, k + 0x8000)); photo = 'data:image/jpeg;base64,' + btoa(bin); }
  }
  // Role check: someone from an organisation scanning while signed in sees this person's
  // compliance for the roles at their organisation (and the part they look after).
  const viewer = await currentPerson(request, env).catch(() => null);
  const roleCheck = viewer ? await roleCheckFor(env.DB, viewer, person, s).catch(() => []) : [];
  await audit(env.DB, viewer?.id || null, 'id_scanned', 'person', person.id, roleCheck.length ? { roleCheck: roleCheck.map((r) => r.orgId) } : null);
  return html(renderVerifyPage({ kind: 'ok', summary: s, checkedAt: new Date(), roleCheck, photo }));
}

async function roleCheckFor(db, viewer, person, summary) {
  const links = await all(db, `SELECT u.org_id, u.role, u.unit_id, o.name FROM org_users u JOIN organisations o ON o.id = u.org_id WHERE u.person_id = ?`, viewer.id);
  const out = [];
  for (const l of links) {
    const org = summary.organisations.find((x) => x.orgId === l.org_id);
    if (!org) { out.push({ orgId: l.org_id, orgName: l.name, linked: false }); continue; }
    const units = await loadUnits(db, l.org_id);
    const scope = scopeFor({ unit_id: l.unit_id }, units);
    const roles = org.roles.filter((r) => !r.ended && unitInScope(scope, r.unitId));
    out.push({ orgId: l.org_id, orgName: org.orgName, logoUrl: org.logoUrl, linked: true, admin: ['owner', 'admin'].includes(l.role), overall: combineOverall(roles), roles });
  }
  return out;
}

// ------------------------------------------------------------------ memberships (staff side)
async function respondToMembership(env, person, id, action) {
  const db = env.DB;
  const mem = await first(db, 'SELECT * FROM memberships WHERE id = ? AND (person_id = ? OR (person_id IS NULL AND email = ?))', id, person.id, person.email);
  if (!mem) throw new HttpError(404, 'Not found');
  if (action === 'leave') {
    if (mem.status !== 'active') throw new HttpError(400, 'You are not linked to this organisation');
    await endMembership(db, mem, person.id);
    await run(db, 'UPDATE memberships SET left_ack_at = NULL, left_ack_by = NULL WHERE id = ?', mem.id);
    await audit(db, person.id, 'membership_left', 'membership', id, { orgId: mem.org_id });
    try { await tellOrgSomeoneLeft(env, { ...mem, ended_on: todayBrisbane() }, person); } catch (e) { console.error('leaver alert failed', e); }
    return json({ ok: true });
  }
  if (mem.status !== 'invited') throw new HttpError(400, 'This invitation has already been answered');
  if (action === 'accept' && person.data_notice_version !== DATA_NOTICE_VERSION) throw new HttpError(409, 'Please read and agree to the data notice first');
  if (action === 'decline') {
    await run(db, "UPDATE memberships SET status = 'declined', person_id = ?, responded_at = datetime('now') WHERE id = ?", person.id, id);
    await audit(db, person.id, 'invitation_declined', 'membership', id, { orgId: mem.org_id });
    return json({ ok: true });
  }
  await run(db, "UPDATE memberships SET status = 'active', person_id = ?, responded_at = datetime('now') WHERE id = ?", person.id, id);
  const acceptedOn = todayBrisbane();
  for (const { positionId, unitId, startDate, endDate } of proposals(mem)) {
    if (endDate && endDate <= acceptedOn) continue; // the role was only for a period that has already finished
    await addAppointment(db, { membership: { ...mem, person_id: person.id }, positionId, unitId,
      startDate: startDate && startDate > acceptedOn ? startDate : acceptedOn, endDate, assignedBy: mem.invited_by });
  }
  await audit(db, person.id, 'invitation_accepted', 'membership', id, { orgId: mem.org_id });
  await getReadyNow(env, [person.id]);
  return json({ ok: true });
}

async function endMembership(db, mem, actorId) {
  await run(db, "UPDATE memberships SET status = 'ended', ended_at = datetime('now'), ended_by = ? WHERE id = ?", actorId, mem.id);
  await run(db, 'UPDATE appointments SET end_date = ? WHERE membership_id = ? AND end_date IS NULL', todayBrisbane(), mem.id);
}

// As soon as someone is linked to a role that starts later, tell them what they need before day one
async function getReadyNow(env, personIds) {
  try { await runStartReminders(env, { personIds }); } catch (e) { console.error('start reminder failed', e); }
}

// Start and end dates for a role: a start date can be in the future (the role isn't counted until then);
// an end date must come after the start and can't be in the past.
function roleDates(body, today) {
  const startDate = body.startDate ? String(body.startDate) : today;
  const endDate = body.endDate ? String(body.endDate) : null;
  if (!isDate(startDate) || (endDate && !isDate(endDate))) throw new HttpError(400, 'Please enter valid dates');
  if (startDate > addDaysISO(today, 366)) throw new HttpError(400, 'A start date can be up to a year ahead');
  if (endDate && endDate <= startDate) throw new HttpError(400, 'The end date must be after the start date');
  if (endDate && endDate <= today) throw new HttpError(400, 'The end date must be in the future. To end a role today, use End role.');
  return { startDate, endDate };
}
function addDaysISO(d, n) { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

async function addAppointment(db, { membership, positionId, unitId = null, startDate, endDate = null, assignedBy }) {
  const pos = await first(db, 'SELECT id FROM positions WHERE id = ? AND org_id = ? AND active = 1', positionId, membership.org_id);
  if (!pos) throw new HttpError(400, 'Unknown position for this organisation');
  if (unitId && !(await first(db, 'SELECT id FROM org_units WHERE id = ? AND org_id = ? AND archived_at IS NULL', unitId, membership.org_id))) unitId = null;
  const dup = await first(db, 'SELECT id FROM appointments WHERE membership_id = ? AND position_id = ? AND unit_id IS ? AND end_date IS NULL', membership.id, positionId, unitId);
  if (dup) return dup.id;
  const id = newId();
  await run(db, 'INSERT INTO appointments (id, person_id, org_id, position_id, unit_id, start_date, end_date, membership_id, assigned_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, membership.person_id, membership.org_id, positionId, unitId, startDate, endDate || null, membership.id, assignedBy);
  return id;
}

// Who may see a qualification record (and its documents)?
// The owner, a SportsVIA verifier, or an organisation the person is actively
// linked to, and only if one of their roles there requires or desires it.
// Returns false, or how they can see it: 'owner', 'sportsvia', or the organisation's id.
async function canViewRecord(db, viewer, rec) {
  if (rec.person_id === viewer.id) return 'owner';
  if (viewer.is_platform_admin) { const pm = await permsOf(db, viewer); if (pm.includes('check') || pm.includes('customers')) return 'sportsvia'; }
  const mems = await all(db, `SELECT m.* FROM memberships m JOIN org_users u ON u.org_id = m.org_id AND u.person_id = ?
    WHERE m.person_id = ? AND m.status IN ('active','ended')`, viewer.id, rec.person_id);
  if (!mems.length) return false;
  const catalogue = await loadCatalogue(db);
  for (const m of mems) {
    if ((await orgAccessibleRecords(db, m.org_id, m, catalogue)).some((r) => r.id === rec.id)) return m.org_id;
  }
  return false;
}

// ------------------------------------------------------------------ organisation API
// Used by the organisation app. Roles: owner and admin manage members and
// roles; approver (and above) approves qualifications.
async function orgApi(request, env, person, orgId, p) {
  const db = env.DB;
  const origin = new URL(request.url).origin;
  const m = request.method;
  const org = await first(db, 'SELECT * FROM organisations WHERE id = ?', orgId);
  if (!org) throw new HttpError(404, 'Not found');
  let link = await first(db, 'SELECT role, unit_id FROM org_users WHERE org_id = ? AND person_id = ?', orgId, person.id);
  // SportsVIA staff can look at any organisation's portal to help it (read-only, and logged)
  const support = !link && !!person.is_platform_admin && (await permsOf(db, person)).includes('support');
  if (support) link = { role: 'support', unit_id: null };
  if (!link) throw new HttpError(403, 'Not allowed');
  // This organisation requires two-step sign-in for its portal (asked again every 12 hours)
  if (org.require_two_step && !support) {
    const at = person.mfa_at_raw ? Date.parse(String(person.mfa_at_raw).replace(' ', 'T') + (String(person.mfa_at_raw).endsWith('Z') ? '' : 'Z')) : 0;
    if (!person.totp_enabled_at) throw new HttpError(403, `${org.name} asks everyone using its portal to turn on two-step sign-in.`, { twoStep: 'setup' });
    if (!(at > Date.now() - (Number(env.ORG_TWO_STEP_HOURS) || 12) * 3600e3)) throw new HttpError(403, 'Enter the code from your authenticator app to open the organisation portal.', { twoStep: 'verify' });
  }
  if (support && m !== 'GET' && !['/reports', '/audit-report', '/spreadsheets', '/notifications/read'].includes(p)) {
    throw new HttpError(403, 'The SportsVIA support view is read-only. Ask the organisation to make this change, or give yourself access in the Control Centre.');
  }
  // Self-serve organisations: after the trial (without a plan) or after choosing to leave, the
  // portal is read-only so everything can still be seen and downloaded; once closed, it's shut.
  // Organisations set up by SportsVIA are 'unmanaged' and never limited here.
  const acct = accountState(org);
  if (acct.kind === 'closed' && !support) throw new HttpError(403, 'This organisation has closed its SportsVIA account.');
  // The organisation's support requests (owners, admins and approvers), even while read-only or deactivated
  if (p === '/support' || p.startsWith('/support/')) { const r = await customerSupportApi(request, env, person, p.slice(8), { orgId, role: link.role }); if (r) return r; }
  // Deactivated by SportsVIA: only the owner's data download stays open
  if (acct.kind === 'suspended' && !support && !(p === '/export' && m === 'GET')) {
    throw new HttpError(403, 'This organisation’s SportsVIA account has been deactivated. Please contact SportsVIA.');
  }
  if (acct.kind === 'read_only' && m !== 'GET' && !['/reports', '/audit-report', '/spreadsheets', '/notifications/read', '/id-check'].includes(p)) {
    throw new HttpError(403, acct.reason === 'leaving'
      ? 'Your organisation is leaving SportsVIA, so the portal is read-only. You can still view and download everything.'
      : acct.reason === 'plan_ended' ? 'Your plan has ended, so the portal is read-only. Contact SportsVIA to renew it.'
      : 'Your free trial has ended, so the portal is read-only. Choose a plan to keep going.');
  }
  // Role check without scanning: their SportsVIA ID and the 6-digit code on their Digital ID.
  // Gives back the same Digital ID page a scan opens. Limited, so codes can't be guessed.
  if (p === '/id-check' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const digits = String(b.publicId || '').toUpperCase().replace(/[^0-9]/g, '');
    const pin = String(b.pin || '').replace(/\D/g, '');
    if (digits.length !== 8) throw new HttpError(400, 'Enter their SportsVIA ID, like SV-1234-5678');
    if (pin.length !== 6) throw new HttpError(400, 'Enter the 6-digit code from their Digital ID');
    await limit(db, `id-pin:${person.id}`, 10, 10, 'Too many codes tried. Please wait 10 minutes, or scan their QR code instead.');
    const publicId = `SV-${digits.slice(0, 4)}-${digits.slice(4)}`;
    const who = await first(db, 'SELECT id FROM people WHERE public_id = ?', publicId);
    const nowWindow = Math.floor(Date.now() / ID_WINDOW_MS);
    let ok = null;
    if (who) for (const w of [nowWindow, nowWindow - 1]) if ((await idPin(env, publicId, w)) === pin) { ok = w; break; }
    if (ok === null) throw new HttpError(400, 'That ID and code don’t match. Codes change every minute, so ask them for the one showing now.');
    return json({ path: `/v/${await idCode(env, publicId, ok)}` });
  }
  // Opening the portal: who and what it is (and, for support, a record that SportsVIA looked)
  if (p === '/support-info' && m === 'GET') {
    if (support) await audit(db, person.id, 'support_view_opened', 'organisation', orgId, {});
    return json({ id: org.id, name: org.name, role: link.role, unitId: link.unit_id || null, scopeName: link.unit_id ? unitPath(await loadUnits(db, orgId), link.unit_id) : null, support, features: featuresOf(org), featurePlan: featurePlan(org), featureNeeds: featureNeeds(), ...brand(org), account: publicAccount(org) });
  }
  const canManage = ['owner', 'admin'].includes(link.role);
  const needManage = () => { if (!canManage) throw new HttpError(403, 'Only admins can do this'); };
  // Which part of the organisation this person looks after (null = all of it)
  const units = await loadUnits(db, orgId);
  const scope = scopeFor(link, units);
  const orgLevel = scope === null;
  const needOrgAdmin = () => { if (!canManage || !orgLevel) throw new HttpError(403, 'Only organisation admins can do this'); };
  const today = todayBrisbane();
  // Parts of the portal locked by plan
  const feats = featuresOf(org);
  const lockFor = (f) => { if (!feats[f]) { const need = planById(FEATURES[f].plan); throw new HttpError(403, `${FEATURES[f].name} ${FEATURES[f].name.includes(',') || FEATURES[f].name.endsWith('s') ? 'are' : 'is'} part of the ${need.name} plan`, { needsPlan: need.id, feature: f }); } };
  if (/^\/(equipment|inspections)(\/|$)/.test(p)) lockFor('equipment');
  if (/^\/documents(\/|$)/.test(p)) lockFor('documents');
  if (/^\/(forms|form-reports)(\/|$)/.test(p)) lockFor('forms');
  if (/^\/(contractors|contractor-requirements|contractor-items)(\/|$)/.test(p)) lockFor('contractors');
  // Site inspections: equipment, checklists and inspections
  { const r = await orgInspectionsApi({ request, env, person, orgId, p, canManage, scope, scopeUnitId: link.unit_id || null }); if (r) return r; }
  // Working with Children Check state steps and the exemptions register
  { const r = await orgWwccApi({ request, env, person, orgId, p, canManage, scope }); if (r) return r; }
  // Contractor compliance (Pro)
  { const r = await orgContractorsApi({ request, env, person, orgId, p, canManage, scope, link, org }); if (r) return r; }
  // Forms and the reports sent with them
  { const r = await orgFormsApi({ request, env, person, orgId, p, link, scope, org }); if (r) return r; }
  // Policies and documents for staff
  { const r = await orgDocumentsApi({ request, env, person, orgId, p, canManage, scope, scopeUnitId: link.unit_id }); if (r) return r; }
  // Memberships this person may see: anyone with a role in their part (former
  // members too, for records), or invited to a role there.
  let bcCache;
  const orgBlueCard = () => (bcCache ||= loadBlueCard(db, { orgId }));
  let scopeSetCache;
  const scopeSet = async () => {
    if (orgLevel) return null;
    if (scopeSetCache) return scopeSetCache;
    const ids = new Set();
    const rows = await all(db, `SELECT a.membership_id, a.unit_id, a.end_date, ms.status FROM appointments a JOIN memberships ms ON ms.id = a.membership_id WHERE a.org_id = ?`, orgId);
    for (const r of rows) if (unitInScope(scope, r.unit_id) && (r.status !== 'active' || !r.end_date || r.end_date > today)) ids.add(r.membership_id);
    for (const mem of await all(db, "SELECT id, proposed_positions FROM memberships WHERE org_id = ? AND status = 'invited'", orgId)) {
      if (proposals(mem).some((x) => unitInScope(scope, x.unitId))) ids.add(mem.id);
    }
    return (scopeSetCache = ids);
  };
  const memberAllowed = async (membershipId) => orgLevel || (await scopeSet()).has(membershipId);
  const needMember = async (membershipId) => { if (!(await memberAllowed(membershipId))) throw new HttpError(404, 'Not found'); };
  const activeUnit = (unitId) => !unitId || units.some((u) => u.id === unitId && !u.archived_at);
  const placeName = (unitId) => (unitId ? unitPath(units, unitId) : org.name);
  let match;

  if (p === '/positions' && m === 'GET') {
    const rows = await all(db, 'SELECT id FROM positions WHERE org_id = ? AND active = 1 ORDER BY department, name', orgId);
    return json(Object.values(await loadPositions(db, rows.map((r) => r.id))));
  }

  // Reports this organisation has produced lately (who and when)
  if (p === '/report-history' && m === 'GET') {
    const rows = await all(db, `SELECT a.action, a.at, a.detail, pe.given_name, pe.family_name, pe.is_platform_admin, (SELECT 1 FROM org_users u WHERE u.org_id = ?1 AND u.person_id = a.actor_id) AS member
      FROM audit_log a LEFT JOIN people pe ON pe.id = a.actor_id WHERE a.entity = 'organisation' AND a.entity_id = ?1 AND a.action IN ('report_generated', 'audit_report', 'spreadsheet_downloaded', 'wwcc_act_list', 'org_data_exported')
      ORDER BY a.id DESC LIMIT 10`, orgId);
    return json(rows.map((r) => {
      const d = parseJSON(r.detail, {}) || {};
      const kind = { audit_report: 'compliance', spreadsheet_downloaded: d.kind === 'expiring' ? 'expiring-sheet' : 'members-sheet', wwcc_act_list: 'act-list', org_data_exported: 'all-data' }[r.action] || 'evidence';
      return { kind, at: r.at, people: d.people ?? null, documents: d.documents ?? null, evidence: d.includeEvidence ?? null, contact: !!d.contact,
        by: !r.member && r.is_platform_admin ? 'SportsVIA support' : `${r.given_name || ''} ${r.family_name || ''}`.trim() || 'Someone' };
    }));
  }
  if (p === '/report-options' && m === 'GET') {
    const opts = await reportOptions(db, orgId);
    const inScope = await scopeSet();
    return json(inScope ? { ...opts, people: opts.people.filter((x) => inScope.has(x.membershipId)) } : opts);
  }

  // Downloads built in the browser (e.g. the invite links spreadsheet) are recorded here like every other download
  if (p === '/download-log' && m === 'POST') {
    const b = await request.json().catch(() => ({}));
    const what = String(b.what || '').trim().slice(0, 80);
    if (!what) throw new HttpError(400, 'Say what was downloaded');
    await audit(db, person.id, 'download', 'organisation', orgId, { what, rows: Number.isFinite(+b.rows) ? +b.rows : undefined });
    return json({ ok: true, note: downloadNote({ by: `${person.given_name || ''} ${person.family_name || ''}`.trim(), email: person.email, org: org.name }) });
  }
  if (p === '/reports' && m === 'POST') {
    const body = await request.json();
    const membershipIds = Array.isArray(body.membershipIds) ? body.membershipIds.slice(0, 2000) : [];
    const qualTypeIds = Array.isArray(body.qualTypeIds) ? body.qualTypeIds.slice(0, 100) : [];
    if (!membershipIds.length) throw new HttpError(400, 'Choose at least one person');
    if (!qualTypeIds.length) throw new HttpError(400, 'Choose at least one qualification');
    for (const id of membershipIds) if (!(await memberAllowed(id))) throw new HttpError(403, 'Some of those people aren’t in the part of the organisation you look after');
    let report;
    try {
      report = await buildReport(env, { org, generatedBy: `${person.given_name} ${person.family_name}`.trim() || person.email, membershipIds, qualTypeIds, includeEvidence: body.includeEvidence !== false });
    } catch (e) { if (e.status) throw new HttpError(e.status, e.message); throw e; }
    await audit(db, person.id, 'report_generated', 'organisation', orgId, { people: membershipIds.length, qualTypeIds, includeEvidence: body.includeEvidence !== false, rows: report.rows, documents: report.documents });
    const file = `${org.name} - ${report.title} - ${todayBrisbane()}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ');
    return new Response(report.bytes, { headers: {
      'content-type': 'application/pdf', 'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="${file.replace(/[^\x20-\x7e]/g, '-')}"; filename*=UTF-8''${encodeURIComponent(file)}`,
    } });
  }

  // Downloads that carry people's contact details: type CONFIRM, a fresh two-step code
  // (if the organisation requires two-step), and the owners are told.
  const sensitiveDownload = async (body, what) => {
    if (String(body.confirm || '').trim() !== 'CONFIRM') throw new HttpError(409, 'Type CONFIRM to download contact details', { needsConfirm: true });
    if (org.require_two_step && !support) {
      const at = person.mfa_at_raw ? Date.parse(String(person.mfa_at_raw).replace(' ', 'T') + (String(person.mfa_at_raw).endsWith('Z') ? '' : 'Z')) : 0;
      if (!(at > Date.now() - 10 * 60e3)) throw new HttpError(403, 'Enter the code from your authenticator app to download contact details.', { freshTwoStep: true });
    }
    const owners = (await all(db, "SELECT person_id FROM org_users WHERE org_id = ? AND role = 'owner'", orgId)).filter((o) => o.person_id !== person.id);
    const who = `${person.given_name || ''} ${person.family_name || ''}`.trim() || person.email;
    if (owners.length) await notify(db, owners.map((o) => ({ personId: o.person_id, audience: 'org', orgId, kind: 'data_download', link: '/org/#/reports', tone: 'warn',
      title: `${who} downloaded ${what}`, body: 'It includes people’s contact details. You can see every download in Report history.' })));
  };
  // Invite many people at once (e.g. from a spreadsheet). Each row: { email, name, positionIds, unitId }.
  // People already linked get the roles added straight away. Uses a fixed number of queries.
  if (p === '/invitations/bulk' && m === 'POST') {
    needManage();
    const body = await request.json();
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length) throw new HttpError(400, 'There’s no one to invite');
    if (rows.length > 500) throw new HttpError(400, 'Up to 500 people at a time, please');
    const positions = Object.fromEntries((await all(db, 'SELECT id, name FROM positions WHERE org_id = ? AND active = 1', orgId)).map((x) => [x.id, x]));
    const existing = Object.fromEntries((await all(db, "SELECT * FROM memberships WHERE org_id = ? AND status IN ('invited','active')", orgId)).map((x) => [x.email, x]));
    const emails = [...new Set(rows.map((r) => String(r.email || '').trim().toLowerCase()))].filter(Boolean);
    const people = {};
    for (let i = 0; i < emails.length; i += 90) {
      const c = emails.slice(i, i + 90);
      for (const x of await all(db, `SELECT id, email FROM people WHERE email IN (${c.map(() => '?').join(',')})`, ...c)) people[x.email] = x.id;
    }
    const heldNow = new Set((await all(db, `SELECT membership_id || '|' || position_id || '|' || ifnull(unit_id, '') AS k FROM appointments WHERE org_id = ? AND end_date IS NULL`, orgId)).map((x) => x.k));
    const results = [], stmts = [], emailsOut = [], seen = new Set();
    // During the free trial, only so many people can be invited or linked
    const cap = await memberCap(db, org, acct);
    let room = cap ? cap.max - (await trialHeadcount(db, orgId)) : Infinity;
    for (const [i, r] of rows.entries()) {
      const email = String(r.email || '').trim().toLowerCase();
      const name = String(r.name || '').trim().slice(0, 100) || null;
      const positionIds = [...new Set(Array.isArray(r.positionIds) ? r.positionIds : [])];
      const unitId = r.unitId || null;
      const fail = (reason) => results.push({ row: i, email, status: 'error', reason });
      let dates;
      try { dates = roleDates({ startDate: r.startDate || body.startDate, endDate: r.endDate || body.endDate }, today); } catch (e) { fail(e.message); continue; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail('Email address doesn’t look right'); continue; }
      if (seen.has(email)) { fail('Listed twice'); continue; }
      seen.add(email);
      if (!positionIds.length && !orgLevel) { fail('Choose at least one role'); continue; }
      if (positionIds.some((pid) => !positions[pid])) { fail('Unknown role'); continue; }
      if (!activeUnit(unitId)) { fail('Unknown place'); continue; }
      if (!unitInScope(scope, unitId)) { fail('Place is outside the part you look after'); continue; }
      const roleNames = positionIds.map((pid) => positions[pid].name + (unitId ? ` at ${unitPath(units, unitId)}` : ''));
      const mem = existing[email];
      if (mem?.status === 'invited') { results.push({ row: i, email, status: 'skipped', reason: 'Already invited' }); continue; }
      if (mem?.status === 'active') {
        const add = positionIds.filter((pid) => !heldNow.has(`${mem.id}|${pid}|${unitId || ''}`));
        if (!add.length) { results.push({ row: i, email, status: 'skipped', reason: 'Already has these roles' }); continue; }
        for (const pid of add) stmts.push(db.prepare('INSERT INTO appointments (id, person_id, org_id, position_id, unit_id, start_date, end_date, membership_id, assigned_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(newId(), mem.person_id, orgId, pid, unitId, dates.startDate, dates.endDate, mem.id, person.id));
        results.push({ row: i, email, status: 'added', reason: 'Already linked: roles added' });
        continue;
      }
      if (room <= 0) { fail(cap.message); continue; }
      room--;
      const id = newId();
      const inviteToken = randomToken(18);
      stmts.push(db.prepare("INSERT INTO memberships (id, org_id, person_id, email, status, proposed_positions, invited_by, invited_name, invite_token) VALUES (?, ?, ?, ?, 'invited', ?, ?, ?, ?)")
        .bind(id, orgId, people[email] || null, email, JSON.stringify(positionIds.map((positionId) => ({ positionId, unitId, ...dates }))), person.id, name, inviteToken));
      emailsOut.push(invitationEmail(env, { org, email, name, roles: roleNames, personId: people[email], sentBy: person.id, inviteToken, invitedBy: person.given_name }));
      results.push({ row: i, email, name, status: 'invited', inviteUrl: `${origin}/#/join?t=${inviteToken}` });
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    await sendEmails(env, emailsOut);
    const addedTo = results.filter((x) => x.status === 'added').map((x) => existing[x.email]?.person_id);
    if (addedTo.length) await getReadyNow(env, addedTo);
    const count = (st) => results.filter((x) => x.status === st).length;
    await audit(db, person.id, 'members_bulk_invited', 'organisation', orgId, { invited: count('invited'), added: count('added'), skipped: count('skipped'), errors: count('error') });
    return json({ invited: count('invited'), added: count('added'), skipped: count('skipped'), errors: count('error'), results, emailReady: emailReady(env) }, 201);
  }
  // The invite link for someone who hasn't accepted yet, to share by text or message
  if ((match = p.match(/^\/members\/([^/]+)\/invite-link$/)) && m === 'GET') {
    needManage();
    const mem = await first(db, "SELECT * FROM memberships WHERE id = ? AND org_id = ? AND status = 'invited'", match[1], orgId);
    if (!mem) throw new HttpError(404, 'This invitation has already been answered or cancelled');
    let token = mem.invite_token;
    if (!token) { token = randomToken(18); await run(db, 'UPDATE memberships SET invite_token = ? WHERE id = ?', token, mem.id); }
    return json({ url: `${origin}/#/join?t=${token}`, email: mem.email, name: mem.invited_name || null, accountExists: !!mem.person_id, emailReady: emailReady(env) });
  }
  if (p === '/invitations' && m === 'POST') {
    needManage();
    const body = await request.json();
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email address');
    const positionIds = Array.isArray(body.positionIds) ? body.positionIds : [];
    const valid = await loadPositions(db, positionIds);
    if (positionIds.some((id) => valid[id]?.orgId !== orgId)) throw new HttpError(400, 'Unknown position for this organisation');
    // Where the roles are held. Admins of a site, sport or club must choose a place inside their part.
    const unitId = body.unitId || null;
    if (!activeUnit(unitId)) throw new HttpError(400, 'Unknown place');
    if (!unitInScope(scope, unitId)) throw new HttpError(403, 'Choose a place inside the part of the organisation you look after');
    if (!orgLevel && !positionIds.length) throw new HttpError(400, 'Choose at least one role');
    const dates = roleDates(body, today);
    const existing = await first(db, "SELECT * FROM memberships WHERE org_id = ? AND email = ? AND status IN ('invited','active')", orgId, email);
    if (existing?.status === 'invited') throw new HttpError(409, 'This person has already been invited');
    if (existing?.status === 'active') {
      // Already linked to the organisation (e.g. works at another site): add the roles here
      if (!positionIds.length) throw new HttpError(409, 'This person is already linked');
      for (const positionId of positionIds) await addAppointment(db, { membership: existing, positionId, unitId, ...dates, assignedBy: person.id });
      await audit(db, person.id, 'role_assigned', 'membership', existing.id, { orgId, positionIds, unitId });
      await getReadyNow(env, [existing.person_id]);
      return json({ id: existing.id, added: true }, 201);
    }
    { const cap = await memberCap(db, org, acct); if (cap && (await trialHeadcount(db, orgId)) >= cap.max) throw new HttpError(403, cap.message); }
    const target = await first(db, 'SELECT id FROM people WHERE email = ?', email);
    const id = newId();
    const invitedName = String(body.name || '').trim().slice(0, 100) || null;
    const inviteToken = randomToken(18);
    await run(db, "INSERT INTO memberships (id, org_id, person_id, email, status, proposed_positions, invited_by, invited_name, invite_token) VALUES (?, ?, ?, ?, 'invited', ?, ?, ?, ?)",
      id, orgId, target?.id || null, email, JSON.stringify(positionIds.map((positionId) => ({ positionId, unitId, ...dates }))), person.id, invitedName, inviteToken);
    await audit(db, person.id, 'member_invited', 'membership', id, { orgId, email, unitId, ...dates });
    await sendEmails(env, [invitationEmail(env, { org, email, name: invitedName, personId: target?.id, sentBy: person.id, inviteToken, invitedBy: person.given_name,
      roles: positionIds.map((pid) => valid[pid].name + (unitId ? ` at ${unitPath(units, unitId)}` : '')) })]);
    return json({ id, inviteUrl: `${origin}/#/join?t=${inviteToken}`, accountExists: !!target, emailReady: emailReady(env) }, 201);
  }

  // Everyone in the organisation (or the admin's part) with their compliance for each role
  const buildMembersList = async () => {
    const inScope = await scopeSet();
    const mems = (await all(db, `SELECT m.*, pe.given_name, pe.family_name, pe.public_id, pe.phone, pe.date_of_birth FROM memberships m LEFT JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status IN ('invited','active') ORDER BY pe.family_name, m.email`, orgId)).filter((x) => !inScope || inScope.has(x.id));
    const catalogue = await loadCatalogue(db);
    const positionNames = Object.fromEntries((await all(db, 'SELECT id, name FROM positions WHERE org_id = ?', orgId)).map((x) => [x.id, x.name]));
    const bulk = await loadPeopleBulk(db, mems.filter((x) => x.status === 'active').map((x) => x.person_id), today);
    const out = [];
    for (const mem of mems) {
      const base = { membershipId: mem.id, status: mem.status, email: mem.email, name: (mem.person_id ? `${mem.given_name || ''} ${mem.family_name || ''}`.trim() : '') || mem.invited_name || null, publicId: mem.public_id, phone: mem.status === 'active' ? mem.phone : null, dateOfBirth: mem.status === 'active' ? mem.date_of_birth || null : null, since: mem.responded_at || null, invitedAt: mem.invited_at || null, inspections: mem.inspections_enabled !== 0 };
      if (mem.status !== 'active') {
        out.push({ ...base, invitedTo: proposals(mem).map((x) => ({ positionName: positionNames[x.positionId] || x.positionId, unitId: x.unitId, place: x.unitId ? unitPath(units, x.unitId) : null })) });
        continue;
      }
      const { records, appts, approvals } = bulk.get(mem.person_id);
      const ev = evaluateForOrg({ orgId, catalogue, records, approvals, appointments: appts, today , blueCard: await orgBlueCard() });
      const unitOf = Object.fromEntries(appts.map((a) => [a.id, a.unit_id || null]));
      // Admins of a site, sport or club only see roles held in their part
      const roles = ev.roles.filter((r) => unitInScope(scope, unitOf[r.appointmentId]))
        .map((r) => ({ ...r, unitId: unitOf[r.appointmentId], place: unitOf[r.appointmentId] ? unitPath(units, unitOf[r.appointmentId]) : null }));
      out.push({
        ...base, overall: orgLevel ? ev.overall : combineOverall(roles), roles,
        // Only what this organisation's roles require or find desirable
        records: records.filter((r) => ev.visible.has(r.qual_type_id)).map((r) => ({
          id: r.id, qualTypeId: r.qual_type_id, name: catalogue[r.qual_type_id]?.name, sportsviaStatus: r.status,
          orgDecision: ev.latest[r.id]?.decision || 'pending', issueDate: r.issue_date, expiryDate: r.expiry_date, source: r.source, kind: catalogue[r.qual_type_id]?.kind,
          provider: r.provider, licenceNumber: r.licence_number, validityCheckedAt: r.validity_checked_at || null, cardType: r.card_type || null,
          decidedAt: ev.latest[r.id]?.decided_at || null, decidedBy: ev.latest[r.id]?.decided_by || null,
          registrationType: r.registration_type || null, registrationConditions: r.registration_conditions || null,
        })),
      });
    }
    // Who approved each one (organisation side only; never shown in the person's passport)
    await fillNames(out.flatMap((x) => x.records || []), 'decidedBy');
    return out;
  };
  // A state's Working with Children register: who needs a check there, what they hold, and what you've done
  if (p === '/wwcc/register.csv' && m === 'GET') {
    const st = String(new URL(request.url).searchParams.get('state') || '').toUpperCase();
    if (!['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'].includes(st)) throw new HttpError(400, 'Choose a state');
    const members = (await buildMembersList()).filter((x) => x.status === 'active');
    const ov = await wwccOverview(db, { orgId, scope, today });
    const isW = (q) => [].concat(q.family || []).some((f) => /^wwcc/.test(f)) || /^wwcc/.test(q.qualTypeId || '');
    const ww = wwccWords(st);
    const head = st === 'VIC' ? ['Card or application number (first 8 characters)', 'Surname'] : [];
    const rows = [[...head, 'Name', 'Date of birth', 'Email', 'Roles', ww.number, ww.type || 'Type', 'Expiry', 'SportsVIA check', 'Your decision', 'Decided by', 'Decided on', 'State steps done', 'Exemption']];
    const dmyS = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
    for (const x of members) {
      const roles = x.roles.filter((r) => r.requirements.some((q) => q.level === 'mandatory' && isW(q) && q.placeState === st));
      if (!roles.length) continue;
      const rec = (x.records || []).filter((r) => /^wwcc_/.test(r.qualTypeId) && wwccStateOf(r.qualTypeId) === st).sort((a, b) => String(b.expiryDate || '').localeCompare(String(a.expiryDate || '')))[0];
      const pw = ov.people.find((y) => y.membershipId === x.membershipId);
      const ex = ov.exemptions.find((e) => e.membershipId === x.membershipId && e.active && (!e.state || e.state === st));
      const surname = (x.name || '').split(' ').slice(-1)[0];
      rows.push([...(st === 'VIC' ? [String(rec?.licenceNumber || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 8), surname] : []),
        x.name, dmyS(x.dateOfBirth), x.email, roles.map((r) => (r.place ? `${r.positionName} (${r.place})` : r.positionName)).join('; '),
        rec?.licenceNumber || '', rec?.cardType ? (ww[rec.cardType] || rec.cardType) : '', dmyS(rec?.expiryDate), rec ? rec.sportsviaStatus : 'Not added', rec ? rec.orgDecision : '',
        rec?.decidedBy || '', dmyS(rec?.decidedAt), (pw?.done || []).map((d) => `${d.word} ${dmyS(d.on)}`).join('; '), ex ? `${ex.reasonWord}${ex.endDate ? ` until ${dmyS(ex.endDate)}` : ''}` : '']);
    }
    const org = await first(db, 'SELECT name FROM organisations WHERE id = ?', orgId);
    await audit(db, person.id, 'wwcc_register_export', 'organisation', orgId, { state: st, people: rows.length - 1 });
    const cell = (v) => { const t = String(v ?? ''); const safe = /^[=+\-@]/.test(t) ? `'${t}` : t; return /[",\n']/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
    const note = downloadNote({ by: `${person.given_name || ''} ${person.family_name || ''}`.trim(), email: person.email, org: org?.name });
    return new Response('\ufeff' + [...note, ...rows].map((r) => r.map(cell).join(',')).join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="${(org?.name || 'Organisation').replace(/[^\w\s-]/g, '')} ${st} Working with Children register ${today}.csv"` } });
  }
  // Swaps person ids for names in place: [{ [key]: personId }] -> [{ [key]: 'Caitlin Weldon' }]
  async function fillNames(list, key) {
    const ids = [...new Set(list.map((x) => x[key]).filter(Boolean))];
    const names = ids.length ? Object.fromEntries((await all(db, `SELECT id, given_name, family_name FROM people WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids))
      .map((x) => [x.id, `${x.given_name || ''} ${x.family_name || ''}`.trim()])) : {};
    for (const x of list) if (x[key]) x[key] = names[x[key]] || 'a former admin';
  }
  if (p === '/members' && m === 'GET') {
    const list = await buildMembersList();
    // Today's compliance snapshot for the whole organisation (only from an organisation-level view)
    if (orgLevel) {
      const active = list.filter((x) => x.status === 'active' && (x.roles || []).some((r) => !r.ended));
      const ok = active.filter((x) => x.overall === 'cleared').length, soon = active.filter((x) => x.overall === 'cleared_due_soon').length;
      await run(db, 'INSERT INTO compliance_daily (org_id, day, members, compliant, due_soon) VALUES (?, ?, ?, ?, ?) ON CONFLICT(org_id, day) DO UPDATE SET members = excluded.members, compliant = excluded.compliant, due_soon = excluded.due_soon',
        orgId, today, active.length, ok, soon).catch(() => {});
    }
    return json(list);
  }
  // The last 12 weeks of daily compliance snapshots, for the Reports chart
  if (p === '/compliance-history' && m === 'GET') {
    if (!orgLevel) return json([]);
    const rows = await all(db, "SELECT day, members, compliant, due_soon FROM compliance_daily WHERE org_id = ? AND day >= date(?, '-84 days') ORDER BY day", orgId, today);
    return json(rows.map((r) => ({ day: r.day, members: r.members, compliant: r.compliant + r.due_soon, pct: r.members ? Math.round(((r.compliant + r.due_soon) / r.members) * 100) : null })));
  }
  // Spreadsheets of members or the expiry outlook. Made here so every download is logged.
  if (p === '/spreadsheets' && m === 'POST') {
    if (!['owner', 'admin', 'approver', 'support'].includes(link.role)) throw new HttpError(403, 'Only admins and approvers can download spreadsheets');
    await limit(db, `org-sheet:${orgId}:${person.id}`, 20, 60, 'That’s a lot of spreadsheets in the last hour. Please try again later.');
    const body = await request.json().catch(() => ({}));
    const kind = body.kind === 'expiring' ? 'expiring' : 'members';
    const contact = !!body.contact;
    if (contact && support) throw new HttpError(403, 'The SportsVIA support view can’t download contact details');
    if (contact) await sensitiveDownload(body, `a ${kind === 'expiring' ? 'expiry' : 'members'} spreadsheet`);
    const days = [30, 60, 90].includes(Number(body.days)) ? Number(body.days) : 90;
    const sheet = memberSpreadsheet(await buildMembersList(), { kind, contact, days, today });
    await audit(db, person.id, 'spreadsheet_downloaded', 'organisation', orgId, { kind, contact, days: kind === 'expiring' ? days : undefined, people: sheet.people, rows: sheet.rows.length - 1 });
    const file = `${org.name} ${kind === 'expiring' ? `expiring next ${days} days` : 'members'} ${today}.csv`.replace(/[\\/:*?"<>|]+/g, ' ');
    return new Response(toCsv([...downloadNote({ by: `${person.given_name || ''} ${person.family_name || ''}`.trim(), email: person.email, org: org.name }), ...sheet.rows]), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="${file.replace(/[^\x20-\x7e]/g, '-')}"; filename*=UTF-8''${encodeURIComponent(file)}` } });
  }

  // Not active: people who left or were removed (records kept 7 years), declined invitations,
  // and linked people with no current role
  if (p === '/members/inactive' && m === 'GET') {
    const inScope = await scopeSet();
    const mems = (await all(db, `SELECT m.id, m.status, m.email, m.invited_name, m.person_id, m.invited_at, m.responded_at, m.ended_at, m.ended_by, pe.given_name, pe.family_name, pe.public_id
      FROM memberships m LEFT JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status IN ('ended','declined') ORDER BY COALESCE(m.ended_at, m.responded_at, m.invited_at) DESC LIMIT 500`, orgId))
      .filter((x) => !inScope || inScope.has(x.id)).filter((x) => x.status !== 'ended' || retained(x.ended_at, today));
    const ids = mems.map((x) => x.id);
    const roles = ids.length ? await all(db, `SELECT a.membership_id, a.end_date, a.unit_id, po.name FROM appointments a JOIN positions po ON po.id = a.position_id
      WHERE a.org_id = ? AND a.membership_id IN (${ids.map(() => '?').join(',')}) ORDER BY a.start_date`, orgId, ...ids) : [];
    const name = (x) => (x.person_id ? `${x.given_name || ''} ${x.family_name || ''}`.trim() : '') || x.invited_name || null;
    // People who are linked, but none of their roles here are current
    const active = (await buildMembersList()).filter((x) => x.status === 'active' && !(x.roles || []).some((r) => !r.ended));
    return json({
      left: mems.filter((x) => x.status === 'ended').map((x) => {
        const mine = roles.filter((r) => r.membership_id === x.id && unitInScope(scope, r.unit_id));
        return { membershipId: x.id, name: name(x), email: x.email, publicId: x.public_id, endedAt: x.ended_at, how: x.ended_by && x.ended_by === x.person_id ? 'left' : 'removed',
          roles: [...new Set(mine.map((r) => r.name))], keptUntil: x.ended_at ? `${Number(x.ended_at.slice(0, 4)) + 7}${x.ended_at.slice(4, 10)}` : null };
      }),
      declined: mems.filter((x) => x.status === 'declined').map((x) => ({ membershipId: x.id, name: name(x), email: x.email, at: x.responded_at || x.invited_at })),
      noRole: active.map((x) => ({ membershipId: x.membershipId, name: x.name, email: x.email, publicId: x.publicId,
        lastRole: (x.roles || []).filter((r) => r.ended).map((r) => r.positionName).pop() || null })),
    });
  }

  // Download everything: compliance report, spreadsheets and evidence, in one .zip.
  // Used before leaving SportsVIA (and available any time to organisation admins).
  if (p === '/export' && m === 'GET') {
    needOrgAdmin();
    if (support) throw new HttpError(403, 'Only the organisation can download its data');
    if (link.role !== 'owner') throw new HttpError(403, 'Only the organisation’s owners can download all its data');
    await sensitiveDownload({ confirm: new URL(request.url).searchParams.get('confirm') }, 'all of the organisation’s data');
    await limit(db, `org-export:${orgId}`, 5, 60, 'Your data has been downloaded a few times in the last hour. Please try again later.');
    const members = await buildMembersList();
    const by = `${person.given_name || ''} ${person.family_name || ''}`.trim() || person.email;
    const note = downloadNote({ by, email: person.email, org: org.name });
    const csv = (rows) => '﻿' + [...note, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n';
    const word = { cleared: 'Compliant', cleared_due_soon: 'Compliant (renew soon)', not_cleared: 'Non-compliant', partly_cleared: 'Partly compliant', no_roles: 'No roles', starting: 'Starting soon' };
    const files = [
      { name: 'Compliance report.pdf', data: await buildComplianceReport({ org, scopeName: null, generatedBy: by, members, today }) },
      { name: 'Members.csv', data: csv([['Name', 'Email', 'SportsVIA ID', 'Status', 'Roles', 'Compliance', 'Linked since', 'Invited'],
        ...members.map((x) => [x.name, x.email, x.publicId, x.status === 'active' ? 'Linked' : 'Invited', (x.roles || x.invitedTo || []).map((r) => r.positionName + (r.place ? ` (${r.place})` : '')).join('; '),
          x.status === 'active' ? word[x.overall] || x.overall : '', x.since, x.invitedAt])]) },
      { name: 'Qualifications.csv', data: csv([['Name', 'Email', 'Qualification', 'Number', 'Provider', 'Date obtained', 'Expires', 'SportsVIA check', 'Your decision', 'Decided by', 'Decided on'],
        ...members.flatMap((x) => (x.records || []).map((r) => [x.name, x.email, r.name, r.licenceNumber, r.provider, r.issueDate, r.expiryDate, r.sportsviaStatus, r.orgDecision, r.decidedBy, r.decidedAt ? r.decidedAt.slice(0, 10) : ''])) ]) },
    ];
    // Evidence: the files behind each qualification above, in a folder per person
    const recordOwner = new Map(members.flatMap((x) => (x.records || []).map((r) => [r.id, { person: x.name || x.email, qual: r.name }])));
    const ids = [...recordOwner.keys()];
    let bytes = 0, skipped = 0;
    const used = new Set();
    for (let i = 0; i < ids.length; i += 90) {
      const chunk = ids.slice(i, i + 90);
      for (const d of await all(db, `SELECT record_id, filename, storage_key FROM documents WHERE record_id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) {
        if (bytes > 80 * 1024 * 1024) { skipped++; continue; } // keep the download within what the server can build
        const obj = await env.DOCS.get(d.storage_key);
        if (!obj) continue;
        const data = new Uint8Array(await obj.arrayBuffer());
        bytes += data.length;
        const o = recordOwner.get(d.record_id);
        const clean = (t) => String(t || '').replace(/[^\w .-]+/g, '_').trim().slice(0, 60) || 'file';
        let name = `Evidence/${clean(o.person)}/${clean(o.qual)} - ${clean(d.filename)}`;
        while (used.has(name)) name = name.replace(/(\.[^.]+)?$/, ' (2)$1');
        used.add(name);
        files.push({ name, data });
      }
    }
    files.unshift({ name: 'README.txt', data: [`${org.name}: SportsVIA data, downloaded ${today} by ${by}.`, '',
      'Compliance report.pdf  Everyone linked or invited, their roles and compliance.',
      'Members.csv            One row per person.',
      'Qualifications.csv     The qualifications your roles require or find desirable, with SportsVIA’s check and your decision.',
      'Evidence               The certificates behind those qualifications, a folder per person.', '',
      skipped ? `${skipped} evidence files were left out to keep this download a manageable size. Use Reports in the portal to download them.` : '',
      'Records of people who have already left are available in the portal under Reports while your portal is open.'].join('\n') });
    await audit(db, person.id, 'org_data_exported', 'organisation', orgId, { people: members.length, documents: files.length - 4, skipped });
    const file = `${org.name} - SportsVIA data - ${today}.zip`.replace(/[\\/:*?"<>|]+/g, ' ');
    return new Response(zip(files), { headers: { 'content-type': 'application/zip', 'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="${file.replace(/[^\x20-\x7e]/g, '-')}"; filename*=UTF-8''${encodeURIComponent(file)}` } });
  }

  if ((match = p.match(/^\/members\/([^/]+)\/roles$/)) && m === 'POST') {
    needManage();
    const mem = await first(db, "SELECT * FROM memberships WHERE id = ? AND org_id = ? AND status = 'active'", match[1], orgId);
    if (!mem) throw new HttpError(404, 'Not found');
    await needMember(mem.id);
    const body = await request.json();
    const unitId = body.unitId || null;
    if (!activeUnit(unitId)) throw new HttpError(400, 'Unknown place');
    if (!unitInScope(scope, unitId)) throw new HttpError(403, 'Choose a place inside the part of the organisation you look after');
    const dates = roleDates(body, todayBrisbane());
    const id = await addAppointment(db, { membership: mem, positionId: body.positionId, unitId, ...dates, assignedBy: person.id });
    await audit(db, person.id, 'role_assigned', 'appointment', id, { orgId, positionId: body.positionId, unitId, ...dates });
    await getReadyNow(env, [mem.person_id]);
    return json({ id }, 201);
  }

  // Change a role's start or end date. Once a role has started, its start date can't be moved into the
  // future (that would hide someone who is already working without what they need).
  if ((match = p.match(/^\/appointments\/([^/]+)\/dates$/)) && m === 'POST') {
    needManage();
    const appt = await first(db, 'SELECT * FROM appointments WHERE id = ? AND org_id = ?', match[1], orgId);
    if (!appt || !unitInScope(scope, appt.unit_id)) throw new HttpError(404, 'Not found');
    const t = todayBrisbane();
    if (appt.end_date && appt.end_date <= t) throw new HttpError(400, 'This role has already ended');
    const body = await request.json();
    const started = appt.start_date <= t;
    const want = { startDate: body.startDate === undefined ? appt.start_date : body.startDate, endDate: body.endDate === undefined ? appt.end_date : body.endDate };
    if (started && want.startDate !== appt.start_date) {
      if (want.startDate > t) throw new HttpError(400, 'This role has already started, so its start date can’t be moved later');
    }
    const startCheck = started ? { ...want, startDate: t } : want; // validate the end against today for roles already running
    roleDates(startCheck, t);
    if (!isDate(want.startDate)) throw new HttpError(400, 'Please enter valid dates');
    await run(db, 'UPDATE appointments SET start_date = ?, end_date = ? WHERE id = ?', want.startDate, want.endDate || null, appt.id);
    await audit(db, person.id, 'role_dates_changed', 'appointment', appt.id, { orgId, from: { startDate: appt.start_date, endDate: appt.end_date }, to: want });
    return json({ ok: true });
  }

  if ((match = p.match(/^\/appointments\/([^/]+)\/end$/)) && m === 'POST') {
    needManage();
    const appt = await first(db, 'SELECT unit_id FROM appointments WHERE id = ? AND org_id = ?', match[1], orgId);
    if (!appt || !unitInScope(scope, appt.unit_id)) throw new HttpError(404, 'Not found');
    const r = await run(db, 'UPDATE appointments SET end_date = ? WHERE id = ? AND org_id = ? AND end_date IS NULL', todayBrisbane(), match[1], orgId);
    if (!r.meta.changes) throw new HttpError(404, 'Not found');
    await audit(db, person.id, 'role_ended', 'appointment', match[1], { orgId });
    return json({ ok: true });
  }

  // People who unlinked themselves and haven't been acknowledged yet (shown under Requires attention)
  if (p === '/leavers' && m === 'GET') {
    const inScope = await scopeSet();
    const rows = (await all(db, `SELECT m.id, m.email, m.ended_at, pe.given_name, pe.family_name FROM memberships m JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status = 'ended' AND m.ended_by = m.person_id AND m.left_ack_at IS NULL ORDER BY m.ended_at DESC LIMIT 100`, orgId)).filter((x) => !inScope || inScope.has(x.id));
    const roles = rows.length ? await all(db, `SELECT a.membership_id, a.unit_id, po.name FROM appointments a JOIN positions po ON po.id = a.position_id
      WHERE a.org_id = ? AND a.membership_id IN (${rows.map(() => '?').join(',')})`, orgId, ...rows.map((x) => x.id)) : [];
    return json(rows.map((x) => ({ membershipId: x.id, name: `${x.given_name || ''} ${x.family_name || ''}`.trim() || x.email, endedAt: x.ended_at,
      roles: [...new Set(roles.filter((r) => r.membership_id === x.id && unitInScope(scope, r.unit_id)).map((r) => r.name))] })));
  }
  // Someone who has left or been removed: what they did here, and the records you reviewed (kept 7 years)
  if ((match = p.match(/^\/members\/([^/]+)\/former$/)) && m === 'GET') {
    const mem = await first(db, `SELECT m.*, pe.given_name, pe.family_name, pe.public_id, pe.date_of_birth FROM memberships m LEFT JOIN people pe ON pe.id = m.person_id
      WHERE m.id = ? AND m.org_id = ? AND m.status = 'ended'`, match[1], orgId);
    if (!mem) throw new HttpError(404, 'Not found');
    await needMember(mem.id);
    const kept = retained(mem.ended_at, today);
    const catalogue = await loadCatalogue(db);
    const recs = kept ? await orgAccessibleRecords(db, orgId, mem, catalogue, today) : [];
    const ids = recs.map((r) => r.id), inl = ids.map(() => '?').join(',');
    const docs = ids.length ? await all(db, `SELECT id, record_id, filename, content_type FROM documents WHERE record_id IN (${inl}) ORDER BY uploaded_at`, ...ids) : [];
    const decisions = ids.length ? await all(db, `SELECT ra.record_id, ra.decision, ra.note, ra.decided_at, pe.given_name, pe.family_name FROM record_approvals ra LEFT JOIN people pe ON pe.id = ra.decided_by
      WHERE ra.org_id = ? AND ra.record_id IN (${inl}) ORDER BY ra.decided_at`, orgId, ...ids) : [];
    const roles = await all(db, `SELECT a.unit_id, a.start_date, a.end_date, po.name FROM appointments a JOIN positions po ON po.id = a.position_id
      WHERE a.membership_id = ? AND a.org_id = ? ORDER BY a.start_date`, mem.id, orgId);
    const who = async (id) => { const x = id && await first(db, 'SELECT given_name, family_name FROM people WHERE id = ?', id); return x ? `${x.given_name || ''} ${x.family_name || ''}`.trim() : null; };
    return json({
      membershipId: mem.id, name: `${mem.given_name || ''} ${mem.family_name || ''}`.trim() || mem.invited_name || mem.email, email: mem.email, publicId: mem.public_id,
      dateOfBirth: mem.date_of_birth || null, since: mem.responded_at, endedAt: mem.ended_at, how: mem.ended_by && mem.ended_by === mem.person_id ? 'left' : 'removed',
      removedBy: mem.ended_by && mem.ended_by !== mem.person_id ? await who(mem.ended_by) : null,
      keptUntil: mem.ended_at ? `${Number(mem.ended_at.slice(0, 4)) + 7}${mem.ended_at.slice(4, 10)}` : null, kept,
      needsAck: mem.ended_by === mem.person_id && !mem.left_ack_at, ackAt: mem.left_ack_at, ackBy: await who(mem.left_ack_by), canAck: canManage,
      roles: roles.filter((r) => unitInScope(scope, r.unit_id)).map((r) => ({ positionName: r.name, place: r.unit_id ? unitPath(units, r.unit_id) : null, startDate: r.start_date, endDate: r.end_date })),
      records: recs.map((r) => {
        const last = decisions.filter((d) => d.record_id === r.id).pop();
        return { id: r.id, qualTypeId: r.qual_type_id, name: catalogue[r.qual_type_id]?.name || r.qual_type_id, licenceNumber: r.licence_number, provider: r.provider, issueDate: r.issue_date, expiryDate: r.expiry_date,
          sportsviaStatus: r.status, decision: last?.decision || null, decidedAt: last?.decided_at || null, decidedBy: last ? `${last.given_name || ''} ${last.family_name || ''}`.trim() : null,
          documents: docs.filter((d) => d.record_id === r.id).map((d) => ({ id: d.id, filename: d.filename, contentType: d.content_type })) };
      }),
    });
  }
  // Acknowledge that someone unlinked themselves (typed CONFIRM)
  if ((match = p.match(/^\/members\/([^/]+)\/acknowledge-left$/)) && m === 'POST') {
    needManage();
    const b = await request.json().catch(() => ({}));
    if (String(b.confirm || '').trim() !== 'CONFIRM') throw new HttpError(400, 'Type CONFIRM to acknowledge');
    const mem = await first(db, "SELECT * FROM memberships WHERE id = ? AND org_id = ? AND status = 'ended' AND ended_by = person_id", match[1], orgId);
    if (!mem) throw new HttpError(404, 'Not found');
    await needMember(mem.id);
    if (mem.left_ack_at) return json({ ok: true, already: true });
    await run(db, "UPDATE memberships SET left_ack_at = datetime('now'), left_ack_by = ? WHERE id = ?", person.id, mem.id);
    await run(db, "UPDATE notifications SET read_at = COALESCE(read_at, datetime('now')) WHERE audience = 'org' AND org_id = ? AND kind = 'member_left' AND link LIKE ?", orgId, `%left=${mem.id}`);
    await audit(db, person.id, 'member_left_acknowledged', 'membership', mem.id, { orgId });
    return json({ ok: true });
  }
  if ((match = p.match(/^\/members\/([^/]+)\/end$/)) && m === 'POST') {
    needManage();
    const mem = await first(db, "SELECT * FROM memberships WHERE id = ? AND org_id = ? AND status IN ('invited','active')", match[1], orgId);
    if (!mem) throw new HttpError(404, 'Not found');
    await needMember(mem.id);
    // Removing someone from the whole organisation is for organisation admins; others can cancel their own invitations
    if (mem.status === 'active') needOrgAdmin();
    await endMembership(db, mem, person.id);
    await run(db, "UPDATE memberships SET left_ack_at = datetime('now'), left_ack_by = ? WHERE id = ?", person.id, mem.id);
    await audit(db, person.id, 'membership_ended', 'membership', mem.id, { orgId });
    return json({ ok: true });
  }

  // ---- structure: sites, sports and clubs ----
  if ((p === '/units' || p === '/units/chart.pdf') && m === 'GET') {
    // Compliance for each part: people holding a role in it (or anything inside it)
    const inScope = await scopeSet();
    const mems = (await all(db, "SELECT id, person_id FROM memberships WHERE org_id = ? AND status = 'active'", orgId)).filter((x) => !inScope || inScope.has(x.id));
    const catalogue = await loadCatalogue(db);
    const bulk = await loadPeopleBulk(db, mems.map((x) => x.person_id), today);
    const placed = []; // { personId, unitId, status }
    for (const mem of mems) {
      const { records, appts, approvals } = bulk.get(mem.person_id);
      const ev = evaluateForOrg({ orgId, catalogue, records, approvals, appointments: appts, today , blueCard: await orgBlueCard() });
      const unitOf = Object.fromEntries(appts.map((a) => [a.id, a.unit_id || null]));
      // A role only waiting on SportsVIA's check (the organisation has approved everything) is counted separately
      for (const r of ev.roles) if (!r.ended && !r.upcoming) placed.push({ personId: mem.person_id, unitId: unitOf[r.appointmentId], positionName: r.positionName,
        status: r.status === 'not_cleared' && r.blocking.length && r.blocking.every((q) => q.result === 'pending' && q.pendingWith === 'sportsvia') ? 'with_sportsvia' : r.status });
    }
    const stats = (ids) => {
      const byPerson = {};
      for (const x of placed) if (ids === null ? true : ids.has(x.unitId)) (byPerson[x.personId] ||= []).push(x.status);
      const people = Object.values(byPerson);
      const non = people.filter((st) => st.includes('not_cleared')).length;
      const checking = people.filter((st) => !st.includes('not_cleared') && st.includes('with_sportsvia')).length;
      return { people: people.length, compliant: people.length - non - checking, nonCompliant: non, withSportsVIA: checking };
    };
    const team = await all(db, `SELECT u.person_id, u.role, u.unit_id, pe.given_name, pe.family_name, pe.email FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = ?`, orgId);
    const visible = units.filter((u) => orgLevel || scope.has(u.id));
    // The structure chart (PDF): the same tree, with the roles held directly in each part
    if (p === '/units/chart.pdf') {
      await audit(db, person.id, 'structure_chart', 'organisation', orgId, {});
      const rolesIn = (unitId) => { const c = {}; for (const x of placed) if (x.unitId === unitId) c[x.positionName] = (c[x.positionName] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
      const addr = (x) => { const a = addrOut(x); return a ? [a.street, [a.suburb, a.state, a.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null; };
      const pdf = await buildStructureChart({ org, generatedBy: `${person.given_name} ${person.family_name}`.trim(), address: addr(org),
        whole: orgLevel ? { ...stats(null), team: team.filter((t) => !t.unit_id).map(teamOut), rolesDirect: rolesIn(null) } : null,
        units: visible.map((u) => ({ id: u.id, parentId: orgLevel || u.id !== link.unit_id ? u.parent_id : null, kind: u.kind, name: u.name, archived: !!u.archived_at,
          where: addr(u), state: u.effective_state || org.address_state || null, ...stats(subtree(units, u.id)), team: team.filter((t) => t.unit_id === u.id).map(teamOut), roles: rolesIn(u.id) })) });
      await audit(db, person.id, 'structure_chart', 'organisation', orgId, { parts: visible.length });
      return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="Organisation structure ${todayBrisbane()}.pdf"` } });
    }
    return json({
      orgLevel, myUnitId: link.unit_id || null, canManage,
      me: person.id,
      whole: orgLevel ? { ...stats(null), team: team.filter((t) => !t.unit_id).map(teamOut) } : null,
      orgAddress: addrOut(org), orgState: org.address_state || null, orgCode: org.code || null, orgDetails: detailsOut(org), detailLists: detailLists(),
      units: visible.map((u) => ({ id: u.id, parentId: u.parent_id, kind: u.kind, name: u.name, region: u.region || null, code: u.code || null, archived: !!u.archived_at, path: unitPath(units, u.id),
        address: addrOut(u), state: u.effective_state || org.address_state || null, stateFrom: u.address_state ? 'own' : u.effective_state ? 'above' : org.address_state ? 'organisation' : null,
        ...stats(subtree(units, u.id)), team: team.filter((t) => t.unit_id === u.id).map(teamOut) })),
    });
  }
  if (p === '/units' && m === 'POST') {
    needManage();
    const body = await request.json();
    const kind = body.kind, name = String(body.name || '').trim().slice(0, 80), parentId = body.parentId || null;
    if (!UNIT_KINDS[kind]) throw new HttpError(400, 'Choose a location, business or club');
    if (!name) throw new HttpError(400, 'Please give it a name');
    const parent = parentId ? units.find((u) => u.id === parentId && !u.archived_at) : null;
    if (parentId && !parent) throw new HttpError(400, 'Unknown place');
    if (!parent && kind !== 'site') throw new HttpError(400, `Choose the location this ${UNIT_KINDS[kind].toLowerCase()} is at`);
    if (!ALLOWED_PARENT[kind].includes(parent ? parent.kind : null)) throw new HttpError(400, `A ${UNIT_KINDS[kind].toLowerCase()} can’t go inside a ${parent ? UNIT_KINDS[parent.kind].toLowerCase() : 'organisation'}`);
    // Admins of a part can add things inside their part only
    if (!orgLevel && !(parentId && scope.has(parentId))) throw new HttpError(403, 'You can only add inside the part you look after');
    if (units.some((u) => (u.parent_id || null) === parentId && u.name.toLowerCase() === name.toLowerCase() && !u.archived_at)) throw new HttpError(409, 'There’s already one with that name here');
    const addr = cleanAddress(body.address) || {};
    if (addr.error) throw new HttpError(400, addr.error);
    const id = newId();
    const region = kind === 'site' ? String(body.region || '').trim().slice(0, 60) || null : null;
    const code = cleanCode(body.code);
    if (code && units.some((u) => (u.code || '').toLowerCase() === code.toLowerCase())) throw new HttpError(409, `The code ${code} is already used by another part of your organisation`);
    await run(db, 'INSERT INTO org_units (id, org_id, parent_id, kind, name, created_by, address_street, address_suburb, address_state, address_postcode, region, code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, orgId, parentId, kind, name, person.id, addr.street || null, addr.suburb || null, addr.state || null, addr.postcode || null, region, code);
    await recomputeStates(db, orgId);
    await audit(db, person.id, 'unit_created', 'org_unit', id, { orgId, kind, name, parentId });
    return json({ id }, 201);
  }
  // Who can change an existing part: organisation admins anything; location admins only the businesses and clubs
  // at their location; business and club admins can't change the structure.
  const canEditUnit = (u) => orgLevel || (canManage && link.unit_id && u.id !== link.unit_id && u.kind !== 'site' && unitInScope(scope, u.id)
    && units.find((x) => x.id === link.unit_id)?.kind === 'site');
  // What a change would touch: people with roles there (or inside it) and equipment
  const impactOf = async (u) => {
    const ids = [...subtree(units, u.id)];
    const q = ids.map(() => '?').join(',');
    const people = (await first(db, `SELECT count(DISTINCT ms.person_id) AS n FROM appointments a JOIN memberships ms ON ms.id = a.membership_id
      WHERE a.unit_id IN (${q}) AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)`, ...ids, today)).n;
    const equipment = (await first(db, `SELECT count(*) AS n FROM equipment WHERE unit_id IN (${q}) AND archived_at IS NULL`, ...ids)).n;
    return { people, equipment, inside: ids.length - 1 };
  };
  if ((match = p.match(/^\/units\/([^/]+)\/history$/)) && m === 'GET') {
    const u = units.find((x) => x.id === match[1]);
    if (!u || !unitInScope(scope, u.id)) throw new HttpError(404, 'Not found');
    const rows = await all(db, `SELECT a.action, a.detail, a.at, pe.given_name, pe.family_name, pe.email FROM audit_log a LEFT JOIN people pe ON pe.id = a.actor_id
      WHERE a.entity = 'org_unit' AND a.entity_id = ? ORDER BY a.id DESC LIMIT 30`, u.id);
    return json({ history: rows.map((r) => ({ action: r.action, detail: parseJSON(r.detail, {}), at: r.at, by: `${r.given_name || ''} ${r.family_name || ''}`.trim() || r.email || 'SportsVIA' })), impact: await impactOf(u) });
  }
  if ((match = p.match(/^\/units\/([^/]+)$/)) && m === 'PUT') {
    needManage();
    const u = units.find((x) => x.id === match[1]);
    if (!u || !unitInScope(scope, u.id)) throw new HttpError(404, 'Not found');
    if (!canEditUnit(u)) throw new HttpError(403, u.kind === 'site' ? 'Only organisation admins can change a location' : 'Only organisation admins, or the admins of the location it’s at, can change this');
    const body = await request.json();
    const name = body.name === undefined ? u.name : String(body.name || '').trim().slice(0, 80);
    if (!name) throw new HttpError(400, 'Please give it a name');
    const addr = body.address === undefined ? null : cleanAddress(body.address);
    if (addr?.error) throw new HttpError(400, addr.error);
    {
      const newParentId = body.parentId !== undefined && u.kind !== 'site' ? (body.parentId || null) : u.parent_id;
      const isMove = (newParentId || null) !== (u.parent_id || null);
      const parentState = newParentId ? units.find((x) => x.id === newParentId)?.effective_state : org.address_state;
      const ownState = addr ? addr.state : u.address_state;
      const toState = ownState || parentState || null, fromState = u.effective_state || null;
      // Big changes are confirmed by typing CONFIRM
      if ((isMove || toState !== fromState) && String(body.confirm || '').trim() !== 'CONFIRM') {
        const impact = await impactOf(u);
        if (impact.people || impact.equipment || toState !== fromState) {
          const to = isMove ? (newParentId ? unitPath(units, newParentId) : 'across the organisation') : null;
          throw new HttpError(409, body.confirm ? 'Type CONFIRM to make this change' : 'Check what this changes before saving', { needsConfirm: true, impact: { ...impact, fromState, toState, moveTo: to, from: u.parent_id ? unitPath(units, u.parent_id) : 'across the organisation' } });
        }
      }
    }
    if (addr) await run(db, 'UPDATE org_units SET name = ?, address_street = ?, address_suburb = ?, address_state = ?, address_postcode = ? WHERE id = ?', name, addr.street, addr.suburb, addr.state, addr.postcode, u.id);
    else await run(db, 'UPDATE org_units SET name = ? WHERE id = ?', name, u.id);
    if (body.region !== undefined && u.kind === 'site') await run(db, 'UPDATE org_units SET region = ? WHERE id = ?', String(body.region || '').trim().slice(0, 60) || null, u.id);
    if (body.code !== undefined) {
      const code = cleanCode(body.code);
      if (code && units.some((x) => x.id !== u.id && (x.code || '').toLowerCase() === code.toLowerCase())) throw new HttpError(409, `The code ${code} is already used by another part of your organisation`);
      await run(db, 'UPDATE org_units SET code = ? WHERE id = ?', code, u.id);
    }
    // Businesses and clubs belong to a location (or a business, for a club); they can move to another one
    let moved = false;
    if (body.parentId !== undefined && u.kind !== 'site' && (body.parentId || null) !== (u.parent_id || null)) {
      const pid = body.parentId || null;
      const parent = pid ? units.find((x) => x.id === pid && !x.archived_at) : null;
      if (pid && (!parent || !unitInScope(scope, pid))) throw new HttpError(404, 'That location isn’t available');
      if (!pid && !orgLevel) throw new HttpError(403, 'Only organisation admins can make it organisation-wide');
      if (!parent) throw new HttpError(400, `Choose the location this ${UNIT_KINDS[u.kind].toLowerCase()} is at`);
      if (!ALLOWED_PARENT[u.kind].includes(parent.kind)) throw new HttpError(400, `A ${UNIT_KINDS[u.kind].toLowerCase()} can’t go inside a ${UNIT_KINDS[parent.kind].toLowerCase()}`);
      if (pid && [...subtree(units, u.id)].includes(pid)) throw new HttpError(400, 'It can’t go inside itself');
      await run(db, 'UPDATE org_units SET parent_id = ? WHERE id = ?', pid, u.id);
      moved = true;
    }
    if (addr || moved) await recomputeStates(db, orgId);
    await audit(db, person.id, moved ? 'unit_moved' : 'unit_updated', 'org_unit', u.id, { orgId, name, ...(name !== u.name ? { from: u.name } : {}),
      ...(addr ? { state: addr.state } : {}), ...(moved ? { parentId: body.parentId || null, to: body.parentId ? unitPath(units, body.parentId) : 'across the organisation' } : {}),
      ...(body.code !== undefined ? { code: cleanCode(body.code) } : {}) });
    return json({ ok: true });
  }
  if ((match = p.match(/^\/units\/([^/]+)\/(archive|restore)$/)) && m === 'POST') {
    needManage();
    const u = units.find((x) => x.id === match[1]);
    if (!u || !unitInScope(scope, u.id) || (!orgLevel && u.id === link.unit_id)) throw new HttpError(404, 'Not found');
    if (!canEditUnit(u)) throw new HttpError(403, 'Only organisation admins can archive or restore this');
    if (match[2] === 'archive') {
      const ids = [...subtree(units, u.id)];
      const held = await first(db, `SELECT count(*) AS n FROM appointments a JOIN memberships ms ON ms.id = a.membership_id
        WHERE a.unit_id IN (${ids.map(() => '?').join(',')}) AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)`, ...ids, today);
      if (held.n) throw new HttpError(409, `${held.n} role${held.n === 1 ? ' is' : 's are'} still held here. End ${held.n === 1 ? 'it' : 'them'} or move people first.`);
      if (units.some((x) => x.parent_id === u.id && !x.archived_at)) throw new HttpError(409, 'Archive what’s inside it first');
    }
    await run(db, `UPDATE org_units SET archived_at = ${match[2] === 'archive' ? "datetime('now')" : 'NULL'} WHERE id = ?`, u.id);
    await audit(db, person.id, 'unit_' + match[2] + 'd', 'org_unit', u.id, { orgId });
    return json({ ok: true });
  }
  // ---- the organisation's own team: who runs which part ----
  if (p === '/team' && m === 'POST') {
    needManage();
    const body = await request.json();
    // Admins and approvers are chosen from the organisation's members (linked people)
    const chosen = body.membershipId ? await first(db, "SELECT person_id, email FROM memberships WHERE id = ? AND org_id = ? AND status = 'active'", String(body.membershipId), orgId) : null;
    const email = (chosen?.email || String(body.email || '')).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Choose one of your members');
    const unitId = body.unitId || null;
    if (!activeUnit(unitId)) throw new HttpError(400, 'Unknown place');
    if (!['owner', 'admin', 'approver'].includes(body.role)) throw new HttpError(400, 'Choose admin or approver');
    if (body.role === 'owner' && (link.role !== 'owner' || unitId)) throw new HttpError(403, 'Only an owner can add another owner, for the whole organisation');
    if (!orgLevel && !(unitId && scope.has(unitId))) throw new HttpError(403, 'You can only add people to the part you look after');
    let target = await first(db, 'SELECT id FROM people WHERE email = ?', email);
    if (!target) {
      const pid = newId();
      await run(db, "INSERT INTO people (id, public_id, email, given_name, family_name) VALUES (?, ?, ?, '', '')", pid, await uniquePublicId(db), email);
      target = { id: pid };
    }
    // Nobody can change their own access: it's too easy to lock yourself out (e.g. an owner
    // making themselves admin of one club). Another owner or admin has to do it.
    if (target.id === person.id) throw new HttpError(403, 'You can’t change your own access. Ask another owner or admin of the organisation to do it.');
    if (!(await first(db, "SELECT 1 AS x FROM memberships WHERE org_id = ? AND person_id = ? AND status = 'active'", orgId, target.id))) {
      throw new HttpError(400, 'Only members can be admins or approvers. Invite them first, and add them once they’ve accepted.');
    }
    const existing = await first(db, 'SELECT role, unit_id FROM org_users WHERE org_id = ? AND person_id = ?', orgId, target.id);
    if (existing && !unitInScope(scope, existing.unit_id)) throw new HttpError(409, 'This person already looks after another part of the organisation');
    if (existing?.role === 'owner') throw new HttpError(409, 'This person is an owner. Owners look after the whole organisation.');
    await run(db, 'INSERT INTO org_users (org_id, person_id, role, unit_id) VALUES (?, ?, ?, ?) ON CONFLICT(org_id, person_id) DO UPDATE SET role = excluded.role, unit_id = excluded.unit_id',
      orgId, target.id, body.role, unitId);
    await audit(db, person.id, 'team_set', 'organisation', orgId, { email, role: body.role, unitId });
    return json({ ok: true }, 201);
  }
  if ((match = p.match(/^\/team\/([^/]+)$/)) && m === 'DELETE') {
    needManage();
    const t = await first(db, 'SELECT role, unit_id FROM org_users WHERE org_id = ? AND person_id = ?', orgId, match[1]);
    if (!t || !unitInScope(scope, t.unit_id)) throw new HttpError(404, 'Not found');
    if (match[1] === person.id) throw new HttpError(403, 'You can’t remove your own access. Ask another owner or admin of the organisation to do it.');
    if (t.role === 'owner') {
      if (link.role !== 'owner') throw new HttpError(403, 'Only an owner can remove an owner');
      const owners = await first(db, "SELECT count(*) AS n FROM org_users WHERE org_id = ? AND role = 'owner'", orgId);
      if (owners.n <= 1) throw new HttpError(409, 'Every organisation needs at least one owner');
    }
    await run(db, 'DELETE FROM org_users WHERE org_id = ? AND person_id = ?', orgId, match[1]);
    await audit(db, person.id, 'team_removed', 'organisation', orgId, { personId: match[1] });
    return json({ ok: true });
  }

  // ---- branding ----
  if (p === '/settings' && m === 'GET') return json({ name: org.name, ...brand(org), canManage, orgLevel, address: addrOut(org), requireTwoStep: !!org.require_two_step, myTwoStep: !!person.totp_enabled_at });
  if (p === '/code' && m === 'POST') {
    needOrgAdmin();
    const code = cleanCode((await request.json()).code);
    await run(db, 'UPDATE organisations SET code = ? WHERE id = ?', code, orgId);
    await audit(db, person.id, 'org_code', 'organisation', orgId, { code });
    return json({ ok: true, code });
  }
  // Security: require two-step sign-in for everyone using this organisation's portal
  if (p === '/security' && m === 'POST') {
    needOrgAdmin();
    const body = await request.json();
    const on = !!body.requireTwoStep;
    if (on && !person.totp_enabled_at) throw new HttpError(409, 'Turn on two-step sign-in for yourself first, so you don’t lock yourself out.', { twoStep: 'setup' });
    await run(db, 'UPDATE organisations SET require_two_step = ? WHERE id = ?', on ? 1 : 0, orgId);
    await audit(db, person.id, on ? 'org_two_step_on' : 'org_two_step_off', 'organisation', orgId);
    return json({ ok: true });
  }
  // The organisation's main address (its state applies wherever a site, sport or club has no address)
  if (p === '/address' && m === 'POST') {
    needOrgAdmin();
    const addr = cleanAddress((await request.json()).address);
    if (!addr || addr.error) throw new HttpError(400, addr?.error || 'Enter the address');
    await run(db, 'UPDATE organisations SET address_street = ?, address_suburb = ?, address_state = ?, address_postcode = ? WHERE id = ?', addr.street, addr.suburb, addr.state, addr.postcode, orgId);
    await audit(db, person.id, 'org_address', 'organisation', orgId, { state: addr.state });
    return json({ ok: true });
  }
  // About the organisation: industry, contact email and number, size
  if (p === '/details' && m === 'POST') {
    needOrgAdmin();
    const b = await request.json().catch(() => ({}));
    const d = cleanOrgDetails({ industry: b.industry, contactEmail: b.contactEmail, contactPhone: b.contactPhone, teamSize: b.teamSize ?? '' });
    if (!Object.keys(d).length) throw new HttpError(400, 'Nothing to change');
    await run(db, `UPDATE organisations SET ${Object.keys(d).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(d), orgId);
    await audit(db, person.id, 'org_details', 'organisation', orgId, { industry: d.industry, teamSize: d.team_size });
    return json({ ok: true });
  }
  // Getting started checklist: finish it (hides it for every admin) or bring it back
  if (p === '/getting-started' && m === 'POST') {
    needOrgAdmin();
    const body = await request.json().catch(() => ({}));
    const done = body.done !== false;
    await run(db, `UPDATE organisations SET setup_done_at = ${done ? "datetime('now')" : 'NULL'} WHERE id = ?`, orgId);
    await audit(db, person.id, done ? 'setup_finished' : 'setup_reopened', 'organisation', orgId, {});
    return json({ ok: true, done });
  }

  if (p === '/settings' && m === 'POST') {
    needOrgAdmin();
    const body = await request.json();
    const accent = body.accent === null || body.accent === '' ? null : String(body.accent || '').toLowerCase();
    if (accent !== null && !ACCENTS.includes(accent)) throw new HttpError(400, 'Please choose one of the colours');
    await run(db, 'UPDATE organisations SET accent_color = ? WHERE id = ?', accent, orgId);
    await audit(db, person.id, 'org_branding', 'organisation', orgId, { accent });
    return json({ ok: true });
  }
  if (p === '/logo' && m === 'POST') {
    needOrgAdmin();
    const form = await request.formData();
    const f = form.get('logo');
    if (!f || typeof f === 'string') throw new HttpError(400, 'Please choose an image');
    if (f.size > 1024 * 1024) throw new HttpError(400, 'Logo must be under 1 MB');
    const bytes = new Uint8Array(await f.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type) throw new HttpError(400, 'Logo must be a PNG, JPEG or WebP image');
    const key = `orgs/${orgId}/logo`;
    await env.DOCS.put(key, bytes, { httpMetadata: { contentType: type } });
    await run(db, 'UPDATE organisations SET logo_key = ?, logo_type = ?, logo_version = logo_version + 1 WHERE id = ?', key, type, orgId);
    await audit(db, person.id, 'org_logo', 'organisation', orgId, {});
    return json({ ok: true });
  }
  if (p === '/logo' && m === 'DELETE') {
    needOrgAdmin();
    if (org.logo_key) await env.DOCS.delete(org.logo_key);
    await run(db, 'UPDATE organisations SET logo_key = NULL, logo_type = NULL, logo_version = logo_version + 1 WHERE id = ?', orgId);
    return json({ ok: true });
  }

  // ---- roles (positions) ----
  // Qualifications an organisation can use in its roles: the shared SportsVIA list plus
  // any SportsVIA has added for this organisation. Organisations can't create them.
  if (p === '/catalogue' && m === 'GET') {
    const cat = await loadCatalogue(db);
    return json(Object.values(cat).filter((t) => (!t.org_id || t.org_id === orgId) && !t.archived_at)
      .map((t) => ({ id: t.id, name: t.name, category: t.kind === 'training' ? 'Your staff training' : t.category, unitCode: t.unit_code, ownOrg: !!t.org_id, kind: t.kind,
        family: t.family || null, familyLabel: t.family_label || null, states: t.states || null }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)));
  }
  if (p === '/roles' && m === 'GET') {
    const rows = await all(db, `SELECT p.id, p.active, p.notes, p.updated_at, p.paid, p.with_children,
        (SELECT count(*) FROM appointments a JOIN memberships ms ON ms.id = a.membership_id
          WHERE a.position_id = p.id AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)) AS holders
      FROM positions p WHERE p.org_id = ? ORDER BY p.department, p.name`, todayBrisbane(), orgId);
    const pos = await loadPositions(db, rows.map((r) => r.id));
    return json(rows.map((r) => ({ ...pos[r.id], active: !!r.active, holders: r.holders, paid: r.paid || null, withChildren: r.with_children === null || r.with_children === undefined ? null : !!r.with_children, notes: parseJSON(r.notes, [])?.join('\n') || '', updatedAt: r.updated_at })));
  }
  if (p === '/roles' && m === 'POST') {
    needOrgAdmin();
    const role = await cleanRole(db, orgId, await request.json());
    const id = newId();
    try {
      await run(db, "INSERT INTO positions (id, org_id, department, name, notes, paid, with_children, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))",
        id, orgId, role.department, role.name, role.notes, role.paid, role.withChildren, person.id);
    } catch (e) { if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'You already have a role with this name'); throw e; }
    await saveRequirements(db, id, role.requirements);
    await audit(db, person.id, 'role_created', 'position', id, { orgId, name: role.name });
    return json({ id }, 201);
  }
  if ((match = p.match(/^\/roles\/([^/]+)$/)) && m === 'PUT') {
    needOrgAdmin();
    const pos = await first(db, 'SELECT * FROM positions WHERE id = ? AND org_id = ?', match[1], orgId);
    if (!pos) throw new HttpError(404, 'Not found');
    const role = await cleanRole(db, orgId, await request.json());
    try {
      await run(db, "UPDATE positions SET department = ?, name = ?, notes = ?, paid = ?, with_children = ?, updated_at = datetime('now') WHERE id = ?", role.department, role.name, role.notes, role.paid, role.withChildren, pos.id);
    } catch (e) { if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'You already have a role with this name'); throw e; }
    await saveRequirements(db, pos.id, role.requirements);
    await audit(db, person.id, 'role_updated', 'position', pos.id, { orgId, name: role.name, requirements: role.requirements.length });
    return json({ ok: true });
  }
  if ((match = p.match(/^\/roles\/([^/]+)\/(archive|restore)$/)) && m === 'POST') {
    needOrgAdmin();
    const pos = await first(db, 'SELECT * FROM positions WHERE id = ? AND org_id = ?', match[1], orgId);
    if (!pos) throw new HttpError(404, 'Not found');
    if (match[2] === 'archive') {
      const held = await first(db, `SELECT count(*) AS n FROM appointments a JOIN memberships ms ON ms.id = a.membership_id
        WHERE a.position_id = ? AND ms.status = 'active' AND (a.end_date IS NULL OR a.end_date > ?)`, pos.id, todayBrisbane());
      if (held.n) throw new HttpError(409, `${held.n} ${held.n === 1 ? 'person holds' : 'people hold'} this role. End it for them first.`);
    }
    await run(db, 'UPDATE positions SET active = ? WHERE id = ?', match[2] === 'archive' ? 0 : 1, pos.id);
    await audit(db, person.id, 'role_' + match[2] + 'd', 'position', pos.id, { orgId });
    return json({ ok: true });
  }

  // ---- staff training (created and recorded by the organisation) ----
  if (p === '/training' && m === 'GET') {
    const types = await all(db, "SELECT * FROM qualification_types WHERE org_id = ? AND kind = 'training' ORDER BY archived_at IS NOT NULL, name", orgId);
    const counts = types.length ? await all(db, `SELECT r.qual_type_id, count(DISTINCT r.person_id) AS n FROM qualification_records r
      JOIN memberships ms ON ms.person_id = r.person_id AND ms.org_id = ? AND ms.status = 'active'
      WHERE r.qual_type_id IN (${types.map(() => '?').join(',')}) AND r.status = 'verified' GROUP BY r.qual_type_id`, orgId, ...types.map((t) => t.id)) : [];
    const roles = await all(db, 'SELECT p.name, r.rule, r.level FROM position_requirements r JOIN positions p ON p.id = r.position_id WHERE p.org_id = ? AND p.active = 1', orgId);
    return json(types.map((t) => {
      const usedBy = roles.filter((r) => JSON.stringify(parseJSON(r.rule)).includes(`"${t.id}"`) || parseJSON(r.rule) === t.id).map((r) => ({ role: r.name, level: r.level }));
      return { id: t.id, name: t.name, description: t.evidence, validYears: parseJSON(t.expiry_rule, {}).years || null, archived: !!t.archived_at,
        completed: counts.find((c) => c.qual_type_id === t.id)?.n || 0, usedBy };
    }));
  }
  if (p === '/training' && m === 'POST') {
    needOrgAdmin();
    const t = cleanTraining(await request.json());
    if (await first(db, "SELECT 1 AS x FROM qualification_types WHERE org_id = ? AND kind = 'training' AND lower(name) = lower(?)", orgId, t.name)) throw new HttpError(409, 'You already have training with this name');
    const id = 'trn_' + newId().slice(0, 12);
    await run(db, `INSERT INTO qualification_types (id, org_id, name, category, expiry_rule, evidence, kind, created_by) VALUES (?, ?, ?, 'Staff training', ?, ?, 'training', ?)`,
      id, orgId, t.name, JSON.stringify(t.rule), t.description, person.id);
    await audit(db, person.id, 'training_created', 'qualification_type', id, { orgId, name: t.name });
    return json({ id }, 201);
  }
  if ((match = p.match(/^\/training\/([^/]+)$/)) && (m === 'PUT' || m === 'GET')) {
    const type = await first(db, "SELECT * FROM qualification_types WHERE id = ? AND org_id = ? AND kind = 'training'", match[1], orgId);
    if (!type) throw new HttpError(404, 'Not found');
    if (m === 'PUT') {
      needOrgAdmin();
      const t = cleanTraining(await request.json());
      if (await first(db, "SELECT 1 AS x FROM qualification_types WHERE org_id = ? AND kind = 'training' AND lower(name) = lower(?) AND id != ?", orgId, t.name, type.id)) throw new HttpError(409, 'You already have training with this name');
      await run(db, 'UPDATE qualification_types SET name = ?, evidence = ?, expiry_rule = ? WHERE id = ?', t.name, t.description, JSON.stringify(t.rule), type.id);
      await audit(db, person.id, 'training_updated', 'qualification_type', type.id, { orgId, name: t.name });
      return json({ ok: true });
    }
    // Everyone currently linked, with their latest completion and whether a role needs it
    const inScope = await scopeSet();
    const mems = (await all(db, `SELECT m.id AS membership_id, m.person_id, pe.given_name, pe.family_name, pe.email FROM memberships m JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status = 'active' ORDER BY pe.family_name, pe.given_name`, orgId)).filter((x) => !inScope || inScope.has(x.membership_id));
    const catalogue = await loadCatalogue(db);
    const bulk = await loadPeopleBulk(db, mems.map((x) => x.person_id), today);
    const people = [];
    for (const mem of mems) {
      const { records, appts } = bulk.get(mem.person_id);
      const mine = appts.filter((a) => a.org_id === orgId && unitInScope(scope, a.unit_id));
      const neededBy = mine.filter((a) => visibleQualTypes([a.position], catalogue).has(type.id)).map((a) => ({ role: a.position.name, level: a.position.requirements.find((q) => JSON.stringify(q.rule).includes(`"${type.id}"`))?.level || 'mandatory' }));
      const own = evaluatePerson({ catalogue, records: records.filter((r) => r.qual_type_id === type.id), appointments: [], today });
      const best = own.allRecords.filter((e) => e.record.status === 'verified').sort((a, b) => (b.record.issue_date || '').localeCompare(a.record.issue_date || ''))[0];
      people.push({ membershipId: mem.membership_id, name: `${mem.given_name} ${mem.family_name}`.trim(), email: mem.email,
        roles: mine.map((a) => a.unit_id ? `${a.position.name} (${unitPath(units, a.unit_id)})` : a.position.name), neededBy,
        latest: best ? { recordId: best.record.id, date: best.record.issue_date, expires: best.expires, state: best.state, note: best.record.review_note } : null });
    }
    return json({ id: type.id, name: type.name, description: type.evidence, validYears: parseJSON(type.expiry_rule, {}).years || null, archived: !!type.archived_at, people });
  }
  if ((match = p.match(/^\/training\/([^/]+)\/(archive|restore)$/)) && m === 'POST') {
    needOrgAdmin();
    const type = await first(db, "SELECT * FROM qualification_types WHERE id = ? AND org_id = ? AND kind = 'training'", match[1], orgId);
    if (!type) throw new HttpError(404, 'Not found');
    if (match[2] === 'archive') {
      const used = await all(db, 'SELECT p.name FROM position_requirements r JOIN positions p ON p.id = r.position_id WHERE p.org_id = ? AND p.active = 1 AND r.rule LIKE ?', orgId, `%"${type.id}"%`);
      if (used.length) throw new HttpError(409, `Remove it from these roles first: ${[...new Set(used.map((u) => u.name))].join(', ')}`);
    }
    await run(db, `UPDATE qualification_types SET archived_at = ${match[2] === 'archive' ? "datetime('now')" : 'NULL'} WHERE id = ?`, type.id);
    await audit(db, person.id, 'training_' + match[2] + 'd', 'qualification_type', type.id, { orgId });
    return json({ ok: true });
  }
  // Record completions, e.g. after an in-person session. Counts as checked: the organisation is the source.
  if ((match = p.match(/^\/training\/([^/]+)\/completions$/)) && m === 'POST') {
    needManage();
    const type = await first(db, "SELECT * FROM qualification_types WHERE id = ? AND org_id = ? AND kind = 'training' AND archived_at IS NULL", match[1], orgId);
    if (!type) throw new HttpError(404, 'Not found');
    const body = await request.json();
    const date = body.date;
    if (!isDate(date)) throw new HttpError(400, 'Please choose the date it was completed');
    if (date > todayBrisbane()) throw new HttpError(400, 'The completion date can’t be in the future');
    const ids = Array.isArray(body.membershipIds) ? [...new Set(body.membershipIds)].slice(0, 1000) : [];
    if (!ids.length) throw new HttpError(400, 'Choose at least one person');
    const note = String(body.note || '').trim().slice(0, 500) || null;
    const mems = await all(db, `SELECT id, person_id FROM memberships WHERE org_id = ? AND status = 'active' AND id IN (${ids.map(() => '?').join(',')})`, orgId, ...ids);
    if (mems.length !== ids.length) throw new HttpError(400, 'Some of those people aren’t linked to your organisation');
    for (const mem of mems) if (!(await memberAllowed(mem.id))) throw new HttpError(400, 'Some of those people aren’t in the part of the organisation you look after');
    const stmts = [];
    const created = [];
    for (const mem of mems) {
      const rid = newId();
      created.push(rid);
      stmts.push(db.prepare(`INSERT INTO qualification_records (id, person_id, qual_type_id, issue_date, status, review_note, reviewed_by, reviewed_at, source, recorded_by_org)
        VALUES (?, ?, ?, ?, 'verified', ?, ?, datetime('now'), 'organisation', ?)`).bind(rid, mem.person_id, type.id, date, note, person.id, orgId));
      stmts.push(db.prepare('INSERT INTO record_approvals (record_id, org_id, decision, note, decided_by) VALUES (?, ?, ?, ?, ?)').bind(rid, orgId, 'approved', note, person.id));
    }
    await db.batch(stmts);
    await audit(db, person.id, 'training_recorded', 'qualification_type', type.id, { orgId, people: mems.length, date });
    return json({ recorded: created.length }, 201);
  }
  // Undo a completion recorded by mistake
  if ((match = p.match(/^\/training-records\/([^/]+)\/remove$/)) && m === 'POST') {
    needManage();
    const rec = await first(db, "SELECT * FROM qualification_records WHERE id = ? AND source = 'organisation' AND recorded_by_org = ? AND status != 'withdrawn'", match[1], orgId);
    if (!rec) throw new HttpError(404, 'Not found');
    const recMem = await first(db, 'SELECT id FROM memberships WHERE org_id = ? AND person_id = ? ORDER BY invited_at DESC', orgId, rec.person_id);
    if (!recMem || !(await memberAllowed(recMem.id))) throw new HttpError(404, 'Not found');
    await run(db, "UPDATE qualification_records SET status = 'withdrawn', updated_at = datetime('now') WHERE id = ?", rec.id);
    await audit(db, person.id, 'training_record_removed', 'record', rec.id, { orgId });
    return json({ ok: true });
  }

  // ---- reminders ----
  // When organisation admins get a summary of expired qualifications
  if (p === '/notifications' && m === 'GET') {
    return json({ frequency: org.notify_frequency, weekday: org.notify_weekday, includeExpiring: !!org.notify_expiring, monthlyReport: !!org.monthly_report, emailReady: emailReady(env), canEdit: canManage && orgLevel });
  }
  // Monthly compliance report email on the 1st
  if (p === '/monthly-report' && m === 'POST') {
    needOrgAdmin();
    const body = await request.json();
    await run(db, 'UPDATE organisations SET monthly_report = ? WHERE id = ?', body.on ? 1 : 0, orgId);
    await audit(db, person.id, 'org_monthly_report', 'organisation', orgId, { on: !!body.on });
    return json({ ok: true });
  }
  // Compliance (audit) report as a PDF, recorded with who made it
  if (p === '/audit-report' && m === 'POST') {
    const members = await buildMembersList();
    const by = `${person.given_name || ''} ${person.family_name || ''}`.trim() || person.email;
    const scopeName = link.unit_id ? unitPath(units, link.unit_id) : null;
    const bytes = await buildComplianceReport({ org, scopeName, generatedBy: by, members, today });
    await audit(db, person.id, 'audit_report', 'organisation', orgId, { people: members.length });
    const file = `${org.name} - Compliance report - ${today}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ');
    return new Response(bytes, { headers: {
      'content-type': 'application/pdf', 'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="${file.replace(/[^\x20-\x7e]/g, '-')}"; filename*=UTF-8''${encodeURIComponent(file)}`,
    } });
  }
  if (p === '/notifications' && m === 'POST') {
    needOrgAdmin();
    const body = await request.json();
    if (!['daily', 'weekly', 'off'].includes(body.frequency)) throw new HttpError(400, 'Choose daily, weekly or off');
    const weekday = Number(body.weekday ?? 1);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new HttpError(400, 'Choose a day of the week');
    await run(db, 'UPDATE organisations SET notify_frequency = ?, notify_weekday = ?, notify_expiring = ? WHERE id = ?', body.frequency, weekday, body.includeExpiring ? 1 : 0, orgId);
    await audit(db, person.id, 'org_notifications', 'organisation', orgId, { frequency: body.frequency, weekday, includeExpiring: !!body.includeExpiring });
    return json({ ok: true });
  }
  // Site inspections switched on or off for people (one or many)
  if (p === '/members/inspections' && m === 'POST') {
    needManage();
    const body = await request.json().catch(() => ({}));
    const inScope = await scopeSet();
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter((id) => !inScope || inScope.has(id)).slice(0, 500);
    if (!ids.length) throw new HttpError(400, 'Choose people');
    await run(db, `UPDATE memberships SET inspections_enabled = ? WHERE org_id = ? AND id IN (${ids.map(() => '?').join(',')})`, body.enabled ? 1 : 0, orgId, ...ids);
    await audit(db, person.id, body.enabled ? 'inspections_on' : 'inspections_off', 'organisation', orgId, { count: ids.length });
    return json({ ok: true, count: ids.length });
  }
  // One person's compliance work here: equipment checks due and documents to read
  const workOne = p.match(/^\/members\/([^/]+)\/work$/);
  if (workOne && m === 'GET') {
    await needMember(workOne[1]);
    const mem = await first(db, 'SELECT id, person_id, inspections_enabled FROM memberships WHERE id = ? AND org_id = ?', workOne[1], orgId);
    if (!mem?.person_id) return json({ inspections: mem?.inspections_enabled !== 0, checks: [], documents: [], recent: [] });
    const [checks, documents, recent] = await Promise.all([
      checksFor(db, mem.person_id).then((l) => l.filter((c) => c.orgId === orgId)),
      documentsFor(db, mem.person_id).then((l) => l.filter((d) => d.orgId === orgId)),
      all(db, `SELECT i.id, i.submitted_at, i.flags, i.resolved_at, e.name FROM inspections i JOIN equipment e ON e.id = i.equipment_id WHERE i.org_id = ? AND i.person_id = ? ORDER BY i.submitted_at DESC LIMIT 10`, orgId, mem.person_id),
    ]);
    return json({ inspections: mem.inspections_enabled !== 0,
      checks: checks.map((c) => ({ id: c.id, name: c.name, due: c.due, done: c.done })),
      documents: documents.map((d) => ({ id: d.id, title: d.title, mustRead: d.mustRead, readAt: d.readAt })),
      recent: recent.map((r) => ({ id: r.id, name: r.name, at: r.submitted_at, flags: r.flags, resolved: !!r.resolved_at })) });
  }
  // "Send reminder": one person, or everyone who isn't compliant (in this admin's part)
  const remindOne = p.match(/^\/members\/([^/]+)\/remind$/);
  if ((remindOne || p === '/remind') && m === 'POST') {
    needManage();
    const one = remindOne ? remindOne[1] : null;
    if (one) await needMember(one);
    const inScope = await scopeSet();
    const mems = (await all(db, `SELECT m.id, m.person_id, pe.email, pe.given_name, pe.family_name FROM memberships m JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status = 'active' ${one ? 'AND m.id = ?' : ''}`, orgId, ...(one ? [one] : []))).filter((x) => !inScope || inScope.has(x.id));
    if (one && !mems.length) throw new HttpError(404, 'Not found');
    // At most one reminder a day from the organisation, so people aren't flooded
    const recent = new Set((await all(db, "SELECT person_id FROM email_log WHERE org_id = ? AND kind = 'manual' AND created_at >= datetime('now', '-1 day')", orgId)).map((r) => r.person_id));
    const catalogue = await loadCatalogue(db);
    const bulk = await loadPeopleBulk(db, mems.map((x) => x.person_id), today);
    const msgs = [], skipped = { recent: 0, upToDate: 0 };
    for (const mem of mems) {
      if (recent.has(mem.person_id)) { skipped.recent++; continue; }
      const { records, appts, approvals } = bulk.get(mem.person_id);
      // Only roles in this admin's part
      const mine = appts.filter((a) => a.org_id !== orgId || unitInScope(scope, a.unit_id || null));
      const ev = evaluateForOrg({ orgId, catalogue, records, approvals, appointments: mine, today , blueCard: await orgBlueCard() });
      const places = Object.fromEntries(mine.filter((a) => a.unit_id).map((a) => [a.id, unitPath(units, a.unit_id)]));
      const msg = manualReminder(env, { org, person: { id: mem.person_id, email: mem.email, given_name: mem.given_name }, ev, sentBy: person.id, places });
      if (msg) msgs.push(msg); else skipped.upToDate++;
    }
    if (one && skipped.recent) throw new HttpError(429, 'A reminder was already sent to them in the last 24 hours');
    if (one && skipped.upToDate) throw new HttpError(400, 'They’re up to date, so there’s nothing to remind them about');
    const sent = await sendEmails(env, msgs);
    await audit(db, person.id, 'reminders_sent', 'organisation', orgId, { count: sent.length });
    return json({ sent: sent.length, skipped, emailReady: emailReady(env) }, 201);
  }
  // History of reminder emails: automatic ones about this organisation's qualifications, and the organisation's own
  if (p === '/reminders' && m === 'GET') {
    const inScope = await scopeSet();
    const memId = new URL(request.url).searchParams.get('membershipId');
    if (memId) await needMember(memId);
    const mems = await all(db, `SELECT m.id, m.person_id, pe.given_name, pe.family_name, pe.email FROM memberships m JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status IN ('active','ended') ${memId ? 'AND m.id = ?' : ''}`, orgId, ...(memId ? [memId] : []));
    const byPerson = Object.fromEntries(mems.filter((x) => !inScope || inScope.has(x.id)).map((x) => [x.person_id, x]));
    const rows = await all(db, `SELECT l.*, s.given_name AS by_given, s.family_name AS by_family FROM email_log l LEFT JOIN people s ON s.id = l.sent_by
      WHERE (l.org_id = ? AND l.kind IN ('manual','start')) OR (l.kind = 'expiry' AND l.org_ids LIKE ?)
      ORDER BY l.created_at DESC LIMIT 300`, orgId, `%"${orgId}"%`);
    return json(rows.filter((r) => byPerson[r.person_id]).map((r) => {
      const who = byPerson[r.person_id];
      // Automatic reminders can cover several organisations: only show what this one can see
      const items = parseJSON(r.items, []).filter((i) => r.kind === 'manual' || r.kind === 'start' || (i.orgs || []).includes(orgId));
      return { id: r.id, membershipId: who.id, name: `${who.given_name} ${who.family_name}`.trim() || who.email, email: r.to_email, kind: r.kind,
        sentBy: r.sent_by ? `${r.by_given || ''} ${r.by_family || ''}`.trim() || 'an admin' : null, status: r.status, at: r.created_at,
        items: items.map((i) => ({ name: i.name, detail: i.detail })) };
    }));
  }

  // ---- role templates: starter roles an organisation can copy ----
  if (p === '/role-templates' && m === 'GET') {
    const cat = await loadCatalogue(db);
    const have = new Set((await all(db, 'SELECT lower(name) AS n FROM positions WHERE org_id = ?', orgId)).map((r) => r.n));
    const label = (rule) => ruleLabel(rule, cat);
    return json(ROLE_TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description,
      roles: t.roles.map((r) => ({ name: r.name, department: r.department, notes: r.notes, alreadyAdded: have.has(r.name.toLowerCase()),
        required: r.requirements.filter((q) => q.level === 'mandatory').map((q) => label(q.rule)).filter(Boolean),
        desirable: r.requirements.filter((q) => q.level === 'desired').map((q) => label(q.rule)).filter(Boolean) })) })));
  }
  if ((match = p.match(/^\/role-templates\/([^/]+)\/apply$/)) && m === 'POST') {
    needOrgAdmin();
    const t = ROLE_TEMPLATES.find((x) => x.id === match[1]);
    if (!t) throw new HttpError(404, 'Not found');
    const body = await request.json();
    const wanted = new Set(Array.isArray(body.roles) ? body.roles : t.roles.map((r) => r.name));
    const have = new Set((await all(db, 'SELECT lower(name) AS n FROM positions WHERE org_id = ?', orgId)).map((r) => r.n));
    const cat = await loadCatalogue(db);
    const created = [], skipped = [];
    for (const r of t.roles.filter((x) => wanted.has(x.name))) {
      if (have.has(r.name.toLowerCase())) { skipped.push(r.name); continue; }
      // Skip any qualification no longer on the SportsVIA list
      const requirements = r.requirements.filter((q) => typeof q.rule === 'string' ? cat[q.rule] : true);
      const role = await cleanRole(db, orgId, { name: r.name, department: r.department, notes: r.notes, requirements });
      const id = newId();
      await run(db, "INSERT INTO positions (id, org_id, department, name, notes, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))", id, orgId, role.department, role.name, role.notes, person.id);
      await saveRequirements(db, id, role.requirements);
      created.push(r.name);
    }
    await audit(db, person.id, 'roles_from_template', 'organisation', orgId, { template: t.id, created, skipped });
    return json({ created, skipped }, 201);
  }

  // ---- qualification requests to SportsVIA ----
  if (p === '/qualification-requests' && m === 'GET') {
    return json(await all(db, `SELECT q.id, q.name, q.details, q.status, q.response, q.created_at AS createdAt, q.resolved_at AS resolvedAt,
      pe.given_name || ' ' || pe.family_name AS requestedBy FROM qualification_requests q JOIN people pe ON pe.id = q.requested_by
      WHERE q.org_id = ? ORDER BY q.created_at DESC`, orgId));
  }
  if (p === '/qualification-requests' && m === 'POST') {
    needManage();
    const body = await request.json();
    const name = String(body.name || '').trim().slice(0, 120);
    const details = String(body.details || '').trim().slice(0, 1000);
    if (!name) throw new HttpError(400, 'Please give the qualification a name');
    const id = newId();
    await run(db, 'INSERT INTO qualification_requests (id, org_id, requested_by, name, details) VALUES (?, ?, ?, ?, ?)', id, orgId, person.id, name, details || null);
    await audit(db, person.id, 'qualification_requested', 'organisation', orgId, { name });
    return json({ id }, 201);
  }

  // Qualifications waiting for this organisation's approval, plus recent decisions.
  // Only the newest record of each type per person, and only types the person's roles here need.
  if (p === '/approvals' && m === 'GET') {
    const inScope = await scopeSet();
    const mems = (await all(db, `SELECT m.id AS membership_id, m.person_id, pe.given_name, pe.family_name, pe.email, pe.public_id, pe.date_of_birth
      FROM memberships m JOIN people pe ON pe.id = m.person_id WHERE m.org_id = ? AND m.status = 'active'`, orgId)).filter((x) => !inScope || inScope.has(x.membership_id));
    const catalogue = await loadCatalogue(db);
    const bulk = await loadPeopleBulk(db, mems.map((x) => x.person_id), today);
    const waiting = [], decided = [];
    for (const mem of mems) {
      const { records, appts, approvals } = bulk.get(mem.person_id);
      const ev = evaluateForOrg({ orgId, catalogue, records, approvals, appointments: appts, today , blueCard: await orgBlueCard() });
      const newest = {};
      for (const r of records) if (r.source !== 'organisation' && ['submitted', 'verified', 'provisional'].includes(r.status) && (!newest[r.qual_type_id] || r.created_at > newest[r.qual_type_id].created_at)) newest[r.qual_type_id] = r;
      // Dates come from the qualification itself, not from this organisation's decision
      const own = evaluatePerson({ catalogue, records, appointments: [], today });
      const stateOf = Object.fromEntries(own.allRecords.map((e) => [e.record.id, e]));
      for (const r of Object.values(newest)) {
        if (!ev.visible.has(r.qual_type_id)) continue;
        const qt = catalogue[r.qual_type_id];
        const neededBy = ev.roles.filter((role) => role.requirements.some((q) => q.qualTypeId === r.qual_type_id || q.options?.some((o) => o.qualTypeId === r.qual_type_id))).map((role) => role.positionName);
        const latest = ev.latest[r.id];
        const item = {
          recordId: r.id, membershipId: mem.membership_id, person: { name: `${mem.given_name} ${mem.family_name}`.trim(), email: mem.email, publicId: mem.public_id, dateOfBirth: qt?.wwcc_state === 'ACT' ? mem.date_of_birth || null : undefined },
          qualTypeId: r.qual_type_id, name: qt?.name || r.qual_type_id, unitCode: qt?.unit_code, evidence: qt?.evidence,
          provider: r.provider, licenceNumber: r.licence_number, cardType: r.card_type || null, wwccState: qt?.wwcc_state || null, registrationType: r.registration_type || null, registrationConditions: r.registration_conditions || null, issueDate: r.issue_date, expiryDate: r.expiry_date,
          lastUpdateDate: r.last_update_date, membershipExpiry: r.membership_expiry,
          sportsviaStatus: r.status, state: stateOf[r.id]?.state || null, expires: stateOf[r.id]?.expires || null,
          neededBy, submittedAt: r.created_at, documentCount: r.document_count,
          decision: latest ? { decision: latest.decision, note: latest.note, at: latest.decided_at } : null,
          blueCard: isBlueCard(qt) ? { linkedOn: (await orgBlueCard()).linked.get(`${orgId}|${mem.person_id}`) || null, validityCheckedAt: r.validity_checked_at || null } : null,
        };
        (latest ? decided : waiting).push(item);
      }
    }
    waiting.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
    decided.sort((a, b) => b.decision.at.localeCompare(a.decision.at));
    const ids = [...waiting, ...decided.slice(0, 50)].map((x) => x.recordId);
    const docs = ids.length ? await all(db, `SELECT id, record_id, filename, content_type FROM documents WHERE record_id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
    const withDocs = (x) => ({ ...x, documents: docs.filter((d) => d.record_id === x.recordId).map((d) => ({ id: d.id, filename: d.filename, contentType: d.content_type })) });
    return json({ waiting: waiting.map(withDocs), decided: decided.slice(0, 50).map(withDocs) });
  }

  if ((match = p.match(/^\/records\/([^/]+)\/approval$/)) && m === 'POST') {
    const rec = await first(db, 'SELECT * FROM qualification_records WHERE id = ?', match[1]);
    if (!rec || rec.status === 'withdrawn') throw new HttpError(404, 'Not found');
    const mem = await first(db, "SELECT id FROM memberships WHERE org_id = ? AND person_id = ? AND status = 'active'", orgId, rec.person_id);
    if (!mem) throw new HttpError(404, 'Not found');
    await needMember(mem.id);
    const appts = (await loadAppointments(db, rec.person_id)).filter((a) => a.org_id === orgId);
    if (!visibleQualTypes(appts.map((a) => a.position), await loadCatalogue(db)).has(rec.qual_type_id)) throw new HttpError(404, 'Not found');
    const body = await request.json();
    if (!['approved', 'rejected'].includes(body.decision)) throw new HttpError(400, 'Unknown decision');
    if (body.decision === 'rejected' && !String(body.note || '').trim()) throw new HttpError(400, 'Please say why so the person can fix it');
    await run(db, 'INSERT INTO record_approvals (record_id, org_id, decision, note, decided_by) VALUES (?, ?, ?, ?, ?)',
      rec.id, orgId, body.decision, body.note || null, person.id);
    await audit(db, person.id, 'org_' + body.decision, 'record', rec.id, { orgId, note: body.note || null });
    const qname = (await first(db, 'SELECT name FROM qualification_types WHERE id = ?', rec.qual_type_id))?.name || 'your qualification';
    await notify(db, [{ personId: rec.person_id, orgId, kind: 'org_decision', link: `/#/qual/${rec.id}`, tone: body.decision === 'approved' ? 'ok' : 'bad',
      title: body.decision === 'approved' ? `${org.name} approved your ${qname}` : `${org.name} didn’t approve your ${qname}`, body: body.decision === 'rejected' ? body.note : null }]);
    // QLD Blue Card: "I've linked them in the Blue Card portal" ticked when approving
    if (body.decision === 'approved' && body.blueCardLinked && isBlueCard((await loadCatalogue(db))[rec.qual_type_id])) {
      await linkBlueCard(mem.id, rec.person_id, isDate(body.linkedOn) ? body.linkedOn : today);
    }
    return json({ ok: true });
  }

  // ---- the bell in the organisation portal ----
  if (p === '/inbox' && m === 'GET') return json(await listNotifications(db, person.id, { audience: 'org', orgId }));
  if (p === '/inbox/read' && m === 'POST') { await markRead(db, person.id, { audience: 'org', orgId }); return json({ ok: true }); }

  // ---- QLD Blue Cards: linking in the Blue Card Services portal, and suspension/cancellation notices ----
  async function linkBlueCard(membershipId, personId, linkedOn) {
    if (linkedOn > today) throw new HttpError(400, 'The link date can’t be in the future');
    await run(db, `INSERT INTO bluecard_links (org_id, person_id, linked_on, linked_by) VALUES (?, ?, ?, ?)
      ON CONFLICT (org_id, person_id) DO UPDATE SET linked_on = excluded.linked_on, linked_by = excluded.linked_by, created_at = datetime('now'), unlinked_on = NULL, unlinked_by = NULL`,
      orgId, personId, linkedOn, person.id);
    await audit(db, person.id, 'bluecard_linked', 'membership', membershipId, { orgId, linkedOn });
  }
  const bcMember = async (membershipId) => {
    const mem = await first(db, `SELECT m.id, m.person_id, m.status, pe.given_name, pe.family_name, pe.email FROM memberships m JOIN people pe ON pe.id = m.person_id
      WHERE m.id = ? AND m.org_id = ?`, membershipId, orgId);
    if (!mem) throw new HttpError(404, 'Not found');
    await needMember(mem.id);
    return mem;
  };

  // Everyone whose roles here need a QLD Blue Card (or who holds one), with link status and notices
  if (p === '/bluecard' && m === 'GET') {
    const inScope = await scopeSet();
    const mems = (await all(db, `SELECT m.id, m.person_id, m.status, pe.given_name, pe.family_name, pe.email, pe.public_id FROM memberships m JOIN people pe ON pe.id = m.person_id
      WHERE m.org_id = ? AND m.status IN ('active','ended')`, orgId)).filter((x) => !inScope || inScope.has(x.id));
    const catalogue = await loadCatalogue(db);
    const bcTypes = new Set(Object.values(catalogue).filter(isBlueCard).map((t) => t.id));
    const active = mems.filter((x) => x.status === 'active');
    const bulk = await loadPeopleBulk(db, active.map((x) => x.person_id), today);
    const bc = await orgBlueCard();
    const links = Object.fromEntries((await all(db, 'SELECT person_id, linked_on, linked_by, unlinked_on FROM bluecard_links WHERE org_id = ?', orgId)).map((l) => [l.person_id, l]));
    await fillNames(Object.values(links), 'linked_by');
    const notices = await all(db, `SELECT n.*, r.given_name || ' ' || r.family_name AS reported_name FROM bluecard_notices n LEFT JOIN people r ON r.id = n.reported_by WHERE n.org_id = ? ORDER BY n.created_at DESC`, orgId);
    const people = [];
    for (const mem of active) {
      const { records, appts, approvals } = bulk.get(mem.person_id);
      const ev = evaluateForOrg({ orgId, catalogue, records, approvals, appointments: appts, today, blueCard: bc });
      const needs = ev.roles.filter((r) => !r.ended && r.requirements.some((q) => q.level === 'mandatory' && q.blueCard)).map((r) => r.positionName);
      const cards = records.filter((r) => bcTypes.has(r.qual_type_id) && !['withdrawn'].includes(r.status)).sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (!needs.length && !cards.length && !links[mem.person_id]) continue;
      const card = cards[0];
      const q = ev.roles.flatMap((r) => r.requirements).find((x) => x.blueCard);
      people.push({
        membershipId: mem.id, name: `${mem.given_name} ${mem.family_name}`.trim(), email: mem.email, publicId: mem.public_id, neededBy: [...new Set(needs)],
        card: card ? { recordId: card.id, number: card.licence_number, expiryDate: card.expiry_date, sportsviaStatus: card.status, approved: ev.latest[card.id]?.decision || null, type: catalogue[card.qual_type_id]?.name, validityCheckedAt: card.validity_checked_at || null } : null,
        result: q?.result || null, linkedOn: links[mem.person_id]?.unlinked_on ? null : links[mem.person_id]?.linked_on || null, linkedBy: links[mem.person_id]?.unlinked_on ? null : links[mem.person_id]?.linked_by || null,
        notice: notices.find((n) => n.person_id === mem.person_id && !n.cleared_at && !n.state) ? (({ id, kind, notice_date }) => ({ id, kind, noticeDate: notice_date }))(notices.find((n) => n.person_id === mem.person_id && !n.cleared_at && !n.state)) : null,
      });
    }
    // Former members still linked: remind to de-link
    const former = mems.filter((x) => x.status === 'ended' && links[x.person_id] && !links[x.person_id].unlinked_on)
      .map((x) => ({ membershipId: x.id, name: `${x.given_name} ${x.family_name}`.trim(), email: x.email, linkedOn: links[x.person_id].linked_on }));
    const names = Object.fromEntries(mems.map((x) => [x.person_id, `${x.given_name} ${x.family_name}`.trim()]));
    const memOf = Object.fromEntries(mems.filter((x) => x.status === 'active').map((x) => [x.person_id, x.id]));
    const openNotices = notices.filter((n) => !n.cleared_at && memOf[n.person_id]).map((n) => ({ id: n.id, membershipId: memOf[n.person_id], name: names[n.person_id], state: n.state || 'QLD', kind: n.kind, noticeDate: n.notice_date }));
    return json({
      openNotices,
      people: people.sort((a, b) => a.name.localeCompare(b.name)), former,
      history: notices.filter((n) => names[n.person_id]).map((n) => ({ id: n.id, name: names[n.person_id], state: n.state || 'QLD', kind: n.kind, noticeDate: n.notice_date, note: n.note, reportedBy: n.reported_name, at: n.created_at, clearedAt: n.cleared_at, clearNote: n.clear_note })),
    });
  }
  if ((match = p.match(/^\/bluecard\/([^/]+)\/link$/))) {
    needManage();
    const mem = await bcMember(match[1]);
    if (m === 'POST') {
      const body = await request.json().catch(() => ({}));
      await linkBlueCard(mem.id, mem.person_id, isDate(body.linkedOn) ? body.linkedOn : today);
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      const r = await run(db, 'UPDATE bluecard_links SET unlinked_on = ?, unlinked_by = ? WHERE org_id = ? AND person_id = ? AND unlinked_on IS NULL', today, person.id, orgId, mem.person_id);
      if (!r.meta.changes) throw new HttpError(404, 'They aren’t marked as linked');
      await audit(db, person.id, 'bluecard_delinked', 'membership', mem.id, { orgId });
      return json({ ok: true });
    }
  }
  if ((match = p.match(/^\/bluecard\/([^/]+)\/notice$/)) && m === 'POST') {
    needManage();
    const mem = await bcMember(match[1]);
    if (mem.status !== 'active') throw new HttpError(400, 'They no longer work with you');
    const body = await request.json();
    if (!['suspended', 'cancelled'].includes(body.kind)) throw new HttpError(400, 'Choose suspended or cancelled');
    if (!isDate(body.noticeDate) || body.noticeDate > today) throw new HttpError(400, 'Enter the date on the notice');
    // Which state's check the notice is about (Queensland unless another is given)
    const nState = ['NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'].includes(body.state) ? body.state : 'QLD';
    const isQld = nState === 'QLD';
    const open = await first(db, "SELECT id, kind FROM bluecard_notices WHERE org_id = ? AND person_id = ? AND COALESCE(state, 'QLD') = ? AND cleared_at IS NULL", orgId, mem.person_id, nState);
    if (open && !(open.kind === 'suspended' && body.kind === 'cancelled')) throw new HttpError(409, 'There’s already an open notice for them');
    const id = newId();
    const stmts = [];
    if (open) stmts.push(db.prepare("UPDATE bluecard_notices SET cleared_at = datetime('now'), cleared_by = ?, clear_note = 'Replaced by a cancellation' WHERE id = ?").bind(person.id, open.id));
    stmts.push(db.prepare('INSERT INTO bluecard_notices (id, org_id, person_id, kind, notice_date, note, reported_by, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, orgId, mem.person_id, body.kind, body.noticeDate, String(body.note || '').trim().slice(0, 500) || null, person.id, isQld ? null : nState));
    await db.batch(stmts);
    await audit(db, person.id, 'bluecard_notice', 'membership', mem.id, { orgId, kind: body.kind, noticeDate: body.noticeDate, state: nState });
    const card = isQld ? 'Blue Card' : `${nState} Working with Children Check`;
    // Alert now: this organisation's admins who look after them, and SportsVIA
    const memUnits = (await all(db, 'SELECT unit_id FROM appointments WHERE membership_id = ? AND (end_date IS NULL OR end_date > ?)', mem.id, today)).map((x) => x.unit_id);
    const team = await all(db, `SELECT u.unit_id, pe.id, pe.email, pe.given_name FROM org_users u JOIN people pe ON pe.id = u.person_id WHERE u.org_id = ? AND u.role IN ('owner','admin') AND pe.email != ''`, orgId);
    const who = team.filter((t) => !t.unit_id || memUnits.some((uid) => uid && subtree(units, t.unit_id).has(uid)));
    const admins = await all(db, "SELECT id, email, given_name FROM people WHERE is_platform_admin = 1 AND email != ''");
    for (const e of String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean)) if (!admins.some((a) => a.email === e)) admins.push({ id: null, email: e, given_name: '' });
    const name = `${mem.given_name} ${mem.family_name}`.trim();
    const word = body.kind === 'suspended' ? 'suspended' : 'cancelled';
    const msgs = [], seen = new Set();
    for (const [r, forSportsVIA] of [...who.map((x) => [x, false]), ...admins.map((x) => [x, true])]) {
      if (seen.has(r.email)) continue;
      seen.add(r.email);
      const { html, text } = emailLayout(env, {
        heading: `${card} ${word}: ${name}`,
        intro: forSportsVIA
          ? `${org.name} has recorded a notice: ${name}’s ${card} was ${word} on ${body.noticeDate.split('-').reverse().join('/')}. Please review their Blue Card record in SportsVIA.`
          : `${name}’s ${card} was ${word} (notice dated ${body.noticeDate.split('-').reverse().join('/')}), as recorded in SportsVIA by ${person.given_name || 'an admin'}. They must not do child-related work${body.kind === 'suspended' ? ' while the suspension is in place' : ''}. They now show as non-compliant for roles that need it.`,
        items: [], button: { label: forSportsVIA ? 'Open SportsVIA' : 'Open the organisation portal', path: forSportsVIA ? '/#/admin' : '/org/#/wwcc' },
        footer: 'This is confidential. Please don’t forward it.',
      });
      msgs.push({ to: r.email, personId: r.id || null, orgId, kind: 'bluecard', subject: `${card} ${word}: ${name} (${org.name})`, html, text, items: [{ name: `${card} ${word}` }], sentBy: person.id,
        notify: { audience: forSportsVIA ? 'sportsvia' : 'org', link: forSportsVIA ? '/#/admin' : '/org/#/wwcc', tone: 'bad', title: `${card} ${word}: ${name}`,
          body: forSportsVIA ? `Recorded by ${org.name}. Notice dated ${body.noticeDate.split('-').reverse().join('/')}.` : `Notice dated ${body.noticeDate.split('-').reverse().join('/')}. They must not do child-related work.` } });
    }
    await sendEmails(env, msgs);
    await notify(db, [{ personId: mem.person_id, orgId, kind: 'bluecard_holder', tone: 'bad', link: '/#/',
      title: `${org.name} recorded that your ${card} was ${word}`, body: `Notice dated ${body.noticeDate.split('-').reverse().join('/')}. You’ll show as non-compliant at ${org.name} for roles that need it. Contact them if this is wrong.` }]);
    return json({ id, alerted: msgs.length, emailReady: emailReady(env) }, 201);
  }
  if ((match = p.match(/^\/bluecard\/notices\/([^/]+)\/clear$/)) && m === 'POST') {
    needManage();
    const n = await first(db, 'SELECT n.*, m.id AS membership_id FROM bluecard_notices n JOIN memberships m ON m.person_id = n.person_id AND m.org_id = n.org_id WHERE n.id = ? AND n.org_id = ? AND n.cleared_at IS NULL', match[1], orgId);
    if (!n) throw new HttpError(404, 'Not found');
    await needMember(n.membership_id);
    const body = await request.json().catch(() => ({}));
    const reason = { ended: 'Suspension ended: card continued', error: 'Recorded in error' }[body.reason];
    if (!reason) throw new HttpError(400, 'Choose why');
    if (body.reason === 'ended' && n.kind !== 'suspended') throw new HttpError(400, 'A cancelled card doesn’t come back. They need to apply for a new one.');
    await run(db, "UPDATE bluecard_notices SET cleared_at = datetime('now'), cleared_by = ?, clear_note = ? WHERE id = ?", person.id, reason + (body.note ? `: ${String(body.note).slice(0, 300)}` : ''), n.id);
    await audit(db, person.id, 'bluecard_notice_cleared', 'membership', n.membership_id, { orgId, reason: body.reason });
    return json({ ok: true });
  }

  throw new HttpError(404, 'Not found');
}

// A qualification on the SportsVIA list, as edited by a SportsVIA admin.
// Expiry rules the editor can't express (e.g. endorsements tied to a licence) are kept as they are.
const WWCC_STATES = ['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'ACT', 'NT'];
// The Control Centre's queue settings (stored in sv_settings)
export const DEFAULT_REPLIES = [
  'No file is attached. Please upload a photo or PDF of your certificate.',
  'The photo is blurry or hard to read. Please upload a clearer photo.',
  'Part of the certificate is cut off. Please upload a photo showing the whole certificate.',
  'Please upload both the front and back of the card.',
  'The name doesn’t match your profile. Please check your name or upload the right certificate.',
  'This is a different qualification from the one selected. Please upload the right certificate.',
  'This certificate has expired. Please upload your current one.',
  'The dates entered don’t match the certificate. Please check them.',
  'The card number is missing or doesn’t match the card.',
  'The provider isn’t on the approved list for this qualification.',
  'We couldn’t confirm this card on the official checker. Please check it’s current.',
];
// Daily summary for the SportsVIA team (7am Brisbane): what's waiting, trials ending, new leads, anything that failed
export async function runStaffSummary(env, { force = false } = {}) {
  const db = env.DB, today = todayBrisbane();
  const st = await queueSettings(db);
  if (!st.dailySummary && !force) return null;
  if (!force && (await first(db, "SELECT value FROM sv_settings WHERE key = 'staff_summary_day'"))?.value === today) return null;
  const week = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
  const [queue, oldest, notices, support, trials, leads, readFails, mailFails, overdue] = await Promise.all([
    first(db, "SELECT count(*) AS n FROM qualification_records WHERE status = 'submitted'"),
    first(db, "SELECT min(created_at) AS at FROM qualification_records WHERE status = 'submitted'"),
    first(db, 'SELECT count(*) AS n FROM bluecard_notices WHERE cleared_at IS NULL'),
    first(db, "SELECT count(*) AS n FROM support_requests WHERE status IN ('open','in_progress')").catch(() => ({ n: 0 })),
    all(db, "SELECT name, trial_ends_at FROM organisations WHERE account_status = 'trial' AND trial_ends_at <= ? ORDER BY trial_ends_at LIMIT 12", week + 'T23:59:59Z'),
    all(db, "SELECT name, organisation, message FROM enquiries WHERE created_at >= datetime('now', '-1 day') ORDER BY created_at DESC LIMIT 12"),
    first(db, "SELECT count(*) AS n FROM ai_reads WHERE created_at >= datetime('now', '-1 day') AND result LIKE '%\"error\"%'"),
    first(db, "SELECT count(*) AS n FROM email_log WHERE created_at >= datetime('now', '-1 day') AND status = 'failed'"),
    first(db, "SELECT count(*) AS n FROM sv_invoices WHERE status = 'sent' AND due_on < ?", today).catch(() => ({ n: 0 })),
  ]);
  const waitDays = oldest?.at ? Math.max(0, Math.floor((Date.now() - Date.parse(oldest.at.replace(' ', 'T') + 'Z')) / 864e5)) : 0;
  const items = [
    { name: `${queue.n} upload${queue.n === 1 ? '' : 's'} waiting to be checked`, detail: queue.n ? `Oldest waiting ${waitDays ? `${waitDays} day${waitDays === 1 ? '' : 's'}` : 'less than a day'}` : 'All caught up' },
    ...(notices.n ? [{ name: `${notices.n} Blue Card notice${notices.n === 1 ? '' : 's'} open`, detail: 'Suspensions or cancellations to act on' }] : []),
    ...(support.n ? [{ name: `${support.n} support request${support.n === 1 ? '' : 's'} open`, detail: '' }] : []),
    ...(trials.length ? [{ name: `${trials.length} trial${trials.length === 1 ? '' : 's'} ending in the next 7 days`, detail: trials.map((t) => `${t.name} (${t.trial_ends_at.slice(8, 10)}/${t.trial_ends_at.slice(5, 7)})`).join(', ') }] : []),
    ...(leads.length ? [{ name: `${leads.length} new lead${leads.length === 1 ? '' : 's'} since yesterday`, detail: leads.map((l) => `${l.organisation || l.name}${/^Started a free trial sign-up/.test(l.message || '') ? ' (didn’t finish sign-up)' : ''}`).join(', ') }] : []),
    ...(overdue.n ? [{ name: `${overdue.n} invoice${overdue.n === 1 ? '' : 's'} overdue`, detail: '' }] : []),
    ...(readFails.n ? [{ name: `Automatic reading failed ${readFails.n} time${readFails.n === 1 ? '' : 's'}`, detail: 'See Control Centre › System' }] : []),
    ...(mailFails.n ? [{ name: `${mailFails.n} email${mailFails.n === 1 ? '' : 's'} failed to send`, detail: 'See the person’s Emails in Control Centre › People' }] : []),
  ];
  const staff = await all(db, 'SELECT id, email, given_name FROM people WHERE is_platform_admin = 1 AND closed_at IS NULL');
  if (!staff.length) return null;
  const subject = `SportsVIA today: ${queue.n} to check${trials.length ? `, ${trials.length} trial${trials.length === 1 ? '' : 's'} ending` : ''}${leads.length ? `, ${leads.length} new lead${leads.length === 1 ? '' : 's'}` : ''}`;
  const { html, text } = emailLayout(env, { heading: 'Your daily summary', intro: 'What needs the SportsVIA team today.', items, button: { label: 'Open the Control Centre', path: '/admin/#/today' },
    footer: 'Sent each morning to the SportsVIA team. Turn it off in the Control Centre › Verification queue › Settings.' });
  await sendEmails(env, staff.map((x) => ({ to: x.email, personId: x.id, kind: 'staff_summary', subject, html, text })));
  await run(db, "INSERT INTO sv_settings (key, value) VALUES ('staff_summary_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", today);
  return { subject, items };
}
async function queueSettings(db) {
  const s = Object.fromEntries((await all(db, "SELECT key, value FROM sv_settings WHERE key IN ('quick_approve', 'review_replies', 'daily_summary')")).map((r) => [r.key, r.value]));
  return { quickApprove: s.quick_approve !== '0', replies: parseJSON(s.review_replies, null) || DEFAULT_REPLIES, customReplies: !!s.review_replies, dailySummary: s.daily_summary !== '0' };
}
function cleanQualType(b, oldExpiry) {
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const name = str(b.name, 120), category = str(b.category, 40), evidence = str(b.evidence, 500);
  if (name.length < 3) throw new HttpError(400, 'Give it a name');
  if (!category) throw new HttpError(400, 'Choose a category');
  if (!evidence) throw new HttpError(400, 'Say what people need to upload');
  let expiry;
  const type = b.expiryType;
  if (type === 'keep' && oldExpiry) expiry = oldExpiry;
  else if (type === 'none') expiry = { type: 'none' };
  else if (type === 'annual_update') expiry = { type: 'annual_update' };
  else if (type === 'years_from_issue') {
    const y = Number(b.expiryYears);
    if (!Number.isInteger(y) || y < 1 || y > 10) throw new HttpError(400, 'Years must be between 1 and 10');
    expiry = { type: 'years_from_issue', years: y };
  } else throw new HttpError(400, 'Choose how it expires');
  const wwccState = b.wwccState ? String(b.wwccState).toUpperCase() : null;
  if (wwccState && !WWCC_STATES.includes(wwccState)) throw new HttpError(400, 'Unknown state');
  const providers = Array.isArray(b.approvedProviders) ? b.approvedProviders.map((x) => str(x, 120)).filter(Boolean).slice(0, 30) : [];
  const docs = Number(b.evidenceDocuments) || 1;
  // Which states it's valid in (none ticked = national), and whether it's one state's version of a family
  let states = Array.isArray(b.states) ? [...new Set(b.states.map((x) => String(x).toUpperCase()))] : [];
  if (states.some((x) => !WWCC_STATES.includes(x))) throw new HttpError(400, 'Unknown state');
  if (wwccState && !states.length) states = [wwccState];
  if (states.length === WWCC_STATES.length) states = [];
  const family = b.family ? String(b.family).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) : null;
  const familyLabel = family ? str(b.familyLabel, 80) : null;
  if (family && !familyLabel) throw new HttpError(400, 'Give the group a name, e.g. “Working with Children Check (paid)”');
  if (family && !states.length) throw new HttpError(400, 'A state version needs the state(s) it’s for');
  // Which details it asks for: only what differs from the defaults is stored
  let storedFields; // undefined: not sent, so an edit keeps what was there
  if (b.fields && typeof b.fields === 'object') {
    const base = defaultFields({ wwccState, expiryType: expiry.type, approvedProviders: providers.length ? providers : null });
    const chosen = {};
    for (const [k] of FIELDS) { const v = b.fields[k]; if (v !== undefined && !MODES.includes(v)) throw new HttpError(400, 'Choose Required, Optional or Not asked for each detail'); if (v && v !== base[k]) chosen[k] = v; }
    const problem = fieldsProblem({ ...base, ...chosen }, expiry.type);
    if (problem) throw new HttpError(400, problem);
    storedFields = Object.keys(chosen).length ? JSON.stringify(chosen) : null;
  }
  return { name, category, unitCode: str(b.unitCode, 40) || null, expiry, evidence, evidenceDocuments: Math.min(3, Math.max(1, docs)),
    approvedProviders: providers.length ? providers : null, allowsProvisional: !!b.allowsProvisional, note: str(b.note, 300) || null, wwccState,
    states: states.length ? states : null, family, familyLabel, fields: storedFields };
}

// Phone numbers: blank -> null; Australian mobiles tidied to "0412 345 678";
// other numbers kept if they look like a phone number; false if invalid.
export function normalisePhone(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (!/^[+\d][\d\s()-]{6,20}$/.test(raw)) return false;
  let d = raw.replace(/[^\d+]/g, '');
  if (d.startsWith('+61')) d = '0' + d.slice(3);
  else if (d.startsWith('61') && d.length === 11) d = '0' + d.slice(2);
  if (/^04\d{8}$/.test(d)) return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  const digits = d.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return false;
  return raw.replace(/\s+/g, ' ');
}

// ------------------------------------------------------------------ helpers for organisations
// Only real raster images: SVG can carry scripts, so it isn't accepted
function sniffImage(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
// Validates a role from the organisation app. Requirements may only use qualifications
// on the SportsVIA list (shared, or added by SportsVIA for this organisation).
async function cleanRole(db, orgId, body) {
  const name = String(body.name || '').trim().slice(0, 80);
  const department = String(body.department || '').trim().slice(0, 60) || 'General';
  if (!name) throw new HttpError(400, 'Please give the role a name');
  const notesText = String(body.notes || '').trim().slice(0, 500);
  const paid = ['paid', 'volunteer'].includes(body.paid) ? body.paid : null;
  const withChildren = body.withChildren === true ? 1 : body.withChildren === false ? 0 : null;
  const reqs = Array.isArray(body.requirements) ? body.requirements : [];
  if (reqs.length > 40) throw new HttpError(400, 'Too many requirements');
  const cat = await loadCatalogue(db);
  const ok = (id) => typeof id === 'string' && cat[id] && (!cat[id].org_id || cat[id].org_id === orgId);
  const requirements = reqs.map((r) => {
    if (!['mandatory', 'desired'].includes(r.level)) throw new HttpError(400, 'Each requirement must be required or desired');
    const rule = r.rule;
    if (typeof rule === 'string') { if (!ok(rule)) throw new HttpError(400, 'Unknown qualification. Ask SportsVIA to add it.'); return { level: r.level, rule }; }
    // "The right state's version for where the role is", e.g. Working with Children Check (paid)
    if (rule && rule.family) {
      const fams = [...new Set([].concat(rule.family))];
      if (!fams.length || fams.length > 3 || !fams.every((f) => typeof f === 'string' && Object.values(cat).some((t) => t.family === f))) throw new HttpError(400, 'Unknown qualification family');
      return { level: r.level, rule: { family: fams.length === 1 ? fams[0] : fams } };
    }
    if (rule && Array.isArray(rule.any_of)) {
      const ids = [...new Set(rule.any_of)];
      if (ids.length < 2 || ids.length > 8 || !ids.every(ok)) throw new HttpError(400, 'An "any one of" requirement needs 2 to 8 qualifications from the SportsVIA list');
      return { level: r.level, rule: { any_of: ids } };
    }
    if (rule && rule.when === 'once_employed') { if (!ok(rule.qual)) throw new HttpError(400, 'Unknown qualification. Ask SportsVIA to add it.'); return { level: r.level, rule: { qual: rule.qual, when: 'once_employed' } }; }
    if (rule && typeof rule.free_text === 'string' && rule.free_text.trim()) return { level: r.level, rule: { free_text: rule.free_text.trim().slice(0, 200) } };
    throw new HttpError(400, 'Unknown requirement');
  });
  return { name, department, notes: notesText ? JSON.stringify([notesText]) : null, requirements, paid, withChildren };
}
async function saveRequirements(db, positionId, requirements) {
  await db.batch([
    db.prepare('DELETE FROM position_requirements WHERE position_id = ?').bind(positionId),
    ...requirements.map((r, i) => db.prepare('INSERT INTO position_requirements (position_id, level, rule, sort_order) VALUES (?, ?, ?, ?)').bind(positionId, r.level, JSON.stringify(r.rule), i)),
  ]);
}

// The branding colours organisations can choose (Blue, Light green, Light blue, Navy, Teal, Slate grey,
// Yellow, Orange, Pink, Light grey). Status colours (green, amber, red) stay fixed whatever the accent.
const ACCENTS = ['#1e66f5', '#c8f55a', '#4cc3ff', '#1b3a8c', '#14a39a', '#64748b', '#ffd23f', '#ff7a1a', '#ff4fa3', '#c4ccd6'];

function cleanTraining(body) {
  const name = String(body.name || '').trim().slice(0, 100);
  if (!name) throw new HttpError(400, 'Please give the training a name');
  const description = String(body.description || '').trim().slice(0, 500) || 'Delivered by your organisation';
  const years = body.validYears === null || body.validYears === '' || body.validYears === undefined ? null : Number(body.validYears);
  if (years !== null && (!Number.isInteger(years) || years < 1 || years > 10)) throw new HttpError(400, 'Choose how long it stays current (1 to 10 years), or that it doesn’t expire');
  return { name, description, rule: years ? { type: 'years_from_issue', years } : { type: 'none' } };
}

const teamOut = (t) => ({ personId: t.person_id, role: t.role, unitId: t.unit_id || null, email: t.email, name: `${t.given_name || ''} ${t.family_name || ''}`.trim() || null });

// The number shown on a Digital ID, e.g. SV-4821-7730
// An id for a new organisation from its name, e.g. "sunny-swim-k3x"
async function newOrgId(db, name) {
  const slug = name.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'org';
  for (let i = 0; i < 5; i++) {
    const id = `${slug}-${crypto.getRandomValues(new Uint16Array(1))[0].toString(36)}`;
    if (!(await first(db, 'SELECT 1 AS x FROM organisations WHERE id = ?', id))) return id;
  }
  return `${slug}-${newId().slice(0, 8)}`;
}

async function uniquePublicId(db) {
  let publicId;
  for (let i = 0; i < 5; i++) {
    const n = crypto.getRandomValues(new Uint32Array(2));
    publicId = `SV-${String(n[0] % 10000).padStart(4, '0')}-${String(n[1] % 10000).padStart(4, '0')}`;
    if (!(await first(db, 'SELECT 1 AS x FROM people WHERE public_id = ?', publicId))) break;
  }
  return publicId;
}
