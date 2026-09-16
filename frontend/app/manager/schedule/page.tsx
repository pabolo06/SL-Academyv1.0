'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, AlertCircle, Send, RefreshCw, Settings2, Download, CalendarDays, Columns3 } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import KanbanBoard from '@/components/KanbanBoard';
import ShiftSettingsPanel from '@/components/schedule/ShiftSettingsPanel';
import MonthGrid from '@/components/schedule/MonthGrid';
import { Doctor, HospitalShift, HospitalTeamListItem, Schedule, ScheduleSlot } from '@/types';
import { scheduleApi, shiftsApi, teamsApi } from '@/lib/api';
import { cacheGet, cacheInvalidatePrefix, cacheSet, TTL } from '@/lib/cache';

const DOCTORS_TTL  = TTL.DOCTORS;
const SCHEDULE_TTL = TTL.SCHEDULE;
const SHIFTS_KEY   = 'hospital-shifts';

// ── Helpers ──────────────────────────────────────────────────────────────────────

function getMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function toWeekStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ── Page ─────────────────────────────────────────────────────────────────────────

export default function SchedulePage() {
  const [viewMode, setViewMode] = useState<'week' | 'month'>('week');
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [monthSchedules, setMonthSchedules] = useState<Schedule[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [teams, setTeams] = useState<HospitalTeamListItem[]>([]);
  const [shifts, setShifts] = useState<HospitalShift[]>([]);
  const [isShiftPanelOpen, setIsShiftPanelOpen] = useState(false);
  const [weekStart, setWeekStart] = useState<Date>(() => getMonday(new Date()));
  const [monthCursor, setMonthCursor] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [selectedSectorId, setSelectedSectorId] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isMonthLoading, setIsMonthLoading] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const monthLoadIdRef = useRef(0);

  const weekStartStr = toWeekStr(weekStart);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  const weekEndStr = toWeekStr(weekEnd);

  const sectors = Array.from(
    new Map(
      teams
        .filter((team) => team.sectorId && team.sectorName)
        .map((team) => [team.sectorId as string, team.sectorName as string])
    ).entries()
  ).map(([id, name]) => ({ id, name }));
  const visibleTeams = teams.filter((team) => {
    if (selectedTeamId) return team.id === selectedTeamId;
    if (selectedSectorId) return team.sectorId === selectedSectorId;
    return true;
  });

  const loadSchedule = useCallback(async (forceRefresh = false) => {
    const weekKey = `schedule:${weekStartStr}:${selectedTeamId || 'all'}:${selectedSectorId || 'all'}`;
    const doctorsKey = 'doctors';
    const teamsKey = 'teams:active-and-inactive';

    // Show stale data instantly while fresh data loads (SWR pattern)
    const cachedSchedule = cacheGet<Schedule>(weekKey, SCHEDULE_TTL);
    const cachedDoctors = cacheGet<Doctor[]>(doctorsKey, DOCTORS_TTL);
    const cachedTeams = cacheGet<HospitalTeamListItem[]>(teamsKey, SCHEDULE_TTL);

    if (!forceRefresh && cachedSchedule) setSchedule(cachedSchedule);
    if (!forceRefresh && cachedDoctors) setDoctors(cachedDoctors);
    if (!forceRefresh && cachedTeams) setTeams(cachedTeams);

    // Skip network if both caches are fresh and not a forced refresh
    if (!forceRefresh && cachedSchedule && cachedDoctors && cachedTeams) return;

    // Cancel any in-flight request for the previous week
    abortRef.current?.abort();
    abortRef.current = new AbortController();

    setIsLoading(true);
    setError(null);
    if (forceRefresh) setIsDirty(false);

    try {
      // Fetch schedule + doctors in parallel — eliminates waterfall
      const needsSchedule = forceRefresh || !cachedSchedule;
      const needsDoctors  = forceRefresh || !cachedDoctors;
      const needsTeams = forceRefresh || !cachedTeams;

      const [scheduleResult, doctorsResult, teamsResult] = await Promise.allSettled([
        needsSchedule
          ? scheduleApi.getSchedule({
              weekStart: weekStartStr,
              startDate: weekStartStr,
              endDate: weekEndStr,
              teamId: selectedTeamId || null,
              sectorId: selectedSectorId || null,
            })
          : Promise.resolve(cachedSchedule!),
        needsDoctors  ? scheduleApi.getDoctors()                       : Promise.resolve(cachedDoctors!),
        needsTeams ? teamsApi.listTeams({ includeInactive: true }) : Promise.resolve(cachedTeams!),
      ]);

      if (scheduleResult.status === 'fulfilled') {
        cacheSet(weekKey, scheduleResult.value);
        setSchedule(scheduleResult.value);
      } else if (!cachedSchedule) {
        setError(scheduleResult.reason?.message || 'Erro ao carregar escala');
      }

      if (doctorsResult.status === 'fulfilled') {
        cacheSet(doctorsKey, doctorsResult.value);
        setDoctors(doctorsResult.value);
      }

      if (teamsResult.status === 'fulfilled') {
        cacheSet(teamsKey, teamsResult.value);
        setTeams(teamsResult.value);
      }
    } finally {
      setIsLoading(false);
    }
  }, [selectedSectorId, selectedTeamId, weekEndStr, weekStartStr]);

  const loadMonth = useCallback(async () => {
    const loadId = ++monthLoadIdRef.current;
    const firstDay = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
    const lastDay = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0);
    setIsMonthLoading(true);
    setError(null);
    try {
      const result = await scheduleApi.getRange(toWeekStr(firstDay), toWeekStr(lastDay));
      if (monthLoadIdRef.current === loadId) setMonthSchedules(result);
    } catch (err: unknown) {
      if (monthLoadIdRef.current === loadId) {
        setError(err instanceof Error ? err.message : 'Erro ao carregar o mês');
      }
    } finally {
      if (monthLoadIdRef.current === loadId) setIsMonthLoading(false);
    }
  }, [monthCursor]);

  const handleMonthChanged = useCallback(async () => {
    cacheInvalidatePrefix('schedule:');
    setSchedule(null);
    await loadMonth();
  }, [loadMonth]);

  // Pre-warm doctors cache on mount so it's ready before any week is loaded
  useEffect(() => {
    const cached = cacheGet<Doctor[]>('doctors', DOCTORS_TTL);
    if (!cached) {
      scheduleApi.getDoctors().then((d) => { cacheSet('doctors', d); setDoctors(d); }).catch(() => {});
    }
    teamsApi.listTeams({ includeInactive: true })
      .then((items) => {
        cacheSet('teams:active-and-inactive', items);
        setTeams(items);
      })
      .catch(() => {});
  }, []);

  // Shifts define the grid rows, so they are week-independent and loaded once.
  useEffect(() => {
    const cachedShifts = cacheGet<HospitalShift[]>(SHIFTS_KEY, SCHEDULE_TTL);
    if (cachedShifts) setShifts(cachedShifts);
    shiftsApi.listShifts()
      .then((items) => {
        cacheSet(SHIFTS_KEY, items);
        setShifts(items);
      })
      .catch(() => {});
  }, []);

  const handleShiftsChanged = (nextShifts: HospitalShift[]) => {
    const sorted = [...nextShifts].sort((a, b) => a.position - b.position);
    cacheSet(SHIFTS_KEY, sorted);
    setShifts(sorted);
  };

  useEffect(() => {
    if (viewMode === 'week') loadSchedule();
    else loadMonth();
  }, [loadMonth, loadSchedule, viewMode]);

  const handlePublish = async () => {
    if (!schedule || isPublishing) return;
    setIsPublishing(true);
    setError(null);
    try {
      const updated = await scheduleApi.publishSchedule(schedule.id);
      cacheSet(`schedule:${weekStartStr}:${selectedTeamId || 'all'}:${selectedSectorId || 'all'}`, updated);
      setSchedule(updated);
      setIsDirty(false);
      setSuccessMsg('Escala publicada. Médicos já podem visualizar os plantões.');
      setTimeout(() => setSuccessMsg(null), 6000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao publicar escala');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSlotAdded = (slot: ScheduleSlot) => {
    setSchedule((prev) =>
      prev ? { ...prev, slots: [...prev.slots, slot] } : prev
    );
    setIsDirty(true);
  };

  const handleSlotRemoved = (slotId: string) => {
    setSchedule((prev) =>
      prev
        ? { ...prev, slots: prev.slots.filter((s) => s.id !== slotId) }
        : prev
    );
    setIsDirty(true);
  };

  const handleSlotsChanged = (slots: ScheduleSlot[]) => {
    setSchedule((prev) => (prev ? { ...prev, slots } : prev));
    setIsDirty(true);
  };

  const handlePreviousWeek = () =>
    setWeekStart((prev) => { const d = new Date(prev); d.setDate(d.getDate() - 7); return d; });

  const handleNextWeek = () =>
    setWeekStart((prev) => { const d = new Date(prev); d.setDate(d.getDate() + 7); return d; });

  const visibleMonthSchedules = monthSchedules.map((item) => ({
    ...item,
    slots: item.slots.filter((slot) => {
      if (selectedTeamId) return slot.teamId === selectedTeamId;
      if (selectedSectorId) return slot.sectorId === selectedSectorId;
      return true;
    }),
  }));
  const visibleSlotCount = viewMode === 'week'
    ? schedule?.slots.length ?? 0
    : visibleMonthSchedules.reduce((total, item) => total + item.slots.length, 0);
  const unclassifiedCount = viewMode === 'week'
    ? schedule?.slots.filter((slot) => slot.isUnclassified).length ?? 0
    : visibleMonthSchedules.reduce(
        (total, item) => total + item.slots.filter((slot) => slot.isUnclassified).length,
        0
      );

  return (
    <DashboardLayout requiredRole="manager">
      <div className="max-w-[1800px] mx-auto space-y-6 pb-12">

        {/* Header */}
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
            <Link
              href="/manager/schedule/export"
              className="flex items-center gap-2 px-5 py-3 bg-white/5 border border-white/10 rounded-xl text-[10px] font-black text-white uppercase tracking-widest hover:bg-white/10 transition-all"
            >
              <Download size={13} aria-hidden="true" />
              Exportar para faturamento
            </Link>

            <button
              onClick={() => setIsShiftPanelOpen(true)}
              className="flex items-center gap-2 px-5 py-3 bg-white/5 border border-white/10 rounded-xl text-[10px] font-black text-white uppercase tracking-widest hover:bg-white/10 transition-all"
            >
              <Settings2 size={13} />
              Configurar Turnos
            </button>

            <button
              onClick={() => viewMode === 'week' ? loadSchedule(true) : loadMonth()}
              disabled={viewMode === 'week' ? isLoading : isMonthLoading}
              className="flex items-center gap-2 px-5 py-3 bg-white/5 border border-white/10 rounded-xl text-[10px] font-black text-white uppercase tracking-widest hover:bg-white/10 transition-all disabled:opacity-40"
            >
              <RefreshCw size={13} className={(viewMode === 'week' ? isLoading : isMonthLoading) ? 'animate-spin text-[#E9C349]' : ''} />
              Atualizar
            </button>

            {viewMode === 'week' && schedule && (schedule.status === 'draft' || isDirty) && (
              <button
                onClick={handlePublish}
                disabled={isPublishing || isLoading}
                className="flex items-center gap-2 px-6 py-3 bg-[#E9C349] text-[#041329] rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-[#f0d47a] transition-all active:scale-[0.98] disabled:opacity-50"
              >
                <Send size={13} />
                {isPublishing ? 'Publicando...' : isDirty ? 'Republicar Escala' : 'Publicar Escala'}
              </button>
            )}

            {viewMode === 'week' && schedule?.status === 'published' && !isDirty && (
              <div className="flex items-center gap-2 px-5 py-3 bg-[#00dce5]/10 border border-[#00dce5]/20 rounded-xl">
                <CheckCircle2 size={13} className="text-[#00dce5]" />
                <span className="text-[10px] font-black text-[#00dce5] uppercase tracking-widest">Publicada</span>
              </div>
            )}
          </div>
        </div>

        <div className="inline-flex rounded-xl border border-white/10 bg-[#07172d] p-1" aria-label="Modo de visualização">
          <button
            onClick={() => setViewMode('week')}
            aria-pressed={viewMode === 'week'}
            className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-[10px] font-black uppercase tracking-widest transition ${viewMode === 'week' ? 'bg-[#E9C349] text-[#041329]' : 'text-white/45 hover:bg-white/5 hover:text-white'}`}
          >
            <Columns3 size={13} /> Semana
          </button>
          <button
            onClick={() => setViewMode('month')}
            aria-pressed={viewMode === 'month'}
            className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-[10px] font-black uppercase tracking-widest transition ${viewMode === 'month' ? 'bg-[#E9C349] text-[#041329]' : 'text-white/45 hover:bg-white/5 hover:text-white'}`}
          >
            <CalendarDays size={13} /> Mês
          </button>
        </div>

        {/* Feedback banners */}
        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
              className="flex items-center gap-3 px-6 py-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl"
            >
              <AlertCircle size={16} className="text-rose-400 flex-shrink-0" />
              <span className="text-[10px] font-black text-rose-400 uppercase tracking-widest flex-1">{error}</span>
              <button
                onClick={() => {
                  setError(null);
                  if (viewMode === 'week') loadSchedule(true);
                  else loadMonth();
                }}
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

        <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-2">
            <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/30">
              Setor
            </span>
            <select
              value={selectedSectorId}
              onChange={(event) => {
                setSelectedSectorId(event.target.value);
                setSelectedTeamId('');
              }}
              className="w-full rounded-xl border border-white/10 bg-[#0d1c32] px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-[#E9C349]/50"
            >
              <option value="">Todos os setores</option>
              {sectors.map((sector) => (
                <option key={sector.id} value={sector.id}>
                  {sector.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2">
            <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/30">
              Equipe
            </span>
            <select
              value={selectedTeamId}
              onChange={(event) => setSelectedTeamId(event.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#0d1c32] px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-[#E9C349]/50"
            >
              <option value="">Todas as equipes</option>
              {teams
                .filter((team) => !selectedSectorId || team.sectorId === selectedSectorId)
                .map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                    {team.sectorName ? ` · ${team.sectorName}` : ''}
                  </option>
                ))}
            </select>
          </label>

          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-[9px] font-black uppercase tracking-[0.3em] text-white/30">
              Plantões filtrados
            </p>
            <p className="mt-1 text-2xl font-black text-white">{visibleSlotCount}</p>
          </div>

          <div className="rounded-xl border border-[#E9C349]/20 bg-[#E9C349]/10 px-4 py-3">
            <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#E9C349]">
              Pendentes
            </p>
            <p className="mt-1 text-2xl font-black text-[#E9C349]">
              {unclassifiedCount}
            </p>
          </div>
        </section>

        {/* Week Kanban and month batch editor */}
        {viewMode === 'month' ? (
          <MonthGrid
            month={monthCursor}
            schedules={visibleMonthSchedules}
            doctors={doctors}
            teams={visibleTeams}
            shifts={shifts.filter((shift) => shift.isActive)}
            isLoading={isMonthLoading}
            onMonthChange={setMonthCursor}
            onChanged={handleMonthChanged}
          />
        ) : schedule ? (
          <div className="space-y-5">
            {schedule.slots.length === 0 && !isLoading && (
              <div className="flex items-start gap-3 px-6 py-5 bg-[#E9C349]/10 border border-[#E9C349]/20 rounded-2xl">
                <AlertCircle size={16} className="text-[#E9C349] flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-[10px] font-black text-[#E9C349] uppercase tracking-widest">
                    Escala operacional sem plantões
                  </p>
                  <p className="text-sm font-semibold text-[#D6E3FF]/55">
                    No desktop, arraste os médicos para o dia e turno desejados. No celular, use o
                    botão de novo plantão. Depois de revisar a cobertura, publique a escala
                    operacional.
                  </p>
                </div>
              </div>
            )}
            <KanbanBoard
              schedule={schedule}
              initialDoctors={doctors}
              teams={visibleTeams}
              shifts={shifts}
              onConfigureShifts={() => setIsShiftPanelOpen(true)}
              onSlotAdded={handleSlotAdded}
              onSlotRemoved={handleSlotRemoved}
              onSlotsChanged={handleSlotsChanged}
              weekStart={weekStart}
              onPreviousWeek={handlePreviousWeek}
              onNextWeek={handleNextWeek}
              isLoading={isLoading}
            />
          </div>
        ) : isLoading ? (
          <>
            {/* Mobile skeleton */}
            <div className="md:hidden space-y-3">
              <div className="flex gap-2 overflow-x-auto pb-2">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="flex-shrink-0 w-16 h-14 rounded-xl bg-white/5 animate-pulse" />
                ))}
              </div>
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-24 rounded-xl bg-white/5 animate-pulse" />
              ))}
            </div>
            {/* Desktop skeleton */}
            <div className="hidden md:grid gap-3" style={{ gridTemplateColumns: '160px repeat(7, 1fr)' }}>
              {Array.from({ length: 32 }).map((_, i) => (
                <div key={i} className="h-10 rounded-xl bg-white/5 animate-pulse" />
              ))}
            </div>
          </>
        ) : null}

        <AnimatePresence>
          {isShiftPanelOpen && (
            <ShiftSettingsPanel
              shifts={shifts}
              onClose={() => setIsShiftPanelOpen(false)}
              onShiftsChanged={handleShiftsChanged}
            />
          )}
        </AnimatePresence>
      </div>
    </DashboardLayout>
  );
}
