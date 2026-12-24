import {
  get,
  onValue,
  ref,
  remove,
  set,
  type Unsubscribe,
} from 'firebase/database';
import { ensureFirebaseSession, getFirebaseDatabase } from './firebase';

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
  const database = getFirebaseDatabase();
  const storyId = input.storyId || `${input.userId}_${Date.now()}`;
  if (!database) return storyId;
  await ensureFirebaseSession();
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
  const database = getFirebaseDatabase();
  if (!database) return () => {};
  const storiesRef = ref(database, 'stories');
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
  const database = getFirebaseDatabase();
  if (!database) return;
  await ensureFirebaseSession();
  await set(ref(database, `stories/${storyId}/viewers/${userId}`), Date.now());
}

export async function toggleFirebaseStoryLike(storyId: string, userId: number): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await ensureFirebaseSession();
  const likeRef = ref(database, `stories/${storyId}/likes/${userId}`);
  const snapshot = await get(likeRef);
  if (snapshot.exists()) {
    await remove(likeRef);
  } else {
    await set(likeRef, true);
  }
}

export async function deleteFirebaseStory(storyId: string, _mediaUrl?: string): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await ensureFirebaseSession();
  await remove(ref(database, `stories/${storyId}`));
}
