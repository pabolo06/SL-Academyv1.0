import {
  Doctor,
  DoctorApi,
  BillingExportParams,
  BillingExportResult,
  Schedule,
  ScheduleApi,
  ScheduleBulkResult,
  ScheduleBulkResultApi,
  ScheduleCopyRequest,
  ScheduleSlot,
  ScheduleSlotApi,
  ScheduleSlotCreate,
  ScheduleSlotCreateApi,
  ScheduleSlotTeamUpdate,
  ScheduleSlotTeamUpdateApi,
  ScheduleSlotUpdate,
  NextShiftResponse,
} from '@/types';
import { ApiError, createApiErrorFromResponse, fetchApi } from './client';
import { adaptNextShift } from './adapters';
import { buildQueryString } from './query';

export interface ScheduleFilters {
  weekStart?: string;
  startDate?: string;
  endDate?: string;
  teamId?: string | null;
  sectorId?: string | null;
}

export interface MyShiftsRange {
  start?: string;
  end?: string;
}

export type ScheduleScope = 'mine' | 'team';

export interface MonthScheduleParams {
  year: number;
  month: number;
  scope?: ScheduleScope;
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

function normalizeBulkResult(result: ScheduleBulkResultApi): ScheduleBulkResult {
  return {
    created: result.created.map(normalizeScheduleSlot),
    skipped: result.skipped,
    skippedPublishedWeeks: result.skipped_published_weeks,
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

export function getBillingExportFilename(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback;

  const extendedFilename = contentDisposition.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i);
  if (extendedFilename?.[1]) {
    const encodedFilename = extendedFilename[1].trim().replace(/^"|"$/g, '');
    try {
      return decodeURIComponent(encodedFilename);
    } catch {
      return encodedFilename;
    }
  }

  const filename = contentDisposition.match(/filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i);
  return filename?.[1] ?? filename?.[2] ?? fallback;
}

function isAbortError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException)
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError';
}

async function exportBilling(params: BillingExportParams): Promise<BillingExportResult> {
  const query = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
  });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  const fallbackFilename = `escala-faturamento-${params.year}-${String(params.month).padStart(2, '0')}.xlsx`;

  try {
    const response = await fetch(`/api/schedule/export/billing?${query.toString()}`, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
    });

    if (response.status === 204) {
      return { kind: 'no_data' };
    }
    if (!response.ok) {
      throw await createApiErrorFromResponse(response);
    }
    if (response.status !== 200) {
      throw new ApiError(
        response.status,
        `Unexpected HTTP status ${response.status}; expected 200`,
      );
    }

    return {
      kind: 'file',
      blob: await response.blob(),
      filename: getBillingExportFilename(
        response.headers.get('Content-Disposition'),
        fallbackFilename,
      ),
    };
  } catch (error: unknown) {
    if (error instanceof ApiError) throw error;
    if (isAbortError(error)) throw new ApiError(408, 'Request timeout');
    throw new ApiError(503, 'Service unavailable');
  } finally {
    clearTimeout(timeoutId);
  }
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
  createSlotsBulk: async (slots: ScheduleSlotCreate[]) => {
    const result = await fetchApi<ScheduleBulkResultApi>('/api/schedule/slots/bulk', {
      method: 'POST',
      body: JSON.stringify({ slots: slots.map(serializeScheduleSlotCreate) }),
    });
    return normalizeBulkResult(result);
  },
  copyRange: async (payload: ScheduleCopyRequest) => {
    const result = await fetchApi<ScheduleBulkResultApi>('/api/schedule/copy', {
      method: 'POST',
      body: JSON.stringify({
        source_start: payload.sourceStart,
        source_end: payload.sourceEnd,
        target_start: payload.targetStart,
      }),
    });
    return normalizeBulkResult(result);
  },
  getRange: async (start: string, end: string) => {
    const query = buildQueryString({ start, end });
    const schedules = await fetchApi<ScheduleApi[]>(`/api/schedule/range${query}`);
    return schedules.map(normalizeSchedule);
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
  /** Without a range the backend answers with the current week, as it always did. */
  getMyShifts: async (range: MyShiftsRange = {}, options: RequestInit = {}) => {
    const query = buildQueryString({ start: range.start, end: range.end });
    const slots = await fetchApi<ScheduleSlotApi[]>(
      `/api/schedule/my-shifts${query}`,
      options
    );
    return slots.map(normalizeScheduleSlot);
  },
  /** Published slots of one calendar month, for the doctor or for their teams. */
  getMonth: async (params: MonthScheduleParams, options: RequestInit = {}) => {
    const query = buildQueryString({
      year: params.year,
      month: params.month,
      scope: params.scope ?? 'mine',
    });
    const slots = await fetchApi<ScheduleSlotApi[]>(`/api/schedule/month${query}`, options);
    return slots.map(normalizeScheduleSlot);
  },
  getMyNextShift: async (options: RequestInit = {}): Promise<NextShiftResponse> => {
    const response = await fetchApi<Parameters<typeof adaptNextShift>[0]>(
      '/api/schedule/my-next-shift',
      options
    );
    return adaptNextShift(response);
  },
  exportBilling,
};
