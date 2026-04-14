'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, AlertCircle, Send, RefreshCw } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import KanbanBoard from '@/components/KanbanBoard';
import { Schedule, ScheduleSlot } from '@/types';
import { scheduleApi } from '@/lib/api';

function getMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export default function SchedulePage() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [weekStart, setWeekStart] = useState<Date>(() => getMonday(new Date()));
  const [isLoading, setIsLoading] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  const getWeekStr = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const loadSchedule = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    setIsDirty(false);
    try {
      const data = await scheduleApi.getSchedule(getWeekStr(weekStart));
      setSchedule(data);
    } catch (err: any) {
      setError(err.message || 'Erro ao carregar escala');
    } finally {
      setIsLoading(false);
    }
  }, [weekStart]);

  useEffect(() => { loadSchedule(); }, [loadSchedule]);

  const handlePublish = async () => {
    if (!schedule || isPublishing) return;
    setIsPublishing(true);
    setError(null);
    try {
      const updated = await scheduleApi.publishSchedule(schedule.id);
      setSchedule(updated);
      setIsDirty(false);
      setSuccessMsg('Escala publicada. Médicos já podem visualizar os plantões.');
      setTimeout(() => setSuccessMsg(null), 6000);
    } catch (err: any) {
      setError(err.message || 'Erro ao publicar escala');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSlotAdded = (slot: ScheduleSlot) => {
    setSchedule((prev) =>
      prev ? { ...prev, schedule_slots: [...(prev.schedule_slots || []), slot] } : prev
    );
    setIsDirty(true);
  };

  const handleSlotRemoved = (slotId: string) => {
    setSchedule((prev) =>
      prev
        ? { ...prev, schedule_slots: (prev.schedule_slots || []).filter((s) => s.id !== slotId) }
        : prev
    );
    setIsDirty(true);
  };

  const handleSlotsChanged = (slots: ScheduleSlot[]) => {
    setSchedule((prev) => (prev ? { ...prev, schedule_slots: slots } : prev));
  };

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-[1400px] mx-auto space-y-6 pb-12">

        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-1.5 h-5 bg-[#E9C349]" />
              <span className="text-[9px] font-black text-white/30 uppercase tracking-[0.4em]">
                Gestão Operacional : Plantões
              </span>
            </div>
            <h1 className="text-4xl font-black text-white tracking-tighter uppercase">
              Escala <span className="text-[#E9C349]">Operacional</span>
            </h1>
            <p className="text-[#D6E3FF]/30 text-sm font-bold uppercase tracking-widest mt-1">
              Monte e publique a escala de plantões por turno e dia
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={loadSchedule}
              disabled={isLoading}
              className="flex items-center gap-2 px-5 py-3 bg-white/5 border border-white/10 rounded-xl text-[10px] font-black text-white uppercase tracking-widest hover:bg-white/10 transition-all disabled:opacity-40"
            >
              <RefreshCw size={13} className={isLoading ? 'animate-spin text-[#E9C349]' : ''} />
              Atualizar
            </button>

            {schedule && (schedule.status === 'draft' || isDirty) && (
              <button
                onClick={handlePublish}
                disabled={isPublishing || isLoading}
                className="flex items-center gap-2 px-6 py-3 bg-[#E9C349] text-[#041329] rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-[#f0d47a] transition-all active:scale-[0.98] disabled:opacity-50"
              >
                <Send size={13} />
                {isPublishing ? 'Publicando...' : isDirty ? 'Republicar Escala' : 'Publicar Escala'}
              </button>
            )}

            {schedule?.status === 'published' && !isDirty && (
              <div className="flex items-center gap-2 px-5 py-3 bg-[#00dce5]/10 border border-[#00dce5]/20 rounded-xl">
                <CheckCircle2 size={13} className="text-[#00dce5]" />
                <span className="text-[10px] font-black text-[#00dce5] uppercase tracking-widest">Publicada</span>
              </div>
            )}
          </div>
        </div>

        {/* ── Feedback banners ───────────────────────────────────────────── */}
        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
              className="flex items-center gap-3 px-6 py-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl"
            >
              <AlertCircle size={16} className="text-rose-400 flex-shrink-0" />
              <span className="text-[10px] font-black text-rose-400 uppercase tracking-widest flex-1">{error}</span>
              <button
                onClick={() => { setError(null); loadSchedule(); }}
                className="text-[9px] font-black text-rose-400/60 hover:text-rose-400 uppercase tracking-widest transition-all"
              >
                Tentar novamente
              </button>
            </motion.div>
          )}
          {successMsg && (
            <motion.div
              initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
              className="flex items-center gap-3 px-6 py-4 bg-[#00dce5]/10 border border-[#00dce5]/20 rounded-2xl"
            >
              <CheckCircle2 size={16} className="text-[#00dce5] flex-shrink-0" />
              <span className="text-[10px] font-black text-[#00dce5] uppercase tracking-widest">{successMsg}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Kanban Board ───────────────────────────────────────────────── */}
        {schedule ? (
          <KanbanBoard
            schedule={schedule}
            onSlotAdded={handleSlotAdded}
            onSlotRemoved={handleSlotRemoved}
            onSlotsChanged={handleSlotsChanged}
            weekStart={weekStart}
            onPreviousWeek={() => setWeekStart((prev) => { const d = new Date(prev); d.setDate(d.getDate() - 7); return d; })}
            onNextWeek={() => setWeekStart((prev) => { const d = new Date(prev); d.setDate(d.getDate() + 7); return d; })}
            isLoading={isLoading}
          />
        ) : isLoading ? (
          <div className="grid gap-3" style={{ gridTemplateColumns: '160px repeat(7, 1fr)' }}>
            {Array.from({ length: 32 }).map((_, i) => (
              <div key={i} className="h-10 rounded-xl bg-white/5 animate-pulse" />
            ))}
          </div>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
