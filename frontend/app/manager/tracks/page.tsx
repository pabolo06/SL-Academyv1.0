'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi } from '@/lib/api';
import { Track } from '@/types';

import { Plus, Edit3, Trash2, BookOpen, ChevronRight, CheckCircle2, AlertCircle, Settings, Play, RefreshCw } from 'lucide-react';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function SkeletonTrack() {
  return (
    <div className="bg-[#0D1C32] p-8 border border-white/5 animate-pulse">
      <div className="flex items-start justify-between mb-6">
        <div className="space-y-3 flex-1">
          <div className="h-4 bg-white/5 w-1/2" />
          <div className="h-3 bg-white/5 w-3/4" />
        </div>
      </div>
      <div className="flex gap-1">
        <div className="h-10 bg-white/5 flex-1" />
        <div className="h-10 bg-white/5 w-20" />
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

  useEffect(() => { fetchTracks(); }, []);

  const fetchTracks = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const data = await trackApi.getAll();
      setTracks(data.filter((t) => !t.deleted_at));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao carregar trilhas'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreate = () => {
    setEditingTrack(null);
    setFormData({ title: '', description: '' });
    setShowForm(true);
    setError(null);
  };

  const handleEdit = (track: Track) => {
    setEditingTrack(track);
    setFormData({ title: track.title, description: track.description || '' });
    setShowForm(true);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) { setError('Título é obrigatório'); return; }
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
      fetchTracks();
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Falha na gravação dos dados'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (trackId: string) => {
    if (deleteConfirm !== trackId) { setDeleteConfirm(trackId); return; }
    try {
      await trackApi.delete(trackId);
      setDeleteConfirm(null);
      setSuccessMsg('REGISTRO REMOVIDO');
      fetchTracks();
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro na exclusão do registro'));
    }
  };

  const handleCancel = () => {
    setShowForm(false);
    setFormData({ title: '', description: '' });
    setEditingTrack(null);
    setError(null);
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto space-y-10">

        {/* Header: Tactical Registry */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-8 py-2">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-1.5 h-6 bg-[#E9C349]" />
              <span className="text-[10px] font-black text-white uppercase tracking-[0.4em]">Administrative Portal : Track Logistics</span>
            </div>
            <h1 className="text-4xl sm:text-5xl font-black text-white tracking-tighter uppercase mb-2">Trilhas de <span className="text-[#E9C349]">Treinamento</span></h1>
            <p className="text-[#D6E3FF]/40 text-sm font-bold uppercase tracking-widest leading-relaxed max-w-2xl">
              Configuração e manutenção de trilhas clínicas. Defina os parâmetros de treinamento e organize a hierarquia de conhecimento Oslo.
            </p>
          </div>

          <button
            onClick={handleCreate}
            className="flex items-center justify-center gap-3 px-8 py-4 bg-[#E9C349] text-[#041329] text-[10px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all transform hover:-translate-y-0.5 active:translate-y-0"
          >
            <Plus size={14} strokeWidth={3} />
            Criar trilha
          </button>
        </div>

        {/* Status Feedback */}
        {(successMsg || error) && (
          <div className="grid grid-cols-1 gap-1">
            {successMsg && (
              <div className="bg-[#00F5FF]/10 border-l-2 border-[#00F5FF] p-6 flex items-center gap-4">
                <CheckCircle2 size={18} className="text-[#00F5FF]" />
                <span className="text-[10px] font-black text-white uppercase tracking-widest">{successMsg}</span>
              </div>
            )}
            {error && (
              <div className="bg-[#C41E3A]/10 border-l-2 border-[#C41E3A] p-6 flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="flex items-center gap-4 flex-1">
                  <AlertCircle size={18} className="text-[#C41E3A]" />
                  <span className="text-[10px] font-black text-white uppercase tracking-widest">{error}</span>
                </div>
                <button
                  type="button"
                  onClick={fetchTracks}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#041329] text-[9px] font-black text-white uppercase tracking-widest border border-white/10 hover:border-[#C41E3A]/40 transition-all"
                >
                  <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
                  Tentar novamente
                </button>
              </div>
            )}
          </div>
        )}

        {/* Global Registry Form Overlay */}
        {showForm && (
          <div className="bg-[#0D1C32] border border-white/5 p-10 space-y-8 relative overflow-hidden">
            <div className="absolute top-0 left-0 w-1 h-full bg-[#E9C349]" />

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 bg-[#041329] border border-white/10 flex items-center justify-center text-[#E9C349]">
                  <Settings size={18} />
                </div>
                <h2 className="text-sm font-black text-white uppercase tracking-widest">
                  {editingTrack ? 'Editar trilha' : 'Nova trilha'}
                </h2>
              </div>
              <button onClick={handleCancel} className="text-[#D6E3FF]/20 hover:text-white transition-colors">
                <Plus size={20} className="rotate-45" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-6">
                <div className="space-y-4">
                  <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">Nome da trilha</label>
                  <input
                    type="text"
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 transition-all"
                    placeholder="EX: URGÊNCIA NÍVEL 1"
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              <div className="space-y-6 text-right flex flex-col justify-between">
                <div className="space-y-4 text-left">
                  <label className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-[0.2em] block">Descrição</label>
                  <textarea
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    rows={3}
                    className="w-full bg-[#041329] border border-white/5 py-4 px-6 text-[10px] font-black text-white uppercase tracking-widest focus:ring-1 focus:ring-[#E9C349]/30 transition-all resize-none"
                    placeholder="OBJETIVOS E ESCOPO DA TRILHA..."
                    disabled={isSubmitting}
                  />
                </div>

                <div className="flex gap-4 justify-end pt-4">
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="px-8 py-3 bg-[#1C2A41] text-white text-[9px] font-black uppercase tracking-widest hover:bg-[#253551] transition-all"
                  >
                    Abortar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-10 py-3 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all flex items-center gap-3 disabled:opacity-50"
                  >
                    {isSubmitting && <RefreshCw size={12} className="animate-spin" />}
                    {editingTrack ? 'Salvar alterações' : 'Criar trilha'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Tracks Master Grid */}
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
            {[1, 2, 3, 4].map((i) => <SkeletonTrack key={i} />)}
          </div>
        ) : tracks.length === 0 ? (
          <div className="bg-[#0D1C32] border border-white/5 p-24 text-center">
            <div className="w-16 h-16 bg-[#041329] border border-white/10 flex items-center justify-center mx-auto mb-6">
              <BookOpen size={30} className="text-[#E9C349]/20" />
            </div>
            <h3 className="text-xs font-black text-white uppercase tracking-[0.4em] mb-4">Nenhuma trilha cadastrada</h3>
            <p className="text-[10px] font-bold text-[#D6E3FF]/20 uppercase tracking-widest mb-10">Crie a primeira trilha de treinamento para organizar os conteúdos da equipe.</p>
            <button onClick={handleCreate} className="px-10 py-3 bg-[#E9C349] text-[#041329] text-[9px] font-black uppercase tracking-widest hover:bg-[#F0D47A] transition-all">
              Criar trilha
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
            {tracks.map((track) => (
              <div key={track.id} className="group bg-[#0D1C32] border border-white/5 p-8 flex flex-col hover:bg-[#1C2A41] transition-all">
                <div className="flex items-start justify-between mb-8">
                  <div className="flex items-center gap-6">
                    <div className="w-12 h-12 bg-[#041329] border border-white/10 flex items-center justify-center text-[#E9C349] group-hover:scale-110 transition-transform duration-500">
                      <BookOpen size={20} />
                    </div>
                    <div>
                      <h3 className="text-lg font-black text-white uppercase tracking-tighter leading-tight group-hover:text-[#E9C349] transition-colors">{track.title}</h3>
                      <div className="flex items-center gap-2 mt-1">
                        <Play size={8} className="text-[#C41E3A]" />
                        <span className="text-[9px] font-black text-[#D6E3FF]/30 uppercase tracking-widest">
                          Registry Ref: OSL-TRK-{track.id.toString().slice(-4)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="px-4 py-2 bg-[#041329] border border-white/10 text-[9px] font-black text-white uppercase tracking-widest">
                    {track.lesson_count || 0} {track.lesson_count === 1 ? 'Módulo' : 'Módulos'}
                  </div>
                </div>

                {track.description && (
                  <p className="text-[10px] font-bold text-[#D6E3FF]/30 uppercase tracking-widest leading-relaxed line-clamp-2 mb-10">
                    {track.description}
                  </p>
                )}

                <div className="grid grid-cols-3 gap-0.5 mt-auto">
                  <Link
                    href={`/manager/tracks/${track.id}/lessons`}
                    className="flex items-center justify-center gap-3 py-4 bg-[#0A192F] text-[9px] font-black text-white uppercase tracking-widest hover:bg-[#15233D] border border-white/5 transition-all"
                  >
                    Conteúdo
                    <ChevronRight size={12} className="text-[#E9C349]" />
                  </Link>
                  <button
                    onClick={() => handleEdit(track)}
                    className="flex items-center justify-center gap-3 py-4 bg-[#0A192F] text-[9px] font-black text-white uppercase tracking-widest hover:bg-[#15233D] border border-white/5 transition-all"
                  >
                    Editar
                    <Edit3 size={12} className="text-[#00F5FF]" />
                  </button>
                  <button
                    onClick={() => handleDelete(track.id)}
                    className={`flex items-center justify-center gap-3 py-4 text-[9px] font-black uppercase tracking-widest border border-white/5 transition-all ${deleteConfirm === track.id
                      ? 'bg-[#C41E3A] text-white hover:bg-[#E62E4D]'
                      : 'bg-[#0A192F] text-[#D6E3FF]/30 hover:text-[#C41E3A] hover:bg-[#15233D]'
                      }`}
                  >
                    {deleteConfirm === track.id ? 'Confirmar' : 'Excluir'}
                    <Trash2 size={12} className={deleteConfirm === track.id ? "text-white" : "text-[#C41E3A]/40"} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
