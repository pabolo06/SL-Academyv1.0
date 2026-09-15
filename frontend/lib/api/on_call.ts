import {
  OnCallAssignment,
  OnCallContact,
  OnCallNowResponse,
  OnCallRosterResponse,
  OnCallSpecialty,
} from '@/types';
import { fetchApi } from './client';
import { buildQueryString } from './query';

export interface OnCallContactInput {
  specialty_id?: string;
  full_name?: string;
  /** Aceita o formato digitado — (11) 99999-8888 — o backend normaliza para E.164. */
  phone?: string;
  crm?: string | null;
  notes?: string | null;
  profile_id?: string | null;
  is_active?: boolean;
}

export interface OnCallAssignmentInput {
  contact_id?: string;
  starts_at?: string;
  ends_at?: string;
  notes?: string | null;
}

export const onCallApi = {
  getNow: (options: RequestInit = {}) =>
    fetchApi<OnCallNowResponse>('/api/on-call/now', options),

  getRoster: (start?: string, end?: string, options: RequestInit = {}) =>
    fetchApi<OnCallRosterResponse>(
      `/api/on-call/roster${buildQueryString({ start, end })}`,
      options
    ),

  getSpecialties: (options: RequestInit = {}) =>
    fetchApi<{ specialties: OnCallSpecialty[] }>('/api/on-call/specialties', options),

  createSpecialty: (data: { name: string; position?: number }) =>
    fetchApi<OnCallSpecialty>('/api/on-call/specialties', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSpecialty: (id: string, data: Partial<OnCallSpecialty>) =>
    fetchApi<OnCallSpecialty>(`/api/on-call/specialties/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteSpecialty: (id: string) =>
    fetchApi<void>(`/api/on-call/specialties/${id}`, { method: 'DELETE' }),

  getContacts: (specialtyId?: string, options: RequestInit = {}) =>
    fetchApi<{ contacts: OnCallContact[] }>(
      `/api/on-call/contacts${buildQueryString({ specialty_id: specialtyId })}`,
      options
    ),

  createContact: (data: OnCallContactInput) =>
    fetchApi<OnCallContact>('/api/on-call/contacts', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateContact: (id: string, data: OnCallContactInput) =>
    fetchApi<OnCallContact>(`/api/on-call/contacts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteContact: (id: string) =>
    fetchApi<void>(`/api/on-call/contacts/${id}`, { method: 'DELETE' }),

  createAssignment: (data: OnCallAssignmentInput) =>
    fetchApi<OnCallAssignment>('/api/on-call/assignments', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateAssignment: (id: string, data: OnCallAssignmentInput) =>
    fetchApi<OnCallAssignment>(`/api/on-call/assignments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteAssignment: (id: string) =>
    fetchApi<void>(`/api/on-call/assignments/${id}`, { method: 'DELETE' }),
};

/** Formata E.164 para leitura: +5511999998888 → (11) 99999-8888. */
export function formatPhone(e164: string): string {
  const br = e164.match(/^\+55(\d{2})(\d{4,5})(\d{4})$/);
  if (br) return `(${br[1]}) ${br[2]}-${br[3]}`;
  return e164;
}

/** Link de WhatsApp: wa.me exige o número sem o '+'. */
export function whatsappLink(e164: string): string {
  return `https://wa.me/${e164.replace(/\D/g, '')}`;
}
