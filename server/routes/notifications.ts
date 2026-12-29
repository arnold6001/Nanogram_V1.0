import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import {
  dispatchWebPush,
  getPublicVapidKey,
} from '../notifications.ts';
import { getClientIp } from '../security.ts';

const router = Router();

const subscribeSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine(
      (val) => val.startsWith('https://') || val.startsWith('http://localhost') || val.startsWith('http://127.0.0.1'),
      'Push endpoint must use HTTPS.'
    ),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(8).max(256),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().max(2048).optional(),
});

const markReadSchema = z.object({
  ids: z.array(z.number().int().positive()).max(100).optional(),
  actorId: z.number().int().positive().optional(),
});

const muteSchema = z.object({
  actorId: z.number().int().positive(),
  muted: z.boolean(),
});

const snoozeSchema = z.object({
  minutes: z.number().int().min(0).max(1440),
});

// GET /api/notifications/vapid-public-key
router.get('/vapid-public-key', requireAuth, (_req, res) => {
  res.json({ publicKey: getPublicVapidKey() });
});

// GET /api/notifications/unread-count
router.get('/unread-count', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const unreadNotif = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND read_at IS NULL')
    .get(userId) as { cnt: number };

  const unreadMessages = db
    .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE receiver_id = ? AND read_at IS NULL AND unsent_at IS NULL')
    .get(userId) as { cnt: number };

  const unreadGroupMessages = db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM group_messages gm
      JOIN group_members mem ON mem.group_id = gm.group_id AND mem.user_id = ?
      WHERE gm.sender_id != ?
        AND gm.unsent_at IS NULL
        AND gm.is_system = 0
        AND gm.created_at > mem.last_read_at
        AND mem.muted = 0
    `)
    .get(userId, userId) as { cnt: number };

  res.json({
    unreadCount: unreadNotif.cnt,
    unreadMessagesCount: unreadMessages.cnt + unreadGroupMessages.cnt,
  });
});

// GET /api/notifications
router.get('/', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const rows = db
    .prepare(`
      SELECT
        n.id, n.type, n.title, n.body, n.target_url, n.post_id, n.read_at, n.created_at,
        a.id AS actor_id, a.username AS actor_username, a.display_name AS actor_display_name,
        a.avatar_url AS actor_avatar_url, a.has_badge AS actor_has_badge,
        p.media_url AS post_media_url, p.media_kind AS post_media_kind, p.post_type AS post_type
      FROM notifications n
      LEFT JOIN users a ON a.id = n.actor_id
      LEFT JOIN posts p ON p.id = n.post_id
      WHERE n.recipient_id = ?
      ORDER BY n.created_at DESC
      LIMIT 80
    `)
    .all(userId) as Array<{
    id: number;
    type: string;
    title: string;
    body: string;
    target_url: string;
    post_id: number | null;
    read_at: number | null;
    created_at: number;
    actor_id: number | null;
    actor_username: string | null;
    actor_display_name: string | null;
    actor_avatar_url: string | null;
    actor_has_badge: number | null;
    post_media_url: string | null;
    post_media_kind: 'image' | 'video' | null;
    post_type: 'post' | 'insight' | null;
  }>;

  const unreadNotif = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND read_at IS NULL')
    .get(userId) as { cnt: number };

  const unreadMessages = db
    .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE receiver_id = ? AND read_at IS NULL')
    .get(userId) as { cnt: number };

  const subsCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?')
    .get(userId) as { cnt: number };

  const mutedRows = db
    .prepare('SELECT muted_actor_id FROM notification_mutes WHERE user_id = ?')
    .all(userId) as Array<{ muted_actor_id: number }>;

  const prefRow = db
    .prepare('SELECT snoozed_until FROM notification_prefs WHERE user_id = ?')
    .get(userId) as { snoozed_until: number } | undefined;

  const viewerFollowingRows = db
    .prepare('SELECT following_id FROM nantags WHERE follower_id = ?')
    .all(userId) as Array<{ following_id: number }>;
  const viewerFollowingSet = new Set(viewerFollowingRows.map((r) => r.following_id));

  res.json({
    unreadCount: unreadNotif.cnt,
    unreadMessagesCount: unreadMessages.cnt,
    subscriptionCount: subsCount.cnt,
    mutedActorIds: mutedRows.map((m) => m.muted_actor_id),
    snoozedUntil: prefRow && prefRow.snoozed_until > Date.now() ? prefRow.snoozed_until : 0,
    notifications: rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      targetUrl: r.target_url,
      readAt: r.read_at,
      createdAt: r.created_at,
      actor: r.actor_id
        ? {
            id: r.actor_id,
            username: r.actor_username || 'user',
            displayName: r.actor_display_name || r.actor_username || 'User',
            avatarUrl: r.actor_avatar_url || '',
            hasBadge: r.actor_has_badge === 1,
            isNantagged: viewerFollowingSet.has(r.actor_id),
          }
        : null,
      postPreview:
        r.post_id && r.post_media_url
          ? {
              id: r.post_id,
              mediaUrl: r.post_media_url,
              mediaKind: r.post_media_kind || 'image',
              postType: r.post_type || 'post',
            }
          : null,
    })),
  });
});

// GET /api/notifications/suggestions — "People you don't nantag back" & "Nantag suggestions" with mutuals
router.get('/suggestions', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const getMutuals = (targetId: number) => {
    const rows = db
      .prepare(`
        SELECT u.avatar_url, u.display_name
        FROM nantags mine
        JOIN nantags theirs ON theirs.follower_id = mine.following_id
        JOIN users u ON u.id = mine.following_id
        WHERE mine.follower_id = ? AND theirs.following_id = ? AND u.id != ? AND u.is_banned = 0
        LIMIT 3
      `)
      .all(userId, targetId, targetId) as Array<{ avatar_url: string; display_name: string }>;
    const countRow = db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM nantags mine
        JOIN nantags theirs ON theirs.follower_id = mine.following_id
        WHERE mine.follower_id = ? AND theirs.following_id = ? AND mine.following_id != ?
      `)
      .get(userId, targetId, targetId) as { cnt: number };
    return {
      mutualsCount: countRow.cnt,
      mutualAvatars: rows.map((r) => ({ avatarUrl: r.avatar_url, displayName: r.display_name })),
    };
  };

  // Users who nantag the viewer but the viewer doesn't nantag back yet
  const notBackRows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge
      FROM nantags n
      JOIN users u ON u.id = n.follower_id
      WHERE n.following_id = ?
        AND u.is_banned = 0
        AND u.id != ?
        AND NOT EXISTS (
          SELECT 1 FROM nantags back WHERE back.follower_id = ? AND back.following_id = u.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?)
        )
      ORDER BY n.created_at DESC
      LIMIT 15
    `)
    .all(userId, userId, userId, userId, userId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
  }>;

  const notBackIds = new Set(notBackRows.map((r) => r.id));

  // General suggestions (users viewer doesn't nantag yet)
  const suggestedRows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge
      FROM users u
      WHERE u.is_banned = 0
        AND u.id != ?
        AND LOWER(u.username) NOT IN ('nano_ai', 'nanobot')
        AND NOT EXISTS (
          SELECT 1 FROM nantags f WHERE f.follower_id = ? AND f.following_id = u.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?)
        )
      ORDER BY u.created_at DESC
      LIMIT 16
    `)
    .all(userId, userId, userId, userId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
  }>;

  res.json({
    notFollowingBack: notBackRows.map((u) => {
      const m = getMutuals(u.id);
      return {
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        avatarUrl: u.avatar_url,
        hasBadge: u.has_badge === 1,
        ...m,
      };
    }),
    suggestions: suggestedRows
      .filter((u) => !notBackIds.has(u.id))
      .slice(0, 8)
      .map((u) => {
        const m = getMutuals(u.id);
        return {
          id: u.id,
          username: u.username,
          displayName: u.display_name,
          avatarUrl: u.avatar_url,
          hasBadge: u.has_badge === 1,
          ...m,
        };
      }),
  });
});

// POST /api/notifications/mark-read
router.post('/mark-read', requireAuth, (req: AuthedRequest, res) => {
  const parsed = markReadSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid mark-read request.' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;
  const now = Date.now();

  if (parsed.data.ids && parsed.data.ids.length > 0) {
    const placeholders = parsed.data.ids.map(() => '?').join(',');
    db.prepare(
      `UPDATE notifications SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL AND id IN (${placeholders})`
    ).run(now, userId, ...parsed.data.ids);
  } else if (parsed.data.actorId) {
    db.prepare(
      'UPDATE notifications SET read_at = ? WHERE recipient_id = ? AND actor_id = ? AND read_at IS NULL'
    ).run(now, userId, parsed.data.actorId);
  } else {
    db.prepare('UPDATE notifications SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL').run(
      now,
      userId
    );
  }

  const unread = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND read_at IS NULL')
    .get(userId) as { cnt: number };

  res.json({ ok: true, unreadCount: unread.cnt });
});

// POST /api/notifications/mute
router.post('/mute', requireAuth, (req: AuthedRequest, res) => {
  const parsed = muteSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid mute request.' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;
  if (parsed.data.muted) {
    db.prepare(`
      INSERT INTO notification_mutes (user_id, muted_actor_id, created_at)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id, muted_actor_id) DO NOTHING
    `).run(userId, parsed.data.actorId, Date.now());
  } else {
    db.prepare('DELETE FROM notification_mutes WHERE user_id = ? AND muted_actor_id = ?').run(
      userId,
      parsed.data.actorId
    );
  }

  const mutedRows = db
    .prepare('SELECT muted_actor_id FROM notification_mutes WHERE user_id = ?')
    .all(userId) as Array<{ muted_actor_id: number }>;

  res.json({ ok: true, mutedActorIds: mutedRows.map((m) => m.muted_actor_id) });
});

// POST /api/notifications/snooze
router.post('/snooze', requireAuth, (req: AuthedRequest, res) => {
  const parsed = snoozeSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid snooze duration.' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;
  const now = Date.now();
  const snoozedUntil = parsed.data.minutes > 0 ? now + parsed.data.minutes * 60 * 1000 : 0;

  db.prepare(`
    INSERT INTO notification_prefs (user_id, snoozed_until, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      snoozed_until = excluded.snoozed_until,
      updated_at = excluded.updated_at
  `).run(userId, snoozedUntil, now);

  res.json({ ok: true, snoozedUntil });
});

// POST /api/notifications/subscribe
router.post('/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const parsed = subscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid push subscription.' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 240);

  db.prepare(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent
  `).run(
    userId,
    parsed.data.endpoint,
    parsed.data.keys.p256dh,
    parsed.data.keys.auth,
    userAgent,
    Date.now()
  );

  const subsCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?')
    .get(userId) as { cnt: number };

  recordActivityLog({
    level: 'info',
    category: 'social',
    action: 'push_subscribed',
    actorUsername: req.user!.username,
    details: 'Device subscribed to Web Push notifications.',
    ipAddress: getClientIp(req),
  });

  res.status(201).json({ ok: true, subscriptionCount: subsCount.cnt });
});

// DELETE /api/notifications/subscribe
router.delete('/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const parsed = unsubscribeSchema.safeParse(req.body || {});
  const db = getDb();
  const userId = req.user!.id;

  if (parsed.success && parsed.data.endpoint) {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(
      userId,
      parsed.data.endpoint
    );
  } else {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
  }

  const subsCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?')
    .get(userId) as { cnt: number };

  res.json({ ok: true, subscriptionCount: subsCount.cnt });
});

// POST /api/notifications/test
router.post('/test', requireAuth, async (req: AuthedRequest, res) => {
  const db = getDb();
  const now = Date.now();
  const userId = req.user!.id;

  const info = db
    .prepare(`
      INSERT INTO notifications (recipient_id, actor_id, type, title, body, target_url, created_at)
      VALUES (?, ?, 'system', 'Push notifications active', 'You will receive alerts for messages, likes, comments, and Nantags.', '/notifications', ?)
    `)
    .run(userId, userId, now);

  const result = await dispatchWebPush(userId, {
    notificationId: Number(info.lastInsertRowid),
    type: 'system',
    title: 'Nanogram',
    body: 'Push notifications are live on this device.',
    url: '/notifications',
  });

  res.json({
    ok: true,
    sent: result.sent,
    failed: result.failed,
  });
});

// DELETE /api/notifications/:id
router.delete('/:id', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }

  const db = getDb();
  db.prepare('DELETE FROM notifications WHERE id = ? AND recipient_id = ?').run(id, req.user!.id);
  res.json({ ok: true });
});

export default router;
