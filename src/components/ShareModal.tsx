import { useEffect, useState } from 'react';
import { Check, Copy, Search, Send, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { PostItem, UserSummary } from '../types';
import { Avatar } from './Avatar';

interface ShareModalProps {
  post: PostItem;
  onClose: () => void;
  onShared: (newCount: number) => void;
}

export function ShareModal({ post, onClose, onShared }: ShareModalProps) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [sentIds, setSentIds] = useState<number[]>([]);
  const [copied, setCopied] = useState(false);
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      apiRequest<{ users: UserSummary[] }>(`/api/users/search?q=${encodeURIComponent(query)}`)
        .then((res) => setUsers(res.users.filter((u) => !u.isSelf)))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/post/${post.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      const res = await apiRequest<{ sharesCount: number }>(`/api/posts/${post.id}/share`, {
        method: 'POST',
      });
      onShared(res.sharesCount);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy link automatically.');
    }
  };

  const handleSendDm = async (recipient: UserSummary) => {
    setSendingId(recipient.id);
    setError('');
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: recipient.id,
          body: `Shared a ${post.postType === 'insight' ? 'Nanogram Insight' : 'post'}`,
          sharedPostId: post.id,
        },
      });
      setSentIds((prev) => [...prev, recipient.id]);
      onShared(post.sharesCount + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md ng-surface border rounded-t-3xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">
            Share {post.postType === 'insight' ? 'Insight' : 'Post'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl ng-muted hover:opacity-80"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleCopyLink}
          className="w-full flex items-center justify-between px-4 py-3 rounded-xl border ng-border ng-surface-alt text-sm font-medium min-h-[48px]"
        >
          <span className="truncate">/post/{post.id}</span>
          <span className="flex items-center gap-1.5 text-xs font-semibold shrink-0 ml-2">
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied' : 'Copy link'}
          </span>
        </button>

        <div className="relative">
          <Search className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Send directly to a user..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
            style={{ color: 'var(--ng-text)' }}
          />
        </div>

        {error && (
          <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}>
            {error}
          </p>
        )}

        <div className="overflow-y-auto space-y-2 flex-1 min-h-[120px] pr-1">
          {users.length === 0 ? (
            <p className="text-xs ng-muted text-center py-6">No matching users found.</p>
          ) : (
            users.map((person) => {
              const sent = sentIds.includes(person.id);
              return (
                <div key={person.id} className="flex items-center justify-between gap-3 py-1.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={person.avatarUrl} name={person.displayName} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{person.displayName}</div>
                      <div className="text-xs ng-muted truncate">@{person.username}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={sent || sendingId === person.id}
                    onClick={() => handleSendDm(person)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[36px] ${
                      sent ? 'border ng-border ng-muted' : 'ng-btn-primary'
                    }`}
                  >
                    {sent ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Sent
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        {sendingId === person.id ? 'Sending' : 'Send'}
                      </>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
