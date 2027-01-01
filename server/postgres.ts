import { Pool, type PoolClient } from 'pg';
import { getDb } from './db.ts';

const SYNC_DEBOUNCE_MS = 1500;
const PERIODIC_SYNC_MS = 30_000;
const SNAPSHOT_ID = 1;

// Hardcoded allowlist of SQLite tables mirrored into Render PostgreSQL
const PERSISTED_TABLES = [
  'users',
  'otp_codes',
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
  'notifications',
  'push_subscriptions',
  'password_reset_requests',
  'activity_logs',
  'app_config',
  'app_updates',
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

type PersistedTable = (typeof PERSISTED_TABLES)[number];

interface SnapshotPayload {
  version: 1;
  exportedAt: number;
  tables: Partial<Record<PersistedTable, Array<Record<string, unknown>>>>;
}

export interface PostgresStatus {
  enabled: boolean;
  connected: boolean;
  databaseMode: 'postgres+sqlite' | 'sqlite';
  lastSyncAt: number | null;
  lastHydratedAt: number | null;
  lastError: string | null;
}

let pool: Pool | null = null;
let connected = false;
let lastSyncAt: number | null = null;
let lastHydratedAt: number | null = null;
let lastError: string | null = null;

let syncTimer: NodeJS.Timeout | null = null;
let periodicTimer: NodeJS.Timeout | null = null;
let syncInFlight: Promise<boolean> | null = null;
let pendingDirty = false;
let dirtyFlag = false;

function getDatabaseUrl(): string {
  return (process.env.DATABASE_URL || '').trim();
}

function shouldUseSsl(connectionString: string): boolean {
  const explicit = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  if (explicit === 'false' || explicit === '0' || explicit === 'disable') return false;
  if (explicit === 'true' || explicit === '1' || explicit === 'require') return true;
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  } catch {
    // Keep SSL enabled by default for hosted databases
  }
  return true;
}

function getPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (!pool) {
    const useSsl = shouldUseSsl(url);
    pool = new Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX || 6),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 12_000,
      ssl: useSsl
        ? { rejectUnauthorized: process.env.DATABASE_SSL_STRICT === 'true' }
        : false,
    });
    pool.on('error', (err) => {
      connected = false;
      lastError = err.message;
      console.error('[Nanogram Postgres] Pool error:', err.message);
    });
  }
  return pool;
}

async function runPostgresMigrations(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS nanogram_migrations (
      id TEXT PRIMARY KEY,
      applied_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS nanogram_state_snapshot (
      id INTEGER PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 1,
      payload JSONB NOT NULL,
      summary JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id BIGINT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      phone_number TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user',
      is_verified INTEGER NOT NULL DEFAULT 0,
      has_badge INTEGER NOT NULL DEFAULT 0,
      is_private INTEGER NOT NULL DEFAULT 0,
      show_activity INTEGER NOT NULL DEFAULT 1,
      is_banned INTEGER NOT NULL DEFAULT 0,
      theme_preference TEXT NOT NULL DEFAULT 'light',
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS nantags (
      follower_id BIGINT NOT NULL,
      following_id BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (follower_id, following_id)
    );

    CREATE TABLE IF NOT EXISTS follow_requests (
      id BIGINT PRIMARY KEY,
      requester_id BIGINT NOT NULL,
      target_id BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id BIGINT NOT NULL,
      blocked_id BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS account_reports (
      id BIGINT PRIMARY KEY,
      reporter_id BIGINT NOT NULL,
      target_id BIGINT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      reviewed_by BIGINT,
      created_at BIGINT NOT NULL,
      reviewed_at BIGINT
    );

    CREATE TABLE IF NOT EXISTS posts (
      id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      post_type TEXT NOT NULL DEFAULT 'post',
      caption TEXT NOT NULL DEFAULT '',
      media_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'image',
      shares_count INTEGER NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_posts (
      user_id BIGINT NOT NULL,
      post_id BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS post_tags (
      post_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      tag_x DOUBLE PRECISION NOT NULL DEFAULT 0.5,
      tag_y DOUBLE PRECISION NOT NULL DEFAULT 0.5,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS likes (
      user_id BIGINT NOT NULL,
      post_id BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id BIGINT PRIMARY KEY,
      post_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      body TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chronicles (
      id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      media_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'image',
      audio_url TEXT NOT NULL DEFAULT '',
      audio_title TEXT NOT NULL DEFAULT '',
      audio_artist TEXT NOT NULL DEFAULT '',
      editor_meta TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT 'public',
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chronicle_polls (
      chronicle_id BIGINT PRIMARY KEY,
      question TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chronicle_poll_votes (
      chronicle_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      choice TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (chronicle_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS chronicle_reactions (
      chronicle_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      emoji TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (chronicle_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS chronicle_comments (
      id BIGINT PRIMARY KEY,
      chronicle_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      body TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id BIGINT PRIMARY KEY,
      sender_id BIGINT NOT NULL,
      receiver_id BIGINT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      shared_post_id BIGINT,
      read_at BIGINT,
      edited_at BIGINT,
      unsent_at BIGINT,
      reply_to_id BIGINT,
      media_url TEXT,
      media_kind TEXT,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id BIGINT PRIMARY KEY,
      recipient_id BIGINT NOT NULL,
      actor_id BIGINT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      target_url TEXT NOT NULL DEFAULT '/',
      post_id BIGINT,
      read_at BIGINT,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id BIGINT PRIMARY KEY,
      user_id BIGINT,
      contact_email TEXT NOT NULL,
      identifier TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at BIGINT NOT NULL,
      resolved_at BIGINT
    );

    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  await client.query(
    'INSERT INTO nanogram_migrations (id, applied_at) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
    ['001_initial_nanogram_schema', Date.now()]
  );
}

function getSqliteTableColumns(table: PersistedTable): Set<string> {
  const db = getDb();
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function exportSqliteSnapshot(): SnapshotPayload {
  const db = getDb();
  const tables: Partial<Record<PersistedTable, Array<Record<string, unknown>>>> = {};
  for (const table of PERSISTED_TABLES) {
    try {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) continue;
      tables[table] = db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>;
    } catch {
      // skip gracefully
    }
  }
  return {
    version: 1,
    exportedAt: Date.now(),
    tables,
  };
}

function restoreSqliteSnapshot(snapshot: SnapshotPayload): void {
  const db = getDb();
  db.pragma('foreign_keys = OFF');
  try {
    const tx = db.transaction(() => {
      // Clear persisted tables before inserting authoritative Postgres state
      for (const table of [...PERSISTED_TABLES].reverse()) {
        const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
        if (!exists) continue;
        if (snapshot.tables[table]) {
          db.prepare(`DELETE FROM ${table}`).run();
        }
      }
      for (const table of PERSISTED_TABLES) {
        const rows = snapshot.tables[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const allowedCols = getSqliteTableColumns(table);
        for (const row of rows) {
          const cols = Object.keys(row).filter((col) => allowedCols.has(col));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const values = cols.map((col) => row[col]);
          db.prepare(
            `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`
          ).run(...values);
        }
      }
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

// Mirror a fixed allowlist of normalized relational tables into Postgres inside the same transaction
const MIRROR_TABLES: Array<{ name: PersistedTable; cols: readonly string[] }> = [
  {
    name: 'users',
    cols: [
      'id', 'username', 'email', 'phone_number', 'display_name', 'password_hash',
      'bio', 'avatar_url', 'role', 'is_verified', 'has_badge', 'is_private',
      'show_activity', 'is_banned', 'theme_preference', 'created_at',
    ],
  },
  { name: 'nantags', cols: ['follower_id', 'following_id', 'created_at'] },
  { name: 'follow_requests', cols: ['id', 'requester_id', 'target_id', 'created_at'] },
  { name: 'user_blocks', cols: ['blocker_id', 'blocked_id', 'created_at'] },
  {
    name: 'account_reports',
    cols: ['id', 'reporter_id', 'target_id', 'reason', 'status', 'reviewed_by', 'created_at', 'reviewed_at'],
  },
  {
    name: 'posts',
    cols: ['id', 'user_id', 'post_type', 'caption', 'media_url', 'media_kind', 'shares_count', 'created_at'],
  },
  { name: 'saved_posts', cols: ['user_id', 'post_id', 'created_at'] },
  { name: 'post_tags', cols: ['post_id', 'user_id', 'tag_x', 'tag_y', 'created_at'] },
  { name: 'likes', cols: ['user_id', 'post_id', 'created_at'] },
  { name: 'comments', cols: ['id', 'post_id', 'user_id', 'body', 'created_at'] },
  {
    name: 'chronicles',
    cols: [
      'id', 'user_id', 'caption', 'media_url', 'media_kind', 'audio_url',
      'audio_title', 'audio_artist', 'editor_meta', 'audience', 'expires_at', 'created_at',
    ],
  },
  { name: 'chronicle_polls', cols: ['chronicle_id', 'question', 'option_a', 'option_b', 'created_at'] },
  { name: 'chronicle_poll_votes', cols: ['chronicle_id', 'user_id', 'choice', 'created_at'] },
  { name: 'chronicle_reactions', cols: ['chronicle_id', 'user_id', 'emoji', 'created_at'] },
  { name: 'chronicle_comments', cols: ['id', 'chronicle_id', 'user_id', 'body', 'created_at'] },
  {
    name: 'messages',
    cols: [
      'id', 'sender_id', 'receiver_id', 'body', 'shared_post_id', 'read_at',
      'edited_at', 'unsent_at', 'reply_to_id', 'media_url', 'media_kind', 'created_at',
    ],
  },
  {
    name: 'notifications',
    cols: ['id', 'recipient_id', 'actor_id', 'type', 'title', 'body', 'target_url', 'post_id', 'read_at', 'created_at'],
  },
  {
    name: 'password_reset_requests',
    cols: ['id', 'user_id', 'contact_email', 'identifier', 'note', 'status', 'created_at', 'resolved_at'],
  },
  { name: 'app_config', cols: ['key', 'value'] },
];

async function mirrorRelationalTables(client: PoolClient, snapshot: SnapshotPayload): Promise<void> {
  // Replace mirrored tables cleanly inside the active transaction so deletions stay in sync
  for (const spec of [...MIRROR_TABLES].reverse()) {
    await client.query(`DELETE FROM ${spec.name}`);
  }
  for (const spec of MIRROR_TABLES) {
    const rows = snapshot.tables[spec.name] || [];
    if (rows.length === 0) continue;
    const colList = spec.cols.join(', ');
    const chunkSize = Math.max(1, Math.floor(2000 / spec.cols.length));
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const params: unknown[] = [];
      const rowPlaceholders: string[] = [];
      for (const row of chunk) {
        const placeholders: string[] = [];
        for (const col of spec.cols) {
          params.push(row[col] === undefined ? null : row[col]);
          placeholders.push(`$${params.length}`);
        }
        rowPlaceholders.push(`(${placeholders.join(', ')})`);
      }
      await client.query(
        `INSERT INTO ${spec.name} (${colList}) VALUES ${rowPlaceholders.join(', ')}`,
        params
      );
    }
  }
}

export async function syncSqliteToPostgres(): Promise<boolean> {
  const activePool = getPool();
  if (!activePool) return false;

  if (syncInFlight) {
    pendingDirty = true;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    let client: PoolClient | null = null;
    try {
      const snapshot = exportSqliteSnapshot();
      const summary = {
        users: (snapshot.tables.users || []).length,
        posts: (snapshot.tables.posts || []).length,
        chronicles: (snapshot.tables.chronicles || []).length,
        messages: (snapshot.tables.messages || []).length,
      };
      client = await activePool.connect();
      await client.query('BEGIN');
      await client.query(
        `
        INSERT INTO nanogram_state_snapshot (id, version, payload, summary, updated_at)
        VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)
        ON CONFLICT (id) DO UPDATE SET
          version = EXCLUDED.version,
          payload = EXCLUDED.payload,
          summary = EXCLUDED.summary,
          updated_at = EXCLUDED.updated_at
        `,
        [SNAPSHOT_ID, snapshot.version, JSON.stringify(snapshot), JSON.stringify(summary), snapshot.exportedAt]
      );
      await mirrorRelationalTables(client, snapshot);
      await client.query('COMMIT');
      connected = true;
      lastSyncAt = snapshot.exportedAt;
      lastError = null;
      dirtyFlag = false;
      return true;
    } catch (err) {
      if (client) {
        await client.query('ROLLBACK').catch(() => {});
      }
      connected = false;
      lastError = (err as Error).message;
      console.error('[Nanogram Postgres] Sync failed:', lastError);
      return false;
    } finally {
      client?.release();
      syncInFlight = null;
      if (pendingDirty) {
        pendingDirty = false;
        schedulePostgresSync();
      }
    }
  })();

  return syncInFlight;
}

export function markPostgresDirty(): void {
  if (!getDatabaseUrl()) return;
  dirtyFlag = true;
  schedulePostgresSync();
}

function schedulePostgresSync(): void {
  if (syncTimer || !getDatabaseUrl()) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    if (dirtyFlag) {
      void syncSqliteToPostgres();
    }
  }, SYNC_DEBOUNCE_MS);
  syncTimer.unref?.();
}

export async function flushPostgresSync(): Promise<boolean> {
  if (!getDatabaseUrl()) return false;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  dirtyFlag = true;
  return syncSqliteToPostgres();
}

export async function initPostgresPersistence(): Promise<void> {
  const activePool = getPool();
  if (!activePool) {
    console.log('[Nanogram DB] DATABASE_URL not set — running on built-in SQLite database.');
    return;
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('SELECT 1');
    await runPostgresMigrations(client);

    const existing = await client.query<{ payload: SnapshotPayload; updated_at: string }>(
      'SELECT payload, updated_at FROM nanogram_state_snapshot WHERE id = $1',
      [SNAPSHOT_ID]
    );
    client.release();
    client = null;

    const snapshot = existing.rows[0]?.payload;
    if (snapshot && snapshot.tables && Array.isArray(snapshot.tables.users) && snapshot.tables.users.length > 0) {
      restoreSqliteSnapshot(snapshot);
      lastHydratedAt = Date.now();
      connected = true;
      lastError = null;
      console.log(
        `[Nanogram Postgres] Connected & restored ${snapshot.tables.users.length} users, ${(snapshot.tables.posts || []).length} posts from Render PostgreSQL.`
      );
    } else {
      const ok = await syncSqliteToPostgres();
      if (ok) {
        console.log('[Nanogram Postgres] Connected, schema migrated, and initial database state synced to PostgreSQL.');
      }
    }

    if (!periodicTimer) {
      periodicTimer = setInterval(() => {
        if (dirtyFlag) {
          void syncSqliteToPostgres();
        }
      }, PERIODIC_SYNC_MS);
      periodicTimer.unref?.();
    }
  } catch (err) {
    client?.release();
    connected = false;
    lastError = (err as Error).message;
    console.error('[Nanogram Postgres] Initialization failed (continuing with SQLite fallback):', lastError);
  }
}

export async function closePostgresSafely(): Promise<void> {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
  if (getDatabaseUrl() && (dirtyFlag || syncInFlight)) {
    await syncSqliteToPostgres().catch(() => {});
  }
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
}

export function getPostgresStatus(): PostgresStatus {
  const enabled = Boolean(getDatabaseUrl());
  return {
    enabled,
    connected: enabled && connected,
    databaseMode: enabled && connected ? 'postgres+sqlite' : 'sqlite',
    lastSyncAt,
    lastHydratedAt,
    lastError,
  };
}
