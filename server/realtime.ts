import { Router, type Response } from 'express';
import { requireAuth, type AuthedRequest } from './middleware.ts';

const clientsByUser = new Map<number, Set<Response>>();
const HEARTBEAT_MS = 25000;

export function registerRealtimeClient(userId: number, res: Response): () => void {
  let set = clientsByUser.get(userId);
  if (!set) {
    set = new Set();
    clientsByUser.set(userId, set);
  }
  set.add(res);

  return () => {
    const current = clientsByUser.get(userId);
    if (!current) return;
    current.delete(res);
    if (current.size === 0) {
      clientsByUser.delete(userId);
    }
  };
}

export function emitRealtimeEvent(userIds: number[], eventName: string, payload: unknown): void {
  if (userIds.length === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  const seen = new Set<number>();

  for (const uid of userIds) {
    if (!Number.isInteger(uid) || uid <= 0 || seen.has(uid)) continue;
    seen.add(uid);
    const sockets = clientsByUser.get(uid);
    if (!sockets || sockets.size === 0) continue;

    for (const res of Array.from(sockets)) {
      try {
        res.write(serialized);
      } catch {
        sockets.delete(res);
      }
    }
    if (sockets.size === 0) {
      clientsByUser.delete(uid);
    }
  }
}

export function broadcastRealtimeEvent(eventName: string, payload: unknown): void {
  if (clientsByUser.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const [uid, sockets] of Array.from(clientsByUser.entries())) {
    for (const res of Array.from(sockets)) {
      try {
        res.write(serialized);
      } catch {
        sockets.delete(res);
      }
    }
    if (sockets.size === 0) {
      clientsByUser.delete(uid);
    }
  }
}

export function isUserConnectedRealtime(userId: number): boolean {
  const sockets = clientsByUser.get(userId);
  return Boolean(sockets && sockets.size > 0);
}

const router = Router();

// GET /api/realtime/stream — authenticated SSE stream delivering instant messages & notifications
router.get('/stream', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, userId, ts: Date.now() })}\n\n`);

  const unregister = registerRealtimeClient(userId, res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      unregister();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  req.on('close', () => {
    clearInterval(heartbeat);
    unregister();
  });
});

export default router;
