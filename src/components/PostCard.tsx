import { useRef, useState, type FormEvent } from 'react';
import { BarChart3, Bookmark, Check, ChevronLeft, ChevronRight, Flag, Heart, Link2, MapPin, MessageCircle, MoreHorizontal, Pencil, Pin, Repeat2, Send, ShieldOff, Tag, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import type { CommentItem, PostItem } from '../types';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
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
}

export function PostCard({ post, onNavigate, onUpdate, onDelete, defaultOpenComments = false }: PostCardProps) {
  const { user } = useAuth();
  const { preferences, matchesHiddenWords } = usePreferences();
  const [repostBusy, setRepostBusy] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(defaultOpenComments);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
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
  const [showTags, setShowTags] = useState(false);
  const [likesOpen, setLikesOpen] = useState(false);
  const [collectionBarOpen, setCollectionBarOpen] = useState(false);
  const [selectedCollection, setSelectedCollection] = useState('Saved');
  const [collectionNotice, setCollectionNotice] = useState('');
  const [slideIndex, setSlideIndex] = useState(0);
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

  const isSelf = user?.id === post.author.id;
  const canDelete = isSelf || user?.role === 'admin';
  const taggedUsers = post.taggedUsers ?? [];
  const slides =
    post.mediaGallery && post.mediaGallery.length > 0
      ? post.mediaGallery
      : [{ url: post.mediaUrl, kind: post.mediaKind }];
  const activeSlide = slides[Math.min(slideIndex, slides.length - 1)] || slides[0];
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

  const submitComment = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || submittingComment) return;
    setSubmittingComment(true);
    try {
      const res = await apiRequest<{ comment: CommentItem; commentsCount: number }>(
        `/api/posts/${post.id}/comments`,
        { method: 'POST', body: { body: trimmed } }
      );
      setComments((prev) => [...prev, res.comment]);
      setCommentText('');
      if (!commentsOpen) setCommentsOpen(true);
      onUpdate({ ...post, commentsCount: res.commentsCount });
    } catch {
      // ignore
    } finally {
      setSubmittingComment(false);
    }
  };

  const deleteComment = async (commentId: number) => {
    try {
      const res = await apiRequest<{ ok: boolean; commentsCount: number }>(
        `/api/posts/${post.id}/comments/${commentId}`,
        { method: 'DELETE' }
      );
      setComments((prev) => prev.filter((item) => item.id !== commentId));
      onUpdate({ ...post, commentsCount: res.commentsCount });
    } catch (err) {
      setActionError((err as Error).message);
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
    const shareUrl = `${window.location.origin}/post/${post.id}`;
    void navigator.clipboard
      ?.writeText(shareUrl)
      .then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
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
    <article className="ng-surface border rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${post.author.username}`)}
            className="flex items-center gap-3 min-w-0 text-left"
          >
            <Avatar src={post.author.avatarUrl} name={post.author.displayName} size="sm" ring />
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
              setMenuOpen((open) => !open);
              setConfirmDelete(false);
              setConfirmBlock(false);
            }}
            aria-label="Post actions"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full ng-muted"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-9 z-20 min-w-48 ng-surface border ng-border rounded-xl shadow-lg p-1.5 space-y-0.5">
              <button
                type="button"
                onClick={copyPostLink}
                className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Link2 className="w-3.5 h-3.5" />}
                {copiedLink ? 'Link copied!' : 'Copy link'}
              </button>
              {isSelf && (
                <>
                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => void togglePinPost()}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Pin className="w-3.5 h-3.5" /> {post.isPinned ? 'Unpin from profile' : 'Pin to profile'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPostReach()}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <BarChart3 className="w-3.5 h-3.5" /> View Post Reach
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCaptionDraft(post.caption);
                      setEditing(true);
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit caption
                  </button>
                </>
              )}
              {canDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-1 px-1.5 py-1">
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() => void deletePost()}
                      className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                    >
                      {savingAction ? 'Deleting…' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() => setConfirmDelete(false)}
                      className="px-2 py-1.5 rounded-lg text-xs ng-muted hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={savingAction}
                    onClick={() => setConfirmDelete(true)}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-rose-500/10 disabled:opacity-50"
                    style={{ color: 'var(--ng-danger)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete post
                  </button>
                )
              )}
              {!isSelf && (
                <>
                  {confirmBlock ? (
                    <div className="flex items-center gap-1 px-1.5 py-1">
                      <button
                        type="button"
                        disabled={savingAction}
                        onClick={() => void blockAuthor()}
                        className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                      >
                        Block
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBlock(false)}
                        className="px-2 py-1.5 rounded-lg text-xs ng-muted hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={savingAction}
                      onClick={() => setConfirmBlock(true)}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
                    >
                      <ShieldOff className="w-3.5 h-3.5" /> Block @{post.author.username}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setReportOpen(true);
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Flag className="w-3.5 h-3.5" /> Report account
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Media with FrameStack carousel & double-tap heart animation */}
      <div
        className={
          activeSlide.kind === 'video'
            ? 'w-full bg-black overflow-hidden relative select-none flex items-center justify-center'
            : 'w-full aspect-[4/4] sm:aspect-[4/3.6] bg-black/5 overflow-hidden relative select-none'
        }
        onClick={handleMediaDoubleTap}
      >
        <MediaFrame
          key={activeSlide.url}
          src={activeSlide.url}
          kind={activeSlide.kind}
          alt={post.caption || post.author.displayName}
          className={
            activeSlide.kind === 'video'
              ? 'w-full h-auto max-h-[75vh] object-contain block'
              : 'w-full h-full object-cover'
          }
        />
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

      {/* Instagram-style Actions & Copy */}
      <div className="px-4 pt-3 pb-3.5 space-y-2">
        <div className="flex items-center gap-3.5 sm:gap-4">
          <button
            type="button"
            onClick={() => sendLikeRequest(false)}
            className="min-h-[34px] inline-flex items-center gap-1.5 transition-transform active:scale-90"
            style={{ color: post.isLiked ? 'var(--ng-like)' : 'var(--ng-text)' }}
            aria-label={post.isLiked ? 'Unlike post' : 'Like post'}
          >
            <Heart className="w-[23px] h-[23px]" fill={post.isLiked ? 'currentColor' : 'none'} strokeWidth={1.9} />
            {!preferences.hideLikeCounts && post.likesCount > 0 && (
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
            disabled={repostBusy}
            onClick={() => void handleRepost()}
            className="min-h-[34px] inline-flex items-center gap-1.5 transition-transform active:scale-90 disabled:opacity-50"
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
            {!preferences.hideLikeCounts && post.sharesCount > 0 && (
              <span className="text-[13px] font-semibold font-mono-num">{formatCount(post.sharesCount)}</span>
            )}
          </button>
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

        {!preferences.hideLikeCounts && (
          <div className="text-sm font-semibold font-mono-num flex items-center">
            <button
              type="button"
              disabled={post.likesCount === 0}
              onClick={() => setLikesOpen(true)}
              className="hover:underline disabled:no-underline disabled:cursor-default"
            >
              {formatCount(post.likesCount)} {post.likesCount === 1 ? 'like' : 'likes'}
            </button>
            {post.sharesCount > 0 && (
              <span className="ng-muted font-normal ml-2">
                · {formatCount(post.sharesCount)} {post.sharesCount === 1 ? 'share' : 'shares'}
              </span>
            )}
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
          <div className="pt-2 space-y-2.5 max-h-52 overflow-y-auto pr-1">
            {loadingComments ? (
              <p className="text-xs ng-muted">Loading comments...</p>
            ) : comments.length === 0 ? (
              <p className="text-xs ng-muted">No comments yet. Say something nice.</p>
            ) : (
              comments
                .filter((comment) => !matchesHiddenWords(comment.body))
                .map((comment) => (
                <div key={comment.id} className="flex items-start gap-2.5 text-xs">
                  <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} size="xs" />
                  <div className="min-w-0 flex-1">
                    <span className="inline-flex items-center gap-1 font-semibold mr-1.5 align-middle">
                      <span>{comment.author.username}</span>
                      {comment.author.hasBadge && <VerifiedBadge size="xs" />}
                    </span>
                    <span className="leading-relaxed">
                      <RichText text={comment.body} onNavigate={onNavigate} />
                    </span>
                    <div className="text-[11px] ng-muted font-mono-num mt-0.5">
                      {formatRelativeTime(comment.createdAt)}
                    </div>
                  </div>
                  {comment.canDelete && (
                    <button
                      type="button"
                      onClick={() => void deleteComment(comment.id)}
                      aria-label="Delete comment"
                      className="p-1 ng-muted hover:opacity-100 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Inline Instagram-style borderless comment bar with @mention autocomplete */}
        <div className="space-y-1.5">
          {commentMentionQuery !== null && (
            <MentionDropdown
              query={commentMentionQuery}
              onSelect={(selected) => setCommentText((prev) => applyMentionSelection(prev, selected.username))}
            />
          )}
          <form onSubmit={submitComment} className="pt-2.5 border-t ng-border flex items-center gap-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Add a comment..."
              maxLength={500}
              className="flex-1 bg-transparent text-sm outline-none py-1"
              style={{ color: 'var(--ng-text)' }}
            />
            {commentText.trim() && (
              <button
                type="submit"
                disabled={submittingComment}
                className="text-xs font-semibold shrink-0 disabled:opacity-40"
                style={{ color: 'var(--ng-brand-blue)' }}
              >
                Post
              </button>
            )}
          </form>
        </div>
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
    </article>
  );
}
