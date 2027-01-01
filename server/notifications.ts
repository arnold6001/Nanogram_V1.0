import * as webpushNs from 'web-push';
import { getDb } from './db.ts';
import { emitRealtimeEvent } from './realtime.ts';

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

import { APP_PUBLIC_ORIGIN } from './config.ts';

const DEFAULT_PUBLIC_ORIGIN = APP_PUBLIC_ORIGIN;
const DEFAULT_ONESIGNAL_APP_ID = 'd0e6e090-5122-4ed3-a4e1-e897273d0b32';

function readOneSignalConfig(): { appId: string; apiKey: string; configured: boolean } {
  const appId = (process.env.ONESIGNAL_APP_ID || DEFAULT_ONESIGNAL_APP_ID)
    .trim()
    .replace(/^['"]|['"]$/g, '');
  const apiKey = (process.env.ONESIGNAL_REST_API_KEY || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/^(?:key|basic|bearer)\s+/i, '')
    .trim();
  return { appId, apiKey, configured: Boolean(appId && apiKey) };
}

export function getOneSignalStatus(): { configured: boolean; hasAppId: boolean; hasRestKey: boolean } {
  const cfg = readOneSignalConfig();
  return { configured: cfg.configured, hasAppId: Boolean(cfg.appId), hasRestKey: Boolean(cfg.apiKey) };
}

export async function dispatchWebPush(
  recipientId: number,
  payload: {
    notificationId?: number;
    actorId?: number | null;
    postId?: number | null;
    type: NotificationType;
    title: string;
    body: string;
    url: string;
    silent?: boolean;
    baseUrl?: string;
    isCall?: boolean;
    callId?: string;
    buttons?: Array<{ id: string; text: string }>;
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

  const osConfig = readOneSignalConfig();
  const oneSignalAppId = osConfig.appId;
  const rawOneSignalApiKey = osConfig.apiKey;
  const hasOneSignal = osConfig.configured;

  if (subs.length === 0 && !hasOneSignal) {
    return {
      sent: 0,
      failed: 0,
      lastError:
        'ONESIGNAL_REST_API_KEY is not active on this server yet. Save a fresh App API Key in AI Studio Secrets, tap Apply changes, and republish.',
    };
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

  const isCommentNotif = payload.type === 'comment' && Boolean(payload.postId);
  const canReplyFromShade = (isDm && (isGroupMessage || Boolean(payload.actorId))) || isCommentNotif;
  const canLikeFromShade = Boolean(payload.postId) || isDm;

  const jsonPayload = JSON.stringify({
    notificationId: payload.notificationId,
    actorId: payload.actorId ?? null,
    actorName,
    actorUsername,
    groupId: isGroupMessage ? groupId : null,
    postId: payload.postId ?? null,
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
    canReply: canReplyFromShade,
    canLike: canLikeFromShade,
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
    const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      rawOneSignalApiKey
    );
    const looksLikeFirebaseKey = rawOneSignalApiKey.startsWith('AIza');
    const looksLikePublicKey = rawOneSignalApiKey.includes('BEGIN PUBLIC KEY');

    if (looksLikeUuid) {
      failed += 1;
      lastError =
        'ONESIGNAL_REST_API_KEY looks like an App ID, not an API key. Open OneSignal → Settings → API keys and IDs → Add Key, save it in AI Studio Secrets, tap Apply changes, and republish.';
    } else if (looksLikePublicKey) {
      failed += 1;
      lastError =
        'ONESIGNAL_REST_API_KEY contains the Identity Verification Public Key instead of an App API Key. In OneSignal → API keys and IDs, tap "+ Add key" under API Keys (starts with os_v2_), save it as ONESIGNAL_REST_API_KEY, and also turn Token Identity Verification OFF.';
    } else if (looksLikeFirebaseKey) {
      failed += 1;
      lastError =
        'ONESIGNAL_REST_API_KEY looks like a Firebase Web key. Copy an App API Key from OneSignal → Settings → API keys and IDs → Add Key, save it in AI Studio Secrets, tap Apply changes, and republish.';
    } else {
      try {
        const rawBaseUrl = (payload.baseUrl || process.env.APP_URL || DEFAULT_PUBLIC_ORIGIN)
          .trim()
          .replace(/\/+$/, '');
        const baseUrl = rawBaseUrl.startsWith('https://') ? rawBaseUrl : DEFAULT_PUBLIC_ORIGIN;
        const safePath = payload.url && payload.url.startsWith('/') ? payload.url : '/notifications';
        const launchUrl = `${baseUrl}${safePath}`;
        const largeIcon = actorAvatar.startsWith('https://')
          ? actorAvatar
          : actorAvatar.startsWith('/')
            ? `${baseUrl}${actorAvatar}`
            : undefined;
        const groupSummary = isDm
          ? '$[notif_count] new messages'
          : '$[notif_count] new notifications';

        const oneSignalChannelId = (process.env.ONESIGNAL_ANDROID_CHANNEL_ID || '')
          .trim()
          .replace(/^['"]|['"]$/g, '');

        const osButtons: Array<{ id: string; text: string }> =
          payload.buttons && payload.buttons.length > 0
            ? payload.buttons
            : (() => {
                const list: Array<{ id: string; text: string }> = [];
                if (canReplyFromShade) list.push({ id: 'reply', text: 'Reply' });
                if (canLikeFromShade) list.push({ id: 'like', text: 'Like' });
                list.push({ id: 'mark_read', text: 'Mark read' });
                return list;
              })();

        const commonPayload = {
          app_id: oneSignalAppId,
          headings: { en: displayTitle },
          contents: { en: displayBody },
          ...(payload.isCall ? { subtitle: { en: 'Incoming call' } } : isGroupMessage ? { subtitle: { en: 'Group chat' } } : {}),
          app_url: launchUrl,
          url: launchUrl,
          small_icon: 'ic_stat_onesignal_default',
          priority: 10,
          ttl: payload.isCall ? 45 : 86400,
          android_visibility: 1,
          android_accent_color: payload.isCall ? 'FF10B981' : 'FF1D63FF',
          ...(oneSignalChannelId ? { android_channel_id: oneSignalChannelId } : {}),
          android_group: payload.isCall && payload.callId ? `nanogram-call-${payload.callId}` : groupTag,
          android_group_message: { en: groupSummary },
          thread_id: payload.isCall && payload.callId ? `nanogram-call-${payload.callId}` : groupTag,
          ios_interruption_level: payload.isCall ? 'time-sensitive' : payload.silent ? 'passive' : 'active',
          mutable_content: true,
          ...(largeIcon ? { large_icon: largeIcon } : {}),
          ...(osButtons.length > 0 ? { buttons: osButtons.slice(0, 3) } : {}),
          data: {
            targetUrl: launchUrl,
            url: launchUrl,
            type: payload.type,
            actorId: payload.actorId ?? null,
            groupId: isGroupMessage ? groupId : null,
            postId: payload.postId ?? null,
            ...(payload.isCall ? { isCall: true, callId: payload.callId || '' } : {}),
            ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
          },
        };

        // Minimal rock-solid OneSignal v5 payload (omits optional UI fields that can trigger 400 on some apps)
        const osV5MinimalBody = JSON.stringify({
          app_id: oneSignalAppId,
          target_channel: 'push',
          include_aliases: { external_id: [String(recipientId)] },
          headings: { en: displayTitle },
          contents: { en: displayBody },
          priority: 10,
          ttl: 86400,
          android_visibility: 1,
          data: {
            targetUrl: launchUrl,
            url: launchUrl,
            type: payload.type,
            ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
          },
        });

        const osV5Body = JSON.stringify({
          ...commonPayload,
          target_channel: 'push',
          include_aliases: { external_id: [String(recipientId)] },
        });

        const osLegacyBody = JSON.stringify({
          ...commonPayload,
          channel_for_external_user_ids: 'push',
          include_external_user_ids: [String(recipientId)],
        });

        const primaryScheme = rawOneSignalApiKey.startsWith('os_v2_') ? 'Key' : 'Basic';
        const alternateScheme = primaryScheme === 'Key' ? 'Basic' : 'Key';

        let usedScheme = primaryScheme;
        let osRes = await fetch('https://api.onesignal.com/notifications', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `${primaryScheme} ${rawOneSignalApiKey}`,
          },
          body: osV5Body,
        });

        if (osRes.status === 401) {
          usedScheme = alternateScheme;
          osRes = await fetch('https://api.onesignal.com/notifications', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `${alternateScheme} ${rawOneSignalApiKey}`,
            },
            body: osV5Body,
          });
        }

        // If full payload returned 400 (e.g. rejected button/app_url/icon field), retry with minimal v5 payload
        if (osRes.status === 400) {
          const firstErr = await osRes.text().catch(() => '');
          console.warn(`[Nanogram OneSignal] Full payload 400 for user ${recipientId}: ${firstErr.slice(0, 180)}`);
          osRes = await fetch('https://api.onesignal.com/notifications', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `${usedScheme} ${rawOneSignalApiKey}`,
            },
            body: osV5MinimalBody,
          });
        }

        let osJson: { id?: string; recipients?: number; errors?: unknown } | null = osRes.ok
          ? ((await osRes.json().catch(() => null)) as {
              id?: string;
              recipients?: number;
              errors?: unknown;
            } | null)
          : null;

        // Automatic fallback to classic OneSignal REST API endpoint (include_external_user_ids)
        if (!osRes.ok || (osJson && typeof osJson.recipients === 'number' && osJson.recipients === 0)) {
          if (osRes.status !== 401) {
            const legacyRes = await fetch('https://onesignal.com/api/v1/notifications', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `${usedScheme} ${rawOneSignalApiKey}`,
              },
              body: osLegacyBody,
            });
            if (legacyRes.ok) {
              const legacyJson = (await legacyRes.json().catch(() => null)) as {
                id?: string;
                recipients?: number;
                errors?: unknown;
              } | null;
              if (legacyJson && (legacyJson.id || typeof legacyJson.recipients === 'number')) {
                osRes = legacyRes;
                osJson = legacyJson;
              }
            }
          }
        }

        if (osRes.ok) {
          if (osJson && osJson.id) {
            if (typeof osJson.recipients === 'number' && osJson.recipients === 0) {
              failed += 1;
              lastError =
                'OneSignal key worked, but no Android device is subscribed to this account yet. Open the Median APK, allow notifications, and sign in again.';
            } else {
              sent += 1;
            }
          } else if (osJson?.errors) {
            const errStr = JSON.stringify(osJson.errors).slice(0, 140);
            failed += 1;
            lastError = errStr.toLowerCase().includes('not subscribed')
              ? 'OneSignal key worked, but this account has no subscribed Android device yet. Open the rebuilt Median APK and allow notifications.'
              : `OneSignal: ${errStr}`;
          } else {
            sent += 1;
          }
        } else if (osRes.status === 401) {
          failed += 1;
          lastError =
            'OneSignal rejected ONESIGNAL_REST_API_KEY (401). Save a fresh App API Key in AI Studio Settings → Secrets, tap Apply changes, and republish.';
        } else {
          const errText = await osRes.text().catch(() => '');
          failed += 1;
          lastError = `OneSignal returned ${osRes.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`;
          console.warn(`[Nanogram OneSignal] Delivery failed for user ${recipientId}: ${lastError}`);
        }
      } catch (err) {
        failed += 1;
        lastError = (err as Error).message || 'OneSignal push failed.';
      }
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
  isCall?: boolean;
  callId?: string;
  buttons?: Array<{ id: string; text: string }>;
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

  // Push instantly over open SSE stream so in-app banner & badge appear with zero delay
  let actorUsername = '';
  let actorAvatarUrl = '';
  if (params.actorId) {
    const actorRow = db
      .prepare('SELECT username, avatar_url FROM users WHERE id = ?')
      .get(params.actorId) as { username?: string; avatar_url?: string } | undefined;
    actorUsername = actorRow?.username || '';
    actorAvatarUrl = actorRow?.avatar_url || '';
  }

  emitRealtimeEvent([params.recipientId], 'notification:new', {
    id: notificationId,
    type: params.type,
    title: actorUsername && params.type !== 'system' ? `@${actorUsername}` : params.title.slice(0, 120),
    body: cleanBody || params.title.slice(0, 120),
    targetUrl,
    actorId: params.actorId ?? null,
    avatarUrl: actorAvatarUrl,
    createdAt: now,
  });

  // Fire-and-forget Web Push / OneSignal delivery so API responses stay fast
  void dispatchWebPush(params.recipientId, {
    notificationId,
    actorId: params.actorId ?? null,
    postId: params.postId ?? null,
    type: params.type,
    title: params.title.slice(0, 120),
    body: cleanBody,
    url: targetUrl,
    isCall: params.isCall,
    callId: params.callId,
    buttons: params.buttons,
  });

  return notificationId;
}

export function retractUnreadRepostNotification(
  recipientId: number,
  actorId: number,
  postId: number
): number {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id FROM notifications
       WHERE recipient_id = ?
         AND actor_id = ?
         AND type = 'share'
         AND post_id = ?
         AND read_at IS NULL
         AND (LOWER(title) LIKE '%reposted your%' OR LOWER(body) LIKE 'reposted your%')`
    )
    .all(recipientId, actorId, postId) as Array<{ id: number }>;

  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(`DELETE FROM notifications WHERE id IN (${placeholders})`).run(...ids);

  const unreadRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND read_at IS NULL')
    .get(recipientId) as { cnt: number };

  emitRealtimeEvent([recipientId], 'notification:removed', {
    ids,
    unreadCount: unreadRow.cnt,
  });

  return ids.length;
}

