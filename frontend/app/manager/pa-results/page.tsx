'use client';

import { AlertTriangle, Database, Loader2, RefreshCw } from 'lucide-react';
import { Suspense } from 'react';
import type { PAAnalysis } from '@/types';
import { DashboardLayout } from '@/components/DashboardLayout';
import { PAResultsShell, usePAContextQuery } from '@/components/pa-results/PAResultsShell';
import {
  AnalyticalTable,
  ComparisonStatus,
  MetricSummary,
  RateCharts,
  T0StatusPanel,
  VolumeChart,
} from '@/components/pa-results/PAResultsAnalytics';
import { usePAAnalysis } from '@/lib/hooks/usePAData';

export default function PAResultsDashboardPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse bg-slate-200 dark:bg-white/10" aria-label="Carregando Resultados do PA" />}>
      <PAResultsDashboardContent />
    </Suspense>
  );
}

function PAResultsDashboardContent() {
  const { context } = usePAContextQuery();
  const { analysis, isLoading, isValidating, error: isError, refresh } = usePAAnalysis(
    context.campaignId || null,
    context.sectorId || null,
    context.insurancePlanId || null,
    context.windowDays,
  );
  const complete = Boolean(context.campaignId && context.sectorId && context.insurancePlanId);

  return (
    <DashboardLayout requiredRole="manager">
      <PAResultsShell>
        {!complete ? (
          <NeutralState />
        ) : isLoading && !analysis ? (
          <DashboardSkeleton />
        ) : isError ? (
          <ErrorState onRetry={() => void refresh()} />
        ) : analysis ? (
          <AnalysisContent analysis={analysis} isValidating={isValidating} onRefresh={() => void refresh()} />
        ) : (
          <NeutralState message="Não há dados analíticos disponíveis para este contexto." />
        )}
      </PAResultsShell>
    </DashboardLayout>
  );
}

function NeutralState({ message = 'Selecione trilha, setor e convênio para carregar o painel.' }: { message?: string }) {
  return (
    <section className="border border-dashed border-slate-300 bg-white p-10 text-center dark:border-white/15 dark:bg-[#0d1c32]">
      <Database size={28} className="mx-auto text-cyan-600 dark:text-cyan-300" aria-hidden="true" />
      <h2 className="mt-4 text-lg font-black text-slate-950 dark:text-white">Contexto pendente</h2>
      <p className="mx-auto mt-2 max-w-md text-sm font-semibold text-slate-500 dark:text-slate-400">{message}</p>
    </section>
  );
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <section role="alert" className="border border-rose-200 bg-rose-50 p-6 dark:border-rose-900/60 dark:bg-rose-950/20">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 shrink-0 text-rose-700 dark:text-rose-300" size={20} aria-hidden="true" />
          <div>
            <h2 className="font-black text-rose-900 dark:text-rose-100">Não foi possível carregar a análise</h2>
            <p className="mt-1 text-sm font-semibold text-rose-800 dark:text-rose-200">O contexto foi preservado. Tente novamente.</p>
          </div>
        </div>
        <button type="button" onClick={onRetry} className="inline-flex items-center gap-2 rounded-lg bg-rose-700 px-4 py-2.5 text-sm font-black text-white hover:bg-rose-800">
          <RefreshCw size={15} aria-hidden="true" /> Tentar novamente
        </button>
      </div>
    </section>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-5" aria-label="Carregando análise">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-28 animate-pulse bg-slate-200 dark:bg-white/10" />)}
      </div>
      <div className="h-64 animate-pulse bg-slate-200 dark:bg-white/10" />
      <div className="h-80 animate-pulse bg-slate-200 dark:bg-white/10" />
    </div>
  );
}

function AnalysisContent({ analysis, isValidating, onRefresh }: { analysis: PAAnalysis; isValidating: boolean; onRefresh: () => void }) {
  const inactive = !analysis.context.campaignActive || !analysis.context.sectorActive || !analysis.context.insurancePlanActive;
  return (
    <div className="space-y-5">
      {isValidating && <div className="flex items-center gap-2 text-xs font-black text-cyan-700 dark:text-cyan-300"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Atualizando análise</div>}
      {inactive && <div role="status" className="border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100">Contexto inativo: os dados permanecem disponíveis para consulta, sem novas mutações.</div>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-black text-slate-950 dark:text-white">Painel analítico</h2><p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">Leitura mensal de volume, taxas e comparação observada.</p></div>
        <button type="button" onClick={onRefresh} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-black text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0d1c32] dark:text-slate-200"><RefreshCw size={15} aria-hidden="true" /> Atualizar</button>
      </div>
      <T0StatusPanel analysis={analysis} />
      <MetricSummary analysis={analysis} />
      <ComparisonStatus analysis={analysis} />
      <VolumeChart analysis={analysis} />
      <RateCharts analysis={analysis} />
      <AnalyticalTable analysis={analysis} />
    </div>
  );
}
