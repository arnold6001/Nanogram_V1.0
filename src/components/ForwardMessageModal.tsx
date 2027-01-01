import { useEffect, useMemo, useState } from 'react';
import { Check, Forward, Loader2, Search, X } from 'lucide-react';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { apiRequest } from '../lib/api';
import type { ConversationItem, DirectMessage, UserSummary } from '../types';

interface ForwardMessageModalProps {
  message: DirectMessage;
  conversations: ConversationItem[];
  onClose: () => void;
  onForwarded: (count: number) => void;
}

export function ForwardMessageModal({
  message,
  conversations,
  onClose,
  onForwarded,
}: ForwardMessageModalProps) {
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const q = search.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void apiRequest<{ users: UserSummary[] }>(`/api/users/search?q=${encodeURIComponent(q)}`)
        .then((res) => setSearchResults(Array.isArray(res.users) ? res.users : []))
        .catch(() => setSearchResults([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  const candidates = useMemo(() => {
    if (search.trim()) {
      return searchResults.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        hasBadge: Boolean(u.hasBadge),
      }));
    }
    return conversations.map((c) => ({
      id: c.peer.id,
      username: c.peer.username,
      displayName: c.peerNickname || c.peer.displayName,
      avatarUrl: c.peer.avatarUrl,
      hasBadge: Boolean(c.peer.hasBadge),
    }));
  }, [search, searchResults, conversations]);

  const toggleUser = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSend = async () => {
    if (selectedIds.length === 0 || sending) return;
    setSending(true);
    setError('');
    try {
      let sentCount = 0;
      for (const receiverId of selectedIds) {
        await apiRequest('/api/messages', {
          method: 'POST',
          body: {
            receiverId,
            body: message.body || '',
            sharedPostId: message.sharedPost?.id,
            mediaUrl: message.mediaUrl || undefined,
            mediaKind: message.mediaKind || undefined,
            isForwarded: true,
          },
        });
        sentCount += 1;
      }
      onForwarded(sentCount);
    } catch (err) {
      setError((err as Error).message || 'Could not forward message.');
    } finally {
      setSending(false);
    }
  };

  const previewLabel = message.body
    ? message.body
    : message.mediaKind === 'image'
      ? 'Photo'
      : message.mediaKind === 'video'
        ? 'Video'
        : message.mediaKind === 'audio'
          ? 'Voice note'
          : message.sharedPost
            ? `Shared ${message.sharedPost.postType}`
            : 'Message';

  return (
    <div
      className="fixed inset-0 z-[145] bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Forward message"
    >
      <div
        className="w-full max-w-md max-h-[82vh] flex flex-col ng-surface border ng-border rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b ng-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Forward className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
            <h2 className="font-display text-base font-bold">Forward message</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close forward sheet"
            className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3 border-b ng-border space-y-2.5">
          <div className="px-3 py-2 rounded-xl ng-surface-alt border ng-border text-xs ng-muted line-clamp-2">
            {previewLabel}
          </div>
          <div className="relative flex items-center">
            <Search className="w-4 h-4 ng-muted absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats or people…"
              className="w-full h-9 pl-9 pr-3 rounded-xl ng-surface-alt border ng-border text-sm outline-none"
              style={{ color: 'var(--ng-text)' }}
            />
          </div>
          {error && <p className="text-xs text-rose-500">{error}</p>}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {candidates.length === 0 ? (
            <p className="text-xs ng-muted text-center py-8">No matching recipients found.</p>
          ) : (
            candidates.map((person) => {
              const selected = selectedIds.includes(person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => toggleUser(person.id)}
                  className="w-full px-3 py-2.5 rounded-2xl flex items-center gap-3 hover:bg-black/5 dark:hover:bg-white/[0.05] transition-colors text-left"
                >
                  <Avatar src={person.avatarUrl} name={person.displayName} size="sm" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate inline-flex items-center gap-1 max-w-full">
                      <span className="truncate">{person.displayName}</span>
                      {person.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                    <div className="text-xs ng-muted truncate">@{person.username}</div>
                  </div>
                  <span
                    className={`w-6 h-6 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      selected ? 'border-transparent text-white' : 'ng-border'
                    }`}
                    style={selected ? { backgroundColor: 'var(--ng-brand-blue)' } : undefined}
                  >
                    {selected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="p-4 border-t ng-border">
          <button
            type="button"
            disabled={selectedIds.length === 0 || sending}
            onClick={() => void handleSend()}
            className="w-full py-3 rounded-2xl ng-btn-primary text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-45"
          >
            {sending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Forwarding…</span>
              </>
            ) : (
              <>
                <Forward className="w-4 h-4" />
                <span>
                  {selectedIds.length === 0
                    ? 'Select recipients'
                    : `Forward to ${selectedIds.length} ${selectedIds.length === 1 ? 'chat' : 'chats'}`}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
