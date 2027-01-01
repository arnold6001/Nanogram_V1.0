import { useEffect, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import { buildPublicUrl } from '../lib/appUrl';
import {
  Archive,
  AtSign,
  BarChart3,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Flag,
  Heart,
  HeartOff,
  ImagePlus,
  Link2,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageCircleOff,
  Minimize2,
  MoreHorizontal,
  Music,
  Pencil,
  Pin,
  Play,
  QrCode,
  Repeat2,
  Send,
  Share2,
  ShieldOff,
  Smile,
  Sparkles,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import { useGlobalSound } from '../lib/mediaSound';
import { subscribeRealtime } from '../lib/realtime';
import type { CommentItem, PostItem } from '../types';
import { Avatar } from './Avatar';
import { CommentThreadList } from './CommentThread';
import { GiphyPickerSheet } from './GiphyPickerSheet';
import { MediaFrame } from './MediaFrame';
import { PostQrModal } from './PostQrModal';
import { downloadWatermarkedMedia } from '../lib/watermark';
import { applyMentionSelection, getActiveMentionQuery, MentionDropdown, RichText } from './RichText';
import { ShareModal } from './ShareModal';
import { UserListModal } from './UserListModal';
import { VerifiedBadge } from './VerifiedBadge';

const QUICK_BOOKMARK_COLLECTIONS = ['Saved', 'Inspiration', 'Favorites', 'Travel'] as const;

interface PostCardProps {
  post: PostItem;
  onNavigate: (path: string) => void;
  onUpdate: (updated: PostItem) => void;
  onDelete?: (postId: number) => void;
  defaultOpenComments?: boolean;
  hasActiveChronicle?: boolean;
  onOpenChronicle?: (userId: number) => void;
}

export function PostCard({
  post,
  onNavigate,
  onUpdate,
  onDelete,
  defaultOpenComments = false,
  hasActiveChronicle = false,
  onOpenChronicle,
}: PostCardProps) {
  const { user } = useAuth();
  const { preferences, matchesHiddenWords } = usePreferences();
  const [repostBusy, setRepostBusy] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(defaultOpenComments);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentPhoto, setCommentPhoto] = useState<File | null>(null);
  const [commentPhotoPreview, setCommentPhotoPreview] = useState<string>('');
  const [commentSticker, setCommentSticker] = useState<string>('');
  const [commentGifUrl, setCommentGifUrl] = useState<string>('');
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const commentFileRef = useRef<HTMLInputElement | null>(null);
  const [replyingTo, setReplyingTo] = useState<{ id: number; username: string } | null>(null);
  const [forceExpandParentId, setForceExpandParentId] = useState<number | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [nantagBusy, setNantagBusy] = useState(false);
  const [showHeartPop, setShowHeartPop] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(post.caption);
  const [savingAction, setSavingAction] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'hate_or_abuse' | 'impersonation' | 'other'>('spam');
  const [actionError, setActionError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const [likesOpen, setLikesOpen] = useState(false);
  const [collectionBarOpen, setCollectionBarOpen] = useState(false);
  const [selectedCollection, setSelectedCollection] = useState('Saved');
  const [collectionNotice, setCollectionNotice] = useState('');
  const [slideIndex, setSlideIndex] = useState(0);
  const [photoFitContain, setPhotoFitContain] = useState(post.fitMode === 'contain');
  const [qrOpen, setQrOpen] = useState(false);
  const [pollBusy, setPollBusy] = useState(false);
  const [reachOpen, setReachOpen] = useState(false);
  const [reachLoading, setReachLoading] = useState(false);
  const [reachStats, setReachStats] = useState<{
    likesCount: number;
    commentsCount: number;
    sharesCount: number;
    repostsCount: number;
    savesCount: number;
    interactions: number;
    accountsReached: number;
    engagementRate: number;
  } | null>(null);
  const lastTapRef = useRef<number>(0);
  const mediaContainerRef = useRef<HTMLDivElement | null>(null);
  const postVideoRef = useRef<HTMLVideoElement | null>(null);
  const postAudioRef = useRef<HTMLAudioElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const ignoreVolumeChangeRef = useRef(false);
  const [isMediaInView, setIsMediaInView] = useState(false);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [globalSoundOn, setGlobalSound] = useGlobalSound();
  const [liveViewsCount, setLiveViewsCount] = useState<number>(post.viewsCount ?? 0);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersList, setViewersList] = useState<
    Array<{ id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean; viewedAt: number }>
  >([]);
  const articleRef = useRef<HTMLElement | null>(null);
  const viewRecordedRef = useRef<boolean>(false);

  const isSelf = user?.id === post.author.id;
  const canDelete = isSelf || user?.role === 'admin';
  const taggedUsers = post.taggedUsers ?? [];
  const slides =
    post.mediaGallery && post.mediaGallery.length > 0
      ? post.mediaGallery
      : [{ url: post.mediaUrl, kind: post.mediaKind }];
  const activeSlide = slides[Math.min(slideIndex, slides.length - 1)] || slides[0];
  const isVideoSlide = activeSlide?.kind === 'video';
  const hasPhotoAudio = Boolean(post.audioUrl) && !isVideoSlide;
  const audioStartSec = Math.max(0, Number(post.audioStartSec || 0));
  const audioEndSec = audioStartSec + Math.max(5, Number(post.audioDurationSec || 15));

  useEffect(() => {
    const el = mediaContainerRef.current;
    if (!el || (!isVideoSlide && !hasPhotoAudio) || typeof IntersectionObserver === 'undefined') {
      setIsMediaInView(false);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsMediaInView(Boolean(entry && entry.isIntersecting && entry.intersectionRatio >= 0.55));
      },
      { threshold: [0, 0.55, 0.85] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVideoSlide, hasPhotoAudio, activeSlide?.url]);

  useEffect(() => {
    setLiveViewsCount(post.viewsCount ?? 0);
  }, [post.viewsCount, post.id]);

  // Real-time distinct view counter via IntersectionObserver + SSE
  useEffect(() => {
    if (!user) return;
    const node = articleRef.current;
    if (!node || viewRecordedRef.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting && !viewRecordedRef.current) {
          viewRecordedRef.current = true;
          observer.disconnect();
          void apiRequest<{ ok: boolean; viewsCount: number; isViewsPublic: boolean }>(
            `/api/posts/${post.id}/view`,
            { method: 'POST' }
          )
            .then((res) => {
              if (res.viewsCount > 0 || isSelf || res.isViewsPublic) {
                setLiveViewsCount(res.viewsCount);
              }
            })
            .catch(() => {});
        }
      },
      { threshold: 0.35 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [post.id, user, isSelf]);

  useEffect(() => {
    return subscribeRealtime<{ postId: number; viewsCount: number }>('post:viewed', (payload) => {
      if (payload?.postId === post.id && typeof payload.viewsCount === 'number') {
        setLiveViewsCount(payload.viewsCount);
      }
    });
  }, [post.id]);

  const openViewersModal = async () => {
    if (!isSelf) return;
    setViewersOpen(true);
    setViewersLoading(true);
    try {
      const res = await apiRequest<{
        viewsCount: number;
        isViewsPublic: boolean;
        viewers: Array<{ id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean; viewedAt: number }>;
      }>(`/api/posts/${post.id}/viewers`);
      setLiveViewsCount(res.viewsCount);
      setViewersList(res.viewers);
    } catch {
      setViewersList([]);
    } finally {
      setViewersLoading(false);
    }
  };

  const toggleViewsVisibility = async () => {
    if (!isSelf || savingAction) return;
    setSavingAction(true);
    setActionError('');
    try {
      const nextPublic = !post.isViewsPublic;
      const res = await apiRequest<{ isViewsPublic: boolean; viewsCount: number }>(
        `/api/posts/${post.id}/views-visibility`,
        { method: 'PATCH', body: { isViewsPublic: nextPublic } }
      );
      setLiveViewsCount(res.viewsCount);
      onUpdate({ ...post, isViewsPublic: res.isViewsPublic, viewsCount: res.viewsCount });
      setMenuOpen(false);
    } catch (err) {
      setActionError((err as Error).message || 'Could not update view visibility.');
    } finally {
      setSavingAction(false);
    }
  };

  useEffect(() => {
    const vid = postVideoRef.current;
    if (!vid || !isVideoSlide) return;
    ignoreVolumeChangeRef.current = true;
    vid.muted = !globalSoundOn;
    window.setTimeout(() => {
      ignoreVolumeChangeRef.current = false;
    }, 0);

    if (isMediaInView) {
      void vid.play().catch(() => {
        if (!vid.muted) {
          ignoreVolumeChangeRef.current = true;
          vid.muted = true;
          window.setTimeout(() => {
            ignoreVolumeChangeRef.current = false;
          }, 0);
          void vid.play().catch(() => {});
        }
      });
    } else {
      vid.pause();
    }
  }, [isMediaInView, globalSoundOn, isVideoSlide, activeSlide?.url]);

  useEffect(() => {
    const audio = postAudioRef.current;
    if (!audio || !hasPhotoAudio) {
      if (audio) audio.pause();
      setIsAudioPlaying(false);
      return;
    }
    audio.muted = !globalSoundOn;
    if (isMediaInView && globalSoundOn) {
      try {
        if (audio.currentTime < audioStartSec || audio.currentTime >= audioEndSec - 0.12) {
          audio.currentTime = audioStartSec;
        }
      } catch {
        // ignore seek before ready
      }
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [isMediaInView, globalSoundOn, hasPhotoAudio, post.audioUrl, audioStartSec, audioEndSec]);

  useEffect(() => {
    setIsVideoPlaying(false);
  }, [activeSlide?.url]);

  useEffect(() => {
    setPhotoFitContain(post.fitMode === 'contain');
  }, [post.fitMode]);

  const togglePostSound = () => {
    const next = !globalSoundOn;
    const vid = postVideoRef.current;
    if (vid && isVideoSlide) {
      ignoreVolumeChangeRef.current = true;
      vid.muted = !next;
      if (isMediaInView && vid.paused) {
        void vid.play().catch(() => {});
      }
      window.setTimeout(() => {
        ignoreVolumeChangeRef.current = false;
      }, 0);
    }
    const audio = postAudioRef.current;
    if (audio && hasPhotoAudio) {
      audio.muted = !next;
      if (next) {
        try {
          if (audio.currentTime < audioStartSec || audio.currentTime >= audioEndSec - 0.12) {
            audio.currentTime = audioStartSec;
          }
        } catch {
          // ignore
        }
        void audio.play().catch(() => {});
      } else {
        audio.pause();
      }
    }
    setGlobalSound(next);
  };

  const handleVideoVolumeChange = (e: SyntheticEvent<HTMLVideoElement>) => {
    if (ignoreVolumeChangeRef.current) return;
    setGlobalSound(!e.currentTarget.muted);
  };
  const commentMentionQuery = getActiveMentionQuery(commentText);
  const editMentionQuery = editing ? getActiveMentionQuery(captionDraft) : null;

  const sendLikeRequest = async (forceLike = false) => {
    if (forceLike && post.isLiked) return;
    try {
      const res = await apiRequest<{ isLiked: boolean; likesCount: number }>(
        `/api/posts/${post.id}/like`,
        { method: 'POST' }
      );
      onUpdate({ ...post, isLiked: res.isLiked, likesCount: res.likesCount });
    } catch {
      // ignore like error
    }
  };

  const handleRepost = async () => {
    if (repostBusy) return;
    setRepostBusy(true);
    try {
      const res = await apiRequest<{ isReposted: boolean; repostsCount: number }>(
        `/api/posts/${post.id}/repost`,
        { method: 'POST' }
      );
      onUpdate({ ...post, isReposted: res.isReposted, repostsCount: res.repostsCount });
    } catch (err) {
      setActionError((err as Error).message || 'Could not update repost.');
    } finally {
      setRepostBusy(false);
    }
  };

  const handleMediaDoubleTap = () => {
    if (activeSlide?.kind === 'video') return;
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      setShowHeartPop(true);
      window.setTimeout(() => setShowHeartPop(false), 740);
      sendLikeRequest(true);
    }
    lastTapRef.current = now;
  };

  const togglePinPost = async () => {
    if (!isSelf || savingAction) return;
    setSavingAction(true);
    setActionError('');
    try {
      const res = await apiRequest<{ isPinned: boolean }>(`/api/posts/${post.id}/pin`, { method: 'POST' });
      onUpdate({ ...post, isPinned: res.isPinned });
      setMenuOpen(false);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSavingAction(false);
    }
  };

  const updatePostSettings = async (patch: {
    isArchived?: boolean;
    hideLikes?: boolean;
    hideShares?: boolean;
    commentsDisabled?: boolean;
    allowReuse?: boolean;
    fitMode?: 'cover' | 'contain';
  }) => {
    if (!isSelf || savingAction) return;
    setSavingAction(true);
    setActionError('');
    try {
      const res = await apiRequest<{
        isArchived: boolean;
        hideLikes: boolean;
        hideShares: boolean;
        commentsDisabled: boolean;
        allowReuse: boolean;
        fitMode: 'cover' | 'contain';
      }>(`/api/posts/${post.id}/settings`, {
        method: 'PATCH',
        body: patch,
      });
      const updated = { ...post, ...res };
      onUpdate(updated);
      if (patch.fitMode) setPhotoFitContain(res.fitMode === 'contain');
      if (patch.isArchived === true && !post.isArchived) {
        onDelete?.(post.id);
      }
      setMenuOpen(false);
    } catch (err) {
      setActionError((err as Error).message || 'Could not update post settings.');
    } finally {
      setSavingAction(false);
    }
  };

  const handlePollVote = async (option: 'a' | 'b') => {
    if (pollBusy || !post.poll) return;
    setPollBusy(true);
    setActionError('');
    try {
      const res = await apiRequest<{ poll: NonNullable<PostItem['poll']> }>(
        `/api/posts/${post.id}/poll-vote`,
        {
          method: 'POST',
          body: { option },
        }
      );
      onUpdate({ ...post, poll: res.poll });
    } catch (err) {
      setActionError((err as Error).message || 'Could not submit vote.');
    } finally {
      setPollBusy(false);
    }
  };

  const shareExternally = async () => {
    const shareUrl = buildPublicUrl(`/post/${post.id}`);
    setMenuOpen(false);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Nanogram post by @${post.author.username}`,
          text: post.caption || `Check out @${post.author.username} on Nanogram`,
          url: shareUrl,
        });
        return;
      } catch {
        // user cancelled share sheet -> fall back silently or copy
      }
    }
    copyPostLink();
  };

  const openPostReach = async () => {
    setMenuOpen(false);
    setReachOpen(true);
    setReachLoading(true);
    setActionError('');
    try {
      const res = await apiRequest<NonNullable<typeof reachStats>>(`/api/posts/${post.id}/analytics`);
      setReachStats(res);
    } catch (err) {
      setActionError((err as Error).message);
      setReachOpen(false);
    } finally {
      setReachLoading(false);
    }
  };

  const handleNantag = async () => {
    if (nantagBusy || isSelf) return;
    setNantagBusy(true);
    try {
      const res = await apiRequest<{ isNantagged: boolean; followStatus: 'none' | 'pending' | 'following' }>(
        `/api/nantag/${post.author.id}`,
        { method: 'POST' }
      );
      onUpdate({
        ...post,
        author: { ...post.author, isNantagged: res.isNantagged, followStatus: res.followStatus },
      });
    } catch {
      // ignore
    } finally {
      setNantagBusy(false);
    }
  };

  useEffect(() => {
    if (!defaultOpenComments || comments.length > 0 || loadingComments) return;
    let cancelled = false;
    setLoadingComments(true);
    apiRequest<{ comments: CommentItem[] }>(`/api/posts/${post.id}/comments`)
      .then((res) => {
        if (!cancelled) setComments(res.comments);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingComments(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultOpenComments, post.id]);

  const toggleComments = async () => {
    const next = !commentsOpen;
    setCommentsOpen(next);
    if (next && comments.length === 0) {
      setLoadingComments(true);
      try {
        const res = await apiRequest<{ comments: CommentItem[] }>(`/api/posts/${post.id}/comments`);
        setComments(res.comments);
      } catch {
        // ignore
      } finally {
        setLoadingComments(false);
      }
    }
  };

  const startReply = (comment: CommentItem) => {
    setReplyingTo({ id: comment.id, username: comment.author.username });
    if (!commentsOpen) setCommentsOpen(true);
    window.setTimeout(() => commentInputRef.current?.focus(), 40);
  };

  const clearCommentPhoto = () => {
    if (commentPhotoPreview) {
      URL.revokeObjectURL(commentPhotoPreview);
    }
    setCommentPhoto(null);
    setCommentPhotoPreview('');
    if (commentFileRef.current) commentFileRef.current.value = '';
  };

  const handleCommentPhotoPick = (file: File | null) => {
    if (!file || !file.type.startsWith('image/')) return;
    if (commentPhotoPreview) URL.revokeObjectURL(commentPhotoPreview);
    setCommentPhoto(file);
    setCommentPhotoPreview(URL.createObjectURL(file));
    setStickerPickerOpen(false);
  };

  const submitComment = async (
    e: FormEvent,
    stickerOverride?: string,
    mediaUrlOverride?: string
  ) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    const stickerToSend = (stickerOverride ?? commentSticker).trim();
    const gifUrlToSend = (mediaUrlOverride ?? commentGifUrl).trim();
    if ((!trimmed && !commentPhoto && !stickerToSend && !gifUrlToSend) || submittingComment) return;
    setSubmittingComment(true);
    const parentId = replyingTo?.id ?? null;
    try {
      let res: { comment: CommentItem; commentsCount: number };
      if (commentPhoto) {
        const fd = new FormData();
        fd.append('body', trimmed);
        if (parentId) fd.append('parentCommentId', String(parentId));
        if (stickerToSend) fd.append('sticker', stickerToSend);
        fd.append('photo', commentPhoto);
        res = await apiRequest<{ comment: CommentItem; commentsCount: number }>(
          `/api/posts/${post.id}/comments`,
          { method: 'POST', body: fd }
        );
      } else {
        const payload: {
          body: string;
          parentCommentId?: number;
          sticker?: string;
          mediaUrl?: string;
        } = {
          body: trimmed,
        };
        if (parentId) payload.parentCommentId = parentId;
        if (stickerToSend) payload.sticker = stickerToSend;
        if (gifUrlToSend) payload.mediaUrl = gifUrlToSend;
        res = await apiRequest<{ comment: CommentItem; commentsCount: number }>(
          `/api/posts/${post.id}/comments`,
          { method: 'POST', body: payload }
        );
      }
      setComments((prev) => [...prev, res.comment]);
      if (parentId) setForceExpandParentId(parentId);
      setCommentText('');
      setCommentSticker('');
      setCommentGifUrl('');
      setStickerPickerOpen(false);
      setGifPickerOpen(false);
      clearCommentPhoto();
      setReplyingTo(null);
      if (!commentsOpen) setCommentsOpen(true);
      onUpdate({ ...post, commentsCount: res.commentsCount });
    } catch {
      // ignore
    } finally {
      setSubmittingComment(false);
    }
  };

  const toggleSaved = async () => {
    if (savingAction) return;
    setSavingAction(true);
    setActionError('');
    setCollectionNotice('');
    try {
      const res = await apiRequest<{ isSaved: boolean }>(`/api/posts/${post.id}/save`, {
        method: 'POST',
        body: { saved: !post.isSaved },
      });
      onUpdate({ ...post, isSaved: res.isSaved });
      if (user) {
        if (res.isSaved) {
          setCollectionBarOpen(true);
        } else {
          setCollectionBarOpen(false);
          void apiRequest(`/api/saved-collections/${post.id}`, { method: 'DELETE' }).catch(() => {});
        }
      }
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSavingAction(false);
    }
  };

  const assignBookmarkCollection = async (collectionName: string) => {
    if (!user) return;
    setSelectedCollection(collectionName);
    setCollectionNotice('');
    try {
      await apiRequest(`/api/saved-collections/${post.id}`, {
        method: 'PUT',
        body: { collectionName },
      });
      setCollectionNotice(`Saved to "${collectionName}"`);
      window.setTimeout(() => {
        setCollectionNotice('');
        setCollectionBarOpen(false);
      }, 1800);
    } catch {
      setCollectionNotice('Could not move bookmark');
    }
  };

  const saveCaption = async (e: FormEvent) => {
    e.preventDefault();
    setSavingAction(true);
    setActionError('');
    try {
      const res = await apiRequest<{ caption: string }>(`/api/posts/${post.id}`, {
        method: 'PATCH',
        body: { caption: captionDraft },
      });
      onUpdate({ ...post, caption: res.caption });
      setEditing(false);
      setMenuOpen(false);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSavingAction(false);
    }
  };

  const deletePost = async () => {
    setSavingAction(true);
    setActionError('');
    try {
      await apiRequest(`/api/posts/${post.id}`, { method: 'DELETE' });
      setConfirmDelete(false);
      setMenuOpen(false);
      onDelete?.(post.id);
      if (!onDelete) onNavigate('/');
    } catch (err) {
      setActionError((err as Error).message || 'Could not delete this post.');
    } finally {
      setSavingAction(false);
    }
  };

  const blockAuthor = async () => {
    setSavingAction(true);
    setActionError('');
    try {
      await apiRequest(`/api/users/${post.author.id}/block`, { method: 'POST' });
      setConfirmBlock(false);
      setMenuOpen(false);
      onNavigate('/search');
    } catch (err) {
      setActionError((err as Error).message);
      setSavingAction(false);
    }
  };

  const copyPostLink = () => {
    const shareUrl = buildPublicUrl(`/post/${post.id}`);
    void navigator.clipboard
      ?.writeText(shareUrl)
      .then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      })
      .catch(() => {});
    setMenuOpen(false);
  };

  const copyPostCaption = () => {
    if (!post.caption) return;
    void navigator.clipboard
      ?.writeText(post.caption)
      .then(() => {
        setCopiedCaption(true);
        window.setTimeout(() => setCopiedCaption(false), 1800);
      })
      .catch(() => {});
    setMenuOpen(false);
  };

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    setSavingAction(true);
    setActionError('');
    try {
      await apiRequest(`/api/users/${post.author.id}/report`, {
        method: 'POST',
        body: { reason: reportReason },
      });
      setReportOpen(false);
      setMenuOpen(false);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSavingAction(false);
    }
  };

  return (
    <article ref={articleRef} className="ng-surface border rounded-2xl overflow-hidden">
      {post.repostedFrom ? (
        <div className="px-4 pt-2.5 pb-0.5 flex items-center gap-1.5 text-[11px] font-semibold ng-muted">
          <Repeat2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Reposted from</span>
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${encodeURIComponent(post.repostedFrom!.username)}`)}
            className="text-emerald-400 hover:underline inline-flex items-center gap-1 truncate"
          >
            @{post.repostedFrom.username}
            {post.repostedFrom.hasBadge && <VerifiedBadge size="xs" />}
          </button>
        </div>
      ) : post.repostedBy ? (
        <div className="px-4 pt-2.5 pb-1 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold ng-muted">
            <Repeat2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <button
              type="button"
              onClick={() => onNavigate(`/profile/${encodeURIComponent(post.repostedBy!.username)}`)}
              className="hover:underline truncate"
            >
              Reposted by @{post.repostedBy.username}
            </button>
          </div>
          {post.repostedBy.note && (
            <p className="text-[12px] leading-snug pl-5 italic opacity-85 break-words">
              &ldquo;{post.repostedBy.note}&rdquo;
            </p>
          )}
        </div>
      ) : null}
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (hasActiveChronicle && onOpenChronicle) {
                onOpenChronicle(post.author.id);
              } else {
                onNavigate(`/profile/${post.author.username}`);
              }
            }}
            aria-label={
              hasActiveChronicle
                ? `View ${post.author.displayName}'s Chronicle`
                : `Open ${post.author.displayName}'s profile`
            }
            className="shrink-0 rounded-full active:scale-95 transition-transform"
          >
            <Avatar
              src={post.author.avatarUrl}
              name={post.author.displayName}
              size="sm"
              ring={hasActiveChronicle}
              ringColor="green"
            />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${post.author.username}`)}
            className="min-w-0 text-left"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm">
                <span className="font-semibold truncate">{post.author.username}</span>
                {post.author.hasBadge && <VerifiedBadge size="xs" />}
                {post.isPinned && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#5b9bff] shrink-0">
                    <Pin className="w-3 h-3" /> Pinned
                  </span>
                )}
                <span className="ng-muted" aria-hidden="true">·</span>
                <span className="text-xs ng-muted font-mono-num shrink-0">
                  {formatRelativeTime(post.createdAt)}
                </span>
              </div>
              <div className="text-[11px] ng-muted truncate flex items-center gap-1">
                <span className="truncate">{post.author.displayName}</span>
                {post.location && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5 truncate">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span className="truncate">{post.location}</span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </button>

          {!isSelf && (
            <button
              type="button"
              onClick={handleNantag}
              disabled={nantagBusy}
              className="text-xs font-semibold whitespace-nowrap shrink-0 ml-1 hover:opacity-75 transition-opacity"
              style={{
                color: post.author.isNantagged ? 'var(--ng-text-muted)' : 'var(--ng-brand-blue)',
              }}
            >
              {post.author.followStatus === 'pending'
                ? 'Requested'
                : post.author.isNantagged
                  ? 'Nantagged'
                  : 'Nantag'}
            </button>
          )}
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setMenuOpen(true);
              setConfirmDelete(false);
              setConfirmBlock(false);
            }}
            aria-label="Post actions"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full ng-muted"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Media with FrameStack carousel, trimmed photo audio, fit toggle & double-tap heart animation */}
      <div
        ref={mediaContainerRef}
        className={
          !activeSlide.url || activeSlide.url === ''
            ? 'w-full aspect-[4/4] sm:aspect-[4/3.6] p-8 flex items-center justify-center text-center relative select-none'
            : activeSlide.kind === 'video' || photoFitContain
              ? 'w-full min-h-[280px] bg-black overflow-hidden relative select-none flex items-center justify-center'
              : 'w-full aspect-[4/4] sm:aspect-[4/3.6] bg-black/5 overflow-hidden relative select-none'
        }
        style={!activeSlide.url || activeSlide.url === '' ? { background: post.filterUsed || 'linear-gradient(135deg, #06b6d4 0%, #2563eb 60%, #4f46e5 100%)' } : undefined}
        onClick={handleMediaDoubleTap}
      >
        {!activeSlide.url || activeSlide.url === '' ? (
          <p className="text-white text-xl sm:text-2xl font-bold tracking-tight leading-snug drop-shadow-md max-w-md">
            {post.caption}
          </p>
        ) : (
          <MediaFrame
            key={activeSlide.url}
            src={activeSlide.url}
            kind={activeSlide.kind}
            alt={post.caption || post.author.displayName}
            muted={!globalSoundOn}
            videoRef={activeSlide.kind === 'video' ? postVideoRef : undefined}
            onVolumeChange={activeSlide.kind === 'video' ? handleVideoVolumeChange : undefined}
            onPlay={() => setIsVideoPlaying(true)}
            onPause={() => setIsVideoPlaying(false)}
            className={
              activeSlide.kind === 'video' || photoFitContain
                ? 'w-full h-auto max-h-[75vh] object-contain block'
                : 'w-full h-full object-cover'
            }
          />
        )}
        {hasPhotoAudio && post.audioUrl && (
          <audio
            ref={postAudioRef}
            src={post.audioUrl}
            preload="metadata"
            onLoadedMetadata={(e) => {
              if (audioStartSec > 0) {
                try {
                  e.currentTarget.currentTime = audioStartSec;
                } catch {
                  // ignore
                }
              }
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              if (el.currentTime >= audioEndSec - 0.12) {
                try {
                  el.currentTime = audioStartSec;
                } catch {
                  // ignore
                }
              }
            }}
            onPlay={() => setIsAudioPlaying(true)}
            onPause={() => setIsAudioPlaying(false)}
            onEnded={(e) => {
              const el = e.currentTarget;
              try {
                el.currentTime = audioStartSec;
                if (isMediaInView && globalSoundOn) {
                  void el.play().catch(() => {});
                }
              } catch {
                // ignore
              }
            }}
          />
        )}
        {activeSlide.kind === 'video' && !isVideoPlaying && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const vid = postVideoRef.current;
              if (vid) {
                void vid.play().catch(() => {});
              }
            }}
            aria-label="Play video"
            className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-black/60 backdrop-blur-sm border border-white/25 text-white flex items-center justify-center shadow-2xl hover:scale-105 transition-transform z-10"
          >
            <Play className="w-6 h-6 fill-white ml-0.5" />
          </button>
        )}
        {activeSlide.kind === 'video' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePostSound();
            }}
            aria-label={globalSoundOn ? 'Mute video' : 'Unmute video'}
            aria-pressed={globalSoundOn}
            className="absolute top-3 left-3 z-10 w-9 h-9 rounded-full bg-black/65 text-white flex items-center justify-center backdrop-blur-sm hover:bg-black/85 transition-colors"
          >
            {globalSoundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        )}
        {hasPhotoAudio && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePostSound();
            }}
            aria-label={globalSoundOn ? `Mute ${post.audioTitle || 'music'}` : `Listen to ${post.audioTitle || 'music'}`}
            aria-pressed={globalSoundOn}
            className="absolute top-3 left-3 z-10 h-8 pl-2 pr-2.5 max-w-[70%] rounded-full bg-black/70 text-white flex items-center gap-1.5 backdrop-blur-sm hover:bg-black/85 transition-colors text-[11px] font-semibold"
          >
            <Music className={`w-3.5 h-3.5 shrink-0 ${isAudioPlaying && globalSoundOn ? 'animate-pulse text-[#7db3ff]' : ''}`} />
            <span className="truncate">
              {post.audioTitle || 'Music'}
              {post.audioArtist ? ` · ${post.audioArtist}` : ''}
            </span>
            {globalSoundOn ? <Volume2 className="w-3.5 h-3.5 shrink-0 ml-0.5" /> : <VolumeX className="w-3.5 h-3.5 shrink-0 ml-0.5 opacity-80" />}
          </button>
        )}
        {activeSlide.kind !== 'video' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPhotoFitContain((v) => !v);
            }}
            aria-label={photoFitContain ? 'Crop photo to frame' : 'Fit full photo'}
            title={photoFitContain ? 'Fill frame' : 'Fit full photo'}
            className={`absolute ${slides.length > 1 ? 'top-11' : 'top-3'} right-3 z-10 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center backdrop-blur-sm hover:bg-black/80 transition-colors`}
          >
            {photoFitContain ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        )}
        {slides.length > 1 && (
          <>
            <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/65 text-white text-[11px] font-semibold font-mono-num">
              {slideIndex + 1}/{slides.length}
            </span>
            {slideIndex > 0 && (
              <button
                type="button"
                aria-label="Previous slide"
                onClick={(e) => {
                  e.stopPropagation();
                  setSlideIndex((i) => Math.max(0, i - 1));
                }}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            {slideIndex < slides.length - 1 && (
              <button
                type="button"
                aria-label="Next slide"
                onClick={(e) => {
                  e.stopPropagation();
                  setSlideIndex((i) => Math.min(slides.length - 1, i + 1));
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
            <div className="absolute bottom-3 inset-x-0 flex items-center justify-center gap-1.5 pointer-events-none">
              {slides.map((s, idx) => (
                <span
                  key={`${s.url}-${idx}`}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === slideIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/50'
                  }`}
                />
              ))}
            </div>
          </>
        )}
        {showHeartPop && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Heart
              className="w-24 h-24 text-white drop-shadow-2xl animate-heart-pop"
              fill="#ffffff"
              strokeWidth={1}
            />
          </div>
        )}
        {taggedUsers.length > 0 && showTags && (
          <div className="absolute inset-0 pointer-events-none">
            {taggedUsers.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate(`/profile/${encodeURIComponent(tag.username)}`);
                }}
                className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 px-2.5 py-1 rounded-lg bg-black/80 text-white text-[11px] font-semibold shadow-lg hover:bg-black/95 transition-colors whitespace-nowrap"
                style={{ left: `${tag.x * 100}%`, top: `${tag.y * 100}%` }}
              >
                @{tag.username}
              </button>
            ))}
          </div>
        )}
        {taggedUsers.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowTags((prev) => !prev);
            }}
            aria-label={showTags ? 'Hide tagged people' : 'Show tagged people'}
            title={showTags ? 'Hide tagged people' : `${taggedUsers.length} tagged`}
            className="absolute bottom-3 left-3 h-7 px-2 rounded-full bg-black/70 text-white flex items-center gap-1 text-[11px] font-semibold hover:bg-black/85 transition-colors"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>{taggedUsers.length}</span>
          </button>
        )}
      </div>

      {/* Nanogram Actions & Copy */}
      <div className="px-4 pt-3 pb-3.5 space-y-2.5">
        <div className="flex items-center gap-3.5 sm:gap-4">
          <button
            type="button"
            onClick={() => sendLikeRequest(false)}
            className="min-h-[34px] inline-flex items-center gap-1.5 transition-transform active:scale-90"
            style={{ color: post.isLiked ? 'var(--ng-like)' : 'var(--ng-text)' }}
            aria-label={post.isLiked ? 'Unlike post' : 'Like post'}
          >
            <Heart className="w-[23px] h-[23px]" fill={post.isLiked ? 'currentColor' : 'none'} strokeWidth={1.9} />
            {!(preferences.hideLikeCounts || post.hideLikes) && post.likesCount > 0 && (
              <span className="text-[13px] font-semibold font-mono-num">{formatCount(post.likesCount)}</span>
            )}
          </button>

          <button
            type="button"
            onClick={toggleComments}
            className="min-h-[34px] inline-flex items-center gap-1.5 transition-transform active:scale-90"
            style={{ color: 'var(--ng-text)' }}
            aria-label="Comments"
          >
            <MessageCircle className="w-[23px] h-[23px]" strokeWidth={1.9} />
            {post.commentsCount > 0 && (
              <span className="text-[13px] font-semibold font-mono-num">{formatCount(post.commentsCount)}</span>
            )}
          </button>

          <button
            type="button"
            disabled={repostBusy || (post.allowReuse === false && !isSelf && !post.isReposted)}
            onClick={() => void handleRepost()}
            title={
              post.allowReuse === false && !isSelf && !post.isReposted
                ? 'Reuse is turned off for this post'
                : post.isReposted
                  ? 'Remove repost'
                  : 'Remix / Repost'
            }
            className="min-h-[34px] inline-flex items-center gap-1.5 transition-transform active:scale-90 disabled:opacity-40"
            style={{ color: post.isReposted ? '#22c55e' : 'var(--ng-text)' }}
            aria-label={post.isReposted ? 'Remove repost' : 'Repost'}
          >
            <Repeat2 className="w-[23px] h-[23px]" strokeWidth={post.isReposted ? 2.4 : 1.9} />
            {(post.repostsCount ?? 0) > 0 && (
              <span className="text-[13px] font-semibold font-mono-num">{formatCount(post.repostsCount ?? 0)}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="min-h-[34px] inline-flex items-center gap-1.5 transition-transform active:scale-90"
            style={{ color: 'var(--ng-text)' }}
            aria-label="Share post"
          >
            <Send className="w-[21px] h-[21px]" strokeWidth={1.9} />
            {!(preferences.hideLikeCounts || post.hideShares) && post.sharesCount > 0 && (
              <span className="text-[13px] font-semibold font-mono-num">{formatCount(post.sharesCount)}</span>
            )}
          </button>

          {(isSelf || post.isViewsPublic) && (
            <button
              type="button"
              onClick={() => {
                if (isSelf) void openViewersModal();
              }}
              title={
                isSelf
                  ? post.isViewsPublic
                    ? 'Views (Public) — tap to see who viewed'
                    : 'Views (Only you) — tap to see who viewed'
                  : 'Total views'
              }
              aria-label={`${liveViewsCount} views`}
              className={`min-h-[34px] inline-flex items-center gap-1 text-[12px] font-semibold font-mono-num ng-muted ${
                isSelf ? 'hover:text-[#00D4FF] cursor-pointer' : 'cursor-default'
              }`}
            >
              {post.isViewsPublic || !isSelf ? (
                <Eye className="w-[17px] h-[17px]" strokeWidth={1.9} />
              ) : (
                <EyeOff className="w-[17px] h-[17px]" strokeWidth={1.9} />
              )}
              <span>{formatCount(liveViewsCount)}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleSaved}
            disabled={savingAction}
            aria-label={post.isSaved ? 'Remove saved post' : 'Save post'}
            className="min-w-[32px] min-h-[34px] ml-auto flex items-center justify-center disabled:opacity-50"
            style={{ color: post.isSaved ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}
          >
            <Bookmark className="w-[22px] h-[22px]" fill={post.isSaved ? 'currentColor' : 'none'} strokeWidth={1.9} />
          </button>
        </div>

        {collectionBarOpen && post.isSaved && user && (
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-xl border ng-border ng-surface-alt">
            <span className="text-[11px] font-medium ng-muted mr-1">
              {collectionNotice || 'Save to:'}
            </span>
            {QUICK_BOOKMARK_COLLECTIONS.map((col) => {
              const active = selectedCollection === col;
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => void assignBookmarkCollection(col)}
                  className="px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--ng-brand-blue)' : 'var(--ng-surface)',
                    color: active ? '#ffffff' : 'var(--ng-text)',
                    borderColor: active ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                  }}
                >
                  {col}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setCollectionBarOpen(false)}
              aria-label="Close collection picker"
              className="ml-auto p-1 ng-muted hover:opacity-80"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!(preferences.hideLikeCounts || post.hideLikes) ? (
          <div className="text-sm font-semibold font-mono-num flex items-center">
            <button
              type="button"
              disabled={post.likesCount === 0}
              onClick={() => setLikesOpen(true)}
              className="hover:underline disabled:no-underline disabled:cursor-default"
            >
              {formatCount(post.likesCount)} {post.likesCount === 1 ? 'like' : 'likes'}
            </button>
            {!(preferences.hideLikeCounts || post.hideShares) && post.sharesCount > 0 && (
              <span className="ng-muted font-normal ml-2">
                · {formatCount(post.sharesCount)} {post.sharesCount === 1 ? 'share' : 'shares'}
              </span>
            )}
          </div>
        ) : (
          <div className="text-xs ng-muted">
            Like count hidden{post.hideLikes ? ' by creator' : ''}
          </div>
        )}

        {post.promptText && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ng-surface-alt border ng-border text-[11px] font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-[#5b9bff] shrink-0" />
            <span>Prompt: {post.promptText}</span>
          </div>
        )}

        {post.poll && (
          <div className="p-3 rounded-2xl ng-surface-alt border ng-border space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">{post.poll.question}</span>
              <span className="text-[11px] ng-muted font-mono-num shrink-0">
                {post.poll.votesA + post.poll.votesB}{' '}
                {post.poll.votesA + post.poll.votesB === 1 ? 'vote' : 'votes'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(['a', 'b'] as const).map((opt) => {
                const poll = post.poll!;
                const label = opt === 'a' ? poll.optionA : poll.optionB;
                const votes = opt === 'a' ? poll.votesA : poll.votesB;
                const total = poll.votesA + poll.votesB;
                const pct = total > 0 ? Math.round((votes / total) * 100) : 0;
                const picked = poll.myVote === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={pollBusy}
                    onClick={() => void handlePollVote(opt)}
                    className={`relative overflow-hidden px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-colors min-h-[38px] flex items-center justify-between gap-2 ${
                      picked ? 'border-[#5b9bff]' : 'ng-border ng-surface hover:opacity-90'
                    }`}
                  >
                    {poll.myVote && (
                      <span
                        className="absolute inset-y-0 left-0 transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: picked ? 'rgba(91,155,255,0.25)' : 'rgba(128,128,128,0.12)',
                        }}
                      />
                    )}
                    <span className="relative z-10 truncate">{label}</span>
                    {poll.myVote && (
                      <span className="relative z-10 text-[11px] font-mono-num shrink-0">{pct}%</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {post.caption && (
          <p className="text-sm leading-relaxed">
            <button
              type="button"
              onClick={() => onNavigate(`/profile/${post.author.username}`)}
              className="inline-flex items-center gap-1 font-semibold mr-1.5 hover:underline align-middle"
            >
              <span>{post.author.username}</span>
              {post.author.hasBadge && <VerifiedBadge size="xs" />}
            </button>
            <span><RichText text={post.caption} onNavigate={onNavigate} /></span>
          </p>
        )}

        {post.commentsCount > 0 && !commentsOpen && (
          <button
            type="button"
            onClick={toggleComments}
            className="text-xs ng-muted hover:opacity-80"
          >
            View all {post.commentsCount} {post.commentsCount === 1 ? 'comment' : 'comments'}
          </button>
        )}

        {commentsOpen && (
          <div className="pt-2">
            <CommentThreadList
              postId={post.id}
              comments={comments}
              loading={loadingComments}
              maxHeightClass="max-h-64"
              forceExpandParentId={forceExpandParentId}
              matchesHiddenWords={matchesHiddenWords}
              onReply={startReply}
              onCommentsChange={setComments}
              onCommentsCountChange={(count) => onUpdate({ ...post, commentsCount: count })}
              onNavigate={onNavigate}
              onError={setActionError}
            />
          </div>
        )}

        {/* Inline comment composer or disabled notice */}
        {post.commentsDisabled ? (
          <p className="pt-2.5 border-t ng-border text-xs ng-muted">Commenting is turned off for this post.</p>
        ) : (
          <div className="space-y-1.5">
            {replyingTo && (
              <div className="flex items-center justify-between px-2.5 py-1 rounded-lg ng-surface-alt border ng-border text-[11px]">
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
            {commentMentionQuery !== null && (
              <MentionDropdown
                query={commentMentionQuery}
                onSelect={(selected) => setCommentText((prev) => applyMentionSelection(prev, selected.username))}
              />
            )}
            {stickerPickerOpen && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1.5 px-1 border-t ng-border">
                {['🔥', '❤️', '😂', '👏', '😍', '😮', '💯', '🙌', '🎉', '⚽', '👑', '✨', '😎', '🤝'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      if (commentText.trim() || commentPhoto) {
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
            {(commentPhotoPreview || commentSticker || commentGifUrl) && (
              <div className="flex items-center gap-2 pt-2 border-t ng-border">
                {commentPhotoPreview && (
                  <div className="relative w-12 h-12 rounded-lg overflow-hidden border ng-border shrink-0">
                    <img src={commentPhotoPreview} alt="Selected comment photo" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={clearCommentPhoto}
                      aria-label="Remove photo"
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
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
            <form onSubmit={(e) => void submitComment(e)} className="pt-2.5 border-t ng-border flex items-center gap-1.5">
              <input
                ref={commentFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleCommentPhotoPick(e.target.files?.[0] || null)}
              />
              <button
                type="button"
                onClick={() => commentFileRef.current?.click()}
                aria-label="Attach photo to comment"
                title="Add photo"
                className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
              >
                <ImagePlus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setStickerPickerOpen((v) => !v);
                  setGifPickerOpen(false);
                }}
                aria-label="Add emoji sticker"
                title="Emoji stickers"
                className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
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
                className="px-1.5 py-0.5 rounded-md border ng-border text-[10px] font-extrabold tracking-tight ng-muted hover:opacity-100 shrink-0"
                style={gifPickerOpen ? { color: 'var(--ng-brand-blue)', borderColor: 'var(--ng-brand-blue)' } : undefined}
              >
                GIF
              </button>
              <button
                type="button"
                onClick={() => {
                  setCommentText((prev) => (prev.endsWith(' ') || prev.length === 0 ? `${prev}@` : `${prev} @`));
                  commentInputRef.current?.focus();
                }}
                aria-label="Mention a user"
                title="Mention @user"
                className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
              >
                <AtSign className="w-4 h-4" />
              </button>
              <input
                ref={commentInputRef}
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={replyingTo ? `Reply to @${replyingTo.username}...` : 'Add a comment...'}
                maxLength={500}
                className="flex-1 min-w-0 bg-transparent text-sm outline-none py-1 px-1"
                style={{ color: 'var(--ng-text)' }}
              />
              {(commentText.trim() || commentPhoto || commentSticker || commentGifUrl) && (
                <button
                  type="submit"
                  disabled={submittingComment}
                  className="text-xs font-semibold shrink-0 px-1 disabled:opacity-40"
                  style={{ color: 'var(--ng-brand-blue)' }}
                >
                  {replyingTo ? 'Reply' : 'Post'}
                </button>
              )}
            </form>
            {gifPickerOpen && (
              <div className="pt-2 border-t ng-border">
                <GiphyPickerSheet
                  selectedUrl={commentGifUrl}
                  onClear={() => setCommentGifUrl('')}
                  onClose={() => setGifPickerOpen(false)}
                  onSelect={(gifUrl) => {
                    if (commentText.trim() || commentPhoto) {
                      clearCommentPhoto();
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
        )}
      </div>

      {shareOpen && (
        <ShareModal
          post={post}
          onClose={() => setShareOpen(false)}
          onShared={(newCount) => onUpdate({ ...post, sharesCount: newCount })}
        />
      )}
      {likesOpen && (
        <UserListModal
          title="Likes"
          endpoint={`/api/posts/${post.id}/likes`}
          emptyText="No likes yet."
          onClose={() => setLikesOpen(false)}
          onNavigateProfile={(uname) => onNavigate(`/profile/${encodeURIComponent(uname)}`)}
        />
      )}
      {actionError && (
        <p className="px-4 pb-3 text-xs" style={{ color: 'var(--ng-danger)' }}>{actionError}</p>
      )}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setEditing(false)}>
          <form onSubmit={saveCaption} className="w-full max-w-md ng-surface border rounded-2xl p-5 space-y-3" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Edit caption</h2>
              <button type="button" onClick={() => setEditing(false)} aria-label="Close edit caption"><X className="w-4 h-4" /></button>
            </div>
            <textarea autoFocus maxLength={600} rows={4} value={captionDraft} onChange={(event) => setCaptionDraft(event.target.value)} className="w-full p-3 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none" />
            {editMentionQuery !== null && (
              <MentionDropdown
                query={editMentionQuery}
                onSelect={(selected) => setCaptionDraft((prev) => applyMentionSelection(prev, selected.username))}
              />
            )}
            <button type="submit" disabled={savingAction} className="w-full py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50">
              {savingAction ? 'Saving...' : 'Save caption'}
            </button>
          </form>
        </div>
      )}
      {reportOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setReportOpen(false)}>
          <form onSubmit={submitReport} className="w-full max-w-sm ng-surface border rounded-2xl p-5 space-y-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Report @{post.author.username}</h2>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close report dialog"><X className="w-4 h-4" /></button>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold ng-muted">Reason</span>
              <select value={reportReason} onChange={(event) => setReportReason(event.target.value as typeof reportReason)} className="w-full p-2.5 rounded-xl border ng-border ng-surface-alt text-sm">
                <option value="spam">Spam</option>
                <option value="harassment">Harassment</option>
                <option value="hate_or_abuse">Hate or abuse</option>
                <option value="impersonation">Impersonation</option>
                <option value="other">Other</option>
              </select>
            </label>
            <button type="submit" disabled={savingAction} className="w-full py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50">
              {savingAction ? 'Submitting...' : 'Submit report'}
            </button>
          </form>
        </div>
      )}
      {reachOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setReachOpen(false)}>
          <div className="w-full max-w-sm ng-surface border ng-border rounded-3xl p-5 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
                <h2 className="font-display text-lg font-bold">Post Reach</h2>
              </div>
              <button type="button" onClick={() => setReachOpen(false)} aria-label="Close Post Reach"><X className="w-4 h-4" /></button>
            </div>
            {reachLoading || !reachStats ? (
              <p className="text-xs ng-muted text-center py-8">Calculating reach...</p>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-2xl ng-surface-alt border ng-border">
                    <div className="text-[11px] ng-muted">Accounts reached</div>
                    <div className="text-xl font-bold font-mono-num mt-0.5">{formatCount(reachStats.accountsReached)}</div>
                  </div>
                  <div className="p-3 rounded-2xl ng-surface-alt border ng-border">
                    <div className="text-[11px] ng-muted">Engagement rate</div>
                    <div className="text-xl font-bold font-mono-num mt-0.5">{reachStats.engagementRate}%</div>
                  </div>
                </div>
                <div className="rounded-2xl ng-surface-alt border ng-border divide-y text-xs" style={{ borderColor: 'var(--ng-border)' }}>
                  {[
                    { label: 'Likes', value: reachStats.likesCount },
                    { label: 'Comments', value: reachStats.commentsCount },
                    { label: 'Reposts', value: reachStats.repostsCount },
                    { label: 'Shares', value: reachStats.sharesCount },
                    { label: 'Bookmarks', value: reachStats.savesCount },
                  ].map((row) => (
                    <div key={row.label} className="px-3.5 py-2.5 flex items-center justify-between">
                      <span className="ng-muted">{row.label}</span>
                      <span className="font-semibold font-mono-num">{formatCount(row.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-full sm:max-w-md ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-4 pb-6 space-y-3.5 max-h-[85vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto w-9 h-1 rounded-full bg-black/20 dark:bg-white/25" />

            {/* Top 3 Quick Action Tiles: Save · Remix · QR code */}
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={savingAction}
                onClick={() => {
                  setMenuOpen(false);
                  void toggleSaved();
                }}
                className="flex flex-col items-center justify-center gap-1.5 py-3.5 rounded-2xl ng-surface-alt border ng-border hover:opacity-85 transition-opacity min-h-[76px]"
              >
                <Bookmark
                  className="w-5 h-5"
                  fill={post.isSaved ? 'currentColor' : 'none'}
                  style={{ color: post.isSaved ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}
                />
                <span className="text-xs font-semibold">{post.isSaved ? 'Saved' : 'Save'}</span>
              </button>

              <button
                type="button"
                disabled={repostBusy || (post.allowReuse === false && !isSelf && !post.isReposted)}
                onClick={() => {
                  setMenuOpen(false);
                  void handleRepost();
                }}
                className="flex flex-col items-center justify-center gap-1.5 py-3.5 rounded-2xl ng-surface-alt border ng-border hover:opacity-85 transition-opacity disabled:opacity-40 min-h-[76px]"
              >
                <Repeat2
                  className="w-5 h-5"
                  style={{ color: post.isReposted ? '#22c55e' : 'var(--ng-text)' }}
                />
                <span className="text-xs font-semibold">{post.isReposted ? 'Remixed' : 'Remix'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setQrOpen(true);
                }}
                className="flex flex-col items-center justify-center gap-1.5 py-3.5 rounded-2xl ng-surface-alt border ng-border hover:opacity-85 transition-opacity min-h-[76px]"
              >
                <QrCode className="w-5 h-5" />
                <span className="text-xs font-semibold">QR code</span>
              </button>
            </div>

            {/* Action Rows */}
            <div className="space-y-0.5 text-sm">
              <button
                type="button"
                onClick={() => void shareExternally()}
                className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>Share externally</span>
              </button>

              <button
                type="button"
                onClick={copyPostLink}
                className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
              >
                {copiedLink ? (
                  <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                ) : (
                  <Link2 className="w-4 h-4 shrink-0" />
                )}
                <span>{copiedLink ? 'Link copied!' : 'Copy link'}</span>
              </button>

              {post.caption && (
                <button
                  type="button"
                  onClick={copyPostCaption}
                  className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                >
                  {copiedCaption ? (
                    <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" />
                  )}
                  <span>{copiedCaption ? 'Caption copied!' : 'Copy caption'}</span>
                </button>
              )}

              {activeSlide.url && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void downloadWatermarkedMedia(
                      activeSlide.url,
                      activeSlide.kind,
                      post.author.username,
                      `nanogram-post-${post.id}`
                    );
                  }}
                  className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px] text-left"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{activeSlide.kind === 'video' ? 'Download watermarked video' : 'Save watermarked photo'}</span>
                </button>
              )}

              {isSelf && (
                <>
                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void updatePostSettings({ isArchived: !post.isArchived })}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <Archive className="w-4 h-4 shrink-0" />
                    <span>{post.isArchived ? 'Unarchive post' : 'Archive'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void updatePostSettings({ hideLikes: !post.hideLikes })}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    {post.hideLikes ? <Eye className="w-4 h-4 shrink-0" /> : <HeartOff className="w-4 h-4 shrink-0" />}
                    <span>{post.hideLikes ? 'Show like count' : 'Hide like count'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void updatePostSettings({ hideShares: !post.hideShares })}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    {post.hideShares ? <Eye className="w-4 h-4 shrink-0" /> : <Send className="w-4 h-4 shrink-0" />}
                    <span>{post.hideShares ? 'Show share count' : 'Hide share count'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void toggleViewsVisibility()}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    {post.isViewsPublic ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
                    <span>
                      {post.isViewsPublic ? 'Hide view count from others' : 'Show view count to everyone'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void openViewersModal();
                    }}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <Eye className="w-4 h-4 shrink-0 text-[#00D4FF]" />
                    <span>Who viewed ({formatCount(liveViewsCount)})</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void updatePostSettings({ commentsDisabled: !post.commentsDisabled })}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    {post.commentsDisabled ? (
                      <MessageCircle className="w-4 h-4 shrink-0" />
                    ) : (
                      <MessageCircleOff className="w-4 h-4 shrink-0" />
                    )}
                    <span>{post.commentsDisabled ? 'Turn on commenting' : 'Turn off commenting'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void togglePinPost()}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <Pin className="w-4 h-4 shrink-0" />
                    <span>{post.isPinned ? 'Unpin from profile' : 'Pin to profile'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCaptionDraft(post.caption);
                      setEditing(true);
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <Pencil className="w-4 h-4 shrink-0" />
                    <span>Edit</span>
                  </button>

                  {activeSlide.kind !== 'video' && (
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() =>
                        void updatePostSettings({ fitMode: photoFitContain ? 'cover' : 'contain' })
                      }
                      className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                    >
                      <Maximize2 className="w-4 h-4 shrink-0" />
                      <span>
                        Adjust preview ({photoFitContain ? 'Switch to Fill' : 'Switch to Fit'})
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void openPostReach()}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <BarChart3 className="w-4 h-4 shrink-0" />
                    <span>View Nanogram Reach</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void updatePostSettings({ allowReuse: !(post.allowReuse !== false) })}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>{post.allowReuse === false ? 'Allow reuse' : 'Turn off reuse'}</span>
                  </button>
                </>
              )}

              {canDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-2 px-2 py-2">
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() => void deletePost()}
                      className="flex-1 px-3 py-2.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                    >
                      {savingAction ? 'Deleting…' : 'Confirm delete'}
                    </button>
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() => setConfirmDelete(false)}
                      className="px-3 py-2.5 rounded-xl text-xs ng-muted hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => setConfirmDelete(true)}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-rose-500/10 disabled:opacity-50 min-h-[44px]"
                    style={{ color: 'var(--ng-danger)' }}
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Delete</span>
                  </button>
                )
              )}

              {!isSelf && (
                <>
                  {confirmBlock ? (
                    <div className="flex items-center gap-2 px-2 py-2">
                      <button
                        type="button"
                        disabled={savingAction}
                        onClick={() => void blockAuthor()}
                        className="flex-1 px-3 py-2.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                      >
                        Block @{post.author.username}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBlock(false)}
                        className="px-3 py-2.5 rounded-xl text-xs ng-muted hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() => setConfirmBlock(true)}
                      className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50 min-h-[44px]"
                    >
                      <ShieldOff className="w-4 h-4 shrink-0" />
                      <span>Block @{post.author.username}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setReportOpen(true);
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 min-h-[44px]"
                  >
                    <Flag className="w-4 h-4 shrink-0" />
                    <span>Report account</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {qrOpen && <PostQrModal post={post} onClose={() => setQrOpen(false)} />}
      {viewersOpen && isSelf && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setViewersOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[75vh] flex flex-col"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold flex items-center gap-2">
                  <Eye className="w-4 h-4 text-[#00D4FF]" />
                  <span>Who viewed</span>
                </h3>
                <p className="text-[11px] ng-muted">
                  {formatCount(liveViewsCount)} distinct {liveViewsCount === 1 ? 'viewer' : 'viewers'} ·{' '}
                  {post.isViewsPublic ? 'Count is public' : 'Only you can see this'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewersOpen(false)}
                aria-label="Close viewers list"
                className="p-1.5 rounded-full ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {viewersLoading ? (
                <p className="text-xs ng-muted text-center py-6">Loading viewers…</p>
              ) : viewersList.length === 0 ? (
                <p className="text-xs ng-muted text-center py-6">No viewers recorded yet.</p>
              ) : (
                viewersList.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setViewersOpen(false);
                      onNavigate(`/profile/${encodeURIComponent(v.username)}`);
                    }}
                    className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-white/5 text-left"
                  >
                    <Avatar src={v.avatarUrl} name={v.displayName} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-sm font-semibold">
                        <span className="truncate">{v.displayName}</span>
                        {v.hasBadge && <VerifiedBadge size="xs" />}
                      </div>
                      <div className="text-[11px] ng-muted truncate">@{v.username}</div>
                    </div>
                    <span className="text-[10px] ng-muted shrink-0">
                      {formatRelativeTime(v.viewedAt)}
                    </span>
                  </button>
                ))
              )}
            </div>

            <button
              type="button"
              disabled={savingAction}
              onClick={() => void toggleViewsVisibility()}
              className="w-full py-2.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold hover:opacity-90 flex items-center justify-center gap-2"
            >
              {post.isViewsPublic ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>
                {post.isViewsPublic ? 'Make view count private' : 'Show view count to everyone'}
              </span>
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
