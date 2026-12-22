import type { Request, Response, NextFunction } from 'express';
import { ENV_ADMIN, HAS_ENV_ADMIN } from './config.ts';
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

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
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
