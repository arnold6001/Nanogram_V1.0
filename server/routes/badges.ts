import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { saveUploadedMedia } from '../megaStorage.ts';
import { requireAdmin, requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { getClientIp } from '../security.ts';
import { uploadBadgeScreenshot } from '../uploads.ts';

const router = Router();

const BADGE_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const MPESA_BADGE_PAYBILL = '522522';
export const MPESA_BADGE_ACCOUNT = '6234870026939877';

function expireStaleBadgeIfNeeded(db: ReturnType<typeof getDb>, userId: number): { hasBadge: boolean; badgeExpiresAt: number | null } {
  const row = db
    .prepare('SELECT role, has_badge, badge_expires_at FROM users WHERE id = ?')
    .get(userId) as { role: string; has_badge: number; badge_expires_at: number | null } | undefined;
  if (!row) return { hasBadge: false, badgeExpiresAt: null };
  const now = Date.now();
  if (
    row.role !== 'admin' &&
    row.has_badge === 1 &&
    row.badge_expires_at &&
    row.badge_expires_at <= now
  ) {
    db.prepare('UPDATE users SET has_badge = 0, badge_expires_at = NULL WHERE id = ?').run(userId);
    return { hasBadge: false, badgeExpiresAt: null };
  }
  return { hasBadge: row.has_badge === 1, badgeExpiresAt: row.badge_expires_at ?? null };
}

// GET /api/badges/status — current user's verified badge status, 30-day expiry, and recent requests
router.get('/status', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;
  const { hasBadge, badgeExpiresAt } = expireStaleBadgeIfNeeded(db, viewerId);

  const requests = db
    .prepare(`
      SELECT id, payment_method, confirmation_message, screenshot_url, selected_currency, quoted_amount, status, admin_note, created_at, reviewed_at
      FROM badge_purchase_requests
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 10
    `)
    .all(viewerId) as Array<{
    id: number;
    payment_method: 'mpesa' | 'binance';
    confirmation_message: string;
    screenshot_url: string;
    selected_currency: string;
    quoted_amount: string;
    status: 'pending' | 'approved' | 'rejected';
    admin_note: string;
    created_at: number;
    reviewed_at: number | null;
  }>;

  const daysRemaining =
    hasBadge && badgeExpiresAt && badgeExpiresAt > Date.now()
      ? Math.max(1, Math.ceil((badgeExpiresAt - Date.now()) / (24 * 60 * 60 * 1000)))
      : null;

  const pendingRow = requests.find((r) => r.status === 'pending');

  res.json({
    hasBadge,
    badgeExpiresAt,
    daysRemaining,
    priceUsd: 1.0,
    durationDays: 30,
    mpesa: {
      paybill: MPESA_BADGE_PAYBILL,
      accountNumber: MPESA_BADGE_ACCOUNT,
    },
    pendingRequest: pendingRow
      ? {
          id: pendingRow.id,
          paymentMethod: pendingRow.payment_method,
          confirmationMessage: pendingRow.confirmation_message,
          screenshotUrl: pendingRow.screenshot_url,
          selectedCurrency: pendingRow.selected_currency || 'KES',
          quotedAmount: pendingRow.quoted_amount || '',
          status: 'pending',
          createdAt: pendingRow.created_at,
        }
      : null,
    requests: requests.map((r) => ({
      id: r.id,
      paymentMethod: r.payment_method,
      confirmationMessage: r.confirmation_message,
      screenshotUrl: r.screenshot_url,
      selectedCurrency: r.selected_currency || 'KES',
      quotedAmount: r.quoted_amount || '',
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
    })),
  });
});

// POST /api/badges/request — submit M-Pesa confirmation message + screenshot for verified badge review
router.post('/request', requireAuth, uploadBadgeScreenshot.single('screenshot'), async (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;

  const paymentMethod = String(req.body?.paymentMethod || 'mpesa').trim().toLowerCase();
  if (paymentMethod === 'binance') {
    res.status(400).json({ error: 'Binance payments are coming soon. Please use M-Pesa for now.' });
    return;
  }
  if (paymentMethod !== 'mpesa') {
    res.status(400).json({ error: 'Unsupported payment method.' });
    return;
  }

  const confirmationMessage = String(req.body?.confirmationMessage || '').trim();
  if (confirmationMessage.length < 8) {
    res.status(400).json({ error: 'Please paste your full M-Pesa confirmation message.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please upload a screenshot of your M-Pesa confirmation message.' });
    return;
  }

  const existingPending = db
    .prepare("SELECT id FROM badge_purchase_requests WHERE user_id = ? AND status = 'pending' LIMIT 1")
    .get(viewerId) as { id: number } | undefined;
  if (existingPending) {
    res.status(409).json({ error: 'You already have a verified badge request waiting for review.' });
    return;
  }

  const selectedCurrency = String(req.body?.selectedCurrency || 'KES')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 8) || 'KES';
  const quotedAmount = String(req.body?.quotedAmount || '').trim().slice(0, 40);

  const screenshotUrl = await saveUploadedMedia('badges', req.file);
  const now = Date.now();
  const info = db
    .prepare(`
      INSERT INTO badge_purchase_requests (user_id, payment_method, confirmation_message, screenshot_url, selected_currency, quoted_amount, status, created_at)
      VALUES (?, 'mpesa', ?, ?, ?, ?, 'pending', ?)
    `)
    .run(viewerId, confirmationMessage.slice(0, 1200), screenshotUrl, selectedCurrency, quotedAmount, now);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'badge_purchase_requested',
    actorUsername: req.user!.username,
    targetLabel: `@${req.user!.username}`,
    details: `Submitted M-Pesa verified badge request #${Number(info.lastInsertRowid)}${quotedAmount ? ` (${selectedCurrency} ${quotedAmount})` : ''}.`,
    ipAddress: getClientIp(req),
  });

  // Notify admins inside the app so requests are noticed right away
  const admins = db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND is_banned = 0")
    .all() as Array<{ id: number }>;
  for (const admin of admins) {
    createAndPushNotification({
      recipientId: admin.id,
      type: 'admin',
      title: 'New Verified Badge Request',
      body: `@${req.user!.username} submitted an M-Pesa payment proof${quotedAmount ? ` (${quotedAmount})` : ''} for a 30-day blue badge.`,
      targetUrl: '/admin',
    });
  }

  res.status(201).json({
    request: {
      id: Number(info.lastInsertRowid),
      paymentMethod: 'mpesa',
      confirmationMessage: confirmationMessage.slice(0, 1200),
      screenshotUrl,
      selectedCurrency,
      quotedAmount,
      status: 'pending',
      adminNote: '',
      createdAt: now,
      reviewedAt: null,
    },
  });
});

// GET /api/badges/admin/requests — admin list of all verified badge purchase requests
router.get('/admin/requests', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        r.id, r.user_id, r.payment_method, r.confirmation_message, r.screenshot_url,
        r.selected_currency, r.quoted_amount,
        r.status, r.admin_note, r.created_at, r.reviewed_at,
        u.username, u.display_name, u.avatar_url, u.email, u.phone_number, u.has_badge, u.badge_expires_at
      FROM badge_purchase_requests r
      JOIN users u ON u.id = r.user_id
      ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
      LIMIT 150
    `)
    .all() as Array<{
    id: number;
    user_id: number;
    payment_method: 'mpesa' | 'binance';
    confirmation_message: string;
    screenshot_url: string;
    selected_currency: string;
    quoted_amount: string;
    status: 'pending' | 'approved' | 'rejected';
    admin_note: string;
    created_at: number;
    reviewed_at: number | null;
    username: string;
    display_name: string;
    avatar_url: string;
    email: string;
    phone_number: string;
    has_badge: number;
    badge_expires_at: number | null;
  }>;

  res.json({
    requests: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      email: r.email,
      phoneNumber: r.phone_number,
      hasBadge: r.has_badge === 1,
      badgeExpiresAt: r.badge_expires_at,
      paymentMethod: r.payment_method,
      confirmationMessage: r.confirmation_message,
      screenshotUrl: r.screenshot_url,
      selectedCurrency: r.selected_currency || 'KES',
      quotedAmount: r.quoted_amount || '',
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
    })),
  });
});

const reviewBadgeSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  adminNote: z.string().trim().max(240).optional().default(''),
});

// PATCH /api/badges/admin/requests/:id/review — approve (grants 30-day badge) or reject a request
router.patch('/admin/requests/:id/review', requireAdmin, (req: AuthedRequest, res) => {
  const requestId = Number(req.params.id);
  const parsed = reviewBadgeSchema.safeParse(req.body);
  if (!Number.isInteger(requestId) || requestId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid review request.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(`
      SELECT r.id, r.user_id, r.status, u.username
      FROM badge_purchase_requests r
      JOIN users u ON u.id = r.user_id
      WHERE r.id = ?
    `)
    .get(requestId) as { id: number; user_id: number; status: string; username: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Badge request not found.' });
    return;
  }

  const now = Date.now();
  const status = parsed.data.decision === 'approve' ? 'approved' : 'rejected';
  const note = parsed.data.adminNote.trim();
  const expiresAt = status === 'approved' ? now + BADGE_DURATION_MS : null;

  db.transaction(() => {
    db.prepare(`
      UPDATE badge_purchase_requests
      SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ?
      WHERE id = ?
    `).run(status, note, now, req.user!.id, requestId);

    if (status === 'approved') {
      db.prepare('UPDATE users SET has_badge = 1, badge_expires_at = ? WHERE id = ?').run(expiresAt, row.user_id);
    }
  })();

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: status === 'approved' ? 'badge_request_approved' : 'badge_request_rejected',
    actorUsername: req.user!.username,
    targetLabel: `@${row.username}`,
    details:
      status === 'approved'
        ? `Approved verified badge request #${requestId} (valid for 30 days).`
        : `Rejected verified badge request #${requestId}.${note ? ` Note: ${note}` : ''}`,
    ipAddress: getClientIp(req),
  });

  // Send notification as Nanogram (actorId omitted so user sees "Nanogram", not the admin!)
  createAndPushNotification({
    recipientId: row.user_id,
    actorId: null,
    type: 'badge',
    title: status === 'approved' ? 'Nanogram · Verified Badge Approved' : 'Nanogram · Verified Badge Update',
    body:
      note ||
      (status === 'approved'
        ? 'Your payment was confirmed! Your blue verified badge is now active for 30 days.'
        : 'Your verified badge payment proof could not be verified. Please double-check your M-Pesa message and try again.'),
    targetUrl: `/profile/${row.username}`,
  });

  res.json({
    id: requestId,
    status,
    badgeExpiresAt: expiresAt,
    adminNote: note,
  });
});

export default router;
