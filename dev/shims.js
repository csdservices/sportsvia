// Local stand-ins for Cloudflare's D1 database, R2 storage and static assets,
// so the Worker can run and be tested on a laptop without any packages.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';

const clean = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a));

// Applies every file in migrations/ in order, once, like `wrangler d1 migrations apply`
export function d1(file = ':memory:', { migrations } = {}) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (migrations) {
    db.exec('CREATE TABLE IF NOT EXISTS d1_migrations (name TEXT PRIMARY KEY)');
    const done = new Set(db.prepare('SELECT name FROM d1_migrations').all().map((r) => r.name));
    for (const f of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      db.exec(readFileSync(join(migrations, f), 'utf8'));
      db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(f);
    }
  }
  db.exec('PRAGMA foreign_keys = ON');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, clean(a)),
    first: async (col) => { const r = db.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
  });
  // Like D1, a batch runs as one transaction: all statements or none
  const batch = async (list) => {
    db.exec('BEGIN');
    try { const out = []; for (const s of list) out.push(await s.run()); db.exec('COMMIT'); return out; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return { prepare: (sql) => stmt(sql), batch, exec: async (sql) => db.exec(sql), _raw: db };
}

export function r2(dir) {
  mkdirSync(dir, { recursive: true });
  const path = (k) => join(dir, encodeURIComponent(k));
  return {
    async put(key, value, opts = {}) {
      const buf = Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value);
      writeFileSync(path(key), buf);
      writeFileSync(path(key) + '.meta', JSON.stringify(opts.httpMetadata || {}));
    },
    async get(key) {
      if (!existsSync(path(key))) return null;
      const buf = readFileSync(path(key));
      return { body: new Blob([buf]).stream(), httpMetadata: JSON.parse(readFileSync(path(key) + '.meta', 'utf8')), arrayBuffer: async () => buf.buffer };
    },
    async delete(key) { rmSync(path(key), { force: true }); rmSync(path(key) + '.meta', { force: true }); },
  };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };
export function assets(dir) {
  return {
    async fetch(request) {
      let p = decodeURIComponent(new URL(request.url).pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = join(dir, p);
      if (!f.startsWith(dir) || !existsSync(f)) return new Response('Not found', { status: 404 });
      return new Response(readFileSync(f), { headers: { 'content-type': TYPES[extname(f)] || 'application/octet-stream' } });
    },
  };
}
