import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { signOut as firebaseSignOut } from 'firebase/auth';
import { apiRequest, setAuthToken } from '../lib/api';
import { auth } from '../lib/firebase';
import type { AuthUser } from '../types';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  user: AuthUser | null;
  authLoading: boolean;
  signIn: (token: string, user: AuthUser) => void;
  updateUser: (patch: Partial<AuthUser>) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const { setTheme } = useTheme();

  // Restore the user's persistent HttpOnly session automatically on reload / app reopen
  useEffect(() => {
    let active = true;
    apiRequest<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setUser(res.user);
        if (res.user.themePreference) {
          setTheme(res.user.themePreference, false);
        }
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setTheme]);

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
    try {
      await firebaseSignOut(auth);
    } catch {
      // ignore Firebase sign-out error
    }
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, authLoading, signIn, updateUser, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
