import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Bookmark,
  Clapperboard,
  Heart,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Repeat2,
  Send,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { ShareModal } from '../components/ShareModal';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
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
  const { preferences } = usePreferences();
  const [insights, setInsights] = useState<PostItem[]>([]);
  const [feedTab, setFeedTab] = useState<'all' | 'friends'>('all');
  const [sortMode, setSortMode] = useState<'latest' | 'liked' | 'discussed'>('latest');
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sharePost, setSharePost] = useState<PostItem | null>(null);
  const [commentPost, setCommentPost] = useState<PostItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentBody, setCommentBody] = useState('');
  const [soundEnabledId, setSoundEnabledId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [editingInsight, setEditingInsight] = useState<PostItem | null>(null);
  const [editCaptionDraft, setEditCaptionDraft] = useState('');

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
      if (!res.isSaved) {
        void apiRequest(`/api/saved-collections/${item.id}`, { method: 'DELETE' }).catch(() => {});
      }
    } catch {
      return;
    }
  };

  const editInsightCaption = (item: PostItem) => {
    setEditingInsight(item);
    setEditCaptionDraft(item.caption);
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
      setEditingInsight(null);
    } catch {
      return;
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
        <div className="h-full overflow-y-auto snap-y snap-mandatory no-scrollbar flex flex-col items-center py-0 lg:py-6 gap-0 lg:gap-6">
      {visibleInsights.map((item) => (
        <section
          key={item.id}
          className="snap-center shrink-0 w-full h-[calc(100vh-110px)] lg:w-[420px] lg:h-[calc(100vh-48px)] lg:max-h-[820px] lg:rounded-3xl overflow-hidden relative bg-black border-0 lg:border ng-border"
        >
          <div className={item.mediaKind === 'video' ? 'w-full h-full pt-12 pb-20 flex items-center justify-center bg-black' : 'w-full h-full bg-black'}>
            <MediaFrame
              src={item.mediaUrl}
              kind={item.mediaKind}
              alt={item.caption || item.author.displayName}
              className="w-full h-full object-contain bg-black"
              autoPlay
              muted={soundEnabledId !== item.id}
              loop
              controls={item.mediaKind === 'video'}
            />
          </div>

          {item.mediaKind === 'video' && (
            <button
              type="button"
              onClick={() => setSoundEnabledId((current) => current === item.id ? null : item.id)}
              aria-label={soundEnabledId === item.id ? 'Mute Insight' : 'Unmute Insight'}
              aria-pressed={soundEnabledId === item.id}
              className="absolute top-16 right-4 z-10 min-w-[40px] min-h-[40px] rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm"
            >
              {soundEnabledId === item.id ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          )}

          {/* Bottom Scrim + Author / Caption */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 p-5 pr-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white space-y-2.5">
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
              {!preferences.hideLikeCounts && (
                <span className="text-xs font-mono-num">{formatCount(item.likesCount)}</span>
              )}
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
              onClick={() => void handleRepost(item)}
              className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center"
              aria-label={item.isReposted ? 'Undo Repost' : 'Repost Insight'}
              style={{ color: item.isReposted ? '#22c55e' : '#ffffff' }}
            >
              <Repeat2 className="w-7 h-7 drop-shadow" />
              <span className="text-xs font-mono-num">{formatCount(item.repostsCount || 0)}</span>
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
            {(user?.id === item.author.id || user?.role === 'admin') && (
              <button
                type="button"
                onClick={() => void deleteInsight(item)}
                aria-label={confirmDeleteId === item.id ? 'Confirm delete Insight' : 'Delete Insight'}
                className={
                  confirmDeleteId === item.id
                    ? 'px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold shadow'
                    : 'min-w-[44px] min-h-[44px] flex items-center justify-center text-red-200'
                }
              >
                {confirmDeleteId === item.id ? 'Delete?' : <X className="w-6 h-6 drop-shadow" />}
              </button>
            )}
          </div>
        </section>
      ))}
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
