import { useCallback, useEffect, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { ChronicleBar } from '../components/ChronicleBar';
import { ChronicleViewer } from '../components/ChronicleViewer';
import { PostCard } from '../components/PostCard';
import { RightRail } from '../components/RightRail';
import { apiRequest } from '../lib/api';
import type { ChronicleGroup, ChronicleItem, PostItem } from '../types';

interface FeedPageProps {
  refreshKey: number;
  onNavigate: (path: string) => void;
  onOpenCreate: (mode: 'post' | 'chronicle' | 'insight') => void;
}

export function FeedPage({ refreshKey, onNavigate, onOpenCreate }: FeedPageProps) {
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [chronicles, setChronicles] = useState<ChronicleGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeChronicleIdx, setActiveChronicleIdx] = useState<number | null>(null);
  const [followingOnly, setFollowingOnly] = useState(false);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const [postRes, chronRes] = await Promise.all([
        apiRequest<{ posts: PostItem[] }>(`/api/posts${followingOnly ? '?feed=following' : ''}`),
        apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles'),
      ]);
      setPosts(postRes.posts);
      setChronicles(chronRes.groups);
    } catch {
      // ignore error
    } finally {
      setLoading(false);
    }
  }, [followingOnly]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed, refreshKey]);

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
    <div className="flex justify-center gap-8 px-4 py-5 lg:py-8 max-w-[1040px] mx-auto">
      <div className="w-full max-w-[620px] space-y-5">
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
