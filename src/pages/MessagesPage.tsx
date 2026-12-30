import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe2,
  Heart,
  Home,
  ImageOff,
  ImagePlus,
  KeyRound,
  Lock,
  Maximize2,
  MessageCircle,
  Mic,
  MoreVertical,
  Palette,
  Pencil,
  Phone,
  Pin,
  Plus,
  PlusSquare,
  Radio,
  Reply,
  Search,
  Send,
  Settings,
  Share2,
  Smile,
  SmilePlus,
  Sparkles,
  SquarePen,
  Trash2,
  User,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ChatCallModal } from '../components/ChatCallModal';
import { ChronicleViewer } from '../components/ChronicleViewer';
import { CreateGroupModal } from '../components/CreateGroupModal';
import { GroupChatPanel } from '../components/GroupChatPanel';
import { MediaFrame } from '../components/MediaFrame';
import { NewMessageSheet } from '../components/NewMessageSheet';
import { NotesBar } from '../components/NotesBar';
import { PresenceCornerBadge } from '../components/PresenceBadge';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { VoiceNotePlayer } from '../components/VoiceNotePlayer';
import { apiRequest } from '../lib/api';
import {
  isChatSoundsEnabled,
  playIncomingMessagePop,
  playPeerTypingPulse,
  playSendPop,
  playTypingClick,
  setChatSoundsEnabled,
} from '../lib/chatSounds';
import { formatPresenceStatus, formatRelativeTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import type {
  ChronicleGroup,
  ConversationItem,
  DirectMessage,
  GroupChatSummary,
  PulseRoom,
  PulseRoomMember,
  PulseRoomMessage,
  UserSummary,
} from '../types';

const MESSAGE_REACTIONS = ['❤️', '😂', '😮', '😢', '🙌', '👍'];
const QUICK_STICKERS = ['😂', '❤️', '🔥', '🥹', '🙌', '😍', '🤝', '💯', '🎉', '😎', '🙏', '✨'];

type ChatThemeId = 'berry' | 'ocean' | 'emerald' | 'classic' | 'sunset' | 'obsidian';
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
  sunset: {
    label: 'Sunset Flare',
    bubble: 'linear-gradient(135deg, #f97316 0%, #ec4899 55%, #db2777 100%)',
    swatch: '#f97316',
  },
  obsidian: {
    label: 'Obsidian Noir',
    bubble: 'linear-gradient(135deg, #27272a 0%, #09090b 100%)',
    swatch: '#71717a',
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
  initialGroupId?: number | null;
  initialRoomId?: number | null;
  onNavigate: (path: string) => void;
  onOpenCreate?: () => void;
  onActiveChatChange?: (active: boolean) => void;
  unreadNotificationsCount?: number;
}

export function MessagesPage({
  initialPeerId = null,
  initialPeerUsername = null,
  initialGroupId = null,
  initialRoomId = null,
  onNavigate,
  onOpenCreate,
  onActiveChatChange,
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
    isOnline?: boolean;
    lastActiveAt?: number | null;
    showActivity?: boolean;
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
  const [attachmentViewOnce, setAttachmentViewOnce] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<{
    url: string;
    kind: 'image' | 'video';
    senderName: string;
    isViewOnce: boolean;
  } | null>(null);
  const [viewOnceOpeningId, setViewOnceOpeningId] = useState<number | null>(null);
  const [brokenMediaIds, setBrokenMediaIds] = useState<Record<number, boolean>>({});
  const [inboxTab, setInboxTab] = useState<'chats' | 'groups' | 'rooms'>('chats');
  const [groupInboxFilter, setGroupInboxFilter] = useState<'all' | 'unread' | 'admin'>('all');
  const [groups, setGroups] = useState<GroupChatSummary[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [activeGroup, setActiveGroup] = useState<GroupChatSummary | null>(null);
  const [newMessageSheetOpen, setNewMessageSheetOpen] = useState(false);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joiningGroup, setJoiningGroup] = useState(false);
  const [activeGroupCall, setActiveGroupCall] = useState<{ kind: 'audio' | 'video'; group: GroupChatSummary } | null>(null);
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState('');
  const [pulseRooms, setPulseRooms] = useState<PulseRoom[]>([]);
  const [pulseRoomsLoading, setPulseRoomsLoading] = useState(false);
  const [pulseFilter, setPulseFilter] = useState<'all' | 'joined' | 'mine'>('all');
  const [activePulseRoom, setActivePulseRoom] = useState<PulseRoom | null>(null);
  const [pulseMessages, setPulseMessages] = useState<PulseRoomMessage[]>([]);
  const [pulseMessagesLoading, setPulseMessagesLoading] = useState(false);
  const [pulseDraft, setPulseDraft] = useState('');
  const [pulseAttachment, setPulseAttachment] = useState<{ mediaUrl: string; mediaKind: 'image' | 'video' } | null>(null);
  const [pulseUploading, setPulseUploading] = useState(false);
  const [pulseSearchOpen, setPulseSearchOpen] = useState(false);
  const [pulseSearchQuery, setPulseSearchQuery] = useState('');
  const [pulseMembersOpen, setPulseMembersOpen] = useState(false);
  const [pulseMembers, setPulseMembers] = useState<PulseRoomMember[]>([]);
  const [pulseMembersLoading, setPulseMembersLoading] = useState(false);
  const [editRoomOpen, setEditRoomOpen] = useState(false);
  const [editRoomTitle, setEditRoomTitle] = useState('');
  const [editRoomDesc, setEditRoomDesc] = useState('');
  const [editRoomColor, setEditRoomColor] = useState('#2563eb');
  const [savingRoom, setSavingRoom] = useState(false);
  const [copiedRoomLink, setCopiedRoomLink] = useState(false);
  const [confirmDeletePulseMsgId, setConfirmDeletePulseMsgId] = useState<number | null>(null);
  const [copiedBroadcastId, setCopiedBroadcastId] = useState<number | null>(null);
  const pulseFileInputRef = useRef<HTMLInputElement>(null);
  const [sendingPulse, setSendingPulse] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomColor, setNewRoomColor] = useState('#2563eb');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState(false);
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
    'Daily briefing',
    'Give me a riddle',
    'Translate hello to Swahili',
    'Time in Nairobi',
    'Coding tip',
    'Creator tip',
    'My stats',
  ]);
  const [pinnedDmIds, setPinnedDmIds] = useState<number[]>(() => {
    try {
      const raw = window.localStorage.getItem('nanogram.pinnedDms');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id): id is number => typeof id === 'number') : [];
    } catch {
      return [];
    }
  });
  const togglePinDm = useCallback((peerId: number) => {
    setPinnedDmIds((prev) => {
      const next = prev.includes(peerId) ? prev.filter((id) => id !== peerId) : [peerId, ...prev];
      try {
        window.localStorage.setItem('nanogram.pinnedDms', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);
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
  const [chatHeaderMenuOpen, setChatHeaderMenuOpen] = useState(false);
  const [activeCall, setActiveCall] = useState<'audio' | 'video' | null>(null);
  const [heartPopId, setHeartPopId] = useState<number | null>(null);
  const [userIsScrolledUp, setUserIsScrolledUp] = useState(false);
  const [unreadNewCount, setUnreadNewCount] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [chatSoundsOn, setChatSoundsOn] = useState<boolean>(() => isChatSoundsEnabled());
  const prevPeerTypingRef = useRef(false);
  const prevLastMsgIdRef = useRef<number | null>(null);
  const prevDraftLenRef = useRef(0);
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
  const dmComposerRef = useRef<HTMLTextAreaElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordShouldSendRef = useRef(true);
  const typingTimeoutRef = useRef<number | null>(null);
  const typingActiveRef = useRef(false);

  const [chronicles, setChronicles] = useState<ChronicleGroup[]>([]);
  const [activeChronicleIdx, setActiveChronicleIdx] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles')
      .then((res) => {
        if (!cancelled) setChronicles(res.groups || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const activeChronicleUserIds = chronicles
    .filter((g) => !g.sharedThread && g.items.length > 0)
    .map((g) => g.user.id);

  const openChronicleForUser = (userId: number) => {
    const idx = chronicles.findIndex(
      (g) => !g.sharedThread && g.user.id === userId && g.items.length > 0
    );
    if (idx >= 0) setActiveChronicleIdx(idx);
  };

  useEffect(() => {
    onActiveChatChange?.(Boolean(activePeer || activeGroup || activePulseRoom));
  }, [activePeer, activeGroup, activePulseRoom, onActiveChatChange]);

  useEffect(() => {
    return () => {
      onActiveChatChange?.(false);
    };
  }, [onActiveChatChange]);

  useEffect(() => {
    const el = dmComposerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  const loadConversations = useCallback(async () => {
    try {
      const res = await apiRequest<{ conversations: ConversationItem[] }>('/api/messages/conversations');
      setConversations(res.conversations);
    } catch {
      // ignore
    }
  }, []);

  const loadGroups = useCallback(async () => {
    try {
      const res = await apiRequest<{ groups: GroupChatSummary[] }>('/api/groups');
      setGroups(res.groups || []);
    } catch {
      // ignore
    }
  }, []);

  const loadPulseRooms = useCallback(async () => {
    try {
      const res = await apiRequest<{ rooms: PulseRoom[] }>('/api/pulse-rooms');
      setPulseRooms(res.rooms);
    } catch {
      // ignore
    }
  }, []);

  const openGroup = useCallback((group: GroupChatSummary) => {
    setActivePeer(null);
    setActivePulseRoom(null);
    setActiveGroup(group);
    setMessageError('');
    setThreadSearchOpen(false);
    setThreadSearchQuery('');
  }, []);

  const handleGroupUpdated = useCallback((updated: GroupChatSummary) => {
    setActiveGroup((prev) => {
      if (!prev || prev.id !== updated.id) return prev;
      if (
        prev.name === updated.name &&
        prev.description === updated.description &&
        prev.avatarUrl === updated.avatarUrl &&
        prev.themeId === updated.themeId &&
        prev.onlyAdminsSend === updated.onlyAdminsSend &&
        prev.onlyAdminsEdit === updated.onlyAdminsEdit &&
        prev.membersCount === updated.membersCount &&
        prev.myRole === updated.myRole &&
        prev.inviteCode === updated.inviteCode
      ) {
        return prev;
      }
      return { ...prev, ...updated };
    });
    setGroups((prev) => {
      const idx = prev.findIndex((g) => g.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const existing = prev[idx];
      if (
        existing.name === updated.name &&
        existing.avatarUrl === updated.avatarUrl &&
        existing.themeId === updated.themeId &&
        existing.membersCount === updated.membersCount
      ) {
        return prev;
      }
      const next = [...prev];
      next[idx] = { ...existing, ...updated };
      return next;
    });
  }, []);

  const openPulseRoom = useCallback(async (room: PulseRoom) => {
    setActivePeer(null);
    setActiveGroup(null);
    setActivePulseRoom(room);
    setConfirmDeleteRoom(false);
    setMessageError('');
    setThreadSearchOpen(false);
    setThreadSearchQuery('');
    setPulseMessagesLoading(true);
    try {
      const res = await apiRequest<{ room: PulseRoom; messages: PulseRoomMessage[] }>(
        `/api/pulse-rooms/${room.id}/messages`
      );
      setActivePulseRoom(res.room);
      setPulseMessages(res.messages);
    } catch {
      setMessageError('Could not open this Pulse Room.');
    } finally {
      setPulseMessagesLoading(false);
    }
  }, []);

  const openThread = useCallback(async (peerId: number) => {
    try {
      setActivePulseRoom(null);
      setActiveGroup(null);
      setChatHeaderMenuOpen(false);
      setThreadSearchOpen(false);
      setThreadSearchQuery('');
      const res = await apiRequest<{
        peer: {
          id: number;
          username: string;
          displayName: string;
          avatarUrl: string;
          hasBadge?: boolean;
          isOnline?: boolean;
          lastActiveAt?: number | null;
          showActivity?: boolean;
        };
        messages: DirectMessage[];
        isPeerTyping: boolean;
      }>(`/api/messages/thread/${peerId}`);
      setActivePeer(res.peer);
      setPeerOnline(Boolean(res.peer.isOnline));
      setMessages(res.messages);
      setPeerTyping(res.isPeerTyping);
      prevPeerTypingRef.current = res.isPeerTyping;
      prevLastMsgIdRef.current = res.messages.length > 0 ? res.messages[res.messages.length - 1].id : null;
      prevDraftLenRef.current = 0;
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

  const openNanoAiChat = useCallback(() => {
    if (nanoBotInfo?.id) {
      void openThread(nanoBotInfo.id);
      return;
    }
    void apiRequest<{ peer: { id: number } }>('/api/messages/resolve/nano_ai')
      .then((res) => openThread(res.peer.id))
      .catch(() => setMessageError('Could not connect to Nano AI right now.'));
  }, [nanoBotInfo, openThread]);

  const handleJoinGroupByCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = joinCodeInput.trim();
    if (!code || joiningGroup) return;
    setJoiningGroup(true);
    setMessageError('');
    try {
      const res = await apiRequest<{ group: GroupChatSummary }>('/api/groups/join', {
        method: 'POST',
        body: { inviteCode: code },
      });
      setGroups((prev) => [res.group, ...prev.filter((g) => g.id !== res.group.id)]);
      setJoinCodeInput('');
      setJoinCodeOpen(false);
      setInboxTab('groups');
      openGroup(res.group);
    } catch (err) {
      setMessageError((err as Error).message || 'Could not join group.');
    } finally {
      setJoiningGroup(false);
    }
  };

  useEffect(() => {
    loadConversations();
    setGroupsLoading(true);
    void loadGroups().finally(() => setGroupsLoading(false));
    setPulseRoomsLoading(true);
    void loadPulseRooms().finally(() => setPulseRoomsLoading(false));
  }, [loadConversations, loadGroups, loadPulseRooms]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      loadConversations();
      void loadGroups();
      void loadPulseRooms();
    }, 8000);
    return () => window.clearInterval(interval);
  }, [loadConversations, loadGroups, loadPulseRooms]);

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
    if (initialGroupId) {
      setInboxTab('groups');
      apiRequest<{ group: GroupChatSummary }>(`/api/groups/${initialGroupId}`)
        .then((res) => {
          if (res.group) {
            setGroups((prev) => [res.group, ...prev.filter((g) => g.id !== res.group.id)]);
            openGroup(res.group);
          }
        })
        .catch(() => {});
    } else if (initialRoomId) {
      setInboxTab('rooms');
      apiRequest<{ room: PulseRoom; messages: PulseRoomMessage[] }>(
        `/api/pulse-rooms/${initialRoomId}/messages`
      )
        .then((res) => {
          setActivePeer(null);
          setActiveGroup(null);
          setActivePulseRoom(res.room);
          setPulseMessages(res.messages);
        })
        .catch(() => {});
    } else if (initialPeerId) {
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
  }, [initialGroupId, initialPeerId, initialPeerUsername, initialRoomId, openGroup, openThread]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;
    if (!userIsScrolledUp || isNearBottom) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
      setUserIsScrolledUp(false);
      setUnreadNewCount(0);
    } else if (messages.length > 0) {
      setUnreadNewCount((c) => c + 1);
    }
  }, [messages, peerTyping, userIsScrolledUp]);

  // Keep the open conversation fresh for live online presence, read receipts, typing status & sounds.
  useEffect(() => {
    if (!activePeer) return;
    const peerId = activePeer.id;
    const pollMs = ['nano_ai', 'nanobot'].includes(activePeer.username.toLowerCase()) ? 1400 : 2200;
    const interval = window.setInterval(() => {
      apiRequest<{
        peer: {
          id: number;
          username: string;
          displayName: string;
          avatarUrl: string;
          hasBadge?: boolean;
          isOnline?: boolean;
          lastActiveAt?: number | null;
          showActivity?: boolean;
        };
        messages: DirectMessage[];
        isPeerTyping: boolean;
      }>(`/api/messages/thread/${peerId}`)
        .then((res) => {
          setActivePeer(res.peer);
          setPeerOnline(Boolean(res.peer.isOnline));
          setMessages(res.messages);
          setPeerTyping(res.isPeerTyping);

          if (!prevPeerTypingRef.current && res.isPeerTyping) {
            playPeerTypingPulse();
          }
          prevPeerTypingRef.current = res.isPeerTyping;

          const latest = res.messages.length > 0 ? res.messages[res.messages.length - 1] : null;
          if (latest && prevLastMsgIdRef.current !== null && latest.id > prevLastMsgIdRef.current && !latest.fromSelf) {
            playIncomingMessagePop();
          }
          if (latest) {
            prevLastMsgIdRef.current = latest.id;
          }
        })
        .catch(() => {});
    }, pollMs);
    return () => window.clearInterval(interval);
  }, [activePeer?.id, activePeer?.username]);

  // Keep the open Pulse Room fresh for live creator broadcasts and subscriber reactions.
  useEffect(() => {
    if (!activePulseRoom) return;
    const roomId = activePulseRoom.id;
    const interval = window.setInterval(() => {
      apiRequest<{ room: PulseRoom; messages: PulseRoomMessage[] }>(
        `/api/pulse-rooms/${roomId}/messages`
      )
        .then((res) => {
          setActivePulseRoom((cur) => (cur && cur.id === roomId ? res.room : cur));
          setPulseMessages(res.messages);
        })
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(interval);
  }, [activePulseRoom?.id]);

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
          viewOnce:
            attachment && (attachment.mediaKind === 'image' || attachment.mediaKind === 'video')
              ? attachmentViewOnce
              : false,
        },
      });
      setMessages((prev) => [...prev, res.message]);
      prevLastMsgIdRef.current = res.message.id;
      prevDraftLenRef.current = 0;
      playSendPop();
      setDraft('');
      setReplyTarget(null);
      setAttachment(null);
      setAttachmentViewOnce(false);
      loadConversations();
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const openViewOnceMedia = async (msg: DirectMessage) => {
    if (!activePeer || msg.fromSelf || msg.viewedOnceAt || viewOnceOpeningId === msg.id) return;
    setViewOnceOpeningId(msg.id);
    setMessageError('');
    try {
      const res = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video'; viewedOnceAt: number }>(
        `/api/messages/${msg.id}/view-once`,
        { method: 'POST' }
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, viewedOnceAt: res.viewedOnceAt } : m))
      );
      setLightboxMedia({
        url: res.mediaUrl,
        kind: res.mediaKind === 'video' ? 'video' : 'image',
        senderName: activePeer.displayName,
        isViewOnce: true,
      });
    } catch (err) {
      const messageText = err instanceof Error ? err.message : 'This view-once media is no longer available.';
      setMessageError(messageText);
      if (messageText.toLowerCase().includes('expired')) {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, viewedOnceAt: m.viewedOnceAt || Date.now() } : m))
        );
      }
    } finally {
      setViewOnceOpeningId(null);
    }
  };

  const toggleJoinPulseRoom = async (room: PulseRoom) => {
    try {
      const res = await apiRequest<{ isMember: boolean; membersCount: number }>(
        `/api/pulse-rooms/${room.id}/join`,
        { method: 'POST' }
      );
      setPulseRooms((prev) =>
        prev.map((r) =>
          r.id === room.id ? { ...r, isMember: res.isMember, membersCount: res.membersCount } : r
        )
      );
      setActivePulseRoom((prev) =>
        prev && prev.id === room.id
          ? { ...prev, isMember: res.isMember, membersCount: res.membersCount }
          : prev
      );
    } catch (err) {
      setMessageError((err as Error).message);
    }
  };

  const createPulseRoom = async (e: FormEvent) => {
    e.preventDefault();
    if (!newRoomTitle.trim() || creatingRoom) return;
    setCreatingRoom(true);
    setMessageError('');
    try {
      const res = await apiRequest<{ room: PulseRoom }>('/api/pulse-rooms', {
        method: 'POST',
        body: {
          title: newRoomTitle.trim(),
          description: newRoomDesc.trim(),
          themeColor: newRoomColor,
        },
      });
      setPulseRooms((prev) => [res.room, ...prev]);
      setCreateRoomOpen(false);
      setNewRoomTitle('');
      setNewRoomDesc('');
      setNewRoomColor('#2563eb');
      setInboxTab('rooms');
      await openPulseRoom(res.room);
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setCreatingRoom(false);
    }
  };

  const uploadPulseAttachment = async (file: File) => {
    if (!activePulseRoom) return;
    setPulseUploading(true);
    setMessageError('');
    try {
      const formData = new FormData();
      formData.append('media', file);
      const uploaded = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
        '/api/messages/upload',
        { method: 'POST', body: formData }
      );
      if (uploaded.mediaKind !== 'image' && uploaded.mediaKind !== 'video') {
        setMessageError('Attach a photo or video to your broadcast.');
        return;
      }
      setPulseAttachment({ mediaUrl: uploaded.mediaUrl, mediaKind: uploaded.mediaKind });
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setPulseUploading(false);
    }
  };

  const sendPulseBroadcast = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePulseRoom || sendingPulse) return;
    if (!pulseDraft.trim() && !pulseAttachment) return;
    setSendingPulse(true);
    setMessageError('');
    try {
      const res = await apiRequest<{ message: PulseRoomMessage }>(
        `/api/pulse-rooms/${activePulseRoom.id}/messages`,
        {
          method: 'POST',
          body: {
            body: pulseDraft.trim(),
            mediaUrl: pulseAttachment?.mediaUrl || '',
            mediaKind: pulseAttachment?.mediaKind || '',
          },
        }
      );
      setPulseMessages((prev) => [...prev, res.message]);
      setPulseDraft('');
      setPulseAttachment(null);
      void loadPulseRooms();
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setSendingPulse(false);
    }
  };

  const savePulseRoomEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePulseRoom || !editRoomTitle.trim() || savingRoom) return;
    setSavingRoom(true);
    setMessageError('');
    try {
      const res = await apiRequest<{ room: { title: string; description: string; themeColor: string } }>(
        `/api/pulse-rooms/${activePulseRoom.id}`,
        {
          method: 'PATCH',
          body: {
            title: editRoomTitle.trim(),
            description: editRoomDesc.trim(),
            themeColor: editRoomColor,
          },
        }
      );
      setActivePulseRoom((prev) => (prev ? { ...prev, ...res.room } : prev));
      setPulseRooms((prev) =>
        prev.map((r) => (r.id === activePulseRoom.id ? { ...r, ...res.room } : r))
      );
      setEditRoomOpen(false);
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setSavingRoom(false);
    }
  };

  const openPulseMembers = async () => {
    if (!activePulseRoom) return;
    setPulseMembersOpen(true);
    setPulseMembersLoading(true);
    try {
      const res = await apiRequest<{ members: PulseRoomMember[] }>(
        `/api/pulse-rooms/${activePulseRoom.id}/members`
      );
      setPulseMembers(res.members || []);
    } catch {
      setPulseMembers([]);
    } finally {
      setPulseMembersLoading(false);
    }
  };

  const deletePulseBroadcast = async (msgId: number) => {
    if (!activePulseRoom) return;
    if (confirmDeletePulseMsgId !== msgId) {
      setConfirmDeletePulseMsgId(msgId);
      return;
    }
    setConfirmDeletePulseMsgId(null);
    try {
      await apiRequest(`/api/pulse-rooms/${activePulseRoom.id}/messages/${msgId}`, {
        method: 'DELETE',
      });
      setPulseMessages((prev) => prev.filter((m) => m.id !== msgId));
      void loadPulseRooms();
    } catch (err) {
      setMessageError((err as Error).message);
    }
  };

  const reactPulseMessage = async (msgId: number, emoji: string) => {
    if (!activePulseRoom) return;
    try {
      await apiRequest(`/api/pulse-rooms/messages/${msgId}/react`, {
        method: 'POST',
        body: { emoji },
      });
      const res = await apiRequest<{ room: PulseRoom; messages: PulseRoomMessage[] }>(
        `/api/pulse-rooms/${activePulseRoom.id}/messages`
      );
      setActivePulseRoom(res.room);
      setPulseMessages(res.messages);
    } catch (err) {
      setMessageError((err as Error).message);
    }
  };

  const deletePulseRoom = async () => {
    if (!activePulseRoom) return;
    if (!confirmDeleteRoom) {
      setConfirmDeleteRoom(true);
      return;
    }
    try {
      await apiRequest(`/api/pulse-rooms/${activePulseRoom.id}`, { method: 'DELETE' });
      setPulseRooms((prev) => prev.filter((r) => r.id !== activePulseRoom.id));
      setActivePulseRoom(null);
      setPulseMessages([]);
      setConfirmDeleteRoom(false);
    } catch (err) {
      setMessageError((err as Error).message);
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
      setAttachmentViewOnce(false);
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
  const totalUnreadGroups = groups.reduce((sum, g) => sum + (g.muted ? 0 : g.unreadCount || 0), 0);
  const baseConversations =
    inboxFilter === 'unread'
      ? conversations.filter((conv) => conv.unreadCount > 0)
      : conversations;
  const visibleConversations = [...baseConversations].sort((a, b) => {
    const aPinned = pinnedDmIds.includes(a.peer.id);
    const bPinned = pinnedDmIds.includes(b.peer.id);
    if (aPinned === bPinned) return 0;
    return aPinned ? -1 : 1;
  });
  const trimmedThreadSearch = threadSearchQuery.trim().toLowerCase();
  const displayedMessages = trimmedThreadSearch
    ? messages.filter(
        (m) =>
          !m.isUnsent &&
          (m.body.toLowerCase().includes(trimmedThreadSearch) ||
            (m.sharedPost?.caption || '').toLowerCase().includes(trimmedThreadSearch))
      )
    : messages;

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
            activePeer || activeGroup || activePulseRoom ? 'hidden md:flex' : 'flex'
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
              onClick={() => setNewMessageSheetOpen(true)}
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
                      setCreateGroupOpen(true);
                    }}
                    className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:opacity-85 text-left"
                  >
                    <Users className="w-4 h-4 ng-muted" />
                    <span>Create Group</span>
                  </button>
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

          {/* Chats vs Groups vs Pulse Rooms Tab Toggle */}
          <div className="px-4 pb-2.5 border-b ng-border grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => setInboxTab('chats')}
              className={`py-2 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1 transition-colors min-h-[38px] ${
                inboxTab === 'chats'
                  ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                  : 'ng-border ng-muted hover:opacity-85'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Chats</span>
            </button>
            <button
              type="button"
              onClick={() => setInboxTab('groups')}
              className={`py-2 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1 transition-colors min-h-[38px] ${
                inboxTab === 'groups'
                  ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                  : 'ng-border ng-muted hover:opacity-85'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Groups</span>
              {totalUnreadGroups > 0 && (
                <span
                  className="min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-bold text-white inline-flex items-center justify-center font-mono-num"
                  style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                >
                  {totalUnreadGroups > 99 ? '99+' : totalUnreadGroups}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setInboxTab('rooms')}
              className={`py-2 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1 transition-colors min-h-[38px] ${
                inboxTab === 'rooms'
                  ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                  : 'ng-border ng-muted hover:opacity-85'
              }`}
            >
              <Radio className="w-3.5 h-3.5 shrink-0" />
              <span>Rooms</span>
            </button>
          </div>

          {/* Scrollable Inbox Body */}
          <div className="flex-1 overflow-y-auto pb-28 lg:pb-6 pt-2.5">
            {/* Rounded Search Pill */}
            <div className="px-4 pb-2.5">
              <div className="relative">
                <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    inboxTab === 'groups'
                      ? 'Search your groups...'
                      : inboxTab === 'rooms'
                        ? 'Search Pulse Rooms...'
                        : 'Search people or chats...'
                  }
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

            {inboxTab === 'groups' ? (
              <div className="px-4 space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateGroupOpen(true)}
                    className="flex-1 py-2.5 px-3.5 rounded-2xl ng-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-h-[42px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Group</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setJoinCodeOpen((open) => !open)}
                    className={`px-3.5 py-2.5 rounded-2xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-h-[42px] transition-colors ${
                      joinCodeOpen
                        ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                        : 'ng-border ng-surface-alt hover:opacity-85'
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Join code</span>
                  </button>
                </div>

                {joinCodeOpen && (
                  <form
                    onSubmit={(e) => void handleJoinGroupByCode(e)}
                    className="p-3 rounded-2xl border ng-border ng-surface-alt space-y-2"
                  >
                    <label className="text-[11px] font-semibold ng-muted block">
                      Enter a group invite code
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={joinCodeInput}
                        onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                        placeholder="e.g. A1B2C3D4"
                        maxLength={24}
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border ng-border ng-surface text-xs font-mono-num uppercase outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!joinCodeInput.trim() || joiningGroup}
                        className="px-3.5 py-2 rounded-xl ng-btn-primary text-xs font-semibold disabled:opacity-45 shrink-0"
                      >
                        {joiningGroup ? 'Joining…' : 'Join'}
                      </button>
                    </div>
                  </form>
                )}

                {groupsLoading ? (
                  <p className="text-xs ng-muted text-center py-8">Loading groups…</p>
                ) : (
                  <>
                    {groups.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'all', label: `All (${groups.length})` },
                            { id: 'unread', label: 'Unread' },
                            { id: 'admin', label: 'Admin' },
                          ] as const
                        ).map((pill) => (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => setGroupInboxFilter(pill.id)}
                            className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-colors ${
                              groupInboxFilter === pill.id
                                ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                                : 'ng-border ng-surface-alt ng-muted hover:opacity-85'
                            }`}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {(() => {
                      const q = searchQuery.trim().toLowerCase();
                      const byFilter =
                        groupInboxFilter === 'unread'
                          ? groups.filter((g) => g.unreadCount > 0 && !g.muted)
                          : groupInboxFilter === 'admin'
                            ? groups.filter((g) => g.myRole === 'owner' || g.myRole === 'admin')
                            : groups;
                      const filteredGroups = q
                        ? byFilter.filter(
                            (g) =>
                              g.name.toLowerCase().includes(q) ||
                              g.description.toLowerCase().includes(q) ||
                              (g.lastMessage?.body || '').toLowerCase().includes(q)
                          )
                        : byFilter;
                      if (filteredGroups.length === 0) {
                        return (
                          <div className="p-8 text-center space-y-2.5 border ng-border rounded-2xl ng-surface-alt">
                            <Users className="w-8 h-8 mx-auto ng-muted opacity-60" />
                            <p className="text-sm font-semibold">
                              {q || groupInboxFilter !== 'all' ? 'No matching groups' : 'No group chats yet'}
                            </p>
                            <p className="text-xs ng-muted">
                              {groupInboxFilter !== 'all'
                                ? 'Switch the filter above to see all your groups.'
                                : 'Create a group with admin permissions, polls, announcements, and shared media—or join with an invite code.'}
                            </p>
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-1.5">
                          {filteredGroups.map((g) => {
                            const selected = activeGroup?.id === g.id;
                            const isUnread = g.unreadCount > 0 && !g.muted;
                            const preview = g.lastMessage
                              ? g.lastMessage.isSystem
                                ? g.lastMessage.body
                                : g.lastMessage.fromSelf
                                  ? `You: ${g.lastMessage.body}`
                                  : `@${g.lastMessage.senderUsername}: ${g.lastMessage.body}`
                              : `${g.membersCount} member${g.membersCount === 1 ? '' : 's'} · Tap to chat`;
                            return (
                              <button
                                key={g.id}
                                type="button"
                                onClick={() => openGroup(g)}
                                className="w-full p-3 rounded-2xl border ng-border flex items-center gap-3 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/[0.04]"
                                style={{
                                  backgroundColor: selected ? 'var(--ng-accent-soft)' : 'transparent',
                                }}
                              >
                                <div className="relative shrink-0">
                                  {g.avatarUrl ? (
                                    <img
                                      src={g.avatarUrl}
                                      alt={g.name}
                                      className="w-12 h-12 rounded-2xl object-cover border ng-border"
                                    />
                                  ) : (
                                    <div
                                      className="w-12 h-12 rounded-2xl flex items-center justify-center text-white font-display font-bold text-base shadow-sm"
                                      style={{ background: CHAT_THEMES[g.themeId || 'berry'].bubble }}
                                    >
                                      {g.name.slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <PresenceCornerBadge
                                    isOnline={g.hasOnlineMember}
                                    lastActiveAt={g.lastMemberActiveAt}
                                    size="md"
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 text-sm">
                                    <span className={`truncate ${isUnread ? 'font-bold' : 'font-semibold'}`}>
                                      {g.name}
                                    </span>
                                    {g.onlyAdminsSend && <Lock className="w-3 h-3 ng-muted shrink-0" />}
                                    {(g.myRole === 'owner' || g.myRole === 'admin') && (
                                      <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-wider bg-[#5b9bff]/15 text-[#5b9bff] shrink-0">
                                        {g.myRole}
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className={`text-xs truncate mt-0.5 ${
                                      isUnread ? 'font-semibold' : 'ng-muted'
                                    }`}
                                    style={isUnread ? { color: 'var(--ng-text)' } : undefined}
                                  >
                                    {preview}
                                  </div>
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0">
                                  {g.lastMessage && (
                                    <span className="text-[10px] ng-muted font-mono-num">
                                      {formatRelativeTime(g.lastMessage.createdAt)}
                                    </span>
                                  )}
                                  {isUnread && (
                                    <span
                                      className="min-w-[20px] h-[20px] px-1.5 rounded-full text-[10px] font-bold text-white inline-flex items-center justify-center font-mono-num"
                                      style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                                    >
                                      {g.unreadCount > 99 ? '99+' : g.unreadCount}
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            ) : inboxTab === 'rooms' ? (
              <div className="px-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setCreateRoomOpen(true)}
                  className="w-full py-2.5 px-3.5 rounded-2xl ng-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-2 min-h-[42px]"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Pulse Room</span>
                </button>
                {pulseRooms.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: `All (${pulseRooms.length})` },
                        { id: 'joined', label: 'Joined' },
                        { id: 'mine', label: 'My Rooms' },
                      ] as const
                    ).map((pill) => (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setPulseFilter(pill.id)}
                        className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-colors ${
                          pulseFilter === pill.id
                            ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                            : 'ng-border ng-surface-alt ng-muted hover:opacity-85'
                        }`}
                      >
                        {pill.label}
                      </button>
                    ))}
                  </div>
                )}
                {pulseRoomsLoading ? (
                  <p className="text-xs ng-muted text-center py-8">Loading Pulse Rooms…</p>
                ) : (
                  (() => {
                    const q = searchQuery.trim().toLowerCase();
                    const byFilter =
                      pulseFilter === 'joined'
                        ? pulseRooms.filter((r) => r.isMember)
                        : pulseFilter === 'mine'
                          ? pulseRooms.filter((r) => r.isCreator)
                          : pulseRooms;
                    const filtered = q
                      ? byFilter.filter(
                          (r) =>
                            r.title.toLowerCase().includes(q) ||
                            r.description.toLowerCase().includes(q) ||
                            r.creator.displayName.toLowerCase().includes(q) ||
                            r.creator.username.toLowerCase().includes(q)
                        )
                      : byFilter;
                    if (filtered.length === 0) {
                      return (
                        <div className="p-8 text-center space-y-2 border ng-border rounded-2xl ng-surface-alt">
                          <Radio className="w-8 h-8 mx-auto ng-muted opacity-60" />
                          <p className="text-sm font-semibold">
                            {pulseFilter !== 'all' || q ? 'No matching Pulse Rooms' : 'No Pulse Rooms yet'}
                          </p>
                          <p className="text-xs ng-muted">
                            Create a creator broadcast room to share live updates, photos, and videos with subscribers.
                          </p>
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-1.5">
                        {filtered.map((room) => {
                          const selected = activePulseRoom?.id === room.id;
                          return (
                            <button
                              key={room.id}
                              type="button"
                              onClick={() => void openPulseRoom(room)}
                              className="w-full p-3 rounded-2xl border ng-border flex items-center gap-3 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/[0.04]"
                              style={{
                                backgroundColor: selected ? 'var(--ng-accent-soft)' : 'transparent',
                              }}
                            >
                              <div
                                className="w-11 h-11 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-sm"
                                style={{ backgroundColor: room.themeColor || '#2563eb' }}
                              >
                                <Radio className="w-5 h-5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 text-sm font-semibold">
                                  <span className="truncate">{room.title}</span>
                                  {room.creator.hasBadge && <VerifiedBadge size="xs" />}
                                </div>
                                <p className="text-[11px] ng-muted truncate">
                                  @{room.creator.username} · {room.membersCount} member
                                  {room.membersCount === 1 ? '' : 's'}
                                  {typeof room.messagesCount === 'number' && room.messagesCount > 0
                                    ? ` · ${room.messagesCount} post${room.messagesCount === 1 ? '' : 's'}`
                                    : ''}
                                </p>
                                {room.lastMessageBody && (
                                  <p className="text-xs ng-muted truncate mt-0.5">{room.lastMessageBody}</p>
                                )}
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                                  room.isCreator
                                    ? 'border-[#5b9bff] text-[#5b9bff]'
                                    : room.isMember
                                      ? 'border-emerald-500/50 text-emerald-400'
                                      : 'ng-border ng-muted'
                                }`}
                              >
                                {room.isCreator ? 'Creator' : room.isMember ? 'Joined' : 'Open'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()
                )}
              </div>
            ) : (
              <>

            {/* 24-Hour Status Notes Row (only when not actively searching) */}
            {!searchQuery.trim() && (
              <div className="pb-2">
                <NotesBar
                  variant="inbox"
                  activeChronicleUserIds={activeChronicleUserIds}
                  onOpenChronicle={openChronicleForUser}
                  onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
                  onReplyInMessages={(username) => {
                    const match = conversations.find(
                      (c) => c.peer.username.toLowerCase() === username.toLowerCase()
                    );
                    if (match) {
                      void openThread(match.peer.id);
                    } else {
                      void apiRequest<{ peer: { id: number } }>(
                        `/api/messages/resolve/${encodeURIComponent(username)}`
                      )
                        .then((res) => openThread(res.peer.id))
                        .catch(() => {
                          setSearchQuery(username);
                          searchInputRef.current?.focus();
                        });
                    }
                  }}
                />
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
                      ? `Unread (${totalUnreadMessages})`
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
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName}
                        size="lg"
                        ring={activeChronicleUserIds.includes(person.id)}
                        ringColor="green"
                      />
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
                  const isPinned = pinnedDmIds.includes(conv.peer.id);
                  const isBotPeer = ['nano_ai', 'nanobot'].includes(conv.peer.username.toLowerCase());
                  const relTime = formatRelativeTime(conv.lastMessage.createdAt);
                  const subtitle = conv.peer.isTyping
                    ? 'Typing…'
                    : conv.lastMessage.fromSelf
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
                      <div
                        className="relative shrink-0"
                        onClick={(e) => {
                          if (activeChronicleUserIds.includes(conv.peer.id)) {
                            e.stopPropagation();
                            openChronicleForUser(conv.peer.id);
                          }
                        }}
                        title={
                          activeChronicleUserIds.includes(conv.peer.id)
                            ? `View ${conv.peer.displayName}'s Chronicle`
                            : undefined
                        }
                      >
                        <Avatar
                          src={conv.peer.avatarUrl}
                          name={conv.peer.displayName}
                          size="lg"
                          ring={activeChronicleUserIds.includes(conv.peer.id)}
                          ringColor="green"
                          className={
                            activeChronicleUserIds.includes(conv.peer.id)
                              ? '[&>div]:w-[52px] [&>div]:h-[52px] shadow-[0_0_10px_rgba(34,197,94,0.45)] rounded-full'
                              : '[&>div]:w-[56px] [&>div]:h-[56px] [&>div]:border-0'
                          }
                        />
                        <PresenceCornerBadge
                          isOnline={conv.peer.isOnline}
                          lastActiveAt={conv.peer.lastActiveAt}
                          isBot={isBotPeer}
                          size="md"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[15px] min-w-0">
                          <span
                            className={`truncate ${isUnread ? 'font-bold' : 'font-semibold'}`}
                          >
                            {conv.peer.displayName}
                          </span>
                          {conv.peer.hasBadge && <VerifiedBadge size="xs" />}
                          {isPinned && (
                            <Pin className="w-3 h-3 ng-muted shrink-0 ml-auto rotate-45" aria-label="Pinned chat" />
                          )}
                        </div>
                        <div
                          className={`text-[13px] truncate ${
                            conv.peer.isTyping
                              ? 'font-semibold text-emerald-400'
                              : isUnread
                                ? 'font-semibold'
                                : 'ng-muted'
                          }`}
                          style={isUnread && !conv.peer.isTyping ? { color: 'var(--ng-text)' } : undefined}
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
              </>
            )}
          </div>
        </aside>

        {/* Right Chat Thread, Group Chat, or Pulse Room */}
        <section className={`${activePeer || activeGroup || activePulseRoom ? 'flex' : 'hidden md:flex'} flex-col flex-1 min-w-0`}>
          {activePeer ? (
            <>
              <div className="px-3 sm:px-4 py-3 border-b ng-border flex items-center gap-2.5 relative">
                <button
                  type="button"
                  onClick={() => {
                    setChatHeaderMenuOpen(false);
                    setActivePeer(null);
                  }}
                  className="md:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl ng-muted shrink-0"
                  aria-label="Back to inbox"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${activePeer.username}`)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden text-left"
                >
                  <div
                    className="relative shrink-0"
                    onClick={(e) => {
                      if (activeChronicleUserIds.includes(activePeer.id)) {
                        e.stopPropagation();
                        openChronicleForUser(activePeer.id);
                      }
                    }}
                  >
                    <Avatar
                      src={activePeer.avatarUrl}
                      name={activePeer.displayName}
                      size="sm"
                      ring={activeChronicleUserIds.includes(activePeer.id)}
                      ringColor="green"
                    />
                    <PresenceCornerBadge
                      isOnline={peerOnline}
                      lastActiveAt={activePeer.lastActiveAt}
                      isBot={isNanoBotActive}
                      size="sm"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-sm font-semibold min-w-0">
                      <span className="truncate">{activePeer.displayName}</span>
                      {activePeer.hasBadge && <VerifiedBadge size="xs" />}
                      {isNanoBotActive && (
                        <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                      )}
                      <ChevronRight className="w-3.5 h-3.5 ng-muted shrink-0" />
                    </div>
                    <div className="text-xs ng-muted flex items-center gap-1.5 min-w-0">
                      {peerTyping ? (
                        <span className="text-emerald-400 font-medium truncate">
                          {isNanoBotActive ? 'Nano AI is thinking…' : 'Typing…'}
                        </span>
                      ) : (() => {
                        const statusText = formatPresenceStatus(
                          peerOnline,
                          activePeer.lastActiveAt,
                          isNanoBotActive
                        );
                        if (!statusText) {
                          return <span className="truncate">@{activePeer.username}</span>;
                        }
                        return (
                          <span className="inline-flex items-center gap-1.5 truncate">
                            {(peerOnline || isNanoBotActive) && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                            )}
                            <span className={peerOnline || isNanoBotActive ? 'text-emerald-400 font-medium truncate' : 'truncate'}>
                              {statusText}
                            </span>
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 relative">
                  {!isNanoBotActive ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setChatHeaderMenuOpen(false);
                          setActiveCall('audio');
                        }}
                        aria-label="Start audio call"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                      >
                        <Phone className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setChatHeaderMenuOpen(false);
                          setActiveCall('video');
                        }}
                        aria-label="Start video call"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                      >
                        <Video className="w-5 h-5" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setChatHeaderMenuOpen(false);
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
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearAi(false);
                      setChatHeaderMenuOpen((open) => !open);
                    }}
                    aria-label="Chat options"
                    aria-expanded={chatHeaderMenuOpen}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                      chatHeaderMenuOpen ? 'bg-white/15' : 'hover:bg-white/10'
                    }`}
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>

                  {chatHeaderMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => {
                          setChatHeaderMenuOpen(false);
                          setConfirmClearAi(false);
                        }}
                      />
                      <div
                        className="absolute right-0 top-11 z-40 w-56 rounded-2xl border p-1.5 shadow-2xl space-y-0.5"
                        style={{
                          backgroundColor: 'var(--ng-surface)',
                          borderColor: 'var(--ng-border)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            togglePinDm(activePeer.id);
                            setChatHeaderMenuOpen(false);
                          }}
                          className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-sm hover:bg-white/5 text-left"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Pin
                              className={`w-4 h-4 ${
                                pinnedDmIds.includes(activePeer.id)
                                  ? 'rotate-45 text-[#5b9bff]'
                                  : 'ng-muted'
                              }`}
                            />
                            <span>
                              {pinnedDmIds.includes(activePeer.id) ? 'Unpin chat' : 'Pin chat to top'}
                            </span>
                          </span>
                          {pinnedDmIds.includes(activePeer.id) && (
                            <span className="text-[10px] font-bold uppercase text-[#5b9bff]">Pinned</span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const next = !chatSoundsOn;
                            setChatSoundsOn(next);
                            setChatSoundsEnabled(next);
                            if (next) playTypingClick('char');
                          }}
                          className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-sm hover:bg-white/5 text-left"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            {chatSoundsOn ? (
                              <Volume2 className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <VolumeX className="w-4 h-4 text-rose-400" />
                            )}
                            <span>Typing &amp; chat sounds</span>
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full ${
                              chatSoundsOn
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-rose-500/15 text-rose-400'
                            }`}
                          >
                            {chatSoundsOn ? 'On' : 'Off'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setThreadSearchOpen((open) => !open);
                            setThreadSearchQuery('');
                            setChatHeaderMenuOpen(false);
                          }}
                          className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:bg-white/5 text-left"
                        >
                          <Search
                            className={`w-4 h-4 ${
                              threadSearchOpen ? 'text-[#5b9bff]' : 'ng-muted'
                            }`}
                          />
                          <span>{threadSearchOpen ? 'Close search' : 'Search messages'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setChatHeaderMenuOpen(false);
                            onNavigate(`/profile/${activePeer.username}`);
                          }}
                          className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:bg-white/5 text-left"
                        >
                          <User className="w-4 h-4 ng-muted" />
                          <span>View profile</span>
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
                              setChatHeaderMenuOpen(false);
                              void apiRequest('/api/ai/reset', { method: 'POST' })
                                .then(() => {
                                  setMessages([]);
                                  void loadConversations();
                                })
                                .catch((err) => setMessageError((err as Error).message))
                                .finally(() => setClearingAi(false));
                            }}
                            className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm text-left transition-colors ${
                              confirmClearAi
                                ? 'bg-rose-600 text-white font-semibold'
                                : 'text-rose-400 hover:bg-rose-500/10'
                            }`}
                          >
                            <Trash2 className="w-4 h-4 shrink-0" />
                            <span>
                              {clearingAi
                                ? 'Clearing chat…'
                                : confirmClearAi
                                  ? 'Tap again to clear chat'
                                  : 'Clear Nano AI chat'}
                            </span>
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {threadSearchOpen && (
                <div className="px-4 py-2 border-b ng-border ng-surface-alt flex items-center gap-2">
                  <Search className="w-4 h-4 ng-muted shrink-0" />
                  <input
                    type="text"
                    autoFocus
                    value={threadSearchQuery}
                    onChange={(e) => setThreadSearchQuery(e.target.value)}
                    placeholder={`Search messages with @${activePeer.username}…`}
                    className="flex-1 min-w-0 bg-transparent text-xs outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  {trimmedThreadSearch && (
                    <span className="text-[11px] ng-muted font-mono-num shrink-0">
                      {displayedMessages.length} {displayedMessages.length === 1 ? 'match' : 'matches'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setThreadSearchOpen(false);
                      setThreadSearchQuery('');
                    }}
                    aria-label="Close message search"
                    className="p-1 ng-muted hover:opacity-80"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <div
                ref={scrollContainerRef}
                onScroll={(e) => {
                  const target = e.currentTarget;
                  const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
                  const scrolledUp = distanceToBottom > 140;
                  setUserIsScrolledUp(scrolledUp);
                  if (!scrolledUp) {
                    setUnreadNewCount(0);
                  }
                }}
                className="flex-1 overflow-y-auto p-4 space-y-3 relative"
              >
                {unreadNewCount > 0 && userIsScrolledUp && (
                  <div className="sticky top-2 z-20 flex justify-center pointer-events-none">
                    <button
                      type="button"
                      onClick={() => {
                        setUserIsScrolledUp(false);
                        setUnreadNewCount(0);
                        endRef.current?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="pointer-events-auto px-4 py-1.5 rounded-full text-xs font-semibold ng-btn-primary shadow-lg inline-flex items-center gap-1.5 animate-bounce"
                    >
                      <span>↓ {unreadNewCount} new {unreadNewCount === 1 ? 'message' : 'messages'}</span>
                    </button>
                  </div>
                )}
                {!trimmedThreadSearch && (
                  <div className="pt-4 pb-6 flex flex-col items-center gap-3 text-center">
                    <Avatar src={activePeer.avatarUrl} name={activePeer.displayName} size="xl" />
                    <div className="space-y-0.5 max-w-xs">
                      <p className="text-base font-bold inline-flex items-center gap-1.5 justify-center">
                        <span>{activePeer.displayName}</span>
                        {activePeer.hasBadge && <VerifiedBadge size="xs" />}
                        {isNanoBotActive && (
                          <Sparkles className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
                        )}
                      </p>
                      <p className="text-xs ng-muted">{activePeer.username}</p>
                      {isNanoBotActive && (
                        <p className="text-xs ng-muted pt-1">
                          Self-aware AI built for Nanogram. Ask me anything!
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/profile/${activePeer.username}`)}
                      className="px-4 py-1.5 rounded-xl ng-surface-alt border ng-border text-xs font-semibold hover:opacity-85 transition-opacity"
                    >
                      View profile
                    </button>
                    {messages.length === 0 && (
                      <div className="flex flex-wrap justify-center gap-2 max-w-sm pt-2">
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
                    )}
                  </div>
                )}

                {trimmedThreadSearch && displayedMessages.length === 0 && messages.length > 0 && (
                  <p className="text-xs ng-muted text-center py-8">
                    No messages matched “{threadSearchQuery}”.
                  </p>
                )}

                {displayedMessages.map((msg, idx) => {
                  const prev = idx > 0 ? displayedMessages[idx - 1] : null;
                  const showDivider =
                    !prev ||
                    msg.createdAt - prev.createdAt > 25 * 60 * 1000 ||
                    new Date(msg.createdAt).toDateString() !== new Date(prev.createdAt).toDateString();
                  const isLastIncoming =
                    !msg.fromSelf &&
                    !msg.isUnsent &&
                    !displayedMessages.slice(idx + 1).some((m) => !m.fromSelf && !m.isUnsent);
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
                                {msg.viewOnce ? (
                                  msg.fromSelf ? (
                                    <div className="px-4 py-2.5 flex items-center gap-2.5 min-w-[180px]">
                                      <span className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                                        {msg.viewedOnceAt ? (
                                          <EyeOff className="w-3.5 h-3.5" />
                                        ) : (
                                          <Eye className="w-3.5 h-3.5" />
                                        )}
                                      </span>
                                      <div className="min-w-0 text-left">
                                        <div className="text-xs font-semibold">
                                          View-once {msg.mediaKind === 'video' ? 'video' : 'photo'}
                                        </div>
                                        <div className="text-[11px] opacity-80">
                                          {msg.viewedOnceAt ? 'Opened' : 'Delivered · 1x'}
                                        </div>
                                      </div>
                                    </div>
                                  ) : msg.viewedOnceAt ? (
                                    <div className="px-4 py-2.5 flex items-center gap-2.5 opacity-75">
                                      <span className="w-7 h-7 rounded-full bg-black/15 dark:bg-white/10 flex items-center justify-center shrink-0">
                                        <EyeOff className="w-3.5 h-3.5" />
                                      </span>
                                      <div className="text-left">
                                        <div className="text-xs font-semibold">Opened</div>
                                        <div className="text-[11px] ng-muted">
                                          View-once {msg.mediaKind === 'video' ? 'video' : 'photo'}
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={viewOnceOpeningId === msg.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void openViewOnceMedia(msg);
                                      }}
                                      className="px-4 py-2.5 flex items-center gap-2.5 hover:opacity-85 transition-opacity text-left"
                                    >
                                      <span
                                        className="w-7 h-7 rounded-full text-white flex items-center justify-center shrink-0"
                                        style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold">
                                          {viewOnceOpeningId === msg.id
                                            ? 'Opening…'
                                            : msg.mediaKind === 'video'
                                              ? 'View video'
                                              : 'View photo'}
                                        </div>
                                        <div className="text-[11px] ng-muted">Tap to open once</div>
                                      </div>
                                    </button>
                                  )
                                ) : (
                                  <>
                                    {msg.mediaUrl && msg.mediaKind === 'image' && (
                                      brokenMediaIds[msg.id] ? (
                                        <div className="px-4 py-4 flex items-center gap-2 text-xs opacity-80 min-w-[180px]">
                                          <ImageOff className="w-4 h-4 shrink-0" />
                                          <span>Photo unavailable</span>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setLightboxMedia({
                                              url: msg.mediaUrl!,
                                              kind: 'image',
                                              senderName: msg.fromSelf ? 'You' : activePeer.displayName,
                                              isViewOnce: false,
                                            });
                                          }}
                                          aria-label="Open full-size photo"
                                          className="relative group block max-w-full focus:outline-none"
                                        >
                                          <img
                                            src={msg.mediaUrl}
                                            alt="Shared photo"
                                            referrerPolicy="no-referrer"
                                            onError={() =>
                                              setBrokenMediaIds((prev) => ({ ...prev, [msg.id]: true }))
                                            }
                                            className="max-h-80 max-w-full object-contain block"
                                          />
                                          <span className="absolute bottom-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                            <Maximize2 className="w-3.5 h-3.5" />
                                          </span>
                                        </button>
                                      )
                                    )}
                                    {msg.mediaUrl && msg.mediaKind === 'video' && (
                                      <div className="relative" onClick={(e) => e.stopPropagation()}>
                                        <video
                                          src={msg.mediaUrl}
                                          controls
                                          playsInline
                                          className="max-h-80 max-w-full block"
                                        />
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setLightboxMedia({
                                              url: msg.mediaUrl!,
                                              kind: 'video',
                                              senderName: msg.fromSelf ? 'You' : activePeer.displayName,
                                              isViewOnce: false,
                                            });
                                          }}
                                          aria-label="Expand video"
                                          className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
                                        >
                                          <Maximize2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    )}
                                    {msg.mediaUrl && msg.mediaKind === 'audio' && (
                                      <VoiceNotePlayer src={msg.mediaUrl} />
                                    )}
                                  </>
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
                  <div className="flex items-end gap-2 pt-1">
                    <Avatar src={activePeer.avatarUrl} name={activePeer.displayName} size="xs" />
                    <div
                      className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm border ng-border ng-surface-alt inline-flex items-center gap-1.5 shadow-xs"
                      aria-live="polite"
                      aria-label={isNanoBotActive ? 'Nano AI is thinking' : `${activePeer.displayName} is typing`}
                    >
                      {isNanoBotActive ? (
                        <>
                          <Sparkles className="w-3.5 h-3.5 animate-pulse" style={{ color: 'var(--ng-brand-blue)' }} />
                          <span className="text-xs ng-muted font-medium">Thinking</span>
                        </>
                      ) : null}
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-full bg-zinc-400 animate-bounce"
                          style={{ animationDelay: '0ms', animationDuration: '900ms' }}
                        />
                        <span
                          className="w-2 h-2 rounded-full bg-zinc-400 animate-bounce"
                          style={{ animationDelay: '160ms', animationDuration: '900ms' }}
                        />
                        <span
                          className="w-2 h-2 rounded-full bg-zinc-400 animate-bounce"
                          style={{ animationDelay: '320ms', animationDuration: '900ms' }}
                        />
                      </span>
                    </div>
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <div className="px-3 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2">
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
                  <div className="flex items-center gap-2 text-xs ng-muted bg-black/5 dark:bg-white/[0.04] px-3 py-2 rounded-xl border ng-border">
                    {attachment && attachment.mediaKind === 'image' && (
                      <img
                        src={attachment.mediaUrl}
                        alt="Attachment preview"
                        className="w-9 h-9 rounded-lg object-cover shrink-0 border ng-border"
                      />
                    )}
                    <span className="flex-1 truncate">
                      {editingMessage
                        ? 'Editing message'
                        : replyTarget
                          ? `Replying to ${replyTarget.fromSelf ? 'yourself' : `@${activePeer.username}`}: ${replyTarget.body || 'attachment'}`
                          : attachment?.mediaKind === 'audio'
                            ? 'Voice message ready'
                            : `${attachment?.mediaKind === 'image' ? 'Photo' : 'Video'} ready to send`}
                    </span>
                    {attachment && (attachment.mediaKind === 'image' || attachment.mediaKind === 'video') && (
                      <button
                        type="button"
                        onClick={() => setAttachmentViewOnce((v) => !v)}
                        title="Recipients can open this media only once"
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 shrink-0 transition-colors ${
                          attachmentViewOnce
                            ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                            : 'ng-border ng-surface hover:opacity-85'
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        <span>{attachmentViewOnce ? 'View once · On' : 'View once'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (editingMessage) setDraft('');
                        setReplyTarget(null);
                        setEditingMessage(null);
                        setAttachment(null);
                        setAttachmentViewOnce(false);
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
                      className={`border ng-border ng-surface-alt transition-all ${
                        draft.length > 0 || attachment
                          ? 'rounded-[26px] px-3 pt-2.5 pb-2 space-y-2'
                          : 'flex items-center gap-1.5 pl-1.5 pr-1.5 py-1.5 rounded-[26px] min-h-[50px]'
                      }`}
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

                      {!(draft.length > 0 || attachment) && (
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
                      )}

                      <textarea
                        ref={dmComposerRef}
                        rows={1}
                        value={draft}
                        onChange={(event) => {
                          const nextVal = event.target.value;
                          const prevLen = prevDraftLenRef.current;
                          prevDraftLenRef.current = nextVal.length;
                          if (nextVal.length < prevLen) {
                            playTypingClick('backspace');
                          } else if (nextVal.length > prevLen) {
                            playTypingClick(nextVal.endsWith(' ') ? 'space' : 'char');
                          }
                          setDraft(nextVal);
                          if (!editingMessage) announceTyping();
                        }}
                        onKeyDown={(event) => {
                          const isDesktop = typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
                          if (isDesktop && event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            if ((draft.trim() || attachment) && !sending && !uploading) {
                              setStickerTrayOpen(false);
                              setPlusMenuOpen(false);
                              void sendMessage(event as unknown as FormEvent);
                            }
                          }
                        }}
                        placeholder={uploading ? 'Uploading media…' : editingMessage ? 'Edit your message...' : 'Message...'}
                        maxLength={1000}
                        className={`w-full bg-transparent text-[15px] leading-snug outline-none resize-none max-h-[132px] overflow-y-auto ${
                          draft.length > 0 || attachment ? 'px-1 py-0.5' : 'flex-1 min-w-0 px-2 py-1.5'
                        }`}
                        style={{ color: 'var(--ng-text)' }}
                      />

                      {draft.length > 0 || attachment ? (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setStickerTrayOpen((s) => !s);
                                setPlusMenuOpen(false);
                              }}
                              aria-label="Quick stickers and emojis"
                              className="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 shadow-sm hover:opacity-90 transition-opacity"
                              style={{ background: CHAT_THEMES[chatTheme].bubble }}
                            >
                              <Search className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              disabled={uploading || Boolean(editingMessage)}
                              aria-label="Attach media"
                              className="w-8 h-8 rounded-full ng-muted flex items-center justify-center hover:bg-white/10 disabled:opacity-40"
                            >
                              <ImagePlus className="w-4 h-4" />
                            </button>
                          </div>

                          <button
                            type="submit"
                            disabled={(!draft.trim() && !attachment) || sending || uploading}
                            aria-label={editingMessage ? 'Save edited message' : 'Send message'}
                            className="h-9 px-5 rounded-full text-white text-xs font-semibold flex items-center justify-center gap-1 shrink-0 disabled:opacity-45 shadow-sm"
                            style={{ background: CHAT_THEMES[chatTheme].bubble }}
                          >
                            {editingMessage ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                          </button>
                        </div>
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
          ) : activeGroup ? (
            <GroupChatPanel
              group={activeGroup}
              onBack={() => {
                setActiveGroup(null);
                onNavigate('/messages');
              }}
              onNavigateProfile={(username) => onNavigate(`/profile/${username}`)}
              onGroupUpdated={handleGroupUpdated}
              onGroupLeftOrDeleted={(groupId) => {
                setActiveGroup(null);
                setGroups((prev) => prev.filter((g) => g.id !== groupId));
                onNavigate('/messages');
              }}
              onOpenLightbox={(media) => setLightboxMedia(media)}
              onStartCall={(kind, grp) => setActiveGroupCall({ kind, group: grp })}
              onStartNewGroup={() => setCreateGroupOpen(true)}
            />
          ) : activePulseRoom ? (
            <>
              <div className="px-4 py-3 border-b ng-border flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setActivePulseRoom(null);
                    setPulseSearchOpen(false);
                    setPulseSearchQuery('');
                  }}
                  className="md:hidden min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl ng-muted"
                  aria-label="Back to Pulse Rooms"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                  style={{ backgroundColor: activePulseRoom.themeColor || '#2563eb' }}
                >
                  <Radio className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">{activePulseRoom.title}</span>
                    {activePulseRoom.creator.hasBadge && <VerifiedBadge size="xs" />}
                  </div>
                  <div className="text-xs ng-muted inline-flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/profile/${activePulseRoom.creator.username}`)}
                      className="hover:underline truncate"
                    >
                      @{activePulseRoom.creator.username}
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() => void openPulseMembers()}
                      className="inline-flex items-center gap-1 hover:underline shrink-0"
                    >
                      <Users className="w-3 h-3" />
                      <span>
                        {activePulseRoom.membersCount} member{activePulseRoom.membersCount === 1 ? '' : 's'}
                      </span>
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPulseSearchOpen((v) => !v);
                      setPulseSearchQuery('');
                    }}
                    aria-label="Search broadcasts"
                    title="Search broadcasts"
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                      pulseSearchOpen ? 'bg-[#5b9bff]/15 text-[#5b9bff]' : 'hover:bg-white/10 ng-muted'
                    }`}
                  >
                    <Search className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}/messages?room=${activePulseRoom.id}`;
                      void navigator.clipboard.writeText(url);
                      setCopiedRoomLink(true);
                      window.setTimeout(() => setCopiedRoomLink(false), 1800);
                    }}
                    aria-label="Share Pulse Room link"
                    title="Copy room invite link"
                    className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 ng-muted"
                  >
                    {copiedRoomLink ? <Check className="w-4 h-4 text-emerald-500" /> : <Share2 className="w-4 h-4" />}
                  </button>
                  {activePulseRoom.isCreator ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditRoomTitle(activePulseRoom.title);
                          setEditRoomDesc(activePulseRoom.description);
                          setEditRoomColor(activePulseRoom.themeColor || '#2563eb');
                          setEditRoomOpen(true);
                        }}
                        aria-label="Edit Pulse Room"
                        title="Edit room info"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 ng-muted"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePulseRoom()}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors shrink-0 ${
                          confirmDeleteRoom
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'ng-border text-rose-400 hover:bg-rose-500/10'
                        }`}
                      >
                        {confirmDeleteRoom ? 'Confirm?' : 'Close'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void toggleJoinPulseRoom(activePulseRoom)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 ${
                        activePulseRoom.isMember ? 'border ng-border ng-surface-alt' : 'ng-btn-primary'
                      }`}
                    >
                      {activePulseRoom.isMember ? 'Joined' : 'Join'}
                    </button>
                  )}
                </div>
              </div>

              {pulseSearchOpen && (
                <div className="px-4 py-2 border-b ng-border ng-surface-alt flex items-center gap-2">
                  <Search className="w-4 h-4 ng-muted shrink-0" />
                  <input
                    type="text"
                    autoFocus
                    value={pulseSearchQuery}
                    onChange={(e) => setPulseSearchQuery(e.target.value)}
                    placeholder="Search broadcasts in this Pulse Room…"
                    className="flex-1 min-w-0 bg-transparent text-xs outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPulseSearchOpen(false);
                      setPulseSearchQuery('');
                    }}
                    aria-label="Close broadcast search"
                    className="p-1 ng-muted"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {activePulseRoom.description && (
                <div className="px-4 py-2 border-b ng-border ng-surface-alt text-xs ng-muted">
                  {activePulseRoom.description}
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {pulseMessagesLoading ? (
                  <p className="text-xs ng-muted text-center py-10">Loading broadcasts…</p>
                ) : (
                  (() => {
                    const pq = pulseSearchQuery.trim().toLowerCase();
                    const visibleBroadcasts = pq
                      ? pulseMessages.filter((pm) => pm.body.toLowerCase().includes(pq))
                      : pulseMessages;
                    if (visibleBroadcasts.length === 0) {
                      return (
                        <div className="text-center py-12 space-y-2">
                          <Radio className="w-9 h-9 mx-auto ng-muted opacity-50" />
                          <p className="text-sm font-semibold">
                            {pq ? 'No matching broadcasts' : 'No broadcasts yet'}
                          </p>
                          <p className="text-xs ng-muted max-w-xs mx-auto">
                            {pq
                              ? `No updates matched “${pulseSearchQuery}”.`
                              : activePulseRoom.isCreator
                                ? 'Send your first text, photo, or video update below to notify subscribers.'
                                : 'Check back soon for live updates from the creator.'}
                          </p>
                        </div>
                      );
                    }
                    return visibleBroadcasts.map((pm) => (
                      <div
                        key={pm.id}
                        className="rounded-2xl border ng-border ng-surface-alt p-3.5 space-y-2.5 max-w-xl"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar src={pm.author.avatarUrl} name={pm.author.displayName} size="xs" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1 text-xs font-semibold">
                                <span className="truncate">{pm.author.displayName}</span>
                                {pm.author.hasBadge && <VerifiedBadge size="xs" />}
                              </div>
                              <p className="text-[10px] ng-muted">{formatRelativeTime(pm.createdAt)}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {pm.body && (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(pm.body);
                                  setCopiedBroadcastId(pm.id);
                                  window.setTimeout(() => setCopiedBroadcastId(null), 1500);
                                }}
                                aria-label="Copy broadcast text"
                                title="Copy update"
                                className="p-1.5 rounded-lg ng-muted hover:opacity-80"
                              >
                                {copiedBroadcastId === pm.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            {activePulseRoom.isCreator && (
                              <button
                                type="button"
                                onClick={() => void deletePulseBroadcast(pm.id)}
                                aria-label="Delete broadcast"
                                className={`px-2 py-1 rounded-lg text-[10px] font-semibold ${
                                  confirmDeletePulseMsgId === pm.id
                                    ? 'bg-rose-600 text-white'
                                    : 'ng-muted hover:text-rose-400'
                                }`}
                              >
                                {confirmDeletePulseMsgId === pm.id ? 'Delete?' : <Trash2 className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </div>
                        </div>

                        {pm.mediaUrl && pm.mediaKind === 'image' && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxMedia({
                                url: pm.mediaUrl,
                                kind: 'image',
                                senderName: pm.author.displayName,
                                isViewOnce: false,
                              })
                            }
                            className="block w-full overflow-hidden rounded-xl border ng-border bg-black/20"
                          >
                            <img
                              src={pm.mediaUrl}
                              alt="Broadcast media"
                              className="max-h-80 w-full object-contain"
                            />
                          </button>
                        )}
                        {pm.mediaUrl && pm.mediaKind === 'video' && (
                          <video
                            src={pm.mediaUrl}
                            controls
                            playsInline
                            className="max-h-80 w-full rounded-xl border ng-border bg-black/30"
                          />
                        )}
                        {pm.body && (
                          <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">{pm.body}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {['❤️', '🔥', '👏', '🙌', '😮'].map((emoji) => {
                            const hit = pm.reactions.find((r) => r.emoji === emoji);
                            const active = Boolean(hit?.reactedByMe);
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => void reactPulseMessage(pm.id, emoji)}
                                className={`px-2 py-0.5 rounded-full text-xs border inline-flex items-center gap-1 transition-colors ${
                                  active
                                    ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-[#5b9bff]'
                                    : 'ng-border ng-surface hover:opacity-85'
                                }`}
                              >
                                <span>{emoji}</span>
                                {hit && hit.count > 0 && (
                                  <span className="text-[11px] font-mono-num">{hit.count}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ));
                  })()
                )}
              </div>

              <div className="px-3 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2">
                {messageError && <p className="text-xs" style={{ color: 'var(--ng-danger)' }}>{messageError}</p>}
                {activePulseRoom.isCreator ? (
                  <>
                    {pulseAttachment && (
                      <div className="flex items-center gap-2 text-xs ng-surface-alt px-3 py-2 rounded-xl border ng-border">
                        {pulseAttachment.mediaKind === 'image' ? (
                          <img
                            src={pulseAttachment.mediaUrl}
                            alt="Attachment preview"
                            className="w-9 h-9 rounded-lg object-cover border ng-border shrink-0"
                          />
                        ) : (
                          <Video className="w-5 h-5 ng-muted shrink-0" />
                        )}
                        <span className="flex-1 truncate">
                          {pulseAttachment.mediaKind === 'image' ? 'Photo ready to broadcast' : 'Video ready to broadcast'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPulseAttachment(null)}
                          aria-label="Remove media"
                          className="p-1 ng-muted"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                    <form
                      onSubmit={(e) => void sendPulseBroadcast(e)}
                      className="flex items-center gap-2 pl-2 pr-1.5 py-1.5 rounded-full border ng-border ng-surface-alt min-h-[48px]"
                    >
                      <input
                        ref={pulseFileInputRef}
                        type="file"
                        accept="image/*,video/*"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          if (file) void uploadPulseAttachment(file);
                          event.currentTarget.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => pulseFileInputRef.current?.click()}
                        disabled={pulseUploading}
                        aria-label="Attach photo or video to broadcast"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 disabled:opacity-45 shrink-0"
                      >
                        <ImagePlus className="w-5 h-5" />
                      </button>
                      <input
                        type="text"
                        value={pulseDraft}
                        onChange={(e) => setPulseDraft(e.target.value)}
                        placeholder={pulseUploading ? 'Uploading media…' : 'Broadcast an update to your Pulse Room...'}
                        maxLength={600}
                        className="flex-1 min-w-0 bg-transparent text-sm outline-none"
                        style={{ color: 'var(--ng-text)' }}
                      />
                      <button
                        type="submit"
                        disabled={(!pulseDraft.trim() && !pulseAttachment) || sendingPulse || pulseUploading}
                        aria-label="Send broadcast"
                        className="h-9 px-4 rounded-full ng-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Broadcast</span>
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-2xl ng-surface-alt border ng-border">
                    <span className="text-xs ng-muted">
                      Creator broadcast channel · React to updates above
                    </span>
                    {!activePulseRoom.isMember && (
                      <button
                        type="button"
                        onClick={() => void toggleJoinPulseRoom(activePulseRoom)}
                        className="px-3.5 py-1.5 rounded-xl ng-btn-primary text-xs font-semibold shrink-0"
                      >
                        Join Pulse Room
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
              <MessageCircle className="w-10 h-10 ng-muted opacity-50" />
              <h2 className="font-display text-lg font-bold">Messages, Groups & Pulse Rooms</h2>
              <p className="text-sm ng-muted max-w-xs">
                Select a conversation, start a group chat with admin controls, or join a Pulse Room to follow creator broadcasts.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateGroupOpen(true)}
                  className="px-4 py-2 rounded-xl ng-btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Create Group</span>
                </button>
                <button
                  type="button"
                  onClick={openNanoAiChat}
                  className="px-4 py-2 rounded-xl border ng-border ng-surface-alt text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-85"
                >
                  <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--ng-brand-blue)' }} />
                  <span>Chat with Nano AI</span>
                </button>
              </div>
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
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-[90] bg-black/95 backdrop-blur-sm flex flex-col items-center justify-between p-4"
          onClick={() => setLightboxMedia(null)}
        >
          <div className="w-full max-w-4xl flex items-center justify-between gap-3 text-white">
            <div className="flex items-center gap-2 min-w-0">
              {lightboxMedia.isViewOnce && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 text-xs font-semibold">
                  <Eye className="w-3.5 h-3.5" />
                  <span>View once · disappears when closed</span>
                </span>
              )}
              <span className="text-sm font-semibold truncate">{lightboxMedia.senderName}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!lightboxMedia.isViewOnce && (
                <a
                  href={lightboxMedia.url}
                  download
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Download media"
                  className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
                >
                  <Download className="w-5 h-5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label="Close viewer"
                className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 w-full max-w-4xl flex items-center justify-center py-4 min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxMedia.kind === 'video' ? (
              <video
                src={lightboxMedia.url}
                controls
                autoPlay
                playsInline
                controlsList={lightboxMedia.isViewOnce ? 'nodownload' : undefined}
                onContextMenu={lightboxMedia.isViewOnce ? (e) => e.preventDefault() : undefined}
                className="max-h-full max-w-full rounded-2xl shadow-2xl"
              />
            ) : (
              <img
                src={lightboxMedia.url}
                alt="Full view"
                referrerPolicy="no-referrer"
                onContextMenu={lightboxMedia.isViewOnce ? (e) => e.preventDefault() : undefined}
                draggable={!lightboxMedia.isViewOnce}
                className="max-h-full max-w-full object-contain rounded-2xl shadow-2xl select-none"
              />
            )}
          </div>
          <div className="text-[11px] text-white/60">
            {lightboxMedia.isViewOnce
              ? 'This media has now been viewed and cannot be reopened.'
              : 'Tap outside or press close to return to chat'}
          </div>
        </div>
      )}

      {createRoomOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setCreateRoomOpen(false)}
        >
          <form
            onSubmit={(e) => void createPulseRoom(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ng-surface border ng-border rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="w-5 h-5 text-[#5b9bff]" />
                <h2 className="font-display text-base font-bold">Create Pulse Room</h2>
              </div>
              <button
                type="button"
                onClick={() => setCreateRoomOpen(false)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">Room name</label>
              <input
                type="text"
                value={newRoomTitle}
                onChange={(e) => setNewRoomTitle(e.target.value)}
                placeholder="e.g. Behind the Scenes"
                maxLength={60}
                required
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">Topic or description (optional)</label>
              <textarea
                value={newRoomDesc}
                onChange={(e) => setNewRoomDesc(e.target.value)}
                placeholder="What updates will you share here?"
                maxLength={200}
                rows={2}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted">Accent color</label>
              <div className="flex items-center gap-2">
                {['#2563eb', '#9333ea', '#ec4899', '#10b981', '#f59e0b'].map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setNewRoomColor(color)}
                    aria-label={`Select color ${color}`}
                    className={`w-8 h-8 rounded-full border-2 transition-transform ${
                      newRoomColor === color ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>

            {messageError && <p className="text-xs" style={{ color: 'var(--ng-danger)' }}>{messageError}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreateRoomOpen(false)}
                className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newRoomTitle.trim() || creatingRoom}
                className="px-4 py-2 rounded-xl ng-btn-primary text-xs font-semibold disabled:opacity-45"
              >
                {creatingRoom ? 'Creating…' : 'Create Room'}
              </button>
            </div>
          </form>
        </div>
      )}

      {activeGroupCall && (
        <ChatCallModal
          peer={{
            id: activeGroupCall.group.id,
            username: `group_${activeGroupCall.group.id}`,
            displayName: activeGroupCall.group.name,
            avatarUrl: activeGroupCall.group.avatarUrl,
          }}
          kind={activeGroupCall.kind}
          isGroup={true}
          onEnd={(durationSec) => {
            const { kind: callKind, group: grp } = activeGroupCall;
            setActiveGroupCall(null);
            const durText =
              durationSec >= 1
                ? `${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}`
                : 'missed';
            const body =
              callKind === 'video'
                ? `🎥 Group video call (${durText})`
                : `📞 Group audio call (${durText})`;
            void apiRequest(`/api/groups/${grp.id}/messages`, {
              method: 'POST',
              body: { body },
            })
              .then(() => {
                void loadGroups();
              })
              .catch(() => {});
          }}
        />
      )}

      <NewMessageSheet
        open={newMessageSheetOpen}
        onClose={() => setNewMessageSheetOpen(false)}
        onSelectUser={(person) => {
          void openThread(person.id);
        }}
        onCreateGroup={() => setCreateGroupOpen(true)}
      />

      <CreateGroupModal
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        onCreated={(created) => {
          setCreateGroupOpen(false);
          setGroups((prev) => [created, ...prev.filter((g) => g.id !== created.id)]);
          setInboxTab('groups');
          openGroup(created);
        }}
      />

      {editRoomOpen && activePulseRoom && (
        <div
          className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditRoomOpen(false)}
        >
          <form
            onSubmit={(e) => void savePulseRoomEdit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ng-surface border ng-border rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Edit Pulse Room</h2>
              <button
                type="button"
                onClick={() => setEditRoomOpen(false)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">Room name</label>
              <input
                type="text"
                required
                maxLength={60}
                value={editRoomTitle}
                onChange={(e) => setEditRoomTitle(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">Description</label>
              <textarea
                rows={2}
                maxLength={200}
                value={editRoomDesc}
                onChange={(e) => setEditRoomDesc(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted">Accent color</label>
              <div className="flex items-center gap-2">
                {['#2563eb', '#9333ea', '#ec4899', '#10b981', '#f59e0b'].map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setEditRoomColor(color)}
                    aria-label={`Select color ${color}`}
                    className={`w-8 h-8 rounded-full border-2 transition-transform ${
                      editRoomColor === color ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditRoomOpen(false)}
                className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!editRoomTitle.trim() || savingRoom}
                className="px-4 py-2 rounded-xl ng-btn-primary text-xs font-semibold disabled:opacity-45"
              >
                {savingRoom ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {pulseMembersOpen && activePulseRoom && (
        <div
          className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPulseMembersOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[80vh] ng-surface border ng-border rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b ng-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#5b9bff]" />
                <h2 className="font-display text-base font-bold">
                  Pulse Room Subscribers ({activePulseRoom.membersCount})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPulseMembersOpen(false)}
                aria-label="Close subscribers list"
                className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {pulseMembersLoading ? (
                <p className="text-xs ng-muted text-center py-6">Loading members…</p>
              ) : pulseMembers.length === 0 ? (
                <p className="text-xs ng-muted text-center py-6">No members yet.</p>
              ) : (
                pulseMembers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setPulseMembersOpen(false);
                      onNavigate(`/profile/${m.username}`);
                    }}
                    className="w-full p-2.5 rounded-2xl border ng-border ng-surface-alt flex items-center justify-between gap-3 text-left hover:opacity-85"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={m.avatarUrl} name={m.displayName} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 text-xs font-semibold">
                          <span className="truncate">{m.displayName}</span>
                          {m.hasBadge && <VerifiedBadge size="xs" />}
                        </div>
                        <div className="text-[11px] ng-muted truncate">@{m.username}</div>
                      </div>
                    </div>
                    {m.isCreator && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-[#5b9bff]/15 text-[#5b9bff] shrink-0">
                        Creator
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Circular Nano AI Floating Button at bottom-right corner of Messages */}
      {!isNanoBotActive && (
        <button
          type="button"
          onClick={openNanoAiChat}
          aria-label="Chat with Nano AI"
          title="Chat with Nano AI"
          className={`${
            activePeer || activeGroup || activePulseRoom
              ? 'hidden md:flex md:bottom-[88px] md:right-6'
              : 'flex bottom-[88px] right-4 md:bottom-6 md:right-6'
          } fixed z-40 w-14 h-14 rounded-full p-[2.5px] ng-ring-gradient shadow-xl hover:scale-105 active:scale-95 transition-transform items-center justify-center`}
        >
          <img
            src={nanoBotInfo?.avatarUrl || '/nanobot-avatar.svg'}
            alt="Nano AI"
            className="w-full h-full rounded-full object-cover bg-black"
          />
        </button>
      )}
      {activeChronicleIdx !== null && chronicles[activeChronicleIdx] && (
        <ChronicleViewer
          groups={chronicles}
          initialGroupIndex={activeChronicleIdx}
          onClose={() => setActiveChronicleIdx(null)}
          onNavigateProfile={(uname) => {
            setActiveChronicleIdx(null);
            onNavigate(`/profile/${encodeURIComponent(uname)}`);
          }}
          onNavigateTag={(tag) => {
            setActiveChronicleIdx(null);
            onNavigate(`/search/tag/${encodeURIComponent(tag)}`);
          }}
          onOpenMessages={(uname) => {
            setActiveChronicleIdx(null);
            const match = conversations.find(
              (c) => c.peer.username.toLowerCase() === uname.toLowerCase()
            );
            if (match) void openThread(match.peer.id);
          }}
          onUpdateItem={(userId, itemId, patch) => {
            setChronicles((prev) =>
              prev.map((group) =>
                group.user.id !== userId
                  ? group
                  : {
                      ...group,
                      items: group.items.map((item) =>
                        item.id === itemId ? { ...item, ...patch } : item
                      ),
                    }
              )
            );
          }}
        />
      )}
    </div>
  );
}
