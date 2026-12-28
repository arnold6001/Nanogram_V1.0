import { useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play, Scissors, Volume2, VolumeX, X } from 'lucide-react';

interface VideoTrimmerModalProps {
  file: File;
  maxDurationSec?: number;
  onCancel: () => void;
  onTrimComplete: (result: { file: File; startSec: number; endSec: number; wasEncoded: boolean }) => void;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

async function trimVideoClientSide(
  sourceUrl: string,
  originalName: string,
  startSec: number,
  endSec: number,
  muted: boolean,
  onProgress: (pct: number) => void
): Promise<File> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = sourceUrl;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.muted = muted;

    const captureFn =
      (video as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream })
        .captureStream ||
      (video as HTMLVideoElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream;

    if (typeof MediaRecorder === 'undefined' || !captureFn) {
      reject(new Error('Live trimming is unavailable in this browser.'));
      return;
    }

    const cleanup = () => {
      video.pause();
      video.src = '';
    };

    video.onloadedmetadata = () => {
      try {
        video.currentTime = startSec;
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Could not decode video for trimming.'));
    };

    video.onseeked = () => {
      const stream = captureFn.call(video);
      const preferredMime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(
        (m) => MediaRecorder.isTypeSupported(m)
      );

      let recorder: MediaRecorder;
      try {
        recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      } catch (err) {
        cleanup();
        reject(err);
        return;
      }

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onerror = () => {
        cleanup();
        reject(new Error('Recording failed while trimming.'));
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || preferredMime || 'video/webm';
        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
        const base = originalName.replace(/\.[^.]+$/, '') || 'chronicle';
        const blob = new Blob(chunks, { type: mimeType });
        cleanup();
        if (blob.size === 0) {
          reject(new Error('Trimmed video was empty.'));
          return;
        }
        resolve(new File([blob], `${base}-trimmed.${ext}`, { type: mimeType }));
      };

      const targetDur = Math.max(0.5, endSec - startSec);
      let stopped = false;
      const stopRecording = () => {
        if (stopped) return;
        stopped = true;
        clearInterval(interval);
        if (recorder.state !== 'inactive') recorder.stop();
        video.pause();
      };

      const interval = window.setInterval(() => {
        const elapsed = Math.max(0, video.currentTime - startSec);
        onProgress(Math.min(100, Math.round((elapsed / targetDur) * 100)));
        if (video.currentTime >= endSec || video.ended) {
          onProgress(100);
          stopRecording();
        }
      }, 120);

      recorder.start(200);
      void video.play().catch((err) => {
        stopRecording();
        reject(err);
      });
    };
  });
}

export function VideoTrimmerModal({
  file,
  maxDurationSec = 60,
  onCancel,
  onTrimComplete,
}: VideoTrimmerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [objectUrl] = useState(() => URL.createObjectURL(file));
  const [duration, setDuration] = useState(0);
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(maxDurationSec);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [trimming, setTrimming] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusNote, setStatusNote] = useState('');

  useEffect(() => {
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  const clipLength = Math.max(0, endSec - startSec);
  const isTooLong = duration > maxDurationSec + 0.2;

  const handleLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid || !Number.isFinite(vid.duration)) return;
    const total = vid.duration;
    setDuration(total);
    setStartSec(0);
    setEndSec(Math.min(total, maxDurationSec));
    setCurrentTime(0);
  };

  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.currentTime >= endSec) {
      vid.currentTime = startSec;
      setCurrentTime(startSec);
    } else {
      setCurrentTime(vid.currentTime);
    }
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      if (vid.currentTime < startSec || vid.currentTime >= endSec) {
        vid.currentTime = startSec;
      }
      void vid.play().catch(() => {});
      setPlaying(true);
    } else {
      vid.pause();
      setPlaying(false);
    }
  };

  const updateStart = (next: number) => {
    const clampedStart = Math.max(0, Math.min(next, Math.max(0, duration - 1)));
    let nextEnd = endSec;
    if (nextEnd - clampedStart > maxDurationSec) {
      nextEnd = Math.min(duration, clampedStart + maxDurationSec);
    }
    if (nextEnd - clampedStart < 1) {
      nextEnd = Math.min(duration, clampedStart + 1);
    }
    setStartSec(clampedStart);
    setEndSec(nextEnd);
    if (videoRef.current) {
      videoRef.current.currentTime = clampedStart;
      setCurrentTime(clampedStart);
    }
  };

  const updateEnd = (next: number) => {
    const clampedEnd = Math.max(1, Math.min(next, duration));
    let nextStart = startSec;
    if (clampedEnd - nextStart > maxDurationSec) {
      nextStart = Math.max(0, clampedEnd - maxDurationSec);
    }
    if (clampedEnd - nextStart < 1) {
      nextStart = Math.max(0, clampedEnd - 1);
    }
    setStartSec(nextStart);
    setEndSec(clampedEnd);
    if (videoRef.current && videoRef.current.currentTime > clampedEnd) {
      videoRef.current.currentTime = nextStart;
      setCurrentTime(nextStart);
    }
  };

  const applyPreset = (len: number) => {
    const nextEnd = Math.min(duration, startSec + Math.min(len, maxDurationSec));
    const adjustedStart = nextEnd - startSec < Math.min(len, duration) ? Math.max(0, nextEnd - len) : startSec;
    setStartSec(adjustedStart);
    setEndSec(nextEnd);
    if (videoRef.current) {
      videoRef.current.currentTime = adjustedStart;
      setCurrentTime(adjustedStart);
    }
  };

  const handleConfirmTrim = async () => {
    if (trimming) return;
    // If user didn't need trimming and kept the whole video <= 60s, return directly
    if (!isTooLong && startSec < 0.2 && duration - endSec < 0.2) {
      onTrimComplete({ file, startSec: 0, endSec: duration, wasEncoded: false });
      return;
    }

    setTrimming(true);
    setProgress(0);
    setStatusNote('Trimming your clip in real time — keep this screen open.');
    if (videoRef.current) {
      videoRef.current.pause();
      setPlaying(false);
    }

    try {
      const trimmedFile = await trimVideoClientSide(
        objectUrl,
        file.name,
        startSec,
        endSec,
        muted,
        setProgress
      );
      onTrimComplete({ file: trimmedFile, startSec, endSec, wasEncoded: true });
    } catch {
      // Fallback: pass original file with exact start/end metadata so ChronicleViewer plays just this clip
      setStatusNote('Using exact playback trim markers for this device.');
      onTrimComplete({ file, startSec, endSec, wasEncoded: false });
    } finally {
      setTrimming(false);
    }
  };

  const startPct = duration > 0 ? (startSec / duration) * 100 : 0;
  const endPct = duration > 0 ? (endSec / duration) * 100 : 100;
  const playPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-[80] bg-black text-white flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 flex items-center justify-between border-b border-white/10">
        <button
          type="button"
          onClick={onCancel}
          disabled={trimming}
          aria-label="Cancel video trim"
          className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center disabled:opacity-40"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="text-center">
          <div className="text-sm font-bold flex items-center justify-center gap-1.5">
            <Scissors className="w-4 h-4 text-[#5b9bff]" />
            <span>Trim for Chronicle</span>
          </div>
          <div className="text-[11px] text-white/65">
            {isTooLong ? `Long video (${formatTime(duration)}) — select up to ${maxDurationSec}s` : `Select up to ${maxDurationSec}s clip`}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? 'Unmute preview' : 'Mute preview'}
          className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center"
        >
          {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
      </div>

      {/* Video preview */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 relative bg-black">
        <video
          ref={videoRef}
          src={objectUrl}
          muted={muted}
          playsInline
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onClick={togglePlay}
          className="max-h-full max-w-full rounded-2xl object-contain bg-zinc-950"
        />
        {!playing && !trimming && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Play preview"
            className="absolute w-16 h-16 rounded-full bg-black/60 backdrop-blur-sm border border-white/25 flex items-center justify-center"
          >
            <Play className="w-7 h-7 fill-white ml-1" />
          </button>
        )}
        {trimming && (
          <div className="absolute inset-0 bg-black/75 backdrop-blur-xs flex flex-col items-center justify-center gap-3 p-6 text-center">
            <Loader2 className="w-9 h-9 animate-spin text-[#5b9bff]" />
            <div className="text-base font-bold">Trimming to {clipLength.toFixed(1)}s… {progress}%</div>
            <div className="w-56 h-2 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-[#5b9bff] transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-xs text-white/70 max-w-xs">{statusNote}</p>
          </div>
        )}
      </div>

      {/* Timeline controls */}
      <div className="p-4 pb-6 bg-zinc-950 border-t border-white/10 space-y-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-mono text-white/80">
            {formatTime(startSec)} – {formatTime(endSec)}
          </span>
          <span
            className={`px-2.5 py-0.5 rounded-full font-mono font-semibold ${
              clipLength <= maxDurationSec ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
            }`}
          >
            {clipLength.toFixed(1)}s / {maxDurationSec}s max
          </span>
        </div>

        {/* Visual bar */}
        <div className="relative h-12 rounded-xl bg-white/10 overflow-hidden select-none">
          <div
            className="absolute inset-y-0 bg-[#5b9bff]/30 border-x-4 border-[#5b9bff]"
            style={{ left: `${startPct}%`, right: `${Math.max(0, 100 - endPct)}%` }}
          />
          <div
            className="absolute inset-y-0 w-0.5 bg-white shadow"
            style={{ left: `${playPct}%` }}
          />
        </div>

        {/* Precise dual range sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1 text-[11px] text-white/70">
            <div className="flex justify-between">
              <span>Start</span>
              <span className="font-mono text-white">{formatTime(startSec)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, duration - 1)}
              step={0.5}
              value={startSec}
              disabled={trimming}
              onChange={(e) => updateStart(Number(e.target.value))}
              className="w-full accent-[#5b9bff]"
            />
          </label>
          <label className="space-y-1 text-[11px] text-white/70">
            <div className="flex justify-between">
              <span>End</span>
              <span className="font-mono text-white">{formatTime(endSec)}</span>
            </div>
            <input
              type="range"
              min={Math.min(duration, 1)}
              max={Math.max(1, duration)}
              step={0.5}
              value={endSec}
              disabled={trimming}
              onChange={(e) => updateEnd(Number(e.target.value))}
              className="w-full accent-[#5b9bff]"
            />
          </label>
        </div>

        {/* Quick presets */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[15, 30, 60].map((sec) => (
            <button
              key={sec}
              type="button"
              disabled={trimming || duration < sec}
              onClick={() => applyPreset(sec)}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-35"
            >
              {sec === 60 ? '60s max' : `${sec}s clip`}
            </button>
          ))}
          <button
            type="button"
            onClick={togglePlay}
            className="ml-auto px-3 py-1.5 rounded-lg bg-white/10 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{playing ? 'Pause' : 'Preview'}</span>
          </button>
        </div>

        <button
          type="button"
          disabled={trimming || duration === 0}
          onClick={() => void handleConfirmTrim()}
          className="w-full min-h-[48px] rounded-xl bg-[#4f6df5] hover:bg-[#607bf7] text-white font-semibold text-sm disabled:opacity-50"
        >
          {trimming
            ? `Trimming (${progress}%)...`
            : isTooLong
              ? `Use trimmed ${formatTime(clipLength)} clip`
              : `Continue with ${formatTime(clipLength)} clip`}
        </button>
      </div>
    </div>
  );
}
