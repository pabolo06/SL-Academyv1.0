'use client';

import { useState } from 'react';
import { Database, Eye, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { ApiError } from '@/lib/api/client';
import { usePurgeDeletedRecords } from '@/lib/hooks/useAdminWorkflows';
import type { PurgeEndpoint } from '@/lib/hooks/useAdminWorkflows';
import { PurgeConfirmationDialog } from './PurgeConfirmationDialog';

interface PurgeDeletedRecordsPanelProps {
  endpoint?: PurgeEndpoint;
}

function purgeErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 503) return 'O serviço de purge está indisponível. Tente novamente.';
  return 'Não foi possível consultar o purge. Tente novamente.';
}

export function PurgeDeletedRecordsPanel({ endpoint = 'purge' }: PurgeDeletedRecordsPanelProps) {
  const { preview, execute, isLoading, error, lastResponse } = usePurgeDeletedRecords();
  const [isConfirmationOpen, setConfirmationOpen] = useState(false);
  const [lastAction, setLastAction] = useState<'preview' | 'execute'>('preview');
  const [actionError, setActionError] = useState<string | null>(null);

  const handlePreview = async () => {
    setLastAction('preview');
    setActionError(null);
    try {
      await preview(endpoint);
    } catch (cause: unknown) {
      setActionError(purgeErrorMessage(cause));
    }
  };

  const handleExecute = async () => {
    setLastAction('execute');
    setActionError(null);
    try {
      await execute(endpoint);
      setConfirmationOpen(false);
    } catch (cause: unknown) {
      setActionError(purgeErrorMessage(cause));
    }
  };

  const shownError = actionError || (error ? purgeErrorMessage(error) : null);
  const hasPreview = lastResponse?.dry_run === true;
  const hasCompletedPurge = lastResponse?.dry_run === false;

  return (
    <section className="rounded-2xl border border-red-200 bg-white shadow-[0_16px_32px_-20px_rgba(4,19,41,0.25)] dark:border-red-500/20 dark:bg-[#0d1c32]">
      <div className="border-b border-gray-100 p-5 dark:border-white/10 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30">
            <Database size={19} className="text-red-600 dark:text-red-400" />
          </div>
          <div>
            <h2 className="text-lg font-black text-[#041329] dark:text-white">Purge de registros excluídos</h2>
            <p className="mt-1 max-w-2xl text-sm leading-5 text-[#76849f] dark:text-[#b9c7e4]">Revise os registros antigos antes de executar uma remoção permanente no hospital.</p>
          </div>
        </div>
      </div>

      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" />
          <p>A execução é permanente. O preview não altera nenhum registro.</p>
        </div>

        {lastResponse && (
          <div className="rounded-xl border border-gray-100 bg-[#f7f9fb] p-4 dark:border-white/10 dark:bg-[#041329]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-[#76849f]">
                  {hasCompletedPurge ? 'Purge concluído' : 'Resultado do preview'}
                </p>
                <p className="mt-1 text-3xl font-black text-[#041329] dark:text-white">{lastResponse.total_purged}</p>
                {lastResponse.total_purged === 0 && hasPreview && <p className="mt-1 text-sm font-semibold text-[#76849f] dark:text-[#b9c7e4]">Nenhum registro elegível para purge</p>}
              </div>
              <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                {Object.entries(lastResponse.purged_by_table).map(([table, count]) => (
                  <div key={table} className="flex items-center justify-between gap-4 rounded-lg bg-white px-3 py-2 dark:bg-[#0d1c32]">
                    <span className="truncate text-[#76849f]">{table}</span>
                    <span className="font-black text-[#041329] dark:text-white">{count}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {shownError && (
          <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300 sm:flex-row sm:items-center sm:justify-between">
            <span>{shownError}</span>
            <button type="button" onClick={() => void handlePreview()} disabled={isLoading} className="inline-flex items-center gap-1 font-black underline disabled:opacity-50">
              <RefreshCw size={14} /> Tentar novamente
            </button>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={() => void handlePreview()} disabled={isLoading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-gray-200 px-4 py-3 text-sm font-bold text-[#041329] hover:bg-[#f7f9fb] disabled:opacity-50 dark:border-[#1a3a4f] dark:text-white dark:hover:bg-[#041329]">
            {isLoading && lastAction === 'preview' ? <Loader2 size={16} className="animate-spin" /> : <Eye size={16} />}
            {isLoading && lastAction === 'preview' ? 'Consultando...' : 'Visualizar preview'}
          </button>
          <button type="button" onClick={() => setConfirmationOpen(true)} disabled={isLoading || !hasPreview || (lastResponse?.total_purged ?? 0) === 0} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-black text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
            <ShieldAlert size={16} /> Executar purge
          </button>
        </div>
      </div>

      <PurgeConfirmationDialog
        open={isConfirmationOpen}
        total={lastResponse?.total_purged ?? 0}
        isLoading={isLoading && lastAction === 'execute'}
        error={lastAction === 'execute' ? actionError : null}
        onClose={() => setConfirmationOpen(false)}
        onConfirm={() => void handleExecute()}
        onRetry={() => void handleExecute()}
      />
    </section>
  );
}
