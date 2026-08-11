import { Schedule, ScheduleSlot, ShiftType } from '@/types';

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

export function isShiftType(value: string): value is ShiftType {
  return SCHEDULE_SHIFTS.includes(value as ShiftType);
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

export function getScheduleCoverageCells(weekStart: string): ScheduleCoverageCell[] {
  return getWeekDays(weekStart).flatMap((date) =>
    SCHEDULE_SHIFTS.map((shift) => ({ date, shift }))
  );
}

export function getUncoveredShiftsCount(weekStart: string, slots: ScheduleSlot[]): number {
  const validCells = new Set(
    getScheduleCoverageCells(weekStart).map((cell) => `${cell.date}:${cell.shift}`)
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
  pendingSwapsCount: number
): RosteringAiContext {
  const slots = schedule.slots;

  return {
    week_start: schedule.weekStart,
    schedule_status: schedule.status,
    total_slots: slots.length,
    uncovered_shifts_count: getUncoveredShiftsCount(schedule.weekStart, slots),
    pending_swaps_count: pendingSwapsCount,
  };
}
