import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ENV_ADMIN,
  OTP_TTL_MS,
  ROOT_DIR,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  SESSION_TTL_MS,
  SUPPORT_EMAIL,
} from '../config.ts';
import { getDb } from '../db.ts';
import { sendOtpEmail, type OtpPurpose } from '../email.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import {
  generateChallengeToken,
  generateOtpCode,
  generateSessionToken,
  getClientIp,
  hashPassword,
  hashToken,
  sanitizeUsername,
  verifyPassword,
} from '../security.ts';

const router = Router();

const registerSchema = z.object({
  phoneNumber: z.string().trim().min(7, 'Enter a valid phone number.').max(24),
  username: z.string().trim().min(3).max(30),
  displayName: z.string().trim().min(1).max(60).optional(),
  email: z.string().trim().email().max(120),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
});

const loginSchema = z.object({
  mode: z.enum(['email', 'username', 'phone']).optional(),
  identifier: z.string().trim().min(2, 'Enter your login detail.').max(120),
  password: z.string().min(1).max(128),
});

const resendOtpSchema = z.object({
  challengeToken: z.string().min(10).max(200),
});

const forgotSchema = z.object({
  email: z.string().trim().email().max(120),
});

const resetPasswordSchema = z.object({
  challengeToken: z.string().min(10).max(200),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
  newPassword: z.string().min(6).max(128),
});

const themeSchema = z.object({
  theme: z.enum(['light', 'dark']),
});

const googleAuthSchema = z.object({
  idToken: z.string().min(50, 'Missing Google sign-in token.').max(4096),
});

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let cachedFirebaseProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId !== null) return cachedFirebaseProjectId;
  const envId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (envId) {
    cachedFirebaseProjectId = envId;
    return envId;
  }
  try {
    const fbCfg = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'firebase-applet-config.json'), 'utf8')
    ) as { projectId?: string };
    if (fbCfg.projectId) {
      cachedFirebaseProjectId = fbCfg.projectId;
      return fbCfg.projectId;
    }
  } catch {
    // fall through to provisioned default
  }
  cachedFirebaseProjectId = 'poised-moonlight-w3zd3';
  return cachedFirebaseProjectId;
}

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to verify Google credentials right now.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  cachedGoogleCerts = { certs, expiresAt: now + ttlMs };
  return certs;
}

interface VerifiedGoogleToken {
  uid: string;
  email: string;
  name: string;
  picture: string;
}

async function verifyFirebaseGoogleIdToken(idToken: string): Promise<VerifiedGoogleToken> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase project is not configured on this server.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Google sign-in token.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
    firebase?: {
      sign_in_provider?: string;
      identities?: {
        email?: string[];
      };
    };
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid Google sign-in token.');
  }
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Google token algorithm.');
  }
  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Google signing certificate not found.');
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Google token signature verification failed.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error('Google token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Google token issuer mismatch.');
  }
  if (!payload.exp || payload.exp <= nowSec || !payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Google sign-in session expired. Please try again.');
  }
  if (!payload.sub) {
    throw new Error('Invalid Google sign-in session.');
  }
  if (payload.firebase?.sign_in_provider && payload.firebase.sign_in_provider !== 'google.com') {
    throw new Error('Please sign in with a Google account.');
  }
  const rawEmail = (payload.email || payload.firebase?.identities?.email?.[0] || '').trim().toLowerCase();
  if (!rawEmail) {
    throw new Error('Google did not share an email address for this account. Please sign up with email below.');
  }
  if (payload.email_verified !== true) {
    throw new Error(
      'Your Google email address is not marked verified by Firebase. Confirm your email in Google, or check Firebase Authentication → Settings ("One account per email address"), or sign up with email below.'
    );
  }
  const picture =
    typeof payload.picture === 'string' && /^https:\/\//i.test(payload.picture)
      ? payload.picture.slice(0, 500)
      : '';
  return {
    uid: payload.sub,
    email: rawEmail,
    name: String(payload.name || '').trim().slice(0, 60),
    picture,
  };
}

function normalizePhone(raw: string): string {
  return raw.replace(/[\s()-]/g, '').trim();
}

async function issueOtpChallenge(params: {
  userId: number;
  email: string;
  username: string;
  purpose: OtpPurpose;
  ipAddress: string;
}) {
  const db = getDb();
  const now = Date.now();
  const expiresAt = now + OTP_TTL_MS;

  db.prepare(`
    UPDATE otp_codes
    SET used_at = ?
    WHERE user_id = ? AND purpose = ? AND used_at IS NULL
  `).run(now, params.userId, params.purpose);

  const code = generateOtpCode();
  const challengeToken = generateChallengeToken();

  db.prepare(`
    INSERT INTO otp_codes (user_id, email, purpose, challenge_token_hash, code_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.userId,
    params.email,
    params.purpose,
    hashToken(challengeToken),
    hashToken(`${challengeToken}:${code}`),
    expiresAt,
    now
  );

  const emailResult = await sendOtpEmail(params.email, params.username, code, params.purpose);

  recordActivityLog({
    level: 'info',
    category: 'otp',
    action: 'otp_generated',
    actorUsername: params.username,
    targetLabel: params.email,
    details: `Purpose: ${params.purpose} · Delivery: ${emailResult.deliveredVia} · Expires in 10m`,
    ipAddress: params.ipAddress,
  });

  return {
    challengeToken,
    expiresAt,
    deliveredVia: emailResult.deliveredVia,
    devPreviewCode: emailResult.devPreviewCode,
  };
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setPersistentSessionCookie(req: Request, res: Response, token: string): void {
  const securePart = isHttpsRequest(req) ? 'Secure; SameSite=None; Partitioned; ' : 'SameSite=Lax; ';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; ${securePart}`.trim()
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  const securePart = isHttpsRequest(req) ? 'Secure; SameSite=None; Partitioned; ' : 'SameSite=Lax; ';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; ${securePart}`.trim()
  );
}

function createSession(userId: number, role: 'user' | 'admin') {
  const db = getDb();
  const token = generateSessionToken();
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare(`
    INSERT INTO sessions (user_id, token_hash, role, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, hashToken(token), role, expiresAt, now);
  return { token, expiresAt };
}

function consumeOtpChallenge(challengeToken: string, code: string, expectedPurpose: OtpPurpose) {
  const db = getDb();
  const now = Date.now();
  const tokenHash = hashToken(challengeToken);

  const row = db.prepare(`
    SELECT id, user_id, email, purpose, code_hash, expires_at, used_at, attempts
    FROM otp_codes
    WHERE challenge_token_hash = ?
  `).get(tokenHash) as
    | {
        id: number;
        user_id: number;
        email: string;
        purpose: OtpPurpose;
        code_hash: string;
        expires_at: number;
        used_at: number | null;
        attempts: number;
      }
    | undefined;

  if (!row || row.purpose !== expectedPurpose) {
    return { ok: false as const, error: 'Verification session not found. Please start again.' };
  }
  if (row.used_at !== null) {
    return { ok: false as const, error: 'This code has already been used. Request a new code.' };
  }
  if (row.expires_at < now) {
    return { ok: false as const, error: 'This code has expired. Request a new code.' };
  }
  if (row.attempts >= 5) {
    return { ok: false as const, error: 'Too many invalid attempts. Request a new code.' };
  }

  const expectedHash = hashToken(`${challengeToken}:${code}`);
  if (expectedHash !== row.code_hash) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false as const, error: 'Incorrect verification code. Please check and try again.' };
  }

  db.prepare('UPDATE otp_codes SET used_at = ? WHERE id = ?').run(now, row.id);
  return { ok: true as const, userId: row.user_id, email: row.email };
}

function formatPublicUser(row: {
  id: number;
  username: string;
  email: string;
  phone_number?: string;
  display_name: string;
  bio: string;
  avatar_url: string;
  role: string;
  is_verified: number;
  has_badge?: number;
  is_private?: number;
  show_activity?: number;
  theme_preference: string;
  created_at: number;
}) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    phoneNumber: row.phone_number || '',
    displayName: row.display_name,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    role: row.role === 'admin' ? 'admin' : 'user',
    isVerified: row.is_verified === 1,
    hasBadge: row.has_badge === 1,
    isPrivate: row.is_private === 1,
    showActivity: row.show_activity !== 0,
    themePreference: row.theme_preference === 'dark' || row.theme_preference === 'midnight' || row.theme_preference === 'sunset' ? 'dark' : 'light',
    createdAt: row.created_at,
  };
}

// GET /api/auth/check-username?username= — Live username availability feedback during signup
router.get('/check-username', (req, res) => {
  const raw = String(req.query.username || '');
  const normalized = sanitizeUsername(raw);
  if (normalized.length < 3 || normalized.length > 30) {
    res.json({
      available: false,
      normalized,
      message: 'Use 3–30 letters, numbers, dots, underscores, or hyphens.',
    });
    return;
  }
  if (ENV_ADMIN.username && normalized === ENV_ADMIN.username) {
    res.json({ available: false, normalized, message: 'That username is already taken.' });
    return;
  }
  const db = getDb();
  const taken = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(normalized);
  if (taken) {
    res.json({ available: false, normalized, message: 'That username is already taken.' });
    return;
  }
  res.json({ available: true, normalized, message: 'Username is available!' });
});

// POST /api/auth/google — Verify Firebase Google ID token and sign in or create Nanogram account
router.post('/google', async (req, res) => {
  const parsed = googleAuthSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Google sign-in request.' });
    return;
  }

  let verified: VerifiedGoogleToken;
  try {
    verified = await verifyFirebaseGoogleIdToken(parsed.data.idToken);
  } catch (err) {
    res.status(401).json({ error: (err as Error).message || 'Could not verify Google account.' });
    return;
  }

  const ip = getClientIp(req);
  if (ENV_ADMIN.email && verified.email === ENV_ADMIN.email) {
    res.status(403).json({ error: 'Use the administrator login page for the owner account.' });
    return;
  }

  const db = getDb();
  let user = db.prepare(`
    SELECT id, username, email, phone_number, display_name, bio, avatar_url, role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
    FROM users WHERE LOWER(email) = ?
  `).get(verified.email) as
    | (Parameters<typeof formatPublicUser>[0] & { is_banned: number })
    | undefined;

  let isNewUser = false;

  if (user) {
    if (user.role === 'admin') {
      res.status(403).json({ error: 'Use the administrator login page for the owner account.' });
      return;
    }
    if (user.is_banned === 1) {
      res.status(403).json({ error: 'Your account has been restricted by an administrator.' });
      return;
    }
    if (!user.avatar_url && verified.picture) {
      db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(verified.picture, user.id);
      user.avatar_url = verified.picture;
    }
  } else {
    isNewUser = true;
    const baseRaw = verified.email.split('@')[0] || 'member';
    let baseUsername = sanitizeUsername(baseRaw).slice(0, 22);
    if (baseUsername.length < 3) baseUsername = `user${baseUsername}`;
    let candidate = baseUsername;
    let attempt = 0;
    while (
      (ENV_ADMIN.username && candidate === ENV_ADMIN.username) ||
      db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(candidate)
    ) {
      attempt += 1;
      candidate = `${baseUsername}${crypto.randomInt(100, 9999)}`.slice(0, 30);
      if (attempt > 20) {
        candidate = `user_${Date.now().toString(36)}`.slice(0, 30);
        break;
      }
    }

    const displayName = verified.name || candidate;
    const randomPassHash = hashPassword(crypto.randomBytes(32).toString('hex'));
    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO users (username, email, phone_number, display_name, password_hash, avatar_url, role, is_verified, is_banned, theme_preference, created_at)
      VALUES (?, ?, '', ?, ?, ?, 'user', 1, 0, 'light', ?)
    `).run(candidate, verified.email, displayName, randomPassHash, verified.picture, now);

    const newId = Number(info.lastInsertRowid);
    user = db.prepare(`
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users WHERE id = ?
    `).get(newId) as Parameters<typeof formatPublicUser>[0] & { is_banned: number };

    recordActivityLog({
      level: 'info',
      category: 'auth',
      action: 'google_user_registered',
      actorUsername: candidate,
      targetLabel: verified.email,
      details: 'Account created via verified Firebase Google Sign-In.',
      ipAddress: ip,
    });
  }

  const session = createSession(user.id, 'user');
  setPersistentSessionCookie(req, res, session.token);

  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'google_login',
    actorUsername: user.username,
    targetLabel: verified.email,
    details: 'Signed in via verified Firebase Google Sign-In.',
    ipAddress: ip,
  });

  res.status(isNewUser ? 201 : 200).json({
    token: session.token,
    user: formatPublicUser(user),
    isNewUser,
  });
});

// POST /api/auth/register — Direct signup with phone number, username, email, and password (2FA skipped)
router.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    return;
  }

  const ip = getClientIp(req);
  const phoneNumber = normalizePhone(parsed.data.phoneNumber);
  const username = sanitizeUsername(parsed.data.username);
  const email = parsed.data.email.trim().toLowerCase();
  const displayName = (parsed.data.displayName || parsed.data.username).trim();

  if (username.length < 3) {
    res.status(400).json({ error: 'Username must contain at least 3 letters or numbers.' });
    return;
  }
  if (!/^\+?[0-9]{7,18}$/.test(phoneNumber)) {
    res.status(400).json({ error: 'Enter a valid phone number (7–18 digits).' });
    return;
  }

  if (ENV_ADMIN.email && email === ENV_ADMIN.email) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  if (ENV_ADMIN.username && username === ENV_ADMIN.username) {
    res.status(409).json({ error: 'That username is already taken.' });
    return;
  }

  const db = getDb();
  const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
  if (existingEmail) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(username);
  if (existingUser) {
    res.status(409).json({ error: 'That username is already taken.' });
    return;
  }
  const existingPhone = db
    .prepare("SELECT id FROM users WHERE phone_number != '' AND phone_number = ?")
    .get(phoneNumber);
  if (existingPhone) {
    res.status(409).json({ error: 'An account with this phone number already exists.' });
    return;
  }

  const passwordHash = hashPassword(parsed.data.password);
  const now = Date.now();

  const result = db.prepare(`
    INSERT INTO users (username, email, phone_number, display_name, password_hash, role, is_verified, is_banned, theme_preference, created_at)
    VALUES (?, ?, ?, ?, ?, 'user', 1, 0, 'light', ?)
  `).run(username, email, phoneNumber, displayName, passwordHash, now);

  const userId = Number(result.lastInsertRowid);
  const user = db.prepare(`
    SELECT id, username, email, phone_number, display_name, bio, avatar_url, role, is_verified, has_badge, is_private, show_activity, theme_preference, created_at
    FROM users WHERE id = ?
  `).get(userId) as Parameters<typeof formatPublicUser>[0];

  const session = createSession(user.id, 'user');

  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'user_registered',
    actorUsername: username,
    targetLabel: email,
    details: 'Direct registration completed (2FA skipped). Indexed for search.',
    ipAddress: ip,
  });

  setPersistentSessionCookie(req, res, session.token);
  res.status(201).json({
    token: session.token,
    user: formatPublicUser(user),
  });
});

// POST /api/auth/login — Direct sign-in by separate email, username, or phone method (2FA skipped)
router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your login details and password.' });
    return;
  }

  const ip = getClientIp(req);
  const mode = parsed.data.mode;
  const identifier = parsed.data.identifier.trim().toLowerCase();
  const normalizedPhone = normalizePhone(parsed.data.identifier);
  const db = getDb();

  let user: (Parameters<typeof formatPublicUser>[0] & { password_hash: string; is_banned: number }) | undefined;

  if (mode === 'email') {
    user = db.prepare(`
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, password_hash, role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users WHERE LOWER(email) = ?
    `).get(identifier) as typeof user;
  } else if (mode === 'username') {
    user = db.prepare(`
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, password_hash, role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users WHERE LOWER(username) = ?
    `).get(identifier) as typeof user;
  } else if (mode === 'phone') {
    user = db.prepare(`
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, password_hash, role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users WHERE phone_number != '' AND phone_number = ?
    `).get(normalizedPhone) as typeof user;
  } else {
    user = db.prepare(`
      SELECT id, username, email, phone_number, display_name, bio, avatar_url, password_hash, role, is_verified, has_badge, is_private, show_activity, is_banned, theme_preference, created_at
      FROM users
      WHERE LOWER(email) = ? OR LOWER(username) = ? OR (phone_number != '' AND phone_number = ?)
    `).get(identifier, identifier, normalizedPhone) as typeof user;
  }

  if (!user || user.role === 'admin' || !verifyPassword(parsed.data.password, user.password_hash)) {
    recordActivityLog({
      level: 'warning',
      category: 'auth',
      action: 'login_failed',
      actorUsername: user?.role === 'admin' ? 'redacted' : identifier,
      details: 'Invalid credentials.',
      ipAddress: ip,
    });
    res.status(401).json({ error: 'Invalid login credentials. Check your details and password.' });
    return;
  }

  if (user.is_banned === 1) {
    recordActivityLog({
      level: 'warning',
      category: 'auth',
      action: 'login_blocked_banned',
      actorUsername: user.username,
      details: 'Restricted user attempted sign-in.',
      ipAddress: ip,
    });
    res.status(403).json({ error: 'Your account has been restricted. Contact support if this is an error.' });
    return;
  }

  if (user.is_verified === 0) {
    db.prepare('UPDATE users SET is_verified = 1 WHERE id = ?').run(user.id);
    user.is_verified = 1;
  }

  const session = createSession(user.id, 'user');

  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'user_login',
    actorUsername: user.username,
    targetLabel: user.email,
    details: 'Direct sign-in succeeded (2FA skipped).',
    ipAddress: ip,
  });

  setPersistentSessionCookie(req, res, session.token);
  res.json({
    token: session.token,
    user: formatPublicUser(user),
  });
});

// POST /api/auth/resend-otp (used by Forgot Password)
router.post('/resend-otp', async (req, res) => {
  const parsed = resendOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification session.' });
    return;
  }

  const db = getDb();
  const ip = getClientIp(req);
  const existing = db.prepare(`
    SELECT o.user_id, o.email, o.purpose, u.username
    FROM otp_codes o
    JOIN users u ON u.id = o.user_id
    WHERE o.challenge_token_hash = ?
  `).get(hashToken(parsed.data.challengeToken)) as
    | { user_id: number; email: string; purpose: OtpPurpose; username: string }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Verification request not found. Please try again.' });
    return;
  }

  const fresh = await issueOtpChallenge({
    userId: existing.user_id,
    email: existing.email,
    username: existing.username,
    purpose: existing.purpose,
    ipAddress: ip,
  });

  res.json({
    message: 'A fresh 6-digit code has been sent.',
    ...fresh,
  });
});

const resetRequestSchema = z.object({
  contactEmail: z.string().trim().email('Enter a valid email address.').max(120),
  identifier: z.string().trim().min(2, 'Enter your username, email, or phone number.').max(120),
  note: z.string().trim().max(300).optional(),
});

const resetRequestCooldown = new Map<string, { count: number; resetAt: number }>();

function allowResetRequest(ip: string): boolean {
  const now = Date.now();
  const entry = resetRequestCooldown.get(ip);
  if (!entry || now >= entry.resetAt) {
    resetRequestCooldown.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 5) return false;
  entry.count += 1;
  return true;
}

// GET /api/auth/support-contact
router.get('/support-contact', (_req, res) => {
  res.json({ email: SUPPORT_EMAIL });
});

// POST /api/auth/request-password-reset (logs a request for the owner admin)
router.post('/request-password-reset', (req, res) => {
  const ip = getClientIp(req);
  if (!allowResetRequest(ip)) {
    res.status(429).json({
      error: `Too many requests. Please email ${SUPPORT_EMAIL} directly.`,
    });
    return;
  }

  const parsed = resetRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check your details and try again.' });
    return;
  }

  const contactEmail = parsed.data.contactEmail.trim().toLowerCase();
  const identifier = parsed.data.identifier.trim().toLowerCase();
  const normalizedPhone = normalizePhone(identifier);
  const note = (parsed.data.note || '').trim();
  const db = getDb();

  // Match non-admin account quietly (never reveal existence or touch admin account)
  const user = db.prepare(`
    SELECT id, username
    FROM users
    WHERE role = 'user'
      AND (LOWER(email) = ? OR LOWER(username) = ? OR LOWER(email) = ? OR (phone_number != '' AND phone_number = ?))
    LIMIT 1
  `).get(identifier, identifier, contactEmail, normalizedPhone) as { id: number; username: string } | undefined;

  const now = Date.now();
  db.prepare(`
    INSERT INTO password_reset_requests (user_id, contact_email, identifier, note, status, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?)
  `).run(user?.id ?? null, contactEmail, parsed.data.identifier.trim(), note, now);

  // Notify owner admin in-app if present
  const adminRow = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get() as
    | { id: number }
    | undefined;
  if (adminRow) {
    createAndPushNotification({
      recipientId: adminRow.id,
      type: 'admin',
      title: 'New password reset request',
      body: `Contact: ${contactEmail}`,
      targetUrl: '/notifications',
    });
  }

  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'password_reset_requested',
    actorUsername: user?.username || 'guest',
    targetLabel: contactEmail,
    details: 'Submitted password recovery request for administrator review.',
    ipAddress: ip,
  });

  res.status(201).json({
    message: `Request sent! For a new temporary password, please also email ${SUPPORT_EMAIL} from your registered address.`,
    supportEmail: SUPPORT_EMAIL,
  });
});

// POST /api/auth/forgot-password (disabled self-service OTP; directed to owner email)
router.post('/forgot-password', (_req, res) => {
  res.status(410).json({
    error: `Password resets are handled by the administrator. Please contact ${SUPPORT_EMAIL}.`,
    supportEmail: SUPPORT_EMAIL,
  });
});

// POST /api/auth/reset-password (disabled self-service OTP; directed to owner email)
router.post('/reset-password', (_req, res) => {
  res.status(410).json({
    error: `Password resets are handled by the administrator. Please contact ${SUPPORT_EMAIL}.`,
    supportEmail: SUPPORT_EMAIL,
  });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: formatPublicUser(req.user!) });
});

// PATCH /api/auth/theme (strictly light | dark)
router.patch('/theme', requireAuth, (req: AuthedRequest, res) => {
  const parsed = themeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Theme must be light or dark.' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE users SET theme_preference = ? WHERE id = ?').run(parsed.data.theme, req.user!.id);
  res.json({ theme: parsed.data.theme });
});

// PATCH /api/auth/account (update email and phone number)
router.patch('/account', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    email: z.string().trim().email('Enter a valid email address.').max(120),
    phoneNumber: z.string().trim().min(7, 'Enter a valid phone number.').max(24),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const phoneNumber = normalizePhone(parsed.data.phoneNumber);
  if (!/^\+?[0-9]{7,18}$/.test(phoneNumber)) {
    res.status(400).json({ error: 'Enter a valid phone number (7–18 digits).' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;

  const emailConflict = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(email, userId);
  if (emailConflict) {
    res.status(409).json({ error: 'That email address is already linked to another account.' });
    return;
  }

  const phoneConflict = db
    .prepare("SELECT id FROM users WHERE phone_number != '' AND phone_number = ? AND id != ?")
    .get(phoneNumber, userId);
  if (phoneConflict) {
    res.status(409).json({ error: 'That phone number is already linked to another account.' });
    return;
  }

  db.prepare('UPDATE users SET email = ?, phone_number = ? WHERE id = ?').run(email, phoneNumber, userId);
  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'account_updated',
    actorUsername: req.user!.username,
    details: 'Updated email or phone number in Settings.',
    ipAddress: getClientIp(req),
  });

  res.json({ email, phoneNumber });
});

// POST /api/auth/change-password
router.post('/change-password', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1, 'Enter your current password.').max(128),
    newPassword: z.string().min(6, 'New password must be at least 6 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check your password fields.' });
    return;
  }

  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as
    | { password_hash: string }
    | undefined;
  if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    req.user!.id
  );
  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'password_changed',
    actorUsername: req.user!.username,
    details: 'Password changed from Settings.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, message: 'Password updated successfully.' });
});

// PATCH /api/auth/privacy
router.patch('/privacy', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    isPrivate: z.boolean(),
    showActivity: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid privacy settings.' });
    return;
  }

  const db = getDb();
  db.prepare('UPDATE users SET is_private = ?, show_activity = ? WHERE id = ?').run(
    parsed.data.isPrivate ? 1 : 0,
    parsed.data.showActivity ? 1 : 0,
    req.user!.id
  );

  res.json({ isPrivate: parsed.data.isPrivate, showActivity: parsed.data.showActivity });
});

// POST /api/auth/logout-all (revoke all other sessions except current)
router.post('/logout-all', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const result = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
    req.user!.id,
    req.sessionTokenHash || ''
  );
  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'sessions_revoked',
    actorUsername: req.user!.username,
    details: `Revoked ${result.changes} other active session(s).`,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true, revokedCount: result.changes });
});

// POST /api/auth/logout
router.post('/logout', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  if (req.sessionTokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  }
  recordActivityLog({
    level: 'info',
    category: 'auth',
    action: 'user_logout',
    actorUsername: req.user!.username,
    ipAddress: getClientIp(req),
  });
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

export default router;
