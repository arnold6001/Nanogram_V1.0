import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest, getAuthToken } from '../lib/api';
import type { ThemeMode } from '../types';

const THEME_STORAGE_KEY = 'nanogram_theme_mode';
const ACCENT_STORAGE_KEY = 'nanogram_accent_color';

export type AccentColorId = 'blue' | 'emerald' | 'amber' | 'rose' | 'violet' | 'teal';

export const ACCENT_PALETTES: Array<{
  id: AccentColorId;
  label: string;
  light: string;
  lightHover: string;
  dark: string;
  darkHover: string;
  gradient?: string;
}> = [
  { id: 'blue', label: 'Obsidian Cobalt', light: '#1D63FF', lightHover: '#1450DB', dark: '#00D4FF', darkHover: '#38E0FF', gradient: 'linear-gradient(135deg, #1D63FF 0%, #00D4FF 100%)' },
  { id: 'emerald', label: 'Emerald', light: '#059669', lightHover: '#047857', dark: '#34d399', darkHover: '#6ee7b7', gradient: 'linear-gradient(135deg, #059669 0%, #34d399 100%)' },
  { id: 'teal', label: 'Teal', light: '#0d9488', lightHover: '#0f766e', dark: '#2dd4bf', darkHover: '#5eead4', gradient: 'linear-gradient(135deg, #0d9488 0%, #2dd4bf 100%)' },
  { id: 'amber', label: 'Amber', light: '#d97706', lightHover: '#b45309', dark: '#fbbf24', darkHover: '#fcd34d', gradient: 'linear-gradient(135deg, #d97706 0%, #fbbf24 100%)' },
  { id: 'rose', label: 'Rose', light: '#e11d48', lightHover: '#be123c', dark: '#fb7185', darkHover: '#fda4af', gradient: 'linear-gradient(135deg, #e11d48 0%, #fb7185 100%)' },
  { id: 'violet', label: 'Violet', light: '#7c3aed', lightHover: '#6d28d9', dark: '#a78bfa', darkHover: '#c4b5fd', gradient: 'linear-gradient(135deg, #7c3aed 0%, #a78bfa 100%)' },
];

function normalizeTheme(val: unknown): ThemeMode {
  if (val === 'dark' || val === 'midnight' || val === 'sunset') return 'dark';
  return 'light';
}

function normalizeAccent(val: unknown): AccentColorId {
  if (ACCENT_PALETTES.some((p) => p.id === val)) return val as AccentColorId;
  return 'blue';
}

function readStoredTheme(): ThemeMode {
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (val) return normalizeTheme(val);
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

function readStoredAccent(): AccentColorId {
  try {
    const val = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    if (val) return normalizeAccent(val);
  } catch {
    // ignore storage errors
  }
  return 'blue';
}

interface ThemeContextValue {
  theme: ThemeMode;
  accent: AccentColorId;
  setTheme: (next: ThemeMode, syncServer?: boolean) => void;
  setAccent: (next: AccentColorId) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => readStoredTheme());
  const [accent, setAccentState] = useState<AccentColorId>(() => readStoredAccent());

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const palette = ACCENT_PALETTES.find((p) => p.id === accent) || ACCENT_PALETTES[0];
    root.style.setProperty('--ng-brand-blue', theme === 'dark' ? palette.dark : palette.light);
    root.style.setProperty(
      '--ng-brand-blue-hover',
      theme === 'dark' ? palette.darkHover : palette.lightHover
    );
    if (palette.gradient) {
      root.style.setProperty('--ng-accent-gradient', palette.gradient);
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
    } catch {
      // ignore storage errors
    }
  }, [theme, accent]);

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

  const setAccent = useCallback((next: AccentColorId) => {
    setAccentState(normalizeAccent(next));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, accent, setTheme, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
