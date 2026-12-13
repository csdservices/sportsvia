// Website and apps on separate addresses (SITE_HOSTS): each sends the other's pages across.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { d1 } from '../dev/shims.js';

const env = { DB: d1(':memory:'), ASSETS: { fetch: async (r) => new Response('asset:' + new URL(r.url).pathname) },
  AUTH_MODE: 'dev', ID_SECRET: 'test-secret-long-enough-for-signing', APP_URL: 'https://app.example.com', SITE_HOSTS: 'site.example.com' };
const go = (u) => worker.fetch(new Request(u, { redirect: 'manual' }), env, {});

test('the website address shows the website and sends app pages to the app address', async () => {
  assert.equal(await (await go('https://site.example.com/')).text(), 'asset:/site/');
  for (const [from, to] of [['/org/', 'https://app.example.com/org/'], ['/start/?plan=plus', 'https://app.example.com/start/?plan=plus'], ['/admin/', 'https://app.example.com/admin/'], ['/site/', 'https://site.example.com/']]) {
    const r = await go('https://site.example.com' + from);
    assert.equal(r.status, 302, from); assert.equal(r.headers.get('location'), to);
  }
  assert.equal(await (await go('https://site.example.com/report/?f=abc')).text(), 'asset:/report/', 'public report page stays on the website');
});

test('the app address sends the website and report pages to the website address', async () => {
  assert.equal(await (await go('https://app.example.com/')).text(), 'asset:/', 'passport stays');
  for (const [from, to] of [['/site/', 'https://site.example.com/'], ['/site/terms.html', 'https://site.example.com/site/terms.html'], ['/report/?f=abc', 'https://site.example.com/report/?f=abc']]) {
    const r = await go('https://app.example.com' + from);
    assert.equal(r.status, 302, from); assert.equal(r.headers.get('location'), to);
  }
  assert.equal(await (await go('https://app.example.com/org/')).text(), 'asset:/org/');
});

test('nothing changes until SITE_HOSTS is set', async () => {
  const plain = { ...env, SITE_HOSTS: '' };
  assert.equal(await (await worker.fetch(new Request('https://app.example.com/site/'), plain, {})).text(), 'asset:/site/');
});
