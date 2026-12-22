import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, MessageCircle, Search, Send } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import type { ConversationItem, DirectMessage, UserSummary } from '../types';

interface MessagesPageProps {
  initialPeerId?: number | null;
  onNavigate: (path: string) => void;
}

export function MessagesPage({ initialPeerId = null, onNavigate }: MessagesPageProps) {
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activePeer, setActivePeer] = useState<{
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  } | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    try {
      const res = await apiRequest<{ conversations: ConversationItem[] }>('/api/messages/conversations');
      setConversations(res.conversations);
    } catch {
      // ignore
    }
  }, []);

  const openThread = useCallback(async (peerId: number) => {
    try {
      const res = await apiRequest<{
        peer: { id: number; username: string; displayName: string; avatarUrl: string; hasBadge?: boolean };
        messages: DirectMessage[];
      }>(`/api/messages/thread/${peerId}`);
      setActivePeer(res.peer);
      setMessages(res.messages);
      setSearchQuery('');
      setSearchResults([]);
      loadConversations();
    } catch {
      // ignore
    }
  }, [loadConversations]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (initialPeerId) {
      openThread(initialPeerId);
    }
  }, [initialPeerId, openThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Light polling while viewing an active thread
  useEffect(() => {
    if (!activePeer) return;
    const interval = window.setInterval(() => {
      apiRequest<{ messages: DirectMessage[] }>(`/api/messages/thread/${activePeer.id}`)
        .then((res) => setMessages(res.messages))
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(interval);
  }, [activePeer]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ users: UserSummary[] }>(`/api/users/search?q=${encodeURIComponent(searchQuery)}`)
        .then((res) => setSearchResults(res.users.filter((u) => !u.isSelf)))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const sendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePeer || !draft.trim() || sending) return;
    setSending(true);
    try {
      const res = await apiRequest<{ message: DirectMessage }>('/api/messages', {
        method: 'POST',
        body: { receiverId: activePeer.id, body: draft.trim() },
      });
      setMessages((prev) => [...prev, res.message]);
      setDraft('');
      loadConversations();
    } catch {
      // ignore
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-0 sm:px-6 py-0 sm:py-6 h-[calc(100vh-110px)] lg:h-screen flex">
      <div className="ng-surface border-0 sm:border sm:rounded-3xl overflow-hidden flex w-full h-full">
        {/* Left Inbox Pane */}
        <aside
          className={`${
            activePeer ? 'hidden md:flex' : 'flex'
          } flex-col w-full md:w-[320px] border-r ng-border shrink-0`}
        >
          <div className="p-4 border-b ng-border space-y-3">
            <h1 className="font-display text-xl font-bold">Messages</h1>
            <div className="relative">
              <Search className="w-4 h-4 ng-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Start chat with a user..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: 'var(--ng-border)' }}>
            {searchQuery.trim() ? (
              searchResults.length === 0 ? (
                <p className="text-xs ng-muted text-center py-8">No matching users found.</p>
              ) : (
                searchResults.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => openThread(person.id)}
                    className="w-full px-4 py-3 flex items-center gap-3 text-left hover:opacity-85 transition-opacity"
                  >
                    <Avatar src={person.avatarUrl} name={person.displayName} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-sm font-semibold">
                        <span className="truncate">{person.displayName}</span>
                        {person.hasBadge && <VerifiedBadge size="xs" />}
                      </div>
                      <div className="text-xs ng-muted truncate">@{person.username}</div>
                    </div>
                  </button>
                ))
              )
            ) : conversations.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <MessageCircle className="w-8 h-8 mx-auto ng-muted opacity-70" />
                <p className="text-xs ng-muted">
                  Search above to start a direct conversation or share a post.
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const selected = activePeer?.id === conv.peer.id;
                return (
                  <button
                    key={conv.peer.id}
                    type="button"
                    onClick={() => openThread(conv.peer.id)}
                    className="w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--ng-accent-soft)' : 'transparent',
                    }}
                  >
                    <Avatar src={conv.peer.avatarUrl} name={conv.peer.displayName} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1 text-sm font-semibold min-w-0">
                          <span className="truncate">{conv.peer.displayName}</span>
                          {conv.peer.hasBadge && <VerifiedBadge size="xs" />}
                        </span>
                        <span className="text-[11px] ng-muted font-mono-num shrink-0">
                          {formatRelativeTime(conv.lastMessage.createdAt)}
                        </span>
                      </div>
                      <div className="text-xs ng-muted truncate">
                        {conv.lastMessage.fromSelf ? 'You: ' : ''}
                        {conv.lastMessage.body}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Chat Thread */}
        <section className={`${activePeer ? 'flex' : 'hidden md:flex'} flex-col flex-1 min-w-0`}>
          {activePeer ? (
            <>
              <div className="px-4 py-3 border-b ng-border flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActivePeer(null)}
                  className="md:hidden min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl ng-muted"
                  aria-label="Back to inbox"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${activePeer.username}`)}
                  className="flex items-center gap-3 min-w-0 text-left"
                >
                  <Avatar src={activePeer.avatarUrl} name={activePeer.displayName} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-semibold">
                      <span className="truncate">{activePeer.displayName}</span>
                      {activePeer.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                    <div className="text-xs ng-muted truncate">@{activePeer.username}</div>
                  </div>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.length === 0 && (
                  <p className="text-xs ng-muted text-center py-12">
                    Say hello to @{activePeer.username}.
                  </p>
                )}

                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.fromSelf ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[78%] sm:max-w-[65%] rounded-2xl overflow-hidden ${
                        msg.fromSelf ? 'ng-btn-primary' : 'ng-surface-alt border ng-border'
                      }`}
                    >
                      {msg.sharedPost && (
                        <button
                          type="button"
                          onClick={() => onNavigate(`/post/${msg.sharedPost!.id}`)}
                          className="block w-full text-left border-b border-white/10"
                        >
                          <div className="w-60 aspect-[4/3] bg-black/15">
                            <MediaFrame
                              src={msg.sharedPost.mediaUrl}
                              kind={msg.sharedPost.mediaKind}
                              alt={msg.sharedPost.caption}
                              controls={false}
                            />
                          </div>
                          <div className="px-3 py-2 space-y-0.5">
                            <div className="text-[11px] font-semibold opacity-80">
                              {msg.sharedPost.postType === 'insight' ? 'Insight' : 'Post'} · @{msg.sharedPost.authorUsername}
                            </div>
                            {msg.sharedPost.caption && (
                              <div className="text-xs line-clamp-2 opacity-90">{msg.sharedPost.caption}</div>
                            )}
                          </div>
                        </button>
                      )}
                      {msg.body && <p className="px-3.5 py-2.5 text-sm leading-relaxed">{msg.body}</p>}
                    </div>
                    <span className="text-[10px] ng-muted font-mono-num mt-1 px-1">
                      {formatRelativeTime(msg.createdAt)}
                    </span>
                  </div>
                ))}
                <div ref={endRef} />
              </div>

              <form onSubmit={sendMessage} className="p-3 border-t ng-border flex items-center gap-2">
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Write a message..."
                  maxLength={1000}
                  className="flex-1 px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
                <button
                  type="submit"
                  disabled={!draft.trim() || sending}
                  aria-label="Send message"
                  className="min-w-[44px] min-h-[44px] rounded-xl ng-btn-primary flex items-center justify-center disabled:opacity-45"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2">
              <MessageCircle className="w-10 h-10 ng-muted opacity-50" />
              <h2 className="font-display text-lg font-bold">Direct Messages</h2>
              <p className="text-sm ng-muted max-w-xs">
                Select a conversation or search for any verified user to start chatting or sharing Posts and Insights.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
