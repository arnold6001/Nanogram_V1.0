import { useState, type Ref, type SyntheticEvent } from 'react';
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
  videoRef?: Ref<HTMLVideoElement>;
  onLoadedMetadata?: (e: SyntheticEvent<HTMLVideoElement>) => void;
  onTimeUpdate?: (e: SyntheticEvent<HTMLVideoElement>) => void;
  onEnded?: () => void;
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
  videoRef,
  onLoadedMetadata,
  onTimeUpdate,
  onEnded,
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
        ref={videoRef}
        src={src}
        className={className}
        autoPlay={autoPlay}
        muted={muted}
        loop={loop}
        controls={controls}
        playsInline
        onLoadedMetadata={onLoadedMetadata}
        onTimeUpdate={onTimeUpdate}
        onEnded={onEnded}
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
