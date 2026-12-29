import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Phone, PhoneOff, Video, X } from 'lucide-react';
import { Avatar } from './components/Avatar';
import { ChatCallModal, type CallSessionPayload } from './components/ChatCallModal';
import { CreateModal, type CreateMode } from './components/CreateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navigation } from './components/Navigation';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PushPermissionModal } from './components/PushPermissionModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ThemeProvider } from './context/ThemeContext';
import { apiRequest } from './lib/api';
import { syncExistingPushSubscription, syncMedianPushIdentity, updateAppBadge } from './lib/push';
import { AdminPage } from './pages/AdminPage';
import { AuthPages } from './pages/AuthPages';
import { EchoesPage } from './pages/EchoesPage';
import { FeedPage } from './pages/FeedPage';
import { InsightsPage } from './pages/InsightsPage';
import { MessagesPage } from './pages/MessagesPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PostDetailPage } from './pages/PostDetailPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SavedPage } from './pages/SavedPage';
import { SettingsPage } from './pages/SettingsPage';

function NanogramRouter() {
  const { user, authLoading } = useAuth();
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
  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const prevUnreadRef = useRef<number | null>(null);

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
      if (normalizedPath.startsWith('/messages')) {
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
      if (currentPath === '/ai') {
        setMessagePeerId(null);
        setMessageGroupId(null);
        setMessageRoomId(null);
        setMessagePeerUsername('nano_ai');
      } else if (currentPath.startsWith('/messages')) {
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

  // Auto-sync Web Push subscription & Median OneSignal identity when signed in
  useEffect(() => {
    syncMedianPushIdentity(user ? user.id : null);
    if (user) {
      void syncExistingPushSubscription();
    }
  }, [user]);

  // Poll unread notifications and message counts while signed in
  useEffect(() => {
    if (!user) {
      setUnreadNotificationsCount(0);
      setUnreadMessagesCount(0);
      updateAppBadge(0);
      prevUnreadRef.current = null;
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

        if (prevUnreadRef.current !== null && res.unreadCount > prevUnreadRef.current) {
          if (!window.location.pathname.startsWith('/notifications')) {
            const latest = res.latestUnread;
            setToast(
              latest
                ? {
                    title: latest.title,
                    body: latest.body,
                    target: latest.targetUrl,
                    avatarUrl: latest.avatarUrl,
                  }
                : {
                    title: 'New notification on Nanogram',
                    body: res.unreadMessagesCount > 0 ? 'Check your messages or activity.' : 'Tap to view your latest activity.',
                    target: '/notifications',
                  }
            );
          }
        }
        prevUnreadRef.current = res.unreadCount;
      } catch {
        // ignore transient polling error
      }
    };

    void fetchCounts();
    const timer = window.setInterval(() => void fetchCounts(), 8000);
    const onFocus = () => void fetchCounts();
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [user, pathname, refreshKey]);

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

  // Poll incoming audio/video calls for the signed-in user
  useEffect(() => {
    if (!user) {
      setRingingCall(null);
      setAcceptedCall(null);
      return;
    }
    let cancelled = false;
    const checkIncoming = async () => {
      if (acceptedCall) return;
      try {
        const res = await apiRequest<{ call: CallSessionPayload | null }>('/api/calls/incoming');
        if (cancelled) return;
        const incoming = res.call;
        if (incoming && !handledCallIdsRef.current.has(incoming.id)) {
          setRingingCall(incoming);
        } else if (!incoming) {
          setRingingCall(null);
        }
      } catch {
        // ignore transient errors
      }
    };
    void checkIncoming();
    const timer = window.setInterval(() => void checkIncoming(), 2200);
    return () => {
      cancelled = true;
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
        [523.25, 659.25].forEach((freq, idx) => {
          const osc = ctx!.createOscillator();
          const gain = ctx!.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.14);
          gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.04, now + idx * 0.14 + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);
          osc.connect(gain);
          gain.connect(ctx!.destination);
          osc.start(now + idx * 0.14);
          osc.stop(now + idx * 0.14 + 0.38);
        });
      } catch {
        // ignore audio restriction
      }
    };
    chime();
    const timer = window.setInterval(chime, 2400);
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
    navigate('/messages');
  };

  // Hidden Admin Panel routes (never linked from public navigation)
  if (pathname === '/marnmin/login' || pathname === '/marnmin') {
    return <AdminPage onNavigate={navigate} />;
  }

  // Wait for persistent session restoration before showing login screen
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl ng-ring-gradient flex items-center justify-center font-display text-2xl font-bold text-white shadow-lg animate-pulse">
            N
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
        onNavigate={navigate}
        onOpenCreate={() => setCreateMode('post')}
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
      />

      <main className={`flex-1 lg:ml-[244px] min-h-screen ${pathname.startsWith('/messages') ? 'pb-0' : 'pb-[92px] lg:pb-0'}`}>
        {content}
      </main>

      {toast && (
        <div className="fixed top-4 right-4 z-50 w-[min(320px,calc(100vw-2rem))] ng-surface border rounded-2xl p-3.5 shadow-xl flex items-start gap-3">
          <button
            type="button"
            onClick={() => {
              const target = toast.target;
              setToast(null);
              navigate(target);
            }}
            className="flex items-start gap-3 flex-1 min-w-0 text-left"
          >
            {toast.avatarUrl ? (
              <Avatar src={toast.avatarUrl} name={toast.title} size="sm" className="shrink-0" />
            ) : (
              <span
                className="w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0"
                style={{ backgroundColor: '#ff3040' }}
              >
                <Bell className="w-4 h-4" />
              </span>
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">{toast.title}</div>
              <div className="text-xs ng-muted truncate">{toast.body}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="p-1 ng-muted shrink-0"
          >
            <X className="w-3.5 h-3.5" />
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

      {createMode && (
        <CreateModal
          initialMode={createMode}
          onClose={() => setCreateMode(null)}
          onCreated={(createdMode, createdGroupId) => {
            setRefreshKey((k) => k + 1);
            if (createdMode === 'group' && createdGroupId) {
              navigate(`/messages?group=${createdGroupId}`);
            } else if (createdMode === 'insight') {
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
