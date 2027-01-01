import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Pause, Play, RotateCcw } from 'lucide-react';

interface VoiceNotePlayerProps {
  src: string;
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function VoiceNotePlayer({ src }: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const rawBufferRef = useRef<ArrayBuffer | null>(null);
  const triedBlobFallbackRef = useRef(false);
  const durationFixedRef = useRef(false);

  // Web Audio fallback refs (for WebViews/browsers that reject <audio> blobs or .webm Opus)
  const webAudioCtxRef = useRef<AudioContext | null>(null);
  const decodedBufferRef = useRef<AudioBuffer | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const webAudioStartedAtRef = useRef(0);
  const webAudioOffsetRef = useRef(0);
  const webAudioRafRef = useRef<number | null>(null);
  const usingWebAudioRef = useRef(false);

  const [speedIdx, setSpeedIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [resolvedSrc, setResolvedSrc] = useState(src);
  const [playError, setPlayError] = useState('');

  const currentSpeed = SPEED_OPTIONS[speedIdx];
  const speedRef = useRef(currentSpeed);
  speedRef.current = currentSpeed;

  const stopWebAudioTimer = useCallback(() => {
    if (webAudioRafRef.current !== null) {
      window.cancelAnimationFrame(webAudioRafRef.current);
      webAudioRafRef.current = null;
    }
  }, []);

  const stopWebAudioSource = useCallback(
    (preserveOffset: boolean) => {
      stopWebAudioTimer();
      const source = activeSourceRef.current;
      activeSourceRef.current = null;
      if (preserveOffset && webAudioCtxRef.current && decodedBufferRef.current) {
        const elapsed =
          (webAudioCtxRef.current.currentTime - webAudioStartedAtRef.current) * speedRef.current;
        webAudioOffsetRef.current = Math.min(
          decodedBufferRef.current.duration,
          Math.max(0, webAudioOffsetRef.current + elapsed)
        );
      } else if (!preserveOffset) {
        webAudioOffsetRef.current = 0;
      }
      if (source) {
        source.onended = null;
        try {
          source.stop();
          source.disconnect();
        } catch {
          // already stopped
        }
      }
      setIsPlaying(false);
    },
    [stopWebAudioTimer]
  );

  useEffect(() => {
    stopWebAudioSource(false);
    usingWebAudioRef.current = false;
    decodedBufferRef.current = null;
    rawBufferRef.current = null;
    triedBlobFallbackRef.current = false;
    durationFixedRef.current = false;
    setResolvedSrc(src);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPlayError('');
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, [src, stopWebAudioSource]);

  useEffect(() => {
    return () => {
      stopWebAudioSource(false);
      if (webAudioCtxRef.current) {
        void webAudioCtxRef.current.close().catch(() => {});
        webAudioCtxRef.current = null;
      }
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [stopWebAudioSource]);

  const getRawAudioBuffer = useCallback(async (): Promise<{
    buf: ArrayBuffer;
    mimeType: string;
  } | null> => {
    if (!src) return null;
    try {
      const resp = await fetch(src, { credentials: 'include' });
      if (!resp.ok) return null;
      const rawBuf = await resp.arrayBuffer();
      if (rawBuf.byteLength === 0) return null;
      rawBufferRef.current = rawBuf;
      const serverType = (resp.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
      const lowerSrc = src.toLowerCase();
      const guessedType = lowerSrc.includes('.wav')
        ? 'audio/wav'
        : lowerSrc.includes('.m4a')
          ? 'audio/mp4'
          : lowerSrc.includes('.ogg')
            ? 'audio/ogg'
            : lowerSrc.includes('.mp3')
              ? 'audio/mpeg'
              : lowerSrc.includes('.aac')
                ? 'audio/aac'
                : 'audio/webm';
      const mimeType = serverType.startsWith('audio/') ? serverType : guessedType;
      return { buf: rawBuf, mimeType };
    } catch {
      return null;
    }
  }, [src]);

  const fetchBlobFallback = useCallback(async (): Promise<string | null> => {
    if (triedBlobFallbackRef.current || !src) return null;
    triedBlobFallbackRef.current = true;
    const fetched = await getRawAudioBuffer();
    if (!fetched) return null;
    const blob = new Blob([fetched.buf.slice(0)], { type: fetched.mimeType });
    const url = URL.createObjectURL(blob);
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    blobUrlRef.current = url;
    setResolvedSrc(url);
    return url;
  }, [getRawAudioBuffer, src]);

  const startWebAudioPlayback = useCallback(
    async (startOffset?: number): Promise<boolean> => {
      const AudioCtx =
        typeof window !== 'undefined'
          ? window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;
      if (!AudioCtx) return false;

      if (!webAudioCtxRef.current || webAudioCtxRef.current.state === 'closed') {
        webAudioCtxRef.current = new AudioCtx();
      }
      const ctx = webAudioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      if (!decodedBufferRef.current) {
        let sourceBytes = rawBufferRef.current;
        if (!sourceBytes) {
          const fetched = await getRawAudioBuffer();
          if (!fetched) return false;
          sourceBytes = fetched.buf;
        }
        try {
          decodedBufferRef.current = await ctx.decodeAudioData(sourceBytes.slice(0));
        } catch {
          return false;
        }
      }

      const audioBuffer = decodedBufferRef.current;
      if (!audioBuffer) return false;

      usingWebAudioRef.current = true;
      setDuration(audioBuffer.duration);

      stopWebAudioSource(true);
      const offset = Math.max(
        0,
        Math.min(
          audioBuffer.duration - 0.01,
          startOffset !== undefined ? startOffset : webAudioOffsetRef.current >= audioBuffer.duration - 0.05 ? 0 : webAudioOffsetRef.current
        )
      );
      webAudioOffsetRef.current = offset;

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.playbackRate.value = speedRef.current;
      source.connect(ctx.destination);
      webAudioStartedAtRef.current = ctx.currentTime;
      activeSourceRef.current = source;

      source.onended = () => {
        if (activeSourceRef.current !== source) return;
        activeSourceRef.current = null;
        stopWebAudioTimer();
        webAudioOffsetRef.current = 0;
        setIsPlaying(false);
        setCurrentTime(0);
      };

      source.start(0, offset);
      setIsPlaying(true);
      setPlayError('');

      const tick = () => {
        if (!activeSourceRef.current || !webAudioCtxRef.current || !decodedBufferRef.current) return;
        const pos =
          webAudioOffsetRef.current +
          (webAudioCtxRef.current.currentTime - webAudioStartedAtRef.current) * speedRef.current;
        setCurrentTime(Math.min(decodedBufferRef.current.duration, Math.max(0, pos)));
        webAudioRafRef.current = window.requestAnimationFrame(tick);
      };
      webAudioRafRef.current = window.requestAnimationFrame(tick);
      return true;
    },
    [getRawAudioBuffer, stopWebAudioSource, stopWebAudioTimer]
  );

  const handleTogglePlay = async () => {
    if (usingWebAudioRef.current) {
      if (activeSourceRef.current) {
        stopWebAudioSource(true);
        return;
      }
      setPlayError('');
      setIsLoading(true);
      const ok = await startWebAudioPlayback();
      setIsLoading(false);
      if (!ok) {
        setPlayError('Unable to play audio on this device.');
      }
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;

    if (!audio.paused) {
      audio.pause();
      return;
    }

    setPlayError('');
    setIsLoading(true);
    try {
      audio.playbackRate = currentSpeed;
      audio.volume = 1;
      audio.muted = false;
      await audio.play();
      setIsLoading(false);
      return;
    } catch {
      // Fall through to Blob URL retry
    }

    const fallbackUrl = await fetchBlobFallback();
    if (fallbackUrl && audioRef.current) {
      try {
        audioRef.current.src = fallbackUrl;
        audioRef.current.load();
        audioRef.current.playbackRate = currentSpeed;
        audioRef.current.volume = 1;
        audioRef.current.muted = false;
        await audioRef.current.play();
        setIsLoading(false);
        return;
      } catch {
        // Fall through to Web Audio API decodeAudioData playback
      }
    }

    const webAudioOk = await startWebAudioPlayback(0);
    setIsLoading(false);
    if (!webAudioOk) {
      setPlayError('Unable to play audio on this device.');
    }
  };

  const handleSeek = (ratio: number) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    const target = Math.max(0, Math.min(duration, ratio * duration));
    setCurrentTime(target);
    if (usingWebAudioRef.current) {
      const wasPlaying = Boolean(activeSourceRef.current);
      webAudioOffsetRef.current = target;
      if (wasPlaying) {
        void startWebAudioPlayback(target);
      }
      return;
    }
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = target;
    }
  };

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length;
    const nextSpeed = SPEED_OPTIONS[nextIdx];
    setSpeedIdx(nextIdx);
    speedRef.current = nextSpeed;
    if (usingWebAudioRef.current && activeSourceRef.current && webAudioCtxRef.current && decodedBufferRef.current) {
      // Re-anchor offset before changing rate so progress stays continuous
      const currentPos = Math.min(
        decodedBufferRef.current.duration,
        Math.max(
          0,
          webAudioOffsetRef.current +
            (webAudioCtxRef.current.currentTime - webAudioStartedAtRef.current) * currentSpeed
        )
      );
      webAudioOffsetRef.current = currentPos;
      webAudioStartedAtRef.current = webAudioCtxRef.current.currentTime;
      activeSourceRef.current.playbackRate.value = nextSpeed;
    } else if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
  };

  const progressPct =
    Number.isFinite(duration) && duration > 0
      ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
      : 0;

  return (
    <div className="px-3 py-2.5 flex flex-col gap-2 min-w-[225px] max-w-[min(19rem,78vw)]">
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

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
          className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 active:scale-95 flex items-center justify-center shrink-0 transition-all"
        >
          {isLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : playError ? (
            <RotateCcw className="w-4 h-4" />
          ) : isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <div
            role="slider"
            tabIndex={0}
            aria-label="Voice note progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration || 0)}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleSeek((e.clientX - rect.left) / Math.max(1, rect.width));
            }}
            className="h-2 rounded-full bg-white/20 overflow-hidden cursor-pointer relative"
          >
            <div
              className="h-full rounded-full bg-white transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono-num opacity-80">
            <span>{formatAudioTime(currentTime)}</span>
            <span>{duration > 0 ? formatAudioTime(duration) : '--:--'}</span>
          </div>
        </div>
      </div>

      {playError && (
        <p className="text-[10px] text-amber-200/95 leading-tight">{playError} Tap retry.</p>
      )}

      <audio
        ref={audioRef}
        src={resolvedSrc}
        preload="metadata"
        playsInline
        className="hidden"
        onPlay={() => {
          if (usingWebAudioRef.current) return;
          setIsPlaying(true);
          setPlayError('');
          if (audioRef.current) {
            audioRef.current.playbackRate = currentSpeed;
          }
        }}
        onPause={() => {
          if (!usingWebAudioRef.current) setIsPlaying(false);
        }}
        onEnded={() => {
          if (usingWebAudioRef.current) return;
          setIsPlaying(false);
          setCurrentTime(0);
        }}
        onTimeUpdate={(e) => {
          if (usingWebAudioRef.current) return;
          const el = e.currentTarget;
          setCurrentTime(el.currentTime || 0);
          if (Number.isFinite(el.duration) && el.duration > 0 && el.duration !== duration) {
            setDuration(el.duration);
          }
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          } else if (!durationFixedRef.current && el.duration === Infinity && el.paused) {
            // Only work around MediaRecorder WebM Infinity duration while paused so playback never stalls
            durationFixedRef.current = true;
            const handleFix = () => {
              el.removeEventListener('timeupdate', handleFix);
              if (Number.isFinite(el.duration) && el.duration > 0) {
                setDuration(el.duration);
              }
              if (el.paused) el.currentTime = 0;
            };
            el.addEventListener('timeupdate', handleFix);
            el.currentTime = 1e6;
          }
        }}
        onError={() => {
          if (usingWebAudioRef.current) return;
          if (!triedBlobFallbackRef.current) {
            void fetchBlobFallback();
          }
        }}
      />
    </div>
  );
}
