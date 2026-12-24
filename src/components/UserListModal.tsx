import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { UserSummary } from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface UserListModalProps {
  title: string;
  endpoint: string;
  emptyText: string;
  onClose: () => void;
  onNavigateProfile: (username: string) => void;
  onFollowChanged?: () => void;
}

export function UserListModal({
  title,
  endpoint,
  emptyText,
  onClose,
  onNavigateProfile,
  onFollowChanged,
}: UserListModalProps) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    apiRequest<{ users: UserSummary[] }>(endpoint)
      .then((res) => {
        if (!cancelled) setUsers(res.users);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  const toggleNantag = async (target: UserSummary) => {
    if (busyId !== null || target.isSelf) return;
    setBusyId(target.id);
    try {
      const res = await apiRequest<{
        isNantagged: boolean;
        followStatus: 'none' | 'pending' | 'following';
      }>(`/api/nantag/${target.id}`, { method: 'POST' });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? { ...u, isNantagged: res.isNantagged, followStatus: res.followStatus }
            : u
        )
      );
      onFollowChanged?.();
    } catch {
      // ignore transient toggle error
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-label={title}
    >
      <div
        className="w-full sm:max-w-md ng-surface border rounded-t-3xl sm:rounded-2xl max-h-[80vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b ng-border flex items-center justify-between">
          <h2 className="font-display text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center ng-muted hover:opacity-80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {loading ? (
            <div className="py-10 text-center text-sm ng-muted">Loading...</div>
          ) : error ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--ng-danger)' }}>
              {error}
            </div>
          ) : users.length === 0 ? (
            <div className="py-10 text-center text-sm ng-muted">{emptyText}</div>
          ) : (
            users.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 px-2 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
              >
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateProfile(item.username);
                  }}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <Avatar src={item.avatarUrl} name={item.displayName} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-sm font-semibold truncate">
                      <span className="truncate">{item.username}</span>
                      {item.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                    <div className="text-xs ng-muted truncate">{item.displayName}</div>
                  </div>
                </button>

                {!item.isSelf && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void toggleNantag(item)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold shrink-0 min-h-[32px] disabled:opacity-50 ${
                      item.isNantagged || item.followStatus === 'pending'
                        ? 'ng-surface-alt border ng-border'
                        : 'ng-btn-primary'
                    }`}
                  >
                    {item.followStatus === 'pending'
                      ? 'Requested'
                      : item.isNantagged
                        ? 'Nantagged'
                        : item.isPrivate
                          ? 'Request'
                          : 'Nantag'}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
