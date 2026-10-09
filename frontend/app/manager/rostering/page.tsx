'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bot,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Send,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { rosteringApi, scheduleApi, shiftSwapApi, shiftsApi } from '@/lib/api';
import {
  buildRosteringAiContext,
  getScheduleCoverageCells,
  getUncoveredShiftsCount,
  getWeekDays,
  RosteringAiContext,
  SCHEDULE_SHIFTS,
} from '@/lib/schedule-utils';
import { HospitalShift, RosteringChatMessage, Schedule, ScheduleSlot, ShiftSwapRequest, ShiftType } from '@/types';

const SHIFT_LABELS: Record<ShiftType, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  night: 'Noite',
};

const STATUS_LABELS: Record<Schedule['status'], string> = {
  draft: 'Rascunho',
  published: 'Publicada',
};

function formatRosteringContext(context: RosteringAiContext): string {
  return (
    `Contexto operacional da semana: week_start=${context.week_start}; ` +
    `schedule_status=${context.schedule_status}; ` +
    `total_slots=${context.total_slots}; ` +
    `uncovered_shifts_count=${context.uncovered_shifts_count}; ` +
    `pending_swaps_count=${context.pending_swaps_count}.`
  );
}

function getMonday(date: Date): Date {
  const current = new Date(date);
  const day = current.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  current.setDate(current.getDate() + diff);
  current.setHours(0, 0, 0, 0);
  return current;
}

function toWeekString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function formatShortDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function groupSlotsByCell(slots: ScheduleSlot[]): Map<string, ScheduleSlot[]> {
  const grouped = new Map<string, ScheduleSlot[]>();

  for (const slot of slots) {
    const key = `${slot.slotDate}:${slot.shift}`;
    grouped.set(key, [...(grouped.get(key) ?? []), slot]);
  }

  return grouped;
}

function getDoctorLabel(slot: ScheduleSlot): string {
  if (slot.doctorEmail) return slot.doctorEmail;
  return `Profissional ${slot.doctorId.slice(-6)}`;
}

function getDoctorSummary(slots: ScheduleSlot[]): string {
  if (slots.length === 0) return 'Sem cobertura';
  if (slots.length <= 2) return slots.map(getDoctorLabel).join(', ');
  return `${slots.slice(0, 2).map(getDoctorLabel).join(', ')} +${slots.length - 2}`;
}

function WeekSelector({
  weekStart,
  isRefreshing,
  onPrevious,
  onNext,
}: {
  weekStart: string;
  isRefreshing: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const days = getWeekDays(weekStart);

  return (
    <div className="bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl p-4 shadow-[0_18px_35px_-22px_rgba(4,19,41,0.28)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
            Semana selecionada
          </p>
          <p className="mt-1 text-lg font-black text-[#041329] dark:text-white">
            {formatShortDate(days[0])} a {formatShortDate(days[6])}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPrevious}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white border border-[#e2e8f0] dark:border-white/5 hover:border-[#E9C349] transition-colors"
            aria-label="Semana anterior"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            onClick={onNext}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white border border-[#e2e8f0] dark:border-white/5 hover:border-[#E9C349] transition-colors"
            aria-label="Próxima semana"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      {isRefreshing && (
        <p className="mt-3 text-xs font-bold text-[#E9C349] uppercase tracking-widest">
          Atualizando semana selecionada...
        </p>
      )}
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  isMuted,
}: {
  icon: ReactNode;
  label: string;
  value: string | number;
  isMuted?: boolean;
}) {
  return (
    <div className="bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl p-5 shadow-[0_18px_35px_-22px_rgba(4,19,41,0.28)]">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
          {label}
        </p>
        <span className={isMuted ? 'text-[#76849f]' : 'text-[#E9C349]'}>{icon}</span>
      </div>
      <p className="mt-4 text-3xl font-black text-[#041329] dark:text-white tracking-tight">
        {value}
      </p>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-6">
      <div className="h-28 rounded-2xl bg-white/70 dark:bg-white/5 animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-32 rounded-2xl bg-white/70 dark:bg-white/5 animate-pulse" />
        ))}
      </div>
      <div className="h-24 rounded-2xl bg-white/70 dark:bg-white/5 animate-pulse" />
      <div className="h-80 rounded-2xl bg-white/70 dark:bg-white/5 animate-pulse" />
      <div className="h-64 rounded-2xl bg-white/70 dark:bg-white/5 animate-pulse" />
    </div>
  );
}

function SchedulePreview({
  schedule,
  weekStart,
  shiftKeys,
  shiftLabels,
}: {
  schedule: Schedule;
  weekStart: string;
  shiftKeys: readonly ShiftType[];
  shiftLabels: Record<string, string>;
}) {
  const days = getWeekDays(weekStart);
  const grouped = groupSlotsByCell(schedule.slots);

  return (
    <section className="bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl p-5 shadow-[0_18px_35px_-22px_rgba(4,19,41,0.28)]">
      <div className="flex items-center justify-between gap-4 mb-5">
        <div>
          <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
            Prévia compacta
          </p>
          <h2 className="text-xl font-black text-[#041329] dark:text-white">
            Grade semanal
          </h2>
        </div>
        <Calendar size={20} className="text-[#E9C349]" />
      </div>

      <div className="hidden md:grid grid-cols-[120px_repeat(7,minmax(0,1fr))] gap-2">
        <div />
        {days.map((day) => (
          <div
            key={day}
            className="min-h-12 rounded-xl bg-[#f7f9fb] dark:bg-[#041329] px-3 py-2 text-center"
          >
            <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
              {formatShortDate(day)}
            </p>
          </div>
        ))}
        {shiftKeys.map((shift) => (
          <div key={shift} className="contents">
            <div className="min-h-24 rounded-xl bg-[#f7f9fb] dark:bg-[#041329] px-3 py-3 flex items-center">
              <p className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest">
                {shiftLabels[shift] ?? shift}
              </p>
            </div>
            {days.map((day) => {
              const slots = grouped.get(`${day}:${shift}`) ?? [];
              const isCovered = slots.length > 0;

              return (
                <div
                  key={`${day}:${shift}`}
                  className={`min-h-24 rounded-xl border px-3 py-3 ${
                    isCovered
                      ? 'bg-[#f7f9fb] dark:bg-[#041329] border-[#e2e8f0] dark:border-white/5'
                      : 'bg-amber-50 dark:bg-amber-500/5 border-amber-200 dark:border-amber-500/20'
                  }`}
                >
                  <p
                    className={`text-xs font-bold leading-relaxed ${
                      isCovered
                        ? 'text-[#041329] dark:text-white'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {getDoctorSummary(slots)}
                  </p>
                  {slots.length > 1 && (
                    <p className="mt-2 text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
                      {slots.length} profissionais
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="md:hidden space-y-3">
        {days.map((day) => (
          <div key={day} className="rounded-xl bg-[#f7f9fb] dark:bg-[#041329] p-3">
            <p className="text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest mb-3">
              {formatShortDate(day)}
            </p>
            <div className="space-y-2">
              {shiftKeys.map((shift) => {
                const slots = grouped.get(`${day}:${shift}`) ?? [];
                const isCovered = slots.length > 0;

                return (
                  <div
                    key={`${day}:${shift}`}
                    className="flex items-start justify-between gap-3 rounded-lg bg-white dark:bg-[#0d1c32] px-3 py-2 border border-[#e2e8f0] dark:border-white/5"
                  >
                    <span className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
                      {shiftLabels[shift] ?? shift}
                    </span>
                    <span
                      className={`text-xs font-bold text-right ${
                        isCovered
                          ? 'text-[#041329] dark:text-white'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {getDoctorSummary(slots)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function AlertsPanel({
  schedule,
  pendingSwaps,
  scheduleError,
  swapsError,
  shiftKeys,
}: {
  shiftKeys: readonly ShiftType[];
  schedule: Schedule | null;
  pendingSwaps: ShiftSwapRequest[];
  scheduleError: string | null;
  swapsError: string | null;
}) {
  const alerts: string[] = [];

  if (schedule && schedule.slots.length === 0) {
    alerts.push('Esta semana ainda não possui plantões cadastrados.');
    alerts.push('Monte a escala operacional para acompanhar cobertura e pendências.');
  }

  if (schedule && schedule.slots.length > 0) {
    const uncoveredCount = getUncoveredShiftsCount(schedule.weekStart, schedule.slots, shiftKeys);
    if (uncoveredCount > 0 && schedule.status === 'draft') {
      alerts.push('Há turnos sem cobertura nesta escala em rascunho.');
    }
    if (uncoveredCount > 0 && schedule.status === 'published') {
      alerts.push('Há turnos sem cobertura em uma escala publicada.');
    }
  }

  if (pendingSwaps.length > 0) {
    alerts.push(`${pendingSwaps.length} troca${pendingSwaps.length === 1 ? '' : 's'} de plantão pendente${pendingSwaps.length === 1 ? '' : 's'} aguardando revisão.`);
  }

  return (
    <section className="bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl p-5 shadow-[0_18px_35px_-22px_rgba(4,19,41,0.28)]">
      <div className="flex items-center justify-between gap-4 mb-4">
        <div>
          <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
            Alertas acionáveis
          </p>
          <h2 className="text-xl font-black text-[#041329] dark:text-white">
            Pendências operacionais
          </h2>
        </div>
        <ShieldAlert size={20} className="text-[#E9C349]" />
      </div>

      <div className="space-y-3">
        {scheduleError && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/5 px-4 py-3 text-sm font-bold text-rose-700 dark:text-rose-300">
            Não foi possível carregar a escala desta semana. Tente novamente.
          </div>
        )}
        {swapsError && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/5 px-4 py-3 text-sm font-bold text-rose-700 dark:text-rose-300">
            Não foi possível carregar as trocas pendentes.
          </div>
        )}
        {alerts.length === 0 && !scheduleError && !swapsError && (
          <p className="rounded-xl bg-[#f7f9fb] dark:bg-[#041329] px-4 py-3 text-sm font-bold text-[#44474d] dark:text-slate-300">
            Nenhuma pendência crítica encontrada para a visão atual.
          </p>
        )}
        {alerts.map((alert) => (
          <p
            key={alert}
            className="rounded-xl bg-amber-50 dark:bg-amber-500/5 border border-amber-200 dark:border-amber-500/20 px-4 py-3 text-sm font-bold text-amber-800 dark:text-amber-300"
          >
            {alert}
          </p>
        ))}
      </div>

      {(pendingSwaps.length > 0 || swapsError) && (
        <Link
          href="/manager/shift-swaps"
          className="mt-4 inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#041329] dark:bg-white text-white dark:text-[#041329] text-xs font-black uppercase tracking-widest hover:opacity-90 transition-opacity"
        >
          <ArrowLeftRight size={14} />
          Revisar Trocas de Plantão
        </Link>
      )}
    </section>
  );
}

function AiPanel({
  context,
  hasSchedule,
}: {
  context: RosteringAiContext | null;
  hasSchedule: boolean;
}) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<RosteringChatMessage[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isUnavailable, setIsUnavailable] = useState(false);

  useEffect(() => {
    setMessages([]);
    setChatError(null);
    setIsUnavailable(false);
  }, [context?.week_start]);

  const contextMessage: RosteringChatMessage | null = context
    ? { role: 'user', content: formatRosteringContext(context) }
    : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const question = input.trim();
    if (!question || isSending) return;

    const userMessage: RosteringChatMessage = { role: 'user', content: question };
    setInput('');
    setIsSending(true);
    setChatError(null);
    setIsUnavailable(false);

    try {
      const outgoingMessages = contextMessage
        ? [contextMessage, ...messages, userMessage]
        : [...messages, userMessage];
      const response = await rosteringApi.chat(outgoingMessages);
      const assistantMessage: RosteringChatMessage = {
        role: 'assistant',
        content: response.reply,
      };
      setMessages((current) => [...current, userMessage, assistantMessage]);
    } catch {
      setChatError('Não foi possível obter resposta da IA. Os dados operacionais continuam disponíveis.');
      if (messages.length === 0) {
        setIsUnavailable(true);
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section className="bg-white dark:bg-[#0d1c32] border border-[#e2e8f0] dark:border-white/5 rounded-2xl p-5 shadow-[0_18px_35px_-22px_rgba(4,19,41,0.28)]">
      <div className="flex items-center justify-between gap-4 mb-4">
        <div>
          <p className="text-[10px] font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">
            IA consultiva
          </p>
          <h2 className="text-xl font-black text-[#041329] dark:text-white">
            Assistente de escala
          </h2>
        </div>
        <Bot size={20} className="text-[#E9C349]" />
      </div>

      <p className="rounded-xl bg-[#f7f9fb] dark:bg-[#041329] px-4 py-3 text-sm font-bold text-[#44474d] dark:text-slate-300">
        {hasSchedule && context
          ? 'IA pronta com contexto da semana selecionada.'
          : 'IA disponível sem contexto de escala para esta semana.'}
      </p>

      {isUnavailable && (
        <p className="mt-3 rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/5 px-4 py-3 text-sm font-bold text-rose-700 dark:text-rose-300">
          Assistente de escala temporariamente indisponível.
        </p>
      )}

      {chatError && (
        <p className="mt-3 rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/5 px-4 py-3 text-sm font-bold text-rose-700 dark:text-rose-300">
          {chatError}
        </p>
      )}

      <div className="mt-4 min-h-32 max-h-80 overflow-y-auto rounded-xl bg-[#f7f9fb] dark:bg-[#041329] p-4 space-y-3">
        {messages.length === 0 ? (
          <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400">
            Faça uma pergunta operacional sobre cobertura, pendências ou próximos passos de revisão.
          </p>
        ) : (
          messages.map((message, index) => (
            <div
              key={`${message.role}:${index}`}
              className={`rounded-xl px-4 py-3 text-sm font-semibold leading-relaxed ${
                message.role === 'user'
                  ? 'ml-auto max-w-[85%] bg-[#041329] dark:bg-white text-white dark:text-[#041329]'
                  : 'mr-auto max-w-[85%] bg-white dark:bg-[#0d1c32] text-[#041329] dark:text-white border border-[#e2e8f0] dark:border-white/5'
              }`}
            >
              {message.content}
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col sm:flex-row gap-3">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Pergunte sobre a escala desta semana"
          className="flex-1 px-4 py-3 rounded-xl bg-[#f7f9fb] dark:bg-[#041329] border border-[#e2e8f0] dark:border-white/5 text-sm font-semibold text-[#041329] dark:text-white placeholder:text-[#76849f] focus:outline-none focus:ring-2 focus:ring-[#E9C349]/50"
        />
        <button
          type="submit"
          disabled={!input.trim() || isSending}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#E9C349] text-[#041329] text-xs font-black uppercase tracking-widest disabled:opacity-50 hover:bg-[#f0d47a] transition-colors"
        >
          {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          Enviar
        </button>
      </form>
    </section>
  );
}

export default function RosteringPage() {
  const [weekStart, setWeekStart] = useState(() => toWeekString(getMonday(new Date())));
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [pendingSwaps, setPendingSwaps] = useState<ShiftSwapRequest[]>([]);
  const [isScheduleLoading, setIsScheduleLoading] = useState(true);
  const [isScheduleRefreshing, setIsScheduleRefreshing] = useState(false);
  const [isSwapsLoading, setIsSwapsLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [swapsError, setSwapsError] = useState<string | null>(null);
  const [hospitalShifts, setHospitalShifts] = useState<HospitalShift[]>([]);
  const scheduleRequestRef = useRef(0);
  const swapsRequestRef = useRef(0);
  const scheduleRef = useRef<Schedule | null>(null);
  const weekStartRef = useRef(weekStart);

  useEffect(() => {
    scheduleRef.current = schedule;
  }, [schedule]);

  useEffect(() => {
    weekStartRef.current = weekStart;
  }, [weekStart]);

  const loadSchedule = useCallback(async (selectedWeekStart: string) => {
    const requestId = scheduleRequestRef.current + 1;
    scheduleRequestRef.current = requestId;
    const hasExistingSchedule = scheduleRef.current !== null;

    setIsScheduleLoading(!hasExistingSchedule);
    setIsScheduleRefreshing(hasExistingSchedule);
    setScheduleError(null);

    try {
      const nextSchedule = await scheduleApi.getSchedule(selectedWeekStart);
      if (scheduleRequestRef.current !== requestId || selectedWeekStart !== weekStartRef.current) return;
      setSchedule(nextSchedule);
    } catch {
      if (scheduleRequestRef.current !== requestId || selectedWeekStart !== weekStartRef.current) return;
      setScheduleError('Não foi possível carregar a escala desta semana. Tente novamente.');
    } finally {
      if (scheduleRequestRef.current === requestId && selectedWeekStart === weekStartRef.current) {
        setIsScheduleLoading(false);
        setIsScheduleRefreshing(false);
      }
    }
  }, []);

  const loadPendingSwaps = useCallback(async () => {
    const requestId = swapsRequestRef.current + 1;
    swapsRequestRef.current = requestId;
    setIsSwapsLoading(true);
    setSwapsError(null);

    try {
      const requests = await shiftSwapApi.getPending();
      if (swapsRequestRef.current !== requestId) return;
      setPendingSwaps(requests);
    } catch {
      if (swapsRequestRef.current !== requestId) return;
      setSwapsError('Não foi possível carregar as trocas pendentes.');
    } finally {
      if (swapsRequestRef.current === requestId) {
        setIsSwapsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadSchedule(weekStart);
  }, [loadSchedule, weekStart]);

  useEffect(() => {
    loadPendingSwaps();
  }, [loadPendingSwaps]);

  // The grid follows the hospital's configured shifts (e.g. Cinderela), in the
  // order set in "Configurar turnos". If they fail to load, the three default
  // shifts keep the panel usable.
  useEffect(() => {
    let cancelled = false;
    shiftsApi
      .listShifts()
      .then((shifts) => {
        if (!cancelled) setHospitalShifts(shifts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const activeShifts = useMemo(
    () => [...hospitalShifts].filter((shift) => shift.isActive).sort((a, b) => a.position - b.position),
    [hospitalShifts]
  );
  const shiftKeys = useMemo<readonly ShiftType[]>(
    () => (activeShifts.length > 0 ? activeShifts.map((shift) => shift.key) : SCHEDULE_SHIFTS),
    [activeShifts]
  );
  const shiftLabels = useMemo<Record<string, string>>(
    () => ({ ...SHIFT_LABELS, ...Object.fromEntries(activeShifts.map((shift) => [shift.key, shift.label])) }),
    [activeShifts]
  );

  const coverageCells = useMemo(() => getScheduleCoverageCells(weekStart, shiftKeys), [shiftKeys, weekStart]);
  const metrics = useMemo(() => {
    const slots = schedule?.slots ?? [];
    const distinctDoctors = new Set(slots.map((slot) => slot.doctorId)).size;
    const uncoveredCount = schedule
      ? getUncoveredShiftsCount(schedule.weekStart, schedule.slots, shiftKeys)
      : coverageCells.length;

    return {
      totalSlots: slots.length,
      distinctDoctors,
      status: schedule ? STATUS_LABELS[schedule.status] : 'Indisponível',
      pendingSwapsCount: pendingSwaps.length,
      uncoveredCount,
    };
  }, [coverageCells.length, pendingSwaps.length, schedule, shiftKeys]);

  const aiContext = useMemo(() => {
    if (!schedule || scheduleError) return null;
    return buildRosteringAiContext(schedule, pendingSwaps.length, shiftKeys);
  }, [pendingSwaps.length, schedule, scheduleError, shiftKeys]);

  const changeWeek = (days: number) => {
    const [year, month, day] = weekStart.split('-').map(Number);
    const current = new Date(year, month - 1, day);
    setWeekStart(toWeekString(addDays(current, days)));
  };

  const showInitialSkeleton = isScheduleLoading && !schedule;
  const hasScheduleBlocks = schedule && !scheduleError;

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-[1500px] mx-auto pb-12 space-y-6">
        <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-5">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-1.5 h-6 bg-[#E9C349] rounded-full" />
              <span className="text-xs font-black text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest">
                Gestão Operacional
              </span>
            </div>
            <h1 className="text-4xl md:text-5xl font-black text-[#041329] dark:text-white tracking-tight">
              Painel de Escala IA
            </h1>
            <p className="mt-2 text-sm font-semibold text-[#44474d] dark:text-slate-300 max-w-2xl">
              Visão semanal consultiva para acompanhar cobertura, pendências e orientação de IA sem alterar a escala.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              href="/manager/schedule"
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#E9C349] text-[#041329] text-xs font-black uppercase tracking-widest hover:bg-[#f0d47a] transition-colors"
            >
              <Calendar size={14} />
              Abrir Escala Operacional
            </Link>
            {pendingSwaps.length > 0 && (
              <Link
                href="/manager/shift-swaps"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#041329] dark:bg-white text-white dark:text-[#041329] text-xs font-black uppercase tracking-widest hover:opacity-90 transition-opacity"
              >
                <ArrowLeftRight size={14} />
                Revisar Trocas de Plantão
              </Link>
            )}
          </div>
        </header>

        {showInitialSkeleton ? (
          <>
            <p className="text-sm font-bold text-[#76849f] dark:text-slate-400">
              Carregando escala da semana...
            </p>
            <LoadingSkeleton />
          </>
        ) : (
          <>
            <WeekSelector
              weekStart={weekStart}
              isRefreshing={isScheduleRefreshing}
              onPrevious={() => changeWeek(-7)}
              onNext={() => changeWeek(7)}
            />

            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {scheduleError ? (
                <div className="sm:col-span-2 xl:col-span-3 rounded-2xl border border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/5 p-5 text-sm font-bold text-rose-700 dark:text-rose-300">
                  Não foi possível carregar a escala desta semana. Tente novamente.
                </div>
              ) : (
                <>
                  <MetricCard icon={<Clock size={20} />} label="Total de plantões" value={metrics.totalSlots} />
                  <MetricCard icon={<Users size={20} />} label="Médicos distintos" value={metrics.distinctDoctors} />
                  <MetricCard icon={<Calendar size={20} />} label="Status da escala" value={metrics.status} />
                </>
              )}
              <MetricCard
                icon={isSwapsLoading ? <Loader2 size={20} className="animate-spin" /> : <ArrowLeftRight size={20} />}
                label="Trocas pendentes"
                value={swapsError ? 'Erro' : metrics.pendingSwapsCount}
                isMuted={Boolean(swapsError)}
              />
            </section>

            <AlertsPanel
              schedule={hasScheduleBlocks ? schedule : null}
              pendingSwaps={pendingSwaps}
              scheduleError={scheduleError}
              swapsError={swapsError}
              shiftKeys={shiftKeys}
            />

            {hasScheduleBlocks ? (
              <SchedulePreview schedule={schedule} weekStart={weekStart} shiftKeys={shiftKeys} shiftLabels={shiftLabels} />
            ) : (
              <section className="rounded-2xl border border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/5 p-5 flex items-center gap-3 text-sm font-bold text-rose-700 dark:text-rose-300">
                <AlertCircle size={18} />
                Não foi possível carregar a escala desta semana. Tente novamente.
              </section>
            )}

            <AiPanel context={aiContext} hasSchedule={Boolean(hasScheduleBlocks)} />
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
