import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { getClientIp } from '../security.ts';

const router = Router();

const sendMessageSchema = z.object({
  receiverId: z.number().int().positive(),
  body: z.string().trim().max(1000).optional().default(''),
  sharedPostId: z.number().int().positive().optional(),
});

function isBlockedPair(db: ReturnType<typeof getDb>, firstUserId: number, secondUserId: number): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM user_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
  `).get(firstUserId, secondUserId, secondUserId, firstUserId));
}

// GET /api/messages/conversations
router.get('/conversations', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;

  const peers = db.prepare(`
    SELECT DISTINCT
      CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS peer_id
    FROM messages
    WHERE sender_id = ? OR receiver_id = ?
  `).all(viewerId, viewerId, viewerId) as Array<{ peer_id: number }>;

  const conversations = peers
    .map(({ peer_id }) => {
      if (isBlockedPair(db, viewerId, peer_id)) return null;
      const peer = db.prepare(`
        SELECT id, username, display_name, avatar_url, has_badge, is_banned, role
        FROM users WHERE id = ?
      `).get(peer_id) as
        | { id: number; username: string; display_name: string; avatar_url: string; has_badge: number; is_banned: number; role: string }
        | undefined;
      if (!peer || peer.role !== 'user' || peer.is_banned === 1) return null;

      const last = db.prepare(`
        SELECT id, sender_id, body, shared_post_id, created_at
        FROM messages
        WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
        ORDER BY created_at DESC
        LIMIT 1
      `).get(viewerId, peer_id, peer_id, viewerId) as {
        id: number; sender_id: number; body: string; shared_post_id: number | null; created_at: number;
      };

      const unread = db.prepare(`
        SELECT COUNT(*) AS cnt FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
      `).get(peer_id, viewerId) as { cnt: number };

      return {
        peer: {
          id: peer.id,
          username: peer.username,
          displayName: peer.display_name,
          avatarUrl: peer.avatar_url,
          hasBadge: peer.has_badge === 1,
        },
        lastMessage: {
          id: last.id,
          fromSelf: last.sender_id === viewerId,
          body: last.body || (last.shared_post_id ? 'Shared a post' : ''),
          createdAt: last.created_at,
        },
        unreadCount: unread.cnt,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.lastMessage.createdAt - a.lastMessage.createdAt);

  res.json({ conversations });
});

// GET /api/messages/thread/:peerId
router.get('/thread/:peerId', requireAuth, (req: AuthedRequest, res) => {
  const peerId = Number(req.params.peerId);
  if (!Number.isInteger(peerId) || peerId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;

  const peer = db.prepare(`
    SELECT id, username, display_name, avatar_url, has_badge
    FROM users WHERE id = ? AND role = 'user' AND is_banned = 0
  `).get(peerId) as { id: number; username: string; display_name: string; avatar_url: string; has_badge: number } | undefined;

  if (!peer || isBlockedPair(db, viewerId, peerId)) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  db.prepare(`
    UPDATE messages SET read_at = ?
    WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
  `).run(Date.now(), peerId, viewerId);

  const rows = db.prepare(`
    SELECT
      m.id, m.sender_id, m.receiver_id, m.body, m.shared_post_id, m.created_at,
      p.post_type AS shared_post_type,
      p.caption AS shared_caption,
      p.media_url AS shared_media_url,
      p.media_kind AS shared_media_kind,
      pu.username AS shared_author_username,
      pu.avatar_url AS shared_author_avatar
    FROM messages m
    LEFT JOIN posts p ON p.id = m.shared_post_id
    LEFT JOIN users pu ON pu.id = p.user_id
    WHERE (m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?)
    ORDER BY m.created_at ASC
    LIMIT 200
  `).all(viewerId, peerId, peerId, viewerId) as Array<{
    id: number;
    sender_id: number;
    receiver_id: number;
    body: string;
    shared_post_id: number | null;
    created_at: number;
    shared_post_type: 'post' | 'insight' | null;
    shared_caption: string | null;
    shared_media_url: string | null;
    shared_media_kind: 'image' | 'video' | null;
    shared_author_username: string | null;
    shared_author_avatar: string | null;
  }>;

  res.json({
    peer: {
      id: peer.id,
      username: peer.username,
      displayName: peer.display_name,
      avatarUrl: peer.avatar_url,
      hasBadge: peer.has_badge === 1,
    },
    messages: rows.map((r) => ({
      id: r.id,
      fromSelf: r.sender_id === viewerId,
      body: r.body,
      createdAt: r.created_at,
      sharedPost: r.shared_post_id
        ? {
            id: r.shared_post_id,
            postType: r.shared_post_type || 'post',
            caption: r.shared_caption || '',
            mediaUrl: r.shared_media_url || '',
            mediaKind: r.shared_media_kind || 'image',
            authorUsername: r.shared_author_username || 'user',
            authorAvatarUrl: r.shared_author_avatar || '',
          }
        : null,
    })),
  });
});

// POST /api/messages
router.post('/', requireAuth, (req: AuthedRequest, res) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid message payload.' });
    return;
  }

  const { receiverId, body, sharedPostId } = parsed.data;
  if (!body && !sharedPostId) {
    res.status(400).json({ error: 'Write a message or attach a post to share.' });
    return;
  }
  if (receiverId === req.user!.id) {
    res.status(400).json({ error: 'You cannot message yourself.' });
    return;
  }

  const db = getDb();
  const receiver = db.prepare(`
    SELECT id, username, role, is_banned FROM users WHERE id = ?
  `).get(receiverId) as { id: number; username: string; role: string; is_banned: number } | undefined;

  if (!receiver || receiver.role !== 'user' || receiver.is_banned === 1 || isBlockedPair(db, req.user!.id, receiverId)) {
    res.status(404).json({ error: 'Recipient not found or unavailable.' });
    return;
  }

  let sharedPost: {
    id: number;
    postType: 'post' | 'insight';
    caption: string;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    authorUsername: string;
    authorAvatarUrl: string;
  } | null = null;

  if (sharedPostId) {
    const p = db.prepare(`
      SELECT p.id, p.post_type, p.caption, p.media_url, p.media_kind, u.username, u.avatar_url
      FROM posts p
      JOIN users u ON u.id = p.user_id
      WHERE p.id = ?
    `).get(sharedPostId) as
      | {
          id: number; post_type: 'post' | 'insight'; caption: string;
          media_url: string; media_kind: 'image' | 'video'; username: string; avatar_url: string;
        }
      | undefined;

    if (!p) {
      res.status(404).json({ error: 'The post you tried to share no longer exists.' });
      return;
    }

    db.prepare('UPDATE posts SET shares_count = shares_count + 1 WHERE id = ?').run(sharedPostId);
    sharedPost = {
      id: p.id,
      postType: p.post_type,
      caption: p.caption,
      mediaUrl: p.media_url,
      mediaKind: p.media_kind,
      authorUsername: p.username,
      authorAvatarUrl: p.avatar_url,
    };
  }

  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.user!.id, receiverId, body, sharedPostId || null, now);

  if (sharedPostId) {
    recordActivityLog({
      level: 'info',
      category: 'message',
      action: 'post_shared_dm',
      actorUsername: req.user!.username,
      targetLabel: `@${receiver.username}`,
      details: `Shared post:${sharedPostId} via DM.`,
      ipAddress: getClientIp(req),
    });
  }

  const notifBody = body
    ? body.slice(0, 120)
    : sharedPost
      ? `Shared a ${sharedPost.postType === 'insight' ? 'Insight' : 'post'} with you`
      : 'Sent you a message';

  createAndPushNotification({
    recipientId: receiverId,
    actorId: req.user!.id,
    type: sharedPostId && !body ? 'share' : 'message',
    title: sharedPostId && !body
      ? `${req.user!.username} shared a ${sharedPost?.postType === 'insight' ? 'Insight' : 'post'}`
      : `${req.user!.username} sent you a message`,
    body: notifBody,
    targetUrl: `/messages?peer=${req.user!.id}`,
    postId: sharedPostId ?? null,
  });

  res.status(201).json({
    message: {
      id: Number(info.lastInsertRowid),
      fromSelf: true,
      body,
      createdAt: now,
      sharedPost,
    },
  });
});

export default router;
