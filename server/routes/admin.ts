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
import { createAndPushNotification, retractUnreadRepostNotification } from '../notifications.ts';
import {
  buildBackupPayload,
  clearGithubBackupConfig,
  getCloudBackupStatus,
  pushEncryptedBackupToGithub,
  restoreBackupPayload,
  restoreEncryptedBackupFromGithub,
  restoreEncryptedBackupFromMega,
  saveEncryptedBackupToMega,
  saveGithubBackupConfig,
  setMegaAutoBackupEnabled,
} from '../encryptedBackup.ts';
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
  const backup = buildBackupPayload();

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'backup_exported',
    actorUsername: 'owner',
    details: `Exported backup with ${backup.users.length} accounts.`,
    ipAddress: getClientIp(req),
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nanogram-backup-${dateTag}.json"`);
  res.send(JSON.stringify(backup));
});

// POST /api/admin/restore — Restore member accounts & content safely without overwriting the owner admin
router.post('/restore', requireAdmin, (req: AuthedRequest, res) => {
  try {
    const restored = restoreBackupPayload(req.body);
    recordActivityLog({
      level: 'warning',
      category: 'admin',
      action: 'backup_restored',
      actorUsername: 'owner',
      details: `Restored ${restored.users} users, ${restored.posts} posts, ${restored.chronicles} chronicles, ${restored.messages} messages.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, restored });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Invalid backup file format.' });
  }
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

const passphraseBodySchema = z.object({
  passphrase: z.string().max(200).optional(),
  rememberPassphrase: z.boolean().optional(),
});

const autoBackupSchema = z.object({
  enabled: z.boolean(),
});

const githubBackupConfigSchema = z.object({
  repo: z.string().trim().min(3, 'Enter owner/repo-name.').max(220),
  branch: z.string().trim().max(100).optional(),
  filePath: z.string().trim().max(160).optional(),
  token: z.string().trim().min(1, 'Enter your GitHub Personal Access Token.').max(300),
  passphrase: z.string().max(200).optional(),
});

// GET /api/admin/cloud-backup/status — Masked status for MEGA auto-backup and Private GitHub encrypted backup
router.get('/cloud-backup/status', requireAdmin, (_req: AuthedRequest, res) => {
  res.json(getCloudBackupStatus());
});

// POST /api/admin/cloud-backup/mega/save — Save AES-256-GCM encrypted DB snapshot to MEGA
router.post('/cloud-backup/mega/save', requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = passphraseBodySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  try {
    const result = await saveEncryptedBackupToMega(parsed.data);
    recordActivityLog({
      level: 'info',
      category: 'admin',
      action: 'mega_db_backup_saved',
      actorUsername: 'owner',
      details: `Saved encrypted MEGA DB backup (${result.summary.users} users, ${result.summary.posts} posts, ${result.summary.messages} messages).`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not save encrypted backup to MEGA.' });
  }
});

// POST /api/admin/cloud-backup/mega/restore — Download, decrypt, and restore DB snapshot from MEGA
router.post('/cloud-backup/mega/restore', requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = passphraseBodySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  try {
    const restored = await restoreEncryptedBackupFromMega(parsed.data.passphrase);
    recordActivityLog({
      level: 'warning',
      category: 'admin',
      action: 'mega_db_backup_restored',
      actorUsername: 'owner',
      details: `Restored ${restored.users} users, ${restored.posts} posts, ${restored.chronicles} chronicles, ${restored.messages} messages from MEGA.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, restored });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not restore encrypted backup from MEGA.' });
  }
});

// POST /api/admin/cloud-backup/mega/auto — Enable/disable scheduled 6-hour encrypted MEGA backups
router.post('/cloud-backup/mega/auto', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = autoBackupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid auto-backup setting.' });
    return;
  }
  try {
    const status = setMegaAutoBackupEnabled(parsed.data.enabled);
    res.json({ ok: true, status });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not update auto-backup setting.' });
  }
});

// POST /api/admin/cloud-backup/github/config — Verify repo is PRIVATE and save encrypted GitHub backup settings
router.post('/cloud-backup/github/config', requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = githubBackupConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid GitHub backup settings.' });
    return;
  }
  try {
    const status = await saveGithubBackupConfig(parsed.data);
    recordActivityLog({
      level: 'info',
      category: 'admin',
      action: 'github_backup_configured',
      actorUsername: 'owner',
      targetLabel: status.github.repo,
      details: `Connected private GitHub backup repository ${status.github.repo} (${status.github.branch}).`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, status });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not verify private GitHub repository.' });
  }
});

// DELETE /api/admin/cloud-backup/github/config — Clear saved GitHub backup settings
router.delete('/cloud-backup/github/config', requireAdmin, (req: AuthedRequest, res) => {
  const status = clearGithubBackupConfig();
  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'github_backup_disconnected',
    actorUsername: 'owner',
    details: 'Cleared private GitHub encrypted backup settings.',
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true, status });
});

// POST /api/admin/cloud-backup/github/save — Encrypt DB snapshot and push to the verified PRIVATE GitHub repo
router.post('/cloud-backup/github/save', requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = passphraseBodySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  try {
    const result = await pushEncryptedBackupToGithub({ passphrase: parsed.data.passphrase });
    recordActivityLog({
      level: 'info',
      category: 'admin',
      action: 'github_db_backup_saved',
      actorUsername: 'owner',
      targetLabel: result.status.github.repo,
      details: `Pushed encrypted snapshot to ${result.status.github.repo} (${result.summary.users} users, ${result.summary.posts} posts).`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not push encrypted snapshot to GitHub.' });
  }
});

// POST /api/admin/cloud-backup/github/restore — Download, decrypt, and restore DB snapshot from private GitHub repo
router.post('/cloud-backup/github/restore', requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = passphraseBodySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  try {
    const restored = await restoreEncryptedBackupFromGithub(parsed.data.passphrase);
    recordActivityLog({
      level: 'warning',
      category: 'admin',
      action: 'github_db_backup_restored',
      actorUsername: 'owner',
      details: `Restored ${restored.users} users, ${restored.posts} posts, ${restored.chronicles} chronicles, ${restored.messages} messages from private GitHub.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, restored });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Could not restore encrypted snapshot from GitHub.' });
  }
});

const appUpdateSchema = z.object({
  version: z.string().trim().max(40).default(''),
  message: z.string().trim().max(400).default(''),
  downloadUrl: z
    .string()
    .trim()
    .max(1000)
    .refine((val) => {
      if (!val) return true;
      try {
        const u = new URL(val);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    }, 'Download link must start with https:// or http://')
    .default(''),
  isPublished: z.boolean().default(false),
});

// GET /api/admin/app-update — Fetch current app update announcement config
router.get('/app-update', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT version, message, download_url, is_published, updated_at FROM app_updates WHERE id = 1')
    .get() as
    | { version: string; message: string; download_url: string; is_published: number; updated_at: number }
    | undefined;
  res.json({
    update: row
      ? {
          version: row.version,
          message: row.message,
          downloadUrl: row.download_url,
          isPublished: row.is_published === 1,
          updatedAt: row.updated_at,
        }
      : {
          version: '',
          message: '',
          downloadUrl: '',
          isPublished: false,
          updatedAt: 0,
        },
  });
});

// PUT /api/admin/app-update — Save & publish/unpublish app update popup
router.put('/app-update', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = appUpdateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid app update settings.' });
    return;
  }
  const { version, message, downloadUrl, isPublished } = parsed.data;
  if (isPublished && (!version || !downloadUrl)) {
    res.status(400).json({ error: 'Enter both an app version and download link before publishing.' });
    return;
  }
  const db = getDb();
  const now = Date.now();
  db.prepare(`
    INSERT INTO app_updates (id, version, message, download_url, is_published, updated_at)
    VALUES (1, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      version = excluded.version,
      message = excluded.message,
      download_url = excluded.download_url,
      is_published = excluded.is_published,
      updated_at = excluded.updated_at
  `).run(version, message, downloadUrl, isPublished ? 1 : 0, now);

  let notifiedCount = 0;
  if (isPublished) {
    const recipients = db
      .prepare("SELECT id FROM users WHERE is_banned = 0 AND LOWER(username) NOT IN ('nano_ai', 'nanobot')")
      .all() as Array<{ id: number }>;
    const updateTitle = `Nanogram Update v${version} Available`;
    const updateBody =
      message || `Version ${version} is ready with the latest fixes and features. Tap to update Nanogram now!`;
    for (const recipient of recipients) {
      const notifId = createAndPushNotification({
        recipientId: recipient.id,
        actorId: null,
        type: 'system',
        title: updateTitle,
        body: updateBody,
        targetUrl: '/notifications',
      });
      if (notifId !== null) notifiedCount += 1;
    }
  }

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: isPublished ? 'app_update_published' : 'app_update_saved',
    actorUsername: req.user?.username || 'admin',
    targetLabel: version || 'draft',
    details: isPublished
      ? `Published app update v${version} (${downloadUrl}) and sent push alerts to ${notifiedCount} users.`
      : 'Saved/unpublished app update banner.',
    ipAddress: getClientIp(req),
  });

  res.json({
    ok: true,
    notifiedCount,
    update: {
      version,
      message,
      downloadUrl,
      isPublished,
      updatedAt: now,
    },
  });
});

const adminSendNotificationSchema = z.object({
  mode: z.enum(['single', 'multiple', 'broadcast']).default('single'),
  targetUserId: z.coerce.number().int().positive().optional(),
  targetUserIds: z.array(z.coerce.number().int().positive()).max(500).optional(),
  category: z.enum(['warning', 'security', 'account', 'announcement']).default('warning'),
  title: z.string().trim().min(2, 'Enter a short title.').max(120),
  message: z.string().trim().min(4, 'Enter the notification message.').max(240),
});

// POST /api/admin/notifications/send — Send official notification as "Nanogram" (never exposes admin identity)
router.post('/notifications/send', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = adminSendNotificationSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid notification details.' });
    return;
  }

  const { mode, targetUserId, targetUserIds, category, title, message } = parsed.data;
  const db = getDb();
  let recipientIds: number[] = [];
  let targetLabel = 'all users';

  if (mode === 'single') {
    if (!targetUserId) {
      res.status(400).json({ error: 'Select a user to notify.' });
      return;
    }
    const target = db
      .prepare('SELECT id, username FROM users WHERE id = ?')
      .get(targetUserId) as { id: number; username: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Selected user was not found.' });
      return;
    }
    recipientIds = [target.id];
    targetLabel = `@${target.username}`;
  } else if (mode === 'multiple') {
    const uniqueIds = Array.from(new Set(targetUserIds || [])).filter((id) => id > 0);
    if (uniqueIds.length === 0) {
      res.status(400).json({ error: 'Select at least one user to notify.' });
      return;
    }
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT id FROM users WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as Array<{ id: number }>;
    recipientIds = rows.map((r) => r.id);
    targetLabel = `${recipientIds.length} selected ${recipientIds.length === 1 ? 'user' : 'users'}`;
  } else {
    const rows = db
      .prepare('SELECT id FROM users WHERE is_banned = 0')
      .all() as Array<{ id: number }>;
    recipientIds = rows.map((r) => r.id);
    targetLabel = `broadcast (${recipientIds.length} users)`;
  }

  if (recipientIds.length === 0) {
    res.status(400).json({ error: 'No eligible users to notify.' });
    return;
  }

  const cleanTitle = title.startsWith('Nanogram') ? title : `Nanogram · ${title}`;
  let delivered = 0;

  for (const recipientId of recipientIds) {
    const id = createAndPushNotification({
      recipientId,
      actorId: null, // Strictly official Nanogram system notification — never reveals the admin
      type: 'system',
      title: cleanTitle,
      body: message,
      targetUrl: '/notifications',
    });
    if (id !== null) delivered += 1;
  }

  recordActivityLog({
    level: category === 'warning' || category === 'security' ? 'warning' : 'info',
    category: 'admin',
    action: 'official_notification_sent',
    actorUsername: req.user?.username || 'admin',
    targetLabel,
    details: `[${category}] ${title}: ${message.slice(0, 120)}`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, delivered, targetLabel });
});

function readRepostsEnabled(db: ReturnType<typeof getDb>): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM app_config WHERE key = 'reposts_enabled'")
      .get() as { value: string } | undefined;
    if (!row) return true;
    return row.value !== 'false' && row.value !== '0';
  } catch {
    return true;
  }
}

// GET /api/admin/reposts/settings — global repost feature toggle status
router.get('/reposts/settings', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDb();
  res.json({ repostsEnabled: readRepostsEnabled(db) });
});

// PUT /api/admin/reposts/settings — enable or disable reposts platform-wide
router.put('/reposts/settings', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = z.object({ repostsEnabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide repostsEnabled boolean.' });
    return;
  }
  const db = getDb();
  const nextVal = parsed.data.repostsEnabled ? 'true' : 'false';
  db.prepare(
    `INSERT INTO app_config (key, value) VALUES ('reposts_enabled', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(nextVal);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'reposts_global_toggle',
    actorUsername: req.user?.username || 'admin',
    targetLabel: 'reposts_enabled',
    details: `Platform-wide Repost feature turned ${parsed.data.repostsEnabled ? 'ON' : 'OFF'}.`,
    ipAddress: getClientIp(req),
  });

  res.json({ repostsEnabled: parsed.data.repostsEnabled });
});

// GET /api/admin/reposts — list recent reposts with attribution, notes, and moderation status
router.get('/reposts', requireAdmin, (req: AuthedRequest, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const like = `%${q}%`;

  const rows = db
    .prepare(`
      SELECT
        r.user_id AS reposter_id,
        r.post_id AS post_id,
        COALESCE(r.note, '') AS note,
        r.created_at AS created_at,
        ru.username AS reposter_username,
        ru.display_name AS reposter_display_name,
        ru.avatar_url AS reposter_avatar_url,
        ru.has_badge AS reposter_has_badge,
        COALESCE(ru.repost_restricted, 0) AS reposter_restricted,
        p.user_id AS creator_id,
        p.post_type AS post_type,
        p.caption AS post_caption,
        p.media_url AS post_media_url,
        p.media_kind AS post_media_kind,
        cu.username AS creator_username,
        cu.display_name AS creator_display_name,
        cu.avatar_url AS creator_avatar_url,
        cu.has_badge AS creator_has_badge
      FROM reposts r
      JOIN users ru ON ru.id = r.user_id
      JOIN posts p ON p.id = r.post_id
      JOIN users cu ON cu.id = p.user_id
      WHERE (? = '' OR LOWER(ru.username) LIKE ? OR LOWER(cu.username) LIKE ? OR LOWER(COALESCE(r.note, '')) LIKE ?)
      ORDER BY r.created_at DESC
      LIMIT 150
    `)
    .all(q, like, like, like) as Array<{
    reposter_id: number;
    post_id: number;
    note: string;
    created_at: number;
    reposter_username: string;
    reposter_display_name: string;
    reposter_avatar_url: string;
    reposter_has_badge: number;
    reposter_restricted: number;
    creator_id: number;
    post_type: 'post' | 'insight';
    post_caption: string;
    post_media_url: string;
    post_media_kind: 'image' | 'video';
    creator_username: string;
    creator_display_name: string;
    creator_avatar_url: string;
    creator_has_badge: number;
  }>;

  const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM reposts').get() as { cnt: number };
  const restrictedRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(repost_restricted, 0) = 1')
    .get() as { cnt: number };
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const todayRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM reposts WHERE created_at >= ?')
    .get(dayStart.getTime()) as { cnt: number };

  res.json({
    repostsEnabled: readRepostsEnabled(db),
    stats: {
      totalReposts: totalRow.cnt,
      repostsToday: todayRow.cnt,
      restrictedUsers: restrictedRow.cnt,
    },
    reposts: rows.map((r) => ({
      reposterId: r.reposter_id,
      postId: r.post_id,
      note: r.note,
      createdAt: r.created_at,
      reposter: {
        id: r.reposter_id,
        username: r.reposter_username,
        displayName: r.reposter_display_name,
        avatarUrl: r.reposter_avatar_url,
        hasBadge: r.reposter_has_badge === 1,
        repostRestricted: r.reposter_restricted === 1,
      },
      creator: {
        id: r.creator_id,
        username: r.creator_username,
        displayName: r.creator_display_name,
        avatarUrl: r.creator_avatar_url,
        hasBadge: r.creator_has_badge === 1,
      },
      post: {
        id: r.post_id,
        postType: r.post_type,
        caption: r.post_caption,
        mediaUrl: r.post_media_url,
        mediaKind: r.post_media_kind,
      },
    })),
  });
});

// DELETE /api/admin/reposts/:userId/:postId — remove a repost without deleting the original creator's post
router.delete('/reposts/:userId/:postId', requireAdmin, (req: AuthedRequest, res) => {
  const userId = Number(req.params.userId);
  const postId = Number(req.params.postId);
  if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(postId) || postId <= 0) {
    res.status(400).json({ error: 'Invalid repost identifier.' });
    return;
  }
  const db = getDb();
  const post = db
    .prepare('SELECT id, user_id FROM posts WHERE id = ?')
    .get(postId) as { id: number; user_id: number } | undefined;
  const reposter = db
    .prepare('SELECT username FROM users WHERE id = ?')
    .get(userId) as { username: string } | undefined;

  const existingRepost = db
    .prepare('SELECT copied_post_id FROM reposts WHERE user_id = ? AND post_id = ?')
    .get(userId, postId) as { copied_post_id: number | null } | undefined;

  const result = db
    .prepare('DELETE FROM reposts WHERE user_id = ? AND post_id = ?')
    .run(userId, postId);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Repost entry not found.' });
    return;
  }

  if (existingRepost?.copied_post_id && existingRepost.copied_post_id !== postId) {
    const copyId = existingRepost.copied_post_id;
    db.prepare('DELETE FROM likes WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM comments WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM saved_posts WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM post_hashtags WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM post_poll_votes WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM post_views WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM notifications WHERE post_id = ?').run(copyId);
    db.prepare('DELETE FROM posts WHERE id = ? AND user_id = ?').run(copyId, userId);
  }

  if (post) {
    retractUnreadRepostNotification(post.user_id, userId, postId);
  }

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: 'repost_removed',
    actorUsername: req.user?.username || 'admin',
    targetLabel: `repost:${reposter?.username || userId}->post:${postId}`,
    details: 'Removed repost attribution without deleting the original post.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

// PATCH /api/admin/users/:userId/repost-restriction — restrict or restore a user's ability to repost
router.patch('/users/:userId/repost-restriction', requireAdmin, (req: AuthedRequest, res) => {
  const userId = Number(req.params.userId);
  const parsed = z.object({ restricted: z.boolean() }).safeParse(req.body);
  if (!Number.isInteger(userId) || userId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Provide valid userId and restricted boolean.' });
    return;
  }
  const db = getDb();
  const userRow = db
    .prepare('SELECT id, username, role FROM users WHERE id = ?')
    .get(userId) as { id: number; username: string; role: string } | undefined;
  if (!userRow) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  db.prepare('UPDATE users SET repost_restricted = ? WHERE id = ?').run(
    parsed.data.restricted ? 1 : 0,
    userId
  );

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: parsed.data.restricted ? 'user_repost_restricted' : 'user_repost_unrestricted',
    actorUsername: req.user?.username || 'admin',
    targetLabel: `@${userRow.username}`,
    details: parsed.data.restricted
      ? `Restricted @${userRow.username} from reposting.`
      : `Restored repost permission for @${userRow.username}.`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, userId, restricted: parsed.data.restricted });
});

export default router;
