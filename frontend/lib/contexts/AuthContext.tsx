'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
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
  const [user, setUser] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedRef = useRef(false);

  const markInitialized = () => {
    if (!initializedRef.current) {
      initializedRef.current = true;
      setInitializing(false);
    }
  };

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

    // On mount, immediately try to load session from backend cookie.
    // This is the primary auth path — no Supabase IndexedDB involved.
    fetchMeFromBackend()
      .then((profile) => {
        setUser(profile);
        markInitialized();
      })
      .catch(() => {
        markInitialized();
      });

    // Also subscribe to Supabase auth events to catch sign-in/sign-out
    // that happens via the Supabase JS SDK (e.g. signInWithPassword on login pages).
    // We do NOT call getSession() here — we trust the backend cookie instead.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event) => {
      if (event === 'TOKEN_REFRESHED') return;

      if (event === 'SIGNED_OUT') {
        setUser(null);
        setLoading(false);
        markInitialized();
        return;
      }

      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
        // Backend session cookie is set by the login endpoint before the
        // Supabase SIGNED_IN event fires — /api/me is immediately available.
        setLoading(true);
        try {
          const profile = await fetchMeFromBackend();
          if (profile) {
            setUser(profile);
          }
        } catch (err) {
          console.error('[AuthContext] onAuthStateChange: /api/me failed', err);
        } finally {
          setLoading(false);
          markInitialized();
        }
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const logout = async () => {
    try {
      await logoutUser();
      setUser(null);
      router.push('/login');
    } catch {
      setError('Failed to logout');
    }
  };

  const updateDisplayName = async (name: string) => {
    if (!user) return;
    await supabase.from('profiles').update({ display_name: name || null }).eq('id', user.id);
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
