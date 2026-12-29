import { useCallback, useEffect, useState } from 'react';
import {
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  Heart,
  MessageCircle,
  Settings,
  Share,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import {
  canOpenMedianAppSettings,
  enablePushNotifications,
  getPushStatus,
  isIosNonStandalone,
  openMedianAppSettings,
  requestMedianNativePushPermission,
  syncMedianPushIdentity,
  triggerTestPushNotification,
  type PushClientStatus,
} from '../lib/push';

interface PushPermissionModalProps {
  userId: number;
}

const MODAL_DISMISS_KEY = 'ng_notif_modal_dismissed_at';
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function wasRecentlyDismissed(): boolean {
  try {
    const raw = Number(localStorage.getItem(MODAL_DISMISS_KEY) || 0);
    return raw > 0 && Date.now() - raw < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function saveDismissed(): void {
  try {
    localStorage.setItem(MODAL_DISMISS_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

const MEDIAN_SETUP_CHECKLIST = `Nanogram Median APK Push Notifications Setup:
1. Open your app dashboard on median.co
2. Go to Push Notifications -> enable OneSignal Push
3. Add your free OneSignal App ID (and link Firebase FCM sender/JSON in OneSignal)
4. Click Rebuild APK and install the new APK
5. On your hosting server, set env vars:
   - ONESIGNAL_APP_ID
   - ONESIGNAL_REST_API_KEY
(Or package with PWABuilder.com TWA for instant Web Push with inline quick-reply!)`;

export function PushPermissionModal({ userId }: PushPermissionModalProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PushClientStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [testFeedback, setTestFeedback] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const iosNeedsInstall = isIosNonStandalone();

  const refreshStatus = useCallback(async () => {
    const s = await getPushStatus();
    setStatus(s);
    return s;
  }, []);

  // Auto-prompt shortly after login (Instagram-style soft prompt) if not yet subscribed
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void refreshStatus().then((s) => {
        if (!active) return;
        if (s.subscribed) return;
        if (wasRecentlyDismissed()) return;
        // Show automatically on standard browsers/TWA, Median APKs (native or setup guide), or iOS Safari
        if (s.supported || s.medianApp || iosNeedsInstall) {
          setOpen(true);
        }
      });
    }, 1400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [userId, refreshStatus, iosNeedsInstall]);

  // Allow any button in the app to open this modal on demand
  useEffect(() => {
    const onOpen = () => {
      setError('');
      setTestFeedback('');
      setSuccess(false);
      void refreshStatus().then(() => setOpen(true));
    };
    window.addEventListener('ng:open-notif-prompt', onOpen);
    return () => window.removeEventListener('ng:open-notif-prompt', onOpen);
  }, [refreshStatus]);

  // Escape key closes modal
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !status) return null;

  const handleNotNow = () => {
    saveDismissed();
    setOpen(false);
  };

  const handleTurnOn = async () => {
    setBusy(true);
    setError('');
    setTestFeedback('');

    if (status.medianApp && status.medianNativePush) {
      syncMedianPushIdentity(userId);
      const granted = await requestMedianNativePushPermission();
      const updated = await refreshStatus();
      if (granted || updated.subscribed) {
        setSuccess(true);
      } else {
        setError('Permission was not granted. You can enable it anytime in your phone notification settings.');
      }
      setBusy(false);
      return;
    }

    const result = await enablePushNotifications();
    await refreshStatus();
    if (result.ok) {
      setSuccess(true);
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  const handleSendTest = async () => {
    setBusy(true);
    setTestFeedback('');
    try {
      const res = await triggerTestPushNotification();
      if (res.sent > 0) {
        setTestFeedback('Test notification sent! Minimize Nanogram to see it.');
      } else if (res.lastError) {
        setTestFeedback(res.lastError);
      } else {
        setTestFeedback('Alert queued in your Notifications inbox.');
      }
    } catch {
      setTestFeedback('Could not send test notification right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyChecklist = async () => {
    try {
      await navigator.clipboard.writeText(MEDIAN_SETUP_CHECKLIST);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const isMedianNeedsPlugin = !status.supported && status.medianApp;
  const isDenied = status.supported && status.permission === 'denied';
  const showSuccess = success || (status.subscribed && !error);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ng-push-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleNotNow();
      }}
    >
      <div className="relative w-full max-w-[380px] rounded-3xl border ng-border ng-surface shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <button
          type="button"
          onClick={handleNotNow}
          aria-label="Close"
          className="absolute top-3.5 right-3.5 z-10 w-9 h-9 rounded-full flex items-center justify-center ng-muted hover:bg-black/10 dark:hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Instagram-style visual notification preview header */}
        <div
          className="relative px-6 pt-7 pb-5 text-center border-b ng-border"
          style={{
            background:
              'radial-gradient(circle at 50% 0%, rgba(79,110,247,0.26), rgba(236,72,153,0.12) 48%, transparent 78%)',
          }}
        >
          <div className="relative mx-auto w-16 h-16 rounded-2xl ng-ring-gradient flex items-center justify-center text-white shadow-lg mb-4">
            {showSuccess ? (
              <CheckCircle2 className="w-8 h-8" />
            ) : isDenied || isMedianNeedsPlugin ? (
              <BellOff className="w-8 h-8" />
            ) : (
              <BellRing className="w-8 h-8" />
            )}
            {!showSuccess && !isDenied && !isMedianNeedsPlugin && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#ff3040] border-2 border-[var(--ng-surface)] animate-pulse" />
            )}
          </div>

          {!showSuccess && !isMedianNeedsPlugin && !isDenied && !iosNeedsInstall && (
            <div className="flex items-center justify-center gap-2 mb-3">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium ng-surface-alt border ng-border">
                <MessageCircle className="w-3 h-3 text-emerald-500" />
                DMs
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium ng-surface-alt border ng-border">
                <Heart className="w-3 h-3 text-rose-500 fill-rose-500" />
                Likes
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium ng-surface-alt border ng-border">
                <UserPlus className="w-3 h-3 text-[#5b9bff]" />
                Nantags
              </span>
            </div>
          )}

          <h2 id="ng-push-modal-title" className="font-display text-[21px] font-bold tracking-tight">
            {showSuccess
              ? "You're all set!"
              : isMedianNeedsPlugin
                ? 'Enable Native APK Alerts'
                : isDenied
                  ? 'Notifications are off'
                  : iosNeedsInstall
                    ? 'Get alerts on iPhone'
                    : 'Turn on Notifications'}
          </h2>
          <p className="text-[13.5px] ng-muted mt-1.5 leading-relaxed">
            {showSuccess
              ? 'You will now receive instant DMs, calls, likes, comments, and Nantags even when Nanogram is closed.'
              : isMedianNeedsPlugin
                ? 'This Median APK was built without a native push plugin, so Android blocks background alerts until OneSignal is enabled.'
                : isDenied
                  ? 'Allow notifications for Nanogram in your phone settings so you never miss a message or call.'
                  : iosNeedsInstall
                    ? 'Install Nanogram to your Home Screen first so Apple allows background push alerts.'
                    : 'Know right away when someone messages, calls, likes, comments, or nantags you — even outside the app.'}
          </p>
        </div>

        {/* Body & Actions */}
        <div className="p-5 space-y-3">
          {showSuccess ? (
            <>
              {testFeedback && (
                <p className="text-xs text-center ng-muted bg-black/5 dark:bg-white/5 rounded-xl px-3 py-2">
                  {testFeedback}
                </p>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendTest()}
                className="w-full h-12 rounded-2xl text-sm font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Sparkles className="w-4 h-4" />
                {busy ? 'Sending...' : 'Send test notification'}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-full h-11 rounded-2xl text-sm font-semibold ng-muted hover:bg-black/5 dark:hover:bg-white/5"
              >
                Done
              </button>
            </>
          ) : isMedianNeedsPlugin ? (
            <>
              <ol className="text-xs space-y-2 rounded-2xl border ng-border ng-surface-alt p-3.5 leading-relaxed">
                <li>
                  <strong>1.</strong> Create a free app on{' '}
                  <a
                    href="https://onesignal.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#5b9bff] underline font-semibold"
                  >
                    OneSignal
                  </a>
                  , then open{' '}
                  <a
                    href="https://console.firebase.google.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#5b9bff] underline font-semibold"
                  >
                    Firebase Console
                  </a>{' '}
                  → <strong>Project settings → Service accounts → Generate new private key</strong> (JSON) and upload that file to OneSignal →{' '}
                  <strong>Google Android (FCM)</strong>.
                </li>
                <li>
                  <strong>2.</strong> Open{' '}
                  <a
                    href="https://median.co/docs"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#5b9bff] underline font-semibold"
                  >
                    Median App Studio
                  </a>
                  , go to <strong>Push &amp; In-App → OneSignal</strong>, paste your <strong>OneSignal App ID</strong>, and{' '}
                  <strong>rebuild the APK</strong>.
                </li>
                <li>
                  <strong>3.</strong> Add <code className="text-[11px]">ONESIGNAL_APP_ID</code> &amp;{' '}
                  <code className="text-[11px]">ONESIGNAL_REST_API_KEY</code> on your hosting server.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => void handleCopyChecklist()}
                className="w-full h-12 rounded-2xl text-sm font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] inline-flex items-center justify-center gap-2 transition-colors"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Checklist copied!' : 'Copy setup checklist'}
              </button>
              <button
                type="button"
                onClick={handleNotNow}
                className="w-full h-10 rounded-2xl text-xs font-semibold ng-muted hover:bg-black/5 dark:hover:bg-white/5"
              >
                Got it, maybe later
              </button>
            </>
          ) : isDenied ? (
            <>
              {canOpenMedianAppSettings() && (
                <button
                  type="button"
                  onClick={() => {
                    openMedianAppSettings();
                    setOpen(false);
                  }}
                  className="w-full h-12 rounded-2xl text-sm font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Settings className="w-4 h-4" />
                  Open App Settings
                </button>
              )}
              <button
                type="button"
                onClick={handleNotNow}
                className="w-full h-11 rounded-2xl text-sm font-semibold ng-surface-alt border ng-border"
              >
                Close
              </button>
            </>
          ) : iosNeedsInstall ? (
            <>
              <div className="text-xs rounded-2xl border ng-border ng-surface-alt p-3.5 flex items-start gap-2.5 leading-relaxed">
                <Share className="w-4 h-4 text-[#5b9bff] shrink-0 mt-0.5" />
                <span>
                  Tap Safari&apos;s <strong>Share</strong> button, choose <strong>Add to Home Screen</strong>, then open
                  Nanogram from your Home Screen to enable push alerts.
                </span>
              </div>
              <button
                type="button"
                onClick={handleNotNow}
                className="w-full h-11 rounded-2xl text-sm font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff]"
              >
                Got it
              </button>
            </>
          ) : (
            <>
              {error && (
                <p className="text-xs text-red-400 text-center px-2">{error}</p>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTurnOn()}
                className="w-full h-12 rounded-2xl text-[15px] font-semibold text-white bg-[#4f6ef7] hover:bg-[#5f7cff] disabled:opacity-50 transition-colors"
              >
                {busy ? 'Turning on...' : 'Turn on'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleNotNow}
                className="w-full h-11 rounded-2xl text-sm font-semibold ng-muted hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                Not now
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
