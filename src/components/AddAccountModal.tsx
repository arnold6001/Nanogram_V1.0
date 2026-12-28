import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, UserPlus, LogIn, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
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

  if (!open) return null;

  const resetAndClose = () => {
    setError('');
    setPassword('');
    setNewPassword('');
    onClose();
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
