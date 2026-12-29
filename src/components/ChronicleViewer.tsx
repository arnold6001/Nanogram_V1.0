import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  MapPin,
  MessageCircle,
  Music,
  Pause,
  Play,
  Send,
  Star,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { toPlayableAudioUrl } from '../lib/audio';
import { formatRelativeTime } from '../lib/format';
import type {
  ChronicleCommentItem,
  ChronicleGroup,
  ChronicleItem,
  ChroniclePoll,
  ChronicleTextOverlay,
} from '../types';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
import { RichText } from './RichText';
import { VerifiedBadge } from './VerifiedBadge';

interface ChronicleViewerProps {
  groups: ChronicleGroup[];
  initialGroupIndex: number;
  onClose: () => void;
  onNavigateProfile: (username: string) => void;
  onNavigateTag?: (tag: string) => void;
  onUpdateItem?: (userId: number, itemId: number, patch: Partial<ChronicleItem>) => void;
}

const SLIDE_DURATION_MS = 6000;
const REACTION_EMOJIS = ['❤️', '🔥', '😂', '😮', '👏', '😢'] as const;

function getFontFamily(style: ChronicleTextOverlay['fontStyle']): string {
  switch (style) {
    case 'modern':
      return 'ui-sans-serif, system-ui, sans-serif';
    case 'typewriter':
      return 'ui-monospace, SFMono-Regular, Menlo, monospace';
    case 'strong':
      return 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif';
    case 'neon':
      return 'ui-rounded, system-ui, sans-serif';
    default:
      return 'Georgia, "Times New Roman", serif';
  }
}

export function ChronicleViewer({
  groups,
  initialGroupIndex,
  onClose,
  onNavigateProfile,
  onNavigateTag,
  onUpdateItem,
}: ChronicleViewerProps) {
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [itemIndex, setItemIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [manualPaused, setManualPaused] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  const [comments, setComments] = useState<ChronicleCommentItem[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [reactBusy, setReactBusy] = useState(false);
  const [pollBusy, setPollBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [quickSentNotice, setQuickSentNotice] = useState('');
  const [burst, setBurst] = useState<{ key: number; emoji: string } | null>(null);

  const elapsedRef = useRef(0);
  const lastTickRef = useRef(Date.now());
  const commentsScrollRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const currentGroup = groups[groupIndex];
  const currentItem = currentGroup?.items[itemIndex];
  const isPaused = manualPaused || inputFocused || commentsOpen;

  const handleNavigatePath = useCallback(
    (path: string) => {
      if (path.startsWith('/profile/')) {
        onClose();
        onNavigateProfile(decodeURIComponent(path.replace('/profile/', '')));
      } else if (path.startsWith('/search/tag/') && onNavigateTag) {
        onClose();
        onNavigateTag(decodeURIComponent(path.replace('/search/tag/', '')));
      }
    },
    [onClose, onNavigateProfile, onNavigateTag]
  );

  const goNext = useCallback(() => {
    if (!currentGroup) return;
    setCommentsOpen(false);
    setFeedbackError('');
    setQuickSentNotice('');
    if (itemIndex + 1 < currentGroup.items.length) {
      setItemIndex((i) => i + 1);
    } else if (groupIndex + 1 < groups.length) {
      setGroupIndex((g) => g + 1);
      setItemIndex(0);
    } else {
      onClose();
    }
  }, [currentGroup, groupIndex, groups.length, itemIndex, onClose]);

  const goPrev = useCallback(() => {
    setCommentsOpen(false);
    setFeedbackError('');
    setQuickSentNotice('');
    if (itemIndex > 0) {
      setItemIndex((i) => i - 1);
    } else if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex((g) => g - 1);
      setItemIndex(Math.max(0, prevGroup.items.length - 1));
    }
  }, [groupIndex, groups, itemIndex]);

  // Reset elapsed time when changing slides
  useEffect(() => {
    elapsedRef.current = 0;
    lastTickRef.current = Date.now();
    setProgress(0);
    setComments([]);
    setCommentText('');
    setFeedbackError('');
  }, [groupIndex, itemIndex]);

  // Play background audio directly from SQLite audioUrl via Range proxy when needed
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
      audioRef.current = null;
    }
    const url = toPlayableAudioUrl(currentItem?.audioUrl);
    if (!url) return;
    const audio = new Audio(url);
    audio.loop = true;
    audioRef.current = audio;
    if (!isPaused) {
      void audio.play().catch(() => {});
    }
    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [currentItem?.id, currentItem?.audioUrl]);

  // Sync play/pause state to active audio track
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPaused) {
      audio.pause();
    } else {
      void audio.play().catch(() => {});
    }
  }, [isPaused]);

  // Progress timer that pauses cleanly while typing, viewing comments, or manually paused
  useEffect(() => {
    if (isPaused) return;
    const meta = currentItem?.editorMeta;
    const trimmedMs =
      currentItem?.mediaKind === 'video' &&
      typeof meta?.trimStartSec === 'number' &&
      typeof meta?.trimEndSec === 'number' &&
      meta.trimEndSec > meta.trimStartSec
        ? Math.min(60000, Math.max(2000, (meta.trimEndSec - meta.trimStartSec) * 1000))
        : SLIDE_DURATION_MS;
    lastTickRef.current = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      elapsedRef.current += now - lastTickRef.current;
      lastTickRef.current = now;
      const pct = Math.min(100, (elapsedRef.current / trimmedMs) * 100);
      setProgress(pct);
      if (pct >= 100) {
        window.clearInterval(timer);
        goNext();
      }
    }, 60);

    return () => window.clearInterval(timer);
  }, [groupIndex, itemIndex, isPaused, goNext, currentItem]);

  // Keyboard shortcuts (ignore arrow keys while typing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        if (commentsOpen) {
          setCommentsOpen(false);
        } else {
          onClose();
        }
        return;
      }
      if (typing || commentsOpen) return;
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commentsOpen, goNext, goPrev, onClose]);

  const loadComments = useCallback(async (chronicleId: number) => {
    setCommentsLoading(true);
    setFeedbackError('');
    try {
      const res = await apiRequest<{ comments: ChronicleCommentItem[] }>(
        `/api/chronicles/${chronicleId}/comments`
      );
      setComments(res.comments);
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setCommentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (commentsOpen && currentItem) {
      loadComments(currentItem.id);
    }
  }, [commentsOpen, currentItem, loadComments]);

  const handleReact = async (emoji: string) => {
    if (!currentGroup || !currentItem || reactBusy) return;
    setReactBusy(true);
    setFeedbackError('');
    const willAdd = currentItem.myReaction !== emoji;
    if (willAdd) {
      setBurst({ key: Date.now(), emoji });
    }
    try {
      const res = await apiRequest<{
        myReaction: string | null;
        reactionsCount: number;
        reactionBreakdown: Array<{ emoji: string; count: number }>;
      }>(`/api/chronicles/${currentItem.id}/react`, {
        method: 'POST',
        body: { emoji },
      });
      onUpdateItem?.(currentGroup.user.id, currentItem.id, res);
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setReactBusy(false);
    }
  };

  const handleVotePoll = async (choice: 'a' | 'b') => {
    if (!currentGroup || !currentItem || !currentItem.poll || pollBusy) return;
    setPollBusy(true);
    setFeedbackError('');
    try {
      const res = await apiRequest<{ poll: ChroniclePoll }>(
        `/api/chronicles/${currentItem.id}/poll/vote`,
        {
          method: 'POST',
          body: { choice },
        }
      );
      onUpdateItem?.(currentGroup.user.id, currentItem.id, { poll: res.poll });
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setPollBusy(false);
    }
  };

  const handleSendComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentGroup || !currentItem || commentBusy) return;
    const trimmed = commentText.trim();
    if (!trimmed) return;

    setCommentBusy(true);
    setFeedbackError('');
    try {
      const res = await apiRequest<{ comment: ChronicleCommentItem; commentsCount: number }>(
        `/api/chronicles/${currentItem.id}/comments`,
        {
          method: 'POST',
          body: { body: trimmed },
        }
      );
      setCommentText('');
      setComments((prev) => [...prev, res.comment]);
      onUpdateItem?.(currentGroup.user.id, currentItem.id, { commentsCount: res.commentsCount });
      if (!commentsOpen) {
        setQuickSentNotice('Comment sent');
        window.setTimeout(() => setQuickSentNotice(''), 2000);
      } else {
        window.setTimeout(() => {
          commentsScrollRef.current?.scrollTo({
            top: commentsScrollRef.current.scrollHeight,
            behavior: 'smooth',
          });
        }, 40);
      }
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setCommentBusy(false);
    }
  };

  const handleDeleteComment = async (commentId: number) => {
    if (!currentGroup || !currentItem) return;
    try {
      const res = await apiRequest<{ ok: boolean; commentsCount: number }>(
        `/api/chronicles/${currentItem.id}/comments/${commentId}`,
        { method: 'DELETE' }
      );
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      onUpdateItem?.(currentGroup.user.id, currentItem.id, { commentsCount: res.commentsCount });
    } catch (err) {
      setFeedbackError((err as Error).message);
    }
  };

  if (!currentGroup || !currentItem) return null;

  const breakdown = currentItem.reactionBreakdown ?? [];
  const commentsCount = currentItem.commentsCount ?? 0;
  const meta = currentItem.editorMeta ?? null;
  const applyLiveVisuals = Boolean(meta && !meta.bakedImage);
  const poll = currentItem.poll ?? null;
  const totalVotes = poll ? poll.votesA + poll.votesB : 0;
  const pctA = poll && totalVotes > 0 ? Math.round((poll.votesA / totalVotes) * 100) : 0;
  const pctB = poll && totalVotes > 0 ? Math.round((poll.votesB / totalVotes) * 100) : 0;
  const hasMusicSticker = Boolean(meta?.stickers?.some((s) => s.type === 'music'));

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
        className="absolute top-4 right-4 z-30 w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25 transition-colors"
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

      <div className="relative w-full h-full sm:w-[420px] sm:h-[760px] sm:max-h-[92vh] sm:rounded-3xl overflow-hidden bg-zinc-950 flex flex-col">
        {/* Progress Bars & Header */}
        <div className="absolute top-0 left-0 right-0 z-20 p-3.5 bg-gradient-to-b from-black/80 via-black/35 to-transparent space-y-3">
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

          <div className="flex items-center justify-between gap-2 pr-12 sm:pr-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateProfile(currentGroup.user.username);
              }}
              className="flex items-center gap-2.5 text-left min-w-0"
            >
              <Avatar src={currentGroup.user.avatarUrl} name={currentGroup.user.displayName} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-white truncate">
                  <span className="truncate">{currentGroup.user.displayName}</span>
                  {currentGroup.user.hasBadge && <VerifiedBadge size="xs" />}
                </div>
                <div className="text-xs text-white/75 font-mono-num truncate">
                  @{currentGroup.user.username} · {formatRelativeTime(currentItem.createdAt)}
                </div>
              </div>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {currentItem.audience === 'close_friends' && (
                <span className="px-2 py-1 rounded-full bg-emerald-500/90 text-white text-[10px] font-bold flex items-center gap-1">
                  <Star className="w-3 h-3 fill-white" />
                  Close
                </span>
              )}
              {(currentItem.mediaKind === 'video' || Boolean(currentItem.audioUrl)) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsMuted((m) => {
                      const next = !m;
                      if (audioRef.current) audioRef.current.muted = next;
                      return next;
                    });
                  }}
                  aria-label={isMuted ? 'Unmute Chronicle' : 'Mute Chronicle'}
                  className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25 shrink-0"
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setManualPaused((p) => !p);
                }}
                aria-label={manualPaused ? 'Resume Chronicle' : 'Pause Chronicle'}
                className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25 shrink-0"
              >
                {manualPaused ? <Play className="w-4 h-4 fill-white" /> : <Pause className="w-4 h-4 fill-white" />}
              </button>
            </div>
          </div>

          {/* Fallback music indicator if creator added a song without placing a music sticker */}
          {currentItem.audioTitle && !hasMusicSticker && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur border border-white/15 text-white text-[11px] max-w-full">
              <Music className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {currentItem.audioTitle}
                {currentItem.audioArtist ? ` — ${currentItem.audioArtist}` : ''}
              </span>
            </div>
          )}
        </div>

        {/* Media Surface + Overlays */}
        <div className="flex-1 w-full h-full relative overflow-hidden" onClick={goNext}>
          <div
            className="w-full h-full flex items-center justify-center"
            style={
              applyLiveVisuals && meta
                ? {
                    filter: meta.filterCss || undefined,
                    transform: `rotate(${meta.rotation || 0}deg) scale(${meta.flipX ? -(meta.zoom || 1) : meta.zoom || 1}, ${meta.zoom || 1})`,
                  }
                : undefined
            }
          >
            <MediaFrame
              src={currentItem.mediaUrl}
              kind={currentItem.mediaKind}
              alt={currentItem.caption || currentGroup.user.displayName}
              className={`w-full h-full ${
                applyLiveVisuals && meta?.fitMode === 'contain' ? 'object-contain' : 'object-cover'
              }`}
              autoPlay
              muted={isMuted}
              controls={false}
            />
          </div>

          {/* Live Vignette for non-baked media (videos) */}
          {applyLiveVisuals && meta?.vignette ? (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: `radial-gradient(circle, rgba(0,0,0,0) 42%, rgba(0,0,0,${Math.min(0.85, meta.vignette / 100)}) 100%)`,
              }}
            />
          ) : null}

          {/* Text Layers */}
          {meta?.texts?.map((t) => (
            <div
              key={t.id}
              className="pointer-events-none absolute z-10 px-3 py-1 rounded-xl max-w-[85%] break-words whitespace-pre-wrap"
              style={{
                left: `${t.x}%`,
                top: `${t.y}%`,
                transform: `translate(-50%, -50%) rotate(${t.rotation}deg)`,
                color: t.bgStyle === 'solid' && t.color === '#ffffff' ? '#111111' : t.color,
                backgroundColor:
                  t.bgStyle === 'solid'
                    ? t.color === '#ffffff'
                      ? '#ffffff'
                      : 'rgba(17,17,17,0.9)'
                    : t.bgStyle === 'translucent'
                      ? 'rgba(0,0,0,0.45)'
                      : 'transparent',
                fontFamily: getFontFamily(t.fontStyle),
                fontWeight: t.fontStyle === 'strong' || t.fontStyle === 'modern' ? 700 : 500,
                fontSize: `${t.size}px`,
                textAlign: t.align,
                lineHeight: 1.18,
                textShadow:
                  t.fontStyle === 'neon'
                    ? `0 0 10px ${t.color}, 0 0 22px ${t.color}`
                    : t.bgStyle === 'none'
                      ? '0 2px 10px rgba(0,0,0,0.7)'
                      : 'none',
              }}
            >
              {t.text}
            </div>
          ))}

          {/* Sticker Layers */}
          {meta?.stickers?.map((s) => {
            const commonStyle = {
              left: `${s.x}%`,
              top: `${s.y}%`,
              transform: `translate(-50%, -50%) scale(${s.scale}) rotate(${s.rotation}deg)`,
            };
            if (s.type === 'mention') {
              const handle = s.text.replace(/^@+/, '');
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                    onNavigateProfile(handle);
                  }}
                  className="absolute z-20 px-3.5 py-1.5 rounded-xl bg-white text-zinc-900 font-bold text-sm shadow-lg hover:scale-105 transition-transform"
                  style={commonStyle}
                >
                  <span className="bg-gradient-to-r from-[#fa7e1e] via-[#d62976] to-[#4f46e5] bg-clip-text text-transparent">
                    @{handle}
                  </span>
                </button>
              );
            }
            if (s.type === 'hashtag') {
              const tag = s.text.replace(/^#+/, '');
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onNavigateTag) {
                      onClose();
                      onNavigateTag(tag.toLowerCase());
                    }
                  }}
                  className="absolute z-20 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#0095f6] to-[#962fbf] text-white font-bold text-sm shadow-lg hover:scale-105 transition-transform"
                  style={commonStyle}
                >
                  #{tag}
                </button>
              );
            }
            return (
              <div key={s.id} className="pointer-events-none absolute z-10" style={commonStyle}>
                {s.type === 'emoji' && <span className="text-5xl drop-shadow-lg">{s.text}</span>}
                {s.type === 'location' && (
                  <div className="px-3 py-1.5 rounded-xl bg-white/95 text-zinc-900 font-semibold text-xs shadow-lg flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-rose-500" />
                    <span>{s.text}</span>
                  </div>
                )}
                {s.type === 'time' && (
                  <div className="px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur border border-white/25 text-white font-mono text-xs font-bold shadow-lg">
                    {s.text}
                  </div>
                )}
                {s.type === 'question' && (
                  <div className="w-52 rounded-2xl overflow-hidden bg-white text-zinc-900 shadow-xl">
                    <div className="px-3 py-2 text-center text-xs font-bold bg-gradient-to-r from-[#fa7e1e] to-[#d62976] text-white">
                      {s.text}
                    </div>
                    <div className="px-3 py-2 text-[11px] text-zinc-500 text-center">
                      Reply in comments...
                    </div>
                  </div>
                )}
                {s.type === 'music' && (
                  <div className="px-3 py-2 rounded-2xl bg-black/70 backdrop-blur border border-white/20 text-white shadow-xl flex items-center gap-2 max-w-[230px]">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-pink-500 to-indigo-500 flex items-center justify-center shrink-0">
                      <Music className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold truncate">{s.text}</div>
                      <div className="text-[10px] text-white/75 truncate">{s.subText}</div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Interactive 2-Option Poll Card */}
          {poll && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute z-20 w-64 rounded-2xl bg-white/95 text-zinc-900 shadow-2xl p-3 space-y-2"
              style={{
                left: `${meta?.pollPosition?.x ?? 50}%`,
                top: `${meta?.pollPosition?.y ?? 58}%`,
                transform: 'translate(-50%, -50%)',
              }}
            >
              <div className="text-xs font-bold text-center leading-snug">{poll.question}</div>
              <div className="space-y-1.5">
                {(
                  [
                    { key: 'a' as const, label: poll.optionA, count: poll.votesA, pct: pctA },
                    { key: 'b' as const, label: poll.optionB, count: poll.votesB, pct: pctB },
                  ]
                ).map((opt) => {
                  const chosen = poll.myVote === opt.key;
                  const showResults = poll.myVote !== null;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={pollBusy}
                      onClick={() => handleVotePoll(opt.key)}
                      className={`relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                        chosen
                          ? 'border-[#0095f6] text-zinc-950'
                          : 'border-zinc-200 hover:bg-zinc-100 text-zinc-800'
                      }`}
                    >
                      {showResults && (
                        <div
                          className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                            chosen ? 'bg-[#0095f6]/25' : 'bg-zinc-200/80'
                          }`}
                          style={{ width: `${opt.pct}%` }}
                        />
                      )}
                      <div className="relative flex items-center justify-between gap-2">
                        <span className="truncate">{opt.label}</span>
                        {showResults && (
                          <span className="font-mono-num text-[11px] font-bold shrink-0">
                            {opt.pct}%
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
              {totalVotes > 0 && (
                <div className="text-[10px] text-zinc-500 text-center font-mono-num">
                  {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            aria-label="Tap previous"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className="absolute inset-y-20 left-0 w-1/3"
          />

          {/* Floating reaction burst */}
          {burst && (
            <div
              key={burst.key}
              className="pointer-events-none absolute left-1/2 bottom-36 z-30 text-6xl animate-float-reaction select-none"
            >
              {burst.emoji}
            </div>
          )}
        </div>

        {/* Bottom Caption + Reactions + Quick Comment Bar */}
        <div
          className="absolute bottom-0 left-0 right-0 z-20 px-4 pt-12 pb-4 bg-gradient-to-t from-black/95 via-black/70 to-transparent space-y-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          {currentItem.caption && (
            <p className="text-sm text-white leading-snug drop-shadow">
              <RichText text={currentItem.caption} onNavigate={handleNavigatePath} lightOnDark />
            </p>
          )}

          {/* Reaction summary strip */}
          {breakdown.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {breakdown.slice(0, 5).map((item) => (
                <button
                  key={item.emoji}
                  type="button"
                  onClick={() => handleReact(item.emoji)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono-num text-white border transition-colors"
                  style={{
                    backgroundColor:
                      currentItem.myReaction === item.emoji
                        ? 'rgba(0, 149, 246, 0.35)'
                        : 'rgba(255, 255, 255, 0.14)',
                    borderColor:
                      currentItem.myReaction === item.emoji
                        ? 'rgba(120, 200, 255, 0.7)'
                        : 'rgba(255, 255, 255, 0.2)',
                  }}
                >
                  <span>{item.emoji}</span>
                  <span>{item.count}</span>
                </button>
              ))}
            </div>
          )}

          {/* Quick emoji reaction picker */}
          <div className="flex items-center justify-between gap-1 rounded-full bg-white/10 backdrop-blur-md border border-white/15 px-2 py-1">
            {REACTION_EMOJIS.map((emoji) => {
              const active = currentItem.myReaction === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={reactBusy}
                  onClick={() => handleReact(emoji)}
                  aria-label={`React with ${emoji}`}
                  className={`flex-1 h-9 rounded-full text-xl flex items-center justify-center transition-transform active:scale-125 hover:scale-110 ${
                    active ? 'bg-white/25 ring-1 ring-white/60 scale-105' : 'hover:bg-white/10'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>

          {feedbackError && !commentsOpen && (
            <div className="text-[11px] text-red-300 px-1">{feedbackError}</div>
          )}
          {quickSentNotice && !commentsOpen && (
            <div className="text-[11px] text-emerald-300 px-1">{quickSentNotice}</div>
          )}

          {/* Quick Comment Input + Comments Sheet Trigger */}
          <div className="flex items-center gap-2">
            <form onSubmit={handleSendComment} className="flex-1 flex items-center gap-1.5 rounded-full bg-white/12 backdrop-blur-md border border-white/25 pl-4 pr-1.5 py-1">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                maxLength={400}
                placeholder={`Comment on @${currentGroup.user.username}'s Chronicle...`}
                className="flex-1 bg-transparent text-sm text-white placeholder:text-white/60 outline-none min-h-[36px]"
              />
              <button
                type="submit"
                disabled={commentBusy || !commentText.trim()}
                aria-label="Send Chronicle comment"
                className="w-9 h-9 rounded-full bg-[#0095f6] text-white flex items-center justify-center hover:bg-[#1aa1ff] disabled:opacity-35 shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>

            <button
              type="button"
              onClick={() => setCommentsOpen(true)}
              aria-label="Open Chronicle comments"
              className="relative h-11 px-3 rounded-full bg-white/12 backdrop-blur-md border border-white/25 text-white flex items-center gap-1.5 hover:bg-white/20 shrink-0"
            >
              <MessageCircle className="w-5 h-5" />
              <span className="text-xs font-mono-num font-semibold">{commentsCount}</span>
            </button>
          </div>
        </div>

        {/* Slide-up Comments Drawer */}
        {commentsOpen && (
          <div
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-sm flex flex-col justify-end"
            onClick={() => setCommentsOpen(false)}
          >
            <div
              className="bg-zinc-950/95 border-t border-white/15 rounded-t-3xl max-h-[72%] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-white">
                    Comments ({commentsCount})
                  </h2>
                  {breakdown.length > 0 && (
                    <div className="flex items-center gap-2 text-xs text-white/70 mt-0.5 font-mono-num">
                      {breakdown.map((b) => (
                        <span key={b.emoji}>
                          {b.emoji} {b.count}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setCommentsOpen(false)}
                  aria-label="Close comments"
                  className="w-9 h-9 rounded-full bg-white/10 text-white flex items-center justify-center hover:bg-white/20"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div ref={commentsScrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5">
                {feedbackError && (
                  <div className="text-xs text-red-300 bg-red-500/15 border border-red-400/30 rounded-xl px-3 py-2">
                    {feedbackError}
                  </div>
                )}

                {commentsLoading ? (
                  <div className="text-xs text-white/60 text-center py-8">Loading comments...</div>
                ) : comments.length === 0 ? (
                  <div className="text-center py-10 space-y-1">
                    <MessageCircle className="w-7 h-7 text-white/35 mx-auto" />
                    <p className="text-sm text-white/80 font-medium">No comments yet</p>
                    <p className="text-xs text-white/50">Be the first to reply to this Chronicle.</p>
                  </div>
                ) : (
                  comments.map((comment) => (
                    <div key={comment.id} className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCommentsOpen(false);
                          onClose();
                          onNavigateProfile(comment.author.username);
                        }}
                        className="shrink-0"
                      >
                        <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} size="xs" />
                      </button>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              setCommentsOpen(false);
                              onClose();
                              onNavigateProfile(comment.author.username);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-white hover:underline"
                          >
                            <span>@{comment.author.username}</span>
                            {comment.author.hasBadge && <VerifiedBadge size="xs" />}
                          </button>
                          <span className="text-[11px] text-white/50 font-mono-num">
                            {formatRelativeTime(comment.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm text-white/90 break-words leading-snug mt-0.5">
                          <RichText text={comment.body} onNavigate={handleNavigatePath} lightOnDark />
                        </p>
                      </div>
                      {comment.canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(comment.id)}
                          aria-label="Delete comment"
                          className="p-1.5 text-white/45 hover:text-red-400 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={handleSendComment}
                className="p-3 border-t border-white/10 flex items-center gap-2 bg-zinc-950"
              >
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  maxLength={400}
                  placeholder="Write a comment..."
                  className="flex-1 rounded-full bg-white/10 border border-white/20 px-4 py-2 text-sm text-white placeholder:text-white/55 outline-none focus:border-white/50 min-h-[42px]"
                />
                <button
                  type="submit"
                  disabled={commentBusy || !commentText.trim()}
                  className="px-4 h-[42px] rounded-full bg-[#0095f6] text-white text-xs font-semibold hover:bg-[#1aa1ff] disabled:opacity-40 shrink-0"
                >
                  Post
                </button>
              </form>
            </div>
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
