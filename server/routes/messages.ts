import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { UPLOAD_SUBDIRS } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { isNanoBotUserId, triggerNanoBotReply } from '../nanoAi.ts';
import { getClientIp, resolveSafeUploadPath } from '../security.ts';
import { deleteMegaFileByUrl, isMegaMediaUrl, saveUploadedMedia } from '../megaStorage.ts';
import { getMediaKindFromMime, uploadMessageMedia } from '../uploads.ts';

const router = Router();

const sendMessageSchema = z.object({
  receiverId: z.number().int().positive(),
  body: z.string().trim().max(1000).optional().default(''),
  sharedPostId: z.number().int().positive().optional(),
  replyToId: z.number().int().positive().optional(),
  mediaUrl: z.union([
    z.string().regex(/^\/uploads\/messages\/[\w.-]+$/),
    z.string().regex(/^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/),
    z.string().url(),
  ]).optional(),
  mediaKind: z.enum(['image', 'video', 'audio']).optional(),
}).refine((value) => Boolean(value.mediaUrl) === Boolean(value.mediaKind));

const editMessageSchema = z.object({
  body: z.string().trim().min(1).max(1000),
});

const messageReactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

function isBlockedPair(db: ReturnType<typeof getDb>, firstUserId: number, secondUserId: number): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM user_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
  `).get(firstUserId, secondUserId, secondUserId, firstUserId));
}

router.post('/upload', requireAuth, uploadMessageMedia.single('media'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Choose an image, video, or audio file to send.' });
    return;
  }
  const mediaUrl = await saveUploadedMedia('messages', req.file);
  res.status(201).json({
    mediaUrl,
    mediaKind: getMediaKindFromMime(req.file.mimetype),
  });
});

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
      if (!peer || peer.is_banned === 1) return null;

      const last = db.prepare(`
        SELECT id, sender_id, body, shared_post_id, media_kind, unsent_at, created_at
        FROM messages
        WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
        ORDER BY created_at DESC
        LIMIT 1
      `).get(viewerId, peer_id, peer_id, viewerId) as {
        id: number; sender_id: number; body: string; shared_post_id: number | null;
        media_kind: 'image' | 'video' | 'audio' | null; unsent_at: number | null; created_at: number;
      };

      const unread = db.prepare(`
        SELECT COUNT(*) AS cnt FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL AND unsent_at IS NULL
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
          body: last.unsent_at
            ? 'Message unsent'
            : last.body || (last.shared_post_id
              ? 'Shared a post'
              : last.media_kind === 'audio'
                ? 'Voice message'
                : last.media_kind
                  ? `Sent a ${last.media_kind}`
                  : ''),
          createdAt: last.created_at,
        },
        unreadCount: unread.cnt,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.lastMessage.createdAt - a.lastMessage.createdAt);

  res.json({ conversations });
});

// GET /api/messages/resolve/:username — resolve a username (e.g. nano_ai, legacy alias nanobot) to peerId for DM deep links
router.get('/resolve/:username', requireAuth, (req: AuthedRequest, res) => {
  const rawUsername = String(req.params.username || '').trim().toLowerCase();
  const username = rawUsername === 'nanobot' ? 'nano_ai' : rawUsername;
  if (!username) {
    res.status(400).json({ error: 'Username required.' });
    return;
  }
  const db = getDb();
  const peer = db
    .prepare('SELECT id, username, display_name, avatar_url, has_badge FROM users WHERE LOWER(username) = ? AND is_banned = 0 LIMIT 1')
    .get(username) as
    | { id: number; username: string; display_name: string; avatar_url: string; has_badge: number }
    | undefined;
  if (!peer) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({
    peer: {
      id: peer.id,
      username: peer.username,
      displayName: peer.display_name,
      avatarUrl: peer.avatar_url,
      hasBadge: peer.has_badge === 1,
    },
  });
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
    SELECT id, username, display_name, avatar_url, has_badge, show_activity
    FROM users WHERE id = ? AND is_banned = 0
  `).get(peerId) as {
    id: number; username: string; display_name: string; avatar_url: string; has_badge: number; show_activity: number;
  } | undefined;

  if (!peer || isBlockedPair(db, viewerId, peerId)) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  if (req.user!.show_activity !== 0) {
    db.prepare(`
      UPDATE messages SET read_at = ?
      WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
    `).run(Date.now(), peerId, viewerId);
  }

  const rows = db.prepare(`
    SELECT
      m.id, m.sender_id, m.receiver_id, m.body, m.shared_post_id, m.created_at,
      m.edited_at, m.unsent_at, m.reply_to_id, m.media_url, m.media_kind, m.read_at,
      reply.body AS reply_body, reply.sender_id AS reply_sender_id, reply.unsent_at AS reply_unsent_at,
      p.post_type AS shared_post_type,
      p.caption AS shared_caption,
      p.media_url AS shared_media_url,
      p.media_kind AS shared_media_kind,
      pu.username AS shared_author_username,
      pu.avatar_url AS shared_author_avatar
    FROM messages m
    LEFT JOIN messages reply ON reply.id = m.reply_to_id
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
    edited_at: number | null;
    unsent_at: number | null;
    reply_to_id: number | null;
    media_url: string | null;
    media_kind: 'image' | 'video' | 'audio' | null;
    read_at: number | null;
    reply_body: string | null;
    reply_sender_id: number | null;
    reply_unsent_at: number | null;
  }>;

  const reactionRows = rows.length > 0
    ? db.prepare(`
        SELECT message_id, user_id, emoji, COUNT(*) OVER (PARTITION BY message_id, emoji) AS reaction_count
        FROM message_reactions
        WHERE message_id IN (${rows.map(() => '?').join(',')})
      `).all(...rows.map((row) => row.id)) as Array<{
        message_id: number; user_id: number; emoji: string; reaction_count: number;
      }>
    : [];
  const typing = db.prepare(`
    SELECT 1 FROM message_typing t
    JOIN users u ON u.id = t.user_id AND u.show_activity = 1
    WHERE t.user_id = ? AND t.peer_id = ? AND t.updated_at > ?
  `).get(peerId, viewerId, Date.now() - 8000);

  res.json({
    peer: {
      id: peer.id,
      username: peer.username,
      displayName: peer.display_name,
      avatarUrl: peer.avatar_url,
      hasBadge: peer.has_badge === 1,
    },
    isPeerTyping: Boolean(typing),
    messages: rows.map((r) => ({
      id: r.id,
      fromSelf: r.sender_id === viewerId,
      body: r.body,
      createdAt: r.created_at,
      editedAt: r.edited_at,
      isUnsent: Boolean(r.unsent_at),
      readAt: r.sender_id === viewerId && peer.show_activity !== 0 ? r.read_at : null,
      replyTo: r.reply_to_id
        ? {
            id: r.reply_to_id,
            body: r.reply_unsent_at ? '' : r.reply_body || '',
            fromSelf: r.reply_sender_id === viewerId,
          }
        : null,
      mediaUrl: r.media_url,
      mediaKind: r.media_kind,
      reactions: reactionRows
        .filter((reaction) => reaction.message_id === r.id)
        .reduce<Array<{ emoji: string; count: number; reactedByMe: boolean }>>((items, reaction) => {
          const item = items.find((value) => value.emoji === reaction.emoji);
          if (item) {
            item.reactedByMe ||= reaction.user_id === viewerId;
          } else {
            items.push({
              emoji: reaction.emoji,
              count: reaction.reaction_count,
              reactedByMe: reaction.user_id === viewerId,
            });
          }
          return items;
        }, []),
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

  const { receiverId, body, sharedPostId, replyToId, mediaUrl, mediaKind } = parsed.data;
  if (!body && !sharedPostId && !mediaUrl) {
    res.status(400).json({ error: 'Write a message or attach media or a post to share.' });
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

  if (!receiver || receiver.is_banned === 1 || isBlockedPair(db, req.user!.id, receiverId)) {
    res.status(404).json({ error: 'Recipient not found or unavailable.' });
    return;
  }

  let replyTo: { id: number; sender_id: number; body: string } | undefined;
  if (replyToId) {
    replyTo = db.prepare(`
      SELECT id, sender_id, body FROM messages
      WHERE id = ? AND unsent_at IS NULL
        AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
    `).get(replyToId, req.user!.id, receiverId, receiverId, req.user!.id) as
      | { id: number; sender_id: number; body: string }
      | undefined;
    if (!replyTo) {
      res.status(404).json({ error: 'The message you are replying to is unavailable.' });
      return;
    }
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
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, reply_to_id, media_url, media_kind, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.user!.id, receiverId, body, sharedPostId || null, replyTo?.id || null, mediaUrl || null, mediaKind || null, now);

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
      : mediaKind === 'audio'
        ? 'Sent you a voice message'
        : mediaUrl
          ? 'Sent you media'
          : 'Sent you a message';

  const messageId = Number(info.lastInsertRowid);
  const recipientIsNanoBot = isNanoBotUserId(receiverId);

  if (recipientIsNanoBot) {
    // Mark user's message as read instantly and trigger self-aware Nano AI response asynchronously
    db.prepare('UPDATE messages SET read_at = ? WHERE id = ?').run(now, messageId);
    void triggerNanoBotReply({
      viewerId: req.user!.id,
      viewerMessageId: messageId,
      userText: body,
      mediaKind: mediaKind ?? null,
      hasSharedPost: Boolean(sharedPostId),
    });
  } else {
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
  }

  res.status(201).json({
    message: {
      id: messageId,
      fromSelf: true,
      body,
      createdAt: now,
      editedAt: null,
      isUnsent: false,
      readAt: recipientIsNanoBot ? now : null,
      replyTo: replyTo
        ? { id: replyTo.id, body: replyTo.body, fromSelf: replyTo.sender_id === req.user!.id }
        : null,
      mediaUrl: mediaUrl || null,
      mediaKind: mediaKind || null,
      reactions: [],
      sharedPost,
    },
  });
});

router.patch('/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const messageId = Number(req.params.messageId);
  const parsed = editMessageSchema.safeParse(req.body);
  if (!Number.isInteger(messageId) || messageId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid message edit.' });
    return;
  }

  const db = getDb();
  const message = db.prepare(`
    SELECT sender_id, created_at, unsent_at
    FROM messages WHERE id = ?
  `).get(messageId) as { sender_id: number; created_at: number; unsent_at: number | null } | undefined;
  if (!message || message.sender_id !== req.user!.id || message.unsent_at) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (Date.now() - message.created_at > 15 * 60 * 1000) {
    res.status(400).json({ error: 'Messages can only be edited for 15 minutes after sending.' });
    return;
  }

  const editedAt = Date.now();
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(parsed.data.body, editedAt, messageId);
  res.json({ id: messageId, body: parsed.data.body, editedAt });
});

router.delete('/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }

  const db = getDb();
  const message = db.prepare(`
    SELECT sender_id, unsent_at, media_url FROM messages WHERE id = ?
  `).get(messageId) as { sender_id: number; unsent_at: number | null; media_url: string | null } | undefined;
  if (!message || message.sender_id !== req.user!.id || message.unsent_at) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  if (message.media_url) {
    const remaining = db.prepare(`
      SELECT COUNT(*) AS count FROM messages WHERE media_url = ? AND id != ?
    `).get(message.media_url, messageId) as { count: number };
    if (remaining.count === 0) {
      if (isMegaMediaUrl(message.media_url)) {
        void deleteMegaFileByUrl(message.media_url);
      } else {
        const filename = message.media_url.split('/').pop() || '';
        const mediaPath = resolveSafeUploadPath(UPLOAD_SUBDIRS.messages, filename);
        if (!mediaPath) {
          res.status(500).json({ error: 'Could not safely remove this message attachment.' });
          return;
        }
        try {
          fs.unlinkSync(mediaPath);
        } catch (err) {
          if (!(err instanceof Error) || !('code' in err) || err.code !== 'ENOENT') {
            throw err;
          }
        }
      }
    }
  }

  const unsentAt = Date.now();
  db.prepare(`
    UPDATE messages
    SET body = '', shared_post_id = NULL, media_url = NULL, media_kind = NULL, unsent_at = ?
    WHERE id = ?
  `).run(unsentAt, messageId);
  db.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(messageId);
  res.json({ id: messageId, isUnsent: true, unsentAt });
});

router.post('/:messageId/reaction', requireAuth, (req: AuthedRequest, res) => {
  const messageId = Number(req.params.messageId);
  const parsed = messageReactionSchema.safeParse(req.body);
  if (!Number.isInteger(messageId) || messageId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid reaction.' });
    return;
  }

  const db = getDb();
  const message = db.prepare(`
    SELECT sender_id, receiver_id, unsent_at
    FROM messages WHERE id = ?
  `).get(messageId) as { sender_id: number; receiver_id: number; unsent_at: number | null } | undefined;
  if (
    !message ||
    (message.sender_id !== req.user!.id && message.receiver_id !== req.user!.id) ||
    message.unsent_at ||
    isBlockedPair(db, message.sender_id, message.receiver_id)
  ) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  const existing = db.prepare(`
    SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?
  `).get(messageId, req.user!.id) as { emoji: string } | undefined;
  let emoji: string | null = parsed.data.emoji;
  if (existing?.emoji === emoji) {
    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(messageId, req.user!.id);
    emoji = null;
  } else {
    db.prepare(`
      INSERT INTO message_reactions (message_id, user_id, emoji, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
    `).run(messageId, req.user!.id, emoji, Date.now());
  }

  res.json({ emoji });
});

router.post('/typing/:peerId', requireAuth, (req: AuthedRequest, res) => {
  const peerId = Number(req.params.peerId);
  const parsed = z.object({ isTyping: z.boolean() }).safeParse(req.body);
  if (!Number.isInteger(peerId) || peerId <= 0 || !parsed.success || peerId === req.user!.id) {
    res.status(400).json({ error: 'Invalid typing status.' });
    return;
  }

  const db = getDb();
  const peer = db.prepare(`
    SELECT id FROM users WHERE id = ? AND is_banned = 0
  `).get(peerId);
  if (!peer || isBlockedPair(db, req.user!.id, peerId)) {
    res.status(404).json({ error: 'Conversation unavailable.' });
    return;
  }

  if (parsed.data.isTyping && req.user!.show_activity !== 0) {
    db.prepare(`
      INSERT INTO message_typing (user_id, peer_id, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id, peer_id) DO UPDATE SET updated_at = excluded.updated_at
    `).run(req.user!.id, peerId, Date.now());
  } else {
    db.prepare('DELETE FROM message_typing WHERE user_id = ? AND peer_id = ?').run(req.user!.id, peerId);
  }
  res.status(204).end();
});

export default router;
