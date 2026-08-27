import { Schedule, ScheduleSlot, ShiftType } from '@/types';

/**
 * Fallback shift keys, used only until the hospital's configured shifts load.
 * Coverage is computed against the keys passed in by the caller — see
 * getScheduleCoverageCells.
 */
export const SCHEDULE_SHIFTS: readonly ShiftType[] = ['morning', 'afternoon', 'night'];

export interface ScheduleCoverageCell {
  date: string;
  shift: ShiftType;
}

export interface RosteringAiContext {
  week_start: string;
  schedule_status: Schedule['status'];
  total_slots: number;
  uncovered_shifts_count: number;
  pending_swaps_count: number;
}

/**
 * Whether a value is one of the shift keys in use. Shifts are hospital
 * configuration now, so pass the configured keys; the default only covers the
 * three seeded ones.
 */
export function isShiftType(
  value: string,
  shiftKeys: readonly ShiftType[] = SCHEDULE_SHIFTS
): value is ShiftType {
  return shiftKeys.includes(value);
}

export function getWeekDays(weekStart: string): string[] {
  const [year, month, day] = weekStart.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));

  return Array.from({ length: 7 }, (_, index) => {
    const current = new Date(start);
    current.setUTCDate(start.getUTCDate() + index);
    return current.toISOString().slice(0, 10);
  });
}

export function getScheduleCoverageCells(
  weekStart: string,
  shiftKeys: readonly ShiftType[] = SCHEDULE_SHIFTS
): ScheduleCoverageCell[] {
  return getWeekDays(weekStart).flatMap((date) =>
    shiftKeys.map((shift) => ({ date, shift }))
  );
}

export function getUncoveredShiftsCount(
  weekStart: string,
  slots: ScheduleSlot[],
  shiftKeys: readonly ShiftType[] = SCHEDULE_SHIFTS
): number {
  const validCells = new Set(
    getScheduleCoverageCells(weekStart, shiftKeys).map((cell) => `${cell.date}:${cell.shift}`)
  );
  const coveredCells = new Set<string>();

  for (const slot of slots) {
    const key = `${slot.slotDate}:${slot.shiftType}`;
    if (validCells.has(key)) {
      coveredCells.add(key);
    }
  }

  return validCells.size - coveredCells.size;
}

export function buildRosteringAiContext(
  schedule: Schedule,
  pendingSwapsCount: number,
  shiftKeys: readonly ShiftType[] = SCHEDULE_SHIFTS
): RosteringAiContext {
  const slots = schedule.slots;

  return {
    week_start: schedule.weekStart,
    schedule_status: schedule.status,
    total_slots: slots.length,
    uncovered_shifts_count: getUncoveredShiftsCount(schedule.weekStart, slots, shiftKeys),
    pending_swaps_count: pendingSwapsCount,
  };
}
