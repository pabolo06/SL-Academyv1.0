'use client';

export const dynamic = 'force-dynamic';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  CheckCircle,
  Loader,
  Search,
  Send,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useToast } from '@/components/Toast';
import { scheduleApi, shiftSwapApi } from '@/lib/api';
import { ApiError } from '@/lib/api/client';
import { ScheduleSlot, ShiftSwapRequest, SwapCandidate, SwapStatus } from '@/types';

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  cinderela: 'Cinderela',
  night: 'Noite',
};

const STATUS_LABELS: Record<SwapStatus, string> = {
  pending: 'Pendente',
  approved: 'Aprovada',
  rejected: 'Recusada',
  cancelled: 'Cancelada',
  PENDING_PEER: 'Pendente',
  PENDING_MANAGER: 'Pendente',
  APPROVED_MANUAL: 'Aprovada',
  APPROVED_AUTO: 'Aprovada',
  REJECTED: 'Recusada',
  CANCELLED: 'Cancelada',
};

function isPendingStatus(status: SwapStatus) {
  return status === 'pending' || status === 'PENDING_PEER' || status === 'PENDING_MANAGER';
}

function formatDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR');
}

function formatSlot(slot: Pick<ScheduleSlot, 'slotDate' | 'shiftType'>) {
  return `${formatDate(slot.slotDate)} · ${SHIFT_LABELS[slot.shiftType] ?? slot.shiftType}`;
}

function formatRequestSlot(request: ShiftSwapRequest) {
  if (!request.slotDate) return `Plantão ...${request.slotId.slice(-8)}`;
  const shift = request.shiftType ?? request.slotShift;
  return `${formatDate(request.slotDate)} · ${shift ? SHIFT_LABELS[shift] ?? shift : 'Turno não informado'}`;
}

/** Case- and accent-insensitive, so "joao" finds "João". */
function normalizeName(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function CandidateCard({
  candidate,
  isSelected,
  onSelect,
}: {
  candidate: SwapCandidate;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const isBlocked = !candidate.eligible || !candidate.isAvailable;
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={isBlocked}
      className={`w-full rounded-2xl border p-4 text-left transition ${
        isSelected
          ? 'border-[#00dce5] bg-[#00dce5]/10'
          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-white/10 dark:bg-[#041329]'
      } ${isBlocked ? 'cursor-not-allowed opacity-70' : ''}`}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-white/10">
          <User size={18} className="text-[#041329] dark:text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-black text-[#041329] dark:text-white">
            {candidate.doctorName}
          </p>
          {isBlocked ? (
            <p className="mt-1 break-words text-xs font-semibold text-[#ba1a1a]">
              {candidate.blockedReason ?? 'Este médico não está elegível para esta troca.'}
            </p>
          ) : (
            <p className="mt-1 text-xs font-bold uppercase tracking-widest text-emerald-600">
              Elegível para troca
            </p>
          )}
        </div>
        {isSelected && <CheckCircle size={18} className="shrink-0 text-[#00dce5]" />}
      </div>
    </button>
  );
}

export default function ShiftSwapPage() {
  const { showToast } = useToast();

  const [slots, setSlots] = useState<ScheduleSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<ScheduleSlot | null>(null);
  const [candidates, setCandidates] = useState<SwapCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<SwapCandidate | null>(null);
  const [reason, setReason] = useState('');
  const [candidateQuery, setCandidateQuery] = useState('');
  const [requests, setRequests] = useState<ShiftSwapRequest[]>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState(true);
  const [isLoadingCandidates, setIsLoadingCandidates] = useState(false);
  const [isLoadingRequests, setIsLoadingRequests] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [candidatesError, setCandidatesError] = useState<string | null>(null);
  const [requestsError, setRequestsError] = useState<string | null>(null);

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  // The agenda used to answer with the current week only, so a doctor scheduled
  // for a later week had nothing to swap. Ask for the whole horizon ahead.
  const swapHorizon = useMemo(() => {
    const end = new Date();
    end.setDate(end.getDate() + 180);
    return end.toISOString().slice(0, 10);
  }, []);
  const eligibleCandidates = candidates.filter((candidate) => candidate.eligible && candidate.isAvailable);
  const visibleCandidates = useMemo(() => {
    const query = normalizeName(candidateQuery);
    if (!query) return candidates;
    return candidates.filter((candidate) => normalizeName(candidate.doctorName).includes(query));
  }, [candidates, candidateQuery]);

  const loadSlots = useCallback(async () => {
    setIsLoadingSlots(true);
    setSlotsError(null);
    try {
      const shifts = await scheduleApi.getMyShifts({ start: today, end: swapHorizon });
      setSlots(shifts.filter((slot) => slot.slotDate >= today));
    } catch (error: unknown) {
      setSlotsError(error instanceof Error ? error.message : 'Erro ao carregar plantões.');
    } finally {
      setIsLoadingSlots(false);
    }
  }, [today, swapHorizon]);

  const loadRequests = useCallback(async () => {
    setIsLoadingRequests(true);
    setRequestsError(null);
    try {
      setRequests(await shiftSwapApi.getMyRequests());
    } catch (error: unknown) {
      setRequestsError(error instanceof Error ? error.message : 'Erro ao carregar solicitações.');
    } finally {
      setIsLoadingRequests(false);
    }
  }, []);

  useEffect(() => {
    loadSlots();
    loadRequests();
  }, [loadRequests, loadSlots]);

  const handleSelectSlot = async (slot: ScheduleSlot) => {
    setSelectedSlot(slot);
    setSelectedCandidate(null);
    setCandidateQuery('');
    setCandidates([]);
    setCandidatesError(null);

    if (!slot.teamId) {
      setCandidatesError('Este plantão precisa ser classificado com uma equipe antes de permitir troca.');
      return;
    }

    setIsLoadingCandidates(true);
    try {
      const response = await shiftSwapApi.getAvailableDoctors(slot.id, { includeBlocked: true });
      setCandidates(response.candidates);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409) {
        setCandidatesError('Este plantão precisa ser classificado com uma equipe antes de permitir troca.');
      } else {
        setCandidatesError(error instanceof Error ? error.message : 'Erro ao buscar candidatos.');
      }
    } finally {
      setIsLoadingCandidates(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !selectedSlot ||
      !selectedCandidate?.doctorId ||
      !selectedCandidate.eligible ||
      !selectedCandidate.isAvailable
    ) {
      return;
    }

    setIsSubmitting(true);
    try {
      const request = await shiftSwapApi.createRequest({
        slotId: selectedSlot.id,
        targetId: selectedCandidate.doctorId,
        reason: reason.trim() || undefined,
      });
      setRequests((current) => [request, ...current]);
      setSelectedSlot(null);
      setSelectedCandidate(null);
      setCandidates([]);
      setReason('');
      showToast('success', 'Solicitação de troca enviada.');
    } catch (error: unknown) {
      showToast('error', 'Erro ao enviar solicitação', error instanceof Error ? error.message : undefined);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async (requestId: string) => {
    setActionId(requestId);
    try {
      const cancelled = await shiftSwapApi.cancel(requestId);
      setRequests((current) =>
        current.map((request) => (request.id === requestId ? cancelled : request))
      );
      showToast('success', 'Solicitação cancelada.');
    } catch (error: unknown) {
      showToast('error', 'Erro ao cancelar solicitação', error instanceof Error ? error.message : undefined);
    } finally {
      setActionId(null);
    }
  };

  // Completed requests (approved, rejected, cancelled) can be removed from the
  // doctor's own history; pending ones only through Cancelar.
  const handleRemove = async (requestId: string) => {
    setActionId(requestId);
    try {
      await shiftSwapApi.deleteHistory(requestId);
      setRequests((current) => current.filter((request) => request.id !== requestId));
    } catch (error: unknown) {
      showToast('error', 'Erro ao remover do histórico', error instanceof Error ? error.message : undefined);
    } finally {
      setActionId(null);
    }
  };

  const completedRequests = requests.filter((request) => !isPendingStatus(request.status));

  const handleClearCompleted = async () => {
    if (completedRequests.length === 0) return;
    setIsClearing(true);
    const results = await Promise.allSettled(
      completedRequests.map((request) => shiftSwapApi.deleteHistory(request.id))
    );
    // Only drop what was really deleted, otherwise failures would reappear on reload.
    const removedIds = new Set(
      completedRequests.filter((_, index) => results[index].status === 'fulfilled').map((request) => request.id)
    );
    setRequests((current) => current.filter((request) => !removedIds.has(request.id)));
    const failed = completedRequests.length - removedIds.size;
    if (failed > 0) {
      showToast('error', 'Erro parcial', `${failed} registro(s) não puderam ser removidos.`);
    }
    setIsClearing(false);
  };

  return (
    <DashboardLayout requiredRole="doctor">
      <div className="mx-auto max-w-7xl pb-20">
        <header className="mb-8 space-y-3">
          <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-widest text-[#76849f]">
            <ArrowLeftRight size={16} />
            Troca de Plantão
          </div>
          <h1 className="text-4xl font-black tracking-tight text-[#041329] dark:text-white md:text-5xl">
            Solicitar troca
          </h1>
          <p className="max-w-2xl text-sm font-semibold leading-relaxed text-[#44474d] dark:text-slate-300">
            Selecione um plantão futuro e escolha um substituto elegível da equipe vinculada ao slot.
          </p>
        </header>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
          <form onSubmit={handleSubmit} className="space-y-6">
            <section className="rounded-2xl bg-white p-5 shadow-sm dark:bg-[#0d1c32] md:p-6">
              <h2 className="mb-4 text-base font-black text-[#041329] dark:text-white">
                Plantões disponíveis
              </h2>
              {isLoadingSlots ? (
                <div className="space-y-3">
                  {[0, 1, 2].map((item) => (
                    <div key={item} className="h-16 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/10" />
                  ))}
                </div>
              ) : slotsError ? (
                <ErrorState message={slotsError} onRetry={loadSlots} />
              ) : slots.length === 0 ? (
                <EmptyState message="Você não possui plantões futuros disponíveis para troca." />
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {slots.map((slot) => (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => handleSelectSlot(slot)}
                      className={`rounded-2xl border p-4 text-left transition ${
                        selectedSlot?.id === slot.id
                          ? 'border-[#E9C349] bg-[#E9C349]/10'
                          : 'border-slate-200 bg-[#f7f9fb] hover:border-slate-300 dark:border-white/10 dark:bg-[#041329]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <Calendar size={18} className="mt-0.5 shrink-0 text-[#E9C349]" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-black text-[#041329] dark:text-white">
                            {formatSlot(slot)}
                          </p>
                          <p className="mt-1 truncate text-xs font-semibold text-[#76849f]">
                            {slot.teamName ?? 'Sem equipe'} · {slot.sectorName ?? 'Sem setor'}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {selectedSlot && (
              <section className="rounded-2xl bg-white p-5 shadow-sm dark:bg-[#0d1c32] md:p-6">
                <h2 className="mb-4 text-base font-black text-[#041329] dark:text-white">
                  Substitutos elegíveis
                </h2>
                {isLoadingCandidates ? (
                  <div className="flex items-center gap-3 py-8 text-sm font-bold text-[#76849f]">
                    <Loader size={18} className="animate-spin text-[#00dce5]" />
                    Carregando candidatos...
                  </div>
                ) : candidatesError ? (
                  <div className="rounded-2xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 p-4 text-sm font-bold text-[#ba1a1a]">
                    {candidatesError}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {eligibleCandidates.length === 0 && (
                      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-300">
                        Não há substitutos elegíveis para a equipe deste plantão.
                      </div>
                    )}
                    {candidates.length > 0 && (
                      <label className="relative block">
                        <span className="sr-only">Buscar colega pelo nome</span>
                        <Search
                          size={16}
                          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#76849f]"
                        />
                        <input
                          type="search"
                          value={candidateQuery}
                          onChange={(event) => setCandidateQuery(event.target.value)}
                          placeholder="Buscar colega pelo nome"
                          autoComplete="off"
                          className="w-full rounded-2xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-base font-semibold text-[#041329] placeholder:text-[#76849f] focus:border-[#00dce5] focus:outline-none dark:border-white/10 dark:bg-[#041329] dark:text-white sm:text-sm"
                        />
                      </label>
                    )}
                    {candidates.length > 0 && visibleCandidates.length === 0 && (
                      <p className="rounded-2xl border border-dashed border-slate-200 p-4 text-sm font-semibold text-[#76849f] dark:border-white/10">
                        Nenhum colega encontrado com &ldquo;{candidateQuery.trim()}&rdquo;.
                      </p>
                    )}
                    {visibleCandidates.map((candidate) => (
                      <CandidateCard
                        key={candidate.doctorId}
                        candidate={candidate}
                        isSelected={selectedCandidate?.doctorId === candidate.doctorId}
                        onSelect={() => setSelectedCandidate(candidate)}
                      />
                    ))}
                  </div>
                )}

                <label className="mt-5 block">
                  <span className="text-xs font-black uppercase tracking-widest text-[#76849f]">
                    Motivo
                  </span>
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={500}
                    rows={3}
                    className="mt-2 w-full resize-none rounded-2xl border border-slate-200 bg-[#f7f9fb] px-4 py-3 text-sm font-semibold text-[#041329] outline-none transition focus:border-[#E9C349] dark:border-white/10 dark:bg-[#041329] dark:text-white"
                    placeholder="Motivo da solicitação"
                  />
                </label>

                <button
                  type="submit"
                  disabled={
                    !selectedCandidate?.doctorId ||
                    !selectedCandidate.eligible ||
                    !selectedCandidate.isAvailable ||
                    isSubmitting
                  }
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#041329] px-5 py-3 text-xs font-black uppercase tracking-widest text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#E9C349] dark:text-[#041329]"
                >
                  {isSubmitting ? <Loader size={16} className="animate-spin" /> : <Send size={16} />}
                  Enviar solicitação
                </button>
              </section>
            )}
          </form>

          <aside className="rounded-2xl bg-white p-5 shadow-sm dark:bg-[#0d1c32] md:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-black text-[#041329] dark:text-white">
                Minhas solicitações
              </h2>
              {completedRequests.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearCompleted}
                  disabled={isClearing}
                  title={`Limpar ${completedRequests.length} concluída${completedRequests.length !== 1 ? 's' : ''}`}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 px-3 py-2 text-[11px] font-black uppercase tracking-widest text-[#ba1a1a] transition hover:bg-[#ba1a1a]/15 disabled:opacity-50"
                >
                  {isClearing ? <Loader size={12} className="animate-spin" /> : <Trash2 size={12} />}
                  Limpar
                </button>
              )}
            </div>
            {isLoadingRequests ? (
              <div className="space-y-3">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="h-24 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/10" />
                ))}
              </div>
            ) : requestsError ? (
              <ErrorState message={requestsError} onRetry={loadRequests} />
            ) : requests.length === 0 ? (
              <EmptyState message="Você ainda não possui solicitações de troca." />
            ) : (
              <div className="space-y-3">
                {requests.map((request) => (
                  <article
                    key={request.id}
                    className="rounded-2xl border border-slate-200 bg-[#f7f9fb] p-4 dark:border-white/10 dark:bg-[#041329]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-black text-[#041329] dark:text-white">
                          {formatRequestSlot(request)}
                        </p>
                        <p className="mt-1 truncate text-xs font-semibold text-[#76849f]">
                          {request.targetName ?? `Médico ...${request.targetId.slice(-6)}`}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-amber-700">
                        {STATUS_LABELS[request.status]}
                      </span>
                    </div>
                    {request.reason && (
                      <p className="mt-3 break-words text-xs font-semibold leading-relaxed text-[#44474d] line-clamp-3 dark:text-slate-300">
                        {request.reason}
                      </p>
                    )}
                    {isPendingStatus(request.status) && (
                      <button
                        type="button"
                        onClick={() => handleCancel(request.id)}
                        disabled={actionId === request.id}
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 px-4 py-2.5 text-xs font-black uppercase tracking-widest text-[#ba1a1a] transition hover:bg-[#ba1a1a]/10 disabled:opacity-50"
                      >
                        {actionId === request.id ? (
                          <Loader size={14} className="animate-spin" />
                        ) : (
                          <XCircle size={14} />
                        )}
                        Cancelar
                      </button>
                    )}
                    {!isPendingStatus(request.status) && (
                      <button
                        type="button"
                        onClick={() => handleRemove(request.id)}
                        disabled={actionId === request.id}
                        title="Remover do histórico"
                        className="ml-auto mt-3 flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-black uppercase tracking-widest text-[#76849f] transition hover:bg-[#ba1a1a]/5 hover:text-[#ba1a1a] disabled:opacity-50"
                      >
                        {actionId === request.id ? (
                          <Loader size={12} className="animate-spin" />
                        ) : (
                          <Trash2 size={12} />
                        )}
                        Remover
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>
    </DashboardLayout>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 p-4 md:flex-row md:items-center">
      <AlertCircle size={18} className="shrink-0 text-[#ba1a1a]" />
      <p className="min-w-0 flex-1 break-words text-sm font-bold text-[#ba1a1a]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-xl bg-[#ba1a1a] px-4 py-2 text-xs font-black uppercase tracking-widest text-white"
      >
        Tentar novamente
      </button>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-[#f7f9fb] px-4 py-10 text-center dark:bg-[#041329]">
      <ArrowLeftRight size={24} className="text-[#76849f]" />
      <p className="max-w-sm text-sm font-black text-[#041329] dark:text-white">{message}</p>
    </div>
  );
}
