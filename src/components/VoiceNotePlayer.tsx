import { useRef, useState } from 'react';
import { Mic } from 'lucide-react';

interface VoiceNotePlayerProps {
  src: string;
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;

export function VoiceNotePlayer({ src }: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [speedIdx, setSpeedIdx] = useState(0);

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEED_OPTIONS[nextIdx];
    }
  };

  const currentSpeed = SPEED_OPTIONS[speedIdx];

  return (
    <div className="px-3 py-2.5 flex flex-col gap-1.5 min-w-[215px] max-w-[min(19rem,76vw)]">
      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold opacity-90">
        <span className="inline-flex items-center gap-1.5">
          <Mic className="w-3.5 h-3.5 shrink-0" />
          <span>Voice note</span>
        </span>
        <button
          type="button"
          onClick={cycleSpeed}
          aria-label={`Playback speed ${currentSpeed}x`}
          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono-num bg-white/15 hover:bg-white/25 transition-colors"
        >
          {currentSpeed}×
        </button>
      </div>
      <audio
        ref={audioRef}
        src={src}
        controls
        preload="metadata"
        onPlay={() => {
          if (audioRef.current) {
            audioRef.current.playbackRate = currentSpeed;
          }
        }}
        className="w-full h-9"
      />
    </div>
  );
}
