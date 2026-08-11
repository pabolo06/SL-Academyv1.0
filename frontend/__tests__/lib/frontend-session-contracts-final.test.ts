import {
  ApiError,
  clearCsrfToken,
  fetchApi,
  getApiErrorCode,
} from '@/lib/api/client';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
    headers: new Headers(),
  } as unknown as Response;
}

function setPresenceCookie(): void {
  document.cookie = 'sl_session_presence=1; path=/';
}

function clearPresenceCookie(): void {
  document.cookie = 'sl_session_presence=; path=/; max-age=0';
}

describe('contratos finais de sessão, CSRF e erro', () => {
  beforeEach(() => {
    clearCsrfToken();
    clearPresenceCookie();
    jest.restoreAllMocks();
  });

  it('envia credenciais, CSRF e headers de mutação com contrato HTTP explícito', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-1234567890' }))
      .mockResolvedValueOnce(response({ ok: true }));

    await fetchApi('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ display_name: 'Ana' }),
    });

    const calls = (global.fetch as jest.Mock).mock.calls;
    expect(calls[0][1]).toEqual(expect.objectContaining({ credentials: 'include' }));
    expect(calls[1][1]).toEqual(expect.objectContaining({ credentials: 'include' }));
    expect(calls[1][1].headers.get('Content-Type')).toBe('application/json');
    expect(calls[1][1].headers.get('X-CSRF-Token')).toBe('csrf-token-1234567890');
    expect(calls[1][1].headers.get('Idempotency-Key')).toMatch(/^frontend-/);
  });

  it('preserva a sessão local e não dispara expiração quando o backend retorna 503', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    setPresenceCookie();
    global.fetch = jest.fn().mockResolvedValue(
      response({ detail: { code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE' } }, 503),
    );

    await expect(fetchApi('/api/auth/me')).rejects.toMatchObject({
      status: 503,
      code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE',
    });

    expect(document.cookie).toContain('sl_session_presence=1');
    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sl-academy:session-expired' }),
    );
  });

  it('preserva a sessão quando uma mutação protegida retorna 503 após emitir CSRF', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    setPresenceCookie();
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-mutation-1234' }))
      .mockResolvedValueOnce(
        response({ detail: { code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE' } }, 503),
      );

    await expect(fetchApi('/api/auth/profile', { method: 'PATCH', body: '{}' }))
      .rejects.toMatchObject({ status: 503, code: 'AUTH_SESSION_REVOCATION_UNAVAILABLE' });

    expect(document.cookie).toContain('sl_session_presence=1');
    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sl-academy:session-expired' }),
    );
  });

  it('limpa a sessão apenas para 401 com código de sessão autorizado', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    setPresenceCookie();
    global.fetch = jest.fn().mockResolvedValue(
      response({ detail: { code: 'AUTH_SESSION_INVALID', message: 'expired' } }, 401),
    );

    await expect(fetchApi('/api/auth/me')).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_SESSION_INVALID',
      message: 'expired',
    });

    expect(document.cookie).not.toContain('sl_session_presence=1');
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sl-academy:session-expired' }),
    );
  });

  it('não limpa a sessão nem redireciona em 401 sem código de sessão autorizado', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    setPresenceCookie();
    global.fetch = jest.fn().mockResolvedValue(
      response({ detail: { code: 'PERMISSION_DENIED' } }, 401),
    );

    await expect(fetchApi('/api/admin/users')).rejects.toMatchObject({
      status: 401,
      code: 'PERMISSION_DENIED',
    });

    expect(document.cookie).toContain('sl_session_presence=1');
    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sl-academy:session-expired' }),
    );
  });

  it('descarta o CSRF em memória quando a sessão é invalidada', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-stale-1234' }))
      .mockResolvedValueOnce(response({ detail: { code: 'AUTH_SESSION_INVALID' } }, 401))
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-fresh-1234' }))
      .mockResolvedValueOnce(response({ ok: true }));

    await expect(fetchApi('/api/auth/profile', { method: 'PATCH', body: '{}' }))
      .rejects.toMatchObject({ status: 401, code: 'AUTH_SESSION_INVALID' });
    await expect(fetchApi('/api/auth/profile', { method: 'PATCH', body: '{}' }))
      .resolves.toEqual({ ok: true });

    expect((global.fetch as jest.Mock).mock.calls[2][1].headers).toBeDefined();
    expect((global.fetch as jest.Mock).mock.calls[3][1].headers.get('X-CSRF-Token'))
      .toBe('csrf-token-fresh-1234');
  });

  it('faz exatamente um retry quando o CSRF expira duas vezes', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-first-1234' }))
      .mockResolvedValueOnce(response({ detail: { code: 'CSRF_TOKEN_EXPIRED' } }, 403))
      .mockResolvedValueOnce(response({ csrf_token: 'csrf-token-second-1234' }))
      .mockResolvedValueOnce(response({ detail: { code: 'CSRF_TOKEN_EXPIRED' } }, 403));

    await expect(fetchApi('/api/auth/profile', { method: 'PATCH', body: '{}' })).rejects.toMatchObject({
      status: 403,
      code: 'CSRF_TOKEN_EXPIRED',
    });

    expect(global.fetch).toHaveBeenCalledTimes(4);
    expect((global.fetch as jest.Mock).mock.calls[1][1].headers.get('X-CSRF-Token'))
      .toBe('csrf-token-first-1234');
    expect((global.fetch as jest.Mock).mock.calls[3][1].headers.get('X-CSRF-Token'))
      .toBe('csrf-token-second-1234');
  });

  it('extrai detail.code tanto de detail quanto de error', () => {
    expect(getApiErrorCode({ detail: { code: 'AUTH_SESSION_REVOKED' } }))
      .toBe('AUTH_SESSION_REVOKED');
    expect(getApiErrorCode({ error: { code: 'RATE_LIMITER_UNAVAILABLE' } }))
      .toBe('RATE_LIMITER_UNAVAILABLE');
  });

  it('mantém ApiError com status HTTP quando o corpo usa detail textual', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ detail: 'Conflito de versão' }, 409));

    await expect(fetchApi('/api/manager/pa-results/entries/e1/correction')).rejects.toEqual(
      expect.objectContaining({
        status: 409,
        message: 'Conflito de versão',
      }),
    );
    await expect(fetchApi('/api/manager/pa-results/entries/e1/correction')).rejects
      .toBeInstanceOf(ApiError);
  });
});
