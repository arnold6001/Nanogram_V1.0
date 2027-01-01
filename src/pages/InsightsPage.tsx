import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  Eye,
  EyeOff,
  Heart,
  Info,
  Layers,
  MessageSquare,
  MessageSquareOff,
  MoreHorizontal,
  Music2,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Repeat2,
  Send,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { downloadWatermarkedMedia } from '../lib/watermark';
import { CommentThreadList } from '../components/CommentThread';
import { GiphyPickerSheet } from '../components/GiphyPickerSheet';
import { MediaFrame } from '../components/MediaFrame';
import { ShareModal } from '../components/ShareModal';
import { SponsoredAdCard } from '../components/SponsoredAdCard';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import { useGlobalSound } from '../lib/mediaSound';
import { subscribeRealtime } from '../lib/realtime';
import type { AdItem, CommentItem, PostItem } from '../types';

interface InsightsPageProps {
  refreshKey: number;
  onNavigate: (path: string) => void;
  onOpenCreate: (mode: 'post' | 'chronicle' | 'insight') => void;
}

const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

export function InsightsPage({ refreshKey, onNavigate, onOpenCreate }: InsightsPageProps) {
  const { user } = useAuth();
  const { preferences, matchesHiddenWords } = usePreferences();
  const [insights, setInsights] = useState<PostItem[]>([]);
  const [insightAds, setInsightAds] = useState<AdItem[]>([]);
  const [insightAdFreq, setInsightAdFreq] = useState(4);
  const [feedTab, setFeedTab] = useState<'all' | 'friends'>('all');
  const [sortMode, setSortMode] = useState<'latest' | 'liked' | 'discussed'>('latest');
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sharePost, setSharePost] = useState<PostItem | null>(null);
  const [commentPost, setCommentPost] = useState<PostItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [commentSticker, setCommentSticker] = useState('');
  const [commentGifUrl, setCommentGifUrl] = useState('');
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ id: number; username: string } | null>(null);
  const [forceExpandParentId, setForceExpandParentId] = useState<number | null>(null);
  const [globalSoundOn, setGlobalSound] = useGlobalSound();
  const [activeInsightId, setActiveInsightId] = useState<number | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const insightVideoRefs = useRef<Record<number, HTMLVideoElement | null>>({});
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const ignoreVolumeChangeIdsRef = useRef<Set<number>>(new Set());

  // "About this Insight" sheet state
  const [aboutInsight, setAboutInsight] = useState<PostItem | null>(null);
  const [aboutAiSummary, setAboutAiSummary] = useState('');
  const [aboutAiAnswer, setAboutAiAnswer] = useState('');
  const [aboutAiQuestion, setAboutAiQuestion] = useState('');
  const [aboutAiLoading, setAboutAiLoading] = useState(false);
  const [playbackDrawerOpen, setPlaybackDrawerOpen] = useState(false);
  const [whySeeingOpen, setWhySeeingOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'hate_or_abuse' | 'impersonation' | 'other'>('spam');
  const [reportNotice, setReportNotice] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [editingInsight, setEditingInsight] = useState<PostItem | null>(null);
  const [editCaptionDraft, setEditCaptionDraft] = useState('');
  const [hiddenToast, setHiddenToast] = useState<{ item: PostItem; timer: number } | null>(null);
  const [actionNotice, setActionNotice] = useState('');
  const [heartPopId, setHeartPopId] = useState<number | null>(null);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const lastTapRef = useRef<{ id: number; time: number }>({ id: 0, time: 0 });
  const viewedInsightIdsRef = useRef<Set<number>>(new Set());

  // Record view whenever activeInsightId comes into view and keep counts live via SSE
  useEffect(() => {
    if (!user || !activeInsightId || viewedInsightIdsRef.current.has(activeInsightId)) return;
    viewedInsightIdsRef.current.add(activeInsightId);
    void apiRequest<{ ok: boolean; viewsCount: number; isViewsPublic: boolean }>(
      `/api/posts/${activeInsightId}/view`,
      { method: 'POST' }
    )
      .then((res) => {
        setInsights((prev) =>
          prev.map((item) =>
            item.id === activeInsightId && (res.isViewsPublic || item.author.id === user.id)
              ? { ...item, viewsCount: res.viewsCount }
              : item
          )
        );
      })
      .catch(() => {});
  }, [activeInsightId, user]);

  useEffect(() => {
    return subscribeRealtime<{ postId: number; viewsCount: number }>('post:viewed', (payload) => {
      if (!payload?.postId || typeof payload.viewsCount !== 'number') return;
      setInsights((prev) =>
        prev.map((item) =>
          item.id === payload.postId ? { ...item, viewsCount: payload.viewsCount } : item
        )
      );
      setAboutInsight((prev) =>
        prev && prev.id === payload.postId ? { ...prev, viewsCount: payload.viewsCount } : prev
      );
    });
  }, []);

  const toggleInsightViewsVisibility = async (item: PostItem) => {
    try {
      const nextPublic = !item.isViewsPublic;
      const res = await apiRequest<{ isViewsPublic: boolean; viewsCount: number }>(
        `/api/posts/${item.id}/views-visibility`,
        { method: 'PATCH', body: { isViewsPublic: nextPublic } }
      );
      setInsights((prev) =>
        prev.map((p) =>
          p.id === item.id ? { ...p, isViewsPublic: res.isViewsPublic, viewsCount: res.viewsCount } : p
        )
      );
      setAboutInsight((prev) =>
        prev && prev.id === item.id
          ? { ...prev, isViewsPublic: res.isViewsPublic, viewsCount: res.viewsCount }
          : prev
      );
    } catch {
      // ignore
    }
  };

  const friendAvatars = useMemo(() => {
    const seen = new Set<number>();
    const list: Array<{ id: number; avatarUrl: string; displayName: string }> = [];
    for (const item of insights) {
      if (item.author.isNantagged && !seen.has(item.author.id)) {
        seen.add(item.author.id);
        list.push({
          id: item.author.id,
          avatarUrl: item.author.avatarUrl,
          displayName: item.author.displayName,
        });
      }
      if (list.length >= 3) break;
    }
    return list;
  }, [insights]);

  const visibleInsights = useMemo(() => {
    let list = feedTab === 'friends' ? insights.filter((i) => i.author.isNantagged || i.author.id === user?.id) : [...insights];
    if (sortMode === 'liked') {
      list = [...list].sort((a, b) => b.likesCount - a.likesCount);
    } else if (sortMode === 'discussed') {
      list = [...list].sort((a, b) => b.commentsCount - a.commentsCount);
    }
    return list;
  }, [insights, feedTab, sortMode, user?.id]);

  // Keep an activeInsightId selected whenever visibleInsights changes
  useEffect(() => {
    if (visibleInsights.length === 0) {
      setActiveInsightId(null);
      return;
    }
    setActiveInsightId((prev) =>
      prev && visibleInsights.some((item) => item.id === prev) ? prev : visibleInsights[0].id
    );
  }, [visibleInsights]);

  // Track which Insight card is currently centered in view
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || visibleInsights.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const sections = Array.from(root.querySelectorAll<HTMLElement>('[data-insight-id]'));
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestId: number | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
            const idAttr = Number(entry.target.getAttribute('data-insight-id'));
            if (Number.isFinite(idAttr) && idAttr > 0) {
              bestRatio = entry.intersectionRatio;
              bestId = idAttr;
            }
          }
        }
        if (bestId !== null && bestRatio >= 0.55) {
          setActiveInsightId(bestId);
        }
      },
      { root, threshold: [0.25, 0.55, 0.8] }
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [visibleInsights]);

  // Play only the active Insight, carry sticky unmuted audio, and apply playback speed
  useEffect(() => {
    for (const item of visibleInsights) {
      const vid = insightVideoRefs.current[item.id];
      if (!vid) continue;
      const isCurrent = item.id === activeInsightId;
      vid.playbackRate = isCurrent ? playbackSpeed : 1;
      ignoreVolumeChangeIdsRef.current.add(item.id);
      vid.muted = !(isCurrent && globalSoundOn);
      window.setTimeout(() => {
        ignoreVolumeChangeIdsRef.current.delete(item.id);
      }, 0);
      if (isCurrent) {
        void vid.play().catch(() => {
          if (!vid.muted) {
            ignoreVolumeChangeIdsRef.current.add(item.id);
            vid.muted = true;
            window.setTimeout(() => {
              ignoreVolumeChangeIdsRef.current.delete(item.id);
            }, 0);
            void vid.play().catch(() => {});
          }
        });
      } else {
        vid.pause();
      }
    }
  }, [activeInsightId, globalSoundOn, playbackSpeed, visibleInsights]);

  const showNotice = (text: string) => {
    setActionNotice(text);
    window.setTimeout(() => setActionNotice(''), 2600);
  };

  const toggleInsightSound = (itemId: number) => {
    const next = !globalSoundOn;
    const vid = insightVideoRefs.current[itemId];
    if (vid) {
      ignoreVolumeChangeIdsRef.current.add(itemId);
      vid.muted = !next;
      if (vid.paused) {
        void vid.play().catch(() => {});
      }
      window.setTimeout(() => {
        ignoreVolumeChangeIdsRef.current.delete(itemId);
      }, 0);
    }
    setActiveInsightId(itemId);
    setGlobalSound(next);
  };

  const handleInsightVolumeChange = (itemId: number, e: SyntheticEvent<HTMLVideoElement>) => {
    if (ignoreVolumeChangeIdsRef.current.has(itemId)) return;
    if (itemId !== activeInsightId) return;
    setGlobalSound(!e.currentTarget.muted);
  };

  const handleRepost = async (item: PostItem) => {
    try {
      const res = await apiRequest<{ isReposted: boolean; repostsCount: number }>(
        `/api/posts/${item.id}/repost`,
        { method: 'POST' }
      );
      setInsights((prev) =>
        prev.map((i) =>
          i.id === item.id ? { ...i, isReposted: res.isReposted, repostsCount: res.repostsCount } : i
        )
      );
    } catch {
      // ignore transient error
    }
  };

  const loadInsights = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    try {
      const [res, adsRes] = await Promise.all([
        apiRequest<{ insights: PostItem[] }>('/api/insights'),
        apiRequest<{ ads: AdItem[]; frequencyEvery: number }>('/api/ads/feed?placement=insight').catch(() => ({ ads: [] as AdItem[], frequencyEvery: 4 })),
      ]);
      setInsights(res.insights);
      setInsightAds(adsRes.ads);
      setInsightAdFreq(Math.max(2, adsRes.frequencyEvery || 4));
    } catch {
      // ignore
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadInsights(false);
  }, [loadInsights, refreshKey]);

  const handleLike = useCallback(async (item: PostItem) => {
    try {
      const res = await apiRequest<{ isLiked: boolean; likesCount: number }>(
        `/api/posts/${item.id}/like`,
        { method: 'POST' }
      );
      setInsights((prev) =>
        prev.map((i) =>
          i.id === item.id ? { ...i, isLiked: res.isLiked, likesCount: res.likesCount } : i
        )
      );
    } catch {
      // ignore
    }
  }, []);

  const cyclePlaybackSpeed = (itemId: number) => {
    const idx = PLAYBACK_SPEEDS.indexOf(playbackSpeed as (typeof PLAYBACK_SPEEDS)[number]);
    const next = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length] ?? 1;
    setPlaybackSpeed(next);
    const vid = insightVideoRefs.current[itemId];
    if (vid) vid.playbackRate = next;
    showNotice(`Playback speed ${next}×`);
  };

  const handleMediaDoubleTap = (item: PostItem) => {
    const now = Date.now();
    if (lastTapRef.current.id === item.id && now - lastTapRef.current.time < 280) {
      lastTapRef.current = { id: 0, time: 0 };
      setHeartPopId(item.id);
      window.setTimeout(() => {
        setHeartPopId((curr) => (curr === item.id ? null : curr));
      }, 650);
      if (!item.isLiked) {
        void handleLike(item);
      }
      return;
    }
    lastTapRef.current = { id: item.id, time: now };
  };

  // Keyboard navigation & quick controls for desktop/tablet viewing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (aboutInsight || commentPost || editingInsight || sharePost) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (visibleInsights.length === 0) return;
      const currentIdx = Math.max(
        0,
        visibleInsights.findIndex((item) => item.id === activeInsightId)
      );
      const activeItem = visibleInsights[currentIdx];

      if (e.key === 'ArrowDown' || e.key === 'j') {
        const nextItem = visibleInsights[Math.min(visibleInsights.length - 1, currentIdx + 1)];
        if (nextItem && nextItem.id !== activeInsightId) {
          e.preventDefault();
          const el = scrollContainerRef.current?.querySelector<HTMLElement>(`[data-insight-id="${nextItem.id}"]`);
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        const prevItem = visibleInsights[Math.max(0, currentIdx - 1)];
        if (prevItem && prevItem.id !== activeInsightId) {
          e.preventDefault();
          const el = scrollContainerRef.current?.querySelector<HTMLElement>(`[data-insight-id="${prevItem.id}"]`);
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } else if ((e.key === 'm' || e.key === 'M') && activeItem) {
        e.preventDefault();
        const next = !globalSoundOn;
        setGlobalSound(next);
      } else if ((e.key === 'l' || e.key === 'L') && activeItem) {
        e.preventDefault();
        void handleLike(activeItem);
      } else if (e.key === ' ' && activeItem?.mediaKind === 'video') {
        const vid = insightVideoRefs.current[activeItem.id];
        if (vid) {
          e.preventDefault();
          if (vid.paused) void vid.play().catch(() => {});
          else vid.pause();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aboutInsight, activeInsightId, commentPost, editingInsight, globalSoundOn, handleLike, setGlobalSound, sharePost, visibleInsights]);

  const handleNantag = async (item: PostItem) => {
    if (item.author.id === user?.id) return;
    try {
      const res = await apiRequest<{ isNantagged: boolean; followStatus: 'none' | 'pending' | 'following' }>(
        `/api/nantag/${item.author.id}`,
        { method: 'POST' }
      );
      setInsights((prev) =>
        prev.map((i) =>
          i.author.id === item.author.id
            ? { ...i, author: { ...i.author, isNantagged: res.isNantagged, followStatus: res.followStatus } }
            : i
        )
      );
    } catch {
      // ignore
    }
  };

  const toggleSave = async (item: PostItem) => {
    try {
      const res = await apiRequest<{ isSaved: boolean }>(`/api/posts/${item.id}/save`, {
        method: 'POST',
        body: { saved: !item.isSaved },
      });
      setInsights((prev) => prev.map((post) => (post.id === item.id ? { ...post, isSaved: res.isSaved } : post)));
      if (!res.isSaved) {
        void apiRequest(`/api/saved-collections/${item.id}`, { method: 'DELETE' }).catch(() => {});
      }
    } catch {
      return;
    }
  };

  const handleFeedback = async (item: PostItem, targetStatus: 'interested' | 'not_interested') => {
    const nextStatus =
      targetStatus === 'interested' && item.feedbackStatus === 'interested' ? 'clear' : targetStatus;
    try {
      const res = await apiRequest<{ feedbackStatus: 'interested' | 'not_interested' | null }>(
        `/api/posts/${item.id}/feedback`,
        {
          method: 'POST',
          body: { status: nextStatus },
        }
      );

      if (res.feedbackStatus === 'not_interested') {
        if (aboutInsight?.id === item.id) setAboutInsight(null);
        setInsights((prev) => prev.filter((p) => p.id !== item.id));
        if (hiddenToast) window.clearTimeout(hiddenToast.timer);
        const timer = window.setTimeout(() => setHiddenToast(null), 4500);
        setHiddenToast({ item, timer });
      } else {
        setInsights((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, feedbackStatus: res.feedbackStatus } : p))
        );
        if (aboutInsight?.id === item.id) {
          setAboutInsight((prev) => (prev ? { ...prev, feedbackStatus: res.feedbackStatus } : prev));
        }
        if (res.feedbackStatus === 'interested') {
          showNotice('Got it — showing more Insights like this');
        }
      }
    } catch {
      showNotice('Could not save preference right now.');
    }
  };

  const undoNotInterested = async () => {
    if (!hiddenToast) return;
    const restored = hiddenToast.item;
    window.clearTimeout(hiddenToast.timer);
    setHiddenToast(null);
    setInsights((prev) => [restored, ...prev.filter((p) => p.id !== restored.id)]);
    try {
      await apiRequest(`/api/posts/${restored.id}/feedback`, {
        method: 'POST',
        body: { status: 'clear' },
      });
    } catch {
      // ignore
    }
  };

  const openAboutSheet = (item: PostItem) => {
    setAboutInsight(item);
    setAboutAiSummary('');
    setAboutAiAnswer('');
    setAboutAiQuestion('');
    setAboutAiLoading(true);
    setPlaybackDrawerOpen(false);
    setWhySeeingOpen(false);
    setReportOpen(false);
    setReportNotice('');
    setConfirmDeleteId(null);
    setCopiedCaption(false);

    void apiRequest<{ summary: string; answer: string }>('/api/ai/insight-ask', {
      method: 'POST',
      body: { postId: item.id, question: '' },
    })
      .then((res) => {
        setAboutAiSummary(res.summary);
      })
      .catch(() => {
        setAboutAiSummary(
          item.caption
            ? `Shared by @${item.author.username}: "${item.caption.slice(0, 120)}${item.caption.length > 120 ? '…' : ''}"`
            : `An Insight shared by ${item.author.displayName} (@${item.author.username}) on Nanogram.`
        );
      })
      .finally(() => setAboutAiLoading(false));
  };

  const runAboutAiPrompt = async (questionText: string) => {
    const q = questionText.trim();
    if (!aboutInsight || !q || aboutAiLoading) return;
    setAboutAiLoading(true);
    try {
      const res = await apiRequest<{ summary: string; answer: string }>('/api/ai/insight-ask', {
        method: 'POST',
        body: { postId: aboutInsight.id, question: q },
      });
      setAboutAiAnswer(res.answer);
      setAboutAiQuestion('');
    } catch {
      setAboutAiAnswer('Nano AI could not analyze that question right now.');
    } finally {
      setAboutAiLoading(false);
    }
  };

  const askAboutInsight = async (e: FormEvent) => {
    e.preventDefault();
    await runAboutAiPrompt(aboutAiQuestion);
  };

  const submitEditCaption = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingInsight || editCaptionDraft.length > 600) return;
    try {
      const res = await apiRequest<{ caption: string }>(`/api/posts/${editingInsight.id}`, {
        method: 'PATCH',
        body: { caption: editCaptionDraft },
      });
      setInsights((prev) =>
        prev.map((post) => (post.id === editingInsight.id ? { ...post, caption: res.caption } : post))
      );
      if (aboutInsight?.id === editingInsight.id) {
        setAboutInsight((prev) => (prev ? { ...prev, caption: res.caption } : prev));
      }
      setEditingInsight(null);
    } catch {
      return;
    }
  };

  const toggleCommentsDisabled = async (item: PostItem) => {
    try {
      const nextDisabled = !item.commentsDisabled;
      await apiRequest(`/api/posts/${item.id}/settings`, {
        method: 'PATCH',
        body: { commentsDisabled: nextDisabled },
      });
      setInsights((prev) =>
        prev.map((post) => (post.id === item.id ? { ...post, commentsDisabled: nextDisabled } : post))
      );
      setAboutInsight((prev) => (prev && prev.id === item.id ? { ...prev, commentsDisabled: nextDisabled } : prev));
      showNotice(nextDisabled ? 'Commenting turned off' : 'Commenting turned back on');
    } catch {
      showNotice('Could not update commenting setting.');
    }
  };

  const deleteInsight = async (item: PostItem) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      await apiRequest(`/api/posts/${item.id}`, { method: 'DELETE' });
      setInsights((prev) => prev.filter((post) => post.id !== item.id));
      if (aboutInsight?.id === item.id) setAboutInsight(null);
    } catch {
      return;
    }
  };

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!aboutInsight) return;
    try {
      await apiRequest(`/api/users/${aboutInsight.author.id}/report`, {
        method: 'POST',
        body: { reason: reportReason },
      });
      setReportNotice('Report submitted to Nanogram moderation.');
      setReportOpen(false);
    } catch (err) {
      setReportNotice((err as Error).message || 'Could not submit report.');
    }
  };

  const openComments = async (item: PostItem) => {
    if (item.commentsDisabled) {
      showNotice('Commenting is turned off for this Insight');
      return;
    }
    setCommentPost(item);
    setComments([]);
    setReplyingTo(null);
    setForceExpandParentId(null);
    setLoadingComments(true);
    try {
      const res = await apiRequest<{ comments: CommentItem[] }>(`/api/posts/${item.id}/comments`);
      setComments(res.comments);
    } catch {
      // ignore
    } finally {
      setLoadingComments(false);
    }
  };

  const submitComment = async (
    e: FormEvent,
    stickerOverride?: string,
    mediaUrlOverride?: string
  ) => {
    e.preventDefault();
    const trimmed = commentBody.trim();
    const stickerToSend = (stickerOverride ?? commentSticker).trim();
    const gifUrlToSend = (mediaUrlOverride ?? commentGifUrl).trim();
    if (!commentPost || (!trimmed && !stickerToSend && !gifUrlToSend)) return;
    const parentId = replyingTo?.id ?? null;
    try {
      const payload: {
        body: string;
        parentCommentId?: number;
        sticker?: string;
        mediaUrl?: string;
      } = { body: trimmed };
      if (parentId) payload.parentCommentId = parentId;
      if (stickerToSend) payload.sticker = stickerToSend;
      if (gifUrlToSend) payload.mediaUrl = gifUrlToSend;

      const res = await apiRequest<{ comment: CommentItem; commentsCount: number }>(
        `/api/posts/${commentPost.id}/comments`,
        {
          method: 'POST',
          body: payload,
        }
      );
      setComments((prev) => [...prev, res.comment]);
      if (parentId) setForceExpandParentId(parentId);
      setCommentBody('');
      setCommentSticker('');
      setCommentGifUrl('');
      setStickerPickerOpen(false);
      setGifPickerOpen(false);
      setReplyingTo(null);
      setInsights((prev) =>
        prev.map((i) =>
          i.id === commentPost.id ? { ...i, commentsCount: res.commentsCount } : i
        )
      );
    } catch {
      // ignore
    }
  };

  if (loading) {
    return (
      <div className="h-[calc(100vh-110px)] lg:h-screen flex items-center justify-center">
        <p className="text-sm ng-muted">Loading Insights...</p>
      </div>
    );
  }

  if (insights.length === 0) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-6">
        <div className="ng-surface border rounded-3xl p-10 text-center space-y-3 max-w-sm">
          <Clapperboard className="w-9 h-9 mx-auto ng-muted" />
          <h1 className="font-display text-xl font-bold">No Insights yet</h1>
          <p className="text-sm ng-muted">
            Upload a short vertical video or frame to start the Insights stream.
          </p>
          <button
            type="button"
            onClick={() => onOpenCreate('insight')}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px]"
          >
            Upload Insight
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-[calc(100vh-110px)] lg:h-screen flex flex-col">
      {/* Top Overlay Navigation Bar: + Create | Insights | Friends | Filter */}
      <div className="absolute top-0 inset-x-0 z-20 px-4 py-3 flex items-center justify-between bg-gradient-to-b from-black/75 via-black/35 to-transparent text-white pointer-events-none">
        <button
          type="button"
          onClick={() => onOpenCreate('insight')}
          aria-label="Create Insight"
          className="pointer-events-auto w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/15 shrink-0"
        >
          <Plus className="w-6 h-6" strokeWidth={2.2} />
        </button>

        <div className="pointer-events-auto flex items-center gap-5">
          <button
            type="button"
            onClick={() => setFeedTab('all')}
            className={`text-lg font-display font-bold tracking-tight transition-opacity ${
              feedTab === 'all' ? 'opacity-100' : 'opacity-55 hover:opacity-80'
            }`}
          >
            Insights
          </button>
          <button
            type="button"
            onClick={() => setFeedTab('friends')}
            className={`text-lg font-display font-bold tracking-tight inline-flex items-center gap-1.5 transition-opacity ${
              feedTab === 'friends' ? 'opacity-100' : 'opacity-55 hover:opacity-80'
            }`}
          >
            <span>Friends</span>
            {friendAvatars.length > 0 && (
              <span className="flex -space-x-2">
                {friendAvatars.map((f) => (
                  <span key={f.id} className="w-5 h-5 rounded-full ring-1 ring-black overflow-hidden inline-flex">
                    <Avatar src={f.avatarUrl} name={f.displayName} size="xs" />
                  </span>
                ))}
              </span>
            )}
          </button>
        </div>

        <div className="pointer-events-auto relative flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadInsights(true)}
            disabled={refreshing}
            aria-label="Refresh Insights"
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/15 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setSortMenuOpen((v) => !v)}
            aria-label="Sort Insights"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/15"
          >
            <SlidersHorizontal className="w-5 h-5" />
          </button>
          {sortMenuOpen && (
            <div className="absolute right-0 top-11 w-44 rounded-2xl bg-zinc-900 border border-white/15 p-1.5 shadow-2xl space-y-0.5">
              {[
                { id: 'latest' as const, label: 'Latest first' },
                { id: 'liked' as const, label: 'Most liked' },
                { id: 'discussed' as const, label: 'Most discussed' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSortMode(opt.id);
                    setSortMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold ${
                    sortMode === opt.id ? 'bg-[#4f6df5] text-white' : 'text-white/80 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Transient toast for Not Interested undo & feedback */}
      {(hiddenToast || actionNotice) && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2 rounded-full bg-zinc-900/95 border border-white/15 text-white text-xs font-semibold shadow-xl">
          <span>{hiddenToast ? 'Insight hidden from your feed' : actionNotice}</span>
          {hiddenToast && (
            <button
              type="button"
              onClick={() => void undoNotInterested()}
              className="text-[#5b9bff] hover:underline font-bold"
            >
              Undo
            </button>
          )}
        </div>
      )}

      {visibleInsights.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="ng-surface border ng-border rounded-3xl p-8 text-center space-y-3 max-w-xs">
            <Clapperboard className="w-8 h-8 mx-auto ng-muted" />
            <p className="text-sm font-semibold">No Friends Insights yet</p>
            <p className="text-xs ng-muted">Nantag more members to see their clips here.</p>
            <button
              type="button"
              onClick={() => setFeedTab('all')}
              className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary min-h-[38px]"
            >
              Show all Insights
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="h-full overflow-y-auto snap-y snap-mandatory no-scrollbar flex flex-col items-center py-0 lg:py-6 gap-0 lg:gap-6"
        >
          {visibleInsights.map((item, idx) => {
            const isCurrent = item.id === activeInsightId;
            const isUnmuted = isCurrent && globalSoundOn;
            const friendHighlight = item.friendActivity?.[0];
            const showAdAfter =
              insightAds.length > 0 && (idx + 1) % insightAdFreq === 0;
            const insightAd = showAdAfter
              ? insightAds[Math.floor(idx / insightAdFreq) % insightAds.length]
              : null;
            return (
              <div key={item.id} className="contents">
              <section
                data-insight-id={item.id}
                className="snap-center shrink-0 w-full h-[calc(100vh-110px)] lg:w-[420px] lg:h-[calc(100vh-48px)] lg:max-h-[820px] lg:rounded-3xl overflow-hidden relative bg-black border-0 lg:border ng-border"
              >
                <div
                  onClick={() => handleMediaDoubleTap(item)}
                  className={item.mediaKind === 'video' ? 'w-full h-full pt-12 pb-14 flex items-center justify-center bg-black relative select-none' : 'w-full h-full bg-black relative select-none'}
                >
                  <MediaFrame
                    src={item.mediaUrl}
                    kind={item.mediaKind}
                    alt={item.caption || item.author.displayName}
                    className="w-full h-full object-contain bg-black"
                    autoPlay={isCurrent}
                    muted={!isUnmuted}
                    loop
                    controls={item.mediaKind === 'video'}
                    videoRef={
                      item.mediaKind === 'video'
                        ? (el) => {
                            insightVideoRefs.current[item.id] = el;
                          }
                        : undefined
                    }
                    onVolumeChange={
                      item.mediaKind === 'video'
                        ? (e) => handleInsightVolumeChange(item.id, e)
                        : undefined
                    }
                  />
                  {heartPopId === item.id && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
                      <Heart
                        className="w-20 h-20 text-[#ff453a] fill-[#ff453a] drop-shadow-2xl animate-ping"
                        style={{ animationDuration: '550ms', animationIterationCount: 1 }}
                      />
                    </div>
                  )}
                </div>

                {item.mediaKind === 'video' && (
                  <div className="absolute top-16 right-4 z-10 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => cyclePlaybackSpeed(item.id)}
                      aria-label={`Change playback speed (${playbackSpeed}x)`}
                      className={`h-9 px-2.5 rounded-full text-xs font-bold backdrop-blur-sm transition-colors ${
                        playbackSpeed !== 1
                          ? 'bg-[#4f6df5]/85 text-white'
                          : 'bg-black/55 text-white/90 hover:bg-black/75'
                      }`}
                    >
                      {playbackSpeed}×
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleInsightSound(item.id)}
                      aria-label={globalSoundOn ? 'Mute Insight' : 'Unmute Insight'}
                      aria-pressed={globalSoundOn}
                      className="min-w-[40px] min-h-[40px] rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm"
                    >
                      {globalSoundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                    </button>
                  </div>
                )}

                {/* Bottom Scrim + Friend Activity Bubble + Author + Caption + Not Interested / Interested Strip */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4 pr-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent text-white space-y-2">
                  {/* Friend Reaction Bubble Pill */}
                  {friendHighlight && (
                    <button
                      type="button"
                      onClick={() =>
                        friendHighlight.kind === 'comment' && !item.commentsDisabled
                          ? void openComments(item)
                          : onNavigate(`/profile/${friendHighlight.username}`)
                      }
                      className="pointer-events-auto inline-flex items-center gap-2 max-w-full group"
                    >
                      <span className="rounded-full ring-2 ring-white/25 overflow-hidden shrink-0">
                        <Avatar src={friendHighlight.avatarUrl} name={friendHighlight.displayName} size="xs" />
                      </span>
                      <span className="px-3 py-1 rounded-2xl rounded-bl-xs bg-zinc-900/85 border border-white/15 backdrop-blur-md text-xs font-medium text-white truncate max-w-[220px] shadow-md group-hover:bg-zinc-800">
                        {friendHighlight.text}
                      </span>
                    </button>
                  )}

                  <div className="flex items-center gap-2.5 pointer-events-auto">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/profile/${item.author.username}`)}
                      className="flex items-center gap-2.5 min-w-0 text-left"
                    >
                      <Avatar src={item.author.avatarUrl} name={item.author.displayName} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 text-sm font-semibold">
                          <span className="truncate">@{item.author.username}</span>
                          {item.author.hasBadge && <VerifiedBadge size="xs" />}
                        </div>
                        <div className="text-[11px] text-white/75 flex items-center gap-1.5 truncate">
                          {item.audioTitle ? (
                            <>
                              <Music2 className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {item.audioArtist ? `${item.audioArtist} · ${item.audioTitle}` : item.audioTitle}
                              </span>
                            </>
                          ) : (
                            <span className="font-mono-num">{formatRelativeTime(item.createdAt)}</span>
                          )}
                        </div>
                      </div>
                    </button>

                    {user?.id !== item.author.id && (
                      <button
                        type="button"
                        onClick={() => handleNantag(item)}
                        className="ml-1 px-3 py-1 rounded-lg text-xs font-semibold border border-white/40 bg-white/15 backdrop-blur-xs hover:bg-white/25 whitespace-nowrap shrink-0"
                      >
                        {item.author.followStatus === 'pending'
                          ? 'Requested'
                          : item.author.isNantagged
                            ? 'Nantagged'
                            : 'Nantag'}
                      </button>
                    )}
                  </div>

                  {item.repostedFrom && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/profile/${encodeURIComponent(item.repostedFrom!.username)}`)}
                      className="mb-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-sm border border-emerald-400/35 text-[11px] font-semibold text-emerald-300 hover:bg-black/65"
                    >
                      <Repeat2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Reposted from @{item.repostedFrom.username}</span>
                      {item.repostedFrom.hasBadge && <VerifiedBadge size="xs" />}
                    </button>
                  )}

                  {item.caption && (
                    <p className="text-sm leading-snug text-white/95 line-clamp-2">{item.caption}</p>
                  )}
                </div>

                {/* Right Vertical Engagement Rail */}
                <div className="absolute right-3 bottom-5 flex flex-col items-center gap-4 text-white">
                  <button
                    type="button"
                    onClick={() => handleLike(item)}
                    className="flex flex-col items-center gap-0.5 min-w-[44px] min-h-[40px] justify-center"
                    aria-label="Like Insight"
                  >
                    <Heart
                      className="w-7 h-7 drop-shadow"
                      fill={item.isLiked ? '#ff453a' : 'none'}
                      stroke={item.isLiked ? '#ff453a' : 'currentColor'}
                    />
                    {!preferences.hideLikeCounts && !item.hideLikes && (
                      <span className="text-[11px] font-mono-num">{formatCount(item.likesCount)}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void openComments(item)}
                    className={`flex flex-col items-center gap-0.5 min-w-[44px] min-h-[40px] justify-center ${
                      item.commentsDisabled ? 'opacity-50' : ''
                    }`}
                    aria-label={item.commentsDisabled ? 'Comments turned off' : 'Comments'}
                  >
                    {item.commentsDisabled ? (
                      <MessageSquareOff className="w-7 h-7 drop-shadow" />
                    ) : (
                      <MessageSquare className="w-7 h-7 drop-shadow" />
                    )}
                    <span className="text-[11px] font-mono-num">{formatCount(item.commentsCount)}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleRepost(item)}
                    className="flex flex-col items-center gap-0.5 min-w-[44px] min-h-[40px] justify-center"
                    aria-label={item.isReposted ? 'Undo Repost' : 'Repost Insight'}
                    style={{ color: item.isReposted ? '#22c55e' : '#ffffff' }}
                  >
                    <Repeat2 className="w-7 h-7 drop-shadow" />
                    <span className="text-[11px] font-mono-num">{formatCount(item.repostsCount || 0)}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSharePost(item)}
                    className="flex flex-col items-center gap-0.5 min-w-[44px] min-h-[40px] justify-center"
                    aria-label="Share Insight"
                  >
                    <Send className="w-7 h-7 drop-shadow" />
                    {!item.hideShares && (
                      <span className="text-[11px] font-mono-num">{formatCount(item.sharesCount)}</span>
                    )}
                  </button>

                  {(user?.id === item.author.id || item.isViewsPublic) && (
                    <div
                      className="flex flex-col items-center gap-0.5 min-w-[44px] min-h-[36px] justify-center"
                      title={
                        user?.id === item.author.id
                          ? item.isViewsPublic
                            ? 'Public view count'
                            : 'Private view count (only you)'
                          : 'Total views'
                      }
                    >
                      {item.isViewsPublic || user?.id !== item.author.id ? (
                        <Eye className="w-6 h-6 drop-shadow" />
                      ) : (
                        <EyeOff className="w-6 h-6 drop-shadow" />
                      )}
                      <span className="text-[11px] font-mono-num">{formatCount(item.viewsCount || 0)}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleSave(item)}
                    aria-label={item.isSaved ? 'Unsave Insight' : 'Save Insight'}
                    className="flex flex-col items-center gap-0.5 min-w-[44px] min-h-[40px] justify-center"
                  >
                    <Bookmark className="w-6 h-6 drop-shadow" fill={item.isSaved ? 'currentColor' : 'none'} />
                  </button>

                  <button
                    type="button"
                    onClick={() => openAboutSheet(item)}
                    aria-label="About this Insight"
                    className="min-w-[44px] min-h-[38px] flex items-center justify-center"
                  >
                    <MoreHorizontal className="w-7 h-7 drop-shadow" />
                  </button>
                </div>
              </section>
              {insightAd && (
                <div className="snap-center shrink-0 w-full h-[calc(100vh-110px)] lg:w-[420px] lg:h-[calc(100vh-48px)] lg:max-h-[820px] lg:rounded-3xl overflow-hidden relative bg-black border-0 lg:border ng-border">
                  <SponsoredAdCard ad={insightAd} variant="insight" onNavigate={onNavigate} />
                </div>
              )}
              </div>
            );
          })}
        </div>
      )}

      {/* "About this Insight" Nanogram Bottom Sheet */}
      {aboutInsight && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setAboutInsight(null)}
        >
          <div
            className="w-full sm:max-w-md bg-zinc-950 text-white border border-white/10 rounded-t-3xl sm:rounded-3xl p-5 pt-3 space-y-4 max-h-[88vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-white/25 mx-auto" />
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold tracking-tight">About this Insight</h2>
              <button
                type="button"
                onClick={() => setAboutInsight(null)}
                aria-label="Close About this Insight"
                className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-white/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Nano AI Insight Summary & Interactive Ask Box */}
            <div className="space-y-3 pb-3 border-b border-white/10">
              <p className="text-sm leading-relaxed text-white/90">
                {aboutAiLoading && !aboutAiSummary ? 'Analyzing Insight context…' : aboutAiSummary}
              </p>
              {aboutAiAnswer && (
                <div className="p-3 rounded-2xl bg-white/5 border border-white/10 text-xs leading-relaxed text-white/90">
                  <span className="font-semibold text-[#5b9bff] block mb-1">Nano AI</span>
                  {aboutAiAnswer}
                </div>
              )}
              <form onSubmit={askAboutInsight} className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2.5 px-3.5 py-2.5 rounded-full bg-white/8 border border-white/10 focus-within:border-[#5b9bff]/60">
                  <Sparkles className="w-4 h-4 shrink-0 text-[#8b5cf6]" />
                  <input
                    type="text"
                    value={aboutAiQuestion}
                    onChange={(e) => setAboutAiQuestion(e.target.value)}
                    placeholder="Ask Nano AI..."
                    maxLength={240}
                    className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-white/50 outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!aboutAiQuestion.trim() || aboutAiLoading}
                  aria-label="Ask Nano AI"
                  className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40 flex items-center justify-center shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
              <div className="flex flex-wrap gap-1.5">
                {['Summarize vibe', 'Top hashtags', 'Audio details', 'Remix idea'].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={aboutAiLoading}
                    onClick={() => void runAboutAiPrompt(chip)}
                    className="px-2.5 py-1 rounded-full bg-white/8 hover:bg-white/15 border border-white/10 text-[11px] font-medium text-white/85 disabled:opacity-40 transition-colors"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>

            {/* Audio Track Row */}
            {(aboutInsight.audioTitle || aboutInsight.audioUrl) && (
              <div className="flex items-center gap-3 py-1">
                {aboutInsight.audioCoverUrl ? (
                  <img
                    src={aboutInsight.audioCoverUrl}
                    alt={aboutInsight.audioTitle || 'Audio cover'}
                    className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-500 to-pink-500 flex items-center justify-center shrink-0">
                    <Music2 className="w-5 h-5 text-white" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">
                    {aboutInsight.audioTitle || 'Original audio'}
                    {aboutInsight.audioArtist ? ` · ${aboutInsight.audioArtist}` : ''}
                  </div>
                  <div className="text-xs text-white/60">Audio</div>
                </div>
              </div>
            )}

            {/* Remix, Reference, Playback */}
            <div className="space-y-1 pb-3 border-b border-white/10">
              <button
                type="button"
                onClick={() => {
                  if (aboutInsight.allowReuse === false) {
                    showNotice('Creator disabled remixing for this Insight');
                    return;
                  }
                  setAboutInsight(null);
                  onOpenCreate('insight');
                }}
                className={`w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors ${
                  aboutInsight.allowReuse === false ? 'opacity-50' : ''
                }`}
              >
                <Repeat2 className="w-5 h-5 shrink-0" />
                <span className="text-[15px] font-medium">Remix and sequence</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (aboutInsight.allowReuse === false) {
                    showNotice('Creator disabled reuse for this Insight');
                    return;
                  }
                  setAboutInsight(null);
                  onOpenCreate('insight');
                }}
                className={`w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors ${
                  aboutInsight.allowReuse === false ? 'opacity-50' : ''
                }`}
              >
                <Layers className="w-5 h-5 shrink-0" />
                <span className="text-[15px] font-medium">Use as reference</span>
              </button>

              <button
                type="button"
                onClick={() => setPlaybackDrawerOpen((v) => !v)}
                className="w-full py-2.5 px-2 rounded-xl flex items-center justify-between gap-3.5 text-left hover:bg-white/8 transition-colors"
              >
                <span className="flex items-center gap-3.5">
                  <PlayCircle className="w-5 h-5 shrink-0" />
                  <span className="text-[15px] font-medium">Playback</span>
                </span>
                <span className="text-xs font-mono-num text-white/60">{playbackSpeed}×</span>
              </button>

              {playbackDrawerOpen && (
                <div className="px-2 py-2 flex items-center gap-2">
                  {PLAYBACK_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => {
                        setPlaybackSpeed(spd);
                        const vid = insightVideoRefs.current[aboutInsight.id];
                        if (vid) vid.playbackRate = spd;
                      }}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        playbackSpeed === spd
                          ? 'border-[#5b9bff] bg-[#5b9bff]/20 text-white'
                          : 'border-white/15 bg-white/5 text-white/75 hover:bg-white/10'
                      }`}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Transparency & Feedback Controls */}
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setWhySeeingOpen((v) => !v)}
                className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
              >
                <Info className="w-5 h-5 shrink-0" />
                <span className="text-[15px] font-medium">Why you&apos;re seeing this post</span>
              </button>

              {whySeeingOpen && (
                <div className="mx-2 p-3 rounded-2xl bg-white/5 border border-white/10 text-xs text-white/80 space-y-1">
                  <p>
                    {aboutInsight.author.id === user?.id
                      ? 'You posted this Insight on Nanogram.'
                      : aboutInsight.author.isNantagged
                        ? `You Nantag @${aboutInsight.author.username}.`
                        : `Discovering popular Insights across Nanogram from @${aboutInsight.author.username}.`}
                  </p>
                  <p className="text-white/55">
                    {formatCount(aboutInsight.likesCount)} likes · {formatCount(aboutInsight.commentsCount)} comments · Posted{' '}
                    {formatRelativeTime(aboutInsight.createdAt)}
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleFeedback(aboutInsight, 'interested')}
                className="w-full py-2.5 px-2 rounded-xl flex items-center justify-between gap-3.5 text-left hover:bg-white/8 transition-colors"
              >
                <span className="flex items-center gap-3.5">
                  <CheckCircle2
                    className={`w-5 h-5 shrink-0 ${
                      aboutInsight.feedbackStatus === 'interested' ? 'text-emerald-400' : ''
                    }`}
                  />
                  <span className="text-[15px] font-medium">Interested</span>
                </span>
                {aboutInsight.feedbackStatus === 'interested' && (
                  <span className="text-xs font-semibold text-emerald-400">Active</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleFeedback(aboutInsight, 'not_interested')}
                className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
              >
                <XCircle className="w-5 h-5 shrink-0" />
                <span className="text-[15px] font-medium">Not interested</span>
              </button>

              {aboutInsight.caption && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(aboutInsight.caption).then(() => {
                      setCopiedCaption(true);
                      window.setTimeout(() => setCopiedCaption(false), 1800);
                    }).catch(() => {});
                  }}
                  className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
                >
                  <Copy className="w-5 h-5 shrink-0" />
                  <span className="text-[15px] font-medium">
                    {copiedCaption ? 'Caption copied!' : 'Copy caption'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  showNotice('Downloading watermarked media…');
                  void downloadWatermarkedMedia(
                    aboutInsight.mediaUrl,
                    aboutInsight.mediaKind,
                    aboutInsight.author.username,
                    `nanogram-insight-${aboutInsight.id}`
                  );
                }}
                className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
              >
                <Download className="w-5 h-5 shrink-0" />
                <span className="text-[15px] font-medium">Download watermarked media</span>
              </button>

              {(user?.id === aboutInsight.author.id || user?.role === 'admin') && (
                <div className="pt-2 mt-2 border-t border-white/10 space-y-1">
                  {user?.id === aboutInsight.author.id && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const target = aboutInsight;
                          setAboutInsight(null);
                          setEditingInsight(target);
                          setEditCaptionDraft(target.caption);
                        }}
                        className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
                      >
                        <Pencil className="w-5 h-5 shrink-0" />
                        <span className="text-[15px] font-medium">Edit caption</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleCommentsDisabled(aboutInsight)}
                        className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
                      >
                        <MessageSquareOff className="w-5 h-5 shrink-0" />
                        <span className="text-[15px] font-medium">
                          {aboutInsight.commentsDisabled ? 'Turn on commenting' : 'Turn off commenting'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleInsightViewsVisibility(aboutInsight)}
                        className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-white/8 transition-colors"
                      >
                        {aboutInsight.isViewsPublic ? (
                          <EyeOff className="w-5 h-5 shrink-0" />
                        ) : (
                          <Eye className="w-5 h-5 shrink-0" />
                        )}
                        <span className="text-[15px] font-medium">
                          {aboutInsight.isViewsPublic
                            ? 'Hide view count from others'
                            : 'Show view count to everyone'}
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteInsight(aboutInsight)}
                    className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-rose-500/15 text-rose-400 transition-colors"
                  >
                    <Trash2 className="w-5 h-5 shrink-0" />
                    <span className="text-[15px] font-medium">
                      {confirmDeleteId === aboutInsight.id ? 'Tap again to confirm delete' : 'Delete Insight'}
                    </span>
                  </button>
                </div>
              )}

              {user?.id !== aboutInsight.author.id && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setReportOpen((v) => !v)}
                    className="w-full py-2.5 px-2 rounded-xl flex items-center gap-3.5 text-left hover:bg-rose-500/10 text-[#ff453a] transition-colors"
                  >
                    <AlertCircle className="w-5 h-5 shrink-0" />
                    <span className="text-[15px] font-medium">Report</span>
                  </button>

                  {reportNotice && (
                    <p className="px-2 text-xs text-white/80">{reportNotice}</p>
                  )}

                  {reportOpen && (
                    <form onSubmit={submitReport} className="mx-2 p-3 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
                      <label className="text-xs font-semibold text-white/80 block">
                        Reason for reporting @{aboutInsight.author.username}
                      </label>
                      <select
                        value={reportReason}
                        onChange={(e) =>
                          setReportReason(e.target.value as typeof reportReason)
                        }
                        className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs text-white outline-none"
                      >
                        <option value="spam">Spam or misleading</option>
                        <option value="harassment">Harassment or bullying</option>
                        <option value="hate_or_abuse">Hate or abusive content</option>
                        <option value="impersonation">Impersonation</option>
                        <option value="other">Other</option>
                      </select>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setReportOpen(false)}
                          className="px-3 py-1.5 rounded-lg text-xs text-white/75 hover:bg-white/10"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-3.5 py-1.5 rounded-lg bg-[#ff453a] text-white text-xs font-semibold"
                        >
                          Submit report
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {sharePost && (
        <ShareModal
          post={sharePost}
          onClose={() => setSharePost(null)}
          onShared={(newCount) =>
            setInsights((prev) =>
              prev.map((i) => (i.id === sharePost.id ? { ...i, sharesCount: newCount } : i))
            )
          }
          onReposted={(isReposted, repostsCount) =>
            setInsights((prev) =>
              prev.map((i) => (i.id === sharePost.id ? { ...i, isReposted, repostsCount } : i))
            )
          }
        />
      )}

      {commentPost && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            setCommentPost(null);
            setReplyingTo(null);
          }}
        >
          <div
            className="w-full sm:max-w-md ng-surface border rounded-t-3xl sm:rounded-2xl p-5 flex flex-col gap-4 max-h-[78vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Comments</h2>
              <button
                type="button"
                onClick={() => {
                  setCommentPost(null);
                  setReplyingTo(null);
                }}
                aria-label="Close comments"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center ng-muted"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-[120px] overflow-hidden flex flex-col">
              <CommentThreadList
                postId={commentPost.id}
                comments={comments}
                loading={loadingComments}
                emptyText="No comments yet."
                maxHeightClass="max-h-[46vh]"
                forceExpandParentId={forceExpandParentId}
                matchesHiddenWords={matchesHiddenWords}
                onReply={(comment) => {
                  setReplyingTo({ id: comment.id, username: comment.author.username });
                  window.setTimeout(() => commentInputRef.current?.focus(), 40);
                }}
                onCommentsChange={setComments}
                onCommentsCountChange={(count) =>
                  setInsights((prev) =>
                    prev.map((i) => (i.id === commentPost.id ? { ...i, commentsCount: count } : i))
                  )
                }
                onNavigate={(path) => {
                  setCommentPost(null);
                  onNavigate(path);
                }}
              />
            </div>
            <div className="space-y-2">
              {replyingTo && (
                <div className="flex items-center justify-between px-3 py-1.5 rounded-lg ng-surface-alt border ng-border text-[11px]">
                  <span className="ng-muted">
                    Replying to <strong style={{ color: 'var(--ng-text)' }}>@{replyingTo.username}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    aria-label="Cancel reply"
                    className="ng-muted hover:opacity-100 p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {stickerPickerOpen && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1.5 px-1 border-t ng-border">
                  {['🔥', '❤️', '😂', '👏', '😍', '😮', '💯', '🙌', '🎉', '⚽', '👑', '✨', '😎', '🤝'].map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        if (commentBody.trim()) {
                          setCommentSticker(emoji);
                          setStickerPickerOpen(false);
                        } else {
                          const fakeEvent = { preventDefault: () => {} } as FormEvent;
                          void submitComment(fakeEvent, emoji);
                        }
                      }}
                      className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-xl shrink-0 transition-transform active:scale-90"
                      aria-label={`Send ${emoji} sticker`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
              {(commentSticker || commentGifUrl) && (
                <div className="flex items-center gap-2 pt-1">
                  {commentGifUrl && (
                    <div className="relative h-14 max-w-[110px] rounded-lg overflow-hidden border ng-border bg-black/15 shrink-0">
                      <img src={commentGifUrl} alt="Selected GIF or sticker" className="h-full w-auto object-contain" />
                      <button
                        type="button"
                        onClick={() => setCommentGifUrl('')}
                        aria-label="Remove GIF"
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 text-white flex items-center justify-center"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  )}
                  {commentSticker && (
                    <div className="relative px-2 py-1 rounded-lg border ng-border ng-surface-alt text-2xl leading-none">
                      {commentSticker}
                      <button
                        type="button"
                        onClick={() => setCommentSticker('')}
                        aria-label="Remove sticker"
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/80 text-white flex items-center justify-center"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}
              <form onSubmit={(e) => void submitComment(e)} className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStickerPickerOpen((v) => !v);
                    setGifPickerOpen(false);
                  }}
                  aria-label="Add emoji sticker"
                  title="Emoji stickers"
                  className="p-2 rounded-xl border ng-border ng-surface-alt ng-muted hover:opacity-100 shrink-0"
                  style={stickerPickerOpen ? { color: 'var(--ng-brand-blue)' } : undefined}
                >
                  <Smile className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGifPickerOpen((v) => !v);
                    setStickerPickerOpen(false);
                  }}
                  aria-label="Comment with GIF or Sticker"
                  title="GIFs & Stickers"
                  className="px-2 py-2.5 rounded-xl border ng-border ng-surface-alt text-[11px] font-extrabold ng-muted hover:opacity-100 shrink-0"
                  style={gifPickerOpen ? { color: 'var(--ng-brand-blue)', borderColor: 'var(--ng-brand-blue)' } : undefined}
                >
                  GIF
                </button>
                <input
                  ref={commentInputRef}
                  type="text"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder={replyingTo ? `Reply to @${replyingTo.username}...` : 'Write a comment...'}
                  maxLength={500}
                  className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                  style={{ color: 'var(--ng-text)' }}
                />
                <button
                  type="submit"
                  disabled={!commentBody.trim() && !commentSticker && !commentGifUrl}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-40 shrink-0"
                >
                  {replyingTo ? 'Reply' : 'Post'}
                </button>
              </form>
              {gifPickerOpen && (
                <div className="pt-2 border-t ng-border">
                  <GiphyPickerSheet
                    selectedUrl={commentGifUrl}
                    onClear={() => setCommentGifUrl('')}
                    onClose={() => setGifPickerOpen(false)}
                    onSelect={(gifUrl) => {
                      if (commentBody.trim()) {
                        setCommentGifUrl(gifUrl);
                        setGifPickerOpen(false);
                      } else {
                        const fakeEvent = { preventDefault: () => {} } as FormEvent;
                        void submitComment(fakeEvent, undefined, gifUrl);
                      }
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {editingInsight && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setEditingInsight(null)}
        >
          <form
            onSubmit={submitEditCaption}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ng-surface border ng-border rounded-2xl p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Edit caption</h2>
              <button type="button" onClick={() => setEditingInsight(null)} className="ng-muted p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={3}
              maxLength={600}
              value={editCaptionDraft}
              onChange={(e) => setEditCaptionDraft(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              style={{ color: 'var(--ng-text)' }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingInsight(null)}
                className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl ng-btn-primary text-xs font-semibold"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
