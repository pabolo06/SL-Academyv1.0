'use client';

import React, { memo, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragOverEvent,
  DragStartEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  Doctor,
  HospitalShift,
  HospitalTeamListItem,
  Schedule,
  ScheduleSlot,
  ShiftColor,
  ShiftType,
} from '@/types';
import { scheduleApi } from '@/lib/api';

/**
 * Shown only until the hospital's configured shifts arrive. The real rows come
 * from the `shifts` prop — see the settings panel in the schedule page.
 */
export const FALLBACK_SHIFTS: HospitalShift[] = [
  { id: 'fallback-morning', key: 'morning', label: 'Manhã', startTime: '06:00', endTime: '14:00', color: 'amber', position: 0, isActive: true },
  { id: 'fallback-afternoon', key: 'afternoon', label: 'Tarde', startTime: '14:00', endTime: '22:00', color: 'blue', position: 1, isActive: true },
  { id: 'fallback-night', key: 'night', label: 'Noite', startTime: '22:00', endTime: '06:00', color: 'violet', position: 2, isActive: true },
];

const SHIFT_COLORS: Record<ShiftColor, { bg: string; border: string; text: string; dot: string }> = {
  amber: { bg: 'bg-[#E9C349]/10', border: 'border-[#E9C349]/30', text: 'text-[#E9C349]', dot: 'bg-[#E9C349]' },
  blue: { bg: 'bg-[#00dce5]/10', border: 'border-[#00dce5]/30', text: 'text-[#00dce5]', dot: 'bg-[#00dce5]' },
  violet: { bg: 'bg-violet-500/10', border: 'border-violet-500/30', text: 'text-violet-300', dot: 'bg-violet-400' },
  emerald: { bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', text: 'text-emerald-300', dot: 'bg-emerald-400' },
  rose: { bg: 'bg-rose-500/10', border: 'border-rose-500/30', text: 'text-rose-300', dot: 'bg-rose-400' },
  cyan: { bg: 'bg-cyan-500/10', border: 'border-cyan-500/30', text: 'text-cyan-300', dot: 'bg-cyan-400' },
};

interface SlotEditorState {
  mode: 'create' | 'edit' | 'classify';
  slot?: ScheduleSlot;
  slotDate: string;
  shiftType: ShiftType;
  initialDoctorId?: string;
  initialTeamId?: string;
}

interface SlotFormState {
  doctorId: string;
  teamId: string;
  slotDate: string;
  shiftType: ShiftType;
  notes: string;
}

interface KanbanBoardProps {
  schedule: Schedule;
  onSlotRemoved: (slotId: string) => void;
  onSlotAdded: (slot: ScheduleSlot) => void;
  onSlotsChanged?: (slots: ScheduleSlot[]) => void;
  weekStart: Date;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  isLoading?: boolean;
  initialDoctors?: Doctor[];
  teams: HospitalTeamListItem[];
  /** Configured shifts; one grid row each. Falls back while they load. */
  shifts?: HospitalShift[];
  onConfigureShifts?: () => void;
}

interface DragPayload {
  type: 'doctor' | 'slot';
  doctorId: string;
  doctorName: string;
  slotId?: string;
}

interface DropTarget {
  slotDate: string;
  shiftType: ShiftType;
}

function getDateStr(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function getDoctorName(doctors: Doctor[], slot: ScheduleSlot) {
  return doctors.find((doctor) => doctor.id === slot.doctorId)?.fullName || slot.doctorEmail || 'Médico';
}

function getShiftLabel(shiftType: ShiftType, shifts: HospitalShift[]) {
  // Falls through to the raw key for legacy slots whose shift was retired or was
  // written as free text by the AI rostering flow.
  return shifts.find((shift) => shift.key === shiftType)?.label ?? shiftType;
}

const DoctorPill = memo(
  ({
    doctor,
    teamLabel,
    disabled,
  }: {
    doctor: Doctor;
    teamLabel: string;
    disabled: boolean;
  }) => {
    const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
      id: `doctor::${doctor.id}`,
      data: {
        type: 'doctor',
        doctorId: doctor.id,
        doctorName: doctor.fullName,
      } satisfies DragPayload,
      disabled,
    });
    const initials = doctor.fullName
      .split(' ')
      .slice(0, 2)
      .map((name) => name[0])
      .join('')
      .toUpperCase();

    return (
      <button
        ref={setNodeRef}
        type="button"
        {...listeners}
        {...attributes}
        disabled={disabled}
        className={`flex w-full cursor-grab items-center gap-3 rounded-xl border border-white/5 bg-white/5 px-3 py-3 text-left transition active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40 ${
          isDragging ? 'opacity-30' : 'hover:border-white/15 hover:bg-white/10'
        }`}
      >
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-[#E9C349]/30 bg-[#E9C349]/20 text-[9px] font-black text-[#E9C349]">
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11px] font-black text-white">{doctor.fullName}</span>
          <span className="mt-0.5 block truncate text-[8px] font-bold uppercase tracking-widest text-white/30">
            {teamLabel}
          </span>
        </span>
        <GripVertical size={13} className="flex-shrink-0 text-white/20" />
      </button>
    );
  }
);
DoctorPill.displayName = 'DoctorPill';

const DesktopSlotCard = memo(
  ({
    slot,
    doctorName,
    shift,
    disabled,
    onEdit,
    onClassify,
    onRemove,
  }: {
    slot: ScheduleSlot;
    doctorName: string;
    shift: HospitalShift;
    disabled: boolean;
    onEdit: () => void;
    onClassify: () => void;
    onRemove: () => void;
  }) => {
    const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
      id: `slot::${slot.id}`,
      data: {
        type: 'slot',
        doctorId: slot.doctorId,
        doctorName,
        slotId: slot.id,
      } satisfies DragPayload,
      disabled,
    });
    const color = SHIFT_COLORS[shift.color];

    return (
      <article
        ref={setNodeRef}
        className={`group rounded-lg border ${color.border} ${color.bg} p-2.5 transition ${
          isDragging ? 'opacity-30' : ''
        }`}
      >
        <div className="flex items-start gap-2">
          <button
            type="button"
            {...listeners}
            {...attributes}
            disabled={disabled}
            aria-label={`Mover plantão de ${doctorName}`}
            className="mt-0.5 cursor-grab text-white/25 transition hover:text-white/60 active:cursor-grabbing disabled:cursor-not-allowed"
          >
            <GripVertical size={13} />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[10px] font-black text-white">{doctorName}</p>
            <p className="mt-1 truncate text-[8px] font-bold uppercase tracking-widest text-white/35">
              {slot.teamName ?? 'Sem equipe'}
            </p>
          </div>
          {slot.isUnclassified && (
            <span className="rounded-full bg-[#E9C349]/15 px-1.5 py-1 text-[7px] font-black uppercase text-[#E9C349]">
              Pendente
            </span>
          )}
        </div>

        <div className="mt-2 flex justify-end gap-1">
          <button
            type="button"
            onClick={slot.isUnclassified ? onClassify : onEdit}
            aria-label={slot.isUnclassified ? 'Classificar plantão' : 'Editar plantão'}
            className="rounded-md p-1.5 text-white/30 transition hover:bg-white/10 hover:text-white"
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label="Remover plantão"
            className="rounded-md p-1.5 text-white/30 transition hover:bg-rose-500/10 hover:text-rose-300"
          >
            <Trash2 size={11} />
          </button>
        </div>
      </article>
    );
  }
);
DesktopSlotCard.displayName = 'DesktopSlotCard';

const DropCell = memo(
  ({
    slotDate,
    shift,
    slots,
    doctors,
    isOver,
    disabled,
    onEdit,
    onClassify,
    onRemove,
    onCreate,
  }: {
    slotDate: string;
    shift: HospitalShift;
    slots: ScheduleSlot[];
    doctors: Doctor[];
    isOver: boolean;
    disabled: boolean;
    onEdit: (slot: ScheduleSlot) => void;
    onClassify: (slot: ScheduleSlot) => void;
    onRemove: (slotId: string) => void;
    onCreate: () => void;
  }) => {
    const cellId = `cell::${slotDate}::${shift.key}`;
    const { setNodeRef } = useDroppable({
      id: cellId,
      data: { slotDate, shiftType: shift.key } satisfies DropTarget,
      disabled,
    });
    const color = SHIFT_COLORS[shift.color];

    return (
      <div
        ref={setNodeRef}
        data-testid={cellId}
        className={`min-h-[132px] space-y-2 rounded-xl border p-2 transition ${
          isOver
            ? `${color.border} ${color.bg} border-dashed`
            : 'border-white/[0.04] hover:border-white/10'
        }`}
      >
        {slots.map((slot) => (
          <DesktopSlotCard
            key={slot.id}
            slot={slot}
            doctorName={getDoctorName(doctors, slot)}
            shift={shift}
            disabled={disabled}
            onEdit={() => onEdit(slot)}
            onClassify={() => onClassify(slot)}
            onRemove={() => onRemove(slot.id)}
          />
        ))}
        <button
          type="button"
          onClick={onCreate}
          className={`flex min-h-9 w-full items-center justify-center gap-2 rounded-lg border border-dashed text-[8px] font-black uppercase tracking-widest transition ${
            isOver
              ? `${color.border} ${color.text}`
              : 'border-white/10 text-white/20 hover:border-[#E9C349]/30 hover:bg-[#E9C349]/10 hover:text-[#E9C349]'
          }`}
        >
          <Plus size={11} />
          {isOver ? 'Soltar aqui' : 'Novo plantão'}
        </button>
      </div>
    );
  }
);
DropCell.displayName = 'DropCell';

function SlotCard({
  slot,
  doctorName,
  shift,
  onEdit,
  onClassify,
  onRemove,
}: {
  slot: ScheduleSlot;
  doctorName: string;
  shift: HospitalShift;
  onEdit: () => void;
  onClassify: () => void;
  onRemove: () => void;
}) {
  const color = SHIFT_COLORS[shift.color];

  return (
    <article className={`rounded-xl border ${color.border} ${color.bg} p-3 space-y-3`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-black text-white">{doctorName}</p>
          <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-white/35">
            {slot.slotDate} · {shift.label}
          </p>
        </div>
        {slot.isUnclassified && (
          <span className="rounded-full border border-[#E9C349]/30 bg-[#E9C349]/15 px-2 py-1 text-[8px] font-black uppercase tracking-widest text-[#E9C349]">
            Pendente
          </span>
        )}
      </div>

      <dl className="grid grid-cols-1 gap-2 text-[10px] font-bold text-white/55">
        <div>
          <dt className="uppercase tracking-widest text-white/25">Equipe</dt>
          <dd className="mt-0.5 text-white">{slot.teamName ?? 'Sem equipe'}</dd>
        </div>
        <div>
          <dt className="uppercase tracking-widest text-white/25">Setor</dt>
          <dd className="mt-0.5 text-white">{slot.sectorName ?? 'Sem setor'}</dd>
        </div>
        <div>
          <dt className="uppercase tracking-widest text-white/25">Horário</dt>
          <dd className="mt-0.5 text-white">
            {shift.startTime}–{shift.endTime}
          </dd>
        </div>
        <div>
          <dt className="uppercase tracking-widest text-white/25">Notas</dt>
          <dd className="mt-0.5 text-white">{slot.notes?.trim() || 'Sem notas'}</dd>
        </div>
      </dl>

      {slot.isUnclassified && (
        <p className="rounded-lg border border-[#E9C349]/20 bg-[#E9C349]/10 p-2 text-[10px] font-bold text-[#E9C349]">
          Este plantão precisa ser classificado com uma equipe antes de permitir troca.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {slot.isUnclassified ? (
          <button
            type="button"
            onClick={onClassify}
            className="inline-flex items-center gap-2 rounded-lg bg-[#E9C349] px-3 py-2 text-[9px] font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#f0d47a]"
          >
            <Pencil size={12} />
            Classificar
          </button>
        ) : (
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[9px] font-black uppercase tracking-widest text-white transition hover:bg-white/10"
          >
            <Pencil size={12} />
            Editar
          </button>
        )}
        <button
          type="button"
          onClick={onRemove}
          className="inline-flex items-center gap-2 rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-[9px] font-black uppercase tracking-widest text-rose-300 transition hover:bg-rose-500/15"
        >
          <Trash2 size={12} />
          Remover
        </button>
      </div>
    </article>
  );
}

function SlotEditor({
  state,
  doctors,
  teams,
  shifts,
  onClose,
  onSave,
  isSaving,
}: {
  state: SlotEditorState;
  doctors: Doctor[];
  teams: HospitalTeamListItem[];
  shifts: HospitalShift[];
  onClose: () => void;
  onSave: (form: SlotFormState) => void;
  isSaving: boolean;
}) {
  const [form, setForm] = useState<SlotFormState>({
    doctorId: state.slot?.doctorId ?? state.initialDoctorId ?? '',
    teamId: state.slot?.teamId ?? state.initialTeamId ?? '',
    slotDate: state.slotDate,
    shiftType: state.shiftType,
    notes: state.slot?.notes ?? '',
  });
  const [validationError, setValidationError] = useState<string | null>(null);
  const activeTeams = teams.filter((team) => team.isActive || team.id === state.slot?.teamId);
  const isClassify = state.mode === 'classify';

  const submit = () => {
    if (!form.teamId) {
      setValidationError('Selecione uma equipe antes de salvar o plantão.');
      return;
    }
    if (!isClassify && !form.doctorId) {
      setValidationError('Selecione um médico antes de salvar o plantão.');
      return;
    }
    onSave(form);
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm"
      />
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', stiffness: 360, damping: 34 }}
        className="fixed inset-0 z-50 flex flex-col bg-[#0d1c32] md:left-auto md:w-[460px] md:border-l md:border-white/10"
      >
        <header className="flex items-start justify-between gap-4 border-b border-white/10 p-5">
          <div>
            <p className="text-[9px] font-black uppercase tracking-[0.3em] text-white/30">
              {isClassify ? 'Classificar plantão' : state.mode === 'edit' ? 'Editar plantão' : 'Novo plantão'}
            </p>
            <h2 className="mt-1 text-xl font-black text-white">
              {state.slotDate} · {getShiftLabel(state.shiftType, shifts)}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 text-white/50 transition hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {validationError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-[10px] font-black uppercase tracking-widest text-rose-300">
              <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
              {validationError}
            </div>
          )}

          {!isClassify && (
            <label className="block space-y-2">
              <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
                Médico
              </span>
              <select
                value={form.doctorId}
                onChange={(event) => setForm((prev) => ({ ...prev, doctorId: event.target.value }))}
                className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white [color-scheme:dark] outline-none transition focus:border-[#E9C349]/50"
              >
                <option value="" className="bg-[#0d1c32] text-white">
                  Selecione um médico
                </option>
                {doctors.map((doctor) => (
                  <option
                    key={doctor.id}
                    value={doctor.id}
                    className="bg-[#0d1c32] text-white"
                  >
                    {doctor.fullName}
                  </option>
                ))}
              </select>
            </label>
          )}

          {state.mode === 'edit' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-2">
                <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
                  Data do plantão
                </span>
                <input
                  type="date"
                  value={form.slotDate}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, slotDate: event.target.value }))
                  }
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white [color-scheme:dark] outline-none transition focus:border-[#E9C349]/50"
                />
              </label>

              <label className="block space-y-2">
                <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
                  Turno
                </span>
                <select
                  value={form.shiftType}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, shiftType: event.target.value as ShiftType }))
                  }
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white [color-scheme:dark] outline-none transition focus:border-[#E9C349]/50"
                >
                  {shifts.map((shift) => (
                    <option key={shift.id} value={shift.key} className="bg-[#0d1c32] text-white">
                      {shift.label} ({shift.startTime}–{shift.endTime})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <label className="block space-y-2">
            <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
              Equipe
            </span>
            <select
              value={form.teamId}
              onChange={(event) => setForm((prev) => ({ ...prev, teamId: event.target.value }))}
              className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white [color-scheme:dark] outline-none transition focus:border-[#E9C349]/50"
            >
              <option value="" className="bg-[#0d1c32] text-white">
                Selecione uma equipe
              </option>
              {activeTeams.map((team) => (
                <option key={team.id} value={team.id} className="bg-[#0d1c32] text-white">
                  {team.name}
                  {team.sectorName ? ` · ${team.sectorName}` : ''}
                </option>
              ))}
            </select>
          </label>

          {!isClassify && (
            <label className="block space-y-2">
              <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
                Notas
              </span>
              <textarea
                value={form.notes}
                onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
                rows={5}
                className="w-full resize-none rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-semibold text-white outline-none transition placeholder:text-white/20 focus:border-[#E9C349]/50"
                placeholder="Observações operacionais do plantão"
              />
            </label>
          )}
        </div>

        <footer className="flex gap-3 border-t border-white/10 p-5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white transition hover:bg-white/10"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={isSaving}
            className="flex-[2] rounded-xl bg-[#E9C349] px-4 py-3 text-[10px] font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#f0d47a] disabled:opacity-50"
          >
            {isSaving ? 'Salvando...' : isClassify ? 'Classificar' : 'Salvar plantão'}
          </button>
        </footer>
      </motion.aside>
    </>
  );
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
  teams,
  shifts,
  onConfigureShifts,
}: KanbanBoardProps) {
  const doctors = useMemo(() => initialDoctors ?? [], [initialDoctors]);
  // Only active shifts get a row: a retired one must not accept new plantões,
  // even though existing slots keep referencing its key.
  const visibleShifts = useMemo(() => {
    const active = (shifts ?? []).filter((shift) => shift.isActive);
    return active.length > 0 ? active : FALLBACK_SHIFTS;
  }, [shifts]);
  const [editor, setEditor] = useState<SlotEditorState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [doctorSearch, setDoctorSearch] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const dayDates = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const date = new Date(weekStart);
        date.setDate(date.getDate() + index);
        return date;
      }),
    [weekStart]
  );
  const weekEnd = dayDates[6];
  const dayLabels = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

  const slotsByCell = useMemo(() => {
    const map = new Map<string, ScheduleSlot[]>();
    for (const slot of schedule.slots) {
      const key = `${slot.slotDate}::${slot.shiftType}`;
      map.set(key, [...(map.get(key) ?? []), slot]);
    }
    return map;
  }, [schedule.slots]);

  const activeTeams = useMemo(() => teams.filter((team) => team.isActive), [teams]);
  const filteredDoctors = useMemo(() => {
    const query = doctorSearch.trim().toLocaleLowerCase('pt-BR');
    if (!query) return doctors;
    return doctors.filter((doctor) => doctor.fullName.toLocaleLowerCase('pt-BR').includes(query));
  }, [doctorSearch, doctors]);

  const getDoctorTeams = (doctorId: string) =>
    activeTeams.filter((team) => team.members.some((member) => member.doctorId === doctorId));

  const inferTeamId = (doctorId: string) => {
    if (activeTeams.length === 1) return activeTeams[0].id;
    const doctorTeams = getDoctorTeams(doctorId);
    return doctorTeams.length === 1 ? doctorTeams[0].id : undefined;
  };

  const getDoctorTeamLabel = (doctorId: string) => {
    const doctorTeams = getDoctorTeams(doctorId);
    if (doctorTeams.length === 1) return doctorTeams[0].name;
    if (doctorTeams.length > 1) return `${doctorTeams.length} equipes · escolher ao soltar`;
    if (activeTeams.length === 1) return activeTeams[0].name;
    return 'Escolher equipe ao soltar';
  };

  const replaceSlot = (updatedSlot: ScheduleSlot) => {
    const nextSlots = schedule.slots.map((slot) => (slot.id === updatedSlot.id ? updatedSlot : slot));
    onSlotsChanged?.(nextSlots);
  };

  const closeEditor = () => setEditor(null);

  const openCreateEditor = (
    slotDate: string,
    shiftType: ShiftType,
    initialDoctorId?: string,
    initialTeamId?: string
  ) => {
    setEditor({
      mode: 'create',
      slotDate,
      shiftType,
      initialDoctorId,
      initialTeamId,
    });
  };

  const openEditEditor = (
    slot: ScheduleSlot,
    slotDate = slot.slotDate,
    shiftType = slot.shiftType
  ) => {
    setEditor({
      mode: 'edit',
      slot,
      slotDate,
      shiftType,
    });
  };

  const openClassifyEditor = (slot: ScheduleSlot) => {
    setEditor({
      mode: 'classify',
      slot,
      slotDate: slot.slotDate,
      shiftType: slot.shiftType,
    });
  };

  const handleSave = async (form: SlotFormState) => {
    if (!editor) return;
    setIsSaving(true);
    setError(null);
    setSuccess(null);

    try {
      if (editor.mode === 'classify' && editor.slot) {
        const updatedSlot = await scheduleApi.classifySlotTeam(editor.slot.id, { teamId: form.teamId });
        replaceSlot(updatedSlot);
        setSuccess('Plantão classificado com equipe.');
      } else if (editor.mode === 'edit' && editor.slot) {
        const updatedSlot = await scheduleApi.updateSlot(editor.slot.id, {
          doctorId: form.doctorId,
          teamId: form.teamId,
          slotDate: form.slotDate,
          shiftType: form.shiftType,
          notes: form.notes,
        });
        replaceSlot(updatedSlot);
        setSuccess('Plantão atualizado.');
      } else {
        const newSlot = await scheduleApi.addSlot(schedule.id, {
          doctorId: form.doctorId,
          teamId: form.teamId,
          slotDate: editor.slotDate,
          shiftType: editor.shiftType,
          notes: form.notes,
        });
        onSlotAdded(newSlot);
        setSuccess('Plantão criado.');
      }
      closeEditor();
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError, 'Erro ao salvar plantão'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async (slotId: string) => {
    setError(null);
    setSuccess(null);
    try {
      await scheduleApi.removeSlot(slotId);
      onSlotRemoved(slotId);
    } catch (removeError: unknown) {
      setError(getErrorMessage(removeError, 'Erro ao remover plantão'));
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
    setSuccess(null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    setOverId(event.over ? String(event.over.id) : null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    setOverId(null);

    const target = event.over?.data.current as DropTarget | undefined;
    const payload = event.active.data.current as DragPayload | undefined;
    if (!target || !payload || busyRef.current) return;

    const duplicate = schedule.slots.some(
      (slot) =>
        slot.doctorId === payload.doctorId &&
        slot.slotDate === target.slotDate &&
        slot.shiftType === target.shiftType &&
        slot.id !== payload.slotId
    );
    if (duplicate) {
      setError('Este médico já está escalado neste dia e turno.');
      return;
    }

    if (payload.type === 'doctor') {
      const teamId = inferTeamId(payload.doctorId);
      if (!teamId) {
        openCreateEditor(target.slotDate, target.shiftType, payload.doctorId);
        return;
      }

      busyRef.current = true;
      setIsSaving(true);
      setError(null);
      try {
        const newSlot = await scheduleApi.addSlot(schedule.id, {
          doctorId: payload.doctorId,
          teamId,
          slotDate: target.slotDate,
          shiftType: target.shiftType,
          notes: '',
        });
        onSlotAdded(newSlot);
        setSuccess('Plantão criado por arrastar e soltar.');
      } catch (dragError: unknown) {
        setError(getErrorMessage(dragError, 'Erro ao criar plantão'));
      } finally {
        busyRef.current = false;
        setIsSaving(false);
      }
      return;
    }

    const slot = schedule.slots.find((item) => item.id === payload.slotId);
    if (!slot || (slot.slotDate === target.slotDate && slot.shiftType === target.shiftType)) return;

    if (!slot.teamId) {
      setError('Classifique o plantão com uma equipe antes de movê-lo.');
      openClassifyEditor(slot);
      return;
    }

    busyRef.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const updatedSlot = await scheduleApi.updateSlot(slot.id, {
        doctorId: slot.doctorId,
        teamId: slot.teamId,
        slotDate: target.slotDate,
        shiftType: target.shiftType,
        notes: slot.notes,
      });
      replaceSlot(updatedSlot);
      setSuccess('Plantão movido.');
    } catch (dragError: unknown) {
      setError(getErrorMessage(dragError, 'Erro ao mover plantão'));
    } finally {
      busyRef.current = false;
      setIsSaving(false);
    }
  };

  const handleDragCancel = () => {
    setActiveId(null);
    setOverId(null);
  };

  const activeDrag = activeId
    ? activeId.startsWith('doctor::')
      ? doctors.find((doctor) => `doctor::${doctor.id}` === activeId)?.fullName
      : (() => {
          const slot = schedule.slots.find((item) => `slot::${item.id}` === activeId);
          return slot ? getDoctorName(doctors, slot) : undefined;
        })()
    : undefined;

  const fmtDate = (date: Date) =>
    date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="space-y-4">
          <div className="rounded-2xl border border-white/5 bg-[#0d1c32] p-4">
            <p className="text-[9px] font-black uppercase tracking-[0.3em] text-white/30">Período</p>
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onPreviousWeek}
                disabled={isLoading}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-white transition hover:bg-white/10 disabled:opacity-30"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="text-center text-[10px] font-black text-white">
                {fmtDate(weekStart)} - {fmtDate(weekEnd)}
              </span>
              <button
                type="button"
                onClick={onNextWeek}
                disabled={isLoading}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-white transition hover:bg-white/10 disabled:opacity-30"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="hidden rounded-2xl border border-white/5 bg-[#0d1c32] p-4 lg:block">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[9px] font-black uppercase tracking-[0.3em] text-white/30">
                Médicos
              </p>
              <span className="text-[9px] font-black text-white/20">{filteredDoctors.length}</span>
            </div>
            <p className="mt-2 text-[9px] font-semibold leading-relaxed text-white/35">
              Arraste um médico até o dia e turno desejados.
            </p>
            <label className="relative mt-3 block">
              <Search
                size={12}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/25"
              />
              <span className="sr-only">Buscar médico</span>
              <input
                value={doctorSearch}
                onChange={(event) => setDoctorSearch(event.target.value)}
                placeholder="Buscar médico"
                className="w-full rounded-xl border border-white/10 bg-white/5 py-2.5 pl-8 pr-3 text-[10px] font-bold text-white outline-none placeholder:text-white/20 focus:border-[#E9C349]/40"
              />
            </label>
            <div className="mt-3 max-h-[620px] space-y-2 overflow-y-auto pr-1">
              {filteredDoctors.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/10 p-3 text-center text-[10px] font-bold text-white/30">
                  Nenhum médico encontrado
                </p>
              ) : (
                filteredDoctors.map((doctor) => (
                  <DoctorPill
                    key={doctor.id}
                    doctor={doctor}
                    teamLabel={getDoctorTeamLabel(doctor.id)}
                    disabled={Boolean(isLoading || isSaving || activeTeams.length === 0)}
                  />
                ))
              )}
            </div>
            {activeTeams.length === 0 && (
              <p className="mt-3 rounded-lg border border-[#E9C349]/20 bg-[#E9C349]/10 p-2 text-[9px] font-bold text-[#E9C349]">
                Selecione uma equipe ativa para criar novos plantões.
              </p>
            )}
          </div>
        </aside>

        <section className="min-w-0 space-y-4">
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="flex items-center gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-rose-300"
              >
                <AlertCircle size={14} />
                <span className="flex-1">{error}</span>
                <button type="button" onClick={() => setError(null)}>
                  <X size={12} />
                </button>
              </motion.div>
            )}
            {success && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="flex items-center gap-3 rounded-xl border border-[#00dce5]/20 bg-[#00dce5]/10 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-[#00dce5]"
              >
                <CheckCircle2 size={14} />
                {success}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex flex-wrap gap-2">
            {visibleShifts.map((shift) => {
              const color = SHIFT_COLORS[shift.color];
              return (
                <div
                  key={shift.id}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${color.bg} ${color.border}`}
                >
                  <div className={`h-1.5 w-1.5 rounded-full ${color.dot}`} />
                  <span className="text-[10px] font-black text-white">{shift.label}</span>
                  <span className="text-[9px] font-bold text-white/35">
                    {shift.startTime}-{shift.endTime}
                  </span>
                </div>
              );
            })}
            {onConfigureShifts && (
              <button
                type="button"
                onClick={onConfigureShifts}
                className="flex items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-white/45 transition hover:border-[#E9C349]/40 hover:text-[#E9C349]"
              >
                <Settings2 size={12} />
                Configurar turnos
              </button>
            )}
          </div>

          <div className="hidden lg:block">
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-4 py-3">
              <GripVertical size={13} className="text-[#E9C349]" />
              <p className="text-[9px] font-bold uppercase tracking-widest text-white/40">
                Arraste médicos para criar plantões ou mova os cartões entre dia e turno.
              </p>
            </div>
          <div className="overflow-x-auto pb-3">
            <div
              className="grid min-w-[1160px] overflow-hidden rounded-2xl border border-white/5 bg-white/5"
              style={{ gridTemplateColumns: '150px repeat(7, minmax(140px, 1fr))' }}
            >
              <div className="bg-[#0d1c32] p-3 text-[9px] font-black uppercase tracking-widest text-white/25">
                Turno
              </div>
              {dayDates.map((date, index) => (
                <div key={date.toISOString()} className="bg-[#0d1c32] p-3 text-center">
                  <p className="text-[9px] font-black uppercase tracking-widest text-white/30">
                    {dayLabels[index]}
                  </p>
                  <p className="mt-1 text-sm font-black text-white">{date.getDate()}</p>
                </div>
              ))}

              {visibleShifts.map((shift) => {
                const color = SHIFT_COLORS[shift.color];
                return (
                  <React.Fragment key={shift.id}>
                    <div className="border-t border-white/5 bg-[#0a1628] p-3">
                      <div className="flex items-center gap-2">
                        <span className={`h-1.5 w-1.5 rounded-full ${color.dot}`} />
                        <span className="text-[10px] font-black text-white">{shift.label}</span>
                      </div>
                      <p className="mt-1 text-[9px] font-bold text-white/25">
                        {shift.startTime}-{shift.endTime}
                      </p>
                    </div>
                    {dayDates.map((date) => {
                      const slotDate = getDateStr(date);
                      const cellSlots = slotsByCell.get(`${slotDate}::${shift.key}`) ?? [];
                      const cellId = `cell::${slotDate}::${shift.key}`;
                      return (
                        <div key={`${slotDate}-${shift.id}`} className="border-t border-white/5 bg-[#0a1628] p-2">
                          <DropCell
                            slotDate={slotDate}
                            shift={shift}
                            slots={cellSlots}
                            doctors={doctors}
                            isOver={overId === cellId}
                            disabled={Boolean(isLoading || isSaving)}
                            onEdit={openEditEditor}
                            onClassify={openClassifyEditor}
                            onRemove={handleRemove}
                            onCreate={() => openCreateEditor(slotDate, shift.key)}
                          />
                        </div>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </div>
            </div>
          </div>

          <div className="space-y-3 lg:hidden">
            <p className="rounded-xl border border-white/5 bg-white/[0.03] px-4 py-3 text-[10px] font-semibold text-white/45">
              No celular, escolha o dia e o turno e toque em novo plantão.
            </p>
            {dayDates.map((date, dayIndex) => {
              const slotDate = getDateStr(date);
              return (
                <section
                  key={slotDate}
                  className="overflow-hidden rounded-2xl border border-white/5 bg-[#0d1c32]"
                >
                  <header className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                    <p className="text-[10px] font-black uppercase tracking-widest text-white/40">
                      {dayLabels[dayIndex]}
                    </p>
                    <p className="text-sm font-black text-white">{fmtDate(date)}</p>
                  </header>
                  <div className="divide-y divide-white/5">
                    {visibleShifts.map((shift) => {
                      const color = SHIFT_COLORS[shift.color];
                      const cellSlots = slotsByCell.get(`${slotDate}::${shift.key}`) ?? [];
                      return (
                        <div key={shift.id} className="space-y-3 p-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <span className={`h-1.5 w-1.5 rounded-full ${color.dot}`} />
                              <span className="text-[10px] font-black text-white">
                                {shift.label}
                              </span>
                            </div>
                            <span className="text-[9px] font-bold text-white/30">
                              {shift.startTime}-{shift.endTime}
                            </span>
                          </div>
                          {cellSlots.map((slot) => (
                            <SlotCard
                              key={slot.id}
                              slot={slot}
                              doctorName={getDoctorName(doctors, slot)}
                              shift={shift}
                              onEdit={() => openEditEditor(slot)}
                              onClassify={() => openClassifyEditor(slot)}
                              onRemove={() => handleRemove(slot.id)}
                            />
                          ))}
                          <button
                            type="button"
                            onClick={() => openCreateEditor(slotDate, shift.key)}
                            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/10 text-[9px] font-black uppercase tracking-widest text-white/30 transition hover:border-[#E9C349]/30 hover:bg-[#E9C349]/10 hover:text-[#E9C349]"
                          >
                            <Plus size={12} />
                            Novo plantão
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </section>
      </div>

      <DragOverlay dropAnimation={null}>
        {activeDrag && (
          <div className="flex items-center gap-2 rounded-xl bg-[#E9C349] px-4 py-2.5 text-[10px] font-black text-[#041329] shadow-xl shadow-[#E9C349]/30">
            <UserPlus size={12} />
            {activeDrag}
          </div>
        )}
      </DragOverlay>

      <AnimatePresence>
        {editor && (
          <SlotEditor
            state={editor}
            doctors={doctors}
            teams={teams}
            shifts={visibleShifts}
            onClose={closeEditor}
            onSave={handleSave}
            isSaving={isSaving}
          />
        )}
      </AnimatePresence>
    </div>
    </DndContext>
  );
}
