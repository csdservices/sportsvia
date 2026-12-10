// Data protection: encrypted dates of birth and licence numbers, weekly encrypted backups, 7-year clean-up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2 } from '../dev/shims.js';
import { encField, decField, encryptExisting, runBackup, decryptBackup, runRetention } from '../src/protect.js';

const docsDir = mkdtempSync(join(tmpdir(), 'sv-docs-'));
const env = {
  DB: d1(':memory:'), DOCS: r2(docsDir), ASSETS: { fetch: async () => new Response('asset') },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', ADMIN_EMAILS: 'admin@example.com',
  DATA_KEY: 'a-long-random-data-key-for-testing-only', BACKUP_KEY: 'another-long-random-backup-key-for-tests',
};
const BASE = 'https://app.test';
const call = (path, { cookie, method = 'GET', json, form } = {}) => worker.fetch(new Request(BASE + path, {
  method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
  body: json ? JSON.stringify(json) : form, redirect: 'manual' }), env, {});
const post = (path, cookie, json) => call(path, { cookie, method: 'POST', json });
const get = async (path, cookie) => (await call(path, { cookie })).json();
const row = (q, ...a) => env.DB._raw.prepare(q).get(...a);
async function signIn(email) {
  const r = await (await post('/api/auth/request', null, { email })).json();
  const u = new URL(r.devLink);
  return (await call(u.pathname + u.search)).headers.get('set-cookie').split(';')[0];
}

let sam;
test('fields encrypt the same way every time, and decrypt back', async () => {
  const a = await encField(env, '1234567/2'), b = await encField(env, '1234567/2');
  assert.match(a, /^enc:1:/);
  assert.equal(a, b, 'deterministic, so duplicates can still be found');
  assert.notEqual(a, await encField(env, '1234567/3'));
  assert.equal(await decField(env, a), '1234567/2');
  assert.equal(await encField({}, 'x'), 'x', 'no key: left as it is');
  assert.equal(await decField({ DATA_KEY: 'a-different-key-that-is-long-enough' }, a), null, 'wrong key reads nothing');
});

test('date of birth is stored encrypted but the app shows it normally', async () => {
  sam = await signIn('sam@example.com');
  assert.equal((await post('/api/profile', sam, { givenName: 'Sam', familyName: 'Taylor', dateOfBirth: '1992-03-04' })).status, 200);
  const stored = row("SELECT date_of_birth FROM people WHERE email = 'sam@example.com'").date_of_birth;
  assert.match(stored, /^enc:1:/);
  assert.equal((await get('/api/me', sam)).person.dateOfBirth, '1992-03-04');
  // Saving again without changes keeps it (and doesn't double-encrypt)
  await post('/api/profile', sam, { givenName: 'Sam', familyName: 'Taylor' });
  assert.equal((await get('/api/me', sam)).person.dateOfBirth, '1992-03-04');
});

test('licence numbers are stored encrypted, shown normally, and a duplicate is still caught', async () => {
  await post('/api/data-notice', sam, {});
  const add = () => { const f = new FormData(); f.set('qualTypeId', 'cpr'); f.set('issueDate', '2026-11-01'); f.set('licenceNumber', 'CPR-99881');
    f.append('files', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])], 'c.jpg', { type: 'image/jpeg' })); return call('/api/records', { cookie: sam, method: 'POST', form: f }); };
  const r = await add();
  assert.equal(r.status, 201);
  assert.match(row("SELECT licence_number FROM qualification_records WHERE person_id = (SELECT id FROM people WHERE email = 'sam@example.com')").licence_number, /^enc:1:/);
  const me = await get('/api/me', sam);
  assert.equal(me.records.find((x) => x.qualTypeId === 'cpr').licenceNumber, 'CPR-99881');
  assert.equal((await add()).status, 409, 'the same certificate twice is refused');
});

test('values saved before encryption was on are encrypted by the daily job', async () => {
  env.DB._raw.prepare("UPDATE people SET date_of_birth = '1980-01-01' WHERE email = 'sam@example.com'").run();
  const r = await encryptExisting(env);
  assert.ok(r.encrypted >= 1);
  assert.match(row("SELECT date_of_birth FROM people WHERE email = 'sam@example.com'").date_of_birth, /^enc:1:/);
  assert.equal((await get('/api/me', sam)).person.dateOfBirth, '1980-01-01');
});

test('weekly backup: encrypted file in storage, only on Sundays unless asked, and it decrypts', async () => {
  assert.equal((await runBackup(env, { today: '2026-12-11' })).skipped, 'not Sunday');
  const r = await runBackup(env, { today: '2026-12-13' });
  assert.equal(r.saved, 'backups/2026-12-13.svbak');
  const obj = await env.DOCS.get(r.saved);
  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 6)), 'SVBAK1');
  assert.doesNotMatch(new TextDecoder('latin1').decode(bytes), /sam@example\.com/, 'nothing readable');
  const data = await decryptBackup(bytes, env.BACKUP_KEY);
  assert.ok(data.tables.people.some((p) => p.email === 'sam@example.com'));
  assert.match(data.tables.people.find((p) => p.email === 'sam@example.com').date_of_birth, /^enc:1:/, 'sensitive fields stay encrypted inside');
  assert.equal(data.tables.sessions, undefined, 'sign-in secrets are left out');
  await assert.rejects(decryptBackup(bytes, 'the-wrong-key-entirely-for-this'));
});

test('7 years after someone leaves, the organisation’s copies are removed; their passport stays', async () => {
  const pid = row("SELECT id FROM people WHERE email = 'sam@example.com'").id;
  const rec = row('SELECT id FROM qualification_records WHERE person_id = ?', pid)?.id;
  assert.ok(rec, 'Sam has a certificate');
  env.DB._raw.exec('PRAGMA foreign_keys = OFF');
  env.DB._raw.prepare("INSERT INTO memberships (id, org_id, person_id, email, status, ended_at) VALUES ('old', 'gsa', ?, 'sam@example.com', 'ended', '2018-01-05 00:00:00')").run(pid);
  env.DB._raw.prepare("INSERT INTO appointments (id, person_id, org_id, position_id, start_date, end_date, membership_id) VALUES ('olda', ?, 'gsa', 'p', '2017-01-01', '2018-01-05', 'old')").run(pid);
  env.DB._raw.prepare("INSERT INTO record_approvals (record_id, org_id, decision, decided_by) VALUES (?, 'gsa', 'approved', ?)").run(rec, pid);
  env.DB._raw.prepare("INSERT INTO memberships (id, org_id, person_id, email, status, ended_at) VALUES ('recent', 'demo', ?, 'sam@example.com', 'ended', '2024-01-05 00:00:00')").run(pid);
  const r = await runRetention(env, '2026-12-11');
  assert.equal(r.links, 1, 'only the one that ended over 7 years ago');
  assert.equal(row("SELECT count(*) AS n FROM appointments WHERE membership_id = 'old'").n, 0);
  assert.equal(row("SELECT count(*) AS n FROM record_approvals WHERE org_id = 'gsa' AND record_id = ?", rec).n, 0);
  assert.equal(row("SELECT email, person_id FROM memberships WHERE id = 'old'").email, '');
  assert.equal(row("SELECT email FROM memberships WHERE id = 'recent'").email, 'sam@example.com');
  assert.ok(row('SELECT id FROM qualification_records WHERE id = ?', rec), 'their own certificate is untouched');
  assert.equal((await runRetention(env, '2026-12-11')).links, 0, 'nothing twice');
});
