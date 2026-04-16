'use client';

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { UserProfile } from '@/types';
import { logout as logoutUser } from '@/lib/auth';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    const fetchProfile = (uid: string) =>
      Promise.race([
        supabase.from('profiles').select('*, hospitals(name)').eq('id', uid).single(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 7000)),
      ]);

    const init = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          try {
            const { data: profile } = await fetchProfile(session.user.id);
            setUser(buildProfile(session.user.id, session.user.email || '', profile));
          } catch {
            setUser(null);
          }
        } else {
          setUser(null);
        }
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    };
    init();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_OUT') {
        // Verifica se a sessão realmente acabou antes de deslogar.
        // O SDK dispara SIGNED_OUT quando o refresh de token falha ao
        // voltar para a aba — mas o refresh token pode ainda ser válido.
        const { data: { session: current } } = await supabase.auth.getSession();
        if (current?.user) {
          // Sessão recuperada — ignora o SIGNED_OUT
          return;
        }
        setUser(null);
        setLoading(false);
        return;
      }
      if (!session) {
        setUser(null);
        setLoading(false);
        return;
      }
      if (session?.user) {
        // Block ProtectedRoute from redirecting while profile is loading.
        // Without this, router.push() from the login page races against this
        // async fetch — dashboard sees user=null and bounces back to /login.
        setLoading(true);
        try {
          const { data: profile } = await fetchProfile(session.user.id);
          setUser(buildProfile(session.user.id, session.user.email || '', profile));
        } catch {
          setUser(null);
        } finally {
          setLoading(false);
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
