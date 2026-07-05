'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeftRight, CheckCircle, XCircle, Clock,
  Loader, AlertCircle, RefreshCw, User, Calendar,
  AlertTriangle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { DashboardLayout } from '@/components/DashboardLayout';
import { shiftSwapApi } from '@/lib/api';
import { ShiftSwapRequest, SwapConstraintWarning } from '@/types';
import { useToast } from '@/components/Toast';
import { useAuthContext } from '@/lib/contexts/AuthContext';
import { useShiftSwapRealtime } from '@/lib/hooks/useShiftSwapRealtime';

const CONSTRAINT_LABELS: Record<string, string> = {
  TARGET_CONFLICT: 'Conflito de Horário',
  REST_VIOLATION: 'Descanso < 11h',
  WORKLOAD_EXCEEDED: 'Carga Alta',
  ROLE_MISMATCH: 'Função Incompatível',
  SPECIALTY_MISMATCH: 'Especialidade Diferente',
  UNKNOWN_SHIFT: 'Turno Desconhecido',
  VALIDATION_ERROR: 'Erro de Validação',
};

// Only these codes are hard business-rule violations that block approval.
// VALIDATION_ERROR is a transient infrastructure failure — the backend
// re-validates on approve, so we don't disable the button for it.
const HARD_BLOCK_CODES = new Set([
  'TARGET_CONFLICT',
  'REST_VIOLATION',
  'ROLE_MISMATCH',
  'SLOT_NOT_FOUND',
]);

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  night: 'Noite',
};

function shortId(id: string) {
  return `Médico ...${id.slice(-6)}`;
}

function getPersonLabel(name: string | null | undefined, id: string) {
  return name?.trim() || shortId(id);
}

function formatSlot(req: ShiftSwapRequest) {
  const date = req.slotDate
    ? new Date(`${req.slotDate}T00:00:00`).toLocaleDateString('pt-BR')
    : null;
  const shift = req.slotShift ? SHIFT_LABELS[req.slotShift] ?? req.slotShift : null;

  if (date && shift) return `${date} · ${shift}`;
  if (date) return date;
  if (shift) return shift;
  return `Plantão ...${req.slotId.slice(-8)}`;
}

interface RejectState {
  id: string;
  reason: string;
}

export default function ManagerShiftSwapsPage() {
  const { user } = useAuthContext();
  const { showToast } = useToast();

  const [requests, setRequests] = useState<ShiftSwapRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectState, setRejectState] = useState<RejectState | null>(null);
  const [constraintsMap, setConstraintsMap] = useState<Record<string, SwapConstraintWarning[]>>({});
  const [constraintsUnavailable, setConstraintsUnavailable] = useState(false);

  useShiftSwapRealtime({ hospitalId: user?.hospital_id, enabled: true });

  const loadRequests = useCallback(async () => {
    if (!user || user.role !== 'manager') return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await shiftSwapApi.getPending();
      setRequests(data);
      setConstraintsMap({});
      setConstraintsUnavailable(false);
      if (data.length > 0) {
        // Constraint badges are best-effort — failure must not block the main list.
        // The backend re-validates on approve, so an infra error here is non-fatal.
        try {
          const results = await shiftSwapApi.batchConstraints(data.map((r) => r.id));
          const map: Record<string, SwapConstraintWarning[]> = {};
          for (const [id, result] of Object.entries(results)) {
            map[id] = result.warnings ?? [];
          }
          setConstraintsMap(map);
        } catch {
          setConstraintsUnavailable(true);
        }
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Erro ao carregar solicitações';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const handleApprove = async (id: string) => {
    // Optimistic removal
    const idx = requests.findIndex((r) => r.id === id);
    const removed = requests[idx];
    setRequests((prev) => prev.filter((r) => r.id !== id));
    setApprovingId(id);
    try {
      await shiftSwapApi.approve(id);
      showToast('success', 'Troca aprovada', 'A solicitação de troca foi aprovada com sucesso.');
    } catch (e: unknown) {
      // Rollback on failure — restore at original position (guard against double-click duplicates)
      if (removed) {
        setRequests((prev) => {
          if (prev.some((r) => r.id === removed.id)) return prev;
          const next = [...prev];
          next.splice(idx, 0, removed);
          return next;
        });
      }
      const msg = e instanceof Error ? e.message : 'Falha ao aprovar';
      showToast('error', 'Erro ao aprovar', msg);
    } finally {
      setApprovingId(null);
    }
  };

  const handleOpenReject = (id: string) => {
    setRejectState({ id, reason: '' });
  };

  const handleCancelReject = () => {
    setRejectState(null);
  };

  const handleConfirmReject = async () => {
    if (!rejectState) return;
    if (!rejectState.reason.trim()) {
      showToast('error', 'Motivo obrigatório', 'Por favor, informe o motivo da rejeição.');
      return;
    }
    const { id, reason } = rejectState;
    setRejectingId(id);
    try {
      await shiftSwapApi.reject(id, reason);
      showToast('success', 'Troca rejeitada', 'A solicitação foi rejeitada.');
      setRequests((prev) => prev.filter((r) => r.id !== id));
      setRejectState(null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao rejeitar';
      showToast('error', 'Erro ao rejeitar', msg);
    } finally {
      setRejectingId(null);
    }
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-7xl mx-auto pb-24">

        {/* Header */}
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5 }}
          className="mb-8 md:mb-12 flex flex-col xl:flex-row xl:items-end justify-between gap-4 md:gap-8"
        >
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-1.5 h-6 bg-[#E9C349] rounded-full shadow-[0_0_10px_rgba(233,195,73,0.5)]" />
              <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest flex items-center gap-2">
                <ArrowLeftRight size={14} /> Gestão de Trocas
              </span>
            </div>
            <div className="flex items-center gap-4">
              <h1 className="text-5xl md:text-6xl font-black text-[#041329] dark:text-white tracking-tighter">
                Trocas de <span className="text-[#E9C349]">Plantão</span>
              </h1>
              {requests.length > 0 && (
                <span className="px-4 py-1.5 bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 text-sm font-black rounded-full">
                  {requests.length} pendente{requests.length !== 1 ? 's' : ''}
                </span>
              )}
            </div>
            <p className="text-sm font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed max-w-2xl">
              Revise e processe as solicitações de troca de plantão enviadas pelos médicos.
            </p>
          </div>

          <button
            onClick={loadRequests}
            disabled={isLoading}
            className="self-start xl:self-auto px-6 py-4 bg-white dark:bg-[#0d1c32] border border-transparent dark:border-white/5 rounded-2xl shadow-[0_10px_30px_-10px_rgba(4,19,41,0.06)] dark:shadow-none text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest hover:bg-[#f7f9fb] transition-all flex items-center gap-3"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </motion.div>

        {/* Error */}
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8 bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 p-6 rounded-[2rem] flex items-center gap-6 shadow-sm"
          >
            <div className="w-12 h-12 bg-white dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
              <AlertCircle size={24} className="text-[#ba1a1a]" />
            </div>
            <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-wider">{error}</span>
          </motion.div>
        )}

        {/* Content */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-40 space-y-8 bg-white dark:bg-[#0d1c32] rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5">
            <Loader size={48} className="text-[#E9C349] animate-spin" />
            <span className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Carregando solicitações...</span>
          </div>
        ) : requests.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="py-40 bg-white dark:bg-[#0d1c32] rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 flex flex-col items-center text-center space-y-8"
          >
            <div className="w-24 h-24 bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] flex items-center justify-center shadow-inner">
              <CheckCircle size={40} className="text-green-400" />
            </div>
            <div className="space-y-3">
              <p className="text-2xl font-black text-[#041329] dark:text-white tracking-tighter">Nenhuma solicitação pendente</p>
              <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 max-w-xs mx-auto">Todas as solicitações de troca foram processadas.</p>
            </div>
          </motion.div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
            {requests.map((req, idx) => (
              <motion.div
                key={req.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.05 }}
                className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-8 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 flex flex-col gap-5"
              >
                {/* Constraint violations */}
                {constraintsUnavailable ? (
                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full font-black uppercase tracking-widest bg-white/5 text-[#76849f] dark:text-slate-400 border border-white/10">
                      <AlertTriangle size={9} />
                      Avaliação de regras indisponível
                    </span>
                  </div>
                ) : constraintsMap[req.id] && constraintsMap[req.id].length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {constraintsMap[req.id].map((w) => (
                      <span
                        key={w.code}
                        className={`inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full font-black uppercase tracking-widest ${
                          w.severity === 'error'
                            ? 'bg-[#ba1a1a]/10 text-[#ba1a1a] border border-[#ba1a1a]/20'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                        }`}
                      >
                        {w.severity === 'error' ? <XCircle size={9} /> : <AlertTriangle size={9} />}
                        {CONSTRAINT_LABELS[w.code] ?? w.code}
                      </span>
                    ))}
                  </div>
                ) : null}
                {/* Status badge */}
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 text-[11px] font-black uppercase tracking-widest rounded-full">
                    <Clock size={12} />
                    Pendente
                  </span>
                  <span className="text-[11px] font-bold text-[#76849f] dark:text-slate-400">
                    {new Date(req.createdAt).toLocaleDateString('pt-BR')}
                  </span>
                </div>

                {/* Details */}
                <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl p-4 space-y-3 border border-transparent dark:border-white/5">
                  <div className="flex items-center gap-3">
                    <User size={14} className="text-[#E9C349] flex-shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Solicitante</p>
                      <p className="text-sm font-black text-[#041329] dark:text-white truncate">
                        {getPersonLabel(req.requesterName, req.requesterId)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <User size={14} className="text-[#00dce5] flex-shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Médico alvo</p>
                      <p className="text-sm font-black text-[#041329] dark:text-white truncate">
                        {getPersonLabel(req.targetName, req.targetId)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Calendar size={14} className="text-[#76849f] flex-shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Plantão</p>
                      <p className="text-xs font-black text-[#041329] dark:text-white truncate">
                        {formatSlot(req)}
                      </p>
                    </div>
                  </div>
                  {req.reason && (
                    <div className="border-t border-[#e2e8f0] dark:border-white/5 pt-3">
                      <p className="text-[10px] font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest mb-1">Motivo</p>
                      <p className="text-xs font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed line-clamp-3">{req.reason}</p>
                    </div>
                  )}
                </div>

                {/* Inline rejection form */}
                <AnimatePresence>
                  {rejectState?.id === req.id && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="space-y-3 overflow-hidden"
                    >
                      <textarea
                        value={rejectState.reason}
                        onChange={(e) =>
                          setRejectState((prev) => prev ? { ...prev, reason: e.target.value } : prev)
                        }
                        placeholder="Informe o motivo da rejeição..."
                        rows={2}
                        className="w-full px-4 py-3 bg-[#f7f9fb] dark:bg-[#041329] border border-[#ba1a1a]/30 rounded-xl text-sm font-semibold text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 ring-[#ba1a1a]/40 transition-all resize-none"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleConfirmReject}
                          disabled={!rejectState.reason.trim() || rejectingId === req.id}
                          className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-[#ba1a1a] text-white rounded-xl text-xs font-black uppercase tracking-widest hover:opacity-90 disabled:opacity-50 transition-all"
                        >
                          {rejectingId === req.id ? (
                            <Loader size={14} className="animate-spin" />
                          ) : (
                            <XCircle size={14} />
                          )}
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelReject}
                          disabled={rejectingId === req.id}
                          className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-[#f7f9fb] dark:bg-[#041329] text-[#76849f] dark:text-slate-400 rounded-xl text-xs font-black uppercase tracking-widest hover:opacity-90 disabled:opacity-50 transition-all border border-transparent dark:border-white/5"
                        >
                          Cancelar
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Action buttons */}
                {rejectState?.id !== req.id && (
                  <div className="flex gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => handleApprove(req.id)}
                      disabled={
                        approvingId === req.id ||
                        rejectingId === req.id ||
                        (constraintsMap[req.id] ?? []).some((w) => HARD_BLOCK_CODES.has(w.code))
                      }
                      title={
                        (constraintsMap[req.id] ?? []).some((w) => HARD_BLOCK_CODES.has(w.code))
                          ? 'Troca viola regras obrigatórias'
                          : undefined
                      }
                      className="flex-1 flex items-center justify-center gap-2 py-3 bg-green-500 hover:bg-green-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-[0_8px_20px_-8px_rgba(34,197,94,0.4)]"
                    >
                      {approvingId === req.id ? (
                        <Loader size={14} className="animate-spin" />
                      ) : (
                        <CheckCircle size={14} />
                      )}
                      Aprovar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenReject(req.id)}
                      disabled={approvingId === req.id}
                      className="flex-1 flex items-center justify-center gap-2 py-3 bg-[#ba1a1a]/10 hover:bg-[#ba1a1a]/20 text-[#ba1a1a] border border-[#ba1a1a]/20 rounded-2xl text-xs font-black uppercase tracking-widest disabled:opacity-50 transition-all"
                    >
                      <XCircle size={14} />
                      Rejeitar
                    </button>
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
