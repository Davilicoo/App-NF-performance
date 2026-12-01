/* Service worker de NF Performance: permite instalar la app y que abra aunque la red vaya lenta.
 * Estrategia "primero la red": siempre se intenta descargar la versión nueva; la copia guardada
 * solo se usa si no hay conexión. Las llamadas al servidor (Supabase) nunca se guardan. */
const CACHE = 'nf-v2';
const SHELL = [
  '/', '/index.html', '/styles.css', '/app.js', '/config.js', '/vendor/supabase-2.49.4.js', '/manifest.webmanifest',
  '/assets/logo.png', '/assets/favicon.png', '/assets/icon-192.png',
  '/assets/fonts/jost-latin-300-normal.woff2', '/assets/fonts/jost-latin-400-normal.woff2',
  '/assets/fonts/jost-latin-500-normal.woff2', '/assets/fonts/jost-latin-600-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Supabase y otros: directo a la red
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('/index.html') : undefined))),
  );
});
