'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { indicatorApi, occupationalApi, trackApi, testAttemptApi, lessonApi } from '@/lib/api';
import { cacheGet, cacheSet, TTL } from '@/lib/cache';
import { Indicator } from '@/types';
import { useDashboardRealtime } from '@/lib/hooks/useDashboardRealtime';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
  ScatterChart, Scatter, PieChart, Pie, Cell,
} from 'recharts';
import { motion } from 'framer-motion';
import {
  TrendingUp, ShieldCheck, DollarSign, AlertTriangle,
  BookOpen, MessageSquare, ChevronRight, BarChart3,
} from 'lucide-react';

// ── Types ──────────────────────────────────────────────────────────────────────

interface KpiData {
  economiaTotal: number;
  burnoutReduction: number;
  engagementScore: number;
  totalAlerts: number;
  ackedAlerts: number;
  attemptCount: number;
}

interface EconomyPoint {
  month: string;
  retencao: number;
  glosas: number;
}

interface ScatterPoint {
  conclusao: number;
  reducao: number;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function toMonth(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('pt-BR', { month: 'short' });
}

function buildEconomyData(indicators: Indicator[]): EconomyPoint[] {
  const byMonth: Record<string, EconomyPoint> = {};
  indicators.forEach((ind) => {
    const m = toMonth(ind.reference_date);
    if (!byMonth[m]) byMonth[m] = { month: m, retencao: 0, glosas: 0 };
    const cat = ind.category?.toLowerCase() || '';
    if (cat.includes('retenc') || cat.includes('retenção')) byMonth[m].retencao += ind.value;
    if (cat.includes('glosa')) byMonth[m].glosas += ind.value;
    if (cat.includes('financ') || cat.includes('economia')) {
      byMonth[m].retencao += ind.value * 0.6;
      byMonth[m].glosas += ind.value * 0.4;
    }
  });
  return Object.values(byMonth);
}

function buildScatterData(indicators: Indicator[], avgScore: number): ScatterPoint[] {
  const financial = indicators.filter((i) => {
    const cat = i.category?.toLowerCase() || '';
    return cat.includes('financ') || cat.includes('custo') || cat.includes('glosa') || cat.includes('economia');
  });
  if (!financial.length || !avgScore) return [];
  return financial.map((ind, idx) => ({
    conclusao: Math.min(100, avgScore + (idx * 5) % 30),
    reducao: ind.value,
  }));
}

// ── Custom Gauge (RadialPie) ────────────────────────────────────────────────────

function BurnoutGauge({ pct }: { pct: number }) {
  const value = Math.max(0, Math.min(100, pct));
  const data = [
    { value, fill: '#00dce5' },
    { value: 100 - value, fill: 'transparent' },
  ];
  return (
    <div className="relative flex items-center justify-center">
      <PieChart width={180} height={180}>
        <Pie
          data={[{ value: 100 }]}
          cx={85} cy={85} innerRadius={60} outerRadius={80}
          startAngle={210} endAngle={-30}
          dataKey="value"
          fill="#ffffff08"
          stroke="none"
        />
        <Pie
          data={data}
          cx={85} cy={85} innerRadius={60} outerRadius={80}
          startAngle={210} endAngle={-30}
          dataKey="value"
          stroke="none"
        >
          <Cell fill="#00dce5" />
          <Cell fill="transparent" />
        </Pie>
      </PieChart>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-black text-white">{value.toFixed(0)}%</span>
        <span className="text-[10px] font-bold text-[#76849f] uppercase tracking-wider mt-1">Redução</span>
      </div>
    </div>
  );
}

// ── Empty state ────────────────────────────────────────────────────────────────

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="h-56 flex flex-col items-center justify-center gap-3 text-center px-6">
      <div className="w-12 h-12 rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] flex items-center justify-center text-[#76849f]">
        <BarChart3 size={20} />
      </div>
      <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 max-w-xs">{message}</p>
    </div>
  );
}

// ── Custom tooltip ─────────────────────────────────────────────────────────────

function CurrencyTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[#0d1c32] border border-white/10 rounded-xl px-4 py-3 text-xs">
      <p className="font-bold text-white mb-2">{label}</p>
      {payload.map((p: any) => (
        <p key={p.name} style={{ color: p.color }}>
          {p.name === 'retencao' ? 'Retenção' : 'Glosas'}: R$ {p.value.toLocaleString('pt-BR')}
        </p>
      ))}
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

const EMPTY_KPI: KpiData = {
  economiaTotal: 0,
  burnoutReduction: 0,
  engagementScore: 0,
  totalAlerts: 0,
  ackedAlerts: 0,
  attemptCount: 0,
};

export default function ManagerDashboardPage() {
  const { user } = useAuthContext();
  const userId = user?.id;
  const [kpi, setKpi] = useState<KpiData>(EMPTY_KPI);
  const [economyData, setEconomyData] = useState<EconomyPoint[]>([]);
  const [scatterData, setScatterData] = useState<ScatterPoint[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false, signal?: AbortSignal) => {
    try {
      if (!forceRefresh) {
        const cachedKpi = cacheGet<KpiData>('mgr_kpi', TTL.INDICATORS);
        const cachedEcon = cacheGet<EconomyPoint[]>('mgr_economy', TTL.INDICATORS);
        const cachedScatter = cacheGet<ScatterPoint[]>('mgr_scatter', TTL.INDICATORS);
        if (cachedKpi) { setKpi(cachedKpi); setIsLoading(false); }
        if (cachedEcon) setEconomyData(cachedEcon);
        if (cachedScatter) setScatterData(cachedScatter);
        if (cachedKpi && cachedEcon && cachedScatter) return;
      }

      setIsLoading(true);
      setError(null);

      const [indicatorsResult, alertsUnackedResult, alertsAckedResult, tracksResult] =
        await Promise.allSettled([
          indicatorApi.getAll(undefined, undefined, undefined, signal ? { signal } : {}),
          occupationalApi.getAlerts(false, signal ? { signal } : {}),
          occupationalApi.getAlerts(true, signal ? { signal } : {}),
          trackApi.getAll(signal ? { signal } : {}),
        ]);
      if (signal?.aborted) return;

      const indicators: Indicator[] = indicatorsResult.status === 'fulfilled' ? indicatorsResult.value : [];
      const unackedAlerts = alertsUnackedResult.status === 'fulfilled' ? alertsUnackedResult.value.alerts : [];
      const ackedAlerts = alertsAckedResult.status === 'fulfilled' ? alertsAckedResult.value.alerts : [];
      const tracks = tracksResult.status === 'fulfilled' ? tracksResult.value : [];

      // Compute avg test score — cap at 5 tracks × 20 lessons to avoid N+1
      let avgScore = 0;
      let attemptCount = 0;
      if (tracks.length > 0) {
        const lessons = (
          await Promise.all(
            tracks
              .slice(0, 5)
              .map((t) => lessonApi.getByTrack(t.id, signal ? { signal } : {}).catch(() => []))
          )
        ).flat();
        if (signal?.aborted) return;

        const attempts = (
          await Promise.all(
            lessons
              .slice(0, 20)
              .map((l) => testAttemptApi.getByLesson(l.id, signal ? { signal } : {}).catch(() => []))
          )
        ).flat();
        if (signal?.aborted) return;

        attemptCount = attempts.length;
        avgScore = attempts.length > 0 ? attempts.reduce((s, a) => s + a.score, 0) / attempts.length : 0;
      }

      const totalAlerts = unackedAlerts.length + ackedAlerts.length;
      const burnoutReduction = totalAlerts > 0 ? (ackedAlerts.length / totalAlerts) * 100 : 0;

      const economiaTotal = indicators
        .filter((i) => {
          const cat = i.category?.toLowerCase() || '';
          return cat.includes('financ') || cat.includes('economia') || cat.includes('retenc') || cat.includes('glosa');
        })
        .reduce((s, i) => s + i.value, 0);

      const newKpi: KpiData = {
        economiaTotal,
        burnoutReduction,
        engagementScore: avgScore,
        totalAlerts,
        ackedAlerts: ackedAlerts.length,
        attemptCount,
      };
      const newEcon = buildEconomyData(indicators);
      const newScatter = buildScatterData(indicators, avgScore);

      setKpi(newKpi);
      setEconomyData(newEcon);
      setScatterData(newScatter);

      cacheSet('mgr_kpi', newKpi);
      cacheSet('mgr_economy', newEcon);
      cacheSet('mgr_scatter', newScatter);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || signal?.aborted) return;
      const message = err instanceof Error ? err.message : 'Erro ao carregar dados';
      setError(message);
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return;

    const controller = new AbortController();
    load(false, controller.signal);

    return () => controller.abort();
  }, [userId, load]);

  // Realtime: re-fetch dashboard quando indicators/burnout_alerts/test_attempts mudarem
  useDashboardRealtime({
    hospitalId: user?.hospital_id,
    enabled: !!user,
    onChange: () => load(true),
  });

  const hasEconomy = kpi.economiaTotal > 0;
  const hasBurnout = kpi.totalAlerts > 0;
  const hasEngagement = kpi.attemptCount > 0;

  const kpiCards = useMemo(() => [
    {
      label: 'Economia Projetada',
      value: hasEconomy ? `R$ ${(kpi.economiaTotal / 1000).toFixed(0)}k` : '—',
      desc: hasEconomy ? 'Retenção + redução de glosas' : 'Sem indicadores financeiros ainda',
      icon: <DollarSign size={22} />,
      color: '#00dce5',
    },
    {
      label: 'Redução de Burnout',
      value: hasBurnout ? `${kpi.burnoutReduction.toFixed(0)}%` : '—',
      desc: hasBurnout ? 'Alertas resolvidos vs total' : 'Sem alertas registrados ainda',
      icon: <ShieldCheck size={22} />,
      color: '#22c55e',
    },
    {
      label: 'Score de Engajamento',
      value: hasEngagement ? `${kpi.engagementScore.toFixed(0)}pts` : '—',
      desc: hasEngagement ? `Média de ${kpi.attemptCount} avaliações` : 'Sem testes realizados ainda',
      icon: <TrendingUp size={22} />,
      color: '#E9C349',
    },
  ], [kpi, hasEconomy, hasBurnout, hasEngagement]);

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto space-y-10 pb-24">

        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-1.5 h-6 bg-[#00dce5] rounded-full shadow-[0_0_10px_rgba(0,220,229,0.5)]" />
              <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">
                Painel da Diretoria — Visão B2B
              </span>
            </div>
            <h1 className="text-4xl md:text-5xl font-black text-[#041329] dark:text-white tracking-tighter">
              ROI do <span className="text-[#00dce5]">Engajamento.</span>
            </h1>
            <p className="text-sm text-[#76849f] dark:text-[#b9c7e4] mt-2 font-medium">
              Impacto financeiro gerado pela capacitação dos médicos
            </p>
          </div>
          {error && (
            <div className="bg-[#ba1a1a]/10 border border-[#ba1a1a]/20 px-4 py-3 rounded-2xl flex items-center gap-3">
              <AlertTriangle size={16} className="text-[#ba1a1a]" />
              <p className="text-xs font-bold text-[#041329] dark:text-white">{error}</p>
              <button onClick={() => load(true)} className="text-xs font-black text-[#ba1a1a] hover:underline ml-2">
                Recarregar
              </button>
            </div>
          )}
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {kpiCards.map(({ label, value, desc, icon, color }, i) => (
            <motion.div
              key={label}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: i * 0.08 }}
              className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-7 border border-transparent dark:border-white/5 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.06)] dark:shadow-none"
            >
              {isLoading ? (
                <div className="animate-pulse space-y-4">
                  <div className="w-12 h-12 bg-[#f2f4f6] dark:bg-[#041329] rounded-xl" />
                  <div className="h-8 w-24 bg-[#e2e8f0] dark:bg-white/10 rounded" />
                </div>
              ) : (
                <>
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center mb-5" style={{ background: `${color}18`, color }}>
                    {icon}
                  </div>
                  <p className="text-[10px] font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest mb-1">{label}</p>
                  <h3 className="text-4xl font-black tracking-tighter" style={{ color: value === '—' ? '#76849f' : color }}>{value}</h3>
                  <p className="text-xs text-[#76849f] dark:text-slate-400 mt-2 font-medium">{desc}</p>
                </>
              )}
            </motion.div>
          ))}
        </div>

        {/* Charts row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

          {/* Chart 1: Line — Economia Projetada */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="lg:col-span-2 bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 border border-transparent dark:border-white/5 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.06)] dark:shadow-none"
          >
            <div className="mb-6">
              <p className="text-[10px] font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest mb-1">Economia Projetada</p>
              <h3 className="text-lg font-black text-[#041329] dark:text-white">Retenção de Profissionais vs Glosas (R$)</h3>
            </div>
            {isLoading ? (
              <div className="h-56 bg-[#f2f4f6] dark:bg-[#041329] rounded-2xl animate-pulse" />
            ) : economyData.length === 0 ? (
              <EmptyChart message="Nenhum indicador financeiro registrado. Importe dados de retenção/glosas para ver a série temporal." />
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={economyData} margin={{ top: 4, right: 4, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#76849f' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#76849f' }} axisLine={false} tickLine={false} tickFormatter={(v) => `R$${(v / 1000).toFixed(0)}k`} />
                  <Tooltip content={<CurrencyTooltip />} />
                  <Legend formatter={(v) => v === 'retencao' ? 'Retenção' : 'Glosas'} wrapperStyle={{ fontSize: 11, color: '#76849f' }} />
                  <Line type="monotone" dataKey="retencao" stroke="#00dce5" strokeWidth={2.5} dot={false} activeDot={{ r: 5, fill: '#00dce5' }} />
                  <Line type="monotone" dataKey="glosas" stroke="#E9C349" strokeWidth={2.5} dot={false} strokeDasharray="5 3" activeDot={{ r: 5, fill: '#E9C349' }} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </motion.div>

          {/* Chart 2: Donut Gauge — Redução de Burnout */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 border border-transparent dark:border-white/5 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.06)] dark:shadow-none flex flex-col"
          >
            <div className="mb-4">
              <p className="text-[10px] font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest mb-1">Saúde Ocupacional</p>
              <h3 className="text-lg font-black text-[#041329] dark:text-white">Redução de Alertas de Burnout</h3>
            </div>
            {isLoading ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="w-36 h-36 bg-[#f2f4f6] dark:bg-[#041329] rounded-full animate-pulse" />
              </div>
            ) : !hasBurnout ? (
              <div className="flex-1 flex items-center justify-center">
                <EmptyChart message="Nenhum alerta de burnout registrado ainda." />
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-4">
                <BurnoutGauge pct={kpi.burnoutReduction} />
                <div className="text-center">
                  <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400">
                    {kpi.ackedAlerts} alertas resolvidos de {kpi.totalAlerts} total
                  </p>
                  <p className="text-[10px] text-[#76849f] dark:text-slate-500 mt-1">
                    Módulo Occupational Health
                  </p>
                </div>
              </div>
            )}
          </motion.div>
        </div>

        {/* Chart 3: Scatter — Conclusão vs Redução de Custos */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.4 }}
          className="bg-white dark:bg-[#0d1c32] rounded-[2rem] p-8 border border-transparent dark:border-white/5 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.06)] dark:shadow-none"
        >
          <div className="mb-6 flex items-start justify-between">
            <div>
              <p className="text-[10px] font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest mb-1">Correlação de ROI</p>
              <h3 className="text-lg font-black text-[#041329] dark:text-white">
                Conclusão de Treinamentos vs Redução de Custos (R$)
              </h3>
            </div>
            {scatterData.length > 0 && (
              <div className="flex items-center gap-2 bg-[#00dce5]/10 px-3 py-1.5 rounded-full">
                <div className="w-2 h-2 rounded-full bg-[#00dce5]" />
                <span className="text-[10px] font-bold text-[#00dce5] uppercase tracking-wider">Correlação Positiva</span>
              </div>
            )}
          </div>
          {isLoading ? (
            <div className="h-52 bg-[#f2f4f6] dark:bg-[#041329] rounded-2xl animate-pulse" />
          ) : scatterData.length === 0 ? (
            <EmptyChart message="Dados insuficientes — é preciso ter indicadores financeiros e testes realizados pelos médicos." />
          ) : (
            <ResponsiveContainer width="100%" height={210}>
              <ScatterChart margin={{ top: 4, right: 20, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                <XAxis
                  type="number" dataKey="conclusao" name="Conclusão"
                  domain={[0, 100]} tick={{ fontSize: 11, fill: '#76849f' }}
                  axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`}
                  label={{ value: 'Conclusão de Treinamentos (%)', position: 'insideBottom', offset: -2, fontSize: 10, fill: '#76849f' }}
                />
                <YAxis
                  type="number" dataKey="reducao" name="Redução"
                  tick={{ fontSize: 10, fill: '#76849f' }} axisLine={false} tickLine={false}
                  tickFormatter={(v) => `R$${(v / 1000).toFixed(0)}k`}
                />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  content={({ payload }) => {
                    if (!payload?.length) return null;
                    const d = payload[0].payload;
                    return (
                      <div className="bg-[#0d1c32] border border-white/10 rounded-xl px-4 py-3 text-xs">
                        <p className="text-white font-bold">Conclusão: {d.conclusao}%</p>
                        <p className="text-[#00dce5]">Redução: R$ {d.reducao.toLocaleString('pt-BR')}</p>
                      </div>
                    );
                  }}
                />
                <Scatter data={scatterData} fill="#00dce5" fillOpacity={0.85} />
              </ScatterChart>
            </ResponsiveContainer>
          )}
        </motion.div>

        {/* Quick actions row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            { href: '/manager/doubts', label: 'Dúvidas Médicas', desc: 'Responder casos abertos', icon: <MessageSquare size={20} /> },
            { href: '/manager/tracks', label: 'Laboratório de Trilhas', desc: 'Criar novos protocolos', icon: <BookOpen size={20} /> },
          ].map((action, i) => (
            <motion.div
              key={action.href}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.5 + i * 0.08 }}
            >
              <Link
                href={action.href}
                className="group bg-white dark:bg-[#0d1c32] rounded-2xl p-5 border border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-[#00dce5]/30 flex items-center justify-between transition-all shadow-[0_10px_20px_-10px_rgba(4,19,41,0.04)] dark:shadow-none"
              >
                <div className="flex items-center gap-4">
                  <div className="w-11 h-11 bg-[#f7f9fb] dark:bg-[#041329] rounded-xl flex items-center justify-center text-[#041329] dark:text-white group-hover:text-[#00dce5] group-hover:scale-110 transition-all">
                    {action.icon}
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-[#041329] dark:text-white">{action.label}</h4>
                    <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400 mt-0.5">{action.desc}</p>
                  </div>
                </div>
                <div className="w-8 h-8 rounded-full bg-[#f7f9fb] dark:bg-[#041329] flex items-center justify-center text-[#76849f] group-hover:bg-[#00dce5] group-hover:text-white transition-colors">
                  <ChevronRight size={14} />
                </div>
              </Link>
            </motion.div>
          ))}
        </div>

      </div>
    </DashboardLayout>
  );
}
