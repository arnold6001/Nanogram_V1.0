import { useEffect, useState } from 'react';
import { MessageCircle, Search } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest } from '../lib/api';
import { formatCount } from '../lib/format';
import type { UserSummary } from '../types';

interface SearchPageProps {
  onNavigate: (path: string) => void;
  onStartMessage: (userId: number) => void;
}

export function SearchPage({ onNavigate, onStartMessage }: SearchPageProps) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => {
      apiRequest<{ users: UserSummary[] }>(`/api/users/search?q=${encodeURIComponent(query)}`)
        .then((res) => setUsers(res.users))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const toggleNantag = async (target: UserSummary) => {
    try {
      const res = await apiRequest<{ isNantagged: boolean; nantaggersCount: number }>(
        `/api/nantag/${target.id}`,
        { method: 'POST' }
      );
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? { ...u, isNantagged: res.isNantagged, nantaggersCount: res.nantaggersCount }
            : u
        )
      );
    } catch {
      // ignore
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">Discover People</h1>
        <p className="text-sm ng-muted">
          Verified accounts appear here instantly. Search by username or display name and Nantag them.
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search usernames or names..."
          autoFocus
          className="w-full pl-11 pr-4 py-3 rounded-2xl border ng-border ng-surface text-sm outline-none min-h-[48px]"
          style={{ color: 'var(--ng-text)' }}
        />
      </div>

      <div className="ng-surface border rounded-2xl divide-y" style={{ borderColor: 'var(--ng-border)' }}>
        {loading ? (
          <p className="text-sm ng-muted text-center py-10">Searching Nanogram...</p>
        ) : users.length === 0 ? (
          <p className="text-sm ng-muted text-center py-10">
            No verified users matched "{query}".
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
                    {person.isNantagged ? 'Nantagged' : 'Nantag'}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
