import {
  Doctor,
  DoctorApi,
  Schedule,
  ScheduleApi,
  ScheduleSlot,
  ScheduleSlotApi,
  ScheduleSlotCreate,
  ScheduleSlotCreateApi,
  ScheduleSlotTeamUpdate,
  ScheduleSlotTeamUpdateApi,
  ScheduleSlotUpdate,
  NextShiftResponse,
} from '@/types';
import { ApiError, fetchApi } from './client';
import { adaptNextShift } from './adapters';
import { buildQueryString } from './query';

export interface ScheduleFilters {
  weekStart?: string;
  startDate?: string;
  endDate?: string;
  teamId?: string | null;
  sectorId?: string | null;
}

export class ScheduleConflictError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = 'ScheduleConflictError';
  }
}

function normalizeDoctor(doctor: DoctorApi): Doctor {
  return {
    id: doctor.id,
    fullName: doctor.full_name,
    email: doctor.email,
  };
}

function normalizeScheduleSlot(slot: ScheduleSlotApi): ScheduleSlot {
  return {
    id: slot.id,
    scheduleId: slot.schedule_id,
    doctorId: slot.doctor_id,
    teamId: slot.team_id ?? null,
    teamName: slot.team_name ?? null,
    sectorId: slot.sector_id ?? null,
    sectorName: slot.sector_name ?? null,
    isUnclassified: slot.is_unclassified ?? slot.team_id == null,
    doctorEmail: slot.doctor_email ?? '',
    slotDate: slot.slot_date,
    shiftType: slot.shift_type ?? slot.shift,
    shift: slot.shift_type ?? slot.shift,
    notes: slot.notes ?? undefined,
    createdAt: slot.created_at,
  };
}

function normalizeSchedule(schedule: ScheduleApi): Schedule {
  return {
    id: schedule.id,
    hospitalId: schedule.hospital_id,
    weekStart: schedule.week_start,
    status: schedule.status,
    createdBy: schedule.created_by ?? undefined,
    createdAt: schedule.created_at,
    updatedAt: schedule.updated_at,
    slots: (schedule.schedule_slots ?? []).map(normalizeScheduleSlot),
  };
}

function serializeScheduleSlotCreate(slot: ScheduleSlotCreate): ScheduleSlotCreateApi {
  return {
    doctor_id: slot.doctorId,
    team_id: slot.teamId,
    slot_date: slot.slotDate,
    shift_type: slot.shiftType,
    notes: slot.notes,
  };
}

function serializeScheduleSlotTeamUpdate(
  payload: ScheduleSlotTeamUpdate
): ScheduleSlotTeamUpdateApi {
  return {
    team_id: payload.teamId,
  };
}

function getWeekStartFromFilters(filters: ScheduleFilters | string): string {
  if (typeof filters === 'string') return filters;
  if (filters.weekStart) return filters.weekStart;
  if (filters.startDate) return filters.startDate;
  throw new Error('weekStart or startDate is required to load schedule');
}

export const scheduleApi = {
  getDoctors: async () => {
    const doctors = await fetchApi<DoctorApi[]>('/api/schedule/doctors');
    return doctors.map(normalizeDoctor);
  },
  getSchedule: async (filters: ScheduleFilters | string) => {
    const weekStart = getWeekStartFromFilters(filters);
    const query =
      typeof filters === 'string'
        ? { week_start: weekStart }
        : {
            week_start: weekStart,
            start_date: filters.startDate ?? weekStart,
            end_date: filters.endDate,
            team_id: filters.teamId,
            sector_id: filters.sectorId,
          };
    const schedule = await fetchApi<ScheduleApi>(`/api/schedule${buildQueryString(query)}`);
    return normalizeSchedule(schedule);
  },
  addSlot: async (scheduleId: string, slot: ScheduleSlotCreate) => {
    const newSlot = await fetchApi<ScheduleSlotApi>(`/api/schedule/${scheduleId}/slots`, {
      method: 'POST',
      body: JSON.stringify(serializeScheduleSlotCreate(slot)),
    });
    return normalizeScheduleSlot(newSlot);
  },
  updateSlot: async (slotId: string, slot: ScheduleSlotUpdate) => {
    const updatedSlot = await fetchApi<ScheduleSlotApi>(`/api/schedule/slots/${slotId}`, {
      method: 'PUT',
      body: JSON.stringify(serializeScheduleSlotCreate(slot)),
    });
    return normalizeScheduleSlot(updatedSlot);
  },
  classifySlotTeam: async (slotId: string, payload: ScheduleSlotTeamUpdate) => {
    try {
      const updatedSlot = await fetchApi<ScheduleSlotApi>(`/api/schedule/slots/${slotId}/team`, {
        method: 'PATCH',
        body: JSON.stringify(serializeScheduleSlotTeamUpdate(payload)),
      });
      return normalizeScheduleSlot(updatedSlot);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409) {
        throw new ScheduleConflictError(error.message);
      }
      throw error;
    }
  },
  removeSlot: (slotId: string) =>
    fetchApi<void>(`/api/schedule/slots/${slotId}`, { method: 'DELETE' }),
  publishSchedule: async (scheduleId: string) => {
    const schedule = await fetchApi<ScheduleApi>(`/api/schedule/${scheduleId}/publish`, {
      method: 'PATCH',
    });
    return normalizeSchedule(schedule);
  },
  getMyShifts: async (options: RequestInit = {}) => {
    const slots = await fetchApi<ScheduleSlotApi[]>('/api/schedule/my-shifts', options);
    return slots.map(normalizeScheduleSlot);
  },
  getMyNextShift: async (options: RequestInit = {}): Promise<NextShiftResponse> => {
    const response = await fetchApi<Parameters<typeof adaptNextShift>[0]>(
      '/api/schedule/my-next-shift',
      options
    );
    return adaptNextShift(response);
  },
};
