import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, UserPlus, LogIn, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { GoogleIdentityButton } from './GoogleIdentityButton';
import {
  formatGoogleAuthError,
  GOOGLE_OAUTH_CLIENT_ID,
  isEmbeddedWebViewBrowser,
  isMissingInitialStateError,
  signInWithGooglePopup,
  syncFirebaseGoogleCredential,
} from '../lib/firebase';
import type { AuthUser, LinkedAccountItem } from '../types';

interface AddAccountModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (payload: { switched: boolean; user?: AuthUser; accounts: LinkedAccountItem[] }) => void;
}

export function AddAccountModal({ open, onClose, onSuccess }: AddAccountModalProps) {
  const { signIn } = useAuth();
  const [mode, setMode] = useState<'create' | 'login'>('create');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Create fields
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  const [googleLoading, setGoogleLoading] = useState(false);
  const [showGisFallback, setShowGisFallback] = useState(false);

  if (!open) return null;

  const resetAndClose = () => {
    setError('');
    setPassword('');
    setNewPassword('');
    onClose();
  };

  const completeGoogleLink = async (idToken: string, syncFirebaseCredential = false) => {
    setError('');
    setGoogleLoading(true);
    try {
      const res = await apiRequest<{
        switched: boolean;
        token?: string;
        user?: AuthUser;
        accounts: LinkedAccountItem[];
      }>('/api/auth/linked-accounts/google', {
        method: 'POST',
        body: { idToken, switchNow: true },
      });
      if (syncFirebaseCredential) {
        void syncFirebaseGoogleCredential(idToken);
      }
      if (res.switched && res.token && res.user) {
        signIn(res.token, res.user);
      }
      onSuccess(res);
      resetAndClose();
    } catch (err) {
      setError(formatGoogleAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleGoogleLink = () => {
    if (loading || googleLoading) return;
    setError('');
    if (isEmbeddedWebViewBrowser()) {
      setError(
        'Google blocks OAuth popups inside embedded Android WebView apps (like Median). Link your profile with email/username below or open Nanogram in Chrome.'
      );
      return;
    }
    setGoogleLoading(true);
    signInWithGooglePopup()
      .then(async (cred) => {
        const idToken = await cred.user.getIdToken();
        await completeGoogleLink(idToken, false);
      })
      .catch((err) => {
        if (isMissingInitialStateError(err) && GOOGLE_OAUTH_CLIENT_ID) {
          setShowGisFallback(true);
          setError(
            'Your browser blocked cross-site popup storage. Use the direct Google button below or sign in with email/username.'
          );
        } else {
          setError(formatGoogleAuthError(err));
        }
        setGoogleLoading(false);
      });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{
          switched: boolean;
          token?: string;
          user?: AuthUser;
          accounts: LinkedAccountItem[];
        }>('/api/auth/linked-accounts/login', {
          method: 'POST',
          body: {
            identifier: identifier.trim(),
            password,
            switchNow: true,
          },
        });
        if (res.switched && res.token && res.user) {
          signIn(res.token, res.user);
        }
        onSuccess(res);
        resetAndClose();
      } else {
        const res = await apiRequest<{
          switched: boolean;
          token?: string;
          user?: AuthUser;
          accounts: LinkedAccountItem[];
        }>('/api/auth/linked-accounts/create', {
          method: 'POST',
          body: {
            displayName: displayName.trim(),
            username: username.trim().replace(/^@/, ''),
            email: email.trim(),
            phoneNumber: phoneNumber.trim(),
            password: newPassword,
            switchNow: true,
          },
        });
        if (res.switched && res.token && res.user) {
          signIn(res.token, res.user);
        }
        setDisplayName('');
        setUsername('');
        setEmail('');
        setPhoneNumber('');
        onSuccess(res);
        resetAndClose();
      }
    } catch (err) {
      setError((err as Error).message || 'Could not add account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={resetAndClose}
    >
      <div
        className="w-full max-w-md ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Add Nanogram profile</h2>
            <p className="text-xs ng-muted">Link another profile and switch in one tap</p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close add account dialog"
            className="w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:bg-black/10 dark:hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl ng-surface-alt border ng-border">
          <button
            type="button"
            onClick={() => {
              setMode('create');
              setError('');
            }}
            className={`min-h-[40px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              mode === 'create' ? 'ng-btn-primary' : 'ng-muted'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Create new</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`min-h-[40px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              mode === 'login' ? 'ng-btn-primary' : 'ng-muted'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Log into existing</span>
          </button>
        </div>

        {error && (
          <div
            className="text-xs px-3.5 py-2.5 rounded-xl font-medium"
            style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
          >
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={loading || googleLoading}
          onClick={handleGoogleLink}
          className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-zinc-100 text-zinc-900 border border-black/10 text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
        >
          {googleLoading ? (
            <Loader2 className="w-4 h-4 animate-spin text-zinc-700" />
          ) : (
            <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] shrink-0" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.58-5.15 3.58-8.83z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.87-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58V6.6H1.27a12 12 0 0 0 0 10.8l4-3.11z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4 3.11c.95-2.85 3.6-4.96 6.73-4.96z"
              />
            </svg>
          )}
          <span>{googleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
        </button>

        {showGisFallback && GOOGLE_OAUTH_CLIENT_ID && (
          <GoogleIdentityButton
            text="continue_with"
            disabled={loading || googleLoading}
            onCredential={(cred) => void completeGoogleLink(cred, true)}
            onError={(msg) => setError(msg)}
          />
        )}

        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-current opacity-15" />
          <span className="text-[11px] font-medium ng-muted">OR</span>
          <div className="h-px flex-1 bg-current opacity-15" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'create' ? (
            <>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Display name</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Arnold Studio"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Username</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={30}
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s+/g, '_'))}
                  placeholder="e.g. arnold_studio"
                  autoCapitalize="none"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Email address</label>
                <input
                  type="email"
                  required
                  maxLength={120}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoCapitalize="none"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Phone number (optional)</label>
                <input
                  type="tel"
                  maxLength={24}
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="07xx xxx xxx"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 ng-muted"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Username, email, or phone</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="@username or email"
                  autoCapitalize="none"
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 ng-muted"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] rounded-xl ng-btn-primary text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 mt-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{mode === 'create' ? 'Create & switch profile' : 'Link & switch profile'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
