import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BarChart3,
  Bell,
  BellOff,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  ImageOff,
  ImagePlus,
  Info,
  Link2,
  Lock,
  LogOut,
  Maximize2,
  Mic,
  MoreHorizontal,
  MoreVertical,
  Palette,
  Pencil,
  Phone,
  Pin,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Smile,
  SmilePlus,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import { subscribeRealtime } from '../lib/realtime';
import type {
  ChatThemeId,
  GroupChatSummary,
  GroupMemberItem,
  GroupMessageItem,
  GroupSharedMediaItem,
  UserSummary,
} from '../types';
import { Avatar } from './Avatar';
import { CircleDetailsPanel } from './CircleDetailsPanel';
import { GiphyPickerSheet } from './GiphyPickerSheet';
import { PresenceCornerBadge } from './PresenceBadge';
import { VerifiedBadge } from './VerifiedBadge';
import { VoiceNotePlayer } from './VoiceNotePlayer';

const MESSAGE_REACTIONS = ['❤️', '😂', '😮', '😢', '🙌', '👍'];
const QUICK_STICKERS = ['😂', '❤️', '🔥', '🥹', '🙌', '😍', '🤝', '💯', '🎉', '😎', '🙏', '✨'];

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

interface GroupChatPanelProps {
  group: GroupChatSummary;
  onBack: () => void;
  onNavigateProfile: (username: string) => void;
  onGroupUpdated: (group: GroupChatSummary) => void;
  onGroupLeftOrDeleted: (groupId: number) => void;
  onOpenLightbox: (media: { url: string; kind: 'image' | 'video'; senderName: string; isViewOnce: boolean }) => void;
  onStartCall: (kind: 'audio' | 'video', group: GroupChatSummary) => void;
  onStartNewGroup?: () => void;
}

export function GroupChatPanel({
  group: initialGroup,
  onBack,
  onNavigateProfile,
  onGroupUpdated,
  onGroupLeftOrDeleted,
  onOpenLightbox,
  onStartCall,
  onStartNewGroup,
}: GroupChatPanelProps) {
  const { user } = useAuth();
  const onGroupUpdatedRef = useRef(onGroupUpdated);
  onGroupUpdatedRef.current = onGroupUpdated;

  const [group, setGroup] = useState<GroupChatSummary>(initialGroup);
  const [members, setMembers] = useState<GroupMemberItem[]>([]);
  const [messages, setMessages] = useState<GroupMessageItem[]>([]);
  const [pinnedMessage, setPinnedMessage] = useState<GroupMessageItem | null>(null);
  const [sharedMedia, setSharedMedia] = useState<GroupSharedMediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Composer state
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<GroupMessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<GroupMessageItem | null>(null);
  const [attachment, setAttachment] = useState<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' } | null>(null);
  const [attachmentViewOnce, setAttachmentViewOnce] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [stickerTrayOpen, setStickerTrayOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [reactionMenuMsgId, setReactionMenuMsgId] = useState<number | null>(null);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<number | null>(null);
  const [viewOnceOpeningId, setViewOnceOpeningId] = useState<number | null>(null);
  const [brokenMediaIds, setBrokenMediaIds] = useState<Record<number, boolean>>({});
  const [heartPopId, setHeartPopId] = useState<number | null>(null);

  // Voice recording
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordShouldSendRef = useRef(true);

  // Scroll lock & jump button
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const msgRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [userIsScrolledUp, setUserIsScrolledUp] = useState(false);
  const [unreadNewCount, setUnreadNewCount] = useState(0);
  const prevMsgCountRef = useRef(0);

  // Poll modal
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);

  // Group Info & Admin Drawer + Search
  const [groupSearchOpen, setGroupSearchOpen] = useState(false);
  const [groupSearchQuery, setGroupSearchQuery] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  type InfoSubView = 'overview' | 'add_people' | 'people' | 'privacy' | 'nicknames' | 'customize' | 'invite';
  const [infoSubView, setInfoSubView] = useState<InfoSubView>('overview');
  const [optionsMenuOpen, setOptionsMenuOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [detailsTab, setDetailsTab] = useState<'media' | 'polls' | 'links'>('media');
  const [statusNotice, setStatusNotice] = useState('');

  // Add people state
  const [selectedAddIds, setSelectedAddIds] = useState<number[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);

  // Nicknames state
  const [editingNicknameUserId, setEditingNicknameUserId] = useState<number | null>(null);
  const [editingNicknameVal, setEditingNicknameVal] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);

  // Name & Image editor
  const [editNameAndImageModalOpen, setEditNameAndImageModalOpen] = useState(false);
  const [tempGroupName, setTempGroupName] = useState('');
  const [tempGroupDesc, setTempGroupDesc] = useState('');
  const avatarFilePickerRef = useRef<HTMLInputElement>(null);

  const [infoTab, setInfoTab] = useState<'overview' | 'members' | 'media'>('overview');
  const [memberFilterQuery, setMemberFilterQuery] = useState('');
  const [editInfoMode, setEditInfoMode] = useState(false);
  const [editName, setEditName] = useState(initialGroup.name);
  const [editDesc, setEditDesc] = useState(initialGroup.description);
  const [savingInfo, setSavingInfo] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedJoinLink, setCopiedJoinLink] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberResults, setMemberResults] = useState<UserSummary[]>([]);
  const [busyAction, setBusyAction] = useState(false);
  const [confirmKickUserId, setConfirmKickUserId] = useState<number | null>(null);
  const [confirmTransferUserId, setConfirmTransferUserId] = useState<number | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDisband, setConfirmDisband] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const currentGroupIdRef = useRef(initialGroup.id);

  useEffect(() => {
    const el = composerInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  const isOwner = group.myRole === 'owner';
  const isAdmin = group.myRole === 'owner' || group.myRole === 'admin';
  const canEditInfo = isAdmin || !group.onlyAdminsEdit;
  const canSend = isAdmin || !group.onlyAdminsSend;
  const theme = CHAT_THEMES[group.themeId] || CHAT_THEMES.berry;

  const trimmedGroupSearch = groupSearchQuery.trim().toLowerCase();
  const displayedMessages = trimmedGroupSearch
    ? messages.filter(
        (m) =>
          !m.isUnsent &&
          !m.isSystem &&
          (m.body.toLowerCase().includes(trimmedGroupSearch) ||
            m.sender.username.toLowerCase().includes(trimmedGroupSearch) ||
            m.sender.displayName.toLowerCase().includes(trimmedGroupSearch) ||
            (m.poll?.question || '').toLowerCase().includes(trimmedGroupSearch))
      )
    : messages;

  const pollMessages = messages.filter((m) => Boolean(m.poll) && !m.isUnsent);

  const mentionMatch = !editingMsg ? draft.match(/(?:^|\s)@([a-zA-Z0-9_]*)$/) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionSuggestions =
    mentionQuery !== null
      ? members
          .filter(
            (m) =>
              m.username.toLowerCase().includes(mentionQuery) ||
              m.displayName.toLowerCase().includes(mentionQuery)
          )
          .slice(0, 6)
      : [];

  const insertMention = (username: string) => {
    setDraft((prev) => prev.replace(/(^|\s)@[a-zA-Z0-9_]*$/, `$1@${username} `));
    composerInputRef.current?.focus();
  };

  const renderMessageBody = (text: string, fromSelf: boolean) => {
    const parts = text.split(/(@[a-zA-Z0-9_.]+)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('@') && part.length > 1) {
        const handle = part.slice(1).replace(/[.,!?;:]+$/, '');
        const trailing = part.slice(1 + handle.length);
        return (
          <span key={idx}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNavigateProfile(handle);
              }}
              className={`font-semibold underline underline-offset-2 ${
                fromSelf ? 'text-white' : 'text-[#5b9bff]'
              }`}
            >
              @{handle}
            </button>
            {trailing}
          </span>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  };

  const fetchThread = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<{
        group: GroupChatSummary;
        members: GroupMemberItem[];
        pinnedMessage: GroupMessageItem | null;
        sharedMedia: GroupSharedMediaItem[];
        messages: GroupMessageItem[];
      }>(`/api/groups/${initialGroup.id}`);
      setGroup(res.group);
      setMembers(res.members);
      setPinnedMessage(res.pinnedMessage);
      setSharedMedia(res.sharedMedia);
      setMessages(res.messages);
      onGroupUpdatedRef.current?.(res.group);
      if (!silent) {
        setEditName(res.group.name);
        setEditDesc(res.group.description);
      }
      setError('');
    } catch (err) {
      if (!silent) setError((err as Error).message || 'Could not load group chat.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [initialGroup.id]);

  useEffect(() => {
    const isDifferentGroup = currentGroupIdRef.current !== initialGroup.id;
    currentGroupIdRef.current = initialGroup.id;
    setGroup(initialGroup);
    setEditName(initialGroup.name);
    setEditDesc(initialGroup.description);
    if (isDifferentGroup) {
      setInfoOpen(false);
      setInfoSubView('overview');
      setOptionsMenuOpen(false);
      setGroupSearchOpen(false);
      setGroupSearchQuery('');
      setMemberFilterQuery('');
      setReplyTarget(null);
      setEditingMsg(null);
      setAttachment(null);
      setUserIsScrolledUp(false);
      setUnreadNewCount(0);
      prevMsgCountRef.current = 0;
    }
    void fetchThread(false);
  }, [initialGroup.id]);

  useEffect(() => {
    const unsubGroup = subscribeRealtime<{ groupId: number }>('group:new', (evt) => {
      if (!evt || evt.groupId !== initialGroup.id) return;
      void fetchThread(true);
    });
    const timer = window.setInterval(() => {
      void fetchThread(true);
    }, 15000);
    return () => {
      unsubGroup();
      window.clearInterval(timer);
    };
  }, [fetchThread, initialGroup.id]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
    const isNearBottom = distance < 130;
    if (!userIsScrolledUp || isNearBottom || prevCount === 0) {
      endRef.current?.scrollIntoView({ behavior: prevCount === 0 ? 'auto' : 'smooth' });
      setUserIsScrolledUp(false);
      setUnreadNewCount(0);
    } else if (messages.length > prevCount) {
      setUnreadNewCount((c) => c + (messages.length - prevCount));
    }
  }, [messages.length, userIsScrolledUp]);

  useEffect(() => {
    if (!addMemberOpen) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const q = memberSearch.trim();
      const endpoint = q ? `/api/users/search?q=${encodeURIComponent(q)}` : '/api/users/suggested';
      apiRequest<{ users: UserSummary[] }>(endpoint)
        .then((res) => {
          if (!active) return;
          const existingIds = new Set(members.map((m) => m.id));
          setMemberResults(
            (res.users || []).filter((u) => !u.isSelf && u.username !== 'nano_ai' && !existingIds.has(u.id))
          );
        })
        .catch(() => {});
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [addMemberOpen, memberSearch, members]);

  const uploadMedia = async (file: File) => {
    setUploading(true);
    setError('');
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
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleGroupAvatarChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canEditInfo) return;
    setSavingInfo(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('media', file);
      const uploaded = await apiRequest<{ mediaUrl: string; mediaKind: string }>('/api/messages/upload', {
        method: 'POST',
        body: formData,
      });
      if (uploaded.mediaKind !== 'image') {
        setError('Please pick a photo for the group icon.');
        return;
      }
      await apiRequest(`/api/groups/${group.id}`, {
        method: 'PATCH',
        body: { avatarUrl: uploaded.mediaUrl },
      });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingInfo(false);
      e.target.value = '';
    }
  };

  const sendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || !canSend) return;
    if (editingMsg && !draft.trim()) return;
    if (!editingMsg && !draft.trim() && !attachment) return;
    setError('');

    if (editingMsg) {
      setSending(true);
      try {
        await apiRequest(`/api/groups/${group.id}/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: { body: draft.trim() },
        });
        setEditingMsg(null);
        setDraft('');
        setUserIsScrolledUp(false);
        await fetchThread(true);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setSending(false);
      }
      return;
    }

    const textToSend = draft.trim();
    const replySnapshot = replyTarget;
    const attachmentSnapshot = attachment;
    const viewOnceSnapshot = Boolean(
      attachmentSnapshot &&
      (attachmentSnapshot.mediaKind === 'image' || attachmentSnapshot.mediaKind === 'video') &&
      attachmentViewOnce
    );
    const tempId = -Date.now();
    if (user) {
      const optimistic: GroupMessageItem = {
        id: tempId,
        groupId: group.id,
        fromSelf: true,
        isSystem: false,
        body: textToSend,
        createdAt: Date.now(),
        editedAt: null,
        isUnsent: false,
        sender: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          hasBadge: Boolean(user.hasBadge),
          role: group.myRole,
        },
        replyTo: replySnapshot
          ? {
              id: replySnapshot.id,
              body: replySnapshot.body,
              senderUsername: replySnapshot.sender.username,
              fromSelf: replySnapshot.fromSelf,
            }
          : null,
        mediaUrl: viewOnceSnapshot ? null : attachmentSnapshot?.mediaUrl || null,
        mediaKind: attachmentSnapshot?.mediaKind || null,
        viewOnce: viewOnceSnapshot,
        openedByMe: false,
        openedCount: 0,
        poll: null,
        reactions: [],
      };
      setMessages((prev) => [...prev, optimistic]);
    }
    setDraft('');
    setReplyTarget(null);
    setAttachment(null);
    setAttachmentViewOnce(false);
    setUserIsScrolledUp(false);
    setSending(true);

    try {
      await apiRequest(`/api/groups/${group.id}/messages`, {
        method: 'POST',
        body: {
          body: textToSend,
          replyToId: replySnapshot?.id,
          mediaUrl: attachmentSnapshot?.mediaUrl,
          mediaKind: attachmentSnapshot?.mediaKind,
          viewOnce: viewOnceSnapshot,
        },
      });
      await fetchThread(true);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setDraft(textToSend);
      setReplyTarget(replySnapshot);
      setAttachment(attachmentSnapshot);
      setAttachmentViewOnce(viewOnceSnapshot);
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const sendGif = async (gifUrl: string) => {
    if (!gifUrl || sending) return;
    setStickerTrayOpen(false);
    setUserIsScrolledUp(false);
    const tempId = -Date.now();
    if (user) {
      const optimistic: GroupMessageItem = {
        id: tempId,
        groupId: group.id,
        fromSelf: true,
        isSystem: false,
        body: '',
        createdAt: Date.now(),
        editedAt: null,
        isUnsent: false,
        sender: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          hasBadge: Boolean(user.hasBadge),
          role: group.myRole,
        },
        replyTo: null,
        mediaUrl: gifUrl,
        mediaKind: 'image',
        viewOnce: false,
        openedByMe: false,
        openedCount: 0,
        poll: null,
        reactions: [],
      };
      setMessages((prev) => [...prev, optimistic]);
    }
    setSending(true);
    try {
      await apiRequest(`/api/groups/${group.id}/messages`, {
        method: 'POST',
        body: {
          body: '',
          mediaUrl: gifUrl,
          mediaKind: 'image',
          viewOnce: false,
        },
      });
      await fetchThread(true);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const submitPoll = async (e: FormEvent) => {
    e.preventDefault();
    const q = pollQuestion.trim();
    const opts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!q || opts.length < 2 || sending) return;
    setSending(true);
    setError('');
    try {
      await apiRequest(`/api/groups/${group.id}/messages`, {
        method: 'POST',
        body: {
          poll: {
            question: q,
            options: opts.slice(0, 6),
            allowMultiple: pollMultiple,
          },
        },
      });
      setPollOpen(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      setPollMultiple(false);
      setUserIsScrolledUp(false);
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const togglePollVote = async (pollId: number, optionIndex: number) => {
    try {
      await apiRequest(`/api/groups/${group.id}/polls/${pollId}/vote`, {
        method: 'POST',
        body: { optionIndex },
      });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const closePoll = async (pollId: number) => {
    try {
      await apiRequest(`/api/groups/${group.id}/polls/${pollId}/close`, { method: 'POST' });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleReaction = async (messageId: number, emoji: string) => {
    try {
      await apiRequest(`/api/groups/${group.id}/messages/${messageId}/reaction`, {
        method: 'POST',
        body: { emoji },
      });
      setReactionMenuMsgId(null);
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteMessage = async (msg: GroupMessageItem) => {
    if (confirmDeleteMsgId !== msg.id) {
      setConfirmDeleteMsgId(msg.id);
      return;
    }
    setConfirmDeleteMsgId(null);
    try {
      await apiRequest(`/api/groups/${group.id}/messages/${msg.id}`, { method: 'DELETE' });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const togglePinMessage = async (messageId: number) => {
    if (!isAdmin) return;
    try {
      await apiRequest(`/api/groups/${group.id}/pin/${messageId}`, { method: 'POST' });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openViewOnce = async (msg: GroupMessageItem) => {
    if (msg.fromSelf || msg.openedByMe || viewOnceOpeningId === msg.id) return;
    setViewOnceOpeningId(msg.id);
    setError('');
    try {
      const res = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video'; openedAt: number }>(
        `/api/groups/${group.id}/messages/${msg.id}/view-once`,
        { method: 'POST' }
      );
      await fetchThread(true);
      onOpenLightbox({
        url: res.mediaUrl,
        kind: res.mediaKind === 'video' ? 'video' : 'image',
        senderName: msg.sender.displayName,
        isViewOnce: true,
      });
    } catch (err) {
      setError((err as Error).message);
      await fetchThread(true);
    } finally {
      setViewOnceOpeningId(null);
    }
  };

  // Voice recording helpers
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
        // ignore
      }
    } else {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
      setRecordingSec(0);
    }
  };

  const startVoiceRecording = async () => {
    if (!canSend) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      const candidateTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mime = typeof MediaRecorder.isTypeSupported === 'function'
        ? candidateTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ''
        : '';
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recordShouldSendRef.current = true;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        clearRecordTimer();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        recorderRef.current = null;
        const sendIt = recordShouldSendRef.current;
        setRecording(false);
        setRecordingSec(0);
        if (!sendIt) return;
        const safeMime = (recorder.mimeType || mime || 'audio/webm').split(';', 1)[0].trim().toLowerCase();
        const blob = new Blob(chunks, { type: safeMime });
        if (blob.size < 256) return;
        const ext = safeMime.includes('mp4') ? 'm4a' : safeMime.includes('ogg') ? 'ogg' : 'webm';
        const voiceFile = new File([blob], `group-voice-${Date.now()}.${ext}`, { type: safeMime });
        setUploading(true);
        try {
          const fd = new FormData();
          fd.append('media', voiceFile);
          const up = await apiRequest<{ mediaUrl: string }>('/api/messages/upload', { method: 'POST', body: fd });
          await apiRequest(`/api/groups/${group.id}/messages`, {
            method: 'POST',
            body: { body: '', mediaUrl: up.mediaUrl, mediaKind: 'audio', replyToId: replyTarget?.id },
          });
          setReplyTarget(null);
          await fetchThread(true);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setUploading(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      setRecordingSec(0);
      clearRecordTimer();
      recordTimerRef.current = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    } catch {
      setError('Microphone access was denied.');
    }
  };

  useEffect(() => () => {
    clearRecordTimer();
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  // Admin & Group Actions
  const saveGroupInfo = async (e: FormEvent) => {
    e.preventDefault();
    if (!editName.trim() || savingInfo) return;
    setSavingInfo(true);
    setError('');
    try {
      await apiRequest(`/api/groups/${group.id}`, {
        method: 'PATCH',
        body: { name: editName.trim(), description: editDesc.trim() },
      });
      setEditInfoMode(false);
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingInfo(false);
    }
  };

  const updateGroupSetting = async (patch: Partial<{ onlyAdminsSend: boolean; onlyAdminsEdit: boolean; themeId: ChatThemeId }>) => {
    setBusyAction(true);
    setError('');
    try {
      await apiRequest(`/api/groups/${group.id}`, { method: 'PATCH', body: patch });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const toggleMute = async () => {
    try {
      await apiRequest(`/api/groups/${group.id}/mute`, { method: 'POST' });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const resetInviteCode = async () => {
    if (!isAdmin) return;
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/invite/reset`, { method: 'POST' });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const addMember = async (targetId: number) => {
    setBusyAction(true);
    setError('');
    try {
      await apiRequest(`/api/groups/${group.id}/members`, {
        method: 'POST',
        body: { memberIds: [targetId] },
      });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const changeRole = async (memberId: number, role: 'admin' | 'member') => {
    setBusyAction(true);
    setError('');
    try {
      await apiRequest(`/api/groups/${group.id}/members/${memberId}/role`, {
        method: 'PATCH',
        body: { role },
      });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const transferOwnership = async (memberId: number) => {
    if (confirmTransferUserId !== memberId) {
      setConfirmTransferUserId(memberId);
      return;
    }
    setConfirmTransferUserId(null);
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/transfer-owner`, {
        method: 'POST',
        body: { userId: memberId },
      });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const kickMember = async (memberId: number) => {
    if (confirmKickUserId !== memberId) {
      setConfirmKickUserId(memberId);
      return;
    }
    setConfirmKickUserId(null);
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/members/${memberId}`, { method: 'DELETE' });
      await fetchThread(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const leaveGroup = async () => {
    if (!user) return;
    if (!confirmLeave) {
      setConfirmLeave(true);
      return;
    }
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/members/${user.id}`, { method: 'DELETE' });
      onGroupLeftOrDeleted(group.id);
    } catch (err) {
      setError((err as Error).message);
      setBusyAction(false);
    }
  };

  const disbandGroup = async () => {
    if (!isOwner) return;
    if (!confirmDisband) {
      setConfirmDisband(true);
      return;
    }
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}`, { method: 'DELETE' });
      onGroupLeftOrDeleted(group.id);
    } catch (err) {
      setError((err as Error).message);
      setBusyAction(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-w-0 h-full relative">
      {/* Header */}
      <div className="px-4 py-3 border-b ng-border flex items-center gap-2.5">
        <button
          type="button"
          onClick={onBack}
          className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl ng-muted hover:bg-white/10 transition-colors shrink-0"
          aria-label="Back to messages"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => {
            setInfoOpen(true);
            setInfoSubView('overview');
          }}
          className="flex items-center gap-3 min-w-0 flex-1 text-left hover:opacity-90 transition-opacity"
        >
          <div className="relative shrink-0">
            {group.avatarUrl ? (
              <img
                src={group.avatarUrl}
                alt={group.name}
                className="w-9 h-9 rounded-2xl object-cover border ng-border"
              />
            ) : (
              <div
                className="w-9 h-9 rounded-2xl text-white flex items-center justify-center font-display text-sm font-bold shadow-sm"
                style={{ background: theme.bubble }}
              >
                {group.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <PresenceCornerBadge
              isOnline={group.hasOnlineMember}
              lastActiveAt={group.lastMemberActiveAt}
              size="sm"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <span className="truncate">{group.name}</span>
              {group.onlyAdminsSend && <Lock className="w-3.5 h-3.5 ng-muted shrink-0" />}
            </div>
            <div className="text-xs ng-muted truncate">
              {group.membersCount} member{group.membersCount === 1 ? '' : 's'}
              {isOwner ? ' · Owner' : isAdmin ? ' · Admin' : ''}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 relative">
          <button
            type="button"
            onClick={() => {
              setHeaderMenuOpen(false);
              onStartCall('audio', group);
            }}
            aria-label="Start group audio call"
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <Phone className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setHeaderMenuOpen(false);
              onStartCall('video', group);
            }}
            aria-label="Start group video call"
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <Video className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => setHeaderMenuOpen((open) => !open)}
            aria-label="Group chat options"
            aria-expanded={headerMenuOpen}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
              headerMenuOpen ? 'bg-white/15' : 'hover:bg-white/10'
            }`}
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {headerMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setHeaderMenuOpen(false)}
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
                    setGroupSearchOpen((o) => !o);
                    setGroupSearchQuery('');
                    setHeaderMenuOpen(false);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:bg-white/5 text-left"
                >
                  <Search className={`w-4 h-4 ${groupSearchOpen ? 'text-[#5b9bff]' : 'ng-muted'}`} />
                  <span>{groupSearchOpen ? 'Close search' : 'Search messages'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    void toggleMute();
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:bg-white/5 text-left"
                >
                  {group.muted ? (
                    <Bell className="w-4 h-4 text-[#5b9bff]" />
                  ) : (
                    <BellOff className="w-4 h-4 ng-muted" />
                  )}
                  <span>{group.muted ? 'Unmute notifications' : 'Mute notifications'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    setInfoOpen(true);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm hover:bg-white/5 text-left"
                >
                  {isAdmin ? (
                    <Shield className="w-4 h-4 text-[#5b9bff]" />
                  ) : (
                    <Info className="w-4 h-4 ng-muted" />
                  )}
                  <span>{isAdmin ? 'Group info & admin settings' : 'Group info'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {groupSearchOpen && (
        <div className="px-4 py-2 border-b ng-border ng-surface-alt flex items-center gap-2">
          <Search className="w-4 h-4 ng-muted shrink-0" />
          <input
            type="text"
            autoFocus
            value={groupSearchQuery}
            onChange={(e) => setGroupSearchQuery(e.target.value)}
            placeholder={`Search in ${group.name}…`}
            className="flex-1 min-w-0 bg-transparent text-xs outline-none"
            style={{ color: 'var(--ng-text)' }}
          />
          {trimmedGroupSearch && (
            <span className="text-[11px] ng-muted font-mono-num shrink-0">
              {displayedMessages.length} {displayedMessages.length === 1 ? 'match' : 'matches'}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setGroupSearchOpen(false);
              setGroupSearchQuery('');
            }}
            aria-label="Close group search"
            className="p-1 ng-muted hover:opacity-80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pinned Announcement Banner */}
      {pinnedMessage && (
        <div className="px-4 py-2 border-b ng-border ng-surface-alt flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => msgRefs.current[pinnedMessage.id]?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
          >
            <Pin className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
            <div className="min-w-0">
              <span className="font-semibold">Pinned · @{pinnedMessage.sender.username}: </span>
              <span className="ng-muted truncate">
                {pinnedMessage.poll
                  ? `Poll: ${pinnedMessage.poll.question}`
                  : pinnedMessage.body || 'Pinned attachment'}
              </span>
            </div>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => void togglePinMessage(0)}
              aria-label="Unpin announcement"
              className="text-[11px] font-semibold ng-muted hover:opacity-80 shrink-0 px-2 py-1"
            >
              Unpin
            </button>
          )}
        </div>
      )}

      {/* Message List */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          const scrolledUp = dist > 140;
          setUserIsScrolledUp(scrolledUp);
          if (!scrolledUp) setUnreadNewCount(0);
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
              className="pointer-events-auto px-4 py-1.5 rounded-full text-xs font-semibold ng-btn-primary shadow-lg"
            >
              ↓ {unreadNewCount} new {unreadNewCount === 1 ? 'message' : 'messages'}
            </button>
          </div>
        )}

        {loading && messages.length === 0 ? (
          <p className="text-xs ng-muted text-center py-10">Loading group messages…</p>
        ) : displayedMessages.length === 0 && trimmedGroupSearch ? (
          <div className="py-12 text-center space-y-1">
            <p className="text-sm font-semibold">No matching messages</p>
            <p className="text-xs ng-muted">Try another word, @username, or poll topic.</p>
          </div>
        ) : (
          displayedMessages.map((msg) => {
            if (msg.isSystem) {
              return (
                <div key={msg.id} className="py-1.5 text-center">
                  <span className="text-[11px] ng-muted px-3 py-1 rounded-full ng-surface-alt border ng-border inline-block">
                    {msg.body}
                  </span>
                </div>
              );
            }

            const canDelete = msg.fromSelf || isAdmin;
            const senderLabel =
              msg.sender.role === 'owner'
                ? 'Owner'
                : msg.sender.role === 'admin'
                  ? 'Admin'
                  : '';

            return (
              <div
                key={msg.id}
                ref={(el) => {
                  msgRefs.current[msg.id] = el;
                }}
                className={`flex flex-col ${msg.fromSelf ? 'items-end' : 'items-start'}`}
              >
                {!msg.fromSelf && (
                  <button
                    type="button"
                    onClick={() => onNavigateProfile(msg.sender.username)}
                    className="ml-9 mb-0.5 flex items-center gap-1.5 text-[11px] hover:underline"
                  >
                    <span className="font-semibold">{msg.sender.displayName}</span>
                    {msg.sender.hasBadge && <VerifiedBadge size="xs" />}
                    {senderLabel && (
                      <span className="ng-muted">· {senderLabel}</span>
                    )}
                  </button>
                )}

                {msg.replyTo && (
                  <div
                    className={`flex flex-col gap-0.5 mb-1 max-w-[78%] sm:max-w-[65%] ${
                      msg.fromSelf ? 'items-end pr-2' : 'items-start pl-2 ml-9'
                    }`}
                  >
                    <span className="text-[11px] ng-muted">
                      Replying to @{msg.replyTo.senderUsername}
                    </span>
                    <div className="px-3 py-1.5 rounded-2xl text-xs ng-surface-alt ng-muted line-clamp-2">
                      {msg.replyTo.body || 'Attachment'}
                    </div>
                  </div>
                )}

                <div className={`flex items-end gap-2 max-w-full ${msg.fromSelf ? 'justify-end' : 'justify-start'}`}>
                  {!msg.fromSelf && (
                    <button
                      type="button"
                      onClick={() => onNavigateProfile(msg.sender.username)}
                      className="shrink-0 mb-0.5"
                    >
                      <Avatar src={msg.sender.avatarUrl} name={msg.sender.displayName} size="xs" />
                    </button>
                  )}

                  <div
                    onDoubleClick={() => {
                      if (msg.isUnsent) return;
                      setHeartPopId(msg.id);
                      window.setTimeout(() => setHeartPopId((cur) => (cur === msg.id ? null : cur)), 650);
                      void toggleReaction(msg.id, '❤️');
                    }}
                    style={msg.fromSelf && !msg.isUnsent ? { background: theme.bubble } : undefined}
                    className={`relative max-w-[78vw] sm:max-w-[62%] rounded-[22px] overflow-hidden cursor-pointer ${
                      msg.fromSelf ? 'text-white shadow-md' : 'ng-surface-alt border ng-border'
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
                      <p className="px-3.5 py-2.5 text-sm italic opacity-75">Message removed</p>
                    ) : msg.poll ? (
                      <div className="p-3.5 space-y-2.5 min-w-[230px] sm:min-w-[270px]">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold">
                            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                            <span>{msg.poll.question}</span>
                          </div>
                        </div>
                        <div className="text-[10px] opacity-80">
                          {msg.poll.closed
                            ? 'Poll closed'
                            : msg.poll.allowMultiple
                              ? 'Multiple choices allowed'
                              : 'Single choice'}
                          {' · '}
                          <span className="font-mono-num">{msg.poll.totalVotes} vote{msg.poll.totalVotes === 1 ? '' : 's'}</span>
                        </div>
                        <div className="space-y-1.5">
                          {msg.poll.options.map((opt, idx) => {
                            const pct = msg.poll!.totalVotes > 0
                              ? Math.round((opt.votes / msg.poll!.totalVotes) * 100)
                              : 0;
                            return (
                              <button
                                key={idx}
                                type="button"
                                disabled={msg.poll!.closed}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void togglePollVote(msg.poll!.id, idx);
                                }}
                                className={`w-full relative overflow-hidden rounded-xl border px-3 py-2 text-left text-xs transition-opacity disabled:opacity-75 ${
                                  msg.fromSelf
                                    ? 'border-white/25 bg-black/20 text-white'
                                    : 'ng-border ng-surface'
                                }`}
                              >
                                <div
                                  className="absolute inset-y-0 left-0 opacity-25 pointer-events-none"
                                  style={{
                                    width: `${pct}%`,
                                    backgroundColor: msg.fromSelf ? '#ffffff' : 'var(--ng-brand-blue)',
                                  }}
                                />
                                <div className="relative flex items-center justify-between gap-2">
                                  <span className="font-medium inline-flex items-center gap-1.5">
                                    {opt.votedByMe && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3} />}
                                    <span>{opt.text}</span>
                                  </span>
                                  <span className="text-[11px] font-mono-num opacity-85">
                                    {pct}% ({opt.votes})
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        {!msg.poll.closed && (msg.poll.creatorId === user?.id || isAdmin) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void closePoll(msg.poll!.id);
                            }}
                            className="text-[11px] font-semibold underline opacity-85 hover:opacity-100"
                          >
                            Close poll
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {msg.viewOnce ? (
                          msg.fromSelf ? (
                            <div className="px-4 py-2.5 flex items-center gap-2.5 min-w-[180px]">
                              <span className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                                <Eye className="w-3.5 h-3.5" />
                              </span>
                              <div className="min-w-0 text-left">
                                <div className="text-xs font-semibold">
                                  View-once {msg.mediaKind === 'video' ? 'video' : 'photo'}
                                </div>
                                <div className="text-[11px] opacity-80">
                                  Opened by {msg.openedCount}
                                </div>
                              </div>
                            </div>
                          ) : msg.openedByMe ? (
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
                                void openViewOnce(msg);
                              }}
                              className="px-4 py-2.5 flex items-center gap-2.5 hover:opacity-85 text-left"
                            >
                              <span
                                className="w-7 h-7 rounded-full text-white flex items-center justify-center shrink-0"
                                style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </span>
                              <div>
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
                                    onOpenLightbox({
                                      url: msg.mediaUrl!,
                                      kind: 'image',
                                      senderName: msg.fromSelf ? 'You' : msg.sender.displayName,
                                      isViewOnce: false,
                                    });
                                  }}
                                  className="relative group block max-w-full"
                                >
                                  <img
                                    src={msg.mediaUrl}
                                    alt="Group photo"
                                    referrerPolicy="no-referrer"
                                    onError={() => setBrokenMediaIds((p) => ({ ...p, [msg.id]: true }))}
                                    className="max-h-72 max-w-full object-contain block"
                                  />
                                  <span className="absolute bottom-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                    <Maximize2 className="w-3.5 h-3.5" />
                                  </span>
                                </button>
                              )
                            )}
                            {msg.mediaUrl && msg.mediaKind === 'video' && (
                              <video src={msg.mediaUrl} controls playsInline className="max-h-72 max-w-full block" />
                            )}
                            {msg.mediaUrl && msg.mediaKind === 'audio' && (
                              <VoiceNotePlayer src={msg.mediaUrl} />
                            )}
                          </>
                        )}
                        {msg.body && (
                          <p className="px-4 py-2.5 text-[14.5px] leading-snug whitespace-pre-wrap break-words">
                            {renderMessageBody(msg.body, msg.fromSelf)}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {msg.reactions.length > 0 && (
                  <div className={`flex flex-wrap gap-1 -mt-1.5 z-10 ${msg.fromSelf ? 'mr-2' : 'ml-10'}`}>
                    {msg.reactions.map((r) => (
                      <button
                        key={r.emoji}
                        type="button"
                        onClick={() => void toggleReaction(msg.id, r.emoji)}
                        className={`px-2 py-0.5 rounded-full border text-xs ng-surface shadow-xs ${
                          r.reactedByMe ? 'border-pink-500' : 'ng-border'
                        }`}
                      >
                        {r.emoji} {r.count > 1 ? r.count : ''}
                      </button>
                    ))}
                  </div>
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
                          if (editingMsg) setDraft('');
                          setEditingMsg(null);
                          setAttachment(null);
                          setReplyTarget(msg);
                        }}
                        className="text-[10px] ng-muted hover:opacity-80 inline-flex items-center gap-0.5"
                      >
                        <Reply className="w-3 h-3" /> Reply
                      </button>
                      <button
                        type="button"
                        onClick={() => setReactionMenuMsgId((c) => (c === msg.id ? null : msg.id))}
                        aria-label="React to message"
                        className="ng-muted hover:opacity-80"
                      >
                        <SmilePlus className="w-3.5 h-3.5" />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void togglePinMessage(msg.id)}
                          aria-label={group.pinnedMessageId === msg.id ? 'Unpin message' : 'Pin announcement'}
                          title={group.pinnedMessageId === msg.id ? 'Unpin' : 'Pin to top'}
                          className="ng-muted hover:opacity-80"
                          style={group.pinnedMessageId === msg.id ? { color: 'var(--ng-brand-blue)' } : undefined}
                        >
                          <Pin className="w-3 h-3" />
                        </button>
                      )}
                      {msg.fromSelf && msg.body && !msg.poll && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsg(msg);
                            setReplyTarget(null);
                            setAttachment(null);
                            setDraft(msg.body);
                          }}
                          aria-label="Edit message"
                          className="ng-muted hover:opacity-80"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void deleteMessage(msg)}
                          title={msg.fromSelf ? 'Unsend message' : 'Admin delete message'}
                          aria-label={confirmDeleteMsgId === msg.id ? 'Confirm remove message' : 'Remove message'}
                          className={
                            confirmDeleteMsgId === msg.id
                              ? 'px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold'
                              : 'ng-muted hover:text-rose-500'
                          }
                        >
                          {confirmDeleteMsgId === msg.id ? 'Remove?' : <Trash2 className="w-3 h-3" />}
                        </button>
                      )}
                    </>
                  )}
                </div>

                {reactionMenuMsgId === msg.id && (
                  <div className={`flex gap-1 mt-1 p-1 rounded-full ng-surface border ng-border ${msg.fromSelf ? '' : 'ml-9'}`}>
                    {MESSAGE_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => void toggleReaction(msg.id, emoji)}
                        className="w-8 h-8 rounded-full hover:bg-black/10"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="px-3 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2">
        {error && <p className="text-xs" style={{ color: 'var(--ng-danger)' }}>{error}</p>}

        {!canSend ? (
          <div className="px-4 py-3 rounded-2xl ng-surface-alt border ng-border flex items-center justify-center gap-2 text-xs ng-muted">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Only group admins can send messages in this group.</span>
          </div>
        ) : (
          <>
            {(replyTarget || editingMsg || attachment) && (
              <div className="flex items-center gap-2 text-xs ng-muted bg-black/5 dark:bg-white/[0.04] px-3 py-2 rounded-xl border ng-border">
                {attachment && attachment.mediaKind === 'image' && (
                  <img
                    src={attachment.mediaUrl}
                    alt="Attachment preview"
                    className="w-9 h-9 rounded-lg object-cover shrink-0 border ng-border"
                  />
                )}
                <span className="flex-1 truncate">
                  {editingMsg
                    ? 'Editing message'
                    : replyTarget
                      ? `Replying to @${replyTarget.sender.username}: ${replyTarget.body || 'attachment'}`
                      : attachment?.mediaKind === 'audio'
                        ? 'Voice note ready'
                        : `${attachment?.mediaKind === 'image' ? 'Photo' : 'Video'} ready to send`}
                </span>
                {attachment && (attachment.mediaKind === 'image' || attachment.mediaKind === 'video') && (
                  <button
                    type="button"
                    onClick={() => setAttachmentViewOnce((v) => !v)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 shrink-0 ${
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
                    if (editingMsg) setDraft('');
                    setReplyTarget(null);
                    setEditingMsg(null);
                    setAttachment(null);
                    setAttachmentViewOnce(false);
                  }}
                  aria-label="Cancel"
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
                  className="w-9 h-9 rounded-full bg-white/10 text-rose-500 flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
                <span className="text-sm font-semibold font-mono-num">
                  {Math.floor(recordingSec / 60)}:{String(recordingSec % 60).padStart(2, '0')}
                </span>
                <span className="text-xs ng-muted truncate flex-1">Recording voice note…</span>
                <button
                  type="button"
                  onClick={() => stopVoiceRecording(true)}
                  className="px-3.5 h-9 rounded-full ng-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {stickerTrayOpen && (
                  <div className="rounded-2xl ng-surface-alt border ng-border p-2 space-y-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-1 py-1">
                      {QUICK_STICKERS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            setDraft((d) => `${d}${emoji}`);
                            setStickerTrayOpen(false);
                          }}
                          className="w-9 h-9 rounded-full hover:bg-white/10 text-xl flex items-center justify-center shrink-0"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                    <GiphyPickerSheet
                      onSelect={(gifUrl) => {
                        void sendGif(gifUrl);
                      }}
                      onClose={() => setStickerTrayOpen(false)}
                    />
                  </div>
                )}

                {plusMenuOpen && (
                  <div className="p-3 rounded-2xl ng-surface-alt border ng-border space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          setPollOpen(true);
                        }}
                        className="px-3.5 py-2 rounded-xl ng-btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        <span>Create Group Poll</span>
                      </button>
                      <span className="text-[11px] ng-muted flex items-center gap-1">
                        <Palette className="w-3.5 h-3.5" /> Group theme
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(Object.keys(CHAT_THEMES) as ChatThemeId[]).map((id) => {
                        const t = CHAT_THEMES[id];
                        const active = group.themeId === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            disabled={!canEditInfo || busyAction}
                            onClick={() => void updateGroupSetting({ themeId: id })}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border disabled:opacity-50 ${
                              active ? 'border-white text-white' : 'ng-border ng-muted'
                            }`}
                            style={active ? { background: t.bubble } : undefined}
                          >
                            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.swatch }} />
                            <span>{t.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {mentionSuggestions.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-2 py-1.5 rounded-2xl ng-surface-alt border ng-border">
                    <span className="text-[10px] font-bold uppercase tracking-wider ng-muted px-1 shrink-0">
                      Mention
                    </span>
                    {mentionSuggestions.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => insertMention(m.username)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ng-surface border ng-border text-xs hover:opacity-85 shrink-0"
                      >
                        <Avatar src={m.avatarUrl} name={m.displayName} size="xs" />
                        <span className="font-semibold">@{m.username}</span>
                      </button>
                    ))}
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
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      if (f) void uploadMedia(f);
                      e.currentTarget.value = '';
                    }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*,audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      if (f) void uploadMedia(f);
                      e.currentTarget.value = '';
                    }}
                  />
                  {!(draft.length > 0 || attachment) && (
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      disabled={uploading || Boolean(editingMsg)}
                      aria-label="Open camera"
                      className="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 disabled:opacity-40"
                      style={{ background: theme.bubble }}
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  )}
                  <textarea
                    ref={composerInputRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      const isDesktop = typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
                      if (isDesktop && e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if ((draft.trim() || attachment) && !sending && !uploading) {
                          setStickerTrayOpen(false);
                          setPlusMenuOpen(false);
                          void sendMessage(e as unknown as FormEvent);
                        }
                      }
                    }}
                    placeholder={uploading ? 'Uploading…' : editingMsg ? 'Edit message...' : `Message ${group.name}... (type @ to mention)`}
                    maxLength={1200}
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
                          aria-label="Quick stickers"
                          className="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 shadow-sm hover:opacity-90"
                          style={{ background: theme.bubble }}
                        >
                          <Search className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading || Boolean(editingMsg)}
                          aria-label="Attach photo, video, or audio"
                          className="w-8 h-8 rounded-full ng-muted flex items-center justify-center hover:bg-white/10 disabled:opacity-40"
                        >
                          <ImagePlus className="w-4 h-4" />
                        </button>
                      </div>

                      <button
                        type="submit"
                        disabled={(!draft.trim() && !attachment) || sending || uploading}
                        aria-label={editingMsg ? 'Save edit' : 'Send message'}
                        className="h-9 px-5 rounded-full text-white text-xs font-semibold flex items-center justify-center shrink-0 disabled:opacity-45 shadow-sm"
                        style={{ background: theme.bubble }}
                      >
                        {editingMsg ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void startVoiceRecording()}
                        disabled={uploading || Boolean(editingMsg)}
                        aria-label="Record voice note"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
                      >
                        <Mic className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploading || Boolean(editingMsg)}
                        aria-label="Attach photo, video, or audio"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
                      >
                        <ImagePlus className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStickerTrayOpen((s) => !s);
                          setPlusMenuOpen(false);
                        }}
                        aria-label="Quick stickers"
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
                        aria-label="Group polls and themes"
                        className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>
                  )}
                </form>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create Group Poll Modal */}
      {pollOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPollOpen(false)}
        >
          <form
            onSubmit={submitPoll}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ng-surface border ng-border rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
                <h3 className="font-display text-base font-bold">Create Group Poll</h3>
              </div>
              <button type="button" onClick={() => setPollOpen(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              maxLength={160}
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder="Ask a question..."
              className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
            />
            <div className="space-y-2">
              {pollOptions.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    required={idx < 2}
                    maxLength={60}
                    value={opt}
                    onChange={(e) =>
                      setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    placeholder={`Option ${idx + 1}`}
                    className="flex-1 px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 ng-muted hover:text-rose-500"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              {pollOptions.length < 6 && (
                <button
                  type="button"
                  onClick={() => setPollOptions((prev) => [...prev, ''])}
                  className="text-xs font-semibold hover:underline"
                  style={{ color: 'var(--ng-brand-blue)' }}
                >
                  + Add option
                </button>
              )}
            </div>
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span>Allow multiple selections</span>
              <input
                type="checkbox"
                checked={pollMultiple}
                onChange={(e) => setPollMultiple(e.target.checked)}
                className="w-4 h-4 accent-[#0095f6]"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPollOpen(false)}
                className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!pollQuestion.trim() || pollOptions.filter((o) => o.trim()).length < 2 || sending}
                className="px-4 py-2 rounded-xl ng-btn-primary text-xs font-semibold disabled:opacity-45"
              >
                Post Poll
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Info & Messenger-inspired Customization Panel */}
      {infoOpen && (
        <div
          className="fixed inset-0 z-[75] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setInfoOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg h-[88vh] ng-surface border ng-border rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <CircleDetailsPanel
              group={group}
              members={members}
              messages={messages}
              sharedMedia={sharedMedia}
              pollMessages={pollMessages}
              user={user}
              canEditInfo={canEditInfo}
              isAdmin={isAdmin}
              isOwner={isOwner}
              onClose={() => setInfoOpen(false)}
              onOpenSearch={() => {
                setInfoOpen(false);
                setGroupSearchOpen(true);
              }}
              onNavigateProfile={onNavigateProfile}
              onOpenLightbox={onOpenLightbox}
              onGroupUpdated={(updated) => {
                setGroup(updated);
                onGroupUpdated(updated);
              }}
              onGroupLeftOrDeleted={onGroupLeftOrDeleted}
              onStartCall={onStartCall}
              onStartNewGroup={onStartNewGroup}
              onRefresh={fetchThread}
            />
          </div>
        </div>
      )}
    </div>
  );
}
