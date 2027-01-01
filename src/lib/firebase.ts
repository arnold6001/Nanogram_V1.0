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
  signInWithCredential,
  signInWithPopup,
  type Auth,
  type UserCredential,
} from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import appletFirebaseConfig from '../../firebase-applet-config.json';
import { apiRequest } from './api';
import type { AuthUser, ChronicleGroup, PostItem } from '../types';

// ---- Provisioned AI Studio Firebase Project & Named Firestore DB ----
// Always read directly from firebase-applet-config.json so stale environment
// variables from older projects cannot override the provisioned AI Studio DB.
export const firebaseConfig = {
  apiKey: appletFirebaseConfig.apiKey,
  authDomain: appletFirebaseConfig.authDomain,
  projectId: appletFirebaseConfig.projectId,
  storageBucket: appletFirebaseConfig.storageBucket,
  messagingSenderId: appletFirebaseConfig.messagingSenderId,
  appId: appletFirebaseConfig.appId,
  measurementId: appletFirebaseConfig.measurementId || '',
  databaseURL: '',
};

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID =
  appletFirebaseConfig.firestoreDatabaseId || '(default)';
export const GOOGLE_OAUTH_CLIENT_ID =
  (appletFirebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';

let app: FirebaseApp;
let database: Database | null = null;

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

function createFirestoreDb(appInstance: FirebaseApp): Firestore {
  const targetDb = FIRESTORE_DATABASE_ID === '(default)' ? undefined : FIRESTORE_DATABASE_ID;
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        appInstance,
        {
          experimentalAutoDetectLongPolling: true,
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        targetDb
      );
    } catch {
      try {
        return initializeFirestore(
          appInstance,
          {
            experimentalAutoDetectLongPolling: true,
          },
          targetDb
        );
      } catch {
        // Fallback when IndexedDB is unavailable or already initialized
      }
    }
  }
  return targetDb ? getFirestore(appInstance, targetDb) : getFirestore(appInstance);
}

export const db: Firestore = createFirestoreDb(primaryApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('email');
googleProvider.addScope('profile');
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function getFirebaseAuth(): Auth {
  return auth;
}

export function isEmbeddedWebViewBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /median|gonative|;\s*wv\)/i.test(navigator.userAgent || '');
}

export function isMissingInitialStateError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  return (
    code === 'auth/missing-initial-state' ||
    code === 'auth/popup-blocked' ||
    lower.includes('missing initial state') ||
    lower.includes('sessionstorage')
  );
}

export async function syncFirebaseGoogleCredential(googleIdToken: string): Promise<void> {
  try {
    const credential = GoogleAuthProvider.credential(googleIdToken);
    await signInWithCredential(auth, credential);
  } catch {
    // Non-blocking: Nanogram backend session already verified the Google ID token directly
  }
}

export function signInWithGooglePopup(): Promise<UserCredential> {
  // Call signInWithPopup synchronously inside the click handler (no await before it)
  // so mobile/strict browsers preserve window.opener and popup gesture permission.
  return signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
}

export function formatGoogleAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err || 'Google sign-in failed.');
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isEmbeddedWebView = /median|gonative|;\s*wv\)/i.test(ua);

  if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
    return `Google Sign-In is not enabled yet in Firebase Console. Open project "${FIREBASE_PROJECT_ID}" → Authentication → Sign-in method → enable Google.`;
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this email using a different sign-in method. Sign in with your email and password below.';
  }
  if (
    msg.toLowerCase().includes('disallowed_useragent') ||
    (isEmbeddedWebView && (code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user'))
  ) {
    return 'Google blocks popup sign-in inside embedded Android WebView apps (like Median). Sign in with your email, username, or phone below — or open Nanogram in Chrome.';
  }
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
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized yet for Google Sign-In. Add it in Firebase Console → project "${FIREBASE_PROJECT_ID}" → Authentication → Settings → Authorized domains.`;
  }
  if (
    code === 'auth/missing-initial-state' ||
    msg.toLowerCase().includes('missing initial state') ||
    msg.toLowerCase().includes('sessionstorage')
  ) {
    return 'Your browser blocked sign-in storage for the popup (common in private windows, strict tracking protection, or embedded previews). Open Nanogram in a normal Chrome/Safari tab with popups allowed, or sign in with email, username, or phone below.';
  }
  if (code === 'auth/network-request-failed' || msg.includes('auth/network-request-failed')) {
    return 'Google sign-in could not connect from this browser window (often blocked by ad blockers, strict privacy settings, or embedded preview frames). Please sign in directly using your email, username, or phone number below.';
  }
  if (
    msg.includes('the client is offline') ||
    msg.includes('does not exist') ||
    msg.includes('NOT_FOUND')
  ) {
    return `Cloud Firestore database (${FIRESTORE_DATABASE_ID}) is not reachable right now. Your data is safely stored on Nanogram's database.`;
  }
  return msg;
}

export function getFirebaseDatabase(): Database | null {
  if (!firebaseConfig.databaseURL) return null;
  database ??= getDatabase(primaryApp, firebaseConfig.databaseURL);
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
  noteMood: 12,
  noteText: 60,
  noteLyrics: 1200,
  noteLocation: 60,
  noteSticker: 24,
  draftCaption: 600,
  collectionName: 40,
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

export async function checkFirestoreHealth(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = performance.now();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      latencyMs: 0,
      message: 'You are currently offline. Nanogram will continue working normally using its built-in database.',
    };
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `Connected to ${FIREBASE_PROJECT_ID} (${FIRESTORE_DATABASE_ID}).`,
    };
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    const message = error instanceof Error ? error.message : String(error);
    // permission-denied means the Firestore server responded cleanly under default-deny rules
    if (code === 'permission-denied' || message.toLowerCase().includes('permission')) {
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `Connected to ${FIREBASE_PROJECT_ID} (${FIRESTORE_DATABASE_ID}).`,
      };
    }
    if (
      code === 'unavailable' ||
      message.toLowerCase().includes('offline') ||
      message.toLowerCase().includes('could not reach')
    ) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        message: `Cloud Firestore (${FIRESTORE_DATABASE_ID}) is temporarily unreachable on this network. Nanogram continues working normally on its built-in database.`,
      };
    }
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: `Unable to reach Cloud Firestore (${FIRESTORE_DATABASE_ID}): ${message}`,
    };
  }
}

async function testConnection() {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    // Only probe Firestore on startup when the user has actively connected verified Google Cloud Sync
    if (!auth.currentUser?.emailVerified) {
      return;
    }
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
        `Cloud Firestore (${FIREBASE_PROJECT_ID}/${FIRESTORE_DATABASE_ID}) is temporarily unreachable. Nanogram continues running normally on its built-in database.`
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

function requireVerifiedFirebaseUser() {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    throw new Error('Connect Google first to use Cloud Firestore.');
  }
  if (!firebaseUser.emailVerified) {
    throw new Error('Your Google email must be verified before writing to Cloud Firestore.');
  }
  return firebaseUser;
}

async function ensureUserProfileDoc(user: AuthUser): Promise<string> {
  const firebaseUser = requireVerifiedFirebaseUser();
  const uid = firebaseUser.uid;
  const profilePath = `users/${uid}`;
  const profileRef = doc(db, 'users', uid);

  try {
    const existingProfile = await getDoc(profileRef);
    const profileBase = {
      displayName: clampString(user.displayName, FIREBASE_LIMITS.displayName) || safeUsername(user.username),
      bio: clampString(user.bio, FIREBASE_LIMITS.bio),
      avatarUrl: safeFirestoreUrl(user.avatarUrl),
      themePreference: user.themePreference === 'light' ? 'light' : 'dark',
    };
    if (!existingProfile.exists()) {
      await setDoc(profileRef, {
        ownerUid: uid,
        nanogramUserId: Math.max(1, Number(user.id) || 1),
        username: safeUsername(user.username),
        ...profileBase,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(profileRef, {
        ...profileBase,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
  return uid;
}

export interface CloudSyncSummary {
  postsCount: number;
  chroniclesCount: number;
  draftsCount: number;
  bookmarksCount: number;
  syncedAt: number;
}

export async function fetchSyncedCounts(uid: string): Promise<{
  postsCount: number;
  chroniclesCount: number;
  draftsCount: number;
  bookmarksCount: number;
}> {
  const postsPath = `users/${uid}/posts`;
  const chroniclesPath = `users/${uid}/chronicles`;
  const draftsPath = `users/${uid}/drafts`;
  const bookmarksPath = `users/${uid}/bookmarks`;
  try {
    const [postsAgg, chroniclesAgg, draftsAgg, bookmarksAgg] = await Promise.all([
      getCountFromServer(query(collection(db, postsPath), where('ownerUid', '==', uid))),
      getCountFromServer(query(collection(db, chroniclesPath), where('ownerUid', '==', uid))),
      getCountFromServer(query(collection(db, draftsPath), where('ownerUid', '==', uid))),
      getCountFromServer(query(collection(db, bookmarksPath), where('ownerUid', '==', uid))),
    ]);
    return {
      postsCount: postsAgg.data().count,
      chroniclesCount: chroniclesAgg.data().count,
      draftsCount: draftsAgg.data().count,
      bookmarksCount: bookmarksAgg.data().count,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, postsPath);
  }
}

export async function syncUserDataToFirestore(user: AuthUser): Promise<CloudSyncSummary> {
  const firebaseUser = requireVerifiedFirebaseUser();
  const uid = await ensureUserProfileDoc(user);
  const privatePath = `users/${uid}/private/contact`;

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
  let syncedBookmarks = 0;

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

  try {
    const savedRes = await apiRequest<{ posts: PostItem[] }>('/api/saved-posts');
    const savedItems = (savedRes.posts || []).slice(0, 30);
    for (const item of savedItems) {
      const docId = `bm_${item.id}`;
      const bmPath = `users/${uid}/bookmarks/${docId}`;
      const bmRef = doc(db, 'users', uid, 'bookmarks', docId);
      try {
        const snap = await getDoc(bmRef);
        if (!snap.exists()) {
          await setDoc(bmRef, {
            ownerUid: uid,
            nanogramPostId: Math.max(1, Number(item.id) || 1),
            collectionName: 'Saved',
            caption: clampString(item.caption, FIREBASE_LIMITS.postCaption),
            mediaUrl: safeFirestoreUrl(item.mediaUrl),
            mediaKind: item.mediaKind === 'video' ? 'video' : 'image',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        syncedBookmarks += 1;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, bmPath);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('{')) throw err;
  }

  let draftsCount = 0;
  try {
    const draftsAgg = await getCountFromServer(
      query(collection(db, `users/${uid}/drafts`), where('ownerUid', '==', uid))
    );
    draftsCount = draftsAgg.data().count;
  } catch {
    draftsCount = 0;
  }

  return {
    postsCount: syncedPosts,
    chroniclesCount: syncedChronicles,
    draftsCount,
    bookmarksCount: syncedBookmarks,
    syncedAt: Date.now(),
  };
}

// ---- 24-Hour Status Notes (Cloud Firestore) ----
export type NoteTheme = 'obsidian' | 'magenta' | 'ocean' | 'sunset' | 'emerald';

const ALLOWED_NOTE_THEMES: ReadonlySet<string> = new Set([
  'obsidian',
  'magenta',
  'ocean',
  'sunset',
  'emerald',
]);

function safeNoteTheme(raw: unknown): NoteTheme {
  const val = typeof raw === 'string' ? raw : '';
  return ALLOWED_NOTE_THEMES.has(val) ? (val as NoteTheme) : 'obsidian';
}

export type NoteAudience = 'friends' | 'close_friends';
export type NoteStyle = 'bubble' | 'glow' | 'neon';

function safeNoteAudience(raw: unknown): NoteAudience {
  return raw === 'close_friends' ? 'close_friends' : 'friends';
}

function safeNoteStyle(raw: unknown): NoteStyle {
  return raw === 'glow' || raw === 'neon' ? raw : 'bubble';
}

function safeStickerId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, FIREBASE_LIMITS.noteSticker);
}

export interface CloudStatusNote {
  id: string;
  ownerUid: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  mood: string;
  text: string;
  songTitle: string;
  songArtist: string;
  songUrl: string;
  songCoverUrl: string;
  songLyrics: string;
  noteTheme: NoteTheme;
  location: string;
  stickerId: string;
  audience: NoteAudience;
  noteStyle: NoteStyle;
  expiresAtMs: number;
  updatedAtMs: number;
}

export function listenToStatusNotes(
  onNotes: (notes: CloudStatusNote[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    onNotes([]);
    return () => {};
  }
  const path = 'status_notes';
  const now = Date.now();
  const q = query(
    collection(db, path),
    where('expiresAtMs', '>', now),
    orderBy('expiresAtMs', 'desc'),
    limit(30)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const currentNow = Date.now();
      const notes = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerUid: String(data.ownerUid || d.id),
            username: String(data.username || 'member'),
            displayName: String(data.displayName || 'Member'),
            avatarUrl: String(data.avatarUrl || ''),
            mood: String(data.mood || ''),
            text: String(data.text || ''),
            songTitle: String(data.songTitle || ''),
            songArtist: String(data.songArtist || ''),
            songUrl: safeFirestoreUrl(data.songUrl),
            songCoverUrl: safeFirestoreUrl(data.songCoverUrl),
            songLyrics: String(data.songLyrics || ''),
            noteTheme: safeNoteTheme(data.noteTheme),
            location: String(data.location || ''),
            stickerId: safeStickerId(data.stickerId),
            audience: safeNoteAudience(data.audience),
            noteStyle: safeNoteStyle(data.noteStyle),
            expiresAtMs: Number(data.expiresAtMs) || 0,
            updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now(),
          };
        })
        .filter((n) => n.expiresAtMs > currentNow);
      onNotes(notes);
    },
    (error) => {
      const code = (error as { code?: string })?.code || '';
      const msg = error instanceof Error ? error.message : String(error);
      onError?.(msg);
      if (code === 'permission-denied') {
        console.warn('Firestore status_notes access denied; check published firestore.rules and verified Google sign-in.');
      } else {
        console.warn('Firestore status_notes listener paused:', msg);
      }
    }
  );
}

export async function saveMyStatusNote(
  user: AuthUser,
  input: {
    mood: string;
    text: string;
    songTitle?: string;
    songArtist?: string;
    songUrl?: string;
    songCoverUrl?: string;
    songLyrics?: string;
    noteTheme?: NoteTheme;
    location?: string;
    stickerId?: string;
    audience?: NoteAudience;
    noteStyle?: NoteStyle;
  }
): Promise<CloudStatusNote> {
  const firebaseUser = requireVerifiedFirebaseUser();
  const uid = firebaseUser.uid;
  const notePath = `status_notes/${uid}`;
  const noteRef = doc(db, 'status_notes', uid);
  const rawText = clampString(input.text, FIREBASE_LIMITS.noteText);
  const songTitle = clampString(input.songTitle || '', FIREBASE_LIMITS.audioTitle);
  const songArtist = clampString(input.songArtist || '', FIREBASE_LIMITS.audioArtist);
  const songUrl = safeFirestoreUrl(input.songUrl);
  const songCoverUrl = safeFirestoreUrl(input.songCoverUrl);
  const songLyrics = clampString(input.songLyrics || '', FIREBASE_LIMITS.noteLyrics);
  const noteTheme = safeNoteTheme(input.noteTheme);
  const location = clampString(input.location || '', FIREBASE_LIMITS.noteLocation);
  const stickerId = safeStickerId(input.stickerId);
  const audience = safeNoteAudience(input.audience);
  const noteStyle = safeNoteStyle(input.noteStyle);
  const text = rawText || clampString(songTitle, FIREBASE_LIMITS.noteText) || (stickerId ? 'Feeling the vibe' : '');
  if (!text) {
    throw new Error('Write a short note, add a song, or pick a sticker before sharing.');
  }
  const mood = clampString(input.mood, FIREBASE_LIMITS.noteMood);
  const expiresAtMs = Date.now() + 24 * 60 * 60 * 1000;
  const displayName = clampString(user.displayName, FIREBASE_LIMITS.displayName) || safeUsername(user.username);
  const avatarUrl = safeFirestoreUrl(user.avatarUrl);
  const username = safeUsername(user.username);

  try {
    const existing = await getDoc(noteRef);
    const mutableFields = {
      displayName,
      avatarUrl,
      mood,
      text,
      songTitle,
      songArtist,
      songUrl,
      songCoverUrl,
      songLyrics,
      noteTheme,
      location,
      stickerId,
      audience,
      noteStyle,
      expiresAtMs,
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(noteRef, mutableFields);
    } else {
      await setDoc(noteRef, {
        ownerUid: uid,
        username,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
    return {
      id: uid,
      ownerUid: uid,
      username,
      displayName,
      avatarUrl,
      mood,
      text,
      songTitle,
      songArtist,
      songUrl,
      songCoverUrl,
      songLyrics,
      noteTheme,
      location,
      stickerId,
      audience,
      noteStyle,
      expiresAtMs,
      updatedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, notePath);
  }
}

export async function deleteMyStatusNote(): Promise<void> {
  const firebaseUser = requireVerifiedFirebaseUser();
  const uid = firebaseUser.uid;
  const notePath = `status_notes/${uid}`;
  try {
    await deleteDoc(doc(db, 'status_notes', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, notePath);
  }
}

// ---- Cross-Device Cloud Drafts ----
export interface CloudDraftRecord {
  id: string;
  mode: 'post' | 'insight' | 'chronicle';
  caption: string;
  audience: 'public' | 'close_friends';
  updatedAtMs: number;
}

export async function listCloudDrafts(uid: string): Promise<CloudDraftRecord[]> {
  const path = `users/${uid}/drafts`;
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        mode:
          data.mode === 'insight' || data.mode === 'chronicle' ? data.mode : 'post',
        caption: String(data.caption || ''),
        audience: data.audience === 'close_friends' ? 'close_friends' : 'public',
        updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudDraft(
  user: AuthUser,
  input: {
    id?: string;
    mode: 'post' | 'insight' | 'chronicle';
    caption: string;
    audience?: 'public' | 'close_friends';
  }
): Promise<CloudDraftRecord> {
  const uid = await ensureUserProfileDoc(user);
  const draftId = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : `dr_${Date.now()}`;
  const draftPath = `users/${uid}/drafts/${draftId}`;
  const draftRef = doc(db, 'users', uid, 'drafts', draftId);
  const caption = clampString(input.caption, FIREBASE_LIMITS.draftCaption);
  const audience = input.audience === 'close_friends' ? 'close_friends' : 'public';

  try {
    const snap = await getDoc(draftRef);
    if (snap.exists()) {
      await updateDoc(draftRef, {
        mode: input.mode,
        caption,
        audience,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(draftRef, {
        ownerUid: uid,
        mode: input.mode,
        caption,
        audience,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id: draftId,
      mode: input.mode,
      caption,
      audience,
      updatedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, draftPath);
  }
}

export async function deleteCloudDraft(draftId: string): Promise<void> {
  const firebaseUser = requireVerifiedFirebaseUser();
  const uid = firebaseUser.uid;
  const draftPath = `users/${uid}/drafts/${draftId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'drafts', draftId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, draftPath);
  }
}

// ---- Cloud Collections / Bookmarks ----
export interface CloudBookmarkRecord {
  id: string;
  nanogramPostId: number;
  collectionName: string;
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  updatedAtMs: number;
}

export async function listCloudBookmarks(uid: string): Promise<CloudBookmarkRecord[]> {
  const path = `users/${uid}/bookmarks`;
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        nanogramPostId: Number(data.nanogramPostId) || 0,
        collectionName: String(data.collectionName || 'Saved'),
        caption: String(data.caption || ''),
        mediaUrl: String(data.mediaUrl || ''),
        mediaKind: data.mediaKind === 'video' ? 'video' : 'image',
        updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudBookmark(
  user: AuthUser,
  post: PostItem,
  collectionName: string
): Promise<CloudBookmarkRecord> {
  const uid = await ensureUserProfileDoc(user);
  const docId = `bm_${post.id}`;
  const bmPath = `users/${uid}/bookmarks/${docId}`;
  const bmRef = doc(db, 'users', uid, 'bookmarks', docId);
  const safeCollection = clampString(collectionName, FIREBASE_LIMITS.collectionName) || 'Saved';
  const safeCaption = clampString(post.caption, FIREBASE_LIMITS.postCaption);
  const safeMediaUrl = safeFirestoreUrl(post.mediaUrl);

  try {
    const snap = await getDoc(bmRef);
    if (snap.exists()) {
      await updateDoc(bmRef, {
        collectionName: safeCollection,
        caption: safeCaption,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(bmRef, {
        ownerUid: uid,
        nanogramPostId: Math.max(1, Number(post.id) || 1),
        collectionName: safeCollection,
        caption: safeCaption,
        mediaUrl: safeMediaUrl,
        mediaKind: post.mediaKind === 'video' ? 'video' : 'image',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id: docId,
      nanogramPostId: post.id,
      collectionName: safeCollection,
      caption: safeCaption,
      mediaUrl: safeMediaUrl,
      mediaKind: post.mediaKind === 'video' ? 'video' : 'image',
      updatedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, bmPath);
  }
}

export async function deleteCloudBookmark(postId: number): Promise<void> {
  const firebaseUser = requireVerifiedFirebaseUser();
  const uid = firebaseUser.uid;
  const docId = `bm_${postId}`;
  const bmPath = `users/${uid}/bookmarks/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bookmarks', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, bmPath);
  }
}

// ---- Admin Snapshots ----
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
  const firebaseUser = requireVerifiedFirebaseUser();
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

// ---- Cloud Auto-Sync Preference ----
const AUTO_SYNC_KEY = 'nanogram.firebase.autoSync';

export function isCloudAutoSyncEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_SYNC_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function setCloudAutoSyncEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_SYNC_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage quota/privacy errors
  }
}

// ---- Real-time Post & Chronicle Mirroring ----
export async function updateSyncedPostInFirestore(
  postId: number,
  patch: {
    caption?: string;
    likesCount?: number;
    commentsCount?: number;
    sharesCount?: number;
  }
): Promise<void> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser?.emailVerified) return;
  const uid = firebaseUser.uid;
  const docId = `p_${postId}`;
  const postPath = `users/${uid}/posts/${docId}`;
  const postRef = doc(db, 'users', uid, 'posts', docId);
  try {
    const snap = await getDoc(postRef);
    if (!snap.exists()) return;
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.caption !== undefined) {
      updatePayload.caption = clampString(patch.caption, FIREBASE_LIMITS.postCaption);
    }
    if (patch.likesCount !== undefined) {
      updatePayload.likesCount = Math.max(0, Math.floor(Number(patch.likesCount) || 0));
    }
    if (patch.commentsCount !== undefined) {
      updatePayload.commentsCount = Math.max(0, Math.floor(Number(patch.commentsCount) || 0));
    }
    if (patch.sharesCount !== undefined) {
      updatePayload.sharesCount = Math.max(0, Math.floor(Number(patch.sharesCount) || 0));
    }
    await updateDoc(postRef, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, postPath);
  }
}

export async function deleteSyncedPostFromFirestore(postId: number): Promise<void> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser?.emailVerified) return;
  const uid = firebaseUser.uid;
  const docId = `p_${postId}`;
  const postPath = `users/${uid}/posts/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'posts', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, postPath);
  }
}

export async function deleteSyncedChronicleFromFirestore(chronicleId: number): Promise<void> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser?.emailVerified) return;
  const uid = firebaseUser.uid;
  const docId = `c_${chronicleId}`;
  const chronPath = `users/${uid}/chronicles/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'chronicles', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, chronPath);
  }
}

// ---- Cloud Backup Export (JSON) ----
export interface CloudBackupPayload {
  exportedAt: string;
  projectId: string;
  databaseId: string;
  profile: Record<string, unknown> | null;
  posts: Record<string, unknown>[];
  chronicles: Record<string, unknown>[];
  drafts: Record<string, unknown>[];
  bookmarks: Record<string, unknown>[];
}

function serializeDocData(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
      out[key] = new Date((value as { toMillis: () => number }).toMillis()).toISOString();
    } else {
      out[key] = value;
    }
  }
  return out;
}

export async function exportCloudBackupFromFirestore(uid: string): Promise<CloudBackupPayload> {
  requireVerifiedFirebaseUser();
  const profilePath = `users/${uid}`;
  const postsPath = `users/${uid}/posts`;
  const chroniclesPath = `users/${uid}/chronicles`;
  const draftsPath = `users/${uid}/drafts`;
  const bookmarksPath = `users/${uid}/bookmarks`;

  try {
    const [profileSnap, postsSnap, chroniclesSnap, draftsSnap, bookmarksSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDocs(query(collection(db, postsPath), where('ownerUid', '==', uid), limit(50))),
      getDocs(query(collection(db, chroniclesPath), where('ownerUid', '==', uid), limit(50))),
      getDocs(query(collection(db, draftsPath), where('ownerUid', '==', uid), limit(50))),
      getDocs(query(collection(db, bookmarksPath), where('ownerUid', '==', uid), limit(50))),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      projectId: FIREBASE_PROJECT_ID,
      databaseId: FIRESTORE_DATABASE_ID,
      profile: profileSnap.exists() ? serializeDocData(profileSnap.data()) : null,
      posts: postsSnap.docs.map((d) => ({ id: d.id, ...serializeDocData(d.data()) })),
      chronicles: chroniclesSnap.docs.map((d) => ({ id: d.id, ...serializeDocData(d.data()) })),
      drafts: draftsSnap.docs.map((d) => ({ id: d.id, ...serializeDocData(d.data()) })),
      bookmarks: bookmarksSnap.docs.map((d) => ({ id: d.id, ...serializeDocData(d.data()) })),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, profilePath);
  }
}

