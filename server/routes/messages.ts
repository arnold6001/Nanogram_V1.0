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
import { computePairStreakDays } from '../badges.ts';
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
  viewOnce: z.boolean().optional().default(false),
  isWhisper: z.boolean().optional().default(false),
}).refine((value) => Boolean(value.mediaUrl) === Boolean(value.mediaKind));

const threadPrefsSchema = z.object({
  themeId: z.enum(['berry', 'ocean', 'emerald', 'classic', 'sunset', 'obsidian']).optional(),
  peerNickname: z.string().trim().max(40).optional(),
  whisperMode: z.boolean().optional(),
});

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
        SELECT id, username, display_name, avatar_url, has_badge, is_banned, role, show_activity, last_active_at
        FROM users WHERE id = ?
      `).get(peer_id) as
        | {
            id: number;
            username: string;
            display_name: string;
            avatar_url: string;
            has_badge: number;
            is_banned: number;
            role: string;
            show_activity: number;
            last_active_at: number;
          }
        | undefined;
      if (!peer || peer.is_banned === 1) return null;

      const last = db.prepare(`
        SELECT id, sender_id, body, shared_post_id, media_kind, view_once, is_whisper, unsent_at, created_at
        FROM messages
        WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
        ORDER BY created_at DESC
        LIMIT 1
      `).get(viewerId, peer_id, peer_id, viewerId) as {
        id: number; sender_id: number; body: string; shared_post_id: number | null;
        media_kind: 'image' | 'video' | 'audio' | null; view_once: number; is_whisper: number; unsent_at: number | null; created_at: number;
      };

      const unread = db.prepare(`
        SELECT COUNT(*) AS cnt FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL AND unsent_at IS NULL
      `).get(peer_id, viewerId) as { cnt: number };

      const pref = db.prepare(`
        SELECT peer_nickname FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
      `).get(viewerId, peer_id) as { peer_nickname: string } | undefined;

      const streakDays = computePairStreakDays(db, viewerId, peer_id);
      const isBot = peer.username.toLowerCase() === 'nano_ai' || peer.username.toLowerCase() === 'nanobot';
      const canSeeActivity = peer.show_activity !== 0;
      const now = Date.now();
      const isOnline = isBot || (canSeeActivity && peer.last_active_at > 0 && now - peer.last_active_at < 120_000);
      const lastActiveAt = isBot ? now : canSeeActivity && peer.last_active_at > 0 ? peer.last_active_at : null;
      const isTyping = Boolean(
        db
          .prepare(
            `SELECT 1 FROM message_typing t
             JOIN users u ON u.id = t.user_id AND u.show_activity = 1
             WHERE t.user_id = ? AND t.peer_id = ? AND t.updated_at > ?`
          )
          .get(peer_id, viewerId, now - 8000)
      );

      return {
        peer: {
          id: peer.id,
          username: peer.username,
          displayName: peer.display_name,
          avatarUrl: peer.avatar_url,
          hasBadge: peer.has_badge === 1,
          isOnline,
          lastActiveAt,
          isTyping,
        },
        lastMessage: {
          id: last.id,
          fromSelf: last.sender_id === viewerId,
          body: last.unsent_at
            ? 'Message unsent'
            : last.is_whisper === 1
              ? 'Whisper message'
              : last.body || (last.shared_post_id
                ? 'Shared a post'
                : last.view_once === 1 && last.media_kind
                  ? `Sent a view-once ${last.media_kind === 'video' ? 'video' : 'photo'}`
                  : last.media_kind === 'audio'
                    ? 'Voice message'
                    : last.media_kind
                      ? `Sent a ${last.media_kind === 'image' ? 'photo' : last.media_kind}`
                      : ''),
          createdAt: last.created_at,
        },
        unreadCount: unread.cnt,
        streakDays,
        peerNickname: pref?.peer_nickname || '',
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
    SELECT id, username, display_name, avatar_url, has_badge, show_activity, last_active_at
    FROM users WHERE id = ? AND is_banned = 0
  `).get(peerId) as {
    id: number; username: string; display_name: string; avatar_url: string; has_badge: number; show_activity: number; last_active_at: number;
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
      m.edited_at, m.unsent_at, m.reply_to_id, m.media_url, m.media_kind, m.view_once, m.viewed_once_at,
      m.is_whisper, m.whisper_revealed_at, m.read_at,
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
    view_once: number;
    viewed_once_at: number | null;
    is_whisper: number;
    whisper_revealed_at: number | null;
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

  const myPref = db.prepare(`
    SELECT theme_id, peer_nickname, whisper_mode
    FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(viewerId, peerId) as { theme_id: string; peer_nickname: string; whisper_mode: number } | undefined;

  const peerPref = db.prepare(`
    SELECT peer_nickname FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(peerId, viewerId) as { peer_nickname: string } | undefined;

  const streakDays = computePairStreakDays(db, viewerId, peerId);
  const now = Date.now();
  const isBot = peer.username.toLowerCase() === 'nano_ai' || peer.username.toLowerCase() === 'nanobot';
  const canSeeActivity = peer.show_activity !== 0;
  const isOnline = isBot || (canSeeActivity && peer.last_active_at > 0 && now - peer.last_active_at < 120_000);
  const lastActiveAt = isBot ? now : canSeeActivity && peer.last_active_at > 0 ? peer.last_active_at : null;

  res.json({
    peer: {
      id: peer.id,
      username: peer.username,
      displayName: peer.display_name,
      avatarUrl: peer.avatar_url,
      hasBadge: peer.has_badge === 1,
      isOnline,
      lastActiveAt,
      showActivity: canSeeActivity,
    },
    isPeerTyping: Boolean(typing),
    streakDays,
    threadPrefs: {
      themeId: myPref?.theme_id || 'berry',
      peerNickname: myPref?.peer_nickname || '',
      myNickname: peerPref?.peer_nickname || '',
      whisperMode: myPref?.whisper_mode === 1,
    },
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
      mediaUrl: r.view_once === 1 ? null : r.media_url,
      mediaKind: r.media_kind,
      viewOnce: r.view_once === 1,
      viewedOnceAt: r.viewed_once_at ?? null,
      isWhisper: r.is_whisper === 1,
      whisperRevealedAt: r.whisper_revealed_at ?? null,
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

// PATCH /api/messages/thread/:peerId/prefs — update custom chat theme, nickname, or whisper mode
router.patch('/thread/:peerId/prefs', requireAuth, (req: AuthedRequest, res) => {
  const peerId = Number(req.params.peerId);
  const parsed = threadPrefsSchema.safeParse(req.body);
  if (!Number.isInteger(peerId) || peerId <= 0 || !parsed.success || peerId === req.user!.id) {
    res.status(400).json({ error: 'Invalid chat preference update.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  if (isBlockedPair(db, viewerId, peerId)) {
    res.status(404).json({ error: 'Conversation unavailable.' });
    return;
  }

  const existing = db.prepare(`
    SELECT theme_id, peer_nickname, whisper_mode
    FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(viewerId, peerId) as { theme_id: string; peer_nickname: string; whisper_mode: number } | undefined;

  const nextTheme = parsed.data.themeId ?? existing?.theme_id ?? 'berry';
  const nextNick = parsed.data.peerNickname !== undefined ? parsed.data.peerNickname : existing?.peer_nickname ?? '';
  const nextWhisper = parsed.data.whisperMode !== undefined ? (parsed.data.whisperMode ? 1 : 0) : existing?.whisper_mode ?? 0;

  db.prepare(`
    INSERT INTO dm_thread_prefs (owner_user_id, peer_id, theme_id, peer_nickname, whisper_mode, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, peer_id) DO UPDATE SET
      theme_id = excluded.theme_id,
      peer_nickname = excluded.peer_nickname,
      whisper_mode = excluded.whisper_mode,
      updated_at = excluded.updated_at
  `).run(viewerId, peerId, nextTheme, nextNick, nextWhisper, Date.now());

  const peerPref = db.prepare(`
    SELECT peer_nickname FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(peerId, viewerId) as { peer_nickname: string } | undefined;

  res.json({
    threadPrefs: {
      themeId: nextTheme,
      peerNickname: nextNick,
      myNickname: peerPref?.peer_nickname || '',
      whisperMode: nextWhisper === 1,
    },
  });
});

// POST /api/messages
router.post('/', requireAuth, (req: AuthedRequest, res) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid message payload.' });
    return;
  }

  const { receiverId, body, sharedPostId, replyToId, mediaUrl, mediaKind, viewOnce, isWhisper } = parsed.data;
  const isViewOnce = Boolean(viewOnce && mediaUrl && (mediaKind === 'image' || mediaKind === 'video'));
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
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, reply_to_id, media_url, media_kind, view_once, is_whisper, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.user!.id, receiverId, body, sharedPostId || null, replyTo?.id || null, mediaUrl || null, mediaKind || null, isViewOnce ? 1 : 0, isWhisper ? 1 : 0, now);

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

  const notifBody = isWhisper
    ? 'Sent a whisper message'
    : body
      ? body.slice(0, 120)
      : sharedPost
        ? `Shared a ${sharedPost.postType === 'insight' ? 'Insight' : 'post'} with you`
        : isViewOnce
          ? `Sent you a view-once ${mediaKind === 'video' ? 'video' : 'photo'}`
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
      mediaUrl: isViewOnce ? null : mediaUrl || null,
      mediaKind: mediaKind || null,
      viewOnce: isViewOnce,
      viewedOnceAt: null,
      isWhisper: Boolean(isWhisper),
      whisperRevealedAt: null,
      reactions: [],
      sharedPost,
    },
  });
});

// POST /api/messages/:messageId/view-once — unlock and expire a view-once photo/video atomically
router.post('/:messageId/view-once', requireAuth, (req: AuthedRequest, res) => {
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const message = db.prepare(`
    SELECT id, sender_id, receiver_id, media_url, media_kind, view_once, viewed_once_at, unsent_at
    FROM messages WHERE id = ?
  `).get(messageId) as
    | {
        id: number;
        sender_id: number;
        receiver_id: number;
        media_url: string | null;
        media_kind: 'image' | 'video' | 'audio' | null;
        view_once: number;
        viewed_once_at: number | null;
        unsent_at: number | null;
      }
    | undefined;

  if (
    !message ||
    message.unsent_at ||
    (message.sender_id !== viewerId && message.receiver_id !== viewerId) ||
    isBlockedPair(db, message.sender_id, message.receiver_id)
  ) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  if (message.view_once !== 1 || !message.media_url) {
    res.status(400).json({ error: 'This message is not a view-once media item.' });
    return;
  }

  if (message.sender_id === viewerId) {
    res.status(403).json({ error: 'Only the recipient can open a View Once item.' });
    return;
  }

  if (message.viewed_once_at !== null) {
    res.status(410).json({ error: 'This view-once media has already expired.', expired: true });
    return;
  }

  const now = Date.now();
  const updated = db.prepare(`
    UPDATE messages
    SET viewed_once_at = ?, read_at = COALESCE(read_at, ?)
    WHERE id = ? AND viewed_once_at IS NULL
  `).run(now, now, messageId);

  if (updated.changes === 0) {
    res.status(410).json({ error: 'This view-once media has already expired.', expired: true });
    return;
  }

  res.json({
    mediaUrl: message.media_url,
    mediaKind: message.media_kind,
    viewedOnceAt: now,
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

// POST /api/messages/:messageId/whisper-reveal — mark whisper message revealed by recipient
router.post('/:messageId/whisper-reveal', requireAuth, (req: AuthedRequest, res) => {
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const msg = db.prepare(`
    SELECT id, sender_id, receiver_id, is_whisper, whisper_revealed_at, unsent_at
    FROM messages WHERE id = ?
  `).get(messageId) as
    | { id: number; sender_id: number; receiver_id: number; is_whisper: number; whisper_revealed_at: number | null; unsent_at: number | null }
    | undefined;

  if (
    !msg ||
    msg.unsent_at ||
    msg.is_whisper !== 1 ||
    (msg.sender_id !== viewerId && msg.receiver_id !== viewerId) ||
    isBlockedPair(db, msg.sender_id, msg.receiver_id)
  ) {
    res.status(404).json({ error: 'Whisper message not found.' });
    return;
  }

  const now = Date.now();
  const revealedAt = msg.whisper_revealed_at ?? now;
  db.prepare(`
    UPDATE messages
    SET whisper_revealed_at = COALESCE(whisper_revealed_at, ?),
        read_at = COALESCE(read_at, ?)
    WHERE id = ?
  `).run(now, now, messageId);

  res.json({ id: messageId, whisperRevealedAt: revealedAt });
});

// POST /api/messages/thread/:peerId/whisper-clear — auto-delete whisper messages when leaving chat
router.post('/thread/:peerId/whisper-clear', requireAuth, (req: AuthedRequest, res) => {
  const peerId = Number(req.params.peerId);
  if (!Number.isInteger(peerId) || peerId <= 0) {
    res.status(400).json({ error: 'Invalid peer ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const whisperMsgs = db.prepare(`
    SELECT id, media_url FROM messages
    WHERE is_whisper = 1
      AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
  `).all(viewerId, peerId, peerId, viewerId) as Array<{ id: number; media_url: string | null }>;

  if (whisperMsgs.length === 0) {
    res.json({ clearedCount: 0 });
    return;
  }

  const ids = whisperMsgs.map((m) => m.id);
  db.transaction(() => {
    db.prepare(`DELETE FROM message_reactions WHERE message_id IN (${ids.map(() => '?').join(',')})`).run(...ids);
    db.prepare(`DELETE FROM messages WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids);
  })();

  for (const m of whisperMsgs) {
    if (!m.media_url) continue;
    const rem = db.prepare('SELECT COUNT(*) AS cnt FROM messages WHERE media_url = ?').get(m.media_url) as { cnt: number };
    if (rem.cnt === 0) {
      if (isMegaMediaUrl(m.media_url)) {
        void deleteMegaFileByUrl(m.media_url);
      } else {
        const filename = m.media_url.split('/').pop() || '';
        const mediaPath = resolveSafeUploadPath(UPLOAD_SUBDIRS.messages, filename);
        if (mediaPath) {
          try {
            fs.unlinkSync(mediaPath);
          } catch {
            // ignore missing file
          }
        }
      }
    }
  }

  res.json({ clearedCount: whisperMsgs.length });
});

export default router;
