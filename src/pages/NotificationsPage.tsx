import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Heart,
  MessageCircle,
  Moon,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest } from '../lib/api';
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

type FilterTab = 'all' | 'unread' | 'messages' | 'activity' | 'silent';

interface NotificationGroup {
  key: string;
  actor: NotificationItem['actor'];
  primaryType: NotificationItem['type'];
  title: string;
  items: NotificationItem[];
  unreadCount: number;
  latestAt: number;
  isMuted: boolean;
  isSilent: boolean;
  canReply: boolean;
  canMute: boolean;
}

interface NotificationsResponse {
  notifications: NotificationItem[];
  unreadCount: number;
  unreadMessagesCount?: number;
  subscriptionCount?: number;
  mutedActorIds?: number[];
  snoozedUntil?: number;
}

function getTypeMeta(type: NotificationItem['type']) {
  switch (type) {
    case 'message':
      return { Icon: MessageCircle, color: '#22c55e', badgeBg: '#16a34a', label: 'Message' };
    case 'like':
      return { Icon: Heart, color: '#ff3040', badgeBg: '#ec4899', label: 'Like' };
    case 'comment':
      return { Icon: MessageCircle, color: '#a855f7', badgeBg: '#9333ea', label: 'Comment' };
    case 'nantag':
      return { Icon: UserPlus, color: '#3b82f6', badgeBg: '#2563eb', label: 'Nantag' };
    case 'share':
      return { Icon: Send, color: '#10b981', badgeBg: '#059669', label: 'Share' };
    case 'badge':
      return { Icon: BadgeCheck, color: '#0095f6', badgeBg: '#0284c7', label: 'Badge' };
    case 'admin':
      return { Icon: ShieldCheck, color: '#f59e0b', badgeBg: '#d97706', label: 'Admin' };
    default:
      return { Icon: Bell, color: '#ec4899', badgeBg: '#db2777', label: 'Update' };
  }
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

function formatTimeShort(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'now';
  return formatRelativeTime(ts);
}

function getSystemAvatarColor(key: string, type: NotificationItem['type']): string {
  if (type === 'admin') return '#f59e0b';
  if (type === 'badge') return '#0095f6';
  if (key.includes('system')) return '#ff2e93';
  return '#ff2e93';
}

export function NotificationsPage({
  onNavigate,
  onStartMessage,
  onUnreadChange,
}: NotificationsPageProps) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [mutedActorIds, setMutedActorIds] = useState<number[]>([]);
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const initializedExpandRef = useRef(false);
  const [silentTrayOpen, setSilentTrayOpen] = useState(false);

  const [replyOpenKey, setReplyOpenKey] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replySendingKey, setReplySendingKey] = useState<string | null>(null);
  const [replySentKey, setReplySentKey] = useState<string | null>(null);

  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);

  const [pushStatus, setPushStatus] = useState<PushClientStatus>({
    supported: true,
    permission: 'default',
    subscribed: false,
  });
  const [pushBusy, setPushBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setError('');
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? '' : curr));
    }, 3500);
  }, []);

  const loadNotifications = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const res = await apiRequest<NotificationsResponse>('/api/notifications');
        setItems(res.notifications);
        setMutedActorIds(res.mutedActorIds ?? []);
        setSnoozedUntil(res.snoozedUntil ?? 0);
        onUnreadChange(res.unreadCount);
      } catch {
        // ignore transient poll failures
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onUnreadChange]
  );

  useEffect(() => {
    void loadNotifications();
    void getPushStatus().then(setPushStatus);
  }, [loadNotifications]);

  // Quiet 20-second refresh, paused while typing an inline reply
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || replyOpenKey !== null) return;
      void loadNotifications(true);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [loadNotifications, replyOpenKey]);

  const mutedSet = useMemo(() => new Set(mutedActorIds), [mutedActorIds]);

  const allGroups = useMemo<NotificationGroup[]>(() => {
    const map = new Map<string, NotificationGroup>();

    for (const item of items) {
      const hasActor = Boolean(item.actor?.id);
      const key = hasActor ? `actor:${item.actor!.id}` : `channel:${item.type}`;
      const existing = map.get(key);

      if (!existing) {
        const isMuted = hasActor ? mutedSet.has(item.actor!.id) : false;
        const isQuietSystem = !hasActor && item.type === 'system' && Boolean(item.readAt);
        map.set(key, {
          key,
          actor: item.actor,
          primaryType: item.type,
          title: item.actor ? item.actor.displayName : item.title || 'Nanogram',
          items: [item],
          unreadCount: item.readAt ? 0 : 1,
          latestAt: item.createdAt,
          isMuted,
          isSilent: isMuted || isQuietSystem,
          canReply: hasActor,
          canMute: hasActor,
        });
      } else {
        existing.items.push(item);
        if (!item.readAt) existing.unreadCount += 1;
        if (item.createdAt > existing.latestAt) {
          existing.latestAt = item.createdAt;
          existing.primaryType = item.type;
          if (!existing.actor) existing.title = item.title || existing.title;
        }
        // If any system item is unread, keep it out of Silent tray
        if (!existing.actor && existing.primaryType === 'system' && existing.unreadCount > 0) {
          existing.isSilent = false;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => b.latestAt - a.latestAt);
  }, [items, mutedSet]);

  // Expand the first active unread group (or newest active group) once on initial load
  useEffect(() => {
    if (initializedExpandRef.current || allGroups.length === 0) return;
    initializedExpandRef.current = true;
    const active = allGroups.filter((g) => !g.isSilent);
    const first = active.find((g) => g.unreadCount > 0) || active[0] || allGroups[0];
    if (first) {
      setExpandedKeys({ [first.key]: true });
    }
  }, [allGroups]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesSearch = useCallback(
    (group: NotificationGroup) => {
      if (!normalizedQuery) return true;
      if (group.title.toLowerCase().includes(normalizedQuery)) return true;
      if (group.actor?.username.toLowerCase().includes(normalizedQuery)) return true;
      return group.items.some(
        (n) =>
          n.title.toLowerCase().includes(normalizedQuery) ||
          (n.body && n.body.toLowerCase().includes(normalizedQuery))
      );
    },
    [normalizedQuery]
  );

  const filteredGroups = useMemo(() => {
    return allGroups.filter((group) => {
      if (!matchesSearch(group)) return false;
      switch (filter) {
        case 'unread':
          return group.unreadCount > 0;
        case 'messages':
          return group.items.some((i) => i.type === 'message' || i.type === 'share');
        case 'activity':
          return group.items.some((i) => i.type !== 'message');
        case 'silent':
          return group.isSilent;
        default:
          return true;
      }
    });
  }, [allGroups, filter, matchesSearch]);

  const activeGroups = useMemo(
    () => (filter === 'silent' ? [] : filteredGroups.filter((g) => !g.isSilent)),
    [filteredGroups, filter]
  );

  const silentGroups = useMemo(
    () =>
      filter === 'silent'
        ? filteredGroups
        : allGroups.filter((g) => g.isSilent && matchesSearch(g)),
    [allGroups, filter, filteredGroups, matchesSearch]
  );

  const unreadCount = useMemo(() => items.filter((i) => !i.readAt).length, [items]);
  const silentUnreadCount = useMemo(
    () => silentGroups.reduce((sum, g) => sum + g.unreadCount, 0),
    [silentGroups]
  );
  const isSnoozed = snoozedUntil > Date.now();

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/notifications/mark-read', { method: 'POST', body: {} });
      const now = Date.now();
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: now })));
      onUnreadChange(0);
      showNotice('All notifications marked as read.');
    } catch {
      setError('Could not mark notifications as read.');
    }
  };

  const handleMarkGroupRead = async (group: NotificationGroup) => {
    const unreadIds = group.items.filter((i) => !i.readAt).map((i) => i.id);
    if (unreadIds.length === 0) return;

    const now = Date.now();
    setItems((prev) =>
      prev.map((n) => (unreadIds.includes(n.id) ? { ...n, readAt: now } : n))
    );

    try {
      const payload = group.actor ? { actorId: group.actor.id } : { ids: unreadIds };
      const res = await apiRequest<{ unreadCount?: number }>('/api/notifications/mark-read', {
        method: 'POST',
        body: payload,
      });
      if (typeof res.unreadCount === 'number') {
        onUnreadChange(res.unreadCount);
      } else {
        onUnreadChange(Math.max(0, unreadCount - unreadIds.length));
      }
    } catch {
      void loadNotifications(true);
    }
  };

  const handleToggleMute = async (group: NotificationGroup) => {
    if (!group.actor) return;
    const actorId = group.actor.id;
    const nextMuted = !group.isMuted;

    setMutedActorIds((prev) =>
      nextMuted ? Array.from(new Set([...prev, actorId])) : prev.filter((id) => id !== actorId)
    );

    try {
      const res = await apiRequest<{ mutedActorIds: number[] }>('/api/notifications/mute', {
        method: 'POST',
        body: { actorId, muted: nextMuted },
      });
      setMutedActorIds(res.mutedActorIds);
      showNotice(
        nextMuted
          ? `${group.actor.displayName} moved to Silent.`
          : `${group.actor.displayName} unmuted.`
      );
      if (nextMuted) {
        setReplyOpenKey((curr) => (curr === group.key ? null : curr));
      }
    } catch {
      void loadNotifications(true);
      setError('Could not update mute setting.');
    }
  };

  const handleSendReply = async (group: NotificationGroup) => {
    if (!group.actor) return;
    const text = (replyDrafts[group.key] || '').trim();
    if (!text) return;

    setReplySendingKey(group.key);
    setError('');
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: { receiverId: group.actor.id, body: text },
      });
      setReplyDrafts((prev) => ({ ...prev, [group.key]: '' }));
      setReplySentKey(group.key);
      void handleMarkGroupRead(group);
      showNotice(`Reply sent to ${group.actor.displayName}.`);
      window.setTimeout(() => {
        setReplySentKey((curr) => (curr === group.key ? null : curr));
        setReplyOpenKey((curr) => (curr === group.key ? null : curr));
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply.');
    } finally {
      setReplySendingKey(null);
    }
  };

  const handleOpenItem = async (item: NotificationItem) => {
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
    if (item.targetUrl && item.targetUrl !== '/notifications') {
      onNavigate(item.targetUrl);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiRequest(`/api/notifications/${id}`, { method: 'DELETE' });
      setItems((prev) => {
        const next = prev.filter((n) => n.id !== id);
        onUnreadChange(next.filter((n) => !n.readAt).length);
        return next;
      });
    } catch {
      setError('Could not remove notification.');
    }
  };

  const handleSnooze = async (minutes: number) => {
    setSnoozeBusy(true);
    setSnoozeMenuOpen(false);
    try {
      const res = await apiRequest<{ snoozedUntil: number }>('/api/notifications/snooze', {
        method: 'POST',
        body: { minutes },
      });
      setSnoozedUntil(res.snoozedUntil);
      showNotice(
        minutes === 0
          ? 'Do Not Disturb turned off. Alerts resumed.'
          : `Notifications snoozed for ${minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`}.`
      );
    } catch {
      setError('Could not update snooze setting.');
    } finally {
      setSnoozeBusy(false);
    }
  };

  const handleSendTestAlert = async () => {
    setTestBusy(true);
    setError('');
    try {
      const res = await triggerTestPushNotification();
      await loadNotifications(true);
      if (res.sent > 0) {
        showNotice(`Test alert sent to ${res.sent} device${res.sent > 1 ? 's' : ''}.`);
      } else {
        showNotice('Test notification added to your inbox. Enable device push for OS shade alerts.');
      }
    } catch {
      setError('Could not send test alert.');
    } finally {
      setTestBusy(false);
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setNotice('');
    setError('');
    const result = await enablePushNotifications();
    if (result.ok) {
      setPushStatus(await getPushStatus());
      showNotice('Device push enabled. Grouped alerts with Reply & Mute are live.');
      try {
        await triggerTestPushNotification();
        await loadNotifications(true);
      } catch {
        // ignore test push failure
      }
    } else {
      setError(result.error);
      setPushStatus(await getPushStatus());
    }
    setPushBusy(false);
  };

  const renderGroupCard = (group: NotificationGroup) => {
    const expanded = Boolean(expandedKeys[group.key]);
    const latest = group.items[0];
    const { Icon: TypeIcon, badgeBg } = getTypeMeta(group.primaryType);
    const hasUnread = group.unreadCount > 0;
    const isReplying = replyOpenKey === group.key;
    const isSending = replySendingKey === group.key;
    const isSent = replySentKey === group.key;
    const visibleLines = group.items.slice(0, 6);
    const extraCount = Math.max(0, group.items.length - visibleLines.length);
    const systemColor = getSystemAvatarColor(group.key, group.primaryType);

    return (
      <article
        key={group.key}
        className="rounded-[22px] border transition-all duration-200 overflow-hidden bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06] shadow-[0_2px_10px_rgba(0,0,0,0.04)] dark:shadow-[0_6px_22px_rgba(0,0,0,0.42)]"
      >
        {/* Card Header (Always Visible — matches Android/WhatsApp grouped shade) */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => toggleExpand(group.key)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleExpand(group.key);
            }
          }}
          className="flex items-center gap-3.5 px-4 py-3.5 select-none hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
        >
          {/* Avatar / Channel Icon + Tiny Overlapping App Badge */}
          <div className="relative shrink-0">
            {group.actor ? (
              <Avatar
                src={group.actor.avatarUrl}
                name={group.actor.displayName}
                size="md"
              />
            ) : (
              <span
                className="w-10 h-10 rounded-full flex items-center justify-center text-white shadow-sm"
                style={{ backgroundColor: systemColor }}
              >
                <TypeIcon className="w-5 h-5" strokeWidth={2.2} />
              </span>
            )}
            <span
              className="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full flex items-center justify-center text-white border-2 border-white dark:border-[#1b2024]"
              style={{ backgroundColor: badgeBg }}
            >
              <TypeIcon className="w-2.5 h-2.5" strokeWidth={2.6} />
            </span>
          </div>

          {/* Header Copy */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[14.5px] truncate ${
                  hasUnread ? 'font-bold text-zinc-950 dark:text-white' : 'font-semibold text-zinc-800 dark:text-zinc-100'
                }`}
              >
                {group.title}
              </span>
              {group.actor?.hasBadge && <VerifiedBadge size="xs" />}

              {expanded ? (
                <>
                  <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400 shrink-0 hidden sm:inline">
                    • Nanogram
                  </span>
                  <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400 shrink-0">
                    • {formatTimeShort(group.latestAt)}
                  </span>
                </>
              ) : (
                <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400 shrink-0">
                  • {formatTimeShort(group.latestAt)}
                </span>
              )}

              {group.isMuted ? (
                <BellOff className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              ) : hasUnread ? (
                <Bell className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-200 fill-current shrink-0" />
              ) : null}

              {group.unreadCount > 1 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#0095f6]/15 text-[#0095f6] dark:bg-[#5b9bff]/20 dark:text-[#7db3ff] font-mono-num shrink-0">
                  {group.unreadCount}
                </span>
              )}
            </div>

            {/* Collapsed Single-Line Preview */}
            {!expanded && (
              <p className="text-[13px] text-zinc-600 dark:text-zinc-300/90 truncate mt-0.5">
                {latest.body || latest.title}
              </p>
            )}
          </div>

          {/* Circular Expand/Collapse Toggle */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(group.key);
            }}
            aria-label={expanded ? 'Collapse notification group' : 'Expand notification group'}
            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-black/[0.06] dark:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.1] dark:hover:bg-white/[0.16] transition-colors"
          >
            {expanded ? (
              <ChevronUp className="w-4 h-4" strokeWidth={2.2} />
            ) : (
              <ChevronDown className="w-4 h-4" strokeWidth={2.2} />
            )}
          </button>
        </div>

        {/* Expanded Stacked Rows + Inline Action Bar */}
        {expanded && (
          <div className="px-4 pb-3.5 pt-0.5 space-y-3">
            <div className="space-y-3">
              {visibleLines.map((item) => {
                const lineUnread = !item.readAt;
                const lineMeta = getTypeMeta(item.type);
                const LineIcon = lineMeta.Icon;

                return (
                  <div key={item.id} className="group/row flex items-start gap-3.5">
                    {/* Left Mini Avatar matching screenshot's stacked rows */}
                    <button
                      type="button"
                      onClick={() => void handleOpenItem(item)}
                      className="shrink-0 mt-0.5"
                      aria-label={`Open ${group.title}`}
                    >
                      {item.actor ? (
                        <Avatar
                          src={item.actor.avatarUrl}
                          name={item.actor.displayName}
                          size="sm"
                        />
                      ) : (
                        <span
                          className="w-8 h-8 rounded-full flex items-center justify-center text-white"
                          style={{ backgroundColor: lineMeta.badgeBg }}
                        >
                          <LineIcon className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>

                    {/* ~ Display Name + Message Body */}
                    <button
                      type="button"
                      onClick={() => void handleOpenItem(item)}
                      className="flex-1 min-w-0 text-left space-y-0.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-[13.5px] truncate ${
                            lineUnread
                              ? 'font-semibold text-zinc-950 dark:text-white'
                              : 'font-medium text-zinc-700 dark:text-zinc-200'
                          }`}
                        >
                          {item.actor ? `~ ${item.actor.displayName}` : item.title}
                        </span>
                        {lineUnread && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0095f6] dark:bg-[#5b9bff] shrink-0" />
                        )}
                        <span className="text-[11px] text-zinc-400 dark:text-zinc-500 font-mono-num shrink-0 ml-auto">
                          {formatTimeShort(item.createdAt)}
                        </span>
                      </div>
                      <p className="text-[13.5px] leading-snug text-zinc-700 dark:text-zinc-300 break-words">
                        {item.body || item.title}
                      </p>
                    </button>

                    {item.postPreview && (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/post/${item.postPreview!.id}`)}
                        className="w-11 h-11 rounded-xl overflow-hidden shrink-0 border border-zinc-200 dark:border-white/10 bg-black/10"
                        aria-label="Open post"
                      >
                        <MediaFrame
                          src={item.postPreview.mediaUrl}
                          kind={item.postPreview.mediaKind}
                          alt="Post preview"
                          controls={false}
                        />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      aria-label="Remove notification"
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0 opacity-70 hover:opacity-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}

              {extraCount > 0 && (
                <div className="pl-11 text-[11.5px] text-zinc-500 dark:text-zinc-400">
                  +{extraCount} earlier notification{extraCount > 1 ? 's' : ''} from {group.title}
                </div>
              )}
            </div>

            {/* Inline Quick Reply Box */}
            {isReplying && group.actor && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendReply(group);
                }}
                className="flex items-center gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/[0.08]"
              >
                <input
                  type="text"
                  autoFocus
                  value={replyDrafts[group.key] || ''}
                  onChange={(e) =>
                    setReplyDrafts((prev) => ({ ...prev, [group.key]: e.target.value }))
                  }
                  placeholder={`Reply to ${group.actor.displayName}...`}
                  maxLength={500}
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-full text-sm bg-zinc-100 dark:bg-[#111518] text-zinc-900 dark:text-white placeholder:text-zinc-400 dark:placeholder:text-zinc-500 border border-zinc-200 dark:border-white/[0.1] focus:outline-none focus:border-[#5b9bff]"
                />
                <button
                  type="submit"
                  disabled={isSending || !(replyDrafts[group.key] || '').trim()}
                  className="px-3.5 py-2 rounded-full text-xs font-semibold bg-[#0095f6] dark:bg-[#5b9bff] text-white hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1.5 shrink-0"
                >
                  {isSent ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Sent
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      {isSending ? 'Sending' : 'Send'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setReplyOpenKey(null)}
                  aria-label="Cancel reply"
                  className="p-2 rounded-full text-zinc-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                >
                  <X className="w-4 h-4" />
                </button>
              </form>
            )}

            {/* Inline Sky-Blue Action Row (matches Reply · Mark as read · Mute) */}
            <div className="flex flex-wrap items-center gap-x-7 gap-y-2 pl-12 pt-1.5">
              {group.canReply && (
                <button
                  type="button"
                  onClick={() => {
                    if (isReplying) {
                      setReplyOpenKey(null);
                    } else {
                      setReplyOpenKey(group.key);
                    }
                  }}
                  className="text-[13.5px] font-semibold text-[#0095f6] dark:text-[#60a5fa] hover:underline transition-colors"
                >
                  {isReplying ? 'Cancel' : 'Reply'}
                </button>
              )}

              {hasUnread && (
                <button
                  type="button"
                  onClick={() => void handleMarkGroupRead(group)}
                  className="text-[13.5px] font-semibold text-[#0095f6] dark:text-[#60a5fa] hover:underline transition-colors"
                >
                  Mark as read
                </button>
              )}

              {group.canMute && (
                <button
                  type="button"
                  onClick={() => void handleToggleMute(group)}
                  className="text-[13.5px] font-semibold text-[#0095f6] dark:text-[#60a5fa] hover:underline transition-colors"
                >
                  {group.isMuted ? 'Unmute' : 'Mute'}
                </button>
              )}

              {group.canReply && group.actor && (
                <button
                  type="button"
                  onClick={() => onStartMessage(group.actor!.id)}
                  className="ml-auto text-[12px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors"
                >
                  Open chat
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="max-w-xl mx-auto px-3.5 sm:px-4 py-5 lg:py-8 space-y-4 pb-28">
      {/* Header & Quick Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
            Notifications
            {unreadCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-xs font-bold font-mono-num bg-[#0095f6]/15 text-[#0095f6] dark:bg-[#5b9bff]/20 dark:text-[#7db3ff]">
                {unreadCount}
              </span>
            )}
          </h1>
          <p className="text-xs sm:text-sm ng-muted mt-0.5">
            Grouped alerts with quick reply, mute, and silent tray.
          </p>
        </div>

        <div className="flex items-center gap-1.5 relative">
          {/* Snooze / Do Not Disturb Menu */}
          <div className="relative">
            <button
              type="button"
              disabled={snoozeBusy}
              onClick={() => setSnoozeMenuOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold min-h-[36px] transition-colors ${
                isSnoozed
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  : 'ng-border ng-surface hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
              }`}
              title="Do Not Disturb / Snooze"
            >
              {isSnoozed ? <Moon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {isSnoozed ? `DND ${formatSnoozeLabel(snoozedUntil)}` : 'Snooze'}
            </button>

            {snoozeMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setSnoozeMenuOpen(false)}
                />
                <div className="absolute right-0 mt-1.5 w-44 rounded-2xl border shadow-xl z-30 p-1.5 bg-white dark:bg-[#1b2024] border-zinc-200 dark:border-white/[0.1]">
                  {[
                    { minutes: 0, label: 'Alerts on (Off)', icon: Volume2 },
                    { minutes: 60, label: 'Snooze 1 hour', icon: Clock },
                    { minutes: 480, label: 'Snooze 8 hours', icon: Moon },
                  ].map((opt) => {
                    const OptIcon = opt.icon;
                    return (
                      <button
                        key={opt.minutes}
                        type="button"
                        onClick={() => void handleSnooze(opt.minutes)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-left hover:bg-zinc-100 dark:hover:bg-white/[0.07] transition-colors"
                      >
                        <OptIcon className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={testBusy}
            onClick={() => void handleSendTestAlert()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border ng-border ng-surface text-xs font-semibold min-h-[36px] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] disabled:opacity-50"
            title="Send a test alert"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0095f6] dark:text-[#60a5fa]" />
            <span className="hidden sm:inline">{testBusy ? 'Sending...' : 'Test alert'}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/settings')}
            aria-label="Push settings"
            className="p-2 rounded-xl border ng-border ng-surface ng-muted min-h-[36px] min-w-[36px] flex items-center justify-center hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Active Snooze Banner */}
      {isSnoozed && (
        <div className="rounded-2xl px-4 py-2.5 border border-amber-500/30 bg-amber-500/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-700 dark:text-amber-300 font-medium">
            <VolumeX className="w-4 h-4 shrink-0" />
            <span>
              Push alerts are snoozed for {formatSnoozeLabel(snoozedUntil)}. Messages still arrive silently here.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleSnooze(0)}
            className="text-xs font-bold text-amber-700 dark:text-amber-200 underline shrink-0"
          >
            Resume
          </button>
        </div>
      )}

      {/* Push Opt-In Prompt */}
      {pushStatus.supported && !pushStatus.subscribed && pushStatus.permission !== 'denied' && (
        <div className="rounded-[22px] border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06]">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 bg-[#0095f6]/15 text-[#0095f6] dark:bg-[#5b9bff]/20 dark:text-[#60a5fa]">
              <BellRing className="w-5 h-5" />
            </span>
            <div>
              <div className="text-sm font-semibold">Enable shade notifications</div>
              <p className="text-xs ng-muted">
                Receive grouped OS alerts with inline Reply, Mark as read, and Mute actions.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={pushBusy}
            onClick={() => void handleEnablePush()}
            className="px-4 py-2 rounded-full text-xs font-semibold ng-btn-primary shrink-0 min-h-[38px] disabled:opacity-50"
          >
            {pushBusy ? 'Enabling...' : 'Enable'}
          </button>
        </div>
      )}

      {/* Feedback banners */}
      {notice && (
        <div
          className="text-xs font-medium px-4 py-2.5 rounded-2xl"
          style={{ backgroundColor: 'var(--ng-ok-bg)', color: 'var(--ng-ok)' }}
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          className="text-xs font-medium px-4 py-2.5 rounded-2xl"
          style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
        >
          {error}
        </div>
      )}

      {/* Search + Mark All Read */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search people or alerts..."
            className="w-full pl-9 pr-8 py-2.5 rounded-full text-sm bg-white dark:bg-[#1b2024] border border-zinc-200 dark:border-white/[0.08] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#0095f6] dark:focus:border-[#5b9bff]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#1b2024] text-xs font-semibold text-[#0095f6] dark:text-[#60a5fa] shrink-0"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mark all read</span>
          </button>
        )}
      </div>

      {/* Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'unread', label: unreadCount > 0 ? `Unread (${unreadCount})` : 'Unread' },
            { id: 'messages', label: 'Messages' },
            { id: 'activity', label: 'Activity' },
            { id: 'silent', label: silentGroups.length > 0 ? `Silent (${silentGroups.length})` : 'Silent' },
          ] as Array<{ id: FilterTab; label: string }>
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                active
                  ? 'bg-[#0095f6] dark:bg-[#5b9bff] text-white border-transparent'
                  : 'bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
        {refreshing && !loading && (
          <span className="ml-auto text-[11px] ng-muted px-2 shrink-0">Updating…</span>
        )}
      </div>

      {/* Main Notification Shade Cards */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="rounded-[22px] border p-4 animate-pulse bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06] flex items-center gap-3.5"
            >
              <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-white/10 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-40 rounded bg-zinc-200 dark:bg-white/10" />
                <div className="h-3 w-56 rounded bg-zinc-200/80 dark:bg-white/5" />
              </div>
            </div>
          ))}
        </div>
      ) : filter === 'silent' ? (
        silentGroups.length === 0 ? (
          <div className="rounded-[22px] border p-10 text-center space-y-2 bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06]">
            <BellOff className="w-8 h-8 mx-auto ng-muted opacity-50" />
            <div className="text-sm font-semibold">Silent tray is empty</div>
            <p className="text-xs ng-muted">
              Muted senders and quiet read alerts will gather here without buzzing your phone.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">{silentGroups.map(renderGroupCard)}</div>
        )
      ) : activeGroups.length === 0 && silentGroups.length === 0 ? (
        <div className="rounded-[22px] border p-10 text-center space-y-2 bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06]">
          <Bell className="w-8 h-8 mx-auto ng-muted opacity-50" />
          <div className="text-sm font-semibold">
            {normalizedQuery ? 'No matching notifications' : 'You are all caught up'}
          </div>
          <p className="text-xs ng-muted">
            {normalizedQuery
              ? 'Try clearing your search or switching tabs.'
              : 'When someone messages, likes, comments, or Nantags you, it will show up as a grouped card here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {activeGroups.length === 0 ? (
            <div className="rounded-[22px] border px-4 py-6 text-center text-xs ng-muted bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06]">
              No active notifications in this filter.
            </div>
          ) : (
            activeGroups.map(renderGroupCard)
          )}
        </div>
      )}

      {/* Android-style Silent Drawer (bottom tray matching screenshot) */}
      {!loading && filter !== 'silent' && (silentGroups.length > 0 || filter === 'all') && (
        <section className="pt-3 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[13px] font-semibold text-zinc-700 dark:text-zinc-200">
              Silent
            </span>
            {silentUnreadCount > 0 && (
              <span className="text-[11px] font-mono-num text-zinc-500 dark:text-zinc-400">
                {silentUnreadCount} unread
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (silentGroups.length > 0) setSilentTrayOpen((open) => !open);
            }}
            className="w-full rounded-[20px] px-4 py-3 border flex items-center gap-3 text-left transition-colors bg-white dark:bg-[#1b2024] border-zinc-200/80 dark:border-white/[0.06] hover:bg-zinc-50 dark:hover:bg-[#22282d]"
          >
            <div className="flex items-center gap-2">
              {silentGroups.length === 0 ? (
                <BellOff className="w-4 h-4 text-zinc-400 dark:text-zinc-500" />
              ) : (
                silentGroups.slice(0, 5).map((g) => {
                  const { Icon } = getTypeMeta(g.primaryType);
                  return (
                    <span
                      key={g.key}
                      className="w-6 h-6 rounded-full flex items-center justify-center bg-zinc-200/80 dark:bg-white/[0.09] text-zinc-600 dark:text-zinc-300"
                      title={g.title}
                    >
                      <Icon className="w-3.5 h-3.5" strokeWidth={2} />
                    </span>
                  );
                })
              )}
            </div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
              {silentGroups.length === 0
                ? 'No muted or silent alerts'
                : `${silentGroups.length} muted or quiet conversation${silentGroups.length > 1 ? 's' : ''}`}
            </span>
            {silentGroups.length > 0 && (
              <span className="ml-auto text-zinc-500 dark:text-zinc-400 shrink-0">
                {silentTrayOpen ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            )}
          </button>

          {silentTrayOpen && silentGroups.length > 0 && (
            <div className="space-y-2.5 pt-1">{silentGroups.map(renderGroupCard)}</div>
          )}
        </section>
      )}
    </div>
  );
}
