import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ENV_ADMIN } from '../config.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { getClientIp, sanitizeUsername } from '../security.ts';

const router = Router();
const MAX_USERNAME_CHANGES_PER_MONTH = 3;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const RESERVED_USERNAMES = new Set(['nano_ai', 'nanobot', 'admin', 'support', 'nanogram', 'system']);

function utcDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getUsernameChangeStatus(db: ReturnType<typeof getDb>, userId: number) {
  const cutoff = Date.now() - THIRTY_DAYS_MS;
  const rows = db
    .prepare(`
      SELECT id, old_username, new_username, changed_at
      FROM username_changes
      WHERE user_id = ? AND changed_at >= ?
      ORDER BY changed_at ASC
    `)
    .all(userId, cutoff) as Array<{ id: number; old_username: string; new_username: string; changed_at: number }>;

  const changesUsed = rows.length;
  const changesRemaining = Math.max(0, MAX_USERNAME_CHANGES_PER_MONTH - changesUsed);
  const nextAvailableAt =
    changesRemaining === 0 && rows.length > 0 ? rows[0].changed_at + THIRTY_DAYS_MS : null;

  return {
    changesUsed,
    changesRemaining,
    maxChanges: MAX_USERNAME_CHANGES_PER_MONTH,
    nextAvailableAt,
    recentChanges: rows.map((r) => ({
      oldUsername: r.old_username,
      newUsername: r.new_username,
      changedAt: r.changed_at,
    })),
  };
}

// GET /api/users/check-username?username=... — Live availability check for profile edit & signup
router.get('/users/check-username', (req, res) => {
  const raw = String(req.query.username || '').trim();
  const normalized = sanitizeUsername(raw);
  const db = getDb();

  if (normalized.length < 3 || normalized.length > 30) {
    res.json({
      available: false,
      valid: false,
      normalized,
      message: 'Use 3–30 letters, numbers, dots, underscores, or hyphens.',
    });
    return;
  }

  // Optional current user exclusion when authenticated via header or cookie
  const authHeader = String(req.headers.authorization || '');
  let currentUserId: number | null = null;
  if (authHeader.startsWith('Bearer ')) {
    const rawToken = authHeader.slice(7).trim();
    if (rawToken) {
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const session = db
        .prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1')
        .get(tokenHash, Date.now()) as { user_id: number } | undefined;
      if (session) currentUserId = session.user_id;
    }
  }

  if (
    RESERVED_USERNAMES.has(normalized) ||
    (ENV_ADMIN.username && normalized === ENV_ADMIN.username.toLowerCase())
  ) {
    const selfRow = currentUserId
      ? (db.prepare('SELECT username FROM users WHERE id = ?').get(currentUserId) as { username: string } | undefined)
      : undefined;
    if (!selfRow || selfRow.username.toLowerCase() !== normalized) {
      res.json({
        available: false,
        valid: true,
        normalized,
        message: 'Username already taken.',
      });
      return;
    }
  }

  const taken = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ? LIMIT 1')
    .get(normalized) as { id: number } | undefined;

  if (taken && taken.id !== currentUserId) {
    res.json({
      available: false,
      valid: true,
      normalized,
      message: 'Username already taken.',
    });
    return;
  }

  res.json({
    available: true,
    valid: true,
    normalized,
    message: taken && taken.id === currentUserId ? 'This is your current username.' : 'Available!',
  });
});

// GET /api/profile/username-status — Remaining rolling 30-day username changes
router.get('/profile/username-status', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const status = getUsernameChangeStatus(db, req.user!.id);
  res.json({
    username: req.user!.username,
    ...status,
  });
});

const updateUsernameSchema = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters.').max(30, 'Username must be 30 characters or fewer.'),
});

// PATCH /api/profile/username — Enforce max 3 username changes in rolling 30 days
router.patch('/profile/username', requireAuth, (req: AuthedRequest, res) => {
  const parsed = updateUsernameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid username.' });
    return;
  }

  const normalized = sanitizeUsername(parsed.data.username);
  if (normalized.length < 3 || normalized.length > 30) {
    res.status(400).json({ error: 'Use 3–30 letters, numbers, dots, underscores, or hyphens.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const current = db
    .prepare('SELECT username FROM users WHERE id = ?')
    .get(viewerId) as { username: string } | undefined;

  if (!current) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  if (current.username.toLowerCase() === normalized) {
    const status = getUsernameChangeStatus(db, viewerId);
    res.json({ username: current.username, unchanged: true, ...status });
    return;
  }

  if (
    RESERVED_USERNAMES.has(normalized) ||
    (ENV_ADMIN.username && normalized === ENV_ADMIN.username.toLowerCase())
  ) {
    res.status(409).json({ error: 'That username is reserved or already taken.' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ? LIMIT 1')
    .get(normalized, viewerId) as { id: number } | undefined;
  if (existing) {
    res.status(409).json({ error: 'Username already taken.' });
    return;
  }

  const status = getUsernameChangeStatus(db, viewerId);
  if (status.changesRemaining <= 0) {
    const unlockDate = status.nextAvailableAt
      ? new Date(status.nextAvailableAt).toLocaleDateString()
      : 'next month';
    res.status(429).json({
      error: `You've used all ${MAX_USERNAME_CHANGES_PER_MONTH} username changes for this 30-day period. Next change unlocks on ${unlockDate}.`,
      ...status,
    });
    return;
  }

  const now = Date.now();
  db.transaction(() => {
    db.prepare('UPDATE users SET username = ? WHERE id = ?').run(normalized, viewerId);
    db.prepare(`
      INSERT INTO username_changes (user_id, old_username, new_username, changed_at)
      VALUES (?, ?, ?, ?)
    `).run(viewerId, current.username, normalized, now);
  })();

  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'username_changed',
    actorUsername: normalized,
    targetLabel: `@${current.username} → @${normalized}`,
    details: `Changed username (${status.changesUsed + 1}/${MAX_USERNAME_CHANGES_PER_MONTH} this month).`,
    ipAddress: getClientIp(req),
  });

  const updatedStatus = getUsernameChangeStatus(db, viewerId);
  res.json({
    username: normalized,
    ...updatedStatus,
  });
});

// POST /api/gamification/checkin — Daily streak check-in + XP reward (idempotent once per UTC day)
router.post('/gamification/checkin', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();
  const today = utcDateKey(now);
  const yesterday = utcDateKey(now - 24 * 60 * 60 * 1000);

  const row = db
    .prepare('SELECT streak_count, xp_points, last_checkin_date FROM users WHERE id = ?')
    .get(viewerId) as { streak_count?: number; xp_points?: number; last_checkin_date?: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const prevDate = row.last_checkin_date || '';
  let streakCount = Number(row.streak_count || 0);
  let xpPoints = Number(row.xp_points || 0);
  let checkedInNow = false;
  let xpAwarded = 0;

  if (prevDate !== today) {
    checkedInNow = true;
    streakCount = prevDate === yesterday ? streakCount + 1 : 1;
    xpAwarded = 15 + Math.min(25, Math.max(0, streakCount - 1) * 2);
    xpPoints += xpAwarded;
    db.prepare(`
      UPDATE users
      SET streak_count = ?, xp_points = ?, last_checkin_date = ?
      WHERE id = ?
    `).run(streakCount, xpPoints, today, viewerId);
  }

  res.json({
    streakCount,
    xpPoints,
    lastCheckinDate: today,
    checkedInNow,
    xpAwarded,
  });
});

// GET /api/gamification/leaderboard — Top Creators This Week
router.get('/gamification/leaderboard', requireAuth, (_req: AuthedRequest, res) => {
  const db = getDb();
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  const rows = db
    .prepare(`
      SELECT
        u.id,
        u.username,
        u.display_name,
        u.avatar_url,
        u.has_badge,
        u.streak_count,
        u.xp_points,
        u.vibe_status,
        u.vibe_song_title,
        (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.created_at >= ?) AS weekly_posts,
        (SELECT COUNT(*) FROM chronicles c WHERE c.user_id = u.id AND c.created_at >= ?) AS weekly_chronicles,
        (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS nantaggers_count
      FROM users u
      WHERE u.is_banned = 0 AND LOWER(u.username) NOT IN ('nano_ai', 'nanobot')
      ORDER BY (u.xp_points + (weekly_posts * 30) + (weekly_chronicles * 20) + (u.streak_count * 10)) DESC, nantaggers_count DESC
      LIMIT 20
    `)
    .all(weekAgo, weekAgo) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    streak_count: number;
    xp_points: number;
    vibe_status: string;
    vibe_song_title: string;
    weekly_posts: number;
    weekly_chronicles: number;
    nantaggers_count: number;
  }>;

  res.json({
    creators: rows.map((r, index) => ({
      rank: index + 1,
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      streakCount: Number(r.streak_count || 0),
      xpPoints: Number(r.xp_points || 0),
      weeklyScore:
        Number(r.xp_points || 0) +
        Number(r.weekly_posts || 0) * 30 +
        Number(r.weekly_chronicles || 0) * 20 +
        Number(r.streak_count || 0) * 10,
      vibeStatus: r.vibe_status || '',
      vibeSongTitle: r.vibe_song_title || '',
      weeklyPosts: Number(r.weekly_posts || 0),
      weeklyChronicles: Number(r.weekly_chronicles || 0),
      nantaggersCount: Number(r.nantaggers_count || 0),
    })),
  });
});

const vibeSchema = z.object({
  vibeStatus: z.string().trim().max(80),
  vibeSongTitle: z.string().trim().max(80).optional().default(''),
});

// PATCH /api/profile/vibe — Update Vibe Status & optional Now-Playing song pill
router.patch('/profile/vibe', requireAuth, (req: AuthedRequest, res) => {
  const parsed = vibeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid vibe status.' });
    return;
  }

  const db = getDb();
  const vibeStatus = parsed.data.vibeStatus.trim();
  const vibeSongTitle = (parsed.data.vibeSongTitle || '').trim();
  db.prepare('UPDATE users SET vibe_status = ?, vibe_song_title = ? WHERE id = ?').run(
    vibeStatus,
    vibeSongTitle,
    req.user!.id
  );

  res.json({
    vibeStatus,
    vibeSongTitle,
  });
});

export default router;
