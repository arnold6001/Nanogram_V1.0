import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { MEGA_CONFIG } from './config.ts';
import { getDb } from './db.ts';
import { saveMediaBlobToCloudSql } from '../src/db/cloudSync.ts';
import { getPublicUploadUrl, type UploadBucket } from './uploads.ts';

// Minimal structural types matching megajs runtime objects
export interface MegaNode {
  nodeId?: string;
  name: string | null;
  size?: number;
  directory: boolean;
  parent?: MegaNode;
  children?: MegaNode[];
  mkdir(name: string): Promise<MegaNode>;
  upload(
    options: { name: string; size?: number },
    data?: fs.ReadStream | Buffer
  ): { complete: Promise<MegaNode> };
  download(options?: { start?: number; end?: number }): NodeJS.ReadableStream;
  delete(permanent?: boolean): Promise<void>;
}

export interface MegaClient {
  ready: Promise<MegaClient>;
  root: MegaNode;
  files: Record<string, MegaNode>;
  reload(force?: boolean): Promise<MegaNode[]>;
  close?(): Promise<void>;
}

export interface ResolvedMegaConfig {
  email: string;
  password: string;
  folder: string;
  source: 'env' | 'admin';
}

export interface MegaPublicStatus {
  configured: boolean;
  source: 'env' | 'admin' | 'none';
  emailMasked: string;
  folder: string;
  healthy?: boolean;
  lastError?: string;
}

const MEGA_URL_PREFIX = '/api/media/mega/';
const NODE_ID_RE = /^[a-zA-Z0-9_-]{4,32}$/;

const CONFIG_KEY_EMAIL = 'mega_email';
const CONFIG_KEY_PASS_ENC = 'mega_password_enc';
const CONFIG_KEY_FOLDER = 'mega_folder';
const CONFIG_KEY_ENC_MASTER = 'mega_enc_key';

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

let clientPromise: Promise<MegaClient> | null = null;
let clientConfigSignature = '';
let rootAppFolderId: string | null = null;
const bucketFolderCache = new Map<string, MegaNode>();

const AUTH_FAILURE_COOLDOWN_MS = 60 * 60 * 1000;
let authFailure: { signature: string; at: number; message: string; logged: boolean } | null = null;

function getConfigSignature(cfg: ResolvedMegaConfig): string {
  const passHash = crypto.createHash('sha256').update(cfg.password).digest('hex').slice(0, 12);
  return `${cfg.email}:${cfg.folder}:${cfg.source}:${passHash}`;
}

function isMegaAuthError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('enoent (-9)') ||
    msg.includes('wrong password') ||
    msg.includes('eaccess') ||
    msg.includes('emfa') ||
    msg.includes('two-factor') ||
    msg.includes('2fa') ||
    msg.includes('eblocked') ||
    msg.includes('eexpired') ||
    msg.includes('unconfirmed')
  );
}

function formatFriendlyMegaError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown MEGA error');
  const lower = raw.toLowerCase();
  if (lower.includes('enoent (-9)') || lower.includes('wrong password')) {
    return 'Invalid MEGA email or password (ENOENT -9). Double-check MEGA credentials and make sure 2FA is not blocking login.';
  }
  if (lower.includes('eblocked') || lower.includes('user blocked')) {
    return 'This MEGA account is blocked or locked (EBLOCKED -16). Sign in directly at mega.nz to unlock it or use another MEGA account.';
  }
  return raw;
}

function clearAuthFailure(): void {
  authFailure = null;
}

function isInAuthCooldown(signature: string): boolean {
  if (!authFailure || authFailure.signature !== signature) return false;
  if (Date.now() - authFailure.at >= AUTH_FAILURE_COOLDOWN_MS) {
    authFailure = null;
    return false;
  }
  return true;
}

function recordAuthFailure(signature: string, err: unknown, _context: string): void {
  const friendly = formatFriendlyMegaError(err);
  const alreadyLogged = Boolean(authFailure && authFailure.signature === signature && authFailure.logged);
  authFailure = {
    signature,
    at: Date.now(),
    message: friendly,
    logged: true,
  };
  if (!alreadyLogged) {
    // Full diagnostic is surfaced cleanly in Admin Panel -> MEGA Cloud Media Storage (getMegaStatus).
    // Keep server log calm because local file storage fallback is active and uploads still succeed.
    console.log('[Nanogram Storage] Cloud storage unavailable; using local file storage fallback.');
  }
}

function sanitizeFolderName(raw: string | undefined): string {
  return (raw || 'Nanogram').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'Nanogram';
}

function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '';
  const shown = user.slice(0, Math.min(2, user.length));
  return `${shown}***@${domain}`;
}

function getOrCreateMasterKey(): Buffer {
  const envKey = (process.env.MEGA_CONFIG_KEY || '').trim();
  if (envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  const db = getDb();
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(CONFIG_KEY_ENC_MASTER) as
    | { value: string }
    | undefined;
  if (row?.value) {
    const decoded = Buffer.from(row.value, 'base64');
    if (decoded.length === 32) return decoded;
  }
  const generated = crypto.randomBytes(32);
  db.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(
    CONFIG_KEY_ENC_MASTER,
    generated.toString('base64')
  );
  return generated;
}

export function encryptSecret(plainText: string): string {
  const key = getOrCreateMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string): string | null {
  try {
    const [ivB64, tagB64, dataB64] = payload.split('.');
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const key = getOrCreateMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function getActiveMegaConfig(): ResolvedMegaConfig | null {
  // Prefer verified admin-saved credentials so owners can override stale/broken env secrets from the Admin Panel.
  try {
    const db = getDb();
    const rows = db
      .prepare('SELECT key, value FROM app_config WHERE key IN (?, ?, ?)')
      .all(CONFIG_KEY_EMAIL, CONFIG_KEY_PASS_ENC, CONFIG_KEY_FOLDER) as Array<{ key: string; value: string }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const email = (map.get(CONFIG_KEY_EMAIL) || '').trim();
    const encPass = map.get(CONFIG_KEY_PASS_ENC) || '';
    const folder = sanitizeFolderName(map.get(CONFIG_KEY_FOLDER) || MEGA_CONFIG.folder);
    if (email && encPass) {
      const password = decryptSecret(encPass);
      if (password) {
        return { email, password, folder, source: 'admin' };
      }
    }
  } catch {
    // fall through to env config
  }

  if (MEGA_CONFIG.email && MEGA_CONFIG.password) {
    return {
      email: MEGA_CONFIG.email,
      password: MEGA_CONFIG.password,
      folder: sanitizeFolderName(MEGA_CONFIG.folder),
      source: 'env',
    };
  }
  return null;
}

function resetClientCache(): void {
  const prev = clientPromise;
  clientPromise = null;
  clientConfigSignature = '';
  rootAppFolderId = null;
  bucketFolderCache.clear();
  if (prev) {
    prev.then((c) => c.close?.()).catch(() => {});
  }
}

export function getMegaStatus(): MegaPublicStatus {
  const cfg = getActiveMegaConfig();
  if (!cfg) {
    return {
      configured: false,
      source: 'none',
      emailMasked: '',
      folder: sanitizeFolderName(MEGA_CONFIG.folder),
      healthy: false,
    };
  }
  const sig = getConfigSignature(cfg);
  const failed = authFailure && authFailure.signature === sig && Date.now() - authFailure.at < AUTH_FAILURE_COOLDOWN_MS;
  return {
    configured: true,
    source: cfg.source,
    emailMasked: maskEmail(cfg.email),
    folder: cfg.folder,
    healthy: !failed,
    ...(failed && authFailure ? { lastError: authFailure.message } : {}),
  };
}

export async function saveMegaAdminConfig(input: {
  email: string;
  password: string;
  folder?: string;
}): Promise<MegaPublicStatus> {
  const email = input.email.trim();
  const password = input.password;
  const folder = sanitizeFolderName(input.folder);

  // Verify credentials directly against MEGA before saving
  const { Storage } = await import('megajs');
  const testClient = new Storage({
    email,
    password,
    keepalive: false,
  }) as unknown as MegaClient;
  try {
    await testClient.ready;
    await getOrCreateFolder(testClient.root, folder);
  } catch (err) {
    testClient.close?.().catch(() => {});
    throw new Error(formatFriendlyMegaError(err));
  }

  const db = getDb();
  const saveTx = db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(CONFIG_KEY_EMAIL, email);
    db.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(
      CONFIG_KEY_PASS_ENC,
      encryptSecret(password)
    );
    db.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(CONFIG_KEY_FOLDER, folder);
  });
  saveTx();

  clearAuthFailure();
  resetClientCache();
  clientPromise = Promise.resolve(testClient);
  clientConfigSignature = getConfigSignature({ email, password, folder, source: 'admin' });

  return getMegaStatus();
}

export function clearMegaAdminConfig(): MegaPublicStatus {
  const db = getDb();
  db.prepare('DELETE FROM app_config WHERE key IN (?, ?, ?)').run(
    CONFIG_KEY_EMAIL,
    CONFIG_KEY_PASS_ENC,
    CONFIG_KEY_FOLDER
  );
  clearAuthFailure();
  resetClientCache();
  return getMegaStatus();
}

export async function getMegaClient(cfg: ResolvedMegaConfig): Promise<MegaClient> {
  const signature = getConfigSignature(cfg);
  if (isInAuthCooldown(signature)) {
    throw new Error(authFailure?.message || 'MEGA sign-in temporarily paused after authentication error.');
  }
  if (clientPromise && clientConfigSignature !== signature) {
    resetClientCache();
  }
  if (!clientPromise) {
    clientConfigSignature = signature;
    clientPromise = (async () => {
      const { Storage } = await import('megajs');
      const client = new Storage({
        email: cfg.email,
        password: cfg.password,
        keepalive: false,
      }) as unknown as MegaClient;
      try {
        await client.ready;
      } catch (err) {
        client.close?.().catch(() => {});
        throw err;
      }
      clearAuthFailure();
      return client;
    })().catch((err) => {
      resetClientCache();
      if (isMegaAuthError(err)) {
        recordAuthFailure(signature, err, 'Sign-in');
      }
      throw err;
    });
  }
  return clientPromise;
}

export async function getOrCreateFolder(parent: MegaNode, name: string): Promise<MegaNode> {
  const existing = (parent.children || []).find((child) => child.directory && child.name === name);
  if (existing) return existing;
  return parent.mkdir(name);
}

export async function getAppRootFolder(client: MegaClient, folderName: string): Promise<MegaNode> {
  const folder = await getOrCreateFolder(client.root, folderName);
  rootAppFolderId = folder.nodeId || null;
  return folder;
}

async function getBucketFolder(client: MegaClient, cfg: ResolvedMegaConfig, bucket: UploadBucket): Promise<MegaNode> {
  const cached = bucketFolderCache.get(bucket);
  if (cached) return cached;
  const appRoot = await getAppRootFolder(client, cfg.folder);
  const bucketFolder = await getOrCreateFolder(appRoot, bucket);
  bucketFolderCache.set(bucket, bucketFolder);
  return bucketFolder;
}

function isInsideAppFolder(node: MegaNode, folderName: string): boolean {
  let cursor: MegaNode | undefined = node.parent;
  let depth = 0;
  while (cursor && depth < 8) {
    if (rootAppFolderId && cursor.nodeId === rootAppFolderId) return true;
    if (cursor.directory && cursor.name === folderName && cursor.parent && !cursor.parent.parent) {
      return true;
    }
    cursor = cursor.parent;
    depth += 1;
  }
  return false;
}

export function isMegaMediaUrl(url: string | null | undefined): boolean {
  if (!url || !url.startsWith(MEGA_URL_PREFIX)) return false;
  return NODE_ID_RE.test(url.slice(MEGA_URL_PREFIX.length));
}

async function uploadFileToBucketFolder(
  client: MegaClient,
  cfg: ResolvedMegaConfig,
  bucket: UploadBucket,
  file: Express.Multer.File
): Promise<MegaNode> {
  const folder = await getBucketFolder(client, cfg, bucket);
  const stream = fs.createReadStream(file.path);
  try {
    return await folder.upload(
      {
        name: path.basename(file.filename),
        size: file.size,
      },
      stream
    ).complete;
  } finally {
    stream.destroy();
  }
}

export async function saveUploadedMedia(
  bucket: UploadBucket,
  file: Express.Multer.File
): Promise<string> {
  const localUrl = getPublicUploadUrl(bucket, file.filename);
  const cfg = getActiveMegaConfig();
  if (!cfg) {
    await saveMediaBlobToCloudSql(localUrl, file.path, file.mimetype);
    return localUrl;
  }

  const signature = getConfigSignature(cfg);
  if (isInAuthCooldown(signature)) {
    await saveMediaBlobToCloudSql(localUrl, file.path, file.mimetype);
    return localUrl;
  }

  let client: MegaClient;
  try {
    client = await getMegaClient(cfg);
  } catch (err) {
    if (!isMegaAuthError(err)) {
      console.info(
        `[Nanogram MEGA] Unavailable for "${bucket}" upload, using local file fallback:`,
        (err as Error).message
      );
    }
    await saveMediaBlobToCloudSql(localUrl, file.path, file.mimetype);
    return localUrl;
  }

  try {
    let uploaded: MegaNode;
    try {
      uploaded = await uploadFileToBucketFolder(client, cfg, bucket, file);
    } catch (uploadErr) {
      const msg = (uploadErr instanceof Error ? uploadErr.message : String(uploadErr)).toLowerCase();
      // If a cached folder node was deleted/renamed in MEGA, reload tree and retry once
      if (msg.includes('enoent') || msg.includes('not found')) {
        bucketFolderCache.delete(bucket);
        rootAppFolderId = null;
        await client.reload(true);
        uploaded = await uploadFileToBucketFolder(client, cfg, bucket, file);
      } else {
        throw uploadErr;
      }
    }

    if (!uploaded.nodeId || !NODE_ID_RE.test(uploaded.nodeId)) {
      throw new Error('MEGA returned an invalid file ID.');
    }

    // Remove temporary local file after durable cloud upload succeeds
    fs.unlink(file.path, () => {});
    return `${MEGA_URL_PREFIX}${uploaded.nodeId}`;
  } catch (err) {
    if (isMegaAuthError(err)) {
      recordAuthFailure(signature, err, `Upload to "${bucket}"`);
      resetClientCache();
    } else {
      console.warn(
        `[Nanogram MEGA] Upload to "${bucket}" failed, keeping local file fallback:`,
        (err as Error).message
      );
    }
    await saveMediaBlobToCloudSql(localUrl, file.path, file.mimetype);
    return localUrl;
  }
}

export async function deleteMegaFileByUrl(mediaUrl: string): Promise<boolean> {
  const cfg = getActiveMegaConfig();
  if (!cfg || !isMegaMediaUrl(mediaUrl)) return false;
  const nodeId = mediaUrl.slice(MEGA_URL_PREFIX.length);
  try {
    const client = await getMegaClient(cfg);
    if (!rootAppFolderId) {
      await getAppRootFolder(client, cfg.folder);
    }
    let node = client.files[nodeId];
    if (!node) {
      await client.reload(true);
      node = client.files[nodeId];
    }
    if (!node || node.directory || !isInsideAppFolder(node, cfg.folder)) return false;
    await node.delete(true);
    return true;
  } catch {
    return false;
  }
}

export const megaMediaRouter = Router();

// GET /api/media/mega/:nodeId — Stream app media from MEGA with strict folder scoping & HTTP Range support
megaMediaRouter.get('/:nodeId', async (req, res) => {
  const nodeId = String(req.params.nodeId || '');
  if (!NODE_ID_RE.test(nodeId)) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  const cfg = getActiveMegaConfig();
  if (!cfg) {
    res.status(503).json({ error: 'MEGA cloud storage is not configured on this server.' });
    return;
  }

  try {
    const client = await getMegaClient(cfg);
    if (!rootAppFolderId) {
      await getAppRootFolder(client, cfg.folder);
    }
    let node = client.files[nodeId];
    if (!node) {
      await client.reload(true);
      node = client.files[nodeId];
    }
    if (!node || node.directory || !isInsideAppFolder(node, cfg.folder)) {
      res.status(404).json({ error: 'Media not found.' });
      return;
    }

    const totalSize = Number(node.size || 0);
    const ext = path.extname(node.name || '').toLowerCase();
    const contentType = EXT_TO_MIME[ext] || 'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');

    const rangeHeader = req.headers.range;
    if (rangeHeader && totalSize > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number.parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < totalSize) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          const stream = node.download({ start, end });
          stream.on('error', () => {
            if (!res.headersSent) res.status(502).end();
            else res.end();
          });
          stream.pipe(res);
          return;
        }
      }
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }

    if (totalSize > 0) {
      res.setHeader('Content-Length', String(totalSize));
    }
    const stream = node.download();
    stream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    stream.pipe(res);
  } catch (err) {
    console.warn('[Nanogram MEGA] Stream failed:', (err as Error).message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Unable to load media from cloud storage.' });
    }
  }
});
