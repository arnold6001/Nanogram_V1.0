import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Heart,
  MessageCircle,
  Moon,
  Repeat2,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { EnableNotificationsBanner } from '../components/EnableNotificationsBanner';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { usePreferences } from '../context/PreferencesContext';
import { apiRequest } from '../lib/api';
import { subscribeRealtime } from '../lib/realtime';
import { formatRelativeTime } from '../lib/format';
import {
  enablePushNotifications,
  getPushStatus,
  triggerTestPushNotification,
  type PushClientStatus,
} from '../lib/push';
import type { NotificationItem } from '../types';

interface NotificationsPageProps {
  onNavigate: (path: string) => void;
  onStartMessage: (userId: number) => void;
  onUnreadChange: (count: number) => void;
}

type FilterTab = 'all' | 'unread' | 'nantags' | 'likes' | 'messages' | 'silent';

interface SuggestedPerson {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  mutualsCount: number;
  mutualAvatars: Array<{ avatarUrl: string; displayName: string }>;
}

interface NotificationsResponse {
  notifications: NotificationItem[];
  unreadCount: number;
  unreadMessagesCount?: number;
  subscriptionCount?: number;
  mutedActorIds?: number[];
  snoozedUntil?: number;
}

interface SuggestionsResponse {
  notFollowingBack: SuggestedPerson[];
  suggestions: SuggestedPerson[];
}

const DISMISSED_KEY = 'ng_dismissed_notif_suggestions';

function loadDismissedIds(): number[] {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

function saveDismissedIds(ids: number[]): void {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(0, 100)));
  } catch {
    // ignore storage errors
  }
}

function getBucket(ts: number): 'today' | 'yesterday' | 'week' | 'earlier' {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
  if (ts >= startOfToday) return 'today';
  if (ts >= startOfYesterday) return 'yesterday';
  if (ts >= sevenDaysAgo) return 'week';
  return 'earlier';
}

function formatCompactTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'now';
  return formatRelativeTime(ts);
}

function formatSnoozeLabel(snoozedUntil: number): string {
  const diffMin = Math.max(1, Math.round((snoozedUntil - Date.now()) / 60000));
  if (diffMin >= 60) {
    const hrs = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  return `${diffMin}m`;
}

function getActionCopy(item: NotificationItem): string {
  switch (item.type) {
    case 'nantag':
      return item.body?.toLowerCase().includes('request')
        ? item.body
        : 'started nantagging you.';
    case 'like':
      if (item.body?.toLowerCase().includes('chronicle')) return 'liked your chronicle.';
      return 'liked your post.';
    case 'comment':
      return item.body ? `commented: ${item.body}` : 'commented on your post.';
    case 'share':
      return item.body || 'shared a post with you.';
    case 'message':
      return item.body ? `sent a message: ${item.body}` : 'sent you a message.';
    case 'badge':
      return item.body || 'updated your verification badge.';
    case 'admin':
      return item.body || item.title || 'sent an update.';
    case 'system':
      return item.body || item.title || 'Official Nanogram notice.';
    default:
      return item.body || item.title || 'shared an update.';
  }
}

export function NotificationsPage({
  onNavigate,
  onStartMessage,
  onUnreadChange,
}: NotificationsPageProps) {
  const { t } = usePreferences();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [mutedActorIds, setMutedActorIds] = useState<number[]>([]);
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  const [notFollowingBack, setNotFollowingBack] = useState<SuggestedPerson[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestedPerson[]>([]);
  const [dismissedIds, setDismissedIds] = useState<number[]>(() => loadDismissedIds());
  const [followingMap, setFollowingMap] = useState<Record<number, boolean>>({});
  const [busyFollowIds, setBusyFollowIds] = useState<Record<number, boolean>>({});

  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showAllOlder, setShowAllOlder] = useState(false);
  const [loading, setLoading] = useState(true);

  const [pushStatus, setPushStatus] = useState<PushClientStatus>({
    supported: true,
    permission: 'default',
    subscribed: false,
  });
  const [subscriptionCount, setSubscriptionCount] = useState(0);
  const [pushBusy, setPushBusy] = useState(false);
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setError('');
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? '' : curr));
    }, 3200);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [notifRes, sugRes] = await Promise.all([
        apiRequest<NotificationsResponse>('/api/notifications'),
        apiRequest<SuggestionsResponse>('/api/notifications/suggestions').catch(() => ({
          notFollowingBack: [],
          suggestions: [],
        })),
      ]);
      setItems(notifRes.notifications);
      setMutedActorIds(notifRes.mutedActorIds ?? []);
      setSnoozedUntil(notifRes.snoozedUntil ?? 0);
      setSubscriptionCount(notifRes.subscriptionCount ?? 0);
      setNotFollowingBack(sugRes.notFollowingBack ?? []);
      setSuggestions(sugRes.suggestions ?? []);
      onUnreadChange(notifRes.unreadCount);

      const initialFollows: Record<number, boolean> = {};
      for (const n of notifRes.notifications) {
        if (n.actor && typeof n.actor.isNantagged === 'boolean') {
          initialFollows[n.actor.id] = n.actor.isNantagged;
        }
      }
      setFollowingMap((prev) => ({ ...initialFollows, ...prev }));
    } catch {
      // keep existing state on transient error
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange]);

  useEffect(() => {
    void loadAll();
    const syncPush = () => {
      void getPushStatus().then(setPushStatus);
    };
    syncPush();
    window.addEventListener('ng:push-status-changed', syncPush);
    const unsubRealtime = subscribeRealtime('notification:new', () => {
      void loadAll();
    });
    const unsubRemoved = subscribeRealtime<{ ids?: number[]; unreadCount?: number }>(
      'notification:removed',
      (payload) => {
        if (payload?.ids && payload.ids.length > 0) {
          const removedSet = new Set(payload.ids);
          setItems((prev) => prev.filter((n) => !removedSet.has(n.id)));
        }
        if (typeof payload?.unreadCount === 'number') {
          onUnreadChange(payload.unreadCount);
        }
      }
    );
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadAll();
      }
    }, 30000);
    return () => {
      window.clearInterval(interval);
      unsubRealtime();
      unsubRemoved();
      window.removeEventListener('ng:push-status-changed', syncPush);
    };
  }, [loadAll, onUnreadChange]);

  const mutedSet = useMemo(() => new Set(mutedActorIds), [mutedActorIds]);
  const unreadCount = useMemo(() => items.filter((i) => !i.readAt).length, [items]);
  const isSnoozed = snoozedUntil > Date.now();

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((n) => {
      const isSilent = n.actor ? mutedSet.has(n.actor.id) : false;
      if (filter === 'silent' && !isSilent) return false;
      if (filter !== 'silent' && filter !== 'all' && isSilent) return false;
      if (filter === 'unread' && n.readAt) return false;
      if (filter === 'nantags' && n.type !== 'nantag') return false;
      if (filter === 'likes' && n.type !== 'like' && n.type !== 'comment') return false;
      if (filter === 'messages' && n.type !== 'message' && n.type !== 'share') return false;
      if (!q) return true;
      return (
        (n.actor?.username || '').toLowerCase().includes(q) ||
        (n.actor?.displayName || '').toLowerCase().includes(q) ||
        (n.body || '').toLowerCase().includes(q) ||
        (n.title || '').toLowerCase().includes(q)
      );
    });
  }, [items, filter, mutedSet, searchQuery]);

  const grouped = useMemo(() => {
    const buckets: Record<'today' | 'yesterday' | 'week' | 'earlier', NotificationItem[]> = {
      today: [],
      yesterday: [],
      week: [],
      earlier: [],
    };
    for (const n of filteredItems) {
      buckets[getBucket(n.createdAt)].push(n);
    }
    return buckets;
  }, [filteredItems]);

  const visibleNotBack = useMemo(
    () => notFollowingBack.filter((p) => !dismissedIds.includes(p.id) && !followingMap[p.id]),
    [notFollowingBack, dismissedIds, followingMap]
  );

  const visibleSuggestions = useMemo(
    () => suggestions.filter((p) => !dismissedIds.includes(p.id) && !followingMap[p.id]),
    [suggestions, dismissedIds, followingMap]
  );

  const handleToggleNantag = async (targetId: number, displayName: string) => {
    if (busyFollowIds[targetId]) return;
    setBusyFollowIds((prev) => ({ ...prev, [targetId]: true }));
    try {
      const res = await apiRequest<{ isNantagged: boolean }>(`/api/nantag/${targetId}`, {
        method: 'POST',
      });
      setFollowingMap((prev) => ({ ...prev, [targetId]: res.isNantagged }));
      if (res.isNantagged) {
        showNotice(`You nantagged ${displayName}.`);
      }
    } catch {
      setError('Could not update nantag status.');
    } finally {
      setBusyFollowIds((prev) => ({ ...prev, [targetId]: false }));
    }
  };

  const handleDismissSuggestion = (id: number) => {
    setDismissedIds((prev) => {
      const next = Array.from(new Set([id, ...prev]));
      saveDismissedIds(next);
      return next;
    });
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/notifications/mark-read', { method: 'POST', body: {} });
      const now = Date.now();
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: now })));
      onUnreadChange(0);
      showNotice('All caught up.');
    } catch {
      setError('Could not mark notifications as read.');
    }
  };

  const handleClearRead = async () => {
    try {
      const res = await apiRequest<{ ok: boolean; deleted: number }>('/api/notifications/clear-read', {
        method: 'DELETE',
      });
      setItems((prev) => prev.filter((n) => !n.readAt));
      showNotice(res.deleted > 0 ? `Cleared ${res.deleted} read ${res.deleted === 1 ? 'alert' : 'alerts'}.` : 'No read alerts to clear.');
    } catch {
      setError('Could not clear read notifications.');
    }
  };

  const handleDeleteNotification = async (item: NotificationItem) => {
    const prevItems = items;
    setItems((prev) => prev.filter((n) => n.id !== item.id));
    if (!item.readAt) {
      onUnreadChange(Math.max(0, unreadCount - 1));
    }
    try {
      await apiRequest(`/api/notifications/${item.id}`, { method: 'DELETE' });
    } catch {
      setItems(prevItems);
      setError('Could not delete notification.');
    }
  };

  const handleToggleMuteActor = async (actorId: number, username: string) => {
    const currentlyMuted = mutedSet.has(actorId);
    try {
      const res = await apiRequest<{ mutedActorIds: number[] }>('/api/notifications/mute', {
        method: 'POST',
        body: { actorId, muted: !currentlyMuted },
      });
      setMutedActorIds(res.mutedActorIds ?? []);
      showNotice(currentlyMuted ? `Unmuted @${username}.` : `Muted alerts from @${username}.`);
    } catch {
      setError('Could not update mute preference.');
    }
  };

  const handleOpenNotification = async (item: NotificationItem) => {
    if (!item.readAt) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAt: Date.now() } : n)));
      void apiRequest<{ unreadCount?: number }>('/api/notifications/mark-read', {
        method: 'POST',
        body: { ids: [item.id] },
      }).then((res) => {
        if (typeof res.unreadCount === 'number') onUnreadChange(res.unreadCount);
      });
    }
    if (item.type === 'message' && item.actor) {
      onStartMessage(item.actor.id);
      return;
    }
    if (item.postPreview) {
      onNavigate(`/post/${item.postPreview.id}`);
      return;
    }
    if (item.targetUrl && item.targetUrl !== '/notifications') {
      onNavigate(item.targetUrl);
      return;
    }
    if (item.actor) {
      onNavigate(`/profile/${encodeURIComponent(item.actor.username)}`);
    }
  };

  const handleSnooze = async (minutes: number) => {
    setSnoozeBusy(true);
    try {
      const res = await apiRequest<{ snoozedUntil: number }>('/api/notifications/snooze', {
        method: 'POST',
        body: { minutes },
      });
      setSnoozedUntil(res.snoozedUntil);
      showNotice(minutes === 0 ? 'Alerts resumed.' : `Snoozed for ${minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`}.`);
    } catch {
      setError('Could not update snooze.');
    } finally {
      setSnoozeBusy(false);
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setError('');
    const result = await enablePushNotifications();
    const nextStatus = await getPushStatus();
    setPushStatus(nextStatus);
    if (result.ok) {
      showNotice(
        nextStatus.medianNativePush
          ? 'Native Android alerts enabled.'
          : 'Device alerts enabled.'
      );
    } else {
      setError(result.error);
    }
    setPushBusy(false);
  };

  const handleTestAlert = async () => {
    setTestBusy(true);
    try {
      const res = await triggerTestPushNotification();
      await loadAll();
      if (res.sent > 0) {
        showNotice(`Background push sent to ${res.sent} ${res.sent === 1 ? 'device' : 'devices'}.`);
      } else if (res.lastError) {
        setError(res.lastError);
      } else {
        setError('No active background push subscription yet. Tap Enable push first.');
      }
    } catch {
      setError('Could not send test alert.');
    } finally {
      setTestBusy(false);
    }
  };

  const renderMutualStack = (person: SuggestedPerson) => {
    if (person.mutualsCount <= 0) return null;
    return (
      <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
        {person.mutualAvatars.length > 0 && (
          <div className="flex items-center -space-x-1.5 shrink-0">
            {person.mutualAvatars.slice(0, 3).map((m, idx) => (
              <div
                key={`${person.id}-mut-${idx}`}
                className="w-4 h-4 rounded-full overflow-hidden border border-[#0b1014] bg-zinc-700 shrink-0"
              >
                <Avatar src={m.avatarUrl} name={m.displayName} size="xs" className="[&>div]:w-4 [&>div]:h-4 [&>div]:border-0 [&>div]:text-[7px]" />
              </div>
            ))}
          </div>
        )}
        <span className="text-[12.5px] ng-muted truncate">
          {person.mutualsCount} {person.mutualsCount === 1 ? 'mutual' : 'mutuals'}
        </span>
      </div>
    );
  };

  const renderNotificationRow = (item: NotificationItem) => {
    const actor = item.actor;
    const isUnread = !item.readAt;
    const isFollowing = actor ? Boolean(followingMap[actor.id]) : false;
    const isNantagEvent = item.type === 'nantag';
    const isLikeEvent = item.type === 'like';
    const isRepostEvent =
      item.type === 'share' &&
      ((item.body || '').toLowerCase().startsWith('reposted your') ||
        (item.title || '').toLowerCase().includes('reposted your'));
    const isMessageEvent = item.type === 'message' || (item.type === 'share' && !isRepostEvent);

    return (
      <div
        key={item.id}
        className={`flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03] ${
          isUnread ? 'bg-[#0095f6]/[0.05] dark:bg-[#5b9bff]/[0.07]' : ''
        }`}
      >
        {/* Left Avatar + Tiny Type Badge Overlay */}
        <button
          type="button"
          onClick={() => void handleOpenNotification(item)}
          className="relative shrink-0"
          aria-label={actor ? `Open ${actor.displayName}` : 'Open notification'}
        >
          {actor ? (
            <Avatar
              src={actor.avatarUrl}
              name={actor.displayName}
              size="md"
              ring={isUnread && isNantagEvent}
              className="[&>div]:w-[46px] [&>div]:h-[46px]"
            />
          ) : item.type === 'system' ? (
            <span className="w-[46px] h-[46px] rounded-full bg-gradient-to-br from-[#5b9bff] via-[#a855f7] to-[#ec4899] flex items-center justify-center text-white font-display font-extrabold text-lg shadow-sm">
              N
            </span>
          ) : (
            <span className="w-[46px] h-[46px] rounded-full bg-gradient-to-br from-[#5b9bff] to-[#ec4899] flex items-center justify-center text-white">
              <Bell className="w-5 h-5" />
            </span>
          )}

          {isLikeEvent && (
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#ff2d55] border-2 border-[var(--ng-bg)] flex items-center justify-center text-white"
            >
              <Heart className="w-2.5 h-2.5 fill-current" />
            </span>
          )}
          {isRepostEvent && (
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 border-2 border-[var(--ng-bg)] flex items-center justify-center text-white"
            >
              <Repeat2 className="w-2.5 h-2.5" strokeWidth={2.6} />
            </span>
          )}
          {isMessageEvent && (
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#22c55e] border-2 border-[var(--ng-bg)] flex items-center justify-center text-white"
            >
              <MessageCircle className="w-2.5 h-2.5 fill-current" />
            </span>
          )}
        </button>

        {/* Center Notification Copy */}
        <div className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() => void handleOpenNotification(item)}
            className="text-left w-full block"
          >
            <p className="text-[14px] leading-[1.32] break-words">
              {actor ? (
                <span className="font-bold mr-1 inline-flex items-center gap-0.5 align-baseline">
                  <span>{actor.username}</span>
                  {actor.hasBadge && <VerifiedBadge size="xs" />}
                </span>
              ) : item.type === 'system' ? (
                <span className="font-bold mr-1 inline-flex items-center gap-0.5 align-baseline">
                  <span>Nanogram</span>
                  <VerifiedBadge size="xs" />
                </span>
              ) : null}
              {item.type === 'system' && item.title && !actor && (
                <span className="font-semibold mr-1">
                  {item.title.replace(/^Nanogram\s*[·:-]\s*/i, '')}:
                </span>
              )}
              <span className="opacity-90">{getActionCopy(item)}</span>
              <span className="ng-muted ml-1.5 font-normal text-[13px] whitespace-nowrap">
                {formatCompactTime(item.createdAt)}
              </span>
            </p>
          </button>

          {isLikeEvent && actor && (
            <button
              type="button"
              onClick={() => onStartMessage(actor.id)}
              className="mt-0.5 mr-3 text-[12.5px] font-medium ng-muted hover:opacity-80"
            >
              Message
            </button>
          )}
          {actor && (
            <button
              type="button"
              onClick={() => void handleToggleMuteActor(actor.id, actor.username)}
              className="mt-0.5 text-[12px] font-medium ng-muted hover:opacity-100 opacity-75 inline-flex items-center gap-1"
            >
              {mutedSet.has(actor.id) ? (
                <>
                  <Volume2 className="w-3 h-3" />
                  Unmute
                </>
              ) : (
                <>
                  <VolumeX className="w-3 h-3" />
                  Mute
                </>
              )}
            </button>
          )}
        </div>

        {/* Right Control: Thumbnail OR Nantag back OR Message + Dismiss */}
        <div className="flex items-center gap-1.5 shrink-0">
          {item.postPreview ? (
            <button
              type="button"
              onClick={() => onNavigate(`/post/${item.postPreview!.id}`)}
              aria-label="Open post"
              className="w-[46px] h-[46px] rounded-xl overflow-hidden border ng-border shrink-0 bg-black/15"
            >
              <MediaFrame
                src={item.postPreview.mediaUrl}
                kind={item.postPreview.mediaKind}
                alt="Post preview"
                controls={false}
              />
            </button>
          ) : isNantagEvent && actor ? (
            isFollowing ? (
              <button
                type="button"
                onClick={() => onStartMessage(actor.id)}
                className="h-[34px] min-w-[96px] px-4 rounded-xl text-[13.5px] font-semibold ng-surface-alt border ng-border hover:opacity-90 shrink-0"
              >
                Message
              </button>
            ) : (
              <button
                type="button"
                disabled={busyFollowIds[actor.id]}
                onClick={() => void handleToggleNantag(actor.id, actor.displayName)}
                className="h-[34px] min-w-[106px] px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] disabled:opacity-50 shrink-0 transition-colors"
              >
                Nantag back
              </button>
            )
          ) : isMessageEvent && actor ? (
            <button
              type="button"
              onClick={() => onStartMessage(actor.id)}
              className="h-[34px] px-4 rounded-xl text-[13.5px] font-semibold ng-surface-alt border ng-border hover:opacity-90 shrink-0"
            >
              Message
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleDeleteNotification(item)}
            aria-label="Delete notification"
            title="Remove notification"
            className="w-8 h-8 rounded-full flex items-center justify-center ng-muted opacity-40 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/10 transition-opacity shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  const renderPersonRow = (person: SuggestedPerson, ctaLabel: 'Nantag back' | 'Nantag') => {
    const isBusy = Boolean(busyFollowIds[person.id]);
    return (
      <div key={`${ctaLabel}-${person.id}`} className="flex items-center gap-3 px-4 py-2">
        <button
          type="button"
          onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
          className="shrink-0"
        >
          <Avatar
            src={person.avatarUrl}
            name={person.displayName}
            size="md"
            className="[&>div]:w-[48px] [&>div]:h-[48px]"
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
          className="flex-1 min-w-0 text-left"
        >
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-[14.5px] font-bold truncate">{person.displayName}</span>
            {person.hasBadge && <VerifiedBadge size="xs" />}
          </div>
          {renderMutualStack(person) || (
            <div className="text-[12.5px] ng-muted truncate">@{person.username}</div>
          )}
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => void handleToggleNantag(person.id, person.displayName)}
          className="h-[34px] min-w-[104px] px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] disabled:opacity-50 shrink-0 transition-colors"
        >
          {isBusy ? '...' : ctaLabel}
        </button>

        <button
          type="button"
          onClick={() => handleDismissSuggestion(person.id)}
          aria-label={`Dismiss ${person.displayName}`}
          className="w-8 h-8 flex items-center justify-center ng-muted hover:opacity-100 opacity-75 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  };

  const olderItems = [...grouped.week, ...grouped.earlier];
  const visibleWeekItems = showAllOlder ? grouped.week : grouped.week.slice(0, 4);
  const visibleEarlierItems = showAllOlder ? grouped.earlier : [];
  const hasHiddenOlder = !showAllOlder && (grouped.week.length > 4 || grouped.earlier.length > 0);

  return (
    <div className="max-w-xl mx-auto min-h-screen pb-28">
      {/* Top Bar matching reference */}
      <header
        className="sticky top-0 z-30 min-h-[56px] px-2.5 flex items-center justify-between backdrop-blur-md"
        style={{
          backgroundColor: 'var(--ng-bg)',
          paddingTop: 'env(safe-area-inset-top, 0px)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (window.history.length > 1) window.history.back();
              else onNavigate('/');
            }}
            aria-label="Go back"
            className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-6 h-6" strokeWidth={2} />
          </button>
          <h1 className="font-display text-[22px] font-bold tracking-tight truncate">
            Notifications
          </h1>
        </div>

        <button
          type="button"
          onClick={() => setToolsOpen((o) => !o)}
          aria-label="Filters and alert settings"
          className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
        >
          <SlidersHorizontal className="w-5 h-5" />
        </button>
      </header>

      {/* Collapsible Tools, Search & Filters Tray */}
      {toolsOpen && (
        <div className="mx-4 mb-3 p-3.5 rounded-2xl ng-surface border ng-border space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 ng-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search people or alerts..."
              className="w-full pl-9 pr-8 py-2 rounded-xl ng-surface-alt border ng-border text-sm outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 ng-muted"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: t('notif.all') },
                { id: 'unread', label: unreadCount > 0 ? `${t('notif.unread')} (${unreadCount})` : t('notif.unread') },
                { id: 'nantags', label: t('notif.nantags') },
                { id: 'likes', label: t('notif.likes') },
                { id: 'messages', label: t('notif.messages') },
                { id: 'silent', label: t('notif.silent') },
              ] as Array<{ id: FilterTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                  filter === tab.id
                    ? 'bg-[#4f6ef7] text-white border-transparent'
                    : 'ng-surface-alt ng-border ng-muted'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t ng-border">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#4f6ef7]/15 text-[#5b9bff]"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
            {items.some((i) => Boolean(i.readAt)) && (
              <button
                type="button"
                onClick={() => void handleClearRead()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ng-surface-alt border ng-border"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear read
              </button>
            )}
            <button
              type="button"
              disabled={snoozeBusy}
              onClick={() => void handleSnooze(isSnoozed ? 0 : 60)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ng-surface-alt border ng-border"
            >
              {isSnoozed ? <Volume2 className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {isSnoozed ? `Resume (DND ${formatSnoozeLabel(snoozedUntil)})` : 'Snooze 1h'}
            </button>
            {pushStatus.supported && !pushStatus.subscribed && pushStatus.permission !== 'denied' && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePush()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ng-surface-alt border ng-border"
              >
                <BellRing className="w-3.5 h-3.5 text-[#5b9bff]" />
                {pushBusy ? 'Enabling...' : 'Enable push'}
              </button>
            )}
            <button
              type="button"
              disabled={testBusy}
              onClick={() => void handleTestAlert()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ng-surface-alt border ng-border"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#5b9bff]" />
              Test alert
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/settings')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ng-surface-alt border ng-border ml-auto"
            >
              <Settings2 className="w-3.5 h-3.5" />
              {subscriptionCount > 0 ? `Alerts (${subscriptionCount} ${subscriptionCount === 1 ? 'device' : 'devices'})` : 'Settings'}
            </button>
          </div>
        </div>
      )}

      {/* Enable Push Notifications Banner */}
      <EnableNotificationsBanner
        variant="inline"
        onStatusChange={(next) => {
          setPushStatus(next);
          if (next.subscribed) void loadAll();
        }}
      />

      {/* Status banners */}
      {isSnoozed && (
        <div className="mx-4 mb-3 px-3.5 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-400 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <VolumeX className="w-4 h-4 shrink-0" />
            Snoozed for {formatSnoozeLabel(snoozedUntil)}
          </span>
          <button type="button" onClick={() => void handleSnooze(0)} className="font-bold underline">
            Resume
          </button>
        </div>
      )}
      {notice && (
        <div className="mx-4 mb-3 px-3.5 py-2 rounded-xl text-xs font-medium" style={{ backgroundColor: 'var(--ng-ok-bg)', color: 'var(--ng-ok)' }}>
          {notice}
        </div>
      )}
      {error && (
        <div className="mx-4 mb-3 px-3.5 py-2 rounded-xl text-xs font-medium" style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}>
          {error}
        </div>
      )}

      {/* "You're all caught up" Hero Row matching reference */}
      <div className="flex items-center gap-3.5 px-4 py-3">
        <div
          className="w-[52px] h-[52px] rounded-full flex items-center justify-center shrink-0"
          style={{ backgroundColor: 'var(--ng-surface-alt)' }}
        >
          <span className="w-7 h-7 rounded-full border-2 border-current flex items-center justify-center">
            {unreadCount === 0 ? (
              <Check className="w-4 h-4" strokeWidth={2.5} />
            ) : (
              <Clock className="w-4 h-4" strokeWidth={2.2} />
            )}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">
            {unreadCount === 0 ? "You're all caught up" : `${unreadCount} new ${unreadCount === 1 ? 'alert' : 'alerts'}`}
          </div>
          <button
            type="button"
            onClick={() => (unreadCount > 0 ? void handleMarkAllRead() : setToolsOpen((o) => !o))}
            className="text-[13.5px] font-medium text-[#60a5fa] hover:underline"
          >
            {unreadCount === 0 ? 'See activity filters & alert tools' : 'Mark all as read'}
          </button>
        </div>
      </div>

      {/* Loading Skeletons */}
      {loading ? (
        <div className="px-4 py-4 space-y-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="flex items-center gap-3 animate-pulse">
              <div className="w-[46px] h-[46px] rounded-full ng-surface-alt shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-3/4 rounded ng-surface-alt" />
                <div className="h-3 w-1/3 rounded ng-surface-alt" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4 pt-1">
          {/* Today */}
          {grouped.today.length > 0 && (
            <section className="space-y-1">
              <h2 className="px-4 py-1 text-[16px] font-bold tracking-tight">Today</h2>
              {grouped.today.map(renderNotificationRow)}
            </section>
          )}

          {/* Yesterday */}
          {grouped.yesterday.length > 0 && (
            <section className="space-y-1">
              <h2 className="px-4 py-1 text-[16px] font-bold tracking-tight">Yesterday</h2>
              {grouped.yesterday.map(renderNotificationRow)}
            </section>
          )}

          {/* Nantag suggestions inline inside feed (when viewing all & available) */}
          {filter === 'all' && visibleSuggestions.length > 0 && (
            <section className="space-y-1">
              {visibleSuggestions.slice(0, 2).map((person) => (
                <div key={`inline-sug-${person.id}`} className="flex items-center gap-3 px-4 py-2">
                  <button
                    type="button"
                    onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
                    className="shrink-0"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={person.displayName}
                      size="md"
                      className="[&>div]:w-[46px] [&>div]:h-[46px]"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/profile/${encodeURIComponent(person.username)}`)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <p className="text-[14px] leading-[1.3]">
                      <span className="opacity-90">Nantag suggestion: </span>
                      <span className="font-bold">{person.username}</span>
                    </p>
                    {person.mutualsCount > 0 ? (
                      <p className="text-[12.5px] ng-muted mt-0.5">
                        {person.mutualsCount} {person.mutualsCount === 1 ? 'mutual' : 'mutuals'}
                      </p>
                    ) : (
                      <p className="text-[12.5px] ng-muted mt-0.5">{person.displayName}</p>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busyFollowIds[person.id]}
                    onClick={() => void handleToggleNantag(person.id, person.displayName)}
                    className="h-[34px] min-w-[92px] px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] disabled:opacity-50 shrink-0"
                  >
                    Nantag
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* Last 7 days & Earlier */}
          {olderItems.length > 0 && (
            <section className="space-y-1">
              <h2 className="px-4 py-1 text-[16px] font-bold tracking-tight">Last 7 days</h2>
              {visibleWeekItems.map(renderNotificationRow)}
              {visibleEarlierItems.length > 0 && (
                <>
                  <h3 className="px-4 pt-3 pb-1 text-[15px] font-bold tracking-tight ng-muted">
                    Earlier
                  </h3>
                  {visibleEarlierItems.map(renderNotificationRow)}
                </>
              )}
              {hasHiddenOlder && (
                <button
                  type="button"
                  onClick={() => setShowAllOlder(true)}
                  className="w-full py-3 flex items-center justify-center gap-1.5 text-[14px] font-medium opacity-85 hover:opacity-100"
                >
                  <span>Show more</span>
                  <ChevronDown className="w-4 h-4" />
                </button>
              )}
            </section>
          )}

          {/* Empty state when filtered */}
          {filteredItems.length === 0 && (
            <div className="px-6 py-10 text-center space-y-2">
              {filter === 'silent' ? (
                <BellOff className="w-8 h-8 mx-auto ng-muted opacity-50" />
              ) : (
                <Bell className="w-8 h-8 mx-auto ng-muted opacity-50" />
              )}
              <p className="text-sm font-semibold">
                {filter === 'silent'
                  ? 'No muted notifications'
                  : searchQuery.trim()
                    ? 'No matching notifications'
                    : 'No notifications yet'}
              </p>
              <p className="text-xs ng-muted">
                Likes, Chronicle hearts, comments, messages, and new nantaggers will show up here.
              </p>
            </div>
          )}

          {/* People you don't nantag back (bottom section matching screenshot 1) */}
          {visibleNotBack.length > 0 && (
            <section className="pt-2 space-y-2">
              <h2 className="px-4 text-[17px] font-bold tracking-tight">
                People you don&apos;t nantag back
              </h2>
              <div className="space-y-1">
                {visibleNotBack.map((person) => renderPersonRow(person, 'Nantag back'))}
              </div>
            </section>
          )}

          {/* Extra discovery fallback when nobody is waiting for a nantag back */}
          {visibleNotBack.length === 0 && visibleSuggestions.length > 2 && (
            <section className="pt-2 space-y-2">
              <h2 className="px-4 text-[17px] font-bold tracking-tight">
                People you may know
              </h2>
              <div className="space-y-1">
                {visibleSuggestions.slice(2).map((person) => renderPersonRow(person, 'Nantag'))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
