import {
  Doctor,
  DoctorApi,
  Schedule,
  ScheduleApi,
  ScheduleSlot,
  ScheduleSlotApi,
  ScheduleSlotCreate,
  ScheduleSlotCreateApi,
} from '@/types';
import { fetchApi } from './client';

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
    doctorEmail: slot.doctor_email ?? '',
    slotDate: slot.slot_date,
    shift: slot.shift,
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
    slot_date: slot.slotDate,
    shift: slot.shift,
    notes: slot.notes,
  };
}

export const scheduleApi = {
  getDoctors: async () => {
    const doctors = await fetchApi<DoctorApi[]>('/api/schedule/doctors');
    return doctors.map(normalizeDoctor);
  },
  getSchedule: async (weekStart: string) => {
    const schedule = await fetchApi<ScheduleApi>(`/api/schedule?week_start=${weekStart}`);
    return normalizeSchedule(schedule);
  },
  addSlot: async (scheduleId: string, slot: ScheduleSlotCreate) => {
    const newSlot = await fetchApi<ScheduleSlotApi>(`/api/schedule/${scheduleId}/slots`, {
      method: 'POST',
      body: JSON.stringify(serializeScheduleSlotCreate(slot)),
    });
    return normalizeScheduleSlot(newSlot);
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
};
