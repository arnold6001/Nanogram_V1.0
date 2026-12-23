import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'firebase/analytics';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  signInAnonymously,
  signInWithPopup,
  signOut,
  type Auth,
  type UserCredential,
} from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { apiRequest } from './api';
import type { AuthUser, ChronicleGroup, PostItem } from '../types';

// ---- Unified Nanogram Firebase Project (nanogram-98a71) ----
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyCNpm0gA6WgEFTQABX29LUNAQFG8TooEsw',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'nanogram-98a71.firebaseapp.com',
  databaseURL:
    import.meta.env.VITE_FIREBASE_DATABASE_URL ||
    'https://nanogram-98a71-default-rtdb.firebaseio.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'nanogram-98a71',
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'nanogram-98a71.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '278477616831',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:278477616831:web:14617f0205a07a1b98b80a',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-SEDTGCJY94',
};

let app: FirebaseApp;
let database: Database;

export function getFirebaseApp(): FirebaseApp {
  app ??= getApps()[0] ?? initializeApp(firebaseConfig);
  return app;
}

const primaryApp = getFirebaseApp();

function createAuth(appInstance: FirebaseApp): Auth {
  if (typeof window === 'undefined') {
    return getAuth(appInstance);
  }
  try {
    return initializeAuth(appInstance, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(appInstance);
  }
}

export const auth: Auth = createAuth(primaryApp);
const firestoreDatabaseId = import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || '(default)';
export const db =
  firestoreDatabaseId === '(default)'
    ? getFirestore(primaryApp)
    : getFirestore(primaryApp, firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function getFirebaseAuth(): Auth {
  return auth;
}

export async function signInWithGooglePopup(): Promise<UserCredential> {
  // Always use popup resolver explicitly so storage-partitioned browsers never fall into redirect mode.
  if (auth.currentUser?.isAnonymous) {
    try {
      await signOut(auth);
    } catch {
      // Proceed even if clearing anonymous state fails.
    }
  }
  return signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
}

export function formatGoogleAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err || 'Google sign-in failed.');
  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return 'Google sign-in window was closed before finishing. Please try again.';
  }
  if (code === 'auth/cancelled-popup-request' || msg.includes('cancelled-popup-request')) {
    return 'A Google sign-in window is already open. Complete it or try again.';
  }
  if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
    return 'Your browser blocked the Google sign-in popup. Allow popups for this site or sign in with email/username below.';
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('auth/unauthorized-domain')) {
    return 'This domain needs to be added under Firebase Authentication → Authorized domains.';
  }
  if (
    code === 'auth/missing-initial-state' ||
    msg.toLowerCase().includes('missing initial state') ||
    msg.toLowerCase().includes('sessionstorage')
  ) {
    return 'Your browser blocked sign-in storage for the popup (common in private windows, strict tracking protection, or embedded previews). Open Nanogram in a normal Chrome/Safari tab with popups allowed, or sign in with email, username, or phone below.';
  }
  if (
    msg.includes('the client is offline') ||
    msg.includes('does not exist') ||
    msg.includes('NOT_FOUND')
  ) {
    return 'Cloud Firestore is not created yet for this Firebase project. Create the default database in Firebase Console and try again.';
  }
  return msg;
}

export function getFirebaseDatabase(): Database {
  database ??= getDatabase(primaryApp);
  return database;
}

if (typeof window !== 'undefined') {
  void isAnalyticsSupported()
    .then((supported) => {
      if (supported && firebaseConfig.measurementId) {
        getAnalytics(primaryApp);
      }
    })
    .catch(() => {
      // ignore blocked analytics in privacy browsers
    });
}

export async function ensureFirebaseSession(): Promise<string | null> {
  try {
    if (!auth.currentUser) {
      await signInAnonymously(auth);
    }
    return auth.currentUser?.uid ?? null;
  } catch {
    return null;
  }
}

export const FIREBASE_LIMITS = {
  id: 128,
  username: 30,
  displayName: 60,
  bio: 220,
  url: 500,
  email: 120,
  phoneNumber: 24,
  postCaption: 600,
  chronicleCaption: 200,
  audioTitle: 80,
  audioArtist: 60,
  snapshotLabel: 100,
} as const;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    const message = error instanceof Error ? error.message : String(error);
    if (
      code === 'unavailable' ||
      code === 'not-found' ||
      message.includes('the client is offline') ||
      message.includes('does not exist')
    ) {
      console.warn(
        `Cloud Firestore (${firebaseConfig.projectId}/${firestoreDatabaseId}) is not reachable yet. Enable Cloud Firestore in the Firebase Console and publish firestore.rules.`
      );
    }
  }
}
if (typeof window !== 'undefined') {
  void testConnection();
}

function clampString(value: string | null | undefined, maxLength: number): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

function safeFirestoreUrl(raw: string | null | undefined): string {
  const val = clampString(raw, FIREBASE_LIMITS.url);
  if (!val || val.includes('..')) return '';
  if (
    /^\/uploads\/[a-zA-Z0-9_\-./]+$/.test(val) ||
    /^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/.test(val) ||
    /^https?:\/\/.+$/.test(val)
  ) {
    return val;
  }
  return '';
}

function safeUsername(raw: string | null | undefined): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, FIREBASE_LIMITS.username);
  return cleaned.length >= 2 ? cleaned : 'user';
}

export interface CloudSyncSummary {
  postsCount: number;
  chroniclesCount: number;
  syncedAt: number;
}

export async function fetchSyncedCounts(uid: string): Promise<{ postsCount: number; chroniclesCount: number }> {
  const postsPath = `users/${uid}/posts`;
  const chroniclesPath = `users/${uid}/chronicles`;
  try {
    const [postsAgg, chroniclesAgg] = await Promise.all([
      getCountFromServer(query(collection(db, postsPath), where('ownerUid', '==', uid))),
      getCountFromServer(query(collection(db, chroniclesPath), where('ownerUid', '==', uid))),
    ]);
    return {
      postsCount: postsAgg.data().count,
      chroniclesCount: chroniclesAgg.data().count,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, postsPath);
  }
}

export async function syncUserDataToFirestore(user: AuthUser): Promise<CloudSyncSummary> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    throw new Error('Connect Google first to sync with Cloud Firestore.');
  }
  if (!firebaseUser.emailVerified) {
    throw new Error('Your Google email must be verified before syncing to Cloud Firestore.');
  }

  const uid = firebaseUser.uid;
  const profilePath = `users/${uid}`;
  const privatePath = `users/${uid}/private/contact`;

  try {
    const profileRef = doc(db, 'users', uid);
    const existingProfile = await getDoc(profileRef);
    const profileBase = {
      displayName: clampString(user.displayName, FIREBASE_LIMITS.displayName) || safeUsername(user.username),
      bio: clampString(user.bio, FIREBASE_LIMITS.bio),
      avatarUrl: safeFirestoreUrl(user.avatarUrl),
      themePreference: user.themePreference === 'light' ? 'light' : 'dark',
    };

    if (existingProfile.exists()) {
      await updateDoc(profileRef, {
        ...profileBase,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(profileRef, {
        ownerUid: uid,
        nanogramUserId: Math.max(1, Number(user.id) || 1),
        username: safeUsername(user.username),
        ...profileBase,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }

  try {
    const contactRef = doc(db, 'users', uid, 'private', 'contact');
    const existingContact = await getDoc(contactRef);
    const contactData = {
      email: clampString(user.email || firebaseUser.email, FIREBASE_LIMITS.email) || 'user@nanogram.local',
      phoneNumber: clampString(user.phoneNumber, FIREBASE_LIMITS.phoneNumber),
    };

    if (existingContact.exists()) {
      await updateDoc(contactRef, {
        ...contactData,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(contactRef, {
        ownerUid: uid,
        ...contactData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }

  let syncedPosts = 0;
  let syncedChronicles = 0;

  try {
    const profileRes = await apiRequest<{ posts: PostItem[]; insights: PostItem[] }>(
      `/api/users/${encodeURIComponent(user.username)}`
    );
    const items = [...(profileRes.posts || []).slice(0, 25), ...(profileRes.insights || []).slice(0, 25)];

    for (const item of items) {
      const safeMediaUrl = safeFirestoreUrl(item.mediaUrl);
      if (!safeMediaUrl) continue;
      const docId = `p_${item.id}`;
      const postPath = `users/${uid}/posts/${docId}`;
      const postRef = doc(db, 'users', uid, 'posts', docId);
      try {
        const snap = await getDoc(postRef);
        const mutableFields = {
          caption: clampString(item.caption, FIREBASE_LIMITS.postCaption),
          likesCount: Math.max(0, Math.floor(Number(item.likesCount) || 0)),
          commentsCount: Math.max(0, Math.floor(Number(item.commentsCount) || 0)),
          sharesCount: Math.max(0, Math.floor(Number(item.sharesCount) || 0)),
        };
        if (snap.exists()) {
          await updateDoc(postRef, {
            ...mutableFields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(postRef, {
            ownerUid: uid,
            nanogramPostId: Math.max(1, Number(item.id) || 1),
            postType: item.postType === 'insight' ? 'insight' : 'post',
            ...mutableFields,
            mediaUrl: safeMediaUrl,
            mediaKind: item.mediaKind === 'video' ? 'video' : 'image',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        syncedPosts += 1;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, postPath);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('{')) throw err;
  }

  try {
    const chronRes = await apiRequest<{ groups: ChronicleGroup[] }>('/api/chronicles');
    const myGroup = (chronRes.groups || []).find((g) => g.user.id === user.id);
    const items = (myGroup?.items || []).slice(0, 20);

    for (const item of items) {
      const safeMediaUrl = safeFirestoreUrl(item.mediaUrl);
      if (!safeMediaUrl) continue;
      const docId = `c_${item.id}`;
      const chronPath = `users/${uid}/chronicles/${docId}`;
      const chronRef = doc(db, 'users', uid, 'chronicles', docId);
      try {
        const snap = await getDoc(chronRef);
        const mutableFields = {
          caption: clampString(item.caption, FIREBASE_LIMITS.chronicleCaption),
          audioTitle: clampString(item.audioTitle, FIREBASE_LIMITS.audioTitle),
          audioArtist: clampString(item.audioArtist, FIREBASE_LIMITS.audioArtist),
          reactionsCount: Math.max(0, Math.floor(Number(item.reactionsCount) || 0)),
          commentsCount: Math.max(0, Math.floor(Number(item.commentsCount) || 0)),
        };
        if (snap.exists()) {
          await updateDoc(chronRef, {
            ...mutableFields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(chronRef, {
            ownerUid: uid,
            nanogramChronicleId: Math.max(1, Number(item.id) || 1),
            ...mutableFields,
            mediaUrl: safeMediaUrl,
            mediaKind: item.mediaKind === 'video' ? 'video' : 'image',
            audioUrl: safeFirestoreUrl(item.audioUrl),
            expiresAtMs: Math.max(0, Math.floor(Number(item.expiresAt) || 0)),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        syncedChronicles += 1;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, chronPath);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('{')) throw err;
  }

  return {
    postsCount: syncedPosts,
    chroniclesCount: syncedChronicles,
    syncedAt: Date.now(),
  };
}

export interface CloudSnapshotRecord {
  id: string;
  label: string;
  usersCount: number;
  postsCount: number;
  chroniclesCount: number;
  messagesCount: number;
  createdAtMs: number;
}

export async function saveAdminSnapshotToFirestore(stats: {
  label: string;
  usersCount: number;
  postsCount: number;
  chroniclesCount: number;
  messagesCount: number;
}): Promise<CloudSnapshotRecord> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser || !firebaseUser.emailVerified) {
    throw new Error('Sign in with your verified owner Google account first.');
  }

  const snapshotId = `snap_${Date.now()}`;
  const snapshotPath = `sync_snapshots/${snapshotId}`;
  const label = clampString(stats.label, FIREBASE_LIMITS.snapshotLabel) || 'Manual cloud snapshot';

  try {
    await setDoc(doc(db, 'sync_snapshots', snapshotId), {
      ownerUid: firebaseUser.uid,
      label,
      usersCount: Math.max(0, Math.floor(stats.usersCount)),
      postsCount: Math.max(0, Math.floor(stats.postsCount)),
      chroniclesCount: Math.max(0, Math.floor(stats.chroniclesCount)),
      messagesCount: Math.max(0, Math.floor(stats.messagesCount)),
      createdAt: serverTimestamp(),
    });
    return {
      id: snapshotId,
      label,
      usersCount: Math.max(0, Math.floor(stats.usersCount)),
      postsCount: Math.max(0, Math.floor(stats.postsCount)),
      chroniclesCount: Math.max(0, Math.floor(stats.chroniclesCount)),
      messagesCount: Math.max(0, Math.floor(stats.messagesCount)),
      createdAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, snapshotPath);
  }
}

export async function listAdminSnapshotsFromFirestore(): Promise<CloudSnapshotRecord[]> {
  const path = 'sync_snapshots';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(15));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
      return {
        id: d.id,
        label: String(data.label || 'Snapshot'),
        usersCount: Number(data.usersCount) || 0,
        postsCount: Number(data.postsCount) || 0,
        chroniclesCount: Number(data.chroniclesCount) || 0,
        messagesCount: Number(data.messagesCount) || 0,
        createdAtMs: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
