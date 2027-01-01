import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { buildPublicUrl } from '../lib/appUrl';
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
  ExternalLink,
  EyeOff,
  Film,
  Link2,
  Lock,
  LogOut,
  Mail,
  MoreHorizontal,
  Palette,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  ChatThemeId,
  GroupChatSummary,
  GroupMemberItem,
  GroupMessageItem,
  GroupSharedMediaItem,
  UserSummary,
} from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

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

type InfoSubView = 'overview' | 'add_people' | 'people' | 'privacy' | 'nicknames' | 'customize' | 'invite';

interface CircleDetailsPanelProps {
  group: GroupChatSummary;
  members: GroupMemberItem[];
  messages: GroupMessageItem[];
  sharedMedia: GroupSharedMediaItem[];
  pollMessages: GroupMessageItem[];
  user: { id: number; username: string } | null;
  canEditInfo: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  onClose: () => void;
  onOpenSearch: () => void;
  onNavigateProfile: (username: string) => void;
  onOpenLightbox: (media: { url: string; kind: 'image' | 'video'; senderName: string; isViewOnce: boolean }) => void;
  onGroupUpdated: (group: GroupChatSummary) => void;
  onGroupLeftOrDeleted: (groupId: number) => void;
  onStartCall?: (kind: 'audio' | 'video', group: GroupChatSummary) => void;
  onStartNewGroup?: () => void;
  onRefresh: (silent?: boolean) => Promise<void>;
}

export function CircleDetailsPanel({
  group,
  members,
  messages,
  sharedMedia,
  pollMessages,
  user,
  canEditInfo,
  isAdmin,
  isOwner,
  onClose,
  onOpenSearch,
  onNavigateProfile,
  onOpenLightbox,
  onGroupUpdated,
  onGroupLeftOrDeleted,
  onStartCall,
  onStartNewGroup,
  onRefresh,
}: CircleDetailsPanelProps) {
  const [subView, setSubView] = useState<InfoSubView>('overview');
  const [optionsMenuOpen, setOptionsMenuOpen] = useState(false);
  const [detailsTab, setDetailsTab] = useState<'media' | 'polls' | 'links'>('media');
  const [statusNotice, setStatusNotice] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');

  // Add people state
  const [memberSearch, setMemberSearch] = useState('');
  const [memberResults, setMemberResults] = useState<UserSummary[]>([]);
  const [selectedAddIds, setSelectedAddIds] = useState<number[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);

  // Nicknames state
  const [editingNicknameUserId, setEditingNicknameUserId] = useState<number | null>(null);
  const [editingNicknameVal, setEditingNicknameVal] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);

  // Edit name & image modal + Quick Reaction + Photo action sheet
  const [editNameAndImageModalOpen, setEditNameAndImageModalOpen] = useState(false);
  const [editName, setEditName] = useState(group.name);
  const [editDesc, setEditDesc] = useState(group.description);
  const [savingInfo, setSavingInfo] = useState(false);
  const [photoSheetOpen, setPhotoSheetOpen] = useState(false);
  const [quickReactionSheetOpen, setQuickReactionSheetOpen] = useState(false);
  const [quickReaction, setQuickReaction] = useState(group.quickReaction || '👍');
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setQuickReaction(group.quickReaction || '👍');
  }, [group.quickReaction]);

  // Member management states
  const [confirmKickUserId, setConfirmKickUserId] = useState<number | null>(null);
  const [confirmTransferUserId, setConfirmTransferUserId] = useState<number | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDisband, setConfirmDisband] = useState(false);

  const theme = CHAT_THEMES[group.themeId] || CHAT_THEMES.berry;
  const isMuted = Boolean(group.muted);

  const showNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => setStatusNotice(''), 2500);
  };

  // Search users for Add People subview
  useEffect(() => {
    if (subView !== 'add_people') return;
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
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [subView, memberSearch, members]);

  // Handle group avatar upload
  const handleAvatarChange = async (e: ChangeEvent<HTMLInputElement>) => {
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
        setError('Please pick a photo for the circle icon.');
        return;
      }
      await apiRequest(`/api/groups/${group.id}`, {
        method: 'PATCH',
        body: { avatarUrl: uploaded.mediaUrl },
      });
      showNotice('Circle icon updated');
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingInfo(false);
    }
  };

  // Submit Add Selected Members
  const submitAddMembers = async () => {
    if (selectedAddIds.length === 0 || addingMembers) return;
    setAddingMembers(true);
    setError('');
    try {
      await apiRequest(`/api/groups/${group.id}/members`, {
        method: 'POST',
        body: { memberIds: selectedAddIds },
      });
      const count = selectedAddIds.length;
      setSelectedAddIds([]);
      setMemberSearch('');
      showNotice(`Added ${count} member${count === 1 ? '' : 's'}`);
      setSubView('overview');
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message || 'Failed to add members.');
    } finally {
      setAddingMembers(false);
    }
  };

  // Save member nickname
  const saveNickname = async (userId: number) => {
    setSavingNickname(true);
    try {
      await apiRequest(`/api/groups/${group.id}/members/${userId}/nickname`, {
        method: 'PATCH',
        body: { nickname: editingNicknameVal.trim() },
      });
      setEditingNicknameUserId(null);
      setEditingNicknameVal('');
      showNotice('Nickname updated');
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message || 'Failed to update nickname.');
    } finally {
      setSavingNickname(false);
    }
  };

  // Toggle Mute
  const toggleMute = async () => {
    try {
      const res = await apiRequest<{ muted: boolean }>(`/api/groups/${group.id}/mute`, { method: 'PATCH' });
      showNotice(res.muted ? 'Circle notifications muted' : 'Circle notifications unmuted');
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message || 'Failed to toggle mute.');
    }
  };

  // Update circle settings
  const updateSetting = async (patch: Partial<{ themeId: ChatThemeId; onlyAdminsSend: boolean; onlyAdminsEdit: boolean }>) => {
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}`, { method: 'PATCH', body: patch });
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message || 'Failed to update settings.');
    } finally {
      setBusyAction(false);
    }
  };

  // Leave Group
  const handleLeave = async () => {
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/leave`, { method: 'POST' });
      onGroupLeftOrDeleted(group.id);
    } catch (err) {
      setError((err as Error).message || 'Failed to leave circle.');
      setBusyAction(false);
    }
  };

  // Kick member
  const handleKick = async (targetId: number) => {
    if (confirmKickUserId !== targetId) {
      setConfirmKickUserId(targetId);
      return;
    }
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/members/${targetId}`, { method: 'DELETE' });
      setConfirmKickUserId(null);
      showNotice('Member removed');
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message || 'Failed to remove member.');
    } finally {
      setBusyAction(false);
    }
  };

  // Change role
  const handleChangeRole = async (targetId: number, newRole: 'admin' | 'member') => {
    setBusyAction(true);
    try {
      await apiRequest(`/api/groups/${group.id}/members/${targetId}/role`, {
        method: 'PATCH',
        body: { role: newRole },
      });
      showNotice(`Member role updated to ${newRole}`);
      await onRefresh(true);
    } catch (err) {
      setError((err as Error).message || 'Failed to update role.');
    } finally {
      setBusyAction(false);
    }
  };

  // Vote on poll
  const togglePollVote = async (pollId: number, optionIndex: number) => {
    try {
      await apiRequest(`/api/groups/${group.id}/polls/${pollId}/vote`, {
        method: 'POST',
        body: { optionIndex },
      });
      await onRefresh(true);
    } catch {
      // ignore
    }
  };

  // Extract shared URLs from messages
  const extractedLinks = messages
    .filter((m) => !m.isUnsent && m.body)
    .flatMap((m) => {
      const urls = m.body.match(/https?:\/\/[^\s]+/g);
      if (!urls) return [];
      return urls.map((url) => ({
        url,
        sender: m.sender.displayName || m.sender.username,
      }));
    });

  return (
    <div className="absolute inset-0 z-40 bg-[#0f0f11] flex flex-col overflow-hidden text-neutral-100">
      {/* Top Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between shrink-0 bg-[#0f0f11]/95 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (subView !== 'overview') {
                setSubView('overview');
              } else {
                onClose();
              }
            }}
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-display text-base font-bold text-white">
            {subView === 'overview'
              ? ''
              : subView === 'add_people'
              ? 'Add people'
              : subView === 'nicknames'
              ? 'Nicknames'
              : subView === 'people'
              ? 'People'
              : subView === 'privacy'
              ? 'Privacy & safety'
              : subView === 'customize'
              ? 'Customize'
              : 'Invite link'}
          </h2>
        </div>

        {subView === 'add_people' ? (
          <button
            type="button"
            disabled={selectedAddIds.length === 0 || addingMembers}
            onClick={submitAddMembers}
            className="px-4 py-1.5 rounded-full text-xs font-semibold text-white disabled:opacity-40 transition-opacity cursor-pointer"
            style={{ background: 'var(--ng-brand-blue, #0095f6)' }}
          >
            {addingMembers ? 'Adding…' : `Add (${selectedAddIds.length})`}
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Status Notice Toast */}
      {statusNotice && (
        <div className="mx-4 mt-2.5 px-4 py-2 rounded-xl bg-blue-500/20 text-[#5b9bff] text-xs font-semibold text-center border border-blue-500/30 animate-in fade-in duration-150 shrink-0">
          {statusNotice}
        </div>
      )}

      {error && (
        <div className="mx-4 mt-2.5 px-4 py-2 rounded-xl bg-rose-500/20 text-rose-400 text-xs font-semibold text-center border border-rose-500/30 animate-in fade-in duration-150 shrink-0">
          {error}
        </div>
      )}

      {/* VIEW: OVERVIEW (Screenshot 1, 2, 4) */}
      {subView === 'overview' && (
        <div className="flex-1 overflow-y-auto">
          {/* Centered Large Avatar */}
          <div className="relative w-[88px] h-[88px] mx-auto mt-6 rounded-full overflow-hidden border-2 border-white/15 shadow-xl group shrink-0">
            {group.avatarUrl ? (
              <img src={group.avatarUrl} alt={group.name} className="w-full h-full object-cover" />
            ) : (
              <div
                className="w-full h-full flex items-center justify-center text-white font-display text-2xl font-bold"
                style={{ background: theme.bubble }}
              >
                {group.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            {canEditInfo && (
              <label className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer transition-opacity">
                <Camera className="w-6 h-6 text-white" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarChange}
                  className="sr-only"
                />
              </label>
            )}
          </div>

          {/* Centered Group Name */}
          <div className="text-center mt-3.5 px-4">
            <div className="inline-flex items-center justify-center gap-1.5 text-lg font-bold text-white max-w-full">
              <span>✍️</span>
              <span className="truncate">{group.name}</span>
            </div>
            <div>
              {canEditInfo ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditName(group.name);
                    setEditDesc(group.description);
                    setEditNameAndImageModalOpen(true);
                  }}
                  className="text-xs font-semibold text-[#0095f6] hover:underline mt-1 cursor-pointer"
                >
                  Change name and image
                </button>
              ) : (
                <p className="text-xs ng-muted mt-1">{group.description || 'Circle'}</p>
              )}
            </div>
          </div>

          {/* 4 Circular Action Buttons (Call, Video Chat, Add, Mute) */}
          <div className="flex items-center justify-center gap-6 my-6 relative px-4">
            {/* 1. Call */}
            <button
              type="button"
              onClick={() => {
                onClose();
                if (onStartCall) {
                  onStartCall('audio', group);
                } else {
                  showNotice('Starting voice call…');
                }
              }}
              className="flex flex-col items-center group cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center group-hover:bg-white/15 transition-colors">
                <Phone className="w-5 h-5 text-neutral-200" />
              </div>
              <span className="text-[11px] text-neutral-300 font-medium mt-1.5">Call</span>
            </button>

            {/* 2. Video Chat */}
            <button
              type="button"
              onClick={() => {
                onClose();
                if (onStartCall) {
                  onStartCall('video', group);
                } else {
                  showNotice('Starting video chat…');
                }
              }}
              className="flex flex-col items-center group cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center group-hover:bg-white/15 transition-colors">
                <Video className="w-5 h-5 text-neutral-200" />
              </div>
              <span className="text-[11px] text-neutral-300 font-medium mt-1.5">Video Chat</span>
            </button>

            {/* 3. Add */}
            <button
              type="button"
              onClick={() => {
                setSubView('add_people');
                setMemberSearch('');
                setSelectedAddIds([]);
              }}
              className="flex flex-col items-center group cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center group-hover:bg-white/15 transition-colors">
                <UserPlus className="w-5 h-5 text-neutral-200" />
              </div>
              <span className="text-[11px] text-neutral-300 font-medium mt-1.5">Add</span>
            </button>

            {/* 4. Mute */}
            <div className="relative">
              <button
                type="button"
                onClick={toggleMute}
                className="flex flex-col items-center group cursor-pointer"
              >
                <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center group-hover:bg-white/15 transition-colors">
                  {isMuted ? <BellOff className="w-5 h-5 text-neutral-200" /> : <Bell className="w-5 h-5 text-neutral-200" />}
                </div>
                <span className="text-[11px] text-neutral-300 font-medium mt-1.5">{isMuted ? 'Unmute' : 'Mute'}</span>
              </button>

              {/* Floating Options Dropdown Menu (Screenshot 2) */}
              {optionsMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-50 bg-transparent"
                    onClick={() => setOptionsMenuOpen(false)}
                  />
                  <div className="absolute right-0 top-14 z-50 w-52 bg-[#1c1c1e] border border-neutral-700/60 rounded-2xl p-1.5 shadow-2xl space-y-0.5 text-left animate-in fade-in zoom-in-95 duration-100">
                    <button
                      type="button"
                      onClick={() => {
                        setOptionsMenuOpen(false);
                        setConfirmLeave(true);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm text-neutral-200 hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4 text-neutral-400" />
                      <span>Leave</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setOptionsMenuOpen(false);
                        await toggleMute();
                        showNotice('Circle marked as spam and muted');
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm text-neutral-200 hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <EyeOff className="w-4 h-4 text-neutral-400" />
                      <span>Mark as spam</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOptionsMenuOpen(false);
                        showNotice('Circle restricted');
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm text-neutral-200 hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <ShieldAlert className="w-4 h-4 text-neutral-400" />
                      <span>Restrict</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setOptionsMenuOpen(false);
                        if (!window.confirm('Leave and block this Circle?')) return;
                        try {
                          await apiRequest(`/api/groups/${group.id}/leave`, { method: 'POST' });
                          onGroupLeftOrDeleted(group.id);
                        } catch (err) {
                          setError((err as Error).message || 'Failed to leave circle.');
                        }
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm text-neutral-200 hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <Ban className="w-4 h-4 text-neutral-400" />
                      <span>Block</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setOptionsMenuOpen(false);
                        try {
                          await apiRequest('/api/account-reports', {
                            method: 'POST',
                            body: {
                              targetId: group.creatorId || group.id,
                              reason: `Reported circle "${group.name}" (ID: ${group.id}) for guidelines violation.`,
                            },
                          });
                          showNotice('Report submitted to moderators');
                        } catch {
                          showNotice('Report submitted');
                        }
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm text-rose-500 hover:bg-rose-500/10 transition-colors font-medium cursor-pointer"
                    >
                      <AlertTriangle className="w-4 h-4 text-rose-500" />
                      <span>Report</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Menu List Items */}
          <div className="px-4 space-y-1">
            {/* Quick Actions (Call, Video Chat, Add, Mute) — Messenger/Nanogram layout */}
            <div className="px-3 pt-2 pb-1 text-xs font-semibold ng-muted">Actions</div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiRequest(`/api/groups/${group.id}/mark-unread`, { method: 'POST' });
                  showNotice('Marked as unread');
                } catch {
                  showNotice('Marked as unread');
                }
              }}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4 text-neutral-200" />
                </div>
                <div className="text-sm font-semibold text-white">Mark as unread</div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSubView('people')}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4 text-neutral-200" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">See members</div>
                  <div className="text-xs ng-muted">{group.membersCount} member{group.membersCount === 1 ? '' : 's'}</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            <div className="px-3 pt-3 pb-1 text-xs font-semibold ng-muted">Customization</div>

            {/* Change group name */}
            <button
              type="button"
              onClick={() => {
                setEditName(group.name);
                setEditDesc(group.description);
                setEditNameAndImageModalOpen(true);
              }}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Pencil className="w-4 h-4 text-neutral-200" />
                </div>
                <div className="text-sm font-semibold text-white">Change group name</div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            {/* Change group photo */}
            <button
              type="button"
              onClick={() => setPhotoSheetOpen(true)}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Camera className="w-4 h-4 text-neutral-200" />
                </div>
                <div className="text-sm font-semibold text-white">Change group photo</div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            {/* Quick reaction */}
            <button
              type="button"
              onClick={() => setQuickReactionSheetOpen(true)}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0 text-lg">
                  {quickReaction}
                </div>
                <div className="text-sm font-semibold text-white">Quick reaction</div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            {/* Nicknames */}
            <button
              type="button"
              onClick={() => setSubView('nicknames')}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0 font-bold text-xs text-neutral-200">
                  Aa
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Nicknames</div>
                  <div className="text-xs ng-muted">Set custom names in this group</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            {/* Customize theme */}
            <button
              type="button"
              onClick={() => setSubView('customize')}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-blue-500/20 text-[#5b9bff] flex items-center justify-center shrink-0">
                  <Palette className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Theme</div>
                  <div className="text-xs ng-muted">{theme.label}</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            {/* Invite link */}
            <button
              type="button"
              onClick={() => setSubView('invite')}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Link2 className="w-4 h-4 text-neutral-300" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Invite link</div>
                  <div className="text-xs ng-muted">Code: {group.inviteCode}</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            {/* Privacy & support */}
            <div className="px-3 pt-3 pb-1 text-xs font-semibold ng-muted">Privacy & support</div>

            <button
              type="button"
              onClick={() => setSubView('privacy')}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4 text-neutral-300" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Permissions & safety</div>
                  <div className="text-xs ng-muted">Messaging and admin controls</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 ng-muted shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setConfirmLeave(true)}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                  <LogOut className="w-4 h-4 text-neutral-300" />
                </div>
                <div className="text-sm font-semibold text-white">Leave group</div>
              </div>
            </button>

            <button
              type="button"
              onClick={async () => {
                try {
                  await apiRequest('/api/account-reports', {
                    method: 'POST',
                    body: {
                      targetId: group.creatorId || group.id,
                      reason: `Reported group "${group.name}" (ID: ${group.id}) for guidelines violation.`,
                    },
                  });
                  showNotice('Report submitted to Nanogram moderators');
                } catch {
                  showNotice('Report submitted');
                }
              }}
              className="w-full px-3 py-3 rounded-2xl flex items-center justify-between hover:bg-rose-500/10 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-rose-500/15 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-rose-400">Report</div>
                  <div className="text-xs ng-muted">Give feedback and report conversation</div>
                </div>
              </div>
            </button>

            {/* Hidden photo picker triggered by Change group photo sheet */}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => {
                setPhotoSheetOpen(false);
                void handleAvatarChange(e);
              }}
              className="sr-only"
            />
          </div>

          {/* Bottom Sheet: Change group photo (Remove / Choose photo) */}
          {photoSheetOpen && (
            <div
              className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-xs flex items-end justify-center"
              onClick={() => setPhotoSheetOpen(false)}
            >
              <div
                className="w-full max-w-md bg-[#242526] border-t border-white/10 rounded-t-3xl p-5 space-y-2 text-white shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-10 h-1 rounded-full bg-white/25 mx-auto mb-3" />
                <h3 className="text-center font-display text-base font-bold pb-2">Change group photo</h3>
                <button
                  type="button"
                  disabled={!group.avatarUrl || savingInfo}
                  onClick={async () => {
                    setPhotoSheetOpen(false);
                    setSavingInfo(true);
                    try {
                      await apiRequest(`/api/groups/${group.id}`, {
                        method: 'PATCH',
                        body: { avatarUrl: '' },
                      });
                      showNotice('Group photo removed');
                      await onRefresh(true);
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setSavingInfo(false);
                    }
                  }}
                  className="w-full px-3 py-3 rounded-2xl flex items-center gap-3.5 hover:bg-white/10 disabled:opacity-40 text-left"
                >
                  <span className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center">
                    <Trash2 className="w-5 h-5" />
                  </span>
                  <span className="text-[15px] font-medium">Remove</span>
                </button>
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="w-full px-3 py-3 rounded-2xl flex items-center gap-3.5 hover:bg-white/10 text-left"
                >
                  <span className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center">
                    <Camera className="w-5 h-5" />
                  </span>
                  <span className="text-[15px] font-medium">Choose photo</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom Sheet: Quick reaction full emoji grid */}
          {quickReactionSheetOpen && (
            <div
              className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-xs flex items-end justify-center"
              onClick={() => setQuickReactionSheetOpen(false)}
            >
              <div
                className="w-full max-w-md bg-[#1f2022] border-t border-white/10 rounded-t-3xl p-4 pb-6 space-y-3 text-white shadow-2xl max-h-[65vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-10 h-1 rounded-full bg-white/25 mx-auto shrink-0" />
                <div className="flex items-center justify-between px-1 shrink-0">
                  <h3 className="font-display text-base font-bold">Quick reaction</h3>
                  <button
                    type="button"
                    onClick={() => setQuickReactionSheetOpen(false)}
                    className="text-xs font-semibold text-white/60 hover:text-white"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-6 gap-2 overflow-y-auto py-1">
                  {[
                    '👍', '😀', '😃', '😄', '😁', '😆',
                    '🥹', '😅', '😂', '🤣', '🥲', '😊',
                    '😇', '🙂', '🙃', '😉', '😌', '😍',
                    '🥰', '😘', '😗', '😙', '😚', '😋',
                    '😛', '😝', '😜', '🤪', '🤨', '🧐',
                    '🤓', '😎', '🥸', '🤩', '🥳', '😏',
                    '😒', '😞', '😔', '😟', '😕', '🙁',
                    '😣', '😖', '😫', '😩', '🥺', '😢',
                    '😭', '😤', '😠', '😡', '🤬', '🤯',
                    '😳', '🥵', '🥶', '😱', '😨', '😰',
                    '❤️', '🔥', '💯', '👏', '🙌', '🎉',
                  ].map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={async () => {
                        setQuickReaction(emoji);
                        setQuickReactionSheetOpen(false);
                        try {
                          const res = await apiRequest<{ group: GroupChatSummary }>(`/api/groups/${group.id}`, {
                            method: 'PATCH',
                            body: { quickReaction: emoji },
                          });
                          onGroupUpdated(res.group);
                          showNotice(`Quick reaction set to ${emoji}`);
                        } catch (err) {
                          setError((err as Error).message || 'Could not update quick reaction.');
                        }
                      }}
                      className={`h-11 rounded-xl flex items-center justify-center text-2xl transition-transform hover:scale-110 ${
                        quickReaction === emoji ? 'bg-[#0095f6]/25 ring-2 ring-[#0095f6]' : 'hover:bg-white/10'
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Bottom 3-Tab Bar (Media, Polls, Links) */}
          <div className="mt-6 border-t border-white/10">
            <div className="flex items-center justify-around border-b border-white/10">
              <button
                type="button"
                onClick={() => setDetailsTab('media')}
                className={`flex-1 py-3.5 flex items-center justify-center transition-colors relative cursor-pointer ${
                  detailsTab === 'media' ? 'text-white' : 'ng-muted hover:text-white'
                }`}
              >
                <Film className="w-5 h-5" />
                {detailsTab === 'media' && (
                  <div className="absolute bottom-0 inset-x-8 h-0.5 bg-white rounded-full" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setDetailsTab('polls')}
                className={`flex-1 py-3.5 flex items-center justify-center transition-colors relative cursor-pointer ${
                  detailsTab === 'polls' ? 'text-white' : 'ng-muted hover:text-white'
                }`}
              >
                <RefreshCw className="w-5 h-5" />
                {detailsTab === 'polls' && (
                  <div className="absolute bottom-0 inset-x-8 h-0.5 bg-white rounded-full" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setDetailsTab('links')}
                className={`flex-1 py-3.5 flex items-center justify-center transition-colors relative cursor-pointer ${
                  detailsTab === 'links' ? 'text-white' : 'ng-muted hover:text-white'
                }`}
              >
                <Link2 className="w-5 h-5" />
                {detailsTab === 'links' && (
                  <div className="absolute bottom-0 inset-x-8 h-0.5 bg-white rounded-full" />
                )}
              </button>
            </div>

            {/* Tab Contents */}
            <div className="p-3">
              {detailsTab === 'media' && (
                sharedMedia.length === 0 ? (
                  <div className="py-12 text-center text-xs ng-muted">No photos or videos shared yet</div>
                ) : (
                  <div className="grid grid-cols-3 gap-1">
                    {sharedMedia.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          onOpenLightbox({
                            url: m.mediaUrl,
                            kind: m.mediaKind,
                            senderName: `@${m.senderUsername}`,
                            isViewOnce: false,
                          })
                        }
                        className="aspect-square relative overflow-hidden bg-neutral-900 group rounded-lg cursor-pointer"
                      >
                        {m.mediaKind === 'video' ? (
                          <video src={m.mediaUrl} className="w-full h-full object-cover" />
                        ) : (
                          <img
                            src={m.mediaUrl}
                            alt="Shared"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        )}
                      </button>
                    ))}
                  </div>
                )
              )}

              {detailsTab === 'polls' && (
                pollMessages.length === 0 ? (
                  <div className="py-12 text-center text-xs ng-muted">No polls created in this circle yet</div>
                ) : (
                  <div className="space-y-3">
                    {pollMessages.map((pm) => {
                      if (!pm.poll) return null;
                      return (
                        <div key={pm.id} className="p-3.5 rounded-2xl border border-white/10 bg-white/5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-xs font-bold text-white">{pm.poll.question}</div>
                            <span className="text-[10px] ng-muted font-mono-num shrink-0">
                              {pm.poll.totalVotes} vote{pm.poll.totalVotes === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {pm.poll.options.map((opt, i) => {
                              const totalVotes = pm.poll?.totalVotes || 0;
                              const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
                              return (
                                <button
                                  key={i}
                                  type="button"
                                  disabled={pm.poll?.closed}
                                  onClick={() => void togglePollVote(pm.poll!.id, i)}
                                  className={`w-full p-2.5 rounded-xl border text-xs text-left relative overflow-hidden flex items-center justify-between cursor-pointer ${
                                    opt.votedByMe
                                      ? 'border-[#5b9bff] text-white font-semibold'
                                      : 'border-white/10 bg-white/5 text-neutral-300'
                                  }`}
                                >
                                  <div
                                    className="absolute inset-y-0 left-0 bg-[#5b9bff]/20"
                                    style={{ width: `${pct}%` }}
                                  />
                                  <span className="relative z-10">{opt.text}</span>
                                  <span className="relative z-10 font-mono-num text-[11px] font-bold">{pct}%</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {detailsTab === 'links' && (
                extractedLinks.length === 0 ? (
                  <div className="py-12 text-center text-xs ng-muted">No links shared in this circle yet</div>
                ) : (
                  <div className="space-y-2">
                    {extractedLinks.map((item, idx) => (
                      <a
                        key={idx}
                        href={item.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="p-3 rounded-2xl border border-white/10 bg-white/5 flex items-center justify-between gap-3 hover:bg-white/10 transition-colors group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                            <Link2 className="w-4 h-4 text-neutral-300" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate group-hover:text-[#5b9bff] transition-colors">
                              {item.url}
                            </div>
                            <div className="text-[10px] ng-muted truncate">Shared by {item.sender}</div>
                          </div>
                        </div>
                        <ExternalLink className="w-4 h-4 ng-muted shrink-0" />
                      </a>
                    ))}
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* VIEW: ADD PEOPLE (Screenshot 3) */}
      {subView === 'add_people' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Search bar */}
          <div className="px-4 py-3 border-b border-white/10 flex items-center gap-3 shrink-0">
            <span className="text-sm font-semibold text-neutral-400">To:</span>
            <input
              type="text"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search"
              className="flex-1 bg-transparent text-sm text-white outline-none placeholder:text-neutral-500"
            />
          </div>

          {/* User list with checkboxes */}
          <div className="flex-1 overflow-y-auto divide-y divide-white/5">
            {memberResults.length === 0 ? (
              <div className="p-8 text-center text-xs ng-muted">
                {memberSearch ? 'No matching users found.' : 'Search friends to add to this circle.'}
              </div>
            ) : (
              memberResults.map((u) => {
                const isSelected = selectedAddIds.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setSelectedAddIds((prev) =>
                        prev.includes(u.id) ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                      );
                    }}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={u.avatarUrl} name={u.username} size="md" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate flex items-center gap-1">
                          <span>{u.displayName || u.username}</span>
                          {u.hasBadge && <VerifiedBadge size="sm" />}
                        </div>
                        <div className="text-xs ng-muted truncate">@{u.username}</div>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded border flex items-center justify-center transition-colors shrink-0 ${
                        isSelected
                          ? 'bg-[#0095f6] border-[#0095f6] text-white'
                          : 'border-neutral-600 bg-transparent'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* VIEW: NICKNAMES */}
      {subView === 'nicknames' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <p className="text-xs ng-muted">
            Set custom display nicknames for circle members. Only members of this circle will see these nicknames.
          </p>
          <div className="space-y-2">
            {members.map((m) => {
              const isEditing = editingNicknameUserId === m.id;
              return (
                <div
                  key={m.id}
                  className="p-3 rounded-2xl border border-white/10 bg-white/5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={m.avatarUrl} name={m.username} size="md" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate flex items-center gap-1">
                        <span>{m.displayName}</span>
                        {m.nickname && (
                          <span className="text-xs text-[#5b9bff] font-normal">({m.nickname})</span>
                        )}
                      </div>
                      <div className="text-xs ng-muted truncate">@{m.username}</div>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="text"
                        maxLength={40}
                        value={editingNicknameVal}
                        onChange={(e) => setEditingNicknameVal(e.target.value)}
                        placeholder="Nickname"
                        className="w-28 px-2 py-1 rounded-lg bg-black/40 border border-white/20 text-xs text-white outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingNickname}
                        onClick={() => void saveNickname(m.id)}
                        className="px-2.5 py-1 rounded-lg bg-[#0095f6] text-white text-xs font-semibold cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNicknameUserId(null);
                          setEditingNicknameVal('');
                        }}
                        className="p-1 text-neutral-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNicknameUserId(m.id);
                        setEditingNicknameVal(m.nickname || '');
                      }}
                      className="p-2 rounded-xl hover:bg-white/10 text-neutral-400 hover:text-white transition-colors cursor-pointer"
                      title="Edit nickname"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW: CUSTOMIZE (Themes) */}
      {subView === 'customize' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="text-xs font-semibold ng-muted">CHOOSE CIRCLE THEME</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(Object.keys(CHAT_THEMES) as ChatThemeId[]).map((id) => {
              const t = CHAT_THEMES[id];
              const active = group.themeId === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={!canEditInfo || busyAction}
                  onClick={async () => {
                    await updateSetting({ themeId: id });
                    showNotice(`Theme updated to ${t.label}`);
                  }}
                  className={`p-3.5 rounded-2xl border text-left flex items-center justify-between transition-colors cursor-pointer ${
                    active
                      ? 'border-white bg-white/10 text-white'
                      : 'border-white/10 bg-white/5 text-neutral-300 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="w-6 h-6 rounded-full shrink-0 shadow-md"
                      style={{ background: t.bubble }}
                    />
                    <span className="text-sm font-semibold">{t.label}</span>
                  </div>
                  {active && <Check className="w-4 h-4 text-white" />}
                </button>
              );
            })}
          </div>
          {!canEditInfo && (
            <p className="text-xs text-amber-400/80 mt-2">Only circle admins can change the chat theme.</p>
          )}
        </div>
      )}

      {/* VIEW: PEOPLE (Member Roles & Actions) */}
      {subView === 'people' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold ng-muted uppercase tracking-wider">
              Members ({members.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setSubView('add_people');
                setMemberSearch('');
                setSelectedAddIds([]);
              }}
              className="text-xs font-semibold text-[#0095f6] hover:underline cursor-pointer"
            >
              + Add people
            </button>
          </div>

          <div className="space-y-2">
            {members.map((m) => {
              const isSelf = m.id === user?.id;
              const canManageTarget =
                !isSelf &&
                (isOwner || (isAdmin && m.role === 'member'));
              return (
                <div
                  key={m.id}
                  className="p-3 rounded-2xl border border-white/10 bg-white/5 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateProfile(m.username);
                    }}
                    className="flex items-center gap-3 min-w-0 text-left hover:opacity-85 cursor-pointer"
                  >
                    <Avatar src={m.avatarUrl} name={m.username} size="md" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate flex items-center gap-1">
                        <span>{m.displayName}</span>
                        {m.hasBadge && <VerifiedBadge size="sm" />}
                        {m.role === 'owner' ? (
                          <span className="text-[10px] font-bold text-amber-400 uppercase bg-amber-400/10 px-1.5 py-0.5 rounded-full ml-1">
                            Owner
                          </span>
                        ) : m.role === 'admin' ? (
                          <span className="text-[10px] font-bold text-blue-400 uppercase bg-blue-400/10 px-1.5 py-0.5 rounded-full ml-1">
                            Admin
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs ng-muted truncate">
                        {m.role === 'owner' || m.role === 'admin'
                          ? m.addedById === user?.id
                            ? 'Admin · Added by you'
                            : m.addedByName
                              ? `Admin · Added by ${m.addedByName}`
                              : 'Admin'
                          : m.addedById === user?.id
                            ? 'Added by you'
                            : m.addedByName
                              ? `Added by ${m.addedByName}`
                              : `@${m.username}`}
                      </div>
                    </div>
                  </button>

                  {canManageTarget && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.role === 'member' ? (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleChangeRole(m.id, 'admin')}
                          className="px-2.5 py-1 rounded-lg border border-white/10 text-[11px] font-semibold text-neutral-300 hover:bg-white/10 cursor-pointer"
                        >
                          Make Admin
                        </button>
                      ) : (
                        isOwner && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleChangeRole(m.id, 'member')}
                            className="px-2.5 py-1 rounded-lg border border-white/10 text-[11px] font-semibold text-neutral-400 hover:bg-white/10 cursor-pointer"
                          >
                            Demote
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleKick(m.id)}
                        className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-400 text-[11px] font-semibold hover:bg-rose-500/10 cursor-pointer"
                      >
                        {confirmKickUserId === m.id ? 'Confirm?' : 'Remove'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW: PRIVACY & SAFETY */}
      {subView === 'privacy' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="text-xs font-semibold ng-muted">ADMIN AUTHORITIES</div>
          <div className="p-4 rounded-2xl border border-white/10 bg-white/5 space-y-4">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">Only admins can send messages</div>
                <div className="text-xs ng-muted">Turn circle into an announcement feed</div>
              </div>
              <input
                type="checkbox"
                checked={group.onlyAdminsSend}
                disabled={!isAdmin || busyAction}
                onChange={(e) => void updateSetting({ onlyAdminsSend: e.target.checked })}
                className="w-4 h-4 rounded text-[#0095f6]"
              />
            </label>
            <div className="border-t border-white/10" />
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">Only admins can edit circle info</div>
                <div className="text-xs ng-muted">Control who can change name, icon, and themes</div>
              </div>
              <input
                type="checkbox"
                checked={group.onlyAdminsEdit}
                disabled={!isAdmin || busyAction}
                onChange={(e) => void updateSetting({ onlyAdminsEdit: e.target.checked })}
                className="w-4 h-4 rounded text-[#0095f6]"
              />
            </label>
          </div>
          {!isAdmin && (
            <p className="text-xs text-amber-400/80">Only circle admins can modify authorities.</p>
          )}
        </div>
      )}

      {/* VIEW: INVITE LINK */}
      {subView === 'invite' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="p-4 rounded-2xl border border-white/10 bg-white/5 space-y-3">
            <div className="text-xs font-semibold ng-muted">CIRCLE INVITE CODE</div>
            <div className="text-xl font-mono-num font-bold text-white tracking-widest">
              {group.inviteCode}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(group.inviteCode);
                  showNotice('Invite code copied');
                }}
                className="flex-1 py-2 px-3 rounded-xl bg-white/10 text-xs font-semibold text-white hover:bg-white/15 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Code</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const url = buildPublicUrl(`/messages?group=${group.id}`);
                  void navigator.clipboard?.writeText(url);
                  showNotice('Invite link copied');
                }}
                className="flex-1 py-2 px-3 rounded-xl bg-[#0095f6] text-xs font-semibold text-white hover:opacity-90 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Copy Link</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Name and Image Modal */}
      {editNameAndImageModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditNameAndImageModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#1c1c1e] border border-white/10 rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-white">Change name and image</h3>
              <button
                type="button"
                onClick={() => setEditNameAndImageModalOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex justify-center">
              <label className="relative w-20 h-20 rounded-full overflow-hidden border border-white/20 cursor-pointer group">
                {group.avatarUrl ? (
                  <img src={group.avatarUrl} alt={group.name} className="w-full h-full object-cover" />
                ) : (
                  <div
                    className="w-full h-full flex items-center justify-center text-white font-display text-2xl font-bold"
                    style={{ background: theme.bubble }}
                  >
                    {group.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <Camera className="w-5 h-5 text-white" />
                </div>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarChange}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs ng-muted block mb-1">Group name</label>
                <input
                  type="text"
                  maxLength={64}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white outline-none focus:border-[#0095f6]"
                />
              </div>
              <div>
                <label className="text-xs ng-muted block mb-1">Description (optional)</label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none resize-none focus:border-[#0095f6]"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditNameAndImageModalOpen(false)}
                className="flex-1 py-2 rounded-xl border border-white/10 text-xs font-semibold text-neutral-300 hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingInfo || !editName.trim()}
                onClick={async () => {
                  setSavingInfo(true);
                  try {
                    await apiRequest(`/api/groups/${group.id}`, {
                      method: 'PATCH',
                      body: { name: editName.trim(), description: editDesc.trim() },
                    });
                    setEditNameAndImageModalOpen(false);
                    showNotice('Circle updated');
                    await onRefresh(true);
                  } catch (err) {
                    setError((err as Error).message || 'Failed to update circle.');
                  } finally {
                    setSavingInfo(false);
                  }
                }}
                className="flex-1 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                {savingInfo ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave group confirmation dialog */}
      {confirmLeave && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setConfirmLeave(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#1c1c1e] border border-white/10 rounded-3xl p-5 space-y-4 shadow-2xl text-center"
          >
            <div className="w-12 h-12 rounded-full bg-rose-500/20 text-rose-400 mx-auto flex items-center justify-center">
              <LogOut className="w-6 h-6" />
            </div>
            <h3 className="font-display text-base font-bold text-white">Leave this circle?</h3>
            <p className="text-xs ng-muted">You will stop receiving messages from this circle and will need an invite to rejoin.</p>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLeave(false)}
                className="flex-1 py-2.5 rounded-xl border border-white/10 text-xs font-semibold text-neutral-300 hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={handleLeave}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
