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

export function getVapidStatus(): { ready: boolean; source: 'env' | 'auto' } {
  ensureVapidConfigured();
  const hasEnvKeys = Boolean(
    (process.env.VAPID_PUBLIC_KEY || '').trim() && (process.env.VAPID_PRIVATE_KEY || '').trim()
  );
  return { ready: true, source: hasEnvKeys ? 'env' : 'auto' };
}

export async function dispatchWebPush(
  recipientId: number,
  payload: {
    notificationId?: number;
    actorId?: number | null;
    type: NotificationType;
    title: string;
    body: string;
    url: string;
    silent?: boolean;
  }
): Promise<{ sent: number; failed: number; lastError?: string }> {
  ensureVapidConfigured();
  const db = getDb();

  // Check DND / snooze and per-category push preferences
  const pref = db
    .prepare(`
      SELECT
        snoozed_until,
        push_messages,
        push_groups,
        push_likes,
        push_comments,
        push_nantags,
        push_shares
      FROM notification_prefs
      WHERE user_id = ?
    `)
    .get(recipientId) as
    | {
        snoozed_until: number;
        push_messages?: number;
        push_groups?: number;
        push_likes?: number;
        push_comments?: number;
        push_nantags?: number;
        push_shares?: number;
      }
    | undefined;
  const isSnoozed = Boolean(pref && pref.snoozed_until > Date.now());

  const groupMatch = /^\/messages\?group=(\d+)/.exec(payload.url || '');
  const groupId = groupMatch ? Number(groupMatch[1]) : null;
  const isGroupMessage = payload.type === 'message' && Number.isInteger(groupId) && (groupId as number) > 0;

  // Check category opt-out (defaults to enabled when no preference row exists)
  if (pref && payload.type !== 'system') {
    if (isGroupMessage && pref.push_groups === 0) return { sent: 0, failed: 0 };
    if (payload.type === 'message' && !isGroupMessage && pref.push_messages === 0) return { sent: 0, failed: 0 };
    if (payload.type === 'like' && pref.push_likes === 0) return { sent: 0, failed: 0 };
    if (payload.type === 'comment' && pref.push_comments === 0) return { sent: 0, failed: 0 };
    if (payload.type === 'nantag' && pref.push_nantags === 0) return { sent: 0, failed: 0 };
    if (payload.type === 'share' && pref.push_shares === 0) return { sent: 0, failed: 0 };
  }

  // Check sender mute (never block self-triggered test/system alerts)
  const isMuted =
    payload.type !== 'system' && payload.actorId
      ? Boolean(
          db
            .prepare('SELECT 1 FROM notification_mutes WHERE user_id = ? AND muted_actor_id = ?')
            .get(recipientId, payload.actorId)
        )
      : false;

  if (payload.type !== 'system' && (isSnoozed || isMuted)) {
    return { sent: 0, failed: 0 };
  }

  const subs = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?')
    .all(recipientId) as Array<{ id: number; endpoint: string; p256dh: string; auth: string }>;

  const oneSignalAppId = (
    process.env.ONESIGNAL_APP_ID || 'd0e6e090-5122-4ed3-a4e1-e897273d0b32'
  ).trim();
  const oneSignalApiKey = (process.env.ONESIGNAL_REST_API_KEY || '').trim();
  const hasOneSignal = Boolean(oneSignalAppId && oneSignalApiKey);

  if (subs.length === 0 && !hasOneSignal) {
    return { sent: 0, failed: 0, lastError: 'No active push subscription found for this account.' };
  }

  let actorAvatar = '/pwa-192x192.png';
  let actorName = payload.title;
  let actorUsername = '';
  let recentLines: Array<{ sender: string; text: string }> = [];

  if (payload.actorId) {
    const actor = db
      .prepare('SELECT display_name, username, avatar_url FROM users WHERE id = ?')
      .get(payload.actorId) as { display_name: string; username: string; avatar_url: string } | undefined;
    if (actor) {
      actorUsername = actor.username || '';
      actorName = actor.display_name || actor.username || payload.title;
      const rawAvatar = (actor.avatar_url || '').trim();
      if (
        rawAvatar &&
        !rawAvatar.startsWith('/src/') &&
        (rawAvatar.startsWith('https://') || rawAvatar.startsWith('/'))
      ) {
        actorAvatar = rawAvatar;
      }
    }
    if (!isGroupMessage && subs.length > 0 && payload.type !== 'system') {
      const grouped = db
        .prepare(`
          SELECT body FROM notifications
          WHERE recipient_id = ? AND actor_id = ? AND type = ? AND read_at IS NULL
          ORDER BY created_at DESC
          LIMIT 3
        `)
        .all(recipientId, payload.actorId, payload.type) as Array<{ body: string }>;
      recentLines = grouped
        .reverse()
        .map((g) => ({ sender: actorUsername || actorName, text: g.body }))
        .filter((g) => g.text);
    }
  }

  const isDm = payload.type === 'message';
  const groupTag = isGroupMessage
    ? `nanogram-group-${groupId}`
    : isDm && payload.actorId
      ? `nanogram-dm-${payload.actorId}`
      : payload.actorId && payload.type !== 'system'
        ? `nanogram-actor-${payload.actorId}-${payload.type}`
        : `nanogram-${payload.notificationId || Date.now()}`;

  // Use sender's username as the notification title for direct social events
  const displayTitle =
    !isGroupMessage && actorUsername && (isDm || payload.type === 'like' || payload.type === 'comment' || payload.type === 'nantag' || payload.type === 'share')
      ? `@${actorUsername}`
      : payload.title;

  const displayBody =
    payload.body && payload.body.trim().length > 0
      ? payload.body.trim()
      : payload.title;

  const jsonPayload = JSON.stringify({
    notificationId: payload.notificationId,
    actorId: payload.actorId ?? null,
    actorName,
    actorUsername,
    groupId: isGroupMessage ? groupId : null,
    title: displayTitle,
    body: displayBody,
    url: payload.url,
    type: payload.type,
    tag: groupTag,
    icon: actorAvatar,
    badge: '/pwa-192x192.png',
    silent: Boolean(payload.silent),
    timestamp: Date.now(),
    lines: recentLines,
    canReply: isDm && (isGroupMessage || Boolean(payload.actorId)),
    canMute: Boolean(payload.actorId) && !isGroupMessage && payload.type !== 'system',
  });

  let sent = 0;
  let failed = 0;
  let lastError: string | undefined;

  if (subs.length > 0) {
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
            {
              TTL: 60 * 60 * 24,
              urgency: 'high',
            }
          );
          sent += 1;
        } catch (err) {
          failed += 1;
          const pushErr = err as { statusCode?: number; body?: string; message?: string };
          const statusCode = pushErr.statusCode;
          const errBody = String(pushErr.body || pushErr.message || '').slice(0, 180);
          lastError = statusCode ? `Push service returned ${statusCode}: ${errBody}` : errBody || 'Push delivery failed.';
          console.warn(`[Nanogram Push] Failed for user ${recipientId} (sub ${sub.id}): ${lastError}`);
          if (
            statusCode === 404 ||
            statusCode === 410 ||
            (statusCode === 403 && errBody.includes('VapidPkHashMismatch')) ||
            (statusCode === 400 && errBody.includes('VAPID'))
          ) {
            db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
          }
        }
      })
    );
  }

  // Optional native Android/iOS push via OneSignal (for Median.co APKs configured with OneSignal)
  if (hasOneSignal) {
    try {
      const baseUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const safePath = payload.url && payload.url.startsWith('/') ? payload.url : '/notifications';
      const launchUrl = baseUrl.startsWith('https://') ? `${baseUrl}${safePath}` : undefined;
      const largeIcon = actorAvatar.startsWith('https://')
        ? actorAvatar
        : baseUrl.startsWith('https://') && actorAvatar.startsWith('/')
          ? `${baseUrl}${actorAvatar}`
          : undefined;

      const authHeader = oneSignalApiKey.startsWith('os_v2_')
        ? `Key ${oneSignalApiKey}`
        : `Basic ${oneSignalApiKey}`;

      const osRes = await fetch('https://api.onesignal.com/notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify({
          app_id: oneSignalAppId,
          target_channel: 'push',
          include_aliases: { external_id: [String(recipientId)] },
          headings: { en: displayTitle },
          contents: { en: displayBody },
          priority: 10,
          ...(launchUrl ? { data: { targetUrl: launchUrl, url: launchUrl } } : {}),
          ...(largeIcon ? { large_icon: largeIcon } : {}),
          android_group: groupTag,
        }),
      });
      if (osRes.ok) {
        const osJson = (await osRes.json().catch(() => null)) as {
          id?: string;
          errors?: unknown;
        } | null;
        if (osJson && osJson.id) {
          sent += 1;
        } else if (osJson?.errors) {
          failed += 1;
          lastError = `OneSignal: ${JSON.stringify(osJson.errors).slice(0, 140)}`;
        } else {
          sent += 1;
        }
      } else {
        const errText = await osRes.text().catch(() => '');
        failed += 1;
        lastError = `OneSignal returned ${osRes.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`;
      }
    } catch (err) {
      failed += 1;
      lastError = (err as Error).message || 'OneSignal push failed.';
    }
  }

  return { sent, failed, lastError };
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
    actorId: params.actorId ?? null,
    type: params.type,
    title: params.title.slice(0, 120),
    body: cleanBody,
    url: targetUrl,
  });

  return notificationId;
}
