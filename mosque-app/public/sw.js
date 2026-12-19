// Service worker: app shell works offline; the programme JSON is network-first with offline fallback.
const V = 'mosque-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || !r.url.startsWith('http')) return;
  const isData = new URL(r.url).pathname.endsWith('/events.json');
  e.respondWith((async () => {
    const c = await caches.open(V);
    if (isData) {
      try { const f = await fetch(r, { cache: 'no-store' }); if (f.ok) c.put(r, f.clone()); return f; }
      catch { return (await c.match(r)) || Response.error(); }
    }
    const hit = await c.match(r, { ignoreSearch: true });
    const net = fetch(r).then(f => { if (f.ok || f.type === 'opaque') c.put(r, f.clone()); return f; }).catch(() => hit);
    return hit || net; // stale-while-revalidate (also caches Google Fonts)
  })());
});
