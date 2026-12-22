import type { Request, Response, NextFunction } from 'express';
import { ENV_ADMIN, HAS_ENV_ADMIN, SESSION_COOKIE_NAME } from './config.ts';
import { getDb } from './db.ts';
import { constantTimeEqual, hashToken } from './security.ts';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  phone_number: string;
  display_name: string;
  bio: string;
  avatar_url: string;
  role: 'user' | 'admin';
  is_verified: number;
  is_banned: number;
  is_private: number;
  show_activity: number;
  has_badge: number;
  theme_preference: string;
  created_at: number;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionRole?: 'user' | 'admin';
  sessionTokenHash?: string;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function extractCookieToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key !== SESSION_COOKIE_NAME) continue;
    const val = decodeURIComponent(pair.slice(idx + 1).trim());
    return val.length > 0 ? val : null;
  }
  return null;
}

function passesCookieCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const requestedWith = req.headers['x-requested-with'];
  if (typeof requestedWith === 'string' && requestedWith.trim().length > 0) {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (typeof origin === 'string' && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = host.split(',')[0].trim().toLowerCase();
      return originHost === expectedHost;
    } catch {
      return false;
    }
  }
  return false;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const bearerToken = extractBearerToken(req);
  const cookieToken = bearerToken ? null : extractCookieToken(req);
  const token = bearerToken || cookieToken;
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (cookieToken && !passesCookieCsrfCheck(req)) {
    res.status(403).json({ error: 'Cross-site request blocked.' });
    return;
  }

  const tokenHash = hashToken(token);
  const db = getDb();
  const row = db.prepare(`
    SELECT
      s.role AS session_role,
      s.expires_at,
      u.id, u.username, u.email, u.phone_number, u.display_name, u.bio, u.avatar_url,
      u.role, u.is_verified, u.is_banned, u.is_private, u.show_activity, u.has_badge, u.theme_preference, u.created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash) as (AuthUser & { session_role: 'user' | 'admin'; expires_at: number }) | undefined;

  if (!row || row.expires_at < Date.now()) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  if (cookieToken && row.session_role === 'admin') {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (row.is_banned === 1 && row.session_role !== 'admin') {
    res.status(403).json({ error: 'Your account has been restricted by an administrator.' });
    return;
  }

  req.user = {
    id: row.id,
    username: row.username,
    email: row.email,
    phone_number: row.phone_number || '',
    display_name: row.display_name,
    bio: row.bio,
    avatar_url: row.avatar_url,
    role: row.role,
    is_verified: row.is_verified,
    is_banned: row.is_banned,
    is_private: row.is_private || 0,
    show_activity: row.show_activity === 0 ? 0 : 1,
    has_badge: row.has_badge || 0,
    theme_preference: row.theme_preference,
    created_at: row.created_at,
  };
  req.sessionRole = row.session_role;
  req.sessionTokenHash = tokenHash;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  // Admin console strictly requires an explicit Bearer token (never auto-restored from cookies)
  if (!extractBearerToken(req)) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }

  requireAuth(req, res, () => {
    if (!req.user || req.user.role !== 'admin' || req.sessionRole !== 'admin') {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }

    if (HAS_ENV_ADMIN) {
      const userMatches =
        !ENV_ADMIN.username || constantTimeEqual(req.user.username.toLowerCase(), ENV_ADMIN.username);
      const emailMatches =
        !ENV_ADMIN.email || constantTimeEqual(req.user.email.toLowerCase(), ENV_ADMIN.email);
      if (!userMatches || !emailMatches) {
        res.status(403).json({ error: 'Administrator access required.' });
        return;
      }
    }

    next();
  });
}
