'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { testAttemptApi, trackApi, lessonApi } from '@/lib/api';
import { TestAttempt } from '@/types';

interface DashboardStats {
  totalTracks: number;
  totalLessons: number;
  totalTestAttempts: number;
  averagePreTestScore: number;
  averagePostTestScore: number;
  averageImprovement: number;
}

import { BookOpen, MessageSquare, ChevronRight, Activity, TrendingUp, HelpCircle } from 'lucide-react';
import { motion } from 'framer-motion';

const statCards = [
  {
    key: 'totalTracks' as const,
    label: 'Protocolos de Treinamento',
    color: 'cyan',
    icon: <BookOpen size={24} strokeWidth={2.5} />,
    desc: 'Trilhas de conhecimento estratégico'
  },
  {
    key: 'totalLessons' as const,
    label: 'Módulos Operacionais',
    color: 'cyan',
    icon: <Activity size={24} strokeWidth={2.5} />,
    desc: 'Total de aulas e procedimentos'
  },
  {
    key: 'totalTestAttempts' as const,
    label: 'Validações Técnicas',
    color: 'red',
    icon: <TrendingUp size={24} strokeWidth={2.5} />,
    desc: 'Testes de proficiência realizados'
  },
];

function StatSkeleton() {
  return (
    <div className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 animate-pulse">
      <div className="w-14 h-14 bg-[#f2f4f6] dark:bg-[#041329] rounded-2xl mb-8" />
      <div className="h-3 bg-[#e2e8f0] dark:bg-white/5 w-24 mb-3 rounded" />
      <div className="h-8 bg-[#e2e8f0] dark:bg-white/10 w-16 rounded" />
    </div>
  );
}

export default function ManagerDashboardPage() {
  const [stats, setStats] = useState<DashboardStats>({
    totalTracks: 0,
    totalLessons: 0,
    totalTestAttempts: 0,
    averagePreTestScore: 0,
    averagePostTestScore: 0,
    averageImprovement: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const fetchDashboardData = async () => {
    try {
      setIsLoading(true);
      setError(null);

      const [tracksResult] = await Promise.allSettled([
        trackApi.getAll(),
      ]);
      const tracksData = tracksResult.status === 'fulfilled' ? tracksResult.value : [];

      const lessonsPromises = tracksData.map((track) => lessonApi.getByTrack(track.id).catch(() => []));
      const lessonsArrays = await Promise.all(lessonsPromises);
      const allLessons = lessonsArrays.flat();

      const testAttemptsPromises = allLessons.map((lesson) =>
        testAttemptApi.getByLesson(lesson.id).catch(() => [])
      );
      const testAttemptsArrays = await Promise.all(testAttemptsPromises);
      const allTestAttempts = testAttemptsArrays.flat();

      const preTests = allTestAttempts.filter((t: TestAttempt) => t.type === 'pre');
      const postTests = allTestAttempts.filter((t: TestAttempt) => t.type === 'post');
      const avgPreScore = preTests.length > 0 ? preTests.reduce((s: number, t: TestAttempt) => s + t.score, 0) / preTests.length : 0;
      const avgPostScore = postTests.length > 0 ? postTests.reduce((s: number, t: TestAttempt) => s + t.score, 0) / postTests.length : 0;

      setStats({
        totalTracks: tracksData.length,
        totalLessons: allLessons.length,
        totalTestAttempts: allTestAttempts.length,
        averagePreTestScore: avgPreScore,
        averagePostTestScore: avgPostScore,
        averageImprovement: avgPostScore - avgPreScore,
      });
    } catch (err: any) {
      setError(err.message || 'Erro ao carregar dados operacionais');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto space-y-12 pb-24">

        {/* Header: Tactical Oversight */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
              <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">Painel Estratégico Level 4</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">
              Governança <span className="text-[#00dce5]">Clínica.</span>
            </h1>
          </div>
          {error && (
            <div className="bg-[#ba1a1a]/10 border border-[#ba1a1a]/20 px-4 py-3 rounded-2xl flex items-center gap-3">
              <HelpCircle size={16} className="text-[#ba1a1a]" />
              <p className="text-xs font-bold text-[#041329] dark:text-white uppercase tracking-wider">{error}</p>
              <button onClick={fetchDashboardData} className="text-xs font-black text-[#ba1a1a] uppercase hover:underline ml-2">Tentar Novamente</button>
            </div>
          )}
        </div>

        {/* Stats Grid: Bento Style */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {isLoading ? (
            Array(4).fill(0).map((_, i) => <StatSkeleton key={i} />)
          ) : (
            statCards.map(({ key, label, color, icon, desc }, i) => (
              <motion.div
                key={key}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: i * 0.1 }}
                className="bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all duration-300 group"
              >
                <div className="flex items-center justify-between mb-8">
                  <div className={`w-14 h-14 rounded-2xl flex items-center justify-center bg-[#f7f9fb] dark:bg-[#041329] group-hover:scale-110 transition-transform ${color === 'gold' ? 'text-[#E9C349]' : color === 'red' ? 'text-[#ba1a1a]' : 'text-[#00dce5]'}`}>
                    {icon}
                  </div>
                </div>
                <p className="text-[11px] font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest mb-2">{label}</p>
                <h3 className="text-4xl font-black text-[#041329] dark:text-white tracking-tighter mb-4">{stats[key]}</h3>
                <p className="text-xs font-semibold text-[#44474d] dark:text-slate-400 leading-relaxed">{desc}</p>
              </motion.div>
            ))
          )}
        </div>

        {/* Tactical Modules */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">

          {/* Section: Learning Efficiency */}
          <div className="lg:col-span-2 space-y-6">
            <h3 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-[0.2em] ml-2">Eficiência de Aprendizagem</h3>

            <div className="bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-10 lg:p-12 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-64 h-64 bg-[#E9C349]/5 rounded-full blur-3xl opacity-0 group-hover:opacity-100 transition-opacity duration-700" />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 relative z-10">
                {[
                  { label: 'Baseline (Pré-teste)', value: stats.averagePreTestScore, color: 'text-[#041329] dark:text-white' },
                  { label: 'Proficiência (Pós)', value: stats.averagePostTestScore, color: 'text-[#041329] dark:text-white' },
                  {
                    label: 'Ganho Operacional',
                    value: stats.averageImprovement,
                    color: 'text-[#E9C349]',
                    trend: true
                  },
                ].map((item, i) => (
                  <motion.div
                    key={item.label}
                    className="space-y-3"
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.5, delay: 0.3 + (i * 0.1) }}
                  >
                    <p className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-wider">{item.label}</p>
                    <p className={`text-5xl font-black tracking-tighter leading-none ${item.color}`}>
                      {item.trend && stats.averageImprovement > 0 && '+'}{item.value.toFixed(1)}<span className="text-2xl text-[#76849f]">%</span>
                    </p>
                  </motion.div>
                ))}
              </div>

            </div>
          </div>

          {/* Section: Quick Tactical Actions */}
          <div className="space-y-6">
            <h3 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-[0.2em] ml-2">Ações de Gestão</h3>

            <div className="flex flex-col gap-4">
              {[
                { href: '/manager/doubts', label: 'Dúvidas Médicas', desc: 'Responder casos abertos', icon: <MessageSquare size={20} /> },
                { href: '/manager/tracks', label: 'Laboratório de Trilhas', desc: 'Criar novos protocolos', icon: <BookOpen size={20} /> },
              ].map((action, i) => (
                <motion.div
                  key={action.href}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, delay: 0.4 + (i * 0.1) }}
                >
                  <Link
                    href={action.href}
                    className="group bg-white dark:bg-[#0d1c32] rounded-3xl p-6 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] dark:shadow-none border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 flex items-center justify-between transition-all"
                  >
                    <div className="flex items-center gap-5">
                      <div className="w-12 h-12 bg-[#f7f9fb] dark:bg-[#041329] rounded-xl flex items-center justify-center text-[#041329] dark:text-white group-hover:text-[#00dce5] group-hover:scale-110 transition-all">
                        {action.icon}
                      </div>
                      <div>
                        <h4 className="text-sm font-black text-[#041329] dark:text-white">{action.label}</h4>
                        <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400 mt-1">{action.desc}</p>
                      </div>
                    </div>
                    <div className="w-8 h-8 rounded-full bg-[#f7f9fb] dark:bg-[#041329] flex items-center justify-center text-[#76849f] group-hover:bg-[#00dce5] group-hover:text-white transition-colors">
                      <ChevronRight size={14} />
                    </div>
                  </Link>
                </motion.div>
              ))}
            </div>

            {/* Infrastructure Status */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.8 }}
              className="mt-8 bg-gradient-to-br from-[#0d1c32] to-[#041329] dark:from-[#00dce5]/10 dark:to-transparent rounded-[2rem] p-8 border border-transparent dark:border-[#00dce5]/20 shadow-xl"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-2.5 h-2.5 rounded-full bg-[#00dce5] shadow-[0_0_10px_#00dce5] animate-pulse" />
                  <span className="text-xs font-bold text-white uppercase tracking-widest">Oslo Core Online</span>
                </div>
                <Activity size={18} className="text-[#00dce5]" />
              </div>
              <p className="text-xs font-medium text-[#76849f] dark:text-[#b9c7e4] leading-relaxed">
                Sincronização de dados em tempo real com unidades cirúrgicas concluída às <strong>{new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</strong>.
              </p>
            </motion.div>

          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
