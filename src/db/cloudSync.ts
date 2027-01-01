import crypto from 'crypto';
import fs from 'fs';
import zlib from 'zlib';
import { eq } from 'drizzle-orm';
import { getDb } from '../../server/db.ts';
import { db as pgDb, isCloudSqlConfigured, pool as pgPool } from './index.ts';
import {
  chronicles as pgChronicles,
  messages as pgMessages,
  nanogramMediaBlobs,
  nanogramSnapshots,
  posts as pgPosts,
  users as pgUsers,
} from './schema.ts';

const SNAPSHOT_ID = 'nanogram-primary';
const MAX_DB_MEDIA_BYTES = 15 * 1024 * 1024; // 15MB safety limit per media blob

const SNAPSHOT_TABLES = [
  'users',
  'sessions',
  'nantags',
  'follow_requests',
  'follows',
  'user_blocks',
  'account_reports',
  'posts',
  'insights',
  'saved_posts',
  'hashtags',
  'post_hashtags',
  'post_tags',
  'likes',
  'comments',
  'comment_likes',
  'post_poll_votes',
  'post_feedback',
  'chronicles',
  'chronicle_polls',
  'chronicle_poll_votes',
  'chronicle_reactions',
  'chronicle_comments',
  'chronicle_views',
  'chronicle_hidden_users',
  'shared_chronicle_threads',
  'shared_chronicle_members',
  'messages',
  'message_reactions',
  'dm_thread_prefs',
  'app_config',
  'app_updates',
  'notifications',
  'push_subscriptions',
  'password_reset_requests',
  'notification_mutes',
  'notification_prefs',
  'reposts',
  'chronicle_highlights',
  'chronicle_highlight_items',
  'user_lists',
  'user_settings',
  'echoes',
  'echo_likes',
  'echo_poll_votes',
  'echo_replies',
  'linked_accounts',
  'nano_ai_memory',
  'saved_collections',
  'user_drafts',
  'status_notes',
  'media_blobs',
  'pulse_rooms',
  'pulse_room_members',
  'pulse_room_messages',
  'pulse_room_reactions',
  'group_chats',
  'group_members',
  'group_polls',
  'group_poll_votes',
  'group_messages',
  'group_message_reactions',
  'group_view_once_opens',
  'live_streams',
  'live_stream_viewers',
  'live_stream_comments',
  'dismissed_suggestions',
  'ads',
  'badge_purchase_requests',
  'monetization_redemptions',
] as const;

let syncTimer: NodeJS.Timeout | null = null;
let syncPromise: Promise<void> | null = null;
let pendingSyncAgain = false;
let startupRestoreDone = !isCloudSqlConfigured();
let cloudSqlDdlReady = false;

export function isStartupRestoreComplete(): boolean {
  return startupRestoreDone;
}

async function ensureCloudSqlSupportTables(): Promise<void> {
  if (!isCloudSqlConfigured() || cloudSqlDdlReady) return;
  try {
    const check = await pgPool.query<{ cnt: number | string }>(`
      SELECT COUNT(*)::int AS cnt
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('nanogram_snapshots', 'nanogram_media_blobs')
    `);
    if (Number(check.rows[0]?.cnt ?? 0) === 2) {
      cloudSqlDdlReady = true;
      return;
    }
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS nanogram_snapshots (
        id TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        payload_gzip_base64 TEXT NOT NULL,
        users_count INTEGER NOT NULL DEFAULT 0,
        posts_count INTEGER NOT NULL DEFAULT 0,
        messages_count INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS nanogram_media_blobs (
        id TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data_base64 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `);
    cloudSqlDdlReady = true;
  } catch (err) {
    console.warn('[Nanogram Cloud SQL] Support table auto-DDL skipped:', (err as Error).message);
  }
}

export async function saveMediaBlobToCloudSql(
  urlPath: string,
  filePath: string,
  mimeType: string
): Promise<boolean> {
  if (!urlPath.startsWith('/uploads/')) return false;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_DB_MEDIA_BYTES) {
      return false;
    }
    const dataBase64 = fs.readFileSync(filePath).toString('base64');
    const safeMime = (mimeType || 'application/octet-stream').split(';', 1)[0].trim().toLowerCase();

    // Also store in local SQLite media_blobs so local/Render snapshot includes it
    try {
      const sqlite = getDb();
      sqlite
        .prepare(
          `INSERT INTO media_blobs (id, mime_type, data_base64, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET mime_type = excluded.mime_type, data_base64 = excluded.data_base64, size_bytes = excluded.size_bytes`
        )
        .run(urlPath, safeMime, dataBase64, stat.size, Date.now());
    } catch {
      // ignore local media_blobs error
    }

    if (isCloudSqlConfigured()) {
      await ensureCloudSqlSupportTables();
      await pgDb
        .insert(nanogramMediaBlobs)
        .values({
          id: urlPath,
          mimeType: safeMime,
          dataBase64,
          sizeBytes: stat.size,
          createdAt: new Date(),
        })
        .onConflictDoUpdate({
          target: nanogramMediaBlobs.id,
          set: {
            mimeType: safeMime,
            dataBase64,
            sizeBytes: stat.size,
          },
        });
    }
    return true;
  } catch (err) {
    console.warn('[Nanogram Media] Could not persist media blob:', (err as Error).message);
    return false;
  }
}

export async function readMediaBlobFromCloudSql(urlPath: string): Promise<{
  mimeType: string;
  buffer: Buffer;
} | null> {
  if (!urlPath.startsWith('/uploads/')) return null;

  // Try local SQLite media_blobs first (fast & restored via snapshot too)
  try {
    const sqlite = getDb();
    const localRow = sqlite
      .prepare('SELECT mime_type, data_base64 FROM media_blobs WHERE id = ? LIMIT 1')
      .get(urlPath) as { mime_type: string; data_base64: string } | undefined;
    if (localRow?.data_base64) {
      return {
        mimeType: localRow.mime_type || 'application/octet-stream',
        buffer: Buffer.from(localRow.data_base64, 'base64'),
      };
    }
  } catch {
    // fallback to Cloud SQL
  }

  if (!isCloudSqlConfigured()) return null;
  try {
    await ensureCloudSqlSupportTables();
    const [row] = await pgDb
      .select({
        mimeType: nanogramMediaBlobs.mimeType,
        dataBase64: nanogramMediaBlobs.dataBase64,
      })
      .from(nanogramMediaBlobs)
      .where(eq(nanogramMediaBlobs.id, urlPath))
      .limit(1);
    if (!row?.dataBase64) return null;
    return {
      mimeType: row.mimeType || 'application/octet-stream',
      buffer: Buffer.from(row.dataBase64, 'base64'),
    };
  } catch {
    return null;
  }
}

interface SnapshotData {
  version: 1;
  exportedAt: string;
  tables: Record<string, Array<Record<string, unknown>>>;
}

function buildSnapshotPayload(): {
  checksum: string;
  payloadGzipBase64: string;
  usersCount: number;
  postsCount: number;
  messagesCount: number;
} {
  const sqlite = getDb();
  const tables: Record<string, Array<Record<string, unknown>>> = {};

  for (const table of SNAPSHOT_TABLES) {
    try {
      const exists = sqlite
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      if (!exists) continue;
      // Exclude oversized inline blobs from snapshot when Cloud SQL holds nanogram_media_blobs separately
      if (table === 'media_blobs' && isCloudSqlConfigured()) continue;
      tables[table] = sqlite.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>;
    } catch {
      // skip missing/incompatible table gracefully
    }
  }

  const snapshot: SnapshotData = {
    version: 1,
    exportedAt: new Date().toISOString(),
    tables,
  };
  const json = JSON.stringify(snapshot);
  const checksum = crypto.createHash('sha256').update(json).digest('hex');
  const payloadGzipBase64 = zlib.gzipSync(Buffer.from(json, 'utf8')).toString('base64');

  return {
    checksum,
    payloadGzipBase64,
    usersCount: tables.users?.length ?? 0,
    postsCount: tables.posts?.length ?? 0,
    messagesCount: tables.messages?.length ?? 0,
  };
}

export async function syncNanogramToCloudSql(options?: { force?: boolean }): Promise<{
  ok: boolean;
  usersCount: number;
  postsCount: number;
  messagesCount: number;
}> {
  if (!isCloudSqlConfigured()) {
    return { ok: false, usersCount: 0, postsCount: 0, messagesCount: 0 };
  }

  try {
    await ensureCloudSqlSupportTables();
    const built = buildSnapshotPayload();

    if (!options?.force) {
      const [remoteRow] = await pgDb
        .select({ usersCount: nanogramSnapshots.usersCount })
        .from(nanogramSnapshots)
        .where(eq(nanogramSnapshots.id, SNAPSHOT_ID))
        .limit(1);
      if (remoteRow && remoteRow.usersCount > built.usersCount) {
        console.warn(
          `[Nanogram Cloud SQL] Blocked automatic snapshot overwrite (remote users=${remoteRow.usersCount} > local users=${built.usersCount}).`
        );
        return {
          ok: false,
          usersCount: built.usersCount,
          postsCount: built.postsCount,
          messagesCount: built.messagesCount,
        };
      }
    }

    await pgDb
      .insert(nanogramSnapshots)
      .values({
        id: SNAPSHOT_ID,
        checksum: built.checksum,
        payloadGzipBase64: built.payloadGzipBase64,
        usersCount: built.usersCount,
        postsCount: built.postsCount,
        messagesCount: built.messagesCount,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: nanogramSnapshots.id,
        set: {
          checksum: built.checksum,
          payloadGzipBase64: built.payloadGzipBase64,
          usersCount: built.usersCount,
          postsCount: built.postsCount,
          messagesCount: built.messagesCount,
          updatedAt: new Date(),
        },
      });

    // Best-effort normalized table mirroring (never blocks snapshot persistence if Drizzle schema lags)
    try {
      const sqlite = getDb();
      const userRows = sqlite
        .prepare(
          'SELECT id, username, email, display_name, bio, avatar_url, role, is_verified, has_badge FROM users'
        )
        .all() as Array<{
        id: number;
        username: string;
        email: string;
        display_name: string;
        bio: string;
        avatar_url: string;
        role: string;
        is_verified: number;
        has_badge: number;
      }>;

      const userIdMap = new Map<number, number>();
      for (const u of userRows) {
        const payload = {
          nanogramUserId: u.id,
          username: u.username,
          email: u.email,
          displayName: u.display_name || u.username,
          bio: u.bio || '',
          avatarUrl: u.avatar_url || '',
          role: u.role || 'user',
          isVerified: u.is_verified === 1,
          hasBadge: u.has_badge === 1,
          updatedAt: new Date(),
        };

        const [existingById] = await pgDb
          .select({ id: pgUsers.id })
          .from(pgUsers)
          .where(eq(pgUsers.nanogramUserId, u.id))
          .limit(1);

        if (existingById) {
          await pgDb.update(pgUsers).set(payload).where(eq(pgUsers.id, existingById.id));
          userIdMap.set(u.id, existingById.id);
          continue;
        }

        const [existingByUsername] = await pgDb
          .select({ id: pgUsers.id })
          .from(pgUsers)
          .where(eq(pgUsers.username, u.username))
          .limit(1);

        if (existingByUsername) {
          await pgDb.update(pgUsers).set(payload).where(eq(pgUsers.id, existingByUsername.id));
          userIdMap.set(u.id, existingByUsername.id);
          continue;
        }

        const [inserted] = await pgDb
          .insert(pgUsers)
          .values(payload)
          .onConflictDoUpdate({
            target: pgUsers.nanogramUserId,
            set: {
              username: payload.username,
              email: payload.email,
              displayName: payload.displayName,
              bio: payload.bio,
              avatarUrl: payload.avatarUrl,
              role: payload.role,
              isVerified: payload.isVerified,
              hasBadge: payload.hasBadge,
              updatedAt: payload.updatedAt,
            },
          })
          .returning({ id: pgUsers.id });
        if (inserted) userIdMap.set(u.id, inserted.id);
      }

      const postRows = sqlite
        .prepare(
          'SELECT id, user_id, post_type, caption, media_url, media_kind, shares_count, created_at FROM posts'
        )
        .all() as Array<{
        id: number;
        user_id: number;
        post_type: string;
        caption: string;
        media_url: string;
        media_kind: string;
        shares_count: number;
        created_at: number;
      }>;

      for (const p of postRows) {
        const pgAuthorId = userIdMap.get(p.user_id);
        if (!pgAuthorId) continue;
        await pgDb
          .insert(pgPosts)
          .values({
            nanogramPostId: p.id,
            authorId: pgAuthorId,
            postType: p.post_type || 'post',
            caption: p.caption || '',
            mediaUrl: p.media_url || '',
            mediaKind: p.media_kind || 'image',
            sharesCount: p.shares_count || 0,
            createdAtMs: p.created_at || 0,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: pgPosts.nanogramPostId,
            set: {
              caption: p.caption || '',
              mediaUrl: p.media_url || '',
              sharesCount: p.shares_count || 0,
              updatedAt: new Date(),
            },
          });
      }

      const chronRows = sqlite
        .prepare(
          'SELECT id, user_id, caption, media_url, media_kind, audio_title, audio_artist, expires_at, created_at FROM chronicles'
        )
        .all() as Array<{
        id: number;
        user_id: number;
        caption: string;
        media_url: string;
        media_kind: string;
        audio_title: string | null;
        audio_artist: string | null;
        expires_at: number;
        created_at: number;
      }>;

      for (const c of chronRows) {
        const pgAuthorId = userIdMap.get(c.user_id);
        if (!pgAuthorId) continue;
        await pgDb
          .insert(pgChronicles)
          .values({
            nanogramChronicleId: c.id,
            authorId: pgAuthorId,
            caption: c.caption || '',
            mediaUrl: c.media_url || '',
            mediaKind: c.media_kind || 'image',
            audioTitle: c.audio_title || '',
            audioArtist: c.audio_artist || '',
            expiresAtMs: c.expires_at || 0,
            createdAtMs: c.created_at || 0,
          })
          .onConflictDoUpdate({
            target: pgChronicles.nanogramChronicleId,
            set: {
              caption: c.caption || '',
              audioTitle: c.audio_title || '',
              audioArtist: c.audio_artist || '',
            },
          });
      }

      const msgRows = sqlite
        .prepare(
          'SELECT id, sender_id, receiver_id, body, media_kind, created_at FROM messages WHERE unsent_at IS NULL ORDER BY created_at DESC LIMIT 500'
        )
        .all() as Array<{
        id: number;
        sender_id: number;
        receiver_id: number;
        body: string;
        media_kind: string | null;
        created_at: number;
      }>;

      for (const m of msgRows) {
        const pgSenderId = userIdMap.get(m.sender_id);
        const pgReceiverId = userIdMap.get(m.receiver_id);
        if (!pgSenderId || !pgReceiverId) continue;
        await pgDb
          .insert(pgMessages)
          .values({
            nanogramMessageId: m.id,
            senderId: pgSenderId,
            receiverId: pgReceiverId,
            body: m.body || '',
            mediaKind: m.media_kind || '',
            createdAtMs: m.created_at || 0,
          })
          .onConflictDoUpdate({
            target: pgMessages.nanogramMessageId,
            set: {
              body: m.body || '',
              mediaKind: m.media_kind || '',
            },
          });
      }
    } catch (mirrorErr) {
      console.warn('[Nanogram Cloud SQL] Normalized mirror partial skip:', (mirrorErr as Error).message);
    }

    return {
      ok: true,
      usersCount: built.usersCount,
      postsCount: built.postsCount,
      messagesCount: built.messagesCount,
    };
  } catch (error) {
    console.error('[Nanogram Cloud SQL] Sync failed:', error);
    throw new Error('Could not sync data to Cloud SQL. Please try again later.', { cause: error });
  }
}

export async function restoreNanogramFromCloudSql(): Promise<{
  restored: boolean;
  usersCount: number;
  postsCount: number;
}> {
  if (!isCloudSqlConfigured()) {
    startupRestoreDone = true;
    return { restored: false, usersCount: 0, postsCount: 0 };
  }

  try {
    await ensureCloudSqlSupportTables();
    const [row] = await pgDb
      .select()
      .from(nanogramSnapshots)
      .where(eq(nanogramSnapshots.id, SNAPSHOT_ID))
      .limit(1);

    if (!row) {
      // Nothing stored remotely yet — safe to start syncing from this seed
      startupRestoreDone = true;
      return { restored: false, usersCount: 0, postsCount: 0 };
    }

    const raw = zlib
      .gunzipSync(Buffer.from(row.payloadGzipBase64, 'base64'))
      .toString('utf8');
    const parsed = JSON.parse(raw) as SnapshotData;
    if (!parsed?.tables || typeof parsed.tables !== 'object') {
      startupRestoreDone = true;
      return { restored: false, usersCount: 0, postsCount: 0 };
    }

    const sqlite = getDb();
    const tx = sqlite.transaction(() => {
      sqlite.pragma('foreign_keys = OFF');
      try {
        if (Array.isArray(parsed.tables.users) && parsed.tables.users.length > 0) {
          for (const table of [...SNAPSHOT_TABLES].reverse()) {
            if (table === 'media_blobs') continue;
            const exists = sqlite
              .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
              .get(table);
            if (!exists) continue;
            if (parsed.tables[table]) {
              sqlite.prepare(`DELETE FROM ${table}`).run();
            }
          }
        }
        for (const table of SNAPSHOT_TABLES) {
          const rows = parsed.tables[table];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          const exists = sqlite
            .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
            .get(table);
          if (!exists) continue;
          const colsInfo = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          const validCols = new Set(colsInfo.map((c) => c.name));
          for (const item of rows) {
            const keys = Object.keys(item).filter((k) => validCols.has(k));
            if (keys.length === 0) continue;
            const placeholders = keys.map(() => '?').join(', ');
            const colList = keys.map((k) => `"${k}"`).join(', ');
            sqlite
              .prepare(`INSERT OR REPLACE INTO ${table} (${colList}) VALUES (${placeholders})`)
              .run(...keys.map((k) => item[k] as unknown));
          }
        }
      } finally {
        sqlite.pragma('foreign_keys = ON');
      }
    });
    tx();

    startupRestoreDone = true;
    console.log(
      `[Nanogram Cloud SQL] Restored ${row.usersCount} users, ${row.postsCount} posts, ${row.messagesCount} messages.`
    );
    return {
      restored: true,
      usersCount: row.usersCount,
      postsCount: row.postsCount,
    };
  } catch (error) {
    console.error('[Nanogram Cloud SQL] Restore failed:', error);
    throw new Error('Could not restore data from Cloud SQL.', { cause: error });
  }
}

async function runSyncLoop(): Promise<void> {
  if (syncPromise) {
    pendingSyncAgain = true;
    return syncPromise;
  }
  syncPromise = (async () => {
    do {
      pendingSyncAgain = false;
      try {
        await syncNanogramToCloudSql();
      } catch {
        // already logged safely inside syncNanogramToCloudSql
      }
    } while (pendingSyncAgain);
  })().finally(() => {
    syncPromise = null;
  });
  return syncPromise;
}

export function scheduleCloudSqlSync(): void {
  if (!isCloudSqlConfigured() || !startupRestoreDone) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void runSyncLoop();
  }, 2000);
  syncTimer.unref?.();
}

export function triggerImmediateCloudSqlSync(): void {
  if (!isCloudSqlConfigured() || !startupRestoreDone) return;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  void runSyncLoop();
}

export async function flushCloudSqlSync(): Promise<void> {
  if (!isCloudSqlConfigured() || !startupRestoreDone) return;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  await runSyncLoop();
}

export async function getCloudSqlSnapshotSummary(): Promise<{
  configured: boolean;
  usersCount: number;
  postsCount: number;
  messagesCount: number;
  updatedAt: string | null;
}> {
  if (!isCloudSqlConfigured()) {
    return {
      configured: false,
      usersCount: 0,
      postsCount: 0,
      messagesCount: 0,
      updatedAt: null,
    };
  }
  try {
    await ensureCloudSqlSupportTables();
    const [row] = await pgDb
      .select({
        usersCount: nanogramSnapshots.usersCount,
        postsCount: nanogramSnapshots.postsCount,
        messagesCount: nanogramSnapshots.messagesCount,
        updatedAt: nanogramSnapshots.updatedAt,
      })
      .from(nanogramSnapshots)
      .where(eq(nanogramSnapshots.id, SNAPSHOT_ID))
      .limit(1);
    return {
      configured: true,
      usersCount: row?.usersCount ?? 0,
      postsCount: row?.postsCount ?? 0,
      messagesCount: row?.messagesCount ?? 0,
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    };
  } catch (error) {
    console.error('[Nanogram Cloud SQL] Summary failed:', error);
    throw new Error('Could not read Cloud SQL status.', { cause: error });
  }
}
