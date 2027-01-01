import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { z } from 'zod';
import { ENV_ADMIN } from './config.ts';
import { getDb } from './db.ts';
import {
  decryptSecret,
  encryptSecret,
  getActiveMegaConfig,
  getAppRootFolder,
  getMegaClient,
  getOrCreateFolder,
  type MegaNode,
} from './megaStorage.ts';
import { syncPostHashtags } from './social-data.ts';

const CONFIG_KEY_BACKUP_PASS_ENC = 'cloud_backup_pass_enc';
const CONFIG_KEY_MEGA_AUTO = 'cloud_backup_mega_auto';
const CONFIG_KEY_MEGA_LAST_AT = 'cloud_backup_mega_last_at';
const CONFIG_KEY_MEGA_LAST_SUMMARY = 'cloud_backup_mega_last_summary';

const CONFIG_KEY_GH_REPO = 'cloud_backup_gh_repo';
const CONFIG_KEY_GH_BRANCH = 'cloud_backup_gh_branch';
const CONFIG_KEY_GH_PATH = 'cloud_backup_gh_path';
const CONFIG_KEY_GH_TOKEN_ENC = 'cloud_backup_gh_token_enc';
const CONFIG_KEY_GH_LAST_AT = 'cloud_backup_gh_last_at';
const CONFIG_KEY_GH_LAST_SUMMARY = 'cloud_backup_gh_last_summary';

const MEGA_BACKUP_FOLDER = 'backups';
const MEGA_BACKUP_FILENAME = 'nanogram-db-latest.ngbak.json';
const AUTO_BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const AUTO_BACKUP_CHECK_MS = 15 * 60 * 1000; // Check every 15 minutes
const MAX_DOWNLOAD_BYTES = 35 * 1024 * 1024; // 35 MB safety cap

const REPO_RE = /^[a-zA-Z0-9._-]{1,100}\/[a-zA-Z0-9._-]{1,100}$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]{1,100}$/;
const FILE_PATH_RE = /^[a-zA-Z0-9._/-]{1,160}$/;

const GITHUB_API_BASE = 'https://api.github.com';

export interface BackupSummary {
  users: number;
  posts: number;
  chronicles: number;
  messages: number;
}

export interface RestoreResult {
  users: number;
  posts: number;
  chronicles: number;
  messages: number;
}

export interface EncryptedBackupEnvelope {
  format: 'nanogram-encrypted-backup';
  version: 1;
  kdf: 'scrypt';
  cipher: 'aes-256-gcm';
  salt: string;
  iv: string;
  tag: string;
  createdAt: number;
  summary: BackupSummary;
  payload: string;
}

export interface CloudBackupPublicStatus {
  hasSavedPassphrase: boolean;
  passphraseSource: 'env' | 'admin' | 'none';
  mega: {
    storageConnected: boolean;
    autoBackupEnabled: boolean;
    lastBackupAt: number | null;
    lastSummary: BackupSummary | null;
  };
  github: {
    configured: boolean;
    repo: string;
    branch: string;
    filePath: string;
    lastBackupAt: number | null;
    lastSummary: BackupSummary | null;
  };
}

export const backupRestoreSchema = z.object({
  version: z.number().int().min(1),
  users: z.array(z.record(z.string(), z.unknown())).max(100000),
  nantags: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  follow_requests: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  user_blocks: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  account_reports: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  saved_posts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  posts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  post_tags: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicles: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_polls: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_poll_votes: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_reactions: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_comments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_views: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  chronicle_hidden_users: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  likes: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  comments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  messages: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  password_reset_requests: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  monetization_redemptions: z.array(z.record(z.string(), z.unknown())).optional().default([]),
});

const encryptedEnvelopeSchema = z.object({
  format: z.literal('nanogram-encrypted-backup'),
  version: z.literal(1),
  kdf: z.literal('scrypt'),
  cipher: z.literal('aes-256-gcm'),
  salt: z.string().min(8).max(200),
  iv: z.string().min(8).max(200),
  tag: z.string().min(8).max(200),
  createdAt: z.number().finite(),
  summary: z
    .object({
      users: z.number().int().min(0),
      posts: z.number().int().min(0),
      chronicles: z.number().int().min(0),
      messages: z.number().int().min(0),
    })
    .optional(),
  payload: z.string().min(1),
});

function getConfigValue(key: string): string {
  const db = getDb();
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value || '';
}

function setConfigValue(key: string, value: string): void {
  getDb().prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(key, value);
}

function parseSummary(raw: string): BackupSummary | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BackupSummary>;
    if (
      typeof parsed.users === 'number' &&
      typeof parsed.posts === 'number' &&
      typeof parsed.chronicles === 'number' &&
      typeof parsed.messages === 'number'
    ) {
      return {
        users: parsed.users,
        posts: parsed.posts,
        chronicles: parsed.chronicles,
        messages: parsed.messages,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getEffectivePassphrase(overridePassphrase?: string): string | null {
  const manual = (overridePassphrase || '').trim();
  if (manual.length >= 8) return manual;

  const envPass = (process.env.BACKUP_PASSPHRASE || '').trim();
  if (envPass.length >= 8) return envPass;

  const enc = getConfigValue(CONFIG_KEY_BACKUP_PASS_ENC);
  if (!enc) return null;
  const decrypted = decryptSecret(enc);
  return decrypted && decrypted.length >= 8 ? decrypted : null;
}

export function saveBackupPassphrase(passphrase: string): void {
  const clean = passphrase.trim();
  if (clean.length < 8) {
    throw new Error('Use a backup passphrase of at least 8 characters.');
  }
  setConfigValue(CONFIG_KEY_BACKUP_PASS_ENC, encryptSecret(clean));
}

export function buildBackupPayload() {
  const db = getDb();
  const users = db
    .prepare(
      `
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, password_hash,
             role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users
      WHERE role = 'user'
      ORDER BY id ASC
    `
    )
    .all();
  const posts = db
    .prepare(
      `
      SELECT id, user_id, post_type, caption, media_url, media_kind, shares_count, created_at
      FROM posts ORDER BY id ASC
    `
    )
    .all();
  const chronicles = db
    .prepare(
      `
      SELECT id, user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist,
             editor_meta, audience, expires_at, created_at
      FROM chronicles ORDER BY id ASC
    `
    )
    .all();
  const messages = db
    .prepare(
      `
      SELECT id, sender_id, receiver_id, body, shared_post_id, read_at, created_at
      FROM messages ORDER BY id ASC
    `
    )
    .all();

  return {
    version: 1,
    exportedAt: Date.now(),
    users,
    nantags: db.prepare('SELECT follower_id, following_id, created_at FROM nantags').all(),
    follow_requests: db.prepare('SELECT requester_id, target_id, created_at FROM follow_requests').all(),
    user_blocks: db.prepare('SELECT blocker_id, blocked_id, created_at FROM user_blocks').all(),
    account_reports: db
      .prepare(
        `
      SELECT reporter_id, target_id, reason, status, created_at, reviewed_at
      FROM account_reports
    `
      )
      .all(),
    posts,
    post_tags: db.prepare('SELECT post_id, user_id, tag_x, tag_y, created_at FROM post_tags').all(),
    chronicles,
    chronicle_polls: db
      .prepare('SELECT chronicle_id, question, option_a, option_b, created_at FROM chronicle_polls')
      .all(),
    chronicle_poll_votes: db
      .prepare('SELECT chronicle_id, user_id, choice, created_at FROM chronicle_poll_votes')
      .all(),
    chronicle_reactions: db
      .prepare('SELECT chronicle_id, user_id, emoji, created_at FROM chronicle_reactions')
      .all(),
    chronicle_comments: db
      .prepare('SELECT id, chronicle_id, user_id, body, created_at FROM chronicle_comments ORDER BY id ASC')
      .all(),
    chronicle_views: db
      .prepare('SELECT chronicle_id, viewer_id, viewed_at FROM chronicle_views')
      .all(),
    chronicle_hidden_users: db
      .prepare('SELECT owner_id, hidden_user_id, created_at FROM chronicle_hidden_users')
      .all(),
    likes: db.prepare('SELECT user_id, post_id, created_at FROM likes').all(),
    saved_posts: db.prepare('SELECT user_id, post_id, created_at FROM saved_posts').all(),
    comments: db
      .prepare('SELECT id, post_id, user_id, body, created_at FROM comments ORDER BY id ASC')
      .all(),
    messages,
    password_reset_requests: db
      .prepare(
        `
      SELECT id, user_id, contact_email, identifier, note, status, created_at, resolved_at
      FROM password_reset_requests ORDER BY id ASC
    `
      )
      .all(),
    monetization_redemptions: db
      .prepare(
        `
      SELECT id, user_id, credits_amount, payment_method, full_name, phone_number,
             status, admin_note, created_at, reviewed_at, reviewed_by
      FROM monetization_redemptions ORDER BY id ASC
    `
      )
      .all(),
  };
}

export function restoreBackupPayload(rawInput: unknown): RestoreResult {
  const parsed = backupRestoreSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Error('Invalid backup file format.');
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

    const insertPostTag = db.prepare(
      'INSERT OR IGNORE INTO post_tags (post_id, user_id, tag_x, tag_y, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const raw of data.post_tags) {
      const pid = postIdMap.get(Number(raw.post_id));
      const uid = userIdMap.get(Number(raw.user_id));
      if (pid && uid) {
        insertPostTag.run(
          pid,
          uid,
          Math.min(0.96, Math.max(0.04, Number(raw.tag_x) || 0.5)),
          Math.min(0.96, Math.max(0.04, Number(raw.tag_y) || 0.5)),
          Number(raw.created_at) || Date.now()
        );
      }
    }

    const existingChronCheck = db.prepare(
      'SELECT id FROM chronicles WHERE user_id = ? AND media_url = ? AND created_at = ? LIMIT 1'
    );
    const insertChron = db.prepare(`
      INSERT INTO chronicles (
        user_id, caption, media_url, media_kind, audio_url, audio_title, audio_artist,
        editor_meta, audience, expires_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        String(raw.editor_meta || ''),
        raw.audience === 'close_friends' ? 'close_friends' : 'public',
        Number(raw.expires_at) || createdAt + 24 * 60 * 60 * 1000,
        createdAt
      );
      if (Number.isInteger(oldId)) chronicleIdMap.set(oldId, Number(info.lastInsertRowid));
      restoredChronicles += 1;
    }

    const insertPoll = db.prepare(
      'INSERT OR IGNORE INTO chronicle_polls (chronicle_id, question, option_a, option_b, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const raw of data.chronicle_polls) {
      const cid = chronicleIdMap.get(Number(raw.chronicle_id));
      const q = String(raw.question || '').trim();
      const a = String(raw.option_a || '').trim();
      const b = String(raw.option_b || '').trim();
      if (cid && q && a && b) insertPoll.run(cid, q, a, b, Number(raw.created_at) || Date.now());
    }

    const insertPollVote = db.prepare(
      'INSERT OR IGNORE INTO chronicle_poll_votes (chronicle_id, user_id, choice, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const raw of data.chronicle_poll_votes) {
      const cid = chronicleIdMap.get(Number(raw.chronicle_id));
      const uid = userIdMap.get(Number(raw.user_id));
      const choice = raw.choice === 'b' ? 'b' : raw.choice === 'a' ? 'a' : null;
      if (cid && uid && choice) insertPollVote.run(cid, uid, choice, Number(raw.created_at) || Date.now());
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
      if (
        !reporterId ||
        !targetId ||
        reporterId === targetId ||
        !reason ||
        existingReport.get(reporterId, targetId, reason, createdAt)
      ) {
        continue;
      }
      insertReport.run(
        reporterId,
        targetId,
        reason,
        raw.status === 'reviewed' || raw.status === 'dismissed' ? raw.status : 'open',
        createdAt,
        raw.reviewed_at ? Number(raw.reviewed_at) : null
      );
    }

    const insertChronView = db.prepare(
      'INSERT OR IGNORE INTO chronicle_views (chronicle_id, viewer_id, viewed_at) VALUES (?, ?, ?)'
    );
    for (const raw of data.chronicle_views) {
      const cid = chronicleIdMap.get(Number(raw.chronicle_id));
      const vid = userIdMap.get(Number(raw.viewer_id));
      if (cid && vid) insertChronView.run(cid, vid, Number(raw.viewed_at) || Date.now());
    }

    const insertChronHidden = db.prepare(
      'INSERT OR IGNORE INTO chronicle_hidden_users (owner_id, hidden_user_id, created_at) VALUES (?, ?, ?)'
    );
    for (const raw of data.chronicle_hidden_users) {
      const oid = userIdMap.get(Number(raw.owner_id));
      const hid = userIdMap.get(Number(raw.hidden_user_id));
      if (oid && hid && oid !== hid) {
        insertChronHidden.run(oid, hid, Number(raw.created_at) || Date.now());
      }
    }

    const existingRedemption = db.prepare(`
      SELECT id FROM monetization_redemptions
      WHERE user_id = ? AND credits_amount = ? AND phone_number = ? AND created_at = ?
      LIMIT 1
    `);
    const insertRedemption = db.prepare(`
      INSERT INTO monetization_redemptions (
        user_id, credits_amount, payment_method, full_name, phone_number,
        status, admin_note, created_at, reviewed_at, reviewed_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const raw of data.monetization_redemptions) {
      const uid = userIdMap.get(Number(raw.user_id));
      const creditsAmount = Math.max(1, Math.floor(Number(raw.credits_amount) || 0));
      const phone = String(raw.phone_number || '');
      const createdAt = Number(raw.created_at) || Date.now();
      if (!uid || !creditsAmount || !phone || existingRedemption.get(uid, creditsAmount, phone, createdAt)) {
        continue;
      }
      insertRedemption.run(
        uid,
        creditsAmount,
        raw.payment_method === 'binance' ? 'binance' : 'mpesa',
        String(raw.full_name || ''),
        phone,
        raw.status === 'paid' || raw.status === 'rejected' ? raw.status : 'pending',
        String(raw.admin_note || ''),
        createdAt,
        raw.reviewed_at ? Number(raw.reviewed_at) : null,
        raw.reviewed_by ? userIdMap.get(Number(raw.reviewed_by)) ?? null : null
      );
    }
  });

  runRestore();

  return {
    users: restoredUsers,
    posts: restoredPosts,
    chronicles: restoredChronicles,
    messages: restoredMessages,
  };
}

export function encryptBackupEnvelope(passphrase: string): EncryptedBackupEnvelope {
  const backup = buildBackupPayload();
  const summary: BackupSummary = {
    users: backup.users.length,
    posts: backup.posts.length,
    chronicles: backup.chronicles.length,
    messages: backup.messages.length,
  };
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(backup), 'utf8'));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    format: 'nanogram-encrypted-backup',
    version: 1,
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    createdAt: backup.exportedAt,
    summary,
    payload: encrypted.toString('base64'),
  };
}

export function decryptBackupEnvelope(rawEnvelope: unknown, passphrase: string): unknown {
  const parsed = encryptedEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) {
    throw new Error('Downloaded file is not a valid Nanogram encrypted backup.');
  }
  const env = parsed.data;
  try {
    const salt = Buffer.from(env.salt, 'base64');
    const iv = Buffer.from(env.iv, 'base64');
    const tag = Buffer.from(env.tag, 'base64');
    const data = Buffer.from(env.payload, 'base64');
    const key = crypto.scryptSync(passphrase, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(data), decipher.final()]);
    const json = zlib.gunzipSync(compressed).toString('utf8');
    return JSON.parse(json);
  } catch {
    throw new Error('Wrong backup passphrase or corrupted encrypted backup file.');
  }
}

function sanitizeRepo(raw: string): string {
  const clean = raw.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!REPO_RE.test(clean)) {
    throw new Error('Enter a valid GitHub repository like owner/repo-name.');
  }
  return clean;
}

function sanitizeBranch(raw?: string): string {
  const clean = (raw || 'main').trim() || 'main';
  if (!BRANCH_RE.test(clean) || clean.includes('..') || clean.startsWith('/') || clean.endsWith('/')) {
    throw new Error('Enter a valid Git branch name (for example, main).');
  }
  return clean;
}

function sanitizeGithubPath(raw?: string): string {
  const clean = (raw || 'backups/nanogram-db.ngbak.json').trim() || 'backups/nanogram-db.ngbak.json';
  if (
    !FILE_PATH_RE.test(clean) ||
    clean.includes('..') ||
    clean.startsWith('/') ||
    clean.endsWith('/') ||
    clean.includes('//')
  ) {
    throw new Error('Enter a valid file path inside the repo (for example, backups/nanogram-db.ngbak.json).');
  }
  return clean;
}

function encodeGithubPath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function fetchGithubJson(
  url: string,
  token: string,
  init?: RequestInit
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Nanogram-Backup/1.0',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { message: text.slice(0, 200) };
    }
  }
  return { status: res.status, data };
}

async function verifyPrivateGithubRepo(repo: string, token: string): Promise<void> {
  const [owner, name] = repo.split('/');
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const { status, data } = await fetchGithubJson(url, token);
  if (status === 401 || status === 403) {
    throw new Error('GitHub rejected the token. Check that it has Contents read/write access to this repository.');
  }
  if (status === 404) {
    throw new Error('Repository not found or your token does not have access to it.');
  }
  if (status >= 400) {
    throw new Error(String(data.message || 'Could not verify GitHub repository.'));
  }
  if (data.private !== true) {
    throw new Error(
      'Refusing to upload to a public repository. Create a PRIVATE GitHub repository for encrypted backups and try again.'
    );
  }
}

export function getCloudBackupStatus(): CloudBackupPublicStatus {
  const envPass = (process.env.BACKUP_PASSPHRASE || '').trim();
  const savedPass = getConfigValue(CONFIG_KEY_BACKUP_PASS_ENC);
  const megaCfg = getActiveMegaConfig();
  const ghRepo = getConfigValue(CONFIG_KEY_GH_REPO);
  const ghTokenEnc = getConfigValue(CONFIG_KEY_GH_TOKEN_ENC);
  const ghBranch = getConfigValue(CONFIG_KEY_GH_BRANCH) || 'main';
  const ghPath = getConfigValue(CONFIG_KEY_GH_PATH) || 'backups/nanogram-db.ngbak.json';

  const megaLastAtRaw = Number(getConfigValue(CONFIG_KEY_MEGA_LAST_AT));
  const ghLastAtRaw = Number(getConfigValue(CONFIG_KEY_GH_LAST_AT));

  return {
    hasSavedPassphrase: envPass.length >= 8 || Boolean(savedPass && decryptSecret(savedPass)),
    passphraseSource: envPass.length >= 8 ? 'env' : savedPass ? 'admin' : 'none',
    mega: {
      storageConnected: Boolean(megaCfg),
      autoBackupEnabled: getConfigValue(CONFIG_KEY_MEGA_AUTO) === '1',
      lastBackupAt: Number.isFinite(megaLastAtRaw) && megaLastAtRaw > 0 ? megaLastAtRaw : null,
      lastSummary: parseSummary(getConfigValue(CONFIG_KEY_MEGA_LAST_SUMMARY)),
    },
    github: {
      configured: Boolean(ghRepo && ghTokenEnc && decryptSecret(ghTokenEnc)),
      repo: ghRepo,
      branch: ghBranch,
      filePath: ghPath,
      lastBackupAt: Number.isFinite(ghLastAtRaw) && ghLastAtRaw > 0 ? ghLastAtRaw : null,
      lastSummary: parseSummary(getConfigValue(CONFIG_KEY_GH_LAST_SUMMARY)),
    },
  };
}

export function setMegaAutoBackupEnabled(enabled: boolean): CloudBackupPublicStatus {
  if (enabled && !getEffectivePassphrase()) {
    throw new Error('Save a backup passphrase (at least 8 characters) before turning on auto-backup.');
  }
  setConfigValue(CONFIG_KEY_MEGA_AUTO, enabled ? '1' : '0');
  return getCloudBackupStatus();
}

async function readStreamWithLimit(stream: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('Backup file exceeds maximum supported size.'));
        return;
      }
      chunks.push(buf);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', (err) => reject(err));
  });
}

export async function saveEncryptedBackupToMega(input?: {
  passphrase?: string;
  rememberPassphrase?: boolean;
}): Promise<{ summary: BackupSummary; createdAt: number; status: CloudBackupPublicStatus }> {
  const megaCfg = getActiveMegaConfig();
  if (!megaCfg) {
    throw new Error('Connect your MEGA account above before saving an encrypted database backup.');
  }
  const passphrase = getEffectivePassphrase(input?.passphrase);
  if (!passphrase) {
    throw new Error('Enter a backup passphrase (at least 8 characters) to encrypt your database snapshot.');
  }
  if (input?.passphrase && input.passphrase.trim().length >= 8 && input.rememberPassphrase !== false) {
    saveBackupPassphrase(input.passphrase);
  }

  const envelope = encryptBackupEnvelope(passphrase);
  const jsonBytes = Buffer.from(JSON.stringify(envelope), 'utf8');
  const tmpFile = path.join(os.tmpdir(), `nanogram-bak-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.json`);

  try {
    fs.writeFileSync(tmpFile, jsonBytes);
    const client = await getMegaClient(megaCfg);
    const appRoot = await getAppRootFolder(client, megaCfg.folder);
    const backupsFolder = await getOrCreateFolder(appRoot, MEGA_BACKUP_FOLDER);

    const oldBackups = (backupsFolder.children || []).filter(
      (child) => !child.directory && child.name === MEGA_BACKUP_FILENAME
    );

    const stream = fs.createReadStream(tmpFile);
    await backupsFolder.upload(
      {
        name: MEGA_BACKUP_FILENAME,
        size: jsonBytes.length,
      },
      stream
    ).complete;

    // Remove previous copy after the new encrypted snapshot is safely uploaded
    for (const oldNode of oldBackups) {
      await oldNode.delete(true).catch(() => {});
    }

    setConfigValue(CONFIG_KEY_MEGA_LAST_AT, String(envelope.createdAt));
    setConfigValue(CONFIG_KEY_MEGA_LAST_SUMMARY, JSON.stringify(envelope.summary));

    return {
      summary: envelope.summary,
      createdAt: envelope.createdAt,
      status: getCloudBackupStatus(),
    };
  } finally {
    fs.unlink(tmpFile, () => {});
  }
}

export async function restoreEncryptedBackupFromMega(passphraseInput?: string): Promise<RestoreResult> {
  const megaCfg = getActiveMegaConfig();
  if (!megaCfg) {
    throw new Error('Connect your MEGA account first so Nanogram can download the backup.');
  }
  const passphrase = getEffectivePassphrase(passphraseInput);
  if (!passphrase) {
    throw new Error('Enter the backup passphrase used when the MEGA backup was encrypted.');
  }

  const client = await getMegaClient(megaCfg);
  await client.reload(true).catch(() => {});
  const appRoot = await getAppRootFolder(client, megaCfg.folder);
  const backupsFolder = (appRoot.children || []).find(
    (child) => child.directory && child.name === MEGA_BACKUP_FOLDER
  );
  if (!backupsFolder) {
    throw new Error('No encrypted database backup folder was found in your MEGA drive yet.');
  }

  const target: MegaNode | undefined = (backupsFolder.children || [])
    .filter((child) => !child.directory && child.name === MEGA_BACKUP_FILENAME)
    .pop();
  if (!target) {
    throw new Error('No encrypted database backup file was found in your MEGA drive yet.');
  }

  const rawBuffer = await readStreamWithLimit(target.download(), MAX_DOWNLOAD_BYTES);
  const envelope = JSON.parse(rawBuffer.toString('utf8'));
  const backupData = decryptBackupEnvelope(envelope, passphrase);
  return restoreBackupPayload(backupData);
}

export async function saveGithubBackupConfig(input: {
  repo: string;
  branch?: string;
  filePath?: string;
  token: string;
  passphrase?: string;
}): Promise<CloudBackupPublicStatus> {
  const repo = sanitizeRepo(input.repo);
  const branch = sanitizeBranch(input.branch);
  const filePath = sanitizeGithubPath(input.filePath);
  const token = input.token.trim();
  if (!token) {
    throw new Error('Enter a GitHub Fine-Grained Personal Access Token.');
  }
  if (input.passphrase && input.passphrase.trim().length > 0 && input.passphrase.trim().length < 8) {
    throw new Error('Use a backup passphrase of at least 8 characters.');
  }

  await verifyPrivateGithubRepo(repo, token);

  const db = getDb();
  const tx = db.transaction(() => {
    setConfigValue(CONFIG_KEY_GH_REPO, repo);
    setConfigValue(CONFIG_KEY_GH_BRANCH, branch);
    setConfigValue(CONFIG_KEY_GH_PATH, filePath);
    setConfigValue(CONFIG_KEY_GH_TOKEN_ENC, encryptSecret(token));
    if (input.passphrase && input.passphrase.trim().length >= 8) {
      setConfigValue(CONFIG_KEY_BACKUP_PASS_ENC, encryptSecret(input.passphrase.trim()));
    }
  });
  tx();

  return getCloudBackupStatus();
}

export function clearGithubBackupConfig(): CloudBackupPublicStatus {
  getDb()
    .prepare('DELETE FROM app_config WHERE key IN (?, ?, ?, ?, ?, ?)')
    .run(
      CONFIG_KEY_GH_REPO,
      CONFIG_KEY_GH_BRANCH,
      CONFIG_KEY_GH_PATH,
      CONFIG_KEY_GH_TOKEN_ENC,
      CONFIG_KEY_GH_LAST_AT,
      CONFIG_KEY_GH_LAST_SUMMARY
    );
  return getCloudBackupStatus();
}

function getActiveGithubConfig(): { repo: string; branch: string; filePath: string; token: string } | null {
  const repo = getConfigValue(CONFIG_KEY_GH_REPO);
  const branch = getConfigValue(CONFIG_KEY_GH_BRANCH) || 'main';
  const filePath = getConfigValue(CONFIG_KEY_GH_PATH) || 'backups/nanogram-db.ngbak.json';
  const encToken = getConfigValue(CONFIG_KEY_GH_TOKEN_ENC);
  if (!repo || !encToken) return null;
  const token = decryptSecret(encToken);
  if (!token) return null;
  return { repo, branch, filePath, token };
}

export async function pushEncryptedBackupToGithub(input?: {
  passphrase?: string;
}): Promise<{ summary: BackupSummary; createdAt: number; status: CloudBackupPublicStatus }> {
  const ghCfg = getActiveGithubConfig();
  if (!ghCfg) {
    throw new Error('Connect a private GitHub repository first.');
  }
  const passphrase = getEffectivePassphrase(input?.passphrase);
  if (!passphrase) {
    throw new Error('Enter a backup passphrase (at least 8 characters) to encrypt your snapshot.');
  }
  if (input?.passphrase && input.passphrase.trim().length >= 8) {
    saveBackupPassphrase(input.passphrase);
  }

  // Re-verify privacy right before every push
  await verifyPrivateGithubRepo(ghCfg.repo, ghCfg.token);

  const envelope = encryptBackupEnvelope(passphrase);
  const [owner, name] = ghCfg.repo.split('/');
  const encodedPath = encodeGithubPath(ghCfg.filePath);
  const baseUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodedPath}`;

  // Fetch existing file SHA if already present so GitHub updates it in place
  let existingSha: string | undefined;
  const lookup = await fetchGithubJson(`${baseUrl}?ref=${encodeURIComponent(ghCfg.branch)}`, ghCfg.token);
  if (lookup.status === 200 && typeof lookup.data.sha === 'string') {
    existingSha = lookup.data.sha;
  }

  const contentB64 = Buffer.from(JSON.stringify(envelope, null, 2), 'utf8').toString('base64');
  const body: Record<string, unknown> = {
    message: `chore(backup): encrypted Nanogram snapshot (${new Date(envelope.createdAt).toISOString()})`,
    content: contentB64,
    branch: ghCfg.branch,
  };
  if (existingSha) body.sha = existingSha;

  const update = await fetchGithubJson(baseUrl, ghCfg.token, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  if (update.status >= 400) {
    throw new Error(String(update.data.message || 'GitHub rejected the encrypted backup upload.'));
  }

  setConfigValue(CONFIG_KEY_GH_LAST_AT, String(envelope.createdAt));
  setConfigValue(CONFIG_KEY_GH_LAST_SUMMARY, JSON.stringify(envelope.summary));

  return {
    summary: envelope.summary,
    createdAt: envelope.createdAt,
    status: getCloudBackupStatus(),
  };
}

export async function restoreEncryptedBackupFromGithub(passphraseInput?: string): Promise<RestoreResult> {
  const ghCfg = getActiveGithubConfig();
  if (!ghCfg) {
    throw new Error('Connect your private GitHub backup repository first.');
  }
  const passphrase = getEffectivePassphrase(passphraseInput);
  if (!passphrase) {
    throw new Error('Enter the backup passphrase used to encrypt the GitHub snapshot.');
  }

  const [owner, name] = ghCfg.repo.split('/');
  const encodedPath = encodeGithubPath(ghCfg.filePath);
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodedPath}?ref=${encodeURIComponent(ghCfg.branch)}`;

  const res = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github.raw+json',
      Authorization: `Bearer ${ghCfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Nanogram-Backup/1.0',
    },
  });
  if (res.status === 404) {
    throw new Error('No encrypted backup file found at that path/branch yet.');
  }
  if (!res.ok) {
    throw new Error('Could not download the encrypted snapshot from GitHub.');
  }

  const text = await res.text();
  if (text.length > MAX_DOWNLOAD_BYTES) {
    throw new Error('Backup file exceeds maximum supported size.');
  }
  const envelope = JSON.parse(text);
  const backupData = decryptBackupEnvelope(envelope, passphrase);
  return restoreBackupPayload(backupData);
}

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerRunning = false;

export function startAutoBackupScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    if (schedulerRunning) return;
    try {
      const status = getCloudBackupStatus();
      if (!status.mega.storageConnected || !status.mega.autoBackupEnabled || !status.hasSavedPassphrase) {
        return;
      }
      const last = status.mega.lastBackupAt || 0;
      if (Date.now() - last < AUTO_BACKUP_INTERVAL_MS) {
        return;
      }
      schedulerRunning = true;
      void saveEncryptedBackupToMega()
        .catch((err) => {
          console.warn('[Nanogram Backup] Scheduled MEGA backup skipped:', (err as Error).message);
        })
        .finally(() => {
          schedulerRunning = false;
        });
    } catch {
      schedulerRunning = false;
    }
  }, AUTO_BACKUP_CHECK_MS);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}
