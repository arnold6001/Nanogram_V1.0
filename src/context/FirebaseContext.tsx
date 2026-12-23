import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  auth,
  fetchSyncedCounts,
  googleProvider,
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
  connectGoogle: () => Promise<boolean>;
  disconnectGoogle: () => Promise<void>;
  syncNow: () => Promise<boolean>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function formatSyncError(err: unknown): string {
  if (!(err instanceof Error)) return 'Could not connect to Cloud Firestore.';
  if (err.message.includes('popup-closed-by-user')) return 'Google sign-in popup was closed.';
  if (err.message.includes('auth/unauthorized-domain')) {
    return 'This domain is not yet authorized in Firebase Authentication.';
  }
  if (
    err.message.includes('the client is offline') ||
    err.message.includes('does not exist') ||
    err.message.includes('NOT_FOUND')
  ) {
    return 'Cloud Firestore is not created yet for this Firebase project. Create the default database in Firebase Console and try again.';
  }
  if (err.message.startsWith('{')) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      return parsed.error || 'Firestore permission denied.';
    } catch {
      return 'Firestore permission denied.';
    }
  }
  return err.message;
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncSummary, setSyncSummary] = useState<CloudSyncSummary | null>(null);
  const [syncError, setSyncError] = useState('');

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setFirebaseUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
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
      await signInWithPopup(auth, googleProvider);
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
        connectGoogle,
        disconnectGoogle,
        syncNow,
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
