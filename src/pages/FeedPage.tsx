import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { ArrowUp, ImagePlus, RefreshCw } from 'lucide-react';
import { ChronicleBar } from '../components/ChronicleBar';
import { ChronicleViewer } from '../components/ChronicleViewer';
import { EnableNotificationsBanner } from '../components/EnableNotificationsBanner';
import { NotesBar } from '../components/NotesBar';
import { PostCard } from '../components/PostCard';
import { RightRail } from '../components/RightRail';
import { AdBannerCard, SponsoredAdCard } from '../components/SponsoredAdCard';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import {
  loadFeedSnapshot,
  saveFeedSnapshot,
} from '../lib/offlineCache';
import { subscribeRealtime } from '../lib/realtime';
import type { AdItem, ChronicleGroup, ChronicleItem, PostItem, PublicAdSettings } from '../types';

interface FeedPageProps {
  refreshKey: number;
  onRefresh?: () => void;
  onNavigate: (path: string) => void;
  onOpenCreate: (mode: 'post' | 'chronicle' | 'insight') => void;
}

export function FeedPage({ refreshKey, onRefresh, onNavigate, onOpenCreate }: FeedPageProps) {
  const { preferences, matchesHiddenWords, t } = usePreferences();
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [chronicles, setChronicles] = useState<ChronicleGroup[]>([]);
  const [postAds, setPostAds] = useState<AdItem[]>([]);
  const [pinnedAds, setPinnedAds] = useState<AdItem[]>([]);
  const [adSettings, setAdSettings] = useState<PublicAdSettings | null>(null);
  const [postAdFreq, setPostAdFreq] = useState(6);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeChronicleIdx, setActiveChronicleIdx] = useState<number | null>(null);
  const [activeChronicleItemIdx, setActiveChronicleItemIdx] = useState<number>(0);
  const deepLinkedChronicleRef = useRef<number | null>(null);
  const [followingOnly, setFollowingOnly] = useState(false);
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video' | 'music' | 'poll' | 'saved'>('all');
  const [feedSort, setFeedSort] = useState<'latest' | 'trending' | 'discussed'>('latest');
  const [pullDistance, setPullDistance] = useState(0);
  const [showingCached, setShowingCached] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const touchStartYRef = useRef<number | null>(null);

  useEffect(() => {
    const onScroll = () => {
      setShowBackToTop(window.scrollY > 700);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const loadFeed = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const [postRes, chronRes, postAdsRes, chronAdsRes] = await Promise.all([
        apiRequest<{ posts: PostItem[] }>(`/api/posts${followingOnly ? '?feed=following' : ''}`),
        apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles'),
        apiRequest<{
          ads: AdItem[];
          pinnedAds?: AdItem[];
          frequencyEvery: number;
          adSettings?: PublicAdSettings | null;
        }>('/api/ads/feed?placement=post').catch(() => ({
          ads: [] as AdItem[],
          pinnedAds: [] as AdItem[],
          frequencyEvery: 6,
          adSettings: null,
        })),
        apiRequest<{ ads: AdItem[] }>('/api/ads/feed?placement=chronicle').catch(() => ({ ads: [] as AdItem[] })),
      ]);
      setPosts(postRes.posts);
      setPostAds(postAdsRes.ads);
      setPinnedAds(postAdsRes.pinnedAds ?? []);
      setAdSettings(postAdsRes.adSettings ?? null);
      setPostAdFreq(Math.max(2, postAdsRes.frequencyEvery || 6));

      const sponsoredChronicleGroups: ChronicleGroup[] = chronAdsRes.ads.map((ad) => ({
        user: {
          id: ad.advertiser.id,
          username: ad.advertiser.username,
          displayName: ad.advertiser.displayName,
          avatarUrl: ad.advertiser.avatarUrl,
          hasBadge: ad.advertiser.hasBadge,
        },
        isSponsored: true,
        adId: ad.id,
        adTargetUrl: ad.targetUrl,
        adCtaLabel: ad.ctaLabel,
        items: [
          {
            id: -ad.id,
            caption: ad.caption,
            mediaUrl: ad.mediaUrl,
            mediaKind: ad.mediaKind,
            expiresAt: ad.endsAt || Date.now() + 86_400_000,
            createdAt: ad.createdAt,
            hasViewed: false,
            isSponsored: true,
            adId: ad.id,
            adTargetUrl: ad.targetUrl,
            adCtaLabel: ad.ctaLabel,
          },
        ],
      }));
      const mergedChronicles =
        sponsoredChronicleGroups.length > 0 && chronRes.groups.length >= 2
          ? [
              ...chronRes.groups.slice(0, 2),
              ...sponsoredChronicleGroups,
              ...chronRes.groups.slice(2),
            ]
          : [...chronRes.groups, ...sponsoredChronicleGroups];
      setChronicles(mergedChronicles);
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

  useEffect(() => {
    if (chronicles.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const rawId = Number(params.get('chronicle'));
    if (!Number.isFinite(rawId) || rawId <= 0 || deepLinkedChronicleRef.current === rawId) return;
    for (let gIdx = 0; gIdx < chronicles.length; gIdx++) {
      const iIdx = chronicles[gIdx].items.findIndex((item) => item.id === rawId);
      if (iIdx >= 0) {
        deepLinkedChronicleRef.current = rawId;
        setActiveChronicleItemIdx(iIdx);
        setActiveChronicleIdx(gIdx);
        params.delete('chronicle');
        const nextSearch = params.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        );
        break;
      }
    }
  }, [chronicles]);

  useEffect(() => {
    const unsub = subscribeRealtime<{ chronicleId: number; viewsCount: number }>(
      'chronicle:viewed',
      (payload) => {
        if (!payload?.chronicleId) return;
        setChronicles((prev) =>
          prev.map((group) => ({
            ...group,
            items: group.items.map((item) =>
              item.id === payload.chronicleId
                ? { ...item, viewsCount: payload.viewsCount }
                : item
            ),
          }))
        );
      }
    );
    return unsub;
  }, []);

  const openChronicleGroup = useCallback(
    (groupIdx: number) => {
      const targetGroup = chronicles[groupIdx];
      if (!targetGroup) return;
      const firstUnviewed = targetGroup.items.findIndex((item) => !item.hasViewed);
      setActiveChronicleItemIdx(firstUnviewed >= 0 ? firstUnviewed : 0);
      setActiveChronicleIdx(groupIdx);
    },
    [chronicles]
  );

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
      className={`flex justify-center gap-8 px-4 py-5 lg:py-8 mx-auto ${
        preferences.wideLayout ? 'max-w-[1200px]' : 'max-w-[1040px]'
      }`}
    >
      <div className={`w-full space-y-5 ${preferences.wideLayout ? 'max-w-[740px]' : 'max-w-[620px]'}`}>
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
              { id: 'foryou', label: t('feed.forYou'), selected: !followingOnly, onClick: () => setFollowingOnly(false) },
              { id: 'following', label: t('feed.following'), selected: followingOnly, onClick: () => setFollowingOnly(true) },
            ].map((tab) => (
              <button
                key={tab.id}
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
            aria-label={t('feed.refresh')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full border ng-border text-xs font-semibold ng-muted hover:opacity-80 disabled:opacity-50 min-h-[38px]"
            style={{ backgroundColor: 'var(--ng-surface-alt)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{refreshing ? t('feed.refreshing') : t('feed.refresh')}</span>
          </button>
        </div>

        {showingCached && (
          <div className="px-3.5 py-2 rounded-xl border ng-border ng-surface-alt text-[11px] font-medium ng-muted flex items-center justify-between gap-2">
            <span>{t('feed.zeroDataBanner')}</span>
          </div>
        )}

        <EnableNotificationsBanner variant="feed" />

        <NotesBar
          onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
          onReplyInMessages={(username) => onNavigate(`/messages?username=${encodeURIComponent(username)}`)}
        />

        <ChronicleBar
          groups={chronicles}
          onOpenGroup={openChronicleGroup}
          onAddChronicle={() => onOpenCreate('chronicle')}
        />

        {/* Social Feed Filter & Sort Pills */}
        {!loading && posts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'all', label: t('feed.filterAll') },
                  { id: 'image', label: t('feed.filterPhotos') },
                  { id: 'video', label: t('feed.filterVideos') },
                  { id: 'music', label: t('feed.filterMusic') },
                  { id: 'poll', label: t('feed.filterPolls') },
                  { id: 'saved', label: t('feed.filterSaved') },
                ] as const
              ).map((chip) => {
                const active = mediaFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setMediaFilter(chip.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#0095f6] dark:bg-[#5b9bff] text-white border-transparent'
                        : 'ng-surface-alt ng-border ng-muted hover:opacity-90'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            <select
              value={feedSort}
              onChange={(e) => setFeedSort(e.target.value as 'latest' | 'trending' | 'discussed')}
              aria-label="Sort feed"
              className="px-2.5 py-1.5 rounded-full text-xs font-semibold border ng-border ng-surface-alt outline-none cursor-pointer"
              style={{ color: 'var(--ng-text)' }}
            >
              <option value="latest">{t('feed.sortLatest')}</option>
              <option value="trending">{t('feed.sortLiked')}</option>
              <option value="discussed">{t('feed.sortDiscussed')}</option>
            </select>
          </div>
        )}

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
              {followingOnly ? t('feed.emptyFollowingTitle') : t('feed.emptyTitle')}
            </h2>
            <p className="text-sm ng-muted max-w-xs mx-auto">
              {followingOnly
                ? t('feed.emptyFollowingDesc')
                : t('feed.emptyDesc')}
            </p>
            <button
              type="button"
              onClick={() => followingOnly ? onNavigate('/search') : onOpenCreate('post')}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px]"
            >
              {followingOnly ? t('feed.findPeople') : t('feed.createFirstPost')}
            </button>
          </div>
        ) : (() => {
          const visiblePosts = posts
            .filter((p) => {
              if (matchesHiddenWords(p.caption)) return false;
              if (mediaFilter === 'image') return p.mediaKind === 'image';
              if (mediaFilter === 'video') return p.mediaKind === 'video';
              if (mediaFilter === 'music') return Boolean(p.audioTitle || p.audioUrl);
              if (mediaFilter === 'poll') return Boolean(p.poll);
              if (mediaFilter === 'saved') return p.isSaved;
              return true;
            })
            .slice()
            .sort((a, b) => {
              if (feedSort === 'trending') return b.likesCount - a.likesCount || b.createdAt - a.createdAt;
              if (feedSort === 'discussed') return b.commentsCount - a.commentsCount || b.createdAt - a.createdAt;
              const aTime = a.repostedBy?.repostedAt ?? a.createdAt;
              const bTime = b.repostedBy?.repostedAt ?? b.createdAt;
              return bTime - aTime;
            });

          if (visiblePosts.length === 0) {
            return (
              <div className="ng-surface border rounded-2xl p-8 text-center space-y-2">
                <p className="text-sm font-semibold">
                  No {mediaFilter === 'saved' ? 'saved' : mediaFilter === 'poll' ? 'poll' : mediaFilter === 'music' ? 'music' : mediaFilter} posts in this view
                </p>
                <button
                  type="button"
                  onClick={() => setMediaFilter('all')}
                  className="text-xs font-semibold text-[#0095f6] dark:text-[#60a5fa] hover:underline"
                >
                  Show all posts
                </button>
              </div>
            );
          }

          const hasBannerSlot = Boolean(
            adSettings &&
              ((adSettings.adsensePublisherId && adSettings.adsenseSlotId) || adSettings.customBannerUrl)
          );

          return (
            <div className="space-y-5">
              {mediaFilter === 'all' &&
                pinnedAds.map((pinnedAd) => (
                  <SponsoredAdCard
                    key={`pinned-ad-${pinnedAd.id}`}
                    ad={pinnedAd}
                    variant="post"
                    onNavigate={onNavigate}
                  />
                ))}
              {visiblePosts.map((post, idx) => {
                const chronIdx = chronicles.findIndex(
                  (g) => !g.sharedThread && !g.isSponsored && g.user.id === post.author.id && g.items.length > 0
                );
                const shouldShowAd =
                  (postAds.length > 0 || hasBannerSlot) &&
                  mediaFilter === 'all' &&
                  (idx + 1) % postAdFreq === 0;
                const slotIdx = Math.floor(idx / postAdFreq);
                const adToShow = shouldShowAd && postAds.length > 0
                  ? postAds[slotIdx % postAds.length]
                  : null;
                const showBannerInstead = shouldShowAd && !adToShow && hasBannerSlot && adSettings;
                return (
                  <div key={`${post.id}-${post.repostedBy?.id ?? 'orig'}`} className="space-y-5">
                    <PostCard
                      post={post}
                      onNavigate={onNavigate}
                      onUpdate={handleUpdatePost}
                      onDelete={(postId) => setPosts((prev) => prev.filter((item) => item.id !== postId))}
                      hasActiveChronicle={chronIdx >= 0}
                      onOpenChronicle={
                        chronIdx >= 0 ? () => openChronicleGroup(chronIdx) : undefined
                      }
                    />
                    {adToShow && (
                      <SponsoredAdCard
                        ad={adToShow}
                        variant="post"
                        onNavigate={onNavigate}
                      />
                    )}
                    {showBannerInstead && adSettings && (
                      <AdBannerCard settings={adSettings} />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>

      <RightRail onNavigate={onNavigate} />

      {activeChronicleIdx !== null && (
        <ChronicleViewer
          groups={chronicles}
          initialGroupIndex={activeChronicleIdx}
          initialItemIndex={activeChronicleItemIdx}
          onClose={() => {
            setActiveChronicleIdx(null);
            setActiveChronicleItemIdx(0);
          }}
          onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
          onNavigateTag={(tag) => onNavigate(`/search/tag/${encodeURIComponent(tag)}`)}
          onAddChronicle={() => onOpenCreate('chronicle')}
          onOpenMessages={(username) =>
            onNavigate(`/messages?username=${encodeURIComponent(username)}`)
          }
          onUpdateItem={(userId: number, itemId: number, patch: Partial<ChronicleItem>) => {
            setChronicles((prev) => {
              const next = prev.map((group) =>
                group.user.id !== userId && !group.items.some((item) => item.id === itemId)
                  ? group
                  : {
                      ...group,
                      items: group.items.map((item) =>
                        item.id === itemId ? { ...item, ...patch } : item
                      ),
                    }
              );
              if (!followingOnly && posts.length > 0) {
                saveFeedSnapshot(
                  posts,
                  next.filter((g) => !g.isSponsored)
                );
              }
              return next;
            });
          }}
          onDeleteItem={(userId: number, itemId: number) => {
            setChronicles((prev) =>
              prev
                .map((group) =>
                  group.user.id !== userId
                    ? group
                    : { ...group, items: group.items.filter((item) => item.id !== itemId) }
                )
                .filter((group) => group.items.length > 0)
            );
          }}
        />
      )}
      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Back to top"
          className="fixed bottom-24 lg:bottom-8 right-5 z-30 w-10 h-10 rounded-full ng-surface border ng-border shadow-xl flex items-center justify-center hover:scale-105 transition-transform"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
