import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  CHRONICLE_TTL_MS,
  DB_PATH,
  FALLBACK_BASE_DIR,
  HAS_ENV_ADMIN,
  ensureDirectories,
} from './config.ts';

let dbInstance: Database.Database | null = null;
let activeDbPath = DB_PATH;

function openSqliteSafely(targetPath: string): Database.Database {
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new Database(targetPath);
  // Use portable DELETE journal mode to avoid -wal/-shm sidecar lock failures on container/overlay filesystems.
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = FULL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  // Quick read/write probe to confirm the file is actually usable
  db.prepare('SELECT 1').get();
  return db;
}

export function closeDbSafely(): void {
  if (!dbInstance) return;
  try {
    dbInstance.pragma('optimize');
    dbInstance.close();
  } catch {
    // ignore close errors during shutdown
  } finally {
    dbInstance = null;
  }
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    ensureDirectories();
    const candidates = [
      DB_PATH,
      path.join(FALLBACK_BASE_DIR, 'data', 'nanogram.db'),
      ':memory:',
    ];

    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        dbInstance = openSqliteSafely(candidate);
        activeDbPath = candidate;
        if (candidate !== DB_PATH) {
          console.warn(`[Nanogram DB] Primary DB path unavailable (${DB_PATH}); using fallback: ${candidate}`);
        }
        break;
      } catch (err) {
        lastError = err;
        console.warn(`[Nanogram DB] Failed to open "${candidate}": ${(err as Error).message}`);
      }
    }

    if (!dbInstance) {
      throw lastError instanceof Error ? lastError : new Error('Unable to open SQLite database.');
    }

    initializeSchema(dbInstance);
    seedInitialCommunity(dbInstance);
    ensureOwnerAdminAccount(dbInstance);
    ensureNanoBotAccount(dbInstance);
  }
  return dbInstance;
}

function initializeSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      phone_number TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      is_verified INTEGER NOT NULL DEFAULT 0,
      has_badge INTEGER NOT NULL DEFAULT 0,
      is_private INTEGER NOT NULL DEFAULT 0,
      show_activity INTEGER NOT NULL DEFAULT 1,
      is_banned INTEGER NOT NULL DEFAULT 0,
      theme_preference TEXT NOT NULL DEFAULT 'light',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_search ON users(username, display_name, is_verified);
    CREATE INDEX IF NOT EXISTS idx_users_directory ON users(role, is_banned, username);

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('register_verify', 'login_2fa', 'password_reset')),
      challenge_token_hash TEXT NOT NULL UNIQUE,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_otp_challenge ON otp_codes(challenge_token_hash);

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('user', 'admin')),
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);

    CREATE TABLE IF NOT EXISTS nantags (
      follower_id INTEGER NOT NULL,
      following_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, following_id),
      FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS follow_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_id INTEGER NOT NULL,
      target_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (requester_id, target_id),
      CHECK (requester_id != target_id),
      FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_follow_requests_target ON follow_requests(target_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id INTEGER NOT NULL,
      blocked_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id != blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked_id, blocker_id);

    CREATE TABLE IF NOT EXISTS account_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id INTEGER NOT NULL,
      target_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'reviewed', 'dismissed')),
      reviewed_by INTEGER,
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_account_reports_status ON account_reports(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      post_type TEXT NOT NULL DEFAULT 'post' CHECK(post_type IN ('post', 'insight')),
      caption TEXT NOT NULL DEFAULT '',
      media_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'image' CHECK(media_kind IN ('image', 'video')),
      shares_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_posts_type_created ON posts(post_type, created_at DESC);

    CREATE TABLE IF NOT EXISTS saved_posts (
      user_id INTEGER NOT NULL,
      post_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_saved_posts_user ON saved_posts(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS hashtags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tag TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS post_hashtags (
      post_id INTEGER NOT NULL,
      hashtag_id INTEGER NOT NULL,
      PRIMARY KEY (post_id, hashtag_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (hashtag_id) REFERENCES hashtags(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_post_hashtags_hashtag ON post_hashtags(hashtag_id, post_id);

    CREATE TABLE IF NOT EXISTS post_tags (
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      tag_x REAL NOT NULL DEFAULT 0.5,
      tag_y REAL NOT NULL DEFAULT 0.5,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_post_tags_user ON post_tags(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS chronicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      media_url TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'image' CHECK(media_kind IN ('image', 'video')),
      audio_url TEXT NOT NULL DEFAULT '',
      audio_title TEXT NOT NULL DEFAULT '',
      audio_artist TEXT NOT NULL DEFAULT '',
      editor_meta TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT 'public' CHECK(audience IN ('public', 'close_friends')),
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chronicle_polls (
      chronicle_id INTEGER PRIMARY KEY,
      question TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chronicle_poll_votes (
      chronicle_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      choice TEXT NOT NULL CHECK(choice IN ('a', 'b')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (chronicle_id, user_id),
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chronicles_expires ON chronicles(expires_at DESC);

    CREATE TABLE IF NOT EXISTS chronicle_reactions (
      chronicle_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (chronicle_id, user_id),
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chronicle_reactions_chronicle ON chronicle_reactions(chronicle_id);

    CREATE TABLE IF NOT EXISTS chronicle_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chronicle_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chronicle_comments_chronicle ON chronicle_comments(chronicle_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS likes (
      user_id INTEGER NOT NULL,
      post_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL,
      receiver_id INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      shared_post_id INTEGER,
      read_at INTEGER,
      edited_at INTEGER,
      unsent_at INTEGER,
      reply_to_id INTEGER,
      media_url TEXT,
      media_kind TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (shared_post_id) REFERENCES posts(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_typing (
      user_id INTEGER NOT NULL,
      peer_id INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, peer_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (peer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL DEFAULT 'info' CHECK(level IN ('info', 'warning', 'error')),
      category TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_username TEXT,
      target_label TEXT,
      details TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_logs_created ON activity_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_id INTEGER NOT NULL,
      actor_id INTEGER,
      type TEXT NOT NULL CHECK(type IN ('message', 'like', 'comment', 'nantag', 'share', 'badge', 'admin', 'system')),
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      target_url TEXT NOT NULL DEFAULT '/',
      post_id INTEGER,
      read_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      contact_email TEXT NOT NULL,
      identifier TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'resolved')),
      created_at INTEGER NOT NULL,
      resolved_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pwd_resets_status ON password_reset_requests(status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);

    CREATE TABLE IF NOT EXISTS notification_mutes (
      user_id INTEGER NOT NULL,
      muted_actor_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, muted_actor_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (muted_actor_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_prefs (
      user_id INTEGER PRIMARY KEY,
      snoozed_until INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reposts (
      user_id INTEGER NOT NULL,
      post_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_reposts_user ON reposts(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reposts_post ON reposts(post_id);

    CREATE TABLE IF NOT EXISTS chronicle_highlights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      cover_url TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_highlights_user ON chronicle_highlights(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS chronicle_highlight_items (
      highlight_id INTEGER NOT NULL,
      chronicle_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (highlight_id, chronicle_id),
      FOREIGN KEY (highlight_id) REFERENCES chronicle_highlights(id) ON DELETE CASCADE,
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_lists (
      user_id INTEGER NOT NULL,
      target_id INTEGER NOT NULL,
      list_type TEXT NOT NULL CHECK(list_type IN ('inner_circle', 'restricted', 'favorite', 'muted')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, target_id, list_type),
      CHECK (user_id != target_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_lists_lookup ON user_lists(user_id, list_type, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id INTEGER PRIMARY KEY,
      json_data TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS echoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_echoes_created ON echoes(created_at DESC);

    CREATE TABLE IF NOT EXISTS echo_likes (
      user_id INTEGER NOT NULL,
      echo_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, echo_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (echo_id) REFERENCES echoes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS nano_ai_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      scope TEXT NOT NULL DEFAULT 'user' CHECK(scope IN ('user', 'global')),
      category TEXT NOT NULL DEFAULT 'fact' CHECK(category IN ('fact', 'preference', 'correction', 'note', 'topic')),
      memory_key TEXT NOT NULL,
      memory_value TEXT NOT NULL,
      source_text TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 0.9,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_nano_ai_memory_user ON nano_ai_memory(user_id, scope, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_nano_ai_memory_key ON nano_ai_memory(user_id, memory_key);

    CREATE TABLE IF NOT EXISTS echo_poll_votes (
      echo_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      option_key TEXT NOT NULL CHECK(option_key IN ('a', 'b')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (echo_id, user_id),
      FOREIGN KEY (echo_id) REFERENCES echoes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_echo_poll_votes_echo ON echo_poll_votes(echo_id);

    CREATE TABLE IF NOT EXISTS echo_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      echo_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (echo_id) REFERENCES echoes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_echo_replies_echo ON echo_replies(echo_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS linked_accounts (
      owner_user_id INTEGER NOT NULL,
      linked_user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner_user_id, linked_user_id),
      CHECK (owner_user_id != linked_user_id),
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (linked_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_linked_accounts_owner ON linked_accounts(owner_user_id);

    CREATE TABLE IF NOT EXISTS saved_collections (
      user_id INTEGER NOT NULL,
      post_id INTEGER NOT NULL,
      collection_name TEXT NOT NULL DEFAULT 'Saved',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_saved_collections_user ON saved_collections(user_id, collection_name);

    CREATE TABLE IF NOT EXISTS user_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      mode TEXT NOT NULL DEFAULT 'post' CHECK(mode IN ('post', 'chronicle', 'insight')),
      caption TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_drafts_user ON user_drafts(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS status_notes (
      user_id INTEGER PRIMARY KEY,
      text TEXT NOT NULL DEFAULT '',
      mood_emoji TEXT NOT NULL DEFAULT '',
      bubble_color TEXT NOT NULL DEFAULT '',
      music_title TEXT NOT NULL DEFAULT '',
      music_artist TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT 'public' CHECK(audience IN ('public', 'inner_circle')),
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_status_notes_expires ON status_notes(expires_at DESC);
  `);

  const echoCols = db.prepare('PRAGMA table_info(echoes)').all() as Array<{ name: string }>;
  if (!echoCols.some((c) => c.name === 'poll_option_a')) {
    db.exec("ALTER TABLE echoes ADD COLUMN poll_option_a TEXT NOT NULL DEFAULT ''");
  }
  if (!echoCols.some((c) => c.name === 'poll_option_b')) {
    db.exec("ALTER TABLE echoes ADD COLUMN poll_option_b TEXT NOT NULL DEFAULT ''");
  }

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'phone_number')) {
    db.exec("ALTER TABLE users ADD COLUMN phone_number TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'is_private')) {
    db.exec('ALTER TABLE users ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0');
  }
  if (!userCols.some((c) => c.name === 'show_activity')) {
    db.exec('ALTER TABLE users ADD COLUMN show_activity INTEGER NOT NULL DEFAULT 1');
  }
  if (!userCols.some((c) => c.name === 'has_badge')) {
    db.exec('ALTER TABLE users ADD COLUMN has_badge INTEGER NOT NULL DEFAULT 0');
  }

  const messageCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
  if (!messageCols.some((c) => c.name === 'edited_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN edited_at INTEGER');
  }
  if (!messageCols.some((c) => c.name === 'unsent_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN unsent_at INTEGER');
  }
  if (!messageCols.some((c) => c.name === 'reply_to_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN reply_to_id INTEGER');
  }
  if (!messageCols.some((c) => c.name === 'media_url')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_url TEXT');
  }
  if (!messageCols.some((c) => c.name === 'media_kind')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_kind TEXT');
  }
  const chronicleCols = db.prepare('PRAGMA table_info(chronicles)').all() as { name: string }[];
  if (!chronicleCols.some((c) => c.name === 'audio_url')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN audio_url TEXT NOT NULL DEFAULT ''");
  }
  if (!chronicleCols.some((c) => c.name === 'audio_title')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN audio_title TEXT NOT NULL DEFAULT ''");
  }
  if (!chronicleCols.some((c) => c.name === 'audio_artist')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN audio_artist TEXT NOT NULL DEFAULT ''");
  }
  if (!chronicleCols.some((c) => c.name === 'editor_meta')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN editor_meta TEXT NOT NULL DEFAULT ''");
  }
  if (!chronicleCols.some((c) => c.name === 'audience')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN audience TEXT NOT NULL DEFAULT 'public'");
  }
}

const OWNER_ADMIN_USERNAME = 'arnold_chirchir';
const OWNER_ADMIN_EMAIL = 'arnoldkipruto193@gmail.com';
const OWNER_ADMIN_PHONE = '0140204950';
const OWNER_ADMIN_SCRYPT_HASH =
  'scrypt:c7d0a94cb1313aebf373d8c3fa96973d:51b412103a1ba3729e32804f3bd7d3a281075f731bc74992676803ccfe9d417045ef59e4bda7ed3b23ee07743b2e39e58e402aa74d5c4ef9c5da1714800bec36';

function ensureOwnerAdminAccount(db: Database.Database): void {
  const existing = db
    .prepare(
      'SELECT id, role, username, email FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? OR phone_number = ? LIMIT 1'
    )
    .get(OWNER_ADMIN_EMAIL, OWNER_ADMIN_USERNAME, OWNER_ADMIN_PHONE) as
    | { id: number; role: string; username: string; email: string }
    | undefined;

  if (existing) {
    // Ensure owner account keeps admin privileges, phone, badge, active status, and configured hash
    db.prepare(`
      UPDATE users
      SET username = ?, email = ?, phone_number = ?, display_name = COALESCE(NULLIF(display_name, ''), 'Arnold Chirchir'), password_hash = ?, role = 'admin', is_verified = 1, has_badge = 1, is_banned = 0
      WHERE id = ?
    `).run(
      OWNER_ADMIN_USERNAME,
      OWNER_ADMIN_EMAIL,
      OWNER_ADMIN_PHONE,
      OWNER_ADMIN_SCRYPT_HASH,
      existing.id
    );
    return;
  }

  db.prepare(`
    INSERT INTO users (username, email, phone_number, display_name, password_hash, bio, avatar_url, role, is_verified, has_badge, is_banned, theme_preference, created_at)
    VALUES (?, ?, ?, 'Arnold Chirchir', ?, 'Nanogram Administrator', '', 'admin', 1, 1, 0, 'dark', ?)
  `).run(
    OWNER_ADMIN_USERNAME,
    OWNER_ADMIN_EMAIL,
    OWNER_ADMIN_PHONE,
    OWNER_ADMIN_SCRYPT_HASH,
    Date.now()
  );
}

export const NANOBOT_USERNAME = 'nano_ai';
const NANOBOT_LEGACY_USERNAME = 'nanobot';
const NANOBOT_EMAIL = 'nano_ai@nanogram.local';
const NANOBOT_BIO =
  'Nano AI · Self-aware, learning assistant inside Nanogram. Owned by Arnold Chirchir (@arnold_chirchir). Ask me about Nanogram features, live stats, captions, or teach me something new!';

function ensureNanoBotAccount(db: Database.Database): void {
  const existing = db
    .prepare('SELECT id, username FROM users WHERE LOWER(username) IN (?, ?) ORDER BY CASE WHEN LOWER(username) = ? THEN 0 ELSE 1 END LIMIT 1')
    .get(NANOBOT_USERNAME, NANOBOT_LEGACY_USERNAME, NANOBOT_USERNAME) as
    | { id: number; username: string }
    | undefined;

  if (existing) {
    db.prepare(`
      UPDATE users
      SET username = ?,
          email = ?,
          display_name = 'Nano AI',
          bio = ?,
          avatar_url = '/nanobot-avatar.svg',
          is_verified = 1,
          has_badge = 1,
          is_banned = 0
      WHERE id = ?
    `).run(NANOBOT_USERNAME, NANOBOT_EMAIL, NANOBOT_BIO, existing.id);
    return;
  }

  // Random unguessable password hash so nobody can log in as the AI account
  const unguessableHash = `locked:${crypto.randomBytes(32).toString('hex')}`;
  db.prepare(`
    INSERT INTO users (username, email, phone_number, display_name, password_hash, bio, avatar_url, role, is_verified, has_badge, is_banned, theme_preference, created_at)
    VALUES (?, ?, '', 'Nano AI', ?, ?, '/nanobot-avatar.svg', 'user', 1, 1, 0, 'dark', ?)
  `).run(NANOBOT_USERNAME, NANOBOT_EMAIL, unguessableHash, NANOBOT_BIO, Date.now());
}

function seedInitialCommunity(db: Database.Database): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  if (existingUsers.count > 0) {
    return;
  }

  const now = Date.now();
  const hour = 60 * 60 * 1000;

  const insertUser = db.prepare(`
    INSERT INTO users (username, email, display_name, password_hash, bio, avatar_url, role, is_verified, is_banned, theme_preference, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'user', 1, 0, 'light', ?)
  `);

  const mayaId = Number(
    insertUser.run(
      'maya.chen',
      'maya.chen@community.nanogram',
      'Maya Chen',
      'locked-showcase-profile',
      'Documentary photographer chasing morning shadows, quiet coffee counters, and coastal fog on 35mm.',
      '/src/assets/images/avatar_maya_1797926376310.jpg',
      now - 72 * hour
    ).lastInsertRowid
  );

  const marcusId = Number(
    insertUser.run(
      'marcus.hale',
      'marcus.hale@community.nanogram',
      'Marcus Hale',
      'locked-showcase-profile',
      'Architect & spatial designer. Documenting concrete, timber light wells, and rain-soaked streets.',
      '/src/assets/images/avatar_marcus_1797926376319.jpg',
      now - 48 * hour
    ).lastInsertRowid
  );

  const insertNantag = db.prepare(`
    INSERT OR IGNORE INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)
  `);
  insertNantag.run(mayaId, marcusId, now - 40 * hour);
  insertNantag.run(marcusId, mayaId, now - 38 * hour);

  const insertPost = db.prepare(`
    INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, shares_count, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const post1 = Number(
    insertPost.run(
      mayaId,
      'post',
      'First pour-over in Kyoto right as the morning grid hit the hinoki counter. Worth waking up at 6 AM.',
      '/src/assets/images/feed_tokyo_cafe_1797926375871.jpg',
      'image',
      4,
      now - 5 * hour
    ).lastInsertRowid
  );

  const post2 = Number(
    insertPost.run(
      marcusId,
      'post',
      'Diagonal noon light slicing across board-formed concrete and warm oak in the courtyard gallery.',
      '/src/assets/images/feed_architecture_glass_1797926376389.jpg',
      'image',
      7,
      now - 11 * hour
    ).lastInsertRowid
  );

  const post3 = Number(
    insertPost.run(
      mayaId,
      'post',
      'Low mist rolling over the headlands along the coastal trail just before dusk.',
      '/src/assets/images/feed_coastal_drive_1797926375618.jpg',
      'image',
      12,
      now - 22 * hour
    ).lastInsertRowid
  );

  const insight1 = Number(
    insertPost.run(
      marcusId,
      'insight',
      'After-rain cobblestones reflecting warm cafe windows. Evening walks always slow the tempo down.',
      '/src/assets/images/insight_night_street_1797926374871.jpg',
      'image',
      9,
      now - 3 * hour
    ).lastInsertRowid
  );

  const insight2 = Number(
    insertPost.run(
      mayaId,
      'insight',
      'Pacific ridge trail golden hour study — fog layer drifting past the cliffs.',
      '/src/assets/images/feed_coastal_drive_1797926375618.jpg',
      'image',
      6,
      now - 9 * hour
    ).lastInsertRowid
  );

  const insertChronicle = db.prepare(`
    INSERT INTO chronicles (user_id, caption, media_url, media_kind, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  insertChronicle.run(
    mayaId,
    'Morning pour-over & warm shutters in Kyoto.',
    '/src/assets/images/feed_tokyo_cafe_1797926375871.jpg',
    'image',
    now + CHRONICLE_TTL_MS - 2 * hour,
    now - 2 * hour
  );

  insertChronicle.run(
    marcusId,
    'Courtyard shadow study before closing.',
    '/src/assets/images/feed_architecture_glass_1797926376389.jpg',
    'image',
    now + CHRONICLE_TTL_MS - 1 * hour,
    now - 1 * hour
  );

  const insertLike = db.prepare('INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)');
  insertLike.run(marcusId, post1, now - 4 * hour);
  insertLike.run(mayaId, post2, now - 8 * hour);
  insertLike.run(marcusId, post3, now - 16 * hour);
  insertLike.run(mayaId, insight1, now - 2 * hour);
  insertLike.run(marcusId, insight2, now - 7 * hour);

  const insertComment = db.prepare('INSERT INTO comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)');
  insertComment.run(post1, marcusId, 'Those window slat shadows across the wood are unreal.', now - 4 * hour);
  insertComment.run(post2, mayaId, 'The olive tree balances the concrete geometry so cleanly.', now - 7 * hour);
  insertComment.run(insight1, mayaId, 'Love the warm tungsten reflection on the wet stone.', now - 90 * 60 * 1000);

  db.prepare(`
    INSERT INTO activity_logs (level, category, action, actor_username, target_label, details, ip_address, created_at)
    VALUES ('info', 'system', 'database_initialized', 'system', 'nanogram.db', ?, '127.0.0.1', ?)
  `).run('Auto-initialized SQLite tables and initial showcase community.', now);

  console.log('\n======================================================');
  console.log('[Nanogram DB] SQLite database initialized automatically');
  console.log(`[Nanogram DB] File: ${activeDbPath}`);
  if (HAS_ENV_ADMIN) {
    console.log('[Nanogram DB] Owner administrator login configured via environment variables.');
  } else {
    console.log('[Nanogram DB] Owner administrator setup is ready for one-time claiming.');
  }
  console.log('======================================================\n');
}
