import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  BellOff,
  Bookmark,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Forward,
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
  PhoneOff,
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
  Zap,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ChatCallModal } from '../components/ChatCallModal';
import { ChronicleViewer } from '../components/ChronicleViewer';
import { ConversationActionsSheet } from '../components/ConversationActionsSheet';
import { CreateGroupModal } from '../components/CreateGroupModal';
import { ForwardMessageModal } from '../components/ForwardMessageModal';
import { GiphyPickerSheet } from '../components/GiphyPickerSheet';
import { GroupChatPanel } from '../components/GroupChatPanel';
import { MediaFrame } from '../components/MediaFrame';
import { NewMessageSheet } from '../components/NewMessageSheet';
import { NotesBar } from '../components/NotesBar';
import { PresenceCornerBadge } from '../components/PresenceBadge';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { VoiceNotePlayer } from '../components/VoiceNotePlayer';
import { apiRequest } from '../lib/api';
import { buildPublicUrl } from '../lib/appUrl';
import { downloadWatermarkedMedia } from '../lib/watermark';
import { subscribeRealtime } from '../lib/realtime';
import {
  isChatSoundsEnabled,
  playIncomingMessagePop,
  playPeerTypingPulse,
  playSendPop,
  playTypingClick,
  setChatSoundsEnabled,
} from '../lib/chatSounds';
import { formatPresenceStatus, formatRelativeTime } from '../lib/format';
import { startWavRecorder, type WavRecorderHandle } from '../lib/wavRecorder';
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
  initialDraftQuery?: string;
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
  initialDraftQuery = '',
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
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread' | 'pinned'>('all');
  const [activeLabelFilter, setActiveLabelFilter] = useState<string>('');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [actionSheetPeerId, setActionSheetPeerId] = useState<number | null>(null);
  const [actionSheetBusy, setActionSheetBusy] = useState(false);
  const [inboxToast, setInboxToast] = useState<string>('');
  const inboxToastTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<DirectMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<DirectMessage | null>(null);
  const [forwardTarget, setForwardTarget] = useState<DirectMessage | null>(null);
  const [attachments, setAttachments] = useState<Array<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>>([]);
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [attachmentViewOnce, setAttachmentViewOnce] = useState(false);
  const [whisperComposerOn, setWhisperComposerOn] = useState(false);
  const [peekingWhisperId, setPeekingWhisperId] = useState<number | null>(null);
  const [whisperExpiresMap, setWhisperExpiresMap] = useState<Record<number, number>>({});
  const [vanishedWhisperIds, setVanishedWhisperIds] = useState<Record<number, boolean>>({});
  const [whisperTickNow, setWhisperTickNow] = useState<number>(() => Date.now());
  const attachment = attachments[0] ?? null;
  const MAX_ATTACHMENTS = 30;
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
  const [pulseHeaderMenuOpen, setPulseHeaderMenuOpen] = useState(false);
  const [pulseStickerTrayOpen, setPulseStickerTrayOpen] = useState(false);
  const [pulseMembersOpen, setPulseMembersOpen] = useState(false);
  const [pulseMembers, setPulseMembers] = useState<PulseRoomMember[]>([]);
  const [pulseMembersLoading, setPulseMembersLoading] = useState(false);
  const [editRoomOpen, setEditRoomOpen] = useState(false);
  const [editRoomTitle, setEditRoomTitle] = useState('');
  const [editRoomDesc, setEditRoomDesc] = useState('');
  const [editRoomColor, setEditRoomColor] = useState('#2563eb');
  const [editRoomAvatarUrl, setEditRoomAvatarUrl] = useState('');
  const [uploadingRoomAvatar, setUploadingRoomAvatar] = useState(false);
  const [savingRoom, setSavingRoom] = useState(false);
  const [copiedRoomLink, setCopiedRoomLink] = useState(false);
  const [confirmDeletePulseMsgId, setConfirmDeletePulseMsgId] = useState<number | null>(null);
  const [copiedBroadcastId, setCopiedBroadcastId] = useState<number | null>(null);
  const pulseFileInputRef = useRef<HTMLInputElement>(null);
  const pulseNewAvatarInputRef = useRef<HTMLInputElement>(null);
  const pulseEditAvatarInputRef = useRef<HTMLInputElement>(null);
  const pulseMsgRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [sendingPulse, setSendingPulse] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomColor, setNewRoomColor] = useState('#2563eb');
  const [newRoomAvatarUrl, setNewRoomAvatarUrl] = useState('');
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
    'First president of Kenya',
    'Latest Kenya & world news',
    'Today in history',
    'Who is the owner?',
    'Explain Nanogram architecture',
    'Daily briefing',
    'Time in Nairobi',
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
  const showInboxToast = useCallback((msg: string) => {
    if (!msg) return;
    setInboxToast(msg);
    if (inboxToastTimerRef.current !== null) {
      window.clearTimeout(inboxToastTimerRef.current);
    }
    inboxToastTimerRef.current = window.setTimeout(() => {
      setInboxToast('');
      inboxToastTimerRef.current = null;
    }, 2600);
  }, []);

  const handleUpdateConversationPrefs = useCallback(
    async (
      peerId: number,
      patch: {
        isPinned?: boolean;
        isMarkedUnread?: boolean;
        label?: string;
        muteMessages?: boolean;
        muteCalls?: boolean;
        reminderAt?: number | null;
        reminderNote?: string;
      },
      toastMessage?: string
    ) => {
      setActionSheetBusy(true);
      // Optimistically update local inbox state for instant feedback
      setConversations((prev) =>
        prev
          .map((c) => {
            if (c.peer.id !== peerId) return c;
            const nextUnreadCount =
              patch.isMarkedUnread === false ? 0 : c.unreadCount;
            return {
              ...c,
              ...patch,
              unreadCount: nextUnreadCount,
            };
          })
          .sort((a, b) => {
            const aPinned = Boolean(a.isPinned);
            const bPinned = Boolean(b.isPinned);
            if (aPinned !== bPinned) return aPinned ? -1 : 1;
            return b.lastMessage.createdAt - a.lastMessage.createdAt;
          })
      );
      if (patch.isPinned !== undefined) {
        setPinnedDmIds((prev) => {
          const next = patch.isPinned
            ? prev.includes(peerId)
              ? prev
              : [peerId, ...prev]
            : prev.filter((id) => id !== peerId);
          try {
            window.localStorage.setItem('nanogram.pinnedDms', JSON.stringify(next));
          } catch {
            // ignore storage quota
          }
          return next;
        });
      }
      try {
        await apiRequest(`/api/messages/thread/${peerId}/prefs`, {
          method: 'PATCH',
          body: patch,
        });
        if (toastMessage) showInboxToast(toastMessage);
      } catch {
        showInboxToast('Could not update chat option.');
        await loadConversations();
      } finally {
        setActionSheetBusy(false);
      }
    },
    [showInboxToast]
  );

  const handleDeleteConversation = useCallback(
    async (peerId: number) => {
      setActionSheetBusy(true);
      const prevConversations = conversations;
      setConversations((prev) => prev.filter((c) => c.peer.id !== peerId));
      setPinnedDmIds((prev) => prev.filter((id) => id !== peerId));
      if (activePeer?.id === peerId) {
        setActivePeer(null);
        setMessages([]);
      }
      try {
        await apiRequest(`/api/messages/thread/${peerId}`, { method: 'DELETE' });
        showInboxToast('Conversation deleted');
      } catch {
        setConversations(prevConversations);
        showInboxToast('Could not delete conversation.');
      } finally {
        setActionSheetBusy(false);
      }
    },
    [activePeer?.id, conversations, showInboxToast]
  );

  const togglePinDm = useCallback(
    (peerId: number) => {
      const conv = conversations.find((c) => c.peer.id === peerId);
      const currentlyPinned = Boolean(conv?.isPinned ?? pinnedDmIds.includes(peerId));
      void handleUpdateConversationPrefs(
        peerId,
        { isPinned: !currentlyPinned },
        currentlyPinned ? 'Unpinned conversation' : 'Pinned conversation'
      );
    },
    [conversations, handleUpdateConversationPrefs, pinnedDmIds]
  );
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
  const [chatBgUrl, setChatBgUrl] = useState<string>('');
  const [chatBgUploading, setChatBgUploading] = useState(false);
  const [aiSpeedMode, setAiSpeedMode] = useState<'fast' | 'deep'>(() => {
    try {
      return window.localStorage.getItem('nanogram.aiSpeedMode') === 'deep' ? 'deep' : 'fast';
    } catch {
      return 'fast';
    }
  });
  const toggleAiSpeedMode = useCallback(() => {
    setAiSpeedMode((prev) => {
      const next = prev === 'fast' ? 'deep' : 'fast';
      try {
        window.localStorage.setItem('nanogram.aiSpeedMode', next);
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);
  const isNanoBotActive = ['nano_ai', 'nanobot'].includes(activePeer?.username.toLowerCase() || '');
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const chatBgInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const dmComposerRef = useRef<HTMLTextAreaElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const wavRecorderRef = useRef<WavRecorderHandle | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordShouldSendRef = useRef(true);
  const typingTimeoutRef = useRef<number | null>(null);
  const typingActiveRef = useRef(false);

  const [chronicles, setChronicles] = useState<ChronicleGroup[]>([]);
  const [activeChronicleIdx, setActiveChronicleIdx] = useState<number | null>(null);
  const [activeChronicleItemIdx, setActiveChronicleItemIdx] = useState<number>(0);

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
        threadPrefs?: {
          themeId?: ChatThemeId;
          customBgUrl?: string;
        };
      }>(`/api/messages/thread/${peerId}`);
      setActivePeer(res.peer);
      setPeerOnline(Boolean(res.peer.isOnline));
      setMessages(res.messages);
      setPeerTyping(res.isPeerTyping);
      if (res.threadPrefs?.themeId && res.threadPrefs.themeId in CHAT_THEMES) {
        setChatTheme(res.threadPrefs.themeId);
      }
      setChatBgUrl(res.threadPrefs?.customBgUrl || '');
      prevPeerTypingRef.current = res.isPeerTyping;
      prevLastMsgIdRef.current = res.messages.length > 0 ? res.messages[res.messages.length - 1].id : null;
      prevDraftLenRef.current = 0;
      setMessageError('');
      setSearchQuery('');
      setSearchResults([]);
      setReplyTarget(null);
      setEditingMessage(null);
      setAttachments([]);
      setAttachmentViewOnce(false);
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
    }, 20000);
    const unsubDm = subscribeRealtime('dm:new', () => {
      loadConversations();
    });
    const unsubGroup = subscribeRealtime('group:new', () => {
      void loadGroups();
    });
    return () => {
      window.clearInterval(interval);
      unsubDm();
      unsubGroup();
    };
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
          void openThread(res.peer.id).then(() => {
            if (initialDraftQuery) {
              setDraft(initialDraftQuery);
            }
          });
        })
        .catch(() => {
          setSearchQuery(initialPeerUsername);
        });
    }
  }, [initialDraftQuery, initialGroupId, initialPeerId, initialPeerUsername, initialRoomId, openGroup, openThread]);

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

  // Instant real-time DMs, typing indicators, and read receipts (+ gentle fallback sync)
  useEffect(() => {
    if (!activePeer) return;
    const peerId = activePeer.id;

    const unsubNew = subscribeRealtime<{ peerId: number; message: DirectMessage }>('dm:new', (evt) => {
      if (!evt || evt.peerId !== peerId || !evt.message) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === evt.message.id)) return prev;
        if (evt.message.fromSelf) {
          const tempIdx = prev.findIndex((m) => m.id < 0 && m.body === evt.message.body);
          if (tempIdx >= 0) {
            const copy = [...prev];
            copy[tempIdx] = evt.message;
            return copy;
          }
        }
        return [...prev, evt.message];
      });
      if (!evt.message.fromSelf) {
        if (prevLastMsgIdRef.current === null || evt.message.id > prevLastMsgIdRef.current) {
          playIncomingMessagePop();
        }
        setPeerTyping(false);
        prevPeerTypingRef.current = false;
      }
      prevLastMsgIdRef.current = Math.max(prevLastMsgIdRef.current ?? 0, evt.message.id);
    });

    const unsubTyping = subscribeRealtime<{ peerId: number; isTyping: boolean }>('dm:typing', (evt) => {
      if (!evt || evt.peerId !== peerId) return;
      if (!prevPeerTypingRef.current && evt.isTyping) {
        playPeerTypingPulse();
      }
      prevPeerTypingRef.current = evt.isTyping;
      setPeerTyping(evt.isTyping);
    });

    const unsubRead = subscribeRealtime<{ peerId: number; readAt: number }>('dm:read', (evt) => {
      if (!evt || evt.peerId !== peerId) return;
      setMessages((prev) => prev.map((m) => (m.fromSelf && !m.readAt ? { ...m, readAt: evt.readAt } : m)));
    });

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
          setMessages((prev) => {
            const pendingOptimistic = prev.filter((m) => m.id < 0);
            if (pendingOptimistic.length === 0) return res.messages;
            return [...res.messages, ...pendingOptimistic];
          });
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
    }, 12000);

    return () => {
      unsubNew();
      unsubTyping();
      unsubRead();
      window.clearInterval(interval);
    };
  }, [activePeer?.id, activePeer?.username]);

  // Fast backup sync while Nano AI is generating if SSE lags
  useEffect(() => {
    if (!activePeer || !isNanoBotActive || !peerTyping) return;
    const peerId = activePeer.id;
    const fastPoll = window.setInterval(() => {
      apiRequest<{ messages: DirectMessage[]; isPeerTyping: boolean }>(
        `/api/messages/thread/${peerId}`
      )
        .then((res) => {
          setMessages((prev) => {
            const pendingOptimistic = prev.filter((m) => m.id < 0);
            if (pendingOptimistic.length === 0) return res.messages;
            return [...res.messages, ...pendingOptimistic];
          });
          if (!res.isPeerTyping) {
            setPeerTyping(false);
            prevPeerTypingRef.current = false;
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(fastPoll);
  }, [activePeer?.id, isNanoBotActive, peerTyping]);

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

  const sendGifAsMessage = async (gifUrl: string) => {
    if (!activePeer || sending) return;
    setMessageError('');
    const nowTs = Date.now();
    const tempId = -nowTs;
    const optimisticMsg: DirectMessage = {
      id: tempId,
      fromSelf: true,
      body: '',
      createdAt: nowTs,
      editedAt: null,
      isUnsent: false,
      readAt: null,
      replyTo: null,
      mediaUrl: gifUrl,
      mediaKind: 'image',
      viewOnce: false,
      viewedOnceAt: null,
      reactions: [],
      sharedPost: null,
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    playSendPop();
    setSending(true);
    try {
      const res = await apiRequest<{ message: DirectMessage; botReply?: DirectMessage }>('/api/messages', {
        method: 'POST',
        body: {
          receiverId: activePeer.id,
          body: '',
          mediaUrl: gifUrl,
          mediaKind: 'image',
          ...(isNanoBotActive ? { aiMode: aiSpeedMode } : {}),
        },
      });
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        const withSent = withoutTemp.some((m) => m.id === res.message.id) ? withoutTemp : [...withoutTemp, res.message];
        if (res.botReply && !withSent.some((m) => m.id === res.botReply!.id)) {
          return [...withSent, res.botReply];
        }
        return withSent;
      });
      loadConversations();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setMessageError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const sendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePeer || sending) return;
    if (editingMessage && !draft.trim()) return;
    if (!editingMessage && !draft.trim() && !attachment) return;
    setMessageError('');

    if (editingMessage) {
      setSending(true);
      try {
        const res = await apiRequest<{ body: string; editedAt: number }>(`/api/messages/${editingMessage.id}`, {
          method: 'PATCH',
          body: { body: draft.trim() },
        });
        setMessages((prev) => prev.map((msg) => msg.id === editingMessage.id
          ? { ...msg, body: res.body, editedAt: res.editedAt }
          : msg));
        setEditingMessage(null);
        setDraft('');
      } catch (err) {
        setMessageError((err as Error).message);
      } finally {
        setSending(false);
      }
      return;
    }

    // Zero-delay optimistic send: show bubble(s) and clear composer instantaneously!
    const textToSend = draft.trim();
    const replySnapshot = replyTarget;
    const queueSnapshot = attachments.length > 0 ? [...attachments] : [];
    const viewOnceSnapshot = Boolean(
      queueSnapshot.length > 0 &&
      queueSnapshot.every((a) => a.mediaKind === 'image' || a.mediaKind === 'video') &&
      attachmentViewOnce
    );
    const nowTs = Date.now();
    const itemsToSend: Array<{
      tempId: number;
      body: string;
      replyToId?: number;
      mediaUrl?: string;
      mediaKind?: 'image' | 'video' | 'audio';
      viewOnce: boolean;
    }> =
      queueSnapshot.length > 0
        ? queueSnapshot.map((item, idx) => ({
            tempId: -(nowTs + idx),
            body: idx === 0 ? textToSend : '',
            replyToId: idx === 0 ? replySnapshot?.id : undefined,
            mediaUrl: item.mediaUrl,
            mediaKind: item.mediaKind,
            viewOnce: viewOnceSnapshot,
          }))
        : [
            {
              tempId: -nowTs,
              body: textToSend,
              replyToId: replySnapshot?.id,
              viewOnce: false,
            },
          ];

    const optimisticMsgs: DirectMessage[] = itemsToSend.map((item, idx) => ({
      id: item.tempId,
      fromSelf: true,
      body: item.body,
      createdAt: nowTs + idx,
      editedAt: null,
      isUnsent: false,
      readAt: null,
      replyTo:
        idx === 0 && replySnapshot
          ? { id: replySnapshot.id, body: replySnapshot.body, fromSelf: replySnapshot.fromSelf }
          : null,
      mediaUrl: item.viewOnce ? null : item.mediaUrl || null,
      mediaKind: item.mediaKind || null,
      viewOnce: item.viewOnce,
      viewedOnceAt: null,
      reactions: [],
      sharedPost: null,
    }));

    setMessages((prev) => [...prev, ...optimisticMsgs]);
    setDraft('');
    setReplyTarget(null);
    setAttachments([]);
    setAttachmentViewOnce(false);
    prevDraftLenRef.current = 0;
    playSendPop();
    setSending(true);

    try {
      let maxId = prevLastMsgIdRef.current ?? 0;
      for (const item of itemsToSend) {
        const res = await apiRequest<{ message: DirectMessage; botReply?: DirectMessage }>('/api/messages', {
          method: 'POST',
          body: {
            receiverId: activePeer.id,
            body: item.body,
            replyToId: item.replyToId,
            mediaUrl: item.mediaUrl,
            mediaKind: item.mediaKind,
            viewOnce: item.viewOnce,
            ...(whisperComposerOn ? { isWhisper: true } : {}),
            ...(isNanoBotActive ? { aiMode: aiSpeedMode } : {}),
          },
        });
        setMessages((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== item.tempId);
          const withSent = withoutTemp.some((m) => m.id === res.message.id)
            ? withoutTemp
            : [...withoutTemp, res.message];
          if (res.botReply && !withSent.some((m) => m.id === res.botReply!.id)) {
            return [...withSent, res.botReply];
          }
          return withSent;
        });
        if (res.botReply) {
          setPeerTyping(false);
          prevPeerTypingRef.current = false;
          playIncomingMessagePop();
          maxId = Math.max(maxId, res.botReply.id);
        }
        maxId = Math.max(maxId, res.message.id);
      }
      prevLastMsgIdRef.current = maxId;
      loadConversations();
    } catch (err) {
      // Roll back optimistic messages and restore draft/attachments so nothing is lost
      const tempIds = new Set(itemsToSend.map((i) => i.tempId));
      setMessages((prev) => prev.filter((m) => !tempIds.has(m.id)));
      setDraft(textToSend);
      setReplyTarget(replySnapshot);
      setAttachments(queueSnapshot);
      setAttachmentViewOnce(viewOnceSnapshot);
      setMessageError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const sendQuickPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || !activePeer || sending || editingMessage || attachments.length > 0) {
      setDraft(promptText);
      announceTyping();
      return;
    }
    setMessageError('');
    const nowTs = Date.now();
    const tempId = -nowTs;
    const optimisticMsg: DirectMessage = {
      id: tempId,
      fromSelf: true,
      body: clean,
      createdAt: nowTs,
      editedAt: null,
      isUnsent: false,
      readAt: null,
      replyTo: null,
      mediaUrl: null,
      mediaKind: null,
      viewOnce: false,
      viewedOnceAt: null,
      reactions: [],
      sharedPost: null,
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    setDraft('');
    prevDraftLenRef.current = 0;
    playSendPop();
    setSending(true);
    try {
      const res = await apiRequest<{ message: DirectMessage; botReply?: DirectMessage }>('/api/messages', {
        method: 'POST',
        body: {
          receiverId: activePeer.id,
          body: clean,
          ...(isNanoBotActive ? { aiMode: aiSpeedMode } : {}),
        },
      });
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        const withSent = withoutTemp.some((m) => m.id === res.message.id)
          ? withoutTemp
          : [...withoutTemp, res.message];
        if (res.botReply && !withSent.some((m) => m.id === res.botReply!.id)) {
          return [...withSent, res.botReply];
        }
        return withSent;
      });
      if (res.botReply) {
        setPeerTyping(false);
        prevPeerTypingRef.current = false;
        playIncomingMessagePop();
        prevLastMsgIdRef.current = Math.max(prevLastMsgIdRef.current ?? 0, res.botReply.id);
      } else {
        prevLastMsgIdRef.current = Math.max(prevLastMsgIdRef.current ?? 0, res.message.id);
      }
      loadConversations();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setDraft(clean);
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

  const uploadPulseRoomAvatar = async (file: File, target: 'new' | 'edit') => {
    if (!file.type.startsWith('image/')) {
      setMessageError('Please choose an image file for the Pulse Room picture.');
      return;
    }
    setUploadingRoomAvatar(true);
    setMessageError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const uploaded = await apiRequest<{ mediaUrl: string }>('/api/messages/upload', {
        method: 'POST',
        body: fd,
      });
      if (target === 'new') {
        setNewRoomAvatarUrl(uploaded.mediaUrl);
      } else {
        setEditRoomAvatarUrl(uploaded.mediaUrl);
      }
    } catch (err) {
      setMessageError((err as Error).message || 'Could not upload room picture.');
    } finally {
      setUploadingRoomAvatar(false);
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
          avatarUrl: newRoomAvatarUrl,
        },
      });
      setPulseRooms((prev) => [res.room, ...prev]);
      setCreateRoomOpen(false);
      setNewRoomTitle('');
      setNewRoomDesc('');
      setNewRoomColor('#2563eb');
      setNewRoomAvatarUrl('');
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

  const sendPulseGif = async (gifUrl: string) => {
    if (!activePulseRoom || !gifUrl || sendingPulse) return;
    setPulseStickerTrayOpen(false);
    setSendingPulse(true);
    setMessageError('');
    try {
      const res = await apiRequest<{ message: PulseRoomMessage }>(
        `/api/pulse-rooms/${activePulseRoom.id}/messages`,
        {
          method: 'POST',
          body: {
            body: pulseDraft.trim(),
            mediaUrl: gifUrl,
            mediaKind: 'image',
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
      const res = await apiRequest<{
        room: { title: string; description: string; themeColor: string; avatarUrl?: string };
      }>(`/api/pulse-rooms/${activePulseRoom.id}`, {
        method: 'PATCH',
        body: {
          title: editRoomTitle.trim(),
          description: editRoomDesc.trim(),
          themeColor: editRoomColor,
          avatarUrl: editRoomAvatarUrl,
        },
      });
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

  const togglePinPulseBroadcast = async (messageId: number | null) => {
    if (!activePulseRoom || !activePulseRoom.isCreator) return;
    try {
      const res = await apiRequest<{ pinnedMessageId: number | null }>(
        `/api/pulse-rooms/${activePulseRoom.id}/pin`,
        {
          method: 'POST',
          body: { messageId },
        }
      );
      setActivePulseRoom((prev) =>
        prev ? { ...prev, pinnedMessageId: res.pinnedMessageId } : prev
      );
      setPulseRooms((prev) =>
        prev.map((r) =>
          r.id === activePulseRoom.id ? { ...r, pinnedMessageId: res.pinnedMessageId } : r
        )
      );
    } catch (err) {
      setMessageError((err as Error).message || 'Could not update pinned broadcast.');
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

  const uploadAttachments = async (filesInput: File[]) => {
    if (!activePeer || !user) {
      setMessageError('Open a conversation before attaching media.');
      return;
    }
    const remaining = Math.max(0, MAX_ATTACHMENTS - attachments.length);
    if (remaining <= 0) {
      setMessageError(`You can select up to ${MAX_ATTACHMENTS} photos or videos at once.`);
      return;
    }
    const files = filesInput.slice(0, remaining);
    if (filesInput.length > remaining) {
      setMessageError(`Maximum ${MAX_ATTACHMENTS} files at once — selected the first ${remaining}.`);
    } else {
      setMessageError('');
    }
    setUploading(true);
    setUploadProgress(`0 / ${files.length}`);
    try {
      const uploadedItems: Array<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }> = [];
      let completed = 0;
      const batchSize = 4;
      for (let i = 0; i < files.length; i += batchSize) {
        const slice = files.slice(i, i + batchSize);
        const results = await Promise.all(
          slice.map(async (file) => {
            const formData = new FormData();
            formData.append('media', file);
            const res = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
              '/api/messages/upload',
              { method: 'POST', body: formData }
            );
            completed += 1;
            setUploadProgress(`${completed} / ${files.length}`);
            return { mediaUrl: res.mediaUrl, mediaKind: res.mediaKind };
          })
        );
        uploadedItems.push(...results);
      }
      setAttachments((prev) => [...prev, ...uploadedItems].slice(0, MAX_ATTACHMENTS));
    } catch (err) {
      setMessageError((err as Error).message);
    } finally {
      setUploading(false);
      setUploadProgress('');
    }
  };

  const uploadChatWallpaper = async (file: File) => {
    if (!activePeer) return;
    setChatBgUploading(true);
    setMessageError('');
    try {
      const formData = new FormData();
      formData.append('media', file);
      const uploaded = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
        '/api/messages/upload',
        { method: 'POST', body: formData }
      );
      if (uploaded.mediaKind !== 'image') {
        setMessageError('Please choose a photo for your chat wallpaper.');
        return;
      }
      await apiRequest(`/api/messages/thread/${activePeer.id}/prefs`, {
        method: 'PATCH',
        body: { customBgUrl: uploaded.mediaUrl },
      });
      setChatBgUrl(uploaded.mediaUrl);
      showInboxToast('Chat theme photo updated');
    } catch (err) {
      setMessageError((err as Error).message || 'Could not update chat photo.');
    } finally {
      setChatBgUploading(false);
    }
  };

  const removeChatWallpaper = async () => {
    if (!activePeer) return;
    try {
      await apiRequest(`/api/messages/thread/${activePeer.id}/prefs`, {
        method: 'PATCH',
        body: { customBgUrl: '' },
      });
      setChatBgUrl('');
      showInboxToast('Chat photo removed');
    } catch (err) {
      setMessageError((err as Error).message || 'Could not remove chat photo.');
    }
  };

  const saveChatThemePreset = (id: ChatThemeId) => {
    setChatTheme(id);
    try {
      window.localStorage.setItem('nanogram.chatTheme', id);
    } catch {
      // ignore storage errors
    }
    if (activePeer) {
      void apiRequest(`/api/messages/thread/${activePeer.id}/prefs`, {
        method: 'PATCH',
        body: { themeId: id },
      }).catch(() => {});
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

    const wavRecorder = wavRecorderRef.current;
    if (wavRecorder) {
      wavRecorderRef.current = null;
      const activeStream = streamRef.current;
      streamRef.current = null;
      setRecording(false);
      setRecordingSec(0);
      if (!shouldSend) {
        wavRecorder.cancel();
        activeStream?.getTracks().forEach((track) => track.stop());
        return;
      }
      void wavRecorder
        .stop()
        .then((wavBlob) => {
          activeStream?.getTracks().forEach((track) => track.stop());
          // Minimum valid WAV (header 44 bytes + ~0.25s at 16kHz 16-bit mono ≈ 8KB)
          if (wavBlob.size < 4000) {
            setMessageError('Recording was too short. Speak for at least 1 second and tap Send.');
            return;
          }
          const voiceFile = new File([wavBlob], `voice-message-${Date.now()}.wav`, {
            type: 'audio/wav',
          });
          void uploadAndSendVoiceNote(voiceFile);
        })
        .catch(() => {
          activeStream?.getTracks().forEach((track) => track.stop());
          setMessageError('Could not finish recording voice note. Please try again.');
        });
      return;
    }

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
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessageError('Voice recording is not supported by this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;

      // Primary: universal 16kHz mono PCM WAV recorder (exact duration & plays everywhere)
      const wavHandle = startWavRecorder(stream);
      if (wavHandle) {
        wavRecorderRef.current = wavHandle;
        recordShouldSendRef.current = true;
        setRecording(true);
        setRecordingSec(0);
        clearRecordTimer();
        recordTimerRef.current = window.setInterval(() => {
          setRecordingSec((s) => s + 1);
        }, 1000);
        setMessageError('');
        return;
      }

      if (typeof MediaRecorder === 'undefined') {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setMessageError('Voice recording is not supported by this browser.');
        return;
      }

      // Fallback: prefer MP4/AAC over WebM Opus for better mobile WebView playback
      const candidateTypes = [
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/webm;codecs=opus',
        'audio/webm',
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

        const baseMime = (recorder.mimeType || supportedMime || 'audio/mp4').split(';', 1)[0].trim().toLowerCase();
        const safeMime = baseMime.startsWith('audio/') ? baseMime : 'audio/mp4';
        const blob = new Blob(chunks, { type: safeMime });
        if (blob.size < 256) {
          setMessageError('Recording was too short. Speak for at least 1 second and tap Send.');
          return;
        }
        const extension = safeMime.includes('mp4') || safeMime.includes('m4a')
          ? 'm4a'
          : safeMime.includes('ogg')
            ? 'ogg'
            : safeMime.includes('wav')
              ? 'wav'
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

  const openSharedChronicle = async (shared: NonNullable<DirectMessage['sharedChronicle']>) => {
    if (shared.expired) {
      showInboxToast('This Chronicle has expired');
      return;
    }
    try {
      const res = await apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles');
      const liveGroups = res.groups || [];
      for (let gIdx = 0; gIdx < liveGroups.length; gIdx++) {
        const iIdx = liveGroups[gIdx].items.findIndex((item) => item.id === shared.id);
        if (iIdx >= 0) {
          setChronicles(liveGroups);
          setActiveChronicleItemIdx(iIdx);
          setActiveChronicleIdx(gIdx);
          return;
        }
      }
      // Fallback: open single-item viewer directly from the shared snapshot
      const singleGroup: ChronicleGroup = {
        user: {
          id: 0,
          username: shared.authorUsername,
          displayName: shared.authorDisplayName,
          avatarUrl: shared.authorAvatarUrl,
          hasBadge: false,
        },
        items: [
          {
            id: shared.id,
            caption: shared.caption || '',
            mediaUrl: shared.mediaUrl,
            mediaKind: shared.mediaKind,
            expiresAt: Date.now() + 3_600_000,
            createdAt: Date.now(),
            hasViewed: false,
          },
        ],
      };
      const merged = [singleGroup, ...liveGroups];
      setChronicles(merged);
      setActiveChronicleItemIdx(0);
      setActiveChronicleIdx(0);
    } catch {
      showInboxToast('Could not load Chronicle');
    }
  };

  useEffect(() => () => {
    clearRecordTimer();
    if (wavRecorderRef.current) {
      wavRecorderRef.current.cancel();
      wavRecorderRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
    if (inboxToastTimerRef.current !== null) window.clearTimeout(inboxToastTimerRef.current);
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    if (recorderRef.current?.state === 'recording') {
      recordShouldSendRef.current = false;
      recorderRef.current.stop();
    }
  }, []);

  const lastOutgoingMessageId = [...messages].reverse().find((message) => message.fromSelf)?.id;
  const isConvUnread = (conv: ConversationItem) => conv.unreadCount > 0 || Boolean(conv.isMarkedUnread);
  const totalUnreadMessages = conversations.reduce(
    (sum, conv) => sum + (conv.unreadCount > 0 ? conv.unreadCount : conv.isMarkedUnread ? 1 : 0),
    0
  );
  const pinnedCount = conversations.filter((conv) => Boolean(conv.isPinned || pinnedDmIds.includes(conv.peer.id))).length;
  const availableLabels = Array.from(
    new Set(
      conversations
        .map((conv) => (conv.label || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 8);
  const totalUnreadGroups = groups.reduce((sum, g) => sum + (g.muted ? 0 : g.unreadCount || 0), 0);
  const baseConversations = conversations.filter((conv) => {
    if (inboxFilter === 'unread' && !isConvUnread(conv)) return false;
    if (inboxFilter === 'pinned' && !Boolean(conv.isPinned || pinnedDmIds.includes(conv.peer.id))) return false;
    if (activeLabelFilter && (conv.label || '').trim().toLowerCase() !== activeLabelFilter.toLowerCase()) return false;
    return true;
  });
  const visibleConversations = [...baseConversations].sort((a, b) => {
    const aPinned = Boolean(a.isPinned || pinnedDmIds.includes(a.peer.id));
    const bPinned = Boolean(b.isPinned || pinnedDmIds.includes(b.peer.id));
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    return b.lastMessage.createdAt - a.lastMessage.createdAt;
  });
  const activeActionSheetConversation =
    actionSheetPeerId !== null
      ? conversations.find((c) => c.peer.id === actionSheetPeerId) ?? null
      : null;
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
                              {room.avatarUrl ? (
                                <img
                                  src={room.avatarUrl}
                                  alt={room.title}
                                  className="w-11 h-11 rounded-2xl object-cover border ng-border shrink-0 shadow-sm"
                                />
                              ) : (
                                <div
                                  className="w-11 h-11 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-sm"
                                  style={{ backgroundColor: room.themeColor || '#2563eb' }}
                                >
                                  <Radio className="w-5 h-5" />
                                </div>
                              )}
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

            {/* Messages / All / Unread / Pinned Section Header */}
            <div className="px-4 pt-2 pb-2 flex items-center justify-between gap-2">
              <h1 className="text-[16px] font-bold tracking-tight inline-flex items-center gap-2 shrink-0">
                <span>
                  {searchQuery.trim()
                    ? 'People'
                    : inboxFilter === 'unread'
                      ? 'Unread'
                      : inboxFilter === 'pinned'
                        ? 'Pinned'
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
                <div className="flex items-center gap-3 text-[13px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setInboxFilter('all')}
                    className="transition-opacity hover:opacity-90"
                    style={{
                      color: inboxFilter === 'all' ? 'var(--ng-brand-blue)' : 'var(--ng-muted)',
                    }}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setInboxFilter('unread')}
                    className="transition-opacity hover:opacity-90"
                    style={{
                      color: inboxFilter === 'unread' ? 'var(--ng-brand-blue)' : 'var(--ng-muted)',
                    }}
                  >
                    {totalUnreadMessages > 0 ? `Unread (${totalUnreadMessages})` : 'Unread'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setInboxFilter('pinned')}
                    className="transition-opacity hover:opacity-90"
                    style={{
                      color: inboxFilter === 'pinned' ? 'var(--ng-brand-blue)' : 'var(--ng-muted)',
                    }}
                  >
                    {pinnedCount > 0 ? `Pinned (${pinnedCount})` : 'Pinned'}
                  </button>
                </div>
              )}
            </div>

            {!searchQuery.trim() && availableLabels.length > 0 && (
              <div className="px-4 pb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveLabelFilter('')}
                  className="px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 transition-colors"
                  style={{
                    backgroundColor: !activeLabelFilter ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                    borderColor: !activeLabelFilter ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    color: !activeLabelFilter ? '#ffffff' : 'var(--ng-muted)',
                  }}
                >
                  All labels
                </button>
                {availableLabels.map((lbl) => {
                  const active = activeLabelFilter.toLowerCase() === lbl.toLowerCase();
                  return (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => setActiveLabelFilter(active ? '' : lbl)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                        borderColor: active ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                        color: active ? '#ffffff' : 'var(--ng-text)',
                      }}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
            )}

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
                    {activeLabelFilter
                      ? `No chats labeled "${activeLabelFilter}"`
                      : inboxFilter === 'unread'
                        ? 'All caught up'
                        : inboxFilter === 'pinned'
                          ? 'No pinned chats yet'
                          : 'No conversations yet'}
                  </p>
                  <p className="text-xs ng-muted max-w-[240px] mx-auto">
                    {activeLabelFilter
                      ? 'Long-press any conversation to add this label or switch back to All labels.'
                      : inboxFilter === 'unread'
                        ? 'You have no unread messages right now.'
                        : inboxFilter === 'pinned'
                          ? 'Long-press any conversation and tap Pin to keep it at the top.'
                          : 'Search above to start a direct chat or share a post.'}
                  </p>
                </div>
              ) : (
                visibleConversations.map((conv) => {
                  const selected = activePeer?.id === conv.peer.id;
                  const isUnread = isConvUnread(conv);
                  const isPinned = Boolean(conv.isPinned || pinnedDmIds.includes(conv.peer.id));
                  const isReminderDue = Boolean(conv.reminderAt && conv.reminderAt <= Date.now());
                  const isBotPeer = ['nano_ai', 'nanobot', 'nanogram_official'].includes(conv.peer.username.toLowerCase());
                  const relTime = formatRelativeTime(conv.lastMessage.createdAt);
                  const seenRel = conv.lastMessage.readAt
                    ? formatRelativeTime(conv.lastMessage.readAt)
                    : '';
                  const subtitle = conv.peer.isTyping
                    ? 'Typing…'
                    : conv.lastMessage.fromSelf
                      ? conv.lastMessage.readAt
                        ? seenRel === 'just now'
                          ? 'Seen'
                          : `Seen ${seenRel} ago`
                        : relTime === 'just now' || relTime === 'now'
                          ? 'Sent just now'
                          : `Sent ${relTime} ago`
                      : relTime === 'just now'
                        ? `${conv.lastMessage.body || 'Sent an attachment'} · just now`
                        : `${conv.lastMessage.body || 'Sent an attachment'} · ${relTime}`;

                  const clearLongPress = () => {
                    if (longPressTimerRef.current !== null) {
                      window.clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                    longPressOriginRef.current = null;
                  };

                  return (
                    <div
                      key={conv.peer.id}
                      role="button"
                      tabIndex={0}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        clearLongPress();
                        setActionSheetPeerId(conv.peer.id);
                      }}
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        clearLongPress();
                        longPressTriggeredRef.current = false;
                        longPressOriginRef.current = { x: e.clientX, y: e.clientY };
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressTriggeredRef.current = true;
                          longPressTimerRef.current = null;
                          try {
                            navigator.vibrate?.(15);
                          } catch {
                            // ignore unsupported vibrate
                          }
                          setActionSheetPeerId(conv.peer.id);
                        }, 450);
                      }}
                      onPointerMove={(e) => {
                        const origin = longPressOriginRef.current;
                        if (!origin) return;
                        if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) {
                          clearLongPress();
                        }
                      }}
                      onPointerUp={clearLongPress}
                      onPointerCancel={clearLongPress}
                      onPointerLeave={clearLongPress}
                      onClick={() => {
                        if (longPressTriggeredRef.current) {
                          longPressTriggeredRef.current = false;
                          return;
                        }
                        void openThread(conv.peer.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void openThread(conv.peer.id);
                        }
                      }}
                      className="group w-full px-4 py-2.5 flex items-center gap-3.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/[0.04] cursor-pointer select-none"
                      style={{
                        backgroundColor: selected ? 'var(--ng-accent-soft)' : 'transparent',
                        WebkitTouchCallout: 'none',
                      }}
                    >
                      <div
                        className="relative shrink-0"
                        onClick={(e) => {
                          if (longPressTriggeredRef.current) {
                            e.stopPropagation();
                            longPressTriggeredRef.current = false;
                            return;
                          }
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
                          {conv.label && (
                            <span className="px-1.5 py-[1px] rounded text-[10px] font-semibold bg-white/10 text-[#93c5fd] shrink-0 max-w-[84px] truncate">
                              {conv.label}
                            </span>
                          )}
                          <span className="ml-auto inline-flex items-center gap-1.5 shrink-0">
                            {conv.reminderAt && (
                              <Clock
                                className={`w-3.5 h-3.5 ${isReminderDue ? 'text-amber-400' : 'ng-muted'}`}
                                aria-label="Reminder set"
                              />
                            )}
                            {conv.muteMessages && (
                              <BellOff className="w-3.5 h-3.5 ng-muted" aria-label="Messages muted" />
                            )}
                            {conv.muteCalls && (
                              <PhoneOff className="w-3.5 h-3.5 ng-muted" aria-label="Calls muted" />
                            )}
                            {isPinned && (
                              <Pin className="w-3.5 h-3.5 ng-muted rotate-45" aria-label="Pinned chat" />
                            )}
                          </span>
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
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isUnread && (
                          <span
                            aria-label={`${conv.unreadCount || 1} unread messages`}
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                          />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActionSheetPeerId(conv.peer.id);
                          }}
                          aria-label={`More options for ${conv.peer.displayName}`}
                          className="hidden md:inline-flex opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full items-center justify-center ng-muted hover:bg-white/10 transition-opacity"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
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
                      isBot={isNanoBotActive || activePeer.username.toLowerCase() === 'nanogram_official'}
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
                        const isAlwaysOnlinePeer =
                          isNanoBotActive || activePeer.username.toLowerCase() === 'nanogram_official';
                        const statusText = formatPresenceStatus(
                          peerOnline,
                          activePeer.lastActiveAt,
                          isAlwaysOnlinePeer
                        );
                        if (!statusText) {
                          return <span className="truncate">@{activePeer.username}</span>;
                        }
                        return (
                          <span className="inline-flex items-center gap-1.5 truncate">
                            {(peerOnline || isAlwaysOnlinePeer) && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                            )}
                            <span className={peerOnline || isAlwaysOnlinePeer ? 'text-emerald-400 font-medium truncate' : 'truncate'}>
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
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={toggleAiSpeedMode}
                        title={
                          aiSpeedMode === 'fast'
                            ? 'Fast mode (instant replies) — tap for Deep mode'
                            : 'Deep mode (detailed Gemini + Search) — tap for Fast mode'
                        }
                        aria-label={`Nano AI mode: ${aiSpeedMode}`}
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border inline-flex items-center justify-center gap-1 transition-colors ${
                          aiSpeedMode === 'fast'
                            ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                            : 'ng-border ng-surface-alt'
                        }`}
                      >
                        {aiSpeedMode === 'fast' ? (
                          <Zap className="w-3.5 h-3.5 fill-amber-300 text-amber-300 shrink-0" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                        )}
                        <span>{aiSpeedMode === 'fast' ? 'Fast' : 'Deep'}</span>
                      </button>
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
                    </div>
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
                style={
                  chatBgUrl
                    ? {
                        backgroundImage: `linear-gradient(rgba(8,10,14,0.48), rgba(8,10,14,0.58)), url("${chatBgUrl}")`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }
                    : undefined
                }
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
                          Self-aware Nanogram AI · Powered by Gemini &amp; Google Search. Ask me anything!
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
                            onClick={() => void sendQuickPrompt(starter)}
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
                          {(() => {
                            const hasStandaloneMedia = Boolean(
                              !msg.isUnsent &&
                              !msg.viewOnce &&
                              ((msg.mediaUrl && (msg.mediaKind === 'image' || msg.mediaKind === 'video')) ||
                                msg.sharedChronicle)
                            );
                            const bubbleStyle =
                              msg.fromSelf && !msg.isUnsent && !hasStandaloneMedia
                                ? { background: activeTheme.bubble }
                                : undefined;

                            return (
                              <div
                                onDoubleClick={() => {
                                  if (msg.isUnsent) return;
                                  setHeartPopId(msg.id);
                                  window.setTimeout(() => setHeartPopId((cur) => (cur === msg.id ? null : cur)), 650);
                                  void toggleReaction(msg.id, '❤️');
                                }}
                                style={bubbleStyle}
                                className={
                                  hasStandaloneMedia
                                    ? `relative max-w-[78vw] sm:max-w-[60%] flex flex-col gap-1.5 select-text cursor-pointer ${
                                        msg.fromSelf ? 'items-end' : 'items-start'
                                      }`
                                    : `relative max-w-[76vw] sm:max-w-[60%] rounded-[22px] overflow-hidden select-text cursor-pointer transition-transform active:scale-[0.99] ${
                                        msg.fromSelf
                                          ? 'text-white shadow-md'
                                          : 'ng-surface-alt border ng-border'
                                      }`
                                }
                              >
                                {heartPopId === msg.id && (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[20px] bg-black/15 text-4xl animate-ping"
                                  >
                                    ❤️
                                  </span>
                                )}
                                {msg.isForwarded && !msg.isUnsent && (
                                  <div
                                    className={`inline-flex items-center gap-1 text-[10px] font-semibold opacity-75 ${
                                      hasStandaloneMedia ? 'px-1' : 'px-3.5 pt-2'
                                    }`}
                                  >
                                    <Forward className="w-3 h-3" />
                                    <span>Forwarded</span>
                                  </div>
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
                                            <div className="px-4 py-4 rounded-[20px] ng-surface-alt border ng-border flex items-center gap-2 text-xs opacity-80 min-w-[180px]">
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
                                              className="relative group block rounded-[20px] overflow-hidden shadow-md border border-white/10 focus:outline-none leading-none"
                                            >
                                              <img
                                                src={msg.mediaUrl}
                                                alt="Shared photo"
                                                referrerPolicy="no-referrer"
                                                onError={() =>
                                                  setBrokenMediaIds((prev) => ({ ...prev, [msg.id]: true }))
                                                }
                                                className="block max-h-80 w-auto max-w-[76vw] sm:max-w-[320px] object-cover"
                                              />
                                              <span className="absolute bottom-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                                <Maximize2 className="w-3.5 h-3.5" />
                                              </span>
                                            </button>
                                          )
                                        )}
                                        {msg.mediaUrl && msg.mediaKind === 'video' && (
                                          <div
                                            className="relative rounded-[20px] overflow-hidden shadow-md border border-white/10 bg-black leading-none"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <video
                                              src={msg.mediaUrl}
                                              controls
                                              playsInline
                                              className="block max-h-80 w-auto max-w-[76vw] sm:max-w-[320px]"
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
                                    {msg.sharedChronicle && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void openSharedChronicle(msg.sharedChronicle!);
                                        }}
                                        className="group relative block w-[190px] aspect-[9/16] rounded-[18px] overflow-hidden bg-zinc-900 border border-white/15 text-left shadow-lg"
                                      >
                                        {msg.sharedChronicle.expired ? (
                                          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center gap-2 bg-zinc-900 text-white/70">
                                            <Clock className="w-6 h-6 opacity-70" />
                                            <span className="text-xs font-semibold">Chronicle expired</span>
                                            <span className="text-[10px] opacity-60">@{msg.sharedChronicle.authorUsername}</span>
                                          </div>
                                        ) : (
                                          <>
                                            <MediaFrame
                                              src={msg.sharedChronicle.mediaUrl}
                                              kind={msg.sharedChronicle.mediaKind}
                                              alt={msg.sharedChronicle.caption || 'Shared Chronicle'}
                                              controls={false}
                                              muted
                                              autoPlay={false}
                                            />
                                            <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75 pointer-events-none" />
                                            <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center gap-2">
                                              <Avatar
                                                src={msg.sharedChronicle.authorAvatarUrl}
                                                name={msg.sharedChronicle.authorDisplayName}
                                                size="xs"
                                                ring
                                                ringColor="green"
                                              />
                                              <div className="min-w-0">
                                                <div className="text-[11px] font-bold text-white truncate drop-shadow">
                                                  @{msg.sharedChronicle.authorUsername}
                                                </div>
                                                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-white/80">
                                                  Chronicle
                                                </div>
                                              </div>
                                            </div>
                                            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-end justify-between gap-2">
                                              <span className="text-[11px] text-white/95 line-clamp-2 leading-tight drop-shadow">
                                                {msg.sharedChronicle.caption || 'Tap to view Chronicle'}
                                              </span>
                                            </div>
                                          </>
                                        )}
                                      </button>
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
                                    {msg.body && (() => {
                                      const linkParts = msg.body.split(/(https?:\/\/[^\s)]+)/gi);
                                      const formattedBody: ReactNode = linkParts.map((part, i) => {
                                        if (/^https?:\/\//i.test(part)) {
                                          return (
                                            <a
                                              key={`${msg.id}-url-${i}`}
                                              href={part}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              onClick={(e) => e.stopPropagation()}
                                              className={`underline underline-offset-2 break-all ${
                                                msg.fromSelf ? 'text-white/95 hover:text-white' : 'text-[#5b9bff] hover:opacity-80'
                                              }`}
                                            >
                                              {part}
                                            </a>
                                          );
                                        }
                                        return part;
                                      });

                                      const isWhisperMsg = Boolean((msg as DirectMessage & { isWhisper?: boolean }).isWhisper);
                                      if (isWhisperMsg) {
                                        const vanished = Boolean(vanishedWhisperIds[msg.id]);
                                        const expiresAt = whisperExpiresMap[msg.id];
                                        const remainingSec = expiresAt ? Math.max(0, Math.ceil((expiresAt - whisperTickNow) / 1000)) : null;
                                        const isPeeking = peekingWhisperId === msg.id && !vanished;
                                        const startPeek = () => {
                                          if (vanished) return;
                                          setPeekingWhisperId(msg.id);
                                          setWhisperTickNow(Date.now());
                                          if (!whisperExpiresMap[msg.id] && !msg.fromSelf) {
                                            void apiRequest<{ expiresAt: number }>(`/api/dm/whisper/${msg.id}/opened`, { method: 'POST' })
                                              .then((res) => {
                                                const exp = res.expiresAt || Date.now() + 5000;
                                                setWhisperExpiresMap((prev) => ({ ...prev, [msg.id]: exp }));
                                                const tickId = window.setInterval(() => setWhisperTickNow(Date.now()), 250);
                                                window.setTimeout(() => {
                                                  window.clearInterval(tickId);
                                                  setVanishedWhisperIds((prev) => ({ ...prev, [msg.id]: true }));
                                                  setPeekingWhisperId((curr) => (curr === msg.id ? null : curr));
                                                }, Math.max(250, exp - Date.now()));
                                              })
                                              .catch(() => {
                                                setVanishedWhisperIds((prev) => ({ ...prev, [msg.id]: true }));
                                              });
                                          }
                                        };
                                        const stopPeek = () => setPeekingWhisperId((curr) => (curr === msg.id ? null : curr));
                                        if (vanished) {
                                          return (
                                            <div className="px-4 py-2 text-xs italic text-white/60 flex items-center gap-1.5 select-none">
                                              <EyeOff className="w-3.5 h-3.5" />
                                              <span>Whisper vanished</span>
                                            </div>
                                          );
                                        }
                                        return (
                                          <div
                                            onMouseDown={startPeek}
                                            onMouseUp={stopPeek}
                                            onMouseLeave={stopPeek}
                                            onTouchStart={startPeek}
                                            onTouchEnd={stopPeek}
                                            onContextMenu={(e) => e.preventDefault()}
                                            className="px-4 py-2.5 select-none cursor-pointer rounded-[18px] border border-[#00D4FF]/45"
                                            style={{
                                              backgroundColor: 'rgba(11, 13, 30, 0.72)',
                                              boxShadow: isPeeking ? '0 0 18px rgba(0,212,255,0.45)' : '0 0 10px rgba(0,212,255,0.18)',
                                            }}
                                          >
                                            <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] mb-1">
                                              <span className="inline-flex items-center gap-1">
                                                <EyeOff className="w-3 h-3" />
                                                {isPeeking ? 'Peeking…' : 'Hold to Peek • Whisper'}
                                              </span>
                                              {remainingSec !== null && <span>{remainingSec}s</span>}
                                            </div>
                                            <p
                                              className="text-[14.5px] leading-snug whitespace-pre-wrap break-words transition-all duration-150"
                                              style={{ filter: isPeeking || msg.fromSelf ? 'none' : 'blur(8px)' }}
                                            >
                                              {formattedBody}
                                            </p>
                                          </div>
                                        );
                                      }

                                      return hasStandaloneMedia ? (
                                        <p
                                          style={msg.fromSelf ? { background: activeTheme.bubble } : undefined}
                                          className={`px-4 py-2 text-[14.5px] leading-snug whitespace-pre-wrap break-words rounded-[18px] shadow-md max-w-full ${
                                            msg.fromSelf ? 'text-white' : 'ng-surface-alt border ng-border'
                                          }`}
                                        >
                                          {formattedBody}
                                        </p>
                                      ) : (
                                        <p className="px-4 py-2.5 text-[14.5px] leading-snug whitespace-pre-wrap break-words">
                                          {formattedBody}
                                        </p>
                                      );
                                    })()}
                                  </>
                                )}
                              </div>
                            );
                          })()}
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
                                  setAttachments([]);
                                  setReplyTarget(msg);
                                }}
                                aria-label="Reply to message"
                                className="text-[10px] ng-muted hover:opacity-70 flex items-center gap-1"
                              >
                                <Reply className="w-3 h-3" /> Reply
                              </button>
                              {!msg.viewOnce && (
                                <button
                                  type="button"
                                  onClick={() => setForwardTarget(msg)}
                                  aria-label="Forward message"
                                  className="text-[10px] ng-muted hover:opacity-70 flex items-center gap-1"
                                >
                                  <Forward className="w-3 h-3" /> Forward
                                </button>
                              )}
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
                                        setAttachments([]);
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
                      { label: 'First president of Kenya', prompt: 'Who was the first president of Kenya?' },
                      { label: 'Latest Kenya news', prompt: 'Latest Kenya news' },
                      { label: 'Today in history', prompt: 'Today in history' },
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
                        onClick={() => void sendQuickPrompt(chip.prompt)}
                        className="px-3 py-1 rounded-lg border ng-border ng-surface-alt text-[11px] font-medium whitespace-nowrap shrink-0 hover:opacity-85 transition-opacity"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                )}
                {messageError && <p className="text-xs" style={{ color: 'var(--ng-danger)' }}>{messageError}</p>}
                {(replyTarget || editingMessage || attachments.length > 0) && (
                  <div className="text-xs ng-muted bg-black/5 dark:bg-white/[0.04] px-3 py-2 rounded-2xl border ng-border space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 truncate font-medium">
                        {editingMessage
                          ? 'Editing message'
                          : replyTarget
                            ? `Replying to ${replyTarget.fromSelf ? 'yourself' : `@${activePeer.username}`}: ${replyTarget.body || 'attachment'}`
                            : attachments.length === 1 && attachments[0].mediaKind === 'audio'
                              ? 'Voice message ready'
                              : `${attachments.length} / ${MAX_ATTACHMENTS} selected`}
                      </span>
                      {attachments.length > 0 && attachments.every((a) => a.mediaKind === 'image' || a.mediaKind === 'video') && (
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
                          setAttachments([]);
                          setAttachmentViewOnce(false);
                        }}
                        aria-label="Cancel reply, edit, or attachments"
                        className="p-1"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {attachments.length > 0 && attachments.some((a) => a.mediaKind !== 'audio') && (
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                        {attachments.map((item, idx) => (
                          <div
                            key={`${item.mediaUrl}-${idx}`}
                            className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0 border ng-border bg-black/20"
                          >
                            {item.mediaKind === 'image' ? (
                              <img
                                src={item.mediaUrl}
                                alt={`Selected ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <video
                                src={item.mediaUrl}
                                muted
                                className="w-full h-full object-cover"
                              />
                            )}
                            <button
                              type="button"
                              aria-label={`Remove item ${idx + 1}`}
                              onClick={() =>
                                setAttachments((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        {attachments.length < MAX_ATTACHMENTS && (
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            aria-label="Add more photos or videos"
                            className="w-14 h-14 rounded-xl border border-dashed ng-border flex items-center justify-center shrink-0 hover:bg-white/5"
                          >
                            <Plus className="w-5 h-5" />
                          </button>
                        )}
                      </div>
                    )}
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
                      <div className="space-y-2">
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
                        <GiphyPickerSheet
                          onSelect={(gifUrl) => {
                            setStickerTrayOpen(false);
                            void sendGifAsMessage(gifUrl);
                          }}
                          onClose={() => setStickerTrayOpen(false)}
                        />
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
                                onClick={() => saveChatThemePreset(id)}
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
                        <div className="flex items-center gap-2 pt-1.5 border-t ng-border">
                          <input
                            ref={chatBgInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0];
                              if (file) void uploadChatWallpaper(file);
                              event.currentTarget.value = '';
                            }}
                          />
                          <button
                            type="button"
                            disabled={chatBgUploading}
                            onClick={() => chatBgInputRef.current?.click()}
                            className="flex-1 py-2 px-3 rounded-xl border ng-border text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-white/5 disabled:opacity-50"
                          >
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>
                              {chatBgUploading
                                ? 'Uploading wallpaper…'
                                : chatBgUrl
                                  ? 'Change chat photo'
                                  : 'Upload chat photo'}
                            </span>
                          </button>
                          {chatBgUrl && (
                            <button
                              type="button"
                              onClick={() => void removeChatWallpaper()}
                              className="py-2 px-3 rounded-xl border border-rose-500/40 text-rose-400 text-xs font-semibold hover:bg-rose-500/10"
                            >
                              Remove
                            </button>
                          )}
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
                          const files = Array.from(event.currentTarget.files || []);
                          if (files.length > 0) void uploadAttachments(files);
                          event.currentTarget.value = '';
                        }}
                      />
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept="image/*,video/*,audio/*"
                        className="hidden"
                        onChange={(event) => {
                          const files = Array.from(event.currentTarget.files || []);
                          if (files.length > 0) void uploadAttachments(files);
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
                        placeholder={
                          uploading
                            ? `Uploading media${uploadProgress ? ` (${uploadProgress})` : ''}…`
                            : editingMessage
                              ? 'Edit your message...'
                              : 'Message...'
                        }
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
                            onClick={() => setWhisperComposerOn((w) => !w)}
                            aria-label={whisperComposerOn ? 'Disable Whisper mode' : 'Enable Whisper mode'}
                            title={whisperComposerOn ? 'Whisper ON (vanishes 5s after peek)' : 'Send Whisper message'}
                            className="w-9 h-9 rounded-full flex items-center justify-center transition-all"
                            style={
                              whisperComposerOn
                                ? {
                                    backgroundColor: 'rgba(0,212,255,0.2)',
                                    color: '#00D4FF',
                                    boxShadow: '0 0 12px rgba(0,212,255,0.55)',
                                    border: '1px solid rgba(0,212,255,0.6)',
                                  }
                                : undefined
                            }
                          >
                            <EyeOff className="w-4 h-4" />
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
              <div className="px-3 sm:px-4 py-3 border-b ng-border flex items-center justify-between gap-2">
                {/* Left: Back button + Clickable Room Header */}
                <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActivePulseRoom(null);
                      setPulseSearchOpen(false);
                      setPulseSearchQuery('');
                      setPulseHeaderMenuOpen(false);
                      setPulseStickerTrayOpen(false);
                    }}
                    className="md:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl ng-muted hover:bg-white/10 shrink-0"
                    aria-label="Back to Pulse Rooms"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPulseMembers()}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left hover:opacity-90 transition-opacity"
                  >
                    {activePulseRoom.avatarUrl ? (
                      <img
                        src={activePulseRoom.avatarUrl}
                        alt={activePulseRoom.title}
                        className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl object-cover border ng-border shrink-0 shadow-sm"
                      />
                    ) : (
                      <div
                        className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-sm"
                        style={{ backgroundColor: activePulseRoom.themeColor || '#2563eb' }}
                      >
                        <Radio className="w-4 h-4 sm:w-5 sm:h-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-sm font-semibold min-w-0">
                        <span className="truncate">{activePulseRoom.title}</span>
                        {activePulseRoom.creator.hasBadge && <VerifiedBadge size="xs" />}
                      </div>
                      <div className="text-xs ng-muted truncate">
                        {activePulseRoom.membersCount} member{activePulseRoom.membersCount === 1 ? '' : 's'}
                        {activePulseRoom.isCreator
                          ? ' · Host'
                          : activePulseRoom.isMember
                            ? ' · Joined'
                            : ` · @${activePulseRoom.creator.username}`}
                      </div>
                    </div>
                  </button>
                </div>

                {/* Right: Actions matching group style with More options dropdown */}
                <div className="flex items-center gap-1 shrink-0 relative">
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

                  {!activePulseRoom.isCreator && (
                    <button
                      type="button"
                      onClick={() => void toggleJoinPulseRoom(activePulseRoom)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors ${
                        activePulseRoom.isMember ? 'border ng-border ng-surface-alt hover:bg-white/10' : 'ng-btn-primary'
                      }`}
                    >
                      {activePulseRoom.isMember ? 'Joined' : 'Join'}
                    </button>
                  )}

                  {/* More options menu button */}
                  <button
                    type="button"
                    onClick={() => setPulseHeaderMenuOpen((v) => !v)}
                    aria-label="Room options"
                    title="More room options"
                    className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 ng-muted"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>

                  {/* More options dropdown menu */}
                  {pulseHeaderMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setPulseHeaderMenuOpen(false)}
                      />
                      <div
                        className="absolute right-0 top-11 z-50 w-56 rounded-2xl border p-1.5 shadow-2xl space-y-0.5 text-sm"
                        style={{
                          backgroundColor: 'var(--ng-surface)',
                          borderColor: 'var(--ng-border)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPulseHeaderMenuOpen(false);
                            void openPulseMembers();
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-white/10 text-left"
                        >
                          <Users className="w-4 h-4 ng-muted" />
                          <span>Subscribers & Info</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPulseHeaderMenuOpen(false);
                            const url = buildPublicUrl(`/messages?room=${activePulseRoom.id}`);
                            void navigator.clipboard.writeText(url);
                            setCopiedRoomLink(true);
                            window.setTimeout(() => setCopiedRoomLink(false), 1800);
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-white/10 text-left"
                        >
                          {copiedRoomLink ? <Check className="w-4 h-4 text-emerald-500" /> : <Share2 className="w-4 h-4 ng-muted" />}
                          <span>{copiedRoomLink ? 'Invite Link Copied!' : 'Share Invite Link'}</span>
                        </button>

                        {activePulseRoom.isCreator ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setPulseHeaderMenuOpen(false);
                                setEditRoomTitle(activePulseRoom.title);
                                setEditRoomDesc(activePulseRoom.description);
                                setEditRoomColor(activePulseRoom.themeColor || '#2563eb');
                                setEditRoomAvatarUrl(activePulseRoom.avatarUrl || '');
                                setEditRoomOpen(true);
                              }}
                              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-white/10 text-left"
                            >
                              <Pencil className="w-4 h-4 ng-muted" />
                              <span>Edit Pulse Room</span>
                            </button>
                            <div className="my-1 border-t ng-border" />
                            <button
                              type="button"
                              onClick={() => {
                                setPulseHeaderMenuOpen(false);
                                void deletePulseRoom();
                              }}
                              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-rose-500/15 text-rose-400 text-left"
                            >
                              <Trash2 className="w-4 h-4 text-rose-400" />
                              <span>{confirmDeleteRoom ? 'Confirm Delete Room' : 'Delete Pulse Room'}</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setPulseHeaderMenuOpen(false);
                              void toggleJoinPulseRoom(activePulseRoom);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-white/10 text-left"
                          >
                            <Radio className="w-4 h-4 ng-muted" />
                            <span>{activePulseRoom.isMember ? 'Leave Pulse Room' : 'Join Pulse Room'}</span>
                          </button>
                        )}
                      </div>
                    </>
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

              {(() => {
                const pinned = activePulseRoom.pinnedMessageId
                  ? pulseMessages.find((m) => m.id === activePulseRoom.pinnedMessageId)
                  : undefined;
                if (!pinned) return null;
                return (
                  <div className="px-4 py-2 border-b ng-border ng-surface-alt flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        pulseMsgRefs.current[pinned.id]?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'center',
                        })
                      }
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      <Pin className="w-3.5 h-3.5 shrink-0 text-[#5b9bff]" />
                      <div className="min-w-0 truncate">
                        <span className="font-semibold">Pinned · </span>
                        <span className="ng-muted truncate">
                          {pinned.body || (pinned.mediaKind === 'video' ? 'Pinned video' : 'Pinned media')}
                        </span>
                      </div>
                    </button>
                    {activePulseRoom.isCreator && (
                      <button
                        type="button"
                        onClick={() => void togglePinPulseBroadcast(null)}
                        className="text-[11px] font-semibold ng-muted hover:opacity-80 shrink-0 px-2 py-0.5"
                      >
                        Unpin
                      </button>
                    )}
                  </div>
                );
              })()}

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
                                ? 'Send your first text, photo, video, GIF, or sticker update below to notify subscribers.'
                                : 'Check back soon for live updates from the creator.'}
                          </p>
                        </div>
                      );
                    }
                    return visibleBroadcasts.map((pm) => {
                      const isPinned = activePulseRoom.pinnedMessageId === pm.id;
                      return (
                      <div
                        key={pm.id}
                        ref={(el) => {
                          pulseMsgRefs.current[pm.id] = el;
                        }}
                        className={`rounded-2xl border p-3.5 space-y-2.5 max-w-xl ${
                          isPinned
                            ? 'border-[#5b9bff]/55 bg-[#5b9bff]/[0.07]'
                            : 'ng-border ng-surface-alt'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar src={pm.author.avatarUrl} name={pm.author.displayName} size="xs" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1 text-xs font-semibold">
                                <span className="truncate">{pm.author.displayName}</span>
                                {pm.author.hasBadge && <VerifiedBadge size="xs" />}
                                {isPinned && <Pin className="w-3 h-3 text-[#5b9bff] shrink-0" />}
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
                                onClick={() => void togglePinPulseBroadcast(isPinned ? null : pm.id)}
                                aria-label={isPinned ? 'Unpin broadcast' : 'Pin broadcast'}
                                title={isPinned ? 'Unpin broadcast' : 'Pin broadcast to top'}
                                className={`p-1.5 rounded-lg hover:bg-white/10 ${
                                  isPinned ? 'text-[#5b9bff]' : 'ng-muted'
                                }`}
                              >
                                <Pin className="w-3.5 h-3.5" />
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
                          <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                            {pm.body.split(/(https?:\/\/[^\s]+|\/(?:post|profile|insights|messages)\/[^\s]*)/g).map((part, idx) => {
                              if (/^https?:\/\//i.test(part)) {
                                return (
                                  <a
                                    key={idx}
                                    href={part}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-sky-400 underline break-all hover:text-sky-300"
                                  >
                                    {part}
                                  </a>
                                );
                              }
                              if (/^\/(?:post|profile|insights|messages)\//.test(part)) {
                                return (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => onNavigate(part)}
                                    className="text-sky-400 underline break-all hover:text-sky-300"
                                  >
                                    {part}
                                  </button>
                                );
                              }
                              return part;
                            })}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {['❤️', '🔥', '😂', '👏', '🙌', '🎉', '😮'].map((emoji) => {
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
                      );
                    });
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
                    {pulseStickerTrayOpen && (
                      <div className="rounded-2xl ng-surface-alt border ng-border p-2 space-y-2">
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-1 py-1">
                          {QUICK_STICKERS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                setPulseDraft((d) => `${d}${emoji}`);
                                setPulseStickerTrayOpen(false);
                              }}
                              className="w-9 h-9 rounded-full hover:bg-white/10 text-xl flex items-center justify-center shrink-0"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                        <GiphyPickerSheet
                          onSelect={(gifUrl) => {
                            void sendPulseGif(gifUrl);
                          }}
                          onClose={() => setPulseStickerTrayOpen(false)}
                        />
                      </div>
                    )}
                    <form
                      onSubmit={(e) => void sendPulseBroadcast(e)}
                      className="flex items-center gap-1.5 pl-1.5 pr-1.5 py-1.5 rounded-full border ng-border ng-surface-alt min-h-[48px]"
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
                      <button
                        type="button"
                        onClick={() => setPulseStickerTrayOpen((v) => !v)}
                        aria-label="Add sticker or GIF"
                        title="Stickers and GIFs"
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                          pulseStickerTrayOpen ? 'bg-white/20 text-white' : 'hover:bg-white/10'
                        }`}
                      >
                        <Smile className="w-5 h-5" />
                      </button>
                      <input
                        type="text"
                        value={pulseDraft}
                        onChange={(e) => setPulseDraft(e.target.value)}
                        placeholder={pulseUploading ? 'Uploading media…' : 'Broadcast to Pulse Room…'}
                        maxLength={600}
                        className="flex-1 min-w-0 bg-transparent text-sm outline-none"
                        style={{ color: 'var(--ng-text)' }}
                      />
                      <button
                        type="submit"
                        disabled={(!pulseDraft.trim() && !pulseAttachment) || sendingPulse || pulseUploading}
                        aria-label="Send broadcast"
                        className="h-9 w-9 sm:w-auto sm:px-4 rounded-full ng-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45"
                      >
                        <Send className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span className="hidden sm:inline">Broadcast</span>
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
                      {['First president of Kenya', 'Today in history', 'Who is the owner?', 'Daily briefing', 'My stats'].map((q) => (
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
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void downloadWatermarkedMedia(
                      lightboxMedia.url,
                      lightboxMedia.kind,
                      lightboxMedia.senderName,
                      `nanogram-${lightboxMedia.senderName.replace(/\s+/g, '_')}`
                    );
                  }}
                  aria-label="Download watermarked media"
                  title="Download with Nanogram watermark"
                  className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
                >
                  <Download className="w-5 h-5" />
                </button>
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

            <div className="flex items-center gap-3.5 pt-1">
              <input
                ref={pulseNewAvatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  if (file) void uploadPulseRoomAvatar(file, 'new');
                  e.currentTarget.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => pulseNewAvatarInputRef.current?.click()}
                disabled={uploadingRoomAvatar}
                aria-label="Upload Pulse Room picture"
                className="relative w-16 h-16 rounded-2xl overflow-hidden border border-white/15 shrink-0 flex items-center justify-center text-white shadow-md hover:opacity-90"
                style={{ backgroundColor: newRoomColor }}
              >
                {newRoomAvatarUrl ? (
                  <img src={newRoomAvatarUrl} alt="Room preview" className="w-full h-full object-cover" />
                ) : (
                  <Radio className="w-6 h-6" />
                )}
                <span className="absolute bottom-0 inset-x-0 py-0.5 bg-black/55 flex items-center justify-center">
                  <Camera className="w-3 h-3 text-white" />
                </span>
              </button>
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-semibold">Room profile picture</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingRoomAvatar}
                    onClick={() => pulseNewAvatarInputRef.current?.click()}
                    className="px-3 py-1 rounded-lg border ng-border ng-surface-alt text-[11px] font-semibold hover:bg-white/10 disabled:opacity-50"
                  >
                    {uploadingRoomAvatar ? 'Uploading…' : newRoomAvatarUrl ? 'Change photo' : 'Upload photo'}
                  </button>
                  {newRoomAvatarUrl && (
                    <button
                      type="button"
                      onClick={() => setNewRoomAvatarUrl('')}
                      className="text-[11px] font-semibold text-rose-400 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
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
            <div className="flex items-center gap-3.5 pt-1">
              <input
                ref={pulseEditAvatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  if (file) void uploadPulseRoomAvatar(file, 'edit');
                  e.currentTarget.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => pulseEditAvatarInputRef.current?.click()}
                disabled={uploadingRoomAvatar}
                aria-label="Change Pulse Room picture"
                className="relative w-16 h-16 rounded-2xl overflow-hidden border border-white/15 shrink-0 flex items-center justify-center text-white shadow-md hover:opacity-90"
                style={{ backgroundColor: editRoomColor }}
              >
                {editRoomAvatarUrl ? (
                  <img src={editRoomAvatarUrl} alt="Room preview" className="w-full h-full object-cover" />
                ) : (
                  <Radio className="w-6 h-6" />
                )}
                <span className="absolute bottom-0 inset-x-0 py-0.5 bg-black/55 flex items-center justify-center">
                  <Camera className="w-3 h-3 text-white" />
                </span>
              </button>
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-semibold">Room profile picture</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingRoomAvatar}
                    onClick={() => pulseEditAvatarInputRef.current?.click()}
                    className="px-3 py-1 rounded-lg border ng-border ng-surface-alt text-[11px] font-semibold hover:bg-white/10 disabled:opacity-50"
                  >
                    {uploadingRoomAvatar ? 'Uploading…' : editRoomAvatarUrl ? 'Change photo' : 'Upload photo'}
                  </button>
                  {editRoomAvatarUrl && (
                    <button
                      type="button"
                      onClick={() => setEditRoomAvatarUrl('')}
                      className="text-[11px] font-semibold text-rose-400 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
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
          initialItemIndex={activeChronicleItemIdx}
          onClose={() => {
            setActiveChronicleIdx(null);
            setActiveChronicleItemIdx(0);
          }}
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
      {activeActionSheetConversation && (
        <ConversationActionsSheet
          conversation={activeActionSheetConversation}
          busy={actionSheetBusy}
          onClose={() => setActionSheetPeerId(null)}
          onUpdatePrefs={handleUpdateConversationPrefs}
          onDeleteConversation={handleDeleteConversation}
          onCopyLink={showInboxToast}
        />
      )}

      {forwardTarget && (
        <ForwardMessageModal
          message={forwardTarget}
          conversations={conversations}
          onClose={() => setForwardTarget(null)}
          onForwarded={(count) => {
            setForwardTarget(null);
            showInboxToast(
              count === 1 ? 'Message forwarded' : `Forwarded to ${count} chats`
            );
            loadConversations();
          }}
        />
      )}

      {inboxToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 md:bottom-8 left-1/2 -translate-x-1/2 z-[150] px-4 py-2 rounded-full bg-zinc-900/95 border border-white/15 text-xs font-semibold text-white shadow-xl backdrop-blur-sm pointer-events-none"
        >
          {inboxToast}
        </div>
      )}
    </div>
  );
}
