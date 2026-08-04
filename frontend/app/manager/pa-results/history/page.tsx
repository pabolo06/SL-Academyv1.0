'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, History as HistoryIcon, Loader2, RefreshCw } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { PAEntryStatus, PAVersionType } from '@/types';
import { ApiError } from '@/lib/api';
import { usePAHistory, usePAInsurancePlans, usePASectors } from '@/lib/hooks/usePAData';
import { DashboardLayout } from '@/components/DashboardLayout';
import { PAResultsShell, usePAContextQuery } from '@/components/pa-results/PAResultsShell';
import { HistoryFilters, type HistoryFilterKey } from './HistoryFilters';
import { VersionChainTable } from './VersionChainTable';
import { VersionReadOnlyDetail } from './VersionReadOnlyDetail';

export default function PAHistoryPage() {
  return (
    <Suspense fallback={<HistoryPageSkeleton />}>
      <PAHistoryContent />
    </Suspense>
  );
}

function PAHistoryContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { context } = usePAContextQuery();
  const { sectors } = usePASectors(context.campaignId || null, true);
  const { plans } = usePAInsurancePlans(true);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  const filters = useMemo(
    () =>
      context.sectorId && context.insurancePlanId
        ? {
            sectorId: context.sectorId,
            insurancePlanId: context.insurancePlanId,
            competenceMonth: parseCompetence(searchParams.get('competence_month')),
            versionType: parseVersionType(searchParams.get('version_type')),
            status: parseStatus(searchParams.get('status')),
            cursor: searchParams.get('cursor'),
          }
        : null,
    [context.insurancePlanId, context.sectorId, searchParams]
  );
  const { versions, nextCursor, isLoading, isValidating, error, refresh } = usePAHistory(filters);

  const selectedVersion = versions.find((version) => version.versionId === selectedVersionId) ?? null;
  const selectedSector = sectors.find((sector) => sector.id === context.sectorId);
  const selectedPlan = plans.find((plan) => plan.id === context.insurancePlanId);
  const isInactiveContext = Boolean(
    selectedSector && !selectedSector.isActive || selectedPlan && !selectedPlan.isActive
  );

  useEffect(() => {
    if (versions.length === 0) {
      setSelectedVersionId(null);
      return;
    }

    if (!selectedVersionId || !versions.some((version) => version.versionId === selectedVersionId)) {
      setSelectedVersionId(versions[0].versionId);
    }
  }, [selectedVersionId, versions]);

  function updateFilter(key: HistoryFilterKey, value: string): void {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(key, value);
    else next.delete(key);

    if (key !== 'cursor') next.delete('cursor');
    router.replace(`/manager/pa-results/history?${next.toString()}`, { scroll: false });
  }

  function clearOptionalFilters(): void {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('competence_month');
    next.delete('version_type');
    next.delete('status');
    next.delete('cursor');
    router.replace(`/manager/pa-results/history?${next.toString()}`, { scroll: false });
  }

  const queryHasContext = Boolean(context.sectorId && context.insurancePlanId);

  return (
    <DashboardLayout requiredRole="manager">
      <PAResultsShell>
        <div className="space-y-5">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.2em] text-cyan-700 dark:text-cyan-300">
                <HistoryIcon size={14} aria-hidden="true" />
                Auditoria operacional
              </div>
              <h2 className="mt-2 text-xl font-black text-slate-950 dark:text-white">Histórico de versões</h2>
              <p className="mt-1 max-w-2xl text-sm font-semibold text-slate-500 dark:text-slate-400">
                Consulte a cadeia append-only e as diferenças registradas sem alterar o contexto.
              </p>
            </div>
            {isValidating && (
              <span className="inline-flex items-center gap-2 text-xs font-black text-cyan-700 dark:text-cyan-300">
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                Atualizando histórico
              </span>
            )}
          </header>

          <HistoryFilters
            sectorName={selectedSector?.name ?? context.sectorId ?? 'Não selecionado'}
            insurancePlanName={selectedPlan?.displayName ?? context.insurancePlanId ?? 'Não selecionado'}
            competence={searchParams.get('competence_month') ?? ''}
            versionType={searchParams.get('version_type') ?? ''}
            status={searchParams.get('status') ?? ''}
            onChange={updateFilter}
            onClear={clearOptionalFilters}
          />

          {isInactiveContext && <InactiveContextNotice />}

          {!queryHasContext ? (
            <ContextRequiredState />
          ) : isLoading ? (
            <HistoryTableSkeleton />
          ) : error ? (
            <HistoryErrorState error={error} onRetry={() => void refresh()} />
          ) : versions.length === 0 ? (
            <EmptyHistoryState />
          ) : (
            <>
              <VersionChainTable
                versions={versions}
                selectedVersionId={selectedVersionId}
                onSelect={setSelectedVersionId}
              />
              {selectedVersion && <VersionReadOnlyDetail version={selectedVersion} />}
              {nextCursor && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => updateFilter('cursor', nextCursor)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-800 transition hover:border-cyan-500 hover:text-cyan-700 dark:border-white/10 dark:bg-[#0d1c32] dark:text-white dark:hover:text-cyan-300"
                  >
                    Carregar versões anteriores
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </PAResultsShell>
    </DashboardLayout>
  );
}

function HistoryPageSkeleton() {
  return <div className="h-96 animate-pulse bg-slate-200 dark:bg-white/10" aria-label="Carregando histórico" />;
}

function HistoryTableSkeleton() {
  return (
    <div
      className="h-96 animate-pulse border border-slate-200 bg-slate-100 dark:border-white/10 dark:bg-white/5"
      aria-label="Carregando cadeia de versões"
    />
  );
}

function ContextRequiredState() {
  return (
    <div className="border border-dashed border-slate-300 bg-white p-8 text-center dark:border-white/15 dark:bg-[#0d1c32]">
      <HistoryIcon className="mx-auto text-cyan-600" size={26} aria-hidden="true" />
      <h2 className="mt-3 text-sm font-black text-slate-950 dark:text-white">Complete o contexto analítico</h2>
      <p className="mx-auto mt-1 max-w-lg text-sm font-semibold text-slate-500 dark:text-slate-400">
        Selecione setor e convênio acima para consultar o histórico. A trilha é usada apenas para localizar o setor.
      </p>
    </div>
  );
}

function EmptyHistoryState() {
  return (
    <div className="border border-dashed border-slate-300 bg-white p-8 text-center dark:border-white/15 dark:bg-[#0d1c32]">
      <HistoryIcon className="mx-auto text-slate-400" size={26} aria-hidden="true" />
      <h2 className="mt-3 text-sm font-black text-slate-950 dark:text-white">Nenhuma versão encontrada</h2>
      <p className="mx-auto mt-1 max-w-lg text-sm font-semibold text-slate-500 dark:text-slate-400">
        Não há histórico para este contexto e filtros. Isso não representa uma contagem de lançamentos ativos.
      </p>
    </div>
  );
}

function InactiveContextNotice() {
  return (
    <div className="flex items-start gap-3 border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-100">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-black">Contexto inativo em consulta histórica</p>
        <p className="mt-1 font-semibold">Os registros pertinentes continuam disponíveis para leitura. Não há ações de mutação nesta tela.</p>
      </div>
    </div>
  );
}

function HistoryErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const isForbidden = error instanceof ApiError && error.status === 403;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start justify-between gap-3 border border-rose-200 bg-rose-50 p-5 text-sm text-rose-950 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-100"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-black">{isForbidden ? 'Acesso negado ao histórico' : 'Não foi possível carregar o histórico'}</p>
          <p className="mt-1 font-semibold">
            {isForbidden
              ? 'Esta consulta está disponível somente para gestores autorizados deste hospital.'
              : 'Verifique a conexão e tente novamente. Nenhuma alteração foi realizada.'}
          </p>
        </div>
      </div>
      <button type="button" onClick={onRetry} className="inline-flex items-center gap-2 font-black underline">
        <RefreshCw size={14} aria-hidden="true" />
        Tentar novamente
      </button>
    </div>
  );
}

function parseCompetence(value: string | null): string | null {
  return value && /^\d{4}-\d{2}-01$/.test(value) ? value : null;
}

function parseVersionType(value: string | null): PAVersionType | null {
  return value === 'initial' || value === 'correction' || value === 'void' || value === 'reopen' ? value : null;
}

function parseStatus(value: string | null): PAEntryStatus | null {
  return value === 'active' || value === 'void' ? value : null;
}
