import { Router } from 'express';
import { z } from 'zod';
import { triggerImmediateCloudSqlSync } from '../../src/db/cloudSync.ts';
import { CHRONICLE_TTL_MS } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { markPostgresDirty } from '../postgres.ts';
import { broadcastRealtimeEvent, emitRealtimeEvent } from '../realtime.ts';
import { getClientIp } from '../security.ts';
import { computeUserBadges, sanitizeProfileAccent } from '../badges.ts';
import {
  extractMentions,
  getPostTags,
  notifyMentionedUsers,
  syncPostHashtags,
  syncPostTags,
} from '../social-data.ts';
import { deleteMegaFileByUrl, saveUploadedMedia } from '../megaStorage.ts';
import {
  getMediaKindFromMime,
  uploadAvatar,
  uploadChronicleMedia,
  uploadInsightMedia,
  uploadPostMedia,
} from '../uploads.ts';

const router = Router();

const commentSchema = z.object({
  body: z.string().trim().max(500).optional().default(''),
  parentCommentId: z.coerce.number().int().positive().nullable().optional(),
  sticker: z.string().trim().max(24).optional().default(''),
  mediaUrl: z.string().trim().max(1000).optional().default(''),
});

const postCaptionSchema = z.object({
  caption: z.string().trim().max(600),
});

const savePostSchema = z.object({
  saved: z.boolean(),
});

const postSettingsSchema = z.object({
  isArchived: z.boolean().optional(),
  hideLikes: z.boolean().optional(),
  hideShares: z.boolean().optional(),
  commentsDisabled: z.boolean().optional(),
  allowReuse: z.boolean().optional(),
  isViewsPublic: z.boolean().optional(),
  fitMode: z.enum(['cover', 'contain']).optional(),
});

const postPollVoteSchema = z.object({
  option: z.enum(['a', 'b']),
});

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(220),
  websiteUrl: z.string().trim().max(200).optional().default(''),
  profileSongTitle: z.string().trim().max(80).optional().default(''),
  profileSongArtist: z.string().trim().max(80).optional().default(''),
  profileSongUrl: z.string().trim().max(500).optional().default(''),
  profileAccent: z.enum(['default', 'ocean', 'sunset', 'emerald', 'crimson', 'gold']).optional().default('default'),
});

const followRequestDecisionSchema = z.object({
  action: z.enum(['accept', 'reject']),
});

const reportSchema = z.object({
  reason: z.enum(['spam', 'harassment', 'hate_or_abuse', 'impersonation', 'other']),
});

function parseMediaGallery(
  rawGallery: unknown,
  fallbackUrl: string,
  fallbackKind: 'image' | 'video'
): Array<{ url: string; kind: 'image' | 'video' }> {
  if (typeof rawGallery === 'string' && rawGallery.trim()) {
    try {
      const parsed = JSON.parse(rawGallery) as unknown;
      if (Array.isArray(parsed)) {
        const clean = parsed
          .filter(
            (item): item is { url: string; kind: 'image' | 'video' } =>
              Boolean(
                item &&
                  typeof item === 'object' &&
                  typeof (item as { url?: unknown }).url === 'string' &&
                  ((item as { kind?: unknown }).kind === 'image' ||
                    (item as { kind?: unknown }).kind === 'video')
              )
          )
          .slice(0, 6);
        if (clean.length > 0) return clean;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return fallbackUrl ? [{ url: fallbackUrl, kind: fallbackKind }] : [];
}

export function hydratePost(
  row: {
    id: number;
    user_id: number;
    post_type: 'post' | 'insight';
    caption: string;
    media_url: string;
    media_kind: 'image' | 'video';
    media_gallery?: string;
    location?: string;
    is_pinned?: number;
    audio_url?: string;
    audio_title?: string;
    audio_artist?: string;
    audio_cover?: string;
    audio_start_sec?: number;
    audio_duration_sec?: number;
    is_archived?: number;
    hide_likes?: number;
    hide_shares?: number;
    comments_disabled?: number;
    allow_reuse?: number;
    is_views_public?: number;
    fit_mode?: string;
    prompt_text?: string;
    poll_question?: string;
    poll_option_a?: string;
    poll_option_b?: string;
    shares_count: number;
    created_at: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge?: number;
    likes_count: number;
    comments_count: number;
    is_liked: number;
    is_saved: number;
    is_follow_requested: number;
    is_nantagged: number;
  },
  viewerId?: number
) {
  const db = getDb();
  const repostCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM reposts WHERE post_id = ?')
    .get(row.id) as { cnt: number };
  const viewsCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM post_views WHERE post_id = ?')
    .get(row.id) as { cnt: number };
  const isViewsPublic = row.is_views_public === 1;
  const isAuthor = Boolean(viewerId && viewerId === row.user_id);
  const exposedViewsCount = isViewsPublic || isAuthor ? viewsCountRow.cnt : 0;
  const isReposted = viewerId
    ? Boolean(
        db
          .prepare('SELECT 1 FROM reposts WHERE user_id = ? AND post_id = ?')
          .get(viewerId, row.id)
      )
    : false;
  let poll: {
    question: string;
    optionA: string;
    optionB: string;
    votesA: number;
    votesB: number;
    myVote: 'a' | 'b' | null;
  } | null = null;
  if (row.poll_question && row.poll_option_a && row.poll_option_b) {
    const counts = db
      .prepare('SELECT choice, COUNT(*) AS cnt FROM post_poll_votes WHERE post_id = ? GROUP BY choice')
      .all(row.id) as Array<{ choice: 'a' | 'b'; cnt: number }>;
    const votesA = counts.find((c) => c.choice === 'a')?.cnt ?? 0;
    const votesB = counts.find((c) => c.choice === 'b')?.cnt ?? 0;
    const myRow = viewerId
      ? (db
          .prepare('SELECT choice FROM post_poll_votes WHERE post_id = ? AND user_id = ?')
          .get(row.id, viewerId) as { choice: 'a' | 'b' } | undefined)
      : undefined;
    poll = {
      question: row.poll_question,
      optionA: row.poll_option_a,
      optionB: row.poll_option_b,
      votesA,
      votesB,
      myVote: myRow?.choice ?? null,
    };
  }
  const startSec = Number(row.audio_start_sec);
  const durSec = Number(row.audio_duration_sec);
  let repostedFrom: {
    postId: number | null;
    authorId: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  } | null = null;
  try {
    const origMeta = db
      .prepare('SELECT original_post_id, original_author_id FROM posts WHERE id = ?')
      .get(row.id) as { original_post_id: number | null; original_author_id: number | null } | undefined;
    if (origMeta?.original_author_id) {
      const origUser = db
        .prepare('SELECT id, username, display_name, avatar_url, has_badge FROM users WHERE id = ?')
        .get(origMeta.original_author_id) as
        | { id: number; username: string; display_name: string; avatar_url: string; has_badge: number }
        | undefined;
      if (origUser) {
        repostedFrom = {
          postId: origMeta.original_post_id ?? null,
          authorId: origUser.id,
          username: origUser.username,
          displayName: origUser.display_name,
          avatarUrl: origUser.avatar_url,
          hasBadge: origUser.has_badge === 1,
        };
      }
    }
  } catch {
    // ignore missing columns on legacy snapshot
  }

  return {
    id: row.id,
    postType: row.post_type,
    caption: row.caption,
    mediaUrl: row.media_url,
    mediaKind: row.media_kind,
    mediaGallery: parseMediaGallery(row.media_gallery, row.media_url, row.media_kind),
    location: row.location || '',
    isPinned: row.is_pinned === 1,
    isArchived: row.is_archived === 1,
    hideLikes: row.hide_likes === 1,
    hideShares: row.hide_shares === 1,
    commentsDisabled: row.comments_disabled === 1,
    allowReuse: row.allow_reuse !== 0,
    isViewsPublic,
    viewsCount: exposedViewsCount,
    fitMode: (row.fit_mode === 'contain' ? 'contain' : 'cover') as 'cover' | 'contain',
    promptText: row.prompt_text || '',
    poll,
    audioUrl: row.audio_url || '',
    audioTitle: row.audio_title || '',
    audioArtist: row.audio_artist || '',
    audioCoverUrl: row.audio_cover || '',
    audioStartSec: Number.isFinite(startSec) ? Math.max(0, startSec) : 0,
    audioDurationSec: Number.isFinite(durSec) && durSec > 0 ? Math.min(60, Math.max(5, durSec)) : 15,
    sharesCount: row.shares_count,
    repostsCount: repostCountRow.cnt,
    likesCount: row.likes_count,
    commentsCount: row.comments_count,
    isLiked: row.is_liked === 1,
    isReposted,
    isSaved: row.is_saved === 1,
    repostedFrom,
    createdAt: row.created_at,
    taggedUsers: getPostTags(db, row.id),
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      hasBadge: row.has_badge === 1,
      isNantagged: row.is_nantagged === 1,
      followStatus: row.is_nantagged === 1 ? 'following' : row.is_follow_requested === 1 ? 'pending' : 'none',
    },
  };
}

function parseJsonField<T>(raw: unknown): T | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function sanitizeExternalAudioUrl(raw: unknown): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('/uploads/') || val.startsWith('/api/media/mega/') || val.startsWith('/api/media/')) {
    return val.slice(0, 500);
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    const allowedHosts = ['audio-ssl.itunes.apple.com', 'audio.itunes.apple.com', 'itunes.apple.com'];
    if (!allowedHosts.some((h) => host === h || host.endsWith(`.${h}`))) return '';
    return parsed.toString().slice(0, 500);
  } catch {
    return '';
  }
}

function sanitizeExternalImageUrl(raw: unknown): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('/uploads/') || val.startsWith('/api/media/')) {
    return val.slice(0, 500);
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, 500);
  } catch {
    return '';
  }
}

function sanitizeWebsiteUrl(raw: unknown): { ok: true; value: string } | { ok: false } {
  const val = String(raw || '').trim();
  if (!val) return { ok: true, value: '' };
  const candidate = /^https?:\/\//i.test(val) ? val : `https://${val}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false };
    return { ok: true, value: parsed.toString().slice(0, 200) };
  } catch {
    return { ok: false };
  }
}

function getChroniclePoll(db: ReturnType<typeof getDb>, chronicleId: number, viewerId: number) {
  const poll = db
    .prepare('SELECT question, option_a, option_b FROM chronicle_polls WHERE chronicle_id = ?')
    .get(chronicleId) as { question: string; option_a: string; option_b: string } | undefined;
  if (!poll) return null;

  const counts = db
    .prepare(
      `SELECT choice, COUNT(*) AS cnt FROM chronicle_poll_votes WHERE chronicle_id = ? GROUP BY choice`
    )
    .all(chronicleId) as Array<{ choice: 'a' | 'b'; cnt: number }>;
  const mine = db
    .prepare('SELECT choice FROM chronicle_poll_votes WHERE chronicle_id = ? AND user_id = ?')
    .get(chronicleId, viewerId) as { choice: 'a' | 'b' } | undefined;

  return {
    question: poll.question,
    optionA: poll.option_a,
    optionB: poll.option_b,
    votesA: counts.find((c) => c.choice === 'a')?.cnt || 0,
    votesB: counts.find((c) => c.choice === 'b')?.cnt || 0,
    myVote: mine?.choice ?? null,
  };
}

function isBlocked(db: ReturnType<typeof getDb>, firstUserId: number, secondUserId: number): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM user_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
  `).get(firstUserId, secondUserId, secondUserId, firstUserId));
}

function canViewAccount(db: ReturnType<typeof getDb>, viewerId: number, targetId: number): boolean {
  const target = db.prepare('SELECT id, role, is_banned, is_private FROM users WHERE id = ?').get(targetId) as
    | { id: number; role: string; is_banned: number; is_private: number }
    | undefined;
  if (!target || target.is_banned === 1 || isBlocked(db, viewerId, targetId)) {
    return false;
  }
  if (viewerId === targetId || target.is_private !== 1) return true;
  return Boolean(db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(viewerId, targetId));
}

function getFollowStatus(db: ReturnType<typeof getDb>, followerId: number, targetId: number): 'none' | 'pending' | 'following' {
  if (db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(followerId, targetId)) {
    return 'following';
  }
  return db.prepare('SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ?').get(followerId, targetId)
    ? 'pending'
    : 'none';
}

// GET /api/users/search?q=
router.get('/users/search', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const db = getDb();
  const viewerId = req.user!.id;
  const requestedLimit = Number.parseInt(String(req.query.limit || ''), 10);
  const requestedOffset = Number.parseInt(String(req.query.offset || ''), 10);
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(100, requestedLimit)) : 50;
  const offset = Number.isFinite(requestedOffset) ? Math.max(0, requestedOffset) : 0;

  const pattern = `%${q}%`;
  const rows = db.prepare(`
    SELECT
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.is_private, u.created_at,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = u.id) AS has_pending_request
    FROM users u
    WHERE u.is_banned = 0
      AND (? = '' OR LOWER(u.username) LIKE ? OR LOWER(u.display_name) LIKE ?)
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY (u.id = ?) ASC, u.has_badge DESC, nantaggers_count DESC, u.created_at DESC
    LIMIT ? OFFSET ?
  `).all(viewerId, viewerId, q, pattern, pattern, viewerId, viewerId, viewerId, limit + 1, offset) as Array<{
    id: number;
    username: string;
    display_name: string;
    bio: string;
    avatar_url: string;
    has_badge: number;
    is_private: number;
    created_at: number;
    nantaggers_count: number;
    is_nantagged: number;
    has_pending_request: number;
  }>;

  const hasMore = rows.length > limit;
  res.json({
    users: rows.slice(0, limit).map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      bio: r.bio,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      isPrivate: r.is_private === 1,
      nantaggersCount: r.nantaggers_count,
      isNantagged: r.is_nantagged === 1,
      followStatus: r.is_nantagged === 1 ? 'following' : r.has_pending_request === 1 ? 'pending' : 'none',
      isSelf: r.id === viewerId,
    })),
    nextOffset: hasMore ? offset + limit : null,
  });
});

// GET /api/users/suggested
router.get('/users/suggested', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const rows = db.prepare(`
    SELECT
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.is_private,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged
    FROM users u
    WHERE u.is_banned = 0 AND u.id != ?
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY is_nantagged ASC, u.has_badge DESC, nantaggers_count DESC, u.created_at DESC
    LIMIT 6
  `).all(viewerId, viewerId, viewerId, viewerId) as Array<{
    id: number;
    username: string;
    display_name: string;
    bio: string;
    avatar_url: string;
    has_badge: number;
    is_private: number;
    nantaggers_count: number;
    is_nantagged: number;
  }>;

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      bio: r.bio,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      isPrivate: r.is_private === 1,
      nantaggersCount: r.nantaggers_count,
      isNantagged: r.is_nantagged === 1,
      isSelf: false,
    })),
  });
});

// GET /api/users/blocked
router.get('/users/blocked', requireAuth, (req: AuthedRequest, res) => {
  const rows = getDb().prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar_url
    FROM user_blocks b
    JOIN users u ON u.id = b.blocked_id
    WHERE b.blocker_id = ?
    ORDER BY b.created_at DESC
  `).all(req.user!.id) as Array<{ id: number; username: string; display_name: string; avatar_url: string }>;

  res.json({
    users: rows.map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
    })),
  });
});

// POST /api/users/:targetId/block
router.post('/users/:targetId/block', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  const viewerId = req.user!.id;
  if (!Number.isInteger(targetId) || targetId <= 0 || targetId === viewerId) {
    res.status(400).json({ error: 'Invalid block target.' });
    return;
  }

  const db = getDb();
  const target = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user' AND is_banned = 0").get(targetId);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const blockUser = db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
      viewerId,
      targetId,
      Date.now()
    );
    db.prepare('DELETE FROM nantags WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)').run(
      viewerId,
      targetId,
      targetId,
      viewerId
    );
    db.prepare('DELETE FROM follow_requests WHERE (requester_id = ? AND target_id = ?) OR (requester_id = ? AND target_id = ?)').run(
      viewerId,
      targetId,
      targetId,
      viewerId
    );
  });
  blockUser();
  res.json({ isBlocked: true });
});

// DELETE /api/users/:targetId/block
router.delete('/users/:targetId/block', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid block target.' });
    return;
  }
  getDb().prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user!.id, targetId);
  res.json({ isBlocked: false });
});

// POST /api/users/:targetId/report
router.post('/users/:targetId/report', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  const parsed = reportSchema.safeParse(req.body);
  if (!Number.isInteger(targetId) || targetId <= 0 || targetId === req.user!.id || !parsed.success) {
    res.status(400).json({ error: 'Choose a valid report reason.' });
    return;
  }

  const db = getDb();
  const target = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user' AND is_banned = 0").get(targetId);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const duplicate = db.prepare(`
    SELECT id FROM account_reports
    WHERE reporter_id = ? AND target_id = ? AND status = 'open'
  `).get(req.user!.id, targetId);
  if (duplicate) {
    res.status(409).json({ error: 'You already have an open report for this account.' });
    return;
  }

  db.prepare('INSERT INTO account_reports (reporter_id, target_id, reason, created_at) VALUES (?, ?, ?, ?)').run(
    req.user!.id,
    targetId,
    parsed.data.reason,
    Date.now()
  );
  res.status(201).json({ ok: true });
});

// GET /api/users/:username
router.get('/users/:username', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const targetUsername = String(req.params.username).trim().toLowerCase();

  const user = db.prepare(`
    SELECT
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.is_private, u.show_activity, u.last_active_at, u.created_at,
      u.website_url, u.profile_song_title, u.profile_song_artist, u.profile_song_url, u.profile_accent,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = u.id) AS nantag_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'post' AND COALESCE(p.is_archived, 0) = 0) AS posts_count,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'insight' AND COALESCE(p.is_archived, 0) = 0) AS insights_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = u.id AND n.following_id = ?) AS is_nantags_viewer
    FROM users u
    WHERE LOWER(u.username) = ? AND u.is_banned = 0
  `).get(viewerId, viewerId, targetUsername) as
    | {
        id: number; username: string; display_name: string; bio: string; avatar_url: string; has_badge: number;
        is_private: number; show_activity: number; last_active_at: number;
        website_url: string; profile_song_title: string; profile_song_artist: string; profile_song_url: string;
        profile_accent: string;
        created_at: number; nantag_count: number; nantaggers_count: number;
        posts_count: number; insights_count: number; is_nantagged: number; is_nantags_viewer: number;
      }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const canViewPosts = user.id === viewerId || user.is_private !== 1 ||
    Boolean(db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(viewerId, user.id));
  if (isBlocked(db, viewerId, user.id)) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const mediaRows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.user_id = ? AND ? = 1 AND COALESCE(p.is_archived, 0) = 0
    ORDER BY p.is_pinned DESC, p.created_at DESC
  `).all(viewerId, viewerId, viewerId, viewerId, user.id, canViewPosts ? 1 : 0) as Parameters<typeof hydratePost>[0][];

  const allItems = mediaRows.map((row) => hydratePost(row, viewerId));

  const now = Date.now();
  const isBotProfile = ['nano_ai', 'nanobot', 'nanogram_official'].includes(user.username.toLowerCase());
  const canSeeActivity = user.show_activity !== 0;
  const isOnline = isBotProfile || (canSeeActivity && user.last_active_at > 0 && now - user.last_active_at < 120_000);
  const lastActiveAt = isBotProfile ? now : canSeeActivity && user.last_active_at > 0 ? user.last_active_at : null;

  res.json({
    profile: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      bio: user.bio,
      avatarUrl: user.avatar_url,
      hasBadge: user.has_badge === 1,
      profileAccent: sanitizeProfileAccent(user.profile_accent),
      badges: computeUserBadges(db, user.id, user.has_badge, user.created_at),
      isPrivate: user.is_private === 1,
      isOnline,
      lastActiveAt,
      websiteUrl: user.website_url || '',
      profileSongTitle: user.profile_song_title || '',
      profileSongArtist: user.profile_song_artist || '',
      profileSongUrl: user.profile_song_url || '',
      createdAt: user.created_at,
      nantagCount: user.nantag_count,
      nantaggersCount: user.nantaggers_count,
      postsCount: canViewPosts ? user.posts_count : 0,
      insightsCount: canViewPosts ? user.insights_count : 0,
      isNantagged: user.is_nantagged === 1,
      nantagsViewer: user.id !== viewerId && user.is_nantags_viewer === 1,
      followStatus: getFollowStatus(db, viewerId, user.id),
      isSelf: user.id === viewerId,
      canViewPosts,
    },
    posts: allItems.filter((item) => item.postType === 'post'),
    insights: allItems.filter((item) => item.postType === 'insight'),
  });
});

// GET /api/users/:username/followers & /following
function handleFollowList(kind: 'followers' | 'following', req: AuthedRequest, res: import('express').Response) {
  const viewerId = req.user!.id;
  const username = String(req.params.username || '').trim().toLowerCase();
  const db = getDb();
  const target = db
    .prepare("SELECT id, is_private, is_banned, role FROM users WHERE LOWER(username) = ? LIMIT 1")
    .get(username) as { id: number; is_private: number; is_banned: number; role: string } | undefined;

  if (!target || target.is_banned === 1 || isBlocked(db, viewerId, target.id)) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }
  if (!canViewAccount(db, viewerId, target.id)) {
    res.json({ users: [] });
    return;
  }

  const joinClause =
    kind === 'followers'
      ? 'JOIN nantags n ON n.follower_id = u.id WHERE n.following_id = ?'
      : 'JOIN nantags n ON n.following_id = u.id WHERE n.follower_id = ?';

  const rows = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.is_private,
             (SELECT COUNT(*) FROM nantags vn WHERE vn.follower_id = ? AND vn.following_id = u.id) AS is_nantagged,
             (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = u.id) AS is_requested
      FROM users u
      ${joinClause}
        AND u.is_banned = 0
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
             OR (b.blocker_id = u.id AND b.blocked_id = ?)
        )
      ORDER BY n.created_at DESC
      LIMIT 120
      `
    )
    .all(viewerId, viewerId, target.id, viewerId, viewerId) as Array<{
      id: number;
      username: string;
      display_name: string;
      bio: string;
      avatar_url: string;
      has_badge: number;
      is_private: number;
      is_nantagged: number;
      is_requested: number;
    }>;

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      bio: r.bio,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      isPrivate: r.is_private === 1,
      isNantagged: r.is_nantagged === 1,
      followStatus: r.is_nantagged === 1 ? 'following' : r.is_requested === 1 ? 'pending' : 'none',
      isSelf: r.id === viewerId,
    })),
  });
}

router.get('/users/:username/followers', requireAuth, (req: AuthedRequest, res) => {
  handleFollowList('followers', req, res);
});

router.get('/users/:username/following', requireAuth, (req: AuthedRequest, res) => {
  handleFollowList('following', req, res);
});

// GET /api/users/:username/tagged
router.get('/users/:username/tagged', requireAuth, (req: AuthedRequest, res) => {
  const viewerId = req.user!.id;
  const username = String(req.params.username || '').trim().toLowerCase();
  const db = getDb();
  const target = db
    .prepare("SELECT id, is_private, is_banned, role FROM users WHERE LOWER(username) = ? LIMIT 1")
    .get(username) as { id: number; is_private: number; is_banned: number; role: string } | undefined;
  if (!target || target.is_banned === 1 || isBlocked(db, viewerId, target.id)) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }
  const rows = db
    .prepare(
      `
      SELECT p.id, p.user_id, p.post_type, p.caption, p.media_url, p.media_kind, p.media_gallery, p.location, p.is_pinned,
             p.audio_url, p.audio_title, p.audio_artist, p.audio_cover, p.audio_start_sec, p.audio_duration_sec,
             p.is_archived, p.hide_likes, p.hide_shares, p.comments_disabled, p.allow_reuse, p.fit_mode,
             p.prompt_text, p.poll_question, p.poll_option_a, p.poll_option_b,
             p.shares_count, p.created_at,
             u.username, u.display_name, u.avatar_url, u.has_badge,
             (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
             (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
             EXISTS(SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
             EXISTS(SELECT 1 FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
             EXISTS(SELECT 1 FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = u.id) AS is_follow_requested,
             EXISTS(SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged
      FROM post_tags pt
      JOIN posts p ON p.id = pt.post_id
      JOIN users u ON u.id = p.user_id
      WHERE pt.user_id = ? AND u.is_banned = 0 AND COALESCE(p.is_archived, 0) = 0
        AND (u.id = ? OR u.is_private = 0 OR EXISTS (
          SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
        ))
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
             OR (b.blocker_id = u.id AND b.blocked_id = ?)
        )
      ORDER BY pt.created_at DESC
      LIMIT 60
    `
    )
    .all(viewerId, viewerId, viewerId, viewerId, target.id, viewerId, viewerId, viewerId, viewerId) as Parameters<
    typeof hydratePost
  >[0][];

  res.json({ posts: rows.map((row) => hydratePost(row, viewerId)) });
});

// GET /api/hashtags/trending
router.get('/hashtags/trending', requireAuth, (req: AuthedRequest, res) => {
  const viewerId = req.user!.id;
  const tags = getDb().prepare(`
    SELECT h.tag, COUNT(*) AS posts_count
    FROM hashtags h
    JOIN post_hashtags ph ON ph.hashtag_id = h.id
    JOIN posts p ON p.id = ph.post_id
    JOIN users u ON u.id = p.user_id
    WHERE p.created_at >= ? AND u.is_banned = 0 AND COALESCE(p.is_archived, 0) = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    GROUP BY h.id
    ORDER BY posts_count DESC, h.tag ASC
    LIMIT 12
  `).all(Date.now() - 7 * 24 * 60 * 60 * 1000, viewerId, viewerId, viewerId, viewerId) as Array<{
    tag: string;
    posts_count: number;
  }>;
  res.json({ tags: tags.map((tag) => ({ tag: tag.tag, postsCount: tag.posts_count })) });
});

// GET /api/hashtags/:tag/posts
router.get('/hashtags/:tag/posts', requireAuth, (req: AuthedRequest, res) => {
  const tag = String(req.params.tag).replace(/^#/, '').trim().toLowerCase();
  if (!/^[\p{L}\p{N}_]{1,30}$/u.test(tag)) {
    res.status(400).json({ error: 'Invalid hashtag.' });
    return;
  }
  const viewerId = req.user!.id;
  const rows = getDb().prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    JOIN post_hashtags ph ON ph.post_id = p.id
    JOIN hashtags h ON h.id = ph.hashtag_id
    WHERE h.tag = ? AND u.is_banned = 0 AND COALESCE(p.is_archived, 0) = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY p.created_at DESC
    LIMIT 50
  `).all(viewerId, viewerId, viewerId, viewerId, tag, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0][];
  res.json({ tag, posts: rows.map((row) => hydratePost(row, viewerId)) });
});

// GET /api/follow-requests
router.get('/follow-requests', requireAuth, (req: AuthedRequest, res) => {
  const rows = getDb().prepare(`
    SELECT fr.id, fr.created_at, u.id AS user_id, u.username, u.display_name, u.avatar_url, u.has_badge
    FROM follow_requests fr
    JOIN users u ON u.id = fr.requester_id
    WHERE fr.target_id = ? AND u.is_banned = 0
    ORDER BY fr.created_at DESC
  `).all(req.user!.id) as Array<{
    id: number; created_at: number; user_id: number; username: string; display_name: string; avatar_url: string; has_badge: number;
  }>;
  res.json({
    requests: rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        hasBadge: row.has_badge === 1,
      },
    })),
  });
});

// PATCH /api/follow-requests/:id
router.patch('/follow-requests/:id', requireAuth, (req: AuthedRequest, res) => {
  const requestId = Number(req.params.id);
  const parsed = followRequestDecisionSchema.safeParse(req.body);
  if (!Number.isInteger(requestId) || requestId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid follow request.' });
    return;
  }

  const db = getDb();
  const request = db.prepare(`
    SELECT fr.id, fr.requester_id, u.username, u.is_banned
    FROM follow_requests fr
    JOIN users u ON u.id = fr.requester_id
    WHERE fr.id = ? AND fr.target_id = ?
  `).get(requestId, req.user!.id) as { id: number; requester_id: number; username: string; is_banned: number } | undefined;
  if (!request || request.is_banned === 1) {
    res.status(404).json({ error: 'Follow request not found.' });
    return;
  }
  if (isBlocked(db, req.user!.id, request.requester_id)) {
    db.prepare('DELETE FROM follow_requests WHERE id = ?').run(requestId);
    res.status(409).json({ error: 'This account is blocked and cannot be approved.' });
    return;
  }

  const decide = db.transaction(() => {
    db.prepare('DELETE FROM follow_requests WHERE id = ?').run(requestId);
    if (parsed.data.action === 'accept') {
      db.prepare('INSERT OR IGNORE INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
        request.requester_id,
        req.user!.id,
        Date.now()
      );
    }
  });
  decide();

  if (parsed.data.action === 'accept') {
    createAndPushNotification({
      recipientId: request.requester_id,
      actorId: req.user!.id,
      type: 'nantag',
      title: `${req.user!.username} accepted your follow request`,
      body: `You can now view @${req.user!.username}'s posts.`,
      targetUrl: `/profile/${req.user!.username}`,
    });
  }
  res.json({ ok: true, accepted: parsed.data.action === 'accept' });
});

// PATCH /api/profile
router.patch('/profile', requireAuth, (req: AuthedRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Display name is required (max 60 chars) and bio max 220 chars.' });
    return;
  }

  const websiteCheck = sanitizeWebsiteUrl(parsed.data.websiteUrl);
  if (!websiteCheck.ok) {
    res.status(400).json({ error: 'Enter a valid website link (for example https://example.com).' });
    return;
  }

  const songUrl = sanitizeExternalAudioUrl(parsed.data.profileSongUrl);
  const songTitle = songUrl ? parsed.data.profileSongTitle.trim().slice(0, 80) : '';
  const songArtist = songUrl ? parsed.data.profileSongArtist.trim().slice(0, 80) : '';
  const accent = sanitizeProfileAccent(parsed.data.profileAccent);

  const db = getDb();
  db.prepare(`
    UPDATE users
    SET display_name = ?, bio = ?, website_url = ?, profile_song_title = ?, profile_song_artist = ?, profile_song_url = ?, profile_accent = ?
    WHERE id = ?
  `).run(
    parsed.data.displayName,
    parsed.data.bio,
    websiteCheck.value,
    songTitle,
    songArtist,
    songUrl,
    accent,
    req.user!.id
  );

  res.json({
    displayName: parsed.data.displayName,
    bio: parsed.data.bio,
    websiteUrl: websiteCheck.value,
    profileSongTitle: songTitle,
    profileSongArtist: songArtist,
    profileSongUrl: songUrl,
    profileAccent: accent,
  });
});

// POST /api/profile/avatar
router.post('/profile/avatar', requireAuth, uploadAvatar.single('file'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select an image file.' });
    return;
  }

  const avatarUrl = await saveUploadedMedia('avatars', req.file);
  const db = getDb();
  db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.user!.id);

  recordActivityLog({
    level: 'info',
    category: 'social',
    action: 'avatar_updated',
    actorUsername: req.user!.username,
    ipAddress: getClientIp(req),
  });

  res.json({ avatarUrl });
});

// POST /api/nantag/:targetUserId (Toggle follow or follow request)
router.post('/nantag/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetUserId);
  const viewerId = req.user!.id;

  if (!Number.isInteger(targetId) || targetId <= 0 || targetId === viewerId) {
    res.status(400).json({ error: 'Invalid Nantag target.' });
    return;
  }

  const db = getDb();
  const target = db.prepare("SELECT id, username, role, is_banned, is_private FROM users WHERE id = ?").get(targetId) as
    | { id: number; username: string; role: string; is_banned: number; is_private: number }
    | undefined;

  if (!target || target.is_banned === 1 || isBlocked(db, viewerId, targetId)) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const existing = Boolean(db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(viewerId, targetId));
  const pendingRequest = Boolean(db.prepare('SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ?').get(viewerId, targetId));
  let isNantagged = false;
  let followStatus: 'none' | 'pending' | 'following' = 'none';

  if (existing) {
    db.prepare('DELETE FROM nantags WHERE follower_id = ? AND following_id = ?').run(viewerId, targetId);
    try {
      db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(viewerId, targetId);
    } catch {
      // ignore
    }
  } else if (pendingRequest) {
    db.prepare('DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?').run(viewerId, targetId);
  } else if (target.is_private === 1) {
    db.prepare('INSERT INTO follow_requests (requester_id, target_id, created_at) VALUES (?, ?, ?)').run(
      viewerId,
      targetId,
      Date.now()
    );
    followStatus = 'pending';
    createAndPushNotification({
      recipientId: targetId,
      actorId: viewerId,
      type: 'nantag',
      title: `${req.user!.username} requested to follow you`,
      body: `Review the request from @${req.user!.username}.`,
      targetUrl: `/profile/${req.user!.username}`,
    });
  } else {
    const now = Date.now();
    db.prepare('INSERT INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
      viewerId,
      targetId,
      now
    );
    try {
      db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
        viewerId,
        targetId,
        now
      );
    } catch {
      // ignore
    }
    isNantagged = true;
    followStatus = 'following';
  }

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM nantags WHERE following_id = ?').get(targetId) as { cnt: number };

  recordActivityLog({
    level: 'info',
    category: 'social',
    action: followStatus === 'pending' ? 'follow_requested' : isNantagged ? 'nantag_added' : 'nantag_removed',
    actorUsername: req.user!.username,
    targetLabel: `@${target.username}`,
    ipAddress: getClientIp(req),
  });

  if (isNantagged) {
    createAndPushNotification({
      recipientId: targetId,
      actorId: viewerId,
      type: 'nantag',
      title: `${req.user!.username} started Nantagging you`,
      body: `Tap to view @${req.user!.username}'s profile.`,
      targetUrl: `/profile/${req.user!.username}`,
    });
  }

  res.json({ isNantagged, followStatus, nantaggersCount: countRow.cnt });
});

// GET /api/posts (Main feed: for-you | following | close_circle)
router.get('/posts', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const rawFeed = String(req.query.feed || '');
  const feedMode =
    rawFeed === 'close_circle' ? 'close_circle' : rawFeed === 'following' ? 'following' : 'for-you';

  const directRows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.post_type = 'post' AND u.is_banned = 0 AND COALESCE(p.is_archived, 0) = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND (
        ? = 'for-you'
        OR (? = 'following' AND (u.id = ? OR EXISTS (
          SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
        )))
        OR (? = 'close_circle' AND (u.id = ? OR EXISTS (
          SELECT 1 FROM user_lists ul WHERE ul.user_id = ? AND ul.target_id = u.id AND ul.list_type = 'inner_circle'
        )))
      )
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY p.created_at DESC
    LIMIT 60
  `).all(
    viewerId, viewerId, viewerId, viewerId,
    viewerId, viewerId,
    feedMode,
    feedMode, viewerId, viewerId,
    feedMode, viewerId, viewerId,
    viewerId, viewerId
  ) as Parameters<typeof hydratePost>[0][];

  type RepostFeedRow = Parameters<typeof hydratePost>[0] & {
    repost_user_id: number;
    repost_username: string;
    repost_display_name: string;
    repost_avatar_url: string;
    reposted_at: number;
    repost_note: string;
  };

  // Merge reposts from self, followed users (or close circle) so reposts visibly appear in followers' main feeds
  const repostRows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      ru.id AS repost_user_id, ru.username AS repost_username,
      ru.display_name AS repost_display_name, ru.avatar_url AS repost_avatar_url,
      r.created_at AS reposted_at,
      COALESCE(r.note, '') AS repost_note,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM reposts r
    JOIN posts p ON p.id = r.post_id
    JOIN users u ON u.id = p.user_id
    JOIN users ru ON ru.id = r.user_id
    WHERE p.post_type = 'post'
      AND r.copied_post_id IS NULL
      AND u.is_banned = 0
      AND ru.is_banned = 0
      AND COALESCE(p.is_archived, 0) = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND (
        (? = 'for-you' AND (ru.id = ? OR EXISTS (
          SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = ru.id
        )))
        OR (? = 'following' AND (ru.id = ? OR EXISTS (
          SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = ru.id
        )))
        OR (? = 'close_circle' AND (ru.id = ? OR EXISTS (
          SELECT 1 FROM user_lists ul WHERE ul.user_id = ? AND ul.target_id = ru.id AND ul.list_type = 'inner_circle'
        )))
      )
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
           OR (b.blocker_id = ? AND b.blocked_id = ru.id)
           OR (b.blocker_id = ru.id AND b.blocked_id = ?)
      )
    ORDER BY r.created_at DESC
    LIMIT 40
  `).all(
    viewerId, viewerId, viewerId, viewerId,
    viewerId, viewerId,
    feedMode, viewerId, viewerId,
    feedMode, viewerId, viewerId,
    feedMode, viewerId, viewerId,
    viewerId, viewerId, viewerId, viewerId
  ) as RepostFeedRow[];

  const mergedByPostId = new Map<
    number,
    { sortTime: number; item: ReturnType<typeof hydratePost> & { repostedBy?: { id: number; username: string; displayName: string; avatarUrl: string; repostedAt: number; note?: string } | null } }
  >();

  for (const row of directRows) {
    mergedByPostId.set(row.id, {
      sortTime: row.created_at,
      item: hydratePost(row, viewerId),
    });
  }

  for (const rRow of repostRows) {
    const existing = mergedByPostId.get(rRow.id);
    // Keep repost badge if the post isn't already in the feed, OR if the repost is newer than the original post
    if (!existing || rRow.reposted_at > existing.sortTime) {
      mergedByPostId.set(rRow.id, {
        sortTime: rRow.reposted_at,
        item: {
          ...hydratePost(rRow, viewerId),
          repostedBy: {
            id: rRow.repost_user_id,
            username: rRow.repost_username,
            displayName: rRow.repost_display_name,
            avatarUrl: rRow.repost_avatar_url,
            repostedAt: rRow.reposted_at,
            note: rRow.repost_note || '',
          },
        },
      });
    }
  }

  const posts = Array.from(mergedByPostId.values())
    .sort((a, b) => b.sortTime - a.sortTime)
    .slice(0, 60)
    .map((entry) => entry.item);

  res.json({ posts });
});

// GET /api/insights (Vertical Insights/Reels feed)
router.get('/insights', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;

  const rows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.post_type = 'insight' AND u.is_banned = 0 AND COALESCE(p.is_archived, 0) = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
      AND NOT EXISTS (
        SELECT 1 FROM post_feedback pf
        WHERE pf.post_id = p.id AND pf.user_id = ? AND pf.status = 'not_interested'
      )
    ORDER BY p.created_at DESC
    LIMIT 40
  `).all(viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0][];

  const insights = rows.map((row) => {
    const base = hydratePost(row, viewerId);
    const fb = db
      .prepare('SELECT status FROM post_feedback WHERE post_id = ? AND user_id = ?')
      .get(row.id, viewerId) as { status: 'interested' | 'not_interested' } | undefined;

    const friendCommentRows = db
      .prepare(`
        SELECT c.user_id, u.username, u.display_name, u.avatar_url, c.body
        FROM comments c
        JOIN users u ON u.id = c.user_id
        JOIN nantags n ON n.follower_id = ? AND n.following_id = u.id
        WHERE c.post_id = ? AND u.is_banned = 0
        ORDER BY c.created_at DESC
        LIMIT 3
      `)
      .all(viewerId, row.id) as Array<{
      user_id: number;
      username: string;
      display_name: string;
      avatar_url: string;
      body: string;
    }>;

    const friendLikeRows = db
      .prepare(`
        SELECT l.user_id, u.username, u.display_name, u.avatar_url
        FROM likes l
        JOIN users u ON u.id = l.user_id
        JOIN nantags n ON n.follower_id = ? AND n.following_id = u.id
        WHERE l.post_id = ? AND u.is_banned = 0
        ORDER BY l.created_at DESC
        LIMIT 3
      `)
      .all(viewerId, row.id) as Array<{
      user_id: number;
      username: string;
      display_name: string;
      avatar_url: string;
    }>;

    const seenFriends = new Set<number>();
    const friendActivity: Array<{
      userId: number;
      username: string;
      displayName: string;
      avatarUrl: string;
      text: string;
      kind: 'comment' | 'like';
    }> = [];
    for (const c of friendCommentRows) {
      if (seenFriends.has(c.user_id)) continue;
      seenFriends.add(c.user_id);
      friendActivity.push({
        userId: c.user_id,
        username: c.username,
        displayName: c.display_name,
        avatarUrl: c.avatar_url,
        text: c.body.slice(0, 32),
        kind: 'comment',
      });
    }
    for (const l of friendLikeRows) {
      if (friendActivity.length >= 3 || seenFriends.has(l.user_id)) continue;
      seenFriends.add(l.user_id);
      friendActivity.push({
        userId: l.user_id,
        username: l.username,
        displayName: l.display_name,
        avatarUrl: l.avatar_url,
        text: '❤️',
        kind: 'like',
      });
    }

    return {
      ...base,
      feedbackStatus: fb?.status ?? null,
      friendActivity,
    };
  });

  res.json({ insights });
});

// POST /api/posts/:id/feedback — save "Interested" or "Not interested" preference
router.post('/posts/:id/feedback', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = z
    .object({ status: z.enum(['interested', 'not_interested', 'clear']) })
    .safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid feedback request.' });
    return;
  }
  const db = getDb();
  const exists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!exists) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  if (parsed.data.status === 'clear') {
    db.prepare('DELETE FROM post_feedback WHERE post_id = ? AND user_id = ?').run(postId, req.user!.id);
    res.json({ feedbackStatus: null });
    return;
  }

  db.prepare(`
    INSERT INTO post_feedback (post_id, user_id, status, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(post_id, user_id) DO UPDATE SET status = excluded.status, created_at = excluded.created_at
  `).run(postId, req.user!.id, parsed.data.status, Date.now());

  res.json({ feedbackStatus: parsed.data.status });
});

// GET /api/posts/archived (Owner's archived posts & insights)
router.get('/posts/archived', requireAuth, (req: AuthedRequest, res) => {
  const viewerId = req.user!.id;
  const rows = getDb().prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.user_id = ? AND COALESCE(p.is_archived, 0) = 1 AND u.is_banned = 0
    ORDER BY p.created_at DESC
    LIMIT 100
  `).all(viewerId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0][];
  res.json({ posts: rows.map((row) => hydratePost(row, viewerId)) });
});

// GET /api/posts/:id
router.get('/posts/:id', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const row = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.id = ? AND u.is_banned = 0
      AND (COALESCE(p.is_archived, 0) = 0 OR p.user_id = ?)
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
  `).get(viewerId, viewerId, viewerId, viewerId, postId, viewerId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0] | undefined;

  if (!row) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  res.json({ post: hydratePost(row, viewerId) });
});

// PATCH /api/posts/:id (Edit a post caption)
router.patch('/posts/:id', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = postCaptionSchema.safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Enter a caption of up to 600 characters.' });
    return;
  }

  const db = getDb();
  const post = db.prepare('SELECT id, post_type FROM posts WHERE id = ? AND user_id = ?').get(postId, req.user!.id) as
    | { id: number; post_type: 'post' | 'insight' }
    | undefined;
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  const updatePost = db.transaction(() => {
    db.prepare('UPDATE posts SET caption = ? WHERE id = ?').run(parsed.data.caption, postId);
    syncPostHashtags(db, postId, parsed.data.caption);
  });
  updatePost();
  notifyMentionedUsers(db, extractMentions(parsed.data.caption), { id: req.user!.id, username: req.user!.username }, {
    contextLabel: `in a ${post.post_type === 'insight' ? 'Insight' : 'post'}`,
    bodyPreview: parsed.data.caption,
    targetUrl: `/post/${postId}`,
    postId,
  });
  const taggedUsers =
    Array.isArray((req.body as { taggedUsers?: unknown })?.taggedUsers)
      ? syncPostTags(
          db,
          postId,
          (req.body as { taggedUsers?: unknown }).taggedUsers,
          { id: req.user!.id, username: req.user!.username },
          post.post_type
        )
      : getPostTags(db, postId);
  recordActivityLog({
    level: 'info',
    category: 'content',
    action: 'post_edited',
    actorUsername: req.user!.username,
    targetLabel: `${post.post_type}:${postId}`,
    ipAddress: getClientIp(req),
  });
  res.json({ id: postId, caption: parsed.data.caption, taggedUsers });
});

// DELETE /api/posts/:id (Delete the signed-in user's post, or any post for admins)
router.delete('/posts/:id', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }

  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, post_type, media_url FROM posts WHERE id = ?')
    .get(postId) as
    | { id: number; user_id: number; post_type: 'post' | 'insight'; media_url: string }
    | undefined;
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const isAdmin = req.user!.role === 'admin';
  if (post.user_id !== req.user!.id && !isAdmin) {
    res.status(403).json({ error: 'You can only delete your own posts.' });
    return;
  }

  const deleteTx = db.transaction(() => {
    db.prepare('DELETE FROM likes WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM comments WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM saved_posts WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM post_hashtags WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM post_poll_votes WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM reposts WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM reposts WHERE copied_post_id = ?').run(postId);
    db.prepare('DELETE FROM post_views WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM notifications WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  });
  deleteTx();

  if (post.media_url) {
    const stillUsedPost = db
      .prepare('SELECT 1 FROM posts WHERE media_url = ? LIMIT 1')
      .get(post.media_url);
    const stillUsedChronicle = db
      .prepare('SELECT 1 FROM chronicles WHERE media_url = ? LIMIT 1')
      .get(post.media_url);
    if (!stillUsedPost && !stillUsedChronicle) {
      void deleteMegaFileByUrl(post.media_url);
    }
  }

  recordActivityLog({
    level: 'warning',
    category: 'content',
    action: 'post_deleted',
    actorUsername: req.user!.username,
    targetLabel: `${post.post_type}:${postId}`,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true, id: postId });
});

// POST /api/posts/:id/save
router.post('/posts/:id/save', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = savePostSchema.safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid save request.' });
    return;
  }
  const db = getDb();
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(postId) as
    | { id: number; user_id: number }
    | undefined;
  if (!post || !canViewAccount(db, req.user!.id, post.user_id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  if (parsed.data.saved) {
    db.prepare('INSERT OR IGNORE INTO saved_posts (user_id, post_id, created_at) VALUES (?, ?, ?)').run(
      req.user!.id,
      postId,
      Date.now()
    );
  } else {
    db.prepare('DELETE FROM saved_posts WHERE user_id = ? AND post_id = ?').run(req.user!.id, postId);
  }
  res.json({ isSaved: parsed.data.saved });
});

// GET /api/saved-posts
router.get('/saved-posts', requireAuth, (req: AuthedRequest, res) => {
  const viewerId = req.user!.id;
  const rows = getDb().prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      1 AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM saved_posts sp
    JOIN posts p ON p.id = sp.post_id
    JOIN users u ON u.id = p.user_id
    WHERE sp.user_id = ? AND u.is_banned = 0
      AND (COALESCE(p.is_archived, 0) = 0 OR p.user_id = ?)
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY sp.created_at DESC
    LIMIT 100
  `).all(viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0][];
  res.json({ posts: rows.map((row) => hydratePost(row, viewerId)) });
});

// GET /api/explore — visual media discovery grid
router.get('/explore', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const kind = String(req.query.kind || 'all');

  const rows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged,
      (SELECT COUNT(*) FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
      (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE u.is_banned = 0 AND COALESCE(p.is_archived, 0) = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
      AND (
        ? = 'all'
        OR (? = 'photo' AND p.media_kind = 'image' AND p.post_type = 'post')
        OR (? = 'video' AND p.media_kind = 'video')
        OR (? = 'insight' AND p.post_type = 'insight')
      )
    ORDER BY (likes_count * 2 + comments_count * 3 + p.shares_count * 2) DESC, p.created_at DESC
    LIMIT 45
  `).all(
    viewerId, viewerId, viewerId, viewerId,
    viewerId, viewerId,
    viewerId, viewerId,
    kind, kind, kind, kind
  ) as Parameters<typeof hydratePost>[0][];

  res.json({ posts: rows.map((row) => hydratePost(row, viewerId)) });
});

// POST /api/posts/:id/pin — pin or unpin up to 3 posts/Insights on your profile
router.post('/posts/:id/pin', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, post_type, is_pinned FROM posts WHERE id = ?')
    .get(postId) as { id: number; user_id: number; post_type: 'post' | 'insight'; is_pinned: number } | undefined;
  if (!post || post.user_id !== req.user!.id) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const nextPinned = post.is_pinned === 1 ? 0 : 1;
  if (nextPinned === 1) {
    const pinnedCount = (
      db
        .prepare('SELECT COUNT(*) AS cnt FROM posts WHERE user_id = ? AND post_type = ? AND is_pinned = 1')
        .get(req.user!.id, post.post_type) as { cnt: number }
    ).cnt;
    if (pinnedCount >= 3) {
      res.status(400).json({ error: 'You can pin up to 3 items per tab on your profile.' });
      return;
    }
  }
  db.prepare('UPDATE posts SET is_pinned = ? WHERE id = ?').run(nextPinned, postId);
  res.json({ isPinned: nextPinned === 1 });
});

// PATCH /api/posts/:id/settings — owner post controls (archive, hide counts, commenting, reuse, preview fit)
router.patch('/posts/:id/settings', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = postSettingsSchema.safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid post settings update.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare(
      `SELECT id, user_id, is_archived, hide_likes, hide_shares, comments_disabled, allow_reuse, COALESCE(is_views_public, 0) AS is_views_public, fit_mode
       FROM posts WHERE id = ?`
    )
    .get(postId) as
    | {
        id: number;
        user_id: number;
        is_archived: number;
        hide_likes: number;
        hide_shares: number;
        comments_disabled: number;
        allow_reuse: number;
        is_views_public: number;
        fit_mode: string;
      }
    | undefined;
  if (!post || post.user_id !== req.user!.id) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  const nextArchived =
    parsed.data.isArchived !== undefined ? (parsed.data.isArchived ? 1 : 0) : post.is_archived;
  const nextHideLikes =
    parsed.data.hideLikes !== undefined ? (parsed.data.hideLikes ? 1 : 0) : post.hide_likes;
  const nextHideShares =
    parsed.data.hideShares !== undefined ? (parsed.data.hideShares ? 1 : 0) : post.hide_shares;
  const nextCommentsDisabled =
    parsed.data.commentsDisabled !== undefined
      ? parsed.data.commentsDisabled
        ? 1
        : 0
      : post.comments_disabled;
  const nextAllowReuse =
    parsed.data.allowReuse !== undefined ? (parsed.data.allowReuse ? 1 : 0) : post.allow_reuse;
  const nextIsViewsPublic =
    parsed.data.isViewsPublic !== undefined
      ? parsed.data.isViewsPublic
        ? 1
        : 0
      : post.is_views_public;
  const nextFitMode =
    parsed.data.fitMode !== undefined
      ? parsed.data.fitMode
      : post.fit_mode === 'contain'
        ? 'contain'
        : 'cover';

  db.prepare(
    `UPDATE posts
     SET is_archived = ?, hide_likes = ?, hide_shares = ?, comments_disabled = ?, allow_reuse = ?, is_views_public = ?, fit_mode = ?
     WHERE id = ?`
  ).run(nextArchived, nextHideLikes, nextHideShares, nextCommentsDisabled, nextAllowReuse, nextIsViewsPublic, nextFitMode, postId);

  const viewsCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM post_views WHERE post_id = ?')
    .get(postId) as { cnt: number };

  res.json({
    id: postId,
    isArchived: nextArchived === 1,
    hideLikes: nextHideLikes === 1,
    hideShares: nextHideShares === 1,
    commentsDisabled: nextCommentsDisabled === 1,
    allowReuse: nextAllowReuse === 1,
    isViewsPublic: nextIsViewsPublic === 1,
    viewsCount: viewsCountRow.cnt,
    fitMode: nextFitMode,
  });
});

// POST /api/posts/:id/view — record a distinct viewer for a post or insight and broadcast live count
router.post('/posts/:id/view', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, COALESCE(is_views_public, 0) AS is_views_public, is_archived FROM posts WHERE id = ?')
    .get(postId) as { id: number; user_id: number; is_views_public: number; is_archived: number } | undefined;
  if (!post || (post.is_archived === 1 && post.user_id !== req.user!.id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  const viewerId = req.user!.id;
  const now = Date.now();
  const existing = db
    .prepare('SELECT 1 FROM post_views WHERE post_id = ? AND viewer_id = ?')
    .get(postId, viewerId);

  db.prepare(
    `INSERT INTO post_views (post_id, viewer_id, viewed_at)
     VALUES (?, ?, ?)
     ON CONFLICT(post_id, viewer_id) DO UPDATE SET viewed_at = excluded.viewed_at`
  ).run(postId, viewerId, now);

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM post_views WHERE post_id = ?')
    .get(postId) as { cnt: number };
  const viewsCount = countRow.cnt;

  if (!existing) {
    const payload = { postId, viewsCount };
    if (post.is_views_public === 1) {
      broadcastRealtimeEvent('post:viewed', payload);
    } else {
      emitRealtimeEvent([post.user_id], 'post:viewed', payload);
    }
  }

  const canSeeCount = post.is_views_public === 1 || post.user_id === viewerId;
  res.json({
    ok: true,
    viewsCount: canSeeCount ? viewsCount : 0,
    isViewsPublic: post.is_views_public === 1,
  });
});

// GET /api/posts/:id/viewers — creator-only list of who viewed the post or insight
router.get('/posts/:id/viewers', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, COALESCE(is_views_public, 0) AS is_views_public FROM posts WHERE id = ?')
    .get(postId) as { id: number; user_id: number; is_views_public: number } | undefined;
  if (!post || post.user_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the creator can see who viewed this post.' });
    return;
  }

  const rows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, pv.viewed_at
      FROM post_views pv
      JOIN users u ON u.id = pv.viewer_id
      WHERE pv.post_id = ? AND u.is_banned = 0
      ORDER BY pv.viewed_at DESC
      LIMIT 50
    `)
    .all(postId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    viewed_at: number;
  }>;

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM post_views WHERE post_id = ?')
    .get(postId) as { cnt: number };

  res.json({
    viewsCount: countRow.cnt,
    isViewsPublic: post.is_views_public === 1,
    viewers: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      viewedAt: r.viewed_at,
    })),
  });
});

// PATCH /api/posts/:id/views-visibility — creator-only toggle for showing view count publicly
router.patch('/posts/:id/views-visibility', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = z.object({ isViewsPublic: z.boolean() }).safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Provide isViewsPublic boolean.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id FROM posts WHERE id = ?')
    .get(postId) as { id: number; user_id: number } | undefined;
  if (!post || post.user_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the creator can change view visibility.' });
    return;
  }

  const nextVal = parsed.data.isViewsPublic ? 1 : 0;
  db.prepare('UPDATE posts SET is_views_public = ? WHERE id = ?').run(nextVal, postId);
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM post_views WHERE post_id = ?')
    .get(postId) as { cnt: number };

  if (nextVal === 1) {
    broadcastRealtimeEvent('post:viewed', { postId, viewsCount: countRow.cnt });
  }

  res.json({ isViewsPublic: nextVal === 1, viewsCount: countRow.cnt });
});

// POST /api/posts/:id/poll-vote — vote on a post's poll
router.post('/posts/:id/poll-vote', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = postPollVoteSchema.safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Pick option A or B to vote.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, poll_question, poll_option_a, poll_option_b, is_archived FROM posts WHERE id = ?')
    .get(postId) as
    | {
        id: number;
        user_id: number;
        poll_question: string;
        poll_option_a: string;
        poll_option_b: string;
        is_archived: number;
      }
    | undefined;
  if (!post || !post.poll_question || (post.is_archived === 1 && post.user_id !== req.user!.id)) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }
  if (!canViewAccount(db, req.user!.id, post.user_id)) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }

  db.prepare(
    `INSERT INTO post_poll_votes (post_id, user_id, choice, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id, user_id) DO UPDATE SET choice = excluded.choice, created_at = excluded.created_at`
  ).run(postId, req.user!.id, parsed.data.option, Date.now());

  const counts = db
    .prepare('SELECT choice, COUNT(*) AS cnt FROM post_poll_votes WHERE post_id = ? GROUP BY choice')
    .all(postId) as Array<{ choice: 'a' | 'b'; cnt: number }>;

  res.json({
    poll: {
      question: post.poll_question,
      optionA: post.poll_option_a,
      optionB: post.poll_option_b,
      votesA: counts.find((c) => c.choice === 'a')?.cnt ?? 0,
      votesB: counts.find((c) => c.choice === 'b')?.cnt ?? 0,
      myVote: parsed.data.option,
    },
  });
});

// GET /api/posts/:id/analytics — Post Reach breakdown for post author
router.get('/posts/:id/analytics', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, shares_count, created_at FROM posts WHERE id = ?')
    .get(postId) as { id: number; user_id: number; shares_count: number; created_at: number } | undefined;
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  if (post.user_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Post Reach is only visible to the creator.' });
    return;
  }
  const likesCount = (db.prepare('SELECT COUNT(*) AS c FROM likes WHERE post_id = ?').get(postId) as { c: number }).c;
  const commentsCount = (db.prepare('SELECT COUNT(*) AS c FROM comments WHERE post_id = ?').get(postId) as { c: number }).c;
  const repostsCount = (db.prepare('SELECT COUNT(*) AS c FROM reposts WHERE post_id = ?').get(postId) as { c: number }).c;
  const savesCount = (db.prepare('SELECT COUNT(*) AS c FROM saved_posts WHERE post_id = ?').get(postId) as { c: number }).c;
  const followersCount = (db.prepare('SELECT COUNT(*) AS c FROM nantags WHERE following_id = ?').get(post.user_id) as { c: number }).c;

  const interactions = likesCount + commentsCount + post.shares_count + repostsCount + savesCount;
  const accountsReached = Math.max(interactions * 4 + followersCount + 12, interactions);
  const engagementRate = accountsReached > 0 ? Math.min(100, Math.round((interactions / accountsReached) * 1000) / 10) : 0;

  res.json({
    likesCount,
    commentsCount,
    sharesCount: post.shares_count,
    repostsCount,
    savesCount,
    interactions,
    accountsReached,
    engagementRate,
    createdAt: post.created_at,
  });
});

// POST /api/posts (Supports single photo/video or FrameStack carousel up to 6 media items)
router.post('/posts', requireAuth, uploadPostMedia.array('media', 6), async (req: AuthedRequest, res) => {
  const uploadedFiles = Array.isArray(req.files) ? req.files : [];
  const caption = String(req.body.caption || '').trim().slice(0, 600);
  if (uploadedFiles.length === 0 && !caption) {
    res.status(400).json({ error: 'Please attach media or write text.' });
    return;
  }

  const location = String(req.body.location || '').trim().slice(0, 80);
  const mediaGallery: Array<{ url: string; kind: 'image' | 'video' }> = [];
  for (const uploadedFile of uploadedFiles.slice(0, 6)) {
    const url = await saveUploadedMedia('posts', uploadedFile);
    const kind = getMediaKindFromMime(uploadedFile.mimetype, uploadedFile.originalname) === 'video' ? 'video' : 'image';
    mediaGallery.push({ url, kind });
  }
  const mediaUrl = mediaGallery.length > 0 ? mediaGallery[0].url : '';
  const mediaKind = mediaGallery.length > 0 ? mediaGallery[0].kind : 'image';
  const now = Date.now();

  const filterUsed = String(req.body.filter || req.body.filterUsed || req.body.bgColor || '').trim().slice(0, 120);
  const hasPhotoSlide = mediaGallery.some((m) => m.kind === 'image');
  const audioUrl = hasPhotoSlide ? sanitizeExternalAudioUrl(req.body.audioUrl) : '';
  const audioTitle = audioUrl ? String(req.body.audioTitle || 'Selected track').trim().slice(0, 80) : '';
  const audioArtist = audioUrl ? String(req.body.audioArtist || '').trim().slice(0, 80) : '';
  const audioCoverUrl = audioUrl ? sanitizeExternalImageUrl(req.body.audioCoverUrl) : '';
  const rawStart = Number(req.body.audioStartSec);
  const rawDur = Number(req.body.audioDurationSec);
  const audioStartSec = audioUrl && Number.isFinite(rawStart) ? Math.max(0, Math.min(600, rawStart)) : 0;
  const audioDurationSec = audioUrl && Number.isFinite(rawDur) && rawDur > 0 ? Math.max(5, Math.min(60, rawDur)) : 15;
  const fitMode = String(req.body.fitMode || '').trim() === 'contain' ? 'contain' : 'cover';
  const promptText = String(req.body.promptText || '').trim().slice(0, 80);
  const rawPoll = parseJsonField<{ question?: string; optionA?: string; optionB?: string }>(req.body.poll);
  const pollQuestion = rawPoll?.question ? String(rawPoll.question).trim().slice(0, 120) : '';
  const pollOptionA = rawPoll?.optionA ? String(rawPoll.optionA).trim().slice(0, 48) : '';
  const pollOptionB = rawPoll?.optionB ? String(rawPoll.optionB).trim().slice(0, 48) : '';
  const hasPoll = Boolean(pollQuestion && pollOptionA && pollOptionB);
  const hideLikes = req.body.hideLikes === 'true' || req.body.hideLikes === true ? 1 : 0;
  const hideShares = req.body.hideShares === 'true' || req.body.hideShares === true ? 1 : 0;
  const commentsDisabled = req.body.commentsDisabled === 'true' || req.body.commentsDisabled === true ? 1 : 0;
  const allowReuse = req.body.allowReuse === 'false' || req.body.allowReuse === false ? 0 : 1;
  const isViewsPublic = req.body.isViewsPublic === 'true' || req.body.isViewsPublic === true ? 1 : 0;

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO posts (
      user_id, post_type, caption, media_url, media_kind, media_type, filter_used, media_gallery, location,
      audio_url, audio_title, audio_artist, audio_cover, audio_start_sec, audio_duration_sec,
      hide_likes, hide_shares, comments_disabled, allow_reuse, is_views_public, fit_mode, prompt_text,
      poll_question, poll_option_a, poll_option_b,
      shares_count, created_at
    )
    VALUES (?, 'post', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    req.user!.id,
    caption,
    mediaUrl,
    mediaKind,
    mediaKind,
    filterUsed,
    JSON.stringify(mediaGallery),
    location,
    audioUrl,
    audioTitle,
    audioArtist,
    audioCoverUrl,
    audioStartSec,
    audioDurationSec,
    hideLikes,
    hideShares,
    commentsDisabled,
    allowReuse,
    isViewsPublic,
    fitMode,
    promptText,
    hasPoll ? pollQuestion : '',
    hasPoll ? pollOptionA : '',
    hasPoll ? pollOptionB : '',
    now
  );

  const postId = Number(info.lastInsertRowid);
  try {
    db.prepare('UPDATE users SET xp_points = xp_points + 30 WHERE id = ?').run(req.user!.id);
  } catch {
    // non-fatal XP award
  }
  syncPostHashtags(db, postId, caption);
  const rawTagged = parseJsonField<unknown>(req.body.taggedUsers);
  const taggedUsers = rawTagged
    ? syncPostTags(db, postId, rawTagged, { id: req.user!.id, username: req.user!.username }, 'post')
    : [];
  notifyMentionedUsers(db, extractMentions(caption), { id: req.user!.id, username: req.user!.username }, {
    contextLabel: 'in a post',
    bodyPreview: caption,
    targetUrl: `/post/${postId}`,
    postId,
    excludeUserIds: taggedUsers.map((t) => t.id),
  });

  recordActivityLog({
    level: 'info',
    category: 'content',
    action: 'post_created',
    actorUsername: req.user!.username,
    targetLabel: `post:${postId}`,
    details: `${mediaGallery.length > 1 ? `FrameStack (${mediaGallery.length})` : mediaKind} post created${audioUrl ? ' with music' : ''}.`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({
    post: {
      id: postId,
      postType: 'post',
      caption,
      mediaUrl,
      mediaKind,
      mediaGallery,
      location,
      isPinned: false,
      isArchived: false,
      hideLikes: hideLikes === 1,
      hideShares: hideShares === 1,
      commentsDisabled: commentsDisabled === 1,
      allowReuse: allowReuse === 1,
      isViewsPublic: isViewsPublic === 1,
      viewsCount: 0,
      fitMode,
      promptText,
      poll: hasPoll
        ? {
            question: pollQuestion,
            optionA: pollOptionA,
            optionB: pollOptionB,
            votesA: 0,
            votesB: 0,
            myVote: null,
          }
        : null,
      audioUrl,
      audioTitle,
      audioArtist,
      audioCoverUrl,
      audioStartSec,
      audioDurationSec,
      sharesCount: 0,
      likesCount: 0,
      commentsCount: 0,
      isLiked: false,
      isSaved: false,
      createdAt: now,
      taggedUsers,
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
        isNantagged: false,
      },
    },
  });
});

// POST /api/insights
router.post('/insights', requireAuth, uploadInsightMedia.single('media'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please attach a vertical video or photo for your Insight.' });
    return;
  }

  const caption = String(req.body.caption || '').trim().slice(0, 600);
  const mediaUrl = await saveUploadedMedia('insights', req.file);
  const mediaKind = getMediaKindFromMime(req.file.mimetype, req.file.originalname);
  const now = Date.now();

  const audioTrack = String(req.body.audioTrack || req.body.audioTitle || '').trim().slice(0, 100);
  const filterUsed = String(req.body.filter || req.body.filterUsed || '').trim().slice(0, 50);

  const isViewsPublic = req.body.isViewsPublic === 'true' || req.body.isViewsPublic === true ? 1 : 0;

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, media_type, filter_used, is_views_public, shares_count, created_at)
    VALUES (?, 'insight', ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(req.user!.id, caption, mediaUrl, mediaKind, mediaKind, filterUsed, isViewsPublic, now);

  const postId = Number(info.lastInsertRowid);
  try {
    db.prepare(`
      INSERT INTO insights (id, user_id, video_url, thumbnail_url, caption, audio_track, views_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(postId, req.user!.id, mediaUrl, mediaUrl, caption, audioTrack, now);
  } catch {
    // fallback if exists
  }
  syncPostHashtags(db, postId, caption);
  const rawTagged = parseJsonField<unknown>(req.body.taggedUsers);
  const taggedUsers = rawTagged
    ? syncPostTags(db, postId, rawTagged, { id: req.user!.id, username: req.user!.username }, 'insight')
    : [];
  notifyMentionedUsers(db, extractMentions(caption), { id: req.user!.id, username: req.user!.username }, {
    contextLabel: 'in an Insight',
    bodyPreview: caption,
    targetUrl: `/post/${postId}`,
    postId,
    excludeUserIds: taggedUsers.map((t) => t.id),
  });

  recordActivityLog({
    level: 'info',
    category: 'content',
    action: 'insight_created',
    actorUsername: req.user!.username,
    targetLabel: `insight:${postId}`,
    details: `${mediaKind} Insight created.`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({
    insight: {
      id: postId,
      postType: 'insight',
      caption,
      mediaUrl,
      mediaKind,
      isViewsPublic: isViewsPublic === 1,
      viewsCount: 0,
      sharesCount: 0,
      likesCount: 0,
      commentsCount: 0,
      isLiked: false,
      isSaved: false,
      createdAt: now,
      taggedUsers,
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
        isNantagged: false,
      },
    },
  });
});

// POST /api/posts/:id/like
router.post('/posts/:id/like', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }

  const db = getDb();
  const post = db.prepare('SELECT id, user_id, post_type FROM posts WHERE id = ?').get(postId) as
    | { id: number; user_id: number; post_type: 'post' | 'insight' }
    | undefined;
  if (!post || !canViewAccount(db, req.user!.id, post.user_id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  const existing = db.prepare('SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?').get(req.user!.id, postId);
  let isLiked = false;

  if (existing) {
    db.prepare('DELETE FROM likes WHERE user_id = ? AND (post_id = ? OR target_id = ?)').run(req.user!.id, postId, postId);
  } else {
    const targetType = post.post_type === 'insight' ? 'insight' : 'post';
    db.prepare('INSERT INTO likes (user_id, post_id, target_id, target_type, created_at) VALUES (?, ?, ?, ?, ?)').run(
      req.user!.id,
      postId,
      postId,
      targetType,
      Date.now()
    );
    isLiked = true;
    createAndPushNotification({
      recipientId: post.user_id,
      actorId: req.user!.id,
      type: 'like',
      title: `${req.user!.username} liked your ${post.post_type === 'insight' ? 'Insight' : 'post'}`,
      body: '',
      targetUrl: `/post/${postId}`,
      postId,
    });
  }

  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM likes WHERE post_id = ?').get(postId) as { cnt: number };
  res.json({ isLiked, likesCount: cnt.cnt });
});

// GET /api/posts/:id/comments
router.get('/posts/:id/comments', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }

  const db = getDb();
  const post = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(postId) as { user_id: number } | undefined;
  if (!post || !canViewAccount(db, req.user!.id, post.user_id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const rows = db.prepare(`
    SELECT c.id, c.post_id, c.parent_comment_id, c.body,
           COALESCE(c.media_url, '') AS media_url,
           COALESCE(c.sticker, '') AS sticker,
           c.created_at, c.edited_at,
           u.id AS user_id, u.username, u.display_name, u.avatar_url, u.has_badge,
           pu.username AS reply_to_username,
           (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id) AS likes_count,
           EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = ?) AS is_liked
    FROM comments c
    JOIN users u ON u.id = c.user_id
    LEFT JOIN comments pc ON pc.id = c.parent_comment_id
    LEFT JOIN users pu ON pu.id = pc.user_id
    WHERE c.post_id = ? AND u.is_banned = 0
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY c.created_at ASC
  `).all(req.user!.id, postId, req.user!.id, req.user!.id) as Array<{
    id: number;
    post_id: number;
    parent_comment_id: number | null;
    body: string;
    media_url: string;
    sticker: string;
    created_at: number;
    edited_at: number | null;
    user_id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    reply_to_username: string | null;
    likes_count: number;
    is_liked: number;
  }>;

  res.json({
    comments: rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      parentCommentId: r.parent_comment_id ?? null,
      replyToUsername: r.reply_to_username ?? null,
      body: r.body,
      mediaUrl: r.media_url || '',
      sticker: r.sticker || '',
      createdAt: r.created_at,
      editedAt: r.edited_at ?? null,
      canDelete: r.user_id === req.user!.id || post.user_id === req.user!.id,
      likesCount: Number(r.likes_count || 0),
      isLiked: r.is_liked === 1,
      author: {
        id: r.user_id,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        hasBadge: r.has_badge === 1,
      },
    })),
  });
});

// GET /api/posts/:id/likes (list members who liked this post)
router.get('/posts/:id/likes', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const db = getDb();
  const viewerId = req.user!.id;
  const post = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(postId) as { user_id: number } | undefined;
  if (!post || !canViewAccount(db, viewerId, post.user_id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const rows = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.is_private,
             (SELECT COUNT(*) FROM nantags vn WHERE vn.follower_id = ? AND vn.following_id = u.id) AS is_nantagged,
             (SELECT COUNT(*) FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = u.id) AS is_requested
      FROM likes l
      JOIN users u ON u.id = l.user_id
      WHERE l.post_id = ? AND u.is_banned = 0
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
             OR (b.blocker_id = u.id AND b.blocked_id = ?)
        )
      ORDER BY l.created_at DESC
      LIMIT 120
      `
    )
    .all(viewerId, viewerId, postId, viewerId, viewerId) as Array<{
      id: number;
      username: string;
      display_name: string;
      bio: string;
      avatar_url: string;
      has_badge: number;
      is_private: number;
      is_nantagged: number;
      is_requested: number;
    }>;

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      bio: r.bio,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      isPrivate: r.is_private === 1,
      isNantagged: r.is_nantagged === 1,
      followStatus: r.is_nantagged === 1 ? 'following' : r.is_requested === 1 ? 'pending' : 'none',
      isSelf: r.id === viewerId,
    })),
  });
});

// DELETE /api/posts/:id/comments/:commentId (comment author or post owner)
router.delete('/posts/:id/comments/:commentId', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(postId) || postId <= 0 || !Number.isInteger(commentId) || commentId <= 0) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(
      `SELECT c.id, c.user_id AS comment_author_id, p.user_id AS post_owner_id
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       WHERE c.id = ? AND c.post_id = ?`
    )
    .get(commentId, postId) as
    | { id: number; comment_author_id: number; post_owner_id: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Comment not found.' });
    return;
  }
  if (row.comment_author_id !== req.user!.id && row.post_owner_id !== req.user!.id) {
    res.status(403).json({ error: 'You cannot delete this comment.' });
    return;
  }

  // Delete comment and any nested replies in this thread
  const toDelete = new Set<number>([commentId]);
  let frontier = [commentId];
  const childStmt = db.prepare('SELECT id FROM comments WHERE parent_comment_id = ? AND post_id = ?');
  while (frontier.length > 0) {
    const nextFrontier: number[] = [];
    for (const pid of frontier) {
      const children = childStmt.all(pid, postId) as Array<{ id: number }>;
      for (const ch of children) {
        if (!toDelete.has(ch.id)) {
          toDelete.add(ch.id);
          nextFrontier.push(ch.id);
        }
      }
    }
    frontier = nextFrontier;
  }
  const delStmt = db.prepare('DELETE FROM comments WHERE id = ?');
  for (const idToDel of toDelete) {
    delStmt.run(idToDel);
  }

  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM comments WHERE post_id = ?').get(postId) as { cnt: number };
  res.json({ ok: true, deletedIds: Array.from(toDelete), commentsCount: cnt.cnt });
});

// PATCH /api/posts/:id/comments/:commentId (comment author only)
router.patch('/posts/:id/comments/:commentId', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const commentId = Number(req.params.commentId);
  const bodySchema = z.object({ body: z.string().trim().min(1, 'Write a comment first.').max(500) });
  const parsed = bodySchema.safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !Number.isInteger(commentId) || commentId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid request.' : parsed.error.issues[0]?.message });
    return;
  }
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id FROM comments WHERE id = ? AND post_id = ?')
    .get(commentId, postId) as { id: number; user_id: number } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Comment not found.' });
    return;
  }
  if (row.user_id !== req.user!.id) {
    res.status(403).json({ error: 'You can only edit your own comment.' });
    return;
  }
  const editedAt = Date.now();
  db.prepare('UPDATE comments SET body = ?, content = ?, edited_at = ? WHERE id = ?').run(
    parsed.data.body,
    parsed.data.body,
    editedAt,
    commentId
  );
  res.json({ ok: true, body: parsed.data.body, editedAt });
});

// POST /api/comments/:commentId/like
router.post('/comments/:commentId/like', requireAuth, (req: AuthedRequest, res) => {
  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    res.status(400).json({ error: 'Invalid comment ID.' });
    return;
  }
  const db = getDb();
  const comment = db
    .prepare(
      `SELECT c.id, c.post_id, c.user_id AS comment_author_id, c.body, p.user_id AS post_owner_id
       FROM comments c
       JOIN posts p ON p.id = c.post_id
       WHERE c.id = ?`
    )
    .get(commentId) as
    | { id: number; post_id: number; comment_author_id: number; body: string; post_owner_id: number }
    | undefined;
  if (!comment || !canViewAccount(db, req.user!.id, comment.post_owner_id)) {
    res.status(404).json({ error: 'Comment not found.' });
    return;
  }
  const existing = db
    .prepare('SELECT 1 FROM comment_likes WHERE user_id = ? AND comment_id = ?')
    .get(req.user!.id, commentId);
  let isLiked = false;
  if (existing) {
    db.prepare('DELETE FROM comment_likes WHERE user_id = ? AND comment_id = ?').run(req.user!.id, commentId);
  } else {
    db.prepare('INSERT INTO comment_likes (user_id, comment_id, created_at) VALUES (?, ?, ?)').run(
      req.user!.id,
      commentId,
      Date.now()
    );
    isLiked = true;
    createAndPushNotification({
      recipientId: comment.comment_author_id,
      actorId: req.user!.id,
      type: 'like',
      title: `${req.user!.username} liked your comment`,
      body: comment.body.slice(0, 100),
      targetUrl: `/post/${comment.post_id}`,
      postId: comment.post_id,
    });
  }
  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM comment_likes WHERE comment_id = ?').get(commentId) as { cnt: number };
  res.json({ isLiked, likesCount: cnt.cnt });
});

// POST /api/posts/:id/comments (supports text, @mentions, stickers, and optional photo upload)
router.post('/posts/:id/comments', requireAuth, uploadPostMedia.single('photo'), async (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const rawBody = req.body || {};
  const parsed = commentSchema.safeParse({
    body: rawBody.body,
    parentCommentId: rawBody.parentCommentId ? Number(rawBody.parentCommentId) : null,
    sticker: rawBody.sticker,
    mediaUrl: rawBody.mediaUrl,
  });
  const uploadedPhoto = req.file;
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid post ID.' : parsed.error.issues[0]?.message });
    return;
  }

  const commentBody = parsed.data.body.trim();
  const commentSticker = parsed.data.sticker.trim();
  const rawMediaUrl = parsed.data.mediaUrl.trim();
  const safeExternalMediaUrl =
    rawMediaUrl && (/^https:\/\//i.test(rawMediaUrl) || /^\/uploads\/posts\/[\w.-]+$/.test(rawMediaUrl))
      ? rawMediaUrl
      : '';
  if (!commentBody && !commentSticker && !uploadedPhoto && !safeExternalMediaUrl) {
    res.status(400).json({ error: 'Write a comment, pick a GIF or sticker, or attach a photo.' });
    return;
  }
  if (uploadedPhoto && getMediaKindFromMime(uploadedPhoto.mimetype, uploadedPhoto.originalname) !== 'image') {
    res.status(400).json({ error: 'Only image files can be attached to comments.' });
    return;
  }

  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id, post_type, comments_disabled FROM posts WHERE id = ?')
    .get(postId) as
    | { id: number; user_id: number; post_type: 'post' | 'insight'; comments_disabled: number }
    | undefined;
  if (!post || !canViewAccount(db, req.user!.id, post.user_id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  if (post.comments_disabled === 1) {
    res.status(403).json({ error: 'Commenting is turned off for this post.' });
    return;
  }

  let parentComment: { id: number; user_id: number; username: string } | undefined;
  const parentCommentId = parsed.data.parentCommentId ?? null;
  if (parentCommentId !== null) {
    parentComment = db
      .prepare(
        `SELECT c.id, c.user_id, u.username
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.id = ? AND c.post_id = ? AND u.is_banned = 0`
      )
      .get(parentCommentId, postId) as { id: number; user_id: number; username: string } | undefined;
    if (!parentComment || isBlocked(db, req.user!.id, parentComment.user_id)) {
      res.status(404).json({ error: 'Comment you are replying to was not found.' });
      return;
    }
  }

  const mediaUrl = uploadedPhoto ? await saveUploadedMedia('posts', uploadedPhoto) : safeExternalMediaUrl;
  const notifText =
    commentBody ||
    (commentSticker
      ? `Sent a sticker ${commentSticker}`
      : safeExternalMediaUrl
        ? 'Commented with a GIF'
        : 'Shared a photo');

  const now = Date.now();
  const targetType = post.post_type === 'insight' ? 'insight' : 'post';
  const info = db
    .prepare(
      'INSERT INTO comments (post_id, parent_comment_id, user_id, body, content, media_url, sticker, target_id, target_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      postId,
      parentComment ? parentComment.id : null,
      req.user!.id,
      commentBody,
      commentBody,
      mediaUrl,
      commentSticker,
      postId,
      targetType,
      now
    );

  if (parentComment && parentComment.user_id !== req.user!.id) {
    createAndPushNotification({
      recipientId: parentComment.user_id,
      actorId: req.user!.id,
      type: 'comment',
      title: `${req.user!.username} replied to your comment`,
      body: notifText.slice(0, 120),
      targetUrl: `/post/${postId}`,
      postId,
    });
  }

  if (post.user_id !== parentComment?.user_id) {
    createAndPushNotification({
      recipientId: post.user_id,
      actorId: req.user!.id,
      type: 'comment',
      title: parentComment
        ? `${req.user!.username} replied to a comment on your ${post.post_type === 'insight' ? 'Insight' : 'post'}`
        : `${req.user!.username} commented on your ${post.post_type === 'insight' ? 'Insight' : 'post'}`,
      body: notifText.slice(0, 120),
      targetUrl: `/post/${postId}`,
      postId,
    });
  }

  const excludedIds = [post.user_id];
  if (parentComment) excludedIds.push(parentComment.user_id);
  if (commentBody) {
    notifyMentionedUsers(db, extractMentions(commentBody), { id: req.user!.id, username: req.user!.username }, {
      contextLabel: parentComment ? 'in a reply' : 'in a comment',
      bodyPreview: commentBody,
      targetUrl: `/post/${postId}`,
      postId,
      excludeUserIds: excludedIds,
    });
  }

  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM comments WHERE post_id = ?').get(postId) as { cnt: number };

  res.status(201).json({
    comment: {
      id: Number(info.lastInsertRowid),
      postId,
      parentCommentId: parentComment ? parentComment.id : null,
      replyToUsername: parentComment ? parentComment.username : null,
      body: commentBody,
      mediaUrl,
      sticker: commentSticker,
      createdAt: now,
      editedAt: null,
      canDelete: true,
      likesCount: 0,
      isLiked: false,
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
      },
    },
    commentsCount: cnt.cnt,
  });
});

// POST /api/posts/:id/share (increment share counter for link copy)
router.post('/posts/:id/share', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }

  const db = getDb();
  const post = db.prepare('SELECT id, user_id, post_type FROM posts WHERE id = ?').get(postId) as
    | { id: number; user_id: number; post_type: 'post' | 'insight' }
    | undefined;
  if (!post || !canViewAccount(db, req.user!.id, post.user_id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  db.prepare('UPDATE posts SET shares_count = shares_count + 1 WHERE id = ?').run(postId);
  const updated = db.prepare('SELECT shares_count FROM posts WHERE id = ?').get(postId) as { shares_count: number };

  createAndPushNotification({
    recipientId: post.user_id,
    actorId: req.user!.id,
    type: 'share',
    title: `${req.user!.username} shared your ${post.post_type === 'insight' ? 'Insight' : 'post'}`,
    body: 'Copied a share link to your content.',
    targetUrl: `/post/${postId}`,
    postId,
  });

  res.json({ sharesCount: updated.shares_count });
});

const ALLOWED_CHRONICLE_REACTIONS = ['❤️', '🔥', '😂', '😮', '👏', '😢'] as const;

const chronicleReactionSchema = z.object({
  emoji: z.enum(ALLOWED_CHRONICLE_REACTIONS),
});

const chronicleCommentSchema = z.object({
  body: z.string().trim().min(1, 'Write a comment first.').max(400),
});

function getChronicleReactionSummary(chronicleId: number, viewerId: number) {
  const db = getDb();
  const breakdownRows = db.prepare(`
    SELECT emoji, COUNT(*) AS cnt
    FROM chronicle_reactions
    WHERE chronicle_id = ?
    GROUP BY emoji
    ORDER BY cnt DESC, emoji ASC
  `).all(chronicleId) as Array<{ emoji: string; cnt: number }>;

  const mine = db.prepare(`
    SELECT emoji FROM chronicle_reactions WHERE chronicle_id = ? AND user_id = ?
  `).get(chronicleId, viewerId) as { emoji: string } | undefined;

  const reactionsCount = breakdownRows.reduce((sum, r) => sum + r.cnt, 0);
  return {
    myReaction: mine?.emoji ?? null,
    reactionsCount,
    reactionBreakdown: breakdownRows.map((r) => ({ emoji: r.emoji, count: r.cnt })),
  };
}

// GET /api/chronicles/archive (Owner-only list of all own active & expired Chronicles)
router.get('/chronicles/archive', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();
  const rows = db
    .prepare(
      `
      SELECT c.id, c.caption, c.media_url, c.media_kind, c.audio_url, c.audio_title, c.audio_artist,
             c.editor_meta, c.audience, c.expires_at, c.created_at,
             (SELECT COUNT(*) FROM chronicle_reactions cr WHERE cr.chronicle_id = c.id) AS reactions_count,
             (SELECT COUNT(*) FROM chronicle_comments cc WHERE cc.chronicle_id = c.id) AS comments_count
      FROM chronicles c
      WHERE c.user_id = ?
      ORDER BY c.created_at DESC
      LIMIT 80
      `
    )
    .all(viewerId) as Array<{
      id: number;
      caption: string;
      media_url: string;
      media_kind: 'image' | 'video';
      audio_url: string;
      audio_title: string;
      audio_artist: string;
      editor_meta: string;
      audience: 'public' | 'close_friends';
      expires_at: number;
      created_at: number;
      reactions_count: number;
      comments_count: number;
    }>;

  res.json({
    items: rows.map((r) => {
      let editorMeta: unknown = null;
      if (r.editor_meta) {
        try {
          editorMeta = JSON.parse(r.editor_meta);
        } catch {
          editorMeta = null;
        }
      }
      return {
        id: r.id,
        caption: r.caption,
        mediaUrl: r.media_url,
        mediaKind: r.media_kind,
        audioUrl: r.audio_url || '',
        audioTitle: r.audio_title || '',
        audioArtist: r.audio_artist || '',
        editorMeta,
        audience: r.audience === 'close_friends' ? 'close_friends' : 'public',
        expiresAt: r.expires_at,
        createdAt: r.created_at,
        isExpired: r.expires_at <= now,
        reactionsCount: r.reactions_count,
        commentsCount: r.comments_count,
      };
    }),
  });
});

// DELETE /api/chronicles/:id (Owner-only)
router.delete('/chronicles/:id', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT id, user_id FROM chronicles WHERE id = ?').get(chronicleId) as
    | { id: number; user_id: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Chronicle not found.' });
    return;
  }
  if (row.user_id !== req.user!.id) {
    res.status(403).json({ error: 'You can only delete your own Chronicles.' });
    return;
  }
  db.prepare('DELETE FROM chronicles WHERE id = ?').run(chronicleId);
  res.json({ ok: true });
});

// POST /api/shared-chronicles — create a collaborative Shared Chronicle thread (invite up to 5 friends)
router.post('/shared-chronicles', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({
    title: z.string().trim().min(1, 'Give your shared Chronicle a title.').max(60),
    memberIds: z.array(z.number().int().positive()).max(5, 'Invite up to 5 friends per shared Chronicle.').optional().default([]),
  }).safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid shared Chronicle details.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();
  const expiresAt = now + CHRONICLE_TTL_MS;

  const uniqueFriends = Array.from(new Set(parsed.data.memberIds))
    .filter((id) => id !== viewerId)
    .slice(0, 5);

  const info = db.prepare(`
    INSERT INTO shared_chronicle_threads (creator_id, title, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(viewerId, parsed.data.title, now, expiresAt);
  const threadId = Number(info.lastInsertRowid);

  db.prepare(`
    INSERT INTO shared_chronicle_members (thread_id, user_id, invited_by, joined_at)
    VALUES (?, ?, ?, ?)
  `).run(threadId, viewerId, viewerId, now);

  const addedMembers: Array<{ id: number; username: string; displayName: string; avatarUrl: string }> = [
    {
      id: viewerId,
      username: req.user!.username,
      displayName: req.user!.display_name,
      avatarUrl: req.user!.avatar_url,
    },
  ];

  for (const friendId of uniqueFriends) {
    if (isBlocked(db, viewerId, friendId)) continue;
    const friend = db.prepare('SELECT id, username, display_name, avatar_url, is_banned FROM users WHERE id = ?').get(friendId) as
      | { id: number; username: string; display_name: string; avatar_url: string; is_banned: number }
      | undefined;
    if (!friend || friend.is_banned === 1) continue;
    db.prepare(`
      INSERT OR IGNORE INTO shared_chronicle_members (thread_id, user_id, invited_by, joined_at)
      VALUES (?, ?, ?, ?)
    `).run(threadId, friend.id, viewerId, now);
    addedMembers.push({
      id: friend.id,
      username: friend.username,
      displayName: friend.display_name,
      avatarUrl: friend.avatar_url,
    });
    createAndPushNotification({
      recipientId: friend.id,
      actorId: viewerId,
      type: 'share',
      title: `@${req.user!.username} invited you to a Shared Chronicle`,
      body: `Add a moment to "${parsed.data.title}"`,
      targetUrl: '/',
    });
  }

  res.status(201).json({
    thread: {
      id: threadId,
      title: parsed.data.title,
      creatorId: viewerId,
      memberCount: addedMembers.length,
      members: addedMembers,
    },
  });
});

// POST /api/shared-chronicles/:threadId/invite — invite additional friends (max 5 friends)
router.post('/shared-chronicles/:threadId/invite', requireAuth, (req: AuthedRequest, res) => {
  const threadId = Number(req.params.threadId);
  const parsed = z.object({ memberIds: z.array(z.number().int().positive()).min(1).max(5) }).safeParse(req.body);
  if (!Number.isInteger(threadId) || threadId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Select up to 5 friends to invite.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const thread = db.prepare(`
    SELECT id, creator_id, title, expires_at FROM shared_chronicle_threads WHERE id = ?
  `).get(threadId) as { id: number; creator_id: number; title: string; expires_at: number } | undefined;

  if (!thread || thread.expires_at <= Date.now()) {
    res.status(404).json({ error: 'Shared Chronicle thread expired or not found.' });
    return;
  }

  const isMember = Boolean(
    db.prepare('SELECT 1 FROM shared_chronicle_members WHERE thread_id = ? AND user_id = ?').get(threadId, viewerId)
  );
  if (!isMember) {
    res.status(403).json({ error: 'Only members of this shared Chronicle can invite friends.' });
    return;
  }

  const existingCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM shared_chronicle_members WHERE thread_id = ? AND user_id != ?')
    .get(threadId, thread.creator_id) as { cnt: number };

  let slotsLeft = Math.max(0, 5 - existingCountRow.cnt);
  if (slotsLeft === 0) {
    res.status(400).json({ error: 'This shared Chronicle already has the maximum of 5 invited friends.' });
    return;
  }

  const now = Date.now();
  let added = 0;
  for (const friendId of Array.from(new Set(parsed.data.memberIds))) {
    if (slotsLeft <= 0) break;
    if (friendId === viewerId || isBlocked(db, viewerId, friendId)) continue;
    const already = db
      .prepare('SELECT 1 FROM shared_chronicle_members WHERE thread_id = ? AND user_id = ?')
      .get(threadId, friendId);
    if (already) continue;
    const friend = db.prepare('SELECT id, is_banned FROM users WHERE id = ?').get(friendId) as
      | { id: number; is_banned: number }
      | undefined;
    if (!friend || friend.is_banned === 1) continue;
    db.prepare(`
      INSERT INTO shared_chronicle_members (thread_id, user_id, invited_by, joined_at)
      VALUES (?, ?, ?, ?)
    `).run(threadId, friend.id, viewerId, now);
    slotsLeft -= 1;
    added += 1;
    createAndPushNotification({
      recipientId: friend.id,
      actorId: viewerId,
      type: 'share',
      title: `@${req.user!.username} added you to "${thread.title}"`,
      body: 'Open Chronicles to post your own slide to this shared Chronicle.',
      targetUrl: '/',
    });
  }

  res.json({ ok: true, addedCount: added });
});

// GET /api/chronicles/prompt/:promptId — inspect an "Add Yours" prompt chain
router.get('/chronicles/prompt/:promptId', requireAuth, (req: AuthedRequest, res) => {
  const promptId = String(req.params.promptId || '').trim();
  if (!promptId) {
    res.status(400).json({ error: 'Invalid prompt ID.' });
    return;
  }

  const db = getDb();
  const now = Date.now();
  const rows = db.prepare(`
    SELECT c.id, c.prompt_text, c.created_at, u.id AS user_id, u.username, u.display_name, u.avatar_url
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    WHERE c.prompt_id = ? AND c.expires_at > ? AND u.is_banned = 0
    ORDER BY c.created_at ASC
    LIMIT 40
  `).all(promptId, now) as Array<{
    id: number; prompt_text: string; created_at: number;
    user_id: number; username: string; display_name: string; avatar_url: string;
  }>;

  res.json({
    promptId,
    promptText: rows[0]?.prompt_text || '',
    count: rows.length,
    contributors: rows.map((r) => ({
      chronicleId: r.id,
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      createdAt: r.created_at,
    })),
  });
});

// GET /api/chronicles (Only active 24h Chronicles grouped by user or Collaborative Shared Thread)
router.get('/chronicles', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const now = Date.now();
  const viewerId = req.user!.id;

  const rows = db.prepare(`
    SELECT c.id, c.user_id, c.caption, c.media_url, c.media_kind,
           c.audio_url, c.audio_title, c.audio_artist,
           c.editor_meta, c.audience, c.prompt_id, c.prompt_text, c.shared_thread_id,
           c.unlock_at, c.teaser_caption,
           c.original_chronicle_id, c.original_author_id,
           ocu.username AS orig_author_username, ocu.display_name AS orig_author_display_name,
           ocu.avatar_url AS orig_author_avatar_url, ocu.has_badge AS orig_author_has_badge,
           c.expires_at, c.created_at,
           u.username, u.display_name, u.avatar_url, u.has_badge,
           (SELECT COUNT(*) FROM chronicle_comments cc WHERE cc.chronicle_id = c.id) AS comments_count,
           (SELECT COUNT(*) FROM chronicle_views cv WHERE cv.chronicle_id = c.id) AS views_count,
           CASE WHEN EXISTS (
             SELECT 1 FROM chronicle_views cv2 WHERE cv2.chronicle_id = c.id AND cv2.viewer_id = ?
           ) THEN 1 ELSE 0 END AS has_viewed,
           CASE WHEN EXISTS (
             SELECT 1 FROM chronicle_unlock_subscriptions cus WHERE cus.chronicle_id = c.id AND cus.user_id = ?
           ) THEN 1 ELSE 0 END AS is_unlock_subscribed,
           CASE WHEN c.prompt_id != '' THEN (
             SELECT COUNT(*) FROM chronicles cp WHERE cp.prompt_id = c.prompt_id AND cp.expires_at > ?
           ) ELSE 0 END AS prompt_count
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    LEFT JOIN users ocu ON ocu.id = c.original_author_id
    WHERE c.expires_at > ? AND u.is_banned = 0
      AND (
        (c.shared_thread_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM shared_chronicle_members scm WHERE scm.thread_id = c.shared_thread_id AND scm.user_id = ?
        ))
        OR u.id = ? OR u.is_private = 0 OR EXISTS (
          SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
        )
      )
      AND (u.id = ? OR c.audience != 'close_friends' OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ) OR EXISTS (
        SELECT 1 FROM user_lists ul WHERE ul.user_id = u.id AND ul.target_id = ? AND ul.list_type = 'inner_circle'
      ))
      AND (u.id = ? OR NOT EXISTS (
        SELECT 1 FROM chronicle_hidden_users chu
        WHERE chu.owner_id = u.id AND chu.hidden_user_id = ?
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY c.created_at ASC
  `).all(viewerId, viewerId, now, now, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Array<{
    id: number; user_id: number; caption: string; media_url: string;
    media_kind: 'image' | 'video';
    audio_url: string; audio_title: string; audio_artist: string;
    editor_meta: string; audience: 'public' | 'close_friends';
    prompt_id: string; prompt_text: string; prompt_count: number;
    shared_thread_id: number | null;
    unlock_at: number | null;
    teaser_caption: string;
    original_chronicle_id: number | null;
    original_author_id: number | null;
    orig_author_username: string | null;
    orig_author_display_name: string | null;
    orig_author_avatar_url: string | null;
    orig_author_has_badge: number | null;
    is_unlock_subscribed: number;
    expires_at: number; created_at: number;
    username: string; display_name: string; avatar_url: string; has_badge: number;
    comments_count: number;
    views_count: number;
    has_viewed: number;
  }>;

  // Hydrate active collaborative shared threads that the viewer belongs to
  const sharedThreadRows = db.prepare(`
    SELECT t.id, t.title, t.creator_id, t.expires_at
    FROM shared_chronicle_threads t
    JOIN shared_chronicle_members m ON m.thread_id = t.id AND m.user_id = ?
    WHERE t.expires_at > ?
    ORDER BY t.created_at DESC
  `).all(viewerId, now) as Array<{ id: number; title: string; creator_id: number; expires_at: number }>;

  const getThreadMembers = (threadId: number) =>
    db.prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url
      FROM shared_chronicle_members scm
      JOIN users u ON u.id = scm.user_id
      WHERE scm.thread_id = ? AND u.is_banned = 0
      ORDER BY scm.joined_at ASC
    `).all(threadId) as Array<{ id: number; username: string; display_name: string; avatar_url: string }>;

  const sharedThreadMap = new Map<
    number,
    {
      id: number;
      title: string;
      creatorId: number;
      memberCount: number;
      members: Array<{ id: number; username: string; displayName: string; avatarUrl: string }>;
    }
  >();

  for (const st of sharedThreadRows) {
    const members = getThreadMembers(st.id).map((m) => ({
      id: m.id,
      username: m.username,
      displayName: m.display_name,
      avatarUrl: m.avatar_url,
    }));
    sharedThreadMap.set(st.id, {
      id: st.id,
      title: st.title,
      creatorId: st.creator_id,
      memberCount: members.length,
      members,
    });
  }

  const grouped = new Map<
    string,
    {
      user: { id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean };
      sharedThread?: {
        id: number;
        title: string;
        creatorId: number;
        memberCount: number;
        members: Array<{ id: number; username: string; displayName: string; avatarUrl: string }>;
      } | null;
      items: Array<{
        id: number; caption: string; mediaUrl: string; mediaKind: 'image' | 'video';
        audioUrl: string; audioTitle: string; audioArtist: string;
        editorMeta: Record<string, unknown> | null;
        audience: 'public' | 'close_friends';
        promptId: string;
        promptText: string;
        promptCount: number;
        sharedThreadId: number | null;
        authorUsername: string;
        authorDisplayName: string;
        authorAvatarUrl: string;
        poll: ReturnType<typeof getChroniclePoll>;
        unlockAt?: number | null;
        teaserCaption?: string;
        isLocked?: boolean;
        isUnlockSubscribed?: boolean;
        expiresAt: number; createdAt: number;
        reactionsCount: number; commentsCount: number; myReaction: string | null;
        viewsCount: number;
        viewerAvatars: Array<{ id: number; avatarUrl: string; displayName: string }>;
        hasViewed: boolean;
        reactionBreakdown: Array<{ emoji: string; count: number }>;
        repostedFrom?: {
          chronicleId: number | null;
          authorId: number;
          username: string;
          displayName: string;
          avatarUrl: string;
          hasBadge: boolean;
        } | null;
      }>;
    }
  >();

  const ownerViewerStmt = db.prepare(`
    SELECT u.id, u.avatar_url, u.display_name
    FROM chronicle_views cv
    JOIN users u ON u.id = cv.viewer_id
    WHERE cv.chronicle_id = ? AND u.is_banned = 0
    ORDER BY cv.viewed_at DESC
    LIMIT 3
  `);

  for (const row of rows) {
    const reactions = getChronicleReactionSummary(row.id, viewerId);
    const sharedThread = row.shared_thread_id ? sharedThreadMap.get(row.shared_thread_id) || null : null;
    const key = sharedThread ? `shared:${sharedThread.id}` : `user:${row.user_id}`;
    const isOwner = row.user_id === viewerId;
    const isLocked = Boolean(row.unlock_at && row.unlock_at > now);
    const viewerAvatars = isOwner
      ? (ownerViewerStmt.all(row.id) as Array<{ id: number; avatar_url: string; display_name: string }>).map(
          (v) => ({
            id: v.id,
            avatarUrl: v.avatar_url || '',
            displayName: v.display_name || 'Member',
          })
        )
      : [];

    if (!grouped.has(key)) {
      grouped.set(key, {
        user: sharedThread
          ? {
              id: row.user_id,
              username: sharedThread.members[0]?.username || row.username,
              displayName: sharedThread.title,
              avatarUrl: sharedThread.members[0]?.avatarUrl || row.avatar_url,
              hasBadge: false,
            }
          : {
              id: row.user_id,
              username: row.username,
              displayName: row.display_name,
              avatarUrl: row.avatar_url,
              hasBadge: row.has_badge === 1,
            },
        sharedThread,
        items: [],
      });
    }
    grouped.get(key)!.items.push({
      id: row.id,
      caption: isLocked && !isOwner ? row.teaser_caption || 'Time-Capsule locked' : row.caption,
      mediaUrl: isLocked && !isOwner ? '' : row.media_url,
      mediaKind: row.media_kind,
      audioUrl: isLocked && !isOwner ? '' : row.audio_url || '',
      audioTitle: isLocked && !isOwner ? '' : row.audio_title || '',
      audioArtist: isLocked && !isOwner ? '' : row.audio_artist || '',
      editorMeta: isLocked && !isOwner ? null : parseJsonField<Record<string, unknown>>(row.editor_meta),
      audience: row.audience === 'close_friends' ? 'close_friends' : 'public',
      promptId: row.prompt_id || '',
      promptText: row.prompt_text || '',
      promptCount: row.prompt_count || 0,
      sharedThreadId: row.shared_thread_id ?? null,
      authorUsername: row.username,
      authorDisplayName: row.display_name,
      authorAvatarUrl: row.avatar_url,
      poll: isLocked && !isOwner ? null : getChroniclePoll(db, row.id, viewerId),
      unlockAt: row.unlock_at ?? null,
      teaserCaption: row.teaser_caption || '',
      isLocked,
      isUnlockSubscribed: row.is_unlock_subscribed === 1,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      reactionsCount: reactions.reactionsCount,
      commentsCount: row.comments_count,
      viewsCount: isOwner ? row.views_count || 0 : 0,
      viewerAvatars,
      hasViewed: isOwner ? true : row.has_viewed === 1,
      myReaction: reactions.myReaction,
      reactionBreakdown: reactions.reactionBreakdown,
      repostedFrom:
        row.original_author_id && row.orig_author_username
          ? {
              chronicleId: row.original_chronicle_id ?? null,
              authorId: row.original_author_id,
              username: row.orig_author_username,
              displayName: row.orig_author_display_name || row.orig_author_username,
              avatarUrl: row.orig_author_avatar_url || '',
              hasBadge: row.orig_author_has_badge === 1,
            }
          : null,
    });
  }

  const sortedGroups = Array.from(grouped.values()).sort((a, b) => {
    const aIsSelf = !a.sharedThread && a.user.id === viewerId ? 0 : 1;
    const bIsSelf = !b.sharedThread && b.user.id === viewerId ? 0 : 1;
    if (aIsSelf !== bIsSelf) return aIsSelf - bIsSelf;

    const aAllViewed = a.items.length > 0 && a.items.every((item) => item.hasViewed) ? 1 : 0;
    const bAllViewed = b.items.length > 0 && b.items.every((item) => item.hasViewed) ? 1 : 0;
    if (aAllViewed !== bAllViewed) return aAllViewed - bAllViewed;

    const aLatest = a.items[a.items.length - 1]?.createdAt || 0;
    const bLatest = b.items[b.items.length - 1]?.createdAt || 0;
    return bLatest - aLatest;
  });

  res.json({
    groups: sortedGroups,
    sharedThreads: Array.from(sharedThreadMap.values()),
  });
});

// POST /api/chronicles
router.post(
  '/chronicles',
  requireAuth,
  uploadChronicleMedia.fields([
    { name: 'media', maxCount: 1 },
    { name: 'audio', maxCount: 1 },
  ]),
  async (req: AuthedRequest, res) => {
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const mediaFile = files.media?.[0];
    const audioFile = files.audio?.[0];

    const caption = String(req.body.caption || '').trim().slice(0, 200);
    const rawEditorMeta = String(req.body.editorMeta || '').trim();
    const parsedMeta = rawEditorMeta.length <= 16384 ? parseJsonField<Record<string, unknown>>(rawEditorMeta) : null;
    const bgColor = String(req.body.bgColor || parsedMeta?.bgColor || '').trim();

    if (!mediaFile && !caption && !bgColor) {
      res.status(400).json({ error: 'Please choose a photo, video clip, or write text.' });
      return;
    }

    const db = getDb();
    const mediaUrl = mediaFile ? await saveUploadedMedia('chronicles', mediaFile) : '';
    const mediaKind = mediaFile ? getMediaKindFromMime(mediaFile.mimetype, mediaFile.originalname) : 'image';

    const externalAudioUrl = !audioFile ? sanitizeExternalAudioUrl(req.body.audioUrl) : '';
    const audioUrl = audioFile ? await saveUploadedMedia('chronicles', audioFile) : externalAudioUrl;
    const hasAudio = Boolean(audioUrl);
    const audioTitle = hasAudio
      ? String(req.body.audioTitle || '').trim().slice(0, 80) || 'Original audio'
      : '';
    const audioArtist = hasAudio
      ? String(req.body.audioArtist || '').trim().slice(0, 60) || `@${req.user!.username}`
      : '';

    const audience: 'public' | 'close_friends' =
      req.body.audience === 'close_friends' ? 'close_friends' : 'public';
    const effectiveMeta = {
      ...(parsedMeta || {}),
      ...(bgColor ? { bgColor } : {}),
      ...(mediaUrl ? {} : { isTextOnly: true, text: caption }),
    };
    const safeEditorMeta = JSON.stringify(effectiveMeta);

    // Derive "Add Yours" prompt metadata either from body or from a 'prompt' sticker in editorMeta
    let promptId = String(req.body.promptId || '').trim().slice(0, 64);
    let promptText = String(req.body.promptText || '').trim().slice(0, 100);
    if (!promptText && Array.isArray(parsedMeta?.stickers)) {
      const promptSticker = (parsedMeta!.stickers as Array<{ type?: unknown; text?: unknown; promptId?: unknown }>).find(
        (s) => s && s.type === 'prompt' && typeof s.text === 'string' && s.text.trim()
      );
      if (promptSticker) {
        promptText = String(promptSticker.text).trim().slice(0, 100);
        promptId = String(promptSticker.promptId || promptId || `p_${Date.now().toString(36)}`).trim().slice(0, 64);
      }
    }
    if (promptText && !promptId) {
      promptId = `p_${Date.now().toString(36)}`;
    }

    let sharedThreadId: number | null = null;
    if (req.body.sharedThreadId !== undefined && req.body.sharedThreadId !== '') {
      const parsedThreadId = Number(req.body.sharedThreadId);
      if (Number.isInteger(parsedThreadId) && parsedThreadId > 0) {
        const isMember = db.prepare(`
          SELECT 1 FROM shared_chronicle_members m
          JOIN shared_chronicle_threads t ON t.id = m.thread_id
          WHERE m.thread_id = ? AND m.user_id = ? AND t.expires_at > ?
        `).get(parsedThreadId, req.user!.id, Date.now());
        if (!isMember) {
          res.status(403).json({ error: 'You are not a member of this Shared Chronicle.' });
          return;
        }
        sharedThreadId = parsedThreadId;
      }
    }

    const now = Date.now();
    const rawUnlockAt = req.body.unlockAt ? Number(req.body.unlockAt) : 0;
    const unlockAt =
      Number.isFinite(rawUnlockAt) && rawUnlockAt > now + 30_000 && rawUnlockAt <= now + 30 * 24 * 60 * 60 * 1000
        ? Math.floor(rawUnlockAt)
        : null;
    const teaserCaption = String(req.body.teaserCaption || '').trim().slice(0, 120);
    const expiresAt = unlockAt ? unlockAt + CHRONICLE_TTL_MS : now + CHRONICLE_TTL_MS;

    const info = db.prepare(`
      INSERT INTO chronicles (
        user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist,
        editor_meta, audience, prompt_id, prompt_text, shared_thread_id,
        unlock_at, is_unlocked_notified, teaser_caption, expires_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      req.user!.id,
      caption,
      mediaUrl,
      mediaKind,
      audioUrl,
      audioTitle,
      audioArtist,
      safeEditorMeta,
      audience,
      promptId,
      promptText,
      sharedThreadId,
      unlockAt,
      teaserCaption,
      expiresAt,
      now
    );

    const chronicleId = Number(info.lastInsertRowid);
    try {
      db.prepare('UPDATE users SET xp_points = xp_points + 20 WHERE id = ?').run(req.user!.id);
    } catch {
      // non-fatal XP award
    }

    // Optional interactive Poll sticker stored in SQLite
    const rawPoll = parseJsonField<{ question?: unknown; optionA?: unknown; optionB?: unknown }>(req.body.poll);
    let savedPoll: ReturnType<typeof getChroniclePoll> = null;
    if (rawPoll) {
      const question = String(rawPoll.question || '').trim().slice(0, 120);
      const optionA = String(rawPoll.optionA || '').trim().slice(0, 40);
      const optionB = String(rawPoll.optionB || '').trim().slice(0, 40);
      if (question && optionA && optionB) {
        db.prepare(`
          INSERT OR REPLACE INTO chronicle_polls (chronicle_id, question, option_a, option_b, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(chronicleId, question, optionA, optionB, now);
        savedPoll = {
          question,
          optionA,
          optionB,
          votesA: 0,
          votesB: 0,
          myVote: null,
        };
      }
    }

    // Notify @mentioned users in both caption and Mention stickers
    const stickerMentions = Array.isArray(parsedMeta?.stickers)
      ? (parsedMeta!.stickers as Array<{ type?: unknown; text?: unknown }>)
          .filter((s) => s && s.type === 'mention' && typeof s.text === 'string')
          .map((s) => String(s.text).replace(/^@+/, '').trim())
      : [];
    const mentionedNames = [...extractMentions(caption), ...stickerMentions];
    notifyMentionedUsers(
      db,
      mentionedNames,
      { id: req.user!.id, username: req.user!.username },
      {
        contextLabel: 'in a Chronicle',
        bodyPreview: caption || 'Tap to view the Chronicle.',
        targetUrl: `/?chronicle=${chronicleId}`,
      }
    );

    // Notify nantaggers (or Inner Circle members for close_friends Chronicles)
    try {
      const mentionedLower = new Set(mentionedNames.map((n) => n.toLowerCase()));
      const nantaggerRows =
        audience === 'close_friends'
          ? (db
              .prepare(`
                SELECT l.target_user_id AS recipient_id, u.username
                FROM user_lists l
                JOIN users u ON u.id = l.target_user_id
                WHERE l.owner_user_id = ? AND l.list_type = 'inner_circle' AND u.is_banned = 0
                LIMIT 200
              `)
              .all(req.user!.id) as Array<{ recipient_id: number; username: string }>)
          : (db
              .prepare(`
                SELECT n.follower_id AS recipient_id, u.username
                FROM nantags n
                JOIN users u ON u.id = n.follower_id
                WHERE n.following_id = ? AND u.is_banned = 0
                LIMIT 200
              `)
              .all(req.user!.id) as Array<{ recipient_id: number; username: string }>);

      for (const row of nantaggerRows) {
        if (row.recipient_id === req.user!.id) continue;
        if (mentionedLower.has(row.username.toLowerCase())) continue;
        createAndPushNotification({
          recipientId: row.recipient_id,
          actorId: req.user!.id,
          type: 'nantag',
          title: `${req.user!.username} posted a Chronicle`,
          body: caption ? caption.slice(0, 120) : 'Tap to view their new 24h Chronicle.',
          targetUrl: `/?chronicle=${chronicleId}`,
        });
      }
    } catch {
      // ignore non-critical notification failures
    }

    recordActivityLog({
      level: 'info',
      category: 'content',
      action: 'chronicle_created',
      actorUsername: req.user!.username,
      targetLabel: `chronicle:${chronicleId}`,
      details: `${mediaKind} Chronicle${audioUrl ? ' with song' : ''}${savedPoll ? ' + poll' : ''} expiring in 24h.`,
      ipAddress: getClientIp(req),
    });

    const promptCount = promptId
      ? (db.prepare('SELECT COUNT(*) AS cnt FROM chronicles WHERE prompt_id = ? AND expires_at > ?').get(promptId, now) as { cnt: number }).cnt
      : 0;

    res.status(201).json({
      chronicle: {
        id: chronicleId,
        caption,
        mediaUrl,
        mediaKind,
        audioUrl,
        audioTitle,
        audioArtist,
        editorMeta: parsedMeta,
        audience,
        promptId,
        promptText,
        promptCount,
        sharedThreadId,
        authorUsername: req.user!.username,
        authorDisplayName: req.user!.display_name,
        authorAvatarUrl: req.user!.avatar_url,
        poll: savedPoll,
        unlockAt,
        teaserCaption,
        isLocked: Boolean(unlockAt && unlockAt > now),
        isUnlockSubscribed: false,
        expiresAt,
        createdAt: now,
        reactionsCount: 0,
        commentsCount: 0,
        myReaction: null,
        reactionBreakdown: [],
      },
    });
  }
);

// POST /api/chronicles/:id/notify-unlock — subscribe to OneSignal push when a Time-Capsule Chronicle unlocks
router.post('/chronicles/:id/notify-unlock', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid chronicle id.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare('SELECT id, unlock_at FROM chronicles WHERE id = ?')
    .get(chronicleId) as { id: number; unlock_at: number | null } | undefined;
  if (!row || !row.unlock_at) {
    res.status(404).json({ error: 'Time-Capsule Chronicle not found.' });
    return;
  }
  db.prepare(`
    INSERT OR IGNORE INTO chronicle_unlock_subscriptions (chronicle_id, user_id, created_at)
    VALUES (?, ?, ?)
  `).run(chronicleId, req.user!.id, Date.now());
  res.json({ ok: true, subscribed: true, unlockAt: row.unlock_at });
});

// POST /api/chronicles/from-post/:postId — one-tap add a Post or Insight directly to Chronicles
router.post('/chronicles/from-post/:postId', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post id.' });
    return;
  }

  const db = getDb();
  const post = db
    .prepare(`
      SELECT
        p.id,
        p.user_id,
        p.post_type,
        p.caption,
        p.media_url,
        p.media_kind,
        p.filter_used,
        p.audio_url,
        p.audio_title,
        p.audio_artist,
        p.is_archived,
        p.shares_count,
        u.username AS author_username,
        u.is_banned AS author_banned
      FROM posts p
      JOIN users u ON u.id = p.user_id
      WHERE p.id = ?
    `)
    .get(postId) as
    | {
        id: number;
        user_id: number;
        post_type: 'post' | 'insight';
        caption: string;
        media_url: string;
        media_kind: 'image' | 'video';
        filter_used?: string;
        audio_url: string;
        audio_title: string;
        audio_artist: string;
        is_archived: number;
        shares_count: number;
        author_username: string;
        author_banned: number;
      }
    | undefined;

  if (!post || post.author_banned || (post.is_archived && post.user_id !== req.user!.id)) {
    res.status(404).json({ error: 'Post or Insight not found.' });
    return;
  }

  const now = Date.now();
  const expiresAt = now + CHRONICLE_TTL_MS;
  const rawCaption = (post.caption || '').trim();
  const prefix =
    post.user_id === req.user!.id
      ? ''
      : `${post.post_type === 'insight' ? 'Insight' : 'Post'} by @${post.author_username}`;
  const caption = (prefix
    ? rawCaption
      ? `${prefix} — ${rawCaption}`
      : prefix
    : rawCaption
  ).slice(0, 200);

  const audioUrl = post.audio_url || '';
  const hasAudio = Boolean(audioUrl);
  const audioTitle = hasAudio ? post.audio_title || 'Original audio' : '';
  const audioArtist = hasAudio ? post.audio_artist || `@${post.author_username}` : '';

  const isTextOnlyPost = !post.media_url || post.media_url === '';
  const effectiveBgColor = post.filter_used || (isTextOnlyPost ? 'linear-gradient(135deg, #06b6d4 0%, #2563eb 60%, #4f46e5 100%)' : '');
  const editorMetaObj = isTextOnlyPost || effectiveBgColor ? {
    bgColor: effectiveBgColor,
    isTextOnly: isTextOnlyPost,
    text: post.caption,
  } : {};
  const editorMetaJson = Object.keys(editorMetaObj).length > 0 ? JSON.stringify(editorMetaObj) : '';

  const info = db
    .prepare(`
      INSERT INTO chronicles (
        user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist,
        editor_meta, audience, prompt_id, prompt_text, shared_thread_id, expires_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'public', '', '', NULL, ?, ?)
    `)
    .run(
      req.user!.id,
      caption,
      post.media_url || '',
      post.media_kind || 'image',
      audioUrl,
      audioTitle,
      audioArtist,
      editorMetaJson,
      expiresAt,
      now
    );

  const chronicleId = Number(info.lastInsertRowid);

  // Increment shares count on the original post/insight
  db.prepare('UPDATE posts SET shares_count = shares_count + 1 WHERE id = ?').run(post.id);
  const updatedShares =
    (
      db.prepare('SELECT shares_count FROM posts WHERE id = ?').get(post.id) as
        | { shares_count: number }
        | undefined
    )?.shares_count ?? post.shares_count + 1;

  // Notify original author if someone else reshared their post/insight to Chronicles
  if (post.user_id !== req.user!.id) {
    createAndPushNotification({
      recipientId: post.user_id,
      actorId: req.user!.id,
      type: 'share',
      title: `${req.user!.username} shared to Chronicles`,
      body: caption.slice(0, 120) || 'Added your post to their 24h Chronicle.',
      postId: post.id,
      targetUrl: `/?chronicle=${chronicleId}`,
    });
  }

  // Notify nantaggers about the new Chronicle
  try {
    const nantaggerRows = db
      .prepare(`
        SELECT n.follower_id AS recipient_id
        FROM nantags n
        JOIN users u ON u.id = n.follower_id
        WHERE n.following_id = ? AND u.is_banned = 0
        LIMIT 200
      `)
      .all(req.user!.id) as Array<{ recipient_id: number }>;

    for (const row of nantaggerRows) {
      if (row.recipient_id === req.user!.id || row.recipient_id === post.user_id) continue;
      createAndPushNotification({
        recipientId: row.recipient_id,
        actorId: req.user!.id,
        type: 'nantag',
        title: `${req.user!.username} posted a Chronicle`,
        body: caption ? caption.slice(0, 120) : 'Tap to view their new 24h Chronicle.',
        targetUrl: `/?chronicle=${chronicleId}`,
      });
    }
  } catch {
    // ignore non-critical notification failures
  }

  recordActivityLog({
    level: 'info',
    category: 'content',
    action: 'chronicle_created_from_post',
    actorUsername: req.user!.username,
    targetLabel: `chronicle:${chronicleId}`,
    details: `Added ${post.post_type}:${post.id} to Chronicles.`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({
    chronicle: {
      id: chronicleId,
      caption,
      mediaUrl: post.media_url,
      mediaKind: post.media_kind,
      audioUrl,
      audioTitle,
      audioArtist,
      audience: 'public',
      expiresAt,
      createdAt: now,
      hasViewed: false,
    },
    sharesCount: updatedShares,
  });
});

function recordChronicleView(
  db: ReturnType<typeof getDb>,
  chronicleId: number,
  ownerId: number,
  viewerId: number,
  now = Date.now()
): { viewsCount: number; recorded: boolean } {
  if (ownerId === viewerId) {
    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM chronicle_views WHERE chronicle_id = ?')
      .get(chronicleId) as { cnt: number };
    return { viewsCount: countRow?.cnt ?? 0, recorded: false };
  }
  db.prepare(`
    INSERT INTO chronicle_views (chronicle_id, viewer_id, viewed_at)
    VALUES (?, ?, ?)
    ON CONFLICT(chronicle_id, viewer_id) DO UPDATE SET viewed_at = excluded.viewed_at
  `).run(chronicleId, viewerId, now);

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM chronicle_views WHERE chronicle_id = ?')
    .get(chronicleId) as { cnt: number };
  const viewsCount = countRow?.cnt ?? 0;

  emitRealtimeEvent([ownerId], 'chronicle:viewed', {
    chronicleId,
    ownerId,
    viewerId,
    viewsCount,
    viewedAt: now,
  });
  triggerImmediateCloudSqlSync();
  markPostgresDirty();

  return { viewsCount, recorded: true };
}

// POST /api/chronicles/:id/poll/vote — Vote or switch vote on an interactive Chronicle poll sticker
router.post('/chronicles/:id/poll/vote', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  const choice = (req.body as { choice?: unknown })?.choice;
  if (!Number.isInteger(chronicleId) || chronicleId <= 0 || (choice !== 'a' && choice !== 'b')) {
    res.status(400).json({ error: 'Choose a valid poll option.' });
    return;
  }

  const db = getDb();
  const chronicle = db
    .prepare(
      `SELECT c.id, c.user_id, c.expires_at
       FROM chronicles c JOIN users u ON u.id = c.user_id
       WHERE c.id = ? AND u.is_banned = 0`
    )
    .get(chronicleId) as { id: number; user_id: number; expires_at: number } | undefined;

  if (!chronicle || chronicle.expires_at <= Date.now() || !canViewAccount(db, req.user!.id, chronicle.user_id)) {
    res.status(404).json({ error: 'This Chronicle is no longer active.' });
    return;
  }

  const exists = db.prepare('SELECT 1 FROM chronicle_polls WHERE chronicle_id = ?').get(chronicleId);
  if (!exists) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }

  const now = Date.now();
  recordChronicleView(db, chronicleId, chronicle.user_id, req.user!.id, now);
  db.prepare(
    `INSERT INTO chronicle_poll_votes (chronicle_id, user_id, choice, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(chronicle_id, user_id) DO UPDATE SET choice = excluded.choice, created_at = excluded.created_at`
  ).run(chronicleId, req.user!.id, choice, now);

  res.json({ poll: getChroniclePoll(db, chronicleId, req.user!.id) });
});

// POST /api/chronicles/:id/react (toggle or switch emoji reaction)
router.post('/chronicles/:id/react', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  const parsed = chronicleReactionSchema.safeParse(req.body);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Choose a valid reaction.' });
    return;
  }

  const db = getDb();
  const chronicle = db.prepare(`
    SELECT c.id, c.user_id, c.expires_at
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    WHERE c.id = ? AND u.is_banned = 0
  `).get(chronicleId) as { id: number; user_id: number; expires_at: number } | undefined;

  if (!chronicle || chronicle.expires_at <= Date.now() || !canViewAccount(db, req.user!.id, chronicle.user_id)) {
    res.status(404).json({ error: 'This Chronicle is no longer active.' });
    return;
  }

  const existing = db.prepare(`
    SELECT emoji FROM chronicle_reactions WHERE chronicle_id = ? AND user_id = ?
  `).get(chronicleId, req.user!.id) as { emoji: string } | undefined;

  const emoji = parsed.data.emoji;
  if (existing && existing.emoji === emoji) {
    db.prepare('DELETE FROM chronicle_reactions WHERE chronicle_id = ? AND user_id = ?').run(chronicleId, req.user!.id);
  } else {
    const now = Date.now();
    recordChronicleView(db, chronicleId, chronicle.user_id, req.user!.id, now);
    db.prepare(`
      INSERT INTO chronicle_reactions (chronicle_id, user_id, emoji, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(chronicle_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
    `).run(chronicleId, req.user!.id, emoji, now);

    createAndPushNotification({
      recipientId: chronicle.user_id,
      actorId: req.user!.id,
      type: 'like',
      title: `@${req.user!.username} reacted ${emoji} to your Chronicle`,
      body: 'Open Nanogram to check your active Chronicle.',
      targetUrl: '/',
    });
  }

  const summary = getChronicleReactionSummary(chronicleId, req.user!.id);
  res.json(summary);
});

// GET /api/chronicles/:id/comments
router.get('/chronicles/:id/comments', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }

  const db = getDb();
  const chronicle = db.prepare(`
    SELECT c.id, c.user_id, c.expires_at
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    WHERE c.id = ? AND u.is_banned = 0
  `).get(chronicleId) as { id: number; user_id: number; expires_at: number } | undefined;

  if (!chronicle || chronicle.expires_at <= Date.now() || !canViewAccount(db, req.user!.id, chronicle.user_id)) {
    res.status(404).json({ error: 'This Chronicle is no longer active.' });
    return;
  }

  const rows = db.prepare(`
    SELECT cc.id, cc.chronicle_id, cc.body, cc.created_at,
           u.id AS user_id, u.username, u.display_name, u.avatar_url, u.has_badge
    FROM chronicle_comments cc
    JOIN users u ON u.id = cc.user_id
    WHERE cc.chronicle_id = ? AND u.is_banned = 0
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY cc.created_at ASC
    LIMIT 200
  `).all(chronicleId, req.user!.id, req.user!.id) as Array<{
    id: number; chronicle_id: number; body: string; created_at: number;
    user_id: number; username: string; display_name: string; avatar_url: string; has_badge: number;
  }>;

  const viewerId = req.user!.id;
  res.json({
    comments: rows.map((r) => ({
      id: r.id,
      chronicleId: r.chronicle_id,
      body: r.body,
      createdAt: r.created_at,
      canDelete: r.user_id === viewerId || chronicle.user_id === viewerId,
      author: {
        id: r.user_id,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        hasBadge: r.has_badge === 1,
      },
    })),
  });
});

// POST /api/chronicles/:id/comments
router.post('/chronicles/:id/comments', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  const parsed = chronicleCommentSchema.safeParse(req.body);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid Chronicle ID.' : parsed.error.issues[0]?.message });
    return;
  }

  const db = getDb();
  const chronicle = db.prepare(`
    SELECT c.id, c.user_id, c.expires_at
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    WHERE c.id = ? AND u.is_banned = 0
  `).get(chronicleId) as { id: number; user_id: number; expires_at: number } | undefined;

  if (!chronicle || chronicle.expires_at <= Date.now() || !canViewAccount(db, req.user!.id, chronicle.user_id)) {
    res.status(404).json({ error: 'This Chronicle is no longer active.' });
    return;
  }

  const now = Date.now();
  recordChronicleView(db, chronicleId, chronicle.user_id, req.user!.id, now);
  const info = db.prepare(`
    INSERT INTO chronicle_comments (chronicle_id, user_id, body, created_at)
    VALUES (?, ?, ?, ?)
  `).run(chronicleId, req.user!.id, parsed.data.body, now);

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM chronicle_comments WHERE chronicle_id = ?').get(chronicleId) as {
    cnt: number;
  };

  createAndPushNotification({
    recipientId: chronicle.user_id,
    actorId: req.user!.id,
    type: 'comment',
    title: `@${req.user!.username} commented on your Chronicle`,
    body: parsed.data.body.slice(0, 120),
    targetUrl: '/',
  });
  notifyMentionedUsers(db, extractMentions(parsed.data.body), { id: req.user!.id, username: req.user!.username }, {
    contextLabel: 'in a Chronicle comment',
    bodyPreview: parsed.data.body,
    targetUrl: '/',
    excludeUserIds: [chronicle.user_id],
  });

  res.status(201).json({
    comment: {
      id: Number(info.lastInsertRowid),
      chronicleId,
      body: parsed.data.body,
      createdAt: now,
      canDelete: true,
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
      },
    },
    commentsCount: countRow.cnt,
  });
});

// DELETE /api/chronicles/:id/comments/:commentId
router.delete('/chronicles/:id/comments/:commentId', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0 || !Number.isInteger(commentId) || commentId <= 0) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }

  const db = getDb();
  const row = db.prepare(`
    SELECT cc.id, cc.user_id AS comment_author_id, c.user_id AS chronicle_owner_id
    FROM chronicle_comments cc
    JOIN chronicles c ON c.id = cc.chronicle_id
    WHERE cc.id = ? AND cc.chronicle_id = ?
  `).get(commentId, chronicleId) as
    | { id: number; comment_author_id: number; chronicle_owner_id: number }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Comment not found.' });
    return;
  }

  if (row.comment_author_id !== req.user!.id && row.chronicle_owner_id !== req.user!.id) {
    res.status(403).json({ error: 'You cannot delete this comment.' });
    return;
  }

  db.prepare('DELETE FROM chronicle_comments WHERE id = ?').run(commentId);
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM chronicle_comments WHERE chronicle_id = ?').get(chronicleId) as {
    cnt: number;
  };
  res.json({ ok: true, commentsCount: countRow.cnt });
});

// GET /api/chronicles/hidden-users — list users hidden from viewing my Chronicles
router.get('/chronicles/hidden-users', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, chu.created_at
    FROM chronicle_hidden_users chu
    JOIN users u ON u.id = chu.hidden_user_id
    WHERE chu.owner_id = ? AND u.is_banned = 0
    ORDER BY chu.created_at DESC
  `).all(req.user!.id) as Array<{
    id: number; username: string; display_name: string; avatar_url: string; has_badge: number; created_at: number;
  }>;

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url || '',
      hasBadge: r.has_badge === 1,
      hiddenAt: r.created_at,
    })),
  });
});

// POST /api/chronicles/hidden-users/:targetId — hide future Chronicles from a user
router.post('/chronicles/hidden-users/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0 || targetId === req.user!.id) {
    res.status(400).json({ error: 'Invalid user.' });
    return;
  }
  const db = getDb();
  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  db.prepare(`
    INSERT OR IGNORE INTO chronicle_hidden_users (owner_id, hidden_user_id, created_at)
    VALUES (?, ?, ?)
  `).run(req.user!.id, targetId, Date.now());
  res.json({ ok: true, hidden: true });
});

// DELETE /api/chronicles/hidden-users/:targetId — unhide Chronicles for a user
router.delete('/chronicles/hidden-users/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid user.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM chronicle_hidden_users WHERE owner_id = ? AND hidden_user_id = ?').run(
    req.user!.id,
    targetId
  );
  res.json({ ok: true, hidden: false });
});

// POST /api/chronicles/:id/view — record that viewer saw this Chronicle
router.post('/chronicles/:id/view', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT id, user_id FROM chronicles WHERE id = ?').get(chronicleId) as
    | { id: number; user_id: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Chronicle not found.' });
    return;
  }
  const result = recordChronicleView(db, chronicleId, row.user_id, req.user!.id);
  res.json({ ok: true, viewsCount: result.viewsCount, hasViewed: true });
});

// GET /api/chronicles/:id/viewers — owner-only "Who viewed your Chronicle" list
router.get('/chronicles/:id/viewers', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }
  const db = getDb();
  const now = Date.now();
  const chron = db.prepare('SELECT id, user_id FROM chronicles WHERE id = ?').get(chronicleId) as
    | { id: number; user_id: number }
    | undefined;
  if (!chron) {
    res.status(404).json({ error: 'Chronicle not found.' });
    return;
  }
  if (chron.user_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the Chronicle owner can view the viewers list.' });
    return;
  }

  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge,
           cv.viewed_at,
           cr.emoji AS reaction_emoji,
           CASE WHEN EXISTS (
             SELECT 1 FROM chronicles c2
             WHERE c2.user_id = u.id AND c2.expires_at > ?
           ) THEN 1 ELSE 0 END AS has_active_chronicle,
           CASE WHEN EXISTS (
             SELECT 1 FROM chronicle_hidden_users chu
             WHERE chu.owner_id = ? AND chu.hidden_user_id = u.id
           ) THEN 1 ELSE 0 END AS is_hidden
    FROM chronicle_views cv
    JOIN users u ON u.id = cv.viewer_id
    LEFT JOIN chronicle_reactions cr ON cr.chronicle_id = cv.chronicle_id AND cr.user_id = cv.viewer_id
    WHERE cv.chronicle_id = ? AND u.is_banned = 0
    ORDER BY (CASE WHEN cr.emoji IS NOT NULL THEN 0 ELSE 1 END) ASC, cv.viewed_at DESC
    LIMIT 200
  `).all(now, req.user!.id, chronicleId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    viewed_at: number;
    reaction_emoji: string | null;
    has_active_chronicle: number;
    is_hidden: number;
  }>;

  res.json({
    viewsCount: rows.length,
    viewers: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url || '',
      hasBadge: r.has_badge === 1,
      viewedAt: r.viewed_at,
      reactionEmoji: r.reaction_emoji || null,
      hasActiveChronicle: r.has_active_chronicle === 1,
      isHidden: r.is_hidden === 1,
    })),
  });
});

// POST /api/chronicles/:id/mention — owner mentions friend(s) in an active Chronicle
router.post('/chronicles/:id/mention', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }
  const parsed = z.object({
    userIds: z.array(z.number().int().positive()).min(1).max(15),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select at least one person to mention.' });
    return;
  }

  const db = getDb();
  const chron = db.prepare('SELECT id, user_id, caption FROM chronicles WHERE id = ?').get(chronicleId) as
    | { id: number; user_id: number; caption: string }
    | undefined;
  if (!chron) {
    res.status(404).json({ error: 'Chronicle not found.' });
    return;
  }
  if (chron.user_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the owner can mention friends in this Chronicle.' });
    return;
  }

  const now = Date.now();
  const uniqueIds = Array.from(new Set(parsed.data.userIds)).filter((id) => id !== req.user!.id);
  let mentioned = 0;

  for (const targetId of uniqueIds) {
    const target = db.prepare('SELECT id FROM users WHERE id = ? AND is_banned = 0').get(targetId);
    if (!target) continue;
    mentioned += 1;
    createAndPushNotification({
      recipientId: targetId,
      actorId: req.user!.id,
      type: 'nantag',
      title: `@${req.user!.username}`,
      body: 'mentioned you in their Chronicle',
      targetUrl: `/profile/${encodeURIComponent(req.user!.username)}`,
      postId: null,
    });
    db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, body, created_at)
      VALUES (?, ?, ?, ?)
    `).run(
      req.user!.id,
      targetId,
      `Mentioned you in a Chronicle! Tap my profile ring to view it.`,
      now
    );
  }

  res.json({ ok: true, mentioned });
});

// POST /api/chronicles/:id/quick-note — owner edits the bottom caption ("Say something...")
router.post('/chronicles/:id/quick-note', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }
  const parsed = z.object({
    caption: z.string().trim().max(240),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Caption must be 240 characters or less.' });
    return;
  }
  const db = getDb();
  const chron = db.prepare('SELECT id, user_id FROM chronicles WHERE id = ?').get(chronicleId) as
    | { id: number; user_id: number }
    | undefined;
  if (!chron) {
    res.status(404).json({ error: 'Chronicle not found.' });
    return;
  }
  if (chron.user_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the owner can edit this Chronicle caption.' });
    return;
  }
  db.prepare('UPDATE chronicles SET caption = ? WHERE id = ?').run(parsed.data.caption, chronicleId);
  res.json({ ok: true, caption: parsed.data.caption });
});

export default router;
