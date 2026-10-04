'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Calendar, Sun, Sunset, Moon, Loader, AlertCircle, Send, Bot, User, RefreshCw, ChevronLeft, ChevronRight, ArrowLeftRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import CalendarSubscriptionCard from '@/components/schedule/CalendarSubscriptionCard';
import { useAuth } from '@/lib/hooks/useAuth';
import { scheduleApi, rosteringApi, shiftsApi } from '@/lib/api';
import type { ScheduleScope } from '@/lib/api/schedule';
import { HospitalShift, ScheduleSlot, RosteringChatMessage } from '@/types';
import { motion } from 'framer-motion';

const SHIFT_PALETTE: Record<HospitalShift['color'], string> = {
  amber: '#E9C349',
  blue: '#00dce5',
  violet: '#a78bfa',
  emerald: '#34d399',
  rose: '#ba1a1a',
  cyan: '#22d3ee',
};

/**
 * Custom shifts have no icon of their own, so it is derived from the start hour:
 * the doctor still gets an at-a-glance sense of when the plantão falls.
 */
function getShiftIcon(startTime: string) {
  const hour = Number(startTime.slice(0, 2));
  if (hour >= 5 && hour < 12) return Sun;
  if (hour >= 12 && hour < 18) return Sunset;
  return Moon;
}

const DAY_NAMES = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
const MONTH_LABELS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function groupByDate(slots: ScheduleSlot[]) {
  const map: Record<string, ScheduleSlot[]> = {};
  for (const slot of slots) {
    if (!map[slot.slotDate]) map[slot.slotDate] = [];
    map[slot.slotDate].push(slot);
  }
  return map;
}

/** Local YYYY-MM-DD — toISOString would shift the day in negative timezones. */
function toIsoDate(date: Date) {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Full weeks covering the month, so the grid never has ragged edges. Days that
 * spill in from the neighbouring months are kept and dimmed.
 */
function buildMonthGrid(year: number, month: number) {
  const firstOfMonth = new Date(year, month - 1, 1);
  const cursor = new Date(firstOfMonth);
  cursor.setDate(cursor.getDate() - cursor.getDay());

  const weeks: Date[][] = [];
  while (weeks.length < 6) {
    const week = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(cursor);
      day.setDate(cursor.getDate() + index);
      return day;
    });
    weeks.push(week);
    cursor.setDate(cursor.getDate() + 7);
    // Stop as soon as the following week starts after the month ends.
    if (cursor.getMonth() !== month - 1 && cursor > new Date(year, month, 0)) break;
  }
  return weeks;
}

export default function ShiftsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [slots, setSlots] = useState<ScheduleSlot[]>([]);
  const [shifts, setShifts] = useState<HospitalShift[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showChat, setShowChat] = useState(false);
  const [scope, setScope] = useState<ScheduleScope>('mine');
  const [viewDate, setViewDate] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  });

  const [messages, setMessages] = useState<RosteringChatMessage[]>([
    { role: 'assistant', content: 'Central Operacional Oslo. Protocolo de remanejamento ativo. Como posso apoiar a sua escala hoje?' }
  ]);
  const [inputMsg, setInputMsg] = useState('');
  const [isChatLoading, setIsChatLoading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const loadShifts = useCallback(async () => {
    if (!user || user.role !== 'doctor') return;
    setIsLoading(true);
    setError(null);
    try {
      // The shift definitions carry the hours shown on each card; a failure there
      // must not blank out the schedule itself.
      const [slotsResult, shiftsResult] = await Promise.allSettled([
        scheduleApi.getMonth({ year: viewDate.year, month: viewDate.month, scope }),
        shiftsApi.listShifts(),
      ]);
      if (slotsResult.status === 'fulfilled') {
        setSlots(slotsResult.value);
      } else {
        throw slotsResult.reason;
      }
      if (shiftsResult.status === 'fulfilled') setShifts(shiftsResult.value);
    } catch (e: any) {
      setError(e.message || 'Falha na requisição de escala operacional');
    } finally {
      setIsLoading(false);
    }
  }, [user, viewDate, scope]);

  useEffect(() => { loadShifts(); }, [loadShifts]);

  const goToMonth = (delta: number) => {
    setViewDate((current) => {
      const shifted = new Date(current.year, current.month - 1 + delta, 1);
      return { year: shifted.getFullYear(), month: shifted.getMonth() + 1 };
    });
  };

  const goToToday = () => {
    const now = new Date();
    setViewDate({ year: now.getFullYear(), month: now.getMonth() + 1 });
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, showChat]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputMsg.trim();
    if (!text || isChatLoading) return;

    const userMsg: RosteringChatMessage = { role: 'user', content: text };
    setMessages(prev => [...prev, userMsg]);
    setInputMsg('');
    setIsChatLoading(true);

    try {
      const response = await rosteringApi.chat([...messages, userMsg]);
      setMessages(prev => [...prev, { role: 'assistant', content: response.reply }]);
    } catch (e: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: 'Interrupção de comunicação no servidor L4. Por favor, retransmita o comando.' }]);
    } finally {
      setIsChatLoading(false);
    }
  };

  const slotsByDate = useMemo(() => groupByDate(slots), [slots]);
  const weeks = useMemo(
    () => buildMonthGrid(viewDate.year, viewDate.month),
    [viewDate]
  );
  const shiftByKey = useMemo(
    () => new Map(shifts.map((shift) => [shift.key, shift])),
    [shifts]
  );
  const today = toIsoDate(new Date());

  return (
    <DashboardLayout requiredRole="doctor">
      <div className="max-w-7xl mx-auto pb-24">

        {/* Tactical Header */}
        <div className="mb-6 md:mb-12 flex flex-col xl:flex-row xl:items-end justify-between gap-4 md:gap-8">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5 }}
            className="space-y-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-1.5 h-6 bg-[#E9C349] rounded-full shadow-[0_0_10px_rgba(233,195,73,0.5)]" />
              <span className="text-xs font-bold text-[#76849f] dark:text-[#b9c7e4] uppercase tracking-widest flex items-center gap-2">
                <Calendar size={14} /> Logística de Plantão
              </span>
            </div>
            <h1 className="text-4xl sm:text-5xl md:text-6xl font-black text-[#041329] dark:text-white tracking-tighter">
              Sua Escala <span className="text-[#E9C349]">Operacional</span>
            </h1>
            <p className="text-sm font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed max-w-2xl">
              Calendário completo da escala publicada — navegue entre os meses e alterne entre os seus plantões e os da sua equipe. Solicite remanejamentos diretamente à inteligência central.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="flex items-center gap-4"
          >
            <button
              onClick={loadShifts}
              disabled={isLoading}
              className="px-6 py-4 bg-white dark:bg-[#0d1c32] border border-transparent dark:border-white/5 rounded-2xl shadow-[0_10px_30px_-10px_rgba(4,19,41,0.06)] dark:shadow-none text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest hover:bg-[#f7f9fb] transition-all flex items-center gap-3"
            >
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Sync Radar</span>
            </button>
            <button
              onClick={() => router.push('/shifts/swap')}
              className="px-8 py-4 rounded-2xl text-xs font-black uppercase tracking-widest transition-all shadow-[0_10px_30px_-10px_rgba(4,19,41,0.1)] flex items-center gap-3 bg-[#E9C349] text-[#041329] hover:bg-[#facc15]"
            >
              <ArrowLeftRight size={18} />
              Solicitar Remanejamento
            </button>
          </motion.div>
        </div>

        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-10 bg-[#ba1a1a]/5 border border-[#ba1a1a]/20 p-6 rounded-[2rem] flex items-center gap-6 shadow-sm"
          >
            <div className="w-12 h-12 bg-white dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
              <AlertCircle size={24} className="text-[#ba1a1a]" />
            </div>
            <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-wider">{error}</span>
          </motion.div>
        )}

        <CalendarSubscriptionCard />

        {/* AI Chat Intervention */}
        {showChat && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="mb-12 bg-white dark:bg-[#0d1c32] rounded-[3rem] shadow-[0_30px_60px_-15px_rgba(4,19,41,0.08)] dark:shadow-none border border-transparent dark:border-white/5 overflow-hidden flex flex-col"
          >
            <div className="bg-[#f7f9fb] dark:bg-[#041329] px-4 md:px-10 py-4 md:py-6 border-b border-[#f2f4f6] dark:border-white/5 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-white dark:bg-[#0d1c32] rounded-2xl flex items-center justify-center shadow-sm">
                  <Bot size={24} className="text-[#E9C349]" />
                </div>
                <div>
                  <h3 className="text-base font-black text-[#041329] dark:text-white tracking-tighter">OSLO A.I. DIRECTOR</h3>
                  <p className="text-xs font-bold text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Protocolo de Escala</p>
                </div>
              </div>
            </div>

            <div className="h-[300px] md:h-[400px] overflow-y-auto p-4 md:p-10 space-y-4 md:space-y-8 bg-white/50 dark:bg-transparent">
              {messages.map((msg, i) => (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  key={i}
                  className={`flex gap-3 md:gap-6 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'assistant' && (
                    <div className="w-12 h-12 flex-shrink-0 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
                      <Bot size={20} className="text-[#E9C349]" />
                    </div>
                  )}
                  <div className={`max-w-[82%] p-3 md:p-6 rounded-2xl md:rounded-3xl text-sm font-medium leading-relaxed shadow-sm ${msg.role === 'user'
                      ? 'bg-[#E9C349] text-[#041329] rounded-br-sm'
                      : 'bg-white dark:bg-[#041329] text-[#44474d] dark:text-white border border-[#f2f4f6] dark:border-white/5 rounded-bl-sm'
                    }`}>
                    {msg.content}
                  </div>
                  {msg.role === 'user' && (
                    <div className="w-12 h-12 flex-shrink-0 bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
                      <User size={20} className="text-white" />
                    </div>
                  )}
                </motion.div>
              ))}
              {isChatLoading && (
                <div className="flex gap-6">
                  <div className="w-12 h-12 flex-shrink-0 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl flex items-center justify-center shadow-sm">
                    <Bot size={20} className="text-[#E9C349] animate-pulse" />
                  </div>
                  <div className="p-6 bg-white dark:bg-[#041329] border border-[#f2f4f6] dark:border-white/5 rounded-3xl rounded-bl-sm shadow-sm flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-[#E9C349] animate-bounce" style={{ animationDelay: '0ms' }} />
                    <div className="w-2 h-2 rounded-full bg-[#E9C349] animate-bounce" style={{ animationDelay: '150ms' }} />
                    <div className="w-2 h-2 rounded-full bg-[#E9C349] animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <form onSubmit={handleSendMessage} className="p-3 md:p-6 bg-white dark:bg-[#0d1c32] border-t border-[#f2f4f6] dark:border-white/5 flex gap-3 md:gap-4">
              <input
                type="text"
                value={inputMsg}
                onChange={e => setInputMsg(e.target.value)}
                placeholder="Insira a diretriz de troca..."
                disabled={isChatLoading}
                className="flex-1 px-4 py-3 md:px-8 md:py-5 bg-[#f7f9fb] dark:bg-[#041329] border border-transparent dark:border-white/5 rounded-2xl text-sm font-semibold text-[#041329] dark:text-white placeholder:text-[#76849f] dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 ring-[#E9C349]/50 transition-all"
              />
              <button
                type="submit"
                disabled={!inputMsg.trim() || isChatLoading}
                className="px-5 py-3 md:px-10 md:py-5 bg-[#041329] dark:bg-white text-white dark:text-[#041329] rounded-2xl opacity-90 hover:opacity-100 disabled:opacity-30 transition-all flex items-center justify-center shadow-lg"
              >
                {isChatLoading ? <Loader size={20} className="animate-spin" /> : <Send size={20} />}
              </button>
            </form>
          </motion.div>
        )}

        {/* Month navigation and scope toggle */}
        <div className="mb-6 flex flex-col gap-4 rounded-[2rem] bg-white dark:bg-[#0d1c32] border border-transparent dark:border-white/5 p-4 md:p-6 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2">
            <button
              onClick={() => goToMonth(-1)}
              aria-label="Mês anterior"
              className="rounded-xl bg-[#f7f9fb] dark:bg-[#041329] p-3 text-[#041329] dark:text-white transition-all hover:bg-[#e9edf3] dark:hover:bg-white/10"
            >
              <ChevronLeft size={18} />
            </button>
            <span className="min-w-0 flex-1 text-center text-base font-black tracking-tighter text-[#041329] dark:text-white md:min-w-[11rem] md:flex-none">
              {MONTH_LABELS[viewDate.month - 1]} {viewDate.year}
            </span>
            <button
              onClick={() => goToMonth(1)}
              aria-label="Próximo mês"
              className="rounded-xl bg-[#f7f9fb] dark:bg-[#041329] p-3 text-[#041329] dark:text-white transition-all hover:bg-[#e9edf3] dark:hover:bg-white/10"
            >
              <ChevronRight size={18} />
            </button>
            <button
              onClick={goToToday}
              className="rounded-xl px-3 py-3 text-[10px] md:ml-2 md:px-4 font-black uppercase tracking-widest text-[#76849f] transition-all hover:text-[#041329] dark:hover:text-white"
            >
              Hoje
            </button>
          </div>

          <div className="flex rounded-2xl bg-[#f7f9fb] dark:bg-[#041329] p-1">
            {([
              ['mine', 'Meus plantões'],
              ['team', 'Escala da equipe'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                onClick={() => setScope(value)}
                aria-pressed={scope === value}
                className={`flex-1 rounded-xl px-3 py-2.5 text-[10px] font-black md:flex-none md:px-5 uppercase tracking-widest transition-all ${
                  scope === value
                    ? 'bg-[#E9C349] text-[#041329] shadow-sm'
                    : 'text-[#76849f] hover:text-[#041329] dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Month calendar */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-40 space-y-8 bg-white dark:bg-[#0d1c32] rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none">
            <Loader size={48} className="text-[#E9C349] animate-spin" />
            <span className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Mapeando Escala Operacional</span>
          </div>
        ) : slots.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="py-40 bg-white dark:bg-[#0d1c32] rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none border border-transparent dark:border-white/5 flex flex-col items-center text-center space-y-8"
          >
            <div className="w-24 h-24 bg-[#f7f9fb] dark:bg-[#041329] rounded-[2rem] flex items-center justify-center shadow-inner">
              <Calendar size={40} className="text-[#76849f] dark:text-slate-500" />
            </div>
            <div className="space-y-3">
              <p className="text-2xl font-black text-[#041329] dark:text-white tracking-tighter">Nenhuma Unidade Alocada</p>
              <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 max-w-sm mx-auto">
                {scope === 'mine'
                  ? `Nenhum plantão publicado para você em ${MONTH_LABELS[viewDate.month - 1]}. Navegue entre os meses para ver o restante da escala.`
                  : `Nenhum plantão publicado para a sua equipe em ${MONTH_LABELS[viewDate.month - 1]}.`}
              </p>
            </div>
          </motion.div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="overflow-hidden rounded-[2rem] border border-transparent bg-white p-3 shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:border-white/5 dark:bg-[#0d1c32] dark:shadow-none md:p-5"
          >
            {/* Mobile: a 7-column grid leaves ~45px per day, so list only the days with plantões */}
            <ul className="space-y-2 md:hidden">
              {Object.keys(slotsByDate).sort().map(isoDate => {
                const date = new Date(`${isoDate}T00:00:00`);
                const isToday = isoDate === today;
                return (
                  <li
                    key={isoDate}
                    className={`flex gap-3 rounded-xl border p-3 ${
                      isToday
                        ? 'border-[#E9C349]/40 bg-[#E9C349]/5'
                        : 'border-transparent bg-[#f7f9fb] dark:bg-[#041329]'
                    }`}
                  >
                    <div className="w-11 shrink-0 text-center">
                      <span className="block text-[10px] font-black uppercase tracking-widest text-[#76849f] dark:text-slate-500">
                        {DAY_NAMES[date.getDay()]}
                      </span>
                      <span className={`block text-xl font-black tabular-nums ${isToday ? 'text-[#E9C349]' : 'text-[#041329] dark:text-white'}`}>
                        {date.getDate()}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      {slotsByDate[isoDate].map(slot => {
                        const shift = shiftByKey.get(slot.shiftType);
                        const color = shift ? SHIFT_PALETTE[shift.color] : '#E9C349';
                        const Icon = getShiftIcon(shift?.startTime ?? '06:00');
                        return (
                          <div
                            key={slot.id}
                            className="rounded-lg px-2.5 py-2"
                            style={{ backgroundColor: `${color}1f`, color }}
                          >
                            <div className="flex items-center gap-2">
                              <Icon size={14} strokeWidth={2.5} className="shrink-0" />
                              <span className="min-w-0 break-words text-xs font-black uppercase tracking-wide">
                                {shift?.label ?? slot.shiftType}
                              </span>
                              {shift && (
                                <span className="ml-auto shrink-0 text-[11px] font-bold tabular-nums">
                                  {shift.startTime}—{shift.endTime}
                                </span>
                              )}
                            </div>
                            {scope === 'team' && slot.doctorEmail && (
                              <span className="mt-0.5 block truncate text-xs font-semibold text-[#76849f] dark:text-slate-400">
                                {slot.doctorEmail}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="hidden grid-cols-7 gap-1 md:grid md:gap-2">
              {DAY_NAMES.map(dayName => (
                <div
                  key={dayName}
                  className="pb-2 text-center text-[10px] font-black uppercase tracking-widest text-[#76849f] dark:text-slate-500"
                >
                  {dayName}
                </div>
              ))}

              {weeks.flat().map(day => {
                const isoDate = toIsoDate(day);
                const daySlots = slotsByDate[isoDate] ?? [];
                const isCurrentMonth = day.getMonth() === viewDate.month - 1;
                const isToday = isoDate === today;

                return (
                  <div
                    key={isoDate}
                    className={`min-h-[6rem] rounded-xl border p-1.5 transition-all md:min-h-[8rem] md:p-2.5 ${
                      isToday
                        ? 'border-[#E9C349]/40 bg-[#E9C349]/5'
                        : 'border-transparent bg-[#f7f9fb] dark:bg-[#041329]'
                    } ${isCurrentMonth ? '' : 'opacity-40'}`}
                  >
                    <span
                      className={`mb-1.5 block text-xs font-black tabular-nums ${
                        isToday ? 'text-[#E9C349]' : 'text-[#041329] dark:text-white'
                      }`}
                    >
                      {day.getDate()}
                    </span>

                    <div className="space-y-1">
                      {daySlots.map(slot => {
                        const shift = shiftByKey.get(slot.shiftType);
                        const color = shift ? SHIFT_PALETTE[shift.color] : '#E9C349';
                        const Icon = getShiftIcon(shift?.startTime ?? '06:00');
                        return (
                          <div
                            key={slot.id}
                            title={
                              shift
                                ? `${shift.label} · ${shift.startTime}—${shift.endTime}`
                                : slot.shiftType
                            }
                            className="rounded-lg px-1.5 py-1"
                            style={{ backgroundColor: `${color}1f`, color }}
                          >
                            <div className="flex items-center gap-1.5">
                              <Icon size={12} strokeWidth={2.5} className="shrink-0" />
                              <span className="truncate text-[10px] font-black uppercase tracking-wide">
                                {shift?.label ?? slot.shiftType}
                              </span>
                            </div>
                            {/* Whose shift it is only matters when colleagues are shown.
                                doctorEmail carries the full name — see _enrich_slots. */}
                            {scope === 'team' && slot.doctorEmail && (
                              <span className="mt-0.5 block truncate text-[10px] font-semibold text-[#76849f] dark:text-slate-400">
                                {slot.doctorEmail}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </div>
    </DashboardLayout>
  );
}
