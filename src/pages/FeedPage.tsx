import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { ImagePlus, RefreshCw } from 'lucide-react';
import { ChronicleBar } from '../components/ChronicleBar';
import { ChronicleViewer } from '../components/ChronicleViewer';
import { NotesBar } from '../components/NotesBar';
import { PostCard } from '../components/PostCard';
import { RightRail } from '../components/RightRail';
import { apiRequest } from '../lib/api';
import {
  isDataSaverEnabled,
  loadFeedSnapshot,
  saveFeedSnapshot,
} from '../lib/offlineCache';
import type { ChronicleGroup, ChronicleItem, PostItem } from '../types';

interface FeedPageProps {
  refreshKey: number;
  onRefresh?: () => void;
  onNavigate: (path: string) => void;
  onOpenCreate: (mode: 'post' | 'chronicle' | 'insight') => void;
}

export function FeedPage({ refreshKey, onRefresh, onNavigate, onOpenCreate }: FeedPageProps) {
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [chronicles, setChronicles] = useState<ChronicleGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeChronicleIdx, setActiveChronicleIdx] = useState<number | null>(null);
  const [followingOnly, setFollowingOnly] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [showingCached, setShowingCached] = useState(false);
  const [dataSaver] = useState(() => isDataSaverEnabled());
  const touchStartYRef = useRef<number | null>(null);

  const loadFeed = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const [postRes, chronRes] = await Promise.all([
        apiRequest<{ posts: PostItem[] }>(`/api/posts${followingOnly ? '?feed=following' : ''}`),
        apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles'),
      ]);
      setPosts(postRes.posts);
      setChronicles(chronRes.groups);
      setShowingCached(false);
      if (!followingOnly) {
        saveFeedSnapshot(postRes.posts, chronRes.groups);
      }
    } catch {
      const cached = loadFeedSnapshot();
      if (cached) {
        setPosts(cached.posts);
        setChronicles(cached.chronicles);
        setShowingCached(true);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [followingOnly]);

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed, refreshKey]);

  const triggerRefresh = useCallback(() => {
    if (refreshing || loading) return;
    onRefresh?.();
    void loadFeed(true);
  }, [loading, loadFeed, onRefresh, refreshing]);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (window.scrollY <= 2 && e.touches.length === 1) {
      touchStartYRef.current = e.touches[0].clientY;
    } else {
      touchStartYRef.current = null;
    }
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null || window.scrollY > 2) return;
    const delta = e.touches[0].clientY - touchStartYRef.current;
    if (delta > 0) {
      setPullDistance(Math.min(delta * 0.55, 84));
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (pullDistance >= 56) {
      triggerRefresh();
    }
    touchStartYRef.current = null;
    setPullDistance(0);
  };

  const handleUpdatePost = (updated: PostItem) => {
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id === updated.id) return updated;
        if (p.author.id === updated.author.id && p.author.isNantagged !== updated.author.isNantagged) {
          return { ...p, author: { ...p.author, isNantagged: updated.author.isNantagged } };
        }
        return p;
      })
    );
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="flex justify-center gap-8 px-4 py-5 lg:py-8 max-w-[1040px] mx-auto"
    >
      <div className="w-full max-w-[620px] space-y-5">
        {(pullDistance > 8 || refreshing) && (
          <div
            className="flex items-center justify-center gap-2 text-xs font-medium ng-muted overflow-hidden transition-all"
            style={{ height: refreshing ? 36 : Math.max(0, pullDistance * 0.65) }}
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>
              {refreshing
                ? 'Refreshing feed...'
                : pullDistance >= 56
                  ? 'Release to refresh'
                  : 'Pull down to refresh'}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2" role="tablist" aria-label="Feed">
            {[
              { label: 'For you', selected: !followingOnly, onClick: () => setFollowingOnly(false) },
              { label: 'Following', selected: followingOnly, onClick: () => setFollowingOnly(true) },
            ].map((tab) => (
              <button
                key={tab.label}
                type="button"
                role="tab"
                aria-selected={tab.selected}
                onClick={tab.onClick}
                className="px-4 py-2 rounded-full text-sm font-semibold transition-colors"
                style={{
                  backgroundColor: tab.selected ? 'var(--ng-accent)' : 'var(--ng-surface-alt)',
                  color: tab.selected ? 'var(--ng-accent-fg)' : 'var(--ng-text-muted)',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={triggerRefresh}
            disabled={refreshing || loading}
            aria-label="Refresh feed"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full border ng-border text-xs font-semibold ng-muted hover:opacity-80 disabled:opacity-50 min-h-[38px]"
            style={{ backgroundColor: 'var(--ng-surface-alt)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>

        {(showingCached || dataSaver) && (
          <div className="px-3.5 py-2 rounded-xl border ng-border ng-surface-alt text-[11px] font-medium ng-muted flex items-center justify-between gap-2">
            <span>
              {showingCached
                ? 'Zero-data mode: showing your saved feed from this device.'
                : 'Data-Saver mode is on to help reduce Safaricom/Airtel mobile data usage.'}
            </span>
          </div>
        )}

        <NotesBar
          onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
          onReplyInMessages={(username) => onNavigate(`/profile/${username}`)}
        />

        <ChronicleBar
          groups={chronicles}
          onOpenGroup={(idx) => setActiveChronicleIdx(idx)}
          onAddChronicle={() => onOpenCreate('chronicle')}
        />

        {loading ? (
          <div className="space-y-5">
            {[1, 2].map((n) => (
              <div key={n} className="ng-surface border rounded-2xl overflow-hidden animate-pulse">
                <div className="p-4 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full ng-surface-alt" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-3 w-28 rounded ng-surface-alt" />
                    <div className="h-2.5 w-20 rounded ng-surface-alt" />
                  </div>
                </div>
                <div className="aspect-[4/3] ng-surface-alt" />
                <div className="p-4 h-16" />
              </div>
            ))}
          </div>
        ) : posts.length === 0 ? (
          <div className="ng-surface border rounded-2xl p-10 text-center space-y-3">
            <ImagePlus className="w-9 h-9 mx-auto ng-muted" />
            <h2 className="font-display text-lg font-bold">
              {followingOnly ? 'Your Following feed is quiet' : 'Your feed is quiet'}
            </h2>
            <p className="text-sm ng-muted max-w-xs mx-auto">
              {followingOnly
                ? 'Follow accounts to see their posts here.'
                : 'Share your first photo or video post to kick off Nanogram.'}
            </p>
            <button
              type="button"
              onClick={() => followingOnly ? onNavigate('/search') : onOpenCreate('post')}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px]"
            >
              {followingOnly ? 'Find people' : 'Create First Post'}
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                onNavigate={onNavigate}
                onUpdate={handleUpdatePost}
                onDelete={(postId) => setPosts((prev) => prev.filter((item) => item.id !== postId))}
              />
            ))}
          </div>
        )}
      </div>

      <RightRail onNavigate={onNavigate} />

      {activeChronicleIdx !== null && (
        <ChronicleViewer
          groups={chronicles}
          initialGroupIndex={activeChronicleIdx}
          onClose={() => setActiveChronicleIdx(null)}
          onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
          onNavigateTag={(tag) => onNavigate(`/search/tag/${encodeURIComponent(tag)}`)}
          onUpdateItem={(userId: number, itemId: number, patch: Partial<ChronicleItem>) => {
            setChronicles((prev) =>
              prev.map((group) =>
                group.user.id !== userId
                  ? group
                  : {
                      ...group,
                      items: group.items.map((item) =>
                        item.id === itemId ? { ...item, ...patch } : item
                      ),
                    }
              )
            );
          }}
        />
      )}
    </div>
  );
}
