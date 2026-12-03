import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { d1 } from '../dev/shims.js';
import { MIGRATIONS } from '../src/migrations.generated.js';
import { splitSql } from '../src/migrate.js';

test('bundled migrations match the migrations folder (run npm run build:migrations if this fails)', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  assert.deepEqual(MIGRATIONS.map(([n]) => n), files);
  for (const [n, sql] of MIGRATIONS) assert.equal(sql, readFileSync(new URL(n, dir), 'utf8'), n);
});

test('the Worker sets up an empty database itself, once', async () => {
  const { ensureMigrated } = await import('../src/migrate.js?fresh=1');
  const db = d1(':memory:');
  await ensureMigrated(db);
  assert.equal(db._raw.prepare('SELECT count(*) n FROM positions').get().n, 34);
  assert.equal(db._raw.prepare('SELECT count(*) n FROM d1_migrations').get().n, MIGRATIONS.length);
  const { ensureMigrated: again } = await import('../src/migrate.js?fresh=2');
  await again(db); // already applied: nothing happens
  assert.equal(db._raw.prepare('SELECT count(*) n FROM d1_migrations').get().n, MIGRATIONS.length);
});

test('a failing migration leaves nothing half-done', async () => {
  const db = d1(':memory:');
  await assert.rejects(db.batch([db.prepare('CREATE TABLE t (x)'), db.prepare('INSERT INTO nope VALUES (1)')]));
  assert.equal(db._raw.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 't'").get().n, 0);
});

test('SQL splitting ignores comments', () => {
  assert.deepEqual(splitSql('-- a; comment\nCREATE TABLE a (x);\nINSERT INTO a VALUES (1);'), ['CREATE TABLE a (x)', 'INSERT INTO a VALUES (1)']);
});
