/**
 * API client primitives: base URL, auth headers, and apiFetch.
 */

import { API_URL } from '../config';
import { supabase, isSupabaseConfigured } from '../supabase';
import { apiFetch, ApiError } from '../fetch';

export { apiFetch, ApiError };

// Token cache — avoids concurrent supabase.auth.getSession() calls that cause
// "Lock stolen" errors when multiple API requests fire in parallel (Promise.all).
let _tokenCache: { token: string; expiresAt: number } | null = null;
let _tokenPromise: Promise<string | null> | null = null;

if (typeof window !== 'undefined' && isSupabaseConfigured()) {
  supabase.auth.onAuthStateChange(() => { _tokenCache = null; });
}

async function getAccessToken(): Promise<string | null> {
  const now = Date.now();
  if (_tokenCache && now < _tokenCache.expiresAt) return _tokenCache.token;
  if (_tokenPromise) return _tokenPromise;
  _tokenPromise = (async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token ?? null;
      if (token) _tokenCache = { token, expiresAt: now + 4_000 };
      return token;
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        await new Promise((r) => setTimeout(r, 100));
        try {
          const { data: { session } } = await supabase.auth.getSession();
          const token = session?.access_token ?? null;
          if (token) _tokenCache = { token, expiresAt: Date.now() + 4_000 };
          return token;
        } catch {
          return null;
        }
      }
      return null;
    } finally {
      _tokenPromise = null;
    }
  })();
  return _tokenPromise;
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    if (isSupabaseConfigured()) {
      const token = await getAccessToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch (e) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('Falha ao obter headers de autenticação:', e);
    }
  }
  return {};
}

export async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_URL}${endpoint}`;
  try {
    const authHeaders = await getAuthHeaders();
    const finalHeaders = {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...options.headers,
    };

    const response = await fetch(url, {
      ...options,
      credentials: 'include',
      headers: finalHeaders,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Unknown error' }));
      // FastAPI returns { detail: "..." } or { detail: { message: "...", errors: [...] } }
      const detail = error.detail;
      const msg =
        typeof detail === 'string'
          ? detail
          : detail?.message
          ? `${detail.message}${detail.errors?.length ? `: ${detail.errors.join('; ')}` : ''}`
          : error.error?.message || error.message || 'Request failed';
      throw new ApiError(response.status, msg);
    }

    if (response.status === 204 || response.headers.get('content-length') === '0') {
      return undefined as T;
    }
    return response.json();
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    if (error instanceof ApiError) throw error;
    const message = error.message || 'Request failed';
    if (process.env.NODE_ENV !== 'production') {
      console.error(`API Error at ${url}:`, message);
    }
    throw new ApiError(500, message);
  }
}

export { API_URL };
