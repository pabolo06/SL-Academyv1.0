'use client';

import { FormEvent, useMemo, useState } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { InterventionDrawer } from '@/components/manager/InterventionDrawer';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';
import {
  makeIdempotencyKey,
  useManagerDoubts,
  useTeams,
} from '@/lib/hooks/useManagerData';
import { lessonApi, trackApi } from '@/lib/api';
import { formatCriticality } from '@/lib/domain-labels';
import type {
  Criticality,
  DoubtStatus,
  InterventionCreate,
  ManagerAIInterventionSuggestionResult,
  Lesson,
  ManagerialDoubtFilters,
  ManagerialDoubtGroup,
  ManagerialDoubtItem,
  OperationalStatus,
  Track,
} from '@/types';
import useSWR from 'swr';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Filter,
  RefreshCw,
  Save,
  Search,
} from 'lucide-react';

const CRITICALITIES: Criticality[] = ['Critica', 'Alta', 'Media', 'Baixa'];
const OPERATIONAL_STATUSES: OperationalStatus[] = [
  'Dentro do SLA',
  'SLA estourado',
  'Recorrente',
];

function formatDateTime(value?: string | null): string {
  if (!value) return 'Sem data';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function SlaBadge({ doubt }: { doubt: ManagerialDoubtItem }) {
  const breached = doubt.is_sla_breached;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-widest ${
        breached
          ? 'bg-red-50 text-red-700 ring-1 ring-red-200 dark:bg-red-950/30 dark:text-red-200 dark:ring-red-800'
          : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-200 dark:ring-emerald-800'
      }`}
    >
      {breached ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
      {breached ? 'SLA estourado' : 'Dentro do SLA'}
    </span>
  );
}

function OperationalStatusBadge({ status }: { status: OperationalStatus }) {
  const isBreached = status === 'SLA estourado';
  const isRecurring = status === 'Recorrente';
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-widest ring-1 ${
        isBreached
          ? 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/30 dark:text-red-200 dark:ring-red-800'
          : isRecurring
            ? 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-200 dark:ring-amber-800'
            : 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/30 dark:text-sky-200 dark:ring-sky-800'
      }`}
    >
      {status}
    </span>
  );
}

function GroupSummary({
  title,
  groups,
}: {
  title: string;
  groups: ManagerialDoubtGroup[];
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
      <h2 className="mb-4 text-xs font-black uppercase tracking-[0.25em] text-slate-500 dark:text-slate-400">
        {title}
      </h2>
      <div className="space-y-3">
        {groups.length === 0 ? (
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">Sem agrupamentos.</p>
        ) : (
          groups.slice(0, 6).map((group) => (
            <div key={`${title}-${group.id ?? group.name}`} className="rounded-xl bg-slate-50 p-3 dark:bg-[#041329]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-black text-slate-900 dark:text-white">{group.name}</span>
                <span className="text-xs font-black text-slate-500 dark:text-slate-400">{group.count}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-black uppercase tracking-widest">
                <span className="text-red-600 dark:text-red-300">{group.critical_count} críticas</span>
                <span className="text-amber-600 dark:text-amber-300">
                  {group.sla_breached_count} SLA estourado
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function CriticalityReview({
  doubt,
  onReview,
}: {
  doubt: ManagerialDoubtItem;
  onReview: (doubtId: string, criticality: Criticality, theme: string) => Promise<void>;
}) {
  const [criticality, setCriticality] = useState<Criticality>(doubt.criticality ?? 'Media');
  const [theme, setTheme] = useState(doubt.theme ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await onReview(doubt.id, criticality, theme);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Não foi possível revisar a dúvida.'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-5 grid gap-3 rounded-xl bg-slate-50 p-4 dark:bg-[#041329] md:grid-cols-[180px_1fr_auto]">
      <label className="sr-only" htmlFor={`criticality-${doubt.id}`}>
        Criticidade
      </label>
      <select
        id={`criticality-${doubt.id}`}
        value={criticality}
        onChange={(event) => setCriticality(event.target.value as Criticality)}
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#0d1c32] dark:text-white"
      >
        {CRITICALITIES.map((value) => (
          <option key={value} value={value}>
            {formatCriticality(value)}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor={`theme-${doubt.id}`}>
        Tema
      </label>
      <input
        id={`theme-${doubt.id}`}
        value={theme}
        onChange={(event) => setTheme(event.target.value)}
        placeholder="Tema opcional"
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-300 dark:border-white/10 dark:bg-[#0d1c32] dark:text-white"
      />
      <button
        type="submit"
        disabled={isSaving}
        className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#041329] px-4 py-2 text-[10px] font-black uppercase tracking-widest text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-[#E9C349] dark:text-[#041329]"
      >
        {isSaving ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
        Salvar
      </button>
      {error && <p className="md:col-span-3 text-xs font-bold text-red-600 dark:text-red-300">{error}</p>}
    </form>
  );
}

function DoubtItem({
  doubt,
  onReview,
  onCreateIntervention,
}: {
  doubt: ManagerialDoubtItem;
  onReview: (doubtId: string, criticality: Criticality, theme: string) => Promise<void>;
  onCreateIntervention: (draft: InterventionCreate) => void;
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-950 dark:text-white">{doubt.doctor.name}</span>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
              {doubt.primary_team?.name ?? 'Sem equipe'}
            </span>
          </div>
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
            {doubt.track.name} · {doubt.lesson.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-slate-700 dark:bg-white/10 dark:text-slate-200">
            {doubt.status === 'pending' ? 'Pendente' : 'Respondida'}
          </span>
          <span className="rounded-full bg-purple-50 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-purple-700 ring-1 ring-purple-200 dark:bg-purple-950/30 dark:text-purple-200 dark:ring-purple-800">
            {formatCriticality(doubt.criticality)}
          </span>
          <SlaBadge doubt={doubt} />
          <OperationalStatusBadge status={doubt.operational_status} />
          {doubt.is_recurring && (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-200 dark:ring-amber-800">
              Recorrente
            </span>
          )}
        </div>
      </div>

      <p className="mt-5 whitespace-pre-wrap text-sm leading-6 text-slate-700 dark:text-slate-200">
        {doubt.text}
      </p>
      {doubt.answer && (
        <p className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100">
          {doubt.answer}
        </p>
      )}

      <div className="mt-5 grid gap-3 text-xs font-bold text-slate-500 dark:text-slate-400 md:grid-cols-2">
        <span>SLA: {formatDateTime(doubt.sla_due_at)}</span>
        <span>Tema: {doubt.theme || 'Sem tema revisado'}</span>
        <span>Origem da criticidade: {doubt.criticality_source || 'Derivada'}</span>
        <span>Revisado em: {formatDateTime(doubt.criticality_reviewed_at ?? doubt.theme_reviewed_at)}</span>
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        {doubt.primary_team?.id && (
          <Link
            href={`/manager/teams/${doubt.primary_team.id}`}
            className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-widest text-cyan-700 hover:text-cyan-900 dark:text-cyan-300"
          >
            Dossiê da equipe <ExternalLink size={13} />
          </Link>
        )}
        {doubt.doctor.id && (
          <Link
            href={`/manager/doctors/${doubt.doctor.id}`}
            className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-widest text-cyan-700 hover:text-cyan-900 dark:text-cyan-300"
          >
            Dossiê do médico <ExternalLink size={13} />
          </Link>
        )}
      </div>

      {doubt.primary_team?.id && (
        <div className="mt-5">
          <ManagerAiActions
            suggestionRequest={{
              source_type: 'doubt',
              team_id: doubt.primary_team.id,
              doctor_id: doubt.doctor.id,
              track_id: doubt.track.id,
              doubt_id: doubt.id,
            }}
            summaryRequest={{
              source_type: 'doubt',
              team_id: doubt.primary_team.id,
              track_id: doubt.track.id,
              theme: doubt.theme ?? undefined,
            }}
            onSuggestionReady={(result: ManagerAIInterventionSuggestionResult) =>
              onCreateIntervention({
                teamId: result.team_id,
                doctorId: result.doctor_id ?? doubt.doctor.id,
                trackId: doubt.track.id,
                doubtId: doubt.id,
                originType: result.origin_type,
                title: result.title,
                description: result.description,
                dueDate: result.due_date ?? undefined,
              })
            }
          />
        </div>
      )}

      <CriticalityReview doubt={doubt} onReview={onReview} />
    </article>
  );
}

export default function ManagerDoubtsPage() {
  const [filters, setFilters] = useState<ManagerialDoubtFilters>({});
  const [searchDraft, setSearchDraft] = useState('');
  const { data: tracks = [] } = useSWR<Track[]>('manager-doubts-tracks', () => trackApi.getAll());
  const { data: lessons = [] } = useSWR<Lesson[]>('manager-doubts-lessons', () => lessonApi.getAll());
  const { teams = [] } = useTeams({});
  const { doubts, isLoading, isError, refresh, reviewCriticality } = useManagerDoubts(filters);
  const [interventionDraft, setInterventionDraft] = useState<InterventionCreate | null>(null);

  const pendingDoubts = useMemo(
    () => (doubts?.items ?? []).filter((doubt) => doubt.status === 'pending'),
    [doubts?.items]
  );
  const answeredDoubts = useMemo(
    () => (doubts?.items ?? []).filter((doubt) => doubt.status === 'answered'),
    [doubts?.items]
  );

  function updateFilter<Key extends keyof ManagerialDoubtFilters>(
    key: Key,
    value: ManagerialDoubtFilters[Key] | ''
  ) {
    setFilters((current) => {
      const next = { ...current };
      if (value === '' || value === null) {
        delete next[key];
      } else {
        next[key] = value as ManagerialDoubtFilters[Key];
      }
      return next;
    });
  }

  async function handleReview(doubtId: string, criticality: Criticality, theme: string) {
    await reviewCriticality(
      doubtId,
      { criticality, theme: theme.trim() || null },
      makeIdempotencyKey('doubt-criticality')
    );
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateFilter('search', searchDraft.trim());
  }

  const empty = !isLoading && !isError && (doubts?.items.length ?? 0) === 0;

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-8 pb-20">
        <header className="rounded-3xl border border-slate-200 bg-white p-8 dark:border-white/10 dark:bg-[#0d1c32]">
          <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="mb-3 text-[10px] font-black uppercase tracking-[0.35em] text-slate-500 dark:text-slate-400">
                Operação educacional
              </p>
              <h1 className="text-3xl font-black tracking-tight text-slate-950 dark:text-white md:text-5xl">
                Central de Dúvidas
              </h1>
              <p className="mt-3 max-w-2xl text-sm font-semibold leading-6 text-slate-600 dark:text-slate-300">
                Acompanhe SLA, recorrência, criticidade e temas sem alterar o status legado das dúvidas.
              </p>
            </div>
            <button
              type="button"
              onClick={() => refresh()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-slate-900 hover:bg-slate-50 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
            >
              <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
              Atualizar
            </button>
          </div>
        </header>

        <section className="grid gap-4 md:grid-cols-4">
          <div className="rounded-2xl bg-white p-5 dark:bg-[#0d1c32]">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">Total</p>
            <p className="mt-3 text-4xl font-black text-slate-950 dark:text-white">{doubts?.count ?? 0}</p>
          </div>
          <div className="rounded-2xl bg-white p-5 dark:bg-[#0d1c32]">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">Pendentes</p>
            <p className="mt-3 text-4xl font-black text-amber-600">{pendingDoubts.length}</p>
          </div>
          <div className="rounded-2xl bg-white p-5 dark:bg-[#0d1c32]">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">Críticas</p>
            <p className="mt-3 text-4xl font-black text-red-600">{doubts?.critical_count ?? 0}</p>
          </div>
          <div className="rounded-2xl bg-white p-5 dark:bg-[#0d1c32]">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">SLA estourado</p>
            <p className="mt-3 text-4xl font-black text-red-600">{doubts?.sla_breached_count ?? 0}</p>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
          <div className="mb-4 flex items-center gap-3">
            <Filter size={16} className="text-cyan-600" />
            <h2 className="text-xs font-black uppercase tracking-[0.25em] text-slate-600 dark:text-slate-300">
              Filtros
            </h2>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <select aria-label="Status legado" onChange={(event) => updateFilter('status', event.target.value as DoubtStatus | '')} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white">
              <option value="">Todos os status</option>
              <option value="pending">Pendentes</option>
              <option value="answered">Respondidas</option>
            </select>
            <select aria-label="Trilha" onChange={(event) => updateFilter('track_id', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white">
              <option value="">Todas as trilhas</option>
              {tracks.map((track) => <option key={track.id} value={track.id}>{track.title}</option>)}
            </select>
            <select aria-label="Aula" onChange={(event) => updateFilter('lesson_id', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white">
              <option value="">Todas as aulas</option>
              {lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
            </select>
            <select aria-label="Equipe" onChange={(event) => updateFilter('team_id', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white">
              <option value="">Todas as equipes</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
            <select aria-label="Criticidade" onChange={(event) => updateFilter('criticality', event.target.value as Criticality | '')} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white">
              <option value="">Todas as criticidades</option>
              {CRITICALITIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
            <select aria-label="Status operacional" onChange={(event) => updateFilter('operational_status', event.target.value as OperationalStatus | '')} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white">
              <option value="">Todos os status operacionais</option>
              {OPERATIONAL_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
            <input aria-label="Tema" placeholder="Tema" onChange={(event) => updateFilter('theme', event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
            <form onSubmit={submitSearch} className="flex gap-2">
              <input aria-label="Busca textual" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Buscar texto" className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold dark:border-white/10 dark:bg-[#041329] dark:text-white" />
              <button type="submit" aria-label="Aplicar busca" className="rounded-xl bg-cyan-600 px-4 text-white"><Search size={16} /></button>
            </form>
          </div>
        </section>

        {doubts && (
          <div className="grid gap-4 lg:grid-cols-3">
            <GroupSummary title="Por equipe" groups={doubts.groups.team} />
            <GroupSummary title="Por trilha" groups={doubts.groups.track} />
            <GroupSummary title="Por tema" groups={doubts.groups.theme} />
          </div>
        )}

        {isError && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
            <div className="flex items-start gap-3">
              <AlertCircle size={18} />
              <div>
                <p className="text-sm font-black">Erro ao carregar dúvidas gerenciais.</p>
                <button type="button" onClick={() => refresh()} className="mt-3 text-xs font-black uppercase tracking-widest underline">
                  Tentar novamente
                </button>
              </div>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="grid gap-5 lg:grid-cols-2">
            {[1, 2, 3, 4].map((item) => (
              <div key={item} className="h-56 animate-pulse rounded-2xl bg-white dark:bg-[#0d1c32]" />
            ))}
          </div>
        ) : empty ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center dark:border-white/10 dark:bg-[#0d1c32]">
            <Clock3 className="mx-auto mb-4 text-slate-400" />
            <p className="text-sm font-black uppercase tracking-widest text-slate-600 dark:text-slate-300">
              Nenhuma dúvida encontrada
            </p>
          </div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-2">
            <section className="space-y-4">
              <h2 className="text-xs font-black uppercase tracking-[0.25em] text-slate-500">
                Pendentes ({pendingDoubts.length})
              </h2>
              {pendingDoubts.map((doubt) => (
                <DoubtItem
                  key={doubt.id}
                  doubt={doubt}
                  onReview={handleReview}
                  onCreateIntervention={setInterventionDraft}
                />
              ))}
            </section>
            <section className="space-y-4">
              <h2 className="text-xs font-black uppercase tracking-[0.25em] text-slate-500">
                Respondidas ({answeredDoubts.length})
              </h2>
              {answeredDoubts.map((doubt) => (
                <DoubtItem
                  key={doubt.id}
                  doubt={doubt}
                  onReview={handleReview}
                  onCreateIntervention={setInterventionDraft}
                />
              ))}
            </section>
          </div>
        )}
      </div>

      <InterventionDrawer
        isOpen={Boolean(interventionDraft)}
        title="Intervenção a partir da dúvida"
        draft={interventionDraft}
        onClose={() => setInterventionDraft(null)}
      />
    </DashboardLayout>
  );
}
