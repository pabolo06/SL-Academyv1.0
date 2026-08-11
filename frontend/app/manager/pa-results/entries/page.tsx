'use client';

import { Suspense, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Edit3, Eye, EyeOff, FilePlus2, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import type { PAEntry, PAEntryCreate, PAEntryCorrection, PAEntryReopen, PAEntryVoid, PACounters } from '@/types';
import { DashboardLayout } from '@/components/DashboardLayout';
import { PAResultsShell, usePAContextQuery } from '@/components/pa-results/PAResultsShell';
import { usePACampaigns, usePAEntries, usePAHistory, usePAInsurancePlans, usePASectors } from '@/lib/hooks/usePAData';
import { ApiError } from '@/lib/api';
import { blankPACounterDraft, counterDraftFromValues, parsePACounters, type PACounterDraft } from '@/lib/pa-results-validation';

const counterFields: Array<[keyof PACounters, string]> = [
  ['paVisits', 'Atendimentos PA'],
  ['paOriginatedAdmissions', 'Internações originadas no PA'],
  ['wardOriginatedRequests', 'Solicitações de enfermaria'],
  ['wardDenials', 'Glosas de enfermaria'],
  ['icuOriginatedRequests', 'Solicitações de UTI'],
  ['icuAsWardCases', 'UTI como enfermaria'],
];

type MutationMode = 'correction' | 'void' | 'reopen';
type MutationState = { mode: MutationMode; entry: PAEntry; expectedVersionId: string | null } | null;

export default function PAEntriesPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse bg-slate-200 dark:bg-white/10" aria-label="Carregando lançamentos" />}>
      <PAEntriesContent />
    </Suspense>
  );
}

function PAEntriesContent() {
  const { context } = usePAContextQuery();
  const complete = Boolean(context.sectorId && context.insurancePlanId);
  const { campaigns } = usePACampaigns(true);
  const { sectors } = usePASectors(context.campaignId || null, true);
  const { plans } = usePAInsurancePlans(false);
  const [includeVoid, setIncludeVoid] = useState(false);
  const { entries, isLoading, isValidating, error, refresh, createEntry, correctEntry, voidEntry, reopenEntry } = usePAEntries({
    sectorId: context.sectorId || null,
    insurancePlanId: context.insurancePlanId || null,
    includeVoid,
  });
  const { versions } = usePAHistory(complete ? { sectorId: context.sectorId, insurancePlanId: context.insurancePlanId } : null);
  const [mutation, setMutation] = useState<MutationState>(null);
  const [message, setMessage] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);

  const voidVersions = useMemo(
    () => new Map(versions.filter((version) => version.status === 'void').map((version) => [version.entryId, version])),
    [versions]
  );
  const campaignName = campaigns.find((campaign) => campaign.id === context.campaignId)?.trackTitle ?? 'Trilha selecionada';
  const sectorName = sectors.find((sector) => sector.id === context.sectorId)?.name ?? 'Setor selecionado';
  const activePlan = plans.find((plan) => plan.id === context.insurancePlanId);

  async function handleCreate(payload: PAEntryCreate): Promise<void> {
    setMessage(null);
    try {
      await createEntry(payload);
      setMessage({ tone: 'green', text: 'Lançamento criado.' });
    } catch (requestError: unknown) {
      setMessage({ tone: 'red', text: entryError(requestError, 'Não foi possível criar o lançamento. Revise os dados e tente novamente.') });
      throw requestError;
    }
  }

  async function handleMutation(payload: PAEntryCorrection | PAEntryVoid | PAEntryReopen): Promise<void> {
    if (!mutation?.expectedVersionId) return;
    setMessage(null);
    try {
      if (mutation.mode === 'correction') await correctEntry(mutation.entry.entryId, payload as PAEntryCorrection);
      if (mutation.mode === 'void') await voidEntry(mutation.entry.entryId, payload as PAEntryVoid);
      if (mutation.mode === 'reopen') await reopenEntry(mutation.entry.entryId, payload as PAEntryReopen);
      setMutation(null);
      setMessage({ tone: 'green', text: 'Mutação registrada na cadeia de versões.' });
    } catch (requestError: unknown) {
      setMessage({ tone: 'red', text: entryError(requestError, 'A versão pode ter mudado. Recarregue a cadeia antes de tentar novamente.') });
      throw requestError;
    }
  }

  function openMutation(entry: PAEntry, mode: MutationMode): void {
    // An active entry already carries the version to lock against, so only a
    // reopen depends on the paginated history to find the latest void version.
    const expectedVersionId = mode === 'reopen'
      ? voidVersions.get(entry.entryId)?.versionId ?? null
      : entry.currentVersionId;
    setMutation({ mode, entry, expectedVersionId });
    setMessage(null);
  }

  return (
    <DashboardLayout requiredRole="manager">
      <PAResultsShell plansIncludeInactive={false}>
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-slate-950 dark:text-white">Lançamentos operacionais</h2>
              <p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">Registre competências agregadas e preserve cada correção na cadeia.</p>
            </div>
            {isValidating && <span className="text-xs font-black text-cyan-700 dark:text-cyan-300">Atualizando...</span>}
          </div>

          {message && <Notice tone={message.tone}>{message.text}</Notice>}

          {!complete ? (
            <Notice tone="amber">Selecione setor e convênio ativo para consultar ou criar lançamentos.</Notice>
          ) : (
            <>
              <EntryForm
                sectorId={context.sectorId}
                insurancePlanId={context.insurancePlanId}
                planName={activePlan?.displayName}
                onSubmit={handleCreate}
                disabled={!activePlan?.isActive}
              />
              <EntryTable
                entries={entries}
                context={{ campaignName, sectorName, planName: activePlan?.displayName ?? 'Convênio selecionado' }}
                includeVoid={includeVoid}
                onToggleVoid={() => setIncludeVoid((current) => !current)}
                isLoading={isLoading}
                isError={error}
                onRetry={() => void refresh()}
                onMutate={openMutation}
              />
            </>
          )}
        </div>
        {mutation && <MutationConfirmationDialog mutation={mutation} onCancel={() => setMutation(null)} onConfirm={handleMutation} />}
      </PAResultsShell>
    </DashboardLayout>
  );
}

function EntryForm({
  sectorId,
  insurancePlanId,
  planName,
  onSubmit,
  disabled,
}: {
  sectorId: string;
  insurancePlanId: string;
  planName?: string;
  onSubmit: (payload: PAEntryCreate) => Promise<void>;
  disabled: boolean;
}) {
  const [month, setMonth] = useState('');
  const [draft, setDraft] = useState<PACounterDraft>(blankPACounterDraft());
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const parsed = parsePACounters(draft);
    if (!month || parsed.errors.length > 0 || !parsed.counters) {
      setValidationErrors(parsed.errors.length > 0 ? parsed.errors : ['Selecione a competência antes de enviar.']);
      return;
    }
    setValidationErrors([]);
    setSubmitting(true);
    try {
      await onSubmit({ ...parsed.counters, sectorId, insurancePlanId, competenceMonth: `${month}-01` });
      setMonth('');
      setDraft(blankPACounterDraft());
    } catch {
      // The parent keeps the draft after a conflict, rate limit or timeout.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="flex items-start gap-3"><FilePlus2 className="mt-0.5 text-cyan-600 dark:text-cyan-300" size={19} aria-hidden="true" /><div><h3 className="font-black text-slate-950 dark:text-white">Novo lançamento</h3><p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{planName ?? 'Convênio selecionado'} · competência mensal</p></div></div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300"><span>Competência</span><input required type="month" value={month} onChange={(event) => setMonth(event.target.value)} disabled={disabled || submitting} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-cyan-500 disabled:opacity-60 dark:border-white/10 dark:bg-[#041329] dark:text-white" /></label>
        {counterFields.map(([key, label]) => <label key={key} className="space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300"><span>{label}</span><input required min={0} step={1} type="number" value={draft[key]} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))} disabled={disabled || submitting} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 outline-none focus:border-cyan-500 disabled:opacity-60 dark:border-white/10 dark:bg-[#041329] dark:text-white" /></label>)}
      </div>
      {validationErrors.length > 0 && <ValidationList errors={validationErrors} />}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Zero é um valor informado; campo vazio não é enviado.</p><button type="submit" disabled={disabled || submitting} className="inline-flex items-center gap-2 rounded-lg bg-[#041329] px-4 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#E9C349] dark:text-[#041329]">{submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Criar lançamento</button></div>
      {disabled && <p className="mt-3 text-xs font-black text-amber-700 dark:text-amber-300">Convênio inativo: novos lançamentos estão bloqueados.</p>}
    </form>
  );
}

function EntryTable({
  entries,
  context,
  includeVoid,
  onToggleVoid,
  isLoading,
  isError,
  onRetry,
  onMutate,
}: {
  entries: PAEntry[];
  context: { campaignName: string; sectorName: string; planName: string };
  includeVoid: boolean;
  onToggleVoid: () => void;
  isLoading: boolean;
  isError: unknown;
  onRetry: () => void;
  onMutate: (entry: PAEntry, mode: MutationMode) => void;
}) {
  if (isLoading) return <div className="h-64 animate-pulse bg-slate-200 dark:bg-white/10" aria-label="Carregando lançamentos" />;
  if (isError) return <Notice tone="red"><span className="flex flex-wrap items-center justify-between gap-3">Não foi possível carregar os lançamentos.<button type="button" onClick={onRetry} className="font-black underline">Tentar novamente</button></span></Notice>;

  return (
    <section className="border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0d1c32]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-5 dark:border-white/10"><div><h3 className="font-black text-slate-950 dark:text-white">Lançamentos vigentes</h3><p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">A consulta padrão oculta versões anuladas.</p></div><button type="button" onClick={onToggleVoid} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black dark:border-white/10 dark:text-white">{includeVoid ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} {includeVoid ? 'Ocultar anulados' : 'Localizar anulados'}</button></div>
      {entries.length === 0 ? <div className="border-t border-dashed border-slate-300 p-8 text-center dark:border-white/10"><h3 className="font-black text-slate-950 dark:text-white">Nenhum lançamento encontrado</h3><p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">A primeira competência aparecerá aqui.</p></div> : <div className="overflow-x-auto"><table className="min-w-[1540px] w-full text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-[#041329] dark:text-slate-400"><tr><th className="px-4 py-3">Competência</th><th className="px-4 py-3">Contexto</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">version_type</th>{counterFields.map(([, label]) => <th key={label} className="px-4 py-3">{label}</th>)}<th className="px-4 py-3">created_by</th><th className="px-4 py-3">created_by_name</th><th className="px-4 py-3">Data</th><th className="px-4 py-3">Ações</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-white/5">{entries.map((entry) => <tr key={entry.entryId}><td className="whitespace-nowrap px-4 py-3 font-black text-slate-900 dark:text-white">{formatMonth(entry.competenceMonth)}</td><td className="min-w-[190px] px-4 py-3"><p className="font-black text-slate-900 dark:text-white">{context.campaignName}</p><p className="mt-1 text-slate-500">{context.sectorName} · {context.planName}</p></td><td className="px-4 py-3 font-bold">{entry.status === 'active' ? 'Ativo' : 'Anulado'}</td><td className="px-4 py-3 font-bold">{versionTypeLabel(entry.versionType)}</td>{counterFields.map(([key]) => <td key={key} className="px-4 py-3 font-semibold">{entry[key] ?? '—'}</td>)}<td className="px-4 py-3 font-mono text-[11px] font-semibold text-slate-500">{entry.createdBy}</td><td className="px-4 py-3 font-semibold">{entry.createdByName}</td><td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-500">{formatDate(entry.createdAt)}</td><td className="px-4 py-3"><div className="flex flex-wrap gap-2">{entry.status === 'active' && <><button type="button" onClick={() => onMutate(entry, 'correction')} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 font-black hover:bg-slate-50 dark:border-white/10 dark:hover:bg-white/5"><Edit3 size={13} aria-hidden="true" /> Corrigir</button><button type="button" onClick={() => onMutate(entry, 'void')} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-2 font-black text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300"><Trash2 size={13} aria-hidden="true" /> Anular</button></>}{entry.status === 'void' && <button type="button" onClick={() => onMutate(entry, 'reopen')} className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 px-2.5 py-2 font-black text-cyan-700 hover:bg-cyan-50 dark:border-cyan-900/50 dark:text-cyan-300"><RotateCcw size={13} aria-hidden="true" /> Reabrir</button>}</div></td></tr>)}</tbody></table></div>}
    </section>
  );
}

function MutationConfirmationDialog({ mutation, onCancel, onConfirm }: { mutation: NonNullable<MutationState>; onCancel: () => void; onConfirm: (payload: PAEntryCorrection | PAEntryVoid | PAEntryReopen) => Promise<void> }) {
  const initialValues: PACounters = { paVisits: mutation.entry.paVisits ?? 0, paOriginatedAdmissions: mutation.entry.paOriginatedAdmissions ?? 0, wardOriginatedRequests: mutation.entry.wardOriginatedRequests ?? 0, wardDenials: mutation.entry.wardDenials ?? 0, icuOriginatedRequests: mutation.entry.icuOriginatedRequests ?? 0, icuAsWardCases: mutation.entry.icuAsWardCases ?? 0 };
  const [draft, setDraft] = useState<PACounterDraft>(counterDraftFromValues(initialValues));
  const [reason, setReason] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const editableCounters = mutation.mode !== 'void';

  async function confirm(): Promise<void> {
    if (submittingRef.current || !mutation.expectedVersionId || reason.trim().length < 1) return;
    const parsed = editableCounters ? parsePACounters(draft) : { counters: null, errors: [] };
    if (parsed.errors.length > 0 || (editableCounters && !parsed.counters)) {
      setValidationErrors(parsed.errors);
      return;
    }
    setValidationErrors([]);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const base = { expectedVersionId: mutation.expectedVersionId, reason: reason.trim() };
      if (mutation.mode === 'void') await onConfirm({ ...base });
      else await onConfirm({ ...base, ...parsed.counters } as PAEntryCorrection | PAEntryReopen);
    } catch (requestError: unknown) {
      setValidationErrors([entryError(requestError, 'Não foi possível concluir a mutação. Revise os dados e tente novamente.')]);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-[#041329]/70 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="pa-mutation-title">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-slate-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-[#0d1c32]">
        <div className="flex items-start justify-between gap-3"><div><h2 id="pa-mutation-title" className="text-xl font-black text-slate-950 dark:text-white">Confirmar {mutation.mode === 'correction' ? 'correção' : mutation.mode === 'void' ? 'anulação' : 'reabertura'}</h2><p className="mt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">Revise os valores e registre o motivo antes de criar a nova versão.</p></div><AlertTriangle className="text-amber-600" size={22} aria-hidden="true" /></div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">{counterFields.map(([key, label]) => <label key={key} className="space-y-1 text-sm font-bold text-slate-700 dark:text-slate-300"><span className="flex flex-wrap justify-between gap-2"><span>{label}</span><span className="text-xs font-semibold text-slate-500">Anterior: {initialValues[key]}</span></span>{editableCounters ? <><span className="block text-xs font-semibold text-slate-500">Novo valor</span><input aria-label={`Novo valor: ${label}`} min={0} step={1} type="number" value={draft[key]} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))} disabled={submitting} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 disabled:opacity-60 dark:border-white/10 dark:bg-[#041329] dark:text-white" /></> : <output className="block w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2.5 text-slate-700 dark:border-white/10 dark:bg-[#041329] dark:text-slate-300">Revisão: {initialValues[key]}</output>}</label>)}</div>
        {validationErrors.length > 0 && <ValidationList errors={validationErrors} />}
        <label className="mt-4 block space-y-1.5 text-sm font-bold text-slate-700 dark:text-slate-300"><span>Justificativa obrigatória</span><textarea required value={reason} onChange={(event) => setReason(event.target.value)} rows={3} disabled={submitting} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 outline-none focus:border-cyan-500 disabled:opacity-60 dark:border-white/10 dark:bg-[#041329] dark:text-white" /></label>
        {!mutation.expectedVersionId && <Notice tone="red">A versão esperada não está disponível nesta consulta. Recarregue a cadeia.</Notice>}
        <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={onCancel} disabled={submitting} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-black disabled:opacity-50 dark:border-white/10 dark:text-white">Cancelar</button><button type="button" onClick={() => void confirm()} disabled={submitting || reason.trim().length < 1 || !mutation.expectedVersionId} className="inline-flex items-center gap-2 rounded-lg bg-[#041329] px-4 py-2.5 text-sm font-black text-white disabled:opacity-40 dark:bg-[#E9C349] dark:text-[#041329]">{submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Confirmar</button></div>
      </div>
    </div>
  );
}

function ValidationList({ errors }: { errors: string[] }) {
  return <div role="alert" className="mt-4 border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-100"><ul className="list-disc space-y-1 pl-4">{errors.map((error) => <li key={error}>{error}</li>)}</ul></div>;
}

function Notice({ tone, children }: { tone: 'green' | 'amber' | 'red'; children: React.ReactNode }) {
  const classes = tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-100' : tone === 'amber' ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-100' : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-100';
  return <div role="alert" className={`border p-4 text-sm font-semibold ${classes}`}>{children}</div>;
}

function entryError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 409) return 'A versão deixou de ser vigente. Recarregue a cadeia antes de tentar novamente.';
  if (error.status === 429) return 'Limite de mutações atingido. Aguarde alguns minutos e tente novamente.';
  return error.message || fallback;
}

function versionTypeLabel(value: PAEntry['versionType']): string {
  return value === 'initial' ? 'Inicial' : value === 'correction' ? 'Correção' : value === 'reopen' ? 'Reabertura' : 'Anulação';
}

function formatMonth(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(new Date(value));
}
