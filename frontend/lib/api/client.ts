/**
 * API client primitives: base URL, auth headers, and apiFetch.
 */

import { API_URL } from '../config';
import { apiFetch, ApiError, parseRetryAfterSeconds } from '../fetch';
import { cacheClear } from '../cache';
import { mutate as mutateGlobal } from 'swr';

export { apiFetch, ApiError };

let _csrfToken: string | null = null;
let _csrfPromise: Promise<string> | null = null;

type ApiRequestOptions = RequestInit & {
  expectedStatus?: number;
  timeoutMs?: number;
  skipIdempotencyKey?: boolean;
};

function isAbortError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException)
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError';
}

/**
 * Generates a request key for callers that need to intentionally reuse it on
 * a retry. Mutating API helpers still add a key automatically when none is
 * supplied, but batch operations must receive one explicitly from their UI.
 */
export function createIdempotencyKey(): string {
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

function isInvalidSessionCode(code: string | null): boolean {
  return code === 'AUTH_SESSION_INVALID' || code === 'AUTH_SESSION_REVOKED';
}

function isRetryableCsrfError(code: string | null): boolean {
  return code === 'CSRF_TOKEN_EXPIRED'
    || code === 'CSRF_REJECTED';
}

function getApiErrorMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return 'Request failed';

  const errorBody = body as ErrorBody;
  const detail = errorBody.detail;
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object' && 'message' in detail) {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  if (errorBody.error?.message) return errorBody.error.message;
  if (errorBody.message) return errorBody.message;
  return 'Request failed';
}

/**
 * Converts a failed HTTP response to the shared error contract, including the
 * session cleanup and notification required after an invalid cookie session.
 */
export async function createApiErrorFromResponse(
  response: Response,
  notifyInvalidSession = true,
): Promise<ApiError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = { message: 'Unknown error' };
  }

  const code = getApiErrorCode(body);
  if (notifyInvalidSession && response.status === 401 && isInvalidSessionCode(code)) {
    await notifySessionExpired();
  }

  return new ApiError(
    response.status,
    getApiErrorMessage(body),
    body,
    code,
    parseRetryAfterSeconds(response.headers, response.status),
  );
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
        const code = getApiErrorCode(body);
        if (response.status === 401 && isInvalidSessionCode(code)) {
          clearCsrfToken();
          await notifySessionExpired();
        }
        throw new ApiError(
          response.status,
          'Unable to obtain CSRF token',
          body,
          code,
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

// Espelha a janela deslizante do backend (SESSION_MAX_AGE). No deploy dividido
// Vercel/Railway o middleware do Next só enxerga este cookie, então ele precisa
// ser renovado com o uso — senão o usuário ativo é mandado para /login quando o
// marcador vence, com a sessão do backend ainda válida.
const SESSION_PRESENCE_MAX_AGE_SECONDS = 43200;

function sessionPresenceCookie(value: string, maxAgeSeconds: number): string {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  return `sl_session_presence=${value}; path=/; max-age=${maxAgeSeconds}; samesite=lax${secure}`;
}

/** Marca presença de sessão após um login confirmado. */
export function markSessionPresence(): void {
  if (typeof document === 'undefined') return;
  document.cookie = sessionPresenceCookie('1', SESSION_PRESENCE_MAX_AGE_SECONDS);
}

/**
 * Desliza o marcador existente. Nunca cria um novo: criar presença a partir de
 * uma chamada pública deixaria o middleware liberar rota protegida sem sessão.
 */
function renewSessionPresence(): void {
  if (typeof document === 'undefined') return;
  if (!document.cookie.includes('sl_session_presence=')) return;
  markSessionPresence();
}

function clearSessionPresence(): void {
  if (typeof document === 'undefined') return;
  document.cookie = sessionPresenceCookie('', 0);
}

/**
 * Apaga tokens do Supabase que tenham ficado no navegador. O cliente browser
 * roda com persistSession=false, mas sessões abertas antes disso gravaram um
 * cookie legível por JS (sb-<ref>-auth-token, possivelmente fatiado em .0/.1)
 * com access e refresh token. Limpar no encerramento da sessão faz o resíduo
 * desaparecer conforme os usuários passam pelo logout.
 */
export function clearSupabaseAuthCookies(): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  for (const entry of document.cookie.split(';')) {
    const name = entry.split('=')[0]?.trim();
    if (!name || !name.startsWith('sb-') || !name.includes('-auth-token')) continue;
    document.cookie = `${name}=; path=/; max-age=0; samesite=lax${secure}`;
  }
}

async function clearRemoteSWRCache(): Promise<void> {
  // Session-scoped SWR data must not survive the redirect to login. Disabling
  // revalidation also prevents mounted hooks from fetching again with a stale session.
  try {
    await mutateGlobal(() => true, undefined, { revalidate: false });
  } catch {
    // Local session markers are still cleared when a cache adapter is unavailable.
  }
}

/** Clear browser-side session state after the server has confirmed it. */
export async function clearClientSessionState(): Promise<void> {
  clearCsrfToken();
  cacheClear();
  await clearRemoteSWRCache();
  clearSessionPresence();
  clearSupabaseAuthCookies();
}

async function notifySessionExpired(): Promise<void> {
  if (typeof window === 'undefined') return;
  await clearClientSessionState();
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
    expectedStatus,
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
        const apiError = await createApiErrorFromResponse(response, false);
        const code = apiError.code ?? null;
        if (isMutation && attempt === 0 && isRetryableCsrfError(code)) {
          clearCsrfToken();
          continue;
        }
        if (response.status === 401 && isInvalidSessionCode(code)) {
          await notifySessionExpired();
        }

        throw apiError;
      }

      // O backend acabou de aceitar a sessão e deslizou a janela dele; o
      // marcador visto pelo middleware precisa deslizar junto.
      renewSessionPresence();

      if (expectedStatus !== undefined && response.status !== expectedStatus) {
        throw new ApiError(
          response.status,
          `Unexpected HTTP status ${response.status}; expected ${expectedStatus}`,
        );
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
    throw new ApiError(503, 'Service unavailable');
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
}

export { API_URL };
