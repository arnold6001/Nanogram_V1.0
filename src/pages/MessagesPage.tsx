import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  Heart,
  Home,
  ImagePlus,
  MessageCircle,
  Mic,
  Pencil,
  PlusSquare,
  Reply,
  Search,
  Send,
  Settings,
  SmilePlus,
  Sparkles,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { NotesBar } from '../components/NotesBar';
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
  initialPeerUsername?: string | null;
  onNavigate: (path: string) => void;
  onOpenCreate?: () => void;
  unreadNotificationsCount?: number;
}

export function MessagesPage({
  initialPeerId = null,
  initialPeerUsername = null,
  onNavigate,
  onOpenCreate,
  unreadNotificationsCount = 0,
}: MessagesPageProps) {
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
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread'>('all');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<DirectMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<DirectMessage | null>(null);
  const [attachment, setAttachment] = useState<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [confirmUnsendId, setConfirmUnsendId] = useState<number | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const [reactionMenuMessageId, setReactionMenuMessageId] = useState<number | null>(null);
  const [messageError, setMessageError] = useState('');
  const [peerOnline, setPeerOnline] = useState(false);
  const [nanoBotInfo, setNanoBotInfo] = useState<{
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
    bio: string;
  } | null>(null);
  const [nanoBotStarters, setNanoBotStarters] = useState<string[]>([
    'Who is your owner?',
    'Live Nanogram stats',
    'Give me 5 post ideas',
    'Write me a cool bio',
  ]);
  const [confirmClearAi, setConfirmClearAi] = useState(false);
  const [clearingAi, setClearingAi] = useState(false);
  const isNanoBotActive = activePeer?.username.toLowerCase() === 'nanobot';
  const firebaseMessagesRef = useRef<(() => void) | null>(null);
  const firebasePresenceRef = useRef<(() => void) | null>(null);
  const firebaseTypingRef = useRef<(() => void) | null>(null);
  const firebasePresenceCleanupRef = useRef<(() => void) | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordShouldSendRef = useRef(true);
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
    apiRequest<{
      bot: {
        id: number;
        username: string;
        displayName: string;
        avatarUrl: string;
        hasBadge: boolean;
        bio: string;
      };
      starterPrompts: string[];
    }>('/api/ai/info')
      .then((res) => {
        setNanoBotInfo(res.bot);
        if (Array.isArray(res.starterPrompts) && res.starterPrompts.length > 0) {
          setNanoBotStarters(res.starterPrompts);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (initialPeerId) {
      openThread(initialPeerId);
    } else if (initialPeerUsername) {
      apiRequest<{ peer: { id: number } }>(
        `/api/messages/resolve/${encodeURIComponent(initialPeerUsername)}`
      )
        .then((res) => {
          void openThread(res.peer.id);
        })
        .catch(() => {
          setSearchQuery(initialPeerUsername);
        });
    }
  }, [initialPeerId, initialPeerUsername, openThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Keep the open conversation fresh for read receipts, typing status, and fast Nano AI replies.
  useEffect(() => {
    if (!activePeer) return;
    const pollMs = activePeer.username.toLowerCase() === 'nanobot' ? 1500 : 2500;
    const interval = window.setInterval(() => {
      apiRequest<{ messages: DirectMessage[]; isPeerTyping: boolean }>(`/api/messages/thread/${activePeer.id}`)
        .then((res) => {
          setMessages(res.messages);
          setPeerTyping(res.isPeerTyping);
        })
        .catch(() => {});
    }, pollMs);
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
    if (confirmUnsendId !== message.id) {
      setConfirmUnsendId(message.id);
      return;
    }
    setConfirmUnsendId(null);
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

  const clearRecordTimer = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  };

  const stopVoiceRecording = (shouldSend: boolean) => {
    recordShouldSendRef.current = shouldSend;
    clearRecordTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore stop race
      }
    } else {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
      setRecordingSec(0);
    }
  };

  const uploadAndSendVoiceNote = async (file: File) => {
    if (!activePeer || !user) return;
    setUploading(true);
    setMessageError('');
    try {
      const uploaded = await uploadFirebaseChatMedia(
        getFirebaseChatId(user.id, activePeer.id),
        file
      );
      const res = await apiRequest<{ message: DirectMessage }>('/api/messages', {
        method: 'POST',
        body: {
          receiverId: activePeer.id,
          body: '',
          mediaUrl: uploaded.mediaUrl,
          mediaKind: 'audio',
          replyToId: replyTarget?.id,
        },
      });
      setMessages((prev) => [...prev, res.message]);
      setReplyTarget(null);
      loadConversations();
      if (user) {
        void sendFirebaseMessage({
          chatId: getFirebaseChatId(user.id, activePeer.id),
          senderId: user.id,
          recipientId: activePeer.id,
          text: '',
          mediaUrl: uploaded.mediaUrl,
          mediaType: 'audio',
          replyTo: null,
        });
      }
    } catch (err) {
      setMessageError(err instanceof Error ? err.message : 'Could not send voice message.');
    } finally {
      setUploading(false);
    }
  };

  const startVoiceRecording = async () => {
    if (!activePeer || !user) {
      setMessageError('Open a conversation before recording a voice message.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessageError('Voice recording is not supported by this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;

      const candidateTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const supportedMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ''
          : '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      const chunks: Blob[] = [];
      recordShouldSendRef.current = true;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        clearRecordTimer();
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        setRecordingSec(0);
        setMessageError('Recording failed. Check microphone permissions and try again.');
      };
      recorder.onstop = () => {
        clearRecordTimer();
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        const shouldSend = recordShouldSendRef.current;
        setRecording(false);
        setRecordingSec(0);
        if (!shouldSend) return;

        const baseMime = (recorder.mimeType || supportedMime || 'audio/webm').split(';', 1)[0].trim().toLowerCase();
        const safeMime = baseMime.startsWith('audio/') ? baseMime : 'audio/webm';
        const blob = new Blob(chunks, { type: safeMime });
        if (blob.size < 256) {
          setMessageError('Recording was too short. Speak for at least 1 second and tap Send.');
          return;
        }
        const extension = safeMime.includes('mp4') || safeMime.includes('m4a')
          ? 'm4a'
          : safeMime.includes('ogg')
            ? 'ogg'
            : safeMime.includes('aac')
              ? 'aac'
              : 'webm';
        const voiceFile = new File([blob], `voice-message-${Date.now()}.${extension}`, {
          type: safeMime,
        });
        void uploadAndSendVoiceNote(voiceFile);
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      setRecordingSec(0);
      clearRecordTimer();
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
      setMessageError('');
    } catch {
      setMessageError('Microphone access was denied or unavailable in this browser.');
    }
  };

  useEffect(() => () => {
    clearRecordTimer();
    if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (recorderRef.current?.state === 'recording') {
      recordShouldSendRef.current = false;
      recorderRef.current.stop();
    }
  }, []);

  const lastOutgoingMessageId = [...messages].reverse().find((message) => message.fromSelf)?.id;
  const totalUnreadMessages = conversations.reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);
  const visibleConversations =
    inboxFilter === 'unread'
      ? conversations.filter((conv) => conv.unreadCount > 0)
      : conversations;

  return (
    <div className="max-w-6xl mx-auto px-0 lg:px-6 py-0 lg:py-5 h-dvh lg:h-screen flex">
      <div
        className="border-0 lg:border lg:rounded-3xl overflow-hidden flex w-full h-full"
        style={{
          backgroundColor: 'var(--ng-bg)',
          borderColor: 'var(--ng-border)',
        }}
      >
        {/* Left Inbox Pane */}
        <aside
          className={`${
            activePeer ? 'hidden md:flex' : 'flex'
          } flex-col w-full md:w-[370px] border-r-0 md:border-r shrink-0`}
          style={{ borderColor: 'var(--ng-border)', backgroundColor: 'var(--ng-bg)' }}
        >
          {/* Centered Username Header matching screenshot */}
          <div className="relative px-4 pt-4 pb-3 flex items-center justify-between">
            <div className="w-10 h-10 flex items-center justify-start">
              <button
                type="button"
                onClick={() => onNavigate('/')}
                aria-label="Back to feed"
                className="md:hidden w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:opacity-80"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              className="flex items-center gap-1.5 font-display text-[19px] font-bold tracking-tight min-w-0 max-w-[70%]"
              style={{ color: 'var(--ng-text)' }}
              aria-expanded={accountMenuOpen}
            >
              <span className="truncate">{user?.username || 'Messages'}</span>
              <ChevronDown className="w-4 h-4 shrink-0 opacity-85" />
              {(totalUnreadMessages > 0 || unreadNotificationsCount > 0) && (
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: '#ff3040' }}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => searchInputRef.current?.focus()}
              aria-label="Start new message"
              className="w-10 h-10 rounded-full flex items-center justify-end hover:opacity-80 transition-opacity"
              style={{ color: 'var(--ng-text)' }}
            >
              <SquarePen className="w-[22px] h-[22px]" strokeWidth={1.9} />
            </button>

            {/* Quick-access menu so zero mobile features are removed */}
            {accountMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setAccountMenuOpen(false)}
                />
                <div
                  className="absolute left-1/2 -translate-x-1/2 top-14 z-40 w-56 rounded-2xl border p-1.5 shadow-2xl space-y-0.5"
                  style={{
                    backgroundColor: 'var(--ng-surface)',
                    borderColor: 'var(--ng-border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onNavigate('/');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:opacity-85 text-left"
                  >
                    <Home className="w-4 h-4 ng-muted" />
                    <span>Home Feed</span>
                  </button>
                  {onOpenCreate && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onOpenCreate();
                      }}
                      className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:opacity-85 text-left"
                    >
                      <PlusSquare className="w-4 h-4 ng-muted" />
                      <span>Create Post</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onNavigate('/notifications');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-sm hover:opacity-85 text-left"
                  >
                    <span className="flex items-center gap-2.5">
                      <Heart className="w-4 h-4 ng-muted" />
                      <span>Notifications</span>
                    </span>
                    {unreadNotificationsCount > 0 && (
                      <span
                        className="min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center font-mono-num"
                        style={{ backgroundColor: '#ff3040' }}
                      >
                        {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onNavigate('/saved');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:opacity-85 text-left"
                  >
                    <Bookmark className="w-4 h-4 ng-muted" />
                    <span>Saved</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onNavigate('/settings');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:opacity-85 text-left"
                  >
                    <Settings className="w-4 h-4 ng-muted" />
                    <span>Settings</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Scrollable Inbox Body (Search Pill + Notes Bubbles + Conversations) */}
          <div className="flex-1 overflow-y-auto pb-24 lg:pb-4">
            {/* Rounded Search Pill */}
            <div className="px-4 pb-2.5">
              <div className="relative">
                <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search people or chats..."
                  className="w-full pl-11 pr-9 py-2.5 rounded-full ng-surface-alt text-[14px] outline-none border border-transparent focus:border-white/15 transition-colors"
                  style={{ color: 'var(--ng-text)' }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 ng-muted hover:opacity-80"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* 24-Hour Status Notes Row (only when not actively searching) */}
            {!searchQuery.trim() && (
              <div className="pb-2">
                <NotesBar
                  variant="inbox"
                  onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
                  onReplyInMessages={(username) => {
                    const match = conversations.find(
                      (c) => c.peer.username.toLowerCase() === username.toLowerCase()
                    );
                    if (match) {
                      void openThread(match.peer.id);
                    } else {
                      setSearchQuery(username);
                      searchInputRef.current?.focus();
                    }
                  }}
                />
              </div>
            )}

            {/* Pinned Nano AI (@nanobot) Quick Entry */}
            {!searchQuery.trim() && nanoBotInfo && (
              <div className="px-4 pb-2">
                <button
                  type="button"
                  onClick={() => void openThread(nanoBotInfo.id)}
                  className="w-full p-2.5 rounded-2xl border ng-border ng-surface-alt hover:opacity-90 transition-opacity flex items-center gap-3 text-left"
                >
                  <img
                    src={nanoBotInfo.avatarUrl || '/nanobot-avatar.svg'}
                    alt="Nano AI"
                    className="w-10 h-10 rounded-full shrink-0 border border-white/15"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold">
                      <span className="truncate">{nanoBotInfo.displayName}</span>
                      <VerifiedBadge size="xs" />
                      <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                    </div>
                    <div className="text-[11px] ng-muted truncate">
                      @{nanoBotInfo.username} · Self-aware AI inside Nanogram
                    </div>
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0"
                    style={{ backgroundColor: 'var(--ng-brand-blue)', color: '#ffffff' }}
                  >
                    Ask
                  </span>
                </button>
              </div>
            )}

            {/* Messages / Unread Requests Section Header */}
            <div className="px-4 pt-2 pb-2 flex items-center justify-between">
              <h1 className="text-[16px] font-bold tracking-tight inline-flex items-center gap-2">
                <span>
                  {searchQuery.trim()
                    ? 'People'
                    : inboxFilter === 'unread'
                      ? 'Unread'
                      : 'Messages'}
                </span>
                {!searchQuery.trim() && totalUnreadMessages > 0 && (
                  <span
                    className="min-w-[20px] h-[20px] px-1.5 rounded-full text-[11px] font-bold text-white inline-flex items-center justify-center font-mono-num"
                    style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                  >
                    {totalUnreadMessages > 99 ? '99+' : totalUnreadMessages}
                  </span>
                )}
              </h1>
              {!searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() =>
                    setInboxFilter((prev) => (prev === 'all' ? 'unread' : 'all'))
                  }
                  className="text-[14px] font-semibold transition-opacity hover:opacity-80"
                  style={{ color: 'var(--ng-brand-blue)' }}
                >
                  {inboxFilter === 'unread'
                    ? 'All messages'
                    : totalUnreadMessages > 0
                      ? `Requests (${totalUnreadMessages})`
                      : 'Unread'}
                </button>
              )}
            </div>

            {/* Borderless Conversation List */}
            <div className="space-y-0.5">
              {searchQuery.trim() ? (
                searchResults.length === 0 ? (
                  <p className="text-sm ng-muted text-center py-10">No matching users found.</p>
                ) : (
                  searchResults.map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => openThread(person.id)}
                      className="w-full px-4 py-2.5 flex items-center gap-3.5 text-left hover:bg-white/5 transition-colors"
                    >
                      <Avatar src={person.avatarUrl} name={person.displayName} size="lg" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[15px] font-semibold">
                          <span className="truncate">{person.displayName}</span>
                          {person.hasBadge && <VerifiedBadge size="xs" />}
                        </div>
                        <div className="text-[13px] ng-muted truncate">@{person.username}</div>
                      </div>
                    </button>
                  ))
                )
              ) : visibleConversations.length === 0 ? (
                <div className="p-10 text-center space-y-2.5">
                  <MessageCircle className="w-9 h-9 mx-auto ng-muted opacity-60" />
                  <p className="text-sm font-medium">
                    {inboxFilter === 'unread' ? 'All caught up' : 'No conversations yet'}
                  </p>
                  <p className="text-xs ng-muted max-w-[240px] mx-auto">
                    {inboxFilter === 'unread'
                      ? 'You have no unread messages right now.'
                      : 'Search above to start a direct chat or share a post.'}
                  </p>
                </div>
              ) : (
                visibleConversations.map((conv) => {
                  const selected = activePeer?.id === conv.peer.id;
                  const isUnread = conv.unreadCount > 0;
                  const relTime = formatRelativeTime(conv.lastMessage.createdAt);
                  const subtitle = conv.lastMessage.fromSelf
                    ? relTime === 'now'
                      ? 'Sent just now'
                      : `Sent ${relTime} ago`
                    : `${conv.lastMessage.body || 'Sent an attachment'} · ${relTime}`;

                  return (
                    <button
                      key={conv.peer.id}
                      type="button"
                      onClick={() => openThread(conv.peer.id)}
                      className="w-full px-4 py-2.5 flex items-center gap-3.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/[0.04]"
                      style={{
                        backgroundColor: selected ? 'var(--ng-accent-soft)' : 'transparent',
                      }}
                    >
                      <div className="relative shrink-0">
                        <Avatar
                          src={conv.peer.avatarUrl}
                          name={conv.peer.displayName}
                          size="lg"
                          className="[&>div]:w-[56px] [&>div]:h-[56px] [&>div]:border-0"
                        />
                        {conv.unreadCount > 0 && (
                          <span
                            aria-hidden="true"
                            className="ng-online-dot absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[15px] min-w-0">
                          <span
                            className={`truncate ${isUnread ? 'font-bold' : 'font-semibold'}`}
                          >
                            {conv.peer.displayName}
                          </span>
                          {conv.peer.hasBadge && <VerifiedBadge size="xs" />}
                        </div>
                        <div
                          className={`text-[13px] truncate ${
                            isUnread ? 'font-semibold' : 'ng-muted'
                          }`}
                          style={isUnread ? { color: 'var(--ng-text)' } : undefined}
                        >
                          {subtitle}
                        </div>
                      </div>
                      {isUnread && (
                        <span
                          aria-label={`${conv.unreadCount} unread messages`}
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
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
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <Avatar src={activePeer.avatarUrl} name={activePeer.displayName} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-semibold">
                      <span className="truncate">{activePeer.displayName}</span>
                      {activePeer.hasBadge && <VerifiedBadge size="xs" />}
                      {isNanoBotActive && (
                        <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                      )}
                    </div>
                    <div className="text-xs ng-muted truncate inline-flex items-center gap-1.5">
                      <span>@{activePeer.username}</span>
                      {(peerOnline || isNanoBotActive) && (
                        <>
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                          <span>{isNanoBotActive ? 'Always online' : 'Active now'}</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
                {isNanoBotActive && messages.length > 0 && (
                  <button
                    type="button"
                    disabled={clearingAi}
                    onClick={() => {
                      if (!confirmClearAi) {
                        setConfirmClearAi(true);
                        return;
                      }
                      setClearingAi(true);
                      setConfirmClearAi(false);
                      void apiRequest('/api/ai/reset', { method: 'POST' })
                        .then(() => {
                          setMessages([]);
                          void loadConversations();
                        })
                        .catch((err) => setMessageError((err as Error).message))
                        .finally(() => setClearingAi(false));
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border shrink-0 transition-colors ${
                      confirmClearAi
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'ng-border ng-surface-alt ng-muted hover:opacity-85'
                    }`}
                  >
                    {clearingAi ? 'Clearing...' : confirmClearAi ? 'Confirm clear?' : 'Clear chat'}
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.length === 0 && (
                  <div className="py-12 flex flex-col items-center gap-4 text-center">
                    <Avatar src={activePeer.avatarUrl} name={activePeer.displayName} size="lg" />
                    <div className="space-y-1 max-w-xs">
                      <p className="text-sm font-semibold inline-flex items-center gap-1.5">
                        <span>{activePeer.displayName}</span>
                        {isNanoBotActive && (
                          <Sparkles className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
                        )}
                      </p>
                      <p className="text-xs ng-muted">
                        {isNanoBotActive
                          ? 'Self-aware AI built for Nanogram. Ask me about my owner, live stats, captions, ideas, code, or anything else!'
                          : `Say hello to @${activePeer.username} to start your chat.`}
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2 max-w-sm">
                      {(isNanoBotActive
                        ? nanoBotStarters
                        : ['Hey! 👋', 'How are you?', 'Love your latest post! 🔥', 'Free to chat?']
                      ).map((starter) => (
                        <button
                          key={starter}
                          type="button"
                          onClick={() => {
                            setDraft(starter);
                            announceTyping();
                          }}
                          className="px-3.5 py-1.5 rounded-full ng-surface-alt border ng-border text-xs font-medium hover:opacity-85 transition-opacity"
                        >
                          {starter}
                        </button>
                      ))}
                    </div>
                  </div>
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
                        <div className="px-3 py-2.5 flex flex-col gap-1 min-w-[210px] max-w-[min(19rem,76vw)]">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold opacity-85">
                            <Mic className="w-3.5 h-3.5 shrink-0" />
                            <span>Voice note</span>
                          </div>
                          <audio
                            src={msg.mediaUrl}
                            controls
                            preload="metadata"
                            className="w-full h-9"
                          />
                        </div>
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
                                aria-label={confirmUnsendId === msg.id ? 'Confirm unsend message' : 'Unsend message'}
                                title={confirmUnsendId === msg.id ? 'Tap again to unsend' : 'Unsend'}
                                className={
                                  confirmUnsendId === msg.id
                                    ? 'px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold'
                                    : 'ng-muted hover:opacity-70'
                                }
                              >
                                {confirmUnsendId === msg.id ? 'Unsend?' : <Trash2 className="w-3 h-3" />}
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
                {peerTyping && (
                  <p className="text-xs ng-muted inline-flex items-center gap-1.5 px-1">
                    {isNanoBotActive && (
                      <Sparkles className="w-3.5 h-3.5 animate-pulse" style={{ color: 'var(--ng-brand-blue)' }} />
                    )}
                    <span>{isNanoBotActive ? 'Nano AI is thinking…' : 'Typing…'}</span>
                  </p>
                )}
                <div ref={endRef} />
              </div>

              <div className="border-t ng-border p-3 pb-[86px] lg:pb-3 space-y-2">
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
                {recording ? (
                  <div className="flex items-center gap-2.5 px-3 py-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 min-h-[46px]">
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(false)}
                      aria-label="Discard voice recording"
                      className="w-9 h-9 rounded-full bg-white/10 text-rose-500 flex items-center justify-center hover:bg-rose-500/20 shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                    <span className="text-sm font-semibold font-mono-num">
                      {Math.floor(recordingSec / 60)}:{String(recordingSec % 60).padStart(2, '0')}
                    </span>
                    <span className="text-xs ng-muted truncate flex-1">Recording voice note…</span>
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(true)}
                      aria-label="Send voice recording"
                      className="px-3.5 h-9 rounded-full ng-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send
                    </button>
                  </div>
                ) : (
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
                      onClick={() => void startVoiceRecording()}
                      disabled={uploading || Boolean(editingMessage)}
                      aria-label="Record voice message"
                      className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center ng-muted hover:text-[#5b9bff] disabled:opacity-40"
                    >
                      <Mic className="w-5 h-5" />
                    </button>
                    <input
                      type="text"
                      value={draft}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        if (!editingMessage) announceTyping();
                      }}
                      placeholder={uploading ? 'Uploading media…' : editingMessage ? 'Edit your message...' : 'Write a message...'}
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
                )}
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
