/**
 * SL Academy Platform - Authentication Utilities
 * Client and server-side authentication helpers
 */

import { UserProfile } from '@/types';
import { API_URL } from './config';
import {
  ApiError,
  clearClientSessionState,
  clearCsrfToken,
  fetchApi,
  getApiErrorCode,
} from './api/client';

export type LoginMode = 'doctor' | 'manager';
export type LoginStatus =
  | 'idle'
  | 'submitting'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'service_unavailable'
  | 'access_denied';

interface AuthEndpointResponse {
  user?: Record<string, unknown>;
  redirect_url?: string;
}

function toUserProfile(value: unknown): UserProfile {
  if (!value || typeof value !== 'object') {
    throw new ApiError(503, 'Invalid authentication response');
  }
  const user = value as Record<string, unknown>;
  return {
    id: String(user.id ?? ''),
    email: String(user.email ?? ''),
    role: user.role as UserProfile['role'],
    hospital_id: String(user.hospital_id ?? ''),
    hospital_name: typeof user.hospital_name === 'string' ? user.hospital_name : undefined,
    display_name: typeof user.display_name === 'string' ? user.display_name : undefined,
    is_focal_point: typeof user.is_focal_point === 'boolean' ? user.is_focal_point : undefined,
  };
}

function setSessionPresence(): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `sl_session_presence=1; path=/; max-age=14400; samesite=lax${secure}`;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function errorMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return 'Authentication failed';
  const detail = (body as { detail?: unknown }).detail;
  if (detail && typeof detail === 'object') {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return 'Authentication failed';
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError')
    || (error instanceof Error && error.name === 'AbortError')
  );
}

export async function loginUser(
  mode: LoginMode,
  credentials: { email: string; password: string },
): Promise<UserProfile> {
  // Login replaces the server session and therefore any token cached for a
  // previous session must not be reused for the next authenticated mutation.
  clearCsrfToken();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(`${API_URL}/api/auth/login/${mode === 'manager' ? 'gestor' : 'medico'}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...credentials, accept_terms: true }),
      signal: controller.signal,
    });
    const body = await parseResponseBody(response);
    if (!response.ok) {
      throw new ApiError(response.status, errorMessage(body), body, getApiErrorCode(body));
    }
    const payload = body as AuthEndpointResponse | undefined;
    return toUserProfile(payload?.user);
  } catch (error: unknown) {
    if (error instanceof ApiError) throw error;
    if (isAbortError(error)) {
      throw new ApiError(503, 'Authentication service unavailable');
    }
    throw new ApiError(503, 'Authentication service unavailable');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Get current user session (client-side) via backend session cookie.
 * Replaces the former Supabase profiles query — no direct table access.
 */
export async function getCurrentUser(): Promise<UserProfile | null> {
  try {
    const json = await fetchApi<{ user: Record<string, unknown> }>('/api/auth/me', {
      method: 'GET',
      timeoutMs: 10000,
    });
    return toUserProfile(json.user);
  } catch (error: unknown) {
    if (
      error instanceof ApiError
      && error.status === 401
      && (error.code === 'AUTH_SESSION_INVALID' || error.code === 'AUTH_SESSION_REVOKED')
    ) {
      return null;
    }
    throw error;
  }
}

export async function refreshSession(): Promise<void> {
  await fetchApi<{ ok: boolean }>('/api/auth/refresh', {
    method: 'POST',
    skipIdempotencyKey: true,
  });
}

/**
 * Logout user
 */
export async function logout(): Promise<void> {
  try {
    await fetchApi<{ success: boolean }>('/api/auth/logout', {
      method: 'POST',
      skipIdempotencyKey: true,
    });
    await clearClientSessionState();
  } catch (error) {
    if (
      error instanceof ApiError
      && error.status === 401
      && (error.code === 'AUTH_SESSION_INVALID' || error.code === 'AUTH_SESSION_REVOKED')
    ) {
      await clearClientSessionState();
      return;
    }
    throw error;
  }
}

export function markSessionAuthenticated(): void {
  setSessionPresence();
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
