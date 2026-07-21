'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { InterventionDrawer as SharedInterventionDrawer } from '@/components/manager/InterventionDrawer';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  FileText,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { ApiError } from '@/lib/api/client';
import {
  invalidateManagerSWR,
  useInterventions,
  useManagerCockpit,
} from '@/lib/hooks/useManagerData';
import type {
  ManagerCockpitAction,
  ManagerCockpitFilters,
  ManagerCockpitItem,
  ManagerCockpitRiskFactor,
  EducationalIntervention,
  InterventionCreate,
  ManagerAIInterventionSuggestionResult,
  InterventionFilters,
  ManagerRef,
  RiskLevel,
} from '@/types';

const RISK_BADGE: Record<RiskLevel, { label: string; classes: string }> = {
  Alto: {
    label: 'Risco Alto',
    classes: 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200',
  },
  Medio: {
    label: 'Risco Médio',
    classes: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200',
  },
  Baixo: {
    label: 'Risco Baixo',
    classes: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200',
  },
};

const FACTOR_SEVERITY: Record<RiskLevel, { label: string; classes: string }> = {
  Alto: { label: 'Alta', classes: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-200' },
  Medio: { label: 'Média', classes: 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-200' },
  Baixo: { label: 'Baixa', classes: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200' },
};

const OPEN_INTERVENTIONS_FILTER: InterventionFilters = { status: 'open' };

type TeamWithStatus = ManagerRef & { is_active?: boolean; active?: boolean };

type InterventionDraft = {
  team: ManagerRef;
  factor?: ManagerCockpitRiskFactor;
};

type InterventionForm = {
  title: string;
  description: string;
};

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 408) {
      return 'A consulta demorou mais que o permitido. Tente novamente.';
    }
    if (error.status === 409) {
      return 'A intervenção já foi registrada. Atualize o cockpit e a lista de intervenções para conferir o registro.';
    }
    if (error.status === 422) {
      return 'Os dados da intervenção não são válidos. Confira o título e tente novamente.';
    }
    if (error.status === 429) {
      return 'Muitas solicitações em sequência. Aguarde alguns segundos e tente novamente.';
    }
  }
  if (error instanceof Error) return error.message;
  return 'Não foi possível concluir a ação. Revise os dados e tente novamente.';
}

function getFactorSeverity(score: number): RiskLevel {
  if (score >= 7) return 'Alto';
  if (score >= 4) return 'Medio';
  return 'Baixo';
}

function formatGeneratedAt(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

function stableFilters(filters: ManagerCockpitFilters): ManagerCockpitFilters {
  return {
    riskLevel: filters.riskLevel ?? null,
    teamId: filters.teamId ?? null,
    trackId: filters.trackId ?? null,
    doubtStatus: filters.doubtStatus ?? null,
    hasScheduleExposure: filters.hasScheduleExposure ?? null,
    ...(filters.cursor ? { cursor: filters.cursor } : {}),
  };
}

function RiskBadge({ level }: { level: RiskLevel }) {
  const cfg = RISK_BADGE[level];

  return (
    <span
      data-testid={`risk-badge-${level.toLowerCase()}`}
      className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-black ${cfg.classes}`}
    >
      {cfg.label}
    </span>
  );
}

function CounterPill({
  value,
  label,
  urgent = false,
}: {
  value: number;
  label: string;
  urgent?: boolean;
}) {
  return (
    <div
      className={`min-h-[66px] rounded-xl border px-3 py-3 ${
        urgent
          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
          : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/5 dark:bg-[#041329] dark:text-slate-200'
      }`}
    >
      <div className="text-lg font-black leading-none tabular-nums">{value}</div>
      <div className="mt-1.5 text-xs font-semibold leading-tight">{label}</div>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div
      aria-label="Carregando equipe"
      className="min-h-[260px] animate-pulse rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]"
    >
      <div className="flex justify-between gap-3">
        <div className="h-5 w-44 rounded bg-slate-200 dark:bg-white/10" />
        <div className="h-6 w-24 rounded bg-slate-200 dark:bg-white/10" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="h-12 rounded-xl bg-slate-100 dark:bg-[#041329]" />
        ))}
      </div>
      <div className="mt-5 h-20 rounded-xl bg-slate-100 dark:bg-[#041329]" />
    </div>
  );
}

function RiskFactorList({
  factors,
  team,
  onCreateFromFactor,
  disabled = false,
}: {
  factors: ManagerCockpitRiskFactor[];
  team: ManagerRef;
  onCreateFromFactor: (draft: InterventionDraft) => void;
  disabled?: boolean;
}) {
  if (factors.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold text-slate-500 dark:border-white/10 dark:bg-[#041329] dark:text-slate-400">
        Nenhum fator de risco identificado para esta equipe.
      </p>
    );
  }

  return (
    <div className="space-y-2" data-testid="risk-factor-list">
      {factors.map((factor) => {
        const severity = getFactorSeverity(factor.score);
        const severityConfig = FACTOR_SEVERITY[severity];

        return (
          <div
            key={`${factor.type}-${factor.label}`}
            className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-white/5 dark:bg-[#041329]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-black text-slate-900 dark:text-white">{factor.label}</span>
                  <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${severityConfig.classes}`}>
                    {severityConfig.label}
                  </span>
                </div>
                <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Categoria {factor.type} · pontuação {factor.score}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onCreateFromFactor({ team, factor })}
                disabled={disabled}
                title={disabled ? 'Indisponível enquanto houver dados parciais' : undefined}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
                aria-label={`Criar intervenção para ${factor.label}`}
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>

            {factor.evidences.length > 0 && (
              <ul className="mt-2 space-y-1">
                {factor.evidences.map((evidence) => (
                  <li
                    key={`${evidence.source}-${evidence.label}-${evidence.referenceId ?? 'none'}`}
                    className="text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    <span className="font-medium">{evidence.label}</span>
                    {evidence.value ? `: ${evidence.value}` : ''}
                    {evidence.occurredAt ? ` · ${formatGeneratedAt(evidence.occurredAt)}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function QuickActionBar({
  item,
  onCreateIntervention,
}: {
  item: ManagerCockpitItem;
  onCreateIntervention: (draft: InterventionDraft) => void;
}) {
  const teamId = item.team.id;
  const defaultActions: ManagerCockpitAction[] = [
    { type: 'users_by_team', label: 'Equipe', href: `/manager/users?team_id=${teamId}` },
    { type: 'doubts_by_team', label: 'Dúvidas', href: `/manager/doubts?team_id=${teamId}` },
    { type: 'tracks_by_team', label: 'Trilhas', href: `/manager/tracks?team_id=${teamId}` },
    { type: 'schedule', label: 'Escala', href: '/manager/schedule' },
  ];
  const actions = [...item.actions, ...defaultActions].filter(
    (action, index, all) => all.findIndex((current) => current.type === action.type) === index
  );
  const hasCreateAction = actions.some(
    (action) => action.type === 'create_intervention' && action.enabled !== false
  );
  const canCreateIntervention = Boolean(teamId && hasCreateAction && !item.partialData);

  return (
    <div className="flex flex-wrap gap-2 pt-1" data-testid="quick-actions">
      {actions
        .filter((action) => action.type !== 'create_intervention')
        .map((action) => {
          const disabled = item.partialData || action.enabled === false;
          const content = (
            <>
              {action.type.includes('user') ? <Users size={15} aria-hidden="true" /> : null}
              {action.type.includes('doubt') ? <FileText size={15} aria-hidden="true" /> : null}
              {action.type.includes('track') ? <BookOpen size={15} aria-hidden="true" /> : null}
              {action.type.includes('schedule') ? <CalendarDays size={15} aria-hidden="true" /> : null}
              {action.label}
            </>
          );
          const className = `inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 transition hover:bg-slate-50 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#0d1c32] dark:text-slate-200 dark:hover:bg-white/5 ${
            disabled ? 'cursor-not-allowed opacity-50' : ''
          }`;

          if (disabled) {
            return (
              <button
                key={action.type}
                type="button"
                disabled
                title={
                  action.disabledReason ||
                  (item.partialData ? 'Indisponível enquanto houver dados parciais' : undefined)
                }
                className={className}
                data-testid={`action-${action.type}`}
              >
                {content}
              </button>
            );
          }

          return (
            <Link key={action.type} href={action.href} className={className} data-testid={`action-${action.type}`}>
              {content}
            </Link>
          );
        })}
      <button
        type="button"
        onClick={() => onCreateIntervention({ team: item.team })}
        disabled={!canCreateIntervention}
        title={item.partialData ? 'Indisponível enquanto houver dados parciais' : undefined}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[#041329] px-3 py-2 text-xs font-black text-white transition hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:bg-[#E9C349] dark:text-[#041329]"
        data-testid="action-create_intervention"
        aria-label={`Criar intervenção para ${item.team.name}`}
      >
        <Plus size={15} aria-hidden="true" />
        Criar intervenção
      </button>
    </div>
  );
}

function TeamRiskCard({
  item,
  onCreateIntervention,
  onAiSuggestion,
}: {
  item: ManagerCockpitItem;
  onCreateIntervention: (draft: InterventionDraft) => void;
  onAiSuggestion: (draft: InterventionCreate) => void;
}) {
  const team = item.team as TeamWithStatus;
  const isActive = team.is_active ?? team.active ?? true;

  return (
    <article
      data-testid="team-card"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_18px_35px_-22px_rgba(4,19,41,0.28)] dark:border-white/10 dark:bg-[#0d1c32] dark:shadow-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-950 dark:text-white">{item.team.name}</h2>
          <p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">
            {isActive ? 'Equipe ativa' : 'Equipe inativa'} · {item.counters.doctorsCount}{' '}
            {item.counters.doctorsCount === 1 ? 'médico' : 'médicos'}
          </p>
        </div>
        <RiskBadge level={item.riskLevel} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <CounterPill
          value={item.counters.doctorsCount}
          label={item.counters.doctorsCount === 1 ? 'médico' : 'médicos'}
        />
        <CounterPill
          value={item.counters.pendingDoubtsCount}
          label={item.counters.pendingDoubtsCount === 1 ? 'dúvida pendente' : 'dúvidas pendentes'}
        />
        <CounterPill value={item.counters.criticalDoubtsCount} label="SLA estourado" urgent />
        <CounterPill
          value={item.counters.delayedTracksCount}
          label={item.counters.delayedTracksCount === 1 ? 'trilha crítica' : 'trilhas críticas'}
          urgent
        />
        <CounterPill
          value={item.counters.openInterventionsCount}
          label={
            item.counters.openInterventionsCount === 1
              ? 'intervenção aberta'
              : 'intervenções abertas'
          }
        />
        <CounterPill
          value={item.counters.scheduleExposuresCount}
          label={
            item.counters.scheduleExposuresCount === 1
              ? 'exposição em escala'
              : 'exposições em escala'
          }
        />
      </div>

      {item.partialData && (
        <div
          className="mt-4 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          data-testid="partial-data-notice"
        >
          <AlertTriangle className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
          <span>
            Dados parciais: revise antes de agir. {item.partialDataReason || 'fontes indisponíveis'}
          </span>
        </div>
      )}

      <div className="mt-4">
        <h3 className="mb-2 text-xs font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Fatores de risco</h3>
        <RiskFactorList
          factors={item.riskFactors}
          team={item.team}
          onCreateFromFactor={onCreateIntervention}
          disabled={item.partialData}
        />
      </div>

      <div className="mt-4">
        <ManagerAiActions
          suggestionRequest={{
            source_type: 'cockpit',
            team_id: item.team.id,
            factors: item.riskFactors,
          }}
          summaryRequest={{
            source_type: 'cockpit',
            team_id: item.team.id,
            factors: item.riskFactors,
          }}
          disabled={item.partialData}
          onSuggestionReady={(result: ManagerAIInterventionSuggestionResult) =>
            onAiSuggestion({
              teamId: result.team_id,
              doctorId: result.doctor_id ?? undefined,
              originType: result.origin_type,
              title: result.title,
              description: result.description,
            })
          }
        />
      </div>

      <div className="mt-4">
        <QuickActionBar item={item} onCreateIntervention={onCreateIntervention} />
      </div>
    </article>
  );
}

function FilterBar({
  filters,
  teams,
  onChange,
  onClear,
}: {
  filters: ManagerCockpitFilters;
  teams: ManagerRef[];
  onChange: (filters: Partial<ManagerCockpitFilters>) => void;
  onClear: () => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const hasFilters = Object.entries(filters).some(
    ([key, value]) =>
      key !== 'cursor' && value !== null && value !== undefined && value !== ''
  );

  return (
    <section
      className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]"
      aria-label="Filtros operacionais"
      data-testid="filter-bar"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
          <Filter size={16} className="text-indigo-600 dark:text-[#E9C349]" aria-hidden="true" />
          Filtros operacionais
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 lg:hidden dark:border-white/10 dark:text-white"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((current) => !current)}
          data-testid="toggle-filters"
        >
          {isExpanded ? 'Ocultar' : 'Exibir'}
          <Filter size={14} aria-hidden="true" />
        </button>
      </div>
      <div className={`${isExpanded ? 'grid' : 'hidden'} mt-4 gap-3 sm:grid-cols-2 lg:grid`}>
        <label className="space-y-1 text-sm">
          <span className="font-bold text-slate-700 dark:text-slate-300">Risco</span>
          <select
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
            value={filters.riskLevel ?? ''}
            onChange={(event) =>
              onChange({ riskLevel: (event.target.value as RiskLevel) || null })
            }
            data-testid="filter-risk-level"
            aria-label="Filtrar por nível de risco"
          >
            <option value="">Todos</option>
            <option value="Alto">Alto</option>
            <option value="Medio">Médio</option>
            <option value="Baixo">Baixo</option>
          </select>
        </label>

        <label className="space-y-1 text-sm">
          <span className="font-bold text-slate-700 dark:text-slate-300">Equipe</span>
          <select
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
            value={filters.teamId ?? ''}
            onChange={(event) => onChange({ teamId: event.target.value || null })}
            data-testid="filter-team"
            aria-label="Filtrar por equipe"
          >
            <option value="">Todas</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-sm">
          <span className="font-bold text-slate-700 dark:text-slate-300">Trilha</span>
          <input
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
            value={filters.trackId ?? ''}
            onChange={(event) => onChange({ trackId: event.target.value || null })}
            placeholder="ID da trilha"
            data-testid="filter-track"
            aria-label="Filtrar por trilha"
          />
        </label>

        <label className="space-y-1 text-sm">
          <span className="font-bold text-slate-700 dark:text-slate-300">Dúvidas</span>
          <select
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
            value={filters.doubtStatus ?? ''}
            onChange={(event) =>
              onChange({ doubtStatus: (event.target.value as 'pending' | 'answered') || null })
            }
            data-testid="filter-doubt-status"
            aria-label="Filtrar por status de dúvida"
          >
            <option value="">Todas</option>
            <option value="pending">Pendentes</option>
            <option value="answered">Respondidas</option>
          </select>
        </label>

        <label className="space-y-1 text-sm">
          <span className="font-bold text-slate-700 dark:text-slate-300">Escala</span>
          <select
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
            value={
              filters.hasScheduleExposure === null || filters.hasScheduleExposure === undefined
                ? ''
                : String(filters.hasScheduleExposure)
            }
            onChange={(event) => {
              const value = event.target.value;
              onChange({ hasScheduleExposure: value === '' ? null : value === 'true' });
            }}
            data-testid="filter-schedule-exposure"
            aria-label="Filtrar por exposição em escala"
          >
            <option value="">Todas</option>
            <option value="true">Com exposição</option>
            <option value="false">Sem exposição</option>
          </select>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {hasFilters ? (
          <span className="rounded-lg bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-200">
            Filtros aplicados
          </span>
        ) : (
          <span className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 dark:bg-white/5 dark:text-slate-300">
            Sem filtros
          </span>
        )}
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-black text-slate-700 transition hover:bg-slate-50 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
          data-testid="clear-filters"
        >
          <X size={14} aria-hidden="true" />
          Limpar filtros
        </button>
      </div>
    </section>
  );
}

function InterventionReceipt({
  intervention,
  onDismiss,
}: {
  intervention: EducationalIntervention;
  onDismiss: () => void;
}) {
  return (
    <section
      className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900 dark:bg-emerald-950/20"
      aria-labelledby="intervention-receipt-title"
      data-testid="intervention-receipt"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <CheckCircle2
            className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-300"
            size={20}
            aria-hidden="true"
          />
          <div>
            <h2 id="intervention-receipt-title" className="font-black text-emerald-900 dark:text-emerald-100">
              Intervenção criada
            </h2>
            <p className="mt-1 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
              O contrato retornado pelo servidor foi registrado sem recarregar a página.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-emerald-800 transition hover:bg-emerald-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:text-emerald-200 dark:hover:bg-emerald-900/40"
          aria-label="Fechar confirmação da intervenção"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">ID</dt>
          <dd className="mt-1 break-all font-mono text-xs font-bold text-emerald-950 dark:text-emerald-100">{intervention.id}</dd>
        </div>
        <div>
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">team_id</dt>
          <dd className="mt-1 break-all font-mono text-xs font-bold text-emerald-950 dark:text-emerald-100">{intervention.teamId}</dd>
        </div>
        <div>
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">risk_factor_type</dt>
          <dd className="mt-1 font-bold text-emerald-950 dark:text-emerald-100">{intervention.riskFactorType ?? 'Não informado'}</dd>
        </div>
        <div>
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">Estado</dt>
          <dd className="mt-1 font-bold text-emerald-950 dark:text-emerald-100" data-testid="intervention-receipt-status">{intervention.status}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">Título</dt>
          <dd className="mt-1 font-black text-emerald-950 dark:text-emerald-100">{intervention.title}</dd>
        </div>
        <div>
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">Criada em</dt>
          <dd className="mt-1 font-bold text-emerald-950 dark:text-emerald-100">{formatGeneratedAt(intervention.createdAt) ?? intervention.createdAt}</dd>
        </div>
        <div>
          <dt className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">Atualizada em</dt>
          <dd className="mt-1 font-bold text-emerald-950 dark:text-emerald-100">{formatGeneratedAt(intervention.updatedAt) ?? intervention.updatedAt}</dd>
        </div>
      </dl>
    </section>
  );
}

function validateInterventionTitle(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return 'Informe um título para a intervenção.';
  if (normalized.length > 200) return 'O título deve ter no máximo 200 caracteres.';
  return null;
}

function InterventionDialog({
  draft,
  onClose,
  onSubmit,
  isSubmitting,
  error,
}: {
  draft: InterventionDraft | null;
  onClose: () => void;
  onSubmit: (form: InterventionForm) => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
}) {
  const [form, setForm] = useState<InterventionForm>({
    title: '',
    description: '',
  });
  const [titleTouched, setTitleTouched] = useState(false);

  useEffect(() => {
    if (!draft) return;
    setForm({ title: '', description: '' });
    setTitleTouched(false);
  }, [draft]);

  if (!draft) return null;

  const titleError = titleTouched ? validateInterventionTitle(form.title) : null;
  const canSubmit = Boolean(draft.team.id && !validateInterventionTitle(form.title)) && !isSubmitting;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="intervention-drawer-title">
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-slate-950/30 focus:outline-none focus:ring-2 focus:ring-cyan-300 focus:ring-inset"
        aria-label="Fechar painel de intervenção"
        onClick={onClose}
      />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-xl flex-col bg-white shadow-xl dark:bg-[#0d1c32]">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div>
            <h2 id="intervention-drawer-title" className="text-lg font-black text-slate-950 dark:text-white">
              Nova intervenção educacional
            </h2>
            <p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">
              Equipe: {draft.team.name}
              {draft.factor ? ` · fator: ${draft.factor.label}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:text-slate-300 dark:hover:bg-white/5"
            aria-label="Fechar"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form
          className="flex flex-1 flex-col overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            setTitleTouched(true);
            const nextTitleError = validateInterventionTitle(form.title);
            if (nextTitleError || !canSubmit) return;
            void onSubmit({ ...form, title: form.title.trim() });
          }}
        >
          <div className="flex-1 space-y-4 px-5 py-4">
            <label className="block space-y-1 text-sm">
              <span className="font-bold text-slate-700 dark:text-slate-300">Título</span>
              <input
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
                value={form.title}
                onChange={(event) => {
                  setTitleTouched(true);
                  setForm((current) => ({ ...current, title: event.target.value }));
                }}
                aria-invalid={Boolean(titleError)}
                aria-describedby={titleError ? 'intervention-title-error' : 'intervention-title-count'}
                aria-label="Título da intervenção"
              />
              <div className="flex items-start justify-between gap-3 text-xs font-semibold">
                {titleError ? (
                  <span
                    id="intervention-title-error"
                    className="text-red-700 dark:text-red-300"
                    role="alert"
                    data-testid="intervention-title-error"
                  >
                    {titleError}
                  </span>
                ) : (
                  <span />
                )}
                <span
                  id="intervention-title-count"
                  className="shrink-0 text-slate-500 dark:text-slate-400"
                  aria-live="polite"
                >
                  {form.title.trim().length}/200
                </span>
              </div>
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-bold text-slate-700 dark:text-slate-300">Descrição</span>
              <textarea
                className="min-h-[120px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#041329] dark:text-white"
                value={form.description}
                onChange={(event) =>
                  setForm((current) => ({ ...current, description: event.target.value }))
                }
                aria-label="Descrição da intervenção"
              />
            </label>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                {error}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-4 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 rounded-lg bg-[#041329] px-4 py-2 text-sm font-black text-white transition hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-cyan-300 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 dark:bg-[#E9C349] dark:text-[#041329]"
            >
              {isSubmitting ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              Criar intervenção
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}

export default function ManagerCockpitPage() {
  const [filters, setFilters] = useState<ManagerCockpitFilters>({});
  const [cursorHistory, setCursorHistory] = useState<Array<string | null>>([]);
  const normalizedFilters = useMemo(() => stableFilters(filters), [filters]);
  const { cockpit, nextCursor, isLoading, isValidating, isError, refresh } =
    useManagerCockpit(normalizedFilters);
  const { createIntervention, refresh: refreshInterventions } =
    useInterventions(OPEN_INTERVENTIONS_FILTER);
  const [draft, setDraft] = useState<InterventionDraft | null>(null);
  const [aiDraft, setAiDraft] = useState<InterventionCreate | null>(null);
  const [createdIntervention, setCreatedIntervention] = useState<EducationalIntervention | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [isSubmittingIntervention, setIsSubmittingIntervention] = useState(false);
  const generatedAt = formatGeneratedAt(cockpit?.generatedAt);
  const items = cockpit?.items ?? [];
  const teams = cockpit?.availableFilters.teams ?? [];
  const isRefreshing = Boolean(isValidating && cockpit && !isLoading);
  const isBusy = isLoading || isRefreshing;

  function handleFilterChange(partial: Partial<ManagerCockpitFilters>) {
    setCursorHistory([]);
    setFilters((current) => ({ ...current, ...partial, cursor: null }));
  }

  function handleClearFilters() {
    setCursorHistory([]);
    setFilters({});
    void invalidateManagerSWR(['manager-cockpit']);
  }

  async function handleRefresh() {
    setCursorHistory([]);
    setFilters((current) => ({ ...current, cursor: null }));
    await invalidateManagerSWR(['manager-cockpit']);
    await refresh();
  }

  function handleNextPage() {
    if (!nextCursor) return;
    setCursorHistory((history) => [...history, normalizedFilters.cursor ?? null]);
    setFilters((current) => ({ ...current, cursor: nextCursor }));
  }

  function handlePreviousPage() {
    const previousCursor = cursorHistory[cursorHistory.length - 1];
    if (previousCursor === undefined) return;
    setCursorHistory((history) => history.slice(0, -1));
    setFilters((current) => ({ ...current, cursor: previousCursor }));
  }

  async function handleCreateIntervention(form: InterventionForm) {
    if (!draft?.team.id || !form.title.trim()) return;

    setIsSubmittingIntervention(true);
    setDrawerError(null);

    try {
      const created = await createIntervention({
        teamId: draft.team.id,
        originType: 'cockpit',
        riskFactorType: draft.factor?.type,
        title: form.title.trim(),
        description: form.description.trim() || undefined,
      });
      setCreatedIntervention(created);
      setDraft(null);
      await Promise.allSettled([refresh(), refreshInterventions()]);
    } catch (error: unknown) {
      setDrawerError(getErrorMessage(error));
    } finally {
      setIsSubmittingIntervention(false);
    }
  }

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-6 pb-20">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-white/10 dark:bg-[#0d1c32] md:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-3 text-[10px] font-black uppercase tracking-[0.35em] text-slate-500 dark:text-slate-400">
              Gestão educacional
            </p>
            <h1 className="text-3xl font-black text-slate-950 dark:text-white md:text-5xl">Cockpit gerencial</h1>
            <p className="mt-2 max-w-2xl text-sm font-semibold leading-6 text-slate-600 dark:text-slate-300">
              Fila operacional por equipe com risco explicável e ações gerenciais.
            </p>
            {generatedAt && (
              <p className="mt-3 text-xs font-bold text-slate-500 dark:text-slate-400" data-testid="generated-at">
                Gerado em {generatedAt}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isBusy}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-700 transition hover:bg-slate-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            data-testid="refresh-button"
          >
            <RefreshCw className={isBusy ? 'animate-spin' : ''} size={16} aria-hidden="true" />
            {isRefreshing ? 'Atualizando' : 'Atualizar'}
          </button>
          </div>
        </header>

        {createdIntervention && (
          <InterventionReceipt
            intervention={createdIntervention}
            onDismiss={() => setCreatedIntervention(null)}
          />
        )}

        <FilterBar
          filters={normalizedFilters}
          teams={teams}
          onChange={handleFilterChange}
          onClear={handleClearFilters}
        />

        {isBusy && (
          <div data-testid="loading-state" className="grid gap-4 lg:grid-cols-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        )}

        {!isBusy && isError && (
          <section
            data-testid="error-state"
            className="rounded-2xl border border-red-200 bg-red-50 p-6 dark:border-red-900 dark:bg-red-950/30"
            role="alert"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-black text-red-800 dark:text-red-200">Não foi possível carregar o cockpit.</h2>
                <p className="mt-1 text-sm font-semibold text-red-700 dark:text-red-300">{getErrorMessage(isError)}</p>
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-black text-white transition hover:bg-red-700 active:scale-[0.98]"
                data-testid="retry-button"
              >
                <RefreshCw size={16} aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          </section>
        )}

        {!isBusy && !isError && items.length === 0 && (
          <section
            data-testid="empty-state"
            className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-white/10 dark:bg-[#0d1c32]"
          >
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Nenhum item encontrado para os filtros aplicados.
            </h2>
            <p className="mt-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
              Ajuste risco, equipe, trilha, status de dúvida ou exposição em escala para ampliar a fila.
            </p>
            <button
              type="button"
              onClick={handleClearFilters}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-black text-slate-700 transition hover:bg-slate-50 active:scale-[0.98] dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              Limpar filtros
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </section>
        )}

        {!isBusy && !isError && items.length > 0 && (
          <section data-testid="cockpit-queue" className="grid gap-4 lg:grid-cols-2">
            {items.map((item) => (
              <TeamRiskCard
                key={item.team.id}
                item={item}
                onCreateIntervention={(nextDraft) => {
                  setDrawerError(null);
                  setCreatedIntervention(null);
                  setDraft(nextDraft);
                }}
                onAiSuggestion={setAiDraft}
              />
            ))}
          </section>
        )}

        {!isBusy && !isError && (nextCursor || cursorHistory.length > 0) && (
          <nav
            aria-label="Paginação do cockpit"
            className="flex items-center justify-between border-t border-slate-200 pt-4 dark:border-white/10"
            data-testid="cockpit-pagination"
          >
            <button
              type="button"
              onClick={handlePreviousPage}
              disabled={cursorHistory.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
              data-testid="previous-page"
            >
              Voltar
            </button>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Página {cursorHistory.length + 1}
            </span>
            <button
              type="button"
              onClick={handleNextPage}
              disabled={!nextCursor}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
              data-testid="next-page"
            >
              Próxima página
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </nav>
        )}
      </div>

      <InterventionDialog
        draft={draft}
        onClose={() => setDraft(null)}
        onSubmit={handleCreateIntervention}
        isSubmitting={isSubmittingIntervention}
        error={drawerError}
      />
      <SharedInterventionDrawer
        isOpen={Boolean(aiDraft)}
        title="Intervenção sugerida por IA"
        draft={aiDraft}
        allowDueDate={false}
        onClose={() => setAiDraft(null)}
      />
    </DashboardLayout>
  );
}
