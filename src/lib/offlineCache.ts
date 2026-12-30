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
  if (typeof window === 'undefined') return true;
  const raw = window.localStorage.getItem(DATA_SAVER_KEY);
  // Default ON so users on 250 MB / 24h bundles (Safaricom, Airtel, etc.) save data immediately
  if (raw === null) return true;
  return raw === '1';
}

export function setDataSaverEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(DATA_SAVER_KEY, enabled ? '1' : '0');
  window.dispatchEvent(new Event(OFFLINE_EVENT));
}

const DATA_BUDGET_KEY = 'ng_data_budget_24h_v1';
export const DAILY_BUDGET_MB = 250;
export const DAILY_BUDGET_BYTES = DAILY_BUDGET_MB * 1024 * 1024;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

interface DataBudgetState {
  windowStart: number;
  bytesUsed: number;
}

export function getDailyDataUsage(): { bytesUsed: number; mbUsed: number; budgetMb: number; pct: number; resetAt: number } {
  if (typeof window === 'undefined') {
    return { bytesUsed: 0, mbUsed: 0, budgetMb: DAILY_BUDGET_MB, pct: 0, resetAt: Date.now() + ONE_DAY_MS };
  }
  const now = Date.now();
  let state = safeReadJson<DataBudgetState>(DATA_BUDGET_KEY);
  if (!state || now - state.windowStart >= ONE_DAY_MS) {
    state = { windowStart: now, bytesUsed: 0 };
    safeWriteJson(DATA_BUDGET_KEY, state);
  }
  // Best-effort estimate from browser PerformanceResourceTiming entries
  try {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    let perfBytes = 0;
    for (const entry of entries) {
      perfBytes += entry.transferSize || entry.encodedBodySize || 0;
    }
    const totalBytes = Math.max(state.bytesUsed, perfBytes);
    const mbUsed = totalBytes / (1024 * 1024);
    return {
      bytesUsed: totalBytes,
      mbUsed,
      budgetMb: DAILY_BUDGET_MB,
      pct: Math.min(100, Math.round((totalBytes / DAILY_BUDGET_BYTES) * 1000) / 10),
      resetAt: state.windowStart + ONE_DAY_MS,
    };
  } catch {
    const mbUsed = state.bytesUsed / (1024 * 1024);
    return {
      bytesUsed: state.bytesUsed,
      mbUsed,
      budgetMb: DAILY_BUDGET_MB,
      pct: Math.min(100, Math.round((state.bytesUsed / DAILY_BUDGET_BYTES) * 1000) / 10),
      resetAt: state.windowStart + ONE_DAY_MS,
    };
  }
}

export function recordDataUsageBytes(bytes: number): void {
  if (typeof window === 'undefined' || !Number.isFinite(bytes) || bytes <= 0) return;
  const now = Date.now();
  const prev = safeReadJson<DataBudgetState>(DATA_BUDGET_KEY);
  const next: DataBudgetState =
    !prev || now - prev.windowStart >= ONE_DAY_MS
      ? { windowStart: now, bytesUsed: Math.round(bytes) }
      : { windowStart: prev.windowStart, bytesUsed: prev.bytesUsed + Math.round(bytes) };
  safeWriteJson(DATA_BUDGET_KEY, next);
}

export function resetDailyDataUsage(): void {
  if (typeof window === 'undefined') return;
  safeWriteJson(DATA_BUDGET_KEY, { windowStart: Date.now(), bytesUsed: 0 } satisfies DataBudgetState);
  try {
    performance.clearResourceTimings();
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(OFFLINE_EVENT));
}

