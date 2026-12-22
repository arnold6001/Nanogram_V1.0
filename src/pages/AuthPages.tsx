import { useState, type FormEvent } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import type { AuthUser } from '../types';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

interface AuthPagesProps {
  initialMode: 'login' | 'register' | 'forgot';
  onNavigate: (path: string) => void;
}

export function AuthPages({ initialMode, onNavigate }: AuthPagesProps) {
  const { signIn } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode);

  // Registration & Login fields
  const [loginMethod, setLoginMethod] = useState<'email' | 'username' | 'phone'>('email');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot / Reset password fields
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [targetEmail, setTargetEmail] = useState('');
  const [devPreviewCode, setDevPreviewCode] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const switchMode = (next: AuthMode, path?: string) => {
    setMode(next);
    setError('');
    setStatusMessage('');
    setOtpCode('');
    if (path) onNavigate(path);
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/register', {
        method: 'POST',
        body: {
          phoneNumber: phoneNumber.trim(),
          username: username.trim(),
          displayName: username.trim(),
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

  const handleForgot = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{
        email: string;
        message: string;
        challengeToken: string;
        devPreviewCode?: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setChallengeToken(res.challengeToken);
      setTargetEmail(res.email);
      setDevPreviewCode(res.devPreviewCode || null);
      setStatusMessage(res.message);
      setMode('reset');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!challengeToken || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{
        message: string;
        challengeToken: string;
        devPreviewCode?: string;
      }>('/api/auth/resend-otp', {
        method: 'POST',
        body: { challengeToken },
      });
      setChallengeToken(res.challengeToken);
      setDevPreviewCode(res.devPreviewCode || null);
      setStatusMessage(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: {
          challengeToken,
          code: otpCode.trim(),
          newPassword,
        },
      });
      setStatusMessage(res.message);
      setDevPreviewCode(null);
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setOtpCode('');
      setMode('login');
      onNavigate('/login');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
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
                Follow creators with Nantag, chat directly with shared posts, and switch between White and Dark mode anytime in Settings.
              </p>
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
            <div className="w-full max-w-[430px] ng-glass-card rounded-[28px] p-7 sm:p-8 space-y-6">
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
                  {mode === 'reset' && 'Create new password'}
                </h2>
                <p className="text-xs sm:text-sm text-white/70 leading-relaxed">
                  {mode === 'login' && 'Choose Email, Username, or Phone below to sign in.'}
                  {mode === 'register' && 'Enter your phone number, username, email, and password — you’re all set.'}
                  {mode === 'forgot' && 'Enter your registered email and we’ll send a 6-digit reset code.'}
                  {mode === 'reset' && `Verify the code sent to ${targetEmail} and choose a new password.`}
                </p>
              </div>

              {statusMessage && (
                <div className="text-xs px-4 py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/35 text-emerald-100">
                  {statusMessage}
                </div>
              )}

              {devPreviewCode && mode === 'reset' && (
                <div className="text-xs px-4 py-3 rounded-xl bg-amber-400/18 border border-amber-300/35 text-amber-100 space-y-1">
                  <div className="font-semibold">Console Mode (SMTP not configured)</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-amber-100/80">Your 6-digit reset code:</span>
                    <span className="font-mono-num text-lg font-bold tracking-[0.2em] text-white">
                      {devPreviewCode}
                    </span>
                  </div>
                </div>
              )}

              {error && (
                <div className="text-xs px-4 py-2.5 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-100">
                  {error}
                </div>
              )}

              {/* LOGIN */}
              {mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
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

                  <div className="flex items-center gap-3 pt-1">
                    <div className="h-px flex-1 bg-white/15" />
                    <span className="text-[11px] font-medium text-white/50">OR</span>
                    <div className="h-px flex-1 bg-white/15" />
                  </div>

                  <p className="text-xs text-center text-white/75">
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
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Phone number</label>
                    <input
                      type="tel"
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+254 712 345 678"
                      autoComplete="tel"
                      className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Username</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="alex.rivera"
                      minLength={3}
                      maxLength={30}
                      autoComplete="username"
                      className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                    />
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
                      className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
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
                        className="w-full pl-4 pr-11 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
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
                    {busy ? 'Creating account...' : 'Sign up & get started'}
                  </button>
                  <p className="text-xs text-center text-white/75 pt-2">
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

              {/* FORGOT PASSWORD */}
              {mode === 'forgot' && (
                <form onSubmit={handleForgot} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-white/80 flex items-center gap-1.5">
                      <Mail className="w-4 h-4 text-sky-300" />
                      Registered Email
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-4 py-3 rounded-xl ng-glass-input text-sm outline-none min-h-[46px]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 rounded-xl text-sm font-semibold ng-glass-btn disabled:opacity-50 min-h-[48px]"
                  >
                    {busy ? 'Sending code...' : 'Send reset code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('login', '/login')}
                    className="w-full flex items-center justify-center gap-1.5 text-xs text-white/75 hover:text-white pt-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to log in
                  </button>
                </form>
              )}

              {/* RESET PASSWORD */}
              {mode === 'reset' && (
                <form onSubmit={handleReset} className="space-y-3.5">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80 flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-sky-300" />
                      6-Digit Reset Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-center font-mono-num text-xl tracking-[0.4em] outline-none min-h-[50px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">New Password</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-white/80">Confirm Password</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repeat new password"
                      className="w-full px-4 py-2.5 rounded-xl ng-glass-input text-sm outline-none min-h-[44px]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 rounded-xl text-sm font-semibold ng-glass-btn disabled:opacity-50 min-h-[48px]"
                  >
                    {busy ? 'Updating...' : 'Reset password'}
                  </button>
                  <div className="flex items-center justify-between text-xs pt-1">
                    <button
                      type="button"
                      onClick={() => switchMode('login', '/login')}
                      className="text-white/70 hover:text-white"
                    >
                      Back to log in
                    </button>
                    <button
                      type="button"
                      onClick={handleResendOtp}
                      className="flex items-center gap-1 font-semibold text-white hover:underline"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Resend code
                    </button>
                  </div>
                </form>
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
