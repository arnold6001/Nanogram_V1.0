import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatRelativeTime } from '../lib/format';
import type { ChronicleGroup } from '../types';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
import { VerifiedBadge } from './VerifiedBadge';

interface ChronicleViewerProps {
  groups: ChronicleGroup[];
  initialGroupIndex: number;
  onClose: () => void;
  onNavigateProfile: (username: string) => void;
}

const SLIDE_DURATION_MS = 5500;

export function ChronicleViewer({
  groups,
  initialGroupIndex,
  onClose,
  onNavigateProfile,
}: ChronicleViewerProps) {
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [itemIndex, setItemIndex] = useState(0);
  const [progress, setProgress] = useState(0);

  const currentGroup = groups[groupIndex];
  const currentItem = currentGroup?.items[itemIndex];

  const goNext = () => {
    if (!currentGroup) return;
    if (itemIndex + 1 < currentGroup.items.length) {
      setItemIndex((i) => i + 1);
      setProgress(0);
    } else if (groupIndex + 1 < groups.length) {
      setGroupIndex((g) => g + 1);
      setItemIndex(0);
      setProgress(0);
    } else {
      onClose();
    }
  };

  const goPrev = () => {
    if (itemIndex > 0) {
      setItemIndex((i) => i - 1);
      setProgress(0);
    } else if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex((g) => g - 1);
      setItemIndex(Math.max(0, prevGroup.items.length - 1));
      setProgress(0);
    }
  };

  useEffect(() => {
    setProgress(0);
    const start = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - start;
      const pct = Math.min(100, (elapsed / SLIDE_DURATION_MS) * 100);
      setProgress(pct);
      if (pct >= 100) {
        window.clearInterval(timer);
        goNext();
      }
    }, 60);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupIndex, itemIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!currentGroup || !currentItem) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-label={`${currentGroup.user.displayName}'s Chronicle`}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close Chronicle viewer"
        className="absolute top-4 right-4 z-20 w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25 transition-colors"
      >
        <X className="w-5 h-5" />
      </button>

      <button
        type="button"
        onClick={goPrev}
        disabled={groupIndex === 0 && itemIndex === 0}
        aria-label="Previous Chronicle"
        className="hidden sm:flex absolute left-6 z-20 w-11 h-11 rounded-full bg-white/10 text-white items-center justify-center hover:bg-white/20 disabled:opacity-25"
      >
        <ChevronLeft className="w-6 h-6" />
      </button>

      <div className="relative w-full h-full sm:w-[420px] sm:h-[740px] sm:max-h-[90vh] sm:rounded-3xl overflow-hidden bg-zinc-950 flex flex-col">
        {/* Progress Bars */}
        <div className="absolute top-0 left-0 right-0 z-10 p-3.5 bg-gradient-to-b from-black/75 via-black/30 to-transparent space-y-3">
          <div className="flex gap-1.5">
            {currentGroup.items.map((item, idx) => {
              const width = idx < itemIndex ? 100 : idx === itemIndex ? progress : 0;
              return (
                <div key={item.id} className="h-[3px] flex-1 rounded-full bg-white/30 overflow-hidden">
                  <div
                    className="h-full bg-white rounded-full transition-[width] duration-75"
                    style={{ width: `${width}%` }}
                  />
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onNavigateProfile(currentGroup.user.username);
            }}
            className="flex items-center gap-2.5 text-left"
          >
            <Avatar src={currentGroup.user.avatarUrl} name={currentGroup.user.displayName} size="sm" />
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                <span>{currentGroup.user.displayName}</span>
                {currentGroup.user.hasBadge && <VerifiedBadge size="xs" />}
              </div>
              <div className="text-xs text-white/75 font-mono-num">
                @{currentGroup.user.username} · {formatRelativeTime(currentItem.createdAt)}
              </div>
            </div>
          </button>
        </div>

        {/* Media */}
        <div className="flex-1 w-full h-full relative" onClick={goNext}>
          <MediaFrame
            src={currentItem.mediaUrl}
            kind={currentItem.mediaKind}
            alt={currentItem.caption || currentGroup.user.displayName}
            className="w-full h-full object-cover"
            autoPlay
            muted={false}
            controls={false}
          />
          <button
            type="button"
            aria-label="Tap previous"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className="absolute inset-y-16 left-0 w-1/3"
          />
        </div>

        {/* Caption Overlay */}
        {currentItem.caption && (
          <div className="absolute bottom-0 left-0 right-0 z-10 p-5 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
            <p className="text-sm text-white leading-relaxed">{currentItem.caption}</p>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={goNext}
        aria-label="Next Chronicle"
        className="hidden sm:flex absolute right-6 z-20 w-11 h-11 rounded-full bg-white/10 text-white items-center justify-center hover:bg-white/20"
      >
        <ChevronRight className="w-6 h-6" />
      </button>
    </div>
  );
}
