-- Nanogram Managed PostgreSQL REST API Schema (Idempotent Migration)
-- Safe to run repeatedly on deploy or via psql "$DATABASE_URL" -f sql/migrations/001_init.sql

CREATE SCHEMA IF NOT EXISTS nanogram_api;

CREATE TABLE IF NOT EXISTS nanogram_api.schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Core user accounts with soft delete support
CREATE TABLE IF NOT EXISTS nanogram_api.users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pg_users_active_username
  ON nanogram_api.users (LOWER(username))
  WHERE deleted_at IS NULL;

-- Extended user profiles
CREATE TABLE IF NOT EXISTS nanogram_api.profiles (
  user_id BIGINT PRIMARY KEY REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Rotatable, revocable refresh token hashes (never stores raw tokens)
CREATE TABLE IF NOT EXISTS nanogram_api.refresh_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_refresh_tokens_user
  ON nanogram_api.refresh_tokens (user_id)
  WHERE revoked_at IS NULL;

-- Follows graph
CREATE TABLE IF NOT EXISTS nanogram_api.follows (
  follower_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  following_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_follows_following
  ON nanogram_api.follows (following_id, created_at DESC);

-- Posts with soft delete support
CREATE TABLE IF NOT EXISTS nanogram_api.posts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  caption TEXT NOT NULL DEFAULT '',
  media_url TEXT NOT NULL,
  media_kind TEXT NOT NULL DEFAULT 'image' CHECK (media_kind IN ('image', 'video')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pg_posts_active_created
  ON nanogram_api.posts (created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pg_posts_user_created
  ON nanogram_api.posts (user_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Likes
CREATE TABLE IF NOT EXISTS nanogram_api.likes (
  user_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  post_id BIGINT NOT NULL REFERENCES nanogram_api.posts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_likes_post
  ON nanogram_api.likes (post_id);

-- Comments with soft delete support
CREATE TABLE IF NOT EXISTS nanogram_api.comments (
  id BIGSERIAL PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES nanogram_api.posts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pg_comments_post_active
  ON nanogram_api.comments (post_id, created_at ASC)
  WHERE deleted_at IS NULL;

-- Direct messages with soft delete support
CREATE TABLE IF NOT EXISTS nanogram_api.messages (
  id BIGSERIAL PRIMARY KEY,
  sender_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  receiver_id BIGINT NOT NULL REFERENCES nanogram_api.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  media_url TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CHECK (sender_id <> receiver_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_messages_pair_active
  ON nanogram_api.messages (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id), created_at ASC)
  WHERE deleted_at IS NULL;

INSERT INTO nanogram_api.schema_migrations (id)
VALUES ('001_init')
ON CONFLICT (id) DO NOTHING;
