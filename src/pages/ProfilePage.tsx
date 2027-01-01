import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { buildPublicUrl } from '../lib/appUrl';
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
  Download,
  Film,
  Flag,
  Grid3X3,
  Heart,
  Layers,
  Link2,
  Menu,
  MessageCircle,
  Music,
  Pause,
  Pin,
  Play,
  Plus,
  Repeat2,
  Search,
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
import { PresenceCornerBadge } from '../components/PresenceBadge';
import { SongPickerSheet, type MusicTrack } from '../components/SongPickerSheet';
import { UserListModal } from '../components/UserListModal';
import { UsernameChangeControl } from '../components/UsernameChangeControl';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { toPlayableAudioUrl } from '../lib/audio';
import { formatCount, formatPresenceStatus, formatRelativeTime } from '../lib/format';
import { registerManagedAudio, registerMediaStopCallback } from '../lib/mediaControl';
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
  const [activeChronicleGroup, setActiveChronicleGroup] = useState<ChronicleGroup | null>(null);
  const [profileChronicleOpen, setProfileChronicleOpen] = useState(false);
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
  const [editWebsiteUrl, setEditWebsiteUrl] = useState('');
  const [editSong, setEditSong] = useState<{ title: string; artist: string; url: string } | null>(null);
  const [songPickerOpen, setSongPickerOpen] = useState(false);
  const [anthemPlaying, setAnthemPlaying] = useState(false);
  const anthemAudioRef = useRef<HTMLAudioElement | null>(null);
  const [pickerPlayingId, setPickerPlayingId] = useState<string | null>(null);
  const [pickerAudioTime, setPickerAudioTime] = useState(0);
  const pickerAudioRef = useRef<HTMLAudioElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [followRequests, setFollowRequests] = useState<FollowRequest[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCardTheme, setShareCardTheme] = useState<'berry' | 'ocean' | 'emerald' | 'obsidian'>('berry');
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmDeleteChronicleId, setConfirmDeleteChronicleId] = useState<number | null>(null);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [gridSort, setGridSort] = useState<'latest' | 'liked' | 'discussed'>('latest');
  const [gridQuery, setGridQuery] = useState('');
  const [gridKind, setGridKind] = useState<'all' | 'image' | 'video' | 'poll'>('all');
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'hate_or_abuse' | 'impersonation' | 'other'>('other');
  const [actionBusy, setActionBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, hlRes, chronRes] = await Promise.all([
        apiRequest<{
          profile: UserProfile;
          posts: PostItem[];
          insights: PostItem[];
        }>(`/api/users/${encodeURIComponent(username)}`),
        apiRequest<{ highlights: ChronicleHighlight[] }>(
          `/api/users/${encodeURIComponent(username)}/highlights`
        ).catch(() => ({ highlights: [] })),
        apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles').catch(() => ({ groups: [] })),
      ]);
      setProfile(res.profile);
      setPosts(res.posts);
      setInsights(res.insights);
      setHighlights(hlRes.highlights);
      const matchingChronicle =
        (chronRes.groups || []).find(
          (g) => !g.sharedThread && g.user.id === res.profile.id && g.items.length > 0
        ) || null;
      setActiveChronicleGroup(matchingChronicle);
      setProfileChronicleOpen(false);
      setReposts([]);
      setRepostsLoaded(false);
      setTagged([]);
      setTaggedLoaded(false);
      setArchiveItems([]);
      setArchiveLoaded(false);
      setEditName(res.profile.displayName);
      setEditBio(res.profile.bio);
      setEditWebsiteUrl(res.profile.websiteUrl || '');
      setEditSong(
        res.profile.profileSongUrl
          ? {
              title: res.profile.profileSongTitle || 'Profile Anthem',
              artist: res.profile.profileSongArtist || `@${res.profile.username}`,
              url: res.profile.profileSongUrl,
            }
          : null
      );
      anthemAudioRef.current?.pause();
      setAnthemPlaying(false);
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

  useEffect(() => {
    const unregisterStop = registerMediaStopCallback(() => {
      setAnthemPlaying(false);
      setPickerPlayingId(null);
    });
    return () => {
      unregisterStop();
      anthemAudioRef.current?.pause();
      anthemAudioRef.current = null;
      pickerAudioRef.current?.pause();
      pickerAudioRef.current = null;
    };
  }, []);

  const toggleAnthemPlay = () => {
    const playableUrl = toPlayableAudioUrl(profile?.profileSongUrl);
    if (!playableUrl) return;
    if (anthemPlaying && anthemAudioRef.current) {
      anthemAudioRef.current.pause();
      setAnthemPlaying(false);
      return;
    }
    try {
      const normalizedUrl = new URL(playableUrl, window.location.origin).href;
      if (!anthemAudioRef.current || anthemAudioRef.current.src !== normalizedUrl) {
        anthemAudioRef.current?.pause();
        const audio = new Audio(normalizedUrl);
        registerManagedAudio(audio);
        audio.onended = () => setAnthemPlaying(false);
        audio.onerror = () => setAnthemPlaying(false);
        anthemAudioRef.current = audio;
      }
      void anthemAudioRef.current.play().then(() => setAnthemPlaying(true)).catch(() => setAnthemPlaying(false));
    } catch {
      setAnthemPlaying(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setError('');
    try {
      const res = await apiRequest<{
        displayName: string;
        bio: string;
        websiteUrl: string;
        profileSongTitle: string;
        profileSongArtist: string;
        profileSongUrl: string;
      }>('/api/profile', {
        method: 'PATCH',
        body: {
          displayName: editName.trim(),
          bio: editBio.trim(),
          websiteUrl: editWebsiteUrl.trim(),
          profileSongTitle: editSong?.title || '',
          profileSongArtist: editSong?.artist || '',
          profileSongUrl: editSong?.url || '',
        },
      });
      setProfile({
        ...profile,
        displayName: res.displayName,
        bio: res.bio,
        websiteUrl: res.websiteUrl,
        profileSongTitle: res.profileSongTitle,
        profileSongArtist: res.profileSongArtist,
        profileSongUrl: res.profileSongUrl,
      });
      updateUser({
        displayName: res.displayName,
        bio: res.bio,
        websiteUrl: res.websiteUrl,
        profileSongTitle: res.profileSongTitle,
        profileSongArtist: res.profileSongArtist,
        profileSongUrl: res.profileSongUrl,
      });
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
    const q = gridQuery.trim().toLowerCase();
    const copy = rawActiveItems.filter((item) => {
      if (gridKind === 'image' && item.mediaKind !== 'image') return false;
      if (gridKind === 'video' && item.mediaKind !== 'video') return false;
      if (gridKind === 'poll' && !item.poll) return false;
      if (q) {
        const hay = `${item.caption || ''} ${item.location || ''} ${item.audioTitle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (gridSort === 'liked') {
      copy.sort((a, b) => b.likesCount - a.likesCount || b.createdAt - a.createdAt);
    } else if (gridSort === 'discussed') {
      copy.sort((a, b) => b.commentsCount - a.commentsCount || b.createdAt - a.createdAt);
    } else {
      copy.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0) || b.createdAt - a.createdAt);
    }
    return copy;
  }, [rawActiveItems, gridSort, gridQuery, gridKind]);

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

  const nantagMatrix = useMemo(() => {
    const size = 9;
    const uname = (profile?.username || username || 'nanogram').toLowerCase();
    const pid = profile?.id || 0;
    const seedStr = `ng:${uname}:${pid}`;
    let hash = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      hash ^= seedStr.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const cells: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
    const isCornerFinder = (r: number, c: number) =>
      (r < 3 && c < 3) || (r < 3 && c >= size - 3) || (r >= size - 3 && c < 3);

    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= Math.floor(size / 2); c++) {
        if (isCornerFinder(r, c) || isCornerFinder(r, size - 1 - c)) continue;
        hash ^= (r * 31 + c * 17) & 0xff;
        hash = Math.imul(hash, 16777619);
        const on = ((hash >>> 0) % 10) > 3;
        cells[r][c] = on;
        cells[r][size - 1 - c] = on;
      }
    }
    return cells;
  }, [profile?.id, profile?.username, username]);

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

  const profileShareUrl = buildPublicUrl(`/profile/${encodeURIComponent(profile.username)}`);

  const handleCopyProfileLink = async () => {
    try {
      await navigator.clipboard.writeText(profileShareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  const SHARE_CARD_THEMES: Record<
    'berry' | 'ocean' | 'emerald' | 'obsidian',
    { label: string; from: string; to: string; swatch: string }
  > = {
    berry: { label: 'Berry', from: '#ec4899', to: '#4f46e5', swatch: '#a855f7' },
    ocean: { label: 'Ocean', from: '#06b6d4', to: '#2563eb', swatch: '#2563eb' },
    emerald: { label: 'Emerald', from: '#10b981', to: '#0284c7', swatch: '#10b981' },
    obsidian: { label: 'Obsidian', from: '#18181b', to: '#09090b', swatch: '#3f3f46' },
  };

  const handleDownloadShareCard = () => {
    const theme = SHARE_CARD_THEMES[shareCardTheme];
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 720, 900);
    grad.addColorStop(0, theme.from);
    grad.addColorStop(1, theme.to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 720, 900);

    // Inner glass card
    ctx.fillStyle = 'rgba(11, 16, 32, 0.88)';
    ctx.beginPath();
    ctx.roundRect(56, 56, 608, 788, 44);
    ctx.fill();

    // Nantag geometric matrix
    const gridSize = 9;
    const cellPx = 28;
    const gridPx = gridSize * cellPx;
    const originX = (720 - gridPx) / 2;
    const originY = 140;

    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(originX - 28, originY - 28, gridPx + 56, gridPx + 56, 32);
    ctx.fill();

    const drawFinder = (fx: number, fy: number) => {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(fx, fy, cellPx * 3 - 4, cellPx * 3 - 4, 14);
      ctx.stroke();
      ctx.fillStyle = theme.from;
      ctx.beginPath();
      ctx.roundRect(fx + cellPx - 4, fy + cellPx - 4, cellPx, cellPx, 6);
      ctx.fill();
    };
    drawFinder(originX, originY);
    drawFinder(originX + (gridSize - 3) * cellPx + 4, originY);
    drawFinder(originX, originY + (gridSize - 3) * cellPx + 4);

    ctx.fillStyle = '#ffffff';
    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        if (!nantagMatrix[r][c]) continue;
        ctx.beginPath();
        ctx.roundRect(originX + c * cellPx + 4, originY + r * cellPx + 4, cellPx - 8, cellPx - 8, 6);
        ctx.fill();
      }
    }

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 40px system-ui, -apple-system, sans-serif';
    ctx.fillText(profile.displayName.slice(0, 26), 360, 520);

    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '600 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(`@${profile.username}`, 360, 568);

    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = '500 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      `${profile.postsCount} posts · ${profile.nantaggersCount} followers · ${profile.nantagCount} following`,
      360,
      642
    );

    ctx.fillStyle = theme.from;
    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
    ctx.fillText('NANOGRAM CREATOR CARD', 360, 770);

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `nanogram-${profile.username}-card.png`;
    a.click();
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
              onClick={() => {
                if (activeChronicleGroup) {
                  setProfileChronicleOpen(true);
                } else {
                  setAvatarPreviewOpen(true);
                }
              }}
              aria-label={
                activeChronicleGroup
                  ? `View ${profile.displayName}'s Chronicle`
                  : `View ${profile.displayName}'s profile picture`
              }
              className="rounded-full focus:outline-none focus:ring-2 focus:ring-emerald-500 active:scale-95 transition-transform"
            >
              <Avatar
                src={profile.avatarUrl}
                name={profile.displayName}
                size="xl"
                ring={Boolean(activeChronicleGroup)}
                ringColor={
                  !activeChronicleGroup ||
                  profile.isSelf ||
                  activeChronicleGroup.items.some((item) => !item.hasViewed)
                    ? 'green'
                    : 'muted'
                }
              />
            </button>
            {profile.isSelf ? (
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
            ) : (
              <PresenceCornerBadge
                isOnline={profile.isOnline}
                lastActiveAt={profile.lastActiveAt}
                isBot={['nano_ai', 'nanobot', 'nanogram_official'].includes(profile.username.toLowerCase())}
                size="lg"
              />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-base font-bold truncate">{profile.displayName}</div>
              {!profile.isSelf && profile.nantagsViewer && (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold ng-surface-alt border ng-border ng-muted shrink-0">
                  Nantags you
                </span>
              )}
            </div>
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
            {!profile.isSelf && (() => {
              const presence = formatPresenceStatus(
                profile.isOnline,
                profile.lastActiveAt,
                ['nano_ai', 'nanobot', 'nanogram_official'].includes(profile.username.toLowerCase())
              );
              if (!presence) return null;
              return (
                <>
                  <span className="inline-flex items-center gap-1.5 font-medium" style={profile.isOnline ? { color: '#22c55e' } : undefined}>
                    {profile.isOnline && <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />}
                    <span>{presence}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              );
            })()}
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
          {profile.websiteUrl && (
            <a
              href={profile.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline max-w-full truncate"
              style={{ color: 'var(--ng-brand-blue)' }}
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{profile.websiteUrl.replace(/^https?:\/\//i, '')}</span>
            </a>
          )}
          {profile.profileSongUrl && (
            <button
              type="button"
              onClick={toggleAnthemPlay}
              className="mt-1 inline-flex items-center gap-2 px-3 py-1.5 rounded-full border ng-border ng-surface-alt text-xs hover:opacity-85 transition-opacity max-w-full"
            >
              <span
                className="w-5 h-5 rounded-full text-white flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--ng-brand-blue)' }}
              >
                {anthemPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-0.5" />}
              </span>
              <Music className="w-3.5 h-3.5 shrink-0 ng-muted" />
              <span className="font-semibold truncate">{profile.profileSongTitle || 'Profile Anthem'}</span>
              {profile.profileSongArtist && (
                <span className="ng-muted truncate">· {profile.profileSongArtist}</span>
              )}
            </button>
          )}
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
                onClick={() => onNavigate('/people')}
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
          ) : rawActiveItems.length === 0 ? (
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
              {rawActiveItems.length >= 4 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 ng-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={gridQuery}
                      onChange={(e) => setGridQuery(e.target.value)}
                      placeholder={`Filter ${tab}...`}
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg border ng-border ng-surface-alt text-xs outline-none min-h-[34px]"
                      style={{ color: 'var(--ng-text)' }}
                    />
                    {gridQuery && (
                      <button
                        type="button"
                        onClick={() => setGridQuery('')}
                        aria-label="Clear filter"
                        className="absolute right-2 top-1/2 -translate-y-1/2 ng-muted hover:opacity-100"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'image', label: 'Photos' },
                        { id: 'video', label: 'Videos' },
                        { id: 'poll', label: 'Polls' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setGridKind(opt.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                          gridKind === opt.id
                            ? 'bg-[var(--ng-accent)] text-[var(--ng-accent-fg)] border-transparent'
                            : 'ng-surface-alt ng-border ng-muted'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {rawActiveItems.length >= 2 && (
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
              {activeItems.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-xs ng-muted">No matching items in this tab.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setGridQuery('');
                      setGridKind('all');
                    }}
                    className="text-xs font-semibold hover:underline"
                    style={{ color: 'var(--ng-brand-blue)' }}
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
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
                    <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                      {item.isPinned && (
                        <span className="w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center" title="Pinned">
                          <Pin className="w-3 h-3" />
                        </span>
                      )}
                      {item.mediaGallery && item.mediaGallery.length > 1 && (
                        <span className="w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center" title="FrameStack">
                          <Layers className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/45 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 text-white text-xs font-semibold font-mono-num">
                      {!preferences.hideLikeCounts && `${formatCount(item.likesCount)} · `}
                      {formatCount(item.commentsCount)}
                    </div>
                  </button>
                ))}
              </div>
              )}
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
          isHighlightViewer
        />
      )}

      {profileChronicleOpen && activeChronicleGroup && (
        <ChronicleViewer
          groups={[activeChronicleGroup]}
          initialGroupIndex={0}
          initialItemIndex={Math.max(
            0,
            activeChronicleGroup.items.findIndex((item) => !item.hasViewed)
          )}
          onClose={() => setProfileChronicleOpen(false)}
          onNavigateProfile={(uname) => {
            setProfileChronicleOpen(false);
            onNavigate(`/profile/${encodeURIComponent(uname)}`);
          }}
          onNavigateTag={(tag) => {
            setProfileChronicleOpen(false);
            onNavigate(`/search/tag/${encodeURIComponent(tag)}`);
          }}
          onAddChronicle={profile.isSelf && onOpenCreate ? () => {
            setProfileChronicleOpen(false);
            onOpenCreate('chronicle');
          } : undefined}
          onOpenMessages={(uname) => {
            setProfileChronicleOpen(false);
            onNavigate(`/messages?username=${encodeURIComponent(uname)}`);
          }}
          onUpdateItem={(_userId, itemId, patch) => {
            setActiveChronicleGroup((prev) =>
              prev
                ? {
                    ...prev,
                    items: prev.items.map((item) =>
                      item.id === itemId ? { ...item, ...patch } : item
                    ),
                  }
                : null
            );
          }}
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
            <UsernameChangeControl
              currentUsername={profile.username}
              onUpdated={(newUsername) => {
                setProfile((prev) => (prev ? { ...prev, username: newUsername } : prev));
                updateUser({ username: newUsername });
                onNavigate(`/profile/${encodeURIComponent(newUsername)}`);
              }}
            />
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
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Website Link</label>
                <input
                  type="text"
                  maxLength={200}
                  value={editWebsiteUrl}
                  onChange={(e) => setEditWebsiteUrl(e.target.value)}
                  placeholder="https://yoursite.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[42px]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Profile Anthem</label>
                {editSong ? (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Music className="w-4 h-4 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{editSong.title}</div>
                        <div className="ng-muted truncate">{editSong.artist}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSongPickerOpen(true)}
                        className="px-2 py-1 rounded-lg border ng-border font-semibold hover:opacity-80"
                      >
                        Change
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditSong(null)}
                        aria-label="Remove Profile Anthem"
                        className="p-1 ng-muted hover:text-rose-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSongPickerOpen(true)}
                    className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold flex items-center justify-center gap-2 hover:opacity-85 min-h-[42px]"
                  >
                    <Music className="w-4 h-4" />
                    <span>Add Profile Anthem</span>
                  </button>
                )}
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

      <SongPickerSheet
        open={songPickerOpen}
        initialSong={
          editSong
            ? {
                id: 'profile-anthem',
                title: editSong.title,
                artist: editSong.artist,
                coverUrl: '',
                previewUrl: editSong.url,
              }
            : null
        }
        initialLyrics=""
        playingId={pickerPlayingId}
        audioCurrentTime={pickerAudioTime}
        onClose={() => {
          pickerAudioRef.current?.pause();
          setPickerPlayingId(null);
          setSongPickerOpen(false);
        }}
        onToggleStream={(id, url, startAtSec = 0) => {
          if (pickerPlayingId === id) {
            pickerAudioRef.current?.pause();
            setPickerPlayingId(null);
            return;
          }
          const playableUrl = toPlayableAudioUrl(url);
          if (!playableUrl) return;
          if (!pickerAudioRef.current) {
            pickerAudioRef.current = new Audio();
            registerManagedAudio(pickerAudioRef.current);
          }
          const audio = pickerAudioRef.current;
          audio.pause();
          audio.src = playableUrl;
          audio.currentTime = startAtSec;
          audio.ontimeupdate = () => setPickerAudioTime(audio.currentTime);
          audio.onended = () => setPickerPlayingId(null);
          void audio.play().catch(() => {});
          setPickerPlayingId(id);
        }}
        onStopAudio={() => {
          pickerAudioRef.current?.pause();
          setPickerPlayingId(null);
        }}
        onSeekPreview={(timeSec) => {
          if (pickerAudioRef.current) {
            pickerAudioRef.current.currentTime = timeSec;
            setPickerAudioTime(timeSec);
          }
        }}
        onConfirmSong={(track: MusicTrack) => {
          pickerAudioRef.current?.pause();
          setPickerPlayingId(null);
          setEditSong({
            title: track.title,
            artist: track.artist,
            url: track.previewUrl,
          });
          setSongPickerOpen(false);
        }}
      />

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
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShareOpen(false)}
        >
          <div
            className="w-full max-w-sm ng-surface border ng-border rounded-3xl p-5 space-y-4 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider ng-muted">
                Nanogram Share Card
              </span>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Interactive Nantag Identity Card */}
            <div
              className="rounded-3xl p-5 text-white shadow-xl space-y-4 relative overflow-hidden"
              style={{
                background: `linear-gradient(135deg, ${SHARE_CARD_THEMES[shareCardTheme].from} 0%, ${SHARE_CARD_THEMES[shareCardTheme].to} 100%)`,
              }}
            >
              <div className="rounded-2xl bg-[#0b1020]/85 backdrop-blur-md p-4 space-y-3 border border-white/15">
                {/* Deterministic Nantag Matrix Pattern */}
                <div className="mx-auto w-32 h-32 p-2.5 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center">
                  <svg viewBox="0 0 90 90" className="w-full h-full">
                    {/* Corner anchor markers */}
                    <rect x="2" y="2" width="24" height="24" rx="5" fill="none" stroke="#ffffff" strokeWidth="3" />
                    <rect x="9" y="9" width="10" height="10" rx="2.5" fill={SHARE_CARD_THEMES[shareCardTheme].from} />
                    <rect x="64" y="2" width="24" height="24" rx="5" fill="none" stroke="#ffffff" strokeWidth="3" />
                    <rect x="71" y="9" width="10" height="10" rx="2.5" fill={SHARE_CARD_THEMES[shareCardTheme].from} />
                    <rect x="2" y="64" width="24" height="24" rx="5" fill="none" stroke="#ffffff" strokeWidth="3" />
                    <rect x="9" y="71" width="10" height="10" rx="2.5" fill={SHARE_CARD_THEMES[shareCardTheme].from} />
                    {nantagMatrix.map((row, r) =>
                      row.map((on, c) =>
                        on ? (
                          <rect
                            key={`${r}-${c}`}
                            x={c * 10 + 1.5}
                            y={r * 10 + 1.5}
                            width="7"
                            height="7"
                            rx="2"
                            fill="#ffffff"
                          />
                        ) : null
                      )
                    )}
                  </svg>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <Avatar src={profile.avatarUrl} name={profile.displayName} size="md" ring />
                  <div className="font-display text-lg font-bold inline-flex items-center gap-1.5 text-white">
                    <span>{profile.displayName}</span>
                    {profile.hasBadge && <VerifiedBadge size="sm" />}
                  </div>
                  <div className="text-xs text-white/75 font-mono-num">@{profile.username}</div>
                  {profile.bio && (
                    <p className="text-[11px] text-white/70 max-w-[230px] line-clamp-2">{profile.bio}</p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1 pt-2 border-t border-white/10 text-[11px]">
                  <div>
                    <div className="font-bold font-mono-num">{formatCount(profile.postsCount)}</div>
                    <div className="text-white/65">posts</div>
                  </div>
                  <div>
                    <div className="font-bold font-mono-num">{formatCount(profile.nantaggersCount)}</div>
                    <div className="text-white/65">followers</div>
                  </div>
                  <div>
                    <div className="font-bold font-mono-num">{formatCount(profile.nantagCount)}</div>
                    <div className="text-white/65">following</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Card Theme Switcher */}
            <div className="flex items-center justify-center gap-2">
              {(Object.keys(SHARE_CARD_THEMES) as Array<'berry' | 'ocean' | 'emerald' | 'obsidian'>).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setShareCardTheme(id)}
                  aria-label={`${SHARE_CARD_THEMES[id].label} card theme`}
                  className={`w-7 h-7 rounded-full border-2 transition-transform ${
                    shareCardTheme === id ? 'border-white scale-110' : 'border-transparent opacity-75'
                  }`}
                  style={{ backgroundColor: SHARE_CARD_THEMES[id].swatch }}
                />
              ))}
            </div>

            <div className="px-3 py-2 rounded-xl ng-surface-alt border ng-border text-[11px] ng-muted truncate">
              {profileShareUrl}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handleCopyProfileLink()}
                className="px-3 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[42px]"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadShareCard}
                className="px-3 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[42px]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save PNG</span>
              </button>
              <button
                type="button"
                onClick={() => void handleNativeShareProfile()}
                className="px-3 py-2.5 rounded-xl ng-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[42px]"
              >
                <Share2 className="w-3.5 h-3.5" />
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

