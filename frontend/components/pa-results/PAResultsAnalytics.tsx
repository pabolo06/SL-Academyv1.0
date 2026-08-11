'use client';

import { AlertTriangle, CheckCircle2, Clock3, LineChart as LineChartIcon } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  PAAnalysis,
  PAAnalysisMonthly,
  PAAnalysisRate,
  PAAnalysisRates,
  PACountersNullable,
} from '@/types';

type CounterKey = keyof PACountersNullable;

const counterFields: Array<{ key: CounterKey; label: string; shortLabel: string; color: string }> = [
  { key: 'paVisits', label: 'Atendimentos PA', shortLabel: 'Atendimentos', color: '#0891b2' },
  { key: 'paOriginatedAdmissions', label: 'Internações originadas no PA', shortLabel: 'Internações PA', color: '#d97706' },
  { key: 'wardOriginatedRequests', label: 'Solicitações de enfermaria', shortLabel: 'Solicitações enfermaria', color: '#059669' },
  { key: 'wardDenials', label: 'Glosas de enfermaria', shortLabel: 'Glosas enfermaria', color: '#dc2626' },
  { key: 'icuOriginatedRequests', label: 'Solicitações de UTI', shortLabel: 'Solicitações UTI', color: '#7c3aed' },
  { key: 'icuAsWardCases', label: 'UTI autorizada como enfermaria', shortLabel: 'UTI como enfermaria', color: '#2563eb' },
];

const rateFields: Array<{ key: keyof PAAnalysisRates; label: string; color: string }> = [
  { key: 'paConversion', label: 'Conversão PA', color: '#0891b2' },
  { key: 'wardDenial', label: 'Glosa de enfermaria', color: '#dc2626' },
  { key: 'icuReclassification', label: 'Reclassificação UTI', color: '#7c3aed' },
];

export function T0StatusPanel({ analysis }: { analysis: PAAnalysis }) {
  const { t0 } = analysis;
  const fixed = t0.status === 'fixed';
  const t0Month = analysis.monthly.find((month) => month.availability === 'excluded')?.competenceMonth ?? null;
  const windowLabel = fixed
    ? `${analysis.comparison.before.months.length} competências antes · mês do T0 excluído · ${analysis.comparison.after.months.length} competências depois`
    : 'A janela relativa será definida quando o T0 for fixado.';

  return (
    <section className="border border-slate-200 bg-[#041329] p-5 text-white dark:border-white/10" aria-labelledby="t0-status-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-cyan-300">Baseline temporal</p>
          <h2 id="t0-status-title" className="mt-2 text-2xl font-black">{fixed ? 'T0 fixo' : 'T0 pendente'}</h2>
          <p className="mt-1 max-w-2xl text-sm font-semibold text-slate-300">
            {fixed ? 'Snapshot escalar preservado para esta combinação de trilha e setor.' : pendingReason(t0.pendingReason)}
          </p>
        </div>
        <div className="flex items-center gap-2 border border-white/15 px-3 py-2 text-xs font-black">
          <Clock3 size={15} aria-hidden="true" />
          {formatRate(t0.adherenceState === 'available' ? t0.adherencePercentage : null)}
        </div>
      </div>

      <dl className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <T0Datum label="Elegíveis" value={formatCount(t0.eligibleCount)} />
        <T0Datum label="Conclusões integrais" value={formatCount(t0.completedCount)} />
        <T0Datum label="Data efetiva" value={t0.effectiveAt ? formatDateTime(t0.effectiveAt) : 'Ainda não fixado'} />
        <T0Datum label="Snapshot fixado" value={t0.fixedAt ? formatDateTime(t0.fixedAt) : 'Ainda não fixado'} />
      </dl>

      <div className="mt-5 grid gap-3 border-t border-white/10 pt-4 text-xs sm:grid-cols-2">
        <div>
          <p className="font-black uppercase tracking-wider text-slate-400">Adesão observada</p>
          <p className="mt-1 font-bold text-slate-100">{formatRate(t0.adherenceState === 'available' ? t0.adherencePercentage : null)}</p>
        </div>
        <div>
          <p className="font-black uppercase tracking-wider text-slate-400">Janela relativa</p>
          <p className="mt-1 font-bold text-slate-100">{windowLabel}</p>
        </div>
      </div>

      {fixed && t0Month && (
        <p className="mt-4 text-xs font-semibold text-cyan-100">Competência do evento: {formatMonth(t0Month)}. Ela não é classificada como antes ou depois.</p>
      )}
      {!fixed && t0.pendingReason === 'completion_below_threshold' && (
        <p className="mt-4 border border-amber-300/30 bg-amber-300/10 p-3 text-xs font-bold text-amber-100">Comparação bloqueada enquanto o T0 estiver pendente.</p>
      )}
    </section>
  );
}

function T0Datum({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">{label}</dt><dd className="mt-1 text-lg font-black">{value}</dd></div>;
}

export function MetricSummary({ analysis }: { analysis: PAAnalysis }) {
  const isAvailable = analysis.comparison.state === 'available';
  const period = isAvailable ? analysis.comparison.after.consolidated : null;

  return (
    <section aria-labelledby="metric-summary-title">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="metric-summary-title" className="text-lg font-black text-slate-950 dark:text-white">Métricas observadas</h2>
          <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">Contadores e taxas apresentados exatamente como retornados pela análise.</p>
        </div>
        <span className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">{isAvailable ? 'Depois do T0' : 'Consolidação indisponível'}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {counterFields.map(({ key, label }) => <MetricCard key={key} label={label} value={period ? period[key] : null} />)}
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {rateFields.map(({ key, label }) => <RateMetric key={key} label={label} rate={period?.rates[key] ?? null} />)}
      </div>
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: number | null }) {
  return <div className="border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#0d1c32]"><p className="text-xs font-bold text-slate-500 dark:text-slate-400">{label}</p><p className="mt-2 text-2xl font-black text-slate-950 dark:text-white">{formatNullableCount(value)}</p></div>;
}

function RateMetric({ label, rate }: { label: string; rate: PAAnalysisRate | null }) {
  const available = rate?.state === 'available';
  return (
    <div className="border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#0d1c32]">
      <p className="text-xs font-bold text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-2 text-xl font-black text-slate-950 dark:text-white">{available ? formatRate(rate.percentage) : 'Não aplicável'}</p>
      <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{rate ? `${formatCount(rate.numerator)} de ${formatCount(rate.denominator)}` : 'Sem consolidação disponível'}</p>
    </div>
  );
}

export function ComparisonStatus({ analysis }: { analysis: PAAnalysis }) {
  const { comparison } = analysis;
  if (comparison.state !== 'available') {
    const body = comparison.state === 't0_pending'
      ? 'A comparação observada ficará disponível após a fixação do T0.'
      : comparison.state === 'window_incomplete'
        ? `A janela ainda tem competências pendentes: ${analysis.pendingCompetences.map(formatMonth).join(', ') || 'nenhuma informada'}.`
        : 'O contexto está inativo; os dados permanecem disponíveis para consulta, sem comparação ativa.';
    return <StatusBanner tone="amber" title={comparisonLabel(comparison.state)} body={body} />;
  }

  const differences = comparison.percentagePointDifferences;
  return (
    <section className="border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/20 dark:text-emerald-100" aria-labelledby="comparison-title">
      <div className="flex items-start gap-3">
        <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="comparison-title" className="text-sm font-black">Comparação observada</h2>
          <p className="mt-1 text-sm font-semibold opacity-80">Diferenças calculadas pela API entre os períodos completos, sem inferência causal.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {counterFields.map(({ key, label }) => <div key={key} className="border border-emerald-900/10 bg-white/60 p-3 dark:border-white/10 dark:bg-white/5"><p className="text-xs font-bold opacity-75">{label}</p><p className="mt-1 text-lg font-black">{formatDifferenceCount(comparison.absoluteDifferences?.[key] ?? null)}</p></div>)}
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            {rateFields.map(({ key, label }) => <div key={key} className="border border-emerald-900/10 bg-white/60 p-3 dark:border-white/10 dark:bg-white/5"><p className="text-xs font-bold opacity-75">{label}</p><p className="mt-1 text-lg font-black">{formatDifference(differences?.[key] ?? null)} <span className="text-xs font-bold">p.p.</span></p></div>)}
          </div>
        </div>
      </div>
    </section>
  );
}

function StatusBanner({ tone, title, body }: { tone: 'green' | 'amber'; title: string; body: string }) {
  const classes = tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/20 dark:text-emerald-100' : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100';
  return <section className={`flex items-start gap-3 border p-4 ${classes}`} role="status"><AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" /><div><h2 className="text-sm font-black">{title}</h2><p className="mt-1 text-sm font-semibold opacity-80">{body}</p></div></section>;
}

export function AnalyticalTable({ analysis }: { analysis: PAAnalysis }) {
  return (
    <section className="border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0d1c32]" aria-labelledby="analytical-table-title">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-5 dark:border-white/10">
        <div><h2 id="analytical-table-title" className="text-lg font-black text-slate-950 dark:text-white">Tabela analítica mensal</h2><p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">A tabela é a fonte precisa do painel; lacunas e anulações não viram zero.</p></div>
        <span className="text-xs font-black text-slate-500 dark:text-slate-400">{analysis.monthly.length} competências</span>
      </div>
      <div className="overflow-x-auto" data-testid="analytical-table-scroll">
        <table className="min-w-[1480px] w-full text-left text-xs" data-testid="analytical-table">
          <caption className="sr-only">Competências mensais, seis contadores e três taxas do contexto selecionado</caption>
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-[#041329] dark:text-slate-400">
            <tr><th className="sticky left-0 z-10 bg-slate-50 px-4 py-3 dark:bg-[#041329]">Competência</th><th className="px-4 py-3">Disponibilidade</th>{counterFields.map(({ key, label }) => <th key={key} className="px-4 py-3">{label}</th>)}{rateFields.map(({ key, label }) => <th key={key} className="px-4 py-3">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {analysis.monthly.map((month) => <AnalyticalRow key={month.competenceMonth} month={month} />)}
          </tbody>
        </table>
      </div>
      {analysis.monthly.length === 0 && <p className="p-8 text-center text-sm font-semibold text-slate-500">Nenhuma competência disponível para esta janela.</p>}
      {(analysis.pendingCompetences.length > 0 || analysis.voidCompetences.length > 0) && <div className="grid gap-2 border-t border-slate-200 p-4 text-xs font-semibold text-slate-600 dark:border-white/10 dark:text-slate-300 sm:grid-cols-2"><p><span className="font-black">Pendentes:</span> {analysis.pendingCompetences.map(formatMonth).join(', ') || 'nenhuma'}</p><p><span className="font-black">Anuladas:</span> {analysis.voidCompetences.map(formatMonth).join(', ') || 'nenhuma'}</p></div>}
    </section>
  );
}

function AnalyticalRow({ month }: { month: PAAnalysisMonthly }) {
  return <tr><td className="sticky left-0 z-10 whitespace-nowrap bg-white px-4 py-3 font-black text-slate-900 dark:bg-[#0d1c32] dark:text-white">{formatMonth(month.competenceMonth)}</td><td className="px-4 py-3 font-bold">{availabilityLabel(month.availability)}</td>{counterFields.map(({ key }) => <td key={key} className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">{formatNullableCount(month[key])}</td>)}{rateFields.map(({ key }) => <td key={key} className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">{formatRateValue(month.rates[key])}</td>)}</tr>;
}

export function VolumeChart({ analysis }: { analysis: PAAnalysis }) {
  return (
    <section className="min-w-0 border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]" aria-labelledby="volume-chart-title" data-testid="volume-chart">
      <ChartHeader id="volume-chart-title" title="Volume mensal" description="Seis séries de contagem por competência, com lacunas preservadas." />
      <div className="mt-4 h-[280px] min-w-0" data-testid="volume-chart-canvas">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={analysis.monthly} margin={{ top: 12, right: 8, left: -18, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
            <XAxis dataKey="competenceMonth" tickFormatter={formatMonthTick} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={42} />
            <Tooltip labelFormatter={(value) => formatMonth(String(value))} />
            <Legend wrapperStyle={{ fontSize: 11, paddingTop: 12 }} />
            {counterFields.map(({ key, shortLabel, color }) => <Line key={key} type="monotone" dataKey={key} name={shortLabel} stroke={color} strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls={false} />)}
            <T0ReferenceLine analysis={analysis} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export function RateCharts({ analysis }: { analysis: PAAnalysis }) {
  return (
    <section className="min-w-0" aria-labelledby="rate-charts-title" data-testid="rate-charts">
      <div className="mb-3"><h2 id="rate-charts-title" className="text-lg font-black text-slate-950 dark:text-white">Taxas por competência</h2><p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">Cada taxa mantém seu próprio eixo percentual e não interpola valores ausentes.</p></div>
      <div className="grid min-w-0 gap-3 lg:grid-cols-3">
        {rateFields.map(({ key, label, color }) => <RateChart key={key} analysis={analysis} rateKey={key} label={label} color={color} />)}
      </div>
    </section>
  );
}

function RateChart({ analysis, rateKey, label, color }: { analysis: PAAnalysis; rateKey: keyof PAAnalysisRates; label: string; color: string }) {
  const data = analysis.monthly.map((month) => ({ competenceMonth: month.competenceMonth, percentage: month.rates[rateKey].state === 'available' ? month.rates[rateKey].percentage : null }));
  return (
    <div className="min-w-0 border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#0d1c32]" data-testid={`rate-chart-${rateKey}`}>
      <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0" style={{ backgroundColor: color }} aria-hidden="true" /><h3 className="truncate text-sm font-black text-slate-950 dark:text-white">{label}</h3></div>
      <div className="mt-3 h-[220px] min-w-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={data} margin={{ top: 12, right: 8, left: -18, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
            <XAxis dataKey="competenceMonth" tickFormatter={formatMonthTick} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
            <YAxis domain={[0, 100]} tickFormatter={formatPercentAxis} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
            <Tooltip
              labelFormatter={(value) => formatMonth(String(value))}
              formatter={(value) => {
                const numericValue = typeof value === 'number' ? value : undefined;
                return [numericValue === undefined ? 'Não aplicável' : `${numericValue.toFixed(2)}%`, label];
              }}
            />
            <Line type="monotone" dataKey="percentage" name={label} stroke={color} strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls={false} />
            <T0ReferenceLine analysis={analysis} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function ChartHeader({ id, title, description }: { id: string; title: string; description: string }) {
  return <div className="flex items-start gap-3"><LineChartIcon size={19} className="mt-0.5 shrink-0 text-cyan-600 dark:text-cyan-300" aria-hidden="true" /><div><h2 id={id} className="text-lg font-black text-slate-950 dark:text-white">{title}</h2><p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{description}</p></div></div>;
}

function T0ReferenceLine({ analysis }: { analysis: PAAnalysis }) {
  const t0Month = analysis.monthly.find((month) => month.availability === 'excluded')?.competenceMonth;
  return t0Month ? <ReferenceLine x={t0Month} position="end" stroke="#e9c349" strokeDasharray="5 5" strokeWidth={2} label={{ value: 'T0', position: 'insideTop', fill: '#b8860b', fontSize: 12, fontWeight: 800 }} /> : null;
}

function pendingReason(reason: PAAnalysis['t0']['pendingReason']): string {
  return reason === 'no_eligible_doctors' ? 'Não há profissionais elegíveis para formar o denominador.' : 'As conclusões atuais ainda não permitem fixar o T0.';
}

function comparisonLabel(state: PAAnalysis['comparison']['state']): string {
  return state === 't0_pending' ? 'Comparação bloqueada' : state === 'window_incomplete' ? 'Janela incompleta' : 'Contexto inativo';
}

function availabilityLabel(value: PAAnalysisMonthly['availability']): string {
  return value === 'available' ? 'Disponível' : value === 'missing' ? 'Sem lançamento' : value === 'void' ? 'Anulada' : 'Excluída: mês do T0';
}

function formatNullableCount(value: number | null): string {
  return value === null ? 'Não aplicável' : formatCount(value);
}

function formatCount(value: number | null): string {
  return value === null ? 'Não aplicável' : new Intl.NumberFormat('pt-BR').format(value);
}

function formatRate(value: number | null): string {
  return value === null ? 'Não aplicável' : `${value.toFixed(2)}%`;
}

function formatRateValue(rate: PAAnalysisRate): string {
  return rate.state === 'available' ? formatRate(rate.percentage) : 'Não aplicável';
}

function formatDifference(value: number | null): string {
  return value === null ? 'Não aplicável' : `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

function formatDifferenceCount(value: number | null): string {
  return value === null ? 'Não aplicável' : `${value > 0 ? '+' : ''}${formatCount(value)}`;
}

function formatMonth(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function formatMonthTick(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function formatPercentAxis(value: number): string {
  return `${value}%`;
}
