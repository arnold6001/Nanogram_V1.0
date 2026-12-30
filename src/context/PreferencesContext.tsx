import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest } from '../lib/api';
import {
  LANGUAGE_META,
  normalizeLanguage,
  translate,
  type SupportedLanguage,
  type TranslationKey,
} from '../lib/i18n';
import type { UserPreferences } from '../types';
import { useAuth } from './AuthContext';

const LANG_STORAGE_KEY = 'ng_language';

function readStoredLanguage(): SupportedLanguage {
  try {
    return normalizeLanguage(localStorage.getItem(LANG_STORAGE_KEY));
  } catch {
    return 'English';
  }
}

function saveStoredLanguage(lang: SupportedLanguage): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
}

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
  language: SupportedLanguage;
  isRtl: boolean;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const PreferencesContext = createContext<PreferencesContextValue>({
  preferences: DEFAULT_PREFERENCES,
  loading: false,
  updatePreferences: async () => DEFAULT_PREFERENCES,
  minutesToday: 0,
  matchesHiddenWords: () => false,
  language: 'English',
  isRtl: false,
  t: (key, vars) => translate('English', key, vars),
});

function getDailyTimeStorageKey(userId: number): string {
  const day = new Date().toISOString().slice(0, 10);
  return `ng_time_${userId}_${day}`;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState<UserPreferences>(() => ({
    ...DEFAULT_PREFERENCES,
    language: readStoredLanguage(),
  }));
  const [loading, setLoading] = useState(false);
  const [secondsToday, setSecondsToday] = useState(0);

  const activeLanguage = normalizeLanguage(preferences.language);
  const meta = LANGUAGE_META[activeLanguage];

  // Immediately sync HTML lang & dir (Arabic RTL support)
  useEffect(() => {
    document.documentElement.lang = meta.code;
    document.documentElement.dir = meta.dir;
    saveStoredLanguage(activeLanguage);
  }, [activeLanguage, meta.code, meta.dir]);

  useEffect(() => {
    if (!user) {
      setPreferences({ ...DEFAULT_PREFERENCES, language: readStoredLanguage() });
      setSecondsToday(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiRequest<{ preferences: UserPreferences }>('/api/settings/preferences')
      .then((res) => {
        if (!cancelled) {
          const merged = { ...DEFAULT_PREFERENCES, ...res.preferences };
          merged.language = normalizeLanguage(merged.language);
          setPreferences(merged);
          saveStoredLanguage(merged.language as SupportedLanguage);
        }
      })
      .catch(() => {
        // Keep stored language & defaults if offline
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
    const nextLanguage = patch.language ? normalizeLanguage(patch.language) : undefined;
    const normalizedPatch = nextLanguage ? { ...patch, language: nextLanguage } : patch;
    if (nextLanguage) {
      saveStoredLanguage(nextLanguage);
    }
    const optimistic = { ...preferences, ...normalizedPatch };
    setPreferences(optimistic);
    try {
      const res = await apiRequest<{ preferences: UserPreferences }>('/api/settings/preferences', {
        method: 'PATCH',
        body: normalizedPatch,
      });
      const merged = { ...DEFAULT_PREFERENCES, ...res.preferences };
      merged.language = normalizeLanguage(merged.language);
      setPreferences(merged);
      saveStoredLanguage(merged.language as SupportedLanguage);
      return merged;
    } catch {
      // Keep optimistic language/preferences applied locally even while offline
      return optimistic;
    }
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

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => translate(activeLanguage, key, vars),
    [activeLanguage]
  );

  return (
    <PreferencesContext.Provider
      value={{
        preferences,
        loading,
        updatePreferences,
        minutesToday: Math.floor(secondsToday / 60),
        matchesHiddenWords,
        language: activeLanguage,
        isRtl: meta.dir === 'rtl',
        t,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
