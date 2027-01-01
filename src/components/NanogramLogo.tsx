import { useId } from 'react';

interface NanogramLogoProps {
  size?: number;
  className?: string;
  glow?: boolean;
}

/**
 * Crisp inline SVG mark featuring the glowing white & electric cyan glass ribbon "N"
 * over a deep obsidian-violet and cobalt-blue gradient rounded square.
 */
export function NanogramLogo({ size = 32, className = '', glow = true }: NanogramLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `ng-bg-${uid}`;
  const glowId = `ng-gl-${uid}`;
  const diagId = `ng-dg-${uid}`;
  const leftId = `ng-lf-${uid}`;
  const rightId = `ng-rt-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Nanogram logo"
      className={`shrink-0 ${glow ? 'drop-shadow-[0_0_10px_rgba(0,212,255,0.42)]' : ''} ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0B0D1E" />
          <stop offset="48%" stopColor="#131733" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <radialGradient id={glowId} cx="72%" cy="24%" r="65%">
          <stop offset="0%" stopColor="#00D4FF" stopOpacity="0.58" />
          <stop offset="55%" stopColor="#1D63FF" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#0B0D1E" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={leftId} x1="16" y1="14" x2="26" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#7EE8FF" />
        </linearGradient>
        <linearGradient id={rightId} x1="39" y1="14" x2="48" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00E5FF" />
          <stop offset="100%" stopColor="#FFFFFF" />
        </linearGradient>
        <linearGradient id={diagId} x1="20" y1="15" x2="44" y2="49" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="45%" stopColor="#00E5FF" />
          <stop offset="100%" stopColor="#1D63FF" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="62" height="62" rx="16" fill={`url(#${bgId})`} />
      <rect x="1" y="1" width="62" height="62" rx="16" fill={`url(#${glowId})`} />
      <rect x="1.5" y="1.5" width="61" height="61" rx="15.5" stroke="#00D4FF" strokeOpacity="0.38" strokeWidth="1.25" />
      <rect x="16" y="14.2" width="8.4" height="35.6" rx="4.2" fill={`url(#${leftId})`} fillOpacity="0.96" />
      <rect x="39.6" y="14.2" width="8.4" height="35.6" rx="4.2" fill={`url(#${rightId})`} fillOpacity="0.92" />
      <path
        d="M17.8 16 C19.8 13.3 23.8 13.5 25.8 16.3 L46.2 44 C48.2 46.8 47.4 50 43.9 50 C41.7 50 40.2 48.7 38.7 46.7 L18 19 C16.5 17 16.6 17.3 17.8 16 Z"
        fill={`url(#${diagId})`}
      />
      <path
        d="M19 16.8 C20.6 14.6 23.4 14.8 25.1 17.2 L43.9 42.6"
        stroke="#FFFFFF"
        strokeOpacity="0.7"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="48.5" cy="14.5" r="2.1" fill="#00E5FF" fillOpacity="0.92" />
    </svg>
  );
}
