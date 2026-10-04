'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { trackApi, testAttemptApi } from '@/lib/api';
import { Track } from '@/types';
import { motion } from 'framer-motion';
import { BookOpen, ChevronRight, Play, Info, Search, CheckCircle2 } from 'lucide-react';

function SkeletonCard() {
  return (
    <div className="bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 animate-pulse">
      <div className="w-14 h-14 bg-[#f2f4f6] dark:bg-[#041329] rounded-2xl mb-8" />
      <div className="h-4 bg-[#e2e8f0] dark:bg-white/5 w-3/4 mb-3 rounded" />
      <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-full mb-8 rounded" />
      <div className="h-[1px] bg-[#f2f4f6] dark:bg-white/5 w-full mb-6" />
      <div className="flex justify-between items-center">
        <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-16 rounded" />
        <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-8 rounded" />
      </div>
    </div>
  );
}

export default function TracksPage() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [completionMap, setCompletionMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    loadTracks();
  }, []);

  // Refresh completion counts when user returns to this tab (e.g. after finishing a lesson)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshCompletions();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const refreshCompletions = async (activeList?: Track[]) => {
    const list = activeList ?? tracks;
    if (list.length === 0) return;
    const completions = await Promise.all(
      list.map((t) =>
        testAttemptApi.getCompletedInTrack(t.id)
          .then((r) => ({ id: t.id, count: r.completed_lesson_ids.length }))
          .catch(() => ({ id: t.id, count: 0 }))
      )
    );
    setCompletionMap(Object.fromEntries(completions.map((c) => [c.id, c.count])));
  };

  const loadTracks = async () => {
    try {
      setLoading(true);
      setError('');
      const data = await trackApi.getAll();
      const active = data.filter((t) => !t.deleted_at);
      setTracks(active);
      await refreshCompletions(active);
    } catch (err: any) {
      setError(err.message || 'Erro ao carregar protocolos');
    } finally {
      setLoading(false);
    }
  };

  const filteredTracks = tracks.filter((t) =>
    !searchQuery || t.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <DashboardLayout>
      <div className="max-w-7xl mx-auto space-y-12 pb-24">
        {/* Header: Infrastructure Overview */}
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-8 pb-4">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5 }}
          >
            <div className="flex items-center gap-3 mb-6">
              <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
              <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">Resource Directory</span>
            </div>
            <h1 className="text-4xl sm:text-5xl md:text-6xl font-black text-[#041329] dark:text-white tracking-tighter mb-4">
              Protocolos <span className="text-[#00dce5]">Clínicos</span>
            </h1>
            <p className="text-sm font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed max-w-2xl">
              Diretrizes operacionais e materiais de treinamento sincronizados com o Oslo Core. Selecione uma trilha para iniciar o aprimoramento contínuo.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="flex items-center gap-4 bg-white dark:bg-[#0d1c32] rounded-3xl p-3 shadow-lg dark:shadow-none dark:border border-white/5 w-full xl:max-w-md focus-within:ring-2 ring-[#00dce5]/20 transition-all shadow-[0_10px_30px_-10px_rgba(4,19,41,0.06)]"
          >
            <div className="w-12 h-12 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center text-[#76849f]">
              <Search size={20} />
            </div>
            <input
              type="text"
              placeholder="Pesquisar diretrizes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-none focus:ring-0 text-sm font-black text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 w-full outline-none"
            />
          </motion.div>
        </div>

        {/* Error State */}
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 p-8 rounded-[2rem] flex items-start gap-6 shadow-sm"
          >
            <div className="w-12 h-12 bg-white dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
              <Info size={24} className="text-[#ba1a1a]" />
            </div>
            <div>
              <h3 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-widest mb-1">Falha de Sincronização</h3>
              <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400 mb-4">{error}</p>
              <button onClick={loadTracks} className="text-xs font-black text-[#ba1a1a] uppercase hover:underline tracking-widest">Tentar Novamente</button>
            </div>
          </motion.div>
        )}

        {/* Main Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((i) => <SkeletonCard key={i} />)}
          </div>
        ) : filteredTracks.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="bg-white dark:bg-[#0d1c32] rounded-[3rem] border border-transparent dark:border-white/5 py-32 text-center shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none"
          >
            <div className="w-20 h-20 bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] flex items-center justify-center mx-auto mb-6 shadow-inner">
              <BookOpen size={32} strokeWidth={2} className="text-[#76849f] dark:text-slate-500" />
            </div>
            <h3 className="text-xl font-black text-[#041329] dark:text-white tracking-tighter mb-2">Nenhum protocolo encontrado</h3>
            <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 max-w-sm mx-auto">A base de dados de treinamentos ainda não foi populada pela coordenação geral.</p>
          </motion.div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredTracks.map((track, i) => {
              const total = track.lesson_count || 0;
              const done = completionMap[track.id] ?? 0;
              const isComplete = total > 0 && done >= total;
              const pct = total > 0 ? Math.round((done / total) * 100) : 0;

              return (
                <motion.div
                  key={track.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: i * 0.1 }}
                >
                  <Link
                    href={`/tracks/${track.id}`}
                    className={`group relative bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-8 flex flex-col transition-all duration-300 overflow-hidden shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border min-h-[300px] ${
                      isComplete
                        ? 'border-[#22c55e]/30 dark:border-[#22c55e]/20'
                        : 'border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30'
                    }`}
                  >
                    {/* Glow */}
                    <div className={`absolute top-0 right-0 w-[200px] h-[200px] rounded-bl-full opacity-0 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none bg-gradient-to-bl ${
                      isComplete ? 'from-[#22c55e]/10' : 'from-[#00dce5]/10'
                    } to-transparent dark:opacity-50`} />

                    <div className="flex items-center justify-between mb-8 relative z-10">
                      <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shadow-sm transition-all duration-500 group-hover:scale-110 ${
                        isComplete
                          ? 'bg-[#22c55e]/10 text-[#22c55e]'
                          : 'bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white group-hover:text-[#00dce5]'
                      }`}>
                        {isComplete ? <CheckCircle2 size={24} strokeWidth={2} /> : <BookOpen size={24} strokeWidth={2.5} />}
                      </div>
                      <div className="bg-[#f7f9fb] dark:bg-[#041329] px-3 py-1.5 rounded-full border border-transparent dark:border-white/5 shadow-sm">
                        <span className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">TRK-{(i + 1).toString().padStart(2, '0')}</span>
                      </div>
                    </div>

                    <h3 className={`text-xl font-black tracking-tighter leading-tight mb-4 transition-colors relative z-10 ${
                      isComplete ? 'text-[#041329] dark:text-white' : 'text-[#041329] dark:text-white group-hover:text-[#00dce5]'
                    }`}>
                      {track.title}
                    </h3>

                    {track.description && (
                      <p className="text-xs font-semibold text-[#76849f] dark:text-slate-300 leading-relaxed line-clamp-3 mb-6 flex-1 relative z-10">
                        {track.description}
                      </p>
                    )}

                    {/* Progress bar */}
                    {total > 0 && (
                      <div className="relative z-10 mb-4 space-y-1.5">
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest">
                          <span className={isComplete ? 'text-[#22c55e]' : 'text-[#76849f] dark:text-slate-400'}>
                            {isComplete ? 'Concluído' : `${done}/${total} aulas`}
                          </span>
                          <span className={isComplete ? 'text-[#22c55e]' : 'text-[#76849f] dark:text-slate-500'}>
                            {pct}%
                          </span>
                        </div>
                        <div className="w-full h-1 bg-[#f2f4f6] dark:bg-white/10 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-700 ${isComplete ? 'bg-[#22c55e]' : 'bg-[#00dce5]'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-4 border-t border-[#f2f4f6] dark:border-white/5 mt-auto relative z-10">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center shadow-sm ${
                          isComplete ? 'bg-[#22c55e]/10 text-[#22c55e]' : 'bg-[#f7f9fb] dark:bg-[#041329] text-[#ba1a1a]'
                        }`}>
                          {isComplete ? <CheckCircle2 size={12} strokeWidth={3} /> : <Play size={12} strokeWidth={3} className="ml-0.5" />}
                        </div>
                        <span className="text-[11px] font-black text-[#041329] dark:text-white uppercase tracking-widest">
                          {total} {total === 1 ? 'Aula' : 'Aulas'}
                        </span>
                      </div>
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center shadow-sm transition-colors ${
                        isComplete
                          ? 'bg-[#22c55e]/10 text-[#22c55e] group-hover:bg-[#22c55e] group-hover:text-white'
                          : 'bg-[#f7f9fb] dark:bg-[#041329] text-[#76849f] group-hover:bg-[#00dce5] group-hover:text-white'
                      }`}>
                        <ChevronRight size={18} strokeWidth={2.5} />
                      </div>
                    </div>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
