import { useState, type Ref, type SyntheticEvent } from 'react';
import { Film, ImageIcon, Play } from 'lucide-react';
import { isSafeUrl } from '../lib/format';
import { useVideoThumbnail, withInitialFrameHint } from '../lib/videoThumbnail';

interface MediaFrameProps {
  src: string;
  kind: 'image' | 'video';
  alt: string;
  className?: string;
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  controls?: boolean;
  showPlayBadge?: boolean;
  videoRef?: Ref<HTMLVideoElement>;
  onLoadedMetadata?: (e: SyntheticEvent<HTMLVideoElement>) => void;
  onTimeUpdate?: (e: SyntheticEvent<HTMLVideoElement>) => void;
  onVolumeChange?: (e: SyntheticEvent<HTMLVideoElement>) => void;
  onPlay?: () => void;
  onPause?: () => void;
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
  showPlayBadge,
  videoRef,
  onLoadedMetadata,
  onTimeUpdate,
  onVolumeChange,
  onPlay,
  onPause,
  onEnded,
}: MediaFrameProps) {
  const [failed, setFailed] = useState(false);
  const safe = isSafeUrl(src);
  const posterUrl = useVideoThumbnail(src, kind === 'video' && safe && !failed);

  if (!safe || failed) {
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
    const isThumbnailOnly = !autoPlay && !controls;
    const renderPlayBadge = showPlayBadge ?? isThumbnailOnly;

    if (isThumbnailOnly) {
      return (
        <div className="relative w-full h-full bg-zinc-900 overflow-hidden">
          {posterUrl ? (
            <img src={posterUrl} alt={alt || 'Video thumbnail'} className={className} />
          ) : (
            <video
              src={withInitialFrameHint(src)}
              className={className}
              muted
              playsInline
              preload="metadata"
              onError={() => setFailed(true)}
            />
          )}
          {renderPlayBadge && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <span className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-xs border border-white/25 text-white flex items-center justify-center shadow-lg">
                <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
              </span>
            </span>
          )}
        </div>
      );
    }

    return (
      <video
        ref={videoRef}
        src={src}
        poster={posterUrl || undefined}
        preload={autoPlay ? 'auto' : 'metadata'}
        className={className}
        autoPlay={autoPlay}
        muted={muted}
        loop={loop}
        controls={controls}
        playsInline
        onLoadedMetadata={onLoadedMetadata}
        onTimeUpdate={onTimeUpdate}
        onVolumeChange={onVolumeChange}
        onPlay={onPlay}
        onPause={onPause}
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
