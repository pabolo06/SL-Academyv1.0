/**
 * Contratos da importação de escala de sobreaviso por planilha.
 *
 * Os tipos `*Api` espelham o JSON em snake_case devolvido pelo backend; os
 * demais são o domínio em camelCase consumido pela tela do gestor. A prévia é
 * sempre a decisão do servidor: nenhum campo aqui é derivado no navegador.
 */

export type ImportFileType = 'csv' | 'xlsx';
export type ImportEncoding = 'utf-8' | 'utf-8-sig' | 'cp1252' | 'latin-1';
export type ImportDelimiter = ',' | ';';

// ── Transporte (snake_case) ──────────────────────────────────────────────────

export interface ImportInterpretationApi {
  sheet_name: string | null;
  encoding: ImportEncoding | null;
  delimiter: ImportDelimiter | null;
}

export interface ImportValidLineApi {
  source_line: number;
  specialty: string;
  contact: string;
  phone: string | null;
  date_short: string;
  date_long: string;
  shift: string | null;
  starts_at: string;
  ends_at: string;
  notes: string | null;
}

export interface ImportLineErrorApi {
  source_line: number;
  field: string;
  code: string;
  message: string;
  received_value: string | null;
}

export interface ImportErrorGroupApi {
  code: string;
  message: string;
  source_lines: number[];
  received_values: string[];
}

export interface ImportMissingContactApi {
  specialty: string;
  contact: string;
}

export interface ImportSheetSelectionApi {
  status: 'sheet_selection_required';
  sheet_names: string[];
  file_type: 'xlsx';
}

export interface ImportPreviewApi {
  status: 'preview_ready';
  file_type: ImportFileType;
  interpretation: ImportInterpretationApi;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  valid_lines: ImportValidLineApi[];
  line_errors: ImportLineErrorApi[];
  error_groups: ImportErrorGroupApi[];
  missing_specialties: string[];
  missing_contacts: ImportMissingContactApi[];
  preview_receipt: string;
}

export interface ImportConfirmationApi {
  created_count: number;
}

export interface ImportRecoveryCompletedApi {
  status: 'completed';
  code: 'IMPORT_OPERATION_COMPLETED';
  created_count: number;
}

export interface ImportRecoveryNotFoundApi {
  status: 'not_found';
  code: 'IMPORT_OPERATION_NOT_FOUND';
  message: string;
}

// ── Domínio (camelCase) ──────────────────────────────────────────────────────

export interface ImportInterpretation {
  sheetName: string | null;
  encoding: ImportEncoding | null;
  delimiter: ImportDelimiter | null;
}

export interface ImportValidLine {
  sourceLine: number;
  specialty: string;
  contact: string;
  phone: string | null;
  dateShort: string;
  dateLong: string;
  shift: string | null;
  startsAt: string;
  endsAt: string;
  notes: string | null;
}

export interface ImportLineError {
  sourceLine: number;
  field: string;
  code: string;
  message: string;
  receivedValue: string | null;
}

export interface ImportErrorGroup {
  code: string;
  message: string;
  sourceLines: number[];
  receivedValues: string[];
}

export interface ImportMissingContact {
  specialty: string;
  contact: string;
}

export interface ImportSheetSelection {
  status: 'sheet_selection_required';
  sheetNames: string[];
  fileType: 'xlsx';
}

export interface ImportPreview {
  status: 'preview_ready';
  fileType: ImportFileType;
  interpretation: ImportInterpretation;
  totalRows: number;
  validRows: number;
  errorRows: number;
  validLines: ImportValidLine[];
  lineErrors: ImportLineError[];
  errorGroups: ImportErrorGroup[];
  missingSpecialties: string[];
  missingContacts: ImportMissingContact[];
  previewReceipt: string;
}

export interface ImportConfirmation {
  status: 'confirmed';
  createdCount: number;
}

export interface ImportRecoveryCompleted {
  status: 'completed';
  code: 'IMPORT_OPERATION_COMPLETED';
  createdCount: number;
}

export interface ImportRecoveryNotFound {
  status: 'not_found';
  code: 'IMPORT_OPERATION_NOT_FOUND';
  message: string;
}

/** Resposta de `requestImportPreview`: escolha de aba ou prévia pronta. */
export type ImportPreviewResult = ImportSheetSelection | ImportPreview;

/** Resposta de `retryImportPreview`: nova prévia, operação concluída ou ausente. */
export type ImportRecoveryResult = ImportPreview | ImportRecoveryCompleted | ImportRecoveryNotFound;

/** Códigos estáveis de erro HTTP da confirmação tratados pela interface. */
export type ImportConfirmErrorCode =
  | 'PREVIEW_DIVERGED'
  | 'PREVIEW_RECEIPT_EXPIRED'
  | 'IMPORT_OPERATION_PENDING';

export interface ImportTemplateFile {
  blob: Blob;
  filename: string;
}
