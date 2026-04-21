'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { UserProfile } from '@/types';
import { logout as logoutUser } from '@/lib/auth';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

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

function buildProfile(userId: string, email: string, profile: any): UserProfile {
  return {
    id: userId,
    email,
    role: profile?.role || 'doctor',
    hospital_id: profile?.hospital_id,
    hospital_name: profile?.hospitals?.name,
    is_focal_point: profile?.is_focal_point,
    display_name: profile?.display_name || undefined,
    created_at: profile?.created_at,
    updated_at: profile?.updated_at,
  } as UserProfile;
}

/** Exponential backoff delays: 500 ms, 1 s, 2 s */
const RETRY_DELAYS = [500, 1000, 2000];

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  // initializing = true while the very first INITIAL_SESSION event is being
  // processed. Stays true until the first resolution (success or failure).
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedRef = useRef(false);

  /**
   * Fetch the Supabase profile for *userId* with up to *retries* attempts,
   * using exponential backoff (500 ms → 1 s → 2 s).
   *
   * Returns the raw profile row on success, or throws after all retries fail.
   */
  const fetchProfileWithRetry = useCallback(
    async (userId: string, retries = 3): Promise<any> => {
      let lastError: unknown;
      for (let attempt = 0; attempt < retries; attempt++) {
        try {
          const result = await Promise.race([
            supabase.from('profiles').select('*, hospitals(name)').eq('id', userId).single(),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('timeout')), 15000)
            ),
          ]);
          // result is { data, error } from supabase-js
          const { data, error: sbError } = result as { data: any; error: any };
          if (sbError) throw sbError;
          return data;
        } catch (err) {
          lastError = err;
          if (attempt < retries - 1) {
            await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt] ?? 2000));
          }
        }
      }
      throw lastError;
    },
    []
  );

  /** Re-fetch the current user's profile and update context state. */
  const refresh = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return;
      setLoading(true);
      try {
        const profile = await fetchProfileWithRetry(session.user.id);
        setUser(buildProfile(session.user.id, session.user.email || '', profile));
      } catch (err) {
        console.error('[AuthContext] refresh: profile fetch failed after retries', err);
        // Persistent failure — log out to prevent stale state.
        await logoutUser().catch(() => {});
        setUser(null);
        router.push('/login');
      } finally {
        setLoading(false);
      }
    } catch (err) {
      console.error('[AuthContext] refresh: getSession failed', err);
    }
  }, [fetchProfileWithRetry, router]);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setInitializing(false);
      return;
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      // JWT rotation — profile data hasn't changed, nothing to do.
      if (event === 'TOKEN_REFRESHED') return;

      if (event === 'SIGNED_OUT') {
        const { data: { session: current } } = await supabase.auth.getSession();
        if (current?.user) return;
        setUser(null);
        setLoading(false);
        if (!initializedRef.current) {
          initializedRef.current = true;
          setInitializing(false);
        }
        return;
      }

      if (!session?.user) {
        setUser(null);
        setLoading(false);
        if (!initializedRef.current) {
          initializedRef.current = true;
          setInitializing(false);
        }
        return;
      }

      setLoading(true);
      try {
        const profile = await fetchProfileWithRetry(session.user.id);
        setUser(buildProfile(session.user.id, session.user.email || '', profile));
      } catch (err) {
        console.error('[AuthContext] onAuthStateChange: profile fetch failed after retries', err);
        // Persistent failure — log out to prevent stale / broken state.
        await logoutUser().catch(() => {});
        setUser(null);
      } finally {
        setLoading(false);
        if (!initializedRef.current) {
          initializedRef.current = true;
          setInitializing(false);
        }
      }
    });

    return () => subscription.unsubscribe();
  }, [fetchProfileWithRetry]);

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
