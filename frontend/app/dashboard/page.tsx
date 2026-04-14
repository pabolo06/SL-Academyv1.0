'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAuth } from '@/lib/hooks/useAuth';
import { scheduleApi, lessonApi, testAttemptApi } from '@/lib/api';
import { ScheduleSlot, TestAttempt } from '@/types';
import { motion } from 'framer-motion';
import { User, Activity, Star, BookOpen, MessageSquare, Calendar, ChevronRight, Clock, MapPin } from 'lucide-react';

interface ProgressData {
  completed: number;
  total: number;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [progress, setProgress] = useState<ProgressData | null>(null);
  const [shifts, setShifts] = useState<ScheduleSlot[]>([]);
  const [shiftsLoading, setShiftsLoading] = useState(false);

  useEffect(() => {
    if (user?.role === 'doctor') {
      setShiftsLoading(true);
      scheduleApi
        .getMyShifts()
        .then(setShifts)
        .catch((err) => console.error('Erro ao carregar plantões:', err))
        .finally(() => setShiftsLoading(false));
    }
  }, [user?.role]);

  useEffect(() => {
    if (!user) return;
    const fetchProgress = async () => {
      try {
        const lessons = await lessonApi.getAll();
        const attemptResults = await Promise.all(
          lessons.map(l => testAttemptApi.getByLesson(l.id).catch(() => [] as TestAttempt[]))
        );
        const completed = attemptResults.filter(attempts =>
          attempts.some(a => a.type === 'post')
        ).length;
        setProgress({ completed, total: lessons.length });
      } catch {
        // silently fail
      }
    };
    fetchProgress();
  }, [user]);

  const pct = progress && progress.total > 0
    ? Math.round((progress.completed / progress.total) * 100)
    : null;

  return (
    <DashboardLayout>
      <div className="max-w-7xl mx-auto space-y-12 pb-24">

        {/* Welcome: Tactical Brand Panel */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative bg-white dark:bg-[#0d1c32] rounded-[3rem] overflow-hidden shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5"
        >
          {/* Abstract BG effect */}
          <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-gradient-to-bl from-[#00dce5]/10 to-transparent dark:from-[#00dce5]/5 rounded-bl-full pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-[300px] h-[300px] bg-gradient-to-tr from-[#E9C349]/10 to-transparent dark:from-[#E9C349]/5 rounded-tr-full pointer-events-none" />

          <div className="relative z-10 p-10 md:p-16 flex flex-col md:flex-row md:items-center justify-between gap-12">
            <div className="max-w-2xl">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
                <span className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Acesso Autenticado</span>
              </div>
              <h2 className="text-5xl md:text-6xl font-black text-[#041329] dark:text-white mb-6 tracking-tighter">
                Doutor, <span className="text-[#00dce5] leading-none block sm:inline">{user?.email?.split('@')[0]}</span>
              </h2>
              <p className="text-[#44474d] dark:text-slate-300 text-lg font-medium leading-relaxed">
                Bem-vindo à plataforma de suporte cirúrgico <span className="font-bold text-[#041329] dark:text-white">{user?.hospital_name || 'Oslo Infrastructure'}</span>.<br /> Todas as suas diretrizes globais foram sincronizadas.
              </p>
            </div>

            <div className="flex gap-4">
              <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl p-6 min-w-[140px] border border-transparent dark:border-white/5 shadow-sm">
                <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest mb-2">Conclusão</p>
                <div className="flex items-end gap-1">
                  <p className="text-4xl font-black text-[#041329] dark:text-white leading-none">{pct || 0}</p>
                  <span className="text-[#00dce5] font-bold text-xl leading-none">%</span>
                </div>
              </div>
              <div className="bg-[#041329] dark:bg-[#00dce5]/10 rounded-3xl p-6 min-w-[140px] shadow-sm dark:border dark:border-[#00dce5]/20">
                <p className="text-[10px] font-black text-white/50 dark:text-[#00dce5]/70 uppercase tracking-widest mb-2">Status RMS</p>
                <p className="text-xl font-black text-[#E9C349] dark:text-[#00dce5] leading-tight">Standby <br />On-call</p>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Tactical Grid: Core Analytics */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">

          {/* Profile Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 group hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all"
          >
            <div className="flex items-center justify-between mb-8">
              <div className="w-14 h-14 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
                <User size={24} strokeWidth={2.5} className="text-[#041329] dark:text-white" />
              </div>
            </div>
            <p className="text-[11px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest mb-2">Identidade Médica</p>
            <h3 className="text-lg font-black text-[#041329] dark:text-white truncate mb-1">{user?.email}</h3>
            <p className="text-xs font-bold text-[#E9C349] uppercase tracking-wider">{user?.role === 'manager' ? 'Supervisão' : 'Corpo Clínico'}</p>
          </motion.div>

          {/* Hospital Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 group hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all"
          >
            <div className="flex items-center justify-between mb-8">
              <div className="w-14 h-14 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
                <MapPin size={24} strokeWidth={2.5} className="text-[#041329] dark:text-white" />
              </div>
              <div className="bg-[#00dce5]/10 text-[#00dce5] px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#00dce5] animate-pulse" /> Live
              </div>
            </div>
            <p className="text-[11px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest mb-2">Centro Hospitalar</p>
            <h3 className="text-lg font-black text-[#041329] dark:text-white truncate mb-1">{user?.hospital_name || 'Global HQ'}</h3>
            <p className="text-xs font-bold text-[#00dce5] uppercase tracking-wider">Secure Node T4</p>
          </motion.div>

          {/* Progress Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="bg-[#041329] rounded-[2rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.2)] dark:shadow-none border border-[#041329] dark:border-white/10 group relative overflow-hidden"
          >
            <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-bl-full pointer-events-none" />
            <div className="flex items-center justify-between mb-8 relative z-10">
              <div className="w-14 h-14 bg-white/10 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform backdrop-blur-sm">
                <Star size={24} strokeWidth={2.5} className="text-[#E9C349]" />
              </div>
            </div>
            <p className="text-[11px] font-black text-[#b9c7e4] uppercase tracking-widest mb-4 relative z-10">Conhecimento Clínico</p>

            {pct !== null ? (
              <div className="space-y-4 relative z-10">
                <div className="flex items-end justify-between">
                  <h3 className="text-3xl font-black text-white tracking-tighter leading-none">{progress?.completed}<span className="text-[#76849f] text-xl">/{progress?.total}</span></h3>
                  <span className="text-[10px] font-bold text-[#E9C349] uppercase">Módulos</span>
                </div>
                <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#E9C349] transition-all duration-1000 ease-out rounded-full"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden relative z-10 mt-6">
                <div className="h-full w-1/3 bg-white/20 animate-pulse rounded-full" />
              </div>
            )}
          </motion.div>
        </div>

        {/* Section: Dual Columns */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">

          <div className="space-y-6">
            <h3 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-[0.2em] ml-2">Protocolos de Estudo</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Link href="/tracks" className="group bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 transition-all flex flex-col justify-between h-56">
                <div className="w-12 h-12 bg-[#f7f9fb] dark:bg-[#041329] rounded-xl flex items-center justify-center group-hover:scale-110 transition-transform">
                  <BookOpen size={20} strokeWidth={2.5} className="text-[#041329] dark:text-[#00dce5]" />
                </div>
                <div>
                  <h4 className="text-lg font-black text-[#041329] dark:text-white mb-2">Trilhas Clínicas</h4>
                  <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400">Ver todas as diretrizes disponíveis</p>
                </div>
              </Link>

              <Link href="/doubts" className="group bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 shadow-[0_10px_20px_-10px_rgba(4,19,41,0.02)] border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#E9C349]/30 transition-all flex flex-col justify-between h-56">
                <div className="w-12 h-12 bg-[#f7f9fb] dark:bg-[#041329] rounded-xl flex items-center justify-center group-hover:scale-110 transition-transform">
                  <MessageSquare size={20} strokeWidth={2.5} className="text-[#041329] dark:text-[#E9C349]" />
                </div>
                <div>
                  <h4 className="text-lg font-black text-[#041329] dark:text-white mb-2">Casos & Dúvidas</h4>
                  <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400">Canal direto com coordenação</p>
                </div>
              </Link>
            </div>
          </div>

          <div className="space-y-6">
            <h3 className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-[0.2em] ml-2">Radar de Plantão</h3>

            <div className="bg-white dark:bg-[#0d1c32] rounded-[2.5rem] p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 min-h-[224px] flex flex-col">
              {user?.role === 'doctor' ? (
                <div className="flex-1">
                  {shiftsLoading ? (
                    <div className="animate-pulse space-y-4">
                      <div className="h-12 bg-[#f2f4f6] dark:bg-[#041329] rounded-xl" />
                      <div className="h-12 bg-[#f2f4f6] dark:bg-[#041329] rounded-xl" />
                    </div>
                  ) : shifts.length > 0 ? (
                    <div className="space-y-3">
                      {shifts.slice(0, 3).map((shift) => (
                        <div key={shift.id} className="flex items-center justify-between p-4 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl group hover:bg-[#00dce5]/5 dark:hover:bg-[#00dce5]/10 transition-colors">
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-white dark:bg-[#0d1c32] rounded-xl flex items-center justify-center shadow-sm">
                              <Calendar size={18} className="text-[#041329] dark:text-white" />
                            </div>
                            <div>
                              <p className="text-sm font-black text-[#041329] dark:text-white capitalize">{new Date(shift.slot_date).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })}</p>
                              <p className="text-[10px] font-bold text-[#E9C349] uppercase tracking-wider">{shift.shift}</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center">
                      <div className="w-16 h-16 bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl flex items-center justify-center mb-4">
                        <Clock size={24} className="text-[#76849f] dark:text-slate-500" />
                      </div>
                      <p className="text-sm font-black text-[#041329] dark:text-white mb-1">Nenhum plantão próximo</p>
                      <p className="text-xs text-[#76849f] dark:text-slate-400">Sua escala atual está livre.</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center opacity-50">
                  <div className="w-16 h-16 bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl flex items-center justify-center mb-4">
                    <Clock size={24} className="text-[#041329] dark:text-slate-400" />
                  </div>
                  <p className="text-sm font-black text-[#041329] dark:text-white mb-1">Acesso Restrito</p>
                  <p className="text-xs text-[#76849f] dark:text-slate-400">Disponível apenas no perfil médico.</p>
                </div>
              )}
            </div>
          </div>

        </div>
      </div>
    </DashboardLayout>
  );
}
