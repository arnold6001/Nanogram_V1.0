# Nanogram Managed PostgreSQL API Setup

## Important: Avoiding Data Loss on Render

> **Render Free PostgreSQL expires after 30 days** (with a 14-day grace period to upgrade before deletion).  
> To store users, posts, comments, likes, follows, and messages **permanently**, upgrade the PostgreSQL database to a **paid plan** (e.g., Render `basic-256mb` or higher) **or** use another permanent managed Postgres provider (such as Supabase or Neon) before real users sign up.

---

## 1. Environment Variables (Server-Side Only)

Configure these in **Render → Your Web Service → Environment** (never expose them in client code or `VITE_` variables):

- `DATABASE_URL` — Internal Database URL from Render Postgres (auto-wired by `render.yaml`)
- `DATABASE_SSL` — `true` (enables SSL for external/managed PostgreSQL)
- `JWT_ACCESS_SECRET` — Strong random secret (Render generates this via `generateValue: true`)
- `JWT_REFRESH_SECRET` — Separate strong random secret (Render generates this via `generateValue: true`)
- `CORS_ALLOWED_ORIGINS` — Optional comma-separated extra origins (by default `https://https-nanogram-7761-onrender-com.onrender.com` and `https://nanogram-7761.onrender.com` are already allowed)

---

## 2. Idempotent SQL Migrations

Migrations run automatically on startup when `DATABASE_URL` is configured, and you can also run them manually any time:

```bash
psql "$DATABASE_URL" -f sql/migrations/001_init.sql
```

This safely creates the `nanogram_api` schema and tables with `CREATE TABLE IF NOT EXISTS`:
- `nanogram_api.users` (includes `deleted_at` soft delete)
- `nanogram_api.profiles`
- `nanogram_api.refresh_tokens` (stores only SHA-256 hashes, supports rotation & revocation)
- `nanogram_api.follows`
- `nanogram_api.posts` (includes `deleted_at` soft delete)
- `nanogram_api.likes`
- `nanogram_api.comments` (includes `deleted_at` soft delete)
- `nanogram_api.messages` (includes `deleted_at` soft delete)

---

## 3. REST API Endpoints (`/api/v2`)

### Auth (bcrypt + JWT Access & Refresh Tokens)
- `POST /api/v2/auth/register` — Create account & profile, returns `{ user, accessToken, refreshToken }`
- `POST /api/v2/auth/login` — Authenticate active user, returns `{ user, accessToken, refreshToken }`
- `POST /api/v2/auth/refresh` — Rotate refresh token for a new access + refresh pair
- `POST /api/v2/auth/logout` — Revoke refresh token
- `GET /api/v2/auth/me` — Fetch authenticated user profile (`Authorization: Bearer <accessToken>`)
- `DELETE /api/v2/auth/me` — Soft-delete account (`deleted_at = NOW()`) and revoke sessions
- `POST /api/v2/auth/restore` — Restore a soft-deleted account using valid credentials

### Social & Messaging (Soft Deletes + Ownership Checks)
- `GET /api/v2/health` — Verify live PostgreSQL connectivity
- `GET /api/v2/profiles/:username` & `PATCH /api/v2/profiles/me`
- `POST /api/v2/follows/:userId` & `DELETE /api/v2/follows/:userId`
- `GET /api/v2/posts`, `POST /api/v2/posts`, `GET /api/v2/posts/:id`, `PATCH /api/v2/posts/:id`, `DELETE /api/v2/posts/:id` (soft delete), `POST /api/v2/posts/:id/restore`
- `POST /api/v2/posts/:id/like` & `DELETE /api/v2/posts/:id/like`
- `GET /api/v2/posts/:id/comments`, `POST /api/v2/posts/:id/comments`, `DELETE /api/v2/comments/:id` (soft delete)
- `GET /api/v2/messages/:peerId`, `POST /api/v2/messages`, `DELETE /api/v2/messages/:id` (soft delete)

---

## 4. Off-Site `pg_dump` Backups

Run on a schedule (e.g., daily Render Cron Job or CI/CD runner) using a secret `DATABASE_URL`:

```bash
export DATABASE_URL="postgres://..."
export BACKUP_DIR="./pg-backups"
export RETENTION_DAYS=30
bash scripts/backup-postgres.sh
```

Store the resulting `.sql.gz` file off-site (private encrypted S3/R2 bucket or Backblaze B2). Keep photos and videos in object storage (or MEGA cloud media storage already built into Nanogram) rather than the web container filesystem.
