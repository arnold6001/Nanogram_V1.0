import {
  Clapperboard,
  Bookmark,
  Heart,
  Home,
  LogOut,
  MessageCircle,
  PlusSquare,
  Search,
  Settings,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Avatar } from './Avatar';

interface NavigationProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  onOpenCreate: () => void;
  unreadNotificationsCount?: number;
  unreadMessagesCount?: number;
}

export function Navigation({
  currentPath,
  onNavigate,
  onOpenCreate,
  unreadNotificationsCount = 0,
  unreadMessagesCount = 0,
}: NavigationProps) {
  const { user, signOut } = useAuth();
  if (!user) return null;

  const isHome = currentPath === '/' || currentPath === '/feed';
  const isSearch = currentPath.startsWith('/search');
  const isSaved = currentPath.startsWith('/saved');
  const isInsights = currentPath.startsWith('/insights');
  const isMessages = currentPath.startsWith('/messages');
  const isNotifications = currentPath.startsWith('/notifications');
  const isProfile = currentPath.startsWith(`/profile/${user.username}`);
  const isSettings = currentPath.startsWith('/settings');

  const navItems = [
    { id: 'home', label: 'Home', path: '/', icon: Home, active: isHome, badge: 0 },
    { id: 'search', label: 'Search', path: '/search', icon: Search, active: isSearch, badge: 0 },
    { id: 'saved', label: 'Saved', path: '/saved', icon: Bookmark, active: isSaved, badge: 0 },
    { id: 'insights', label: 'Insights', path: '/insights', icon: Clapperboard, active: isInsights, badge: 0 },
    { id: 'messages', label: 'Messages', path: '/messages', icon: MessageCircle, active: isMessages, badge: unreadMessagesCount },
    { id: 'nanoai', label: 'Nano AI', path: '/ai', icon: Sparkles, active: false, badge: 0 },
    { id: 'notifications', label: 'Notifications', path: '/notifications', icon: Heart, active: isNotifications, badge: unreadNotificationsCount },
    { id: 'profile', label: 'Profile', path: `/profile/${user.username}`, icon: User, active: isProfile, badge: 0 },
    { id: 'settings', label: 'Settings', path: '/settings', icon: Settings, active: isSettings, badge: 0 },
  ];

  return (
    <>
      {/* Desktop Left Rail (Instagram-inspired clean sidebar) */}
      <aside
        className="hidden lg:flex flex-col fixed top-0 left-0 bottom-0 w-[244px] border-r px-3.5 py-6 z-30 justify-between"
        style={{
          backgroundColor: 'var(--ng-surface)',
          borderColor: 'var(--ng-border)',
        }}
      >
        <div className="space-y-7">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="px-3 flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
            style={{ color: 'var(--ng-text)' }}
          >
            <span className="w-8 h-8 rounded-xl ng-ring-gradient flex items-center justify-center font-display text-base font-bold text-white shrink-0">
              N
            </span>
            <span className="font-display text-2xl font-bold tracking-tight">Nanogram</span>
          </button>

          <nav className="flex flex-col gap-1" aria-label="Primary">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className="flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-[15px] transition-colors whitespace-nowrap shrink-0 min-h-[46px]"
                  style={{
                    backgroundColor: item.active ? 'var(--ng-accent-soft)' : 'transparent',
                    color: 'var(--ng-text)',
                    fontWeight: item.active ? 700 : 400,
                  }}
                >
                  <span className="relative shrink-0">
                    <Icon className="w-[22px] h-[22px]" strokeWidth={item.active ? 2.4 : 1.8} />
                    {item.badge > 0 && (
                      <span
                        className="absolute -top-1.5 -right-2 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center font-mono-num"
                        style={{ backgroundColor: '#ff3040' }}
                      >
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={onOpenCreate}
              className="mt-3 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <PlusSquare className="w-4 h-4 shrink-0" />
              <span>Create</span>
            </button>
          </nav>
        </div>

        <div className="border-t pt-4 ng-border flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${user.username}`)}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{user.displayName}</div>
              <div className="text-[11px] ng-muted truncate">@{user.username}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => signOut().then(() => onNavigate('/login'))}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 rounded-lg ng-muted hover:opacity-80 min-w-[36px] min-h-[36px] flex items-center justify-center shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar (hidden on /messages where the inbox provides its own centered header + quick menu) */}
      {!isMessages && (
        <header
          className="lg:hidden sticky top-0 z-30 h-[52px] px-4 border-b flex items-center justify-between backdrop-blur-md"
          style={{
            backgroundColor: 'var(--ng-bg)',
            borderColor: 'var(--ng-border)',
          }}
        >
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-2 whitespace-nowrap shrink-0"
            style={{ color: 'var(--ng-text)' }}
          >
            <span className="w-7 h-7 rounded-lg ng-ring-gradient flex items-center justify-center font-display text-sm font-bold text-white">
              N
            </span>
            <span className="font-display text-xl font-bold tracking-tight">Nanogram</span>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/ai')}
              aria-label="Chat with Nano AI"
              title="Nano AI (@nanobot)"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl"
              style={{ color: 'var(--ng-brand-blue)' }}
            >
              <Sparkles className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onOpenCreate}
              aria-label="Create post"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl"
              style={{ color: 'var(--ng-text)' }}
            >
              <PlusSquare className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/saved')}
              aria-label="Saved posts"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl"
              style={{ color: isSaved ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}
            >
              <Bookmark className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/notifications')}
              aria-label="Notifications"
              className="relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl"
              style={{ color: isNotifications ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}
            >
              <Heart className="w-5 h-5" strokeWidth={isNotifications ? 2.4 : 1.9} />
              {unreadNotificationsCount > 0 && (
                <span
                  className="absolute top-1.5 right-1 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center font-mono-num"
                  style={{ backgroundColor: '#ff3040' }}
                >
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/settings')}
              aria-label="Settings"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl"
              style={{ color: isSettings ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>
      )}

      {/* Floating Pill Mobile Bottom Dock (Instagram-style capsule) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-3 left-3.5 right-3.5 z-40 h-[62px] rounded-full px-2 flex items-center justify-between ng-dock"
      >
        {[
          { id: 'home', label: 'Home', icon: Home, active: isHome, action: () => onNavigate('/'), badge: 0 },
          { id: 'insights', label: 'Insights', icon: Clapperboard, active: isInsights, action: () => onNavigate('/insights'), badge: 0 },
          { id: 'messages', label: 'Messages', icon: MessageCircle, active: isMessages, action: () => onNavigate('/messages'), badge: unreadMessagesCount },
          { id: 'search', label: 'Search', icon: Search, active: isSearch, action: () => onNavigate('/search'), badge: 0 },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.action}
              aria-label={item.label}
              className={`relative flex-1 h-[48px] max-w-[74px] rounded-full flex items-center justify-center transition-colors ${
                item.active ? 'ng-dock-active' : ''
              }`}
              style={{ color: 'var(--ng-text)' }}
            >
              <span className="relative flex items-center justify-center">
                <Icon
                  className="w-[24px] h-[24px]"
                  strokeWidth={item.active ? 2.4 : 1.85}
                />
                {item.badge > 0 && (
                  <span
                    className="absolute -bottom-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center font-mono-num ring-2 ring-[#181e24]"
                    style={{ backgroundColor: '#ff3040' }}
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </span>
            </button>
          );
        })}

        {/* Profile Avatar Tab */}
        <button
          type="button"
          onClick={() => onNavigate(`/profile/${user.username}`)}
          aria-label="Profile"
          className={`relative flex-1 h-[48px] max-w-[74px] rounded-full flex items-center justify-center transition-colors ${
            isProfile ? 'ng-dock-active' : ''
          }`}
        >
          <span className="relative inline-flex">
            <Avatar
              src={user.avatarUrl}
              name={user.displayName}
              size="xs"
              className={`[&>div]:w-[30px] [&>div]:h-[30px] ${
                isProfile ? '[&>div]:ring-2 [&>div]:ring-white' : ''
              }`}
            />
            {unreadNotificationsCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#181e24]"
                style={{ backgroundColor: '#ff3040' }}
              />
            )}
          </span>
        </button>
      </nav>
    </>
  );
}
