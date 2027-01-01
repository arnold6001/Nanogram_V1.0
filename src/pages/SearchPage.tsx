import { useEffect, useState } from 'react';
import { BadgeCheck, Clapperboard, Clock, Flame, Hash, Layers, MessageCircle, Search, Sparkles, Trophy, X } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { PostCard } from '../components/PostCard';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest } from '../lib/api';
import { formatCount } from '../lib/format';
import type { PostItem, UserSummary } from '../types';

interface SearchPageProps {
  initialQuery?: string;
  onNavigate: (path: string) => void;
  onStartMessage: (userId: number) => void;
}

const RECENT_SEARCHES_KEY = 'ng_recent_searches';

export function SearchPage({ initialQuery = '', onNavigate, onStartMessage }: SearchPageProps) {
  const [query, setQuery] = useState(initialQuery);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [trendingTags, setTrendingTags] = useState<Array<{ tag: string; postsCount: number }>>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [explorePosts, setExplorePosts] = useState<PostItem[]>([]);
  const [exploreKind, setExploreKind] = useState<'all' | 'photo' | 'video' | 'insight'>('all');
  const [exploreTab, setExploreTab] = useState<'grid' | 'leaderboard'>('grid');
  const [leaderboard, setLeaderboard] = useState<
    Array<{
      rank: number;
      id: number;
      username: string;
      displayName: string;
      avatarUrl: string;
      hasBadge: boolean;
      streakCount: number;
      xpPoints: number;
      weeklyScore: number;
      vibeStatus: string;
      vibeSongTitle: string;
      weeklyPosts: number;
      weeklyChronicles: number;
      nantaggersCount: number;
    }>
  >([]);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string').slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  const saveRecentSearch = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
      try {
        window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const removeRecentSearch = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== term);
      try {
        window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    try {
      window.localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    apiRequest<{ tags: Array<{ tag: string; postsCount: number }> }>('/api/hashtags/trending')
      .then((res) => setTrendingTags(res.tags))
      .catch((err) => setSearchError((err as Error).message));
  }, []);

  useEffect(() => {
    if (query.trim()) return;
    apiRequest<{ posts: PostItem[] }>(`/api/explore?kind=${exploreKind}`)
      .then((res) => setExplorePosts(res.posts || []))
      .catch(() => {});
  }, [query, exploreKind]);

  useEffect(() => {
    if (query.trim() || exploreTab !== 'leaderboard') return;
    apiRequest<{ creators: typeof leaderboard }>('/api/gamification/leaderboard')
      .then((res) => setLeaderboard(res.creators || []))
      .catch(() => {});
  }, [query, exploreTab]);

  useEffect(() => {
    setLoading(true);
    setSearchError('');
    const searchTag = query.trim().startsWith('#') ? query.trim().slice(1) : '';
    const timer = setTimeout(() => {
      const request = searchTag
        ? apiRequest<{ posts: PostItem[] }>(`/api/hashtags/${encodeURIComponent(searchTag)}/posts`)
            .then((res) => {
              setPosts(res.posts);
              setUsers([]);
              setNextOffset(null);
            })
        : apiRequest<{ users: UserSummary[]; nextOffset: number | null }>(
            `/api/users/search?q=${encodeURIComponent(query)}&limit=50`
          )
            .then((res) => {
              setUsers(res.users);
              setPosts([]);
              setNextOffset(res.nextOffset);
            });
      request.catch(() => {
        setUsers([]);
        setPosts([]);
        setSearchError('Search could not be completed. Please try again.');
      })
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const loadMoreUsers = async () => {
    if (nextOffset === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiRequest<{ users: UserSummary[]; nextOffset: number | null }>(
        `/api/users/search?q=${encodeURIComponent(query)}&limit=50&offset=${nextOffset}`
      );
      setUsers((prev) => [...prev, ...res.users]);
      setNextOffset(res.nextOffset);
    } catch (err) {
      setSearchError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleNantag = async (target: UserSummary) => {
    try {
      const res = await apiRequest<{ isNantagged: boolean; followStatus: 'none' | 'pending' | 'following'; nantaggersCount: number }>(
        `/api/nantag/${target.id}`,
        { method: 'POST' }
      );
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? {
                ...u,
                isNantagged: res.isNantagged,
                followStatus: res.followStatus,
                nantaggersCount: res.nantaggersCount,
              }
            : u
        )
      );
    } catch (err) {
      setSearchError((err as Error).message);
    }
  };

  const isTagSearch = query.trim().startsWith('#');
  const displayedUsers = verifiedOnly ? users.filter((u) => u.hasBadge) : users;

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">Discover</h1>
        <p className="text-sm ng-muted">
          Find every active member, explore hashtags, or ask Nano AI anything.
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim().length >= 2) {
              saveRecentSearch(query);
            }
          }}
          placeholder="Search people, #hashtags, or topics..."
          autoFocus
          className="w-full pl-11 pr-10 py-3 rounded-2xl border ng-border ng-surface text-sm outline-none min-h-[48px]"
          style={{ color: 'var(--ng-text)' }}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-3.5 top-1/2 -translate-y-1/2 ng-muted hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      {searchError && (
        <p role="alert" className="text-sm" style={{ color: 'var(--ng-danger)' }}>
          {searchError}
        </p>
      )}

      {!query.trim() && recentSearches.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 ng-muted" />
              <span>Recent searches</span>
            </h2>
            <button
              type="button"
              onClick={clearRecentSearches}
              className="text-xs font-semibold ng-muted hover:opacity-80"
            >
              Clear all
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {recentSearches.map((term) => (
              <div
                key={term}
                className="inline-flex items-center gap-1 pl-3 pr-1.5 py-1 rounded-full border ng-border ng-surface text-xs font-medium"
              >
                <button
                  type="button"
                  onClick={() => setQuery(term)}
                  className="hover:underline"
                >
                  {term}
                </button>
                <button
                  type="button"
                  onClick={() => removeRecentSearch(term)}
                  aria-label={`Remove ${term}`}
                  className="p-0.5 rounded-full ng-muted hover:opacity-100"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {!query.trim() && trendingTags.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Trending hashtags</h2>
          <div className="flex flex-wrap gap-2">
            {trendingTags.map((tag) => (
              <button
                type="button"
                key={tag.tag}
                onClick={() => {
                  saveRecentSearch(`#${tag.tag}`);
                  setQuery(`#${tag.tag}`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border ng-border ng-surface text-xs font-semibold"
              >
                <Hash className="w-3 h-3" />
                {tag.tag}
                <span className="ng-muted">{formatCount(tag.postsCount)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!query.trim() && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 p-1 rounded-xl ng-surface-alt border ng-border">
              <button
                type="button"
                onClick={() => setExploreTab('grid')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  exploreTab === 'grid' ? 'ng-btn-primary' : 'ng-muted'
                }`}
              >
                Explore Grid
              </button>
              <button
                type="button"
                onClick={() => setExploreTab('leaderboard')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  exploreTab === 'leaderboard' ? 'ng-btn-primary' : 'ng-muted'
                }`}
              >
                <Trophy className="w-3.5 h-3.5" />
                Top Creators This Week
              </button>
            </div>

            {exploreTab === 'grid' && (
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'photo', label: 'Photos' },
                    { id: 'video', label: 'Videos' },
                    { id: 'insight', label: 'Insights' },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setExploreKind(chip.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                      exploreKind === chip.id
                        ? 'ng-btn-primary border-transparent'
                        : 'ng-surface-alt ng-border ng-muted'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {exploreTab === 'leaderboard' ? (
            <div className="space-y-2">
              {leaderboard.length === 0 ? (
                <div className="ng-surface border ng-border rounded-2xl p-6 text-center text-xs ng-muted">
                  Post Chronicles, Insights, and check in daily to climb the Top Creators leaderboard!
                </div>
              ) : (
                leaderboard.map((creator) => (
                  <button
                    key={creator.id}
                    type="button"
                    onClick={() => onNavigate(`/profile/${encodeURIComponent(creator.username)}`)}
                    className="w-full ng-surface border ng-border rounded-2xl p-3 flex items-center justify-between gap-3 text-left hover:opacity-95 transition-opacity"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-7 h-7 rounded-full text-xs font-extrabold font-mono-num flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor:
                            creator.rank === 1
                              ? 'rgba(0,212,255,0.2)'
                              : creator.rank <= 3
                                ? 'rgba(29,99,255,0.2)'
                                : 'rgba(255,255,255,0.06)',
                          color: creator.rank <= 3 ? '#00D4FF' : 'inherit',
                        }}
                      >
                        #{creator.rank}
                      </span>
                      <Avatar src={creator.avatarUrl} name={creator.displayName} size="md" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold truncate">{creator.displayName}</span>
                          {creator.hasBadge && <VerifiedBadge size="sm" />}
                          {creator.streakCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-orange-500/15 text-orange-400">
                              <Flame className="w-3 h-3" />
                              {creator.streakCount}d
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] ng-muted truncate">
                          @{creator.username}
                          {creator.vibeStatus ? ` · ${creator.vibeStatus}` : ''}
                          {creator.vibeSongTitle ? ` (${creator.vibeSongTitle})` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-extrabold font-mono-num text-[#00D4FF]">
                        {formatCount(creator.weeklyScore)} XP
                      </div>
                      <div className="text-[10px] ng-muted">
                        {creator.weeklyPosts}p · {creator.weeklyChronicles}c
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          ) : (
            explorePosts.length > 0 && (
              <div className="grid grid-cols-3 gap-1 sm:gap-1.5">
                {explorePosts.slice(0, 12).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(`/post/${item.id}`)}
                    className="group relative aspect-square rounded-lg overflow-hidden bg-black/10"
                  >
                    <MediaFrame
                      src={item.mediaUrl}
                      kind={item.mediaKind}
                      alt={item.caption || item.author.username}
                      controls={false}
                    />
                    <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                      {item.postType === 'insight' && (
                        <span className="w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center">
                          <Clapperboard className="w-3 h-3" />
                        </span>
                      )}
                      {item.mediaGallery && item.mediaGallery.length > 1 && (
                        <span className="w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center">
                          <Layers className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/45 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 text-white text-xs font-semibold font-mono-num">
                      {formatCount(item.likesCount)} · {formatCount(item.commentsCount)}
                    </div>
                  </button>
                ))}
              </div>
            )
          )}
        </section>
      )}

      {query.trim().length >= 3 && !isTagSearch && (
        <button
          type="button"
          onClick={() => {
            saveRecentSearch(query);
            onNavigate(`/messages?username=nano_ai&q=${encodeURIComponent(query.trim())}`);
          }}
          className="w-full p-3.5 rounded-2xl border ng-border ng-surface flex items-center justify-between gap-3 text-left hover:opacity-90 transition-opacity"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
              style={{ background: 'linear-gradient(135deg, #2563eb 0%, #9333ea 100%)' }}
            >
              <Sparkles className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold">Ask Nano AI</div>
              <div className="text-xs ng-muted truncate">Search history, world facts, or live news for "{query.trim()}"</div>
            </div>
          </div>
          <span className="text-xs font-semibold shrink-0" style={{ color: 'var(--ng-brand-blue)' }}>
            Open chat
          </span>
        </button>
      )}

      {!isTagSearch && (
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold ng-muted">
            {displayedUsers.length} {displayedUsers.length === 1 ? 'member' : 'members'}
          </span>
          <button
            type="button"
            onClick={() => setVerifiedOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
              verifiedOnly ? 'ng-btn-primary border-transparent' : 'ng-surface ng-border ng-muted'
            }`}
          >
            <BadgeCheck className="w-3.5 h-3.5" />
            <span>Verified only</span>
          </button>
        </div>
      )}

      <div className="ng-surface border rounded-2xl divide-y" style={{ borderColor: 'var(--ng-border)' }}>
        {loading ? (
          <p className="text-sm ng-muted text-center py-10">Searching Nanogram...</p>
        ) : isTagSearch ? (
          posts.length === 0 ? (
            <p className="text-sm ng-muted text-center py-10">No posts found for {query}.</p>
          ) : (
            <div className="p-3 space-y-4">
              {posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  onNavigate={onNavigate}
                  onUpdate={(updated) => setPosts((prev) => prev.map((item) => item.id === updated.id ? updated : item))}
                  onDelete={(id) => setPosts((prev) => prev.filter((item) => item.id !== id))}
                />
              ))}
            </div>
          )
        ) : displayedUsers.length === 0 ? (
          <p className="text-sm ng-muted text-center py-10">
            {verifiedOnly ? `No verified members matched "${query || 'your filter'}".` : `No active members matched "${query}".`}
          </p>
        ) : (
          displayedUsers.map((person) => (
            <div key={person.id} className="p-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  if (query.trim()) saveRecentSearch(query);
                  onNavigate(`/profile/${person.username}`);
                }}
                className="flex items-center gap-3.5 min-w-0 text-left flex-1"
              >
                <Avatar src={person.avatarUrl} name={person.displayName} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">{person.displayName}</span>
                    {person.hasBadge && <VerifiedBadge size="xs" />}
                  </div>
                  <div className="text-xs ng-muted flex items-center gap-1.5">
                    <span className="truncate">@{person.username}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num shrink-0">
                      {formatCount(person.nantaggersCount || 0)} Nantaggers
                    </span>
                  </div>
                  {person.bio && (
                    <p className="text-xs ng-muted truncate mt-0.5 max-w-md">{person.bio}</p>
                  )}
                  {person.isPrivate && <p className="text-[11px] ng-muted mt-0.5">Private account</p>}
                </div>
              </button>

              {!person.isSelf && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartMessage(person.id)}
                    aria-label={`Message ${person.username}`}
                    className="min-w-[38px] min-h-[38px] rounded-xl border ng-border flex items-center justify-center ng-muted hover:opacity-80"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleNantag(person)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[38px] ${
                      person.isNantagged ? 'border ng-border' : 'ng-btn-primary'
                    }`}
                    style={
                      person.isNantagged
                        ? { backgroundColor: 'var(--ng-surface-alt)', color: 'var(--ng-text)' }
                        : undefined
                    }
                  >
                    {person.followStatus === 'pending'
                        ? 'Requested'
                        : person.isNantagged
                          ? 'Nantagged'
                          : person.isPrivate
                            ? 'Request'
                            : 'Nantag'}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {!loading && !isTagSearch && nextOffset !== null && (
        <button
          type="button"
          onClick={loadMoreUsers}
          disabled={loadingMore}
          className="w-full py-3 rounded-xl border ng-border text-sm font-semibold disabled:opacity-50"
        >
          {loadingMore ? 'Loading members...' : 'Load more members'}
        </button>
      )}
    </div>
  );
}
