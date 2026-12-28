import { Router } from 'express';
import { z } from 'zod';
import { CHRONICLE_TTL_MS } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { getClientIp } from '../security.ts';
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
  body: z.string().trim().min(1, 'Write a comment first.').max(500),
});

const postCaptionSchema = z.object({
  caption: z.string().trim().max(600),
});

const savePostSchema = z.object({
  saved: z.boolean(),
});

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(220),
});

const followRequestDecisionSchema = z.object({
  action: z.enum(['accept', 'reject']),
});

const reportSchema = z.object({
  reason: z.enum(['spam', 'harassment', 'hate_or_abuse', 'impersonation', 'other']),
});

export function hydratePost(
  row: {
    id: number;
    user_id: number;
    post_type: 'post' | 'insight';
    caption: string;
    media_url: string;
    media_kind: 'image' | 'video';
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
  const isReposted = viewerId
    ? Boolean(
        db
          .prepare('SELECT 1 FROM reposts WHERE user_id = ? AND post_id = ?')
          .get(viewerId, row.id)
      )
    : false;
  return {
    id: row.id,
    postType: row.post_type,
    caption: row.caption,
    mediaUrl: row.media_url,
    mediaKind: row.media_kind,
    sharesCount: row.shares_count,
    repostsCount: repostCountRow.cnt,
    likesCount: row.likes_count,
    commentsCount: row.comments_count,
    isLiked: row.is_liked === 1,
    isReposted,
    isSaved: row.is_saved === 1,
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
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.is_private, u.created_at,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = u.id) AS nantag_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'post') AS posts_count,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'insight') AS insights_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged
    FROM users u
    WHERE LOWER(u.username) = ? AND u.is_banned = 0
  `).get(viewerId, targetUsername) as
    | {
        id: number; username: string; display_name: string; bio: string; avatar_url: string; has_badge: number;
        is_private: number;
        created_at: number; nantag_count: number; nantaggers_count: number;
        posts_count: number; insights_count: number; is_nantagged: number;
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
    WHERE p.user_id = ? AND ? = 1
    ORDER BY p.created_at DESC
  `).all(viewerId, viewerId, viewerId, viewerId, user.id, canViewPosts ? 1 : 0) as Parameters<typeof hydratePost>[0][];

  const allItems = mediaRows.map((row) => hydratePost(row, viewerId));

  res.json({
    profile: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      bio: user.bio,
      avatarUrl: user.avatar_url,
      hasBadge: user.has_badge === 1,
      isPrivate: user.is_private === 1,
      createdAt: user.created_at,
      nantagCount: user.nantag_count,
      nantaggersCount: user.nantaggers_count,
      postsCount: canViewPosts ? user.posts_count : 0,
      insightsCount: canViewPosts ? user.insights_count : 0,
      isNantagged: user.is_nantagged === 1,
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
      SELECT p.id, p.user_id, p.post_type, p.caption, p.media_url, p.media_kind, p.shares_count, p.created_at,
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
      WHERE pt.user_id = ? AND u.is_banned = 0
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
    WHERE p.created_at >= ? AND u.is_banned = 0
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
    WHERE h.tag = ? AND u.is_banned = 0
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

  const db = getDb();
  db.prepare('UPDATE users SET display_name = ?, bio = ? WHERE id = ?').run(
    parsed.data.displayName,
    parsed.data.bio,
    req.user!.id
  );

  res.json({
    displayName: parsed.data.displayName,
    bio: parsed.data.bio,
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
    db.prepare('INSERT INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
      viewerId,
      targetId,
      Date.now()
    );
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

// GET /api/posts (Main feed)
router.get('/posts', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const feedMode = req.query.feed === 'following' ? 'following' : 'for-you';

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
    WHERE p.post_type = 'post' AND u.is_banned = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND (? = 'for-you' OR u.id = ? OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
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
    feedMode, viewerId, viewerId,
    viewerId, viewerId
  ) as Parameters<typeof hydratePost>[0][];

  res.json({ posts: rows.map((row) => hydratePost(row, viewerId)) });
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
    WHERE p.post_type = 'insight' AND u.is_banned = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY p.created_at DESC
    LIMIT 40
  `).all(viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0][];

  res.json({ insights: rows.map((row) => hydratePost(row, viewerId)) });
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
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
  `).get(viewerId, viewerId, viewerId, viewerId, postId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0] | undefined;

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
    db.prepare('DELETE FROM notifications WHERE post_id = ?').run(postId);
    db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  });
  deleteTx();

  if (post.media_url) {
    void deleteMegaFileByUrl(post.media_url);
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
  `).all(viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Parameters<typeof hydratePost>[0][];
  res.json({ posts: rows.map((row) => hydratePost(row, viewerId)) });
});

// POST /api/posts
router.post('/posts', requireAuth, uploadPostMedia.single('media'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please attach a photo or video.' });
    return;
  }

  const caption = String(req.body.caption || '').trim().slice(0, 600);
  const mediaUrl = await saveUploadedMedia('posts', req.file);
  const mediaKind = getMediaKindFromMime(req.file.mimetype);
  const now = Date.now();

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, shares_count, created_at)
    VALUES (?, 'post', ?, ?, ?, 0, ?)
  `).run(req.user!.id, caption, mediaUrl, mediaKind, now);

  const postId = Number(info.lastInsertRowid);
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
    details: `${mediaKind} post created.`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({
    post: {
      id: postId,
      postType: 'post',
      caption,
      mediaUrl,
      mediaKind,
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
  const mediaKind = getMediaKindFromMime(req.file.mimetype);
  const now = Date.now();

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, shares_count, created_at)
    VALUES (?, 'insight', ?, ?, ?, 0, ?)
  `).run(req.user!.id, caption, mediaUrl, mediaKind, now);

  const postId = Number(info.lastInsertRowid);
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
    db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?').run(req.user!.id, postId);
  } else {
    db.prepare('INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)').run(
      req.user!.id,
      postId,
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
    SELECT c.id, c.post_id, c.body, c.created_at, u.id AS user_id, u.username, u.display_name, u.avatar_url, u.has_badge
    FROM comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ? AND u.is_banned = 0
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY c.created_at ASC
  `).all(postId, req.user!.id, req.user!.id) as Array<{
    id: number; post_id: number; body: string; created_at: number;
    user_id: number; username: string; display_name: string; avatar_url: string; has_badge: number;
  }>;

  res.json({
    comments: rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      body: r.body,
      createdAt: r.created_at,
      canDelete: r.user_id === req.user!.id || post.user_id === req.user!.id,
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
  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM comments WHERE post_id = ?').get(postId) as { cnt: number };
  res.json({ ok: true, commentsCount: cnt.cnt });
});

// POST /api/posts/:id/comments
router.post('/posts/:id/comments', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  const parsed = commentSchema.safeParse(req.body);
  if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid post ID.' : parsed.error.issues[0]?.message });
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

  const now = Date.now();
  const info = db.prepare('INSERT INTO comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(
    postId,
    req.user!.id,
    parsed.data.body,
    now
  );

  createAndPushNotification({
    recipientId: post.user_id,
    actorId: req.user!.id,
    type: 'comment',
    title: `${req.user!.username} commented on your ${post.post_type === 'insight' ? 'Insight' : 'post'}`,
    body: parsed.data.body.slice(0, 120),
    targetUrl: `/post/${postId}`,
    postId,
  });
  notifyMentionedUsers(db, extractMentions(parsed.data.body), { id: req.user!.id, username: req.user!.username }, {
    contextLabel: 'in a comment',
    bodyPreview: parsed.data.body,
    targetUrl: `/post/${postId}`,
    postId,
    excludeUserIds: [post.user_id],
  });

  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM comments WHERE post_id = ?').get(postId) as { cnt: number };

  res.status(201).json({
    comment: {
      id: Number(info.lastInsertRowid),
      postId,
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

// GET /api/chronicles (Only active 24h Chronicles grouped by user)
router.get('/chronicles', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const now = Date.now();
  const viewerId = req.user!.id;

  const rows = db.prepare(`
    SELECT c.id, c.user_id, c.caption, c.media_url, c.media_kind,
           c.audio_url, c.audio_title, c.audio_artist,
           c.editor_meta, c.audience,
           c.expires_at, c.created_at,
           u.username, u.display_name, u.avatar_url, u.has_badge,
           (SELECT COUNT(*) FROM chronicle_comments cc WHERE cc.chronicle_id = c.id) AS comments_count
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    WHERE c.expires_at > ? AND u.is_banned = 0
      AND (u.id = ? OR u.is_private = 0 OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND (u.id = ? OR c.audience != 'close_friends' OR EXISTS (
        SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id
      ))
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?)
      )
    ORDER BY c.created_at ASC
  `).all(now, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Array<{
    id: number; user_id: number; caption: string; media_url: string;
    media_kind: 'image' | 'video';
    audio_url: string; audio_title: string; audio_artist: string;
    editor_meta: string; audience: 'public' | 'close_friends';
    expires_at: number; created_at: number;
    username: string; display_name: string; avatar_url: string; has_badge: number;
    comments_count: number;
  }>;

  const grouped = new Map<
    number,
    {
      user: { id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean };
      items: Array<{
        id: number; caption: string; mediaUrl: string; mediaKind: 'image' | 'video';
        audioUrl: string; audioTitle: string; audioArtist: string;
        editorMeta: Record<string, unknown> | null;
        audience: 'public' | 'close_friends';
        poll: ReturnType<typeof getChroniclePoll>;
        expiresAt: number; createdAt: number;
        reactionsCount: number; commentsCount: number; myReaction: string | null;
        reactionBreakdown: Array<{ emoji: string; count: number }>;
      }>;
    }
  >();

  for (const row of rows) {
    const reactions = getChronicleReactionSummary(row.id, viewerId);
    if (!grouped.has(row.user_id)) {
      grouped.set(row.user_id, {
        user: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          hasBadge: row.has_badge === 1,
        },
        items: [],
      });
    }
    grouped.get(row.user_id)!.items.push({
      id: row.id,
      caption: row.caption,
      mediaUrl: row.media_url,
      mediaKind: row.media_kind,
      audioUrl: row.audio_url || '',
      audioTitle: row.audio_title || '',
      audioArtist: row.audio_artist || '',
      editorMeta: parseJsonField<Record<string, unknown>>(row.editor_meta),
      audience: row.audience === 'close_friends' ? 'close_friends' : 'public',
      poll: getChroniclePoll(db, row.id, viewerId),
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      reactionsCount: reactions.reactionsCount,
      commentsCount: row.comments_count,
      myReaction: reactions.myReaction,
      reactionBreakdown: reactions.reactionBreakdown,
    });
  }

  res.json({ groups: Array.from(grouped.values()) });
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

    if (!mediaFile) {
      res.status(400).json({ error: 'Please choose a photo or short video clip.' });
      return;
    }

    const caption = String(req.body.caption || '').trim().slice(0, 200);
    const mediaUrl = await saveUploadedMedia('chronicles', mediaFile);
    const mediaKind = getMediaKindFromMime(mediaFile.mimetype);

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
    const rawEditorMeta = String(req.body.editorMeta || '').trim();
    const parsedMeta = rawEditorMeta.length <= 16384 ? parseJsonField<Record<string, unknown>>(rawEditorMeta) : null;
    const safeEditorMeta = parsedMeta ? JSON.stringify(parsedMeta) : '';

    const now = Date.now();
    const expiresAt = now + CHRONICLE_TTL_MS;

    const db = getDb();
    const info = db.prepare(`
      INSERT INTO chronicles (
        user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist,
        editor_meta, audience, expires_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      expiresAt,
      now
    );

    const chronicleId = Number(info.lastInsertRowid);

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
    notifyMentionedUsers(
      db,
      [...extractMentions(caption), ...stickerMentions],
      { id: req.user!.id, username: req.user!.username },
      {
        contextLabel: 'in a Chronicle',
        bodyPreview: caption || 'Tap to view the Chronicle.',
        targetUrl: '/',
      }
    );

    recordActivityLog({
      level: 'info',
      category: 'content',
      action: 'chronicle_created',
      actorUsername: req.user!.username,
      targetLabel: `chronicle:${chronicleId}`,
      details: `${mediaKind} Chronicle${audioUrl ? ' with song' : ''}${savedPoll ? ' + poll' : ''} expiring in 24h.`,
      ipAddress: getClientIp(req),
    });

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
        poll: savedPoll,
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

  db.prepare(
    `INSERT INTO chronicle_poll_votes (chronicle_id, user_id, choice, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(chronicle_id, user_id) DO UPDATE SET choice = excluded.choice, created_at = excluded.created_at`
  ).run(chronicleId, req.user!.id, choice, Date.now());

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
    db.prepare(`
      INSERT INTO chronicle_reactions (chronicle_id, user_id, emoji, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(chronicle_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
    `).run(chronicleId, req.user!.id, emoji, Date.now());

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

export default router;
