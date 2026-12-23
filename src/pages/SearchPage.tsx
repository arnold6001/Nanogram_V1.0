import { useEffect, useState } from 'react';
import { Hash, MessageCircle, Search } from 'lucide-react';
import { Avatar } from '../components/Avatar';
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

export function SearchPage({ initialQuery = '', onNavigate, onStartMessage }: SearchPageProps) {
  const [query, setQuery] = useState(initialQuery);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [trendingTags, setTrendingTags] = useState<Array<{ tag: string; postsCount: number }>>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    apiRequest<{ tags: Array<{ tag: string; postsCount: number }> }>('/api/hashtags/trending')
      .then((res) => setTrendingTags(res.tags))
      .catch((err) => setSearchError((err as Error).message));
  }, []);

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

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">Discover</h1>
        <p className="text-sm ng-muted">
          Find every active member or explore posts by hashtag.
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search people or #hashtags..."
          autoFocus
          className="w-full pl-11 pr-4 py-3 rounded-2xl border ng-border ng-surface text-sm outline-none min-h-[48px]"
          style={{ color: 'var(--ng-text)' }}
        />
      </div>
      {searchError && (
        <p role="alert" className="text-sm" style={{ color: 'var(--ng-danger)' }}>
          {searchError}
        </p>
      )}

      {!query.trim() && trendingTags.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Trending hashtags</h2>
          <div className="flex flex-wrap gap-2">
            {trendingTags.map((tag) => (
              <button
                type="button"
                key={tag.tag}
                onClick={() => setQuery(`#${tag.tag}`)}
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
        ) : users.length === 0 ? (
          <p className="text-sm ng-muted text-center py-10">
            No active members matched "{query}".
          </p>
        ) : (
          users.map((person) => (
            <div key={person.id} className="p-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onNavigate(`/profile/${person.username}`)}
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
