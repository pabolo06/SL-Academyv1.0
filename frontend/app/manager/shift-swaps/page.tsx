'use client';

export const dynamic = 'force-dynamic';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  CheckCircle,
  Loader,
  RefreshCw,
  User,
  XCircle,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useToast } from '@/components/Toast';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { shiftSwapApi } from '@/lib/api';
import { useShiftSwapRealtime } from '@/lib/hooks/useShiftSwapRealtime';
import { ShiftSwapRequest } from '@/types';

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  cinderela: 'Cinderela',
  night: 'Noite',
};

function personLabel(name: string | null | undefined, id: string) {
  return name?.trim() || `Médico ...${id.slice(-6)}`;
}

function formatDate(date?: string | null) {
  if (!date) return 'Data não informada';
  return new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR');
}

function formatShift(request: ShiftSwapRequest) {
  const shift = request.shiftType ?? request.slotShift;
  return shift ? SHIFT_LABELS[shift] ?? shift : 'Turno não informado';
}

function RequestDetails({ request }: { request: ShiftSwapRequest }) {
  return (
    <div className="space-y-2 text-xs font-semibold text-[#44474d] dark:text-slate-300">
      <Detail label="Solicitante" value={personLabel(request.requesterName, request.requesterId)} />
      <Detail label="Substituto" value={personLabel(request.targetName, request.targetId)} />
      <Detail label="Data" value={formatDate(request.slotDate)} />
      <Detail label="Turno" value={formatShift(request)} />
      <Detail label="Equipe" value={request.teamName ?? 'Equipe não informada'} />
      <Detail label="Setor" value={request.sectorName ?? 'Setor não informado'} />
      <Detail label="Motivo" value={request.reason?.trim() || 'Sem motivo informado'} multiline />
    </div>
  );
}

function Detail({
  label,
  value,
  multiline = false,
}: {
  label: string;
  value: string;
  multiline?: boolean;
}) {
  return (
    <div className={multiline ? 'space-y-1' : 'grid grid-cols-[92px_minmax(0,1fr)] gap-2'}>
      <span className="text-[10px] font-black uppercase tracking-widest text-[#76849f]">
        {label}
      </span>
      <span className={multiline ? 'block break-words leading-relaxed' : 'truncate'}>{value}</span>
    </div>
  );
}

export default function ManagerShiftSwapsPage() {
  const { user } = useAuthContext();
  const { showToast } = useToast();

  const [requests, setRequests] = useState<ShiftSwapRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  useShiftSwapRealtime({ hospitalId: user?.hospital_id, enabled: user?.role === 'manager' });

  const loadRequests = useCallback(async () => {
    if (!user || user.role !== 'manager') return;
    setIsLoading(true);
    setError(null);
    try {
      setRequests(await shiftSwapApi.getPending());
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : 'Erro ao carregar solicitações.');
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const handleApprove = async (requestId: string) => {
    setApprovingId(requestId);
    try {
      await shiftSwapApi.approve(requestId);
      setRequests((current) => current.filter((request) => request.id !== requestId));
      showToast('success', 'Troca aprovada com sucesso.');
    } catch (approveError: unknown) {
      showToast(
        'error',
        'Erro ao aprovar troca',
        approveError instanceof Error ? approveError.message : undefined
      );
    } finally {
      setApprovingId(null);
    }
  };

  const openReject = (requestId: string) => {
    setRejectId(requestId);
    setRejectReason('');
  };

  const handleReject = async () => {
    if (!rejectId || !rejectReason.trim()) return;
    setRejectingId(rejectId);
    try {
      await shiftSwapApi.reject(rejectId, rejectReason.trim());
      setRequests((current) => current.filter((request) => request.id !== rejectId));
      setRejectId(null);
      setRejectReason('');
      showToast('success', 'Troca recusada.');
    } catch (rejectError: unknown) {
      showToast(
        'error',
        'Erro ao recusar troca',
        rejectError instanceof Error ? rejectError.message : undefined
      );
    } finally {
      setRejectingId(null);
    }
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="mx-auto max-w-7xl pb-20">
        <header className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-widest text-[#76849f]">
              <ArrowLeftRight size={16} />
              Fila gerencial
            </div>
            <h1 className="text-4xl font-black tracking-tight text-[#041329] dark:text-white md:text-5xl">
              Trocas de Plantão
            </h1>
            <p className="max-w-2xl text-sm font-semibold leading-relaxed text-[#44474d] dark:text-slate-300">
              Aprove ou recuse solicitações pendentes considerando equipe, setor e motivo informado.
            </p>
          </div>
          <button
            type="button"
            onClick={loadRequests}
            disabled={isLoading}
            className="flex items-center justify-center gap-2 rounded-2xl bg-white px-5 py-3 text-xs font-black uppercase tracking-widest text-[#041329] shadow-sm transition hover:bg-[#f7f9fb] disabled:opacity-50 dark:bg-[#0d1c32] dark:text-white"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </header>

        {error && (
          <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 p-4 md:flex-row md:items-center">
            <AlertCircle size={18} className="shrink-0 text-[#ba1a1a]" />
            <p className="min-w-0 flex-1 break-words text-sm font-bold text-[#ba1a1a]">{error}</p>
            <button
              type="button"
              onClick={loadRequests}
              className="rounded-xl bg-[#ba1a1a] px-4 py-2 text-xs font-black uppercase tracking-widest text-white"
            >
              Tentar novamente
            </button>
          </div>
        )}

        <section className="rounded-2xl bg-white p-4 shadow-sm dark:bg-[#0d1c32] md:p-6">
          {isLoading ? (
            <LoadingRows />
          ) : requests.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-[#f7f9fb] px-4 py-16 text-center dark:bg-[#041329]">
              <CheckCircle size={28} className="text-emerald-500" />
              <p className="text-sm font-black text-[#041329] dark:text-white">
                Não há solicitações de troca pendentes.
              </p>
            </div>
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10 md:block">
                <table className="w-full table-fixed">
                  <thead className="bg-[#f7f9fb] dark:bg-[#041329]">
                    <tr className="text-left text-[10px] font-black uppercase tracking-widest text-[#76849f]">
                      <th className="w-[18%] px-4 py-3">Solicitante</th>
                      <th className="w-[18%] px-4 py-3">Substituto</th>
                      <th className="w-[14%] px-4 py-3">Plantão</th>
                      <th className="w-[18%] px-4 py-3">Equipe/Setor</th>
                      <th className="w-[18%] px-4 py-3">Motivo</th>
                      <th className="w-[14%] px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                    {requests.map((request) => (
                      <tr key={request.id} className="align-top">
                        <td className="px-4 py-4">
                          <CellIcon icon={<User size={14} />} value={personLabel(request.requesterName, request.requesterId)} />
                        </td>
                        <td className="px-4 py-4">
                          <CellIcon icon={<User size={14} />} value={personLabel(request.targetName, request.targetId)} />
                        </td>
                        <td className="px-4 py-4">
                          <CellIcon icon={<Calendar size={14} />} value={`${formatDate(request.slotDate)} · ${formatShift(request)}`} />
                        </td>
                        <td className="px-4 py-4">
                          <p className="truncate text-sm font-black text-[#041329] dark:text-white">
                            {request.teamName ?? 'Equipe não informada'}
                          </p>
                          <p className="mt-1 truncate text-xs font-semibold text-[#76849f]">
                            {request.sectorName ?? 'Setor não informado'}
                          </p>
                        </td>
                        <td className="px-4 py-4">
                          <p className="line-clamp-3 break-words text-xs font-semibold leading-relaxed text-[#44474d] dark:text-slate-300">
                            {request.reason?.trim() || 'Sem motivo informado'}
                          </p>
                        </td>
                        <td className="px-4 py-4">
                          <ActionButtons
                            request={request}
                            approvingId={approvingId}
                            rejectingId={rejectingId}
                            onApprove={handleApprove}
                            onReject={openReject}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-3 md:hidden">
                {requests.map((request) => (
                  <article
                    key={request.id}
                    className="rounded-2xl border border-slate-200 bg-[#f7f9fb] p-4 dark:border-white/10 dark:bg-[#041329]"
                  >
                    <RequestDetails request={request} />
                    <div className="mt-4">
                      <ActionButtons
                        request={request}
                        approvingId={approvingId}
                        rejectingId={rejectingId}
                        onApprove={handleApprove}
                        onReject={openReject}
                      />
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>

        {rejectId && (
          <div className="fixed inset-0 z-50 flex items-end bg-black/40 p-4 md:items-center md:justify-center">
            <div className="w-full rounded-2xl bg-white p-5 shadow-xl dark:bg-[#0d1c32] md:max-w-lg">
              <h2 className="text-lg font-black text-[#041329] dark:text-white">Recusar troca</h2>
              <p className="mt-1 text-sm font-semibold text-[#76849f]">
                Informe o motivo para registrar a decisão gerencial.
              </p>
              <textarea
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                rows={4}
                maxLength={500}
                className="mt-4 w-full resize-none rounded-2xl border border-slate-200 bg-[#f7f9fb] px-4 py-3 text-sm font-semibold text-[#041329] outline-none focus:border-[#ba1a1a] dark:border-white/10 dark:bg-[#041329] dark:text-white"
                placeholder="Motivo da recusa"
              />
              <div className="mt-4 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setRejectId(null)}
                  disabled={rejectingId === rejectId}
                  className="rounded-2xl border border-slate-200 px-4 py-3 text-xs font-black uppercase tracking-widest text-[#76849f] dark:border-white/10"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleReject}
                  disabled={!rejectReason.trim() || rejectingId === rejectId}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-[#ba1a1a] px-4 py-3 text-xs font-black uppercase tracking-widest text-white disabled:opacity-50"
                >
                  {rejectingId === rejectId ? <Loader size={14} className="animate-spin" /> : <XCircle size={14} />}
                  Recusar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

function CellIcon({ icon, value }: { icon: React.ReactNode; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-[#76849f]">{icon}</span>
      <span className="truncate text-sm font-black text-[#041329] dark:text-white">{value}</span>
    </div>
  );
}

function ActionButtons({
  request,
  approvingId,
  rejectingId,
  onApprove,
  onReject,
}: {
  request: ShiftSwapRequest;
  approvingId: string | null;
  rejectingId: string | null;
  onApprove: (requestId: string) => void;
  onReject: (requestId: string) => void;
}) {
  return (
    <div className="grid gap-2 md:grid-cols-1">
      <button
        type="button"
        onClick={() => onApprove(request.id)}
        disabled={approvingId === request.id || rejectingId === request.id}
        className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-black uppercase tracking-widest text-white transition hover:bg-emerald-700 disabled:opacity-50"
      >
        {approvingId === request.id ? <Loader size={14} className="animate-spin" /> : <CheckCircle size={14} />}
        Aprovar
      </button>
      <button
        type="button"
        onClick={() => onReject(request.id)}
        disabled={approvingId === request.id || rejectingId === request.id}
        className="flex items-center justify-center gap-2 rounded-xl border border-[#ba1a1a]/20 bg-[#ba1a1a]/5 px-3 py-2.5 text-xs font-black uppercase tracking-widest text-[#ba1a1a] transition hover:bg-[#ba1a1a]/10 disabled:opacity-50"
      >
        <XCircle size={14} />
        Recusar
      </button>
    </div>
  );
}

function LoadingRows() {
  return (
    <div className="space-y-3">
      {[0, 1, 2, 3, 4].map((item) => (
        <div key={item} className="grid gap-3 rounded-2xl border border-slate-200 p-4 dark:border-white/10 md:grid-cols-6">
          {[0, 1, 2, 3, 4, 5].map((cell) => (
            <div key={cell} className="h-8 animate-pulse rounded-xl bg-slate-100 dark:bg-white/10" />
          ))}
        </div>
      ))}
    </div>
  );
}
