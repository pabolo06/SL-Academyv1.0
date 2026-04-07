'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { UserProfile } from '@/types';
import { logout as logoutUser } from '@/lib/auth';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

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

export function useAuth() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        Promise.resolve(
          supabase
            .from('profiles')
            .select('*, hospitals(name)')
            .eq('id', session.user.id)
            .single()
        ).then(({ data: profile }) => {
          setUser(buildProfile(session.user.id, session.user.email || '', profile));
        }).catch(() => setUser(null))
          .finally(() => setLoading(false));
      } else {
        setUser(null);
        setLoading(false);
      }
    }).catch(() => {
      setUser(null);
      setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (event === 'SIGNED_OUT' || !session) {
          setUser(null);
          return;
        }
        if (session?.user) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('*, hospitals(name)')
            .eq('id', session.user.id)
            .single();
          setUser(buildProfile(session.user.id, session.user.email || '', profile));
        }
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  const logout = async () => {
    try {
      await logoutUser();
      setUser(null);
      router.push('/login');
    } catch (err) {
      setError('Failed to logout');
    }
  };

  const updateDisplayName = async (name: string) => {
    if (!user) return;
    await supabase.from('profiles').update({ display_name: name || null }).eq('id', user.id);
    setUser(prev => prev ? { ...prev, display_name: name || undefined } : null);
  };

  const isManager = user?.role === 'manager';
  const isDoctor = user?.role === 'doctor';

  return {
    user,
    loading,
    error,
    logout,
    isManager,
    isDoctor,
    isAuthenticated: user !== null,
    updateDisplayName,
    refresh: () => {},
  };
}
