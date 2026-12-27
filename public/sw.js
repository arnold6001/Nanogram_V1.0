const SHELL_CACHE = 'nanogram-shell-v4';
const API_CACHE = 'nanogram-api-v4';
const MEDIA_CACHE = 'nanogram-media-v4';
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

// Real Web Push notification handler (Android/WhatsApp-style grouped cards with Reply / Mark as read / Mute)
self.addEventListener('push', (event) => {
  let payload = {
    notificationId: null,
    actorId: null,
    actorName: 'Nanogram',
    title: 'Nanogram',
    body: 'You have a new notification.',
    url: '/notifications',
    tag: 'nanogram-alert',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    silent: false,
    timestamp: Date.now(),
    lines: [],
    canReply: false,
    canMute: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  // Format grouped multi-line preview when several unread messages arrive from the same person
  const stackedLines = Array.isArray(payload.lines) ? payload.lines : [];
  const bodyText =
    stackedLines.length > 1
      ? stackedLines.map((line) => `~ ${line.sender || payload.actorName}: ${line.text}`).join('\n')
      : payload.body || '';

  const actions = [];
  if (payload.canReply) {
    actions.push({
      action: 'reply',
      type: 'text',
      title: 'Reply',
      placeholder: 'Write a reply...',
    });
  }
  actions.push({ action: 'mark_read', title: 'Mark as read' });
  if (payload.canMute) {
    actions.push({ action: 'mute', title: 'Mute' });
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Nanogram', {
      body: bodyText,
      icon: payload.icon || '/pwa-192x192.png',
      badge: payload.badge || '/pwa-192x192.png',
      tag: payload.tag || 'nanogram-alert',
      renotify: !payload.silent,
      silent: Boolean(payload.silent),
      timestamp: payload.timestamp || Date.now(),
      vibrate: payload.silent ? undefined : [140, 60, 140],
      actions,
      data: {
        url: payload.url || '/notifications',
        notificationId: payload.notificationId || null,
        actorId: payload.actorId || null,
      },
    })
  );
});

// Handle tapping notification or its Reply / Mark as read / Mute actions
self.addEventListener('notificationclick', (event) => {
  const action = event.action || '';
  const data = event.notification.data || {};
  event.notification.close();

  if (action === 'mark_read') {
    const body = data.actorId
      ? { actorId: data.actorId }
      : data.notificationId
        ? { ids: [data.notificationId] }
        : {};
    event.waitUntil(
      fetch('/api/notifications/mark-read', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
        body: JSON.stringify(body),
      }).catch(() => {})
    );
    return;
  }

  if (action === 'mute' && data.actorId) {
    event.waitUntil(
      fetch('/api/notifications/mute', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
        body: JSON.stringify({ actorId: data.actorId, muted: true }),
      }).catch(() => {})
    );
    return;
  }

  if (action === 'reply' && event.reply && data.actorId) {
    const replyText = String(event.reply).trim();
    if (replyText) {
      event.waitUntil(
        Promise.allSettled([
          fetch('/api/messages', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
            body: JSON.stringify({ receiverId: data.actorId, body: replyText }),
          }),
          fetch('/api/notifications/mark-read', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
            body: JSON.stringify({ actorId: data.actorId }),
          }),
        ])
      );
      return;
    }
  }

  const targetPath = data.url || '/notifications';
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
