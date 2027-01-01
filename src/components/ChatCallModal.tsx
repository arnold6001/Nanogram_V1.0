import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Avatar } from './Avatar';

export interface CallSessionPayload {
  id: string;
  callerId: number;
  caller: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
  };
  calleeId: number;
  callee: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
  };
  kind: 'audio' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'declined';
  offer: RTCSessionDescriptionInit | null;
  answer: RTCSessionDescriptionInit | null;
  callerCandidates: Array<{ seq: number; candidate: RTCIceCandidateInit }>;
  calleeCandidates: Array<{ seq: number; candidate: RTCIceCandidateInit }>;
}

interface ChatCallModalProps {
  peer: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
  };
  kind: 'audio' | 'video';
  mode?: 'outgoing' | 'incoming';
  incomingCall?: CallSessionPayload;
  isGroup?: boolean;
  onEnd: (durationSec: number) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function ChatCallModal({
  peer,
  kind,
  mode = 'outgoing',
  incomingCall,
  isGroup = false,
  onEnd,
}: ChatCallModalProps) {
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(kind === 'audio');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [speakerLoud, setSpeakerLoud] = useState(false);
  const [callState, setCallState] = useState<'connecting' | 'ringing' | 'active' | 'declined' | 'ended'>(
    isGroup ? 'active' : mode === 'incoming' ? 'connecting' : 'ringing'
  );
  const [statusLabel, setStatusLabel] = useState(
    isGroup ? 'Circle live preview' : mode === 'incoming' ? 'Connecting…' : 'Calling…'
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaNotice, setMediaNotice] = useState('');
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const callIdRef = useRef<string | null>(incomingCall?.id ?? null);
  const pendingIceOutRef = useRef<RTCIceCandidateInit[]>([]);
  const lastRemoteCandidateSeqRef = useRef(0);
  const endedRef = useRef(false);
  const elapsedRef = useRef(0);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  // Keep elapsedRef synced
  useEffect(() => {
    elapsedRef.current = elapsedSec;
  }, [elapsedSec]);

  // Call timer when active
  useEffect(() => {
    if (callState !== 'active') return;
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [callState]);

  // Apply speaker mute & Loud/Normal output mode to remote audio/video elements
  useEffect(() => {
    const targetVolume = speakerMuted ? 0 : speakerLoud ? 1 : 0.55;
    const apply = async (el: HTMLMediaElement | null) => {
      if (!el) return;
      el.muted = speakerMuted;
      el.volume = targetVolume;
      const sinkEl = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof sinkEl.setSinkId === 'function' && navigator.mediaDevices?.enumerateDevices) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const outputs = devices.filter((d) => d.kind === 'audiooutput');
          if (outputs.length > 1) {
            const preferred = speakerLoud
              ? outputs.find((d) => /speaker|loud/i.test(d.label)) || outputs[0]
              : outputs.find((d) => /earpiece|headset|handset|phone/i.test(d.label)) || outputs[0];
            if (preferred?.deviceId) {
              await sinkEl.setSinkId(preferred.deviceId);
            }
          }
        } catch {
          // ignore sink switching restrictions in mobile browsers
        }
      }
    };
    void apply(remoteAudioRef.current);
    void apply(remoteVideoRef.current);
  }, [speakerLoud, speakerMuted]);

  const cleanupMediaAndRtc = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    remoteStreamRef.current?.getTracks().forEach((t) => t.stop());
    remoteStreamRef.current = null;
    if (pcRef.current) {
      try {
        pcRef.current.ontrack = null;
        pcRef.current.onicecandidate = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
  }, []);

  const finishCall = useCallback(
    (notifyServer = true, reason: 'hangup' | 'declined' | 'missed' = 'hangup') => {
      if (endedRef.current) return;
      endedRef.current = true;
      const activeId = callIdRef.current;
      cleanupMediaAndRtc();
      if (notifyServer && activeId && !isGroup) {
        void apiRequest(`/api/calls/${activeId}/end`, {
          method: 'POST',
          body: { reason },
        }).catch(() => {});
      }
      onEndRef.current(elapsedRef.current);
    },
    [cleanupMediaAndRtc, isGroup]
  );

  // Outgoing subtle ringback tone while ringing
  useEffect(() => {
    if (isGroup || mode !== 'outgoing' || callState !== 'ringing') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let ctx: AudioContext | null = null;
    let cancelled = false;
    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }
    const playPulse = () => {
      if (cancelled || !ctx || ctx.state === 'closed') return;
      try {
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.035, now + 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.68);
      } catch {
        // ignore audio policy failures
      }
    };
    playPulse();
    const timer = window.setInterval(playPulse, 2600);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    };
  }, [callState, isGroup, mode]);

  // Live microphone audio meter so user sees mic is capturing
  useEffect(() => {
    if (micMuted) {
      setMicLevel(0);
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let raf = 0;
    let ctx: AudioContext | null = null;
    let cancelled = false;

    const timer = window.setInterval(() => {
      const stream = localStreamRef.current;
      if (!stream || stream.getAudioTracks().length === 0 || ctx) return;
      try {
        ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / Math.max(1, data.length);
          setMicLevel(Math.min(1, avg / 55));
          raf = window.requestAnimationFrame(tick);
        };
        raf = window.requestAnimationFrame(tick);
        window.clearInterval(timer);
      } catch {
        window.clearInterval(timer);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (raf) window.cancelAnimationFrame(raf);
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    };
  }, [micMuted]);

  // Initialize local media & WebRTC signaling
  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;

    const flushIceOut = async (id: string) => {
      const queued = [...pendingIceOutRef.current];
      pendingIceOutRef.current = [];
      for (const candidate of queued) {
        await apiRequest(`/api/calls/${id}/candidate`, {
          method: 'POST',
          body: { candidate },
        }).catch(() => {});
      }
    };

    const startCallFlow = async () => {
      // 1. Acquire local microphone + optional video
      let stream: MediaStream | null = null;
      if (navigator.mediaDevices?.getUserMedia) {
        if (kind === 'video') {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true },
              video: { facingMode: 'user' },
            });
          } catch {
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true },
              });
              setCamOff(true);
              setMediaNotice('Camera unavailable — continuing with voice only.');
            } catch {
              setCamOff(true);
              setMediaNotice('Microphone and camera permission denied.');
            }
          }
        } else {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true },
            });
          } catch {
            setMediaNotice('Microphone permission denied.');
          }
        }
      } else {
        setMediaNotice('Media devices are not supported in this browser.');
      }

      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = stream;
      if (localVideoRef.current && stream && kind === 'video') {
        localVideoRef.current.srcObject = stream;
      }

      // Group preview mode or Nano AI notice
      if (isGroup) {
        setCallState('active');
        setStatusLabel('Circle audio/video ready');
        return;
      }

      if (peer.username === 'nano_ai') {
        setCallState('ended');
        setStatusLabel('Nano AI supports text chat & images');
        setMediaNotice('Direct voice & video calls are for human friends on Nanogram.');
        return;
      }

      // 2. Setup RTCPeerConnection
      if (typeof RTCPeerConnection === 'undefined') {
        setMediaNotice('Live WebRTC calls are unavailable in this browser.');
        return;
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;

      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
      }
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      }

      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream!);
        });
      } else {
        pc.addTransceiver('audio', { direction: 'recvonly' });
        if (kind === 'video') {
          pc.addTransceiver('video', { direction: 'recvonly' });
        }
      }

      pc.ontrack = (event) => {
        const track = event.track;
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
        if (track.kind === 'video') {
          setHasRemoteVideo(true);
          track.onended = () => {
            const anyLiveVideo = remoteStream
              .getVideoTracks()
              .some((t) => t.readyState === 'live' && t.enabled);
            setHasRemoteVideo(anyLiveVideo);
          };
          track.onmute = () => {
            const anyUnmuted = remoteStream.getVideoTracks().some((t) => !t.muted);
            if (!anyUnmuted) setHasRemoteVideo(false);
          };
          track.onunmute = () => setHasRemoteVideo(true);
        }
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          remoteAudioRef.current.muted = speakerMuted;
          void remoteAudioRef.current.play().catch(() => {});
        }
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
          remoteVideoRef.current.muted = speakerMuted;
          void remoteVideoRef.current.play().catch(() => {});
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const json = event.candidate.toJSON();
        const activeId = callIdRef.current;
        if (!activeId) {
          pendingIceOutRef.current.push(json);
        } else {
          void apiRequest(`/api/calls/${activeId}/candidate`, {
            method: 'POST',
            body: { candidate: json },
          }).catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (cancelled) return;
        if (pc.connectionState === 'connected') {
          setCallState('active');
        } else if (pc.connectionState === 'failed') {
          setMediaNotice('Connection interrupted — trying to reconnect.');
        }
      };

      let remoteDescriptionSet = false;
      const queuedRemoteCandidates: RTCIceCandidateInit[] = [];

      const applyRemoteCandidates = async (list: Array<{ seq: number; candidate: RTCIceCandidateInit }>) => {
        for (const item of list) {
          if (item.seq <= lastRemoteCandidateSeqRef.current) continue;
          lastRemoteCandidateSeqRef.current = item.seq;
          if (!remoteDescriptionSet) {
            queuedRemoteCandidates.push(item.candidate);
          } else {
            await pc.addIceCandidate(new RTCIceCandidate(item.candidate)).catch(() => {});
          }
        }
      };

      if (mode === 'outgoing') {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          const started = await apiRequest<{ call: CallSessionPayload; isAiPeer?: boolean }>(
            '/api/calls/start',
            {
              method: 'POST',
              body: { calleeId: peer.id, kind, offer },
            }
          );
          if (cancelled) return;
          callIdRef.current = started.call.id;
          setCallState('ringing');
          setStatusLabel('Ringing…');
          await flushIceOut(started.call.id);
        } catch (err) {
          if (!cancelled) {
            setMediaNotice((err as Error).message || 'Could not start call.');
          }
          return;
        }
      } else if (incomingCall) {
        callIdRef.current = incomingCall.id;
        try {
          if (incomingCall.offer) {
            await pc.setRemoteDescription(new RTCSessionDescription(incomingCall.offer));
            remoteDescriptionSet = true;
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await apiRequest(`/api/calls/${incomingCall.id}/answer`, {
              method: 'POST',
              body: { answer },
            });
            setCallState('active');
            setStatusLabel('Connected');
            await applyRemoteCandidates(incomingCall.callerCandidates || []);
            await flushIceOut(incomingCall.id);
          }
        } catch (err) {
          if (!cancelled) {
            setMediaNotice((err as Error).message || 'Could not answer call.');
          }
        }
      }

      // 3. Poll signaling state for answer / ICE / remote hangup
      pollTimer = window.setInterval(async () => {
        const activeId = callIdRef.current;
        if (!activeId || cancelled || endedRef.current) return;
        try {
          const res = await apiRequest<{ call: CallSessionPayload }>(`/api/calls/${activeId}`);
          const session = res.call;
          if (cancelled || endedRef.current) return;

          if (mode === 'outgoing') {
            if (session.answer && !remoteDescriptionSet) {
              await pc.setRemoteDescription(new RTCSessionDescription(session.answer));
              remoteDescriptionSet = true;
              for (const c of queuedRemoteCandidates.splice(0)) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
              setCallState('active');
              setStatusLabel('Connected');
            }
            await applyRemoteCandidates(session.calleeCandidates || []);
          } else {
            if (session.offer && !remoteDescriptionSet) {
              await pc.setRemoteDescription(new RTCSessionDescription(session.offer));
              remoteDescriptionSet = true;
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await apiRequest(`/api/calls/${activeId}/answer`, {
                method: 'POST',
                body: { answer },
              });
              setCallState('active');
              setStatusLabel('Connected');
            }
            await applyRemoteCandidates(session.callerCandidates || []);
          }

          if (session.status === 'active') {
            setCallState('active');
          } else if (session.status === 'declined') {
            setCallState('declined');
            setStatusLabel('Call declined');
            window.setTimeout(() => finishCall(false), 900);
          } else if (session.status === 'ended') {
            setCallState('ended');
            setStatusLabel('Call ended');
            window.setTimeout(() => finishCall(false), 500);
          }
        } catch {
          // ignore transient poll hiccups
        }
      }, 900);
    };

    void startCallFlow();

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      cleanupMediaAndRtc();
    };
  }, [cleanupMediaAndRtc, finishCall, incomingCall, isGroup, kind, mode, peer.id, peer.username]);

  const toggleMic = () => {
    const nextMuted = !micMuted;
    setMicMuted(nextMuted);
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
  };

  const toggleCamera = async () => {
    if (kind !== 'video') return;
    const nextOff = !camOff;
    setCamOff(nextOff);

    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (nextOff) {
      stream?.getVideoTracks().forEach((track) => {
        track.enabled = false;
        track.stop();
        stream.removeTrack(track);
      });
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        void sender.replaceTrack(null).catch(() => {});
      }
      return;
    }

    try {
      const vidStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode } });
      const newTrack = vidStream.getVideoTracks()[0];
      if (!newTrack) return;
      if (localStreamRef.current) {
        localStreamRef.current.addTrack(newTrack);
      } else {
        localStreamRef.current = vidStream;
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      const videoSender = pc?.getSenders().find((s) => s.track?.kind === 'video' || !s.track);
      if (videoSender) {
        await videoSender.replaceTrack(newTrack);
      } else if (pc && localStreamRef.current) {
        pc.addTrack(newTrack, localStreamRef.current);
      }
      setMediaNotice('');
    } catch {
      setCamOff(true);
      setMediaNotice('Unable to turn camera back on.');
    }
  };

  const flipCamera = async () => {
    if (kind !== 'video' || camOff) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const vidStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextFacing } });
      const newTrack = vidStream.getVideoTracks()[0];
      if (!newTrack) return;

      const stream = localStreamRef.current;
      stream?.getVideoTracks().forEach((t) => {
        t.stop();
        stream.removeTrack(t);
      });
      if (stream) {
        stream.addTrack(newTrack);
      } else {
        localStreamRef.current = vidStream;
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
      }
      setFacingMode(nextFacing);
    } catch {
      setMediaNotice('Only one camera is available on this device.');
    }
  };

  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div
      className="fixed inset-0 z-[95] flex flex-col justify-between p-6 text-white overflow-hidden"
      style={{
        background:
          'radial-gradient(circle at 50% 25%, #3b0764 0%, #0b0e14 68%, #05070a 100%)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`${kind === 'video' ? 'Video' : 'Audio'} call with ${peer.displayName}`}
    >
      {/* Hidden remote audio stream output */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Remote video full backdrop when peer sends video */}
      {kind === 'video' && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
            hasRemoteVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />
      )}
      {hasRemoteVideo && <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/65 pointer-events-none" />}

      {/* Local video PiP */}
      {kind === 'video' && !camOff && (
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className={`absolute right-4 sm:right-6 top-16 w-28 sm:w-32 h-40 sm:h-44 rounded-2xl object-cover border border-white/25 shadow-2xl bg-black/40 z-20 ${
            facingMode === 'user' ? '-scale-x-100' : ''
          }`}
        />
      )}

      {/* Peer Header */}
      <div className="pt-6 sm:pt-8 flex flex-col items-center text-center gap-3 z-10">
        {!hasRemoteVideo && (
          <div className="relative">
            {callState === 'ringing' && (
              <div className="absolute -inset-2 rounded-full bg-fuchsia-500/30 animate-ping" />
            )}
            <div
              className="rounded-full p-1 transition-transform duration-150"
              style={{
                boxShadow:
                  !micMuted && micLevel > 0.08
                    ? `0 0 0 ${Math.round(micLevel * 10)}px rgba(16, 185, 129, 0.28)`
                    : undefined,
              }}
            >
              <Avatar src={peer.avatarUrl} name={peer.displayName} size="lg" />
            </div>
          </div>
        )}

        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold drop-shadow">{peer.displayName}</h2>
          {!isGroup && <p className="text-sm text-white/75">@{peer.username}</p>}
          <p className="text-xs font-medium text-emerald-300 font-mono-num">
            {callState === 'active'
              ? `${kind === 'video' ? 'Video' : 'Voice'} · ${mins}:${secs}`
              : statusLabel}
          </p>
          {mediaNotice && <p className="text-[11px] text-amber-200/90 max-w-xs mx-auto">{mediaNotice}</p>}
        </div>
      </div>

      {/* Live Mic Indicator Bar */}
      <div className="flex flex-col items-center gap-4 z-10">
        <div className="flex items-center gap-1 h-4" aria-hidden="true">
          {[0.4, 0.8, 1, 0.75, 0.45].map((mult, idx) => (
            <span
              key={idx}
              className="w-1 rounded-full bg-emerald-400/80 transition-all duration-100"
              style={{
                height: micMuted ? '3px' : `${Math.max(4, Math.round(micLevel * 16 * mult + 3))}px`,
                opacity: micMuted ? 0.3 : 0.9,
              }}
            />
          ))}
        </div>

        {/* Call Controls */}
        <div className="pb-6 flex items-center justify-center flex-wrap gap-4">
          <button
            type="button"
            onClick={toggleMic}
            aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
            title={micMuted ? 'Unmute' : 'Mute'}
            className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
              micMuted ? 'bg-white text-zinc-950' : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>

          {kind === 'video' && (
            <>
              <button
                type="button"
                onClick={() => void toggleCamera()}
                aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
                title={camOff ? 'Turn camera on' : 'Turn camera off'}
                className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                  camOff ? 'bg-white text-zinc-950' : 'bg-white/15 hover:bg-white/25 text-white'
                }`}
              >
                {camOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
              </button>

              {!camOff && (
                <button
                  type="button"
                  onClick={() => void flipCamera()}
                  aria-label="Flip camera"
                  title="Flip camera"
                  className="w-14 h-14 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white transition-colors"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => {
              if (speakerMuted) {
                setSpeakerMuted(false);
                setSpeakerLoud(false);
              } else if (!speakerLoud) {
                setSpeakerLoud(true);
              } else {
                setSpeakerLoud(false);
              }
            }}
            aria-label={speakerLoud ? 'Switch to normal sound' : 'Switch to loud speaker'}
            title={speakerLoud ? 'Loud speaker' : 'Normal sound'}
            className={`w-14 h-14 rounded-full flex flex-col items-center justify-center transition-colors ${
              speakerLoud && !speakerMuted ? 'bg-emerald-500 text-zinc-950' : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {speakerLoud ? <Volume2 className="w-5 h-5" /> : <Volume1 className="w-5 h-5" />}
            <span className="text-[9px] font-bold leading-none mt-0.5">
              {speakerLoud ? 'Loud' : 'Normal'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSpeakerMuted((s) => !s)}
            aria-label={speakerMuted ? 'Unmute call sound' : 'Mute call sound'}
            title={speakerMuted ? 'Sound muted' : 'Mute sound'}
            className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
              speakerMuted ? 'bg-white text-zinc-950' : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {speakerMuted ? <VolumeX className="w-6 h-6" /> : <Volume2 className="w-6 h-6" />}
          </button>

          <button
            type="button"
            onClick={() => finishCall(true, 'hangup')}
            aria-label="End call"
            title="End call"
            className="w-16 h-14 rounded-full bg-rose-600 hover:bg-rose-500 flex items-center justify-center text-white shadow-lg"
          >
            <PhoneOff className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
}
