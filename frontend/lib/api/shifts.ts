import type { HospitalShift, HospitalShiftApi, HospitalShiftPayload } from '@/types';
import { fetchApi } from './client';

interface RawShiftsListResponse {
  shifts: HospitalShiftApi[];
}

/** Postgres returns TIME as 'HH:MM:SS'; the inputs and the grid only want 'HH:MM'. */
function toShortTime(value: string): string {
  return value.slice(0, 5);
}

function normalizeShift(shift: HospitalShiftApi): HospitalShift {
  return {
    id: shift.id,
    key: shift.key,
    label: shift.label,
    startTime: toShortTime(shift.start_time),
    endTime: toShortTime(shift.end_time),
    color: shift.color,
    position: shift.position,
    isActive: shift.is_active,
  };
}

function serializeShift(payload: HospitalShiftPayload) {
  return {
    label: payload.label,
    start_time: payload.startTime,
    end_time: payload.endTime,
    color: payload.color,
    ...(payload.key ? { key: payload.key } : {}),
    ...(payload.position === undefined ? {} : { position: payload.position }),
  };
}

/** Readable by any authenticated user — the doctor agenda needs the hours too. */
async function listShifts(options: RequestInit = {}): Promise<HospitalShift[]> {
  const response = await fetchApi<RawShiftsListResponse>('/api/schedule/shifts', options);
  return (response.shifts ?? []).map(normalizeShift);
}

async function createShift(payload: HospitalShiftPayload): Promise<HospitalShift> {
  const created = await fetchApi<HospitalShiftApi>('/api/manager/shifts', {
    method: 'POST',
    body: JSON.stringify(serializeShift(payload)),
  });
  return normalizeShift(created);
}

async function updateShift(
  shiftId: string,
  payload: Partial<HospitalShiftPayload> & { isActive?: boolean }
): Promise<HospitalShift> {
  // Only send what changed: the backend rejects unknown keys and treats an empty
  // patch as a 400.
  const body: Record<string, unknown> = {};
  if (payload.label !== undefined) body.label = payload.label;
  if (payload.startTime !== undefined) body.start_time = payload.startTime;
  if (payload.endTime !== undefined) body.end_time = payload.endTime;
  if (payload.color !== undefined) body.color = payload.color;
  if (payload.position !== undefined) body.position = payload.position;
  if (payload.isActive !== undefined) body.is_active = payload.isActive;

  const updated = await fetchApi<HospitalShiftApi>(`/api/manager/shifts/${shiftId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
  return normalizeShift(updated);
}

async function reorderShifts(shifts: Array<{ id: string; position: number }>) {
  const response = await fetchApi<RawShiftsListResponse>('/api/manager/shifts', {
    method: 'PATCH',
    body: JSON.stringify({ shifts }),
  });
  return (response.shifts ?? []).map(normalizeShift);
}

/** Soft-delete. Rejects with 409 while future slots still use the shift. */
async function deactivateShift(shiftId: string): Promise<HospitalShift> {
  const deleted = await fetchApi<HospitalShiftApi>(`/api/manager/shifts/${shiftId}`, {
    method: 'DELETE',
  });
  return normalizeShift(deleted);
}

export const shiftsApi = {
  listShifts,
  createShift,
  updateShift,
  reorderShifts,
  deactivateShift,
};

// ── Assinatura de calendário externo ─────────────────────────────────────────

interface RawCalendarTokenStatus {
  is_active: boolean;
  created_at?: string | null;
  last_used_at?: string | null;
}

export interface CalendarSubscriptionStatus {
  isActive: boolean;
  createdAt?: string;
  lastUsedAt?: string;
}

async function getCalendarSubscription(
  options: RequestInit = {}
): Promise<CalendarSubscriptionStatus> {
  const status = await fetchApi<RawCalendarTokenStatus>(
    '/api/schedule/calendar-token',
    options
  );
  return {
    isActive: status.is_active,
    createdAt: status.created_at ?? undefined,
    lastUsedAt: status.last_used_at ?? undefined,
  };
}

/**
 * Emits the subscription URL, revoking any previous one.
 *
 * The absolute URL is only assembled here, in the browser: the backend returns a
 * path so the link works against whatever origin the user is on. The token is
 * shown once — it is stored hashed and cannot be retrieved again.
 */
async function createCalendarSubscription(): Promise<string> {
  const { feed_path: feedPath } = await fetchApi<{ feed_path: string }>(
    '/api/schedule/calendar-token',
    { method: 'POST' }
  );
  return new URL(feedPath, window.location.origin).toString();
}

async function revokeCalendarSubscription(): Promise<void> {
  await fetchApi<void>('/api/schedule/calendar-token', { method: 'DELETE' });
}

export const calendarFeedApi = {
  getSubscription: getCalendarSubscription,
  createSubscription: createCalendarSubscription,
  revokeSubscription: revokeCalendarSubscription,
};
