// The Worker keeps its own database up to date: the first request after a
// deploy applies any migration that hasn't run yet. Each migration runs as one
// batch (all or nothing) and is recorded in d1_migrations, the same table
// `wrangler d1 migrations apply` uses, so either method can be used later.
import { MIGRATIONS } from './migrations.generated.js';

let ready = null;

export function ensureMigrated(db) {
  if (!ready) ready = migrate(db).catch((e) => { ready = null; throw e; });
  return ready;
}

// Splits a migration into single statements. Handles comments anywhere on a line
// (including after a statement) and semicolons inside quoted text.
export function splitSql(sql) {
  const out = [];
  let cur = '', quote = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      cur += c;
      if (c === quote) { if (sql[i + 1] === quote) cur += sql[++i]; else quote = null; }
      continue;
    }
    if (c === "'" || c === '"') { quote = c; cur += c; continue; }
    if (c === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i++; cur += '\n'; continue; }
    if (c === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

async function migrate(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`).run();
  const applied = new Set((await db.prepare('SELECT name FROM d1_migrations').all()).results.map((r) => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (applied.has(name)) continue;
    const statements = splitSql(sql).map((s) => db.prepare(s));
    statements.push(db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(name));
    try {
      await db.batch(statements);
    } catch (e) {
      // Another request applied it at the same moment: fine
      const again = await db.prepare('SELECT 1 AS x FROM d1_migrations WHERE name = ?').bind(name).first();
      if (!again) throw e;
    }
  }
}
