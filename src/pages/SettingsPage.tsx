import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bell,
  Camera,
  Check,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  Shield,
  Smartphone,
  Sun,
  User,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushStatus,
  triggerTestPushNotification,
  type PushClientStatus,
} from '../lib/push';

type SettingsSection = 'appearance' | 'notifications' | 'profile' | 'account' | 'security' | 'privacy';

interface SettingsPageProps {
  onNavigate: (path: string) => void;
}

export function SettingsPage({ onNavigate }: SettingsPageProps) {
  const { user, updateUser, signOut } = useAuth();
  const { theme, setTheme } = useTheme();
  const [section, setSection] = useState<SettingsSection>('appearance');

  // Edit Profile state
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [avatarBusy, setAvatarBusy] = useState(false);

  // Account Details state
  const [email, setEmail] = useState(user?.email || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || '');

  // Security state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Privacy state
  const [isPrivate, setIsPrivate] = useState(Boolean(user?.isPrivate));
  const [showActivity, setShowActivity] = useState(user?.showActivity !== false);

  // Push notifications state
  const [pushStatus, setPushStatus] = useState<PushClientStatus>({
    supported: true,
    permission: 'default',
    subscribed: false,
  });

  // Shared feedback
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void getPushStatus().then(setPushStatus);
  }, []);

  if (!user) return null;

  const clearFeedback = () => {
    setNotice('');
    setError('');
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
      setNotice('Profile details saved.');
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
      setEmail(res.email);
      setPhoneNumber(res.phoneNumber);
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

  const handleLogoutAllOthers = async () => {
    setBusy(true);
    clearFeedback();
    try {
      const res = await apiRequest<{ revokedCount: number }>('/api/auth/logout-all', {
        method: 'POST',
      });
      setNotice(
        res.revokedCount > 0
          ? `Signed out of ${res.revokedCount} other device(s).`
          : 'No other active sessions found.'
      );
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
      const res = await apiRequest<{ isPrivate: boolean; showActivity: boolean }>(
        '/api/auth/privacy',
        {
          method: 'PATCH',
          body: { isPrivate: nextPrivate, showActivity: nextShowActivity },
        }
      );
      updateUser({ isPrivate: res.isPrivate, showActivity: res.showActivity });
      setNotice('Privacy preferences saved.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleEnablePush = async () => {
    setBusy(true);
    clearFeedback();
    const res = await enablePushNotifications();
    setPushStatus(await getPushStatus());
    if (res.ok) {
      setNotice('Push notifications enabled for this device.');
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleDisablePush = async () => {
    setBusy(true);
    clearFeedback();
    await disablePushNotifications();
    setPushStatus(await getPushStatus());
    setNotice('Push notifications turned off on this device.');
    setBusy(false);
  };

  const handleSendTestPush = async () => {
    setBusy(true);
    clearFeedback();
    try {
      const res = await triggerTestPushNotification();
      setNotice(
        res.sent > 0
          ? `Test notification sent to ${res.sent} device${res.sent === 1 ? '' : 's'} and added to your Notifications panel.`
          : 'Added a test alert to your Notifications panel. Enable device push above to also receive OS banners.'
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: SettingsSection; label: string; icon: typeof Sun }> = [
    { id: 'appearance', label: 'Appearance', icon: theme === 'dark' ? Moon : Sun },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'profile', label: 'Edit profile', icon: User },
    { id: 'account', label: 'Account info', icon: Shield },
    { id: 'security', label: 'Password', icon: KeyRound },
    { id: 'privacy', label: 'Privacy', icon: Lock },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 lg:py-10 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            aria-label="Back to feed"
            className="min-w-[38px] min-h-[38px] rounded-xl ng-surface border ng-border flex items-center justify-center ng-muted hover:opacity-80"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">Settings</h1>
            <p className="text-xs sm:text-sm ng-muted">
              Manage appearance, profile, contact info, password, and privacy.
            </p>
          </div>
        </div>
      </div>

      <div className="ng-surface border rounded-3xl overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[460px]">
        {/* Category Rail */}
        <aside className="md:col-span-4 border-b md:border-b-0 md:border-r ng-border p-3 md:p-4 flex md:flex-col gap-1 overflow-x-auto no-scrollbar">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  clearFeedback();
                }}
                className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-colors whitespace-nowrap shrink-0 text-left"
                style={{
                  backgroundColor: active ? 'var(--ng-accent-soft)' : 'transparent',
                  color: 'var(--ng-text)',
                  fontWeight: active ? 700 : 500,
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="hidden md:block mt-auto pt-4 border-t ng-border">
            <button
              type="button"
              onClick={() => signOut().then(() => onNavigate('/login'))}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold hover:opacity-80"
              style={{ color: 'var(--ng-danger)' }}
            >
              <LogOut className="w-4 h-4" />
              <span>Log out</span>
            </button>
          </div>
        </aside>

        {/* Settings Body */}
        <div className="md:col-span-8 p-5 sm:p-7 space-y-6">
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

          {/* APPEARANCE: WHITE & DARK ONLY */}
          {section === 'appearance' && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold">Appearance</h2>
                <p className="text-xs ng-muted mt-0.5">
                  Choose strictly between White and Dark mode for Nanogram.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" role="radiogroup" aria-label="App theme">
                <button
                  type="button"
                  role="radio"
                  aria-checked={theme === 'light'}
                  onClick={() => {
                    setTheme('light');
                    setNotice('Switched to White theme.');
                  }}
                  className="text-left rounded-2xl border p-4 transition-all space-y-3"
                  style={{
                    borderColor: theme === 'light' ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    backgroundColor: theme === 'light' ? 'var(--ng-surface-alt)' : 'transparent',
                  }}
                >
                  <div className="h-24 rounded-xl border border-zinc-200 bg-white p-3 flex flex-col justify-between overflow-hidden">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-zinc-200" />
                      <span className="h-2 w-16 rounded-full bg-zinc-200" />
                    </div>
                    <div className="space-y-1.5">
                      <span className="block h-2 w-full rounded-full bg-zinc-100" />
                      <span className="block h-2 w-2/3 rounded-full bg-zinc-200" />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sun className="w-4 h-4" />
                      <div>
                        <div className="text-sm font-semibold">White</div>
                        <div className="text-[11px] ng-muted">Bright clean look</div>
                      </div>
                    </div>
                    {theme === 'light' && (
                      <span
                        className="w-6 h-6 rounded-full flex items-center justify-center text-white"
                        style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                      >
                        <Check className="w-3.5 h-3.5" strokeWidth={3} />
                      </span>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={theme === 'dark'}
                  onClick={() => {
                    setTheme('dark');
                    setNotice('Switched to Dark theme.');
                  }}
                  className="text-left rounded-2xl border p-4 transition-all space-y-3"
                  style={{
                    borderColor: theme === 'dark' ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    backgroundColor: theme === 'dark' ? 'var(--ng-surface-alt)' : 'transparent',
                  }}
                >
                  <div className="h-24 rounded-xl border border-zinc-800 bg-black p-3 flex flex-col justify-between overflow-hidden">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-zinc-800" />
                      <span className="h-2 w-16 rounded-full bg-zinc-800" />
                    </div>
                    <div className="space-y-1.5">
                      <span className="block h-2 w-full rounded-full bg-zinc-900" />
                      <span className="block h-2 w-2/3 rounded-full bg-zinc-800" />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Moon className="w-4 h-4" />
                      <div>
                        <div className="text-sm font-semibold">Dark</div>
                        <div className="text-[11px] ng-muted">Pure dark mode</div>
                      </div>
                    </div>
                    {theme === 'dark' && (
                      <span
                        className="w-6 h-6 rounded-full flex items-center justify-center text-white"
                        style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                      >
                        <Check className="w-3.5 h-3.5" strokeWidth={3} />
                      </span>
                    )}
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* NOTIFICATIONS & INSTALLABLE APP */}
          {section === 'notifications' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-lg font-bold">Push Notifications & App</h2>
                <p className="text-xs ng-muted mt-0.5">
                  Receive instant alerts for messages, likes, comments, Nantags, and badges even when Nanogram is in the background.
                </p>
              </div>

              <div className="p-4 rounded-2xl border ng-border ng-surface-alt space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">Device push notifications</div>
                    <div className="text-xs ng-muted">
                      {!pushStatus.supported
                        ? 'Not supported in this browser. Install Nanogram on a modern mobile or desktop browser.'
                        : pushStatus.permission === 'denied'
                          ? 'Blocked in browser settings. Allow notifications for this site to turn them on.'
                          : pushStatus.subscribed
                            ? 'Active on this device'
                            : 'Off on this device'}
                    </div>
                  </div>
                  {pushStatus.supported && pushStatus.permission !== 'denied' && (
                    pushStatus.subscribed ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleDisablePush}
                        className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px] disabled:opacity-50"
                      >
                        Turn off
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleEnablePush}
                        className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary min-h-[40px] disabled:opacity-50"
                      >
                        {busy ? 'Enabling...' : 'Enable push'}
                      </button>
                    )
                  )}
                </div>

                <div className="pt-3 border-t ng-border flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs ng-muted">
                    Send a live test alert to confirm notifications reach your panel and device.
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSendTestPush}
                      className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[38px] disabled:opacity-50"
                    >
                      Send test alert
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/notifications')}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold ng-muted hover:underline"
                    >
                      Open panel
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl border ng-border space-y-3">
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-4 h-4 ng-muted" />
                  <div className="text-sm font-semibold">Install Nanogram as an app</div>
                </div>
                <p className="text-xs ng-muted leading-relaxed">
                  Install Nanogram directly to your home screen for full-screen navigation and reliable push notifications on Android, desktop, and iOS 16.4+.
                </p>
                <PWAInstallButton />
              </div>
            </div>
          )}

          {/* EDIT PROFILE */}
          {section === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold">Edit Profile</h2>
                <p className="text-xs ng-muted mt-0.5">
                  Update your profile photo, display name, and bio.
                </p>
              </div>

              <div className="flex items-center justify-between gap-4 p-4 rounded-2xl ng-surface-alt border ng-border">
                <div className="flex items-center gap-3.5 min-w-0">
                  <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{user.username}</div>
                    <div className="text-xs ng-muted truncate">{user.displayName}</div>
                  </div>
                </div>
                <label className="px-3.5 py-2 rounded-xl text-xs font-semibold ng-btn-primary cursor-pointer flex items-center gap-1.5 shrink-0">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleAvatarUpload}
                    className="sr-only"
                  />
                  <Camera className="w-3.5 h-3.5" />
                  {avatarBusy ? 'Uploading...' : 'Change photo'}
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Display Name</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Bio</label>
                <textarea
                  rows={3}
                  maxLength={220}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell people a little about yourself..."
                  className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
                  style={{ color: 'var(--ng-text)' }}
                />
                <div className="text-[11px] ng-muted text-right font-mono-num">{bio.length} / 220</div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50 min-h-[44px]"
              >
                {busy ? 'Saving...' : 'Save profile'}
              </button>
            </form>
          )}

          {/* ACCOUNT INFO */}
          {section === 'account' && (
            <form onSubmit={handleSaveAccount} className="space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold">Account Info</h2>
                <p className="text-xs ng-muted mt-0.5">
                  Update the email address and phone number used to sign in.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Username</label>
                <input
                  type="text"
                  disabled
                  value={`@${user.username}`}
                  className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm opacity-70 min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Email address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted">Phone number</label>
                <input
                  type="tel"
                  required
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+254 712 345 678"
                  className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50 min-h-[44px]"
              >
                {busy ? 'Saving...' : 'Update contact info'}
              </button>
            </form>
          )}

          {/* PASSWORD & SECURITY */}
          {section === 'security' && (
            <div className="space-y-6">
              <form onSubmit={handleChangePassword} className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-bold">Password & Security</h2>
                  <p className="text-xs ng-muted mt-0.5">
                    Change your password or revoke sessions on other devices.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold ng-muted">Current password</label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold ng-muted">New password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold ng-muted">Confirm new password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50 min-h-[44px]"
                >
                  {busy ? 'Updating...' : 'Change password'}
                </button>
              </form>

              <div className="pt-5 border-t ng-border space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">Other active sessions</div>
                    <div className="text-xs ng-muted">
                      Sign out of Nanogram on all other browsers and phones.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleLogoutAllOthers}
                    className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]"
                  >
                    Sign out other devices
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* PRIVACY */}
          {section === 'privacy' && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold">Privacy</h2>
                <p className="text-xs ng-muted mt-0.5">
                  Control how your profile and online presence appear to others.
                </p>
              </div>

              <div className="divide-y" style={{ borderColor: 'var(--ng-border)' }}>
                <div className="py-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold">Private account</div>
                    <div className="text-xs ng-muted">
                      When enabled, only approved Nantaggers can see your full profile activity.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isPrivate}
                    onClick={() => handleTogglePrivacy(!isPrivate, showActivity)}
                    className="w-12 h-7 rounded-full p-0.5 transition-colors shrink-0"
                    style={{
                      backgroundColor: isPrivate ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    }}
                  >
                    <span
                      className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                        isPrivate ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold">Show activity status</div>
                    <div className="text-xs ng-muted">
                      Allow accounts you chat with to see when you were last active.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showActivity}
                    onClick={() => handleTogglePrivacy(isPrivate, !showActivity)}
                    className="w-12 h-7 rounded-full p-0.5 transition-colors shrink-0"
                    style={{
                      backgroundColor: showActivity ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                    }}
                  >
                    <span
                      className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                        showActivity ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Mobile Sign out footer */}
          <div className="md:hidden pt-4 border-t ng-border">
            <button
              type="button"
              onClick={() => signOut().then(() => onNavigate('/login'))}
              className="w-full py-2.5 rounded-xl border ng-border text-sm font-semibold flex items-center justify-center gap-2"
              style={{ color: 'var(--ng-danger)' }}
            >
              <LogOut className="w-4 h-4" />
              Log out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
