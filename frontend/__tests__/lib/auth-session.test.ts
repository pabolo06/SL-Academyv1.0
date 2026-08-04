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

  it('keeps a 503 as an ApiError without dispatching session expiration', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    global.fetch = jest.fn().mockResolvedValue(
      response({ detail: { code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE' } }, 503),
    );

    await expect(fetchApi('/api/auth/me')).rejects.toMatchObject({ status: 503 });
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'sl-academy:session-expired' }));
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
      expect.stringContaining('/api/auth/login/gestor'),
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
  });
});
