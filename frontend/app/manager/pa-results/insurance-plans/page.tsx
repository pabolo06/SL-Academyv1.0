'use client';

import { Suspense, useState } from 'react';
import { AlertTriangle, Check, Loader2, Plus, Power, RefreshCw } from 'lucide-react';
import type { PAInsurancePlan, PAInsurancePlanStatusUpdate } from '@/types';
import { DashboardLayout } from '@/components/DashboardLayout';
import { PAResultsShell, usePAContextQuery } from '@/components/pa-results/PAResultsShell';
import { usePACampaigns, usePAInsurancePlans, usePASectors } from '@/lib/hooks/usePAData';
import { ApiError } from '@/lib/api';

export default function PAInsurancePlansPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse bg-slate-200 dark:bg-white/10" aria-label="Carregando convênios" />}>
      <PAInsurancePlansContent />
    </Suspense>
  );
}

function PAInsurancePlansContent() {
  const { context } = usePAContextQuery();
  const { campaigns } = usePACampaigns(true);
  const { sectors } = usePASectors(context.campaignId || null, true);
  const {
    plans,
    isLoading,
    error,
    refresh,
    createInsurancePlan,
    updateInsurancePlanStatus,
  } = usePAInsurancePlans(true);
  const [message, setMessage] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [target, setTarget] = useState<PAInsurancePlan | null>(null);

  const selectedCampaign = campaigns.find((campaign) => campaign.id === context.campaignId);
  const selectedSector = sectors.find((sector) => sector.id === context.sectorId);
  const activeContext = Boolean(selectedCampaign?.isActive && selectedSector?.isActive);

  async function handleCreate(displayName: string): Promise<void> {
    setMessage(null);
    try {
      await createInsurancePlan(displayName);
      setMessage({ tone: 'green', text: 'Convênio cadastrado como ativo.' });
    } catch (requestError: unknown) {
      setMessage({ tone: 'red', text: insurancePlanError(requestError, 'Não foi possível cadastrar o convênio.') });
      throw requestError;
    }
  }

  async function handleStatus(payload: PAInsurancePlanStatusUpdate): Promise<void> {
    if (!target) return;
    setMessage(null);
    try {
      await updateInsurancePlanStatus(target.id, payload);
      setTarget(null);
      setMessage({ tone: 'green', text: payload.isActive ? 'Convênio reativado.' : 'Convênio desativado.' });
    } catch (requestError: unknown) {
      setMessage({ tone: 'red', text: insurancePlanError(requestError, 'Não foi possível alterar o status do convênio.') });
      throw requestError;
    }
  }

  return (
    <DashboardLayout requiredRole="manager">
      <PAResultsShell plansIncludeInactive>
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-slate-950 dark:text-white">Convênios</h2>
              <p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">
                Gerencie as fontes pagadoras preservando o histórico operacional.
              </p>
            </div>
            <button type="button" onClick={() => void refresh()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-black dark:border-white/10 dark:text-white">
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </div>

          {message && <Notice tone={message.tone === 'green' ? 'green' : 'red'}>{message.text}</Notice>}

          <InsurancePlanForm onSubmit={handleCreate} />

          {isLoading ? (
            <div className="h-64 animate-pulse bg-slate-200 dark:bg-white/10" aria-label="Carregando convênios" />
          ) : error ? (
            <Notice tone="red">
              <span className="flex flex-wrap items-center justify-between gap-3">
                Não foi possível carregar os convênios.
                <button type="button" onClick={() => void refresh()} className="font-black underline">Tentar novamente</button>
              </span>
            </Notice>
          ) : plans.length === 0 ? (
            <div className="border border-dashed border-slate-300 bg-white p-8 text-center dark:border-white/15 dark:bg-[#0d1c32]">
              <p className="font-black text-slate-950 dark:text-white">Nenhum convênio cadastrado.</p>
            </div>
          ) : (
            <InsurancePlanTable plans={plans} onStatus={setTarget} />
          )}
        </div>

        {target && (
          <StatusConfirmationDialog
            plan={target}
            activeContext={activeContext}
            campaignId={context.campaignId}
            sectorId={context.sectorId}
            onCancel={() => setTarget(null)}
            onConfirm={handleStatus}
          />
        )}
      </PAResultsShell>
    </DashboardLayout>
  );
}

function InsurancePlanForm({ onSubmit }: { onSubmit: (displayName: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [validationError, setValidationError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const displayName = name.trim();
    if (displayName.length < 1 || displayName.length > 120) {
      setValidationError('Informe um nome entre 1 e 120 caracteres, sem espaços nas extremidades.');
      return;
    }
    setValidationError('');
    setSubmitting(true);
    try {
      await onSubmit(displayName);
      setName('');
    } catch {
      // The parent keeps the entered name after a domain error or conflict.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3 border border-slate-200 bg-white p-5 sm:flex-row sm:items-end dark:border-white/10 dark:bg-[#0d1c32]">
      <label className="min-w-0 flex-1 space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300">
        <span>Novo convênio</span>
        <input
          required
          maxLength={120}
          value={name}
          onChange={(event) => { setName(event.target.value); setValidationError(''); }}
          placeholder="Nome de exibição"
          disabled={submitting}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-cyan-500 dark:border-white/10 dark:bg-[#041329] dark:text-white"
        />
        {validationError && <span className="block text-xs font-black text-rose-700 dark:text-rose-300">{validationError}</span>}
      </label>
      <button type="submit" disabled={submitting || !name.trim()} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#041329] px-4 py-3 text-sm font-black text-white disabled:opacity-40 dark:bg-[#E9C349] dark:text-[#041329]">
        {submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} Cadastrar convênio
      </button>
    </form>
  );
}

function InsurancePlanTable({ plans, onStatus }: { plans: PAInsurancePlan[]; onStatus: (plan: PAInsurancePlan) => void }) {
  return (
    <section className="border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="overflow-x-auto">
        <table className="min-w-[760px] w-full text-left text-sm">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-[#041329] dark:text-slate-400">
            <tr><th className="px-4 py-3">Convênio</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Criado em</th><th className="px-4 py-3">Atualizado em</th><th className="px-4 py-3">Ação</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {plans.map((plan) => (
              <tr key={plan.id}>
                <td className="px-4 py-4 font-black text-slate-900 dark:text-white">{plan.displayName}</td>
                <td className="px-4 py-4 font-bold">{plan.isActive ? 'Ativo' : 'Inativo'}</td>
                <td className="px-4 py-4 text-xs font-semibold text-slate-500">{formatDate(plan.createdAt)}</td>
                <td className="px-4 py-4 text-xs font-semibold text-slate-500">{formatDate(plan.updatedAt)}</td>
                <td className="px-4 py-4"><button type="button" onClick={() => onStatus(plan)} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-black ${plan.isActive ? 'border-rose-200 text-rose-700 dark:border-rose-900/50 dark:text-rose-300' : 'border-cyan-200 text-cyan-700 dark:border-cyan-900/50 dark:text-cyan-300'}`}><Power size={14} aria-hidden="true" /> {plan.isActive ? 'Desativar' : 'Reativar'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StatusConfirmationDialog({
  plan,
  activeContext,
  campaignId,
  sectorId,
  onCancel,
  onConfirm,
}: {
  plan: PAInsurancePlan;
  activeContext: boolean;
  campaignId: string;
  sectorId: string;
  onCancel: () => void;
  onConfirm: (payload: PAInsurancePlanStatusUpdate) => Promise<void>;
}) {
  const isActivating = !plan.isActive;
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const blocked = isActivating && (!activeContext || !campaignId || !sectorId);

  async function confirm(): Promise<void> {
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 3 || blocked) return;
    setSubmitting(true);
    try {
      await onConfirm({ isActive: isActivating, campaignId: isActivating ? campaignId : null, sectorId: isActivating ? sectorId : null, reason: normalizedReason });
    } catch {
      // Keep the dialog and its reason available after a conflict or rate limit.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto sm:items-center bg-[#041329]/70 p-4" role="dialog" aria-modal="true" aria-labelledby="plan-status-title">
      <div className="w-full max-w-lg border border-slate-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-[#0d1c32]">
        <div className="flex items-start gap-3"><AlertTriangle className="mt-0.5 text-amber-600" size={21} aria-hidden="true" /><div><h2 id="plan-status-title" className="text-xl font-black text-slate-950 dark:text-white">Confirmar {isActivating ? 'reativação' : 'desativação'}</h2><p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">{plan.displayName}</p></div></div>
        <label className="mt-5 block space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300"><span>Justificativa obrigatória</span><textarea required minLength={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} rows={4} disabled={submitting} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none focus:border-cyan-500 disabled:opacity-60 dark:border-white/10 dark:bg-[#041329] dark:text-white" /></label>
        {blocked && <p className="mt-3 text-xs font-black text-amber-700 dark:text-amber-300">Para reativar, selecione trilha e setor ativos no contexto acima.</p>}
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={onCancel} disabled={submitting} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-black disabled:opacity-50 dark:border-white/10 dark:text-white">Cancelar</button><button type="button" disabled={submitting || reason.trim().length < 3 || blocked} onClick={() => void confirm()} className="inline-flex items-center gap-2 rounded-lg bg-[#041329] px-4 py-2.5 text-sm font-black text-white disabled:opacity-40 dark:bg-[#E9C349] dark:text-[#041329]">{submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Confirmar</button></div>
      </div>
    </div>
  );
}

function Notice({ tone, children }: { tone: 'green' | 'red'; children: React.ReactNode }) {
  const classes = tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-100' : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-100';
  return <div role="alert" className={`border p-4 text-sm font-semibold ${classes}`}>{children}</div>;
}

function insurancePlanError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 409) return 'O convênio mudou no servidor. Atualize a lista e tente novamente.';
  if (error.status === 429) return 'Limite de mutações atingido. Aguarde alguns minutos e tente novamente.';
  return error.message || fallback;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(new Date(value));
}
