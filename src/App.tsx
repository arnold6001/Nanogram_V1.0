import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Download, Phone, PhoneOff, Video, X } from 'lucide-react';
import { Avatar } from './components/Avatar';
import { ChatCallModal, type CallSessionPayload } from './components/ChatCallModal';
import { CreateModal, type CreateMode } from './components/CreateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NanogramLogo } from './components/NanogramLogo';
import { Navigation } from './components/Navigation';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PushPermissionModal } from './components/PushPermissionModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PreferencesProvider, usePreferences } from './context/PreferencesContext';
import { ThemeProvider } from './context/ThemeContext';
import { apiRequest } from './lib/api';
import { installBackgroundMediaStopper } from './lib/mediaControl';
import { isDataSaverEnabled } from './lib/offlineCache';
import { syncExistingPushSubscription, syncMedianPushIdentity, updateAppBadge } from './lib/push';
import { connectRealtime, subscribeRealtime } from './lib/realtime';
import { AdminPage } from './pages/AdminPage';
import { AuthPages } from './pages/AuthPages';
import { EchoesPage } from './pages/EchoesPage';
import { FeedPage } from './pages/FeedPage';
import { FriendsPage } from './pages/FriendsPage';
import { InsightsPage } from './pages/InsightsPage';
import { LegalPages } from './pages/LegalPages';
import { MessagesPage } from './pages/MessagesPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PostDetailPage } from './pages/PostDetailPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SavedPage } from './pages/SavedPage';
import { SettingsPage } from './pages/SettingsPage';

function NanogramRouter() {
  const { user, authLoading } = useAuth();
  const { t } = usePreferences();
  const [pathname, setPathname] = useState(() => window.location.pathname || '/');
  const [createMode, setCreateMode] = useState<CreateMode | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [messagePeerId, setMessagePeerId] = useState<number | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const peer = Number(params.get('peer'));
    return Number.isInteger(peer) && peer > 0 ? peer : null;
  });
  const [messagePeerUsername, setMessagePeerUsername] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const uname = params.get('username')?.trim();
    if (uname) return uname;
    if (window.location.pathname === '/ai') return 'nano_ai';
    return null;
  });
  const [messageGroupId, setMessageGroupId] = useState<number | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const gid = Number(params.get('group'));
    return Number.isInteger(gid) && gid > 0 ? gid : null;
  });
  const [messageRoomId, setMessageRoomId] = useState<number | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const rid = Number(params.get('room'));
    return Number.isInteger(rid) && rid > 0 ? rid : null;
  });
  const [messagePrefillQuery, setMessagePrefillQuery] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('q')?.trim() || '';
  });
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [toast, setToast] = useState<{
    title: string;
    body: string;
    target: string;
    avatarUrl?: string;
  } | null>(null);
  const [ringingCall, setRingingCall] = useState<CallSessionPayload | null>(null);
  const [acceptedCall, setAcceptedCall] = useState<CallSessionPayload | null>(null);
  const [inActiveMobileChat, setInActiveMobileChat] = useState(false);
  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const prevUnreadRef = useRef<number | null>(null);
  const prevLatestNotifIdRef = useRef<number | null>(null);

  const navigate = useCallback((nextPath: string) => {
    const [pathOnly, queryString] = nextPath.split('?');
    let normalizedPath = pathOnly || '/';
    if (normalizedPath === '/ai') {
      normalizedPath = '/messages';
      setMessagePeerId(null);
      setMessageGroupId(null);
      setMessageRoomId(null);
      setMessagePeerUsername('nano_ai');
      window.history.pushState({}, '', '/messages?username=nano_ai');
      setPathname('/messages');
      window.scrollTo({ top: 0 });
      return;
    }
    if (queryString) {
      const params = new URLSearchParams(queryString);
      const peer = Number(params.get('peer'));
      const gid = Number(params.get('group'));
      const rid = Number(params.get('room'));
      const uname = params.get('username')?.trim();
      const qPrefill = params.get('q')?.trim() || '';
      if (normalizedPath.startsWith('/messages')) {
        setMessagePrefillQuery(qPrefill);
        if (Number.isInteger(gid) && gid > 0) {
          setMessageGroupId(gid);
          setMessageRoomId(null);
          setMessagePeerId(null);
          setMessagePeerUsername(null);
        } else if (Number.isInteger(rid) && rid > 0) {
          setMessageRoomId(rid);
          setMessageGroupId(null);
          setMessagePeerId(null);
          setMessagePeerUsername(null);
        } else if (Number.isInteger(peer) && peer > 0) {
          setMessagePeerId(peer);
          setMessageGroupId(null);
          setMessageRoomId(null);
          setMessagePeerUsername(null);
        } else if (uname) {
          setMessagePeerId(null);
          setMessageGroupId(null);
          setMessageRoomId(null);
          setMessagePeerUsername(uname);
        }
      }
    } else if (normalizedPath.startsWith('/messages')) {
      setMessageGroupId(null);
      setMessageRoomId(null);
      setMessagePeerId(null);
      setMessagePeerUsername(null);
      setMessagePrefillQuery('');
    }
    const fullUrl = queryString ? `${normalizedPath}?${queryString}` : normalizedPath;
    if (window.location.pathname + window.location.search !== fullUrl) {
      window.history.pushState({}, '', fullUrl);
    }
    setPathname(normalizedPath);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const currentPath = window.location.pathname || '/';
      setPathname(currentPath === '/ai' ? '/messages' : currentPath);
      const params = new URLSearchParams(window.location.search);
      const peer = Number(params.get('peer'));
      const gid = Number(params.get('group'));
      const rid = Number(params.get('room'));
      const uname = params.get('username')?.trim();
      const qPrefill = params.get('q')?.trim() || '';
      if (currentPath === '/ai') {
        setMessagePeerId(null);
        setMessageGroupId(null);
        setMessageRoomId(null);
        setMessagePeerUsername('nano_ai');
        setMessagePrefillQuery(qPrefill);
      } else if (currentPath.startsWith('/messages')) {
        setMessagePrefillQuery(qPrefill);
        if (Number.isInteger(gid) && gid > 0) {
          setMessageGroupId(gid);
          setMessageRoomId(null);
          setMessagePeerId(null);
          setMessagePeerUsername(null);
        } else if (Number.isInteger(rid) && rid > 0) {
          setMessageRoomId(rid);
          setMessageGroupId(null);
          setMessagePeerId(null);
          setMessagePeerUsername(null);
        } else if (Number.isInteger(peer) && peer > 0) {
          setMessagePeerId(peer);
          setMessageGroupId(null);
          setMessageRoomId(null);
          setMessagePeerUsername(null);
        } else if (uname) {
          setMessagePeerId(null);
          setMessageGroupId(null);
          setMessageRoomId(null);
          setMessagePeerUsername(uname);
        } else {
          setMessageGroupId(null);
          setMessageRoomId(null);
          setMessagePeerId(null);
          setMessagePeerUsername(null);
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Listen for push notification clicks forwarded from the service worker
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NANOGRAM_NAVIGATE' && typeof event.data.url === 'string') {
        navigate(event.data.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  // Auto-sync Web Push subscription, Median OneSignal identity, & realtime SSE stream when signed in
  useEffect(() => {
    syncMedianPushIdentity(user ? user.id : null, user?.username);
    connectRealtime(user ? user.id : null);
    if (user) {
      void syncExistingPushSubscription();
      void apiRequest('/api/gamification/checkin', { method: 'POST' }).catch(() => {});
    }
  }, [user]);

  // Stop all music and video audio immediately when user hits Home button / leaves app
  useEffect(() => {
    return installBackgroundMediaStopper();
  }, []);

  // Poll unread notifications and message counts while signed in
  useEffect(() => {
    if (!user) {
      setUnreadNotificationsCount(0);
      setUnreadMessagesCount(0);
      updateAppBadge(0);
      prevUnreadRef.current = null;
      prevLatestNotifIdRef.current = null;
      return;
    }

    let cancelled = false;
    const fetchCounts = async () => {
      try {
        const res = await apiRequest<{
          unreadCount: number;
          unreadMessagesCount: number;
          latestUnread?: {
            id: number;
            title: string;
            body: string;
            targetUrl: string;
            avatarUrl?: string;
          } | null;
        }>('/api/notifications/unread-count');
        if (cancelled) return;
        setUnreadNotificationsCount(res.unreadCount);
        setUnreadMessagesCount(res.unreadMessagesCount);
        updateAppBadge(res.unreadCount + res.unreadMessagesCount);

        if (prevUnreadRef.current !== null) {
          const latest = res.latestUnread;
          const isNewNotifId = Boolean(latest && latest.id !== prevLatestNotifIdRef.current);
          const countRose = res.unreadCount > prevUnreadRef.current;
          if (isNewNotifId || countRose) {
            if (!window.location.pathname.startsWith('/notifications')) {
              setToast(
                latest
                  ? {
                      title: latest.title,
                      body: latest.body,
                      target: latest.targetUrl,
                      avatarUrl: latest.avatarUrl,
                    }
                  : {
                      title: 'Nanogram',
                      body: res.unreadMessagesCount > 0 ? 'You have a new message.' : 'Tap to view your latest activity.',
                      target: '/notifications',
                    }
              );
            }
            // When user switched out of the tab and native permission is granted, surface OS notification banner
            if (
              document.hidden &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted' &&
              latest
            ) {
              try {
                const n = new Notification(latest.title || 'Nanogram', {
                  body: latest.body || 'New activity on Nanogram',
                  icon: latest.avatarUrl || '/pwa-192x192.png',
                  tag: `ng-live-${latest.id}`,
                });
                n.onclick = () => {
                  window.focus();
                  navigate(latest.targetUrl || '/notifications');
                  n.close();
                };
              } catch {
                // ignore restricted WebView Notification constructor
              }
            }
          }
        }
        prevUnreadRef.current = res.unreadCount;
        prevLatestNotifIdRef.current = res.latestUnread?.id ?? prevLatestNotifIdRef.current;
      } catch {
        // ignore transient polling error
      }
    };

    void fetchCounts();
    const pollMs = isDataSaverEnabled() ? 35000 : 25000;
    const timer = window.setInterval(() => {
      void fetchCounts();
    }, pollMs);

    const unsubscribeNotif = subscribeRealtime<{
      id: number;
      type: string;
      title: string;
      body: string;
      targetUrl: string;
      avatarUrl?: string;
    }>('notification:new', (evt) => {
      if (cancelled || !evt) return;
      if (evt.id && prevLatestNotifIdRef.current === evt.id) return;
      prevLatestNotifIdRef.current = evt.id;
      setUnreadNotificationsCount((prev) => {
        const next = prev + 1;
        prevUnreadRef.current = next;
        updateAppBadge(next + (evt.type === 'message' ? 1 : 0));
        return next;
      });
      if (evt.type === 'message') {
        setUnreadMessagesCount((prev) => prev + 1);
      }
      if (evt.type === 'system' && /update/i.test(evt.title || '')) {
        apiRequest<{
          update: { version: string; message: string; downloadUrl: string; updatedAt: number } | null;
        }>('/api/app-update')
          .then((res) => {
            if (!cancelled && res.update) {
              setAppUpdate(res.update);
            }
          })
          .catch(() => {
            // ignore offline
          });
      }
      if (!window.location.pathname.startsWith('/notifications')) {
        setToast({
          title: evt.title || 'Nanogram',
          body: evt.body || 'New activity on Nanogram',
          target: evt.targetUrl || '/notifications',
          avatarUrl: evt.avatarUrl,
        });
      }
      if (
        document.hidden &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          const n = new Notification(evt.title || 'Nanogram', {
            body: evt.body || 'New activity on Nanogram',
            icon: evt.avatarUrl || '/pwa-192x192.png',
            tag: `ng-live-${evt.id}`,
          });
          n.onclick = () => {
            window.focus();
            navigate(evt.targetUrl || '/notifications');
            n.close();
          };
        } catch {
          // ignore restricted WebView Notification constructor
        }
      }
      // Sync authoritative counts shortly in background without delaying the popup
      window.setTimeout(() => {
        if (!cancelled) void fetchCounts();
      }, 400);
    });

    const unsubscribeNotifRemoved = subscribeRealtime<{
      ids?: number[];
      unreadCount?: number;
    }>('notification:removed', (evt) => {
      if (cancelled || !evt || typeof evt.unreadCount !== 'number') return;
      setUnreadNotificationsCount(evt.unreadCount);
      prevUnreadRef.current = evt.unreadCount;
      updateAppBadge(evt.unreadCount);
    });

    const onFocus = () => void fetchCounts();
    const onVisibility = () => {
      if (!document.hidden) void fetchCounts();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribeNotif();
      unsubscribeNotifRemoved();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user, pathname, refreshKey, navigate]);

  // Check for Admin-published App Update
  const [appUpdate, setAppUpdate] = useState<{
    version: string;
    message: string;
    downloadUrl: string;
    updatedAt: number;
  } | null>(null);

  useEffect(() => {
    if (!user) {
      setAppUpdate(null);
      return;
    }
    let cancelled = false;
    apiRequest<{
      update: { version: string; message: string; downloadUrl: string; updatedAt: number } | null;
    }>('/api/app-update')
      .then((res) => {
        if (cancelled || !res.update) return;
        const dismissed = localStorage.getItem('ng_dismissed_update_version');
        if (dismissed === res.update.version) return;
        setAppUpdate(res.update);
      })
      .catch(() => {
        // ignore if offline
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Auto-dismiss live in-app toast
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Global keyboard shortcuts: / opens Search, Escape dismisses live toast
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.key === 'Escape' && toast) {
        setToast(null);
        return;
      }
      if (!isTyping && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === '/') {
        event.preventDefault();
        navigate('/search');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, toast, navigate]);

  // Instant incoming calls via SSE + fallback poll + push notification action deep-link handling
  useEffect(() => {
    if (!user) {
      setRingingCall(null);
      setAcceptedCall(null);
      return;
    }
    let cancelled = false;
    const handleIncomingCallPayload = (incoming: CallSessionPayload | null) => {
      if (cancelled || acceptedCall) return;
      if (!incoming) {
        setRingingCall(null);
        return;
      }
      if (handledCallIdsRef.current.has(incoming.id)) return;
      // Check if user tapped Answer/Decline from a push notification deep link
      try {
        const params = new URLSearchParams(window.location.search);
        const paramCallId = params.get('callId');
        const paramAction = params.get('callAction');
        if (paramCallId && paramCallId === incoming.id && (paramAction === 'answer' || paramAction === 'decline')) {
          handledCallIdsRef.current.add(incoming.id);
          params.delete('callId');
          params.delete('callAction');
          const nextSearch = params.toString();
          window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
          if (paramAction === 'answer') {
            setAcceptedCall(incoming);
            setRingingCall(null);
            return;
          }
          setRingingCall(null);
          void apiRequest(`/api/calls/${incoming.id}/end`, {
            method: 'POST',
            body: { reason: 'declined' },
          }).catch(() => {});
          return;
        }
      } catch {
        // ignore URL parsing errors
      }
      setRingingCall(incoming);
    };

    const unsubCall = subscribeRealtime<{ call: CallSessionPayload }>('call:incoming', (payload) => {
      if (payload?.call) {
        handleIncomingCallPayload(payload.call);
      }
    });

    const checkIncoming = async () => {
      if (acceptedCall) return;
      try {
        const res = await apiRequest<{ call: CallSessionPayload | null }>('/api/calls/incoming');
        handleIncomingCallPayload(res.call);
      } catch {
        // ignore transient errors
      }
    };
    void checkIncoming();
    const timer = window.setInterval(() => void checkIncoming(), 5000);
    return () => {
      cancelled = true;
      unsubCall();
      window.clearInterval(timer);
    };
  }, [user, acceptedCall]);

  // Subtle incoming call chime while ringing
  useEffect(() => {
    if (!ringingCall || acceptedCall) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let ctx: AudioContext | null = null;
    let cancelled = false;
    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }
    const chime = () => {
      if (cancelled || !ctx || ctx.state === 'closed') return;
      try {
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
        const now = ctx.currentTime;
        // Phone-style double ring pattern
        [0, 0.45].forEach((offset) => {
          [480, 620].forEach((freq) => {
            const osc = ctx!.createOscillator();
            const gain = ctx!.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + offset);
            gain.gain.setValueAtTime(0.0001, now + offset);
            gain.gain.exponentialRampToValueAtTime(0.06, now + offset + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.36);
            osc.connect(gain);
            gain.connect(ctx!.destination);
            osc.start(now + offset);
            osc.stop(now + offset + 0.38);
          });
        });
        try {
          navigator.vibrate?.([220, 120, 220]);
        } catch {
          // ignore unsupported vibrate
        }
      } catch {
        // ignore audio restriction
      }
    };
    chime();
    const timer = window.setInterval(chime, 2600);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    };
  }, [ringingCall, acceptedCall]);

  const handleStartMessage = (userId: number) => {
    setMessagePeerId(userId);
    navigate(`/messages?peer=${userId}`);
  };

  // Public Legal & App Store pages (no login required)
  if (pathname === '/about' || pathname === '/privacy' || pathname === '/terms') {
    const legalPage = pathname === '/privacy' ? 'privacy' : pathname === '/terms' ? 'terms' : 'about';
    return <LegalPages page={legalPage} onNavigate={navigate} isAuthenticated={Boolean(user)} />;
  }

  // Hidden Admin Panel routes (never linked from public navigation)
  if (pathname === '/marnmin/login' || pathname === '/marnmin') {
    return <AdminPage onNavigate={navigate} />;
  }

  // Wait for persistent session restoration before showing login screen
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="animate-pulse">
            <NanogramLogo size={54} />
          </div>
          <span className="font-display text-lg font-bold tracking-tight">Nanogram</span>
        </div>
      </div>
    );
  }

  // Strict Authentication Entry Point for unauthenticated visitors
  if (!user) {
    const initialMode =
      pathname === '/register'
        ? 'register'
        : pathname === '/forgot-password'
          ? 'forgot'
          : 'login';
    return <AuthPages key={initialMode} initialMode={initialMode} onNavigate={navigate} />;
  }

  const profileMatch = pathname.match(/^\/profile\/([^/]+)/);
  const postMatch = pathname.match(/^\/post\/(\d+)/);
  const searchTagMatch = pathname.match(/^\/search\/tag\/([^/]+)/);

  let content = (
    <FeedPage
      refreshKey={refreshKey}
      onRefresh={() => setRefreshKey((k) => k + 1)}
      onNavigate={navigate}
      onOpenCreate={(mode) => setCreateMode(mode)}
    />
  );

  if (pathname.startsWith('/search')) {
    content = (
      <SearchPage
        initialQuery={searchTagMatch ? `#${decodeURIComponent(searchTagMatch[1])}` : ''}
        onNavigate={navigate}
        onStartMessage={handleStartMessage}
      />
    );
  } else if (pathname.startsWith('/people') || pathname.startsWith('/friends')) {
    content = <FriendsPage onNavigate={navigate} onStartMessage={handleStartMessage} />;
  } else if (pathname.startsWith('/saved')) {
    content = <SavedPage onNavigate={navigate} />;
  } else if (pathname.startsWith('/insights')) {
    content = (
      <InsightsPage
        refreshKey={refreshKey}
        onNavigate={navigate}
        onOpenCreate={(mode) => setCreateMode(mode)}
      />
    );
  } else if (pathname.startsWith('/messages')) {
    content = (
      <MessagesPage
        initialPeerId={messagePeerId}
        initialPeerUsername={messagePeerUsername}
        initialGroupId={messageGroupId}
        initialRoomId={messageRoomId}
        initialDraftQuery={messagePrefillQuery}
        onNavigate={navigate}
        onOpenCreate={() => setCreateMode('post')}
        onActiveChatChange={setInActiveMobileChat}
        unreadNotificationsCount={unreadNotificationsCount}
      />
    );
  } else if (pathname.startsWith('/notifications')) {
    content = (
      <NotificationsPage
        onNavigate={navigate}
        onStartMessage={handleStartMessage}
        onUnreadChange={(cnt) => {
          setUnreadNotificationsCount(cnt);
          updateAppBadge(cnt + unreadMessagesCount);
          prevUnreadRef.current = cnt;
        }}
      />
    );
  } else if (pathname.startsWith('/echoes')) {
    content = <EchoesPage onNavigate={navigate} />;
  } else if (pathname.startsWith('/settings')) {
    content = <SettingsPage onNavigate={navigate} onOpenCreate={(mode) => setCreateMode(mode)} />;
  } else if (profileMatch) {
    content = (
      <ProfilePage
        username={decodeURIComponent(profileMatch[1])}
        onNavigate={navigate}
        onStartMessage={handleStartMessage}
        onOpenCreate={(mode) => setCreateMode(mode)}
      />
    );
  } else if (postMatch) {
    content = <PostDetailPage postId={Number(postMatch[1])} onNavigate={navigate} />;
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      <Navigation
        currentPath={pathname}
        onNavigate={navigate}
        onOpenCreate={() => setCreateMode('post')}
        unreadNotificationsCount={unreadNotificationsCount}
        unreadMessagesCount={unreadMessagesCount}
        hideMobileDock={pathname.startsWith('/messages') && inActiveMobileChat}
      />

      <main className={`flex-1 lg:ml-[244px] min-h-screen ${pathname.startsWith('/messages') ? 'pb-0' : 'pb-[92px] lg:pb-0'}`}>
        {content}
      </main>

      {toast && (
        <div
          className="fixed left-1/2 z-[70] w-[min(420px,calc(100vw-1.25rem))] rounded-2xl border border-white/15 bg-[#12161f]/95 text-white backdrop-blur-xl shadow-2xl px-3.5 py-2.5 flex items-center gap-3 ng-banner-pop"
          style={{ top: 'calc(env(safe-area-inset-top, 0px) + 10px)' }}
        >
          <button
            type="button"
            onClick={() => {
              const target = toast.target;
              setToast(null);
              navigate(target);
            }}
            className="flex items-center gap-3 flex-1 min-w-0 text-left"
          >
            {toast.avatarUrl ? (
              <Avatar src={toast.avatarUrl} name={toast.title} size="sm" className="shrink-0" />
            ) : (
              <span className="w-9 h-9 rounded-full bg-gradient-to-br from-[#5b9bff] via-[#a855f7] to-[#ec4899] flex items-center justify-center text-white font-display font-extrabold text-sm shrink-0">
                N
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-bold truncate leading-tight">{toast.title}</div>
              <div className="text-[12px] text-white/75 truncate leading-tight mt-0.5">{toast.body}</div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[#4f6ef7] text-white text-[11px] font-bold shrink-0">
              {toast.target.startsWith('/messages') ? t('nav.reply') : t('nav.view')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t('nav.dismiss')}
            className="p-1 text-white/55 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <OfflineIndicator />

      <PushPermissionModal userId={user.id} />

      {ringingCall && !acceptedCall && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[90] w-[min(380px,calc(100vw-1.5rem))] rounded-3xl border border-white/15 bg-zinc-950/95 text-white backdrop-blur-xl p-4 shadow-2xl flex items-center justify-between gap-3"
          role="alertdialog"
          aria-label={`Incoming ${ringingCall.kind} call from ${ringingCall.caller.displayName}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="absolute -inset-1 rounded-full bg-emerald-500/35 animate-ping" />
              <Avatar src={ringingCall.caller.avatarUrl} name={ringingCall.caller.displayName} size="md" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">{ringingCall.caller.displayName}</div>
              <div className="text-xs text-white/70 truncate flex items-center gap-1">
                {ringingCall.kind === 'video' ? <Video className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                <span>Incoming Nanogram {ringingCall.kind === 'video' ? 'video' : 'voice'} call</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                handledCallIdsRef.current.add(ringingCall.id);
                const id = ringingCall.id;
                setRingingCall(null);
                void apiRequest(`/api/calls/${id}/end`, {
                  method: 'POST',
                  body: { reason: 'declined' },
                }).catch(() => {});
              }}
              aria-label="Decline call"
              className="w-11 h-11 rounded-full bg-rose-600 hover:bg-rose-500 flex items-center justify-center text-white"
            >
              <PhoneOff className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                handledCallIdsRef.current.add(ringingCall.id);
                setAcceptedCall(ringingCall);
                setRingingCall(null);
              }}
              aria-label="Accept call"
              className="w-11 h-11 rounded-full bg-emerald-600 hover:bg-emerald-500 flex items-center justify-center text-white"
            >
              {ringingCall.kind === 'video' ? <Video className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
            </button>
          </div>
        </div>
      )}

      {acceptedCall && (
        <ChatCallModal
          peer={acceptedCall.caller}
          kind={acceptedCall.kind}
          mode="incoming"
          incomingCall={acceptedCall}
          onEnd={() => setAcceptedCall(null)}
        />
      )}

      {appUpdate && (
        <div
          className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="App update available"
        >
          <div
            className="relative w-full max-w-sm rounded-3xl border p-6 shadow-[0_24px_80px_rgba(0,149,246,0.28)] flex flex-col items-center text-center gap-4 overflow-hidden"
            style={{
              backgroundColor: 'rgba(13, 18, 28, 0.98)',
              borderColor: 'rgba(56, 189, 248, 0.45)',
              color: '#ffffff',
            }}
          >
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem('ng_dismissed_update_version', appUpdate.version);
                } catch {
                  // ignore storage error
                }
                setAppUpdate(null);
              }}
              aria-label="Dismiss update and keep current version"
              className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full hover:bg-white/10 text-white/70 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-sky-400 via-[#0095f6] to-indigo-600 text-white flex items-center justify-center shadow-[0_0_32px_rgba(56,189,248,0.5)]">
              <Download className="w-8 h-8" />
            </div>

            <div className="space-y-1.5">
              <span className="inline-block px-3 py-1 rounded-full text-[11px] font-bold tracking-wide uppercase bg-sky-500/20 text-sky-300 border border-sky-400/35">
                Version {appUpdate.version}
              </span>
              <h2 className="text-xl font-extrabold leading-tight tracking-tight">
                New Nanogram Update Available
              </h2>
            </div>

            <p className="text-sm text-white/85 leading-relaxed">
              {appUpdate.message ||
                'A new version of Nanogram is ready with fresh features, speed improvements, and bug fixes.'}
            </p>

            <div className="w-full flex flex-col gap-2.5 pt-1">
              <a
                href={appUpdate.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-bold bg-gradient-to-r from-[#0095f6] to-sky-400 hover:brightness-110 text-white shadow-[0_8px_28px_rgba(0,149,246,0.45)] transition"
              >
                <Download className="w-4 h-4" />
                Update Now
              </a>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.setItem('ng_dismissed_update_version', appUpdate.version);
                  } catch {
                    // ignore
                  }
                  setAppUpdate(null);
                }}
                className="w-full py-2.5 rounded-2xl text-xs font-semibold text-white/65 hover:text-white hover:bg-white/10 transition"
              >
                Remind me later
              </button>
            </div>
          </div>
        </div>
      )}

      {createMode && (
        <CreateModal
          initialMode={createMode}
          onClose={() => setCreateMode(null)}
          onCreated={(createdMode) => {
            setRefreshKey((k) => k + 1);
            if (createdMode === 'insight') {
              navigate('/insights');
            } else {
              navigate('/');
            }
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <PreferencesProvider>
            <NanogramRouter />
          </PreferencesProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
