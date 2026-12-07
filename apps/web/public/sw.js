/* Elephant Mobile Executive PWA Service Worker (#45) */
const CACHE_NAME = 'elephant-pwa-v1';
const OFFLINE_ASSETS = ['/', '/mobile', '/manifest.webmanifest', '/brand/symbol-dark.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(OFFLINE_ASSETS)).catch(() => undefined),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.url.includes('/api/')) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit ?? caches.match('/mobile'))),
  );
});

self.addEventListener('push', (event) => {
  const payload = event.data ? event.data.json() : { title: 'Elephant Buying Signal', body: 'A stakeholder opened your Deal Room.' };
  event.waitUntil(
    self.registration.showNotification(payload.title || 'Elephant Signal', {
      body: payload.body || 'New high-intent activity detected.',
      icon: '/brand/symbol-dark.png',
    }),
  );
});
