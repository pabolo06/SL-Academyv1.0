'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { UserProfile } from '@/types';
import { logout as logoutUser } from '@/lib/auth';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { API_URL } from '@/lib/config';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  initializing: boolean;
  error: string | null;
  logout: () => Promise<void>;
  isManager: boolean;
  isDoctor: boolean;
  isAuthenticated: boolean;
  updateDisplayName: (name: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Retry delays: 500 ms, 1 s, 2 s */
const RETRY_DELAYS = [500, 1000, 2000];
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

/**
 * Fetch user profile from the backend /api/me endpoint.
 * Uses the session cookie — no Supabase client calls, no IndexedDB lock contention.
 */
async function fetchMeFromBackend(retries = 3): Promise<UserProfile | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(`${API_URL}/api/auth/me`, {
        credentials: 'include',
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 401) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const u = json.user;
      return {
        id: u.id,
        email: u.email,
        role: u.role,
        hospital_id: u.hospital_id,
        hospital_name: u.hospital_name,
        display_name: u.display_name ?? undefined,
        is_focal_point: u.is_focal_point ?? undefined,
      } as UserProfile;
    } catch (err) {
      lastError = err;
      if (attempt < retries - 1) {
        await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt] ?? 2000));
      }
    }
  }
  throw lastError;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedRef = useRef(false);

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
      const profile = await fetchMeFromBackend();
      setUser(profile);
    } catch (err) {
      console.error('[AuthContext] refresh failed', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setInitializing(false);
      return;
    }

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
    fetchMeFromBackend()
      .then((profile) => {
        if (!profile) {
          // No backend session — clear the presence cookie so the Next.js
          // middleware doesn't keep allowing access to protected routes.
          document.cookie = 'sl_session_presence=; path=/; max-age=0; samesite=lax';
        }
        setUser(profile);
        markInitialized();
      })
      .catch(() => {
        markInitialized();
      });

    // Subscribe to Supabase auth events only for SIGNED_OUT (e.g. token expiry).
    // We do NOT handle INITIAL_SESSION here — it races with the direct
    // fetchMeFromBackend() call above and can cause a spurious redirect when it
    // resolves null before the direct call returns the valid profile.
    // Auth state at page load is determined entirely by the backend cookie via
    // the fetchMeFromBackend() call above.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event) => {
      if (event === 'SIGNED_OUT') {
        setUser(null);
        setLoading(false);
        markInitialized();
      }
    });

    return () => subscription.unsubscribe();
  }, [markInitialized, pathname]);

  const logout = async () => {
    const wasManager = user?.role === 'manager';
    const secure = window.location.protocol === 'https:' ? '; secure' : '';
    setUser(null);
    setLoading(true);
    document.cookie = `sl_session_presence=; path=/; max-age=0; samesite=lax${secure}`;

    try {
      await logoutUser();
      setUser(null);
      router.push(wasManager ? '/login-gestor' : '/login');
    } catch {
      setError('Failed to logout');
    } finally {
      setLoading(false);
    }
  };

  const updateDisplayName = async (name: string) => {
    if (!user) return;
    await fetch(`${API_URL}/api/auth/profile`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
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
