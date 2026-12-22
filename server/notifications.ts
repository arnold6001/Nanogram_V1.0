import * as webpushNs from 'web-push';
import { getDb } from './db.ts';

const webpush = (webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs;

export type NotificationType =
  | 'message'
  | 'like'
  | 'comment'
  | 'nantag'
  | 'share'
  | 'badge'
  | 'admin'
  | 'system';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedVapid: VapidKeys | null = null;
let vapidConfigured = false;

function getOrCreateVapidKeys(): VapidKeys {
  if (cachedVapid) return cachedVapid;

  const subject = (process.env.VAPID_SUBJECT || 'mailto:support@nanogram.app').trim();
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();

  if (envPublic && envPrivate) {
    cachedVapid = { publicKey: envPublic, privateKey: envPrivate, subject };
    return cachedVapid;
  }

  const db = getDb();
  const pubRow = db.prepare("SELECT value FROM app_config WHERE key = 'vapid_public_key'").get() as
    | { value: string }
    | undefined;
  const privRow = db.prepare("SELECT value FROM app_config WHERE key = 'vapid_private_key'").get() as
    | { value: string }
    | undefined;

  if (pubRow?.value && privRow?.value) {
    cachedVapid = { publicKey: pubRow.value, privateKey: privRow.value, subject };
    return cachedVapid;
  }

  const generated = webpush.generateVAPIDKeys();
  const upsert = db.prepare(`
    INSERT INTO app_config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  upsert.run('vapid_public_key', generated.publicKey);
  upsert.run('vapid_private_key', generated.privateKey);

  cachedVapid = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };
  return cachedVapid;
}

export function ensureVapidConfigured(): VapidKeys {
  const keys = getOrCreateVapidKeys();
  if (!vapidConfigured) {
    webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
    vapidConfigured = true;
  }
  return keys;
}

export function getPublicVapidKey(): string {
  return ensureVapidConfigured().publicKey;
}

export async function dispatchWebPush(
  recipientId: number,
  payload: {
    notificationId?: number;
    type: NotificationType;
    title: string;
    body: string;
    url: string;
  }
): Promise<{ sent: number; failed: number }> {
  ensureVapidConfigured();
  const db = getDb();
  const subs = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?')
    .all(recipientId) as Array<{ id: number; endpoint: string; p256dh: string; auth: string }>;

  if (subs.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const jsonPayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    type: payload.type,
    tag: payload.type === 'message' ? `nanogram-dm-${payload.url}` : `nanogram-${payload.notificationId || Date.now()}`,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
  });

  let sent = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          jsonPayload,
          { TTL: 60 * 60 * 24 }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
        }
      }
    })
  );

  return { sent, failed };
}

export function createAndPushNotification(params: {
  recipientId: number;
  actorId?: number | null;
  type: NotificationType;
  title: string;
  body?: string;
  targetUrl?: string;
  postId?: number | null;
}): number | null {
  if (params.actorId && params.actorId === params.recipientId) {
    return null;
  }

  const db = getDb();
  const now = Date.now();
  const cleanBody = (params.body || '').trim().slice(0, 240);
  const targetUrl = params.targetUrl && params.targetUrl.startsWith('/') ? params.targetUrl : '/';

  const info = db
    .prepare(`
      INSERT INTO notifications (recipient_id, actor_id, type, title, body, target_url, post_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      params.recipientId,
      params.actorId ?? null,
      params.type,
      params.title.slice(0, 120),
      cleanBody,
      targetUrl,
      params.postId ?? null,
      now
    );

  const notificationId = Number(info.lastInsertRowid);

  // Fire-and-forget Web Push delivery so API responses stay fast
  void dispatchWebPush(params.recipientId, {
    notificationId,
    type: params.type,
    title: params.title.slice(0, 120),
    body: cleanBody,
    url: targetUrl,
  });

  return notificationId;
}
