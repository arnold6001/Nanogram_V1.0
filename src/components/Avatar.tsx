import { useState } from 'react';
import { getInitials, isSafeUrl } from '../lib/format';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  ring?: boolean;
  ringColor?: 'default' | 'green' | 'muted';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl sm:w-24 sm:h-24 sm:text-2xl',
};

export function Avatar({
  src,
  name,
  size = 'md',
  ring = false,
  ringColor = 'default',
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src && isSafeUrl(src) && !failed);
  const sizeClass = SIZE_CLASSES[size];

  const inner = (
    <div
      className={`relative rounded-full overflow-hidden shrink-0 flex items-center justify-center font-display font-semibold select-none ${sizeClass} ${
        ring ? 'border-2' : 'border ng-border'
      }`}
      style={{
        backgroundColor: 'var(--ng-surface-alt)',
        color: 'var(--ng-text)',
        borderColor: ring ? 'var(--ng-surface)' : 'var(--ng-border)',
      }}
    >
      {showImage ? (
        <img
          src={src!}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{getInitials(name)}</span>
      )}
    </div>
  );

  if (!ring) {
    return <div className={`shrink-0 ${className}`}>{inner}</div>;
  }

  const ringClass =
    ringColor === 'muted'
      ? 'bg-zinc-400/45 dark:bg-zinc-600/65'
      : ringColor === 'green'
        ? 'ng-ring-green'
        : 'ng-ring-gradient';

  return (
    <div
      className={`p-[2.5px] rounded-full ${ringClass} shrink-0 inline-flex ${className}`}
    >
      {inner}
    </div>
  );
}
