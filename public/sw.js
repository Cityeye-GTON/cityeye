/* CityEye service worker
 *
 * Scope: conservative by design. We cache static assets for offline shell,
 * but NEVER cache API responses — city data has to stay fresh so the gov
 * and contractor views don't act on stale tickets.
 *
 * Also handles background sync for the offline report queue: the page
 * enqueues reports in IndexedDB while offline, then triggers a sync tag
 * once connectivity returns and we POST them one by one.
 */

const CACHE_VERSION = 'cityeye-v1';
const STATIC_ASSETS = [
  '/manifest.json',
  '/map',
  '/report',
  '/feed',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache =>
      cache.addAll(STATIC_ASSETS).catch(err => {
        // Pre-cache is best-effort — don't fail the install.
        console.warn('[sw] precache failed:', err?.message);
      })
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept API calls — citizens seeing stale reports is worse than
  // a network error, and the Supabase / Next auth flow needs fresh data.
  if (url.pathname.startsWith('/api/')) return;

  // Only handle GETs
  if (request.method !== 'GET') return;

  // Network-first for same-origin navigations, with cache fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then(cache => cache.put(request, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(request).then(cached => cached || caches.match('/map')))
    );
    return;
  }

  // Cache-first for static assets (js/css/images/fonts)
  if (/\.(?:js|css|woff2?|ttf|otf|png|jpg|jpeg|svg|webp|ico)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(res => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then(cache => cache.put(request, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});

/* --- Background sync: offline report queue --- */

self.addEventListener('sync', event => {
  if (event.tag === 'cityeye-flush-offline-reports') {
    event.waitUntil(notifyClientsToFlush());
  }
});

async function notifyClientsToFlush() {
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({ type: 'cityeye.flush-offline-queue' });
  }
}
