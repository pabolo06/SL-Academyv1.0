'use client';

import { useEffect, useState } from 'react';
import { Bot, FileText, Loader2, Wand2 } from 'lucide-react';
import { aiApi } from '@/lib/api';
import { useAiTask } from '@/lib/hooks/useManagerData';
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
  disabled?: boolean;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Não foi possível acionar a IA gerencial.';
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-slate-600 dark:bg-white/10 dark:text-slate-300">
      {status}
    </span>
  );
}

export function ManagerAiActions({
  suggestionRequest,
  summaryRequest,
  onSuggestionReady,
  disabled = false,
}: ManagerAiActionsProps) {
  const [suggestionTaskId, setSuggestionTaskId] = useState<string | null>(null);
  const [summaryTaskId, setSummaryTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deliveredSuggestionTask, setDeliveredSuggestionTask] = useState<string | null>(null);
  const suggestionTask = useAiTask<ManagerAIInterventionSuggestionResult>(suggestionTaskId).task;
  const summaryTask = useAiTask<ManagerAIPatternSummaryResult>(summaryTaskId).task;

  useEffect(() => {
    if (
      suggestionTask?.status === 'completed' &&
      suggestionTask.result &&
      suggestionTask.task_id !== deliveredSuggestionTask
    ) {
      setDeliveredSuggestionTask(suggestionTask.task_id);
      onSuggestionReady?.(suggestionTask.result);
    }
  }, [deliveredSuggestionTask, onSuggestionReady, suggestionTask]);

  async function requestSuggestion() {
    if (!suggestionRequest) return;
    setError(null);
    setDeliveredSuggestionTask(null);
    try {
      const queued = await aiApi.suggestManagerIntervention(suggestionRequest);
      setSuggestionTaskId(queued.task_id);
    } catch (err: unknown) {
      setError(getErrorMessage(err));
    }
  }

  async function requestSummary() {
    if (!summaryRequest) return;
    setError(null);
    try {
      const queued = await aiApi.summarizeManagerPatterns(summaryRequest);
      setSummaryTaskId(queued.task_id);
    } catch (err: unknown) {
      setError(getErrorMessage(err));
    }
  }

  const suggestionStatus = suggestionTask?.status;
  const summaryStatus = summaryTask?.status;
  const isSuggestionBusy = suggestionStatus === 'queued' || suggestionStatus === 'running';
  const isSummaryBusy = summaryStatus === 'queued' || summaryStatus === 'running';

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="mb-4 flex items-center gap-3">
        <Bot size={18} className="text-indigo-600 dark:text-[#E9C349]" />
        <h2 className="text-xs font-black uppercase tracking-[0.25em] text-slate-600 dark:text-slate-300">
          IA gerencial
        </h2>
      </div>

      <div className="flex flex-wrap gap-2">
        {suggestionRequest && (
          <button
            type="button"
            onClick={() => void requestSuggestion()}
            disabled={disabled || isSuggestionBusy}
            title={disabled ? 'Indisponível enquanto houver dados parciais' : undefined}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-black uppercase tracking-widest text-white hover:bg-indigo-700 disabled:opacity-50 dark:bg-[#E9C349] dark:text-[#041329]"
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
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
          >
            {isSummaryBusy ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
            Resumir padrões
          </button>
        )}
      </div>

      {(suggestionStatus || summaryStatus) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {suggestionStatus && <StatusPill status={`Sugestão: ${suggestionStatus}`} />}
          {summaryStatus && <StatusPill status={`Resumo: ${summaryStatus}`} />}
        </div>
      )}

      {summaryTask?.status === 'completed' && summaryTask.result && (
        <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700 dark:bg-[#041329] dark:text-slate-200">
          {summaryTask.result.summary}
        </div>
      )}

      {(error || suggestionTask?.error || summaryTask?.error) && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          {error ?? suggestionTask?.error ?? summaryTask?.error}
        </div>
      )}
    </section>
  );
}
