import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent,
} from 'react';
import { buildPublicUrl } from '../lib/appUrl';
import {
  AtSign,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Gem,
  Lock,
  MapPin,
  Maximize2,
  MessageCircle,
  Minimize2,
  MoreVertical,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat2,
  Search,
  Send,
  Share2,
  Star,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { toPlayableAudioUrl } from '../lib/audio';
import { formatRelativeTime } from '../lib/format';
import { registerManagedAudio, registerMediaStopCallback } from '../lib/mediaControl';
import { downloadWatermarkedMedia } from '../lib/watermark';
import { subscribeRealtime } from '../lib/realtime';
import type {
  ChronicleCommentItem,
  ChronicleGroup,
  ChronicleItem,
  ChroniclePoll,
  ChronicleTextOverlay,
  GroupChatSummary,
  PulseRoom,
  UserSummary,
} from '../types';
import { Avatar } from './Avatar';
import { ChronicleActivitySheet } from './ChronicleActivitySheet';
import { MediaFrame } from './MediaFrame';
import { RichText } from './RichText';
import { SocialShareRow } from './SocialShareRow';
import { VerifiedBadge } from './VerifiedBadge';

interface ChronicleViewerProps {
  groups: ChronicleGroup[];
  initialGroupIndex: number;
  initialItemIndex?: number;
  onClose: () => void;
  onNavigateProfile: (username: string) => void;
  onNavigateTag?: (tag: string) => void;
  onUpdateItem?: (userId: number, itemId: number, patch: Partial<ChronicleItem>) => void;
  onDeleteItem?: (userId: number, itemId: number) => void;
  onAddChronicle?: () => void;
  onOpenMessages?: (username: string) => void;
  isHighlightViewer?: boolean;
}

const SLIDE_DURATION_MS = 8000;
const MAX_CHRONICLE_DURATION_MS = 60000;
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
  initialItemIndex = 0,
  onClose,
  onNavigateProfile,
  onNavigateTag,
  onUpdateItem,
  onDeleteItem,
  onAddChronicle,
  onOpenMessages,
  isHighlightViewer = false,
}: ChronicleViewerProps) {
  const { user: authUser } = useAuth();
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [itemIndex, setItemIndex] = useState(() => {
    const maxIdx = Math.max(0, (groups[initialGroupIndex]?.items.length || 1) - 1);
    return Math.max(0, Math.min(initialItemIndex, maxIdx));
  });
  const [progress, setProgress] = useState(0);
  const [manualPaused, setManualPaused] = useState(false);
  const [holdPaused, setHoldPaused] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [videoSpeedOverride, setVideoSpeedOverride] = useState<number | null>(null);
  const [videoElapsedSec, setVideoElapsedSec] = useState(0);

  // Owner dock sheets (Activity / Share on / Send / Mention / More)
  const [activityOpen, setActivityOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [ownerHighlightTitle, setOwnerHighlightTitle] = useState('');
  const [ownerHighlightOpen, setOwnerHighlightOpen] = useState(false);
  const [ownerNoteText, setOwnerNoteText] = useState('');
  const [ownerNoteSaving, setOwnerNoteSaving] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [shareNotice, setShareNotice] = useState('');

  // Friend search state shared by Send & Mention sheets
  const [peopleQuery, setPeopleQuery] = useState('');
  const [peopleResults, setPeopleResults] = useState<UserSummary[]>([]);
  const [shareGroups, setShareGroups] = useState<GroupChatSummary[]>([]);
  const [sharePulseRooms, setSharePulseRooms] = useState<PulseRoom[]>([]);
  const [sentToIds, setSentToIds] = useState<number[]>([]);
  const [sentGroupIds, setSentGroupIds] = useState<number[]>([]);
  const [sentRoomIds, setSentRoomIds] = useState<number[]>([]);
  const [mentionedIds, setMentionedIds] = useState<number[]>([]);
  const [sheetBusyId, setSheetBusyId] = useState<number | null>(null);
  const [sheetGroupBusyId, setSheetGroupBusyId] = useState<number | null>(null);
  const [sheetRoomBusyId, setSheetRoomBusyId] = useState<number | null>(null);
  const [repostSheetOpen, setRepostSheetOpen] = useState(false);
  const [repostCaption, setRepostCaption] = useState('');
  const [repostChronicleBusy, setRepostChronicleBusy] = useState(false);

  const [comments, setComments] = useState<ChronicleCommentItem[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [reactBusy, setReactBusy] = useState(false);
  const [pollBusy, setPollBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [quickSentNotice, setQuickSentNotice] = useState('');
  const [burst, setBurst] = useState<{ key: number; emoji: string } | null>(null);

  const [liveViewerStats, setLiveViewerStats] = useState<
    Record<
      number,
      { count: number; avatars: Array<{ id: number; avatarUrl: string; displayName: string }> }
    >
  >({});

  const [videoDurationMs, setVideoDurationMs] = useState<number | null>(null);
  const [fitOverride, setFitOverride] = useState<'contain' | 'cover' | null>(null);

  const elapsedRef = useRef(0);
  const lastTickRef = useRef(Date.now());
  const commentsScrollRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recordedViewsRef = useRef<Set<number>>(new Set());
  const onUpdateItemRef = useRef(onUpdateItem);
  const touchStartYRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdTriggeredRef = useRef(false);

  useEffect(() => {
    onUpdateItemRef.current = onUpdateItem;
  }, [onUpdateItem]);

  const currentGroup = groups[groupIndex];
  const currentItem = currentGroup?.items[itemIndex];
  const isOwner = Boolean(
    authUser &&
      !isHighlightViewer &&
      !currentGroup?.sharedThread &&
      currentGroup?.user.id === authUser.id
  );
  const anySheetOpen =
    commentsOpen || activityOpen || shareOpen || sendOpen || mentionOpen || moreOpen;
  const isPaused = manualPaused || holdPaused || inputFocused || anySheetOpen;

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
      const nextGroup = groups[groupIndex + 1];
      const firstUnviewed = nextGroup?.items.findIndex((item) => !item.hasViewed) ?? -1;
      setGroupIndex((g) => g + 1);
      setItemIndex(firstUnviewed >= 0 ? firstUnviewed : 0);
    } else {
      onClose();
    }
  }, [currentGroup, groupIndex, groups, itemIndex, onClose]);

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
    setVideoDurationMs(null);
    setVideoSpeedOverride(null);
    setVideoElapsedSec(0);
    setHoldPaused(false);
    setFitOverride(null);
    setComments([]);
    setCommentText('');
    setFeedbackError('');
    setOwnerNoteText(currentItem?.caption || '');
    setSentToIds([]);
    setMentionedIds([]);
  }, [groupIndex, itemIndex, currentItem?.caption]);

  // Record view automatically for non-owner active Chronicles (or ad impression for sponsored Chronicles)
  useEffect(() => {
    if (!currentItem || !currentGroup || isHighlightViewer) return;
    if (currentItem.isSponsored && currentItem.adId) {
      if (recordedViewsRef.current.has(currentItem.id)) return;
      recordedViewsRef.current.add(currentItem.id);
      void apiRequest(`/api/ads/${currentItem.adId}/impression`, { method: 'POST' }).catch(() => {});
      return;
    }
    if (isOwner) return;
    if (recordedViewsRef.current.has(currentItem.id)) return;
    recordedViewsRef.current.add(currentItem.id);
    apiRequest<{ ok: boolean; viewsCount: number }>(`/api/chronicles/${currentItem.id}/view`, {
      method: 'POST',
    })
      .then(() => {
        onUpdateItemRef.current?.(currentGroup.user.id, currentItem.id, { hasViewed: true });
      })
      .catch(() => {});
  }, [currentItem?.id, currentItem?.isSponsored, currentItem?.adId, currentGroup?.user.id, isOwner, isHighlightViewer]);

  // Refresh live viewer count & avatars automatically when the owner views their Chronicle
  useEffect(() => {
    if (!currentItem || !currentGroup || !isOwner) return;
    let cancelled = false;
    const targetId = currentItem.id;
    const ownerUserId = currentGroup.user.id;
    const fetchViewers = () => {
      apiRequest<{
        viewsCount: number;
        viewers: Array<{ id: number; avatarUrl: string; displayName: string; username: string }>;
      }>(`/api/chronicles/${targetId}/viewers`)
        .then((res) => {
          if (cancelled) return;
          const list = res.viewers || [];
          const count = typeof res.viewsCount === 'number' ? res.viewsCount : list.length;
          const avatars = list.slice(0, 3).map((v) => ({
            id: v.id,
            avatarUrl: v.avatarUrl || '',
            displayName: v.displayName || v.username || 'Member',
          }));
          setLiveViewerStats((prev) => ({ ...prev, [targetId]: { count, avatars } }));
          onUpdateItemRef.current?.(ownerUserId, targetId, { viewsCount: count, viewerAvatars: avatars });
        })
        .catch(() => {});
    };
    fetchViewers();
    const unsub = subscribeRealtime<{ chronicleId: number }>('chronicle:viewed', (payload) => {
      if (payload?.chronicleId === targetId) {
        fetchViewers();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [currentItem?.id, currentGroup?.user.id, isOwner]);

  // Load people list when Send or Mention sheet is open
  useEffect(() => {
    if (!sendOpen && !mentionOpen) return;
    if (sendOpen) {
      apiRequest<{ groups: GroupChatSummary[] }>('/api/groups')
        .then((res) =>
          setShareGroups(
            (res.groups || []).filter(
              (g) => !g.onlyAdminsSend || g.myRole === 'owner' || g.myRole === 'admin'
            )
          )
        )
        .catch(() => {});
      apiRequest<{ rooms: PulseRoom[] }>('/api/pulse-rooms')
        .then((res) => setSharePulseRooms((res.rooms || []).filter((r) => r.isCreator)))
        .catch(() => {});
    }
    const timer = window.setTimeout(() => {
      apiRequest<{ users: UserSummary[] }>(
        `/api/users/search?q=${encodeURIComponent(peopleQuery.trim())}`
      )
        .then((res) => setPeopleResults((res.users || []).filter((u) => !u.isSelf)))
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [sendOpen, mentionOpen, peopleQuery]);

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
    const unregisterAudio = registerManagedAudio(audio);
    const unregisterStop = registerMediaStopCallback(() => {
      setManualPaused(true);
    });
    audioRef.current = audio;
    if (!isPaused) {
      void audio.play().catch(() => {});
    }
    return () => {
      unregisterAudio();
      unregisterStop();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [currentItem?.id, currentItem?.audioUrl]);

  const metaForTiming = currentItem?.editorMeta;
  const activeVideoRate = videoSpeedOverride ?? metaForTiming?.playbackRate ?? 1;

  // Sync play/pause & playbackRate state to active audio and video elements
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      if (isPaused) audio.pause();
      else void audio.play().catch(() => {});
    }
    const video = videoRef.current;
    if (video) {
      video.playbackRate = activeVideoRate;
      if (isPaused) video.pause();
      else void video.play().catch(() => {});
    }
  }, [isPaused, currentItem?.id, activeVideoRate]);

  // Compute slide playback duration (supports videos & timed photo Chronicles up to 60 seconds)
  const trimStartSec =
    currentItem?.mediaKind === 'video' && typeof metaForTiming?.trimStartSec === 'number'
      ? Math.max(0, metaForTiming.trimStartSec)
      : 0;
  const trimEndSec =
    currentItem?.mediaKind === 'video' &&
    typeof metaForTiming?.trimEndSec === 'number' &&
    metaForTiming.trimEndSec > trimStartSec
      ? metaForTiming.trimEndSec
      : null;

  const targetDurationMs = (() => {
    if (trimEndSec !== null) {
      return Math.min(MAX_CHRONICLE_DURATION_MS, Math.max(2000, (trimEndSec - trimStartSec) * 1000));
    }
    if (currentItem?.mediaKind === 'video' && videoDurationMs) {
      return Math.min(MAX_CHRONICLE_DURATION_MS, Math.max(2000, videoDurationMs));
    }
    if (typeof metaForTiming?.durationSec === 'number' && metaForTiming.durationSec > 0) {
      return Math.min(MAX_CHRONICLE_DURATION_MS, Math.max(3000, metaForTiming.durationSec * 1000));
    }
    if (currentItem?.mediaKind === 'video') {
      return MAX_CHRONICLE_DURATION_MS;
    }
    return currentItem?.audioUrl ? 15000 : SLIDE_DURATION_MS;
  })();

  // Progress timer that pauses cleanly while typing, viewing comments, or manually paused
  useEffect(() => {
    if (isPaused) return;
    lastTickRef.current = Date.now();
    const timer = window.setInterval(() => {
      const video = currentItem?.mediaKind === 'video' ? videoRef.current : null;
      if (video && Number.isFinite(video.duration) && video.duration > 0) {
        const effectiveStart = trimStartSec;
        const rawSec = Math.max(0, video.currentTime - effectiveStart);
        const effectiveElapsedMs = rawSec * 1000;
        elapsedRef.current = effectiveElapsedMs;
        lastTickRef.current = Date.now();
        setVideoElapsedSec(rawSec);
        const pct = Math.min(100, (effectiveElapsedMs / targetDurationMs) * 100);
        setProgress(pct);
        if (pct >= 100 || (trimEndSec !== null && video.currentTime >= trimEndSec)) {
          window.clearInterval(timer);
          goNext();
        }
        return;
      }

      const now = Date.now();
      elapsedRef.current += now - lastTickRef.current;
      lastTickRef.current = now;
      const pct = Math.min(100, (elapsedRef.current / targetDurationMs) * 100);
      setProgress(pct);
      if (pct >= 100) {
        window.clearInterval(timer);
        goNext();
      }
    }, 60);

    return () => window.clearInterval(timer);
  }, [groupIndex, itemIndex, isPaused, goNext, currentItem?.id, currentItem?.mediaKind, targetDurationMs, trimStartSec, trimEndSec]);

  // Keyboard shortcuts (ignore arrow keys while typing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        if (moreOpen) setMoreOpen(false);
        else if (mentionOpen) setMentionOpen(false);
        else if (sendOpen) setSendOpen(false);
        else if (shareOpen) setShareOpen(false);
        else if (activityOpen) setActivityOpen(false);
        else if (commentsOpen) setCommentsOpen(false);
        else onClose();
        return;
      }
      if (typing || anySheetOpen) return;
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commentsOpen, activityOpen, shareOpen, sendOpen, mentionOpen, moreOpen, anySheetOpen, goNext, goPrev, onClose]);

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

  const handleSaveOwnerNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentGroup || !currentItem || ownerNoteSaving) return;
    setOwnerNoteSaving(true);
    try {
      const res = await apiRequest<{ ok: boolean; caption: string }>(
        `/api/chronicles/${currentItem.id}/quick-note`,
        {
          method: 'POST',
          body: { caption: ownerNoteText.trim() },
        }
      );
      onUpdateItem?.(currentGroup.user.id, currentItem.id, { caption: res.caption });
      setQuickSentNotice(res.caption ? 'Caption updated' : 'Caption cleared');
      window.setTimeout(() => setQuickSentNotice(''), 2000);
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setOwnerNoteSaving(false);
    }
  };

  const handleSendChronicleDm = async (target: UserSummary) => {
    if (!currentItem || sheetBusyId || sentToIds.includes(target.id)) return;
    setSheetBusyId(target.id);
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: target.id,
          sharedChronicleId: currentItem.id,
          body: currentItem.caption
            ? `Shared a Chronicle: "${currentItem.caption.slice(0, 140)}"`
            : `Shared @${currentGroup.user.username}'s Chronicle with you!`,
        },
      });
      setSentToIds((prev) => [...prev, target.id]);
    } catch {
      setFeedbackError('Could not send Chronicle.');
    } finally {
      setSheetBusyId(null);
    }
  };

  const handleSendChronicleToGroup = async (group: GroupChatSummary) => {
    if (!currentItem || !currentGroup || sheetGroupBusyId || sentGroupIds.includes(group.id)) return;
    setSheetGroupBusyId(group.id);
    try {
      const shareUrl = buildPublicUrl(`/?chronicle=${currentItem.id}`);
      const text = currentItem.caption
        ? `Shared @${currentGroup.user.username}'s Chronicle: "${currentItem.caption.slice(0, 140)}"\n${shareUrl}`
        : `Shared @${currentGroup.user.username}'s Chronicle!\n${shareUrl}`;
      const canAttach =
        currentItem.mediaUrl &&
        (currentItem.mediaUrl.startsWith('/uploads/') ||
          currentItem.mediaUrl.startsWith('/api/media/mega/') ||
          /^https?:\/\//i.test(currentItem.mediaUrl));
      await apiRequest(`/api/groups/${group.id}/messages`, {
        method: 'POST',
        body: {
          body: text,
          ...(canAttach && (currentItem.mediaKind === 'image' || currentItem.mediaKind === 'video')
            ? { mediaUrl: currentItem.mediaUrl, mediaKind: currentItem.mediaKind }
            : {}),
        },
      });
      setSentGroupIds((prev) => [...prev, group.id]);
    } catch {
      setFeedbackError('Could not send Chronicle to group.');
    } finally {
      setSheetGroupBusyId(null);
    }
  };

  const handleSendChronicleToPulse = async (room: PulseRoom) => {
    if (!currentItem || !currentGroup || sheetRoomBusyId || sentRoomIds.includes(room.id)) return;
    setSheetRoomBusyId(room.id);
    try {
      const shareUrl = buildPublicUrl(`/?chronicle=${currentItem.id}`);
      const text = currentItem.caption
        ? `Shared @${currentGroup.user.username}'s Chronicle: "${currentItem.caption.slice(0, 140)}"\n${shareUrl}`
        : `Shared @${currentGroup.user.username}'s Chronicle!\n${shareUrl}`;
      await apiRequest(`/api/pulse-rooms/${room.id}/messages`, {
        method: 'POST',
        body: {
          body: text.slice(0, 580),
          mediaUrl: currentItem.mediaUrl || '',
          mediaKind:
            currentItem.mediaKind === 'image' || currentItem.mediaKind === 'video'
              ? currentItem.mediaKind
              : '',
        },
      });
      setSentRoomIds((prev) => [...prev, room.id]);
    } catch {
      setFeedbackError('Could not broadcast Chronicle to Pulse Room.');
    } finally {
      setSheetRoomBusyId(null);
    }
  };

  const handleMentionUser = async (target: UserSummary) => {
    if (!currentItem || sheetBusyId || mentionedIds.includes(target.id)) return;
    setSheetBusyId(target.id);
    try {
      await apiRequest(`/api/chronicles/${currentItem.id}/mention`, {
        method: 'POST',
        body: { userIds: [target.id] },
      });
      setMentionedIds((prev) => [...prev, target.id]);
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setSheetBusyId(null);
    }
  };

  const handleDeleteChronicleItem = async (itemId: number) => {
    if (!currentGroup) return;
    try {
      await apiRequest(`/api/chronicles/${itemId}`, { method: 'DELETE' });
      const remaining = currentGroup.items.filter((i) => i.id !== itemId);
      onDeleteItem?.(currentGroup.user.id, itemId);
      setMoreOpen(false);
      if (remaining.length === 0) {
        setActivityOpen(false);
        onClose();
      } else {
        setItemIndex((idx) => Math.max(0, Math.min(idx, remaining.length - 1)));
      }
    } catch (err) {
      setFeedbackError((err as Error).message);
    }
  };

  const handleCopyChronicleLink = async () => {
    const url = buildPublicUrl(`/profile/${encodeURIComponent(currentGroup.user.username)}`);
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadMedia = () => {
    if (!currentItem || !currentItem.mediaUrl) return;
    setMoreOpen(false);
    setQuickSentNotice(currentItem.mediaKind === 'video' ? 'Preparing watermarked video…' : 'Applying Nanogram watermark…');
    void downloadWatermarkedMedia(
      currentItem.mediaUrl,
      currentItem.mediaKind === 'video' ? 'video' : 'image',
      currentGroup.user.username,
      `nanogram-chronicle-${currentItem.id}`
    ).finally(() => {
      setQuickSentNotice('Watermarked download ready');
      window.setTimeout(() => setQuickSentNotice(''), 2200);
    });
  };

  const handleOwnerAddHighlight = async () => {
    if (!currentItem) return;
    const title = ownerHighlightTitle.trim() || 'Favorites';
    try {
      await apiRequest('/api/highlights', {
        method: 'POST',
        body: { title, chronicleIds: [currentItem.id] },
      });
      setOwnerHighlightTitle('');
      setOwnerHighlightOpen(false);
      setMoreOpen(false);
      setQuickSentNotice(`Added to "${title}" highlight!`);
      window.setTimeout(() => setQuickSentNotice(''), 2200);
    } catch (err) {
      setFeedbackError((err as Error).message);
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null) return;
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    const deltaY = touchStartYRef.current - endY;
    touchStartYRef.current = null;
    if (deltaY > 70) {
      if (isOwner) {
        setActivityOpen(true);
      } else {
        setCommentsOpen(true);
      }
    }
  };

  const startHoldToPause = () => {
    holdTriggeredRef.current = false;
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      holdTriggeredRef.current = true;
      setHoldPaused(true);
    }, 180);
  };

  const endHoldToPause = (_e?: ReactPointerEvent<HTMLDivElement>) => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldPaused(false);
  };

  const handleMediaTap = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (holdTriggeredRef.current) {
      holdTriggeredRef.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    if (relX < 0.28) {
      goPrev();
      return;
    }
    const now = Date.now();
    if (!isOwner && now - lastTapRef.current < 260) {
      lastTapRef.current = 0;
      void handleReact('❤️');
      return;
    }
    lastTapRef.current = now;
    goNext();
  };

  if (!currentGroup || !currentItem) return null;

  const sharePageUrl = buildPublicUrl(`/profile/${encodeURIComponent(currentGroup.user.username)}`);
  const shareText = currentItem.caption
    ? `Check out my Chronicle on Nanogram: "${currentItem.caption}"`
    : `Check out @${currentGroup.user.username}'s Chronicle on Nanogram!`;
  const liveStats = currentItem ? liveViewerStats[currentItem.id] : undefined;
  const ownerViewerAvatars = liveStats?.avatars ?? currentItem.viewerAvatars ?? [];
  const ownerViewsCount = liveStats?.count ?? currentItem.viewsCount ?? 0;

  const breakdown = currentItem.reactionBreakdown ?? [];
  const commentsCount = currentItem.commentsCount ?? 0;
  const meta = currentItem.editorMeta ?? null;
  const applyLiveVisuals = Boolean(meta && !meta.bakedImage);
  const defaultFitMode: 'contain' | 'cover' =
    meta?.userPickedFit && meta?.fitMode === 'cover' ? 'cover' : 'contain';
  const activeFitMode = fitOverride ?? defaultFitMode;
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
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateProfile(currentGroup.user.username);
                  }}
                  aria-label={`Open ${currentGroup.user.displayName}'s profile`}
                >
                  <Avatar src={currentGroup.user.avatarUrl} name={currentGroup.user.displayName} size="sm" />
                </button>
                {isOwner && onAddChronicle && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose();
                      onAddChronicle();
                    }}
                    aria-label="Add another Chronicle"
                    className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-white text-zinc-950 border border-black/50 flex items-center justify-center shadow"
                  >
                    <Plus className="w-2.5 h-2.5" strokeWidth={3} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateProfile(currentGroup.user.username);
                }}
                className="min-w-0 text-left"
              >
                <div className="flex items-center gap-1.5 text-sm font-semibold text-white truncate">
                  <span className="truncate">{isOwner ? currentGroup.user.username : currentGroup.user.displayName}</span>
                  {currentGroup.user.hasBadge && <VerifiedBadge size="xs" />}
                  {isOwner && (
                    <span className="text-xs font-normal text-white/70 font-mono-num shrink-0">
                      {formatRelativeTime(currentItem.createdAt)}
                    </span>
                  )}
                </div>
                {currentItem.isSponsored ? (
                  <div className="text-xs font-semibold text-amber-300 truncate">
                    Sponsored · @{currentGroup.user.username}
                  </div>
                ) : !isOwner ? (
                  <div className="text-xs text-white/75 font-mono-num truncate">
                    @{currentGroup.user.username} · {formatRelativeTime(currentItem.createdAt)}
                  </div>
                ) : null}
                {currentItem.repostedFrom && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose();
                      onNavigateProfile(currentItem.repostedFrom!.username);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 hover:underline truncate"
                  >
                    <Repeat2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">Reposted from @{currentItem.repostedFrom.username}</span>
                    {currentItem.repostedFrom.hasBadge && <VerifiedBadge size="xs" />}
                  </button>
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isOwner && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActivityOpen(true);
                  }}
                  aria-label={`${ownerViewsCount} ${ownerViewsCount === 1 ? 'viewer' : 'viewers'}`}
                  className="h-9 px-2.5 rounded-full bg-white/15 text-white text-xs font-semibold font-mono-num flex items-center gap-1.5 hover:bg-white/25 shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{ownerViewsCount}</span>
                </button>
              )}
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
              {currentItem.mediaKind === 'video' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const speeds = [1, 1.5, 2];
                    const nextIdx = (speeds.indexOf(activeVideoRate) + 1) % speeds.length;
                    setVideoSpeedOverride(speeds[nextIdx]);
                  }}
                  aria-label="Change video playback speed"
                  title="Playback speed"
                  className="h-9 px-2.5 rounded-full bg-white/15 text-white text-[11px] font-mono-num font-bold flex items-center justify-center hover:bg-white/25 shrink-0"
                >
                  {activeVideoRate}x
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFitOverride(activeFitMode === 'contain' ? 'cover' : 'contain');
                }}
                aria-label={activeFitMode === 'contain' ? 'Fill screen' : 'Fit whole media'}
                title={activeFitMode === 'contain' ? 'Fill screen' : 'Fit whole media'}
                className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25 shrink-0"
              >
                {activeFitMode === 'contain' ? (
                  <Maximize2 className="w-4 h-4" />
                ) : (
                  <Minimize2 className="w-4 h-4" />
                )}
              </button>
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
          <div className="flex items-center justify-between gap-2">
            {currentItem.audioTitle && !hasMusicSticker ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur border border-white/15 text-white text-[11px] max-w-[72%]">
                <Music className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {currentItem.audioTitle}
                  {currentItem.audioArtist ? ` — ${currentItem.audioArtist}` : ''}
                </span>
              </div>
            ) : <span />}
            {currentItem.mediaKind === 'video' && (
              <span className="px-2 py-0.5 rounded-full bg-black/45 border border-white/15 text-white/90 text-[10.5px] font-mono-num">
                {`${Math.floor(videoElapsedSec / 60)}:${String(Math.floor(videoElapsedSec % 60)).padStart(2, '0')}`}
                {` / ${Math.floor(targetDurationMs / 60000)}:${String(Math.floor((targetDurationMs / 1000) % 60)).padStart(2, '0')}`}
              </span>
            )}
          </div>
        </div>

        {/* Media Surface + Overlays */}
        <div
          className="flex-1 w-full h-full relative overflow-hidden bg-black select-none"
          onClick={handleMediaTap}
          onPointerDown={startHoldToPause}
          onPointerUp={endHoldToPause}
          onPointerCancel={endHoldToPause}
          onPointerLeave={endHoldToPause}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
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
            {currentItem.isLocked && !isOwner && currentItem.unlockAt && currentItem.unlockAt > Date.now() ? (
              <TimeCapsuleLockedCard
                chronicleId={currentItem.id}
                unlockAt={currentItem.unlockAt}
                teaserCaption={currentItem.teaserCaption || currentItem.caption}
                initialSubscribed={Boolean(currentItem.isUnlockSubscribed)}
              />
            ) : !currentItem.mediaUrl || meta?.isTextOnly || Boolean(meta?.bgColor) ? (
              <div
                className="w-full h-full flex items-center justify-center p-8 select-none"
                style={{
                  background:
                    meta?.bgColor ||
                    'linear-gradient(135deg, #06b6d4 0%, #2563eb 60%, #4f46e5 100%)',
                }}
              >
                <p className="text-white text-2xl sm:text-3xl font-bold tracking-tight text-center leading-snug drop-shadow-lg max-w-sm">
                  {meta?.text || currentItem.caption || ''}
                </p>
              </div>
            ) : (
              <MediaFrame
                src={currentItem.mediaUrl}
                kind={currentItem.mediaKind}
                alt={currentItem.caption || currentGroup.user.displayName}
                className={`w-full h-full ${activeFitMode === 'contain' ? 'object-contain' : 'object-cover'}`}
                autoPlay
                muted={isMuted || Boolean(meta?.muteVideoAudio)}
                loop={trimEndSec !== null || (videoDurationMs !== null && videoDurationMs >= MAX_CHRONICLE_DURATION_MS)}
                controls={false}
                videoRef={videoRef}
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  vid.playbackRate = activeVideoRate;
                  if (trimStartSec > 0 && vid.currentTime < trimStartSec) {
                    try {
                      vid.currentTime = trimStartSec;
                    } catch {
                      // ignore seek error before buffer
                    }
                  }
                  if (Number.isFinite(vid.duration) && vid.duration > 0) {
                    const rawEnd = trimEndSec ?? vid.duration;
                    const clippedMs = Math.min(
                      MAX_CHRONICLE_DURATION_MS,
                      Math.max(2000, (rawEnd - trimStartSec) * 1000)
                    );
                    setVideoDurationMs(clippedMs);
                  }
                }}
                onEnded={() => {
                  if (trimEndSec === null) {
                    goNext();
                  }
                }}
              />
            )}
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

          {/* Freehand drawings for non-baked media (Video Chronicles) */}
          {applyLiveVisuals && meta?.drawings && meta.drawings.length > 0 && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 w-full h-full z-10"
            >
              {meta.drawings.map((stroke, idx) => {
                if (!stroke.points || stroke.points.length < 2) return null;
                const d = stroke.points
                  .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * 100).toFixed(2)} ${(p.y * 100).toFixed(2)}`)
                  .join(' ');
                const widthUnits = Math.max(0.28, (stroke.size / 720) * 100);
                return (
                  <path
                    key={idx}
                    d={d}
                    fill="none"
                    stroke={stroke.kind === 'neon' ? '#ffffff' : stroke.color}
                    strokeOpacity={stroke.kind === 'highlighter' ? 0.42 : 1}
                    strokeWidth={widthUnits}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={
                      stroke.kind === 'neon'
                        ? { filter: `drop-shadow(0 0 2px ${stroke.color}) drop-shadow(0 0 5px ${stroke.color})` }
                        : undefined
                    }
                  />
                );
              })}
            </svg>
          )}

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
              if (holdTriggeredRef.current) {
                holdTriggeredRef.current = false;
                return;
              }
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

        {/* Bottom Controls: Owner Dock (matching Instagram-style screenshot) vs Viewer Dock */}
        {isOwner ? (
          <div
            className="absolute bottom-0 left-0 right-0 z-20 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Subtle inline "Say something..." caption input above dock */}
            <div className="px-4 pb-2.5 pt-10 bg-gradient-to-t from-black/90 via-black/40 to-transparent space-y-1.5">
              {feedbackError && (
                <div className="text-[11px] text-rose-300 px-1">{feedbackError}</div>
              )}
              {quickSentNotice && (
                <div className="text-[11px] text-emerald-300 px-1">{quickSentNotice}</div>
              )}
              <form onSubmit={handleSaveOwnerNote} className="flex items-center gap-2">
                <input
                  type="text"
                  value={ownerNoteText}
                  onChange={(e) => setOwnerNoteText(e.target.value)}
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  maxLength={240}
                  placeholder="Say something..."
                  className="flex-1 bg-transparent text-sm font-medium text-white placeholder:text-white/70 outline-none drop-shadow"
                />
                {ownerNoteText.trim() !== (currentItem.caption || '').trim() && (
                  <button
                    type="submit"
                    disabled={ownerNoteSaving}
                    className="px-2.5 py-1 rounded-full bg-white text-zinc-950 text-[11px] font-bold shrink-0"
                  >
                    {ownerNoteSaving ? '...' : 'Save'}
                  </button>
                )}
              </form>
            </div>

            {/* Sleek Black 5-Action Owner Dock */}
            <div className="bg-black border-t border-white/10 px-2 pt-2.5 pb-3 grid grid-cols-5 gap-1">
              {/* Activity (overlapping viewer avatars!) */}
              <button
                type="button"
                onClick={() => setActivityOpen(true)}
                className="flex flex-col items-center justify-center gap-1 py-1 text-white/90 hover:text-white"
              >
                <div className="h-7 flex items-center justify-center">
                  {ownerViewerAvatars.length > 0 ? (
                    <div className="flex items-center -space-x-2">
                      {ownerViewerAvatars.slice(0, 3).map((v) => (
                        <div
                          key={v.id}
                          className="w-6 h-6 rounded-full ring-2 ring-black overflow-hidden bg-zinc-800"
                        >
                          {v.avatarUrl ? (
                            <img src={v.avatarUrl} alt={v.displayName} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[9px] font-bold text-white/80">
                              {v.displayName.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <Users className="w-6 h-6" />
                  )}
                </div>
                <span className="text-[10.5px] font-medium leading-none font-mono-num">
                  Activity · {ownerViewsCount}
                </span>
              </button>

              {/* Share on... */}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="flex flex-col items-center justify-center gap-1 py-1 text-white/90 hover:text-white"
              >
                <div className="h-7 flex items-center justify-center">
                  <Share2 className="w-5 h-5" />
                </div>
                <span className="text-[10.5px] font-medium leading-none">Share on...</span>
              </button>

              {/* Send via DM */}
              <button
                type="button"
                onClick={() => {
                  setPeopleQuery('');
                  setSendOpen(true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-1 text-white/90 hover:text-white"
              >
                <div className="h-7 flex items-center justify-center">
                  <Send className="w-5 h-5" />
                </div>
                <span className="text-[10.5px] font-medium leading-none">Send</span>
              </button>

              {/* Mention */}
              <button
                type="button"
                onClick={() => {
                  setPeopleQuery('');
                  setMentionOpen(true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-1 text-white/90 hover:text-white"
              >
                <div className="h-7 flex items-center justify-center">
                  <AtSign className="w-5 h-5" />
                </div>
                <span className="text-[10.5px] font-medium leading-none">Mention</span>
              </button>

              {/* More */}
              <button
                type="button"
                onClick={() => {
                  setOwnerHighlightOpen(false);
                  setMoreOpen(true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-1 text-white/90 hover:text-white"
              >
                <div className="h-7 flex items-center justify-center">
                  <MoreVertical className="w-5 h-5" />
                </div>
                <span className="text-[10.5px] font-medium leading-none">More</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className="absolute bottom-0 left-0 right-0 z-20 px-4 pt-12 pb-4 bg-gradient-to-t from-black/95 via-black/70 to-transparent space-y-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            {currentItem.caption && Boolean(!meta?.isTextOnly && currentItem.mediaUrl) && (
              <p className="text-sm text-white leading-snug drop-shadow">
                <RichText text={currentItem.caption} onNavigate={handleNavigatePath} lightOnDark />
              </p>
            )}

            {currentItem.isSponsored && (
              <button
                type="button"
                onClick={() => {
                  if (currentItem.adId) {
                    void apiRequest(`/api/ads/${currentItem.adId}/click`, { method: 'POST' }).catch(() => {});
                  }
                  if (currentItem.adTargetUrl) {
                    const anchor = document.createElement('a');
                    anchor.href = currentItem.adTargetUrl;
                    anchor.target = '_blank';
                    anchor.rel = 'noopener noreferrer';
                    document.body.appendChild(anchor);
                    anchor.click();
                    anchor.remove();
                  } else {
                    onClose();
                    onNavigateProfile(currentGroup.user.username);
                  }
                }}
                className="w-full py-3 px-4 rounded-xl bg-[#0095f6] hover:bg-[#1aa3ff] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg transition-colors"
              >
                <span>{currentItem.adCtaLabel || 'Visit Site'}</span>
                <ExternalLink className="w-4 h-4" />
              </button>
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

            {/* Quick Comment Input + Comments + Send */}
            <div className="flex items-center gap-2">
              <form onSubmit={handleSendComment} className="flex-1 flex items-center gap-1.5 rounded-full bg-white/12 backdrop-blur-md border border-white/25 pl-4 pr-1.5 py-1">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  maxLength={400}
                  placeholder={`Reply to @${currentGroup.user.username}...`}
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

              {!isOwner && !currentItem.isLocked && !currentItem.isSponsored && (
                <button
                  type="button"
                  onClick={() => {
                    setRepostCaption('');
                    setRepostSheetOpen(true);
                  }}
                  aria-label="Repost Chronicle"
                  title="Repost Chronicle to your story"
                  className="w-11 h-11 rounded-full bg-white/12 backdrop-blur-md border border-white/25 text-emerald-300 flex items-center justify-center hover:bg-emerald-500/25 shrink-0"
                >
                  <Repeat2 className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPeopleQuery('');
                  setSendOpen(true);
                }}
                aria-label="Send Chronicle to a friend"
                className="w-11 h-11 rounded-full bg-white/12 backdrop-blur-md border border-white/25 text-white flex items-center justify-center hover:bg-white/20 shrink-0"
              >
                <Share2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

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
        {/* Share on... Sheet */}
        {shareOpen && (
          <div
            className="absolute inset-0 z-40 bg-black/65 backdrop-blur-xs flex flex-col justify-end"
            onClick={() => {
              setShareOpen(false);
              setShareNotice('');
            }}
          >
            <div
              className="bg-zinc-900 border-t border-white/15 rounded-t-3xl p-5 space-y-3 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-white/25 mx-auto" />
              <h3 className="text-center text-sm font-bold">Share Chronicle</h3>
              {shareNotice && (
                <p className="text-xs text-center text-emerald-300 bg-emerald-500/15 border border-emerald-400/25 rounded-xl py-2 px-3">
                  {shareNotice}
                </p>
              )}
              <SocialShareRow
                url={sharePageUrl}
                text={shareText}
                onNotice={(msg) => setShareNotice(msg)}
              />
              <button
                type="button"
                onClick={() => void handleCopyChronicleLink()}
                className="w-full h-11 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center justify-center gap-2"
              >
                {linkCopied ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                {linkCopied ? 'Link copied!' : 'Copy Chronicle link'}
              </button>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator
                      .share({ title: 'Nanogram Chronicle', text: shareText, url: sharePageUrl })
                      .catch(() => {});
                  }}
                  className="w-full h-11 rounded-xl bg-[#4f6ef7] hover:bg-[#5f7cff] text-xs font-semibold"
                >
                  More share options
                </button>
              )}
            </div>
          </div>
        )}

        {/* Send / Mention Sheet */}
        {(sendOpen || mentionOpen) && (
          <div
            className="absolute inset-0 z-40 bg-black/65 backdrop-blur-xs flex flex-col justify-end"
            onClick={() => {
              setSendOpen(false);
              setMentionOpen(false);
            }}
          >
            <div
              className="bg-zinc-900 border-t border-white/15 rounded-t-3xl p-4 space-y-3 text-white max-h-[70%] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-white/25 mx-auto shrink-0" />
              <div className="flex items-center justify-between shrink-0">
                <h3 className="text-sm font-bold">
                  {mentionOpen ? 'Mention friends in Chronicle' : 'Send Chronicle to...'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setSendOpen(false);
                    setMentionOpen(false);
                  }}
                  className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="relative shrink-0">
                <Search className="w-4 h-4 text-white/45 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={peopleQuery}
                  onChange={(e) => setPeopleQuery(e.target.value)}
                  placeholder="Search friends..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-white/10 text-sm outline-none placeholder:text-white/45"
                />
              </div>
              <div className="flex-1 overflow-y-auto space-y-2 min-h-[140px]">
                {sendOpen && !mentionOpen && (shareGroups.length > 0 || sharePulseRooms.length > 0) && (
                  <div className="space-y-1.5 pb-2 border-b border-white/10">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
                      Groups & Pulse Rooms
                    </div>
                    {shareGroups
                      .filter(
                        (g) => !peopleQuery.trim() || g.name.toLowerCase().includes(peopleQuery.trim().toLowerCase())
                      )
                      .slice(0, 8)
                      .map((group) => {
                        const done = sentGroupIds.includes(group.id);
                        return (
                          <div key={`cv-grp-${group.id}`} className="flex items-center justify-between gap-3 py-1">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {group.avatarUrl ? (
                                <img src={group.avatarUrl} alt={group.name} className="w-8 h-8 rounded-xl object-cover shrink-0" />
                              ) : (
                                <span className="w-8 h-8 rounded-xl bg-indigo-500/30 text-indigo-200 flex items-center justify-center shrink-0">
                                  <Users className="w-4 h-4" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">{group.name}</div>
                                <div className="text-[11px] text-white/55 truncate">Group · {group.membersCount} members</div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={done || sheetGroupBusyId === group.id}
                              onClick={() => void handleSendChronicleToGroup(group)}
                              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 ${
                                done ? 'bg-white/10 text-white/70' : 'bg-[#4f6ef7] hover:bg-[#5f7cff] text-white'
                              }`}
                            >
                              {done ? 'Sent' : sheetGroupBusyId === group.id ? '...' : 'Send'}
                            </button>
                          </div>
                        );
                      })}
                    {sharePulseRooms
                      .filter(
                        (r) => !peopleQuery.trim() || r.title.toLowerCase().includes(peopleQuery.trim().toLowerCase())
                      )
                      .slice(0, 6)
                      .map((room) => {
                        const done = sentRoomIds.includes(room.id);
                        return (
                          <div key={`cv-room-${room.id}`} className="flex items-center justify-between gap-3 py-1">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {room.avatarUrl ? (
                                <img src={room.avatarUrl} alt={room.title} className="w-8 h-8 rounded-xl object-cover shrink-0" />
                              ) : (
                                <span
                                  className="w-8 h-8 rounded-xl text-white flex items-center justify-center shrink-0"
                                  style={{ backgroundColor: room.themeColor || '#2563eb' }}
                                >
                                  <Radio className="w-4 h-4" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">{room.title}</div>
                                <div className="text-[11px] text-sky-300/80 truncate">Pulse Room · {room.membersCount} members</div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={done || sheetRoomBusyId === room.id}
                              onClick={() => void handleSendChronicleToPulse(room)}
                              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 ${
                                done ? 'bg-white/10 text-white/70' : 'bg-sky-500 hover:bg-sky-400 text-white'
                              }`}
                            >
                              {done ? 'Posted' : sheetRoomBusyId === room.id ? '...' : 'Post'}
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
                {peopleResults.length === 0 ? (
                  <p className="text-xs text-white/50 text-center py-6">No matching members.</p>
                ) : (
                  peopleResults.slice(0, 15).map((member) => {
                    const done = mentionOpen
                      ? mentionedIds.includes(member.id)
                      : sentToIds.includes(member.id);
                    return (
                      <div key={member.id} className="flex items-center justify-between gap-3 py-1">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={member.avatarUrl} name={member.displayName} size="sm" />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">{member.displayName}</div>
                            <div className="text-xs text-white/55 truncate">@{member.username}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={done || sheetBusyId === member.id}
                          onClick={() =>
                            mentionOpen
                              ? void handleMentionUser(member)
                              : void handleSendChronicleDm(member)
                          }
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 ${
                            done
                              ? 'bg-white/10 text-white/70'
                              : 'bg-[#4f6ef7] hover:bg-[#5f7cff] text-white'
                          }`}
                        >
                          {done
                            ? mentionOpen
                              ? 'Mentioned'
                              : 'Sent'
                            : sheetBusyId === member.id
                              ? '...'
                              : mentionOpen
                                ? 'Mention'
                                : 'Send'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* Owner More Menu */}
        {moreOpen && (
          <div
            className="absolute inset-0 z-40 bg-black/65 backdrop-blur-xs flex flex-col justify-end"
            onClick={() => setMoreOpen(false)}
          >
            <div
              className="bg-zinc-900 border-t border-white/15 rounded-t-3xl p-4 space-y-2 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-white/25 mx-auto mb-1" />
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setActivityOpen(true);
                }}
                className="w-full px-3.5 py-3 rounded-2xl hover:bg-white/10 flex items-center gap-3 text-sm font-medium text-left"
              >
                <Users className="w-5 h-5 text-white/80" />
                <span>Who viewed ({ownerViewsCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setOwnerHighlightOpen((v) => !v)}
                className="w-full px-3.5 py-3 rounded-2xl hover:bg-white/10 flex items-center gap-3 text-sm font-medium text-left"
              >
                <Gem className="w-5 h-5 text-white/80" />
                <span>Add to Highlight</span>
              </button>
              {ownerHighlightOpen && (
                <div className="flex gap-2 px-2 pb-1">
                  <input
                    type="text"
                    value={ownerHighlightTitle}
                    onChange={(e) => setOwnerHighlightTitle(e.target.value)}
                    maxLength={28}
                    placeholder="Highlight title (e.g. Trips)"
                    className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleOwnerAddHighlight()}
                    className="px-3.5 py-2 rounded-xl bg-[#4f6ef7] text-xs font-semibold"
                  >
                    Save
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={handleDownloadMedia}
                className="w-full px-3.5 py-3 rounded-2xl hover:bg-white/10 flex items-center gap-3 text-sm font-medium text-left"
              >
                <Download className="w-5 h-5 text-white/80" />
                <span>Save media</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyChronicleLink()}
                className="w-full px-3.5 py-3 rounded-2xl hover:bg-white/10 flex items-center gap-3 text-sm font-medium text-left"
              >
                <Copy className="w-5 h-5 text-white/80" />
                <span>{linkCopied ? 'Link copied!' : 'Copy link'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteChronicleItem(currentItem.id)}
                className="w-full px-3.5 py-3 rounded-2xl hover:bg-rose-500/20 flex items-center gap-3 text-sm font-semibold text-rose-400 text-left"
              >
                <Trash2 className="w-5 h-5" />
                <span>Delete Chronicle</span>
              </button>
            </div>
          </div>
        )}
        {/* Independent Chronicle Repost Modal */}
        {repostSheetOpen && (
          <div
            className="absolute inset-0 z-40 bg-black/65 backdrop-blur-xs flex flex-col justify-end"
            onClick={() => setRepostSheetOpen(false)}
          >
            <div
              className="bg-zinc-900 border-t border-white/15 rounded-t-3xl p-4 space-y-3 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-white/25 mx-auto" />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Repeat2 className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-bold">Repost Chronicle</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setRepostSheetOpen(false)}
                  className="p-1.5 rounded-full hover:bg-white/10"
                  aria-label="Close repost sheet"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-white/65 leading-relaxed">
                Creates your own independent 24-hour Chronicle copy with{' '}
                <span className="text-emerald-300 font-semibold">
                  Reposted from @{currentItem.repostedFrom?.username || currentGroup.user.username}
                </span>{' '}
                attribution. You can delete it anytime without affecting the original.
              </p>
              <input
                type="text"
                maxLength={200}
                value={repostCaption}
                onChange={(e) => setRepostCaption(e.target.value)}
                placeholder="Add your own caption (optional)..."
                className="w-full h-10 px-3.5 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder:text-white/45 outline-none focus:border-emerald-400"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRepostSheetOpen(false)}
                  className="px-4 h-9 rounded-xl text-xs font-medium text-white/75 hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={repostChronicleBusy}
                  onClick={() => {
                    if (repostChronicleBusy) return;
                    setRepostChronicleBusy(true);
                    setFeedbackError('');
                    void apiRequest<{ ok: boolean }>(`/api/chronicles/${currentItem.id}/repost`, {
                      method: 'POST',
                      body: { caption: repostCaption.trim() },
                    })
                      .then(() => {
                        setRepostSheetOpen(false);
                        setRepostCaption('');
                        setQuickSentNotice('Reposted to your Chronicles!');
                        window.setTimeout(() => setQuickSentNotice(''), 2800);
                      })
                      .catch((err) => {
                        setFeedbackError((err as Error).message || 'Could not repost Chronicle.');
                        setRepostSheetOpen(false);
                      })
                      .finally(() => setRepostChronicleBusy(false));
                  }}
                  className="px-4 h-9 rounded-xl bg-emerald-500 text-white text-xs font-bold hover:bg-emerald-400 disabled:opacity-50"
                >
                  {repostChronicleBusy ? 'Reposting...' : 'Repost to my Chronicle'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Full-Screen Owner Activity / Viewers Sheet (matches Screenshot 2) */}
      {isOwner && activityOpen && (
        <ChronicleActivitySheet
          items={currentGroup.items}
          activeIndex={itemIndex}
          onSelectIndex={(idx) => setItemIndex(idx)}
          onClose={() => setActivityOpen(false)}
          onDeleteChronicle={handleDeleteChronicleItem}
          onNavigateProfile={(uname) => {
            onClose();
            onNavigateProfile(uname);
          }}
          onOpenMessages={
            onOpenMessages
              ? (uname) => {
                  onClose();
                  onOpenMessages(uname);
                }
              : undefined
          }
          onOpenViewerChronicle={(viewerId) => {
            const targetIdx = groups.findIndex(
              (g) => !g.sharedThread && g.user.id === viewerId
            );
            if (targetIdx >= 0) {
              setActivityOpen(false);
              setGroupIndex(targetIdx);
              setItemIndex(0);
            }
          }}
          onSyncViewers={(id, count, avatars) => {
            setLiveViewerStats((prev) => ({ ...prev, [id]: { count, avatars } }));
            onUpdateItemRef.current?.(currentGroup.user.id, id, {
              viewsCount: count,
              viewerAvatars: avatars,
            });
          }}
        />
      )}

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

function TimeCapsuleLockedCard({
  chronicleId,
  unlockAt,
  teaserCaption,
  initialSubscribed,
}: {
  chronicleId: number;
  unlockAt: number;
  teaserCaption?: string;
  initialSubscribed: boolean;
}) {
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, unlockAt - Date.now()));
  const [subscribed, setSubscribed] = useState(initialSubscribed);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => {
      setRemainingMs(Math.max(0, unlockAt - Date.now()));
    }, 1000);
    return () => window.clearInterval(id);
  }, [unlockAt]);

  const totalSec = Math.floor(remainingMs / 1000);
  const hrs = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');

  const handleNotify = async () => {
    setBusy(true);
    try {
      await apiRequest(`/api/chronicles/${chronicleId}/notify-unlock`, { method: 'POST' });
      setSubscribed(true);
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="w-full h-full flex flex-col items-center justify-center p-6 text-center select-none relative overflow-hidden"
      style={{
        background: 'radial-gradient(circle at 50% 35%, rgba(29,99,255,0.42), #0B0D1E 72%)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="w-20 h-20 rounded-3xl flex items-center justify-center mb-5 border"
        style={{
          backgroundColor: 'rgba(19, 23, 51, 0.72)',
          borderColor: 'rgba(0, 212, 255, 0.45)',
          boxShadow: '0 0 36px rgba(0, 212, 255, 0.35)',
        }}
      >
        <Lock className="w-9 h-9 text-[#00D4FF]" />
      </div>

      <span className="text-[11px] font-bold uppercase tracking-widest text-[#00D4FF] mb-1.5">
        Time-Capsule Chronicle
      </span>
      <p className="text-3xl font-extrabold font-mono-num text-white tracking-tight mb-2">
        Unlocks in {hrs}:{mins}:{secs}
      </p>
      {teaserCaption && (
        <p className="text-sm text-white/80 max-w-xs mb-6 leading-relaxed">
          “{teaserCaption}”
        </p>
      )}
      <button
        type="button"
        disabled={busy || subscribed}
        onClick={() => void handleNotify()}
        className="px-5 py-2.5 rounded-full text-sm font-bold inline-flex items-center gap-2 transition-all disabled:opacity-80"
        style={{
          background: subscribed
            ? 'rgba(16, 185, 129, 0.2)'
            : 'linear-gradient(135deg, #1D63FF 0%, #00D4FF 100%)',
          color: subscribed ? '#34D399' : '#FFFFFF',
          border: subscribed ? '1px solid rgba(52,211,153,0.4)' : 'none',
          boxShadow: subscribed ? 'none' : '0 8px 24px rgba(0,212,255,0.28)',
        }}
      >
        {subscribed ? <Check className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
        <span>{subscribed ? 'We’ll Notify You' : busy ? 'Saving…' : 'Notify Me When Unlocked'}</span>
      </button>
    </div>
  );
}

