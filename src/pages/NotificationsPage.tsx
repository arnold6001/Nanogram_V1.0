import { useCallback, useEffect, useState } from 'react';
import {
  BadgeCheck,
  Bell,
  BellRing,
  CheckCheck,
  Heart,
  MessageCircle,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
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

function getTypeIcon(type: NotificationItem['type']) {
  switch (type) {
    case 'message':
      return { Icon: MessageCircle, color: '#0095f6' };
    case 'like':
      return { Icon: Heart, color: '#ff3040' };
    case 'comment':
      return { Icon: MessageCircle, color: '#a855f7' };
    case 'nantag':
      return { Icon: UserPlus, color: '#0095f6' };
    case 'share':
      return { Icon: Send, color: '#10b981' };
    case 'badge':
      return { Icon: BadgeCheck, color: '#0095f6' };
    case 'admin':
      return { Icon: ShieldCheck, color: '#f59e0b' };
    default:
      return { Icon: Bell, color: '#0095f6' };
  }
}

export function NotificationsPage({
  onNavigate,
  onStartMessage,
  onUnreadChange,
}: NotificationsPageProps) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'messages' | 'activity'>('all');
  const [loading, setLoading] = useState(true);
  const [pushStatus, setPushStatus] = useState<PushClientStatus>({
    supported: true,
    permission: 'default',
    subscribed: false,
  });
  const [pushBusy, setPushBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiRequest<{
        notifications: NotificationItem[];
        unreadCount: number;
      }>('/api/notifications');
      setItems(res.notifications);
      onUnreadChange(res.unreadCount);
    } catch {
      // ignore fetch error
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange]);

  useEffect(() => {
    void loadNotifications();
    void getPushStatus().then(setPushStatus);
  }, [loadNotifications]);

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/notifications/mark-read', { method: 'POST', body: {} });
      const now = Date.now();
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: now })));
      onUnreadChange(0);
    } catch {
      // ignore
    }
  };

  const handleOpenItem = async (item: NotificationItem) => {
    if (!item.readAt) {
      void apiRequest('/api/notifications/mark-read', {
        method: 'POST',
        body: { ids: [item.id] },
      }).then((res) => {
        const unread = (res as { unreadCount?: number }).unreadCount;
        if (typeof unread === 'number') onUnreadChange(unread);
      });
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAt: Date.now() } : n)));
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
      // ignore
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setNotice('');
    setError('');
    const result = await enablePushNotifications();
    if (result.ok) {
      setPushStatus(await getPushStatus());
      setNotice('Device push notifications enabled. Messages and activity will appear on your screen.');
      try {
        await triggerTestPushNotification();
        await loadNotifications();
      } catch {
        // ignore test push error
      }
    } else {
      setError(result.error);
      setPushStatus(await getPushStatus());
    }
    setPushBusy(false);
  };

  const filtered = items.filter((item) => {
    if (filter === 'messages') return item.type === 'message' || item.type === 'share';
    if (filter === 'activity') return item.type !== 'message';
    return true;
  });

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const groups: Array<{ label: string; rows: NotificationItem[] }> = [
    { label: 'Today', rows: filtered.filter((i) => now - i.createdAt < dayMs) },
    {
      label: 'This week',
      rows: filtered.filter((i) => now - i.createdAt >= dayMs && now - i.createdAt < 7 * dayMs),
    },
    { label: 'Earlier', rows: filtered.filter((i) => now - i.createdAt >= 7 * dayMs) },
  ].filter((g) => g.rows.length > 0);

  const unreadCount = items.filter((i) => !i.readAt).length;

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="text-xs sm:text-sm ng-muted">
            Messages, likes, comments, Nantags, and account updates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[38px]"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('/settings')}
            className="px-3 py-2 rounded-xl border ng-border text-xs font-semibold ng-muted min-h-[38px]"
          >
            Push settings
          </button>
        </div>
      </div>

      {/* Inline Push Opt-In prompt (when not yet subscribed) */}
      {pushStatus.supported && !pushStatus.subscribed && pushStatus.permission !== 'denied' && (
        <div className="ng-surface border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--ng-accent-soft)', color: 'var(--ng-brand-blue)' }}
            >
              <BellRing className="w-5 h-5" />
            </span>
            <div>
              <div className="text-sm font-semibold">Turn on device notifications</div>
              <p className="text-xs ng-muted">
                Get instant alerts in your notification panel whenever someone messages or interacts with you.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={pushBusy}
            onClick={handleEnablePush}
            className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary shrink-0 min-h-[40px] disabled:opacity-50"
          >
            {pushBusy ? 'Enabling...' : 'Enable'}
          </button>
        </div>
      )}

      {notice && (
        <div
          className="text-xs px-4 py-2.5 rounded-xl"
          style={{ backgroundColor: 'var(--ng-ok-bg)', color: 'var(--ng-ok)' }}
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          className="text-xs px-4 py-2.5 rounded-xl"
          style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
        >
          {error}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 border-b ng-border pb-2.5">
        {[
          { id: 'all' as const, label: 'All' },
          { id: 'messages' as const, label: 'Messages' },
          { id: 'activity' as const, label: 'Activity' },
        ].map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors"
              style={{
                backgroundColor: active ? 'var(--ng-accent-soft)' : 'transparent',
                color: active ? 'var(--ng-text)' : 'var(--ng-text-muted)',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="text-sm ng-muted text-center py-12">Loading notifications...</p>
      ) : groups.length === 0 ? (
        <div className="ng-surface border rounded-2xl p-10 text-center space-y-2">
          <Bell className="w-8 h-8 mx-auto ng-muted opacity-50" />
          <div className="text-sm font-semibold">You are all caught up</div>
          <p className="text-xs ng-muted">
            When someone messages you, likes, comments, or Nantags you, it will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.label} className="space-y-2">
              <h2 className="text-xs font-semibold ng-muted px-1">{group.label}</h2>
              <div
                className="ng-surface border rounded-2xl divide-y overflow-hidden"
                style={{ borderColor: 'var(--ng-border)' }}
              >
                {group.rows.map((item) => {
                  const { Icon, color } = getTypeIcon(item.type);
                  const unread = !item.readAt;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-3 px-4 py-3.5 transition-colors"
                      style={{
                        backgroundColor: unread ? 'var(--ng-accent-soft)' : 'transparent',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenItem(item)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <div className="relative shrink-0">
                          {item.actor ? (
                            <Avatar
                              src={item.actor.avatarUrl}
                              name={item.actor.displayName}
                              size="md"
                            />
                          ) : (
                            <span className="w-10 h-10 rounded-full ng-ring-gradient flex items-center justify-center text-white">
                              <Bell className="w-4 h-4" />
                            </span>
                          )}
                          <span
                            className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center text-white border-2"
                            style={{ backgroundColor: color, borderColor: 'var(--ng-surface)' }}
                          >
                            <Icon className="w-2.5 h-2.5" strokeWidth={2.5} />
                          </span>
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1 text-sm leading-snug">
                            <span className="font-semibold truncate">{item.title}</span>
                            {item.actor?.hasBadge && <VerifiedBadge size="xs" />}
                          </div>
                          {item.body && (
                            <p className="text-xs ng-muted line-clamp-2">{item.body}</p>
                          )}
                          <div className="text-[11px] ng-muted font-mono-num">
                            {formatRelativeTime(item.createdAt)}
                          </div>
                        </div>
                      </button>

                      {item.postPreview && (
                        <button
                          type="button"
                          onClick={() => onNavigate(`/post/${item.postPreview!.id}`)}
                          className="w-11 h-11 rounded-lg overflow-hidden shrink-0 border ng-border bg-black/10"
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
                        className="p-2 ng-muted hover:opacity-80 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
