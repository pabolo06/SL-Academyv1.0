'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { DoubtCard } from '@/components/DoubtCard';
import { doubtApi, trackApi } from '@/lib/api';
import { Doubt, Track } from '@/types';
import {
  DndContext,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { motion, AnimatePresence } from 'framer-motion';

import { RefreshCw, Layout, Clock, CheckCircle2, Filter, AlertCircle, Search, MessageSquare, Trash2 } from 'lucide-react';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function SkeletonDoubt() {
  return (
    <div className="bg-white dark:bg-[#0d1c32] p-6 rounded-2xl shadow-sm border border-transparent dark:border-white/5 animate-pulse mt-4">
      <div className="h-4 bg-[#e2e8f0] dark:bg-white/5 w-3/4 mb-4 rounded" />
      <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-full mb-2 rounded" />
      <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-1/2 rounded" />
    </div>
  );
}

export default function ManagerDoubtsPage() {
  const [doubts, setDoubts] = useState<Doubt[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [activeDoubt, setActiveDoubt] = useState<Doubt | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lessonFilter, setLessonFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isClearing, setIsClearing] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const fetchInitialData = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [doubtsData, tracksData] = await Promise.all([
        doubtApi.getAll(undefined, lessonFilter || undefined),
        trackApi.getAll()
      ]);
      setDoubts(doubtsData);
      setTracks(tracksData);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Erro ao carregar dúvidas'));
    } finally {
      setIsLoading(false);
    }
  }, [lessonFilter]);

  useEffect(() => { fetchInitialData(); }, [fetchInitialData]);

  const handleDragStart = (event: DragStartEvent) => {
    const doubt = doubts.find((d) => d.id === event.active.id);
    if (doubt) setActiveDoubt(doubt);
  };

  const handleDragEnd = () => {
    setActiveDoubt(null);
  };

  const filteredDoubts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return doubts;
    return doubts.filter((doubt) =>
      [doubt.text, doubt.answer, doubt.ai_summary]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(query))
    );
  }, [doubts, searchQuery]);

  const pendingDoubts = filteredDoubts.filter((d) => d.status === 'pending');
  const answeredDoubts = filteredDoubts.filter((d) => d.status === 'answered');

  const handleClearResolved = async () => {
    if (!answeredDoubts.length) return;
    setIsClearing(true);
    try {
      await Promise.all(answeredDoubts.map((d) => doubtApi.delete(d.id)));
      setDoubts((prev) => prev.filter((d) => d.status !== 'answered'));
    } catch {
      setError('Erro ao limpar registros resolvidos');
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto space-y-10 pb-24">

        {/* Header: Tactical Oversight */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col md:flex-row md:items-end justify-between gap-8 bg-white dark:bg-[#0d1c32] p-10 md:p-12 rounded-[3xl] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 relative overflow-hidden"
        >
          <div className="absolute top-0 right-0 w-[300px] h-[300px] bg-gradient-to-bl from-[#E9C349]/10 to-transparent dark:from-[#E9C349]/5 rounded-bl-full pointer-events-none" />

          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
              <span className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-[0.3em]">Central gerencial : dúvidas clínicas</span>
            </div>
            <h1 className="text-4xl sm:text-5xl font-black text-[#041329] dark:text-white tracking-tighter uppercase mb-4 leading-none">
              Central de <span className="text-[#E9C349]">Dúvidas</span>
            </h1>
            <p className="text-[#44474d] dark:text-slate-300 text-sm font-semibold leading-relaxed max-w-2xl">
              Monitoramento e resposta de consultas clínicas em tempo real. Mantenha a agilidade na resolução para otimizar os fluxos de trabalho.
            </p>
          </div>

          <div className="flex items-center gap-4 relative z-10 mt-6 md:mt-0">
            <button
              onClick={fetchInitialData}
              className="flex items-center justify-center gap-3 px-8 py-4 bg-white dark:bg-[#041329] shadow-sm border border-[#e2e8f0] dark:border-white/10 rounded-2xl text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest hover:bg-[#f7f9fb] dark:hover:bg-white/5 hover:border-[#00dce5]/50 transition-all w-full md:w-auto"
            >
              <RefreshCw size={16} className={isLoading ? "animate-spin text-[#00dce5]" : "text-[#00dce5]"} />
              Sincronizar dúvidas
            </button>
          </div>
        </motion.div>

        {/* Stats Grid: Tactical Precision */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          {[
            { label: 'Total de dúvidas', value: filteredDoubts.length, icon: MessageSquare, accent: 'bg-[#f7f9fb] dark:bg-[#041329]', borderTheme: 'border-[#44474d] dark:border-white/20', text: 'text-[#041329] dark:text-white' },
            { label: 'Dúvidas pendentes', value: pendingDoubts.length, icon: Clock, accent: 'bg-[#E9C349]/10', borderTheme: 'border-[#E9C349]/30', text: 'text-[#E9C349]' },
            { label: 'Dúvidas resolvidas', value: answeredDoubts.length, icon: CheckCircle2, accent: 'bg-[#00dce5]/10', borderTheme: 'border-[#00dce5]/30', text: 'text-[#00dce5]' },
          ].map(({ label, value, icon: Icon, accent, borderTheme, text }, idx) => (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.2 + (idx * 0.05) }}
              key={label}
              className="bg-white dark:bg-[#0d1c32] p-8 rounded-[2rem] shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] border border-transparent dark:border-white/5 flex flex-col justify-between group overflow-hidden relative"
            >
              <div className="absolute -right-4 -bottom-4 opacity-[0.03] dark:opacity-[0.02] transform group-hover:scale-110 transition-transform duration-700 pointer-events-none">
                <Icon size={120} />
              </div>
              <div className="flex items-start justify-between relative z-10 w-full mb-6">
                <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest leading-tight">{label}</p>
                <div className={`w-12 h-12 rounded-xl border ${borderTheme} ${accent} flex items-center justify-center text-[#041329] dark:text-white group-hover:scale-110 transition-transform duration-500 shadow-sm`}>
                  <Icon size={20} />
                </div>
              </div>
              <p className={`text-6xl font-black tracking-tighter leading-none ${text} relative z-10`}>{value.toString().padStart(2, '0')}</p>
            </motion.div>
          ))}
        </motion.div>

        {/* Filtering Interface */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="bg-white dark:bg-[#0d1c32] p-6 lg:p-8 rounded-[2rem] shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] border border-transparent dark:border-white/5"
        >
          <div className="flex flex-col lg:flex-row gap-6 items-start lg:items-center">
            <div className="flex items-center gap-4 min-w-[200px]">
              <div className="w-12 h-12 bg-[#f7f9fb] dark:bg-[#041329] rounded-xl flex items-center justify-center text-[#E9C349] shadow-inner">
                <Filter size={18} strokeWidth={2.5} />
              </div>
              <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-widest">Filtros</span>
            </div>

            <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
              <div className="relative group">
                <Layout className="absolute left-5 top-1/2 -translate-y-1/2 text-[#76849f] dark:text-slate-500 group-focus-within:text-[#00dce5] transition-colors" size={18} />
                <select
                  id="lesson-filter"
                  value={lessonFilter}
                  onChange={(e) => setLessonFilter(e.target.value)}
                  className="w-full bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 disabled:opacity-50 rounded-2xl py-4 pl-14 pr-6 text-[10px] font-black text-[#041329] dark:text-white uppercase tracking-widest focus:outline-none focus:ring-2 focus:ring-[#00dce5]/50 appearance-none transition-all shadow-sm"
                >
                  <option value="">TODAS AS UNIDADES DE ENSINO</option>
                  {tracks.map(track => (
                    <option key={track.id} value={track.id}>{track.title.toUpperCase()}</option>
                  ))}
                </select>
                <div className="absolute right-5 top-1/2 -translate-y-1/2 pointer-events-none text-[#76849f] dark:text-slate-500">
                  <svg width="10" height="6" viewBox="0 0 10 6" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
              </div>

              <div className="relative group">
                <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-[#76849f] dark:text-slate-500 group-focus-within:text-[#00dce5] transition-colors" size={18} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="PESQUISAR POR CONTEÚDO..."
                  className="w-full bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 rounded-2xl py-4 pl-14 pr-6 text-[10px] font-black text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 uppercase tracking-widest focus:outline-none focus:ring-2 focus:ring-[#00dce5]/50 transition-all shadow-sm"
                />
              </div>
            </div>
          </div>
        </motion.div>

        {/* Error Notification */}
        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, height: 0, margin: 0 }}
              animate={{ opacity: 1, height: 'auto', marginBottom: 24 }}
              exit={{ opacity: 0, height: 0, margin: 0 }}
              className="overflow-hidden"
            >
              <div className="bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 rounded-2xl p-6 flex items-start gap-5">
                <div className="mt-0.5 w-10 h-10 bg-white dark:bg-[#041329] rounded-xl flex items-center justify-center shadow-sm flex-shrink-0">
                  <AlertCircle size={20} className="text-[#ba1a1a]" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest mb-1">Falha ao carregar dúvidas</h3>
                  <p className="text-[11px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-tight mb-3 leading-relaxed">{error}</p>
                  <button onClick={fetchInitialData} className="text-[10px] font-black text-[#ba1a1a] uppercase hover:text-[#041329] dark:hover:text-white tracking-widest underline transition-colors">Tentar novamente</button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Kanban Board: Clinical Flow */}
        {isLoading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-4">
              {[1, 2, 3].map((i) => <SkeletonDoubt key={i} />)}
            </div>
            <div className="space-y-4">
              {[1, 2].map((i) => <SkeletonDoubt key={i} />)}
            </div>
          </div>
        ) : (
          <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10"
            >
              {/* Pending Column */}
              <div className="space-y-6">
                <div className="flex items-center gap-4 py-4 border-b border-[#e2e8f0] dark:border-white/5">
                  <div className="w-2 h-2 rounded-full bg-[#E9C349] animate-pulse shadow-[0_0_8px_#E9C349]" />
                  <span className="text-[11px] font-black text-[#041329] dark:text-white uppercase tracking-[0.2em]">Dúvidas pendentes</span>
                  <div className="ml-auto px-4 py-1.5 bg-white dark:bg-[#0d1c32] rounded-lg border border-[#e2e8f0] dark:border-white/10 text-[10px] font-black text-[#E9C349] shadow-sm">
                    {pendingDoubts.length.toString().padStart(2, '0')}
                  </div>
                </div>

                <div className="space-y-4">
                  {pendingDoubts.length === 0 ? (
                    <div className="bg-white dark:bg-[#0d1c32] rounded-3xl border border-transparent dark:border-white/5 p-16 text-center shadow-sm">
                      <p className="text-[11px] font-bold text-[#76849f] dark:text-slate-500 uppercase tracking-widest">Não há dúvidas pendentes</p>
                    </div>
                  ) : (
                    pendingDoubts.map((doubt) => (
                      <DoubtCard key={doubt.id} doubt={doubt} onUpdate={fetchInitialData} />
                    ))
                  )}
                </div>
              </div>

              {/* Answered Column */}
              <div className="space-y-6">
                <div className="flex items-center gap-4 py-4 border-b border-[#e2e8f0] dark:border-white/5">
                  <div className="w-2 h-2 rounded-full bg-[#00dce5] shadow-[0_0_8px_#00dce5]" />
                  <span className="text-[11px] font-black text-[#041329] dark:text-white uppercase tracking-[0.2em]">Dúvidas resolvidas</span>
                  <div className="ml-auto flex items-center gap-3">
                    {answeredDoubts.length > 0 && (
                      <button
                        onClick={handleClearResolved}
                        disabled={isClearing}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest text-[#ba1a1a] bg-[#ba1a1a]/5 hover:bg-[#ba1a1a]/10 border border-[#ba1a1a]/20 transition-all disabled:opacity-50"
                      >
                        {isClearing ? <RefreshCw size={11} className="animate-spin" /> : <Trash2 size={11} />}
                        Limpar
                      </button>
                    )}
                    <div className="px-4 py-1.5 bg-white dark:bg-[#0d1c32] rounded-lg border border-[#e2e8f0] dark:border-white/10 text-[10px] font-black text-[#00dce5] shadow-sm">
                      {answeredDoubts.length.toString().padStart(2, '0')}
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  {answeredDoubts.length === 0 ? (
                    <div className="bg-white dark:bg-[#0d1c32] rounded-3xl border border-transparent dark:border-white/5 p-16 text-center shadow-sm">
                      <p className="text-[11px] font-bold text-[#76849f] dark:text-slate-500 uppercase tracking-widest">Não há dúvidas resolvidas</p>
                    </div>
                  ) : (
                    answeredDoubts.map((doubt) => (
                      <DoubtCard key={doubt.id} doubt={doubt} onUpdate={fetchInitialData} />
                    ))
                  )}
                </div>
              </div>
            </motion.div>

            <DragOverlay>
              {activeDoubt ? (
                <div className="opacity-80 scale-[1.02] shadow-2xl transition-transform">
                  <DoubtCard doubt={activeDoubt} />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>
    </DashboardLayout>
  );
}
