import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bookmark, Clapperboard, Heart, MessageSquare, MoreHorizontal, RefreshCw, Send, Volume2, VolumeX, X } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { ShareModal } from '../components/ShareModal';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import type { CommentItem, PostItem } from '../types';

interface InsightsPageProps {
  refreshKey: number;
  onNavigate: (path: string) => void;
  onOpenCreate: (mode: 'post' | 'chronicle' | 'insight') => void;
}

export function InsightsPage({ refreshKey, onNavigate, onOpenCreate }: InsightsPageProps) {
  const { user } = useAuth();
  const [insights, setInsights] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sharePost, setSharePost] = useState<PostItem | null>(null);
  const [commentPost, setCommentPost] = useState<PostItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentBody, setCommentBody] = useState('');
  const [soundEnabledId, setSoundEnabledId] = useState<number | null>(null);

  const loadInsights = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await apiRequest<{ insights: PostItem[] }>('/api/insights');
      setInsights(res.insights);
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

  const handleLike = async (item: PostItem) => {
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
  };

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
      setInsights((prev) => prev.map((post) => post.id === item.id ? { ...post, isSaved: res.isSaved } : post));
    } catch {
      return;
    }
  };

  const editInsightCaption = async (item: PostItem) => {
    const caption = window.prompt('Edit caption', item.caption);
    if (caption === null || caption.length > 600) return;
    try {
      const res = await apiRequest<{ caption: string }>(`/api/posts/${item.id}`, {
        method: 'PATCH',
        body: { caption },
      });
      setInsights((prev) => prev.map((post) => post.id === item.id ? { ...post, caption: res.caption } : post));
    } catch {
      return;
    }
  };

  const deleteInsight = async (item: PostItem) => {
    if (!window.confirm('Delete this Insight? This cannot be undone.')) return;
    try {
      await apiRequest(`/api/posts/${item.id}`, { method: 'DELETE' });
      setInsights((prev) => prev.filter((post) => post.id !== item.id));
    } catch {
      return;
    }
  };

  const openComments = async (item: PostItem) => {
    setCommentPost(item);
    setComments([]);
    try {
      const res = await apiRequest<{ comments: CommentItem[] }>(`/api/posts/${item.id}/comments`);
      setComments(res.comments);
    } catch {
      // ignore
    }
  };

  const submitComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!commentPost || !commentBody.trim()) return;
    try {
      const res = await apiRequest<{ comment: CommentItem; commentsCount: number }>(
        `/api/posts/${commentPost.id}/comments`,
        { method: 'POST', body: { body: commentBody.trim() } }
      );
      setComments((prev) => [...prev, res.comment]);
      setCommentBody('');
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
            Upload a short vertical video or frame to start the Insights reel stream.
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
    <div className="h-[calc(100vh-110px)] lg:h-screen overflow-y-auto snap-y snap-mandatory no-scrollbar flex flex-col items-center py-0 lg:py-6 gap-0 lg:gap-6">
      {insights.map((item) => (
        <section
          key={item.id}
          className="snap-center shrink-0 w-full h-[calc(100vh-110px)] lg:w-[420px] lg:h-[calc(100vh-48px)] lg:max-h-[820px] lg:rounded-3xl overflow-hidden relative bg-zinc-950 border-0 lg:border ng-border"
        >
          <MediaFrame
            src={item.mediaUrl}
            kind={item.mediaKind}
            alt={item.caption || item.author.displayName}
            className="w-full h-full object-cover"
            autoPlay
            muted={soundEnabledId !== item.id}
            loop
            controls={item.mediaKind === 'video'}
          />

          <button
            type="button"
            onClick={() => void loadInsights(true)}
            disabled={refreshing}
            aria-label="Refresh Insights"
            className="absolute top-4 left-4 z-10 min-w-[44px] min-h-[44px] rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm disabled:opacity-60"
          >
            <RefreshCw className={`w-5 h-5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          {item.mediaKind === 'video' && (
            <button
              type="button"
              onClick={() => setSoundEnabledId((current) => current === item.id ? null : item.id)}
              aria-label={soundEnabledId === item.id ? 'Mute Insight' : 'Unmute Insight'}
              aria-pressed={soundEnabledId === item.id}
              className="absolute top-4 right-4 z-10 min-w-[44px] min-h-[44px] rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm"
            >
              {soundEnabledId === item.id ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
            </button>
          )}

          {/* Bottom Scrim + Author / Caption */}
          <div className="absolute inset-x-0 bottom-0 p-5 pr-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white space-y-2.5">
            <div className="flex items-center gap-2.5">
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
                  <div className="text-[11px] text-white/75 font-mono-num">
                    {formatRelativeTime(item.createdAt)}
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

            {item.caption && (
              <p className="text-sm leading-relaxed text-white/95 line-clamp-3">{item.caption}</p>
            )}
          </div>

          {/* Right Vertical Engagement Rail */}
          <div className="absolute right-3.5 bottom-6 flex flex-col items-center gap-5 text-white">
            <button type="button" onClick={() => toggleSave(item)} aria-label={item.isSaved ? 'Unsave Insight' : 'Save Insight'} className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center">
              <Bookmark className="w-7 h-7 drop-shadow" fill={item.isSaved ? 'currentColor' : 'none'} />
              <span className="text-[10px]">{item.isSaved ? 'Saved' : 'Save'}</span>
            </button>
            {user?.id === item.author.id && (
              <button type="button" onClick={() => editInsightCaption(item)} aria-label="Edit Insight caption" className="min-w-[44px] min-h-[44px] flex items-center justify-center">
                <MoreHorizontal className="w-7 h-7 drop-shadow" />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleLike(item)}
              className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center"
              aria-label="Like Insight"
            >
              <Heart
                className="w-7 h-7 drop-shadow"
                fill={item.isLiked ? '#ff453a' : 'none'}
                stroke={item.isLiked ? '#ff453a' : 'currentColor'}
              />
              <span className="text-xs font-mono-num">{formatCount(item.likesCount)}</span>
            </button>

            <button
              type="button"
              onClick={() => openComments(item)}
              className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center"
              aria-label="Comments"
            >
              <MessageSquare className="w-7 h-7 drop-shadow" />
              <span className="text-xs font-mono-num">{formatCount(item.commentsCount)}</span>
            </button>

            <button
              type="button"
              onClick={() => setSharePost(item)}
              className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center"
              aria-label="Share Insight"
            >
              <Send className="w-7 h-7 drop-shadow" />
              <span className="text-xs font-mono-num">{formatCount(item.sharesCount)}</span>
            </button>
            {user?.id === item.author.id && (
              <button type="button" onClick={() => deleteInsight(item)} aria-label="Delete Insight" className="min-w-[44px] min-h-[44px] flex items-center justify-center text-red-200">
                <X className="w-6 h-6 drop-shadow" />
              </button>
            )}
          </div>
        </section>
      ))}

      {sharePost && (
        <ShareModal
          post={sharePost}
          onClose={() => setSharePost(null)}
          onShared={(newCount) =>
            setInsights((prev) =>
              prev.map((i) => (i.id === sharePost.id ? { ...i, sharesCount: newCount } : i))
            )
          }
        />
      )}

      {commentPost && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCommentPost(null)}
        >
          <div
            className="w-full sm:max-w-md ng-surface border rounded-t-3xl sm:rounded-2xl p-5 flex flex-col gap-4 max-h-[75vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Comments</h2>
              <button
                type="button"
                onClick={() => setCommentPost(null)}
                aria-label="Close comments"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center ng-muted"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 min-h-[120px]">
              {comments.length === 0 ? (
                <p className="text-xs ng-muted text-center py-6">No comments yet.</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="flex items-start gap-2.5 text-xs">
                    <Avatar src={c.author.avatarUrl} name={c.author.displayName} size="xs" />
                    <div>
                      <span className="inline-flex items-center gap-1 font-semibold mr-1.5 align-middle">
                        {c.author.username}
                        {c.author.hasBadge && <VerifiedBadge size="xs" />}
                      </span>
                      <span>{c.body}</span>
                      <div className="text-[11px] ng-muted font-mono-num mt-0.5">
                        {formatRelativeTime(c.createdAt)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={submitComment} className="flex gap-2">
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                style={{ color: 'var(--ng-text)' }}
              />
              <button
                type="submit"
                disabled={!commentBody.trim()}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-40"
              >
                Post
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
