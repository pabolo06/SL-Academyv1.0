'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CalendarRange, Check, ChevronLeft, ChevronRight, Copy, Lock, X } from 'lucide-react';
import { scheduleApi } from '@/lib/api';
import type { Doctor, HospitalShift, HospitalTeamListItem, Schedule, ScheduleSlotCreate } from '@/types';

interface MonthGridProps {
  month: Date;
  schedules: Schedule[];
  doctors: Doctor[];
  teams: HospitalTeamListItem[];
  shifts: HospitalShift[];
  isLoading: boolean;
  onMonthChange: (month: Date) => void;
  onChanged: () => Promise<void> | void;
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function toDateString(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(value: Date, days: number): Date {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

function getMonday(value: Date): Date {
  const next = new Date(value);
  const weekday = next.getDay();
  next.setDate(next.getDate() + (weekday === 0 ? -6 : 1 - weekday));
  next.setHours(0, 0, 0, 0);
  return next;
}

function formatShortDate(value: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(value);
}

export default function MonthGrid({
  month,
  schedules,
  doctors,
  teams,
  shifts,
  isLoading,
  onMonthChange,
  onChanged,
}: MonthGridProps) {
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set());
  const [doctorId, setDoctorId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isCopyOpen, setIsCopyOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const copyTriggerRef = useRef<HTMLButtonElement>(null);
  const copyDialogRef = useRef<HTMLDivElement>(null);
  const closeCopyButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isCopyOpen) return;
    const copyTrigger = copyTriggerRef.current;
    closeCopyButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsCopyOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;

      const focusableElements = Array.from(
        copyDialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );
      if (focusableElements.length === 0) return;

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      copyTrigger?.focus();
    };
  }, [isCopyOpen]);

  const days = useMemo(() => {
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return Array.from({ length: count }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1));
  }, [month]);
  const slots = useMemo(() => schedules.flatMap((schedule) => schedule.slots), [schedules]);
  const slotsByCell = useMemo(() => {
    const result = new Map<string, typeof slots>();
    for (const slot of slots) {
      const key = `${slot.slotDate}:${slot.shiftType}`;
      result.set(key, [...(result.get(key) ?? []), slot]);
    }
    return result;
  }, [slots]);
  const doctorNames = useMemo(
    () => new Map(doctors.map((doctor) => [doctor.id, doctor.fullName])),
    [doctors]
  );
  const publishedWeeks = useMemo(
    () => new Set(
      schedules
        .filter((schedule) => schedule.status === 'published')
        .map((schedule) => schedule.weekStart)
    ),
    [schedules]
  );

  const firstMonthDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const sourceStart = addDays(firstMonthDay, -28);
  const sourceEnd = addDays(firstMonthDay, -1);

  const moveMonth = (delta: number) => {
    onMonthChange(new Date(month.getFullYear(), month.getMonth() + delta, 1));
    setSelectedCells(new Set());
    setFeedback(null);
  };

  const toggleCell = (key: string) => {
    setSelectedCells((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const createSelectedSlots = async () => {
    if (!doctorId || !teamId || selectedCells.size === 0) return;
    setIsSaving(true);
    setFeedback(null);
    const payload: ScheduleSlotCreate[] = Array.from(selectedCells).map((key) => {
      const [slotDate, shiftType] = key.split(':');
      return { doctorId, teamId, slotDate, shiftType };
    });

    try {
      const result = await scheduleApi.createSlotsBulk(payload);
      await onChanged();
      setSelectedCells(new Set());
      setFeedback({
        kind: 'success',
        text: `${result.created.length} plantão(ões) criado(s)${result.skipped ? ` · ${result.skipped} já existia(m)` : ''}.`,
      });
    } catch (error: unknown) {
      try {
        await onChanged();
      } catch {
        // Preserve the mutation error; the explicit refresh button remains available.
      }
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Não foi possível criar os plantões.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const copyPreviousWeeks = async () => {
    setIsSaving(true);
    setFeedback(null);
    try {
      const result = await scheduleApi.copyRange({
        sourceStart: toDateString(sourceStart),
        sourceEnd: toDateString(sourceEnd),
        targetStart: toDateString(firstMonthDay),
      });
      await onChanged();
      setIsCopyOpen(false);
      const protectedWeeks = result.skippedPublishedWeeks.length;
      setFeedback({
        kind: 'success',
        text: `${result.created.length} plantão(ões) copiado(s)${result.skipped ? ` · ${result.skipped} ignorado(s)` : ''}${protectedWeeks ? ` · ${protectedWeeks} semana(s) publicada(s) protegida(s)` : ''}.`,
      });
    } catch (error: unknown) {
      try {
        await onChanged();
      } catch {
        // Preserve the mutation error; the explicit refresh button remains available.
      }
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Não foi possível copiar o período.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#07172d] shadow-[0_24px_80px_rgba(0,0,0,0.28)]">
        <div className="flex flex-col gap-4 border-b border-white/10 bg-[radial-gradient(circle_at_top_left,rgba(233,195,73,0.12),transparent_38%)] px-5 py-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[9px] font-black uppercase tracking-[0.3em] text-[#E9C349]">
              <CalendarRange size={13} /> Visão mensal
            </div>
            <div className="flex items-center gap-3">
              <button aria-label="Mês anterior" onClick={() => moveMonth(-1)} className="rounded-lg border border-white/10 p-2 text-white/60 transition hover:bg-white/10 hover:text-white">
                <ChevronLeft size={16} />
              </button>
              <h2 className="min-w-0 text-xl font-black sm:min-w-48 sm:text-2xl capitalize tracking-tight text-white">
                {new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(month)}
              </h2>
              <button aria-label="Próximo mês" onClick={() => moveMonth(1)} className="rounded-lg border border-white/10 p-2 text-white/60 transition hover:bg-white/10 hover:text-white">
                <ChevronRight size={16} />
              </button>
            </div>
            <p className="mt-2 text-xs font-semibold text-[#D6E3FF]/40">
              Selecione dias e turnos, depois aplique médico e equipe uma única vez.
            </p>
          </div>

          <button ref={copyTriggerRef} onClick={() => setIsCopyOpen(true)} aria-haspopup="dialog" className="flex items-center justify-center gap-2 rounded-xl border border-[#E9C349]/30 bg-[#E9C349]/10 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-[#E9C349] transition hover:bg-[#E9C349]/20">
            <Copy size={14} /> Copiar 4 semanas anteriores
          </button>
        </div>

        <div className="border-b border-white/10 bg-[#041329]/80 px-5 py-4">
          <div className="grid gap-3 lg:grid-cols-[1fr_1fr_auto]">
            <label className="space-y-1.5">
              <span className="text-[9px] font-black uppercase tracking-[0.24em] text-white/35">Médico</span>
              <select value={doctorId} onChange={(event) => setDoctorId(event.target.value)} className="w-full rounded-xl border border-white/10 bg-[#0d1c32] px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-[#E9C349]/50">
                <option value="">Escolha o médico</option>
                {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.fullName}</option>)}
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="text-[9px] font-black uppercase tracking-[0.24em] text-white/35">Equipe</span>
              <select value={teamId} onChange={(event) => setTeamId(event.target.value)} className="w-full rounded-xl border border-white/10 bg-[#0d1c32] px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-[#E9C349]/50">
                <option value="">Escolha a equipe</option>
                {teams.filter((team) => team.isActive).map((team) => <option key={team.id} value={team.id}>{team.name}{team.sectorName ? ` · ${team.sectorName}` : ''}</option>)}
              </select>
            </label>
            <button onClick={createSelectedSlots} disabled={!doctorId || !teamId || selectedCells.size === 0 || isSaving} className="self-end rounded-xl bg-[#E9C349] px-5 py-3 text-[10px] font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#f0d47a] disabled:cursor-not-allowed disabled:opacity-35">
              {isSaving ? 'Aplicando...' : `Aplicar em ${selectedCells.size} célula(s)`}
            </button>
          </div>
        </div>

        {feedback && (
          <div role={feedback.kind === 'error' ? 'alert' : 'status'} aria-live="polite" className={`flex items-center gap-2 border-b px-5 py-3 text-xs font-bold ${feedback.kind === 'error' ? 'border-rose-500/20 bg-rose-500/10 text-rose-300' : 'border-cyan-400/20 bg-cyan-400/10 text-cyan-200'}`}>
            {feedback.kind === 'error' ? <AlertCircle size={14} /> : <Check size={14} />}
            {feedback.text}
          </div>
        )}

        <div className="overflow-x-auto">
          <div className="min-w-max [--shift-col:96px] sm:[--shift-col:132px]" style={{ display: 'grid', gridTemplateColumns: `var(--shift-col) repeat(${days.length}, 58px)` }}>
            <div className="sticky left-0 z-20 border-b border-r border-white/10 bg-[#0a1b32] px-2 py-3 sm:px-4 text-[9px] font-black uppercase tracking-widest text-white/35">Turno</div>
            {days.map((day) => {
              const weekend = day.getDay() === 0 || day.getDay() === 6;
              return (
                <div key={day.toISOString()} className={`border-b border-r border-white/[0.07] px-1 py-2 text-center ${weekend ? 'bg-[#E9C349]/[0.06]' : 'bg-[#0a1b32]'}`}>
                  <span className="block text-[8px] font-black uppercase tracking-wider text-white/30">{WEEKDAYS[day.getDay()]}</span>
                  <span className={`text-sm font-black ${weekend ? 'text-[#E9C349]' : 'text-white/80'}`}>{day.getDate()}</span>
                </div>
              );
            })}

            {shifts.map((shift) => (
              <div key={shift.id} className="contents">
                <div className="sticky left-0 z-10 flex min-h-24 flex-col justify-center border-b border-r border-white/10 bg-[#091a31] px-2 sm:px-4">
                  <span className="text-xs font-black text-white">{shift.label}</span>
                  <span className="mt-1 text-[9px] font-bold text-white/30">{shift.startTime.slice(0, 5)}–{shift.endTime.slice(0, 5)}</span>
                </div>
                {days.map((day) => {
                  const dateString = toDateString(day);
                  const key = `${dateString}:${shift.key}`;
                  const cellSlots = slotsByCell.get(key) ?? [];
                  const selected = selectedCells.has(key);
                  const isPublished = publishedWeeks.has(toDateString(getMonday(day)));
                  return (
                    <button key={key} onClick={() => toggleCell(key)} disabled={isPublished} aria-label={`${shift.label} em ${day.toLocaleDateString('pt-BR')}${isPublished ? ' — semana publicada' : ''}`} aria-pressed={selected} className={`group min-h-24 border-b border-r p-1 text-left transition ${isPublished ? 'cursor-not-allowed border-white/[0.05] bg-white/[0.02] opacity-55' : selected ? 'border-[#E9C349]/50 bg-[#E9C349]/15' : 'border-white/[0.07] bg-white/[0.015] hover:bg-white/[0.06]'}`}>
                      {isPublished && <Lock size={10} className="mx-auto mb-1 text-white/35" />}
                      {selected && <Check size={12} className="mx-auto mb-1 text-[#E9C349]" />}
                      <span className="space-y-1">
                        {cellSlots.slice(0, 3).map((slot) => (
                          <span key={slot.id} title={doctorNames.get(slot.doctorId) ?? slot.doctorEmail} className="block truncate rounded-md border border-cyan-300/15 bg-cyan-300/10 px-1.5 py-1 text-[8px] font-black text-cyan-100">
                            {doctorNames.get(slot.doctorId) ?? slot.doctorEmail ?? 'Médico'}
                          </span>
                        ))}
                        {cellSlots.length > 3 && <span className="block text-center text-[8px] font-black text-white/35">+{cellSlots.length - 3}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {isLoading && <div className="px-5 py-3 text-[10px] font-black uppercase tracking-widest text-[#E9C349]">Atualizando mês...</div>}
        </div>
      </section>

      {isCopyOpen && (
        <div ref={copyDialogRef} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto sm:items-center bg-[#020814]/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="copy-schedule-title">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0a1b32] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#E9C349]">Resumo da cópia</p>
                <h3 id="copy-schedule-title" className="mt-2 text-2xl font-black text-white">Repetir quatro semanas</h3>
              </div>
              <button ref={closeCopyButtonRef} aria-label="Fechar" onClick={() => setIsCopyOpen(false)} className="rounded-lg p-2 text-white/40 hover:bg-white/10 hover:text-white"><X size={18} /></button>
            </div>
            <div className="mt-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-center">
              <div><span className="block text-[9px] font-black uppercase tracking-widest text-white/30">Origem</span><strong className="mt-1 block text-sm text-white">{formatShortDate(sourceStart)} – {formatShortDate(sourceEnd)}</strong></div>
              <ChevronRight size={18} className="text-[#E9C349]" />
              <div><span className="block text-[9px] font-black uppercase tracking-widest text-white/30">Destino</span><strong className="mt-1 block text-sm text-white">a partir de {formatShortDate(firstMonthDay)}</strong></div>
            </div>
            <p className="mt-4 text-sm font-semibold leading-relaxed text-[#D6E3FF]/55">Os dias da semana serão preservados. A cópia considera toda a escala do hospital, mesmo quando a grade está filtrada por equipe ou setor. Semanas já publicadas não serão alteradas e plantões existentes serão ignorados.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button onClick={() => setIsCopyOpen(false)} className="rounded-xl border border-white/10 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white/60 hover:bg-white/5">Cancelar</button>
              <button onClick={copyPreviousWeeks} disabled={isSaving} className="rounded-xl bg-[#E9C349] px-5 py-3 text-[10px] font-black uppercase tracking-widest text-[#041329] disabled:opacity-50">{isSaving ? 'Copiando...' : 'Confirmar cópia'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
