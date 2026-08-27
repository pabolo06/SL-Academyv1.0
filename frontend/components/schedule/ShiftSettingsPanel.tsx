'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { HospitalShift, HospitalShiftPayload, ShiftColor } from '@/types';
import { shiftsApi } from '@/lib/api';

const COLOR_SWATCHES: Record<ShiftColor, string> = {
  amber: 'bg-[#E9C349]',
  blue: 'bg-[#00dce5]',
  violet: 'bg-violet-400',
  emerald: 'bg-emerald-400',
  rose: 'bg-rose-400',
  cyan: 'bg-cyan-400',
};

const COLOR_OPTIONS = Object.keys(COLOR_SWATCHES) as ShiftColor[];

interface ShiftFormState {
  label: string;
  startTime: string;
  endTime: string;
  color: ShiftColor;
}

const EMPTY_FORM: ShiftFormState = {
  label: '',
  startTime: '07:00',
  endTime: '19:00',
  color: 'emerald',
};

function toForm(shift: HospitalShift): ShiftFormState {
  return {
    label: shift.label,
    startTime: shift.startTime,
    endTime: shift.endTime,
    color: shift.color,
  };
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

/** A shift whose end is at or before its start runs into the next day. */
function crossesMidnight(startTime: string, endTime: string) {
  return endTime <= startTime;
}

function ShiftForm({
  form,
  onChange,
  onSubmit,
  onCancel,
  isSaving,
  submitLabel,
}: {
  form: ShiftFormState;
  onChange: (next: ShiftFormState) => void;
  onSubmit: () => void;
  onCancel: () => void;
  isSaving: boolean;
  submitLabel: string;
}) {
  return (
    <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <label className="block space-y-2">
        <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
          Nome do turno
        </span>
        <input
          type="text"
          value={form.label}
          maxLength={80}
          placeholder="Ex.: Plantão 12h"
          onChange={(event) => onChange({ ...form, label: event.target.value })}
          className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white outline-none transition focus:border-[#E9C349]/50"
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-2">
          <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
            Início
          </span>
          <input
            type="time"
            value={form.startTime}
            onChange={(event) => onChange({ ...form, startTime: event.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white [color-scheme:dark] outline-none transition focus:border-[#E9C349]/50"
          />
        </label>
        <label className="block space-y-2">
          <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
            Fim
          </span>
          <input
            type="time"
            value={form.endTime}
            onChange={(event) => onChange({ ...form, endTime: event.target.value })}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white [color-scheme:dark] outline-none transition focus:border-[#E9C349]/50"
          />
        </label>
      </div>

      {crossesMidnight(form.startTime, form.endTime) && form.startTime !== form.endTime && (
        <p className="text-[10px] font-bold text-white/40">
          Este turno vira o dia — termina às {form.endTime} do dia seguinte.
        </p>
      )}

      <div className="space-y-2">
        <span className="text-[9px] font-black uppercase tracking-[0.3em] text-white/35">
          Cor no calendário
        </span>
        <div className="flex flex-wrap gap-2">
          {COLOR_OPTIONS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`Cor ${color}`}
              onClick={() => onChange({ ...form, color })}
              className={`h-8 w-8 rounded-lg ${COLOR_SWATCHES[color]} transition ${
                form.color === color
                  ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0d1c32]'
                  : 'opacity-50 hover:opacity-90'
              }`}
            />
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onSubmit}
          disabled={isSaving || !form.label.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E9C349] px-4 py-2.5 text-[9px] font-black uppercase tracking-widest text-[#041329] transition hover:bg-[#f0d47a] disabled:opacity-40"
        >
          <Check size={12} />
          {isSaving ? 'Salvando...' : submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="rounded-lg border border-white/10 bg-white/5 px-4 py-2.5 text-[9px] font-black uppercase tracking-widest text-white/60 transition hover:bg-white/10 disabled:opacity-40"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

export default function ShiftSettingsPanel({
  shifts,
  onClose,
  onShiftsChanged,
}: {
  shifts: HospitalShift[];
  onClose: () => void;
  onShiftsChanged: (shifts: HospitalShift[]) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ShiftFormState>(EMPTY_FORM);
  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeShifts = shifts.filter((shift) => shift.isActive);

  const run = async (action: () => Promise<HospitalShift[]>) => {
    setIsSaving(true);
    setError(null);
    try {
      onShiftsChanged(await action());
      setEditingId(null);
      setIsCreating(false);
      setForm(EMPTY_FORM);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Não foi possível salvar o turno.'));
    } finally {
      setIsSaving(false);
    }
  };

  const validate = (): string | null => {
    if (!form.label.trim()) return 'Informe um nome para o turno.';
    if (form.startTime === form.endTime) return 'Início e fim do turno devem ser diferentes.';
    return null;
  };

  const handleCreate = () => {
    const validationError = validate();
    if (validationError) return setError(validationError);

    const payload: HospitalShiftPayload = {
      label: form.label.trim(),
      startTime: form.startTime,
      endTime: form.endTime,
      color: form.color,
    };
    return run(async () => {
      const created = await shiftsApi.createShift(payload);
      return [...shifts, created];
    });
  };

  const handleUpdate = (shiftId: string) => {
    const validationError = validate();
    if (validationError) return setError(validationError);

    return run(async () => {
      const updated = await shiftsApi.updateShift(shiftId, {
        label: form.label.trim(),
        startTime: form.startTime,
        endTime: form.endTime,
        color: form.color,
      });
      return shifts.map((shift) => (shift.id === shiftId ? updated : shift));
    });
  };

  const handleDeactivate = (shift: HospitalShift) => {
    const confirmed = window.confirm(
      `Desativar o turno "${shift.label}"? Ele deixa de aparecer no calendário, ` +
        'mas os plantões passados são preservados.'
    );
    if (!confirmed) return;

    return run(async () => {
      await shiftsApi.deactivateShift(shift.id);
      return shifts.filter((item) => item.id !== shift.id);
    });
  };

  /** Swap with the neighbour and persist both positions in one request. */
  const handleMove = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= activeShifts.length) return;

    const reordered = [...activeShifts];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];

    return run(async () =>
      shiftsApi.reorderShifts(
        reordered.map((shift, position) => ({ id: shift.id, position }))
      )
    );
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
              Personalização da escala
            </p>
            <h2 className="mt-1 text-xl font-black text-white">Turnos do hospital</h2>
            <p className="mt-1 text-[11px] font-semibold text-[#D6E3FF]/40">
              Cada turno vira uma linha do calendário e define o horário usado nas
              regras de descanso.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configuração de turnos"
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-white/5 text-white/50 transition hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-[10px] font-black uppercase tracking-widest text-rose-300"
              >
                <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
                {error}
              </motion.div>
            )}
          </AnimatePresence>

          {activeShifts.map((shift, index) =>
            editingId === shift.id ? (
              <ShiftForm
                key={shift.id}
                form={form}
                onChange={setForm}
                onSubmit={() => handleUpdate(shift.id)}
                onCancel={() => {
                  setEditingId(null);
                  setError(null);
                }}
                isSaving={isSaving}
                submitLabel="Salvar"
              />
            ) : (
              <div
                key={shift.id}
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3"
              >
                <span
                  className={`h-8 w-1.5 flex-shrink-0 rounded-full ${COLOR_SWATCHES[shift.color]}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-black text-white">{shift.label}</p>
                  <p className="mt-0.5 text-[10px] font-bold tabular-nums text-white/40">
                    {shift.startTime} — {shift.endTime}
                    {crossesMidnight(shift.startTime, shift.endTime) && ' (+1 dia)'}
                  </p>
                </div>
                <div className="flex flex-shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Mover ${shift.label} para cima`}
                    disabled={index === 0 || isSaving}
                    onClick={() => handleMove(index, -1)}
                    className="rounded-lg p-2 text-white/40 transition hover:bg-white/10 hover:text-white disabled:opacity-20"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Mover ${shift.label} para baixo`}
                    disabled={index === activeShifts.length - 1 || isSaving}
                    onClick={() => handleMove(index, 1)}
                    className="rounded-lg p-2 text-white/40 transition hover:bg-white/10 hover:text-white disabled:opacity-20"
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Editar ${shift.label}`}
                    disabled={isSaving}
                    onClick={() => {
                      setEditingId(shift.id);
                      setIsCreating(false);
                      setForm(toForm(shift));
                      setError(null);
                    }}
                    className="rounded-lg p-2 text-white/40 transition hover:bg-white/10 hover:text-white disabled:opacity-20"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Desativar ${shift.label}`}
                    disabled={isSaving}
                    onClick={() => handleDeactivate(shift)}
                    className="rounded-lg p-2 text-rose-300/60 transition hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-20"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          )}

          {isCreating ? (
            <ShiftForm
              form={form}
              onChange={setForm}
              onSubmit={handleCreate}
              onCancel={() => {
                setIsCreating(false);
                setForm(EMPTY_FORM);
                setError(null);
              }}
              isSaving={isSaving}
              submitLabel="Adicionar"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setIsCreating(true);
                setEditingId(null);
                setForm(EMPTY_FORM);
                setError(null);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white/50 transition hover:border-[#E9C349]/40 hover:text-[#E9C349]"
            >
              <Plus size={13} />
              Adicionar turno
            </button>
          )}
        </div>
      </motion.aside>
    </>
  );
}
