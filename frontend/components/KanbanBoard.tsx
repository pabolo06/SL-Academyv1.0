'use client';

import React, { useState, useCallback, useRef, useEffect, memo } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  DragStartEvent,
  DragEndEvent,
  DragOverEvent,
} from '@dnd-kit/core';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus,
  X,
  Clock,
  UserPlus,
  GripVertical,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Schedule, ScheduleSlot, ScheduleSlotCreate, CustomShift } from '@/types';
import { scheduleApi } from '@/lib/api';

// ── Default shifts ─────────────────────────────────────────────────────────────
const DEFAULT_SHIFTS: CustomShift[] = [
  { id: 'morning',   label: 'Manhã',  startTime: '06:00', endTime: '14:00', color: 'amber'  },
  { id: 'afternoon', label: 'Tarde',  startTime: '14:00', endTime: '22:00', color: 'blue'   },
  { id: 'night',     label: 'Noite',  startTime: '22:00', endTime: '06:00', color: 'violet' },
];

const SHIFT_COLORS: Record<string, { bg: string; border: string; badge: string; dot: string }> = {
  amber:   { bg: 'bg-[#E9C349]/10', border: 'border-[#E9C349]/30', badge: 'bg-[#E9C349]/20 text-[#E9C349]',   dot: 'bg-[#E9C349]'   },
  blue:    { bg: 'bg-[#00dce5]/10', border: 'border-[#00dce5]/30', badge: 'bg-[#00dce5]/20 text-[#00dce5]',   dot: 'bg-[#00dce5]'   },
  violet:  { bg: 'bg-violet-500/10', border: 'border-violet-500/30', badge: 'bg-violet-500/20 text-violet-400', dot: 'bg-violet-400'  },
  emerald: { bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', badge: 'bg-emerald-500/20 text-emerald-400', dot: 'bg-emerald-400' },
  rose:    { bg: 'bg-rose-500/10', border: 'border-rose-500/30', badge: 'bg-rose-500/20 text-rose-400',       dot: 'bg-rose-400'    },
  cyan:    { bg: 'bg-cyan-500/10', border: 'border-cyan-500/30', badge: 'bg-cyan-500/20 text-cyan-400',       dot: 'bg-cyan-400'    },
};

// ── Doctor pill (draggable from sidebar) ───────────────────────────────────────
const DoctorPill = memo(({ doctor }: { doctor: { id: string; full_name: string } }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `sidebar::${doctor.id}`,
    data: { type: 'sidebar', doctorId: doctor.id, doctorName: doctor.full_name },
  });
  const initials = doctor.full_name.split(' ').slice(0, 2).map((n: string) => n[0]).join('').toUpperCase();
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={`flex items-center gap-3 px-4 py-3 rounded-xl border border-white/5 bg-white/5 cursor-grab active:cursor-grabbing select-none transition-all ${isDragging ? 'opacity-30' : 'hover:bg-white/10 hover:border-white/15'}`}
    >
      <div className="w-7 h-7 rounded-full bg-[#E9C349]/20 border border-[#E9C349]/30 flex items-center justify-center text-[9px] font-black text-[#E9C349] flex-shrink-0">
        {initials}
      </div>
      <span className="text-[11px] font-bold text-white truncate flex-1">{doctor.full_name}</span>
      <GripVertical size={12} className="text-white/20 flex-shrink-0" />
    </div>
  );
});
DoctorPill.displayName = 'DoctorPill';

// ── Slot card (draggable from cell) ────────────────────────────────────────────
const SlotCard = memo(({
  slot, doctorName, shiftColor, onRemove, isPublished,
}: {
  slot: ScheduleSlot;
  doctorName: string;
  shiftColor: typeof SHIFT_COLORS[string];
  onRemove: (id: string) => void;
  isPublished?: boolean;
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `slot::${slot.id}`,
    data: { type: 'slot', slotId: slot.id, doctorId: slot.doctor_id, doctorName },
  });
  const initials = doctorName.split(' ').slice(0, 2).map((n: string) => n[0]).join('').toUpperCase();
  return (
    <motion.div
      ref={setNodeRef}
      layout
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: isDragging ? 0.3 : 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92 }}
      className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${shiftColor.bg} ${shiftColor.border} group cursor-grab active:cursor-grabbing select-none relative`}
      {...listeners}
      {...attributes}
    >
      {isPublished && (
        <div className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#00dce5] border border-[#0a1628]" title="Publicado" />
      )}
      <div className={`w-5 h-5 rounded-full ${shiftColor.badge} flex items-center justify-center text-[8px] font-black flex-shrink-0`}>
        {initials}
      </div>
      <span className="text-[10px] font-bold text-white truncate flex-1">{doctorName}</span>
      <button
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); onRemove(slot.id); }}
        className="opacity-0 group-hover:opacity-100 transition-opacity text-white/40 hover:text-rose-400 flex-shrink-0"
      >
        <X size={10} />
      </button>
    </motion.div>
  );
});
SlotCard.displayName = 'SlotCard';

// ── Droppable cell ─────────────────────────────────────────────────────────────
const DropCell = memo(({
  cellId, slots, doctors, shift, onRemove, isOver, isPublished, onTapToAssign,
}: {
  cellId: string;
  slots: ScheduleSlot[];
  doctors: { id: string; full_name: string }[];
  shift: CustomShift;
  onRemove: (id: string) => void;
  isOver: boolean;
  isPublished?: boolean;
  onTapToAssign?: () => void;
}) => {
  const { setNodeRef } = useDroppable({ id: cellId });
  const color = SHIFT_COLORS[shift.color];
  const isEmpty = slots.length === 0;
  return (
    <div
      ref={setNodeRef}
      className={`min-h-[110px] p-2.5 rounded-xl border transition-all duration-150 space-y-1.5 ${
        isOver
          ? `${color.bg} ${color.border} border-dashed`
          : isEmpty
            ? 'border-white/[0.04] hover:border-white/10 hover:bg-white/[0.02]'
            : 'border-transparent hover:border-white/5 hover:bg-white/[0.02]'
      }`}
    >
      <AnimatePresence>
        {slots.map((slot) => {
          const doctor = doctors.find((d) => d.id === slot.doctor_id);
          return (
            <SlotCard
              key={slot.id}
              slot={slot}
              doctorName={doctor?.full_name || slot.doctor_email || 'Dr.'}
              shiftColor={color}
              onRemove={onRemove}
              isPublished={isPublished}
            />
          );
        })}
      </AnimatePresence>
      {isEmpty && (
        <div
          onClick={onTapToAssign}
          className={`flex items-center justify-center h-10 rounded-lg transition-all duration-150 ${
            onTapToAssign
              ? 'cursor-pointer hover:bg-white/5 hover:text-white/30 active:scale-95'
              : ''
          } ${
            isOver
              ? `border border-dashed ${color.border} ${color.badge.split(' ')[1]} text-[9px] font-black uppercase tracking-widest`
              : 'text-[8px] text-white/10 font-bold uppercase tracking-widest'
          }`}
        >
          {isOver ? 'Soltar aqui' : onTapToAssign ? '+ Adicionar Médico' : '+ Soltar médico'}
        </div>
      )}
    </div>
  );
});
DropCell.displayName = 'DropCell';

// ── Shift config modal ─────────────────────────────────────────────────────────
function ShiftModal({
  shift,
  onSave,
  onClose,
}: {
  shift?: CustomShift;
  onSave: (s: CustomShift) => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(shift?.label ?? '');
  const [startTime, setStartTime] = useState(shift?.startTime ?? '00:00');
  const [endTime, setEndTime] = useState(shift?.endTime ?? '08:00');
  const [color, setColor] = useState<CustomShift['color']>(shift?.color ?? 'emerald');

  const colors: CustomShift['color'][] = ['amber', 'blue', 'violet', 'emerald', 'rose', 'cyan'];

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.94, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.94, y: 10 }}
        transition={{ type: 'spring', stiffness: 300, damping: 28 }}
        className="bg-[#0d1c32] border border-white/10 rounded-2xl p-8 w-full max-w-sm shadow-2xl space-y-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <p className="text-[9px] font-black text-white/30 uppercase tracking-[0.3em] mb-1">
            {shift ? 'Editar Turno' : 'Novo Turno'}
          </p>
          <h3 className="text-xl font-black text-white tracking-tight">Configurar Turno</h3>
        </div>

        <div className="space-y-4">
          <div>
            <label className="text-[9px] font-black text-white/40 uppercase tracking-widest block mb-1.5">Nome</label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm font-bold text-white placeholder:text-white/20 focus:outline-none focus:border-[#E9C349]/50"
              placeholder="Ex: Plantão Extra"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-black text-white/40 uppercase tracking-widest block mb-1.5">Início</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm font-bold text-white focus:outline-none focus:border-[#E9C349]/50"
              />
            </div>
            <div>
              <label className="text-[9px] font-black text-white/40 uppercase tracking-widest block mb-1.5">Fim</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm font-bold text-white focus:outline-none focus:border-[#E9C349]/50"
              />
            </div>
          </div>

          <div>
            <label className="text-[9px] font-black text-white/40 uppercase tracking-widest block mb-2">Cor</label>
            <div className="flex gap-2">
              {colors.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  className={`w-7 h-7 rounded-full transition-all ${SHIFT_COLORS[c].dot} ${color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0d1c32] scale-110' : 'opacity-50 hover:opacity-80'}`}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-[10px] font-black text-white uppercase tracking-widest hover:bg-white/10 transition-all"
          >
            Cancelar
          </button>
          <button
            onClick={() => {
              if (!label.trim()) return;
              onSave({
                id: shift?.id ?? `custom-${Date.now()}`,
                label: label.trim(),
                startTime,
                endTime,
                color,
              });
            }}
            className="flex-[2] px-4 py-3 bg-[#E9C349] text-[#041329] rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-[#f0d47a] transition-all active:scale-[0.98]"
          >
            Salvar
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

// ── Main KanbanBoard ───────────────────────────────────────────────────────────
interface KanbanBoardProps {
  schedule: Schedule;
  onSlotRemoved: (slotId: string) => void;
  onSlotAdded: (slot: ScheduleSlot) => void;
  onSlotsChanged?: (slots: ScheduleSlot[]) => void;
  weekStart: Date;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  isLoading?: boolean;
  /** Pass doctors from the parent to avoid a waterfall fetch on mount */
  initialDoctors?: { id: string; full_name: string }[];
}

export default function KanbanBoard({
  schedule,
  onSlotRemoved,
  onSlotAdded,
  onSlotsChanged,
  weekStart,
  onPreviousWeek,
  onNextWeek,
  isLoading,
  initialDoctors,
}: KanbanBoardProps) {
  const [shifts, setShifts] = useState<CustomShift[]>(DEFAULT_SHIFTS);
  const [doctors, setDoctors] = useState<{ id: string; full_name: string }[]>(initialDoctors ?? []);
  const [doctorSearch, setDoctorSearch] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); // ref-based lock to block concurrent drags
  // Authoritative slots mirror — updated synchronously so duplicate checks
  // never read a stale prop between busyRef release and React re-render
  const slotsRef = useRef<ScheduleSlot[]>(schedule.schedule_slots || []);
  const [shiftModal, setShiftModal] = useState<{ open: boolean; editing?: CustomShift }>({ open: false });
  const slotSnapshot = useRef<ScheduleSlot[] | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeMobileDayIdx, setActiveMobileDayIdx] = useState(0);
  const [activeSlotForAssignment, setActiveSlotForAssignment] = useState<string | null>(null);
  const [drawerDoctorSearch, setDrawerDoctorSearch] = useState('');

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Keep slotsRef in sync with incoming schedule prop
  useEffect(() => {
    slotsRef.current = schedule.schedule_slots || [];
  }, [schedule.schedule_slots]);

  // Fetch doctors only if parent didn't supply them
  useEffect(() => {
    if (initialDoctors && initialDoctors.length > 0) return;
    scheduleApi.getDoctors().then(setDoctors).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track horizontal scroll state
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const { scrollLeft, scrollWidth, clientWidth } = el;
      const maxScroll = scrollWidth - clientWidth;
      setCanScrollLeft(scrollLeft > 4);
      setCanScrollRight(scrollLeft < maxScroll - 4);
      setScrollProgress(maxScroll > 0 ? scrollLeft / maxScroll : 0);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', update); ro.disconnect(); };
  }, []);

  // Derive days from weekStart
  const dayDates: Date[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const dayLabels = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

  const getDateStr = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getSlotsFor = useCallback((dateStr: string, shiftId: string) =>
    (schedule.schedule_slots || []).filter(
      (s) => s.slot_date === dateStr && s.shift === shiftId
    ), [schedule.schedule_slots]);

  const rollback = useCallback(() => {
    if (slotSnapshot.current) {
      slotsRef.current = slotSnapshot.current;
      if (onSlotsChanged) onSlotsChanged(slotSnapshot.current);
    }
    slotSnapshot.current = null;
  }, [onSlotsChanged]);

  const handleRemoveSlot = async (slotId: string) => {
    try {
      setError(null);
      await scheduleApi.removeSlot(slotId);
      onSlotRemoved(slotId);
    } catch (err: any) {
      setError(err.message || 'Erro ao remover médico');
    }
  };

  // ── Tap-to-Assign (mobile) — mesma lógica do DnD, sem evento de drag ──────
  const handleTapAssign = async (doctorId: string, doctorName: string, cellId: string) => {
    const [dateStr, shiftId] = cellId.split('::');
    if (!dateStr || !shiftId) return;
    if (busyRef.current) return;

    const alreadyScheduled = slotsRef.current.some(
      (s) => s.doctor_id === doctorId && s.slot_date === dateStr && s.shift === shiftId
    );
    if (alreadyScheduled) return;

    busyRef.current = true;
    setError(null);
    setBusy(true);

    const currentSlots = [...slotsRef.current];
    slotSnapshot.current = currentSlots;

    const tempSlot: ScheduleSlot = {
      id: `temp-${Date.now()}`,
      schedule_id: schedule.id,
      doctor_id: doctorId,
      doctor_email: doctorName,
      slot_date: dateStr,
      shift: shiftId,
      created_at: new Date().toISOString(),
    };
    const optimistic = [...currentSlots, tempSlot];
    slotsRef.current = optimistic;
    if (onSlotsChanged) onSlotsChanged(optimistic);

    // Fecha a gaveta imediatamente para UX ágil
    setActiveSlotForAssignment(null);
    setDrawerDoctorSearch('');

    try {
      const newSlot = await scheduleApi.addSlot(schedule.id, {
        doctor_id: doctorId,
        slot_date: dateStr,
        shift: shiftId,
        notes: '',
      } as ScheduleSlotCreate);
      onSlotAdded(newSlot);
      const final = optimistic.filter((s) => s.id !== tempSlot.id).concat(newSlot);
      slotsRef.current = final;
      if (onSlotsChanged) onSlotsChanged(final);
      slotSnapshot.current = null;
    } catch (err: any) {
      setError(err.message || 'Erro ao atribuir médico');
      rollback();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // ── Drag handlers ──────────────────────────────────────────────────────────
  const handleDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
  };

  const handleDragOver = (e: DragOverEvent) => {
    setOverId(e.over ? String(e.over.id) : null);
  };

  const handleDragEnd = async (e: DragEndEvent) => {
    setActiveId(null);
    setOverId(null);

    if (!e.over) return;

    // Block concurrent API calls — ref-based to avoid stale closure
    if (busyRef.current) return;

    const cellId = String(e.over.id); // "dateStr::shiftId"
    const [dateStr, shiftId] = cellId.split('::');
    if (!dateStr || !shiftId) return;

    const activeData = e.active.data.current as any;
    const doctorId: string = activeData?.doctorId;
    const doctorName: string = activeData?.doctorName || '';
    const isSidebar = activeData?.type === 'sidebar';
    const existingSlotId: string | undefined = activeData?.slotId;

    if (!doctorId) return;

    // Use slotsRef (not the prop) — always reflects current state synchronously
    const alreadyScheduled = slotsRef.current.some(
      (s) => s.doctor_id === doctorId && s.slot_date === dateStr && s.shift === shiftId
        && s.id !== existingSlotId
    );
    if (alreadyScheduled) return;

    busyRef.current = true;
    setError(null);
    setBusy(true);

    const currentSlots = [...slotsRef.current];
    slotSnapshot.current = currentSlots;

    // Optimistic — update slotsRef immediately so the next drag sees the new state
    let optimistic = [...currentSlots];
    if (!isSidebar && existingSlotId) {
      optimistic = optimistic.filter((s) => s.id !== existingSlotId);
    }
    const tempSlot: ScheduleSlot = {
      id: `temp-${Date.now()}`,
      schedule_id: schedule.id,
      doctor_id: doctorId,
      doctor_email: doctorName,
      slot_date: dateStr,
      shift: shiftId,
      created_at: new Date().toISOString(),
    };
    optimistic.push(tempSlot);
    slotsRef.current = optimistic; // sync ref before any await
    if (onSlotsChanged) onSlotsChanged(optimistic);

    try {
      if (!isSidebar && existingSlotId) {
        await scheduleApi.removeSlot(existingSlotId);
        onSlotRemoved(existingSlotId);
      }
      const newSlot = await scheduleApi.addSlot(schedule.id, {
        doctor_id: doctorId,
        slot_date: dateStr,
        shift: shiftId,
        notes: '',
      } as ScheduleSlotCreate);
      onSlotAdded(newSlot);
      const final = optimistic.filter((s) => s.id !== tempSlot.id).concat(newSlot);
      slotsRef.current = final; // replace temp with real slot
      if (onSlotsChanged) onSlotsChanged(final);
      slotSnapshot.current = null;
    } catch (err: any) {
      setError(err.message || 'Erro ao mover médico');
      rollback();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Active drag ghost data
  const activeData = activeId
    ? (() => {
        if (activeId.startsWith('sidebar::')) {
          const doctorId = activeId.replace('sidebar::', '');
          const doctor = doctors.find((d) => d.id === doctorId);
          return { name: doctor?.full_name || 'Dr.', shiftId: null };
        }
        const slotId = activeId.replace('slot::', '');
        const slot = (schedule.schedule_slots || []).find((s) => s.id === slotId);
        const doctor = slot ? doctors.find((d) => d.id === slot.doctor_id) : null;
        return { name: doctor?.full_name || slot?.doctor_email || 'Dr.', shiftId: slot?.shift };
      })()
    : null;

  const filteredDoctors = doctors.filter((d) =>
    d.full_name.toLowerCase().includes(doctorSearch.toLowerCase())
  );

  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  const fmtDate = (d: Date) =>
    d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div className="flex flex-col lg:flex-row gap-4 lg:gap-6">

        {/* ── Sidebar: doctors ─────────────────────────────────────────────── */}
        <div className="w-full lg:w-56 lg:flex-shrink-0 flex flex-col gap-4">

          {/* Week nav */}
          <div className="bg-[#0d1c32] border border-white/5 rounded-2xl p-4 space-y-3">
            <p className="text-[9px] font-black text-white/30 uppercase tracking-[0.3em]">Período</p>
            <div className="flex items-center justify-between gap-2">
              <button
                onClick={onPreviousWeek}
                disabled={isLoading}
                className="w-7 h-7 flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 transition-all disabled:opacity-30 text-white"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="text-[10px] font-black text-white text-center">
                {fmtDate(weekStart)} — {fmtDate(weekEnd)}
              </span>
              <button
                onClick={onNextWeek}
                disabled={isLoading}
                className="w-7 h-7 flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 transition-all disabled:opacity-30 text-white"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          {/* Doctor pool — oculto no mobile (substituído pelo Bottom Sheet) */}
          <div className="hidden lg:flex bg-[#0d1c32] border border-white/5 rounded-2xl p-4 flex-col gap-3 lg:flex-1 lg:min-h-0">
            <div className="flex items-center justify-between">
              <p className="text-[9px] font-black text-white/30 uppercase tracking-[0.3em]">Médicos</p>
              <span className="text-[9px] font-black text-white/20">{doctors.length}</span>
            </div>
            <input
              value={doctorSearch}
              onChange={(e) => setDoctorSearch(e.target.value)}
              placeholder="Buscar..."
              className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-[11px] font-medium text-white placeholder:text-white/20 focus:outline-none focus:border-[#E9C349]/40"
            />
            <div className="space-y-1.5 overflow-y-auto lg:flex-1 max-h-36 lg:max-h-none">
              {filteredDoctors.length === 0 ? (
                <p className="text-[10px] text-white/20 text-center py-4">Nenhum médico encontrado</p>
              ) : (
                filteredDoctors.map((doctor) => (
                  <DoctorPill key={doctor.id} doctor={doctor} />
                ))
              )}
            </div>
            <p className="text-[9px] text-white/20 text-center">Arraste para a escala</p>
          </div>
        </div>

        {/* ── Main board ───────────────────────────────────────────────────── */}
        <div className="flex-1 min-w-0 flex flex-col gap-4">

          {/* Error banner */}
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                className="flex items-center gap-3 px-5 py-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-[10px] font-black text-rose-400 uppercase tracking-widest"
              >
                <AlertCircle size={14} />
                {error}
                <button onClick={() => setError(null)} className="ml-auto"><X size={12} /></button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Busy indicator */}
          {busy && (
            <div className="flex items-center gap-2 text-[9px] font-black text-[#E9C349] uppercase tracking-widest">
              <div className="w-1.5 h-1.5 rounded-full bg-[#E9C349] animate-pulse" />
              Atualizando escala...
            </div>
          )}

          {/* Shift config toolbar */}
          <div className="flex items-center gap-2 flex-wrap">
            {schedule.status === 'published' && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00dce5]/10 border border-[#00dce5]/20">
                <CheckCircle2 size={10} className="text-[#00dce5]" />
                <span className="text-[9px] font-black text-[#00dce5] uppercase tracking-widest">Publicada — edições são salvas automaticamente</span>
              </div>
            )}
            {shifts.map((shift) => {
              const c = SHIFT_COLORS[shift.color];
              return (
                <div key={shift.id} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border ${c.bg} ${c.border} group`}>
                  <div className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
                  <span className="text-[10px] font-black text-white">{shift.label}</span>
                  <span className="text-[9px] text-white/30">{shift.startTime}–{shift.endTime}</span>
                  <button
                    onClick={() => setShiftModal({ open: true, editing: shift })}
                    className="opacity-0 group-hover:opacity-100 transition-opacity text-white/30 hover:text-white ml-1"
                  >
                    <Pencil size={10} />
                  </button>
                  {shifts.length > 1 && (
                    <button
                      onClick={() => setShifts((s) => s.filter((x) => x.id !== shift.id))}
                      className="opacity-0 group-hover:opacity-100 transition-opacity text-white/30 hover:text-rose-400"
                    >
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              onClick={() => setShiftModal({ open: true })}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-white/10 text-[10px] font-black text-white/30 hover:border-[#E9C349]/30 hover:text-[#E9C349] transition-all"
            >
              <Plus size={11} />
              Turno
            </button>
          </div>

          {/* ── Mobile Day Tabs ──────────────────────────────────────────── */}
          <div className="md:hidden">
            {/* Tab bar */}
            <div className="flex overflow-x-auto gap-2 pb-3 mb-3 border-b border-white/10"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
              {dayDates.map((date, i) => {
                const isToday = getDateStr(date) === getDateStr(new Date());
                const isActive = activeMobileDayIdx === i;
                return (
                  <button
                    key={i}
                    onClick={() => setActiveMobileDayIdx(i)}
                    className={`flex-shrink-0 flex flex-col items-center gap-0.5 px-4 py-2 rounded-xl transition-all ${
                      isActive
                        ? 'bg-[#E9C349] text-[#041329]'
                        : isToday
                          ? 'bg-white/10 text-[#E9C349]'
                          : 'bg-white/5 text-white/50 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="text-[9px] font-black uppercase tracking-widest">{dayLabels[i]}</span>
                    <span className="text-sm font-black">{date.getDate()}</span>
                  </button>
                );
              })}
            </div>

            {/* Shifts for active day */}
            {isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-24 rounded-xl bg-white/5 animate-pulse" />
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {shifts.map((shift) => {
                  const c = SHIFT_COLORS[shift.color];
                  const dateStr = getDateStr(dayDates[activeMobileDayIdx]);
                  const cellId = `${dateStr}::${shift.id}`;
                  const slots = getSlotsFor(dateStr, shift.id);
                  return (
                    <div key={shift.id} className={`rounded-xl border ${c.bg} ${c.border} p-3 space-y-2`}>
                      <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full ${c.dot}`} />
                        <span className="text-[11px] font-black text-white">{shift.label}</span>
                        <span className="text-[9px] text-white/30 ml-auto">{shift.startTime}–{shift.endTime}</span>
                      </div>
                      <DropCell
                        cellId={cellId}
                        slots={slots}
                        doctors={doctors}
                        shift={shift}
                        onRemove={handleRemoveSlot}
                        isOver={overId === cellId}
                        isPublished={schedule.status === 'published'}
                        onTapToAssign={() => {
                          setDrawerDoctorSearch('');
                          setActiveSlotForAssignment(cellId);
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Desktop Grid ─────────────────────────────────────────────── */}
          <div className="hidden md:block">
          {/* Grid */}
          {isLoading ? (
            <div className="grid gap-3" style={{ gridTemplateColumns: `190px repeat(7, 210px)`, minWidth: '1660px' }}>
              {Array.from({ length: (shifts.length + 1) * 8 }).map((_, i) => (
                <div key={i} className="h-10 rounded-lg bg-white/5 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="relative">
              {/* Left fade + arrow */}
              {canScrollLeft && (
                <div className="absolute left-0 top-0 bottom-6 z-10 flex items-center pointer-events-none">
                  <div className="w-12 h-full bg-gradient-to-r from-[#041329] to-transparent" />
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => scrollRef.current?.scrollBy({ left: -200, behavior: 'smooth' })}
                    className="absolute left-1 pointer-events-auto w-7 h-7 flex items-center justify-center rounded-lg bg-[#0d1c32] border border-white/10 text-white/60 hover:text-[#E9C349] hover:border-[#E9C349]/30 transition-all shadow-lg"
                  >
                    <ChevronLeft size={14} />
                  </button>
                </div>
              )}

              {/* Right fade + arrow */}
              {canScrollRight && (
                <div className="absolute right-0 top-0 bottom-6 z-10 flex items-center pointer-events-none">
                  <div className="w-12 h-full bg-gradient-to-l from-[#041329] to-transparent" />
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => scrollRef.current?.scrollBy({ left: 200, behavior: 'smooth' })}
                    className="absolute right-1 pointer-events-auto w-7 h-7 flex items-center justify-center rounded-lg bg-[#0d1c32] border border-white/10 text-white/60 hover:text-[#E9C349] hover:border-[#E9C349]/30 transition-all shadow-lg"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}

              <div ref={scrollRef} className="overflow-x-auto kanban-scroll pb-3">
              <div
                className="grid gap-px bg-white/5 rounded-2xl overflow-hidden border border-white/5"
                style={{ gridTemplateColumns: `190px repeat(7, 210px)`, minWidth: '1660px' }}
              >
                {/* Header: turno label + days */}
                <div className="bg-[#0d1c32] px-4 py-3 flex items-center">
                  <span className="text-[9px] font-black text-white/20 uppercase tracking-widest">Turno</span>
                </div>
                {dayDates.map((date, i) => {
                  const isToday = getDateStr(date) === getDateStr(new Date());
                  return (
                    <div key={i} className={`bg-[#0d1c32] px-3 py-3 text-center ${isToday ? 'bg-[#E9C349]/5' : ''}`}>
                      <p className={`text-[9px] font-black uppercase tracking-widest ${isToday ? 'text-[#E9C349]' : 'text-white/30'}`}>{dayLabels[i]}</p>
                      <p className={`text-sm font-black mt-0.5 ${isToday ? 'text-[#E9C349]' : 'text-white'}`}>{date.getDate()}</p>
                      <p className="text-[8px] text-white/20">{date.toLocaleDateString('pt-BR', { month: 'short' })}</p>
                    </div>
                  );
                })}

                {/* Rows: one per shift */}
                {shifts.map((shift) => {
                  const c = SHIFT_COLORS[shift.color];
                  return (
                    <React.Fragment key={shift.id}>
                      {/* Shift label */}
                      <div className="bg-[#0a1628] px-4 py-3 flex flex-col justify-center gap-0.5">
                        <div className="flex items-center gap-2">
                          <div className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
                          <span className="text-[10px] font-black text-white">{shift.label}</span>
                        </div>
                        <span className="text-[8px] text-white/20 ml-3.5">{shift.startTime} – {shift.endTime}</span>
                      </div>

                      {/* Cells */}
                      {dayDates.map((date, dayIdx) => {
                        const dateStr = getDateStr(date);
                        const cellId = `${dateStr}::${shift.id}`;
                        const slots = getSlotsFor(dateStr, shift.id);
                        return (
                          <div key={dayIdx} className="bg-[#0a1628] p-1.5">
                            <DropCell
                              cellId={cellId}
                              slots={slots}
                              doctors={doctors}
                              shift={shift}
                              onRemove={handleRemoveSlot}
                              isOver={overId === cellId}
                              isPublished={schedule.status === 'published'}
                            />
                          </div>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </div>
              </div>

              {/* Scroll progress bar */}
              {(canScrollLeft || canScrollRight) && (
                <div className="mt-2 h-0.5 bg-white/5 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#E9C349]/40 rounded-full transition-all duration-150"
                    style={{ width: '30%', marginLeft: `${scrollProgress * 70}%` }}
                  />
                </div>
              )}
            </div>
          )}
          </div>{/* end desktop grid wrapper */}
        </div>
      </div>

      {/* Drag overlay ghost */}
      <DragOverlay dropAnimation={null}>
        {activeId && activeData && (
          <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#E9C349] text-[#041329] text-[10px] font-black shadow-xl shadow-[#E9C349]/30 rotate-1">
            <UserPlus size={12} />
            {activeData.name}
          </div>
        )}
      </DragOverlay>

      {/* Shift modal */}
      <AnimatePresence>
        {shiftModal.open && (
          <ShiftModal
            shift={shiftModal.editing}
            onClose={() => setShiftModal({ open: false })}
            onSave={(s) => {
              setShifts((prev) =>
                shiftModal.editing
                  ? prev.map((x) => (x.id === s.id ? s : x))
                  : [...prev, s]
              );
              setShiftModal({ open: false });
            }}
          />
        )}
      </AnimatePresence>

      {/* ── Mobile Bottom Sheet: Tap-to-Assign ─────────────────────────────── */}
      <AnimatePresence>
        {activeSlotForAssignment !== null && (
          <>
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => { setActiveSlotForAssignment(null); setDrawerDoctorSearch(''); }}
              className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm md:hidden"
            />

            {/* Bottom Sheet */}
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 34 }}
              className="fixed bottom-0 left-0 right-0 z-50 md:hidden flex flex-col bg-[#0d1c32] border-t border-white/10 rounded-t-3xl"
              style={{ maxHeight: '82vh' }}
            >
              {/* Handle bar */}
              <div className="flex justify-center pt-3 pb-1 flex-shrink-0">
                <div className="w-10 h-1 rounded-full bg-white/20" />
              </div>

              {/* Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06] flex-shrink-0">
                <div>
                  <p className="text-[9px] font-black text-white/30 uppercase tracking-[0.3em]">Atribuir ao Plantão</p>
                  <p className="text-sm font-black text-white mt-0.5">
                    {(() => {
                      const [, shiftId] = activeSlotForAssignment.split('::');
                      const s = shifts.find((x) => x.id === shiftId);
                      return s ? `${s.label} · ${s.startTime}–${s.endTime}` : '';
                    })()}
                  </p>
                </div>
                <button
                  onClick={() => { setActiveSlotForAssignment(null); setDrawerDoctorSearch(''); }}
                  className="w-8 h-8 flex items-center justify-center rounded-xl bg-white/5 text-white/40 hover:bg-white/10 hover:text-white transition-colors"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Search */}
              <div className="px-5 pt-4 pb-2 flex-shrink-0">
                <input
                  value={drawerDoctorSearch}
                  onChange={(e) => setDrawerDoctorSearch(e.target.value)}
                  placeholder="Buscar médico..."
                  autoFocus
                  className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm font-medium text-white placeholder:text-white/20 focus:outline-none focus:border-[#E9C349]/40"
                />
              </div>

              {/* Doctor list */}
              <div className="flex-1 overflow-y-auto px-5 pb-10 pt-2 space-y-2">
                {(() => {
                  const [dateStr, shiftId] = activeSlotForAssignment.split('::');
                  const filtered = doctors.filter((d) =>
                    d.full_name.toLowerCase().includes(drawerDoctorSearch.toLowerCase())
                  );
                  if (filtered.length === 0) {
                    return (
                      <p className="text-[10px] text-white/20 text-center py-10">Nenhum médico encontrado</p>
                    );
                  }
                  return filtered.map((doctor) => {
                    const initials = doctor.full_name
                      .split(' ').slice(0, 2).map((n: string) => n[0]).join('').toUpperCase();
                    const alreadyIn = slotsRef.current.some(
                      (s) => s.doctor_id === doctor.id && s.slot_date === dateStr && s.shift === shiftId
                    );
                    return (
                      <button
                        key={doctor.id}
                        disabled={alreadyIn || busy}
                        onClick={() => handleTapAssign(doctor.id, doctor.full_name, activeSlotForAssignment)}
                        className={`w-full flex items-center gap-4 px-4 py-3.5 rounded-xl border transition-all text-left ${
                          alreadyIn
                            ? 'border-white/5 bg-white/[0.02] opacity-40 cursor-not-allowed'
                            : 'border-white/5 bg-white/5 hover:bg-white/10 hover:border-[#E9C349]/20 active:scale-[0.97] cursor-pointer'
                        }`}
                      >
                        <div className="w-10 h-10 rounded-full bg-[#E9C349]/20 border border-[#E9C349]/30 flex items-center justify-center text-[10px] font-black text-[#E9C349] flex-shrink-0">
                          {initials}
                        </div>
                        <span className="text-sm font-bold text-white flex-1 truncate">
                          {doctor.full_name}
                        </span>
                        {alreadyIn && (
                          <span className="text-[9px] font-black text-[#00dce5] uppercase tracking-widest flex-shrink-0">
                            Escalado
                          </span>
                        )}
                      </button>
                    );
                  });
                })()}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </DndContext>
  );
}
