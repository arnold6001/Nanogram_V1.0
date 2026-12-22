import { getDb } from './db.ts';

export type LogLevel = 'info' | 'warning' | 'error';

export interface LogEventParams {
  level?: LogLevel;
  category:
    | 'auth'
    | 'otp'
    | 'content'
    | 'social'
    | 'message'
    | 'admin'
    | 'system';
  action: string;
  actorUsername?: string | null;
  targetLabel?: string | null;
  details?: string;
  ipAddress?: string;
}

export function recordActivityLog(params: LogEventParams): void {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO activity_logs (level, category, action, actor_username, target_label, details, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      params.level || 'info',
      params.category,
      params.action,
      params.actorUsername || null,
      params.targetLabel || null,
      params.details || '',
      params.ipAddress || '',
      Date.now()
    );
  } catch (err) {
    console.error('[Nanogram Logger] Failed to write log entry:', (err as Error).message);
  }
}
