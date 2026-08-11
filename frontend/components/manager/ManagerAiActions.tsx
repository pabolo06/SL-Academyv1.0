'use client';

import { useEffect, useState } from 'react';
import { Bot, FileText, Loader2, RefreshCw, Wand2 } from 'lucide-react';
import { aiApi } from '@/lib/api';
import {
  isRetryableManagerAiError,
  useAiTask,
} from '@/lib/hooks/useManagerData';
import { useAuth } from '@/lib/hooks/useAuth';
import type {
  ManagerAIInterventionSuggestionRequest,
  ManagerAIInterventionSuggestionResult,
  ManagerAIPatternSummaryRequest,
  ManagerAIPatternSummaryResult,
} from '@/types';

interface ManagerAiActionsProps {
  suggestionRequest?: ManagerAIInterventionSuggestionRequest | null;
  summaryRequest?: ManagerAIPatternSummaryRequest | null;
  onSuggestionReady?: (result: ManagerAIInterventionSuggestionResult) => void;
  idempotencyKey?: string;
  suggestionIdempotencyKey?: string;
  summaryIdempotencyKey?: string;
  disabled?: boolean;
}

function getErrorMessage(error: unknown, subject: 'sugestão' | 'resumo' = 'sugestão'): string {
  if (isRetryableManagerAiError(error)) {
    return `Não foi possível obter o status da ${subject}.`;
  }
  return error instanceof Error ? error.message : 'Não foi possível acionar a IA gerencial.';
}

function hasSuggestionContent(result: ManagerAIInterventionSuggestionResult): boolean {
  return Boolean(result.title?.trim() || result.description?.trim());
}

function hasSummaryContent(result: ManagerAIPatternSummaryResult): boolean {
  return Boolean(result.summary?.trim());
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-slate-600 dark:bg-white/10 dark:text-slate-300">
      {status}
    </span>
  );
}

function RetryStatusButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-widest text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-300"
    >
      <RefreshCw size={13} />
      Tentar novamente
    </button>
  );
}

export function ManagerAiActions({
  suggestionRequest,
  summaryRequest,
  onSuggestionReady,
  idempotencyKey,
  suggestionIdempotencyKey,
  summaryIdempotencyKey,
  disabled = false,
}: ManagerAiActionsProps) {
  const { user } = useAuth();
  const [suggestionTaskId, setSuggestionTaskId] = useState<string | null>(null);
  const [summaryTaskId, setSummaryTaskId] = useState<string | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [requestingSuggestion, setRequestingSuggestion] = useState(false);
  const [requestingSummary, setRequestingSummary] = useState(false);
  const [suggestionResultEmpty, setSuggestionResultEmpty] = useState(false);
  const [summaryResultEmpty, setSummaryResultEmpty] = useState(false);
  const [deliveredSuggestionTask, setDeliveredSuggestionTask] = useState<string | null>(null);
  const [deliveredSummaryTask, setDeliveredSummaryTask] = useState<string | null>(null);
  const suggestionPoll = useAiTask<ManagerAIInterventionSuggestionResult>(suggestionTaskId);
  const summaryPoll = useAiTask<ManagerAIPatternSummaryResult>(summaryTaskId);
  const suggestionTask = suggestionPoll.task;
  const summaryTask = summaryPoll.task;

  useEffect(() => {
    if (suggestionTask?.status !== 'SUCCESS' || suggestionTask.task_id === deliveredSuggestionTask) {
      return;
    }

    setDeliveredSuggestionTask(suggestionTask.task_id);
    if (suggestionTask.result && hasSuggestionContent(suggestionTask.result)) {
      onSuggestionReady?.(suggestionTask.result);
    } else {
      setSuggestionResultEmpty(true);
    }
  }, [deliveredSuggestionTask, onSuggestionReady, suggestionTask]);

  useEffect(() => {
    if (summaryTask?.status !== 'SUCCESS' || summaryTask.task_id === deliveredSummaryTask) {
      return;
    }

    setDeliveredSummaryTask(summaryTask.task_id);
    if (!summaryTask.result || !hasSummaryContent(summaryTask.result)) {
      setSummaryResultEmpty(true);
    }
  }, [deliveredSummaryTask, summaryTask]);

  async function requestSuggestion() {
    if (!suggestionRequest) return;
    setSuggestionError(null);
    setSuggestionResultEmpty(false);
    setDeliveredSuggestionTask(null);
    setSuggestionTaskId(null);
    setRequestingSuggestion(true);
    try {
      const requestKey = suggestionIdempotencyKey ?? idempotencyKey;
      const queued = requestKey
        ? await aiApi.suggestManagerIntervention(suggestionRequest, requestKey)
        : await aiApi.suggestManagerIntervention(suggestionRequest);
      setSuggestionTaskId(queued.task_id);
    } catch (error: unknown) {
      setSuggestionError(
        error instanceof Error ? error.message : 'Não foi possível solicitar a sugestão.',
      );
    } finally {
      setRequestingSuggestion(false);
    }
  }

  async function requestSummary() {
    if (!summaryRequest) return;
    setSummaryError(null);
    setSummaryResultEmpty(false);
    setDeliveredSummaryTask(null);
    setSummaryTaskId(null);
    setRequestingSummary(true);
    try {
      const requestKey = summaryIdempotencyKey ?? idempotencyKey;
      const queued = requestKey
        ? await aiApi.summarizeManagerPatterns(summaryRequest, requestKey)
        : await aiApi.summarizeManagerPatterns(summaryRequest);
      setSummaryTaskId(queued.task_id);
    } catch (error: unknown) {
      setSummaryError(
        error instanceof Error ? error.message : 'Não foi possível solicitar o resumo.',
      );
    } finally {
      setRequestingSummary(false);
    }
  }

  const suggestionStatus = suggestionTask?.status ?? (suggestionTaskId ? 'queued' : undefined);
  const summaryStatus = summaryTask?.status ?? (summaryTaskId ? 'queued' : undefined);
  const isSuggestionBusy = requestingSuggestion || suggestionPoll.isLoading;
  const isSummaryBusy = requestingSummary || summaryPoll.isLoading;
  const suggestionStatusError = suggestionPoll.isError
    ? getErrorMessage(suggestionPoll.isError, 'sugestão')
    : null;
  const summaryStatusError = summaryPoll.isError
    ? getErrorMessage(summaryPoll.isError, 'resumo')
    : null;
  const suggestionTimeout = suggestionPoll.isTimeout
    ? 'A consulta de status da sugestão excedeu o tempo limite.'
    : null;
  const summaryTimeout = summaryPoll.isTimeout
    ? 'A consulta de status do resumo excedeu o tempo limite.'
    : null;

  if (user?.role !== 'manager') {
    return null;
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="mb-4 flex items-center gap-3">
        <Bot size={18} className="text-indigo-600 dark:text-[#E9C349]" aria-hidden="true" />
        <h2 className="text-xs font-black uppercase tracking-[0.25em] text-slate-600 dark:text-slate-300">
          IA gerencial
        </h2>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {suggestionRequest && (
          <button
            type="button"
            onClick={() => void requestSuggestion()}
            disabled={disabled || isSuggestionBusy}
            title={disabled ? 'Indisponível enquanto houver dados parciais' : undefined}
            className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-black uppercase tracking-widest text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {isSuggestionBusy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
            Sugerir intervenção
          </button>
        )}
        {summaryRequest && (
          <button
            type="button"
            onClick={() => void requestSummary()}
            disabled={disabled || isSummaryBusy}
            title={disabled ? 'Indisponível enquanto houver dados parciais' : undefined}
            className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5 sm:w-auto"
          >
            {isSummaryBusy ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
            Resumir padrões
          </button>
        )}
      </div>

      {(suggestionStatus || summaryStatus) && (
        <div className="mt-4 flex flex-wrap gap-2" aria-live="polite">
          {suggestionStatus && <StatusPill status={`Sugestão: ${suggestionStatus}`} />}
          {summaryStatus && <StatusPill status={`Resumo: ${summaryStatus}`} />}
        </div>
      )}

      {(suggestionStatusError || suggestionTimeout) && (
        <div className="mt-4 space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <p>{suggestionStatusError ?? suggestionTimeout}</p>
          {suggestionPoll.canRetry && <RetryStatusButton onClick={suggestionPoll.refresh} />}
        </div>
      )}

      {(summaryStatusError || summaryTimeout) && (
        <div className="mt-4 space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <p>{summaryStatusError ?? summaryTimeout}</p>
          {summaryPoll.canRetry && <RetryStatusButton onClick={summaryPoll.refresh} />}
        </div>
      )}

      {suggestionTask?.status === 'SUCCESS' && suggestionResultEmpty && (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm font-semibold text-slate-600 dark:bg-[#041329] dark:text-slate-300">
          Nenhum resultado disponível
        </p>
      )}

      {summaryTask?.status === 'SUCCESS' && summaryResultEmpty && (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm font-semibold text-slate-600 dark:bg-[#041329] dark:text-slate-300">
          Nenhum resultado disponível
        </p>
      )}

      {summaryTask?.status === 'SUCCESS' && summaryTask.result && hasSummaryContent(summaryTask.result) && (
        <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700 dark:bg-[#041329] dark:text-slate-200">
          {summaryTask.result.summary}
        </div>
      )}

      {(suggestionError || summaryError || suggestionTask?.error || summaryTask?.error) && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          {suggestionError ?? summaryError ?? suggestionTask?.error ?? summaryTask?.error}
        </div>
      )}
    </section>
  );
}
