export type PermissionStateName = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface DevicePermissionsSnapshot {
  camera: PermissionStateName;
  microphone: PermissionStateName;
  location: PermissionStateName;
  notifications: PermissionStateName;
  photos: PermissionStateName;
  isMedian: boolean;
}

interface MedianGeoBridge {
  promptLocationServices?: () => void | Promise<unknown>;
}

interface MedianPermissionsBridge {
  status?: (permissions: string[]) => Promise<Record<string, string>> | Record<string, string>;
}

interface MedianFullGlobal {
  isNativeApp?: () => boolean;
  permissions?: MedianPermissionsBridge;
  open?: {
    appSettings?: () => void;
  };
  android?: {
    geoLocation?: MedianGeoBridge;
  };
}

function getMedian(): MedianFullGlobal | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { median?: MedianFullGlobal; gonative?: MedianFullGlobal };
  return win.median || win.gonative || null;
}

export function isMedianRuntime(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const m = getMedian();
  if (m) {
    if (typeof m.isNativeApp === 'function') {
      try {
        if (m.isNativeApp()) return true;
      } catch {
        // ignore
      }
    }
    return true;
  }
  return /median|gonative/i.test(navigator.userAgent || '');
}

function normalizeState(raw?: string | null): PermissionStateName {
  if (!raw) return 'unknown';
  const v = String(raw).toLowerCase();
  if (v === 'granted' || v === 'authorized' || v === 'allowed' || v === 'always' || v === 'wheninuse') {
    return 'granted';
  }
  if (v === 'denied' || v === 'restricted' || v === 'blocked' || v === 'permanentlydenied') {
    return 'denied';
  }
  if (v === 'prompt' || v === 'default' || v === 'undetermined' || v === 'notdetermined') {
    return 'prompt';
  }
  return 'unknown';
}

async function queryBrowserPermission(name: string): Promise<PermissionStateName> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unknown';
  try {
    const res = await navigator.permissions.query({ name: name as PermissionName });
    return normalizeState(res.state);
  } catch {
    return 'unknown';
  }
}

export async function getDevicePermissionsStatus(): Promise<DevicePermissionsSnapshot> {
  const isMedian = isMedianRuntime();
  const snap: DevicePermissionsSnapshot = {
    camera: 'unknown',
    microphone: 'unknown',
    location: 'unknown',
    notifications: 'unknown',
    photos: 'granted',
    isMedian,
  };

  if (isMedian) {
    const m = getMedian();
    if (typeof m?.permissions?.status === 'function') {
      try {
        const res = await Promise.race([
          Promise.resolve(m.permissions.status(['Camera', 'Microphone', 'LocationWhenInUse', 'Notifications'])),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1800)),
        ]);
        if (res && typeof res === 'object') {
          snap.camera = normalizeState(res.Camera);
          snap.microphone = normalizeState(res.Microphone);
          snap.location = normalizeState(res.LocationWhenInUse || res.Location);
          snap.notifications = normalizeState(res.Notifications);
          return snap;
        }
      } catch {
        // fall through to browser APIs
      }
    }
  }

  const [cam, mic, geo] = await Promise.all([
    queryBrowserPermission('camera'),
    queryBrowserPermission('microphone'),
    queryBrowserPermission('geolocation'),
  ]);
  snap.camera = cam;
  snap.microphone = mic;
  snap.location = geo;
  if (typeof Notification !== 'undefined') {
    snap.notifications = normalizeState(Notification.permission);
  }
  return snap;
}

export function openPhoneAppSettings(): boolean {
  const fn = getMedian()?.open?.appSettings;
  if (typeof fn === 'function') {
    try {
      fn();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function requestCurrentLocationLabel(): Promise<{ ok: true; label: string } | { ok: false; error: string }> {
  const m = getMedian();
  if (typeof m?.android?.geoLocation?.promptLocationServices === 'function') {
    try {
      await m.android.geoLocation.promptLocationServices();
    } catch {
      // continue to browser geolocation
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { ok: false, error: 'Location services are not available on this device.' };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        const fallbackLabel = `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;
        try {
          const resp = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(latitude))}&lon=${encodeURIComponent(String(longitude))}`
          );
          if (resp.ok) {
            const data = (await resp.json()) as {
              address?: { city?: string; town?: string; village?: string; county?: string; country?: string };
            };
            const place =
              data.address?.city ||
              data.address?.town ||
              data.address?.village ||
              data.address?.county ||
              '';
            const country = data.address?.country || '';
            const label = [place, country].filter(Boolean).join(', ');
            resolve({ ok: true, label: label || fallbackLabel });
            return;
          }
        } catch {
          // use coordinate fallback
        }
        resolve({ ok: true, label: fallbackLabel });
      },
      (err) => {
        resolve({
          ok: false,
          error:
            err.code === err.PERMISSION_DENIED
              ? 'Location permission was denied. Enable it in Phone App Settings or browser site settings.'
              : 'Could not determine your location right now.',
        });
      },
      { enableHighAccuracy: false, timeout: 9000, maximumAge: 60000 }
    );
  });
}

export async function triggerMediaPermissionCheck(kind: 'camera' | 'microphone'): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      kind === 'camera' ? { video: true } : { audio: true }
    );
    stream.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}
