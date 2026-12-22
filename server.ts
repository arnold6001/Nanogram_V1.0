import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { PORT, ROOT_DIR, UPLOADS_DIR, ensureDirectories } from './server/config.ts';
import { getDb } from './server/db.ts';
import { recordActivityLog } from './server/logger.ts';
import adminRoutes from './server/routes/admin.ts';
import authRoutes from './server/routes/auth.ts';
import messageRoutes from './server/routes/messages.ts';
import notificationRoutes from './server/routes/notifications.ts';
import socialRoutes from './server/routes/social.ts';
import { ensureVapidConfigured } from './server/notifications.ts';

async function startServer() {
  ensureDirectories();
  getDb();
  ensureVapidConfigured();

  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/admin/restore', express.json({ limit: '25mb' }));
  app.use(express.json({ limit: '2mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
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

  // Health check for Render / container platforms
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'nanogram' });
  });

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api', socialRoutes);
  app.use('/api/messages', messageRoutes);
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Nanogram Server] Running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Nanogram Server] Fatal boot error:', err);
  process.exit(1);
});
