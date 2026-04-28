/**
 * SL Academy Platform - Authentication Utilities
 * Client and server-side authentication helpers
 */

import { UserProfile } from '@/types';
import { API_URL } from './config';
import { supabase, isSupabaseConfigured } from './supabase';

/**
 * Get current user session (client-side)
 */
export async function getCurrentUser(): Promise<UserProfile | null> {
  try {
    if (isSupabaseConfigured()) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;

      // Buscar perfil estendido (hospital_id, role)
      const { data: profile } = await supabase
        .from('profiles')
        .select('*, hospitals(name)')
        .eq('id', user.id)
        .single();

      return {
        id: user.id,
        email: user.email || '',
        role: profile?.role || 'doctor',
        hospital_id: profile?.hospital_id,
        hospital_name: profile?.hospitals?.name,
        is_focal_point: profile?.is_focal_point,
        created_at: profile?.created_at,
      } as UserProfile;
    }

    return null;
  } catch (error: any) {
    // AbortError happens in React Strict Mode (double-mount lock conflict) — not a real error
    if (error?.name !== 'AbortError' && process.env.NODE_ENV !== 'production') {
      console.error('Error fetching current user:', error);
    }
    return null;
  }
}

/**
 * Logout user
 */
export async function logout(): Promise<void> {
  try {
    await fetch(`${API_URL}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('Error logging out:', error);
    }
  } finally {
    // Clear the Vercel-domain presence cookie regardless of backend response
    document.cookie = 'sl_session_presence=; path=/; max-age=0; samesite=lax; secure';
  }
}

/**
 * Check if user is authenticated
 */
export async function isAuthenticated(): Promise<boolean> {
  const user = await getCurrentUser();
  return user !== null;
}

/**
 * Check if user has specific role
 */
export function hasRole(user: UserProfile | null, role: string): boolean {
  return user?.role === role;
}

/**
 * Check if user is manager
 */
export function isManager(user: UserProfile | null): boolean {
  return hasRole(user, 'manager');
}

/**
 * Check if user is doctor
 */
export function isDoctor(user: UserProfile | null): boolean {
  return hasRole(user, 'doctor');
}
