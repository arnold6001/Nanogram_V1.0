import type Database from 'better-sqlite3';

export type ProfileAccentTheme = 'default' | 'ocean' | 'sunset' | 'emerald' | 'crimson' | 'gold';
export type EarnedBadgeId = 'verified' | 'early_adopter' | 'streak_master';

export const VALID_PROFILE_ACCENTS = new Set<ProfileAccentTheme>([
  'default',
  'ocean',
  'sunset',
  'emerald',
  'crimson',
  'gold',
]);

export function sanitizeProfileAccent(value: unknown): ProfileAccentTheme {
  if (typeof value === 'string' && VALID_PROFILE_ACCENTS.has(value as ProfileAccentTheme)) {
    return value as ProfileAccentTheme;
  }
  return 'default';
}

function toUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function computePairStreakDays(
  db: Database.Database,
  userA: number,
  userB: number
): number {
  const rows = db
    .prepare(
      `
      SELECT DISTINCT date(created_at / 1000, 'unixepoch') AS day_key
      FROM messages
      WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
        AND unsent_at IS NULL
      ORDER BY day_key DESC
      LIMIT 365
      `
    )
    .all(userA, userB, userB, userA) as Array<{ day_key: string }>;

  if (rows.length === 0) return 0;

  const daySet = new Set(rows.map((r) => r.day_key));
  const now = Date.now();
  const todayKey = toUtcDateKey(now);
  const yesterdayKey = toUtcDateKey(now - 86_400_000);

  let cursorMs: number;
  if (daySet.has(todayKey)) {
    cursorMs = Date.parse(`${todayKey}T00:00:00.000Z`);
  } else if (daySet.has(yesterdayKey)) {
    cursorMs = Date.parse(`${yesterdayKey}T00:00:00.000Z`);
  } else {
    return 0;
  }

  let streak = 0;
  while (streak < 365) {
    const key = toUtcDateKey(cursorMs);
    if (!daySet.has(key)) break;
    streak += 1;
    cursorMs -= 86_400_000;
  }
  return streak;
}

export function computeUserBadges(
  db: Database.Database,
  userId: number,
  hasBadge: number | boolean | undefined,
  createdAt: number
): EarnedBadgeId[] {
  const badges: EarnedBadgeId[] = [];
  if (hasBadge === 1 || hasBadge === true) {
    badges.push('verified');
  }
  // Early adopters: earliest accounts or members onboarded early
  if (userId <= 25 || createdAt < Date.now() - 2 * 24 * 60 * 60 * 1000) {
    badges.push('early_adopter');
  }

  // Streak master: has at least a 3-day consecutive DM streak with any peer
  const peerRows = db
    .prepare(
      `
      SELECT DISTINCT CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS peer_id
      FROM messages
      WHERE (sender_id = ? OR receiver_id = ?) AND unsent_at IS NULL
      LIMIT 30
      `
    )
    .all(userId, userId, userId) as Array<{ peer_id: number }>;

  for (const row of peerRows) {
    if (computePairStreakDays(db, userId, row.peer_id) >= 3) {
      badges.push('streak_master');
      break;
    }
  }

  return badges;
}
