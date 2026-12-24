import { useEffect, useState } from 'react';
import { CloudUpload, WifiOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFirebase } from '../context/FirebaseContext';
import { saveCloudDraft } from '../lib/firebase';
import {
  getOfflineDrafts,
  removeOfflineDraft,
  subscribeOfflineQueue,
} from '../lib/offlineCache';

export function OfflineIndicator() {
  const { user } = useAuth();
  const { firebaseUser, refreshCounts } = useFirebase();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedCount, setQueuedCount] = useState(() => getOfflineDrafts().length);
  const [flushing, setFlushing] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const unsubscribeQueue = subscribeOfflineQueue(() => {
      setQueuedCount(getOfflineDrafts().length);
    });
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      unsubscribeQueue();
    };
  }, []);

  const syncOfflineDrafts = async () => {
    if (!isOnline || !user || !firebaseUser?.emailVerified || flushing) return;
    const pending = getOfflineDrafts();
    if (pending.length === 0) return;
    setFlushing(true);
    try {
      for (const item of pending) {
        await saveCloudDraft(user, { mode: item.mode, caption: item.caption });
        removeOfflineDraft(item.id);
      }
      void refreshCounts();
    } catch {
      // leave unsynced items safely in local queue
    } finally {
      setFlushing(false);
    }
  };

  if (isOnline && queuedCount === 0) return null;

  return (
    <div
      className="fixed bottom-[86px] lg:bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2 rounded-full text-xs font-semibold text-white shadow-lg max-w-[92vw]"
      style={{ backgroundColor: isOnline ? 'var(--ng-brand-blue)' : 'var(--ng-warn)' }}
    >
      {isOnline ? (
        <>
          <CloudUpload className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {queuedCount} offline draft{queuedCount === 1 ? '' : 's'} ready to sync
          </span>
          {firebaseUser?.emailVerified && (
            <button
              type="button"
              disabled={flushing}
              onClick={() => void syncOfflineDrafts()}
              className="px-2.5 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[11px] font-bold shrink-0"
            >
              {flushing ? 'Syncing...' : 'Sync now'}
            </button>
          )}
        </>
      ) : (
        <>
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            Offline / Zero-Data mode — cached feed active
            {queuedCount > 0 ? ` · ${queuedCount} draft${queuedCount === 1 ? '' : 's'} saved` : ''}
          </span>
        </>
      )}
    </div>
  );
}
