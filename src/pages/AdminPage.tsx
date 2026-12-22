import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  BadgeCheck,
  Ban,
  CheckCircle2,
  KeyRound,
  LogOut,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Users,
  Video,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest, getAdminToken, setAdminToken } from '../lib/api';
import { formatExactTimestamp } from '../lib/format';
import type { AdminLogRow, AdminUserRow } from '../types';

interface AdminStats {
  totalUsers: number;
  verifiedBadges: number;
  adminCount: number;
  bannedUsers: number;
  totalPosts: number;
  totalInsights: number;
  activeChronicles: number;
  totalMessages: number;
  totalLogs: number;
}

interface AdminContentPost {
  id: number;
  postType: 'post' | 'insight';
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  sharesCount: number;
  username: string;
  createdAt: number;
}

interface AdminChronicle {
  id: number;
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  expiresAt: number;
  username: string;
  createdAt: number;
}

interface AdminPageProps {
  onNavigate: (path: string) => void;
}

export function AdminPage({ onNavigate }: AdminPageProps) {
  const [authed, setAuthed] = useState(Boolean(getAdminToken()));
  const [setupRequired, setSetupRequired] = useState(false);
  const [usesEnv, setUsesEnv] = useState(false);
  const [smtpConfigured, setSmtpConfigured] = useState(false);

  // Login / First-run setup form
  const [username, setUsername] = useState('marnmin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<'overview' | 'users' | 'content' | 'logs'>('overview');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [currentAdmin, setCurrentAdmin] = useState<{ id: number; username: string } | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [posts, setPosts] = useState<AdminContentPost[]>([]);
  const [chronicles, setChronicles] = useState<AdminChronicle[]>([]);
  const [logs, setLogs] = useState<AdminLogRow[]>([]);
  const [logCategory, setLogCategory] = useState('all');
  const [logLevel, setLogLevel] = useState('all');

  useEffect(() => {
    apiRequest<{ setupRequired: boolean; usesEnvCredentials: boolean; smtpConfigured: boolean }>(
      '/api/admin/status'
    )
      .then((res) => {
        setSetupRequired(res.setupRequired);
        setUsesEnv(res.usesEnvCredentials);
        setSmtpConfigured(res.smtpConfigured);
      })
      .catch(() => {});
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!getAdminToken()) return;
    try {
      const [overviewRes, usersRes, contentRes, logsRes] = await Promise.all([
        apiRequest<{
          stats: AdminStats;
          smtpConfigured: boolean;
          currentAdmin?: { id: number; username: string };
        }>('/api/admin/overview', {
          useAdminToken: true,
        }),
        apiRequest<{ users: AdminUserRow[] }>('/api/admin/users', { useAdminToken: true }),
        apiRequest<{ posts: AdminContentPost[]; chronicles: AdminChronicle[] }>(
          '/api/admin/content',
          { useAdminToken: true }
        ),
        apiRequest<{ logs: AdminLogRow[] }>(
          `/api/admin/logs?category=${encodeURIComponent(logCategory)}&level=${encodeURIComponent(logLevel)}`,
          { useAdminToken: true }
        ),
      ]);
      setStats(overviewRes.stats);
      setSmtpConfigured(overviewRes.smtpConfigured);
      if (overviewRes.currentAdmin) setCurrentAdmin(overviewRes.currentAdmin);
      setUsers(usersRes.users);
      setPosts(contentRes.posts);
      setChronicles(contentRes.chronicles);
      setLogs(logsRes.logs);
    } catch {
      setAdminToken(null);
      setAuthed(false);
    }
  }, [logCategory, logLevel]);

  useEffect(() => {
    if (authed) {
      loadDashboard();
    }
  }, [authed, loadDashboard]);

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await apiRequest<{ token: string; admin: { id: number; username: string } }>(
        '/api/admin/setup',
        {
          method: 'POST',
          body: { username: username.trim(), email: email.trim(), password },
        }
      );
      setAdminToken(res.token);
      setCurrentAdmin({ id: res.admin.id, username: res.admin.username });
      setSetupRequired(false);
      setAuthed(true);
      onNavigate('/marnmin');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await apiRequest<{ token: string; admin: { id: number; username: string } }>(
        '/api/admin/login',
        {
          method: 'POST',
          body: { identifier: username.trim(), password },
        }
      );
      setAdminToken(res.token);
      setCurrentAdmin({ id: res.admin.id, username: res.admin.username });
      setAuthed(true);
      onNavigate('/marnmin');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  };

  const showNotice = (type: 'ok' | 'error', text: string) => {
    setNotice({ type, text });
  };

  const toggleBadge = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const next = !target.hasBadge;
      await apiRequest(`/api/admin/users/${target.id}/badge`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { hasBadge: next },
      });
      showNotice(
        'ok',
        next
          ? `Verified blue badge granted to @${target.username}.`
          : `Verified badge removed from @${target.username}.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const toggleRole = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const nextRole = target.role === 'admin' ? 'user' : 'admin';
      await apiRequest(`/api/admin/users/${target.id}/role`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { role: nextRole },
      });
      showNotice(
        'ok',
        nextRole === 'admin'
          ? `@${target.username} now has administrator authority for /marnmin/login.`
          : `Administrator authority revoked from @${target.username}.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const revokeSessions = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const res = await apiRequest<{ revokedCount: number }>(
        `/api/admin/users/${target.id}/revoke-sessions`,
        {
          method: 'POST',
          useAdminToken: true,
        }
      );
      showNotice(
        'ok',
        `Signed out ${res.revokedCount} active session${res.revokedCount === 1 ? '' : 's'} for @${target.username}.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const toggleBan = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const nextBanned = !target.isBanned;
      await apiRequest(`/api/admin/users/${target.id}/ban`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { banned: nextBanned },
      });
      showNotice(
        'ok',
        nextBanned
          ? `@${target.username} has been restricted and signed out.`
          : `@${target.username} has been restored.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const deleteUser = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/users/${target.id}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      setConfirmDeleteId(null);
      showNotice('ok', `Account @${target.username} was permanently deleted.`);
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const deletePost = async (id: number) => {
    try {
      await apiRequest(`/api/admin/posts/${id}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      loadDashboard();
    } catch {
      // ignore
    }
  };

  const deleteChronicle = async (id: number) => {
    try {
      await apiRequest(`/api/admin/chronicles/${id}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      loadDashboard();
    } catch {
      // ignore
    }
  };

  if (!authed) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md ng-surface border rounded-3xl p-7 space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold ng-muted">
              <Shield className="w-4 h-4" />
              <span>Restricted Console</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight">
              {setupRequired ? 'Claim Admin Account' : 'Nanogram Admin Sign In'}
            </h1>
            <p className="text-sm ng-muted">
              {setupRequired
                ? 'Set the first administrator password once to lock and activate the /marnmin console.'
                : usesEnv
                  ? 'Credentials are verified against environment configuration.'
                  : 'Sign in with your administrator username or email and password.'}
            </p>
          </div>

          {authError && (
            <div
              className="text-xs px-3.5 py-2.5 rounded-xl"
              style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
            >
              {authError}
            </div>
          )}

          <form onSubmit={setupRequired ? handleSetup : handleLogin} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">
                {setupRequired ? 'Admin Username' : 'Username or Email'}
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>

            {setupRequired && (
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Admin Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@yourdomain.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">
                {setupRequired ? 'Choose Strong Password (min 8 chars)' : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={setupRequired ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50 min-h-[46px]"
            >
              {authBusy ? 'Authenticating...' : setupRequired ? 'Claim & Open Dashboard' : 'Sign In'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="w-full text-xs ng-muted hover:underline"
          >
            Return to public site
          </button>
        </div>
      </div>
    );
  }

  const normalizedUserQuery = userSearch.trim().toLowerCase();
  const filteredUsers = normalizedUserQuery
    ? users.filter(
        (u) =>
          u.username.toLowerCase().includes(normalizedUserQuery) ||
          u.displayName.toLowerCase().includes(normalizedUserQuery) ||
          u.email.toLowerCase().includes(normalizedUserQuery) ||
          (u.phoneNumber || '').toLowerCase().includes(normalizedUserQuery)
      )
    : users;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Admin Sidebar */}
      <aside className="lg:w-[240px] border-b lg:border-b-0 lg:border-r ng-border ng-surface p-4 lg:p-5 flex flex-col justify-between gap-4 shrink-0">
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <span className="font-display text-lg font-bold tracking-tight">Nanogram Admin</span>
            <button
              type="button"
              onClick={() => {
                setAdminToken(null);
                setAuthed(false);
                onNavigate('/marnmin/login');
              }}
              aria-label="Sign out admin"
              className="lg:hidden p-2 ng-muted"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar">
            {[
              { id: 'overview' as const, label: 'Overview', icon: Shield },
              { id: 'users' as const, label: 'Users', icon: Users },
              { id: 'content' as const, label: 'Moderation', icon: Video },
              { id: 'logs' as const, label: 'Activity Logs', icon: Activity },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: active ? 'var(--ng-accent-soft)' : 'transparent',
                    color: 'var(--ng-text)',
                    fontWeight: active ? 700 : 500,
                  }}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={() => {
            setAdminToken(null);
            setAuthed(false);
            onNavigate('/marnmin/login');
          }}
          className="hidden lg:flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm ng-muted hover:opacity-80"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 lg:p-8 max-w-6xl space-y-6 overflow-x-hidden">
        {tab === 'overview' && stats && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold">Platform Overview</h1>
                <p className="text-sm ng-muted">
                  {currentAdmin ? `Signed in as @${currentAdmin.username} · ` : ''}
                  {stats.totalLogs} logged events · Email delivery: {smtpConfigured ? 'SMTP Configured' : 'Console Mode fallback'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('users')}
                className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary"
              >
                Manage Badges & Admins
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Total Users', value: stats.totalUsers },
                { label: 'Verified Badges', value: stats.verifiedBadges },
                { label: 'Administrators', value: stats.adminCount },
                { label: 'Restricted Accounts', value: stats.bannedUsers },
                { label: 'Feed Posts', value: stats.totalPosts },
                { label: 'Insights Videos', value: stats.totalInsights },
                { label: 'Active Chronicles', value: stats.activeChronicles },
                { label: 'Direct Messages', value: stats.totalMessages },
              ].map((metric) => (
                <div key={metric.label} className="ng-surface border rounded-2xl p-4 space-y-1">
                  <div className="text-xs ng-muted">{metric.label}</div>
                  <div className="font-mono-num text-2xl font-bold">{metric.value}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold">User Authorities & Badges</h1>
                <p className="text-sm ng-muted">
                  Award blue verified badges, grant or revoke administrator authority, manage sessions, and moderate accounts.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 ng-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter users..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border ng-border ng-surface text-xs outline-none min-h-[38px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
            </div>

            {notice && (
              <div
                className="text-xs font-medium px-4 py-2.5 rounded-xl border ng-border"
                style={{
                  backgroundColor: notice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-accent-soft)',
                  color: notice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-text)',
                }}
              >
                {notice.text}
              </div>
            )}

            <div className="ng-surface border rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-sm min-w-[920px]">
                <thead className="border-b ng-border text-xs ng-muted">
                  <tr>
                    <th className="py-3 px-4 font-semibold">User</th>
                    <th className="py-3 px-4 font-semibold">Contact</th>
                    <th className="py-3 px-4 font-semibold">Authority</th>
                    <th className="py-3 px-4 font-semibold">Activity</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--ng-border)' }}>
                  {filteredUsers.map((u) => {
                    const isSelf = currentAdmin?.id === u.id;
                    const isBusy = busyUserId === u.id;
                    const confirmingDelete = confirmDeleteId === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 font-semibold text-xs">
                                <span className="truncate">{u.displayName}</span>
                                {u.hasBadge && <VerifiedBadge size="xs" />}
                              </div>
                              <div className="text-[11px] ng-muted">
                                @{u.username}
                                {isSelf ? ' · You' : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs ng-muted">
                          <div className="truncate max-w-[180px]">{u.email}</div>
                          {u.phoneNumber && (
                            <div className="text-[11px] font-mono-num">{u.phoneNumber}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <div className="font-semibold" style={{ color: u.role === 'admin' ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}>
                            {u.role === 'admin' ? 'Administrator' : 'Member'}
                          </div>
                          <div className="text-[11px] ng-muted">
                            {u.hasBadge ? 'Blue badge' : 'No badge'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono-num ng-muted whitespace-nowrap">
                          {u.postsCount} posts · {u.chroniclesCount} active
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {u.isBanned ? (
                            <span style={{ color: 'var(--ng-danger)' }}>Restricted</span>
                          ) : (
                            <span style={{ color: 'var(--ng-ok)' }}>Active</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => toggleBadge(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                              style={{
                                color: u.hasBadge ? 'var(--ng-brand-blue)' : 'var(--ng-text)',
                                backgroundColor: u.hasBadge ? 'var(--ng-accent-soft)' : 'transparent',
                              }}
                            >
                              <BadgeCheck className="w-3.5 h-3.5" />
                              {u.hasBadge ? 'Remove Badge' : 'Give Badge'}
                            </button>

                            {!isSelf && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => toggleRole(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                                style={{
                                  color: u.role === 'admin' ? 'var(--ng-warn)' : 'var(--ng-text)',
                                }}
                              >
                                {u.role === 'admin' ? (
                                  <>
                                    <ShieldOff className="w-3.5 h-3.5" />
                                    Remove Admin
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    Make Admin
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => revokeSessions(u)}
                              title="Force sign out all active sessions"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold ng-muted disabled:opacity-45 whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Sign out
                            </button>

                            {!isSelf && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => toggleBan(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                                style={{
                                  color: u.isBanned ? 'var(--ng-ok)' : 'var(--ng-danger)',
                                }}
                              >
                                {u.isBanned ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Unban
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5" />
                                    Restrict
                                  </>
                                )}
                              </button>
                            )}

                            {!isSelf &&
                              (confirmingDelete ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => deleteUser(u)}
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-45 whitespace-nowrap"
                                    style={{ backgroundColor: 'var(--ng-danger)' }}
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1.5 rounded-lg border ng-border text-xs font-semibold ng-muted"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(u.id)}
                                  aria-label={`Delete @${u.username}`}
                                  title="Delete account"
                                  className="p-1.5 rounded-lg border ng-border disabled:opacity-45"
                                  style={{ color: 'var(--ng-danger)' }}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredUsers.length === 0 && (
                <p className="text-xs ng-muted text-center py-8">
                  No users matched "{userSearch}".
                </p>
              )}
            </div>
          </div>
        )}

        {tab === 'content' && (
          <div className="space-y-6">
            <h1 className="font-display text-2xl font-bold">Content Moderation</h1>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold ng-muted">Posts & Insights ({posts.length})</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {posts.map((p) => (
                  <div key={p.id} className="ng-surface border rounded-2xl overflow-hidden flex flex-col">
                    <div className="aspect-[4/3] bg-black/10">
                      <MediaFrame src={p.mediaUrl} kind={p.mediaKind} alt={p.caption} controls={false} />
                    </div>
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold">
                          @{p.username} · <span className="ng-muted">{p.postType === 'insight' ? 'Insight' : 'Post'}</span>
                        </div>
                        <p className="text-xs ng-muted line-clamp-2">{p.caption || 'No caption'}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deletePost(p.id)}
                        className="w-full py-2 rounded-xl border ng-border text-xs font-semibold flex items-center justify-center gap-1.5"
                        style={{ color: 'var(--ng-danger)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete {p.postType === 'insight' ? 'Insight' : 'Post'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold ng-muted">Chronicles ({chronicles.length})</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {chronicles.map((c) => (
                  <div key={c.id} className="ng-surface border rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-black/10">
                      <MediaFrame src={c.mediaUrl} kind={c.mediaKind} alt={c.caption} controls={false} />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-xs font-semibold truncate">@{c.username}</div>
                      <p className="text-xs ng-muted truncate">{c.caption || 'No caption'}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteChronicle(c.id)}
                      aria-label="Delete Chronicle"
                      className="p-2 rounded-lg border ng-border shrink-0"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === 'logs' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold">System & Activity Logs</h1>
              <div className="flex items-center gap-2">
                <select
                  value={logCategory}
                  onChange={(e) => setLogCategory(e.target.value)}
                  className="px-3 py-2 rounded-xl border ng-border ng-surface text-xs font-medium outline-none"
                  style={{ color: 'var(--ng-text)' }}
                >
                  <option value="all">All Categories</option>
                  <option value="auth">Auth</option>
                  <option value="otp">OTP</option>
                  <option value="content">Content</option>
                  <option value="social">Social</option>
                  <option value="message">Messages</option>
                  <option value="admin">Admin</option>
                  <option value="system">System</option>
                </select>
                <select
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value)}
                  className="px-3 py-2 rounded-xl border ng-border ng-surface text-xs font-medium outline-none"
                  style={{ color: 'var(--ng-text)' }}
                >
                  <option value="all">All Levels</option>
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="error">Error</option>
                </select>
              </div>
            </div>

            <div className="ng-surface border rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[740px]">
                <thead className="border-b ng-border ng-muted">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Timestamp</th>
                    <th className="py-3 px-4 font-semibold">Level</th>
                    <th className="py-3 px-4 font-semibold">Category</th>
                    <th className="py-3 px-4 font-semibold">Action</th>
                    <th className="py-3 px-4 font-semibold">Actor</th>
                    <th className="py-3 px-4 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--ng-border)' }}>
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 px-4 font-mono-num ng-muted whitespace-nowrap">
                        {formatExactTimestamp(log.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold whitespace-nowrap">
                        <span
                          style={{
                            color:
                              log.level === 'error'
                                ? 'var(--ng-danger)'
                                : log.level === 'warning'
                                  ? 'var(--ng-warn)'
                                  : 'var(--ng-ok)',
                          }}
                        >
                          {log.level}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 ng-muted">{log.category}</td>
                      <td className="py-2.5 px-4 font-medium">{log.action}</td>
                      <td className="py-2.5 px-4 ng-muted">{log.actorUsername || '—'}</td>
                      <td className="py-2.5 px-4 ng-muted max-w-xs truncate">
                        {log.targetLabel ? `[${log.targetLabel}] ` : ''}
                        {log.details}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
