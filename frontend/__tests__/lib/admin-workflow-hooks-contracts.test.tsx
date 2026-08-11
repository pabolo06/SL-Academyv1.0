import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiError, fetchApi } from '@/lib/api/client';
import {
  useDeleteAccount,
  usePurgeDeletedRecords,
  useUpdateUser,
} from '@/lib/hooks/useAdminWorkflows';

jest.mock('@/lib/api/client', () => {
  const actual = jest.requireActual('@/lib/api/client');
  return { ...actual, fetchApi: jest.fn() };
});

const mockedFetchApi = jest.mocked(fetchApi);

describe('hooks de workflows administrativos', () => {
  beforeEach(() => {
    mockedFetchApi.mockReset();
  });

  it('mantém loading durante a exclusão e usa DELETE sem sucesso otimista', async () => {
    let resolveDelete: (value: { success: boolean; message: string }) => void = () => undefined;
    mockedFetchApi.mockReturnValueOnce(new Promise((resolve) => {
      resolveDelete = resolve;
    }));

    const rendered = renderHook(() => useDeleteAccount());
    let deletePromise: Promise<unknown> | undefined;
    act(() => {
      deletePromise = rendered.result.current.execute();
    });

    await waitFor(() => expect(rendered.result.current.isLoading).toBe(true));
    expect(rendered.result.current.error).toBeNull();

    await act(async () => {
      resolveDelete({ success: true, message: 'deleted' });
      await deletePromise;
    });

    expect(rendered.result.current.isLoading).toBe(false);
    expect(mockedFetchApi).toHaveBeenCalledWith('/api/auth/me', {
      method: 'DELETE',
      expectedStatus: 200,
    });
  });

  it('expõe o erro de exclusão e encerra loading sem simular conclusão', async () => {
    const cause = new ApiError(503, 'AUTH_SESSION_REVOCATION_UNAVAILABLE');
    mockedFetchApi.mockRejectedValueOnce(cause);
    const rendered = renderHook(() => useDeleteAccount());

    await act(async () => {
      await expect(rendered.result.current.execute()).rejects.toBe(cause);
    });

    expect(rendered.result.current.error).toBe(cause);
    expect(rendered.result.current.isLoading).toBe(false);
  });

  it('envia somente campos alterados em snake_case após confirmação do backend', async () => {
    mockedFetchApi.mockResolvedValueOnce({ status: 'updated', user_id: 'user-1' });
    const rendered = renderHook(() => useUpdateUser());

    await act(async () => {
      await rendered.result.current.execute('user-1', {
        full_name: 'Ana Silva',
        is_focal_point: true,
      });
    });

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/admin/users/user-1', {
      method: 'PATCH',
      body: JSON.stringify({ full_name: 'Ana Silva', is_focal_point: true }),
      expectedStatus: 200,
    });
    expect(rendered.result.current.error).toBeNull();
  });

  it('rejeita alteração vazia ou nula antes de chamar o backend', async () => {
    const rendered = renderHook(() => useUpdateUser());

    await act(async () => {
      await expect(rendered.result.current.execute('user-1', {})).rejects.toMatchObject({
        status: 422,
      });
    });
    await act(async () => {
      await expect(rendered.result.current.execute('user-1', { full_name: null } as never)).rejects
        .toMatchObject({ status: 422 });
    });

    expect(mockedFetchApi).not.toHaveBeenCalled();
  });

  it('separa preview e execução destrutiva nos dois contratos de purge', async () => {
    mockedFetchApi
      .mockResolvedValueOnce({ dry_run: true, total_purged: 2, purged_by_table: { users: 2 } })
      .mockResolvedValueOnce({ dry_run: false, total_purged: 2, purged_by_table: { users: 2 } });
    const rendered = renderHook(() => usePurgeDeletedRecords());

    await act(async () => {
      await rendered.result.current.preview('purge-deleted');
    });
    await act(async () => {
      await rendered.result.current.execute('purge-deleted');
    });

    expect(mockedFetchApi).toHaveBeenNthCalledWith(1, '/api/admin/purge-deleted?dry_run=true', {
      method: 'POST',
      body: JSON.stringify({ confirm: false }),
    });
    expect(mockedFetchApi).toHaveBeenNthCalledWith(2, '/api/admin/purge-deleted?dry_run=false', {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    });
    expect(rendered.result.current.lastResponse).toMatchObject({ dry_run: false, total_purged: 2 });
  });
});
