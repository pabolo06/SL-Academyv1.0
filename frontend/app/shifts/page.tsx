'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Calendar, Sun, Sunset, Moon, Loader, AlertCircle, Send, Bot, User, RefreshCw, ChevronRight, ArrowLeftRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/DashboardLayout';
import CalendarSubscriptionCard from '@/components/schedule/CalendarSubscriptionCard';
import { useAuth } from '@/lib/hooks/useAuth';
import { scheduleApi, rosteringApi, shiftsApi } from '@/lib/api';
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
const MONTH_NAMES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

function formatDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return {
    dayName: DAY_NAMES[date.getDay()],
    dayNum: d,
    month: MONTH_NAMES[m - 1]
  };
}

function groupByDate(slots: ScheduleSlot[]) {
  const map: Record<string, ScheduleSlot[]> = {};
  for (const slot of slots) {
    if (!map[slot.slotDate]) map[slot.slotDate] = [];
    map[slot.slotDate].push(slot);
  }
  return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
}

export default function ShiftsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [slots, setSlots] = useState<ScheduleSlot[]>([]);
  const [shifts, setShifts] = useState<HospitalShift[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showChat, setShowChat] = useState(false);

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
        scheduleApi.getMyShifts(),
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
  }, [user]);

  useEffect(() => { loadShifts(); }, [loadShifts]);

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

  const grouped = groupByDate(slots);
  const today = new Date().toISOString().slice(0, 10);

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
            <h1 className="text-5xl md:text-6xl font-black text-[#041329] dark:text-white tracking-tighter">
              Sua Escala <span className="text-[#E9C349]">Operacional</span>
            </h1>
            <p className="text-sm font-semibold text-[#44474d] dark:text-slate-300 leading-relaxed max-w-2xl">
              Visualização sincronizada dos seus turnos no hospital sede. Solicite remanejamentos diretamente à inteligência central.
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

        {/* Shifts Grid/List */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-40 space-y-8 bg-white dark:bg-[#0d1c32] rounded-[3rem] shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none">
            <Loader size={48} className="text-[#E9C349] animate-spin" />
            <span className="text-xs font-black text-[#76849f] dark:text-slate-400 uppercase tracking-widest">Mapeando Escala Operacional</span>
          </div>
        ) : grouped.length === 0 ? (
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
              <p className="text-sm font-semibold text-[#76849f] dark:text-slate-400 max-w-xs mx-auto">Aguardando publicação oficial do comitê diretivo para a quinzena vigente.</p>
            </div>
          </motion.div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
            {grouped.map(([date, daySlots], idx) => {
              const { dayName, dayNum, month } = formatDate(date);
              const isToday = date === today;

              return (
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.1 }}
                  key={date}
                  className={`bg-white dark:bg-[#0d1c32] rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-10 flex flex-col gap-6 md:gap-8 transition-all border shadow-[0_20px_40px_-15px_rgba(4,19,41,0.04)] dark:shadow-none ${isToday ? 'border-[#E9C349]/30 dark:border-[#E9C349]/40 ring-4 ring-[#E9C349]/5' : 'border-transparent dark:border-white/5 hover:border-[#f2f4f6] dark:hover:border-white/10'
                    }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-6">
                      <div className={`w-16 h-16 rounded-2xl flex flex-col items-center justify-center font-black shadow-sm ${isToday ? 'bg-[#E9C349] text-[#041329]' : 'bg-[#f7f9fb] dark:bg-[#041329] text-[#041329] dark:text-white'
                        }`}>
                        <span className="text-[10px] leading-tight uppercase font-bold opacity-80">{month}</span>
                        <span className="text-2xl leading-none">{dayNum}</span>
                      </div>
                      <div className="space-y-1">
                        <span className="text-sm font-black text-[#041329] dark:text-white uppercase tracking-widest">{dayName}</span>
                        {isToday && (
                          <span className="block text-[10px] font-black text-[#00dce5] bg-[#00dce5]/10 px-2 py-0.5 rounded-md uppercase tracking-wider w-fit">Live Status</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 border-t border-[#f2f4f6] dark:border-white/5 pt-6">
                    {daySlots.map(slot => {
                      const shift = shifts.find(item => item.key === slot.shiftType);
                      const color = shift ? SHIFT_PALETTE[shift.color] : '#E9C349';
                      const Icon = getShiftIcon(shift?.startTime ?? '06:00');
                      return (
                        <div key={slot.id} className="group flex flex-col gap-4 p-5 bg-[#f7f9fb] dark:bg-[#041329] rounded-2xl border border-transparent dark:border-white/5 hover:border-slate-200 dark:hover:border-white/10 transition-all">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-4">
                              <div className="w-10 h-10 rounded-xl flex items-center justify-center shadow-sm" style={{ backgroundColor: `${color}20`, color }}>
                                <Icon size={20} strokeWidth={2.5} />
                              </div>
                              <div className="space-y-1">
                                <span className="block text-xs font-black text-[#041329] dark:text-white uppercase tracking-widest">
                                  {shift?.label ?? slot.shiftType}
                                </span>
                                {shift && (
                                  <span className="block text-[11px] font-bold text-[#76849f] dark:text-slate-400 tabular-nums">
                                    {shift.startTime} — {shift.endTime}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          {slot.notes && (
                            <p className="text-xs font-medium text-[#76849f] dark:text-slate-400 border-t border-[#e2e8f0] dark:border-white/5 pt-4 leading-relaxed line-clamp-2">
                              {slot.notes}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
