import { Router, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { getCloudSqlSnapshotSummary, syncNanogramToCloudSql } from '../../src/db/cloudSync.ts';
import { isCloudSqlConfigured } from '../../src/db/index.ts';

const router = Router();

const collectionSchema = z.object({
  collectionName: z.string().trim().min(1).max(40),
});

const draftSchema = z.object({
  mode: z.enum(['post', 'chronicle', 'insight']).default('post'),
  caption: z.string().trim().min(1, 'Write a caption first.').max(2200),
});

function isSafeMediaOrHttpUrl(value: string): boolean {
  if (!value) return true;
  if (value.startsWith('/uploads/') || value.startsWith('/api/media/mega/')) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const noteSchema = z.object({
  text: z.string().trim().max(100).optional().default(''),
  moodEmoji: z.string().trim().max(16).optional().default(''),
  bubbleColor: z.string().trim().max(60).optional().default(''),
  musicTitle: z.string().trim().max(80).optional().default(''),
  musicArtist: z.string().trim().max(80).optional().default(''),
  musicUrl: z.string().trim().max(1000).refine(isSafeMediaOrHttpUrl, 'Invalid song URL.').optional().default(''),
  musicCoverUrl: z.string().trim().max(1000).refine(isSafeMediaOrHttpUrl, 'Invalid cover URL.').optional().default(''),
  musicLyrics: z.string().trim().max(1500).optional().default(''),
  location: z.string().trim().max(80).optional().default(''),
  stickerId: z.string().trim().max(320).optional().default(''),
  noteStyle: z.enum(['bubble', 'glow', 'neon', 'minimal']).optional().default('bubble'),
  clipStartSec: z.coerce.number().int().min(0).max(600).optional().default(0),
  clipLengthSec: z.coerce.number().int().min(5).max(180).optional().default(30),
  audience: z.enum(['public', 'inner_circle']).optional().default('public'),
});

// ---- Cloud SQL Vault Status, Sync & Personal Backup Export ----

router.get('/cloud/status', requireAuth, async (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const db = getDb();

  const count = (sql: string, ...args: unknown[]): number => {
    try {
      const row = db.prepare(sql).get(...args) as { c?: number } | undefined;
      return Number(row?.c ?? 0);
    } catch {
      return 0;
    }
  };

  let snapshot = {
    configured: isCloudSqlConfigured(),
    usersCount: 0,
    postsCount: 0,
    messagesCount: 0,
    updatedAt: null as string | null,
  };
  try {
    snapshot = await getCloudSqlSnapshotSummary();
  } catch {
    // Still return local working counts cleanly
  }

  res.json({
    engine: snapshot.configured ? 'Cloud SQL for PostgreSQL' : 'Nanogram Local SQLite',
    region: snapshot.configured ? 'europe-west2' : 'local',
    permanent: true,
    configured: snapshot.configured,
    lastSyncedAt: snapshot.updatedAt,
    globalCounts: {
      users: snapshot.usersCount || count('SELECT COUNT(*) AS c FROM users'),
      posts: snapshot.postsCount || count('SELECT COUNT(*) AS c FROM posts'),
      messages: snapshot.messagesCount || count('SELECT COUNT(*) AS c FROM messages'),
    },
    userCounts: {
      posts: count('SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND post_type = ?', userId, 'post'),
      insights: count('SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND post_type = ?', userId, 'insight'),
      chronicles: count('SELECT COUNT(*) AS c FROM chronicles WHERE user_id = ?', userId),
      saved: count('SELECT COUNT(*) AS c FROM saved_posts WHERE user_id = ?', userId),
      drafts: count('SELECT COUNT(*) AS c FROM user_drafts WHERE user_id = ?', userId),
      echoes: count('SELECT COUNT(*) AS c FROM echoes WHERE user_id = ?', userId),
      messages: count('SELECT COUNT(*) AS c FROM messages WHERE sender_id = ? OR receiver_id = ?', userId, userId),
      memories: count('SELECT COUNT(*) AS c FROM nano_ai_memory WHERE user_id = ?', userId),
    },
  });
});

router.post('/cloud/sync', requireAuth, async (_req: AuthedRequest, res: Response) => {
  try {
    const result = await syncNanogramToCloudSql();
    res.json({
      ...result,
      engine: isCloudSqlConfigured() ? 'Cloud SQL for PostgreSQL' : 'Nanogram Local SQLite',
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Cloud SQL sync failed.' });
  }
});

router.get('/cloud/export', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const db = getDb();

  const safeAll = (sql: string, ...args: unknown[]) => {
    try {
      return db.prepare(sql).all(...args);
    } catch {
      return [];
    }
  };

  const profile = db
    .prepare(
      'SELECT id, username, email, phone_number, display_name, bio, avatar_url, role, is_verified, has_badge, is_private, created_at FROM users WHERE id = ?'
    )
    .get(userId);

  const exportPayload = {
    app: 'Nanogram',
    engine: isCloudSqlConfigured() ? 'Cloud SQL for PostgreSQL' : 'Nanogram Local SQLite',
    exportedAt: new Date().toISOString(),
    profile,
    posts: safeAll('SELECT * FROM posts WHERE user_id = ? ORDER BY created_at DESC', userId),
    chronicles: safeAll('SELECT * FROM chronicles WHERE user_id = ? ORDER BY created_at DESC', userId),
    savedPosts: safeAll(
      `SELECT sp.post_id, sp.created_at, COALESCE(sc.collection_name, 'Saved') AS collection_name
       FROM saved_posts sp
       LEFT JOIN saved_collections sc ON sc.user_id = sp.user_id AND sc.post_id = sp.post_id
       WHERE sp.user_id = ?`,
      userId
    ),
    drafts: safeAll('SELECT * FROM user_drafts WHERE user_id = ? ORDER BY updated_at DESC', userId),
    echoes: safeAll('SELECT * FROM echoes WHERE user_id = ? ORDER BY created_at DESC', userId),
    nanoAiMemories: safeAll('SELECT * FROM nano_ai_memory WHERE user_id = ? ORDER BY updated_at DESC', userId),
  };

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="nanogram-backup-${req.user!.username}.json"`);
  res.send(JSON.stringify(exportPayload, null, 2));
});

// ---- Saved Collections (permanent Cloud SQL storage) ----

router.get('/saved-collections', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT post_id AS postId, collection_name AS collectionName, created_at AS createdAt
       FROM saved_collections
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<{ postId: number; collectionName: string; createdAt: number }>;

  res.json({ collections: rows });
});

router.put('/saved-collections/:postId', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post id.' });
    return;
  }
  const parsed = collectionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid collection name (1–40 chars).' });
    return;
  }
  const db = getDb();
  const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!postExists) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const now = Date.now();
  // Ensure the post is also marked saved
  db.prepare('INSERT OR IGNORE INTO saved_posts (user_id, post_id, created_at) VALUES (?, ?, ?)').run(
    userId,
    postId,
    now
  );
  db.prepare(
    `INSERT INTO saved_collections (user_id, post_id, collection_name, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, post_id) DO UPDATE SET collection_name = excluded.collection_name`
  ).run(userId, postId, parsed.data.collectionName, now);

  res.json({
    collection: {
      postId,
      collectionName: parsed.data.collectionName,
      createdAt: now,
    },
  });
});

router.delete('/saved-collections/:postId', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post id.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM saved_collections WHERE user_id = ? AND post_id = ?').run(userId, postId);
  res.json({ ok: true });
});

// ---- Drafts (permanent Cloud SQL storage) ----

router.get('/drafts', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, mode, caption, created_at AS createdAt, updated_at AS updatedAt
       FROM user_drafts
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT 100`
    )
    .all(userId);
  res.json({ drafts: rows });
});

router.post('/drafts', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid draft.' });
    return;
  }
  const db = getDb();
  const now = Date.now();
  const result = db
    .prepare('INSERT INTO user_drafts (user_id, mode, caption, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, parsed.data.mode, parsed.data.caption, now, now);

  res.status(201).json({
    draft: {
      id: Number(result.lastInsertRowid),
      mode: parsed.data.mode,
      caption: parsed.data.caption,
      createdAt: now,
      updatedAt: now,
    },
  });
});

router.delete('/drafts/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const draftId = Number(req.params.id);
  if (!Number.isInteger(draftId) || draftId <= 0) {
    res.status(400).json({ error: 'Invalid draft id.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM user_drafts WHERE id = ? AND user_id = ?').run(draftId, userId);
  res.json({ ok: true });
});

// ---- Status Notes (permanent Cloud SQL storage) ----

router.get('/notes', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const db = getDb();
  const now = Date.now();

  const rows = db
    .prepare(
      `SELECT n.user_id AS userId, n.text, n.mood_emoji AS moodEmoji, n.bubble_color AS bubbleColor,
              n.music_title AS musicTitle, n.music_artist AS musicArtist,
              n.music_url AS musicUrl, n.music_cover_url AS musicCoverUrl, n.music_lyrics AS musicLyrics,
              n.location, n.sticker_id AS stickerId, n.note_style AS noteStyle,
              n.clip_start_sec AS clipStartSec, n.clip_length_sec AS clipLengthSec,
              n.audience, n.updated_at AS updatedAt, n.expires_at AS expiresAt,
              u.username, u.display_name AS displayName, u.avatar_url AS avatarUrl, u.has_badge AS hasBadge,
              u.show_activity AS showActivity, u.last_active_at AS lastActiveAt
       FROM status_notes n
       JOIN users u ON u.id = n.user_id
       WHERE n.expires_at > ? AND u.is_banned = 0
       ORDER BY n.updated_at DESC
       LIMIT 60`
    )
    .all(now) as Array<{
    userId: number;
    text: string;
    moodEmoji: string;
    bubbleColor: string;
    musicTitle: string;
    musicArtist: string;
    musicUrl: string;
    musicCoverUrl: string;
    musicLyrics: string;
    location: string;
    stickerId: string;
    noteStyle: string;
    clipStartSec: number;
    clipLengthSec: number;
    audience: 'public' | 'inner_circle';
    updatedAt: number;
    expiresAt: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: number;
    showActivity: number;
    lastActiveAt: number;
  }>;

  const filtered = rows.filter((row) => {
    if (row.userId === userId || row.audience === 'public') return true;
    const inCircle = db
      .prepare("SELECT 1 FROM user_lists WHERE user_id = ? AND target_id = ? AND list_type = 'inner_circle'")
      .get(row.userId, userId);
    return Boolean(inCircle);
  });

  const noteUserIds = new Set<number>([userId, ...filtered.map((r) => r.userId)]);
  const cutoff24h = now - 24 * 60 * 60 * 1000;
  const candidateContacts = db
    .prepare(
      `SELECT DISTINCT u.id, u.username, u.display_name AS displayName, u.avatar_url AS avatarUrl,
              u.has_badge AS hasBadge, u.show_activity AS showActivity, u.last_active_at AS lastActiveAt
       FROM users u
       WHERE u.id != ?
         AND u.is_banned = 0
         AND u.show_activity = 1
         AND u.last_active_at > ?
         AND (
           EXISTS (SELECT 1 FROM nantags f WHERE f.follower_id = ? AND f.following_id = u.id)
           OR EXISTS (SELECT 1 FROM messages m WHERE (m.sender_id = ? AND m.receiver_id = u.id) OR (m.sender_id = u.id AND m.receiver_id = ?))
           OR LOWER(u.username) = 'nano_ai'
         )
         AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
       ORDER BY u.last_active_at DESC
       LIMIT 20`
    )
    .all(userId, cutoff24h, userId, userId, userId, userId, userId) as Array<{
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: number;
    showActivity: number;
    lastActiveAt: number;
  }>;

  const activeContacts = candidateContacts
    .filter((c) => !noteUserIds.has(c.id))
    .slice(0, 12)
    .map((c) => {
      const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(c.username.toLowerCase());
      const isOnline = isBot || (c.lastActiveAt > 0 && now - c.lastActiveAt < 120_000);
      return {
        id: c.id,
        username: c.username,
        displayName: c.displayName,
        avatarUrl: c.avatarUrl,
        hasBadge: Boolean(c.hasBadge),
        isOnline,
        lastActiveAt: isBot ? now : c.lastActiveAt || null,
      };
    });

  res.json({
    notes: filtered.map((r) => {
      const canSeeActivity = r.showActivity !== 0;
      const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(r.username.toLowerCase());
      const isOnline = isBot || (canSeeActivity && r.lastActiveAt > 0 && now - r.lastActiveAt < 120_000);
      const lastActiveAt = isBot ? now : canSeeActivity && r.lastActiveAt > 0 ? r.lastActiveAt : null;
      return {
        userId: r.userId,
        text: r.text,
        moodEmoji: r.moodEmoji,
        bubbleColor: r.bubbleColor,
        musicTitle: r.musicTitle,
        musicArtist: r.musicArtist,
        musicUrl: r.musicUrl,
        musicCoverUrl: r.musicCoverUrl,
        musicLyrics: r.musicLyrics,
        location: r.location,
        stickerId: r.stickerId,
        noteStyle: r.noteStyle,
        clipStartSec: r.clipStartSec,
        clipLengthSec: r.clipLengthSec,
        audience: r.audience,
        updatedAt: r.updatedAt,
        expiresAt: r.expiresAt,
        username: r.username,
        displayName: r.displayName,
        avatarUrl: r.avatarUrl,
        hasBadge: Boolean(r.hasBadge),
        isOnline,
        lastActiveAt,
        isOwner: r.userId === userId,
      };
    }),
    activeContacts,
  });
});

router.put('/notes', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid note.' });
    return;
  }
  const db = getDb();
  const now = Date.now();
  const expiresAt = now + 24 * 60 * 60 * 1000;
  const d = parsed.data;

  if (!d.text && !d.moodEmoji && !d.musicTitle && !d.musicUrl && !d.stickerId) {
    db.prepare('DELETE FROM status_notes WHERE user_id = ?').run(userId);
    res.json({ note: null });
    return;
  }

  db.prepare(
    `INSERT INTO status_notes (
       user_id, text, mood_emoji, bubble_color,
       music_title, music_artist, music_url, music_cover_url, music_lyrics,
       location, sticker_id, note_style, clip_start_sec, clip_length_sec,
       audience, updated_at, expires_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       text = excluded.text,
       mood_emoji = excluded.mood_emoji,
       bubble_color = excluded.bubble_color,
       music_title = excluded.music_title,
       music_artist = excluded.music_artist,
       music_url = excluded.music_url,
       music_cover_url = excluded.music_cover_url,
       music_lyrics = excluded.music_lyrics,
       location = excluded.location,
       sticker_id = excluded.sticker_id,
       note_style = excluded.note_style,
       clip_start_sec = excluded.clip_start_sec,
       clip_length_sec = excluded.clip_length_sec,
       audience = excluded.audience,
       updated_at = excluded.updated_at,
       expires_at = excluded.expires_at`
  ).run(
    userId,
    d.text,
    d.moodEmoji,
    d.bubbleColor,
    d.musicTitle,
    d.musicArtist,
    d.musicUrl,
    d.musicCoverUrl,
    d.musicLyrics,
    d.location,
    d.stickerId,
    d.noteStyle,
    d.clipStartSec,
    d.clipLengthSec,
    d.audience,
    now,
    expiresAt
  );

  res.json({
    note: {
      userId,
      text: d.text,
      moodEmoji: d.moodEmoji,
      bubbleColor: d.bubbleColor,
      musicTitle: d.musicTitle,
      musicArtist: d.musicArtist,
      musicUrl: d.musicUrl,
      musicCoverUrl: d.musicCoverUrl,
      musicLyrics: d.musicLyrics,
      location: d.location,
      stickerId: d.stickerId,
      noteStyle: d.noteStyle,
      clipStartSec: d.clipStartSec,
      clipLengthSec: d.clipLengthSec,
      audience: d.audience,
      updatedAt: now,
      expiresAt,
      isOwner: true,
    },
  });
});

router.delete('/notes', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const db = getDb();
  db.prepare('DELETE FROM status_notes WHERE user_id = ?').run(userId);
  res.json({ ok: true });
});

export default router;
