import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const FALLBACK_BASE_DIR = path.join(os.tmpdir(), 'nanogram');

function isDirectoryWritable(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function chooseWritableBase(): string {
  if (process.env.VERCEL === '1') {
    fs.mkdirSync(FALLBACK_BASE_DIR, { recursive: true });
    return FALLBACK_BASE_DIR;
  }
  const preferredData = path.join(ROOT_DIR, 'data');
  const preferredUploads = path.join(ROOT_DIR, 'uploads');
  if (isDirectoryWritable(preferredData) && isDirectoryWritable(preferredUploads)) {
    return ROOT_DIR;
  }
  fs.mkdirSync(FALLBACK_BASE_DIR, { recursive: true });
  return FALLBACK_BASE_DIR;
}

const WRITABLE_BASE = chooseWritableBase();

export const DATA_DIR = path.resolve(WRITABLE_BASE, 'data');

export const DB_PATH = (() => {
  const envPath = (process.env.DATABASE_PATH || '').trim();
  if (!envPath) {
    return path.join(DATA_DIR, 'nanogram.db');
  }
  const resolved = path.isAbsolute(envPath) ? envPath : path.resolve(WRITABLE_BASE, envPath);
  const parent = path.dirname(resolved);
  if (isDirectoryWritable(parent)) {
    return resolved;
  }
  console.warn(`[Nanogram Config] DATABASE_PATH parent "${parent}" is not writable. Falling back to ${path.join(FALLBACK_BASE_DIR, 'data', 'nanogram.db')}`);
  return path.join(FALLBACK_BASE_DIR, 'data', 'nanogram.db');
})();

export const UPLOADS_DIR = (() => {
  const envUploads = (process.env.UPLOADS_DIR || '').trim();
  if (envUploads) {
    const resolved = path.isAbsolute(envUploads) ? envUploads : path.resolve(WRITABLE_BASE, envUploads);
    if (isDirectoryWritable(resolved)) {
      return resolved;
    }
    console.warn(`[Nanogram Config] UPLOADS_DIR "${resolved}" is not writable. Falling back to ${path.join(FALLBACK_BASE_DIR, 'uploads')}`);
    return path.join(FALLBACK_BASE_DIR, 'uploads');
  }
  // If DATABASE_PATH points to a custom absolute path (e.g. a Render Persistent Disk at /var/data/nanogram.db),
  // automatically store uploads beside it at /var/data/uploads so media survives redeploys too.
  const envDb = (process.env.DATABASE_PATH || '').trim();
  if (envDb && path.isAbsolute(envDb)) {
    const sibling = path.join(path.dirname(DB_PATH), 'uploads');
    if (isDirectoryWritable(sibling)) {
      return sibling;
    }
  }
  return path.resolve(WRITABLE_BASE, 'uploads');
})();

export const IS_CUSTOM_PERSISTENT_PATH = Boolean(
  (process.env.DATABASE_PATH || '').trim() &&
    path.isAbsolute((process.env.DATABASE_PATH || '').trim()) &&
    !DB_PATH.startsWith(FALLBACK_BASE_DIR)
);

export const UPLOAD_SUBDIRS = {
  avatars: path.join(UPLOADS_DIR, 'avatars'),
  messages: path.join(UPLOADS_DIR, 'messages'),
  posts: path.join(UPLOADS_DIR, 'posts'),
  chronicles: path.join(UPLOADS_DIR, 'chronicles'),
  insights: path.join(UPLOADS_DIR, 'insights'),
  audio: path.join(UPLOADS_DIR, 'audio'),
  badges: path.join(UPLOADS_DIR, 'badges'),
} as const;

export function ensureDirectories(): void {
  const dirs = [DATA_DIR, path.dirname(DB_PATH), ...Object.values(UPLOAD_SUBDIRS)];
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      console.warn(`[Nanogram Config] Could not create directory "${dir}":`, (err as Error).message);
    }
  }
}

export const SMTP_CONFIG = {
  host: (process.env.SMTP_HOST || '').trim(),
  port: Number(process.env.SMTP_PORT || 587),
  secure: process.env.SMTP_SECURE === 'true',
  user: (process.env.SMTP_USER || '').trim(),
  pass: process.env.SMTP_PASS || '',
  from: (process.env.SMTP_FROM || 'no-reply@nanogram.local').trim(),
};

export const IS_SMTP_CONFIGURED = Boolean(SMTP_CONFIG.host && SMTP_CONFIG.user && SMTP_CONFIG.pass);

export const ENV_ADMIN = {
  username: (process.env.ADMIN_USERNAME || '').trim().toLowerCase(),
  email: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  password: process.env.ADMIN_PASSWORD || '',
};

export const HAS_ENV_ADMIN = Boolean(ENV_ADMIN.password && (ENV_ADMIN.username || ENV_ADMIN.email));

export const SUPPORT_EMAIL = (process.env.SUPPORT_EMAIL || 'arnoldkipruto193@gmail.com').trim();
export const APP_PUBLIC_ORIGIN = 'https://nanogram-2-473763682969.europe-west2.run.app';

export const MEGA_CONFIG = {
  email: (process.env.MEGA_EMAIL || '').trim(),
  password: (process.env.MEGA_PASSWORD || '').replace(/[\r\n]+$/g, ''),
  folder: (process.env.MEGA_FOLDER || 'Nanogram').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'Nanogram',
};

export const IS_MEGA_CONFIGURED = Boolean(MEGA_CONFIG.email && MEGA_CONFIG.password);

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const SESSION_MAX_AGE_SECONDS = 10 * 365 * 24 * 60 * 60; // 10 years — persists until explicit logout
export const SESSION_TTL_MS = SESSION_MAX_AGE_SECONDS * 1000;
export const SESSION_COOKIE_NAME = 'ng_session';
export const CHRONICLE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const PORT =
  process.env.NODE_ENV === 'production'
    ? Number(process.env.PORT || 3000)
    : Number(process.env.DEFAULT_APP_PORT || 3000);
