/**
 * Testes unitários para lib/schedule-utils.ts
 *
 * Cobre: SCHEDULE_SHIFTS, isShiftType, getWeekDays,
 * getScheduleCoverageCells, getUncoveredShiftsCount, buildRosteringAiContext.
 */

import {
  SCHEDULE_SHIFTS,
  isShiftType,
  getWeekDays,
  getScheduleCoverageCells,
  getUncoveredShiftsCount,
  buildRosteringAiContext,
} from '@/lib/schedule-utils';
import type { Schedule, ScheduleSlot } from '@/types';

// ─── Fixtures ────────────────────────────────────────────────────────────────

function makeSlot(
  slotDate: string,
  shift: 'morning' | 'afternoon' | 'night',
  id = 'slot-1'
): ScheduleSlot {
  return {
    id,
    scheduleId: 'schedule-1',
    doctorId: 'doctor-1',
    teamId: 'team-1',
    doctorEmail: 'doc@hospital.com',
    slotDate,
    shiftType: shift,
    isUnclassified: false,
    shift,
    createdAt: '2025-01-01T00:00:00.000Z',
  };
}

function makeSchedule(
  weekStart: string,
  slots: ScheduleSlot[],
  status: 'draft' | 'published' = 'draft'
): Schedule {
  return {
    id: 'schedule-1',
    hospitalId: 'hospital-1',
    weekStart,
    status,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    slots,
  };
}

// ─── SCHEDULE_SHIFTS ──────────────────────────────────────────────────────────

describe('SCHEDULE_SHIFTS', () => {
  it('contém exatamente morning, afternoon e night nessa ordem', () => {
    expect(Array.from(SCHEDULE_SHIFTS)).toEqual(['morning', 'afternoon', 'night']);
  });

  it('possui 3 turnos', () => {
    expect(SCHEDULE_SHIFTS).toHaveLength(3);
  });
});

// ─── isShiftType ──────────────────────────────────────────────────────────────

describe('isShiftType', () => {
  it('retorna true para "morning"', () => {
    expect(isShiftType('morning')).toBe(true);
  });

  it('retorna true para "afternoon"', () => {
    expect(isShiftType('afternoon')).toBe(true);
  });

  it('retorna true para "night"', () => {
    expect(isShiftType('night')).toBe(true);
  });

  it('retorna false para string desconhecida', () => {
    expect(isShiftType('evening')).toBe(false);
  });

  it('retorna false para string vazia', () => {
    expect(isShiftType('')).toBe(false);
  });

  it('retorna false para valor arbitrário de fluxo inativo', () => {
    expect(isShiftType('CDSS')).toBe(false);
  });
});

// ─── getWeekDays ──────────────────────────────────────────────────────────────

describe('getWeekDays', () => {
  it('retorna exatamente 7 dias', () => {
    expect(getWeekDays('2025-01-06')).toHaveLength(7);
  });

  it('começa na data de início de semana fornecida', () => {
    expect(getWeekDays('2025-01-06')[0]).toBe('2025-01-06');
  });

  it('termina 6 dias após o início da semana', () => {
    expect(getWeekDays('2025-01-06')[6]).toBe('2025-01-12');
  });

  it('gera datas consecutivas do calendário', () => {
    expect(getWeekDays('2025-03-10')).toEqual([
      '2025-03-10',
      '2025-03-11',
      '2025-03-12',
      '2025-03-13',
      '2025-03-14',
      '2025-03-15',
      '2025-03-16',
    ]);
  });

  it('atravessa fronteira de mês corretamente', () => {
    const days = getWeekDays('2025-01-29');
    expect(days[0]).toBe('2025-01-29');
    expect(days[3]).toBe('2025-02-01');
    expect(days[6]).toBe('2025-02-04');
  });
});

// ─── getScheduleCoverageCells ─────────────────────────────────────────────────

describe('getScheduleCoverageCells', () => {
  it('retorna exatamente 21 células (7 dias × 3 turnos)', () => {
    expect(getScheduleCoverageCells('2025-01-06')).toHaveLength(21);
  });

  it('cada célula possui propriedades date e shift', () => {
    const cells = getScheduleCoverageCells('2025-01-06');
    cells.forEach((cell) => {
      expect(typeof cell.date).toBe('string');
      expect(isShiftType(cell.shift)).toBe(true);
    });
  });

  it('cobre os 3 turnos para cada um dos 7 dias', () => {
    const cells = getScheduleCoverageCells('2025-01-06');
    const days = getWeekDays('2025-01-06');

    days.forEach((day) => {
      const shiftsForDay = cells
        .filter((c) => c.date === day)
        .map((c) => c.shift)
        .sort();
      expect(shiftsForDay).toEqual(['afternoon', 'morning', 'night']);
    });
  });

  it('produz 21 pares data:turno únicos', () => {
    const cells = getScheduleCoverageCells('2025-01-06');
    const keys = cells.map((c) => `${c.date}:${c.shift}`);
    const uniqueKeys = new Set(keys);
    expect(uniqueKeys.size).toBe(21);
  });
});

// ─── getUncoveredShiftsCount ──────────────────────────────────────────────────

describe('getUncoveredShiftsCount', () => {
  const weekStart = '2025-01-06';

  it('retorna 21 quando não há slots', () => {
    expect(getUncoveredShiftsCount(weekStart, [])).toBe(21);
  });

  it('retorna 20 quando exatamente um par data/turno está coberto', () => {
    const slots = [makeSlot('2025-01-06', 'morning')];
    expect(getUncoveredShiftsCount(weekStart, slots)).toBe(20);
  });

  it('trata múltiplos slots no mesmo par data/turno como uma única célula coberta', () => {
    // 3 slots no mesmo par → apenas 1 célula coberta → 20 descobertas
    const slots = [
      makeSlot('2025-01-06', 'morning', 'slot-a'),
      makeSlot('2025-01-06', 'morning', 'slot-b'),
      makeSlot('2025-01-06', 'morning', 'slot-c'),
    ];
    expect(getUncoveredShiftsCount(weekStart, slots)).toBe(20);
  });

  it('contabiliza células distintas cobertas em pares diferentes', () => {
    const slots = [
      makeSlot('2025-01-06', 'morning', 'slot-1'),
      makeSlot('2025-01-07', 'afternoon', 'slot-2'),
    ];
    expect(getUncoveredShiftsCount(weekStart, slots)).toBe(19);
  });

  it('retorna 0 quando todas as 21 células estão cobertas', () => {
    const days = getWeekDays(weekStart);
    let idx = 0;
    const slots: ScheduleSlot[] = days.flatMap((day) =>
      SCHEDULE_SHIFTS.map((shift) => makeSlot(day, shift, `slot-${idx++}`))
    );
    expect(getUncoveredShiftsCount(weekStart, slots)).toBe(0);
  });

  it('ignora slots com data fora da semana', () => {
    // 2025-01-13 é o dia 8, fora da semana 2025-01-06
    const outsideSlot = makeSlot('2025-01-13', 'morning');
    expect(getUncoveredShiftsCount(weekStart, [outsideSlot])).toBe(21);
  });

  it('cobre turnos diferentes no mesmo dia de forma independente', () => {
    const slots = [
      makeSlot('2025-01-06', 'morning', 'slot-1'),
      makeSlot('2025-01-06', 'afternoon', 'slot-2'),
      // night não coberto
    ];
    // 2 pares cobertos → 19 descobertos
    expect(getUncoveredShiftsCount(weekStart, slots)).toBe(19);
  });
});

// ─── buildRosteringAiContext ──────────────────────────────────────────────────

describe('buildRosteringAiContext', () => {
  it('retorna week_start correto', () => {
    const schedule = makeSchedule('2025-01-06', []);
    expect(buildRosteringAiContext(schedule, 0).week_start).toBe('2025-01-06');
  });

  it('retorna schedule_status da escala', () => {
    const schedule = makeSchedule('2025-01-06', [], 'published');
    expect(buildRosteringAiContext(schedule, 0).schedule_status).toBe('published');
  });

  it('retorna total_slots igual ao número de slots', () => {
    const slots = [
      makeSlot('2025-01-06', 'morning'),
      makeSlot('2025-01-07', 'night', 'slot-2'),
    ];
    const schedule = makeSchedule('2025-01-06', slots);
    expect(buildRosteringAiContext(schedule, 0).total_slots).toBe(2);
  });

  it('retorna o pending_swaps_count fornecido', () => {
    const schedule = makeSchedule('2025-01-06', []);
    expect(buildRosteringAiContext(schedule, 7).pending_swaps_count).toBe(7);
  });

  it('retorna uncovered_shifts_count = 21 quando não há slots', () => {
    const schedule = makeSchedule('2025-01-06', []);
    expect(buildRosteringAiContext(schedule, 0).uncovered_shifts_count).toBe(21);
  });

  it('reduz uncovered_shifts_count por 1 para cada nova célula coberta', () => {
    const slots = [makeSlot('2025-01-06', 'morning')];
    const schedule = makeSchedule('2025-01-06', slots);
    expect(buildRosteringAiContext(schedule, 0).uncovered_shifts_count).toBe(20);
  });

  it('trata múltiplos slots no mesmo par como única célula coberta no contexto de IA', () => {
    const slots = [
      makeSlot('2025-01-06', 'morning', 'slot-a'),
      makeSlot('2025-01-06', 'morning', 'slot-b'),
    ];
    const schedule = makeSchedule('2025-01-06', slots);
    // Apenas 1 célula coberta → 20 descobertas
    expect(buildRosteringAiContext(schedule, 0).uncovered_shifts_count).toBe(20);
  });

  it('expõe apenas os 5 campos permitidos sem PII', () => {
    const schedule = makeSchedule('2025-01-06', []);
    const context = buildRosteringAiContext(schedule, 0);
    const keys = Object.keys(context).sort();
    expect(keys).toEqual([
      'pending_swaps_count',
      'schedule_status',
      'total_slots',
      'uncovered_shifts_count',
      'week_start',
    ]);
  });

  it('não expõe hospitalId, IDs de médicos ou e-mails no contexto', () => {
    const slots = [makeSlot('2025-01-06', 'morning')];
    const schedule = makeSchedule('2025-01-06', slots);
    const context = buildRosteringAiContext(schedule, 0);
    const json = JSON.stringify(context);
    expect(json).not.toContain('hospital-1');
    expect(json).not.toContain('doctor-1');
    expect(json).not.toContain('@hospital.com');
  });
});
