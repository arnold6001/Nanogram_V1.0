import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification, retractUnreadRepostNotification } from '../notifications.ts';
import { hydratePost } from './social.ts';

const router = Router();

export const DEFAULT_USER_PREFERENCES = {
  profileType: 'personal' as 'personal' | 'creator' | 'business',
  hideLikeCounts: false,
  limitInteractions: false,
  hiddenWords: '',
  messageReplies: 'everyone' as 'everyone' | 'nantaggers' | 'off',
  tagsMode: 'everyone' as 'everyone' | 'nantaggers' | 'off',
  commentsMode: 'everyone' as 'everyone' | 'nantaggers' | 'off',
  allowReuse: true,
  saveChroniclesArchive: true,
  showLocationOnChronicles: true,
  crosspostEchoes: false,
  reducedMotion: false,
  highContrastCaptions: false,
  language: 'English',
  dailyLimitMinutes: 0,
  breakReminderEnabled: false,
  teenSupervision: false,
  wideLayout: false,
};

const preferencesPatchSchema = z.object({
  profileType: z.enum(['personal', 'creator', 'business']).optional(),
  hideLikeCounts: z.boolean().optional(),
  limitInteractions: z.boolean().optional(),
  hiddenWords: z.string().max(400).optional(),
  messageReplies: z.enum(['everyone', 'nantaggers', 'off']).optional(),
  tagsMode: z.enum(['everyone', 'nantaggers', 'off']).optional(),
  commentsMode: z.enum(['everyone', 'nantaggers', 'off']).optional(),
  allowReuse: z.boolean().optional(),
  saveChroniclesArchive: z.boolean().optional(),
  showLocationOnChronicles: z.boolean().optional(),
  crosspostEchoes: z.boolean().optional(),
  reducedMotion: z.boolean().optional(),
  highContrastCaptions: z.boolean().optional(),
  language: z.string().trim().min(2).max(40).optional(),
  dailyLimitMinutes: z.number().int().min(0).max(480).optional(),
  breakReminderEnabled: z.boolean().optional(),
  teenSupervision: z.boolean().optional(),
  wideLayout: z.boolean().optional(),
});

const highlightCreateSchema = z.object({
  title: z.string().trim().min(1, 'Enter a highlight title.').max(28),
  chronicleIds: z.array(z.number().int().positive()).min(1, 'Pick at least one Chronicle.').max(20),
});

const echoCreateSchema = z.object({
  body: z.string().trim().min(1, 'Write an Echo first.').max(360),
  topic: z.string().trim().max(40).optional().default(''),
  pollOptionA: z.string().trim().max(60).optional().default(''),
  pollOptionB: z.string().trim().max(60).optional().default(''),
});

const echoVoteSchema = z.object({
  option: z.enum(['a', 'b']),
});

const echoReplyCreateSchema = z.object({
  body: z.string().trim().min(1, 'Write a reply first.').max(280),
});

const listTypeSchema = z.enum(['inner_circle', 'restricted', 'favorite', 'muted']);

function readUserPreferences(userId: number) {
  const db = getDb();
  const row = db
    .prepare('SELECT json_data FROM user_settings WHERE user_id = ?')
    .get(userId) as { json_data: string } | undefined;
  if (!row?.json_data) return { ...DEFAULT_USER_PREFERENCES };
  try {
    const parsed = JSON.parse(row.json_data) as Partial<typeof DEFAULT_USER_PREFERENCES>;
    return { ...DEFAULT_USER_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

function areRepostsGloballyEnabled(db: ReturnType<typeof getDb>): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM app_config WHERE key = 'reposts_enabled'")
      .get() as { value: string } | undefined;
    if (!row) return true;
    return row.value !== 'false' && row.value !== '0';
  } catch {
    return true;
  }
}

// POST /api/posts/:id/repost — creates an independent repost copy (Post or Insight) owned by the reposter
router.post('/posts/:id/repost', requireAuth, (req: AuthedRequest, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare(
      `SELECT p.*, COALESCE(u.is_private, 0) AS author_is_private
       FROM posts p
       JOIN users u ON u.id = p.user_id
       WHERE p.id = ?`
    )
    .get(postId) as (Record<string, unknown> & {
    id: number;
    user_id: number;
    post_type: 'post' | 'insight';
    caption: string;
    media_url: string;
    media_kind: 'image' | 'video';
    media_type?: string;
    media_gallery?: string;
    location?: string;
    fit_mode?: string;
    prompt_text?: string;
    audio_url?: string;
    audio_title?: string;
    audio_artist?: string;
    audio_cover?: string;
    audio_start_sec?: number;
    audio_duration_sec?: number;
    filter_used?: string;
    allow_reuse: number;
    is_archived: number;
    author_is_private: number;
    original_post_id?: number | null;
    original_author_id?: number | null;
  }) | undefined;

  if (!post || (post.is_archived === 1 && post.user_id !== req.user!.id)) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  const viewerId = req.user!.id;
  const existing = db
    .prepare('SELECT user_id, post_id, copied_post_id FROM reposts WHERE user_id = ? AND post_id = ?')
    .get(viewerId, postId) as { user_id: number; post_id: number; copied_post_id: number | null } | undefined;

  const rawNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2200) : '';
  const updateOnlyNote = Boolean(req.body?.updateNote && existing);

  let isReposted = false;
  let repostNote = '';
  let copiedPostId: number | null = existing?.copied_post_id ?? null;

  if (existing && !updateOnlyNote) {
    // Undo repost: always allowed even if global toggle is OFF or user is restricted.
    // Deletes ONLY the reposter's independent copy and ledger entry; original post stays untouched.
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM reposts WHERE user_id = ? AND post_id = ?').run(viewerId, postId);
      if (existing.copied_post_id && existing.copied_post_id !== postId) {
        const ownCopy = db
          .prepare('SELECT id FROM posts WHERE id = ? AND user_id = ?')
          .get(existing.copied_post_id, viewerId) as { id: number } | undefined;
        if (ownCopy) {
          db.prepare('DELETE FROM likes WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM comments WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM saved_posts WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM post_hashtags WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM post_poll_votes WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM post_views WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM notifications WHERE post_id = ?').run(ownCopy.id);
          db.prepare('DELETE FROM posts WHERE id = ? AND user_id = ?').run(ownCopy.id, viewerId);
        }
      }
    });
    tx();
    retractUnreadRepostNotification(post.user_id, viewerId, postId);
    isReposted = false;
    copiedPostId = null;
  } else {
    if (!areRepostsGloballyEnabled(db)) {
      res.status(403).json({ error: 'Reposting is temporarily disabled by administrators.' });
      return;
    }
    const actorRow = db
      .prepare('SELECT COALESCE(repost_restricted, 0) AS repost_restricted FROM users WHERE id = ?')
      .get(viewerId) as { repost_restricted: number } | undefined;
    if (actorRow?.repost_restricted === 1) {
      res.status(403).json({ error: 'Your account is currently restricted from reposting.' });
      return;
    }
    if (post.allow_reuse === 0 && post.user_id !== viewerId) {
      res.status(403).json({ error: 'Reuse is turned off for this post.' });
      return;
    }

    const now = Date.now();
    const rootPostId = post.original_post_id || post.id;
    const rootAuthorId = post.original_author_id || post.user_id;

    if (updateOnlyNote && existing) {
      db.prepare('UPDATE reposts SET note = ? WHERE user_id = ? AND post_id = ?').run(
        rawNote,
        viewerId,
        postId
      );
      if (existing.copied_post_id) {
        db.prepare('UPDATE posts SET caption = ? WHERE id = ? AND user_id = ?').run(
          rawNote || post.caption || '',
          existing.copied_post_id,
          viewerId
        );
      }
      repostNote = rawNote;
      isReposted = true;
      copiedPostId = existing.copied_post_id;
    } else {
      const nextCaption = rawNote || post.caption || '';
      const createTx = db.transaction(() => {
        // Insert an independent copy in posts owned by the reposter
        const copyRes = db
          .prepare(
            `INSERT INTO posts (
               user_id, post_type, caption, media_url, media_kind, media_type,
               media_gallery, location, fit_mode, prompt_text,
               audio_url, audio_title, audio_artist, audio_cover, audio_start_sec, audio_duration_sec,
               filter_used, shares_count, is_pinned, is_archived, is_views_public,
               original_post_id, original_author_id, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
          )
          .run(
            viewerId,
            post.post_type || 'post',
            nextCaption,
            post.media_url || '',
            post.media_kind || 'image',
            post.media_type || post.media_kind || 'image',
            post.media_gallery || '',
            post.location || '',
            post.fit_mode || 'cover',
            post.prompt_text || '',
            post.audio_url || '',
            post.audio_title || '',
            post.audio_artist || '',
            post.audio_cover || '',
            Number.isFinite(Number(post.audio_start_sec)) ? Number(post.audio_start_sec) : 0,
            Number.isFinite(Number(post.audio_duration_sec)) ? Number(post.audio_duration_sec) : 15,
            post.filter_used || '',
            rootPostId,
            rootAuthorId,
            now
          );
        const newPostId = Number(copyRes.lastInsertRowid);

        db.prepare(
          'INSERT INTO reposts (user_id, post_id, note, copied_post_id, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run(viewerId, postId, rawNote, newPostId, now);

        return newPostId;
      });
      copiedPostId = createTx();
      repostNote = rawNote;
      isReposted = true;

      // Notify original creator ONLY if reposting someone else's public post or Insight
      const notifyTargetId = rootAuthorId !== viewerId ? rootAuthorId : post.user_id;
      if (notifyTargetId !== viewerId && post.author_is_private === 0 && post.is_archived === 0) {
        const label = post.post_type === 'insight' ? 'Insight' : 'post';
        const notifBody = rawNote
          ? `reposted your ${label}: '${rawNote.slice(0, 140)}'`
          : `reposted your ${label}`;
        createAndPushNotification({
          recipientId: notifyTargetId,
          actorId: viewerId,
          type: 'share',
          title: `@${req.user!.username} reposted your ${label}`,
          body: notifBody,
          targetUrl: `/post/${postId}`,
          postId,
        });
      }
    }
  }

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM reposts WHERE post_id = ?')
    .get(postId) as { cnt: number };

  res.json({ isReposted, repostsCount: countRow.cnt, note: repostNote, copiedPostId });
});

// POST /api/chronicles/:id/repost — creates an independent 24h Chronicle copy owned by the reposter
router.post('/chronicles/:id/repost', requireAuth, (req: AuthedRequest, res) => {
  const chronicleId = Number(req.params.id);
  if (!Number.isInteger(chronicleId) || chronicleId <= 0) {
    res.status(400).json({ error: 'Invalid Chronicle ID.' });
    return;
  }
  const db = getDb();
  if (!areRepostsGloballyEnabled(db)) {
    res.status(403).json({ error: 'Reposting is temporarily disabled by administrators.' });
    return;
  }
  const viewerId = req.user!.id;
  const actorRow = db
    .prepare('SELECT COALESCE(repost_restricted, 0) AS repost_restricted FROM users WHERE id = ?')
    .get(viewerId) as { repost_restricted: number } | undefined;
  if (actorRow?.repost_restricted === 1) {
    res.status(403).json({ error: 'Your account is currently restricted from reposting.' });
    return;
  }

  const now = Date.now();
  const source = db
    .prepare(
      `SELECT c.*, COALESCE(u.is_private, 0) AS author_is_private
       FROM chronicles c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = ? AND c.expires_at > ?`
    )
    .get(chronicleId, now) as
    | {
        id: number;
        user_id: number;
        caption: string;
        media_url: string;
        media_kind: 'image' | 'video';
        audio_url: string;
        audio_title: string;
        audio_artist: string;
        editor_meta: string;
        prompt_id: string;
        prompt_text: string;
        unlock_at: number | null;
        author_is_private: number;
        original_chronicle_id: number | null;
        original_author_id: number | null;
      }
    | undefined;

  if (!source) {
    res.status(404).json({ error: 'Chronicle not found or expired.' });
    return;
  }
  if (source.unlock_at && source.unlock_at > now && source.user_id !== viewerId) {
    res.status(403).json({ error: 'Cannot repost a locked Time-Capsule Chronicle.' });
    return;
  }

  const rawCaption = typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 200) : '';
  const rootChronicleId = source.original_chronicle_id || source.id;
  const rootAuthorId = source.original_author_id || source.user_id;
  const expiresAt = now + 24 * 60 * 60 * 1000;

  const insertRes = db
    .prepare(
      `INSERT INTO chronicles (
         user_id, caption, media_url, media_kind,
         audio_url, audio_title, audio_artist,
         editor_meta, audience, prompt_id, prompt_text,
         original_chronicle_id, original_author_id,
         expires_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'public', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      viewerId,
      rawCaption || source.caption || '',
      source.media_url || '',
      source.media_kind || 'image',
      source.audio_url || '',
      source.audio_title || '',
      source.audio_artist || '',
      source.editor_meta || '',
      source.prompt_id || '',
      source.prompt_text || '',
      rootChronicleId,
      rootAuthorId,
      expiresAt,
      now
    );

  const newChronicleId = Number(insertRes.lastInsertRowid);

  // Notify original creator via in-app + OneSignal push
  const notifyTargetId = rootAuthorId !== viewerId ? rootAuthorId : source.user_id;
  if (notifyTargetId !== viewerId && source.author_is_private === 0) {
    createAndPushNotification({
      recipientId: notifyTargetId,
      actorId: viewerId,
      type: 'share',
      title: `@${req.user!.username} reposted your Chronicle`,
      body: rawCaption
        ? `reposted your Chronicle: '${rawCaption.slice(0, 120)}'`
        : 'reposted your Chronicle',
      targetUrl: '/',
    });
  }

  res.status(201).json({ ok: true, chronicleId: newChronicleId, expiresAt });
});

// GET /api/users/:username/reposts — list reposted posts on a member's profile
router.get('/users/:username/reposts', requireAuth, (req: AuthedRequest, res) => {
  const username = String(req.params.username || '').trim().toLowerCase();
  const db = getDb();
  const targetUser = db
    .prepare('SELECT id, username, display_name, avatar_url, is_banned, is_private FROM users WHERE LOWER(username) = ?')
    .get(username) as
    | {
        id: number;
        username: string;
        display_name: string;
        avatar_url: string;
        is_banned: number;
        is_private: number;
      }
    | undefined;
  if (!targetUser || targetUser.is_banned === 1) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const viewerId = req.user!.id;
  const canView =
    viewerId === targetUser.id ||
    targetUser.is_private !== 1 ||
    Boolean(
      db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(viewerId, targetUser.id)
    );
  if (!canView) {
    res.json({ posts: [] });
    return;
  }

  const rows = db
    .prepare(
      `
      SELECT p.id, p.user_id, p.post_type, p.caption, p.media_url, p.media_kind, p.media_gallery, p.location, p.is_pinned,
             p.audio_url, p.audio_title, p.audio_artist, p.audio_cover, p.audio_start_sec, p.audio_duration_sec,
             p.is_archived, p.hide_likes, p.hide_shares, p.comments_disabled, p.allow_reuse, p.fit_mode,
             p.is_views_public, p.prompt_text, p.poll_question, p.poll_option_a, p.poll_option_b,
             p.shares_count, p.created_at,
             r.created_at AS reposted_at,
             COALESCE(r.note, '') AS repost_note,
             u.username, u.display_name, u.avatar_url, u.has_badge,
             (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
             (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
             EXISTS(SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS is_liked,
             EXISTS(SELECT 1 FROM saved_posts sp WHERE sp.post_id = p.id AND sp.user_id = ?) AS is_saved,
             EXISTS(SELECT 1 FROM follow_requests fr WHERE fr.requester_id = ? AND fr.target_id = p.user_id) AS is_follow_requested,
             EXISTS(SELECT 1 FROM nantags n WHERE n.follower_id = ? AND n.following_id = p.user_id) AS is_nantagged
      FROM reposts r
      JOIN posts p ON p.id = r.post_id
      JOIN users u ON u.id = p.user_id
      WHERE r.user_id = ?
        AND u.is_banned = 0
        AND COALESCE(p.is_archived, 0) = 0
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = p.user_id)
             OR (b.blocker_id = p.user_id AND b.blocked_id = ?)
        )
      ORDER BY r.created_at DESC
      LIMIT 60
      `
    )
    .all(viewerId, viewerId, viewerId, viewerId, targetUser.id, viewerId, viewerId) as Array<
    Parameters<typeof hydratePost>[0] & { reposted_at: number; repost_note: string }
  >;

  res.json({
    posts: rows.map((row) => ({
      ...hydratePost(row, viewerId),
      repostedBy: {
        id: targetUser.id,
        username: targetUser.username,
        displayName: targetUser.display_name,
        avatarUrl: targetUser.avatar_url,
        repostedAt: row.reposted_at,
        note: row.repost_note || '',
      },
    })),
  });
});

// GET /api/users/:username/highlights — Chronicle highlights for a profile
router.get('/users/:username/highlights', requireAuth, (req: AuthedRequest, res) => {
  const username = String(req.params.username || '').trim().toLowerCase();
  const db = getDb();
  const target = db
    .prepare('SELECT id, is_banned, is_private FROM users WHERE LOWER(username) = ?')
    .get(username) as { id: number; is_banned: number; is_private: number } | undefined;
  if (!target || target.is_banned === 1) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const viewerId = req.user!.id;
  const canView =
    viewerId === target.id ||
    target.is_private !== 1 ||
    Boolean(
      db.prepare('SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?').get(viewerId, target.id)
    );
  if (!canView) {
    res.json({ highlights: [] });
    return;
  }

  const highlightRows = db
    .prepare(
      'SELECT id, title, cover_url, created_at FROM chronicle_highlights WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
    )
    .all(target.id) as Array<{ id: number; title: string; cover_url: string; created_at: number }>;

  const itemStmt = db.prepare(`
    SELECT c.id, c.caption, c.media_url, c.media_kind, c.audio_url, c.audio_title, c.audio_artist,
           c.editor_meta, c.audience, c.expires_at, c.created_at,
           (SELECT COUNT(*) FROM chronicle_reactions cr WHERE cr.chronicle_id = c.id) AS reactions_count,
           (SELECT COUNT(*) FROM chronicle_comments cc WHERE cc.chronicle_id = c.id) AS comments_count
    FROM chronicle_highlight_items hi
    JOIN chronicles c ON c.id = hi.chronicle_id
    WHERE hi.highlight_id = ?
    ORDER BY hi.position ASC, c.created_at ASC
  `);

  const highlights = highlightRows.map((h) => {
    const rawItems = itemStmt.all(h.id) as Array<{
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
    return {
      id: h.id,
      title: h.title,
      coverUrl: h.cover_url || rawItems[0]?.media_url || '',
      createdAt: h.created_at,
      items: rawItems.map((r) => {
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
          reactionsCount: r.reactions_count,
          commentsCount: r.comments_count,
        };
      }),
    };
  });

  res.json({ highlights });
});

// POST /api/highlights — create a Chronicle highlight from own archive items
router.post('/highlights', requireAuth, (req: AuthedRequest, res) => {
  const parsed = highlightCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid highlight details.' });
    return;
  }
  const db = getDb();
  const viewerId = req.user!.id;
  const uniqueIds = Array.from(new Set(parsed.data.chronicleIds));

  const validChronicles = uniqueIds
    .map((cid) =>
      db
        .prepare('SELECT id, media_url FROM chronicles WHERE id = ? AND user_id = ?')
        .get(cid, viewerId) as { id: number; media_url: string } | undefined
    )
    .filter((c): c is { id: number; media_url: string } => Boolean(c));

  if (validChronicles.length === 0) {
    res.status(400).json({ error: 'Select at least one of your Chronicles.' });
    return;
  }

  const now = Date.now();
  const coverUrl = validChronicles[0].media_url;
  const insert = db
    .prepare('INSERT INTO chronicle_highlights (user_id, title, cover_url, created_at) VALUES (?, ?, ?, ?)')
    .run(viewerId, parsed.data.title, coverUrl, now);
  const highlightId = Number(insert.lastInsertRowid);

  const linkStmt = db.prepare(
    'INSERT OR IGNORE INTO chronicle_highlight_items (highlight_id, chronicle_id, position) VALUES (?, ?, ?)'
  );
  validChronicles.forEach((c, idx) => linkStmt.run(highlightId, c.id, idx));

  res.status(201).json({
    id: highlightId,
    title: parsed.data.title,
    coverUrl,
    createdAt: now,
    count: validChronicles.length,
  });
});

// DELETE /api/highlights/:id — delete own Chronicle highlight
router.delete('/highlights/:id', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid highlight ID.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id FROM chronicle_highlights WHERE id = ?')
    .get(id) as { id: number; user_id: number } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Highlight not found.' });
    return;
  }
  if (row.user_id !== req.user!.id) {
    res.status(403).json({ error: 'You can only delete your own highlights.' });
    return;
  }
  db.prepare('DELETE FROM chronicle_highlights WHERE id = ?').run(id);
  res.json({ ok: true });
});

// GET /api/lists/:listType — Inner Circle, Restricted, Favorites, or Muted accounts
router.get('/lists/:listType', requireAuth, (req: AuthedRequest, res) => {
  const parsedType = listTypeSchema.safeParse(req.params.listType);
  if (!parsedType.success) {
    res.status(400).json({ error: 'Invalid list type.' });
    return;
  }
  const db = getDb();
  const rows = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge
      FROM user_lists ul
      JOIN users u ON u.id = ul.target_id
      WHERE ul.user_id = ? AND ul.list_type = ? AND u.is_banned = 0
      ORDER BY ul.created_at DESC
      `
    )
    .all(req.user!.id, parsedType.data) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
  }>;

  res.json({
    users: rows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      hasBadge: u.has_badge === 1,
    })),
  });
});

// POST /api/lists/:listType/:targetId — add user to list
router.post('/lists/:listType/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const parsedType = listTypeSchema.safeParse(req.params.listType);
  const targetId = Number(req.params.targetId);
  if (!parsedType.success || !Number.isInteger(targetId) || targetId <= 0 || targetId === req.user!.id) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE id = ? AND is_banned = 0').get(targetId);
  if (!exists) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }
  db.prepare(
    'INSERT OR IGNORE INTO user_lists (user_id, target_id, list_type, created_at) VALUES (?, ?, ?, ?)'
  ).run(req.user!.id, targetId, parsedType.data, Date.now());
  res.json({ ok: true });
});

// DELETE /api/lists/:listType/:targetId — remove user from list
router.delete('/lists/:listType/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const parsedType = listTypeSchema.safeParse(req.params.listType);
  const targetId = Number(req.params.targetId);
  if (!parsedType.success || !Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM user_lists WHERE user_id = ? AND target_id = ? AND list_type = ?').run(
    req.user!.id,
    targetId,
    parsedType.data
  );
  res.json({ ok: true });
});

// GET /api/settings/preferences
router.get('/settings/preferences', requireAuth, (req: AuthedRequest, res) => {
  res.json({ preferences: readUserPreferences(req.user!.id) });
});

// PATCH /api/settings/preferences
router.patch('/settings/preferences', requireAuth, (req: AuthedRequest, res) => {
  const parsed = preferencesPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preference value.' });
    return;
  }
  const db = getDb();
  const current = readUserPreferences(req.user!.id);
  const merged = { ...current, ...parsed.data };
  db.prepare(`
    INSERT INTO user_settings (user_id, json_data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET json_data = excluded.json_data, updated_at = excluded.updated_at
  `).run(req.user!.id, JSON.stringify(merged), Date.now());

  res.json({ preferences: merged });
});

// GET /api/settings/activity-summary
router.get('/settings/activity-summary', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const uid = req.user!.id;
  const count = (sql: string, ...args: number[]) =>
    (db.prepare(sql).get(...args) as { c: number }).c;

  const userRow = db
    .prepare('SELECT is_verified, has_badge, role, is_banned FROM users WHERE id = ?')
    .get(uid) as { is_verified: number; has_badge: number; role: 'user' | 'admin'; is_banned: number };

  res.json({
    postsCount: count("SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND post_type = 'post'", uid),
    insightsCount: count("SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND post_type = 'insight'", uid),
    repostsCount: count('SELECT COUNT(*) AS c FROM reposts WHERE user_id = ?', uid),
    savedCount: count('SELECT COUNT(*) AS c FROM saved_posts WHERE user_id = ?', uid),
    echoesCount: count('SELECT COUNT(*) AS c FROM echoes WHERE user_id = ?', uid),
    likesGivenCount: count('SELECT COUNT(*) AS c FROM likes WHERE user_id = ?', uid),
    likesReceivedCount: count(
      'SELECT COUNT(*) AS c FROM likes l JOIN posts p ON p.id = l.post_id WHERE p.user_id = ?',
      uid
    ),
    commentsGivenCount: count('SELECT COUNT(*) AS c FROM comments WHERE user_id = ?', uid),
    commentsReceivedCount: count(
      'SELECT COUNT(*) AS c FROM comments c JOIN posts p ON p.id = c.post_id WHERE p.user_id = ?',
      uid
    ),
    chroniclesCount: count('SELECT COUNT(*) AS c FROM chronicles WHERE user_id = ?', uid),
    messagesCount: count('SELECT COUNT(*) AS c FROM messages WHERE sender_id = ? AND unsent_at IS NULL', uid),
    nantaggersCount: count('SELECT COUNT(*) AS c FROM nantags WHERE following_id = ?', uid),
    nantagCount: count('SELECT COUNT(*) AS c FROM nantags WHERE follower_id = ?', uid),
    highlightsCount: count('SELECT COUNT(*) AS c FROM chronicle_highlights WHERE user_id = ?', uid),
    lists: {
      inner_circle: count(
        "SELECT COUNT(*) AS c FROM user_lists WHERE user_id = ? AND list_type = 'inner_circle'",
        uid
      ),
      restricted: count(
        "SELECT COUNT(*) AS c FROM user_lists WHERE user_id = ? AND list_type = 'restricted'",
        uid
      ),
      favorite: count(
        "SELECT COUNT(*) AS c FROM user_lists WHERE user_id = ? AND list_type = 'favorite'",
        uid
      ),
      muted: count(
        "SELECT COUNT(*) AS c FROM user_lists WHERE user_id = ? AND list_type = 'muted'",
        uid
      ),
      blocked: count('SELECT COUNT(*) AS c FROM user_blocks WHERE blocker_id = ?', uid),
    },
    standing: {
      isVerified: userRow.is_verified === 1,
      hasBadge: userRow.has_badge === 1,
      role: userRow.role,
      status: userRow.is_banned === 1 ? 'Restricted' : 'In good standing',
    },
  });
});

// GET /api/echoes — Nanogram's built-in short thoughts feed with polls & replies
router.get('/echoes', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const rows = db
    .prepare(
      `
      SELECT e.id, e.body, e.topic, e.poll_option_a, e.poll_option_b, e.created_at, e.user_id,
             u.username, u.display_name, u.avatar_url, u.has_badge,
             (SELECT COUNT(*) FROM echo_likes el WHERE el.echo_id = e.id) AS likes_count,
             (SELECT COUNT(*) FROM echo_replies er WHERE er.echo_id = e.id) AS replies_count,
             EXISTS(SELECT 1 FROM echo_likes el WHERE el.echo_id = e.id AND el.user_id = ?) AS is_liked,
             (SELECT COUNT(*) FROM echo_poll_votes pv WHERE pv.echo_id = e.id AND pv.option_key = 'a') AS votes_a,
             (SELECT COUNT(*) FROM echo_poll_votes pv WHERE pv.echo_id = e.id AND pv.option_key = 'b') AS votes_b,
             (SELECT pv.option_key FROM echo_poll_votes pv WHERE pv.echo_id = e.id AND pv.user_id = ? LIMIT 1) AS my_vote
      FROM echoes e
      JOIN users u ON u.id = e.user_id
      WHERE u.is_banned = 0
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = e.user_id)
             OR (b.blocker_id = e.user_id AND b.blocked_id = ?)
        )
      ORDER BY e.created_at DESC
      LIMIT 60
      `
    )
    .all(viewerId, viewerId, viewerId, viewerId) as Array<{
    id: number;
    body: string;
    topic: string;
    poll_option_a: string;
    poll_option_b: string;
    created_at: number;
    user_id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    likes_count: number;
    replies_count: number;
    is_liked: number;
    votes_a: number;
    votes_b: number;
    my_vote: 'a' | 'b' | null;
  }>;

  res.json({
    echoes: rows.map((r) => ({
      id: r.id,
      body: r.body,
      topic: r.topic,
      likesCount: r.likes_count,
      repliesCount: r.replies_count,
      isLiked: r.is_liked === 1,
      canDelete: r.user_id === viewerId || req.user!.role === 'admin',
      poll:
        r.poll_option_a && r.poll_option_b
          ? {
              optionA: r.poll_option_a,
              optionB: r.poll_option_b,
              votesA: r.votes_a || 0,
              votesB: r.votes_b || 0,
              myVote: r.my_vote || null,
            }
          : null,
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

// POST /api/echoes
router.post('/echoes', requireAuth, (req: AuthedRequest, res) => {
  const parsed = echoCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Echo.' });
    return;
  }
  const optA = parsed.data.pollOptionA.trim();
  const optB = parsed.data.pollOptionB.trim();
  if ((optA && !optB) || (!optA && optB)) {
    res.status(400).json({ error: 'Fill in both poll options or leave them empty.' });
    return;
  }
  const hasPoll = Boolean(optA && optB);
  const db = getDb();
  const now = Date.now();
  const info = db
    .prepare('INSERT INTO echoes (user_id, body, topic, poll_option_a, poll_option_b, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user!.id, parsed.data.body, parsed.data.topic, hasPoll ? optA : '', hasPoll ? optB : '', now);

  res.status(201).json({
    echo: {
      id: Number(info.lastInsertRowid),
      body: parsed.data.body,
      topic: parsed.data.topic,
      likesCount: 0,
      repliesCount: 0,
      isLiked: false,
      canDelete: true,
      poll: hasPoll
        ? {
            optionA: optA,
            optionB: optB,
            votesA: 0,
            votesB: 0,
            myVote: null,
          }
        : null,
      createdAt: now,
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
      },
    },
  });
});

// POST /api/echoes/:id/vote — cast or switch vote on an Echo poll
router.post('/echoes/:id/vote', requireAuth, (req: AuthedRequest, res) => {
  const echoId = Number(req.params.id);
  const parsed = echoVoteSchema.safeParse(req.body);
  if (!Number.isInteger(echoId) || echoId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid poll vote.' });
    return;
  }
  const db = getDb();
  const echo = db
    .prepare('SELECT id, poll_option_a, poll_option_b FROM echoes WHERE id = ?')
    .get(echoId) as { id: number; poll_option_a: string; poll_option_b: string } | undefined;
  if (!echo || !echo.poll_option_a || !echo.poll_option_b) {
    res.status(404).json({ error: 'Poll not found on this Echo.' });
    return;
  }
  db.prepare(`
    INSERT INTO echo_poll_votes (echo_id, user_id, option_key, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(echo_id, user_id) DO UPDATE SET option_key = excluded.option_key, created_at = excluded.created_at
  `).run(echoId, req.user!.id, parsed.data.option, Date.now());

  const votesA = (
    db.prepare("SELECT COUNT(*) AS cnt FROM echo_poll_votes WHERE echo_id = ? AND option_key = 'a'").get(echoId) as {
      cnt: number;
    }
  ).cnt;
  const votesB = (
    db.prepare("SELECT COUNT(*) AS cnt FROM echo_poll_votes WHERE echo_id = ? AND option_key = 'b'").get(echoId) as {
      cnt: number;
    }
  ).cnt;

  res.json({
    poll: {
      optionA: echo.poll_option_a,
      optionB: echo.poll_option_b,
      votesA,
      votesB,
      myVote: parsed.data.option,
    },
  });
});

// GET /api/echoes/:id/replies — list replies for an Echo
router.get('/echoes/:id/replies', requireAuth, (req: AuthedRequest, res) => {
  const echoId = Number(req.params.id);
  if (!Number.isInteger(echoId) || echoId <= 0) {
    res.status(400).json({ error: 'Invalid Echo ID.' });
    return;
  }
  const db = getDb();
  const viewerId = req.user!.id;
  const rows = db
    .prepare(
      `
      SELECT er.id, er.echo_id, er.body, er.created_at, er.user_id,
             u.username, u.display_name, u.avatar_url, u.has_badge
      FROM echo_replies er
      JOIN users u ON u.id = er.user_id
      WHERE er.echo_id = ? AND u.is_banned = 0
      ORDER BY er.created_at ASC
      LIMIT 100
      `
    )
    .all(echoId) as Array<{
    id: number;
    echo_id: number;
    body: string;
    created_at: number;
    user_id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
  }>;

  res.json({
    replies: rows.map((r) => ({
      id: r.id,
      echoId: r.echo_id,
      body: r.body,
      canDelete: r.user_id === viewerId || req.user!.role === 'admin',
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

// POST /api/echoes/:id/replies — add a quick reply to an Echo
router.post('/echoes/:id/replies', requireAuth, (req: AuthedRequest, res) => {
  const echoId = Number(req.params.id);
  const parsed = echoReplyCreateSchema.safeParse(req.body);
  if (!Number.isInteger(echoId) || echoId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid Echo ID.' : parsed.error.issues[0]?.message || 'Invalid reply.' });
    return;
  }
  const db = getDb();
  const echo = db
    .prepare('SELECT id, user_id FROM echoes WHERE id = ?')
    .get(echoId) as { id: number; user_id: number } | undefined;
  if (!echo) {
    res.status(404).json({ error: 'Echo not found.' });
    return;
  }
  const now = Date.now();
  const info = db
    .prepare('INSERT INTO echo_replies (echo_id, user_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(echoId, req.user!.id, parsed.data.body, now);

  if (echo.user_id !== req.user!.id) {
    createAndPushNotification({
      recipientId: echo.user_id,
      actorId: req.user!.id,
      type: 'comment',
      title: `${req.user!.display_name} replied to your Echo`,
      body: parsed.data.body.slice(0, 90),
      targetUrl: '/echoes',
      postId: null,
    });
  }

  const repliesCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM echo_replies WHERE echo_id = ?').get(echoId) as { cnt: number }
  ).cnt;

  res.status(201).json({
    repliesCount,
    reply: {
      id: Number(info.lastInsertRowid),
      echoId,
      body: parsed.data.body,
      canDelete: true,
      createdAt: now,
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
      },
    },
  });
});

// DELETE /api/echoes/:id/replies/:replyId — delete own reply
router.delete('/echoes/:id/replies/:replyId', requireAuth, (req: AuthedRequest, res) => {
  const echoId = Number(req.params.id);
  const replyId = Number(req.params.replyId);
  if (!Number.isInteger(echoId) || echoId <= 0 || !Number.isInteger(replyId) || replyId <= 0) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id FROM echo_replies WHERE id = ? AND echo_id = ?')
    .get(replyId, echoId) as { id: number; user_id: number } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Reply not found.' });
    return;
  }
  if (row.user_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'You cannot delete this reply.' });
    return;
  }
  db.prepare('DELETE FROM echo_replies WHERE id = ?').run(replyId);
  const repliesCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM echo_replies WHERE echo_id = ?').get(echoId) as { cnt: number }
  ).cnt;
  res.json({ ok: true, repliesCount });
});

// POST /api/echoes/:id/like
router.post('/echoes/:id/like', requireAuth, (req: AuthedRequest, res) => {
  const echoId = Number(req.params.id);
  if (!Number.isInteger(echoId) || echoId <= 0) {
    res.status(400).json({ error: 'Invalid Echo ID.' });
    return;
  }
  const db = getDb();
  const exists = db.prepare('SELECT id FROM echoes WHERE id = ?').get(echoId);
  if (!exists) {
    res.status(404).json({ error: 'Echo not found.' });
    return;
  }
  const viewerId = req.user!.id;
  const liked = db
    .prepare('SELECT 1 FROM echo_likes WHERE user_id = ? AND echo_id = ?')
    .get(viewerId, echoId);
  let isLiked = false;
  if (liked) {
    db.prepare('DELETE FROM echo_likes WHERE user_id = ? AND echo_id = ?').run(viewerId, echoId);
  } else {
    db.prepare('INSERT INTO echo_likes (user_id, echo_id, created_at) VALUES (?, ?, ?)').run(
      viewerId,
      echoId,
      Date.now()
    );
    isLiked = true;
  }
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM echo_likes WHERE echo_id = ?')
    .get(echoId) as { cnt: number };
  res.json({ isLiked, likesCount: countRow.cnt });
});

// DELETE /api/echoes/:id
router.delete('/echoes/:id', requireAuth, (req: AuthedRequest, res) => {
  const echoId = Number(req.params.id);
  if (!Number.isInteger(echoId) || echoId <= 0) {
    res.status(400).json({ error: 'Invalid Echo ID.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id FROM echoes WHERE id = ?')
    .get(echoId) as { id: number; user_id: number } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Echo not found.' });
    return;
  }
  if (row.user_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'You cannot delete this Echo.' });
    return;
  }
  db.prepare('DELETE FROM echoes WHERE id = ?').run(echoId);
  res.json({ ok: true });
});

// =========================================================================
// Pulse Rooms — Creator Broadcast Channels (Nanogram original)
// =========================================================================

function sanitizePulseAvatarUrl(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/api/media/') ||
    /^https?:\/\//i.test(trimmed)
  ) {
    return trimmed.slice(0, 500);
  }
  return '';
}

const pulseRoomCreateSchema = z.object({
  title: z.string().trim().min(2, 'Enter a Pulse Room name.').max(60),
  description: z.string().trim().max(200).optional().default(''),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#2563eb'),
  avatarUrl: z.string().trim().max(500).optional().default(''),
});

const pulseRoomPatchSchema = z.object({
  title: z.string().trim().min(2, 'Enter a Pulse Room name.').max(60).optional(),
  description: z.string().trim().max(200).optional(),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  avatarUrl: z.string().trim().max(500).optional(),
});

const pulseRoomMessageSchema = z
  .object({
    body: z.string().trim().max(600).optional().default(''),
    mediaUrl: z.string().trim().max(500).optional().default(''),
    mediaKind: z.enum(['', 'image', 'video']).optional().default(''),
  })
  .refine((d) => Boolean(d.body || d.mediaUrl), {
    message: 'Write an update or attach a photo or video.',
  });

const pulseRoomReactSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

// GET /api/pulse-rooms
router.get('/pulse-rooms', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const rows = db.prepare(`
    SELECT
      r.id, r.creator_id, r.title, r.description, r.theme_color, r.avatar_url AS room_avatar_url, r.pinned_message_id, r.created_at,
      u.username, u.display_name, u.avatar_url, u.has_badge,
      (SELECT COUNT(*) FROM pulse_room_members m WHERE m.room_id = r.id) AS members_count,
      (SELECT COUNT(*) FROM pulse_room_messages pm WHERE pm.room_id = r.id) AS messages_count,
      EXISTS(SELECT 1 FROM pulse_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS is_member,
      (SELECT pm.body FROM pulse_room_messages pm WHERE pm.room_id = r.id ORDER BY pm.created_at DESC LIMIT 1) AS last_message_body,
      (SELECT pm.media_kind FROM pulse_room_messages pm WHERE pm.room_id = r.id ORDER BY pm.created_at DESC LIMIT 1) AS last_message_media_kind,
      (SELECT pm.created_at FROM pulse_room_messages pm WHERE pm.room_id = r.id ORDER BY pm.created_at DESC LIMIT 1) AS last_message_at
    FROM pulse_rooms r
    JOIN users u ON u.id = r.creator_id
    WHERE u.is_banned = 0
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = r.creator_id)
           OR (b.blocker_id = r.creator_id AND b.blocked_id = ?)
      )
    ORDER BY is_member DESC, COALESCE(last_message_at, r.created_at) DESC
    LIMIT 60
  `).all(viewerId, viewerId, viewerId) as Array<{
    id: number;
    creator_id: number;
    title: string;
    description: string;
    theme_color: string;
    room_avatar_url: string;
    pinned_message_id: number | null;
    created_at: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    members_count: number;
    messages_count: number;
    is_member: number;
    last_message_body: string | null;
    last_message_media_kind: string | null;
    last_message_at: number | null;
  }>;

  res.json({
    rooms: rows.map((r) => ({
      id: r.id,
      creatorId: r.creator_id,
      title: r.title,
      description: r.description,
      themeColor: r.theme_color,
      avatarUrl: r.room_avatar_url || '',
      pinnedMessageId: r.pinned_message_id ?? null,
      membersCount: r.members_count,
      messagesCount: r.messages_count,
      isMember: r.is_member === 1 || r.creator_id === viewerId,
      isCreator: r.creator_id === viewerId,
      createdAt: r.created_at,
      lastMessageBody:
        r.last_message_body ||
        (r.last_message_media_kind === 'video'
          ? 'Shared a video'
          : r.last_message_media_kind === 'image'
            ? 'Shared a photo'
            : null),
      lastMessageAt: r.last_message_at,
      creator: {
        id: r.creator_id,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        hasBadge: r.has_badge === 1,
      },
    })),
  });
});

// POST /api/pulse-rooms
router.post('/pulse-rooms', requireAuth, (req: AuthedRequest, res) => {
  const parsed = pulseRoomCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Pulse Room details.' });
    return;
  }
  const db = getDb();
  const now = Date.now();
  const avatarUrl = sanitizePulseAvatarUrl(parsed.data.avatarUrl);
  const info = db
    .prepare(
      'INSERT INTO pulse_rooms (creator_id, title, description, theme_color, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(req.user!.id, parsed.data.title, parsed.data.description, parsed.data.themeColor, avatarUrl, now);
  const roomId = Number(info.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO pulse_room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(
    roomId,
    req.user!.id,
    now
  );

  res.status(201).json({
    room: {
      id: roomId,
      creatorId: req.user!.id,
      title: parsed.data.title,
      description: parsed.data.description,
      themeColor: parsed.data.themeColor,
      avatarUrl,
      pinnedMessageId: null,
      membersCount: 1,
      isMember: true,
      isCreator: true,
      createdAt: now,
      lastMessageBody: null,
      lastMessageAt: null,
      creator: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
      },
    },
  });
});

// POST /api/pulse-rooms/:id/join
router.post('/pulse-rooms/:id/join', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId <= 0) {
    res.status(400).json({ error: 'Invalid Pulse Room ID.' });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  if (room.creator_id === req.user!.id) {
    const membersCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM pulse_room_members WHERE room_id = ?').get(roomId) as { cnt: number }
    ).cnt;
    res.json({ isMember: true, membersCount });
    return;
  }

  const existing = db
    .prepare('SELECT 1 FROM pulse_room_members WHERE room_id = ? AND user_id = ?')
    .get(roomId, req.user!.id);
  let isMember = false;
  if (existing) {
    db.prepare('DELETE FROM pulse_room_members WHERE room_id = ? AND user_id = ?').run(roomId, req.user!.id);
  } else {
    db.prepare('INSERT INTO pulse_room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(
      roomId,
      req.user!.id,
      Date.now()
    );
    isMember = true;
  }
  const membersCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM pulse_room_members WHERE room_id = ?').get(roomId) as { cnt: number }
  ).cnt;
  res.json({ isMember, membersCount });
});

// GET /api/pulse-rooms/:id/messages
router.get('/pulse-rooms/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId <= 0) {
    res.status(400).json({ error: 'Invalid Pulse Room ID.' });
    return;
  }
  const db = getDb();
  const viewerId = req.user!.id;
  const room = db.prepare(`
    SELECT r.id, r.creator_id, r.title, r.description, r.theme_color, r.avatar_url AS room_avatar_url, r.pinned_message_id, r.created_at,
           u.username, u.display_name, u.avatar_url, u.has_badge,
           (SELECT COUNT(*) FROM pulse_room_members m WHERE m.room_id = r.id) AS members_count,
           EXISTS(SELECT 1 FROM pulse_room_members m WHERE m.room_id = r.id AND m.user_id = ?) AS is_member
    FROM pulse_rooms r
    JOIN users u ON u.id = r.creator_id
    WHERE r.id = ? AND u.is_banned = 0
  `).get(viewerId, roomId) as
    | {
        id: number;
        creator_id: number;
        title: string;
        description: string;
        theme_color: string;
        room_avatar_url: string;
        pinned_message_id: number | null;
        created_at: number;
        username: string;
        display_name: string;
        avatar_url: string;
        has_badge: number;
        members_count: number;
        is_member: number;
      }
    | undefined;

  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }

  const rows = db.prepare(`
    SELECT pm.id, pm.room_id, pm.author_id, pm.body, pm.media_url, pm.media_kind, pm.created_at,
           u.username, u.display_name, u.avatar_url, u.has_badge
    FROM pulse_room_messages pm
    JOIN users u ON u.id = pm.author_id
    WHERE pm.room_id = ?
    ORDER BY pm.created_at ASC
    LIMIT 120
  `).all(roomId) as Array<{
    id: number;
    room_id: number;
    author_id: number;
    body: string;
    media_url: string;
    media_kind: 'image' | 'video' | '';
    created_at: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
  }>;

  const reactionRows = rows.length > 0
    ? db.prepare(`
        SELECT message_id, user_id, emoji, COUNT(*) OVER (PARTITION BY message_id, emoji) AS reaction_count
        FROM pulse_room_reactions
        WHERE message_id IN (${rows.map(() => '?').join(',')})
      `).all(...rows.map((r) => r.id)) as Array<{
        message_id: number;
        user_id: number;
        emoji: string;
        reaction_count: number;
      }>
    : [];

  res.json({
    room: {
      id: room.id,
      creatorId: room.creator_id,
      title: room.title,
      description: room.description,
      themeColor: room.theme_color,
      avatarUrl: room.room_avatar_url || '',
      pinnedMessageId: room.pinned_message_id ?? null,
      membersCount: room.members_count,
      isMember: room.is_member === 1 || room.creator_id === viewerId,
      isCreator: room.creator_id === viewerId,
      createdAt: room.created_at,
      creator: {
        id: room.creator_id,
        username: room.username,
        displayName: room.display_name,
        avatarUrl: room.avatar_url,
        hasBadge: room.has_badge === 1,
      },
    },
    messages: rows.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      body: r.body,
      mediaUrl: r.media_url,
      mediaKind: r.media_kind,
      createdAt: r.created_at,
      reactions: reactionRows
        .filter((rx) => rx.message_id === r.id)
        .reduce<Array<{ emoji: string; count: number; reactedByMe: boolean }>>((acc, rx) => {
          const hit = acc.find((item) => item.emoji === rx.emoji);
          if (hit) {
            hit.reactedByMe ||= rx.user_id === viewerId;
          } else {
            acc.push({ emoji: rx.emoji, count: rx.reaction_count, reactedByMe: rx.user_id === viewerId });
          }
          return acc;
        }, []),
      author: {
        id: r.author_id,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        hasBadge: r.has_badge === 1,
      },
    })),
  });
});

// PATCH /api/pulse-rooms/:id — creator updates room info or accent color
router.patch('/pulse-rooms/:id', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  const parsed = pulseRoomPatchSchema.safeParse(req.body);
  if (!Number.isInteger(roomId) || roomId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid Pulse Room ID.' : parsed.error.issues[0]?.message });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id, title, description, theme_color, avatar_url, created_at FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number; title: string; description: string; theme_color: string; avatar_url: string; created_at: number }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  if (room.creator_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Only the creator can edit this Pulse Room.' });
    return;
  }
  const nextTitle = parsed.data.title ?? room.title;
  const nextDesc = parsed.data.description ?? room.description;
  const nextColor = parsed.data.themeColor ?? room.theme_color;
  const nextAvatar =
    parsed.data.avatarUrl !== undefined
      ? sanitizePulseAvatarUrl(parsed.data.avatarUrl)
      : room.avatar_url || '';
  db.prepare('UPDATE pulse_rooms SET title = ?, description = ?, theme_color = ?, avatar_url = ? WHERE id = ?').run(
    nextTitle,
    nextDesc,
    nextColor,
    nextAvatar,
    roomId
  );
  res.json({
    room: {
      title: nextTitle,
      description: nextDesc,
      themeColor: nextColor,
      avatarUrl: nextAvatar,
    },
  });
});

// POST /api/pulse-rooms/:id/pin — creator pins or unpins a broadcast message
router.post('/pulse-rooms/:id/pin', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  const rawMsgId = req.body?.messageId;
  const messageId = rawMsgId === null || rawMsgId === 0 || rawMsgId === '' ? null : Number(rawMsgId);
  if (!Number.isInteger(roomId) || roomId <= 0 || (messageId !== null && (!Number.isInteger(messageId) || messageId <= 0))) {
    res.status(400).json({ error: 'Invalid pin request.' });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  if (room.creator_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Only the creator can pin broadcasts.' });
    return;
  }
  if (messageId !== null) {
    const exists = db.prepare('SELECT id FROM pulse_room_messages WHERE id = ? AND room_id = ?').get(messageId, roomId);
    if (!exists) {
      res.status(404).json({ error: 'Broadcast not found in this room.' });
      return;
    }
  }
  db.prepare('UPDATE pulse_rooms SET pinned_message_id = ? WHERE id = ?').run(messageId, roomId);
  res.json({ ok: true, pinnedMessageId: messageId });
});

// GET /api/pulse-rooms/:id/members — list subscribers in a Pulse Room
router.get('/pulse-rooms/:id/members', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId <= 0) {
    res.status(400).json({ error: 'Invalid Pulse Room ID.' });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, m.joined_at
    FROM pulse_room_members m
    JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ? AND u.is_banned = 0
    ORDER BY (u.id = ?) DESC, m.joined_at DESC
    LIMIT 100
  `).all(roomId, room.creator_id) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    joined_at: number;
  }>;
  res.json({
    members: rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      isCreator: r.id === room.creator_id,
      joinedAt: r.joined_at,
    })),
  });
});

// POST /api/pulse-rooms/:id/messages — creator broadcasts update (text and/or media) to members
router.post('/pulse-rooms/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  const parsed = pulseRoomMessageSchema.safeParse(req.body);
  if (!Number.isInteger(roomId) || roomId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? 'Invalid room ID.' : parsed.error.issues[0]?.message });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id, title FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number; title: string }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  if (room.creator_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the Pulse Room creator can broadcast updates.' });
    return;
  }

  const safeMediaUrl =
    parsed.data.mediaUrl &&
    (parsed.data.mediaUrl.startsWith('/uploads/') ||
      parsed.data.mediaUrl.startsWith('/api/') ||
      /^https?:\/\//i.test(parsed.data.mediaUrl))
      ? parsed.data.mediaUrl
      : '';
  const safeMediaKind = safeMediaUrl && (parsed.data.mediaKind === 'image' || parsed.data.mediaKind === 'video')
    ? parsed.data.mediaKind
    : '';
  const body = parsed.data.body || '';
  if (!body && !safeMediaUrl) {
    res.status(400).json({ error: 'Write an update or attach a valid photo or video.' });
    return;
  }

  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO pulse_room_messages (room_id, author_id, body, media_url, media_kind, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(roomId, req.user!.id, body, safeMediaUrl, safeMediaKind, now);

  const members = db
    .prepare('SELECT user_id FROM pulse_room_members WHERE room_id = ? AND user_id != ? LIMIT 100')
    .all(roomId, req.user!.id) as Array<{ user_id: number }>;
  const previewBody = body || (safeMediaKind === 'video' ? 'Shared a video' : 'Shared a photo');
  for (const m of members) {
    createAndPushNotification({
      recipientId: m.user_id,
      actorId: req.user!.id,
      type: 'message',
      title: `${room.title} · @${req.user!.username}`,
      body: previewBody.slice(0, 120),
      targetUrl: `/messages?room=${roomId}`,
    });
  }

  res.status(201).json({
    message: {
      id: Number(info.lastInsertRowid),
      roomId,
      body,
      mediaUrl: safeMediaUrl,
      mediaKind: safeMediaKind,
      createdAt: now,
      reactions: [],
      author: {
        id: req.user!.id,
        username: req.user!.username,
        displayName: req.user!.display_name,
        avatarUrl: req.user!.avatar_url,
        hasBadge: req.user!.has_badge === 1,
      },
    },
  });
});

// DELETE /api/pulse-rooms/:id/messages/:msgId — creator deletes a broadcast
router.delete('/pulse-rooms/:id/messages/:msgId', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  const msgId = Number(req.params.msgId);
  if (!Number.isInteger(roomId) || roomId <= 0 || !Number.isInteger(msgId) || msgId <= 0) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  if (room.creator_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Only the creator can delete broadcasts.' });
    return;
  }
  db.prepare('DELETE FROM pulse_room_messages WHERE id = ? AND room_id = ?').run(msgId, roomId);
  db.prepare('UPDATE pulse_rooms SET pinned_message_id = NULL WHERE id = ? AND pinned_message_id = ?').run(roomId, msgId);
  res.json({ ok: true });
});

// POST /api/pulse-rooms/messages/:msgId/react
router.post('/pulse-rooms/messages/:msgId/react', requireAuth, (req: AuthedRequest, res) => {
  const msgId = Number(req.params.msgId);
  const parsed = pulseRoomReactSchema.safeParse(req.body);
  if (!Number.isInteger(msgId) || msgId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid reaction.' });
    return;
  }
  const db = getDb();
  const msg = db.prepare('SELECT id FROM pulse_room_messages WHERE id = ?').get(msgId);
  if (!msg) {
    res.status(404).json({ error: 'Broadcast message not found.' });
    return;
  }
  const existing = db
    .prepare('SELECT emoji FROM pulse_room_reactions WHERE message_id = ? AND user_id = ?')
    .get(msgId, req.user!.id) as { emoji: string } | undefined;
  let emoji: string | null = parsed.data.emoji;
  if (existing?.emoji === emoji) {
    db.prepare('DELETE FROM pulse_room_reactions WHERE message_id = ? AND user_id = ?').run(msgId, req.user!.id);
    emoji = null;
  } else {
    db.prepare(`
      INSERT INTO pulse_room_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
    `).run(msgId, req.user!.id, emoji, Date.now());
  }
  res.json({ emoji });
});

// DELETE /api/pulse-rooms/:id
router.delete('/pulse-rooms/:id', requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId <= 0) {
    res.status(400).json({ error: 'Invalid Pulse Room ID.' });
    return;
  }
  const db = getDb();
  const room = db.prepare('SELECT id, creator_id FROM pulse_rooms WHERE id = ?').get(roomId) as
    | { id: number; creator_id: number }
    | undefined;
  if (!room) {
    res.status(404).json({ error: 'Pulse Room not found.' });
    return;
  }
  if (room.creator_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Only the creator can close this Pulse Room.' });
    return;
  }
  db.prepare('DELETE FROM pulse_rooms WHERE id = ?').run(roomId);
  res.json({ ok: true });
});

export default router;
