import type Database from 'better-sqlite3';
import { createAndPushNotification } from './notifications.ts';

export interface PostTagDto {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  x: number;
  y: number;
}

export function extractHashtags(caption: string): string[] {
  return [...new Set(Array.from(caption.matchAll(/#([\p{L}\p{N}_]{1,30})/gu), (match) => match[1].toLowerCase()))];
}

export function extractMentions(text: string): string[] {
  if (!text) return [];
  return [
    ...new Set(
      Array.from(text.matchAll(/(?:^|[\s(])@([a-zA-Z0-9._]{2,30})/g), (match) =>
        match[1].toLowerCase().replace(/\.+$/, '')
      ).filter((name) => name.length >= 2)
    ),
  ].slice(0, 15);
}

export function syncPostHashtags(db: Database.Database, postId: number, caption: string): void {
  db.prepare('DELETE FROM post_hashtags WHERE post_id = ?').run(postId);
  const insertHashtag = db.prepare('INSERT OR IGNORE INTO hashtags (tag) VALUES (?)');
  const findHashtag = db.prepare('SELECT id FROM hashtags WHERE tag = ?');
  const linkHashtag = db.prepare('INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)');

  for (const tag of extractHashtags(caption)) {
    insertHashtag.run(tag);
    const row = findHashtag.get(tag) as { id: number };
    linkHashtag.run(postId, row.id);
  }
}

export function getPostTags(db: Database.Database, postId: number): PostTagDto[] {
  const rows = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, pt.tag_x, pt.tag_y
      FROM post_tags pt
      JOIN users u ON u.id = pt.user_id
      WHERE pt.post_id = ? AND u.is_banned = 0 AND u.role = 'user'
      ORDER BY pt.created_at ASC
    `
    )
    .all(postId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    tag_x: number;
    tag_y: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    hasBadge: r.has_badge === 1,
    x: Number(r.tag_x) || 0.5,
    y: Number(r.tag_y) || 0.5,
  }));
}

export function syncPostTags(
  db: Database.Database,
  postId: number,
  rawTags: unknown,
  actor: { id: number; username: string },
  postType: 'post' | 'insight',
  notifyNew = true
): PostTagDto[] {
  if (!Array.isArray(rawTags)) return getPostTags(db, postId);

  const previousRows = db
    .prepare('SELECT user_id FROM post_tags WHERE post_id = ?')
    .all(postId) as Array<{ user_id: number }>;
  const previousIds = new Set(previousRows.map((r) => r.user_id));

  const cleaned: Array<{ userId: number; x: number; y: number }> = [];
  const seen = new Set<number>();

  for (const item of rawTags.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { userId?: unknown; id?: unknown; x?: unknown; y?: unknown };
    const candidateId = Number(obj.userId ?? obj.id);
    if (!Number.isInteger(candidateId) || candidateId <= 0 || seen.has(candidateId)) continue;

    const target = db
      .prepare("SELECT id, role, is_banned FROM users WHERE id = ? AND role = 'user' AND is_banned = 0")
      .get(candidateId) as { id: number } | undefined;
    if (!target) continue;

    const blocked = db
      .prepare(
        `SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
      )
      .get(actor.id, candidateId, candidateId, actor.id);
    if (blocked) continue;

    const rawX = Number(obj.x);
    const rawY = Number(obj.y);
    const x = Number.isFinite(rawX) ? Math.min(0.96, Math.max(0.04, rawX)) : 0.5;
    const y = Number.isFinite(rawY) ? Math.min(0.96, Math.max(0.04, rawY)) : 0.5;
    seen.add(candidateId);
    cleaned.push({ userId: candidateId, x, y });
  }

  db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(postId);
  const insertTag = db.prepare(
    'INSERT OR IGNORE INTO post_tags (post_id, user_id, tag_x, tag_y, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const now = Date.now();
  for (const tag of cleaned) {
    insertTag.run(postId, tag.userId, tag.x, tag.y, now);
    if (notifyNew && !previousIds.has(tag.userId) && tag.userId !== actor.id) {
      createAndPushNotification({
        recipientId: tag.userId,
        actorId: actor.id,
        type: 'nantag',
        title: `@${actor.username} tagged you in a ${postType === 'insight' ? 'Insight' : 'post'}`,
        body: 'Tap to view the tagged post.',
        targetUrl: `/post/${postId}`,
        postId,
      });
    }
  }

  return getPostTags(db, postId);
}

export function notifyMentionedUsers(
  db: Database.Database,
  usernames: string[],
  actor: { id: number; username: string },
  options: {
    contextLabel: string;
    bodyPreview?: string;
    targetUrl: string;
    postId?: number;
    excludeUserIds?: number[];
  }
): void {
  const unique = [...new Set(usernames.map((u) => u.trim().toLowerCase()).filter(Boolean))].slice(0, 15);
  if (unique.length === 0) return;

  const excluded = new Set(options.excludeUserIds || []);
  excluded.add(actor.id);

  const findUser = db.prepare(
    "SELECT id FROM users WHERE LOWER(username) = ? AND role = 'user' AND is_banned = 0 LIMIT 1"
  );
  const checkBlocked = db.prepare(
    'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
  );

  for (const uname of unique) {
    const row = findUser.get(uname) as { id: number } | undefined;
    if (!row || excluded.has(row.id)) continue;
    if (checkBlocked.get(actor.id, row.id, row.id, actor.id)) continue;
    excluded.add(row.id);

    createAndPushNotification({
      recipientId: row.id,
      actorId: actor.id,
      type: 'comment',
      title: `@${actor.username} mentioned you ${options.contextLabel}`,
      body: (options.bodyPreview || '').slice(0, 120),
      targetUrl: options.targetUrl,
      postId: options.postId,
    });
  }
}
