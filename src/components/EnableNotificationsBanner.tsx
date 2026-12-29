import { useEffect, useState } from 'react';
import { BellOff, BellRing, Share, X } from 'lucide-react';
import {
  canOpenMedianAppSettings,
  enablePushNotifications,
  getPushStatus,
  isIosNonStandalone,
  openMedianAppSettings,
  openPushPermissionModal,
  type PushClientStatus,
} from '../lib/push';

interface EnableNotificationsBannerProps {
  variant?: 'feed' | 'inline';
  onStatusChange?: (status: PushClientStatus) => void;
}

const DISMISS_KEY = 'ng_notif_banner_dismissed_at';
const DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;

function isBannerDismissed(): boolean {
  try {
    const raw = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return raw > 0 && Date.now() - raw < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function EnableNotificationsBanner({
  variant = 'feed',
  onStatusChange,
}: EnableNotificationsBannerProps) {
  const [status, setStatus] = useState<PushClientStatus | null>(null);
  const [dismissed, setDismissed] = useState(() => (variant === 'feed' ? isBannerDismissed() : false));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const iosNeedsInstall = isIosNonStandalone();

  useEffect(() => {
    let active = true;
    const sync = () => {
      void getPushStatus().then((s) => {
        if (!active) return;
        setStatus(s);
        onStatusChange?.(s);
      });
    };
    sync();
    window.addEventListener('ng:push-status-changed', sync);
    return () => {
      active = false;
      window.removeEventListener('ng:push-status-changed', sync);
    };
  }, [onStatusChange]);

  const handleDismiss = () => {
    setDismissed(true);
    if (variant === 'feed') {
      try {
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
      } catch {
        // ignore storage errors
      }
    }
  };

  const handleEnable = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    const result = await enablePushNotifications();
    const updated = await getPushStatus();
    setStatus(updated);
    onStatusChange?.(updated);
    if (result.ok) {
      setMessage(
        updated.medianNativePush
          ? 'Native Android alerts enabled.'
          : 'Background alerts enabled on this device.'
      );
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  if (dismissed) return null;
  if (!status) return null;

  // Already subscribed cleanly
  if (status.subscribed && !message) return null;

  // After enabling, show brief confirmation state
  if (status.subscribed && message) {
    return (
      <div
        className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium ${
          variant === 'inline' ? 'mx-4 mb-3' : ''
        }`}
        style={{
          backgroundColor: 'var(--ng-ok-bg)',
          color: 'var(--ng-ok)',
          borderColor: 'var(--ng-border)',
        }}
      >
        <span className="inline-flex items-center gap-2">
          <BellRing className="w-4 h-4 shrink-0" />
          {message}
        </span>
        <button
          type="button"
          onClick={() => setMessage('')}
          aria-label="Dismiss confirmation"
          className="w-8 h-8 rounded-full flex items-center justify-center opacity-80 hover:opacity-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  // Median APK without OneSignal / native push compiled in
  if (!status.supported && status.medianApp) {
    return (
      <div
        className={`rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3.5 flex items-start gap-3 ${
          variant === 'inline' ? 'mx-4 mb-3' : ''
        }`}
      >
        <span className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
          <BellOff className="w-4 h-4" />
        </span>
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="text-sm font-semibold">Turn on APK Notifications</p>
          <p className="text-xs opacity-85 leading-relaxed">
            This Median APK needs <strong>OneSignal Push</strong> enabled to show the Android permission popup and alert you outside the app.
          </p>
          <button
            type="button"
            onClick={openPushPermissionModal}
            className="inline-flex items-center h-9 px-3.5 rounded-xl text-xs font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] transition-colors"
          >
            Setup guide
          </button>
        </div>
        {variant === 'feed' && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss"
            className="w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  }

  // iOS Safari browser (needs Home Screen install for Web Push)
  if (!status.supported && iosNeedsInstall) {
    return (
      <div
        className={`rounded-2xl border ng-border ng-surface px-4 py-3.5 flex items-start gap-3 ${
          variant === 'inline' ? 'mx-4 mb-3' : ''
        }`}
      >
        <span className="w-10 h-10 rounded-full bg-[#4f6ef7]/15 text-[#5b9bff] flex items-center justify-center shrink-0">
          <Share className="w-4 h-4" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Get native alerts on iPhone</p>
          <p className="text-xs ng-muted mt-0.5 leading-relaxed">
            Tap Share and choose &ldquo;Add to Home Screen&rdquo; to turn on background push notifications and quick replies.
          </p>
        </div>
        {variant === 'feed' && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss"
            className="w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  }

  if (!status.supported) return null;

  // Browser blocked notifications
  if (status.permission === 'denied') {
    if (variant === 'feed') return null;
    return (
      <div className="mx-4 mb-3 rounded-2xl border ng-border ng-surface px-4 py-3.5 flex items-start gap-3">
        <span className="w-10 h-10 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
          <BellOff className="w-4 h-4" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Notifications are blocked</p>
          <p className="text-xs ng-muted mt-0.5 leading-relaxed">
            Allow notifications for Nanogram in your browser or phone site settings to receive background DMs, likes, comments, and Nantags.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border ng-border ng-surface px-4 py-3.5 flex items-center gap-3 ${
        variant === 'inline' ? 'mx-4 mb-3' : ''
      }`}
    >
      <span className="w-10 h-10 rounded-full bg-[#4f6ef7]/15 text-[#5b9bff] flex items-center justify-center shrink-0">
        <BellRing className="w-5 h-5" />
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold leading-tight">Enable Notifications</p>
        <p className="text-xs ng-muted mt-0.5 leading-snug">
          Get instant DMs with inline quick-reply, likes, comments, and Nantags even when Nanogram is closed.
        </p>
        {error && (
          <div className="mt-1 space-y-1">
            <p className="text-xs text-red-400">{error}</p>
            {status.medianApp && canOpenMedianAppSettings() && (
              <button
                type="button"
                onClick={() => openMedianAppSettings()}
                className="text-xs font-semibold text-[#5b9bff] underline"
              >
                Open phone app settings
              </button>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleEnable()}
          className="h-10 px-4 rounded-xl text-xs font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] disabled:opacity-50 whitespace-nowrap transition-colors"
        >
          {busy ? 'Enabling...' : 'Enable'}
        </button>
        {variant === 'feed' && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss notification prompt"
            className="w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}
