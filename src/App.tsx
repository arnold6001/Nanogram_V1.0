import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { CreateModal, type CreateMode } from './components/CreateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navigation } from './components/Navigation';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ThemeProvider } from './context/ThemeContext';
import { apiRequest } from './lib/api';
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
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [toast, setToast] = useState<{ title: string; body: string; target: string } | null>(null);
  const prevUnreadRef = useRef<number | null>(null);

  const navigate = useCallback((nextPath: string) => {
    const [pathOnly, queryString] = nextPath.split('?');
    let normalizedPath = pathOnly || '/';
    if (normalizedPath === '/ai') {
      normalizedPath = '/messages';
      setMessagePeerId(null);
      setMessagePeerUsername('nano_ai');
      window.history.pushState({}, '', '/messages?username=nano_ai');
      setPathname('/messages');
      window.scrollTo({ top: 0 });
      return;
    }
    if (queryString) {
      const params = new URLSearchParams(queryString);
      const peer = Number(params.get('peer'));
      const uname = params.get('username')?.trim();
      if (normalizedPath.startsWith('/messages')) {
        if (Number.isInteger(peer) && peer > 0) {
          setMessagePeerId(peer);
          setMessagePeerUsername(null);
        } else if (uname) {
          setMessagePeerId(null);
          setMessagePeerUsername(uname);
        }
      }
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
      const uname = params.get('username')?.trim();
      if (currentPath === '/ai') {
        setMessagePeerId(null);
        setMessagePeerUsername('nano_ai');
      } else if (currentPath.startsWith('/messages')) {
        if (Number.isInteger(peer) && peer > 0) {
          setMessagePeerId(peer);
          setMessagePeerUsername(null);
        } else if (uname) {
          setMessagePeerId(null);
          setMessagePeerUsername(uname);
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

  // Poll unread notifications and message counts while signed in
  useEffect(() => {
    if (!user) {
      setUnreadNotificationsCount(0);
      setUnreadMessagesCount(0);
      prevUnreadRef.current = null;
      return;
    }

    let cancelled = false;
    const fetchCounts = async () => {
      try {
        const res = await apiRequest<{ unreadCount: number; unreadMessagesCount: number }>(
          '/api/notifications/unread-count'
        );
        if (cancelled) return;
        setUnreadNotificationsCount(res.unreadCount);
        setUnreadMessagesCount(res.unreadMessagesCount);

        if (prevUnreadRef.current !== null && res.unreadCount > prevUnreadRef.current) {
          if (!window.location.pathname.startsWith('/notifications')) {
            setToast({
              title: 'New notification on Nanogram',
              body: res.unreadMessagesCount > 0 ? 'Check your messages or activity.' : 'Tap to view your latest activity.',
              target: '/notifications',
            });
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
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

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
            <span
              className="w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: '#ff3040' }}
            >
              <Bell className="w-4 h-4" />
            </span>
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
