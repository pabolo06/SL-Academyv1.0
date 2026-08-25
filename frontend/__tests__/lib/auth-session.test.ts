import { ApiError, clearCsrfToken, fetchApi } from '@/lib/api/client';
import { getCurrentUser, loginUser, logout } from '@/lib/auth';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
    headers: new Headers(),
  } as unknown as Response;
}

describe('cookie session API contract', () => {
  beforeEach(() => {
    clearCsrfToken();
    jest.restoreAllMocks();
  });

  it('uses credentials and only adds JSON content type to mutations', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ ok: true }));

    await fetchApi<{ ok: boolean }>('/api/auth/me');
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/me'),
      expect.objectContaining({ credentials: 'include' }),
    );
    expect((global.fetch as jest.Mock).mock.calls[0][1].headers.get('Content-Type')).toBeNull();
  });

  it('sends the in-memory CSRF token on mutations and retries once after expiration', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-one-123456' }))
      .mockResolvedValueOnce(response({ detail: { code: 'CSRF_TOKEN_EXPIRED' } }, 403))
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-two-123456' }))
      .mockResolvedValueOnce(response({ ok: true }));

    await fetchApi<{ ok: boolean }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ display_name: 'A' }),
    });

    const calls = (global.fetch as jest.Mock).mock.calls;
    expect(calls).toHaveLength(4);
    expect(calls[1][1].headers.get('X-CSRF-Token')).toBe('csrf-token-one-123456');
    expect(calls[3][1].headers.get('X-CSRF-Token')).toBe('csrf-token-two-123456');
  });

  it('refreshes a CSRF token rejected after the browser session changes', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-stale-123456' }))
      .mockResolvedValueOnce(response({
        detail: { code: 'CSRF_REJECTED', message: 'Access denied' },
      }, 403))
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-fresh-123456' }))
      .mockResolvedValueOnce(response({ ok: true }));

    await fetchApi<{ ok: boolean }>('/api/admin/users/user-1/resend-invite', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'resend-key-1' },
      body: JSON.stringify({}),
    });

    const calls = (global.fetch as jest.Mock).mock.calls;
    expect(calls).toHaveLength(4);
    expect(calls[1][1].headers.get('Idempotency-Key')).toBe('resend-key-1');
    expect(calls[3][1].headers.get('Idempotency-Key')).toBe('resend-key-1');
    expect(calls[3][1].headers.get('X-CSRF-Token')).toBe('csrf-token-fresh-123456');
  });

  it('retries CSRF rejection only once when the origin remains disallowed', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-origin-123456' }))
      .mockResolvedValueOnce(response({
        detail: { code: 'CSRF_REJECTED', message: 'Access denied' },
      }, 403))
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-origin-654321' }))
      .mockResolvedValueOnce(response({
        detail: { code: 'CSRF_REJECTED', message: 'Access denied' },
      }, 403));

    await expect(fetchApi('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ display_name: 'A' }),
    })).rejects.toMatchObject({ status: 403, code: 'CSRF_REJECTED' });

    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it('preserves an idempotency key supplied by the caller on mutations', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-provided-123456' }))
      .mockResolvedValueOnce(response({ ok: true }));

    await fetchApi<{ ok: boolean }>('/api/auth/profile', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'caller-key-1' },
      body: JSON.stringify({ display_name: 'A' }),
    });

    const request = (global.fetch as jest.Mock).mock.calls[1][1];
    expect(request.headers.get('Idempotency-Key')).toBe('caller-key-1');
  });

  it('keeps a 503 as an ApiError without dispatching session expiration', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    global.fetch = jest.fn().mockResolvedValue(
      response({ detail: { code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE' } }, 503),
    );

    await expect(fetchApi('/api/auth/me')).rejects.toMatchObject({ status: 503 });
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'sl-academy:session-expired' }));
  });

  it('rejects a successful response when a workflow requires exactly HTTP 200', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ success: true }, 201));

    await expect(fetchApi('/api/auth/me', { expectedStatus: 200 })).rejects.toMatchObject({
      status: 201,
      message: 'Unexpected HTTP status 201; expected 200',
    });
  });

  it('normalizes detail codes and hides transport errors behind service unavailable', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      response({ detail: { code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE', message: 'internal detail' } }, 503),
    );

    await expect(fetchApi('/api/auth/me')).rejects.toMatchObject({
      status: 503,
      code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE',
      message: 'internal detail',
    });

    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchApi('/api/auth/me')).rejects.toMatchObject({
      status: 503,
      message: 'Service unavailable',
    });
  });

  it('maps an aborted request to timeout without retrying the same mutation', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-timeout-123456' }))
      .mockImplementation((_url: string, options: RequestInit) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          }, { once: true });
        })
      );
    global.fetch = fetchMock;

    await expect(fetchApi('/api/admin/users/user-1/resend-invite', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'resend-key-1' },
      body: JSON.stringify({}),
      timeoutMs: 1,
    })).rejects.toMatchObject({ status: 408, message: 'Request timeout' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers.get('Idempotency-Key')).toBe('resend-key-1');
  });

  it('uses the manager login endpoint without storing auth tokens in the browser', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({
      user: {
        id: 'manager-1',
        email: 'manager@example.com',
        role: 'manager',
        hospital_id: 'hospital-1',
      },
    }));

    const user = await loginUser('manager', { email: 'manager@example.com', password: 'password123' });
    expect(user.role).toBe('manager');
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/auth/login/gestor',
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(document.cookie).not.toContain('access_token');
    expect(document.cookie).not.toContain('refresh_token');
  });

  it('clears local presence only after confirmed logout or invalid session', async () => {
    document.cookie = 'sl_session_presence=1; path=/';
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-logout-123456' }))
      .mockResolvedValueOnce(response({ success: true }));
    await logout();
    expect(document.cookie).not.toContain('sl_session_presence=1');

    document.cookie = 'sl_session_presence=1; path=/';
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-logout-123456' }))
      .mockResolvedValueOnce(response({ detail: { code: 'AUTH_SESSION_REVOKED' } }, 401));
    await expect(logout()).resolves.toBeUndefined();
  });

  it('preserves local presence when logout is unavailable', async () => {
    document.cookie = 'sl_session_presence=1; path=/';
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-logout-123456' }))
      .mockResolvedValueOnce(response({ detail: { code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE' } }, 503));

    await expect(logout()).rejects.toBeInstanceOf(ApiError);
    expect(document.cookie).toContain('sl_session_presence=1');
  });

  it('reads /me through the backend session cookie', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({
      user: {
        id: 'doctor-1',
        email: 'doctor@example.com',
        role: 'doctor',
        hospital_id: 'hospital-1',
      },
    }));

    const user = await getCurrentUser();
    expect(user).toMatchObject({ id: 'doctor-1', role: 'doctor' });
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/auth/me',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('maps login transport failures to a retryable service error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(loginUser('doctor', { email: 'doctor@example.com', password: 'password123' }))
      .rejects.toMatchObject({ status: 503, message: 'Authentication service unavailable' });
  });
});
