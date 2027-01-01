import { Router } from 'express';
import { z } from 'zod';
import { flushCloudSqlSync } from '../../src/db/cloudSync.ts';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAdmin, requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { flushPostgresSync } from '../postgres.ts';
import { emitRealtimeEvent } from '../realtime.ts';
import { getClientIp } from '../security.ts';

const router = Router();

const REQUIRED_NANTAGGERS = 10;
const REQUIRED_POSTS = 20;
const POSTS_PER_CREDIT = 2;

function computeMonetizationStats(db: ReturnType<typeof getDb>, userId: number) {
  const nantaggersRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM nantags WHERE following_id = ?')
    .get(userId) as { cnt: number };
  const postsRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM posts WHERE user_id = ? AND is_archived = 0")
    .get(userId) as { cnt: number };
  const likesRow = db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM likes l
      JOIN posts p ON p.id = l.post_id
      WHERE p.user_id = ? AND p.is_archived = 0
    `)
    .get(userId) as { cnt: number };
  const commentsRow = db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM comments c
      JOIN posts p ON p.id = c.post_id
      WHERE p.user_id = ? AND p.is_archived = 0
    `)
    .get(userId) as { cnt: number };
  const sharesRow = db
    .prepare(`
      SELECT COALESCE(SUM(shares_count), 0) AS cnt
      FROM posts
      WHERE user_id = ? AND is_archived = 0
    `)
    .get(userId) as { cnt: number };
  let viewsRow: { cnt: number } = { cnt: 0 };
  try {
    viewsRow = db
      .prepare(`
        SELECT COALESCE(SUM(views_count), 0) AS cnt
        FROM insights
        WHERE user_id = ?
      `)
      .get(userId) as { cnt: number };
  } catch {
    viewsRow = { cnt: 0 };
  }
  const redeemedRow = db
    .prepare(`
      SELECT COALESCE(SUM(credits_amount), 0) AS total
      FROM monetization_redemptions
      WHERE user_id = ? AND status IN ('pending', 'paid')
    `)
    .get(userId) as { total: number };
  const paidRow = db
    .prepare(`
      SELECT COALESCE(SUM(credits_amount), 0) AS total
      FROM monetization_redemptions
      WHERE user_id = ? AND status = 'paid'
    `)
    .get(userId) as { total: number };
  const pendingRow = db
    .prepare(`
      SELECT COALESCE(SUM(credits_amount), 0) AS total
      FROM monetization_redemptions
      WHERE user_id = ? AND status = 'pending'
    `)
    .get(userId) as { total: number };

  const nantaggersCount = nantaggersRow?.cnt ?? 0;
  const postsCount = postsRow?.cnt ?? 0;
  const likesCount = likesRow?.cnt ?? 0;
  const commentsCount = commentsRow?.cnt ?? 0;
  const sharesCount = sharesRow?.cnt ?? 0;
  const viewsCount = viewsRow?.cnt ?? 0;

  const isEligible = nantaggersCount >= REQUIRED_NANTAGGERS && postsCount >= REQUIRED_POSTS;
  const earnedCredits = isEligible ? Math.floor(postsCount / POSTS_PER_CREDIT) : 0;
  const reservedCredits = redeemedRow?.total ?? 0;
  const paidCredits = paidRow?.total ?? 0;
  const pendingCredits = pendingRow?.total ?? 0;
  const availableCredits = Math.max(0, earnedCredits - reservedCredits);

  const postsTowardNextCredit = postsCount % POSTS_PER_CREDIT;
  const postsNeededForNextCredit = POSTS_PER_CREDIT - postsTowardNextCredit;

  return {
    requirements: {
      nantaggers: REQUIRED_NANTAGGERS,
      posts: REQUIRED_POSTS,
      postsPerCredit: POSTS_PER_CREDIT,
    },
    isEligible,
    nantaggersCount,
    postsCount,
    earnedCredits,
    paidCredits,
    pendingCredits,
    redeemedCredits: reservedCredits,
    availableCredits,
    nextCreditProgress: {
      current: postsTowardNextCredit,
      required: POSTS_PER_CREDIT,
      remaining: postsNeededForNextCredit,
    },
    engagement: {
      likes: likesCount,
      comments: commentsCount,
      shares: sharesCount,
      views: viewsCount,
      total: likesCount + commentsCount + sharesCount + viewsCount,
    },
  };
}

// GET /api/monetization/status — user's eligibility, engagement metrics, NanoCredits balance, and payout history
router.get('/status', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const stats = computeMonetizationStats(db, viewerId);

  const history = db
    .prepare(`
      SELECT id, credits_amount, payment_method, full_name, phone_number, status, admin_note, created_at, reviewed_at
      FROM monetization_redemptions
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 30
    `)
    .all(viewerId) as Array<{
    id: number;
    credits_amount: number;
    payment_method: 'mpesa' | 'binance';
    full_name: string;
    phone_number: string;
    status: 'pending' | 'paid' | 'rejected';
    admin_note: string;
    created_at: number;
    reviewed_at: number | null;
  }>;

  const userProfile = db
    .prepare('SELECT display_name, phone_number FROM users WHERE id = ? LIMIT 1')
    .get(viewerId) as { display_name: string; phone_number: string } | undefined;

  const latestRedemption = history[0];
  res.json({
    ...stats,
    lastPayoutDetails: {
      fullName: latestRedemption?.full_name || userProfile?.display_name || '',
      phoneNumber: latestRedemption?.phone_number || userProfile?.phone_number || '',
    },
    redemptions: history.map((r) => ({
      id: r.id,
      creditsAmount: r.credits_amount,
      paymentMethod: r.payment_method,
      fullName: r.full_name,
      phoneNumber: r.phone_number,
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
    })),
  });
});

const redeemSchema = z.object({
  paymentMethod: z.enum(['mpesa', 'binance']),
  fullName: z.string().trim().min(2, 'Enter your full name.').max(80),
  phoneNumber: z.string().trim().min(7, 'Enter a valid M-Pesa phone number.').max(24),
  creditsAmount: z.number().int().positive('Enter at least 1 NanoCredit to redeem.'),
});

// POST /api/monetization/redeem — immediately deduct NanoCredits and submit payout request
router.post('/redeem', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = redeemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid redemption request.' });
    return;
  }

  if (parsed.data.paymentMethod === 'binance') {
    res.status(400).json({ error: 'Binance payouts are coming soon. Please redeem via M-Pesa for now.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();

  let insertedId = 0;
  let errorStatus = 0;
  let errorMessage = '';

  const runRedeem = db.transaction(() => {
    const stats = computeMonetizationStats(db, viewerId);
    if (!stats.isEligible) {
      errorStatus = 403;
      errorMessage = `You need at least ${REQUIRED_NANTAGGERS} nantaggers and ${REQUIRED_POSTS} posts to redeem NanoCredits.`;
      return;
    }
    if (parsed.data.creditsAmount > stats.availableCredits) {
      errorStatus = 400;
      errorMessage = `You only have ${stats.availableCredits} available NanoCredit${stats.availableCredits === 1 ? '' : 's'}.`;
      return;
    }
    const info = db
      .prepare(`
        INSERT INTO monetization_redemptions (
          user_id, credits_amount, payment_method, full_name, phone_number, status, created_at
        )
        VALUES (?, ?, 'mpesa', ?, ?, 'pending', ?)
      `)
      .run(viewerId, parsed.data.creditsAmount, parsed.data.fullName, parsed.data.phoneNumber, now);
    insertedId = Number(info.lastInsertRowid);
  });

  runRedeem();

  if (errorStatus) {
    res.status(errorStatus).json({ error: errorMessage });
    return;
  }

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'monetization_redeem_requested',
    actorUsername: req.user!.username,
    targetLabel: `@${req.user!.username}`,
    details: `Requested M-Pesa redemption of ${parsed.data.creditsAmount} NanoCredit(s) (${parsed.data.phoneNumber}).`,
    ipAddress: getClientIp(req),
  });

  const admins = db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND is_banned = 0")
    .all() as Array<{ id: number }>;
  for (const admin of admins) {
    createAndPushNotification({
      recipientId: admin.id,
      type: 'admin',
      title: 'New Monetization Payout Request',
      body: `@${req.user!.username} wants to redeem ${parsed.data.creditsAmount} NanoCredit${parsed.data.creditsAmount === 1 ? '' : 's'} via M-Pesa.`,
      targetUrl: '/admin',
    });
  }

  emitRealtimeEvent(
    [viewerId, ...admins.map((a) => a.id)],
    'monetization:updated',
    { userId: viewerId, action: 'redeem', redemptionId: insertedId }
  );

  await Promise.allSettled([flushCloudSqlSync(), flushPostgresSync()]);

  const updated = computeMonetizationStats(db, viewerId);
  res.status(201).json({
    redemption: {
      id: insertedId,
      creditsAmount: parsed.data.creditsAmount,
      paymentMethod: 'mpesa',
      fullName: parsed.data.fullName,
      phoneNumber: parsed.data.phoneNumber,
      status: 'pending',
      adminNote: '',
      createdAt: now,
      reviewedAt: null,
    },
    availableCredits: updated.availableCredits,
    redeemedCredits: updated.redeemedCredits,
    pendingCredits: updated.pendingCredits,
  });
});

// DELETE /api/monetization/redemptions/:id — allow creator to cancel a pending payout and refund NanoCredits
router.delete('/redemptions/:id', requireAuth, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid redemption ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const existing = db
    .prepare('SELECT id, user_id, credits_amount, status FROM monetization_redemptions WHERE id = ?')
    .get(id) as { id: number; user_id: number; credits_amount: number; status: string } | undefined;

  if (!existing || existing.user_id !== viewerId) {
    res.status(404).json({ error: 'Payout request not found.' });
    return;
  }
  if (existing.status !== 'pending') {
    res.status(409).json({ error: 'Only pending payout requests can be cancelled.' });
    return;
  }

  db.prepare("DELETE FROM monetization_redemptions WHERE id = ? AND user_id = ? AND status = 'pending'").run(
    id,
    viewerId
  );

  const admins = db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND is_banned = 0")
    .all() as Array<{ id: number }>;
  emitRealtimeEvent(
    [viewerId, ...admins.map((a) => a.id)],
    'monetization:updated',
    { userId: viewerId, action: 'cancelled', redemptionId: id }
  );

  await Promise.allSettled([flushCloudSqlSync(), flushPostgresSync()]);

  const updated = computeMonetizationStats(db, viewerId);
  res.json({
    ok: true,
    availableCredits: updated.availableCredits,
    pendingCredits: updated.pendingCredits,
  });
});

// GET /api/monetization/admin/redemptions — admin list of all redemption payout requests
router.get('/admin/redemptions', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        r.id, r.user_id, r.credits_amount, r.payment_method, r.full_name, r.phone_number,
        r.status, r.admin_note, r.created_at, r.reviewed_at,
        u.username, u.display_name, u.avatar_url, u.email
      FROM monetization_redemptions r
      JOIN users u ON u.id = r.user_id
      ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
      LIMIT 150
    `)
    .all() as Array<{
    id: number;
    user_id: number;
    credits_amount: number;
    payment_method: 'mpesa' | 'binance';
    full_name: string;
    phone_number: string;
    status: 'pending' | 'paid' | 'rejected';
    admin_note: string;
    created_at: number;
    reviewed_at: number | null;
    username: string;
    display_name: string;
    avatar_url: string;
    email: string;
  }>;

  res.json({
    redemptions: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      email: r.email,
      creditsAmount: r.credits_amount,
      paymentMethod: r.payment_method,
      fullName: r.full_name,
      phoneNumber: r.phone_number,
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
    })),
  });
});

const reviewRedemptionSchema = z.object({
  decision: z.enum(['paid', 'reject']),
  adminNote: z.string().trim().max(240).optional().default(''),
});

// PATCH /api/monetization/admin/redemptions/:id/review — mark paid (notify as Nanogram) or reject (refunds credits)
router.patch('/admin/redemptions/:id/review', requireAdmin, async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const parsed = reviewRedemptionSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid payout review request.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(`
      SELECT r.id, r.user_id, r.credits_amount, r.payment_method, r.phone_number, r.status, u.username
      FROM monetization_redemptions r
      JOIN users u ON u.id = r.user_id
      WHERE r.id = ?
    `)
    .get(id) as
    | {
        id: number;
        user_id: number;
        credits_amount: number;
        payment_method: string;
        phone_number: string;
        status: string;
        username: string;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Redemption request not found.' });
    return;
  }
  if (row.status !== 'pending') {
    res.status(409).json({ error: `This payout request has already been marked ${row.status}.` });
    return;
  }

  const now = Date.now();
  const status = parsed.data.decision === 'paid' ? 'paid' : 'rejected';
  const note = parsed.data.adminNote.trim();

  db.prepare(`
    UPDATE monetization_redemptions
    SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ?
    WHERE id = ? AND status = 'pending'
  `).run(status, note, now, req.user!.id, id);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: status === 'paid' ? 'monetization_payout_paid' : 'monetization_payout_rejected',
    actorUsername: req.user!.username,
    targetLabel: `@${row.username}`,
    details:
      status === 'paid'
        ? `Marked payout #${id} (${row.credits_amount} NanoCredits) as paid via ${row.payment_method.toUpperCase()}.`
        : `Rejected payout #${id}; refunded ${row.credits_amount} NanoCredits.`,
    ipAddress: getClientIp(req),
  });

  // Notify user from Nanogram (actorId: null so it never displays the admin's personal account)
  createAndPushNotification({
    recipientId: row.user_id,
    actorId: null,
    type: 'system',
    title: status === 'paid' ? 'Nanogram · You Have Been Paid' : 'Nanogram · Payout Update',
    body:
      note ||
      (status === 'paid'
        ? `You have been paid for ${row.credits_amount} NanoCredit${row.credits_amount === 1 ? '' : 's'} via M-Pesa (${row.phone_number}). Thank you for creating on Nanogram!`
        : `Your redemption request for ${row.credits_amount} NanoCredit${row.credits_amount === 1 ? '' : 's'} was declined and the credits have been returned to your balance.`),
    targetUrl: '/settings',
  });

  const admins = db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND is_banned = 0")
    .all() as Array<{ id: number }>;
  emitRealtimeEvent(
    [row.user_id, ...admins.map((a) => a.id)],
    'monetization:updated',
    { userId: row.user_id, action: status, redemptionId: id }
  );

  await Promise.allSettled([flushCloudSqlSync(), flushPostgresSync()]);

  res.json({
    id,
    status,
    adminNote: note,
    reviewedAt: now,
  });
});

export default router;
