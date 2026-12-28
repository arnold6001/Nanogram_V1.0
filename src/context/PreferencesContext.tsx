import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest } from '../lib/api';
import type { UserPreferences } from '../types';
import { useAuth } from './AuthContext';

export const DEFAULT_PREFERENCES: UserPreferences = {
  profileType: 'personal',
  hideLikeCounts: false,
  limitInteractions: false,
  hiddenWords: '',
  messageReplies: 'everyone',
  tagsMode: 'everyone',
  commentsMode: 'everyone',
  allowReuse: true,
  saveChroniclesArchive: true,
  showLocationOnChronicles: true,
  crosspostEchoes: false,
  reducedMotion: false,
  highContrastCaptions: false,
  language: 'English',
  dailyLimitMinutes: 0,
  breakReminderEnabled: false,
  teenSupervision: false,
  wideLayout: false,
};

interface PreferencesContextValue {
  preferences: UserPreferences;
  loading: boolean;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<UserPreferences>;
  minutesToday: number;
  matchesHiddenWords: (text: string) => boolean;
}

const PreferencesContext = createContext<PreferencesContextValue>({
  preferences: DEFAULT_PREFERENCES,
  loading: false,
  updatePreferences: async () => DEFAULT_PREFERENCES,
  minutesToday: 0,
  matchesHiddenWords: () => false,
});

function getDailyTimeStorageKey(userId: number): string {
  const day = new Date().toISOString().slice(0, 10);
  return `ng_time_${userId}_${day}`;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [loading, setLoading] = useState(false);
  const [secondsToday, setSecondsToday] = useState(0);

  useEffect(() => {
    if (!user) {
      setPreferences(DEFAULT_PREFERENCES);
      setSecondsToday(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiRequest<{ preferences: UserPreferences }>('/api/settings/preferences')
      .then((res) => {
        if (!cancelled) setPreferences({ ...DEFAULT_PREFERENCES, ...res.preferences });
      })
      .catch(() => {
        // Keep defaults if offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    try {
      const saved = Number(localStorage.getItem(getDailyTimeStorageKey(user.id)) || '0');
      setSecondsToday(Number.isFinite(saved) && saved > 0 ? saved : 0);
    } catch {
      setSecondsToday(0);
    }

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Track real active app usage time per day for Time Management
  useEffect(() => {
    if (!user) return;
    const key = getDailyTimeStorageKey(user.id);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      setSecondsToday((prev) => {
        const next = prev + 15;
        try {
          localStorage.setItem(key, String(next));
        } catch {
          // ignore storage quota
        }
        return next;
      });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [user]);

  // Sync reduced motion accessibility attribute on <html>
  useEffect(() => {
    document.documentElement.dataset.ngReducedMotion = preferences.reducedMotion ? 'true' : 'false';
  }, [preferences.reducedMotion]);

  const updatePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    const optimistic = { ...preferences, ...patch };
    setPreferences(optimistic);
    const res = await apiRequest<{ preferences: UserPreferences }>('/api/settings/preferences', {
      method: 'PATCH',
      body: patch,
    });
    const merged = { ...DEFAULT_PREFERENCES, ...res.preferences };
    setPreferences(merged);
    return merged;
  }, [preferences]);

  const matchesHiddenWords = useCallback(
    (text: string) => {
      const raw = preferences.hiddenWords.trim();
      if (!raw || !text) return false;
      const lower = text.toLowerCase();
      return raw
        .split(',')
        .map((w) => w.trim().toLowerCase())
        .filter((w) => w.length >= 2)
        .some((w) => lower.includes(w));
    },
    [preferences.hiddenWords]
  );

  return (
    <PreferencesContext.Provider
      value={{
        preferences,
        loading,
        updatePreferences,
        minutesToday: Math.floor(secondsToday / 60),
        matchesHiddenWords,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
