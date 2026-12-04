// Security helpers: two-step sign-in codes (TOTP, as used by Google Authenticator,
// Microsoft Authenticator, 1Password etc.), encryption of the stored secret, and
// simple rate limits. No outside packages: Web Crypto only.
import { HttpError, sha256 } from './util.js';
import { first, run } from './data.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function unbase32(text) {
  const clean = String(text).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

// RFC 6238: 6 digits, 30-second steps, HMAC-SHA1
export async function totp(secretBytes, step) {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(step / 2 ** 32));
  view.setUint32(4, step >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
// Accepts the code for now, 30 seconds ago or 30 seconds ahead (phone clocks drift)
export async function checkTotp(secretBytes, code, now = Date.now()) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return false;
  const step = Math.floor(now / 30000);
  for (const s of [step, step - 1, step + 1]) if ((await totp(secretBytes, s)) === c) return true;
  return false;
}

// Whether the server has the secret it needs to store authenticator keys
export const secretReady = (env) => !!env.ID_SECRET && String(env.ID_SECRET).length >= 20;

// The secret is stored encrypted (AES-GCM, key derived from ID_SECRET)
async function aesKey(env) {
  if (!env.ID_SECRET || String(env.ID_SECRET).length < 20) throw new HttpError(500, 'Two-step sign-in isn’t set up yet (ID_SECRET is missing).');
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.ID_SECRET}|two-step`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function sealSecret(env, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), bytes));
  return `${base32(iv)}.${base32(ct)}`;
}
export async function openSecret(env, sealed) {
  const [iv, ct] = String(sealed).split('.');
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unbase32(iv) }, await aesKey(env), unbase32(ct)));
}

// One-time recovery codes, e.g. "K7Q2-M9XD". Only their hashes are stored.
export function newRecoveryCodes(n = 10) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: n }, () => {
    const b = crypto.getRandomValues(new Uint8Array(8));
    const s = [...b].map((x) => alphabet[x % alphabet.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}
export const recoveryHash = (code) => sha256('recovery|' + String(code).toUpperCase().replace(/[^A-Z0-9]/g, ''));

// Rate limits: counts recent events for a key, refuses once the limit is reached
export async function limit(db, key, max, minutes, message) {
  const since = new Date(Date.now() - minutes * 60e3).toISOString();
  const row = await first(db, 'SELECT count(*) AS n FROM rate_events WHERE key = ? AND at > ?', key, since);
  if (row.n >= max) throw new HttpError(429, message || 'Too many attempts. Please wait a few minutes and try again.');
  await run(db, 'INSERT INTO rate_events (key, at) VALUES (?, ?)', key, new Date().toISOString());
}
export const clearOldRateEvents = (db) => run(db, 'DELETE FROM rate_events WHERE at < ?', new Date(Date.now() - 86400e3).toISOString());
