interface VerifiedBadgeProps {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-[18px] h-[18px]',
};

export function VerifiedBadge({ size = 'sm', className = '' }: VerifiedBadgeProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label="Verified account"
      role="img"
      className={`${SIZE_MAP[size]} shrink-0 inline-block ${className}`}
    >
      <circle cx="12" cy="12" r="10.5" fill="#0095f6" />
      <path
        d="M7.6 12.2l2.9 2.9 5.9-6.2"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
