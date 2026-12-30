const SHELL_CACHE = 'nanogram-shell-v7';
const API_CACHE = 'nanogram-api-v7';
const MEDIA_CACHE = 'nanogram-media-v7';
const MAX_MEDIA_ENTRIES = 120;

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

  // Never cache Firebase Auth handlers, live calls, messages, or admin/auth API endpoints
  if (
    url.pathname.startsWith('/__/') ||
    url.pathname.startsWith('/api/auth/') ||
    url.pathname.startsWith('/api/admin/') ||
    url.pathname.startsWith('/api/calls/') ||
    url.pathname.startsWith('/api/messages') ||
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

// Real Web Push notification handler (native grouped cards with inline Reply / Mark as read / Mute)
self.addEventListener('push', (event) => {
  let payload = {
    notificationId: null,
    actorId: null,
    actorName: 'Nanogram',
    actorUsername: '',
    groupId: null,
    postId: null,
    type: 'system',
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
    canLike: false,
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

  // Format grouped multi-line preview when several unread alerts arrive from the same person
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
      placeholder: payload.postId ? 'Reply to comment...' : 'Reply...',
    });
  }
  if (payload.canLike) {
    actions.push({ action: 'like', title: 'Like ❤️' });
  }
  actions.push({ action: 'mark_read', title: 'Mark as Read' });
  if (actions.length < 3 && payload.canMute) {
    actions.push({ action: 'mute', title: 'Mute' });
  }

  const safeIcon =
    typeof payload.icon === 'string' &&
    payload.icon &&
    !payload.icon.startsWith('/src/') &&
    (payload.icon.startsWith('https://') || payload.icon.startsWith('/'))
      ? payload.icon
      : '/pwa-192x192.png';

  const notifOptions = {
    body: bodyText,
    icon: safeIcon,
    badge: '/pwa-192x192.png',
    tag: payload.tag || 'nanogram-alert',
    renotify: !payload.silent,
    silent: Boolean(payload.silent),
    requireInteraction: false,
    timestamp: payload.timestamp || Date.now(),
    vibrate: payload.silent ? undefined : [180, 70, 180],
    actions,
    data: {
      url: payload.url || '/notifications',
      notificationId: payload.notificationId || null,
      actorId: payload.actorId || null,
      actorUsername: payload.actorUsername || '',
      groupId: payload.groupId || null,
      postId: payload.postId || null,
      type: payload.type || 'system',
      tag: payload.tag || 'nanogram-alert',
    },
  };

  event.waitUntil(
    self.registration
      .showNotification(payload.title || 'Nanogram', notifOptions)
      .catch(() =>
        self.registration.showNotification(payload.title || 'Nanogram', {
          body: bodyText || 'New notification on Nanogram',
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: payload.tag || 'nanogram-alert',
          data: notifOptions.data,
        })
      )
  );
});

// Handle tapping notification or its Reply / Mark as Read / Mute actions
self.addEventListener('notificationclick', (event) => {
  const action = event.action || '';
  const data = event.notification.data || {};
  event.notification.close();

  const targetPath = data.url || '/notifications';
  const safePath =
    typeof targetPath === 'string' && targetPath.startsWith('/') ? targetPath : '/notifications';
  const targetUrl = new URL(safePath, self.location.origin).href;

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

  if (action === 'like') {
    event.waitUntil(
      fetch('/api/notifications/quick-like', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
        body: JSON.stringify({
          postId: data.postId || null,
          actorId: data.actorId || null,
          groupId: data.groupId || null,
          notificationId: data.notificationId || null,
        }),
      })
        .then(() =>
          self.registration.showNotification('Liked ❤️', {
            body: data.postId ? 'You liked this post.' : `Sent ❤️ to ${data.actorUsername ? '@' + data.actorUsername : 'chat'}.`,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: data.tag || 'nanogram-like-confirm',
            silent: true,
            data: { url: safePath },
          })
        )
        .catch(() => {})
    );
    return;
  }

  if (action === 'reply' && event.reply && (data.groupId || data.actorId || data.postId)) {
    const replyText = String(event.reply).trim();
    if (replyText) {
      const replyRequest =
        data.type === 'comment' && data.postId
          ? fetch(`/api/posts/${Number(data.postId)}/comments`, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
              body: JSON.stringify({ body: replyText }),
            })
          : data.groupId
            ? fetch(`/api/groups/${Number(data.groupId)}/messages`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
                body: JSON.stringify({ body: replyText }),
              })
            : fetch('/api/messages', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
                body: JSON.stringify({ receiverId: Number(data.actorId), body: replyText }),
              });

      const readBody = data.notificationId
        ? { ids: [data.notificationId] }
        : data.actorId
          ? { actorId: data.actorId }
          : {};

      event.waitUntil(
        (async () => {
          try {
            const res = await replyRequest;
            if (!res.ok) {
              throw new Error(`Reply failed (${res.status})`);
            }
            await fetch('/api/notifications/mark-read', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
              body: JSON.stringify(readBody),
            }).catch(() => {});

            const confirmTitle = data.groupId
              ? 'Reply sent to circle'
              : data.actorUsername
                ? `Sent to @${data.actorUsername}`
                : 'Reply sent';
            await self.registration.showNotification(confirmTitle, {
              body: replyText,
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: data.tag || 'nanogram-reply-confirm',
              silent: true,
              data: { url: safePath },
            });
          } catch {
            await self.registration.showNotification("Couldn't send reply", {
              body: 'Tap to open Nanogram and finish sending your message.',
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: data.tag || 'nanogram-reply-error',
              data: { url: safePath },
            });
          }
        })()
      );
      return;
    }
  }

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

// Automatically re-register push subscription if the browser rotates keys/endpoint
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        let appServerKey = event.oldSubscription?.options?.applicationServerKey;
        if (!appServerKey) {
          const res = await fetch('/api/notifications/vapid-public-key', {
            credentials: 'include',
          });
          if (!res.ok) return;
          const { publicKey } = await res.json();
          if (typeof publicKey !== 'string' || !publicKey) return;
          const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
          const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
          const raw = atob(base64);
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          appServerKey = bytes;
        }
        const renewed = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
        const json = renewed.toJSON();
        if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;
        await fetch('/api/notifications/subscribe', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Nanogram' },
          body: JSON.stringify({
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          }),
        });
      } catch {
        // silent fail — app will re-sync on next open
      }
    })()
  );
});
