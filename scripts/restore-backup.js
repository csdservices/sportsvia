// Decrypt a SportsVIA backup (downloaded from R2: backups/YYYY-MM-DD.svbak) into JSON.
//   BACKUP_KEY='...' node scripts/restore-backup.js 2026-12-13.svbak > backup.json
// Use BACKUP_KEY if it's set in Cloudflare, otherwise DATA_KEY. Dates of birth and licence
// numbers inside stay encrypted with DATA_KEY; add --decrypt-fields (with DATA_KEY set) to show them.
import { readFileSync } from 'node:fs';
import { decryptBackup, decField, SECRET_FIELDS } from '../src/protect.js';

const file = process.argv[2];
const secret = process.env.BACKUP_KEY || process.env.DATA_KEY;
if (!file || !secret) { console.error('Usage: BACKUP_KEY=... node scripts/restore-backup.js <file.svbak> [--decrypt-fields]'); process.exit(1); }
const data = await decryptBackup(readFileSync(file), secret);
if (process.argv.includes('--decrypt-fields')) {
  const env = { DATA_KEY: process.env.DATA_KEY };
  for (const rows of Object.values(data.tables)) for (const r of rows) for (const f of SECRET_FIELDS) if (r[f]) r[f] = await decField(env, r[f]);
}
process.stdout.write(JSON.stringify(data, null, 1));
