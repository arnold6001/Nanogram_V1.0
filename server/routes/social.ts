import { Router } from 'express';
import { z } from 'zod';
import { CHRONICLE_TTL_MS } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { getClientIp } from '../security.ts';
import {
  getMediaKindFromMime,
  getPublicUploadUrl,
  uploadAvatar,
  uploadChronicleMedia,
  uploadInsightMedia,
  uploadPostMedia,
} from '../uploads.ts';

const router = Router();

const commentSchema = z.object({
  body: z.string().trim().min(1, 'Write a comment first.').max(500),
});

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(220),
});

function hydratePost(row: {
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
  is_nantagged: number;
}) {
  return {
    id: row.id,
    postType: row.post_type,
    caption: row.caption,
    mediaUrl: row.media_url,
    mediaKind: row.media_kind,
    sharesCount: row.shares_count,
    likesCount: row.likes_count,
    commentsCount: row.comments_count,
    isLiked: row.is_liked === 1,
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      hasBadge: row.has_badge === 1,
      isNantagged: row.is_nantagged === 1,
    },
  };
}

// GET /api/users/search?q=
router.get('/users/search', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const db = getDb();
  const viewerId = req.user!.id;

  const pattern = `%${q}%`;
  const rows = db.prepare(`
    SELECT
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.created_at,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged
    FROM users u
    WHERE u.is_verified = 1 AND u.is_banned = 0 AND u.role = 'user'
      AND (? = '' OR LOWER(u.username) LIKE ? OR LOWER(u.display_name) LIKE ?)
    ORDER BY (u.id = ?) ASC, u.has_badge DESC, nantaggers_count DESC, u.created_at DESC
    LIMIT 30
  `).all(viewerId, q, pattern, pattern, viewerId) as Array<{
    id: number;
    username: string;
    display_name: string;
    bio: string;
    avatar_url: string;
    has_badge: number;
    created_at: number;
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
      nantaggersCount: r.nantaggers_count,
      isNantagged: r.is_nantagged === 1,
      isSelf: r.id === viewerId,
    })),
  });
});

// GET /api/users/suggested
router.get('/users/suggested', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const rows = db.prepare(`
    SELECT
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged
    FROM users u
    WHERE u.is_verified = 1 AND u.is_banned = 0 AND u.role = 'user' AND u.id != ?
    ORDER BY is_nantagged ASC, u.has_badge DESC, nantaggers_count DESC, u.created_at DESC
    LIMIT 6
  `).all(viewerId, viewerId) as Array<{
    id: number;
    username: string;
    display_name: string;
    bio: string;
    avatar_url: string;
    has_badge: number;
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
      nantaggersCount: r.nantaggers_count,
      isNantagged: r.is_nantagged === 1,
      isSelf: false,
    })),
  });
});

// GET /api/users/:username
router.get('/users/:username', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const targetUsername = String(req.params.username).trim().toLowerCase();

  const user = db.prepare(`
    SELECT
      u.id, u.username, u.display_name, u.bio, u.avatar_url, u.has_badge, u.created_at,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = u.id) AS nantag_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'post') AS posts_count,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'insight') AS insights_count,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = u.id) AS is_nantagged
    FROM users u
    WHERE LOWER(u.username) = ? AND u.is_verified = 1 AND u.is_banned = 0
  `).get(viewerId, targetUsername) as
    | {
        id: number; username: string; display_name: string; bio: string; avatar_url: string; has_badge: number;
        created_at: number; nantag_count: number; nantaggers_count: number;
        posts_count: number; insights_count: number; is_nantagged: number;
      }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const mediaRows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.user_id = ?
    ORDER BY p.created_at DESC
  `).all(viewerId, viewerId, user.id) as Parameters<typeof hydratePost>[0][];

  const allItems = mediaRows.map(hydratePost);

  res.json({
    profile: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      bio: user.bio,
      avatarUrl: user.avatar_url,
      hasBadge: user.has_badge === 1,
      createdAt: user.created_at,
      nantagCount: user.nantag_count,
      nantaggersCount: user.nantaggers_count,
      postsCount: user.posts_count,
      insightsCount: user.insights_count,
      isNantagged: user.is_nantagged === 1,
      isSelf: user.id === viewerId,
    },
    posts: allItems.filter((item) => item.postType === 'post'),
    insights: allItems.filter((item) => item.postType === 'insight'),
  });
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
router.post('/profile/avatar', requireAuth, uploadAvatar.single('file'), (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select an image file.' });
    return;
  }

  const avatarUrl = getPublicUploadUrl('avatars', req.file.filename);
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

// POST /api/nantag/:targetUserId
router.post('/nantag/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetUserId);
  const viewerId = req.user!.id;

  if (!Number.isInteger(targetId) || targetId <= 0 || targetId === viewerId) {
    res.status(400).json({ error: 'Invalid Nantag target.' });
    return;
  }

  const db = getDb();
  const target = db.prepare('SELECT id, username, is_verified, is_banned FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string; is_verified: number; is_banned: number }
    | undefined;

  if (!target || target.is_verified !== 1 || target.is_banned === 1) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const existing = db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(viewerId, targetId);
  let isNantagged = false;

  if (existing) {
    db.prepare('DELETE FROM nantags WHERE follower_id = ? AND following_id = ?').run(viewerId, targetId);
  } else {
    db.prepare('INSERT INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
      viewerId,
      targetId,
      Date.now()
    );
    isNantagged = true;
  }

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM nantags WHERE following_id = ?').get(targetId) as { cnt: number };

  recordActivityLog({
    level: 'info',
    category: 'social',
    action: isNantagged ? 'nantag_added' : 'nantag_removed',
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

  res.json({ isNantagged, nantaggersCount: countRow.cnt });
});

// GET /api/posts (Main feed)
router.get('/posts', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;

  const rows = db.prepare(`
    SELECT
      p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.post_type = 'post' AND u.is_banned = 0
    ORDER BY p.created_at DESC
    LIMIT 60
  `).all(viewerId, viewerId) as Parameters<typeof hydratePost>[0][];

  res.json({ posts: rows.map(hydratePost) });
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
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.post_type = 'insight' AND u.is_banned = 0
    ORDER BY p.created_at DESC
    LIMIT 40
  `).all(viewerId, viewerId) as Parameters<typeof hydratePost>[0][];

  res.json({ insights: rows.map(hydratePost) });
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
      (SELECT COUNT(*) FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.id = ? AND u.is_banned = 0
  `).get(viewerId, viewerId, postId) as Parameters<typeof hydratePost>[0] | undefined;

  if (!row) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  res.json({ post: hydratePost(row) });
});

// POST /api/posts
router.post('/posts', requireAuth, uploadPostMedia.single('media'), (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please attach a photo or video.' });
    return;
  }

  const caption = String(req.body.caption || '').trim().slice(0, 600);
  const mediaUrl = getPublicUploadUrl('posts', req.file.filename);
  const mediaKind = getMediaKindFromMime(req.file.mimetype);
  const now = Date.now();

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, shares_count, created_at)
    VALUES (?, 'post', ?, ?, ?, 0, ?)
  `).run(req.user!.id, caption, mediaUrl, mediaKind, now);

  const postId = Number(info.lastInsertRowid);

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
      createdAt: now,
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
router.post('/insights', requireAuth, uploadInsightMedia.single('media'), (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please attach a vertical video or photo for your Insight.' });
    return;
  }

  const caption = String(req.body.caption || '').trim().slice(0, 600);
  const mediaUrl = getPublicUploadUrl('insights', req.file.filename);
  const mediaKind = getMediaKindFromMime(req.file.mimetype);
  const now = Date.now();

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, shares_count, created_at)
    VALUES (?, 'insight', ?, ?, ?, 0, ?)
  `).run(req.user!.id, caption, mediaUrl, mediaKind, now);

  const postId = Number(info.lastInsertRowid);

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
      createdAt: now,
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
  if (!post) {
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
  const rows = db.prepare(`
    SELECT c.id, c.post_id, c.body, c.created_at, u.id AS user_id, u.username, u.display_name, u.avatar_url, u.has_badge
    FROM comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ? AND u.is_banned = 0
    ORDER BY c.created_at ASC
  `).all(postId) as Array<{
    id: number; post_id: number; body: string; created_at: number;
    user_id: number; username: string; display_name: string; avatar_url: string; has_badge: number;
  }>;

  res.json({
    comments: rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      body: r.body,
      createdAt: r.created_at,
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
  if (!post) {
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

  const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM comments WHERE post_id = ?').get(postId) as { cnt: number };

  res.status(201).json({
    comment: {
      id: Number(info.lastInsertRowid),
      postId,
      body: parsed.data.body,
      createdAt: now,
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
  if (!post) {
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

// GET /api/chronicles (Only active 24h Chronicles grouped by user)
router.get('/chronicles', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const now = Date.now();
  const viewerId = req.user!.id;

  const rows = db.prepare(`
    SELECT c.id, c.user_id, c.caption, c.media_url, c.media_kind, c.expires_at, c.created_at,
           u.username, u.display_name, u.avatar_url, u.has_badge,
           (SELECT COUNT(*) FROM chronicle_comments cc WHERE cc.chronicle_id = c.id) AS comments_count
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    WHERE c.expires_at > ? AND u.is_banned = 0
    ORDER BY c.created_at ASC
  `).all(now) as Array<{
    id: number; user_id: number; caption: string; media_url: string;
    media_kind: 'image' | 'video'; expires_at: number; created_at: number;
    username: string; display_name: string; avatar_url: string; has_badge: number;
    comments_count: number;
  }>;

  const grouped = new Map<
    number,
    {
      user: { id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean };
      items: Array<{
        id: number; caption: string; mediaUrl: string; mediaKind: 'image' | 'video';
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
router.post('/chronicles', requireAuth, uploadChronicleMedia.single('media'), (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please choose a photo or short video clip.' });
    return;
  }

  const caption = String(req.body.caption || '').trim().slice(0, 200);
  const mediaUrl = getPublicUploadUrl('chronicles', req.file.filename);
  const mediaKind = getMediaKindFromMime(req.file.mimetype);
  const now = Date.now();
  const expiresAt = now + CHRONICLE_TTL_MS;

  const db = getDb();
  const info = db.prepare(`
    INSERT INTO chronicles (user_id, caption, media_url, media_kind, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.user!.id, caption, mediaUrl, mediaKind, expiresAt, now);

  recordActivityLog({
    level: 'info',
    category: 'content',
    action: 'chronicle_created',
    actorUsername: req.user!.username,
    targetLabel: `chronicle:${Number(info.lastInsertRowid)}`,
    details: `${mediaKind} Chronicle expiring in 24h.`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({
    chronicle: {
      id: Number(info.lastInsertRowid),
      caption,
      mediaUrl,
      mediaKind,
      expiresAt,
      createdAt: now,
      reactionsCount: 0,
      commentsCount: 0,
      myReaction: null,
      reactionBreakdown: [],
    },
  });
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

  if (!chronicle || chronicle.expires_at <= Date.now()) {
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

  if (!chronicle || chronicle.expires_at <= Date.now()) {
    res.status(404).json({ error: 'This Chronicle is no longer active.' });
    return;
  }

  const rows = db.prepare(`
    SELECT cc.id, cc.chronicle_id, cc.body, cc.created_at,
           u.id AS user_id, u.username, u.display_name, u.avatar_url, u.has_badge
    FROM chronicle_comments cc
    JOIN users u ON u.id = cc.user_id
    WHERE cc.chronicle_id = ? AND u.is_banned = 0
    ORDER BY cc.created_at ASC
    LIMIT 200
  `).all(chronicleId) as Array<{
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

  if (!chronicle || chronicle.expires_at <= Date.now()) {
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
