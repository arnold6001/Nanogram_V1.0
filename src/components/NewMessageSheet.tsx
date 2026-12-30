import { useEffect, useState } from 'react';
import { ArrowLeft, Search, Users } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { UserSummary } from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface NewMessageSheetProps {
  open: boolean;
  onClose: () => void;
  onSelectUser: (user: UserSummary) => void;
  onCreateGroup: () => void;
}

export function NewMessageSheet({
  open,
  onClose,
  onSelectUser,
  onCreateGroup,
}: NewMessageSheetProps) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const q = query.trim();
      const endpoint = q ? `/api/users/search?q=${encodeURIComponent(q)}&limit=30` : '/api/users/suggested';
      apiRequest<{ users: UserSummary[] }>(endpoint)
        .then((res) => {
          if (active) {
            setUsers((res.users || []).filter((u) => !u.isSelf));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md h-[88vh] sm:h-[78vh] ng-surface border ng-border rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b ng-border flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-display text-lg font-bold">New message</h2>
        </div>

        {/* Search */}
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type a name or group"
              className="w-full pl-11 pr-4 py-2.5 rounded-full ng-surface-alt text-[15px] outline-none border border-white/10 focus:border-[#0095f6]"
              style={{ color: 'var(--ng-text)' }}
            />
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          {/* Create a new group row */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateGroup();
            }}
            className="w-full px-2 py-3 rounded-2xl flex items-center gap-3.5 hover:bg-white/5 transition-colors text-left"
          >
            <span className="w-11 h-11 rounded-full bg-white/12 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </span>
            <span className="text-[15px] font-semibold">Create a new group</span>
          </button>

          <div className="px-2 pt-3 pb-1.5 text-sm font-bold">Suggested</div>

          {loading ? (
            <p className="text-xs ng-muted text-center py-8">Loading people...</p>
          ) : users.length === 0 ? (
            <p className="text-xs ng-muted text-center py-8">No matching users found.</p>
          ) : (
            <div className="space-y-0.5">
              {users.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => {
                    onSelectUser(person);
                    onClose();
                  }}
                  className="w-full px-2 py-2.5 rounded-2xl flex items-center gap-3.5 hover:bg-white/5 transition-colors text-left"
                >
                  <Avatar src={person.avatarUrl} name={person.displayName} size="md" className="shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold truncate inline-flex items-center gap-1.5">
                      <span className="truncate">{person.displayName}</span>
                      {person.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
