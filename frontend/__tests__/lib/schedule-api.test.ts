import { scheduleApi } from '@/lib/api/schedule';
import { ApiError } from '@/lib/api/client';

function response(body: unknown, status: number, headers = new Headers()): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
    headers,
  } as unknown as Response;
}

describe('scheduleApi.exportBilling', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    document.cookie = 'sl_session_presence=; path=/; max-age=0';
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('requests the binary export through the proxy with only year and month', async () => {
    const workbook = new Blob(['xlsx-content']);
    const binaryResponse = {
      ...response(undefined, 200, new Headers({
        'Content-Disposition': 'attachment; filename="escala-faturamento-2028-02.xlsx"',
      })),
      blob: jest.fn().mockResolvedValue(workbook),
    } as unknown as Response;
    global.fetch = jest.fn().mockResolvedValue(binaryResponse);

    await expect(scheduleApi.exportBilling({ year: 2028, month: 2 })).resolves.toEqual({
      kind: 'file',
      blob: workbook,
      filename: 'escala-faturamento-2028-02.xlsx',
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/schedule/export/billing?year=2028&month=2',
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );
    expect(JSON.stringify((global.fetch as jest.Mock).mock.calls[0])).not.toContain('hospital');
    expect((binaryResponse.blob as jest.Mock)).toHaveBeenCalledTimes(1);
  });

  it('returns no_data for 204 without reading or creating a file body', async () => {
    const emptyResponse = {
      ...response(undefined, 204),
      blob: jest.fn(),
    } as unknown as Response;
    global.fetch = jest.fn().mockResolvedValue(emptyResponse);

    await expect(scheduleApi.exportBilling({ year: 2028, month: 2 })).resolves.toEqual({
      kind: 'no_data',
    });

    expect(emptyResponse.blob).not.toHaveBeenCalled();
  });

  it('preserves the row limit message without returning a file', async () => {
    const errorResponse = response({
      detail: {
        code: 'EXPORT_ROW_LIMIT_EXCEEDED',
        message: 'A competência excede o limite de exportação.',
      },
    }, 422);
    global.fetch = jest.fn().mockResolvedValue(errorResponse);

    await expect(scheduleApi.exportBilling({ year: 2028, month: 2 })).rejects.toMatchObject({
      status: 422,
      code: 'EXPORT_ROW_LIMIT_EXCEEDED',
      message: 'A competência excede o limite de exportação.',
    });
    expect(errorResponse.json).toHaveBeenCalledTimes(1);
  });

  it('clears the session and notifies listeners for an invalid session response', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    document.cookie = 'sl_session_presence=1; path=/';
    global.fetch = jest.fn().mockResolvedValue(response({
      detail: { code: 'AUTH_SESSION_INVALID', message: 'Session expired' },
    }, 401));

    await expect(scheduleApi.exportBilling({ year: 2028, month: 2 })).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_SESSION_INVALID',
    });

    expect(document.cookie).not.toContain('sl_session_presence=1');
    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'sl-academy:session-expired' }));
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [503, 'RATE_LIMITER_UNAVAILABLE'],
    [500, 'INTERNAL_ERROR'],
  ])('converts HTTP %i responses to ApiError', async (status, code) => {
    global.fetch = jest.fn().mockResolvedValue(response({
      detail: { code, message: `Failure ${status}` },
    }, status));

    try {
      await scheduleApi.exportBilling({ year: 2028, month: 2 });
      fail('Expected exportBilling to reject');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toEqual(expect.objectContaining({
        status,
        code,
        message: `Failure ${status}`,
      }));
    }
  });

  it('converts the fixed 15 second timeout to ApiError 408', async () => {
    jest.useFakeTimers();
    const timeoutSpy = jest.spyOn(global, 'setTimeout');
    global.fetch = jest.fn().mockImplementation((_url: string, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        }, { once: true });
      }),
    );

    const result = scheduleApi.exportBilling({ year: 2028, month: 2 });
    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 15000);
    jest.advanceTimersByTime(15000);

    try {
      await result;
      fail('Expected exportBilling to reject');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toEqual(expect.objectContaining({
        status: 408,
        message: 'Request timeout',
      }));
    }
  });
});
