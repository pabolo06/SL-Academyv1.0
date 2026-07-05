'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { InterventionDrawer as SharedInterventionDrawer } from '@/components/manager/InterventionDrawer';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';
import { trackApi } from '@/lib/api';
import {
  makeIdempotencyKey,
  useInterventions,
  useTrackIndicators,
} from '@/lib/hooks/useManagerData';
import type {
  InterventionCreate,
  ManagerAIInterventionSuggestionResult,
  ManagerRef,
  Track,
  TrackManagementIndicator,
} from '@/types';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Edit3,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Trash2,
  X,
} from 'lucide-react';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function formatScore(value?: number | null): string {
  if (value === null || value === undefined) return 'Sem dados';
  return value.toFixed(1);
}

function SkeletonTrack() {
  return (
    <div className="h-64 animate-pulse rounded-2xl border border-white/5 bg-[#0D1C32]" />
  );
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl bg-[#041329] p-4">
      <p className="text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/40">{label}</p>
      <p className="mt-2 text-2xl font-black text-white">{value}</p>
    </div>
  );
}

function RiskRefs({ title, refs }: { title: string; refs: ManagerRef[] }) {
  return (
    <div>
      <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/40">{title}</p>
      {refs.length === 0 ? (
        <p className="text-xs font-bold text-[#D6E3FF]/30">Sem risco retornado.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {refs.map((ref) => (
            <span
              key={ref.id}
              className="rounded-full border border-[#E9C349]/25 bg-[#E9C349]/10 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-[#E9C349]"
            >
              {ref.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function TrackManagementIndicators({
  indicators,
  onCreateIntervention,
  onAiSuggestion,
}: {
  indicators: TrackManagementIndicator[];
  onCreateIntervention: (indicator: TrackManagementIndicator) => void;
  onAiSuggestion: (draft: InterventionCreate) => void;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <BarChart3 size={18} className="text-[#E9C349]" />
        <h2 className="text-xs font-black uppercase tracking-[0.3em] text-white">
          Indicadores gerenciais
        </h2>
      </div>
      {indicators.length === 0 ? (
        <div className="rounded-2xl border border-white/5 bg-[#0D1C32] p-8 text-center">
          <p className="text-xs font-black uppercase tracking-widest text-[#D6E3FF]/40">
            Nenhum indicador retornado para as trilhas atuais.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {indicators.map((indicator) => (
            <article key={indicator.track.id} className="rounded-2xl border border-white/5 bg-[#0D1C32] p-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div>
                  <h3 className="text-lg font-black uppercase tracking-tight text-white">
                    {indicator.track.name}
                  </h3>
                  {indicator.partial_data.length > 0 && (
                    <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-[#E9C349]">
                      Dados parciais: {indicator.partial_data.join(', ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onCreateIntervention(indicator)}
                  disabled={indicator.risk_teams.length === 0}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E9C349] px-4 py-3 text-[10px] font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#F0D47A] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus size={13} />
                  IntervenÃ§Ã£o
                </button>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
                <Metric label="ConclusÃ£o" value={formatPercent(indicator.completion_rate)} />
                <Metric label="Atrasos" value={indicator.delayed_count} />
                <Metric label="PrÃ©-teste" value={formatScore(indicator.pre_test_avg)} />
                <Metric label="PÃ³s-teste" value={formatScore(indicator.post_test_avg)} />
              </div>

              <div className="mt-6 space-y-5">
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
                      onAiSuggestion({
                        team_id: result.team_id,
                        doctor_id: result.doctor_id ?? undefined,
                        track_id: indicator.track.id,
                        origin_type: result.origin_type,
                        title: result.title,
                        description: result.description,
                        due_date: result.due_date ?? undefined,
                      })
                    }
                  />
                )}
                <div>
                  <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/40">
                    QuestÃµes com mais erros
                  </p>
                  {indicator.top_wrong_questions.length === 0 ? (
                    <p className="text-xs font-bold text-[#D6E3FF]/30">Sem erros recorrentes retornados.</p>
                  ) : (
                    <div className="space-y-2">
                      {indicator.top_wrong_questions.slice(0, 3).map((question) => (
                        <div key={question.question_id} className="rounded-xl bg-[#041329] p-3">
                          <p className="line-clamp-2 text-xs font-semibold text-[#D6E3FF]/70">
                            {question.question_text}
                          </p>
                          <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-[#E9C349]">
                            {question.wrong_count} erros
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <RiskRefs title="Equipes em risco" refs={indicator.risk_teams} />
                <RiskRefs title="MÃ©dicos em risco" refs={indicator.risk_doctors} />
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function InterventionDrawer({
  indicator,
  onClose,
  onSubmit,
  isSubmitting,
}: {
  indicator: TrackManagementIndicator | null;
  onClose: () => void;
  onSubmit: (title: string, description: string) => Promise<void>;
  isSubmitting: boolean;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (indicator) {
      setTitle(`IntervenÃ§Ã£o educacional: ${indicator.track.name}`);
      setDescription(
        `AÃ§Ã£o de acompanhamento para trilha crÃ­tica ${indicator.track.name}. ConclusÃ£o: ${formatPercent(indicator.completion_rate)}. Atrasos: ${indicator.delayed_count}.`
      );
    }
  }, [indicator]);

  if (!indicator) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSubmit(title, description);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 p-4 backdrop-blur-sm">
      <div className="ml-auto flex h-full max-w-xl flex-col bg-[#0D1C32] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-[#E9C349]">
              Nova intervenÃ§Ã£o
            </p>
            <h2 className="mt-2 text-2xl font-black text-white">{indicator.track.name}</h2>
            <p className="mt-2 text-xs font-bold text-[#D6E3FF]/50">
              Origem: track Â· Equipe: {indicator.risk_teams[0]?.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar criaÃ§Ã£o de intervenÃ§Ã£o"
            className="rounded-lg border border-white/10 p-2 text-white hover:bg-white/5"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-8 flex flex-1 flex-col gap-5">
          <label className="space-y-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40">
              TÃ­tulo
            </span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              className="w-full rounded-xl border border-white/10 bg-[#041329] px-4 py-3 text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-[#E9C349]/40"
            />
          </label>
          <label className="flex flex-1 flex-col gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#D6E3FF]/40">
              DescriÃ§Ã£o
            </span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={8}
              className="min-h-40 flex-1 rounded-xl border border-white/10 bg-[#041329] px-4 py-3 text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-[#E9C349]/40"
            />
          </label>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E9C349] px-5 py-4 text-[10px] font-black uppercase tracking-widest text-[#041329] hover:bg-[#F0D47A] disabled:opacity-50"
          >
            {isSubmitting ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
            Criar intervenÃ§Ã£o
          </button>
        </form>
      </div>
    </div>
  );
}

export default function TrackManagementPage() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [formData, setFormData] = useState({ title: '', description: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [interventionSource, setInterventionSource] = useState<TrackManagementIndicator | null>(null);
  const [aiInterventionDraft, setAiInterventionDraft] = useState<InterventionCreate | null>(null);
  const [isSubmittingIntervention, setIsSubmittingIntervention] = useState(false);
  const { indicators, isLoading: isLoadingIndicators, isError: indicatorsError, refresh: refreshIndicators } = useTrackIndicators({});
  const { createIntervention } = useInterventions({});

  const indicatorsByTrack = useMemo(() => {
    const map = new Map<string, TrackManagementIndicator>();
    for (const indicator of indicators?.items ?? []) {
      map.set(indicator.track.id, indicator);
    }
    return map;
  }, [indicators?.items]);

  useEffect(() => {
    fetchTracks();
  }, []);

  async function fetchTracks() {
    try {
      setIsLoading(true);
      setError(null);
      const data = await trackApi.getAll();
      setTracks(data.filter((track) => !track.deleted_at));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao carregar trilhas'));
    } finally {
      setIsLoading(false);
    }
  }

  function handleCreate() {
    setEditingTrack(null);
    setFormData({ title: '', description: '' });
    setShowForm(true);
    setError(null);
  }

  function handleEdit(track: Track) {
    setEditingTrack(track);
    setFormData({ title: track.title, description: track.description || '' });
    setShowForm(true);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formData.title.trim()) {
      setError('TÃ­tulo Ã© obrigatÃ³rio');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      if (editingTrack) {
        await trackApi.update(editingTrack.id, formData);
        setSuccessMsg('TRILHA ATUALIZADA');
      } else {
        await trackApi.create(formData);
        setSuccessMsg('NOVA TRILHA REGISTRADA');
      }
      setShowForm(false);
      setFormData({ title: '', description: '' });
      setEditingTrack(null);
      await Promise.all([fetchTracks(), refreshIndicators()]);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Falha na gravaÃ§Ã£o dos dados'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete(trackId: string) {
    if (deleteConfirm !== trackId) {
      setDeleteConfirm(trackId);
      return;
    }
    try {
      await trackApi.delete(trackId);
      setDeleteConfirm(null);
      setSuccessMsg('REGISTRO REMOVIDO');
      await Promise.all([fetchTracks(), refreshIndicators()]);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro na exclusÃ£o do registro'));
    }
  }

  function handleCancel() {
    setShowForm(false);
    setFormData({ title: '', description: '' });
    setEditingTrack(null);
    setError(null);
  }

  async function handleCreateIntervention(title: string, description: string) {
    if (!interventionSource?.risk_teams[0]?.id) return;
    setIsSubmittingIntervention(true);
    try {
      await createIntervention(
        {
          team_id: interventionSource.risk_teams[0].id,
          track_id: interventionSource.track.id,
          origin_type: 'track',
          origin_factor: 'track',
          title,
          description,
        },
        makeIdempotencyKey('track-intervention')
      );
      setSuccessMsg('INTERVENÃ‡ÃƒO CRIADA');
      setInterventionSource(null);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao criar intervenÃ§Ã£o'));
    } finally {
      setIsSubmittingIntervention(false);
    }
  }

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-10 pb-20">
        <header className="flex flex-col gap-8 py-2 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-4 flex items-center gap-3">
              <div className="h-6 w-1.5 bg-[#E9C349]" />
              <span className="text-[10px] font-black uppercase tracking-[0.4em] text-white">
                OperaÃ§Ã£o educacional
              </span>
            </div>
            <h1 className="mb-2 text-4xl font-black uppercase tracking-tight text-white sm:text-5xl">
              Trilhas de <span className="text-[#E9C349]">Treinamento</span>
            </h1>
            <p className="max-w-2xl text-sm font-bold leading-relaxed text-[#D6E3FF]/50">
              Gerencie o catÃ¡logo de trilhas e acompanhe indicadores educacionais por risco, desempenho e atraso.
            </p>
          </div>

          <button
            type="button"
            onClick={handleCreate}
            className="inline-flex items-center justify-center gap-3 bg-[#E9C349] px-8 py-4 text-[10px] font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#F0D47A]"
          >
            <Plus size={14} strokeWidth={3} />
            Criar trilha
          </button>
        </header>

        {(successMsg || error || indicatorsError) && (
          <div className="grid gap-2">
            {successMsg && (
              <div className="flex items-center gap-4 border-l-2 border-[#00F5FF] bg-[#00F5FF]/10 p-5">
                <CheckCircle2 size={18} className="text-[#00F5FF]" />
                <span className="text-[10px] font-black uppercase tracking-widest text-white">{successMsg}</span>
              </div>
            )}
            {(error || indicatorsError) && (
              <div className="flex flex-col gap-4 border-l-2 border-[#C41E3A] bg-[#C41E3A]/10 p-5 sm:flex-row sm:items-center">
                <div className="flex flex-1 items-center gap-4">
                  <AlertCircle size={18} className="text-[#C41E3A]" />
                  <span className="text-[10px] font-black uppercase tracking-widest text-white">
                    {error ?? 'Erro ao carregar indicadores gerenciais'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    fetchTracks();
                    refreshIndicators();
                  }}
                  className="inline-flex items-center justify-center gap-2 border border-white/10 bg-[#041329] px-4 py-2 text-[9px] font-black uppercase tracking-widest text-white hover:border-[#C41E3A]/40"
                >
                  <RefreshCw size={12} className={isLoading || isLoadingIndicators ? 'animate-spin' : ''} />
                  Tentar novamente
                </button>
              </div>
            )}
          </div>
        )}

        {showForm && (
          <div className="relative overflow-hidden border border-white/5 bg-[#0D1C32] p-8">
            <div className="absolute left-0 top-0 h-full w-1 bg-[#E9C349]" />
            <div className="mb-8 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center border border-white/10 bg-[#041329] text-[#E9C349]">
                  <Settings size={18} />
                </div>
                <h2 className="text-sm font-black uppercase tracking-widest text-white">
                  {editingTrack ? 'Editar trilha' : 'Nova trilha'}
                </h2>
              </div>
              <button type="button" onClick={handleCancel} className="text-[#D6E3FF]/30 hover:text-white">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="grid gap-6 md:grid-cols-2">
              <label className="space-y-3">
                <span className="block text-[9px] font-black uppercase tracking-[0.2em] text-[#D6E3FF]/40">
                  Nome da trilha
                </span>
                <input
                  value={formData.title}
                  onChange={(event) => setFormData({ ...formData, title: event.target.value })}
                  className="w-full border border-white/5 bg-[#041329] px-5 py-4 text-[10px] font-black uppercase tracking-widest text-white focus:ring-1 focus:ring-[#E9C349]/30"
                  placeholder="EX: URGÃŠNCIA NÃVEL 1"
                  disabled={isSubmitting}
                />
              </label>
              <label className="space-y-3">
                <span className="block text-[9px] font-black uppercase tracking-[0.2em] text-[#D6E3FF]/40">
                  DescriÃ§Ã£o
                </span>
                <textarea
                  value={formData.description}
                  onChange={(event) => setFormData({ ...formData, description: event.target.value })}
                  rows={3}
                  className="w-full resize-none border border-white/5 bg-[#041329] px-5 py-4 text-[10px] font-black uppercase tracking-widest text-white focus:ring-1 focus:ring-[#E9C349]/30"
                  placeholder="OBJETIVOS E ESCOPO DA TRILHA..."
                  disabled={isSubmitting}
                />
              </label>
              <div className="flex gap-3 md:col-span-2 md:justify-end">
                <button type="button" onClick={handleCancel} className="bg-[#1C2A41] px-6 py-3 text-[9px] font-black uppercase tracking-widest text-white">
                  Cancelar
                </button>
                <button type="submit" disabled={isSubmitting} className="inline-flex items-center gap-2 bg-[#E9C349] px-8 py-3 text-[9px] font-black uppercase tracking-widest text-[#041329] disabled:opacity-50">
                  {isSubmitting && <RefreshCw size={12} className="animate-spin" />}
                  {editingTrack ? 'Salvar alteraÃ§Ãµes' : 'Criar trilha'}
                </button>
              </div>
            </form>
          </div>
        )}

        {isLoading ? (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {[1, 2, 3, 4].map((item) => <SkeletonTrack key={item} />)}
          </div>
        ) : tracks.length === 0 ? (
          <div className="border border-white/5 bg-[#0D1C32] p-16 text-center">
            <BookOpen size={30} className="mx-auto mb-6 text-[#E9C349]/30" />
            <h3 className="mb-4 text-xs font-black uppercase tracking-[0.4em] text-white">
              Nenhuma trilha cadastrada
            </h3>
            <button type="button" onClick={handleCreate} className="bg-[#E9C349] px-8 py-3 text-[9px] font-black uppercase tracking-widest text-[#041329]">
              Criar trilha
            </button>
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {tracks.map((track) => {
              const indicator = indicatorsByTrack.get(track.id);
              return (
                <article key={track.id} className="group flex flex-col border border-white/5 bg-[#0D1C32] p-6 transition hover:bg-[#1C2A41]">
                  <div className="mb-6 flex items-start justify-between gap-4">
                    <div className="flex items-center gap-5">
                      <div className="flex h-12 w-12 items-center justify-center border border-white/10 bg-[#041329] text-[#E9C349]">
                        <BookOpen size={20} />
                      </div>
                      <div>
                        <h3 className="text-lg font-black uppercase leading-tight tracking-tight text-white group-hover:text-[#E9C349]">
                          {track.title}
                        </h3>
                        <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-[#D6E3FF]/30">
                          OSL-TRK-{track.id.toString().slice(-4)}
                        </p>
                      </div>
                    </div>
                    <div className="border border-white/10 bg-[#041329] px-3 py-2 text-[9px] font-black uppercase tracking-widest text-white">
                      {track.lesson_count || 0} mÃ³dulos
                    </div>
                  </div>

                  {track.description && (
                    <p className="mb-6 line-clamp-2 text-[10px] font-bold uppercase leading-relaxed tracking-widest text-[#D6E3FF]/35">
                      {track.description}
                    </p>
                  )}

                  {indicator && (
                    <div className="mb-6 grid grid-cols-3 gap-2">
                      <Metric label="ConclusÃ£o" value={formatPercent(indicator.completion_rate)} />
                      <Metric label="Atrasos" value={indicator.delayed_count} />
                      <Metric label="Risco" value={indicator.risk_doctors.length + indicator.risk_teams.length} />
                    </div>
                  )}

                  <div className="mt-auto grid grid-cols-3 gap-0.5">
                    <Link href={`/manager/tracks/${track.id}/lessons`} className="flex items-center justify-center gap-2 border border-white/5 bg-[#0A192F] py-4 text-[9px] font-black uppercase tracking-widest text-white hover:bg-[#15233D]">
                      ConteÃºdo <ChevronRight size={12} className="text-[#E9C349]" />
                    </Link>
                    <button type="button" onClick={() => handleEdit(track)} className="flex items-center justify-center gap-2 border border-white/5 bg-[#0A192F] py-4 text-[9px] font-black uppercase tracking-widest text-white hover:bg-[#15233D]">
                      Editar <Edit3 size={12} className="text-[#00F5FF]" />
                    </button>
                    <button type="button" onClick={() => handleDelete(track.id)} className={`flex items-center justify-center gap-2 border border-white/5 py-4 text-[9px] font-black uppercase tracking-widest transition ${deleteConfirm === track.id ? 'bg-[#C41E3A] text-white' : 'bg-[#0A192F] text-[#D6E3FF]/40 hover:bg-[#15233D] hover:text-[#C41E3A]'}`}>
                      {deleteConfirm === track.id ? 'Confirmar' : 'Excluir'}
                      <Trash2 size={12} />
                    </button>
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {isLoadingIndicators ? (
          <div className="h-52 animate-pulse rounded-2xl bg-[#0D1C32]" />
        ) : (
          <TrackManagementIndicators
            indicators={indicators?.items ?? []}
            onCreateIntervention={setInterventionSource}
            onAiSuggestion={setAiInterventionDraft}
          />
        )}
      </div>

      <InterventionDrawer
        indicator={interventionSource}
        onClose={() => setInterventionSource(null)}
        onSubmit={handleCreateIntervention}
        isSubmitting={isSubmittingIntervention}
      />
      <SharedInterventionDrawer
        isOpen={Boolean(aiInterventionDraft)}
        title="IntervenÃ§Ã£o sugerida por IA"
        draft={aiInterventionDraft}
        onClose={() => setAiInterventionDraft(null)}
      />
    </DashboardLayout>
  );
}
