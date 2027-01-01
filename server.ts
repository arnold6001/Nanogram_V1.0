import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { PORT, ROOT_DIR, UPLOAD_SUBDIRS, UPLOADS_DIR, ensureDirectories } from './server/config.ts';
import { closeDbSafely, getDb } from './server/db.ts';
import { recordActivityLog } from './server/logger.ts';
import adminRoutes from './server/routes/admin.ts';
import adsRoutes from './server/routes/ads.ts';
import aiRoutes from './server/routes/ai.ts';
import authRoutes from './server/routes/auth.ts';
import badgesRoutes from './server/routes/badges.ts';
import callRoutes from './server/routes/calls.ts';
import cloudRoutes from './server/routes/cloud.ts';
import featuresRoutes from './server/routes/features.ts';
import friendsRoutes from './server/routes/friends.ts';
import gamificationRoutes from './server/routes/gamification.ts';
import gifsRoutes from './server/routes/gifs.ts';
import groupRoutes from './server/routes/groups.ts';
import messageRoutes from './server/routes/messages.ts';
import monetizationRoutes from './server/routes/monetization.ts';
import musicRoutes from './server/routes/music.ts';
import notificationRoutes from './server/routes/notifications.ts';
import realtimeRoutes from './server/realtime.ts';
import socialRoutes from './server/routes/social.ts';
import { createAndPushNotification, ensureVapidConfigured } from './server/notifications.ts';
import { megaMediaRouter } from './server/megaStorage.ts';
import { startAutoBackupScheduler } from './server/encryptedBackup.ts';
import {
  closePostgresSafely,
  getPostgresStatus,
  initPostgresPersistence,
  markPostgresDirty,
} from './server/postgres.ts';
import pgApiRouter, { closePgApiPool, ensurePgApiMigrations } from './server/pgApi.ts';
import { requireAuth } from './server/middleware.ts';
import {
  flushCloudSqlSync,
  getCloudSqlSnapshotSummary,
  readMediaBlobFromCloudSql,
  restoreNanogramFromCloudSql,
  scheduleCloudSqlSync,
  syncNanogramToCloudSql,
} from './src/db/cloudSync.ts';
import { isCloudSqlConfigured } from './src/db/index.ts';

async function startServer() {
  ensureDirectories();
  getDb();
  await restoreNanogramFromCloudSql().catch((err) => {
    console.warn('[Nanogram Cloud SQL] Startup restore skipped:', (err as Error).message);
  });
  await initPostgresPersistence();
  await ensurePgApiMigrations().catch((err) => {
    console.warn('[Nanogram PG API] Startup migration skipped:', (err as Error).message);
  });
  ensureVapidConfigured();
  startAutoBackupScheduler();

  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/admin/restore', express.json({ limit: '25mb' }));
  app.use(express.json({ limit: '2mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  // Same-origin proxy for Firebase Auth handler (/__)
  let defaultAuthDomain = 'poised-moonlight-w3zd3.firebaseapp.com';
  try {
    const fbCfg = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'firebase-applet-config.json'), 'utf8')
    ) as { authDomain?: string };
    if (fbCfg.authDomain) defaultAuthDomain = fbCfg.authDomain;
  } catch {
    // fallback to poised-moonlight-w3zd3.firebaseapp.com
  }
  const firebaseAuthProxyTarget = `https://${defaultAuthDomain}`.replace(/\/+$/, '');
  app.use(['/__/auth', '/__/firebase'], async (req, res) => {
    try {
      const targetUrl = `${firebaseAuthProxyTarget}${req.originalUrl}`;
      const forwardHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const lower = k.toLowerCase();
        if (
          lower === 'host' ||
          lower === 'connection' ||
          lower === 'content-length' ||
          lower === 'accept-encoding' ||
          v === undefined
        ) {
          continue;
        }
        forwardHeaders[k] = Array.isArray(v) ? v.join(', ') : v;
      }
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: forwardHeaders,
        redirect: 'manual',
      });
      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === 'content-encoding' || lower === 'content-length' || lower === 'transfer-encoding') {
          return;
        }
        res.setHeader(key, value);
      });
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).send('Unable to reach Firebase Auth handler.');
    }
  });

  // Static media uploads (no directory listing, strict nosniff, proper audio MIME for voice notes)
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      dotfiles: 'ignore',
      index: false,
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Accept-Ranges', 'bytes');
        const ext = path.extname(filePath).toLowerCase();
        const isMessagesVoice =
          filePath.includes(`${path.sep}messages${path.sep}`) &&
          path.basename(filePath).startsWith('voice-message');
        if (ext === '.webm' && isMessagesVoice) {
          res.setHeader('Content-Type', 'audio/webm');
        } else if (ext === '.webm') {
          res.setHeader('Content-Type', 'video/webm');
        } else if (ext === '.mp4' || ext === '.m4v') {
          res.setHeader('Content-Type', 'video/mp4');
        } else if (ext === '.mov') {
          res.setHeader('Content-Type', 'video/quicktime');
        } else if (ext === '.mkv') {
          res.setHeader('Content-Type', 'video/x-matroska');
        } else if (ext === '.3gp') {
          res.setHeader('Content-Type', 'video/3gpp');
        } else if (ext === '.3g2') {
          res.setHeader('Content-Type', 'video/3gpp2');
        } else if (ext === '.avi') {
          res.setHeader('Content-Type', 'video/x-msvideo');
        } else if (ext === '.ogv') {
          res.setHeader('Content-Type', 'video/ogg');
        } else if (ext === '.ts') {
          res.setHeader('Content-Type', 'video/mp2t');
        } else if (ext === '.heic') {
          res.setHeader('Content-Type', 'image/heic');
        } else if (ext === '.heif') {
          res.setHeader('Content-Type', 'image/heif');
        } else if (ext === '.avif') {
          res.setHeader('Content-Type', 'image/avif');
        } else if (ext === '.m4a') {
          res.setHeader('Content-Type', 'audio/mp4');
        } else if (ext === '.ogg') {
          res.setHeader('Content-Type', 'audio/ogg');
        } else if (ext === '.aac') {
          res.setHeader('Content-Type', 'audio/aac');
        } else if (ext === '.mp3') {
          res.setHeader('Content-Type', 'audio/mpeg');
        } else if (ext === '.wav') {
          res.setHeader('Content-Type', 'audio/wav');
        }
      },
    })
  );

  // Restore missing /uploads/* files transparently from Cloud SQL / SQLite media_blobs after container restarts
  app.get('/uploads/:bucket/:filename', async (req, res) => {
    const bucket = String(req.params.bucket || '');
    const filename = String(req.params.filename || '');
    if (
      !Object.prototype.hasOwnProperty.call(UPLOAD_SUBDIRS, bucket) ||
      !/^[\w.-]+$/.test(filename) ||
      filename.startsWith('.')
    ) {
      res.status(404).json({ error: 'Media not found.' });
      return;
    }

    const urlPath = `/uploads/${bucket}/${filename}`;
    const blob = await readMediaBlobFromCloudSql(urlPath);
    if (!blob) {
      res.status(404).json({ error: 'Media not found.' });
      return;
    }

    // Re-hydrate container disk cache best-effort so future requests hit express.static directly
    try {
      ensureDirectories();
      const targetDir = UPLOAD_SUBDIRS[bucket as keyof typeof UPLOAD_SUBDIRS];
      const diskPath = path.join(targetDir, path.basename(filename));
      if (!fs.existsSync(diskPath)) {
        fs.writeFileSync(diskPath, blob.buffer);
      }
    } catch {
      // ignore disk cache write failure
    }

    res.setHeader('Content-Type', blob.mimeType || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.setHeader('Accept-Ranges', 'bytes');

    const totalSize = blob.buffer.length;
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
          res.send(blob.buffer.subarray(start, end + 1));
          return;
        }
      }
    }

    res.setHeader('Content-Length', String(totalSize));
    res.send(blob.buffer);
  });

  // Android Digital Asset Links for PWABuilder TWA fullscreen (hides Chrome URL bar when verified)
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    try {
      const staticFile = path.join(ROOT_DIR, 'public', '.well-known', 'assetlinks.json');
      if (fs.existsSync(staticFile)) {
        const raw = fs.readFileSync(staticFile, 'utf8').trim();
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          res.json(parsed);
          return;
        }
      }
    } catch {
      // fall through to env / db config
    }

    const db = getDb();
    const envPkg = (process.env.TWA_PACKAGE_NAME || '').trim();
    const envSha = (process.env.TWA_SHA256_FINGERPRINTS || '').trim();
    const dbPkgRow = db.prepare("SELECT value FROM app_config WHERE key = 'twa_package_name'").get() as
      | { value: string }
      | undefined;
    const dbShaRow = db.prepare("SELECT value FROM app_config WHERE key = 'twa_sha256_fingerprints'").get() as
      | { value: string }
      | undefined;

    const packageName = envPkg || (dbPkgRow?.value || '').trim();
    const fingerprintsRaw = envSha || (dbShaRow?.value || '').trim();
    const fingerprints = fingerprintsRaw
      .split(/[\s,;]+/)
      .map((fp) => fp.trim().toUpperCase())
      .filter((fp) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fp));

    if (packageName && fingerprints.length > 0 && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName)) {
      res.json([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: packageName,
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]);
      return;
    }

    res.json([]);
  });

  // Health check for container platforms (reports active database mode without exposing credentials)
  app.get('/api/health', (_req, res) => {
    const pgStatus = getPostgresStatus();
    res.json({
      ok: true,
      service: 'nanogram',
      database: isCloudSqlConfigured() ? 'cloudsql-postgresql' : pgStatus.databaseMode,
      cloudSqlConfigured: isCloudSqlConfigured(),
      postgresConnected: isCloudSqlConfigured() || pgStatus.connected,
    });
  });

  // Cloud SQL PostgreSQL persistence endpoints (server-side only, no credentials exposed)
  app.get('/api/cloudsql/status', requireAuth, async (_req, res) => {
    try {
      const summary = await getCloudSqlSnapshotSummary();
      res.json(summary);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Cloud SQL status unavailable.' });
    }
  });

  app.post('/api/cloudsql/sync', requireAuth, async (_req, res) => {
    try {
      const result = await syncNanogramToCloudSql();
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Cloud SQL sync failed.' });
    }
  });

  app.post('/api/cloudsql/restore', requireAuth, async (_req, res) => {
    try {
      const result = await restoreNanogramFromCloudSql();
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Cloud SQL restore failed.' });
    }
  });

  // Automatically sync successful API mutations to Cloud SQL PostgreSQL (and optional Render Postgres)
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          scheduleCloudSqlSync();
          markPostgresDirty();
        }
      });
    }
    next();
  });

  // API routes
  app.use('/api/v2', pgApiRouter);
  app.use('/api/media/mega', megaMediaRouter);
  app.use('/api/auth', authRoutes);
  app.use('/api/ads', adsRoutes);
  app.use('/api/badges', badgesRoutes);
  app.use('/api/monetization', monetizationRoutes);
  app.use('/api', cloudRoutes);
  app.use('/api', featuresRoutes);
  app.use('/api', gamificationRoutes);
  app.use('/api', socialRoutes);
  app.use('/api/messages', messageRoutes);

  // Alias endpoint for Whisper DM self-destruct countdown (5s after first hold-to-peek)
  app.post('/api/dm/whisper/:msgId/opened', requireAuth, (req, res) => {
    const authedUser = (req as express.Request & { user?: { id: number } }).user;
    const msgId = Number(req.params.msgId);
    if (!authedUser || !Number.isInteger(msgId) || msgId <= 0) {
      res.status(400).json({ error: 'Invalid whisper message ID.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, sender_id, receiver_id, is_whisper, whisper_revealed_at, unsent_at FROM messages WHERE id = ?')
      .get(msgId) as
      | { id: number; sender_id: number; receiver_id: number; is_whisper: number; whisper_revealed_at: number | null; unsent_at: number | null }
      | undefined;
    if (
      !row ||
      row.unsent_at ||
      row.is_whisper !== 1 ||
      (row.sender_id !== authedUser.id && row.receiver_id !== authedUser.id)
    ) {
      res.status(404).json({ error: 'Whisper vanished.' });
      return;
    }
    const now = Date.now();
    const revealedAt = row.whisper_revealed_at ?? now;
    const expiresAt = revealedAt + 5000;
    db.prepare(`
      UPDATE messages
      SET whisper_revealed_at = COALESCE(whisper_revealed_at, ?),
          read_at = COALESCE(read_at, ?)
      WHERE id = ?
    `).run(now, now, msgId);

    // Permanently delete whisper content after 5-second viewing window
    const delay = Math.max(250, expiresAt - now);
    setTimeout(() => {
      try {
        const innerDb = getDb();
        innerDb.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(msgId);
        innerDb.prepare('DELETE FROM messages WHERE id = ? AND is_whisper = 1').run(msgId);
      } catch {
        // ignore cleanup error
      }
    }, delay).unref();

    res.json({ id: msgId, revealedAt, expiresAt, vanishAfterMs: 5000 });
  });

  app.use('/api/groups', groupRoutes);
  app.use('/api/gifs', gifsRoutes);
  app.use('/api/friends', friendsRoutes);
  app.use('/api/calls', callRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/music', musicRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/realtime', realtimeRoutes);
  app.get('/api/app-update', (_req, res) => {
    try {
      const db = getDb();
      const row = db
        .prepare('SELECT version, message, download_url, is_published, updated_at FROM app_updates WHERE id = 1')
        .get() as
        | { version: string; message: string; download_url: string; is_published: number; updated_at: number }
        | undefined;
      if (!row || row.is_published !== 1 || !row.version || !row.download_url) {
        res.json({ update: null });
        return;
      }
      res.json({
        update: {
          version: row.version,
          message: row.message,
          downloadUrl: row.download_url,
          updatedAt: row.updated_at,
        },
      });
    } catch {
      res.json({ update: null });
    }
  });
  app.use('/api/admin', adminRoutes);

  // API error handler (Multer limits & unexpected errors)
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds size limit.' : err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    recordActivityLog({
      level: 'error',
      category: 'system',
      action: 'api_error',
      details: message,
    });
    res.status(400).json({ error: message });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Nanogram Server] Running on http://localhost:${PORT}`);
  });

  // Periodic Time-Capsule Chronicle unlocker (every 60s)
  const unlockTimer = setInterval(() => {
    try {
      const db = getDb();
      const now = Date.now();
      const due = db
        .prepare(`
          SELECT c.id, c.user_id, c.unlock_at, c.teaser_caption, u.username
          FROM chronicles c
          JOIN users u ON u.id = c.user_id
          WHERE c.unlock_at IS NOT NULL AND c.unlock_at <= ? AND c.is_unlocked_notified = 0
          LIMIT 25
        `)
        .all(now) as Array<{ id: number; user_id: number; unlock_at: number; teaser_caption: string; username: string }>;

      for (const item of due) {
        const newExpires = Math.max(now, item.unlock_at) + 24 * 60 * 60 * 1000;
        db.prepare('UPDATE chronicles SET is_unlocked_notified = 1, expires_at = ? WHERE id = ?').run(
          newExpires,
          item.id
        );
        const subscribers = db
          .prepare('SELECT user_id FROM chronicle_unlock_subscriptions WHERE chronicle_id = ?')
          .all(item.id) as Array<{ user_id: number }>;
        for (const sub of subscribers) {
          createAndPushNotification({
            recipientId: sub.user_id,
            actorId: item.user_id,
            type: 'system',
            title: 'Time-Capsule Unlocked!',
            body: `@${item.username}'s Time-Capsule Chronicle is now open to view${item.teaser_caption ? `: "${item.teaser_caption}"` : '.'}`,
            targetUrl: `/profile/${encodeURIComponent(item.username)}`,
          });
        }
        createAndPushNotification({
          recipientId: item.user_id,
          actorId: null,
          type: 'system',
          title: 'Your Time-Capsule Unlocked!',
          body: 'Your scheduled Time-Capsule Chronicle is now live for 24 hours.',
          targetUrl: `/profile/${encodeURIComponent(item.username)}`,
        });
      }
    } catch {
      // ignore scheduler tick error
    }
  }, 60_000);
  unlockTimer.unref();

  let shuttingDown = false;
  const gracefulShutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const finish = () => {
      Promise.allSettled([flushCloudSqlSync(), closePostgresSafely(), closePgApiPool()]).finally(() => {
        closeDbSafely();
        process.exit(0);
      });
    };
    server.close(finish);
    setTimeout(finish, 5000).unref();
  };
  process.once('SIGTERM', gracefulShutdown);
  process.once('SIGINT', gracefulShutdown);
}

startServer().catch((err) => {
  console.error('[Nanogram Server] Fatal boot error:', err);
  process.exit(1);
});
