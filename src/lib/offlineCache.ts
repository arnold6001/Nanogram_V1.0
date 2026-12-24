import type { ChronicleGroup, PostItem } from '../types';

const FEED_CACHE_KEY = 'ng_offline_feed_v1';
const OFFLINE_DRAFTS_KEY = 'ng_offline_drafts_v1';
const DATA_SAVER_KEY = 'ng_data_saver_v1';
const OFFLINE_EVENT = 'nanogram:offline-queue-changed';

export interface OfflineFeedSnapshot {
  posts: PostItem[];
  chronicles: ChronicleGroup[];
  savedAt: number;
}

export interface OfflineDraftItem {
  id: string;
  mode: 'post' | 'insight' | 'chronicle';
  caption: string;
  createdAt: number;
}

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors gracefully
  }
}

export function saveFeedSnapshot(posts: PostItem[], chronicles: ChronicleGroup[]): void {
  if (typeof window === 'undefined') return;
  safeWriteJson(FEED_CACHE_KEY, {
    posts: posts.slice(0, 40),
    chronicles: chronicles.slice(0, 20),
    savedAt: Date.now(),
  } satisfies OfflineFeedSnapshot);
}

export function loadFeedSnapshot(): OfflineFeedSnapshot | null {
  if (typeof window === 'undefined') return null;
  return safeReadJson<OfflineFeedSnapshot>(FEED_CACHE_KEY);
}

export function getOfflineDrafts(): OfflineDraftItem[] {
  if (typeof window === 'undefined') return [];
  const items = safeReadJson<OfflineDraftItem[]>(OFFLINE_DRAFTS_KEY);
  return Array.isArray(items) ? items : [];
}

export function addOfflineDraft(input: {
  mode: 'post' | 'insight' | 'chronicle';
  caption: string;
}): OfflineDraftItem {
  const item: OfflineDraftItem = {
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    mode: input.mode,
    caption: input.caption.trim().slice(0, 600),
    createdAt: Date.now(),
  };
  const next = [item, ...getOfflineDrafts()].slice(0, 30);
  safeWriteJson(OFFLINE_DRAFTS_KEY, next);
  window.dispatchEvent(new Event(OFFLINE_EVENT));
  return item;
}

export function removeOfflineDraft(id: string): void {
  const next = getOfflineDrafts().filter((item) => item.id !== id);
  safeWriteJson(OFFLINE_DRAFTS_KEY, next);
  window.dispatchEvent(new Event(OFFLINE_EVENT));
}

export function subscribeOfflineQueue(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(OFFLINE_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(OFFLINE_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function isDataSaverEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(DATA_SAVER_KEY) === '1';
}

export function setDataSaverEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(DATA_SAVER_KEY, enabled ? '1' : '0');
  window.dispatchEvent(new Event(OFFLINE_EVENT));
}
