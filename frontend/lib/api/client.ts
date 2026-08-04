/**
 * API client primitives: base URL, auth headers, and apiFetch.
 */

import { API_URL } from '../config';
import { apiFetch, ApiError } from '../fetch';
import { cacheClear } from '../cache';
import { mutate as mutateGlobal } from 'swr';

export { apiFetch, ApiError };

let _csrfToken: string | null = null;
let _csrfPromise: Promise<string> | null = null;

type ApiRequestOptions = RequestInit & {
  timeoutMs?: number;
  skipIdempotencyKey?: boolean;
};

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

type ErrorBody = {
  detail?: unknown;
  error?: { message?: string };
  message?: string;
  request_id?: string;
};

export function getApiErrorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const detail = (body as ErrorBody).detail;
  if (
    typeof detail === 'string'
    && ['AUTH_SESSION_INVALID', 'AUTH_SESSION_REVOKED', 'CSRF_TOKEN_EXPIRED'].includes(detail)
  ) {
    return detail;
  }
  if (detail && typeof detail === 'object') {
    const code = (detail as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  const error = (body as ErrorBody).error;
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return null;
}

export async function getCsrfToken(force = false): Promise<string> {
  if (_csrfPromise) return _csrfPromise;
  if (_csrfToken && !force) return _csrfToken;
  if (force) _csrfToken = null;

  _csrfPromise = (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${API_URL}/api/auth/csrf-token`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
      if (!response.ok) {
        throw new ApiError(
          response.status,
          'Unable to obtain CSRF token',
          body,
          getApiErrorCode(body),
        );
      }
      const token = body && typeof body === 'object'
        ? (body as { csrf_token?: unknown }).csrf_token
        : undefined;
      if (typeof token !== 'string' || token.length < 16) {
        throw new ApiError(503, 'Unable to obtain CSRF token', body);
      }
      _csrfToken = token;
      return token;
    } catch (error: unknown) {
      if (error instanceof ApiError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ApiError(503, 'Unable to obtain CSRF token');
      }
      throw new ApiError(503, 'Unable to obtain CSRF token');
    } finally {
      clearTimeout(timeoutId);
    }
  })();

  try {
    return await _csrfPromise;
  } finally {
    _csrfPromise = null;
  }
}

export function clearCsrfToken(): void {
  _csrfToken = null;
}

function clearSessionPresence(): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `sl_session_presence=; path=/; max-age=0; samesite=lax${secure}`;
}

async function clearRemoteSWRCache(): Promise<void> {
  // Session-scoped SWR data must not survive the redirect to login. Disabling
  // revalidation also prevents mounted hooks from fetching again with a stale session.
  await mutateGlobal(() => true, undefined, { revalidate: false });
}

async function notifySessionExpired(): Promise<void> {
  if (typeof window === 'undefined') return;
  cacheClear();
  await clearRemoteSWRCache();
  clearSessionPresence();
  window.dispatchEvent(new Event('sl-academy:session-expired'));
}

/**
 * Kept for upload callers during the cookie-session migration. Auth is sent
 * by the browser cookie, never by a token persisted in browser storage.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  return {};
}

export async function fetchApi<T>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const url = `${API_URL}${endpoint}`;
  const {
    timeoutMs = 15000,
    skipIdempotencyKey = false,
    signal: externalSignal,
    ...requestOptions
  } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort();
  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
  }

  try {
    const headers = new Headers(requestOptions.headers);

    const method = (requestOptions.method ?? 'GET').toUpperCase();
    const isMutation = method !== 'GET' && method !== 'HEAD';
    if (
      isMutation
      && !headers.has('Content-Type')
      && !(requestOptions.body instanceof FormData)
    ) {
      headers.set('Content-Type', 'application/json');
    }
    if (isMutation && !skipIdempotencyKey && !headers.has('Idempotency-Key')) {
      headers.set('Idempotency-Key', createIdempotencyKey());
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const requestHeaders = new Headers(headers);
      if (isMutation) {
        const csrfToken = await getCsrfToken(attempt === 1);
        requestHeaders.set('X-CSRF-Token', csrfToken);
      }

      const response = await fetch(url, {
        ...requestOptions,
        signal: controller.signal,
        credentials: 'include',
        headers: requestHeaders,
      });

      if (!response.ok) {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          body = { message: 'Unknown error' };
        }
        const code = getApiErrorCode(body);
        if (isMutation && attempt === 0 && code === 'CSRF_TOKEN_EXPIRED') {
          clearCsrfToken();
          continue;
        }
        if (
          response.status === 401
          && (code === 'AUTH_SESSION_INVALID' || code === 'AUTH_SESSION_REVOKED')
        ) {
          await notifySessionExpired();
        }

        const error = body as ErrorBody;
        const detail = error.detail;
        const msg =
          typeof detail === 'string'
            ? detail
            : typeof detail === 'object' && detail !== null && 'message' in detail
            ? String(detail.message)
            : error.error?.message || error.message || 'Request failed';
        throw new ApiError(response.status, msg, body, code);
      }

      clearTimeout(timeoutId);
      if (response.status === 204 || response.headers.get('content-length') === '0') {
        return undefined as T;
      }
      return response.json();
    }
    throw new ApiError(403, 'CSRF token expired', {
      detail: { code: 'CSRF_TOKEN_EXPIRED', message: 'CSRF token expired' },
    });
  } catch (error: unknown) {
    clearTimeout(timeoutId);
    if (error instanceof ApiError) throw error;
    if (isAbortError(error)) throw new ApiError(408, 'Request timeout');
    const message = error instanceof Error ? error.message : 'Request failed';
    if (process.env.NODE_ENV !== 'production') {
      console.error(`API Error at ${url}:`, message);
    }
    throw new ApiError(500, message, error);
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
}

export { API_URL };
