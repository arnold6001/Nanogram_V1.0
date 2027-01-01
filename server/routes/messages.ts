import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { UPLOAD_SUBDIRS } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { emitRealtimeEvent } from '../realtime.ts';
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
  sharedChronicleId: z.number().int().positive().optional(),
  replyToId: z.number().int().positive().optional(),
  mediaUrl: z.union([
    z.string().regex(/^\/uploads\/messages\/[\w.-]+$/),
    z.string().regex(/^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/),
    z.string().url(),
  ]).optional(),
  mediaKind: z.enum(['image', 'video', 'audio']).optional(),
  viewOnce: z.boolean().optional().default(false),
  isWhisper: z.boolean().optional().default(false),
  isForwarded: z.boolean().optional().default(false),
  aiMode: z.enum(['fast', 'deep']).optional().default('fast'),
}).refine((value) => Boolean(value.mediaUrl) === Boolean(value.mediaKind));

const threadPrefsSchema = z.object({
  themeId: z.enum(['berry', 'ocean', 'emerald', 'classic', 'sunset', 'obsidian']).optional(),
  customBgUrl: z.union([
    z.literal(''),
    z.string().regex(/^\/uploads\/messages\/[\w.-]+$/),
    z.string().regex(/^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/),
    z.string().url(),
  ]).optional(),
  peerNickname: z.string().trim().max(40).optional(),
  whisperMode: z.boolean().optional(),
  folder: z.enum(['primary', 'general']).optional(),
  isPinned: z.boolean().optional(),
  isMarkedUnread: z.boolean().optional(),
  label: z.string().trim().max(24).optional(),
  muteMessages: z.boolean().optional(),
  muteCalls: z.boolean().optional(),
  reminderAt: z.number().int().positive().nullable().optional(),
  reminderNote: z.string().trim().max(120).optional(),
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
    mediaKind: getMediaKindFromMime(req.file.mimetype, req.file.originalname),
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

      const pref = db.prepare(`
        SELECT peer_nickname, folder, is_pinned, is_marked_unread, label, mute_messages, mute_calls, reminder_at, reminder_note, deleted_before_at
        FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
      `).get(viewerId, peer_id) as
        | {
            peer_nickname: string;
            folder: string;
            is_pinned: number;
            is_marked_unread: number;
            label: string;
            mute_messages: number;
            mute_calls: number;
            reminder_at: number | null;
            reminder_note: string;
            deleted_before_at: number;
          }
        | undefined;

      const deletedBeforeAt = pref?.deleted_before_at ?? 0;

      const last = db.prepare(`
        SELECT id, sender_id, body, shared_post_id, shared_chronicle_id, media_kind, view_once, is_whisper, unsent_at, read_at, created_at
        FROM messages
        WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
          AND created_at > ?
        ORDER BY created_at DESC
        LIMIT 1
      `).get(viewerId, peer_id, peer_id, viewerId, deletedBeforeAt) as {
        id: number; sender_id: number; body: string; shared_post_id: number | null; shared_chronicle_id: number | null;
        media_kind: 'image' | 'video' | 'audio' | null; view_once: number; is_whisper: number; unsent_at: number | null; read_at: number | null; created_at: number;
      } | undefined;
      if (!last) return null;

      const unread = db.prepare(`
        SELECT COUNT(*) AS cnt FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL AND unsent_at IS NULL AND created_at > ?
      `).get(peer_id, viewerId, deletedBeforeAt) as { cnt: number };

      const streakDays = computePairStreakDays(db, viewerId, peer_id);
      const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(peer.username.toLowerCase());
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
              : last.body || (last.shared_chronicle_id
                ? 'Shared a Chronicle'
                : last.shared_post_id
                  ? 'Shared a post'
                  : last.view_once === 1 && last.media_kind
                    ? `Sent a view-once ${last.media_kind === 'video' ? 'video' : 'photo'}`
                    : last.media_kind === 'audio'
                      ? 'Voice message'
                      : last.media_kind
                        ? `Sent a ${last.media_kind === 'image' ? 'photo' : last.media_kind}`
                        : ''),
          createdAt: last.created_at,
          readAt: last.sender_id === viewerId && canSeeActivity ? last.read_at : null,
        },
        unreadCount: unread.cnt,
        streakDays,
        peerNickname: pref?.peer_nickname || '',
        folder: pref?.folder === 'general' ? 'general' : 'primary',
        isPinned: pref?.is_pinned === 1,
        isMarkedUnread: pref?.is_marked_unread === 1,
        label: pref?.label || '',
        muteMessages: pref?.mute_messages === 1,
        muteCalls: pref?.mute_calls === 1,
        reminderAt: pref?.reminder_at ?? null,
        reminderNote: pref?.reminder_note || '',
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
        return a.isPinned ? -1 : 1;
      }
      return b.lastMessage.createdAt - a.lastMessage.createdAt;
    });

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

  const myPref = db.prepare(`
    SELECT theme_id, custom_bg_url, peer_nickname, whisper_mode, folder, is_pinned, is_marked_unread, label, mute_messages, mute_calls, reminder_at, reminder_note, deleted_before_at
    FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(viewerId, peerId) as
    | {
        theme_id: string;
        custom_bg_url: string;
        peer_nickname: string;
        whisper_mode: number;
        folder: string;
        is_pinned: number;
        is_marked_unread: number;
        label: string;
        mute_messages: number;
        mute_calls: number;
        reminder_at: number | null;
        reminder_note: string;
        deleted_before_at: number;
      }
    | undefined;

  if (myPref?.is_marked_unread === 1) {
    db.prepare(`
      UPDATE dm_thread_prefs SET is_marked_unread = 0, updated_at = ?
      WHERE owner_user_id = ? AND peer_id = ?
    `).run(Date.now(), viewerId, peerId);
  }

  const deletedBeforeAt = myPref?.deleted_before_at ?? 0;

  if (req.user!.show_activity !== 0) {
    const readAt = Date.now();
    const info = db.prepare(`
      UPDATE messages SET read_at = ?
      WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
    `).run(readAt, peerId, viewerId);
    if (info.changes > 0) {
      emitRealtimeEvent([peerId], 'dm:read', { peerId: viewerId, readAt });
    }
  }

  const rows = db.prepare(`
    SELECT
      m.id, m.sender_id, m.receiver_id, m.body, m.shared_post_id, m.shared_chronicle_id, m.created_at,
      m.edited_at, m.unsent_at, m.reply_to_id, m.media_url, m.media_kind, m.view_once, m.viewed_once_at,
      m.is_whisper, m.whisper_revealed_at, m.is_forwarded, m.read_at,
      reply.body AS reply_body, reply.sender_id AS reply_sender_id, reply.unsent_at AS reply_unsent_at,
      p.post_type AS shared_post_type,
      p.caption AS shared_caption,
      p.media_url AS shared_media_url,
      p.media_kind AS shared_media_kind,
      pu.username AS shared_author_username,
      pu.avatar_url AS shared_author_avatar,
      sc.caption AS shared_chronicle_caption,
      sc.media_url AS shared_chronicle_media_url,
      sc.media_kind AS shared_chronicle_media_kind,
      sc.expires_at AS shared_chronicle_expires_at,
      scu.username AS shared_chronicle_author_username,
      scu.display_name AS shared_chronicle_author_display_name,
      scu.avatar_url AS shared_chronicle_author_avatar
    FROM messages m
    LEFT JOIN messages reply ON reply.id = m.reply_to_id
    LEFT JOIN posts p ON p.id = m.shared_post_id
    LEFT JOIN users pu ON pu.id = p.user_id
    LEFT JOIN chronicles sc ON sc.id = m.shared_chronicle_id
    LEFT JOIN users scu ON scu.id = sc.user_id
    WHERE ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
      AND m.created_at > ?
    ORDER BY m.created_at ASC
    LIMIT 200
  `).all(viewerId, peerId, peerId, viewerId, deletedBeforeAt) as Array<{
    id: number;
    sender_id: number;
    receiver_id: number;
    body: string;
    shared_post_id: number | null;
    shared_chronicle_id: number | null;
    created_at: number;
    shared_post_type: 'post' | 'insight' | null;
    shared_caption: string | null;
    shared_media_url: string | null;
    shared_media_kind: 'image' | 'video' | null;
    shared_author_username: string | null;
    shared_author_avatar: string | null;
    shared_chronicle_caption: string | null;
    shared_chronicle_media_url: string | null;
    shared_chronicle_media_kind: 'image' | 'video' | null;
    shared_chronicle_expires_at: number | null;
    shared_chronicle_author_username: string | null;
    shared_chronicle_author_display_name: string | null;
    shared_chronicle_author_avatar: string | null;
    edited_at: number | null;
    unsent_at: number | null;
    reply_to_id: number | null;
    media_url: string | null;
    media_kind: 'image' | 'video' | 'audio' | null;
    view_once: number;
    viewed_once_at: number | null;
    is_whisper: number;
    whisper_revealed_at: number | null;
    is_forwarded: number;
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

  const peerPref = db.prepare(`
    SELECT peer_nickname FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(peerId, viewerId) as { peer_nickname: string } | undefined;

  const streakDays = computePairStreakDays(db, viewerId, peerId);
  const now = Date.now();
  const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(peer.username.toLowerCase());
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
      customBgUrl: myPref?.custom_bg_url || '',
      peerNickname: myPref?.peer_nickname || '',
      myNickname: peerPref?.peer_nickname || '',
      whisperMode: myPref?.whisper_mode === 1,
      folder: myPref?.folder === 'general' ? 'general' : 'primary',
      isPinned: myPref?.is_pinned === 1,
      isMarkedUnread: false,
      label: myPref?.label || '',
      muteMessages: myPref?.mute_messages === 1,
      muteCalls: myPref?.mute_calls === 1,
      reminderAt: myPref?.reminder_at ?? null,
      reminderNote: myPref?.reminder_note || '',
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
      isForwarded: r.is_forwarded === 1,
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
      sharedChronicle: r.shared_chronicle_id
        ? {
            id: r.shared_chronicle_id,
            caption: r.shared_chronicle_caption || '',
            mediaUrl: r.shared_chronicle_media_url || '',
            mediaKind: r.shared_chronicle_media_kind || 'image',
            authorUsername: r.shared_chronicle_author_username || 'user',
            authorDisplayName: r.shared_chronicle_author_display_name || r.shared_chronicle_author_username || 'Member',
            authorAvatarUrl: r.shared_chronicle_author_avatar || '',
            expired: !r.shared_chronicle_expires_at || r.shared_chronicle_expires_at <= now,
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
    SELECT theme_id, custom_bg_url, peer_nickname, whisper_mode, folder, is_pinned, is_marked_unread, label, mute_messages, mute_calls, reminder_at, reminder_note, deleted_before_at
    FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(viewerId, peerId) as
    | {
        theme_id: string;
        custom_bg_url: string;
        peer_nickname: string;
        whisper_mode: number;
        folder: string;
        is_pinned: number;
        is_marked_unread: number;
        label: string;
        mute_messages: number;
        mute_calls: number;
        reminder_at: number | null;
        reminder_note: string;
        deleted_before_at: number;
      }
    | undefined;

  const nextTheme = parsed.data.themeId ?? existing?.theme_id ?? 'berry';
  const nextCustomBgUrl = parsed.data.customBgUrl !== undefined ? parsed.data.customBgUrl : existing?.custom_bg_url ?? '';
  const nextNick = parsed.data.peerNickname !== undefined ? parsed.data.peerNickname : existing?.peer_nickname ?? '';
  const nextWhisper = parsed.data.whisperMode !== undefined ? (parsed.data.whisperMode ? 1 : 0) : existing?.whisper_mode ?? 0;
  const nextFolder = parsed.data.folder ?? (existing?.folder === 'general' ? 'general' : 'primary');
  const nextPinned = parsed.data.isPinned !== undefined ? (parsed.data.isPinned ? 1 : 0) : existing?.is_pinned ?? 0;
  const nextUnread = parsed.data.isMarkedUnread !== undefined ? (parsed.data.isMarkedUnread ? 1 : 0) : existing?.is_marked_unread ?? 0;
  const nextLabel = parsed.data.label !== undefined ? parsed.data.label : existing?.label ?? '';
  const nextMuteMessages = parsed.data.muteMessages !== undefined ? (parsed.data.muteMessages ? 1 : 0) : existing?.mute_messages ?? 0;
  const nextMuteCalls = parsed.data.muteCalls !== undefined ? (parsed.data.muteCalls ? 1 : 0) : existing?.mute_calls ?? 0;
  const nextReminderAt = parsed.data.reminderAt !== undefined ? parsed.data.reminderAt : existing?.reminder_at ?? null;
  const nextReminderNote =
    parsed.data.reminderNote !== undefined
      ? parsed.data.reminderNote
      : nextReminderAt === null
        ? ''
        : existing?.reminder_note ?? '';

  const now = Date.now();
  db.prepare(`
    INSERT INTO dm_thread_prefs (
      owner_user_id, peer_id, theme_id, custom_bg_url, peer_nickname, whisper_mode,
      folder, is_pinned, is_marked_unread, label, mute_messages, mute_calls,
      reminder_at, reminder_note, deleted_before_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, peer_id) DO UPDATE SET
      theme_id = excluded.theme_id,
      custom_bg_url = excluded.custom_bg_url,
      peer_nickname = excluded.peer_nickname,
      whisper_mode = excluded.whisper_mode,
      folder = excluded.folder,
      is_pinned = excluded.is_pinned,
      is_marked_unread = excluded.is_marked_unread,
      label = excluded.label,
      mute_messages = excluded.mute_messages,
      mute_calls = excluded.mute_calls,
      reminder_at = excluded.reminder_at,
      reminder_note = excluded.reminder_note,
      updated_at = excluded.updated_at
  `).run(
    viewerId,
    peerId,
    nextTheme,
    nextCustomBgUrl,
    nextNick,
    nextWhisper,
    nextFolder,
    nextPinned,
    nextUnread,
    nextLabel,
    nextMuteMessages,
    nextMuteCalls,
    nextReminderAt,
    nextReminderNote,
    existing?.deleted_before_at ?? 0,
    now
  );

  // If user explicitly marks conversation as read, clear unread message flags too
  if (parsed.data.isMarkedUnread === false) {
    db.prepare(`
      UPDATE messages SET read_at = COALESCE(read_at, ?)
      WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
    `).run(now, peerId, viewerId);
  }

  const peerPref = db.prepare(`
    SELECT peer_nickname FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
  `).get(peerId, viewerId) as { peer_nickname: string } | undefined;

  res.json({
    threadPrefs: {
      themeId: nextTheme,
      customBgUrl: nextCustomBgUrl,
      peerNickname: nextNick,
      myNickname: peerPref?.peer_nickname || '',
      whisperMode: nextWhisper === 1,
      folder: nextFolder,
      isPinned: nextPinned === 1,
      isMarkedUnread: nextUnread === 1,
      label: nextLabel,
      muteMessages: nextMuteMessages === 1,
      muteCalls: nextMuteCalls === 1,
      reminderAt: nextReminderAt,
      reminderNote: nextReminderNote,
    },
  });
});

// DELETE /api/messages/thread/:peerId — delete conversation from the current user's inbox only
router.delete('/thread/:peerId', requireAuth, (req: AuthedRequest, res) => {
  const peerId = Number(req.params.peerId);
  if (!Number.isInteger(peerId) || peerId <= 0 || peerId === req.user!.id) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();

  db.prepare(`
    INSERT INTO dm_thread_prefs (
      owner_user_id, peer_id, is_pinned, is_marked_unread, reminder_at, reminder_note, deleted_before_at, updated_at
    )
    VALUES (?, ?, 0, 0, NULL, '', ?, ?)
    ON CONFLICT(owner_user_id, peer_id) DO UPDATE SET
      is_pinned = 0,
      is_marked_unread = 0,
      reminder_at = NULL,
      reminder_note = '',
      deleted_before_at = excluded.deleted_before_at,
      updated_at = excluded.updated_at
  `).run(viewerId, peerId, now, now);

  db.prepare(`
    UPDATE messages SET read_at = COALESCE(read_at, ?)
    WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
  `).run(now, peerId, viewerId);

  res.json({ deleted: true, deletedBeforeAt: now });
});

// POST /api/messages
router.post('/', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid message payload.' });
    return;
  }

  const { receiverId, body, sharedPostId, sharedChronicleId, replyToId, mediaUrl, mediaKind, viewOnce, isWhisper, isForwarded } = parsed.data;
  const isViewOnce = Boolean(viewOnce && mediaUrl && (mediaKind === 'image' || mediaKind === 'video'));
  if (!body && !sharedPostId && !sharedChronicleId && !mediaUrl) {
    res.status(400).json({ error: 'Write a message or attach media, a post, or a Chronicle to share.' });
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

  let sharedChronicle: {
    id: number;
    caption: string;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    authorUsername: string;
    authorDisplayName: string;
    authorAvatarUrl: string;
    expired: boolean;
  } | null = null;

  if (sharedChronicleId) {
    const sc = db.prepare(`
      SELECT sc.id, sc.caption, sc.media_url, sc.media_kind, sc.expires_at,
             u.username, u.display_name, u.avatar_url
      FROM chronicles sc
      JOIN users u ON u.id = sc.user_id
      WHERE sc.id = ?
    `).get(sharedChronicleId) as
      | {
          id: number;
          caption: string;
          media_url: string;
          media_kind: 'image' | 'video';
          expires_at: number;
          username: string;
          display_name: string;
          avatar_url: string;
        }
      | undefined;

    if (!sc) {
      res.status(404).json({ error: 'The Chronicle you tried to share no longer exists.' });
      return;
    }

    sharedChronicle = {
      id: sc.id,
      caption: sc.caption,
      mediaUrl: sc.media_url,
      mediaKind: sc.media_kind,
      authorUsername: sc.username,
      authorDisplayName: sc.display_name || sc.username,
      authorAvatarUrl: sc.avatar_url,
      expired: sc.expires_at <= Date.now(),
    };
  }

  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, shared_chronicle_id, reply_to_id, media_url, media_kind, view_once, is_whisper, is_forwarded, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.user!.id, receiverId, body, sharedPostId || null, sharedChronicleId || null, replyTo?.id || null, mediaUrl || null, mediaKind || null, isViewOnce ? 1 : 0, isWhisper ? 1 : 0, isForwarded ? 1 : 0, now);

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
  let inlineBotReply: Awaited<ReturnType<typeof triggerNanoBotReply>> = null;

  if (recipientIsNanoBot) {
    // Mark user's message as read instantly and race Nano AI for an instant inline reply
    db.prepare('UPDATE messages SET read_at = ? WHERE id = ?').run(now, messageId);
    const botPromise = triggerNanoBotReply({
      viewerId: req.user!.id,
      viewerMessageId: messageId,
      userText: body,
      mediaKind: mediaKind ?? null,
      mediaUrl: mediaUrl ?? null,
      hasSharedPost: Boolean(sharedPostId),
      sharedPostId: sharedPostId ?? null,
      responseMode: parsed.data.aiMode ?? 'fast',
    }).catch(() => null);
    inlineBotReply = await Promise.race([
      botPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
    ]);
  } else {
    const recipientPref = db.prepare(`
      SELECT mute_messages FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?
    `).get(receiverId, req.user!.id) as { mute_messages: number } | undefined;
    if (recipientPref?.mute_messages !== 1) {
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
  }

  const outgoingMessage = {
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
    isForwarded: Boolean(isForwarded),
    reactions: [],
    sharedPost,
    sharedChronicle,
  };

  if (!recipientIsNanoBot) {
    emitRealtimeEvent([receiverId], 'dm:new', {
      peerId: req.user!.id,
      message: {
        ...outgoingMessage,
        fromSelf: false,
        replyTo: replyTo
          ? { id: replyTo.id, body: replyTo.body, fromSelf: replyTo.sender_id === receiverId }
          : null,
      },
    });
  }
  emitRealtimeEvent([req.user!.id], 'dm:new', {
    peerId: receiverId,
    message: outgoingMessage,
  });

  res.status(201).json({
    message: outgoingMessage,
    ...(inlineBotReply ? { botReply: inlineBotReply } : {}),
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
    emitRealtimeEvent([peerId], 'dm:typing', { peerId: req.user!.id, isTyping: true });
  } else {
    db.prepare('DELETE FROM message_typing WHERE user_id = ? AND peer_id = ?').run(req.user!.id, peerId);
    emitRealtimeEvent([peerId], 'dm:typing', { peerId: req.user!.id, isTyping: false });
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
