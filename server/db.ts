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

    CREATE TABLE IF NOT EXISTS chronicle_views (
      chronicle_id INTEGER NOT NULL,
      viewer_id INTEGER NOT NULL,
      viewed_at INTEGER NOT NULL,
      PRIMARY KEY (chronicle_id, viewer_id),
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE,
      FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chronicle_views_chronicle ON chronicle_views(chronicle_id, viewed_at DESC);

    INSERT OR IGNORE INTO chronicle_views (chronicle_id, viewer_id, viewed_at)
    SELECT cr.chronicle_id, cr.user_id, cr.created_at
    FROM chronicle_reactions cr
    JOIN chronicles c ON c.id = cr.chronicle_id
    WHERE cr.user_id != c.user_id;

    INSERT OR IGNORE INTO chronicle_views (chronicle_id, viewer_id, viewed_at)
    SELECT cc.chronicle_id, cc.user_id, MIN(cc.created_at)
    FROM chronicle_comments cc
    JOIN chronicles c ON c.id = cc.chronicle_id
    WHERE cc.user_id != c.user_id
    GROUP BY cc.chronicle_id, cc.user_id;

    INSERT OR IGNORE INTO chronicle_views (chronicle_id, viewer_id, viewed_at)
    SELECT cpv.chronicle_id, cpv.user_id, cpv.created_at
    FROM chronicle_poll_votes cpv
    JOIN chronicles c ON c.id = cpv.chronicle_id
    WHERE cpv.user_id != c.user_id;

    CREATE TABLE IF NOT EXISTS chronicle_hidden_users (
      owner_id INTEGER NOT NULL,
      hidden_user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, hidden_user_id),
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (hidden_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chronicle_hidden_owner ON chronicle_hidden_users(owner_id);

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
      push_messages INTEGER NOT NULL DEFAULT 1,
      push_groups INTEGER NOT NULL DEFAULT 1,
      push_likes INTEGER NOT NULL DEFAULT 1,
      push_comments INTEGER NOT NULL DEFAULT 1,
      push_nantags INTEGER NOT NULL DEFAULT 1,
      push_shares INTEGER NOT NULL DEFAULT 1,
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
      music_url TEXT NOT NULL DEFAULT '',
      music_cover_url TEXT NOT NULL DEFAULT '',
      music_lyrics TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      sticker_id TEXT NOT NULL DEFAULT '',
      note_style TEXT NOT NULL DEFAULT 'bubble',
      clip_start_sec INTEGER NOT NULL DEFAULT 0,
      clip_length_sec INTEGER NOT NULL DEFAULT 30,
      audience TEXT NOT NULL DEFAULT 'public' CHECK(audience IN ('public', 'inner_circle')),
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_status_notes_expires ON status_notes(expires_at DESC);

    CREATE TABLE IF NOT EXISTS media_blobs (
      id TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pulse_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      theme_color TEXT NOT NULL DEFAULT '#2563eb',
      avatar_url TEXT NOT NULL DEFAULT '',
      pinned_message_id INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pulse_rooms_created ON pulse_rooms(created_at DESC);

    CREATE TABLE IF NOT EXISTS pulse_room_members (
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id),
      FOREIGN KEY (room_id) REFERENCES pulse_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pulse_room_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      author_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      media_url TEXT NOT NULL DEFAULT '',
      media_kind TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES pulse_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pulse_room_messages_room ON pulse_room_messages(room_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS pulse_room_reactions (
      message_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES pulse_room_messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      creator_id INTEGER NOT NULL,
      only_admins_send INTEGER NOT NULL DEFAULT 0,
      only_admins_edit INTEGER NOT NULL DEFAULT 1,
      invite_code TEXT NOT NULL UNIQUE,
      pinned_message_id INTEGER,
      theme_id TEXT NOT NULL DEFAULT 'berry',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'admin', 'member')),
      muted INTEGER NOT NULL DEFAULT 0,
      last_read_at INTEGER NOT NULL DEFAULT 0,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES group_chats(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id, group_id);

    CREATE TABLE IF NOT EXISTS group_polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      creator_id INTEGER NOT NULL,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      allow_multiple INTEGER NOT NULL DEFAULT 0,
      closed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (group_id) REFERENCES group_chats(id) ON DELETE CASCADE,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_poll_votes (
      poll_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      option_index INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, user_id, option_index),
      FOREIGN KEY (poll_id) REFERENCES group_polls(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      media_url TEXT,
      media_kind TEXT,
      reply_to_id INTEGER,
      view_once INTEGER NOT NULL DEFAULT 0,
      poll_id INTEGER,
      is_system INTEGER NOT NULL DEFAULT 0,
      edited_at INTEGER,
      unsent_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (group_id) REFERENCES group_chats(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (poll_id) REFERENCES group_polls(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages(group_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS group_message_reactions (
      message_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES group_messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_view_once_opens (
      message_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      opened_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES group_messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS shared_chronicle_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS shared_chronicle_members (
      thread_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      invited_by INTEGER NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (thread_id, user_id),
      FOREIGN KEY (thread_id) REFERENCES shared_chronicle_threads(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_shared_chronicle_members_user ON shared_chronicle_members(user_id, thread_id);

    CREATE TABLE IF NOT EXISTS dm_thread_prefs (
      owner_user_id INTEGER NOT NULL,
      peer_id INTEGER NOT NULL,
      theme_id TEXT NOT NULL DEFAULT 'berry',
      peer_nickname TEXT NOT NULL DEFAULT '',
      whisper_mode INTEGER NOT NULL DEFAULT 0,
      folder TEXT NOT NULL DEFAULT 'primary',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_marked_unread INTEGER NOT NULL DEFAULT 0,
      label TEXT NOT NULL DEFAULT '',
      mute_messages INTEGER NOT NULL DEFAULT 0,
      mute_calls INTEGER NOT NULL DEFAULT 0,
      reminder_at INTEGER,
      reminder_note TEXT NOT NULL DEFAULT '',
      deleted_before_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (owner_user_id, peer_id),
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (peer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS live_streams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'screen' CHECK(mode IN ('camera', 'screen')),
      screen_scope TEXT NOT NULL DEFAULT 'entire_screen' CHECK(screen_scope IN ('entire_screen', 'single_app')),
      audio_mode TEXT NOT NULL DEFAULT 'mic' CHECK(audio_mode IN ('none', 'device', 'mic', 'both')),
      facecam_mode TEXT NOT NULL DEFAULT 'off' CHECK(facecam_mode IN ('off', 'front', 'back')),
      show_touches INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'live' CHECK(status IN ('live', 'paused', 'ended')),
      audience TEXT NOT NULL DEFAULT 'public' CHECK(audience IN ('public', 'friends', 'inner_circle')),
      likes_count INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (host_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_streams_status ON live_streams(status, started_at DESC);

    CREATE TABLE IF NOT EXISTS live_stream_viewers (
      stream_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      PRIMARY KEY (stream_id, user_id),
      FOREIGN KEY (stream_id) REFERENCES live_streams(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS live_stream_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stream_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (stream_id) REFERENCES live_streams(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_stream_comments_stream ON live_stream_comments(stream_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS dismissed_suggestions (
      user_id INTEGER NOT NULL,
      target_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, target_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
    );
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
  if (!userCols.some((c) => c.name === 'website_url')) {
    db.exec("ALTER TABLE users ADD COLUMN website_url TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'profile_song_title')) {
    db.exec("ALTER TABLE users ADD COLUMN profile_song_title TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'profile_song_artist')) {
    db.exec("ALTER TABLE users ADD COLUMN profile_song_artist TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'profile_song_url')) {
    db.exec("ALTER TABLE users ADD COLUMN profile_song_url TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'profile_accent')) {
    db.exec("ALTER TABLE users ADD COLUMN profile_accent TEXT NOT NULL DEFAULT 'default'");
  }
  if (!userCols.some((c) => c.name === 'last_active_at')) {
    db.exec('ALTER TABLE users ADD COLUMN last_active_at INTEGER NOT NULL DEFAULT 0');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS post_feedback (
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('interested', 'not_interested')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_post_feedback_user ON post_feedback(user_id, status);
  `);

  const postCols = db.prepare('PRAGMA table_info(posts)').all() as Array<{ name: string }>;
  if (!postCols.some((c) => c.name === 'media_gallery')) {
    db.exec("ALTER TABLE posts ADD COLUMN media_gallery TEXT NOT NULL DEFAULT '[]'");
  }
  if (!postCols.some((c) => c.name === 'location')) {
    db.exec("ALTER TABLE posts ADD COLUMN location TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'is_pinned')) {
    db.exec('ALTER TABLE posts ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!postCols.some((c) => c.name === 'audio_url')) {
    db.exec("ALTER TABLE posts ADD COLUMN audio_url TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'audio_title')) {
    db.exec("ALTER TABLE posts ADD COLUMN audio_title TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'audio_artist')) {
    db.exec("ALTER TABLE posts ADD COLUMN audio_artist TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'audio_cover')) {
    db.exec("ALTER TABLE posts ADD COLUMN audio_cover TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'audio_start_sec')) {
    db.exec('ALTER TABLE posts ADD COLUMN audio_start_sec REAL NOT NULL DEFAULT 0');
  }
  if (!postCols.some((c) => c.name === 'audio_duration_sec')) {
    db.exec('ALTER TABLE posts ADD COLUMN audio_duration_sec REAL NOT NULL DEFAULT 15');
  }
  if (!postCols.some((c) => c.name === 'is_archived')) {
    db.exec('ALTER TABLE posts ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0');
  }
  if (!postCols.some((c) => c.name === 'hide_likes')) {
    db.exec('ALTER TABLE posts ADD COLUMN hide_likes INTEGER NOT NULL DEFAULT 0');
  }
  if (!postCols.some((c) => c.name === 'hide_shares')) {
    db.exec('ALTER TABLE posts ADD COLUMN hide_shares INTEGER NOT NULL DEFAULT 0');
  }
  if (!postCols.some((c) => c.name === 'comments_disabled')) {
    db.exec('ALTER TABLE posts ADD COLUMN comments_disabled INTEGER NOT NULL DEFAULT 0');
  }
  if (!postCols.some((c) => c.name === 'allow_reuse')) {
    db.exec('ALTER TABLE posts ADD COLUMN allow_reuse INTEGER NOT NULL DEFAULT 1');
  }
  if (!postCols.some((c) => c.name === 'fit_mode')) {
    db.exec("ALTER TABLE posts ADD COLUMN fit_mode TEXT NOT NULL DEFAULT 'cover'");
  }
  if (!postCols.some((c) => c.name === 'prompt_text')) {
    db.exec("ALTER TABLE posts ADD COLUMN prompt_text TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'poll_question')) {
    db.exec("ALTER TABLE posts ADD COLUMN poll_question TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'poll_option_a')) {
    db.exec("ALTER TABLE posts ADD COLUMN poll_option_a TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'poll_option_b')) {
    db.exec("ALTER TABLE posts ADD COLUMN poll_option_b TEXT NOT NULL DEFAULT ''");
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
  if (!messageCols.some((c) => c.name === 'view_once')) {
    db.exec('ALTER TABLE messages ADD COLUMN view_once INTEGER NOT NULL DEFAULT 0');
  }
  if (!messageCols.some((c) => c.name === 'viewed_once_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN viewed_once_at INTEGER');
  }
  if (!messageCols.some((c) => c.name === 'is_whisper')) {
    db.exec('ALTER TABLE messages ADD COLUMN is_whisper INTEGER NOT NULL DEFAULT 0');
  }
  if (!messageCols.some((c) => c.name === 'whisper_revealed_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN whisper_revealed_at INTEGER');
  }
  if (!messageCols.some((c) => c.name === 'is_forwarded')) {
    db.exec('ALTER TABLE messages ADD COLUMN is_forwarded INTEGER NOT NULL DEFAULT 0');
  }
  if (!messageCols.some((c) => c.name === 'shared_chronicle_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN shared_chronicle_id INTEGER');
  }

  const notifPrefCols = db.prepare('PRAGMA table_info(notification_prefs)').all() as Array<{ name: string }>;
  const prefFlagCols = [
    'push_messages',
    'push_groups',
    'push_likes',
    'push_comments',
    'push_nantags',
    'push_shares',
  ];
  for (const col of prefFlagCols) {
    if (!notifPrefCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE notification_prefs ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 1`);
    }
  }

  const noteCols = db.prepare('PRAGMA table_info(status_notes)').all() as Array<{ name: string }>;
  if (!noteCols.some((c) => c.name === 'music_url')) {
    db.exec("ALTER TABLE status_notes ADD COLUMN music_url TEXT NOT NULL DEFAULT ''");
  }
  if (!noteCols.some((c) => c.name === 'music_cover_url')) {
    db.exec("ALTER TABLE status_notes ADD COLUMN music_cover_url TEXT NOT NULL DEFAULT ''");
  }
  if (!noteCols.some((c) => c.name === 'music_lyrics')) {
    db.exec("ALTER TABLE status_notes ADD COLUMN music_lyrics TEXT NOT NULL DEFAULT ''");
  }
  if (!noteCols.some((c) => c.name === 'location')) {
    db.exec("ALTER TABLE status_notes ADD COLUMN location TEXT NOT NULL DEFAULT ''");
  }
  if (!noteCols.some((c) => c.name === 'sticker_id')) {
    db.exec("ALTER TABLE status_notes ADD COLUMN sticker_id TEXT NOT NULL DEFAULT ''");
  }
  if (!noteCols.some((c) => c.name === 'note_style')) {
    db.exec("ALTER TABLE status_notes ADD COLUMN note_style TEXT NOT NULL DEFAULT 'bubble'");
  }
  if (!noteCols.some((c) => c.name === 'clip_start_sec')) {
    db.exec('ALTER TABLE status_notes ADD COLUMN clip_start_sec INTEGER NOT NULL DEFAULT 0');
  }
  if (!noteCols.some((c) => c.name === 'clip_length_sec')) {
    db.exec('ALTER TABLE status_notes ADD COLUMN clip_length_sec INTEGER NOT NULL DEFAULT 30');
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
  if (!chronicleCols.some((c) => c.name === 'prompt_id')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN prompt_id TEXT NOT NULL DEFAULT ''");
  }
  if (!chronicleCols.some((c) => c.name === 'prompt_text')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN prompt_text TEXT NOT NULL DEFAULT ''");
  }
  if (!chronicleCols.some((c) => c.name === 'shared_thread_id')) {
    db.exec('ALTER TABLE chronicles ADD COLUMN shared_thread_id INTEGER');
  }

  const groupMemberCols = db.prepare('PRAGMA table_info(group_members)').all() as Array<{ name: string }>;
  if (!groupMemberCols.some((c) => c.name === 'nickname')) {
    db.exec("ALTER TABLE group_members ADD COLUMN nickname TEXT NOT NULL DEFAULT ''");
  }
  if (!groupMemberCols.some((c) => c.name === 'added_by_id')) {
    db.exec('ALTER TABLE group_members ADD COLUMN added_by_id INTEGER');
  }

  const groupChatCols = db.prepare('PRAGMA table_info(group_chats)').all() as Array<{ name: string }>;
  if (!groupChatCols.some((c) => c.name === 'quick_reaction')) {
    db.exec("ALTER TABLE group_chats ADD COLUMN quick_reaction TEXT NOT NULL DEFAULT '👍'");
  }

  const dmPrefCols = db.prepare('PRAGMA table_info(dm_thread_prefs)').all() as Array<{ name: string }>;
  if (!dmPrefCols.some((c) => c.name === 'folder')) {
    db.exec("ALTER TABLE dm_thread_prefs ADD COLUMN folder TEXT NOT NULL DEFAULT 'primary'");
  }
  if (!dmPrefCols.some((c) => c.name === 'is_pinned')) {
    db.exec('ALTER TABLE dm_thread_prefs ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!dmPrefCols.some((c) => c.name === 'is_marked_unread')) {
    db.exec('ALTER TABLE dm_thread_prefs ADD COLUMN is_marked_unread INTEGER NOT NULL DEFAULT 0');
  }
  if (!dmPrefCols.some((c) => c.name === 'label')) {
    db.exec("ALTER TABLE dm_thread_prefs ADD COLUMN label TEXT NOT NULL DEFAULT ''");
  }
  if (!dmPrefCols.some((c) => c.name === 'mute_messages')) {
    db.exec('ALTER TABLE dm_thread_prefs ADD COLUMN mute_messages INTEGER NOT NULL DEFAULT 0');
  }
  if (!dmPrefCols.some((c) => c.name === 'mute_calls')) {
    db.exec('ALTER TABLE dm_thread_prefs ADD COLUMN mute_calls INTEGER NOT NULL DEFAULT 0');
  }
  if (!dmPrefCols.some((c) => c.name === 'reminder_at')) {
    db.exec('ALTER TABLE dm_thread_prefs ADD COLUMN reminder_at INTEGER');
  }
  if (!dmPrefCols.some((c) => c.name === 'reminder_note')) {
    db.exec("ALTER TABLE dm_thread_prefs ADD COLUMN reminder_note TEXT NOT NULL DEFAULT ''");
  }
  if (!dmPrefCols.some((c) => c.name === 'deleted_before_at')) {
    db.exec('ALTER TABLE dm_thread_prefs ADD COLUMN deleted_before_at INTEGER NOT NULL DEFAULT 0');
  }
  if (!dmPrefCols.some((c) => c.name === 'custom_bg_url')) {
    db.exec("ALTER TABLE dm_thread_prefs ADD COLUMN custom_bg_url TEXT NOT NULL DEFAULT ''");
  }

  // Ensure users table has full_name, vibe_status, and badge_expires_at
  if (!userCols.some((c) => c.name === 'full_name')) {
    db.exec("ALTER TABLE users ADD COLUMN full_name TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE users SET full_name = display_name WHERE full_name = '' AND display_name != ''");
  }
  if (!userCols.some((c) => c.name === 'vibe_status')) {
    db.exec("ALTER TABLE users ADD COLUMN vibe_status TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'badge_expires_at')) {
    db.exec('ALTER TABLE users ADD COLUMN badge_expires_at INTEGER');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS badge_purchase_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK(payment_method IN ('mpesa', 'binance')),
      confirmation_message TEXT NOT NULL,
      screenshot_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      admin_note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      reviewed_by INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_badge_requests_user ON badge_purchase_requests(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_badge_requests_status ON badge_purchase_requests(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS monetization_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      credits_amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK(payment_method IN ('mpesa', 'binance')),
      full_name TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'rejected')),
      admin_note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      reviewed_by INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_monetization_redemptions_user ON monetization_redemptions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_monetization_redemptions_status ON monetization_redemptions(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS ads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER,
      chronicle_id INTEGER,
      advertiser_user_id INTEGER NOT NULL,
      placement TEXT NOT NULL CHECK(placement IN ('post', 'insight', 'chronicle')),
      caption TEXT NOT NULL DEFAULT '',
      media_url TEXT NOT NULL DEFAULT '',
      media_kind TEXT NOT NULL DEFAULT 'image' CHECK(media_kind IN ('image', 'video')),
      target_url TEXT NOT NULL DEFAULT '',
      cta_label TEXT NOT NULL DEFAULT 'Visit Site',
      algorithm TEXT NOT NULL DEFAULT 'balanced' CHECK(algorithm IN ('balanced', 'engagement', 'reach', 'boost')),
      frequency_every INTEGER NOT NULL DEFAULT 5,
      target_audience TEXT NOT NULL DEFAULT 'all' CHECK(target_audience IN ('all', 'high_engagement', 'new_users', 'creators')),
      priority INTEGER NOT NULL DEFAULT 5,
      is_active INTEGER NOT NULL DEFAULT 1,
      starts_at INTEGER NOT NULL,
      ends_at INTEGER,
      impressions_count INTEGER NOT NULL DEFAULT 0,
      clicks_count INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE SET NULL,
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE SET NULL,
      FOREIGN KEY (advertiser_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ads_active_placement ON ads(is_active, placement, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ads_advertiser ON ads(advertiser_user_id);
  `);

  // Ensure posts table has media_type, filter_used, and is_views_public (default private = 0)
  if (!postCols.some((c) => c.name === 'media_type')) {
    db.exec("ALTER TABLE posts ADD COLUMN media_type TEXT NOT NULL DEFAULT 'image'");
    db.exec("UPDATE posts SET media_type = media_kind WHERE media_kind != ''");
  }
  if (!postCols.some((c) => c.name === 'filter_used')) {
    db.exec("ALTER TABLE posts ADD COLUMN filter_used TEXT NOT NULL DEFAULT ''");
  }
  if (!postCols.some((c) => c.name === 'is_views_public')) {
    db.exec('ALTER TABLE posts ADD COLUMN is_views_public INTEGER NOT NULL DEFAULT 0');
  }

  // Ensure ads table supports pinning sponsored posts at the top of the feed
  const adCols = db.prepare('PRAGMA table_info(ads)').all() as Array<{ name: string }>;
  if (!adCols.some((c) => c.name === 'is_pinned_top')) {
    db.exec('ALTER TABLE ads ADD COLUMN is_pinned_top INTEGER NOT NULL DEFAULT 0');
  }

  // Ensure post_views table exists for real-time distinct viewer tracking on posts & insights
  db.exec(`
    CREATE TABLE IF NOT EXISTS post_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      viewer_id INTEGER NOT NULL,
      viewed_at INTEGER NOT NULL,
      UNIQUE(post_id, viewer_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_post_views_post_time ON post_views(post_id, viewed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_post_views_viewer ON post_views(viewer_id);
  `);

  // Ensure reposts table supports optional repost notes, independent copied_post_id, and users table supports repost restriction
  const repostCols = db.prepare('PRAGMA table_info(reposts)').all() as Array<{ name: string }>;
  if (!repostCols.some((c) => c.name === 'note')) {
    db.exec("ALTER TABLE reposts ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  }
  if (!repostCols.some((c) => c.name === 'copied_post_id')) {
    db.exec('ALTER TABLE reposts ADD COLUMN copied_post_id INTEGER');
  }
  const userColsForRepost = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userColsForRepost.some((c) => c.name === 'repost_restricted')) {
    db.exec('ALTER TABLE users ADD COLUMN repost_restricted INTEGER NOT NULL DEFAULT 0');
  }

  // Ensure posts table supports independent repost copies with original creator attribution
  if (!postCols.some((c) => c.name === 'original_post_id')) {
    db.exec('ALTER TABLE posts ADD COLUMN original_post_id INTEGER');
  }
  if (!postCols.some((c) => c.name === 'original_author_id')) {
    db.exec('ALTER TABLE posts ADD COLUMN original_author_id INTEGER');
  }

  // Ensure chronicles table supports independent repost copies with original creator attribution
  const chronicleColsForRepost = db.prepare('PRAGMA table_info(chronicles)').all() as Array<{ name: string }>;
  if (!chronicleColsForRepost.some((c) => c.name === 'original_chronicle_id')) {
    db.exec('ALTER TABLE chronicles ADD COLUMN original_chronicle_id INTEGER');
  }
  if (!chronicleColsForRepost.some((c) => c.name === 'original_author_id')) {
    db.exec('ALTER TABLE chronicles ADD COLUMN original_author_id INTEGER');
  }

  // Ensure insights table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS insights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      video_url TEXT NOT NULL,
      thumbnail_url TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      audio_track TEXT NOT NULL DEFAULT '',
      views_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_insights_user ON insights(user_id, created_at DESC);
  `);
  // Seed/sync any existing insight-type posts into insights table if empty
  try {
    db.exec(`
      INSERT OR IGNORE INTO insights (id, user_id, video_url, thumbnail_url, caption, audio_track, views_count, created_at)
      SELECT id, user_id, media_url, media_url, caption, '', 0, created_at
      FROM posts
      WHERE post_type = 'insight';
    `);
  } catch {
    // ignore conflict
  }

  // Ensure likes table has target_id and target_type
  const likeCols = db.prepare('PRAGMA table_info(likes)').all() as Array<{ name: string }>;
  if (!likeCols.some((c) => c.name === 'target_id')) {
    db.exec("ALTER TABLE likes ADD COLUMN target_id INTEGER");
    db.exec("UPDATE likes SET target_id = post_id WHERE target_id IS NULL");
  }
  if (!likeCols.some((c) => c.name === 'target_type')) {
    db.exec("ALTER TABLE likes ADD COLUMN target_type TEXT NOT NULL DEFAULT 'post'");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_likes_target ON likes(target_type, target_id, user_id)");

  // Ensure comments table has target_id, target_type, content, media_url, sticker
  const commentCols = db.prepare('PRAGMA table_info(comments)').all() as Array<{ name: string }>;
  if (!commentCols.some((c) => c.name === 'target_id')) {
    db.exec("ALTER TABLE comments ADD COLUMN target_id INTEGER");
    db.exec("UPDATE comments SET target_id = post_id WHERE target_id IS NULL");
  }
  if (!commentCols.some((c) => c.name === 'media_url')) {
    db.exec("ALTER TABLE comments ADD COLUMN media_url TEXT NOT NULL DEFAULT ''");
  }
  if (!commentCols.some((c) => c.name === 'sticker')) {
    db.exec("ALTER TABLE comments ADD COLUMN sticker TEXT NOT NULL DEFAULT ''");
  }

  // Ensure app_updates table exists for admin-published version/link/message alerts
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_updates (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      download_url TEXT NOT NULL DEFAULT '',
      is_published INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
  `);
  if (!commentCols.some((c) => c.name === 'target_type')) {
    db.exec("ALTER TABLE comments ADD COLUMN target_type TEXT NOT NULL DEFAULT 'post'");
  }
  if (!commentCols.some((c) => c.name === 'content')) {
    db.exec("ALTER TABLE comments ADD COLUMN content TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE comments SET content = body WHERE content = '' AND body != ''");
  }
  if (!commentCols.some((c) => c.name === 'parent_comment_id')) {
    db.exec('ALTER TABLE comments ADD COLUMN parent_comment_id INTEGER');
  }
  if (!commentCols.some((c) => c.name === 'edited_at')) {
    db.exec('ALTER TABLE comments ADD COLUMN edited_at INTEGER');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_comments_target ON comments(target_type, target_id, created_at ASC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_comment_id, created_at ASC)');

  db.exec(`
    CREATE TABLE IF NOT EXISTS comment_likes (
      user_id INTEGER NOT NULL,
      comment_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, comment_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);

    CREATE TABLE IF NOT EXISTS post_poll_votes (
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      choice TEXT NOT NULL CHECK(choice IN ('a', 'b')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_post_poll_votes_post ON post_poll_votes(post_id);
  `);

  // Ensure follows table exists (synced with nantags)
  db.exec(`
    CREATE TABLE IF NOT EXISTS follows (
      follower_id INTEGER NOT NULL,
      following_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, following_id),
      FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows(follower_id);
    CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);
  `);
  try {
    db.exec(`
      INSERT OR IGNORE INTO follows (follower_id, following_id, created_at)
      SELECT follower_id, following_id, created_at FROM nantags;
    `);
  } catch {
    // ignore conflict
  }

  // --- Additive migrations for verified badge currency quotes ---
  const badgeReqCols = db.prepare('PRAGMA table_info(badge_purchase_requests)').all() as Array<{ name: string }>;
  if (!badgeReqCols.some((c) => c.name === 'selected_currency')) {
    db.exec("ALTER TABLE badge_purchase_requests ADD COLUMN selected_currency TEXT NOT NULL DEFAULT 'KES'");
  }
  if (!badgeReqCols.some((c) => c.name === 'quoted_amount')) {
    db.exec("ALTER TABLE badge_purchase_requests ADD COLUMN quoted_amount TEXT NOT NULL DEFAULT ''");
  }

  // --- Additive migrations for streaks, XP, referrals, and vibe song title ---
  const refreshedUserCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!refreshedUserCols.some((c) => c.name === 'streak_count')) {
    db.exec('ALTER TABLE users ADD COLUMN streak_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!refreshedUserCols.some((c) => c.name === 'xp_points')) {
    db.exec('ALTER TABLE users ADD COLUMN xp_points INTEGER NOT NULL DEFAULT 0');
  }
  if (!refreshedUserCols.some((c) => c.name === 'last_checkin_date')) {
    db.exec("ALTER TABLE users ADD COLUMN last_checkin_date TEXT NOT NULL DEFAULT ''");
  }
  if (!refreshedUserCols.some((c) => c.name === 'vibe_song_title')) {
    db.exec("ALTER TABLE users ADD COLUMN vibe_song_title TEXT NOT NULL DEFAULT ''");
  }
  if (!refreshedUserCols.some((c) => c.name === 'referred_by_user_id')) {
    db.exec('ALTER TABLE users ADD COLUMN referred_by_user_id INTEGER');
  }

  // --- Rolling 30-day username change tracking ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS username_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      old_username TEXT NOT NULL,
      new_username TEXT NOT NULL,
      changed_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_username_changes_user_time ON username_changes(user_id, changed_at DESC);
  `);

  // --- Time-Capsule Chronicles support ---
  const timeCapsuleChronicleCols = db.prepare('PRAGMA table_info(chronicles)').all() as Array<{ name: string }>;
  if (!timeCapsuleChronicleCols.some((c) => c.name === 'unlock_at')) {
    db.exec('ALTER TABLE chronicles ADD COLUMN unlock_at INTEGER');
  }
  if (!timeCapsuleChronicleCols.some((c) => c.name === 'is_unlocked_notified')) {
    db.exec('ALTER TABLE chronicles ADD COLUMN is_unlocked_notified INTEGER NOT NULL DEFAULT 0');
  }
  if (!timeCapsuleChronicleCols.some((c) => c.name === 'teaser_caption')) {
    db.exec("ALTER TABLE chronicles ADD COLUMN teaser_caption TEXT NOT NULL DEFAULT ''");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS chronicle_unlock_subscriptions (
      chronicle_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (chronicle_id, user_id),
      FOREIGN KEY (chronicle_id) REFERENCES chronicles(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // --- Pulse Rooms avatar & pinned broadcast support ---
  const pulseRoomCols = db.prepare('PRAGMA table_info(pulse_rooms)').all() as Array<{ name: string }>;
  if (!pulseRoomCols.some((c) => c.name === 'avatar_url')) {
    db.exec("ALTER TABLE pulse_rooms ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''");
  }
  if (!pulseRoomCols.some((c) => c.name === 'pinned_message_id')) {
    db.exec('ALTER TABLE pulse_rooms ADD COLUMN pinned_message_id INTEGER');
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
