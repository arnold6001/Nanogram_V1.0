import { apiRequest } from './api';

export interface PushClientStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  medianApp?: boolean;
  medianNativePush?: boolean;
}

interface MedianOneSignalBridge {
  login?: (externalId: string) => void | Promise<unknown>;
  logout?: () => void | Promise<unknown>;
  register?: () => void | Promise<unknown>;
  promptForPushNotifications?: () => void | Promise<unknown>;
  Notifications?: {
    requestPermission?: (fallbackToSettings?: boolean) => Promise<boolean> | boolean;
    permission?: boolean;
  };
  User?: {
    pushSubscription?: {
      id?: string | null;
      optedIn?: boolean;
    };
  };
  externalUserId?: {
    set?: (params: { externalId: string }) => void | Promise<unknown>;
    remove?: () => void | Promise<unknown>;
  };
  info?: (params?: { callback?: (data: { subscribed?: boolean; optedIn?: boolean; oneSignalUserId?: string }) => void }) =>
    | Promise<{ subscribed?: boolean; optedIn?: boolean; oneSignalUserId?: string } | null>
    | { subscribed?: boolean; optedIn?: boolean; oneSignalUserId?: string }
    | void;
}

interface MedianGlobal {
  onesignal?: MedianOneSignalBridge;
  open?: {
    appSettings?: () => void;
  };
}

function getMedianBridge(): MedianGlobal | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { median?: MedianGlobal; gonative?: MedianGlobal };
  return win.median || win.gonative || null;
}

export function isMedianApp(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (getMedianBridge()) return true;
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

export async function requestMedianNativePushPermission(): Promise<boolean> {
  const os = getMedianBridge()?.onesignal;
  if (!os) return false;
  try {
    if (typeof os.Notifications?.requestPermission === 'function') {
      const granted = await os.Notifications.requestPermission(true);
      return Boolean(granted);
    }
    if (typeof os.register === 'function') {
      await os.register();
      return true;
    }
    if (typeof os.promptForPushNotifications === 'function') {
      await os.promptForPushNotifications();
      return true;
    }
  } catch {
    // ignore
  }
  return false;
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
      const v5OptedIn = Boolean(os?.User?.pushSubscription?.optedIn);
      const v5Perm = Boolean(os?.Notifications?.permission);
      if (v5OptedIn || v5Perm) {
        return {
          supported: true,
          permission: 'granted',
          subscribed: v5OptedIn || v5Perm,
          medianApp: true,
          medianNativePush: true,
        };
      }
      const info = await os?.info?.();
      const subscribed = Boolean(info && (info.subscribed || info.optedIn));
      return {
        supported: true,
        permission: subscribed ? 'granted' : 'default',
        subscribed,
        medianApp: true,
        medianNativePush: true,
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

export async function enablePushNotifications(): Promise<{ ok: true } | { ok: false; error: string }> {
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

    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Failed to enable push notifications.' };
  }
}

export async function disablePushNotifications(): Promise<void> {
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

