import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import type { UserSummary } from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface RightRailProps {
  onNavigate: (path: string) => void;
}

export function RightRail({ onNavigate }: RightRailProps) {
  const { user } = useAuth();
  const [suggested, setSuggested] = useState<UserSummary[]>([]);

  useEffect(() => {
    apiRequest<{ users: UserSummary[] }>('/api/users/suggested')
      .then((res) => setSuggested(res.users))
      .catch(() => {});
  }, []);

  const toggleNantag = async (target: UserSummary) => {
    try {
      const res = await apiRequest<{ isNantagged: boolean }>(`/api/nantag/${target.id}`, {
        method: 'POST',
      });
      setSuggested((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, isNantagged: res.isNantagged } : u))
      );
    } catch {
      // ignore toggle error
    }
  };

  if (!user) return null;

  return (
    <aside className="hidden xl:flex flex-col gap-6 w-[300px] shrink-0 pt-3">
      {/* Account row (Instagram right-rail layout) */}
      <div className="flex items-center justify-between gap-3 px-1">
        <button
          type="button"
          onClick={() => onNavigate(`/profile/${user.username}`)}
          className="flex items-center gap-3 min-w-0 text-left flex-1"
        >
          <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-sm font-semibold">
              <span className="truncate">{user.username}</span>
              {user.hasBadge && <VerifiedBadge size="xs" />}
            </div>
            <div className="text-xs ng-muted truncate">{user.displayName}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/settings')}
          className="text-xs font-semibold shrink-0 hover:opacity-75"
          style={{ color: 'var(--ng-brand-blue)' }}
        >
          Settings
        </button>
      </div>

      {/* Nano AI (@nano_ai) Quick Access */}
      <button
        type="button"
        onClick={() => onNavigate('/ai')}
        className="w-full p-3 rounded-2xl border ng-border ng-surface hover:opacity-90 transition-opacity flex items-center gap-3 text-left"
      >
        <img
          src="/nanobot-avatar.svg"
          alt="Nano AI"
          className="w-10 h-10 rounded-full shrink-0 border border-white/15"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 text-xs font-bold">
            <span>Nano AI</span>
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ng-brand-blue)' }} />
          </div>
          <div className="text-[11px] ng-muted truncate">Text @nano_ai anything</div>
        </div>
        <span
          className="text-[11px] font-semibold shrink-0"
          style={{ color: 'var(--ng-brand-blue)' }}
        >
          Chat
        </span>
      </button>

      {/* Suggested for you */}
      {suggested.length > 0 && (
        <div className="space-y-4 px-1">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold ng-muted">Suggested for you</h2>
            <button
              type="button"
              onClick={() => onNavigate('/search')}
              className="text-xs font-semibold hover:opacity-75"
              style={{ color: 'var(--ng-text)' }}
            >
              See All
            </button>
          </div>
          <div className="space-y-3.5">
            {suggested.slice(0, 5).map((person) => (
              <div key={person.id} className="flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${person.username}`)}
                  className="flex items-center gap-3 min-w-0 text-left flex-1"
                >
                  <Avatar src={person.avatarUrl} name={person.displayName} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-xs font-semibold">
                      <span className="truncate">{person.username}</span>
                      {person.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                    <div className="text-[11px] ng-muted truncate">{person.displayName}</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => toggleNantag(person)}
                  className="text-xs font-semibold whitespace-nowrap shrink-0 hover:opacity-75"
                  style={{ color: person.isNantagged ? 'var(--ng-text-muted)' : 'var(--ng-brand-blue)' }}
                >
                  {person.isNantagged ? 'Nantagged' : 'Nantag'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="text-[11px] ng-muted px-1 leading-relaxed">
        Nanogram · Chronicles · Insights · Nantag
      </p>
    </aside>
  );
}
