import { Schedule, ScheduleSlot, ScheduleSlotCreate } from '@/types';
import { fetchApi } from './client';

export const scheduleApi = {
  getDoctors: () => fetchApi<{ id: string; full_name: string }[]>('/api/schedule/doctors'),
  getSchedule: (weekStart: string) =>
    fetchApi<Schedule>(`/api/schedule?week_start=${weekStart}`),
  addSlot: (scheduleId: string, slot: ScheduleSlotCreate) =>
    fetchApi<ScheduleSlot>(`/api/schedule/${scheduleId}/slots`, {
      method: 'POST',
      body: JSON.stringify(slot),
    }),
  removeSlot: (slotId: string) =>
    fetchApi<void>(`/api/schedule/slots/${slotId}`, { method: 'DELETE' }),
  publishSchedule: (scheduleId: string) =>
    fetchApi<Schedule>(`/api/schedule/${scheduleId}/publish`, { method: 'PATCH' }),
  getMyShifts: (options: RequestInit = {}) =>
    fetchApi<ScheduleSlot[]>('/api/schedule/my-shifts', options),
};
