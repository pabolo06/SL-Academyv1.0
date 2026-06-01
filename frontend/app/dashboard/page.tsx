'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAuth } from '@/lib/hooks/useAuth';
import { scheduleApi, lessonApi, testAttemptApi, trackApi } from '@/lib/api';
import { ScheduleSlot, TestAttempt } from '@/types';
import { motion, AnimatePresence } from 'framer-motion';
import {
  User, Activity, Star, BookOpen, MessageSquare, Calendar,
  ChevronRight, Clock, MapPin, Award, Zap, Lock, Shield,
  CheckCircle, TrendingUp,
} from 'lucide-react';
import { DossieCard } from '@/components/DossieCard';

// ── Constants ──────────────────────────────────────────────────────────────────

const PRIORITY_THRESHOLD = 70;    // mirrors settings.scoring_pass_threshold
const COMPLETION_THRESHOLD = 100; // mirrors backend check_elite_status limiar

// ── Badge definitions (milestone-based, no dependency on track names) ─────────

const BADGE_RULES: { id: string; label: string; desc: string; icon: JSX.Element; color: string; test: (s: Stats) => boolean }[] = [
  {
    id: 'first_step',
    label: 'Primeiro Passo',
    desc: 'Completou o 1º módulo',
    icon: <BookOpen size={14} />,
    color: '#00dce5',
    test: (s) => s.completed >= 1,
  },
  {
    id: 'specialist',
    label: 'Especialista',
    desc: '5+ módulos concluídos',
    icon: <Star size={14} />,
    color: '#E9C349',
    test: (s) => s.completed >= 5,
  },
  {
    id: 'advanced',
    label: 'Avançado',
    desc: '10+ módulos concluídos',
    icon: <Award size={14} />,
    color: '#a855f7',
    test: (s) => s.completed >= 10,
  },
  {
    id: 'high_performance',
    label: 'Alta Performance',
    desc: 'Score médio acima de 85',
    icon: <TrendingUp size={14} />,
    color: '#22c55e',
    test: (s) => s.avgScore >= 85,
  },
  {
    id: 'master',
    label: 'Mestre Clínico',
    desc: '100% de conclusão',
    icon: <Shield size={14} />,
    color: '#f97316',
    test: (s) => s.pct === 100,
  },
];

// ── Types ──────────────────────────────────────────────────────────────────────

interface Stats {
  completed: number;
  total: number;
  pct: number;
  avgScore: number;
  hasPriority: boolean;
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function ScoreRing({ score }: { score: number }) {
  const r = 40;
  const circ = 2 * Math.PI * r;
  const offset = circ - (score / 100) * circ;
  const color = score >= 85 ? '#22c55e' : score >= PRIORITY_THRESHOLD ? '#00dce5' : '#E9C349';

  return (
    <div className="relative w-24 h-24 flex items-center justify-center">
      <svg width="96" height="96" className="-rotate-90">
        <circle cx="48" cy="48" r={r} stroke="#ffffff12" strokeWidth="8" fill="none" />
        <circle
          cx="48" cy="48" r={r}
          stroke={color} strokeWidth="8" fill="none"
          strokeDasharray={circ} strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 1s ease-out' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-black text-white leading-none">{score.toFixed(0)}</span>
        <span className="text-[9px] font-bold text-[#76849f] uppercase mt-0.5">Score</span>
      </div>
    </div>
  );
}

function PriorityBanner({ hasPriority }: { hasPriority: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, delay: 0.5 }}
      className={`relative overflow-hidden rounded-2xl p-5 border flex items-center gap-5 ${
        hasPriority
          ? 'bg-[#00dce5]/10 border-[#00dce5]/30'
          : 'bg-white/5 border-white/10'
      }`}
    >
      {hasPriority && (
        <div className="absolute inset-0 bg-gradient-to-r from-[#00dce5]/5 to-transparent pointer-events-none" />
      )}
      <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${
        hasPriority ? 'bg-[#00dce5]/20' : 'bg-white/10'
      }`}>
        {hasPriority
          ? <Zap size={22} className="text-[#00dce5]" />
          : <Lock size={22} className="text-[#76849f]" />
        }
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className={`text-[10px] font-black uppercase tracking-widest ${hasPriority ? 'text-[#00dce5]' : 'text-[#76849f]'}`}>
            Impacto na Escala
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
            hasPriority
              ? 'bg-[#00dce5]/20 text-[#00dce5]'
              : 'bg-white/10 text-[#76849f]'
          }`}>
            {hasPriority ? 'ATIVADO' : 'BLOQUEADO'}
          </span>
        </div>
        <p className="text-xs font-semibold text-[#b9c7e4] leading-relaxed">
          {hasPriority
            ? 'Você possui prioridade de escolha de plantões. Suas trocas de turno são auto-aprovadas.'
            : `Complete ${COMPLETION_THRESHOLD}% dos treinamentos E supere nota ${PRIORITY_THRESHOLD} para ativar a prioridade de escala.`
          }
        </p>
      </div>
      {hasPriority && (
        <div className="flex-shrink-0">
          <CheckCircle size={20} className="text-[#00dce5]" />
        </div>
      )}
    </motion.div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [shifts, setShifts] = useState<ScheduleSlot[]>([]);
  const [shiftsLoading, setShiftsLoading] = useState(false);

  // Fetch plantões
  useEffect(() => {
    if (user?.role !== 'doctor') {
      setShifts([]);
      setShiftsLoading(false);
      return;
    }

    const controller = new AbortController();
    let isActive = true;

    setShiftsLoading(true);
    scheduleApi
      .getMyShifts({ signal: controller.signal })
      .then((data) => {
        if (isActive) setShifts(data);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          console.error('Erro ao carregar plantões:', err);
        }
      })
      .finally(() => {
        if (isActive) setShiftsLoading(false);
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [user?.id, user?.role]);

  // Fetch stats for Dossiê
  useEffect(() => {
    if (!user) {
      setStats(null);
      return;
    }

    const controller = new AbortController();
    let isActive = true;

    const fetchStats = async () => {
      try {
        const lessons = await lessonApi.getAll({ signal: controller.signal });
        if (!isActive || controller.signal.aborted) return;

        const attemptResults = await Promise.all(
          lessons.map((l) =>
            testAttemptApi.getByLesson(l.id, { signal: controller.signal }).catch(() => [] as TestAttempt[])
          )
        );
        if (!isActive || controller.signal.aborted) return;

        const allAttempts = attemptResults.flat();
        const postTests = allAttempts.filter((a) => a.type === 'post');
        const completed = attemptResults.filter((attempts) =>
          attempts.some((a) => a.type === 'post')
        ).length;

        const avgScore =
          postTests.length > 0
            ? postTests.reduce((s, a) => s + a.score, 0) / postTests.length
            : 0;

        const pct = lessons.length > 0 ? Math.round((completed / lessons.length) * 100) : 0;
        const hasPriority = pct >= COMPLETION_THRESHOLD && avgScore >= PRIORITY_THRESHOLD;

        setStats({ completed, total: lessons.length, pct, avgScore, hasPriority });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        // silently fail — dashboard degrades gracefully
      }
    };
    fetchStats();

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [user]);

  const earnedBadges = useMemo(
    () => (stats ? BADGE_RULES.filter((b) => b.test(stats)) : []),
    [stats]
  );

  return (
    <DashboardLayout>
      <div className="max-w-7xl mx-auto space-y-10 pb-24">
        {/* S5.4 — Elite Performance Dossier */}
        <DossieCard />

        {/* RF-05 — CTA Continuar Trilha */}
        <div className="flex">
          <Link
            href="/tracks"
            className="bg-[#00dce5] text-[#041329] font-black text-sm uppercase tracking-widest rounded-xl px-8 py-3 hover:bg-[#0cc2c9] transition inline-flex items-center gap-2 w-full justify-center md:w-auto"
          >
            CONTINUAR TRILHA
            <ChevronRight size={16} />
          </Link>
        </div>

        {/* Welcome Panel */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative bg-white dark:bg-[#0d1c32] rounded-[3rem] overflow-hidden shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5"
        >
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
                Bem-vindo à plataforma de suporte cirúrgico{' '}
                <span className="font-bold text-[#041329] dark:text-white">{user?.hospital_name || 'Oslo Infrastructure'}</span>.<br />
                Todas as suas diretrizes globais foram sincronizadas.
              </p>
            </div>
            <div className="flex gap-4">
              <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-3xl p-6 min-w-[140px] border border-transparent dark:border-white/5 shadow-sm">
                <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest mb-2">Conclusão</p>
                <div className="flex items-end gap-1">
                  <p className="text-4xl font-black text-[#041329] dark:text-white leading-none">{stats?.pct ?? 0}</p>
                  <span className="text-[#00dce5] font-bold text-xl leading-none">%</span>
                </div>
              </div>
              <div className="bg-[#041329] dark:bg-[#00dce5]/10 rounded-3xl p-6 min-w-[140px] shadow-sm dark:border dark:border-[#00dce5]/20">
                <p className="text-[10px] font-black text-white/50 dark:text-[#00dce5]/70 uppercase tracking-widest mb-2">Status RMS</p>
                <p className="text-xl font-black text-[#E9C349] dark:text-[#00dce5] leading-tight">Standby<br />On-call</p>
              </div>
            </div>
          </div>
        </motion.div>

        {/* ── Dossiê do Profissional ─────────────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="bg-[#041329] dark:bg-[#0a1628] rounded-[2.5rem] p-8 md:p-10 border border-white/5 shadow-[0_30px_60px_-20px_rgba(4,19,41,0.3)] dark:shadow-none relative overflow-hidden"
        >
          {/* Decorative glow */}
          <div className="absolute top-0 right-0 w-80 h-80 bg-[#00dce5]/5 rounded-full blur-3xl pointer-events-none" />

          <div className="relative z-10 flex flex-col gap-8">
            {/* Header */}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black text-[#00dce5]/70 uppercase tracking-widest mb-1">Perfil de Competência</p>
                <h2 className="text-2xl font-black text-white tracking-tight">Dossiê do Profissional</h2>
              </div>
              <div className="w-10 h-10 rounded-xl bg-[#00dce5]/10 flex items-center justify-center">
                <User size={18} className="text-[#00dce5]" />
              </div>
            </div>

            {/* Score + Badges row */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-8">
              {/* Score ring */}
              <div className="flex flex-col items-center gap-2 flex-shrink-0">
                {stats ? (
                  <ScoreRing score={stats.avgScore} />
                ) : (
                  <div className="w-24 h-24 rounded-full bg-white/5 animate-pulse" />
                )}
                <span className="text-[10px] font-black text-[#76849f] uppercase tracking-wider">
                  Competência Clínica
                </span>
              </div>

              {/* Vertical divider */}
              <div className="hidden sm:block w-px h-28 bg-white/10 flex-shrink-0" />

              {/* Badges */}
              <div className="flex-1">
                <p className="text-[10px] font-black text-[#76849f] uppercase tracking-widest mb-3">
                  Selos de Especialidade
                </p>
                {earnedBadges.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    <AnimatePresence>
                      {earnedBadges.map((badge, i) => (
                        <motion.div
                          key={badge.id}
                          initial={{ opacity: 0, scale: 0.8 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ delay: 0.3 + i * 0.06 }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-black border"
                          style={{
                            color: badge.color,
                            borderColor: `${badge.color}40`,
                            background: `${badge.color}12`,
                          }}
                          title={badge.desc}
                        >
                          {badge.icon}
                          {badge.label}
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                ) : stats ? (
                  <p className="text-xs font-semibold text-[#76849f] leading-relaxed">
                    Nenhum selo conquistado ainda. Complete módulos para desbloquear.
                  </p>
                ) : (
                  <div className="flex gap-2">
                    {[80, 60, 100].map((w, i) => (
                      <div key={i} className={`h-7 w-${w} bg-white/5 rounded-full animate-pulse`} style={{ width: w }} />
                    ))}
                  </div>
                )}
                {stats && (
                  <p className="text-[10px] text-[#76849f] mt-3">
                    {stats.completed}/{stats.total} módulos concluídos · {earnedBadges.length}/{BADGE_RULES.length} selos
                  </p>
                )}
              </div>
            </div>

            {/* Priority Banner */}
            {stats ? (
              <PriorityBanner hasPriority={stats.hasPriority} />
            ) : (
              <div className="h-20 bg-white/5 rounded-2xl animate-pulse" />
            )}
          </div>
        </motion.div>

        {/* Tactical Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Profile Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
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
            transition={{ delay: 0.25 }}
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
            {stats ? (
              <div className="space-y-4 relative z-10">
                <div className="flex items-end justify-between">
                  <h3 className="text-3xl font-black text-white tracking-tighter leading-none">
                    {stats.completed}<span className="text-[#76849f] text-xl">/{stats.total}</span>
                  </h3>
                  <span className="text-[10px] font-bold text-[#E9C349] uppercase">Módulos</span>
                </div>
                <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#E9C349] transition-all duration-1000 ease-out rounded-full"
                    style={{ width: `${stats.pct}%` }}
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

        {/* Study + Shifts */}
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
                              <p className="text-sm font-black text-[#041329] dark:text-white capitalize">
                                {new Date(shift.slot_date).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })}
                              </p>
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
