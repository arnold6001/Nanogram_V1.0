import { apiRequest } from './api';

export interface PushClientStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  medianApp?: boolean;
  medianNativePush?: boolean;
  oneSignalExternalId?: string;
}

interface MedianOneSignalInfoPayload {
  oneSignalId?: string;
  oneSignalUserId?: string;
  externalId?: string;
  subscribed?: boolean;
  optedIn?: boolean;
  requiresUserPrivacyConsent?: boolean;
  subscription?: {
    id?: string | null;
    token?: string | null;
    optedIn?: boolean;
  };
}

interface MedianOneSignalBridge {
  login?: (externalId: string) => void | Promise<unknown>;
  logout?: () => void | Promise<unknown>;
  register?: () => void | Promise<unknown>;
  promptForPushNotifications?: () => void | Promise<unknown>;
  userPrivacyConsent?: {
    grant?: () => void | Promise<unknown>;
  };
  Notifications?: {
    requestPermission?: (fallbackToSettings?: boolean) => Promise<boolean> | boolean;
    permission?: boolean;
  };
  User?: {
    pushSubscription?: {
      id?: string | null;
      optedIn?: boolean;
      optIn?: () => void | Promise<unknown>;
      optOut?: () => void | Promise<unknown>;
    };
  };
  externalUserId?: {
    set?: (params: { externalId: string }) => void | Promise<unknown>;
    remove?: () => void | Promise<unknown>;
  };
  onesignalInfo?: (params?: { callback?: (data: MedianOneSignalInfoPayload) => void }) =>
    | Promise<MedianOneSignalInfoPayload | null>
    | MedianOneSignalInfoPayload
    | void;
  info?: (params?: { callback?: (data: MedianOneSignalInfoPayload) => void }) =>
    | Promise<MedianOneSignalInfoPayload | null>
    | MedianOneSignalInfoPayload
    | void;
}

interface MedianGlobal {
  isNativeApp?: () => boolean;
  onesignal?: MedianOneSignalBridge;
  open?: {
    appSettings?: () => void;
  };
}

type PushWindow = Window & {
  median?: MedianGlobal;
  gonative?: MedianGlobal;
  median_onesignal_info?: (data: MedianOneSignalInfoPayload) => void;
  gonative_onesignal_info?: (data: MedianOneSignalInfoPayload) => void;
  median_library_ready?: () => void;
  gonative_library_ready?: () => void;
  __ngMedianOsInfo?: MedianOneSignalInfoPayload | null;
};

let lastKnownUserId: number | null = null;
let bridgeHooksInstalled = false;

function getMedianBridge(): MedianGlobal | null {
  if (typeof window === 'undefined') return null;
  const win = window as PushWindow;
  return win.median || win.gonative || null;
}

function isInfoOptedIn(info: MedianOneSignalInfoPayload | null | undefined): boolean {
  if (!info || typeof info !== 'object') return false;
  if (typeof info.subscription?.optedIn === 'boolean') return info.subscription.optedIn;
  if (typeof info.optedIn === 'boolean') return info.optedIn;
  if (typeof info.subscribed === 'boolean') return info.subscribed;
  return Boolean(info.subscription?.id && info.subscription?.token);
}

function notifyPushStatusChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ng:push-status-changed'));
  }
}

function installMedianBridgeHooks(): void {
  if (typeof window === 'undefined' || bridgeHooksInstalled) return;
  bridgeHooksInstalled = true;
  const win = window as PushWindow;

  const prevOsInfo = win.median_onesignal_info;
  const handleOsInfo = (data: MedianOneSignalInfoPayload) => {
    win.__ngMedianOsInfo = data || null;
    if (lastKnownUserId && (!data?.externalId || data.externalId !== String(lastKnownUserId))) {
      applyMedianExternalId(lastKnownUserId);
    }
    notifyPushStatusChanged();
    if (typeof prevOsInfo === 'function') {
      try {
        prevOsInfo(data);
      } catch {
        // ignore previous handler error
      }
    }
  };
  win.median_onesignal_info = handleOsInfo;
  win.gonative_onesignal_info = handleOsInfo;

  const prevReady = win.median_library_ready;
  const handleReady = () => {
    if (lastKnownUserId) {
      applyMedianExternalId(lastKnownUserId);
    }
    notifyPushStatusChanged();
    if (typeof prevReady === 'function') {
      try {
        prevReady();
      } catch {
        // ignore previous handler error
      }
    }
  };
  win.median_library_ready = handleReady;
  win.gonative_library_ready = handleReady;
}

installMedianBridgeHooks();

function applyMedianExternalId(userId: number | null): void {
  const os = getMedianBridge()?.onesignal;
  if (!os) return;
  try {
    if (userId && Number.isInteger(userId) && userId > 0) {
      const id = String(userId);
      if (typeof os.login === 'function') {
        void os.login(id);
      } else if (typeof os.externalUserId?.set === 'function') {
        void os.externalUserId.set({ externalId: id });
      }
    } else if (typeof os.logout === 'function') {
      void os.logout();
    } else if (typeof os.externalUserId?.remove === 'function') {
      void os.externalUserId.remove();
    }
  } catch {
    // ignore bridge errors in older APK shells
  }
}

async function readMedianOneSignalInfo(): Promise<MedianOneSignalInfoPayload | null> {
  const os = getMedianBridge()?.onesignal;
  const win = typeof window !== 'undefined' ? (window as PushWindow) : null;
  if (!os) return win?.__ngMedianOsInfo || null;

  const tryFn = async (
    fn?: MedianOneSignalBridge['onesignalInfo']
  ): Promise<MedianOneSignalInfoPayload | null> => {
    if (typeof fn !== 'function') return null;
    try {
      const result = await Promise.race([
        Promise.resolve(fn.call(os)),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
      ]);
      if (result && typeof result === 'object') {
        if (win) win.__ngMedianOsInfo = result;
        return result;
      }
    } catch {
      // ignore timeout/bridge error
    }
    return null;
  };

  const v5Info = await tryFn(os.onesignalInfo);
  if (v5Info) return v5Info;

  const legacyInfo = await tryFn(os.info);
  if (legacyInfo) return legacyInfo;

  return win?.__ngMedianOsInfo || null;
}

export function isMedianApp(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const bridge = getMedianBridge();
  if (bridge) {
    if (typeof bridge.isNativeApp === 'function') {
      try {
        if (bridge.isNativeApp()) return true;
      } catch {
        // ignore
      }
    }
    return true;
  }
  return /median|gonative/i.test(navigator.userAgent || '');
}

export function hasMedianOneSignal(): boolean {
  const bridge = getMedianBridge();
  return Boolean(bridge && bridge.onesignal);
}

export function canOpenMedianAppSettings(): boolean {
  return typeof getMedianBridge()?.open?.appSettings === 'function';
}

export function openMedianAppSettings(): boolean {
  const fn = getMedianBridge()?.open?.appSettings;
  if (typeof fn !== 'function') return false;
  try {
    fn();
    return true;
  } catch {
    return false;
  }
}

export function openPushPermissionModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ng:open-notif-prompt'));
  }
}

export function syncMedianPushIdentity(userId: number | null): void {
  installMedianBridgeHooks();
  lastKnownUserId = userId;
  applyMedianExternalId(userId);
  if (typeof window !== 'undefined' && userId) {
    // Also grant privacy consent and ensure push subscription opts in when bridge becomes ready
    const attemptSync = () => {
      if (lastKnownUserId !== userId) return;
      const os = getMedianBridge()?.onesignal;
      if (!os) return;
      try {
        if (typeof os.userPrivacyConsent?.grant === 'function') {
          void os.userPrivacyConsent.grant();
        }
      } catch {
        // ignore optional bridge method
      }
      applyMedianExternalId(userId);
      try {
        if (os.Notifications?.permission && typeof os.User?.pushSubscription?.optIn === 'function') {
          void os.User.pushSubscription.optIn();
        }
      } catch {
        // ignore optional bridge method
      }
    };
    for (const delay of [500, 2000, 5000]) {
      window.setTimeout(attemptSync, delay);
    }
  }
}

export async function requestMedianNativePushPermission(
  explicitUserId?: number | null
): Promise<boolean> {
  const os = getMedianBridge()?.onesignal;
  if (!os) return false;

  const targetUserId = explicitUserId ?? lastKnownUserId;
  if (targetUserId) {
    applyMedianExternalId(targetUserId);
  }

  let triggered = false;

  try {
    if (typeof os.userPrivacyConsent?.grant === 'function') {
      await os.userPrivacyConsent.grant();
    }
  } catch {
    // ignore optional privacy consent error
  }

  try {
    if (typeof os.register === 'function') {
      await os.register();
      triggered = true;
    } else if (typeof os.Notifications?.requestPermission === 'function') {
      const granted = await os.Notifications.requestPermission(true);
      triggered = Boolean(granted);
    } else if (typeof os.promptForPushNotifications === 'function') {
      await os.promptForPushNotifications();
      triggered = true;
    }

    if (typeof os.User?.pushSubscription?.optIn === 'function') {
      await os.User.pushSubscription.optIn();
    }
  } catch {
    // ignore bridge promise rejection
  }

  // Give Android a brief beat to settle the native permission dialog state
  await new Promise((resolve) => window.setTimeout(resolve, 600));
  const info = await readMedianOneSignalInfo();
  const optedIn = isInfoOptedIn(info) || Boolean(os.User?.pushSubscription?.optedIn);
  notifyPushStatusChanged();
  return optedIn || triggered;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function getPushStatus(): Promise<PushClientStatus> {
  const medianApp = isMedianApp();
  const medianNativePush = hasMedianOneSignal();

  if (medianApp && medianNativePush) {
    try {
      const os = getMedianBridge()?.onesignal;
      const info = await readMedianOneSignalInfo();
      const v5OptedIn = Boolean(os?.User?.pushSubscription?.optedIn);
      const v5Perm = typeof os?.Notifications?.permission === 'boolean' ? os.Notifications.permission : false;
      const subscribed = isInfoOptedIn(info) || v5OptedIn || v5Perm;

      return {
        supported: true,
        permission: subscribed ? 'granted' : 'default',
        subscribed,
        medianApp: true,
        medianNativePush: true,
        oneSignalExternalId: info?.externalId || undefined,
      };
    } catch {
      return {
        supported: true,
        permission: 'default',
        subscribed: false,
        medianApp: true,
        medianNativePush: true,
      };
    }
  }

  if (!isPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      subscribed: false,
      medianApp,
      medianNativePush: false,
    };
  }
  const permission = Notification.permission;
  try {
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    return { supported: true, permission, subscribed: Boolean(existing), medianApp, medianNativePush: false };
  } catch {
    return { supported: true, permission, subscribed: false, medianApp, medianNativePush: false };
  }
}

function keysMatch(existing: ArrayBuffer | null | undefined, expectedBytes: Uint8Array): boolean {
  if (!existing) return false;
  const actual = new Uint8Array(existing);
  if (actual.length !== expectedBytes.length) return false;
  for (let i = 0; i < actual.length; i += 1) {
    if (actual[i] !== expectedBytes[i]) return false;
  }
  return true;
}

export async function syncExistingPushSubscription(): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const { publicKey } = await apiRequest<{ publicKey: string }>(
      '/api/notifications/vapid-public-key'
    );
    const expectedKey = urlBase64ToUint8Array(publicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !keysMatch(subscription.options?.applicationServerKey, expectedKey)) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false;
    await apiRequest('/api/notifications/subscribe', {
      method: 'POST',
      body: {
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function enablePushNotifications(
  explicitUserId?: number | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Always handle Median native OneSignal push first so APK buttons never say "unsupported browser"
  if (isMedianApp() && hasMedianOneSignal()) {
    const ok = await requestMedianNativePushPermission(explicitUserId);
    if (ok) {
      return { ok: true };
    }
    return {
      ok: false,
      error:
        'Android did not grant notification permission yet. Open phone App Settings → Nanogram → Notifications → Allow.',
    };
  }

  if (isMedianApp() && !hasMedianOneSignal()) {
    return {
      ok: false,
      error:
        'This Median APK does not have OneSignal enabled yet. Enable the OneSignal plugin in Median.co, save, and rebuild the APK.',
    };
  }

  if (!isPushSupported()) {
    return { ok: false, error: 'Push notifications are not supported on this browser.' };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      error: 'Notifications are blocked in browser settings. Enable them to receive alerts.',
    };
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;

    const { publicKey } = await apiRequest<{ publicKey: string }>(
      '/api/notifications/vapid-public-key'
    );
    const expectedKey = urlBase64ToUint8Array(publicKey);

    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !keysMatch(subscription.options?.applicationServerKey, expectedKey)) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }

    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { ok: false, error: 'Could not read device push keys.' };
    }

    await apiRequest('/api/notifications/subscribe', {
      method: 'POST',
      body: {
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
      },
    });

    notifyPushStatusChanged();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Failed to enable push notifications.' };
  }
}

export async function disablePushNotifications(): Promise<void> {
  if (isMedianApp() && hasMedianOneSignal()) {
    const os = getMedianBridge()?.onesignal;
    try {
      if (typeof os?.User?.pushSubscription?.optOut === 'function') {
        await os.User.pushSubscription.optOut();
      }
      if (typeof os?.logout === 'function') {
        await os.logout();
      }
    } catch {
      // ignore cleanup error
    }
    notifyPushStatusChanged();
    return;
  }

  if (!isPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    const endpoint = subscription?.endpoint;
    if (subscription) {
      await subscription.unsubscribe();
    }
    await apiRequest('/api/notifications/subscribe', {
      method: 'DELETE',
      body: endpoint ? { endpoint } : {},
    });
    notifyPushStatusChanged();
  } catch {
    // ignore cleanup error
  }
}

export async function triggerTestPushNotification(): Promise<{
  sent: number;
  failed: number;
  subscriptionCount?: number;
  lastError?: string;
}> {
  return apiRequest<{
    ok: boolean;
    sent: number;
    failed: number;
    subscriptionCount?: number;
    lastError?: string;
  }>('/api/notifications/test', {
    method: 'POST',
  });
}

export interface NotificationPrefs {
  pushMessages: boolean;
  pushGroups: boolean;
  pushLikes: boolean;
  pushComments: boolean;
  pushNantags: boolean;
  pushShares: boolean;
}

export interface PushDevice {
  id: number;
  label: string;
  createdAt: number;
}

export async function fetchNotificationPrefs(): Promise<{
  snoozedUntil: number;
  pushKeys?: { ready: boolean; source: 'env' | 'auto' };
  prefs: NotificationPrefs;
  devices: PushDevice[];
}> {
  return apiRequest('/api/notifications/prefs');
}

export async function snoozeNotifications(minutes: number): Promise<{ ok: boolean; snoozedUntil: number }> {
  return apiRequest('/api/notifications/snooze', {
    method: 'POST',
    body: { minutes },
  });
}

export async function updateNotificationPrefs(
  patch: Partial<NotificationPrefs>
): Promise<{ ok: boolean; prefs: NotificationPrefs }> {
  return apiRequest('/api/notifications/prefs', {
    method: 'PATCH',
    body: patch,
  });
}

export async function revokePushDevice(deviceId: number): Promise<{ ok: boolean; devices: PushDevice[] }> {
  return apiRequest(`/api/notifications/devices/${deviceId}`, {
    method: 'DELETE',
  });
}

export function isIosNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  const isIos = /iphone|ipad|ipod/.test(ua);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !standalone;
}

export function updateAppBadge(count: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(Math.min(99, count)).catch(() => {});
    } else if (typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => {});
    }
  } catch {
    // ignore unsupported Badging API errors
  }
}
