// Data protection: field encryption, weekly encrypted backups, and the 7-year clean-up.
//
// 1. Field encryption (secret DATA_KEY). Dates of birth and licence / card numbers are stored
//    encrypted (AES-256-GCM). The IV is derived from the value, so the same value always encrypts
//    the same way: duplicate checks still work, but a copy of the database doesn't show the values.
//    The app reads them through wrapDb, which decrypts these columns in every result.
//    Without DATA_KEY nothing is encrypted (local development and tests).
// 2. Weekly backup (secret BACKUP_KEY, falls back to DATA_KEY): every table except sign-in secrets,
//    gzipped and encrypted, to R2 at backups/YYYY-MM-DD.svbak. The last 12 are kept.
//    Decrypt one with: node scripts/restore-backup.js <file> (needs BACKUP_KEY in the environment).
// 3. Retention: 7 years after someone's link to an organisation ended, the organisation's copies
//    (approvals, roles, Blue Card links, Working with Children steps and exemptions, notifications)
//    are deleted and the link is anonymised. Their own passport isn't touched.
import { todayBrisbane } from './util.js';
import { RETENTION_YEARS } from './data.js';

export const SECRET_FIELDS = ['licence_number', 'date_of_birth'];
const PREFIX = 'enc:1:';
const te = new TextEncoder(), td = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const keyCache = new Map();
async function keys(secret) {
  if (!secret || secret.length < 20) return null;
  if (keyCache.has(secret)) return keyCache.get(secret);
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('sv-data:' + secret)));
  const ivRaw = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('sv-iv:' + secret)));
  const k = {
    enc: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
    iv: await crypto.subtle.importKey('raw', ivRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  };
  keyCache.set(secret, k);
  return k;
}

// Encrypt one value (deterministic). Leaves null, empty and already-encrypted values alone.
export async function encField(env, value) {
  if (value === null || value === undefined || value === '') return value ?? null;
  const v = String(value);
  if (v.startsWith(PREFIX)) return v;
  const k = await keys(env.DATA_KEY);
  if (!k) return v;
  const iv = new Uint8Array(await crypto.subtle.sign('HMAC', k.iv, te.encode(v))).slice(0, 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k.enc, te.encode(v)));
  return PREFIX + b64(iv) + ':' + b64(ct);
}
export async function decField(env, value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  const k = await keys(env.DATA_KEY);
  if (!k) return null; // encrypted, but this copy of the app doesn't have the key
  try {
    const [ivS, ctS] = value.slice(PREFIX.length).split(':');
    return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ivS) }, k.enc, unb64(ctS)));
  } catch { return null; }
}

// The database as the app sees it: secret columns come back decrypted in every result
const wrapped = new WeakMap();
export function wrapDb(db, env) {
  if (!db || db.__protected) return db;
  if (wrapped.has(db)) return wrapped.get(db);
  const decRow = async (row) => {
    if (!row || typeof row !== 'object') return row;
    for (const f of SECRET_FIELDS) if (typeof row[f] === 'string' && row[f].startsWith(PREFIX)) row[f] = await decField(env, row[f]);
    return row;
  };
  const decAll = async (res) => { if (res && Array.isArray(res.results)) for (const r of res.results) await decRow(r); return res; };
  const wrapStmt = (st) => ({
    __inner: st,
    bind: (...a) => wrapStmt(st.bind(...a)),
    first: async (col) => { const r = await st.first(col); return col ? (SECRET_FIELDS.includes(col) ? decField(env, r) : r) : decRow(r); },
    all: async () => decAll(await st.all()),
    run: async () => decAll(await st.run()),
    raw: (...a) => st.raw(...a),
  });
  const out = new Proxy({
    __protected: true, __inner: db,
    prepare: (sql) => wrapStmt(db.prepare(sql)),
    batch: async (stmts) => { const rs = await db.batch(stmts.map((s) => s.__inner || s)); for (const r of rs) await decAll(r); return rs; },
  }, { get: (t, k) => (k in t ? t[k] : typeof db[k] === 'function' ? db[k].bind(db) : db[k]) });
  wrapped.set(db, out);
  return out;
}
const rawDb = (db) => db?.__inner || db;

// Encrypt values saved before encryption was switched on (a few hundred at a time; runs daily)
export async function encryptExisting(env, limit = 300) {
  if (!(await keys(env.DATA_KEY))) return { encrypted: 0 };
  const db = rawDb(env.DB);
  let n = 0;
  for (const [table, col] of [['people', 'date_of_birth'], ['qualification_records', 'licence_number']]) {
    const rows = (await db.prepare(`SELECT id, ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL AND ${col} != '' AND ${col} NOT LIKE 'enc:%' LIMIT ?`).bind(limit).all()).results;
    if (!rows.length) continue;
    const stmts = [];
    for (const r of rows) stmts.push(db.prepare(`UPDATE ${table} SET ${col} = ? WHERE id = ?`).bind(await encField(env, r.v), r.id));
    await db.batch(stmts);
    n += rows.length;
  }
  return { encrypted: n };
}

// ---------------------------------------------------------------- weekly backup
const SKIP_TABLES = new Set(['sessions', 'login_tokens', 'rate_events', 'sqlite_sequence', '_cf_KV', 'd1_migrations']);
const KEEP_BACKUPS = 12;
async function backupKey(env) {
  const secret = env.BACKUP_KEY || env.DATA_KEY;
  if (!secret || secret.length < 20) return null;
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('sv-backup:' + secret)));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function gzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export async function gunzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
// File: "SVBAK1" + 12-byte IV + AES-GCM(gzip(JSON))
export async function decryptBackup(bytes, secret) {
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('sv-backup:' + secret)));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const u8 = new Uint8Array(bytes);
  if (td.decode(u8.slice(0, 6)) !== 'SVBAK1') throw new Error('Not a SportsVIA backup');
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(6, 18) }, key, u8.slice(18)));
  return JSON.parse(td.decode(await gunzip(plain)));
}
export async function runBackup(env, { today = todayBrisbane(), force = false } = {}) {
  // Sundays (Brisbane), unless asked for now
  if (!force && new Date(today + 'T00:00:00Z').getUTCDay() !== 0) return { skipped: 'not Sunday' };
  const key = await backupKey(env);
  if (!key || !env.DOCS) return { skipped: 'no key' };
  const db = rawDb(env.DB);
  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()).results.map((r) => r.name).filter((t) => !SKIP_TABLES.has(t));
  const data = { app: 'SportsVIA', made: new Date().toISOString(), note: 'Dates of birth and licence numbers stay encrypted with DATA_KEY inside this backup.', tables: {} };
  for (const t of tables) data.tables[t] = (await db.prepare(`SELECT * FROM "${t}"`).all()).results;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await gzip(te.encode(JSON.stringify(data)))));
  const file = new Uint8Array(6 + 12 + ct.length);
  file.set(te.encode('SVBAK1')); file.set(iv, 6); file.set(ct, 18);
  const name = `backups/${today}.svbak`;
  await env.DOCS.put(name, file, { httpMetadata: { contentType: 'application/octet-stream' } });
  // Keep the newest 12
  const list = typeof env.DOCS.list === 'function' ? ((await env.DOCS.list({ prefix: 'backups/' })).objects || []) : [];
  const old = list.map((o) => o.key).sort().reverse().slice(KEEP_BACKUPS);
  for (const k of old) await env.DOCS.delete(k);
  return { saved: name, tables: tables.length, bytes: file.length, removed: old.length };
}

// ---------------------------------------------------------------- 7-year clean-up
export async function runRetention(env, today = todayBrisbane()) {
  const db = rawDb(env.DB);
  const cutoff = new Date(today + 'T00:00:00Z'); cutoff.setUTCFullYear(cutoff.getUTCFullYear() - RETENTION_YEARS);
  const before = cutoff.toISOString().slice(0, 10);
  const gone = (await db.prepare(`SELECT id, org_id, person_id FROM memberships WHERE status IN ('ended','declined') AND ended_at IS NOT NULL AND substr(ended_at, 1, 10) < ? AND email != '' LIMIT 100`).bind(before).all()).results;
  for (const m of gone) {
    const stmts = [
      db.prepare('DELETE FROM appointments WHERE membership_id = ?').bind(m.id),
      db.prepare('DELETE FROM wwcc_steps WHERE membership_id = ?').bind(m.id),
      db.prepare('DELETE FROM wwcc_exemptions WHERE membership_id = ?').bind(m.id),
      db.prepare('DELETE FROM wwcc_exemption_requests WHERE membership_id = ?').bind(m.id),
      // Anonymise the link itself (kept only so counts and history stay consistent)
      db.prepare("UPDATE memberships SET email = '', person_id = NULL, invited_name = NULL, proposed_positions = NULL, invite_token = NULL WHERE id = ?").bind(m.id),
    ];
    if (m.person_id) {
      // Only if they have no current link to that organisation
      const still = await db.prepare("SELECT 1 AS x FROM memberships WHERE org_id = ? AND person_id = ? AND status IN ('active','invited') AND id != ?").bind(m.org_id, m.person_id, m.id).first();
      if (!still) stmts.unshift(
        db.prepare('DELETE FROM record_approvals WHERE org_id = ? AND record_id IN (SELECT id FROM qualification_records WHERE person_id = ?)').bind(m.org_id, m.person_id),
        db.prepare('DELETE FROM bluecard_links WHERE org_id = ? AND person_id = ?').bind(m.org_id, m.person_id),
        db.prepare("DELETE FROM notifications WHERE org_id = ? AND person_id = ? AND audience != 'staff'").bind(m.org_id, m.person_id),
      );
    }
    await db.batch(stmts);
  }
  // Old activity history, emails sent and handled website enquiries
  const ts = before + ' 00:00:00';
  const [a, e, q] = await db.batch([
    db.prepare('DELETE FROM audit_log WHERE at < ?').bind(ts),
    db.prepare('DELETE FROM email_log WHERE created_at < ?').bind(ts),
    db.prepare("DELETE FROM enquiries WHERE handled_at IS NOT NULL AND handled_at < datetime('now', '-2 years')"),
  ]);
  return { links: gone.length, audit: a.meta?.changes ?? 0, emails: e.meta?.changes ?? 0, enquiries: q.meta?.changes ?? 0 };
}
