import {
  OnCallAssignment,
  OnCallAssignmentsBulkInput,
  OnCallAssignmentsBulkResponse,
  OnCallContact,
  OnCallNowResponse,
  OnCallRosterResponse,
  OnCallSpecialty,
} from '@/types';
import type {
  ImportConfirmation,
  ImportConfirmationApi,
  ImportPreview,
  ImportPreviewApi,
  ImportPreviewResult,
  ImportRecoveryCompletedApi,
  ImportRecoveryNotFoundApi,
  ImportRecoveryResult,
  ImportSheetSelectionApi,
  ImportTemplateFile,
} from '@/types/on_call';
import { ApiError, createApiErrorFromResponse, fetchApi } from './client';
import { buildQueryString } from './query';
import { getBillingExportFilename } from './schedule';

const DEFAULT_ON_CALL_IMPORT_CLIENT_TIMEOUT_MS = 60_000;

/**
 * Timeout público das quatro chamadas da importação, derivado do relatório de
 * capacidade do backend. Nunca pode ficar abaixo da duração real da
 * confirmação: o servidor concluiria a gravação com a tela mostrando erro.
 * Não altera os 15 s padrão de `fetchApi` das demais chamadas.
 */
export const ON_CALL_IMPORT_CLIENT_TIMEOUT_MS = (() => {
  const configured = Number(process.env.NEXT_PUBLIC_ON_CALL_IMPORT_CLIENT_TIMEOUT_MS);
  return Number.isInteger(configured) && configured > 0
    ? configured
    : DEFAULT_ON_CALL_IMPORT_CLIENT_TIMEOUT_MS;
})();

const IMPORT_TEMPLATE_FALLBACK_FILENAME = 'modelo-sobreaviso.xlsx';

function adaptImportPreview(response: ImportPreviewApi): ImportPreview {
  return {
    status: 'preview_ready',
    fileType: response.file_type,
    interpretation: {
      sheetName: response.interpretation.sheet_name,
      encoding: response.interpretation.encoding,
      delimiter: response.interpretation.delimiter,
    },
    totalRows: response.total_rows,
    validRows: response.valid_rows,
    errorRows: response.error_rows,
    validLines: response.valid_lines.map((line) => ({
      sourceLine: line.source_line,
      specialty: line.specialty,
      contact: line.contact,
      phone: line.phone,
      dateShort: line.date_short,
      dateLong: line.date_long,
      shift: line.shift,
      startsAt: line.starts_at,
      endsAt: line.ends_at,
      notes: line.notes,
    })),
    lineErrors: response.line_errors.map((error) => ({
      sourceLine: error.source_line,
      field: error.field,
      code: error.code,
      message: error.message,
      receivedValue: error.received_value,
    })),
    errorGroups: response.error_groups.map((group) => ({
      code: group.code,
      message: group.message,
      sourceLines: group.source_lines,
      receivedValues: group.received_values,
    })),
    missingSpecialties: response.missing_specialties,
    missingContacts: response.missing_contacts.map((contact) => ({
      specialty: contact.specialty,
      contact: contact.contact,
    })),
    previewReceipt: response.preview_receipt,
  };
}

function importFormData(file: File, fields: Record<string, string | undefined>): FormData {
  const formData = new FormData();
  formData.append('file', file);
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) formData.append(name, value);
  }
  return formData;
}

/** Envio multipart: `fetchApi` não define Content-Type para FormData e a chave
 * de idempotência da importação é derivada no servidor, nunca pelo cliente. */
function postImportForm<T>(endpoint: string, formData: FormData): Promise<T> {
  return fetchApi<T>(endpoint, {
    method: 'POST',
    body: formData,
    timeoutMs: ON_CALL_IMPORT_CLIENT_TIMEOUT_MS,
    skipIdempotencyKey: true,
  });
}

function isAbortError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException)
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError';
}

async function downloadImportTemplate(): Promise<ImportTemplateFile> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ON_CALL_IMPORT_CLIENT_TIMEOUT_MS);
  try {
    const response = await fetch('/api/on-call/import/template', {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw await createApiErrorFromResponse(response);
    }
    return {
      blob: await response.blob(),
      filename: getBillingExportFilename(
        response.headers.get('Content-Disposition'),
        IMPORT_TEMPLATE_FALLBACK_FILENAME,
      ),
    };
  } catch (error: unknown) {
    if (error instanceof ApiError) throw error;
    if (isAbortError(error)) throw new ApiError(408, 'Request timeout');
    throw new ApiError(503, 'Service unavailable');
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Timeout do cliente: o servidor pode ter concluído, o resultado é desconhecido. */
export function isImportTimeoutError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 408 && !error.code;
}

const importMethods = {
  downloadImportTemplate,

  requestImportPreview: async (
    file: File,
    sheetName?: string,
  ): Promise<ImportPreviewResult> => {
    const response = await postImportForm<ImportSheetSelectionApi | ImportPreviewApi>(
      '/api/on-call/import/preview',
      importFormData(file, { sheet_name: sheetName }),
    );
    if (response.status === 'sheet_selection_required') {
      return {
        status: 'sheet_selection_required',
        sheetNames: response.sheet_names,
        fileType: response.file_type,
      };
    }
    // Erros de linha chegam com 200: são prévia, não falha de transporte.
    return adaptImportPreview(response);
  },

  confirmImport: async (file: File, previewReceipt: string): Promise<ImportConfirmation> => {
    const response = await postImportForm<ImportConfirmationApi>(
      '/api/on-call/import/confirm',
      importFormData(file, { preview_receipt: previewReceipt }),
    );
    return { status: 'confirmed', createdCount: response.created_count };
  },

  retryImportPreview: async (
    file: File,
    previewReceipt: string,
  ): Promise<ImportRecoveryResult> => {
    const response = await postImportForm<
      ImportPreviewApi | ImportRecoveryCompletedApi | ImportRecoveryNotFoundApi
    >('/api/on-call/import/retry-preview', importFormData(file, { preview_receipt: previewReceipt }));
    if (response.status === 'completed') {
      return {
        status: 'completed',
        code: 'IMPORT_OPERATION_COMPLETED',
        createdCount: response.created_count,
      };
    }
    if (response.status === 'not_found') {
      return { status: 'not_found', code: 'IMPORT_OPERATION_NOT_FOUND', message: response.message };
    }
    return adaptImportPreview(response);
  },
};

export interface OnCallContactInput {
  specialty_id?: string;
  full_name?: string;
  /** Aceita o formato digitado — (11) 99999-8888 — o backend normaliza para E.164. */
  phone?: string;
  crm?: string | null;
  notes?: string | null;
  profile_id?: string | null;
  is_active?: boolean;
}

export interface OnCallAssignmentInput {
  contact_id?: string;
  starts_at?: string;
  ends_at?: string;
  notes?: string | null;
}

export const onCallApi = {
  getNow: (options: RequestInit = {}) =>
    fetchApi<OnCallNowResponse>('/api/on-call/now', options),

  getRoster: (start?: string, end?: string, options: RequestInit = {}) =>
    fetchApi<OnCallRosterResponse>(
      `/api/on-call/roster${buildQueryString({ start, end })}`,
      options
    ),

  getSpecialties: (options: RequestInit = {}) =>
    fetchApi<{ specialties: OnCallSpecialty[] }>('/api/on-call/specialties', options),

  createSpecialty: (data: { name: string; position?: number }) =>
    fetchApi<OnCallSpecialty>('/api/on-call/specialties', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSpecialty: (id: string, data: Partial<OnCallSpecialty>) =>
    fetchApi<OnCallSpecialty>(`/api/on-call/specialties/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteSpecialty: (id: string) =>
    fetchApi<void>(`/api/on-call/specialties/${id}`, { method: 'DELETE' }),

  getContacts: (specialtyId?: string, options: RequestInit = {}) =>
    fetchApi<{ contacts: OnCallContact[] }>(
      `/api/on-call/contacts${buildQueryString({ specialty_id: specialtyId })}`,
      options
    ),

  createContact: (data: OnCallContactInput) =>
    fetchApi<OnCallContact>('/api/on-call/contacts', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateContact: (id: string, data: OnCallContactInput) =>
    fetchApi<OnCallContact>(`/api/on-call/contacts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteContact: (id: string) =>
    fetchApi<void>(`/api/on-call/contacts/${id}`, { method: 'DELETE' }),

  createAssignment: (data: OnCallAssignmentInput) =>
    fetchApi<OnCallAssignment>('/api/on-call/assignments', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  createAssignmentsBulk: (
    input: OnCallAssignmentsBulkInput,
    idempotencyKey: string,
  ) =>
    fetchApi<OnCallAssignmentsBulkResponse>('/api/on-call/assignments/bulk', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(input),
    }),

  updateAssignment: (id: string, data: OnCallAssignmentInput) =>
    fetchApi<OnCallAssignment>(`/api/on-call/assignments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteAssignment: (id: string) =>
    fetchApi<void>(`/api/on-call/assignments/${id}`, { method: 'DELETE' }),

  ...importMethods,
};

/** Formata E.164 para leitura: +5511999998888 → (11) 99999-8888. */
export function formatPhone(e164: string): string {
  const br = e164.match(/^\+55(\d{2})(\d{4,5})(\d{4})$/);
  if (br) return `(${br[1]}) ${br[2]}-${br[3]}`;
  return e164;
}

/** Link de WhatsApp: wa.me exige o número sem o '+'. */
export function whatsappLink(e164: string): string {
  return `https://wa.me/${e164.replace(/\D/g, '')}`;
}
