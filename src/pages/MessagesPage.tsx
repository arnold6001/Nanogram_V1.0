import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Globe2,
  Heart,
  Home,
  ImagePlus,
  MessageCircle,
  Mic,
  Palette,
  Pencil,
  Phone,
  Plus,
  PlusSquare,
  Reply,
  Search,
  Send,
  Settings,
  Smile,
  SmilePlus,
  Sparkles,
  SquarePen,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ChatCallModal } from '../components/ChatCallModal';
import { MediaFrame } from '../components/MediaFrame';
import { NotesBar } from '../components/NotesBar';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import type { ConversationItem, DirectMessage, UserSummary } from '../types';

const MESSAGE_REACTIONS = ['❤️', '😂', '😮', '😢', '🙌', '👍'];
const QUICK_STICKERS = ['😂', '❤️', '🔥', '🥹', '🙌', '😍', '🤝', '💯', '🎉', '😎', '🙏', '✨'];

type ChatThemeId = 'berry' | 'ocean' | 'emerald' | 'classic';
const CHAT_THEMES: Record<ChatThemeId, { label: string; bubble: string; swatch: string }> = {
  berry: {
    label: 'Midnight Berry',
    bubble: 'linear-gradient(135deg, #ec4899 0%, #9333ea 55%, #4f46e5 100%)',
    swatch: '#a855f7',
  },
  ocean: {
    label: 'Ocean Pulse',
    bubble: 'linear-gradient(135deg, #06b6d4 0%, #2563eb 60%, #4f46e5 100%)',
    swatch: '#2563eb',
  },
  emerald: {
    label: 'Emerald Glow',
    bubble: 'linear-gradient(135deg, #10b981 0%, #0d9488 60%, #0284c7 100%)',
    swatch: '#10b981',
  },
  classic: {
    label: 'Nanogram Blue',
    bubble: 'linear-gradient(135deg, #0095f6 0%, #3b82f6 100%)',
    swatch: '#0095f6',
  },
};

function formatChatDivider(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const dayStart = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((dayStart(now) - dayStart(d)) / 86400000);
  if (diffDays === 0) return timeStr;
  if (diffDays === 1) return `YESTERDAY ${timeStr}`;
  if (diffDays < 7) {
    return `${d.toLocaleDateString([], { weekday: 'short' }).toUpperCase()} ${timeStr}`;
  }
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' }).toUpperCase()} ${timeStr}`;
}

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
    'Who is the owner?',
    'Who are you?',
    'Daily briefing',
    'Top creators',
    'My stats',
    'What do you remember about me?',
    'Flip a coin',
    'Write me a cool bio',
  ]);
  const [confirmClearAi, setConfirmClearAi] = useState(false);
  const [clearingAi, setClearingAi] = useState(false);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState(false);
  const [memoryDrawerTab, setMemoryDrawerTab] = useState<'awareness' | 'memory'>('awareness');
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryEngineLabel, setMemoryEngineLabel] = useState('Nano AI · Learning Memory');
  const [canTeachGlobal, setCanTeachGlobal] = useState(false);
  const [confirmClearMem, setConfirmClearMem] = useState(false);
  const [awarenessReport, setAwarenessReport] = useState<{
    identity: { name: string; username: string; engineMode: string; engineLabel: string; chatTurns: number; database: string };
    owner: { displayName: string; username: string; bio: string; postsCount: number; followersCount: number; echoesCount: number };
    viewer: { displayName: string; username: string; isOwner: boolean; unreadNotifications: number; savedCount: number; draftsCount: number };
    memory: { personalFactsCount: number; globalKnowledgeCount: number; totalLearned: number; topTopics: string[] };
    platform: { users: number; posts: number; insights: number; chronicles: number; echoes: number; messages: number; trendingTags: string[] };
    capabilities: string[];
  } | null>(null);
  const [userMemories, setUserMemories] = useState<Array<{ id: number; category: string; value: string; scope: 'user' | 'global' }>>([]);
  const [globalKnowledge, setGlobalKnowledge] = useState<Array<{ id: number; category: string; value: string; scope: 'user' | 'global' }>>([]);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryScope, setNewMemoryScope] = useState<'user' | 'global'>('user');
  const [savingMemory, setSavingMemory] = useState(false);
  const [stickerTrayOpen, setStickerTrayOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [activeCall, setActiveCall] = useState<'audio' | 'video' | null>(null);
  const [heartPopId, setHeartPopId] = useState<number | null>(null);
  const [chatTheme, setChatTheme] = useState<ChatThemeId>(() => {
    try {
      const saved = window.localStorage.getItem('nanogram.chatTheme') as ChatThemeId | null;
      return saved && saved in CHAT_THEMES ? saved : 'berry';
    } catch {
      return 'berry';
    }
  });
  const isNanoBotActive = ['nano_ai', 'nanobot'].includes(activePeer?.username.toLowerCase() || '');
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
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
      loadConversations();
    } catch {
      setMessageError('Could not open this conversation.');
    }
  }, [loadConversations]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    const interval = window.setInterval(loadConversations, 8000);
    return () => window.clearInterval(interval);
  }, [loadConversations]);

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
    const pollMs = ['nano_ai', 'nanobot'].includes(activePeer.username.toLowerCase()) ? 1500 : 2500;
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
      const formData = new FormData();
      formData.append('media', file);
      const uploaded = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
        '/api/messages/upload',
        { method: 'POST', body: formData }
      );
      setAttachment({ mediaUrl: uploaded.mediaUrl, mediaKind: uploaded.mediaKind });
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
      void apiRequest(`/api/messages/typing/${activePeer.id}`, {
        method: 'POST',
        body: { isTyping: true },
      }).catch(() => {});
    }
    if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      typingActiveRef.current = false;
      void apiRequest(`/api/messages/typing/${activePeer.id}`, {
        method: 'POST',
        body: { isTyping: false },
      }).catch(() => {});
    }, 1400);
  };

  const toggleReaction = async (messageId: number, emoji: string) => {
    if (!activePeer) return;
    try {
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
      const formData = new FormData();
      formData.append('media', file);
      const uploaded = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
        '/api/messages/upload',
        { method: 'POST', body: formData }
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

            {/* Pinned Nano AI (@nano_ai) Quick Entry */}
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
                    className="w-10 h-10 rounded-full shrink-0 border border-white/15 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold">
                      <span className="truncate">Nano AI</span>
                      <VerifiedBadge size="xs" />
                      <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                    </div>
                    <div className="text-[11px] ng-muted truncate">
                      Self-aware assistant · learns as you chat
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
                    <div className="flex items-center gap-1 text-sm font-semibold">
                      <span className="truncate">{activePeer.displayName}</span>
                      {activePeer.hasBadge && <VerifiedBadge size="xs" />}
                      {isNanoBotActive && (
                        <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                      )}
                      <ChevronRight className="w-3.5 h-3.5 ng-muted shrink-0" />
                    </div>
                    <div className="text-xs ng-muted flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{activePeer.username}</span>
                      {(peerOnline || isNanoBotActive) && (
                        <span className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          <span>
                            {isNanoBotActive ? (
                              <>
                                <span className="hidden sm:inline">Always </span>online
                              </>
                            ) : (
                              'Active'
                            )}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                {!isNanoBotActive && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveCall('audio')}
                      aria-label="Start audio call"
                      className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                    >
                      <Phone className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveCall('video')}
                      aria-label="Start video call"
                      className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                    >
                      <Video className="w-5 h-5" />
                    </button>
                  </div>
                )}
                {isNanoBotActive && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setMemoryDrawerOpen(true);
                        setMemoryDrawerTab('awareness');
                        setConfirmClearMem(false);
                        setMemoryLoading(true);
                        void Promise.all([
                          apiRequest<{
                            userMemories: Array<{ id: number; category: string; value: string; scope: 'user' | 'global' }>;
                            globalKnowledge: Array<{ id: number; category: string; value: string; scope: 'user' | 'global' }>;
                            engine?: { label: string };
                            canTeachGlobal?: boolean;
                          }>('/api/ai/memories'),
                          apiRequest<{
                            identity: { name: string; username: string; engineMode: string; engineLabel: string; chatTurns: number; database: string };
                            owner: { displayName: string; username: string; bio: string; postsCount: number; followersCount: number; echoesCount: number };
                            viewer: { displayName: string; username: string; isOwner: boolean; unreadNotifications: number; savedCount: number; draftsCount: number };
                            memory: { personalFactsCount: number; globalKnowledgeCount: number; totalLearned: number; topTopics: string[] };
                            platform: { users: number; posts: number; insights: number; chronicles: number; echoes: number; messages: number; trendingTags: string[] };
                            capabilities: string[];
                          }>('/api/ai/awareness'),
                        ])
                          .then(([memRes, awarenessRes]) => {
                            setUserMemories(memRes.userMemories || []);
                            setGlobalKnowledge(memRes.globalKnowledge || []);
                            if (memRes.engine?.label) setMemoryEngineLabel(memRes.engine.label);
                            setCanTeachGlobal(Boolean(memRes.canTeachGlobal));
                            setAwarenessReport(awarenessRes);
                          })
                          .catch(() => {})
                          .finally(() => setMemoryLoading(false));
                      }}
                      title="Nano AI Self-Awareness & Memory"
                      aria-label="Open Nano AI Self-Awareness and Memory"
                      className="min-w-[36px] min-h-[36px] px-2 sm:px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border ng-border ng-surface-alt hover:opacity-85 inline-flex items-center justify-center gap-1"
                    >
                      <Brain className="w-4 h-4 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                      <span className="hidden sm:inline">Awareness</span>
                    </button>
                    {messages.length > 0 && (
                      <button
                        type="button"
                        disabled={clearingAi}
                        title={confirmClearAi ? 'Tap again to clear chat' : 'Clear chat'}
                        aria-label={confirmClearAi ? 'Confirm clear chat' : 'Clear chat'}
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
                        className={`min-w-[36px] min-h-[36px] px-2 sm:px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border shrink-0 transition-colors inline-flex items-center justify-center gap-1 ${
                          confirmClearAi
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'ng-border ng-surface-alt ng-muted hover:opacity-85'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span className={confirmClearAi ? 'inline' : 'hidden sm:inline'}>
                          {clearingAi ? 'Clearing...' : confirmClearAi ? 'Confirm?' : 'Clear'}
                        </span>
                      </button>
                    )}
                  </div>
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

                {messages.map((msg, idx) => {
                  const prev = idx > 0 ? messages[idx - 1] : null;
                  const showDivider =
                    !prev ||
                    msg.createdAt - prev.createdAt > 25 * 60 * 1000 ||
                    new Date(msg.createdAt).toDateString() !== new Date(prev.createdAt).toDateString();
                  const isLastIncoming =
                    !msg.fromSelf &&
                    !msg.isUnsent &&
                    !messages.slice(idx + 1).some((m) => !m.fromSelf && !m.isUnsent);
                  const activeTheme = CHAT_THEMES[chatTheme];

                  return (
                    <div key={msg.id} className="space-y-1">
                      {showDivider && (
                        <div className="py-2 text-center">
                          <span className="text-[11px] font-medium tracking-wide ng-muted">
                            {formatChatDivider(msg.createdAt)}
                          </span>
                        </div>
                      )}
                      <div className={`flex flex-col ${msg.fromSelf ? 'items-end' : 'items-start'}`}>
                        {msg.replyTo && (
                          <div
                            className={`flex flex-col gap-0.5 mb-1 max-w-[78%] sm:max-w-[65%] ${
                              msg.fromSelf ? 'items-end pr-2 border-r-2 border-white/25' : 'items-start pl-2 border-l-2 border-white/25 ml-9'
                            }`}
                          >
                            <span className="text-[11px] ng-muted">
                              {msg.fromSelf ? 'You replied' : `${activePeer.displayName} replied`}
                            </span>
                            <div className="px-3 py-1.5 rounded-2xl text-xs ng-surface-alt ng-muted opacity-90 line-clamp-2">
                              {msg.replyTo.body || 'Message unavailable'}
                            </div>
                          </div>
                        )}
                        <div className={`flex items-end gap-2 max-w-full ${msg.fromSelf ? 'justify-end' : 'justify-start'}`}>
                          {!msg.fromSelf && (
                            <div className="shrink-0 mb-0.5">
                              <Avatar src={activePeer.avatarUrl} name={activePeer.displayName} size="xs" />
                            </div>
                          )}
                          <div
                            onDoubleClick={() => {
                              if (msg.isUnsent) return;
                              setHeartPopId(msg.id);
                              window.setTimeout(() => setHeartPopId((cur) => (cur === msg.id ? null : cur)), 650);
                              void toggleReaction(msg.id, '❤️');
                            }}
                            style={
                              msg.fromSelf && !msg.isUnsent
                                ? { background: activeTheme.bubble }
                                : undefined
                            }
                            className={`relative max-w-[76vw] sm:max-w-[60%] rounded-[22px] overflow-hidden select-text cursor-pointer transition-transform active:scale-[0.99] ${
                              msg.fromSelf
                                ? 'text-white shadow-md'
                                : 'ng-surface-alt border ng-border'
                            }`}
                          >
                            {heartPopId === msg.id && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15 text-4xl animate-ping"
                              >
                                ❤️
                              </span>
                            )}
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
                                {msg.body && (
                                  <p className="px-4 py-2.5 text-[14.5px] leading-snug whitespace-pre-wrap break-words">
                                    {msg.body}
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        {msg.reactions.length > 0 && (
                          <div className={`flex flex-wrap gap-1 -mt-1.5 z-10 ${msg.fromSelf ? 'mr-2' : 'ml-10'}`}>
                            {msg.reactions.map((reaction) => (
                              <button
                                key={reaction.emoji}
                                type="button"
                                onClick={() => toggleReaction(msg.id, reaction.emoji)}
                                aria-label={`${reaction.emoji} reaction, ${reaction.count} total`}
                                className={`px-2 py-0.5 rounded-full border text-xs ng-surface shadow-xs ${
                                  reaction.reactedByMe ? 'border-pink-500' : 'ng-border'
                                }`}
                              >
                                {reaction.emoji} {reaction.count > 1 ? reaction.count : ''}
                              </button>
                            ))}
                          </div>
                        )}
                        {isLastIncoming && msg.reactions.length === 0 && (
                          <span className="ml-10 mt-1 text-[11px] ng-muted">
                            Double tap to ❤️
                          </span>
                        )}
                        <div className={`flex items-center gap-2 mt-1 px-1 ${msg.fromSelf ? 'flex-row-reverse' : 'ml-9'}`}>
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
                          <div className={`flex gap-1 mt-1 p-1 rounded-full ng-surface border ng-border ${msg.fromSelf ? '' : 'ml-9'}`}>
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
                    </div>
                  );
                })}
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
                {isNanoBotActive && !recording && !editingMessage && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {[
                      { label: 'Who is the owner?', prompt: 'Who is the owner?' },
                      { label: 'Daily briefing', prompt: 'Daily briefing' },
                      { label: 'Who are you?', prompt: 'Who are you?' },
                      { label: 'Top creators', prompt: 'Top creators' },
                      { label: 'My stats', prompt: 'My stats' },
                      { label: 'Stats', prompt: 'Live Nanogram stats' },
                      { label: 'Flip a coin', prompt: 'Flip a coin' },
                      { label: 'Caption', prompt: 'Write a caption for sunset vibes' },
                      { label: 'Post ideas', prompt: 'Give me 5 post ideas' },
                      { label: 'Joke', prompt: 'Tell me a joke' },
                      { label: 'Quote', prompt: 'Motivate me' },
                      { label: 'Fun fact', prompt: 'Tell me a fun fact' },
                      { label: 'My memory', prompt: 'What do you remember about me?' },
                      { label: 'Note idea', prompt: 'Give me a note idea' },
                    ].map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setDraft(chip.prompt);
                          announceTyping();
                        }}
                        className="px-3 py-1 rounded-lg border ng-border ng-surface-alt text-[11px] font-medium whitespace-nowrap shrink-0 hover:opacity-85 transition-opacity"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                )}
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
                  <div className="space-y-2">
                    {stickerTrayOpen && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-2 py-2 rounded-2xl ng-surface-alt border ng-border">
                        {QUICK_STICKERS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              setDraft((d) => `${d}${emoji}`);
                              setStickerTrayOpen(false);
                              announceTyping();
                            }}
                            className="w-9 h-9 rounded-full hover:bg-white/10 text-xl flex items-center justify-center shrink-0"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                    {plusMenuOpen && (
                      <div className="p-3 rounded-2xl ng-surface-alt border ng-border space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-semibold ng-muted">
                          <Palette className="w-3.5 h-3.5" />
                          <span>Chat theme</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(Object.keys(CHAT_THEMES) as ChatThemeId[]).map((id) => {
                            const theme = CHAT_THEMES[id];
                            const active = chatTheme === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => {
                                  setChatTheme(id);
                                  try {
                                    window.localStorage.setItem('nanogram.chatTheme', id);
                                  } catch {
                                    // ignore storage errors
                                  }
                                }}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all ${
                                  active ? 'border-white text-white' : 'ng-border ng-muted'
                                }`}
                                style={active ? { background: theme.bubble } : undefined}
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full"
                                  style={{ backgroundColor: theme.swatch }}
                                />
                                <span>{theme.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {!isNanoBotActive && (
                          <div className="flex gap-2 pt-1 border-t ng-border">
                            <button
                              type="button"
                              onClick={() => {
                                setPlusMenuOpen(false);
                                setActiveCall('audio');
                              }}
                              className="flex-1 py-2 rounded-xl border ng-border text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-white/5"
                            >
                              <Phone className="w-3.5 h-3.5" /> Audio call
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPlusMenuOpen(false);
                                setActiveCall('video');
                              }}
                              className="flex-1 py-2 rounded-xl border ng-border text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-white/5"
                            >
                              <Video className="w-3.5 h-3.5" /> Video call
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    <form
                      onSubmit={(e) => {
                        setStickerTrayOpen(false);
                        setPlusMenuOpen(false);
                        void sendMessage(e);
                      }}
                      className="flex items-center gap-1.5 pl-1.5 pr-1.5 py-1.5 rounded-full border ng-border ng-surface-alt min-h-[50px]"
                    >
                      <input
                        ref={cameraInputRef}
                        type="file"
                        accept="image/*,video/*"
                        capture="environment"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          if (file) void uploadAttachment(file);
                          event.currentTarget.value = '';
                        }}
                      />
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
                        onClick={() => cameraInputRef.current?.click()}
                        disabled={uploading || Boolean(editingMessage)}
                        aria-label="Open camera"
                        className="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 disabled:opacity-40 shadow-sm"
                        style={{ background: CHAT_THEMES[chatTheme].bubble }}
                      >
                        <Camera className="w-4 h-4" />
                      </button>
                      <input
                        type="text"
                        value={draft}
                        onChange={(event) => {
                          setDraft(event.target.value);
                          if (!editingMessage) announceTyping();
                        }}
                        placeholder={uploading ? 'Uploading media…' : editingMessage ? 'Edit your message...' : 'Message...'}
                        maxLength={1000}
                        className="flex-1 min-w-0 px-2 py-1.5 bg-transparent text-sm outline-none"
                        style={{ color: 'var(--ng-text)' }}
                      />
                      {draft.trim() || attachment ? (
                        <button
                          type="submit"
                          disabled={(!draft.trim() && !attachment) || sending || uploading}
                          aria-label={editingMessage ? 'Save edited message' : 'Send message'}
                          className="h-9 px-4 rounded-full text-white text-xs font-semibold flex items-center justify-center gap-1 shrink-0 disabled:opacity-45"
                          style={{ background: CHAT_THEMES[chatTheme].bubble }}
                        >
                          {editingMessage ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                        </button>
                      ) : (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void startVoiceRecording()}
                            disabled={uploading || Boolean(editingMessage)}
                            aria-label="Record voice message"
                            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 disabled:opacity-40"
                          >
                            <Mic className="w-5 h-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploading || Boolean(editingMessage)}
                            aria-label="Attach image, video, or audio"
                            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 disabled:opacity-40"
                          >
                            <ImagePlus className="w-5 h-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStickerTrayOpen((s) => !s);
                              setPlusMenuOpen(false);
                            }}
                            aria-label="Quick stickers and emojis"
                            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
                          >
                            <Smile className="w-5 h-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPlusMenuOpen((p) => !p);
                              setStickerTrayOpen(false);
                            }}
                            aria-label="More chat options"
                            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
                          >
                            <Plus className="w-5 h-5" />
                          </button>
                        </div>
                      )}
                    </form>
                  </div>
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

      {/* Nano AI Memory & Self-Awareness Drawer */}
      {memoryDrawerOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setMemoryDrawerOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[82vh] ng-surface border ng-border rounded-t-[28px] sm:rounded-[28px] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b ng-border flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-2xl flex items-center justify-center bg-[#5b9bff]/15 text-[#5b9bff] shrink-0">
                  <Brain className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold truncate">Nano AI Hub</h2>
                  <p className="text-[11px] ng-muted truncate">{memoryEngineLabel}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMemoryDrawerOpen(false)}
                aria-label="Close Nano AI Hub"
                className="w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex gap-2 border-b ng-border pb-3">
              <button
                type="button"
                onClick={() => setMemoryDrawerTab('awareness')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  memoryDrawerTab === 'awareness'
                    ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                    : 'ng-border ng-muted hover:opacity-85'
                }`}
              >
                Self-Awareness
              </button>
              <button
                type="button"
                onClick={() => setMemoryDrawerTab('memory')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  memoryDrawerTab === 'memory'
                    ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                    : 'ng-border ng-muted hover:opacity-85'
                }`}
              >
                Memory ({userMemories.length + globalKnowledge.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {memoryLoading ? (
                <p className="text-xs ng-muted text-center py-6">Syncing live self-awareness…</p>
              ) : memoryDrawerTab === 'awareness' && awarenessReport ? (
                <>
                  <div className="rounded-2xl p-4 ng-surface-alt border ng-border space-y-1.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#5b9bff]">Creator & Owner</p>
                    <p className="text-sm font-bold">
                      {awarenessReport.owner.displayName}{' '}
                      <span className="font-normal ng-muted">@{awarenessReport.owner.username}</span>
                    </p>
                    <p className="text-xs ng-muted leading-snug">{awarenessReport.owner.bio}</p>
                    <p className="text-[11px] ng-muted pt-1">
                      {awarenessReport.owner.postsCount} posts · {awarenessReport.owner.followersCount} nantaggers ·{' '}
                      {awarenessReport.owner.echoesCount} Echoes
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl p-3 ng-surface-alt border ng-border">
                      <p className="text-[10px] uppercase tracking-wider ng-muted">Recognized You</p>
                      <p className="text-xs font-semibold mt-0.5 truncate">
                        @{awarenessReport.viewer.username}
                        {awarenessReport.viewer.isOwner ? ' · Owner' : ''}
                      </p>
                      <p className="text-[11px] ng-muted mt-0.5">
                        {awarenessReport.viewer.unreadNotifications} unread · {awarenessReport.viewer.savedCount} saved
                      </p>
                    </div>
                    <div className="rounded-xl p-3 ng-surface-alt border ng-border">
                      <p className="text-[10px] uppercase tracking-wider ng-muted">Live Awareness</p>
                      <p className="text-xs font-semibold mt-0.5">
                        {awarenessReport.platform.users} members · {awarenessReport.platform.posts} posts
                      </p>
                      <p className="text-[11px] ng-muted mt-0.5">
                        {awarenessReport.platform.chronicles} Chronicles · {awarenessReport.platform.echoes} Echoes
                      </p>
                    </div>
                    <div className="rounded-xl p-3 ng-surface-alt border ng-border">
                      <p className="text-[10px] uppercase tracking-wider ng-muted">Learned Memory</p>
                      <p className="text-xs font-semibold mt-0.5">
                        {awarenessReport.memory.personalFactsCount} personal · {awarenessReport.memory.globalKnowledgeCount} global
                      </p>
                      <p className="text-[11px] ng-muted mt-0.5">
                        {awarenessReport.identity.chatTurns} chat turns synced
                      </p>
                    </div>
                    <div className="rounded-xl p-3 ng-surface-alt border ng-border">
                      <p className="text-[10px] uppercase tracking-wider ng-muted">Storage</p>
                      <p className="text-xs font-semibold mt-0.5 truncate">{awarenessReport.identity.database}</p>
                      <p className="text-[11px] ng-muted mt-0.5 truncate">
                        {awarenessReport.platform.trendingTags.slice(0, 2).join(' ') || 'Live synced'}
                      </p>
                    </div>
                  </div>

                  {awarenessReport.memory.topTopics.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider ng-muted">Topics I learned you like</p>
                      <div className="flex flex-wrap gap-1.5">
                        {awarenessReport.memory.topTopics.map((topic) => (
                          <span
                            key={topic}
                            className="px-2.5 py-1 rounded-full text-[11px] font-medium ng-surface-alt border ng-border capitalize"
                          >
                            {topic}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider ng-muted">What I can do</p>
                    <ul className="space-y-1.5 text-xs ng-muted">
                      {awarenessReport.capabilities.map((cap) => (
                        <li key={cap} className="flex items-start gap-2">
                          <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--ng-brand-blue)' }} />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider ng-muted">Quick test</p>
                    <div className="flex flex-wrap gap-1.5">
                      {['Who is the owner?', 'Who are you?', 'Daily briefing', 'Top creators', 'My stats'].map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => {
                            setDraft(q);
                            setMemoryDrawerOpen(false);
                            announceTyping();
                          }}
                          className="px-3 py-1.5 rounded-xl border ng-border ng-surface-alt text-[11px] font-semibold hover:opacity-85"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Teach Nano AI Form */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = newMemoryText.trim();
                      if (!val || savingMemory) return;
                      setSavingMemory(true);
                      void apiRequest<{ memory: { id: number; category: string; value: string; scope: 'user' | 'global' } }>(
                        '/api/ai/memories',
                        {
                          method: 'POST',
                          body: { value: val, category: 'note', scope: canTeachGlobal ? newMemoryScope : 'user' },
                        }
                      )
                        .then((res) => {
                          if (res.memory.scope === 'global') {
                            setGlobalKnowledge((prev) => [res.memory, ...prev.filter((m) => m.id !== res.memory.id)]);
                          } else {
                            setUserMemories((prev) => [res.memory, ...prev.filter((m) => m.id !== res.memory.id)]);
                          }
                          setNewMemoryText('');
                        })
                        .catch(() => {})
                        .finally(() => setSavingMemory(false));
                    }}
                    className="space-y-2.5"
                  >
                    <label className="text-xs font-semibold ng-muted block">
                      Teach Nano AI something new
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newMemoryText}
                        onChange={(e) => setNewMemoryText(e.target.value)}
                        placeholder="e.g. I prefer bold short captions"
                        maxLength={280}
                        className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!newMemoryText.trim() || savingMemory}
                        className="px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary shrink-0 disabled:opacity-45"
                      >
                        Save
                      </button>
                    </div>
                    {canTeachGlobal && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setNewMemoryScope('user')}
                          className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
                            newMemoryScope === 'user'
                              ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                              : 'ng-border ng-muted'
                          }`}
                        >
                          Just for me
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewMemoryScope('global')}
                          className={`px-3 py-1 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 ${
                            newMemoryScope === 'global'
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                              : 'ng-border ng-muted'
                          }`}
                        >
                          <Globe2 className="w-3 h-3" />
                          Global (all users)
                        </button>
                      </div>
                    )}
                  </form>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider ng-muted">
                        What I know about you ({userMemories.length})
                      </h3>
                      <div className="flex items-center gap-1.5">
                        {userMemories.length > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                const payload = JSON.stringify({ userMemories, globalKnowledge }, null, 2);
                                const blob = new Blob([payload], { type: 'application/json' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = 'nano-ai-memory.json';
                                a.click();
                                URL.revokeObjectURL(url);
                              }}
                              className="px-2.5 py-1 rounded-lg border ng-border text-[10px] font-semibold ng-muted hover:opacity-85"
                            >
                              Export JSON
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!confirmClearMem) {
                                  setConfirmClearMem(true);
                                  return;
                                }
                                setConfirmClearMem(false);
                                void apiRequest('/api/ai/memories', { method: 'DELETE' })
                                  .then(() => setUserMemories([]))
                                  .catch(() => {});
                              }}
                              className={`px-2.5 py-1 rounded-lg border text-[10px] font-semibold ${
                                confirmClearMem
                                  ? 'bg-rose-600 text-white border-rose-600'
                                  : 'ng-border text-rose-400 hover:opacity-85'
                              }`}
                            >
                              {confirmClearMem ? 'Confirm clear?' : 'Clear all'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {userMemories.length === 0 ? (
                      <p className="text-xs ng-muted py-3 px-3.5 rounded-xl ng-surface-alt border ng-border">
                        Chat with Nano AI or say “Remember that…” — it automatically learns your preferences and topics here.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {userMemories.map((mem) => (
                          <div
                            key={mem.id}
                            className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-xl ng-surface-alt border ng-border"
                          >
                            <div className="min-w-0">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[#5b9bff]">
                                {mem.category}
                              </span>
                              <p className="text-xs leading-snug break-words mt-0.5">{mem.value}</p>
                            </div>
                            <button
                              type="button"
                              aria-label="Forget memory"
                              onClick={() => {
                                void apiRequest(`/api/ai/memories/${mem.id}`, { method: 'DELETE' })
                                  .then(() => setUserMemories((prev) => prev.filter((m) => m.id !== mem.id)))
                                  .catch(() => {});
                              }}
                              className="p-1.5 rounded-lg ng-muted hover:text-rose-500 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {globalKnowledge.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider ng-muted flex items-center gap-1.5">
                        <Globe2 className="w-3.5 h-3.5" />
                        Owner-taught knowledge ({globalKnowledge.length})
                      </h3>
                      <div className="space-y-1.5">
                        {globalKnowledge.map((mem) => (
                          <div
                            key={mem.id}
                            className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-xl ng-surface-alt border ng-border"
                          >
                            <p className="text-xs leading-snug break-words">{mem.value}</p>
                            {canTeachGlobal && (
                              <button
                                type="button"
                                aria-label="Remove global knowledge"
                                onClick={() => {
                                  void apiRequest(`/api/ai/memories/${mem.id}`, { method: 'DELETE' })
                                    .then(() => setGlobalKnowledge((prev) => prev.filter((m) => m.id !== mem.id)))
                                    .catch(() => {});
                                }}
                                className="p-1.5 rounded-lg ng-muted hover:text-rose-500 shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {activeCall && activePeer && (
        <ChatCallModal
          peer={activePeer}
          kind={activeCall}
          onEnd={(durationSec) => {
            const callKind = activeCall;
            setActiveCall(null);
            const durText =
              durationSec >= 1
                ? `${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}`
                : 'missed';
            const body =
              callKind === 'video'
                ? `🎥 Video call (${durText})`
                : `📞 Audio call (${durText})`;
            void apiRequest<{ message: DirectMessage }>('/api/messages', {
              method: 'POST',
              body: { receiverId: activePeer.id, body },
            })
              .then((res) => {
                setMessages((prev) => [...prev, res.message]);
                void loadConversations();
              })
              .catch(() => {});
          }}
        />
      )}
    </div>
  );
}
