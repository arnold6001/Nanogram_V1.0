import { useCallback, useEffect, useState } from 'react';
import { Bell, Camera, CheckCircle2, ExternalLink, Image, MapPin, Mic, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  getDevicePermissionsStatus,
  openPhoneAppSettings,
  requestCurrentLocationLabel,
  triggerMediaPermissionCheck,
  type DevicePermissionsSnapshot,
  type PermissionStateName,
} from '../lib/permissions';
import { openPushPermissionModal } from '../lib/push';

function statusBadge(state: PermissionStateName) {
  if (state === 'granted') {
    return {
      label: 'Granted',
      color: '#34D399',
      bg: 'rgba(16,185,129,0.14)',
      Icon: CheckCircle2,
    };
  }
  if (state === 'denied') {
    return {
      label: 'Not Allowed',
      color: '#F87171',
      bg: 'rgba(239,68,68,0.14)',
      Icon: ShieldAlert,
    };
  }
  return {
    label: state === 'prompt' ? 'Ask on use' : 'Check',
    color: '#00D4FF',
    bg: 'rgba(0,212,255,0.12)',
    Icon: CheckCircle2,
  };
}

export function DevicePermissionsLiveCard({ onNavigate }: { onNavigate?: (path: string) => void }) {
  const [snap, setSnap] = useState<DevicePermissionsSnapshot | null>(null);
  const [checking, setChecking] = useState(false);
  const [tip, setTip] = useState('');

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      setSnap(await getDevicePermissionsStatus());
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rows: Array<{
    key: string;
    label: string;
    desc: string;
    state: PermissionStateName;
    Icon: typeof Camera;
    action: () => void;
  }> = [
    {
      key: 'camera',
      label: 'Camera',
      desc: 'Take photos & record video Chronicles',
      state: snap?.camera ?? 'unknown',
      Icon: Camera,
      action: () => {
        void triggerMediaPermissionCheck('camera').then(() => refresh());
      },
    },
    {
      key: 'microphone',
      label: 'Microphone',
      desc: 'Voice notes, audio calls & video sound',
      state: snap?.microphone ?? 'unknown',
      Icon: Mic,
      action: () => {
        void triggerMediaPermissionCheck('microphone').then(() => refresh());
      },
    },
    {
      key: 'location',
      label: 'Location',
      desc: 'Optional location tagging on Posts',
      state: snap?.location ?? 'unknown',
      Icon: MapPin,
      action: () => {
        void requestCurrentLocationLabel().then((res) => {
          setTip(res.ok ? `Location active: ${res.label}` : res.error);
          void refresh();
        });
      },
    },
    {
      key: 'notifications',
      label: 'Notifications',
      desc: 'OneSignal alerts for DMs, likes & unlocks',
      state: snap?.notifications ?? 'unknown',
      Icon: Bell,
      action: () => openPushPermissionModal(),
    },
    {
      key: 'photos',
      label: 'Photos / Media',
      desc: 'Select media from your gallery',
      state: snap?.photos ?? 'granted',
      Icon: Image,
      action: () => setTip('Photo & video access is automatically enabled through your device picker.'),
    },
  ];

  const handleOpenSettings = () => {
    const opened = openPhoneAppSettings();
    if (!opened) {
      setTip(
        'In your browser, tap the lock/tune icon in the address bar → Site Settings / Permissions to manage Camera, Microphone, Location, and Notifications.'
      );
    }
  };

  return (
    <div className="space-y-3">
      <div className="ng-surface border ng-border rounded-2xl overflow-hidden divide-y" style={{ borderColor: 'var(--ng-border)' }}>
        <div className="p-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Live Device Permissions</h3>
            <p className="text-[11px] ng-muted">
              {snap?.isMedian ? 'Connected to Android app permissions' : 'Browser site permissions'}
            </p>
          </div>
          <button
            type="button"
            disabled={checking}
            onClick={() => void refresh()}
            className="px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold inline-flex items-center gap-1 hover:opacity-80"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {rows.map(({ key, label, desc, state, Icon, action }) => {
          const badge = statusBadge(state);
          return (
            <div key={key} className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl ng-surface-alt border ng-border flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[#00D4FF]" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{label}</div>
                  <div className="text-[11px] ng-muted truncate">{desc}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className="text-[10.5px] font-bold px-2 py-0.5 rounded-full"
                  style={{ backgroundColor: badge.bg, color: badge.color }}
                >
                  {badge.label}
                </span>
                {state !== 'granted' && (
                  <button
                    type="button"
                    onClick={action}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border ng-border hover:opacity-80"
                  >
                    Enable
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={handleOpenSettings}
        className="w-full py-3 rounded-2xl text-xs font-bold ng-btn-primary inline-flex items-center justify-center gap-2"
      >
        <ExternalLink className="w-4 h-4" />
        <span>Open Phone App Settings</span>
      </button>

      {tip && (
        <p className="text-xs px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt ng-muted leading-relaxed">
          {tip}
        </p>
      )}

      {onNavigate && (
        <div className="ng-surface border ng-border rounded-2xl p-3.5 flex items-center justify-center gap-4 text-xs ng-muted">
          <button type="button" onClick={() => onNavigate('/about')} className="hover:underline font-medium">
            About Nanogram
          </button>
          <span>·</span>
          <button type="button" onClick={() => onNavigate('/privacy')} className="hover:underline font-medium">
            Privacy Policy
          </button>
          <span>·</span>
          <button type="button" onClick={() => onNavigate('/terms')} className="hover:underline font-medium">
            Terms
          </button>
        </div>
      )}
    </div>
  );
}
