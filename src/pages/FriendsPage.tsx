import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  MessageCircle,
  RefreshCw,
  Search,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { PresenceCornerBadge } from '../components/PresenceBadge';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

interface MutualAvatar {
  avatarUrl: string;
  displayName: string;
}

interface AppUserItem {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  isOnline: boolean;
  lastActiveAt: number | null;
  isNantagged: boolean;
  isPending: boolean;
  mutualCount: number;
  mutualAvatars: MutualAvatar[];
}

interface PeopleDirectoryResponse {
  allUsersCount?: number;
  allUsers?: AppUserItem[];
  friends?: Array<{
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
    isOnline: boolean;
    lastActiveAt: number | null;
  }>;
  suggestions?: AppUserItem[];
}

interface FriendsPageProps {
  onNavigate: (path: string) => void;
  onStartMessage: (userId: number) => void;
}

type PeopleFilter = 'all' | 'online' | 'tagged' | 'untagged';
type SortMode = 'online' | 'name' | 'mutuals';

export function FriendsPage({ onNavigate, onStartMessage }: FriendsPageProps) {
  const { user } = useAuth();
  const [users, setUsers] = useState<AppUserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<PeopleFilter>('all');
  const [sortBy, setSortBy] = useState<SortMode>('online');
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState('');
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());

  const loadPeople = useCallback(async () => {
    setError('');
    try {
      const res = await apiRequest<PeopleDirectoryResponse>('/api/friends/hub');
      if (Array.isArray(res.allUsers) && res.allUsers.length > 0) {
        setUsers(res.allUsers);
      } else {
        // Fallback merge if older server response shape
        const merged = new Map<number, AppUserItem>();
        for (const f of res.friends || []) {
          merged.set(f.id, {
            ...f,
            isNantagged: true,
            isPending: false,
            mutualCount: 0,
            mutualAvatars: [],
          });
        }
        for (const s of res.suggestions || []) {
          if (!merged.has(s.id)) merged.set(s.id, s);
        }
        setUsers(Array.from(merged.values()));
      }
    } catch (err) {
      setError((err as Error).message || 'Could not load users on Nanogram.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPeople();
  }, [loadPeople]);

  const markBusy = (id: number, on: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleToggleTag = async (target: AppUserItem) => {
    markBusy(target.id, true);
    setError('');
    try {
      const res = await apiRequest<{
        isNantagged: boolean;
        followStatus?: 'none' | 'pending' | 'following';
      }>(`/api/nantag/${target.id}`, { method: 'POST' });

      const nowFollowing = Boolean(res.isNantagged || res.followStatus === 'following');
      const nowPending = !nowFollowing && res.followStatus === 'pending';

      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id ? { ...u, isNantagged: nowFollowing, isPending: nowPending } : u
        )
      );
    } catch (err) {
      setError((err as Error).message || 'Could not update nantag status.');
    } finally {
      markBusy(target.id, false);
    }
  };

  const counts = useMemo(() => {
    const online = users.filter((u) => u.isOnline).length;
    const tagged = users.filter((u) => u.isNantagged).length;
    const untagged = users.filter((u) => !u.isNantagged).length;
    return { all: users.length, online, tagged, untagged };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = users.filter((u) => {
      if (filter === 'online' && !u.isOnline) return false;
      if (filter === 'tagged' && !u.isNantagged) return false;
      if (filter === 'untagged' && u.isNantagged) return false;
      if (q) {
        return (
          u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.displayName.localeCompare(b.displayName);
      if (sortBy === 'mutuals') {
        if (b.mutualCount !== a.mutualCount) return b.mutualCount - a.mutualCount;
        return a.displayName.localeCompare(b.displayName);
      }
      if (Number(b.isOnline) !== Number(a.isOnline)) return Number(b.isOnline) - Number(a.isOnline);
      return a.displayName.localeCompare(b.displayName);
    });
  }, [users, filter, searchQuery, sortBy]);

  const renderMutualRow = (count: number, avatars: MutualAvatar[]) => {
    if (count <= 0) return null;
    return (
      <div className="flex items-center gap-1.5 mt-0.5">
        {avatars.length > 0 && (
          <div className="flex -space-x-2">
            {avatars.slice(0, 2).map((m, idx) => (
              <div
                key={idx}
                className="w-4 h-4 rounded-full ring-2 ring-[var(--ng-bg)] overflow-hidden bg-zinc-700"
              >
                <Avatar
                  src={m.avatarUrl}
                  name={m.displayName}
                  size="xs"
                  className="[&>div]:w-4 [&>div]:h-4"
                />
              </div>
            ))}
          </div>
        )}
        <span className="text-[11px] ng-muted">
          {count} mutual{count === 1 ? '' : 's'}
        </span>
      </div>
    );
  };

  const backPath = user?.username ? `/profile/${encodeURIComponent(user.username)}` : '/';

  return (
    <div className="max-w-2xl mx-auto px-4 py-4 lg:py-8 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate(backPath)}
            aria-label="Back to profile"
            className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight truncate">
              All people on Nanogram
            </h1>
            <p className="text-xs ng-muted truncate">
              Untag, nantag, or message any user directly
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void loadPeople();
          }}
          aria-label="Refresh users"
          className="w-9 h-9 rounded-full ng-surface border ng-border flex items-center justify-center hover:opacity-80 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Search & Sort Row */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name or @username..."
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl ng-surface border ng-border text-sm outline-none focus:border-[#0095f6]"
            style={{ color: 'var(--ng-text)' }}
          />
        </div>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortMode)}
          aria-label="Sort users"
          className="px-3 py-2.5 rounded-2xl ng-surface border ng-border text-xs font-semibold outline-none shrink-0"
          style={{ color: 'var(--ng-text)' }}
        >
          <option value="online">Active first</option>
          <option value="name">Name A–Z</option>
          <option value="mutuals">Most mutuals</option>
        </select>
      </div>

      {/* Clean Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {([
          { id: 'all', label: `All (${counts.all})` },
          { id: 'online', label: `Online (${counts.online})` },
          { id: 'tagged', label: `Tagged (${counts.tagged})` },
          { id: 'untagged', label: `Not tagged (${counts.untagged})` },
        ] as Array<{ id: PeopleFilter; label: string }>).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 border transition-colors ${
                active
                  ? 'bg-[#1f6feb]/20 border-[#1f6feb] text-[#58a6ff]'
                  : 'ng-surface-alt ng-border hover:opacity-85'
              }`}
            >
              {tab.id === 'online' && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              )}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="text-xs px-3.5 py-2.5 rounded-xl bg-rose-500/15 text-rose-400 border border-rose-500/25 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadPeople();
            }}
            className="font-bold underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="p-3 rounded-2xl ng-surface border ng-border flex items-center gap-3 animate-pulse"
            >
              <div className="w-11 h-11 rounded-full bg-white/10 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 rounded bg-white/10" />
                <div className="h-2.5 w-20 rounded bg-white/5" />
              </div>
              <div className="h-8 w-20 rounded-xl bg-white/10" />
            </div>
          ))}
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="py-14 text-center ng-surface border ng-border rounded-2xl space-y-2">
          <Users className="w-8 h-8 mx-auto ng-muted opacity-60" />
          <p className="text-sm ng-muted">
            {searchQuery.trim()
              ? `No users match "${searchQuery.trim()}".`
              : 'No users found in this filter.'}
          </p>
        </div>
      ) : (
        <section className="space-y-2.5">
          {filteredUsers.map((person) => (
            <div
              key={person.id}
              className="p-3 rounded-2xl ng-surface border ng-border flex items-center gap-3"
            >
              <button
                type="button"
                onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
                className="relative shrink-0"
              >
                <Avatar src={person.avatarUrl} name={person.displayName} size="md" />
                {person.isOnline && <PresenceCornerBadge isOnline={true} size="sm" />}
              </button>

              <button
                type="button"
                onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="text-sm font-bold truncate inline-flex items-center gap-1 max-w-full">
                  <span className="truncate">{person.displayName}</span>
                  {person.hasBadge && <VerifiedBadge size="xs" />}
                </div>
                <div className="text-xs ng-muted truncate">
                  @{person.username}
                  {person.isOnline ? ' · Active now' : ''}
                </div>
                {renderMutualRow(person.mutualCount, person.mutualAvatars)}
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={busyIds.has(person.id)}
                  onClick={() => void handleToggleTag(person)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                    person.isNantagged
                      ? 'ng-surface-alt border ng-border text-rose-400 hover:bg-rose-500/10'
                      : person.isPending
                        ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                        : 'bg-[#0095f6] hover:bg-[#1877f2] text-white'
                  }`}
                >
                  {person.isNantagged ? (
                    <>
                      <UserMinus className="w-3.5 h-3.5" />
                      <span>Untag</span>
                    </>
                  ) : person.isPending ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Requested</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Nantag</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onStartMessage(person.id)}
                  aria-label={`Message ${person.displayName}`}
                  title={`Message ${person.displayName}`}
                  className="p-2 rounded-xl ng-surface-alt border ng-border hover:bg-white/10 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#0095f6]" />
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
