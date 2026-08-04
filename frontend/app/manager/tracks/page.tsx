'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi } from '@/lib/api';
import type { Track } from '@/types';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Edit3,
  Plus,
  RefreshCw,
  Settings,
  Target,
  Trash2,
  X,
} from 'lucide-react';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function SkeletonTrack() {
  return (
    <div className="h-64 animate-pulse rounded-2xl border border-white/5 bg-[#0D1C32]" />
  );
}

export default function TrackManagementPage() {
  const router = useRouter();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [formData, setFormData] = useState({ title: '', description: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState('');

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
      setError('Título é obrigatório');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      if (editingTrack) {
        await trackApi.update(editingTrack.id, formData);
        setSuccessMsg('TRILHA ATUALIZADA');
      } else {
        const createdTrack = await trackApi.create(formData);
        router.push(`/manager/tracks/${createdTrack.id}/campaign`);
        return;
      }
      setShowForm(false);
      setFormData({ title: '', description: '' });
      setEditingTrack(null);
      await fetchTracks();
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Falha na gravação dos dados'));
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
      await fetchTracks();
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro na exclusão do registro'));
    }
  }

  function handleCancel() {
    setShowForm(false);
    setFormData({ title: '', description: '' });
    setEditingTrack(null);
    setError(null);
  }

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl space-y-10 pb-20">
        <header className="flex flex-col gap-8 py-2 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-4 flex items-center gap-3">
              <div className="h-6 w-1.5 bg-[#E9C349]" />
              <span className="text-[10px] font-black uppercase tracking-[0.4em] text-white">
                Operação educacional
              </span>
            </div>
            <h1 className="mb-2 text-4xl font-black uppercase tracking-tight text-white sm:text-5xl">
              Trilhas de <span className="text-[#E9C349]">Treinamento</span>
            </h1>
            <p className="max-w-2xl text-sm font-bold leading-relaxed text-[#D6E3FF]/50">
              Gerencie o catálogo, o conteúdo e a sequência das trilhas de treinamento.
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

        {(successMsg || error) && (
          <div className="grid gap-2">
            {successMsg && (
              <div className="flex items-center gap-4 border-l-2 border-[#00F5FF] bg-[#00F5FF]/10 p-5">
                <CheckCircle2 size={18} className="text-[#00F5FF]" />
                <span className="text-[10px] font-black uppercase tracking-widest text-white">{successMsg}</span>
              </div>
            )}
            {error && (
              <div className="flex flex-col gap-4 border-l-2 border-[#C41E3A] bg-[#C41E3A]/10 p-5 sm:flex-row sm:items-center">
                <div className="flex flex-1 items-center gap-4">
                  <AlertCircle size={18} className="text-[#C41E3A]" />
                  <span className="text-[10px] font-black uppercase tracking-widest text-white">
                    {error}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    fetchTracks();
                  }}
                  className="inline-flex items-center justify-center gap-2 border border-white/10 bg-[#041329] px-4 py-2 text-[9px] font-black uppercase tracking-widest text-white hover:border-[#C41E3A]/40"
                >
                  <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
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
                  placeholder="EX: URGÊNCIA NÍVEL 1"
                  disabled={isSubmitting}
                />
              </label>
              <label className="space-y-3">
                <span className="block text-[9px] font-black uppercase tracking-[0.2em] text-[#D6E3FF]/40">
                  Descrição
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
                {editingTrack && (
                  <Link
                    href={`/manager/tracks/${editingTrack.id}/campaign`}
                    className="inline-flex items-center justify-center gap-2 border border-[#E9C349]/50 px-6 py-3 text-[9px] font-black uppercase tracking-widest text-[#E9C349] hover:bg-[#E9C349]/10"
                  >
                    <Target size={12} /> Equipes e setores
                  </Link>
                )}
                <button type="button" onClick={handleCancel} className="bg-[#1C2A41] px-6 py-3 text-[9px] font-black uppercase tracking-widest text-white">
                  Cancelar
                </button>
                <button type="submit" disabled={isSubmitting} className="inline-flex items-center gap-2 bg-[#E9C349] px-8 py-3 text-[9px] font-black uppercase tracking-widest text-[#041329] disabled:opacity-50">
                  {isSubmitting && <RefreshCw size={12} className="animate-spin" />}
                  {editingTrack ? 'Salvar alterações' : 'Criar e definir público'}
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
                      {track.lesson_count || 0} módulos
                    </div>
                  </div>

                  {track.description && (
                    <p className="mb-6 line-clamp-2 text-[10px] font-bold uppercase leading-relaxed tracking-widest text-[#D6E3FF]/35">
                      {track.description}
                    </p>
                  )}

                  <div className="mb-3 border border-[#E9C349]/20 bg-[#E9C349]/5 p-3">
                    <Link
                      href={`/manager/tracks/${track.id}/campaign`}
                      className="flex items-center justify-between gap-3 text-[9px] font-black uppercase tracking-widest text-[#E9C349] hover:text-white"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Target size={13} />
                        Definir equipes e setores
                      </span>
                      <ChevronRight size={13} />
                    </Link>
                  </div>

                  <div className="mt-auto grid grid-cols-1 gap-0.5 sm:grid-cols-3">
                    <Link href={`/manager/tracks/${track.id}/lessons`} className="flex items-center justify-center gap-2 border border-white/5 bg-[#0A192F] py-4 text-[9px] font-black uppercase tracking-widest text-white hover:bg-[#15233D]">
                      Conteúdo <ChevronRight size={12} className="text-[#E9C349]" />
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

      </div>
    </DashboardLayout>
  );
}
