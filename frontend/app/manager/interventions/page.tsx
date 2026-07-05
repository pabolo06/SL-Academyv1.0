'use client';

import { FormEvent, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Edit3, Filter, Loader2, Plus, RefreshCw } from 'lucide-react';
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

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Não foi possível carregar intervenções.';
}

function normalizeFilters(filters: InterventionFilters): InterventionFilters {
  return {
    team_id: filters.team_id ?? null,
    doctor_id: filters.doctor_id ?? null,
    track_id: filters.track_id ?? null,
    doubt_id: filters.doubt_id ?? null,
    status: filters.status ?? null,
    is_overdue: filters.is_overdue ?? null,
  };
}

export default function ManagerInterventionsPage() {
  const [filters, setFilters] = useState<InterventionFilters>({ status: 'open' });
  const normalizedFilters = useMemo(() => normalizeFilters(filters), [filters]);
  const { interventions = [], isLoading, isError, refresh } = useInterventions(normalizedFilters);
  const { teams = [] } = useTeams({ include_inactive: true });
  const [draft, setDraft] = useState<InterventionCreate | null>(null);
  const [editing, setEditing] = useState<EducationalIntervention | null>(null);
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

  function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manualForm.teamId || !manualForm.title.trim()) return;
    setDraft({
      team_id: manualForm.teamId,
      title: manualForm.title.trim(),
      description: manualForm.description.trim() || undefined,
      due_date: manualForm.dueDate || undefined,
      origin_type: 'manual',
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
              value={filters.team_id ?? ''}
              onChange={(event) => updateFilter('team_id', event.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white"
            >
              <option value="">Todas as equipes</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>{team.name}</option>
              ))}
            </select>
            <input aria-label="Médico" placeholder="ID médico" value={filters.doctor_id ?? ''} onChange={(event) => updateFilter('doctor_id', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <input aria-label="Trilha" placeholder="ID trilha" value={filters.track_id ?? ''} onChange={(event) => updateFilter('track_id', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <input aria-label="Dúvida" placeholder="ID dúvida" value={filters.doubt_id ?? ''} onChange={(event) => updateFilter('doubt_id', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <select
              aria-label="Atraso"
              value={
                filters.is_overdue === null || filters.is_overdue === undefined
                  ? ''
                  : String(filters.is_overdue)
              }
              onChange={(event) => {
                const value = event.target.value;
                updateFilter('is_overdue', value === '' ? null : value === 'true');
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
              {teams.filter((team) => team.is_active).map((team) => (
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
                        {intervention.team_name ?? intervention.team_id}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.doctor_name ?? intervention.doctor_id ?? 'Sem médico'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.track_id ? (
                          <Link className="font-bold text-indigo-700 dark:text-[#E9C349]" href={`/manager/tracks?track_id=${intervention.track_id}`}>
                            {intervention.track_id}
                          </Link>
                        ) : 'Sem trilha'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {intervention.doubt_id ?? 'Sem dúvida'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {getOriginLabel(intervention.origin_type)}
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
                        {intervention.responsible_id ?? 'Sem responsável'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {formatDate(intervention.due_date)}
                        {intervention.is_overdue && (
                          <span className="mt-1 block text-xs font-black uppercase text-red-600">Atrasada</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        Criada {formatDateTime(intervention.created_at)}
                        <br />
                        Atualizada {formatDateTime(intervention.updated_at)}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setEditing(intervention)}
                          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black uppercase tracking-widest text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
                        >
                          <Edit3 size={13} />
                          Editar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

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
                team_id: editing.team_id,
                title: editing.title,
                description: editing.description ?? undefined,
                due_date: editing.due_date ?? undefined,
                status: editing.status,
                result_note: editing.result_note,
              }
            : null
        }
        onClose={() => setEditing(null)}
      />
    </DashboardLayout>
  );
}
