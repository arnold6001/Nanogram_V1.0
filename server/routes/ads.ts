import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAdmin, requireAuth, type AuthedRequest } from '../middleware.ts';
import { getClientIp } from '../security.ts';

const router = Router();

export interface AdSettings {
  feedAdsEnabled: boolean;
  feedFrequency: number;
  hideForVerified: boolean;
  adsensePublisherId: string;
  adsenseSlotId: string;
  customBannerUrl: string;
  customBannerTargetUrl: string;
  customBannerTitle: string;
}

const DEFAULT_AD_SETTINGS: AdSettings = {
  feedAdsEnabled: true,
  feedFrequency: 6,
  hideForVerified: true,
  adsensePublisherId: '',
  adsenseSlotId: '',
  customBannerUrl: '',
  customBannerTargetUrl: '',
  customBannerTitle: '',
};

function loadAdSettings(db: ReturnType<typeof getDb>): AdSettings {
  try {
    const row = db
      .prepare("SELECT value FROM app_config WHERE key = 'ad_settings'")
      .get() as { value: string } | undefined;
    if (!row?.value) return { ...DEFAULT_AD_SETTINGS };
    const parsed = JSON.parse(row.value) as Partial<AdSettings>;
    return {
      feedAdsEnabled: typeof parsed.feedAdsEnabled === 'boolean' ? parsed.feedAdsEnabled : true,
      feedFrequency:
        typeof parsed.feedFrequency === 'number' && Number.isFinite(parsed.feedFrequency)
          ? Math.max(2, Math.min(20, Math.round(parsed.feedFrequency)))
          : 6,
      hideForVerified: typeof parsed.hideForVerified === 'boolean' ? parsed.hideForVerified : true,
      adsensePublisherId: typeof parsed.adsensePublisherId === 'string' ? parsed.adsensePublisherId.trim().slice(0, 64) : '',
      adsenseSlotId: typeof parsed.adsenseSlotId === 'string' ? parsed.adsenseSlotId.trim().slice(0, 64) : '',
      customBannerUrl: typeof parsed.customBannerUrl === 'string' ? parsed.customBannerUrl.trim().slice(0, 600) : '',
      customBannerTargetUrl: typeof parsed.customBannerTargetUrl === 'string' ? parsed.customBannerTargetUrl.trim().slice(0, 600) : '',
      customBannerTitle: typeof parsed.customBannerTitle === 'string' ? parsed.customBannerTitle.trim().slice(0, 120) : '',
    };
  } catch {
    return { ...DEFAULT_AD_SETTINGS };
  }
}

function saveAdSettings(db: ReturnType<typeof getDb>, next: AdSettings): void {
  db.prepare(
    `INSERT INTO app_config (key, value) VALUES ('ad_settings', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(next));
}

function sanitizeMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/uploads/')) return trimmed;
  return sanitizeHttpUrl(trimmed);
}

function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href;
  } catch {
    return '';
  }
}

interface AdRow {
  id: number;
  post_id: number | null;
  chronicle_id: number | null;
  advertiser_user_id: number;
  placement: 'post' | 'insight' | 'chronicle';
  caption: string;
  media_url: string;
  media_kind: 'image' | 'video';
  target_url: string;
  cta_label: string;
  algorithm: 'balanced' | 'engagement' | 'reach' | 'boost';
  frequency_every: number;
  target_audience: 'all' | 'high_engagement' | 'new_users' | 'creators';
  priority: number;
  is_active: number;
  is_pinned_top?: number;
  starts_at: number;
  ends_at: number | null;
  impressions_count: number;
  clicks_count: number;
  created_at: number;
  username: string;
  display_name: string;
  avatar_url: string;
  has_badge: number;
}

function serializeAd(r: AdRow) {
  const ctr =
    r.impressions_count > 0
      ? Math.round((r.clicks_count / r.impressions_count) * 1000) / 10
      : 0;
  return {
    id: r.id,
    postId: r.post_id,
    chronicleId: r.chronicle_id,
    placement: r.placement,
    caption: r.caption,
    mediaUrl: r.media_url,
    mediaKind: r.media_kind,
    targetUrl: r.target_url,
    ctaLabel: r.cta_label,
    algorithm: r.algorithm,
    frequencyEvery: r.frequency_every,
    targetAudience: r.target_audience,
    priority: r.priority,
    isActive: r.is_active === 1,
    isPinnedTop: r.is_pinned_top === 1,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    impressionsCount: r.impressions_count,
    clicksCount: r.clicks_count,
    ctr,
    createdAt: r.created_at,
    advertiser: {
      id: r.advertiser_user_id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      hasBadge: r.has_badge === 1,
    },
  };
}

// GET /api/ads/feed?placement=post|insight|chronicle — ranked ads delivered by the selected ad algorithm
router.get('/feed', requireAuth, (req: AuthedRequest, res) => {
  const rawPlacement = String(req.query.placement || 'post').trim().toLowerCase();
  const placement: 'post' | 'insight' | 'chronicle' =
    rawPlacement === 'insight' || rawPlacement === 'chronicle' ? rawPlacement : 'post';

  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();
  const adSettings = loadAdSettings(db);

  // Respect global feed ads toggle and auto-hide ads for Verified Badge users when enabled
  if (!adSettings.feedAdsEnabled) {
    res.json({ ads: [], pinnedAds: [], frequencyEvery: adSettings.feedFrequency, adSettings: null, hiddenForVerified: false });
    return;
  }
  if (adSettings.hideForVerified && req.user!.has_badge === 1) {
    res.json({ ads: [], pinnedAds: [], frequencyEvery: adSettings.feedFrequency, adSettings: null, hiddenForVerified: true });
    return;
  }

  // Gather lightweight audience signals for viewer matching
  const viewerMeta = db
    .prepare('SELECT created_at FROM users WHERE id = ?')
    .get(viewerId) as { created_at: number } | undefined;
  const isNewUser = viewerMeta ? now - viewerMeta.created_at <= 30 * 24 * 60 * 60 * 1000 : false;
  const viewerPostsCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM posts WHERE user_id = ? AND is_archived = 0').get(viewerId) as {
      cnt: number;
    }
  ).cnt;
  const isCreator = viewerPostsCount >= 3;
  const viewerLikesCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM likes WHERE user_id = ?').get(viewerId) as { cnt: number }
  ).cnt;
  const viewerCommentsCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM comments WHERE user_id = ?').get(viewerId) as { cnt: number }
  ).cnt;
  const isHighEngagement = viewerLikesCount + viewerCommentsCount >= 5;

  const rows = db
    .prepare(`
      SELECT
        a.id, a.post_id, a.chronicle_id, a.advertiser_user_id, a.placement, a.caption,
        a.media_url, a.media_kind, a.target_url, a.cta_label, a.algorithm, a.frequency_every,
        a.target_audience, a.priority, a.is_active, COALESCE(a.is_pinned_top, 0) AS is_pinned_top,
        a.starts_at, a.ends_at, a.impressions_count, a.clicks_count, a.created_at,
        u.username, u.display_name, u.avatar_url, u.has_badge
      FROM ads a
      JOIN users u ON u.id = a.advertiser_user_id
      WHERE a.is_active = 1
        AND a.placement = ?
        AND a.starts_at <= ?
        AND (a.ends_at IS NULL OR a.ends_at >= ?)
        AND u.is_banned = 0
      LIMIT 40
    `)
    .all(placement, now, now) as AdRow[];

  // Score each ad according to its configured algorithm + audience fit
  const scored = rows
    .filter((ad) => {
      if (ad.target_audience === 'all') return true;
      if (ad.target_audience === 'new_users') return isNewUser;
      if (ad.target_audience === 'creators') return isCreator;
      if (ad.target_audience === 'high_engagement') return isHighEngagement;
      return true;
    })
    .map((ad) => {
      const ctr = ad.impressions_count > 0 ? ad.clicks_count / ad.impressions_count : 0.04;
      const ageDays = Math.max(0, (now - ad.created_at) / (24 * 60 * 60 * 1000));
      const freshnessBoost = Math.max(0, 10 - ageDays * 0.5);
      const audienceBoost = ad.target_audience === 'all' ? 0 : 8;
      // Gentle deterministic rotation per viewer & hour so ads rotate naturally like a social feed
      const hourBucket = Math.floor(now / (60 * 60 * 1000));
      const jitter = ((ad.id * 31 + viewerId * 17 + hourBucket * 13) % 7) * 0.45;

      let score = 0;
      if (ad.algorithm === 'engagement') {
        score = ad.priority * 1.6 + ctr * 45 + audienceBoost + jitter;
      } else if (ad.algorithm === 'reach') {
        score = ad.priority * 2 + (1 / (1 + ad.impressions_count / 50)) * 25 + freshnessBoost * 0.5 + jitter;
      } else if (ad.algorithm === 'boost') {
        score = ad.priority * 3.5 + 15 + freshnessBoost + jitter;
      } else {
        // balanced
        score = ad.priority * 2 + ctr * 18 + freshnessBoost + audienceBoost * 0.5 + jitter;
      }
      return { ad, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((item) => serializeAd(item.ad));

  const pinnedAds = scored.filter((a) => a.isPinnedTop);
  const rotatingAds = scored.filter((a) => !a.isPinnedTop);
  const frequencyEvery = adSettings.feedFrequency;

  res.json({
    ads: rotatingAds,
    pinnedAds,
    frequencyEvery,
    hiddenForVerified: false,
    adSettings: {
      adsensePublisherId: adSettings.adsensePublisherId,
      adsenseSlotId: adSettings.adsenseSlotId,
      customBannerUrl: adSettings.customBannerUrl,
      customBannerTargetUrl: adSettings.customBannerTargetUrl,
      customBannerTitle: adSettings.customBannerTitle,
      feedFrequency: adSettings.feedFrequency,
    },
  });
});

// POST /api/ads/:id/impression — record an ad impression
router.post('/:id/impression', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid ad id.' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE ads SET impressions_count = impressions_count + 1 WHERE id = ?').run(id);
  res.json({ ok: true });
});

// POST /api/ads/:id/click — record an ad CTA click
router.post('/:id/click', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid ad id.' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE ads SET clicks_count = clicks_count + 1 WHERE id = ?').run(id);
  res.json({ ok: true });
});

// GET /api/ads/admin/search-users?q= — admin user search to pick whose post/insight/chronicle to advertise
router.get('/admin/search-users', requireAdmin, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const db = getDb();
  const like = `%${q}%`;
  const rows = db
    .prepare(`
      SELECT
        u.id, u.username, u.display_name, u.avatar_url, u.has_badge,
        (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'post' AND p.is_archived = 0) AS posts_count,
        (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.post_type = 'insight' AND p.is_archived = 0) AS insights_count,
        (SELECT COUNT(*) FROM chronicles c WHERE c.user_id = u.id) AS chronicles_count
      FROM users u
      WHERE u.is_banned = 0
        AND (? = '' OR LOWER(u.username) LIKE ? OR LOWER(u.display_name) LIKE ?)
      ORDER BY (posts_count + insights_count + chronicles_count) DESC, u.created_at DESC
      LIMIT 25
    `)
    .all(q, like, like) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    posts_count: number;
    insights_count: number;
    chronicles_count: number;
  }>;

  res.json({
    users: rows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      hasBadge: u.has_badge === 1,
      postsCount: u.posts_count,
      insightsCount: u.insights_count,
      chroniclesCount: u.chronicles_count,
    })),
  });
});

// GET /api/ads/admin/user-content/:userId — list a user's posts, insights, and chronicles for advertising
router.get('/admin/user-content/:userId', requireAdmin, (req: AuthedRequest, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Invalid user id.' });
    return;
  }
  const db = getDb();

  const posts = db
    .prepare(`
      SELECT id, post_type, caption, media_url, media_kind, created_at
      FROM posts
      WHERE user_id = ? AND is_archived = 0
      ORDER BY created_at DESC
      LIMIT 60
    `)
    .all(userId) as Array<{
    id: number;
    post_type: 'post' | 'insight';
    caption: string;
    media_url: string;
    media_kind: 'image' | 'video';
    created_at: number;
  }>;

  const chronicles = db
    .prepare(`
      SELECT id, caption, media_url, media_kind, created_at, expires_at
      FROM chronicles
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 40
    `)
    .all(userId) as Array<{
    id: number;
    caption: string;
    media_url: string;
    media_kind: 'image' | 'video';
    created_at: number;
    expires_at: number;
  }>;

  res.json({
    posts: posts.map((p) => ({
      sourceType: p.post_type,
      id: p.id,
      caption: p.caption,
      mediaUrl: p.media_url,
      mediaKind: p.media_kind,
      createdAt: p.created_at,
    })),
    chronicles: chronicles.map((c) => ({
      sourceType: 'chronicle' as const,
      id: c.id,
      caption: c.caption,
      mediaUrl: c.media_url,
      mediaKind: c.media_kind,
      createdAt: c.created_at,
      expiresAt: c.expires_at,
    })),
  });
});

// GET /api/ads/admin/settings — fetch global AdSense & feed monetization settings
router.get('/admin/settings', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDb();
  res.json({ settings: loadAdSettings(db) });
});

const adSettingsSchema = z.object({
  feedAdsEnabled: z.boolean().optional(),
  feedFrequency: z.number().int().min(2).max(20).optional(),
  hideForVerified: z.boolean().optional(),
  adsensePublisherId: z.string().trim().max(64).optional(),
  adsenseSlotId: z.string().trim().max(64).optional(),
  customBannerUrl: z.string().trim().max(600).optional(),
  customBannerTargetUrl: z.string().trim().max(600).optional(),
  customBannerTitle: z.string().trim().max(120).optional(),
});

// PUT /api/ads/admin/settings — save global AdSense & feed monetization settings
router.put('/admin/settings', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = adSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ad settings.' });
    return;
  }
  const db = getDb();
  const current = loadAdSettings(db);
  const d = parsed.data;

  const safeBannerUrl = d.customBannerUrl !== undefined ? (d.customBannerUrl ? sanitizeMediaUrl(d.customBannerUrl) : '') : current.customBannerUrl;
  if (d.customBannerUrl && !safeBannerUrl) {
    res.status(400).json({ error: 'Enter a valid custom banner image URL or upload an image.' });
    return;
  }
  const safeTargetUrl =
    d.customBannerTargetUrl !== undefined
      ? d.customBannerTargetUrl
        ? sanitizeHttpUrl(d.customBannerTargetUrl)
        : ''
      : current.customBannerTargetUrl;
  if (d.customBannerTargetUrl && !safeTargetUrl) {
    res.status(400).json({ error: 'Enter a valid http:// or https:// destination URL.' });
    return;
  }

  const next: AdSettings = {
    feedAdsEnabled: d.feedAdsEnabled ?? current.feedAdsEnabled,
    feedFrequency: d.feedFrequency ?? current.feedFrequency,
    hideForVerified: d.hideForVerified ?? current.hideForVerified,
    adsensePublisherId: d.adsensePublisherId ?? current.adsensePublisherId,
    adsenseSlotId: d.adsenseSlotId ?? current.adsenseSlotId,
    customBannerUrl: safeBannerUrl,
    customBannerTargetUrl: safeTargetUrl,
    customBannerTitle: d.customBannerTitle ?? current.customBannerTitle,
  };
  saveAdSettings(db, next);

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'ad_settings_updated',
    actorUsername: req.user!.username,
    targetLabel: 'ad_settings',
    details: `Feed ads ${next.feedAdsEnabled ? 'ON' : 'OFF'}, every ${next.feedFrequency} posts, hide for verified: ${next.hideForVerified ? 'ON' : 'OFF'}.`,
    ipAddress: getClientIp(req),
  });

  res.json({ settings: next });
});

// GET /api/ads/admin/list — all ad campaigns
router.get('/admin/list', requireAdmin, (_req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        a.id, a.post_id, a.chronicle_id, a.advertiser_user_id, a.placement, a.caption,
        a.media_url, a.media_kind, a.target_url, a.cta_label, a.algorithm, a.frequency_every,
        a.target_audience, a.priority, a.is_active, COALESCE(a.is_pinned_top, 0) AS is_pinned_top,
        a.starts_at, a.ends_at, a.impressions_count, a.clicks_count, a.created_at,
        u.username, u.display_name, u.avatar_url, u.has_badge
      FROM ads a
      JOIN users u ON u.id = a.advertiser_user_id
      ORDER BY COALESCE(a.is_pinned_top, 0) DESC, a.is_active DESC, a.created_at DESC
      LIMIT 150
    `)
    .all() as AdRow[];

  res.json({ ads: rows.map(serializeAd) });
});

const createAdSchema = z.object({
  advertiserUserId: z.number().int().positive(),
  sourceType: z.enum(['post', 'insight', 'chronicle']),
  sourceId: z.number().int().positive(),
  placement: z.enum(['post', 'insight', 'chronicle']),
  targetUrl: z.string().trim().max(500).optional().default(''),
  ctaLabel: z.string().trim().min(2).max(32).default('Visit Site'),
  algorithm: z.enum(['balanced', 'engagement', 'reach', 'boost']).default('balanced'),
  frequencyEvery: z.number().int().min(2).max(20).default(5),
  targetAudience: z.enum(['all', 'high_engagement', 'new_users', 'creators']).default('all'),
  priority: z.number().int().min(1).max(10).default(5),
  durationDays: z.number().int().min(0).max(365).optional().default(14),
  isPinnedTop: z.boolean().optional().default(false),
});

const createCustomAdSchema = z.object({
  caption: z.string().trim().min(1, 'Caption or sponsor headline is required.').max(600),
  mediaUrl: z.string().trim().min(1, 'Attach an image or video URL for the sponsor post.').max(600),
  mediaKind: z.enum(['image', 'video']).optional().default('image'),
  targetUrl: z.string().trim().max(500).optional().default(''),
  ctaLabel: z.string().trim().min(2).max(32).default('Visit Site'),
  placement: z.enum(['post', 'insight', 'chronicle']).optional().default('post'),
  durationDays: z.number().int().min(0).max(365).optional().default(14),
  isPinnedTop: z.boolean().optional().default(true),
  priority: z.number().int().min(1).max(10).optional().default(8),
  frequencyEvery: z.number().int().min(2).max(20).optional().default(6),
});

// POST /api/ads/admin/custom — create a standalone sponsored pinned post directly
router.post('/admin/custom', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = createCustomAdSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sponsor post.' });
    return;
  }
  const d = parsed.data;
  const safeMedia = sanitizeMediaUrl(d.mediaUrl);
  if (!safeMedia) {
    res.status(400).json({ error: 'Invalid media URL. Upload a file or enter a valid http(s) URL.' });
    return;
  }
  const safeTarget = d.targetUrl ? sanitizeHttpUrl(d.targetUrl) : '';
  if (d.targetUrl && !safeTarget) {
    res.status(400).json({ error: 'Enter a valid http:// or https:// destination URL.' });
    return;
  }
  const db = getDb();
  const now = Date.now();
  const endsAt = d.durationDays > 0 ? now + d.durationDays * 24 * 60 * 60 * 1000 : null;

  const info = db
    .prepare(`
      INSERT INTO ads (
        post_id, chronicle_id, advertiser_user_id, placement, caption, media_url, media_kind,
        target_url, cta_label, algorithm, frequency_every, target_audience, priority,
        is_active, is_pinned_top, starts_at, ends_at, created_by, created_at
      )
      VALUES (NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 'boost', ?, 'all', ?, 1, ?, ?, ?, ?, ?)
    `)
    .run(
      req.user!.id,
      d.placement,
      d.caption,
      safeMedia,
      d.mediaKind,
      safeTarget,
      d.ctaLabel,
      d.frequencyEvery,
      d.priority,
      d.isPinnedTop ? 1 : 0,
      now,
      endsAt,
      req.user!.id,
      now
    );

  const created = db
    .prepare(`
      SELECT
        a.id, a.post_id, a.chronicle_id, a.advertiser_user_id, a.placement, a.caption,
        a.media_url, a.media_kind, a.target_url, a.cta_label, a.algorithm, a.frequency_every,
        a.target_audience, a.priority, a.is_active, COALESCE(a.is_pinned_top, 0) AS is_pinned_top,
        a.starts_at, a.ends_at, a.impressions_count, a.clicks_count, a.created_at,
        u.username, u.display_name, u.avatar_url, u.has_badge
      FROM ads a
      JOIN users u ON u.id = a.advertiser_user_id
      WHERE a.id = ?
    `)
    .get(Number(info.lastInsertRowid)) as AdRow;

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'sponsored_post_created',
    actorUsername: req.user!.username,
    targetLabel: `ad:${created.id}`,
    details: `Created custom sponsored ${d.isPinnedTop ? 'pinned ' : ''}post (${d.ctaLabel}).`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({ ad: serializeAd(created) });
});

// POST /api/ads/admin — create a new ad from an existing user's post, insight, or chronicle
router.post('/admin', requireAdmin, (req: AuthedRequest, res) => {
  const parsed = createAdSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ad configuration.' });
    return;
  }

  const db = getDb();
  const data = parsed.data;
  const safeUrl = data.targetUrl ? sanitizeHttpUrl(data.targetUrl) : '';
  if (data.targetUrl && !safeUrl) {
    res.status(400).json({ error: 'Enter a valid http:// or https:// destination link.' });
    return;
  }

  let caption = '';
  let mediaUrl = '';
  let mediaKind: 'image' | 'video' = 'image';
  let postId: number | null = null;
  let chronicleId: number | null = null;

  if (data.sourceType === 'chronicle') {
    const c = db
      .prepare('SELECT id, caption, media_url, media_kind FROM chronicles WHERE id = ? AND user_id = ?')
      .get(data.sourceId, data.advertiserUserId) as
      | { id: number; caption: string; media_url: string; media_kind: 'image' | 'video' }
      | undefined;
    if (!c) {
      res.status(404).json({ error: 'Source chronicle not found.' });
      return;
    }
    chronicleId = c.id;
    caption = c.caption || '';
    mediaUrl = c.media_url;
    mediaKind = c.media_kind;
  } else {
    const p = db
      .prepare('SELECT id, caption, media_url, media_kind FROM posts WHERE id = ? AND user_id = ?')
      .get(data.sourceId, data.advertiserUserId) as
      | { id: number; caption: string; media_url: string; media_kind: 'image' | 'video' }
      | undefined;
    if (!p) {
      res.status(404).json({ error: 'Source post not found.' });
      return;
    }
    postId = p.id;
    caption = p.caption || '';
    mediaUrl = p.media_url;
    mediaKind = p.media_kind;
  }

  const now = Date.now();
  const endsAt = data.durationDays > 0 ? now + data.durationDays * 24 * 60 * 60 * 1000 : null;

  const info = db
    .prepare(`
      INSERT INTO ads (
        post_id, chronicle_id, advertiser_user_id, placement, caption, media_url, media_kind,
        target_url, cta_label, algorithm, frequency_every, target_audience, priority,
        is_active, is_pinned_top, starts_at, ends_at, created_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    `)
    .run(
      postId,
      chronicleId,
      data.advertiserUserId,
      data.placement,
      caption,
      mediaUrl,
      mediaKind,
      safeUrl,
      data.ctaLabel,
      data.algorithm,
      data.frequencyEvery,
      data.targetAudience,
      data.priority,
      data.isPinnedTop ? 1 : 0,
      now,
      endsAt,
      req.user!.id,
      now
    );

  const created = db
    .prepare(`
      SELECT
        a.id, a.post_id, a.chronicle_id, a.advertiser_user_id, a.placement, a.caption,
        a.media_url, a.media_kind, a.target_url, a.cta_label, a.algorithm, a.frequency_every,
        a.target_audience, a.priority, a.is_active, COALESCE(a.is_pinned_top, 0) AS is_pinned_top,
        a.starts_at, a.ends_at, a.impressions_count, a.clicks_count, a.created_at,
        u.username, u.display_name, u.avatar_url, u.has_badge
      FROM ads a
      JOIN users u ON u.id = a.advertiser_user_id
      WHERE a.id = ?
    `)
    .get(Number(info.lastInsertRowid)) as AdRow;

  recordActivityLog({
    level: 'info',
    category: 'admin',
    action: 'ad_campaign_created',
    actorUsername: req.user!.username,
    targetLabel: `@${created.username}`,
    details: `Promoted ${data.sourceType} #${data.sourceId} into ${data.placement} (${data.algorithm}, every ${data.frequencyEvery} items).`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({ ad: serializeAd(created) });
});

const updateAdSchema = z.object({
  isActive: z.boolean().optional(),
  isPinnedTop: z.boolean().optional(),
  algorithm: z.enum(['balanced', 'engagement', 'reach', 'boost']).optional(),
  frequencyEvery: z.number().int().min(2).max(20).optional(),
  priority: z.number().int().min(1).max(10).optional(),
  ctaLabel: z.string().trim().min(2).max(32).optional(),
  targetUrl: z.string().trim().max(500).optional(),
});

// PATCH /api/ads/admin/:id — pause/resume, pin/unpin, or tune ad algorithm
router.patch('/admin/:id', requireAdmin, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const parsed = updateAdSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid ad update.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM ads WHERE id = ?').get(id) as AdRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Ad not found.' });
    return;
  }

  const nextUrl =
    parsed.data.targetUrl !== undefined
      ? parsed.data.targetUrl
        ? sanitizeHttpUrl(parsed.data.targetUrl)
        : ''
      : existing.target_url;
  if (parsed.data.targetUrl && !nextUrl) {
    res.status(400).json({ error: 'Enter a valid http:// or https:// URL.' });
    return;
  }

  db.prepare(`
    UPDATE ads
    SET is_active = ?, is_pinned_top = ?, algorithm = ?, frequency_every = ?, priority = ?, cta_label = ?, target_url = ?
    WHERE id = ?
  `).run(
    parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active,
    parsed.data.isPinnedTop !== undefined ? (parsed.data.isPinnedTop ? 1 : 0) : (existing.is_pinned_top ?? 0),
    parsed.data.algorithm ?? existing.algorithm,
    parsed.data.frequencyEvery ?? existing.frequency_every,
    parsed.data.priority ?? existing.priority,
    parsed.data.ctaLabel ?? existing.cta_label,
    nextUrl,
    id
  );

  const updated = db
    .prepare(`
      SELECT
        a.id, a.post_id, a.chronicle_id, a.advertiser_user_id, a.placement, a.caption,
        a.media_url, a.media_kind, a.target_url, a.cta_label, a.algorithm, a.frequency_every,
        a.target_audience, a.priority, a.is_active, COALESCE(a.is_pinned_top, 0) AS is_pinned_top,
        a.starts_at, a.ends_at, a.impressions_count, a.clicks_count, a.created_at,
        u.username, u.display_name, u.avatar_url, u.has_badge
      FROM ads a
      JOIN users u ON u.id = a.advertiser_user_id
      WHERE a.id = ?
    `)
    .get(id) as AdRow;

  res.json({ ad: serializeAd(updated) });
});

// DELETE /api/ads/admin/:id — remove an ad campaign
router.delete('/admin/:id', requireAdmin, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid ad id.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM ads WHERE id = ?').run(id);
  res.json({ ok: true });
});

export default router;
