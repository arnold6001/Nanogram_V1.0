import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Video, VideoOff, Volume2 } from 'lucide-react';
import { Avatar } from './Avatar';

interface ChatCallModalProps {
  peer: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
  };
  kind: 'audio' | 'video';
  onEnd: (durationSec: number) => void;
}

export function ChatCallModal({ peer, kind, onEnd }: ChatCallModalProps) {
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(kind === 'audio');
  const [connected, setConnected] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaNotice, setMediaNotice] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    const ringTimer = window.setTimeout(() => setConnected(true), 2200);
    return () => window.clearTimeout(ringTimer);
  }, []);

  useEffect(() => {
    if (!connected) return;
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [connected]);

  useEffect(() => {
    if (kind !== 'video' || camOff) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      return;
    }
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: true, audio: true })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        if (!cancelled) setMediaNotice('Camera preview unavailable on this device.');
      });
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [kind, camOff]);

  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div
      className="fixed inset-0 z-[90] flex flex-col justify-between p-6 text-white"
      style={{
        background:
          'radial-gradient(circle at 50% 25%, #3b0764 0%, #0b0e14 68%, #05070a 100%)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`${kind === 'video' ? 'Video' : 'Audio'} call with ${peer.displayName}`}
    >
      {/* Video self preview */}
      {kind === 'video' && !camOff && (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="absolute right-5 top-16 w-28 h-40 rounded-2xl object-cover border border-white/25 shadow-2xl bg-black/40"
        />
      )}

      <div className="pt-8 flex flex-col items-center text-center gap-3 z-10">
        <div className="relative">
          <div className="absolute -inset-2 rounded-full bg-fuchsia-500/30 animate-ping" />
          <Avatar src={peer.avatarUrl} name={peer.displayName} size="lg" />
        </div>
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold">{peer.displayName}</h2>
          <p className="text-sm text-white/70">@{peer.username}</p>
          <p className="text-xs font-medium text-emerald-300 font-mono-num">
            {connected ? `${kind === 'video' ? 'Video' : 'Audio'} call · ${mins}:${secs}` : 'Calling…'}
          </p>
          {mediaNotice && <p className="text-[11px] text-white/55">{mediaNotice}</p>}
        </div>
      </div>

      <div className="pb-8 flex items-center justify-center gap-5 z-10">
        <button
          type="button"
          onClick={() => setMicMuted((m) => !m)}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
            micMuted ? 'bg-white text-zinc-950' : 'bg-white/15 hover:bg-white/25 text-white'
          }`}
        >
          {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        {kind === 'video' && (
          <button
            type="button"
            onClick={() => setCamOff((c) => !c)}
            aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
            className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
              camOff ? 'bg-white text-zinc-950' : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {camOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
          </button>
        )}

        <button
          type="button"
          aria-label="Speaker on"
          className="w-14 h-14 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white"
        >
          <Volume2 className="w-6 h-6" />
        </button>

        <button
          type="button"
          onClick={() => onEnd(elapsedSec)}
          aria-label="End call"
          className="w-16 h-14 rounded-full bg-rose-600 hover:bg-rose-500 flex items-center justify-center text-white shadow-lg"
        >
          <PhoneOff className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
