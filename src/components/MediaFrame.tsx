import { useState } from 'react';
import { Film, ImageIcon } from 'lucide-react';
import { isSafeUrl } from '../lib/format';

interface MediaFrameProps {
  src: string;
  kind: 'image' | 'video';
  alt: string;
  className?: string;
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  controls?: boolean;
}

export function MediaFrame({
  src,
  kind,
  alt,
  className = 'w-full h-full object-cover',
  autoPlay = false,
  muted = true,
  loop = true,
  controls = true,
}: MediaFrameProps) {
  const [failed, setFailed] = useState(false);

  if (!isSafeUrl(src) || failed) {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center gap-2 p-6 text-center"
        style={{
          background: 'linear-gradient(135deg, var(--ng-surface-alt) 0%, var(--ng-bg) 100%)',
          color: 'var(--ng-text-muted)',
        }}
      >
        {kind === 'video' ? <Film className="w-7 h-7 opacity-60" /> : <ImageIcon className="w-7 h-7 opacity-60" />}
        <span className="text-xs max-w-[220px] truncate">{alt || 'Media unavailable'}</span>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <video
        src={src}
        className={className}
        autoPlay={autoPlay}
        muted={muted}
        loop={loop}
        controls={controls}
        playsInline
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
