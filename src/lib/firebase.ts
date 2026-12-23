import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyBpIl0atAzorxOh4MH9M537RypkKADevcw',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'gen-lang-client-0611580286.firebaseapp.com',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || 'https://gen-lang-client-0611580286-default-rtdb.firebaseio.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0611580286',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'gen-lang-client-0611580286.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '676924520955',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:676924520955:web:1fa48261c5dc6292bef35e',
};

let app: FirebaseApp;
let auth: Auth;
let database: Database;
let storage: FirebaseStorage;

export function getFirebaseApp(): FirebaseApp {
  app ??= getApps()[0] ?? initializeApp(firebaseConfig);
  return app;
}

export function getFirebaseAuth(): Auth {
  auth ??= getAuth(getFirebaseApp());
  return auth;
}

export function getFirebaseDatabase(): Database {
  database ??= getDatabase(getFirebaseApp());
  return database;
}

export function getFirebaseStorage(): FirebaseStorage {
  storage ??= getStorage(getFirebaseApp());
  return storage;
}

export async function ensureFirebaseSession(): Promise<string | null> {
  try {
    const firebaseAuth = getFirebaseAuth();
    if (!firebaseAuth.currentUser) {
      await signInAnonymously(firebaseAuth);
    }
    return firebaseAuth.currentUser?.uid ?? null;
  } catch {
    return null;
  }
}
