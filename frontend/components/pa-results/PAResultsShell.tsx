'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, BarChart3, BookOpen, Building2, CalendarDays, ChevronRight, ClipboardList, History, Loader2 } from 'lucide-react';
import type { PAAnalysisWindowDays, PAContext } from '@/types';
import { usePACampaigns, usePAInsurancePlans, usePASectors } from '@/lib/hooks/usePAData';

export const PA_QUERY_KEYS = ['campaign_id', 'sector_id', 'insurance_plan_id', 'window_days'] as const;

export function usePAContextQuery(): {
  context: PAContext;
  updateContext: (patch: Partial<PAContext>) => void;
  queryString: string;
} {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const context: PAContext = {
    campaignId: searchParams.get('campaign_id') ?? '',
    sectorId: searchParams.get('sector_id') ?? '',
    insurancePlanId: searchParams.get('insurance_plan_id') ?? '',
    windowDays: parseWindow(searchParams.get('window_days')),
  };

  function updateContext(patch: Partial<PAContext>): void {
    const next = new URLSearchParams(searchParams.toString());
    const values = {
      campaign_id: patch.campaignId ?? context.campaignId,
      sector_id: patch.sectorId ?? context.sectorId,
      insurance_plan_id: patch.insurancePlanId ?? context.insurancePlanId,
      window_days: String(patch.windowDays ?? context.windowDays),
    };
    Object.entries(values).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    router.replace(`${pathname}${next.toString() ? `?${next.toString()}` : ''}`, { scroll: false });
  }

  const queryString = searchParams.toString();
  return { context, updateContext, queryString };
}

function parseWindow(value: string | null): PAAnalysisWindowDays {
  return value === '30' || value === '60' ? Number(value) as PAAnalysisWindowDays : 90;
}

function queryHref(path: string, queryString: string): string {
  return queryString ? `${path}?${queryString}` : path;
}

const localNav = [
  { href: '/manager/pa-results', label: 'Painel', icon: BarChart3 },
  { href: '/manager/pa-results/entries', label: 'Lançamentos', icon: ClipboardList },
  { href: '/manager/pa-results/history', label: 'Histórico', icon: History },
  { href: '/manager/pa-results/insurance-plans', label: 'Convênios', icon: Building2 },
];

interface PAResultsShellProps {
  children: React.ReactNode;
  selectorDisabled?: boolean;
  plansIncludeInactive?: boolean;
}

export function PAResultsShell({ children, selectorDisabled = false, plansIncludeInactive = true }: PAResultsShellProps) {
  const { context, updateContext, queryString } = usePAContextQuery();
  const { campaigns, isLoading: campaignsLoading, error: campaignsError } = usePACampaigns(true);
  const { sectors, isLoading: sectorsLoading, error: sectorsError } = usePASectors(
    context.campaignId || null,
    true
  );
  const { plans, isLoading: plansLoading, error: plansError } = usePAInsurancePlans(plansIncludeInactive);
  const hasSelectorError = campaignsError || sectorsError || plansError;

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-5">
      <header className="border-b border-slate-200 pb-5 dark:border-white/10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.22em] text-cyan-700 dark:text-cyan-300">Resultados agregados</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950 dark:text-white">Resultados do PA</h1>
            <p className="mt-1 max-w-2xl text-sm font-semibold text-slate-500 dark:text-slate-400">
              Contexto operacional por trilha, setor, convênio e janela de análise.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
            <BookOpen size={16} aria-hidden="true" />
            <span>Somente gestores</span>
          </div>
        </div>
      </header>

      <nav aria-label="Navegação local de Resultados do PA" className="flex gap-2 overflow-x-auto border-b border-slate-200 pb-1 dark:border-white/10">
        {localNav.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={queryHref(item.href, queryString)}
              className="inline-flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-3 text-sm font-black text-slate-500 transition hover:border-cyan-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
            >
              <Icon size={16} aria-hidden="true" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <section aria-label="Contexto analítico" className="border border-slate-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#0d1c32]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
            <CalendarDays size={16} className="text-cyan-600 dark:text-cyan-300" aria-hidden="true" />
            Contexto analítico
          </div>
          {hasSelectorError && (
            <span className="inline-flex items-center gap-2 text-xs font-bold text-rose-700 dark:text-rose-300" role="alert">
              <AlertTriangle size={14} aria-hidden="true" /> Não foi possível carregar uma opção.
            </span>
          )}
        </div>
        {!campaignsLoading && campaigns.length === 0 && !campaignsError && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-3 text-sm font-semibold text-amber-950 dark:border-amber-300 dark:bg-amber-300/10 dark:text-amber-100">
            <span>Nenhuma trilha ativa está disponível para este painel.</span>
            <Link
              href="/manager/tracks"
              className="font-black text-amber-800 underline decoration-amber-500 underline-offset-4 dark:text-amber-200"
            >
              Gerenciar trilhas
            </Link>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <ContextSelect
            label="Trilha"
            value={context.campaignId}
            disabled={selectorDisabled || campaignsLoading}
            loading={campaignsLoading}
            onChange={(value) => updateContext({ campaignId: value, sectorId: '' })}
          >
            <option value="">Selecione a trilha</option>
            {campaigns.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.trackTitle} {campaign.isActive ? '' : '(inativa)'}
              </option>
            ))}
          </ContextSelect>
          <ContextSelect
            label="Setor"
            value={context.sectorId}
            disabled={selectorDisabled || !context.campaignId || sectorsLoading}
            loading={sectorsLoading}
            onChange={(value) => updateContext({ sectorId: value })}
          >
            <option value="">{context.campaignId ? 'Selecione o setor' : 'Escolha uma campanha'}</option>
            {sectors.map((sector) => (
              <option key={sector.id} value={sector.id}>
                {sector.name} {sector.isActive ? '' : '(inativo)'}
              </option>
            ))}
          </ContextSelect>
          <ContextSelect
            label="Convênio"
            value={context.insurancePlanId}
            disabled={selectorDisabled || plansLoading}
            loading={plansLoading}
            onChange={(value) => updateContext({ insurancePlanId: value })}
          >
            <option value="">Selecione o convênio</option>
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.displayName} {plan.isActive ? '' : '(inativo)'}
              </option>
            ))}
          </ContextSelect>
          <ContextSelect
            label="Janela"
            value={String(context.windowDays)}
            disabled={selectorDisabled}
            onChange={(value) => updateContext({ windowDays: Number(value) as PAAnalysisWindowDays })}
          >
            <option value="30">30 dias</option>
            <option value="60">60 dias</option>
            <option value="90">90 dias</option>
          </ContextSelect>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
          <ChevronRight size={14} aria-hidden="true" />
          <span>{context.campaignId && context.sectorId && context.insurancePlanId ? 'Contexto completo' : 'Complete campanha, setor e convênio para consultar dados'}</span>
        </div>
      </section>

      {children}
    </div>
  );
}

function ContextSelect({
  label,
  value,
  disabled,
  loading = false,
  onChange,
  children,
}: {
  label: string;
  value: string;
  disabled: boolean;
  loading?: boolean;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="min-w-0 space-y-1.5 text-sm">
      <span className="font-black text-slate-700 dark:text-slate-300">{label}</span>
      <span className="relative block">
        <select
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="w-full appearance-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 pr-9 text-sm font-bold text-slate-900 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-200 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-[#041329] dark:text-white"
        >
          {children}
        </select>
        {loading && <Loader2 size={15} className="pointer-events-none absolute right-3 top-3.5 animate-spin text-cyan-600" aria-hidden="true" />}
      </span>
    </label>
  );
}
