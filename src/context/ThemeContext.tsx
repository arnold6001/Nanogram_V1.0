import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest, getAuthToken } from '../lib/api';
import type { ThemeMode } from '../types';

const THEME_STORAGE_KEY = 'nanogram_theme_mode';

function normalizeTheme(val: unknown): ThemeMode {
  if (val === 'dark' || val === 'midnight' || val === 'sunset') return 'dark';
  return 'light';
}

function readStoredTheme(): ThemeMode {
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (val) return normalizeTheme(val);
  } catch {
    // ignore storage errors
  }
  return 'light';
}

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (next: ThemeMode, syncServer?: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => readStoredTheme());

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode, syncServer = true) => {
    const normalized = normalizeTheme(next);
    setThemeState(normalized);
    if (syncServer && getAuthToken()) {
      apiRequest('/api/auth/theme', {
        method: 'PATCH',
        body: { theme: normalized },
      }).catch(() => {});
    }
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
