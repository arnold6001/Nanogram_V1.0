import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { PORT, ROOT_DIR, UPLOADS_DIR, ensureDirectories } from './server/config.ts';
import { closeDbSafely, getDb } from './server/db.ts';
import { recordActivityLog } from './server/logger.ts';
import adminRoutes from './server/routes/admin.ts';
import aiRoutes from './server/routes/ai.ts';
import authRoutes from './server/routes/auth.ts';
import cloudRoutes from './server/routes/cloud.ts';
import featuresRoutes from './server/routes/features.ts';
import messageRoutes from './server/routes/messages.ts';
import musicRoutes from './server/routes/music.ts';
import notificationRoutes from './server/routes/notifications.ts';
import socialRoutes from './server/routes/social.ts';
import { ensureVapidConfigured } from './server/notifications.ts';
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
  getCloudSqlSnapshotSummary,
  restoreNanogramFromCloudSql,
  scheduleCloudSqlSync,
  syncNanogramToCloudSql,
} from './src/db/cloudSync.ts';
import { isCloudSqlConfigured } from './src/db/index.ts';

async function startServer() {
  ensureDirectories();
  getDb();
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

  // Static media uploads (no directory listing, strict nosniff)
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      dotfiles: 'ignore',
      index: false,
      maxAge: '7d',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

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
  app.use('/api', cloudRoutes);
  app.use('/api', featuresRoutes);
  app.use('/api', socialRoutes);
  app.use('/api/messages', messageRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/music', musicRoutes);
  app.use('/api/notifications', notificationRoutes);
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

  let shuttingDown = false;
  const gracefulShutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const finish = () => {
      Promise.allSettled([closePostgresSafely(), closePgApiPool()]).finally(() => {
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
