export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  const date = new Date(timestamp);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatExactTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function isSafeUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/nanobot-avatar.svg') ||
    trimmed.startsWith('/nano-ai-avatar.svg')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'N';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function formatPresenceStatus(
  isOnline?: boolean,
  lastActiveAt?: number | null,
  isBot?: boolean
): string | null {
  if (isBot || isOnline) return 'Active now';
  if (!lastActiveAt || lastActiveAt <= 0) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - lastActiveAt) / 1000));
  if (diffSec < 60) return 'Active just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Active ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Active ${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Active yesterday';
  if (diffDay < 7) return `Active ${diffDay}d ago`;
  const dateLabel = new Date(lastActiveAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  return `Active ${dateLabel}`;
}

export function formatCompactPresence(
  isOnline?: boolean,
  lastActiveAt?: number | null,
  isBot?: boolean
): { isOnline: boolean; badgeText: string | null } {
  if (isBot || isOnline) {
    return { isOnline: true, badgeText: null };
  }
  if (!lastActiveAt || lastActiveAt <= 0) {
    return { isOnline: false, badgeText: null };
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - lastActiveAt) / 1000));
  if (diffSec < 120) {
    return { isOnline: true, badgeText: null };
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return { isOnline: false, badgeText: `${diffMin}m` };
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return { isOnline: false, badgeText: `${diffHr}h` };
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay <= 7) {
    return { isOnline: false, badgeText: `${diffDay}d` };
  }
  return { isOnline: false, badgeText: null };
}
