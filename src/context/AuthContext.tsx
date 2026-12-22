import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  user: AuthUser | null;
  signIn: (token: string, user: AuthUser) => void;
  updateUser: (patch: Partial<AuthUser>) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const { setTheme } = useTheme();

  const signIn = useCallback(
    (token: string, nextUser: AuthUser) => {
      setAuthToken(token);
      setUser(nextUser);
      if (nextUser.themePreference) {
        setTheme(nextUser.themePreference, false);
      }
    },
    [setTheme]
  );

  const updateUser = useCallback((patch: Partial<AuthUser>) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const signOut = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore sign-out error
    }
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, signIn, updateUser, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
