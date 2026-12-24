import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

export interface SearchableUser {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge?: boolean;
}

interface RichTextProps {
  text: string;
  onNavigate: (path: string) => void;
  lightOnDark?: boolean;
}

/**
 * Safely renders captions/comments with clickable #hashtags and @mentions.
 */
export function RichText({ text, onNavigate, lightOnDark = false }: RichTextProps) {
  const parts = text.split(/(#[\p{L}\p{N}_]{1,30}|@[a-zA-Z0-9._]{2,30})/gu);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith('#') && part.length > 1) {
          return (
            <button
              key={`h-${part}-${index}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNavigate(`/search/tag/${encodeURIComponent(part.slice(1).toLowerCase())}`);
              }}
              className="font-medium hover:underline"
              style={{ color: lightOnDark ? '#7dd3fc' : 'var(--ng-brand-blue)' }}
            >
              {part}
            </button>
          );
        }
        if (part.startsWith('@') && part.length > 2) {
          const uname = part.slice(1).replace(/\.+$/, '');
          return (
            <button
              key={`m-${part}-${index}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNavigate(`/profile/${encodeURIComponent(uname.toLowerCase())}`);
              }}
              className="font-semibold hover:underline"
              style={{ color: lightOnDark ? '#93c5fd' : 'var(--ng-brand-blue)' }}
            >
              {part}
            </button>
          );
        }
        return <span key={`t-${index}`}>{part}</span>;
      })}
    </>
  );
}

/**
 * Returns the trailing @mention query (without @) if the user is actively typing a mention at the end.
 */
export function getActiveMentionQuery(text: string): string | null {
  const match = /(?:^|[\s(])@([a-zA-Z0-9._]{0,30})$/.exec(text);
  return match ? match[1] : null;
}

/**
 * Replaces the trailing @query with the chosen @username followed by a space.
 */
export function applyMentionSelection(text: string, username: string): string {
  return text.replace(/(^|[\s(])@[a-zA-Z0-9._]{0,30}$/, `$1@${username} `);
}

interface MentionDropdownProps {
  query: string;
  onSelect: (user: SearchableUser) => void;
  dark?: boolean;
}

export function MentionDropdown({ query, onSelect, dark = false }: MentionDropdownProps) {
  const [users, setUsers] = useState<SearchableUser[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiRequest<{ users: SearchableUser[] }>(
          `/api/users/search?q=${encodeURIComponent(query)}`
        );
        if (!cancelled) setUsers(res.users.slice(0, 6));
      } catch {
        if (!cancelled) setUsers([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  if (!loading && users.length === 0) return null;

  return (
    <div
      className={`rounded-xl border shadow-xl overflow-hidden max-h-48 overflow-y-auto ${
        dark ? 'bg-zinc-900 border-white/20 text-white' : 'ng-surface ng-border'
      }`}
    >
      {loading && users.length === 0 ? (
        <div className={`px-3 py-2 text-xs ${dark ? 'text-white/60' : 'ng-muted'}`}>
          Searching people...
        </div>
      ) : (
        users.map((u) => (
          <button
            key={u.id}
            type="button"
            onClick={() => onSelect(u)}
            className={`w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs transition-colors ${
              dark ? 'hover:bg-white/10' : 'hover:bg-black/5'
            }`}
          >
            <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 font-semibold truncate">
                <span className="truncate">@{u.username}</span>
                {u.hasBadge && <VerifiedBadge size="xs" />}
              </div>
              <div className={`truncate text-[11px] ${dark ? 'text-white/60' : 'ng-muted'}`}>
                {u.displayName}
              </div>
            </div>
          </button>
        ))
      )}
    </div>
  );
}
