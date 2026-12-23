import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { IS_MEGA_CONFIGURED, MEGA_CONFIG } from './config.ts';
import { getPublicUploadUrl, type UploadBucket } from './uploads.ts';

// Minimal structural types matching megajs runtime objects
interface MegaNode {
  nodeId?: string;
  name: string | null;
  size?: number;
  directory: boolean;
  parent?: MegaNode;
  children?: MegaNode[];
  mkdir(name: string): Promise<MegaNode>;
  upload(
    options: { name: string; size?: number },
    data?: fs.ReadStream
  ): { complete: Promise<MegaNode> };
  download(options?: { start?: number; end?: number }): NodeJS.ReadableStream;
  delete(permanent?: boolean): Promise<void>;
}

interface MegaClient {
  ready: Promise<MegaClient>;
  root: MegaNode;
  files: Record<string, MegaNode>;
  reload(force?: boolean): Promise<MegaNode[]>;
}

const MEGA_URL_PREFIX = '/api/media/mega/';
const NODE_ID_RE = /^[a-zA-Z0-9_-]{4,32}$/;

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
let rootAppFolderId: string | null = null;
const bucketFolderCache = new Map<string, MegaNode>();

async function getMegaClient(): Promise<MegaClient> {
  if (!IS_MEGA_CONFIGURED) {
    throw new Error('MEGA storage is not configured.');
  }
  if (!clientPromise) {
    clientPromise = (async () => {
      const { Storage } = await import('megajs');
      const client = new Storage({
        email: MEGA_CONFIG.email,
        password: MEGA_CONFIG.password,
        keepalive: false,
      }) as unknown as MegaClient;
      await client.ready;
      return client;
    })().catch((err) => {
      clientPromise = null;
      rootAppFolderId = null;
      bucketFolderCache.clear();
      throw err;
    });
  }
  return clientPromise;
}

async function getOrCreateFolder(parent: MegaNode, name: string): Promise<MegaNode> {
  const existing = (parent.children || []).find((child) => child.directory && child.name === name);
  if (existing) return existing;
  return parent.mkdir(name);
}

async function getAppRootFolder(client: MegaClient): Promise<MegaNode> {
  const folderName = MEGA_CONFIG.folder;
  const folder = await getOrCreateFolder(client.root, folderName);
  rootAppFolderId = folder.nodeId || null;
  return folder;
}

async function getBucketFolder(client: MegaClient, bucket: UploadBucket): Promise<MegaNode> {
  const cached = bucketFolderCache.get(bucket);
  if (cached) return cached;
  const appRoot = await getAppRootFolder(client);
  const bucketFolder = await getOrCreateFolder(appRoot, bucket);
  bucketFolderCache.set(bucket, bucketFolder);
  return bucketFolder;
}

function isInsideAppFolder(node: MegaNode): boolean {
  let cursor: MegaNode | undefined = node.parent;
  let depth = 0;
  while (cursor && depth < 8) {
    if (rootAppFolderId && cursor.nodeId === rootAppFolderId) return true;
    if (cursor.directory && cursor.name === MEGA_CONFIG.folder && cursor.parent && !cursor.parent.parent) {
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

export async function saveUploadedMedia(
  bucket: UploadBucket,
  file: Express.Multer.File
): Promise<string> {
  const localUrl = getPublicUploadUrl(bucket, file.filename);
  if (!IS_MEGA_CONFIGURED) {
    return localUrl;
  }

  try {
    const client = await getMegaClient();
    const folder = await getBucketFolder(client, bucket);
    const stream = fs.createReadStream(file.path);
    const uploaded = await folder.upload(
      {
        name: path.basename(file.filename),
        size: file.size,
      },
      stream
    ).complete;

    if (!uploaded.nodeId || !NODE_ID_RE.test(uploaded.nodeId)) {
      throw new Error('MEGA returned an invalid file ID.');
    }

    // Remove temporary local file after durable cloud upload succeeds
    fs.unlink(file.path, () => {});
    return `${MEGA_URL_PREFIX}${uploaded.nodeId}`;
  } catch (err) {
    console.warn(
      `[Nanogram MEGA] Upload to "${bucket}" failed, keeping local file fallback:`,
      (err as Error).message
    );
    return localUrl;
  }
}

export async function deleteMegaFileByUrl(mediaUrl: string): Promise<boolean> {
  if (!IS_MEGA_CONFIGURED || !isMegaMediaUrl(mediaUrl)) return false;
  const nodeId = mediaUrl.slice(MEGA_URL_PREFIX.length);
  try {
    const client = await getMegaClient();
    let node = client.files[nodeId];
    if (!node) {
      await client.reload(true);
      node = client.files[nodeId];
    }
    if (!node || node.directory || !isInsideAppFolder(node)) return false;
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
  if (!IS_MEGA_CONFIGURED) {
    res.status(503).json({ error: 'MEGA cloud storage is not configured on this server.' });
    return;
  }

  try {
    const client = await getMegaClient();
    if (!rootAppFolderId) {
      await getAppRootFolder(client);
    }
    let node = client.files[nodeId];
    if (!node) {
      await client.reload(true);
      node = client.files[nodeId];
    }
    if (!node || node.directory || !isInsideAppFolder(node)) {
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
