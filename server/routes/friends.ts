import { Router } from 'express';
import { getDb } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';

const router = Router();

// GET /api/friends/hub — Active count, requests (from follow_requests), your friends, suggestions, and ALL users in the app
router.get('/hub', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const now = Date.now();
  const onlineCutoff = now - 120_000;

  // Users the viewer currently nantags (follows)
  const myFollowingRows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, u.show_activity, u.last_active_at
      FROM nantags n
      JOIN users u ON u.id = n.following_id
      WHERE n.follower_id = ? AND u.is_banned = 0
      ORDER BY u.last_active_at DESC
    `)
    .all(userId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    show_activity: number;
    last_active_at: number;
  }>;

  const myFollowingSet = new Set(myFollowingRows.map((r) => r.id));

  const friends = myFollowingRows.map((u) => {
    const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(u.username.toLowerCase());
    const canSee = u.show_activity !== 0;
    const isOnline = isBot || (canSee && u.last_active_at > onlineCutoff);
    return {
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      hasBadge: u.has_badge === 1,
      isOnline,
      lastActiveAt: isBot ? now : canSee && u.last_active_at > 0 ? u.last_active_at : null,
    };
  });

  const activeCount = friends.filter((f) => f.isOnline).length;

  // Incoming pending requests (stored in follow_requests table)
  const requestRows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, fr.created_at
      FROM follow_requests fr
      JOIN users u ON u.id = fr.requester_id
      WHERE fr.target_id = ? AND u.is_banned = 0
      ORDER BY fr.created_at DESC
      LIMIT 40
    `)
    .all(userId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    created_at: number;
  }>;

  const mutualAvatarsStmt = db.prepare(`
    SELECT u2.avatar_url, u2.display_name
    FROM nantags n1
    JOIN nantags n2 ON n1.following_id = n2.following_id
    JOIN users u2 ON u2.id = n1.following_id
    WHERE n1.follower_id = ? AND n2.follower_id = ? AND u2.is_banned = 0
    LIMIT 3
  `);

  const mutualCountStmt = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM nantags n1
    JOIN nantags n2 ON n1.following_id = n2.following_id
    WHERE n1.follower_id = ? AND n2.follower_id = ?
  `);

  const requests = requestRows.map((r) => {
    const mutual = mutualAvatarsStmt.all(userId, r.id) as Array<{ avatar_url: string; display_name: string }>;
    const countRow = mutualCountStmt.get(userId, r.id) as { cnt: number };
    return {
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
      createdAt: r.created_at,
      mutualCount: Number(countRow?.cnt || 0),
      mutualAvatars: mutual.map((m) => ({ avatarUrl: m.avatar_url, displayName: m.display_name })),
    };
  });

  // Recent acceptances / new nantags in the last 14 days
  const acceptedRows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, n.created_at
      FROM nantags n
      JOIN users u ON u.id = n.following_id
      WHERE n.follower_id = ? AND u.is_banned = 0
        AND LOWER(u.username) NOT IN ('nano_ai', 'nanobot')
        AND n.created_at > ?
      ORDER BY n.created_at DESC
      LIMIT 4
    `)
    .all(userId, now - 14 * 24 * 60 * 60 * 1000) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    created_at: number;
  }>;

  // Dismissed suggestions
  const dismissedRows = db
    .prepare('SELECT target_id FROM dismissed_suggestions WHERE user_id = ?')
    .all(userId) as Array<{ target_id: number }>;
  const dismissedSet = new Set(dismissedRows.map((d) => d.target_id));

  // Blocked users (stored in user_blocks table)
  const blockedRows = db
    .prepare('SELECT blocked_id AS id FROM user_blocks WHERE blocker_id = ? UNION SELECT blocker_id AS id FROM user_blocks WHERE blocked_id = ?')
    .all(userId, userId) as Array<{ id: number }>;
  const blockedSet = new Set(blockedRows.map((b) => b.id));

  // Pending outgoing requests (stored in follow_requests table)
  const outgoingRows = db
    .prepare('SELECT target_id FROM follow_requests WHERE requester_id = ?')
    .all(userId) as Array<{ target_id: number }>;
  const outgoingSet = new Set(outgoingRows.map((o) => o.target_id));

  // ALL non-banned users in the app (excluding self & blocked)
  const allRows = db
    .prepare(`
      SELECT id, username, display_name, avatar_url, has_badge, show_activity, last_active_at
      FROM users
      WHERE id != ? AND is_banned = 0
      ORDER BY last_active_at DESC, created_at DESC
      LIMIT 250
    `)
    .all(userId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    show_activity: number;
    last_active_at: number;
  }>;

  const allUsers = allRows
    .filter((u) => !blockedSet.has(u.id))
    .map((u) => {
      const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(u.username.toLowerCase());
      const canSee = u.show_activity !== 0;
      const isOnline = isBot || (canSee && u.last_active_at > onlineCutoff);
      const mutual = mutualAvatarsStmt.all(userId, u.id) as Array<{ avatar_url: string; display_name: string }>;
      const countRow = mutualCountStmt.get(userId, u.id) as { cnt: number };
      return {
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        avatarUrl: u.avatar_url,
        hasBadge: u.has_badge === 1,
        isOnline,
        lastActiveAt: isBot ? now : canSee && u.last_active_at > 0 ? u.last_active_at : null,
        isNantagged: myFollowingSet.has(u.id),
        isPending: outgoingSet.has(u.id),
        mutualCount: Number(countRow?.cnt || 0),
        mutualAvatars: mutual.slice(0, 2).map((m) => ({ avatarUrl: m.avatar_url, displayName: m.display_name })),
      };
    });

  const suggestions = allUsers
    .filter(
      (u) =>
        !u.isNantagged &&
        !dismissedSet.has(u.id) &&
        !['nano_ai', 'nanobot'].includes(u.username.toLowerCase())
    )
    .sort((a, b) => b.mutualCount - a.mutualCount)
    .slice(0, 40);

  res.json({
    activeCount,
    requestsCount: requests.length,
    friendsCount: friends.length,
    allUsersCount: allUsers.length,
    friends,
    requests,
    recentAccepted: acceptedRows.map((a) => ({
      id: a.id,
      username: a.username,
      displayName: a.display_name,
      avatarUrl: a.avatar_url,
    })),
    suggestions,
    allUsers,
  });
});

// POST /api/friends/dismiss/:targetId — hide a suggestion from People You May Know
router.post('/dismiss/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  db.prepare(`
    INSERT INTO dismissed_suggestions (user_id, target_id, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, target_id) DO NOTHING
  `).run(req.user!.id, targetId, Date.now());
  res.json({ ok: true });
});

// POST /api/friends/requests/:targetId/accept — accept an incoming follow/nantag request
router.post('/requests/:targetId/accept', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid request ID.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?').run(
    targetId,
    req.user!.id
  );
  db.prepare('INSERT OR IGNORE INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
    targetId,
    req.user!.id,
    Date.now()
  );
  res.json({ ok: true });
});

// DELETE /api/friends/requests/:targetId — decline/remove an incoming request
router.delete('/requests/:targetId', requireAuth, (req: AuthedRequest, res) => {
  const targetId = Number(req.params.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Invalid request ID.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?').run(
    targetId,
    req.user!.id
  );
  res.json({ ok: true });
});

export default router;
