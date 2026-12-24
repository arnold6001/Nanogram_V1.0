import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import {
  formatGoogleAuthError,
  signInWithGooglePopup,
  syncUserDataToFirestore,
} from '../lib/firebase';
import type { AuthUser } from '../types';

type AuthMode = 'login' | 'register' | 'forgot';

interface AuthPagesProps {
  initialMode: 'login' | 'register' | 'forgot';
  onNavigate: (path: string) => void;
}

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: '', color: 'transparent' };
  let score = 0;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 10) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) || /[^a-zA-Z0-9]/.test(pw)) score += 1;
  if (score <= 1) return { score: 1, label: 'Weak', color: '#f43f5e' };
  if (score === 2) return { score: 2, label: 'Fair', color: '#f59e0b' };
  if (score === 3) return { score: 3, label: 'Good', color: '#38bdf8' };
  return { score: 4, label: 'Strong', color: '#10b981' };
}

export function AuthPages({ initialMode, onNavigate }: AuthPagesProps) {
  const { signIn } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode);

  // Registration & Login fields
  const [loginMethod, setLoginMethod] = useState<'email' | 'username' | 'phone'>('email');
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Live username check (register only)
  const [usernameCheck, setUsernameCheck] = useState<{
    status: 'idle' | 'checking' | 'available' | 'taken';
    message: string;
  }>({ status: 'idle', message: '' });

  // Forgot password recovery request fields
  const [supportEmail, setSupportEmail] = useState('arnoldkipruto193@gmail.com');
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');
  const [recoveryNote, setRecoveryNote] = useState('');
  const [copiedEmail, setCopiedEmail] = useState(false);

  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const passwordStrength = useMemo(() => getPasswordStrength(password), [password]);
  const passwordsMismatch = mode === 'register' && confirmPassword.length > 0 && password !== confirmPassword;

  useEffect(() => {
    apiRequest<{ email: string }>('/api/auth/support-contact')
      .then((res) => {
        if (res.email) setSupportEmail(res.email);
      })
      .catch(() => {});
  }, []);

  // Debounced live username availability check during signup
  useEffect(() => {
    if (mode !== 'register') return;
    const trimmed = username.trim();
    if (!trimmed) {
      setUsernameCheck({ status: 'idle', message: '' });
      return;
    }
    if (trimmed.length < 3) {
      setUsernameCheck({ status: 'taken', message: 'Use at least 3 characters.' });
      return;
    }

    let cancelled = false;
    setUsernameCheck({ status: 'checking', message: 'Checking...' });
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiRequest<{ available: boolean; message: string }>(
          `/api/auth/check-username?username=${encodeURIComponent(trimmed)}`
        );
        if (cancelled) return;
        setUsernameCheck({
          status: res.available ? 'available' : 'taken',
          message: res.message,
        });
      } catch {
        if (!cancelled) setUsernameCheck({ status: 'idle', message: '' });
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, username]);

  const switchMode = (next: AuthMode, path?: string) => {
    setMode(next);
    setError('');
    setStatusMessage('');
    if (path) onNavigate(path);
  };


  const handleGoogleAuth = async () => {
    setError('');
    setStatusMessage('');
    setGoogleBusy(true);
    try {
      const cred = await signInWithGooglePopup();
      const idToken = await cred.user.getIdToken(true);
      const res = await apiRequest<{ token: string; user: AuthUser; isNewUser?: boolean }>(
        '/api/auth/google',
        {
          method: 'POST',
          body: { idToken },
        }
      );
      signIn(res.token, res.user);
      // Mirror profile to Cloud Firestore in the background so accounts stay permanently backed up
      void syncUserDataToFirestore(res.user).catch(() => {});
      onNavigate('/');
    } catch (err) {
      setError(formatGoogleAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (usernameCheck.status === 'taken') {
      setError(usernameCheck.message || 'Choose a different username.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/register', {
        method: 'POST',
        body: {
          phoneNumber: phoneNumber.trim(),
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          email: email.trim(),
          password,
        },
      });
      signIn(res.token, res.user);
      onNavigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const identifierValue =
      loginMethod === 'email'
        ? email.trim()
        : loginMethod === 'username'
          ? username.trim()
          : phoneNumber.trim();
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: { mode: loginMethod, identifier: identifierValue, password },
      });
      signIn(res.token, res.user);
      onNavigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReset = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setStatusMessage('');
    try {
      const res = await apiRequest<{ message: string; supportEmail?: string }>(
        '/api/auth/request-password-reset',
        {
          method: 'POST',
          body: {
            contactEmail: email.trim(),
            identifier: recoveryIdentifier.trim(),
            note: recoveryNote.trim(),
          },
        }
      );
      if (res.supportEmail) setSupportEmail(res.supportEmail);
      setStatusMessage(res.message);
      setRecoveryNote('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCopySupportEmail = async () => {
    try {
      await navigator.clipboard.writeText(supportEmail);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen ng-glass-stage relative overflow-hidden flex flex-col justify-between text-white">
      {/* Subtle full-bleed photographic atmosphere */}
      <img
        src="/src/assets/images/insight_night_street_1797926374871.jpg"
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="pointer-events-none select-none fixed inset-0 w-full h-full object-cover opacity-20 mix-blend-luminosity scale-105 blur-sm"
      />

      {/* Ambient glass light orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-32 -left-24 w-[460px] h-[460px] rounded-full blur-[120px] opacity-40"
        style={{ background: 'linear-gradient(135deg, #fa7e1e, #d62976)' }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -bottom-32 -right-24 w-[480px] h-[480px] rounded-full blur-[130px] opacity-40"
        style={{ background: 'linear-gradient(135deg, #0095f6, #962fbf)' }}
      />

      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Desktop Instagram-style Floating Photo Collage */}
          <div className="hidden lg:flex lg:col-span-6 flex-col gap-6 pr-2">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2.5">
                <span className="w-10 h-10 rounded-2xl ng-ring-gradient flex items-center justify-center shadow-lg font-display text-xl font-bold text-white">
                  N
                </span>
                <span className="font-display text-3xl font-bold tracking-tight text-white">
                  Nanogram
                </span>
              </div>
              <h1 className="font-display text-4xl font-bold leading-[1.12] tracking-tight text-white max-w-md [text-wrap:balance]">
                Share everyday frames, 24h Chronicles & vertical Insights.
              </h1>
              <p className="text-sm text-white/75 max-w-md leading-relaxed">
                Tag friends, mention @creators, customize 24h Chronicles with filters, stickers, polls & music, and stay connected with instant direct messages.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-medium text-white/80">
                <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15">People Tags &amp; @Mentions</span>
                <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15">Chronicles Studio</span>
                <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15">Direct Chat &amp; Polls</span>
              </div>
            </div>

            <div className="relative h-[320px] mt-2">
              <div className="absolute left-0 top-6 w-[210px] h-[270px] rounded-3xl overflow-hidden border border-white/25 shadow-2xl -rotate-6 bg-black/40">
                <img
                  src="/src/assets/images/feed_tokyo_cafe_1797926375871.jpg"
                  alt="Morning cafe moment"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="absolute left-[135px] top-0 w-[225px] h-[290px] rounded-3xl overflow-hidden border border-white/30 shadow-2xl rotate-2 z-10 bg-black/40">
                <img
                  src="/src/assets/images/feed_coastal_drive_1797926375618.jpg"
                  alt="Golden hour coast"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 p-3.5 bg-gradient-to-t from-black/75 to-transparent flex items-center gap-2">
                  <img
                    src="/src/assets/images/avatar_maya_1797926376310.jpg"
                    alt="Maya"
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover ring-2 ring-white/70"
                  />
                  <span className="text-xs font-semibold text-white">maya.chen</span>
                </div>
              </div>
              <div className="absolute left-[290px] top-12 w-[170px] h-[225px] rounded-3xl overflow-hidden border border-white/20 shadow-2xl rotate-6 bg-black/40">
                <img
                  src="/src/assets/images/feed_architecture_glass_1797926376389.jpg"
                  alt="Architectural courtyard"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>

          {/* Glassmorphism Auth Card */}
          <div className="lg:col-span-6 flex items-center justify-center">
            <div className="w-full max-w-[430px] ng-glass-card rounded-[28px] p-7 sm:p-8 space-y-5">
              <div className="text-center space-y-2">
                <div className="lg:hidden inline-flex items-center gap-2 mb-1">
                  <span className="w-9 h-9 rounded-xl ng-ring-gradient flex items-center justify-center font-display text-lg font-bold text-white shadow-md">
                    N
                  </span>
                  <span className="font-display text-2xl font-bold tracking-tight text-white">
                    Nanogram
                  </span>
                </div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                  {mode === 'login' && 'Log in to Nanogram'}
                  {mode === 'register' && 'Create your account'}
                  {mode === 'forgot' && 'Forgot password?'}
                </h2>
                <p className="text-xs sm:text-sm text-white/70 leading-relaxed">
                  {mode === 'login' && 'Welcome back! Sign in with your email, username, or phone number.'}
                  {mode === 'register' && 'Create your Nanogram profile in under a minute.'}
                  {mode === 'forgot' && 'Contact the Nanogram administrator to receive a new temporary password.'}
                </p>
              </div>

              {mode !== 'forgot' && (
                <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-white/10 border border-white/15" role="tablist">
                  {(
                    [
                      { id: 'login', label: 'Log in', path: '/login' },
                      { id: 'register', label: 'Create account', path: '/register' },
                    ] as const
                  ).map((item) => {
                    const active = mode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => switchMode(item.id, item.path)}
                        className={`py-2.5 rounded-xl text-xs font-semibold transition-all ${
                          active
                            ? 'bg-gradient-to-r from-[#0095f6] to-[#4f46e5] text-white shadow-md'
                            : 'text-white/75 hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {statusMessage && (
                <div className="text-xs px-4 py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/35 text-emerald-100">
                  {statusMessage}
                </div>
              )}

              {error && (
                <div className="text-xs px-4 py-3 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-100 space-y-2">
                  <div>{error}</div>
                  {error.includes('Authorized domains') && typeof window !== 'undefined' && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <code className="px-2 py-1 rounded-lg bg-black/30 text-[11px] font-mono text-white/95 break-all">
                        {window.location.hostname}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(window.location.hostname)
                            .then(() => {
                              setCopiedEmail(true);
                              window.setTimeout(() => setCopiedEmail(false), 2000);
                            })
                            .catch(() => {});
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-semibold text-white shrink-0"
                      >
                        {copiedEmail ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedEmail ? 'Copied!' : 'Copy domain'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* LOGIN */}
              {mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  {/* Google Email Sign-In */}
                  <button
                    type="button"
                    disabled={googleBusy || busy}
                    onClick={() => void handleGoogleAuth()}
                    className="w-full py-2.5 px-4 rounded-xl bg-white text-zinc-900 text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm hover:bg-zinc-100 disabled:opacity-55 transition-colors min-h-[46px]"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                    </svg>
                    <span>{googleBusy ? 'Connecting Google...' : 'Continue with Google'}</span>
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-white/15" />
                    <span className="text-[11px] font-medium text-white/55">OR</span>
                    <div className="h-px flex-1 bg-white/15" />
                  </div>

                  {/* Separate login method selector */}
                  <div
                    className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/10 border border-white/15"
                    role="tablist"
                    aria-label="Login method"
                  >
                    {(
                      [
                        { id: 'email', label: 'Email' },
                        { id: 'username', label: 'Username' },
                        { id: 'phone', label: 'Phone' },
                      ] as const
                    ).map((opt) => {
                      const active = loginMethod === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setLoginMethod(opt.id);
                            setError('');
                          }}
                          className={`py-2 rounded-lg text-xs font-semibold transition-all ${
                            active
                              ? 'bg-white text-zinc-950 shadow-sm'
                              : 'text-white/75 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {loginMethod === 'email' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-white/80">Email address</label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        autoComplete="email"
                        className="w-full px-4 py-3 rounded-xl ng-glass-input text-sm outline-none min-h-[46px]"
                      />
                    </div>
                  )}

                  {loginMethod === 'username' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-white/80">Username</label>
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="alex.rivera"
                        autoComplete="username"
                        className="w-full px-4 py-3 rounded-xl ng-glass-input text-sm outline-none min-h-[46px]"
                      />
                    </div>
                  )}

                  {loginMethod === 'phone' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-white/80">Phone number</label>
                      <input
                        type="tel"
                        required
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="+254 712 345 678"
                        autoComplete="tel"
                        className="w-full px-4 py-3 rounded-xl ng-glass-input text-sm outline-none min-h-[46px]"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-white/80">Password</label>
                      <button
                        type="button"
                        onClick={() => switchMode('forgot', '/forgot-password')}
                        className="text-xs font-medium text-sky-300 hover:text-sky-200 transition-colors"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        className="w-full pl-4 pr-11 py-3 rounded-xl ng-glass-input text-sm outline-none min-h-[46px]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-white/60 hover:text-white p-1"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 rounded-xl text-sm font-semibold ng-glass-btn disabled:opacity-50 min-h-[48px] mt-1"
                  >
                    {busy ? 'Logging in...' : 'Log in'}
                  </button>

                  <div className="flex items-center justify-center gap-1.5 text-[11px] text-white/60">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-300/90" />
                    <span>Your session stays securely signed in on this device</span>
                  </div>

                  <p className="text-xs text-center text-white/75 pt-1">
                    Don&apos;t have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register', '/register')}
                      className="font-semibold text-white hover:underline"
                    >
                      Sign up
                    </button>
                  </p>
                </form>
              )}

              {/* REGISTER */}
              {mode === 'register' && (
                <form onSubmit={handleRegister} className="space-y-3">
                  {/* Google Email Registration */}
                  <button
                    type="button"
                    disabled={googleBusy || busy}
                    onClick={() => void handleGoogleAuth()}
                    className="w-full py-2.5 px-4 rounded-xl bg-white text-zinc-900 text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm hover:bg-zinc-100 disabled:opacity-55 transition-colors min-h-[44px]"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                    </svg>
                    <span>{googleBusy ? 'Connecting Google...' : 'Sign up with Google'}</span>
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-white/15" />
                    <span className="text-[11px] font-medium text-white/55">OR WITH EMAIL</span>
                    <div className="h-px flex-1 bg-white/15" />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-white/80">Full name</label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Alex Rivera"
                        maxLength={60}
                        autoComplete="name"
                        className="w-full px-3.5 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[42px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-white/80">Phone number</label>
                      <input
                        type="tel"
                        required
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="+254 712 345 678"
                        autoComplete="tel"
                        className="w-full px-3.5 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[42px]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Username</label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="alex.rivera"
                        minLength={3}
                        maxLength={30}
                        autoComplete="username"
                        className="w-full pl-3.5 pr-9 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[42px]"
                      />
                      {usernameCheck.status === 'checking' && (
                        <Loader2 className="w-4 h-4 animate-spin text-white/60 absolute right-3 top-1/2 -translate-y-1/2" />
                      )}
                      {usernameCheck.status === 'available' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-300 absolute right-3 top-1/2 -translate-y-1/2" />
                      )}
                      {usernameCheck.status === 'taken' && (
                        <XCircle className="w-4 h-4 text-rose-300 absolute right-3 top-1/2 -translate-y-1/2" />
                      )}
                    </div>
                    {usernameCheck.message && usernameCheck.status !== 'idle' && (
                      <p
                        className={`text-[11px] ${
                          usernameCheck.status === 'available'
                            ? 'text-emerald-200'
                            : usernameCheck.status === 'taken'
                              ? 'text-rose-200'
                              : 'text-white/60'
                        }`}
                      >
                        {usernameCheck.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="alex@example.com"
                      autoComplete="email"
                      className="w-full px-3.5 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[42px]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Password</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        autoComplete="new-password"
                        className="w-full pl-3.5 pr-11 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[42px]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-white/60 hover:text-white p-1"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {passwordStrength.score > 0 && (
                      <div className="flex items-center gap-2 pt-1">
                        <div className="flex-1 flex gap-1 h-1">
                          {[1, 2, 3, 4].map((step) => (
                            <span
                              key={step}
                              className="flex-1 rounded-full transition-colors"
                              style={{
                                backgroundColor:
                                  step <= passwordStrength.score
                                    ? passwordStrength.color
                                    : 'rgba(255,255,255,0.16)',
                              }}
                            />
                          ))}
                        </div>
                        <span className="text-[11px] font-medium" style={{ color: passwordStrength.color }}>
                          {passwordStrength.label}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Confirm password</label>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      autoComplete="new-password"
                      className="w-full px-3.5 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[42px]"
                    />
                    {passwordsMismatch && (
                      <p className="text-[11px] text-rose-200">Passwords do not match.</p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={busy || passwordsMismatch || usernameCheck.status === 'taken'}
                    className="w-full py-3 rounded-xl text-sm font-semibold ng-glass-btn disabled:opacity-50 min-h-[46px] mt-1"
                  >
                    {busy ? 'Creating account...' : 'Sign up & get started'}
                  </button>

                  <p className="text-xs text-center text-white/75 pt-1">
                    Have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login', '/login')}
                      className="font-semibold text-white hover:underline"
                    >
                      Log in
                    </button>
                  </p>
                </form>
              )}

              {/* FORGOT PASSWORD — Contact Administrator */}
              {mode === 'forgot' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white/10 border border-white/20 p-4 space-y-3 text-white">
                    <div className="flex items-start gap-2.5">
                      <Mail className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-semibold text-white">
                          Email the administrator for password recovery
                        </div>
                        <p className="text-xs text-white/75 leading-relaxed">
                          Send an email from your registered address so the admin can verify your account and send you a new temporary password.
                        </p>
                        <div className="text-sm font-mono-num font-semibold text-sky-200 break-all pt-0.5">
                          {supportEmail}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleCopySupportEmail}
                        className="py-2 px-3 rounded-xl bg-white/12 border border-white/20 text-xs font-semibold text-white flex items-center justify-center gap-1.5 hover:bg-white/20 min-h-[38px]"
                      >
                        {copiedEmail ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedEmail ? 'Copied!' : 'Copy email'}
                      </button>
                      <a
                        href={`mailto:${supportEmail}?subject=${encodeURIComponent('Nanogram Password Reset Request')}&body=${encodeURIComponent('Hi Arnold,\n\nPlease help me reset my Nanogram password.\nMy username or phone number is: ')}`}
                        className="py-2 px-3 rounded-xl bg-[#0095f6] text-xs font-semibold text-white flex items-center justify-center gap-1.5 hover:bg-[#1aa1ff] min-h-[38px]"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Send email
                      </a>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-white/15" />
                    <span className="text-[11px] font-medium text-white/55">OR REQUEST IN-APP</span>
                    <div className="h-px flex-1 bg-white/15" />
                  </div>

                  <form onSubmit={handleRequestReset} className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-white/80">Your Email</label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-white/80">Username or Phone Number</label>
                      <input
                        type="text"
                        required
                        value={recoveryIdentifier}
                        onChange={(e) => setRecoveryIdentifier(e.target.value)}
                        placeholder="alex.rivera or +254..."
                        className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-white/80">Short note (optional)</label>
                      <input
                        type="text"
                        maxLength={300}
                        value={recoveryNote}
                        onChange={(e) => setRecoveryNote(e.target.value)}
                        placeholder="Any detail to confirm it's you"
                        className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-3 rounded-xl text-sm font-semibold ng-glass-btn disabled:opacity-50 min-h-[46px]"
                    >
                      {busy ? 'Sending request...' : 'Send reset request to admin'}
                    </button>
                  </form>

                  <button
                    type="button"
                    onClick={() => switchMode('login', '/login')}
                    className="w-full flex items-center justify-center gap-1.5 text-xs text-white/75 hover:text-white pt-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to log in
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="relative z-10 text-center text-xs text-white/55 pb-5">
        Nanogram
      </footer>
    </div>
  );
}
