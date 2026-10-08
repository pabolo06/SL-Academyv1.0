import type { ImportPreviewApi } from '@/types/on_call';
import {
  ON_CALL_IMPORT_CLIENT_TIMEOUT_MS,
  isImportTimeoutError,
  onCallApi,
} from '@/lib/api/on_call';
import { ApiError, fetchApi } from '@/lib/api/client';

jest.mock('@/lib/api/client', () => ({
  ...jest.requireActual('@/lib/api/client'),
  fetchApi: jest.fn(),
}));

const mockedFetchApi = fetchApi as jest.MockedFunction<typeof fetchApi>;

const previewApi: ImportPreviewApi = {
  status: 'preview_ready',
  file_type: 'csv',
  interpretation: { sheet_name: null, encoding: 'utf-8-sig', delimiter: ';' },
  total_rows: 2,
  valid_rows: 1,
  error_rows: 1,
  valid_lines: [{
    source_line: 2,
    specialty: 'Cardiologia',
    contact: 'Dra. Ana',
    phone: '+5511999998888',
    date_short: '01/10/2026',
    date_long: 'quinta-feira, 1 de outubro de 2026',
    shift: null,
    starts_at: '2026-10-01T16:00:00-03:00',
    ends_at: '2026-10-02T08:00:00-03:00',
    notes: 'nota',
  }],
  line_errors: [{
    source_line: 3,
    field: 'contato',
    code: 'CONTACT_NOT_FOUND',
    message: 'Contato não encontrado',
    received_value: 'Dr. Ninguém',
  }],
  error_groups: [{
    code: 'CONTACT_NOT_FOUND',
    message: 'Contato não encontrado',
    source_lines: [3],
    received_values: ['Dr. Ninguém'],
  }],
  missing_specialties: [],
  missing_contacts: [{ specialty: 'Cardiologia', contact: 'Dr. Ninguém' }],
  preview_receipt: 'receipt-1',
};

function sentForm(callIndex = 0): FormData {
  return mockedFetchApi.mock.calls[callIndex]?.[1]?.body as FormData;
}

describe('onCallApi import methods', () => {
  const file = new File(['conteudo'], 'escala.csv', { type: 'text/csv' });

  beforeEach(() => mockedFetchApi.mockReset());

  it('maps every snake_case preview field, including a 200 preview that carries line errors', async () => {
    mockedFetchApi.mockResolvedValue(previewApi);

    await expect(onCallApi.requestImportPreview(file)).resolves.toEqual({
      status: 'preview_ready',
      fileType: 'csv',
      interpretation: { sheetName: null, encoding: 'utf-8-sig', delimiter: ';' },
      totalRows: 2,
      validRows: 1,
      errorRows: 1,
      validLines: [{
        sourceLine: 2,
        specialty: 'Cardiologia',
        contact: 'Dra. Ana',
        phone: '+5511999998888',
        dateShort: '01/10/2026',
        dateLong: 'quinta-feira, 1 de outubro de 2026',
        shift: null,
        startsAt: '2026-10-01T16:00:00-03:00',
        endsAt: '2026-10-02T08:00:00-03:00',
        notes: 'nota',
      }],
      lineErrors: [{
        sourceLine: 3,
        field: 'contato',
        code: 'CONTACT_NOT_FOUND',
        message: 'Contato não encontrado',
        receivedValue: 'Dr. Ninguém',
      }],
      errorGroups: [{
        code: 'CONTACT_NOT_FOUND',
        message: 'Contato não encontrado',
        sourceLines: [3],
        receivedValues: ['Dr. Ninguém'],
      }],
      missingSpecialties: [],
      missingContacts: [{ specialty: 'Cardiologia', contact: 'Dr. Ninguém' }],
      previewReceipt: 'receipt-1',
    });
  });

  it('distinguishes the sheet selection response and sends the explicit sheet name', async () => {
    mockedFetchApi.mockResolvedValue({
      status: 'sheet_selection_required',
      sheet_names: ['Vazia', 'Escala'],
      file_type: 'xlsx',
    });

    await expect(onCallApi.requestImportPreview(file, 'Escala')).resolves.toEqual({
      status: 'sheet_selection_required',
      sheetNames: ['Vazia', 'Escala'],
      fileType: 'xlsx',
    });
    expect(sentForm().get('sheet_name')).toBe('Escala');
  });

  it('posts multipart without a manual Content-Type, client key or tenant fields, using the import timeout', async () => {
    mockedFetchApi.mockResolvedValueOnce(previewApi).mockResolvedValueOnce({ created_count: 3 });

    await onCallApi.requestImportPreview(file);
    await expect(onCallApi.confirmImport(file, 'receipt-1')).resolves.toEqual({
      status: 'confirmed',
      createdCount: 3,
    });

    for (const [endpoint, options] of mockedFetchApi.mock.calls) {
      expect(endpoint).toMatch(/^\/api\/on-call\/import\/(preview|confirm)$/);
      expect(options).toMatchObject({
        method: 'POST',
        timeoutMs: ON_CALL_IMPORT_CLIENT_TIMEOUT_MS,
        skipIdempotencyKey: true,
      });
      expect(options?.headers).toBeUndefined();
      expect(options?.body).toBeInstanceOf(FormData);
    }
    expect(sentForm(0).has('sheet_name')).toBe(false);
    expect(Array.from(sentForm(1).keys()).sort()).toEqual(['file', 'preview_receipt']);
    expect(sentForm(1).get('preview_receipt')).toBe('receipt-1');
    expect(sentForm(1).get('file')).toBeInstanceOf(File);
  });

  it('models every retry-preview variant', async () => {
    mockedFetchApi
      .mockResolvedValueOnce({ ...previewApi, error_rows: 0, line_errors: [], preview_receipt: 'receipt-2' })
      .mockResolvedValueOnce({ status: 'completed', code: 'IMPORT_OPERATION_COMPLETED', created_count: 4 })
      .mockResolvedValueOnce({
        status: 'not_found',
        code: 'IMPORT_OPERATION_NOT_FOUND',
        message: 'Nenhuma reserva',
      });

    await expect(onCallApi.retryImportPreview(file, 'receipt-1')).resolves.toMatchObject({
      status: 'preview_ready',
      previewReceipt: 'receipt-2',
    });
    await expect(onCallApi.retryImportPreview(file, 'receipt-1')).resolves.toEqual({
      status: 'completed',
      code: 'IMPORT_OPERATION_COMPLETED',
      createdCount: 4,
    });
    await expect(onCallApi.retryImportPreview(file, 'receipt-1')).resolves.toEqual({
      status: 'not_found',
      code: 'IMPORT_OPERATION_NOT_FOUND',
      message: 'Nenhuma reserva',
    });
    expect(mockedFetchApi.mock.calls.every(([endpoint, options]) =>
      endpoint === '/api/on-call/import/retry-preview'
      && options?.timeoutMs === ON_CALL_IMPORT_CLIENT_TIMEOUT_MS)).toBe(true);
  });

  it('keeps stable confirmation error codes on the shared error contract', async () => {
    for (const code of ['PREVIEW_DIVERGED', 'PREVIEW_RECEIPT_EXPIRED', 'IMPORT_OPERATION_PENDING']) {
      mockedFetchApi.mockRejectedValueOnce(new ApiError(409, 'texto livre', undefined, code));
      await expect(onCallApi.confirmImport(file, 'receipt-1')).rejects.toMatchObject({ code });
    }
  });

  it('tells a client timeout apart from a server 408 or other failures', () => {
    expect(isImportTimeoutError(new ApiError(408, 'Request timeout'))).toBe(true);
    expect(isImportTimeoutError(new ApiError(408, 'x', undefined, 'ai_validation_timeout'))).toBe(false);
    expect(isImportTimeoutError(new ApiError(503, 'Service unavailable'))).toBe(false);
    expect(isImportTimeoutError(new Error('Request timeout'))).toBe(false);
  });

  it('does not change the timeout of the other on-call calls', async () => {
    mockedFetchApi.mockResolvedValue({ created_count: 1 });
    await onCallApi.createAssignmentsBulk({ contact_id: 'c', dates: ['2026-10-01'], shift_ids: ['s'] }, 'k');
    expect(mockedFetchApi.mock.calls[0]?.[1]).not.toHaveProperty('timeoutMs');
  });
});

describe('onCallApi.downloadImportTemplate', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('reads the authenticated XLSX as a Blob and takes the filename from Content-Disposition', async () => {
    const blob = new Blob(['xlsx'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const json = jest.fn();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Disposition': 'attachment; filename="modelo-sobreaviso.xlsx"' }),
      blob: jest.fn().mockResolvedValue(blob),
      json,
    });

    await expect(onCallApi.downloadImportTemplate()).resolves.toEqual({
      blob,
      filename: 'modelo-sobreaviso.xlsx',
    });
    expect(global.fetch).toHaveBeenCalledWith('/api/on-call/import/template', expect.objectContaining({
      method: 'GET',
      credentials: 'include',
    }));
    expect(json).not.toHaveBeenCalled();
  });

  it('aborts with the import timeout, not the 15 s default', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as unknown as typeof fetch;

    const download = onCallApi.downloadImportTemplate();
    const settled = jest.fn();
    download.then(settled, settled);

    await jest.advanceTimersByTimeAsync(15_000);
    expect(settled).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(ON_CALL_IMPORT_CLIENT_TIMEOUT_MS - 15_000);
    await expect(download).rejects.toMatchObject({ status: 408 });
  });
});

describe('fetchApi global default', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('still aborts ordinary calls after 15 s', async () => {
    const { fetchApi: realFetchApi } = jest.requireActual('@/lib/api/client') as {
      fetchApi: typeof fetchApi;
    };
    jest.useFakeTimers();
    global.fetch = jest.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as unknown as typeof fetch;

    const request = realFetchApi('/api/on-call/now');
    const assertion = expect(request).rejects.toMatchObject({ status: 408 });
    await jest.advanceTimersByTimeAsync(15_000);
    await assertion;
  });
});
