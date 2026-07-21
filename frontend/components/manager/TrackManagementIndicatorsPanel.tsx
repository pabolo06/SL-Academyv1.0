'use client';

import { useState } from 'react';
import { AlertCircle, BarChart3, Plus, RefreshCw } from 'lucide-react';
import { InterventionDrawer } from '@/components/manager/InterventionDrawer';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';
import { useTrackIndicators } from '@/lib/hooks/useManagerData';
import type {
  InterventionCreate,
  ManagerAIInterventionSuggestionResult,
  ManagerRef,
  TrackManagementIndicator,
} from '@/types';

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function formatScore(value?: number | null): string {
  return value === null || value === undefined ? 'Sem dados' : value.toFixed(1);
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-[#f7f9fb] p-4 dark:bg-[#041329]">
      <p className="text-[10px] font-black uppercase tracking-widest text-[#76849f]">{label}</p>
      <p className="mt-2 text-2xl font-black text-[#041329] dark:text-white">{value}</p>
    </div>
  );
}

function RiskRefs({ title, refs }: { title: string; refs: ManagerRef[] }) {
  return (
    <div>
      <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-[#76849f]">
        {title}
      </p>
      {refs.length === 0 ? (
        <p className="text-xs font-semibold text-[#9aa5b5]">Sem risco identificado.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {refs.map((ref) => (
            <span
              key={ref.id}
              className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-amber-800 dark:border-[#E9C349]/25 dark:bg-[#E9C349]/10 dark:text-[#E9C349]"
            >
              {ref.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function buildInterventionDraft(indicator: TrackManagementIndicator): InterventionCreate | null {
  const team = indicator.risk_teams[0];
  if (!team) return null;
  return {
    teamId: team.id,
    trackId: indicator.track.id,
    originType: 'track',
    originFactor: 'track',
    title: `Intervenção educacional: ${indicator.track.name}`,
    description: `Ação de acompanhamento para a trilha crítica ${indicator.track.name}. Conclusão: ${formatPercent(indicator.completion_rate)}. Atrasos: ${indicator.delayed_count}.`,
  };
}

export function TrackManagementIndicatorsPanel() {
  const { indicators, isLoading, isError, refresh } = useTrackIndicators({});
  const [interventionDraft, setInterventionDraft] = useState<InterventionCreate | null>(null);
  const items = indicators?.items ?? [];

  return (
    <>
      <section className="rounded-2xl border border-transparent bg-white p-5 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.04)] dark:border-white/5 dark:bg-[#0d1c32] sm:p-6">
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-[#E9C349]/10 dark:text-[#E9C349]">
              <BarChart3 size={19} />
            </div>
            <div>
              <h2 className="text-lg font-black text-[#041329] dark:text-white">
                Indicadores gerenciais
              </h2>
              <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400">
                Risco, desempenho e atrasos das trilhas educacionais.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={isLoading}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#e4e8ed] px-3 text-xs font-black text-[#041329] transition hover:border-[#00dce5] disabled:opacity-50 dark:border-white/10 dark:text-white"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </div>

        {isError ? (
          <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
            <AlertCircle size={18} />
            Não foi possível carregar os indicadores gerenciais.
          </div>
        ) : isLoading ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {[0, 1].map((item) => (
              <div key={item} className="h-72 animate-pulse rounded-2xl bg-[#f2f4f6] dark:bg-[#041329]" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#dfe5ec] bg-[#f7f9fb] p-8 text-center text-sm font-semibold text-[#76849f] dark:border-white/10 dark:bg-[#041329] dark:text-slate-400">
            Nenhum indicador disponível para as trilhas atuais.
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {items.map((indicator) => (
              <article key={indicator.track.id} className="rounded-2xl border border-[#eceef0] bg-white p-5 dark:border-white/10 dark:bg-[#041329]">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-black text-[#041329] dark:text-white">
                      {indicator.track.name}
                    </h3>
                    {indicator.partial_data.length > 0 && (
                      <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-amber-700 dark:text-[#E9C349]">
                        Dados parciais: {indicator.partial_data.join(', ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setInterventionDraft(buildInterventionDraft(indicator))}
                    disabled={indicator.risk_teams.length === 0}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#00dce5] px-3 py-2.5 text-xs font-black text-[#041329] transition hover:bg-[#00c4cc] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Plus size={14} />
                    Intervenção
                  </button>
                </div>

                <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Metric label="Conclusão" value={formatPercent(indicator.completion_rate)} />
                  <Metric label="Atrasos" value={indicator.delayed_count} />
                  <Metric label="Pré-teste" value={formatScore(indicator.pre_test_avg)} />
                  <Metric label="Pós-teste" value={formatScore(indicator.post_test_avg)} />
                </div>

                <div className="mt-5 space-y-5">
                  {indicator.risk_teams[0]?.id && (
                    <ManagerAiActions
                      suggestionRequest={{
                        source_type: 'track',
                        team_id: indicator.risk_teams[0].id,
                        track_id: indicator.track.id,
                      }}
                      summaryRequest={{
                        source_type: 'track',
                        team_id: indicator.risk_teams[0].id,
                        track_id: indicator.track.id,
                      }}
                      onSuggestionReady={(result: ManagerAIInterventionSuggestionResult) =>
                        setInterventionDraft({
                          teamId: result.team_id,
                          doctorId: result.doctor_id ?? undefined,
                          trackId: indicator.track.id,
                          originType: result.origin_type,
                          title: result.title,
                          description: result.description,
                          dueDate: result.due_date ?? undefined,
                        })
                      }
                    />
                  )}

                  <div>
                    <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-[#76849f]">
                      Questões com mais erros
                    </p>
                    {indicator.top_wrong_questions.length === 0 ? (
                      <p className="text-xs font-semibold text-[#9aa5b5]">Sem erros recorrentes.</p>
                    ) : (
                      <div className="space-y-2">
                        {indicator.top_wrong_questions.slice(0, 3).map((question) => (
                          <div key={question.question_id} className="rounded-xl bg-[#f7f9fb] p-3 dark:bg-[#0d1c32]">
                            <p className="line-clamp-2 text-xs font-semibold text-[#4f5f78] dark:text-[#D6E3FF]/70">
                              {question.question_text}
                            </p>
                            <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-amber-700 dark:text-[#E9C349]">
                              {question.wrong_count} erros
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <RiskRefs title="Equipes em risco" refs={indicator.risk_teams} />
                  <RiskRefs title="Médicos em risco" refs={indicator.risk_doctors} />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <InterventionDrawer
        isOpen={Boolean(interventionDraft)}
        title="Intervenção educacional"
        draft={interventionDraft}
        onClose={() => setInterventionDraft(null)}
      />
    </>
  );
}
