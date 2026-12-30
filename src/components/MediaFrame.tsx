import { useState, type Ref, type SyntheticEvent } from 'react';
import { Film, ImageIcon, Play } from 'lucide-react';
import { isSafeUrl } from '../lib/format';
import { isDataSaverEnabled } from '../lib/offlineCache';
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
  const [userTappedPlay, setUserTappedPlay] = useState(false);
  const dataSaver = isDataSaverEnabled();
  const safe = isSafeUrl(src);
  const posterUrl = useVideoThumbnail(src, kind === 'video' && safe && !failed);

  if (!safe || failed) {
    return (
      <div
        className="w-full min-h-[240px] flex flex-col items-center justify-center gap-2 p-6 text-center"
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

    if (dataSaver && !userTappedPlay && !isThumbnailOnly) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setUserTappedPlay(true);
          }}
          aria-label="Tap to play video"
          className="relative w-full aspect-[4/5] sm:aspect-[4/3.6] min-h-[280px] max-h-[75vh] bg-zinc-950 overflow-hidden block text-white group"
        >
          {posterUrl ? (
            <img
              src={posterUrl}
              alt={alt || 'Video thumbnail'}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover opacity-90 group-hover:scale-[1.01] transition-transform duration-300"
            />
          ) : (
            <video
              src={withInitialFrameHint(src)}
              muted
              playsInline
              preload="metadata"
              className="absolute inset-0 w-full h-full object-cover opacity-90 pointer-events-none"
              onError={() => {}}
            />
          )}
          <span
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-black/25 flex flex-col items-center justify-center gap-3 group-hover:via-black/25 transition-colors"
          >
            <span className="w-16 h-16 rounded-full bg-black/65 backdrop-blur-md border-2 border-white/80 flex items-center justify-center shadow-2xl group-hover:scale-105 transition-transform">
              <Play className="w-7 h-7 fill-white text-white ml-1" />
            </span>
            <span className="px-3 py-1 rounded-full bg-black/70 backdrop-blur-sm border border-white/15 text-[11px] font-semibold tracking-wide text-white/95">
              Tap to play · Data Saver
            </span>
          </span>
        </button>
      );
    }

    if (isThumbnailOnly) {
      return (
        <div className="relative w-full h-full bg-zinc-900 overflow-hidden">
          {posterUrl ? (
            <img src={posterUrl} alt={alt || 'Video thumbnail'} loading="lazy" decoding="async" className={className} />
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
        preload={dataSaver ? 'none' : autoPlay ? 'auto' : 'metadata'}
        className={className}
        autoPlay={dataSaver ? userTappedPlay : autoPlay}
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
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
