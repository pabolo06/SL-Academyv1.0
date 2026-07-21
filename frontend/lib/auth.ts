/**
 * SL Academy Platform - Authentication Utilities
 * Client and server-side authentication helpers
 */

import { UserProfile } from '@/types';
import { API_URL } from './config';
import { cacheClear } from './cache';

/**
 * Get current user session (client-side) via backend session cookie.
 * Replaces the former Supabase profiles query — no direct table access.
 */
export async function getCurrentUser(): Promise<UserProfile | null> {
  try {
    const res = await fetch(`${API_URL}/api/auth/me`, {
      credentials: 'include',
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 401) return null;
    if (!res.ok) return null;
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
  } catch (error: any) {
    // AbortError happens in React Strict Mode — not a real error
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
    const secure = window.location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `sl_session_presence=; path=/; max-age=0; samesite=lax${secure}`;
    cacheClear();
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
