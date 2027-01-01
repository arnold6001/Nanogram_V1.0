import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Accessibility,
  Activity,
  Archive,
  ArrowLeft,
  AtSign,
  BadgeCheck,
  Ban,
  BarChart3,
  Bell,
  Bookmark,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Cloud,
  Code2,
  Coins,
  Compass,
  Download,
  EyeOff,
  Film,
  Globe,
  GraduationCap,
  HeartOff,
  HelpCircle,
  Home,
  Info,
  KeyRound,
  Layers,
  LifeBuoy,
  Lock,
  LogOut,
  MessageCircle,
  Moon,
  Package,
  QrCode,
  Radio,
  Repeat2,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Signal,
  Smartphone,
  Smile,
  Sparkles,
  Star,
  Sun,
  Tablet,
  Type,
  User,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  VolumeX,
} from 'lucide-react';
import { AddAccountModal } from '../components/AddAccountModal';
import { Avatar } from '../components/Avatar';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { CloudVaultPanel } from '../components/CloudVaultPanel';
import { DevicePermissionsLiveCard } from '../components/DevicePermissionsCard';
import { MonetizationPanel } from '../components/MonetizationPanel';
import { ProfileQrModal } from '../components/ProfileQrModal';
import { SavedGifsPanel } from '../components/SavedGifsPanel';
import { UsernameChangeControl } from '../components/UsernameChangeControl';
import { VerifiedBadgePanel } from '../components/VerifiedBadgePanel';
import { usePreferences } from '../context/PreferencesContext';
import { ACCENT_PALETTES, useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import { buildPublicUrl } from '../lib/appUrl';
import { formatCount } from '../lib/format';
import {
  clearRememberedDeviceMedia,
  disconnectDeviceGallery,
  getDeviceGalleryStatus,
  requestDeviceGalleryAccess,
  type DeviceGalleryStatus,
} from '../lib/deviceGallery';
import {
  DAILY_BUDGET_MB,
  getDailyDataUsage,
  isDataSaverEnabled,
  resetDailyDataUsage,
  setDataSaverEnabled,
} from '../lib/offlineCache';
import {
  disablePushNotifications,
  enablePushNotifications,
  fetchNotificationPrefs,
  getPushStatus,
  revokePushDevice,
  snoozeNotifications,
  syncExistingPushSubscription,
  triggerTestPushNotification,
  updateNotificationPrefs,
  type NotificationPrefs,
  type PushClientStatus,
  type PushDevice,
} from '../lib/push';
import type { ActivitySummary, UserListType } from '../types';

type SettingsPanel =
  | 'menu'
  | 'account-center'
  | 'profile'
  | 'account'
  | 'security'
  | 'activity'
  | 'dashboard'
  | 'notifications'
  | 'time'
  | 'appearance'
  | 'profile-qr'
  | 'saved-gifs'
  | 'verified-badge'
  | 'monetization'
  | 'privacy'
  | 'list-inner_circle'
  | 'list-restricted'
  | 'list-favorite'
  | 'list-muted'
  | 'blocked'
  | 'crossposting'
  | 'chronicle-settings'
  | 'messages-replies'
  | 'tags-mentions'
  | 'comments'
  | 'sharing-reuse'
  | 'limit-interactions'
  | 'hidden-words'
  | 'content-prefs'
  | 'counts'
  | 'device-perms'
  | 'archiving'
  | 'accessibility'
  | 'language'
  | 'data-usage'
  | 'cloud'
  | 'supervision'
  | 'profile-type'
  | 'orders'
  | 'help'
  | 'privacy-center'
  | 'profile-status'
  | 'about'
  | 'more-nanogram';

interface SettingsPageProps {
  onNavigate: (path: string) => void;
  onOpenCreate?: (mode: 'post' | 'chronicle' | 'insight') => void;
}

interface ListMember {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge?: boolean;
}

function ToggleSwitch({
  checked,
  onToggle,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className="w-12 h-7 rounded-full p-0.5 transition-colors shrink-0"
      style={{
        backgroundColor: checked ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
      }}
    >
      <span
        className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function SettingsRow({
  icon: Icon,
  label,
  subtitle,
  value,
  onClick,
}: {
  icon: typeof Sun;
  label: string;
  subtitle?: string;
  value?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between gap-3 px-4 py-3.5 min-h-[54px] text-left transition-colors hover:bg-black/5 dark:hover:bg-white/5"
    >
      <div className="flex items-center gap-3.5 min-w-0">
        <Icon className="w-[21px] h-[21px] shrink-0" strokeWidth={1.8} />
        <div className="min-w-0">
          <div className="text-[15px] font-medium truncate">{label}</div>
          {subtitle && <div className="text-xs ng-muted leading-snug mt-0.5">{subtitle}</div>}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {value && <span className="text-xs ng-muted whitespace-nowrap">{value}</span>}
        <ChevronRight className="w-4 h-4 ng-muted" />
      </div>
    </button>
  );
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h2 className="px-4 pt-5 pb-1.5 text-[13px] font-semibold ng-muted">{children}</h2>
  );
}

const LIST_META: Record<UserListType, { title: string; subtitle: string; empty: string }> = {
  inner_circle: {
    title: 'Inner Circle',
    subtitle: 'Share private Chronicles and updates only with trusted members.',
    empty: 'No one is in your Inner Circle yet.',
  },
  restricted: {
    title: 'Restricted',
    subtitle: 'Limit unwanted interactions without blocking or removing someone.',
    empty: 'You have not restricted anyone.',
  },
  favorite: {
    title: 'Favorites',
    subtitle: 'Keep your favorite Nanogram creators easy to spot and prioritize.',
    empty: 'No favorites added yet.',
  },
  muted: {
    title: 'Muted',
    subtitle: 'Keep members you Nantagged quiet in your feed without unfollowing.',
    empty: 'No muted accounts yet.',
  },
};

export function SettingsPage({ onNavigate, onOpenCreate }: SettingsPageProps) {
  const { user, updateUser, signOut } = useAuth();
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const { theme, accent, setTheme, setAccent } = useTheme();
  const { preferences, updatePreferences, minutesToday, t } = usePreferences();

  const [panel, setPanel] = useState<SettingsPanel>('menu');
  const [searchQuery, setSearchQuery] = useState('');
  const [summary, setSummary] = useState<ActivitySummary | null>(null);
  const [dataSaver, setDataSaver] = useState(() => isDataSaverEnabled());

  // Edit Profile / Account / Password state
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [email, setEmail] = useState(user?.email || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Privacy & Lists state
  const [isPrivate, setIsPrivate] = useState(Boolean(user?.isPrivate));
  const [showActivity, setShowActivity] = useState(user?.showActivity !== false);
  const [blockedUsers, setBlockedUsers] = useState<ListMember[]>([]);
  const [listMembers, setListMembers] = useState<ListMember[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberResults, setMemberResults] = useState<ListMember[]>([]);

  // Hidden words draft
  const [hiddenWordsDraft, setHiddenWordsDraft] = useState(preferences.hiddenWords);

  // Push notifications
  const [pushStatus, setPushStatus] = useState<PushClientStatus>({
    supported: true,
    permission: 'default',
    subscribed: false,
  });
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>({
    pushMessages: true,
    pushGroups: true,
    pushLikes: true,
    pushComments: true,
    pushNantags: true,
    pushShares: true,
  });
  const [pushDevices, setPushDevices] = useState<PushDevice[]>([]);
  const [pushKeysInfo, setPushKeysInfo] = useState<{ ready: boolean; source: 'env' | 'auto' } | null>(null);
  const [snoozedUntil, setSnoozedUntil] = useState(0);

  // Device gallery & storage permission state
  const [galleryStatus, setGalleryStatus] = useState<DeviceGalleryStatus | null>(null);

  // Feedback
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (panel !== 'device-perms') return;
    getDeviceGalleryStatus()
      .then(setGalleryStatus)
      .catch(() => {});
  }, [panel]);

  useEffect(() => {
    setHiddenWordsDraft(preferences.hiddenWords);
  }, [preferences.hiddenWords]);

  useEffect(() => {
    if (!user) return;
    apiRequest<ActivitySummary>('/api/settings/activity-summary')
      .then(setSummary)
      .catch(() => {});
  }, [user, panel]);

  useEffect(() => {
    void getPushStatus().then(setPushStatus);
  }, []);

  useEffect(() => {
    if (panel !== 'notifications' || !user) return;
    fetchNotificationPrefs()
      .then((res) => {
        setNotifPrefs(res.prefs);
        setPushDevices(res.devices);
        setSnoozedUntil(res.snoozedUntil || 0);
        if (res.pushKeys) setPushKeysInfo(res.pushKeys);
      })
      .catch(() => {});
  }, [panel, user]);

  useEffect(() => {
    if (panel === 'blocked' || panel === 'privacy') {
      apiRequest<{ users: ListMember[] }>('/api/users/blocked')
        .then((res) => setBlockedUsers(res.users))
        .catch(() => {});
    }
    if (panel.startsWith('list-')) {
      const listType = panel.replace('list-', '') as UserListType;
      apiRequest<{ users: ListMember[] }>(`/api/lists/${listType}`)
        .then((res) => setListMembers(res.users))
        .catch(() => {});
      setMemberSearch('');
      setMemberResults([]);
    }
  }, [panel]);

  useEffect(() => {
    if (!panel.startsWith('list-') || memberSearch.trim().length < 2) {
      setMemberResults([]);
      return;
    }
    let cancelled = false;
    apiRequest<{ users: ListMember[] }>(`/api/users/search?q=${encodeURIComponent(memberSearch.trim())}`)
      .then((res) => {
        if (!cancelled) setMemberResults(res.users.filter((u) => u.id !== user?.id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [memberSearch, panel, user?.id]);

  if (!user) return null;

  const clearFeedback = () => {
    setNotice('');
    setError('');
  };

  const openPanel = (next: SettingsPanel) => {
    clearFeedback();
    setPanel(next);
    window.scrollTo({ top: 0 });
  };

  const handleBack = () => {
    clearFeedback();
    if (panel === 'menu') {
      onNavigate('/');
    } else if (panel === 'profile' || panel === 'account' || panel === 'security') {
      setPanel('account-center');
    } else {
      setPanel('menu');
    }
  };

  const savePref = async (patch: Parameters<typeof updatePreferences>[0], successMsg = 'Preference saved.') => {
    clearFeedback();
    try {
      await updatePreferences(patch);
      setNotice(successMsg);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarBusy(true);
    clearFeedback();
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await apiRequest<{ avatarUrl: string }>('/api/profile/avatar', {
        method: 'POST',
        body: formData,
      });
      updateUser({ avatarUrl: res.avatarUrl });
      setNotice('Profile photo updated.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    clearFeedback();
    try {
      const res = await apiRequest<{ displayName: string; bio: string }>('/api/profile', {
        method: 'PATCH',
        body: { displayName: displayName.trim(), bio: bio.trim() },
      });
      updateUser({ displayName: res.displayName, bio: res.bio });
      setNotice('Profile updated.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    clearFeedback();
    try {
      const res = await apiRequest<{ email: string; phoneNumber: string }>('/api/auth/account', {
        method: 'PATCH',
        body: { email: email.trim(), phoneNumber: phoneNumber.trim() },
      });
      updateUser({ email: res.email, phoneNumber: res.phoneNumber });
      setNotice('Email and phone number updated.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setBusy(true);
    clearFeedback();
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(res.message || 'Password updated.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePrivacy = async (nextPrivate: boolean, nextShowActivity: boolean) => {
    setIsPrivate(nextPrivate);
    setShowActivity(nextShowActivity);
    clearFeedback();
    try {
      const res = await apiRequest<{ isPrivate: boolean; showActivity: boolean }>('/api/auth/privacy', {
        method: 'PATCH',
        body: { isPrivate: nextPrivate, showActivity: nextShowActivity },
      });
      updateUser({ isPrivate: res.isPrivate, showActivity: res.showActivity });
      setNotice('Privacy settings updated.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleInviteFriends = async () => {
    const shareUrl = buildPublicUrl('/register');
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join me on Nanogram',
          text: `Check out Nanogram — follow me @${user.username}`,
          url: shareUrl,
        });
        return;
      } catch {
        // cancelled or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setNotice('Invite link copied to clipboard.');
    } catch {
      setError('Could not copy invite link.');
    }
  };

  const handleDownloadBackup = async () => {
    setBusy(true);
    clearFeedback();
    try {
      const [profileData, savedData] = await Promise.all([
        apiRequest<{ posts: unknown[]; insights: unknown[] }>(`/api/users/${encodeURIComponent(user.username)}`).catch(() => ({ posts: [], insights: [] })),
        apiRequest<{ posts: unknown[] }>('/api/saved-posts').catch(() => ({ posts: [] })),
      ]);
      const payload = {
        exportedAt: new Date().toISOString(),
        account: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          email: user.email,
          phoneNumber: user.phoneNumber,
          bio: user.bio,
        },
        preferences,
        posts: profileData.posts || [],
        insights: profileData.insights || [],
        savedPosts: savedData.posts || [],
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nanogram-backup-${user.username}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Personal Nanogram backup downloaded.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const activeListType = panel.startsWith('list-') ? (panel.replace('list-', '') as UserListType) : null;

  const panelTitles: Record<SettingsPanel, string> = {
    menu: t('settings.main'),
    'account-center': 'Nano Account',
    profile: 'Edit profile',
    account: 'Personal details',
    security: 'Password and security',
    activity: t('settings.yourActivity'),
    dashboard: t('settings.yourDashboard'),
    notifications: t('settings.notifications'),
    time: t('settings.timeManagement'),
    appearance: 'Appearance & tablet layout',
    'profile-qr': 'My QR Pass',
    'saved-gifs': 'Saved GIFs & Stickers',
    'verified-badge': 'Verified Badge',
    monetization: 'Monetization',
    privacy: t('settings.profilePrivacy'),
    'list-inner_circle': t('settings.innerCircle'),
    'list-restricted': t('settings.restricted'),
    'list-favorite': t('settings.favorites'),
    'list-muted': t('settings.muted'),
    blocked: t('settings.blocked'),
    crossposting: 'Crossposting',
    'chronicle-settings': t('settings.chroniclesLocation'),
    'messages-replies': t('settings.messagesReplies'),
    'tags-mentions': t('settings.tagsMentions'),
    comments: t('settings.comments'),
    'sharing-reuse': t('settings.sharingReuse'),
    'limit-interactions': t('settings.limitInteractions'),
    'hidden-words': t('settings.hiddenWords'),
    'content-prefs': t('settings.contentPrefs'),
    counts: t('settings.likeShareCounts'),
    'device-perms': t('settings.devicePerms'),
    archiving: t('settings.archiving'),
    accessibility: t('settings.accessibility'),
    language: t('settings.language'),
    'data-usage': t('settings.dataUsage'),
    cloud: t('settings.cloudSync'),
    supervision: t('settings.supervision'),
    'profile-type': t('settings.profileType'),
    orders: t('settings.orders'),
    help: t('settings.help'),
    'privacy-center': t('settings.privacyCenter'),
    'profile-status': t('settings.profileStatus'),
    about: t('settings.about'),
    'more-nanogram': t('settings.moreNanogram'),
  };

  const q = searchQuery.trim().toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().includes(q);

  return (
    <div className="max-w-2xl mx-auto pb-8">
      {/* Sticky top bar matching mobile Settings pattern */}
      <header
        className="sticky top-0 lg:top-0 z-20 h-[56px] px-3 flex items-center gap-3 border-b ng-border backdrop-blur-md"
        style={{ backgroundColor: 'var(--ng-bg)' }}
      >
        <button
          type="button"
          onClick={handleBack}
          aria-label="Go back"
          className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-display text-lg font-bold tracking-tight truncate">{panelTitles[panel]}</h1>
      </header>

      {notice && (
        <div
          className="mx-4 mt-3 text-xs px-4 py-2.5 rounded-xl"
          style={{ backgroundColor: 'var(--ng-ok-bg)', color: 'var(--ng-ok)' }}
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          className="mx-4 mt-3 text-xs px-4 py-2.5 rounded-xl"
          style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
        >
          {error}
        </div>
      )}

      {/* MAIN SETTINGS & ACTIVITY MENU */}
      {panel === 'menu' && (
        <div className="divide-y" style={{ borderColor: 'var(--ng-border)' }}>
          {/* Quick Search */}
          <div className="px-4 py-3">
            <div className="flex items-center gap-2.5 px-3.5 h-10 rounded-xl ng-surface-alt border ng-border">
              <Search className="w-4 h-4 ng-muted shrink-0" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`${t('settings.searchPlaceholder')}...`}
                className="flex-1 bg-transparent text-sm outline-none"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>
          </div>

          {/* Your account */}
          {matches('nano account password security personal details cross-profile') && (
            <section className="pb-2">
              <SectionHeading>Your account</SectionHeading>
              <SettingsRow
                icon={Layers}
                label="Nano Account"
                subtitle="Password, security, personal details, linked Nanogram experiences"
                onClick={() => openPanel('account-center')}
              />
            </section>
          )}

          {/* How you use Nanogram */}
          <section className="pb-2">
            <SectionHeading>{t('settings.howYouUse')}</SectionHeading>
            {matches('saved bookmarks') && (
              <SettingsRow icon={Bookmark} label={t('settings.saved')} onClick={() => onNavigate('/saved')} />
            )}
            {matches('archive chronicles') && (
              <SettingsRow icon={Archive} label={t('settings.archive')} onClick={() => onNavigate(`/profile/${encodeURIComponent(user.username)}`)} />
            )}
            {matches('your activity stats') && (
              <SettingsRow icon={Activity} label={t('settings.yourActivity')} onClick={() => openPanel('activity')} />
            )}
            {matches('notifications push alerts') && (
              <SettingsRow icon={Bell} label={t('settings.notifications')} onClick={() => openPanel('notifications')} />
            )}
            {matches('time management daily limit break') && (
              <SettingsRow
                icon={Clock}
                label={t('settings.timeManagement')}
                value={minutesToday > 0 ? `${minutesToday}m` : undefined}
                onClick={() => openPanel('time')}
              />
            )}
            {matches('nanogram for tablets appearance dark light theme accent color') && (
              <SettingsRow
                icon={Tablet}
                label="Nanogram for tablets & theme"
                value={theme === 'dark' ? 'Dark' : 'White'}
                onClick={() => openPanel('appearance')}
              />
            )}
            {matches('my qr pass share profile link code scan') && (
              <SettingsRow
                icon={QrCode}
                label="My QR Pass"
                subtitle="Scannable card & native share link"
                onClick={() => openPanel('profile-qr')}
              />
            )}
            {matches('saved gifs stickers favorites recent giphy') && (
              <SettingsRow
                icon={Smile}
                label="Saved GIFs & Stickers"
                subtitle="Manage your starred & recent GIPHY items"
                onClick={() => openPanel('saved-gifs')}
              />
            )}
          </section>

          {/* Creator & Verification */}
          {(matches('verified badge mpesa binance') ||
            matches('monetization credits redeem mpesa nantaggers')) && (
            <section className="pb-2">
              <SectionHeading>Creator &amp; Verification</SectionHeading>
              {matches('verified badge mpesa binance') && (
                <SettingsRow
                  icon={BadgeCheck}
                  label="Verified Badge"
                  value={user.hasBadge ? 'Active' : 'Get verified'}
                  onClick={() => openPanel('verified-badge')}
                />
              )}
              {matches('monetization credits redeem mpesa nantaggers') && (
                <SettingsRow
                  icon={Coins}
                  label="Monetization"
                  value="NanoCredits"
                  onClick={() => openPanel('monetization')}
                />
              )}
            </section>
          )}

          {/* Who can see your content */}
          <section className="pb-2">
            <SectionHeading>{t('settings.whoCanSee')}</SectionHeading>
            {matches('profile privacy public private') && (
              <SettingsRow
                icon={Lock}
                label={t('settings.profilePrivacy')}
                value={isPrivate ? 'Private' : 'Public'}
                onClick={() => openPanel('privacy')}
              />
            )}
            {matches('inner circle close friends') && (
              <SettingsRow
                icon={Star}
                label={t('settings.innerCircle')}
                value={String(summary?.lists.inner_circle ?? 0)}
                onClick={() => openPanel('list-inner_circle')}
              />
            )}
            {matches('crossposting echoes notes') && (
              <SettingsRow icon={Repeat2} label="Crossposting" onClick={() => openPanel('crossposting')} />
            )}
            {matches('blocked') && (
              <SettingsRow
                icon={Ban}
                label={t('settings.blocked')}
                value={String(summary?.lists.blocked ?? blockedUsers.length)}
                onClick={() => openPanel('blocked')}
              />
            )}
            {matches('chronicle live location') && (
              <SettingsRow icon={Radio} label={t('settings.chroniclesLocation')} onClick={() => openPanel('chronicle-settings')} />
            )}
            {matches('activity friends feed online status') && (
              <SettingsRow
                icon={Users}
                label={t('settings.activityFriends')}
                value={showActivity ? t('settings.on') : t('settings.off')}
                onClick={() => openPanel('privacy')}
              />
            )}
          </section>

          {/* How others can interact with you */}
          <section className="pb-2">
            <SectionHeading>{t('settings.howInteract')}</SectionHeading>
            {matches('messages chronicle replies') && (
              <SettingsRow icon={Send} label="Messages and Chronicle replies" value={preferences.messageReplies} onClick={() => openPanel('messages-replies')} />
            )}
            {matches('tags mentions') && (
              <SettingsRow icon={AtSign} label="Tags and mentions" value={preferences.tagsMode} onClick={() => openPanel('tags-mentions')} />
            )}
            {matches('comments') && (
              <SettingsRow icon={MessageCircle} label="Comments" value={preferences.commentsMode} onClick={() => openPanel('comments')} />
            )}
            {matches('sharing reuse') && (
              <SettingsRow icon={Repeat2} label="Sharing and reuse" value={preferences.allowReuse ? 'On' : 'Off'} onClick={() => openPanel('sharing-reuse')} />
            )}
            {matches('restricted') && (
              <SettingsRow icon={ShieldAlert} label="Restricted" value={String(summary?.lists.restricted ?? 0)} onClick={() => openPanel('list-restricted')} />
            )}
            {matches('limit interactions') && (
              <SettingsRow icon={Shield} label="Limit interactions" value={preferences.limitInteractions ? 'On' : 'Off'} onClick={() => openPanel('limit-interactions')} />
            )}
            {matches('hidden words filter') && (
              <SettingsRow icon={Type} label="Hidden Words" onClick={() => openPanel('hidden-words')} />
            )}
            {matches('follow invite friends nantag') && (
              <SettingsRow icon={UserPlus} label="Nantag and invite friends" onClick={() => void handleInviteFriends()} />
            )}
          </section>

          {/* What you see */}
          <section className="pb-2">
            <SectionHeading>{t('settings.whatYouSee')}</SectionHeading>
            {matches('favorites') && (
              <SettingsRow icon={Star} label={t('settings.favorites')} value={String(summary?.lists.favorite ?? 0)} onClick={() => openPanel('list-favorite')} />
            )}
            {matches('muted') && (
              <SettingsRow icon={VolumeX} label={t('settings.muted')} value={String(summary?.lists.muted ?? 0)} onClick={() => openPanel('list-muted')} />
            )}
            {matches('content preferences') && (
              <SettingsRow icon={Compass} label={t('settings.contentPrefs')} onClick={() => openPanel('content-prefs')} />
            )}
            {matches('like share counts hide') && (
              <SettingsRow
                icon={HeartOff}
                label={t('settings.likeShareCounts')}
                value={preferences.hideLikeCounts ? t('settings.hidden') : t('settings.shown')}
                onClick={() => openPanel('counts')}
              />
            )}
          </section>

          {/* Your app and media */}
          <section className="pb-2">
            <SectionHeading>{t('settings.appAndMedia')}</SectionHeading>
            {matches('device permissions') && (
              <SettingsRow icon={Smartphone} label={t('settings.devicePerms')} onClick={() => openPanel('device-perms')} />
            )}
            {matches('archiving downloading backup') && (
              <SettingsRow icon={Download} label={t('settings.archiving')} onClick={() => openPanel('archiving')} />
            )}
            {matches('accessibility captions motion') && (
              <SettingsRow icon={Accessibility} label={t('settings.accessibility')} onClick={() => openPanel('accessibility')} />
            )}
            {matches('language translations') && (
              <SettingsRow icon={Globe} label={t('settings.language')} value={preferences.language} onClick={() => openPanel('language')} />
            )}
            {matches('data usage media quality saver') && (
              <SettingsRow icon={Signal} label={t('settings.dataUsage')} value={dataSaver ? t('settings.dataSaver') : t('settings.standard')} onClick={() => openPanel('data-usage')} />
            )}
            {matches('app website permissions cloud sync pwa') && (
              <SettingsRow icon={Cloud} label={t('settings.cloudSync')} onClick={() => openPanel('cloud')} />
            )}
          </section>

          {/* Family Center */}
          {matches('family center supervision teen accounts') && (
            <section className="pb-2">
              <SectionHeading>Family Center</SectionHeading>
              <SettingsRow
                icon={Home}
                label="Supervision for Teen Accounts"
                value={preferences.teenSupervision ? 'Active' : 'Off'}
                onClick={() => openPanel('supervision')}
              />
            </section>
          )}

          {/* Your insights and tools */}
          <section className="pb-2">
            <SectionHeading>Your insights and tools</SectionHeading>
            {matches('your dashboard analytics insights') && (
              <SettingsRow icon={BarChart3} label="Your dashboard" onClick={() => openPanel('dashboard')} />
            )}
            {matches('profile type creator business tools') && (
              <SettingsRow
                icon={UserCog}
                label="Profile type and tools"
                value={preferences.profileType}
                onClick={() => openPanel('profile-type')}
              />
            )}
          </section>

          {/* Orders */}
          {matches('orders payments fundraisers') && (
            <section className="pb-2">
              <SectionHeading>Your orders and fundraisers</SectionHeading>
              <SettingsRow icon={Package} label="Orders and payments" onClick={() => openPanel('orders')} />
            </section>
          )}

          {/* More info and support */}
          <section className="pb-2">
            <SectionHeading>{t('settings.moreInfo')}</SectionHeading>
            {matches('help support') && (
              <SettingsRow icon={LifeBuoy} label={t('settings.help')} onClick={() => openPanel('help')} />
            )}
            {matches('nano ai support assistant nanobot') && (
              <SettingsRow
                icon={Sparkles}
                label="Nano AI support assistant"
                subtitle="Chat directly with @nano_ai"
                onClick={() => onNavigate('/ai')}
              />
            )}
            {matches('privacy center') && (
              <SettingsRow icon={ShieldCheck} label={t('settings.privacyCenter')} onClick={() => openPanel('privacy-center')} />
            )}
            {matches('profile status standing') && (
              <SettingsRow
                icon={UserCheck}
                label={t('settings.profileStatus')}
                value={summary?.standing.status || t('settings.active')}
                onClick={() => openPanel('profile-status')}
              />
            )}
            {matches('about nanogram arnold') && (
              <SettingsRow icon={Info} label={t('settings.about')} onClick={() => openPanel('about')} />
            )}
          </section>

          {/* Also from Nanogram (100% original Nanogram ecosystem!) */}
          <section className="pb-2">
            <SectionHeading>Also from Nanogram</SectionHeading>
            {matches('echoes ideas conversations') && (
              <SettingsRow
                icon={AtSign}
                label="Echoes"
                subtitle="Share ideas and join quick conversations"
                onClick={() => onNavigate('/echoes')}
              />
            )}
            {matches('nano cut edits video tools') && (
              <SettingsRow
                icon={Film}
                label="Nano Cut"
                subtitle="Create short videos with Chronicle & Insight tools"
                onClick={() => (onOpenCreate ? onOpenCreate('chronicle') : onNavigate('/insights'))}
              />
            )}
            {matches('more from nanogram') && (
              <SettingsRow icon={Layers} label="More from Nanogram" onClick={() => openPanel('more-nanogram')} />
            )}
          </section>

          {/* Login actions */}
          <section className="pb-4">
            <SectionHeading>Login</SectionHeading>
            <button
              type="button"
              onClick={() => setAddAccountOpen(true)}
              className="w-full px-4 py-3.5 text-left text-[15px] font-semibold min-h-[48px] hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: 'var(--ng-brand-blue)' }}
            >
              Add profile
            </button>
            <button
              type="button"
              onClick={() => signOut().then(() => onNavigate('/login'))}
              className="w-full px-4 py-3.5 text-left text-[15px] font-semibold min-h-[48px] hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: 'var(--ng-danger)' }}
            >
              Log out
            </button>
          </section>
        </div>
      )}

      {/* SUB-PANELS */}
      {panel !== 'menu' && (
        <div className="p-4 sm:p-6 space-y-5">
          {panel === 'account-center' && (
            <div className="space-y-4">
              <div className="ng-surface border ng-border rounded-2xl p-4 flex items-center gap-3.5">
                <Avatar src={user.avatarUrl} name={user.displayName} size="lg" ring />
                <div className="min-w-0">
                  <div className="font-display text-base font-bold truncate">{user.displayName}</div>
                  <div className="text-xs ng-muted truncate">@{user.username} · {user.email}</div>
                </div>
              </div>
              <div className="ng-surface border ng-border rounded-2xl divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
                <SettingsRow icon={User} label="Edit profile" subtitle="Photo, display name, and bio" onClick={() => openPanel('profile')} />
                <SettingsRow icon={UserPlus} label="Add Nanogram profile" subtitle="Create a new profile or link an existing one" onClick={() => setAddAccountOpen(true)} />
                <SettingsRow icon={Shield} label="Personal details" subtitle="Email address and phone number" onClick={() => openPanel('account')} />
                <SettingsRow icon={KeyRound} label="Password and security" subtitle="Change password and manage sessions" onClick={() => openPanel('security')} />
                <SettingsRow icon={Cloud} label="Permanent storage & backup" subtitle="Cloud sync and personal JSON export" onClick={() => openPanel('cloud')} />
              </div>
            </div>
          )}

          {panel === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl ng-surface border ng-border">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">@{user.username}</div>
                    <div className="text-xs ng-muted truncate">{user.displayName}</div>
                  </div>
                </div>
                <label className="px-3.5 py-2 rounded-xl text-xs font-semibold ng-btn-primary cursor-pointer flex items-center gap-1.5 min-h-[40px] shrink-0">
                  <input type="file" accept="image/*" onChange={handleAvatarUpload} className="sr-only" />
                  <Camera className="w-3.5 h-3.5" />
                  {avatarBusy ? 'Uploading...' : 'Change photo'}
                </label>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Display name</label>
                <input type="text" required maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Bio</label>
                <textarea rows={3} maxLength={220} value={bio} onChange={(e) => setBio(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none" />
                <div className="text-[11px] ng-muted text-right font-mono-num">{bio.length} / 220</div>
              </div>
              <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px] disabled:opacity-50">
                {busy ? 'Saving...' : 'Save profile'}
              </button>
            </form>
          )}

          {panel === 'account' && (
            <form onSubmit={handleSaveAccount} className="space-y-4">
              <UsernameChangeControl
                currentUsername={user.username}
                onUpdated={(newUsername) => updateUser({ username: newUsername })}
              />
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Email address</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Phone number</label>
                <input type="tel" required value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]" />
              </div>
              <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px] disabled:opacity-50">
                {busy ? 'Saving...' : 'Update contact info'}
              </button>
            </form>
          )}

          {panel === 'security' && (
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Current password</label>
                <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">New password</label>
                <input type="password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Confirm new password</label>
                <input type="password" required minLength={6} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]" />
              </div>
              <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px] disabled:opacity-50">
                {busy ? 'Updating...' : 'Change password'}
              </button>
              <div className="pt-4 border-t ng-border">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    clearFeedback();
                    try {
                      const res = await apiRequest<{ revokedCount: number }>('/api/auth/logout-all', { method: 'POST' });
                      setNotice(res.revokedCount > 0 ? `Signed out of ${res.revokedCount} other device(s).` : 'No other active sessions found.');
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl border ng-border text-xs font-semibold min-h-[42px]"
                >
                  Sign out other devices
                </button>
              </div>
            </form>
          )}

          {(panel === 'activity' || panel === 'dashboard') && (
            <div className="space-y-4">
              <p className="text-xs ng-muted">
                {panel === 'dashboard'
                  ? 'Live creator summary across your Nanogram posts, Insights, Echoes, and audience.'
                  : 'Your real interaction totals across Nanogram.'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { label: 'Posts', value: summary?.postsCount ?? 0 },
                  { label: 'Insights', value: summary?.insightsCount ?? 0 },
                  { label: 'Reposts', value: summary?.repostsCount ?? 0 },
                  { label: 'Echoes', value: summary?.echoesCount ?? 0 },
                  { label: 'Chronicles', value: summary?.chroniclesCount ?? 0 },
                  { label: 'Highlights', value: summary?.highlightsCount ?? 0 },
                  { label: 'Likes received', value: summary?.likesReceivedCount ?? 0 },
                  { label: 'Likes given', value: summary?.likesGivenCount ?? 0 },
                  { label: 'Comments received', value: summary?.commentsReceivedCount ?? 0 },
                  { label: 'Saved posts', value: summary?.savedCount ?? 0 },
                  { label: 'Nantaggers', value: summary?.nantaggersCount ?? 0 },
                  { label: 'Messages sent', value: summary?.messagesCount ?? 0 },
                ].map((stat) => (
                  <div key={stat.label} className="ng-surface border ng-border rounded-2xl p-4">
                    <div className="text-xs ng-muted">{stat.label}</div>
                    <div className="text-2xl font-bold font-mono-num mt-1">{formatCount(stat.value)}</div>
                  </div>
                ))}
              </div>
              {panel === 'dashboard' && (
                <div className="pt-2 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold">Monetization &amp; NanoCredits</h3>
                  </div>
                  <MonetizationPanel compact />
                </div>
              )}
            </div>
          )}

          {panel === 'appearance' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(['light', 'dark'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setTheme(mode);
                      setNotice(`Switched to ${mode === 'dark' ? 'Dark' : 'White'} mode.`);
                    }}
                    className="p-4 rounded-2xl border text-left space-y-2 min-h-[44px]"
                    style={{
                      borderColor: theme === mode ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      backgroundColor: theme === mode ? 'var(--ng-surface-alt)' : 'transparent',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-sm font-semibold">
                        {mode === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                        {mode === 'dark' ? 'Dark' : 'White'}
                      </span>
                      {theme === mode && <Check className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />}
                    </div>
                    <p className="text-xs ng-muted">{mode === 'dark' ? 'OLED-friendly dark canvas.' : 'Crisp bright surface.'}</p>
                  </button>
                ))}
              </div>
              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                <div>
                  <div className="text-sm font-semibold">Accent color</div>
                  <div className="text-xs ng-muted">Personalize buttons, active states, and highlights across Nanogram.</div>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                  {ACCENT_PALETTES.map((palette) => {
                    const swatch = theme === 'dark' ? palette.dark : palette.light;
                    const active = accent === palette.id;
                    return (
                      <button
                        key={palette.id}
                        type="button"
                        onClick={() => {
                          setAccent(palette.id);
                          setNotice(`Accent set to ${palette.label}.`);
                        }}
                        className="flex flex-col items-center gap-1.5 p-2 rounded-xl border transition-colors"
                        style={{
                          borderColor: active ? swatch : 'var(--ng-border)',
                          backgroundColor: active ? 'var(--ng-surface-alt)' : 'transparent',
                        }}
                      >
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center text-white shadow-sm"
                          style={{ backgroundColor: swatch }}
                        >
                          {active && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <span className="text-[11px] font-medium truncate max-w-full">{palette.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
                <div>
                  <div className="text-sm font-semibold">Wide tablet layout</div>
                  <div className="text-xs ng-muted">Expand feed spacing nicely on larger screens and tablets.</div>
                </div>
                <ToggleSwitch
                  checked={preferences.wideLayout}
                  label="Wide tablet layout"
                  onToggle={() => void savePref({ wideLayout: !preferences.wideLayout })}
                />
              </div>
            </div>
          )}

          {panel === 'notifications' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">Push alerts</div>
                    <div className="text-xs ng-muted">
                      {!pushStatus.supported && pushStatus.medianApp
                        ? 'Disabled in Median WebView APK (needs OneSignal or TWA).'
                        : !pushStatus.supported
                          ? 'Not supported in this browser.'
                          : pushStatus.subscribed
                            ? pushStatus.medianNativePush
                              ? 'Active via Median native push'
                              : 'Active on this device'
                            : 'Off on this device'}
                    </div>
                  </div>
                  {pushStatus.supported && pushStatus.permission !== 'denied' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        clearFeedback();
                        if (pushStatus.subscribed) {
                          await disablePushNotifications();
                          setNotice('Push alerts turned off.');
                        } else {
                          const r = await enablePushNotifications();
                          if (r.ok) {
                            setNotice(
                              pushStatus.medianNativePush
                                ? 'Native Android alerts enabled.'
                                : 'Push alerts enabled.'
                            );
                          } else {
                            setError(r.error);
                          }
                        }
                        setPushStatus(await getPushStatus());
                        fetchNotificationPrefs()
                          .then((res) => {
                            setNotifPrefs(res.prefs);
                            setPushDevices(res.devices);
                          })
                          .catch(() => {});
                        setBusy(false);
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary min-h-[40px]"
                    >
                      {pushStatus.subscribed ? 'Turn off' : 'Enable push'}
                    </button>
                  )}
                </div>
                {!pushStatus.supported && pushStatus.medianApp && (
                  <div className="p-3 rounded-xl border border-amber-500/35 bg-amber-500/10 text-[11.5px] leading-relaxed">
                    <strong>Why Android shows &ldquo;This app does not send notifications&rdquo;:</strong>{' '}
                    Median wraps the site in a WebView that lacks Web Push permission unless you enable{' '}
                    <strong>OneSignal Push</strong> and rebuild the APK — or install directly from Chrome /{' '}
                    <strong>PWABuilder.com (TWA)</strong> for native Android push + inline replies.
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t ng-border">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      clearFeedback();
                      try {
                        const r = await triggerTestPushNotification();
                        if (r.sent > 0) {
                          setNotice(`Background push sent to ${r.sent} ${r.sent === 1 ? 'device' : 'devices'}!`);
                        } else if (r.lastError) {
                          setError(r.lastError);
                        } else {
                          setError('No active background push subscription yet. Tap Enable push or Re-sync.');
                        }
                      } catch (err) {
                        setError((err as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[38px]"
                  >
                    Send test alert
                  </button>
                  {pushStatus.supported && pushStatus.permission === 'granted' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        clearFeedback();
                        const ok = await syncExistingPushSubscription();
                        setPushStatus(await getPushStatus());
                        fetchNotificationPrefs()
                          .then((res) => {
                            setNotifPrefs(res.prefs);
                            setPushDevices(res.devices);
                          })
                          .catch(() => {});
                        if (ok) setNotice('Push subscription refreshed with latest server key.');
                        else setError('Could not refresh push subscription.');
                        setBusy(false);
                      }}
                      className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[38px]"
                    >
                      Re-sync push
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('/notifications')}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold ng-muted hover:underline"
                  >
                    Open Notifications tray
                  </button>
                </div>
                {pushKeysInfo?.ready && (
                  <div className="flex items-center gap-2 pt-2 border-t ng-border text-[11.5px] ng-muted">
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>
                      {pushKeysInfo.source === 'env'
                        ? 'Push encryption active using server environment keys.'
                        : 'Push keys are auto-generated and secured on the server — no manual setup needed.'}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                <div>
                  <div className="text-sm font-semibold">Do Not Disturb</div>
                  <div className="text-xs ng-muted">
                    {snoozedUntil > Date.now()
                      ? `Paused until ${new Date(snoozedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
                      : 'Pause background push alerts temporarily.'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { label: 'Off', mins: 0 },
                    { label: '30m', mins: 30 },
                    { label: '1h', mins: 60 },
                    { label: '8h', mins: 480 },
                    { label: '24h', mins: 1440 },
                  ].map((opt) => {
                    const isOffActive = opt.mins === 0 && snoozedUntil <= Date.now();
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          clearFeedback();
                          try {
                            const res = await snoozeNotifications(opt.mins);
                            setSnoozedUntil(res.snoozedUntil);
                            setNotice(
                              opt.mins === 0
                                ? 'Notifications resumed.'
                                : `Do Not Disturb active for ${opt.label}.`
                            );
                          } catch {
                            setError('Could not update Do Not Disturb.');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold border min-h-[38px] transition-colors ${
                          isOffActive
                            ? 'bg-[#4f6ef7] text-white border-transparent'
                            : 'ng-surface-alt ng-border'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-2">
                <div className="text-sm font-semibold">Alert categories</div>
                <div className="text-xs ng-muted pb-1">
                  Choose which background push notifications wake this device.
                </div>
                <div className="divide-y ng-border">
                  {(
                    [
                      { key: 'pushMessages', label: 'Direct messages', desc: '1-on-1 DMs with inline reply' },
                      { key: 'pushGroups', label: 'Circle group chats', desc: 'Messages from unmuted circles' },
                      { key: 'pushLikes', label: 'Likes & Chronicle reactions', desc: 'When someone likes your post or Chronicle' },
                      { key: 'pushComments', label: 'Comments', desc: 'New comments on posts, Insights, or Chronicles' },
                      { key: 'pushNantags', label: 'Nantags (Follows)', desc: 'New followers and follow requests' },
                      { key: 'pushShares', label: 'Shares & invites', desc: 'Shared posts and Chronicle invites' },
                    ] as Array<{ key: keyof NotificationPrefs; label: string; desc: string }>
                  ).map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{item.label}</div>
                        <div className="text-xs ng-muted">{item.desc}</div>
                      </div>
                      <ToggleSwitch
                        checked={notifPrefs[item.key]}
                        label={item.label}
                        onToggle={() => {
                          const nextVal = !notifPrefs[item.key];
                          setNotifPrefs((prev) => ({ ...prev, [item.key]: nextVal }));
                          void updateNotificationPrefs({ [item.key]: nextVal }).catch(() => {
                            setNotifPrefs((prev) => ({ ...prev, [item.key]: !nextVal }));
                            setError('Could not save notification preference.');
                          });
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">Subscribed devices</div>
                    <div className="text-xs ng-muted">
                      {pushDevices.length === 0
                        ? 'No devices registered yet.'
                        : `${pushDevices.length} ${pushDevices.length === 1 ? 'device' : 'devices'} receiving alerts`}
                    </div>
                  </div>
                </div>
                {pushDevices.length > 0 && (
                  <div className="space-y-2">
                    {pushDevices.map((dev) => (
                      <div
                        key={dev.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border ng-border ng-surface-alt"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Smartphone className="w-4 h-4 ng-muted shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{dev.label}</div>
                            <div className="text-[11px] ng-muted">
                              Added {new Date(dev.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await revokePushDevice(dev.id);
                              setPushDevices(res.devices);
                              setNotice('Device removed.');
                            } catch {
                              setError('Could not remove device.');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-semibold border ng-border hover:opacity-80 min-h-[34px]"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <PWAInstallButton />
            </div>
          )}

          {panel === 'time' && (
            <div className="space-y-4">
              <div className="ng-surface border ng-border rounded-2xl p-5 space-y-1">
                <div className="text-xs ng-muted">Active time today</div>
                <div className="text-3xl font-bold font-mono-num">{minutesToday} min</div>
                <p className="text-xs ng-muted">Tracked locally on this device while Nanogram is open.</p>
              </div>
              <div className="ng-surface border ng-border rounded-2xl p-4 space-y-3">
                <div className="text-sm font-semibold">Daily limit</div>
                <div className="grid grid-cols-4 gap-2">
                  {[0, 30, 60, 120].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => void savePref({ dailyLimitMinutes: mins }, mins === 0 ? 'Daily limit turned off.' : `Daily limit set to ${mins} minutes.`)}
                      className={`py-2.5 rounded-xl text-xs font-semibold border min-h-[40px] ${
                        preferences.dailyLimitMinutes === mins ? 'ng-btn-primary border-transparent' : 'ng-surface-alt ng-border'
                      }`}
                    >
                      {mins === 0 ? 'Off' : `${mins}m`}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
                <div>
                  <div className="text-sm font-semibold">Take-a-break reminders</div>
                  <div className="text-xs ng-muted">Gentle nudge when you browse continuously.</div>
                </div>
                <ToggleSwitch
                  checked={preferences.breakReminderEnabled}
                  label="Take-a-break reminders"
                  onToggle={() => void savePref({ breakReminderEnabled: !preferences.breakReminderEnabled })}
                />
              </div>
            </div>
          )}

          {panel === 'privacy' && (
            <div className="divide-y ng-surface border ng-border rounded-2xl overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
              <div className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Private profile</div>
                  <div className="text-xs ng-muted">Only approved Nantaggers can view your posts and Chronicles.</div>
                </div>
                <ToggleSwitch checked={isPrivate} label="Private profile" onToggle={() => void handleTogglePrivacy(!isPrivate, showActivity)} />
              </div>
              <div className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Show activity status</div>
                  <div className="text-xs ng-muted">Let people you chat with see when you are active.</div>
                </div>
                <ToggleSwitch checked={showActivity} label="Show activity status" onToggle={() => void handleTogglePrivacy(isPrivate, !showActivity)} />
              </div>
            </div>
          )}

          {activeListType && (
            <div className="space-y-4">
              <p className="text-xs ng-muted">{LIST_META[activeListType].subtitle}</p>
              <div className="flex items-center gap-2 px-3.5 h-11 rounded-xl border ng-border ng-surface-alt">
                <Search className="w-4 h-4 ng-muted" />
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Search members to add..."
                  className="flex-1 bg-transparent text-sm outline-none"
                />
              </div>
              {memberResults.length > 0 && (
                <div className="ng-surface border ng-border rounded-2xl divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
                  {memberResults.map((candidate) => {
                    const already = listMembers.some((m) => m.id === candidate.id);
                    return (
                      <div key={candidate.id} className="p-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={candidate.avatarUrl} name={candidate.displayName} size="sm" />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">{candidate.displayName}</div>
                            <div className="text-xs ng-muted truncate">@{candidate.username}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={already}
                          onClick={async () => {
                            await apiRequest(`/api/lists/${activeListType}/${candidate.id}`, { method: 'POST' });
                            setListMembers((prev) => [candidate, ...prev]);
                            setNotice(`Added @${candidate.username} to ${LIST_META[activeListType].title}.`);
                          }}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-50 min-h-[36px]"
                        >
                          {already ? 'Added' : 'Add'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="ng-surface border ng-border rounded-2xl divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
                {listMembers.length === 0 ? (
                  <p className="p-6 text-center text-xs ng-muted">{LIST_META[activeListType].empty}</p>
                ) : (
                  listMembers.map((member) => (
                    <div key={member.id} className="p-3.5 flex items-center justify-between gap-3">
                      <button type="button" onClick={() => onNavigate(`/profile/${encodeURIComponent(member.username)}`)} className="flex items-center gap-2.5 min-w-0 text-left">
                        <Avatar src={member.avatarUrl} name={member.displayName} size="sm" />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{member.displayName}</div>
                          <div className="text-xs ng-muted truncate">@{member.username}</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/lists/${activeListType}/${member.id}`, { method: 'DELETE' });
                          setListMembers((prev) => prev.filter((m) => m.id !== member.id));
                          setNotice(`Removed @${member.username}.`);
                        }}
                        className="px-3 py-1.5 rounded-xl border ng-border text-xs font-semibold min-h-[36px]"
                      >
                        Remove
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {panel === 'blocked' && (
            <div className="ng-surface border ng-border rounded-2xl divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
              {blockedUsers.length === 0 ? (
                <p className="p-6 text-center text-xs ng-muted">You have not blocked anyone.</p>
              ) : (
                blockedUsers.map((blocked) => (
                  <div key={blocked.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={blocked.avatarUrl} name={blocked.displayName} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{blocked.displayName}</div>
                        <div className="text-xs ng-muted truncate">@{blocked.username}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/users/${blocked.id}/block`, { method: 'DELETE' });
                        setBlockedUsers((prev) => prev.filter((b) => b.id !== blocked.id));
                        setNotice(`Unblocked @${blocked.username}.`);
                      }}
                      className="px-3 py-1.5 rounded-xl border ng-border text-xs font-semibold min-h-[36px]"
                    >
                      Unblock
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {(panel === 'messages-replies' || panel === 'tags-mentions' || panel === 'comments') && (
            <div className="ng-surface border ng-border rounded-2xl p-4 space-y-3">
              <p className="text-xs ng-muted">
                {panel === 'messages-replies'
                  ? 'Choose who can message you or reply to your Chronicles.'
                  : panel === 'tags-mentions'
                    ? 'Control who can tag or @mention you in posts and Echoes.'
                    : 'Choose who can comment on your posts and Insights.'}
              </p>
              {(['everyone', 'nantaggers', 'off'] as const).map((opt) => {
                const key = panel === 'messages-replies' ? 'messageReplies' : panel === 'tags-mentions' ? 'tagsMode' : 'commentsMode';
                const current = preferences[key];
                const label = opt === 'everyone' ? 'Everyone' : opt === 'nantaggers' ? 'People you Nantag' : 'No one';
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => void savePref({ [key]: opt })}
                    className="w-full flex items-center justify-between p-3.5 rounded-xl border min-h-[48px]"
                    style={{
                      borderColor: current === opt ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      backgroundColor: current === opt ? 'var(--ng-surface-alt)' : 'transparent',
                    }}
                  >
                    <span className="text-sm font-medium">{label}</span>
                    {current === opt && <Check className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />}
                  </button>
                );
              })}
            </div>
          )}

          {panel === 'crossposting' && (
            <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
              <div>
                <div className="text-sm font-semibold">Auto-share new posts to Echoes</div>
                <div className="text-xs ng-muted">Keep your Echoes stream updated whenever you share moments.</div>
              </div>
              <ToggleSwitch checked={preferences.crosspostEchoes} label="Crosspost to Echoes" onToggle={() => void savePref({ crosspostEchoes: !preferences.crosspostEchoes })} />
            </div>
          )}

          {panel === 'chronicle-settings' && (
            <div className="divide-y ng-surface border ng-border rounded-2xl overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
              <div className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Save Chronicles to Archive</div>
                  <div className="text-xs ng-muted">Keep expired Chronicles so you can turn them into Highlights.</div>
                </div>
                <ToggleSwitch checked={preferences.saveChroniclesArchive} label="Save Chronicles to Archive" onToggle={() => void savePref({ saveChroniclesArchive: !preferences.saveChroniclesArchive })} />
              </div>
              <div className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Allow location stickers</div>
                  <div className="text-xs ng-muted">Show location tags when creating Chronicles or Notes.</div>
                </div>
                <ToggleSwitch checked={preferences.showLocationOnChronicles} label="Allow location stickers" onToggle={() => void savePref({ showLocationOnChronicles: !preferences.showLocationOnChronicles })} />
              </div>
            </div>
          )}

          {panel === 'sharing-reuse' && (
            <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
              <div>
                <div className="text-sm font-semibold">Allow reposts and sharing</div>
                <div className="text-xs ng-muted">Let other members repost your public posts or send them in DMs.</div>
              </div>
              <ToggleSwitch checked={preferences.allowReuse} label="Allow reposts and sharing" onToggle={() => void savePref({ allowReuse: !preferences.allowReuse })} />
            </div>
          )}

          {panel === 'limit-interactions' && (
            <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
              <div>
                <div className="text-sm font-semibold">Limit unwanted interactions</div>
                <div className="text-xs ng-muted">Temporarily quiet comments and DMs from accounts that do not Nantag you.</div>
              </div>
              <ToggleSwitch checked={preferences.limitInteractions} label="Limit interactions" onToggle={() => void savePref({ limitInteractions: !preferences.limitInteractions })} />
            </div>
          )}

          {panel === 'hidden-words' && (
            <div className="space-y-4">
              <p className="text-xs ng-muted">
                Enter comma-separated words or phrases. Matching comments, posts, and Echoes will be automatically filtered from your view.
              </p>
              <textarea
                rows={4}
                maxLength={400}
                value={hiddenWordsDraft}
                onChange={(e) => setHiddenWordsDraft(e.target.value)}
                placeholder="e.g. spam, scam, promo"
                className="w-full p-3.5 rounded-2xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              />
              <button
                type="button"
                onClick={() => void savePref({ hiddenWords: hiddenWordsDraft }, 'Hidden Words filter updated.')}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary min-h-[44px]"
              >
                Save Hidden Words
              </button>
            </div>
          )}

          {panel === 'counts' && (
            <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
              <div>
                <div className="text-sm font-semibold">Hide like and share counts</div>
                <div className="text-xs ng-muted">Focus on photos, videos, and conversations instead of numbers.</div>
              </div>
              <ToggleSwitch checked={preferences.hideLikeCounts} label="Hide like and share counts" onToggle={() => void savePref({ hideLikeCounts: !preferences.hideLikeCounts })} />
            </div>
          )}

          {panel === 'content-prefs' && (
            <div className="ng-surface border ng-border rounded-2xl p-5 space-y-3">
              <div className="text-sm font-semibold">Feed preferences</div>
              <p className="text-xs ng-muted">
                Filter your Home feed by Photos, Videos, or Saved posts, and manage Hidden Words or Muted accounts anytime.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => openPanel('hidden-words')} className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]">Manage Hidden Words</button>
                <button type="button" onClick={() => openPanel('list-muted')} className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]">Muted accounts</button>
                <button type="button" onClick={() => openPanel('list-favorite')} className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]">Favorites</button>
              </div>
            </div>
          )}

          {panel === 'accessibility' && (
            <div className="divide-y ng-surface border ng-border rounded-2xl overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
              <div className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Reduce motion</div>
                  <div className="text-xs ng-muted">Minimize transitions and floating animations across Nanogram.</div>
                </div>
                <ToggleSwitch checked={preferences.reducedMotion} label="Reduce motion" onToggle={() => void savePref({ reducedMotion: !preferences.reducedMotion })} />
              </div>
              <div className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">High-contrast captions</div>
                  <div className="text-xs ng-muted">Increase contrast on media overlays and Chronicles text.</div>
                </div>
                <ToggleSwitch checked={preferences.highContrastCaptions} label="High-contrast captions" onToggle={() => void savePref({ highContrastCaptions: !preferences.highContrastCaptions })} />
              </div>
            </div>
          )}

          {panel === 'language' && (
            <div className="ng-surface border ng-border rounded-2xl p-4 space-y-2.5">
              <p className="text-xs ng-muted px-1">{t('settings.languageHint')}</p>
              {['English', 'Kiswahili', 'Français', 'Español', 'Deutsch', 'العربية'].map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => void savePref({ language: lang }, t('settings.languageChanged', { lang }))}
                  className="w-full flex items-center justify-between p-3.5 rounded-xl border min-h-[46px] transition-colors"
                  style={{
                    borderColor: preferences.language === lang ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    backgroundColor: preferences.language === lang ? 'var(--ng-surface-alt)' : 'transparent',
                  }}
                >
                  <span className="text-sm font-medium">{lang}</span>
                  {preferences.language === lang && <Check className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />}
                </button>
              ))}
            </div>
          )}

          {panel === 'data-usage' && (() => {
            const usage = getDailyDataUsage();
            return (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
                  <div>
                    <div className="text-sm font-semibold">Data-Saver & offline mode</div>
                    <div className="text-xs ng-muted">
                      Built to stretch a {DAILY_BUDGET_MB} MB / 24h data pack all day with low mobile usage.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={dataSaver}
                    label="Data-Saver mode"
                    onToggle={() => {
                      const next = !dataSaver;
                      setDataSaver(next);
                      setDataSaverEnabled(next);
                      setNotice(next ? 'Data-Saver mode enabled.' : 'Data-Saver mode turned off.');
                    }}
                  />
                </div>

                <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">24-hour data budget</div>
                      <div className="text-xs ng-muted">
                        Estimated usage over the last 24 hours vs {usage.budgetMb} MB pack
                      </div>
                    </div>
                    <span className="text-sm font-bold font-mono-num" style={{ color: usage.pct >= 85 ? 'var(--ng-danger)' : 'var(--ng-brand-blue)' }}>
                      {usage.mbUsed.toFixed(1)} / {usage.budgetMb} MB
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ng-surface-alt)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(2, usage.pct))}%`,
                        backgroundColor: usage.pct >= 85 ? 'var(--ng-danger)' : 'var(--ng-brand-blue)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] ng-muted">
                    <span>{Math.max(0, usage.budgetMb - usage.mbUsed).toFixed(1)} MB remaining in budget</span>
                    <button
                      type="button"
                      onClick={() => {
                        resetDailyDataUsage();
                        setNotice('24-hour data counter reset.');
                      }}
                      className="font-semibold hover:opacity-100"
                      style={{ color: 'var(--ng-brand-blue)' }}
                    >
                      Reset counter
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border ng-border ng-surface space-y-2 text-xs ng-muted">
                  <div className="text-sm font-semibold" style={{ color: 'var(--ng-text)' }}>What Data-Saver optimizes</div>
                  <p>• Tap-to-play videos instead of auto-downloading feed videos</p>
                  <p>• Lazy-loaded photos with offline service worker caching</p>
                  <p>• Slower background polling (and paused when tab is hidden)</p>
                  <p>• Lower-bitrate screen livestream frames (~480px) for mobile packs</p>
                </div>
              </div>
            );
          })()}

          {panel === 'archiving' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl border ng-border ng-surface">
                <div>
                  <div className="text-sm font-semibold">Save Chronicles to Archive</div>
                  <div className="text-xs ng-muted">Automatically archive Chronicles after 24 hours.</div>
                </div>
                <ToggleSwitch checked={preferences.saveChroniclesArchive} label="Save Chronicles to Archive" onToggle={() => void savePref({ saveChroniclesArchive: !preferences.saveChroniclesArchive })} />
              </div>
              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                <div className="text-sm font-semibold">Download your Nanogram data</div>
                <p className="text-xs ng-muted">Export a permanent JSON copy of your profile, posts, Insights, saved items, and settings.</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDownloadBackup()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary min-h-[42px]"
                >
                  <Download className="w-4 h-4" />
                  <span>{busy ? 'Preparing...' : 'Download JSON backup'}</span>
                </button>
              </div>
            </div>
          )}

          {panel === 'device-perms' && (
            <div className="space-y-4">
              <DevicePermissionsLiveCard onNavigate={onNavigate} />

              <div className="ng-surface border ng-border rounded-2xl p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold">Manage Photos, Videos &amp; Files</h3>
                  <p className="text-xs ng-muted mt-0.5 leading-relaxed">
                    Connect your Photos/DCIM folder once (on supported browsers) so Nanogram shows your media grid immediately when posting without asking every time. Recently picked photos and videos ({galleryStatus?.recentCount ?? 0} cached) also stay ready on this device.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      clearFeedback();
                      const res = await requestDeviceGalleryAccess();
                      if (res.ok) {
                        setNotice(`Connected "${res.folderName}" for instant gallery posting.`);
                      } else if (res.error) {
                        setError(res.error);
                      }
                      const next = await getDeviceGalleryStatus();
                      setGalleryStatus(next);
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary"
                  >
                    {galleryStatus?.hasFolder ? 'Change gallery folder' : 'Grant gallery folder access'}
                  </button>
                  {galleryStatus?.hasFolder && (
                    <button
                      type="button"
                      onClick={async () => {
                        await disconnectDeviceGallery();
                        setNotice('Disconnected gallery folder.');
                        setGalleryStatus(await getDeviceGalleryStatus());
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold border ng-border"
                    >
                      Disconnect folder
                    </button>
                  )}
                  {(galleryStatus?.recentCount ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await clearRememberedDeviceMedia();
                        setNotice('Cleared cached recent gallery items.');
                        setGalleryStatus(await getDeviceGalleryStatus());
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold border ng-border"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      Clear recent cache
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {panel === 'cloud' && (
            <div className="space-y-4">
              <CloudVaultPanel />
              <PWAInstallButton />
            </div>
          )}

          {panel === 'supervision' && (
            <div className="ng-surface border ng-border rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Teen Account protections</div>
                  <div className="text-xs ng-muted">Applies stricter privacy, Hidden Words, and break reminders.</div>
                </div>
                <ToggleSwitch
                  checked={preferences.teenSupervision}
                  label="Teen Account protections"
                  onToggle={() =>
                    void savePref({
                      teenSupervision: !preferences.teenSupervision,
                      breakReminderEnabled: !preferences.teenSupervision ? true : preferences.breakReminderEnabled,
                    })
                  }
                />
              </div>
              <p className="text-xs ng-muted">
                Pair this with a Private profile and Daily limit inside Time management for safer browsing.
              </p>
            </div>
          )}

          {panel === 'profile-type' && (
            <div className="space-y-3">
              {(
                [
                  { id: 'personal', title: 'Personal', desc: 'Everyday account for sharing with friends and Nantaggers.' },
                  { id: 'creator', title: 'Creator', desc: 'Unlock dashboard summaries for Insights, posts, and Echoes.' },
                  { id: 'business', title: 'Business', desc: 'Showcase your brand, school club, or project on Nanogram.' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void savePref({ profileType: item.id }, `Switched to ${item.title} profile.`)}
                  className="w-full p-4 rounded-2xl border text-left flex items-center justify-between gap-3"
                  style={{
                    borderColor: preferences.profileType === item.id ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    backgroundColor: preferences.profileType === item.id ? 'var(--ng-surface-alt)' : 'var(--ng-surface)',
                  }}
                >
                  <div>
                    <div className="text-sm font-semibold">{item.title}</div>
                    <div className="text-xs ng-muted mt-0.5">{item.desc}</div>
                  </div>
                  {preferences.profileType === item.id && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />}
                </button>
              ))}
            </div>
          )}

          {panel === 'verified-badge' && <VerifiedBadgePanel />}

          {panel === 'monetization' && <MonetizationPanel />}

          {panel === 'profile-qr' && (
            <ProfileQrModal
              username={user.username}
              displayName={user.displayName}
              embedded
            />
          )}

          {panel === 'saved-gifs' && <SavedGifsPanel />}

          {panel === 'orders' && (
            <div className="ng-surface border ng-border rounded-2xl p-6 text-center space-y-2.5">
              <Package className="w-9 h-9 mx-auto ng-muted" />
              <h2 className="font-display text-lg font-bold">{panelTitles[panel]}</h2>
              <p className="text-xs ng-muted max-w-sm mx-auto leading-relaxed">
                You have no active orders, payments, or fundraisers right now.
              </p>
            </div>
          )}

          {(panel === 'help' || panel === 'privacy-center') && (
            <div className="ng-surface border ng-border rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                {panel === 'help' ? <HelpCircle className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} /> : <EyeOff className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />}
                <h2 className="font-display text-base font-bold">{panelTitles[panel]}</h2>
              </div>
              <p className="text-xs ng-muted leading-relaxed">
                {panel === 'help'
                  ? 'Need quick help with Nanogram? Ask Nano AI (@nano_ai) anytime in direct messages or explore Privacy and Security controls in Settings.'
                  : 'Your private email address, phone number, password hash, and blocked list remain private. You control who follows you, who can message you, and which words are hidden.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate('/ai')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary min-h-[40px]"
              >
                <Sparkles className="w-4 h-4" />
                <span>Chat with Nano AI</span>
              </button>
            </div>
          )}

          {panel === 'profile-status' && (
            <div className="ng-surface border ng-border rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Account standing</span>
                <span className="text-xs font-semibold" style={{ color: 'var(--ng-ok)' }}>
                  {summary?.standing.status || 'In good standing'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="ng-muted">Role</span>
                <span className="capitalize font-medium">{summary?.standing.role || user.role || 'user'}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="ng-muted">Verified badge</span>
                <span className="font-medium">{summary?.standing.hasBadge || user.hasBadge ? 'Active' : 'Standard'}</span>
              </div>
            </div>
          )}

          {panel === 'more-nanogram' && (
            <div className="space-y-3">
              <div className="ng-surface border ng-border rounded-2xl divide-y overflow-hidden" style={{ borderColor: 'var(--ng-border)' }}>
                <SettingsRow icon={AtSign} label="Echoes" subtitle="Short text conversations across Nanogram" onClick={() => onNavigate('/echoes')} />
                <SettingsRow icon={Film} label="Nano Cut" subtitle="Edit Chronicles and publish Insights" onClick={() => (onOpenCreate ? onOpenCreate('chronicle') : onNavigate('/insights'))} />
                <SettingsRow icon={Sparkles} label="Nano AI (@nano_ai)" subtitle="Self-aware assistant built right into DMs" onClick={() => onNavigate('/ai')} />
              </div>
            </div>
          )}

          {panel === 'about' && (
            <div className="space-y-5">
              <div className="flex items-center gap-4">
                <span className="w-14 h-14 rounded-2xl ng-ring-gradient flex items-center justify-center font-display text-2xl font-bold text-white shrink-0">
                  N
                </span>
                <div>
                  <div className="flex items-baseline gap-2">
                    <h2 className="font-display text-xl font-bold">Nanogram</h2>
                    <span className="text-xs font-mono-num ng-muted">v1.1.0</span>
                  </div>
                  <p className="text-xs ng-muted mt-0.5">
                    Chronicles, Highlights, Insights, Echoes, Reposts, Nantag, DMs, and Nano AI.
                  </p>
                </div>
              </div>
              <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
                <div className="text-xs font-semibold ng-muted">Owner & Builder</div>
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full ng-ring-gradient flex items-center justify-center text-white font-display font-bold text-sm">
                    AC
                  </div>
                  <div>
                    <div className="font-display font-bold">Arnold Chirchir</div>
                    <div className="text-xs ng-muted">Founder & Owner of Nanogram</div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                  <div className="flex items-start gap-2">
                    <GraduationCap className="w-4 h-4 ng-muted shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">Seretut Secondary School</div>
                      <div className="ng-muted">Student</div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Code2 className="w-4 h-4 ng-muted shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">Software Engineer in Progress</div>
                      <div className="ng-muted">Building Nanogram step by step</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <AddAccountModal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        onSuccess={(res) => {
          if (res.switched && res.user) {
            onNavigate(`/profile/${encodeURIComponent(res.user.username)}`);
          }
        }}
      />
    </div>
  );
}
