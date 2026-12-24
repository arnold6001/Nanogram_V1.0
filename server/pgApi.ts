import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import path from 'path';
import { Pool } from 'pg';
import { z } from 'zod';
import { ROOT_DIR } from './config.ts';

const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_TTL = '30d';
const REFRESH_TOKEN_MS = 30 * 24 * 60 * 60 * 1000;
const BCRYPT_ROUNDS = 12;

// Fallback secrets live strictly in process memory for local preview before env vars are set
const EPHEMERAL_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');

const DEFAULT_ALLOWED_ORIGINS = [
  'https://https-nanogram-7761-onrender-com.onrender.com',
  'https://nanogram-7761.onrender.com',
];

function getAccessSecret(): string {
  return (process.env.JWT_ACCESS_SECRET || '').trim() || EPHEMERAL_ACCESS_SECRET;
}

function getRefreshSecret(): string {
  return (process.env.JWT_REFRESH_SECRET || '').trim() || EPHEMERAL_REFRESH_SECRET;
}

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
  const extra = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const origin of extra) allowed.add(origin);
  if (process.env.APP_URL) {
    allowed.add(process.env.APP_URL.trim().replace(/\/+$/, ''));
  }
  if (process.env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
  }
  return allowed;
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function safeHttpUrl(value: string): boolean {
  if (!value) return true;
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const optionalUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(safeHttpUrl, 'Only http/https or relative URLs are allowed.')
  .optional()
  .default('');

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._]{3,30}$/, 'Username must be 3-30 lowercase letters, numbers, dots, or underscores.'),
  email: z.string().trim().toLowerCase().email().max(180),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  displayName: z.string().trim().min(1).max(60),
});

const loginSchema = z.object({
  identifier: z.string().trim().toLowerCase().min(1).max(180),
  password: z.string().min(1).max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(2000),
});

const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  bio: z.string().trim().max(240).optional(),
  avatarUrl: optionalUrlSchema.optional(),
  website: optionalUrlSchema.optional(),
  isPrivate: z.boolean().optional(),
});

const createPostSchema = z.object({
  caption: z.string().trim().max(1000).default(''),
  mediaUrl: z.string().trim().min(1).max(1000).refine(safeHttpUrl, 'Invalid media URL.'),
  mediaKind: z.enum(['image', 'video']).default('image'),
});

const updatePostSchema = z.object({
  caption: z.string().trim().max(1000),
});

const commentSchema = z.object({
  body: z.string().trim().min(1).max(500),
});

const messageSchema = z.object({
  receiverId: z.coerce.number().int().positive(),
  body: z.string().trim().max(2000).default(''),
  mediaUrl: optionalUrlSchema.optional(),
});

interface JwtAccessPayload {
  sub: string;
  username: string;
  role: 'user' | 'admin';
  typ: 'access';
}

interface JwtRefreshPayload {
  sub: string;
  jti: string;
  typ: 'refresh';
}

interface AuthedRequest extends Request {
  pgUser?: {
    id: number;
    username: string;
    role: 'user' | 'admin';
  };
}

let apiPool: Pool | null = null;
let migrationsApplied = false;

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
    // Enable SSL by default for managed PostgreSQL hosts
  }
  return true;
}

function getApiPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (!apiPool) {
    apiPool = new Pool({
      connectionString: url,
      max: Number(process.env.PG_API_POOL_MAX || 8),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 12_000,
      ssl: shouldUseSsl(url)
        ? { rejectUnauthorized: process.env.DATABASE_SSL_STRICT === 'true' }
        : false,
    });
    apiPool.on('error', (err) => {
      console.error('[Nanogram PG API] Pool error:', err.message);
    });
  }
  return apiPool;
}

export async function ensurePgApiMigrations(): Promise<boolean> {
  const pool = getApiPool();
  if (!pool) return false;
  if (migrationsApplied) return true;

  const migrationPath = path.resolve(ROOT_DIR, 'sql', 'migrations', '001_init.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  const client = await pool.connect();
  try {
    await client.query(sql);
    migrationsApplied = true;
    console.log('[Nanogram PG API] Idempotent migration 001_init.sql verified.');
    return true;
  } finally {
    client.release();
  }
}

// Simple per-IP sliding window limiter for auth routes
const authAttempts = new Map<string, number[]>();
function authRateLimit(req: Request, res: Response, next: NextFunction): void {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const maxAttempts = 25;
  const recent = (authAttempts.get(key) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxAttempts) {
    res.status(429).json({ error: 'Too many authentication attempts. Please wait a minute.' });
    return;
  }
  recent.push(now);
  authAttempts.set(key, recent);
  next();
}

function strictCors(req: Request, res: Response, next: NextFunction): void {
  const origin = (req.headers.origin || '').trim().replace(/\/+$/, '');
  const allowed = getAllowedOrigins();
  res.setHeader('Vary', 'Origin');

  if (origin) {
    if (!allowed.has(origin)) {
      if (req.method === 'OPTIONS') {
        res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
        return;
      }
      res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

async function requireDatabase(_req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!getDatabaseUrl()) {
    res.status(503).json({
      error: 'DATABASE_URL is not configured. Connect a managed PostgreSQL database to use /api/v2.',
    });
    return;
  }
  try {
    await ensurePgApiMigrations();
    next();
  } catch (err) {
    res.status(503).json({ error: `PostgreSQL unavailable: ${(err as Error).message}` });
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Bearer access token.' });
    return;
  }
  const token = header.slice(7).trim();
  try {
    const decoded = jwt.verify(token, getAccessSecret()) as JwtAccessPayload;
    if (decoded.typ !== 'access' || !decoded.sub) {
      res.status(401).json({ error: 'Invalid access token.' });
      return;
    }
    const pool = getApiPool();
    if (!pool) {
      res.status(503).json({ error: 'PostgreSQL unavailable.' });
      return;
    }
    const check = await pool.query<{ id: string; username: string; role: 'user' | 'admin' }>(
      `SELECT id, username, role FROM nanogram_api.users WHERE id = $1 AND deleted_at IS NULL`,
      [Number(decoded.sub)]
    );
    const user = check.rows[0];
    if (!user) {
      res.status(401).json({ error: 'Account not found or deactivated.' });
      return;
    }
    req.pgUser = { id: Number(user.id), username: user.username, role: user.role };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired access token.' });
  }
}

async function issueTokenPair(
  pool: Pool,
  user: { id: number; username: string; role: 'user' | 'admin' }
): Promise<{ accessToken: string; refreshToken: string }> {
  const accessToken = jwt.sign(
    { sub: String(user.id), username: user.username, role: user.role, typ: 'access' } satisfies JwtAccessPayload,
    getAccessSecret(),
    { expiresIn: ACCESS_TOKEN_TTL }
  );
  const jti = crypto.randomUUID();
  const refreshToken = jwt.sign(
    { sub: String(user.id), jti, typ: 'refresh' } satisfies JwtRefreshPayload,
    getRefreshSecret(),
    { expiresIn: REFRESH_TOKEN_TTL }
  );
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_MS);
  await pool.query(
    `INSERT INTO nanogram_api.refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [user.id, hashToken(refreshToken), expiresAt]
  );
  return { accessToken, refreshToken };
}

function parsePositiveId(raw: string | string[] | undefined): number | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val || !/^\d+$/.test(val)) return null;
  const num = Number(val);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

const router = express.Router();
router.use(strictCors);

// Health endpoint (does not expose connection strings or secrets)
router.get('/health', async (_req, res) => {
  const pool = getApiPool();
  if (!pool) {
    res.status(503).json({
      ok: false,
      configured: false,
      service: 'nanogram-pg-api',
      note: 'Set DATABASE_URL (SSL enabled) to activate the external managed PostgreSQL REST API.',
    });
    return;
  }
  try {
    await ensurePgApiMigrations();
    await pool.query('SELECT 1');
    res.json({ ok: true, configured: true, service: 'nanogram-pg-api', schema: 'nanogram_api' });
  } catch (err) {
    res.status(503).json({ ok: false, configured: true, error: (err as Error).message });
  }
});

// All remaining endpoints require DATABASE_URL + idempotent migrations applied
router.use(requireDatabase);

// --- AUTH ---
router.post('/auth/register', authRateLimit, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }
  const { username, email, password, displayName } = parsed.data;
  const pool = getApiPool()!;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await client.query<{
      id: string;
      username: string;
      email: string;
      role: 'user' | 'admin';
      is_verified: boolean;
      created_at: string;
    }>(
      `INSERT INTO nanogram_api.users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, role, is_verified, created_at`,
      [username, email, passwordHash]
    );
    const userRow = created.rows[0];
    await client.query(
      `INSERT INTO nanogram_api.profiles (user_id, display_name) VALUES ($1, $2)`,
      [Number(userRow.id), displayName]
    );
    await client.query('COMMIT');
    const user = {
      id: Number(userRow.id),
      username: userRow.username,
      email: userRow.email,
      displayName,
      role: userRow.role,
      isVerified: userRow.is_verified,
      createdAt: userRow.created_at,
    };
    const tokens = await issueTokenPair(pool, user);
    res.status(201).json({ user, ...tokens });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      res.status(409).json({ error: 'An account with that username or email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Failed to create account.' });
  } finally {
    client.release();
  }
});

router.post('/auth/login', authRateLimit, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your username/email and password.' });
    return;
  }
  const { identifier, password } = parsed.data;
  const pool = getApiPool()!;
  const found = await pool.query<{
    id: string;
    username: string;
    email: string;
    password_hash: string;
    role: 'user' | 'admin';
    is_verified: boolean;
    deleted_at: string | null;
    display_name: string | null;
    bio: string | null;
    avatar_url: string | null;
  }>(
    `SELECT u.id, u.username, u.email, u.password_hash, u.role, u.is_verified, u.deleted_at,
            p.display_name, p.bio, p.avatar_url
     FROM nanogram_api.users u
     LEFT JOIN nanogram_api.profiles p ON p.user_id = u.id
     WHERE LOWER(u.username) = $1 OR LOWER(u.email) = $1
     LIMIT 1`,
    [identifier]
  );
  const row = found.rows[0];
  if (!row) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  const match = await bcrypt.compare(password, row.password_hash);
  if (!match) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  if (row.deleted_at) {
    res.status(403).json({
      error: 'This account is soft-deleted. Call POST /api/v2/auth/restore with your credentials to reactivate it.',
    });
    return;
  }
  const user = {
    id: Number(row.id),
    username: row.username,
    email: row.email,
    displayName: row.display_name || row.username,
    bio: row.bio || '',
    avatarUrl: row.avatar_url || '',
    role: row.role,
    isVerified: row.is_verified,
  };
  const tokens = await issueTokenPair(pool, user);
  res.json({ user, ...tokens });
});

router.post('/auth/refresh', authRateLimit, async (req, res) => {
  const parsed = refreshSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'refreshToken is required.' });
    return;
  }
  const pool = getApiPool()!;
  let decoded: JwtRefreshPayload;
  try {
    decoded = jwt.verify(parsed.data.refreshToken, getRefreshSecret()) as JwtRefreshPayload;
    if (decoded.typ !== 'refresh' || !decoded.sub) throw new Error('bad token');
  } catch {
    res.status(401).json({ error: 'Invalid or expired refresh token.' });
    return;
  }

  const tokenHash = hashToken(parsed.data.refreshToken);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rowRes = await client.query<{
      id: string;
      user_id: string;
      username: string;
      role: 'user' | 'admin';
    }>(
      `SELECT rt.id, rt.user_id, u.username, u.role
       FROM nanogram_api.refresh_tokens rt
       JOIN nanogram_api.users u ON u.id = rt.user_id
       WHERE rt.token_hash = $1
         AND rt.revoked_at IS NULL
         AND rt.expires_at > NOW()
         AND u.deleted_at IS NULL
       FOR UPDATE`,
      [tokenHash]
    );
    const tokenRow = rowRes.rows[0];
    if (!tokenRow) {
      await client.query('ROLLBACK');
      res.status(401).json({ error: 'Refresh token revoked or expired.' });
      return;
    }
    await client.query(
      `UPDATE nanogram_api.refresh_tokens SET revoked_at = NOW() WHERE id = $1`,
      [Number(tokenRow.id)]
    );
    await client.query('COMMIT');
    const tokens = await issueTokenPair(pool, {
      id: Number(tokenRow.user_id),
      username: tokenRow.username,
      role: tokenRow.role,
    });
    res.json(tokens);
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Failed to refresh session.' });
  } finally {
    client.release();
  }
});

router.post('/auth/logout', async (req, res) => {
  const parsed = refreshSchema.safeParse(req.body);
  if (parsed.success) {
    const pool = getApiPool()!;
    await pool.query(
      `UPDATE nanogram_api.refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hashToken(parsed.data.refreshToken)]
    );
  }
  res.json({ ok: true });
});

router.get('/auth/me', requireAuth, async (req: AuthedRequest, res) => {
  const pool = getApiPool()!;
  const found = await pool.query(
    `SELECT u.id, u.username, u.email, u.role, u.is_verified, u.created_at,
            p.display_name, p.bio, p.avatar_url, p.website, p.is_private
     FROM nanogram_api.users u
     LEFT JOIN nanogram_api.profiles p ON p.user_id = u.id
     WHERE u.id = $1 AND u.deleted_at IS NULL`,
    [req.pgUser!.id]
  );
  const row = found.rows[0];
  if (!row) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({
    user: {
      id: Number(row.id),
      username: row.username,
      email: row.email,
      displayName: row.display_name || row.username,
      bio: row.bio || '',
      avatarUrl: row.avatar_url || '',
      website: row.website || '',
      isPrivate: Boolean(row.is_private),
      role: row.role,
      isVerified: Boolean(row.is_verified),
      createdAt: row.created_at,
    },
  });
});

// Soft delete account (preserves row with deleted_at so accounts aren't accidentally wiped)
router.delete('/auth/me', requireAuth, async (req: AuthedRequest, res) => {
  const pool = getApiPool()!;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE nanogram_api.users SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [req.pgUser!.id]
    );
    await client.query(
      `UPDATE nanogram_api.refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
      [req.pgUser!.id]
    );
    await client.query('COMMIT');
    res.json({ ok: true, softDeleted: true });
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Failed to deactivate account.' });
  } finally {
    client.release();
  }
});

// Restore soft-deleted account using valid credentials
router.post('/auth/restore', authRateLimit, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your username/email and password.' });
    return;
  }
  const pool = getApiPool()!;
  const found = await pool.query<{
    id: string;
    username: string;
    password_hash: string;
    role: 'user' | 'admin';
  }>(
    `SELECT id, username, password_hash, role
     FROM nanogram_api.users
     WHERE LOWER(username) = $1 OR LOWER(email) = $1
     LIMIT 1`,
    [parsed.data.identifier]
  );
  const row = found.rows[0];
  if (!row || !(await bcrypt.compare(parsed.data.password, row.password_hash))) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  await pool.query(
    `UPDATE nanogram_api.users SET deleted_at = NULL, updated_at = NOW() WHERE id = $1`,
    [Number(row.id)]
  );
  const tokens = await issueTokenPair(pool, {
    id: Number(row.id),
    username: row.username,
    role: row.role,
  });
  res.json({ ok: true, restored: true, ...tokens });
});

// --- PROFILES ---
router.get('/profiles/:username', async (req, res) => {
  const username = String(req.params.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._]{3,30}$/.test(username)) {
    res.status(400).json({ error: 'Invalid username.' });
    return;
  }
  const pool = getApiPool()!;
  const result = await pool.query(
    `SELECT u.id, u.username, u.is_verified, u.created_at,
            p.display_name, p.bio, p.avatar_url, p.website, p.is_private,
            (SELECT COUNT(*)::int FROM nanogram_api.follows f WHERE f.following_id = u.id) AS followers_count,
            (SELECT COUNT(*)::int FROM nanogram_api.follows f WHERE f.follower_id = u.id) AS following_count,
            (SELECT COUNT(*)::int FROM nanogram_api.posts po WHERE po.user_id = u.id AND po.deleted_at IS NULL) AS posts_count
     FROM nanogram_api.users u
     LEFT JOIN nanogram_api.profiles p ON p.user_id = u.id
     WHERE LOWER(u.username) = $1 AND u.deleted_at IS NULL
     LIMIT 1`,
    [username]
  );
  const row = result.rows[0];
  if (!row) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }
  res.json({
    profile: {
      id: Number(row.id),
      username: row.username,
      displayName: row.display_name || row.username,
      bio: row.bio || '',
      avatarUrl: row.avatar_url || '',
      website: row.website || '',
      isPrivate: Boolean(row.is_private),
      isVerified: Boolean(row.is_verified),
      followersCount: row.followers_count,
      followingCount: row.following_count,
      postsCount: row.posts_count,
      createdAt: row.created_at,
    },
  });
});

router.patch('/profiles/me', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
    return;
  }
  const pool = getApiPool()!;
  const d = parsed.data;
  const result = await pool.query(
    `UPDATE nanogram_api.profiles
     SET display_name = COALESCE($1, display_name),
         bio = COALESCE($2, bio),
         avatar_url = COALESCE($3, avatar_url),
         website = COALESCE($4, website),
         is_private = COALESCE($5, is_private),
         updated_at = NOW()
     WHERE user_id = $6
     RETURNING display_name, bio, avatar_url, website, is_private, updated_at`,
    [
      d.displayName ?? null,
      d.bio ?? null,
      d.avatarUrl ?? null,
      d.website ?? null,
      d.isPrivate ?? null,
      req.pgUser!.id,
    ]
  );
  res.json({ profile: result.rows[0] });
});

// --- FOLLOWS ---
router.post('/follows/:userId', requireAuth, async (req: AuthedRequest, res) => {
  const targetId = parsePositiveId(req.params.userId);
  if (!targetId || targetId === req.pgUser!.id) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const pool = getApiPool()!;
  const exists = await pool.query(
    `SELECT 1 FROM nanogram_api.users WHERE id = $1 AND deleted_at IS NULL`,
    [targetId]
  );
  if (!exists.rowCount) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  await pool.query(
    `INSERT INTO nanogram_api.follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.pgUser!.id, targetId]
  );
  res.json({ ok: true, following: true });
});

router.delete('/follows/:userId', requireAuth, async (req: AuthedRequest, res) => {
  const targetId = parsePositiveId(req.params.userId);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const pool = getApiPool()!;
  await pool.query(
    `DELETE FROM nanogram_api.follows WHERE follower_id = $1 AND following_id = $2`,
    [req.pgUser!.id, targetId]
  );
  res.json({ ok: true, following: false });
});

// --- POSTS (with soft delete & restore) ---
router.get('/posts', async (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const offset = Math.max(0, Number(req.query.offset || 0));
  const pool = getApiPool()!;
  const result = await pool.query(
    `SELECT p.id, p.user_id, p.caption, p.media_url, p.media_kind, p.created_at, p.updated_at,
            u.username, u.is_verified, pr.display_name, pr.avatar_url,
            (SELECT COUNT(*)::int FROM nanogram_api.likes l WHERE l.post_id = p.id) AS likes_count,
            (SELECT COUNT(*)::int FROM nanogram_api.comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL) AS comments_count
     FROM nanogram_api.posts p
     JOIN nanogram_api.users u ON u.id = p.user_id AND u.deleted_at IS NULL
     LEFT JOIN nanogram_api.profiles pr ON pr.user_id = u.id
     WHERE p.deleted_at IS NULL
     ORDER BY p.created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  res.json({
    posts: result.rows.map((r) => ({
      id: Number(r.id),
      caption: r.caption,
      mediaUrl: r.media_url,
      mediaKind: r.media_kind,
      likesCount: r.likes_count,
      commentsCount: r.comments_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      author: {
        id: Number(r.user_id),
        username: r.username,
        displayName: r.display_name || r.username,
        avatarUrl: r.avatar_url || '',
        isVerified: Boolean(r.is_verified),
      },
    })),
  });
});

router.post('/posts', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = createPostSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid post payload.' });
    return;
  }
  const pool = getApiPool()!;
  const inserted = await pool.query(
    `INSERT INTO nanogram_api.posts (user_id, caption, media_url, media_kind)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, caption, media_url, media_kind, created_at, updated_at`,
    [req.pgUser!.id, parsed.data.caption, parsed.data.mediaUrl, parsed.data.mediaKind]
  );
  res.status(201).json({ post: inserted.rows[0] });
});

router.get('/posts/:id', async (req, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const pool = getApiPool()!;
  const result = await pool.query(
    `SELECT p.id, p.user_id, p.caption, p.media_url, p.media_kind, p.created_at, p.updated_at,
            u.username, u.is_verified, pr.display_name, pr.avatar_url,
            (SELECT COUNT(*)::int FROM nanogram_api.likes l WHERE l.post_id = p.id) AS likes_count,
            (SELECT COUNT(*)::int FROM nanogram_api.comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL) AS comments_count
     FROM nanogram_api.posts p
     JOIN nanogram_api.users u ON u.id = p.user_id AND u.deleted_at IS NULL
     LEFT JOIN nanogram_api.profiles pr ON pr.user_id = u.id
     WHERE p.id = $1 AND p.deleted_at IS NULL
     LIMIT 1`,
    [postId]
  );
  if (!result.rows[0]) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  res.json({ post: result.rows[0] });
});

router.patch('/posts/:id', requireAuth, async (req: AuthedRequest, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const parsed = updatePostSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid caption.' });
    return;
  }
  const pool = getApiPool()!;
  const updated = await pool.query(
    `UPDATE nanogram_api.posts
     SET caption = $1, updated_at = NOW()
     WHERE id = $2 AND user_id = $3 AND deleted_at IS NULL
     RETURNING id, caption, updated_at`,
    [parsed.data.caption, postId, req.pgUser!.id]
  );
  if (!updated.rows[0]) {
    res.status(404).json({ error: 'Post not found or not owned by you.' });
    return;
  }
  res.json({ post: updated.rows[0] });
});

// Soft delete post
router.delete('/posts/:id', requireAuth, async (req: AuthedRequest, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const pool = getApiPool()!;
  const updated = await pool.query(
    `UPDATE nanogram_api.posts
     SET deleted_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
     RETURNING id, deleted_at`,
    [postId, req.pgUser!.id]
  );
  if (!updated.rows[0]) {
    res.status(404).json({ error: 'Post not found or not owned by you.' });
    return;
  }
  res.json({ ok: true, softDeleted: true, id: Number(updated.rows[0].id) });
});

// Restore soft-deleted post
router.post('/posts/:id/restore', requireAuth, async (req: AuthedRequest, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const pool = getApiPool()!;
  const restored = await pool.query(
    `UPDATE nanogram_api.posts
     SET deleted_at = NULL, updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL
     RETURNING id`,
    [postId, req.pgUser!.id]
  );
  if (!restored.rows[0]) {
    res.status(404).json({ error: 'Deleted post not found or not owned by you.' });
    return;
  }
  res.json({ ok: true, restored: true, id: Number(restored.rows[0].id) });
});

// --- LIKES ---
router.post('/posts/:id/like', requireAuth, async (req: AuthedRequest, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const pool = getApiPool()!;
  const postCheck = await pool.query(
    `SELECT 1 FROM nanogram_api.posts WHERE id = $1 AND deleted_at IS NULL`,
    [postId]
  );
  if (!postCheck.rowCount) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  await pool.query(
    `INSERT INTO nanogram_api.likes (user_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.pgUser!.id, postId]
  );
  const countRes = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM nanogram_api.likes WHERE post_id = $1`,
    [postId]
  );
  res.json({ ok: true, liked: true, likesCount: countRes.rows[0]?.count ?? 0 });
});

router.delete('/posts/:id/like', requireAuth, async (req: AuthedRequest, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const pool = getApiPool()!;
  await pool.query(`DELETE FROM nanogram_api.likes WHERE user_id = $1 AND post_id = $2`, [
    req.pgUser!.id,
    postId,
  ]);
  const countRes = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM nanogram_api.likes WHERE post_id = $1`,
    [postId]
  );
  res.json({ ok: true, liked: false, likesCount: countRes.rows[0]?.count ?? 0 });
});

// --- COMMENTS (with soft delete) ---
router.get('/posts/:id/comments', async (req, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const pool = getApiPool()!;
  const result = await pool.query(
    `SELECT c.id, c.post_id, c.user_id, c.body, c.created_at,
            u.username, u.is_verified, pr.display_name, pr.avatar_url
     FROM nanogram_api.comments c
     JOIN nanogram_api.users u ON u.id = c.user_id AND u.deleted_at IS NULL
     LEFT JOIN nanogram_api.profiles pr ON pr.user_id = u.id
     WHERE c.post_id = $1 AND c.deleted_at IS NULL
     ORDER BY c.created_at ASC`,
    [postId]
  );
  res.json({ comments: result.rows });
});

router.post('/posts/:id/comments', requireAuth, async (req: AuthedRequest, res) => {
  const postId = parsePositiveId(req.params.id);
  if (!postId) {
    res.status(400).json({ error: 'Invalid post ID.' });
    return;
  }
  const parsed = commentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Comment text is required (max 500 chars).' });
    return;
  }
  const pool = getApiPool()!;
  const postCheck = await pool.query(
    `SELECT 1 FROM nanogram_api.posts WHERE id = $1 AND deleted_at IS NULL`,
    [postId]
  );
  if (!postCheck.rowCount) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const inserted = await pool.query(
    `INSERT INTO nanogram_api.comments (post_id, user_id, body)
     VALUES ($1, $2, $3)
     RETURNING id, post_id, user_id, body, created_at`,
    [postId, req.pgUser!.id, parsed.data.body]
  );
  res.status(201).json({ comment: inserted.rows[0] });
});

router.delete('/comments/:id', requireAuth, async (req: AuthedRequest, res) => {
  const commentId = parsePositiveId(req.params.id);
  if (!commentId) {
    res.status(400).json({ error: 'Invalid comment ID.' });
    return;
  }
  const pool = getApiPool()!;
  const updated = await pool.query(
    `UPDATE nanogram_api.comments c
     SET deleted_at = NOW()
     FROM nanogram_api.posts p
     WHERE c.id = $1
       AND p.id = c.post_id
       AND c.deleted_at IS NULL
       AND (c.user_id = $2 OR p.user_id = $2)
     RETURNING c.id`,
    [commentId, req.pgUser!.id]
  );
  if (!updated.rows[0]) {
    res.status(404).json({ error: 'Comment not found or not authorized to delete.' });
    return;
  }
  res.json({ ok: true, softDeleted: true });
});

// --- MESSAGES (with soft delete) ---
router.get('/messages/:peerId', requireAuth, async (req: AuthedRequest, res) => {
  const peerId = parsePositiveId(req.params.peerId);
  if (!peerId || peerId === req.pgUser!.id) {
    res.status(400).json({ error: 'Invalid peer user ID.' });
    return;
  }
  const pool = getApiPool()!;
  const result = await pool.query(
    `SELECT id, sender_id, receiver_id, body, media_url, read_at, created_at
     FROM nanogram_api.messages
     WHERE deleted_at IS NULL
       AND ((sender_id = $1 AND receiver_id = $2) OR (sender_id = $2 AND receiver_id = $1))
     ORDER BY created_at ASC
     LIMIT 200`,
    [req.pgUser!.id, peerId]
  );
  res.json({ messages: result.rows });
});

router.post('/messages', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = messageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message payload.' });
    return;
  }
  const { receiverId, body, mediaUrl } = parsed.data;
  if (receiverId === req.pgUser!.id) {
    res.status(400).json({ error: 'Cannot message yourself.' });
    return;
  }
  if (!body && !mediaUrl) {
    res.status(400).json({ error: 'Message body or mediaUrl is required.' });
    return;
  }
  const pool = getApiPool()!;
  const peerExists = await pool.query(
    `SELECT 1 FROM nanogram_api.users WHERE id = $1 AND deleted_at IS NULL`,
    [receiverId]
  );
  if (!peerExists.rowCount) {
    res.status(404).json({ error: 'Recipient not found.' });
    return;
  }
  const inserted = await pool.query(
    `INSERT INTO nanogram_api.messages (sender_id, receiver_id, body, media_url)
     VALUES ($1, $2, $3, $4)
     RETURNING id, sender_id, receiver_id, body, media_url, read_at, created_at`,
    [req.pgUser!.id, receiverId, body, mediaUrl || null]
  );
  res.status(201).json({ message: inserted.rows[0] });
});

router.delete('/messages/:id', requireAuth, async (req: AuthedRequest, res) => {
  const messageId = parsePositiveId(req.params.id);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }
  const pool = getApiPool()!;
  const updated = await pool.query(
    `UPDATE nanogram_api.messages
     SET deleted_at = NOW()
     WHERE id = $1 AND sender_id = $2 AND deleted_at IS NULL
     RETURNING id`,
    [messageId, req.pgUser!.id]
  );
  if (!updated.rows[0]) {
    res.status(404).json({ error: 'Message not found or not owned by you.' });
    return;
  }
  res.json({ ok: true, softDeleted: true });
});

export async function closePgApiPool(): Promise<void> {
  if (apiPool) {
    await apiPool.end().catch(() => {});
    apiPool = null;
  }
}

export default router;
