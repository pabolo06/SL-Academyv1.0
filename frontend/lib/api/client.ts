/**
 * API client primitives: base URL, auth headers, and apiFetch.
 */

import { API_URL } from '../config';
import { supabase, isSupabaseConfigured } from '../supabase';
import { apiFetch, ApiError } from '../fetch';
import { cacheClear } from '../cache';

export { apiFetch, ApiError };

// Token cache — avoids concurrent supabase.auth.getSession() calls that cause
// "Lock stolen" errors when multiple API requests fire in parallel (Promise.all).
let _tokenCache: { token: string; expiresAt: number } | null = null;
let _tokenPromise: Promise<string | null> | null = null;

type ApiRequestOptions = RequestInit & { timeoutMs?: number };

function isAbortError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException)
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError';
}

function createIdempotencyKey(): string {
  const randomId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `frontend-${randomId}`;
}

function clearSessionPresence(): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `sl_session_presence=; path=/; max-age=0; samesite=lax${secure}`;
}

function notifySessionExpired(): void {
  if (typeof window === 'undefined') return;
  cacheClear();
  clearSessionPresence();
  window.dispatchEvent(new Event('sl-academy:session-expired'));
}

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
    } catch (error: unknown) {
      if (isAbortError(error)) {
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
  options: ApiRequestOptions = {}
): Promise<T> {
  const url = `${API_URL}${endpoint}`;
  const { timeoutMs = 15000, ...requestOptions } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const authHeaders = await getAuthHeaders();
    const headers = new Headers(requestOptions.headers);
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    Object.entries(authHeaders).forEach(([name, value]) => {
      if (!headers.has(name)) headers.set(name, value);
    });

    const method = (requestOptions.method ?? 'GET').toUpperCase();
    const isMutation = method !== 'GET' && method !== 'HEAD';
    if (isMutation && !headers.has('Idempotency-Key')) {
      headers.set('Idempotency-Key', createIdempotencyKey());
    }
    if (isMutation && typeof window !== 'undefined' && !headers.has('Origin')) {
      headers.set('Origin', window.location.origin);
    }

    const response = await fetch(url, {
      ...requestOptions,
      signal: controller.signal,
      credentials: 'include',
      headers,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = { message: 'Unknown error' };
      }
      if (response.status === 401) notifySessionExpired();

      const error = body as {
        detail?: unknown;
        error?: { message?: string };
        message?: string;
      };
      // FastAPI returns { detail: "..." } or { detail: { message: "...", errors: [...] } }
      const detail = error.detail;
      const msg =
        response.status === 403
          ? 'Acesso negado'
          : typeof detail === 'string'
          ? detail
          : typeof detail === 'object' && detail !== null && 'message' in detail
          ? String(detail.message)
          : error.error?.message || error.message || 'Request failed';
      throw new ApiError(response.status, msg, body);
    }

    if (response.status === 204 || response.headers.get('content-length') === '0') {
      return undefined as T;
    }
    return response.json();
  } catch (error: unknown) {
    clearTimeout(timeoutId);
    if (error instanceof ApiError) throw error;
    if (isAbortError(error)) throw new ApiError(408, 'Request timeout');
    const message = error instanceof Error ? error.message : 'Request failed';
    if (process.env.NODE_ENV !== 'production') {
      console.error(`API Error at ${url}:`, message);
    }
    throw new ApiError(500, message, error);
  }
}

export { API_URL };
