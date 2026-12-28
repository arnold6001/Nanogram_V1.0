import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Archive,
  AtSign,
  Bookmark,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  Clapperboard,
  Copy,
  Film,
  Flag,
  Grid3X3,
  Heart,
  Menu,
  MessageCircle,
  Plus,
  Repeat2,
  Share2,
  ShieldOff,
  Sparkles,
  Star,
  Trash2,
  UserPlus,
  UserSquare2,
  X,
} from 'lucide-react';
import { AddAccountModal } from '../components/AddAccountModal';
import { Avatar } from '../components/Avatar';
import { ChronicleViewer } from '../components/ChronicleViewer';
import { MediaFrame } from '../components/MediaFrame';
import { UserListModal } from '../components/UserListModal';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import type {
  ChronicleGroup,
  ChronicleHighlight,
  LinkedAccountItem,
  PostItem,
  UserProfile,
  UserSummary,
} from '../types';

interface ProfilePageProps {
  username: string;
  onNavigate: (path: string) => void;
  onStartMessage: (userId: number) => void;
  onOpenCreate?: (mode: 'post' | 'chronicle' | 'insight') => void;
}

interface FollowRequest {
  id: number;
  createdAt: number;
  user: { id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean };
}

interface ArchiveChronicle {
  id: number;
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  audience: 'public' | 'close_friends';
  createdAt: number;
  isExpired: boolean;
  reactionsCount: number;
  commentsCount: number;
}

export function ProfilePage({ username, onNavigate, onStartMessage, onOpenCreate }: ProfilePageProps) {
  const { signIn, updateUser, user: currentUser } = useAuth();
  const { preferences } = usePreferences();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [insights, setInsights] = useState<PostItem[]>([]);
  const [reposts, setReposts] = useState<PostItem[]>([]);
  const [repostsLoaded, setRepostsLoaded] = useState(false);
  const [repostsLoading, setRepostsLoading] = useState(false);
  const [tagged, setTagged] = useState<PostItem[]>([]);
  const [taggedLoaded, setTaggedLoaded] = useState(false);
  const [taggedLoading, setTaggedLoading] = useState(false);
  const [archiveItems, setArchiveItems] = useState<ArchiveChronicle[]>([]);
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [highlights, setHighlights] = useState<ChronicleHighlight[]>([]);
  const [activeHighlightIdx, setActiveHighlightIdx] = useState<number | null>(null);
  const [newHighlightOpen, setNewHighlightOpen] = useState(false);
  const [highlightTitle, setHighlightTitle] = useState('');
  const [selectedChronicleIds, setSelectedChronicleIds] = useState<number[]>([]);
  const [creatingHighlight, setCreatingHighlight] = useState(false);

  const [suggestedUsers, setSuggestedUsers] = useState<UserSummary[]>([]);
  const [showDiscover, setShowDiscover] = useState(true);
  const [dismissedSuggestedIds, setDismissedSuggestedIds] = useState<number[]>([]);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [linkedAccounts, setLinkedAccounts] = useState<LinkedAccountItem[]>([]);
  const [linkedLoading, setLinkedLoading] = useState(false);
  const [switchingAccountId, setSwitchingAccountId] = useState<number | null>(null);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [accountError, setAccountError] = useState('');

  useEffect(() => {
    if (!accountSheetOpen || !currentUser) return;
    let active = true;
    setLinkedLoading(true);
    setAccountError('');
    apiRequest<{ accounts: LinkedAccountItem[] }>('/api/auth/linked-accounts')
      .then((res) => {
        if (active) setLinkedAccounts(res.accounts || []);
      })
      .catch((err) => {
        if (active) setAccountError((err as Error).message || 'Could not load linked profiles.');
      })
      .finally(() => {
        if (active) setLinkedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountSheetOpen, currentUser]);

  const handleSwitchAccount = async (targetUserId: number) => {
    if (switchingAccountId || !currentUser || targetUserId === currentUser.id) return;
    setSwitchingAccountId(targetUserId);
    setAccountError('');
    try {
      const res = await apiRequest<{
        token: string;
        user: typeof currentUser;
        accounts: LinkedAccountItem[];
      }>('/api/auth/linked-accounts/switch', {
        method: 'POST',
        body: { targetUserId },
      });
      signIn(res.token, res.user);
      setLinkedAccounts(res.accounts || []);
      setAccountSheetOpen(false);
      onNavigate(`/profile/${encodeURIComponent(res.user.username)}`);
    } catch (err) {
      setAccountError((err as Error).message || 'Could not switch profile.');
    } finally {
      setSwitchingAccountId(null);
    }
  };

  const handleUnlinkAccount = async (targetUserId: number) => {
    setAccountError('');
    try {
      const res = await apiRequest<{ accounts: LinkedAccountItem[] }>(
        `/api/auth/linked-accounts/${targetUserId}`,
        { method: 'DELETE' }
      );
      setLinkedAccounts(res.accounts || []);
    } catch (err) {
      setAccountError((err as Error).message || 'Could not remove linked profile.');
    }
  };

  const [tab, setTab] = useState<'posts' | 'reposts' | 'insights' | 'tagged' | 'archive'>('posts');
  const [followListModal, setFollowListModal] = useState<'followers' | 'following' | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [followRequests, setFollowRequests] = useState<FollowRequest[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmDeleteChronicleId, setConfirmDeleteChronicleId] = useState<number | null>(null);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [gridSort, setGridSort] = useState<'latest' | 'liked' | 'discussed'>('latest');
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'hate_or_abuse' | 'impersonation' | 'other'>('other');
  const [actionBusy, setActionBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, hlRes] = await Promise.all([
        apiRequest<{
          profile: UserProfile;
          posts: PostItem[];
          insights: PostItem[];
        }>(`/api/users/${encodeURIComponent(username)}`),
        apiRequest<{ highlights: ChronicleHighlight[] }>(
          `/api/users/${encodeURIComponent(username)}/highlights`
        ).catch(() => ({ highlights: [] })),
      ]);
      setProfile(res.profile);
      setPosts(res.posts);
      setInsights(res.insights);
      setHighlights(hlRes.highlights);
      setReposts([]);
      setRepostsLoaded(false);
      setTagged([]);
      setTaggedLoaded(false);
      setArchiveItems([]);
      setArchiveLoaded(false);
      setEditName(res.profile.displayName);
      setEditBio(res.profile.bio);
      if (res.profile.isSelf) {
        const [requestRes, suggestedRes] = await Promise.all([
          apiRequest<{ requests: FollowRequest[] }>('/api/follow-requests').catch(() => ({ requests: [] })),
          apiRequest<{ users: UserSummary[] }>('/api/users/suggested').catch(() => ({ users: [] })),
        ]);
        setFollowRequests(requestRes.requests);
        setSuggestedUsers(suggestedRes.users);
      } else {
        setFollowRequests([]);
        setSuggestedUsers([]);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (tab !== 'reposts' || repostsLoaded || !profile) return;
    let cancelled = false;
    setRepostsLoading(true);
    apiRequest<{ posts: PostItem[] }>(`/api/users/${encodeURIComponent(profile.username)}/reposts`)
      .then((res) => {
        if (!cancelled) {
          setReposts(res.posts);
          setRepostsLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setReposts([]);
      })
      .finally(() => {
        if (!cancelled) setRepostsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, repostsLoaded, profile]);

  useEffect(() => {
    if (tab !== 'tagged' || taggedLoaded || !profile) return;
    let cancelled = false;
    setTaggedLoading(true);
    apiRequest<{ posts: PostItem[] }>(`/api/users/${encodeURIComponent(profile.username)}/tagged`)
      .then((res) => {
        if (!cancelled) {
          setTagged(res.posts);
          setTaggedLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setTagged([]);
      })
      .finally(() => {
        if (!cancelled) setTaggedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, taggedLoaded, profile]);

  const ensureArchiveLoaded = useCallback(async () => {
    if (archiveLoaded || !profile?.isSelf) return;
    setArchiveLoading(true);
    try {
      const res = await apiRequest<{ items: ArchiveChronicle[] }>('/api/chronicles/archive');
      setArchiveItems(res.items);
      setArchiveLoaded(true);
    } catch {
      setArchiveItems([]);
    } finally {
      setArchiveLoading(false);
    }
  }, [archiveLoaded, profile]);

  useEffect(() => {
    if (tab === 'archive' || newHighlightOpen) {
      void ensureArchiveLoaded();
    }
  }, [tab, newHighlightOpen, ensureArchiveLoaded]);

  const deleteArchiveChronicle = async (id: number) => {
    if (confirmDeleteChronicleId !== id) {
      setConfirmDeleteChronicleId(id);
      return;
    }
    setConfirmDeleteChronicleId(null);
    try {
      await apiRequest(`/api/chronicles/${id}`, { method: 'DELETE' });
      setArchiveItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCreateHighlight = async (e: FormEvent) => {
    e.preventDefault();
    if (!highlightTitle.trim() || selectedChronicleIds.length === 0) return;
    setCreatingHighlight(true);
    setError('');
    try {
      await apiRequest('/api/highlights', {
        method: 'POST',
        body: { title: highlightTitle.trim(), chronicleIds: selectedChronicleIds },
      });
      setNewHighlightOpen(false);
      setHighlightTitle('');
      setSelectedChronicleIds([]);
      const hlRes = await apiRequest<{ highlights: ChronicleHighlight[] }>(
        `/api/users/${encodeURIComponent(username)}/highlights`
      );
      setHighlights(hlRes.highlights);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreatingHighlight(false);
    }
  };

  const handleToggleNantag = async () => {
    if (!profile || profile.isSelf) return;
    try {
      const res = await apiRequest<{
        isNantagged: boolean;
        followStatus: 'none' | 'pending' | 'following';
        nantaggersCount: number;
      }>(`/api/nantag/${profile.id}`, { method: 'POST' });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              isNantagged: res.isNantagged,
              followStatus: res.followStatus,
              nantaggersCount: res.nantaggersCount,
            }
          : prev
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleFollowSuggested = async (target: UserSummary) => {
    try {
      const res = await apiRequest<{ isNantagged: boolean; followStatus: 'none' | 'pending' | 'following' }>(
        `/api/nantag/${target.id}`,
        { method: 'POST' }
      );
      setSuggestedUsers((prev) =>
        prev.map((u) =>
          u.id === target.id ? { ...u, isNantagged: res.isNantagged, followStatus: res.followStatus } : u
        )
      );
      if (profile?.isSelf && res.isNantagged) {
        setProfile((prev) => (prev ? { ...prev, nantagCount: prev.nantagCount + 1 } : prev));
      }
    } catch {
      // ignore
    }
  };

  const decideFollowRequest = async (request: FollowRequest, action: 'accept' | 'reject') => {
    setActionBusy(true);
    setError('');
    try {
      await apiRequest(`/api/follow-requests/${request.id}`, {
        method: 'PATCH',
        body: { action },
      });
      setFollowRequests((prev) => prev.filter((item) => item.id !== request.id));
      if (action === 'accept') {
        setProfile((prev) => (prev ? { ...prev, nantaggersCount: prev.nantaggersCount + 1 } : prev));
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const blockProfile = async () => {
    if (!profile) return;
    if (!confirmBlock) {
      setConfirmBlock(true);
      return;
    }
    setConfirmBlock(false);
    setActionBusy(true);
    try {
      await apiRequest(`/api/users/${profile.id}/block`, { method: 'POST' });
      onNavigate('/search');
    } catch (err) {
      setError((err as Error).message);
      setActionBusy(false);
    }
  };

  const submitProfileReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setActionBusy(true);
    setError('');
    try {
      await apiRequest(`/api/users/${profile.id}/report`, {
        method: 'POST',
        body: { reason: reportReason },
      });
      setReportOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await apiRequest<{ avatarUrl: string }>('/api/profile/avatar', {
        method: 'POST',
        body: formData,
      });
      setProfile({ ...profile, avatarUrl: res.avatarUrl });
      updateUser({ avatarUrl: res.avatarUrl });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ displayName: string; bio: string }>('/api/profile', {
        method: 'PATCH',
        body: { displayName: editName.trim(), bio: editBio.trim() },
      });
      setProfile({ ...profile, displayName: res.displayName, bio: res.bio });
      updateUser({ displayName: res.displayName, bio: res.bio });
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const rawActiveItems =
    tab === 'posts' ? posts : tab === 'reposts' ? reposts : tab === 'insights' ? insights : tagged;
  const activeItems = useMemo(() => {
    const copy = [...rawActiveItems];
    if (gridSort === 'liked') {
      copy.sort((a, b) => b.likesCount - a.likesCount || b.createdAt - a.createdAt);
    } else if (gridSort === 'discussed') {
      copy.sort((a, b) => b.commentsCount - a.commentsCount || b.createdAt - a.createdAt);
    } else {
      copy.sort((a, b) => b.createdAt - a.createdAt);
    }
    return copy;
  }, [rawActiveItems, gridSort]);

  const totalLikesReceived = useMemo(
    () => [...posts, ...insights].reduce((sum, item) => sum + (item.likesCount || 0), 0),
    [posts, insights]
  );

  const memberSinceLabel = useMemo(() => {
    if (!profile?.createdAt) return '';
    try {
      return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(
        new Date(profile.createdAt)
      );
    } catch {
      return '';
    }
  }, [profile?.createdAt]);

  const visibleSuggested = suggestedUsers.filter((u) => !dismissedSuggestedIds.includes(u.id));

  if (loading) {
    return <div className="max-w-3xl mx-auto p-10 text-center text-sm ng-muted">Loading profile...</div>;
  }

  if (!profile) {
    return (
      <div className="max-w-md mx-auto p-10 text-center space-y-3">
        <p className="text-sm ng-muted">{error || 'Profile not found.'}</p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="px-4 py-2 rounded-xl text-sm font-semibold ng-btn-primary"
        >
          Back home
        </button>
      </div>
    );
  }

  const profileShareUrl = `${window.location.origin}/profile/${encodeURIComponent(profile.username)}`;

  const handleCopyProfileLink = async () => {
    try {
      await navigator.clipboard.writeText(profileShareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleNativeShareProfile = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${profile.displayName} (@${profile.username}) on Nanogram`,
          text: profile.bio || `Check out @${profile.username} on Nanogram`,
          url: profileShareUrl,
        });
        return;
      } catch {
        // cancelled
      }
    }
    await handleCopyProfileLink();
  };

  const highlightViewerGroups: ChronicleGroup[] = highlights
    .filter((h) => h.items.length > 0)
    .map((h) => ({
      user: {
        id: profile.id,
        username: h.title,
        displayName: h.title,
        avatarUrl: h.coverUrl || profile.avatarUrl,
        hasBadge: profile.hasBadge,
      },
      items: h.items,
    }));

  return (
    <div className="max-w-4xl mx-auto pb-8 space-y-5">
      {/* Nanogram Profile Top Header matching layout */}
      <header className="px-3 pt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => (onOpenCreate ? onOpenCreate('post') : onNavigate('/'))}
          aria-label="Create post"
          className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Plus className="w-6 h-6" strokeWidth={2} />
        </button>

        <button
          type="button"
          onClick={() => (profile.isSelf ? setAccountSheetOpen(true) : undefined)}
          className="inline-flex items-center gap-1.5 font-display text-xl font-bold tracking-tight min-w-0 max-w-[60%]"
        >
          <span className="truncate">{profile.username}</span>
          {profile.hasBadge && <VerifiedBadge size="sm" />}
          {profile.isSelf && <ChevronDown className="w-4 h-4 ng-muted shrink-0" />}
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/echoes')}
            aria-label="Open Echoes"
            title="Echoes"
            className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
          >
            <AtSign className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/settings')}
            aria-label="Open Settings and activity"
            title="Settings and activity"
            className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Menu className="w-6 h-6" />
          </button>
        </div>
      </header>

      <div className="px-4 space-y-5">
        {/* Avatar + Display Name + 3 Stacked Stat Columns */}
        <section className="flex items-center gap-5 sm:gap-9">
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setAvatarPreviewOpen(true)}
              aria-label={`View ${profile.displayName}'s profile picture`}
              className="rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500 active:scale-95 transition-transform"
            >
              <Avatar src={profile.avatarUrl} name={profile.displayName} size="xl" ring />
            </button>
            {profile.isSelf && (
              <label
                title="Update profile picture"
                className="absolute bottom-0 right-0 w-8 h-8 rounded-full ng-btn-primary border-2 flex items-center justify-center cursor-pointer"
                style={{ borderColor: 'var(--ng-bg)' }}
              >
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarUpload}
                  className="sr-only"
                />
                <Plus className="w-4 h-4" strokeWidth={2.5} />
              </label>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="text-base font-bold truncate">{profile.displayName}</div>
            <div className="grid grid-cols-3 gap-2 max-w-xs">
              <div>
                <div className="text-lg font-bold font-mono-num leading-tight">
                  {formatCount(profile.postsCount + profile.insightsCount)}
                </div>
                <div className="text-xs ng-muted">posts</div>
              </div>
              <button
                type="button"
                onClick={() => setFollowListModal('followers')}
                className="text-left hover:opacity-75 transition-opacity"
              >
                <div className="text-lg font-bold font-mono-num leading-tight">
                  {formatCount(profile.nantaggersCount)}
                </div>
                <div className="text-xs ng-muted">nantaggers</div>
              </button>
              <button
                type="button"
                onClick={() => setFollowListModal('following')}
                className="text-left hover:opacity-75 transition-opacity"
              >
                <div className="text-lg font-bold font-mono-num leading-tight">
                  {formatCount(profile.nantagCount)}
                </div>
                <div className="text-xs ng-muted">nantag</div>
              </button>
            </div>
          </div>
        </section>

        {/* Bio + quiet metadata */}
        <div className="space-y-1">
          {profile.bio ? (
            <p className="text-sm leading-relaxed max-w-xl">{profile.bio}</p>
          ) : (
            profile.isSelf && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="text-sm font-semibold hover:underline"
                style={{ color: 'var(--ng-brand-blue)' }}
              >
                Add your bio
              </button>
            )
          )}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs ng-muted">
            {memberSinceLabel && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                Joined {memberSinceLabel}
              </span>
            )}
            {!preferences.hideLikeCounts && totalLikesReceived > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Heart className="w-3.5 h-3.5" />
                  <span className="font-mono-num">{formatCount(totalLikesReceived)}</span> likes
                </span>
              </>
            )}
            {preferences.profileType !== 'personal' && profile.isSelf && (
              <>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{preferences.profileType}</span>
              </>
            )}
          </div>
        </div>

        {/* Action Row matching layout */}
        <div className="flex items-center gap-2">
          {profile.isSelf ? (
            <>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold ng-surface-alt border ng-border min-h-[42px]"
              >
                Edit profile
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold ng-surface-alt border ng-border min-h-[42px]"
              >
                Share profile
              </button>
              <button
                type="button"
                onClick={() => setShowDiscover((v) => !v)}
                aria-label="Toggle Discover people"
                className="min-w-[42px] min-h-[42px] rounded-xl ng-surface-alt border ng-border flex items-center justify-center"
              >
                <UserPlus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/saved')}
                aria-label="Saved posts"
                className="min-w-[42px] min-h-[42px] rounded-xl ng-surface-alt border ng-border flex items-center justify-center"
              >
                <Bookmark className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleToggleNantag}
                disabled={actionBusy}
                className={`flex-1 py-2.5 rounded-xl text-sm font-semibold min-h-[42px] ${
                  profile.isNantagged || profile.followStatus === 'pending'
                    ? 'ng-surface-alt border ng-border'
                    : 'ng-btn-primary'
                }`}
              >
                {profile.followStatus === 'pending'
                  ? 'Requested'
                  : profile.isNantagged
                    ? 'Nantagged'
                    : profile.isPrivate
                      ? 'Request to Nantag'
                      : 'Nantag'}
              </button>
              <button
                type="button"
                onClick={() => onStartMessage(profile.id)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold ng-surface-alt border ng-border flex items-center justify-center gap-1.5 min-h-[42px]"
              >
                <MessageCircle className="w-4 h-4" />
                Message
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                aria-label="Share profile"
                className="min-w-[42px] min-h-[42px] rounded-xl ng-surface-alt border ng-border flex items-center justify-center"
              >
                <Share2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={blockProfile}
                aria-label={confirmBlock ? 'Confirm block' : 'Block account'}
                className={
                  confirmBlock
                    ? 'px-3 min-h-[42px] rounded-xl bg-rose-600 text-white text-xs font-semibold'
                    : 'min-w-[42px] min-h-[42px] rounded-xl ng-surface-alt border ng-border flex items-center justify-center'
                }
              >
                {confirmBlock ? 'Block?' : <ShieldOff className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                aria-label="Report account"
                className="min-w-[42px] min-h-[42px] rounded-xl ng-surface-alt border ng-border flex items-center justify-center"
              >
                <Flag className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Discover People Carousel */}
        {profile.isSelf && showDiscover && visibleSuggested.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Discover people</h2>
              <button
                type="button"
                onClick={() => onNavigate('/search')}
                className="text-xs font-semibold"
                style={{ color: 'var(--ng-brand-blue)' }}
              >
                See all
              </button>
            </div>
            <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
              {visibleSuggested.slice(0, 8).map((person) => (
                <div
                  key={person.id}
                  className="relative w-[148px] shrink-0 ng-surface border ng-border rounded-2xl p-3.5 flex flex-col items-center text-center gap-2"
                >
                  <button
                    type="button"
                    aria-label={`Dismiss ${person.displayName}`}
                    onClick={() => setDismissedSuggestedIds((prev) => [...prev, person.id])}
                    className="absolute top-2 right-2 p-1 ng-muted hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
                    className="flex flex-col items-center gap-1.5 min-w-0 w-full"
                  >
                    <Avatar src={person.avatarUrl} name={person.displayName} size="lg" />
                    <div className="text-xs font-semibold truncate w-full">{person.displayName}</div>
                    <div className="text-[11px] ng-muted truncate w-full">@{person.username}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleFollowSuggested(person)}
                    className={`w-full py-1.5 rounded-lg text-xs font-semibold min-h-[34px] ${
                      person.isNantagged || person.followStatus === 'pending'
                        ? 'ng-surface-alt border ng-border'
                        : 'ng-btn-primary'
                    }`}
                  >
                    {person.followStatus === 'pending'
                      ? 'Requested'
                      : person.isNantagged
                        ? 'Nantagged'
                        : 'Nantag'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Chronicle Highlights Row */}
        {(profile.isSelf || highlights.length > 0) && (
          <section className="flex items-start gap-4 overflow-x-auto no-scrollbar py-1">
            {profile.isSelf && (
              <button
                type="button"
                onClick={() => setNewHighlightOpen(true)}
                className="flex flex-col items-center gap-1.5 shrink-0 w-[72px]"
              >
                <span className="w-[66px] h-[66px] rounded-full border border-current/40 flex items-center justify-center">
                  <Plus className="w-7 h-7" strokeWidth={1.6} />
                </span>
                <span className="text-xs font-medium truncate w-full text-center">New</span>
              </button>
            )}
            {highlights.map((hl, idx) => (
              <button
                key={hl.id}
                type="button"
                onClick={() => setActiveHighlightIdx(idx)}
                className="flex flex-col items-center gap-1.5 shrink-0 w-[72px]"
              >
                <span className="w-[66px] h-[66px] rounded-full p-0.5 border ng-border overflow-hidden">
                  {hl.coverUrl ? (
                    <img
                      src={hl.coverUrl}
                      alt={hl.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-full h-full rounded-full ng-surface-alt flex items-center justify-center text-xs font-bold">
                      {hl.title.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </span>
                <span className="text-xs font-medium truncate w-full text-center">{hl.title}</span>
              </button>
            ))}
          </section>
        )}

        {profile.isSelf && followRequests.length > 0 && (
          <section className="ng-surface border ng-border rounded-2xl p-4 space-y-3">
            <h2 className="font-display font-bold">Follow requests ({followRequests.length})</h2>
            {followRequests.map((request) => (
              <div key={request.id} className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${request.user.username}`)}
                  className="flex items-center gap-2 min-w-0 text-left"
                >
                  <Avatar src={request.user.avatarUrl} name={request.user.displayName} size="xs" />
                  <span className="text-sm font-semibold truncate">@{request.user.username}</span>
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => decideFollowRequest(request, 'accept')}
                    className="p-2 rounded-lg text-white disabled:opacity-50"
                    style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                    aria-label="Accept follow request"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => decideFollowRequest(request, 'reject')}
                    className="p-2 rounded-lg border ng-border disabled:opacity-50"
                    aria-label="Decline follow request"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}

        {profile.isPrivate && !profile.canViewPosts && (
          <div className="ng-surface border ng-border rounded-2xl p-8 text-center space-y-2">
            <h2 className="font-display font-bold">This account is private</h2>
            <p className="text-sm ng-muted">Send a follow request to see this member's posts.</p>
          </div>
        )}
      </div>

      {/* Tabs: Posts | Reposts | Insights | Tagged | Archive */}
      <div className="space-y-3">
        <div className="grid grid-cols-5 border-t ng-border">
          {(
            [
              { id: 'posts', icon: Grid3X3, label: 'Posts' },
              { id: 'reposts', icon: Repeat2, label: 'Reposts' },
              { id: 'insights', icon: Clapperboard, label: 'Insights' },
              { id: 'tagged', icon: UserSquare2, label: 'Tagged' },
              ...(profile.isSelf ? [{ id: 'archive' as const, icon: Archive, label: 'Archive' }] : []),
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-center gap-1.5 py-3 border-t-2 -mt-px transition-colors min-h-[46px] ${
                  active ? 'border-current' : 'border-transparent ng-muted'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.3 : 1.8} />
                <span className="hidden sm:inline text-xs font-semibold">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="px-4">
          {tab === 'archive' ? (
            archiveLoading ? (
              <div className="py-16 text-center text-sm ng-muted">Loading Chronicle archive...</div>
            ) : archiveItems.length === 0 ? (
              <div className="py-16 text-center text-sm ng-muted">
                Your past and active Chronicles will appear here.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
                {archiveItems.map((item) => (
                  <div
                    key={item.id}
                    className="group relative aspect-[9/14] rounded-xl overflow-hidden bg-black/10 border ng-border"
                  >
                    <MediaFrame
                      src={item.mediaUrl}
                      kind={item.mediaKind}
                      alt={item.caption || 'Archived Chronicle'}
                      controls={false}
                    />
                    <div className="absolute top-2 left-2 flex items-center gap-1">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold text-white ${
                          item.isExpired ? 'bg-black/70' : 'bg-emerald-600/90'
                        }`}
                      >
                        {item.isExpired ? 'Archived' : 'Live'}
                      </span>
                      {item.audience === 'close_friends' && (
                        <span className="w-5 h-5 rounded-full bg-emerald-500/90 text-white flex items-center justify-center">
                          <Star className="w-3 h-3 fill-white" />
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteArchiveChronicle(item.id)}
                      aria-label={confirmDeleteChronicleId === item.id ? 'Confirm delete Chronicle' : 'Delete Chronicle'}
                      className={
                        confirmDeleteChronicleId === item.id
                          ? 'absolute top-2 right-2 px-2 h-7 rounded-lg bg-rose-600 text-white text-[10px] font-bold'
                          : 'absolute top-2 right-2 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-rose-600'
                      }
                    >
                      {confirmDeleteChronicleId === item.id ? 'Delete?' : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                    <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent text-white text-[10px]">
                      <div className="flex items-center justify-between text-white/80 font-mono-num">
                        <span>{formatRelativeTime(item.createdAt)}</span>
                        <span>{item.reactionsCount} · {item.commentsCount}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (tab === 'tagged' && taggedLoading) || (tab === 'reposts' && repostsLoading) ? (
            <div className="py-16 text-center text-sm ng-muted">Loading...</div>
          ) : activeItems.length === 0 ? (
            <div className="py-14 text-center space-y-3">
              <p className="font-display text-lg font-bold">
                {tab === 'posts'
                  ? 'Create your first post'
                  : tab === 'reposts'
                    ? 'No reposts yet'
                    : tab === 'insights'
                      ? 'No Insights shared yet'
                      : `No posts tagging @${profile.username}`}
              </p>
              {tab === 'posts' && profile.isSelf && onOpenCreate && (
                <button
                  type="button"
                  onClick={() => onOpenCreate('post')}
                  className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[42px]"
                >
                  Share photo or video
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {activeItems.length >= 2 && (
                <div className="flex items-center justify-end gap-1.5">
                  {(
                    [
                      { id: 'latest', label: 'Latest' },
                      { id: 'liked', label: 'Most liked' },
                      { id: 'discussed', label: 'Most discussed' },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setGridSort(option.id)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        gridSort === option.id
                          ? 'ng-btn-primary border-transparent'
                          : 'ng-surface-alt ng-border ng-muted'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-3 gap-1 sm:gap-2">
                {activeItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(`/post/${item.id}`)}
                    className={`group relative overflow-hidden bg-black/5 rounded-sm ${
                      tab === 'insights' ? 'aspect-[9/14]' : 'aspect-square'
                    }`}
                  >
                    <MediaFrame
                      src={item.mediaUrl}
                      kind={item.mediaKind}
                      alt={item.caption || profile.displayName}
                      controls={false}
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/45 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 text-white text-xs font-semibold font-mono-num">
                      {!preferences.hideLikeCounts && `${formatCount(item.likesCount)} · `}
                      {formatCount(item.commentsCount)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Nano Account Switcher Bottom Sheet (100% Nanogram branding) */}
      {accountSheetOpen && currentUser && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center"
          onClick={() => setAccountSheetOpen(false)}
        >
          <div
            className="w-full max-w-md ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 rounded-full bg-zinc-400/40 mx-auto" />

            {accountError && (
              <div
                className="text-xs px-3.5 py-2.5 rounded-xl"
                style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
              >
                {accountError}
              </div>
            )}

            <div className="rounded-2xl border ng-border divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
              {/* Current active profile */}
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar src={currentUser.avatarUrl} name={currentUser.displayName} size="md" />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate inline-flex items-center gap-1">
                      <span className="truncate">{currentUser.username}</span>
                      {currentUser.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                    <div className="text-xs ng-muted truncate">{currentUser.displayName}</div>
                  </div>
                </div>
                <span
                  className="w-6 h-6 rounded-full text-white flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={3} />
                </span>
              </div>

              {/* Linked secondary profiles */}
              {linkedLoading && linkedAccounts.length === 0 ? (
                <div className="px-4 py-3 text-xs ng-muted">Checking linked profiles...</div>
              ) : (
                linkedAccounts
                  .filter((acc) => acc.id !== currentUser.id)
                  .map((acc) => (
                    <div
                      key={acc.id}
                      className="p-3.5 flex items-center justify-between gap-2 hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <button
                        type="button"
                        disabled={switchingAccountId === acc.id}
                        onClick={() => void handleSwitchAccount(acc.id)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <Avatar src={acc.avatarUrl} name={acc.displayName} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold truncate inline-flex items-center gap-1">
                            <span className="truncate">{acc.username}</span>
                            {acc.hasBadge && <VerifiedBadge size="xs" />}
                          </div>
                          <div className="text-xs ng-muted truncate">
                            {switchingAccountId === acc.id ? 'Switching...' : acc.displayName}
                          </div>
                        </div>
                        {acc.unreadCount > 0 && (
                          <span
                            className="px-2 py-0.5 rounded-full text-[11px] font-bold text-white shrink-0 font-mono-num"
                            style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                          >
                            {acc.unreadCount > 99 ? '99+' : acc.unreadCount}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUnlinkAccount(acc.id)}
                        aria-label={`Remove ${acc.username} from switcher`}
                        title="Remove from switcher"
                        className="p-2 rounded-full ng-muted hover:text-rose-500 shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))
              )}

              <button
                type="button"
                onClick={() => {
                  setAccountSheetOpen(false);
                  setAddAccountOpen(true);
                }}
                className="w-full p-3.5 flex items-center gap-3 text-left hover:bg-black/5 dark:hover:bg-white/5"
              >
                <span className="w-10 h-10 rounded-full border ng-border flex items-center justify-center shrink-0">
                  <Plus className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">Add Nanogram profile</div>
                  <div className="text-xs ng-muted">Create new or link an existing account</div>
                </div>
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold ng-muted px-1">Connected Nano apps</div>
              <div className="rounded-2xl border ng-border divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    onNavigate('/echoes');
                  }}
                  className="w-full p-3.5 flex items-center gap-3 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <span className="w-10 h-10 rounded-full ng-surface-alt flex items-center justify-center">
                    <AtSign className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{currentUser.username} on Echoes</div>
                    <div className="text-xs ng-muted">Quick thoughts, live polls &amp; replies</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    onNavigate('/messages?username=nano_ai');
                  }}
                  className="w-full p-3.5 flex items-center gap-3 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <span className="w-10 h-10 rounded-full ng-surface-alt flex items-center justify-center">
                    <Sparkles className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">Nano AI (@nano_ai)</div>
                    <div className="text-xs ng-muted">Self-aware assistant with memory</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    if (onOpenCreate) onOpenCreate('chronicle');
                    else onNavigate('/insights');
                  }}
                  className="w-full p-3.5 flex items-center gap-3 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <span className="w-10 h-10 rounded-full ng-surface-alt flex items-center justify-center">
                    <Film className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">Nano Cut Studio</div>
                    <div className="text-xs ng-muted">Chronicles and vertical video editor</div>
                  </div>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setAccountSheetOpen(false);
                onNavigate('/settings');
              }}
              className="w-full py-3 rounded-xl border ng-border text-sm font-semibold min-h-[44px]"
            >
              Go to Nano Account settings
            </button>
          </div>
        </div>
      )}

      <AddAccountModal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        onSuccess={(res) => {
          setLinkedAccounts(res.accounts || []);
          if (res.switched && res.user) {
            onNavigate(`/profile/${encodeURIComponent(res.user.username)}`);
          }
        }}
      />

      {/* New Chronicle Highlight Modal */}
      {newHighlightOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setNewHighlightOpen(false)}
        >
          <form
            onSubmit={handleCreateHighlight}
            className="w-full max-w-md ng-surface border ng-border rounded-3xl p-5 space-y-4 max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">New Highlight</h2>
              <button type="button" onClick={() => setNewHighlightOpen(false)} aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <input
              type="text"
              required
              maxLength={28}
              value={highlightTitle}
              onChange={(e) => setHighlightTitle(e.target.value)}
              placeholder="Highlight title (e.g. Weekend, Music)"
              className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
            />
            <div className="text-xs font-semibold ng-muted">Pick Chronicles from your archive</div>
            <div className="flex-1 overflow-y-auto grid grid-cols-3 gap-2 min-h-[120px]">
              {archiveLoading ? (
                <div className="col-span-3 py-8 text-center text-xs ng-muted">Loading archive...</div>
              ) : archiveItems.length === 0 ? (
                <div className="col-span-3 py-8 text-center text-xs ng-muted">
                  Post a Chronicle first to create a Highlight.
                </div>
              ) : (
                archiveItems.map((item) => {
                  const selected = selectedChronicleIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        setSelectedChronicleIds((prev) =>
                          prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
                        )
                      }
                      className={`relative aspect-[9/14] rounded-xl overflow-hidden border-2 ${
                        selected ? 'border-[#0095f6]' : 'border-transparent'
                      }`}
                    >
                      <MediaFrame src={item.mediaUrl} kind={item.mediaKind} alt={item.caption || 'Chronicle'} controls={false} />
                      {selected && (
                        <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-[#0095f6] text-white flex items-center justify-center">
                          <Check className="w-3.5 h-3.5" strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
            <button
              type="submit"
              disabled={creatingHighlight || !highlightTitle.trim() || selectedChronicleIds.length === 0}
              className="w-full py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px] disabled:opacity-50"
            >
              {creatingHighlight ? 'Creating...' : 'Save Highlight'}
            </button>
          </form>
        </div>
      )}

      {activeHighlightIdx !== null && highlightViewerGroups.length > 0 && (
        <ChronicleViewer
          groups={highlightViewerGroups}
          initialGroupIndex={activeHighlightIdx}
          onClose={() => setActiveHighlightIdx(null)}
          onNavigateProfile={(uname) => onNavigate(`/profile/${encodeURIComponent(uname)}`)}
          onNavigateTag={(tag) => onNavigate(`/search/tag/${encodeURIComponent(tag)}`)}
        />
      )}

      {followListModal && (
        <UserListModal
          title={followListModal === 'followers' ? 'Nantaggers' : 'Nantag'}
          endpoint={`/api/users/${encodeURIComponent(profile.username)}/${followListModal}`}
          emptyText={followListModal === 'followers' ? 'No nantaggers yet.' : 'Not nantagging anyone yet.'}
          onClose={() => setFollowListModal(null)}
          onNavigateProfile={(uname) => onNavigate(`/profile/${encodeURIComponent(uname)}`)}
          onFollowChanged={() => void loadProfile()}
        />
      )}

      {/* Edit Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditing(false)}
        >
          <div className="w-full max-w-md ng-surface border ng-border rounded-2xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Edit Profile</h2>
              <button type="button" onClick={() => setEditing(false)} className="min-w-[36px] min-h-[36px] flex items-center justify-center ng-muted">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Display Name</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Bio</label>
                <textarea
                  rows={3}
                  maxLength={220}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditing(false)} className="px-4 py-2 rounded-xl text-sm font-semibold border ng-border">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl text-sm font-semibold ng-btn-primary">
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reportOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setReportOpen(false)}>
          <form onSubmit={submitProfileReport} className="w-full max-w-sm ng-surface border ng-border rounded-2xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Report @{profile.username}</h2>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close report dialog"><X className="w-4 h-4" /></button>
            </div>
            <select value={reportReason} onChange={(e) => setReportReason(e.target.value as typeof reportReason)} className="w-full p-2.5 rounded-xl border ng-border ng-surface-alt text-sm">
              <option value="spam">Spam</option>
              <option value="harassment">Harassment</option>
              <option value="hate_or_abuse">Hate or abuse</option>
              <option value="impersonation">Impersonation</option>
              <option value="other">Other</option>
            </select>
            <button type="submit" disabled={actionBusy} className="w-full py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50">
              {actionBusy ? 'Submitting...' : 'Submit report'}
            </button>
          </form>
        </div>
      )}

      {shareOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setShareOpen(false)}>
          <div className="w-full max-w-sm ng-surface border ng-border rounded-3xl p-6 space-y-5 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-end -mt-2 -mr-2">
              <button type="button" onClick={() => setShareOpen(false)} aria-label="Close" className="w-8 h-8 rounded-full flex items-center justify-center ng-muted">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col items-center gap-3 -mt-4">
              <Avatar src={profile.avatarUrl} name={profile.displayName} size="xl" ring />
              <div>
                <div className="font-display text-xl font-bold inline-flex items-center gap-1.5">
                  <span>{profile.displayName}</span>
                  {profile.hasBadge && <VerifiedBadge size="sm" />}
                </div>
                <div className="text-sm ng-muted">@{profile.username}</div>
              </div>
              {profile.bio && <p className="text-xs ng-muted max-w-[260px] line-clamp-2">{profile.bio}</p>}
            </div>
            <div className="px-3 py-2 rounded-xl ng-surface-alt border ng-border text-[11px] ng-muted truncate">{profileShareUrl}</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => void handleCopyProfileLink()} className="px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[42px]">
                {copiedLink ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                <span>{copiedLink ? 'Copied!' : 'Copy link'}</span>
              </button>
              <button type="button" onClick={() => void handleNativeShareProfile()} className="px-4 py-2.5 rounded-xl ng-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[42px]">
                <Share2 className="w-4 h-4" />
                <span>Share</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {avatarPreviewOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setAvatarPreviewOpen(false)}>
          <button type="button" onClick={() => setAvatarPreviewOpen(false)} aria-label="Close preview" className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/10 text-white flex items-center justify-center">
            <X className="w-5 h-5" />
          </button>
          <div className="flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <Avatar src={profile.avatarUrl} name={profile.displayName} size="xl" ring className="[&>div>div]:w-60 [&>div>div]:h-60 [&>div>div]:text-5xl" />
            <span className="text-sm font-semibold text-white/90 inline-flex items-center gap-1.5">
              <span>@{profile.username}</span>
              {profile.hasBadge && <VerifiedBadge size="sm" />}
            </span>
            {profile.isSelf && (
              <label className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/15 text-white text-xs font-semibold cursor-pointer">
                <input type="file" accept="image/*" onChange={handleAvatarUpload} className="sr-only" />
                <Camera className="w-4 h-4" />
                <span>Change photo</span>
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
