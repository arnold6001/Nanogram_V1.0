import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  auth,
  fetchSyncedCounts,
  formatGoogleAuthError,
  isCloudAutoSyncEnabled,
  setCloudAutoSyncEnabled,
  signInWithGooglePopup,
  syncUserDataToFirestore,
  type CloudSyncSummary,
} from '../lib/firebase';
import { useAuth } from './AuthContext';

interface FirebaseContextValue {
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  syncing: boolean;
  syncSummary: CloudSyncSummary | null;
  syncError: string;
  autoSync: boolean;
  setAutoSync: (enabled: boolean) => void;
  connectGoogle: () => Promise<boolean>;
  disconnectGoogle: () => Promise<void>;
  syncNow: () => Promise<boolean>;
  refreshCounts: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function formatSyncError(err: unknown): string {
  if (!(err instanceof Error)) return 'Could not connect to Cloud Firestore.';
  if (err.message.startsWith('{')) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      return parsed.error || 'Firestore permission denied.';
    } catch {
      return 'Firestore permission denied.';
    }
  }
  return formatGoogleAuthError(err);
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncSummary, setSyncSummary] = useState<CloudSyncSummary | null>(null);
  const [syncError, setSyncError] = useState('');
  const [autoSync, setAutoSyncState] = useState<boolean>(() => isCloudAutoSyncEnabled());
  const autoSyncedKeyRef = useRef<string | null>(null);

  const setAutoSync = useCallback((enabled: boolean) => {
    setAutoSyncState(enabled);
    setCloudAutoSyncEnabled(enabled);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setFirebaseUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const refreshCounts = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid || !auth.currentUser?.emailVerified) return;
    try {
      const counts = await fetchSyncedCounts(uid);
      setSyncSummary({
        postsCount: counts.postsCount,
        chroniclesCount: counts.chroniclesCount,
        draftsCount: counts.draftsCount,
        bookmarksCount: counts.bookmarksCount,
        syncedAt: Date.now(),
      });
    } catch {
      // user may not have synced a profile yet; keep clean state
    }
  }, []);

  // Load existing synced counts when both Firebase Auth and Nanogram session are ready
  useEffect(() => {
    if (!authReady || !firebaseUser?.emailVerified) {
      setSyncSummary(null);
      return;
    }
    let cancelled = false;
    fetchSyncedCounts(firebaseUser.uid)
      .then((counts) => {
        if (!cancelled) {
          setSyncSummary({
            postsCount: counts.postsCount,
            chroniclesCount: counts.chroniclesCount,
            draftsCount: counts.draftsCount,
            bookmarksCount: counts.bookmarksCount,
            syncedAt: Date.now(),
          });
        }
      })
      .catch(() => {
        // user may not have synced a profile yet; keep clean state
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser?.uid, firebaseUser?.emailVerified]);

  // Automatically sync account data once per session when signed in & verified
  useEffect(() => {
    if (!authReady || !autoSync || !user || !firebaseUser?.emailVerified) return;
    const key = `${firebaseUser.uid}:${user.id}`;
    if (autoSyncedKeyRef.current === key) return;
    autoSyncedKeyRef.current = key;
    let cancelled = false;
    syncUserDataToFirestore(user)
      .then((result) => {
        if (!cancelled) setSyncSummary(result);
      })
      .catch(() => {
        // silently defer if offline or blocked
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, autoSync, user, firebaseUser?.uid, firebaseUser?.emailVerified]);

  const syncNow = useCallback(async (): Promise<boolean> => {
    if (!user) {
      setSyncError('Sign into Nanogram first to sync your account.');
      return false;
    }
    if (!auth.currentUser) {
      setSyncError('Connect your Google account first.');
      return false;
    }
    setSyncing(true);
    setSyncError('');
    try {
      const result = await syncUserDataToFirestore(user);
      setSyncSummary(result);
      return true;
    } catch (err) {
      setSyncError(formatSyncError(err));
      return false;
    } finally {
      setSyncing(false);
    }
  }, [user]);

  const connectGoogle = useCallback(async (): Promise<boolean> => {
    setSyncError('');
    try {
      await signInWithGooglePopup();
      if (user) {
        setSyncing(true);
        try {
          const result = await syncUserDataToFirestore(user);
          setSyncSummary(result);
        } finally {
          setSyncing(false);
        }
      }
      return true;
    } catch (err) {
      setSyncError(formatSyncError(err));
      return false;
    }
  }, [user]);

  const disconnectGoogle = useCallback(async () => {
    setSyncError('');
    try {
      await firebaseSignOut(auth);
      autoSyncedKeyRef.current = null;
      setSyncSummary(null);
    } catch (err) {
      setSyncError(formatSyncError(err));
    }
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        firebaseUser,
        authReady,
        syncing,
        syncSummary,
        syncError,
        autoSync,
        setAutoSync,
        connectGoogle,
        disconnectGoogle,
        syncNow,
        refreshCounts,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}

