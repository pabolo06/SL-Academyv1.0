'use client';

import { useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, FileSpreadsheet, RefreshCw, Upload } from 'lucide-react';
import { ApiError, isImportTimeoutError, onCallApi } from '@/lib/api';
import type { ImportPreview, ImportValidLine } from '@/types/on_call';

/**
 * Terceiro fluxo de lançamento do sobreaviso: importação por planilha.
 *
 * O arquivo fica só em memória. Toda interpretação, resolução e validação é do
 * servidor; o painel apenas exibe a prévia devolvida e nunca confirma sozinho.
 */

const VALID_LINES_PAGE_SIZE = 50;

type BlockedState = 'expired' | 'diverged' | 'pending' | 'unknown' | 'not_found' | null;

interface OnCallImportPanelProps {
  onImportSuccess: (createdCount: number) => void | Promise<void>;
}

const DELIMITER_LABELS: Record<string, string> = {
  ',': 'vírgula',
  ';': 'ponto e vírgula',
};

function weekday(dateLong: string): string {
  return dateLong.split(',')[0]?.trim() ?? '';
}

/** Hora local já materializada pelo servidor (ISO com offset do hospital). */
function isoLocalTime(iso: string): string {
  return iso.slice(11, 16);
}

function formatLinePeriod(line: ImportValidLine): string {
  const nextDay = line.endsAt.slice(0, 10) !== line.startsAt.slice(0, 10);
  return `${isoLocalTime(line.startsAt)} – ${isoLocalTime(line.endsAt)}${nextDay ? ' (+1 dia)' : ''}`;
}

function getDateRangeSummary(lines: ImportValidLine[]): string | null {
  if (lines.length === 0) return null;
  const ordered = [...lines].sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  return `${first.dateShort} (${weekday(first.dateLong)}) a ${last.dateShort} (${weekday(last.dateLong)})`;
}

function getTransportErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 413) return 'O arquivo excede o limite de 10 MB.';
    if (error.status === 429 && error.retryAfterSeconds) {
      return `Muitas tentativas seguidas. Tente novamente em ${error.retryAfterSeconds}s.`;
    }
    if (error.message && error.message !== 'Request failed') return error.message;
  }
  return fallback;
}

const BLOCKED_MESSAGES: Record<Exclude<BlockedState, null>, string> = {
  expired:
    'A conferência expirou e nada foi gravado. Refaça a conferência do mesmo arquivo para continuar.',
  diverged:
    'O arquivo ou os cadastros mudaram desde a conferência e nada foi gravado. Confira o arquivo novamente.',
  pending:
    'A importação deste arquivo pode já ter sido gravada. Atualize e confira a escala abaixo antes de decidir.',
  unknown:
    'Não recebemos a resposta a tempo e o resultado é desconhecido: a importação pode ter sido gravada ou não. Atualize e confira a escala antes de qualquer nova tentativa.',
  not_found:
    'Nenhuma importação anterior foi encontrada para esta conferência. Refaça a conferência para continuar.',
};

export function OnCallImportPanel({ onImportSuccess }: OnCallImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheetName, setSelectedSheetName] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [page, setPage] = useState(1);
  const [showValidLines, setShowValidLines] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState<BlockedState>(null);

  const isBusy = isPreviewing || isConfirming || isRetrying;
  const hasErrors = Boolean(preview && preview.errorRows > 0);
  const canConfirm = Boolean(file && preview && !hasErrors && blocked === null && !isBusy);
  const requiresSheet = sheetNames.length > 0;
  const canPreview = Boolean(file && !isBusy && (!requiresSheet || selectedSheetName));

  const totalPages = preview
    ? Math.max(1, Math.ceil(preview.validLines.length / VALID_LINES_PAGE_SIZE))
    : 1;
  const pageLines = useMemo(
    () =>
      preview
        ? preview.validLines.slice((page - 1) * VALID_LINES_PAGE_SIZE, page * VALID_LINES_PAGE_SIZE)
        : [],
    [preview, page]
  );
  const dateRange = preview ? getDateRangeSummary(preview.validLines) : null;

  const resetState = () => {
    setSheetNames([]);
    setSelectedSheetName('');
    setPreview(null);
    setPage(1);
    setShowValidLines(false);
    setError('');
    setBlocked(null);
  };

  const clearPanel = () => {
    resetState();
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const applyPreview = (nextPreview: ImportPreview) => {
    setPreview(nextPreview);
    setPage(1);
    setShowValidLines(nextPreview.errorRows === 0);
    setBlocked(null);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    resetState();
    setFile(event.target.files?.[0] ?? null);
  };

  const handleDownloadTemplate = async () => {
    setIsDownloading(true);
    setError('');
    try {
      const template = await onCallApi.downloadImportTemplate();
      const url = URL.createObjectURL(template.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = template.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (downloadError: unknown) {
      setError(getTransportErrorMessage(downloadError, 'Não foi possível baixar o modelo.'));
    } finally {
      setIsDownloading(false);
    }
  };

  const requestPreview = async () => {
    if (!file) return;
    setIsPreviewing(true);
    setError('');
    try {
      const result = await onCallApi.requestImportPreview(
        file,
        requiresSheet ? selectedSheetName : undefined
      );
      if (result.status === 'sheet_selection_required') {
        setPreview(null);
        setBlocked(null);
        setSheetNames(result.sheetNames);
        setSelectedSheetName('');
        return;
      }
      applyPreview(result);
    } catch (previewError: unknown) {
      setPreview(null);
      setError(
        isImportTimeoutError(previewError)
          ? 'A conferência demorou demais para responder. Nada foi gravado; tente conferir novamente.'
          : getTransportErrorMessage(previewError, 'Não foi possível conferir o arquivo.')
      );
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleConfirm = async () => {
    if (!canConfirm || !file || !preview) return;
    setIsConfirming(true);
    setError('');
    try {
      const result = await onCallApi.confirmImport(file, preview.previewReceipt);
      clearPanel();
      await onImportSuccess(result.createdCount);
    } catch (confirmError: unknown) {
      const code = confirmError instanceof ApiError ? confirmError.code : null;
      if (code === 'PREVIEW_RECEIPT_EXPIRED') setBlocked('expired');
      else if (code === 'PREVIEW_DIVERGED') setBlocked('diverged');
      else if (code === 'IMPORT_OPERATION_PENDING') setBlocked('pending');
      else if (isImportTimeoutError(confirmError)) setBlocked('unknown');
      else setError(getTransportErrorMessage(confirmError, 'Não foi possível confirmar a importação.'));
    } finally {
      setIsConfirming(false);
    }
  };

  const handleRetry = async () => {
    if (!file || !preview || blocked !== 'pending') return;
    setIsRetrying(true);
    setError('');
    try {
      const result = await onCallApi.retryImportPreview(file, preview.previewReceipt);
      if (result.status === 'completed') {
        clearPanel();
        await onImportSuccess(result.createdCount);
        return;
      }
      if (result.status === 'not_found') {
        setBlocked('not_found');
        return;
      }
      // Nova prévia com novo comprovante: a confirmação continua manual.
      applyPreview(result);
    } catch (retryError: unknown) {
      setError(
        isImportTimeoutError(retryError)
          ? BLOCKED_MESSAGES.unknown
          : getTransportErrorMessage(retryError, 'Não foi possível verificar a importação anterior.')
      );
    } finally {
      setIsRetrying(false);
    }
  };

  const labelClass =
    'text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-[0.2em] block mb-2';
  const secondaryButtonClass =
    'flex items-center justify-center gap-2 px-5 py-3 bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest rounded-2xl hover:border-[#00dce5]/40 transition-all disabled:opacity-50';
  const primaryButtonClass =
    'flex items-center justify-center gap-2 px-8 py-3 bg-[#00dce5] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-[#3FF5FF] transition-all disabled:opacity-50';
  const tableWrapperClass = 'max-sm:overflow-x-auto rounded-2xl border border-[#e2e8f0] dark:border-white/5';
  const tableClass = 'w-full min-w-[640px] sm:min-w-0 text-left text-xs';
  const thClass =
    'sticky top-0 bg-[#f7f9fb] dark:bg-[#041329] px-4 py-3 text-[10px] font-black uppercase tracking-widest text-[#76849f] dark:text-slate-400';
  const tdClass = 'px-4 py-3 font-semibold text-[#041329] dark:text-white align-top';

  return (
    <section
      aria-labelledby="on-call-import-title"
      className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 border border-transparent dark:border-white/5 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.04)]"
    >
      <h2
        id="on-call-import-title"
        className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-[0.25em] mb-2"
      >
        Importar planilha
      </h2>
      <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 mb-6">
        Aceita arquivos .csv e .xlsx de até 10 MB. O arquivo é conferido antes de qualquer gravação:
        nada entra na escala sem a sua confirmação.
      </p>

      <div className="flex flex-col sm:flex-row gap-3 mb-6" data-testid="import-actions">
        <button
          type="button"
          onClick={handleDownloadTemplate}
          disabled={isDownloading || isBusy}
          className={secondaryButtonClass}
        >
          <Download size={14} />
          Baixar modelo
        </button>
        <label className="flex-1">
          <span className="sr-only">Arquivo da escala de sobreaviso</span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx"
            aria-label="Arquivo da escala de sobreaviso"
            onChange={handleFileChange}
            disabled={isBusy}
            className="block w-full text-sm font-semibold text-[#041329] dark:text-white file:mr-4 file:rounded-2xl file:border-0 file:bg-[#f7f9fb] file:px-5 file:py-3 file:text-[10px] file:font-black file:uppercase file:tracking-widest"
          />
        </label>
        <button
          type="button"
          onClick={requestPreview}
          disabled={!canPreview}
          className={primaryButtonClass}
        >
          <Upload size={14} />
          {isPreviewing ? 'Conferindo...' : 'Conferir arquivo'}
        </button>
      </div>

      {requiresSheet && (
        <div className="mb-6 max-w-md">
          <label htmlFor="on-call-import-sheet" className={labelClass}>
            Aba da planilha
          </label>
          <select
            id="on-call-import-sheet"
            value={selectedSheetName}
            onChange={(event) => {
              setSelectedSheetName(event.target.value);
              setPreview(null);
              setBlocked(null);
            }}
            disabled={isBusy}
            className="w-full bg-white dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 rounded-2xl py-3 px-5 text-sm font-semibold text-[#041329] dark:text-white"
          >
            <option value="">Selecione a aba</option>
            {sheetNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <p className="mt-2 text-xs font-bold text-[#76849f] dark:text-slate-400">
            O arquivo tem mais de uma aba. Escolha qual importar e confira novamente.
          </p>
        </div>
      )}

      <div aria-live="polite">
        {error && (
          <div
            role="alert"
            className="mb-6 bg-[#ba1a1a]/5 border-l-2 border-[#ba1a1a] p-5 rounded-2xl flex items-center gap-4"
          >
            <AlertCircle size={18} className="shrink-0 text-[#ba1a1a]" />
            <span className="text-sm font-black text-[#041329] dark:text-white">{error}</span>
          </div>
        )}
        {blocked && (
          <div role="alert" className="mb-6 rounded-2xl border border-[#E9C349]/40 bg-[#E9C349]/10 p-5">
            <p className="text-sm font-black text-[#041329] dark:text-white">{BLOCKED_MESSAGES[blocked]}</p>
            <div className="mt-4 flex flex-col sm:flex-row gap-2">
              {blocked === 'pending' ? (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={isBusy}
                  className="px-5 py-3 bg-[#E9C349] text-[#041329] text-[10px] font-black uppercase tracking-widest rounded-2xl disabled:opacity-50"
                >
                  {isRetrying ? 'Verificando...' : 'Conferi a escala, importar mesmo assim'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={requestPreview}
                  disabled={!canPreview}
                  className={secondaryButtonClass}
                >
                  <RefreshCw size={14} />
                  Refazer conferência
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {preview && (
        <div className="space-y-6">
          <div className="flex items-center gap-3 text-xs font-bold text-[#76849f] dark:text-slate-400">
            <FileSpreadsheet size={16} className="text-[#00dce5]" />
            {preview.fileType === 'xlsx' ? (
              <span>Aba importada: {preview.interpretation.sheetName}</span>
            ) : (
              <span>
                Codificação: {preview.interpretation.encoding} · Separador:{' '}
                {DELIMITER_LABELS[preview.interpretation.delimiter ?? ''] ?? preview.interpretation.delimiter}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" data-testid="import-totals">
            {[
              { label: 'Linhas', value: preview.totalRows },
              { label: 'Válidas', value: preview.validRows },
              { label: 'Com erro', value: preview.errorRows },
            ].map((total) => (
              <div
                key={total.label}
                className="rounded-2xl border border-[#e2e8f0] dark:border-white/5 bg-[#f7f9fb] dark:bg-[#041329] p-5"
              >
                <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-[0.2em]">
                  {total.label}
                </p>
                <p className="mt-1 text-2xl font-black text-[#041329] dark:text-white">{total.value}</p>
              </div>
            ))}
          </div>

          {dateRange && (
            <p className="text-sm font-bold text-[#041329] dark:text-white">Período: {dateRange}</p>
          )}

          {hasErrors && (
            <div className="space-y-4">
              <div role="alert" className="bg-[#ba1a1a]/5 border-l-2 border-[#ba1a1a] p-5 rounded-2xl">
                <p className="text-sm font-black text-[#041329] dark:text-white">
                  Nada foi gravado. Corrija as linhas abaixo na planilha e confira o arquivo novamente.
                </p>
              </div>

              {preview.errorGroups.length > 0 && (
                <ul className="space-y-2" aria-label="Grupos de erro">
                  {preview.errorGroups.map((group) => (
                    <li
                      key={group.code}
                      className="rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] px-5 py-3 text-sm font-semibold text-[#041329] dark:text-white"
                    >
                      <span className="font-black">{group.message}</span> — linha(s){' '}
                      {group.sourceLines.join(', ')}
                    </li>
                  ))}
                </ul>
              )}

              <div className={tableWrapperClass}>
                <table className={tableClass} aria-label="Erros por linha">
                  <thead>
                    <tr>
                      <th className={thClass}>Linha</th>
                      <th className={thClass}>Campo</th>
                      <th className={thClass}>Valor recebido</th>
                      <th className={thClass}>Mensagem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.lineErrors.map((lineError, index) => (
                      <tr
                        key={`${lineError.sourceLine}-${lineError.field}-${index}`}
                        className="border-t border-[#f2f4f6] dark:border-white/5"
                      >
                        <td className={tdClass}>{lineError.sourceLine}</td>
                        <td className={tdClass}>{lineError.field}</td>
                        <td className={tdClass}>{lineError.receivedValue ?? '—'}</td>
                        <td className={tdClass}>{lineError.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(preview.missingSpecialties.length > 0 || preview.missingContacts.length > 0) && (
                <div className={tableWrapperClass}>
                  <table className={tableClass} aria-label="Cadastros não encontrados">
                    <thead>
                      <tr>
                        <th className={thClass}>Especialidade</th>
                        <th className={thClass}>Contato</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.missingSpecialties.map((specialty) => (
                        <tr key={`specialty-${specialty}`} className="border-t border-[#f2f4f6] dark:border-white/5">
                          <td className={tdClass}>{specialty}</td>
                          <td className={tdClass}>—</td>
                        </tr>
                      ))}
                      {preview.missingContacts.map((contact) => (
                        <tr
                          key={`contact-${contact.specialty}-${contact.contact}`}
                          className="border-t border-[#f2f4f6] dark:border-white/5"
                        >
                          <td className={tdClass}>{contact.specialty}</td>
                          <td className={tdClass}>{contact.contact}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {preview.validLines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowValidLines((current) => !current)}
                  aria-expanded={showValidLines}
                  className={secondaryButtonClass}
                >
                  {showValidLines
                    ? 'Ocultar linhas válidas'
                    : `Mostrar linhas válidas (${preview.validLines.length})`}
                </button>
              )}
            </div>
          )}

          {showValidLines && preview.validLines.length > 0 && (
            <div className="space-y-3">
              <div className={tableWrapperClass}>
                <table className={tableClass} aria-label="Linhas válidas">
                  <thead>
                    <tr>
                      <th className={thClass}>Linha</th>
                      <th className={thClass}>Data</th>
                      <th className={thClass}>Especialidade</th>
                      <th className={thClass}>Contato</th>
                      <th className={thClass}>Período</th>
                      <th className={thClass}>Observações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageLines.map((line) => (
                      <tr key={line.sourceLine} className="border-t border-[#f2f4f6] dark:border-white/5">
                        <td className={tdClass}>{line.sourceLine}</td>
                        <td className={tdClass}>
                          {line.dateShort} - {line.dateLong}
                        </td>
                        <td className={tdClass}>{line.specialty}</td>
                        <td className={tdClass}>
                          {line.contact}
                          {line.phone ? ` · ${line.phone}` : ''}
                        </td>
                        <td className={tdClass}>
                          {line.shift ? `${line.shift} · ` : ''}
                          {formatLinePeriod(line)}
                        </td>
                        <td className={tdClass}>{line.notes ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <nav aria-label="Paginação das linhas válidas" className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                    disabled={page === 1}
                    className={secondaryButtonClass}
                  >
                    Anterior
                  </button>
                  <span aria-live="polite" className="text-xs font-black text-[#041329] dark:text-white">
                    Página {page} de {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                    disabled={page === totalPages}
                    className={secondaryButtonClass}
                  >
                    Próxima
                  </button>
                </nav>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canConfirm}
            aria-disabled={!canConfirm}
            className={primaryButtonClass}
          >
            {isConfirming ? 'Importando...' : 'Confirmar importação'}
          </button>
        </div>
      )}
    </section>
  );
}
