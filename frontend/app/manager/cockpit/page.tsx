'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { InterventionDrawer as SharedInterventionDrawer } from '@/components/manager/InterventionDrawer';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  FileText,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import {
  invalidateManagerSWR,
  useInterventions,
  useManagerCockpit,
} from '@/lib/hooks/useManagerData';
import type {
  CockpitAction,
  CockpitFilters,
  CockpitItem,
  CockpitRiskFactor,
  InterventionCreate,
  ManagerAIInterventionSuggestionResult,
  InterventionFilters,
  ManagerRef,
  ManagerRiskLevel,
} from '@/types';

const RISK_BADGE: Record<ManagerRiskLevel, { label: string; classes: string }> = {
  Alto: {
    label: 'Alto Risco',
    classes:
      'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300',
  },
  Medio: {
    label: 'Médio Risco',
    classes:
      'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
  Baixo: {
    label: 'Baixo Risco',
    classes:
      'border-green-200 bg-green-50 text-green-700 dark:border-green-500/30 dark:bg-green-500/10 dark:text-green-300',
  },
};

const FACTOR_SEVERITY: Record<ManagerRiskLevel, { label: string; classes: string }> = {
  Alto: { label: 'Alta', classes: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300' },
  Medio: {
    label: 'Média',
    classes: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
  Baixo: {
    label: 'Baixa',
    classes: 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300',
  },
};

const OPEN_INTERVENTIONS_FILTER: InterventionFilters = { status: 'open' };

type TeamWithStatus = ManagerRef & { is_active?: boolean; active?: boolean };

type InterventionDraft = {
  team: ManagerRef;
  factor?: CockpitRiskFactor;
};

type InterventionForm = {
  title: string;
  description: string;
  dueDate: string;
};

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Não foi possível concluir a ação. Revise os dados e tente novamente.';
}

function getFactorSeverity(score: number): ManagerRiskLevel {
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

function stableFilters(filters: CockpitFilters): CockpitFilters {
  return {
    risk_level: filters.risk_level ?? null,
    team_id: filters.team_id ?? null,
    track_id: filters.track_id ?? null,
    doubt_status: filters.doubt_status ?? null,
    has_schedule_exposure: filters.has_schedule_exposure ?? null,
  };
}

function RiskBadge({ level }: { level: ManagerRiskLevel }) {
  const cfg = RISK_BADGE[level];

  return (
    <span
      data-testid={`risk-badge-${level.toLowerCase()}`}
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${cfg.classes}`}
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
      className={`rounded-lg border px-3 py-2 ${
        urgent
          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300'
          : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-[#041329] dark:text-slate-200'
      }`}
    >
      <div className="text-base font-semibold leading-none">{value}</div>
      <div className="mt-1 text-xs leading-tight">{label}</div>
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
        <div className="h-6 w-24 rounded-full bg-slate-200 dark:bg-white/10" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="h-12 rounded-lg bg-slate-100 dark:bg-white/5" />
        ))}
      </div>
      <div className="mt-5 h-20 rounded-lg bg-slate-100 dark:bg-white/5" />
    </div>
  );
}

function RiskFactorList({
  factors,
  team,
  onCreateFromFactor,
}: {
  factors: CockpitRiskFactor[];
  team: ManagerRef;
  onCreateFromFactor: (draft: InterventionDraft) => void;
}) {
  if (factors.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:border-white/10 dark:bg-[#041329] dark:text-slate-400">
        Nenhum fator de risco retornado para esta equipe.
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
            className="rounded-xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-[#041329]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">{factor.label}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${severityConfig.classes}`}>
                    {severityConfig.label}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Tipo {factor.type} · score {factor.score}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onCreateFromFactor({ team, factor })}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
                aria-label={`Criar intervenção para ${factor.label}`}
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>

            {factor.evidences.length > 0 && (
              <ul className="mt-2 space-y-1">
                {factor.evidences.map((evidence) => (
                  <li
                    key={`${evidence.source}-${evidence.label}-${evidence.reference_id ?? 'none'}`}
                    className="text-xs text-slate-600 dark:text-slate-400"
                  >
                    <span className="font-medium">{evidence.label}</span>
                    {evidence.value ? `: ${evidence.value}` : ''}
                    {evidence.occurred_at ? ` · ${formatGeneratedAt(evidence.occurred_at)}` : ''}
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
  item: CockpitItem;
  onCreateIntervention: (draft: InterventionDraft) => void;
}) {
  const teamId = item.team.id;
  const defaultActions: CockpitAction[] = [
    { type: 'users_by_team', label: 'Equipe', href: `/manager/users?team_id=${teamId}` },
    { type: 'doubts_by_team', label: 'Dúvidas', href: `/manager/doubts?team_id=${teamId}` },
    { type: 'tracks_by_team', label: 'Trilhas', href: `/manager/tracks?team_id=${teamId}` },
    { type: 'schedule', label: 'Escala', href: '/manager/schedule' },
  ];
  const actions = [...item.actions, ...defaultActions].filter(
    (action, index, all) => all.findIndex((current) => current.type === action.type) === index
  );
  const hasCreateAction = actions.some((action) => action.type === 'create_intervention');
  const canCreateIntervention = Boolean(teamId && hasCreateAction);

  return (
    <div className="flex flex-wrap gap-2 pt-1" data-testid="quick-actions">
      {actions
        .filter((action) => action.type !== 'create_intervention')
        .map((action) => (
          <Link
            key={action.type}
            href={action.href}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-white/10 dark:bg-[#041329] dark:text-slate-200 dark:hover:bg-white/5"
            data-testid={`action-${action.type}`}
          >
            {action.type.includes('user') ? <Users size={15} aria-hidden="true" /> : null}
            {action.type.includes('doubt') ? <FileText size={15} aria-hidden="true" /> : null}
            {action.type.includes('track') ? <BookOpen size={15} aria-hidden="true" /> : null}
            {action.type.includes('schedule') ? <CalendarDays size={15} aria-hidden="true" /> : null}
            {action.label}
          </Link>
        ))}
      <button
        type="button"
        onClick={() => onCreateIntervention({ team: item.team })}
        disabled={!canCreateIntervention}
        className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-[#E9C349] dark:text-[#041329] dark:hover:bg-[#d9b53f] dark:disabled:bg-white/10 dark:disabled:text-slate-500"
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
  item: CockpitItem;
  onCreateIntervention: (draft: InterventionDraft) => void;
  onAiSuggestion: (draft: InterventionCreate) => void;
}) {
  const team = item.team as TeamWithStatus;
  const isActive = team.is_active ?? team.active ?? true;

  return (
    <article
      data-testid="team-card"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#0d1c32] dark:shadow-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950 dark:text-white">{item.team.name}</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {isActive ? 'Equipe ativa' : 'Equipe inativa'} · {item.counters.doctors_count} médicos
          </p>
        </div>
        <RiskBadge level={item.risk_level} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <CounterPill value={item.counters.doctors_count} label="médicos" />
        <CounterPill value={item.counters.pending_doubts_count} label="dúvidas pendentes" />
        <CounterPill value={item.counters.critical_doubts_count} label="SLA estourado" urgent />
        <CounterPill value={item.counters.delayed_tracks_count} label="trilhas críticas" urgent />
        <CounterPill value={item.counters.open_interventions_count} label="intervenções abertas" />
        <CounterPill value={item.counters.schedule_exposures_count} label="exposição em escala" />
      </div>

      {item.partial_data.length > 0 && (
        <div
          className="mt-4 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          data-testid="partial-data-notice"
        >
          <AlertTriangle className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
          <span>Dados parciais: {item.partial_data.join(', ')}</span>
        </div>
      )}

      <div className="mt-4">
        <h3 className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Fatores de risco</h3>
        <RiskFactorList
          factors={item.risk_factors}
          team={item.team}
          onCreateFromFactor={onCreateIntervention}
        />
      </div>

      <div className="mt-4">
        <ManagerAiActions
          suggestionRequest={{
            source_type: 'cockpit',
            team_id: item.team.id,
            factors: item.risk_factors,
          }}
          summaryRequest={{
            source_type: 'cockpit',
            team_id: item.team.id,
            factors: item.risk_factors,
          }}
          onSuggestionReady={(result: ManagerAIInterventionSuggestionResult) =>
            onAiSuggestion({
              team_id: result.team_id,
              doctor_id: result.doctor_id ?? undefined,
              origin_type: result.origin_type,
              title: result.title,
              description: result.description,
              due_date: result.due_date ?? undefined,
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
  filters: CockpitFilters;
  teams: ManagerRef[];
  onChange: (filters: Partial<CockpitFilters>) => void;
  onClear: () => void;
}) {
  const hasFilters = Object.values(filters).some(
    (value) => value !== null && value !== undefined && value !== ''
  );

  const fieldClass =
    'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-white/10 dark:bg-[#041329] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-[#E9C349] dark:focus:ring-[#E9C349]/20';

  return (
    <section
      className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#0d1c32]"
      aria-label="Filtros operacionais"
      data-testid="filter-bar"
    >
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <Filter size={16} className="text-indigo-600 dark:text-[#E9C349]" aria-hidden="true" />
        Filtros operacionais
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="space-y-1 text-sm">
          <span className="font-medium text-slate-700 dark:text-slate-300">Risco</span>
          <select
            className={fieldClass}
            value={filters.risk_level ?? ''}
            onChange={(event) =>
              onChange({ risk_level: (event.target.value as ManagerRiskLevel) || null })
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
          <span className="font-medium text-slate-700 dark:text-slate-300">Equipe</span>
          <select
            className={fieldClass}
            value={filters.team_id ?? ''}
            onChange={(event) => onChange({ team_id: event.target.value || null })}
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
          <span className="font-medium text-slate-700 dark:text-slate-300">Trilha</span>
          <input
            className={fieldClass}
            value={filters.track_id ?? ''}
            onChange={(event) => onChange({ track_id: event.target.value || null })}
            placeholder="ID da trilha"
            data-testid="filter-track"
            aria-label="Filtrar por trilha"
          />
        </label>

        <label className="space-y-1 text-sm">
          <span className="font-medium text-slate-700 dark:text-slate-300">Dúvidas</span>
          <select
            className={fieldClass}
            value={filters.doubt_status ?? ''}
            onChange={(event) =>
              onChange({ doubt_status: (event.target.value as 'pending' | 'answered') || null })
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
          <span className="font-medium text-slate-700 dark:text-slate-300">Escala</span>
          <select
            className={fieldClass}
            value={
              filters.has_schedule_exposure === null || filters.has_schedule_exposure === undefined
                ? ''
                : String(filters.has_schedule_exposure)
            }
            onChange={(event) => {
              const value = event.target.value;
              onChange({ has_schedule_exposure: value === '' ? null : value === 'true' });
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
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 dark:bg-[#E9C349]/15 dark:text-[#E9C349]">
            Filtros aplicados
          </span>
        ) : (
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
            Sem filtros
          </span>
        )}
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
          data-testid="clear-filters"
        >
          <X size={14} aria-hidden="true" />
          Limpar filtros
        </button>
      </div>
    </section>
  );
}

function InterventionDrawer({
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
    dueDate: '',
  });

  if (!draft) return null;

  const canSubmit = Boolean(draft.team.id && form.title.trim()) && !isSubmitting;
  const drawerFieldClass =
    'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-white/10 dark:bg-[#041329] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-[#E9C349] dark:focus:ring-[#E9C349]/20';

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="intervention-drawer-title">
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-slate-950/30 dark:bg-black/60"
        aria-label="Fechar drawer de intervenção"
        onClick={onClose}
      />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-xl flex-col bg-white shadow-xl dark:bg-[#0d1c32]">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div>
            <h2 id="intervention-drawer-title" className="text-lg font-semibold text-slate-950 dark:text-white">
              Nova intervenção educacional
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Equipe: {draft.team.name}
              {draft.factor ? ` · fator: ${draft.factor.label}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:text-slate-300 dark:hover:bg-white/10"
            aria-label="Fechar"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form
          className="flex flex-1 flex-col overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit) {
              void onSubmit(form);
            }
          }}
        >
          <div className="flex-1 space-y-4 px-5 py-4">
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Título</span>
              <input
                className={drawerFieldClass}
                value={form.title}
                onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                required
                aria-label="Título da intervenção"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Descrição</span>
              <textarea
                className={`min-h-[120px] resize-y ${drawerFieldClass}`}
                value={form.description}
                onChange={(event) =>
                  setForm((current) => ({ ...current, description: event.target.value }))
                }
                aria-label="Descrição da intervenção"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Prazo</span>
              <input
                type="date"
                className={drawerFieldClass}
                value={form.dueDate}
                onChange={(event) => setForm((current) => ({ ...current, dueDate: event.target.value }))}
                aria-label="Prazo da intervenção"
              />
            </label>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300" role="alert">
                {error}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-4 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 dark:bg-[#E9C349] dark:text-[#041329] dark:hover:bg-[#d9b53f] dark:disabled:bg-white/10 dark:disabled:text-slate-500"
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
  const [filters, setFilters] = useState<CockpitFilters>({});
  const normalizedFilters = useMemo(() => stableFilters(filters), [filters]);
  const { cockpit, isLoading, isError, refresh } = useManagerCockpit(normalizedFilters);
  const { createIntervention, refresh: refreshInterventions } =
    useInterventions(OPEN_INTERVENTIONS_FILTER);
  const [draft, setDraft] = useState<InterventionDraft | null>(null);
  const [aiDraft, setAiDraft] = useState<InterventionCreate | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [isSubmittingIntervention, setIsSubmittingIntervention] = useState(false);
  const generatedAt = formatGeneratedAt(cockpit?.generated_at);
  const items = cockpit?.items ?? [];
  const teams = cockpit?.available_filters.teams ?? [];

  function handleFilterChange(partial: Partial<CockpitFilters>) {
    setFilters((current) => ({ ...current, ...partial }));
  }

  function handleClearFilters() {
    setFilters({});
    void invalidateManagerSWR(['manager-cockpit']);
  }

  async function handleRefresh() {
    await invalidateManagerSWR(['manager-cockpit']);
    await refresh();
  }

  async function handleCreateIntervention(form: InterventionForm) {
    if (!draft?.team.id || !form.title.trim()) return;

    setIsSubmittingIntervention(true);
    setDrawerError(null);

    try {
      await createIntervention({
        team_id: draft.team.id,
        origin_type: 'cockpit',
        origin_factor: draft.factor?.type,
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        due_date: form.dueDate || undefined,
      });
      setDraft(null);
      await Promise.all([refresh(), refreshInterventions()]);
    } catch (error: unknown) {
      setDrawerError(getErrorMessage(error));
    } finally {
      setIsSubmittingIntervention(false);
    }
  }

  return (
    <DashboardLayout requiredRole="manager">
      <div className="space-y-5">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-normal text-slate-950 dark:text-white">Cockpit Gerencial</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Fila operacional por equipe com risco explicável e ações gerenciais.
            </p>
            {generatedAt && (
              <p className="mt-2 text-xs font-medium text-slate-500 dark:text-slate-400" data-testid="generated-at">
                Gerado em {generatedAt}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-[#E9C349] dark:text-[#041329] dark:hover:bg-[#d9b53f] dark:disabled:bg-white/10 dark:disabled:text-slate-500"
            data-testid="refresh-button"
          >
            <RefreshCw className={isLoading ? 'animate-spin' : ''} size={16} aria-hidden="true" />
            Atualizar
          </button>
        </header>

        <FilterBar
          filters={normalizedFilters}
          teams={teams}
          onChange={handleFilterChange}
          onClear={handleClearFilters}
        />

        {isLoading && (
          <div data-testid="loading-state" className="grid gap-4 lg:grid-cols-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        )}

        {!isLoading && isError && (
          <section
            data-testid="error-state"
            className="rounded-2xl border border-red-200 bg-red-50 p-6 dark:border-red-500/30 dark:bg-red-500/10"
            role="alert"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-semibold text-red-800 dark:text-red-200">Não foi possível carregar o cockpit.</h2>
                <p className="mt-1 text-sm text-red-700 dark:text-red-300">{getErrorMessage(isError)}</p>
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
                data-testid="retry-button"
              >
                <RefreshCw size={16} aria-hidden="true" />
                Tentar novamente
              </button>
            </div>
          </section>
        )}

        {!isLoading && !isError && items.length === 0 && (
          <section
            data-testid="empty-state"
            className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-white/10 dark:bg-[#0d1c32]"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Nenhum item encontrado para os filtros aplicados.
            </h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Ajuste risco, equipe, trilha, status de dúvida ou exposição em escala para ampliar a fila.
            </p>
            <button
              type="button"
              onClick={handleClearFilters}
              className="mt-4 inline-flex items-center gap-2 rounded-md border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              Limpar filtros
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </section>
        )}

        {!isLoading && !isError && items.length > 0 && (
          <section data-testid="cockpit-queue" className="grid gap-4 lg:grid-cols-2">
            {items.map((item) => (
              <TeamRiskCard
                key={item.team.id}
                item={item}
                onCreateIntervention={(nextDraft) => {
                  setDrawerError(null);
                  setDraft(nextDraft);
                }}
                onAiSuggestion={setAiDraft}
              />
            ))}
          </section>
        )}
      </div>

      <InterventionDrawer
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
        onClose={() => setAiDraft(null)}
      />
    </DashboardLayout>
  );
}
