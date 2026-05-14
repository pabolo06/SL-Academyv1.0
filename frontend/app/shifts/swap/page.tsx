'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeftRight, Calendar, User, CheckCircle, XCircle,
  Clock, Loader, AlertCircle, Send, Trash2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAuth } from '@/lib/hooks/useAuth';
import { scheduleApi, shiftSwapApi } from '@/lib/api';
import { ScheduleSlot, ShiftSwapRequest, SwapStatus } from '@/types';
import { useToast } from '@/components/Toast';

const SHIFT_LABELS: Record<string, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  night: 'Noite',
};

const SHIFT_COLORS: Record<string, string> = {
  morning: '#E9C349',
  afternoon: '#ba1a1a',
  night: '#00dce5',
};

const PENDING_STATUSES: SwapStatus[] = ['PENDING_PEER', 'PENDING_MANAGER'];

const STATUS_STYLES: Record<SwapStatus, string> = {
  PENDING_PEER:    'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  PENDING_MANAGER: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  APPROVED_MANUAL: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  APPROVED_AUTO:   'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  REJECTED:        'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  CANCELLED:       'bg-slate-100 text-slate-500 dark:bg-slate-700/30 dark:text-slate-400',
};

const STATUS_LABELS: Record<SwapStatus, string> = {
  PENDING_PEER:    'Aguard. par',
  PENDING_MANAGER: 'Pendente',
  APPROVED_MANUAL: 'Aprovada',
  APPROVED_AUTO:   'Auto-aprovada',
  REJECTED:        'Rejeitada',
  CANCELLED:       'Cancelada',
};

function StatusIcon({ status }: { status: SwapStatus }) {
  if (status === 'APPROVED_MANUAL' || status === 'APPROVED_AUTO') return <CheckCircle size={14} />;
  if (status === 'REJECTED' || status === 'CANCELLED') return <XCircle size={14} />;
  return <Clock size={14} />;
}

function formatSlotDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

interface DoctorInfo {
  id: string;
  full_name: string;
}

export default function ShiftSwapPage() {
  const { user } = useAuth();
  const { showToast } = useToast();

  // Form state
  const [slots, setSlots] = useState<ScheduleSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<ScheduleSlot | null>(null);
  const [availableDoctors, setAvailableDoctors] = useState<DoctorInfo[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<DoctorInfo | null>(null);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Loading / error states
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [doctorsLoading, setDoctorsLoading] = useState(false);
  const [doctorsError, setDoctorsError] = useState<string | null>(null);

  // History
  const [requests, setRequests] = useState<ShiftSwapRequest[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const loadSlots = useCallback(async () => {
    if (!user || user.role !== 'doctor') return;
    setSlotsLoading(true);
    setSlotsError(null);
    try {
      const data = await scheduleApi.getMyShifts();
      const future = data.filter((s) => s.slot_date >= today);
      setSlots(future);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Erro ao carregar plantões';
      setSlotsError(msg);
    } finally {
      setSlotsLoading(false);
    }
  }, [user, today]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const data = await shiftSwapApi.getMyRequests();
      setRequests(data);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Erro ao carregar histórico';
      setHistoryError(msg);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSlots();
    loadHistory();
  }, [loadSlots, loadHistory]);

  const handleSelectSlot = async (slot: ScheduleSlot) => {
    setSelectedSlot(slot);
    setSelectedTarget(null);
    setAvailableDoctors([]);
    setDoctorsError(null);
    setDoctorsLoading(true);
    try {
      const doctors = await shiftSwapApi.getAvailableDoctors(slot.id);
      setAvailableDoctors(doctors);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Erro ao buscar médicos disponíveis';
      setDoctorsError(msg);
    } finally {
      setDoctorsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlot || !selectedTarget) return;

    // Duplicate request guard
    const hasPending = requests.some(
      (r) => r.slot_id === selectedSlot.id && PENDING_STATUSES.includes(r.status)
    );
    if (hasPending) {
      showToast('error', 'Solicitação duplicada', 'Já existe uma solicitação pendente para este plantão');
      return;
    }

    setIsSubmitting(true);
    try {
      await shiftSwapApi.createRequest({
        slot_id: selectedSlot.id,
        target_id: selectedTarget.id,
        reason: reason.trim() || undefined,
      });
      showToast('success', 'Solicitação enviada', 'Sua solicitação de troca foi enviada com sucesso.');
      setSelectedSlot(null);
      setSelectedTarget(null);
      setAvailableDoctors([]);
      setReason('');
      await loadHistory();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao enviar solicitação';
      showToast('error', 'Erro ao enviar', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleWithdraw = async (id: string) => {
    try {
      await shiftSwapApi.withdraw(id);
      showToast('success', 'Solicitação cancelada', 'A solicitação foi retirada com sucesso.');
      setRequests((prev) => prev.filter((r) => r.id !== id));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao cancelar solicitação';
      showToast('error', 'Erro', msg);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await shiftSwapApi.deleteHistory(id);
      setRequests((prev) => prev.filter((r) => r.id !== id));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao excluir';
      showToast('error', 'Erro ao excluir', msg);
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearCompleted = async () => {
    const completed = requests.filter((r) => !PENDING_STATUSES.includes(r.status));
    if (completed.length === 0) return;
    setClearingAll(true);
    const results = await Promise.allSettled(
      completed.map((r) => shiftSwapApi.deleteHistory(r.id))
    );
    const failed = results.filter((r) => r.status === 'rejected').length;
    setRequests((prev) => prev.filter((r) => PENDING_STATUSES.includes(r.status)));
    if (failed > 0) {
      showToast('error', 'Erro parcial', `${failed} registro(s) não puderam ser removidos.`);
    }
    setClearingAll(false);
  };

  const completedCount = requests.filter((r) => !PENDING_STATUSES.includes(r.status)).length;

  return (
    <DashboardLayout requiredRole="doctor">
      <div className="max-w-7xl mx-auto pb-24">

        {/* Header */}
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5 }}
          className="mb-8 md:mb-12 space-y-4"
        >
          <div className="flex items-center gap-3">
            <div className="w-1.5 h-6 bg-[#E9C349] rounded-full shadow-[0_0_10px_rgba(233,195,73,0.5)]" />
            <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest flex items-center gap-2">
              <ArrowLeftRight size={14} /> Troca de Plantão
            </span>
          </div>
          <h1 className="text-5xl md:text-6xl font-black text-[#041329] dark:text-white tracking-tighter">
            Solicitar <span className="text-[#E9C349]">Troca</span>
          </h1>
          <p className="text-sm font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed max-w-2xl">
            Selecione um dos seus plantões futuros e indique o médico com quem deseja realizar a troca. A solicitação será enviada para aprovação gerencial.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">

          {/* LEFT COLUMN: Form */}
          <div className="space-y-6">

            {/* Step 1: Select slot */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05 }}
              className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-10 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5"
            >
              <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 rounded-2xl bg-[#E9C349] flex items-center justify-center">
                  <span className="text-sm font-black text-[#041329]">1</span>
                </div>
                <div>
                  <h2 className="text-base font-black text-[#041329] dark:text-white tracking-tight">Escolha o plantão</h2>
                  <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Seus turnos futuros</p>
                </div>
              </div>

              {slotsLoading ? (
                <div className="flex items-center justify-center py-12 gap-3">
                  <Loader size={24} className="text-[#E9C349] animate-spin" />
                  <span className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Carregando plantões...</span>
                </div>
              ) : slotsError ? (
                <div className="flex items-center gap-4 p-5 bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 rounded-2xl">
                  <AlertCircle size={20} className="text-[#ba1a1a] flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <span className="text-sm font-semibold text-[#ba1a1a]">{slotsError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={loadSlots}
                    className="flex-shrink-0 px-4 py-2 bg-[#ba1a1a] text-white rounded-xl text-xs font-black uppercase tracking-widest hover:opacity-90 transition-all"
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : slots.length === 0 ? (
                <div className="flex flex-col items-center gap-4 py-12 text-center">
                  <div className="w-16 h-16 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center">
                    <Calendar size={28} className="text-[#76849f]" />
                  </div>
                  <p className="text-sm font-black text-[#041329] dark:text-white">Nenhum plantão futuro</p>
                  <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400 max-w-xs">Você não possui plantões futuros disponíveis para solicitar troca.</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                  {slots.map((slot) => {
                    const color = SHIFT_COLORS[slot.shift] ?? '#76849f';
                    const label = SHIFT_LABELS[slot.shift] ?? slot.shift;
                    const isSelected = selectedSlot?.id === slot.id;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => handleSelectSlot(slot)}
                        className={`w-full text-left flex items-center gap-4 p-4 rounded-2xl border transition-all ${
                          isSelected
                            ? 'border-[#E9C349]/50 bg-[#E9C349]/10 dark:bg-[#E9C349]/5'
                            : 'border-transparent bg-[#f7f9fb] dark:bg-[#041329] hover:border-slate-200 dark:hover:border-white/10'
                        }`}
                      >
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                          style={{ backgroundColor: `${color}20`, color }}
                        >
                          <Calendar size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-black text-[#041329] dark:text-white truncate capitalize">
                            {formatSlotDate(slot.slot_date)}
                          </p>
                          <p className="text-xs font-bold uppercase tracking-widest" style={{ color }}>
                            {label}
                          </p>
                        </div>
                        {isSelected && (
                          <CheckCircle size={18} className="text-[#E9C349] flex-shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </motion.div>

            {/* Step 2: Select doctor */}
            <AnimatePresence>
              {selectedSlot && (
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ delay: 0.05 }}
                  className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-10 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5"
                >
                  <div className="flex items-center gap-4 mb-6">
                    <div className="w-10 h-10 rounded-2xl bg-[#00dce5] flex items-center justify-center">
                      <span className="text-sm font-black text-[#041329]">2</span>
                    </div>
                    <div>
                      <h2 className="text-base font-black text-[#041329] dark:text-white tracking-tight">Escolha o médico</h2>
                      <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Disponíveis para troca</p>
                    </div>
                  </div>

                  {doctorsLoading ? (
                    <div className="flex items-center justify-center py-10 gap-3">
                      <Loader size={22} className="text-[#00dce5] animate-spin" />
                      <span className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Buscando médicos...</span>
                    </div>
                  ) : doctorsError ? (
                    <div className="flex items-center gap-4 p-5 bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 rounded-2xl">
                      <AlertCircle size={20} className="text-[#ba1a1a] flex-shrink-0" />
                      <span className="text-sm font-semibold text-[#ba1a1a]">{doctorsError}</span>
                    </div>
                  ) : availableDoctors.length === 0 ? (
                    <div className="flex flex-col items-center gap-4 py-10 text-center">
                      <div className="w-14 h-14 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center">
                        <User size={24} className="text-[#76849f]" />
                      </div>
                      <p className="text-sm font-black text-[#041329] dark:text-white">Nenhum médico disponível</p>
                      <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400 max-w-xs">Não há médicos disponíveis para troca neste plantão.</p>
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                      {availableDoctors.map((doc) => {
                        const isSelected = selectedTarget?.id === doc.id;
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() => setSelectedTarget(doc)}
                            className={`w-full text-left flex items-center gap-4 p-4 rounded-2xl border transition-all ${
                              isSelected
                                ? 'border-[#00dce5]/50 bg-[#00dce5]/10 dark:bg-[#00dce5]/5'
                                : 'border-transparent bg-[#f7f9fb] dark:bg-[#041329] hover:border-slate-200 dark:hover:border-white/10'
                            }`}
                          >
                            <div className="w-10 h-10 rounded-xl bg-[#041329]/10 dark:bg-white/10 flex items-center justify-center flex-shrink-0">
                              <User size={18} className="text-[#041329] dark:text-white" />
                            </div>
                            <span className="flex-1 text-sm font-black text-[#041329] dark:text-white truncate">
                              {doc.full_name}
                            </span>
                            {isSelected && (
                              <CheckCircle size={18} className="text-[#00dce5] flex-shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Step 3: Reason + Submit */}
            <AnimatePresence>
              {selectedSlot && selectedTarget && (
                <motion.form
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  onSubmit={handleSubmit}
                  className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-10 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 space-y-6"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-2xl bg-[#041329] dark:bg-white flex items-center justify-center">
                      <span className="text-sm font-black text-white dark:text-[#041329]">3</span>
                    </div>
                    <div>
                      <h2 className="text-base font-black text-[#041329] dark:text-white tracking-tight">Justificativa</h2>
                      <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Opcional</p>
                    </div>
                  </div>

                  {/* Summary */}
                  <div className="bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl p-5 space-y-3 border border-transparent dark:border-white/5">
                    <div className="flex items-center gap-3">
                      <Calendar size={16} className="text-[#E9C349]" />
                      <span className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-wider">
                        {formatSlotDate(selectedSlot.slot_date)} — {SHIFT_LABELS[selectedSlot.shift] ?? selectedSlot.shift}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <User size={16} className="text-[#00dce5]" />
                      <span className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-wider">
                        {selectedTarget.full_name}
                      </span>
                    </div>
                  </div>

                  <div className="relative">
                    <textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Motivo da troca (opcional)..."
                      rows={3}
                      maxLength={500}
                      className="w-full px-5 py-4 bg-[#f7f9fb] dark:bg-[#041329] border border-transparent dark:border-white/5 rounded-2xl text-sm font-semibold text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 ring-[#E9C349]/50 transition-all resize-none"
                    />
                    <span className="absolute bottom-3 right-4 text-[11px] font-bold text-[#76849f] dark:text-slate-500 pointer-events-none">
                      {reason.length}/500
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full flex items-center justify-center gap-3 py-4 bg-[#041329] dark:bg-[#E9C349] text-white dark:text-[#041329] rounded-2xl text-sm font-black uppercase tracking-widest hover:opacity-90 disabled:opacity-50 transition-all shadow-[0_10px_30px_-10px_rgba(4,19,41,0.2)]"
                  >
                    {isSubmitting ? (
                      <Loader size={18} className="animate-spin" />
                    ) : (
                      <Send size={18} />
                    )}
                    {isSubmitting ? 'Enviando...' : 'Enviar Solicitação'}
                  </button>
                </motion.form>
              )}
            </AnimatePresence>
          </div>

          {/* RIGHT COLUMN: History */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-10 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 self-start"
          >
            <div className="flex items-center justify-between mb-6 gap-3">
              <div>
                <h2 className="text-base font-black text-[#041329] dark:text-white tracking-tight">Minhas Solicitações</h2>
                <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Histórico de trocas</p>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {requests.length > 0 && (
                  <span className="px-3 py-1 bg-[#E9C349]/20 text-[#E9C349] text-xs font-black rounded-full">
                    {requests.length}
                  </span>
                )}
                {completedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearCompleted}
                    disabled={clearingAll}
                    title={`Limpar ${completedCount} concluída${completedCount !== 1 ? 's' : ''}`}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-[#ba1a1a]/5 hover:bg-[#ba1a1a]/15 border border-[#ba1a1a]/20 text-[#ba1a1a] rounded-xl text-[11px] font-black uppercase tracking-widest transition-all disabled:opacity-50"
                  >
                    {clearingAll ? (
                      <Loader size={12} className="animate-spin" />
                    ) : (
                      <Trash2 size={12} />
                    )}
                    Limpar
                  </button>
                )}
              </div>
            </div>

            {historyLoading ? (
              <div className="flex items-center justify-center py-12 gap-3">
                <Loader size={22} className="text-[#E9C349] animate-spin" />
                <span className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Carregando...</span>
              </div>
            ) : historyError ? (
              <div className="flex items-center gap-4 p-5 bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 rounded-2xl">
                <AlertCircle size={18} className="text-[#ba1a1a] flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-semibold text-[#ba1a1a]">{historyError}</span>
                </div>
                <button
                  type="button"
                  onClick={loadHistory}
                  className="flex-shrink-0 px-4 py-2 bg-[#ba1a1a] text-white rounded-xl text-xs font-black uppercase tracking-widest hover:opacity-90 transition-all"
                >
                  Tentar novamente
                </button>
              </div>
            ) : requests.length === 0 ? (
              <div className="flex flex-col items-center gap-4 py-12 text-center">
                <div className="w-16 h-16 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center">
                  <ArrowLeftRight size={28} className="text-[#76849f]" />
                </div>
                <p className="text-sm font-black text-[#041329] dark:text-white">Nenhuma solicitação</p>
                <p className="text-xs font-semibold text-[#76849f] dark:text-slate-400 max-w-xs">Você ainda não realizou nenhuma solicitação de troca de plantão.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {requests.map((req, idx) => (
                  <motion.div
                    key={req.id}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className="p-5 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl border border-transparent dark:border-white/5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black uppercase tracking-wider ${STATUS_STYLES[req.status]}`}>
                        <StatusIcon status={req.status} />
                        {STATUS_LABELS[req.status]}
                      </span>
                      <span className="text-[11px] font-bold text-[#76849f] dark:text-slate-400">
                        {new Date(req.created_at).toLocaleDateString('pt-BR')}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-xs text-[#76849f] dark:text-slate-400 font-semibold">
                      <div className="flex items-center gap-2">
                        <Calendar size={12} className="text-[#E9C349] flex-shrink-0" />
                        <span>Plantão: <span className="font-black text-[#041329] dark:text-white">
                          {req.slot_date
                            ? `${new Date(req.slot_date + 'T12:00:00').toLocaleDateString('pt-BR')} · ${SHIFT_LABELS[req.slot_shift ?? ''] ?? req.slot_shift ?? '—'}`
                            : `...${req.slot_id.slice(-8)}`}
                        </span></span>
                      </div>
                      <div className="flex items-center gap-2">
                        <User size={12} className="text-[#00dce5] flex-shrink-0" />
                        <span>Médico alvo: <span className="font-black text-[#041329] dark:text-white">
                          {req.target_name ?? `...${req.target_id.slice(-6)}`}
                        </span></span>
                      </div>
                      {req.reason && (
                        <p className="border-t border-[#e2e8f0] dark:border-white/5 pt-2 mt-2 leading-relaxed line-clamp-2">
                          {req.reason}
                        </p>
                      )}
                    </div>

                    {PENDING_STATUSES.includes(req.status) ? (
                      <button
                        type="button"
                        onClick={() => handleWithdraw(req.id)}
                        className="w-full flex items-center justify-center gap-2 py-2.5 mt-1 text-xs font-black uppercase tracking-widest text-[#ba1a1a] bg-[#ba1a1a]/5 hover:bg-[#ba1a1a]/10 border border-[#ba1a1a]/20 rounded-xl transition-all"
                      >
                        <XCircle size={14} />
                        Cancelar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDelete(req.id)}
                        disabled={deletingId === req.id}
                        title="Remover do histórico"
                        className="flex items-center justify-center gap-1.5 self-end py-1.5 px-3 mt-1 text-[11px] font-black uppercase tracking-widest text-[#76849f] hover:text-[#ba1a1a] bg-transparent hover:bg-[#ba1a1a]/5 rounded-xl transition-all disabled:opacity-50"
                      >
                        {deletingId === req.id ? (
                          <Loader size={12} className="animate-spin" />
                        ) : (
                          <Trash2 size={12} />
                        )}
                        Remover
                      </button>
                    )}
                  </motion.div>
                ))}
              </div>
            )}
          </motion.div>

        </div>
      </div>
    </DashboardLayout>
  );
}
