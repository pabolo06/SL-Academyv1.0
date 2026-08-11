'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { UserProfile } from '@/types';
import { getCurrentUser, logout as logoutUser } from '@/lib/auth';
import { ApiError, fetchApi } from '@/lib/api/client';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  initializing: boolean;
  error: string | null;
  logout: () => Promise<void>;
  isManager: boolean;
  isDoctor: boolean;
  isAuthenticated: boolean;
  sessionUnavailable?: boolean;
  markSessionUnavailable?: () => void;
  updateDisplayName: (name: string) => Promise<void>;
  refresh: () => Promise<UserProfile | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_PRESENCE_COOKIE = 'sl_session_presence';
const AUTH_OPTIONAL_ROUTES = [
  '/',
  '/login',
  '/login-gestor',
  '/privacy',
  '/terms',
  '/auth/accept-invite',
];

function isAuthOptionalRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return AUTH_OPTIONAL_ROUTES.some((route) => pathname === route || (route !== '/' && pathname.startsWith(`${route}/`)));
}

function hasSessionPresenceCookie(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie
    .split(';')
    .some((cookie) => cookie.trim().startsWith(`${SESSION_PRESENCE_COOKIE}=`));
}

const SESSION_UNAVAILABLE_MESSAGE = 'O serviço de autenticação está indisponível. Tente novamente.';

function isServiceUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.status === 503;
}

function isInvalidSession(error: unknown): boolean {
  return (
    error instanceof ApiError
    && error.status === 401
    && (error.code === 'AUTH_SESSION_INVALID' || error.code === 'AUTH_SESSION_REVOKED')
  );
}

function clearSessionPresence(): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${SESSION_PRESENCE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const initializedRef = useRef(false);

  const markSessionUnavailable = useCallback(() => {
    setSessionUnavailable(true);
    setError(SESSION_UNAVAILABLE_MESSAGE);
  }, []);

  const markInitialized = useCallback(() => {
    if (!initializedRef.current) {
      initializedRef.current = true;
      setInitializing(false);
    }
  }, []);

  useEffect(() => {
    const handleSessionExpired = () => {
      setUser(null);
      setLoading(false);
      setSessionUnavailable(false);
      setError(null);
      clearSessionPresence();
      if (pathname === '/login' || pathname === '/login-gestor') return;
      const loginPath = pathname?.startsWith('/manager') ? '/login-gestor' : '/login';
      const next = pathname?.startsWith('/') ? `&next=${encodeURIComponent(pathname)}` : '';
      router.replace(`${loginPath}?reason=session_expired${next}`);
    };

    window.addEventListener('sl-academy:session-expired', handleSessionExpired);
    return () => window.removeEventListener('sl-academy:session-expired', handleSessionExpired);
  }, [pathname, router]);

  /** Re-fetch user from backend and sync state. */
  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      const profile = await getCurrentUser();
      setUser(profile);
      setSessionUnavailable(false);
      setError(null);
      if (!profile) clearSessionPresence();
      return profile;
    } catch (err) {
      if (isServiceUnavailable(err)) {
        markSessionUnavailable();
      }
      if (isInvalidSession(err)) {
        setUser(null);
        setSessionUnavailable(false);
        setError(null);
        clearSessionPresence();
      }
      throw err;
    } finally {
      setLoading(false);
    }
  }, [markSessionUnavailable]);

  useEffect(() => {
    // Public pages should not emit a normal 401 just to discover that no one
    // is logged in. If the lightweight presence cookie exists, still hydrate
    // the session so logged-in users can navigate from public pages smoothly.
    if (isAuthOptionalRoute(pathname) && !hasSessionPresenceCookie()) {
      setUser(null);
      markInitialized();
      return;
    }

    // On mount, immediately try to load session from backend cookie.
    // This is the primary auth path — no Supabase IndexedDB involved.
    getCurrentUser()
      .then((profile) => {
        if (!profile) {
          // No backend session — clear the presence cookie so the Next.js
          // middleware doesn't keep allowing access to protected routes.
          document.cookie = 'sl_session_presence=; path=/; max-age=0; samesite=lax';
        }
        setUser(profile);
        setSessionUnavailable(false);
        setError(null);
        markInitialized();
      })
      .catch((err: unknown) => {
        if (isServiceUnavailable(err)) {
          markSessionUnavailable();
        }
        if (isInvalidSession(err)) {
          setUser(null);
          setSessionUnavailable(false);
          setError(null);
          clearSessionPresence();
        }
        markInitialized();
      });
  }, [markInitialized, markSessionUnavailable, pathname]);

  const logout = async () => {
    const wasManager = user?.role === 'manager';
    setLoading(true);

    try {
      await logoutUser();
      setUser(null);
      setSessionUnavailable(false);
      setError(null);
      router.push(wasManager ? '/login-gestor' : '/login');
    } catch (err) {
      setError(
        isServiceUnavailable(err)
          ? SESSION_UNAVAILABLE_MESSAGE
          : 'Não foi possível sair agora. Tente novamente.',
      );
    } finally {
      setLoading(false);
    }
  };

  const updateDisplayName = async (name: string) => {
    if (!user) return;
    await fetchApi('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ display_name: name || null }),
    });
    setUser(prev => prev ? { ...prev, display_name: name || undefined } : null);
  };

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      initializing,
      error,
      logout,
      isManager: user?.role === 'manager',
      isDoctor: user?.role === 'doctor',
      isAuthenticated: user !== null,
      sessionUnavailable,
      markSessionUnavailable,
      updateDisplayName,
      refresh,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuthContext(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuthContext must be used inside AuthProvider');
  return ctx;
}

export function useOptionalAuthContext(): AuthContextValue | null {
  return useContext(AuthContext);
}
