import type Database from 'better-sqlite3';

export function extractHashtags(caption: string): string[] {
  return [...new Set(Array.from(caption.matchAll(/#([\p{L}\p{N}_]{1,30})/gu), (match) => match[1].toLowerCase()))];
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
