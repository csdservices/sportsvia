// Runs the SportsVIA Worker locally: node dev/server.js  ->  http://localhost:8787
// Uses a SQLite file in .local/ and stores uploads in .local/docs.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { d1, r2, assets } from './shims.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = {
  DB: d1(join(root, '.local/dev.sqlite')),
  DOCS: r2(join(root, '.local/docs')),
  ASSETS: assets(join(root, 'public')),
  AUTH_MODE: 'dev',
  ID_SECRET: process.env.ID_SECRET || 'local-dev-secret-not-for-production',
  ADMIN_EMAILS: process.env.ADMIN_EMAILS || 'admin@example.com',
  ADMIN_TWO_STEP: process.env.ADMIN_TWO_STEP || undefined,
};
// FAKE_AI=1 pretends to read certificate photos, to try the form without Cloudflare
if (process.env.FAKE_AI) env.AI = { run: async () => ({ response: JSON.stringify({ holder_name: process.env.FAKE_AI_NAME || 'Ben Walker', qualification: 'Blue Card', number: '1234567/2', issued: '2025-03-14', expires: '2028-03-14', provider: 'Blue Card Services', readable: true }) }) };
const port = Number(process.env.PORT || 8787);

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
  const response = await worker.fetch(request, env, {});
  const headers = {};
  response.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`SportsVIA running at http://localhost:${port}  (sign in as ${env.ADMIN_EMAILS} to see the verifier queue)`));
