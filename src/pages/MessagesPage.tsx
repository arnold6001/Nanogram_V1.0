import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  ImagePlus,
  MessageCircle,
  Mic,
  Pencil,
  Reply,
  Search,
  Send,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import {
  editFirebaseMessage,
  getFirebaseChatId,
  listenToFirebaseMessages,
  listenToFirebasePresence,
  listenToFirebaseTyping,
  markFirebaseChatSeen,
  sendFirebaseMessage,
  setFirebasePresence,
  setFirebaseTyping,
  toggleFirebaseReaction,
  unsendFirebaseMessage,
  uploadFirebaseChatMedia,
  type FirebaseChatMessage,
} from '../lib/firebaseMessaging';
import type { ConversationItem, DirectMessage, UserSummary } from '../types';

const MESSAGE_REACTIONS = ['❤️', '😂', '😮', '😢', '🙌', '👍'];

interface MessagesPageProps {
  initialPeerId?: number | null;
  onNavigate: (path: string) => void;
}

export function MessagesPage({ initialPeerId = null, onNavigate }: MessagesPageProps) {
  const { user } = useAuth();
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
  const [replyTarget, setReplyTarget] = useState<DirectMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<DirectMessage | null>(null);
  const [attachment, setAttachment] = useState<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [reactionMenuMessageId, setReactionMenuMessageId] = useState<number | null>(null);
  const [messageError, setMessageError] = useState('');
  const [peerOnline, setPeerOnline] = useState(false);
  const firebaseMessagesRef = useRef<(() => void) | null>(null);
  const firebasePresenceRef = useRef<(() => void) | null>(null);
  const firebaseTypingRef = useRef<(() => void) | null>(null);
  const firebasePresenceCleanupRef = useRef<(() => void) | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const typingActiveRef = useRef(false);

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
        isPeerTyping: boolean;
      }>(`/api/messages/thread/${peerId}`);
      setActivePeer(res.peer);
      setMessages(res.messages);
      setPeerTyping(res.isPeerTyping);
      setMessageError('');
      setSearchQuery('');
      setSearchResults([]);
      setReplyTarget(null);
      setEditingMessage(null);
      if (firebaseMessagesRef.current) firebaseMessagesRef.current();
      if (firebasePresenceRef.current) firebasePresenceRef.current();
      if (firebaseTypingRef.current) firebaseTypingRef.current();
      if (user) {
        const chatId = getFirebaseChatId(user.id, peerId);
        firebaseMessagesRef.current = listenToFirebaseMessages(chatId, (firebaseMessages) => {
          if (firebaseMessages.length > 0) {
            setMessages((existing) => {
              const existingIds = new Set(existing.map((message) => String(message.id)));
              const mirrored = firebaseMessages
                .filter((message) => !existingIds.has(message.id))
                .map((message): DirectMessage => ({
                  id: Number.isFinite(Number(message.id)) ? Number(message.id) : existing.length + 1,
                  fromSelf: message.senderId === user.id,
                  body: message.text,
                  createdAt: message.createdAt || Date.now(),
                  editedAt: message.isEdited ? Date.now() : null,
                  isUnsent: Boolean(message.isUnsent),
                  readAt: message.seenBy?.[String(user.id)] ? Date.now() : null,
                  replyTo: message.replyTo
                    ? { id: Number(message.replyTo.messageId) || 0, body: message.replyTo.snippet, fromSelf: false }
                    : null,
                  mediaUrl: message.mediaUrl || null,
                  mediaKind: message.mediaType === 'image' || message.mediaType === 'video' || message.mediaType === 'audio'
                    ? message.mediaType
                    : null,
                  reactions: Object.entries(message.reactions || {}).map(([uid, emoji]) => ({
                    emoji,
                    count: 1,
                    reactedByMe: Number(uid) === user.id,
                  })),
                  sharedPost: null,
                }));
              return [...existing, ...mirrored];
            });
          }
        });
        firebasePresenceRef.current = listenToFirebasePresence(peerId, (online) => setPeerOnline(online));
        firebaseTypingRef.current = listenToFirebaseTyping(chatId, peerId, (typing) => setPeerTyping(typing));
        void markFirebaseChatSeen(chatId, user.id);
        void setFirebasePresence(user.id, true).then((cleanup) => {
          firebasePresenceCleanupRef.current = cleanup;
        });
      }
      loadConversations();
    } catch {
      setMessageError('Could not open this conversation.');
    }
  }, [loadConversations, user]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    const interval = window.setInterval(loadConversations, 8000);
    return () => window.clearInterval(interval);
  }, [loadConversations]);

  useEffect(() => () => {
    firebaseMessagesRef.current?.();
    firebasePresenceRef.current?.();
    firebaseTypingRef.current?.();
    firebasePresenceCleanupRef.current?.();
  }, []);

  useEffect(() => {
    if (initialPeerId) {
      openThread(initialPeerId);
    }
  }, [initialPeerId, openThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Keep the open conversation fresh for read receipts and typing status.
  useEffect(() => {
    if (!activePeer) return;
    const interval = window.setInterval(() => {
      apiRequest<{ messages: DirectMessage[]; isPeerTyping: boolean }>(`/api/messages/thread/${activePeer.id}`)
        .then((res) => {
          setMessages(res.messages);
          setPeerTyping(res.isPeerTyping);
        })
        .catch(() => {});
    }, 2500);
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
    if (!activePeer || sending) return;
    if (editingMessage && !draft.trim()) return;
    if (!editingMessage && !draft.trim() && !attachment) return;
    setSending(true);
    setMessageError('');
    try {
      if (editingMessage) {
        const res = await apiRequest<{ body: string; editedAt: number }>(`/api/messages/${editingMessage.id}`, {
          method: 'PATCH',
          body: { body: draft.trim() },
        });
        setMessages((prev) => prev.map((msg) => msg.id === editingMessage.id
          ? { ...msg, body: res.body, editedAt: res.editedAt }
          : msg));
        if (user) {
          await editFirebaseMessage(getFirebaseChatId(user.id, activePeer.id), String(editingMessage.id), draft.trim());
        }
        setEditingMessage(null);
        setDraft('');
        return;
      }

      const res = await apiRequest<{ message: DirectMessage }>('/api/messages', {
        method: 'POST',
        body: {
          receiverId: activePeer.id,
          body: draft.trim(),
          replyToId: replyTarget?.id,
          mediaUrl: attachment?.mediaUrl,
          mediaKind: attachment?.mediaKind,
        },
      });
      setMessages((prev) => [...prev, res.message]);
      if (user) {
        await sendFirebaseMessage({
          chatId: getFirebaseChatId(user.id, activePeer.id),
          senderId: user.id,
          recipientId: activePeer.id,
          text: draft.trim(),
          mediaUrl: attachment?.mediaUrl,
          mediaType: attachment?.mediaKind,
          replyTo: replyTarget
            ? {
                messageId: String(replyTarget.id),
                senderName: replyTarget.fromSelf ? 'You' : activePeer.displayName,
                snippet: replyTarget.body.slice(0, 120),
              }
            : null,
        });
      }
      setDraft('');
      setReplyTarget(null);
      setAttachment(null);
      loadConversations();
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const uploadAttachment = async (file: File) => {
    if (!activePeer || !user) {
      setMessageError('Open a conversation before attaching media.');
      return;
    }
    setUploading(true);
    setMessageError('');
    try {
      const uploaded = await uploadFirebaseChatMedia(
        getFirebaseChatId(user.id, activePeer.id),
        file
      );
      setAttachment({ mediaUrl: uploaded.mediaUrl, mediaKind: uploaded.mediaType });
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const announceTyping = () => {
    if (!activePeer) return;
    if (!typingActiveRef.current) {
      typingActiveRef.current = true;
      if (user) void setFirebaseTyping(getFirebaseChatId(user.id, activePeer.id), user.id, true);
      void apiRequest(`/api/messages/typing/${activePeer.id}`, {
        method: 'POST',
        body: { isTyping: true },
      }).catch(() => {});
    }
    if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      typingActiveRef.current = false;
      if (user) void setFirebaseTyping(getFirebaseChatId(user.id, activePeer.id), user.id, false);
      void apiRequest(`/api/messages/typing/${activePeer.id}`, {
        method: 'POST',
        body: { isTyping: false },
      }).catch(() => {});
    }, 1400);
  };

  const toggleReaction = async (messageId: number, emoji: string) => {
    if (!activePeer) return;
    try {
      if (user) {
        await toggleFirebaseReaction(getFirebaseChatId(user.id, activePeer.id), String(messageId), user.id, emoji);
      }
      await apiRequest(`/api/messages/${messageId}/reaction`, {
        method: 'POST',
        body: { emoji },
      });
      setReactionMenuMessageId(null);
      const res = await apiRequest<{ messages: DirectMessage[] }>(`/api/messages/thread/${activePeer.id}`);
      setMessages(res.messages);
    } catch (err) {
      setMessageError((err as Error).message);
    }
  };

  const unsendMessage = async (message: DirectMessage) => {
    if (!activePeer) return;
    if (!window.confirm('Unsend this message for everyone in the conversation?')) return;
    try {
      await apiRequest(`/api/messages/${message.id}`, { method: 'DELETE' });
      if (user) {
        await unsendFirebaseMessage(
          getFirebaseChatId(user.id, activePeer.id),
          String(message.id),
          message.mediaUrl || undefined
        );
      }
      setMessages((prev) => prev.map((item) => item.id === message.id
        ? { ...item, body: '', sharedPost: null, mediaUrl: null, mediaKind: null, isUnsent: true, reactions: [] }
        : item));
      loadConversations();
    } catch (err) {
      setMessageError((err as Error).message);
    }
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessageError('Voice recording is not supported by this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const extension = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
        void uploadAttachment(new File([blob], `voice-message.${extension}`, { type: blob.type }));
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setMessageError('');
    } catch {
      setMessageError('Microphone access was denied or unavailable.');
    }
  };

  useEffect(() => () => {
    if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }, []);

  const lastOutgoingMessageId = [...messages].reverse().find((message) => message.fromSelf)?.id;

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
                    <div className="text-xs ng-muted truncate">
                      @{activePeer.username}{peerOnline ? ' · Active now' : ''}
                    </div>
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
                    {msg.replyTo && (
                      <div className={`max-w-[78%] sm:max-w-[65%] px-3 py-1.5 mb-1 rounded-xl text-[11px] ng-muted border ng-border ${
                        msg.fromSelf ? 'mr-1' : 'ml-1'
                      }`}>
                        Replying to: {msg.replyTo.body || 'Message unavailable'}
                      </div>
                    )}
                    <div
                      className={`max-w-[78%] sm:max-w-[65%] rounded-2xl overflow-hidden ${
                        msg.fromSelf ? 'ng-btn-primary' : 'ng-surface-alt border ng-border'
                      }`}
                    >
                      {msg.isUnsent ? (
                        <p className="px-3.5 py-2.5 text-sm italic opacity-75">Message unsent</p>
                      ) : (
                        <>
                      {msg.mediaUrl && msg.mediaKind === 'image' && (
                        <img src={msg.mediaUrl} alt="Shared image" className="max-h-80 max-w-full object-contain" />
                      )}
                      {msg.mediaUrl && msg.mediaKind === 'video' && (
                        <video src={msg.mediaUrl} controls playsInline className="max-h-80 max-w-full" />
                      )}
                      {msg.mediaUrl && msg.mediaKind === 'audio' && (
                        <audio src={msg.mediaUrl} controls className="max-w-[min(18rem,75vw)] px-2 py-2" />
                      )}
                      {msg.sharedPost && (
                        <button
                          type="button"
                          onClick={() => onNavigate(`/post/${msg.sharedPost?.id}`)}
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
                        </>
                      )}
                    </div>
                    {msg.reactions.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {msg.reactions.map((reaction) => (
                          <button
                            key={reaction.emoji}
                            type="button"
                            onClick={() => toggleReaction(msg.id, reaction.emoji)}
                            aria-label={`${reaction.emoji} reaction, ${reaction.count} total`}
                            className={`px-2 py-0.5 rounded-full border text-xs ng-surface ${
                              reaction.reactedByMe ? 'border-blue-500' : 'ng-border'
                            }`}
                          >
                            {reaction.emoji} {reaction.count}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className={`flex items-center gap-2 mt-1 px-1 ${msg.fromSelf ? 'flex-row-reverse' : ''}`}>
                      <span className="text-[10px] ng-muted font-mono-num">
                        {formatRelativeTime(msg.createdAt)}{msg.editedAt ? ' · edited' : ''}
                      </span>
                      {!msg.isUnsent && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (editingMessage) setDraft('');
                              setEditingMessage(null);
                              setAttachment(null);
                              setReplyTarget(msg);
                            }}
                            aria-label="Reply to message"
                            className="text-[10px] ng-muted hover:opacity-70 flex items-center gap-1"
                          >
                            <Reply className="w-3 h-3" /> Reply
                          </button>
                          <button
                            type="button"
                            onClick={() => setReactionMenuMessageId((current) => current === msg.id ? null : msg.id)}
                            aria-label="React to message"
                            className="ng-muted hover:opacity-70"
                          >
                            <SmilePlus className="w-3.5 h-3.5" />
                          </button>
                          {msg.fromSelf && (
                            <>
                              {!msg.isUnsent && msg.body && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMessage(msg);
                                    setReplyTarget(null);
                                    setAttachment(null);
                                    setDraft(msg.body);
                                  }}
                                  aria-label="Edit message"
                                  className="ng-muted hover:opacity-70"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void unsendMessage(msg)}
                                aria-label="Unsend message"
                                className="ng-muted hover:opacity-70"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                    {reactionMenuMessageId === msg.id && (
                      <div className="flex gap-1 mt-1 p-1 rounded-full ng-surface border ng-border">
                        {MESSAGE_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void toggleReaction(msg.id, emoji)}
                            aria-label={`React with ${emoji}`}
                            className="w-8 h-8 rounded-full hover:bg-black/10"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                    {msg.fromSelf && msg.id === lastOutgoingMessageId && msg.readAt && (
                      <span className="text-[10px] ng-muted mt-0.5 px-1">Seen</span>
                    )}
                  </div>
                ))}
                {peerTyping && <p className="text-xs ng-muted">Typing…</p>}
                <div ref={endRef} />
              </div>

              <div className="border-t ng-border p-3 space-y-2">
                {messageError && <p className="text-xs" style={{ color: 'var(--ng-danger)' }}>{messageError}</p>}
                {(replyTarget || editingMessage || attachment) && (
                  <div className="flex items-center gap-2 text-xs ng-muted">
                    <span className="flex-1 truncate">
                      {editingMessage
                        ? 'Editing message'
                        : replyTarget
                          ? `Replying to ${replyTarget.fromSelf ? 'yourself' : `@${activePeer.username}`}: ${replyTarget.body || 'attachment'}`
                          : attachment?.mediaKind === 'audio'
                            ? 'Voice message ready'
                            : `${attachment?.mediaKind} ready to send`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingMessage) setDraft('');
                        setReplyTarget(null);
                        setEditingMessage(null);
                        setAttachment(null);
                      }}
                      aria-label="Cancel reply, edit, or attachment"
                      className="p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                <form onSubmit={sendMessage} className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*,audio/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      if (file) void uploadAttachment(file);
                      event.currentTarget.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading || Boolean(editingMessage)}
                    aria-label="Attach image, video, or audio"
                    className="min-w-[40px] min-h-[40px] rounded-xl ng-muted flex items-center justify-center disabled:opacity-40"
                  >
                    <ImagePlus className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => recording ? recorderRef.current?.stop() : void startVoiceRecording()}
                    disabled={uploading || Boolean(editingMessage)}
                    aria-label={recording ? 'Stop voice recording' : 'Record voice message'}
                    className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center disabled:opacity-40 ${
                      recording ? 'text-red-500' : 'ng-muted'
                    }`}
                  >
                    {recording ? <Check className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </button>
                  <input
                    type="text"
                    value={draft}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      if (!editingMessage) announceTyping();
                    }}
                    placeholder={editingMessage ? 'Edit your message...' : 'Write a message...'}
                    maxLength={1000}
                    className="flex-1 px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <button
                    type="submit"
                    disabled={(!draft.trim() && !attachment) || sending || uploading}
                    aria-label={editingMessage ? 'Save edited message' : 'Send message'}
                    className="min-w-[44px] min-h-[44px] rounded-xl ng-btn-primary flex items-center justify-center disabled:opacity-45"
                  >
                    {editingMessage ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                  </button>
                </form>
              </div>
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
