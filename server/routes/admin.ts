import { Router } from 'express';
import { z } from 'zod';
import { ENV_ADMIN, HAS_ENV_ADMIN, IS_SMTP_CONFIGURED, SESSION_TTL_MS } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAdmin, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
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
  username: z.string().min(3).max(30).default('marnmin'),
  email: z.string().email().max(120),
  password: z.string().min(8).max(128),
});

const adminLoginSchema = z.object({
  identifier: z.string().min(2).max(120),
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

// GET /api/admin/status
router.get('/status', (_req, res) => {
  res.json({
    setupRequired: !HAS_ENV_ADMIN && !hasStoredAdmin(),
    usesEnvCredentials: HAS_ENV_ADMIN,
    smtpConfigured: IS_SMTP_CONFIGURED,
  });
});

// POST /api/admin/setup (One-time bootstrap if env credentials not set & no admin exists yet)
router.post('/setup', (req, res) => {
  if (HAS_ENV_ADMIN || hasStoredAdmin()) {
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
  const ip = getClientIp(req);

  const conflict = db.prepare('SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?').get(username, email);
  if (conflict) {
    res.status(409).json({ error: 'That username or email is already in use by another account.' });
    return;
  }

  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO users (username, email, display_name, password_hash, role, is_verified, has_badge, is_banned, theme_preference, created_at)
    VALUES (?, ?, 'Platform Admin', ?, 'admin', 1, 1, 0, 'dark', ?)
  `).run(username, email, hashPassword(parsed.data.password), now);

  const adminId = Number(info.lastInsertRowid);
  const token = createAdminSession(adminId);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'admin_claimed',
    actorUsername: username,
    targetLabel: email,
    details: 'First-run admin account configured via /marnmin/login.',
    ipAddress: ip,
  });

  res.status(201).json({
    token,
    admin: { id: adminId, username, email },
  });
});

// POST /api/admin/login (allows env admin OR any user granted admin role authority)
router.post('/login', (req, res) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your admin credentials.' });
    return;
  }

  const ip = getClientIp(req);
  const identifier = parsed.data.identifier.trim().toLowerCase();
  const password = parsed.data.password;
  const db = getDb();

  // Check environment admin credentials first when configured
  if (HAS_ENV_ADMIN) {
    const idMatches =
      (ENV_ADMIN.username && constantTimeEqual(identifier, ENV_ADMIN.username)) ||
      (ENV_ADMIN.email && constantTimeEqual(identifier, ENV_ADMIN.email));
    const passMatches = constantTimeEqual(password, ENV_ADMIN.password);

    if (idMatches && passMatches) {
      const adminUsername = ENV_ADMIN.username || 'marnmin';
      const adminEmail = ENV_ADMIN.email || `${adminUsername}@admin.nanogram.local`;
      let row = db.prepare("SELECT id, username, email FROM users WHERE role = 'admin' AND LOWER(username) = ?").get(adminUsername) as
        | { id: number; username: string; email: string }
        | undefined;

      if (!row) {
        const created = db.prepare(`
          INSERT INTO users (username, email, display_name, password_hash, role, is_verified, has_badge, is_banned, theme_preference, created_at)
          VALUES (?, ?, 'Platform Admin', 'env-managed', 'admin', 1, 1, 0, 'dark', ?)
        `).run(adminUsername, adminEmail, Date.now());
        row = { id: Number(created.lastInsertRowid), username: adminUsername, email: adminEmail };
      }

      const token = createAdminSession(row.id);
      recordActivityLog({
        level: 'info',
        category: 'admin',
        action: 'admin_login',
        actorUsername: row.username,
        details: 'Signed into /marnmin dashboard (env credentials).',
        ipAddress: ip,
      });

      res.json({ token, admin: row });
      return;
    }
  }

  // Also allow promoted administrators (users granted role='admin') to log into /marnmin/login
  const admin = db.prepare(`
    SELECT id, username, email, password_hash, role, is_banned
    FROM users
    WHERE role = 'admin' AND (LOWER(username) = ? OR LOWER(email) = ?)
  `).get(identifier, identifier) as
    | { id: number; username: string; email: string; password_hash: string; role: string; is_banned: number }
    | undefined;

  if (!admin || admin.is_banned === 1 || !verifyPassword(password, admin.password_hash)) {
    recordActivityLog({
      level: 'warning',
      category: 'admin',
      action: 'admin_login_failed',
      actorUsername: identifier,
      details: 'Invalid /marnmin/login credentials.',
      ipAddress: ip,
    });
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  const token = createAdminSession(admin.id);
  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'admin_login',
    actorUsername: admin.username,
    details: 'Signed into /marnmin dashboard.',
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
    adminCount: (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number }).c,
    bannedUsers: (db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_banned = 1').get() as { c: number }).c,
    totalPosts: (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'post'").get() as { c: number }).c,
    totalInsights: (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'insight'").get() as { c: number }).c,
    activeChronicles: (db.prepare('SELECT COUNT(*) AS c FROM chronicles WHERE expires_at > ?').get(now) as { c: number }).c,
    totalMessages: (db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c,
    totalLogs: (db.prepare('SELECT COUNT(*) AS c FROM activity_logs').get() as { c: number }).c,
  };

  res.json({
    stats,
    smtpConfigured: IS_SMTP_CONFIGURED,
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

// PATCH /api/admin/users/:id/role (Grant or revoke administrator authority)
router.patch('/users/:id/role', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  const parsed = roleSchema.safeParse(req.body);
  if (!Number.isInteger(targetId) || targetId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid role request.' });
    return;
  }

  if (targetId === req.user!.id && parsed.data.role !== 'admin') {
    res.status(400).json({ error: 'You cannot remove your own administrator authority.' });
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

  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(parsed.data.role, targetId);
  if (parsed.data.role !== 'admin') {
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND role = 'admin'").run(targetId);
  }

  recordActivityLog({
    level: 'warning',
    category: 'admin',
    action: parsed.data.role === 'admin' ? 'admin_promoted' : 'admin_demoted',
    actorUsername: req.user!.username,
    targetLabel: `@${user.username}`,
    details:
      parsed.data.role === 'admin'
        ? 'Granted administrator authority for /marnmin.'
        : 'Revoked administrator authority.',
    ipAddress: getClientIp(req),
  });

  if (parsed.data.role === 'admin') {
    createAndPushNotification({
      recipientId: targetId,
      actorId: req.user!.id,
      type: 'admin',
      title: 'Administrator access granted',
      body: 'You can now manage users, badges, and moderation from /marnmin/login.',
      targetUrl: '/notifications',
    });
  }

  res.json({ id: targetId, role: parsed.data.role });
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
  const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
    | { id: number; username: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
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

export default router;
