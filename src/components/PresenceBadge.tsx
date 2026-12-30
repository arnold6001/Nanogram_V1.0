import { formatCompactPresence } from '../lib/format';

interface PresenceCornerBadgeProps {
  isOnline?: boolean;
  lastActiveAt?: number | null;
  isBot?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function PresenceCornerBadge({
  isOnline,
  lastActiveAt,
  isBot,
  size = 'md',
}: PresenceCornerBadgeProps) {
  const { isOnline: onlineNow, badgeText } = formatCompactPresence(isOnline, lastActiveAt, isBot);

  if (onlineNow) {
    const dotSize =
      size === 'sm' ? 'w-3 h-3' : size === 'lg' ? 'w-4 h-4' : 'w-3.5 h-3.5';
    return (
      <span
        aria-label="Active now"
        title="Active now"
        className={`pointer-events-none absolute bottom-0 right-0 rounded-full bg-emerald-500 ring-2 ring-[var(--ng-bg)] ${dotSize}`}
      />
    );
  }

  if (badgeText) {
    return (
      <span
        aria-label={`Active ${badgeText} ago`}
        title={`Active ${badgeText} ago`}
        className="pointer-events-none absolute -bottom-0.5 -right-0.5 px-1.5 py-[2px] rounded-full bg-[#0d2818] text-[#4ade80] border border-emerald-500/35 text-[9.5px] font-bold leading-none font-mono-num ring-2 ring-[var(--ng-bg)] select-none"
      >
        {badgeText}
      </span>
    );
  }

  return null;
}
