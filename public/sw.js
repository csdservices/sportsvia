// SportsVIA Passport offline support. Always tries the network first, so updates show
// straight away; if there's no signal, uses the last copy of the app and your passport.
// The live Digital ID code is never cached: it needs signal to be a real check.
const SHELL = 'sv-shell'; // v8
const DATA = 'sv-data';
const SHELL_FILES = ['/', '/index.html', '/app.js', '/app.css', '/ui.css', '/qr.js', '/qrscan.js', '/viewer.js', '/doccam.js', '/forms.js', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png', '/brand/orb.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function networkFirst(req, cacheName, mark) {
  try {
    const res = await fetch(req, { cache: 'no-cache' }); // always check for a newer copy, skipping the browser's own cache
    if (res.ok) {
      const copy = res.clone();
      const headers = new Headers(copy.headers);
      headers.set('x-sv-synced', new Date().toISOString());
      const body = await copy.blob();
      (await caches.open(cacheName)).put(req, new Response(body, { status: copy.status, headers }));
    }
    return res;
  } catch (err) {
    const hit = await caches.match(req, { cacheName });
    if (!hit) throw err;
    if (!mark) return hit;
    const headers = new Headers(hit.headers);
    headers.set('x-sv-offline', '1');
    return new Response(await hit.blob(), { status: hit.status, headers });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname === '/api/me') return e.respondWith(networkFirst(req, DATA, true));
  if (url.pathname === '/api/config') return e.respondWith(networkFirst(req, DATA));
  // An equipment check's questions, so it can be opened with no signal
  if (/^\/api\/me\/checks\/[^/]+$/.test(url.pathname) && !url.pathname.startsWith('/api/me/checks/qr')) return e.respondWith(networkFirst(req, DATA));
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/v/') || url.pathname.startsWith('/org')) return;
  // Only the app itself is served from the offline copy; other pages (privacy policy, etc.) load normally
  if (req.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/index.html') return e.respondWith(networkFirst(new Request('/'), SHELL).catch(() => caches.match('/')));
    return;
  }
  if (SHELL_FILES.includes(url.pathname) || url.pathname.startsWith('/icons/')) e.respondWith(networkFirst(req, SHELL));
});
