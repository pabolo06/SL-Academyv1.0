'use client';

import { FormEvent, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, Edit3, Filter, Loader2, Plus, RefreshCw } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { InterventionDrawer } from '@/components/manager/InterventionDrawer';
import { useInterventions, useTeams } from '@/lib/hooks/useManagerData';
import type {
  EducationalIntervention,
  InterventionCreate,
  InterventionFilters,
  InterventionStatus,
} from '@/types';

const STATUSES: InterventionStatus[] = ['open', 'in_progress', 'completed', 'cancelled'];

const STATUS_LABEL: Record<InterventionStatus, string> = {
  open: 'Abertas',
  in_progress: 'Em andamento',
  completed: 'Concluídas',
  cancelled: 'Canceladas',
};

const STATUS_BADGE: Record<InterventionStatus, string> = {
  open: 'bg-sky-50 text-sky-700 ring-sky-200',
  in_progress: 'bg-amber-50 text-amber-700 ring-amber-200',
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  cancelled: 'bg-slate-100 text-slate-600 ring-slate-200',
};

function formatDate(value?: string | null): string {
  if (!value) return 'Sem data';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(new Date(value));
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'Sem data';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}

function getOriginLabel(value?: string | null): string {
  const labels: Record<string, string> = {
    cockpit: 'Cockpit',
    team_dossier: 'Dossiê de equipe',
    doctor_dossier: 'Dossiê individual',
    doubt: 'Dúvida',
    track: 'Trilha',
    ai_suggestion: 'Sugestão IA',
  };
  return value ? labels[value] ?? value : 'Manual';
}

function getErrorMessage(
  error: unknown,
  fallback = 'Não foi possível carregar intervenções.'
): string {
  return error instanceof Error ? error.message : fallback;
}

const CANCELLABLE_STATUSES: InterventionStatus[] = ['open', 'in_progress'];

function normalizeFilters(filters: InterventionFilters): InterventionFilters {
  return {
    teamId: filters.teamId ?? null,
    doctorId: filters.doctorId ?? null,
    trackId: filters.trackId ?? null,
    doubtId: filters.doubtId ?? null,
    status: filters.status ?? null,
    isOverdue: filters.isOverdue ?? null,
  };
}

export default function ManagerInterventionsPage() {
  const [filters, setFilters] = useState<InterventionFilters>({ status: 'open' });
  const normalizedFilters = useMemo(() => normalizeFilters(filters), [filters]);
  const {
    interventions = [],
    isLoading,
    isError,
    refresh,
    updateIntervention,
  } = useInterventions(normalizedFilters);
  const { teams = [] } = useTeams({ includeInactive: true });
  const [draft, setDraft] = useState<InterventionCreate | null>(null);
  const [editing, setEditing] = useState<EducationalIntervention | null>(null);
  const [cancelTarget, setCancelTarget] = useState<EducationalIntervention | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [manualForm, setManualForm] = useState({
    teamId: '',
    title: '',
    description: '',
    dueDate: '',
  });

  function updateFilter<Key extends keyof InterventionFilters>(
    key: Key,
    value: InterventionFilters[Key] | ''
  ) {
    setFilters((current) => {
      const next = { ...current };
      if (value === '' || value === null) {
        delete next[key];
      } else {
        next[key] = value as InterventionFilters[Key];
      }
      return next;
    });
  }

  async function confirmCancel() {
    if (!cancelTarget) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      await updateIntervention(cancelTarget.id, { status: 'cancelled' });
      setCancelTarget(null);
    } catch (error: unknown) {
      setCancelError(getErrorMessage(error, 'Não foi possível cancelar a intervenção.'));
    } finally {
      setIsCancelling(false);
    }
  }

  function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manualForm.teamId || !manualForm.title.trim()) return;
    setDraft({
      teamId: manualForm.teamId,
      title: manualForm.title.trim(),
      description: manualForm.description.trim() || undefined,
      dueDate: manualForm.dueDate || undefined,
      originType: 'manual',
    });
  }

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-6 pb-20">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-white/10 dark:bg-[#0d1c32]">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="mb-3 text-[10px] font-black uppercase tracking-[0.35em] text-slate-500 dark:text-slate-400">
                Operação educacional
              </p>
              <h1 className="text-3xl font-black text-slate-950 dark:text-white">
                Intervenções Educacionais
              </h1>
              <p className="mt-2 max-w-2xl text-sm font-semibold leading-6 text-slate-600 dark:text-slate-300">
                Acompanhe intervenções, prazos, responsáveis e registros de resultado por equipe, profissional, trilha ou dúvida.
              </p>
            </div>
            <button
              type="button"
              onClick={() => refresh()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
              Atualizar
            </button>
          </div>
        </header>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
          <div className="mb-4 flex items-center gap-3">
            <Filter size={16} className="text-indigo-600 dark:text-[#E9C349]" />
            <h2 className="text-xs font-black uppercase tracking-[0.25em] text-slate-500 dark:text-slate-400">
              Filtros
            </h2>
          </div>
          <div className="grid gap-3 md:grid-cols-6">
            <select
              aria-label="Equipe"
              value={filters.teamId ?? ''}
              onChange={(event) => updateFilter('teamId', event.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            >
              <option value="">Todas as equipes</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>{team.name}</option>
              ))}
            </select>
            <input aria-label="Médico" placeholder="ID médico" value={filters.doctorId ?? ''} onChange={(event) => updateFilter('doctorId', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <input aria-label="Trilha" placeholder="ID trilha" value={filters.trackId ?? ''} onChange={(event) => updateFilter('trackId', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <input aria-label="Dúvida" placeholder="ID dúvida" value={filters.doubtId ?? ''} onChange={(event) => updateFilter('doubtId', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <select
              aria-label="Atraso"
              value={
                filters.isOverdue === null || filters.isOverdue === undefined
                  ? ''
                  : String(filters.isOverdue)
              }
              onChange={(event) => {
                const value = event.target.value;
                updateFilter('isOverdue', value === '' ? null : value === 'true');
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            >
              <option value="">Todos os prazos</option>
              <option value="true">Atrasadas</option>
              <option value="false">No prazo</option>
            </select>
            <button
              type="button"
              onClick={() => setFilters({ status: filters.status })}
              className="rounded-xl border border-slate-200 px-3 py-3 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              Limpar
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
          <h2 className="mb-4 text-xs font-black uppercase tracking-[0.25em] text-slate-500 dark:text-slate-400">
            Nova intervenção manual
          </h2>
          <form onSubmit={handleManualSubmit} className="grid gap-3 md:grid-cols-[180px_1fr_1fr_160px_auto]">
            <select
              aria-label="Equipe da nova intervenção"
              value={manualForm.teamId}
              onChange={(event) => setManualForm((current) => ({ ...current, teamId: event.target.value }))}
              required
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            >
              <option value="">Equipe</option>
              {teams.filter((team) => team.isActive).map((team) => (
                <option key={team.id} value={team.id}>{team.name}</option>
              ))}
            </select>
            <input
              aria-label="Título da nova intervenção"
              value={manualForm.title}
              onChange={(event) => setManualForm((current) => ({ ...current, title: event.target.value }))}
              placeholder="Título"
              required
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            />
            <input
              aria-label="Descrição da nova intervenção"
              value={manualForm.description}
              onChange={(event) => setManualForm((current) => ({ ...current, description: event.target.value }))}
              placeholder="Descrição"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            />
            <input
              type="date"
              aria-label="Prazo da nova intervenção"
              value={manualForm.dueDate}
              onChange={(event) => setManualForm((current) => ({ ...current, dueDate: event.target.value }))}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-xs font-black uppercase tracking-widest text-white hover:bg-indigo-700 dark:bg-[#E9C349] dark:text-[#041329]"
            >
              <Plus size={14} />
              Criar
            </button>
          </form>
        </section>

        <div className="flex flex-wrap gap-2">
          {STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => updateFilter('status', status)}
              className={`rounded-full px-4 py-2 text-xs font-black uppercase tracking-widest ring-1 ${
                filters.status === status
                  ? 'bg-slate-950 text-white ring-slate-950 dark:bg-[#E9C349] dark:text-[#041329]'
                  : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 dark:bg-[#0d1c32] dark:text-slate-300 dark:ring-white/10'
              }`}
            >
              {STATUS_LABEL[status]}
            </button>
          ))}
        </div>

        {isError && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} />
              <p className="font-black">{getErrorMessage(isError)}</p>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="flex min-h-[260px] items-center justify-center rounded-2xl bg-white dark:bg-[#0d1c32]">
            <Loader2 className="animate-spin text-slate-400" />
          </div>
        ) : interventions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm font-black uppercase tracking-widest text-slate-500 dark:border-white/10 dark:bg-[#0d1c32] dark:text-slate-400">
            Nenhuma intervenção encontrada
          </div>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0d1c32]">
            <div className="overflow-x-auto">
              <table className="min-w-[1120px] w-full text-left text-sm">
                <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:bg-[#041329] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Equipe</th>
                    <th className="px-4 py-3">Médico</th>
                    <th className="px-4 py-3">Trilha</th>
                    <th className="px-4 py-3">Dúvida</th>
                    <th className="px-4 py-3">Origem</th>
                    <th className="px-4 py-3">Título</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Responsável</th>
                    <th className="px-4 py-3">Prazo</th>
                    <th className="px-4 py-3">Datas</th>
                    <th className="px-4 py-3">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                  {interventions.map((intervention) => (
                    <tr key={intervention.id} className="align-top">
                      <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                        {intervention.teamName ?? intervention.teamId}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.doctorName ?? intervention.doctorId ?? 'Sem médico'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.trackId ? (
                          <Link className="font-bold text-indigo-700 dark:text-[#E9C349]" href={`/manager/tracks?track_id=${intervention.trackId}`}>
                            {intervention.trackId}
                          </Link>
                        ) : 'Sem trilha'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.doubtId ?? 'Sem dúvida'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {getOriginLabel(intervention.originType)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-black text-slate-950 dark:text-white">{intervention.title}</p>
                        {intervention.description && (
                          <p className="mt-1 line-clamp-2 text-xs text-slate-500">{intervention.description}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-widest ring-1 ${STATUS_BADGE[intervention.status]}`}>
                          {STATUS_LABEL[intervention.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.responsibleId ?? 'Sem responsável'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {formatDate(intervention.dueDate)}
                        {intervention.isOverdue && (
                          <span className="mt-1 block text-xs font-black uppercase text-red-600">Atrasada</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        Criada {formatDateTime(intervention.createdAt)}
                        <br />
                        Atualizada {formatDateTime(intervention.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setEditing(intervention)}
                            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
                          >
                            <Edit3 size={13} />
                            Editar
                          </button>
                          {CANCELLABLE_STATUSES.includes(intervention.status) && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(intervention);
                                setCancelError(null);
                              }}
                              className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-xs font-black uppercase tracking-widest text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/30"
                            >
                              <Ban size={13} />
                              Cancelar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {cancelTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto sm:items-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-intervention-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#0d1c32]">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="mt-0.5 shrink-0 text-red-600" />
              <div>
                <h2 id="cancel-intervention-title" className="text-lg font-black text-slate-950 dark:text-white">
                  Cancelar intervenção?
                </h2>
                <p className="mt-2 text-sm font-semibold leading-6 text-slate-600 dark:text-slate-300">
                  &ldquo;{cancelTarget.title}&rdquo; sai da operação corrente e passa para
                  {' '}<strong>Canceladas</strong>. O histórico é preservado e a intervenção
                  continua consultável pela aba correspondente.
                </p>
              </div>
            </div>

            {cancelError && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
              >
                {cancelError}
              </div>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                disabled={isCancelling}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"
              >
                Manter intervenção
              </button>
              <button
                type="button"
                onClick={() => void confirmCancel()}
                disabled={isCancelling}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-black uppercase tracking-widest text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isCancelling ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />}
                Cancelar intervenção
              </button>
            </div>
          </div>
        </div>
      )}

      <InterventionDrawer
        isOpen={Boolean(draft)}
        title="Nova intervenção"
        draft={draft}
        onClose={() => setDraft(null)}
        onSaved={() => setManualForm({ teamId: '', title: '', description: '', dueDate: '' })}
      />
      <InterventionDrawer
        isOpen={Boolean(editing)}
        mode="update"
        title="Editar intervenção"
        draft={
          editing
            ? {
                id: editing.id,
                teamId: editing.teamId,
                title: editing.title,
                description: editing.description ?? undefined,
                dueDate: editing.dueDate ?? undefined,
                status: editing.status,
                resultNote: editing.resultNote,
              }
            : null
        }
        onClose={() => setEditing(null)}
      />
    </DashboardLayout>
  );
}
