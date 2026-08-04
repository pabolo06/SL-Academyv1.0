jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn() } },
  isSupabaseConfigured: jest.fn(() => false),
}));

import { fetchApi } from '@/lib/api/client';

function errorResponse(body: unknown, status: number): Response {
  return {
    ok: false,
    status,
    json: jest.fn().mockResolvedValue(body),
    headers: new Headers(),
  } as unknown as Response;
}

describe('fetchApi contratos de erro usados por Resultados do PA', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('lê detail textual do FastAPI', async () => {
    global.fetch = jest.fn().mockResolvedValue(errorResponse({ detail: 'Conflito de versão' }, 409));

    await expect(fetchApi('/api/manager/pa-results/entries/e1/correction')).rejects.toMatchObject({
      status: 409,
      message: 'Conflito de versão',
    });
  });

  it('lê detail objeto com message do FastAPI', async () => {
    global.fetch = jest.fn().mockResolvedValue(errorResponse({ detail: { message: 'Contexto inválido', errors: [] } }, 422));

    await expect(fetchApi('/api/manager/pa-results/entries')).rejects.toMatchObject({
      status: 422,
      message: 'Contexto inválido',
    });
  });
});
