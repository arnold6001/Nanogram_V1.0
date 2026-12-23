import {
  get,
  onValue,
  ref,
  remove,
  set,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/database';
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import { ensureFirebaseSession, getFirebaseDatabase, getFirebaseStorage } from './firebase';
import { apiRequest } from './api';

export interface FirebaseStoryOverlay {
  id: string;
  type: 'text' | 'mention' | 'poll';
  text: string;
  x: number;
  y: number;
  scale: number;
  color?: string;
  background?: string;
  options?: string[];
}

export interface FirebaseStory {
  id: string;
  userId: number;
  username: string;
  userAvatar: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  captionOverlay: string;
  overlays: FirebaseStoryOverlay[];
  music?: {
    trackTitle: string;
    artist: string;
    audioUrl: string;
    startTime: number;
  } | null;
  viewers: Record<string, number>;
  likes: Record<string, boolean>;
  createdAt: number;
  expiresAt: number;
}

export async function uploadFirebaseStoryMedia(
  userId: number,
  file: File,
  onProgress?: (progress: number) => void
): Promise<{ mediaUrl: string; mediaType: 'image' | 'video' }> {
  const mediaType: 'image' | 'video' = file.type.startsWith('video/') ? 'video' : 'image';
  try {
    await ensureFirebaseSession();
    const objectRef = storageRef(getFirebaseStorage(), `stories/${userId}/${Date.now()}-${file.name}`);
    const task = uploadBytesResumable(objectRef, file, { contentType: file.type });
    await new Promise<void>((resolve, reject) => {
      task.on('state_changed',
        (snapshot) => onProgress?.(snapshot.bytesTransferred / snapshot.totalBytes),
        reject,
        () => resolve()
      );
    });
    return { mediaUrl: await getDownloadURL(objectRef), mediaType };
  } catch {
    throw new Error('Firebase Storage is unavailable for this Chronicle. The Chronicle was saved to app storage instead.');
  }
}

export async function publishFirebaseStory(input: {
  userId: number;
  username: string;
  userAvatar: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  captionOverlay?: string;
  overlays?: FirebaseStoryOverlay[];
  music?: FirebaseStory['music'];
  storyId?: string;
}): Promise<string> {
  await ensureFirebaseSession();
  const database = getFirebaseDatabase();
  const storyId = input.storyId || `${input.userId}_${Date.now()}`;
  const createdAt = Date.now();
  await set(ref(database, `stories/${storyId}`), {
    id: storyId,
    userId: input.userId,
    username: input.username,
    userAvatar: input.userAvatar,
    mediaUrl: input.mediaUrl,
    mediaType: input.mediaType,
    captionOverlay: input.captionOverlay || '',
    overlays: input.overlays || [],
    music: input.music || null,
    viewers: {},
    likes: {},
    createdAt,
    expiresAt: createdAt + 24 * 60 * 60 * 1000,
  });
  return storyId;
}

export function listenToActiveFirebaseStories(listener: (stories: FirebaseStory[]) => void): Unsubscribe {
  const storiesRef = ref(getFirebaseDatabase(), 'stories');
  return onValue(storiesRef, (snapshot) => {
    const value = snapshot.val() as Record<string, FirebaseStory> | null;
    const now = Date.now();
    const stories = value
      ? Object.entries(value)
        .map(([id, story]) => ({ ...story, id }))
        .filter((story) => Number(story.expiresAt) > now)
        .sort((a, b) => a.createdAt - b.createdAt)
      : [];
    listener(stories);
  });
}

export async function markFirebaseStoryViewed(storyId: string, userId: number): Promise<void> {
  await ensureFirebaseSession();
  await set(ref(getFirebaseDatabase(), `stories/${storyId}/viewers/${userId}`), Date.now());
}

export async function toggleFirebaseStoryLike(storyId: string, userId: number): Promise<void> {
  await ensureFirebaseSession();
  const likeRef = ref(getFirebaseDatabase(), `stories/${storyId}/likes/${userId}`);
  const snapshot = await get(likeRef);
  if (snapshot.exists()) {
    await remove(likeRef);
  } else {
    await set(likeRef, true);
  }
}

export async function deleteFirebaseStory(storyId: string, mediaUrl: string): Promise<void> {
  await ensureFirebaseSession();
  await remove(ref(getFirebaseDatabase(), `stories/${storyId}`));
  if (mediaUrl) {
    try {
      const pathname = new URL(mediaUrl).pathname;
      const marker = '/o/';
      const encodedPath = pathname.includes(marker)
        ? pathname.split(marker)[1].split('?')[0]
        : '';
      if (encodedPath) await deleteObject(storageRef(getFirebaseStorage(), decodeURIComponent(encodedPath)));
    } catch {
      // Firebase Storage cleanup is best-effort.
    }
  }
}
