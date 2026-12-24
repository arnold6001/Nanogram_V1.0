const SHELL_CACHE = 'nanogram-shell-v3';
const API_CACHE = 'nanogram-api-v3';
const MEDIA_CACHE = 'nanogram-media-v3';
const MAX_MEDIA_ENTRIES = 80;

const SHELL_ASSETS = [
  '/',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
];

const CACHEABLE_API_PREFIXES = [
  '/api/posts',
  '/api/chronicles',
  '/api/insights',
  '/api/saved-posts',
  '/api/users/',
  '/api/notifications',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, API_CACHE, MEDIA_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const toDelete = keys.slice(0, keys.length - maxEntries);
      await Promise.all(toDelete.map((req) => cache.delete(req)));
    }
  } catch {
    // ignore trim errors on constrained devices
  }
}

// Offline-first service worker optimized for zero-data / low-bundle SIM access (Safaricom, Airtel, etc.)
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never cache Firebase Auth handlers or admin/auth API endpoints
  if (
    url.pathname.startsWith('/__/') ||
    url.pathname.startsWith('/api/auth/') ||
    url.pathname.startsWith('/api/admin/') ||
    url.pathname.startsWith('/api/v2/')
  ) {
    return;
  }

  // Navigation requests: network-first, fall back to cached app shell so app opens with 0 MB data
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || (await caches.match('/')))
    );
    return;
  }

  // Safe read-only API endpoints: network-first with cached fallback for offline feed browsing
  if (
    url.origin === self.location.origin &&
    CACHEABLE_API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(API_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (cached) return cached;
          return new Response(
            JSON.stringify({ offline: true, error: 'You are currently offline. Showing saved content.' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        })
    );
    return;
  }

  // Uploaded & MEGA media images: cache-first with bounded LRU cap for zero-data viewing
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/uploads/') || url.pathname.startsWith('/api/media/'))
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res.ok && res.headers.get('content-type')?.startsWith('image/')) {
              const copy = res.clone();
              caches
                .open(MEDIA_CACHE)
                .then((cache) => cache.put(req, copy).then(() => trimCache(MEDIA_CACHE, MAX_MEDIA_ENTRIES)))
                .catch(() => {});
            }
            return res;
          })
          .catch(() => cached || Response.error());
      })
    );
    return;
  }

  // Static app bundles, icons, and fonts: stale-while-revalidate
  if (
    url.origin === self.location.origin &&
    (SHELL_ASSETS.includes(url.pathname) || url.pathname.startsWith('/assets/'))
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // Google Fonts caching for consistent offline typography
  if (
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached || Response.error());
      })
    );
  }
});

// Real Web Push notification handler (shows inside OS / mobile notification shade)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Nanogram',
    body: 'You have a new notification.',
    url: '/notifications',
    tag: 'nanogram-alert',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Nanogram', {
      body: payload.body || '',
      icon: payload.icon || '/pwa-192x192.png',
      badge: payload.badge || '/pwa-192x192.png',
      tag: payload.tag || 'nanogram-alert',
      renotify: true,
      data: { url: payload.url || '/notifications' },
    })
  );
});

// Tapping a notification focuses an existing Nanogram window or opens the target route
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = (event.notification.data && event.notification.data.url) || '/notifications';
  const safePath = typeof targetPath === 'string' && targetPath.startsWith('/') ? targetPath : '/notifications';
  const targetUrl = new URL(safePath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'NANOGRAM_NAVIGATE', url: safePath });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
