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
  refresh: () => void;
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  // initializing = true while the very first INITIAL_SESSION event is being
  // processed. Stays true until the first resolution (success or failure).
  // This is separate from `loading` so that subsequent profile re-fetches
  // (SIGNED_IN after token revoke, USER_UPDATED) don't hide the UI.
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setInitializing(false);
      return;
    }

    const fetchProfile = (uid: string) =>
      Promise.race([
        supabase.from('profiles').select('*, hospitals(name)').eq('id', uid).single(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 15000)),
      ]);

    // onAuthStateChange fires INITIAL_SESSION on mount — use it as the single
    // source of truth for session state. Avoids the init()/INITIAL_SESSION race
    // that caused double profile fetches and intermittent logouts.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      // JWT rotation — profile data hasn't changed, nothing to do.
      // Without this guard every token refresh (every ~1 h) re-fetched the
      // profile and, if it timed out, logged the user out mid-navigation.
      if (event === 'TOKEN_REFRESHED') return;

      if (event === 'SIGNED_OUT') {
        // Supabase fires SIGNED_OUT when the background token refresh fails
        // (e.g. returning from an inactive tab). Verify the session is truly
        // gone before logging the user out.
        const { data: { session: current } } = await supabase.auth.getSession();
        if (current?.user) return; // session recovered — ignore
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

      // INITIAL_SESSION, SIGNED_IN, USER_UPDATED — fetch profile.
      // loading=true signals the login page to wait for the profile fetch.
      // initializing=true blocks ProtectedRoute only on the very first check.
      setLoading(true);
      try {
        const { data: profile } = await fetchProfile(session.user.id);
        setUser(buildProfile(session.user.id, session.user.email || '', profile));
      } catch {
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
      refresh: () => {},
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
