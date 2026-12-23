import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  DB_PATH,
  ENV_ADMIN,
  HAS_ENV_ADMIN,
  IS_CUSTOM_PERSISTENT_PATH,
  IS_SMTP_CONFIGURED,
  SESSION_TTL_MS,
  UPLOADS_DIR,
} from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAdmin, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { syncPostHashtags } from '../social-data.ts';
import { clearMegaAdminConfig, getMegaStatus, saveMegaAdminConfig } from '../megaStorage.ts';
import {
  constantTimeEqual,
  generateSessionToken,
  getClientIp,
  hashPassword,
  hashToken,
  sanitizeUsername,
  verifyPassword,
} from '../security.ts';

const router = Router();

const adminSetupSchema = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters.').max(30),
  email: z.string().trim().email('Enter a valid email address.').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

const adminLoginSchema = z.object({
  username: z.string().trim().min(2).max(60),
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(128),
});

const banSchema = z.object({
  banned: z.boolean(),
});

const badgeSchema = z.object({
  hasBadge: z.boolean(),
});

const roleSchema = z.object({
  role: z.enum(['user', 'admin']),
});

const reportResolutionSchema = z.object({
  status: z.enum(['reviewed', 'dismissed']),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedAttempts(ip: string): void {
  loginAttempts.delete(ip);
}

function hasStoredAdmin(): boolean {
  const db = getDb();
  const row = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").get() as { cnt: number };
  return row.cnt > 0;
}

function createAdminSession(userId: number) {
  const db = getDb();
  const token = generateSessionToken();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare(`
    INSERT INTO sessions (user_id, token_hash, role, expires_at, created_at)
    VALUES (?, ?, 'admin', ?, ?)
  `).run(userId, hashToken(token), expiresAt, Date.now());
  return token;
}

// GET /api/admin/status (minimal public response to avoid leaking server configuration)
router.get('/status', (_req, res) => {
  res.json({
    setupRequired: !HAS_ENV_ADMIN && !hasStoredAdmin(),
  });
});

// POST /api/admin/setup (One-time bootstrap if env credentials not set & no admin exists yet)
router.post('/setup', (req, res) => {
  const ip = getClientIp(req);
  const limit = checkRateLimit(ip);
  if (!limit.allowed) {
    res.status(429).json({ error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).` });
    return;
  }

  if (HAS_ENV_ADMIN) {
    recordFailedAttempt(ip);
    res.status(403).json({ error: 'Administrator account is already configured.' });
    return;
  }

  const parsed = adminSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin setup details.' });
    return;
  }

  const db = getDb();
  const username = sanitizeUsername(parsed.data.username);
  const email = parsed.data.email.trim().toLowerCase();

  if (username.length < 3) {
    res.status(400).json({ error: 'Username must contain at least 3 letters or numbers.' });
    return;
  }

  const setupResult = db.transaction((): { id: number; username: string; email: string } | { status: number; error: string } => {
    if (hasStoredAdmin()) {
      return { status: 403, error: 'Administrator account is already configured.' };
    }

    const existingAccount = db.prepare(`
      SELECT id, password_hash
      FROM users
      WHERE LOWER(username) = ? AND LOWER(email) = ? AND role = 'user' AND is_banned = 0
      LIMIT 1
    `).get(username, email) as { id: number; password_hash: string } | undefined;

    if (existingAccount) {
      if (!verifyPassword(parsed.data.password, existingAccount.password_hash)) {
        return { status: 401, error: 'Could not verify an existing account with those details. Enter its current password or use unused admin details.' };
      }

      db.prepare(`
        UPDATE users SET role = 'admin', is_verified = 1, has_badge = 1
        WHERE id = ? AND role = 'user' AND is_banned = 0
      `).run(existingAccount.id);

      return { id: existingAccount.id, username, email };
    }

    const conflict = db.prepare('SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?').get(username, email);
    if (conflict) {
      return { status: 409, error: 'That username or email is already in use. To claim an existing account, enter its matching username, email, and current password.' };
    }

    const info = db.prepare(`
      INSERT INTO users (username, email, display_name, password_hash, role, is_verified, has_badge, is_banned, theme_preference, created_at)
      VALUES (?, ?, 'Platform Admin', ?, 'admin', 1, 1, 0, 'dark', ?)
    `).run(username, email, hashPassword(parsed.data.password), Date.now());

    return { id: Number(info.lastInsertRowid), username, email };
  }).immediate();

  if ('status' in setupResult) {
    if (setupResult.status !== 409) recordFailedAttempt(ip);
    if (setupResult.status === 401) {
      recordActivityLog({
        level: 'warning',
        category: 'admin',
        action: 'admin_setup_failed',
        actorUsername: 'redacted',
        details: 'Rejected administrator claim with invalid existing-account credentials.',
        ipAddress: ip,
      });
    }
    res.status(setupResult.status).json({ error: setupResult.error });
    return;
  }

  const { id: adminId } = setupResult;
  const token = createAdminSession(adminId);
  clearFailedAttempts(ip);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'admin_claimed',
    actorUsername: setupResult.username,
    targetLabel: 'admin-console',
    details: 'First administrator account configured.',
    ipAddress: ip,
  });

  res.status(201).json({
    token,
    admin: { id: adminId, username, email },
  });
});

// POST /api/admin/login — Requires an administrator's username, email, and password
router.post('/login', (req, res) => {
  const ip = getClientIp(req);
  const limit = checkRateLimit(ip);
  if (!limit.allowed) {
    res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).` });
    return;
  }

  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    recordFailedAttempt(ip);
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  const username = parsed.data.username.trim().toLowerCase();
  const email = parsed.data.email.trim().toLowerCase();
  const password = parsed.data.password;
  const db = getDb();

  // Environment credentials keep the configured owner login available alongside database admins.
  const envCredentialsMatch =
    HAS_ENV_ADMIN &&
    (!ENV_ADMIN.username || constantTimeEqual(username, ENV_ADMIN.username)) &&
    (!ENV_ADMIN.email || constantTimeEqual(email, ENV_ADMIN.email)) &&
    constantTimeEqual(password, ENV_ADMIN.password);
  if (envCredentialsMatch) {
    const adminUsername = ENV_ADMIN.username || username;
    const adminEmail = ENV_ADMIN.email || email;
    let row = db
      .prepare("SELECT id, username, email FROM users WHERE role = 'admin' AND LOWER(username) = ? AND LOWER(email) = ?")
      .get(adminUsername, adminEmail) as { id: number; username: string; email: string } | undefined;

    if (!row) {
      // Ensure no stray conflicting user blocks creating the owner record
      const existingById = db
        .prepare('SELECT id, username, email, role FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1')
        .get(adminUsername, adminEmail) as { id: number; username: string; email: string; role: string } | undefined;

      if (existingById && existingById.role === 'admin') {
        db.prepare('UPDATE users SET username = ?, email = ?, is_banned = 0 WHERE id = ?').run(
          adminUsername,
          adminEmail,
          existingById.id
        );
        row = { id: existingById.id, username: adminUsername, email: adminEmail };
      } else {
        const created = db.prepare(`
          INSERT INTO users (username, email, display_name, password_hash, role, is_verified, has_badge, is_banned, theme_preference, created_at)
          VALUES (?, ?, 'Platform Admin', 'env-managed', 'admin', 1, 1, 0, 'dark', ?)
        `).run(adminUsername, adminEmail, Date.now());
        row = { id: Number(created.lastInsertRowid), username: adminUsername, email: adminEmail };
      }
    }

    const token = createAdminSession(row.id);
    clearFailedAttempts(ip);
    recordActivityLog({
      level: 'info',
      category: 'admin',
      action: 'admin_login',
      actorUsername: 'owner',
      details: 'Administrator signed into administration panel.',
      ipAddress: ip,
    });

    res.json({ token, admin: row });
    return;
  }

  // Database admins authenticate with their existing account password.
  const admin = db.prepare(`
    SELECT id, username, email, password_hash, role, is_banned
    FROM users
    WHERE role = 'admin' AND LOWER(username) = ? AND LOWER(email) = ?
    LIMIT 1
  `).get(username, email) as
    | { id: number; username: string; email: string; password_hash: string; role: string; is_banned: number }
    | undefined;

  const matchesAll =
    Boolean(admin) &&
    admin!.is_banned !== 1 &&
    verifyPassword(password, admin!.password_hash);

  if (!matchesAll || !admin) {
    recordFailedAttempt(ip);
    recordActivityLog({
      level: 'warning',
      category: 'admin',
      action: 'admin_login_failed',
      actorUsername: 'redacted',
      details: 'Rejected unauthorized admin login attempt.',
      ipAddress: ip,
    });
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  const token = createAdminSession(admin.id);
  clearFailedAttempts(ip);
  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'admin_login',
    actorUsername: admin.username,
    details: 'Administrator signed into administration panel.',
    ipAddress: ip,
  });

  res.json({
    token,
    admin: { id: admin.id, username: admin.username, email: admin.email },
  });
});

// GET /api/admin/overview
router.get('/overview', requireAdmin, (req: AuthedRequest, res) => {
  const db = getDb();
  const now = Date.now();

  const stats = {
    totalUsers: (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c,
    verifiedBadges: (db.prepare('SELECT COUNT(*) AS c FROM users WHERE has_badge = 1').get() as { c: number }).c,
    bannedUsers: (db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_banned = 1').get() as { c: number }).c,
    totalPosts: (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'post'").get() as { c: number }).c,
    totalInsights: (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'insight'").get() as { c: number }).c,
    activeChronicles: (db.prepare('SELECT COUNT(*) AS c FROM chronicles WHERE expires_at > ?').get(now) as { c: number }).c,
    totalMessages: (db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c,
    totalLogs: (db.prepare('SELECT COUNT(*) AS c FROM activity_logs').get() as { c: number }).c,
    pendingResets: (db.prepare("SELECT COUNT(*) AS c FROM password_reset_requests WHERE status = 'pending'").get() as { c: number }).c,
  };

  res.json({
    stats,
    smtpConfigured: IS_SMTP_CONFIGURED,
    storageInfo: {
      dbPath: DB_PATH,
      uploadsPath: UPLOADS_DIR,
      isCustomPersistentPath: IS_CUSTOM_PERSISTENT_PATH,
    },
    currentAdmin: {
      id: req.user!.id,
      username: req.user!.username,
    },
  });
});

// GET /api/admin/users
router.get('/users', requireAdmin, (_req, res) => {
  const db = getDb();
  const users = db.prepare(`
    SELECT
      u.id, u.username, u.email, u.phone_number, u.display_name, u.avatar_url, u.role,
      u.is_verified, u.has_badge, u.is_banned, u.created_at,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS posts_count,
      (SELECT COUNT(*) FROM chronicles c WHERE c.user_id = u.id AND c.expires_at > ?) AS chronicles_count
    FROM users u
    ORDER BY (u.role = 'admin') DESC, u.has_badge DESC, u.created_at DESC
  `).all(Date.now()) as Array<{
    id: number; username: string; email: string; phone_number: string; display_name: string; avatar_url: string;
    role: 'user' | 'admin'; is_verified: number; has_badge: number; is_banned: number; created_at: number;
    posts_count: number; chronicles_count: number;
  }>;

  res.json({
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email,
      phoneNumber: u.phone_number || '',
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      role: u.role,
      isVerified: u.is_verified === 1,
      hasBadge: u.has_badge === 1,
      isBanned: u.is_banned === 1,
      postsCount: u.posts_count,
      chroniclesCount: u.chronicles_count,
      createdAt: u.created_at,
    })),
  });
});

// GET /api/admin/reports
router.get('/reports', requireAdmin, (_req, res) => {
  const rows = getDb().prepare(`
    SELECT r.id, r.reason, r.status, r.created_at,
           reporter.username AS reporter_username,
           target.id AS target_id, target.username AS target_username, target.display_name AS target_display_name
    FROM account_reports r
    JOIN users reporter ON reporter.id = r.reporter_id
    JOIN users target ON target.id = r.target_id
    ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC
    LIMIT 500
  `).all() as Array<{
    id: number; reason: string; status: 'open' | 'reviewed' | 'dismissed'; created_at: number;
    reporter_username: string; target_id: number; target_username: string; target_display_name: string;
  }>;
  res.json({
    reports: rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      reporterUsername: row.reporter_username,
      target: { id: row.target_id, username: row.target_username, displayName: row.target_display_name },
    })),
  });
});

// PATCH /api/admin/reports/:id
router.patch('/reports/:id', requireAdmin, (req: AuthedRequest, res) => {
  const reportId = Number(req.params.id);
  const parsed = reportResolutionSchema.safeParse(req.body);
  if (!Number.isInteger(reportId) || reportId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid report update.' });
    return;
  }
  const db = getDb();
  const info = db.prepare(`
    UPDATE account_reports
    SET status = ?, reviewed_by = ?, reviewed_at = ?
    WHERE id = ? AND status = 'open'
  `).run(parsed.data.status, req.user!.id, Date.now(), reportId);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Open report not found.' });
    return;
  }
  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: `report_${parsed.data.status}`,
    actorUsername: req.user!.username,
    targetLabel: `report:${reportId}`,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true, status: parsed.data.status });
});

// PATCH /api/admin/users/:id/role (Grant or revoke administrator access)
router.patch('/users/:id/role', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  const parsed = roleSchema.safeParse(req.body);
  if (!Number.isInteger(targetId) || targetId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid role request.' });
    return;
  }
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'You cannot change your own administrator role.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT id, username, role, is_banned FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string; role: 'user' | 'admin'; is_banned: number }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (user.role === parsed.data.role) {
    res.json({ id: targetId, role: user.role });
    return;
  }
  if (parsed.data.role === 'admin' && user.is_banned === 1) {
    res.status(400).json({ error: 'Restore this account before granting administrator access.' });
    return;
  }
  if (parsed.data.role === 'user') {
    const adminCount = (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as { count: number }).count;
    if (adminCount <= 1) {
      res.status(409).json({ error: 'The last administrator cannot be removed.' });
      return;
    }
  }

  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(parsed.data.role, targetId);
  if (parsed.data.role === 'user') {
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND role = 'admin'").run(targetId);
  }

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: parsed.data.role === 'admin' ? 'admin_granted' : 'admin_revoked',
    actorUsername: req.user!.username,
    targetLabel: `@${user.username}`,
    details: parsed.data.role === 'admin'
      ? 'Granted administrator access to this account.'
      : 'Revoked administrator access and signed out admin sessions.',
    ipAddress: getClientIp(req),
  });

  res.json({ id: targetId, role: parsed.data.role });
});

// PATCH /api/admin/users/:id/badge (Award or revoke blue verified badge)
router.patch('/users/:id/badge', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  const parsed = badgeSchema.safeParse(req.body);
  if (!Number.isInteger(targetId) || targetId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid badge request.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  db.prepare('UPDATE users SET has_badge = ? WHERE id = ?').run(parsed.data.hasBadge ? 1 : 0, targetId);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: parsed.data.hasBadge ? 'badge_awarded' : 'badge_revoked',
    actorUsername: req.user!.username,
    targetLabel: `@${user.username}`,
    details: parsed.data.hasBadge ? 'Awarded verified blue badge.' : 'Revoked verified blue badge.',
    ipAddress: getClientIp(req),
  });

  if (parsed.data.hasBadge) {
    createAndPushNotification({
      recipientId: targetId,
      actorId: req.user!.id,
      type: 'badge',
      title: 'Verified badge awarded',
      body: 'Your account now displays the blue verified badge across Nanogram.',
      targetUrl: `/profile/${user.username}`,
    });
  }

  res.json({ id: targetId, hasBadge: parsed.data.hasBadge });
});

// PATCH /api/admin/users/:id/ban
router.patch('/users/:id/ban', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  const parsed = banSchema.safeParse(req.body);
  if (!Number.isInteger(targetId) || targetId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }

  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'You cannot restrict your own administrator account.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  db.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(parsed.data.banned ? 1 : 0, targetId);
  if (parsed.data.banned) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  }

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: parsed.data.banned ? 'user_banned' : 'user_unbanned',
    actorUsername: req.user!.username,
    targetLabel: `@${user.username}`,
    details: parsed.data.banned ? 'Account restricted and active sessions revoked.' : 'Account access restored.',
    ipAddress: getClientIp(req),
  });

  res.json({ id: targetId, isBanned: parsed.data.banned });
});

// POST /api/admin/users/:id/revoke-sessions
router.post('/users/:id/revoke-sessions', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const info = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'user_sessions_revoked',
    actorUsername: req.user!.username,
    targetLabel: `@${user.username}`,
    details: `Force signed out ${info.changes} active session(s).`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, revokedCount: info.changes });
});

// DELETE /api/admin/users/:id (permanently remove user account)
router.delete('/users/:id', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'You cannot delete your own account.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string; role: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (user.role === 'admin') {
    res.status(400).json({ error: 'Revoke administrator access before deleting this account.' });
    return;
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'user_deleted',
    actorUsername: req.user!.username,
    targetLabel: `@${user.username}`,
    details: 'Account and associated content permanently removed by admin.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

// GET /api/admin/content
router.get('/content', requireAdmin, (_req, res) => {
  const db = getDb();
  const posts = db.prepare(`
    SELECT p.id, p.post_type, p.caption, p.media_url, p.media_kind, p.shares_count, p.created_at, u.username
    FROM posts p
    JOIN users u ON u.id = p.user_id
    ORDER BY p.created_at DESC
    LIMIT 100
  `).all() as Array<{
    id: number; post_type: 'post' | 'insight'; caption: string; media_url: string;
    media_kind: 'image' | 'video'; shares_count: number; created_at: number; username: string;
  }>;

  const chronicles = db.prepare(`
    SELECT c.id, c.caption, c.media_url, c.media_kind, c.expires_at, c.created_at, u.username
    FROM chronicles c
    JOIN users u ON u.id = c.user_id
    ORDER BY c.created_at DESC
    LIMIT 60
  `).all() as Array<{
    id: number; caption: string; media_url: string; media_kind: 'image' | 'video';
    expires_at: number; created_at: number; username: string;
  }>;

  res.json({
    posts: posts.map((p) => ({
      id: p.id,
      postType: p.post_type,
      caption: p.caption,
      mediaUrl: p.media_url,
      mediaKind: p.media_kind,
      sharesCount: p.shares_count,
      username: p.username,
      createdAt: p.created_at,
    })),
    chronicles: chronicles.map((c) => ({
      id: c.id,
      caption: c.caption,
      mediaUrl: c.media_url,
      mediaKind: c.media_kind,
      expiresAt: c.expires_at,
      username: c.username,
      createdAt: c.created_at,
    })),
  });
});

// DELETE /api/admin/posts/:id
router.delete('/posts/:id', requireAdmin, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const post = db.prepare('SELECT id, post_type FROM posts WHERE id = ?').get(id) as
    | { id: number; post_type: string }
    | undefined;
  if (!post) {
    res.status(404).json({ error: 'Content not found.' });
    return;
  }

  db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'content_deleted',
    actorUsername: req.user!.username,
    targetLabel: `${post.post_type}:${id}`,
    details: 'Removed by administrator moderation.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

// DELETE /api/admin/chronicles/:id
router.delete('/chronicles/:id', requireAdmin, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT id FROM chronicles WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Chronicle not found.' });
    return;
  }

  db.prepare('DELETE FROM chronicles WHERE id = ?').run(id);
  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'chronicle_deleted',
    actorUsername: req.user!.username,
    targetLabel: `chronicle:${id}`,
    details: 'Removed by administrator moderation.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

// GET /api/admin/logs?category=&level=
router.get('/logs', requireAdmin, (req, res) => {
  const category = String(req.query.category || '').trim();
  const level = String(req.query.level || '').trim();
  const db = getDb();

  const clauses: string[] = [];
  const params: string[] = [];

  if (category && category !== 'all') {
    clauses.push('category = ?');
    params.push(category);
  }
  if (level && level !== 'all') {
    clauses.push('level = ?');
    params.push(level);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const logs = db.prepare(`
    SELECT id, level, category, action, actor_username, target_label, details, ip_address, created_at
    FROM activity_logs
    ${where}
    ORDER BY created_at DESC
    LIMIT 200
  `).all(...params) as Array<{
    id: number; level: string; category: string; action: string;
    actor_username: string | null; target_label: string | null;
    details: string; ip_address: string; created_at: number;
  }>;

  res.json({
    logs: logs.map((l) => ({
      id: l.id,
      level: l.level,
      category: l.category,
      action: l.action,
      actorUsername: l.actor_username,
      targetLabel: l.target_label,
      details: l.details,
      ipAddress: l.ip_address,
      createdAt: l.created_at,
    })),
  });
});

function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < 12; i += 1) {
    result += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return result;
}

const adminResetPasswordSchema = z.object({
  customPassword: z.string().trim().min(6, 'Password must be at least 6 characters.').max(128).optional(),
});

// POST /api/admin/users/:id/reset-password (sets a new temporary password hashed with scrypt & returns it ONCE)
router.post('/users/:id/reset-password', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'Change owner credentials via environment configuration.' });
    return;
  }

  const parsed = adminResetPasswordSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT id, username, email, role FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string; email: string; role: string }
    | undefined;
  if (!user || user.role === 'admin') {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const tempPassword = parsed.data.customPassword || generateTemporaryPassword();
  const passwordHash = hashPassword(tempPassword);
  const now = Date.now();

  db.prepare('UPDATE users SET password_hash = ?, is_verified = 1 WHERE id = ?').run(passwordHash, targetId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  db.prepare("UPDATE password_reset_requests SET status = 'resolved', resolved_at = ? WHERE user_id = ? AND status = 'pending'").run(
    now,
    targetId
  );

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'admin_password_reset',
    actorUsername: 'owner',
    targetLabel: `@${user.username}`,
    details: 'Generated temporary password and revoked old sessions.',
    ipAddress: getClientIp(req),
  });

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    userId: user.id,
    username: user.username,
    email: user.email,
    temporaryPassword: tempPassword,
  });
});

// GET /api/admin/password-requests
router.get('/password-requests', requireAdmin, (_req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT
      r.id, r.user_id, r.contact_email, r.identifier, r.note, r.status, r.created_at, r.resolved_at,
      u.username AS matched_username, u.display_name AS matched_display_name, u.email AS matched_email
    FROM password_reset_requests r
    LEFT JOIN users u ON u.id = r.user_id
    ORDER BY (r.status = 'pending') DESC, r.created_at DESC
    LIMIT 100
  `).all() as Array<{
    id: number; user_id: number | null; contact_email: string; identifier: string;
    note: string; status: 'pending' | 'resolved'; created_at: number; resolved_at: number | null;
    matched_username: string | null; matched_display_name: string | null; matched_email: string | null;
  }>;

  res.json({
    requests: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      contactEmail: r.contact_email,
      identifier: r.identifier,
      note: r.note,
      status: r.status,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
      matchedUser: r.matched_username
        ? {
            id: r.user_id!,
            username: r.matched_username,
            displayName: r.matched_display_name || r.matched_username,
            email: r.matched_email || r.contact_email,
          }
        : null,
    })),
  });
});

// PATCH /api/admin/password-requests/:id/resolve
router.patch('/password-requests/:id/resolve', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid request ID.' });
    return;
  }
  const db = getDb();
  const info = db
    .prepare("UPDATE password_reset_requests SET status = 'resolved', resolved_at = ? WHERE id = ?")
    .run(Date.now(), id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Request not found.' });
    return;
  }
  res.json({ ok: true });
});

// GET /api/admin/backup — Download full JSON snapshot of accounts and app data
router.get('/backup', requireAdmin, (req: AuthedRequest, res) => {
  const db = getDb();
  const backup = {
    version: 1,
    exportedAt: Date.now(),
    users: db.prepare(`
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, password_hash,
             role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users
      WHERE role = 'user'
      ORDER BY id ASC
    `).all(),
    nantags: db.prepare('SELECT follower_id, following_id, created_at FROM nantags').all(),
    follow_requests: db.prepare('SELECT requester_id, target_id, created_at FROM follow_requests').all(),
    user_blocks: db.prepare('SELECT blocker_id, blocked_id, created_at FROM user_blocks').all(),
    account_reports: db.prepare(`
      SELECT reporter_id, target_id, reason, status, created_at, reviewed_at
      FROM account_reports
    `).all(),
    posts: db.prepare(`
      SELECT id, user_id, post_type, caption, media_url, media_kind, shares_count, created_at
      FROM posts ORDER BY id ASC
    `).all(),
    chronicles: db.prepare(`
      SELECT id, user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist, expires_at, created_at
      FROM chronicles ORDER BY id ASC
    `).all(),
    chronicle_reactions: db.prepare('SELECT chronicle_id, user_id, emoji, created_at FROM chronicle_reactions').all(),
    chronicle_comments: db.prepare(`
      SELECT id, chronicle_id, user_id, body, created_at FROM chronicle_comments ORDER BY id ASC
    `).all(),
    likes: db.prepare('SELECT user_id, post_id, created_at FROM likes').all(),
    saved_posts: db.prepare('SELECT user_id, post_id, created_at FROM saved_posts').all(),
    comments: db.prepare('SELECT id, post_id, user_id, body, created_at FROM comments ORDER BY id ASC').all(),
    messages: db.prepare(`
      SELECT id, sender_id, receiver_id, body, shared_post_id, read_at, created_at FROM messages ORDER BY id ASC
    `).all(),
    password_reset_requests: db.prepare(`
      SELECT id, user_id, contact_email, identifier, note, status, created_at, resolved_at
      FROM password_reset_requests ORDER BY id ASC
    `).all(),
  };

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'backup_exported',
    actorUsername: 'owner',
    details: `Exported backup with ${(backup.users as unknown[]).length} accounts.`,
    ipAddress: getClientIp(req),
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nanogram-backup-${dateTag}.json"`);
  res.send(JSON.stringify(backup));
});

const backupRestoreSchema = z.object({
  version: z.number().int().min(1),
  users: z.array(z.record(z.string(), z.unknown())).max(100000),
  nantags: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  follow_requests: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  user_blocks: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  account_reports: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  saved_posts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  posts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicles: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_reactions: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_comments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  likes: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  comments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  messages: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  password_reset_requests: z.array(z.record(z.string(), z.unknown())).optional().default([]),
});

// POST /api/admin/restore — Restore member accounts & content safely without overwriting the owner admin
router.post('/restore', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = backupRestoreSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid backup file format.' });
    return;
  }

  const data = parsed.data;
  const db = getDb();
  const userIdMap = new Map<number, number>();
  const postIdMap = new Map<number, number>();
  const chronicleIdMap = new Map<number, number>();

  let restoredUsers = 0;
  let restoredPosts = 0;
  let restoredChronicles = 0;
  let restoredMessages = 0;

  const runRestore = db.transaction(() => {
    const findUserByIdentity = db.prepare(
      'SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1'
    );
    const insertUser = db.prepare(`
      INSERT INTO users (
        username, email, phone_number, display_name, bio, avatar_url, password_hash,
        role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const raw of data.users) {
      const oldId = Number(raw.id);
      const username = String(raw.username || '').trim().toLowerCase();
      const email = String(raw.email || '').trim().toLowerCase();
      const passwordHash = String(raw.password_hash || '');
      if (!username || !email || !passwordHash.startsWith('scrypt:')) continue;
      if (ENV_ADMIN.username && username === ENV_ADMIN.username) continue;
      if (ENV_ADMIN.email && email === ENV_ADMIN.email) continue;

      const existing = findUserByIdentity.get(username, email) as { id: number } | undefined;
      if (existing) {
        if (Number.isInteger(oldId)) userIdMap.set(oldId, existing.id);
        continue;
      }

      const info = insertUser.run(
        username,
        email,
        String(raw.phone_number || ''),
        String(raw.display_name || username),
        String(raw.bio || ''),
        String(raw.avatar_url || ''),
        passwordHash,
        raw.is_verified ? 1 : 0,
        raw.has_badge ? 1 : 0,
        raw.is_private ? 1 : 0,
        raw.show_activity === 0 ? 0 : 1,
        raw.is_banned ? 1 : 0,
        raw.theme_preference === 'dark' ? 'dark' : 'light',
        Number(raw.created_at) || Date.now()
      );
      if (Number.isInteger(oldId)) userIdMap.set(oldId, Number(info.lastInsertRowid));
      restoredUsers += 1;
    }

    const insertNantag = db.prepare(
      'INSERT OR IGNORE INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)'
    );
    for (const raw of data.nantags) {
      const f = userIdMap.get(Number(raw.follower_id));
      const t = userIdMap.get(Number(raw.following_id));
      if (f && t && f !== t) insertNantag.run(f, t, Number(raw.created_at) || Date.now());
    }

    const insertFollowRequest = db.prepare(
      'INSERT OR IGNORE INTO follow_requests (requester_id, target_id, created_at) VALUES (?, ?, ?)'
    );
    for (const raw of data.follow_requests) {
      const requesterId = userIdMap.get(Number(raw.requester_id));
      const targetId = userIdMap.get(Number(raw.target_id));
      if (requesterId && targetId && requesterId !== targetId) {
        insertFollowRequest.run(requesterId, targetId, Number(raw.created_at) || Date.now());
      }
    }

    const insertBlock = db.prepare(
      'INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)'
    );
    for (const raw of data.user_blocks) {
      const blockerId = userIdMap.get(Number(raw.blocker_id));
      const blockedId = userIdMap.get(Number(raw.blocked_id));
      if (blockerId && blockedId && blockerId !== blockedId) {
        insertBlock.run(blockerId, blockedId, Number(raw.created_at) || Date.now());
      }
    }

    const existingPostCheck = db.prepare(
      'SELECT id FROM posts WHERE user_id = ? AND media_url = ? AND created_at = ? LIMIT 1'
    );
    const insertPost = db.prepare(`
      INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, shares_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const raw of data.posts) {
      const oldId = Number(raw.id);
      const uid = userIdMap.get(Number(raw.user_id));
      const mediaUrl = String(raw.media_url || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (!uid || !mediaUrl) continue;

      const existing = existingPostCheck.get(uid, mediaUrl, createdAt) as { id: number } | undefined;
      if (existing) {
        if (Number.isInteger(oldId)) postIdMap.set(oldId, existing.id);
        syncPostHashtags(db, existing.id, String(raw.caption || ''));
        continue;
      }

      const caption = String(raw.caption || '');
      const info = insertPost.run(
        uid,
        raw.post_type === 'insight' ? 'insight' : 'post',
        caption,
        mediaUrl,
        raw.media_kind === 'video' ? 'video' : 'image',
        Math.max(0, Number(raw.shares_count) || 0),
        createdAt
      );
      const restoredPostId = Number(info.lastInsertRowid);
      if (Number.isInteger(oldId)) postIdMap.set(oldId, restoredPostId);
      syncPostHashtags(db, restoredPostId, caption);
      restoredPosts += 1;
    }

    const existingChronCheck = db.prepare(
      'SELECT id FROM chronicles WHERE user_id = ? AND media_url = ? AND created_at = ? LIMIT 1'
    );
    const insertChron = db.prepare(`
      INSERT INTO chronicles (user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const raw of data.chronicles) {
      const oldId = Number(raw.id);
      const uid = userIdMap.get(Number(raw.user_id));
      const mediaUrl = String(raw.media_url || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (!uid || !mediaUrl) continue;

      const existing = existingChronCheck.get(uid, mediaUrl, createdAt) as { id: number } | undefined;
      if (existing) {
        if (Number.isInteger(oldId)) chronicleIdMap.set(oldId, existing.id);
        continue;
      }

      const info = insertChron.run(
        uid,
        String(raw.caption || ''),
        mediaUrl,
        raw.media_kind === 'video' ? 'video' : 'image',
        String(raw.audio_url || ''),
        String(raw.audio_title || ''),
        String(raw.audio_artist || ''),
        Number(raw.expires_at) || createdAt + 24 * 60 * 60 * 1000,
        createdAt
      );
      if (Number.isInteger(oldId)) chronicleIdMap.set(oldId, Number(info.lastInsertRowid));
      restoredChronicles += 1;
    }

    const insertLike = db.prepare('INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)');
    for (const raw of data.likes) {
      const uid = userIdMap.get(Number(raw.user_id));
      const pid = postIdMap.get(Number(raw.post_id));
      if (uid && pid) insertLike.run(uid, pid, Number(raw.created_at) || Date.now());
    }

    const insertSavedPost = db.prepare(
      'INSERT OR IGNORE INTO saved_posts (user_id, post_id, created_at) VALUES (?, ?, ?)'
    );
    for (const raw of data.saved_posts) {
      const uid = userIdMap.get(Number(raw.user_id));
      const pid = postIdMap.get(Number(raw.post_id));
      if (uid && pid) insertSavedPost.run(uid, pid, Number(raw.created_at) || Date.now());
    }

    const insertComment = db.prepare(
      'INSERT INTO comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)'
    );
    const existingComment = db.prepare(
      'SELECT id FROM comments WHERE post_id = ? AND user_id = ? AND body = ? AND created_at = ? LIMIT 1'
    );
    for (const raw of data.comments) {
      const uid = userIdMap.get(Number(raw.user_id));
      const pid = postIdMap.get(Number(raw.post_id));
      const body = String(raw.body || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (uid && pid && body && !existingComment.get(pid, uid, body, createdAt)) {
        insertComment.run(pid, uid, body, createdAt);
      }
    }

    const insertReaction = db.prepare(
      'INSERT OR IGNORE INTO chronicle_reactions (chronicle_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const raw of data.chronicle_reactions) {
      const cid = chronicleIdMap.get(Number(raw.chronicle_id));
      const uid = userIdMap.get(Number(raw.user_id));
      const emoji = String(raw.emoji || '');
      if (cid && uid && emoji) insertReaction.run(cid, uid, emoji, Number(raw.created_at) || Date.now());
    }

    const insertChronComment = db.prepare(
      'INSERT INTO chronicle_comments (chronicle_id, user_id, body, created_at) VALUES (?, ?, ?, ?)'
    );
    const existingChronComment = db.prepare(
      'SELECT id FROM chronicle_comments WHERE chronicle_id = ? AND user_id = ? AND body = ? AND created_at = ? LIMIT 1'
    );
    for (const raw of data.chronicle_comments) {
      const cid = chronicleIdMap.get(Number(raw.chronicle_id));
      const uid = userIdMap.get(Number(raw.user_id));
      const body = String(raw.body || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (cid && uid && body && !existingChronComment.get(cid, uid, body, createdAt)) {
        insertChronComment.run(cid, uid, body, createdAt);
      }
    }

    const insertMessage = db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, read_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const existingMsg = db.prepare(
      'SELECT id FROM messages WHERE sender_id = ? AND receiver_id = ? AND body = ? AND created_at = ? LIMIT 1'
    );
    for (const raw of data.messages) {
      const sid = userIdMap.get(Number(raw.sender_id));
      const rid = userIdMap.get(Number(raw.receiver_id));
      const body = String(raw.body || '');
      const createdAt = Number(raw.created_at) || Date.now();
      const spid = raw.shared_post_id ? postIdMap.get(Number(raw.shared_post_id)) ?? null : null;
      if (sid && rid && !existingMsg.get(sid, rid, body, createdAt)) {
        insertMessage.run(sid, rid, body, spid, raw.read_at ? Number(raw.read_at) : null, createdAt);
        restoredMessages += 1;
      }
    }

    const insertReq = db.prepare(`
      INSERT INTO password_reset_requests (user_id, contact_email, identifier, note, status, created_at, resolved_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const existingReq = db.prepare(
      'SELECT id FROM password_reset_requests WHERE contact_email = ? AND identifier = ? AND created_at = ? LIMIT 1'
    );
    for (const raw of data.password_reset_requests) {
      const contactEmail = String(raw.contact_email || '');
      const identifier = String(raw.identifier || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (!contactEmail || !identifier || existingReq.get(contactEmail, identifier, createdAt)) continue;
      insertReq.run(
        raw.user_id ? userIdMap.get(Number(raw.user_id)) ?? null : null,
        contactEmail,
        identifier,
        String(raw.note || ''),
        raw.status === 'resolved' ? 'resolved' : 'pending',
        createdAt,
        raw.resolved_at ? Number(raw.resolved_at) : null
      );
    }

    const existingReport = db.prepare(`
      SELECT id FROM account_reports
      WHERE reporter_id = ? AND target_id = ? AND reason = ? AND created_at = ?
    `);
    const insertReport = db.prepare(`
      INSERT INTO account_reports (reporter_id, target_id, reason, status, created_at, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const raw of data.account_reports) {
      const reporterId = userIdMap.get(Number(raw.reporter_id));
      const targetId = userIdMap.get(Number(raw.target_id));
      const reason = String(raw.reason || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (!reporterId || !targetId || reporterId === targetId || !reason ||
        existingReport.get(reporterId, targetId, reason, createdAt)) continue;
      insertReport.run(
        reporterId,
        targetId,
        reason,
        raw.status === 'reviewed' || raw.status === 'dismissed' ? raw.status : 'open',
        createdAt,
        raw.reviewed_at ? Number(raw.reviewed_at) : null
      );
    }
  });

  runRestore();

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'backup_restored',
    actorUsername: 'owner',
    details: `Restored ${restoredUsers} users, ${restoredPosts} posts, ${restoredChronicles} chronicles, ${restoredMessages} messages.`,
    ipAddress: getClientIp(req),
  });

  res.json({
    ok: true,
    restored: {
      users: restoredUsers,
      posts: restoredPosts,
      chronicles: restoredChronicles,
      messages: restoredMessages,
    },
  });
});

const megaConfigSchema = z.object({
  email: z.string().trim().email('Enter a valid MEGA email address.').max(120),
  password: z.string().min(1, 'Enter your MEGA password.').max(200),
  folder: z.string().trim().max(40).optional(),
});

// GET /api/admin/mega-status — Return masked MEGA cloud media storage status (never returns password)
router.get('/mega-status', requireAdmin, (_req: AuthedRequest, res) => {
  res.json(getMegaStatus());
});

// POST /api/admin/mega-config — Verify and save encrypted MEGA credentials for app media storage
router.post('/mega-config', requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = megaConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MEGA credentials.' });
    return;
  }

  try {
    const status = await saveMegaAdminConfig(parsed.data);
    recordActivityLog({
      level: 'info',
      category: 'admin',
      action: 'mega_storage_configured',
      actorUsername: 'owner',
      targetLabel: status.emailMasked,
      details: `Connected MEGA cloud storage folder "${status.folder}".`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, status });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not sign in to MEGA.';
    res.status(400).json({ error: `MEGA connection failed: ${message}` });
  }
});

// DELETE /api/admin/mega-config — Disconnect admin-saved MEGA storage credentials
router.delete('/mega-config', requireAdmin, (req: AuthedRequest, res) => {
  const status = clearMegaAdminConfig();
  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'mega_storage_disconnected',
    actorUsername: 'owner',
    details: 'Cleared admin-saved MEGA cloud storage settings.',
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true, status });
});

export default router;
