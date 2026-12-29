import express from 'express';
import multer from 'multer';
import { UPLOADS_DIR, ensureDirectories } from '../server/config.ts';
import { getDb } from '../server/db.ts';
import { recordActivityLog } from '../server/logger.ts';
import { ensureVapidConfigured } from '../server/notifications.ts';
import adminRoutes from '../server/routes/admin.ts';
import authRoutes from '../server/routes/auth.ts';
import callRoutes from '../server/routes/calls.ts';
import messageRoutes from '../server/routes/messages.ts';
import notificationRoutes from '../server/routes/notifications.ts';
import socialRoutes from '../server/routes/social.ts';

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

app.use(
  '/uploads',
  express.static(UPLOADS_DIR, {
    dotfiles: 'ignore',
    index: false,
    maxAge: '7d',
  })
);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'nanogram' });
});

app.use('/api/auth', authRoutes);
app.use('/api', socialRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/calls', callRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);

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

export default app;
