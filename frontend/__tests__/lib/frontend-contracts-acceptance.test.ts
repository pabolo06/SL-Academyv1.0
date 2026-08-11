import { aiApi, rosteringApi } from '@/lib/api/ai';
import { ApiError, fetchApi } from '@/lib/api/client';
import {
  clearClientSessionState,
  clearCsrfToken,
  getApiErrorCode,
} from '@/lib/api/client';
import { getCurrentUser, loginUser, logout } from '@/lib/auth';

jest.mock('@/lib/api/client', () => {
  const actual = jest.requireActual('@/lib/api/client');
  return {
    ...actual,
    fetchApi: jest.fn(),
    clearClientSessionState: jest.fn(),
    clearCsrfToken: jest.fn(),
    getApiErrorCode: jest.fn(actual.getApiErrorCode),
  };
});

const mockedFetchApi = jest.mocked(fetchApi);
const mockedClearClientSessionState = jest.mocked(clearClientSessionState);
const mockedClearCsrfToken = jest.mocked(clearCsrfToken);

const suggestionRequest = {
  source_type: 'cockpit' as const,
  team_id: 'team-1',
};

const summaryRequest = {
  source_type: 'doubt' as const,
  doubt_id: 'doubt-1',
  period_start: '2026-01-01',
  period_end: '2026-01-31',
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('adaptadores de IA e contratos snake_case', () => {
  it('enfileira sugestão gerencial com status aceito e idempotência explícita', async () => {
    mockedFetchApi.mockResolvedValueOnce({ task_id: 'task-1', status: 'queued' });

    await expect(aiApi.suggestManagerIntervention(suggestionRequest, 'suggestion-key'))
      .resolves.toEqual({ task_id: 'task-1', status: 'queued' });

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/ai/manager/intervention-suggestions',
      {
        method: 'POST',
        body: JSON.stringify(suggestionRequest),
        headers: { 'Idempotency-Key': 'suggestion-key' },
      },
    );
  });

  it('enfileira resumo sem inventar campos camelCase e mantém a chave do retry', async () => {
    mockedFetchApi.mockResolvedValueOnce({ task_id: 'task-2', status: 'queued' });

    await aiApi.summarizeManagerPatterns(summaryRequest, 'summary-key');

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/ai/manager/pattern-summary',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(summaryRequest),
        headers: { 'Idempotency-Key': 'summary-key' },
      }),
    );
    expect(JSON.stringify(mockedFetchApi.mock.calls[0][1])).not.toContain('periodStart');
  });

  it('polls a task pelo endpoint correto e propaga o AbortSignal', async () => {
    const controller = new AbortController();
    mockedFetchApi.mockResolvedValueOnce({ task_id: 'task-3', status: 'SUCCESS', result: {} });

    await aiApi.getManagerTask('task-3', controller.signal);

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/ai/task/task-3', {
      signal: controller.signal,
    });
  });

  it('remove campos extras das mensagens de rostering antes do envio', async () => {
    mockedFetchApi.mockResolvedValueOnce({ task_id: 'task-4', status: 'queued' });

    await rosteringApi.chat([
      { role: 'user', content: 'Resumo', id: 'message-1' } as never,
      { role: 'assistant', content: 'Resposta', created_at: '2026-01-01' } as never,
    ]);

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/rostering/chat', {
      method: 'POST',
      body: JSON.stringify({
        messages: [
          { role: 'user', content: 'Resumo' },
          { role: 'assistant', content: 'Resposta' },
        ],
      }),
    });
  });
});

describe('autenticação baseada em cookie', () => {
  it('faz login de médico com credentials include e aceitação de termos', async () => {
    const response = {
      user: {
        id: 'doctor-1',
        email: 'doctor@example.com',
        role: 'doctor',
        hospital_id: 'hospital-1',
      },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue(response),
    } as unknown as Response);
    global.fetch = fetchMock;

    const user = await loginUser('doctor', { email: 'doctor@example.com', password: 'secret' });

    expect(user).toMatchObject({ id: 'doctor-1', role: 'doctor', hospital_id: 'hospital-1' });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/login/medico'),
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({
          email: 'doctor@example.com',
          password: 'secret',
          accept_terms: true,
        }),
      }),
    );
  });

  it('preserva status e detail.code de credenciais inválidas', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: jest.fn().mockResolvedValue({
        detail: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Credenciais inválidas' },
      }),
    } as unknown as Response);

    await expect(loginUser('doctor', { email: 'doctor@example.com', password: 'wrong' }))
      .rejects.toMatchObject({
        status: 401,
        code: 'AUTH_INVALID_CREDENTIALS',
        message: 'Credenciais inválidas',
      });
  });

  it('converte apenas sessão inválida autorizada em usuário anônimo', async () => {
    mockedFetchApi.mockRejectedValueOnce(
      new ApiError(401, 'session revoked', undefined, 'AUTH_SESSION_REVOKED'),
    );

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it('propaga indisponibilidade de sessão em vez de tratá-la como logout', async () => {
    const error = new ApiError(503, 'session store unavailable', undefined, 'AUTH_SESSION_REVOCATION_UNAVAILABLE');
    mockedFetchApi.mockRejectedValueOnce(error);

    await expect(getCurrentUser()).rejects.toBe(error);
  });

  it('limpa a sessão somente após logout confirmado e não adiciona idempotência', async () => {
    mockedFetchApi.mockResolvedValueOnce({ success: true });

    await logout();

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
      skipIdempotencyKey: true,
    });
    expect(mockedClearClientSessionState).toHaveBeenCalledTimes(1);
  });

  it('limpa a sessão após 401 com código de revogação autorizado', async () => {
    mockedFetchApi.mockRejectedValueOnce(
      new ApiError(401, 'session revoked', undefined, 'AUTH_SESSION_REVOKED'),
    );

    await expect(logout()).resolves.toBeUndefined();

    expect(mockedClearClientSessionState).toHaveBeenCalledTimes(1);
    expect(mockedClearCsrfToken).not.toHaveBeenCalled();
  });

  it('preserva a sessão quando logout falha por dependência', async () => {
    mockedFetchApi.mockRejectedValueOnce(
      new ApiError(503, 'unavailable', undefined, 'AUTH_SESSION_REVOCATION_UNAVAILABLE'),
    );

    await expect(logout()).rejects.toMatchObject({ status: 503 });
    expect(mockedClearClientSessionState).not.toHaveBeenCalled();
  });

  it('mantém a extração do detail.code compatível com envelopes do backend', () => {
    expect(getApiErrorCode({ detail: { code: 'CSRF_TOKEN_EXPIRED' } }))
      .toBe('CSRF_TOKEN_EXPIRED');
    expect(getApiErrorCode({ error: { code: 'AI_QUEUE_UNAVAILABLE' } }))
      .toBe('AI_QUEUE_UNAVAILABLE');
  });
});
